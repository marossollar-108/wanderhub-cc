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
import './styles/global.css';
import './styles/claude.css';
import './styles/chat.css';
import './styles/browser.css';
import './styles/settings.css';
import './styles/github.css';
import App from './App.jsx';
import { initStore } from './store.js';

// Stav musí byť načítaný pred prvým renderom, inak by sa na chvíľu ukázali defaulty.
initStore().then(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
