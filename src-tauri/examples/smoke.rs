// Dymový test bez GUI: rovnaký shell skript a env ako v appke, ale `claude --version`.
// Spustenie: cargo run --example smoke
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use std::io::Read;
use wanderhub_cc_lib::shell;

fn main() {
    let home = dirs::home_dir().unwrap();
    // režim main: bez WHCC_CONFIG_DIR, nič sa nezapisuje
    let env = shell::build_env(std::env::vars(), &home, None, None);
    let mut cmd = CommandBuilder::new(shell::login_shell());
    cmd.env_clear();
    for (k, v) in &env {
        cmd.env(k, v);
    }
    cmd.args(shell::zsh_argv(&["--version".to_string()]));
    cmd.cwd(&home);

    let pair = native_pty_system()
        .openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })
        .expect("openpty");
    let mut child = pair.slave.spawn_command(cmd).expect("spawn");
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().expect("reader");
    let mut out = Vec::new();
    let mut buf = [0u8; 4096];
    while let Ok(n) = reader.read(&mut buf) {
        if n == 0 {
            break;
        }
        out.extend_from_slice(&buf[..n]);
    }
    let code = child.wait().expect("wait").exit_code();
    let text = String::from_utf8_lossy(&out).trim().to_string();
    println!("výstup: {text}\nkód: {code}");
    assert_eq!(code, 0, "claude skončil s chybou");
    assert!(text.contains("Claude Code"), "výstup neobsahuje verziu: {text}");
    println!("SMOKE OK");
    smoke_launcher(&home);
}

/// Spustí SCRIPT_LAUNCHER s dočasným skriptom a over, že dostal parameter a očistené prostredie.
fn smoke_launcher(home: &std::path::Path) {
    let dir = std::env::temp_dir().join(format!("whcc-smoke-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let script = dir.join("t.sh");
    std::fs::write(&script, "#!/bin/bash\necho LAUNCHER_OK $1 $2 cfg=$CLAUDE_CONFIG_DIR key=${ANTHROPIC_API_KEY:-none} whcc=${WHCC_API_KEY:-none}\n").unwrap();
    let mut base: Vec<(String, String)> = std::env::vars().collect();
    base.push(("ANTHROPIC_API_KEY".into(), "zly".into()));
    let env = shell::build_env(base, home, Some(std::path::Path::new("/tmp/cfg-x")), None);
    let mut cmd = CommandBuilder::new(shell::login_shell());
    cmd.env_clear();
    for (k, v) in &env {
        cmd.env(k, v);
    }
    cmd.args(shell::launcher_argv(&script.to_string_lossy(), &["teatro-cinema".to_string(), "dva".to_string()]));
    cmd.cwd(home);
    let pair = native_pty_system()
        .openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })
        .expect("openpty");
    let mut child = pair.slave.spawn_command(cmd).expect("spawn");
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().expect("reader");
    let mut out = Vec::new();
    let mut buf = [0u8; 4096];
    while let Ok(n) = reader.read(&mut buf) {
        if n == 0 {
            break;
        }
        out.extend_from_slice(&buf[..n]);
    }
    let code = child.wait().expect("wait").exit_code();
    let text = String::from_utf8_lossy(&out).trim().to_string();
    println!("výstup: {text}\nkód: {code}");
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(code, 0);
    assert!(text.contains("LAUNCHER_OK teatro-cinema dva cfg=/tmp/cfg-x key=none whcc=none"), "zlý výstup: {text}");
    println!("SMOKE LAUNCHER OK");
}
