//! Remote z mobilu (v5): stav servera, Tailscale, párovanie zariadení a most medzi
//! HTTP/WebSocket serverom (axum) a appkou. Kontrakt: docs/spec.md → „Remote z mobilu“.
//!
//! Server počúva len na 127.0.0.1:<port>; zvonku je dostupný výhradne cez `tailscale serve`,
//! ktorý pridá HTTPS a hlavičku s identitou prihláseného uzla tailnetu.

pub mod auth;
pub mod pair;
pub mod power;
pub mod server;
pub mod tailscale;

use std::collections::HashMap;
use std::io::Write;
use std::path::Path;
use std::process::Child;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;

use crate::state::{load_state_file, write_atomic, AppState};
use crate::pty::PtyShared;

/// Porty, z ktorých si profil vyberie prvý voľný (raz, pri prvom štarte).
pub const PORT_FIRST: u16 = 47801;
pub const PORT_LAST: u16 = 47899;
/// Ako dlho platí žiadosť o spárovanie.
pub const PAIR_TTL_SECS: u64 = 300;
const MAX_PENDING: usize = 3;
const RATE_MAX_FAILS: usize = 10;
const RATE_WINDOW_SECS: u64 = 60;
const RATE_BLOCK_SECS: u64 = 60;
const WHOIS_TTL_SECS: u64 = 60;
const STATUS_TTL_SECS: u64 = 30;

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

// --- nastavenia v state.json ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RemoteSettings {
    pub enabled: bool,
    /// Port servera; `None` = ešte nevybraný (vyberie sa pri prvom štarte).
    pub port: Option<u16>,
    pub launch_at_login: bool,
    pub prevent_sleep: bool,
    /// Povolené loginy tailnetu; prázdne = login tohto Macu.
    pub allowed_logins: Vec<String>,
    /// Externé Hosty pre proxy (napr. wanderhub.sollarmed.sk); prázdne = vypnuté.
    #[serde(default)]
    pub external_hosts: Vec<String>,
}

impl Default for RemoteSettings {
    fn default() -> Self {
        Self { enabled: true, port: None, launch_at_login: true, prevent_sleep: true, allowed_logins: Vec::new(), external_hosts: Vec::new() }
    }
}

impl RemoteSettings {
    pub fn from_state(state: &Value) -> Self {
        let raw = state.pointer("/settings/remote").cloned().unwrap_or(Value::Null);
        serde_json::from_value(raw).unwrap_or_default()
    }

    /// Zapíše sa do state.json tak, že ostatné polia stavu ostane nedotknuté.
    pub fn save(&self, path: &Path) -> Result<(), String> {
        let mut state = load_state_file(path);
        if !state.is_object() {
            state = json!({});
        }
        let root = state.as_object_mut().unwrap();
        let settings = root.entry("settings").or_insert_with(|| json!({}));
        if !settings.is_object() {
            *settings = json!({});
        }
        settings
            .as_object_mut()
            .unwrap()
            .insert("remote".into(), serde_json::to_value(self).map_err(|e| e.to_string())?);
        let bytes = serde_json::to_vec_pretty(&state).map_err(|e| e.to_string())?;
        write_atomic(path, &bytes, None)
    }

    pub fn allows(&self, login: &str, self_login: Option<&str>) -> bool {
        let login = login.trim().to_lowercase();
        if login.is_empty() {
            return false;
        }
        if self.allowed_logins.is_empty() {
            return self_login.map(|l| l.trim().to_lowercase() == login).unwrap_or(false);
        }
        self.allowed_logins.iter().any(|l| l.trim().to_lowercase() == login)
    }
}

