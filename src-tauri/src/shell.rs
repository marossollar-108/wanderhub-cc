// Spúšťanie `claude` cez login shell (macOS zsh, Linux $SHELL/bash): skript, argumenty a prostredie procesu.
use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Skript je pevný; dáta idú len ako pozičné argumenty (`"$@"`), nikdy do reťazca.
/// `unset` prebehne až po načítaní login profilu, aby ho `.zprofile` neprebil.
/// DeepSeek: premenné z návodu api-docs.deepseek.com/quick_start/agent_integrations/claude_code
/// (overené 31. 10. 2026). Exportujú sa až tu, aby ich login profil nemohol prebiť.
/// Grok: Anthropic-kompatibilný endpoint xAI (`https://api.x.ai`, Claude Code sám pripája
/// `/v1/messages`), kľúč ide ako Bearer v `ANTHROPIC_AUTH_TOKEN` (overené 14. 11. 2026).
/// OpenUncensored: Anthropic Messages API na `https://api.openuncensored.com` (rovnaký vzor ako
/// DeepSeek, bez lokálneho proxy; kľúč `ou-…` ako Bearer v `ANTHROPIC_AUTH_TOKEN`).
/// `CC_NEW=1`: spúšťače hľadajú konverzáciu v `~/.claude/projects` a `claude --continue` by
/// v oddelenom priečinku DeepSeeku, Groku či OpenUncensoredu skončil chybou, že konverzáciu nenašiel.
/// Bez kľúča sa zdedené smerovanie na cloudové režimy zmaže: appka spustená z ich tabu by inak
/// poslala bežné session na ich servery. Vlastná proxy v `ANTHROPIC_BASE_URL` ostáva.
macro_rules! script_prolog {
    () => {
        r#"unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR
[ -n "$WHCC_CONFIG_DIR" ] && export CLAUDE_CONFIG_DIR="$WHCC_CONFIG_DIR"
[ -n "$WHCC_API_KEY" ] && export ANTHROPIC_API_KEY="$WHCC_API_KEY"
if [ -n "$WHCC_DEEPSEEK_KEY" ]; then
  export ANTHROPIC_AUTH_TOKEN="$WHCC_DEEPSEEK_KEY" ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic
  export ANTHROPIC_MODEL="$WHCC_DEEPSEEK_MODEL" ANTHROPIC_DEFAULT_OPUS_MODEL="$WHCC_DEEPSEEK_MODEL"
  export ANTHROPIC_DEFAULT_SONNET_MODEL="$WHCC_DEEPSEEK_MODEL"
  export ANTHROPIC_DEFAULT_HAIKU_MODEL=deepseek-flash CLAUDE_CODE_SUBAGENT_MODEL=deepseek-flash
  export CLAUDE_CODE_EFFORT_LEVEL=max CLAUDE_CODE_AUTO_COMPACT_WINDOW=786432 CC_NEW=1
elif [ -n "$WHCC_GROK_KEY" ]; then
  export ANTHROPIC_AUTH_TOKEN="$WHCC_GROK_KEY" ANTHROPIC_BASE_URL=https://api.x.ai
  export ANTHROPIC_MODEL="$WHCC_GROK_MODEL" ANTHROPIC_DEFAULT_OPUS_MODEL="$WHCC_GROK_MODEL"
  export ANTHROPIC_DEFAULT_SONNET_MODEL="$WHCC_GROK_MODEL" ANTHROPIC_DEFAULT_HAIKU_MODEL="$WHCC_GROK_MODEL"
  export CLAUDE_CODE_SUBAGENT_MODEL="$WHCC_GROK_MODEL"
  export CLAUDE_CODE_MAX_CONTEXT_TOKENS="$WHCC_GROK_CONTEXT"
  export CLAUDE_CODE_AUTO_COMPACT_WINDOW="$WHCC_GROK_AUTOCOMPACT"
  export CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1 CC_NEW=1
  # xAI neprijíma rolu "system" v messages (400 Invalid message role). Lokálny proxy
  # ju presunie do top-level `system`; bez node/curl sa ide priamo na api.x.ai.
  GROK_CFG="$WHCC_CONFIG_DIR"
  if [ -n "$GROK_CFG" ] && [ -f "$GROK_CFG/grok-proxy.cjs" ] && command -v node >/dev/null 2>&1 && command -v curl >/dev/null 2>&1; then
    GROK_STATE="$GROK_CFG/grok-proxy.port"
    GROK_PORT=""
    if [ -f "$GROK_STATE" ]; then
      GROK_P=$(cat "$GROK_STATE" 2>/dev/null)
      if [ -n "$GROK_P" ] && curl -sf -m 1 "http://127.0.0.1:$GROK_P/__health" 2>/dev/null | grep -q grok-proxy; then GROK_PORT="$GROK_P"; fi
    fi
    if [ -z "$GROK_PORT" ]; then
      rm -f "$GROK_STATE"
      GROK_PROXY_PORT=0 GROK_PROXY_STATE="$GROK_STATE" GROK_PROXY_LOG="$GROK_CFG/grok-proxy.log" nohup node "$GROK_CFG/grok-proxy.cjs" >>"$GROK_CFG/grok-proxy.log" 2>&1 &
      GROK_I=0
      while [ "$GROK_I" -lt 20 ] && [ ! -s "$GROK_STATE" ]; do sleep 0.1; GROK_I=$((GROK_I + 1)); done
      GROK_P=$(cat "$GROK_STATE" 2>/dev/null)
      if [ -n "$GROK_P" ] && curl -sf -m 1 "http://127.0.0.1:$GROK_P/__health" 2>/dev/null | grep -q grok-proxy; then GROK_PORT="$GROK_P"; fi
    fi
    if [ -n "$GROK_PORT" ]; then export ANTHROPIC_BASE_URL="http://127.0.0.1:$GROK_PORT"; fi
    unset GROK_CFG GROK_STATE GROK_PORT GROK_P GROK_I
  fi
elif [ -n "$WHCC_OU_KEY" ]; then
  export ANTHROPIC_AUTH_TOKEN="$WHCC_OU_KEY" ANTHROPIC_BASE_URL=https://api.openuncensored.com
  export ANTHROPIC_MODEL="$WHCC_OU_MODEL" ANTHROPIC_DEFAULT_OPUS_MODEL="$WHCC_OU_MODEL"
  export ANTHROPIC_DEFAULT_SONNET_MODEL="$WHCC_OU_MODEL" ANTHROPIC_DEFAULT_HAIKU_MODEL="$WHCC_OU_MODEL"
  export CLAUDE_CODE_SUBAGENT_MODEL="$WHCC_OU_MODEL"
  export CLAUDE_CODE_MAX_CONTEXT_TOKENS="$WHCC_OU_CONTEXT"
  export CLAUDE_CODE_AUTO_COMPACT_WINDOW="$WHCC_OU_AUTOCOMPACT"
  export CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1 CC_NEW=1
else
  case "$ANTHROPIC_BASE_URL" in
    *api.deepseek.com*)
      unset ANTHROPIC_BASE_URL ANTHROPIC_MODEL ANTHROPIC_DEFAULT_OPUS_MODEL ANTHROPIC_DEFAULT_SONNET_MODEL
      unset ANTHROPIC_DEFAULT_HAIKU_MODEL CLAUDE_CODE_SUBAGENT_MODEL CLAUDE_CODE_EFFORT_LEVEL CC_NEW
      ;;
    *api.x.ai*)
      unset ANTHROPIC_BASE_URL ANTHROPIC_MODEL ANTHROPIC_DEFAULT_OPUS_MODEL ANTHROPIC_DEFAULT_SONNET_MODEL
      unset ANTHROPIC_DEFAULT_HAIKU_MODEL CLAUDE_CODE_SUBAGENT_MODEL CLAUDE_CODE_MAX_CONTEXT_TOKENS
      unset CLAUDE_CODE_AUTO_COMPACT_WINDOW CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS CC_NEW
      ;;
    *api.openuncensored.com*)
      unset ANTHROPIC_BASE_URL ANTHROPIC_MODEL ANTHROPIC_DEFAULT_OPUS_MODEL ANTHROPIC_DEFAULT_SONNET_MODEL
      unset ANTHROPIC_DEFAULT_HAIKU_MODEL CLAUDE_CODE_SUBAGENT_MODEL CLAUDE_CODE_MAX_CONTEXT_TOKENS
      unset CLAUDE_CODE_AUTO_COMPACT_WINDOW CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS CC_NEW
      ;;
  esac
