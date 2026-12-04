/* =====================================================================
   solver.js — LP solver (two-phase simplex) + Branch-and-Bound engine
   No DOM code in this file, so the algorithm can be read (and tested)
   on its own.
   ===================================================================== */

const EPS = 1e-9;      // pivot / comparison tolerance
const INT_TOL = 1e-6;  // how close to an integer counts as "integer"

const SUBS = '₀₁₂₃₄₅₆₇₈₉';
function sub(n) { return String(n).split('').map(d => SUBS[+d]).join(''); }
function vname(j) { return 'x' + sub(j + 1); }

/** Pretty number: integers stay integers, otherwise up to 3 decimals. */
function fmt(v) {
  if (v === Infinity) return '∞';
  if (v === -Infinity) return '−∞';
  const r = Math.round(v);
  const s = Math.abs(v - r) < 1e-7 ? String(r) : String(+v.toFixed(3));
  return s.replace('-', '−');
}

/* ---------------------------------------------------------------------
   solveLP(c, constraints, sense)
   c           : objective coefficients [c1, c2, ...]
   constraints : [{ a: [..], op: '<=' | '>=' | '=', rhs: number }]
   sense       : 'max' | 'min'
   All variables are assumed >= 0.
   Returns { status: 'optimal'|'infeasible'|'unbounded', x, z, iterations }
   --------------------------------------------------------------------- */
function solveLP(c, constraints, sense = 'max') {
  const n = c.length;
  const obj = sense === 'min' ? c.map(v => -v) : c.slice();

  // Make every right-hand side non-negative.
  const rows = constraints.map(k => {
    let a = k.a.slice(), rhs = k.rhs, op = k.op;
    if (rhs < 0) {
      a = a.map(v => -v); rhs = -rhs;
      op = op === '<=' ? '>=' : op === '>=' ? '<=' : '=';
    }
    return { a, rhs, op };
  });

  let nSlack = 0, nArt = 0;
  rows.forEach(r => {
    if (r.op === '<=') nSlack++;
    else if (r.op === '>=') { nSlack++; nArt++; }
    else nArt++;
  });
  const N = n + nSlack + nArt;          // number of columns (rhs is column N)
  const T = [], basis = [];
  const isArt = new Array(N).fill(false);
  let s = n, art = n + nSlack;

  rows.forEach(r => {
    const row = new Array(N + 1).fill(0);
    r.a.forEach((v, j) => { row[j] = v; });
    row[N] = r.rhs;
    if (r.op === '<=') { row[s] = 1; basis.push(s); s++; }
    else if (r.op === '>=') {
      row[s] = -1; s++;
      row[art] = 1; isArt[art] = true; basis.push(art); art++;
    } else {
      row[art] = 1; isArt[art] = true; basis.push(art); art++;
    }
    T.push(row);
  });

  let iterations = 0;

  function pivot(r, col) {
    const pr = T[r], pv = pr[col];
    for (let j = 0; j <= N; j++) pr[j] /= pv;
    for (let i = 0; i < T.length; i++) {
      if (i === r) continue;
      const f = T[i][col];
      if (Math.abs(f) > EPS) for (let j = 0; j <= N; j++) T[i][j] -= f * pr[j];
    }
    basis[r] = col;
    iterations++;
  }

  // Maximize cost·x over the current tableau (Bland's rule prevents cycling).
  function optimize(cost, allowed) {
    for (let guard = 0; guard < 10000; guard++) {
      let enter = -1;
      for (let j = 0; j < N; j++) {
        if (!allowed(j) || basis.includes(j)) continue;
        let rc = cost[j];
        for (let i = 0; i < T.length; i++) rc -= cost[basis[i]] * T[i][j];
        if (rc > 1e-9) { enter = j; break; }
      }
      if (enter < 0) return 'optimal';

      let leave = -1, best = Infinity;
      for (let i = 0; i < T.length; i++) {
        if (T[i][enter] > EPS) {
          const ratio = T[i][N] / T[i][enter];
          if (ratio < best - EPS ||
              (Math.abs(ratio - best) <= EPS && leave >= 0 && basis[i] < basis[leave])) {
            best = ratio; leave = i;
          }
        }
      }
      if (leave < 0) return 'unbounded';
      pivot(leave, enter);
    }
    return 'iteration-limit';
  }

  // ---- Phase 1: drive artificial variables to zero ----
  if (nArt > 0) {
    const c1 = new Array(N).fill(0);
    for (let j = 0; j < N; j++) if (isArt[j]) c1[j] = -1;
    optimize(c1, () => true);
    let artSum = 0;
    for (let i = 0; i < T.length; i++) if (isArt[basis[i]]) artSum += T[i][N];
    if (artSum > 1e-7) return { status: 'infeasible', x: null, z: null, iterations };

    // Pivot remaining (zero-valued) artificials out of the basis.
    for (let i = T.length - 1; i >= 0; i--) {
      if (!isArt[basis[i]]) continue;
      let col = -1;
      for (let j = 0; j < N; j++) if (!isArt[j] && Math.abs(T[i][j]) > EPS) { col = j; break; }
      if (col >= 0) pivot(i, col);
      else { T.splice(i, 1); basis.splice(i, 1); } // redundant row
    }
  }

  // ---- Phase 2: optimize the real objective ----
  const c2 = new Array(N).fill(0);
  obj.forEach((v, j) => { c2[j] = v; });
  const st = optimize(c2, j => !isArt[j]);
  if (st === 'unbounded') return { status: 'unbounded', x: null, z: null, iterations };

  const x = new Array(n).fill(0);
  for (let i = 0; i < T.length; i++) if (basis[i] < n) x[basis[i]] = T[i][N];
  for (let j = 0; j < n; j++) {
    if (Math.abs(x[j] - Math.round(x[j])) < 1e-9) x[j] = Math.round(x[j]);
  }
  const z = c.reduce((acc, cj, j) => acc + cj * x[j], 0);
  return { status: 'optimal', x, z, iterations };
}

