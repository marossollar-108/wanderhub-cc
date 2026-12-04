import { useCallback, useEffect, useState } from 'react';
import { clipboardWriteText, remoteDeviceRevoke, remoteProxySecret, remoteRefreshTailscale, remoteSetEnabled, remoteStatus } from '../../api.js';
import { useAppState } from '../../store.js';
import Toggle from './Toggle.jsx';
import { setRemoteSetting } from './stateActions.js';
import { showToast } from '../claude/toast.js';
import { isValidHost, normalizeHost } from '../../hostInput.js';

const REFRESH_MS = 5000;

// Domény pripravené na serveri. Výber sa ukladá do state.json profilu, takže
// je viazaný na tento počítač a používateľa — iný počítač má svoj vlastný.
const KNOWN_DOMAINS = [
  { host: 'wanderhub.sollarmed.sk', note: 'ambulancia' },
  { host: 'maros.wanderhub.tech', note: 'Maroš' },
  { host: 'nika.wanderhub.tech', note: 'Dominika' },
  { host: 'maja.wanderhub.tech', note: 'Majka' },
  { host: 'maria.wanderhub.tech', note: 'Mária (alias)' },
];

function dot(ok) {
  return <span className={`rm-dot${ok ? ' ok' : ' bad'}`} aria-hidden="true" />;
}

