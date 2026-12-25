// Tenké wrappery nad Tauri príkazmi. Mená a tvary sú záväzné podľa docs/spec.md
// (sekcia „Tauri príkazy“). Chyby z Rustu prichádzajú ako slovenské reťazce.
import { invoke, Channel } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

// --- profil a stav ---
export const profileGet = () => invoke('profile_get');
export const stateLoad = () => invoke('state_load');
export const stateSave = (state) => invoke('state_save', { state });
export const foldersList = (base) => invoke('folders_list', { base });
/** Spúšťače so značkou `# cc-launcher:` → [{ id, name, color, description, path }]. Prázdne `dir` = default. */
export const launchersList = (dir) => invoke('launchers_list', { dir: dir || '' });

// --- PTY ---
/**
 * Spustí session. `opts` = { tabId, kind: 'claude' | 'login' | 'launcher', folder, cols, rows, sessionId?,
 * launcher?, launcherArgs?, launchersDir? } (nové polia sa prepúšťajú bezo zmeny).
 * `onDataUint8(bytes: Uint8Array)` dostáva surový výstup procesu.
 * Vracia { ptyId, sessionId, resumed }.
 */
export function ptySpawn(opts, onDataUint8) {
  const onData = new Channel();
  onData.onmessage = (msg) => {
    if (msg instanceof ArrayBuffer) onDataUint8(new Uint8Array(msg));
    else if (ArrayBuffer.isView(msg)) onDataUint8(new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength));
    else if (Array.isArray(msg)) onDataUint8(Uint8Array.from(msg));
  };
  return invoke('pty_spawn', { opts, onData });
}
export const ptyWrite = (ptyId, data) => invoke('pty_write', { ptyId, data });
export const ptyResize = (ptyId, cols, rows) => invoke('pty_resize', { ptyId, cols, rows });
export const ptyKill = (ptyId) => invoke('pty_kill', { ptyId });

// --- chat (stream-json, prototyp) ---
/**
 * Spustí Claude session v chatovom režime (`claude -p` so stream-json). `opts` ako pri ptySpawn
 * (kind = 'claude'). `onEvent(obj)` dostáva každú JSON udalosť výstupu, navyše
 * `{ type: 'stderr' | 'raw', text }`. Vracia { chatId, sessionId, resumed }.
 */
export function chatSpawn(opts, onEvent) {
  const ch = new Channel();
  ch.onmessage = (msg) => onEvent(msg);
  return invoke('chat_spawn', { opts, onEvent: ch });
}
/** `message` = jeden JSON objekt na stdin (správa používateľa, control_request…). */
export const chatWrite = (chatId, message) => invoke('chat_write', { chatId, message });
export const chatKill = (chatId) => invoke('chat_kill', { chatId });
/** Správy z prepisu session → [{ type: 'user' | 'assistant', message }] (prázdne, keď neexistuje). */
export const chatHistory = (sessionId) => invoke('chat_history', { sessionId });
// pátička chatu: výstup statusline príkazu (ANSI) alebo null
export const chatStatusline = (chatId, model, title, theme) =>
  invoke('chat_statusline', { chatId, model, title, theme });

// --- vstavaný prehliadač (Linux) ---
/** Vytvorí webview; `x, y, w, h` sú CSS px relatívne k obsahovej ploche okna. */
export const browserCreate = (label, url, x, y, w, h) => invoke('browser_create', { label, url, x, y, w, h });
/** `items` = [{ label, x, y, w, h, visible }] — poloha a viditeľnosť webview. */
export const browserLayout = (items) => invoke('browser_layout', { items });
export const browserNavigate = (label, url) => invoke('browser_navigate', { label, url });
/** `action` = 'back' | 'forward' | 'reload' | 'stop' | 'zoom'; `value` len pri zoom (krok). */
export const browserAction = (label, action, value) => invoke('browser_action', { label, action, value });
export const browserClose = (label) => invoke('browser_close', { label });
/** Skryje/zobrazí všetky webview (modál, Nastavenia). */
export const browserSuspend = (suspended) => invoke('browser_suspend', { suspended });
/** Vráti [{ label, url, title, loading }] pre zadané labely. */
export const browserState = (labels) => invoke('browser_state', { labels });

