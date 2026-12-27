# WanderHUB CC

A small desktop app for **macOS and Linux (Ubuntu/GNOME)** **for Claude Code only**: session tabs,
terminal themes, prompt templates and account settings. Nothing else (no regular terminal,
consultations or browser like WanderHUB).

**One app = one subscription.** From the main app you can create more with one click
(`CC Firma.app`, `CC Teatro.app`, …). Each has its own login, Dock colour, tabs and PIN,
and they run side by side.

- Tauri v2 (Rust) + React 18 + xterm.js 5.5 with WebGL rendering
- The `.app` is ~7 MB
- Technical contract (commands, data, behaviour): [`docs/spec.md`](docs/spec.md)

---

## Installing on Mac

### Prebuilt app from GitHub (recommended)

The Mac app (Apple Silicon and Intel) is built by **GitHub Actions** on every push to
`main` (workflow `.github/workflows/macos.yml`) and uploaded to the rolling release
**`macos-latest`**. No Xcode, Node or Rust needed — only the Claude Code CLI and `gh`
logged in with your GitHub account.

```bash
brew install gh          # or the installer from https://cli.github.com
gh auth login            # once
rm -rf "/Applications/WanderHUB CC.app"     # only if an old app is already there
gh release download macos-latest -R marossollar-108/wanderhub-cc -p '*.zip' --clobber -D ~/Downloads
ditto -x -k ~/Downloads/WanderHUB.CC_universal.app.zip /Applications
xattr -cr "/Applications/WanderHUB CC.app"
open "/Applications/WanderHUB CC.app"
```

Subsequent versions find themselves: on startup and every 10 minutes the app checks the
release and, if there is a newer one, shows an **Update** bar. After you click it, it waits
until Claude is not working in any tab, then replaces the app in `/Applications`, copies the
new binary into the clones too, and restarts (no password needed). macOS may then ask once
for Keychain access: choose **Always Allow**.

### Building from source

#### 1. Requirements (once per computer)

