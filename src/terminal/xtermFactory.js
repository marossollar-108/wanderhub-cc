// Vytvorí xterm.js terminál s addonmi (unicode11, fit, web-links, webgl s fallbackom na DOM).
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { openUrl } from '@tauri-apps/plugin-opener';
import '@xterm/xterm/css/xterm.css';
import { toXtermOptions } from './themes.js';

function applyContainerStyle(container, theme) {
  // Padding témy riešime na kontajneri; FitAddon ho pri výpočte odráta.
  container.style.padding = `${theme.padding}px`;
  container.style.background = theme.colors.background;
}

export function createTerminal(container, theme, fontZoom = 0, onOpenUrl = null) {
  applyContainerStyle(container, theme);

  const term = new Terminal(toXtermOptions(theme, fontZoom));
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
  // odkaz z terminálu: panel rozhodne, či ide do vstavaného alebo systémového prehliadača
  term.loadAddon(
    new WebLinksAddon((event, uri) => {
      if (onOpenUrl) onOpenUrl(uri, event);
      else openUrl(uri);
    }),
  );
  term.open(container);

  let webgl = null;
  try {
    webgl = new WebglAddon();
    webgl.onContextLoss(() => {
      webgl?.dispose();
      webgl = null; // xterm sa vráti na DOM renderer
    });
    term.loadAddon(webgl);
  } catch (e) {
    console.warn('WebGL renderer nie je dostupný, používam DOM:', e);
    webgl?.dispose();
    webgl = null;
  }

  try {
    fit.fit();
  } catch {
    // kontajner môže byť skrytý (0×0); fit sa zavolá pri zobrazení
  }

  return {
    term,
    fit,
    setTheme(nextTheme, nextZoom = 0) {
      applyContainerStyle(container, nextTheme);
      const opts = toXtermOptions(nextTheme, nextZoom);
      for (const [key, value] of Object.entries(opts)) {
        if (key === 'allowProposedApi' || key === 'scrollback') continue;
        term.options[key] = value;
      }
      try {
        fit.fit();
      } catch {
        // skrytý kontajner
      }
    },
    dispose() {
      webgl?.dispose();
      webgl = null;
      term.dispose();
    },
  };
}
