//! Aktualizácia z priebežného releasu na GitHube (`linux-latest` / `macos-latest`).
//!
//! Release číta a sťahuje `gh`. GitHub CLI na to žiada prihlásenie, aj keď je release verejný.
//! Verzia sa berie z názvu releasu („Linux 0.1.10 (priebežný build)“, viď
//! `.github/workflows/linux.yml` a `macos.yml`). Po inštalácii sa appka reštartuje.
//! - Linux: len appka z `.deb` (`/usr/bin/wanderhub-cc`), inštalácia cez `pkexec`
//!   (okno na heslo). AppImage sa takto neaktualizuje.
//! - macOS: len hlavná appka `/Applications/WanderHUB CC.app`. Vymení sa celý bundle
//!   a nový program sa nakopíruje aj do klonov (`/Applications/CC *.app`), ktoré sa
//!   znova podpíšu ad-hoc. Heslo netreba.
use serde::Serialize;
#[cfg(any(target_os = "linux", target_os = "macos"))]
use std::path::{Path, PathBuf};
#[cfg(any(target_os = "linux", target_os = "macos"))]
use std::process::Command;

const REPO: &str = "marossollar-108/wanderhub-cc";
#[cfg(target_os = "linux")]
const TAG: &str = "linux-latest";
#[cfg(target_os = "linux")]
const ASSET: &str = "WanderHUB.CC_amd64.deb";
#[cfg(target_os = "macos")]
const TAG: &str = "macos-latest";
#[cfg(target_os = "macos")]
const ASSET: &str = "WanderHUB.CC_universal.app.zip";
#[cfg(target_os = "macos")]
const MAIN_APP: &str = "/Applications/WanderHUB CC.app";

#[derive(Debug, Serialize, PartialEq)]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    /// Nová verzia už je na disku (nainštalovalo ju iné okno appky) → stačí reštart.
    pub ready: bool,
}

/// Prvé „x.y.z“ v texte.
pub fn parse_version(text: &str) -> Option<(u64, u64, u64)> {
    text.split(|c: char| !(c.is_ascii_digit() || c == '.')).find_map(|w| {
        let mut p = w.split('.');
        let v = (p.next()?.parse().ok()?, p.next()?.parse().ok()?, p.next()?.parse().ok()?);
        p.next().is_none().then_some(v)
    })
}

/// Je v názve releasu novšia verzia než `current`? Vráti ju ako text.
pub fn newer(release_name: &str, current: &str) -> Option<String> {
    let latest = parse_version(release_name)?;
    let cur = parse_version(current)?;
    (latest > cur).then(|| format!("{}.{}.{}", latest.0, latest.1, latest.2))
}

/// Je `name` klon v `/Applications` („CC <meno>.app“)?
pub fn is_clone_name(name: &str) -> bool {
    name.starts_with("CC ") && name.ends_with(".app") && name.len() > "CC .app".len()
}

/// `gh` aj keď appku spustil Finder (jeho PATH nemá Homebrew).
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn gh() -> PathBuf {
    ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.exists())
        .unwrap_or_else(|| PathBuf::from("gh"))
}

#[cfg(target_os = "macos")]
fn run(cmd: &mut Command, what: &str) -> Result<(), String> {
    let out = cmd.output().map_err(|e| format!("{what}: nepodarilo sa spustiť ({e})"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!("{what} zlyhalo: {}", String::from_utf8_lossy(&out.stderr).trim()))
    }
}

/// Aktualizovať sa dá len táto inštalácia (nie AppImage, klon ani build z iného miesta).
#[cfg(target_os = "linux")]
fn updatable() -> bool {
    std::env::var_os("APPIMAGE").is_none()
        && std::env::current_exe().map(|e| e == Path::new("/usr/bin/wanderhub-cc")).unwrap_or(false)
}

/// Hlavná appka alebo jej klon v `/Applications` (klon aktualizuje hlavnú appku aj všetky klony).
#[cfg(target_os = "macos")]
fn updatable() -> bool {
    std::env::current_exe().ok().and_then(|e| crate::profile::app_bundle_path(&e)).is_some_and(|app| {
        app == Path::new(MAIN_APP)
            || (app.parent() == Some(Path::new("/Applications"))
                && app.file_name().and_then(|n| n.to_str()).is_some_and(is_clone_name)
                && app.join("Contents/Resources/profile.json").exists())
    })
}

/// Verzia nainštalovaná na disku (môže byť novšia než bežiaca, keď ju nainštalovalo iné okno).
#[cfg(target_os = "linux")]
fn installed_version() -> Option<String> {
    let out = Command::new("dpkg-query").args(["-W", "-f=${Version}", "wander-hub-cc"]).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(target_os = "macos")]
