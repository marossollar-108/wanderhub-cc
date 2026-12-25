// Klonovanie profilu. macOS: kópia nainštalovanej .app s novým id, menom, ikonou a podpisom.
// Linux: `.desktop` spúšťač nainštalovanej binárky s `--profile <id>` a vlastnou ikonou.
use image::{imageops::FilterType, Rgba, RgbaImage};
use std::path::Path;
#[cfg(target_os = "macos")]
use std::path::PathBuf;
use std::process::Command;

#[cfg(target_os = "macos")]
use crate::profile::app_bundle_path;
use crate::account::AccountMode;
use crate::profile::{make_profile_id, parse_hex_color, validate_clone_name, Profile};
use crate::secure::require_unlocked;
use crate::state::AppState;

const BASE_ICON: &[u8] = include_bytes!("../icons/base-1024.png");

/// Čo klon dostane podľa typu: počiatočný režim účtu a kľúč do Keychainu.
#[derive(Debug, Default, PartialEq)]
pub struct CloneAccount {
    pub mode: Option<String>,
    pub key: Option<String>,
}

/// `claude`/nič = default klonu (vlastné predplatné). `deepseek`/`grok`/`openuncensored` = hneď
/// v danom režime, prázdny kľúč sa dá doplniť neskôr priamo v klone.
pub fn clone_account(provider: Option<&str>, key: Option<String>) -> Result<CloneAccount, String> {
    let mode = match provider {
        None | Some("claude") => return Ok(CloneAccount::default()),
        Some("deepseek") => AccountMode::DeepSeek,
        Some("grok") => AccountMode::Grok,
        Some("openuncensored") => AccountMode::OpenUncensored,
        Some(_) => return Err("Neznámy typ klonu.".into()),
    };
    Ok(CloneAccount {
        mode: Some(mode.as_str().to_string()),
        key: key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()),
    })
}

/// Uloží kľúč klonu do Keychainu pod jeho nový účet (podľa režimu účtu).
fn store_clone_key(account: &CloneAccount, profile_id: &str) -> Result<(), String> {
    let Some(key) = &account.key else { return Ok(()) };
    match account.mode.as_deref() {
        Some(m) if m == AccountMode::Grok.as_str() => crate::secure::store_grok_key(profile_id, key),
        Some(m) if m == AccountMode::OpenUncensored.as_str() => {
            crate::secure::store_openuncensored_key(profile_id, key)
        }
        Some(m) if m == AccountMode::DeepSeek.as_str() => crate::secure::store_deepseek_key(profile_id, key),
        _ => Err("Neznámy typ klonu.".into()),
    }
}

/// Zmieša farbu `c` s krycou silou `a` (0–1) cez existujúci pixel.
fn blend(px: &mut Rgba<u8>, c: (u8, u8, u8), a: f32) {
    let inv = 1.0 - a;
    px.0[0] = (px.0[0] as f32 * inv + c.0 as f32 * a) as u8;
    px.0[1] = (px.0[1] as f32 * inv + c.1 as f32 * a) as u8;
    px.0[2] = (px.0[2] as f32 * inv + c.2 as f32 * a) as u8;
    px.0[3] = px.0[3].max((a * 255.0) as u8);
}

fn fill_circle(img: &mut RgbaImage, cx: f32, cy: f32, r: f32, c: (u8, u8, u8)) {
    let (w, h) = img.dimensions();
    let x0 = ((cx - r - 1.0).floor().max(0.0)) as u32;
    let y0 = ((cy - r - 1.0).floor().max(0.0)) as u32;
    let x1 = ((cx + r + 1.0).ceil() as u32).min(w - 1);
    let y1 = ((cy + r + 1.0).ceil() as u32).min(h - 1);
    for y in y0..=y1 {
        for x in x0..=x1 {
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            let cov = (r - d + 0.5).clamp(0.0, 1.0); // jemné vyhladenie okraja
            if cov > 0.0 {
                blend(img.get_pixel_mut(x, y), c, cov);
            }
        }
    }
}

