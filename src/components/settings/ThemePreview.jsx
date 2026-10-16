import { useEffect, useRef } from 'react';
import { createTerminal } from '../../terminal/xtermFactory.js';
import { SAMPLE_ANSI } from '../../terminal/themes.js';

/** Živý náhľad: malý xterm so SAMPLE_ANSI; prekreslí sa pri každej zmene témy alebo zoomu. */
export default function ThemePreview({ theme, fontZoom }) {
  const hostRef = useRef(null);
  const termRef = useRef(null);
  const latest = useRef({ theme, fontZoom });
  latest.current = { theme, fontZoom };

  useEffect(() => {
    const host = hostRef.current;
    const t = createTerminal(host, latest.current.theme, latest.current.fontZoom);
    termRef.current = t;
    t.term.write(SAMPLE_ANSI);
    const ro = new ResizeObserver(() => {
      try {
        t.fit.fit();
      } catch {
        // skrytý kontajner
      }
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      termRef.current = null;
      t.dispose();
    };
  }, []);

  useEffect(() => {
    termRef.current?.setTheme(theme, fontZoom);
  }, [theme, fontZoom]);

  return <div className="st-preview" ref={hostRef} />;
}
