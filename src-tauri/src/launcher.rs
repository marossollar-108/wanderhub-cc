// Spúšťače: skripty s hlavičkovou značkou `# cc-launcher: …`, ich zoznam, overenie cesty a argumentov.
use serde::Serialize;
use std::path::{Path, PathBuf};

use crate::profile::expand_tilde;

const DEFAULT_DIR: &str = "~/Documents/GitHub/claudecode-setup/terminal";
const MARKER_LINES: usize = 40;
const MAX_ARGS: usize = 16;
const MAX_ARG_LEN: usize = 200;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Launcher {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub description: Option<String>,
    pub path: String,
}

/// Priečinok so spúšťačmi: `None`/prázdny = default, `~` sa rozbalí.
pub fn launchers_dir(dir: Option<&str>) -> PathBuf {
    expand_tilde(dir.map(str::trim).filter(|d| !d.is_empty()).unwrap_or(DEFAULT_DIR))
}

fn valid_color(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit())
}

/// Vytiahne `(name, color, description)` zo značky v prvých 40 riadkoch; bez `name` vráti `None`.
pub fn parse_marker(text: &str) -> Option<(String, Option<String>, Option<String>)> {
    let line = text.lines().take(MARKER_LINES).find_map(|l| l.trim().strip_prefix("# cc-launcher:"))?;
    let (mut name, mut color, mut description) = (None, None, None);
    for part in line.split(';') {
        let Some((k, v)) = part.split_once('=') else { continue };
        let v = v.trim();
        match k.trim() {
            "name" if !v.is_empty() => name = Some(v.to_string()),
            "color" if valid_color(v) => color = Some(v.to_string()),
            "description" if !v.is_empty() => description = Some(v.to_string()),
            _ => {}
        }
    }
    Some((name?, color, description))
}

pub fn list_in(dir: &Path) -> Vec<Launcher> {
    let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<Launcher> = rd
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            let id = path.file_name()?.to_str()?.strip_suffix(".sh")?.to_string();
            if id.is_empty() || !path.is_file() {
                return None;
            }
            // len hlavička, nie celý súbor; nečitateľný alebo binárny súbor sa preskočí
            let bytes = std::fs::read(&path).ok()?;
            let text = String::from_utf8_lossy(&bytes[..bytes.len().min(16 * 1024)]).into_owned();
            let (name, color, description) = parse_marker(&text)?;
            Some(Launcher { id, name, color, description, path: path.to_string_lossy().into_owned() })
        })
        .collect();
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.id.cmp(&b.id)));
    out
}

#[tauri::command]
pub fn launchers_list(dir: Option<String>) -> Result<Vec<Launcher>, String> {
    Ok(list_in(&launchers_dir(dir.as_deref())))
}

/// Overí id a vráti kanonickú cestu k skriptu, ktorá leží v kanonickom `launchersDir`.
pub fn resolve_script(dir: Option<&str>, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.contains("..") || !id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
        return Err(format!("Neplatný spúšťač „{id}“."));
    }
    let dir = launchers_dir(dir);
    let root = dir
        .canonicalize()
        .map_err(|_| format!("Priečinok spúšťačov „{}“ neexistuje.", dir.display()))?;
    let script = root
        .join(format!("{id}.sh"))
        .canonicalize()
        .map_err(|_| format!("Spúšťač „{id}“ neexistuje v „{}“.", root.display()))?;
    if !script.starts_with(&root) {
        return Err(format!("Spúšťač „{id}“ leží mimo priečinka spúšťačov."));
    }
    if !script.is_file() {
        return Err(format!("Spúšťač „{id}“ nie je súbor."));
    }
    Ok(script)
}