/* ---------------------------------------------------------------------
   Branch-and-Bound engine
   Every call to step() takes ONE open node, solves its LP relaxation and
   then either prunes it, records an integer solution, or branches.
   The tree is built dynamically as the algorithm runs.
   --------------------------------------------------------------------- */
class BranchAndBound {
  /**
   * problem: { sense, c, constraints }
   * opts: { strategy: 'dfs'|'bfs'|'best', varRule: 'mostFrac'|'first', childOrder: 'up'|'down' }
   */
  constructor(problem, opts = {}) {
    this.problem = problem;
    this.opts = Object.assign({ strategy: 'dfs', varRule: 'mostFrac', childOrder: 'up' }, opts);
    this.maxNodes = 2000;
    this.reset();
  }

  reset() {
    const n = this.problem.c.length;
    this.nodes = [];
    this.open = [];
    this.seq = 0;
    this.explored = 0;
    this.incumbent = null;
    this.done = false;
    this.events = [];
    this.root = this._makeNode(null, new Array(n).fill(0), new Array(n).fill(Infinity), null,
      this.problem.sense === 'max' ? Infinity : -Infinity);
    this._push(this.root);
  }

  _makeNode(parent, lo, hi, branch, parentBound) {
    const node = {
      id: this.nodes.length + 1,
      parent, children: [],
      depth: parent ? parent.depth + 1 : 0,
      lo, hi, branch, parentBound,
      status: 'open', lp: null, order: null, reason: '',
      branchVar: null, branchValue: null, isOptimal: false,
    };
    this.nodes.push(node);
    if (parent) parent.children.push(node);
    return node;
  }

  _push(node) { node.seq = this.seq++; this.open.push(node); }

  /** Is objective value a strictly better than b? */
  _better(a, b) {
    return this.problem.sense === 'max' ? a > b + INT_TOL : a < b - INT_TOL;
  }

  /** Pick the next open node according to the chosen strategy. */
  _selectNext() {
    let idx = 0;
    const o = this.open;
    for (let i = 1; i < o.length; i++) {
      const a = o[i], b = o[idx];
      if (this.opts.strategy === 'dfs') { if (a.seq > b.seq) idx = i; }
      else if (this.opts.strategy === 'bfs') { if (a.seq < b.seq) idx = i; }
      else { // best-bound: most promising parent bound, ties -> newest
        if (this._better(a.parentBound, b.parentBound) ||
            (Math.abs(a.parentBound - b.parentBound) <= INT_TOL && a.seq > b.seq) ||
            (a.parentBound === b.parentBound && a.seq > b.seq)) idx = i;
      }
    }
    return o.splice(idx, 1)[0];
  }

