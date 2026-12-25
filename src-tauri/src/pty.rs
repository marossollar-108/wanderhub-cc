// PTY: spustenie claude cez login shell, zlučovaný surový výstup cez Channel, zápis, resize, kill.
// Pre Remote z mobilu drží každé PTY aj kruhový buffer posledného výstupu (replay pri pripojení),
// posledný titulok (aktivita) a broadcast pre WebSocket klientov.
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager};

use crate::account::{self, AccountMode};
use crate::profile::expand_tilde;
use crate::shell;
use crate::state::{
    base_dir_setting, deepseek_model_setting, grok_model_limits, grok_model_setting, load_state_file,
    openuncensored_model_limits, openuncensored_model_setting, AppState,
};

const COALESCE_BYTES: usize = 32 * 1024;
const COALESCE_WINDOW: Duration = Duration::from_millis(8);
/// Koľko posledného výstupu sa posiela telefónu pri pripojení (replay).
pub const RING_BYTES: usize = 256 * 1024;
/// Pri koľkých tokenoch kontextu claude session spustí autocompact.
const AUTO_COMPACT_WINDOW: &str = "350000";

/// Čo z PTY zdieľa desktop, telefon a lišta tabov.
pub struct PtyShared {
    pub pty_id: String,
    pub tab_id: String,
    ring: Mutex<VecDeque<u8>>,
    /// Živý výstup pre WebSocket klientov (26 KB/8 ms zlučovanie ako pre desktop).
    pub output: tokio::sync::broadcast::Sender<Vec<u8>>,
    /// Kód ukončenia procesu (telefon sa dozvie aj bez Tauri eventu).
    pub exit: tokio::sync::broadcast::Sender<i64>,
    title: Mutex<String>,
    busy: AtomicBool,
    worked: AtomicBool,
    last_output: Mutex<Instant>,
    /// Aktuálna veľkosť PTY (telefon ju dostane pri pripojení).
    size: Mutex<(u16, u16)>,
    /// Kto drží veľkosť: "desktop" (default) alebo "remote".
    size_owner: Mutex<String>,
}

impl PtyShared {
    fn new(pty_id: &str, tab_id: &str, cols: u16, rows: u16) -> Arc<Self> {
        let (output, _) = tokio::sync::broadcast::channel(512);
        let (exit, _) = tokio::sync::broadcast::channel(8);
        Arc::new(Self {
            pty_id: pty_id.to_string(),
            tab_id: tab_id.to_string(),
            ring: Mutex::new(VecDeque::with_capacity(RING_BYTES)),
            output,
            exit,
            title: Mutex::new(String::new()),
            busy: AtomicBool::new(false),
            worked: AtomicBool::new(false),
            last_output: Mutex::new(Instant::now()),
            size: Mutex::new((cols.max(1), rows.max(1))),
            size_owner: Mutex::new("desktop".into()),
        })
    }

    /// Zapíše výstup do kruhového buffera a rozošle ho pripojeným telefónom.
    fn push_output(&self, bytes: &[u8]) {
        // broadcast ide ešte pod zámkom buffera, aby ring_and_subscribe nikdy
        // nedostal ten istý výstup dvakrát (raz z buffera, raz z broadcastu)
        let mut ring = self.ring.lock().unwrap();
        ring.extend(bytes.iter().copied());
        // nad limit zahoď najstaršie bajty (replay je len posledných 256 KB)
        let over = ring.len().saturating_sub(RING_BYTES);
        if over > 0 {
            ring.drain(..over);
        }
        *self.last_output.lock().unwrap() = Instant::now();
        let _ = self.output.send(bytes.to_vec());
    }

    /// Posledných `RING_BYTES` výstupu a odber živého výstupu bez duplikátu či medzery.
    pub fn ring_and_subscribe(
        &self,
    ) -> (Vec<u8>, tokio::sync::broadcast::Receiver<Vec<u8>>) {
        let ring = self.ring.lock().unwrap();
        let rx = self.output.subscribe();
        (ring.iter().copied().collect(), rx)
    }

    /// Posledných `RING_BYTES` výstupu (pre nové pripojenie telefónu).
    pub fn ring_bytes(&self) -> Vec<u8> {
        self.ring.lock().unwrap().iter().copied().collect()
    }

