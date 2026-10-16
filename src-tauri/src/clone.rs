// Klonovanie profilu: kópia nainštalovanej .app s novým id, menom, ikonou a podpisom (len macOS).
use image::{imageops::FilterType, Rgba, RgbaImage};
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::profile::{app_bundle_path, make_profile_id, parse_hex_color, validate_clone_name, Profile};
use crate::secure::require_unlocked;
use crate::state::AppState;

const BASE_ICON: &[u8] = include_bytes!("../icons/base-1024.png");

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
pub fn iconset_entries() -> Vec<(String, u32)> {
    let mut v = Vec::new();
    for s in [16u32, 32, 128, 256, 512] {
        v.push((format!("icon_{s}x{s}.png"), s));
        v.push((format!("icon_{s}x{s}@2x.png"), s * 2));
    }
    v
}

fn run(cmd: &mut Command, what: &str) -> Result<(), String> {
    let out = cmd.output().map_err(|e| format!("{what}: nepodarilo sa spustiť ({e})"))?;
    if out.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(format!("{what} zlyhalo: {}", err.trim()))
    }
}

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

fn do_clone(source: &Path, name: &str, color_hex: &str) -> Result<String, String> {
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
        let profile = Profile { id: id.clone(), name: name.clone(), color: color_hex.to_string() };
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

#[tauri::command]
pub async fn profile_clone(handle: tauri::AppHandle, name: String, color: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let app = handle.state::<AppState>();
        require_unlocked(&app)?;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let source = app_bundle_path(&exe)
            .ok_or("Klonovať sa dá len z nainštalovanej appky (npm run release)")?;
        do_clone(&source, &name, &color)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
