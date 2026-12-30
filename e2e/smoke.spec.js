// Smoke e2e: the game must work from file:// without a build step.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

const root = path.resolve(__dirname, '..');
const url = file => pathToFileURL(path.join(root, file)).href;

function trackErrors(page) {
  const errors = [];
  page.on('pageerror', err => errors.push('pageerror: ' + err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
  return errors;
}

test('tests.html: все регрессионные тесты проходят', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('tests.html'));
  const summary = page.locator('#summary');
  await expect(summary).toHaveClass(/ok/, { timeout: 15000 });
  await expect(summary).toContainText(/(\d+)\/\1 тестов пройдено/);
  const failed = await page.locator('#list .t.fail').count();
  expect(failed).toBe(0);
  expect(errors).toEqual([]);
});

test('index.html: загружается с file://, поле 9×9 и первый клик безопасен', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('index.html'));
  const cells = page.locator('#board .cell');
  await expect(cells).toHaveCount(81);
  await expect(page.locator('#scoreVal')).toHaveText('0');

  // First click is always safe: the clicked cell opens and no mine is revealed.
  const target = cells.nth(40);
  await target.click();
  await expect(target).toHaveClass(/\bopen\b/);
  await expect(page.locator('#board .cell.open').first()).toBeVisible();
  expect(await page.locator('#board .cell.mine').count()).toBe(0);
  expect(errors).toEqual([]);
});

test('index.html: сложности, режимы и основные модалки работают', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('index.html'));

  // Difficulty: 16x16 and back to 9x9.
  await page.locator('#difficulty button[data-diff="mid"]').click();
  await expect(page.locator('#board .cell')).toHaveCount(256);
  await page.keyboard.press('1');
  await expect(page.locator('#board .cell')).toHaveCount(81);

  // Help modal opens via H and closes via its primary button.
  await page.keyboard.press('h');
  await expect(page.locator('#helpOverlay')).toHaveClass(/show/);
  await page.locator('#closeHelp').click();
  await expect(page.locator('#helpOverlay')).not.toHaveClass(/show/);

  // Frequently used actions are quick buttons on the main screen: one click, no menu.
  for (const [btn, overlay, close] of [
    ['#statsQuickBtn', '#statsOverlay', '#statsClose'],
    ['#achievementsQuickBtn', '#achievementsOverlay', '#achievementsClose'],
    ['#appearanceQuickBtn', '#appearanceOverlay', '#appearanceClose'],
    ['#coopQuickBtn', '#coopOverlay', '#coopClose'],
    ['#cloudQuickBtn', '#cloudOverlay', '#cloudClose']
  ]) {
    await page.locator(btn).click();
    await expect(page.locator(overlay)).toHaveClass(/show/);
    await page.locator(close).click();
    await expect(page.locator(overlay)).not.toHaveClass(/show/);
  }

  // Rare panels live in the menu; opening one closes the menu (no stacked dialogs).
  for (const [btn, overlay, close] of [
    ['#challengeBtn', '#challengeOverlay', '#challengeClose'],
    ['#trainerBtn', '#trainerOverlay', '#trainerClose'],
    ['#leaderboardBtn', '#leaderboardOverlay', '#leaderboardClose']
  ]) {
    await page.locator('#menuBtn').click();
    await expect(page.locator('#menuOverlay')).toHaveClass(/show/);
    await page.locator(btn).click();
    await expect(page.locator('#menuOverlay')).not.toHaveClass(/show/);
    await expect(page.locator(overlay)).toHaveClass(/show/);
    await page.locator(close).click();
    await expect(page.locator(overlay)).not.toHaveClass(/show/);
  }

  // Run mode starts round 1 on 9x9.
  await page.locator('#modeSeg button[data-mode="run"]').click();
  await expect(page.locator('#roundBadge')).toBeVisible();
  await expect(page.locator('#roundVal')).toHaveText('1/10');
  await expect(page.locator('#board .cell')).toHaveCount(81);
  expect(errors).toEqual([]);
});

test('index.html: подсказки, обучение и разбор включаются без ошибок', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('index.html'));
  await page.locator('#board .cell').nth(40).click();
  await page.locator('#trainToggle').check();
  await page.locator('#hintToggle').check();
  await page.locator('#board .cell').nth(0).hover();
  await page.locator('#hintBtn').click();
  // Either a hint is found or the status explains that there is no guaranteed move.
  await expect(page.locator('#status')).toContainText(/Подсказ|гарантированн|Безопасн|Мина/);
  expect(errors).toEqual([]);
});

test('index.html: клавиатура — стрелки двигают курсор и фокус, Space открывает клетку, Enter нажимает кнопку', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('index.html'));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const cursorIdx = await page.evaluate(() => {
    const c = document.querySelector('#board .cell.cursor');
    return c ? Number(c.dataset.i) : -1;
  });
  expect(cursorIdx).toBe(42); // center 40 + 2
  expect(await page.evaluate(() => Number(document.activeElement && document.activeElement.dataset.i))).toBe(42);

  // Space on the focused board cell opens exactly the cursor cell.
  await page.keyboard.press('Space');
  await expect(page.locator('#board .cell[data-i="42"]')).toHaveClass(/\bopen\b/);

  // Difficulty hotkey still works while a board cell has focus.
  await page.keyboard.press('2');
  await expect(page.locator('#board .cell')).toHaveCount(256);

  // A quick action focused by keyboard is activated by Enter natively.
  await page.locator('#statsQuickBtn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#statsOverlay')).toHaveClass(/show/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#statsOverlay')).not.toHaveClass(/show/);
  expect(errors).toEqual([]);
});

