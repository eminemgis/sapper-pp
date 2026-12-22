// SaPper+ — training solver, conflicts and guaranteed hints.
// Pure functions: no DOM, no globals. Scanner results are hard facts; player flags are NOT.
(function () {
  'use strict';
  const Sapper = window.Sapper;
  const C = Sapper.core;

  function isKnownMine(c) { return (c.open && c.mine) || c.scan === 'mine'; }
  function isUnknown(c) { return !c.open && !c.defused && !c.scan; }
  function isScannedSafe(c) { return c.scan === 'safe'; }

  // Returns { probs, exact }. Flags are assumptions and are deliberately ignored.
  function solveProbabilities(input) {
    const { cells, w, h, mines = cells.length, started } = input;
    const probs = Array(cells.length).fill(null);
    if (!cells.length) return { probs, exact: true };

    const unknown = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.open) { probs[i] = c.mine ? 1 : 0; continue; }
      if (c.defused) { probs[i] = 0; continue; }
      if (c.scan === 'safe') { probs[i] = 0; continue; }
      if (c.scan === 'mine') { probs[i] = 1; continue; }
      unknown.push(i);
    }
    if (!unknown.length) return { probs, exact: true };

    if (!started) {
      const p = C.clamp(mines / cells.length, 0, 1);
      unknown.forEach(i => { probs[i] = p; });
      return { probs, exact: true };
    }

    const constraints = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.open || c.mine || c.defused) continue;
      let known = 0;
      const vars = [];
      for (const n of C.neighbors(i, w, h)) {
        const nc = cells[n];
        if (nc.open) { if (nc.mine || nc.defused) known++; continue; }
        if (nc.defused || nc.scan === 'mine') { known++; continue; }
        if (nc.scan === 'safe') continue;
        vars.push(n);
      }
      if (!vars.length) continue;
      constraints.push({ vars, need: C.clamp(c.adj - known, 0, vars.length) });
    }

    const defusedCount = cells.reduce((a, c) => a + (c.defused ? 1 : 0), 0);
    const scannedMines = cells.reduce((a, c) => a + (c.scan === 'mine' && !c.open ? 1 : 0), 0);
    // Scanned mines and defused mines are already removed from the unknown pool.
    const minesLeft = Math.max(0, mines - defusedCount - scannedMines);
    const globalP = unknown.length ? C.clamp(minesLeft / unknown.length, 0, 1) : 0;
    unknown.forEach(i => { probs[i] = globalP; });
    if (!constraints.length) return { probs, exact: true };

    // Split into independent components, then enumerate consistent assignments.
    const varIndex = new Map();
    const vars = [];
    constraints.forEach(con => con.vars.forEach(v => {
      if (!varIndex.has(v)) { varIndex.set(v, vars.length); vars.push(v); }
    }));
    const adj = Array(vars.length).fill(0).map(() => new Set());
    constraints.forEach(con => {
      for (let a = 0; a < con.vars.length; a++) for (let b = a + 1; b < con.vars.length; b++) {
        const ia = varIndex.get(con.vars[a]), ib = varIndex.get(con.vars[b]);
        adj[ia].add(ib); adj[ib].add(ia);
      }
    });
    const compId = Array(vars.length).fill(-1);
    let compCount = 0;
    for (let i = 0; i < vars.length; i++) {
      if (compId[i] !== -1) continue;
      const stack = [i]; compId[i] = compCount;
      while (stack.length) {
        const cur = stack.pop();
        adj[cur].forEach(nb => { if (compId[nb] === -1) { compId[nb] = compCount; stack.push(nb); } });
      }
      compCount++;
    }

    function heuristicFallback(compVars) {
      compVars.forEach(v => {
        let best = globalP, found = false;
        constraints.forEach(con => {
          if (!con.vars.includes(v)) return;
          // Flags are assumptions: never remove them from the unknown pool.
          const pool = con.vars.filter(x => isUnknown(cells[x]));
          if (!pool.length) return;
          const p = C.clamp(con.need / pool.length, 0, 1);
          best = found ? Math.max(best, p) : p;
          found = true;
        });
        probs[v] = best;
      });
    }

    const comps = [];
    for (let ci = 0; ci < compCount; ci++) {
      const localIndex = new Map();
      const compVars = vars.filter((v, i) => compId[i] === ci);
      compVars.forEach((v, i) => localIndex.set(v, i));
      const seen = new Set();
      const uniq = [];
      constraints.forEach(con => {
        const lv = con.vars.filter(v => localIndex.has(v));
        if (!lv.length) return;
        const localVars = lv.map(v => localIndex.get(v));
        const key = con.need + '|' + localVars.slice().sort((a, b) => a - b).join(',');
        if (seen.has(key)) return;
        seen.add(key);
        uniq.push({ vars: localVars, need: con.need });
      });

      const n = compVars.length;
      const maxK = Math.min(n, minesLeft);
      const assignment = Array(n).fill(-1);
      // dist[k]: number of solutions with k mines; perVar[i][k]: those with var i mined.
      const dist = new Array(maxK + 1).fill(0);
      const perVar = compVars.map(() => new Array(maxK + 1).fill(0));
      const degree = new Array(n).fill(0);
      uniq.forEach(con => con.vars.forEach(vi => degree[vi]++));
      const order = compVars.map((_, i) => i).sort((a, b) => degree[b] - degree[a]);
      // Maintain per-constraint placed/unknown counts incrementally so each DFS
      // step only touches constraints containing the assigned variable.
      const conOf = compVars.map(() => []);
      const placed = new Int32Array(uniq.length);
      const unknownCount = new Int32Array(uniq.length);
      uniq.forEach((con, ci) => {
        unknownCount[ci] = con.vars.length;
        con.vars.forEach(vi => conOf[vi].push(ci));
      });
      const violated = ci => placed[ci] > uniq[ci].need || placed[ci] + unknownCount[ci] < uniq[ci].need;
      let badCount = 0;
      uniq.forEach((_, ci) => { if (violated(ci)) badCount++; });
      function setVar(vi, val) {
        const prev = assignment[vi];
        if (prev === val) return;
        for (const ci of conOf[vi]) {
          if (violated(ci)) badCount--;
          if (prev === -1) unknownCount[ci]--; else if (prev === 1) placed[ci]--;
          if (val === -1) unknownCount[ci]++; else if (val === 1) placed[ci]++;
          if (violated(ci)) badCount++;
        }
        assignment[vi] = val;
      }
      let solutions = 0, nodes = 0, aborted = false;
      const MAX_SOLUTIONS = 5000, MAX_NODES = 150000;

      function dfs(pos, mines) {
        if (aborted || solutions >= MAX_SOLUTIONS || ++nodes > MAX_NODES) { aborted = true; return; }
        if (badCount > 0 || mines > maxK) return;
        let p = pos;
        while (p < order.length && assignment[order[p]] !== -1) p++;
        if (p >= order.length) {
          // Every variable is assigned, so badCount === 0 means placed === need for all constraints.
          solutions++;
          dist[mines]++;
          for (let i = 0; i < n; i++) if (assignment[i] === 1) perVar[i][mines]++;
          return;
        }
        const v = order[p];
        setVar(v, 0);
        dfs(p + 1, mines);
        setVar(v, 1);
        dfs(p + 1, mines + 1);
        setVar(v, -1);
      }
      dfs(0, 0);
      comps.push({ compVars, aborted: aborted || solutions === 0, dist, perVar });
    }

    if (!comps.some(c => c.aborted)) {
      // Global mine count constrains every component: weight each component's
      // solutions by the ways to distribute the remaining mines over free cells.
      const freeN = unknown.length - vars.length;
      function choose(n, k) {
        if (k < 0 || k > n) return 0;
        k = Math.min(k, n - k);
        let res = 1;
        for (let i = 1; i <= k; i++) res = res * (n - k + i) / i;
        return res;
      }
      function convolve(a, b) {
        // Any component mine total above minesLeft is impossible globally.
        const outLen = Math.min(a.length + b.length - 1, minesLeft + 1);
        const out = new Array(outLen).fill(0);
        for (let i = 0; i < a.length && i < outLen; i++) {
          if (!a[i]) continue;
          for (let j = 0; j < b.length && i + j < outLen; j++) out[i + j] += a[i] * b[j];
        }
        return out;
      }
      const maxCompMines = comps.reduce((s, c) => s + (c.dist.length - 1), 0);
      const weight = new Array(maxCompMines + 1);
      for (let k = 0; k <= maxCompMines; k++) weight[k] = choose(freeN, minesLeft - k);

      const prefix = [[1]];
      comps.forEach(c => prefix.push(convolve(prefix[prefix.length - 1], c.dist)));
      const suffix = new Array(comps.length + 1);
      suffix[comps.length] = [1];
      for (let ci = comps.length - 1; ci >= 0; ci--) suffix[ci] = convolve(comps[ci].dist, suffix[ci + 1]);

      let total = 0;
      for (let k = 0; k < prefix[comps.length].length; k++) total += prefix[comps.length][k] * (weight[k] || 0);
      if (total > 0) {
        comps.forEach((c, ci) => {
          const otherDist = convolve(prefix[ci], suffix[ci + 1]);
          const otherW = new Array(c.dist.length).fill(0);
          for (let s = 0; s < otherDist.length; s++) {
            if (!otherDist[s]) continue;
            for (let kc = 0; kc < c.dist.length; kc++) {
              const idx = kc + s;
              if (idx <= maxCompMines && weight[idx]) otherW[kc] += otherDist[s] * weight[idx];
            }
          }
          c.compVars.forEach((v, i) => {
            let num = 0;
            for (let kc = 0; kc < c.dist.length; kc++) num += c.perVar[i][kc] * otherW[kc];
            probs[v] = C.clamp(num / total, 0, 1);
          });
        });
        let freeNum = 0;
        for (let k = 0; k < prefix[comps.length].length; k++) {
          if (freeN > 0 && k <= maxCompMines) freeNum += prefix[comps.length][k] * choose(freeN - 1, minesLeft - k - 1);
        }
        const freeP = freeN > 0 ? C.clamp(freeNum / total, 0, 1) : globalP;
        unknown.forEach(i => { if (!varIndex.has(i)) probs[i] = freeP; });
        return { probs, exact: true };
      }
    }
    comps.forEach(c => heuristicFallback(c.compVars));

    unknown.forEach(i => {
      if (probs[i] == null || !isFinite(probs[i])) probs[i] = globalP;
      probs[i] = C.clamp(probs[i], 0, 1);
    });
    return { probs, exact: false };
  }

  function calcProbabilities(input) {
    return solveProbabilities(input).probs;
  }

  // Cheap one-number deduction, used as a fast path and as a fallback on huge boards.
  function singleNumberHint(input, kind) {
    const { cells, w, h } = input;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.open || c.mine || c.defused) continue;
      let known = 0;
      const vars = [];
      for (const n of C.neighbors(i, w, h)) {
        const nc = cells[n];
        if (isKnownMine(nc)) { known++; continue; }
        if (isUnknown(nc)) vars.push(n);
      }
      if (!vars.length) continue;
      // Flags are not trusted as facts, but a hint must point at an actionable cell.
      const targets = vars.filter(n => !cells[n].flag);
      if (!targets.length) continue;
      const need = c.adj - known;
      if (kind === 'safe' && need <= 0) {
        return { index: targets[0], kind: 'safe', sourceIdx: i, reason: `цифра ${c.adj}: все мины уже известны` };
      }
      if (kind === 'mine' && need >= vars.length) {
        return { index: targets[0], kind: 'mine', sourceIdx: i, reason: `цифра ${c.adj}: закрыто ровно столько клеток, сколько мин осталось` };
      }
    }
    return null;
  }

  // Guaranteed moves from all constraints and the global mine count.
  // Flags are not trusted as facts, and hints never point at an already flagged cell.
  function findGuaranteed(input) {
    const { cells, started, ended } = input;
    if (!started || ended || !cells) return null;
    const actionable = [];
    for (let i = 0; i < cells.length; i++) if (isUnknown(cells[i]) && !cells[i].flag) actionable.push(i);
    if (!actionable.length) return null;

    // Fast path: an obvious safe move needs no full enumeration.
    const quickSafe = singleNumberHint(input, 'safe');
    if (quickSafe) return quickSafe;

    const { probs, exact } = solveProbabilities(input);
    if (exact) {
      // Prefer a guaranteed safe cell over a guaranteed mine.
      for (const kind of ['safe', 'mine']) {
        const target = kind === 'safe' ? 0 : 1;
        for (const i of actionable) {
          if (probs[i] !== target) continue;
          const why = explain({ cells, w: input.w, h: input.h, i });
          if (why && why.kind === kind) {
            const reason = why.text.includes(' — ') ? why.text.split(' — ').slice(1).join(' — ') : why.text;
            return { index: i, kind, sourceIdx: why.sourceIdx, reason };
          }
          return { index: i, kind, sourceIdx: null, reason: 'следует из всех открытых цифр и общего числа мин' };
        }
      }
    }

    // Fallback for very large boards where exact enumeration was aborted.
    return singleNumberHint(input, 'mine');
  }

  // Hover explanation for a closed cell.
  function explain(input) {
    const { cells, w, h, i } = input;
    if (i < 0 || !cells || !cells[i]) return null;
    const c = cells[i];
    if (c.open || c.flag || c.defused || c.scan) return null;
    for (let j = 0; j < cells.length; j++) {
      const src = cells[j];
      if (!src.open || src.mine || src.defused) continue;
      const ns = C.neighbors(j, w, h);
      if (!ns.includes(i)) continue;
      let known = 0;
      const vars = [];
      ns.forEach(n => {
        const nc = cells[n];
        if (isKnownMine(nc)) known++;
        else if (isUnknown(nc)) vars.push(n);
      });
      const need = src.adj - known;
      if (!vars.includes(i)) continue;
      if (need <= 0) return { kind: 'safe', sourceIdx: j, text: `✓ Безопасно — цифра ${src.adj}: все мины уже известны` };
      if (need >= vars.length) return { kind: 'mine', sourceIdx: j, text: `⚠ Мина — цифра ${src.adj}: закрыто ровно столько, сколько мин осталось` };
    }
    return null;
  }

  // Player flags/scanner vs opened numbers: return indices to highlight.
  function findConflicts(input) {
    const { cells, w, h, started, ended } = input;
    const out = new Set();
    if (!started || ended || !cells) return out;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.open || c.mine || c.defused) continue;
      let claimed = 0, unknown = 0;
      for (const n of C.neighbors(i, w, h)) {
        const nc = cells[n];
        if (isKnownMine(nc) || nc.flag) claimed++;
        else if (isUnknown(nc)) unknown++;
      }
      if (claimed > c.adj || claimed + unknown < c.adj) {
        out.add(i);
        C.neighbors(i, w, h).forEach(n => { if (cells[n].flag) out.add(n); });
      }
    }
    return out;
  }

  // Replays a compact move log up to the fatal move and reports what was
  // knowable at that moment. Pure: no DOM, no RNG, no hidden state.
  function reviewMistake(input) {
    const { board, w, h, mines, history, fatalIdx } = input;
    if (!board || !Array.isArray(history) || !history.length) return null;
    let fatalPos = -1;
    for (let k = history.length - 1; k >= 0; k--) {
      if (history[k].fatal != null) { fatalPos = k; break; }
    }
    if (fatalPos < 0) return null;
    const state = Array.from({ length: w * h }, (_, i) => ({
      mine: board.mines.has(i), adj: board.adj[i], open: false,
      flag: false, defused: false, scan: ''
    }));
    for (let k = 0; k < fatalPos; k++) {
      const e = history[k];
      if (e.k === 'flag') { if (state[e.i]) state[e.i].flag = !!e.on; continue; }
      if (e.k === 'scan') { if (state[e.i]) state[e.i].scan = e.res; continue; }
      const defused = e.defused || [];
      const opened = e.opened || [];
      defused.forEach(i => {
        if (state[i]) { state[i].defused = true; state[i].open = true; state[i].flag = false; state[i].scan = ''; }
      });
      opened.forEach(i => {
        if (state[i]) { state[i].open = true; state[i].flag = false; }
      });
    }
    const target = history[fatalPos].fatal;
    const analyze = { cells: state, w, h, mines, started: true, ended: false };
    const { probs, exact } = solveProbabilities(analyze);
    return {
      fatalIdx: target,
      move: fatalPos + 1,
      prob: state[target] ? probs[target] : null,
      exact,
      hint: findGuaranteed(analyze),
      conflicts: [...findConflicts(analyze)],
      state
    };
  }

  Sapper.solver = { calcProbabilities, solveProbabilities, findGuaranteed, explain, findConflicts, reviewMistake };
})();
