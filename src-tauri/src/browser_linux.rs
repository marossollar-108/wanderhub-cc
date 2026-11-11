//! Linux: vstavaný prehliadač ako WebKitGTK view vo `GtkFixed` nad hlavným webview.
//!
//! Tauri na Linuxe vkladá child webview do `GtkBox` (`Window::add_child`), ktorý deťom
//! nedovolí absolútne pozicovanie — v boxe sa poskladajú pod seba. Preto si okno raz
//! prebalíme: hlavné webview presunieme do `GtkOverlay` a navrch pridáme `GtkFixed`,
//! do ktorého vkladáme webview prehliadača sami cez `wry`. Súradnice sú logické
//! (CSS px) relatívne k obsahovej ploche okna, takže sa rovnajú `getBoundingClientRect`.
//!
//! Jeden sheet = jedno webview (`label` = `bw-<tab>-<sheet>`). Neviditeľné sheety
//! a panely sa skrývajú, modály/Nastavenia ich skryjú cez `browser_suspend`.

use crate::browser::LayoutItem;
use gtk::prelude::*;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use wry::{NewWindowResponse, PageLoadEvent, Rect, WebView, WebViewBuilder, WebViewBuilderExtUnix};

struct BrowserView {
    webview: WebView,
    widget: gtk::Widget,
    /// Vlastná vrstva (Fixed) jedného webview — polohu drží overlay podľa marginov.
    container: gtk::Fixed,
    zoom: f64,
    /// Posledná požiadavka z frontendu; pri `browser_suspend` sa schová a potom vráti.
    visible: bool,
}

#[derive(Clone, Default)]
struct Info {
    url: String,
    title: String,
    loading: bool,
}

thread_local! {
    static LAYER: RefCell<Option<gtk::Overlay>> = const { RefCell::new(None) };
    static CONTEXT: RefCell<Option<wry::WebContext>> = const { RefCell::new(None) };
    static VIEWS: RefCell<HashMap<String, BrowserView>> = RefCell::new(HashMap::new());
    static SUSPENDED: Cell<bool> = const { Cell::new(false) };
}

fn info_map() -> &'static Mutex<HashMap<String, Info>> {
    static INFO: OnceLock<Mutex<HashMap<String, Info>>> = OnceLock::new();
    INFO.get_or_init(|| Mutex::new(HashMap::new()))
}

fn info_snapshot(label: &str) -> serde_json::Value {
    let map = info_map().lock().unwrap();
    let i = map.get(label).cloned().unwrap_or_default();
    serde_json::json!({ "label": label, "url": i.url, "title": i.title, "loading": i.loading })
}

fn emit_state(app: &AppHandle, label: &str) {
    let _ = app.emit("browser-state", info_snapshot(label));
}

/// Zapíše zmenu do zdieľaného stavu; vráti `true`, ak sa naozaj niečo zmenilo.
fn update_info(label: &str, f: impl FnOnce(&mut Info) -> bool) -> bool {
    let mut map = info_map().lock().unwrap();
    let entry = map.entry(label.to_string()).or_default();
    f(entry)
}

fn rect(x: i32, y: i32, w: i32, h: i32) -> Rect {
    use wry::dpi::{LogicalPosition, LogicalSize};
    Rect { position: LogicalPosition::new(x, y).into(), size: LogicalSize::new(w, h).into() }
}

fn is_web_url(url: &str) -> bool {
    let u = url.trim().to_ascii_lowercase();
    u.starts_with("http://") || u.starts_with("https://") || u.starts_with("file://")
}

