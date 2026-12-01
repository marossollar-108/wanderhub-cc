//! Kým Remote beží, Mac nemá zaspať na napájaní. `caffeinate -s -w <pid>` drží appku
//! ako držiteľa prevencie spánku; na batérii Mac zaspí normálne.
//!
//! Linux `caffeinate` nemá — jeho funkciu (inhibítor loginu) neriešime.

use std::process::{Child, Command};

/// Spustí `caffeinate`; vráti proces, ktorý treba pri vypnutí zabiť.
#[cfg(target_os = "macos")]
pub fn start() -> Option<Child> {
    let pid = std::process::id().to_string();
    Command::new("caffeinate")
        .args(["-s", "-w", &pid])
        .spawn()
        .map_err(|e| eprintln!("[remote] caffeinate sa nepodarilo spustiť: {e}"))
        .ok()
}

#[cfg(not(target_os = "macos"))]
pub fn start() -> Option<Child> {
    None
}

pub fn stop(child: Option<Child>) {
    if let Some(mut c) = child {
        let _ = c.kill();
        let _ = c.wait();
    }
}
