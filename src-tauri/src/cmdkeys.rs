//! Linux: Cmd + C / Cmd + V ako na Macu.
//!
//! Cmd na klávesnici od Apple je na Linuxe kláves Super (cez NoMachine príde ako
//! `Super_L`). WebKitGTK ho do JS nehlási (`metaKey` ostane false a sledovanie keydown
//! Super v JS na Xfce cez NoMachine nefungovalo), preto sa skratka prepíše už v okne
//! GTK, ešte pred WebKitom: Super+C / Super+V → Ctrl+Shift+C / Ctrl+Shift+V, ktoré
//! terminál pozná. Super + iný znak sa zahodí, aby nepísal do claude (ako Cmd + písmeno
//! na Macu). Overené sondou v GTK na Xfce 17. 10. 2026.

// Bity GdkModifierType (gdk/gdktypes.h); čisté čísla, aby sa `classify` dala testovať
// aj na Macu bez GTK.
const SHIFT: u32 = 1 << 0;
const CONTROL: u32 = 1 << 2;
const MOD1: u32 = 1 << 3; // Alt
const MOD4: u32 = 1 << 6; // Super (X11)
const SUPER: u32 = 1 << 26;
const HYPER: u32 = 1 << 27;

#[derive(Debug, PartialEq, Eq)]
pub enum CmdKey {
    /// udalosť ide ďalej bez zmeny
    Pass,
    /// udalosť ide ďalej s týmito modifikátormi
    Rewrite(u32),
    /// udalosť sa zahodí
    Swallow,
}

/// `state` = modifikátory udalosti, `ch` = znak klávesu malým písmenom (None = nie je znak).
pub fn classify(state: u32, ch: Option<char>) -> CmdKey {
    if state & (MOD4 | SUPER) == 0 || state & (CONTROL | MOD1) != 0 {
        return CmdKey::Pass;
    }
    match ch {
        Some('c') | Some('v') => CmdKey::Rewrite((state & !(MOD4 | SUPER | HYPER)) | CONTROL | SHIFT),
        Some(c) if !c.is_control() => CmdKey::Swallow,
        _ => CmdKey::Pass,
    }
}

/// Napojí prepis na hlavné okno (key-press aj key-release, pred WebKitom).
#[cfg(target_os = "linux")]
pub fn install(window: &gtk::ApplicationWindow) {
    use gtk::glib::Propagation;
    use gtk::prelude::*;

    fn handle(ev: &gtk::gdk::EventKey) -> Propagation {
        let ch = ev.keyval().to_lower().to_unicode();
        match classify(ev.state().bits(), ch) {
            CmdKey::Pass => Propagation::Proceed,
            CmdKey::Swallow => Propagation::Stop,
            CmdKey::Rewrite(state) => {
                // GTK tú istú udalosť pošle ďalej do WebKitu, už s Ctrl+Shift
                unsafe { (*ev.as_ptr()).key.state = state };
                Propagation::Proceed
            }
        }
    }
    window.connect_key_press_event(|_, ev| handle(ev));
    window.connect_key_release_event(|_, ev| handle(ev));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cmd_c_and_v_become_ctrl_shift() {
        // presne takto prišlo Super+C v sonde (MOD4 | SUPER)
        assert_eq!(classify(0x4000040, Some('c')), CmdKey::Rewrite(CONTROL | SHIFT));
        assert_eq!(classify(MOD4, Some('v')), CmdKey::Rewrite(CONTROL | SHIFT));
        // Cmd+Shift+C ostane Ctrl+Shift+C, NumLock (Mod2) sa zachová
        assert_eq!(classify(MOD4 | SHIFT | (1 << 4), Some('c')), CmdKey::Rewrite(CONTROL | SHIFT | (1 << 4)));
    }

    #[test]
    fn cmd_letter_does_not_type() {
        assert_eq!(classify(MOD4 | SUPER, Some('t')), CmdKey::Swallow);
        assert_eq!(classify(MOD4, Some('1')), CmdKey::Swallow);
    }

    #[test]
    fn others_pass() {
        assert_eq!(classify(0, Some('c')), CmdKey::Pass); // obyčajné c
        assert_eq!(classify(CONTROL, Some('c')), CmdKey::Pass); // Ctrl+C = prerušenie claude
        assert_eq!(classify(CONTROL | SHIFT, Some('v')), CmdKey::Pass);
        assert_eq!(classify(MOD4 | CONTROL, Some('c')), CmdKey::Pass);
        assert_eq!(classify(MOD4, None), CmdKey::Pass); // pustenie Super, šípky…
        assert_eq!(classify(MOD4, Some('\t')), CmdKey::Pass);
    }
}
