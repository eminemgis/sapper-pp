// SaPper+ — informational panels: review, stats, achievements, appearance, trainer, challenges.
// Read-mostly views over Sapper.store; game-state operations are injected through init(ctx).
(function () {
  'use strict';
  const Sapper = window.Sapper;
  const C = Sapper.core, S = Sapper.store, p = Sapper.prefs;
  const { DIFFS, ACHIEVEMENTS, THEMES } = C;
  const $ = id => document.getElementById(id);
  let ctx = {};

  function applyTheme() {
    const stats = S.loadStats();
    if (!S.isThemeUnlocked(p.theme, stats)) {
      p.theme = 'default';
      S.savePrefs();
    }
    const theme = THEMES[p.theme] || THEMES.default;
    const keys = new Set();
    Object.values(THEMES).forEach(t => Object.keys(t.vars).forEach(k => keys.add(k)));
    keys.forEach(k => {
      if (theme.vars[k]) document.documentElement.style.setProperty(k, theme.vars[k]);
      else document.documentElement.style.removeProperty(k);
    });
    // Per-theme field effects are driven by a body class (`theme-<id>`).
    Object.keys(THEMES).forEach(id => document.body.classList.toggle('theme-' + id, p.theme === id));
    // New Year extras: snow-dusted cells and falling snowflakes (snow can be turned off separately).
    const newYear = p.theme === 'newyear';
    if (Sapper.snow) Sapper.snow.setEnabled(newYear && p.snow !== false);
  }

  function openReview() {
    if (!ctx.getReviewData()) { ctx.setStatus('Разбор доступен после проигрыша.'); return; }
    const body = $('reviewBody');
    body.textContent = '';
    const r = ctx.getReviewData();
    const coord = i => `стр. ${Math.floor(i / ctx.getCfg().w) + 1}, стлб. ${(i % ctx.getCfg().w) + 1}`;
    const pct = r.prob == null ? '—' : (r.exact ? '' : '≈') + Math.round(r.prob * 100) + '%';
    const p = document.createElement('p');
    p.textContent = `Ход ${r.move}: вы открыли мину (${coord(r.fatalIdx)}). По открытым цифрам вероятность мины в этой клетке была ${pct}.`;
    body.appendChild(p);
    const hp = document.createElement('p');
    hp.textContent = r.hint
      ? `В тот момент был гарантированный ход: ${r.hint.kind === 'safe' ? 'безопасная клетка' : 'мина'} — ${coord(r.hint.index)}. ${r.hint.reason}.`
      : 'Гарантированного хода по доступным цифрам не было — нужно было оценивать вероятности или открывать более безопасную клетку.';
    body.appendChild(hp);
    if (r.conflicts.length) {
      const cp = document.createElement('p');
      cp.textContent = `Флаги противоречили открытым цифрам: ${r.conflicts.length}. Такие клетки подсвечены на схеме.`;
      body.appendChild(cp);
    }
    const wrap = document.createElement('div');
    wrap.className = 'review-board-wrap';
    const grid = document.createElement('div');
    grid.className = 'review-board';
    grid.style.gridTemplateColumns = `repeat(${ctx.getCfg().w}, 20px)`;
    r.state.forEach((c, i) => {
      const el = document.createElement('div');
      el.className = 'review-cell';
      if (c.open && !c.mine) el.classList.add('open');
      if (c.flag) el.classList.add('flag');
      if (r.hint && r.hint.index === i) el.classList.add(r.hint.kind === 'safe' ? 'hint-safe' : 'hint-mine');
      if (r.conflicts.includes(i)) el.classList.add('conflict');
      if (i === r.fatalIdx) el.classList.add('fatal');
      el.textContent = i === r.fatalIdx ? '💣' :
        (r.hint && r.hint.index === i ? (r.hint.kind === 'safe' ? '✓' : '!') :
          (c.flag ? '⚑' : (c.open ? (c.adj || '') : '')));
      grid.appendChild(el);
    });
    wrap.appendChild(grid);
    body.appendChild(wrap);
    $('reviewOverlay').classList.add('show');
  }

  function openStats() {
    const s = S.loadStats();
    const rate = (w, g) => g ? Math.round(w / g * 100) + '%' : '—';
    const row = (name, v) => `<tr><td>${name}</td><td>${v.games}</td><td>${v.wins}</td><td>${rate(v.wins, v.games)}</td><td>${v.bestScore}</td>${v.bestTime !== undefined ? `<td>${C.fmtTime(v.bestTime)}</td>` : '<td>—</td>'}</tr>`;
    const dailyRec = s.daily.dates[C.dateKey()] || { games: 0, wins: 0, bestScore: 0 };
    const body = $('statsBody');
    body.innerHTML = `
      <p>Всего игр: <b>${s.games}</b> · побед: <b>${s.wins}</b> · текущая серия: <b>${s.currentStreak}</b> · лучшая серия: <b>${s.bestStreak}</b></p>
      <table class="stats-table"><thead><tr><th>Режим</th><th>Игр</th><th>Побед</th><th>Винрейт</th><th>Рекорд</th><th>Лучшее время</th></tr></thead><tbody>
        ${row('Лёгкий', s.classic.easy)}
        ${row('Средний', s.classic.mid)}
        ${row('Сложный', s.classic.hard)}
        ${row('Забег', s.run)}
        ${row('Сегодня', dailyRec)}
      </tbody></table>
      <p>Ежедневная серия: <b>${s.daily.streak}</b> (лучшая ${s.daily.bestStreak}) · рекорд дня: <b>${dailyRec.bestScore}</b></p>`;

    const calTitle = document.createElement('h3');
    calTitle.textContent = 'Ежедневное испытание — последние 14 дней';
    const cal = document.createElement('div');
    cal.className = 'daily-calendar';
    const today = new Date();
    for (let off = 13; off >= 0; off--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - off);
      const key = C.dateKey(d);
      const rec = s.daily.dates[key];
      const el = document.createElement('div');
      el.className = 'daily-day' + (off === 0 ? ' today' : '') + (rec ? (rec.wins ? ' won' : ' lost') : '') + (rec && rec.medal ? ' ' + rec.medal : '');
      const mark = rec ? (rec.medal === 'gold' ? '🥇' : rec.medal === 'silver' ? '🥈' : rec.wins ? '✓' : '✖') : '·';
      el.innerHTML = `<b>${d.getDate()}</b><span>${mark}</span><small>${rec ? rec.bestScore : ''}</small>`;
      el.title = key + (rec ? ` · игр: ${rec.games} · побед: ${rec.wins} · рекорд: ${rec.bestScore}` : ' · нет игр');
      cal.appendChild(el);
    }
    body.appendChild(calTitle);
    body.appendChild(cal);

    const recent = S.getRecentGames();
    if (recent.length) {
      const title = document.createElement('h3');
      title.textContent = 'Последние партии';
      const list = document.createElement('div');
      list.className = 'recent-list';
      recent.forEach(rec => {
        const item = document.createElement('div');
        item.className = 'recent-game';
        const info = document.createElement('div');
        const label = rec.daily ? `День ${rec.dateKey}` :
          (rec.mode === 'run' ? `Забег · раунд ${rec.round || 1}` : `Классика · ${DIFFS[rec.diff] ? DIFFS[rec.diff].name : rec.diff}`);
        const title = document.createElement('b'); title.textContent = label;
        const result = document.createElement('span'); result.textContent = `${rec.won ? 'Победа' : 'Поражение'} · ${rec.score} очков · ${C.fmtTime(rec.time)}`;
        const seedEl = document.createElement('small'); seedEl.textContent = rec.seed;
        info.appendChild(title); info.appendChild(result); info.appendChild(seedEl);
        const btn = document.createElement('button');
        btn.textContent = '↻ Повторить';
        btn.addEventListener('click', () => ctx.replayRecord(rec));
        item.appendChild(info);
        item.appendChild(btn);
        list.appendChild(item);
      });
      body.appendChild(title);
      body.appendChild(list);
    }

    $('statsOverlay').classList.add('show');
  }

  function openAchievements() {
    const s = S.loadStats();
    const unlocked = s.achievements || {};
    const done = ACHIEVEMENTS.filter(a => unlocked[a.id]).length;
    const body = $('achievementsBody');
    body.textContent = '';
    const title = document.createElement('h3');
    title.textContent = `Открыто ${done} из ${ACHIEVEMENTS.length}`;
    const bar = document.createElement('div');
    bar.className = 'achievement-progress';
    const fill = document.createElement('div');
    fill.style.width = (ACHIEVEMENTS.length ? Math.round(done / ACHIEVEMENTS.length * 100) : 0) + '%';
    bar.appendChild(fill);
    const grid = document.createElement('div');
    grid.className = 'achievement-grid';
    ACHIEVEMENTS.forEach(a => {
      const isUnlocked = !!unlocked[a.id];
      const current = Math.min(a.goal, Math.max(0, Number(a.value(s)) || 0));
      const card = document.createElement('div');
      card.className = 'achievement-card' + (isUnlocked ? ' unlocked' : '');
      card.innerHTML = `<span class="achievement-icon">${a.icon}</span><div><b>${a.name}</b><p>${a.desc}</p><small>${isUnlocked ? 'Получено' : current + ' / ' + a.goal}</small></div>`;
      grid.appendChild(card);
    });
    body.appendChild(title);
    body.appendChild(bar);
    body.appendChild(grid);
    $('achievementsOverlay').classList.add('show');
  }

  function openAppearance() {
    const s = S.loadStats();
    const body = $('appearanceBody');
    body.textContent = '';
    const title = document.createElement('h3');
    title.textContent = 'Тема поля';
    const grid = document.createElement('div');
    grid.className = 'theme-grid';
    Object.entries(THEMES).forEach(([id, theme]) => {
      const isUnlocked = S.isThemeUnlocked(id, s);
      const lockAchievement = ACHIEVEMENTS.find(a => a.id === theme.unlock);
      const seasonal = theme.season === 'winter';
      const unlockedByAchievement = !!(theme.unlock && s.achievements && s.achievements[theme.unlock]);
      const btn = document.createElement('button');
      btn.className = 'theme-btn' + (p.theme === id ? ' on' : '');
      btn.disabled = !isUnlocked;
      btn.dataset.theme = id;
      let label = (p.theme === id ? '✓ ' : '') + theme.name;
      if (!isUnlocked) label += ' 🔒';
      else if (seasonal && !unlockedByAchievement) label += ' ❄';
      btn.textContent = label;
      if (seasonal && !isUnlocked) {
        btn.title = 'Откроется за достижение «' + (lockAchievement ? lockAchievement.name : theme.unlock) + '» (или доступна всем зимой — декабрь, январь, февраль)';
      } else if (seasonal && !unlockedByAchievement) {
        btn.title = 'Зимой доступна всем. Навсегда откроется за достижение «' + (lockAchievement ? lockAchievement.name : theme.unlock) + '»';
      } else {
        btn.title = 'Применить тему';
      }
      if (theme.vars['--accent']) btn.style.borderColor = theme.vars['--accent'];
      btn.addEventListener('click', () => {
        p.theme = id;
        S.savePrefs();
        applyTheme();
        openAppearance();
      });
      grid.appendChild(btn);
    });
    body.appendChild(title);
    body.appendChild(grid);

    // Snow toggle belongs to the New Year theme: available only while that theme is active.
    const snowRow = document.createElement('label');
    snowRow.className = 'snow-toggle' + (p.theme === 'newyear' ? '' : ' disabled');
    snowRow.title = p.theme === 'newyear' ? 'Показывать падающие снежинки в новогодней теме' : 'Доступно при включённой теме «Новогодняя»';
    const snowInput = document.createElement('input');
    snowInput.type = 'checkbox';
    snowInput.id = 'snowToggle';
    snowInput.checked = p.snow !== false;
    snowInput.disabled = p.theme !== 'newyear';
    snowInput.addEventListener('change', () => {
      p.snow = !!snowInput.checked;
      S.savePrefs();
      applyTheme();
      openAppearance();
    });
    const snowText = document.createElement('span');
    snowText.textContent = ' ❄️ Снег в теме «Новогодняя»';
    snowRow.appendChild(snowInput);
    snowRow.appendChild(snowText);
    body.appendChild(snowRow);

    const note = document.createElement('p');
    note.textContent = 'Новые темы открываются за достижения. «Новогодняя» дополнительно доступна всем зимой (декабрь–февраль), а снег для неё можно выключить здесь. Масштаб поля, уменьшение анимаций и палитра для дальтоников — ниже в этом окне.';
    body.appendChild(note);

    if (S.isAdmin && S.isAdmin()) {
      const adminNote = document.createElement('p');
      adminNote.className = 'admin-note';
      adminNote.append('🛠 Админ-режим: открыты все темы (включён через ?admin=1). ');
      const off = document.createElement('button');
      off.type = 'button';
      off.id = 'adminOffBtn';
      off.textContent = 'Выключить';
      off.title = 'Вернуть обычную доступность тем по достижениям и сезону';
      off.addEventListener('click', () => {
        S.setAdmin(false);
        applyTheme();
        openAppearance();
      });
      adminNote.appendChild(off);
      body.appendChild(adminNote);
    }
    // The accessibility section is static markup in the same modal:
    // refresh its controls from the current preferences before showing it.
    if (ctx.refreshAccessibility) ctx.refreshAccessibility();
    $('appearanceOverlay').classList.add('show');
  }

  function renderTrainerPuzzle(item) {
    const body = $('trainerBody');
    body.textContent = '';
    const h = document.createElement('h3');
    h.textContent = 'Мини-задача';
    body.appendChild(h);
    const info = document.createElement('p');
    const coord = i => `стр. ${Math.floor(i / item.w) + 1}, стлб. ${(i % item.w) + 1}`;
    const hint = item.hint;
    info.textContent = hint
      ? `Найдите гарантированный ход: ${hint.kind === 'safe' ? 'безопасную клетку' : 'мину'}. Подсказка: ${hint.reason}.`
      : `Гарантированного хода не было. Выберите клетку, которую стоило открыть: ошибка была в ${coord(item.fatalIdx)} (риск ${item.prob == null ? 'неизвестен' : (item.exact ? '' : '≈') + Math.round(item.prob * 100) + '%'}).`;
    body.appendChild(info);

    const wrap = document.createElement('div');
    wrap.className = 'review-board-wrap';
    const grid = document.createElement('div');
    grid.className = 'review-board';
    grid.style.gridTemplateColumns = `repeat(${item.w}, 20px)`;
    const result = document.createElement('p');
    result.className = 'trainer-result';
    let solved = false;

    item.cells.forEach((c, i) => {
      const el = document.createElement('div');
      el.className = 'review-cell' + (c.open ? ' open' : '') + (!c.open ? ' closed' : '') + (c.flag ? ' flag' : '');
      if (c.open && !c.mine && c.count) { el.textContent = String(c.count); el.classList.add('n' + c.count); }
      if (c.flag) el.textContent = '⚑';
      if (!c.open && !c.flag) {
        el.classList.add('trainer-pick');
        el.addEventListener('click', () => {
          if (solved) return;
          const target = hint ? hint.index : item.fatalIdx;
          const ok = i === target;
          if (ok) {
            solved = true;
            el.classList.add(hint && hint.kind === 'mine' ? 'mine' : 'hint');
            result.textContent = hint
              ? `Верно. ${hint.kind === 'safe' ? 'Эта клетка безопасна' : 'Здесь мина'}: ${hint.reason}.`
              : 'Верно: это была более безопасная зона для анализа. В исходной партии в другой клетке была мина.';
            result.className = 'trainer-result ok';
          } else {
            el.classList.add('bad');
            result.textContent = i === item.fatalIdx
              ? `Это и была ошибка: здесь мина (риск ${item.prob == null ? 'неизвестен' : Math.round(item.prob * 100) + '%'}).`
              : 'Не этот ход. Подумайте, какая цифра даёт точный вывод.';
            result.className = 'trainer-result bad';
          }
        });
      }
      grid.appendChild(el);
    });
    wrap.appendChild(grid);
    body.appendChild(wrap);
    body.appendChild(result);

    const actions = document.createElement('div');
    actions.className = 'close-row';
    const back = document.createElement('button');
    back.textContent = '← К списку';
    back.addEventListener('click', openTrainer);
    const replay = document.createElement('button');
    replay.textContent = '↻ Открыть этот сид';
    replay.addEventListener('click', () => {
      ctx.replayRecord({ seed: item.seed, mode: item.mode, diff: item.diff, daily: item.mode === 'daily', dateKey: item.dateKey || '' });
      $('trainerOverlay').classList.remove('show');
    });
    actions.appendChild(back);
    actions.appendChild(replay);
    body.appendChild(actions);
  }

  function openTrainer() {
    const body = $('trainerBody');
    body.textContent = '';
    const items = S.getTrainerItems();
    const intro = document.createElement('p');
    intro.textContent = items.length
      ? 'Позиции сохраняются из проигрышей с разбором. Выберите задачу и найдите безопасный ход или мину.'
      : 'Пока пусто. Проиграйте партию и откройте разбор — позиция появится здесь автоматически.';
    body.appendChild(intro);
    if (!items.length) { $('trainerOverlay').classList.add('show'); return; }

    const list = document.createElement('div');
    list.className = 'recent-games';
    items.forEach(item => {
      const row = document.createElement('div');
      row.className = 'recent-game';
      const meta = document.createElement('div');
      meta.className = 'recent-meta';
      const label = item.mode === 'daily' ? `Ежедневное испытание ${item.dateKey || ''}` : (item.mode === 'run' ? `Забег, раунд ${item.round || '?'}` : `Классика · ${DIFFS[item.diff] ? DIFFS[item.diff].name : item.diff}`);
      const top = document.createElement('b');
      top.textContent = `Ход ${item.move} · ${label}`;
      const small = document.createElement('small');
      const hint = item.hint;
      small.textContent = hint
        ? `Был гарантированный ${hint.kind === 'safe' ? 'безопасный ход' : 'флаг'}`
        : `Ошибка: риск ${item.prob == null ? '—' : Math.round(item.prob * 100) + '%'}`;
      meta.appendChild(top);
      meta.appendChild(small);
      const trainBtn = document.createElement('button');
      trainBtn.textContent = 'Тренировать';
      trainBtn.addEventListener('click', () => renderTrainerPuzzle(item));
      const delBtn = document.createElement('button');
      delBtn.textContent = 'Удалить';
      delBtn.addEventListener('click', () => { S.removeTrainerItem(item.id); openTrainer(); });
      row.appendChild(meta);
      row.appendChild(trainBtn);
      row.appendChild(delBtn);
      list.appendChild(row);
    });
    body.appendChild(list);
    $('trainerOverlay').classList.add('show');
  }

  function openChallenges() {
    const body = $('challengeBody');
    body.textContent = '';
    const items = S.getChallenges();
    const intro = document.createElement('p');
    intro.textContent = 'Соревнование по сиду: отправьте ссылку-вызов с вашим результатом. Друг откроет то же поле и увидит сравнение. Здесь хранятся локальные вызовы по сидам.';
    body.appendChild(intro);

    const current = ctx.challengeMeta();
    const currentBox = document.createElement('div');
    currentBox.className = 'challenge-current';
    const curTitle = document.createElement('b');
    curTitle.textContent = 'Текущий сид';
    const curMeta = document.createElement('div');
    curMeta.className = 'small-note';
    curMeta.textContent = `${current.mode === 'daily' ? 'Ежедневное испытание ' + current.dateKey : (current.mode === 'run' ? 'Забег' : 'Классика · ' + (DIFFS[current.diff] ? DIFFS[current.diff].name : current.diff))} · сид ${current.seed}`;
    const curRow = document.createElement('div');
    curRow.className = 'close-row';
    const copyBtn = document.createElement('button');
    copyBtn.className = 'primary';
    copyBtn.textContent = ctx.getLastResult() ? 'Скопировать вызов с моим результатом' : 'Скопировать ссылку на этот сид';
    copyBtn.addEventListener('click', () => ctx.copyChallengeLink());
    curRow.appendChild(copyBtn);
    currentBox.appendChild(curTitle);
    currentBox.appendChild(curMeta);
    currentBox.appendChild(curRow);
    const active = ctx.getActiveChallenge();
    if (active && active.challenger) {
      const cmp = document.createElement('p');
      cmp.textContent = 'Активный вызов: ' + ctx.challengeResultText(active.challenger, active) + ctx.challengeSummaryText();
      currentBox.appendChild(cmp);
    }
    body.appendChild(currentBox);

    if (!items.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Пока нет сохранённых вызовов. Откройте ссылку с результатом или скопируйте свой вызов.';
      body.appendChild(empty);
      $('challengeOverlay').classList.add('show');
      return;
    }

    const list = document.createElement('div');
    list.className = 'recent-games';
    items.forEach(item => {
      const row = document.createElement('div');
      row.className = 'recent-game';
      const meta = document.createElement('div');
      meta.className = 'recent-meta';
      const label = item.mode === 'daily' ? `Ежедневное испытание ${item.dateKey || ''}` : (item.mode === 'run' ? 'Забег' : `Классика · ${DIFFS[item.diff] ? DIFFS[item.diff].name : item.diff}`);
      const top = document.createElement('b');
      top.textContent = `${label} · сид ${item.seed}`;
      const small = document.createElement('small');
      const ch = item.challenger;
      const mine = item.mine;
      const cmp = (ch && mine) ? S.compareChallengeResult(mine, ch) : 0;
      const verdict = !ch ? 'Нет результата соперника' : !mine ? 'Ваш результат ещё не записан' : (cmp > 0 ? 'Вы впереди' : cmp < 0 ? 'Лидирует вызов' : 'Ничья');
      small.textContent = `Соперник: ${ch ? `${ch.score} / ${C.fmtTime(ch.time)}${ch.won ? '' : ' (проигр.)'}` : '—'} · Вы: ${mine ? `${mine.score} / ${C.fmtTime(mine.time)}${mine.won ? '' : ' (проигр.)'}` : '—'} · ${verdict}`;
      meta.appendChild(top);
      meta.appendChild(small);

      const playBtn = document.createElement('button');
      playBtn.textContent = 'Играть';
      playBtn.addEventListener('click', () => {
        ctx.replayRecord({ seed: item.seed, mode: item.mode, diff: item.diff, daily: item.mode === 'daily', dateKey: item.dateKey || '' });
        if (item.challenger) {
          ctx.setActiveChallenge({ seed: item.seed, mode: item.mode, diff: item.diff, dateKey: item.dateKey || '', challenger: item.challenger });
          ctx.setStatus('Вызов: ' + ctx.challengeResultText(item.challenger, item) + ' · играйте на этом же сиде.', 'win');
        }
        $('challengeOverlay').classList.remove('show');
      });
      const copy = document.createElement('button');
      copy.textContent = 'Ссылка';
      copy.addEventListener('click', async () => {
        const u = new URL(location.href);
        u.searchParams.set('seed', item.seed);
        u.searchParams.set('mode', item.mode === 'daily' ? 'classic' : item.mode);
        if (item.mode !== 'run') u.searchParams.set('diff', item.diff || 'easy');
        if (item.mode === 'daily') { u.searchParams.set('daily', '1'); u.searchParams.set('diff', item.diff || 'easy'); }
        if (item.challenger) {
          u.searchParams.set('cw', item.challenger.won ? '1' : '0');
          u.searchParams.set('cs', String(Number(item.challenger.score) || 0));
          u.searchParams.set('ct', String(Number(item.challenger.time) || 0));
          u.searchParams.set('res', ctx.challengeResultText(item.challenger, item));
        }
        await ctx.copyToClipboard(u.toString(), 'Ссылка на вызов скопирована.');
      });
      row.appendChild(meta);
      row.appendChild(playBtn);
      row.appendChild(copy);
      list.appendChild(row);
    });
    body.appendChild(list);
    $('challengeOverlay').classList.add('show');
  }


  function init(deps) { ctx = deps || {}; }

  Sapper.panels = { init, applyTheme, openReview, openStats, openAchievements, openAppearance, openTrainer, openChallenges };
})();