/// Vyberie port (raz) a zapíše ho do state.json. Musí bežať ešte pred načítaním stavu frontendom.
pub fn ensure_port(data_dir: &Path) -> Result<u16, String> {
    let path = data_dir.join("state.json");
    let state = load_state_file(&path);
    let mut settings = RemoteSettings::from_state(&state);
    if let Some(p) = settings.port {
        if (PORT_FIRST..=PORT_LAST).contains(&p) {
            return Ok(p);
        }
    }
    for port in PORT_FIRST..=PORT_LAST {
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            settings.port = Some(port);
            settings.save(&path)?;
            return Ok(port);
        }
    }
    Err("Nenašiel sa voľný port pre Remote (47801–47899).".into())
}

// --- stav v pamäti ---

#[derive(Default)]
pub struct Rate {
    fails: Vec<Instant>,
    blocked_until: Option<Instant>,
}

impl Rate {
    fn blocked(&mut self, now: Instant) -> bool {
        if let Some(t) = self.blocked_until {
            if now < t {
                return true;
            }
            self.blocked_until = None;
        }
        false
    }

    fn fail(&mut self, now: Instant) {
        self.fails.retain(|t| now.duration_since(*t).as_secs() < RATE_WINDOW_SECS);
        self.fails.push(now);
        if self.fails.len() >= RATE_MAX_FAILS {
            self.fails.clear();
            self.blocked_until = Some(now + Duration::from_secs(RATE_BLOCK_SECS));
        }
    }
}

#[derive(Clone)]
pub enum PairState {
    Pending,
    /// Schválené; nesie surový token, ktorý telefón dostane v cookie (uloží sa len hash).
    Approved(String),
    Rejected,
}

#[derive(Clone)]
pub struct PairEntry {
    pub request_id: String,
    pub code: String,
    pub device_name: String,
    pub login: String,
    pub node_key: String,
    pub ip: String,
    pub created: Instant,
    pub state: PairState,
}

pub struct Inner {
    pub running: bool,
    pub port: u16,
    pub error: Option<String>,
    pub settings: RemoteSettings,
    pub shutdown: Option<tokio::sync::oneshot::Sender<()>>,
    pub pending: Vec<PairEntry>,
    pub rate: HashMap<String, Rate>,
    pub tailscale: Option<tailscale::TailscaleStatus>,
    ts_at: Option<Instant>,
    whois: HashMap<String, (Instant, Option<tailscale::Whois>)>,
    pub caffeinate: Option<Child>,
    autostart: bool,
    /// Serve nie je povolené v tailnete — appka ukáže odkaz do admin konzoly.
    pub serve_disabled: bool,
    pub serve_enable_url: Option<String>,
    /// Koľko telefónov je práve pripojených na terminál daného tabu.
    pub clients: HashMap<String, usize>,
}

impl Inner {
    pub fn pending_views(&self) -> Vec<Value> {
        let now = now_secs();
        self.pending
            .iter()
            .filter(|p| matches!(p.state, PairState::Pending))
            .filter(|p| p.created.elapsed().as_secs() < PAIR_TTL_SECS)
            .map(|p| {
                json!({
                    "requestId": p.request_id,
                    "deviceName": p.device_name,
                    "login": p.login,
                    "code": p.code,
                    "expiresAt": now + PAIR_TTL_SECS - p.created.elapsed().as_secs(),
                })
            })
            .collect()
    }

    pub fn cleanup_pairs(&mut self) {
        let ttl = Duration::from_secs(PAIR_TTL_SECS);
        self.pending.retain(|p| p.created.elapsed() < ttl);
    }
}

/// Stav žiadosti pri pollingu telefónu.
pub enum PairPoll {
    Pending,
    Approved(String),
    Rejected,
}

pub struct RemoteState {
    pub hub: tokio::sync::broadcast::Sender<String>,
    pub revoke: tokio::sync::broadcast::Sender<String>,
    pub inner: Mutex<Inner>,
}