/// `~/Downloads`, inak domov. Rovnaký názov neprepíše — pridá „ (2)“.
fn download_path(url: &str) -> PathBuf {
    let name = url
        .split(['?', '#'])
        .next()
        .and_then(|u| u.rsplit('/').next())
        .filter(|n| !n.is_empty())
        .map(|n| n.to_string())
        .unwrap_or_else(|| "stiahnute".into());
    let dir = dirs::download_dir().or_else(dirs::home_dir).unwrap_or_else(|| PathBuf::from("."));
    let mut path = dir.join(&name);
    if path.exists() {
        let stem = Path::new(&name).file_stem().and_then(|s| s.to_str()).unwrap_or("subor").to_string();
        let ext = Path::new(&name).extension().and_then(|s| s.to_str()).map(|s| format!(".{s}")).unwrap_or_default();
        for n in 2..1000 {
            path = dir.join(format!("{stem} ({n}){ext}"));
            if !path.exists() {
                break;
            }
        }
    }
    path
}

/// Vloží `GtkOverlay` nad hlavné webview. Robí sa raz; musí bežať na GTK vlákne.
pub fn ensure_overlay(window: &tauri::WebviewWindow) -> Result<gtk::Overlay, String> {
    if let Some(layer) = LAYER.with(|l| l.borrow().clone()) {
        return Ok(layer);
    }
    let vbox = window.default_vbox().map_err(|e| e.to_string())?;
    let gtk_window = window.gtk_window().map_err(|e| e.to_string())?;
    // Hlavné webview NEPREKLADÁME — ostane vo svojom vboxe (inak WebKitGTK stratí
    // vstup: kliknutia a klávesy do appky prestanú chodiť). Do overlaya ide celý vbox.
    gtk_window.remove(&vbox);
    let overlay = gtk::Overlay::new();
    overlay.add(&vbox);
    gtk_window.add(&overlay);
    overlay.show_all();
    LAYER.with(|l| *l.borrow_mut() = Some(overlay.clone()));
    Ok(overlay)
}

fn ensure_context(data_dir: &Path) -> Result<(), String> {
    CONTEXT.with(|c| {
        if c.borrow().is_none() {
            let dir = data_dir.join("browser");
            std::fs::create_dir_all(&dir).ok();
            *c.borrow_mut() = Some(wry::WebContext::new(Some(dir)));
        }
        Ok(())
    })
}

fn apply_bounds(view: &BrowserView, x: i32, y: i32, w: i32, h: i32) {
    // každé webview je samostatné prekrytie; polohu určujú marginy vrstvy, veľkosť size request
    view.container.set_margin_start(x);
    view.container.set_margin_top(y);
    view.container.set_size_request(w, h);
    // WebKitWebView má vlastné GdkWindow; samotný size request mu alokáciu nezmení
    view.widget.set_size_request(w, h);
    view.widget.size_allocate(&gtk::Allocation::new(0, 0, w, h));
    view.container.queue_resize();
    view.widget.queue_draw();
    view.container.queue_draw();
}

