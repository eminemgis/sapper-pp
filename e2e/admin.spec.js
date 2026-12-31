// Admin mode: ?admin=1 unlocks every theme locally (persisted), ?admin=0 turns it off.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

const appUrl = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;
const SUMMER = '2026-07-15T12:00:00';

async function freezeSummer(page) {
  await page.addInitScript(iso => {
    const RealDate = Date;
    const fixed = new RealDate(iso).getTime();
    class FakeDate extends RealDate {
      constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
      static now() { return fixed; }
    }
    window.Date = FakeDate;
  }, SUMMER);
}

test('админ-режим ?admin=1 открывает все темы и запоминается, ?admin=0 / кнопка выключают', async ({ page }) => {
  test.setTimeout(120000); // several page loads in one scenario
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await freezeSummer(page);

  // Normally in summer all achievement themes (and New Year) are locked.
  await page.goto(appUrl);
  await page.locator('#appearanceQuickBtn').click();
  await expect(page.locator('#appearanceBody .theme-btn:not([data-theme="default"])')).toHaveCount(5);
  expect(await page.locator('#appearanceBody .theme-btn:enabled').count()).toBe(1);
  await page.keyboard.press('Escape');

  // Visiting with ?admin=1 unlocks everything and opens the appearance panel.
  // (On http(s) the admin query is also stripped from the address bar; file:// may keep it.)
  await page.goto(appUrl + '?admin=1');
  await expect(page.locator('#appearanceOverlay')).toHaveClass(/show/);
  await expect(page.locator('.admin-note')).toBeVisible();
  await expect(page.locator('.admin-note')).toContainText('Админ-режим');
  expect(await page.locator('#appearanceBody .theme-btn:enabled').count()).toBe(6);
  expect(await page.evaluate(() => localStorage.getItem('sapper-plus-admin'))).toBe('1');

  await page.locator('#appearanceBody button[data-theme="gold"]').click();
  await expect(page.locator('body')).toHaveClass(/theme-gold/);
  expect(await page.evaluate(() => localStorage.getItem('sapper-plus-theme'))).toBe('gold');

  // The flag persists: clean URL keeps the unlocked theme on reload.
  await page.goto(appUrl);
  await expect(page.locator('body')).toHaveClass(/theme-gold/);
  await expect(page.locator('#appearanceOverlay')).not.toHaveClass(/show/);
  await page.locator('#appearanceQuickBtn').click();
  await expect(page.locator('.admin-note')).toBeVisible();
  expect(await page.locator('#appearanceBody .theme-btn:enabled').count()).toBe(6);

  // Turning admin mode off restores normal rules: the locked gold theme resets to default.
  await page.locator('#adminOffBtn').click();
  await expect(page.locator('body')).toHaveClass(/theme-default/);
  await expect(page.locator('body')).not.toHaveClass(/theme-gold/);
  await expect(page.locator('.admin-note')).toHaveCount(0);
  expect(await page.locator('#appearanceBody .theme-btn:enabled').count()).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('sapper-plus-admin'))).toBe(null);
  expect(await page.evaluate(() => localStorage.getItem('sapper-plus-theme'))).toBe('default');

  // ?admin=0 disables the flag explicitly.
  await page.goto(appUrl + '?admin=1');
  await expect(page.locator('.admin-note')).toBeVisible();
  await page.goto(appUrl + '?admin=0');
  await expect(page.locator('#appearanceOverlay')).not.toHaveClass(/show/);
  expect(await page.evaluate(() => localStorage.getItem('sapper-plus-admin'))).toBe(null);
  expect(errors).toEqual([]);
});