impl Default for RemoteState {
    fn default() -> Self {
        let (hub, _) = tokio::sync::broadcast::channel(256);
        let (revoke, _) = tokio::sync::broadcast::channel(16);
        Self {
            hub,
            revoke,
            inner: Mutex::new(Inner {
                running: false,
                port: 0,
                error: None,
                settings: RemoteSettings::default(),
                shutdown: None,
                pending: Vec::new(),
                rate: HashMap::new(),
                tailscale: None,
                ts_at: None,
                whois: HashMap::new(),
                caffeinate: None,
                autostart: false,
                serve_disabled: false,
                serve_enable_url: None,
                clients: HashMap::new(),
            }),
        }
    }
}

impl RemoteState {
    /// Pošle JSON udalosť všetkým pripojeným telefónom (`/api/events`).
    pub fn push_event(&self, value: Value) {
        let _ = self.hub.send(value.to_string());
    }

    pub fn revoke_device(&self, device_id: &str) {
        let _ = self.revoke.send(device_id.to_string());
    }

    pub fn is_blocked(&self, ip: &str) -> bool {
        let mut inner = self.inner.lock().unwrap();
        inner.rate.entry(ip.to_string()).or_default().blocked(Instant::now())
    }

    pub fn register_failure(&self, ip: &str) {
        let mut inner = self.inner.lock().unwrap();
        inner.rate.entry(ip.to_string()).or_default().fail(Instant::now());
    }

    /// Tailscale stav z poslednej kontroly (bez volania CLI).
    pub fn tailscale_cached(&self) -> tailscale::TailscaleStatus {
        self.inner.lock().unwrap().tailscale.clone().unwrap_or_default()
    }

    /// Obnoví stav Tailscale (blokujúce volanie CLI — mimo hlavného vlákna).
    pub fn refresh_tailscale(&self) -> tailscale::TailscaleStatus {
        let port = self.inner.lock().unwrap().port;
        let status = tailscale::status(port);
        let mut inner = self.inner.lock().unwrap();
        inner.tailscale = Some(status.clone());
        inner.ts_at = Some(Instant::now());
        status
    }

    /// Meno uzla pre IP z `tailscale whois` (cache 60 s). Blokuje, volať mimo async handlera.
    pub fn whois_for(&self, ip: &str) -> Option<tailscale::Whois> {
        {
            let inner = self.inner.lock().unwrap();
            if let Some((at, w)) = inner.whois.get(ip) {
                if at.elapsed().as_secs() < WHOIS_TTL_SECS {
                    return w.clone();
                }
            }
        }
        let w = tailscale::whois(ip);
        self.inner.lock().unwrap().whois.insert(ip.to_string(), (Instant::now(), w.clone()));
        w
    }
}

// --- notifikácie pre server ---

pub fn is_busy_title(title: &str) -> bool {
    matches!(title.chars().next(), Some('◐' | '◑' | '◒' | '◓'))
}

pub fn notify_activity(handle: &AppHandle, shared: &PtyShared) {
    let app = handle.state::<AppState>();
    app.remote.push_event(json!({
        "type": "tab-activity",
        "tabId": shared.tab_id,
        "activity": shared.activity(),
        "title": shared.title(),
    }));
}

pub fn notify_exit(handle: &AppHandle, shared: &PtyShared, code: i64) {
    let app = handle.state::<AppState>();
    app.remote.push_event(json!({
        "type": "tab-exit",
        "tabId": shared.tab_id,
        "code": code,
    }));
}

/// Volá sa po každom uložení state.json — telefón si tak obnoví zoznam tabov.
pub fn tabs_changed(app: &AppState) {
    app.remote.push_event(json!({ "type": "tabs-changed" }));
}

pub fn log(app: &AppState, message: &str) {
    let path = app.data_dir.join("remote.log");
    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > 1_048_576 {
            let _ = std::fs::rename(&path, app.data_dir.join("remote.log.1"));
        }
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{} {message}", now_secs());
    }
}

// --- životný cyklus ---

