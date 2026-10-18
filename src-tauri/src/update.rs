//! Linux: aktualizácia z priebežného releasu `linux-latest`.
//!
//! Repo je súkromné, preto release číta a sťahuje `gh` prihlásené účtom používateľa.
//! Verzia sa berie z názvu releasu („Linux 0.1.10 (priebežný build)“, viď
//! `.github/workflows/linux.yml`). Inštalácia ide cez `pkexec` (okno na heslo) a po nej
//! sa appka reštartuje. Len pre appku nainštalovanú z `.deb` (`/usr/bin/wanderhub-cc`);
//! AppImage a klony sa takto neaktualizujú.
use serde::Serialize;

const REPO: &str = "marossollar-108/wanderhub-cc";
const TAG: &str = "linux-latest";

#[derive(Debug, Serialize, PartialEq)]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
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

#[cfg(target_os = "linux")]
fn installed_from_deb() -> bool {
    std::env::var_os("APPIMAGE").is_none()
        && std::env::current_exe().map(|e| e == std::path::Path::new("/usr/bin/wanderhub-cc")).unwrap_or(false)
}

/// Novšia verzia na GitHube, inak `None` (aj keď `gh` chýba, nie je prihlásené alebo nie je sieť).
#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn update_check(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    use tauri::Manager;
    if !installed_from_deb() {
        return Ok(None);
    }
    let current = app.package_info().version.to_string();
    let out = tauri::async_runtime::spawn_blocking(|| {
        std::process::Command::new("gh")
            .args(["release", "view", TAG, "-R", REPO, "--json", "name", "-q", ".name"])
            .output()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Ok(out) = out else { return Ok(None) };
    if !out.status.success() {
        return Ok(None);
    }
    let name = String::from_utf8_lossy(&out.stdout);
    Ok(newer(&name, &current).map(|latest| UpdateInfo { current, latest }))
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub async fn update_check(_app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    Ok(None)
}

/// Stiahne `.deb`, nainštaluje ho cez `pkexec` a reštartuje appku. Bežiace session sa ukončia.
#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if !installed_from_deb() {
        return Err("Aktualizácia ide len pre appku nainštalovanú z .deb.".into());
    }
    let dir = app.state::<crate::state::AppState>().data_dir.join("update");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok: {e}"))?;
    let deb = dir.join("WanderHUB.CC_amd64.deb");
    let run = move || -> Result<(), String> {
        let dl = std::process::Command::new("gh")
            .args(["release", "download", TAG, "-R", REPO, "-p", "*.deb", "--clobber", "-D"])
            .arg(&dir)
            .output()
            .map_err(|_| "Chýba príkaz gh (sudo apt install gh).".to_string())?;
        if !dl.status.success() || !deb.exists() {
            return Err(format!("Stiahnutie zlyhalo: {}", String::from_utf8_lossy(&dl.stderr).trim()));
        }
        // pkexec spúšťa príkaz v `/`, preto absolútna cesta
        let inst = std::process::Command::new("pkexec")
            .args(["env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "install", "-y"])
            .arg(&deb)
            .output()
            .map_err(|e| format!("Inštalácia sa nespustila: {e}"))?;
        match inst.status.code() {
            Some(0) => Ok(()),
            // 126 = okno na heslo zatvorené / zlé heslo, 127 = bez oprávnenia
            Some(126) | Some(127) => Err("Inštalácia bola zrušená.".into()),
            _ => Err(format!("Inštalácia zlyhala: {}", String::from_utf8_lossy(&inst.stderr).trim())),
        }
    };
    tauri::async_runtime::spawn_blocking(run).await.map_err(|e| e.to_string())??;
    crate::pty::kill_all(&app.state::<crate::state::AppState>());
    app.restart()
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub async fn update_install(_app: tauri::AppHandle) -> Result<(), String> {
    Err("Aktualizácia ide len na Linuxe.".into())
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
    fn novsia_len_ked_je_vyssia() {
        assert_eq!(newer("Linux 0.1.11 (priebežný build)", "0.1.10"), Some("0.1.11".into()));
        assert_eq!(newer("Linux 0.1.10 (priebežný build)", "0.1.10"), None);
        assert_eq!(newer("Linux 0.1.9 (priebežný build)", "0.1.10"), None); // číselne, nie ako text
        assert_eq!(newer("nič", "0.1.10"), None);
    }
}
