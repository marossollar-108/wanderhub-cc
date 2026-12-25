// Chatový režim tabu (prototyp): `claude -p` so stream-json vstupom aj výstupom cez rúry (nie PTY).
// Každý riadok výstupu je JSON udalosť; frontend z nich skladá bubliny a karty nástrojov.
// Spustenie (účet, kľúče, env, login shell) je rovnaké ako pri PTY — `pty::plan_launch`.
use serde::Serialize;
use serde_json::Value;
#[cfg(target_os = "macos")]
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager};

use crate::account;
use crate::pty::{plan_launch, LaunchPlan, SpawnOpts};
use crate::state::AppState;

/// Koľko posledných správ z prepisu sa načíta do chatu (staršie sa nezobrazia).
const HISTORY_LIMIT: usize = 400;

pub struct ChatHandle {
    stdin: Arc<Mutex<ChildStdin>>,
    child: Arc<Mutex<Child>>,
    /// Pátička chatu: prostredie, priečinok a id session z jej spustenia.
    status: StatusCtx,
    /// Tab, pod ktorým chat beží (telefón podľa neho nájde chat).
    tab_id: String,
    /// Udalosti pre telefón (desktop ich dostáva cez Channel).
    events: tokio::sync::broadcast::Sender<Value>,
    /// Posledné limity 5h/7d zo streamu — statusline ich inak nemá odkiaľ vziať.
    rates: Arc<Mutex<Value>>,
}

/// Bežiaci chat pre telefón: id, session a odber udalostí.
pub struct ChatInfo {
    pub chat_id: String,
    pub session_id: String,
    pub events: tokio::sync::broadcast::Sender<Value>,
}

/// Chat bežiaci v tabu (alebo None, keď tab nemá spustený chat).
pub fn chat_info_for_tab(app: &AppState, tab_id: &str) -> Option<ChatInfo> {
    let map = app.chats.lock().unwrap();
    map.iter().find(|(_, h)| h.tab_id == tab_id).map(|(id, h)| ChatInfo {
        chat_id: id.clone(),
        session_id: h.status.session_id.clone(),
        events: h.events.clone(),
    })
}

pub fn chat_info(app: &AppState, chat_id: &str) -> Option<ChatInfo> {
    let map = app.chats.lock().unwrap();
    map.get(chat_id).map(|h| ChatInfo {
        chat_id: chat_id.to_string(),
        session_id: h.status.session_id.clone(),
        events: h.events.clone(),
    })
}

