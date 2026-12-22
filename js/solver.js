// SaPper+ — training solver, conflicts and guaranteed hints.
// Pure functions: no DOM, no globals. Scanner results are hard facts; player flags are NOT.
(function () {
  'use strict';
  const Sapper = window.Sapper;
  const C = Sapper.core;

  function isKnownMine(c) { return (c.open && c.mine) || c.scan === 'mine'; }
  function isUnknown(c) { return !c.open && !c.defused && !c.scan; }
  function isScannedSafe(c) { return c.scan === 'safe'; }

  // Returns probability array. Flags are assumptions and are deliberately ignored.
  function calcProbabilities(input) {
    const { cells, w, h, mines, started } = input;
    const probs = Array(cells.length).fill(null);
    if (!cells.length) return probs;

    const unknown = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.open) { probs[i] = c.mine ? 1 : 0; continue; }
      if (c.defused) { probs[i] = 0; continue; }
      if (c.scan === 'safe') { probs[i] = 0; continue; }
      if (c.scan === 'mine') { probs[i] = 1; continue; }
      unknown.push(i);
    }
    if (!unknown.length) return probs;

    if (!started) {
      const p = C.clamp(mines / cells.length, 0, 1);
      unknown.forEach(i => { probs[i] = p; });
      return probs;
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
    const minesLeft = Math.max(0, mines - defusedCount);
    const globalP = unknown.length ? C.clamp(minesLeft / unknown.length, 0, 1) : 0;
    unknown.forEach(i => { probs[i] = globalP; });
    if (!constraints.length) return probs;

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
      const order = compVars.map((_, i) => i).sort((a, b) =>
        uniq.filter(c => c.vars.includes(a)).length - uniq.filter(c => c.vars.includes(b)).length
      );
      let solutions = 0, nodes = 0, aborted = false;
      const MAX_SOLUTIONS = 5000, MAX_NODES = 150000;

      function partialOk() {
        for (const con of uniq) {
          let placed = 0, unknownCount = 0;
          for (const vi of con.vars) {
            if (assignment[vi] === 1) placed++;
            else if (assignment[vi] === -1) unknownCount++;
          }
          if (placed > con.need || placed + unknownCount < con.need) return false;
        }
        return true;
      }
      function dfs(pos, mines) {
        if (aborted || solutions >= MAX_SOLUTIONS || ++nodes > MAX_NODES) { aborted = true; return; }
        let p = pos;
        while (p < order.length && assignment[order[p]] !== -1) p++;
        if (p >= order.length) {
          for (const con of uniq) {
            let placed = 0;
            for (const vi of con.vars) if (assignment[vi] === 1) placed++;
            if (placed !== con.need) return;
          }
          solutions++;
          if (mines <= maxK) {
            dist[mines]++;
            for (let i = 0; i < n; i++) if (assignment[i] === 1) perVar[i][mines]++;
          }
          return;
        }
        const v = order[p];
        assignment[v] = 0;
        if (partialOk()) dfs(p + 1, mines);
        assignment[v] = 1;
        if (partialOk()) dfs(p + 1, mines + 1);
        assignment[v] = -1;
        if (aborted) return;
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
        return probs;
      }
    }
    comps.forEach(c => heuristicFallback(c.compVars));

    unknown.forEach(i => {
      if (probs[i] == null || !isFinite(probs[i])) probs[i] = globalP;
      probs[i] = C.clamp(probs[i], 0, 1);
    });
    return probs;
  }

  // One-number guaranteed moves. Flags are still not trusted as facts.
  function findGuaranteed(input) {
    const { cells, w, h, started, ended } = input;
    if (!started || ended || !cells) return null;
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
      // Flags are not trusted as facts, but a hint must point at a cell the player
      // can actually act on (not one they have already flagged).
      const actionable = vars.filter(n => !cells[n].flag);
      if (!actionable.length) continue;
      const need = c.adj - known;
      if (need <= 0) {
        return { index: actionable[0], kind: 'safe', sourceIdx: i, reason: `цифра ${c.adj}: все мины уже известны` };
      }
      if (need >= vars.length) {
        return { index: actionable[0], kind: 'mine', sourceIdx: i, reason: `цифра ${c.adj}: закрыто ровно столько клеток, сколько мин осталось` };
      }
    }
    return null;
  }

  // Hover explanation for a closed cell.
  function explain(input) {
    const { cells, w, h, i } = input;
    if (i < 0 || !cells || !cells[i]) return null;
    const c = cells[i];
    if (c.open || c.flag || c.defused || c.scan) return null;
    for (let j = 0; j < cells.length; j++) {
      const src = cells[j];
      if (!src.open || !src.adj) continue;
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

  Sapper.solver = { calcProbabilities, findGuaranteed, explain, findConflicts };
})();
