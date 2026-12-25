# WanderHUB CC — špecifikácia v1

Osekaná sestra WanderHUB (`~/Documents/GitHub/wander-hub`): **Claude Code sessiony,
čistý lokálny terminál, voliteľný chat (prototyp) a nastavenia**. Žiadny Consult, sync,
logy. Vstavaný prehliadač je hotový na Linuxe (v4); na macOS a Windows je zatiaľ stub.

Jedna nainštalovaná `.app` = jeden **profil** = jedno predplatné (alebo API kľúč,
alebo DeepSeek, Grok či OpenUncensored).
Na jednom Macu beží naraz viac appiek (`WanderHUB CC.app`, `CC Firma.app`, …), každá
s vlastným prihlásením, menom a farbou v Docku.

Rozhodnutia zadávateľky (16. 10. 2026): Tauri v2; samostatná .app na predplatné;
prihlásenie cez `/login` (`claude auth login`) v izolovanom priečinku; claude sa
spúšťa **vždy** s `--dangerously-skip-permissions` (ako dnes vo WanderHUB);
„templaty“ = farebné témy terminálu **aj** šablóny promptov.

---

## Stack

- **Tauri v2** (Rust) + **React 18 + Vite** (JS, nie TS) + **@xterm/xterm 5.5**
  s addonmi `@xterm/addon-webgl`, `@xterm/addon-fit`, `@xterm/addon-web-links`,
  `@xterm/addon-unicode11`.
- Fonty lokálne cez `@fontsource/jetbrains-mono` a `@fontsource/montserrat`
  (appka je offline — žiadne Google Fonts, žiadne CDN).
- Tauri pluginy: `tauri-plugin-opener` (otvárať odkazy z terminálu).
- Rust crates: `portable-pty`, `keyring` (feature `apple-native`), `argon2`,
  `arboard` (feature `image-data`), `image`, `serde`, `serde_json`, `uuid` (v4),
  `dirs`, `rand`.
- Komentáre v kóde po slovensky, UI texty po slovensky, identifikátory anglicky.

---

## Profil

- Runtime: `profile.json` v `resource_dir()` (= `Contents/Resources/` v .app).
  Chýba → `{ "id": "main", "name": "Hlavný", "color": "#EB002F" }`. Voliteľné pole
  `accountMode` určí režim účtu, s ktorým klon začína (DeepSeek/Grok/OpenUncensored klon).
- Dátový priečinok profilu: `<app_data_dir>/profiles/<id>/`
  (= `~/Library/Application Support/com.wanderhub.cc/profiles/<id>/`; identifier
  v `tauri.conf.json` je pre všetky kópie rovnaký `com.wanderhub.cc`, takže priečinok
  je stabilný).
  - `state.json` — všetko netajné (taby, skupiny, šablóny, témy, nastavenia)
  - `.secure.json` (práva 0600) — `{ pinHash, accountMode, failedAttempts, lockedUntil }`
  - `claude/` — `CLAUDE_CONFIG_DIR` pre režimy `subscription` a `apiKey`
  - `claude-deepseek/` — `CLAUDE_CONFIG_DIR` pre režim `deepseek`
  - `claude-grok/` — `CLAUDE_CONFIG_DIR` pre režim `grok`
  - `claude-openuncensored/` — `CLAUDE_CONFIG_DIR` pre režim `openuncensored`
  - `paste/` — obrázky z clipboardu (záložná cesta, viď Terminál)
- Meno appky = `CC <name>`, rovnaké ako v Docku a v ponuke aplikácií. Je v titulku okna
  (nastaví ho Rust hneď pri štarte) a v hornej lište ako štítok vo farbe profilu; v režime
  `deepseek`/`grok`/`openuncensored` za ním ide model (titulok `CC <name> · <model>`, v lište druhý štítok).
  Farba profilu = CSS premenná `--accent`, písmo na nej `--accent-text` (`readableText`).
  Horná hrana okna je 4 px pás vo farbe profilu.

### Klonovanie profilu (`profile_clone`) — „Vytvoriť klon appky“

Typ klonu: `claude` (ďalšie predplatné, default), `deepseek`, `grok` alebo
`openuncensored`. Klon DeepSeek/Grok/OpenUncensored má v `profile.json`
`"accountMode": "deepseek"` / `"grok"` / `"openuncensored"` a kľúč
z formulára (voliteľný) sa uloží do Keychainu pod id nového profilu ako posledný krok;
keď zlyhá, klon sa zmaže.

1. Zisti cestu k vlastnej `.app` (z `current_exe()`: `…/X.app/Contents/MacOS/bin` →
   o 3 úrovne vyššie). Ak appka nebeží z `.app` → chyba
   „Klonovať sa dá len z nainštalovanej appky (npm run release)“.
2. `id` = slug(name) + `-` + 4 hex znaky. Cieľ `/Applications/CC <name>.app`.
   Ak existuje → chyba, neprepisuj.
3. `ditto <zdroj> <cieľ>`.
4. Zapíš `<cieľ>/Contents/Resources/profile.json` `{id, name, color, accountMode?}`.
5. `plutil -replace CFBundleIdentifier -string com.wanderhub.cc.<id>`,
   `CFBundleName` a `CFBundleDisplayName` = `CC <name>` v `<cieľ>/Contents/Info.plist`.
6. Ikona: základná ikona (`src-tauri/icons/base-1024.png`, 1024 px, vložená cez
   `include_bytes!`) + v pravom dolnom rohu plný kruh vo farbe profilu s bielym
   okrajom (cca 38 % šírky). Vyrob iconset (16…1024 vrátane @2x) cez crate `image`,
   `iconutil -c icns`, prepíš `<cieľ>/Contents/Resources/icon.icns`.
7. `xattr -cr <cieľ>`, `codesign --force --deep --sign - <cieľ>`, `touch <cieľ>`.
8. Vráť cestu. UI ponúkne „Otvoriť“ (`app_open` → `open <cesta>`).

---

## Účet (`accountMode`)

| režim | CLAUDE_CONFIG_DIR | API kľúč | default pre |
|---|---|---|---|
| `main` | nenastavený (claude použije `~/.claude` a existujúce prihlásenie) | nie | profil `main` |
| `subscription` | `<data>/claude` | nie | klony |
| `apiKey` | `<data>/claude` | `ANTHROPIC_API_KEY` z Keychainu | — |
| `deepseek` | `<data>/claude-deepseek` | `ANTHROPIC_AUTH_TOKEN` z Keychainu | DeepSeek klon |
| `grok` | `<data>/claude-grok` | `ANTHROPIC_AUTH_TOKEN` z Keychainu | Grok klon |
| `openuncensored` | `<data>/claude-openuncensored` | `ANTHROPIC_AUTH_TOKEN` z Keychainu | OpenUncensored klon |

- Pri prvom spustení session v režime `subscription`/`apiKey`/`deepseek`/`grok`/`openuncensored` vytvor `<data>/claude/`
  (`deepseek`: `<data>/claude-deepseek/`, `grok`: `<data>/claude-grok/`, `openuncensored`: `<data>/claude-openuncensored/`)
  a ak je `settings.shareClaudeSetup` (default `true`), **symlinky** z `~/.claude`
  na: `CLAUDE.md`, `rules`, `skills`, `agents`, `commands`, `hooks`, `settings.json`,
  `statusline-usage.js`, `themes`, `plugins`, `projects`. Symlink len ak zdroj
  existuje a cieľ ešte neexistuje (nič neprepisuj). **Nikdy** nesymlinkuj
  `.claude.json`, `.credentials.json`, `sessions`, `session-env`, `todos`,
  `history.jsonl`, `statsig`, `cache` — to je to, čo účty oddeľuje. Cloudové režimy
  `deepseek`, `grok` a `openuncensored` nedostanú ani `projects` (prepisy sessionov a pamäť
  projektov by odišli na ich servery); preto majú vlastné priečinky, aj keď klon už mal `claude/projects`.
  `settings.json` dostanú namiesto symlinku kópiu obnovovanú pri každom spustení, bez `env`,
  `apiKeyHelper` a `model`: tie by prebili smerovanie a `/model` by cez symlink zapísal ich
  model do `~/.claude/settings.json` všetkým bežným session.
- API kľúč: Keychain, service `wanderhub-cc`, account `<profileId>-api-key`, DeepSeek
  `<profileId>-deepseek-key`, Grok `<profileId>-grok-key`, OpenUncensored
  `<profileId>-openuncensored-key`. Nikdy do `state.json` ani do logu.
- Prihlásenie: nový tab druhu `login`, ktorý spustí `claude auth login` v rovnakom env.
  Po konci s kódom 0 tab ukáže „Prihlásenie hotové“ s účtom z `account_status`
  (email a plán) a ponúkne „Nová Claude session“ (zavrie login tab) alebo „Prihlásiť iný účet“.
- Stav: `claude auth status` (rovnaké env), výstup ako text. Odhlásenie: `claude auth logout`.
- Zmena režimu platí pre **nové** taby (UI to povie).
- Režim `deepseek`: prihlásenie netreba (overené na Claude Code 2.1.316, prvé spustenie
  ukáže len výber štýlu, bezpečnostné upozornenie, dôveru priečinku a súhlas s režimom
  bez povolení), preto Nastavenia
  namiesto prihlásenia a Anthropic kľúča ukazujú DeepSeek kľúč a výber modelu
  (`settings.deepseekModel`). Hlavný model dostane príponu `[1m]` (okno 1M tokenov), do API
  ide bez nej. Haiku sloty a subagenti idú vždy na `deepseek-flash`, ako v návode DeepSeeku:
  https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code
