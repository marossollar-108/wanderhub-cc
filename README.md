# WanderHUB CC

Malá desktopová appka pre **macOS a Linux (Ubuntu/GNOME)** **len na Claude Code**: taby so sessionami, témy
terminálu, šablóny promptov a nastavenia účtu. Nič iné (žiadny bežný terminál,
konzultácie ani prehliadač ako vo WanderHUB).

**Jedna appka = jedno predplatné.** Z hlavnej appky si jedným kliknutím vytvoríš
ďalšie (`CC Firma.app`, `CC Teatro.app`, …). Každá má vlastné prihlásenie, farbu
v Docku, taby aj PIN a bežia naraz vedľa seba.

- Tauri v2 (Rust) + React 18 + xterm.js 5.5 s WebGL vykresľovaním
- `.app` má ~7 MB
- Technický kontrakt (príkazy, dáta, správanie): [`docs/spec.md`](docs/spec.md)

---

## Inštalácia na Mac

### Hotová appka z GitHubu (odporúčané)

Appku pre Mac (Apple Silicon aj Intel) builduje **GitHub Actions** pri každom pushi kódu do
`main` (workflow `.github/workflows/macos.yml`) a nahrá ju do priebežného releasu
**`macos-latest`**. Netreba Xcode, Node ani Rust, stačí Claude Code CLI a `gh` prihlásené
GitHub účtom, ktorý má prístup k tomuto repu.

```bash
brew install gh          # alebo inštalátor z https://cli.github.com
gh auth login            # len raz
rm -rf "/Applications/WanderHUB CC.app"     # len ak tam už je stará appka
gh release download macos-latest -R marossollar-108/wanderhub-cc -p '*.zip' --clobber -D ~/Downloads
ditto -x -k ~/Downloads/WanderHUB.CC_universal.app.zip /Applications
xattr -cr "/Applications/WanderHUB CC.app"
open "/Applications/WanderHUB CC.app"
```

Ďalšie verzie si appka nájde sama: pri štarte a každých 10 minút pozrie release a ak je
novší, ukáže lištu **Aktualizovať**. Po kliknutí počká, kým Claude v žiadnom tabe
nepracuje, potom vymení appku v `/Applications`, nakopíruje
nový program aj do klonov a reštartuje sa (heslo netreba). macOS sa potom môže raz opýtať
na prístup ku Keychainu: daj **Vždy povoliť**.

### Build zo zdrojového kódu

#### 1. Požiadavky (raz na počítač)

