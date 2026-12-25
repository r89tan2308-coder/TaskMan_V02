import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initPwa } from './pwa';
import './index.css';
import './styles/classic-readability-pass-2.css';
import './styles/shared-theme-rules.css';
import './components/TaskDetailsDialog.css';

initPwa();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
