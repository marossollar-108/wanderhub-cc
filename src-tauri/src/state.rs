// Stav appky v pamäti, perzistencia `state.json` a atomický zápis súborov.
use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use crate::profile::Profile;
use crate::pty::PtyHandle;

/// Zdieľaný stav spravovaný Tauri-om.
pub struct AppState {
    pub profile: Profile,
    pub bundled: bool,
    pub data_dir: PathBuf,
    pub ptys: Mutex<HashMap<String, PtyHandle>>,
    /// Do kedy platí odomknutie PINu (len v pamäti).
    pub unlocked_until: Mutex<Option<Instant>>,
    /// Serializuje čítanie a zápis `.secure.json`.
    pub secure_lock: Mutex<()>,
}

impl AppState {
    pub fn state_path(&self) -> PathBuf {
        self.data_dir.join("state.json")
    }
}

/// Atomický zápis: dočasný súbor v tom istom priečinku + rename.
/// `mode` nastaví práva (napr. 0o600) ešte pred zápisom obsahu.
pub fn write_atomic(path: &Path, bytes: &[u8], mode: Option<u32>) -> Result<(), String> {
    let dir = path.parent().ok_or("Neplatná cesta súboru.")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok: {e}"))?;
    let tmp = dir.join(format!(
        ".{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
        uuid::Uuid::new_v4().simple()
    ));
    let res = (|| -> std::io::Result<()> {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        if let Some(m) = mode {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(m);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        std::fs::rename(&tmp, path)
    })();
    if let Err(e) = res {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Zápis súboru zlyhal: {e}"));
    }
    Ok(())
}

/// Obsah `state.json` alebo `{}`.
pub fn load_state_file(path: &Path) -> Value {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}))
}

pub const DEFAULT_BASE_DIR: &str = "~/Documents/GitHub";

/// `settings.baseDir` zo stavu (default `~/Documents/GitHub`).
pub fn base_dir_setting(state: &Value) -> String {
    state
        .pointer("/settings/baseDir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(DEFAULT_BASE_DIR)
        .to_string()
}

/// Model DeepSeeku, keď v nastaveniach nie je iný (podľa návodu DeepSeeku pre Claude Code).
pub const DEFAULT_DEEPSEEK_MODEL: &str = "deepseek-flash";

/// `settings.deepseekModel` zo stavu (default `deepseek-flash`).
pub fn deepseek_model_setting(state: &Value) -> String {
    state
        .pointer("/settings/deepseekModel")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_DEEPSEEK_MODEL)
        .to_string()
}

/// `settings.shareClaudeSetup` (default true).
pub fn share_setup_setting(state: &Value) -> bool {
    state
        .pointer("/settings/shareClaudeSetup")
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

#[tauri::command]
pub fn state_load(app: tauri::State<'_, AppState>) -> Result<Value, String> {
    Ok(load_state_file(&app.state_path()))
}

#[tauri::command]
pub fn state_save(app: tauri::State<'_, AppState>, state: Value) -> Result<(), String> {
    if !state.is_object() {
        return Err("Stav musí byť objekt.".into());
    }
    let bytes = serde_json::to_vec_pretty(&state).map_err(|e| format!("Stav sa nepodarilo serializovať: {e}"))?;
    write_atomic(&app.state_path(), &bytes, None)
}
