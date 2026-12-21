(() => {
  'use strict';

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
  const SHOP = {
    scan:   { price: 150, name: 'Сканер' },
    shield: { price: 350, name: 'Щит', max: 2 },
    safe:   { price: 250, name: 'Безопасное открытие' },
    life:   { price: 700, name: 'Второй шанс', max: 1 } // 2x shield, once per round
  };
  const $ = id => document.getElementById(id);
  const boardEl = $('board');

  // ---------- Seeded RNG ----------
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
  function makeSeed() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  let seed = '';
  let runBaseSeed = '';
  let rng = Math.random;
  function setSeed(s) {
    seed = String(s || makeSeed());
    const h = xmur3(seed);
    rng = mulberry32(h());
  }
  function rand() { return rng(); }

  let mode = 'classic'; // 'classic' | 'run'
  let diffKey = 'easy';
  let cfg = { ...DIFFS[diffKey] };

  // run state
  let runRound = 0;      // 0-based
  let runBank = 0;
  let runScore = 0;      // total earned in run (does not decrease)
  let runActive = false;
  let runShields = 0;
  let runScanners = 2;
  let runSafe = 0;
  let runExtraLife = 0; // second chance for current round (1 max)
  let runLifeBoughtThisShop = false; // only 1 purchase per shop (i.e. per round)

  // board state
  let cells = [];
  let cursor = -1;
  let started = false, ended = false;
  let openedCount = 0, flagCount = 0;
  let elapsed = 0, ticks = 0;
  let score = 0, combo = 0, maxCombo = 1, lastOpenAt = 0;
  let scanners = 3, shields = 0, safeOpens = 0;
  let treasuresFound = 0, treasuresTotal = 0;
  let timerId = null, audioCtx = null, soundOn = true;
  let trainMode = false;
  let scanArmed = false;
  let sfxVolume = 0.6;
  let hintMode = false;
  let hintTarget = null; // { index, kind: 'safe'|'mine', reason: string, sourceIdx: number }
  let paused = false;
  let pausedAccum = 0;
  let pauseStartedAt = 0;
  let lastTickAt = 0;
  let boardScale = 1;
  let reduceMotion = false;
  let colorBlind = false;

  // side panel collapse state
  let sideCollapsed = false;

  // run stats
  let runStats = { roundsWon: 0, minesDefused: 0, treasures: 0, safeOpensUsed: 0, scansUsed: 0, maxCombo: 1, time: 0 };

  // Background music / player
  const MUSIC_TRACKS = ['Music/1.mp3', 'Music/2.mp3', 'Music/3.mp3', 'Music/4.mp3','Music/5.mp3','Music/6.mp3'];
  const bgMusic = $('bgMusic');
  let musicOn = true;
  let musicVolume = 0.35;
  let musicStarted = false;
  let musicIndex = 0;
  let musicMode = 'all'; // 'all' | 'one' | 'shuffle'
  let shuffleBag = [];

  function trackName(src) {
    try { return decodeURIComponent(src.split('/').pop().replace(/\.mp3$/i, '')); } catch (_) { return src; }
  }
  function loadMusicPrefs() {
    try {
      const on = localStorage.getItem('sapper-plus-music-on');
      const vol = localStorage.getItem('sapper-plus-music-vol');
      const mode = localStorage.getItem('sapper-plus-music-mode');
      const idx = localStorage.getItem('sapper-plus-music-index');
      const sfxOn = localStorage.getItem('sapper-plus-sfx-on');
      const sfxVol = localStorage.getItem('sapper-plus-sfx-vol');
      const train = localStorage.getItem('sapper-plus-train');
      const hint = localStorage.getItem('sapper-plus-hint');
      const scale = localStorage.getItem('sapper-plus-cell-scale');
      const rm = localStorage.getItem('sapper-plus-reduce-motion');
      const cb = localStorage.getItem('sapper-plus-color-blind');
      if (on !== null) musicOn = on === '1';
      if (vol !== null && !Number.isNaN(Number(vol))) musicVolume = Math.min(1, Math.max(0, Number(vol)));
      if (mode === 'all' || mode === 'one' || mode === 'shuffle') musicMode = mode;
      if (idx !== null && !Number.isNaN(Number(idx))) musicIndex = Math.min(MUSIC_TRACKS.length - 1, Math.max(0, Number(idx)));
      if (sfxOn !== null) soundOn = sfxOn === '1';
      if (sfxVol !== null && !Number.isNaN(Number(sfxVol))) sfxVolume = Math.min(1, Math.max(0, Number(sfxVol)));
      if (train !== null) trainMode = train === '1';
      if (hint !== null) hintMode = hint === '1';
      if (scale !== null && !Number.isNaN(Number(scale))) boardScale = Math.min(1.4, Math.max(0.7, Number(scale) / 100));
      if (rm !== null) reduceMotion = rm === '1';
      if (cb !== null) colorBlind = cb === '1';
    } catch (_) {}
  }
  function saveMusicPrefs() {
    try {
      localStorage.setItem('sapper-plus-music-on', musicOn ? '1' : '0');
      localStorage.setItem('sapper-plus-music-vol', String(musicVolume));
      localStorage.setItem('sapper-plus-music-mode', musicMode);
      localStorage.setItem('sapper-plus-music-index', String(musicIndex));
      localStorage.setItem('sapper-plus-sfx-on', soundOn ? '1' : '0');
      localStorage.setItem('sapper-plus-sfx-vol', String(sfxVolume));
      localStorage.setItem('sapper-plus-train', trainMode ? '1' : '0');
      localStorage.setItem('sapper-plus-hint', hintMode ? '1' : '0');
      localStorage.setItem('sapper-plus-cell-scale', String(Math.round(boardScale * 100)));
      localStorage.setItem('sapper-plus-reduce-motion', reduceMotion ? '1' : '0');
      localStorage.setItem('sapper-plus-color-blind', colorBlind ? '1' : '0');
    } catch (_) {}
  }
  function fmtClock(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ':' + String(s).padStart(2, '0');
  }
  function updateMusicUI() {
    if (!bgMusic) return;
    $('musicVol').value = String(Math.round(musicVolume * 100));
    $('musicVolLabel').textContent = Math.round(musicVolume * 100) + '%';
    $('musicBtn').textContent = (!musicOn || bgMusic.paused) ? '▶' : '⏸';
    $('musicBtn').classList.toggle('on', musicOn && !bgMusic.paused);
    $('musicTrack').textContent = trackName(MUSIC_TRACKS[musicIndex] || '');
    const modeLabel = musicMode === 'one' ? '🔂' : (musicMode === 'shuffle' ? '🔀' : '🔁');
    const modeTitle = musicMode === 'one' ? 'Режим: повтор трека' : (musicMode === 'shuffle' ? 'Режим: случайно' : 'Режим: по порядку');
    $('musicMode').textContent = modeLabel;
    $('musicMode').title = modeTitle;
    $('musicMode').classList.toggle('on', musicMode !== 'all');
    const dur = bgMusic.duration || 0;
    const cur = bgMusic.currentTime || 0;
    $('musicTime').textContent = `${fmtClock(cur)} / ${fmtClock(dur)}`;
    if (dur > 0) $('musicSeek').value = String(Math.round((cur / dur) * 1000));
    else $('musicSeek').value = '0';
  }
  function applyMusicState() {
    if (!bgMusic) return;
    bgMusic.volume = musicVolume;
    bgMusic.loop = (musicMode === 'one');
    updateMusicUI();
  }
  function setMusicSource(index, autoplay) {
    if (!bgMusic || !MUSIC_TRACKS.length) return;
    musicIndex = (index + MUSIC_TRACKS.length) % MUSIC_TRACKS.length;
    bgMusic.src = MUSIC_TRACKS[musicIndex];
    bgMusic.loop = (musicMode === 'one');
    bgMusic.volume = musicVolume;
    saveMusicPrefs();
    updateMusicUI();
    if (autoplay && musicOn) startMusicIfNeeded();
  }
  function refillShuffleBag() {
    shuffleBag = MUSIC_TRACKS.map((_, i) => i).filter(i => i !== musicIndex);
    for (let i = shuffleBag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffleBag[i], shuffleBag[j]] = [shuffleBag[j], shuffleBag[i]];
    }
  }
  function nextTrackIndex() {
    if (musicMode === 'shuffle') {
      if (!shuffleBag.length) refillShuffleBag();
      return shuffleBag.length ? shuffleBag.shift() : musicIndex;
    }
    return (musicIndex + 1) % MUSIC_TRACKS.length;
  }
  function prevTrackIndex() {
    if (musicMode === 'shuffle') {
      if (!shuffleBag.length) refillShuffleBag();
      return shuffleBag.length ? shuffleBag.shift() : musicIndex;
    }
    return (musicIndex - 1 + MUSIC_TRACKS.length) % MUSIC_TRACKS.length;
  }
  async function startMusicIfNeeded() {
    if (!bgMusic || !musicOn) return;
    if (!bgMusic.paused) { musicStarted = true; updateMusicUI(); return; }
    if (!bgMusic.src) setMusicSource(musicIndex, false);
    bgMusic.volume = musicVolume;
    try {
      await bgMusic.play();
      musicStarted = true;
    } catch (_) {
      // Autoplay blocked; retry on first user gesture.
    }
    updateMusicUI();
  }
  function toggleMusic() {
    if (!bgMusic) return;
    if (musicOn && !bgMusic.paused) {
      musicOn = false;
      bgMusic.pause();
      saveMusicPrefs();
      updateMusicUI();
      return;
    }
    musicOn = true;
    saveMusicPrefs();
    applyMusicState();
    startMusicIfNeeded();
  }
  function setMusicVolume(v) {
    musicVolume = Math.min(1, Math.max(0, v));
    if (bgMusic) bgMusic.volume = musicVolume;
    saveMusicPrefs();
    updateMusicUI();
    if (musicOn) startMusicIfNeeded();
  }
  function playNextTrack(manual) {
    if (!MUSIC_TRACKS.length) return;
    if (musicMode === 'one' && !manual) {
      bgMusic.currentTime = 0;
      startMusicIfNeeded();
      return;
    }
    setMusicSource(nextTrackIndex(), musicOn);
  }
  function playPrevTrack() {
    if (!MUSIC_TRACKS.length) return;
    if ((bgMusic.currentTime || 0) > 3) {
      bgMusic.currentTime = 0;
      updateMusicUI();
      return;
    }
    setMusicSource(prevTrackIndex(), musicOn);
  }
  function cycleMusicMode() {
    musicMode = musicMode === 'all' ? 'one' : (musicMode === 'one' ? 'shuffle' : 'all');
    if (musicMode === 'shuffle') refillShuffleBag();
    saveMusicPrefs();
    applyMusicState();
  }
  function seekMusic(ratio) {
    if (!bgMusic || !isFinite(bgMusic.duration) || bgMusic.duration <= 0) return;
    bgMusic.currentTime = Math.max(0, Math.min(bgMusic.duration, ratio * bgMusic.duration));
    updateMusicUI();
  }

  // wire player events
  bgMusic.addEventListener('loadedmetadata', updateMusicUI);
  bgMusic.addEventListener('timeupdate', updateMusicUI);
  bgMusic.addEventListener('play', updateMusicUI);
  bgMusic.addEventListener('pause', updateMusicUI);
  bgMusic.addEventListener('ended', () => { if (musicMode !== 'one') playNextTrack(false); });
  function bestKey() {
    return mode === 'run' ? 'sapper-plus-best-run' : 'sapper-plus-best-' + diffKey;
  }
  function getBest() { return Number(localStorage.getItem(bestKey()) || 0); }
  function setBest(v) { try { localStorage.setItem(bestKey(), String(v)); } catch (_) {} }
  function getRunBest() { return Number(localStorage.getItem('sapper-plus-best-run') || 0); }
  function setRunBest(v) { try { localStorage.setItem('sapper-plus-best-run', String(v)); } catch (_) {} }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function neighbors(i) {
    const x = i % cfg.w, y = Math.floor(i / cfg.w), out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < cfg.w && ny >= 0 && ny < cfg.h) out.push(ny * cfg.w + nx);
    }
    return out;
  }

  function currentRoundCfg() {
    if (mode !== 'run') return { ...DIFFS[diffKey] };
    const r = RUN_ROUNDS[runRound];
    return { name: `Раунд ${runRound + 1}`, w: r.w, h: r.h, mines: r.mines, cell: r.cell };
  }

  function syncModeUI() {
    document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    $('difficulty').style.display = mode === 'classic' ? '' : 'none';
    $('roundBadge').style.display = mode === 'run' ? '' : 'none';
    $('shieldStat').style.display = mode === 'run' ? '' : 'none';
    $('bankStat').style.display = mode === 'run' ? '' : 'none';
    $('livesStat').style.display = mode === 'run' ? '' : 'none';
    $('safeBtn').style.display = mode === 'run' ? '' : 'none';
    if (mode === 'run') {
      $('roundVal').textContent = `${runRound + 1}/10`;
    }
  }

  function resetRunState() {
    runRound = 0;
    runBank = 0;
    runScore = 0;
    runActive = true;
    runShields = 0;
    runScanners = 2;
    runSafe = 0;
    runExtraLife = 0;
    runLifeBoughtThisShop = false;
    runStats = { roundsWon: 0, minesDefused: 0, treasures: 0, safeOpensUsed: 0, scansUsed: 0, maxCombo: 1, time: 0 };
  }

  function applyInventoryToRound() {
    if (mode === 'run') {
      scanners = runScanners;
      shields = runShields;
      safeOpens = runSafe;
    } else {
      scanners = 3;
      shields = 0;
      safeOpens = 0;
    }
  }

  function persistInventoryFromRound() {
    if (mode === 'run') {
      runScanners = scanners;
      runShields = shields;
      runSafe = safeOpens;
    }
  }
  function fitBoardCell() {
    // Fit the whole board into available width when possible (no horizontal scroll).
    const panel = boardEl.parentElement;
    if (!panel) return;
    const style = getComputedStyle(panel);
    const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const avail = Math.max(240, panel.clientWidth - pad - 4);
    const gap = 2;
    const maxByWidth = Math.floor((avail - gap * (cfg.w - 1)) / cfg.w);
    // cap by configured size and reasonable minimum
    const size = Math.max(18, Math.min(Math.round(cfg.cell * boardScale), maxByWidth));
    boardEl.style.setProperty('--cell', size + 'px');
  }

  function initRound() {
    cfg = currentRoundCfg();
    clearInterval(timerId); timerId = null;
    boardEl.innerHTML = '';
    boardEl.style.gridTemplateColumns = `repeat(${cfg.w}, var(--cell))`;
    boardEl.style.setProperty('--cell', cfg.cell + 'px');
    cells = []; cursor = -1;
    started = false; ended = false;
    openedCount = 0; flagCount = 0;
    elapsed = 0; ticks = 0;
    score = 0; combo = 0; lastOpenAt = 0;
    maxCombo = 1;
    treasuresFound = 0; treasuresTotal = 0;
    runLifeBoughtThisShop = false;
    paused = false; pauseStartedAt = 0;
    clearHint();
    conflictSet = new Set();
    setScanArmed(false);
    applyInventoryToRound();

    for (let i = 0; i < cfg.w * cfg.h; i++) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'cell';
      el.dataset.i = i;
      el.setAttribute('role', 'gridcell');
      el.addEventListener('click', () => onLeft(i));
      el.addEventListener('contextmenu', e => { e.preventDefault(); onRight(i); });
      el.addEventListener('mouseenter', () => setCursor(i));
      boardEl.appendChild(el);
      cells.push({ mine: false, open: false, flag: false, adj: 0, scan: '', treasure: false, defused: false, el });
    }

    syncModeUI();
    document.querySelectorAll('#difficulty button').forEach(b => b.classList.toggle('on', b.dataset.diff === diffKey));
    const label = mode === 'run' ? `Раунд ${runRound + 1}/10` : cfg.name;
    setStatus(`${label}: поле ${cfg.w}×${cfg.h}, мин ${cfg.mines}. ${mode === 'run' ? 'Очки идут в банк. Поражение без щита — конец забега.' : 'Первый клик безопасен.'}`);
    updateHud();
    setCursor(Math.floor((cfg.w * cfg.h) / 2));
    // fit after layout settles
    requestAnimationFrame(() => { fitBoardCell(); requestAnimationFrame(fitBoardCell); });
    if (trainMode) renderTrainingHints();
  }

  function startClassic(key, keepSeed) {
    mode = 'classic';
    runActive = false;
    if (key) diffKey = key;
    if (!keepSeed) setSeed(makeSeed());
    closeOverlays();
    setScanArmed(false);
    clearHint();
    paused = false;
    syncModeUI();
    initRound();
  }

  function startRun(newRun, keepSeed) {
    mode = 'run';
    if (newRun || !runActive) {
      resetRunState();
      runBaseSeed = keepSeed ? seed : makeSeed();
    }
    setSeed(`${runBaseSeed}-r${runRound + 1}`);
    closeOverlays();
    setScanArmed(false);
    clearHint();
    paused = false;
    syncModeUI();
    initRound();
  }

  function newGame() {
    scanArmed = false;
    $('scanBtn').classList.remove('armed');
    boardEl.classList.remove('scan-armed');
    if (mode === 'run') startRun(true);
    else startClassic(diffKey);
  }

  function closeOverlays() {
    $('shopOverlay').classList.remove('show');
    $('resultOverlay').classList.remove('show');
    // don't forcibly close help here unless desired
  }
  function generate(safeIdx) {
    const total = cfg.w * cfg.h;
    // SIAM seed задаёт все случайные решения → поле детерминировано сидом
    // и не зависит от времени/позиции первого клика.
    const all = cells.map((_, i) => i);
    shuffle(all);
    const mineSet = new Set(all.slice(0, cfg.mines));

    // Первый клик безопасен: выносим мины из его 3×3 в далёкие клетки.
    const banned = new Set([safeIdx, ...neighbors(safeIdx)]);
    const bad = [...mineSet].filter(i => banned.has(i));
    if (bad.length) {
      const far = all.filter(i => !banned.has(i) && !mineSet.has(i));
      bad.forEach(i => mineSet.delete(i));
      far.slice(0, bad.length).forEach(i => mineSet.add(i));
    }
    mineSet.forEach(i => { cells[i].mine = true; });
    cells.forEach((c, i) => { c.adj = c.mine ? 0 : neighbors(i).filter(n => cells[n].mine).length; });

    const safeCells = cells.map((c, i) => (!c.mine ? i : -1)).filter(i => i >= 0);
    shuffle(safeCells);
    const amount = Math.min(12, Math.max(3, Math.round((total - cfg.mines) * 0.07)));
    safeCells.slice(0, amount).forEach(i => { cells[i].treasure = true; });
    treasuresTotal = amount;
  }

  function startTimer() {
    lastTickAt = Date.now();
    timerId = setInterval(() => {
      if (paused) return;
      lastTickAt = Date.now();
      ticks++;
      if (ticks % 10 === 0) {
        elapsed++;
        if (mode === 'run') runStats.time++;
        $('timeVal').textContent = fmtTime(elapsed);
      }
      const left = 1 - (Date.now() - lastOpenAt) / COMBO_MS;
      $('comboFill').style.width = (combo > 0 ? Math.max(0, left) * 100 : 0) + '%';
      if (combo > 0 && left <= 0) { combo = 0; updateHud(); }
    }, 100);
  }

  function fmtTime(s) {
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function frameCells(idx) {
    const out = [];
    if (idx < 0 || idx >= cells.length) return out;
    const x = idx % cfg.w, y = Math.floor(idx / cfg.w);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < cfg.w && ny >= 0 && ny < cfg.h) out.push(ny * cfg.w + nx);
    }
    return out;
  }

  function clearTrainingHints() {
    for (const c of cells) {
      c.el.classList.remove('teach-frame', 'prob-cell');
      const p = c.el.querySelector('.prob');
      if (p) p.remove();
      // restore content if we overwrote it
      if (!c.open && c.flag) c.el.textContent = '⚑';
      else if (!c.open && c.scan === 'safe') c.el.textContent = '·';
      else if (!c.open && c.scan === 'mine') c.el.textContent = '!';
      else if (!c.open) c.el.textContent = '';
    }
  }

  function calcProbabilities() {
    const probs = Array(cells.length).fill(null);
    if (!cells.length) return probs;

    const unknown = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.open) { probs[i] = c.mine ? 1 : 0; continue; }
      if (c.defused) { probs[i] = 0; continue; }
      // Сканированные клетки — достоверный факт: сканер не ошибается.
      if (c.scan === 'safe') { probs[i] = 0; continue; } // точно безопасно
      if (c.scan === 'mine') { probs[i] = 1; continue; } // точно мина
      // Флаги — это допущение игрока, а не достоверный факт. Не считаем их
      // за известные мины, иначе ошибочный флаг может пометить реальную мину как 0%.
      unknown.push(i);
    }
    if (!unknown.length) return probs;

    // If game not started, use global mine density.
    if (!started) {
      const p = cfg.mines / cells.length;
      for (const i of unknown) probs[i] = p;
      return probs;
    }

    // Build constraints from opened number cells
    const constraints = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.open || !c.adj) continue;
      const ns = neighbors(i);
      let knownMines = 0;
      const vars = [];
      for (const n of ns) {
        const nc = cells[n];
        if (nc.open) { if (nc.mine || nc.defused) knownMines++; continue; }
        if (nc.defused) { knownMines++; continue; } // defused mine already revealed
        if (nc.scan === 'mine') { knownMines++; continue; } // сканер нашёл мину
        if (nc.scan === 'safe') continue; // сканер сказал — безопасно, не переменная
        vars.push(n);
      }
      if (!vars.length) continue;
      const need = c.adj - knownMines;
      constraints.push({ vars, need: Math.max(0, Math.min(need, vars.length)) });
    }

    // Global fallback
    // Флаги — допущение игрока, не достоверный факт, поэтому не вычитаем их из
    // оставшихся мин (иначе ошибочные флаги могут обнулить вероятность у мин).
    const defusedCount = cells.reduce((a,c)=>a + (c.defused ? 1 : 0), 0);
    const minesLeft = Math.max(0, cfg.mines - defusedCount);
    const globalP = unknown.length ? Math.max(0, Math.min(1, minesLeft / unknown.length)) : 0;
    for (const i of unknown) probs[i] = globalP;

    if (!constraints.length) return probs;

    // Component split
    const varIndex = new Map();
    const vars = [];
    for (const con of constraints) {
      for (const v of con.vars) {
        if (!varIndex.has(v)) { varIndex.set(v, vars.length); vars.push(v); }
      }
    }
    const adjComp = Array(vars.length).fill(0).map(()=>new Set());
    // connect vars that appear in same constraint
    for (const con of constraints) {
      for (let a=0;a<con.vars.length;a++) for (let b=a+1;b<con.vars.length;b++) {
        const ia = varIndex.get(con.vars[a]); const ib = varIndex.get(con.vars[b]);
        if (ia===undefined||ib===undefined) continue;
        adjComp[ia].add(ib); adjComp[ib].add(ia);
      }
    }
    const compId = Array(vars.length).fill(-1);
    let compCount = 0;
    for (let i=0;i<vars.length;i++) {
      if (compId[i] !== -1) continue;
      const stack=[i]; compId[i]=compCount;
      while(stack.length){ const cur=stack.pop(); for(const nb of adjComp[cur]) if(compId[nb]===-1){ compId[nb]=compCount; stack.push(nb);} }
      compCount++;
    }

    const comps = Array.from({length:compCount}, ()=>({vars:[], constraints:[]}));
    for (let i=0;i<vars.length;i++) comps[compId[i]].vars.push(vars[i]);
    for (const con of constraints) {
      const ci = compId[varIndex.get(con.vars[0])];
      // only keep constraints whose vars are all in this component (they are)
      comps[ci].constraints.push({ vars: con.vars.map(v=>varIndex.get(v)), need: con.need, rawVars: con.vars });
    }
    // but we need local indices inside component; rebuild
    const solved = new Set();
    for (const comp of comps) {
      const localIndex = new Map();
      comp.vars.forEach((v,i)=>localIndex.set(v,i));
      const localCons = constraints.filter(con => con.vars.some(v => localIndex.has(v))).map(con => ({
        vars: con.vars.filter(v=>localIndex.has(v)).map(v=>localIndex.get(v)),
        need: con.need
      })).filter(c=>c.vars.length>0);
      // dedupe constraints
      const seen = new Set();
      const uniq = [];
      for (const c of localCons) {
        const k = c.need + '|' + c.vars.slice().sort((a,b)=>a-b).join(',');
        if (seen.has(k)) continue; seen.add(k); uniq.push(c);
      }

      const n = comp.vars.length;
      const mineCount = Array(n).fill(0);
      let solutions = 0;
      const assignment = Array(n).fill(-1); // -1 unknown, 0 safe, 1 mine
      const maxSolutions = 5000;
      let aborted = false;

      function consOkPartial() {
        for (const con of uniq) {
          let placed = 0, unknowns = 0;
          for (const vi of con.vars) {
            if (assignment[vi] === 1) placed++;
            else if (assignment[vi] === -1) unknowns++;
          }
          if (placed > con.need) return false;
          if (placed + unknowns < con.need) return false;
        }
        return true;
      }

      // order vars by most constrained
      const order = comp.vars.map((_,i)=>i).sort((a,b)=>{
        const ca = uniq.filter(c=>c.vars.includes(a)).length;
        const cb = uniq.filter(c=>c.vars.includes(b)).length;
        return cb-ca;
      });

      function dfs(pos) {
        if (aborted) return;
        if (solutions >= maxSolutions) { aborted = true; return; }
        // find next unassigned in order
        let p = pos;
        while (p < order.length && assignment[order[p]] !== -1) p++;
        if (p >= order.length) {
          // all assigned; verify constraints fully
          for (const con of uniq) {
            let placed = 0;
            for (const vi of con.vars) if (assignment[vi] === 1) placed++;
            if (placed !== con.need) return;
          }
          solutions++;
          for (let i=0;i<n;i++) if (assignment[i] === 1) mineCount[i]++;
          return;
        }
        const v = order[p];
        for (const val of [0,1]) {
          assignment[v] = val;
          if (consOkPartial()) dfs(p+1);
          assignment[v] = -1;
          if (aborted) return;
        }
      }

      dfs(0);

      if (!aborted && solutions > 0) {
        for (let i=0;i<n;i++) {
          probs[comp.vars[i]] = mineCount[i] / solutions;
          solved.add(comp.vars[i]);
        }
      } else {
        // fallback local estimate for this component
        for (const cellIdx of comp.vars) {
          let best = globalP;
          let found = false;
          // derive from tightest constraint
          for (const con of constraints) {
            if (!con.vars.includes(cellIdx)) continue;
            const nsUnknown = con.vars.filter(v => !cells[v].open && !cells[v].flag && !cells[v].defused);
            if (!nsUnknown.length) continue;
            // need / nsUnknown count, but adjust for known flags
            const p = Math.max(0, Math.min(1, con.need / nsUnknown.length));
            if (!found) { best = p; found = true; }
            else {
              // combine: take max risk (conservative) as simple heuristic
              best = Math.max(best, p);
            }
          }
          probs[cellIdx] = best;
          solved.add(cellIdx);
        }
      }
    }

    // clamp
    for (const i of unknown) {
      if (probs[i] == null || !isFinite(probs[i])) probs[i] = globalP;
      probs[i] = Math.max(0, Math.min(1, probs[i]));
    }
    return probs;
  }

  function renderTrainingHints() {
    clearTrainingHints();
    if (!trainMode || ended || cursor < 0) return;

    const frame = frameCells(cursor);
    // Обводим только неоткрытые клетки в области 3x3
    for (const i of frame) {
      const c = cells[i];
      if (!c.open) c.el.classList.add('teach-frame');
    }

    const probs = calcProbabilities();
    // Проценты показываем только для неоткрытых клеток внутри выделенной области
    for (const i of frame) {
      const c = cells[i];
      if (c.open || c.flag || c.defused || c.scan) continue; // scanned cells keep their mark
      const p = probs[i];
      if (p == null) continue;
      let pct = Math.round(p * 100);
      if (p > 0 && pct === 0) pct = 1;
      if (p < 1 && pct === 100) pct = 99;
      const span = document.createElement('span');
      span.className = 'prob ' + (pct >= 60 ? 'danger' : (pct <= 20 ? 'safe' : 'mid'));
      span.textContent = pct + '%';
      c.el.textContent = '';
      c.el.appendChild(span);
      c.el.classList.add('prob-cell');
    }
  }

  function setCursor(i) {
    if (i < 0 || i >= cells.length) return;
    if (cursor === i) {
      if (trainMode) renderTrainingHints();
      return;
    }
    // Всплышка объяснения живёт только до следующего движения курсора.
    hideHintTooltip();
    if (cursor >= 0 && cells[cursor]) cells[cursor].el.classList.remove('cursor');
    cursor = i;
    if (cursor >= 0 && cells[cursor]) cells[cursor].el.classList.add('cursor');
    if (trainMode) renderTrainingHints();
    if (hintMode) explainCell(i);
  }

  function addPoints(n) {
    score += n;
    if (mode === 'run') { runBank += n; runScore += n; }
    $('scoreVal').textContent = score;
    if (mode === 'run') $('bankVal').textContent = runBank;
  }

  function defuseMine(i) {
    const c = cells[i];
    if (c.flag) { c.flag = false; flagCount = Math.max(0, flagCount - 1); }
    if (mode === 'run') {
      if (runShields > 0) runShields--;
      shields = runShields;
      runStats.minesDefused++;
    } else {
      shields = Math.max(0, shields - 1);
    }
    c.defused = true;
    c.open = true;
    c.scan = '';
    renderCell(i);
    popup(i, '🛡');
    beep(260, .08, 'square', .06);
  }

  function onLeft(i) {
    if (ended || paused) return;
    if ($('shopOverlay').classList.contains('show') || $('resultOverlay').classList.contains('show')) return;
    setCursor(i);
    if (scanArmed) { scan(i, { fromArmed: true }); return; }
    const c = cells[i];
    if (c.open) { chord(i); return; }
    if (c.flag) { setStatus('Снимите флаг (ПКМ), чтобы открыть клетку.'); return; }
    if (!started) { generate(i); started = true; startTimer(); }

    if (c.mine) {
      const haveShield = (mode === 'run' ? runShields : shields) > 0;
      if (haveShield) {
        defuseMine(i);
        const left = mode === 'run' ? runShields : shields;
        setStatus(`Щит спас! Мина обезврежена. Осталось щитов: ${left}.`);
        updateHud();
        checkWin();
        return;
      }
      lose(i);
      return;
    }

    reveal(i);
    bumpCombo();
    checkWin();
  }

  function onRight(i) {
    if (ended || paused || cells[i].open) return;
    const c = cells[i];
    c.flag = !c.flag;
    flagCount += c.flag ? 1 : -1;
    renderCell(i);
    beep(c.flag ? 520 : 360, .05, 'square', .05);
    updateHud();
  }

    function chord(i) {
    const c = cells[i];
    if (!c.open || !c.adj) return;
    const ns = neighbors(i);
    const flagged = ns.filter(n => cells[n].flag).length;
    if (flagged !== c.adj) { setStatus(`Флагов рядом: ${flagged} из ${c.adj}.`); return; }
    const targets = ns.filter(n => !cells[n].open && !cells[n].flag);
    if (!targets.length) return;

    const mineTargets = targets.filter(n => cells[n].mine);
    if (mineTargets.length > 0) {
      const available = (mode === 'run' ? runShields : shields);
      if (available >= mineTargets.length) {
        mineTargets.forEach(n => defuseMine(n));
        const safeTargets = targets.filter(n => !cells[n].mine);
        if (safeTargets.length) { reveal(safeTargets); bumpCombo(); }
        const left = mode === 'run' ? runShields : shields;
        setStatus(`Щит обезвредил мину (${mineTargets.length}). Осталось щитов: ${left}.`);
        updateHud();
        checkWin();
        return;
      }
      lose(mineTargets[0]);
      return;
    }
    reveal(targets);
    bumpCombo();
    checkWin();
  }