| what | how to check | how to install |
|---|---|---|
| Xcode Command Line Tools | `xcode-select -p` | `xcode-select --install` |
| Node.js 20+ | `node -v` | https://nodejs.org or `brew install node` |
| Rust | `cargo -V` | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh -s -- -y` and then open a new terminal |
| Claude Code CLI | `claude --version` | https://code.claude.com/docs/en/setup |

`claude` must be available in the **login shell** (`zsh -l`). That is how the app launches it.

#### 2. Clone and build

```bash
cd ~/Documents/GitHub
git clone git@github.com:marossollar-108/wanderhub-cc.git
cd wanderhub-cc
npm install
npm run release
```

`npm run release` builds the app and installs it as **`/Applications/WanderHUB CC.app`**.
The first build takes a few minutes (Rust compiles), later ones are fast.

### First launch

1. Open **WanderHUB CC** from Applications or via Spotlight.
2. Cmd+T (or “+”) → choose a project folder → Claude Code starts.
3. For a new folder, Claude asks whether you trust it. You confirm that.
4. The main app uses **your regular account from `~/.claude`**, so there is nothing to set up.

---

## Installing on Linux (Ubuntu / GNOME)

Linux packages (`.deb` and AppImage) are built by **GitHub Actions** on every push to
`main` (workflow `.github/workflows/linux.yml`) and uploaded to the rolling release
**`linux-latest`**. No Rust or Node needed on Ubuntu.

### 1. Claude Code CLI

```bash
curl -fsSL https://claude.ai/install.sh | bash      # or per https://code.claude.com/docs/en/setup
claude --version
```

### 2. Download and install

The repo is public, so you can also download the release from GitHub → **Releases → linux-latest**; with `gh` logged in to your GitHub account:

```bash
sudo apt install gh && gh auth login                # once
gh release download linux-latest -R marossollar-108/wanderhub-cc -p '*.deb' --clobber
sudo apt install ./WanderHUB.CC_amd64.deb
```

Subsequent versions find themselves: on startup and every 10 minutes the app checks the
release and, if there is a newer one, shows an **Update** bar. After you click it, it waits
until Claude is not working in any tab, then installs itself (password prompt) and restarts.
Manually it is the same command (without `gh auth login`), run in the same folder, and then
close and reopen the app. Every build has a higher version (`0.1.<run number>`),
so `apt` always installs it. Which one is installed: `dpkg -l wander-hub-cc`.

`apt` also installs `xclip` and `wl-clipboard` (Claude Code reads clipboard images through
them) and the fonts `fonts-noto-color-emoji` and `fonts-symbola` (without them, emoji and
the `⎿` character show as boxes). The app appears in the applications menu as **WanderHUB CC**.

Without installation (AppImage):
```bash
gh release download linux-latest -R marossollar-108/wanderhub-cc -p '*.AppImage' --clobber
chmod +x WanderHUB.CC_amd64.AppImage && ./WanderHUB.CC_amd64.AppImage
```
Keep the AppImage in a permanent place (e.g. `~/Apps/`). Clones point to it. The filename has
no version, so a new version downloaded to the same place simply replaces it.

You can also download the release manually: GitHub → repo → **Releases → linux-latest**.

### 3. Differences from the Mac

- A **clone** for another subscription is not a copy of the app but a **launcher “CC <name>”**
  in the applications menu (`~/.local/share/applications/wanderhub-cc-<id>.desktop`) with its
  own icon. The procedure in Settings is the same as below.
- The **API key** goes into the **GNOME Keyring** (instead of the Keychain).
- **Shortcuts** use Ctrl+Shift (table in the Controls section). Ctrl+C remains interrupt
  in claude.
- claude is launched through your `$SHELL` (bash/zsh); with fish etc. through `/bin/bash`.

---

## Another subscription = a clone of the app

1. In the main app: **Settings → Account and subscription 🔒**.
2. The first time, set a **PIN** (4–8 digits). The section unlocks with it.
3. At the bottom under **“Create app clone”**, keep type **Claude**, enter a name (e.g. `Firma`;
   don't write the “CC” prefix, the app adds it) and a colour.
4. **`/Applications/CC Firma.app`** is created with a coloured dot on the icon. Click “Open”.
5. In the new app: Settings → Account → **set its own PIN**. Each app has its own.
6. The mode is already **“Own subscription”**. Click **“Sign in”**: a “Sign in” tab and the
   browser open.
7. ⚠️ **The browser must be signed in with that other account.** If you are signed in to
   claude.ai with the main account, sign out before confirming, or copy the link from the
   “Sign in” tab into an anonymous window.
8. Use **“Check sign-in”** to verify it shows the correct e-mail.

### Account modes

| mode | what it uses | when |
|---|---|---|
| **Main account** | `~/.claude` and the existing login | main app |
| **Own subscription** | a separate Claude Code folder just for this app; the login is separate | clones |
| **API key** | Anthropic API key from the Keychain, pay per usage | optional |
| **DeepSeek** | Claude Code on a DeepSeek model, key from the Keychain, pay per usage | DeepSeek clone |
| **Grok** | Claude Code on xAI's Grok model, key from the Keychain, pay per usage | Grok clone |
| **OpenUncensored** | Claude Code on an OpenUncensored model, key from the Keychain, pay per usage | OpenUncensored clone |

- Mode changes apply to **new** tabs. Open tabs keep running as before.
- The API key is stored in the **macOS Keychain**, never in the app's files. On the first tab,
  claude asks once whether it may use it.

### What apps share and what they don't

Clones in “Own subscription” mode share from `~/.claude` (via symlinks) your
`CLAUDE.md`, `rules`, `skills`, `agents`, `commands`, `hooks`, `settings.json`,
`plugins`, `themes` and `projects` (conversation history and memory). What stays separate is
the **login** (`.claude.json` and the Keychain). You can turn this off in Settings → General →
“Share my rules…”.

### DeepSeek clone

Claude Code can also run on a DeepSeek model. It works only through an **API key** and is
billed per usage at DeepSeek; your Claude subscription is not used.

1. Create a key at [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys).
2. In the main app: **Settings → Account and subscription 🔒 → Create app clone**, type **DeepSeek**.
   Name and colour are prefilled; paste the key into the field and create the app. If you don't
   have the key yet, leave the field empty and add it in the clone (Settings → Account, a PIN is
   needed there).
3. Open **CC DeepSeek**. On the Mac the system asks for Keychain access the first time the key
   is used; choose “Always Allow” (the question may come back after an update).
4. The first tab goes through Claude Code's intro screens (style, security warning, folder
   trust, and possibly consent to the no-permissions mode). No sign-in needed.

- You switch the **model** in the clone: Settings → Account → Model DeepSeek. The default is
  **Flash** (cheaper, recommended by DeepSeek's guide); **V4 Pro** is stronger and more
  expensive and does not process images. Subagents always go to Flash.
- **DeepSeek** mode can also be enabled in an existing app — it is the fourth card in “Account
  mode”. Without a stored key no tab starts in it, so an accidental click sends nothing.
- The clone shares rules, skills and agents from `~/.claude`, **but not `projects`**: project
  memory and conversation transcripts do not go to DeepSeek. Sessions stay in
  `claude-deepseek/` and launchers in this mode always start a new conversation.
- The clone gets `settings.json` as a copy without `env`, `apiKeyHelper` and `model`,
  refreshed on every new tab. A change via `/model` therefore lasts only until the end of the
  session and is not written to `~/.claude`; the permanent model choice is in Settings.
- ⚠️ **Everything the session reads or runs goes to DeepSeek's servers in China**
  (code, `.env`, command output, and your `CLAUDE.md` and rules, which are part of every
  session) and their
  [policy](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html) does not rule out
  training on that data. Do not use it on repos with personal data or secrets.
  You can turn rules off in the clone via Settings → General → “Share my rules…” before the
  first tab; links created later stay.

### Grok clone

Claude Code can also run on xAI's Grok model. It works only through an **xAI API key**
with credit from [console.x.ai](https://console.x.ai); **the SuperGrok/X Premium subscription
cannot be used in Claude Code**. For this, xAI offers an Anthropic-compatible endpoint
`https://api.x.ai`, but it has marked it as **deprecated** — it may stop working.

