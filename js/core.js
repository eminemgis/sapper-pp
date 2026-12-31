// SaPper+ — core constants, seeded RNG and pure board helpers.
// Loaded before every other script. No DOM access here (testable in browser/tests.html).
(function () {
  'use strict';

  const Sapper = (window.Sapper = window.Sapper || {});

  const DIFFS = {
    easy: { name: 'Лёгкий',  w: 9,  h: 9,  mines: 10, cell: 34 },
    mid:  { name: 'Средний', w: 16, h: 16, mines: 40, cell: 30 },
    hard: { name: 'Сложный', w: 30, h: 16, mines: 99, cell: 27 }
  };

  const RUN_ROUNDS = [
    { w: 9,  h: 9,  mines: 10,  cell: 34 },
    { w: 9,  h: 9,  mines: 12,  cell: 34 },
    { w: 9,  h: 9,  mines: 15,  cell: 34 },
    { w: 16, h: 16, mines: 30,  cell: 30 },
    { w: 16, h: 16, mines: 40,  cell: 30 },
    { w: 16, h: 16, mines: 50,  cell: 30 },
    { w: 16, h: 16, mines: 60,  cell: 28 },
    { w: 30, h: 16, mines: 85,  cell: 27 },
    { w: 30, h: 16, mines: 99,  cell: 27 },
    { w: 30, h: 16, mines: 110, cell: 27 }
  ];

  const COMBO_MS = 1600;
  // Co-op action points: each player gets perTurn AP at the start of their turn.
  // Purchases in the shop and unflagging do not consume AP.
  const COOP_AP = {
    perTurn: 4,
    costs: { open: 1, flag: 2, unflag: 0, chord: 2, scan: 1, safe: 1, buy: 0, nextRound: 0, pass: 0 }
  };
  // Personal co-op contribution score. Reveal actions mirror team points and
  // reward extra opened cells with a cap so one lucky cascade does not dominate.
  const COOP_SCORE = {
    openBase: 10, chordBase: 15, extraCell: 1, extraCap: 10, treasure: 150,
    flagCorrect: 5, flagWrong: -5, scan: 4, defuse: 8, secondChance: -3, fatal: -10
  };
  function coopRevealPoints(kind, safeOpened, treasures, defused) {
    const S = COOP_SCORE;
    let pts = 0;
    const safe = Math.max(0, Number(safeOpened) || 0);
    if (safe > 0) {
      pts += kind === 'chord' ? S.chordBase : S.openBase;
      pts += Math.min(S.extraCap, safe - 1) * S.extraCell;
      pts += Math.max(0, Number(treasures) || 0) * S.treasure;
    }
    pts += Math.max(0, Number(defused) || 0) * S.defuse;
    return pts;
  }
  const SHOP = {
    scan:   { price: 150, name: 'Сканер' },
    shield: { price: 350, name: 'Щит', max: 2 },
    safe:   { price: 250, name: 'Безопасное открытие' },
    life:   { price: 700, name: 'Второй шанс', max: 1 }
  };

  const ACHIEVEMENTS = [
    { id: 'first_win', icon: '🏆', name: 'Первая победа', desc: 'Победите в любой игре.', goal: 1, value: s => s.wins },
    { id: 'daily_win', icon: '📅', name: 'День решён', desc: 'Победите в ежедневном испытании.', goal: 1, value: s => Object.values(s.daily.dates).reduce((n, d) => n + (d.wins || 0), 0) },
    { id: 'streak_3', icon: '🔥', name: 'Серия из трёх', desc: 'Выиграйте 3 игры подряд.', goal: 3, value: s => s.bestStreak },
    { id: 'streak_7', icon: '⚡', name: 'Неделя побед', desc: 'Выиграйте 7 игр подряд.', goal: 7, value: s => s.bestStreak },
    { id: 'combo_8', icon: '💥', name: 'Комбо ×8', desc: 'Достигните максимального комбо.', goal: 8, value: s => s.meta.maxCombo },
    { id: 'treasures_10', icon: '⭐', name: 'Кладоискатель', desc: 'Соберите 10 сокровищ.', goal: 10, value: s => s.meta.treasures },
    { id: 'treasures_50', icon: '👑', name: 'Сокровищник', desc: 'Соберите 50 сокровищ.', goal: 50, value: s => s.meta.treasures },
    { id: 'perfect_1', icon: '💎', name: 'Без замечаний', desc: 'Победите без сканера и неверных флагов.', goal: 1, value: s => s.meta.perfectWins },
    { id: 'perfect_5', icon: '🌟', name: 'Перфекционист', desc: 'Совершите 5 идеальных побед.', goal: 5, value: s => s.meta.perfectWins },
    { id: 'no_scan_5', icon: '🧠', name: 'Чистая логика', desc: 'Выиграйте 5 игр без сканера.', goal: 5, value: s => s.meta.noScannerWins },
    { id: 'run_win', icon: '🏁', name: 'Все 10 раундов', desc: 'Пройдите забег до конца.', goal: 1, value: s => s.run.wins },
    { id: 'run_round_5', icon: '🚀', name: 'До пятого', desc: 'Дойдите до 5-го раунда забега.', goal: 5, value: s => s.run.bestRound },
    { id: 'games_50', icon: '🎖', name: 'Ветеран', desc: 'Завершите 50 игр.', goal: 50, value: s => s.games },
    { id: 'daily_streak_7', icon: '📆', name: 'Неделя дней', desc: 'Победите в ежедневном испытании 7 дней подряд.', goal: 7, value: s => s.daily.bestStreak },
    { id: 'winter_daily_3', icon: '❄️', name: 'Зимняя серия', desc: 'Победите в ежедневном испытании 3 дня подряд.', goal: 3, value: s => s.daily.bestStreak },
    { id: 'defuse_10', icon: '🛡', name: 'Щитоносец', desc: 'Обезвредьте 10 мин щитом.', goal: 10, value: s => s.meta.minesDefused }
  ];

  const THEMES = {
    default: { name: 'Классическая', unlock: null, vars: {} },
    emerald: { name: 'Изумрудная', unlock: 'first_win', vars: { '--bg': '#0b1712', '--bg-glow': '#16352a', '--panel': '#122019', '--line': '#2b4035', '--accent': '#56d4dd', '--green': '#3fb950' } },
    sunset: { name: 'Закатная', unlock: 'streak_3', vars: { '--bg': '#1b1014', '--bg-glow': '#4a2230', '--panel': '#24161c', '--line': '#49303a', '--accent': '#ffa657', '--gold': '#ffd866' } },
    violet: { name: 'Аметистовая', unlock: 'treasures_10', vars: { '--bg': '#12101f', '--bg-glow': '#2b2350', '--panel': '#1b1730', '--line': '#3a3159', '--accent': '#d2a8ff', '--green': '#7ee787' } },
    gold: { name: 'Золотая', unlock: 'perfect_5', vars: { '--bg': '#191509', '--bg-glow': '#403315', '--panel': '#221d10', '--line': '#4a3f22', '--accent': '#ffd866', '--gold': '#ffd866', '--green': '#a5d6ff' } },
    // Winter seasonal theme: free for everyone in Dec-Feb, permanent via the 'winter_daily_3' achievement.
    newyear: { name: 'Новогодняя', unlock: 'winter_daily_3', season: 'winter', vars: { '--bg': '#0a1526', '--bg-glow': '#1e3a5f', '--panel': '#0f1d31', '--line': '#28405e', '--accent': '#8fd3ff', '--gold': '#ffe08a', '--green': '#7ee0c3' } }
  };

  // Calendar winter (Dec, Jan, Feb) in the player's local timezone.
  function isWinter(d) {
    const m = (d || new Date()).getMonth();
    return m === 11 || m === 0 || m === 1;
  }

  function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return h >>> 0;
    };
  }

  function mulberry32(a) {
    return function () {
      let t = a += 0x6D2B79F5;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngFor(seed) {
    const h = xmur3(String(seed));
    return mulberry32(h());
  }

  function makeSeed() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  let seed = '';
  let rng = Math.random;
  function setSeed(s) {
    seed = String(s || makeSeed());
    rng = rngFor(seed);
    return seed;
  }
  function getSeed() { return seed; }
  function rand() { return rng(); }

  function shuffleWith(a, randFn) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(randFn() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function shuffle(a) { return shuffleWith(a, rand); }
  function choice(a, randFn) {
    if (!a || !a.length) return undefined;
    return a[Math.floor((randFn || rand)() * a.length)];
  }

  function neighbors(i, w, h) {
    if (i < 0 || i >= w * h) return [];
    const x = i % w, y = Math.floor(i / w), out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < w && ny >= 0 && ny < h) out.push(ny * w + nx);
    }
    return out;
  }

  // 3x3 area for training hints, including the selected cell itself.
  function trainingArea(i, w, h) {
    if (i < 0 || i >= w * h) return [];
    return [i, ...neighbors(i, w, h)];
  }

  function adjFor(mineSet, w, h) {
    const adj = Array(w * h).fill(0);
    for (let i = 0; i < w * h; i++) {
      if (mineSet.has(i)) continue;
      adj[i] = neighbors(i, w, h).filter(n => mineSet.has(n)).length;
    }
    return adj;
  }

  // Pure board generation: result depends only on seed/dimensions/safeIdx.
  // safeIdx guarantees a safe 3x3 but never changes which mines the seed picks
  // outside that area — replaying a seed is fair.
  function generateBoard(seedValue, w, h, mines, safeIdx) {
    const total = w * h;
    const rngLocal = rngFor(seedValue);
    const all = shuffleWith(Array.from({ length: total }, (_, i) => i), rngLocal);
    const mineSet = new Set(all.slice(0, Math.min(mines, total)));

    const banned = new Set([safeIdx, ...neighbors(safeIdx, w, h)]);
    const bad = [...mineSet].filter(i => banned.has(i));
    if (bad.length) {
      const far = all.filter(i => !banned.has(i) && !mineSet.has(i));
      bad.forEach(i => mineSet.delete(i));
      far.slice(0, bad.length).forEach(i => mineSet.add(i));
    }

    const safeCells = shuffleWith(
      Array.from({ length: total }, (_, i) => i).filter(i => !mineSet.has(i)),
      rngLocal
    );
    const amount = Math.min(12, Math.max(3, Math.round((total - mines) * 0.07)));
    return {
      mines: mineSet,
      treasures: new Set(safeCells.slice(0, amount)),
      adj: adjFor(mineSet, w, h)
    };
  }

  function fmtTime(s) {
    s = Math.max(0, Math.floor(Number(s) || 0));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  function fmtClock(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    return m + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function dateKey(d) {
    const x = d || new Date();
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }
  function dailySeed(d) { return 'daily-' + dateKey(d); }
  function dailyConfig(d) {
    const keys = Object.keys(DIFFS);
    return keys[xmur3('daily-' + dateKey(d))() % keys.length];
  }
  // The daily field is derived from the date only. A shared daily seed must
  // match daily-YYYY-MM-DD; ordinary seeds are ignored so "День" stays fair.
  function dailyIdentity(value, d) {
    const s = String(value || '');
    const m = /^daily-(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    const key = m ? `${m[1]}-${m[2]}-${m[3]}` : dateKey(d);
    const [y, mo, day] = key.split('-').map(Number);
    const date = new Date(y, mo - 1, day);
    return { date: key, seed: m ? s : dailySeed(date), diff: dailyConfig(date) };
  }

  Sapper.core = {
    DIFFS, RUN_ROUNDS, COMBO_MS, COOP_AP, COOP_SCORE, SHOP, ACHIEVEMENTS, THEMES,
    coopRevealPoints,
    xmur3, mulberry32, rngFor, makeSeed, setSeed, getSeed, rand,
    shuffle, shuffleWith, choice, neighbors, trainingArea, adjFor, generateBoard,
    fmtTime, fmtClock, clamp, dateKey, dailySeed, dailyConfig, dailyIdentity, isWinter
  };

  // Shared preference object; modules mutate it and call Sapper.store.savePrefs().
  Sapper.prefs = {
    musicOn: true, musicVolume: 0.35, musicMode: 'all', musicIndex: 0,
    soundOn: true, sfxVolume: 0.6,
    trainMode: false, hintMode: false,
    boardScale: 1, reduceMotion: false, colorBlind: false,
    sideCollapsed: false, theme: 'default', snow: true
  };
})();