function reveal(start) {
    const queue = Array.isArray(start) ? start.slice() : [start];
    let openedNow = 0;
    let hadZero = false;
    while (queue.length) {
      const i = queue.pop();
      const c = cells[i];
      if (!c || c.open || c.flag || c.mine) continue;
      c.open = true; openedCount++; openedNow++;
      renderCell(i);
      if (c.treasure) {
        treasuresFound++;
        if (mode === 'run') runStats.treasures++;
        addPoints(150);
        popup(i, '+150 ⭐');
        beep(880, .09, 'sine', .08);
        setTimeout(() => beep(1320, .12, 'sine', .06), 80);
      }
      if (c.adj === 0) {
        hadZero = true;
        neighbors(i).forEach(n => {
          if (!cells[n].open && !cells[n].mine && !cells[n].flag) queue.push(n);
        });
      }
    }

    if (openedNow <= 0) return;

    if (openedNow > 1) {
      // Звук раскрытия области/каскада (слышно даже для маленькой области)
      beep(180, .08, 'sine', .07);
      setTimeout(() => beep(280, .08, 'sine', .06), 35);
      setTimeout(() => beep(420, .09, 'triangle', .055), 75);
      setTimeout(() => beep(660, .11, 'triangle', .045), 120);
      if (openedNow >= 8) setTimeout(() => beep(880, .12, 'sine', .04), 170);
    } else {
      // Обычное открытие одной безопасной клетки (всегда слышно)
      const pitch = 460 + Math.min(combo, 8) * 35;
      beep(pitch, .08, 'triangle', .07);
      setTimeout(() => beep(pitch * 1.45, .06, 'sine', .04), 35);
    }
  }
  function bumpCombo() {
    const now = paused ? (pauseStartedAt || Date.now()) : Date.now();
    combo = (now - lastOpenAt <= COMBO_MS) ? Math.min(combo + 1, 8) : 1;
    lastOpenAt = now;
    if (combo > maxCombo) maxCombo = combo;
    if (combo > runStats.maxCombo) runStats.maxCombo = combo;
    const mult = Math.max(1, combo);
    const base = 10;
    addPoints(base * mult);
    if (mult > 1) popup(cursor, `×${mult}`);
    updateHud();
  }
