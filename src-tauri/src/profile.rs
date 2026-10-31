// Profil appky (id, meno, farba), pomocné funkcie nad cestami a zoznam priečinkov.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use crate::state::{base_dir_setting, load_state_file, AppState};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub color: String,
    /// Režim účtu, s ktorým klon začína (DeepSeek klon). Chýba → default podľa id.
    #[serde(default, rename = "accountMode", skip_serializing_if = "Option::is_none")]
    pub account_mode: Option<String>,
}

impl Default for Profile {
    fn default() -> Self {
        Profile { id: "main".into(), name: "Hlavný".into(), color: "#EB002F".into(), account_mode: None }
    }
}

/// Načíta `profile.json` z resource priečinka; chýba alebo je rozbitý → default.
pub fn load_profile(resource_dir: Option<&Path>) -> Profile {
    resource_dir
        .map(|d| d.join("profile.json"))
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Profile>(&s).ok())
        .filter(|p| is_safe_profile_id(&p.id))
        .unwrap_or_default()
}

/// Id sa používa v ceste aj v názve Keychain účtu, preto len bezpečné znaky.
pub fn is_safe_profile_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Slug z mena: malé písmená a číslice, ostatné → `-`, bez opakovania a okrajov.
pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches('-').to_string();
    if out.is_empty() { "profil".into() } else { out }
}

/// `slug-xxxx` (4 hex znaky).
pub fn make_profile_id(name: &str) -> String {
    format!("{}-{:04x}", slugify(name), rand::random::<u16>())
}

/// Meno klonu: 1–24 znakov, bez `/` a `:` (a bez riadiacich znakov).
pub fn validate_clone_name(name: &str) -> Result<String, String> {
    let n = name.trim();
    let len = n.chars().count();
    if len == 0 || len > 24 {
        return Err("Meno musí mať 1 až 24 znakov.".into());
    }
    if n.contains('/') || n.contains(':') || n.chars().any(|c| c.is_control()) {
        return Err("Meno nesmie obsahovať znaky / a :.".into());
    }
    Ok(n.to_string())
}

/// Farba `#RRGGBB` → (r, g, b).
pub fn parse_hex_color(s: &str) -> Result<(u8, u8, u8), String> {
    let h = s.strip_prefix('#').unwrap_or("");
    if h.len() != 6 || !h.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Farba musí byť v tvare #RRGGBB.".into());
    }
    let v = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).unwrap();
    Ok((v(0), v(2), v(4)))
}

/// `…/X.app/Contents/MacOS/bin` → `…/X.app` (o 3 úrovne vyššie), inak None.
pub fn app_bundle_path(exe: &Path) -> Option<PathBuf> {
    let app = exe.parent()?.parent()?.parent()?;
    (app.extension().and_then(|e| e.to_str()) == Some("app")).then(|| app.to_path_buf())
}

/// Id profilu z argumentov `--profile <id>` / `--profile=<id>` (Linux). Chýba → `None` (= `main`).
/// Id musí zodpovedať `[a-z0-9-]{1,40}`, inak chyba (tichý návrat na `main` by použil cudzí účet).
pub fn parse_profile_arg<I: IntoIterator<Item = String>>(args: I) -> Result<Option<String>, String> {
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        let value = if a == "--profile" {
            Some(it.next().ok_or("Za --profile chýba id profilu.")?)
        } else {
            a.strip_prefix("--profile=").map(String::from)
        };
        if let Some(v) = value {
            return if is_valid_cli_profile_id(&v) {
                Ok(Some(v))
            } else {
                Err(format!("Neplatné id profilu „{v}“ (povolené sú a-z, 0-9 a pomlčka, 1 až 40 znakov)."))
            };
        }
    }
    Ok(None)
}

/// `[a-z0-9-]{1,40}`
pub fn is_valid_cli_profile_id(id: &str) -> bool {
    (1..=40).contains(&id.len()) && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// GTK app id / WM_CLASS profilu: `com.wanderhub.cc` pre `main`, inak `com.wanderhub.cc.<id>`.
/// GApplication id nesmie mať element začínajúci číslicou, preto sa vtedy pred id vloží `p`
/// (rovnaká funkcia ide aj do `.desktop`, takže `StartupWMClass` sedí).
pub fn gtk_app_id(profile_id: &str) -> String {
    if profile_id == "main" {
        "com.wanderhub.cc".into()
    } else if profile_id.starts_with(|c: char| c.is_ascii_digit()) {
        format!("com.wanderhub.cc.p{profile_id}")
    } else {
        format!("com.wanderhub.cc.{profile_id}")
    }
}

/// Stabilný koreň dát appky nezávislý od identifikátora (Linux: `~/.local/share/com.wanderhub.cc`).
pub fn stable_data_root() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("com.wanderhub.cc"))
}

