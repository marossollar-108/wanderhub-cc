// Schránka: obrázok (kontrola, uloženie ako PNG do `<data>/paste/`) a text.
use crate::state::AppState;
use std::sync::{Mutex, OnceLock};

/// Na Linuxe (X11) obsah schránky drží proces, ktorý ju nastavil. Keď sa `Clipboard`
/// zahodí, skopírovaný text zmizne, preto zápis ide cez jednu inštanciu na celý beh.
static WRITER: OnceLock<Mutex<arboard::Clipboard>> = OnceLock::new();

#[tauri::command]
pub fn clipboard_has_image() -> Result<bool, String> {
    let mut cb = arboard::Clipboard::new().map_err(|_| "Schránka nie je dostupná.".to_string())?;
    Ok(cb.get_image().is_ok())
}

#[tauri::command]
pub fn clipboard_save_image(app: tauri::State<'_, AppState>) -> Result<Option<String>, String> {
    let mut cb = arboard::Clipboard::new().map_err(|_| "Schránka nie je dostupná.".to_string())?;
    let Ok(img) = cb.get_image() else { return Ok(None) };
    let rgba = image::RgbaImage::from_raw(img.width as u32, img.height as u32, img.bytes.into_owned())
        .ok_or("Obrázok v schránke má neplatný formát.")?;
    let dir = app.data_dir.join("paste");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok: {e}"))?;
    let name = format!(
        "paste-{}-{}.png",
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0),
        &uuid::Uuid::new_v4().simple().to_string()[..6]
    );
    let path = dir.join(name);
    rgba.save_with_format(&path, image::ImageFormat::Png).map_err(|e| format!("Uloženie obrázka zlyhalo: {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Text zo schránky; prázdna schránka alebo obsah, ktorý nie je text → `None`.
#[tauri::command]
pub fn clipboard_read_text() -> Result<Option<String>, String> {
    let mut cb = arboard::Clipboard::new().map_err(|_| "Schránka nie je dostupná.".to_string())?;
    Ok(cb.get_text().ok().filter(|t| !t.is_empty()))
}

/// Zápis textu do schránky. Na Linuxe ho WebKitGTK cez `navigator.clipboard` nepustí.
#[tauri::command]
pub fn clipboard_write_text(text: String) -> Result<(), String> {
    let cb = match WRITER.get() {
        Some(cb) => cb,
        None => {
            let cb = arboard::Clipboard::new().map_err(|_| "Schránka nie je dostupná.".to_string())?;
            WRITER.get_or_init(|| Mutex::new(cb))
        }
    };
    let mut cb = cb.lock().map_err(|_| "Schránka nie je dostupná.".to_string())?;
    let len = text.chars().count();
    let res = cb.set_text(text).map_err(|e| format!("Kopírovanie zlyhalo: {e}"));
    // stopa do stderr appky (na Linuxe ju zachytí log sedenia), kým sa kopírovanie neoverí
    eprintln!("[wanderhub-cc] clipboard_write_text: {len} znakov → {res:?}");
    res
}
