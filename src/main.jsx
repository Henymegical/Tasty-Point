import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      await navigator.serviceWorker.ready;
      const resources = performance.getEntriesByType('resource')
        .map(entry => {
          try { return new URL(entry.name); } catch { return null; }
        })
        .filter(url => url && url.origin === location.origin && url.pathname.startsWith('/assets/'))
        .map(url => url.href);
      const worker = registration.active || navigator.serviceWorker.controller;
      if (worker && resources.length) {
        worker.postMessage({ type: 'CACHE_APP_ASSETS', urls: [...new Set(resources)] });
      }
    } catch {
      // The app remains usable online even if offline caching is unavailable.
    }
  });
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
);
