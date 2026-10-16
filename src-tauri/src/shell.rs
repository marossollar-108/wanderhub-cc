// Spúšťanie `claude` cez login zsh: skript, argumenty a prostredie procesu.
use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Skript je pevný; dáta idú len ako pozičné argumenty (`"$@"`), nikdy do reťazca.
/// `unset` prebehne až po načítaní login profilu, aby ho `.zprofile` neprebil.
pub const SCRIPT: &str = r#"unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR
[ -n "$WHCC_CONFIG_DIR" ] && export CLAUDE_CONFIG_DIR="$WHCC_CONFIG_DIR"
[ -n "$WHCC_API_KEY" ] && export ANTHROPIC_API_KEY="$WHCC_API_KEY"
unset WHCC_CONFIG_DIR WHCC_API_KEY
exec claude "$@""#;

/// Premenné, ktoré sa z zdedeného prostredia vždy zmažú.
pub const STRIPPED_ENV: [&str; 4] =
    ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"];

/// Celý argv pre `/bin/zsh`: `-l -c SCRIPT claude <args…>`.
pub fn zsh_argv(claude_args: &[String]) -> Vec<String> {
    let mut v = vec!["-l".to_string(), "-c".to_string(), SCRIPT.to_string(), "claude".to_string()];
    v.extend(claude_args.iter().cloned());
    v
}

/// Argumenty claude pre session: vždy `--dangerously-skip-permissions` + resume/nová.
pub fn session_args(session_id: &str, resumed: bool) -> Vec<String> {
    vec![
        "--dangerously-skip-permissions".into(),
        if resumed { "--resume".into() } else { "--session-id".into() },
        session_id.into(),
    ]
}

/// Argumenty pre prihlásenie.
pub fn login_args() -> Vec<String> {
    vec!["auth".into(), "login".into()]
}

/// Prostredie procesu: zdedené bez auth premenných + WHCC_* podľa režimu.
/// `CLAUDECODE` a ostatné `CLAUDE_*` sa nechávajú tak, ako sú.
pub fn build_env<I>(base: I, home: &Path, config_dir: Option<&Path>, api_key: Option<&str>) -> BTreeMap<String, String>
where
    I: IntoIterator<Item = (String, String)>,
{
    let mut env: BTreeMap<String, String> = base.into_iter().collect();
    for k in STRIPPED_ENV {
        env.remove(k);
    }
    env.remove("WHCC_CONFIG_DIR");
    env.remove("WHCC_API_KEY");
    if let Some(d) = config_dir {
        env.insert("WHCC_CONFIG_DIR".into(), d.to_string_lossy().into_owned());
    }
    if let Some(k) = api_key {
        env.insert("WHCC_API_KEY".into(), k.to_string());
    }
    env.insert("TERM".into(), "xterm-256color".into());
    env.insert("COLORTERM".into(), "truecolor".into());
    env.entry("LANG".into()).or_insert_with(|| "en_US.UTF-8".into());

    // PATH doplnený o bežné miesta (appka spustená z Findera má minimálny PATH)
    let mut parts: Vec<String> = env
        .get("PATH")
        .map(|p| p.split(':').filter(|s| !s.is_empty()).map(String::from).collect())
        .unwrap_or_default();
    for extra in [
        home.join(".local/bin").to_string_lossy().into_owned(),
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
    ] {
        if !parts.contains(&extra) {
            parts.push(extra);
        }
    }
    env.insert("PATH".into(), parts.join(":"));
    env
}

/// Spustí `claude <args>` cez rovnaký zsh skript, počká (limit) a vráti spojený výstup.
pub fn run_claude_capture(
    claude_args: &[String],
    env: &BTreeMap<String, String>,
    timeout: Duration,
) -> Result<(String, bool), String> {
    let mut child = Command::new("/bin/zsh")
        .args(zsh_argv(claude_args))
        .env_clear()
        .envs(env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Nepodarilo sa spustiť claude: {e}"))?;
    let mut out = child.stdout.take().unwrap();
    let mut err = child.stderr.take().unwrap();
    let t_out = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = out.read_to_string(&mut s);
        s
    });
    let t_err = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = err.read_to_string(&mut s);
        s
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) if start.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("claude neodpovedal včas.".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(e) => return Err(format!("Chyba pri čakaní na claude: {e}")),
        }
    };
    let o = t_out.join().unwrap_or_default();
    let e = t_err.join().unwrap_or_default();
    let text = [o.trim_end(), e.trim_end()].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join("\n");
    Ok((text, status.success()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Vec<(String, String)> {
        [
            ("ANTHROPIC_API_KEY", "zly"),
            ("ANTHROPIC_AUTH_TOKEN", "zly"),
            ("CLAUDE_CODE_OAUTH_TOKEN", "zly"),
            ("CLAUDE_CONFIG_DIR", "/zly"),
            ("CLAUDECODE", "1"),
            ("CLAUDE_CODE_ENTRYPOINT", "cli"),
            ("PATH", "/usr/bin:/opt/homebrew/bin"),
        ]
        .iter()
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .collect()
    }

    #[test]
    fn env_rezim_main() {
        let e = build_env(base(), Path::new("/h"), None, None);
        for k in STRIPPED_ENV {
            assert!(!e.contains_key(k), "{k}");
        }
        assert!(!e.contains_key("WHCC_CONFIG_DIR") && !e.contains_key("WHCC_API_KEY"));
        assert_eq!(e["CLAUDECODE"], "1");
        assert_eq!(e["CLAUDE_CODE_ENTRYPOINT"], "cli");
        assert_eq!(e["TERM"], "xterm-256color");
        assert_eq!(e["COLORTERM"], "truecolor");
        assert_eq!(e["LANG"], "en_US.UTF-8");
        assert_eq!(e["PATH"], "/usr/bin:/opt/homebrew/bin:/h/.local/bin:/usr/local/bin");
    }

    #[test]
    fn env_subscription_a_api_key() {
        let e = build_env(base(), Path::new("/h"), Some(Path::new("/d/claude")), None);
        assert_eq!(e["WHCC_CONFIG_DIR"], "/d/claude");
        assert!(!e.contains_key("WHCC_API_KEY") && !e.contains_key("ANTHROPIC_API_KEY"));
        let e = build_env(base(), Path::new("/h"), Some(Path::new("/d/claude")), Some("sk-x"));
        assert_eq!(e["WHCC_API_KEY"], "sk-x");
        assert!(!e.contains_key("ANTHROPIC_API_KEY"));
    }

    #[test]
    fn lang_sa_neprepisuje() {
        let mut b = base();
        b.push(("LANG".into(), "sk_SK.UTF-8".into()));
        assert_eq!(build_env(b, Path::new("/h"), None, None)["LANG"], "sk_SK.UTF-8");
    }

    #[test]
    fn argv() {
        let a = zsh_argv(&session_args("abc", false));
        assert_eq!(&a[..4], &["-l", "-c", SCRIPT, "claude"]);
        assert_eq!(&a[4..], &["--dangerously-skip-permissions", "--session-id", "abc"]);
        assert_eq!(&zsh_argv(&session_args("abc", true))[5..], &["--resume", "abc"]);
        assert_eq!(&zsh_argv(&login_args())[4..], &["auth", "login"]);
    }
}