fn set_autostart(app: &AppHandle, enabled: bool) {
    // vo vývoji (`npm run tauri dev`) sa do prihlasovacích položiek nič nepridáva —
    // inak by sa po prihlásení spúšťal vývojový binár, nie nainštalovaná appka
    if !app.state::<AppState>().bundled {
        return;
    }
    let manager = app.autolaunch();
    let res = if enabled { manager.enable() } else { manager.disable() };
    if let Err(e) = res {
        eprintln!("[remote] autostart sa nepodarilo nastaviť: {e}");
    }
}

/// Volá sa raz pri štarte appky (v `setup`, synchronicky kvôli portu pred načítaním stavu).
pub fn init(app: &AppHandle) {
    let state = app.state::<AppState>();
    let data_dir = state.data_dir.clone();
    let port = match ensure_port(&data_dir) {
        Ok(p) => p,
        Err(e) => {
            state.remote.inner.lock().unwrap().error = Some(e);
            0
        }
    };
    let settings = RemoteSettings::from_state(&load_state_file(&state.state_path()));
    {
        let mut inner = state.remote.inner.lock().unwrap();
        inner.port = port;
        inner.settings = settings.clone();
    }
    if settings.enabled && port != 0 {
        start_server(app);
    } else {
        // Remote je vypnutý → appka sa nemá sama spúšťať po prihlásení
        set_autostart(app, false);
        state.remote.inner.lock().unwrap().autostart = false;
    }
    // watcher: nastavenia sa menia aj uložením state.json, nie len príkazom
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            watch(&handle);
        }
    });
}

fn watch(app: &AppHandle) {
    let state = app.state::<AppState>();
    let settings = RemoteSettings::from_state(&load_state_file(&state.state_path()));
    let remote = state.remote.clone();
    let mut start = false;
    let mut stop = false;
    let mut autostart: Option<bool> = None;
    let mut sleep_child: Option<Option<Child>> = None;
    let refresh_ts;
    let prefill: Option<String>;

    {
        let mut inner = remote.inner.lock().unwrap();
        let was_enabled = inner.settings.enabled;
        inner.settings = settings.clone();
        if settings.enabled && !inner.running {
            // po chybe pri štarte (napr. port obsadený) skús znova až pri ďalšej zmene
            if inner.error.is_none() || was_enabled != settings.enabled {
                start = true;
            }
        }
        if !settings.enabled && inner.running {
            stop = true;
        }
        // autostart a caffeinate majú zmysel, len kým je Remote zapnutý
        let desired_autostart = settings.launch_at_login && settings.enabled;
        if desired_autostart != inner.autostart {
            autostart = Some(desired_autostart);
        }
        if settings.prevent_sleep && settings.enabled && inner.caffeinate.is_none() {
            sleep_child = Some(power::start());
        } else if (!settings.prevent_sleep || !settings.enabled) && inner.caffeinate.is_some() {
            sleep_child = Some(None);
        }
        refresh_ts = inner.ts_at.map(|t| t.elapsed().as_secs() > STATUS_TTL_SECS).unwrap_or(true);
        prefill = inner
            .tailscale
            .as_ref()
            .and_then(|t| t.login.clone())
            .filter(|_| settings.allowed_logins.is_empty());
    }

    if let Some(child) = sleep_child {
        let mut inner = remote.inner.lock().unwrap();
        power::stop(inner.caffeinate.take());
        inner.caffeinate = child;
    }
    if let Some(on) = autostart {
        set_autostart(app, on);
        remote.inner.lock().unwrap().autostart = on;
    }
    if start {
        start_server(app);
    }
    if stop {
        stop_server(app);
    }
    if refresh_ts {
        // CLI môže trvať sekundy — mimo hlavného vlákna a bez držania zámku
        let remote2 = remote.clone();
        let app2 = app.clone();
        tauri::async_runtime::spawn(async move {
            let ts = tauri::async_runtime::spawn_blocking(move || remote2.refresh_tailscale()).await.ok();
            if let Some(ts) = ts {
                // zámok nesmie prežiť await (guard nie je Send)
                let (enabled, running, port) = {
                    let app_state = app2.state::<AppState>();
                    let inner = app_state.remote.inner.lock().unwrap();
                    (inner.settings.enabled, inner.running, inner.port)
                };
                if enabled && running && ts.running && !ts.serve_active && port != 0 {
                    let result = tauri::async_runtime::spawn_blocking(move || tailscale::serve_on(port))
                        .await
                        .unwrap_or_else(|_| Err(tailscale::ServeError::Other("serve sa nepodarilo spustiť".into())));
                    let state_now = app2.state::<AppState>();
                    apply_serve(&state_now.remote, result);
                }
            }
        });
    }
    if let Some(login) = prefill {
        let mut s = settings;
        if s.allowed_logins.is_empty() {
            s.allowed_logins = vec![login];
            let _ = s.save(&state.state_path());
        }
    }
}