    /// Nový titulok z OSC 0/2; `true`, keď sa zmenil stav aktivity.
    fn set_title(&self, next: &str) -> bool {
        let mut title = self.title.lock().unwrap();
        if *title == next {
            return false;
        }
        let before = self.activity();
        *title = next.to_string();
        let busy = crate::remote::is_busy_title(next);
        self.busy.store(busy, Ordering::Relaxed);
        if busy {
            self.worked.store(true, Ordering::Relaxed);
        }
        self.activity() != before
    }

    /// `working` | `waiting` | `idle` (rovnaká logika ako bodka v lište na Macu).
    pub fn activity(&self) -> &'static str {
        if self.busy.load(Ordering::Relaxed) {
            "working"
        } else if self.worked.load(Ordering::Relaxed) {
            "waiting"
        } else {
            "idle"
        }
    }

    pub fn title(&self) -> String {
        self.title.lock().unwrap().clone()
    }

    /// Unix čas posledného výstupu v ms.
    pub fn last_output_ms(&self) -> u64 {
        let elapsed = self.last_output.lock().unwrap().elapsed();
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        now.saturating_sub(elapsed.as_millis() as u64)
    }

    pub fn size(&self) -> (u16, u16) {
        *self.size.lock().unwrap()
    }

    pub fn set_size(&self, cols: u16, rows: u16) {
        *self.size.lock().unwrap() = (cols.max(1), rows.max(1));
    }

    pub fn owner(&self) -> String {
        self.size_owner.lock().unwrap().clone()
    }

    pub fn set_owner(&self, owner: &str) {
        *self.size_owner.lock().unwrap() = if owner == "remote" { "remote".into() } else { "desktop".into() };
    }
}

pub struct PtyHandle {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pub shared: Arc<PtyShared>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct SpawnOpts {
    pub tab_id: String,
    pub kind: String,
    pub folder: String,
    pub cols: u16,
    pub rows: u16,
    pub session_id: Option<String>,
    pub launcher: Option<String>,
    pub launcher_args: Option<String>,
    pub launchers_dir: Option<String>,
    pub appearance: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnResult {
    pty_id: String,
    session_id: String,
    resumed: bool,
}

/// Pracovný priečinok `baseDir/folder`; musí existovať a byť priečinok.
pub fn resolve_cwd(base_dir: &str, folder: &str) -> Result<std::path::PathBuf, String> {
    let base = expand_tilde(base_dir);
    let folder = folder.trim();
    let cwd = if folder.is_empty() {
        base
    } else {
        let f = std::path::Path::new(folder);
        if f.is_absolute() || f.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
            return Err(format!("Neplatný priečinok „{folder}“."));
        }
        base.join(f)
    };
    if !cwd.is_dir() {
        return Err(format!("Priečinok „{}“ neexistuje.", cwd.display()));
    }
    Ok(cwd)
}

/// Zlučuje kúsky výstupu do 32 KB alebo 8 ms a posiela ich ako surové bajty.
fn coalesce_loop(rx: mpsc::Receiver<Vec<u8>>, mut send: impl FnMut(Vec<u8>) -> bool) {
    while let Ok(first) = rx.recv() {
        let mut buf = first;
        let deadline = Instant::now() + COALESCE_WINDOW;
        let mut closed = false;
        while buf.len() < COALESCE_BYTES {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            match rx.recv_timeout(left) {
                Ok(chunk) => buf.extend_from_slice(&chunk),
                Err(mpsc::RecvTimeoutError::Timeout) => break,
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    closed = true;
                    break;
                }
            }
        }
        if !send(buf) || closed {
            break;
        }
    }
}

/// Hľadá titulky `ESC ] 0 ; … BEL` a `ESC ] 2 ; … ESC \` (Claude Code ich posiela pri práci).
/// Stav prechádza medzi kúskami výstupu, pretože titulok môže prísť rozdelený.
#[derive(Default)]
pub struct TitleScanner {
    state: u8,
    kind: Option<u8>,
    buf: Vec<u8>,
}

