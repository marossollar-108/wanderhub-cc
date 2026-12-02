// Stav appky v pamäti, perzistencia `state.json` a atomický zápis súborov.
use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use crate::profile::Profile;
use crate::chat::ChatHandle;
use crate::pty::PtyHandle;
use crate::remote::RemoteState;

/// Zdieľaný stav spravovaný Tauri-om.
pub struct AppState {
    pub profile: Profile,
    pub bundled: bool,
    pub data_dir: PathBuf,
    pub ptys: Mutex<HashMap<String, PtyHandle>>,
    /// Chatové sessiony (stream-json procesy), viď `chat.rs`.
    pub chats: Mutex<HashMap<String, ChatHandle>>,
    /// Do kedy platí odomknutie PINu (len v pamäti).
    pub unlocked_until: Mutex<Option<Instant>>,
    /// Serializuje čítanie a zápis `.secure.json`.
    pub secure_lock: Mutex<()>,
    /// Remote z mobilu: server, zariadenia, párovanie (viď `remote/mod.rs`).
    pub remote: Arc<RemoteState>,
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

/// Model Groku, keď v nastaveniach nie je iný (xAI, overené 14. 11. 2026).
pub const DEFAULT_GROK_MODEL: &str = "grok-4.7";

/// Modely Groku a ich okná: `(model, context, autocompact)`.
const GROK_MODELS: [(&str, &str, &str); 3] = [
    ("grok-4.7", "500000", "393216"),
    ("grok-4.3", "1000000", "786432"),
    ("grok-build-0.1", "256000", "200000"),
];

/// `settings.grokModel` zo stavu. Neznámy model (preklep, model, ktorý xAI zrušil) sa
/// nahradí defaultom — do env by inak išla hodnota, ktorú API odmietne.
pub fn grok_model_setting(state: &Value) -> String {
    let model = state
        .pointer("/settings/grokModel")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if GROK_MODELS.iter().any(|(m, _, _)| *m == model) {
        model.to_string()
    } else {
        DEFAULT_GROK_MODEL.to_string()
    }
}

/// Okno kontextu a autocompact pre model Groku: `(context, autocompact)`.
pub fn grok_model_limits(model: &str) -> (&'static str, &'static str) {
    GROK_MODELS
        .iter()
        .find(|(m, _, _)| *m == model)
        .map(|(_, context, autocompact)| (*context, *autocompact))
        .unwrap_or_else(|| {
            let (_, context, autocompact) = GROK_MODELS[0];
            (context, autocompact)
        })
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
    write_atomic(&app.state_path(), &bytes, None)?;
    // telefón si má hneď obnoviť zoznam tabov (nový/zmenený tab, farba, skupina)
    crate::remote::tabs_changed(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_groku_je_z_nastaveni_alebo_default() {
        let st = serde_json::json!({"settings": {"grokModel": "grok-4.3"}});
        assert_eq!(grok_model_setting(&st), "grok-4.3");
        // neznámy aj prázdny model → default, nikdy sa neposiela do API
        for raw in [
            serde_json::json!({"settings": {"grokModel": "grok-9"}}),
            serde_json::json!({"settings": {"grokModel": " "}}),
            serde_json::json!({}),
        ] {
            assert_eq!(grok_model_setting(&raw), DEFAULT_GROK_MODEL);
        }
    }

    #[test]
    fn okna_groku_podla_modelu() {
        assert_eq!(grok_model_limits("grok-4.7"), ("500000", "393216"));
        assert_eq!(grok_model_limits("grok-4.3"), ("1000000", "786432"));
        assert_eq!(grok_model_limits("grok-build-0.1"), ("256000", "200000"));
        // neznámy model dostane okná defaultu
        assert_eq!(grok_model_limits("grok-9"), grok_model_limits(DEFAULT_GROK_MODEL));
    }
}