fn installed_version() -> Option<String> {
    let plist = Path::new(MAIN_APP).join("Contents/Info.plist");
    let out = Command::new("plutil").args(["-extract", "CFBundleShortVersionString", "raw"]).arg(plist).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Čistá časť kontroly: bežiaca verzia, názov releasu a verzia na disku → čo ponúknuť.
pub fn decide(current: &str, release_name: &str, installed: Option<&str>) -> Option<UpdateInfo> {
    let on_disk = installed.and_then(|v| newer(v, current));
    match (newer(release_name, current), on_disk) {
        // na disku je už to, čo ponúka GitHub (alebo novšie) → len reštart
        (Some(latest), Some(disk)) if parse_version(&disk) >= parse_version(&latest) => {
            Some(UpdateInfo { current: current.into(), latest: disk, ready: true })
        }
        (Some(latest), _) => Some(UpdateInfo { current: current.into(), latest, ready: false }),
        (None, Some(disk)) => Some(UpdateInfo { current: current.into(), latest: disk, ready: true }),
        (None, None) => None,
    }
}

/// Novšia verzia na GitHube, inak `None` (aj keď `gh` chýba, nie je prihlásené alebo nie je sieť).
#[cfg(any(target_os = "linux", target_os = "macos"))]
#[tauri::command]
pub async fn update_check(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    use tauri::Manager;
    if !updatable() {
        return Ok(None);
    }
    let current = app.package_info().version.to_string();
    let (name, installed) = tauri::async_runtime::spawn_blocking(|| {
        let name = Command::new(gh())
            .args(["release", "view", TAG, "-R", REPO, "--json", "name", "-q", ".name"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
            .unwrap_or_default();
        (name, installed_version())
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(decide(&current, &name, installed.as_deref()))
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
#[tauri::command]
pub async fn update_check(_app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    Ok(None)
}

#[cfg(target_os = "linux")]
fn install(file: &Path) -> Result<(), String> {
    // pkexec spúšťa príkaz v `/`, preto absolútna cesta
    let inst = Command::new("pkexec")
        .args(["env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "install", "-y"])
        .arg(file)
        .output()
        .map_err(|e| format!("Inštalácia sa nespustila: {e}"))?;
    match inst.status.code() {
        Some(0) => Ok(()),
        // 126 = okno na heslo zatvorené / zlé heslo, 127 = bez oprávnenia
        Some(126) | Some(127) => Err("Inštalácia bola zrušená.".into()),
        _ => Err(format!("Inštalácia zlyhala: {}", String::from_utf8_lossy(&inst.stderr).trim())),
    }
}

#[cfg(target_os = "macos")]
fn install(file: &Path) -> Result<(), String> {
    let unpack = file.with_file_name("unpacked");
    let _ = std::fs::remove_dir_all(&unpack);
    run(Command::new("ditto").args(["-x", "-k"]).arg(file).arg(&unpack), "Rozbalenie")?;
    let new_app = unpack.join("WanderHUB CC.app");
    if !new_app.exists() {
        return Err("V stiahnutom zipe chýba WanderHUB CC.app.".into());
    }
    // starý bundle odsunúť vedľa (premenovanie v tom istom priečinku), pri chybe vrátiť
    let target = Path::new(MAIN_APP);
    let old = Path::new("/Applications/.WanderHUB CC.old.app");
    let _ = std::fs::remove_dir_all(old);
    std::fs::rename(target, old).map_err(|e| format!("Do /Applications sa nedá zapisovať: {e}"))?;
    if let Err(e) = run(Command::new("ditto").arg(&new_app).arg(target), "Kopírovanie appky") {
        let _ = std::fs::remove_dir_all(target);
        let _ = std::fs::rename(old, target);
        return Err(e);
    }
    let _ = run(Command::new("xattr").arg("-cr").arg(target), "xattr");
    let _ = std::fs::remove_dir_all(old);
    let _ = std::fs::remove_dir_all(&unpack);
    update_clones(&target.join("Contents/MacOS/wanderhub-cc"));
    Ok(())
}

/// Nový program do klonov (profil, meno aj ikona ostanú). Chyba klonu nezastaví aktualizáciu.
#[cfg(target_os = "macos")]
fn update_clones(bin: &Path) {
    let Ok(entries) = std::fs::read_dir("/Applications") else { return };
    for app in entries.flatten().map(|e| e.path()) {
        let name = app.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !is_clone_name(name) || !app.join("Contents/Resources/profile.json").exists() {
            continue;
        }
        let dest = app.join("Contents/MacOS/wanderhub-cc");
        // cez dočasný súbor a premenovanie, aby bežiaci klon nespadol
        let tmp = dest.with_extension("new");
        let res = std::fs::copy(bin, &tmp)
            .map_err(|e| e.to_string())
            .and_then(|_| std::fs::rename(&tmp, &dest).map_err(|e| e.to_string()))
            .and_then(|_| run(Command::new("xattr").arg("-cr").arg(&app), "xattr"))
            .and_then(|_| run(Command::new("codesign").args(["--force", "--deep", "--sign", "-"]).arg(&app), "codesign"));
        if let Err(e) = res {
            let _ = std::fs::remove_file(&tmp);
            eprintln!("Aktualizácia klonu {name} zlyhala: {e}");
        }
    }
}

/// Stiahne novú verziu, nainštaluje ju a reštartuje appku. Bežiace session sa ukončia.
#[cfg(any(target_os = "linux", target_os = "macos"))]
#[tauri::command]
pub async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if !updatable() {
        return Err("Táto inštalácia appky sa takto aktualizovať nedá.".into());
    }
    let dir = app.state::<crate::state::AppState>().data_dir.join("update");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok: {e}"))?;
    let file = dir.join(ASSET);
    let run_all = move || -> Result<(), String> {
        let dl = Command::new(gh())
            .args(["release", "download", TAG, "-R", REPO, "-p", ASSET, "--clobber", "-D"])
            .arg(&dir)
            .output()
            .map_err(|_| "Chýba príkaz gh (Linux: sudo apt install gh, Mac: brew install gh).".to_string())?;
        if !dl.status.success() || !file.exists() {
            return Err(format!("Stiahnutie zlyhalo: {}", String::from_utf8_lossy(&dl.stderr).trim()));
        }
        install(&file)
    };
    tauri::async_runtime::spawn_blocking(run_all).await.map_err(|e| e.to_string())??;
    crate::pty::kill_all(&app.state::<crate::state::AppState>());
    app.restart()
}

/// Len reštart (novú verziu už nainštalovalo iné okno appky). Bežiace session sa ukončia.
#[tauri::command]
pub fn update_restart(app: tauri::AppHandle) {
    use tauri::Manager;
    crate::pty::kill_all(&app.state::<crate::state::AppState>());
    app.restart()
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
#[tauri::command]
pub async fn update_install(_app: tauri::AppHandle) -> Result<(), String> {
    Err("Aktualizácia ide len na Linuxe a macOS.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verzia_z_nazvu_releasu() {
        assert_eq!(parse_version("Linux 0.1.10 (priebežný build)"), Some((0, 1, 10)));
        assert_eq!(parse_version("0.2.0"), Some((0, 2, 0)));
        assert_eq!(parse_version("Linux (priebežný build)"), None);
        assert_eq!(parse_version("1.2"), None);
    }

    #[test]
    fn co_ponuknut() {
        let r = |c: &str, n: &str, i: Option<&str>| decide(c, n, i).map(|u| (u.latest, u.ready));
        // nová na GitHube, na disku stará → sťahovať
        assert_eq!(r("0.1.5", "macOS 0.1.6 (priebežný build)", Some("0.1.5")), Some(("0.1.6".into(), false)));
        // iné okno už nainštalovalo → len reštart
        assert_eq!(r("0.1.5", "macOS 0.1.6 (priebežný build)", Some("0.1.6")), Some(("0.1.6".into(), true)));
        // na GitHube ešte novšia než na disku → sťahovať tú
        assert_eq!(r("0.1.5", "macOS 0.1.7 (priebežný build)", Some("0.1.6")), Some(("0.1.7".into(), false)));
        // GitHub nedostupný, na disku novšia → reštart
        assert_eq!(r("0.1.5", "", Some("0.1.6")), Some(("0.1.6".into(), true)));
        // všetko aktuálne
        assert_eq!(r("0.1.6", "macOS 0.1.6 (priebežný build)", Some("0.1.6")), None);
        assert_eq!(r("0.1.6", "", None), None);
    }

    #[test]
    fn klon_podla_mena() {
        assert!(is_clone_name("CC Firma.app"));
        assert!(!is_clone_name("WanderHUB CC.app"));
        assert!(!is_clone_name("CC .app"));
        assert!(!is_clone_name("CC Firma"));
    }

    #[test]
    fn novsia_len_ked_je_vyssia() {
        assert_eq!(newer("Linux 0.1.11 (priebežný build)", "0.1.10"), Some("0.1.11".into()));
        assert_eq!(newer("Linux 0.1.10 (priebežný build)", "0.1.10"), None);
        assert_eq!(newer("Linux 0.1.9 (priebežný build)", "0.1.10"), None); // číselne, nie ako text
        assert_eq!(newer("nič", "0.1.10"), None);
    }
}
