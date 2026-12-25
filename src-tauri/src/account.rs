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
    DeepSeek,
    Grok,
    OpenUncensored,
}

impl AccountMode {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "main" => Some(Self::Main),
            "subscription" => Some(Self::Subscription),
            "apiKey" => Some(Self::ApiKey),
            "deepseek" => Some(Self::DeepSeek),
            "grok" => Some(Self::Grok),
            "openuncensored" => Some(Self::OpenUncensored),
            _ => None,
        }
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Subscription => "subscription",
            Self::ApiKey => "apiKey",
            Self::DeepSeek => "deepseek",
            Self::Grok => "grok",
            Self::OpenUncensored => "openuncensored",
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

/// Čo cloudové režimy (DeepSeek, Grok, OpenUncensored) nedostanú symlinkom: `projects` sú prepisy
/// sessionov a pamäť projektov, tá by inak odišla na ich servery v každej session. `settings.json`
/// dostanú ako kópiu.
pub const NOT_FOR_CLOUD: [&str; 2] = ["projects", "settings.json"];

/// Kľúče z `~/.claude/settings.json`, ktoré by prebili adresu, kľúč alebo model účtu s vlastnou
/// adresou (DeepSeek, Grok, OpenUncensored).
const NOT_IN_CLOUD_SETTINGS: [&str; 3] = ["env", "apiKeyHelper", "model"];

/// Plán symlinkov `(zdroj, cieľ)`: zdroj existuje, cieľ ešte nie, zakázané a `skip` preskočené.
/// Čistá funkcia nad súborovým systémom, nič nemení.
pub fn plan_symlinks(src_home_claude: &Path, dest: &Path, skip: &[&str]) -> Vec<(PathBuf, PathBuf)> {
    SHARED
        .iter()
        .filter(|n| !NEVER_SHARED.contains(n) && !skip.contains(n))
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
pub fn ensure_config_dir(dest: &Path, home_claude: &Path, share: bool, skip: &[&str]) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok účtu: {e}"))?;
    if !share {
        return Ok(());
    }
    for (from, to) in plan_symlinks(home_claude, dest, skip) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(&from, &to)
            .map_err(|e| format!("Nepodarilo sa vytvoriť odkaz {}: {e}", to.display()))?;
    }
    Ok(())
}

/// Nastavenia pre účet s vlastnou adresou sú kópia, nie symlink: `/model` zapisuje do
/// `settings.json` a cez symlink by všetkým bežným session nastavil model, ktorý Anthropic
/// nepozná (overené na Claude Code 2.1.316). Kópia sa obnoví pri každom spustení, takže
/// sleduje `~/.claude`. `label` je 2. pád mena režimu do chybovej hlášky.
fn write_stripped_settings(home_claude: &Path, dest: &Path, label: &str) -> Result<(), String> {
    let Ok(raw) = std::fs::read_to_string(home_claude.join("settings.json")) else { return Ok(()) };
    let Ok(serde_json::Value::Object(mut settings)) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return Ok(());
    };
    for key in NOT_IN_CLOUD_SETTINGS {
        settings.remove(key);
    }
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    let target = dest.join("settings.json");
    let _ = std::fs::remove_file(&target); // prípadný symlink nesmie zapísať do ~/.claude
    std::fs::write(&target, json).map_err(|e| format!("Nepodarilo sa zapísať nastavenia {label}: {e}"))
}

pub fn write_deepseek_settings(home_claude: &Path, dest: &Path) -> Result<(), String> {
    write_stripped_settings(home_claude, dest, "DeepSeeku")
}

pub fn write_grok_settings(home_claude: &Path, dest: &Path) -> Result<(), String> {
    write_stripped_settings(home_claude, dest, "Groku")
}