/// Argumenty podľa bielych znakov; bez úvodzoviek a expanzie, max 16 po 200 znakov.
pub fn split_args(s: &str) -> Result<Vec<String>, String> {
    let args: Vec<String> = s.split_whitespace().map(String::from).collect();
    if args.len() > MAX_ARGS {
        return Err(format!("Spúšťač môže mať najviac {MAX_ARGS} argumentov."));
    }
    if args.iter().any(|a| a.chars().count() > MAX_ARG_LEN) {
        return Err(format!("Argument spúšťača môže mať najviac {MAX_ARG_LEN} znakov."));
    }
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("whcc-l-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    #[test]
    fn znacka() {
        let t = "#!/bin/bash\n# cc-launcher: name=KOMPAS; color=#EB002F; description=produkčná appka, deploy\necho";
        assert_eq!(
            parse_marker(t),
            Some(("KOMPAS".into(), Some("#EB002F".into()), Some("produkčná appka, deploy".into())))
        );
        assert_eq!(parse_marker("# cc-launcher:   name =  A B  ;color=#abcdef"), Some(("A B".into(), Some("#abcdef".into()), None)));
        assert_eq!(parse_marker("# cc-launcher: color=#EB002F"), None);
        assert_eq!(parse_marker("# cc-launcher: name=X; color=red").unwrap().1, None);
        assert_eq!(parse_marker("# cc-launcher: name=X; color=#12345").unwrap().1, None);
        let mut late = "x\n".repeat(40);
        late.push_str("# cc-launcher: name=X");
        assert_eq!(parse_marker(&late), None);
        let mut ok = "x\n".repeat(39);
        ok.push_str("# cc-launcher: name=X");
        assert!(parse_marker(&ok).is_some());
    }

    #[test]
    fn zoznam() {
        let d = tmp();
        std::fs::write(d.join("b.sh"), "# cc-launcher: name=beta\n").unwrap();
        std::fs::write(d.join("a.sh"), "# cc-launcher: name=Zeta; color=#000000\n").unwrap();
        std::fs::write(d.join("c.sh"), "# cc-launcher: name=alfa\n").unwrap();
        std::fs::write(d.join("bez.sh"), "echo\n").unwrap();
        std::fs::write(d.join("x.txt"), "# cc-launcher: name=nie\n").unwrap();
        std::fs::create_dir_all(d.join("sub")).unwrap();
        std::fs::write(d.join("sub/s.sh"), "# cc-launcher: name=sub\n").unwrap();
        let l = launchers_list(Some(d.to_str().unwrap().into())).unwrap();
        let names: Vec<_> = l.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names, ["alfa", "beta", "Zeta"]);
        assert_eq!(l[2].id, "a");
        assert_eq!(l[2].path, d.join("a.sh").to_string_lossy());
        let j = serde_json::to_value(&l[2]).unwrap();
        assert_eq!(j["color"], "#000000");
        assert!(j["description"].is_null());
        assert!(launchers_list(Some(d.join("neni").to_string_lossy().into())).unwrap().is_empty());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn cesta() {
        let d = tmp();
        let out = tmp();
        std::fs::write(d.join("ok.sh"), "x").unwrap();
        std::fs::write(out.join("von.sh"), "x").unwrap();
        std::os::unix::fs::symlink(out.join("von.sh"), d.join("link.sh")).unwrap();
        let ds = Some(d.to_str().unwrap());
        assert_eq!(resolve_script(ds, "ok").unwrap(), d.join("ok.sh"));
        for bad in ["", "..", "a..b", "../x", "a/b", "a b", "link", "neni", "ok.sh;x"] {
            assert!(resolve_script(ds, bad).is_err(), "{bad}");
        }
        assert!(resolve_script(Some(d.join("neni").to_str().unwrap()), "ok").is_err());
        std::fs::remove_dir_all(&d).unwrap();
        std::fs::remove_dir_all(&out).unwrap();
    }

    #[test]
    fn argumenty() {
        assert_eq!(split_args("  teatro-cinema \t x\"y $Z ").unwrap(), ["teatro-cinema", "x\"y", "$Z"]);
        assert!(split_args("").unwrap().is_empty());
        assert_eq!(split_args(&"a ".repeat(16)).unwrap().len(), 16);
        assert!(split_args(&"a ".repeat(17)).is_err());
        assert!(split_args(&"a".repeat(201)).is_err());
        assert!(split_args(&"a".repeat(200)).is_ok());
    }
}