| čo | ako overiť | ako nainštalovať |
|---|---|---|
| Xcode Command Line Tools | `xcode-select -p` | `xcode-select --install` |
| Node.js 20+ | `node -v` | https://nodejs.org alebo `brew install node` |
| Rust | `cargo -V` | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh -s -- -y` a potom otvor nový terminál |
| Claude Code CLI | `claude --version` | https://code.claude.com/docs/en/setup |

`claude` musí byť dostupný v **login shelli** (`zsh -l`). Appka ho spúšťa práve tak.

#### 2. Stiahnutie a build

```bash
cd ~/Documents/GitHub
git clone git@github.com:marossollar-108/wanderhub-cc.git
cd wanderhub-cc
npm install
npm run release
```

`npm run release` zbuildí appku a nainštaluje ju ako **`/Applications/WanderHUB CC.app`**.
Prvý build trvá pár minút (kompiluje sa Rust), ďalšie sú rýchle.

### Prvé spustenie

1. Otvor **WanderHUB CC** z Applications alebo cez Spotlight.
2. Cmd+T (alebo „+“) → vyber priečinok projektu → spustí sa Claude Code.
3. Claude sa pri novom priečinku opýta, či mu dôveruješ. To potvrdzuješ ty.
4. Hlavná appka používa **tvoj bežný účet z `~/.claude`**, takže nie je čo nastavovať.

---

## Inštalácia na Linux (Ubuntu / GNOME)

Linux balíčky (`.deb` a AppImage) builduje **GitHub Actions** pri každom pushi kódu do
`main` (workflow `.github/workflows/linux.yml`) a nahrá ich do priebežného releasu
**`linux-latest`**. Na Ubuntu netreba Rust ani Node.

### 1. Claude Code CLI

```bash
curl -fsSL https://claude.ai/install.sh | bash      # alebo podľa https://code.claude.com/docs/en/setup
claude --version
```

### 2. Stiahnutie a inštalácia

Repo je súkromné, takže na stiahnutie treba `gh` prihlásené tvojím GitHub účtom:

```bash
sudo apt install gh && gh auth login                # len raz
gh release download linux-latest -R marossollar-108/wanderhub-cc -p '*.deb' --clobber
sudo apt install ./WanderHUB.CC_amd64.deb
```

Ďalšie verzie si appka nájde sama: pri štarte a každých 10 minút pozrie release a ak je
novší, ukáže lištu **Aktualizovať**. Po kliknutí počká, kým Claude v žiadnom tabe
nepracuje, potom sa nainštaluje (heslo do okna) a appka sa reštartuje. Ručne je
to ten istý príkaz (bez `gh auth login`), spustený v tom istom priečinku, a appku potom
zavri a znova otvor. Každý build má vyššiu verziu (`0.1.<číslo behu>`),
takže `apt` ho vždy nainštaluje. Ktorá je nainštalovaná: `dpkg -l wander-hub-cc`.

`apt` doinštaluje aj `xclip` a `wl-clipboard` (Claude Code cez ne číta obrázky zo
schránky) a písma `fonts-noto-color-emoji` a `fonts-symbola` (bez nich sú namiesto
emoji a znakov `⎿` štvorčeky). Appku nájdeš v ponuke aplikácií ako **WanderHUB CC**.

Bez inštalácie (AppImage):
```bash
gh release download linux-latest -R marossollar-108/wanderhub-cc -p '*.AppImage' --clobber
chmod +x WanderHUB.CC_amd64.AppImage && ./WanderHUB.CC_amd64.AppImage
```
AppImage drž na trvalom mieste (napr. `~/Apps/`). Klony naň ukazujú. Meno súboru je
bez verzie, takže nová verzia stiahnutá na to isté miesto ho len nahradí.

Release môžeš stiahnuť aj ručne: GitHub → repo → **Releases → linux-latest**.

### 3. Rozdiely oproti Macu

- **Klon** pre ďalšie predplatné nie je kópia appky, ale **spúšťač „CC <meno>“** v ponuke
  aplikácií (`~/.local/share/applications/wanderhub-cc-<id>.desktop`) s vlastnou
  ikonou. Postup v Nastaveniach je rovnaký ako nižšie.
- **API kľúč** ide do **GNOME Keyring** (namiesto Keychainu).
- **Skratky** sú s Ctrl+Shift (tabuľka v časti Ovládanie). Ctrl+C ostáva prerušením
  v claude.
- claude sa spúšťa cez tvoj `$SHELL` (bash/zsh); pri fish a pod. cez `/bin/bash`.

---

## Ďalšie predplatné = klon appky

1. V hlavnej appke: **Nastavenia → Účet a predplatné 🔒**.
2. Pri prvom otvorení si nastav **PIN** (4–8 číslic). Sekcia sa ním odomyká.
3. Dole v **„Vytvoriť klon appky“** nechaj typ **Claude** a zadaj meno (napr. `Firma`;
   predponu „CC“ nepíš, appka ju pridá sama) a farbu.
4. Vznikne **`/Applications/CC Firma.app`** s farebnou bodkou na ikone. Klikni „Otvoriť“.
5. V novej appke: Nastavenia → Účet → **nastav jej vlastný PIN**. Každá appka má svoj.
6. Režim je už vopred **„Vlastné predplatné“**. Klikni **„Prihlásiť sa“**: otvorí sa tab
   „Prihlásenie“ a prehliadač.
7. ⚠️ **Prehliadač musí byť prihlásený tým druhým účtom.** Ak si na claude.ai prihlásená
   hlavným účtom, pred potvrdením sa odhlás, alebo skopíruj odkaz z tabu „Prihlásenie“
   do anonymného okna.
8. Over cez **„Skontrolovať prihlásenie“**, že ukazuje správny e-mail.

### Režimy účtu

| režim | čo použije | kedy |
|---|---|---|
| **Hlavný účet** | `~/.claude` a existujúce prihlásenie | hlavná appka |
| **Vlastné predplatné** | samostatný priečinok Claude Code len pre túto appku; prihlásenie je oddelené | klony |
| **API kľúč** | Anthropic API kľúč z Keychainu, platí sa podľa spotreby | voliteľne |
| **DeepSeek** | Claude Code na modeli DeepSeek, kľúč z Keychainu, platí sa podľa spotreby | DeepSeek klon |
| **Grok** | Claude Code na modeli Grok od xAI, kľúč z Keychainu, platí sa podľa spotreby | Grok klon |

- Zmena režimu platí pre **nové** taby. Otvorené taby bežia ďalej po starom.
- API kľúč sa ukladá do **Keychainu macOS**, nikdy do súborov appky. Pri prvom tabe
  sa claude raz opýta, či ho smie použiť.

### Čo majú appky spoločné a čo nie

Klony v režime „Vlastné predplatné“ zdieľajú z `~/.claude` (cez symlinky) tvoje
`CLAUDE.md`, `rules`, `skills`, `agents`, `commands`, `hooks`, `settings.json`,
`plugins`, `themes` a `projects` (história konverzácií a pamäť). Oddelené ostáva
**prihlásenie** (`.claude.json` a Keychain). Vypína sa to v Nastavenia → Všeobecné →
„Zdieľať moje pravidlá…“.

### DeepSeek klon

Claude Code vie bežať aj na modeli DeepSeek. Funguje to len cez **API kľúč** a účtuje sa
podľa spotreby u DeepSeeku, predplatné Claude sa nepoužíva.

1. Kľúč si vytvor na [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys).
2. V hlavnej appke: **Nastavenia → Účet a predplatné 🔒 → Vytvoriť klon appky**, typ **DeepSeek**.
   Meno a farba sa predvyplnia, kľúč vlož do poľa a vytvor appku. Keď kľúč ešte nemáš,
   nechaj pole prázdne a doplníš ho v klone (Nastavenia → Účet, tam treba nastaviť PIN).
3. Otvor **CC DeepSeek**. Na Macu sa systém pri prvom použití kľúča opýta na prístup ku
   Keychainu, daj „Vždy povoliť“ (otázka sa môže vrátiť po aktualizácii).
4. Prvý tab prejde úvodnými obrazovkami Claude Code (štýl, bezpečnostné upozornenie,
   dôvera priečinku, prípadne súhlas s režimom bez povolení). Prihlásenie netreba.

- **Model** prepneš v klone: Nastavenia → Účet → Model DeepSeek. Default je **Flash** (lacnejší,
  odporúča ho návod DeepSeeku), **V4 Pro** je silnejší a drahší a nespracuje obrázky.
  Subagenti idú vždy na Flash.
- Režim **DeepSeek** sa dá zapnúť aj v existujúcej appke, je to štvrtá karta v „Režim účtu“.
  Bez uloženého kľúča sa v ňom žiadny tab nespustí, takže omylový klik nič neodošle.
- Klon zdieľa pravidlá, skilly a agentov z `~/.claude`, **nie však `projects`**: pamäť
  projektov a prepisy konverzácií na DeepSeek neodchádzajú. Sessiony ostávajú v
  `claude-deepseek/` a spúšťače v tomto režime vždy začínajú novú konverzáciu.
- `settings.json` dostane klon ako kópiu bez `env`, `apiKeyHelper` a `model`, obnoví sa pri
  každom novom tabe. Zmena cez `/model` preto platí len do konca session a do `~/.claude`
  sa nezapíše; trvalý výber modelu je v Nastaveniach.
- ⚠️ **Všetko, čo session prečíta alebo spustí, odchádza na servery DeepSeeku v Číne**
  (kód, `.env`, výstupy príkazov, aj tvoje `CLAUDE.md` a pravidlá, ktoré sú súčasťou každej
  session) a ich
  [zásady](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html) nevylučujú
  tréning na týchto dátach. Nepúšťaj ho na repá s osobnými údajmi ani s tajomstvami.
  Pravidlá vypneš v klone cez Nastavenia → Všeobecné → „Zdieľať moje pravidlá…“ ešte pred
  prvým tabom, neskôr už vzniknuté odkazy ostávajú.

### Grok klon

Claude Code vie bežať aj na modeli Grok od xAI. Funguje to len cez **xAI API kľúč**
s kreditom z [console.x.ai](https://console.x.ai); **SuperGrok/X Premium predplatné sa
v Claude Code použiť nedá**. xAI na to ponúka Anthropic-kompatibilný endpoint
`https://api.x.ai`, ktorý však označil ako **deprecated** — môže prestať fungovať.

