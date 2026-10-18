// OSC 52: program v termináli žiada zápis do schránky (Claude Code po označení myšou).

/** OSC 52 „<schránky>;<base64>“ → text (UTF-8); dotaz „?“ alebo chybné dáta → null. */
export function decodeOsc52(data) {
  const i = data.indexOf(';');
  const payload = i < 0 ? '' : data.slice(i + 1);
  if (!payload || payload === '?') return null;
  try {
    const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes) || null;
  } catch {
    return null;
  }
}