1. In the main app: **Settings → Account and subscription 🔒 → Create app clone**, type **Grok**.
   Name and colour are prefilled; paste the key into the field and create the app.
2. Open **CC Grok**; the first tab goes through Claude Code's intro screens. No sign-in needed.
3. You switch the **model** in the clone: Settings → Account → Model Grok. The default is
   **`grok-4.7`** (500k context); **`grok-4.3`** (1M) and **`grok-build-0.1`** (256k) are also
   available. All slots (including subagents) go to the chosen model; the context window and
   autocompact are set per model.

- **Grok** mode is the fifth card in “Account mode” in an existing app too. Without a stored key
  no tab starts in it.
- Like DeepSeek, it does not get `projects` — project memory and conversation transcripts do not
  go to xAI. Sessions stay in `claude-grok/` and launchers start a new conversation.
- The clone gets `settings.json` as a copy without `env`, `apiKeyHelper` and `model`.
- Claude Code also sends the `system` role in `messages` to xAI, which xAI rejects. The app
  therefore starts a small local proxy for a Grok session (`grok-proxy.cjs` in `claude-grok/`)
  that moves it into `system`; it needs `node` and `curl` (usually present on a Mac). Without
  them Grok works only for plain chat, not skills.
- ⚠️ Everything the session reads or runs goes to xAI's servers. Do not use it on repos with
  personal data or secrets.

### OpenUncensored clone