/// Podľa výsledku `serve_on` nastaví stav a zrozumiteľnú chybu pre Nastavenia.
/// Tajomstvo pre externý proxy: get / generate / clear (uložené v `.secure.json`).
#[tauri::command]
pub fn remote_proxy_secret(app: tauri::State<'_, AppState>, action: String) -> Result<Option<String>, String> {
    match action.as_str() {
        "get" => Ok(crate::secure::proxy_secret(&app)),
        "generate" => {
            let secret = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
            crate::secure::set_proxy_secret(&app, Some(secret.clone()))?;
            Ok(Some(secret))
        }
        "clear" => {
            crate::secure::set_proxy_secret(&app, None)?;
            Ok(None)
        }
        _ => Err("Neznáma akcia.".into()),
    }
}

fn apply_serve(remote: &RemoteState, result: Result<(), tailscale::ServeError>) {
    let mut inner = remote.inner.lock().unwrap();
    match result {
        Ok(()) => {
            inner.serve_disabled = false;
            inner.serve_enable_url = None;
            inner.error = None;
            if let Some(ts) = inner.tailscale.as_mut() {
                ts.serve_active = true;
            }
        }
        Err(tailscale::ServeError::Disabled(url)) => {
            inner.serve_disabled = true;
            inner.serve_enable_url = Some(url.clone());
            inner.error = Some(format!("Serve nie je povolené v tailnete. Zapni ho tu: {url}"));
        }
        Err(tailscale::ServeError::CertsOff(e)) => {
            inner.serve_disabled = false;
            if let Some(ts) = inner.tailscale.as_mut() {
                ts.https_certs_off = true;
            }
            inner.error = Some(format!("HTTPS certifikáty pre tailnet nie sú zapnuté: {e}"));
        }
        Err(tailscale::ServeError::Other(e)) => {
            inner.error = Some(format!("tailscale serve zlyhalo: {e}"));
        }
    }
}

