// PIN (argon2), zámok po zlých pokusoch, režim účtu a API kľúč v Keychaine.
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::account::AccountMode;
use crate::state::{write_atomic, AppState};

const MAX_ATTEMPTS: u32 = 5;
const LOCK_SECS: u64 = 60;
const UNLOCK_MINUTES: u64 = 15;
const KEYCHAIN_SERVICE: &str = "wanderhub-cc";

/// Komu kľúč patrí. Každý poskytovateľ má v Keychaine vlastnú položku.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyProvider {
    Anthropic,
    DeepSeek,
    Grok,
    OpenUncensored,
}

impl KeyProvider {
    fn parse(s: Option<&str>) -> Result<Self, String> {
        match s {
            None | Some("anthropic") => Ok(Self::Anthropic),
            Some("deepseek") => Ok(Self::DeepSeek),
            Some("grok") => Ok(Self::Grok),
            Some("openuncensored") => Ok(Self::OpenUncensored),
            Some(_) => Err("Neznámy poskytovateľ API kľúča.".into()),
        }
    }
    /// Účet v Keychaine. Anthropic ostáva `<id>-api-key`, aby uložené kľúče platili ďalej.
    fn account(self, profile_id: &str) -> String {
        match self {
            Self::Anthropic => format!("{profile_id}-api-key"),
            Self::DeepSeek => format!("{profile_id}-deepseek-key"),
            Self::Grok => format!("{profile_id}-grok-key"),
            Self::OpenUncensored => format!("{profile_id}-openuncensored-key"),
        }
    }
}

