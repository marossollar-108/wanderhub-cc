// Backend WanderHUB CC: builder, správa stavu, menu a okno. Kontrakt príkazov: docs/spec.md
pub mod account;
pub mod clipboard;
#[cfg(target_os = "macos")]
pub mod clone;
pub mod profile;
pub mod pty;
pub mod secure;
pub mod shell;
pub mod state;

use std::collections::HashMap;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager, WindowEvent};

use state::AppState;

/// `clone` existuje len na macOS; inde vráti zrozumiteľnú chybu.
#[cfg(not(target_os = "macos"))]
mod clone {
    #[tauri::command]
    pub async fn profile_clone(_name: String, _color: String) -> Result<String, String> {
        Err("Klonovanie appky je zatiaľ len pre macOS.".into())
    }
}

#[tauri::command]
fn app_open(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if !p.is_absolute() || !p.exists() {
        return Err("Cesta neexistuje.".into());
    }
    std::process::Command::new("open")
        .arg(p)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Otvorenie zlyhalo: {e}"))
}

#[tauri::command]
fn app_quit(app: tauri::AppHandle) {
    pty::kill_all(&app.state::<AppState>());
    app.exit(0);
}

/// Vlastné menu: bez neho by Cmd+Q ukončil appku rovno a vo webview by nefungoval Cmd+C/V.
/// Skratky Cmd+W/T/1…9/=/-/0 rieši frontend, preto tu nie sú.
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let quit = MenuItem::with_id(app, "quit", "Ukončiť", true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(
        app,
        "WanderHUB CC",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &edit])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let resource_dir = app.path().resource_dir().ok();
            let profile = profile::load_profile(resource_dir.as_deref());
            let data_dir = app.path().app_data_dir()?.join("profiles").join(&profile.id);
            std::fs::create_dir_all(&data_dir)?;
            let bundled = std::env::current_exe().ok().and_then(|e| profile::app_bundle_path(&e)).is_some();
            app.manage(AppState {
                profile,
                bundled,
                data_dir,
                ptys: Mutex::new(HashMap::new()),
                unlocked_until: Mutex::new(None),
                secure_lock: Mutex::new(()),
            });
            app.set_menu(build_menu(app.handle())?)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "quit" {
                let _ = app.emit("close-requested", ());
            }
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.app_handle().emit("close-requested", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            profile::profile_get,
            profile::folders_list,
            state::state_load,
            state::state_save,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            clipboard::clipboard_has_image,
            clipboard::clipboard_save_image,
            secure::secure_status,
            secure::pin_set,
            secure::pin_unlock,
            secure::pin_lock,
            secure::account_set_mode,
            secure::api_key_set,
            account::account_status,
            account::account_logout,
            clone::profile_clone,
            app_open,
            app_quit,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
