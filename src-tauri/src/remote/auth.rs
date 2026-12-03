//! Overenie požiadaviek z telefónu. Tri vrstvy podľa spec:
//! 1. identita Tailscale (hlavička od `tailscale serve`, podvrhnúť sa zvonku nedá),
//! 2. správny Host (ochrana pred DNS rebindingom) a Origin pri WebSockete,
//! 3. cookie schváleného zariadenia (rieši `pair.rs`).
//!
//! Bez identity alebo s cudzím loginom/Hostom vždy 403 bez tela.

use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use tauri::{AppHandle, Manager};

use crate::remote::{self, RemoteState};
use crate::state::AppState;

pub fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok()).map(str::trim).filter(|s| !s.is_empty())
}

/// IP klienta z `X-Forwarded-For` (pridáva `tailscale serve`); pri lokálnom teste loopback.
pub fn client_ip(headers: &HeaderMap) -> String {
    header(headers, "x-forwarded-for")
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("127.0.0.1")
        .to_string()
}

pub fn login(headers: &HeaderMap) -> Option<String> {
    header(headers, "tailscale-user-login").map(str::to_string)
}

pub fn forbidden() -> Response {
    StatusCode::FORBIDDEN.into_response()
}

/// Host musí byť presne `<DNSName>:<port>`; keď Tailscale nie je, server je len lokálny.
fn host_ok(state: &AppState, headers: &HeaderMap) -> bool {
    let host = header(headers, "host").unwrap_or_default();
    let ts = state.remote.tailscale_cached();
    match ts.dns_name {
        Some(dns) => {
            let port = state.remote.inner.lock().unwrap().port;
            host.eq_ignore_ascii_case(&format!("{dns}:{port}"))
        }
        None => host.starts_with("127.0.0.1:") || host.starts_with("localhost:"),
    }
}

/// WebSocket musí prísť z tej istej HTTPS stránky (Origin = `https://<Host>`).
pub fn origin_ok(state: &AppState, headers: &HeaderMap) -> bool {
    let Some(origin) = header(headers, "origin") else { return true };
    let host = header(headers, "host").unwrap_or_default();
    if origin.eq_ignore_ascii_case(&format!("https://{host}")) {
        return true;
    }
    // lokálny vývoj bez Tailscale (HTTP na loopbacku)
    state.remote.tailscale_cached().dns_name.is_none() && origin.eq_ignore_ascii_case(&format!("http://{host}"))
}

/// Externý proxy: Host z nastavení + tajná hlavička `x-whcc-proxy` (Tailscale identitu nahrádza).
/// Secret aj zoznam Hostov sa čítajú len keď hlavička existuje — bežné tailscale cesty nič nečítajú.
pub fn external_ok(state: &AppState, headers: &HeaderMap) -> bool {
    // bez hlavičky (bežná tailscale cesta) nič nečítame
    let Some(got) = header(headers, "x-whcc-proxy") else { return false };
    let host = header(headers, "host").unwrap_or_default();
    let secret = crate::secure::proxy_secret(state);
    let settings = crate::remote::RemoteSettings::from_state(&crate::state::load_state_file(&state.state_path()));
    external_matches(host, Some(got), &settings.external_hosts, secret.as_deref())
}

/// Host z externého proxy + tajná hlavička; bez tajomstva sa externá cesta nikdy neaktivuje.
fn external_matches(host: &str, got: Option<&str>, hosts: &[String], secret: Option<&str>) -> bool {
    let Some(secret) = secret.filter(|s| !s.is_empty()) else { return false };
    got == Some(secret) && hosts.iter().any(|h| h.trim().eq_ignore_ascii_case(host))
}

/// Middleware pre všetky cesty: identita, povolený login, Host, limit neúspešných pokusov.
pub async fn guard(State(app): State<AppHandle>, req: Request, next: Next) -> Response {
    let state = app.state::<AppState>();
    let headers = req.headers().clone();
    let ip = client_ip(&headers);
    let remote: &RemoteState = &state.remote;
    if remote.is_blocked(&ip) {
        return forbidden();
    }
    // externý proxy (za nginx s tajnou hlavičkou) — identitu nahrádza tajomstvo
    let external = external_ok(&state, &headers);
    if !external {
        let Some(login) = login(&headers) else {
            remote.register_failure(&ip);
            return forbidden();
        };
        let (settings, self_login) = remote::allowed(&state);
        if !settings.allows(&login, self_login.as_deref()) {
            remote.register_failure(&ip);
            return forbidden();
        }
        if !host_ok(&state, &headers) {
            remote.register_failure(&ip);
            return forbidden();
        }
    }
    // platnosť cookie sa posúva pri každom úspešnom použití schváleného zariadenia
    let token = crate::remote::pair::token_from_headers(&headers);
    let mut response = next.run(req).await;
    if response.status().is_success() {
        if let Some(token) = token {
            let known = crate::secure::find_remote_device(&state, &crate::remote::pair::hash_token(&token)).is_some();
            if known {
                if let Ok(value) = HeaderValue::from_str(&crate::remote::pair::cookie_for(&token)) {
                    response.headers_mut().insert(axum::http::header::SET_COOKIE, value);
                }
            }
        }
    }
    if matches!(response.status(), StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
        remote.register_failure(&ip);
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn externy_proxy_drzi_host_a_tajomstvo() {
        let hosts = vec!["wanderhub.sollarmed.sk".to_string()];
        assert!(external_matches("wanderhub.sollarmed.sk", Some("s3"), &hosts, Some("s3")));
        assert!(external_matches("Wanderhub.Sollarmed.sk", Some("s3"), &hosts, Some("s3")));
        assert!(!external_matches("wanderhub.sollarmed.sk", Some("zle"), &hosts, Some("s3")));
        assert!(!external_matches("iny.sk", Some("s3"), &hosts, Some("s3")));
        assert!(!external_matches("wanderhub.sollarmed.sk", Some(""), &hosts, None));
        assert!(!external_matches("wanderhub.sollarmed.sk", Some("s3"), &[], Some("s3")));
    }

    #[test]
    fn ip_a_login_z_hlaviciek() {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", HeaderValue::from_static("100.64.0.5, 100.64.0.1"));
        h.insert("tailscale-user-login", HeaderValue::from_static("a@b.sk"));
        assert_eq!(client_ip(&h), "100.64.0.5");
        assert_eq!(login(&h).as_deref(), Some("a@b.sk"));
        let empty = HeaderMap::new();
        assert_eq!(client_ip(&empty), "127.0.0.1");
        assert!(login(&empty).is_none());
    }
}
