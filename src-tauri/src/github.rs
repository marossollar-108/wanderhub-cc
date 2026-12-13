//! GitHub aktivita pre sheet „Vývoj“: prehľad repozitárov, commity a hľadanie.
//! Dáta číta cez `gh api` (rovnaká autentifikácia ako update lišta), takže appka
//! nepotrebuje vlastný token ani ďalšiu konfiguráciu.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const CACHE_TTL: Duration = Duration::from_secs(300);
const PER_PAGE: u32 = 100;
const MAX_PAGES: u32 = 10;

fn gh() -> PathBuf {
    ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.exists())
        .unwrap_or_else(|| PathBuf::from("gh"))
}

fn resolve_login(login: Option<String>) -> Result<String, String> {
    let login = login.unwrap_or_default();
    let login = login.trim();
    if !valid_login(login) {
        return Err("Zadaj GitHub login v Nastaveniach.".into());
    }
    Ok(login.to_string())
}

fn valid_login(login: &str) -> bool {
    !login.is_empty() && login.len() <= 39 && login.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn valid_repo(repo: &str) -> bool {
    let mut parts = repo.split('/');
    let (Some(owner), Some(name), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let ok = |s: &str| {
        !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    ok(owner) && ok(name)
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b':') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn gh_api(path: &str) -> Result<Value, String> {
    let mut child = Command::new(gh())
        .args(["api", path])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("gh sa nepodarilo spustiť: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("gh neotvoril stdout.")?;
    let mut stderr = child.stderr.take().ok_or("gh neotvoril stderr.")?;
    let out_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let err_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        buf
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if start.elapsed() > Duration::from_secs(25) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("GitHub neodpovedá (timeout).".into());
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(e) => return Err(format!("gh zlyhalo: {e}")),
        }
    };
    let stdout = out_thread.join().unwrap_or_default();
    let stderr = err_thread.join().unwrap_or_default();
    if !status.success() {
        let err = String::from_utf8_lossy(&stderr);
        let msg = err.lines().find(|l| !l.trim().is_empty()).unwrap_or("GitHub API zlyhalo.").trim();
        return Err(format!("GitHub: {msg}"));
    }
    serde_json::from_slice(&stdout).map_err(|e| format!("GitHub vrátil neplatný JSON: {e}"))
}

fn short_sha(sha: &str) -> &str {
    &sha[..sha.len().min(7)]
}

fn commit_item(v: &Value, repo_hint: &str) -> Value {
    let msg = v.pointer("/commit/message").and_then(Value::as_str).unwrap_or("");
    let mut lines = msg.lines();
    let title = lines.next().unwrap_or("").trim().to_string();
    let body = lines.collect::<Vec<_>>().join("\n").trim().to_string();
    let sha = v.get("sha").and_then(Value::as_str).unwrap_or("");
    let date = v.pointer("/commit/author/date").and_then(Value::as_str).unwrap_or("");
    let repo = v
        .pointer("/repository/full_name")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(repo_hint);
    let author = v
        .pointer("/commit/author/name")
        .and_then(Value::as_str)
        .or_else(|| v.pointer("/author/login").and_then(Value::as_str))
        .unwrap_or("");
    json!({
        "repo": repo,
        "sha": sha,
        "shortSha": short_sha(sha),
        "title": title,
        "body": body,
        "date": date,
        "url": v.get("html_url").and_then(Value::as_str).unwrap_or(""),
        "author": author,
    })
}

fn commits_from_search(v: &Value) -> Vec<Value> {
    v.get("items")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(|it| commit_item(it, "")).collect())
        .unwrap_or_default()
}

static OVERVIEW_CACHE: Mutex<Option<(String, Instant, Value)>> = Mutex::new(None);
static DETAIL_CACHE: Mutex<Option<HashMap<String, (Instant, Value)>>> = Mutex::new(None);
const DETAIL_TTL: Duration = Duration::from_secs(60);

fn cache_get(key: &str) -> Option<Value> {
    let cache = DETAIL_CACHE.lock().ok()?;
    let (at, val) = cache.as_ref()?.get(key)?;
    (at.elapsed() < DETAIL_TTL).then(|| val.clone())
}

fn cache_put(key: String, val: &Value) {
    if let Ok(mut cache) = DETAIL_CACHE.lock() {
        let map = cache.get_or_insert_with(HashMap::new);
        if map.len() > 200 {
            map.clear();
        }
        map.insert(key, (Instant::now(), val.clone()));
    }
}

/// Zoznam repozitárov zoradený podľa poslednej zmeny (push alebo posledný commit autora).
pub fn overview(login: &str) -> Result<Value, String> {
    let login = login.trim();
    if !valid_login(login) {
        return Err("Neplatný GitHub login.".into());
    }
    if let Ok(cache) = OVERVIEW_CACHE.lock() {
        if let Some((key, at, val)) = cache.as_ref() {
            if key == login && at.elapsed() < CACHE_TTL {
                return Ok(val.clone());
            }
        }
    }
    let repos = gh_api("user/repos?per_page=100&sort=pushed&direction=desc")?;
    let latest = gh_api(&format!(
        "search/commits?q={}&sort=committer-date&order=desc&per_page={PER_PAGE}&page=1",
        url_encode(&format!("author:{login}"))
    ))?;
    let mut by_repo: std::collections::HashMap<String, Value> = std::collections::HashMap::new();
    if let Some(items) = latest.get("items").and_then(Value::as_array) {
        for it in items {
            let Some(full) = it.pointer("/repository/full_name").and_then(Value::as_str) else { continue };
            if full.is_empty() {
                continue;
            }
            by_repo.entry(full.to_string()).or_insert_with(|| {
                let c = commit_item(it, "");
                json!({ "title": c["title"], "date": c["date"], "sha": c["shortSha"], "url": c["url"] })
            });
        }
    }
    let mut list: Vec<Value> = repos
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|r| {
                    let full = r.get("full_name").and_then(Value::as_str)?;
                    Some(json!({
                        "fullName": full,
                        "name": r.get("name").and_then(Value::as_str).unwrap_or(full),
                        "owner": r.pointer("/owner/login").and_then(Value::as_str).unwrap_or(""),
                        "private": r.get("private").and_then(Value::as_bool).unwrap_or(false),
                        "pushedAt": r.get("pushed_at").and_then(Value::as_str).unwrap_or(""),
                        "description": r.get("description").and_then(Value::as_str).unwrap_or(""),
                        "language": r.get("language").and_then(Value::as_str).unwrap_or(""),
                        "latest": by_repo.get(full).cloned().unwrap_or(Value::Null),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    list.sort_by(|a, b| {
        let date = |r: &Value| {
            r.pointer("/latest/date")
                .and_then(Value::as_str)
                .or_else(|| r.get("pushedAt").and_then(Value::as_str))
                .unwrap_or("")
                .to_string()
        };
        date(b).cmp(&date(a))
    });
    let out = json!({
        "login": login,
        "repos": list,
        "totalCommits": latest.get("total_count"),
        "fetchedAt": now_secs(),
    });
    if let Ok(mut cache) = OVERVIEW_CACHE.lock() {
        *cache = Some((login.to_string(), Instant::now(), out.clone()));
    }
    Ok(out)
}

/// Commity jedného repozitára (autora) pre detail.
pub fn repo_commits(login: &str, repo: &str, page: u32) -> Result<Value, String> {
    if !valid_login(login) {
        return Err("Neplatný GitHub login.".into());
    }
    if !valid_repo(repo) {
        return Err("Neplatný repozitár.".into());
    }
    let page = page.clamp(1, MAX_PAGES);
    let key = format!("repo:{login}:{repo}:{page}");
    if let Some(v) = cache_get(&key) {
        return Ok(v);
    }
    // rovnaký zdroj ako prehľad: search podľa autora, nie git autora v commite
    let q = format!("repo:{repo} author:{login}");
    let v = gh_api(&format!(
        "search/commits?q={}&sort=committer-date&order=desc&per_page={PER_PAGE}&page={page}",
        url_encode(&q)
    ))?;
    let out = json!({ "repo": repo, "page": page, "commits": commits_from_search(&v) });
    cache_put(key, &out);
    Ok(out)
}

/// Fulltextové hľadanie v commitoch celého účtu (GitHub commit search).
pub fn search(login: &str, query: &str) -> Result<Value, String> {
    if !valid_login(login) {
        return Err("Neplatný GitHub login.".into());
    }
    let q = query.trim();
    if q.len() > 200 {
        return Err("Hľadaný text je príliš dlhý.".into());
    }
    let full = if q.is_empty() { format!("author:{login}") } else { format!("author:{login} {q}") };
    let key = format!("search:{login}:{q}");
    if let Some(v) = cache_get(&key) {
        return Ok(v);
    }
    let v = gh_api(&format!(
        "search/commits?q={}&sort=committer-date&order=desc&per_page={PER_PAGE}&page=1",
        url_encode(&full)
    ))?;
    let out = json!({ "totalCount": v.get("total_count"), "commits": commits_from_search(&v) });
    cache_put(key, &out);
    Ok(out)
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[tauri::command]
pub async fn github_overview(login: Option<String>) -> Result<Value, String> {
    let login = resolve_login(login)?;
    tauri::async_runtime::spawn_blocking(move || overview(&login))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn github_repo(login: Option<String>, repo: String, page: Option<u32>) -> Result<Value, String> {
    let login = resolve_login(login)?;
    tauri::async_runtime::spawn_blocking(move || repo_commits(&login, &repo, page.unwrap_or(1)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn github_search(login: Option<String>, query: String) -> Result<Value, String> {
    let login = resolve_login(login)?;
    tauri::async_runtime::spawn_blocking(move || search(&login, &query))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_a_repo_sa_validuju() {
        assert!(valid_login("my-user"));
        assert!(!valid_login(""));
        assert!(!valid_login("a/b"));
        assert!(valid_repo("my-user/my-project"));
        assert!(!valid_repo("wanderhub-cc"));
        assert!(!valid_repo("a/b/c"));
        assert!(!valid_repo("a b/c"));
    }

    #[test]
    fn commit_ma_nazov_a_telo() {
        let v = json!({
            "sha": "abcdef1234567",
            "html_url": "https://github.com/a/b/commit/abcdef1",
            "commit": {
                "message": "Fix the footer\n\nLonger explanation.",
                "author": { "name": "Ada", "date": "2026-12-05T20:00:00Z" }
            },
            "repository": { "full_name": "a/b" }
        });
        let c = commit_item(&v, "");
        assert_eq!(c["title"], "Fix the footer");
        assert_eq!(c["body"], "Longer explanation.");
        assert_eq!(c["repo"], "a/b");
        assert_eq!(c["shortSha"], "abcdef1");
        assert_eq!(c["author"], "Ada");
    }

    #[test]
    fn url_encode_zvlada_medzery_a_diakritiku() {
        assert_eq!(url_encode("author:x fix bug"), "author:x%20fix%20bug");
        assert_eq!(url_encode("ž"), "%C5%BE");
    }
}
