// Backend WanderHUB CC: builder, správa stavu, menu a okno. Kontrakt príkazov: docs/spec.md
pub mod account;
pub mod browser;
#[cfg(target_os = "linux")]
pub mod browser_linux;
pub mod cctheme;
pub mod chat;
pub mod github;
pub mod cmdkeys;
pub mod clipboard;
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub mod clone;
pub mod launcher;
pub mod profile;
pub mod pty;
pub mod remote;
pub mod secure;
pub mod shell;
pub mod state;
pub mod update;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager, WindowEvent};

use state::AppState;

/// `clone` existuje na macOS a Linuxe; inde vráti zrozumiteľnú chybu.
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
mod clone {
    #[tauri::command]
    pub async fn profile_clone(_name: String, _color: String) -> Result<String, String> {
        Err("Klonovanie appky je zatiaľ len pre macOS a Linux.".into())
    }
}

#[tauri::command]
fn app_open(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if !p.is_absolute() || !p.exists() {
        return Err("Cesta neexistuje.".into());
    }
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(not(target_os = "macos"))]
    let mut cmd = {
        // `.desktop` spúšťač (klon) sa spúšťa cez gio, ostatné cez xdg-open
        if p.extension().and_then(|e| e.to_str()) == Some("desktop") {
            let mut c = std::process::Command::new("gio");
            c.arg("launch");
            c
        } else {
            std::process::Command::new("xdg-open")
        }
    };
    cmd.arg(p)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Otvorenie zlyhalo: {e}"))
}

#[tauri::command]
fn app_quit(app: tauri::AppHandle) {
    pty::kill_all(&app.state::<AppState>());
    chat::kill_all(&app.state::<AppState>());
    app.exit(0);
}

/// Vlastné menu: bez neho by Cmd+Q ukončil appku rovno a vo webview by nefungoval Cmd+C/V.
/// Skratky Cmd+W/T/1…9/=/-/0 rieši frontend, preto tu nie sú.
#[cfg(target_os = "macos")]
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