1. V hlavnej appke: **Nastavenia → Účet a predplatné 🔒 → Vytvoriť klon appky**, typ **Grok**.
   Meno a farba sa predvyplnia, kľúč vlož do poľa a vytvor appku.
2. Otvor **CC Grok**; prvý tab prejde úvodnými obrazovkami Claude Code. Prihlásenie netreba.
3. **Model** prepneš v klone: Nastavenia → Účet → Model Grok. Default je **`grok-4.7`**
   (500k kontext), na výber aj **`grok-4.3`** (1M) a **`grok-build-0.1`** (256k). Všetky
   sloty (vrátane subagentov) idú na zvolený model; okno kontextu a autocompact sa nastavia
   podľa modelu.

- Režim **Grok** je piata karta v „Režim účtu“ aj v existujúcej appke. Bez uloženého kľúča
  sa v ňom žiadny tab nespustí.
- Rovnako ako DeepSeek nedostane `projects` — pamäť projektov a prepisy konverzácií na xAI
  neodchádzajú. Sessiony ostávajú v `claude-grok/` a spúšťače začínajú novú konverzáciu.
- `settings.json` dostane klon ako kópiu bez `env`, `apiKeyHelper` a `model`.
- Claude Code posiela xAI aj rolu `system` v `messages`, ktorú xAI odmieta. Appka preto
  pri Grok relácii spustí malý lokálny proxy (`grok-proxy.cjs` v `claude-grok/`), ktorý
  ju presunie do `system`; potrebuje `node` a `curl` (na Macu bývajú). Bez nich Grok
  funguje len na obyčajný chat, nie na skilly.
