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
}
