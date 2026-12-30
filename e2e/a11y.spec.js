// Accessibility smoke tests: dialogs trap focus, close on Escape and restore focus.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

const appUrl = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;

test('модалки: role=dialog, фокус внутри, Tab не выходит наружу, Escape закрывает и возвращает фокус', async ({ page }) => {
  await page.goto(appUrl);

  // Every overlay is marked up as a modal dialog with an accessible name.
  const dialogs = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.overlay')).map(el => ({
      id: el.id,
      role: el.getAttribute('role'),
      modal: el.getAttribute('aria-modal'),
      labelledby: el.getAttribute('aria-labelledby')
    }))
  );
  expect(dialogs.length).toBeGreaterThanOrEqual(10);
  for (const d of dialogs) {
    expect(d.role, d.id).toBe('dialog');
    expect(d.modal, d.id).toBe('true');
    expect(await page.locator('#' + d.labelledby).count(), d.id + ' label').toBe(1);
  }

  // Open Stats with the keyboard from its quick action.
  await page.locator('#statsQuickBtn').focus();
  await page.keyboard.press('Enter');
  const stats = page.locator('#statsOverlay');
  await expect(stats).toHaveClass(/show/);

  // Background is inert and focus moved into the dialog.
  await expect(page.locator('.app')).toHaveAttribute('inert', '');
  await expect.poll(() => page.evaluate(() => document.getElementById('statsOverlay').contains(document.activeElement))).toBe(true);

  // Tab / Shift+Tab cycle inside the dialog only.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
    expect(await page.evaluate(() => document.getElementById('statsOverlay').contains(document.activeElement))).toBe(true);
  }

  // Escape closes the dialog and restores focus to the quick action.
  await page.keyboard.press('Escape');
  await expect(stats).not.toHaveClass(/show/);
  await expect(page.locator('.app')).not.toHaveAttribute('inert', '');
  await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.id)).toBe('statsQuickBtn');

  // Flat navigation: a menu item closes the menu before opening its panel.
  await page.locator('#menuBtn').click();
  await expect(page.locator('#menuOverlay')).toHaveClass(/show/);
  await page.locator('#challengeBtn').click();
  await expect(page.locator('#menuOverlay')).not.toHaveClass(/show/);
  await expect(page.locator('#challengeOverlay')).toHaveClass(/show/);
  expect(await page.locator('.overlay.show').count()).toBe(1);
  await expect.poll(() => page.evaluate(() => document.getElementById('challengeOverlay').contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#challengeOverlay')).not.toHaveClass(/show/);
  await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.id)).toBe('menuBtn');

  // Game hotkeys do not leak through an open dialog.
  await page.keyboard.press('h');
  await expect(page.locator('#helpOverlay')).toHaveClass(/show/);
  await page.keyboard.press('2');
  await expect(page.locator('#helpOverlay')).toHaveClass(/show/);
  expect(await page.locator('#board .cell').count()).toBe(81);
  // Escape while focus is inside a dialog input/button is handled in capture phase.
  await page.keyboard.press('Escape');
  await expect(page.locator('#helpOverlay')).not.toHaveClass(/show/);

  // Backdrop click still closes.
  await page.locator('#achievementsQuickBtn').click();
  await expect(page.locator('#achievementsOverlay')).toHaveClass(/show/);
  await page.locator('#achievementsOverlay').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('#achievementsOverlay')).not.toHaveClass(/show/);
});