function popup(i, text) {
    const c = cells[i]; if (!c) return;
    const el = c.el;
    const p = document.createElement('div');
    p.className = 'float';
    p.textContent = text;
    p.style.left = (el.offsetLeft + 4) + 'px';
    p.style.top = (el.offsetTop - 2) + 'px';
    boardEl.appendChild(p);
    setTimeout(() => p.remove(), 850);
    el.classList.add('pop');
    setTimeout(() => el.classList.remove('pop'), 180);
  }

    function setScanArmed(v) {
    scanArmed = !!v;
    $('scanBtn').classList.toggle('armed', scanArmed);
    boardEl.classList.toggle('scan-armed', scanArmed);
    if (scanArmed) setStatus('Режим сканера: кликните по закрытой клетке (повторно — отмена).');
  }

  function scan(i, opts) {
    const silentArm = opts && opts.fromArmed;
    if (ended || paused) { setScanArmed(false); return; }
    if (!started) { setStatus('Сначала откройте любую клетку.'); setScanArmed(false); return; }
    if (scanners <= 0) { setStatus('Заряды сканера закончились.'); beep(180, .12, 'square', .05); setScanArmed(false); return; }
    if (i < 0 || !cells[i]) { setStatus('Наведите курсор на клетку.'); return; }
    const c = cells[i];
    if (c.open) { setStatus('Эта клетка уже открыта.'); return; }
    if (c.scan) { setStatus('Эта клетка уже просканирована.'); return; }
    c.scan = c.mine ? 'mine' : 'safe';
    scanners--;
    if (mode === 'run') { runScanners = scanners; runStats.scansUsed++; }
    setScanArmed(false);
    renderCell(i);
    setStatus(c.mine ? '⚠ Сканер: здесь мина. Ставьте флаг.' : '✓ Сканер: здесь безопасно.');
    popup(i, c.mine ? '!' : '✓');
    beep(c.mine ? 220 : 760, .08, 'sine', .07);
    updateHud();
  }
  function useSafeOpen() {
    if (ended || paused) return;
    if (mode !== 'run') return;
    if (!started) { setStatus('Сначала откройте любую клетку.'); return; }
    if (safeOpens <= 0) { setStatus('Нет зарядов безопасного открытия. Купите в магазине.'); beep(180, .12, 'square', .05); return; }
    const candidates = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.open && !c.mine && !c.flag) candidates.push(i);
    }
    if (!candidates.length) { setStatus('Нет безопасных закрытых клеток.'); return; }
    const i = candidates[Math.floor(Math.random() * candidates.length)];
    safeOpens--;
    runSafe = safeOpens;
    runStats.safeOpensUsed++;
    reveal(i);
    popup(i, '✨');
    setStatus('Безопасное открытие: клетка открыта.');
    bumpCombo();
    checkWin();
  }
  function lose(idx) {
    ended = true;
    clearInterval(timerId);
    if (idx !== undefined && cells[idx]) {
      cells[idx].el.classList.add('mine-hit');
      if (!cells[idx].open) { cells[idx].open = true; renderCell(idx); }
    }

    // Run mode: second chance (purchased, 1 per round) restarts current round instead of ending run.
    if (mode === 'run' && runExtraLife > 0) {
      runExtraLife = 0;
      persistInventoryFromRound();
      $('comboFill').style.width = '0%';
      updateHud();
      beep(220, .10, 'sawtooth', .06);
      setTimeout(() => beep(440, .10, 'triangle', .05), 90);
      setStatus(`❤️ Второй шанс сработал! Раунд ${runRound + 1} перезапускается (без потери забега).`, 'win');
      setTimeout(() => {
        if (mode === 'run') initRound();
      }, 900);
      return;
    }

    cells.forEach((c, i) => {
      if (c.mine && !c.open) { c.open = true; renderCell(i); }
      else if (c.flag && !c.mine) cells[i].el.classList.add('wrong');
    });
    $('comboFill').style.width = '0%';
    beep(140, .18, 'sawtooth', .08);
    setTimeout(() => beep(90, .3, 'sawtooth', .06), 160);

    if (mode === 'run') {
      persistInventoryFromRound();
      const prevBest = getRunBest();
      if (runScore > prevBest) setRunBest(runScore);
      updateHud();
      setStatus(`💥 Мина. Забег окончен на раунде ${runRound + 1}/10. Счёт забега: ${runScore}.`, 'lose');
      showRunResult(false);
    } else {
      const prevBest = getBest();
      if (score > prevBest) setBest(score);
      updateHud();
      setStatus('💥 Вы подорвались. Итог: ' + score + ' очков. Нажмите R или «Новая игра».', 'lose');
    }
  }
  function checkWin() {
    const safeTotal = cfg.w * cfg.h - cfg.mines;
    if (openedCount !== safeTotal) return;
    ended = true;
    clearInterval(timerId);
    const timeBonus = Math.max(0, 300 - elapsed * 3);
    const scanBonus = scanners * 75;
    addPoints(timeBonus + scanBonus);
    cells.forEach((c, i) => { if (c.mine && !c.flag && !c.defused) { c.flag = true; flagCount++; renderCell(i); } });
    $('comboFill').style.width = '0%';
    combo = 0;
    persistInventoryFromRound();

    if (mode === 'run') {
      runStats.roundsWon++;
      const prevBest = getRunBest();
      if (runScore > prevBest) setRunBest(runScore);
      updateHud();
      beepWin();
      if (runRound >= RUN_ROUNDS.length - 1) {
        setStatus(`🏆 Забег пройден! Все 10 раундов. Итог: ${runScore} очков.`, 'win');
        showRunResult(true);
      } else {
        setStatus(`🏆 Раунд ${runRound + 1} пройден! Банк: ${runBank}. Откройте магазин.`, 'win');
        openShop();
      }
    } else {
      const prevBest = getBest();
      if (score > prevBest) setBest(score);
      updateHud();
      setStatus(`🏆 Поле чистое! ${fmtTime(elapsed)} · сокровища ${treasuresFound}/${treasuresTotal} · бонус +${timeBonus + scanBonus}. Итог: ${score} очков.`, 'win');
      beepWin();
    }
  }

  function beepWin() {
    [660, 880, 1100].forEach((f, k) => setTimeout(() => beep(f, .12, 'sine', .07), k * 110));
  }
  function renderCell(i) {
    const c = cells[i], el = c.el;
    const cls = ['cell'];
    if (c.open) cls.push('open');
    if (c.mine && c.open && !c.defused) cls.push('mine');
    if (c.defused) cls.push('shielded');
    if (c.treasure && c.open) cls.push('treasure');
    if (c.scan === 'safe' && !c.open) cls.push('safe-scan');
    if (c.scan === 'mine' && !c.open) cls.push('mine-scan');
    if (c.flag && !c.open) cls.push('flag');
    if (cursor === i) cls.push('cursor');
    if (c.adj && c.open && !c.mine) cls.push('n' + c.adj);
    if (conflictSet.has(i)) cls.push('conflict');
    if (hintTarget && hintTarget.index === i) cls.push(hintTarget.kind === 'safe' ? 'hint-safe' : 'hint-mine');
    if (hintTarget && hintTarget.sourceIdx === i) cls.push('reason-src');
    el.className = cls.join(' ');

    if (c.open) {
      if (c.defused) el.textContent = '🛡';
      else if (c.mine) el.textContent = '💣';
      else if (c.treasure) el.textContent = '⭐';
      else el.textContent = c.adj || '';
    } else {
      el.textContent = c.flag ? '⚑' : (c.scan === 'safe' ? '·' : (c.scan === 'mine' ? '!' : ''));
    }

    el.setAttribute('aria-label', c.open
      ? (c.defused ? 'мина обезврежена' : c.mine ? 'мина' : c.treasure ? 'сокровище' : c.adj ? `${c.adj} мин рядом` : 'пусто')
      : (c.flag ? 'флаг' : c.scan === 'mine' ? 'сканер: мина' : c.scan === 'safe' ? 'сканер: безопасно' : 'закрыто'));
  }

  function updateHud() {
    // keep run-mode sources of truth in sync for display
    const shieldsShow = (mode === 'run') ? runShields : shields;
    const scannersShow = (mode === 'run') ? runScanners : scanners;
    const safeShow = (mode === 'run') ? runSafe : safeOpens;
    $('timeVal').textContent = fmtTime(elapsed);
    $('minesVal').textContent = Math.max(0, cfg.mines - flagCount);
    $('scoreVal').textContent = score;
    $('comboVal').textContent = '×' + Math.max(1, combo);
    $('scannerVal').textContent = scannersShow;
    $('scanCount').textContent = scannersShow;
    $('shieldVal').textContent = shieldsShow;
    $('bankVal').textContent = runBank;
    $('lifeVal').textContent = runExtraLife + '/1';
    $('safeCount').textContent = safeShow;
    $('treasureVal').textContent = treasuresFound + '/' + treasuresTotal;
    const best = mode === 'run' ? Math.max(getRunBest(), runScore) : Math.max(getBest(), score);
    $('bestVal').textContent = best;
    $('seedVal').textContent = seed ? (mode === 'run' ? `${runBaseSeed} · r${runRound + 1}` : seed) : '—';
    if (mode === 'run') $('roundVal').textContent = `${runRound + 1}/10`;
    $('safeBtn').disabled = (mode !== 'run' || safeShow <= 0 || !started || ended || paused);
    $('scanBtn').disabled = (scannersShow <= 0 || ended || paused);
    $('hintBtn').disabled = (!hintMode || !started || ended || paused);
    $('pauseBtn').style.display = mode === 'run' ? '' : 'none';
    $('hintBtn').style.display = hintMode ? '' : 'none';
    if (trainMode) renderTrainingHints();
    renderConflicts();
  }

  function setStatus(text, kind) {
    const el = $('status');
    el.textContent = text;
    el.classList.remove('win', 'lose');
    if (kind) el.classList.add(kind);
  }

  // ---------- Side panel collapse ----------
  function loadSidePrefs() {
    try {
      const v = localStorage.getItem('sapper-plus-side-collapsed');
      if (v !== null) sideCollapsed = v === '1';
    } catch (_) {}
  }
  function saveSidePrefs() {
    try { localStorage.setItem('sapper-plus-side-collapsed', sideCollapsed ? '1' : '0'); } catch (_) {}
  }
  function applySideState() {
    $('sidePanel').classList.toggle('collapsed', sideCollapsed);
    $('sideToggle').textContent = sideCollapsed ? '▼' : '▲';
    $('sideToggle').title = sideCollapsed ? 'Развернуть панель' : 'Свернуть панель';
  }
  function toggleSide() {
    sideCollapsed = !sideCollapsed;
    saveSidePrefs();
    applySideState();
  }

  // ---------- Accessibility ----------
  function applyAccessibility() {
    document.body.classList.toggle('reduce-motion', reduceMotion);
    document.body.classList.toggle('color-blind', colorBlind);
    $('cellScale').value = String(Math.round(boardScale * 100));
    $('cellScaleLabel').textContent = Math.round(boardScale * 100) + '%';
    $('reduceMotion').checked = reduceMotion;
    $('colorBlind').checked = colorBlind;
    $('hintToggle').checked = hintMode;
    fitBoardCell();
  }

  // ---------- Seed / share ----------
  function currentResultText() {
    const where = mode === 'run' ? `забег, раунд ${runRound + 1}/10` : `классика ${DIFFS[diffKey].name}`;
    if (!started) return `${where}: не начинал`;
    if (ended) return `${where}: ${mode === 'run' ? runScore : score} очков за ${fmtTime(elapsed)}`;
    return `${where}: ${mode === 'run' ? runScore : score} очков за ${fmtTime(elapsed)} (в процессе)`;
  }
  function buildShareUrl(withResult) {
    const u = new URL(location.href);
    u.searchParams.set('seed', mode === 'run' ? runBaseSeed : seed);
    u.searchParams.set('mode', mode);
    if (mode === 'classic') u.searchParams.set('diff', diffKey);
    if (withResult) u.searchParams.set('res', currentResultText());
    return u.toString();
  }
  async function copyToClipboard(text, okMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        setStatus(okMsg, 'win');
        return;
      }
    } catch (_) {}
    // fallback для file:// — скрытое поле + execCommand
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    let ok = false;
    try { ta.select(); ok = document.execCommand('copy'); } catch (_) {}
    ta.remove();
    if (ok) { setStatus(okMsg, 'win'); return; }
    // последний вариант: показываем текст в поле и разворачиваем панель
    if (sideCollapsed) { sideCollapsed = false; saveSidePrefs(); applySideState(); }
    $('seedInput').value = text;
    $('seedInput').select();
    setStatus('Скопируйте вручную (Ctrl+C): ' + text);
  }
  function startWithSeed(s) {
    const v = String(s || '').trim();
    if (!v) { setStatus('Введите сид или оставьте пустым для случайного.'); return; }
    setSeed(v);
    if (mode === 'run') { runBaseSeed = v; startRun(true, true); }
    else startClassic(diffKey, true);
    $('seedInput').value = v;
    setStatus('Поле по сиду «' + v + '» готово. Удачи!', 'win');
  }

  // ---------- Pause (run only) ----------
  function setPaused(v) {
    if (mode !== 'run' || !started || ended) return;
    const next = !!v;
    if (paused === next) return;
    paused = next;
    if (paused) {
      pauseStartedAt = Date.now();
      $('pauseBtn').textContent = '▶ Продолжить';
      $('pauseBtn').classList.add('on');
    } else {
      if (pauseStartedAt) lastOpenAt += Date.now() - pauseStartedAt;
      pauseStartedAt = 0;
      $('pauseBtn').textContent = '⏸ Пауза';
      $('pauseBtn').classList.remove('on');
    }
    boardEl.classList.toggle('paused', paused);
    setStatus(paused ? '⏸ Пауза. Поле скрыто, таймер и комбо остановлены.' : 'Продолжаем игру.');
    updateHud();
  }
  function togglePause() { setPaused(!paused); }

  // ---------- Conflicts & hints ----------
  let conflictSet = new Set();
  let hintTooltipTimer = null;
  function hideHintTooltip() {
    const tip = $('hintTooltip');
    if (tip) tip.remove();
    if (hintTooltipTimer) { clearTimeout(hintTooltipTimer); hintTooltipTimer = null; }
  }
  function clearHint() {
    if (hintTarget) {
      const c = cells[hintTarget.index];
      if (c) c.el.classList.remove('hint-safe', 'hint-mine');
      if (hintTarget.sourceIdx != null && cells[hintTarget.sourceIdx]) cells[hintTarget.sourceIdx].el.classList.remove('reason-src');
    }
    hintTarget = null;
    hideHintTooltip();
  }
  function showHintTooltip(i, text) {
    const el = cells[i] && cells[i].el;
    if (!el) return;
    let tip = $('hintTooltip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'hintTooltip';
      tip.className = 'hint-tooltip';
      document.body.appendChild(tip);
    }
    tip.textContent = text;
    const r = el.getBoundingClientRect();
    tip.style.left = (r.left + r.width / 2) + 'px';
    tip.style.top = (r.top - 6) + 'px';
    tip.style.transform = 'translate(-50%, -100%)';
    tip.style.display = 'block';
    if (hintTooltipTimer) clearTimeout(hintTooltipTimer);
    hintTooltipTimer = setTimeout(() => { if (tip) tip.remove(); hintTooltipTimer = null; }, 5000);
  }
  // Guaranteed move from a single opened number (hard facts only: flags are not trusted).
  function findGuaranteed() {
    if (!started || ended) return null;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.open || !c.adj) continue;
      const ns = neighbors(i);
      let known = 0;
      const vars = [];
      for (const n of ns) {
        const nc = cells[n];
        if ((nc.open && nc.mine) || nc.scan === 'mine') { known++; continue; }
        if (!nc.open && !nc.defused && !nc.scan) vars.push(n);
      }
      if (!vars.length) continue;
      const need = c.adj - known;
      if (need <= 0) return { index: vars[0], kind: 'safe', sourceIdx: i, reason: `цифра ${c.adj}: все мины уже известны` };
      if (need >= vars.length) return { index: vars[0], kind: 'mine', sourceIdx: i, reason: `цифра ${c.adj}: закрыто ровно столько клеток, сколько мин осталось` };
    }
    return null;
  }
  function giveHint() {
    if (!started || ended || paused) { setStatus('Подсказка доступна только во время игры.'); return; }
    if (!hintMode) { setStatus('Включите режим «Подсказки» в панели.'); return; }
    clearHint();
    const h = findGuaranteed();
    if (!h) { setStatus('Однозначного хода нет — решайте сами.'); return; }
    hintTarget = h;
    cells[h.index].el.classList.add(h.kind === 'safe' ? 'hint-safe' : 'hint-mine');
    if (h.sourceIdx != null && cells[h.sourceIdx]) cells[h.sourceIdx].el.classList.add('reason-src');
    showHintTooltip(h.index, (h.kind === 'safe' ? '✓ Безопасно' : '⚠ Мина') + ' — ' + h.reason);
    setStatus('💡 ' + (h.kind === 'safe' ? 'Безопасная клетка' : 'Мина') + ': ' + h.reason);
    beep(h.kind === 'safe' ? 760 : 300, .08, 'sine', .06);
  }
  function explainCell(i) {
    if (!hintMode || i < 0 || !cells[i]) return;
    const c = cells[i];
    if (c.open || c.flag || c.defused || c.scan) return;
    for (let j = 0; j < cells.length; j++) {
      const src = cells[j];
      if (!src.open || !src.adj) continue;
      const ns = neighbors(j);
      if (!ns.includes(i)) continue;
      let known = 0;
      const vars = [];
      for (const n of ns) {
        const nc = cells[n];
        if ((nc.open && nc.mine) || nc.scan === 'mine') { known++; continue; }
        if (!nc.open && !nc.defused && !nc.scan) vars.push(n);
      }
      const need = src.adj - known;
      if (need <= 0 && vars.includes(i)) { showHintTooltip(i, '✓ Безопасно — цифра ' + src.adj + ': все мины уже известны'); return; }
      if (need >= vars.length && vars.includes(i)) { showHintTooltip(i, '⚠ Мина — цифра ' + src.adj + ': закрыто ровно столько, сколько мин осталось'); return; }
    }
  }
  function renderConflicts() {
    conflictSet = new Set();
    cells.forEach(c => c.el.classList.remove('conflict'));
    if (!started || ended) return;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.open || !c.adj) continue;
      const ns = neighbors(i);
      let claimed = 0, unknown = 0;
      for (const n of ns) {
        const nc = cells[n];
        if ((nc.open && nc.mine) || nc.scan === 'mine' || nc.flag) claimed++;
        else if (!nc.open && !nc.defused && !nc.scan) unknown++;
      }
      if (claimed > c.adj || claimed + unknown < c.adj) {
        c.el.classList.add('conflict');
        conflictSet.add(i);
        ns.forEach(n => { if (cells[n].flag) { cells[n].el.classList.add('conflict'); conflictSet.add(n); } });
      }
    }
  }

  function ensureAudio() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch (_) {}
    return audioCtx;
  }

  function beep(freq, dur, type, vol) {
    if (!soundOn) return;
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = freq;
      const v = Math.max(0.0001, (vol || 0.05) * sfxVolume);
      g.gain.setValueAtTime(v, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + dur);
    } catch (_) {}
  }
  // ---------- Shop ----------
  function openShop() {
    // "Второй шанс" действует только на 1 раунд: неиспользованный не переносится.
    runExtraLife = 0;
    runLifeBoughtThisShop = false; // limit: 1 purchase per round/shop
    refreshShop();
    $('shopOverlay').classList.add('show');
  }

  function refreshShop() {
    $('shopRoundDone').textContent = String(runRound + 1);
    $('shopBank').textContent = String(runBank);
    $('shopRunScore').textContent = String(runScore);
    $('shopScanHave').textContent = String(runScanners);
    $('shopShieldHave').textContent = String(runShields);
    $('shopSafeHave').textContent = String(runSafe);
    $('shopLifeHave').textContent = String(runExtraLife);

    $('buyScan').disabled = runBank < SHOP.scan.price;
    $('buyShield').disabled = runBank < SHOP.shield.price || runShields >= SHOP.shield.max;
    $('buySafe').disabled = runBank < SHOP.safe.price;
    $('buyLife').disabled = runLifeBoughtThisShop || runExtraLife >= SHOP.life.max || runBank < SHOP.life.price;

    $('buyScan').textContent = runBank < SHOP.scan.price ? 'Не хватает очков' : 'Купить';
    $('buyShield').textContent = runShields >= SHOP.shield.max ? 'Максимум (2)' : (runBank < SHOP.shield.price ? 'Не хватает очков' : 'Купить');
    $('buySafe').textContent = runBank < SHOP.safe.price ? 'Не хватает очков' : 'Купить';
    if (runLifeBoughtThisShop || runExtraLife >= SHOP.life.max) $('buyLife').textContent = 'Уже куплен (1/раунд)';
    else $('buyLife').textContent = runBank < SHOP.life.price ? 'Не хватает очков' : 'Купить (700)';

    const next = runRound + 2; // next round number 1-based
    $('nextRoundBtn').textContent = `Начать раунд ${next}`;
    $('shopTitle').textContent = `Магазин после раунда ${runRound + 1}`;
    $('shopSubtitle').textContent = runRound >= RUN_ROUNDS.length - 2
      ? 'Последний рывок! Второй шанс стоит как 2 щита и доступен только 1 раз за раунд.'
      : 'Раунд пройден. Потратьте банк на бонусы перед следующим раундом. Второй шанс — 1 раз за раунд.';
  }
  function buyItem(kind) {
    if (mode !== 'run') return;
    let bought = '';
    if (kind === 'scan') {
      if (runBank < SHOP.scan.price) { setStatus('Недостаточно очков для сканера.'); refreshShop(); return; }
      runBank -= SHOP.scan.price;
      runScanners++; scanners = runScanners;
      bought = 'Сканер куплен.';
    } else if (kind === 'shield') {
      if (runShields >= SHOP.shield.max) { setStatus('Максимум щитов: 2.'); refreshShop(); return; }
      if (runBank < SHOP.shield.price) { setStatus('Недостаточно очков для щита.'); refreshShop(); return; }
      runBank -= SHOP.shield.price;
      runShields++; shields = runShields;
      bought = `Щит куплен. Щитов теперь: ${runShields}.`;
    } else if (kind === 'safe') {
      if (runBank < SHOP.safe.price) { setStatus('Недостаточно очков для безопасного открытия.'); refreshShop(); return; }
      runBank -= SHOP.safe.price;
      runSafe++; safeOpens = runSafe;
      bought = 'Безопасное открытие куплено.';
    } else if (kind === 'life') {
      if (runLifeBoughtThisShop) { setStatus('Второй шанс в этом раунде уже куплен (лимит 1).'); refreshShop(); return; }
      if (runExtraLife >= SHOP.life.max) { setStatus('Второй шанс уже есть.'); refreshShop(); return; }
      if (runBank < SHOP.life.price) { setStatus('Недостаточно очков для второго шанса.'); refreshShop(); return; }
      runBank -= SHOP.life.price;
      runExtraLife = 1;
      runLifeBoughtThisShop = true;
      bought = 'Второй шанс куплен! При ошибке без щита раунд перезапустится (1 раз).';
    }
    if (!bought) return;
    persistInventoryFromRound();
    updateHud();
    refreshShop();
    setStatus(bought, 'win');
    beep(760, .06, 'sine', .05);
  }