- Režim `grok`: prihlásenie netreba, stačí xAI API kľúč s kreditom z console.x.ai —
  SuperGrok/X Premium predplatné v Claude Code nefunguje. xAI poskytuje
  Anthropic-kompatibilný endpoint `https://api.x.ai` (Claude Code si pripája `/v1/messages`),
  kľúč ide v `ANTHROPIC_AUTH_TOKEN`. xAI tento endpoint označil ako **deprecated**, môže
  prestať fungovať. Modely (`settings.grokModel`): `grok-4.7` (default, 500k kontext),
  `grok-4.3` (1M), `grok-build-0.1` (256k); všetky sloty (opus/sonnet/haiku aj subagenti)
  idú na zvolený model, `CLAUDE_CODE_MAX_CONTEXT_TOKENS` a autocompact okno sa nastavia
  podľa modelu a `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` (endpoint nepozná bety).
  Dáta odchádzajú na servery xAI.
  xAI neprijíma rolu `system` v `messages` (Claude Code 2.1.325 ju posiela ako
  mid-conversation system turn) → `400 Invalid message role`. Preto appka pri Grok
  relácii zapíše `<config>/grok-proxy.cjs` a prológ spustí lokálny Node proxy (ak je
  `node` aj `curl`), ktorý obsah system správ presunie do top-level `system`;
  `ANTHROPIC_BASE_URL` potom mieri na `http://127.0.0.1:<voľný port>`. Bez node/curl
  ide session priamo na `api.x.ai` — obyčajný chat prejde, skilly so system turnom nie.
- Režim `openuncensored`: prihlásenie netreba, stačí API kľúč (`ou-…`) z
  openuncensored.com/credits — predplatený kredit, platí sa podľa spotreby bez marže.
  OpenUncensored je router; Anthropic Messages API `POST /v1/messages` (aj
  `count_tokens`, streaming, tools, thinking, cache) je na `https://api.openuncensored.com`,
  preto netreba lokálny proxy ako pri Groku. Modely (`settings.openuncensoredModel`):
  `deepseek-v4.1-flash-1214-uncensored` (default, 1M kontext, $0,33 / $1,32 za 1M tokenov),
  jeho `-thinking` variant, `glm-5.3-flash-uncensored` (1M, $0,11 / $0,45),
  `kimi-k3.1-pro-uncensored` (1M, $2,25 / $4,50); všetky sloty (opus/sonnet/haiku aj
  subagenti) idú na zvolený model, `CLAUDE_CODE_MAX_CONTEXT_TOKENS` a autocompact okno sa
  nastavia podľa modelu (1M → 786432) a `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`.
  Dáta odchádzajú cez OpenUncensored a jeho poskytovateľov modelov. Fallback na iný model
  je v API predvolene zapnutý (`routing.allow_fallbacks`).

---

## Spúšťanie claude (Rust)

```
/bin/zsh -l -c '<SCRIPT>' claude <args…>
```
SCRIPT (argumenty idú pozične, žiadne skladanie reťazcov z dát):
```sh
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR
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
exec claude "$@"
```
(`unset` až PO načítaní login profilu — keby `.zprofile` exportoval kľúč, nesmie
prebiť predplatné. `CC_NEW=1` vypne pokračovanie v spúšťačoch: `cc-continue.sh` hľadá
konverzácie v `~/.claude/projects`, ktoré cloudové režimy nevidia, a `--continue` by
zlyhal. Vetva `else` čistí smerovanie zdedené z cloudového tabu (DeepSeek, Grok,
OpenUncensored), aby bežná session neodišla na ich servery; vlastná proxy
v `ANTHROPIC_BASE_URL` ostáva.)

- Env procesu: zdedené, **bez** `ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN
  CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR`; plus `WHCC_CONFIG_DIR` / `WHCC_API_KEY` /
  `WHCC_DEEPSEEK_KEY` a `WHCC_DEEPSEEK_MODEL` (DeepSeek), `WHCC_GROK_KEY`, `WHCC_GROK_MODEL`,
  `WHCC_GROK_CONTEXT` a `WHCC_GROK_AUTOCOMPACT` (Grok), `WHCC_OU_KEY`, `WHCC_OU_MODEL`,
  `WHCC_OU_CONTEXT` a `WHCC_OU_AUTOCOMPACT` (OpenUncensored) podľa režimu, `TERM=xterm-256color`, `COLORTERM=truecolor`, `PATH` doplnený
  o `~/.local/bin:/opt/homebrew/bin:/usr/local/bin`, `LANG=en_US.UTF-8` ak chýba
  (appka spustená z Findera LANG nemá). `CLAUDECODE` a iné `CLAUDE_*` premenné
  **nemaž** ani nepridávaj (ochrana Claude Code proti vnoreniu ostáva).
- Druh `claude`: args `--dangerously-skip-permissions` + session:
  ak tab má `sessionId` a v `<configDir>/projects/*/<sessionId>.jsonl` existuje súbor
  (`configDir` = `<data>/claude`, `<data>/claude-deepseek`, `<data>/claude-grok`,
  `<data>/claude-openuncensored` alebo `~/.claude`) →
  `--resume <sessionId>`; inak `--session-id <uuid>`: platné UUID tabu sa zachová (režim
  s vlastným `projects` má pod ním svoj prepis, takže tab sa po návrate do pôvodného režimu
  vráti k svojej konverzácii), chýbajúce alebo neplatné → nový UUID v4. Vráť použitý
  `sessionId` a `resumed`.
- Druh `claude` + `appearance` (`"light"`/`"dark"`, svetlosť témy terminálu tabu):
  Rust zladí tému Claude Code s oknom (`src-tauri/src/cctheme.rs`). Používateľova téma =
  `theme` z `<configDir>/settings.json`, inak z `.claude.json` (režim `main`:
  `~/.claude.json`, inak `<configDir>/.claude.json`), inak `dark`.
  - vstavaná (`dark`, `light`, `dark-daltonized`, `light-daltonized`, `dark-ansi`,
    `light-ansi`): svetlosť = začína na `light`. Sedí s oknom → nič; nesedí → vymeň
    predponu `light`↔`dark` a zachovaj variant (`light-daltonized` → `dark-daltonized`).
  - `custom:<meno>`: svetlosť = `base` z `<configDir>/themes/<meno>.json` (začína na
    `light` → svetlá). Sedí → nič; nesedí alebo súbor chýba → `dark`/`light` podľa okna.
    Výnimka: svetlé okno a `overrides.inactive` alebo `overrides.subtle` je `#rrggbb`
    s kontrastom s bielou pod 3:1 → `light` (inak je tlmený text neviditeľný).
  - iná/neznáma hodnota → nič.
  - Výsledok ≠ nič → na koniec args `--settings` a `{"theme":"<téma>"}` (JSON cez serde).
  - Autocompact: `autoCompactEnabled: true` v tom istom `--settings` JSON (spolu s témou)
    a env `CLAUDE_CODE_AUTO_COMPACT_WINDOW=350000` (konštanta `AUTO_COMPACT_WINDOW` v
    `pty.rs`); samotné okno autocompact nezapne. Spúšťače a `login` nie. V režime
    `deepseek` platí 786432 z prológu (návod DeepSeeku), aj pre spúšťače, kým si ho neprepíšu;
    v režime `grok` sa okno berie podľa modelu (393216 / 786432 / 200000), v režime
    `openuncensored` podľa modelu (pre 1M modely 786432).
  Dôvod: vlastná svetlá téma (napr. `custom:lamaon`, text `#14100C`) je na tmavom okne
  nečitateľná. Spúšťače (`launcher`) si tému riešia samy, `login` nič.
- Druh `login`: args `auth login`, žiadna session.
- Druh `shell` (čistý lokálny terminál, bez Claude Code): proces = `$SHELL`, ak je to
  absolútna cesta k existujúcemu súboru, inak `login_shell()`; args len `-l` (žiadne
  `-c`, žiadny skript). Účet sa nepripravuje (`prepare_launch` sa nevolá), kľúče sa
  nečítajú, žiadna session – `sessionId` je `""`, `resumed` `false`. Env = `build_env`
  bez `WHCC_*`, bez `CLAUDE_CODE_AUTO_COMPACT_WINDOW` a bez `ANTHROPIC_*` cloudových režimov
  (DeepSeek, Grok, OpenUncensored; vlastná proxy používateľa ostáva). Po reštarte appky sa tab vráti ako nový shell.
- `cwd` = `baseDir/folder` (`baseDir` default `~/Documents/GitHub`; prázdny folder =
  `baseDir`). Neexistujúci priečinok → chyba.
- Výstup: čítacie vlákno → `tauri::ipc::Channel` ako **surové bajty**
  (`InvokeResponseBody::Raw`), zlučuj do 32 KB alebo 8 ms. Koniec procesu →
  event `pty-exit` `{ ptyId, code }`.

---

## Tauri príkazy (kontrakt — mená a tvary sú záväzné)

Všetky vracajú `Result<T, String>`; chyby sú slovenské vety pre UI.
Parametre v JS sú camelCase (Tauri default).

| príkaz | vstup | výstup |
|---|---|---|
| `profile_get` | — | `{ id, name, color, bundled, dataDir, platform, accountMode }` |
| `state_load` | — | `object` (obsah `state.json` alebo `{}`) |
| `state_save` | `{ state }` | — (atomicky: tmp + rename) |
| `folders_list` | `{ base? }` | `string[]` (podpriečinky `baseDir`, bez skrytých, zoradené) |
| `pty_spawn` | `{ opts: { tabId, kind, folder, cols, rows, sessionId?, appearance? }, onData: Channel }` | `{ ptyId, sessionId, resumed }` |
| `pty_write` | `{ ptyId, data }` | — |
| `pty_resize` | `{ ptyId, cols, rows }` | — |
| `pty_kill` | `{ ptyId }` | — |
| `clipboard_has_image` | — | `bool` |
| `clipboard_save_image` | — | `string \| null` (cesta k PNG v `<data>/paste/`) |
| `clipboard_read_text` | — | `string \| null` (v2, viď Linux) |
| `clipboard_write_text` | `{ text }` | — (v2, viď Linux) |
| `update_check` | — | `{ current, latest, ready } \| null` (Linux a macOS, viď Aktualizácia) |
| `update_install` | — | — (pri úspechu reštart appky; chyba = text) |
| `update_restart` | — | — (len reštart, verziu už nainštalovalo iné okno) |
| `secure_status` | — | `{ pinSet, unlocked, accountMode, apiKeySet, deepseekKeySet, grokKeySet, openuncensoredKeySet, lockedSeconds }` |
| `pin_set` | `{ newPin, oldPin? }` | — (prvé nastavenie bez oldPin; PIN 4–8 číslic) |
| `pin_unlock` | `{ pin }` | `bool` (odomkne na 15 min; 5 zlých → zámok 60 s) |
| `pin_lock` | — | — |
| `account_set_mode` 🔒 | `{ mode }` | — |
| `api_key_set` 🔒 | `{ key, provider? }` (`null` = zmazať, `provider` = `anthropic` (default) \| `deepseek` \| `grok` \| `openuncensored`) | — |
| `account_status` 🔒 | — | `string` |
| `account_logout` 🔒 | — | `string` |
| `profile_clone` 🔒 | `{ name, color, provider?, apiKey? }` (`provider` = `claude` (default) \| `deepseek` \| `grok` \| `openuncensored`) | `string` (cesta k novej .app) |
| `app_open` | `{ path }` | — |
| `app_quit` | — | — |

