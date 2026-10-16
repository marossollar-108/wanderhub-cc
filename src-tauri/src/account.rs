// Režimy účtu, CLAUDE_CONFIG_DIR, symlinky na zdieľané nastavenie a `claude auth …`.
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::Manager;

use crate::secure::{self, require_unlocked};
use crate::shell;
use crate::state::{load_state_file, share_setup_setting, AppState};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountMode {
    Main,
    Subscription,
    ApiKey,
}

impl AccountMode {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "main" => Some(Self::Main),
            "subscription" => Some(Self::Subscription),
            "apiKey" => Some(Self::ApiKey),
            _ => None,
        }
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Subscription => "subscription",
            Self::ApiKey => "apiKey",
        }
    }
    /// Default: profil `main` → `main`, klony → `subscription`.
    pub fn default_for(profile_id: &str) -> Self {
        if profile_id == "main" { Self::Main } else { Self::Subscription }
    }
}

/// Položky `~/.claude`, ktoré sa zdieľajú symlinkom.
pub const SHARED: [&str; 11] = [
    "CLAUDE.md", "rules", "skills", "agents", "commands", "hooks", "settings.json",
    "statusline-usage.js", "themes", "plugins", "projects",
];

/// Položky, ktoré sa NIKDY nesymlinkujú — práve tie oddeľujú účty.
pub const NEVER_SHARED: [&str; 8] = [
    ".claude.json", ".credentials.json", "sessions", "session-env", "todos",
    "history.jsonl", "statsig", "cache",
];

/// Plán symlinkov `(zdroj, cieľ)`: zdroj existuje, cieľ ešte nie, zakázané preskočené.
/// Čistá funkcia nad súborovým systémom, nič nemení.
pub fn plan_symlinks(src_home_claude: &Path, dest: &Path) -> Vec<(PathBuf, PathBuf)> {
    SHARED
        .iter()
        .filter(|n| !NEVER_SHARED.contains(n))
        .filter_map(|n| {
            let from = src_home_claude.join(n);
            let to = dest.join(n);
            let src_ok = std::fs::symlink_metadata(&from).is_ok();
            let dest_free = std::fs::symlink_metadata(&to).is_err();
            (src_ok && dest_free).then_some((from, to))
        })
        .collect()
}

/// Vytvorí `dest` a podľa plánu symlinky. Existujúce ciele nechá nedotknuté.
pub fn ensure_config_dir(dest: &Path, home_claude: &Path, share: bool) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok účtu: {e}"))?;
    if !share {
        return Ok(());
    }
    for (from, to) in plan_symlinks(home_claude, dest) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(&from, &to)
            .map_err(|e| format!("Nepodarilo sa vytvoriť odkaz {}: {e}", to.display()))?;
    }
    Ok(())
}

/// Nájde `<config>/projects/*/<id>.jsonl`. Id s lomkami či bodkami sa odmietne.
pub fn session_file_exists(config_dir: &Path, session_id: &str) -> bool {
    if session_id.is_empty() || !session_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return false;
    }
    let Ok(rd) = std::fs::read_dir(config_dir.join("projects")) else { return false };
    let file = format!("{session_id}.jsonl");
    rd.filter_map(|e| e.ok()).any(|e| e.path().join(&file).is_file())
}

/// Vráti `(sessionId, resumed)`: existujúca session → resume, inak nový UUID.
pub fn pick_session(config_dir: &Path, requested: Option<&str>) -> (String, bool) {
    match requested {
        Some(id) if session_file_exists(config_dir, id) => (id.to_string(), true),
        _ => (uuid::Uuid::new_v4().to_string(), false),
    }
}

/// Čo potrebuje spúšťač: kde claude hľadá session súbory a čo ide do env.
pub struct Launch {
    pub mode: AccountMode,
    /// Priečinok, v ktorom sa hľadá `projects/` (`~/.claude` alebo `<data>/claude`).
    pub session_config_dir: PathBuf,
    /// `WHCC_CONFIG_DIR` (None v režime main).
    pub env_config_dir: Option<PathBuf>,
}

pub fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"))
}

/// Pripraví účet na spustenie (vytvorí priečinok a symlinky pre subscription/apiKey).
pub fn prepare_launch(app: &AppState) -> Result<Launch, String> {
    let mode = secure::current_mode(app)?;
    let home_claude = home().join(".claude");
    if mode == AccountMode::Main {
        return Ok(Launch { mode, session_config_dir: home_claude, env_config_dir: None });
    }
    let dir = app.data_dir.join("claude");
    let share = share_setup_setting(&load_state_file(&app.state_path()));
    ensure_config_dir(&dir, &home_claude, share)?;
    Ok(Launch { mode, session_config_dir: dir.clone(), env_config_dir: Some(dir) })
}

