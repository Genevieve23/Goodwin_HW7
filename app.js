/* =====================================================================
   app.js — user interface for the Branch-and-Bound Explorer
   (algorithm lives in solver.js)
   ===================================================================== */

const DEFAULT_PROBLEM = {
  sense: 'max',
  c: [8, 11],
  constraints: [
    { a: [5, 7], op: '<=', rhs: 40 },
    { a: [4, 2], op: '<=', rhs: 24 },
  ],
};

const $ = sel => document.querySelector(sel);
const clone = o => JSON.parse(JSON.stringify(o));
const OP = { '<=': '≤', '>=': '≥', '=': '=' };
const STATUS_LABEL = {
  open: 'Open', branched: 'Branched', integer: 'Integer solution',
  pruned: 'Pruned by bound', infeasible: 'Infeasible', unbounded: 'Unbounded', optimal: 'Optimal',
};

let problem = clone(DEFAULT_PROBLEM);
let bb = null;
let rootLP = null;
let selectedId = 1;
let freshIds = new Set();
let timer = null;

/* ---------- helpers ---------- */
function xh(j) { return `x<sub>${j + 1}</sub>`; }

/** Linear expression as HTML (or plain text with unicode subscripts). */
function expr(a, html = true) {
  let s = '';
  a.forEach((v, j) => {
    if (Math.abs(v) < 1e-12) return;
    const name = html ? xh(j) : vname(j);
    const coef = Math.abs(v) === 1 ? '' : fmt(Math.abs(v));
    if (s === '') s += (v < 0 ? '−' : '') + coef + name;
    else s += (v < 0 ? ' − ' : ' + ') + coef + name;
  });
  return s || '0';
}
function point(x) { return '(' + x.map(fmt).join(', ') + ')'; }
function statusOf(n) { return n.isOptimal ? 'optimal' : n.status; }
function nodeById(id) { return bb.nodes.find(n => n.id === id); }

function boundList(node, html = true) {
  const out = [];
  for (let j = 0; j < node.lo.length; j++) {
    const name = html ? xh(j) : vname(j);
    if (node.lo[j] > 0 && node.hi[j] < Infinity) out.push(`${fmt(node.lo[j])} ≤ ${name} ≤ ${fmt(node.hi[j])}`);
    else if (node.lo[j] > 0) out.push(`${name} ≥ ${fmt(node.lo[j])}`);
    else if (node.hi[j] < Infinity) out.push(`${name} ≤ ${fmt(node.hi[j])}`);
  }
  return out;
}

/* =====================================================================
   Setup / reset
   ===================================================================== */
function newRun() {
  stopPlay();
  bb = new BranchAndBound(problem, {
    strategy: $('#strategy').value,
    varRule: $('#varRule').value,
    childOrder: $('#childOrder').value,
  });
  rootLP = solveLP(problem.c, problem.constraints, problem.sense);
  selectedId = 1;
  freshIds = new Set([1]);
  renderAll();
}

/* =====================================================================
   1. Problem formulation
   ===================================================================== */
function renderFormulation() {
  const n = problem.c.length;
  const vars = Array.from({ length: n }, (_, j) => xh(j)).join(', ');
  $('#formulationView').innerHTML = `
    <div class="math">
      <div class="lbl">${problem.sense === 'max' ? 'Maximize' : 'Minimize'}</div>
      <div class="row">z = ${expr(problem.c)}</div>
      <div class="lbl">Subject to</div>
      ${problem.constraints.map((k, i) =>
        `<div class="row">${expr(k.a)} ${OP[k.op]} ${fmt(k.rhs)}<span class="tag">(${i + 1})</span></div>`).join('')}
      <div class="row">${vars} ≥ 0</div>
      <div class="row">${vars} ∈ ℤ <span class="tag">(integer)</span></div>
    </div>`;
}