🔒 = vyžaduje odomknutý PIN (inak chyba „Najprv odomkni PIN“).

Eventy z Rustu: `pty-exit` `{ ptyId, code }`, `close-requested` (zatvorenie okna
aj Cmd+Q — vlastné menu, aby Quit nešiel rovno von).

---

## `state.json`

```js
{
  version: 1,
  settings: {
    baseDir: "~/Documents/GitHub",   // "~" rozbaľuje Rust
    appTheme: "system",              // system | light | dark
    terminalThemeId: "wh-dark",
    fontZoom: 0,                     // Cmd+= / Cmd+- / Cmd+0, pripočíta sa k font.size
    restoreSessions: true,
    shareClaudeSetup: true,
    showTemplateBar: true,
    deepseekModel: "deepseek-flash", // režim deepseek: deepseek-flash | deepseek-v4-pro
    grokModel: "grok-4.7",           // režim grok: grok-4.7 | grok-4.3 | grok-build-0.1
    openuncensoredModel: "deepseek-v4.1-flash-1214-uncensored", // režim openuncensored: deepseek-v4.1-flash-1214-uncensored | …-thinking | glm-5.3-flash-uncensored | kimi-k3.1-pro-uncensored
    remote: {                        // Remote z mobilu (v5), viď nižšie
      enabled: true, port: null, launchAtLogin: true, preventSleep: true, allowedLogins: []
    }
  },
  terminalThemes: [ /* vlastné témy, tvar nižšie */ ],
  templates: [ { id, name, content, mode: "insert" | "send", color } ],
  // kind: chýba = claude, "login", "launcher", "shell" (čistý terminál, bez sessionId)
  // alebo "browser" (vstavaný prehliadač; namiesto sessionId má `browser`)
  tabs: [ { id, kind?, label, color, folder, groupId, sessionId, themeId?, chatThemeId?, pinned?, browser?, view? } ],
  // view: "chat" = tab sa zobrazuje ako chat (viď Chatový režim), chýba/null = terminál
  // browser: { sheets: [ { id, url, title } ], activeSheetId }   — url "" = nová karta
  folderThemes: { "<folder>": "<themeId>" },  // téma okna, ktorú mal priečinok naposledy
  activeTabId: "…",
  groups: [ { id, name, color, collapsed, split? } ]  // split: id tabov zobrazených vedľa seba
}
```

Tvar témy (`src/terminal/themes.js`):
```js
{ id, name, builtin, appearance: "light" | "dark",
  font: { family, size, lineHeight, letterSpacing, weight, weightBold },
  padding, cursorStyle: "bar" | "block" | "underline", cursorBlink,
  colors: { background, foreground, cursor, cursorAccent, selectionBackground,
            black, red, green, yellow, blue, magenta, cyan, white,
            brightBlack, brightRed, brightGreen, brightYellow,
            brightBlue, brightMagenta, brightCyan, brightWhite },
  // voliteľné; pozadie vie alfa (#RRGGBBAA), chýbajúce kľúče = predvolené podľa appearance
  chatDiff: { addBg, addText, delBg, delText } }
```
Vstavané: `wh-light` (WanderHUB Light), `wh-dark` (WanderHUB Dark), `tokyo-night`,
`catppuccin-mocha`, `github-dark`, `dracula`, `solarized-light`, `homebrew` (profil
Homebrew z macOS Terminal.app).

**Téma okna pre každý tab:** `tab.themeId` (chýba/null = `settings.terminalThemeId`;
id, ktoré už neexistuje, sa správa ako chýbajúce). Rieši `resolveTabTheme(state, tab)`
v `src/terminal/themes.js`. Nastavuje sa pravým klikom na tab → „Téma okna“
(„Predvolená“ + všetky témy s farbou pozadia); zmena prefarbí terminál hneď. Svetlosť
(`appearance`) sa posiela do `pty_spawn`, takže Claude Code dostane zladenú tému pri
ďalšom spustení session — pri bežiacej session to tab oznámi toastom. Nastavenia →
Vzhľad volajú zoznam „Predvolená téma terminálu“.
**Téma chatu:** `tab.chatThemeId` (chýba/null = rovnaká ako okno). V ponuke tabu je
„Téma chatu“ („Ako okno“ + témy) len pri taboch, ktoré vedia chat (`canChat`). Rieši
`resolveChatTheme(state, tab)`; chat teda môže mať iné farby než terminál v tom istom tabe.

**Téma repa:** `folderThemes` si pamätá poslednú tému okna zvolenú pre priečinok — v dialógu
nového tabu (pole „Téma okna“, čipy vo farbách témy) alebo pravým klikom na tab z priečinka
(tab zo spúšťača nie). Dialóg ju pri výbere priečinka predvyplní; „Predvolená“ kľúč zmaže,
zmazaná téma sa správa ako predvolená. Logika: `withFolderTheme` a `folderThemeFor`
v `tabLogic.js`.

---

## Frontend — súbory a vlastníci

| súbor | vlastník |
|---|---|
| `src/api.js` — wrappery všetkých príkazov + `onPtyExit`, `onCloseRequested` | scaffold |
| `src/store.js` — `useAppState()`: načítanie, debounced uloženie (500 ms), update funkcie | scaffold |
| `src/terminal/themes.js` — `BUILTIN_THEMES`, `getTheme(state, id)`, `toXtermOptions(theme, fontZoom)`, `SAMPLE_ANSI` (ukážkový výstup pre náhľad) | scaffold |
| `src/terminal/xtermFactory.js` — `createTerminal(container, theme, fontZoom) → { term, fit, setTheme(theme, fontZoom), dispose }` (webgl s fallbackom, fit, web-links cez opener, unicode11) | scaffold |
| `src/App.jsx`, `src/main.jsx`, `src/styles/global.css` (tokeny light/dark, `--accent`) | scaffold |
| `src/profileLabel.js` — meno appky, titulok okna, modely DeepSeeku, Groku a OpenUncensoredu | scaffold |
| `src/components/claude/*` + `src/styles/claude.css` | Claude panel |
| `src/components/claude/ChatView.jsx`, `chatModel.js`, `Markdown.jsx`, `ansi.js` + `src/styles/chat.css` — chatový režim tabu | Claude panel |
| `src/components/browser/BrowserPane.jsx` + `src/styles/browser.css` | Prehliadač (Linux) |
| `src/components/settings/*` + `src/styles/settings.css` | Nastavenia |
| `src/components/RemotePairDialog.jsx` — dialóg párovania telefónu (vlastník App) | Remote |
| `remote.html`, `src/remote/*`, `src/styles/remote.css`, `public/sw.js` | Remote (PWA) |
| `src/components/claude/GithubSheet.jsx`, `githubNews.js`, `src/components/settings/GithubSection.jsx`, `src/styles/github.css`, `src-tauri/src/github.rs` | Vývoj (GitHub) |
| `src-tauri/**` | Rust backend |

`App.jsx`: horná lišta (štítok s menom appky vo farbe profilu, v režime `deepseek`/`grok`/`openuncensored` štítok
s modelom, `TabBar` z Claude panelu, ozubené koliesko). Hlavná plocha = `ClaudePanel` (vždy namontovaný, skrytý cez
`display:none`) alebo `Settings`. App posiela do `Settings` prop
`onOpenLoginTab()`, ktorý v Claude paneli otvorí tab druhu `login`.

Udalosti na `window` medzi App a Claude panelom:
- `whcc:open-login-tab` — App → panel: otvor tab druhu `login`.
- `whcc:show-claude` — panel → App: prepni pohľad na Claude (klik na tab v lište,
  keď sú otvorené Nastavenia).
- `whcc:confirm-quit` (cancelable, `detail.quit()`) — App → panel: panel ju zruší
  cez `preventDefault()`, ak bežia sessiony, opýta sa a po súhlase zavolá `detail.quit()`.
- `whcc:account-mode` (`detail` = režim) — Nastavenia → App: režim účtu sa zmenil, lišta
  a titulok okna sa prepočítajú.
- `TabBar` sa renderuje portálom do `#topbar-center`.

### Claude panel
- Taby: nový (dialóg: hľadanie priečinka z `folders_list`, label, farba, téma okna), premenovanie
  dvojklikom, farba, zatvorenie (potvrdenie, ak beží), ťahanie, **skupiny**
  (vytvoriť, premenovať, farba, zbaliť, pretiahnuť tab do skupiny). Predloha:
  `~/Documents/GitHub/wander-hub/src/components/ClaudePanel.jsx`.
- **Vedľa seba:** pravý klik na skupinu → „Zobraziť celú skupinu vedľa seba“ / „Zrušiť
  zobrazenie vedľa seba“; pravý klik na tab v skupine → „Zobraziť vedľa seba“ (zapnúť/vypnúť
  jeden tab, pridanie vezme aj aktívny tab skupiny). Keď je aktívny tab v `group.split`,
  okno sa rovnomerne rozdelí na šírku medzi všetky taby z `split` (poradie podľa lišty);
  klik do panelu ho spraví aktívnym (linka vo farbe profilu hore). Vybratý tab sa ukáže sám
  na celé okno. Pod dva taby sa `split` zmaže. Značka ▥ na skupine aj na jej tabe.
  Logika: `withGroupSplit`, `withTabSplit`, `visiblePanes` v `tabLogic.js`.