impl TitleScanner {
    pub fn feed(&mut self, bytes: &[u8]) -> Option<String> {
        let mut found = None;
        for &b in bytes {
            match self.state {
                0 => {
                    if b == 0x1b {
                        self.state = 1;
                    }
                }
                1 => match b {
                    b']' => {
                        self.state = 2;
                        self.kind = None;
                        self.buf.clear();
                    }
                    0x1b => {} // dva ESC za sebou
                    _ => self.state = 0,
                },
                2 => match b {
                    b'0' | b'2' => {
                        self.kind = Some(b);
                        self.state = 3;
                    }
                    _ => self.state = 0,
                },
                3 => {
                    if b == b';' {
                        self.buf.clear();
                        self.state = 4;
                    } else {
                        self.state = 0;
                    }
                }
                4 => {
                    if b == 0x07 {
                        if matches!(self.kind, Some(b'0' | b'2')) {
                            found = Some(String::from_utf8_lossy(&self.buf).to_string());
                        }
                        self.state = 0;
                        self.buf.clear();
                    } else if b == 0x1b {
                        if matches!(self.kind, Some(b'0' | b'2')) {
                            found = Some(String::from_utf8_lossy(&self.buf).to_string());
                        }
                        self.state = 5;
                        self.buf.clear();
                    } else if self.buf.len() < 4096 {
                        self.buf.push(b);
                    }
                }
                // ESC \ za telom titulku — prvý znak po ESC zahodíme
                _ => self.state = 0,
            }
        }
        found
    }
}

/// Pripravené spustenie: program, celý argv, prostredie a priečinok (zdieľa PTY aj chat).
pub struct LaunchPlan {
    pub program: String,
    pub argv: Vec<String>,
    pub env: std::collections::BTreeMap<String, String>,
    pub cwd: std::path::PathBuf,
    pub session_id: String,
    pub resumed: bool,
}

