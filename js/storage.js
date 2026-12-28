// SaPper+ — persistence: preferences, records, statistics, daily challenge, run resume.
(function () {
  'use strict';
  const Sapper = window.Sapper;
  const C = Sapper.core;
  const PREFIX = 'sapper-plus-';

  function get(key, fallback) {
    try { const v = localStorage.getItem(PREFIX + key); return v === null ? fallback : v; }
    catch (_) { return fallback; }
  }
  function set(key, value) {
    try { localStorage.setItem(PREFIX + key, String(value)); } catch (_) {}
  }
  function getJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (_) { return fallback; }
  }
  function setJSON(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (_) {}
  }

  // Cloud sync subscribes to local progress changes (no-op when cloud is off).
  const progressListeners = [];
  function onProgressChange(fn) {
    if (typeof fn === 'function') progressListeners.push(fn);
  }
  function notifyProgressChange() {
    for (let i = 0; i < progressListeners.length; i++) {
      try { progressListeners[i](); } catch (_) {}
    }
  }

  function loadPrefs() {
    const p = Sapper.prefs;
    const num = (v, lo, hi, dflt) => (v === null || v === '' || Number.isNaN(Number(v))) ? dflt : C.clamp(Number(v), lo, hi);
    p.musicOn = get('music-on', '1') === '1';
    p.musicVolume = num(get('music-vol', null), 0, 1, p.musicVolume);
    const mm = get('music-mode', 'all');
    p.musicMode = (mm === 'one' || mm === 'shuffle') ? mm : 'all';
    p.musicIndex = Math.floor(num(get('music-index', null), 0, 5, 0));
    p.soundOn = get('sfx-on', '1') === '1';
    p.sfxVolume = num(get('sfx-vol', null), 0, 1, p.sfxVolume);
    p.trainMode = get('train', '0') === '1';
    p.hintMode = get('hint', '0') === '1';
    p.boardScale = num(get('cell-scale', null), 70, 140, 100) / 100;
    p.reduceMotion = get('reduce-motion', '0') === '1';
    p.colorBlind = get('color-blind', '0') === '1';
    p.sideCollapsed = get('side-collapsed', '0') === '1';
    const theme = get('theme', 'default');
    p.theme = C.THEMES[theme] ? theme : 'default';
    p.snow = get('snow', '1') === '1';
    return p;
  }
  function savePrefs() {
    const p = Sapper.prefs;
    set('music-on', p.musicOn ? '1' : '0');
    set('music-vol', p.musicVolume);
    set('music-mode', p.musicMode);
    set('music-index', p.musicIndex);
    set('sfx-on', p.soundOn ? '1' : '0');
    set('sfx-vol', p.sfxVolume);
    set('train', p.trainMode ? '1' : '0');
    set('hint', p.hintMode ? '1' : '0');
    set('cell-scale', Math.round(p.boardScale * 100));
    set('reduce-motion', p.reduceMotion ? '1' : '0');
    set('color-blind', p.colorBlind ? '1' : '0');
    set('side-collapsed', p.sideCollapsed ? '1' : '0');
    set('theme', p.theme || 'default');
    set('snow', p.snow === false ? '0' : '1');
  }

  function bestKey(mode, diff) {
    return mode === 'run' ? 'best-run' : 'best-' + diff;
  }
  function getBest(mode, diff) { return Number(get(bestKey(mode, diff), '0')) || 0; }
  function setBest(mode, diff, v) { set(bestKey(mode, diff), Math.max(0, Number(v) || 0)); notifyProgressChange(); }
  function getRunBest() { return getBest('run', ''); }
  function setRunBest(v) { setBest('run', '', v); }

  function emptyClassic() { return { games: 0, wins: 0, bestScore: 0, bestTime: 0 }; }
  function emptyStats() {
    return {
      games: 0, wins: 0, currentStreak: 0, bestStreak: 0,
      classic: { easy: emptyClassic(), mid: emptyClassic(), hard: emptyClassic() },
      run: { games: 0, wins: 0, bestScore: 0, bestRound: 0 },
      daily: { dates: {}, streak: 0, bestStreak: 0, lastDate: '' },
      meta: { treasures: 0, scans: 0, safeOpens: 0, minesDefused: 0, perfectWins: 0, noScannerWins: 0, maxCombo: 1 },
      achievements: {}
    };
  }
  function loadStats() {
    const base = emptyStats();
    const s = getJSON('stats', null);
    if (!s || typeof s !== 'object') return base;
    base.games = Number(s.games) || 0;
    base.wins = Number(s.wins) || 0;
    base.currentStreak = Number(s.currentStreak) || 0;
    base.bestStreak = Number(s.bestStreak) || 0;
    Object.keys(base.classic).forEach(k => {
      const v = (s.classic && s.classic[k]) || {};
      base.classic[k] = {
        games: Number(v.games) || 0, wins: Number(v.wins) || 0,
        bestScore: Number(v.bestScore) || 0, bestTime: Number(v.bestTime) || 0
      };
    });
    base.run = {
      games: Number(s.run && s.run.games) || 0,
      wins: Number(s.run && s.run.wins) || 0,
      bestScore: Number(s.run && s.run.bestScore) || 0,
      bestRound: Number(s.run && s.run.bestRound) || 0
    };
    base.daily = {
      dates: (s.daily && s.daily.dates && typeof s.daily.dates === 'object') ? s.daily.dates : {},
      streak: Number(s.daily && s.daily.streak) || 0,
      bestStreak: Number(s.daily && s.daily.bestStreak) || 0,
      lastDate: (s.daily && s.daily.lastDate) || ''
    };
    const m = s.meta || {};
    base.meta = {
      treasures: Number(m.treasures) || 0,
      scans: Number(m.scans) || 0,
      safeOpens: Number(m.safeOpens) || 0,
      minesDefused: Number(m.minesDefused) || 0,
      perfectWins: Number(m.perfectWins) || 0,
      noScannerWins: Number(m.noScannerWins) || 0,
      maxCombo: Math.max(1, Number(m.maxCombo) || 1)
    };
    base.achievements = (s.achievements && typeof s.achievements === 'object') ? s.achievements : {};
    return base;
  }
  function saveStats(s) { setJSON('stats', s); notifyProgressChange(); }

  function evaluateAchievements(stats) {
    if (!stats.achievements || typeof stats.achievements !== 'object') stats.achievements = {};
    const newly = [];
    C.ACHIEVEMENTS.forEach(a => {
      if (stats.achievements[a.id]) return;
      if (a.value(stats) >= a.goal) {
        stats.achievements[a.id] = Date.now();
        newly.push(a);
      }
    });
    return newly;
  }
  // Local admin/preview mode: unlocks every theme on this device. Cosmetic only,
  // stored in localStorage and toggled by ?admin=1 / ?admin=0 (or the console).
  function isAdmin() {
    return get('admin', '0') === '1';
  }
  function setAdmin(on) {
    try {
      if (on) localStorage.setItem(PREFIX + 'admin', '1');
      else localStorage.removeItem(PREFIX + 'admin');
    } catch (_) {}
  }
  function isThemeUnlocked(themeId, stats, date) {
    const theme = C.THEMES[themeId];
    if (!theme) return false;
    if (isAdmin()) return true;
    // Seasonal themes are free for everyone during their season.
    if (theme.season === 'winter' && C.isWinter(date)) return true;
    if (!theme.unlock) return true;
    return !!(stats && stats.achievements && stats.achievements[theme.unlock]);
  }

  // rec: { won, mode: 'classic'|'run'|'daily', diff, score, time, round, treasures, scansUsed, safeOpensUsed, minesDefused, maxCombo, perfect }
  function recordGame(stats, rec) {
    stats.games++;
    if (rec.won) {
      stats.wins++;
      stats.currentStreak++;
      stats.bestStreak = Math.max(stats.bestStreak, stats.currentStreak);
    } else {
      stats.currentStreak = 0;
    }
    stats.meta.treasures += Number(rec.treasures) || 0;
    stats.meta.scans += Number(rec.scansUsed) || 0;
    stats.meta.safeOpens += Number(rec.safeOpensUsed) || 0;
    stats.meta.minesDefused += Number(rec.minesDefused) || 0;
    stats.meta.maxCombo = Math.max(stats.meta.maxCombo, Number(rec.maxCombo) || 1);
    if (rec.won && rec.perfect) stats.meta.perfectWins++;
    if (rec.won && (Number(rec.scansUsed) || 0) === 0) stats.meta.noScannerWins++;
    if (rec.mode === 'daily') {
      // Daily challenge has its own day table; don't inflate classic stats.
      return stats;
    }
    if (rec.mode === 'run') {
      stats.run.games++;
      if (rec.won) stats.run.wins++;
      stats.run.bestScore = Math.max(stats.run.bestScore, Number(rec.score) || 0);
      stats.run.bestRound = Math.max(stats.run.bestRound, Number(rec.round) || 0);
    } else {
      const diff = stats.classic[rec.diff] ? rec.diff : 'easy';
      const slot = stats.classic[diff];
      slot.games++;
      if (rec.won) {
        slot.wins++;
        slot.bestScore = Math.max(slot.bestScore, Number(rec.score) || 0);
        const t = Number(rec.time) || 0;
        slot.bestTime = slot.bestTime > 0 ? Math.min(slot.bestTime, t) : t;
      }
    }
    return stats;
  }

  function prevDateKey(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1);
    return C.dateKey(d);
  }
  // Pure daily streak update — easy to regression-test.
  function updateDailyState(state, key, won, score, time, perfect) {
    const next = {
      dates: Object.assign({}, state.dates || {}),
      streak: Number(state.streak) || 0,
      bestStreak: Number(state.bestStreak) || 0,
      lastDate: state.lastDate || ''
    };
    const prev = next.dates[key] || { games: 0, wins: 0, bestScore: 0 };
    const prevBest = Number(prev.bestTime) || 0;
    const newTime = Number(time) || 0;
    const bestTime = won ? (prevBest > 0 ? Math.min(prevBest, newTime) : newTime) : prevBest;
    next.dates[key] = {
      games: prev.games + 1,
      wins: prev.wins + (won ? 1 : 0),
      bestScore: Math.max(prev.bestScore || 0, Number(score) || 0),
      bestTime,
      medal: won ? ((perfect || prev.medal === 'gold') ? 'gold' : 'silver') : (prev.medal || ''),
      perfect: !!(prev.perfect || (won && perfect))
    };
    if (won) {
      if (next.lastDate === key) { /* same day: keep streak */ }
      else if (next.lastDate === prevDateKey(key)) next.streak++;
      else next.streak = 1;
      next.lastDate = key;
      next.bestStreak = Math.max(next.bestStreak, next.streak);
    } else {
      next.streak = 0;
      next.lastDate = key;
    }
    return next;
  }
  function submitDaily(stats, rec) {
    const key = rec.dateKey || C.dateKey();
    stats.daily = updateDailyState(stats.daily, key, !!rec.won, rec.score, rec.time, rec.perfect);
    return recordGame(stats, { won: rec.won, mode: 'daily', diff: rec.diff, score: rec.score, time: rec.time, round: 1 });
  }
  function getDailyRecord(key) {
    return (loadStats().daily.dates[key || C.dateKey()]) || { games: 0, wins: 0, bestScore: 0 };
  }

  function addRecentGame(rec) {
    const list = getJSON('recent-games', []);
    const next = [Object.assign({ at: Date.now() }, rec)].concat(Array.isArray(list) ? list : []);
    while (next.length > 10) next.pop();
    setJSON('recent-games', next);
    notifyProgressChange();
    return next;
  }
  function getRecentGames() {
    const list = getJSON('recent-games', []);
    return Array.isArray(list) ? list : [];
  }

  const RUN_KEY = 'run-snapshot';
  function saveRun(snap) { setJSON(RUN_KEY, Object.assign({ ts: Date.now(), valid: true }, snap)); }
  function loadRun() {
    const s = getJSON(RUN_KEY, null);
    if (!s || !s.valid || !s.ts) return null;
    if (Date.now() - s.ts > 7 * 86400000) { clearRun(); return null; }
    return s;
  }
  function clearRun() {
    try { localStorage.removeItem(PREFIX + RUN_KEY); } catch (_) {}
  }

  const TRAIN_KEY = 'trainer';
  function getTrainerItems() {
    const list = getJSON(TRAIN_KEY, []);
    return Array.isArray(list) ? list : [];
  }
  function saveTrainerItem(item) {
    const list = getTrainerItems();
    const entry = Object.assign({ id: String(Date.now()) + Math.random().toString(16).slice(2), at: Date.now() }, item);
    list.unshift(entry);
    while (list.length > 20) list.pop();
    setJSON(TRAIN_KEY, list);
    notifyProgressChange();
    return entry;
  }
  function removeTrainerItem(id) {
    const list = getTrainerItems().filter(x => x.id !== id);
    setJSON(TRAIN_KEY, list);
    notifyProgressChange();
    return list;
  }
  function clearTrainer() { setJSON(TRAIN_KEY, []); notifyProgressChange(); }

  const CHALLENGE_KEY = 'challenges';
  function challengeId(c) {
    return [c.mode || 'classic', c.diff || 'easy', c.seed || '', c.daily ? (c.dateKey || '') : ''].join('|');
  }
  function getChallenges() {
    const list = getJSON(CHALLENGE_KEY, []);
    return Array.isArray(list) ? list : [];
  }
  function saveChallenge(record) {
    const list = getChallenges();
    const id = challengeId(record);
    const prev = list.find(x => x.id === id) || null;
    const next = Object.assign({ id, at: Date.now() }, prev || {}, record, { id, at: Date.now() });
    // keep best challenger score and best mine
    if (prev && prev.challenger) {
      next.challenger = Object.assign({}, prev.challenger, record.challenger || {});
    }
    if (prev && prev.mine) {
      const better = compareChallengeResult(record.mine, prev.mine) >= 0;
      next.mine = better ? Object.assign({}, prev.mine, record.mine) : prev.mine;
    }
    const out = [next].concat(list.filter(x => x.id !== id));
    while (out.length > 30) out.pop();
    setJSON(CHALLENGE_KEY, out);
    notifyProgressChange();
    return next;
  }
  function compareChallengeResult(a, b) {
    if (!a && !b) return 0;
    if (!a) return -1;
    if (!b) return 1;
    const aw = a.won ? 1 : 0;
    const bw = b.won ? 1 : 0;
    if (aw !== bw) return aw - bw;
    const as = Number(a.score) || 0;
    const bs = Number(b.score) || 0;
    if (as !== bs) return as - bs;
    const at = Number(a.time) || 0;
    const bt = Number(b.time) || 0;
    if (at !== bt) return bt - at; // smaller time better
    return 0;
  }

  Sapper.store = {
    get, set, getJSON, setJSON,
    onProgressChange,
    loadPrefs, savePrefs,
    getBest, setBest, getRunBest, setRunBest,
    emptyStats, loadStats, saveStats, recordGame, evaluateAchievements, isThemeUnlocked, isAdmin, setAdmin,
    updateDailyState, submitDaily, getDailyRecord,
    addRecentGame, getRecentGames,
    saveRun, loadRun, clearRun,
    getTrainerItems, saveTrainerItem, removeTrainerItem, clearTrainer,
    getChallenges, saveChallenge, compareChallengeResult, challengeId
  };
})();
