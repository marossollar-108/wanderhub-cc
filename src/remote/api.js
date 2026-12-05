// Tenké wrappery nad HTTP API servera v appke. Cookie zariadenia ide automaticky
// (same-origin), takže po jednorazovom spárovaní už netreba nič.
const json = async (res) => {
  if (!res.ok) {
    let body = null;
    try {
      body = await res.json();
    } catch {
      // odpoveď bez JSON (napr. prázdne 403)
    }
    const err = new Error((body && body.error) || `HTTP ${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return res.json();
};

const opts = (method, body) => ({
  method,
  credentials: 'same-origin',
  headers: body ? { 'Content-Type': 'application/json' } : undefined,
  body: body ? JSON.stringify(body) : undefined,
});

export const getMe = () => fetch('/api/me', opts('GET')).then(json);
export const getTabs = () => fetch('/api/tabs', opts('GET')).then(json);
export const getTemplates = () => fetch('/api/templates', opts('GET')).then(json);
export const getFolders = (q) =>
  fetch(`/api/folders?q=${encodeURIComponent(q || '')}`, opts('GET')).then(json);
export const createTab = (kind, folder, label) => fetch('/api/tabs', opts('POST', { kind, folder, label })).then(json);
export const startTab = (tabId) => fetch(`/api/tabs/${encodeURIComponent(tabId)}/start`, opts('POST', {})).then(json);
// chat: história z prepisu + živý kanál (WebSocket) na udalosti a vstup
export const getChatHistory = (tabId) =>
  fetch(`/api/tabs/${encodeURIComponent(tabId)}/chat/history`, opts('GET')).then(json);
export const chatWsPath = (chatId) => `/api/chats/${encodeURIComponent(chatId)}`;
// fotka z telefónu → appka ju uloží do <profil>/paste/ a vráti cestu pre session
export const uploadFile = (mime, data, name) => fetch('/api/upload', opts('POST', { mime, data, name })).then(json);

// Vývoj: GitHub prehľad, commity repozitára a hľadanie
export const getGithubOverview = () => fetch('/api/github/overview', opts('GET')).then(json);
export const getGithubRepo = (repo, page = 1) =>
  fetch(`/api/github/repo?repo=${encodeURIComponent(repo)}&page=${page}`, opts('GET')).then(json);
export const getGithubSearch = (q) =>
  fetch(`/api/github/search?q=${encodeURIComponent(q)}`, opts('GET')).then(json);

export const pairCreate = () => fetch('/api/pair', opts('POST', {})).then(json);
export const pairPoll = (requestId) => fetch(`/api/pair/${encodeURIComponent(requestId)}`, opts('GET')).then(json);

export const wsUrl = (path) =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