/// Pripraví spustenie session podľa `opts`. `extra_claude_args` sa pridajú na koniec argumentov
/// `claude` (len druh `claude`; chat tak pridá `-p --input-format stream-json …`).
pub fn plan_launch(app: &AppState, opts: &SpawnOpts, extra_claude_args: &[String]) -> Result<LaunchPlan, String> {
    if !matches!(opts.kind.as_str(), "claude" | "login" | "launcher" | "shell") {
        return Err("Neznámy druh session.".into());
    }
    let is_shell = opts.kind == "shell";
    let state = load_state_file(&app.state_path());
    let cwd = resolve_cwd(&base_dir_setting(&state), &opts.folder)?;
    // skript spúšťača sa overí pred prípravou účtu (symlinky), nech zlá cesta nič nezapíše
    let launcher_script = if opts.kind == "launcher" {
        Some(crate::launcher::resolve_script(
            opts.launchers_dir.as_deref(),
            opts.launcher.as_deref().unwrap_or(""),
        )?)
    } else {
        None
    };
    // čistý shell sa účtu netýka: prepare_launch by v režime apiKey/cloud zlyhal na chýbajúcom kľúči
    let launch = if is_shell { None } else { Some(account::prepare_launch(&app)?) };
    // `WHCC_CONFIG_DIR` z pripraveného účtu; pre shell `launch` nie je
    let env_config_dir = launch.as_ref().and_then(|l| l.env_config_dir.clone());

    // API kľúč len pre claude session a spúšťač (prihlásenie a shell ho nepotrebujú)
    let api_key = match &launch {
        Some(l) if opts.kind != "login" && l.mode == AccountMode::ApiKey => Some(
            crate::secure::read_api_key(&app)?.ok_or("API kľúč nie je uložený. Ulož ho v Nastaveniach → Účet.")?,
        ),
        _ => None,
    };
    let deepseek_key = match &launch {
        Some(l) if opts.kind != "login" && l.mode == AccountMode::DeepSeek => Some(
            crate::secure::read_deepseek_key(&app)?.ok_or("DeepSeek API kľúč nie je uložený. Ulož ho v Nastaveniach → Účet.")?,
        ),
        _ => None,
    };
    let grok_key = match &launch {
        Some(l) if opts.kind != "login" && l.mode == AccountMode::Grok => Some(
            crate::secure::read_grok_key(&app)?.ok_or("Grok API kľúč nie je uložený. Ulož ho v Nastaveniach → Účet.")?,
        ),
        _ => None,
    };
    let openuncensored_key = match &launch {
        Some(l) if opts.kind != "login" && l.mode == AccountMode::OpenUncensored => Some(
            crate::secure::read_openuncensored_key(&app)?
                .ok_or("OpenUncensored API kľúč nie je uložený. Ulož ho v Nastaveniach → Účet.")?,
        ),
        _ => None,
    };

    let (session_id, resumed, claude_args) = if opts.kind == "login" {
        (String::new(), false, shell::login_args())
    } else if is_shell {
        // čistý login shell: žiadna session, žiadny skript
        (String::new(), false, shell::shell_argv())
    } else if let Some(script) = &launcher_script {
        let args = crate::launcher::split_args(opts.launcher_args.as_deref().unwrap_or(""))?;
        (String::new(), false, shell::launcher_argv(&script.to_string_lossy(), &args))
    } else {
        let launch = launch.as_ref().ok_or("Chýba pripravený účet.")?;
        let (id, resumed) = account::pick_session(&launch.session_config_dir, opts.session_id.as_deref());
        let mut args = shell::session_args(&id, resumed);
        // autocompact zapnutý vždy (okno je v env, viď nižšie); samotné okno ho nezapne
        let mut settings = serde_json::json!({"autoCompactEnabled": true});
        // téma Claude Code zladená so svetlosťou okna (argumenty idú pozične, nikdy zreťazené)
        if let Some(ap @ ("light" | "dark")) = opts.appearance.as_deref() {
            let claude_json = match &launch.env_config_dir {
                None => account::home().join(".claude.json"),
                Some(d) => d.join(".claude.json"),
            };
            if let Some(t) = crate::cctheme::for_launch(&launch.session_config_dir, &claude_json, ap) {
                settings["theme"] = t.into();
            }
        }
        args.push("--settings".to_string());
        args.push(settings.to_string());
        args.extend(extra_claude_args.iter().cloned());
        (id, resumed, args)
    };

    let mut env = if is_shell {
        // shell nemá WHCC_*, autocompact okno ani DeepSeek smerovanie
        shell::build_shell_env(std::env::vars(), &account::home())
    } else {
        shell::build_env(std::env::vars(), &account::home(), env_config_dir.as_deref(), api_key.as_deref())
    };
    if opts.kind != "login" && launcher_script.is_none() && !is_shell {
        env.insert("CLAUDE_CODE_AUTO_COMPACT_WINDOW".into(), AUTO_COMPACT_WINDOW.into());
    }
    if let Some(key) = &deepseek_key {
        shell::add_deepseek_env(&mut env, key, &deepseek_model_setting(&state));
    }
    if let Some(key) = &grok_key {
        let model = grok_model_setting(&state);
        let (context, autocompact) = grok_model_limits(&model);
        shell::add_grok_env(&mut env, key, &model, context, autocompact);
    }
    if let Some(key) = &openuncensored_key {
        let model = openuncensored_model_setting(&state);
        let (context, autocompact) = openuncensored_model_limits(&model);
        shell::add_openuncensored_env(&mut env, key, &model, context, autocompact);
    }
    let program = if is_shell { shell::user_shell() } else { shell::login_shell() };
    let argv = if launcher_script.is_some() || is_shell {
        // launcher: už úplný argv (-l -c SCRIPT_LAUNCHER launcher <cesta> …)
        // shell: len -l, žiadny -c ani skript
        claude_args
    } else {
        shell::zsh_argv(&claude_args)
    };
    Ok(LaunchPlan { program, argv, env, cwd, session_id, resumed })
}