function renderEditor() {
  const p = problem;
  const coefInputs = (arr, cls) => arr.map((v, j) =>
    `<input type="number" step="any" class="${cls}" data-j="${j}" value="${v}"> <span class="x">${xh(j)}</span>${j < arr.length - 1 ? ' +' : ''}`).join(' ');
  $('#formulationEditor').innerHTML = `
    <div class="editor">
      <div class="erow">
        <select id="edSense">
          <option value="max" ${p.sense === 'max' ? 'selected' : ''}>Maximize</option>
          <option value="min" ${p.sense === 'min' ? 'selected' : ''}>Minimize</option>
        </select>
        <span class="x">z =</span> ${coefInputs(p.c, 'edObj')}
      </div>
      <div class="lbl muted" style="margin-top:10px;font-size:12px">Constraints</div>
      <div id="edCons">
        ${p.constraints.map((k, i) => `
          <div class="erow" data-i="${i}">
            ${coefInputs(k.a, 'edA')}
            <select class="edOp">
              ${['<=', '>=', '='].map(o => `<option value="${o}" ${k.op === o ? 'selected' : ''}>${OP[o]}</option>`).join('')}
            </select>
            <input type="number" step="any" class="edRhs" value="${k.rhs}">
            <button class="icon-btn edDel" title="Remove constraint">✕</button>
          </div>`).join('')}
      </div>
      <div class="erow">
        <button class="btn small" id="edAdd">+ Add constraint</button>
        <button class="btn small" id="edDefault">Load assignment problem</button>
      </div>
      <div class="erow">
        <button class="btn primary small" id="edApply">Apply &amp; reset</button>
        <button class="btn ghost small" id="edCancel">Cancel</button>
      </div>
      <div class="err" id="edErr"></div>
    </div>`;

  $('#edAdd').onclick = () => { readEditor(false); problem.constraints.push({ a: [1, 1], op: '<=', rhs: 10 }); renderEditor(); };
  $('#edDefault').onclick = () => { problem = clone(DEFAULT_PROBLEM); renderEditor(); };
  $('#edCancel').onclick = () => { problem = window.__savedProblem || problem; toggleEditor(false); };
  $('#edApply').onclick = () => {
    if (!readEditor(true)) return;
    toggleEditor(false);
    newRun();
  };
  document.querySelectorAll('.edDel').forEach(btn => btn.onclick = e => {
    readEditor(false);
    const i = +e.target.closest('.erow').dataset.i;
    problem.constraints.splice(i, 1);
    renderEditor();
  });
}

/** Read editor inputs into `problem`. Returns false if invalid (when validate=true). */
function readEditor(validate) {
  const num = el => parseFloat(el.value);
  const next = {
    sense: $('#edSense').value,
    c: [...document.querySelectorAll('.edObj')].map(num),
    constraints: [...document.querySelectorAll('#edCons .erow')].map(row => ({
      a: [...row.querySelectorAll('.edA')].map(num),
      op: row.querySelector('.edOp').value,
      rhs: num(row.querySelector('.edRhs')),
    })),
  };
  const bad = [...next.c, ...next.constraints.flatMap(k => [...k.a, k.rhs])].some(v => !Number.isFinite(v));
  if (validate) {
    if (bad) { $('#edErr').textContent = 'Every coefficient must be a number.'; return false; }
    if (next.constraints.length === 0) { $('#edErr').textContent = 'Add at least one constraint.'; return false; }
    const test = solveLP(next.c, next.constraints, next.sense);
    if (test.status === 'unbounded') { $('#edErr').textContent = 'This LP is unbounded. Add a constraint that limits the objective.'; return false; }
  }
  if (!bad || !validate) problem = next;
  return true;
}

function toggleEditor(show) {
  $('#formulationEditor').hidden = !show;
  $('#formulationView').hidden = show;
  $('#editToggle').textContent = show ? 'Close' : 'Edit';
  if (show) { window.__savedProblem = clone(problem); renderEditor(); }
  else renderFormulation();
}

/* =====================================================================
   2. LP relaxation
   ===================================================================== */