/// Vytvorí webview prehliadača (GTK vlákno). `url` musí byť http(s)/file.
fn create_view(app: &AppHandle, label: &str, url: &str, data_dir: &Path) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("Hlavné okno neexistuje.")?;
    let layer = ensure_overlay(&window)?;
    ensure_context(data_dir)?;

    let app_nav = app.clone();
    let label_nav = label.to_string();
    let app_new = app.clone();
    let label_new = label.to_string();
    let app_title = app.clone();
    let label_title = label.to_string();
    let app_load = app.clone();
    let label_load = label.to_string();
    let app_dl = app.clone();
    let label_dl = label.to_string();
    let app_dl_done = app.clone();
    let label_dl_done = label.to_string();

    let (webview, widget, container) = CONTEXT.with(|c| -> Result<(WebView, gtk::Widget, gtk::Fixed), String> {
        let mut ctx = c.borrow_mut();
        let context = ctx.as_mut().ok_or("Webview kontext nie je pripravený.")?;
        let container = gtk::Fixed::new();
        let builder = WebViewBuilder::new_with_web_context(context)
            .with_url(url)
            .with_bounds(rect(0, 0, 1, 1))
            .with_navigation_handler(move |target| {
                if is_web_url(&target) {
                    true
                } else {
                    // mailto:, tel:, app schémy → systém
                    let _ = app_nav.emit("browser-external", serde_json::json!({ "label": label_nav, "url": target }));
                    false
                }
            })
            .with_new_window_req_handler(move |target, _features| {
                // window.open / target=_blank → nový sheet v tom istom paneli
                let _ = app_new.emit("browser-new-window", serde_json::json!({ "label": label_new, "url": target }));
                NewWindowResponse::Deny
            })
            .with_document_title_changed_handler(move |title| {
                if update_info(&label_title, |i| {
                    i.title = title;
                    true
                }) {
                    emit_state(&app_title, &label_title);
                }
            })
            .with_on_page_load_handler(move |event, target| {
                let loading = matches!(event, PageLoadEvent::Started);
                if update_info(&label_load, |i| {
                    i.url = target;
                    i.loading = loading;
                    true
                }) {
                    emit_state(&app_load, &label_load);
                }
            })
            .with_download_started_handler(move |target, destination| {
                let path = download_path(&target);
                *destination = path.clone();
                let _ = app_dl.emit(
                    "browser-download",
                    serde_json::json!({ "label": label_dl, "url": target, "path": path.to_string_lossy(), "state": "started" }),
                );
                true
            })
            .with_download_completed_handler(move |target, path, success| {
                let _ = app_dl_done.emit(
                    "browser-download",
                    serde_json::json!({
                        "label": label_dl_done,
                        "url": target,
                        "path": path.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
                        "state": if success { "finished" } else { "failed" }
                    }),
                );
            });
        let webview = builder.build_gtk(&container).map_err(|e| e.to_string())?;
        let widget = container.children().pop().ok_or("Webview sa nepodarilo vložiť do vrstvy.")?;
        Ok((webview, widget, container))
    })?;
    widget.set_size_request(1, 1);
    // klik do stránky musí dať klávesnicový fokus natívnemu webview — inak sa do
    // formulára nedá písať (klávesy ostávajú v hlavnom webview appky)
    widget.set_can_focus(true);
    let focus_widget = widget.clone();
    widget.connect_button_press_event(move |_, _| {
        focus_widget.grab_focus();
        gtk::glib::Propagation::Proceed
    });
    container.set_halign(gtk::Align::Start);
    container.set_valign(gtk::Align::Start);
    container.set_size_request(1, 1);
    // každé webview je samostatné prekrytie — mimo jeho obdĺžnika ide vstup do appky
    layer.add_overlay(&container);
    container.show_all();

    info_map().lock().unwrap().entry(label.to_string()).or_default();
    VIEWS.with(|v| {
        v.borrow_mut().insert(
            label.to_string(),
            BrowserView { webview, widget, container, zoom: 1.0, visible: false },
        );
    });
    start_poller(app);
    Ok(())
}

/// WebKitGTK nehlási zmeny `pushState` ako navigáciu — URL preto čítame z webview.
fn start_poller(app: &AppHandle) {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(700));
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let mut changed = Vec::new();
            VIEWS.with(|v| {
                for (label, view) in v.borrow().iter() {
                    if let Ok(url) = view.webview.url() {
                        if update_info(label, |i| {
                            if i.url != url {
                                i.url = url;
                                true
                            } else {
                                false
                            }
                        }) {
                            changed.push(label.clone());
                        }
                    }
                }
            });
            for label in changed {
                emit_state(&handle, &label);
            }
        });
    });
}

fn run_on_main<R, F>(app: &AppHandle, f: F) -> Result<R, String>
where
    R: Send + 'static,
    F: FnOnce() -> Result<R, String> + Send + 'static,
{
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_secs(10))
        .map_err(|e| format!("Hlavné vlákno neodpovedalo: {e}"))?
}

pub async fn create(app: AppHandle, label: String, url: String, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    let data_dir = app.state::<crate::state::AppState>().data_dir.clone();
    // `run_on_main` si `app` požičia, preto closure dostane vlastný klon
    let main_app = app.clone();
    run_on_main(&app, move || {
        let exists = VIEWS.with(|v| v.borrow().contains_key(&label));
        if !exists {
            create_view(&main_app, &label, &url, &data_dir)?;
        }
        arrange(&label, x, y, w, h, true)
    })
}

