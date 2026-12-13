//! HTTP + WebSocket server pre telefón (axum). Počúva len na 127.0.0.1; zvonku ide cez
//! `tailscale serve`, ktorý dodá HTTPS a hlavičku s identitou tailnetu. Servíruje PWA
//! z assetov appky, takže sa nič nesťahuje z internetu.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::github;
use crate::pty::PtyShared;
use crate::remote::{self, auth, pair};
use crate::state::{base_dir_setting, load_state_file, AppState};

/// Spustí server; budúce zrušenie (vypnutie Remote) listener zatvorí.
pub async fn serve(app: AppHandle, port: u16) -> Result<(), String> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|e| format!("Remote sa nepodarilo otvoriť port {port}: {e}"))?;
    axum::serve(listener, router(app))
        .await
        .map_err(|e| format!("Remote server skončil: {e}"))
}

fn router(app: AppHandle) -> Router {
    Router::new()
        .route("/", get(index))
        .route("/remote.html", get(index))
        .route("/manifest.webmanifest", get(manifest))
        .route("/sw.js", get(service_worker))
        .route("/icon-192.png", get(icon_192))
        .route("/icon-512.png", get(icon_512))
        .route("/assets/{*path}", get(asset))
        .route("/api/pair", post(pair_create))
        .route("/api/pair/{id}", get(pair_poll))
        .route("/api/me", get(me))
        .route("/api/tabs", get(tabs).post(tab_create))
        .route("/api/tabs/{id}/start", post(tab_start))
        .route("/api/templates", get(templates))
        .route("/api/folders", get(folders))
        // chat: história z prepisu + živé udalosti cez WebSocket
        .route("/api/tabs/{id}/chat/history", get(chat_history))
        .route("/api/chats/{id}", get(chat_stream))
        // fotka z telefónu: base64 telo môže byť väčšie než predvolené 2 MB
        .route("/api/upload", post(upload).layer(axum::extract::DefaultBodyLimit::max(28 * 1024 * 1024)))
        .route("/api/events", get(events))
        .route("/api/tabs/{id}/term", get(term))
        // Vývoj: GitHub prehľad, commity repozitára a fulltextové hľadanie
        .route("/api/github/overview", get(github_overview))
        .route("/api/github/repo", get(github_repo))
        .route("/api/github/search", get(github_search))
        .layer(axum::middleware::from_fn_with_state(app.clone(), auth::guard))
        .with_state(app)
}

// --- statické súbory z assetov appky ---

fn mime_for(path: &str) -> String {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "webmanifest" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        _ => "application/octet-stream",
    }
    .to_string()
}

/// Obsah zabudovaného assetu; v `tauri dev` ho resolver číta priamo z `dist/`.
fn asset_bytes(app: &AppHandle, path: &str) -> Option<(Vec<u8>, String)> {
    if let Some(a) = app.asset_resolver().get(path.to_string()) {
        return Some((a.bytes().to_vec(), a.mime_type().to_string()));
    }
    if cfg!(debug_assertions) {
        for base in ["../dist", "dist", "../../dist"] {
            let p = std::path::Path::new(base).join(path.trim_start_matches('/'));
            if let Ok(bytes) = std::fs::read(&p) {
                return Some((bytes, mime_for(path)));
            }
        }
    }
    None
}

fn with_headers(bytes: Vec<u8>, mime: &str, cache: &'static str) -> Response {
    let mut res = Response::new(axum::body::Body::from(bytes));
    res.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime).unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    res
}

async fn index(State(app): State<AppHandle>) -> Response {
    match asset_bytes(&app, "/remote.html") {
        Some((bytes, mime)) => with_headers(bytes, &mime, "no-store"),
        None => (
            StatusCode::NOT_FOUND,
            "Mobilná stránka ešte nie je zbuildovaná (npm run build).",
        )
            .into_response(),
    }
}

