# Remote domény (WanderHUB CC)

Verejná doména patrí **počítaču a profilu**. Vyberá sa v appke (Nastavenia → Remote)
a ukladá sa do `state.json` daného profilu. Server drží nginx vhost, ktorý doménu
proxuje na loopback port; na ten port vedie SSH reverzný tunel z daného Macu.

Nižšie je všeobecný postup. Domény, IP aj mená používateľov si dosaď vlastné
(`remote.example.com`, `<IP_SERVERA>`).

Lokálny port appky (zvyčajne 47801) je v Nastaveniach pri „Server na porte …“.
Porty na serveri musia byť unikátne; lokálne sa môžu opakovať. Jeden profil môže
mať viac domén naraz — appka prijme všetky, ktoré sú v `externalHosts`.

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

## Nový počítač — postup

### 1. V appke

Nastavenia → Remote → do poľa „Externá URL“ napíš doménu (napr. `remote.example.com`)
→ **Pridať** → **Vygenerovať tajomstvo** → **Kopírovať**. Poznamenať lokálny port
(„Server na porte“).

### 2. Na serveri — tajomstvo do vhostu

```bash
ssh <SERVER>
sed -i 's|__WHCC_TAJOMSTVO__|<TAJOMSTVO_Z_APPKY>|' /etc/nginx/sites-enabled/remote.example.com.conf
nginx -t && systemctl reload nginx
```

### 3. Tunel z Macu

Ak ešte nemá kľúč:

```bash
ssh-keygen -t ed25519 -C "whcc-remote"
cat ~/.ssh/id_ed25519.pub
```

Na serveri (raz, potom už len riadky do `authorized_keys`):

```bash
useradd -m -s /usr/sbin/nologin whcc-tunnel
install -d -m 700 -o whcc-tunnel -g whcc-tunnel /home/whcc-tunnel/.ssh
# pre každý Mac jeden riadok; permitlisten drží len jeho port
echo 'no-pty,no-agent-forwarding,no-X11-forwarding,no-port-forwarding,permitlisten="47801" ssh-ed25519 AAAA… remote' \
  >> /home/whcc-tunnel/.ssh/authorized_keys
chown whcc-tunnel:whcc-tunnel /home/whcc-tunnel/.ssh/authorized_keys
chmod 600 /home/whcc-tunnel/.ssh/authorized_keys
```

Tunel (test ručne, potom launchd):

```bash
ssh -N -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes \
  -i ~/.ssh/id_ed25519 -R 47801:127.0.0.1:47801 whcc-tunnel@<IP_SERVERA>
```

Launchd agent `~/Library/LaunchAgents/com.wanderhub.remote-tunnel.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.wanderhub.remote-tunnel</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/ssh</string>
    <string>-N</string>
    <string>-o</string><string>ServerAliveInterval=30</string>
    <string>-o</string><string>ExitOnForwardFailure=yes</string>
    <string>-i</string><string>/Users/me/.ssh/id_ed25519</string>
    <string>-R</string><string>47801:127.0.0.1:47801</string>
    <string>whcc-tunnel@&lt;IP_SERVERA&gt;</string>
  </array>
  <key>KeepAlive</key><true/>
  <key>RunAtLoad</key><true/>
  <key>StandardErrorPath</key><string>/tmp/whcc-tunnel.log</string>
</dict>
</plist>
```

Načítať: `launchctl load ~/Library/LaunchAgents/com.wanderhub.remote-tunnel.plist`
(launchd neexpanduje `~`, preto je v plisti celá cesta ku kľúču).

### 4. Overenie

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://remote.example.com/
# 200 = vhost, cert, tunel aj tajomstvo sedia
```

Potom telefón otvorí `https://remote.example.com/` → na Macu vyskočí dialóg
s kódom na spárovanie.

## Nová doména

```bash
ssh <SERVER>
clpctl site:add:reverse-proxy --domainName=<doména> \
  --reverseProxyUrl='http://127.0.0.1:<port>' \
  --siteUser=whcc --siteUserPassword="$(openssl rand -hex 16)"
# do vhostu pridať proxy_set_header Host $host;, x-whcc-proxy …; a proxy_buffering off;
clpctl lets-encrypt:install:certificate --domainName=<doména>
nginx -t && systemctl reload nginx
```

Doménu potom pridáš v appke do poľa „Externá URL“. Appka nemá vopred daný zoznam domén.

## Poznámky

- `GatewayPorts` na serveri nezapínať — tunely majú zostať len na loopbacku.
- Alias domény (druhé meno na tom istom porte) stačí jeden tunel; v appke pridaj obe domény.