// --- schránka ---
export const clipboardHasImage = () => invoke('clipboard_has_image');
export const clipboardReadText = () => invoke('clipboard_read_text');
export const clipboardWriteText = (text) => invoke('clipboard_write_text', { text });
export const clipboardSaveImage = () => invoke('clipboard_save_image');

// --- PIN a účet ---
export const secureStatus = () => invoke('secure_status');
export const pinSet = (newPin, oldPin) => invoke('pin_set', { newPin, oldPin });
export const pinUnlock = (pin) => invoke('pin_unlock', { pin });
export const pinLock = () => invoke('pin_lock');
// 🔒 vyžadujú odomknutý PIN
export const accountSetMode = (mode) => invoke('account_set_mode', { mode });
// key = null zmaže kľúč; provider = 'anthropic' | 'deepseek' | 'grok' | 'openuncensored'
export const apiKeySet = (key, provider) => invoke('api_key_set', { key, provider });
export const accountStatus = () => invoke('account_status');
export const accountLogout = () => invoke('account_logout');
// provider = 'claude' | 'deepseek' | 'grok' | 'openuncensored'; apiKey = DeepSeek/Grok/OpenUncensored kľúč pre nový klon (môže byť null)
export const profileClone = (name, color, provider, apiKey) => invoke('profile_clone', { name, color, provider, apiKey });

// --- Remote z mobilu (v5) ---
export const remoteStatus = () => invoke('remote_status');
export const remoteRefreshTailscale = () => invoke('remote_refresh_tailscale');
export const remoteSetEnabled = (enabled) => invoke('remote_set_enabled', { enabled });
// 🔒 párovanie vyžaduje odomknutý PIN
export const remotePairApprove = (requestId) => invoke('remote_pair_approve', { requestId });
export const remotePairReject = (requestId) => invoke('remote_pair_reject', { requestId });
export const remoteDeviceRevoke = (deviceId) => invoke('remote_device_revoke', { deviceId });
export const remoteTabReady = (tabId, ptyId) => invoke('remote_tab_ready', { tabId, ptyId });
export const remoteSizeOwner = (tabId, owner) => invoke('remote_size_owner', { tabId, owner: owner || 'desktop' });
// tajomstvo pre externý proxy: 'get' | 'generate' | 'clear'
export const remoteProxySecret = (action) => invoke('remote_proxy_secret', { action });

// --- Vývoj (GitHub) ---
export const githubOverview = (login) => invoke('github_overview', { login });
export const githubRepo = (login, repo, page = 1) => invoke('github_repo', { login, repo, page });
export const githubSearch = (login, query) => invoke('github_search', { login, query });

// --- appka ---
export const appOpen = (path) => invoke('app_open', { path });
export const appQuit = () => invoke('app_quit');

// --- aktualizácia (Linux, .deb) ---
export const updateCheck = () => invoke('update_check');
export const updateInstall = () => invoke('update_install');
export const updateRestart = () => invoke('update_restart');

// --- eventy z Rustu (vracajú Promise<unlisten>) ---
export const onPtyExit = (cb) => listen('pty-exit', (e) => cb(e.payload));
export const onChatExit = (cb) => listen('chat-exit', (e) => cb(e.payload));
export const onCloseRequested = (cb) => listen('close-requested', (e) => cb(e.payload));
export const onBrowserState = (cb) => listen('browser-state', (e) => cb(e.payload));
export const onBrowserNewWindow = (cb) => listen('browser-new-window', (e) => cb(e.payload));
export const onBrowserDownload = (cb) => listen('browser-download', (e) => cb(e.payload));
export const onBrowserExternal = (cb) => listen('browser-external', (e) => cb(e.payload));
export const onRemotePairRequest = (cb) => listen('remote-pair-request', (e) => cb(e.payload));
export const onRemoteOpenTab = (cb) => listen('remote-open-tab', (e) => cb(e.payload));
export const onRemoteNewTab = (cb) => listen('remote-new-tab', (e) => cb(e.payload));
export const onRemoteSize = (cb) => listen('remote-size', (e) => cb(e.payload));
export const onRemoteClients = (cb) => listen('remote-clients', (e) => cb(e.payload));