test('звук и плеер на главном экране: на десктопе видны сразу, на мобилке раскрываются кнопкой', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('index.html'));

  // Desktop: the music player and sound effects are visible in the header right away.
  await expect(page.locator('#topExtras')).toBeVisible();
  await expect(page.locator('#musicBtn')).toBeVisible();
  await expect(page.locator('#soundBtn')).toBeVisible();
  await expect(page.locator('#audioToggle')).toBeHidden();

  // Mobile: a "Звук" button expands the same player under the header buttons.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#topExtras')).toBeHidden();
  await expect(page.locator('#audioToggle')).toBeVisible();
  await page.locator('#audioToggle').click();
  await expect(page.locator('#topExtras')).toBeVisible();
  await expect(page.locator('#audioToggle')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#audioToggle').click();
  await expect(page.locator('#topExtras')).toBeHidden();
  await expect(page.locator('#audioToggle')).toHaveAttribute('aria-expanded', 'false');
  expect(errors).toEqual([]);
});

test('ссылка-вызов: сид и результат открывают то же поле и показывают сравнение', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('index.html') + '?seed=challenge-seed&mode=classic&diff=easy&res=test&cw=1&cs=123&ct=45');
  await expect(page.locator('#seedInput')).toHaveValue('challenge-seed');
  await expect(page.locator('#status')).toContainText('Соперник');
  await page.locator('#menuBtn').click();
  await page.locator('#challengeBtn').click();
  await expect(page.locator('#challengeOverlay')).toHaveClass(/show/);
  await expect(page.locator('#challengeBody')).toContainText('challenge-seed');
  await expect(page.locator('#challengeBody')).toContainText('123');
  expect(errors).toEqual([]);
});

test('меню и быстрые действия: плоская навигация, ежедневный режим, настройки и продолжение забега', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('index.html'));

  // Frequently used actions are quick buttons on the main screen, not hidden in the menu.
  for (const id of ['coopQuickBtn', 'cloudQuickBtn', 'statsQuickBtn', 'achievementsQuickBtn', 'appearanceQuickBtn', 'shareQuickBtn']) {
    await expect(page.locator('#' + id)).toBeVisible();
  }
  await expect(page.locator('#reduceMotion')).toBeHidden();

  // The menu keeps only rare items, in two groups.
  await page.locator('#menuBtn').click();
  await expect(page.locator('#menuOverlay')).toHaveClass(/show/);
  await expect(page.locator('#menuOverlay .menu-group-title')).toHaveText(['Дополнительно', 'Поделиться и сид']);
  await expect(page.locator('#dailyBtn')).toHaveCount(0);
  await expect(page.locator('#coopBtn')).toHaveCount(0);
  await expect(page.locator('#cloudBtn')).toHaveCount(0);

  // Opening a menu item closes the menu: one dialog at a time.
  await page.locator('#trainerBtn').click();
  await expect(page.locator('#menuOverlay')).not.toHaveClass(/show/);
  await expect(page.locator('#trainerOverlay')).toHaveClass(/show/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#trainerOverlay')).not.toHaveClass(/show/);
  await expect(page.locator('#menuOverlay')).not.toHaveClass(/show/);

  // Daily challenge is a first-class mode segment; difficulty is fixed by the date.
  await page.locator('#modeSeg button[data-mode="daily"]').click();
  await expect(page.locator('#modeSeg button[data-mode="daily"]')).toHaveClass(/on/);
  await expect(page.locator('#difficulty')).toBeHidden();
  await expect(page.locator('#status')).toContainText('Ежедневное испытание');

  // Settings modal opens from the quick action and contains accessibility controls.
  await page.locator('#appearanceQuickBtn').click();
  await expect(page.locator('#appearanceOverlay')).toHaveClass(/show/);
  await expect(page.locator('#appearanceOverlay #cellScale')).toBeVisible();
  await expect(page.locator('#appearanceOverlay #reduceMotion')).toBeVisible();
  await expect(page.locator('#appearanceOverlay #topExtras')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#appearanceOverlay')).not.toHaveClass(/show/);
  await expect(page.locator('#menuOverlay')).not.toHaveClass(/show/);

  // Unfinished run shows a resume banner instead of hiding in the menu.
  await page.locator('#modeSeg button[data-mode="run"]').click();
  await page.locator('#board .cell').nth(40).click();
  await expect.poll(() => page.evaluate(() => !!localStorage.getItem('sapper-plus-run-snapshot'))).toBe(true);
  await page.locator('#modeSeg button[data-mode="classic"]').click();
  await expect(page.locator('#resumeBanner')).toBeVisible();
  await expect(page.locator('#resumeInfo')).toContainText('Раунд 1/10');
  await page.locator('#resumeBtn').click();
  await expect(page.locator('#roundBadge')).toBeVisible();
  await expect(page.locator('#resumeBanner')).toBeHidden();
  expect(errors).toEqual([]);
});