fi
unset WHCC_CONFIG_DIR WHCC_API_KEY WHCC_DEEPSEEK_KEY WHCC_DEEPSEEK_MODEL
unset WHCC_GROK_KEY WHCC_GROK_MODEL WHCC_GROK_CONTEXT WHCC_GROK_AUTOCOMPACT
unset WHCC_OU_KEY WHCC_OU_MODEL WHCC_OU_CONTEXT WHCC_OU_AUTOCOMPACT
"#
    };
}

pub const SCRIPT: &str = concat!(script_prolog!(), r#"exec claude "$@""#);

/// Rovnaký prológ ako SCRIPT, na konci spustí skript spúšťača: `launcher <cesta> <args…>`.
pub const SCRIPT_LAUNCHER: &str = concat!(script_prolog!(), r#"exec /bin/bash "$@""#);

/// Premenné, ktoré sa z zdedeného prostredia vždy zmažú.
pub const STRIPPED_ENV: [&str; 4] =
    ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"];

/// Linux: `$SHELL`, ak je neprázdny a súbor existuje, inak `/bin/bash`.
/// Existencia sa injektuje, aby sa dala logika testovať aj mimo Linuxu.
pub fn choose_shell(shell_env: Option<&str>, exists: impl Fn(&Path) -> bool) -> String {
    // SCRIPT je POSIX — fish, nu a pod. by ho nespustili, preto len známe POSIX shelly
    const POSIX: [&str; 6] = ["bash", "zsh", "sh", "dash", "ksh", "mksh"];
    match shell_env.map(str::trim) {
        Some(sh)
            if !sh.is_empty()
                && exists(Path::new(sh))
                && Path::new(sh).file_name().and_then(|n| n.to_str()).is_some_and(|n| POSIX.contains(&n)) =>
        {
            sh.to_string()
        }
        _ => "/bin/bash".into(),
    }
}

/// Shell, cez ktorý beží SCRIPT: na macOS vždy `/bin/zsh`, na Linuxe viď `choose_shell`.
pub fn login_shell() -> String {
    #[cfg(target_os = "macos")]
    {
        "/bin/zsh".into()
    }
    #[cfg(not(target_os = "macos"))]
    {
        choose_shell(std::env::var("SHELL").ok().as_deref(), |p| p.exists())
    }
}

/// Shell pre čistú shell session: `$SHELL`, ak je to absolútna cesta k existujúcemu súboru,
/// inak `login_shell()`. Na rozdiel od `choose_shell` tu nie je obmedzenie na POSIX shelly —
/// nespúšťa sa žiadny skript (len `-l`), takže fish ani nu nie sú problém.
pub fn user_shell() -> String {
    choose_user_shell(std::env::var("SHELL").ok().as_deref(), |p| p.is_file(), login_shell)
}

/// Testovateľná časť `user_shell`: `$SHELL` sa použije len ako absolútna cesta k existujúcemu súboru.
pub fn choose_user_shell(
    shell_env: Option<&str>,
    exists: impl Fn(&Path) -> bool,
    fallback: impl Fn() -> String,
) -> String {
    match shell_env.map(str::trim) {
        Some(sh) if !sh.is_empty() && Path::new(sh).is_absolute() && exists(Path::new(sh)) => sh.to_string(),
        _ => fallback(),
    }
}

/// Doplnky PATH: macOS (Homebrew) alebo Linux (npm global), vždy `~/.local/bin` a `/usr/local/bin`.
pub fn path_extras(home: &Path, linux: bool) -> Vec<String> {
    let s = |p: std::path::PathBuf| p.to_string_lossy().into_owned();
    if linux {
        vec![s(home.join(".local/bin")), s(home.join(".npm-global/bin")), "/usr/local/bin".into()]
    } else {
        vec![s(home.join(".local/bin")), "/opt/homebrew/bin".into(), "/usr/local/bin".into()]
    }
}

/// Celý argv pre login shell: `-l -c SCRIPT claude <args…>`.
pub fn zsh_argv(claude_args: &[String]) -> Vec<String> {
    let mut v = vec!["-l".to_string(), "-c".to_string(), SCRIPT.to_string(), "claude".to_string()];
    v.extend(claude_args.iter().cloned());
    v
}

/// Celý argv pre spúšťač: `-l -c SCRIPT_LAUNCHER launcher <cesta> <args…>`.
pub fn launcher_argv(script: &str, args: &[String]) -> Vec<String> {
    let mut v = vec!["-l".to_string(), "-c".to_string(), SCRIPT_LAUNCHER.to_string(), "launcher".to_string(), script.to_string()];
    v.extend(args.iter().cloned());
    v
}

/// Celý argv čistej shell session: len `-l`, žiadny `-c` a žiadny skript.
pub fn shell_argv() -> Vec<String> {
    vec!["-l".to_string()]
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
    for k in [
        "WHCC_CONFIG_DIR",
        "WHCC_API_KEY",
        "WHCC_DEEPSEEK_KEY",
        "WHCC_DEEPSEEK_MODEL",
        "WHCC_GROK_KEY",
        "WHCC_GROK_MODEL",
        "WHCC_GROK_CONTEXT",
        "WHCC_GROK_AUTOCOMPACT",
        "WHCC_OU_KEY",
        "WHCC_OU_MODEL",
        "WHCC_OU_CONTEXT",
        "WHCC_OU_AUTOCOMPACT",
    ] {
        env.remove(k);
    }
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
    for extra in path_extras(home, cfg!(target_os = "linux")) {
        if !parts.contains(&extra) {
            parts.push(extra);
        }
    }
    env.insert("PATH".into(), parts.join(":"));
    env
}

/// `ANTHROPIC_*` premenné, ktoré exportuje prológ skriptu pre cloudové režimy (DeepSeek, Grok,
/// OpenUncensored).
const MODE_ANTHROPIC_ENV: [&str; 5] = [
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
];

/// Premenné, ktoré okrem `ANTHROPIC_*` exportuje prológ pre Grok a OpenUncensored (model
/// subagentov, okno kontextu a bety, ktoré ich endpointy nemajú).
const CLOUD_EXTRA_ENV: [&str; 4] = [
    "CLAUDE_CODE_SUBAGENT_MODEL",
    "CLAUDE_CODE_MAX_CONTEXT_TOKENS",
    "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS",
    "CC_NEW",
];

/// Prostredie čistej shell session: rovnaká hygiena ako `build_env`, ale bez `WHCC_*`,
/// bez autocompact okna a bez smerovania cloudových režimov — shell nie je Claude Code session.
pub fn build_shell_env<I>(base: I, home: &Path) -> BTreeMap<String, String>
where
    I: IntoIterator<Item = (String, String)>,
{
    let mut env = build_env(base, home, None, None);
    // okno nastavuje appka len claude session, zdedené nemá v shelle čo robiť
    env.remove("CLAUDE_CODE_AUTO_COMPACT_WINDOW");
    // appka spustená z cloudovej session by inak poslala shell na cudzie servery;
    // vlastná proxy používateľa (iná než ich) ostáva
    if env.get("ANTHROPIC_BASE_URL").is_some_and(|u| u.contains("api.deepseek.com")) {
        for k in MODE_ANTHROPIC_ENV {
            env.remove(k);
        }
    }
    for host in ["api.x.ai", "api.openuncensored.com"] {
        if env.get("ANTHROPIC_BASE_URL").is_some_and(|u| u.contains(host)) {
            for k in MODE_ANTHROPIC_ENV.into_iter().chain(CLOUD_EXTRA_ENV) {
                env.remove(k);
            }
        }
    }
    env
}

/// Režim DeepSeek: kľúč a model pre prológ skriptu. `[1m]` zapína v Claude Code okno 1M tokenov,
/// do API ide model bez tejto prípony. Hodnota sa skladá tu, lebo v zsh by `$X[1m]` bol index.
pub fn add_deepseek_env(env: &mut BTreeMap<String, String>, key: &str, model: &str) {
    env.insert("WHCC_DEEPSEEK_KEY".into(), key.to_string());
    env.insert("WHCC_DEEPSEEK_MODEL".into(), format!("{model}[1m]"));
}

/// Režim Grok: kľúč, model a jeho okná pre prológ skriptu. Model ide do API bez prípony
/// (na rozdiel od DeepSeeku sa neznačí `[1m]`), okno kontextu a autocompact sa líšia podľa modelu.
pub fn add_grok_env(
    env: &mut BTreeMap<String, String>,
    key: &str,
    model: &str,
    context: &str,
    autocompact: &str,
) {
    env.insert("WHCC_GROK_KEY".into(), key.to_string());
    env.insert("WHCC_GROK_MODEL".into(), model.to_string());
    env.insert("WHCC_GROK_CONTEXT".into(), context.to_string());
    env.insert("WHCC_GROK_AUTOCOMPACT".into(), autocompact.to_string());
}

/// Režim OpenUncensored: kľúč, model a jeho okná pre prológ skriptu (rovnaký vzor ako Grok,
/// ale bez lokálneho proxy — endpoint hovorí Anthropic Messages natívne).
pub fn add_openuncensored_env(
    env: &mut BTreeMap<String, String>,
    key: &str,
    model: &str,
    context: &str,
    autocompact: &str,
) {
    env.insert("WHCC_OU_KEY".into(), key.to_string());
    env.insert("WHCC_OU_MODEL".into(), model.to_string());
    env.insert("WHCC_OU_CONTEXT".into(), context.to_string());
    env.insert("WHCC_OU_AUTOCOMPACT".into(), autocompact.to_string());
}

/// Spustí `claude <args>` cez rovnaký zsh skript, počká (limit) a vráti spojený výstup.
pub fn run_claude_capture(
    claude_args: &[String],
    env: &BTreeMap<String, String>,
    timeout: Duration,
) -> Result<(String, bool), String> {
    let mut child = Command::new(login_shell())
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
        #[cfg(target_os = "macos")]
        assert_eq!(e["PATH"], "/usr/bin:/opt/homebrew/bin:/h/.local/bin:/usr/local/bin");
        #[cfg(target_os = "linux")]
        assert_eq!(e["PATH"], "/usr/bin:/opt/homebrew/bin:/h/.local/bin:/h/.npm-global/bin:/usr/local/bin");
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
    fn env_deepseek() {
        let mut e = build_env(base(), Path::new("/h"), Some(Path::new("/d/claude-deepseek")), None);
        add_deepseek_env(&mut e, "sk-ds", "deepseek-v4-pro");
        assert_eq!(e["WHCC_DEEPSEEK_KEY"], "sk-ds");
        assert_eq!(e["WHCC_DEEPSEEK_MODEL"], "deepseek-v4-pro[1m]");
        assert!(!e.contains_key("WHCC_API_KEY") && !e.contains_key("ANTHROPIC_AUTH_TOKEN"));
    }

    #[test]
    fn env_grok() {
        let mut e = build_env(base(), Path::new("/h"), Some(Path::new("/d/claude-grok")), None);
        add_grok_env(&mut e, "sk-grok", "grok-4.7", "500000", "393216");
        assert_eq!(e["WHCC_GROK_KEY"], "sk-grok");
        assert_eq!(e["WHCC_GROK_MODEL"], "grok-4.7");
        assert_eq!(e["WHCC_GROK_CONTEXT"], "500000");
        assert_eq!(e["WHCC_GROK_AUTOCOMPACT"], "393216");
        assert!(!e.contains_key("WHCC_API_KEY") && !e.contains_key("ANTHROPIC_AUTH_TOKEN"));
        assert!(!e.contains_key("ANTHROPIC_BASE_URL"));
    }

    #[test]
    fn env_openuncensored() {
        let mut e = build_env(base(), Path::new("/h"), Some(Path::new("/d/claude-openuncensored")), None);
        add_openuncensored_env(&mut e, "ou-abc", "deepseek-v4.1-flash-1214-uncensored", "1000000", "786432");
        assert_eq!(e["WHCC_OU_KEY"], "ou-abc");
        assert_eq!(e["WHCC_OU_MODEL"], "deepseek-v4.1-flash-1214-uncensored");
        assert_eq!(e["WHCC_OU_CONTEXT"], "1000000");
        assert_eq!(e["WHCC_OU_AUTOCOMPACT"], "786432");
        assert!(!e.contains_key("WHCC_API_KEY") && !e.contains_key("ANTHROPIC_AUTH_TOKEN"));
        assert!(!e.contains_key("ANTHROPIC_BASE_URL"));
    }

    #[test]
    fn zdedene_whcc_premenne_sa_mazu() {
        let mut b = base();
        for k in [
            "WHCC_DEEPSEEK_KEY",
            "WHCC_DEEPSEEK_MODEL",
            "WHCC_GROK_KEY",
            "WHCC_GROK_MODEL",
            "WHCC_GROK_CONTEXT",
            "WHCC_GROK_AUTOCOMPACT",
            "WHCC_OU_KEY",
            "WHCC_OU_MODEL",
            "WHCC_OU_CONTEXT",
            "WHCC_OU_AUTOCOMPACT",
        ] {
            b.push((k.into(), "zly".into()));
        }
        let e = build_env(b, Path::new("/h"), None, None);
        for k in [
            "WHCC_DEEPSEEK_KEY",
            "WHCC_DEEPSEEK_MODEL",
            "WHCC_GROK_KEY",
            "WHCC_GROK_MODEL",
            "WHCC_GROK_CONTEXT",
            "WHCC_GROK_AUTOCOMPACT",
            "WHCC_OU_KEY",
            "WHCC_OU_MODEL",
            "WHCC_OU_CONTEXT",
            "WHCC_OU_AUTOCOMPACT",
        ] {
            assert!(!e.contains_key(k), "{k}");
        }
    }

    /// Spustí SCRIPT naozaj: `claude` je tu skript, ktorý vypíše svoje prostredie.
    #[cfg(unix)]
    fn script_env(
        sh: &str,
        add: impl FnOnce(&mut BTreeMap<String, String>),
        inherited: &[(&str, &str)],
    ) -> Option<String> {
        use std::os::unix::fs::PermissionsExt;
        if !Path::new(sh).exists() {
            return None;
        }
        let d = std::env::temp_dir().join(format!("whcc-t-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        let stub = d.join("claude");
        std::fs::write(&stub, "#!/bin/sh\nenv\n").unwrap();
        std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut env = BTreeMap::new();
        env.insert("PATH".to_string(), format!("{}:/usr/bin:/bin", d.display()));
        env.extend(inherited.iter().map(|(k, v)| (k.to_string(), v.to_string())));
        add(&mut env);
        let out = Command::new(sh).args(["-c", SCRIPT, "claude"]).env_clear().envs(&env).output().unwrap();
        std::fs::remove_dir_all(&d).unwrap();
        assert!(out.status.success(), "{sh}: {}", String::from_utf8_lossy(&out.stderr));
        Some(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    #[cfg(unix)]
    fn claude_env(sh: &str, deepseek: bool, inherited: &[(&str, &str)]) -> Option<String> {
        script_env(sh, |e| if deepseek { add_deepseek_env(e, "sk-ds", "deepseek-flash") }, inherited)
    }

    #[cfg(unix)]
    fn grok_env(sh: &str, inherited: &[(&str, &str)]) -> Option<String> {
        script_env(sh, |e| add_grok_env(e, "sk-grok", "grok-4.7", "500000", "393216"), inherited)
    }

    #[cfg(unix)]
    fn openuncensored_env(sh: &str, inherited: &[(&str, &str)]) -> Option<String> {
        script_env(
            sh,
            |e| add_openuncensored_env(e, "ou-abc", "deepseek-v4.1-flash-1214-uncensored", "1000000", "786432"),
            inherited,
        )
    }

    #[cfg(unix)]
    #[test]
    fn script_exportuje_deepseek_v_kazdom_shelli() {
        let mut ran = 0;
        for sh in ["/bin/sh", "/bin/bash", "/bin/zsh", "/usr/bin/zsh"] {
            let Some(out) = claude_env(sh, true, &[("ANTHROPIC_BASE_URL", "http://cudzi")]) else { continue };
            ran += 1;
            for line in [
                "ANTHROPIC_AUTH_TOKEN=sk-ds",
                "ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic",
                "ANTHROPIC_MODEL=deepseek-flash[1m]",
                "ANTHROPIC_DEFAULT_OPUS_MODEL=deepseek-flash[1m]",
                "ANTHROPIC_DEFAULT_SONNET_MODEL=deepseek-flash[1m]",
                "ANTHROPIC_DEFAULT_HAIKU_MODEL=deepseek-flash",
                "CLAUDE_CODE_SUBAGENT_MODEL=deepseek-flash",
                "CLAUDE_CODE_EFFORT_LEVEL=max",
                "CLAUDE_CODE_AUTO_COMPACT_WINDOW=786432",
                "CC_NEW=1",
            ] {
                assert!(out.lines().any(|l| l == line), "{sh}: chýba {line}\n{out}");
            }
            assert!(!out.contains("WHCC_"), "{sh}: pomocné premenné nesmú ísť do claude\n{out}");
        }
        assert!(ran > 0);
    }

    #[cfg(unix)]
    #[test]
    fn script_exportuje_grok_v_kazdom_shelli() {
        let mut ran = 0;
        for sh in ["/bin/sh", "/bin/bash", "/bin/zsh", "/usr/bin/zsh"] {
            let Some(out) = grok_env(sh, &[("ANTHROPIC_BASE_URL", "http://cudzi")]) else { continue };
            ran += 1;
            for line in [
                "ANTHROPIC_AUTH_TOKEN=sk-grok",
                "ANTHROPIC_BASE_URL=https://api.x.ai",
                "ANTHROPIC_MODEL=grok-4.7",
                "ANTHROPIC_DEFAULT_OPUS_MODEL=grok-4.7",
                "ANTHROPIC_DEFAULT_SONNET_MODEL=grok-4.7",
                "ANTHROPIC_DEFAULT_HAIKU_MODEL=grok-4.7",
                "CLAUDE_CODE_SUBAGENT_MODEL=grok-4.7",
                "CLAUDE_CODE_MAX_CONTEXT_TOKENS=500000",
                "CLAUDE_CODE_AUTO_COMPACT_WINDOW=393216",
                "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1",
                "CC_NEW=1",
            ] {
                assert!(out.lines().any(|l| l == line), "{sh}: chýba {line}\n{out}");
            }
            // model Groku sa neznačí príponou `[1m]` a DeepSeek smerovanie sa neobjaví
            assert!(!out.contains("[1m]") && !out.contains("api.deepseek.com"), "{sh}\n{out}");
            assert!(!out.contains("WHCC_"), "{sh}: pomocné premenné nesmú ísť do claude\n{out}");
        }
        assert!(ran > 0);
    }

    #[cfg(unix)]
    #[test]
    fn script_exportuje_openuncensored_v_kazdom_shelli() {
        let mut ran = 0;
        for sh in ["/bin/sh", "/bin/bash", "/bin/zsh", "/usr/bin/zsh"] {
            let Some(out) = openuncensored_env(sh, &[("ANTHROPIC_BASE_URL", "http://cudzi")]) else { continue };
            ran += 1;
            for line in [
                "ANTHROPIC_AUTH_TOKEN=ou-abc",
                "ANTHROPIC_BASE_URL=https://api.openuncensored.com",
                "ANTHROPIC_MODEL=deepseek-v4.1-flash-1214-uncensored",
                "ANTHROPIC_DEFAULT_OPUS_MODEL=deepseek-v4.1-flash-1214-uncensored",
                "ANTHROPIC_DEFAULT_SONNET_MODEL=deepseek-v4.1-flash-1214-uncensored",
                "ANTHROPIC_DEFAULT_HAIKU_MODEL=deepseek-v4.1-flash-1214-uncensored",
                "CLAUDE_CODE_SUBAGENT_MODEL=deepseek-v4.1-flash-1214-uncensored",
                "CLAUDE_CODE_MAX_CONTEXT_TOKENS=1000000",
                "CLAUDE_CODE_AUTO_COMPACT_WINDOW=786432",
                "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1",
                "CC_NEW=1",
            ] {
                assert!(out.lines().any(|l| l == line), "{sh}: chýba {line}\n{out}");
            }
            assert!(!out.contains("[1m]") && !out.contains("api.deepseek.com"), "{sh}\n{out}");
            assert!(!out.contains("WHCC_"), "{sh}: pomocné premenné nesmú ísť do claude\n{out}");
        }
        assert!(ran > 0);
    }

    #[cfg(unix)]
    #[test]
    fn bez_deepseek_kluca_sa_nic_neexportuje() {
        let out = claude_env("/bin/sh", false, &[("ANTHROPIC_BASE_URL", "http://cudzi")]).unwrap();
        assert!(!out.contains("ANTHROPIC_AUTH_TOKEN") && !out.contains("ANTHROPIC_MODEL"));
        assert!(!out.contains("api.deepseek.com"));
        assert!(out.lines().any(|l| l == "ANTHROPIC_BASE_URL=http://cudzi"), "vlastná proxy ostáva\n{out}");
    }

    #[cfg(unix)]
    #[test]
    fn zdedeny_deepseek_sa_v_beznom_rezime_zmaze() {
        let inherited = [
            ("ANTHROPIC_BASE_URL", "https://api.deepseek.com/anthropic"),
            ("ANTHROPIC_MODEL", "deepseek-flash[1m]"),
            ("ANTHROPIC_DEFAULT_OPUS_MODEL", "deepseek-flash[1m]"),
            ("ANTHROPIC_DEFAULT_SONNET_MODEL", "deepseek-flash[1m]"),
            ("ANTHROPIC_DEFAULT_HAIKU_MODEL", "deepseek-flash"),
            ("CLAUDE_CODE_SUBAGENT_MODEL", "deepseek-flash"),
            ("CLAUDE_CODE_EFFORT_LEVEL", "max"),
            ("CC_NEW", "1"),
        ];
        let mut ran = 0;
        for sh in ["/bin/sh", "/bin/bash", "/bin/zsh", "/usr/bin/zsh"] {
            let Some(out) = claude_env(sh, false, &inherited) else { continue };
            ran += 1;
            for (name, _) in inherited {
                let prefix = format!("{name}=");
                assert!(!out.lines().any(|l| l.starts_with(&prefix)), "{sh}: ostalo {name}\n{out}");
            }
        }
        assert!(ran > 0);
    }

    #[cfg(unix)]
    #[test]
    fn zdedene_grok_smerovanie_sa_v_beznom_rezime_zmaze() {
        let inherited = [
            ("ANTHROPIC_BASE_URL", "https://api.x.ai"),
            ("ANTHROPIC_MODEL", "grok-4.7"),
            ("ANTHROPIC_DEFAULT_OPUS_MODEL", "grok-4.7"),
            ("ANTHROPIC_DEFAULT_SONNET_MODEL", "grok-4.7"),
            ("ANTHROPIC_DEFAULT_HAIKU_MODEL", "grok-4.7"),
            ("CLAUDE_CODE_SUBAGENT_MODEL", "grok-4.7"),
            ("CLAUDE_CODE_MAX_CONTEXT_TOKENS", "500000"),
            ("CLAUDE_CODE_AUTO_COMPACT_WINDOW", "393216"),
            ("CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS", "1"),
            ("CC_NEW", "1"),
        ];
        let mut ran = 0;
        for sh in ["/bin/sh", "/bin/bash", "/bin/zsh", "/usr/bin/zsh"] {
            let Some(out) = claude_env(sh, false, &inherited) else { continue };
            ran += 1;
            for (name, _) in inherited {
                let prefix = format!("{name}=");
                assert!(!out.lines().any(|l| l.starts_with(&prefix)), "{sh}: ostalo {name}\n{out}");
            }
        }
        assert!(ran > 0);
    }

    #[cfg(unix)]
    #[test]
    fn zdedene_openuncensored_smerovanie_sa_v_beznom_rezime_zmaze() {
        let inherited = [
            ("ANTHROPIC_BASE_URL", "https://api.openuncensored.com"),
            ("ANTHROPIC_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("ANTHROPIC_DEFAULT_OPUS_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("ANTHROPIC_DEFAULT_SONNET_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("ANTHROPIC_DEFAULT_HAIKU_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("CLAUDE_CODE_SUBAGENT_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("CLAUDE_CODE_MAX_CONTEXT_TOKENS", "1000000"),
            ("CLAUDE_CODE_AUTO_COMPACT_WINDOW", "786432"),
            ("CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS", "1"),
            ("CC_NEW", "1"),
        ];
        let mut ran = 0;
        for sh in ["/bin/sh", "/bin/bash", "/bin/zsh", "/usr/bin/zsh"] {
            let Some(out) = claude_env(sh, false, &inherited) else { continue };
            ran += 1;
            for (name, _) in inherited {
                let prefix = format!("{name}=");
                assert!(!out.lines().any(|l| l.starts_with(&prefix)), "{sh}: ostalo {name}\n{out}");
            }
        }
        assert!(ran > 0);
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

    #[test]
    fn argv_launcher() {
        assert!(SCRIPT.starts_with("unset ANTHROPIC_API_KEY") && SCRIPT.ends_with("exec claude \"$@\""));
        assert!(SCRIPT_LAUNCHER.ends_with("exec /bin/bash \"$@\""));
        let common = SCRIPT.len() - "exec claude \"$@\"".len();
        assert_eq!(SCRIPT[..common], SCRIPT_LAUNCHER[..common]);
        let a = launcher_argv("/d/kompas.sh", &["a".to_string(), "b".to_string()]);
        assert_eq!(&a[..5], &["-l", "-c", SCRIPT_LAUNCHER, "launcher", "/d/kompas.sh"]);
        assert_eq!(&a[5..], &["a", "b"]);
    }

    #[test]
    fn argv_shell() {
        // čistý login shell: len -l, žiadny -c ani skript
        let a = shell_argv();
        assert_eq!(a, ["-l"]);
        assert!(!a.iter().any(|s| s == "-c"));
    }

    #[test]
    fn env_shell_bez_claude_nastaveni() {
        let mut b = base();
        for (k, v) in [
            ("WHCC_CONFIG_DIR", "/d/claude"),
            ("WHCC_API_KEY", "sk-x"),
            ("WHCC_DEEPSEEK_KEY", "sk-ds"),
            ("WHCC_DEEPSEEK_MODEL", "deepseek-flash[1m]"),
            ("CLAUDE_CODE_AUTO_COMPACT_WINDOW", "350000"),
            ("ANTHROPIC_BASE_URL", "https://api.deepseek.com/anthropic"),
            ("ANTHROPIC_MODEL", "deepseek-flash[1m]"),
        ] {
            b.push((k.to_string(), v.to_string()));
        }
        let e = build_shell_env(b, Path::new("/h"));
        for k in [
            "WHCC_CONFIG_DIR",
            "WHCC_API_KEY",
            "WHCC_DEEPSEEK_KEY",
            "WHCC_DEEPSEEK_MODEL",
            "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
            "ANTHROPIC_BASE_URL",
            "ANTHROPIC_MODEL",
        ] {
            assert!(!e.contains_key(k), "{k}");
        }
        for k in STRIPPED_ENV {
            assert!(!e.contains_key(k), "{k}");
        }
        // terminálové premenné a PATH ostávajú
        assert_eq!(e["TERM"], "xterm-256color");
        assert_eq!(e["COLORTERM"], "truecolor");
        assert_eq!(e["LANG"], "en_US.UTF-8");
        assert!(e.contains_key("PATH"));
    }

    #[test]
    fn vlastna_proxy_v_shelli_ostava() {
        let mut b = base();
        b.push(("ANTHROPIC_BASE_URL".into(), "http://moja-proxy:8080".into()));
        let e = build_shell_env(b, Path::new("/h"));
        assert_eq!(e["ANTHROPIC_BASE_URL"], "http://moja-proxy:8080");
    }

    #[test]
    fn grok_smerovanie_v_shelli_sa_zmaze() {
        let mut b = base();
        for (k, v) in [
            ("ANTHROPIC_BASE_URL", "https://api.x.ai"),
            ("ANTHROPIC_MODEL", "grok-4.7"),
            ("ANTHROPIC_DEFAULT_OPUS_MODEL", "grok-4.7"),
            ("ANTHROPIC_DEFAULT_SONNET_MODEL", "grok-4.7"),
            ("ANTHROPIC_DEFAULT_HAIKU_MODEL", "grok-4.7"),
            ("CLAUDE_CODE_SUBAGENT_MODEL", "grok-4.7"),
            ("CLAUDE_CODE_MAX_CONTEXT_TOKENS", "500000"),
            ("CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS", "1"),
            ("CC_NEW", "1"),
        ] {
            b.push((k.to_string(), v.to_string()));
        }
        let e = build_shell_env(b, Path::new("/h"));
        for k in [
            "ANTHROPIC_BASE_URL",
            "ANTHROPIC_MODEL",
            "ANTHROPIC_DEFAULT_OPUS_MODEL",
            "ANTHROPIC_DEFAULT_SONNET_MODEL",
            "ANTHROPIC_DEFAULT_HAIKU_MODEL",
            "CLAUDE_CODE_SUBAGENT_MODEL",
            "CLAUDE_CODE_MAX_CONTEXT_TOKENS",
            "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS",
            "CC_NEW",
        ] {
            assert!(!e.contains_key(k), "{k}");
        }
        assert_eq!(e["TERM"], "xterm-256color");
    }

    #[test]
    fn openuncensored_smerovanie_v_shelli_sa_zmaze() {
        let mut b = base();
        for (k, v) in [
            ("ANTHROPIC_BASE_URL", "https://api.openuncensored.com"),
            ("ANTHROPIC_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("ANTHROPIC_DEFAULT_OPUS_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("ANTHROPIC_DEFAULT_SONNET_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("ANTHROPIC_DEFAULT_HAIKU_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("CLAUDE_CODE_SUBAGENT_MODEL", "deepseek-v4.1-flash-1214-uncensored"),
            ("CLAUDE_CODE_MAX_CONTEXT_TOKENS", "1000000"),
            ("CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS", "1"),
            ("CC_NEW", "1"),
        ] {
            b.push((k.to_string(), v.to_string()));
        }
        let e = build_shell_env(b, Path::new("/h"));
        for k in [
            "ANTHROPIC_BASE_URL",
            "ANTHROPIC_MODEL",
            "ANTHROPIC_DEFAULT_OPUS_MODEL",
            "ANTHROPIC_DEFAULT_SONNET_MODEL",
            "ANTHROPIC_DEFAULT_HAIKU_MODEL",
            "CLAUDE_CODE_SUBAGENT_MODEL",
            "CLAUDE_CODE_MAX_CONTEXT_TOKENS",
            "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS",
            "CC_NEW",
        ] {
            assert!(!e.contains_key(k), "{k}");
        }
        assert_eq!(e["TERM"], "xterm-256color");
    }

    #[test]
    fn vyber_shellu() {
        let all = |_: &Path| true;
        let none = |_: &Path| false;
        assert_eq!(choose_shell(Some("/usr/bin/zsh"), all), "/usr/bin/zsh");
        assert_eq!(choose_shell(Some("/usr/bin/zsh"), none), "/bin/bash");
        assert_eq!(choose_shell(Some(""), all), "/bin/bash");
        assert_eq!(choose_shell(None, all), "/bin/bash");
        assert_eq!(choose_shell(Some("/bin/dash"), |p| p == Path::new("/bin/dash")), "/bin/dash");
        assert_eq!(choose_shell(Some("/usr/bin/fish"), all), "/bin/bash");
        assert_eq!(choose_shell(Some("/usr/bin/nu"), all), "/bin/bash");
    }

    #[test]
    fn vyber_shellu_sessionu() {
        let all = |_: &Path| true;
        let none = |_: &Path| false;
        let zsh = || "/bin/zsh".to_string();
        // na rozdiel od skriptu môže byť aj fish
        assert_eq!(choose_user_shell(Some("/opt/homebrew/bin/fish"), all, zsh), "/opt/homebrew/bin/fish");
        assert_eq!(choose_user_shell(Some("/nope/zsh"), none, zsh), "/bin/zsh");
        // relatívna cesta ani prázdna hodnota nestačí
        assert_eq!(choose_user_shell(Some("zsh"), all, zsh), "/bin/zsh");
        assert_eq!(choose_user_shell(Some(""), all, zsh), "/bin/zsh");
        assert_eq!(choose_user_shell(None, all, zsh), "/bin/zsh");
    }

    #[test]
    fn doplnky_path() {
        let h = Path::new("/h");
        assert_eq!(path_extras(h, true), ["/h/.local/bin", "/h/.npm-global/bin", "/usr/local/bin"]);
        assert_eq!(path_extras(h, false), ["/h/.local/bin", "/opt/homebrew/bin", "/usr/local/bin"]);
    }
}