function nextRoundFromShop() {
    $('shopOverlay').classList.remove('show');
    runRound++;
    if (runRound >= RUN_ROUNDS.length) {
      showRunResult(true);
      return;
    }
    setSeed(`${runBaseSeed}-r${runRound + 1}`);
    initRound();
  }

  // ---------- Run result ----------
  function showRunResult(won) {
    const best = getRunBest();
    $('resultTitle').textContent = won ? '🏆 Забег пройден!' : '💥 Забег окончен';
    $('resultSubtitle').textContent = won
      ? 'Вы прошли все 10 раундов. Отличная серия!'
      : `Мина без щита остановила забег на раунде ${runRound + 1} из 10.`;
    $('resultBig').textContent = `Счёт забега: ${runScore} очков`;
    const bestLine = runScore >= best ? 'Это новый рекорд забега!' : `Рекорд забега: ${best}.`;
    const stats = `Раундов пройдено: ${runStats.roundsWon}/10 · Макс. комбо: ×${runStats.maxCombo} · Сокровищ: ${runStats.treasures} · Сканеров использовано: ${runStats.scansUsed} · Безопасных открытий: ${runStats.safeOpensUsed} · Обезврежено мин щитом: ${runStats.minesDefused} · Время в забеге: ${fmtTime(runStats.time)}`;
    $('resultDetail').textContent = `${bestLine} Банк: ${runBank}. ${stats}`;
    $('resultRestart').textContent = 'Новый забег';
    $('resultOverlay').classList.add('show');
  }
  // ---------- Input / wiring ----------
    function applySfxUi() {
    $('soundBtn').textContent = soundOn ? '🔊 Эффекты' : '🔇 Эффекты';
    $('soundBtn').classList.toggle('on', soundOn);
    $('sfxVol').value = String(Math.round(sfxVolume * 100));
    $('sfxVolLabel').textContent = Math.round(sfxVolume * 100) + '%';
  }

  function toggleSound() {
    soundOn = !soundOn;
    saveMusicPrefs();
    applySfxUi();
    if (soundOn) beep(600, .06, 'sine', .05);
  }

  function setSfxVolume(v) {
    sfxVolume = Math.min(1, Math.max(0, v));
    saveMusicPrefs();
    applySfxUi();
  }