pub fn start_server(app: &AppHandle) {
    let state = app.state::<AppState>();
    let remote = state.remote.clone();
    let settings = RemoteSettings::from_state(&load_state_file(&state.state_path()));
    let mut inner = remote.inner.lock().unwrap();
    if inner.running || !settings.enabled {
        return;
    }
    if inner.port == 0 {
        inner.error = Some("Remote nemá port.".into());
        return;
    }
    let port = inner.port;
    let (shutdown, wait) = tokio::sync::oneshot::channel::<()>();
    inner.running = true;
    inner.error = None;
    inner.settings = settings.clone();
    inner.shutdown = Some(shutdown);
    drop(inner);

    set_autostart(app, settings.launch_at_login);
    remote.inner.lock().unwrap().autostart = settings.launch_at_login;
    if settings.prevent_sleep {
        let child = power::start();
        remote.inner.lock().unwrap().caffeinate = child;
    }
    log(&state, &format!("server sa spúšťa na 127.0.0.1:{port}"));

    // Tailscale: zisti stav a zapni serve (idempotentné)
    let ts_remote = remote.clone();
    let ts_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let status = tauri::async_runtime::spawn_blocking(move || ts_remote.refresh_tailscale()).await.ok();
        if let Some(ts) = status {
            if ts.found && ts.running {
                // CLI môže pri nepovolenom Serve čakať — preto s limitom a mimo vlákna UI
                let port = port;
                let result = tauri::async_runtime::spawn_blocking(move || tailscale::serve_on(port))
                    .await
                    .unwrap_or_else(|_| Err(tailscale::ServeError::Other("serve sa nepodarilo spustiť".into())));
                let app_state = ts_app.state::<AppState>();
                apply_serve(&app_state.remote, result);
                if let Some(err) = app_state.remote.inner.lock().unwrap().error.clone() {
                    log(&app_state, &err);
                }
            }
        }
    });

    let serve_app = app.clone();
    let mut wait = wait;
    tauri::async_runtime::spawn(async move {
        // vypnutie Remote zruší čakanie na server; listener sa tým hneď zavrie
        let result = tokio::select! {
            res = server::serve(serve_app.clone(), port) => res,
            _ = &mut wait => Ok(()),
        };
        let app_state = serve_app.state::<AppState>();
        let remote = app_state.remote.clone();
        let mut inner = remote.inner.lock().unwrap();
        inner.running = false;
        inner.shutdown = None;
        if let Err(e) = result {
            inner.error = Some(e.clone());
            drop(inner);
            log(&app_state, &format!("server skončil s chybou: {e}"));
        }
    });
}

pub fn stop_server(app: &AppHandle) {
    let state = app.state::<AppState>();
    let remote = state.remote.clone();
    let mut inner = remote.inner.lock().unwrap();
    let port = inner.port;
    if let Some(tx) = inner.shutdown.take() {
        let _ = tx.send(());
    }
    inner.running = false;
    power::stop(inner.caffeinate.take());
    drop(inner);
    set_autostart(app, false);
    remote.inner.lock().unwrap().autostart = false;
    if port != 0 {
        // CLI môže trvať sekundy
        let port = port;
        tauri::async_runtime::spawn_blocking(move || tailscale::serve_off(port));
    }
    log(&state, "server sa zastavil");
}

// --- Tauri príkazy ---

fn url_for(ts: &tailscale::TailscaleStatus, port: u16) -> Option<String> {
    ts.dns_name.as_ref().map(|d| format!("https://{d}:{port}/"))
}

pub fn status_value(app: &AppState) -> Value {
    let inner = app.remote.inner.lock().unwrap();
    let ts = inner.tailscale.clone().unwrap_or_default();
    let devices: Vec<Value> = crate::secure::remote_devices(app)
        .into_iter()
        .map(|d| {
            json!({
                "id": d.id,
                "name": d.name,
                "login": d.login,
                "createdAt": d.created_at,
                "lastSeenAt": d.last_seen_at,
            })
        })
        .collect();
    json!({
        "enabled": inner.settings.enabled,
        "running": inner.running,
        "port": inner.port,
        "url": url_for(&ts, inner.port),
        "error": inner.error,
        "tailscale": {
            "found": ts.found,
            "running": ts.running,
            "login": ts.login,
            "dnsName": ts.dns_name,
            "serveActive": ts.serve_active,
            "httpsCertsOff": ts.https_certs_off,
            "serveDisabled": inner.serve_disabled,
            "serveEnableUrl": inner.serve_enable_url,
        },
        "devices": devices,
        "pending": inner.pending_views(),
    })
}

#[tauri::command]
pub fn remote_status(handle: AppHandle) -> Result<Value, String> {
    let app = handle.state::<AppState>();
    Ok(status_value(&app))
}

