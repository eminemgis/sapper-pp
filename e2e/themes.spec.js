// Field themes: every palette styles cells; emerald & amethyst closed cells twinkle in corners.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

const appUrl = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;
const SUMMER = '2026-07-15T12:00:00';
const WINTER = '2026-12-15T12:00:00';

async function setup(page, iso, achievements) {
  await page.addInitScript(({ iso, achievements }) => {
    const RealDate = Date;
    const fixed = new RealDate(iso).getTime();
    class FakeDate extends RealDate {
      constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
      static now() { return fixed; }
    }
    window.Date = FakeDate;
    if (achievements) {
      try { localStorage.setItem('sapper-plus-stats', JSON.stringify({ achievements })); } catch (_) {}
    }
  }, { iso, achievements: achievements || null });
}

const ALL_ACHIEVEMENTS = { first_win: 1, streak_3: 1, treasures_10: 1, perfect_5: 1, winter_daily_3: 1 };
const THEME_CLASSES = ['theme-default', 'theme-emerald', 'theme-sunset', 'theme-violet', 'theme-gold', 'theme-newyear'];

test('все темы оформляют поле; изумрудная и аметистовая мерцают по углам', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await setup(page, SUMMER, ALL_ACHIEVEMENTS);
  await page.goto(appUrl);

  const ownClassOnly = async id => {
    const classes = await page.evaluate(() => document.body.className.split(/\s+/).filter(c => c.startsWith('theme-')));
    expect(classes).toEqual(['theme-' + id]);
  };

  for (const id of ['emerald', 'violet', 'sunset', 'gold']) {
    await page.locator('#appearanceBtn').click();
    const btn = page.locator(`#appearanceBody button[data-theme="${id}"]`);
    await expect(btn).toBeEnabled();
    await btn.click();
    await ownClassOnly(id);
    await expect(page.locator('#snowLayer')).toHaveCount(0);
    await page.keyboard.press('Escape');

    const cell = page.locator('#board .cell:not(.open)').first();
    const info = await cell.evaluate(el => {
      const cs = getComputedStyle(el);
      const after = getComputedStyle(el, '::after');
      return {
        bg: cs.backgroundImage, overflow: cs.overflow,
        afterContent: after.content, afterAnim: after.animationName, afterBg: after.backgroundImage
      };
    });
    expect(info.bg, id + ' cell background').toContain('gradient');
    if (id === 'emerald' || id === 'violet') {
      expect(info.afterContent, id + ' ::after').not.toBe('none');
      expect(info.afterAnim, id + ' ::after animation').toBe('cornerShimmer');
    } else if (id === 'gold') {
      // Stars: a glyph pseudo-element that twinkles.
      expect(info.afterContent, 'gold star glyph').not.toBe('none');
      expect(info.afterContent.replace(/["']/g, '').trim().length, 'gold star glyph non-empty').toBeGreaterThan(0);
      expect(info.afterAnim, 'gold star animation').toBe('starTwinkle');
    } else if (id === 'sunset') {
      // Sea glint: a gradient band drifting inside clipped closed cells.
      expect(info.afterContent).toBe('""');
      expect(info.afterAnim, 'sunset glint animation').toBe('seaGlint');
      expect(info.afterBg, 'sunset glint gradient').toContain('gradient');
      expect(info.overflow, 'sunset cells clip the drifting band').toBe('hidden');
    }
  }
  expect(errors).toEqual([]);
});

test('переключение с новогодней темы снимает снег и мерцание; reduce-motion отключает мерцание', async ({ page }) => {
  await setup(page, WINTER, ALL_ACHIEVEMENTS);
  await page.goto(appUrl);
  await page.locator('#appearanceBtn').click();
  await page.locator('#appearanceBody button[data-theme="newyear"]').click();
  await expect(page.locator('#snowLayer')).toHaveCount(1);

  await page.locator('#appearanceBody button[data-theme="emerald"]').click();
  await expect(page.locator('#snowLayer')).toHaveCount(0);
  const bodyClasses = await page.evaluate(() => document.body.className.split(/\s+/).filter(c => c.startsWith('theme-')));
  expect(bodyClasses).toEqual(['theme-emerald']);
  const animBefore = await page.locator('#board .cell:not(.open)').first().evaluate(el => getComputedStyle(el, '::after').animationName);
  expect(animBefore).toBe('cornerShimmer');

  await page.keyboard.press('Escape');
  await page.locator('#reduceMotion').check();
  const animAfter = await page.locator('#board .cell:not(.open)').first().evaluate(el => ({
    anim: getComputedStyle(el, '::after').animationName,
    opacity: getComputedStyle(el, '::after').opacity
  }));
  expect(animAfter.anim).toBe('none');
  expect(animAfter.opacity).toBe('0');
});