- **Pripnutý tab** (`pinned`): pravý klik → „Pripnúť vľavo“ / „Odopnúť“. Pripnuté taby sú
  v lište úplne vľavo, pred skupinami, nie sú v žiadnej skupine; značka 📌, prerušovaný
  okraj, za posledným oddeľovač. Zobrazuje sa ako bežný tab (len po kliknutí). Ťahanie
  medzi pripnuté pripne, inam odopne. Logika: `withPinned`, `normalizeGroups`.
- **Farba tabu:** vlastná farba, inak farba skupiny (`tabColor`). Farebný tab má celé pozadie
  v tej farbe, písmo čierne na svetlej a biele na tmavej (`readableText`, YIQ > 150 = svetlá).
- **Bodka v tabe** (`tabActivity` v `activity.js`, podľa titulku terminálu od Claude Code):
  zelená = pracuje (spinner ◐◑◒◓), červená = pracoval a teraz čaká na odpoveď alebo
  povolenie (✳ po práci; pri otázke na povolenie je v titulku tiež ✳), sivá = od spustenia
  nič nerobil, prázdny krúžok = session nebeží.
- Neaktívne taby ostávajú namontované (buffer sa nestratí); pri zobrazení `fit()`.
- Po štarte obnov taby; ak `restoreSessions`, `pty_spawn` so `sessionId` → `--resume`.
- Ukončená session: prekrytie „Session skončila“ + „Spustiť znova“.
- Klávesy: Cmd+T nový tab, Cmd+W zavrieť tab, Cmd+1…9 prepnúť, Cmd+= / Cmd+- / Cmd+0
  zoom, Cmd+C kopíruje výber, **Shift+Enter → `\x1b\r`** (nový riadok v claude).
- **Obrázky:** Cmd+V → `clipboard_has_image()`; ak áno, pošli do PTY `\x16`
  (Ctrl+V — claude si obrázok z clipboardu vezme sám) a ukáž krátky toast
  „Obrázok vložený“. Inak bežný textový paste. **Drag & drop** súborov
  (`getCurrentWebview().onDragDropEvent`): počas ťahania prekrytie „Pusti sem“,
  po pustení zapíš do PTY cesty (medzery escapované `\ `, oddelené medzerou)
  v bracketed paste `\x1b[200~…\x1b[201~`.
- Lišta šablón (dá sa skryť): čipy; `insert` = vloží text (bracketed paste) bez Enter,
  `send` = text + `\r`.
- **Čistý terminál** (`kind: "shell"`): dialóg nového tabu má tretí režim „Terminál“
  (priečinok, názov, farba; bez témy okna). Tab má v lište značku `>_`, dá sa dať vedľa
  seba, do skupiny aj pripnúť. Bodka je sivá, keď PTY beží, a prázdny krúžok, keď nie
  (titulky Claude sa ignorujú). Obrázok zo schránky sa nevkladá; textový paste a
  drag&drop ciest fungujú. Po skončení „Terminál skončil“ + „Spustiť znova“ (nový shell).
- **Chat hneď pri štarte:** dialóg novej Claude session má prepínač „Zobrazenie:
  Terminál / Chat“. Voľba `chat` uloží do tabu `view: "chat"`, takže sa hneď otvorí
  ChatView a spustí chat; posledná voľba sa pamätá v `localStorage` (`whcc:newTabView`).

### Nastavenia
- **Vzhľad:** téma appky; výber témy terminálu so **živým náhľadom** (malý xterm so
  `SAMPLE_ANSI`); editor vlastnej témy (farby cez color picker, **farby diffu v chate**
  — `chatDiff.addBg/addText/delBg/delText`, font, veľkosť, výška riadku, rozostup,
  padding, kurzor); duplikovať vstavanú, premenovať, zmazať,
  export/import JSON jednej témy aj celého profilu farieb medzi klonmi (vlastné témy,
  predvolená téma, priradenie priečinkov, svetlá/tmavá téma appky).
- **GitHub / Vývoj:** login účtu, zoznam repozitárov s color pickerom (farby v sheete),
  „Načítať repozitáre“.
- **Šablóny:** CRUD (`name`, `content`, `mode`, `color`), poradie ťahaním.
- **Všeobecné:** `baseDir`, `restoreSessions`, `shareClaudeSetup`, `showTemplateBar`.
- **Účet a predplatné 🔒** (skrytá sekcia za PINom): prvé nastavenie PINu (2× zadať),
  odomknutie, potom: režim účtu (možnosti s popisom), „Skontrolovať prihlásenie“,
  „Prihlásiť sa“ (→ `onOpenLoginTab`), „Odhlásiť“, API kľúč (heslo, uložiť/zmazať,
  „uložený ✓“), v režime `deepseek`/`grok`/`openuncensored` namiesto toho kľúč poskytovateľa,
  výber modelu a upozornenie, kam odchádzajú dáta; zmena PINu, „Vytvoriť klon appky“ (typ,
  meno, farba, pri cloudových typoch kľúč → cesta + „Otvoriť“), „Zamknúť“.

---

## Spúšťače (v3, 16. 10. 2026)

Tab môže namiesto holého `claude` spustiť **spúšťací skript** zadávateľky
(KOMPAS, chobotniciari, LAMAON, universal…). Skripty žijú v repe
`~/Documents/GitHub/claudecode-setup/terminal/`, sú **spoločné pre macOS aj Linux**
a samy si robia git pull, palety (OSC 4/10/11/12), prompt, effort a `claude` spúšťajú
samy (vrátane `--dangerously-skip-permissions` a napojenia cez `~/.cc-continue.sh`).
Appka ich len spustí — logiku neduplikuje.

**Značka v skripte** (opt-in; bez nej sa skript v zozname neukáže — pomocné
`cc-continue.sh`, `cc-okno.sh`, `install.sh` ju nemajú):
```
# cc-launcher: name=KOMPAS; color=#EB002F; description=produkčná appka, deploy na PROD
```
Riadok musí byť medzi prvými 40 riadkami. Kľúče `name` (povinný), `color`, `description`.

- Nastavenie `settings.launchersDir` (default `~/Documents/GitHub/claudecode-setup/terminal`).
- Tab má navyše `launcher: string | null` (id = názov súboru bez `.sh`) a
  `launcherArgs: string` (voliteľné argumenty, napr. `teatro-cinema` pre universal).
- Druh spawnu `launcher`: rovnaký prológ ako SCRIPT (unset auth premenných,
  `CLAUDE_CONFIG_DIR`/`ANTHROPIC_API_KEY` podľa režimu účtu), potom
  `exec /bin/bash "<cesta k skriptu>" <args…>` (args rozdelené podľa medzier, bez shellu).
  `cwd` = `baseDir`. **Žiadne** `--session-id`/`--resume` (pokračovanie rieši skript).
  Cesta musí ležať v `launchersDir` (žiadne `..`, symlink mimo sa odmietne).
- „Spustiť znova“ spustí skript znova.

| príkaz | vstup | výstup |
|---|---|---|
| `launchers_list` | `{ dir? }` | `[{ id, name, color, description, path }]` zoradené podľa `name` |
| `pty_spawn` | `opts` navyše `kind: "launcher"`, `launcher`, `launcherArgs` | `{ ptyId, sessionId: "", resumed: false }` |

---

## Vstavaný prehliadač (Linux, v4)

Panel `kind: "browser"` sa správa ako každý iný tab: dá sa dať vedľa seba, do skupiny,
pripnúť aj ťahať. **Sheety** sú taby vo vnútri panela (Chrome štýl): lišta sheetov,
adresný riadok, späť/vpred/reload. `url: ""` = lokálna nová karta (webview sa nevytvára).

**Technicky:** Tauri na Linuxe vkladá child webview do `GtkBox`, kde sa pozicovať nedá.
Appka si preto okno raz prebalí: obsah okna presunie do `GtkOverlay` a každé webview
prehliadača je samostatné prekrytie (`GtkFixed`) — polohu určujú marginy vrstvy, veľkosť
size request; mimo jeho obdĺžnika ide vstup do appky. Webview vytvára priamo `wry`
(`src-tauri/src/browser_linux.rs`) a klik do stránky mu explicitne berie klávesnicový
fokus, aby sa dalo písať do formulárov. Súradnice sú CSS px relatívne k obsahovej ploche
okna. Jeden sheet = jedno webview s labelom `bw-<tabId>-<sheetId>`.

- Odkaz z terminálu → nový browser tab **vedľa** zdrojového terminálu (`withLinkSplit`:
  zdroj aj browser v skupine, `group.split` obsahuje oba). Cmd/Ctrl+klik → systémový prehliadač.
- `target=_blank`/`window.open` → nový sheet v tom istom paneli (handler vráti `Deny` + event).
- `mailto:`/`tel:` a iné schémy → systém (`browser-external` event).
- Sťahovanie: `~/Downloads`, rovnaký názov sa neprepíše („ (2)“).
- Cookies/prihlásenia: `<data>/browser` (per profil), takže prihlásenie prežije reštart.
- Skryté sheety, neaktívne panely a modály/Nastavenia webview skryjú (`browser_layout`,
  `browser_suspend`), inak by natívne view prekrylo HTML.
- Na macOS/Windows sú príkazy stub s chybou „Vstavaný prehliadač je zatiaľ len na Linuxe.“;
  UI tam panel neponúka.

| príkaz | vstup | výstup |
|---|---|---|
| `browser_create` | `{ label, url, x, y, w, h }` | — |
| `browser_layout` | `{ items: [{ label, x, y, w, h, visible }] }` | — |
| `browser_navigate` | `{ label, url }` | — |
| `browser_action` | `{ label, action: "back"\|"forward"\|"reload"\|"stop"\|"zoom", value? }` | — |
| `browser_close` | `{ label }` | — |
| `browser_suspend` | `{ suspended }` | — |
| `browser_state` | `{ labels }` | `[{ label, url, title, loading }]` |

Eventy: `browser-state` `{ label, url, title, loading }`, `browser-new-window`
`{ label, url }`, `browser-download` `{ label, url, path, state }`, `browser-external`
`{ label, url }`.

---

## Chatový režim tabu (prototyp, 2. 12. 2026)