pub fn write_openuncensored_settings(home_claude: &Path, dest: &Path) -> Result<(), String> {
    write_stripped_settings(home_claude, dest, "OpenUncensoredu")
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

/// Vráti `(sessionId, resumed)`: existujúca session → resume, inak nová. Platné UUID tabu sa
/// zachová: režim s vlastným `projects` má pod ním svoj prepis, takže tab sa po návrate do
/// pôvodného režimu vráti k svojej konverzácii. Claude id odmietne, len keď prepis už existuje.
pub fn pick_session(config_dir: &Path, requested: Option<&str>) -> (String, bool) {
    match requested {
        Some(id) if session_file_exists(config_dir, id) => (id.to_string(), true),
        Some(id) if uuid::Uuid::parse_str(id).is_ok() => (id.to_string(), false),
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

/// Pripraví účet na spustenie (vytvorí priečinok a symlinky pre subscription/apiKey/deepseek/grok/openuncensored).
/// Režimy s vlastnou adresou majú vlastný priečinok: aj prepnutý klon, ktorý už má `claude/projects`,
/// začne bez pamäte.
pub fn prepare_launch(app: &AppState) -> Result<Launch, String> {
    let mode = secure::current_mode(app)?;
    let home_claude = home().join(".claude");
    if mode == AccountMode::Main {
        return Ok(Launch { mode, session_config_dir: home_claude, env_config_dir: None });
    }
    let dir = app.data_dir.join(match mode {
        AccountMode::DeepSeek => "claude-deepseek",
        AccountMode::Grok => "claude-grok",
        AccountMode::OpenUncensored => "claude-openuncensored",
        _ => "claude",
    });
    let own_endpoint = matches!(mode, AccountMode::DeepSeek | AccountMode::Grok | AccountMode::OpenUncensored);
    let skip: &[&str] = if own_endpoint { &NOT_FOR_CLOUD } else { &[] };
    let share = share_setup_setting(&load_state_file(&app.state_path()));
    ensure_config_dir(&dir, &home_claude, share, skip)?;
    // xAI neprijíma `role: "system"` v messages — proxy ju presunie do top-level `system`
    if mode == AccountMode::Grok {
        let _ = std::fs::write(dir.join("grok-proxy.cjs"), include_str!("../assets/grok-proxy.cjs"));
    }
    if own_endpoint && share {
        match mode {
            AccountMode::DeepSeek => write_deepseek_settings(&home_claude, &dir)?,
            AccountMode::Grok => write_grok_settings(&home_claude, &dir)?,
            AccountMode::OpenUncensored => write_openuncensored_settings(&home_claude, &dir)?,
            _ => {}
        }
    }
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

        let plan = plan_symlinks(&src, &dst, &[]);
        let names: Vec<_> = plan.iter().map(|(_, to)| to.file_name().unwrap().to_str().unwrap().to_string()).collect();
        assert_eq!(names, vec!["rules", "projects"]);

        ensure_config_dir(&dst, &src, true, &[]).unwrap();
        assert_eq!(std::fs::read_to_string(dst.join("CLAUDE.md")).unwrap(), "moje");
        assert!(std::fs::symlink_metadata(dst.join("rules")).unwrap().file_type().is_symlink());
        for n in NEVER_SHARED {
            assert!(std::fs::symlink_metadata(dst.join(n)).is_err(), "{n} sa nesmie zdieľať");
        }
        // druhé volanie nič nemení a nezlyhá
        ensure_config_dir(&dst, &src, true, &[]).unwrap();
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn bez_zdielania_ziadne_symlinky() {
        let t = tmp();
        let (src, dst) = (t.join("s"), t.join("d"));
        std::fs::create_dir_all(src.join("rules")).unwrap();
        ensure_config_dir(&dst, &src, false, &[]).unwrap();
        assert!(dst.is_dir() && std::fs::read_dir(&dst).unwrap().next().is_none());
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn deepseek_nedostane_pamat_ani_prepisy() {
        let t = tmp();
        let (src, dst) = (t.join("s"), t.join("d"));
        std::fs::create_dir_all(src.join("rules")).unwrap();
        std::fs::create_dir_all(src.join("projects")).unwrap();
        ensure_config_dir(&dst, &src, true, &NOT_FOR_CLOUD).unwrap();
        assert!(std::fs::symlink_metadata(dst.join("rules")).unwrap().file_type().is_symlink());
        assert!(std::fs::symlink_metadata(dst.join("projects")).is_err());
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn deepseek_nastavenia_su_kopia_bez_smerovania() {
        let t = tmp();
        let (src, dst) = (t.join("s"), t.join("d"));
        std::fs::create_dir_all(&src).unwrap();
        let global = r#"{"theme":"dark","env":{"ANTHROPIC_BASE_URL":"x"},"apiKeyHelper":"y","model":"opus"}"#;
        std::fs::write(src.join("settings.json"), global).unwrap();
        ensure_config_dir(&dst, &src, true, &NOT_FOR_CLOUD).unwrap();
        assert!(std::fs::symlink_metadata(dst.join("settings.json")).is_err());
        // prípadný symlink sa nahradí, nesmie zapísať do globálneho súboru
        std::os::unix::fs::symlink(src.join("settings.json"), dst.join("settings.json")).unwrap();
        write_deepseek_settings(&src, &dst).unwrap();
        assert!(!std::fs::symlink_metadata(dst.join("settings.json")).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(src.join("settings.json")).unwrap(), global);
        let copy: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dst.join("settings.json")).unwrap()).unwrap();
        assert_eq!(copy, serde_json::json!({"theme": "dark"}));
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn grok_nastavenia_su_kopia_bez_smerovania() {
        let t = tmp();
        let (src, dst) = (t.join("s"), t.join("d"));
        std::fs::create_dir_all(&src).unwrap();
        let global = r#"{"theme":"dark","env":{"ANTHROPIC_BASE_URL":"x"},"apiKeyHelper":"y","model":"grok-4.7"}"#;
        std::fs::write(src.join("settings.json"), global).unwrap();
        ensure_config_dir(&dst, &src, true, &NOT_FOR_CLOUD).unwrap();
        assert!(std::fs::symlink_metadata(dst.join("settings.json")).is_err());
        // prípadný symlink sa nahradí, nesmie zapísať do globálneho súboru
        std::os::unix::fs::symlink(src.join("settings.json"), dst.join("settings.json")).unwrap();
        write_grok_settings(&src, &dst).unwrap();
        assert!(!std::fs::symlink_metadata(dst.join("settings.json")).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(src.join("settings.json")).unwrap(), global);
        let copy: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dst.join("settings.json")).unwrap()).unwrap();
        assert_eq!(copy, serde_json::json!({"theme": "dark"}));
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn openuncensored_nastavenia_su_kopia_bez_smerovania() {
        let t = tmp();
        let (src, dst) = (t.join("s"), t.join("d"));
        std::fs::create_dir_all(&src).unwrap();
        let global = r#"{"theme":"dark","env":{"ANTHROPIC_BASE_URL":"x"},"apiKeyHelper":"y","model":"deepseek-v4.1-flash-1214-uncensored"}"#;
        std::fs::write(src.join("settings.json"), global).unwrap();
        ensure_config_dir(&dst, &src, true, &NOT_FOR_CLOUD).unwrap();
        assert!(std::fs::symlink_metadata(dst.join("settings.json")).is_err());
        // prípadný symlink sa nahradí, nesmie zapísať do globálneho súboru
        std::os::unix::fs::symlink(src.join("settings.json"), dst.join("settings.json")).unwrap();
        write_openuncensored_settings(&src, &dst).unwrap();
        assert!(!std::fs::symlink_metadata(dst.join("settings.json")).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(src.join("settings.json")).unwrap(), global);
        let copy: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dst.join("settings.json")).unwrap()).unwrap();
        assert_eq!(copy, serde_json::json!({"theme": "dark"}));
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
        // platné UUID bez prepisu (iný režim účtu, tab bez konverzácie) sa zachová
        let other = "99999999-2222-4333-8444-555555555555";
        assert_eq!(pick_session(&t, Some(other)), (other.to_string(), false));
        let (nid, res) = pick_session(&t, None);
        assert!(!res && uuid::Uuid::parse_str(&nid).is_ok());
        std::fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn rezimy() {
        assert_eq!(AccountMode::parse("apiKey"), Some(AccountMode::ApiKey));
        assert_eq!(AccountMode::parse("deepseek"), Some(AccountMode::DeepSeek));
        assert_eq!(AccountMode::parse("grok"), Some(AccountMode::Grok));
        assert_eq!(AccountMode::parse("openuncensored"), Some(AccountMode::OpenUncensored));
        assert_eq!(AccountMode::DeepSeek.as_str(), "deepseek");
        assert_eq!(AccountMode::Grok.as_str(), "grok");
        assert_eq!(AccountMode::OpenUncensored.as_str(), "openuncensored");
        assert_eq!(AccountMode::parse("x"), None);
        assert_eq!(AccountMode::default_for("main"), AccountMode::Main);
        // klon začína vždy predplatným, aj keď je z neho Grok klon
        assert_eq!(AccountMode::default_for("firma-ab12"), AccountMode::Subscription);
    }
}
