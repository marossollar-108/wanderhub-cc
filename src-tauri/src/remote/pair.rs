//! Párovanie telefónu (jednorazovo, bez QR): telefón požiada, Mac schváli, telefón dostane
//! cookie s tokenom zariadenia. V `.secure.json` je len SHA-256 tokenu.

use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::Engine;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

use crate::remote::{self, PairEntry, PairPoll, PairState, RemoteState};
use crate::secure::{self, RemoteDevice};
use crate::state::AppState;

const COOKIE: &str = "whcc_dev";
/// 90 dní.
const COOKIE_MAX_AGE: u64 = 90 * 24 * 60 * 60;

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn hash_token(token: &str) -> String {
    let mut h = Sha256::new();
    h.update(token.as_bytes());
    format!("{:x}", h.finalize())
}

/// 32 náhodných bajtov, base64url bez paddingu; hash sa ukladá, token ide len do cookie.
fn new_token() -> (String, String) {
    let bytes: [u8; 32] = rand::random();
    let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
    let hash = hash_token(&token);
    (token, hash)
}

/// Cookie s tokenom zariadenia; každé použitie posúva platnosť o 90 dní.
pub fn cookie_for(token: &str) -> String {
    format!("{COOKIE}={token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age={COOKIE_MAX_AGE}")
}