/// Základná ikona + plný kruh vo farbe profilu s bielym okrajom vpravo dole (~38 % šírky).
pub fn badge_icon(base: &RgbaImage, color: (u8, u8, u8)) -> RgbaImage {
    let mut img = base.clone();
    let w = img.width() as f32;
    let outer = w * 0.38 / 2.0;
    let margin = w * 0.04;
    let (cx, cy) = (w - margin - outer, img.height() as f32 - margin - outer);
    fill_circle(&mut img, cx, cy, outer, (255, 255, 255));
    fill_circle(&mut img, cx, cy, outer * 0.80, color);
    img
}

/// Zoznam (názov súboru v .iconset, rozmer v px).
#[cfg(target_os = "macos")]
pub fn iconset_entries() -> Vec<(String, u32)> {
    let mut v = Vec::new();
    for s in [16u32, 32, 128, 256, 512] {
        v.push((format!("icon_{s}x{s}.png"), s));
        v.push((format!("icon_{s}x{s}@2x.png"), s * 2));
    }
    v
}

#[cfg(target_os = "macos")]
fn run(cmd: &mut Command, what: &str) -> Result<(), String> {
    let out = cmd.output().map_err(|e| format!("{what}: nepodarilo sa spustiť ({e})"))?;
    if out.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(format!("{what} zlyhalo: {}", err.trim()))
    }
}

#[cfg(target_os = "macos")]
fn make_icns(color: (u8, u8, u8), tmp: &Path) -> Result<PathBuf, String> {
    let base = image::load_from_memory(BASE_ICON).map_err(|e| format!("Základná ikona sa nedá načítať: {e}"))?.to_rgba8();
    let base = if base.dimensions() == (1024, 1024) { base } else { image::imageops::resize(&base, 1024, 1024, FilterType::Lanczos3) };
    let badged = badge_icon(&base, color);
    let set = tmp.join("icon.iconset");
    std::fs::create_dir_all(&set).map_err(|e| e.to_string())?;
    for (name, px) in iconset_entries() {
        let out = if px == 1024 { badged.clone() } else { image::imageops::resize(&badged, px, px, FilterType::Lanczos3) };
        out.save_with_format(set.join(name), image::ImageFormat::Png).map_err(|e| format!("Zápis ikony zlyhal: {e}"))?;
    }
    let icns = tmp.join("icon.icns");
    run(Command::new("iconutil").args(["-c", "icns"]).arg(&set).arg("-o").arg(&icns), "iconutil")?;
    Ok(icns)
}