fn do_spawn(handle: &AppHandle, opts: SpawnOpts, on_data: Channel<InvokeResponseBody>) -> Result<SpawnResult, String> {
    let app = handle.state::<AppState>();
    let LaunchPlan { program, argv, env, cwd, session_id, resumed } = plan_launch(&app, &opts, &[])?;
    let mut cmd = CommandBuilder::new(&program);
    cmd.env_clear();
    for (k, v) in &env {
        cmd.env(k, v);
    }
    cmd.args(&argv);
    cmd.cwd(&cwd);

    let size = PtySize { rows: opts.rows.max(1), cols: opts.cols.max(1), pixel_width: 0, pixel_height: 0 };
    let pair = native_pty_system().openpty(size).map_err(|e| format!("Nepodarilo sa otvoriť terminál: {e}"))?;
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| {
        let name = std::path::Path::new(&program).file_name().and_then(|n| n.to_str()).unwrap_or("shell");
        format!("Nepodarilo sa spustiť {name}: {e}")
    })?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| format!("Čítanie z terminálu zlyhalo: {e}"))?;
    let writer = pair.master.take_writer().map_err(|e| format!("Zápis do terminálu zlyhal: {e}"))?;
    let killer = child.clone_killer();

    let pty_id = uuid::Uuid::new_v4().to_string();
    let shared = PtyShared::new(&pty_id, &opts.tab_id, opts.cols, opts.rows);

    // čítacie vlákno → zlučovač → Channel + kruhový buffer + broadcast pre telefón
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });
    let (done_tx, done_rx) = mpsc::channel::<()>();
    let stream_shared = shared.clone();
    let stream_handle = handle.clone();
    std::thread::spawn(move || {
        let mut scanner = TitleScanner::default();
        coalesce_loop(rx, |bytes| {
            stream_shared.push_output(&bytes);
            // titulok od Claude Code = pracuje / čaká (rovnaká logika ako bodka v lište)
            if let Some(title) = scanner.feed(&bytes) {
                if stream_shared.set_title(&title) {
                    crate::remote::notify_activity(&stream_handle, &stream_shared);
                }
            }
            on_data.send(InvokeResponseBody::Raw(bytes)).is_ok()
        });
        let _ = done_tx.send(());
    });

    // čakanie na koniec procesu → pty-exit (až po odoslaní zvyšku výstupu)
    let exit_handle = handle.clone();
    let exit_id = pty_id.clone();
    let exit_shared = shared.clone();
    std::thread::spawn(move || {
        let code = child.wait().map(|s| s.exit_code() as i64).unwrap_or(-1);
        let _ = done_rx.recv_timeout(Duration::from_millis(500));
        let app = exit_handle.state::<AppState>();
        app.ptys.lock().unwrap().remove(&exit_id);
        // telefón sa o konci dozvie aj cez WebSocket, nielen z Tauri eventu
        let _ = exit_shared.exit.send(code);
        crate::remote::notify_exit(&exit_handle, &exit_shared, code);
        let _ = exit_handle.emit("pty-exit", serde_json::json!({ "ptyId": exit_id, "code": code }));
    });

    app.ptys.lock().unwrap().insert(
        pty_id.clone(),
        PtyHandle { master: pair.master, writer, killer, shared },
    );
    Ok(SpawnResult { pty_id, session_id, resumed })
}

#[tauri::command]
pub async fn pty_spawn(
    handle: AppHandle,
    opts: SpawnOpts,
    on_data: Channel<InvokeResponseBody>,
) -> Result<SpawnResult, String> {
    tauri::async_runtime::spawn_blocking(move || do_spawn(&handle, opts, on_data))
        .await
        .map_err(|e| e.to_string())?
}

/// Zápis do PTY (desktop aj telefón).
pub fn write_pty(app: &AppState, pty_id: &str, data: &str) -> Result<(), String> {
    let mut map = app.ptys.lock().unwrap();
    let h = map.get_mut(pty_id).ok_or("Session už neexistuje.")?;
    h.writer.write_all(data.as_bytes()).and_then(|_| h.writer.flush()).map_err(|e| format!("Zápis do terminálu zlyhal: {e}"))
}

/// Zmena veľkosti PTY (desktop aj telefón); veľkosť si pamätá aj pre nových klientov.
pub fn resize_pty(app: &AppState, pty_id: &str, cols: u16, rows: u16) -> Result<(), String> {
    let map = app.ptys.lock().unwrap();
    let h = map.get(pty_id).ok_or("Session už neexistuje.")?;
    h.master
        .resize(PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 })
        .map_err(|e| format!("Zmena veľkosti zlyhala: {e}"))?;
    h.shared.set_size(cols, rows);
    Ok(())
}

/// PTY bežiaci v tabu (pre Remote).
pub fn shared_for_tab(app: &AppState, tab_id: &str) -> Option<Arc<PtyShared>> {
    app.ptys
        .lock()
        .unwrap()
        .values()
        .find(|h| h.shared.tab_id == tab_id)
        .map(|h| h.shared.clone())
}

/// Je v tabe spustená session?
pub fn tab_running(app: &AppState, tab_id: &str) -> bool {
    shared_for_tab(app, tab_id).is_some()
}