/// Linux: načíta `<profile_dir>/profile.json`. `main` bez súboru → default; klon bez súboru →
/// meno = id. Id v súbore sa vždy prepíše id z argumentu (rozhoduje `--profile`).
pub fn load_profile_from_dir(profile_dir: &Path, id: &str) -> Profile {
    let loaded = std::fs::read_to_string(profile_dir.join("profile.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Profile>(&s).ok());
    match loaded {
        Some(p) => Profile { id: id.to_string(), ..p },
        None if id == "main" => Profile::default(),
        None => Profile { id: id.to_string(), name: id.to_string(), ..Profile::default() },
    }
}

/// Linux: „nainštalovaná" = binárka neleží pod priečinkom `target` (dev build z cargo).
pub fn is_installed_exe(exe: &Path) -> bool {
    !exe.components().any(|c| c.as_os_str() == "target")
}

/// Rozbalí úvodné `~`.
pub fn expand_tilde(p: &str) -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"));
    expand_tilde_with(p, &home)
}

pub fn expand_tilde_with(p: &str, home: &Path) -> PathBuf {
    if p == "~" {
        home.to_path_buf()
    } else if let Some(rest) = p.strip_prefix("~/") {
        home.join(rest)
    } else {
        PathBuf::from(p)
    }
}

/// Podpriečinky `dir` (bez skrytých), zoradené bez ohľadu na veľkosť písmen.
pub fn list_subdirs(dir: &Path) -> Result<Vec<String>, String> {
    let rd = std::fs::read_dir(dir).map_err(|_| format!("Priečinok „{}“ sa nedá prečítať.", dir.display()))?;
    let mut v: Vec<String> = rd
        .filter_map(|e| e.ok())
        .filter(|e| std::fs::metadata(e.path()).map(|m| m.is_dir()).unwrap_or(false))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.'))
        .collect();
    v.sort_by_key(|n| n.to_lowercase());
    Ok(v)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    id: String,
    name: String,
    color: String,
    bundled: bool,
    data_dir: String,
    platform: &'static str,
    account_mode: String,
}

#[tauri::command]
pub fn profile_get(app: tauri::State<'_, AppState>) -> Result<ProfileInfo, String> {
    Ok(ProfileInfo {
        id: app.profile.id.clone(),
        name: app.profile.name.clone(),
        color: app.profile.color.clone(),
        bundled: app.bundled,
        data_dir: app.data_dir.to_string_lossy().into_owned(),
        platform: if cfg!(target_os = "linux") { "linux" } else { "macos" },
        account_mode: crate::secure::current_mode(&app)?.as_str().to_string(),
    })
}

#[tauri::command]
pub fn folders_list(app: tauri::State<'_, AppState>, base: Option<String>) -> Result<Vec<String>, String> {
    let base = match base.filter(|b| !b.trim().is_empty()) {
        Some(b) => b,
        None => base_dir_setting(&load_state_file(&app.state_path())),
    };
    list_subdirs(&expand_tilde(&base))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_a_id() {
        assert_eq!(slugify("Firma s.r.o."), "firma-s-r-o");
        assert_eq!(slugify("  ---  "), "profil");
        assert_eq!(slugify("Čaj"), "aj");
        let id = make_profile_id("Moja Firma");
        assert!(id.starts_with("moja-firma-"));
        let suffix = &id["moja-firma-".len()..];
        assert_eq!(suffix.len(), 4);
        assert!(suffix.chars().all(|c| c.is_ascii_hexdigit()));
        assert!(is_safe_profile_id(&id));
        assert!(!is_safe_profile_id("../x"));
    }

    #[test]
    fn meno_klonu() {
        assert!(validate_clone_name("Firma").is_ok());
        assert!(validate_clone_name("").is_err());
        assert!(validate_clone_name("   ").is_err());
        assert!(validate_clone_name(&"a".repeat(25)).is_err());
        assert!(validate_clone_name(&"a".repeat(24)).is_ok());
        assert!(validate_clone_name("a/b").is_err());
        assert!(validate_clone_name("a:b").is_err());
    }

    #[test]
    fn farba_a_cesty() {
        assert_eq!(parse_hex_color("#EB002F").unwrap(), (0xEB, 0x00, 0x2F));
        assert!(parse_hex_color("EB002F").is_err());
        assert!(parse_hex_color("#GG0000").is_err());
        let exe = Path::new("/Applications/CC Firma.app/Contents/MacOS/wanderhub-cc");
        assert_eq!(app_bundle_path(exe).unwrap(), Path::new("/Applications/CC Firma.app"));
        assert!(app_bundle_path(Path::new("/x/target/debug/wanderhub-cc")).is_none());
        assert_eq!(expand_tilde_with("~/a", Path::new("/h")), Path::new("/h/a"));
        assert_eq!(expand_tilde_with("~", Path::new("/h")), Path::new("/h"));
        assert_eq!(expand_tilde_with("/x", Path::new("/h")), Path::new("/x"));
    }

    #[test]
    fn zoznam_priecinkov() {
        let d = std::env::temp_dir().join(format!("whcc-t-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(d.join("beta")).unwrap();
        std::fs::create_dir_all(d.join("Alfa")).unwrap();
        std::fs::create_dir_all(d.join(".skryty")).unwrap();
        std::fs::write(d.join("subor.txt"), "x").unwrap();
        assert_eq!(list_subdirs(&d).unwrap(), vec!["Alfa", "beta"]);
        std::fs::remove_dir_all(&d).unwrap();
        assert!(list_subdirs(&d).is_err());
    }

    #[test]
    fn profil_default() {
        assert_eq!(load_profile(None).id, "main");
    }

    #[test]
    fn profil_rezim_uctu_je_volitelny() {
        // profile.json existujúcich klonov pole nemá
        let p: Profile = serde_json::from_str(r##"{"id":"a","name":"A","color":"#112233"}"##).unwrap();
        assert!(p.account_mode.is_none());
        assert!(!serde_json::to_string(&p).unwrap().contains("accountMode"));
        let p = Profile { account_mode: Some("deepseek".into()), ..p };
        assert!(serde_json::to_string(&p).unwrap().contains(r#""accountMode":"deepseek""#));
    }

    fn args(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn argument_profile() {
        assert_eq!(parse_profile_arg(args(&["app"])).unwrap(), None);
        assert_eq!(parse_profile_arg(args(&["app", "--profile", "firma-1a2b"])).unwrap().as_deref(), Some("firma-1a2b"));
        assert_eq!(parse_profile_arg(args(&["app", "--profile=x"])).unwrap().as_deref(), Some("x"));
        assert!(parse_profile_arg(args(&["app", "--profile"])).is_err());
        for bad in ["", "A", "a_b", "../x", "a b", &"a".repeat(41)] {
            assert!(parse_profile_arg(args(&["app", "--profile", bad])).is_err(), "{bad:?}");
        }
        assert!(parse_profile_arg(args(&["app", "--profile", &"a".repeat(40)])).is_ok());
    }

    #[test]
    fn gtk_id() {
        assert_eq!(gtk_app_id("main"), "com.wanderhub.cc");
        assert_eq!(gtk_app_id("firma-1a2b"), "com.wanderhub.cc.firma-1a2b");
        assert_eq!(gtk_app_id("2024-1a2b"), "com.wanderhub.cc.p2024-1a2b");
    }

    #[test]
    fn profil_z_priecinka_a_bundled() {
        let d = std::env::temp_dir().join(format!("whcc-t-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(load_profile_from_dir(&d, "main").name, "Hlavný");
        assert_eq!(load_profile_from_dir(&d, "firma-1a2b").name, "firma-1a2b");
        std::fs::write(d.join("profile.json"), r##"{"id":"iny","name":"Firma","color":"#112233"}"##).unwrap();
        let p = load_profile_from_dir(&d, "firma-1a2b");
        assert_eq!((p.id.as_str(), p.name.as_str(), p.color.as_str()), ("firma-1a2b", "Firma", "#112233"));
        std::fs::remove_dir_all(&d).unwrap();
        assert!(is_installed_exe(Path::new("/usr/bin/wanderhub-cc")));
        assert!(!is_installed_exe(Path::new("/home/a/wanderhub-cc/src-tauri/target/debug/wanderhub-cc")));
    }
}
