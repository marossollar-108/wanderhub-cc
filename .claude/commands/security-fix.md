---
description: Bezpečnostné opravy podľa auditu z 30. 11. 2026 (wanderhub-cc (Tauri desktop))
---

# wanderhub-cc (Tauri desktop): bezpečnostné opravy

Podklad: bezpečnostný audit z 30. 11. 2026 (len čítanie kódu, nálezy s miestom v kóde). Pravidlá repozitára (`CLAUDE.md`, `.claude/rules/`) majú prednosť — vrátane povinného code review a deploy postupu. Keď je zadanie s nimi v rozpore, zastav sa a opýtaj sa.

Pred začatím mi ukáž plán po bodoch a opýtaj sa, či ideme na všetky body, alebo len na vybrané. $ARGUMENTS

Urob bezpečnostné opravy podľa auditu nižšie. Pracuj **na samostatnej vetve `security/audit-2026-11` (založ ju z `main`)**, po každom bode commit, over `cargo check` a frontend build. Release nevytváraj.

## 1. CSP — VYSOKÉ
`src-tauri/tauri.conf.json:25` má `"csp": null`, pritom cez IPC sú dostupné príkazy `pty_spawn`/`pty_write` (shell), `app_open`, `clipboard_*`, `browser_navigate` (`src-tauri/src/lib.rs:214-249`). Akékoľvek XSS vo webview = spustenie príkazov na počítači.
- Nastav prísnu CSP: `default-src 'self'; connect-src 'self' ipc: http://ipc.localhost` + presne tie hosty, ktoré appka volá (vyčítaj z kódu, vrátane lokálneho proxy na 127.0.0.1). Žiadne `unsafe-eval`; `unsafe-inline` len pre štýly, ak inak nejde.
- Skontroluj, či sa vo webview niekde renderuje HTML z externého zdroja (`innerHTML`, `dangerouslySetInnerHTML`) a ošetri ho.

## 2. Navigácia a otváranie súborov — STREDNÉ
- `src-tauri/src/browser_linux.rs:341` `load_url(&url)` — povoľ len `http:`/`https:` (odmietni `file:`, `javascript:`, `data:`).
- `lib.rs:37` `app_open` otvorí ľubovoľnú absolútnu cestu cez `open`/`xdg-open` — obmedz na allowlist (prípony alebo priečinky) a odmietni spustiteľné súbory.

## 3. Aktualizácie — STREDNÉ
`src-tauri/src/update.rs:157,232` sťahuje .deb cez `gh release download` a inštaluje `pkexec apt-get install` bez overenia podpisu/hashu; macOS má len ad-hoc podpis (`update.rs:211`, `macos.yml`). Kompromitovaný GitHub účet = root na počítačoch používateľov.
- Navrhni a implementuj overenie: ideálne `tauri-plugin-updater` s minisign podpisom; minimálne SHA256 súbor podpísaný kľúčom, ktorého verejná časť je zabudovaná v appke. Privátny kľúč **negeneruj do repozitára** — napíš, ako ho mám vytvoriť a uložiť do GitHub Secrets.
- Developer ID podpis pre macOS — len napíš, čo treba (Apple účet, certifikát, notarizácia).

## 4. CI — NÍZKE
`.github/workflows/linux.yml`, `macos.yml` — pinni akcie na commit SHA (s komentárom verzie), `dtolnay/rust-toolchain@stable` na konkrétnu verziu. `permissions: contents: write` nechaj len v jobe, ktorý robí release.

## Na konci
Zhrň hotové / nehotové / ručné kroky (vytvorenie podpisového kľúča, GitHub Secrets, Apple certifikát).