#[tauri::command]
pub fn pty_write(app: tauri::State<'_, AppState>, pty_id: String, data: String) -> Result<(), String> {
    write_pty(&app, &pty_id, &data)
}

#[tauri::command]
pub fn pty_resize(app: tauri::State<'_, AppState>, pty_id: String, cols: u16, rows: u16) -> Result<(), String> {
    resize_pty(&app, &pty_id, cols, rows)
}

#[tauri::command]
pub fn pty_kill(app: tauri::State<'_, AppState>, pty_id: String) -> Result<(), String> {
    // chýbajúca session nie je chyba (už skončila)
    if let Some(h) = app.ptys.lock().unwrap().get_mut(&pty_id) {
        let _ = h.killer.kill();
    }
    Ok(())
}

/// Zabije všetky bežiace PTY (pri ukončení appky).
pub fn kill_all(app: &AppState) {
    for h in app.ptys.lock().unwrap().values_mut() {
        let _ = h.killer.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cwd_overenie() {
        let d = std::env::temp_dir().join(format!("whcc-t-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(d.join("repo")).unwrap();
        let base = d.to_str().unwrap();
        assert_eq!(resolve_cwd(base, "repo").unwrap(), d.join("repo"));
        assert_eq!(resolve_cwd(base, "").unwrap(), d);
        assert!(resolve_cwd(base, "neni").is_err());
        assert!(resolve_cwd(base, "../x").is_err());
        assert!(resolve_cwd(base, "/etc").is_err());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn zlucovanie() {
        let (tx, rx) = mpsc::channel();
        for _ in 0..3 {
            tx.send(vec![1u8; 10]).unwrap();
        }
        tx.send(vec![2u8; COALESCE_BYTES]).unwrap();
        drop(tx);
        let mut out = vec![];
        coalesce_loop(rx, |b| {
            out.push(b);
            true
        });
        let total: usize = out.iter().map(|b| b.len()).sum();
        assert_eq!(total, 30 + COALESCE_BYTES);
        assert!(out.len() <= 2);
    }

    #[test]
    fn titulok_z_osc_prechadza_medzi_kuskami() {
        let mut s = TitleScanner::default();
        assert_eq!(s.feed(b"\x1b]0;clau"), None);
        assert_eq!(s.feed(b"de"), None);
        assert_eq!(s.feed(b"\x07zvysok"), Some("claude".into()));
        // OSC 2 s ukončením ESC \
        assert_eq!(s.feed(b"\x1b]2;\xe2\x9c\xb3 hotovo\x1b\\x"), Some("✳ hotovo".into()));
        // iné OSC sa ignorujú
        assert_eq!(s.feed(b"\x1b]4;1;rgb:00/00/00\x07"), None);
    }

    #[test]
    fn kruhovy_buffer_drzi_poslednych_256kb() {
        let sh = PtyShared::new("p", "t", 80, 24);
        sh.push_output(&[1u8; RING_BYTES + 10]);
        let ring = sh.ring_bytes();
        assert_eq!(ring.len(), RING_BYTES);
        assert_eq!(ring[ring.len() - 1], 1);
        sh.push_output(&[2u8]);
        let ring = sh.ring_bytes();
        assert_eq!(ring.len(), RING_BYTES);
        assert_eq!(ring[ring.len() - 1], 2);
    }

    #[test]
    fn aktivita_podla_titulku() {
        let sh = PtyShared::new("p", "t", 80, 24);
        assert_eq!(sh.activity(), "idle");
        sh.set_title("◐ pracujem");
        assert_eq!(sh.activity(), "working");
        sh.set_title("✳ čakám");
        assert_eq!(sh.activity(), "waiting");
        // rovnaký titulok dvakrát nehlási zmenu aktivity
        assert!(!sh.set_title("✳ čakám"));
    }

    #[test]
    fn vlastnik_velkosti() {
        let sh = PtyShared::new("p", "t", 80, 24);
        assert_eq!(sh.owner(), "desktop");
        sh.set_owner("remote");
        assert_eq!(sh.owner(), "remote");
        sh.set_owner("čokoľvek");
        assert_eq!(sh.owner(), "desktop");
        sh.set_size(120, 40);
        assert_eq!(sh.size(), (120, 40));
    }
}