/// Čo pátička potrebuje o bežiacej session (platí, kým handle existuje).
#[derive(Clone)]
struct StatusCtx {
    env: BTreeMap<String, String>,
    cwd: PathBuf,
    session_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSpawnResult {
    chat_id: String,
    session_id: String,
    resumed: bool,
}

/// Argumenty, ktoré z interaktívneho `claude` spravia stream-json proces.
fn stream_args() -> Vec<String> {
    [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// Riadok výstupu → udalosť. Ne-JSON riadok (napr. výpis z login profilu) ide ako `raw`.
fn line_event(line: &str) -> Option<Value> {
    let t = line.trim();
    if t.is_empty() {
        return None;
    }
    match serde_json::from_str::<Value>(t) {
        Ok(v) if v.is_object() => Some(v),
        _ => Some(serde_json::json!({ "type": "raw", "text": t })),
    }
}

/// Z `rate_limit_event` si pamätá posledné 5h/7d limity. Statusline ich čaká v JSON-e
/// (`rate_limits.five_hour.used_percentage`), chat ich ale dostane len v streame.
fn capture_rate_limits(ev: &Value, rates: &Arc<Mutex<Value>>) {
    let Some(info) = ev
        .get("rate_limit_info")
        .or_else(|| ev.get("rate_limits"))
        .and_then(Value::as_object)
    else {
        return;
    };
    let Ok(mut lock) = rates.lock() else { return };
    if !lock.is_object() {
        *lock = serde_json::json!({});
    }
    let out = lock.as_object_mut().unwrap();
    for key in ["five_hour", "seven_day"] {
        if let Some(v) = info.get(key).and_then(Value::as_object) {
            write_rate(out, key, v);
        }
    }
    // niektoré verzie posielajú jeden limit s `rateLimitType`
    let kind = info.get("rateLimitType").or_else(|| info.get("rate_limit_type")).and_then(Value::as_str);
    let key = match kind {
        Some("five_hour") => Some("five_hour"),
        Some("seven_day") => Some("seven_day"),
        _ => None,
    };
    if let Some(key) = key {
        write_rate(out, key, info);
    }
}

fn write_rate(out: &mut serde_json::Map<String, Value>, key: &str, v: &serde_json::Map<String, Value>) {
    let pct = v
        .get("used_percentage")
        .and_then(Value::as_f64)
        .or_else(|| v.get("utilization").and_then(Value::as_f64).map(|u| u * 100.0));
    let resets = v.get("resets_at").or_else(|| v.get("resetsAt")).cloned();
    if pct.is_none() && resets.is_none() {
        return;
    }
    let entry = out.entry(key).or_insert_with(|| Value::Object(serde_json::Map::new()));
    let Some(entry) = entry.as_object_mut() else { return };
    if let Some(pct) = pct {
        entry.insert("used_percentage".into(), serde_json::json!(pct));
    }
    if let Some(resets) = resets {
        entry.insert("resets_at".into(), resets);
    }
}

fn do_spawn(handle: &AppHandle, opts: SpawnOpts, on_event: Channel<Value>) -> Result<ChatSpawnResult, String> {
    if opts.kind != "claude" {
        return Err("Chat vie len bežnú Claude session.".into());
    }
    let app = handle.state::<AppState>();
    let LaunchPlan { program, argv, env, cwd, session_id, resumed } = plan_launch(&app, &opts, &stream_args())?;
    // pátička potrebuje rovnaké prostredie a priečinok ako samotná session
    let status = StatusCtx { env: env.clone(), cwd: cwd.clone(), session_id: session_id.clone() };

    let mut child = Command::new(&program)
        .args(&argv)
        .env_clear()
        .envs(&env)
        .current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Nepodarilo sa spustiť claude: {e}"))?;
    let stdin = Arc::new(Mutex::new(child.stdin.take().ok_or("Zápis do session zlyhal.")?));
    let stdout = child.stdout.take().ok_or("Čítanie zo session zlyhalo.")?;
    let stderr = child.stderr.take().ok_or("Čítanie zo session zlyhalo.")?;
    let chat_id = uuid::Uuid::new_v4().to_string();
    let child = Arc::new(Mutex::new(child));
    // udalosti tečú aj na telefón (broadcast); desktop ich dostáva cez Channel
    let (events, _) = tokio::sync::broadcast::channel::<Value>(512);
    let rates = Arc::new(Mutex::new(Value::Null));

    // stdout: riadok = udalosť
    let out_events = on_event.clone();
    let out_bcast = events.clone();
    let out_rates = rates.clone();
    let out_thread = std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if let Some(ev) = line_event(&line) {
                capture_rate_limits(&ev, &out_rates);
                let _ = out_bcast.send(ev.clone());
                if out_events.send(ev).is_err() {
                    break;
                }
            }
        }
    });
    // stderr: chyby claude ukážeme v chate ako systémovú hlášku
    let err_events = on_event;
    let err_bcast = events.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            let Ok(line) = line else { break };
            if !line.trim().is_empty() {
                let ev = serde_json::json!({ "type": "stderr", "text": line });
                let _ = err_bcast.send(ev.clone());
                let _ = err_events.send(ev);
            }
        }
    });

    // čakanie na koniec bez držania zámku (kill musí ísť medzitým) → event chat-exit
    let wait_child = child.clone();
    let exit_handle = handle.clone();
    let exit_id = chat_id.clone();
    std::thread::spawn(move || {
        let code = loop {
            match wait_child.lock().unwrap().try_wait() {
                Ok(Some(st)) => break st.code().map(|c| c as i64).unwrap_or(-1),
                Ok(None) => {}
                Err(_) => break -1,
            }
            std::thread::sleep(Duration::from_millis(150));
        };
        let _ = out_thread.join();
        exit_handle.state::<AppState>().chats.lock().unwrap().remove(&exit_id);
        let _ = exit_handle.emit("chat-exit", serde_json::json!({ "chatId": exit_id, "code": code }));
    });

    app.chats.lock().unwrap().insert(
        chat_id.clone(),
        ChatHandle { stdin, child, status, tab_id: opts.tab_id.clone(), events, rates },
    );
    Ok(ChatSpawnResult { chat_id, session_id, resumed })
}

#[tauri::command]
pub async fn chat_spawn(handle: AppHandle, opts: SpawnOpts, on_event: Channel<Value>) -> Result<ChatSpawnResult, String> {
    tauri::async_runtime::spawn_blocking(move || do_spawn(&handle, opts, on_event))
        .await
        .map_err(|e| e.to_string())?
}

/// Pošle jeden JSON riadok na stdin (správa používateľa, prerušenie…).
#[tauri::command]
pub fn chat_write(app: tauri::State<'_, AppState>, chat_id: String, message: Value) -> Result<(), String> {
    write_line(&app, &chat_id, &message)
}

/// Zapíše jeden JSON riadok do bežiaceho chatu (desktop aj telefón).
pub fn write_line(app: &AppState, chat_id: &str, message: &Value) -> Result<(), String> {
    if !message.is_object() {
        return Err("Neplatná správa.".into());
    }
    // rúru držíme mimo zámku mapy — pomalý zápis nesmie blokovať ostatné taby a remote
    let stdin = {
        let map = app.chats.lock().unwrap();
        map.get(chat_id).ok_or("Session už neexistuje.")?.stdin.clone()
    };
    let mut line = message.to_string();
    line.push('\n');
    let mut s = stdin.lock().unwrap();
    s.write_all(line.as_bytes()).and_then(|_| s.flush()).map_err(|e| format!("Zápis do session zlyhal: {e}"))
}