Voliteľný pohľad na bežnú Claude session: namiesto mriežky znakov (xterm) bubliny,
markdown, karty nástrojov a diffy. Prepína sa per tab (pravý klik na tab → „Zobrazenie“ →
„Terminál“ / „Chat (prototyp)“, v chate aj tlačidlo „Terminál“ v hlavičke). Len taby, kde
`canChat(tab)` (nie `login`, `shell`, `browser`, spúšťač). Predvolený ostáva terminál.

- **Proces:** rovnaké spustenie ako PTY druh `claude` (`pty::plan_launch`: účet, kľúče, env,
  login shell, `--dangerously-skip-permissions`, `--session-id`/`--resume`, `--settings`),
  navyše `-p --input-format stream-json --output-format stream-json --verbose
  --include-partial-messages`. Rúry namiesto PTY (`std::process::Command`), register
  `AppState.chats`. stdout: riadok = JSON udalosť → Channel; ne-JSON riadok →
  `{ type: "raw", text }`; stderr po riadkoch → `{ type: "stderr", text }`. Koniec → event
  `chat-exit` `{ chatId, code }`. Pri ukončení appky sa zabijú aj chaty.
- **Vstup:** frontend posiela celé JSON objekty: správa
  `{ type: "user", message: { role: "user", content: [{ type: "text", text }] } }`,
  prerušenie (Esc / ■) `{ type: "control_request", request_id, request: { subtype: "interrupt" } }`.
- **História:** `-p --resume` starú konverzáciu nevypíše, preto `chat_history` načíta
  `<configDir>/projects/*/<sessionId>.jsonl` (len `user`/`assistant`, bez `isSidechain`
  a `isMeta`, posledných 400).
- **Prepnutie:** bežiaci proces sa ukončí (terminál cez `pty_kill`, chat pri odmontovaní cez
  `chat_kill`) a nový pokračuje v tej istej session aj pri vypnutom „obnoviť sessiony“.
- **Panel:** drag & drop súborov a šablóny idú do poľa na písanie (`registerApi` →
  `insertText`, `sendText`). Vložený obrázok (Cmd/Ctrl+V) sa uloží cez
  `clipboard_save_image` a pošle ako cesta k súboru. Bodka tabu cez `setTabTitle`
  (◐ počas práce, ✳ po `result`).
- **Pátička:** `chat_statusline` spustí `statusLine` príkaz z nastavení
  (`<config>/settings.json`; prebíja ho projekt a `.claude/settings.local.json`) a pošle mu
  JSON, aký inak dostáva od Claude Code: `session_id`, `transcript_path`, `cwd`, `model`,
  `context_window` (posledná odpoveď z prepisu, okno podľa režimu — DeepSeek 786 432,
  Grok a OpenUncensored podľa modelu, Claude okno modelu), `rate_limits` (5h/7d zo streamu, inak z OAuth
  usage endpointu — to isté, čo `/usage`; token sa číta z Keychainu podľa config
  priečinka, cache 60 s, nikdy sa neloguje) a `session_name` z udalosti
  `session_title_changed`. Výstup (ANSI) sa vykreslí pod
  vstupné pole. Pre model `claude-*` sa namiesto textu kreslia **dlaždice vedľa seba**:
  model, kontext v % (proti prahu auto-kompakcie, okno − 33 000), 5h a týždeň v %; posledná
  dlaždica je práca — „Bash beží“, prípadne „Agenti hotoví/celkom · %“ s názvami bežiacich
  agentov (percento je za skupinu; Claude Code percento jednotlivého agenta neposiela).
  Bypass permissions sa v chate nezobrazuje. Farbu názvu v riadku „téma“ určuje `/color`;
  Claude Code ju drží len v pamäti, preto ju chat číta z udalosti `local_command_run`
  (naživo) a z textu príkazu v prepise (po obnovení session) a berie farbu z ANSI palety
  témy. Bez `statusLine` sa pre Claude dlaždice ukážu aj tak (text chýba).
- **Téma:** chat preberá tému tabu (`resolveChatTheme`: `tab.chatThemeId`, inak
  `tab.themeId`) — pozadie a text z nej, plochy a okraje sa dopočítajú zmiešaním, akcent
  je modrá témy (`themes.js → chatThemeVars`). Vlastná téma len pre chat sa vyberá
  pravým klikom na tab → „Téma chatu“; „Ako okno“ ju zruší (platí len na desktope —
  mobilná PWA má vlastnú paletu). Svetlosť témy určuje aj
  paletu pátičky a farbu názvu z `/color` (`sessionColorHex`). Prepnutie témy okna teda
  mení aj chat, ak nemá vlastnú.
- **Lomkové príkazy:** keď vstup začne `/` (bez medzery), nad poľom sa ponúkne filter
  z `slash_commands` z `init` udalosti; ↑↓ vyberá, Enter/klik vloží príkaz, Esc zavrie.
  Interaktívne príkazy (`config`, `login`, `resume`, `permissions`, `mcp`, `agents`,
  `hooks`, `help`, `model`, `output-style`, `focus`) ponúknu „terminál“ a prepnú tab;
  ostatné (lokálne príkazy aj skilly) sa vložia do vstupu a odošlú Enterom.
- **Neobsahuje (zatiaľ):** interaktívne obrazovky Claude Code (`/login`, `/config`, výber
  pri `/resume`) — na ne je prepnutie na terminál; otázky na povolenia (session beží so
  `--dangerously-skip-permissions` ako terminál); spustenie chatu z telefónu (telefón sa
  pripojí len k bežiacemu chatu, viď nižšie).
- **Telefón:** chatový tab je v zozname ako `chat` a telefón ho otvorí ako chatovú
  obrazovku (`src/remote/ChatScreen.jsx`): história z prepisu (`GET
  /api/tabs/:id/chat/history`) + živé stream-json udalosti (`WS /api/chats/:chatId`),
  vstup `{type:"user", text}` a prerušenie `{type:"interrupt"}` tamtiež. Chat musí bežať
  na Macu — z telefónu sa zatiaľ nespúšťa.

| príkaz | vstup | výstup |
|---|---|---|
| `chat_spawn` | `{ opts: SpawnOpts (kind "claude"), onEvent: Channel<JSON> }` | `{ chatId, sessionId, resumed }` |
| `chat_write` | `{ chatId, message }` (JSON objekt, pošle sa ako jeden riadok) | — |
| `chat_kill` | `{ chatId }` | — |
| `chat_history` | `{ sessionId }` | `[{ type: "user" \| "assistant", message }]` |
| `chat_statusline` | `{ chatId, model, title, theme }` | `{ text: string \| null, stats: { model, context: { used, limit, percent }, fiveHour: { percent, resetsAt } \| null, sevenDay: … } } \| null` |

---

## Vývoj (GitHub)

Sheet „Vývoj“ je prehľad commitov celého účtu `settings.github.login` (default
`marossollar-108`). Dáta číta Rust cez `gh api` (rovnaká autentifikácia ako update
lišta), takže netreba vlastný token.

- **Desktop:** prepínač „Vývoj“ v topbare (`settings.github.sheetOpen`) zobrazí sheet
  dokovaný vľavo pred Claude panelom. Prvý zoznam sú repozitáre zoradené podľa
  poslednej zmeny (`user/repos?sort=pushed`, doplnené o posledný commit autora z
  `search/commits`); klik otvorí commity repozitára (`repos/:repo/commits?author=`).
  Hore je hľadanie naprieč celým účtom (`search/commits?q=author:<login> <text>`),
  ktoré hľadá aj v tele commitov; výsledky sú po dňoch (Dnes/Včera/dátum) s typom
  commitu (feat/fix/…), farbou repozitára a rozbalením „Viac“.
- **Mobil:** v zozname sessionov je hore položka „Vývoj aplikácií“, ktorá otvorí
  samostatnú obrazovku (`NewsScreen`) s rovnakým zoznamom, detailom a hľadaním;
  farby repozitárov prídu v odpovedi `/api/github/overview`.
- **Farby:** Nastavenia → GitHub / Vývoj; `settings.github.repoColors[fullName]`
  (bez záznamu stabilná farba z palety).
- **Cache:** prehľad 5 minút; detail a hľadanie sa pýtajú pri každom použití.

| príkaz | vstup | výstup |
|---|---|---|
| `github_overview` | `{ login? }` | `{ login, repos: [{ fullName, name, owner, private, pushedAt, description, language, latest }], totalCommits, fetchedAt }` |
| `github_repo` | `{ login?, repo, page? }` | `{ repo, page, commits }` |
| `github_search` | `{ login?, query }` | `{ totalCount, commits }` |

`commits` = `{ repo, sha, shortSha, title, body, date, url, author }`.

HTTP (PWA, po overení zariadenia): `GET /api/github/overview`,
`GET /api/github/repo?repo=&page=`, `GET /api/github/search?q=`.

## Remote z mobilu (v5, 30. 11. 2026)

Cieľ: z telefónu vidieť zoznam sessionov tejto appky (presne tie taby, ktoré sú na Macu)
a otvoriť ktorýkoľvek z nich ako plnohodnotný terminál – písať, potvrdzovať, spustiť
zastavenú session, založiť novú. Zatiaľ jeden používateľ (zadávateľka) a jeden telefón
(Google Pixel 9 Pro, Android, Chrome); iné telefóny a ľudia sú fáza 3.

Rozhodnutia: vlastný modul v appke, žiadny cudzí wrapper ani cloud relay; sieť = Tailscale;
žiadne skenovanie QR – spárovanie má byť automatické; remote musí fungovať aj vtedy, keď ho
pred odchodom „nestihne zapnúť“ → remote beží stále, appka sa spúšťa po prihlásení a nenechá
Mac zaspať.

### Architektúra

```
Pixel (Chrome PWA) ──Tailscale (WireGuard)──▶ Mac: tailscale serve :<port> (HTTPS, cert *.ts.net)
                                                   │  pridá hlavičky Tailscale-User-Login, X-Forwarded-For
                                                   ▼
                                     WanderHUB CC: HTTP + WebSocket server na 127.0.0.1:<port>
                                                   │
                                     ten istý PTY register ako desktop (pty.rs)
```

Server beží v procese appky (Rust, `src-tauri/src/remote/`), počúva len na `127.0.0.1`.
Zvonku je dostupný výhradne cez `tailscale serve`, ktorý dodá HTTPS s platným certifikátom
(PWA a WebCrypto vyžadujú secure context) a identitu prihláseného používateľa tailnetu.
Na `0.0.0.0` ani na tailnet IP sa nikdy nebinduje.

