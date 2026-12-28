// SaPper+ — PWA registration. Works only on http(s) (localhost or deployed site);
// file:// keeps working exactly as before without a service worker.
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;

  function register() {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      // Pick up a new deploy when the player returns to the tab.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(() => {});
      });
    }).catch(() => {});
  }

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
})();
