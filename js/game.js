// SaPper+ — game state machine, input and UI wiring.
// Pure logic lives in js/core.js, js/storage.js, js/solver.js, js/audio.js.
(() => {
  'use strict';

  const Sapper = window.Sapper;
  const C = Sapper.core, S = Sapper.store, V = Sapper.solver, A = Sapper.audio;
  const { DIFFS, RUN_ROUNDS, COMBO_MS, SHOP, ACHIEVEMENTS, THEMES } = C;
  const $ = id => document.getElementById(id);
  const boardEl = $('board');
  const p = Sapper.prefs;

  let mode = 'classic';          // 'classic' | 'run'
  let diffKey = 'easy';
  let isDaily = false, dailyDate = '';
  let cfg = { ...DIFFS.easy };

  // run state
  let runRound = 0, runBank = 0, runScore = 0, runActive = false;
  let runShields = 0, runScanners = 2, runSafe = 0;
  let runExtraLife = 0, runLifeBoughtThisShop = false;
  let runStats = { roundsWon: 0, minesDefused: 0, treasures: 0, safeOpensUsed: 0, scansUsed: 0, maxCombo: 1, time: 0 };

  // board state
  let cells = [], cursor = -1;
  let started = false, ended = false;
  let openedCount = 0, flagCount = 0;
  let elapsed = 0, ticks = 0, lastTickAt = 0;
  let score = 0, combo = 0, maxCombo = 1, lastOpenAt = 0;
  let scanners = 3, shields = 0, safeOpens = 0;
  let treasuresFound = 0, treasuresTotal = 0;
  let timerId = null;
  let trainMode = false, scanArmed = false;
  let hintMode = false, hintTarget = null;
  let paused = false, pauseStartedAt = 0;
  let seed = '', runBaseSeed = '';
  let conflictSet = new Set();
  let hintTooltipTimer = null, explainSourceIdx = -1;
  let history = [], reviewData = null;
  let lastResult = null;
  let stateVersion = 0, conflictVersion = -1, lastTrainKey = '';
  function markStateChanged() { stateVersion++; }
  const coarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  let trainFrameCells = [], trainProbCells = [], trainProbs = null, trainProbsKey = '';
  let flagMode = false;
  let activeChallenge = null;
  let touchPress = null, suppressClickIdx = -1, suppressClickUntil = 0, touchContextUntil = 0;
  let lastTouchDownAt = 0, reviewToken = 0, suppressTouchCompat = false;

  const neighbors = i => C.neighbors(i, cfg.w, cfg.h);

  function setSeed(s) { seed = C.setSeed(s); return seed; }

  function currentRoundCfg() {
    if (mode !== 'run') return { ...DIFFS[diffKey] };
    const r = RUN_ROUNDS[runRound];
    return { name: `Раунд ${runRound + 1}`, w: r.w, h: r.h, mines: r.mines, cell: r.cell };
  }

  function syncModeUI() {
    document.querySelectorAll('#modeSeg button').forEach(b => {
      b.classList.toggle('on', (b.dataset.mode === 'run') === (mode === 'run'));
    });
    $('difficulty').style.display = mode === 'classic' ? '' : 'none';
    $('roundBadge').style.display = mode === 'run' ? '' : 'none';
    $('shieldStat').style.display = mode === 'run' ? '' : 'none';
    $('bankStat').style.display = mode === 'run' ? '' : 'none';
    $('livesStat').style.display = mode === 'run' ? '' : 'none';
    $('safeBtn').style.display = mode === 'run' ? '' : 'none';
    $('dailyBtn').classList.toggle('on', isDaily);
    if (mode === 'run') $('roundVal').textContent = `${runRound + 1}/10`;
    $('resumeBtn').style.display = (mode !== 'run' && S.loadRun()) ? '' : 'none';
  }

  function resetRunState() {
    runRound = 0; runBank = 0; runScore = 0; runActive = true;
    runShields = 0; runScanners = 2; runSafe = 0;
    runExtraLife = 0; runLifeBoughtThisShop = false;
    runStats = { roundsWon: 0, minesDefused: 0, treasures: 0, safeOpensUsed: 0, scansUsed: 0, maxCombo: 1, time: 0 };
  }
  function applyInventoryToRound() {
    if (mode === 'run') { scanners = runScanners; shields = runShields; safeOpens = runSafe; }
    else { scanners = 3; shields = 0; safeOpens = 0; }
  }
  function persistInventoryFromRound() {
    if (mode === 'run') { runScanners = scanners; runShields = shields; runSafe = safeOpens; }
  }

  let lastFitKey = '';
  function fitBoardCell() {
    const panel = boardEl.parentElement;
    if (!panel) return;
    const mobile = window.innerWidth <= 760 || window.matchMedia('(pointer: coarse)').matches;
    // Mobile browsers fire resize when the address bar hides/shows; skip the
    // layout write when nothing that affects the board size actually changed.
    const key = panel.clientWidth + ':' + p.boardScale + ':' + cfg.w + 'x' + cfg.h + ':' + cfg.cell + ':' + (mobile ? 1 : 0);
    if (key === lastFitKey) return;
    lastFitKey = key;
    const style = getComputedStyle(panel);
    const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const avail = Math.max(240, panel.clientWidth - pad - 4);
    const gap = 2;
    const maxByWidth = Math.floor((avail - gap * (cfg.w - 1)) / cfg.w);
    const desired = Math.round(cfg.cell * p.boardScale);
    // Keep touch targets usable: medium and large fields may scroll instead of
    // shrinking cells to 10–18 px. The scale slider can also zoom past the fit.
    const size = mobile
      ? (p.boardScale > 1 ? desired : Math.max(24, Math.min(desired, maxByWidth)))
      : Math.max(18, Math.min(desired, maxByWidth));
    boardEl.style.setProperty('--cell', size + 'px');
  }

  function cancelTouchPress() {
    if (!touchPress) return;
    clearTimeout(touchPress.timer);
    touchPress = null;
  }

  function clearDocSelection() {
    try {
      const sel = window.getSelection && window.getSelection();
      if (sel && sel.rangeCount) sel.removeAllRanges();
    } catch (_) {}
  }

  function cellIndexFromEvent(e) {
    const el = e.target && e.target.closest ? e.target.closest('.cell') : null;
    if (!el || !boardEl.contains(el)) return -1;
    const i = Number(el.dataset.i);
    return Number.isInteger(i) ? i : -1;
  }

  function bindBoardInput() {
    boardEl.addEventListener('click', e => {
      const i = cellIndexFromEvent(e);
      if (i < 0) return;
      if (suppressClickIdx === i && Date.now() < suppressClickUntil) {
        suppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      onLeft(i);
    });
    boardEl.addEventListener('contextmenu', e => {
      e.preventDefault();
      const i = cellIndexFromEvent(e);
      if (i < 0) return;
      const fromTouch = e.pointerType === 'touch' || e.pointerType === 'pen' ||
        !!(e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents);
      // Android emits contextmenu for the same long press handled below.
      if (fromTouch || Date.now() < touchContextUntil) return;
      onRight(i);
    });
    boardEl.addEventListener('pointerdown', e => {
      if ((e.pointerType !== 'touch' && e.pointerType !== 'pen') || e.button !== 0) return;
      const i = cellIndexFromEvent(e);
      if (i < 0) return;
      lastTouchDownAt = Date.now();
      clearDocSelection();
      cancelTouchPress();
      if (!e.isPrimary) return;
      touchContextUntil = Date.now() + 1400;
      const press = { i, pointerId: e.pointerId, long: false, timer: 0 };
      press.timer = setTimeout(() => {
        if (touchPress !== press) return;
        press.long = true;
        suppressClickIdx = i;
        suppressClickUntil = Date.now() + 1200;
        touchContextUntil = Date.now() + 1200;
        if (!ended && !paused && cells[i] && !cells[i].open) {
          onRight(i);
          setStatus(cells[i].flag ? '⚑ Флаг поставлен.' : 'Флаг снят.');
          if (navigator.vibrate) navigator.vibrate(20);
        }
      }, 480);
      touchPress = press;
    });
    if (!coarsePointer) {
      boardEl.addEventListener('mouseover', e => {
        // Android dispatches compatibility mouse events after touch; on coarse
        // pointers we do not bind mouseover at all.
        if ((e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) || Date.now() - lastTouchDownAt < 400) return;
        const el = e.target && e.target.closest ? e.target.closest('.cell') : null;
        if (!el || el.contains(e.relatedTarget)) return;
        const i = Number(el.dataset.i);
        if (Number.isInteger(i)) setCursor(i);
      });
    }
  }

  function initRound(restore) {
    cfg = currentRoundCfg();
    reviewToken++;
    clearInterval(timerId); timerId = null;
    cancelTouchPress();
    if (runSnapshotTimer) { clearTimeout(runSnapshotTimer); runSnapshotTimer = null; }
    // Reset hint tracking before the old board is replaced; the old elements
    // no longer need cleanup.
    trainFrameCells = [];
    trainProbCells = [];
    trainProbs = null;
    trainProbsKey = '';
    lastTrainKey = '';
    lastFitKey = '';
    // Compute the final cell size before inserting cells: the board panel width
    // does not depend on board content, so this avoids a forced style/layout
    // inside requestAnimationFrame and a second style pass after the resize.
    fitBoardCell();
    boardEl.style.gridTemplateColumns = `repeat(${cfg.w}, var(--cell))`;
    const count = cfg.w * cfg.h;
    const oldCells = cells;
    const reuse = oldCells.length === count && oldCells[0] && oldCells[0].el &&
      oldCells[0].el.parentElement === boardEl;
    activeFloats = [];
    if (reuse) {
      const floats = boardEl.querySelectorAll('.float');
      for (let i = 0; i < floats.length; i++) floats[i].remove();
    } else {
      let html = '';
      for (let i = 0; i < count; i++) {
        html += '<button type="button" class="cell" data-i="' + i + '" role="gridcell"></button>';
      }
      boardEl.innerHTML = html;
    }
    cells = [];
    started = restore ? !!restore.started : false;
    ended = false;
    openedCount = restore ? restore.openedCount || 0 : 0;
    flagCount = restore ? restore.flagCount || 0 : 0;
    elapsed = restore ? restore.elapsed || 0 : 0;
    ticks = 0;
    score = restore ? restore.score || 0 : 0;
    combo = restore ? restore.combo || 0 : 0;
    maxCombo = restore ? restore.maxCombo || 1 : 1;
    lastOpenAt = 0;
    treasuresFound = restore ? restore.treasuresFound || 0 : 0;
    treasuresTotal = restore ? restore.treasuresTotal || 0 : 0;
    runLifeBoughtThisShop = false;
    paused = false; pauseStartedAt = 0;
    clearHint();
    conflictSet = new Set();
    conflictVersion = -1;
    history = restore && Array.isArray(restore.history) ? restore.history : [];
    reviewData = null;
    lastResult = null;
    $('reviewBtn').style.display = 'none';
    lastTrainKey = '';
    setScanArmed(false);
    applyInventoryToRound();

    const nextCells = new Array(count);
    const children = boardEl.children;
    for (let i = 0; i < count; i++) {
      const el = reuse ? oldCells[i].el : children[i];
      if (reuse) {
        // Reuse the existing buttons on same-size boards instead of removing
        // and recreating hundreds of DOM nodes on every new game.
        if (el.className !== 'cell') el.className = 'cell';
        if (el.hasAttribute('data-mark')) el.removeAttribute('data-mark');
        if (el.hasAttribute('aria-label')) el.removeAttribute('aria-label');
        if (el.firstChild) el.textContent = '';
      }
      const c = { mine: false, open: false, flag: false, adj: 0, scan: '', treasure: false, defused: false, el };
      if (restore && restore.cells && restore.cells[i]) {
        Object.assign(c, restore.cells[i]);
        c.el = el;
      }
      nextCells[i] = c;
    }
    cells = nextCells;
    markStateChanged();

    syncModeUI();
    document.querySelectorAll('#difficulty button').forEach(b => b.classList.toggle('on', b.dataset.diff === diffKey));
    const label = mode === 'run' ? `Раунд ${runRound + 1}/10` : (isDaily ? `Ежедневное испытание ${dailyDate}` : cfg.name);
    setStatus(`${label}: поле ${cfg.w}×${cfg.h}, мин ${cfg.mines}. ${mode === 'run' ? 'Очки идут в банк. Поражение без щита — конец забега.' : 'Первый клик безопасен.'}`);
    updateHud();
    setCursor(restore ? (restore.cursor || 0) : Math.floor((cfg.w * cfg.h) / 2));
    if (typeof window.ResizeObserver !== 'function') requestAnimationFrame(fitBoardCell);
    if (trainMode) renderTrainingHints();
    if (started && mode === 'run') startTimer();
  }

  function applyDailyIdentity(value) {
    const id = C.dailyIdentity(value);
    isDaily = true;
    dailyDate = id.date;
    diffKey = id.diff;
    setSeed(id.seed);
    updateDailyBadge();
  }

  function startClassic(key, keepSeed, daily) {
    mode = 'classic';
    runActive = false;
    isDaily = !!daily;
    if (isDaily) applyDailyIdentity(seed);
    else {
      if (key) diffKey = key;
      if (!keepSeed) setSeed(C.makeSeed());
    }
    closeOverlays();
    setScanArmed(false);
    clearHint();
    paused = false;
    syncModeUI();
    initRound();
  }
  function startDaily() { startClassic(diffKey, false, true); }

  function startRun(newRun, keepSeed) {
    mode = 'run';
    isDaily = false;
    if (newRun || !runActive) {
      resetRunState();
      runBaseSeed = keepSeed ? seed : C.makeSeed();
    }
    setSeed(`${runBaseSeed}-r${runRound + 1}`);
    closeOverlays();
    setScanArmed(false);
    clearHint();
    paused = false;
    syncModeUI();
    initRound();
    // Only a fresh run replaces the saved resume snapshot.
    if (newRun) S.clearRun();
    syncModeUI();
  }

  function newGame() {
    scanArmed = false;
    $('scanBtn').classList.remove('armed');
    boardEl.classList.remove('scan-armed');
    if (isDaily) startClassic(diffKey, true, true);
    else if (mode === 'run') startRun(true);
    else startClassic(diffKey);
  }

  function closeOverlays() {
    $('shopOverlay').classList.remove('show');
    $('resultOverlay').classList.remove('show');
    $('reviewOverlay').classList.remove('show');
    $('achievementsOverlay').classList.remove('show');
    $('appearanceOverlay').classList.remove('show');
    $('trainerOverlay').classList.remove('show');
    $('challengeOverlay').classList.remove('show');
  }

  function generate(safeIdx) {
    const board = C.generateBoard(seed, cfg.w, cfg.h, cfg.mines, safeIdx);
    board.mines.forEach(i => { cells[i].mine = true; });
    cells.forEach((c, i) => { c.adj = board.adj[i]; });
    board.treasures.forEach(i => { cells[i].treasure = true; });
    treasuresTotal = board.treasures.size;
    markStateChanged();
  }

  let comboFillPct = -1, comboAnim = null, comboAnimated = false;
  function stopComboAnim() {
    if (comboAnim) { comboAnim.cancel(); comboAnim = null; }
  }
  function setComboFill(pct) {
    stopComboAnim();
    comboAnimated = false;
    const v = Math.round(Math.max(0, Math.min(100, pct)) * 2) / 2;
    if (v === comboFillPct) return;
    comboFillPct = v;
    $('comboFill').style.transform = 'scaleX(' + (v / 100) + ')';
  }
  function startComboFill() {
    stopComboAnim();
    const el = $('comboFill');
    comboFillPct = 100;
    el.style.transform = 'scaleX(1)';
    // Drive the countdown with a single compositor animation instead of
    // writing transform every 100ms (each write repainted/committed the page).
    // The bar is a status indicator, so it keeps animating under reduce-motion.
    if (typeof el.animate === 'function') {
      comboAnim = el.animate(
        [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
        { duration: COMBO_MS, easing: 'linear', fill: 'forwards' }
      );
      comboAnimated = true;
    } else {
      comboAnimated = false;
    }
  }
  function setText(id, value) {
    const el = $(id);
    const s = String(value);
    if (el.textContent !== s) el.textContent = s;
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
        if (!document.hidden) setText('timeVal', C.fmtTime(elapsed));
      }
      if (document.hidden || combo <= 0) return;
      const left = 1 - (Date.now() - lastOpenAt) / COMBO_MS;
      if (!comboAnimated) setComboFill(Math.max(0, left) * 100);
      if (left <= 0) {
        combo = 0;
        setComboFill(0);
        setText('comboVal', '×1');
      }
    }, 100);
  }

  function setCellMark(el, mark) {
    if ((el.dataset.mark || '') === mark) return;
    if (mark) el.dataset.mark = mark; else el.removeAttribute('data-mark');
  }
  function cellMark(c) {
    if (c.open) {
      if (c.defused) return '🛡';
      if (c.mine) return '💣';
      if (c.treasure) return '⭐';
      return c.adj ? String(c.adj) : '';
    }
    return c.flag ? '⚑' : (c.scan === 'safe' ? '·' : (c.scan === 'mine' ? '!' : ''));
  }
  function clearTrainingHints() {
    lastTrainKey = '';
    // Only touch cells that actually carry hint decorations: a full-board
    // sweep on every cursor move was a visible lag source on large fields.
    for (let k = 0; k < trainFrameCells.length; k++) {
      const c = cells[trainFrameCells[k]];
      if (c && c.el) c.el.classList.remove('teach-frame');
    }
    trainFrameCells = [];
    for (let k = 0; k < trainProbCells.length; k++) {
      const c = cells[trainProbCells[k]];
      if (!c || !c.el) continue;
      c.el.classList.remove('prob-cell');
      const prob = c.el.querySelector('.prob');
      if (prob) prob.remove();
      setCellMark(c.el, cellMark(c));
    }
    trainProbCells = [];
  }
  function renderTrainingHints() {
    if (!trainMode || ended || cursor < 0) {
      if (lastTrainKey || trainFrameCells.length || trainProbCells.length) clearTrainingHints();
      return;
    }
    // Recompute only when the cursor or the board actually changed.
    const key = cursor + ':' + stateVersion + ':' + (started ? 1 : 0);
    if (key === lastTrainKey) return;
    clearTrainingHints();
    lastTrainKey = key;
    const frame = C.trainingArea(cursor, cfg.w, cfg.h);
    frame.forEach(i => {
      const c = cells[i];
      if (c && !c.open) { c.el.classList.add('teach-frame'); trainFrameCells.push(i); }
    });
    const probsKey = stateVersion + ':' + (started ? 1 : 0);
    if (!trainProbs || trainProbsKey !== probsKey) {
      trainProbs = V.calcProbabilities({ cells, w: cfg.w, h: cfg.h, mines: cfg.mines, started });
      trainProbsKey = probsKey;
    }
    const probs = trainProbs;
    frame.forEach(i => {
      const c = cells[i];
      if (!c || c.open || c.flag || c.defused || c.scan) return;
      const prob = probs[i];
      if (prob == null) return;
      let pct = Math.round(prob * 100);
      if (prob > 0 && pct === 0) pct = 1;
      if (prob < 1 && pct === 100) pct = 99;
      const span = document.createElement('span');
      span.className = 'prob ' + (pct >= 60 ? 'danger' : (pct <= 20 ? 'safe' : 'mid'));
      span.textContent = pct + '%';
      setCellMark(c.el, '');
      c.el.appendChild(span);
      c.el.classList.add('prob-cell');
      trainProbCells.push(i);
    });
  }

  function clearHint() {
    const old = hintTarget;
    hintTarget = null;
    clearExplanation();
    if (old) {
      if (cells[old.index]) renderCell(old.index);
      if (old.sourceIdx != null && cells[old.sourceIdx]) renderCell(old.sourceIdx);
    }
  }
  function hideHintTooltip() {
    const tip = $('hintTooltip');
    if (tip) tip.remove();
    if (hintTooltipTimer) { clearTimeout(hintTooltipTimer); hintTooltipTimer = null; }
  }
  function clearExplanation() {
    const old = explainSourceIdx;
    explainSourceIdx = -1;
    hideHintTooltip();
    if (old >= 0 && cells[old]) renderCell(old);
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
    tip.style.display = 'block';
    const r = el.getBoundingClientRect();
    const halfW = tip.offsetWidth / 2;
    const left = Math.max(halfW + 8, Math.min(window.innerWidth - halfW - 8, r.left + r.width / 2));
    const below = r.top - 6 - tip.offsetHeight < 0;
    tip.style.left = left + 'px';
    tip.style.top = (below ? r.bottom + 6 : r.top - 6) + 'px';
    tip.style.transform = below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)';
    if (hintTooltipTimer) clearTimeout(hintTooltipTimer);
    hintTooltipTimer = setTimeout(() => { hideHintTooltip(); }, 5000);
  }

  function setCursor(i) {
    if (i < 0 || i >= cells.length) return;
    if (cursor === i) { if (trainMode && !coarsePointer) renderTrainingHints(); return; }
    // Tooltip and its source live only until the next cursor move.
    clearExplanation();
    if (cursor >= 0 && cells[cursor]) cells[cursor].el.classList.remove('cursor');
    cursor = i;
    if (cursor >= 0 && cells[cursor]) cells[cursor].el.classList.add('cursor');
    // On touch devices a tap is an explicit action handled by onLeft/onRight;
    // do not run hint/probability work on every pointer move.
    if (!coarsePointer) {
      if (trainMode) renderTrainingHints();
      if (hintMode) explainCell(i);
    }
  }

  function giveHint() {
    if (!started || ended || paused) { setStatus('Подсказка доступна только во время игры.'); return; }
    clearHint();
    const h = V.findGuaranteed({ cells, w: cfg.w, h: cfg.h, mines: cfg.mines, started, ended });
    if (!h) { setStatus('Однозначного хода нет — решайте сами.'); return; }
    hintTarget = h;
    renderCell(h.index);
    if (h.sourceIdx != null && cells[h.sourceIdx]) renderCell(h.sourceIdx);
    showHintTooltip(h.index, (h.kind === 'safe' ? '✓ Безопасно' : '⚠ Мина') + ' — ' + h.reason);
    setStatus('💡 ' + (h.kind === 'safe' ? 'Безопасная клетка' : 'Мина') + ': ' + h.reason);
    A.beep(h.kind === 'safe' ? 760 : 300, .08, 'sine', .06);
  }
  function explainCell(i) {
    const r = V.explain({ cells, w: cfg.w, h: cfg.h, i });
    if (!r) return;
    const old = explainSourceIdx;
    explainSourceIdx = r.sourceIdx;
    if (old >= 0 && old !== r.sourceIdx && cells[old]) renderCell(old);
    renderCell(r.sourceIdx);
    showHintTooltip(i, r.text);
  }
  function renderConflicts() {
    if (conflictVersion === stateVersion) return;
    conflictVersion = stateVersion;
    const bad = V.findConflicts({ cells, w: cfg.w, h: cfg.h, started, ended });
    const old = conflictSet;
    conflictSet = bad;
    old.forEach(i => { if (!bad.has(i) && cells[i]) cells[i].el.classList.remove('conflict'); });
    bad.forEach(i => { if (!old.has(i) && cells[i]) cells[i].el.classList.add('conflict'); });
  }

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
  }

  function applyAccessibility() {
    document.body.classList.toggle('reduce-motion', p.reduceMotion);
    document.body.classList.toggle('color-blind', p.colorBlind);
    $('cellScale').value = String(Math.round(p.boardScale * 100));
    $('cellScaleLabel').textContent = Math.round(p.boardScale * 100) + '%';
    $('reduceMotion').checked = p.reduceMotion;
    $('colorBlind').checked = p.colorBlind;
    $('hintToggle').checked = hintMode;
    applyTheme();
    fitBoardCell();
  }

  function addPoints(n) {
    score += n;
    if (mode === 'run') { runBank += n; runScore += n; }
    setText('scoreVal', score);
    if (mode === 'run') setText('bankVal', runBank);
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
    c.defused = true; c.open = true; c.scan = '';
    markStateChanged();
    renderCell(i);
    popup(i, '🛡');
    A.beep(260, .08, 'square', .06);
  }

  function onLeft(i) {
    if (ended || paused) return;
    if ($('shopOverlay').classList.contains('show') || $('resultOverlay').classList.contains('show') || $('statsOverlay').classList.contains('show')) return;
    clearHint();
    setCursor(i);
    if (coarsePointer) {
      if (hintMode) explainCell(i);
      if (trainMode) renderTrainingHints();
    }
    if (scanArmed) { scan(i, { fromArmed: true }); return; }
    const c = cells[i];
    if (flagMode && !c.open) {
      onRight(i);
      setStatus(c.flag ? '⚑ Флаг поставлен.' : 'Флаг снят.');
      return;
    }
    if (c.open) { chord(i); return; }
    if (c.flag) { setStatus('Снимите флаг (ПКМ или кнопкой «Флаг»), чтобы открыть клетку.'); return; }
    if (!started) { generate(i); started = true; startTimer(); }
    if (c.mine) {
      const haveShield = (mode === 'run' ? runShields : shields) > 0;
      if (haveShield) {
        history.push({ k: 'open', i, defused: [i] });
        defuseMine(i);
        const left = mode === 'run' ? runShields : shields;
        setStatus(`Щит спас! Мина обезврежена. Осталось щитов: ${left}.`);
        updateHud(); checkWin(); return;
      }
      history.push({ k: 'open', i, fatal: i });
      lose(i); return;
    }
    history.push({ k: 'open', i, opened: reveal(i) });
    bumpCombo(); checkWin();
  }
  function onRight(i) {
    if (ended || paused || cells[i].open) return;
    clearHint();
    const c = cells[i];
    c.flag = !c.flag;
    flagCount += c.flag ? 1 : -1;
    markStateChanged();
    history.push({ k: 'flag', i, on: c.flag });
    renderCell(i);
    A.beep(c.flag ? 520 : 360, .05, 'square', .05);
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
    if (mineTargets.length) {
      const available = mode === 'run' ? runShields : shields;
      if (available >= mineTargets.length) {
        const safeTargets = targets.filter(n => !cells[n].mine);
        const opened = safeTargets.length ? reveal(safeTargets) : [];
        history.push({ k: 'chord', i, defused: mineTargets.slice(), opened });
        mineTargets.forEach(defuseMine);
        if (safeTargets.length) bumpCombo();
        const left = mode === 'run' ? runShields : shields;
        setStatus(`Щит обезвредил мину (${mineTargets.length}). Осталось щитов: ${left}.`);
        updateHud(); checkWin(); return;
      }
      history.push({ k: 'chord', i, fatal: mineTargets[0] });
      lose(mineTargets[0]); return;
    }
    history.push({ k: 'chord', i, opened: reveal(targets) });
    bumpCombo(); checkWin();
  }
  function reveal(start) {
    const queue = Array.isArray(start) ? start.slice() : [start];
    const openedList = [];
    let treasureJingle = false;
    while (queue.length) {
      const i = queue.pop();
      const c = cells[i];
      if (!c || c.open || c.flag || c.mine) continue;
      c.open = true; openedCount++; openedList.push(i);
      renderCell(i);
      if (c.treasure) {
        treasuresFound++;
        if (mode === 'run') runStats.treasures++;
        addPoints(150);
        popup(i, '+150 ⭐');
        if (!treasureJingle) { treasureJingle = true; A.beep(880, .09, 'sine', .08); }
      }
      if (c.adj === 0) {
        neighbors(i).forEach(n => {
          if (!cells[n].open && !cells[n].mine && !cells[n].flag) queue.push(n);
        });
      }
    }
    if (openedList.length) markStateChanged();
    // One sound per reveal keeps cascades from stacking timers and oscillators.
    if (openedList.length > 1) {
      A.beep(treasureJingle ? 660 : 280, .11, 'triangle', .055);
    } else if (!treasureJingle) {
      const pitch = 460 + Math.min(combo, 8) * 35;
      A.beep(pitch, .08, 'triangle', .07);
    }
    return openedList;
  }
  function bumpCombo() {
    const now = paused ? (pauseStartedAt || Date.now()) : Date.now();
    combo = (now - lastOpenAt <= COMBO_MS) ? Math.min(combo + 1, 8) : 1;
    lastOpenAt = now;
    if (combo > maxCombo) maxCombo = combo;
    if (combo > runStats.maxCombo) runStats.maxCombo = combo;
    addPoints(10 * Math.max(1, combo));
    if (combo > 1) popup(cursor, `×${combo}`);
    startComboFill();
    updateHud();
  }
  let activeFloats = [];
  const MAX_FLOATS = 6;
  function popup(i, text) {
    const c = cells[i]; if (!c) return;
    const el = c.el;
    const q = document.createElement('div');
    q.className = 'float';
    q.textContent = text;
    // Compute position from the grid instead of reading offsetLeft/offsetTop,
    // which forces a synchronous layout of the whole board on every move.
    const size = parseFloat(boardEl.style.getPropertyValue('--cell')) || cfg.cell;
    const gap = 2;
    q.style.left = ((i % cfg.w) * (size + gap) + 4) + 'px';
    q.style.top = (Math.floor(i / cfg.w) * (size + gap) - 2) + 'px';
    boardEl.appendChild(q);
    activeFloats.push(q);
    while (activeFloats.length > MAX_FLOATS) {
      const old = activeFloats.shift();
      if (old && old.parentNode) old.remove();
    }
    setTimeout(() => {
      if (q.parentNode) q.remove();
      const k = activeFloats.indexOf(q);
      if (k >= 0) activeFloats.splice(k, 1);
    }, 850);
    // Keep gameplay feedback animated even when reduce-motion is enabled.
    el.classList.add('pop');
    setTimeout(() => el.classList.remove('pop'), 180);
  }

  function showAchievementToast(list) {
    let box = $('achievementToasts');
    if (!box) {
      box = document.createElement('div');
      box.id = 'achievementToasts';
      box.className = 'achievement-toasts';
      document.body.appendChild(box);
    }
    list.forEach((a, idx) => {
      setTimeout(() => {
        const theme = Object.values(THEMES).find(t => t.unlock === a.id);
        const el = document.createElement('div');
        el.className = 'achievement-toast';
        el.textContent = `${a.icon} ${a.name} — ${a.desc}${theme ? ` Открыта тема «${theme.name}».` : ''}`;
        box.appendChild(el);
        setTimeout(() => el.remove(), 4500);
      }, idx * 300);
    });
  }

  function setFlagMode(v) {
    flagMode = !!v;
    if (flagMode && scanArmed) setScanArmed(false);
    $('flagModeBtn').classList.toggle('armed', flagMode);
    $('flagModeBtn').setAttribute('aria-pressed', String(flagMode));
    boardEl.classList.toggle('flag-armed', flagMode);
  }
  function setScanArmed(v) {
    scanArmed = !!v;
    if (scanArmed && flagMode) setFlagMode(false);
    $('scanBtn').classList.toggle('armed', scanArmed);
    boardEl.classList.toggle('scan-armed', scanArmed);
    if (scanArmed) setStatus('Режим сканера: кликните по закрытой клетке (повторно — отмена).');
  }
  function scan(i) {
    if (ended || paused) { setScanArmed(false); return; }
    if (!started) { setStatus('Сначала откройте любую клетку.'); setScanArmed(false); return; }
    if (scanners <= 0) { setStatus('Заряды сканера закончились.'); A.beep(180, .12, 'square', .05); setScanArmed(false); return; }
    if (i < 0 || !cells[i]) { setStatus('Наведите курсор на клетку.'); return; }
    const c = cells[i];
    if (c.open) { setStatus('Эта клетка уже открыта.'); return; }
    if (c.scan) { setStatus('Эта клетка уже просканирована.'); return; }
    clearHint();
    c.scan = c.mine ? 'mine' : 'safe';
    markStateChanged();
    history.push({ k: 'scan', i, res: c.scan });
    scanners--;
    if (mode === 'run') { runScanners = scanners; runStats.scansUsed++; }
    setScanArmed(false);
    renderCell(i);
    setStatus(c.mine ? '⚠ Сканер: здесь мина. Ставьте флаг.' : '✓ Сканер: здесь безопасно.');
    popup(i, c.mine ? '!' : '✓');
    A.beep(c.mine ? 220 : 760, .08, 'sine', .07);
    updateHud();
  }
  function useSafeOpen() {
    if (ended || paused || mode !== 'run') return;
    if (!started) { setStatus('Сначала откройте любую клетку.'); return; }
    if (safeOpens <= 0) { setStatus('Нет зарядов безопасного открытия. Купите в магазине.'); A.beep(180, .12, 'square', .05); return; }
    const candidates = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.open && !c.mine && !c.flag) candidates.push(i);
    }
    if (!candidates.length) { setStatus('Нет безопасных закрытых клеток.'); return; }
    clearHint();
    const i = C.choice(candidates);
    history.push({ k: 'safe', i, opened: reveal(i) });
    safeOpens--; runSafe = safeOpens; runStats.safeOpensUsed++;
    popup(i, '✨');
    setStatus('Безопасное открытие: клетка открыта.');
    bumpCombo(); checkWin();
  }

  function recordFinish(won) {
    const stats = S.loadStats();
    const wrongFlags = cells.filter(c => c.flag && !c.mine && !c.open).length;
    const scansUsed = mode === 'run' ? runStats.scansUsed : Math.max(0, 3 - scanners);
    const rec = {
      won, mode: isDaily ? 'daily' : mode, diff: diffKey,
      score: mode === 'run' && !isDaily ? runScore : score,
      time: elapsed, round: runRound + 1,
      treasures: mode === 'run' ? runStats.treasures : treasuresFound,
      scansUsed,
      safeOpensUsed: mode === 'run' ? runStats.safeOpensUsed : 0,
      minesDefused: mode === 'run' ? runStats.minesDefused : 0,
      maxCombo: mode === 'run' ? runStats.maxCombo : maxCombo,
      perfect: won && mode !== 'run' && scansUsed === 0 && wrongFlags === 0
    };
    if (isDaily) rec.dateKey = dailyDate;
    if (isDaily) S.submitDaily(stats, rec);
    else S.recordGame(stats, rec);
    const newly = S.evaluateAchievements(stats);
    S.saveStats(stats);
    if (newly.length) showAchievementToast(newly);
    S.addRecentGame({
      seed: mode === 'run' ? runBaseSeed : seed,
      mode: rec.mode, diff: diffKey, daily: isDaily, dateKey: rec.dateKey || '',
      won, score: rec.score, time: rec.time, round: rec.round
    });
    lastResult = {
      won, score: rec.score, time: rec.time, mode: rec.mode, diff: diffKey,
      dateKey: rec.dateKey || '', seed: mode === 'run' ? runBaseSeed : seed, round: rec.round
    };
    saveChallengeProgress(lastResult);
  }

  function saveTrainerFromReview() {
    if (!reviewData || reviewData.fatalIdx == null) return null;
    const r = reviewData;
    return S.saveTrainerItem({
      seed: isDaily ? dailySeed() : seed,
      mode: isDaily ? 'daily' : mode,
      diff: diffKey,
      dateKey: isDaily ? dailyDate : '',
      round: mode === 'run' ? runRound + 1 : 0,
      w: cfg.w, h: cfg.h, mines: cfg.mines,
      fatalIdx: r.fatalIdx,
      move: r.move,
      prob: r.prob,
      exact: r.exact,
      hint: r.hint || null,
      cells: (r.state || []).map(c => ({ open: !!c.open, flag: !!c.flag, mine: !!c.mine, defused: !!c.defused, scan: c.scan || '', count: c.count || 0 }))
    });
  }

  function lose(idx) {
    ended = true;
    conflictVersion = -1;
    clearInterval(timerId);
    if (idx !== undefined && cells[idx]) {
      cells[idx].el.classList.add('mine-hit');
      if (!cells[idx].open) { cells[idx].open = true; markStateChanged(); renderCell(idx); }
    }
    if (mode === 'run' && runExtraLife > 0) {
      runExtraLife = 0;
      persistInventoryFromRound();
      setComboFill(0);
      updateHud();
      A.beep(220, .10, 'sawtooth', .06);
      setTimeout(() => A.beep(440, .10, 'triangle', .05), 90);
      setStatus(`❤️ Второй шанс сработал! Раунд ${runRound + 1} перезапускается (без потери забега).`, 'win');
      setTimeout(() => { if (mode === 'run') initRound(); }, 900);
      return;
    }
    cells.forEach((c, i) => {
      if (c.mine && !c.open) { c.open = true; markStateChanged(); renderCell(i); }
      else if (c.flag && !c.mine) cells[i].el.classList.add('wrong');
    });
    setComboFill(0);
    A.beep(140, .18, 'sawtooth', .08);
    setTimeout(() => A.beep(90, .3, 'sawtooth', .06), 160);
    recordFinish(false);
    if (mode === 'run') {
      persistInventoryFromRound();
      if (runScore > S.getRunBest()) S.setRunBest(runScore);
      S.clearRun();
      updateHud();
      setStatus(`💥 Мина. Забег окончен на раунде ${runRound + 1}/10. Счёт забега: ${runScore}.`, 'lose');
      showRunResult(false);
    } else {
      if (score > S.getBest('classic', diffKey)) S.setBest('classic', diffKey, score);
      if (isDaily) updateDailyBadge();
      updateHud();
      setStatus('💥 Вы подорвались. Итог: ' + score + ' очков. Нажмите R или «Новая игра».', 'lose');
      if (activeChallenge || urlRes) {
        $('resultTitle').textContent = '💥 Подрыв';
        $('resultSubtitle').textContent = isDaily ? `Ежедневное испытание ${dailyDate}` : `Классика · ${DIFFS[diffKey].name}`;
        $('resultBig').textContent = `${score} очков`;
        $('resultDetail').textContent = `Время: ${C.fmtTime(elapsed)}. ${challengeSummaryText()}`;
        $('resultRestart').textContent = 'Новая партия';
        $('resultOverlay').classList.add('show');
      }
    }
    // The exact solver for the post-mortem can take tens of milliseconds on
    // large boards. Run it after the loss UI has painted so the final tap and
    // mine reveal stay responsive.
    const token = reviewToken;
    const finishReview = () => {
      if (token !== reviewToken) return;
      const firstOpen = history.find(e => e.k === 'open');
      const board = C.generateBoard(seed, cfg.w, cfg.h, cfg.mines, firstOpen ? firstOpen.i : undefined);
      reviewData = V.reviewMistake({ board, w: cfg.w, h: cfg.h, mines: cfg.mines, history, fatalIdx: idx });
      $('reviewBtn').style.display = reviewData ? '' : 'none';
      if (reviewData && reviewData.fatalIdx != null) saveTrainerFromReview();
      if (reviewData && reviewData.hint) {
        const st = $('status');
        if (st.textContent.indexOf('Разбор') === -1 && st.textContent.indexOf('Тренажёр') === -1) {
          st.textContent += ' Нажмите «🔎 Разбор» или «Тренажёр», чтобы разобрать упущенный ход.';
        }
      }
    };
    if (document.hidden) setTimeout(finishReview, 0);
    else requestAnimationFrame(() => setTimeout(finishReview, 0));
  }
  function checkWin() {
    const safeTotal = cfg.w * cfg.h - cfg.mines;
    if (openedCount !== safeTotal) return;
    ended = true;
    conflictVersion = -1;
    clearInterval(timerId);
    const timeBonus = Math.max(0, 300 - elapsed * 3);
    const scanBonus = scanners * 75;
    addPoints(timeBonus + scanBonus);
    let flagsMarked = false;
    cells.forEach((c, i) => { if (c.mine && !c.flag && !c.defused) { c.flag = true; flagCount++; flagsMarked = true; renderCell(i); } });
    if (flagsMarked) markStateChanged();
    setComboFill(0);
    combo = 0;
    persistInventoryFromRound();
    // Intermediate run rounds are not separate games in statistics.
    if (mode !== 'run' || runRound >= RUN_ROUNDS.length - 1) recordFinish(true);

    if (mode === 'run') {
      runStats.roundsWon++;
      if (runScore > S.getRunBest()) S.setRunBest(runScore);
      updateHud();
      A.beepWin();
      if (runRound >= RUN_ROUNDS.length - 1) {
        S.clearRun();
        setStatus(`🏆 Забег пройден! Все 10 раундов. Итог: ${runScore} очков.`, 'win');
        showRunResult(true);
      } else {
        setStatus(`🏆 Раунд ${runRound + 1} пройден! Банк: ${runBank}. Откройте магазин.`, 'win');
        openShop();
        saveRunSnapshot('shop');
      }
    } else {
      if (score > S.getBest('classic', diffKey)) S.setBest('classic', diffKey, score);
      if (isDaily) updateDailyBadge();
      updateHud();
      setStatus(`🏆 Поле чистое! ${C.fmtTime(elapsed)} · сокровища ${treasuresFound}/${treasuresTotal} · бонус +${timeBonus + scanBonus}. Итог: ${score} очков.${challengeSummaryText()}`, 'win');
      A.beepWin();
      if (activeChallenge || urlRes) {
        $('resultTitle').textContent = '🏆 Победа';
        $('resultSubtitle').textContent = isDaily ? `Ежедневное испытание ${dailyDate}` : `Классика · ${DIFFS[diffKey].name}`;
        $('resultBig').textContent = `${score} очков`;
        $('resultDetail').textContent = `Время: ${C.fmtTime(elapsed)}. Сокровища: ${treasuresFound}/${treasuresTotal}.${challengeSummaryText()}`;
        $('resultRestart').textContent = 'Новая партия';
        $('resultOverlay').classList.add('show');
      }
    }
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
    if (explainSourceIdx === i || (hintTarget && hintTarget.sourceIdx === i)) cls.push('reason-src');
    const clsStr = cls.join(' ');
    if (el.className !== clsStr) el.className = clsStr;
    setCellMark(el, cellMark(c));
    const label = c.open
      ? (c.defused ? 'мина обезврежена' : c.mine ? 'мина' : c.treasure ? 'сокровище' : c.adj ? `${c.adj} мин рядом` : 'пусто')
      : (c.flag ? 'флаг' : c.scan === 'mine' ? 'сканер: мина' : c.scan === 'safe' ? 'сканер: безопасно' : 'закрыто');
    if (el.getAttribute('aria-label') !== label) el.setAttribute('aria-label', label);
  }

  function updateDailyBadge() {
    const rec = S.getDailyRecord(dailyDate || C.dateKey());
    $('dailyBest').textContent = String(rec.bestScore || 0);
  }

  function updateHud() {
    const shieldsShow = mode === 'run' ? runShields : shields;
    const scannersShow = mode === 'run' ? runScanners : scanners;
    const safeShow = mode === 'run' ? runSafe : safeOpens;
    setText('timeVal', C.fmtTime(elapsed));
    setText('minesVal', Math.max(0, cfg.mines - flagCount));
    setText('scoreVal', score);
    setText('comboVal', '×' + Math.max(1, combo));
    setText('scannerVal', scannersShow);
    setText('scanCount', scannersShow);
    setText('shieldVal', shieldsShow);
    setText('bankVal', runBank);
    setText('lifeVal', runExtraLife + '/1');
    setText('safeCount', safeShow);
    setText('treasureVal', treasuresFound + '/' + treasuresTotal);
    const best = mode === 'run' ? Math.max(S.getRunBest(), runScore) : Math.max(S.getBest('classic', diffKey), score);
    setText('bestVal', best);
    setText('seedVal', seed ? (mode === 'run' ? `${runBaseSeed} · r${runRound + 1}` : seed) : '—');
    if (mode === 'run') setText('roundVal', `${runRound + 1}/10`);
    const safeDisabled = (mode !== 'run' || safeShow <= 0 || !started || ended || paused);
    if ($('safeBtn').disabled !== safeDisabled) $('safeBtn').disabled = safeDisabled;
    const scanDisabled = (scannersShow <= 0 || ended || paused);
    if ($('scanBtn').disabled !== scanDisabled) $('scanBtn').disabled = scanDisabled;
    const hintDisabled = (!started || ended || paused);
    if ($('hintBtn').disabled !== hintDisabled) $('hintBtn').disabled = hintDisabled;
    const pauseDisplay = mode === 'run' ? '' : 'none';
    if ($('pauseBtn').style.display !== pauseDisplay) $('pauseBtn').style.display = pauseDisplay;
    if (trainMode) renderTrainingHints();
    renderConflicts();
    if (mode === 'run' && started && !ended) scheduleRunSnapshot();
  }

  function setStatus(text, kind) {
    const el = $('status');
    el.textContent = text;
    el.classList.remove('win', 'lose');
    if (kind) el.classList.add(kind);
  }

  // ---------- Run resume ----------
  let runSnapshotTimer = null;
  function scheduleRunSnapshot() {
    if (runSnapshotTimer) return;
    runSnapshotTimer = setTimeout(() => {
      runSnapshotTimer = null;
      if (mode === 'run' && started && !ended) saveRunSnapshot('playing');
    }, 350);
  }
  function saveRunSnapshot(phase) {
    if (runSnapshotTimer) { clearTimeout(runSnapshotTimer); runSnapshotTimer = null; }
    S.saveRun({
      version: 1, phase: phase || 'playing', runRound, runBank, runScore,
      runShields, runScanners, runSafe, runExtraLife, runLifeBoughtThisShop,
      runBaseSeed, seed, diffKey, started,
      elapsed, score, combo, maxCombo,
      openedCount, flagCount, treasuresFound, treasuresTotal, cursor,
      runStats: JSON.parse(JSON.stringify(runStats)),
      history,
      cells: cells.map(c => ({
        mine: c.mine, open: c.open, flag: c.flag, adj: c.adj,
        scan: c.scan, treasure: c.treasure, defused: c.defused
      }))
    });
  }
  function restoreRun() {
    const s = S.loadRun();
    if (!s || s.version !== 1) { setStatus('Нет сохранённого забега.'); syncModeUI(); return; }
    mode = 'run'; isDaily = false; runActive = true;
    runRound = s.runRound || 0;
    runBank = s.runBank || 0;
    runScore = s.runScore || 0;
    runShields = s.runShields || 0;
    runScanners = s.runScanners == null ? 2 : s.runScanners;
    runSafe = s.runSafe || 0;
    runExtraLife = s.runExtraLife || 0;
    runLifeBoughtThisShop = !!s.runLifeBoughtThisShop;
    runBaseSeed = s.runBaseSeed || '';
    diffKey = DIFFS[s.diffKey] ? s.diffKey : 'easy';
    runStats = Object.assign({ roundsWon: 0, minesDefused: 0, treasures: 0, safeOpensUsed: 0, scansUsed: 0, maxCombo: 1, time: 0 }, s.runStats || {});
    setSeed(s.seed || `${runBaseSeed}-r${runRound + 1}`);
    closeOverlays();
    syncModeUI();
    if (s.phase === 'shop') {
      initRound();
      openShop(true);
      setStatus(`▶ Забег восстановлен в магазине после раунда ${runRound + 1}/10.`, 'win');
      return;
    }
    initRound(s);
    setStatus(`▶ Забег восстановлен: раунд ${runRound + 1}/10, счёт ${runScore}.`, 'win');
  }

  // ---------- Share / pause ----------
  function currentResultText() {
    const where = isDaily ? `испытание ${dailyDate}` :
      (mode === 'run' ? `забег, раунд ${runRound + 1}/10` : `классика ${DIFFS[diffKey].name}`);
    if (!started) return `${where}: не начинал`;
    if (ended) return `${where}: ${mode === 'run' ? runScore : score} очков за ${C.fmtTime(elapsed)}`;
    return `${where}: ${mode === 'run' ? runScore : score} очков за ${C.fmtTime(elapsed)} (в процессе)`;
  }
  function challengeMeta() {
    return {
      seed: mode === 'run' ? runBaseSeed : seed,
      mode: isDaily ? 'daily' : mode,
      diff: diffKey,
      dateKey: isDaily ? dailyDate : '',
      daily: !!isDaily
    };
  }
  function buildShareUrl(withResult, withChallenge) {
    const u = new URL(location.href);
    const meta = challengeMeta();
    u.searchParams.set('seed', meta.seed);
    u.searchParams.set('mode', mode);
    if (mode === 'classic') u.searchParams.set('diff', diffKey);
    if (meta.daily) u.searchParams.set('daily', '1');
    if (withResult) {
      u.searchParams.set('res', currentResultText());
      const rec = lastResult || { won: false, score: mode === 'run' ? runScore : score, time: elapsed };
      u.searchParams.set('cw', rec.won ? '1' : '0');
      u.searchParams.set('cs', String(Number(rec.score) || 0));
      u.searchParams.set('ct', String(Number(rec.time) || 0));
    } else if (withChallenge && activeChallenge && activeChallenge.challenger) {
      u.searchParams.set('cw', activeChallenge.challenger.won ? '1' : '0');
      u.searchParams.set('cs', String(Number(activeChallenge.challenger.score) || 0));
      u.searchParams.set('ct', String(Number(activeChallenge.challenger.time) || 0));
      u.searchParams.set('res', challengeResultText(activeChallenge.challenger, meta));
    }
    return u.toString();
  }
  function challengeResultText(rec, meta) {
    const where = meta.mode === 'daily' ? `испытание ${meta.dateKey || dailyDate}` : (meta.mode === 'run' ? 'забег' : `классика ${DIFFS[meta.diff] ? DIFFS[meta.diff].name : meta.diff}`);
    return `${where}: ${Number(rec.score) || 0} очков за ${C.fmtTime(Number(rec.time) || 0)}${rec.won ? '' : ' (поражение)'}`;
  }
  function saveChallengeProgress(rec) {
    const meta = challengeMeta();
    const mine = { won: !!rec.won, score: Number(rec.score) || 0, time: Number(rec.time) || 0 };
    const patch = { ...meta, mine };
    if (activeChallenge && activeChallenge.seed === meta.seed && activeChallenge.mode === meta.mode && activeChallenge.diff === meta.diff && (meta.dateKey || '') === (activeChallenge.dateKey || '') && activeChallenge.challenger) {
      patch.challenger = activeChallenge.challenger;
    }
    const saved = S.saveChallenge(patch);
    if (activeChallenge && saved && saved.id === S.challengeId(meta)) activeChallenge = Object.assign({}, activeChallenge, saved);
    return saved;
  }
  function challengeSummaryText() {
    const meta = challengeMeta();
    const rec = S.getChallenges().find(x => x.id === S.challengeId(meta));
    const activeMatches = activeChallenge && activeChallenge.seed === meta.seed && activeChallenge.mode === meta.mode && activeChallenge.diff === meta.diff && (meta.dateKey || '') === (activeChallenge.dateKey || '');
    const ch = (activeMatches && activeChallenge.challenger) || (rec && rec.challenger);
    if (!ch) return '';
    const mine = (rec && rec.mine) || (lastResult && lastResult.seed === meta.seed && lastResult.mode === meta.mode ? { won: !!lastResult.won, score: Number(lastResult.score) || 0, time: Number(lastResult.time) || 0 } : null);
    if (!mine) return ` Вызов: ${challengeResultText(ch, meta)}.`;
    const cmp = S.compareChallengeResult(mine, ch);
    const verdict = cmp > 0 ? 'Вы впереди.' : cmp < 0 ? 'Пока лидирует вызов.' : 'Ничья.';
    return ` Вызов: ${ch.score} очков / ${C.fmtTime(ch.time)}. Ваш лучший: ${mine.score} очков / ${C.fmtTime(mine.time)}. ${verdict}`;
  }
  async function copyChallengeLink() {
    const url = buildShareUrl(!!lastResult, true);
    await copyToClipboard(url, lastResult ? 'Ссылка-вызов с вашим результатом скопирована.' : 'Ссылка на этот сид скопирована.');
  }
  async function copyToClipboard(text, okMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        setStatus(okMsg, 'win'); return;
      }
    } catch (_) {}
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
    $('seedInput').value = text;
    $('seedInput').select();
    setStatus('Скопируйте вручную (Ctrl+C): ' + text);
  }
  async function downloadResultCard() {
    let rec = lastResult;
    if (!rec && isDaily) {
      const d = S.getDailyRecord(dailyDate);
      rec = { won: d.wins > 0, score: d.bestScore || 0, time: d.bestTime || 0, dateKey: dailyDate, seed };
    }
    if (!rec) { setStatus('Сначала завершите партию, чтобы создать карточку.'); return; }
    const canvas = document.createElement('canvas');
    canvas.width = 1080; canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 1080, 1080);
    grad.addColorStop(0, '#1b2735'); grad.addColorStop(1, '#0d1117');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 1080, 1080);
    ctx.strokeStyle = '#2a313c'; ctx.lineWidth = 2;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      ctx.strokeRect(60 + x * 120, 60 + y * 120, 100, 100);
    }
    ctx.fillStyle = 'rgba(13,17,23,.88)'; ctx.fillRect(60, 250, 960, 580);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e6edf3'; ctx.font = '700 76px "Segoe UI", Arial';
    ctx.fillText('Сапёр+', 540, 370);
    ctx.fillStyle = rec.won ? '#7ee787' : '#ffa198';
    ctx.font = '700 54px "Segoe UI", Arial';
    ctx.fillText(rec.won ? 'ПОБЕДА' : 'ПОРАЖЕНИЕ', 540, 470);
    ctx.fillStyle = '#e6edf3'; ctx.font = '700 64px "Segoe UI", Arial';
    ctx.fillText(String(rec.score) + ' очков', 540, 580);
    ctx.fillStyle = '#8b949e'; ctx.font = '32px "Segoe UI", Arial';
    const label = rec.dateKey ? `Ежедневное испытание ${rec.dateKey}` :
      (rec.mode === 'run' ? `Забег · раунд ${rec.round || 1}` : 'Классика');
    ctx.fillText(label, 540, 650);
    ctx.fillText('Время: ' + C.fmtTime(rec.time), 540, 705);
    ctx.fillStyle = '#58a6ff'; ctx.font = '26px "Segoe UI", Arial';
    ctx.fillText('Сид: ' + (rec.seed || seed), 540, 770);
    canvas.toBlob(async blob => {
      if (!blob) return;
      try {
        if (navigator.clipboard && window.ClipboardItem && window.isSecureContext) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          setStatus('Карточка результата скопирована в буфер обмена.', 'win');
          return;
        }
      } catch (_) {}
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'sapper-plus-' + (rec.dateKey || C.dateKey()) + '.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus('Карточка результата сохранена в PNG.', 'win');
    }, 'image/png');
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
  function replayRecord(rec) {
    if (!rec || !rec.seed) return;
    $('statsOverlay').classList.remove('show');
    $('reviewOverlay').classList.remove('show');
    setSeed(rec.seed);
    if (rec.daily) startClassic(rec.diff || diffKey, true, true);
    else if (rec.mode === 'run') startRun(true, true);
    else startClassic(rec.diff || diffKey, true);
    $('seedInput').value = rec.seed;
    setStatus('Повтор партии по сиду «' + rec.seed + '».', 'win');
  }
  function replayCurrentSeed() {
    $('reviewOverlay').classList.remove('show');
    if (isDaily) startClassic(diffKey, true, true);
    else if (mode === 'run') { setSeed(runBaseSeed); startRun(true, true); }
    else startClassic(diffKey, true);
    setStatus('Реванш на том же сиде. Теперь вы знаете, где ошибка.', 'win');
  }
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

  // ---------- Shop / result ----------
  function openShop(keepLife) {
    if (!keepLife) { runExtraLife = 0; runLifeBoughtThisShop = false; }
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
    $('buyLife').textContent = (runLifeBoughtThisShop || runExtraLife >= SHOP.life.max)
      ? 'Уже куплен (1/раунд)' : (runBank < SHOP.life.price ? 'Не хватает очков' : 'Купить (700)');
    $('nextRoundBtn').textContent = `Начать раунд ${runRound + 2}`;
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
      runBank -= SHOP.scan.price; runScanners++; scanners = runScanners; bought = 'Сканер куплен.';
    } else if (kind === 'shield') {
      if (runShields >= SHOP.shield.max) { setStatus('Максимум щитов: 2.'); refreshShop(); return; }
      if (runBank < SHOP.shield.price) { setStatus('Недостаточно очков для щита.'); refreshShop(); return; }
      runBank -= SHOP.shield.price; runShields++; shields = runShields; bought = `Щит куплен. Щитов теперь: ${runShields}.`;
    } else if (kind === 'safe') {
      if (runBank < SHOP.safe.price) { setStatus('Недостаточно очков для безопасного открытия.'); refreshShop(); return; }
      runBank -= SHOP.safe.price; runSafe++; safeOpens = runSafe; bought = 'Безопасное открытие куплено.';
    } else if (kind === 'life') {
      if (runLifeBoughtThisShop) { setStatus('Второй шанс в этом раунде уже куплен (лимит 1).'); refreshShop(); return; }
      if (runExtraLife >= SHOP.life.max) { setStatus('Второй шанс уже есть.'); refreshShop(); return; }
      if (runBank < SHOP.life.price) { setStatus('Недостаточно очков для второго шанса.'); refreshShop(); return; }
      runBank -= SHOP.life.price; runExtraLife = 1; runLifeBoughtThisShop = true;
      bought = 'Второй шанс куплен! При ошибке без щита раунд перезапустится (1 раз).';
    }
    if (!bought) return;
    persistInventoryFromRound();
    updateHud();
    refreshShop();
    saveRunSnapshot('shop');
    setStatus(bought, 'win');
    A.beep(760, .06, 'sine', .05);
  }
  function nextRoundFromShop() {
    $('shopOverlay').classList.remove('show');
    runRound++;
    if (runRound >= RUN_ROUNDS.length) { showRunResult(true); return; }
    setSeed(`${runBaseSeed}-r${runRound + 1}`);
    initRound();
    saveRunSnapshot();
  }
  function showRunResult(won) {
    const best = S.getRunBest();
    $('resultTitle').textContent = won ? '🏆 Забег пройден!' : '💥 Забег окончен';
    $('resultSubtitle').textContent = won
      ? 'Вы прошли все 10 раундов. Отличная серия!'
      : `Мина без щита остановила забег на раунде ${runRound + 1} из 10.`;
    $('resultBig').textContent = `Счёт забега: ${runScore} очков`;
    const bestLine = runScore >= best ? 'Это новый рекорд забега!' : `Рекорд забега: ${best}.`;
    const stats = `Раундов пройдено: ${runStats.roundsWon}/10 · Макс. комбо: ×${runStats.maxCombo} · Сокровищ: ${runStats.treasures} · Сканеров использовано: ${runStats.scansUsed} · Безопасных открытий: ${runStats.safeOpensUsed} · Обезврежено мин щитом: ${runStats.minesDefused} · Время в забеге: ${C.fmtTime(runStats.time)}`;
    $('resultDetail').textContent = `${bestLine} Банк: ${runBank}. ${stats}${challengeSummaryText()}`;
    $('resultRestart').textContent = 'Новый забег';
    $('resultOverlay').classList.add('show');
  }

  function openReview() {
    if (!reviewData) { setStatus('Разбор доступен после проигрыша.'); return; }
    const body = $('reviewBody');
    body.textContent = '';
    const r = reviewData;
    const coord = i => `стр. ${Math.floor(i / cfg.w) + 1}, стлб. ${(i % cfg.w) + 1}`;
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
    grid.style.gridTemplateColumns = `repeat(${cfg.w}, 20px)`;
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
        btn.addEventListener('click', () => replayRecord(rec));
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
      const btn = document.createElement('button');
      btn.className = 'theme-btn' + (p.theme === id ? ' on' : '');
      btn.disabled = !isUnlocked;
      const lockAchievement = ACHIEVEMENTS.find(a => a.id === theme.unlock);
      btn.textContent = (p.theme === id ? '✓ ' : '') + theme.name + (isUnlocked ? '' : ' 🔒');
      btn.title = isUnlocked ? 'Применить тему' : ('Откроется за достижение «' + (lockAchievement ? lockAchievement.name : theme.unlock) + '»');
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
    const note = document.createElement('p');
    note.textContent = 'Новые темы открываются за достижения. Масштаб поля, палитра для дальтоников и уменьшение анимаций находятся на верхней панели.';
    body.appendChild(note);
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
      replayRecord({ seed: item.seed, mode: item.mode, diff: item.diff, daily: item.mode === 'daily', dateKey: item.dateKey || '' });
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

    const current = challengeMeta();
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
    copyBtn.textContent = lastResult ? 'Скопировать вызов с моим результатом' : 'Скопировать ссылку на этот сид';
    copyBtn.addEventListener('click', copyChallengeLink);
    curRow.appendChild(copyBtn);
    currentBox.appendChild(curTitle);
    currentBox.appendChild(curMeta);
    currentBox.appendChild(curRow);
    if (activeChallenge && activeChallenge.challenger) {
      const cmp = document.createElement('p');
      cmp.textContent = 'Активный вызов: ' + challengeResultText(activeChallenge.challenger, activeChallenge) + challengeSummaryText();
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
        replayRecord({ seed: item.seed, mode: item.mode, diff: item.diff, daily: item.mode === 'daily', dateKey: item.dateKey || '' });
        if (item.challenger) {
          activeChallenge = { seed: item.seed, mode: item.mode, diff: item.diff, dateKey: item.dateKey || '', challenger: item.challenger };
          setStatus('Вызов: ' + challengeResultText(item.challenger, item) + ' · играйте на этом же сиде.', 'win');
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
          u.searchParams.set('res', challengeResultText(item.challenger, item));
        }
        await copyToClipboard(u.toString(), 'Ссылка на вызов скопирована.');
      });
      row.appendChild(meta);
      row.appendChild(playBtn);
      row.appendChild(copy);
      list.appendChild(row);
    });
    body.appendChild(list);
    $('challengeOverlay').classList.add('show');
  }

  // ---------- Input / wiring ----------
  document.addEventListener('keydown', e => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if ($('statsOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('statsOverlay').classList.remove('show');
      return;
    }
    if ($('achievementsOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('achievementsOverlay').classList.remove('show');
      return;
    }
    if ($('appearanceOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('appearanceOverlay').classList.remove('show');
      return;
    }
    if ($('trainerOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('trainerOverlay').classList.remove('show');
      return;
    }
    if ($('challengeOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('challengeOverlay').classList.remove('show');
      return;
    }
    if ($('reviewOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('reviewOverlay').classList.remove('show');
      return;
    }
    if ($('helpOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('helpOverlay').classList.remove('show');
      return;
    }
    if ($('shopOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') nextRoundFromShop();
      return;
    }
    if ($('resultOverlay').classList.contains('show')) {
      if (e.key === 'Escape' || e.key === 'Enter') $('resultOverlay').classList.remove('show');
      return;
    }
    const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      const x = C.clamp((cursor % cfg.w) + dx, 0, cfg.w - 1);
      const y = C.clamp(Math.floor(cursor / cfg.w) + dy, 0, cfg.h - 1);
      setCursor(y * cfg.w + x); return;
    }
    if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); onLeft(cursor); }
    else if (e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') onRight(cursor);
    else if (e.key === 's' || e.key === 'S' || e.key === 'ы' || e.key === 'Ы' || e.key === 'і' || e.key === 'І') {
      if (scanArmed) { setScanArmed(false); setStatus('Сканер отменён.'); return; }
      if (paused) { setStatus('Снимите паузу, чтобы пользоваться сканером.'); return; }
      if (!started) { setStatus('Сначала откройте любую клетку.'); return; }
      if (scanners <= 0) { setStatus('Заряды сканера закончились.'); A.beep(180, .12, 'square', .05); return; }
      setScanArmed(true);
    }
    else if (e.key === 'b' || e.key === 'B' || e.key === 'и' || e.key === 'И') useSafeOpen();
    else if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') newGame();
    else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь') A.toggleSound();
    else if (e.key === 'h' || e.key === 'H' || e.key === 'р' || e.key === 'Р') $('helpOverlay').classList.add('show');
    else if (e.key === 'p' || e.key === 'P' || e.key === 'з' || e.key === 'З') togglePause();
    else if (e.key === 'q' || e.key === 'Q' || e.key === 'й' || e.key === 'Й') giveHint();
    else if (e.key === 't' || e.key === 'T' || e.key === 'е' || e.key === 'Е') { $('trainToggle').checked = !$('trainToggle').checked; $('trainToggle').dispatchEvent(new Event('change')); }
    else if (e.key === 'i' || e.key === 'I' || e.key === 'ш' || e.key === 'Ш') toggleSide();
    else if (e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') startDaily();
    else if (e.key === 'u' || e.key === 'U' || e.key === 'г' || e.key === 'Г') openStats();
    else if (['1', '2', '3'].includes(e.key) && mode === 'classic') startClassic(['easy', 'mid', 'hard'][Number(e.key) - 1]);
  });

  // Listen on window so a release outside the board (or after lost capture)
  // never leaves the long-press timer armed. touchend is a fallback for Android
  // browsers that delay or drop pointerup.
  function releaseTouchPress(e) {
    // The cell action already ran on pointerup/touchend. Canceling the
    // Android compatibility mouse events avoids a synthetic click (and its
    // forced hit-test + style/layout pass) right after the board changed.
    if (e.type === 'touchend' && suppressTouchCompat) {
      suppressTouchCompat = false;
      if (e.cancelable) e.preventDefault();
    }
    const press = touchPress;
    if (!press) return;
    if (e.type === 'pointerup' && press.pointerId !== e.pointerId) return;
    cancelTouchPress();
    if (press.long) {
      suppressClickUntil = Date.now() + 500;
      if (e.type === 'pointerup') suppressTouchCompat = true;
    } else if (e.type === 'touchend' || e.pointerType === 'touch' || e.pointerType === 'pen') {
      // Open on release instead of waiting for a possibly delayed synthesized click.
      suppressClickIdx = press.i;
      suppressClickUntil = Date.now() + 1200;
      if (e.type === 'pointerup') suppressTouchCompat = true;
      else if (e.cancelable) e.preventDefault();
      onLeft(press.i);
    }
  }
  window.addEventListener('pointerup', releaseTouchPress, true);
  window.addEventListener('touchend', releaseTouchPress, { capture: true, passive: false });
  window.addEventListener('pointercancel', cancelTouchPress, true);
  window.addEventListener('touchcancel', cancelTouchPress, true);

  // One delegated listener set for the whole board instead of four closures per cell.
  bindBoardInput();
  // Suppress native context menu on board gaps, outline edges and paused overlay.
  boardEl.addEventListener('contextmenu', e => e.preventDefault());
  // Some mobile browsers still start a text selection on long press/drag even
  // with user-select:none. Cells and buttons are controls, not selectable text.
  const isEditableTarget = target => {
    const el = target && target.nodeType === 1 ? target : (target && target.parentElement);
    return !!(el && el.closest && el.closest('input, textarea, [contenteditable="true"]'));
  };
  document.addEventListener('selectstart', e => { if (!isEditableTarget(e.target)) e.preventDefault(); });
  document.addEventListener('dragstart', e => { if (!isEditableTarget(e.target)) e.preventDefault(); });
  document.addEventListener('selectionchange', () => {
    const active = document.activeElement;
    if (isEditableTarget(active)) return;
    clearDocSelection();
  });
  $('flagModeBtn').addEventListener('click', () => {
    setFlagMode(!flagMode);
    setStatus(flagMode
      ? '⚑ Режим флага: касание закрытой клетки ставит или снимает флаг.'
      : 'Режим флага выключен: касание открывает клетку.');
  });
  $('toolsToggle').addEventListener('click', () => {
    const open = $('toolbar').classList.toggle('tools-open');
    $('toolsToggle').textContent = open ? '☰ Скрыть' : '☰ Ещё';
    $('toolsToggle').title = open ? 'Скрыть дополнительные настройки' : 'Показать дополнительные настройки';
    $('toolsToggle').setAttribute('aria-expanded', String(open));
  });
  $('audioToggle').addEventListener('click', () => {
    const open = $('topActions').classList.toggle('audio-open');
    $('audioToggle').setAttribute('aria-expanded', String(open));
    $('audioToggle').textContent = open ? '✕ Звук' : '🎵 Звук';
    $('audioToggle').title = open ? 'Скрыть музыку и звуки' : 'Показать музыку и звуки';
  });
  $('hudToggle').addEventListener('click', () => {
    const open = $('hud').classList.toggle('hud-open');
    $('hudToggle').setAttribute('aria-expanded', String(open));
    $('hudToggle').textContent = open ? '✕' : '⋯';
    $('hudToggle').title = open ? 'Скрыть подробности' : 'Показать подробности';
  });
  $('scanBtn').addEventListener('mousedown', e => e.preventDefault());
  $('scanBtn').addEventListener('click', e => {
    e.preventDefault();
    if (scanArmed) { setScanArmed(false); setStatus('Сканер отменён.'); return; }
    if (paused) { setStatus('Снимите паузу, чтобы пользоваться сканером.'); return; }
    if (!started) { setStatus('Сначала откройте любую клетку.'); return; }
    if (scanners <= 0) { setStatus('Заряды сканера закончились.'); A.beep(180, .12, 'square', .05); return; }
    setScanArmed(true);
  });
  $('safeBtn').addEventListener('click', useSafeOpen);
  $('newBtn').addEventListener('click', newGame);
  $('soundBtn').addEventListener('click', A.toggleSound);
  $('sfxVol').addEventListener('input', e => A.setSfxVolume(Number(e.target.value) / 100));
  $('sfxVol').addEventListener('change', e => A.setSfxVolume(Number(e.target.value) / 100));
  $('musicBtn').addEventListener('click', A.toggleMusic);
  $('musicPrev').addEventListener('click', A.playPrevTrack);
  $('musicNext').addEventListener('click', () => A.playNextTrack(true));
  $('musicMode').addEventListener('click', A.cycleMusicMode);
  $('musicVol').addEventListener('input', e => A.setMusicVolume(Number(e.target.value) / 100));
  $('musicVol').addEventListener('change', e => A.setMusicVolume(Number(e.target.value) / 100));
  $('musicSeek').addEventListener('input', e => A.seekMusic(Number(e.target.value) / 1000));
  $('musicSeek').addEventListener('change', e => A.seekMusic(Number(e.target.value) / 1000));
  $('trainToggle').addEventListener('change', e => {
    trainMode = p.trainMode = !!e.target.checked;
    S.savePrefs();
    if (!trainMode) clearTrainingHints(); else renderTrainingHints();
  });
  $('hintToggle').addEventListener('change', e => {
    hintMode = p.hintMode = !!e.target.checked;
    S.savePrefs();
    applyAccessibility();
    if (!hintMode) clearHint(); else explainCell(cursor);
    updateHud();
    setStatus(hintMode ? 'Подсказки включены: Q — подсказать ход, наведение — объяснение.' : 'Подсказки выключены.');
  });
  $('hintBtn').addEventListener('click', giveHint);
  $('pauseBtn').addEventListener('click', togglePause);
  $('applySeed').addEventListener('click', () => startWithSeed($('seedInput').value));
  $('copySeedLink').addEventListener('click', () => copyToClipboard(buildShareUrl(false), 'Ссылка на поле скопирована.'));
  $('copySeedResult').addEventListener('click', () => copyToClipboard(buildShareUrl(true), 'Ссылка с результатом скопирована.'));
  $('shareBtn').addEventListener('click', () => copyToClipboard(buildShareUrl(true), 'Ссылка с сидом и результатом скопирована — отправьте её другу.'));
  $('seedVal').addEventListener('click', () => {
    const s = mode === 'run' ? runBaseSeed : seed;
    copyToClipboard(s, 'Сид скопирован: ' + s);
  });
  $('cellScale').addEventListener('input', e => {
    p.boardScale = Number(e.target.value) / 100;
    $('cellScaleLabel').textContent = e.target.value + '%';
    S.savePrefs(); fitBoardCell();
  });
  $('reduceMotion').addEventListener('change', e => { p.reduceMotion = !!e.target.checked; S.savePrefs(); applyAccessibility(); });
  $('colorBlind').addEventListener('change', e => { p.colorBlind = !!e.target.checked; S.savePrefs(); applyAccessibility(); });
  $('helpBtn').addEventListener('click', () => $('helpOverlay').classList.add('show'));
  $('closeHelp').addEventListener('click', () => $('helpOverlay').classList.remove('show'));
  $('helpOverlay').addEventListener('click', e => { if (e.target === $('helpOverlay')) $('helpOverlay').classList.remove('show'); });
  $('statsBtn').addEventListener('click', openStats);
  $('statsClose').addEventListener('click', () => $('statsOverlay').classList.remove('show'));
  $('shareCardBtn').addEventListener('click', downloadResultCard);
  $('statsOverlay').addEventListener('click', e => { if (e.target === $('statsOverlay')) $('statsOverlay').classList.remove('show'); });
  $('achievementsBtn').addEventListener('click', openAchievements);
  $('achievementsClose').addEventListener('click', () => $('achievementsOverlay').classList.remove('show'));
  $('achievementsOverlay').addEventListener('click', e => { if (e.target === $('achievementsOverlay')) $('achievementsOverlay').classList.remove('show'); });
  $('appearanceBtn').addEventListener('click', openAppearance);
  $('appearanceClose').addEventListener('click', () => $('appearanceOverlay').classList.remove('show'));
  $('appearanceOverlay').addEventListener('click', e => { if (e.target === $('appearanceOverlay')) $('appearanceOverlay').classList.remove('show'); });
  $('challengeClose').addEventListener('click', () => $('challengeOverlay').classList.remove('show'));
  $('challengeOverlay').addEventListener('click', e => { if (e.target === $('challengeOverlay')) $('challengeOverlay').classList.remove('show'); });
  $('reviewBtn').addEventListener('click', openReview);
  $('reviewReplay').addEventListener('click', replayCurrentSeed);
  $('reviewClose').addEventListener('click', () => $('reviewOverlay').classList.remove('show'));
  $('reviewOverlay').addEventListener('click', e => { if (e.target === $('reviewOverlay')) $('reviewOverlay').classList.remove('show'); });
  $('trainerBtn').addEventListener('click', openTrainer);
  $('trainerClose').addEventListener('click', () => $('trainerOverlay').classList.remove('show'));
  $('trainerClear').addEventListener('click', () => { S.clearTrainer(); openTrainer(); });
  $('trainerOverlay').addEventListener('click', e => { if (e.target === $('trainerOverlay')) $('trainerOverlay').classList.remove('show'); });
  $('dailyBtn').addEventListener('click', startDaily);
  $('resumeBtn').addEventListener('click', restoreRun);

  $('modeSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (!b) return;
    if (b.dataset.mode === mode) return;
    if (b.dataset.mode === 'run') startRun(true); else startClassic(diffKey);
  });
  $('difficulty').addEventListener('click', e => {
    const b = e.target.closest('button[data-diff]');
    if (b) startClassic(b.dataset.diff);
  });
  $('buyScan').addEventListener('click', () => buyItem('scan'));
  $('buyShield').addEventListener('click', () => buyItem('shield'));
  $('buySafe').addEventListener('click', () => buyItem('safe'));
  $('buyLife').addEventListener('click', () => buyItem('life'));
  $('nextRoundBtn').addEventListener('click', nextRoundFromShop);
  $('resultClose').addEventListener('click', () => $('resultOverlay').classList.remove('show'));
  $('resultReplay').addEventListener('click', replayCurrentSeed);
  $('resultChallenge').addEventListener('click', copyChallengeLink);
  $('resultRestart').addEventListener('click', () => {
    $('resultOverlay').classList.remove('show');
    if (mode === 'run' && !isDaily) startRun(true);
    else startClassic(diffKey, false, isDaily);
  });
  $('resultOverlay').addEventListener('click', e => { if (e.target === $('resultOverlay')) $('resultOverlay').classList.remove('show'); });

  function toggleSide() {
    p.sideCollapsed = !p.sideCollapsed;
    S.savePrefs();
    applySideState();
  }
  function applySideState() {
    $('sidePanel').classList.toggle('collapsed', p.sideCollapsed);
    $('sideToggle').textContent = p.sideCollapsed ? '▼' : '▲';
    $('sideToggle').title = p.sideCollapsed ? 'Развернуть панель (I)' : 'Свернуть/развернуть панель (I)';
  }
  $('sideToggle').addEventListener('click', toggleSide);

  if (typeof window.ResizeObserver === 'function') {
    const panel = boardEl.parentElement;
    if (panel) {
      let lastPanelWidth = -1;
      const ro = new ResizeObserver(entries => {
        const w = entries[0].contentRect.width;
        if (w === lastPanelWidth) return;
        lastPanelWidth = w;
        fitBoardCell();
      });
      ro.observe(panel);
    }
  } else {
    let resizeT = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeT);
      resizeT = setTimeout(fitBoardCell, 60);
    });
  }
  function flushRunOnLeave() {
    if (mode !== 'run') return;
    if (started && !ended) saveRunSnapshot('playing');
    else if ($('shopOverlay').classList.contains('show')) saveRunSnapshot('shop');
  }
  window.addEventListener('beforeunload', flushRunOnLeave);
  window.addEventListener('pagehide', flushRunOnLeave);

  function spawnTitleSparks(el) {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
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
      s.style.background = color; s.style.color = color;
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

  // ---------- Boot ----------
  S.loadPrefs();
  try {
    const isMobile = window.innerWidth <= 760 || window.matchMedia('(pointer: coarse)').matches;
    if (isMobile && localStorage.getItem('sapper-plus-side-collapsed') === null) p.sideCollapsed = true;
    if (isMobile && localStorage.getItem('sapper-plus-reduce-motion') === null) p.reduceMotion = true;
  } catch (_) {}
  A.init();
  applySideState();
  applyAccessibility();
  trainMode = p.trainMode;
  hintMode = p.hintMode;
  $('trainToggle').checked = trainMode;
  updateDailyBadge();

  let urlSeed = '', urlMode = '', urlDiff = '', urlRes = '', urlDaily = '';
  try {
    const q = new URLSearchParams(location.search);
    urlSeed = q.get('seed') || '';
    urlMode = q.get('mode') || '';
    urlDiff = q.get('diff') || '';
    urlRes = q.get('res') || '';
    urlDaily = q.get('daily') || '';
  } catch (_) {}
  if (urlDiff && DIFFS[urlDiff]) diffKey = urlDiff;
  if (urlDaily === '1') applyDailyIdentity(urlSeed || C.dailySeed());
  else if (urlSeed) setSeed(urlSeed);
  if (urlMode === 'run') startRun(true, !!urlSeed);
  else startClassic(diffKey, !!urlSeed, urlDaily === '1');
  if (urlSeed) $('seedInput').value = urlSeed;
  if (urlRes) {
    const meta = challengeMeta();
    activeChallenge = {
      seed: meta.seed, mode: meta.mode, diff: meta.diff, dateKey: meta.dateKey,
      challenger: {
        won: q.get('cw') === '1',
        score: Number(q.get('cs')) || 0,
        time: Number(q.get('ct')) || 0,
        text: urlRes
      }
    };
    S.saveChallenge({ ...meta, challenger: activeChallenge.challenger });
    setStatus('Соперник: ' + urlRes + ' · ваш сид ' + meta.seed + '. Покажите, что вы лучше!', 'win');
  }
})();
