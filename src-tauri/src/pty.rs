// PTY: spustenie claude cez login shell, zlučovaný surový výstup cez Channel, zápis, resize, kill.
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager};

use crate::account::{self, AccountMode};
use crate::profile::expand_tilde;
use crate::shell;
use crate::state::{
    base_dir_setting, deepseek_model_setting, grok_model_limits, grok_model_setting, load_state_file, AppState,
};

const COALESCE_BYTES: usize = 32 * 1024;
const COALESCE_WINDOW: Duration = Duration::from_millis(8);
/// Pri koľkých tokenoch kontextu claude session spustí autocompact.
const AUTO_COMPACT_WINDOW: &str = "350000";

pub struct PtyHandle {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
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

fn do_spawn(handle: &AppHandle, opts: SpawnOpts, on_data: Channel<InvokeResponseBody>) -> Result<SpawnResult, String> {
    let app = handle.state::<AppState>();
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
    // čistý shell sa účtu netýka: prepare_launch by v režime apiKey/DeepSeek/Grok zlyhal na chýbajúcom kľúči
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
    let program = if is_shell { shell::user_shell() } else { shell::login_shell() };
    let mut cmd = CommandBuilder::new(&program);
    cmd.env_clear();
    for (k, v) in &env {
        cmd.env(k, v);
    }
    if launcher_script.is_some() || is_shell {
        // launcher: už úplný argv (-l -c SCRIPT_LAUNCHER launcher <cesta> …)
        // shell: len -l, žiadny -c ani skript
        cmd.args(&claude_args);
    } else {
        cmd.args(shell::zsh_argv(&claude_args));
    }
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

    // čítacie vlákno → zlučovač → Channel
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
    std::thread::spawn(move || {
        coalesce_loop(rx, |bytes| on_data.send(InvokeResponseBody::Raw(bytes)).is_ok());
        let _ = done_tx.send(());
    });

    // čakanie na koniec procesu → pty-exit (až po odoslaní zvyšku výstupu)
    let exit_handle = handle.clone();
    let exit_id = pty_id.clone();
    std::thread::spawn(move || {
        let code = child.wait().map(|s| s.exit_code() as i64).unwrap_or(-1);
        let _ = done_rx.recv_timeout(Duration::from_millis(500));
        let app = exit_handle.state::<AppState>();
        app.ptys.lock().unwrap().remove(&exit_id);
        let _ = exit_handle.emit("pty-exit", serde_json::json!({ "ptyId": exit_id, "code": code }));
    });

    app.ptys.lock().unwrap().insert(pty_id.clone(), PtyHandle { master: pair.master, writer, killer });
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

#[tauri::command]
pub fn pty_write(app: tauri::State<'_, AppState>, pty_id: String, data: String) -> Result<(), String> {
    let mut map = app.ptys.lock().unwrap();
    let h = map.get_mut(&pty_id).ok_or("Session už neexistuje.")?;
    h.writer.write_all(data.as_bytes()).and_then(|_| h.writer.flush()).map_err(|e| format!("Zápis do terminálu zlyhal: {e}"))
}

#[tauri::command]
pub fn pty_resize(app: tauri::State<'_, AppState>, pty_id: String, cols: u16, rows: u16) -> Result<(), String> {
    let map = app.ptys.lock().unwrap();
    let h = map.get(&pty_id).ok_or("Session už neexistuje.")?;
    h.master
        .resize(PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 })
        .map_err(|e| format!("Zmena veľkosti zlyhala: {e}"))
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
}
