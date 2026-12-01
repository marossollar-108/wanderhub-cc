//! Volania Tailscale CLI. Appka sa s Tailscale nebaví cez API, ale cez jeho vlastný príkaz:
//! `tailscale status --json`, `tailscale serve …` a `tailscale whois --json`.
//!
//! Služba `tailscale serve` je jediná verejná cesta k serveru: pridá HTTPS certifikát
//! a hlavičky s identitou prihláseného uzla. Server sám počúva len na 127.0.0.1.

use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Chyba pri zapínaní `serve` — appka podľa druhu ukáže správny návod.
#[derive(Debug)]
pub enum ServeError {
    /// Serve nie je na tailnete zapnuté; obsahuje odkaz do admin konzoly.
    Disabled(String),
    /// V tailnete nie sú zapnuté HTTPS certifikáty.
    CertsOff(String),
    Other(String),
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TailscaleStatus {
    pub found: bool,
    pub running: bool,
    pub login: Option<String>,
    pub dns_name: Option<String>,
    pub serve_active: bool,
    pub https_certs_off: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct Whois {
    /// Prvý štítok DNS mena uzla (napr. `pixel-9-pro`).
    pub name: String,
    pub os: Option<String>,
    pub login: Option<String>,
    /// Stabilné ID uzla, na ktoré je priviazaný token zariadenia.
    pub node_key: Option<String>,
}

/// `tailscale` v PATH, inak inštalačné cesty podľa platformy.
pub fn binary() -> Option<String> {
    if let Ok((out, _)) = run_timeout("tailscale", &["version"], 5) {
        if !out.is_empty() {
            return Some("tailscale".into());
        }
    }
    let candidates: [&str; 2] = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/bin/tailscale"];
    candidates
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

/// Spustí príkaz s časovým limitom — `tailscale serve` vie pri vypnutom Serve čakať
/// na potvrdenie v prehliadači a blokovať appku.
fn run_timeout(bin: &str, args: &[&str], secs: u64) -> Result<(String, String), String> {
    let mut child = Command::new(bin)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("tailscale sa nepodarilo spustiť: {e}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let out = child.wait_with_output().map_err(|e| e.to_string())?;
                let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
                let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
                return if status.success() {
                    Ok((stdout, stderr))
                } else {
                    Err(if stderr.trim().is_empty() { stdout } else { stderr })
                };
            }
            Ok(None) => {
                if start.elapsed() > Duration::from_secs(secs) {
                    let _ = child.kill();
                    let out = child.wait_with_output().ok();
                    let text = out
                        .map(|o| {
                            format!(
                                "{}{}",
                                String::from_utf8_lossy(&o.stdout),
                                String::from_utf8_lossy(&o.stderr)
                            )
                        })
                        .unwrap_or_default();
                    return Err(format!("tailscale neodpovedal do {secs} s. {text}").trim().to_string());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(format!("tailscale: {e}")),
        }
    }
}

fn run(bin: &str, args: &[&str], secs: u64) -> Result<(String, String), String> {
    run_timeout(bin, args, secs)
}

/// Stav uzla + či na porte `port` beží naše `serve` pravidlo.
pub fn status(port: u16) -> TailscaleStatus {
    let Some(bin) = binary() else {
        return TailscaleStatus { found: false, ..Default::default() };
    };
    let mut st = TailscaleStatus { found: true, ..Default::default() };
    let out = match run(&bin, &["status", "--json"], 15) {
        Ok((stdout, _)) => stdout,
        Err(e) => {
            st.error = Some(e);
            return st;
        }
    };
    let Ok(json) = serde_json::from_str::<Value>(&out) else {
        st.error = Some("Tailscale vrátil nerozpoznateľný stav.".into());
        return st;
    };
    st.running = json.get("BackendState").and_then(|v| v.as_str()) == Some("Running");
    let own = json.get("Self").cloned().unwrap_or(Value::Null);
    st.dns_name = own
        .get("DNSName")
        .and_then(|v| v.as_str())
        .map(|s| s.trim_end_matches('.').to_string())
        .filter(|s| !s.is_empty());
    let user_id = own.get("UserID").cloned().unwrap_or(Value::Null);
    st.login = json
        .get("User")
        .and_then(|u| u.as_object())
        .and_then(|users| {
            users
                .values()
                .find(|u| u.get("ID") == Some(&user_id))
                .or_else(|| users.values().next())
        })
        .and_then(|u| u.get("LoginName"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    // HTTPS certifikáty vypnuté v tailnete poznáme podľa chýbajúceho poľa CertDomains
    if let Some(domains) = own.get("CertDomains") {
        st.https_certs_off = domains.as_array().map(|a| a.is_empty()).unwrap_or(false);
    }
    st.serve_active = serve_active(&bin, port);
    st
}

fn serve_active(bin: &str, port: u16) -> bool {
    let Ok((stdout, _)) = run(bin, &["serve", "status"], 10) else { return false };
    let needle = format!("127.0.0.1:{port}");
    stdout.contains(&needle)
}

/// Zapne HTTPS pravidlo na porte (idempotentné).
pub fn serve_on(port: u16) -> Result<(), ServeError> {
    let bin = binary().ok_or_else(|| ServeError::Other("Tailscale nie je nainštalovaný.".to_string()))?;
    let target = format!("http://127.0.0.1:{port}");
    let https = format!("--https={port}");
    match run(&bin, &["serve", "--bg", &https, &target], 20) {
        Ok(_) => Ok(()),
        Err(e) => {
            let low = e.to_lowercase();
            // Serve musí byť na tailnete zapnuté (admin konzola); CLI inak čaká na potvrdenie
            if low.contains("serve is not enabled") || low.contains("/f/serve") {
                let url = e
                    .split_whitespace()
                    .find(|w| w.starts_with("https://login.tailscale.com"))
                    .unwrap_or("https://login.tailscale.com/admin/dns")
                    .to_string();
                return Err(ServeError::Disabled(url));
            }
            let certs_off = low.contains("https") && (low.contains("disable") || low.contains("cert"));
            if certs_off {
                Err(ServeError::CertsOff(e.trim().to_string()))
            } else {
                Err(ServeError::Other(e.trim().to_string()))
            }
        }
    }
}

/// Zruší naše pravidlo (pri vypnutí Remote); chybu ignorujeme.
pub fn serve_off(port: u16) {
    if let Some(bin) = binary() {
        let https = format!("--https={port}");
        let _ = run(&bin, &["serve", https.as_str(), "off"], 10);
    }
}

/// Kto je na IP podľa Tailscale (pre meno zariadenia v dialógu párovania).
/// Primárne `whois`; keď ho CLI nepustí, nájde uzol v `status --json` podľa IP.
pub fn whois(ip: &str) -> Option<Whois> {
    if let Some(w) = whois_cli(ip) {
        return Some(w);
    }
    whois_from_status(ip)
}

fn whois_cli(ip: &str) -> Option<Whois> {
    let bin = binary()?;
    let (stdout, _) = run(&bin, &["whois", "--json", ip], 10).ok()?;
    let json: Value = serde_json::from_str(&stdout).ok()?;
    let node = json.get("Node").cloned().unwrap_or(Value::Null);
    let dns = node.get("Name").and_then(|v| v.as_str()).unwrap_or_default();
    let name = dns.split('.').next().unwrap_or("").to_string();
    Some(Whois {
        name: if name.is_empty() { "zariadenie".into() } else { name },
        os: node.get("OS").and_then(|v| v.as_str()).map(str::to_string),
        login: json
            .get("User")
            .and_then(|u| u.get("LoginName"))
            .and_then(|v| v.as_str())
            .map(str::to_string),
        node_key: node.get("ID").and_then(|v| v.as_str()).map(str::to_string),
    })
}

fn whois_from_status(ip: &str) -> Option<Whois> {
    let bin = binary()?;
    let (stdout, _) = run(&bin, &["status", "--json"], 15).ok()?;
    let json: Value = serde_json::from_str(&stdout).ok()?;
    let mut nodes: Vec<Value> = Vec::new();
    if let Some(own) = json.get("Self") {
        nodes.push(own.clone());
    }
    if let Some(peers) = json.get("Peer").and_then(|p| p.as_object()) {
        nodes.extend(peers.values().cloned());
    }
    let node = nodes.into_iter().find(|n| {
        n.get("TailscaleIPs")
            .and_then(|v| v.as_array())
            .map(|ips| ips.iter().any(|i| i.as_str() == Some(ip)))
            .unwrap_or(false)
    })?;
    let login = json
        .get("User")
        .and_then(|u| u.as_object())
        .and_then(|users| {
            users
                .values()
                .find(|u| u.get("ID") == node.get("UserID"))
                .or_else(|| users.values().next())
        })
        .and_then(|u| u.get("LoginName"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let dns = node
        .get("DNSName")
        .and_then(|v| v.as_str())
        .or_else(|| node.get("HostName").and_then(|v| v.as_str()))
        .unwrap_or_default();
    let name = dns.split('.').next().unwrap_or("").to_string();
    Some(Whois {
        name: if name.is_empty() { "zariadenie".into() } else { name },
        os: node.get("OS").and_then(|v| v.as_str()).map(str::to_string),
        login,
        node_key: node.get("ID").and_then(|v| v.as_str()).map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whois_meno_je_prvy_stitok() {
        // parsovanie JSON-u z `tailscale whois --json` (tvar overený na Tailscale 1.86)
        let json = r#"{
            "Node": {"ID": "nABC123", "Name": "pixel-9-pro.tail1a2b.ts.net.", "OS": "android"},
            "User": {"ID": 42, "LoginName": "maros@example.com"}
        }"#;
        let v: Value = serde_json::from_str(json).unwrap();
        let node = v.get("Node").unwrap();
        let dns = node.get("Name").unwrap().as_str().unwrap();
        assert_eq!(dns.split('.').next().unwrap(), "pixel-9-pro");
        assert_eq!(v["User"]["LoginName"], "maros@example.com");
        assert_eq!(node["ID"], "nABC123");
    }
}