#[tauri::command]
pub fn chat_kill(app: tauri::State<'_, AppState>, chat_id: String) -> Result<(), String> {
    // chýbajúca session nie je chyba (už skončila)
    if let Some(h) = app.chats.lock().unwrap().get(&chat_id) {
        let _ = h.child.lock().unwrap().kill();
    }
    Ok(())
}

/// Zabije všetky chat procesy (pri ukončení appky).
pub fn kill_all(app: &AppState) {
    for h in app.chats.lock().unwrap().values() {
        let _ = h.child.lock().unwrap().kill();
    }
}

// ─── Pátička chatu (statusline) ────────────────────────────────────────────────
// Chat nemá terminál, takže statusline od Claude Code nemá kto vykresliť. Appka preto
// spustí ten istý `statusLine` príkaz z nastavení (rovnaké ako v termináli) a pošle mu
// JSON, aký inak dostáva od Claude Code.

/// Priečinok s konfiguráciou session (prepisy, nastavenia). Main režim `WHCC_CONFIG_DIR` nemá.
fn config_dir_of(env: &BTreeMap<String, String>) -> PathBuf {
    env.get("WHCC_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| account::home().join(".claude"))
}

/// `statusLine` príkaz z nastavení; poradie ako v Claude Code: používateľ < projekt < local.
fn statusline_command(config_dir: &Path, cwd: &Path) -> Option<String> {
    let sources = [
        config_dir.join("settings.json"),
        cwd.join(".claude").join("settings.json"),
        cwd.join(".claude").join("settings.local.json"),
    ];
    let mut found = None;
    for file in sources {
        let Ok(text) = std::fs::read_to_string(&file) else { continue };
        let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
        let Some(sl) = v.get("statusLine") else { continue };
        let cmd = sl.as_str().map(str::to_owned).or_else(|| sl.get("command").and_then(Value::as_str).map(str::to_owned));
        if let Some(cmd) = cmd {
            let cmd = cmd.trim();
            if !cmd.is_empty() {
                found = Some(cmd.to_string());
            }
        }
    }
    found
}

/// Prepis session: `<config>/projects/*/<sessionId>.jsonl`.
fn transcript_path(config_dir: &Path, session_id: &str) -> Option<PathBuf> {
    let file = format!("{session_id}.jsonl");
    std::fs::read_dir(config_dir.join("projects"))
        .ok()?
        .filter_map(Result::ok)
        .map(|e| e.path().join(&file))
        .find(|p| p.is_file())
}

/// Posledný kus súboru — na tokeny stačí koniec prepisu, nie celý (môže mať desiatky MB).
fn tail_text(path: &Path, max: u64) -> Option<String> {
    use std::io::{Seek, SeekFrom};
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if len > max {
        f.seek(SeekFrom::Start(len - max)).ok()?;
    }
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

/// Posledná odpoveď hlavného vlákna → (vstupné tokeny, výstupné tokeny) do modulu „kontext“.
fn last_usage(text: &str) -> Option<(u64, u64)> {
    for line in text.lines().rev() {
        if !line.contains("\"usage\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        if v.get("type").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        if v.get("isSidechain").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let Some(usage) = v.get("message").and_then(|m| m.get("usage")) else { continue };
        let n = |k: &str| usage.get(k).and_then(Value::as_u64).unwrap_or(0);
        let input = n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens");
        if input > 0 {
            return Some((input, n("output_tokens")));
        }
    }
    None
}

/// Okno kontextu tak, ako ho vidí statusline: cloudové režimy majú vlastné (prológ session),
/// pri Claude platí okno modelu (appka drží autocompact na 350k pre 1M modely).
fn context_window(env: &BTreeMap<String, String>, model: &str) -> Option<u64> {
    if env.contains_key("WHCC_DEEPSEEK_KEY") {
        return Some(786_432); // rovnaké okno ako prológ v shell.rs
    }
    if env.contains_key("WHCC_GROK_KEY") {
        return env.get("WHCC_GROK_AUTOCOMPACT").and_then(|v| v.parse().ok());
    }
    if env.contains_key("WHCC_OU_KEY") {
        return env.get("WHCC_OU_AUTOCOMPACT").and_then(|v| v.parse().ok());
    }
    Some(if model.contains("[1m]") { 350_000 } else { 200_000 })
}

fn model_name(env: &BTreeMap<String, String>, model: &str) -> String {
    let model = model.trim();
    if !model.is_empty() {
        return model.to_string();
    }
    env.get("WHCC_DEEPSEEK_MODEL")
        .or_else(|| env.get("WHCC_GROK_MODEL"))
        .or_else(|| env.get("WHCC_OU_MODEL"))
        .cloned()
        .unwrap_or_default()
}

/// Prostredie statusline: bez autocompact okna (to ide v JSON) a s `ANTHROPIC_*`, ktoré inak
/// exportuje až prológ session — podľa nich statusline pozná cloudový režim aj zostatok.
fn statusline_env(ctx: &StatusCtx, theme: &str) -> BTreeMap<String, String> {
    let mut env = ctx.env.clone();
    env.remove("CLAUDE_CODE_AUTO_COMPACT_WINDOW");
    env.insert("CLAUDE_CONFIG_DIR".into(), config_dir_of(&ctx.env).to_string_lossy().into_owned());
    if let Some(key) = env.get("WHCC_DEEPSEEK_KEY").cloned() {
        env.insert("ANTHROPIC_AUTH_TOKEN".into(), key);
        env.insert("ANTHROPIC_BASE_URL".into(), "https://api.deepseek.com/anthropic".into());
        if let Some(m) = env.get("WHCC_DEEPSEEK_MODEL").cloned() {
            env.insert("ANTHROPIC_MODEL".into(), m);
        }
    } else if let Some(key) = env.get("WHCC_GROK_KEY").cloned() {
        env.insert("ANTHROPIC_AUTH_TOKEN".into(), key);
        env.insert("ANTHROPIC_BASE_URL".into(), "https://api.x.ai".into());
        if let Some(m) = env.get("WHCC_GROK_MODEL").cloned() {
            env.insert("ANTHROPIC_MODEL".into(), m);
        }
    } else if let Some(key) = env.get("WHCC_OU_KEY").cloned() {
        env.insert("ANTHROPIC_AUTH_TOKEN".into(), key);
        env.insert("ANTHROPIC_BASE_URL".into(), "https://api.openuncensored.com".into());
        if let Some(m) = env.get("WHCC_OU_MODEL").cloned() {
            env.insert("ANTHROPIC_MODEL".into(), m);
        }
    }
    env.insert("TERM".into(), "xterm-256color".into());
    env.insert("COLORTERM".into(), "truecolor".into());
    env.insert("CC_STATUSLINE_THEME".into(), if theme == "light" { "light" } else { "dark" }.into());
    env
}

/// Keychain služba, pod ktorou Claude Code drží token pre daný config priečinok
/// (`Claude Code-credentials-<sha256(configDir)[:8]>`; predvolený `~/.claude` je bez suffixu).
#[cfg(target_os = "macos")]
fn keychain_service(config_dir: &Path) -> String {
    let default = account::home().join(".claude");
    if default == config_dir {
        return "Claude Code-credentials".into();
    }
    let mut h = Sha256::new();
    h.update(config_dir.to_string_lossy().as_bytes());
    let hex = format!("{:x}", h.finalize());
    format!("Claude Code-credentials-{}", &hex[..8])
}

/// `security` môže čakať na odomknutie Keychainu alebo na povolenie prístupu —
/// pátička nesmie zamrznúť, preto rovnaký watchdog ako pri statusline.
#[cfg(target_os = "macos")]
fn run_security(service: &str) -> Option<Vec<u8>> {
    let mut child = Command::new("/usr/bin/security")
        .args(["find-generic-password", "-s", service, "-w"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let start = std::time::Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if start.elapsed() > std::time::Duration::from_secs(3) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            Err(_) => return None,
        }
    };
    let out = reader.join().ok()?;
    if !status.success() {
        return None;
    }
    Some(out)
}

/// Načíta 5h/7d usage z OAuth endpointu (to isté, čo `/usage`). Token ide z Keychainu
/// do curl-u cez stdin, nikdy cez argumenty ani do logu.
#[cfg(target_os = "macos")]
fn fetch_usage_rates(config_dir: &Path) -> Option<Value> {
    let service = keychain_service(config_dir);
    let stdout = run_security(&service)?;
    let cred: Value = serde_json::from_slice(&stdout).ok()?;
    let oauth = cred.get("claudeAiOauth")?;
    let token = oauth.get("accessToken")?.as_str()?;
    let expires = oauth.get("expiresAt").and_then(Value::as_f64).unwrap_or(0.0);
    let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as f64;
    // Claude Code ukladá ms; prijmi aj sekundy a neznámy tvar (endpoint vráti 401)
    let expires_ms = if expires > 1e12 {
        expires
    } else if expires > 1e9 {
        expires * 1000.0
    } else {
        0.0
    };
    if expires_ms > 0.0 && expires_ms < now_ms {
        return None; // CLI si token obnoví pri ďalšej session
    }
    let mut child = Command::new("/usr/bin/curl")
        .args(["-sS", "--max-time", "8", "-H", "@-", "https://api.anthropic.com/api/oauth/usage"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = write!(stdin, "Authorization: Bearer {token}\nanthropic-beta: oauth-2025-04-20\n");
    }
    let out = child.wait_with_output().ok()?;
    if !out.status.success() {
        return None;
    }
    serde_json::from_slice(&out.stdout).ok()
}

#[cfg(not(target_os = "macos"))]
fn fetch_usage_rates(_config_dir: &Path) -> Option<Value> {
    None
}

/// Endpoint vracia `five_hour`/`seven_day` s `utilization` už v percentách (0–100).
fn usage_to_rates(v: &Value) -> Value {
    let mut out = serde_json::Map::new();
    for (src, dst) in [("five_hour", "five_hour"), ("seven_day", "seven_day")] {
        let Some(w) = v.get(src).and_then(Value::as_object) else { continue };
        let pct = w
            .get("utilization")
            .and_then(Value::as_f64)
            .or_else(|| w.get("utilization_precise").and_then(Value::as_f64));
        let resets = w.get("resets_at").cloned();
        if pct.is_none() && resets.is_none() {
            continue;
        }
        let mut entry = serde_json::Map::new();
        if let Some(pct) = pct {
            entry.insert("used_percentage".into(), serde_json::json!(pct));
        }
        if let Some(resets) = resets {
            entry.insert("resets_at".into(), resets);
        }
        out.insert(dst.into(), Value::Object(entry));
    }
    Value::Object(out)
}

/// Usage endpoint je živší než stream; jeho hodnoty majú prednosť, stream doplní chýbajúce.
fn merge_rates(stream: &Value, usage: Option<Value>) -> Value {
    let mut out = match usage {
        Some(Value::Object(m)) => m,
        _ => serde_json::Map::new(),
    };
    if let Some(stream) = stream.as_object() {
        for (key, sv) in stream {
            let entry = out.entry(key.clone()).or_insert_with(|| serde_json::json!({}));
            if let (Some(entry), Some(sv)) = (entry.as_object_mut(), sv.as_object()) {
                for (k, v) in sv {
                    entry.entry(k.clone()).or_insert_with(|| v.clone());
                }
            }
        }
    }
    Value::Object(out)
}

/// Cache na 60 s, aby sa endpoint nepýtal pri každom prekreslení pátičky.
static USAGE_CACHE: Mutex<Option<(String, std::time::Instant, Option<Value>)>> = Mutex::new(None);

fn cached_usage_rates(ctx: &StatusCtx) -> Option<Value> {
    if ctx.env.contains_key("WHCC_DEEPSEEK_KEY")
        || ctx.env.contains_key("WHCC_GROK_KEY")
        || ctx.env.contains_key("WHCC_OU_KEY")
    {
        return None; // cloudové režimy limity 5h/7d nemajú
    }
    let dir = config_dir_of(&ctx.env);
    let key = dir.to_string_lossy().into_owned();
    let now = std::time::Instant::now();
    if let Ok(cache) = USAGE_CACHE.lock() {
        if let Some((k, at, val)) = cache.as_ref() {
            if k == &key && at.elapsed() < std::time::Duration::from_secs(60) {
                return val.clone();
            }
        }
    }
    let val = fetch_usage_rates(&dir).and_then(|v| {
        let rates = usage_to_rates(&v);
        (!rates.as_object().map(|o| o.is_empty()).unwrap_or(true)).then_some(rates)
    });
    if let Ok(mut cache) = USAGE_CACHE.lock() {
        *cache = Some((key, now, val.clone()));
    }
    val
}

/// Vstup, aký Claude Code posiela statusline (skript číta tieto polia).
fn status_input(
    ctx: &StatusCtx,
    model: &str,
    title: &str,
    window: Option<u64>,
    usage: (u64, u64),
    rates: &Value,
) -> Value {
    let transcript = transcript_path(&config_dir_of(&ctx.env), &ctx.session_id);
    let cwd = ctx.cwd.to_string_lossy().into_owned();
    let mut v = serde_json::json!({
        "hook_event_name": "Status",
        "session_id": ctx.session_id,
        "transcript_path": transcript.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
        "cwd": cwd,
        "model": { "id": model, "display_name": model },
        "workspace": { "current_dir": cwd, "project_dir": cwd },
        "output_style": { "name": "default" },
        "context_window": {
            "total_input_tokens": usage.0,
            "total_output_tokens": usage.1,
            "context_window_size": window,
        },
    });
    if rates.is_object() && !rates.as_object().map(|o| o.is_empty()).unwrap_or(true) {
        v["rate_limits"] = rates.clone();
    }
    let title = title.trim();
    if !title.is_empty() {
        v["session_name"] = Value::String(title.to_string());
    }
    v
}

/// Čísla pre dlaždice chatu. Kontext meria rovnako ako statusline skript: proti prahu
/// auto-kompakcie (okno − 33 000), nie proti celému oknu.
fn build_stats(model: &str, usage: (u64, u64), window: Option<u64>, rates: &Value) -> Value {
    let used = usage.0 + usage.1;
    let limit = window.map(|w| if w > 33_000 { w - 33_000 } else { w });
    let percent = limit
        .filter(|l| *l > 0)
        .map(|l| ((used as f64 / l as f64) * 100.0).round() as u64);
    let rate = |key: &str| -> Value {
        rates
            .get(key)
            .and_then(Value::as_object)
            .map(|v| {
                serde_json::json!({
                    "percent": v.get("used_percentage").and_then(Value::as_f64),
                    "resetsAt": v.get("resets_at").cloned().unwrap_or(Value::Null),
                })
            })
            .unwrap_or(Value::Null)
    };
    serde_json::json!({
        "model": model,
        "context": { "used": used, "limit": limit, "percent": percent },
        "fiveHour": rate("five_hour"),
        "sevenDay": rate("seven_day"),
    })
}

/// Spustí statusline príkaz s JSON na stdin a vráti jeho výstup (ANSI).
fn run_statusline(command: &str, env: &BTreeMap<String, String>, input: &Value) -> Option<String> {
    use std::time::{Duration, Instant};
    const LIMIT: Duration = Duration::from_secs(10);
    let mut child = Command::new("/bin/sh")
        .args(["-c", command])
        .env_clear()
        .envs(env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(input.to_string().as_bytes());
    } // drop zavrie rúru — inak by skript čakal na koniec vstupu
    // stdout čítame na vlastnom vlákne, aby plná rúra nezablokovala čakanie
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    // zaseknutý skript (sieť, zlý stav) nesmie zamraziť pátičku naveky
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if start.elapsed() > LIMIT {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => return None,
        }
    };
    let out = reader.join().ok()?;
    if !status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out).trim_end().to_string();
    (!text.trim().is_empty()).then_some(text)
}

/// Pátička chatu: výstup statusline príkazu (ANSI) alebo `None`, keď session už neexistuje,
/// `statusLine` nie je nastavený alebo príkaz zlyhal.
#[tauri::command]
pub async fn chat_statusline(
    handle: AppHandle,
    chat_id: String,
    model: String,
    title: String,
    theme: String,
) -> Result<Option<Value>, String> {
    let found = {
        let app = handle.state::<AppState>();
        let map = app.chats.lock().unwrap();
        map.get(&chat_id).map(|h| (h.status.clone(), h.rates.clone()))
    };
    let Some((ctx, rates)) = found else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || {
        let command = statusline_command(&config_dir_of(&ctx.env), &ctx.cwd);
        let model = model_name(&ctx.env, &model);
        let window = context_window(&ctx.env, &model);
        let transcript = transcript_path(&config_dir_of(&ctx.env), &ctx.session_id);
        let usage = transcript
            .as_deref()
            .and_then(|p| tail_text(p, 512 * 1024))
            .as_deref()
            .and_then(last_usage)
            .unwrap_or((0, 0));
        let stream_rates = rates.lock().map(|g| g.clone()).unwrap_or(Value::Null);
        let rates = merge_rates(&stream_rates, cached_usage_rates(&ctx));
        let text = command.and_then(|cmd| {
            let input = status_input(&ctx, &model, &title, window, usage, &rates);
            run_statusline(&cmd, &statusline_env(&ctx, &theme), &input)
        });
        let stats = build_stats(&model, usage, window, &rates);
        Some(serde_json::json!({ "text": text, "stats": stats }))
    })
    .await
    .map_err(|e| e.to_string())
}

/// Z riadkov prepisu nechá len správy používateľa a asistenta hlavného vlákna (bez subagentov
/// a meta vsuviek), posledných `limit`.
fn history_from_lines<'a>(lines: impl Iterator<Item = &'a str>, limit: usize) -> Vec<Value> {
    let mut out: Vec<Value> = lines
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|v| matches!(v.get("type").and_then(Value::as_str), Some("user" | "assistant")))
        .filter(|v| v.get("message").is_some())
        .filter(|v| !v.get("isSidechain").and_then(Value::as_bool).unwrap_or(false))
        .filter(|v| !v.get("isMeta").and_then(Value::as_bool).unwrap_or(false))
        .map(|v| serde_json::json!({ "type": v["type"], "message": v["message"] }))
        .collect();
    if out.len() > limit {
        out.drain(..out.len() - limit);
    }
    out
}