/// Env pre `claude auth …` a podobné pomocné behy.
fn auth_env(app: &AppState) -> Result<std::collections::BTreeMap<String, String>, String> {
    let l = prepare_launch(app)?;
    let key = if l.mode == AccountMode::ApiKey { secure::read_api_key(app)? } else { None };
    Ok(shell::build_env(std::env::vars(), &home(), l.env_config_dir.as_deref(), key.as_deref()))
}

fn run_auth(app: &AppState, sub: &str) -> Result<String, String> {
    let env = auth_env(app)?;
    let (text, ok) = shell::run_claude_capture(&["auth".into(), sub.into()], &env, Duration::from_secs(30))?;
    if text.is_empty() {
        return Ok(if ok { "(prázdny výstup)".into() } else { "claude skončil s chybou bez výstupu.".into() });
    }
    Ok(text)
}

/// Blokujúci beh mimo hlavného vlákna (Tauri sync príkazy bežia na ňom).
async fn auth_command(handle: tauri::AppHandle, sub: &'static str) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app = handle.state::<AppState>();
        require_unlocked(&app)?;
        run_auth(&app, sub)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_status(app: tauri::AppHandle) -> Result<String, String> {
    auth_command(app, "status").await
}

#[tauri::command]
pub async fn account_logout(app: tauri::AppHandle) -> Result<String, String> {
    auth_command(app, "logout").await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("whcc-t-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn zoznamy_sa_neprekryvaju() {
        for n in NEVER_SHARED {
            assert!(!SHARED.contains(&n));
        }
    }

    #[test]
    fn symlinky_plan_a_ochrana() {
        let t = tmp();
        let (src, dst) = (t.join("home-claude"), t.join("data-claude"));
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&dst).unwrap();
        // zdieľané: CLAUDE.md, rules, projects (existujú); skills neexistuje
        std::fs::write(src.join("CLAUDE.md"), "x").unwrap();
        std::fs::create_dir_all(src.join("rules")).unwrap();
        std::fs::create_dir_all(src.join("projects")).unwrap();
        // zakázané existujú v zdroji — nesmú sa objaviť
        for n in NEVER_SHARED {
            std::fs::write(src.join(n), "tajne").unwrap();
        }
        // cieľ už existuje → neprepísať
        std::fs::write(dst.join("CLAUDE.md"), "moje").unwrap();

        let plan = plan_symlinks(&src, &dst);
        let names: Vec<_> = plan.iter().map(|(_, to)| to.file_name().unwrap().to_str().unwrap().to_string()).collect();
        assert_eq!(names, vec!["rules", "projects"]);

        ensure_config_dir(&dst, &src, true).unwrap();
        assert_eq!(std::fs::read_to_string(dst.join("CLAUDE.md")).unwrap(), "moje");
        assert!(std::fs::symlink_metadata(dst.join("rules")).unwrap().file_type().is_symlink());
        for n in NEVER_SHARED {
            assert!(std::fs::symlink_metadata(dst.join(n)).is_err(), "{n} sa nesmie zdieľať");
        }
        // druhé volanie nič nemení a nezlyhá
        ensure_config_dir(&dst, &src, true).unwrap();
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn bez_zdielania_ziadne_symlinky() {
        let t = tmp();
        let (src, dst) = (t.join("s"), t.join("d"));
        std::fs::create_dir_all(src.join("rules")).unwrap();
        ensure_config_dir(&dst, &src, false).unwrap();
        assert!(dst.is_dir() && std::fs::read_dir(&dst).unwrap().next().is_none());
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn hladanie_session_suboru() {
        let t = tmp();
        let proj = t.join("projects/-Users-x-repo");
        std::fs::create_dir_all(&proj).unwrap();
        let id = "11111111-2222-4333-8444-555555555555";
        std::fs::write(proj.join(format!("{id}.jsonl")), "{}").unwrap();
        assert!(session_file_exists(&t, id));
        assert!(!session_file_exists(&t, "nie-je"));
        assert!(!session_file_exists(&t, "../x"));
        assert!(!session_file_exists(&t, ""));
        assert_eq!(pick_session(&t, Some(id)), (id.to_string(), true));
        let (nid, res) = pick_session(&t, Some("nie-je"));
        assert!(!res && uuid::Uuid::parse_str(&nid).is_ok());
        let (nid, res) = pick_session(&t, None);
        assert!(!res && uuid::Uuid::parse_str(&nid).is_ok());
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn rezimy() {
        assert_eq!(AccountMode::parse("apiKey"), Some(AccountMode::ApiKey));
        assert_eq!(AccountMode::parse("x"), None);
        assert_eq!(AccountMode::default_for("main"), AccountMode::Main);
        assert_eq!(AccountMode::default_for("firma-ab12"), AccountMode::Subscription);
    }
}