Crates navyše: `axum` (s `ws`), `tokio`, `futures-util`, `sha2`, `base64`,
`tauri-plugin-autostart`.

PWA je druhý vstup Vite buildu (`remote.html` → `dist/remote.html`). Rust ju servíruje
z pribalených assetov appky (`app.asset_resolver()`), nič sa nesťahuje z internetu.

Každý profil (klon appky) má vlastný port a vlastnú PWA. Port sa vyberie pri prvom štarte
z rozsahu 47801–47899 (prvý voľný) a uloží do `settings.remote.port`. Na telefóne je potom
každý klon samostatná ikona „CC <name>“ vo farbe profilu (manifest generuje server dynamicky).

### Tailscale – automatické nastavenie

Pri štarte (a tlačidlom „Skontrolovať“ v Nastaveniach) appka:

1. Nájde CLI: `tailscale` v PATH, inak `/Applications/Tailscale.app/Contents/MacOS/Tailscale`
   (Linux: `/usr/bin/tailscale`). Chýba → stav `tailscaleMissing`, server beží aj tak
   (lokálne), v Nastaveniach návod.
2. `tailscale status --json` → `BackendState == "Running"`, `Self.DNSName`
   (`<mac>.<tailnet>.ts.net`), prihlásený login (`User[Self.UserID].LoginName`).
3. Ak je `settings.remote.allowedLogins` prázdne, predvyplní ho loginom Macu (e-mail sa
   nikde v repe neukladá, len v `state.json` profilu).
4. Zapne serve: `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`
   (idempotentné). Zlyhá pre vypnuté HTTPS certifikáty v tailnete → stav `httpsCertsOff`, a pre nepovolené
   Serve na tailnete → stav `serveDisabled` s odkazom do admin konzoly (DNS → HTTPS
   Certificates / Serve). CLI pri nepovolenom Serve čaká, preto ho appka volá s časovým
   limitom 20 s. Pri `remote.enabled = false`
   appka svoje pravidlo zruší (`tailscale serve --https=<port> off`).

URL pre telefón = `https://<Self.DNSName bez bodky na konci>:<port>/`.

### Overenie (3 vrstvy, bez QR)

- **Sieť:** dostupné len zo zariadení v tvojom tailnete (Tailscale prihlásený tým istým účtom).
- **Identita Tailscale:** každá požiadavka musí mať hlavičku `Tailscale-User-Login` (pridáva
  ju `tailscale serve`, zvonku sa podvrhnúť nedá) a jej hodnota musí byť v `allowedLogins`
  (porovnanie bez ohľadu na veľkosť písmen). Navyše `Host` musí byť `<DNSName>:<port>`
  (ochrana pred DNS rebindingom) a WebSocket `Origin` sa musí rovnať `https://<Host>`.
  Inak 403 bez tela.
- **Schválené zariadenie (jednorazovo, bez QR):**
  - Prvé otvorenie URL z nového zariadenia → server vytvorí žiadosť: názov uzla z
    `tailscale whois --json <IP z X-Forwarded-For>` (napr. `pixel-9-pro`), OS, login
    a 6-miestny kód. Telefón ukáže „Čakám na schválenie na Macu… kód 482 913“.
  - Appka na Macu ukáže dialóg (aj keď je okno skryté – vytiahne ho do popredia)
    „Povoliť zariadeniu pixel-9-pro ovládať CC <name>? Kód 482 913“ → Povoliť / Zamietnuť.
    Povolenie vyžaduje PIN, ak je nastavený (🔒 – zariadenie dostane plný terminál so
    `--dangerously-skip-permissions`). Žiadosť platí 5 min.
  - Po povolení telefón dostane token zariadenia (32 B náhodných, base64url) v cookie
    `whcc_dev` (HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=90 dní, každé použitie
    posúva platnosť). V `.secure.json` je len sha256 tokenu.
  - Ďalšie otvorenia sú okamžité, bez akéhokoľvek kroku. Pri ceste cez Tailscale token
    platí len so zhodným loginom a uzlom (ukradnutá cookie z iného uzla nestačí); pri
    externom proxy (platná hlavička `x-whcc-proxy`) je cookie jediná identita — Tailscale
    login ani uzol tam neexistujú, inak by každé vypnutie Tailscale vyzeralo ako nové
    zariadenie a pýtalo PIN na Macu.
  - Odvolanie: Nastavenia → Remote → zoznam zariadení → „Odobrať“ (okamžite zavrie aj
    otvorené WebSockety daného zariadenia).

Limity: max. 10 neúspešných požiadaviek / min na IP → 60 s blok; max. 3 čakajúce žiadosti
o spárovanie naraz. Všetko podstatné ide do `<profil>/remote.log` (pripojenie, spárovanie,
odvolanie, otvorenie/založenie tabu – nikdy obsah terminálu), rotácia pri 1 MB.

**Externý proxy (mimo Tailscale):** `settings.remote.externalHosts` + tajomstvo
v `.secure.json` (`remote_proxy_secret`). Nginx na inom serveri vystaví doménu, proxuje na
tunel a pridá hlavičku `x-whcc-proxy: <tajomstvo>`; `guard` prijme Host z `externalHosts`
len s platnou hlavičkou (inak 403, bez tajomstva sa cesta neaktivuje). Párovanie zariadení
a cookie ostávajú; Tailscale identita sa v tomto režime nahradzuje. Tajomstvo sa generuje
v Nastavenia → Remote (get/generate/clear). Doména sa vyberá v tom istom mieste: čipy `externalHosts` + select
pripravených domén (`wanderhub.sollarmed.sk`, `maros/nika/maja/maria.wanderhub.tech`)
alebo vlastná. Ukladá sa do `state.json` profilu, takže je viazaná na počítač a používateľa;
jeden počítač môže mať aj dve (ambulancia + osobná). Serverová časť a tunely:
`docs/remote-domains.md`.

### Vždy dostupné („nestihla som zapnúť“)

- `settings.remote.enabled` je default `true`; server štartuje s appkou.
- `settings.remote.launchAtLogin` (default `true`) → `tauri-plugin-autostart` (LaunchAgent).
  Po prihlásení appka obnoví taby ako dnes (`restoreSessions`).
- `settings.remote.preventSleep` (default `true`) → kým remote beží, appka drží
  `caffeinate -s -w <pid appky>`. `-s` platí len na napájaní zo siete, na batérii Mac zaspí
  normálne. Zatvorený notebook bez externého monitora zaspí vždy – to appka neobíde.

### HTTP / WS API (všetko pod `/api`, JSON, len po overení)

| metóda + cesta | odpoveď / správanie |
|---|---|
| `GET /`, `/manifest.webmanifest`, `/sw.js`, `/icon-*.png`, `/assets/*` | PWA (pre neschválené zariadenie stránka čakania na schválenie) |
| `POST /api/pair` | vytvorí žiadosť → `{ requestId, code, deviceName }` |
| `GET /api/pair/:requestId` | `{ state: "pending" \| "approved" \| "rejected" \| "expired" }`; pri approved nastaví cookie |
| `GET /api/me` | `{ profile: { id, name, color, accountMode }, device: { id, name }, login }` |
| `GET /api/tabs` | `{ tabs: RemoteTab[], groups, activeTabId, customThemes, defaultThemeId }` |
| `GET /api/folders?q=` | `{ folders: string[] }` (podpriečinky `baseDir`) |
| `POST /api/tabs` `{ kind: "claude" \| "shell", folder, label? }` | desktop založí tab → `{ tabId, running, kind, folder, label }` |
| `POST /api/tabs/:tabId/start` | spustí zastavenú session (desktop urobí „Spustiť znova“ / `--resume`) |
| `GET /api/templates` | `{ templates }` |
| `POST /api/upload` `{ mime, data (base64), name? }` | príloha z telefónu (fotka alebo súbor) → `{ path }` (uloží do `<profil>/paste/`, max 20 MB; prípona z pôvodného názvu — max 8 bezpečných znakov — inak podľa MIME, inak `bin`) |
| `WS /api/events` | `tabs-changed`, `tab-activity { tabId, activity, title }`, `tab-exit { tabId, code }`, `device-revoked` (socket sa zavrie) |
| `WS /api/tabs/:tabId/term` | terminál, viď nižšie |
| `GET /api/tabs/:tabId/chat/history` | `{ events }` — história chatu z prepisu (posledných 400 správ) |
| `WS /api/chats/:chatId` | živé udalosti chatu (rovnaké stream-json ako desktop); z telefónu `{type:"user", text}` / `{type:"interrupt"}`; server posiela `{type:"error", text}` |
| `GET /api/github/overview` | `{ login, repos, totalCommits, fetchedAt, repoColors }` — Vývoj (repoColors z `settings.github.repoColors`) |
| `GET /api/github/repo?repo=&page=` | `{ repo, page, commits }` — commity repozitára autora |
| `GET /api/github/search?q=` | `{ totalCount, commits }` — hľadanie naprieč účtom |

`RemoteTab = { id, kind, view ("terminal" | "chat"), chatId (bežiaci chat alebo null),
label, color (vypočítaná ako tabColor), folder, groupId, pinned, running,
activity: "working" | "waiting" | "idle" | "stopped", title, lastOutputAt, themeId }`.
Taby `browser` a `login` sa neposielajú; chatový tab telefón otvorí ako chat.

### Terminál (`WS /api/tabs/:tabId/term`)

- Server → klient: binárne rámce = surové bajty z PTY (rovnaké zlučovanie 32 KB / 8 ms);
  textové rámce JSON `{ type: "size", cols, rows, owner: "desktop" | "remote" }`,
  `{ type: "exit", code }`.
- Pri pripojení: najprv `size`, potom replay z kruhového buffera (posledných 256 KB výstupu
  daného PTY), potom živý výstup.
- Klient → server: `{ type: "input", data }` (UTF-8), `{ type: "resize", cols, rows }`,
  `{ type: "takeSize" }` / `{ type: "releaseSize" }`.