/// História konverzácie z prepisu `<config>/projects/*/<sessionId>.jsonl` (prázdna, keď neexistuje).
/// `-p --resume` starú konverzáciu znova nevypíše, preto ju chat načíta odtiaľto.
#[tauri::command]
pub async fn chat_history(handle: AppHandle, session_id: String) -> Result<Vec<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app = handle.state::<AppState>();
        session_history(&app, &session_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// História session z prepisu — spoločná pre desktop a telefón.
pub fn session_history(app: &AppState, session_id: &str) -> Result<Vec<Value>, String> {
    let config_dir = account::prepare_launch(app)?.session_config_dir;
    // overí aj tvar id (žiadne lomky ani bodky)
    if !account::session_file_exists(&config_dir, session_id) {
        return Ok(vec![]);
    }
    let dir = config_dir.join("projects");
    let file = format!("{session_id}.jsonl");
    let path = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path().join(&file))
        .find(|p| p.is_file())
        .ok_or("Prepis session sa nenašiel.")?;
    let text = std::fs::read_to_string(&path).map_err(|e| format!("Prepis sa nedá prečítať: {e}"))?;
    Ok(history_from_lines(text.lines(), HISTORY_LIMIT))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn riadok_na_udalost() {
        assert_eq!(line_event("  "), None);
        assert_eq!(line_event(r#"{"type":"result"}"#).unwrap()["type"], "result");
        let raw = line_event("ahoj z .zprofile").unwrap();
        assert_eq!(raw["type"], "raw");
        assert_eq!(raw["text"], "ahoj z .zprofile");
        // JSON, ktorý nie je objekt, je tiež len text
        assert_eq!(line_event("42").unwrap()["type"], "raw");
    }

    #[test]
    fn historia_len_hlavne_vlakno() {
        let lines = [
            r#"{"type":"summary","summary":"x"}"#,
            r#"{"type":"user","message":{"role":"user","content":"ahoj"}}"#,
            r#"{"type":"user","isMeta":true,"message":{"role":"user","content":"meta"}}"#,
            r#"{"type":"assistant","isSidechain":true,"message":{"role":"assistant","content":[]}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"čau"}]}}"#,
            "rozbitý riadok",
        ];
        let h = history_from_lines(lines.iter().copied(), 10);
        assert_eq!(h.len(), 2);
        assert_eq!(h[0]["message"]["content"], "ahoj");
        assert_eq!(h[1]["type"], "assistant");
        let h = history_from_lines(lines.iter().copied(), 1);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0]["type"], "assistant");
    }

    #[test]
    fn posledna_odpoved_da_tokeny() {
        let text = concat!(
            r#"{"type":"assistant","message":{"id":"a","usage":{"input_tokens":10,"cache_read_input_tokens":100,"output_tokens":5}}}"#,
            "\n",
            r#"{"type":"user","message":{"content":"x"}}"#,
            "\n",
            r#"{"type":"assistant","isSidechain":true,"message":{"id":"s","usage":{"input_tokens":999,"output_tokens":1}}}"#,
            "\n",
            r#"{"type":"assistant","message":{"id":"b","usage":{"input_tokens":7,"cache_creation_input_tokens":3,"cache_read_input_tokens":200,"output_tokens":9}}}"#,
            "\n",
        );
        // posledná odpoveď hlavného vlákna: vstup = 7 + 3 + 200, výstup = 9
        assert_eq!(last_usage(text), Some((210, 9)));
        assert_eq!(last_usage("nič"), None);
        assert_eq!(last_usage(r#"{"type":"assistant","message":{"usage":{"output_tokens":3}}}"#), None);
    }

    #[test]
    fn okno_podla_rezimu() {
        let mut deepseek = BTreeMap::new();
        deepseek.insert("WHCC_DEEPSEEK_KEY".to_string(), "k".to_string());
        assert_eq!(context_window(&deepseek, "deepseek-flash[1m]"), Some(786_432));

        let mut grok = BTreeMap::new();
        grok.insert("WHCC_GROK_KEY".to_string(), "k".to_string());
        grok.insert("WHCC_GROK_AUTOCOMPACT".to_string(), "500000".to_string());
        assert_eq!(context_window(&grok, "grok-4.7"), Some(500_000));

        let mut ou = BTreeMap::new();
        ou.insert("WHCC_OU_KEY".to_string(), "k".to_string());
        ou.insert("WHCC_OU_AUTOCOMPACT".to_string(), "786432".to_string());
        assert_eq!(context_window(&ou, "deepseek-v4.1-flash-1214-uncensored"), Some(786_432));

        let claude = BTreeMap::new();
        assert_eq!(context_window(&claude, "claude-opus-4-1"), Some(200_000));
        // 1M model appka oreže autocompact oknom 350k
        assert_eq!(context_window(&claude, "claude-opus-4-1[1m]"), Some(350_000));
    }

    #[test]
    fn statusline_prikaz_a_precedencia() {
        let dir = std::env::temp_dir().join(format!("whcc-statusline-{}", uuid::Uuid::new_v4()));
        let proj = dir.join("proj");
        std::fs::create_dir_all(proj.join(".claude")).unwrap();
        let write = |p: &Path, text: &str| std::fs::write(p, text).unwrap();
        write(&dir.join("settings.json"), r#"{"statusLine":{"type":"command","command":"user cmd"}}"#);
        assert_eq!(statusline_command(&dir, &proj), Some("user cmd".into()));
        write(&proj.join(".claude/settings.json"), r#"{"statusLine":{"command":"proj cmd"}}"#);
        assert_eq!(statusline_command(&dir, &proj), Some("proj cmd".into()));
        write(&proj.join(".claude/settings.local.json"), r#"{"statusLine":"local cmd"}"#);
        assert_eq!(statusline_command(&dir, &proj), Some("local cmd".into()));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn statusline_vrati_vystup_alebo_nic() {
        let mut env = BTreeMap::new();
        env.insert("PATH".to_string(), "/usr/bin:/bin".to_string());
        let input = serde_json::json!({"a": 1});
        assert_eq!(run_statusline("printf ok", &env, &input), Some("ok".into()));
        assert_eq!(run_statusline("cat", &env, &input), Some(input.to_string()));
        assert_eq!(run_statusline("exit 3", &env, &input), None);
        assert_eq!(run_statusline("printf ''", &env, &input), None);
    }

    #[test]
    fn vstup_pre_statusline() {
        let ctx = StatusCtx {
            env: BTreeMap::new(),
            cwd: PathBuf::from("/tmp/x"),
            session_id: "sid".into(),
        };
        let rates = serde_json::json!({"five_hour": {"used_percentage": 12.0, "resets_at": 1}});
        let v = status_input(&ctx, "deepseek-flash", "téma X", Some(786_432), (10, 5), &rates);
        assert_eq!(v["model"]["display_name"], "deepseek-flash");
        assert_eq!(v["context_window"]["context_window_size"], 786_432);
        assert_eq!(v["context_window"]["total_input_tokens"], 10);
        assert_eq!(v["rate_limits"]["five_hour"]["used_percentage"], 12.0);
        assert_eq!(v["session_name"], "téma X");
        assert_eq!(v["cwd"], "/tmp/x");
        let v = status_input(&ctx, "m", "", None, (0, 0), &Value::Null);
        assert!(v.get("session_name").is_none());
        assert!(v.get("rate_limits").is_none());
    }

    #[test]
    fn rate_limity_z_udalosti() {
        let rates = Arc::new(Mutex::new(Value::Null));
        capture_rate_limits(
            &serde_json::json!({"type":"rate_limit_event","rate_limit_info":{
                "five_hour":{"utilization":0.12,"resets_at":123},
                "seven_day":{"utilization":0.5,"resets_at":456}
            }}),
            &rates,
        );
        let v = rates.lock().unwrap().clone();
        assert_eq!(v["five_hour"]["used_percentage"], 12.0);
        assert_eq!(v["seven_day"]["used_percentage"], 50.0);
        assert_eq!(v["five_hour"]["resets_at"], 123);
        // jeden limit s rateLimitType sa pripojí k existujúcim
        capture_rate_limits(
            &serde_json::json!({"type":"rate_limit_event","rate_limit_info":{
                "rateLimitType":"five_hour","utilization":0.2,"resetsAt":789
            }}),
            &rates,
        );
        let v = rates.lock().unwrap().clone();
        assert_eq!(v["five_hour"]["used_percentage"], 20.0);
        assert_eq!(v["seven_day"]["used_percentage"], 50.0);
    }

    #[test]
    fn usage_endpoint_na_rate_limity() {
        let v = serde_json::json!({
            "five_hour": {"utilization": 100.0, "resets_at": "2026-12-05T18:49:59Z"},
            "seven_day": {"utilization": 26.0, "resets_at": "2026-12-06T15:59:59Z"}
        });
        let r = usage_to_rates(&v);
        assert_eq!(r["five_hour"]["used_percentage"], 100.0);
        assert_eq!(r["seven_day"]["used_percentage"], 26.0);
        assert_eq!(r["five_hour"]["resets_at"], "2026-12-05T18:49:59Z");
        // usage má prednosť, stream doplní chýbajúce
        let merged = merge_rates(
            &serde_json::json!({
                "five_hour": {"used_percentage": 10.0},
                "seven_day": {"used_percentage": 20.0}
            }),
            Some(r),
        );
        assert_eq!(merged["five_hour"]["used_percentage"], 100.0);
        assert_eq!(merged["seven_day"]["used_percentage"], 26.0);
        // usage bez resets_at doplní stream po poliach
        let partial = serde_json::json!({"five_hour": {"used_percentage": 100.0}});
        let merged = merge_rates(&serde_json::json!({"five_hour": {"resets_at": 123}}), Some(partial));
        assert_eq!(merged["five_hour"]["used_percentage"], 100.0);
        assert_eq!(merged["five_hour"]["resets_at"], 123);
        // bez usage ostane stream
        let only_stream = merge_rates(&serde_json::json!({"five_hour": {"used_percentage": 10.0}}), None);
        assert_eq!(only_stream["five_hour"]["used_percentage"], 10.0);
    }

    #[test]
    fn statistiky_pre_paticku() {
        let stats = build_stats(
            "claude-opus-5-5",
            (182_000, 0),
            Some(200_000),
            &serde_json::json!({
                "five_hour": {"used_percentage": 12.0, "resets_at": 1},
                "seven_day": {"used_percentage": 61.0, "resets_at": 2},
            }),
        );
        assert_eq!(stats["context"]["limit"], 167_000);
        assert_eq!(stats["context"]["percent"], 109);
        assert_eq!(stats["fiveHour"]["percent"], 12.0);
        assert_eq!(stats["sevenDay"]["percent"], 61.0);
        // bez limitov sú polia null, dlaždice ukážu „–"
        let empty = build_stats("claude", (0, 0), Some(200_000), &Value::Null);
        assert_eq!(empty["fiveHour"], Value::Null);
    }
}