#[cfg(target_os = "macos")]
fn do_clone(source: &Path, name: &str, color_hex: &str, account: CloneAccount) -> Result<String, String> {
    let name = validate_clone_name(name)?;
    let color = parse_hex_color(color_hex)?;
    let target = PathBuf::from(format!("/Applications/CC {name}.app"));
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(format!("Appka „CC {name}“ už existuje."));
    }
    let id = make_profile_id(&name);
    let tmp = std::env::temp_dir().join(format!("whcc-clone-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;

    let res = (|| -> Result<(), String> {
        run(Command::new("ditto").arg(source).arg(&target), "ditto")?;
        let resources = target.join("Contents/Resources");
        let profile = Profile { id: id.clone(), name: name.clone(), color: color_hex.to_string(), account_mode: account.mode.clone() };
        std::fs::write(resources.join("profile.json"), serde_json::to_vec_pretty(&profile).unwrap())
            .map_err(|e| format!("Zápis profile.json zlyhal: {e}"))?;
        let plist = target.join("Contents/Info.plist");
        let display = format!("CC {name}");
        for (key, val) in [
            ("CFBundleIdentifier", format!("com.wanderhub.cc.{id}")),
            ("CFBundleName", display.clone()),
            ("CFBundleDisplayName", display),
        ] {
            run(Command::new("plutil").args(["-replace", key, "-string"]).arg(val).arg(&plist), "plutil")?;
        }
        let icns = make_icns(color, &tmp)?;
        std::fs::copy(&icns, resources.join("icon.icns")).map_err(|e| format!("Zápis ikony zlyhal: {e}"))?;
        run(Command::new("xattr").arg("-cr").arg(&target), "xattr")?;
        run(Command::new("codesign").args(["--force", "--deep", "--sign", "-"]).arg(&target), "codesign")?;
        run(Command::new("touch").arg(&target), "touch")?;
        store_clone_key(&account, &id)?;
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&tmp);
    if let Err(e) = res {
        // nedokončenú kópiu, ktorú sme vytvorili my, uprac
        let _ = std::fs::remove_dir_all(&target);
        return Err(e);
    }
    Ok(target.to_string_lossy().into_owned())
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn profile_clone(
    handle: tauri::AppHandle,
    name: String,
    color: String,
    provider: Option<String>,
    api_key: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let app = handle.state::<AppState>();
        require_unlocked(&app)?;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let source = app_bundle_path(&exe)
            .ok_or("Klonovať sa dá len z nainštalovanej appky (npm run release)")?;
        do_clone(&source, &name, &color, clone_account(provider.as_deref(), api_key)?)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------------------------

/// Hodnota pre kľúč `.desktop` súboru: `\` → `\\`, nové riadky a tabulátory escapnuté.
pub fn desktop_escape(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for c in v.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out
}

/// Argument v `Exec` v úvodzovkách podľa Desktop Entry spec: vnútri `"`, `` ` ``, `$` a `\`
/// majú pred sebou `\`, `%` sa zdvojí (inak ide o field code).
pub fn exec_quote(arg: &str) -> String {
    let mut out = String::from("\"");
    for c in arg.chars() {
        match c {
            '"' | '`' | '$' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '%' => out.push_str("%%"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Obsah `.desktop` súboru klonu (čistá funkcia, testuje sa na všetkých platformách).
/// `name` je už validované (bez riadiacich znakov), `id` je `[a-z0-9-]`.
pub fn desktop_entry(name: &str, exe: &str, id: &str, icon: &str) -> String {
    let exec = format!("{} --profile {}", exec_quote(exe), id);
    format!(
        "[Desktop Entry]\nType=Application\nName={}\nExec={}\nIcon={}\nStartupWMClass={}\nTerminal=false\nCategories=Development;\n",
        desktop_escape(&format!("CC {name}")),
        desktop_escape(&exec),
        desktop_escape(icon),
        crate::profile::gtk_app_id(id),
    )
}

#[cfg(target_os = "linux")]
fn do_clone_linux(exe: &Path, name: &str, color_hex: &str, account: CloneAccount) -> Result<String, String> {
    use std::io::Write;
    let name = validate_clone_name(name)?;
    let color = parse_hex_color(color_hex)?;
    let id = make_profile_id(&name);
    let root = crate::profile::stable_data_root().ok_or("Dátový priečinok sa nedá zistiť.")?;
    let profile_dir = root.join("profiles").join(&id);
    let apps_dir = dirs::data_dir().ok_or("Dátový priečinok sa nedá zistiť.")?.join("applications");
    let desktop = apps_dir.join(format!("wanderhub-cc-{id}.desktop"));
    if std::fs::symlink_metadata(&desktop).is_ok() {
        return Err(format!("Spúšťač „CC {name}“ už existuje."));
    }

    let res = (|| -> Result<(), String> {
        std::fs::create_dir_all(&profile_dir).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok profilu: {e}"))?;
        let profile = Profile { id: id.clone(), name: name.clone(), color: color_hex.to_string(), account_mode: account.mode.clone() };
        std::fs::write(profile_dir.join("profile.json"), serde_json::to_vec_pretty(&profile).unwrap())
            .map_err(|e| format!("Zápis profile.json zlyhal: {e}"))?;
        let icon = profile_dir.join("icon.png");
        let base = image::load_from_memory(BASE_ICON).map_err(|e| format!("Základná ikona sa nedá načítať: {e}"))?.to_rgba8();
        let base = if base.dimensions() == (1024, 1024) { base } else { image::imageops::resize(&base, 1024, 1024, FilterType::Lanczos3) };
        image::imageops::resize(&badge_icon(&base, color), 512, 512, FilterType::Lanczos3)
            .save_with_format(&icon, image::ImageFormat::Png)
            .map_err(|e| format!("Zápis ikony zlyhal: {e}"))?;
        std::fs::create_dir_all(&apps_dir).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok spúšťačov: {e}"))?;
        let content = desktop_entry(&name, &exe.to_string_lossy(), &id, &icon.to_string_lossy());
        // create_new: existujúci spúšťač sa nikdy neprepíše
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&desktop)
            .map_err(|e| format!("Zápis spúšťača zlyhal: {e}"))?;
        f.write_all(content.as_bytes()).map_err(|e| format!("Zápis spúšťača zlyhal: {e}"))?;
        store_clone_key(&account, &id)?;
        Ok(())
    })();
    if let Err(e) = res {
        let _ = std::fs::remove_dir_all(&profile_dir);
        let _ = std::fs::remove_file(&desktop);
        return Err(e);
    }
    // chyba sa ignoruje (príkaz nemusí byť nainštalovaný, spúšťač funguje aj bez neho)
    let _ = Command::new("update-desktop-database").arg(&apps_dir).output();
    Ok(desktop.to_string_lossy().into_owned())
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn profile_clone(
    handle: tauri::AppHandle,
    name: String,
    color: String,
    provider: Option<String>,
    api_key: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let app = handle.state::<AppState>();
        require_unlocked(&app)?;
        let current = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = linux_launch_exe(std::env::var("APPIMAGE").ok().as_deref(), &current, |p| p.exists())?;
        do_clone_linux(&exe, &name, &color, clone_account(provider.as_deref(), api_key)?)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Binárka, na ktorú bude ukazovať spúšťač klonu. Z AppImage je `current_exe` dočasný
/// `/tmp/.mount_*`, ktorý po zatvorení zmizne — preto trvalá cesta z `$APPIMAGE`.
/// Dev build (v `target/`) sa neklonuje, rovnako ako na Macu.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn linux_launch_exe(
    appimage: Option<&str>,
    current: &Path,
    exists: impl Fn(&Path) -> bool,
) -> Result<std::path::PathBuf, String> {
    if let Some(a) = appimage.map(str::trim).filter(|a| !a.is_empty()) {
        let p = Path::new(a);
        if p.is_absolute() && exists(p) {
            return Ok(p.to_path_buf());
        }
    }
    if crate::profile::is_installed_exe(current) {
        Ok(current.to_path_buf())
    } else {
        Err("Klonovať sa dá len z nainštalovanej appky (.deb alebo AppImage)".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typ_klonu() {
        assert_eq!(clone_account(None, Some("sk-x".into())).unwrap(), CloneAccount::default());
        assert_eq!(clone_account(Some("claude"), Some("sk-x".into())).unwrap(), CloneAccount::default());
        let a = clone_account(Some("deepseek"), Some("  sk-x \n".into())).unwrap();
        assert_eq!((a.mode.as_deref(), a.key.as_deref()), (Some("deepseek"), Some("sk-x")));
        let a = clone_account(Some("deepseek"), Some("   ".into())).unwrap();
        assert_eq!((a.mode.as_deref(), a.key), (Some("deepseek"), None));
        let a = clone_account(Some("grok"), Some("  sk-x \n".into())).unwrap();
        assert_eq!((a.mode.as_deref(), a.key.as_deref()), (Some("grok"), Some("sk-x")));
        let a = clone_account(Some("grok"), Some("   ".into())).unwrap();
        assert_eq!((a.mode.as_deref(), a.key), (Some("grok"), None));
        let a = clone_account(Some("openuncensored"), Some("  ou-x \n".into())).unwrap();
        assert_eq!((a.mode.as_deref(), a.key.as_deref()), (Some("openuncensored"), Some("ou-x")));
        let a = clone_account(Some("openuncensored"), Some("   ".into())).unwrap();
        assert_eq!((a.mode.as_deref(), a.key), (Some("openuncensored"), None));
        assert!(clone_account(Some("iny"), None).is_err());
    }

    #[test]
    fn linux_spustac_ukazuje_na_trvalu_binarku() {
        let all = |_: &Path| true;
        let mounted = Path::new("/tmp/.mount_WanderXy/usr/bin/wanderhub-cc");
        assert_eq!(
            linux_launch_exe(Some("/home/a/Apps/WanderHUB.AppImage"), mounted, all).unwrap(),
            Path::new("/home/a/Apps/WanderHUB.AppImage")
        );
        assert_eq!(
            linux_launch_exe(None, Path::new("/usr/bin/wanderhub-cc"), all).unwrap(),
            Path::new("/usr/bin/wanderhub-cc")
        );
        assert!(linux_launch_exe(None, Path::new("/home/a/wanderhub-cc/src-tauri/target/release/wanderhub-cc"), all).is_err());
        // neexistujúci $APPIMAGE sa ignoruje
        assert!(linux_launch_exe(Some("/zmizlo.AppImage"), mounted, |_| false).is_ok());
    }

    #[test]
    fn ikona_ma_kruh_vpravo_dole() {
        let base = RgbaImage::from_pixel(1024, 1024, Rgba([10, 20, 30, 255]));
        let out = badge_icon(&base, (200, 0, 50));
        assert_eq!(out.get_pixel(10, 10).0, [10, 20, 30, 255]);
        let c = out.get_pixel(1024 - 41 - 194, 1024 - 41 - 194);
        assert_eq!(c.0[..3], [200, 0, 50]);
        // okraj je biely: bod ~ 0.9 polomeru od stredu
        let edge = out.get_pixel(1024 - 41 - 194, 1024 - 41 - 194 + 180);
        assert_eq!(edge.0[..3], [255, 255, 255]);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn iconset_ma_10_poloziek() {
        let e = iconset_entries();
        assert_eq!(e.len(), 10);
        assert!(e.contains(&("icon_512x512@2x.png".to_string(), 1024)));
        assert!(e.contains(&("icon_16x16.png".to_string(), 16)));
    }

    #[test]
    fn zakladna_ikona_je_1024() {
        let img = image::load_from_memory(BASE_ICON).unwrap();
        assert_eq!((img.width(), img.height()), (1024, 1024));
    }

    #[test]
    fn desktop_obsah() {
        let d = desktop_entry("Firma", "/opt/wanderhub-cc/bin/wanderhub-cc", "firma-1a2b", "/h/icon.png");
        assert_eq!(
            d,
            "[Desktop Entry]\nType=Application\nName=CC Firma\n\
             Exec=\"/opt/wanderhub-cc/bin/wanderhub-cc\" --profile firma-1a2b\nIcon=/h/icon.png\n\
             StartupWMClass=com.wanderhub.cc.firma-1a2b\nTerminal=false\nCategories=Development;\n"
        );
    }

    #[test]
    fn desktop_escapovanie() {
        // Exec: najprv úvodzovky podľa spec, potom zdvojenie `\` na úrovni .desktop reťazca
        let d = desktop_entry("A\\B", "/h/a b/$x\"y`z\\w%p", "x-1", "/i\\c.png");
        assert!(d.contains(r"Name=CC A\\B"), "{d}");
        assert!(d.contains(r#"Exec="/h/a b/\\$x\\"y\\`z\\\\w%%p" --profile x-1"#), "{d}");
        assert!(d.contains(r"Icon=/i\\c.png"), "{d}");
        assert_eq!(exec_quote("a\"b"), "\"a\\\"b\"");
        assert_eq!(desktop_escape("a\nb"), "a\\nb");
    }

    #[test]
    fn desktop_wm_class_cislo_na_zaciatku() {
        let d = desktop_entry("R", "/x", "2024-ab12", "/i.png");
        assert!(d.contains("StartupWMClass=com.wanderhub.cc.p2024-ab12\n"));
    }
}
