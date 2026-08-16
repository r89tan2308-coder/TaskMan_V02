import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initPwa } from './pwa';
import './index.css';
import './styles/classic-readability-pass-2.css';
import './styles/elegant-theme.css';
import './styles/instrument-precision-theme.css';
import './styles/instrument-asset-skin.css';
import './styles/instrument-refit-theme.css';

initPwa();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