/// Linux: profil z `--profile <id>`; každý profil je samostatná GTK aplikácia.
/// Zdroje (tauri 2.12.4 / tauri-runtime-wry 2.12.2 / tao 0.37.1):
/// `app.rs:2446` berie app id z `config.identifier` len pri `app.enableGTKAppId`,
/// `tauri-runtime-wry/lib.rs:2752` ho dá do `with_app_id`, `tao event_loop.rs:226`
/// z neho robí `gtk::Application::new(app_id)` a `register` na D-Bus. Rôzne id → rôzne
/// D-Bus mená, takže druhý profil neaktivuje okno prvého.
#[cfg(target_os = "linux")]
fn linux_profile_id() -> String {
    match profile::parse_profile_arg(std::env::args().skip(1)) {
        Ok(id) => id.unwrap_or_else(|| "main".into()),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();

    #[cfg(target_os = "linux")]
    let linux_id = linux_profile_id();
    #[cfg(target_os = "linux")]
    {
        let app_id = profile::gtk_app_id(&linux_id);
        // prgname určuje WM_CLASS (X11) a app_id okna (Wayland), musí byť nastavený pred gtk::init
        glib::set_prgname(Some(app_id.as_str()));
        let cfg = context.config_mut();
        cfg.identifier = app_id;
        cfg.app.enable_gtk_app_id = true;
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // Remote z mobilu: appka sa má spúšťať po prihlásení, aby bol Mac dosiahnuteľný
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .setup(move |app| {
            #[cfg(target_os = "linux")]
            let (profile, data_dir, bundled) = {
                // dátový priečinok nesmie závisieť od identifikátora (ten je teraz per profil)
                let data_dir = profile::stable_data_root()
                    .ok_or("Dátový priečinok sa nedá zistiť.")?
                    .join("profiles")
                    .join(&linux_id);
                let profile = profile::load_profile_from_dir(&data_dir, &linux_id);
                let bundled = std::env::current_exe().map(|e| profile::is_installed_exe(&e)).unwrap_or(false);
                (profile, data_dir, bundled)
            };
            #[cfg(not(target_os = "linux"))]
            let (profile, data_dir, bundled) = {
                let resource_dir = app.path().resource_dir().ok();
                let profile = profile::load_profile(resource_dir.as_deref());
                let data_dir = app.path().app_data_dir()?.join("profiles").join(&profile.id);
                let bundled = std::env::current_exe().ok().and_then(|e| profile::app_bundle_path(&e)).is_some();
                (profile, data_dir, bundled)
            };
            std::fs::create_dir_all(&data_dir)?;
            // hneď pri štarte, inak by klon chvíľu niesol titulok hlavnej appky z tauri.conf.json
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title(&format!("CC {}", profile.name));
            }
            app.manage(AppState {
                profile,
                bundled,
                data_dir,
                ptys: Mutex::new(HashMap::new()),
                chats: Mutex::new(HashMap::new()),
                unlocked_until: Mutex::new(None),
                secure_lock: Mutex::new(()),
                remote: Arc::new(remote::RemoteState::default()),
            });
            // Remote: port sa vyberie ešte pred načítaním stavu frontendom (aby ho videl v state.json)
            remote::init(app.handle());
            #[cfg(target_os = "macos")]
            app.set_menu(build_menu(app.handle())?)?;
            #[cfg(target_os = "linux")]
            if let Some(w) = app.get_webview_window("main") {
                cmdkeys::install(&w.gtk_window()?);
            }
            // POC vstavaného prehliadača na Linuxe: prebalí okno a overí pozicovanie webview
            #[cfg(target_os = "linux")]
            if let Some(v) = std::env::var_os("WHCC_BROWSER_POC") {
                if let Some(w) = app.get_webview_window("main") {
                    // "overlay" = len prebalenie okna (diagnostika vstupu), inak POC webview
                    if v == "overlay" {
                        match browser_linux::ensure_overlay(&w) {
                            Ok(_) => eprintln!("[browser] overlay hotový (bez webview)"),
                            Err(e) => eprintln!("[browser] overlay zlyhal: {e}"),
                        }
                    } else {
                        let data_dir = app.state::<AppState>().data_dir.clone();
                        if let Err(e) = browser_linux::poc(&w, &data_dir) {
                            eprintln!("[browser] POC zlyhalo: {e}");
                        }
                    }
                }
            }
            Ok(())
        });

    // natívne menu (a jeho Quit) len na macOS; na Linuxe appku ukončí zatvorenie okna
    #[cfg(target_os = "macos")]
    let builder = builder.on_menu_event(|app, event| {
        if event.id().as_ref() == "quit" {
            let _ = app.emit("close-requested", ());
        }
    });

    builder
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
            launcher::launchers_list,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            chat::chat_spawn,
            chat::chat_write,
            chat::chat_kill,
            chat::chat_history,
            chat::chat_statusline,
            github::github_overview,
            github::github_repo,
            github::github_search,
            clipboard::clipboard_has_image,
            clipboard::clipboard_save_image,
            clipboard::clipboard_read_text,
            clipboard::clipboard_write_text,
            update::update_check,
            update::update_install,
            update::update_restart,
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
            browser::browser_create,
            browser::browser_layout,
            browser::browser_navigate,
            browser::browser_action,
            browser::browser_close,
            browser::browser_suspend,
            browser::browser_state,
            remote::remote_status,
            remote::remote_proxy_secret,
            remote::remote_refresh_tailscale,
            remote::remote_set_enabled,
            remote::remote_pair_approve,
            remote::remote_pair_reject,
            remote::remote_device_revoke,
            remote::remote_tab_ready,
            remote::remote_size_owner,
        ])
        .run(context)
        .expect("error while running tauri application");
}
