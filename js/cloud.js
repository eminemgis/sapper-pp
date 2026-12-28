// SaPper+ — Firebase cloud: Google sign-in, progress sync and leaderboard.
// Uses the compat SDK loaded lazily as plain scripts (works without a build step).
// Pure helpers (mergeProgress, boardKeyFor, collectLeaderboardEntries) are testable
// without network or Firebase SDK; init() is called by game.js only.
(function () {
  'use strict';
  const Sapper = window.Sapper;
  const S = Sapper.store;
  const C = Sapper.core;

  const SDK_VERSION = '13.5.1';
  const SDK_BASE = 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/';
  const SDK_FILES = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-database-compat.js'];
  const NICK_KEY = 'nickname';
  const PUBLISHED_KEY = 'cloud-published-v1';
  const FILE_MSG = 'Облачные функции доступны на сайте по адресу http(s) (после деплоя). Локальная игра работает без сети.';
  const DB_TIMEOUT_MSG = 'Realtime Database не отвечает. Проверьте, что база создана в Firebase Console, а правила из database.rules.json задеплоены.';

  let firebaseApp = null, auth = null, db = null;
  let sdkLoading = null, booting = null, booted = false, authBound = false;
  let syncTimer = null, syncingPromise = null, pendingSync = false, applying = false;

  const state = {
    sdkLoaded: false,
    available: false,
    user: null,
    status: 'idle',       // idle | loading | signed-out | syncing | synced | error | unavailable
    message: '',
    syncing: false,
    lastSyncAt: 0
  };
  const listeners = [];

  function friendlyError(message) {
    const err = new Error(message);
    err.friendly = true;
    return err;
  }
  function num(v) {
    v = Number(v);
    return isFinite(v) && v > 0 ? v : 0;
  }
  function maxNum(a, b) { return Math.max(num(a), num(b)); }
  function minPositive(a, b) {
    a = num(a); b = num(b);
    if (!a) return b;
    if (!b) return a;
    return Math.min(a, b);
  }
  function emit(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (_) {}
  }
  function withTimeout(promise, ms, message) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(friendlyError(message));
      }, ms);
      Promise.resolve(promise).then(value => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      }, err => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(err);
      });
    });
  }
  function notify() {
    const snapshot = getState();
    for (let i = 0; i < listeners.length; i++) {
      try { listeners[i](snapshot); } catch (_) {}
    }
    emit('sapper:cloud-changed', snapshot);
  }
  function isLocalMode() {
    return location.protocol === 'file:' || !/^https?:$/.test(location.protocol);
  }

  // ---------- Pure helpers ----------
  function sanitizeNickname(raw) {
    const s = String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24);
    return s || 'Игрок';
  }
  function boardKeyFor(mode, diff, dateKey) {
    if (mode === 'run') return 'run';
    if (mode === 'daily') return 'daily-' + (dateKey || C.dateKey());
    return 'classic-' + (diff === 'mid' || diff === 'hard' ? diff : 'easy');
  }
  function validBoardKey(key) {
    return /^classic-(easy|mid|hard)$/.test(key) || key === 'run' || /^daily-\d{4}-\d{2}-\d{2}$/.test(key);
  }
  function medalRank(m) { return m === 'gold' ? 2 : m === 'silver' ? 1 : 0; }

  function mergeAchievements(a, b) {
    const x = a && typeof a === 'object' ? a : {};
    const y = b && typeof b === 'object' ? b : {};
    const out = {};
    Object.keys(Object.assign({}, x, y)).forEach(k => {
      if (x[k] && y[k]) {
        out[k] = (typeof x[k] === 'number' && typeof y[k] === 'number') ? Math.min(x[k], y[k]) : true;
      } else {
        out[k] = x[k] || y[k];
      }
    });
    return out;
  }

  function mergeStats(a, b) {
    const A = a && typeof a === 'object' ? a : {};
    const B = b && typeof b === 'object' ? b : {};
    const out = S.emptyStats();
    out.games = maxNum(A.games, B.games);
    out.wins = maxNum(A.wins, B.wins);
    out.bestStreak = maxNum(A.bestStreak, B.bestStreak);

    Object.keys(out.classic).forEach(k => {
      const x = (A.classic && A.classic[k]) || {};
      const y = (B.classic && B.classic[k]) || {};
      out.classic[k] = {
        games: maxNum(x.games, y.games),
        wins: maxNum(x.wins, y.wins),
        bestScore: maxNum(x.bestScore, y.bestScore),
        bestTime: minPositive(x.bestTime, y.bestTime)
      };
    });

    const ra = A.run || {}, rb = B.run || {};
    out.run = {
      games: maxNum(ra.games, rb.games),
      wins: maxNum(ra.wins, rb.wins),
      bestScore: maxNum(ra.bestScore, rb.bestScore),
      bestRound: maxNum(ra.bestRound, rb.bestRound)
    };

    const da = A.daily && typeof A.daily === 'object' ? A.daily : {};
    const dbb = B.daily && typeof B.daily === 'object' ? B.daily : {};
    const dates = {};
    const allDates = Object.assign({}, da.dates || {}, dbb.dates || {});
    Object.keys(allDates).forEach(k => {
      const x = (da.dates && da.dates[k]) || {};
      const y = (dbb.dates && dbb.dates[k]) || {};
      const xm = x.medal || '', ym = y.medal || '';
      dates[k] = {
        games: maxNum(x.games, y.games),
        wins: maxNum(x.wins, y.wins),
        bestScore: maxNum(x.bestScore, y.bestScore),
        bestTime: minPositive(x.bestTime, y.bestTime),
        medal: medalRank(xm) >= medalRank(ym) ? xm : ym,
        perfect: !!(x.perfect || y.perfect)
      };
    });
    const lastX = String(da.lastDate || ''), lastY = String(dbb.lastDate || '');
    const lastDate = lastX >= lastY ? lastX : lastY;
    const streak = lastX === lastY ? maxNum(da.streak, dbb.streak) : (lastX > lastY ? num(da.streak) : num(dbb.streak));
    out.daily = {
      dates,
      streak,
      bestStreak: maxNum(da.bestStreak, dbb.bestStreak),
      lastDate
    };

    const ma = A.meta || {}, mb = B.meta || {};
    out.meta = {
      treasures: maxNum(ma.treasures, mb.treasures),
      scans: maxNum(ma.scans, mb.scans),
      safeOpens: maxNum(ma.safeOpens, mb.safeOpens),
      minesDefused: maxNum(ma.minesDefused, mb.minesDefused),
      perfectWins: maxNum(ma.perfectWins, mb.perfectWins),
      noScannerWins: maxNum(ma.noScannerWins, mb.noScannerWins),
      maxCombo: Math.max(1, maxNum(ma.maxCombo, mb.maxCombo))
    };
    out.achievements = mergeAchievements(A.achievements, B.achievements);
    return out;
  }

  function mergeRecentGames(a, b) {
    const map = new Map();
    function add(list) {
      (Array.isArray(list) ? list : []).forEach(g => {
        if (!g || typeof g !== 'object') return;
        const key = [g.at || 0, g.seed || '', g.mode || '', g.diff || '', g.dateKey || '', g.won ? 1 : 0, g.score || 0, g.time || 0, g.round || 0].join('|');
        if (!map.has(key)) map.set(key, g);
      });
    }
    add(a); add(b);
    return Array.from(map.values()).sort((x, y) => num(y.at) - num(x.at)).slice(0, 10);
  }

  function mergeTrainer(a, b) {
    const map = new Map();
    function add(list) {
      (Array.isArray(list) ? list : []).forEach(item => {
        if (!item || typeof item !== 'object') return;
        const id = item.id || [item.at || 0, item.seed || '', item.mode || '', item.diff || ''].join('|');
        const normalized = Object.assign({}, item, { id });
        const prev = map.get(id);
        if (!prev || num(normalized.at) >= num(prev.at)) map.set(id, normalized);
      });
    }
    add(a); add(b);
    return Array.from(map.values()).sort((x, y) => num(y.at) - num(x.at)).slice(0, 20);
  }

  function mergeChallenges(a, b) {
    const map = new Map();
    function mergeOne(prev, next) {
      const out = Object.assign({}, prev, next);
      out.id = prev.id || next.id;
      out.at = Math.max(num(prev.at), num(next.at));
      const mines = [prev.mine, next.mine].filter(Boolean);
      if (mines.length) out.mine = mines.reduce((best, m) => S.compareChallengeResult(m, best) > 0 ? m : best);
      const chs = [prev.challenger, next.challenger].filter(Boolean);
      if (chs.length) out.challenger = chs.reduce((best, c) => S.compareChallengeResult(c, best) > 0 ? c : best);
      return out;
    }
    function add(list) {
      (Array.isArray(list) ? list : []).forEach(item => {
        if (!item || typeof item !== 'object') return;
        const id = item.id || [item.mode || 'classic', item.diff || 'easy', item.seed || '', item.daily ? (item.dateKey || '') : ''].join('|');
        const normalized = Object.assign({}, item, { id });
        const prev = map.get(id);
        map.set(id, prev ? mergeOne(prev, normalized) : normalized);
      });
    }
    add(a); add(b);
    return Array.from(map.values()).sort((x, y) => num(y.at) - num(x.at)).slice(0, 30);
  }

  // Idempotent merge of two progress snapshots (no double-counting).
  // Counters take max; records/bests keep the better value; daily dates, trainer,
  // recent games, challenges and achievements are unioned.
  function mergeProgress(local, cloud) {
    const A = local && typeof local === 'object' ? local : {};
    const B = cloud && typeof cloud === 'object' ? cloud : {};
    const ba = A.best || {}, bb = B.best || {};
    return {
      schema: 1,
      best: {
        easy: maxNum(ba.easy, bb.easy),
        mid: maxNum(ba.mid, bb.mid),
        hard: maxNum(ba.hard, bb.hard),
        run: maxNum(ba.run, bb.run)
      },
      stats: mergeStats(A.stats, B.stats),
      recentGames: mergeRecentGames(A.recentGames, B.recentGames),
      trainer: mergeTrainer(A.trainer, B.trainer),
      challenges: mergeChallenges(A.challenges, B.challenges)
    };
  }

  function collectLeaderboardEntries(progress, uid, nickname, todayKey) {
    if (!uid) return [];
    const p = progress || {};
    const stats = p.stats || S.emptyStats();
    const name = sanitizeNickname(nickname);
    const entries = [];
    Object.keys(C.DIFFS).forEach(diff => {
      const slot = stats.classic && stats.classic[diff];
      if (slot && num(slot.wins) > 0 && num(slot.bestScore) > 0) {
        entries.push({
          boardKey: 'classic-' + diff,
          entry: { uid, name, score: num(slot.bestScore), time: num(slot.bestTime) }
        });
      }
    });
    const runBest = Math.max(num(p.best && p.best.run), num(stats.run && stats.run.bestScore));
    if (runBest > 0) {
      entries.push({ boardKey: 'run', entry: { uid, name, score: runBest, time: 0 } });
    }
    const day = todayKey || C.dateKey();
    const daily = stats.daily && stats.daily.dates && stats.daily.dates[day];
    if (daily && num(daily.wins) > 0 && num(daily.bestScore) > 0) {
      entries.push({
        boardKey: 'daily-' + day,
        entry: { uid, name, score: num(daily.bestScore), time: num(daily.bestTime) }
      });
    }
    return entries;
  }

  // ---------- Local progress <-> Firebase ----------
  function snapshotProgress() {
    const stats = S.loadStats();
    return {
      schema: 1,
      best: {
        easy: S.getBest('classic', 'easy'),
        mid: S.getBest('classic', 'mid'),
        hard: S.getBest('classic', 'hard'),
        run: S.getRunBest()
      },
      stats,
      recentGames: S.getRecentGames(),
      trainer: S.getTrainerItems(),
      challenges: S.getChallenges()
    };
  }

  function applyProgress(progress) {
    if (!progress) return;
    applying = true;
    try {
      const best = progress.best || {};
      S.setBest('classic', 'easy', num(best.easy));
      S.setBest('classic', 'mid', num(best.mid));
      S.setBest('classic', 'hard', num(best.hard));
      S.setRunBest(num(best.run));
      S.saveStats(progress.stats || S.emptyStats());
      S.setJSON('recent-games', Array.isArray(progress.recentGames) ? progress.recentGames.slice(0, 10) : []);
      S.setJSON('trainer', Array.isArray(progress.trainer) ? progress.trainer.slice(0, 20) : []);
      S.setJSON('challenges', Array.isArray(progress.challenges) ? progress.challenges.slice(0, 30) : []);
    } finally {
      applying = false;
    }
    emit('sapper:progress-synced', { progress });
  }

  function hasConfig() {
    const cfg = window.SAPPER_FIREBASE_CONFIG;
    return !!(cfg && cfg.apiKey && cfg.projectId && cfg.appId && cfg.databaseURL);
  }
  // ---------- Co-op pure helpers ----------
  const COOP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function makeCoopCode(randFn) {
    const rnd = typeof randFn === 'function' ? randFn : Math.random;
    let out = '';
    for (let i = 0; i < 5; i++) out += COOP_ALPHABET[Math.floor(rnd() * COOP_ALPHABET.length) % COOP_ALPHABET.length];
    return out;
  }
  function normalizeCoopCode(raw) {
    return String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  }
  function validCoopCode(code) {
    return /^[A-Z0-9]{5}$/.test(String(code || ''));
  }
  function nextCoopTurn(order, uid) {
    const list = Array.isArray(order) ? order.filter(Boolean) : [];
    if (!list.length) return '';
    const idx = list.indexOf(uid);
    if (idx < 0) return list[0];
    return list[(idx + 1) % list.length];
  }
  // Pure room update for a rematch in the same room: only the host may start it,
  // and only after the previous game is finished. Returns { room } or { error }.
  function planCoopRestart(room, uid, options, seed, now) {
    if (!room || typeof room !== 'object') return { error: 'Комната не найдена.' };
    if (room.hostUid !== uid) return { error: 'Начать новую игру может только создатель комнаты.' };
    if (room.status !== 'won' && room.status !== 'lost') return { error: 'Новую игру можно начать только после завершения текущей.' };
    const players = room.players && typeof room.players === 'object' ? room.players : {};
    const order = (Array.isArray(room.order) ? room.order : Object.keys(players)).filter(x => players[x]);
    if (!order.length) return { error: 'В комнате нет игроков.' };
    const opts = options && typeof options === 'object' ? options : {};
    const prevDiff = (room.diff === 'mid' || room.diff === 'hard') ? room.diff : 'easy';
    const mode = opts.mode === undefined ? (room.mode === 'run' ? 'run' : 'classic') : (opts.mode === 'run' ? 'run' : 'classic');
    const optDiff = (opts.diff === 'mid' || opts.diff === 'hard' || opts.diff === 'easy') ? opts.diff : '';
    const diff = mode === 'run' ? 'easy' : (optDiff || prevDiff);
    const stamp = now || Date.now();
    const next = Object.assign({}, room, {
      mode,
      diff,
      seed: String(seed || C.makeSeed()),
      status: 'playing',
      order,
      turnUid: order[0],
      seq: 0,
      apLeft: C.COOP_AP.perTurn,
      gameNo: (Number(room.gameNo) || 0) + 1,
      startedAt: stamp,
      finishedAt: 0,
      updatedAt: stamp
    });
    delete next.actions;
    return { room: next };
  }
  function sanitizeCoopAction(action) {
    if (!action || typeof action !== 'object') return null;
    const kind = String(action.kind || '');
    if (kind === 'flag') {
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i > 10000) return null;
      return { kind, i, on: action.on !== false };
    }
    if (kind === 'open' || kind === 'chord' || kind === 'scan' || kind === 'safe') {
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i > 10000) return null;
      return { kind, i };
    }
    if (kind === 'buy') {
      const item = String(action.item || '');
      if (['scan', 'shield', 'safe', 'life'].indexOf(item) < 0) return null;
      return { kind, item };
    }
    if (kind === 'nextRound' || kind === 'pass') return { kind };
    return null;
  }
  // Action points: cost of an already-sanitized action. Placing a flag costs 2,
  // removing it is free; shop purchases and passing the turn are free.
  function coopActionCost(action) {
    if (!action || typeof action !== 'object') return 0;
    const costs = C.COOP_AP.costs;
    if (action.kind === 'flag') return action.on === false ? costs.unflag : costs.flag;
    return action.kind && Object.prototype.hasOwnProperty.call(costs, action.kind) ? costs[action.kind] : 0;
  }
  // Remaining AP of the current turn. Legacy rooms without apLeft start with a full pool.
  function coopRoomApLeft(room) {
    if (!room || typeof room !== 'object') return 0;
    if (room.apLeft === undefined || room.apLeft === null) return C.COOP_AP.perTurn;
    const v = Number(room.apLeft);
    if (!isFinite(v)) return C.COOP_AP.perTurn;
    return Math.max(0, Math.min(C.COOP_AP.perTurn, Math.floor(v)));
  }
  // Pure apply of one room action: validates turn/AP, appends the action and
  // advances the turn when AP runs out (or immediately for pass/nextRound).
  // Shop purchases cost 0 AP, do not switch turns and are allowed to both players.
  // Returns { room } or { error }.
  function planCoopAction(room, uid, rawAction, now) {
    if (!room || typeof room !== 'object') return { error: 'Комната не найдена.' };
    const clean = sanitizeCoopAction(rawAction);
    if (!clean) return { error: 'Недопустимое действие.' };
    if (room.status !== 'playing') return { error: 'Игра в комнате не идёт.' };
    const players = room.players && typeof room.players === 'object' ? room.players : {};
    const order = (Array.isArray(room.order) ? room.order : Object.keys(players)).filter(x => players[x]);
    if (order.indexOf(uid) < 0) return { error: 'Вы не в этой комнате.' };
    const isBuy = clean.kind === 'buy';
    if (!isBuy && room.turnUid !== uid) return { error: 'Сейчас ход другого игрока.' };
    const perTurn = C.COOP_AP.perTurn;
    let ap = coopRoomApLeft(room);
    const cost = coopActionCost(clean);
    if (cost > ap) return { error: `Не хватает очков действия: нужно ${cost}, осталось ${ap}.` };
    const stamp = now || Date.now();
    const seq = (Number(room.seq) || 0) + 1;
    const next = Object.assign({}, room);
    next.actions = Object.assign({}, room.actions && typeof room.actions === 'object' ? room.actions : {});
    next.actions['a' + seq] = Object.assign({ seq, uid, at: stamp }, clean);
    next.seq = seq;
    if (clean.kind === 'pass' || clean.kind === 'nextRound') {
      next.turnUid = nextCoopTurn(order, uid);
      next.apLeft = perTurn;
    } else if (isBuy) {
      next.apLeft = ap;
    } else {
      ap -= cost;
      if (ap <= 0) {
        next.turnUid = nextCoopTurn(order, uid);
        next.apLeft = perTurn;
      } else {
        next.apLeft = ap;
      }
    }
    next.updatedAt = stamp;
    return { room: next };
  }

  function getLocalNickname() {
    const saved = S.get(NICK_KEY, '');
    if (saved) return sanitizeNickname(saved);
    const fallback = state.user && state.user.name ? state.user.name : 'Игрок';
    return sanitizeNickname(fallback);
  }
  function setLocalNickname(name) {
    const nick = sanitizeNickname(name);
    S.set(NICK_KEY, nick);
    return nick;
  }

  function describeError(err) {
    if (err && err.friendly && err.message) return err.message;
    const code = String((err && err.code) || '');
    const msg = String((err && err.message) || err || 'Неизвестная ошибка');
    const all = code + ' ' + msg;
    if (/unauthorized-domain|unauthorized domain/i.test(all)) return 'Этот домен не разрешён в Firebase Authentication → Settings → Authorized domains.';
    if (/operation-not-allowed/i.test(all)) return 'Вход через Google не включён. Откройте Firebase Console → Authentication → Sign-in method и включите Google.';
    if (/popup-blocked/i.test(all)) return 'Браузер заблокировал окно входа. Разрешите всплывающие окна и попробуйте снова.';
    if (/popup-closed-by-user|cancelled-popup-request/i.test(all)) return 'Окно входа закрыто.';
    if (/network-request-failed|unavailable|failed to fetch|network|disconnected/i.test(all)) return 'Нет соединения с Firebase. Проверьте интернет и повторите.';
    if (/configuration[-_]not[-_]found/i.test(all)) return 'Firebase Authentication ещё не настроена. Откройте Firebase Console → Authentication → «Начать» и включите Google в разделе Sign-in method.';
    if (/databaseURL|invalid.*database|database.*not found|failed-precondition|not-found|does not exist/i.test(all)) return 'Realtime Database недоступна. Проверьте databaseURL в js/firebase-config.js и что база создана в Firebase Console.';
    if (/permission[_-]denied|insufficient permissions/i.test(all)) return 'Нет доступа к данным. Проверьте, что правила из database.rules.json задеплоены (firebase deploy).';
    if (/api-key|invalid-api-key/i.test(all)) return 'Неверный Firebase config в js/firebase-config.js.';
    return 'Ошибка Firebase: ' + msg;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => reject(friendlyError('Не удалось загрузить Firebase SDK. Проверьте подключение к интернету.'));
      document.head.appendChild(s);
    });
  }

  // Optional App Check attestation. Enabled only when the owner adds an
  // appCheckSiteKey (reCAPTCHA v3) to js/firebase-config.js and enforces
  // App Check for Realtime Database in Firebase Console. Never blocks play.
  async function ensureAppCheck() {
    const siteKey = window.SAPPER_FIREBASE_CONFIG && window.SAPPER_FIREBASE_CONFIG.appCheckSiteKey;
    if (!siteKey || window.__sapperAppCheckInit) return;
    window.__sapperAppCheckInit = true;
    try {
      if (!window.firebase.appCheck) await loadScript(SDK_BASE + 'firebase-app-check-compat.js');
      if (typeof window.firebase.initializeAppCheck === 'function' && firebaseApp) {
        window.firebase.initializeAppCheck(firebaseApp, {
          provider: new window.firebase.appCheck.ReCaptchaV3Provider(siteKey),
          isTokenAutoRefreshEnabled: true
        });
      } else if (window.firebase.appCheck && typeof window.firebase.appCheck().activate === 'function') {
        window.firebase.appCheck().activate(siteKey, true);
      }
    } catch (_) { /* App Check is best-effort; normal Firebase auth still works */ }
  }

  function ensureSdk() {
    if (sdkLoading) return sdkLoading;
    sdkLoading = (async () => {
      if (isLocalMode()) throw friendlyError(FILE_MSG);
      if (!hasConfig()) throw friendlyError('Firebase не настроен: проверьте js/firebase-config.js.');
      state.status = 'loading';
      state.message = '';
      notify();

      if (!window.firebase) {
        for (let i = 0; i < SDK_FILES.length; i++) await loadScript(SDK_BASE + SDK_FILES[i]);
      }
      if (!window.firebase) throw friendlyError('Не удалось загрузить Firebase SDK.');
      if (!firebaseApp) {
        firebaseApp = (window.firebase.apps && window.firebase.apps.length)
          ? window.firebase.app()
          : window.firebase.initializeApp(window.SAPPER_FIREBASE_CONFIG);
        auth = window.firebase.auth();
        db = window.firebase.database();
        await ensureAppCheck();
      }
      if (!authBound) {
        authBound = true;
        auth.onAuthStateChanged(onAuth);
      }
      state.sdkLoaded = true;
      state.available = true;
      notify();
      return { auth, db };
    })();
    sdkLoading.catch(() => { sdkLoading = null; });
    return sdkLoading;
  }

  function startCloud() {
    if (booting) return booting;
    booting = ensureSdk().then(() => {
      state.available = true;
      if (!state.user) {
        state.status = 'signed-out';
        state.message = '';
        notify();
      }
      return true;
    }).catch(err => {
      booting = null;
      state.available = false;
      state.status = 'unavailable';
      state.message = describeError(err);
      notify();
      return false;
    });
    return booting;
  }

  function onAuth(user) {
    if (user) {
      state.user = {
        uid: user.uid,
        name: user.displayName || '',
        email: user.email || ''
      };
      if (!S.get(NICK_KEY, '')) setLocalNickname(user.displayName || 'Игрок');
      state.status = 'syncing';
      state.message = '';
      notify();
      syncSoon(0);
    } else {
      state.user = null;
      state.syncing = false;
      state.status = state.available ? 'signed-out' : 'unavailable';
      state.message = '';
      notify();
    }
  }

  function syncSoon(delay) {
    if (!state.user) return;
    clearTimeout(syncTimer);
    const wait = delay === undefined ? 1200 : delay;
    syncTimer = setTimeout(() => { syncNow().catch(() => {}); }, wait);
  }

  function publishBests(progress, uid, nickname) {
    const entries = collectLeaderboardEntries(progress, uid, nickname);
    if (!entries.length) return Promise.resolve();
    const published = S.getJSON(PUBLISHED_KEY, {});
    const map = published && typeof published === 'object' ? published : {};
    const changed = entries.filter(({ boardKey, entry }) => {
      const prev = map[boardKey];
      return !prev || num(prev.score) !== entry.score || num(prev.time) !== entry.time || sanitizeNickname(prev.name) !== entry.name;
    });
    if (!changed.length) return Promise.resolve();
    const stamp = Date.now();
    const writes = changed.map(({ boardKey, entry }) =>
      db.ref('boards/' + boardKey + '/' + uid).set(Object.assign({}, entry, { updatedAtMs: stamp }))
    );
    return Promise.all(writes).then(() => {
      changed.forEach(({ boardKey, entry }) => {
        map[boardKey] = { score: entry.score, time: entry.time, name: entry.name };
      });
      S.setJSON(PUBLISHED_KEY, map);
    });
  }

  function syncNow() {
    if (!state.user) return Promise.resolve(null);
    if (syncingPromise) { pendingSync = true; return syncingPromise; }
    syncingPromise = (async () => {
      state.syncing = true;
      state.status = 'syncing';
      state.message = '';
      notify();
      let uid = '';
      try {
        await ensureSdk();
        uid = state.user && state.user.uid;
        if (!uid) return null;
        const userRef = db.ref('users/' + uid);
        const nickname = getLocalNickname();
        // Read-modify-write inside an RTDB transaction: if another device changes
        // the profile concurrently, the callback re-runs with the fresh server
        // value and merges again instead of overwriting the other device's progress.
        let mergedFallback = null;
        const result = await withTimeout(userRef.transaction(current => {
          const local = snapshotProgress();
          const cloud = current && current.progress ? current.progress : null;
          const merged = cloud ? mergeProgress(local, cloud) : local;
          mergedFallback = merged;
          return {
            schema: 1,
            nickname,
            progress: merged,
            updatedAtMs: Date.now()
          };
        }, undefined, false), 10000, DB_TIMEOUT_MSG);
        if (!result || !result.committed) {
          throw friendlyError('Не удалось синхронизировать прогресс: данные изменились. Повторите ещё раз.');
        }
        const saved = result.snapshot ? result.snapshot.val() : null;
        const merged = (saved && saved.progress) || mergedFallback;
        applyProgress(merged);
        await withTimeout(publishBests(merged, uid, nickname), 10000, DB_TIMEOUT_MSG);
        state.lastSyncAt = Date.now();
        state.syncing = false;
        state.status = 'synced';
        state.message = '';
        notify();
        return merged;
      } catch (err) {
        state.syncing = false;
        if (!state.user || (uid && state.user.uid !== uid)) {
          state.status = 'signed-out';
          state.message = '';
          notify();
          return null;
        }
        state.status = 'error';
        state.message = describeError(err);
        notify();
        throw friendlyError(state.message);
      } finally {
        syncingPromise = null;
        if (pendingSync && state.user) {
          pendingSync = false;
          syncSoon(250);
        }
      }
    })();
    return syncingPromise;
  }

  async function signInGoogle() {
    try {
      await ensureSdk();
      const provider = new window.firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await auth.signInWithPopup(provider);
    } catch (err) {
      const code = err && err.code;
      if (code === 'auth/popup-blocked') {
        try {
          const provider = new window.firebase.auth.GoogleAuthProvider();
          await auth.signInWithRedirect(provider);
          return;
        } catch (err2) {
          throw friendlyError(describeError(err2));
        }
      }
      throw friendlyError(describeError(err));
    }
  }

  async function signOut() {
    clearTimeout(syncTimer);
    pendingSync = false;
    if (!auth) {
      state.user = null;
      state.status = state.available ? 'signed-out' : 'unavailable';
      notify();
      return;
    }
    try {
      await auth.signOut();
    } catch (err) {
      throw friendlyError(describeError(err));
    }
  }

  async function setNickname(value) {
    const nick = setLocalNickname(value);
    notify();
    if (!state.user) return nick;
    try {
      await ensureSdk();
      const uid = state.user.uid;
      await withTimeout(db.ref('users/' + uid).update({ nickname: nick, updatedAtMs: Date.now() }), 10000, DB_TIMEOUT_MSG);
      const published = S.getJSON(PUBLISHED_KEY, {});
      if (published && typeof published === 'object') {
        Object.keys(published).forEach(k => { if (published[k]) published[k].name = ''; });
        S.setJSON(PUBLISHED_KEY, published);
      }
      await withTimeout(publishBests(snapshotProgress(), uid, nick), 10000, DB_TIMEOUT_MSG);
      notify();
      return nick;
    } catch (err) {
      throw friendlyError(describeError(err));
    }
  }

  async function fetchLeaderboard(boardKey) {
    if (!validBoardKey(boardKey)) throw friendlyError('Неизвестный рейтинг.');
    try {
      await ensureSdk();
      const snap = await withTimeout(db.ref('boards/' + boardKey)
        .orderByChild('score').limitToLast(50).once('value'), 10000, DB_TIMEOUT_MSG);
      const rows = [];
      snap.forEach(child => {
        const v = child.val() || {};
        rows.push({
          uid: child.key,
          name: sanitizeNickname(v.name),
          score: num(v.score),
          time: num(v.time)
        });
      });
      const timeRank = t => t > 0 ? t : Infinity;
      rows.sort((a, b) => (b.score - a.score) || (timeRank(a.time) - timeRank(b.time)) || a.name.localeCompare(b.name, 'ru'));
      return rows.slice(0, 20);
    } catch (err) {
      throw friendlyError(describeError(err));
    }
  }

  // ---------- Co-op rooms (Realtime Database) ----------
  async function requireCoopUser() {
    await ensureSdk();
    if (!state.user) throw friendlyError('Войдите через Google в разделе «☁️ Облако», чтобы играть в кооператив.');
    return state.user;
  }

  async function createCoopRoom(options) {
    const user = await requireCoopUser();
    const opts = options || {};
    const mode = opts.mode === 'run' ? 'run' : 'classic';
    const diff = mode === 'run' ? 'easy' : (['easy', 'mid', 'hard'].indexOf(opts.diff) >= 0 ? opts.diff : 'easy');
    const uid = user.uid;
    const nickname = getLocalNickname();
    const refRoot = db.ref('rooms');
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = makeCoopCode();
      const now = Date.now();
      const room = {
        code,
        hostUid: uid,
        createdAt: now,
        updatedAt: now,
        mode,
        diff,
        seed: C.makeSeed(),
        status: 'lobby',
        players: { [uid]: { name: nickname, joinedAt: now } },
        order: [uid],
        turnUid: uid,
        seq: 0,
        apLeft: C.COOP_AP.perTurn,
        gameNo: 0,
        startedAt: 0,
        finishedAt: 0
      };
      const result = await withTimeout(refRoot.child(code).transaction(cur => (cur ? undefined : room)), 10000, DB_TIMEOUT_MSG);
      if (result.committed) return result.snapshot.val();
    }
    throw friendlyError('Не удалось создать комнату. Попробуйте ещё раз.');
  }

  async function joinCoopRoom(rawCode) {
    const code = normalizeCoopCode(rawCode);
    if (!/^[A-Z0-9]{5}$/.test(code)) throw friendlyError('Код комнаты — 5 латинских букв или цифр.');
    const user = await requireCoopUser();
    const uid = user.uid;
    const nickname = getLocalNickname();
    const now = Date.now();
    let rejectMsg = '';
    const ref = db.ref('rooms/' + code);
    // Warm the local cache first: an RTDB transaction starts from cached data
    // and aborting on a "null" cache would reject a perfectly valid room.
    const pre = await withTimeout(ref.once('value'), 10000, DB_TIMEOUT_MSG);
    if (!pre.exists()) throw friendlyError('Комната не найдена. Проверьте код.');
    const result = await withTimeout(ref.transaction(room => {
      // A fresh client has no local cache, so the first callback receives null
      // even when the room exists on the server. Returning null (instead of
      // undefined) forces a server round-trip so the callback is retried with
      // the real room data; undefined would abort immediately.
      if (room === null || room === undefined) return null;
      if (typeof room !== 'object') return room;
      if (room.status === 'won' || room.status === 'lost') { rejectMsg = 'Игра в этой комнате уже завершена.'; return; }
      room.players = room.players && typeof room.players === 'object' ? room.players : {};
      const existingOrder = Array.isArray(room.order) ? room.order.filter(Boolean) : Object.keys(room.players);
      if (!room.players[uid]) {
        const count = Object.keys(room.players).length;
        if (count >= 2) { rejectMsg = 'В комнате уже максимум игроков (2).'; return; }
        room.players[uid] = { name: nickname, joinedAt: now };
        if (existingOrder.indexOf(uid) < 0) existingOrder.push(uid);
        rejectMsg = '';
      } else {
        room.players[uid].name = nickname;
      }
      room.order = existingOrder;
      if (!room.turnUid) room.turnUid = room.order[0] || uid;
      room.updatedAt = now;
      return room;
    }), 10000, DB_TIMEOUT_MSG);
    if (!result.committed) throw friendlyError(rejectMsg || 'Не удалось войти в комнату.');
    const joined = result.snapshot ? result.snapshot.val() : null;
    if (!joined) throw friendlyError('Комната не найдена. Проверьте код.');
    return joined;
  }

  async function leaveCoopRoom(rawCode) {
    const code = normalizeCoopCode(rawCode);
    if (!validCoopCode(code)) return;
    const uid = state.user && state.user.uid;
    if (!uid) return;
    await ensureSdk();
    const ref = db.ref('rooms/' + code);
    await withTimeout(ref.transaction(room => {
      if (room === null || room === undefined) return null;
      if (typeof room !== 'object') return room;
      const players = room.players && typeof room.players === 'object' ? room.players : {};
      const oldOrder = Array.isArray(room.order) ? room.order.slice() : Object.keys(players);
      delete players[uid];
      const remaining = Object.keys(players);
      if (!remaining.length) return null;
      room.players = players;
      room.order = oldOrder.filter(x => x !== uid && players[x]);
      if (!room.order.length) room.order = remaining;
      if (room.hostUid === uid) room.hostUid = room.order[0];
      if (!room.turnUid || room.turnUid === uid || !players[room.turnUid]) {
        const next = nextCoopTurn(oldOrder, uid);
        room.turnUid = room.order.indexOf(next) >= 0 ? next : room.order[0];
        room.apLeft = C.COOP_AP.perTurn;
      }
      if (room.status === 'playing' && remaining.length < 1) room.status = 'lost';
      room.updatedAt = Date.now();
      return room;
    }), 10000, DB_TIMEOUT_MSG);
  }

  async function startCoopRoom(rawCode) {
    const code = normalizeCoopCode(rawCode);
    const user = await requireCoopUser();
    const uid = user.uid;
    let rejectMsg = '';
    const ref = db.ref('rooms/' + code);
    const result = await withTimeout(ref.transaction(room => {
      if (room === null || room === undefined) return null;
      if (typeof room !== 'object') return room;
      if (room.hostUid !== uid) { rejectMsg = 'Начать игру может только создатель комнаты.'; return; }
      if (room.status !== 'lobby') { rejectMsg = 'Игра уже началась.'; return; }
      const players = room.players && typeof room.players === 'object' ? room.players : {};
      const order = (Array.isArray(room.order) ? room.order : Object.keys(players)).filter(x => players[x]);
      if (!order.length) { rejectMsg = 'В комнате нет игроков.'; return; }
      room.order = order;
      room.status = 'playing';
      room.turnUid = order[0];
      room.apLeft = C.COOP_AP.perTurn;
      room.gameNo = (Number(room.gameNo) || 0) + 1;
      room.seq = 0;
      room.actions = {};
      room.startedAt = Date.now();
      room.finishedAt = 0;
      room.updatedAt = room.startedAt;
      return room;
    }), 10000, DB_TIMEOUT_MSG);
    if (!result.committed) throw friendlyError(rejectMsg || 'Не удалось начать игру.');
    const started = result.snapshot ? result.snapshot.val() : null;
    if (!started) throw friendlyError('Комната не найдена.');
    return started;
  }

  // Start a fresh game in the same room after the previous one ended.
  // Players stay in the room; actions and turn order are reset, seed is new.
  async function restartCoopRoom(rawCode, options) {
    const code = normalizeCoopCode(rawCode);
    if (!validCoopCode(code)) throw friendlyError('Неверный код комнаты.');
    const user = await requireCoopUser();
    const uid = user.uid;
    const ref = db.ref('rooms/' + code);
    const seed = C.makeSeed();
    const now = Date.now();
    let plan = null;
    const result = await withTimeout(ref.transaction(room => {
      if (room === null || room === undefined) return null;
      if (typeof room !== 'object') return room;
      plan = planCoopRestart(room, uid, options, seed, now);
      if (plan.error) return;
      return plan.room;
    }), 10000, DB_TIMEOUT_MSG);
    if (!result.committed) throw friendlyError((plan && plan.error) || 'Не удалось начать новую игру.');
    const restarted = result.snapshot ? result.snapshot.val() : null;
    if (!restarted) throw friendlyError('Комната не найдена.');
    return restarted;
  }

  async function sendCoopAction(rawCode, action) {
    const code = normalizeCoopCode(rawCode);
    const clean = sanitizeCoopAction(action);
    if (!clean) throw friendlyError('Недопустимое действие.');
    const user = await requireCoopUser();
    const uid = user.uid;
    let plan = null;
    const ref = db.ref('rooms/' + code);
    const now = Date.now();
    const result = await withTimeout(ref.transaction(room => {
      if (room === null || room === undefined) return null;
      if (typeof room !== 'object') return room;
      plan = planCoopAction(room, uid, clean, now);
      if (plan.error) return;
      return plan.room;
    }), 10000, DB_TIMEOUT_MSG);
    if (!result.committed) throw friendlyError((plan && plan.error) || 'Действие отклонено.');
    const updated = result.snapshot ? result.snapshot.val() : null;
    if (!updated) throw friendlyError('Комната не найдена.');
    return updated;
  }

  async function finishCoopRoom(rawCode, status) {
    if (status !== 'won' && status !== 'lost') return;
    const code = normalizeCoopCode(rawCode);
    if (!validCoopCode(code)) return;
    const uid = state.user && state.user.uid;
    if (!uid) return;
    try {
      await ensureSdk();
      await withTimeout(db.ref('rooms/' + code).transaction(room => {
        if (room === null || room === undefined) return null;
        if (typeof room !== 'object') return room;
        if (room.status !== 'playing') return;
        room.status = status;
        room.finishedAt = Date.now();
        room.updatedAt = Date.now();
        return room;
      }), 10000, DB_TIMEOUT_MSG);
    } catch (_) {}
  }

  async function subscribeCoopRoom(rawCode, onValue, onError) {
    const code = normalizeCoopCode(rawCode);
    if (!validCoopCode(code)) throw friendlyError('Неверный код комнаты.');
    await ensureSdk();
    const ref = db.ref('rooms/' + code);
    const handler = snap => { try { onValue(snap.val()); } catch (_) {} };
    const errHandler = err => { if (onError) { try { onError(friendlyError(describeError(err))); } catch (_) {} } };
    ref.on('value', handler, errHandler);
    return () => { try { ref.off('value', handler); } catch (_) {} };
  }

  function retry() {
    sdkLoading = null;
    booting = null;
    state.sdkLoaded = false;
    state.available = false;
    state.status = 'loading';
    state.message = '';
    notify();
    return startCloud();
  }

  function init() {
    if (booted) return;
    booted = true;
    if (S.onProgressChange) {
      S.onProgressChange(() => {
        if (!applying && state.user) syncSoon();
      });
    }
    if (isLocalMode()) {
      state.status = 'unavailable';
      state.message = FILE_MSG;
      notify();
      return;
    }
    const boot = () => { startCloud(); };
    if (document.readyState === 'complete') setTimeout(boot, 60);
    else window.addEventListener('load', () => setTimeout(boot, 60), { once: true });
  }

  function onGameFinished() {
    if (!state.user) return;
    syncSoon(300);
  }

  function getState() {
    let nickname = 'Игрок';
    try { nickname = getLocalNickname(); } catch (_) {}
    return {
      configured: hasConfig(),
      fileProtocol: isLocalMode(),
      available: state.available,
      sdkLoaded: state.sdkLoaded,
      user: state.user ? { uid: state.user.uid, name: state.user.name, email: state.user.email } : null,
      status: state.status,
      message: state.message,
      syncing: state.syncing,
      lastSyncAt: state.lastSyncAt,
      nickname
    };
  }

  Sapper.cloud = {
    init,
    retry,
    ensureReady: ensureSdk,
    getState,
    onGameFinished,
    syncNow,
    syncSoon: () => syncSoon(),
    signInGoogle,
    signOut,
    setNickname,
    fetchLeaderboard,
    getLocalNickname,
    createCoopRoom,
    joinCoopRoom,
    leaveCoopRoom,
    startCoopRoom,
    restartCoopRoom,
    sendCoopAction,
    finishCoopRoom,
    subscribeCoopRoom,
    // Pure / testable helpers
    sanitizeNickname,
    boardKeyFor,
    validBoardKey,
    mergeProgress,
    collectLeaderboardEntries,
    snapshotProgress,
    applyProgress,
    makeCoopCode,
    normalizeCoopCode,
    validCoopCode,
    nextCoopTurn,
    planCoopRestart,
    planCoopAction,
    coopActionCost,
    coopRoomApLeft,
    sanitizeCoopAction
  };
})();
