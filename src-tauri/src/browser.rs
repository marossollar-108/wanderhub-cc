//! Rozhranie vstavaného prehliadača pre frontend (kontrakt v `docs/spec.md`).
//!
//! Implementácia je zatiaľ len na Linuxe (`browser_linux`). Na iných platformách
//! príkazy vrátia zrozumiteľnú chybu — UI tam prehliadač zatiaľ neponúka.

use serde::Deserialize;
use tauri::AppHandle;

/// Jeden panel/sheet v layoute: CSS px relatívne k obsahovej ploche okna.
#[derive(Deserialize)]
pub struct LayoutItem {
    pub label: String,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub visible: bool,
}

#[cfg(not(target_os = "linux"))]
fn unavailable<T>() -> Result<T, String> {
    Err("Vstavaný prehliadač je zatiaľ len na Linuxe.".into())
}

#[tauri::command]
pub async fn browser_create(
    app: AppHandle,
    label: String,
    url: String,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        crate::browser_linux::create(app, label, url, x, y, w, h).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, label, url, x, y, w, h);
        unavailable()
    }
}

#[tauri::command]
pub async fn browser_layout(app: AppHandle, items: Vec<LayoutItem>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        crate::browser_linux::layout(app, items).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, items);
        Ok(())
    }
}

#[tauri::command]
pub async fn browser_navigate(app: AppHandle, label: String, url: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        crate::browser_linux::navigate(app, label, url).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, label, url);
        unavailable()
    }
}

#[tauri::command]
pub async fn browser_action(app: AppHandle, label: String, action: String, value: Option<f64>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        crate::browser_linux::action(app, label, action, value).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, label, action, value);
        unavailable()
    }
}

#[tauri::command]
pub async fn browser_close(app: AppHandle, label: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        crate::browser_linux::close(app, label).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, label);
        Ok(())
    }
}

#[tauri::command]
pub async fn browser_suspend(app: AppHandle, suspended: bool) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        crate::browser_linux::suspend(app, suspended).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, suspended);
        Ok(())
    }
}

#[tauri::command]
pub async fn browser_state(app: AppHandle, labels: Vec<String>) -> Result<Vec<serde_json::Value>, String> {
    #[cfg(target_os = "linux")]
    {
        crate::browser_linux::state(app, labels).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, labels);
        Ok(Vec::new())
    }
}