function when(sec) {
  if (!sec) return 'ešte nepoužité';
  const d = new Date(sec * 1000);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'práve teraz';
  if (diff < 3600) return `pred ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `pred ${Math.floor(diff / 3600)} h`;
  return d.toLocaleDateString('sk-SK');
}

/** Remote z mobilu: server, Tailscale, povolené loginy a schválené telefóny. */
export default function RemoteSection() {
  const settings = useAppState((s) => s.settings);
  const remote = settings.remote || {};
  const [status, setStatus] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [login, setLogin] = useState('');
  const [customHost, setCustomHost] = useState('');
  const [secret, setSecret] = useState(null);
  useEffect(() => {
    remoteProxySecret('get').then(setSecret).catch(() => {});
  }, []);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await remoteStatus());
      setLoadError(null);
    } catch (e) {
      setLoadError(String(e));
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(t);
  }, [refresh]);

  const toggleEnabled = async (on) => {
    setRemoteSetting('enabled', on);
    try {
      await remoteSetEnabled(on);
    } catch (e) {
      showToast(`Remote sa nepodarilo prepnúť: ${e}`, 6000);
    }
    refresh();
  };

  const copyUrl = async () => {
    if (!status?.url) return;
    try {
      await clipboardWriteText(status.url);
      showToast('URL skopírovaná');
    } catch (e) {
      showToast(`Kopírovanie zlyhalo: ${e}`, 6000);
    }
  };

  const logins = remote.allowedLogins || [];
  const addLogin = () => {
    const value = login.trim();
    if (!value) return;
    if (logins.some((l) => l.toLowerCase() === value.toLowerCase())) return;
    setRemoteSetting('allowedLogins', [...logins, value]);
    setLogin('');
  };
  const removeLogin = (value) => setRemoteSetting('allowedLogins', logins.filter((l) => l !== value));

  // externý proxy: zoznam Hostov a tajomstvo do hlavičky x-whcc-proxy
  const hosts = remote.externalHosts || [];
  // staršie zápisy mohli mať schému, cestu alebo veľké písmená — bez zjednotenia
  // by Host nikdy nesedel a externý prístup by ticho vracal 403
  useEffect(() => {
    const list = remote.externalHosts || [];
    // normalizuj a zhoď prázdne/duplicitné; neplatný neprázdny záznam nechaj
    // viditeľný, aby ho používateľ mohol vedome odobrať (nemažeme potichu)
    const next = [];
    for (const h of list) {
      const n = normalizeHost(h);
      if (n && !next.includes(n)) next.push(n);
    }
    if (next.length !== list.length || next.some((h, i) => h !== list[i])) {
      setRemoteSetting('externalHosts', next);
    }
  }, [remote.externalHosts]);
  const addHost = (value) => {
    const host = normalizeHost(value);
    if (!host) return;
    if (!isValidHost(host)) {
      showToast('Doména nemá správny tvar.');
      return;
    }
    if (hosts.some((h) => h.toLowerCase() === host)) {
      showToast('Táto doména už je v zozname.');
      return;
    }
    setRemoteSetting('externalHosts', [...hosts, host]);
    setCustomHost('');
  };
  const removeHost = (value) => setRemoteSetting('externalHosts', hosts.filter((h) => h !== value));
  const genSecret = async () => {
    try {
      setSecret(await remoteProxySecret('generate'));
      showToast('Tajomstvo vygenerované — vlož ho do nginx hlavičky x-whcc-proxy', 6000);
    } catch (e) {
      showToast(`Generovanie zlyhalo: ${e}`, 6000);
    }
  };
  const clearSecret = async () => {
    try {
      setSecret(await remoteProxySecret('clear'));
      showToast('Tajomstvo zmazané — externý prístup je vypnutý');
    } catch (e) {
      showToast(`Zmazanie zlyhalo: ${e}`, 6000);
    }
  };
  const copySecret = async () => {
    try {
      await clipboardWriteText(secret || '');
      showToast('Tajomstvo skopírované');
    } catch (e) {
      showToast(`Kopírovanie zlyhalo: ${e}`, 6000);
    }
  };

  const revoke = async (device) => {
    setBusy(true);
    try {
      await remoteDeviceRevoke(device.id);
      await refresh();
      showToast(`Zariadenie ${device.name} odobraté`);
    } catch (e) {
      showToast(`Odobratie zlyhalo: ${e}`, 6000);
    }
    setBusy(false);
  };

  const ts = status?.tailscale || {};
  const check = async () => {
    setBusy(true);
    try {
      setStatus(await remoteRefreshTailscale());
    } catch (e) {
      showToast(`Kontrola zlyhala: ${e}`, 6000);
    }
    setBusy(false);
  };

  return (
    <section className="st-section">
      <h2 className="st-h2">Remote (mobil)</h2>
      <p className="st-hint">
        Z telefónu vidíš taby tejto appky a otvoríš ktorýkoľvek z nich ako terminál — píšeš,
        potvrdzuješ, spúšťaš zastavené session. Všetko ide cez Tailscale; appka má vlastný
        server, žiadny cloud.
      </p>

      <div className="st-card">
        <Toggle
          checked={remote.enabled !== false}
          onChange={toggleEnabled}
          label="Remote zapnutý"
          description="Server beží od spustenia appky, takže funguje aj vtedy, keď ho pred odchodom nestihneš zapnúť."
        />
        <Toggle
          checked={remote.launchAtLogin !== false}
          onChange={(v) => setRemoteSetting('launchAtLogin', v)}
          label="Spúšťať appku po prihlásení do macOS"
          description="Po reštarte Macu je telefón dosiahnuteľný do minúty, bez ručného spúšťania."
        />
        <Toggle
          checked={remote.preventSleep !== false}
          onChange={(v) => setRemoteSetting('preventSleep', v)}
          label="Nenechať Mac zaspať (na napájaní)"
          description="Drží caffeinate -s, takže Mac nezaspať na sieti. Na batérii a so zatvoreným displejom zaspí vždy — to appka neobíde."
        />
      </div>

      <div className="st-card">
        <span className="st-field-label">Stav</span>
        {loadError && <span className="st-hint err">{loadError}</span>}
        {!status && !loadError && <span className="st-hint">Načítavam…</span>}
        {status && (
          <div className="rm-status">
            <div className="rm-row">
              {dot(Boolean(status.running))}
              <span>Server na porte {status.port || '—'}</span>
              {status.error && <span className="rm-err">{status.error}</span>}
            </div>
            <div className="rm-row">
              {dot(Boolean(ts.found))}
              <span>
                Tailscale {ts.found ? 'je nainštalovaný' : 'nie je nainštalovaný (appka aj tak beží, ale telefón sa nepripojí)'}
              </span>
            </div>
            <div className="rm-row">
              {dot(Boolean(ts.running))}
              <span>{ts.running ? `Prihlásený ako ${ts.login || '?'}` : 'Tailscale na Macu nebeží alebo nie je prihlásený'}</span>
            </div>
            <div className="rm-row">
              {dot(Boolean(ts.serveActive))}
              <span>{ts.serveActive ? 'tailscale serve je zapnuté' : 'tailscale serve nie je zapnuté'}</span>
            </div>
            {ts.httpsCertsOff && (
              <div className="rm-row warn">
                <span>
                  HTTPS certifikáty pre tailnet sú vypnuté. Zapni ich v admin konzole Tailscale
                  (DNS → HTTPS Certificates) a daj „Skontrolovať“.
                </span>
              </div>
            )}
            {ts.serveDisabled && (
              <div className="rm-row warn">
                <span>
                  Serve nie je povolené v tailnete — bez neho sa telefón nepripojí. Povoľ ho v
                  admin konzole Tailscale (DNS → Serve) a daj „Skontrolovať“.
                  {ts.serveEnableUrl && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="st-btn small"
                        onClick={() => {
                          clipboardWriteText(ts.serveEnableUrl).then(
                            () => showToast('Odkaz skopírovaný'),
                            (e) => showToast(`Kopírovanie zlyhalo: ${e}`, 6000),
                          );
                        }}
                      >
                        Kopírovať odkaz
                      </button>
                    </>
                  )}
                </span>
              </div>
            )}
            {status.url ? (
              <div className="rm-url">
                <code>{status.url}</code>
                <button type="button" className="st-btn small" onClick={copyUrl}>
                  Kopírovať
                </button>
              </div>
            ) : (
              <span className="st-hint">URL sa ukáže, keď Tailscale hlási DNS meno tohto Macu.</span>
            )}
            <div className="st-inline">
              <button type="button" className="st-btn small" onClick={check} disabled={busy}>
                {busy ? 'Kontrolujem…' : 'Skontrolovať'}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="st-card">
        <label className="st-field">
          <span className="st-field-label">Povolené loginy tailnetu</span>
          <span className="st-hint">
            Prázdne = login tohto Macu{ts.login ? ` (${ts.login})` : ''}. Pridaj ďalší účet, keď sa má pripojiť z iného zariadenia.
          </span>
          <div className="rm-chips">
            {logins.map((l) => (
              <span key={l} className="rm-chip">
                {l}
                <button type="button" aria-label={`Odobrať ${l}`} onClick={() => removeLogin(l)}>
                  ×
                </button>
              </span>
            ))}
            {logins.length === 0 && <span className="st-hint">Zatiaľ nič — platí tvoj login.</span>}
          </div>
          <div className="st-inline">
            <input
              className="st-input"
              value={login}
              placeholder="meno@example.com"
              spellCheck={false}
              onChange={(e) => setLogin(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addLogin()}
            />
            <button type="button" className="st-btn small" onClick={addLogin} disabled={!login.trim()}>
              Pridať
            </button>
          </div>
        </label>
      </div>

      <div className="st-card">
        <span className="st-field-label">Externá URL (proxy)</span>
        <p className="st-hint">
          Prístup mimo Tailscale: nginx vystaví verejnú doménu, proxuje na tunel a pridá
          hlavičku <code>x-whcc-proxy</code> s tajomstvom. Párovanie zariadení ostáva.
        </p>
        <div className="rm-chips">
          {hosts.map((h) => (
            <span key={h} className="rm-chip">
              {h}
              <button type="button" aria-label={`Odobrať ${h}`} onClick={() => removeHost(h)}>
                ×
              </button>
            </span>
          ))}
          {hosts.length === 0 && <span className="st-hint">Zatiaľ žiadna — vyber doménu.</span>}
        </div>
        <div className="st-inline">
          <select
            className="st-input"
            aria-label="Pripravené domény"
            value=""
            onChange={(e) => addHost(e.target.value)}
          >
            <option value="">Vybrať pripravenú doménu…</option>
            {KNOWN_DOMAINS.filter((d) => !hosts.some((h) => h.toLowerCase() === d.host)).map((d) => (
              <option key={d.host} value={d.host}>
                {d.host} — {d.note}
              </option>
            ))}
          </select>
        </div>
        <div className="st-inline">
          <input
            className="st-input"
            value={customHost}
            placeholder="iná.doména.tld"
            spellCheck={false}
            onChange={(e) => setCustomHost(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addHost(customHost);
              }
            }}
          />
          <button type="button" className="st-btn small" onClick={() => addHost(customHost)} disabled={!customHost.trim()}>
            Pridať
          </button>
        </div>
        <span className="st-hint">
          Výber je uložený v tomto profile — doména je viazaná na tento počítač a používateľa.
        </span>
        <div className="st-inline">
          <button type="button" className="st-btn small" onClick={genSecret}>
            {secret ? 'Nové tajomstvo' : 'Vygenerovať tajomstvo'}
          </button>
          {secret && (
            <>
              <code>{secret.slice(0, 8)}…</code>
              <button type="button" className="st-btn small" onClick={copySecret}>
                Kopírovať
              </button>
              <button type="button" className="st-btn small danger" onClick={clearSecret}>
                Zmazať
              </button>
            </>
          )}
        </div>
      </div>

      <div className="st-card">
        <span className="st-field-label">Schválené zariadenia</span>
        {status?.devices?.length ? (
          <div className="rm-devices">
            {status.devices.map((d) => (
              <div key={d.id} className="rm-device">
                <span className="rm-device-name">{d.name}</span>
                <span className="st-hint">
                  {d.login} · naposledy {when(d.lastSeenAt)}
                </span>
                <button type="button" className="st-btn small danger" onClick={() => revoke(d)} disabled={busy}>
                  Odobrať
                </button>
              </div>
            ))}
          </div>
        ) : (
          <span className="st-hint">Žiadne. Keď telefón otvorí URL, na Macu vyskočí dialóg s kódom na povolenie.</span>
        )}
        {status?.pending?.length > 0 && (
          <span className="st-hint">
            Čaká {status.pending.length} žiadosť o spárovanie — potvrď ju v dialógu na obrazovke.
          </span>
        )}
      </div>

      <details className="st-card rm-help">
        <summary className="st-field-label">Ako nastaviť telefón a Tailscale</summary>
        <ol className="rm-steps">
          <li>V admin konzole Tailscale (login.tailscale.com): DNS → MagicDNS zapnuté a HTTPS Certificates → Enable.</li>
          <li>Machines → Mac a telefón → „…“ → Disable key expiry (inak sa po 180 dňoch uzol odhlási).</li>
          <li>Na Macu: Tailscale appka prihlásená a v jej nastaveniach Launch at login.</li>
          <li>Na telefóne: Tailscale z Google Play, prihlásený tým istým účtom.</li>
          <li>Android: Nastavenia → Sieť a internet → VPN → ⚙ pri Tailscale → Vždy zapnutá VPN. „Blokovať pripojenia bez VPN“ nechať vypnuté.</li>
          <li>Android: Nastavenia → Aplikácie → Tailscale → Využitie batérie → Neobmedzené.</li>
          <li>V Chrome otvor URL z tohto nastavenia a na Macu potvrď dialóg s rovnakým kódom.</li>
          <li>V Chrome ⋮ → Inštalovať aplikáciu. Ikona „CC …“ na ploche otvorí rovno sessiony.</li>
        </ol>
      </details>
    </section>
  );
}