/// Schválené zariadenie Remote z mobilu. Token v cookie sa nikdy neukladá, len jeho SHA-256.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RemoteDevice {
    pub id: String,
    pub name: String,
    pub login: String,
    pub node_key: String,
    pub token_hash: String,
    /// Unix čas v sekundách.
    pub created_at: u64,
    /// Unix čas posledného použitia v sekundách (0 = ešte).
    pub last_seen_at: u64,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SecureFile {
    pub pin_hash: Option<String>,
    pub account_mode: Option<String>,
    pub failed_attempts: u32,
    /// Unix čas (s), do kedy je PIN zamknutý po zlých pokusoch.
    pub locked_until: u64,
    /// Schválené telefóny pre Remote (šifrované nie sú, token je len hash).
    pub remote_devices: Vec<RemoteDevice>,
    /// Tajomstvo pre externý proxy (hlavička x-whcc-proxy).
    #[serde(default)]
    pub proxy_secret: Option<String>,
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn load(app: &AppState) -> SecureFile {
    std::fs::read_to_string(app.data_dir.join(".secure.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save(app: &AppState, f: &SecureFile) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(f).map_err(|e| e.to_string())?;
    write_atomic(&app.data_dir.join(".secure.json"), &bytes, Some(0o600))
}

/// PIN: 4–8 číslic.
pub fn validate_pin(pin: &str) -> Result<(), String> {
    if (4..=8).contains(&pin.len()) && pin.chars().all(|c| c.is_ascii_digit()) {
        Ok(())
    } else {
        Err("PIN musí mať 4 až 8 číslic.".into())
    }
}

pub fn hash_pin(pin: &str) -> Result<String, String> {
    let salt = SaltString::encode_b64(&rand::random::<[u8; 16]>()).map_err(|_| "Nepodarilo sa vytvoriť soľ.".to_string())?;
    Argon2::default()
        .hash_password(pin.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|_| "Nepodarilo sa spracovať PIN.".to_string())
}

pub fn verify_pin(pin: &str, phc: &str) -> bool {
    PasswordHash::new(phc).map(|h| Argon2::default().verify_password(pin.as_bytes(), &h).is_ok()).unwrap_or(false)
}

/// Zostávajúce sekundy zámku (0 = voľné).
pub fn locked_seconds(f: &SecureFile, now: u64) -> u64 {
    f.locked_until.saturating_sub(now)
}

/// Zaznamená zlý pokus; po 5-tom nastaví zámok na 60 s a vynuluje počítadlo.
pub fn register_failure(f: &mut SecureFile, now: u64) {
    f.failed_attempts += 1;
    if f.failed_attempts >= MAX_ATTEMPTS {
        f.failed_attempts = 0;
        f.locked_until = now + LOCK_SECS;
    }
}

pub fn is_unlocked(app: &AppState) -> bool {
    matches!(*app.unlocked_until.lock().unwrap(), Some(t) if t > Instant::now())
}

pub fn require_unlocked(app: &AppState) -> Result<(), String> {
    if is_unlocked(app) { Ok(()) } else { Err("Najprv odomkni PIN".into()) }
}

fn unlock(app: &AppState) {
    *app.unlocked_until.lock().unwrap() = Some(Instant::now() + Duration::from_secs(UNLOCK_MINUTES * 60));
}

/// Režim bez uloženej voľby: čo určil klon pri vzniku, inak default podľa id.
fn default_mode(app: &AppState) -> AccountMode {
    app.profile
        .account_mode
        .as_deref()
        .and_then(AccountMode::parse)
        .unwrap_or_else(|| AccountMode::default_for(&app.profile.id))
}

/// Aktuálny režim účtu (uložený, inak default podľa profilu).
pub fn current_mode(app: &AppState) -> Result<AccountMode, String> {
    let _g = app.secure_lock.lock().unwrap();
    Ok(load(app).account_mode.as_deref().and_then(AccountMode::parse).unwrap_or_else(|| default_mode(app)))
}

fn entry(profile_id: &str, provider: KeyProvider) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, &provider.account(profile_id))
        .map_err(|_| "Keychain nie je dostupný.".to_string())
}

/// Kľúč z Keychainu; `None`, keď nie je uložený. Chyby nikdy neobsahujú kľúč.
fn read_key(app: &AppState, provider: KeyProvider) -> Result<Option<String>, String> {
    match entry(&app.profile.id, provider)?.get_password() {
        Ok(k) if !k.is_empty() => Ok(Some(k)),
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Čítanie z Keychainu zlyhalo.".into()),
    }
}

pub fn read_api_key(app: &AppState) -> Result<Option<String>, String> {
    read_key(app, KeyProvider::Anthropic)
}

pub fn read_deepseek_key(app: &AppState) -> Result<Option<String>, String> {
    read_key(app, KeyProvider::DeepSeek)
}

pub fn read_grok_key(app: &AppState) -> Result<Option<String>, String> {
    read_key(app, KeyProvider::Grok)
}

pub fn read_openuncensored_key(app: &AppState) -> Result<Option<String>, String> {
    read_key(app, KeyProvider::OpenUncensored)
}

/// Uloží DeepSeek kľúč pre iný profil (hlavná appka zakladá klon).
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub fn store_deepseek_key(profile_id: &str, key: &str) -> Result<(), String> {
    entry(profile_id, KeyProvider::DeepSeek)?
        .set_password(key)
        .map_err(|_| "Uloženie do Keychainu zlyhalo.".to_string())
}

/// Uloží Grok kľúč pre iný profil (hlavná appka zakladá klon).
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub fn store_grok_key(profile_id: &str, key: &str) -> Result<(), String> {
    entry(profile_id, KeyProvider::Grok)?
        .set_password(key)
        .map_err(|_| "Uloženie do Keychainu zlyhalo.".to_string())
}

/// Uloží OpenUncensored kľúč pre iný profil (hlavná appka zakladá klon).
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub fn store_openuncensored_key(profile_id: &str, key: &str) -> Result<(), String> {
    entry(profile_id, KeyProvider::OpenUncensored)?
        .set_password(key)
        .map_err(|_| "Uloženie do Keychainu zlyhalo.".to_string())
}

/// Schválené telefóny (bez tokenov, len hashe).
pub fn remote_devices(app: &AppState) -> Vec<RemoteDevice> {
    let _g = app.secure_lock.lock().unwrap();
    load(app).remote_devices
}

pub fn add_remote_device(app: &AppState, device: RemoteDevice) -> Result<(), String> {
    let _g = app.secure_lock.lock().unwrap();
    let mut f = load(app);
    f.remote_devices.push(device);
    save(app, &f)
}

/// Odoberie zariadenie; `true`, keď existovalo.
pub fn remove_remote_device(app: &AppState, id: &str) -> Result<bool, String> {
    let _g = app.secure_lock.lock().unwrap();
    let mut f = load(app);
    let before = f.remote_devices.len();
    f.remote_devices.retain(|d| d.id != id);
    let removed = f.remote_devices.len() != before;
    if removed {
        save(app, &f)?;
    }
    Ok(removed)
}

pub fn proxy_secret(app: &AppState) -> Option<String> {
    let _g = app.secure_lock.lock().unwrap();
    load(app).proxy_secret.filter(|s| !s.is_empty())
}

pub fn set_proxy_secret(app: &AppState, secret: Option<String>) -> Result<(), String> {
    let _g = app.secure_lock.lock().unwrap();
    let mut f = load(app);
    f.proxy_secret = secret.filter(|s| !s.is_empty());
    save(app, &f)
}

pub fn find_remote_device(app: &AppState, token_hash: &str) -> Option<RemoteDevice> {
    let _g = app.secure_lock.lock().unwrap();
    load(app).remote_devices.into_iter().find(|d| d.token_hash == token_hash)
}

/// Posunie `lastSeenAt`, ale zapisuje najviac raz za minútu (cookie ide s každou požiadavkou).
pub fn touch_remote_device(app: &AppState, id: &str) {
    let now = now_secs();
    let _g = app.secure_lock.lock().unwrap();
    let mut f = load(app);
    let Some(d) = f.remote_devices.iter_mut().find(|d| d.id == id) else { return };
    if now.saturating_sub(d.last_seen_at) < 60 {
        return;
    }
    d.last_seen_at = now;
    let _ = save(app, &f);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecureStatus {
    pin_set: bool,
    unlocked: bool,
    account_mode: String,
    api_key_set: bool,
    deepseek_key_set: bool,
    grok_key_set: bool,
    openuncensored_key_set: bool,
    locked_seconds: u64,
}

#[tauri::command]
pub async fn secure_status(handle: tauri::AppHandle) -> Result<SecureStatus, String> {
    // Keychain môže blokovať, preto mimo hlavného vlákna
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let app = handle.state::<AppState>();
        let f = {
            let _g = app.secure_lock.lock().unwrap();
            load(&app)
        };
        let mode = f.account_mode.as_deref().and_then(AccountMode::parse).unwrap_or_else(|| default_mode(&app));
        Ok(SecureStatus {
            pin_set: f.pin_hash.is_some(),
            unlocked: is_unlocked(&app),
            account_mode: mode.as_str().into(),
            api_key_set: read_api_key(&app).map(|k| k.is_some()).unwrap_or(false),
            deepseek_key_set: read_deepseek_key(&app).map(|k| k.is_some()).unwrap_or(false),
            grok_key_set: read_grok_key(&app).map(|k| k.is_some()).unwrap_or(false),
            openuncensored_key_set: read_openuncensored_key(&app).map(|k| k.is_some()).unwrap_or(false),
            locked_seconds: locked_seconds(&f, now_secs()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn pin_set(app: tauri::State<'_, AppState>, new_pin: String, old_pin: Option<String>) -> Result<(), String> {
    validate_pin(&new_pin)?;
    let _g = app.secure_lock.lock().unwrap();
    let mut f = load(&app);
    if let Some(hash) = f.pin_hash.clone() {
        let now = now_secs();
        let left = locked_seconds(&f, now);
        if left > 0 {
            return Err(format!("PIN je zamknutý, skús znova o {left} s."));
        }
        let old = old_pin.ok_or("Zadaj aktuálny PIN.")?;
        if !verify_pin(&old, &hash) {
            register_failure(&mut f, now);
            save(&app, &f)?;
            return Err("Aktuálny PIN nesedí.".into());
        }
    }
    f.pin_hash = Some(hash_pin(&new_pin)?);
    f.failed_attempts = 0;
    f.locked_until = 0;
    save(&app, &f)?;
    unlock(&app);
    Ok(())
}

#[tauri::command]
pub fn pin_unlock(app: tauri::State<'_, AppState>, pin: String) -> Result<bool, String> {
    let _g = app.secure_lock.lock().unwrap();
    let mut f = load(&app);
    let hash = f.pin_hash.clone().ok_or("PIN ešte nie je nastavený.")?;
    let now = now_secs();
    let left = locked_seconds(&f, now);
    if left > 0 {
        return Err(format!("Príliš veľa pokusov, skús znova o {left} s."));
    }
    if verify_pin(&pin, &hash) {
        f.failed_attempts = 0;
        save(&app, &f)?;
        unlock(&app);
        Ok(true)
    } else {
        register_failure(&mut f, now);
        save(&app, &f)?;
        Ok(false)
    }
}

#[tauri::command]
pub fn pin_lock(app: tauri::State<'_, AppState>) -> Result<(), String> {
    *app.unlocked_until.lock().unwrap() = None;
    Ok(())
}

#[tauri::command]
pub fn account_set_mode(app: tauri::State<'_, AppState>, mode: String) -> Result<(), String> {
    require_unlocked(&app)?;
    let m = AccountMode::parse(&mode).ok_or("Neznámy režim účtu.")?;
    let _g = app.secure_lock.lock().unwrap();
    let mut f = load(&app);
    f.account_mode = Some(m.as_str().into());
    save(&app, &f)
}

#[tauri::command]
pub async fn api_key_set(handle: tauri::AppHandle, key: Option<String>, provider: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let app = handle.state::<AppState>();
        require_unlocked(&app)?;
        let e = entry(&app.profile.id, KeyProvider::parse(provider.as_deref())?)?;
        match key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()) {
            Some(k) => e.set_password(&k).map_err(|_| "Uloženie do Keychainu zlyhalo.".to_string()),
            None => match e.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(_) => Err("Zmazanie z Keychainu zlyhalo.".to_string()),
            },
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validacia_pinu() {
        assert!(validate_pin("1234").is_ok());
        assert!(validate_pin("12345678").is_ok());
        assert!(validate_pin("123").is_err());
        assert!(validate_pin("123456789").is_err());
        assert!(validate_pin("12a4").is_err());
        assert!(validate_pin("").is_err());
        assert!(validate_pin("１２３４").is_err());
    }

    #[test]
    fn hash_a_overenie() {
        let h = hash_pin("4321").unwrap();
        assert!(h.starts_with("$argon2"));
        assert!(verify_pin("4321", &h));
        assert!(!verify_pin("1234", &h));
        assert!(!verify_pin("4321", "nie-je-phc"));
        assert_ne!(h, hash_pin("4321").unwrap());
    }

    #[test]
    fn zamok_po_piatich_pokusoch() {
        let mut f = SecureFile::default();
        for _ in 0..4 {
            register_failure(&mut f, 1000);
            assert_eq!(locked_seconds(&f, 1000), 0);
        }
        register_failure(&mut f, 1000);
        assert_eq!(locked_seconds(&f, 1000), 60);
        assert_eq!(locked_seconds(&f, 1030), 30);
        assert_eq!(locked_seconds(&f, 1060), 0);
        assert_eq!(f.failed_attempts, 0);
    }

    #[test]
    fn kluc_kazdeho_poskytovatela_ma_vlastny_ucet() {
        assert_eq!(KeyProvider::parse(None).unwrap(), KeyProvider::Anthropic);
        assert_eq!(KeyProvider::parse(Some("deepseek")).unwrap(), KeyProvider::DeepSeek);
        assert_eq!(KeyProvider::parse(Some("grok")).unwrap(), KeyProvider::Grok);
        assert_eq!(KeyProvider::parse(Some("openuncensored")).unwrap(), KeyProvider::OpenUncensored);
        assert!(KeyProvider::parse(Some("iny")).is_err());
        assert_eq!(KeyProvider::Anthropic.account("firma-1a2b"), "firma-1a2b-api-key");
        assert_eq!(KeyProvider::DeepSeek.account("firma-1a2b"), "firma-1a2b-deepseek-key");
        assert_eq!(KeyProvider::Grok.account("firma-1a2b"), "firma-1a2b-grok-key");
        assert_eq!(KeyProvider::OpenUncensored.account("firma-1a2b"), "firma-1a2b-openuncensored-key");
    }

    #[test]
    fn serializacia_camel_case() {
        let f = SecureFile { pin_hash: Some("x".into()), account_mode: Some("main".into()), failed_attempts: 2, locked_until: 5, remote_devices: vec![], proxy_secret: None };
        let v = serde_json::to_value(&f).unwrap();
        assert_eq!(v["pinHash"], "x");
        assert_eq!(v["failedAttempts"], 2);
        assert_eq!(v["lockedUntil"], 5);
        let back: SecureFile = serde_json::from_str("{}").unwrap();
        assert!(back.pin_hash.is_none());
    }
}