  /** Original constraints plus this node's variable bounds. */
  subproblemConstraints(node) {
    const n = this.problem.c.length;
    const cons = this.problem.constraints.map(k => ({ a: k.a.slice(), op: k.op, rhs: k.rhs }));
    for (let j = 0; j < n; j++) {
      const unit = new Array(n).fill(0); unit[j] = 1;
      if (node.lo[j] > 0) cons.push({ a: unit.slice(), op: '>=', rhs: node.lo[j], bound: true });
      if (node.hi[j] < Infinity) cons.push({ a: unit.slice(), op: '<=', rhs: node.hi[j], bound: true });
    }
    return cons;
  }

  _chooseVar(x) {
    let best = -1, bestScore = -1;
    for (let j = 0; j < x.length; j++) {
      const f = x[j] - Math.floor(x[j]);
      if (f < INT_TOL || f > 1 - INT_TOL) continue;
      if (this.opts.varRule === 'first') return j;
      const score = Math.min(f, 1 - f);
      if (score > bestScore + 1e-12) { bestScore = score; best = j; }
    }
    return best;
  }

  step() {
    if (this.done) return null;
    if (this.open.length === 0) { this._finish(); return null; }

    const node = this._selectNext();
    node.order = ++this.explored;
    const lp = solveLP(this.problem.c, this.subproblemConstraints(node), this.problem.sense);
    node.lp = lp;
    const inc = this.incumbent;

    if (lp.status === 'infeasible') {
      node.status = 'infeasible';
      node.reason = 'The LP relaxation has no feasible solution, so this branch is pruned (fathomed by infeasibility).';
    } else if (lp.status === 'unbounded') {
      node.status = 'unbounded';
      node.reason = 'The LP relaxation is unbounded. Add constraints so the problem is bounded.';
      this.open = [];
    } else if (inc && !this._better(lp.z, inc.lp.z)) {
      node.status = 'pruned';
      node.reason = `LP bound z = ${fmt(lp.z)} cannot beat the incumbent z* = ${fmt(inc.lp.z)}, so this branch is pruned (fathomed by bound).`;
    } else {
      const j = this._chooseVar(lp.x);
      if (j < 0) {
        node.status = 'integer';
        node.reason = inc
          ? `All variables are integer. z = ${fmt(lp.z)} beats the old incumbent z* = ${fmt(inc.lp.z)}, so this becomes the new incumbent.`
          : `All variables are integer. This is the first integer solution found, so it becomes the incumbent (z* = ${fmt(lp.z)}).`;
        this.incumbent = node;
      } else {
        const v = lp.x[j], f = Math.floor(v);
        node.status = 'branched';
        node.branchVar = j; node.branchValue = v;
        node.reason = `${vname(j)} = ${fmt(v)} is fractional, so we branch on ${vname(j)}: ` +
          `${vname(j)} ≤ ${f}  or  ${vname(j)} ≥ ${f + 1}.`;

        const downHi = node.hi.slice(); downHi[j] = f;
        const upLo = node.lo.slice(); upLo[j] = f + 1;
        const down = this._makeNode(node, node.lo.slice(), downHi, { var: j, op: '≤', val: f }, lp.z);
        const up = this._makeNode(node, upLo, node.hi.slice(), { var: j, op: '≥', val: f + 1 }, lp.z);

        const preferred = this.opts.childOrder === 'up' ? up : down;
        const other = preferred === up ? down : up;
        if (this.opts.strategy === 'dfs') { this._push(other); this._push(preferred); }
        else { this._push(preferred); this._push(other); }
      }
    }

    const ev = { node, explored: this.explored };
    this.events.push(ev);
    if (this.open.length === 0 || this.nodes.length >= this.maxNodes) this._finish();
    return ev;
  }

  _finish() {
    this.done = true;
    if (this.incumbent) this.incumbent.isOptimal = true;
  }

  runToEnd() { while (!this.done) this.step(); }

  stats() {
    const count = s => this.nodes.filter(n => n.status === s).length;
    return {
      explored: this.explored,
      created: this.nodes.length,
      open: this.open.length,
      branched: count('branched'),
      integer: count('integer'),
      pruned: count('pruned'),
      infeasible: count('infeasible'),
      maxDepth: Math.max(...this.nodes.filter(n => n.order).map(n => n.depth), 0),
    };
  }
}

if (typeof module !== 'undefined') module.exports = { solveLP, BranchAndBound, fmt, vname };
