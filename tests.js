// Browser regression tests for SaPper+ pure modules. No build step, no dependencies.
(function () {
  'use strict';
  const C = window.Sapper.core, S = window.Sapper.store, V = window.Sapper.solver;
  const tests = [];
  function test(name, fn) { tests.push({ name, fn }); }
  function eq(a, b, msg) {
    if (a !== b) throw new Error((msg || 'values differ') + `: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
  }
  function near(a, b, msg) {
    if (Math.abs(a - b) > 1e-9) throw new Error((msg || 'values differ') + `: ${a} !== ${b}`);
  }
  function ok(v, msg) { if (!v) throw new Error(msg || 'expected truthy'); }

  test('сид: одинаковый сид даёт одинаковую последовательность', () => {
    C.setSeed('regression-seed');
    const a = Array.from({ length: 12 }, C.rand);
    C.setSeed('regression-seed');
    const b = Array.from({ length: 12 }, C.rand);
    eq(JSON.stringify(a), JSON.stringify(b));
    C.setSeed('other-seed');
    ok(JSON.stringify(Array.from({ length: 12 }, C.rand)) !== JSON.stringify(a));
  });

  test('сид: генерация не использует Math.random', () => {
    const orig = Math.random;
    Math.random = () => { throw new Error('Math.random used in seeded generation'); };
    try {
      C.setSeed('fixed');
      const a = C.generateBoard('fixed', 9, 9, 10, 40);
      const b = C.generateBoard('fixed', 9, 9, 10, 40);
      eq(JSON.stringify([...a.mines]), JSON.stringify([...b.mines]));
      eq(JSON.stringify([...a.treasures]), JSON.stringify([...b.treasures]));
      eq(a.mines.size, 10);
    } finally { Math.random = orig; }
  });

  test('генерация: первый клик и его 3x3 безопасны', () => {
    const board = C.generateBoard('safe-first', 9, 9, 10, 40);
    C.neighbors(40, 9, 9).concat([40]).forEach(i => ok(!board.mines.has(i), 'mine near first click: ' + i));
    board.mines.forEach(i => eq(board.adj[i], 0, 'opened mine adj'));
  });

  test('обучение: область 3x3 включает выбранную клетку', () => {
    const area = C.trainingArea(40, 9, 9);
    eq(area.length, 9);
    eq(area[0], 40, 'selected cell must be first');
    C.neighbors(40, 9, 9).forEach(n => ok(area.includes(n)));
    const corner = C.trainingArea(0, 3, 3);
    eq(JSON.stringify(corner.slice().sort((a, b) => a - b)), JSON.stringify([0, 1, 3, 4]));
  });

  test('issue #1: ошибочный флаг не делает реальную мину 0%', () => {
    const cells = [
      { open: true, mine: false, adj: 1, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: true,  defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' }
    ];
    const probs = V.calcProbabilities({ cells, w: 2, h: 2, mines: 1, started: true });
    near(probs[1], 1 / 3, 'flagged safe cell');
    near(probs[2], 1 / 3, 'real mine must not be 0%');
    near(probs[3], 1 / 3);
  });

  test('сканер — достоверный факт, флаг — нет', () => {
    const cells = [
      { open: true, mine: false, adj: 2, flag: false, defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: 'mine' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: 'safe' }
    ];
    const probs = V.calcProbabilities({ cells, w: 3, h: 1, mines: 1, started: true });
    eq(probs[1], 1, 'scanned mine');
    eq(probs[2], 0, 'scanned safe');
  });

  test('нулевая цифра ограничивает соседей (вероятности и подсказки)', () => {
    const cells = [
      { open: true,  mine: false, adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: '' }
    ];
    const probs = V.calcProbabilities({ cells, w: 3, h: 1, mines: 1, started: true });
    eq(probs[1], 0, 'neighbor of 0 must be 0%');
    eq(probs[2], 1, 'last mine must be 100%');
    const h = V.findGuaranteed({ cells, w: 3, h: 1, started: true, ended: false });
    ok(h && h.index === 1 && h.kind === 'safe' && h.sourceIdx === 0, 'guaranteed safe from zero');
    const r = V.explain({ cells, w: 3, h: 1, i: 1 });
    ok(r && r.kind === 'safe' && r.sourceIdx === 0, 'explanation from zero');
    cells[1].flag = true;
    const bad = V.findConflicts({ cells, w: 3, h: 1, started: true, ended: false });
    ok(bad.has(0) && bad.has(1), 'flag next to 0 must be a conflict');
  });

  test('общее число мин учитывается для клеток вне ограничений', () => {
    const cells = [
      { open: true,  mine: false, adj: 1, flag: false, defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' }
    ];
    const probs = V.calcProbabilities({ cells, w: 4, h: 1, mines: 1, started: true });
    eq(probs[1], 1);
    eq(probs[2], 0, 'all mines already accounted for');
    eq(probs[3], 0, 'all mines already accounted for');
  });

  test('детерминированный выбор из списка', () => {
    const list = [1, 2, 3, 4, 5];
    const a = C.rngFor('choice-test'), b = C.rngFor('choice-test');
    const x = Array.from({ length: 20 }, () => C.choice(list, a));
    const y = Array.from({ length: 20 }, () => C.choice(list, b));
    eq(JSON.stringify(x), JSON.stringify(y));
  });

  test('разбор партии: показывает упущенный безопасный ход', () => {
    const board = { mines: new Set([3]), adj: [0, 0, 1, 0] };
    const review = V.reviewMistake({
      board, w: 4, h: 1, mines: 1,
      history: [
        { k: 'open', i: 0, opened: [0] },
        { k: 'open', i: 2, opened: [2] },
        { k: 'open', i: 3, fatal: 3 }
      ],
      fatalIdx: 3
    });
    ok(review, 'review must exist');
    eq(review.prob, 1, 'fatal cell was a guaranteed mine');
    eq(review.move, 3);
    ok(review.hint && review.hint.kind === 'safe' && review.hint.index === 1, 'safe cell 1 was available');
  });

  test('подсказка: цифра с известными минами → безопасная клетка', () => {
    const cells = [
      { open: true,  mine: false, adj: 1, flag: false, defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: 'mine' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' }
    ];
    const h = V.findGuaranteed({ cells, w: 2, h: 2, started: true, ended: false });
    ok(h && h.index === 2 && h.kind === 'safe', 'expected safe cell 2');
  });

  test('подсказка: все неизвестные — мины', () => {
    const cells = [
      { open: true, mine: false, adj: 2, flag: false, defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: '' }
    ];
    const h = V.findGuaranteed({ cells, w: 3, h: 1, started: true, ended: false });
    ok(h && h.kind === 'mine', 'expected mine hint');
  });

  test('подсказка не показывает уже отмеченные флагом клетки', () => {
    const cells = [
      { open: true,  mine: false, adj: 1, flag: false, defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: 'mine' },
      { open: false, mine: false, adj: 0, flag: true,  defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' }
    ];
    const h = V.findGuaranteed({ cells, w: 2, h: 2, started: true, ended: false });
    ok(h && h.index === 3 && h.kind === 'safe', 'must point at unflagged safe cell 3, not flagged cell 2');
    cells[3].flag = true;
    eq(V.findGuaranteed({ cells, w: 2, h: 2, started: true, ended: false }), null, 'all candidate cells flagged: no actionable hint');
  });

  test('объяснение «почему» находит цифру-источник', () => {
    const cells = [
      { open: true,  mine: false, adj: 1, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: true,  adj: 0, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' }
    ];
    // цифра 1 и три закрытые клетки — однозначного вывода нет
    eq(V.explain({ cells, w: 2, h: 2, i: 2 }), null);
    cells[1].scan = 'mine';
    const r = V.explain({ cells, w: 2, h: 2, i: 2 });
    ok(r && r.sourceIdx === 0 && r.kind === 'safe', 'expected explanation from cell 0');
  });

  test('конфликт: слишком много флагов рядом с цифрой', () => {
    const cells = [
      { open: true,  mine: false, adj: 1, flag: false, defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: true,  defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: true,  defused: false, scan: '' },
      { open: false, mine: false, adj: 0, flag: false, defused: false, scan: '' }
    ];
    const bad = V.findConflicts({ cells, w: 2, h: 2, started: true, ended: false });
    ok(bad.has(0) && bad.has(1) && bad.has(2), 'number and both flags must be highlighted');
  });

  test('ежедневное испытание: сид и сложность зависят только от даты', () => {
    const d = new Date(2026, 0, 21);
    eq(C.dailySeed(d), 'daily-2026-01-21');
    eq(C.dailySeed(d), C.dailySeed(new Date(2026, 0, 21)));
    ok(C.dailySeed(new Date(2026, 0, 22)) !== C.dailySeed(d));
    ok(C.DIFFS[C.dailyConfig(d)], 'config must be a valid difficulty');
    eq(C.dailyConfig(d), C.dailyConfig(new Date(2026, 0, 21)));
  });

  test('ежедневное испытание: обычный сид не заменяет сид дня', () => {
    const d = new Date(2026, 0, 21);
    const a = C.dailyIdentity('some-random-seed', d);
    eq(a.date, '2026-01-21');
    eq(a.seed, 'daily-2026-01-21');
    eq(a.diff, C.dailyConfig(d));
    const b = C.dailyIdentity('daily-2026-01-20', d);
    eq(b.date, '2026-01-20');
    eq(b.seed, 'daily-2026-01-20');
  });

  test('статистика: учёт игр и серий', () => {
    const s = S.emptyStats();
    S.recordGame(s, { won: true, mode: 'classic', diff: 'easy', score: 100, time: 42 });
    S.recordGame(s, { won: true, mode: 'classic', diff: 'easy', score: 200, time: 30 });
    S.recordGame(s, { won: false, mode: 'classic', diff: 'easy', score: 5, time: 10 });
    eq(s.games, 3); eq(s.wins, 2); eq(s.currentStreak, 0); eq(s.bestStreak, 2);
    eq(s.classic.easy.bestScore, 200); eq(s.classic.easy.bestTime, 30);
  });

  test('ежедневное испытание не портит статистику классики', () => {
    const s = S.emptyStats();
    S.submitDaily(s, { won: true, diff: 'easy', score: 250, time: 35, dateKey: '2026-01-21' });
    eq(s.games, 1); eq(s.wins, 1); eq(s.currentStreak, 1);
    eq(s.classic.easy.games, 0, 'daily must not count as classic');
    eq(s.classic.easy.wins, 0);
    eq(s.daily.dates['2026-01-21'].bestScore, 250);
    eq(s.daily.streak, 1);
  });

  test('ежедневная серия: новые дни, пропуск и поражение', () => {
    let d = { dates: {}, streak: 0, bestStreak: 0, lastDate: '' };
    d = S.updateDailyState(d, '2026-01-20', true, 10);
    d = S.updateDailyState(d, '2026-01-20', true, 20);
    eq(d.streak, 1, 'same day keeps streak');
    eq(d.dates['2026-01-20'].bestScore, 20);
    d = S.updateDailyState(d, '2026-01-21', true, 5);
    eq(d.streak, 2, 'next day increments');
    d = S.updateDailyState(d, '2026-01-23', true, 5);
    eq(d.streak, 1, 'missed day resets to 1');
    d = S.updateDailyState(d, '2026-01-24', false, 0);
    eq(d.streak, 0, 'loss resets streak');
    eq(d.bestStreak, 2);
  });

  test('ежедневные медали: золото за идеальную победу', () => {
    let st = { dates: {}, streak: 0, bestStreak: 0, lastDate: '' };
    st = S.updateDailyState(st, '2026-01-01', true, 100, 60, false);
    eq(st.dates['2026-01-01'].medal, 'silver');
    st = S.updateDailyState(st, '2026-01-01', true, 200, 50, true);
    eq(st.dates['2026-01-01'].medal, 'gold');
    eq(st.dates['2026-01-01'].perfect, true);
    eq(st.dates['2026-01-01'].bestTime, 50);
  });

  test('история партий: последние 10, новые сверху', () => {
    localStorage.removeItem('sapper-plus-recent-games');
    for (let i = 0; i < 12; i++) S.addRecentGame({ seed: 's' + i, mode: 'classic', diff: 'easy', won: i % 2 === 0, score: i, time: i });
    const list = S.getRecentGames();
    eq(list.length, 10);
    eq(list[0].seed, 's11');
    eq(list[9].seed, 's2');
    localStorage.removeItem('sapper-plus-recent-games');
  });

  test('статистика: мета-прогресс для достижений', () => {
    const st = S.emptyStats();
    S.recordGame(st, { won: true, mode: 'classic', diff: 'easy', score: 100, time: 30, treasures: 3, scansUsed: 0, safeOpensUsed: 1, minesDefused: 2, maxCombo: 8, perfect: true });
    eq(st.meta.treasures, 3);
    eq(st.meta.perfectWins, 1);
    eq(st.meta.noScannerWins, 1);
    eq(st.meta.maxCombo, 8);
  });

  test('достижения: открываются один раз и открывают темы', () => {
    const st = S.emptyStats();
    st.wins = 1;
    st.meta.maxCombo = 8;
    const first = S.evaluateAchievements(st);
    ok(first.some(a => a.id === 'first_win'));
    ok(first.some(a => a.id === 'combo_8'));
    eq(S.evaluateAchievements(st).length, 0);
    eq(S.isThemeUnlocked('emerald', st), true);
    eq(S.isThemeUnlocked('gold', st), false);
  });

  test('новогодняя тема: зимой доступна всем, вне зимы — только за достижение', () => {
    const winter = new Date(2026, 11, 15);
    const january = new Date(2027, 0, 10);
    const february = new Date(2027, 1, 28);
    const summer = new Date(2026, 6, 15);
    eq(C.isWinter(winter), true);
    eq(C.isWinter(january), true);
    eq(C.isWinter(february), true);
    eq(C.isWinter(summer), false);
    const st = S.emptyStats();
    eq(S.isThemeUnlocked('newyear', st, winter), true);
    eq(S.isThemeUnlocked('newyear', st, january), true);
    eq(S.isThemeUnlocked('newyear', st, february), true);
    eq(S.isThemeUnlocked('newyear', st, summer), false);
    eq(S.isThemeUnlocked('emerald', st, winter), false);
    st.achievements.winter_daily_3 = Date.now();
    eq(S.isThemeUnlocked('newyear', st, summer), true);
  });

  test('админ-режим: локально открывает все темы и выключается обратно', () => {
    const summer = new Date(2026, 6, 15);
    const st = S.emptyStats();
    try {
      S.setAdmin(false);
      eq(S.isAdmin(), false);
      eq(S.isThemeUnlocked('gold', st, summer), false);
      S.setAdmin(true);
      eq(S.isAdmin(), true);
      Object.keys(C.THEMES).forEach(id => eq(S.isThemeUnlocked(id, st, summer), true));
      S.setAdmin(false);
      eq(S.isAdmin(), false);
      eq(S.isThemeUnlocked('gold', st, summer), false);
      eq(S.isThemeUnlocked('default', st, summer), true);
    } finally {
      S.setAdmin(false);
    }
  });

  test('новогодняя тема: достижение «Зимняя серия» открывается за 3 дня дейли подряд', () => {
    const st = S.emptyStats();
    st.daily.bestStreak = 2;
    eq(S.evaluateAchievements(st).some(a => a.id === 'winter_daily_3'), false);
    st.daily.bestStreak = 3;
    const newly = S.evaluateAchievements(st);
    ok(newly.some(a => a.id === 'winter_daily_3'), 'achievement must unlock at 3 days');
    ok(st.achievements.winter_daily_3, 'achievement stored');
    eq(S.isThemeUnlocked('newyear', st, new Date(2026, 6, 15)), true);
  });

  test('тренажёр: сохраняет и удаляет позиции', () => {
    localStorage.removeItem('sapper-plus-trainer');
    S.saveTrainerItem({ id: 't1', seed: 's1', mode: 'classic', diff: 'easy', fatalIdx: 0, move: 1, cells: [] });
    S.saveTrainerItem({ id: 't2', seed: 's2', mode: 'classic', diff: 'easy', fatalIdx: 1, move: 2, cells: [] });
    let items = S.getTrainerItems();
    eq(items.length, 2);
    eq(items[0].id, 't2');
    S.removeTrainerItem('t2');
    items = S.getTrainerItems();
    eq(items.length, 1);
    eq(items[0].id, 't1');
    S.clearTrainer();
    eq(S.getTrainerItems().length, 0);
  });

  test('вызовы по сиду: сравнение и сохранение лучшего результата', () => {
    localStorage.removeItem('sapper-plus-challenges');
    const meta = { seed: 'abc', mode: 'classic', diff: 'easy', dateKey: '' };
    S.saveChallenge({ ...meta, challenger: { won: true, score: 500, time: 50 } });
    S.saveChallenge({ ...meta, mine: { won: true, score: 300, time: 60 } });
    let c = S.getChallenges()[0];
    eq(c.challenger.score, 500);
    eq(c.mine.score, 300);
    eq(S.compareChallengeResult(c.mine, c.challenger) < 0, true);
    S.saveChallenge({ ...meta, mine: { won: true, score: 700, time: 40 } });
    c = S.getChallenges()[0];
    eq(c.mine.score, 700);
    eq(S.compareChallengeResult(c.mine, c.challenger) > 0, true);
  });

  test('сохранение забега: запись и восстановление', () => {
    const backup = S.getJSON('run-snapshot', null);
    try {
      S.clearRun();
      eq(S.loadRun(), null);
      S.saveRun({ version: 1, runRound: 3, runScore: 777, cells: [{ open: true, mine: false }] });
      const r = S.loadRun();
      ok(r && r.runRound === 3 && r.runScore === 777 && r.cells[0].open === true);
      ok(r.ts > 0, 'timestamp');
      S.clearRun();
      eq(S.loadRun(), null);
    } finally {
      if (backup === null) S.clearRun(); else S.setJSON('run-snapshot', backup);
    }
  });

  test('облако: ключи рейтинга и сбор достижений', () => {
    const Cloud = Sapper.cloud;
    eq(Cloud.boardKeyFor('classic', 'easy'), 'classic-easy');
    eq(Cloud.boardKeyFor('classic', 'mid'), 'classic-mid');
    eq(Cloud.boardKeyFor('classic', 'hard'), 'classic-hard');
    eq(Cloud.boardKeyFor('run'), 'run');
    eq(Cloud.boardKeyFor('daily', 'easy', '2026-01-21'), 'daily-2026-01-21');
    eq(Cloud.sanitizeNickname('  Вася \n Пупкин  '), 'Вася Пупкин');
    eq(Cloud.sanitizeNickname(''), 'Игрок');
    const st = S.emptyStats();
    st.classic.easy = { games: 2, wins: 1, bestScore: 777, bestTime: 33 };
    st.classic.mid = { games: 1, wins: 0, bestScore: 999, bestTime: 10 };
    st.run.bestScore = 1000;
    st.daily.dates['2026-01-21'] = { games: 1, wins: 1, bestScore: 400, bestTime: 20 };
    const entries = Cloud.collectLeaderboardEntries({ best: { run: 1200 }, stats: st }, 'u1', '  Вася   Пупкин ', '2026-01-21');
    eq(entries.length, 3, 'only wins + run best');
    const byKey = {};
    entries.forEach(e => { byKey[e.boardKey] = e.entry; });
    eq(byKey['classic-easy'].score, 777);
    eq(byKey['classic-easy'].name, 'Вася Пупкин');
    eq(byKey.run.score, 1200);
    eq(byKey['daily-2026-01-21'].score, 400);
    eq(byKey['classic-mid'], undefined, 'loss must not be published');
  });

  test('облако: слияние прогресса не теряет рекорды и идемпотентно', () => {
    const Cloud = Sapper.cloud;
    const local = { best: { easy: 500, mid: 0, hard: 0, run: 100 }, stats: S.emptyStats(), recentGames: [], trainer: [], challenges: [] };
    local.stats.games = 5; local.stats.wins = 3; local.stats.classic.easy = { games: 4, wins: 2, bestScore: 500, bestTime: 40 };
    local.stats.meta.treasures = 10;
    local.stats.daily.dates['2026-01-20'] = { games: 1, wins: 1, bestScore: 100, bestTime: 30, medal: 'silver', perfect: false };
    local.recentGames = [{ at: 100, seed: 'a', mode: 'classic', diff: 'easy', won: true, score: 100, time: 20 }];
    local.trainer = [{ id: 't1', at: 100, seed: 'a' }];
    local.challenges = [{ id: 'c1', at: 100, mode: 'classic', diff: 'easy', seed: 'a', mine: { won: true, score: 200, time: 20 } }];

    const cloud = { best: { easy: 900, mid: 300, hard: 0, run: 50 }, stats: S.emptyStats(), recentGames: [], trainer: [], challenges: [] };
    cloud.stats.games = 7; cloud.stats.wins = 4; cloud.stats.bestStreak = 5; cloud.stats.classic.easy = { games: 6, wins: 3, bestScore: 900, bestTime: 35 };
    cloud.stats.meta.treasures = 6;
    cloud.stats.daily.dates['2026-01-21'] = { games: 1, wins: 1, bestScore: 300, bestTime: 25, medal: 'gold', perfect: true };
    cloud.stats.daily.streak = 2; cloud.stats.daily.bestStreak = 3; cloud.stats.daily.lastDate = '2026-01-21';
    cloud.recentGames = [{ at: 200, seed: 'b', mode: 'run', won: false, score: 50, time: 10 }];
    cloud.trainer = [{ id: 't2', at: 200, seed: 'b' }];
    cloud.challenges = [{ id: 'c1', at: 200, mode: 'classic', diff: 'easy', seed: 'a', mine: { won: true, score: 350, time: 15 } }];

    const merged = Cloud.mergeProgress(local, cloud);
    eq(merged.best.easy, 900); eq(merged.best.mid, 300); eq(merged.best.run, 100);
    eq(merged.stats.games, 7); eq(merged.stats.wins, 4); eq(merged.stats.bestStreak, 5);
    eq(merged.stats.classic.easy.bestScore, 900);
    eq(merged.stats.classic.easy.bestTime, 35, 'smaller time is better');
    eq(merged.stats.meta.treasures, 10);
    ok(merged.stats.daily.dates['2026-01-20'] && merged.stats.daily.dates['2026-01-21'], 'daily dates union');
    eq(merged.stats.daily.dates['2026-01-20'].medal, 'silver');
    eq(merged.stats.daily.dates['2026-01-21'].medal, 'gold');
    eq(merged.stats.daily.streak, 2);
    eq(merged.recentGames.length, 2);
    eq(merged.recentGames[0].seed, 'b', 'newest game first');
    eq(merged.trainer.length, 2);
    eq(merged.challenges.length, 1);
    eq(merged.challenges[0].mine.score, 350, 'better challenge result wins');
    const again = Cloud.mergeProgress(merged, cloud);
    eq(JSON.stringify(again), JSON.stringify(merged), 'merge must be idempotent');
  });

  test('кооператив: код комнаты из алфавита без похожих символов', () => {
    const Cloud = Sapper.cloud;
    let n = 0;
    const code = Cloud.makeCoopCode(() => { n = (n + 0.17) % 1; return n; });
    eq(code.length, 5);
    ok(Cloud.validCoopCode(code), 'generated code must be valid: ' + code);
    ok(!/[IO01]/.test(code), 'code must avoid ambiguous characters');
    eq(Cloud.normalizeCoopCode(' ab-c2 9 '), 'ABC29');
    ok(!Cloud.validCoopCode('ABC'), 'short code is invalid');
    ok(!Cloud.validCoopCode('ABCDE!'), 'symbols are invalid');
  });

  test('кооператив: очередь ходов по кругу и для вышедшего игрока', () => {
    const Cloud = Sapper.cloud;
    const order = ['u1', 'u2', 'u3'];
    eq(Cloud.nextCoopTurn(order, 'u1'), 'u2');
    eq(Cloud.nextCoopTurn(order, 'u2'), 'u3');
    eq(Cloud.nextCoopTurn(order, 'u3'), 'u1');
    eq(Cloud.nextCoopTurn(order, 'unknown'), 'u1');
    eq(Cloud.nextCoopTurn([], 'u1'), '');
  });

  test('кооператив: фильтр допустимых действий', () => {
    const Cloud = Sapper.cloud;
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'open', i: 12, extra: 'x', uid: 'hack' })), JSON.stringify({ kind: 'open', i: 12 }));
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'flag', i: 0 })), JSON.stringify({ kind: 'flag', i: 0, on: true }));
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'flag', i: 0, on: false })), JSON.stringify({ kind: 'flag', i: 0, on: false }));
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'pass' })), JSON.stringify({ kind: 'pass' }));
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'chord', i: 40 })), JSON.stringify({ kind: 'chord', i: 40 }));
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'scan', i: 5 })), JSON.stringify({ kind: 'scan', i: 5 }));
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'safe', i: 5 })), JSON.stringify({ kind: 'safe', i: 5 }));
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'buy', item: 'shield' })), JSON.stringify({ kind: 'buy', item: 'shield' }));
    eq(JSON.stringify(Cloud.sanitizeCoopAction({ kind: 'nextRound' })), JSON.stringify({ kind: 'nextRound' }));
    eq(Cloud.sanitizeCoopAction({ kind: 'open', i: -1 }), null);
    eq(Cloud.sanitizeCoopAction({ kind: 'open', i: 1.5 }), null);
    eq(Cloud.sanitizeCoopAction({ kind: 'buy', item: 'cheat' }), null);
    eq(Cloud.sanitizeCoopAction({ kind: 'hack' }), null);
    eq(Cloud.sanitizeCoopAction(null), null);
  });

  test('кооператив: новая игра в той же комнате сбрасывает партию', () => {
    const Cloud = Sapper.cloud;
    const base = {
      code: 'ABCDE', hostUid: 'u1', mode: 'classic', diff: 'mid', seed: 'old-seed',
      status: 'won', players: { u1: { name: 'A' }, u2: { name: 'B' } },
      order: ['u2', 'u1'], turnUid: 'u1', seq: 42, gameNo: 1,
      actions: { a1: { seq: 1, uid: 'u1', kind: 'open', i: 3 } },
      startedAt: 100, finishedAt: 200, updatedAt: 200
    };
    const denied = Cloud.planCoopRestart(base, 'u2', {}, 'new-seed', 300);
    ok(denied.error && !denied.room, 'non-host cannot restart');
    const notFinished = Cloud.planCoopRestart(Object.assign({}, base, { status: 'playing' }), 'u1', {}, 'new-seed', 300);
    ok(notFinished.error && !notFinished.room, 'cannot restart while playing');
    const plan = Cloud.planCoopRestart(base, 'u1', {}, 'new-seed', 300);
    ok(plan.room, 'host can restart: ' + plan.error);
    eq(plan.room.status, 'playing');
    eq(plan.room.seed, 'new-seed');
    eq(plan.room.seq, 0);
    eq(plan.room.gameNo, 2);
    eq(plan.room.mode, 'classic');
    eq(plan.room.diff, 'mid', 'same settings by default');
    eq(plan.room.turnUid, 'u2', 'first player in order starts');
    eq(JSON.stringify(plan.room.order), JSON.stringify(['u2', 'u1']));
    ok(!('actions' in plan.room), 'actions are cleared');
    eq(plan.room.finishedAt, 0);
    eq(plan.room.updatedAt, 300);
    eq(base.seq, 42, 'original room object is not mutated');
    ok(base.actions, 'original actions are kept');
    const run = Cloud.planCoopRestart(base, 'u1', { mode: 'run' }, 'seed-run', 400);
    eq(run.room.mode, 'run');
    eq(run.room.diff, 'easy');
    const classic = Cloud.planCoopRestart(base, 'u1', { mode: 'classic', diff: 'hard' }, 'seed-c', 400);
    eq(classic.room.mode, 'classic');
    eq(classic.room.diff, 'hard');
    const legacy = Cloud.planCoopRestart(Object.assign({}, base, { gameNo: undefined }), 'u1', {}, 's', 1);
    eq(legacy.room.gameNo, 1, 'legacy room without gameNo gets 1');
    eq(plan.room.apLeft, Sapper.core.COOP_AP.perTurn, 'new game starts with a full AP pool');
  });

  test('кооператив: стоимость действий в очках действия (AP)', () => {
    const Cloud = Sapper.cloud;
    eq(Sapper.core.COOP_AP.perTurn, 4);
    eq(Cloud.coopActionCost({ kind: 'open', i: 0 }), 1);
    eq(Cloud.coopActionCost({ kind: 'flag', i: 0, on: true }), 2);
    eq(Cloud.coopActionCost({ kind: 'flag', i: 0, on: false }), 0);
    eq(Cloud.coopActionCost({ kind: 'chord', i: 0 }), 2);
    eq(Cloud.coopActionCost({ kind: 'scan', i: 0 }), 1);
    eq(Cloud.coopActionCost({ kind: 'safe', i: 0 }), 1);
    eq(Cloud.coopActionCost({ kind: 'buy', item: 'shield' }), 0);
    eq(Cloud.coopActionCost({ kind: 'nextRound' }), 0);
    eq(Cloud.coopActionCost({ kind: 'pass' }), 0);
    eq(Cloud.coopRoomApLeft({ apLeft: 3 }), 3);
    eq(Cloud.coopRoomApLeft({}), 4, 'legacy room without apLeft starts full');
    eq(Cloud.coopRoomApLeft({ apLeft: 99 }), 4, 'apLeft is clamped');
  });

  test('кооператив: очки действия, передача хода и бесплатный магазин', () => {
    const Cloud = Sapper.cloud;
    const base = {
      status: 'playing', hostUid: 'u1',
      players: { u1: { name: 'A' }, u2: { name: 'B' } },
      order: ['u1', 'u2'], turnUid: 'u1', seq: 0, apLeft: 4, actions: {}
    };
    let p = Cloud.planCoopAction(base, 'u1', { kind: 'open', i: 1 }, 10);
    ok(p.room, 'open allowed: ' + p.error);
    eq(p.room.apLeft, 3);
    eq(p.room.turnUid, 'u1');
    eq(p.room.seq, 1);
    eq(base.apLeft, 4, 'original room is not mutated');
    eq(Object.keys(p.room.actions).length, 1);
    ok(Cloud.planCoopAction(base, 'u2', { kind: 'open', i: 2 }, 11).error, 'not your turn is rejected');
    p = Cloud.planCoopAction(base, 'u1', { kind: 'flag', i: 5, on: true }, 12);
    eq(p.room.apLeft, 2, 'flag costs 2 AP');
    p = Cloud.planCoopAction(base, 'u1', { kind: 'flag', i: 5, on: false }, 13);
    eq(p.room.apLeft, 4, 'unflag costs 0 AP');
    const oneAp = Object.assign({}, base, { apLeft: 1 });
    ok(Cloud.planCoopAction(oneAp, 'u1', { kind: 'flag', i: 5, on: true }, 14).error, 'flag needs 2 AP');
    ok(Cloud.planCoopAction(oneAp, 'u1', { kind: 'chord', i: 5 }, 14).error, 'chord needs 2 AP');
    eq(Cloud.planCoopAction(oneAp, 'u1', { kind: 'open', i: 5 }, 14).room.apLeft, 4, 'last AP passes the turn and refills');
    let room = base;
    for (let k = 0; k < 4; k++) room = Cloud.planCoopAction(room, 'u1', { kind: 'open', i: k }, 20 + k).room;
    eq(room.apLeft, 4);
    eq(room.turnUid, 'u2');
    eq(room.seq, 4);
    eq(Object.keys(room.actions).length, 4);
    const chord = Cloud.planCoopAction(Object.assign({}, base, { apLeft: 2 }), 'u1', { kind: 'chord', i: 0 }, 30);
    eq(chord.room.apLeft, 4);
    eq(chord.room.turnUid, 'u2');
    const pass = Cloud.planCoopAction(base, 'u1', { kind: 'pass' }, 31);
    ok(pass.room, 'pass allowed: ' + pass.error);
    eq(pass.room.turnUid, 'u2');
    eq(pass.room.apLeft, 4);
    eq(pass.room.actions.a1.kind, 'pass');
    ok(Cloud.planCoopAction(base, 'u2', { kind: 'pass' }, 32).error, 'pass needs the turn');
    const buy = Cloud.planCoopAction(base, 'u2', { kind: 'buy', item: 'shield' }, 33);
    ok(buy.room, 'buy allowed for non-turn player: ' + buy.error);
    eq(buy.room.apLeft, 4, 'shop purchase costs 0 AP');
    eq(buy.room.turnUid, 'u1', 'shop purchase does not switch the turn');
    eq(buy.room.seq, 1);
    eq(buy.room.actions.a1.item, 'shield');
    const next = Cloud.planCoopAction(base, 'u1', { kind: 'nextRound' }, 34);
    eq(next.room.turnUid, 'u2');
    eq(next.room.apLeft, 4);
    ok(Cloud.planCoopAction(base, 'u2', { kind: 'nextRound' }, 35).error, 'nextRound needs the turn');
    eq(Cloud.planCoopAction(base, 'u1', { kind: 'scan', i: 1 }, 36).room.apLeft, 3);
    eq(Cloud.planCoopAction(base, 'u1', { kind: 'safe', i: 1 }, 37).room.apLeft, 3);
    const legacy = Object.assign({}, base);
    delete legacy.apLeft;
    eq(Cloud.planCoopAction(legacy, 'u1', { kind: 'open', i: 1 }, 38).room.apLeft, 3);
    ok(Cloud.planCoopAction(Object.assign({}, base, { status: 'won' }), 'u1', { kind: 'pass' }, 39).error, 'finished room rejects actions');
  });

  test('кооператив: личные очки за открытия и сокровища', () => {
    const C = Sapper.core;
    eq(C.coopRevealPoints('open', 1, 0, 0), 10);
    eq(C.coopRevealPoints('open', 5, 0, 0), 14, 'extra cells give +1 each');
    eq(C.coopRevealPoints('open', 30, 0, 0), 20, 'extra cells are capped at +10');
    eq(C.coopRevealPoints('safe', 2, 0, 0), 11);
    eq(C.coopRevealPoints('chord', 4, 1, 0), 168, 'chord base 15 + 3 extra + treasure 150');
    eq(C.coopRevealPoints('chord', 2, 0, 2), 32, 'chord 15 + 1 extra + two defused mines 16');
    eq(C.coopRevealPoints('open', 0, 1, 0), 0, 'no treasure points without safe cells opened');
    eq(C.coopRevealPoints('open', 0, 0, 1), 8, 'defused mine gives +8');
    eq(C.coopRevealPoints('open', 0, 0, 0), 0);
    eq(C.COOP_SCORE.flagCorrect, 5);
    eq(C.COOP_SCORE.flagWrong, -5);
    eq(C.COOP_SCORE.scan, 4);
    eq(C.COOP_SCORE.secondChance, -3);
    eq(C.COOP_SCORE.fatal, -10);
  });

  // --- runner ---
  const list = document.getElementById('list');
  const summary = document.getElementById('summary');
  let passed = 0;
  tests.forEach(t => {
    const el = document.createElement('div');
    el.className = 't';
    try { t.fn(); passed++; el.textContent = '✓ ' + t.name; }
    catch (err) { el.className += ' fail'; el.textContent = '✗ ' + t.name + ' — ' + err.message; }
    list.appendChild(el);
  });
  summary.className = 'summary ' + (passed === tests.length ? 'ok' : 'fail');
  summary.textContent = `${passed}/${tests.length} тестов пройдено`;
})();
