/* 历史身份修复（保守版，反向回溯）
 * 目标：把历史上「同一个人的曲线挂到了别人 id 上 / 一个人被拆成几个 id」都修回来。
 * 做法：以最新一条快照的 id 为准则，往回逐条按 (p,w,r) 三元组做一对一最近匹配，
 *       把每条快照里位置的 i 标签改写成「同一个人」的准则 id。
 * 只改 entry.i 的标签，不改 p/w/r 数值；names 映射同步重映射。
 */
const fs = require('fs');
const path = require('path');

const FILE = process.env.DC_DATA || process.argv[2] || path.join(__dirname, '..', 'data', 'dc-data.json');
const DRY = process.argv.includes('--dry');

const st = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const es = st.entries;
console.log('entries=' + es.length + '  first=' + new Date(es[0].t).toISOString() + '  last=' + new Date(es[es.length - 1].t).toISOString());

function triplet(e, k) {
  const p = (e.p && e.p[k] != null) ? e.p[k] : 0;
  const w = (e.w && e.w[k] != null) ? e.w[k] : 0;
  const r = (e.r && e.r[k] != null) ? e.r[k] : 0;
  return [p, w, r];
}
function dist(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}
function near(a, b) {
  const dp = Math.abs(a[0] - b[0]);
  const dw = Math.abs(a[1] - b[1]), dr = Math.abs(a[2] - b[2]);
  return dp <= Math.max(250000, 0.03 * Math.max(a[0], b[0])) &&
         dw + dr <= Math.max(400000, 0.08 * Math.max(a[1] + a[2], b[1] + b[2]));
}

// 每条快照每个位置的三元组
const snap = es.map(e => {
  const out = [];
  for (let k = 0; k < (e.i ? e.i.length : 0); k++) out.push({ pos: k, id: e.i[k], v: triplet(e, k) });
  return out;
});

let nextId = 0;
for (const e of es) for (const id of (e.i || [])) if (id >= nextId) nextId = id + 1;

// 反向：末条为准
const canon = snap.map(row => row.map(() => null));
const lastRow = snap[snap.length - 1];
lastRow.forEach((o, k) => { canon[snap.length - 1][k] = o.id; });

// id → 该 id 在准则体系里出现次数（用于统计）
const relabel = new Map(); // "old|new" -> count
let changedPos = 0, unmatchedPos = 0;

for (let s = snap.length - 2; s >= 0; s--) {
  const cur = snap[s];
  const nxt = snap[s + 1];
  const nxtCanon = canon[s + 1];
  // 候选：下一条快照里每个位置的 (三元组, 准则 id)，已用集合
  const used = new Set();
  const pairs = [];
  for (let a = 0; a < cur.length; a++) {
    for (let b = 0; b < nxt.length; b++) {
      if (!near(cur[a].v, nxt[b].v)) continue;
      pairs.push({ a, b, d: dist(cur[a].v, nxt[b].v) });
    }
  }
  pairs.sort((x, y) => x.d - y.d);
  const assign = new Array(cur.length).fill(null); // pos -> canon id
  for (const pr of pairs) {
    if (assign[pr.a] != null || used.has(pr.b)) continue;
    assign[pr.a] = nxtCanon[pr.b];
    used.add(pr.b);
  }
  for (let a = 0; a < cur.length; a++) {
    if (assign[a] != null) continue;
    // 没匹配上：新面孔（或数值跳变太大）—— 保留自己的 id，但保证不跟别人撞
    let id = cur[a].id;
    const liveIds = new Set(assign.filter(x => x != null));
    if (liveIds.has(id)) id = nextId++;
    assign[a] = id;
    unmatchedPos++;
  }
  for (let a = 0; a < cur.length; a++) {
    canon[s][a] = assign[a];
    if (assign[a] !== cur[a].id) {
      changedPos++;
      const key = cur[a].id + '|' + assign[a];
      relabel.set(key, (relabel.get(key) || 0) + 1);
    }
  }
}

// 把结果写回 entry.i
let touchedSnap = 0;
for (let s = 0; s < es.length; s++) {
  const e = es[s];
  if (!e.i) continue;
  let dirty = false;
  for (let k = 0; k < e.i.length; k++) {
    const nid = canon[s][k];
    if (nid != null && nid !== e.i[k]) { e.i[k] = nid; dirty = true; }
  }
  if (dirty) touchedSnap++;
}

// 重映射 names
const nameMap = st.names || {};
const newNames = {};
const oldToNew = new Map();
for (const key of relabel.keys()) {
  const [o, n] = key.split('|').map(Number);
  if (!oldToNew.has(o)) oldToNew.set(o, new Set());
  oldToNew.get(o).add(n);
}
Object.keys(nameMap).forEach(k => {
  const id = Number(k);
  const targets = oldToNew.get(id);
  if (targets && targets.size) {
    for (const t of targets) if (!newNames[t]) newNames[t] = nameMap[k];
  } else if (!newNames[id]) {
    newNames[id] = nameMap[k];
  }
});
// 现有条目里出现的 id 名字优先
Object.assign(newNames, {});
st.names = newNames;

console.log('touchedSnapshots=' + touchedSnap + '/' + es.length + '  changedPositions=' + changedPos + '  unmatched=' + unmatchedPos);
console.log('relabelPairs=' + relabel.size);
const topPairs = [...relabel.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
console.log('top relabels: ' + topPairs.map(([k, v]) => k + '(' + v + ')').join(' '));

// 指标：相邻快照同一 id 的 p 跳变比例（越大说明串人越多）
function anomalyRate(entries) {
  let tot = 0, bad = 0, drop = 0, big = 0;
  for (let s = 1; s < entries.length; s++) {
    const A = entries[s - 1], B = entries[s];
    if (!A.i || !B.i) continue;
    const am = new Map(); A.i.forEach((id, k) => am.set(id, A.p[k]));
    B.i.forEach((id, k) => {
      if (!am.has(id)) return;
      const a = am.get(id), b = B.p[k];
      if (!(a > 0)) return;
      tot++;
      const d = b - a;
      if (Math.abs(d) > Math.max(0.08 * a, 300000)) bad++;
      if (d < -1000) drop++;
      if (Math.abs(d) > 500000) big++;
    });
  }
  return { rate: bad / Math.max(1, tot), drop: drop / Math.max(1, tot), big: big / Math.max(1, tot), tot };
}

if (DRY) {
  console.log('dry-run: 不写文件');
  const snapshot = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const f = (o) => 'bad=' + (o.rate * 100).toFixed(2) + '% drop=' + (o.drop * 100).toFixed(2) + '% bigjump=' + (o.big * 100).toFixed(2) + '% n=' + o.tot;
  console.log('before ' + f(anomalyRate(snapshot.entries)));
  console.log('after  ' + f(anomalyRate(es)));
  process.exit(0);
}

const bak = FILE.replace(/\.json$/, '.before-repair.json');
fs.copyFileSync(FILE, bak);
fs.writeFileSync(FILE, JSON.stringify(st), 'utf8');
console.log('已写回，备份 ' + path.basename(bak));
const after = JSON.parse(fs.readFileSync(FILE, 'utf8'));
console.log('after  anomalyRate=' + (anomalyRate(after.entries) * 100).toFixed(2) + '%');