- Veľkosť: PTY má jednu veľkosť. Default ju drží desktop; telefón ju prevezme tlačidlom
  „Prispôsobiť mobilu“ (`takeSize` + `resize`) → Claude Code sa prekreslí na šírku telefónu.
  Keď sa telefón odpojí alebo desktop dostane fokus/vstup v tom tabe, veľkosť sa vráti
  desktopu (frontend zavolá `fit()` + `pty_resize`). Bez prevzatia telefón zobrazuje terminál
  v pôvodnej šírke so zmenšeným písmom a vodorovným posunom.
- Viac klientov na jeden tab je povolené (desktop + telefón vidia to isté naživo).

### Zmeny v Rust backende

- `pty.rs`: register PTY si k `ptyId` pamätá `tabId`, kruhový buffer 256 KB, posledný titulok
  (parsovanie OSC 0/2 vo výstupe) a čas posledného výstupu. Výstup ide do Channel desktopu aj
  do `tokio::sync::broadcast` pre remote klientov. Správanie desktopu sa nemení.
- Desktop je stále jediný, kto spúšťa PTY (má Channel, tému, appearance, PIN logiku). Remote
  o spustenie len požiada eventom a čaká (timeout 15 s) na PTY v registri.
- `src-tauri/src/remote/`: `mod.rs` (stav, štart/stop, nastavenia, príkazy), `server.rs`
  (axum routy, statické assety, WS), `auth.rs` (hlavičky, Host/Origin, limity),
  `pair.rs` (žiadosti, kódy, cookie, zariadenia), `tailscale.rs` (CLI volania), `power.rs`
  (`caffeinate`).

### Nové Tauri príkazy

| príkaz | vstup | výstup |
|---|---|---|
| `remote_status` | — | `{ enabled, running, port, url, error, tailscale: { found, running, login, dnsName, serveActive, httpsCertsOff, serveDisabled, serveEnableUrl }, devices, pending }` |
| `remote_set_enabled` | `{ enabled }` | — (zapne/vypne server aj serve pravidlo) |
| `remote_refresh_tailscale` | — | rovnaké ako `remote_status` |
| `remote_pair_approve` 🔒 | `{ requestId }` | — |
| `remote_pair_reject` | `{ requestId }` | — |
| `remote_device_revoke` | `{ deviceId }` | — |
| `remote_tab_ready` | `{ tabId, ptyId }` | — (desktop hlási, že tab na žiadosť remote beží) |
| `remote_size_owner` | `{ tabId, owner: "desktop" }` | — (desktop si berie veľkosť späť) |

Nové eventy z Rustu: `remote-pair-request { requestId, deviceName, login, code }`,
`remote-open-tab { tabId }` (spusti zastavený tab), `remote-new-tab { tabId, kind, folder,
label }` (založ tab s týmto id, neaktivuj ho na desktope), `remote-size { tabId, owner, cols,
rows }`, `remote-clients { tabId, count }` (desktop ukáže pri tabe značku 📱).

`state.json` – `settings.remote`:

```json
"remote": { "enabled": true, "port": null, "launchAtLogin": true, "preventSleep": true,
            "allowedLogins": [] }   // prázdne = predvyplní sa loginom Macu z Tailscale
```

`.secure.json` – `remoteDevices: [ { id, name, login, nodeKey, tokenHash, createdAt,
lastSeenAt } ]`.

### Frontend desktopu

- `src/api.js`: wrappery nových príkazov + `onRemotePairRequest`, `onRemoteOpenTab`,
  `onRemoteNewTab`, `onRemoteSize`, `onRemoteClients`.
- Claude panel: reaguje na `remote-open-tab` / `remote-new-tab` rovnako ako na klik (vrátane
  `--resume`), potom `remote_tab_ready`. Značka 📱 v tabe. Pri `remote-size` s `owner:
  "remote"` prekrytie „Veľkosť ovláda mobil – kliknutím vrátiť“.
- Dialóg spárovania (`src/components/RemotePairDialog.jsx`, vlastník App) – viditeľný nad
  čímkoľvek, aj nad Nastaveniami; s PIN poľom, ak je PIN nastavený a zamknutý.
- Nastavenia → nová sekcia Remote (mobil): prepínač Zapnuté, stav Tailscale (zelené/červené
  riadky s návodom na opravu), URL + „Kopírovať“, prepínače „Spúšťať po prihlásení“ a
  „Nenechať Mac zaspať (na sieti)“, povolené loginy, zoznam zariadení s „Odobrať“, odkaz
  „Ako nastaviť telefón“.

### Mobilná PWA (`remote.html`, `src/remote/*`, `src/styles/remote.css`)

Rovnaké fonty (`@fontsource`) a témy terminálu (`src/terminal/themes.js`), xterm.js
s addon-fit a addon-unicode11 (bez webgl, na mobile canvas/DOM).

- Obrazovka Sessiony: pripnuté navrchu, potom skupiny (nadpis vo farbe skupiny), riadok =
  farebný pruh, label, priečinok, bodka aktivity (rovnaká logika ako `activity.js`),
  „pred 3 min“. Živé cez WS `/api/events`. Ťuk = otvoriť, dlhý ťuk na zastavenú session =
  „Spustiť“. Tlačidlo + Nová (Claude / Terminál, hľadanie priečinka).
- Široký režim (≥ 900 px — počítač, tablet na šírku): zoznam ostáva vľavo a vpravo
  pribudne lišta tabov ako na desktope (pripnuté, skupiny, farby, bodky aktivity)
  s obsahom zvoleného tabu (terminál/chat). Na telefóne sa nič nemení.
- Obrazovka Chat (chatové taby): bubliny, karty nástrojov, vstup a prerušenie; história
  z prepisu a živé udalosti cez `WS /api/chats/:chatId`. Pripojí sa len k bežiacemu chatu.
  Tlačidlo **＋** pri poli správy: „📷 Odfotiť“ (kamera) / „📎 Vybrať súbor“ (ľubovoľný
  súbor z telefónu) — appka ho nahrá do `<profil>/paste/` a cestu vloží do správy.
- Obrazovka Terminál: horná lišta (← späť, label, „Prispôsobiť mobilu“), xterm, nad
  klávesnicou pás kláves Esc Tab ↑ ↓ ← → Ctrl-C ⏎ (Shift+Enter = nový riadok) / Šablóny /
  📷 (fotka z telefónu — appka ju uloží do `<profil>/paste/` a do poľa vloží cestu).
  Dole pole na písanie (natívna textarea – funguje diktovanie Gboardu a diakritika):
  „Odoslať“ pošle text ako bracketed paste + `\r`. Písanie priamo do xtermu ostáva možné.
- Service worker (`public/sw.js`) cachuje len kostru appky (nie dáta); bez spojenia stránka
  „Mac je nedostupný“ + „Skúsiť znova“. Automatické opätovné pripojenie WebSocketu
  (1 s → 2 s → 5 s → 10 s).
- Manifest: name „CC <name>“, theme_color = farba profilu, display: standalone, ikony =
  odznak profilu (server ich generuje z `base-1024.png`).

### Nastavenie telefónu a Tailscale

Raz v Tailscale admin konzole (`login.tailscale.com`):

1. DNS → MagicDNS: zapnuté, HTTPS Certificates: Enable a Serve: Enable (bez Serve sa telefón nepripojí; appka v Nastaveniach ukáže priamy odkaz).
2. Machines → Mac a Pixel → „…“ → Disable key expiry (inak sa po 180 dňoch uzol odhlási
   a remote prestane fungovať práve vtedy, keď si preč).

Na Macu: 3. Tailscale appka prihlásená, v jej nastaveniach Launch at login. 4. (Záloha
k „Nenechať Mac zaspať“) Systémové nastavenia → Batéria → Možnosti → Zabrániť automatickému
spánku na sieťovom adaptéri, keď je displej vypnutý.

Na Pixeli 9 Pro: 5. Nainštalovať Tailscale z Google Play, prihlásiť sa tým istým Google
účtom ako na Macu. 6. Nastavenia → Sieť a internet → VPN → ⚙ pri Tailscale → Vždy zapnutá
VPN. „Blokovať pripojenia bez VPN“ nechať vypnuté. 7. Nastavenia → Aplikácie → Tailscale →
Využitie batérie → Neobmedzené. 8. V Chrome otvoriť URL z Nastavení appky → na Macu potvrdiť
dialóg s rovnakým kódom → v Chrome ⋮ → Inštalovať aplikáciu. 9. Pre každý klon appky
zopakovať krok 8 (vlastná URL / port).

### Fázy

- **F1 (toto):** server, Tailscale serve, overenie + spárovanie, zoznam sessionov, terminál,
  spustiť/založiť session, autostart, caffeinate, sekcia v Nastaveniach, PWA.
- **F2:** push notifikácia „Claude čaká na odpoveď“ (Web Push cez VAPID – jediná vec, ktorá
  ide mimo tailnet, cez FCM; obsah notifikácie len label tabu), poslať fotku z telefónu do
  session (upload do `<profil>/paste/` → cesta do poľa správy — **hotové**), šablóny ako čipy
  (hotové už v F1).
- **F3:** ďalšie telefóny a ľudia (iPhone – Safari PWA, ten istý kód; viac loginov
  v `allowedLogins`, oprávnenie na úrovni tabu/skupiny).

### Akceptačné kritériá F1

- Z Pixelu cez mobilné dáta (nie Wi-Fi) sa po jednom potvrdení na Macu otvorí zoznam tabov
  a ďalšie otvorenia sú bez akéhokoľvek kroku.
- Požiadavka bez hlavičky Tailscale, s iným loginom, iným Host alebo z odvolaného zariadenia
  = 403; na `0.0.0.0`/tailnet IP nič nepočúva (`lsof -iTCP -sTCP:LISTEN`).
- Text napísaný na telefóne sa objaví v desktopovom tabe naživo a naopak.
- Zastavená session sa z telefónu spustí s `--resume` a pokračuje v pôvodnej konverzácii.
- Po reštarte Macu (bez prihlásenia sa do appky ručne) je remote dostupný do 1 min po
  prihlásení používateľa do macOS.
- Správanie desktopu bez pripojeného telefónu je identické s v4.

---

## Build a inštalácia

