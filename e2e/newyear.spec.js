// New Year theme: seasonal availability (Dec-Feb), permanent unlock via achievement,
// snow on the board, falling snowflakes and the snow on/off setting.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

const appUrl = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;
const WINTER = '2026-12-15T12:00:00';
const SUMMER = '2026-07-15T12:00:00';

// Freeze "now" for the page and optionally preload saved stats (e.g. earned achievement).
async function setup(page, iso, stats) {
  await page.addInitScript(({ iso, stats }) => {
    const RealDate = Date;
    const fixed = new RealDate(iso).getTime();
    class FakeDate extends RealDate {
      constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
      static now() { return fixed; }
    }
    window.Date = FakeDate;
    if (stats) {
      try { localStorage.setItem('sapper-plus-stats', JSON.stringify(stats)); } catch (_) {}
    }
  }, { iso, stats: stats || null });
}

const newYearBtn = page => page.locator('#appearanceBody button[data-theme="newyear"]');

test('зимой новогодняя тема доступна всем: снег на поле, снежинки и переключатель снега', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await setup(page, WINTER);
  await page.goto(appUrl);

  await page.locator('#appearanceBtn').click();
  await expect(page.locator('#appearanceOverlay')).toHaveClass(/show/);
  await expect(newYearBtn(page)).toBeEnabled();
  await expect(newYearBtn(page)).toContainText('Новогодняя');
  await expect(newYearBtn(page)).toContainText('❄');

  // Snow toggle is disabled while another theme is active.
  await expect(page.locator('#snowToggle')).toBeDisabled();

  await newYearBtn(page).click();
  await expect(page.locator('body')).toHaveClass(/theme-newyear/);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())).toBe('#0a1526');
  expect(await page.evaluate(() => localStorage.getItem('sapper-plus-theme'))).toBe('newyear');

  // Falling snow layer exists, is decorative and never intercepts clicks.
  await expect(page.locator('#snowLayer')).toHaveCount(1);
  expect(await page.locator('#snowLayer .snowflake').count()).toBeGreaterThan(10);
  expect(await page.locator('#snowLayer').getAttribute('aria-hidden')).toBe('true');
  expect(await page.locator('#snowLayer').evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');

  // Snow is dusted on closed cells of the field (theme CSS is active).
  expect(await page.locator('#board .cell').first().evaluate(el => getComputedStyle(el).backgroundImage)).toContain('gradient');

  // Snow checkbox is now available and checked; turning it off removes the layer and persists.
  await expect(page.locator('#snowToggle')).toBeEnabled();
  await expect(page.locator('#snowToggle')).toBeChecked();
  await page.locator('#snowToggle').click();
  await expect(page.locator('#snowToggle')).not.toBeChecked();
  await expect(page.locator('#snowLayer')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('sapper-plus-snow'))).toBe('0');
  await expect(page.locator('body')).toHaveClass(/theme-newyear/);

  // Reload: theme is kept, snow stays off.
  await page.reload();
  await expect(page.locator('body')).toHaveClass(/theme-newyear/);
  await expect(page.locator('#snowLayer')).toHaveCount(0);

  // Turn snow back on and check that "less motion" hides it visually via CSS.
  await page.locator('#appearanceBtn').click();
  await expect(page.locator('#snowToggle')).toBeEnabled();
  await expect(page.locator('#snowToggle')).not.toBeChecked();
  await page.locator('#snowToggle').click();
  await expect(page.locator('#snowLayer')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator('#reduceMotion').check();
  expect(await page.locator('#snowLayer').evaluate(el => getComputedStyle(el).display)).toBe('none');
  expect(errors).toEqual([]);
});

test('летом без достижения новогодняя тема заблокирована', async ({ page }) => {
  await setup(page, SUMMER);
  await page.goto(appUrl);
  await page.locator('#appearanceBtn').click();
  await expect(newYearBtn(page)).toBeDisabled();
  await expect(newYearBtn(page)).toContainText('🔒');
  expect(await newYearBtn(page).getAttribute('title')).toContain('зимой');
  await expect(page.locator('#snowToggle')).toBeDisabled();
  await expect(page.locator('body')).not.toHaveClass(/theme-newyear/);
  await expect(page.locator('#snowLayer')).toHaveCount(0);
});

test('летом достижение «Зимняя серия» открывает новогоднюю тему навсегда', async ({ page }) => {
  await setup(page, SUMMER, { achievements: { winter_daily_3: 1700000000000 } });
  await page.goto(appUrl);
  await page.locator('#appearanceBtn').click();
  await expect(newYearBtn(page)).toBeEnabled();
  await expect(newYearBtn(page)).not.toContainText('🔒');
  await newYearBtn(page).click();
  await expect(page.locator('body')).toHaveClass(/theme-newyear/);
  await expect(page.locator('#snowLayer')).toHaveCount(1);
  await expect(page.locator('#snowToggle')).toBeEnabled();
  await expect(page.locator('#snowToggle')).toBeChecked();
});