function renderLP() {
  const el = $('#lpView');
  if (rootLP.status !== 'optimal') {
    el.innerHTML = `<div class="note warn">The LP relaxation is <b>${rootLP.status}</b>.</div>`;
    return;
  }
  const x = rootLP.x;
  const rows = problem.constraints.map((k, i) => {
    const lhs = k.a.reduce((s, a, j) => s + a * x[j], 0);
    const slack = k.op === '<=' ? k.rhs - lhs : k.op === '>=' ? lhs - k.rhs : 0;
    const binding = Math.abs(slack) < 1e-7;
    return `<tr><td>(${i + 1})</td><td class="r">${fmt(lhs)}</td><td class="r">${OP[k.op]} ${fmt(k.rhs)}</td>
      <td class="r">${fmt(slack)}</td><td>${binding ? '<b>binding</b>' : ''}</td></tr>`;
  }).join('');
  const frac = x.map((v, j) => Math.abs(v - Math.round(v)) > 1e-6 ? xh(j) : null).filter(Boolean);

  el.innerHTML = `
    <p class="muted" style="margin:0 0 8px">Drop the integer requirement and solve the LP (two-phase simplex, ${rootLP.iterations} pivots):</p>
    <table class="kv">
      ${x.map((v, j) => `<tr><th>${xh(j)}</th><td class="r">${fmt(v)}</td><td class="muted r">${v.toFixed(6)}</td></tr>`).join('')}
      <tr><th>z<sub>LP</sub></th><td class="r"><b>${fmt(rootLP.z)}</b></td><td class="muted r">${rootLP.z.toFixed(6)}</td></tr>
    </table>
    <table class="kv" style="margin-top:10px">
      <tr><th>Constraint</th><th class="r">LHS</th><th class="r">RHS</th><th class="r">Slack</th><th></th></tr>
      ${rows}
    </table>
    ${frac.length
      ? `<div class="note warn">${frac.join(', ')} ${frac.length > 1 ? 'are' : 'is'} fractional, so this is not a valid integer solution.
         z<sub>LP</sub> = ${fmt(rootLP.z)} is an <b>upper bound</b> on the best integer objective. Branch-and-Bound starts here.</div>`
      : `<div class="note ok">The LP solution is already integer, so it is optimal for the IP.</div>`}`;
}

/* =====================================================================
   3. Controls + counters
   ===================================================================== */