fn arrange(label: &str, x: i32, y: i32, w: i32, h: i32, visible: bool) -> Result<(), String> {
    let suspended = SUSPENDED.with(|s| s.get());
    VIEWS.with(|v| {
        let mut views = v.borrow_mut();
        let view = views.get_mut(label).ok_or("Webview neexistuje.")?;
        apply_bounds(view, x, y, w, h);
        view.visible = visible;
        view.container.set_visible(visible && !suspended);
        Ok(())
    })
}

pub async fn layout(app: AppHandle, items: Vec<LayoutItem>) -> Result<(), String> {
    run_on_main(&app, move || {
        for it in items {
            let _ = arrange(&it.label, it.x, it.y, it.w, it.h, it.visible);
        }
        Ok(())
    })
}

pub async fn navigate(app: AppHandle, label: String, url: String) -> Result<(), String> {
    run_on_main(&app, move || {
        VIEWS.with(|v| {
            let views = v.borrow();
            let view = views.get(&label).ok_or("Webview neexistuje.")?;
            view.webview.load_url(&url).map_err(|e| e.to_string())
        })
    })
}

pub async fn action(app: AppHandle, label: String, action: String, value: Option<f64>) -> Result<(), String> {
    run_on_main(&app, move || {
        VIEWS.with(|v| {
            let mut views = v.borrow_mut();
            let view = views.get_mut(&label).ok_or("Webview neexistuje.")?;
            let r = match action.as_str() {
                "back" => view.webview.go_back(),
                "forward" => view.webview.go_forward(),
                "reload" => view.webview.reload(),
                "stop" => view.webview.evaluate_script("window.stop()"),
                "zoom" => {
                    let step = value.unwrap_or(0.0);
                    view.zoom = (view.zoom + step).clamp(0.25, 3.0);
                    view.webview.zoom(view.zoom)
                }
                _ => return Err(format!("Neznáma akcia: {action}")),
            };
            r.map_err(|e| e.to_string())
        })
    })
}

pub async fn close(app: AppHandle, label: String) -> Result<(), String> {
    run_on_main(&app, move || {
        VIEWS.with(|v| {
            if let Some(view) = v.borrow_mut().remove(&label) {
                view.container.set_visible(false);
                // GTK3: destroy je unsafe (volanie musí byť na GTK vlákne — to tu platí)
                unsafe {
                    view.container.destroy();
                }
            }
        });
        info_map().lock().unwrap().remove(&label);
        Ok(())
    })
}

pub async fn suspend(app: AppHandle, suspended: bool) -> Result<(), String> {
    run_on_main(&app, move || {
        SUSPENDED.with(|s| s.set(suspended));
        VIEWS.with(|v| {
            for view in v.borrow().values() {
                view.container.set_visible(!suspended && view.visible);
            }
        });
        Ok(())
    })
}

pub async fn state(app: AppHandle, labels: Vec<String>) -> Result<Vec<serde_json::Value>, String> {
    let _ = &app;
    Ok(labels.iter().map(|l| info_snapshot(l)).collect())
}

/// POC vstavaného prehliadača (WHCC_BROWSER_POC=1): jedno webview, po 3 s sa posunie.
pub fn poc(window: &tauri::WebviewWindow, data_dir: &Path) -> Result<(), String> {
    ensure_overlay(window)?;
    let html = "<!doctype html><meta charset=\"utf-8\"><body style=\"margin:0;\
        background:#0b84ff;color:#fff;font:700 42px sans-serif;display:flex;\
        align-items:center;justify-content:center;height:100vh\">POC 1</body>";
    let data = data_dir.join("poc.html");
    std::fs::write(&data, html).map_err(|e| e.to_string())?;
    let url = format!("file://{}", data.to_string_lossy());
    let app = window.app_handle().clone();
    create_view(&app, "poc", &url, data_dir)?;
    arrange("poc", 120, 80, 700, 420, true)?;
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        let _ = window.run_on_main_thread(|| {
            let _ = arrange("poc", 420, 300, 600, 380, true);
        });
    });
    Ok(())
}
