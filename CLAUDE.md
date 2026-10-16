# WanderHUB CC

Desktopová appka (Tauri v2 + React 18 + Vite, čistý JS): len Claude Code sessiony
v termináli + nastavenia. Jedna nainštalovaná `.app` = jeden profil = jedno predplatné.

**Záväzný kontrakt (príkazy, stav, správanie): `docs/spec.md`.** Pred zmenou
čohokoľvek, čo sa dotýka rozhrania medzi Rustom a frontendom, ho prečítaj.

## Príkazy

- `npm install`
- `npm run tauri dev` — vývoj (otvorí okno)
- `npx vite build` — kontrola frontendu
- `cd src-tauri && . "$HOME/.cargo/env" && cargo check` — kontrola Rustu
- `npm run release` — build `.app` a inštalácia do `/Applications/WanderHUB CC.app`

## Konvencie

- Komentáre v kóde a UI texty po slovensky, identifikátory anglicky.
- CSS patrí do `src/styles/` (`global.css`, `claude.css`, `settings.css`), žiadne inline štýly navyše.
- Žiadne CDN ani externé fonty — appka je offline (fonty cez `@fontsource`).
- Tauri príkazy volaj len cez `src/api.js`, stav appky cez `src/store.js`.
- Vlastníci súborov: viď tabuľku „Frontend — súbory a vlastníci“ v `docs/spec.md`.
