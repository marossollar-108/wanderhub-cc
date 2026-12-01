import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/500.css';
import '@fontsource/montserrat/600.css';
import '@fontsource/montserrat/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/700.css';
import '@xterm/xterm/css/xterm.css';
import '../styles/remote.css';
import App from './App.jsx';

ReactDOM.createRoot(document.getElementById('remote-root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Service worker: offline kostra appky (API sa nikdy necachuje, viď public/sw.js)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service worker sa nepodarilo zaregistrovať:', e));
  });
}
