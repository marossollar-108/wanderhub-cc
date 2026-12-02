// Chatový režim tabu (prototyp): `claude -p` so stream-json vstupom aj výstupom cez rúry (nie PTY).
// Každý riadok výstupu je JSON udalosť; frontend z nich skladá bubliny a karty nástrojov.
// Spustenie (účet, kľúče, env, login shell) je rovnaké ako pri PTY — `pty::plan_launch`.
use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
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
    stdin: ChildStdin,
    child: Arc<Mutex<Child>>,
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

fn do_spawn(handle: &AppHandle, opts: SpawnOpts, on_event: Channel<Value>) -> Result<ChatSpawnResult, String> {
    if opts.kind != "claude" {
        return Err("Chat vie len bežnú Claude session.".into());
    }
    let app = handle.state::<AppState>();
    let LaunchPlan { program, argv, env, cwd, session_id, resumed } = plan_launch(&app, &opts, &stream_args())?;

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
    let stdin = child.stdin.take().ok_or("Zápis do session zlyhal.")?;
    let stdout = child.stdout.take().ok_or("Čítanie zo session zlyhalo.")?;
    let stderr = child.stderr.take().ok_or("Čítanie zo session zlyhalo.")?;
    let chat_id = uuid::Uuid::new_v4().to_string();
    let child = Arc::new(Mutex::new(child));

    // stdout: riadok = udalosť
    let out_events = on_event.clone();
    let out_thread = std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if let Some(ev) = line_event(&line) {
                if out_events.send(ev).is_err() {
                    break;
                }
            }
        }
    });
    // stderr: chyby claude ukážeme v chate ako systémovú hlášku
    let err_events = on_event;
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            let Ok(line) = line else { break };
            if !line.trim().is_empty() {
                let _ = err_events.send(serde_json::json!({ "type": "stderr", "text": line }));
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

    app.chats.lock().unwrap().insert(chat_id.clone(), ChatHandle { stdin, child });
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
    if !message.is_object() {
        return Err("Neplatná správa.".into());
    }
    let mut map = app.chats.lock().unwrap();
    let h = map.get_mut(&chat_id).ok_or("Session už neexistuje.")?;
    let mut line = message.to_string();
    line.push('\n');
    h.stdin
        .write_all(line.as_bytes())
        .and_then(|_| h.stdin.flush())
        .map_err(|e| format!("Zápis do session zlyhal: {e}"))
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
        let config_dir = account::prepare_launch(&app)?.session_config_dir;
        // overí aj tvar id (žiadne lomky ani bodky)
        if !account::session_file_exists(&config_dir, &session_id) {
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
    })
    .await
    .map_err(|e| e.to_string())?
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
}
