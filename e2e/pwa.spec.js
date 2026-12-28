// PWA checks over a real local HTTP server: manifest, service worker, offline reload.
const { test, expect } = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg'
};

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const file = path.join(root, rel);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

test('PWA: манифест, service worker и офлайн-перезагрузка', async ({ page, context }) => {
  const { server, port } = await startServer();
  try {
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await expect(page.locator('#board .cell')).toHaveCount(81);

    // Manifest is linked and describes installable standalone app with existing icons.
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestHref).toBe('manifest.webmanifest');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBeTruthy();
    const sizes = manifest.icons.map(i => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(manifest.icons.some(i => i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      expect(fs.existsSync(path.join(root, icon.src)), icon.src).toBe(true);
    }

    // Every file precached by sw.js exists on disk.
    const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    const precacheBlock = /const PRECACHE = \[([\s\S]*?)\];/.exec(swSource);
    expect(precacheBlock).toBeTruthy();
    const precache = [...precacheBlock[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    expect(precache.length).toBeGreaterThan(10);
    for (const rel of precache) {
      if (rel === './') continue;
      expect(fs.existsSync(path.join(root, rel)), 'missing precache file ' + rel).toBe(true);
    }

    // Service worker registers and becomes active with a controlled page.
    const swState = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
      }
      return { active: !!(reg.active), controller: !!navigator.serviceWorker.controller };
    });
    expect(swState.active).toBe(true);

    // Offline reload: the app shell and game still load and the board works.
    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('#board .cell')).toHaveCount(81);
      await page.locator('#board .cell').nth(40).click();
      await expect(page.locator('#board .cell.open').first()).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
    expect(errors).toEqual([]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