#[tauri::command]
pub async fn remote_refresh_tailscale(handle: AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app = handle.state::<AppState>();
        let ts = app.remote.refresh_tailscale();
        let (enabled, running, port) = {
            let inner = app.remote.inner.lock().unwrap();
            (inner.settings.enabled, inner.running, inner.port)
        };
        // tlačidlo „Skontrolovať“ má aj opraviť chýbajúce serve pravidlo
        if ts.found && ts.running && enabled && running && !ts.serve_active && port != 0 {
            apply_serve(&app.remote, tailscale::serve_on(port));
        }
        status_value(&app)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remote_set_enabled(handle: AppHandle, enabled: bool) -> Result<(), String> {
    let app = handle.state::<AppState>();
    let path = app.state_path();
    let mut settings = RemoteSettings::from_state(&load_state_file(&path));
    settings.enabled = enabled;
    settings.save(&path)?;
    app.remote.inner.lock().unwrap().settings = settings;
    if enabled {
        start_server(&handle);
    } else {
        stop_server(&handle);
    }
    Ok(())
}

#[tauri::command]
pub fn remote_pair_approve(handle: AppHandle, request_id: String) -> Result<(), String> {
    let app = handle.state::<AppState>();
    crate::secure::require_unlocked(&app)?;
    pair::approve(&handle, &request_id)?;
    log(&app, &format!("zariadenie povolené (žiadosť {request_id})"));
    Ok(())
}

#[tauri::command]
pub fn remote_pair_reject(handle: AppHandle, request_id: String) -> Result<(), String> {
    let app = handle.state::<AppState>();
    pair::reject(&handle, &request_id)?;
    log(&app, &format!("párovanie zamietnuté (žiadosť {request_id})"));
    Ok(())
}

#[tauri::command]
pub fn remote_device_revoke(handle: AppHandle, device_id: String) -> Result<(), String> {
    let app = handle.state::<AppState>();
    let removed = crate::secure::remove_remote_device(&app, &device_id)?;
    if removed {
        app.remote.revoke_device(&device_id);
        log(&app, &format!("zariadenie odobraté ({device_id})"));
    }
    Ok(())
}

/// Desktop hlási, že tab na žiadosť telefónu beží (server inak čaká na PTY v registri).
#[tauri::command]
pub fn remote_tab_ready(handle: AppHandle, tab_id: String, pty_id: String) -> Result<(), String> {
    let app = handle.state::<AppState>();
    log(&app, &format!("tab {tab_id} pripravený (pty {pty_id})"));
    Ok(())
}

/// Desktop si berie veľkosť terminálu späť (klik do tabu, fokus).
#[tauri::command]
pub fn remote_size_owner(handle: AppHandle, tab_id: String, owner: String) -> Result<(), String> {
    let app = handle.state::<AppState>();
    if let Some(shared) = crate::pty::shared_for_tab(&app, &tab_id) {
        shared.set_owner(&owner);
    }
    Ok(())
}

/// Udalosť pre desktop pri spárovaní (aj keď je okno skryté, Rust ho vytiahne do popredia).
pub fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn emit_pair_request(app: &AppHandle, request: &PairEntry) {
    focus_main(app);
    let _ = app.emit(
        "remote-pair-request",
        json!({
            "requestId": request.request_id,
            "deviceName": request.device_name,
            "login": request.login,
            "code": request.code,
        }),
    );
}

/// Zverejnené pre server: zoznam povolených loginov a vlastný login.
pub fn allowed(app: &AppState) -> (RemoteSettings, Option<String>) {
    let inner = app.remote.inner.lock().unwrap();
    let login = inner.tailscale.as_ref().and_then(|t| t.login.clone());
    (inner.settings.clone(), login)
}

pub fn extra_pending(app: &AppState) -> usize {
    app.remote.inner.lock().unwrap().pending.len()
}

pub fn add_pending(app: &AppState, entry: PairEntry) -> Result<(), String> {
    let mut inner = app.remote.inner.lock().unwrap();
    inner.cleanup_pairs();
    if inner.pending.iter().filter(|p| matches!(p.state, PairState::Pending)).count() >= MAX_PENDING {
        return Err("Naraz môžu čakať najviac 3 žiadosti o spárovanie.".into());
    }
    inner.pending.push(entry);
    Ok(())
}

pub fn poll_pair(app: &AppState, request_id: &str) -> Option<PairPoll> {
    let mut inner = app.remote.inner.lock().unwrap();
    inner.cleanup_pairs();
    inner.pending.iter().find(|p| p.request_id == request_id).map(|p| match &p.state {
        PairState::Approved(token) => PairPoll::Approved(token.clone()),
        PairState::Rejected => PairPoll::Rejected,
        PairState::Pending => PairPoll::Pending,
    })
}

pub fn approve_pending(app: &AppState, request_id: &str, token: String) -> Result<(), String> {
    let mut inner = app.remote.inner.lock().unwrap();
    let entry = inner
        .pending
        .iter_mut()
        .find(|p| p.request_id == request_id)
        .ok_or("Žiadosť o spárovanie už neplatí.")?;
    if !matches!(entry.state, PairState::Pending) {
        return Err("Žiadosť už bola vybavená.".into());
    }
    entry.state = PairState::Approved(token);
    Ok(())
}

pub fn reject_pending(app: &AppState, request_id: &str) -> Result<(), String> {
    let mut inner = app.remote.inner.lock().unwrap();
    let entry = inner
        .pending
        .iter_mut()
        .find(|p| p.request_id == request_id)
        .ok_or("Žiadosť o spárovanie už neplatí.")?;
    entry.state = PairState::Rejected;
    Ok(())
}

pub fn find_pending(app: &AppState, request_id: &str) -> Option<(String, String, String, String, String)> {
    let inner = app.remote.inner.lock().unwrap();
    inner.pending.iter().find(|p| p.request_id == request_id).map(|p| {
        (p.device_name.clone(), p.login.clone(), p.node_key.clone(), p.ip.clone(), p.code.clone())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nastavenia_default_a_povoleni() {
        let d = RemoteSettings::default();
        assert!(d.enabled && d.launch_at_login && d.prevent_sleep);
        assert!(d.allowed_logins.is_empty());
        assert!(d.allows("a@b.sk", Some("A@B.sk")));
        assert!(!d.allows("c@d.sk", Some("a@b.sk")));
        assert!(!d.allows("", Some("a@b.sk")));
        let d = RemoteSettings { allowed_logins: vec!["x@y.sk".into()], ..Default::default() };
        assert!(d.allows("X@Y.sk", None));
        assert!(!d.allows("a@b.sk", Some("a@b.sk")));
    }

    #[test]
    fn titulok_prace() {
        assert!(is_busy_title("◐ pracujem"));
        assert!(is_busy_title("◑"));
        assert!(!is_busy_title("✳ hotovo"));
        assert!(!is_busy_title(""));
    }

    #[test]
    fn rate_limit_po_desiatich() {
        let mut r = Rate::default();
        let now = Instant::now();
        for _ in 0..RATE_MAX_FAILS {
            assert!(!r.blocked(now));
            r.fail(now);
        }
        assert!(r.blocked(now));
        assert!(r.blocked(now + Duration::from_secs(30)));
        assert!(!r.blocked(now + Duration::from_secs(RATE_BLOCK_SECS + 1)));
    }

    #[test]
    fn zapis_nastaveni_nezmaze_ostatny_stav() {
        let dir = std::env::temp_dir().join(format!("whcc-t-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("state.json");
        std::fs::write(&path, r#"{"version":1,"settings":{"baseDir":"~/x","remote":{"enabled":true,"port":47900}}}"#).unwrap();
        let mut s = RemoteSettings::from_state(&load_state_file(&path));
        assert_eq!(s.port, Some(47900));
        s.allowed_logins = vec!["a@b.sk".into()];
        s.save(&path).unwrap();
        let v = load_state_file(&path);
        assert_eq!(v.pointer("/settings/baseDir").and_then(|x| x.as_str()), Some("~/x"));
        assert_eq!(v.pointer("/settings/remote/allowedLogins/0").and_then(|x| x.as_str()), Some("a@b.sk"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