/// Token zariadenia z hlavičky `Cookie` (bez validácie).
pub fn token_from_headers(headers: &HeaderMap) -> Option<String> {
    crate::remote::auth::header(headers, "cookie")?
        .split(';')
        .filter_map(|part| part.trim().split_once('='))
        .find(|(k, _)| *k == COOKIE)
        .map(|(_, v)| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn unauthorized() -> Response {
    (StatusCode::UNAUTHORIZED, Json(json!({ "unpaired": true }))).into_response()
}

fn forbidden() -> Response {
    (StatusCode::FORBIDDEN, Json(json!({ "error": "zariadenie nie je povolené" }))).into_response()
}

/// Cookie schváleného zariadenia. Na Tailscale ceste token platí len s tým istým
/// loginom a uzlom; na externej ceste (platná `x-whcc-proxy`) je cookie jediná
/// identita — Tailscale login ani uzol tam neexistujú.
pub async fn device_from_headers(app: &AppHandle, headers: &HeaderMap) -> Result<RemoteDevice, Response> {
    let Some(token) = token_from_headers(headers) else { return Err(unauthorized()) };
    do_device_check(app, &token, headers).await
}

async fn do_device_check(app: &AppHandle, token: &str, headers: &HeaderMap) -> Result<RemoteDevice, Response> {
    if token.len() < 20 {
        return Err(forbidden());
    }
    let hash = hash_token(token);
    let (found, rstate): (Option<RemoteDevice>, Arc<RemoteState>) = {
        let state = app.state::<AppState>();
        (secure::find_remote_device(&state, &hash), state.remote.clone())
    };
    let Some(dev) = found else { return Err(forbidden()) };
    // Externý proxy (mimo Tailscale) nemá Tailscale login ani uzol — tam je jediná
    // identita cookie zariadenia. Bez toho by sa každé vypnutie Tailscale tvárilo ako
    // nové zariadenie a pýtalo PIN na Macu. Je to vedomý kompromis: externá cesta je
    // single-factor (32 B token v HttpOnly/Secure cookie, odvolateľný v Nastaveniach);
    // riziko ukradnutej cookie a jeho hranice sú v docs/spec.md.
    let external = crate::remote::auth::external_ok(&app.state::<AppState>(), headers);
    if !external {
        let login = crate::remote::auth::login(headers).unwrap_or_default();
        if !dev.login.is_empty() && !dev.login.eq_ignore_ascii_case(&login) {
            return Err(forbidden());
        }
        // uzol: kto sa pýta, musí byť ten istý telefón (ukradnutá cookie z iného uzla nestačí)
        if !dev.node_key.is_empty() {
            let ip = crate::remote::auth::client_ip(headers);
            let whois = tokio::task::spawn_blocking(move || rstate.whois_for(&ip)).await.ok().flatten();
            if let Some(k) = whois.and_then(|w| w.node_key) {
                if k != dev.node_key {
                    return Err(forbidden());
                }
            }
        }
    }
    let state = app.state::<AppState>();
    secure::touch_remote_device(&state, &dev.id);
    Ok(dev)
}

fn code() -> String {
    let n: u32 = rand::random::<u32>() % 1_000_000;
    format!("{n:06}")
}

/// `POST /api/pair` — vytvorí žiadosť a vytiahne okno appky do popredia.
pub async fn create_request(app: &AppHandle, headers: &HeaderMap) -> Result<Json<serde_json::Value>, Response> {
    let ip = crate::remote::auth::client_ip(headers);
    let login = crate::remote::auth::login(headers).unwrap_or_default();
    let rstate: Arc<RemoteState> = { app.state::<AppState>().remote.clone() };
    let whois_ip = ip.clone();
    let whois = tokio::task::spawn_blocking(move || rstate.whois_for(&whois_ip)).await.ok().flatten();
    let device_name = whois.as_ref().map(|w| w.name.clone()).unwrap_or_else(|| "neznáme zariadenie".into());
    let node_key = whois.as_ref().and_then(|w| w.node_key.clone()).unwrap_or_default();
    let entry = PairEntry {
        request_id: uuid::Uuid::new_v4().to_string(),
        code: code(),
        device_name,
        login: login.clone(),
        node_key,
        ip,
        created: Instant::now(),
        state: PairState::Pending,
    };
    let state = app.state::<AppState>();
    if let Err(e) = remote::add_pending(&state, entry.clone()) {
        return Err((StatusCode::TOO_MANY_REQUESTS, Json(json!({ "error": e }))).into_response());
    }
    remote::log(&state, &format!("žiadosť o spárovanie od {} ({login})", entry.device_name));
    remote::emit_pair_request(app, &entry);
    Ok(Json(json!({
        "requestId": entry.request_id,
        "code": entry.code,
        "deviceName": entry.device_name,
    })))
}

/// `GET /api/pair/:id` — stav žiadosti; po schválení nastaví cookie zariadenia.
pub fn poll(app: &AppHandle, request_id: &str) -> Response {
    let state = app.state::<AppState>();
    match remote::poll_pair(&state, request_id) {
        None => (StatusCode::NOT_FOUND, Json(json!({ "state": "expired" }))).into_response(),
        Some(PairPoll::Pending) => Json(json!({ "state": "pending" })).into_response(),
        Some(PairPoll::Rejected) => Json(json!({ "state": "rejected" })).into_response(),
        Some(PairPoll::Approved(token)) => {
            let mut res = Json(json!({ "state": "approved" })).into_response();
            if let Ok(v) = HeaderValue::from_str(&cookie_for(&token)) {
                res.headers_mut().insert(header::SET_COOKIE, v);
            }
            res
        }
    }
}

/// Schválenie na Macu (Tauri príkaz, PIN rieši `mod.rs`).
pub fn approve(app: &AppHandle, request_id: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    let (name, login, node_key, _ip, _code) =
        remote::find_pending(&state, request_id).ok_or("Žiadosť o spárovanie už neplatí.")?;
    let (token, hash) = new_token();
    let device = RemoteDevice {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        login,
        node_key,
        token_hash: hash,
        created_at: now_secs(),
        last_seen_at: 0,
    };
    secure::add_remote_device(&state, device)?;
    remote::approve_pending(&state, request_id, token)?;
    Ok(())
}

pub fn reject(app: &AppHandle, request_id: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    remote::reject_pending(&state, request_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_je_32_bajtov_a_hash_sedi() {
        let (token, hash) = new_token();
        assert!(token.len() >= 43, "base64url 32 bajtov má 43 znakov, bolo {}", token.len());
        assert_eq!(hash, hash_token(&token));
        assert_eq!(hash.len(), 64);
        let (other, _) = new_token();
        assert_ne!(token, other);
    }

    #[test]
    fn cookie_sa_parsuje() {
        let mut h = HeaderMap::new();
        h.insert("cookie", HeaderValue::from_static("a=1; whcc_dev=tok123; b=2"));
        assert_eq!(token_from_headers(&h).as_deref(), Some("tok123"));
        let mut h = HeaderMap::new();
        h.insert("cookie", HeaderValue::from_static("a=1"));
        assert!(token_from_headers(&h).is_none());
    }

    #[test]
    fn cookie_ma_vsetky_vlastnosti() {
        let c = cookie_for("x");
        assert!(c.contains("HttpOnly"));
        assert!(c.contains("Secure"));
        assert!(c.contains("SameSite=Strict"));
        assert!(c.contains("Path=/"));
        assert!(c.contains("Max-Age=7776000"));
    }
}
