// Zladenie témy Claude Code so svetlosťou okna terminálu (`--settings {"theme":…}`).
use std::path::Path;

const BUILTIN: [&str; 6] = ["dark", "light", "dark-daltonized", "light-daltonized", "dark-ansi", "light-ansi"];

fn window_theme(appearance: &str) -> &'static str {
    if appearance == "light" { "light" } else { "dark" }
}

/// Čistý výber témy: `None` = nechaj používateľovu tému, `Some(t)` = prepíš na `t`.
/// `custom_base` vráti `base` vlastnej témy podľa mena (None = súbor chýba / nečitateľný).
pub fn pick(user_theme: Option<&str>, custom_base: impl Fn(&str) -> Option<String>, appearance: &str) -> Option<String> {
    if appearance != "light" && appearance != "dark" {
        return None;
    }
    let window_light = appearance == "light";
    let theme = user_theme.unwrap_or("dark");
    if BUILTIN.contains(&theme) {
        let is_light = theme.starts_with("light");
        if is_light == window_light {
            return None;
        }
        let variant = theme.split_once('-').map(|(_, v)| v);
        return Some(match variant {
            Some(v) => format!("{}-{v}", window_theme(appearance)),
            None => window_theme(appearance).to_string(),
        });
    }
    if let Some(name) = theme.strip_prefix("custom:") {
        if let Some(base) = custom_base(name) {
            if base.starts_with("light") == window_light {
                return None;
            }
        }
        return Some(window_theme(appearance).to_string());
    }
    None
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name != ".."
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn theme_of(path: &Path) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    v.get("theme")?.as_str().map(String::from)
}

/// IO obal: `theme` zo `<config_dir>/settings.json`, inak z `claude_json`; vlastné témy z `<config_dir>/themes/`.
pub fn for_launch(config_dir: &Path, claude_json: &Path, appearance: &str) -> Option<String> {
    let user = theme_of(&config_dir.join("settings.json")).or_else(|| theme_of(claude_json));
    let base = |name: &str| -> Option<String> {
        if !valid_name(name) {
            return None;
        }
        let raw = std::fs::read_to_string(config_dir.join("themes").join(format!("{name}.json"))).ok()?;
        let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
        v.get("base")?.as_str().map(String::from)
    };
    pick(user.as_deref(), base, appearance)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("whcc-t-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn none(_: &str) -> Option<String> {
        None
    }

    #[test]
    fn vstavane_temy_zhoda_a_nezhoda() {
        for t in ["dark", "dark-daltonized", "dark-ansi"] {
            assert_eq!(pick(Some(t), none, "dark"), None);
            assert_eq!(pick(Some(t), none, "light"), Some(t.replacen("dark", "light", 1)));
        }
        for t in ["light", "light-daltonized", "light-ansi"] {
            assert_eq!(pick(Some(t), none, "light"), None);
            assert_eq!(pick(Some(t), none, "dark"), Some(t.replacen("light", "dark", 1)));
        }
    }

    #[test]
    fn vlastna_svetla_tema_v_tmavom_okne() {
        let b = |_: &str| Some("light".to_string());
        assert_eq!(pick(Some("custom:lamaon"), b, "dark"), Some("dark".into()));
        assert_eq!(pick(Some("custom:lamaon"), b, "light"), None);
    }

    #[test]
    fn vlastna_tmava_tema_v_tmavom_okne() {
        let b = |_: &str| Some("dark-ansi".to_string());
        assert_eq!(pick(Some("custom:x"), b, "dark"), None);
        assert_eq!(pick(Some("custom:x"), b, "light"), Some("light".into()));
    }

    #[test]
    fn vlastna_tema_bez_suboru_podla_okna() {
        assert_eq!(pick(Some("custom:x"), none, "dark"), Some("dark".into()));
        assert_eq!(pick(Some("custom:x"), none, "light"), Some("light".into()));
    }

    #[test]
    fn neznama_hodnota_a_neplatne_okno() {
        assert_eq!(pick(Some("nieco"), none, "dark"), None);
        assert_eq!(pick(Some("light"), none, "sepia"), None);
    }

    #[test]
    fn chybajuca_tema_v_svetlom_okne() {
        assert_eq!(pick(None, none, "light"), Some("light".into()));
        assert_eq!(pick(None, none, "dark"), None);
    }

    #[test]
    fn obal_cita_nastavenia_a_vlastnu_temu() {
        let t = tmp();
        std::fs::create_dir_all(t.join("themes")).unwrap();
        std::fs::write(t.join("settings.json"), r#"{"theme":"custom:lamaon"}"#).unwrap();
        std::fs::write(t.join("themes/lamaon.json"), r#"{"base":"light"}"#).unwrap();
        let cj = t.join(".claude.json");
        assert_eq!(for_launch(&t, &cj, "dark"), Some("dark".into()));
        assert_eq!(for_launch(&t, &cj, "light"), None);
    }

    #[test]
    fn obal_pada_na_claude_json_a_na_dark() {
        let t = tmp();
        let cj = t.join(".claude.json");
        assert_eq!(for_launch(&t, &cj, "light"), Some("light".into()));
        std::fs::write(&cj, r#"{"theme":"light-ansi"}"#).unwrap();
        assert_eq!(for_launch(&t, &cj, "dark"), Some("dark-ansi".into()));
    }

    #[test]
    fn obal_odmieta_neplatne_meno() {
        let t = tmp();
        std::fs::write(t.join("evil.json"), r#"{"base":"dark"}"#).unwrap();
        std::fs::write(t.join("settings.json"), r#"{"theme":"custom:../evil"}"#).unwrap();
        // neplatné meno = chýbajúci súbor → podľa okna
        assert_eq!(for_launch(&t, &t.join(".claude.json"), "dark"), Some("dark".into()));
    }
}
