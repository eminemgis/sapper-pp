// TEMPORARY diagnostics probe for mobile lag — remove after collecting metrics.
(() => {
  'use strict';
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:4px;bottom:4px;z-index:99999;background:rgba(0,0,0,.86);color:#7ee787;font:11px/1.35 monospace;padding:6px 8px;border-radius:6px;max-width:calc(100vw - 8px)';
  const stat = document.createElement('div');
  const btn = document.createElement('button');
  btn.textContent = 'Копировать отчёт';
  btn.style.cssText = 'margin-top:4px;font:11px monospace';
  box.append(stat, btn);
  document.body.appendChild(box);

  let frames = 0, slow = 0, maxGap = 0, last = performance.now(), longTasks = [], sec = 0;
  let downAt = 0, downCell = null, tapLags = [];
  document.addEventListener('pointerdown', e => {
    downAt = performance.now();
    downCell = e.target.closest ? e.target.closest('.cell') : null;
  }, true);
  const board = document.getElementById('board');
  if (board) new MutationObserver(() => {
    if (downCell && (downCell.classList.contains('open') || downCell.classList.contains('flag'))) {
      if (downAt && tapLags.length < 20) {
        const lag = performance.now() - downAt;
        if (lag < 3000) tapLags.push(Math.round(lag));
      }
      downCell = null; downAt = 0;
    }
  }).observe(board, { attributes: true, subtree: true, attributeFilter: ['class'] });
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) longTasks.push(Math.round(e.duration));
    }).observe({ type: 'longtask', buffered: true });
  } catch (_) {}
  requestAnimationFrame(function tick(now) {
    const gap = now - last;
    last = now;
    frames++;
    if (gap > 50) { slow++; if (gap > maxGap) maxGap = gap; }
    requestAnimationFrame(tick);
  });

  const mark = n => {
    const e = performance.getEntriesByName(n)[0];
    return e ? Math.round(e.startTime) : '—';
  };
  const loadMs = () => Math.round(performance.getEntriesByType('navigation')[0]?.loadEventEnd || 0);
  setInterval(() => {
    sec++;
    const fps = Math.round(frames / sec);
    stat.textContent = `FPS ${fps} · >50мс ${slow} · макс кадр ${Math.round(maxGap)}мс · longTasks ${longTasks.length} · FCP ${mark('first-contentful-paint')}мс · load ${loadMs()}мс`;
    btn.onclick = () => {
      const text = `FPS=${fps} slowFrames=${slow} maxFrameGap=${Math.round(maxGap)}ms longTasks=[${longTasks.slice(0, 20).join(',')}] FCP=${mark('first-contentful-paint')}ms load=${loadMs()}ms resources=${performance.getEntriesByType('resource').length} audioPreload=${document.getElementById('bgMusic').preload} tapToOpen=[${tapLags.join(',')}] screen=${innerWidth}x${innerHeight} dpr=${devicePixelRatio} ua=${navigator.userAgent}`;
      navigator.clipboard.writeText(text).then(
        () => { btn.textContent = 'Скопировано'; },
        () => { btn.textContent = text; }
      );
    };
  }, 1000);
})();