- ⚠️ Všetko, čo session prečíta alebo spustí, odchádza na servery xAI. Nepúšťaj ho na repá
  s osobnými údajmi ani s tajomstvami.

---

## Spúšťače projektov (KOMPAS, chobotniciari, LAMAON, universal…)

Tab môže namiesto holého Claude Code spustiť **tvoj spúšťací skript** z repa
[`claudecode-setup`](https://github.com/marossollar-108/claudecode-setup) (`terminal/`).
Skript si spraví všetko sám ako v obyčajnom termináli: `git pull`, farebnú paletu,
prompt s deploy politikou, `--effort max`, autocompact, napojenie na poslednú
konverzáciu (`~/.cc-continue.sh`) aj menu výberu projektu.

- **Nový tab → „Spúšťač“** → vyber kartu (KOMPAS, chobotniciari, LAMAON, universal, basic),
  voliteľne dopíš **argumenty** (napr. `teatro-cinema` alebo `ocean lamatax` pre
  universal, `nova` pre novú konverzáciu v KOMPASe).
- Tab so spúšťačom má pri mene **▸**. Pravý klik → „Upraviť argumenty…“.
- Skripty sú **spoločné pre macOS aj Linux** (cesty cez `$HOME`, PATH podľa systému).
  Zmenu v skripte stačí spraviť raz v `claudecode-setup` a `git pull` na druhom stroji.
- Beží pod účtom danej appky. V klone s vlastným predplatným teda skript používa jeho prihlásenie.
- Priečinok so skriptmi: **Nastavenia → Všeobecné → „Priečinok so spúšťačmi“**
  (predvolene `~/Documents/GitHub/claudecode-setup/terminal`; „Skontrolovať“ ukáže, čo našiel).

**Na Linuxe** si najprv naklonuj repo so skriptmi:
```bash
git clone git@github.com:marossollar-108/claudecode-setup.git ~/Documents/GitHub/claudecode-setup
```

**Nový spúšťač** = ľubovoľný `.sh` v tom priečinku, ktorý má medzi prvými 40 riadkami:
```bash
# cc-launcher: name=MôjProjekt; color=#7AA2F7; description=krátky popis
```
Bez tohto riadku sa skript v appke neukáže, takže pomocné skripty zostanú skryté.

---

## Pokračovanie po zatvorení alebo páde

- Taby, skupiny, témy, šablóny a nastavenia sa ukladajú priebežne (do pol sekundy).
- Konverzáciu si Claude Code zapisuje sám po každej správe.
- Po otvorení appky sa taby obnovia. Kliknutím na tab sa spustí `claude --resume <id>`
  a konverzácia pokračuje aj s históriou.
- Stratí sa len rozpísaný neodoslaný text a práve bežiaca odpoveď.
- Vypína sa to v Nastavenia → Všeobecné → „Po reštarte obnoviť konverzácie“.
- Záchrana mimo appky: v priečinku projektu `claude --resume` (pozor, beží pod
  hlavným účtom).

---

## Ovládanie

| čo robí | macOS | Linux |
|---|---|---|
| nový tab | Cmd+T | Ctrl+Shift+T |
| zavrieť tab (opýta sa, ak beží) | Cmd+W | Ctrl+Shift+W |
| prepnúť tab | Cmd+1 … 9 | Alt+1 … 9 |
| väčšie / menšie / pôvodné písmo | Cmd+= / Cmd+- / Cmd+0 | Ctrl+= / Ctrl+- / Ctrl+0 |
| kopírovať výber | Cmd+C | Cmd+C alebo Ctrl+Shift+C |
| vložiť (obrázok zo schránky ide rovno do Claude) | Cmd+V | Cmd+V alebo Ctrl+Shift+V |
| nový riadok v správe | Shift+Enter | Shift+Enter |
| ukončiť (opýta sa, ak bežia sessiony) | Cmd+Q | Ctrl+Shift+Q |
| vložiť cestu k súboru | pretiahnuť súbor do okna | pretiahnuť súbor do okna |

- **Témy terminálu:** Nastavenia → Vzhľad. 7 vstavaných; „Duplikovať“ → vlastná téma
  s editorom všetkých farieb, písma, výšky riadku a kurzora. Export/import ako JSON.
- **Šablóny promptov:** Nastavenia → Šablóny. „Vložiť“ dá text do políčka,
  „Odoslať“ ho rovno pošle. Zobrazujú sa ako čipy pod terminálom.
- **Taby:** dvojklik = premenovať, pravý klik = farba / skupina / zavrieť,
  ťahaním sa mení poradie.

---

## Remote z mobilu (telefón)

Z telefónu vidíš **presne tie taby, ktoré sú na Macu**, a ktorýkoľvek otvoríš ako plnohodnotný
terminál — píšeš, potvrdzuješ povolenia, spúšťaš zastavené session (pokračujú v konverzácii
cez `--resume`) a zakladáš nové (Claude alebo čistý terminál).

- Ide to **len cez tvoj Tailscale** — appka má vlastný server na `127.0.0.1`, zvonku ho
  sprístupní `tailscale serve` s HTTPS certifikátom. Žiadny cloud, žiadny wrapper.
  V Tailscale admin konzole raz treba zapnúť **HTTPS Certificates** aj **Serve**
  (Nastavenia → Remote ukážu, ak niečo chýba, a dajú priamy odkaz).
- **Spárovanie je jednorazové a bez QR:** telefón otvorí URL, na Macu vyskočí dialóg
  s 6-miestnym kódom, povolíš (a PINom, ak ho máš). Ďalšie otvorenia sú okamžité.
- Server beží od spustenia appky, appka sa spúšťa po prihlásení a na napájaní nenechá Mac
  zaspať — takže to funguje aj vtedy, keď si Remote pred odchodom nestihneš zapnúť.

**Ako začať:** Nastavenia → **Remote (mobil)**. Tam je URL, stav Tailscale, povolené loginy
a zoznam schválených telefónov. Podrobný návod (admin konzola Tailscale, Android nastavenia,
inštalácia PWA) je priamo v tej sekcii a v [`docs/spec.md`](docs/spec.md) → „Remote z mobilu“.

---

## Aktualizácia

Appky z GitHub releasu (Linux `.deb`, Mac z `macos-latest`) sa aktualizujú samy cez lištu
**Aktualizovať**, vrátane klonov na Macu. Ručne, pri builde zo zdrojového kódu:

```bash
cd ~/Documents/GitHub/wanderhub-cc
git pull
npm install
npm run release        # prepíše /Applications/WanderHUB CC.app
```

**Klony sa samy neaktualizujú.** Sú to kópie appky z chvíle, keď vznikli.
**Nevytváraj ich nanovo**: nový klon dostane nové ID a prišiel by o prihlásenie, PIN aj taby.
Namiesto toho do nich skopíruj nový spustiteľný súbor (profil, meno aj ikona ostanú):

```bash
for app in /Applications/CC\ *.app; do
  cp "/Applications/WanderHUB CC.app/Contents/MacOS/wanderhub-cc" "$app/Contents/MacOS/wanderhub-cc"
  xattr -cr "$app" && codesign --force --deep --sign - "$app"
done
```

Hlavnú appku aj klony pred tým zatvor (`npm run release` maže a prepisuje
`/Applications/WanderHUB CC.app`). Po aktualizácii sa macOS môže raz opýtať na prístup ku
Keychainu („wanderhub-cc“): daj **Vždy povoliť**. Appka je podpísaná len lokálne
(ad-hoc), takže každý nový build vyzerá pre Keychain ako iná appka.

**Linux:** appka ponúkne aktualizáciu sama, ručne sú to tie isté príkazy ako pri inštalácii.
Klony sú len spúšťače nainštalovanej appky, takže sa aktualizujú s ňou.

---

## Kde sú dáta

```
~/Library/Application Support/com.wanderhub.cc/profiles/<id-profilu>/
  state.json      taby, skupiny, témy, šablóny, nastavenia
  .secure.json    hash PINu a režim účtu (práva 0600)
  claude/         samostatný priečinok Claude Code (režim Vlastné predplatné / API)
  claude-deepseek/  samostatný priečinok Claude Code (režim DeepSeek)
  claude-grok/    samostatný priečinok Claude Code (režim Grok)
  paste/          obrázky zo schránky (záložná cesta)
```

- Hlavná appka má profil `main`. ID klonu je v `CC <meno>.app/Contents/Resources/profile.json`.
- API kľúč: Keychain, položka `wanderhub-cc` / `<id-profilu>-api-key`, DeepSeek
  `<id-profilu>-deepseek-key`, Grok `<id-profilu>-grok-key`.
- **Linux:** to isté v `~/.local/share/com.wanderhub.cc/profiles/<id-profilu>/` (tam je aj
  `profile.json` a `icon.png` klonu). Spúšťače klonov sú v
  `~/.local/share/applications/wanderhub-cc-*.desktop`, API kľúč v GNOME Keyring.

### Odinštalovanie

1. Zmaž appky z `/Applications` (`WanderHUB CC.app`, `CC *.app`).
2. Voliteľne zmaž aj dáta: `~/Library/Application Support/com.wanderhub.cc/`.
   Tým sa zmažú aj prihlásenia klonov. `~/.claude` hlavného účtu ostane nedotknuté.

---

## Riešenie problémov

| problém | čo s tým |
|---|---|
| Tab hneď skončí „Session skončila“ | `zsh -l -c 'claude --version'` v termináli: ak nefunguje, `claude` nie je v PATH login shellu |
| Cmd+V nevloží obrázok | nahlás to. Záložné riešenie (uloženie do súboru a vloženie cesty) je pripravené v `src/components/claude/pasteImage.js` |
| Klon sa prihlásil zlým účtom | v klone „Odhlásiť“, v prehliadači sa prepni na správny účet a „Prihlásiť sa“ znova |
| Zabudnutý PIN | zmaž `.secure.json` daného profilu. PIN sa nastaví nanovo; režim treba zvoliť znova, prihlásenie ostane |
| „Klonovať sa dá len z nainštalovanej appky“ | klonuj z `/Applications/WanderHUB CC.app`, nie z `npm run tauri dev` |

---

## Vývoj

```bash
npm run tauri dev                               # vývoj s oknom (profil main)
npx vite build                                  # kontrola frontendu
cd src-tauri && cargo test                      # unit testy backendu
cd src-tauri && cargo run --example smoke       # spustí claude --version cez PTY
```

```
src/
  api.js, store.js            Tauri príkazy a stav appky
  terminal/                   témy a továreň na xterm
  components/claude/          taby, terminál, šablóny, drag & drop
  components/settings/        vzhľad, šablóny, všeobecné, účet (PIN)
src-tauri/src/
  pty.rs, shell.rs            spúšťanie claude v PTY
  account.rs, secure.rs       režimy účtu, symlinky, PIN, Keychain
  profile.rs, clone.rs        profil appky a klonovanie .app
```

Konvencie: komentáre a UI po slovensky, identifikátory anglicky, žiadne CDN.
Viac v [`CLAUDE.md`](CLAUDE.md).

**Platformy:** macOS a Linux (Ubuntu/GNOME). Kód je oddelený cez
`#[cfg(target_os = "macos")]` / `#[cfg(target_os = "linux")]` a `src/platform.js`,
viď sekciu „Platformy“ v spec. Linux build: `npm run build:linux` (na Ubuntu s
balíčkami zo `.github/workflows/linux.yml`) alebo GitHub Actions.

---

## Používanie účtov

Appka spúšťa oficiálne Claude Code CLI a každý účet sa prihlasuje sám za seba.
Je určená na osobné použitie s vlastnými účtami. Podľa podmienok Anthropic sa
prístup k účtu nesmie zdieľať s inými ľuďmi a ďalší účet nesmie slúžiť ako náhrada
zablokovaného účtu.
