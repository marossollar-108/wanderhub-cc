import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api.js';

/** Kód 482913 → „482 913“. */
export const formatCode = (code) => String(code || '').replace(/(\d{3})(\d{3})/, '$1 $2');

// StrictMode v dev buildu púšťa efekt dvakrát — žiadosť o spárovanie má vzniknúť raz.
// (V produkcii to je jedno, ale dva čakajúce dialógy na Macu sú zbytočné.)
let inFlight = null;
function requestPair(force) {
  if (force) inFlight = null;
  if (!inFlight) {
    inFlight = api.pairCreate().catch((e) => {
      inFlight = null;
      throw e;
    });
  }
  return inFlight;
}

/**
 * Prvé otvorenie z nového telefónu: server vytvorí žiadosť, telefón čaká na schválenie
 * na Macu. Po schválení dostane cookie a `onApproved` načíta zvyšok appky.
 */
export default function PairScreen({ onApproved }) {
  const [request, setRequest] = useState(null);
  const [phase, setPhase] = useState('creating'); // creating | pending | rejected | expired | error
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const timer = useRef(null);
  const alive = useRef(true);

  const start = useCallback(async () => {
    setPhase('creating');
    setError(null);
    try {
      const req = await requestPair(attempt > 0);
      if (!alive.current) return;
      setRequest(req);
      setPhase('pending');
      const poll = async () => {
        try {
          const state = await api.pairPoll(req.requestId);
          if (!alive.current) return;
          if (state.state === 'approved') {
            onApproved();
            return;
          }
          if (state.state === 'rejected' || state.state === 'expired') {
            setPhase(state.state);
            return;
          }
          timer.current = setTimeout(poll, 1500);
        } catch (e) {
          if (!alive.current) return;
          setError(String(e));
          setPhase('error');
        }
      };
      timer.current = setTimeout(poll, 1200);
    } catch (e) {
      if (!alive.current) return;
      setError(String(e));
      setPhase('error');
    }
  }, [onApproved]);

  useEffect(() => {
    alive.current = true;
    start();
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, [start, attempt]);

  return (
    <div className="rm-pair">
      <div className="rm-card">
        <span className="rm-pair-badge">CC</span>
        {phase === 'creating' && (
          <>
            <h1>Spárovanie</h1>
            <p className="rm-muted">Zakladám žiadosť…</p>
            <span className="rm-spinner" aria-hidden="true" />
          </>
        )}
        {phase === 'pending' && (
          <>
            <h1>Čakám na schválenie na Macu</h1>
            <p className="rm-muted">
              Na Macu práve vyskočil dialóg pre zariadenie <b>{request?.deviceName || 'telefón'}</b>.
              Skontroluj, že je v ňom rovnaký kód:
            </p>
            <div className="rm-pair-code">{formatCode(request?.code)}</div>
            <p className="rm-muted small">Žiadosť platí 5 minút.</p>
            <span className="rm-spinner" aria-hidden="true" />
          </>
        )}
        {phase === 'rejected' && (
          <>
            <h1>Zamietnuté</h1>
            <p className="rm-muted">Mac pripojenie tohto zariadenia zamietol.</p>
          </>
        )}
        {phase === 'expired' && (
          <>
            <h1>Žiadosť vypršala</h1>
            <p className="rm-muted">Na Macu sa nepotvrdila do 5 minút.</p>
          </>
        )}
        {phase === 'error' && (
          <>
            <h1>Nepodarilo sa</h1>
            <p className="rm-muted">{error || 'Server neodpovedal.'}</p>
          </>
        )}
        {(phase === 'rejected' || phase === 'expired' || phase === 'error') && (
          <button type="button" className="rm-btn primary" onClick={() => setAttempt((n) => n + 1)}>
            Skúsiť znova
          </button>
        )}
      </div>
    </div>
  );
}