document.addEventListener('keydown', e => {
    if ($('helpOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('helpOverlay').classList.remove('show');
      return;
    }
    if ($('shopOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') nextRoundFromShop();
      return;
    }
    if ($('resultOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') { $('resultOverlay').classList.remove('show'); }
      return;
    }

    const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      const x = Math.max(0, Math.min(cfg.w - 1, (cursor % cfg.w) + dx));
      const y = Math.max(0, Math.min(cfg.h - 1, Math.floor(cursor / cfg.w) + dy));
      setCursor(y * cfg.w + x);
      return;
    }
    if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); onLeft(cursor); }
    else if (e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') onRight(cursor);
    else if (e.key === 's' || e.key === 'S' || e.key === 'ы' || e.key === 'Ы' || e.key === 'і' || e.key === 'І') {
      if (scanArmed) { setScanArmed(false); setStatus('Сканер отменён.'); }
      else {
        if (paused) { setStatus('Снимите паузу, чтобы пользоваться сканером.'); return; }
        if (!started) { setStatus('Сначала откройте любую клетку.'); return; }
        if (scanners <= 0) { setStatus('Заряды сканера закончились.'); beep(180, .12, 'square', .05); return; }
        setScanArmed(true);
      }
    }
    else if (e.key === 'b' || e.key === 'B' || e.key === 'и' || e.key === 'И') useSafeOpen();
    else if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') newGame();
    else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь') toggleSound();
    else if (e.key === 'h' || e.key === 'H' || e.key === 'р' || e.key === 'Р') $('helpOverlay').classList.add('show');
    else if (e.key === 'p' || e.key === 'P' || e.key === 'з' || e.key === 'З') togglePause();
    else if (e.key === 'q' || e.key === 'Q' || e.key === 'й' || e.key === 'Й') giveHint();
    else if (e.key === 't' || e.key === 'T' || e.key === 'е' || e.key === 'Е') { $('trainToggle').checked = !$('trainToggle').checked; $('trainToggle').dispatchEvent(new Event('change')); }
    else if (e.key === 'i' || e.key === 'I' || e.key === 'ш' || e.key === 'Ш') toggleSide();
    else if (['1', '2', '3'].includes(e.key)) {
      if (mode === 'classic') startClassic(['easy', 'mid', 'hard'][Number(e.key) - 1]);
    }
  });

  $('scanBtn').addEventListener('mousedown', (e) => { e.preventDefault(); }); // prevent focus/scroll jump
  $('scanBtn').addEventListener('click', (e) => {
    e.preventDefault();
    if (scanArmed) { setScanArmed(false); setStatus('Сканер отменён.'); return; }
    if (paused) { setStatus('Снимите паузу, чтобы пользоваться сканером.'); return; }
    if (!started) { setStatus('Сначала откройте любую клетку.'); return; }
    if (scanners <= 0) { setStatus('Заряды сканера закончились.'); beep(180, .12, 'square', .05); return; }
    setScanArmed(true);
  });

  $('safeBtn').addEventListener('click', () => useSafeOpen());
  $('newBtn').addEventListener('click', () => newGame());
  $('soundBtn').addEventListener('click', toggleSound);
  $('sfxVol').addEventListener('input', (e) => setSfxVolume(Number(e.target.value) / 100));
  $('sfxVol').addEventListener('change', (e) => setSfxVolume(Number(e.target.value) / 100));
  $('musicBtn').addEventListener('click', toggleMusic);
  $('musicPrev').addEventListener('click', playPrevTrack);
  $('musicNext').addEventListener('click', () => playNextTrack(true));
  $('musicMode').addEventListener('click', cycleMusicMode);
  $('musicVol').addEventListener('input', (e) => setMusicVolume(Number(e.target.value) / 100));
  $('musicVol').addEventListener('change', (e) => setMusicVolume(Number(e.target.value) / 100));
  $('musicSeek').addEventListener('input', (e) => seekMusic(Number(e.target.value) / 1000));
  $('musicSeek').addEventListener('change', (e) => seekMusic(Number(e.target.value) / 1000));
  $('trainToggle').addEventListener('change', (e) => {
    trainMode = !!e.target.checked;
    saveMusicPrefs();
    if (!trainMode) clearTrainingHints();
    else renderTrainingHints();
  });
  $('hintToggle').addEventListener('change', (e) => {
    hintMode = !!e.target.checked;
    saveMusicPrefs();
    applyAccessibility();
    if (!hintMode) clearHint();
    updateHud();
    setStatus(hintMode ? 'Подсказки включены: Q — подсказать ход, наведение — объяснение.' : 'Подсказки выключены.');
  });
  $('hintBtn').addEventListener('click', giveHint);
  $('pauseBtn').addEventListener('click', togglePause);
  $('applySeed').addEventListener('click', () => startWithSeed($('seedInput').value));
  $('copySeedLink').addEventListener('click', () => copyToClipboard(buildShareUrl(false), 'Ссылка на поле скопирована.'));
  $('copySeedResult').addEventListener('click', () => copyToClipboard(buildShareUrl(true), 'Ссылка с результатом скопирована.'));
  $('shareBtn').addEventListener('click', () => copyToClipboard(
    buildShareUrl(true),
    'Ссылка с сидом и результатом скопирована — отправьте её другу.'
  ));
  $('seedVal').addEventListener('click', () => {
    const s = mode === 'run' ? runBaseSeed : seed;
    copyToClipboard(s, 'Сид скопирован: ' + s);
  });
  $('cellScale').addEventListener('input', (e) => {
    boardScale = Number(e.target.value) / 100;
    $('cellScaleLabel').textContent = e.target.value + '%';
    saveMusicPrefs();
    fitBoardCell();
  });
  $('reduceMotion').addEventListener('change', (e) => { reduceMotion = !!e.target.checked; saveMusicPrefs(); applyAccessibility(); });
  $('colorBlind').addEventListener('change', (e) => { colorBlind = !!e.target.checked; saveMusicPrefs(); applyAccessibility(); });
  $('helpBtn').addEventListener('click', () => $('helpOverlay').classList.add('show'));
  $('closeHelp').addEventListener('click', () => $('helpOverlay').classList.remove('show'));
  $('helpOverlay').addEventListener('click', e => { if (e.target === $('helpOverlay')) $('helpOverlay').classList.remove('show'); });

  $('modeSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (!b) return;
    const nextMode = b.dataset.mode;
    if (nextMode === mode) return;
    if (nextMode === 'run') startRun(true);
    else startClassic(diffKey);
  });

  $('difficulty').addEventListener('click', e => {
    const b = e.target.closest('button[data-diff]');
    if (!b) return;
    startClassic(b.dataset.diff);
  });

  $('buyScan').addEventListener('click', () => buyItem('scan'));
  $('buyShield').addEventListener('click', () => buyItem('shield'));
  $('buySafe').addEventListener('click', () => buyItem('safe'));
  $('buyLife').addEventListener('click', () => buyItem('life'));
  $('nextRoundBtn').addEventListener('click', () => nextRoundFromShop());
  $('shopOverlay').addEventListener('click', e => { /* don't close by backdrop to avoid accidental skip */ });

  $('resultClose').addEventListener('click', () => $('resultOverlay').classList.remove('show'));
  $('resultRestart').addEventListener('click', () => { $('resultOverlay').classList.remove('show'); startRun(true); });
  $('resultOverlay').addEventListener('click', e => { if (e.target === $('resultOverlay')) $('resultOverlay').classList.remove('show'); });

  let resizeT = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => { fitBoardCell(); }, 60);
  });

  // Try to start music on load (may be blocked), and reliably start on first user gesture.
  loadMusicPrefs();
  setMusicSource(musicIndex, false);
  if (musicMode === 'shuffle') refillShuffleBag();
  applyMusicState();
  applySfxUi();
  $('trainToggle').checked = !!trainMode;
  startMusicIfNeeded();
  const unlockMusic = () => { startMusicIfNeeded(); };
  window.addEventListener('pointerdown', unlockMusic, { passive: true });
  window.addEventListener('keydown', unlockMusic);

  function spawnTitleSparks(el) {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const colors = ['#ffd866', '#ff7b72', '#ffa657', '#79c0ff', '#7ee787', '#d2a8ff', '#f2a7d8'];
    for (let i = 0; i < 10; i++) {
      const s = document.createElement('div');
      s.className = 'spark';
      const a = Math.random() * Math.PI * 2;
      const dist = 8 + Math.random() * 24;
      s.style.left = (cx - 2) + 'px';
      s.style.top = (cy - 2) + 'px';
      s.style.setProperty('--dx', Math.cos(a) * dist + 'px');
      s.style.setProperty('--dy', Math.sin(a) * dist + 'px');
      const color = colors[Math.floor(Math.random() * colors.length)];
      s.style.background = color;
      s.style.color = color;
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 750);
    }
  }

  function boomTitleLetter() {
    const letters = Array.from(document.querySelectorAll('#gameTitle .tl'));
    if (!letters.length) return;
    const el = letters[Math.floor(Math.random() * letters.length)];
    el.classList.remove('boom');
    void el.offsetWidth;
    el.classList.add('boom');
    spawnTitleSparks(el);
    setTimeout(() => el.classList.remove('boom'), 600);
  }

  setInterval(() => {
    if (document.hidden) return;
    boomTitleLetter();
    if (Math.random() < 0.25) setTimeout(boomTitleLetter, 140);
  }, 2200);

  // Boot
  loadSidePrefs();
  applySideState();
  $('sideToggle').addEventListener('click', toggleSide);
  loadMusicPrefs();
  applyAccessibility();

  // Open a shared field from URL: ?seed=...&mode=classic|run&diff=easy|mid|hard&res=...
  let urlSeed = '', urlMode = '', urlDiff = '', urlRes = '';
  try {
    const p = new URLSearchParams(location.search);
    urlSeed = p.get('seed') || '';
    urlMode = p.get('mode') || '';
    urlDiff = p.get('diff') || '';
    urlRes = p.get('res') || '';
  } catch (_) {}
  if (urlDiff && DIFFS[urlDiff]) diffKey = urlDiff;
  if (urlSeed) setSeed(urlSeed);
  if (urlMode === 'run') startRun(true, !!urlSeed);
  else {
    startClassic(diffKey, !!urlSeed);
    if (urlMode === 'classic' && urlSeed) { /* shared classic field */ }
  }
  if (urlSeed) $('seedInput').value = urlSeed;
  if (urlRes) setStatus('Соперник: ' + urlRes + ' · ваш сид ' + seed + '. Покажите, что вы лучше!', 'win');
})();