Claude Code can also run on models from [OpenUncensored](https://openuncensored.com/). It works
only through an **OpenUncensored API key** (`ou-…`) with prepaid credit from
[openuncensored.com/credits](https://openuncensored.com/credits), billed per usage at provider
rates. OpenUncensored is a router — it exposes an Anthropic-compatible API at
`https://api.openuncensored.com`, so no local proxy is needed.

1. In the main app: **Settings → Account and subscription 🔒 → Create app clone**, type
   **OpenUncensored**. Name and colour are prefilled; paste the key into the field and create
   the app.
2. Open **CC OpenUncensored**; the first tab goes through Claude Code's intro screens. No
   sign-in needed.
3. You switch the **model** in the clone: Settings → Account → Model OpenUncensored. The default
   is **`deepseek-v4.1-flash-1214-uncensored`** (1M context, $0.33 / $1.32 per 1M tokens); also
   available are its `-thinking` variant, **`glm-5.3-flash-uncensored`** (1M, $0.11 / $0.45) and
   **`kimi-k3.1-pro-uncensored`** (1M, $2.25 / $4.50). All slots (including subagents) go to the
   chosen model; the context window and autocompact are set per model.

- **OpenUncensored** mode is also a card in “Account mode” in an existing app. Without a stored
  key no tab starts in it.
- Like DeepSeek and Grok, it does not get `projects` — project memory and conversation
  transcripts do not go to OpenUncensored. Sessions stay in `claude-openuncensored/` and
  launchers start a new conversation.
- The clone gets `settings.json` as a copy without `env`, `apiKeyHelper` and `model`.
- By default the API may fall back to another model if the requested one fails
  (`routing.allow_fallbacks`).
- ⚠️ Everything the session reads or runs goes to OpenUncensored and its model providers. Do
  not use it on repos with personal data or secrets.

---

## Project launchers (KOMPAS, chobotniciari, LAMAON, universal…)

A tab can run **your launcher script** from the
[`claudecode-setup`](https://github.com/marossollar-108/claudecode-setup) repo (`terminal/`)
instead of a bare Claude Code. The script does everything itself as in a normal terminal:
`git pull`, colour palette, prompt with deploy policy, `--effort max`, autocompact, hooking up
to the last conversation (`~/.cc-continue.sh`) and a project-selection menu.

- **New tab → “Launcher”** → pick a card (KOMPAS, chobotniciari, LAMAON, universal, basic),
  optionally add **arguments** (e.g. `teatro-cinema` or `ocean lamatax` for
  universal, `nova` for a new conversation in KOMPAS).
- A launcher tab has **▸** next to its name. Right-click → “Edit arguments…”.
- The scripts are **shared between macOS and Linux** (paths via `$HOME`, PATH per system).
  A script change only needs to be made once in `claudecode-setup` and `git pull`ed on the
  other machine.
- They run under the app's account. In a clone with its own subscription the script therefore
  uses its login.
- Scripts folder: **Settings → General → “Launchers folder”**
  (default `~/Documents/GitHub/claudecode-setup/terminal`; “Check” shows what it found).

**On Linux**, first clone the repo with the scripts:
```bash
git clone git@github.com:marossollar-108/claudecode-setup.git ~/Documents/GitHub/claudecode-setup
```

**A new launcher** = any `.sh` in that folder that has among its first 40 lines:
```bash
# cc-launcher: name=MyProject; color=#7AA2F7; description=short description
```
Without this line the script does not show in the app, so helper scripts stay hidden.

---

## Continuing after closing or a crash

- Tabs, groups, themes, templates and settings are saved continuously (within half a second).
- Claude Code writes the conversation itself after every message.
- When the app opens, tabs are restored. Clicking a tab runs `claude --resume <id>`
  and the conversation continues with its history.
- Only text being typed and not yet sent, and the reply in progress, are lost.
- Turn this off in Settings → General → “Restore conversations after restart”.
- Rescue outside the app: in the project folder `claude --resume` (note: it runs under
  the main account).

---

## Controls

| action | macOS | Linux |
|---|---|---|
| new tab | Cmd+T | Ctrl+Shift+T |
| close tab (asks if running) | Cmd+W | Ctrl+Shift+W |
| switch tab | Cmd+1 … 9 | Alt+1 … 9 |
| larger / smaller / original font | Cmd+= / Cmd+- / Cmd+0 | Ctrl+= / Ctrl+- / Ctrl+0 |
| copy selection | Cmd+C | Cmd+C or Ctrl+Shift+C |
| paste (a clipboard image goes straight to Claude) | Cmd+V | Cmd+V or Ctrl+Shift+V |
| new line in message | Shift+Enter | Shift+Enter |
| quit (asks if sessions are running) | Cmd+Q | Ctrl+Shift+Q |
| insert file path | drag a file into the window | drag a file into the window |

- **Terminal themes:** Settings → Appearance. 7 built-in; “Duplicate” → a custom theme
  with an editor for all colours, fonts, line height and cursor. Export/import as JSON.
- **Prompt templates:** Settings → Templates. “Insert” puts the text into the input field,
  “Send” sends it right away. They show as chips below the terminal.
- **Tabs:** double-click = rename, right-click = colour / group / close,
  drag to reorder.

---

## Remote from a phone

From your phone you see **exactly the tabs that are on the Mac**, and you can open any of them
as a full terminal — type, confirm permissions, start stopped sessions (they continue the
conversation via `--resume`) and create new ones (Claude or a plain terminal).

- It goes **only through your Tailscale** — the app has its own server on `127.0.0.1`, exposed
  to the outside by `tailscale serve` with an HTTPS certificate. No cloud, no wrapper.
  In the Tailscale admin console you need to enable **HTTPS Certificates** and **Serve**
  once (Settings → Remote show if something is missing and give a direct link).
- **Pairing is one-time and QR-free:** the phone opens the URL, a dialog with a 6-digit code
  pops up on the Mac, you approve it (and enter the PIN, if you have one). Later openings are
  instant.
- The server runs from app launch, the app starts at login and keeps the Mac from sleeping
  while on power — so it works even if you didn't get to enable Remote before leaving.

**Getting started:** Settings → **Remote (phone)**. There you'll find the URL, Tailscale status,
allowed logins and the list of approved phones. A detailed guide (Tailscale admin console,
Android settings, PWA install) is in that section and in [`docs/spec.md`](docs/spec.md) → “Remote from a phone”.

---

## Updating

Apps from the GitHub release (Linux `.deb`, Mac from `macos-latest`) update themselves through
the **Update** bar, including clones on the Mac. Manually, when building from source:

```bash
cd ~/Documents/GitHub/wanderhub-cc
git pull
npm install
npm run release        # replaces /Applications/WanderHUB CC.app
```

**Clones do not update themselves.** They are copies of the app from the moment they were created.
**Do not create them anew**: a new clone gets a new ID and would lose its login, PIN and tabs.
Instead, copy the new executable into them (profile, name and icon stay):

```bash
for app in /Applications/CC\ *.app; do
  cp "/Applications/WanderHUB CC.app/Contents/MacOS/wanderhub-cc" "$app/Contents/MacOS/wanderhub-cc"
  xattr -cr "$app" && codesign --force --deep --sign - "$app"
done
```

Close the main app and the clones beforehand (`npm run release` deletes and replaces
`/Applications/WanderHUB CC.app`). After an update macOS may ask once for Keychain access
(“wanderhub-cc”): choose **Always Allow**. The app is signed only locally (ad-hoc), so every
new build looks like a different app to the Keychain.

**Linux:** the app offers the update itself; manually it is the same commands as during
installation. Clones are only launchers of the installed app, so they update with it.

---

## Where the data is

```
~/Library/Application Support/com.wanderhub.cc/profiles/<profile-id>/
  state.json      tabs, groups, themes, templates, settings
  .secure.json    PIN hash and account mode (mode 0600)
  claude/         separate Claude Code folder (Own subscription / API mode)
  claude-deepseek/  separate Claude Code folder (DeepSeek mode)
  claude-grok/    separate Claude Code folder (Grok mode)
  claude-openuncensored/  separate Claude Code folder (OpenUncensored mode)
  paste/          clipboard images (fallback path)
```

- The main app has the `main` profile. A clone's ID is in `CC <name>.app/Contents/Resources/profile.json`.
- API key: Keychain, item `wanderhub-cc` / `<profile-id>-api-key`, DeepSeek
  `<profile-id>-deepseek-key`, Grok `<profile-id>-grok-key`, OpenUncensored
  `<profile-id>-openuncensored-key`.
- **Linux:** the same in `~/.local/share/com.wanderhub.cc/profiles/<profile-id>/` (there are
  also the clone's `profile.json` and `icon.png`). Clone launchers are in
  `~/.local/share/applications/wanderhub-cc-*.desktop`, the API key is in the GNOME Keyring.

### Uninstalling

1. Delete the apps from `/Applications` (`WanderHUB CC.app`, `CC *.app`).
2. Optionally also delete the data: `~/Library/Application Support/com.wanderhub.cc/`.
   This also deletes the clones' logins. The main account's `~/.claude` stays untouched.

---

## Troubleshooting

| problem | what to do |
|---|---|
| Tab ends immediately with “Session ended” | `zsh -l -c 'claude --version'` in a terminal: if that doesn't work, `claude` is not in the login shell's PATH |
| Cmd+V doesn't insert an image | report it. A fallback (save to a file and paste the path) is ready in `src/components/claude/pasteImage.js` |
| A clone signed in with the wrong account | in the clone click “Sign out”, switch the browser to the right account and “Sign in” again |
| Forgotten PIN | delete `.secure.json` of that profile. The PIN is set up again; the mode has to be chosen again, the login stays |
| “Cloning works only from an installed app” | clone from `/Applications/WanderHUB CC.app`, not from `npm run tauri dev` |

---

## Development

```bash
npm run tauri dev                               # development with a window (main profile)
npx vite build                                  # frontend check
cd src-tauri && cargo test                      # backend unit tests
cd src-tauri && cargo run --example smoke       # runs claude --version through PTY
```

```
src/
  api.js, store.js            Tauri commands and app state
  terminal/                   themes and the xterm factory
  components/claude/          tabs, terminal, templates, drag & drop
  components/settings/        appearance, templates, general, account (PIN)
src-tauri/src/
  pty.rs, shell.rs            launching claude in a PTY
  account.rs, secure.rs       account modes, symlinks, PIN, Keychain
  profile.rs, clone.rs        app profile and .app cloning
```

Conventions: comments and UI in Slovak, identifiers in English, no CDN.
More in [`CLAUDE.md`](CLAUDE.md).

**Platforms:** macOS and Linux (Ubuntu/GNOME). Code is separated via
`#[cfg(target_os = "macos")]` / `#[cfg(target_os = "linux")]` and `src/platform.js`,
see the “Platforms” section in the spec. Linux build: `npm run build:linux` (on Ubuntu with
the packages from `.github/workflows/linux.yml`) or GitHub Actions.

---

## Account usage

The app runs the official Claude Code CLI and each account signs in for itself.
It is intended for personal use with your own accounts. Under Anthropic's terms, access to
an account must not be shared with other people, and another account must not serve as a
replacement for a blocked account.