async fn asset(State(app): State<AppHandle>, AxumPath(path): AxumPath<String>) -> Response {
    let full = format!("/assets/{path}");
    match asset_bytes(&app, &full) {
        Some((bytes, mime)) => with_headers(bytes, &mime, "public, max-age=31536000, immutable"),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn service_worker(State(app): State<AppHandle>) -> Response {
    match asset_bytes(&app, "/sw.js") {
        Some((bytes, mime)) => with_headers(bytes, &mime, "no-store"),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn manifest(State(app): State<AppHandle>) -> Response {
    let state = app.state::<AppState>();
    let name = format!("CC {}", state.profile.name);
    let body = json!({
        "name": name,
        "short_name": name,
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "background_color": "#101014",
        "theme_color": state.profile.color,
        "icons": [
            { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
            { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable" }
        ]
    });
    with_headers(body.to_string().into_bytes(), "application/manifest+json", "no-store")
}

fn icon_response(app: &AppHandle, size: u32) -> Response {
    let state = app.state::<AppState>();
    let color = crate::profile::parse_hex_color(&state.profile.color).unwrap_or((235, 0, 47));
    match icon_png(size, color) {
        Ok(bytes) => with_headers(bytes, "image/png", "public, max-age=86400"),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
    }
}

async fn icon_192(State(app): State<AppHandle>) -> Response {
    icon_response(&app, 192)
}

async fn icon_512(State(app): State<AppHandle>) -> Response {
    icon_response(&app, 512)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn icon_png(size: u32, color: (u8, u8, u8)) -> Result<Vec<u8>, String> {
    const BASE: &[u8] = include_bytes!("../../icons/base-1024.png");
    let base = image::load_from_memory(BASE)
        .map_err(|e| format!("Ikona sa nedá načítať: {e}"))?
        .to_rgba8();
    let badge = crate::clone::badge_icon(&base, color);
    let scaled = image::imageops::resize(&badge, size, size, image::imageops::FilterType::Lanczos3);
    let mut out = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(scaled)
        .write_to(&mut out, image::ImageFormat::Png)
        .map_err(|e| format!("Ikona sa nedá vyrobiť: {e}"))?;
    Ok(out.into_inner())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn icon_png(_size: u32, _color: (u8, u8, u8)) -> Result<Vec<u8>, String> {
    Err("Ikona Remote nie je na tejto platforme.".into())
}

// --- API ---

async fn pair_create(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    match pair::create_request(&app, &headers).await {
        Ok(json) => json.into_response(),
        Err(res) => res,
    }
}

async fn pair_poll(State(app): State<AppHandle>, AxumPath(id): AxumPath<String>) -> Response {
    pair::poll(&app, &id)
}

fn api_error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

async fn me(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    let device = match pair::device_from_headers(&app, &headers).await {
        Ok(d) => d,
        Err(res) => return res,
    };
    let state = app.state::<AppState>();
    let mode = crate::secure::current_mode(&state).map(|m| m.as_str().to_string()).unwrap_or_else(|_| "main".into());
    Json(json!({
        "profile": {
            "id": state.profile.id,
            "name": state.profile.name,
            "color": state.profile.color,
            "accountMode": mode,
        },
        "device": { "id": device.id, "name": device.name },
        "login": auth::login(&headers).unwrap_or_default(),
    }))
    .into_response()
}

fn tab_color(tab: &Value, groups: &[Value]) -> Option<String> {
    if let Some(c) = tab.get("color").and_then(|v| v.as_str()) {
        return Some(c.to_string());
    }
    let gid = tab.get("groupId").and_then(|v| v.as_str())?;
    groups
        .iter()
        .find(|g| g.get("id").and_then(|v| v.as_str()) == Some(gid))
        .and_then(|g| g.get("color").and_then(|v| v.as_str()))
        .map(str::to_string)
}

/// Má sa tab zobraziť na telefóne? Browser a login nie; chatový tab áno — telefón ho
/// otvorí ako chat (PTY nemá, ide cez `/api/chats/{id}`).
fn is_remote_tab(tab: &Value) -> bool {
    let kind = tab.get("kind").and_then(Value::as_str).unwrap_or("claude");
    kind != "browser" && kind != "login"
}

/// Zoznam tabov pre telefón (browser a login sa neposielajú; chat má `view: "chat"` + `chatId`).
fn tabs_payload(app: &AppState) -> Value {
    let state = load_state_file(&app.state_path());
    let groups = state.get("groups").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let folder_themes = state.get("folderThemes").cloned().unwrap_or(json!({}));
    let default_theme = state
        .pointer("/settings/terminalThemeId")
        .and_then(|v| v.as_str())
        .unwrap_or("wh-dark")
        .to_string();
    let empty = Vec::new();
    let tabs = state.get("tabs").and_then(|v| v.as_array()).unwrap_or(&empty);
    let list: Vec<Value> = tabs
        .iter()
        .filter_map(|t| {
            if !is_remote_tab(t) {
                return None;
            }
            let kind = t.get("kind").and_then(|v| v.as_str()).unwrap_or("claude");
            let id = t.get("id").and_then(|v| v.as_str())?;
            let folder = t.get("folder").and_then(|v| v.as_str()).unwrap_or("");
            let view = t.get("view").and_then(|v| v.as_str()).unwrap_or("terminal");
            let chat = if view == "chat" { crate::chat::chat_info_for_tab(app, id) } else { None };
            let shared = crate::pty::shared_for_tab(app, id);
            let (running, activity, title, last) = match (&shared, &chat) {
                (Some(s), _) => (true, s.activity(), s.title(), Some(s.last_output_ms())),
                // chat nemá PTY — beží vtedy, keď má appka jeho proces
                (None, Some(_)) => (true, "idle", String::new(), None),
                (None, None) => (false, "stopped", String::new(), None),
            };
            let theme = t
                .get("themeId")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .or_else(|| {
                    folder_themes
                        .get(folder)
                        .and_then(|v| v.as_str())
                        .map(str::to_string)
                })
                .unwrap_or_else(|| default_theme.clone());
            Some(json!({
                "id": id,
                "kind": kind,
                "view": view,
                "chatId": chat.map(|c| c.chat_id),
                "label": t.get("label").and_then(|v| v.as_str()).unwrap_or("Claude"),
                "color": tab_color(t, &groups),
                "folder": folder,
                "groupId": t.get("groupId").cloned().unwrap_or(Value::Null),
                "pinned": t.get("pinned").and_then(|v| v.as_bool()).unwrap_or(false),
                "running": running,
                "activity": activity,
                "title": title,
                "lastOutputAt": last,
                "themeId": theme,
            }))
        })
        .collect();
    json!({
        "tabs": list,
        "groups": groups.iter().map(|g| json!({
            "id": g.get("id").cloned().unwrap_or(Value::Null),
            "name": g.get("name").cloned().unwrap_or(Value::Null),
            "color": g.get("color").cloned().unwrap_or(Value::Null),
            "collapsed": g.get("collapsed").cloned().unwrap_or(Value::Null),
        })).collect::<Vec<_>>(),
        "activeTabId": state.get("activeTabId").cloned().unwrap_or(Value::Null),
        "customThemes": state.get("terminalThemes").cloned().unwrap_or(json!([])),
        "defaultThemeId": default_theme,
    })
}

async fn tabs(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    if let Err(res) = pair::device_from_headers(&app, &headers).await {
        return res;
    }
    let state = app.state::<AppState>();
    Json(tabs_payload(&state)).into_response()
}

fn github_login(app: &AppState) -> Option<String> {
    let st = load_state_file(&app.state_path());
    st.pointer("/settings/github/login")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn github_login_or_response(app: &AppState) -> Result<String, Response> {
    github_login(app).ok_or_else(|| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Zadaj GitHub login v Nastaveniach." })),
        )
            .into_response()
    })
}

async fn github_overview(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    if let Err(res) = pair::device_from_headers(&app, &headers).await {
        return res;
    }
    let (login, colors) = {
        let state = app.state::<AppState>();
        let login = match github_login_or_response(&state) {
            Ok(login) => login,
            Err(res) => return res,
        };
        let st = load_state_file(&state.state_path());
        let colors = st.pointer("/settings/github/repoColors").cloned().unwrap_or(json!({}));
        (login, colors)
    };
    match tokio::task::spawn_blocking(move || github::overview(&login)).await {
        Ok(Ok(mut v)) => {
            v["repoColors"] = colors;
            Json(v).into_response()
        }
        Ok(Err(e)) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn github_repo(State(app): State<AppHandle>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if let Err(res) = pair::device_from_headers(&app, &headers).await {
        return res;
    }
    let Some(repo) = q.get("repo").cloned() else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Chýba repozitár." }))).into_response();
    };
    let page = q.get("page").and_then(|p| p.parse().ok()).unwrap_or(1);
    let login = match github_login_or_response(&app.state::<AppState>()) {
        Ok(login) => login,
        Err(res) => return res,
    };
    match tokio::task::spawn_blocking(move || github::repo_commits(&login, &repo, page)).await {
        Ok(Ok(v)) => Json(v).into_response(),
        Ok(Err(e)) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn github_search(State(app): State<AppHandle>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if let Err(res) = pair::device_from_headers(&app, &headers).await {
        return res;
    }
    let query = q.get("q").cloned().unwrap_or_default();
    let login = match github_login_or_response(&app.state::<AppState>()) {
        Ok(login) => login,
        Err(res) => return res,
    };
    match tokio::task::spawn_blocking(move || github::search(&login, &query)).await {
        Ok(Ok(v)) => Json(v).into_response(),
        Ok(Err(e)) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn templates(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    if let Err(res) = pair::device_from_headers(&app, &headers).await {
        return res;
    }
    let state = app.state::<AppState>();
    let st = load_state_file(&state.state_path());
    Json(json!({ "templates": st.get("templates").cloned().unwrap_or(json!([])) })).into_response()
}

async fn folders(State(app): State<AppHandle>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if let Err(res) = pair::device_from_headers(&app, &headers).await {
        return res;
    }
    let state = app.state::<AppState>();
    let st = load_state_file(&state.state_path());
    let base = crate::profile::expand_tilde(&base_dir_setting(&st));
    let needle = q.get("q").map(|s| s.to_lowercase()).unwrap_or_default();
    let mut names: Vec<String> = std::fs::read_dir(&base)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                .filter_map(|e| e.file_name().to_str().map(str::to_string))
                .filter(|n| !n.starts_with('.'))
                .filter(|n| needle.is_empty() || n.to_lowercase().contains(&needle))
                .collect()
        })
        .unwrap_or_default();
    names.sort_by_key(|n| n.to_lowercase());
    Json(json!({ "folders": names })).into_response()
}

/// Príloha z telefónu uloží sa do `<data>/paste/` (rovnaké miesto ako obrázky zo schránky
/// na desktope); do session ide cesta k súboru, Claude si ju prečíta nástrojom Read.
const UPLOAD_MAX_BYTES: usize = 20 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadBody {
    mime: String,
    /// obsah ako base64 (prehliadač posiela aj `data:image/…;base64,` prefix)
    data: String,
    /// pôvodný názov — do cesty sa nepoužíva
    #[allow(dead_code)]
    name: Option<String>,
}

/// Prípona pre uložený súbor: bezpečné písmená z pôvodného názvu (max 8), inak podľa
/// MIME, inak `bin`. Súbor sa ukladá vždy pod vlastným náhodným názvom — pôvodný sa nikdy
/// do cesty nedostane, z neho berieme len príponu.
fn upload_ext(mime: &str, name: Option<&str>) -> String {
    if let Some(name) = name {
        if let Some((_, ext)) = name.rsplit_once('.') {
            if !ext.is_empty() && ext.len() <= 8 && ext.chars().all(|c| c.is_ascii_alphanumeric()) {
                return ext.to_ascii_lowercase();
            }
        }
    }
    match mime.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/heic" | "image/heif" => "heic",
        "application/pdf" => "pdf",
        "text/plain" => "txt",
        "application/zip" => "zip",
        _ => "bin",
    }
    .to_string()
}

/// base64 (s `data:…;base64,` prefixom alebo bez) → bajty.
fn decode_upload(data: &str) -> Option<Vec<u8>> {
    use base64::Engine as _;
    let raw = data.split_once(',').map(|(_, rest)| rest).unwrap_or(data);
    base64::engine::general_purpose::STANDARD.decode(raw.trim()).ok()
}

async fn upload(State(app): State<AppHandle>, headers: HeaderMap, Json(body): Json<UploadBody>) -> Response {
    if let Err(res) = pair::device_from_headers(&app, &headers).await {
        return res;
    }
    let ext = upload_ext(&body.mime, body.name.as_deref());
    let Some(bytes) = decode_upload(&body.data) else {
        return api_error(StatusCode::BAD_REQUEST, "Súbor sa nepodarilo prečítať.");
    };
    if bytes.is_empty() || bytes.len() > UPLOAD_MAX_BYTES {
        return api_error(StatusCode::PAYLOAD_TOO_LARGE, "Súbor je príliš veľký (max 20 MB).");
    }
    let state = app.state::<AppState>();
    let dir = state.data_dir.join("paste");
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("Nepodarilo sa vytvoriť priečinok: {e}"));
    }
    let name = format!(
        "paste-{}-{}.{}",
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0),
        &uuid::Uuid::new_v4().simple().to_string()[..6],
        ext
    );
    let path = dir.join(name);
    if let Err(e) = std::fs::write(&path, &bytes) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("Súbor sa nepodarilo uložiť: {e}"));
    }
    remote::log(&state, &format!("príloha z telefónu uložená ako {}", path.display()));
    Json(json!({ "path": path.to_string_lossy() })).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewTabBody {
    kind: String,
    folder: Option<String>,
    label: Option<String>,
}

async fn wait_running(app: &AppHandle, tab_id: &str, secs: u64) -> bool {
    for _ in 0..(secs * 10) {
        {
            let state = app.state::<AppState>();
            if crate::pty::tab_running(&state, tab_id) {
                return true;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    false
}

async fn wait_chat(app: &AppHandle, tab_id: &str, secs: u64) -> bool {
    for _ in 0..(secs * 10) {
        {
            let state = app.state::<AppState>();
            if crate::chat::chat_info_for_tab(&state, tab_id).is_some() {
                return true;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    false
}

fn tab_view(app: &AppState, tab_id: &str) -> String {
    let st = load_state_file(&app.state_path());
    st.get("tabs")
        .and_then(|v| v.as_array())
        .and_then(|tabs| {
            tabs.iter()
                .find(|t| t.get("id").and_then(Value::as_str) == Some(tab_id))
        })
        .and_then(|t| t.get("view").and_then(Value::as_str))
        .unwrap_or("terminal")
        .to_string()
}

fn tab_exists(app: &AppState, tab_id: &str) -> bool {
    let st = load_state_file(&app.state_path());
    st.get("tabs")
        .and_then(|v| v.as_array())
        .map(|tabs| tabs.iter().any(|t| t.get("id").and_then(|v| v.as_str()) == Some(tab_id)))
        .unwrap_or(false)
}

async fn tab_create(
    State(app): State<AppHandle>,
    headers: HeaderMap,
    Json(body): Json<NewTabBody>,
) -> Response {
    let device = match pair::device_from_headers(&app, &headers).await {
        Ok(d) => d,
        Err(res) => return res,
    };
    if body.kind != "claude" && body.kind != "shell" {
        return api_error(StatusCode::BAD_REQUEST, "Neznámy druh tabu.");
    }
    let folder = body.folder.unwrap_or_default();
    {
        let state = app.state::<AppState>();
        let st = load_state_file(&state.state_path());
        if let Err(e) = crate::pty::resolve_cwd(&base_dir_setting(&st), &folder) {
            return api_error(StatusCode::BAD_REQUEST, &e);
        }
    }
    let tab_id = format!("tab-{}", uuid::Uuid::new_v4().simple());
    let label = body
        .label
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .unwrap_or_else(|| if body.kind == "shell" { "Terminál".into() } else { "Claude".into() });
    let _ = app.emit(
        "remote-new-tab",
        json!({
            "tabId": tab_id.clone(),
            "kind": body.kind.clone(),
            "folder": folder.clone(),
            "label": label.clone(),
        }),
    );
    {
        let state = app.state::<AppState>();
        remote::log(&state, &format!("telefón {} založil tab {tab_id}", device.name));
    }
    let running = wait_running(&app, &tab_id, 15).await;
    Json(json!({
        "tabId": tab_id,
        "running": running,
        "kind": body.kind,
        "folder": folder,
        "label": label,
    }))
    .into_response()
}

async fn tab_start(State(app): State<AppHandle>, AxumPath(id): AxumPath<String>, headers: HeaderMap) -> Response {
    let device = match pair::device_from_headers(&app, &headers).await {
        Ok(d) => d,
        Err(res) => return res,
    };
    let view = {
        let state = app.state::<AppState>();
        if !tab_exists(&state, &id) {
            return api_error(StatusCode::NOT_FOUND, "Tab neexistuje.");
        }
        tab_view(&state, &id)
    };
    let _ = app.emit("remote-open-tab", json!({ "tabId": id }));
    {
        let state = app.state::<AppState>();
        remote::log(&state, &format!("telefón {} spúšťa tab {id}", device.name));
    }
    // chat nemá PTY — čaká sa na jeho proces, inak by telefón otvoril mŕtvu obrazovku
    let running = if view == "chat" {
        wait_chat(&app, &id, 15).await
    } else {
        wait_running(&app, &id, 15).await
    };
    if !running {
        return api_error(StatusCode::GATEWAY_TIMEOUT, "Session sa nespustila (Mac neodpovedal).");
    }
    Json(json!({ "tabId": id, "running": true })).into_response()
}

// --- WebSockety ---

async fn events(State(app): State<AppHandle>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let device = match pair::device_from_headers(&app, &headers).await {
        Ok(d) => d,
        Err(res) => return res,
    };
    {
        let state = app.state::<AppState>();
        if !auth::origin_ok(&state, &headers) {
            return auth::forbidden();
        }
    }
    ws.on_upgrade(move |socket| events_loop(app, device.id, socket))
}

async fn events_loop(app: AppHandle, device_id: String, socket: WebSocket) {
    let (mut tx, mut rx) = socket.split();
    let remote = app.state::<AppState>().remote.clone();
    let mut hub = remote.hub.subscribe();
    let mut rev = remote.revoke.subscribe();
    let _ = tx
        .send(Message::Text(json!({ "type": "connected" }).to_string().into()))
        .await;
    loop {
        tokio::select! {
            event = hub.recv() => match event {
                Ok(text) => {
                    if tx.send(Message::Text(text.into())).await.is_err() {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            },
            revoked = rev.recv() => {
                if let Ok(id) = revoked {
                    if id == device_id {
                        let _ = tx.send(Message::Text(json!({ "type": "device-revoked" }).to_string().into())).await;
                        let _ = tx.send(Message::Close(None)).await;
                        break;
                    }
                }
            }
            msg = rx.next() => match msg {
                Some(Ok(Message::Ping(p))) => {
                    let _ = tx.send(Message::Pong(p)).await;
                }
                Some(Ok(Message::Close(_))) | None => break,
                Some(Err(_)) => break,
                _ => {}
            },
        }
    }
}

async fn term(
    State(app): State<AppHandle>,
    AxumPath(tab_id): AxumPath<String>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let device = match pair::device_from_headers(&app, &headers).await {
        Ok(d) => d,
        Err(res) => return res,
    };
    let shared = {
        let state = app.state::<AppState>();
        if !auth::origin_ok(&state, &headers) {
            return auth::forbidden();
        }
        crate::pty::shared_for_tab(&state, &tab_id)
    };
    let Some(shared) = shared else {
        // tab existuje, ale session nebeží → terminál sa otvorí a hneď ukáže „Session skončila“
        let exists = {
            let state = app.state::<AppState>();
            tab_exists(&state, &tab_id)
        };
        if !exists {
            return api_error(StatusCode::NOT_FOUND, "Tab neexistuje.");
        }
        return ws.on_upgrade(move |mut socket| async move {
            let _ = socket
                .send(Message::Text(json!({ "type": "exit", "code": null }).to_string().into()))
                .await;
            let _ = socket.send(Message::Close(None)).await;
        });
    };
    ws.on_upgrade(move |socket| term_loop(app, tab_id, device.id, shared, socket))
}

/// História chatu v tabu (posledných 400 správ z prepisu) — telefón ju načíta pri otvorení.
async fn chat_history(State(app): State<AppHandle>, AxumPath(tab_id): AxumPath<String>, headers: HeaderMap) -> Response {
    if let Err(res) = pair::device_from_headers(&app, &headers).await {
        return res;
    }
    let app2 = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<AppState>();
        let sid = crate::chat::chat_info_for_tab(&state, &tab_id).map(|c| c.session_id).or_else(|| {
            let st = load_state_file(&state.state_path());
            st.get("tabs").and_then(|v| v.as_array()).and_then(|tabs| {
                tabs.iter()
                    .find(|t| t.get("id").and_then(Value::as_str) == Some(tab_id.as_str()))
                    .and_then(|t| t.get("sessionId"))
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
        });
        match sid {
            Some(sid) => crate::chat::session_history(&state, &sid),
            None => Ok(vec![]),
        }
    })
    .await;
    match res {
        Ok(Ok(events)) => Json(json!({ "events": events })).into_response(),
        Ok(Err(e)) => api_error(StatusCode::INTERNAL_SERVER_ERROR, &e),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

/// Živý chat: server posiela rovnaké stream-json udalosti ako desktop, telefón posiela
/// `{ type: "user", text }` alebo `{ type: "interrupt" }`.
async fn chat_stream(
    State(app): State<AppHandle>,
    AxumPath(chat_id): AxumPath<String>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let device = match pair::device_from_headers(&app, &headers).await {
        Ok(d) => d,
        Err(res) => return res,
    };
    let info = {
        let state = app.state::<AppState>();
        if !auth::origin_ok(&state, &headers) {
            return auth::forbidden();
        }
        crate::chat::chat_info(&state, &chat_id)
    };
    let Some(info) = info else {
        return api_error(StatusCode::NOT_FOUND, "Chat nebeží.");
    };
    ws.on_upgrade(move |socket| chat_loop(app, device.id, info, socket))
}

/// Správa z telefónu do chatu; vráti chybu, keď sa nedá zapísať.
fn chat_input(app: &AppHandle, chat_id: &str, text: &str) -> Option<String> {
    let v: Value = serde_json::from_str(text).ok()?;
    let state = app.state::<AppState>();
    match v.get("type")?.as_str()? {
        "user" => {
            let user = v.get("text").and_then(|t| t.as_str()).unwrap_or("");
            if user.trim().is_empty() {
                return Some("Prázdna správa.".into());
            }
            let msg = json!({
                "type": "user",
                "message": { "role": "user", "content": [{ "type": "text", "text": user }] }
            });
            crate::chat::write_line(&state, chat_id, &msg).err()
        }
        "interrupt" => {
            let msg = json!({
                "type": "control_request",
                "request_id": format!("int-{}", uuid::Uuid::new_v4()),
                "request": { "subtype": "interrupt" }
            });
            crate::chat::write_line(&state, chat_id, &msg).err()
        }
        _ => None,
    }
}

async fn chat_loop(app: AppHandle, device_id: String, info: crate::chat::ChatInfo, socket: WebSocket) {
    let (mut tx, mut rx) = socket.split();
    let mut events = info.events.subscribe();
    let mut rev = app.state::<AppState>().remote.revoke.subscribe();
    {
        let state = app.state::<AppState>();
        remote::log(&state, &format!("telefón sa pripojil k chatu {}", info.chat_id));
    }
    loop {
        tokio::select! {
            msg = rx.next() => match msg {
                Some(Ok(Message::Text(text))) => {
                    if let Some(err) = chat_input(&app, &info.chat_id, text.as_str()) {
                        let _ = tx.send(Message::Text(json!({ "type": "error", "text": err }).to_string().into())).await;
                    }
                }
                Some(Ok(Message::Ping(p))) => { let _ = tx.send(Message::Pong(p)).await; }
                Some(Ok(Message::Close(_))) | None => break,
                Some(Err(_)) => break,
                _ => {}
            },
            ev = events.recv() => match ev {
                Ok(value) => {
                    if tx.send(Message::Text(value.to_string().into())).await.is_err() {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                // všetky sendery zmizli = chat skončil
                Err(_) => break,
            },
            revoked = rev.recv() => {
                if let Ok(id) = revoked {
                    if id == device_id {
                        let _ = tx.send(Message::Text(json!({ "type": "device-revoked" }).to_string().into())).await;
                        let _ = tx.send(Message::Close(None)).await;
                        break;
                    }
                }
            },
        }
    }
}

fn size_frame(cols: u16, rows: u16, owner: &str) -> Message {
    Message::Text(
        json!({ "type": "size", "cols": cols, "rows": rows, "owner": owner })
            .to_string()
            .into(),
    )
}

/// Spracuje správu z telefónu; `Some(size)` znamená poslať klientovi novú veľkosť.
fn client_message(app: &AppHandle, shared: &Arc<PtyShared>, tab_id: &str, text: &str) -> Option<Message> {
    let v: Value = serde_json::from_str(text).ok()?;
    let state = app.state::<AppState>();
    match v.get("type")?.as_str()? {
        "input" => {
            let data = v.get("data").and_then(|d| d.as_str()).unwrap_or("");
            let _ = crate::pty::write_pty(&state, &shared.pty_id, data);
            None
        }
        "resize" => {
            let cols = v.get("cols").and_then(|c| c.as_u64()).unwrap_or(0) as u16;
            let rows = v.get("rows").and_then(|c| c.as_u64()).unwrap_or(0) as u16;
            if cols == 0 || rows == 0 || shared.owner() != "remote" {
                return None;
            }
            let _ = crate::pty::resize_pty(&state, &shared.pty_id, cols, rows);
            Some(size_frame(cols, rows, "remote"))
        }
        "takeSize" => {
            shared.set_owner("remote");
            let (cols, rows) = shared.size();
            let _ = app.emit(
                "remote-size",
                json!({ "tabId": tab_id, "owner": "remote", "cols": cols, "rows": rows }),
            );
            Some(size_frame(cols, rows, "remote"))
        }
        "releaseSize" => {
            shared.set_owner("desktop");
            let (cols, rows) = shared.size();
            let _ = app.emit(
                "remote-size",
                json!({ "tabId": tab_id, "owner": "desktop", "cols": cols, "rows": rows }),
            );
            Some(size_frame(cols, rows, "desktop"))
        }
        _ => None,
    }
}

async fn term_loop(app: AppHandle, tab_id: String, device_id: String, shared: Arc<PtyShared>, socket: WebSocket) {
    let (mut tx, mut rx) = socket.split();
    let remote = app.state::<AppState>().remote.clone();
    // odber živého výstupu + replay z buffera bez duplikátu (viď PtyShared::ring_and_subscribe)
    let (ring, mut out) = shared.ring_and_subscribe();
    let mut exit = shared.exit.subscribe();
    let mut rev = remote.revoke.subscribe();

    let count = {
        let mut inner = remote.inner.lock().unwrap();
        let c = inner.clients.entry(tab_id.clone()).or_insert(0);
        *c += 1;
        *c
    };
    let _ = app.emit("remote-clients", json!({ "tabId": tab_id, "count": count }));
    {
        let state = app.state::<AppState>();
        remote::log(&state, &format!("telefón sa pripojil k tabu {tab_id}"));
    }

    // veľkosť, potom replay posledných 256 KB, potom živý výstup
    let (cols, rows) = shared.size();
    let _ = tx.send(size_frame(cols, rows, &shared.owner())).await;
    if !ring.is_empty() {
        let _ = tx.send(Message::Binary(ring.into())).await;
    }

    loop {
        tokio::select! {
            msg = rx.next() => match msg {
                Some(Ok(Message::Text(text))) => {
                    if let Some(reply) = client_message(&app, &shared, &tab_id, text.as_str()) {
                        let _ = tx.send(reply).await;
                    }
                }
                Some(Ok(Message::Ping(p))) => {
                    let _ = tx.send(Message::Pong(p)).await;
                }
                Some(Ok(Message::Close(_))) | None => break,
                Some(Err(_)) => break,
                _ => {}
            },
            chunk = out.recv() => match chunk {
                Ok(bytes) => {
                    if tx.send(Message::Binary(bytes.into())).await.is_err() {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            },
            code = exit.recv() => {
                if let Ok(code) = code {
                    let _ = tx.send(Message::Text(json!({ "type": "exit", "code": code }).to_string().into())).await;
                }
                break;
            },
            revoked = rev.recv() => {
                if let Ok(id) = revoked {
                    if id == device_id {
                        let _ = tx.send(Message::Text(json!({ "type": "device-revoked" }).to_string().into())).await;
                        let _ = tx.send(Message::Close(None)).await;
                        break;
                    }
                }
            },
        }
    }

    let count = {
        let mut inner = remote.inner.lock().unwrap();
        let c = inner.clients.entry(tab_id.clone()).or_insert(0);
        *c = c.saturating_sub(1);
        let n = *c;
        if n == 0 {
            inner.clients.remove(&tab_id);
        }
        n
    };
    let _ = app.emit("remote-clients", json!({ "tabId": tab_id, "count": count }));
    // telefón držal veľkosť → vráť ju desktopu, ten sa prepočíta sám
    if shared.owner() == "remote" {
        shared.set_owner("desktop");
        let (cols, rows) = shared.size();
        let _ = app.emit(
            "remote-size",
            json!({ "tabId": tab_id, "owner": "desktop", "cols": cols, "rows": rows }),
        );
    }
    {
        let state = app.state::<AppState>();
        remote::log(&state, &format!("telefón sa odpojil od tabu {tab_id}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn na_telefon_idu_taby_okrem_browsera_a_loginu() {
        // PTY taby (claude, shell, spúšťač) telefón vidí
        assert!(is_remote_tab(&serde_json::json!({"id": "t1"})));
        assert!(is_remote_tab(&serde_json::json!({"id": "t6", "kind": "shell"})));
        assert!(is_remote_tab(&serde_json::json!({"id": "t7", "kind": "launcher"})));
        // chatový tab ide tiež — telefón ho otvorí ako chat (view: "chat")
        assert!(is_remote_tab(&serde_json::json!({"id": "t2", "view": "chat"})));
        assert!(!is_remote_tab(&serde_json::json!({"id": "t3", "kind": "browser"})));
        assert!(!is_remote_tab(&serde_json::json!({"id": "t4", "kind": "login"})));
    }

    #[test]
    fn upload_prijme_subory_a_dohodne_priponu() {
        // prípona z pôvodného názvu má prednosť, ale len bezpečné znaky
        assert_eq!(upload_ext("application/octet-stream", Some("dokument.PDF")), "pdf");
        assert_eq!(upload_ext("image/png", Some("foto.weird-ext")), "png");
        assert_eq!(upload_ext("image/png", Some("bez_pripony")), "png");
        assert_eq!(upload_ext("image/jpeg", None), "jpg");
        assert_eq!(upload_ext("application/vnd.openxmlformats", Some("tabuľka.xlsx")), "xlsx");
        // neznámy typ bez názvu = bin, nič sa neodmieta
        assert_eq!(upload_ext("application/x-unknown", None), "bin");
    }

    #[test]
    fn upload_base64_s_prefixom_aj_bez() {
        assert_eq!(decode_upload("aGVsbG8="), Some(b"hello".to_vec()));
        assert_eq!(decode_upload("data:image/png;base64,aGVsbG8="), Some(b"hello".to_vec()));
        assert_eq!(decode_upload("to nie je base64"), None);
    }
}