function renderCounters() {
  const s = bb.stats();
  const inc = bb.incumbent;
  const cells = [
    ['Nodes explored', s.explored],
    ['Nodes created', s.created],
    ['Open nodes', s.open],
    ['Incumbent z*', inc ? fmt(inc.lp.z) : '—'],
  ];
  $('#counters').innerHTML = cells.map(([k, v]) => `<div class="counter"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
  $('#stepBtn').disabled = bb.done;
  $('#runBtn').disabled = bb.done;
  $('#playBtn').disabled = bb.done;
  $('#playBtn').textContent = timer ? 'Pause' : 'Auto-play';

  const pill = $('#statusPill');
  if (bb.done) { pill.textContent = 'Solved ✓'; pill.classList.add('done'); }
  else if (s.explored === 0) { pill.textContent = 'Ready: press Step'; pill.classList.remove('done'); }
  else { pill.textContent = `Running: ${s.explored} node${s.explored > 1 ? 's' : ''} explored`; pill.classList.remove('done'); }
}

function doStep() {
  if (bb.done) return;
  const before = bb.nodes.length;
  const ev = bb.step();
  freshIds = new Set(bb.nodes.slice(before).map(n => n.id));
  if (ev) { selectedId = ev.node.id; freshIds.add(ev.node.id); }
  if (bb.done) stopPlay();
  renderAll(true);
}

function runAll() {
  stopPlay();
  bb.runToEnd();
  freshIds = new Set();
  selectedId = bb.incumbent ? bb.incumbent.id : 1;
  renderAll(true);
}

function togglePlay() {
  if (timer) { stopPlay(); renderCounters(); return; }
  timer = setInterval(doStep, 2200 - +$('#speed').value);
  doStep();
}
function stopPlay() { if (timer) clearInterval(timer); timer = null; }

/* =====================================================================
   4. Search tree (SVG, laid out dynamically from bb.nodes)
   ===================================================================== */
const NW = 140, NH = 82, GX = 26, GY = 62, PAD = 24;

function layoutTree(root) {
  let leaf = 0;
  (function rec(n) {
    if (n.children.length === 0) n.lx = leaf++;
    else {
      n.children.forEach(rec);
      n.lx = (n.children[0].lx + n.children[n.children.length - 1].lx) / 2;
    }
  })(root);
  return leaf;
}

function renderTree(scroll) {
  const svg = $('#treeSvg');
  const leaves = layoutTree(bb.root);
  const maxDepth = Math.max(...bb.nodes.map(n => n.depth));
  const W = PAD * 2 + leaves * NW + (leaves - 1) * GX;
  const H = PAD * 2 + (maxDepth + 1) * NH + maxDepth * GY;
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

  const px = n => PAD + n.lx * (NW + GX);
  const py = n => PAD + n.depth * (NH + GY);

  let edges = '', labels = '', boxes = '';
  const STROKE = { open: 'var(--open)', branched: 'var(--branched)', integer: 'var(--integer)', pruned: 'var(--pruned)', infeasible: 'var(--infeasible)', optimal: 'var(--optimal)', unbounded: '#a78bfa' };
  const FILL = { open: '#2a2f35', branched: '#1c2a3d', integer: '#16301f', pruned: '#33291a', infeasible: '#3a1f22', optimal: '#3a3416', unbounded: '#2a2340' };

  bb.nodes.forEach(n => {
    if (!n.parent) return;
    const x1 = px(n.parent) + NW / 2, y1 = py(n.parent) + NH;
    const x2 = px(n) + NW / 2, y2 = py(n);
    const my = (y1 + y2) / 2;
    edges += `<path d="M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}" fill="none" stroke="#5c6670" stroke-width="1.6"/>`;
    const lx = (x1 + x2) / 2, ly = my + 4;
    labels += `<text class="edge-label" x="${lx}" y="${ly}" text-anchor="middle">${vname(n.branch.var)} ${n.branch.op} ${n.branch.val}</text>`;
  });

  bb.nodes.forEach(n => {
    const st = statusOf(n);
    const x = px(n), y = py(n);
    const sel = n.id === selectedId;
    let l2 = '', l3 = '', l4 = '';
    if (n.status === 'open') {
      l2 = 'waiting';
      l3 = `bound ≤ ${fmt(n.parentBound)}`;
      l4 = 'OPEN';
    } else if (n.status === 'infeasible') {
      l2 = 'LP infeasible'; l3 = ''; l4 = '✕ INFEASIBLE';
    } else if (n.lp && n.lp.status === 'optimal') {
      l2 = `z = ${fmt(n.lp.z)}`;
      l3 = `x = ${point(n.lp.x)}`;
      l4 = { branched: `BRANCH on ${vname(n.branchVar)}`, integer: n === bb.incumbent ? 'INTEGER ★ incumbent' : 'INTEGER', pruned: 'PRUNED (bound)' }[n.status] || '';
      if (n.isOptimal) l4 = '★ OPTIMAL';
    } else { l2 = n.status; }

    boxes += `<g class="tnode ${freshIds.has(n.id) ? 'fresh' : ''}" data-id="${n.id}">
      ${sel ? `<rect x="${x - 5}" y="${y - 5}" width="${NW + 10}" height="${NH + 10}" rx="13" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-dasharray="5 3"/>` : ''}
      <rect class="box" x="${x}" y="${y}" width="${NW}" height="${NH}" rx="9" fill="${FILL[st]}" stroke="${STROKE[st]}"
        stroke-width="${st === 'optimal' ? 3.5 : 2}" ${st === 'open' ? 'stroke-dasharray="6 4"' : ''}/>
      <text x="${x + 10}" y="${y + 19}" font-size="13" font-weight="700" fill="#e6e9ec">Node ${n.id}</text>
      ${n.order ? `<text x="${x + NW - 10}" y="${y + 19}" font-size="11" text-anchor="end" fill="#8a939c">#${n.order}</text>` : ''}
      <text x="${x + 10}" y="${y + 38}" font-size="13" fill="#e6e9ec" font-weight="600">${l2}</text>
      <text x="${x + 10}" y="${y + 55}" font-size="12" fill="#a3acb5">${l3}</text>
      <text x="${x + 10}" y="${y + 72}" font-size="10.5" font-weight="700" fill="${STROKE[st]}" letter-spacing=".4">${l4}</text>
    </g>`;
  });

  svg.innerHTML = edges + labels + boxes;

  if (scroll) {
    const n = nodeById(selectedId);
    if (n) {
      const wrap = $('#treeWrap');
      const cx = px(n) + NW / 2 - wrap.clientWidth / 2;
      const cy = py(n) + NH / 2 - wrap.clientHeight / 2;
      wrap.scrollTo({ left: Math.max(0, cx), top: Math.max(0, cy), behavior: 'smooth' });
    }
  }
}

/* =====================================================================
   Node inspector
   ===================================================================== */
function renderInspector() {
  const n = nodeById(selectedId);
  const el = $('#inspector');
  if (!n) { el.innerHTML = '<p class="muted">Select a node.</p>'; return; }
  const st = statusOf(n);

  // path from root
  const path = [];
  for (let p = n; p.parent; p = p.parent) path.unshift(`${vname(p.branch.var)} ${p.branch.op} ${p.branch.val}`);

  const cons = bb.subproblemConstraints(n);
  const consHtml = cons.map(k =>
    `<div class="row ${k.bound ? 'bound' : ''}">${expr(k.a)} ${OP[k.op]} ${fmt(k.rhs)}${k.bound ? '<span class="tag">branching bound</span>' : ''}</div>`).join('');

  let lpHtml = '';
  if (n.status === 'open') {
    lpHtml = `<div class="note">This node has been created but not solved yet. Its LP can be no better than its parent's: z ≤ ${fmt(n.parentBound)}.</div>`;
  } else if (n.lp.status === 'optimal') {
    lpHtml = `<table class="kv">
      ${n.lp.x.map((v, j) => `<tr><th>${xh(j)}</th><td class="r">${fmt(v)}</td><td>${Math.abs(v - Math.round(v)) > 1e-6 ? '<span class="muted">fractional</span>' : '<span class="muted">integer</span>'}</td></tr>`).join('')}
      <tr><th>z</th><td class="r"><b>${fmt(n.lp.z)}</b></td><td class="muted">${n.lp.iterations} simplex pivots</td></tr>
    </table>`;
  } else {
    lpHtml = `<div class="note warn">LP status: <b>${n.lp.status}</b></div>`;
  }

  const kids = n.children.map(c => `<button data-goto="${c.id}">Node ${c.id} (${vname(c.branch.var)} ${c.branch.op} ${c.branch.val})</button>`).join(' ');

  el.innerHTML = `
    <div class="insp-title">
      <strong>Node ${n.id}</strong>
      <span class="badge ${st}">${STATUS_LABEL[st]}</span>
      <span class="muted">depth ${n.depth}${n.order ? ` · explored #${n.order}` : ''}</span>
    </div>
    <div class="muted" style="font-size:12px">Branching path from root</div>
    <div class="path">${path.length ? 'Root → ' + path.join(' → ') : 'Root (no branching constraints)'}</div>
    <div class="math" style="font-size:15px">
      <div class="lbl">Subproblem (LP relaxation)</div>
      <div class="row">${problem.sense} z = ${expr(problem.c)}</div>
      ${consHtml}
      <div class="row">${problem.c.map((_, j) => xh(j)).join(', ')} ≥ 0</div>
    </div>
    <div class="lbl muted" style="font-size:12px;margin:10px 0 4px">LP solution</div>
    ${lpHtml}
    ${n.reason ? `<div class="note ${n.status === 'integer' ? 'ok' : n.status === 'branched' ? '' : 'warn'}"><b>Decision:</b> ${n.reason}</div>` : ''}
    <div class="links" style="margin-top:10px;font-size:13px">
      ${n.parent ? `Parent: <button data-goto="${n.parent.id}">Node ${n.parent.id}</button>` : ''}
      ${kids ? `<br>Children: ${kids}` : ''}
    </div>`;
  el.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => select(+b.dataset.goto));
}

/* =====================================================================
   Feasible-region plot (2 variables)
   ===================================================================== */
function clipHalf(poly, a, r) {          // keep points with a·p ≤ r
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const P = poly[i], Q = poly[(i + 1) % poly.length];
    const fp = a[0] * P[0] + a[1] * P[1] - r;
    const fq = a[0] * Q[0] + a[1] * Q[1] - r;
    if (fp <= 1e-9) out.push(P);
    if ((fp < -1e-9 && fq > 1e-9) || (fp > 1e-9 && fq < -1e-9)) {
      const t = fp / (fp - fq);
      out.push([P[0] + t * (Q[0] - P[0]), P[1] + t * (Q[1] - P[1])]);
    }
  }
  return out;
}
function clipCons(poly, k) {
  if (k.op === '<=') return clipHalf(poly, k.a, k.rhs);
  if (k.op === '>=') return clipHalf(poly, k.a.map(v => -v), -k.rhs);
  return clipHalf(clipHalf(poly, k.a, k.rhs), k.a.map(v => -v), -k.rhs);
}
function satisfies(p, cons) {
  return cons.every(k => {
    const l = k.a[0] * p[0] + k.a[1] * p[1];
    return k.op === '<=' ? l <= k.rhs + 1e-9 : k.op === '>=' ? l >= k.rhs - 1e-9 : Math.abs(l - k.rhs) < 1e-9;
  });
}

function renderPlot() {
  const svg = $('#plotSvg');
  if (problem.c.length !== 2) { svg.innerHTML = ''; return; }
  const W = 440, H = 370, m = { l: 44, r: 18, t: 14, b: 38 };
  const base = problem.constraints;

  const extent = j => {
    const c = [0, 0]; c[j] = 1;
    const r = solveLP(c, base, 'max');
    return r.status === 'optimal' ? Math.max(1, r.z) : 10;
  };
  const Xm = Math.ceil(extent(0) * 1.12 + 0.5), Ym = Math.ceil(extent(1) * 1.12 + 0.5);
  const sx = v => m.l + (v / Xm) * (W - m.l - m.r);
  const sy = v => H - m.b - (v / Ym) * (H - m.t - m.b);
  const pts = poly => poly.map(p => `${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(' ');

  const box = [[0, 0], [Xm, 0], [Xm, Ym], [0, Ym]];
  let feas = box;
  base.forEach(k => { feas = clipCons(feas, k); });

  const node = nodeById(selectedId);
  const nodeCons = node ? bb.subproblemConstraints(node).filter(k => k.bound) : [];
  let subPoly = feas;
  nodeCons.forEach(k => { subPoly = clipCons(subPoly, k); });

  let g = '';
  // grid
  const stepX = Xm > 30 ? Math.ceil(Xm / 15) : 1, stepY = Ym > 30 ? Math.ceil(Ym / 15) : 1;
  for (let i = 0; i <= Xm; i += stepX) {
    g += `<line x1="${sx(i)}" y1="${sy(0)}" x2="${sx(i)}" y2="${sy(Ym)}" stroke="#30353b"/>`;
    g += `<text x="${sx(i)}" y="${sy(0) + 15}" font-size="11" text-anchor="middle" fill="#8a939c">${i}</text>`;
  }
  for (let j = 0; j <= Ym; j += stepY) {
    g += `<line x1="${sx(0)}" y1="${sy(j)}" x2="${sx(Xm)}" y2="${sy(j)}" stroke="#30353b"/>`;
    g += `<text x="${sx(0) - 8}" y="${sy(j) + 4}" font-size="11" text-anchor="end" fill="#8a939c">${j}</text>`;
  }
  // regions
  if (feas.length > 2) g += `<polygon points="${pts(feas)}" fill="#263a36" stroke="#3d8f7c" stroke-width="1"/>`;
  if (node && nodeCons.length && subPoly.length > 2) g += `<polygon points="${pts(subPoly)}" fill="#3d8f7c" fill-opacity=".75" stroke="#5fe0c0" stroke-width="1.5"/>`;

  // constraint lines
  base.forEach((k, i) => {
    const [a, b] = k.a, r = k.rhs, cand = [];
    if (Math.abs(b) > 1e-12) { cand.push([0, r / b]); cand.push([Xm, (r - a * Xm) / b]); }
    if (Math.abs(a) > 1e-12) { cand.push([r / a, 0]); cand.push([(r - b * Ym) / a, Ym]); }
    const inBox = cand.filter(p => p[0] >= -1e-9 && p[0] <= Xm + 1e-9 && p[1] >= -1e-9 && p[1] <= Ym + 1e-9);
    if (inBox.length >= 2) {
      inBox.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      const P = inBox[0], Q = inBox[inBox.length - 1];
      g += `<line x1="${sx(P[0])}" y1="${sy(P[1])}" x2="${sx(Q[0])}" y2="${sy(Q[1])}" stroke="#a3acb5" stroke-width="1.4"/>`;
      const lbl = P[1] > Q[1] ? P : Q;
      g += `<text x="${sx(lbl[0]) + 6}" y="${sy(lbl[1]) + 12}" font-size="11" fill="#c4cbd2">(${i + 1})</text>`;
    }
  });
  // branching bound lines
  nodeCons.forEach(k => {
    const j = k.a[0] ? 0 : 1;
    if (j === 0) g += `<line x1="${sx(k.rhs)}" y1="${sy(0)}" x2="${sx(k.rhs)}" y2="${sy(Ym)}" stroke="#5fe0c0" stroke-dasharray="5 4" stroke-width="1.4"/>`;
    else g += `<line x1="${sx(0)}" y1="${sy(k.rhs)}" x2="${sx(Xm)}" y2="${sy(k.rhs)}" stroke="#5fe0c0" stroke-dasharray="5 4" stroke-width="1.4"/>`;
  });

  // integer lattice points
  if (Xm <= 40 && Ym <= 40) {
    for (let i = 0; i <= Xm; i++) for (let j = 0; j <= Ym; j++) {
      const ok = satisfies([i, j], base);
      g += `<circle cx="${sx(i)}" cy="${sy(j)}" r="${ok ? 2.8 : 1.6}" fill="${ok ? '#c4cbd2' : '#454c54'}"/>`;
    }
  }

  // objective contour through node LP point
  const lpPt = node && node.lp && node.lp.status === 'optimal' ? node.lp.x : null;
  if (lpPt) {
    const [c1, c2] = problem.c, z = node.lp.z, cand = [];
    if (Math.abs(c2) > 1e-12) { cand.push([0, z / c2]); cand.push([Xm, (z - c1 * Xm) / c2]); }
    if (Math.abs(c1) > 1e-12) { cand.push([z / c1, 0]); cand.push([(z - c2 * Ym) / c1, Ym]); }
    const inBox = cand.filter(p => p[0] >= -1e-9 && p[0] <= Xm + 1e-9 && p[1] >= -1e-9 && p[1] <= Ym + 1e-9);
    if (inBox.length >= 2) {
      inBox.sort((p, q) => p[0] - q[0]);
      const P = inBox[0], Q = inBox[inBox.length - 1];
      g += `<line x1="${sx(P[0])}" y1="${sy(P[1])}" x2="${sx(Q[0])}" y2="${sy(Q[1])}" stroke="#f87171" stroke-dasharray="3 4" stroke-width="1.2" opacity=".7"/>`;
    }
  }

  // incumbent
  if (bb.incumbent) {
    const [ix, iy] = bb.incumbent.lp.x;
    g += `<circle cx="${sx(ix)}" cy="${sy(iy)}" r="8" fill="none" stroke="#4ade80" stroke-width="3"/>`;
    g += `<circle cx="${sx(ix)}" cy="${sy(iy)}" r="4" fill="#4ade80"/>`;
  }
  if (lpPt) {
    g += `<circle cx="${sx(lpPt[0])}" cy="${sy(lpPt[1])}" r="5.5" fill="#f87171" stroke="#1a1d21" stroke-width="1.5"/>`;
    g += `<text x="${sx(lpPt[0]) + 9}" y="${sy(lpPt[1]) - 8}" font-size="12" font-weight="700" fill="#fca5a5">${point(lpPt)}</text>`;
  }

  // axes
  g += `<line x1="${sx(0)}" y1="${sy(0)}" x2="${sx(Xm)}" y2="${sy(0)}" stroke="#e6e9ec" stroke-width="1.4"/>`;
  g += `<line x1="${sx(0)}" y1="${sy(0)}" x2="${sx(0)}" y2="${sy(Ym)}" stroke="#e6e9ec" stroke-width="1.4"/>`;
  g += `<text x="${sx(Xm)}" y="${H - 6}" font-size="13" text-anchor="end" font-family="Georgia" fill="#e6e9ec">x₁</text>`;
  g += `<text x="12" y="${sy(Ym) + 4}" font-size="13" font-family="Georgia" fill="#e6e9ec">x₂</text>`;
  if (node && node.status === 'infeasible') {
    g += `<rect x="${W / 2 - 100}" y="${m.t + 6}" width="240" height="26" rx="6" fill="#3a1f22" stroke="#7f1d1d"/>`;
    g += `<text x="${W / 2 + 20}" y="${m.t + 23}" font-size="13" text-anchor="middle" fill="#f87171" font-weight="700">Node ${node.id}: subregion is empty</text>`;
  }
  svg.innerHTML = g;
}

/* =====================================================================
   5. Final results
   ===================================================================== */
function renderResults() {
  const el = $('#resultsView');
  const s = bb.stats();
  if (!bb.done) {
    el.innerHTML = `<p class="muted" style="margin:0">Results appear when the search finishes.
      ${bb.incumbent ? `<br>Best integer solution so far: x = ${point(bb.incumbent.lp.x)}, z = ${fmt(bb.incumbent.lp.z)} (Node ${bb.incumbent.id}).` : ''}</p>`;
    return;
  }
  const inc = bb.incumbent;
  if (!inc) { el.innerHTML = `<div class="note warn">The integer program has no feasible solution.</div>`; return; }
  const gap = rootLP.status === 'optimal' ? rootLP.z - inc.lp.z : null;
  el.innerHTML = `
    <div class="result-hero">
      <div class="muted" style="font-size:12px">OPTIMAL INTEGER SOLUTION</div>
      <div class="sol">${inc.lp.x.map((v, j) => `${xh(j)} = <b>${fmt(v)}</b>`).join(', ')}</div>
      <div class="big-z">z* = ${fmt(inc.lp.z)}</div>
    </div>
    <table class="kv">
      <tr><th>Nodes explored (LPs solved)</th><td class="r"><b>${s.explored}</b></td></tr>
      <tr><th>Nodes branched</th><td class="r">${s.branched}</td></tr>
      <tr><th>Integer solutions found</th><td class="r">${s.integer}</td></tr>
      <tr><th>Pruned by bound</th><td class="r">${s.pruned}</td></tr>
      <tr><th>Pruned as infeasible</th><td class="r">${s.infeasible}</td></tr>
      <tr><th>Maximum tree depth</th><td class="r">${s.maxDepth}</td></tr>
      <tr><th>Optimum found at</th><td class="r"><a href="#" id="gotoOpt">Node ${inc.id}</a></td></tr>
      ${gap !== null ? `<tr><th>LP relaxation z vs IP z*</th><td class="r">${fmt(rootLP.z)} vs ${fmt(inc.lp.z)}</td></tr>` : ''}
    </table>`;
  $('#gotoOpt').onclick = e => { e.preventDefault(); select(inc.id); };
}

/* =====================================================================
   Step log
   ===================================================================== */
function renderLog() {
  const el = $('#log');
  if (bb.events.length === 0) {
    el.innerHTML = `<li class="empty">Nothing yet. Press <b>Step</b> to solve the root node (Node 1).</li>`;
    return;
  }
  const items = bb.events.map(ev => {
    const n = ev.node;
    let head = `<b>Step ${ev.explored}: Node ${n.id}</b>`;
    if (n.branch) head += ` <span class="muted">(${vname(n.branch.var)} ${n.branch.op} ${n.branch.val})</span>`;
    const sol = n.lp && n.lp.status === 'optimal' ? ` LP: x = ${point(n.lp.x)}, z = ${fmt(n.lp.z)}.` : '';
    return `<li class="${n.status}" data-id="${n.id}">${head}.${sol} ${n.reason}</li>`;
  });
  if (bb.done) {
    items.push(bb.incumbent
      ? `<li class="final" data-id="${bb.incumbent.id}"><b>Done.</b> No open nodes remain, so the incumbent is optimal: x = ${point(bb.incumbent.lp.x)}, z* = ${fmt(bb.incumbent.lp.z)}.</li>`
      : `<li class="final"><b>Done.</b> No integer solution exists.</li>`);
  }
  el.innerHTML = items.join('');
  el.querySelectorAll('li[data-id]').forEach(li => li.onclick = () => select(+li.dataset.id));
  el.scrollTop = el.scrollHeight;
}

/* =====================================================================
   Wiring
   ===================================================================== */
function select(id) {
  selectedId = id;
  freshIds = new Set();
  renderTree(true);
  renderInspector();
  renderPlot();
}

function renderAll(scroll = false) {
  renderFormulation();
  renderLP();
  renderCounters();
  renderTree(scroll);
  renderInspector();
  renderPlot();
  renderResults();
  renderLog();
}

$('#treeSvg').addEventListener('click', e => {
  const g = e.target.closest('.tnode');
  if (g) select(+g.dataset.id);
});
$('#stepBtn').onclick = doStep;
$('#runBtn').onclick = runAll;
$('#playBtn').onclick = togglePlay;
$('#resetBtn').onclick = newRun;
['#strategy', '#varRule', '#childOrder'].forEach(s => $(s).addEventListener('change', newRun));
$('#speed').addEventListener('input', () => { if (timer) { stopPlay(); togglePlay(); } });
$('#editToggle').onclick = () => toggleEditor($('#formulationEditor').hidden);

document.addEventListener('keydown', e => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); doStep(); }
});

newRun();
