import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter, BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { isNative } from './lib/api.js';
import { SessionProvider } from './lib/session.jsx';
import { ToastProvider } from './components/ui.jsx';
import './index.css';

try { const t = localStorage.getItem('be.theme'); if (t) document.documentElement.dataset.theme = t; } catch { /* ignore */ }

// Hash routing inside the native app (files are served from the app bundle), clean URLs on the web.
const Router = isNative() || location.protocol === 'file:' ? HashRouter : BrowserRouter;

if (import.meta.env.PROD && 'serviceWorker' in navigator && !isNative()) navigator.serviceWorker.register('/sw.js').catch(() => { /* the app works without it */ });

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Router>
      <SessionProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </SessionProvider>
    </Router>
  </React.StrictMode>,
);
