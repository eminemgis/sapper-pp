// SaPper+ — falling snow layer for the New Year theme.
// Pure DOM decoration: pointer-events none, aria-hidden, removed completely when disabled.
(function () {
  'use strict';
  const Sapper = window.Sapper = window.Sapper || {};
  const LAYER_ID = 'snowLayer';
  let layer = null;

  function makeFlakes(container) {
    const width = window.innerWidth || 1024;
    // Fewer flakes on phones so CSS animations stay cheap.
    const count = Math.min(36, Math.max(14, Math.round(width / 42)));
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const flake = document.createElement('span');
      flake.className = 'snowflake';
      flake.textContent = Math.random() < 0.5 ? '❄' : '•';
      const size = 7 + Math.random() * 11;
      const duration = 7 + Math.random() * 8;
      flake.style.left = (Math.random() * 100).toFixed(2) + '%';
      flake.style.fontSize = size.toFixed(1) + 'px';
      flake.style.setProperty('--drift', ((Math.random() * 2 - 1) * 70).toFixed(0) + 'px');
      flake.style.setProperty('--o', (0.35 + Math.random() * 0.5).toFixed(2));
      flake.style.animationDuration = duration.toFixed(2) + 's';
      // Negative delay: flakes are already mid-air on the first frame.
      flake.style.animationDelay = (-Math.random() * duration).toFixed(2) + 's';
      frag.appendChild(flake);
    }
    container.appendChild(frag);
  }

  function setEnabled(on) {
    if (!on) {
      if (layer) layer.remove();
      layer = null;
      return;
    }
    if (layer && document.body.contains(layer)) return;
    layer = document.createElement('div');
    layer.id = LAYER_ID;
    layer.className = 'snow-fall';
    layer.setAttribute('aria-hidden', 'true');
    makeFlakes(layer);
    document.body.appendChild(layer);
  }

  Sapper.snow = { setEnabled, isEnabled: () => !!(layer && document.body.contains(layer)) };
})();
