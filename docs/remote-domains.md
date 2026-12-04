# Remote domény (WanderHUB CC)

Každý Mac s appkou má vlastnú verejnú doménu. Doména patrí **počítaču a profilu** —
vyberá sa v appke (Nastavenia → Remote) a ukladá sa do `state.json` daného profilu.
Server drží nginx vhost, ktorý doménu proxuje na loopback port; na ten port vedie
SSH reverzný tunel z daného Macu.

Server: `142.93.169.75` (`ssh wanderhub`), CloudPanel 6, Let's Encrypt certifikáty.

## Mapa domén

| Doména | Kto | Port na serveri | Stav |
|---|---|---|---|
| `wanderhub.sollarmed.sk` | Maroš — ambulancia | 47801 | hotové |
| `maros.wanderhub.tech` | Maroš | 47801 | hotové; v appke treba doménu pridať |
| `nika.wanderhub.tech` | Dominika | 47802 | vhost + cert hotový; čaká tajomstvo a tunel |
| `maja.wanderhub.tech` | Majka | 47803 | vhost + cert hotový; čaká tajomstvo a tunel |
| `maria.wanderhub.tech` | Majka (alias) | 47803 | to isté ako `maja` |

Lokálny port appky (zvyčajne 47801) je v Nastaveniach pri „Server na porte …“.
Porty na serveri musia byť unikátne; lokálne sa môžu opakovať.

## Ako to funguje

1. Appka na Macu beží na `127.0.0.1:<lokálny port>`.
2. Tunel z Macu: `ssh -R <port na serveri>:127.0.0.1:<lokálny port> …` — OpenSSH ho
   bez `GatewayPorts` vystaví len na `127.0.0.1` servera.
3. Nginx vhost domény proxuje na `127.0.0.1:<port na serveri>` a pridá hlavičku
   `x-whcc-proxy: <tajomstvo>`.
4. Appka prijme Host z `settings.remote.externalHosts` len s platným tajomstvom
   (inak 403). Párovanie zariadení a cookie ostávajú nezmenené.

Tajomstvo je per profil — generuje sa v appke (Nastavenia → Remote → Vygenerovať)
a vkladá sa do vhostu. Rotácia tajomstva znamená aj úpravu vhostu.

## Nový používateľ — postup

### 1. V appke na jej Macu

Nastavenia → Remote → vybrať doménu zo zoznamu (alebo pridať vlastnú) →
**Vygenerovať tajomstvo** → **Kopírovať**. Poznamenať lokálny port („Server na porte“).

### 2. Na serveri — tajomstvo do vhostu

```bash
ssh wanderhub
sed -i 's|__WHCC_TAJOMSTVO__|<TAJOMSTVO_Z_APPKY>|' /etc/nginx/sites-enabled/nika.wanderhub.tech.conf
nginx -t && systemctl reload nginx
```

`maros.wanderhub.tech` už má tajomstvo zhodné s ambulanciou, tam sa nič nemeniť.

### 3. Tunel z jej Macu

Ak ešte nemá kľúč:

```bash
ssh-keygen -t ed25519 -C "whcc-nika"
cat ~/.ssh/id_ed25519.pub    # pošli Marošovi
```

Na serveri (raz pre všetkých, potom už len riadky do `authorized_keys`):

```bash
useradd -m -s /usr/sbin/nologin whcc-tunnel
install -d -m 700 -o whcc-tunnel -g whcc-tunnel /home/whcc-tunnel/.ssh
# pre každého jeden riadok; permitlisten drží len jeho port
echo 'no-pty,no-agent-forwarding,no-X11-forwarding,no-port-forwarding,permitlisten="47802" ssh-ed25519 AAAA… nika' \
  >> /home/whcc-tunnel/.ssh/authorized_keys
chown whcc-tunnel:whcc-tunnel /home/whcc-tunnel/.ssh/authorized_keys
chmod 600 /home/whcc-tunnel/.ssh/authorized_keys
```

Tunel (test ručne, potom launchd):

```bash
ssh -N -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes \
  -i ~/.ssh/id_ed25519 -R 47802:127.0.0.1:47801 whcc-tunnel@142.93.169.75
```

Launchd agent `~/Library/LaunchAgents/com.wanderhub.remote-tunnel-<meno>.plist`
(vedľa existujúceho `com.wanderhub.remote-tunnel.plist` pre ambulanciu):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.wanderhub.remote-tunnel-nika</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/ssh</string>
    <string>-N</string>
    <string>-o</string><string>ServerAliveInterval=30</string>
    <string>-o</string><string>ExitOnForwardFailure=yes</string>
    <string>-i</string><string>/Users/nika/.ssh/id_ed25519</string>
    <string>-R</string><string>47802:127.0.0.1:47801</string>
    <string>whcc-tunnel@142.93.169.75</string>
  </array>
  <key>KeepAlive</key><true/>
  <key>RunAtLoad</key><true/>
  <key>StandardErrorPath</key><string>/tmp/whcc-tunnel-nika.log</string>
</dict>
</plist>
```

Načítať: `launchctl load ~/Library/LaunchAgents/com.wanderhub.remote-tunnel-nika.plist`
(launchd neexpanduje `~`, preto je v plisti celá cesta ku kľúču).

### 4. Overenie

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://nika.wanderhub.tech/
# 200 = vhost, cert, tunel aj tajomstvo sedia
```

Potom telefón otvorí `https://nika.wanderhub.tech/` → na Macu vyskočí dialóg
s kódom na spárovanie.

## Nová doména (keď pribudne ďalší človek)

```bash
ssh wanderhub
clpctl site:add:reverse-proxy --domainName=<doména> \
  --reverseProxyUrl='http://127.0.0.1:<port>' \
  --siteUser=whcc<meno> --siteUserPassword="$(openssl rand -hex 16)"
# do vhostu pridať proxy_set_header Host $host;, x-whcc-proxy …; a proxy_buffering off;
clpctl lets-encrypt:install:certificate --domainName=<doména>
nginx -t && systemctl reload nginx
```

Do `KNOWN_DOMAINS` v `src/components/settings/RemoteSection.jsx` pridať doménu,
aby sa dala vybrať aj v appke (a vydať novú verziu).

## Poznámky

- `GatewayPorts` na serveri nezapínať — tunely majú zostať len na loopbacku.
- Jeden profil môže mať viac domén (ambulancia + osobná); appka ich prijme všetky.
- `maria.wanderhub.tech` je alias pre Majku na tom istom porte ako `maja`
  (jeden tunel stačí, v appke treba pridať obe domény, ak sa majú používať obe).