- `npm run tauri dev` — vývoj.
- `npm run release` — `tauri build --bundles app` + kopírovanie do
  `/Applications/WanderHUB CC.app` + `xattr -cr`.
- Klony vznikajú z nainštalovanej appky (Nastavenia → Účet), nie buildom.

## Platformy

**macOS** (v1, overené) a **Linux — Ubuntu / GNOME** (v2, 16. 10. 2026, aj s klonmi).
Mac-špecifický kód je za `#[cfg(target_os = "macos")]`, Linux za
`#[cfg(target_os = "linux")]`. **Správanie na Macu sa pridaním Linuxu nemení.**

### Linux (v2)

**Profil**
- Profil sa vyberá argumentom `--profile <id>` (bez neho `main`). Meno a farba
  klonu sú v `<data>/profiles/<id>/profile.json` (na Macu ostáva `Contents/Resources/profile.json`).
- Dátový priečinok je **stabilný bez ohľadu na profil**:
  `~/.local/share/com.wanderhub.cc/profiles/<id>/` (rovnaká štruktúra ako na Macu).
- **Každý profil musí byť samostatná GTK aplikácia**, inak by druhé spustenie
  (iný profil) len aktivovalo prvé okno cez D-Bus a skončilo, a v Docku by sa
  profily zliali. Preto app id / WM_CLASS = `com.wanderhub.cc.<id>` (pre `main`
  `com.wanderhub.cc`). Ako presne to Tauri 2.12 / tao umožňuje, sa overuje
  v ich zdrojákoch (napr. úprava `context.config_mut().identifier` pred
  `Builder::run` alebo `glib::set_prgname`), nie odhadom.

**Klon na Linuxe** (`profile_clone`, rovnaký príkaz a PIN ako na Macu)
1. `id` ako na Macu, zapíš `<data>/profiles/<id>/profile.json` `{id, name, color, accountMode?}`.
2. Ikona: rovnaký odznak ako na Macu → `<data>/profiles/<id>/icon.png` (512 px).
3. Spúšťač `~/.local/share/applications/wanderhub-cc-<id>.desktop`:
   `Name=CC <name>`, `Exec="<current_exe>" --profile <id>`, `Icon=<cesta k icon.png>`,
   `StartupWMClass=com.wanderhub.cc.<id>`, `Terminal=false`,
   `Categories=Development;`, `Type=Application`. Existuje → chyba, neprepisuj.
4. `update-desktop-database ~/.local/share/applications` (chyba sa ignoruje).
5. Vráť cestu k `.desktop`. `app_open(path)` pre `.desktop` spustí `gio launch <path>`.
- Klony sú len spúšťače nainštalovanej binárky, takže sa aktualizujú spolu s ňou.

**Shell** — `$SHELL`, ak existuje, inak `/bin/bash`; rovnaký SCRIPT a `-l -c` (funguje
v bash aj zsh). PATH navyše `~/.local/bin`, `~/.npm-global/bin`, `/usr/local/bin`.

**Kľúč** — `keyring` so Secret Service (GNOME Keyring), rovnaký service/account ako na Macu.

**Schránka** — `arboard` s podporou Waylandu. Claude Code na Linuxe číta obrázok
zo schránky cez `xclip` / `wl-paste`, preto ich `.deb` vyžaduje ako závislosti.

**Menu** — na Linuxe žiadne natívne menu. Ukončenie = zatvorenie okna
(`CloseRequested` → `close-requested`, ako na Macu).

**Nové / rozšírené príkazy (obe platformy)**

| príkaz | vstup | výstup |
|---|---|---|
| `profile_get` | — | navyše `platform: "macos" \| "linux"` |
| `clipboard_read_text` | — | `string \| null` (text zo schránky cez Rust) |
| `clipboard_write_text` | `{ text }` | — (text do schránky cez Rust) |
| `update_check` / `update_install` | — | viď **Aktualizácia** nižšie |

Capability navyše: `core:window:allow-close` (frontend zatvára okno pri Ctrl+Shift+Q).

**Aktualizácia (Linux a macOS, `src-tauri/src/update.rs`)**

Frontend volá `update_check` pri štarte a každých 10 min: `gh release view <tag>` (repo je
súkromné, ide cez `gh` prihlásené používateľom; `gh` sa hľadá aj v `/opt/homebrew/bin` a
`/usr/local/bin`, lebo appka z Findera nemá Homebrew v PATH), verzia = prvé `x.y.z` v názve
releasu, číselne vyššia než `package_info().version` → lišta pod hornou lištou
„Aktualizovať / Neskôr“. Chýbajúce `gh`, neprihlásené `gh` či bez siete = ticho nič.
„Aktualizovať“ nespustí inštaláciu hneď: lišta čaká, kým Claude v žiadnom tabe nepracuje
(`src/components/claude/activity.js`: titulok terminálu od claude začína počas práce
znakom ◐ ◑ ◒ ◓, pri čakaní na vstup ✳; overené na Claude Code 2.1.302 — výstup do
terminálu ako signál nestačí, statusline sa prekresľuje aj pri nečinnosti). Kontrola každé
3 s, inštalácia po dvoch kontrolách po sebe bez práce; čakanie sa dá zrušiť.
`update_install`: `gh release download` do `<data>/update/`, inštalácia, `kill_all`,
`app.restart()`. Frontend pred volaním uloží stav (`flushSave`).
Viac okien naraz (hlavná appka + klony): `update_check` porovná aj verziu na disku (Linux
`dpkg-query`, macOS `CFBundleShortVersionString` hlavnej appky). Keď ju už nainštalovalo
iné okno (`ready: true`), lišta ponúkne len „Reštartovať“ → `update_restart` (`kill_all` +
`app.restart()`), tiež až keď Claude nepracuje. Na macOS môže aktualizovať aj klon
(nainštaluje do hlavnej appky aj do všetkých klonov).

- Linux: tag `linux-latest`, len appka z `.deb` (`/usr/bin/wanderhub-cc`, bez `APPIMAGE`).
  `pkexec env DEBIAN_FRONTEND=noninteractive apt-get install -y <cesta>` (okno na heslo;
  kód 126/127 = „zrušená“).
- macOS: tag `macos-latest` (univerzálny `.app` v zipe, podpis ad-hoc). Aktualizovať môže
  hlavná appka `/Applications/WanderHUB CC.app` aj klon; nová verzia sa vždy inštaluje do
  hlavnej appky. `ditto -x -k`, starý bundle sa
  premenuje na `/Applications/.WanderHUB CC.old.app`, nový sa nakopíruje cez `ditto` (pri
  chybe sa starý vráti), `xattr -cr`. Potom sa program `Contents/MacOS/wanderhub-cc`
  nakopíruje do každého klonu `/Applications/CC *.app` s `Contents/Resources/profile.json`
  (dočasný súbor + premenovanie, aby bežiaci klon nespadol), `xattr -cr` a `codesign
  --force --deep --sign -`. Chyba klonu aktualizáciu nezastaví (len `eprintln`).

**Skratky podľa platformy**

| akcia | macOS | Linux |
|---|---|---|
| nový tab | Cmd+T | Ctrl+Shift+T |
| zavrieť tab | Cmd+W | Ctrl+Shift+W |
| prepnúť tab | Cmd+1…9 | Alt+1…9 |
| zoom | Cmd+= / Cmd+- / Cmd+0 | Ctrl+= / Ctrl+- / Ctrl+0 |
| zoom tlačidlami | A− / A+ vpravo v lište tabov | A− / A+ vpravo v lište tabov |
| kopírovať výber | Cmd+C | Cmd+C alebo Ctrl+Shift+C, pravé tlačidlo |
| vložiť (obrázok → `\x16`, inak text) | Cmd+V | Cmd+V alebo Ctrl+Shift+V (text cez `clipboard_read_text` v bracketed paste) |
| ukončiť | Cmd+Q (menu) | Ctrl+Shift+Q (`getCurrentWindow().close()`) |
| nový riadok | Shift+Enter | Shift+Enter |

Ctrl+C a Ctrl+V bez Shiftu idú na Linuxe nezmenené do claude (prerušenie / jeho
vlastné vloženie obrázka).
Claude Code (2.1.302) beží na celú obrazovku so zachytávaním myši: výber kreslí sám a po
pustení myši ho pošle sekvenciou OSC 52 (`c;<base64>`). Terminál ju obsluhuje
(`registerOscHandler(52)`, obe platformy) a text zapíše cez `clipboard_write_text`;
dotaz `?` ignoruje. Bez toho xterm.js OSC 52 zahodí a schránka ostane prázdna.
Kopírovanie na Linuxe ide cez príkaz `clipboard_write_text` (arboard, jedna inštancia
na celý beh, inak by text na X11 zmizol), lebo WebKitGTK `navigator.clipboard.writeText`
nepustí. Cmd+C a menu kopírujú výber terminálu (Shift + ťahanie myšou). Pravé tlačidlo v termináli otvorí na Linuxe vlastné menu Kopírovať / Vložiť
(natívne menu o výbere v xterme nevie).

Cmd na Linuxe = kláves Super (klávesnica od Apple, cez NoMachine príde ako `Super_L`).
WebKitGTK ho do JS nehlási, preto Super+C / Super+V prepíše na Ctrl+Shift+C / Ctrl+Shift+V
už hlavné okno GTK pred WebKitom (`src-tauri/src/cmdkeys.rs`); Super + iný znak zahodí,
takže Cmd + písmeno do claude nikdy nepíše.

**Balíček a doručenie** — GitHub Actions (`ubuntu-22.04`) zbuildí `.deb` + AppImage
pri pushi do `main` (len pri zmenách kódu) alebo ručne a nahrá ich do priebežného
releasu `linux-latest` pod menami bez verzie (`WanderHUB.CC_amd64.deb`,
`WanderHUB.CC_amd64.AppImage`). Verzia buildu je `0.1.<github.run_number>` (zapíše ju CI
do `tauri.conf.json`), aby `apt` každý nový build bral ako vyšší. `.deb` závisí od `xclip` a `wl-clipboard`, plus písma
`fonts-noto-color-emoji` (emoji) a `fonts-symbola` (`⎿` a ďalšie symboly Claude Code),
ktoré čistá Ubuntu inštalácia nemá — bez nich sú v termináli štvorčeky.
