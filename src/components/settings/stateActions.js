// Malé pomocné zápisy do state.json (všetko ide cez updateState, immutable).
import { updateState } from '../../store.js';

export function setSetting(key, value) {
  updateState((s) => (s.settings[key] === value ? s : { ...s, settings: { ...s.settings, [key]: value } }));
}

/** Nastavenie Remote (`settings.remote.<key>`). */
export function setRemoteSetting(key, value) {
  updateState((s) =>
    s.settings.remote?.[key] === value
      ? s
      : { ...s, settings: { ...s.settings, remote: { ...s.settings.remote, [key]: value } } },
  );
}

/** Nastavenie Vývoj (`settings.github.<key>`). */
export function setGithubSetting(key, value) {
  updateState((s) =>
    s.settings.github?.[key] === value
      ? s
      : { ...s, settings: { ...s.settings, github: { ...s.settings.github, [key]: value } } },
  );
}

/** Upraví vlastnú tému podľa id; `fn(theme)` vráti novú tému. */
export function patchTheme(id, fn) {
  updateState((s) => ({
    ...s,
    terminalThemes: s.terminalThemes.map((t) => (t.id === id ? fn(t) : t)),
  }));
}

export function patchTemplate(id, partial) {
  updateState((s) => ({
    ...s,
    templates: s.templates.map((t) => (t.id === id ? { ...t, ...partial } : t)),
  }));
}
