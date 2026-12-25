// Modulový store s netajným stavom appky (obsah state.json).
// `updateState` je immutable, uloženie je debounced (500 ms).
import { useSyncExternalStore } from 'react';
import { stateLoad, stateSave } from './api.js';
import { DEFAULT_DEEPSEEK_MODEL, DEFAULT_GROK_MODEL, DEFAULT_OPENUNCENSORED_MODEL } from './profileLabel.js';

const SAVE_DELAY_MS = 500;

export function defaultState() {
  return {
    version: 1,
    settings: {
      baseDir: '~/Documents/GitHub', // "~" rozbaľuje Rust
      appTheme: 'system', // system | light | dark
      terminalThemeId: 'wh-dark',
      fontZoom: 0, // pripočíta sa k font.size témy
      restoreSessions: true,
      shareClaudeSetup: true,
      showTemplateBar: true,
      launchersDir: '~/Documents/GitHub/claudecode-setup/terminal',
      deepseekModel: DEFAULT_DEEPSEEK_MODEL, // len pre režim účtu DeepSeek
      grokModel: DEFAULT_GROK_MODEL, // len pre režim účtu Grok
      openuncensoredModel: DEFAULT_OPENUNCENSORED_MODEL, // len pre režim účtu OpenUncensored
      // Remote z mobilu: server beží od štartu, port vyberie Rust pri prvom spustení
      remote: {
        enabled: true,
        port: null,
        launchAtLogin: true,
        preventSleep: true,
        allowedLogins: [], // prázdne = login tohto Macu (doplní Rust z Tailscale)
      },
      // Vývoj: GitHub prehľad v ľavom sheete; login a farby repozitárov
      github: {
        login: 'marossollar-108',
        repoColors: {},
        sheetOpen: false,
      },
    },
    terminalThemes: [],
    templates: [],
    tabs: [],
    folderThemes: {}, // priečinok → id témy okna (posledná zvolená)
    activeTabId: null,
    groups: [],
  };
}

let state = defaultState();
let dirty = false;
let timer = null;
const listeners = new Set();

const arr = (v, fallback) => (Array.isArray(v) ? v : fallback);
const obj = (v, fallback) => (v && typeof v === 'object' && !Array.isArray(v) ? v : fallback);

/** Doplní chýbajúce kľúče defaultmi (nové verzie appky pridávajú nastavenia). */
function withDefaults(loaded) {
  const d = defaultState();
  const l = loaded && typeof loaded === 'object' ? loaded : {};
  return {
    ...d,
    ...l,
    settings: {
      ...d.settings,
      ...(l.settings || {}),
      // Remote a GitHub majú vlastné objekty — starší state.json nemusí mať všetky kľúče
      remote: { ...d.settings.remote, ...((l.settings || {}).remote || {}) },
      github: { ...d.settings.github, ...((l.settings || {}).github || {}) },
    },
    terminalThemes: arr(l.terminalThemes, d.terminalThemes),
    templates: arr(l.templates, d.templates),
    tabs: arr(l.tabs, d.tabs),
    folderThemes: obj(l.folderThemes, d.folderThemes),
    groups: arr(l.groups, d.groups),
  };
}

export async function initStore() {
  let loaded = {};
  try {
    loaded = await stateLoad();
  } catch (e) {
    console.error('Načítanie stavu zlyhalo, používam defaulty:', e);
  }
  state = withDefaults(loaded);
  emit();
}

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(l) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getState() {
  return state;
}

/** `selector` musí vracať stabilnú referenciu (časť stavu), nie nový objekt pri každom volaní. */
export function useAppState(selector = (s) => s) {
  return useSyncExternalStore(subscribe, () => selector(state));
}

/** `fn(prev)` vráti NOVÝ stav (immutable); undefined alebo ten istý objekt = bez zmeny. */
export function updateState(fn) {
  const next = fn(state);
  if (!next || next === state) return;
  state = next;
  dirty = true;
  emit();
  clearTimeout(timer);
  timer = setTimeout(flushSave, SAVE_DELAY_MS);
}

/** Uloží hneď (pred zatvorením appky). Bez zmien nerobí nič. */
export async function flushSave() {
  clearTimeout(timer);
  timer = null;
  if (!dirty) return;
  dirty = false;
  try {
    await stateSave(state);
  } catch (e) {
    dirty = true;
    console.error('Uloženie stavu zlyhalo:', e);
  }
}
