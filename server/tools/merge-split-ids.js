/* 合并「同一个人被拆成多个 id」的历史（保守：同名 + 时间不重叠 + 数值连续）
 * node merge-split-ids.js --dry   先看要合哪些
 * node merge-split-ids.js         写回（自动备份）
 */
const fs = require('fs');
const path = require('path');
const FILE = process.env.DC_DATA || process.argv[2] || path.join(__dirname, '..', 'data', 'dc-data.json');
const DRY = process.argv.includes('--dry');
const st = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const es = st.entries;

// id → { firstT, lastT, firstP, lastP, n }
const info = new Map();
for (const e of es) {
  if (!e.i) continue;
  for (let k = 0; k < e.i.length; k++) {
    const id = e.i[k];
    let o = info.get(id);
    const p = e.p && e.p[k] != null ? e.p[k] : 0;
    if (!o) { o = { firstT: e.t, lastT: e.t, firstP: p, lastP: p, n: 0 }; info.set(id, o); }
    o.lastT = e.t; o.lastP = p; o.n++;
  }
}

// 按名字分组
const byName = new Map();
for (const [id, name] of Object.entries(st.names || {})) {
  if (!name) continue;
  if (!byName.has(name)) byName.set(name, []);
  byName.get(name).push(Number(id));
}

const GAP_MS = 12 * 3600e3;            // 两段之间最多断 12 小时
const merges = [];
for (const [name, ids] of byName) {
  if (ids.length < 2) continue;
  const list = ids.filter(id => info.has(id)).sort((a, b) => info.get(a).firstT - info.get(b).firstT);
  // 依次把「后一段」并进「前一段」
  for (let i = 1; i < list.length; i++) {
    const A = info.get(list[i - 1]);
    const B = info.get(list[i]);
    const gap = B.firstT - A.lastT;
    const dp = Math.abs(B.firstP - A.lastP);
    const ok = gap >= 0 && gap <= GAP_MS && dp <= Math.max(200000, 0.02 * Math.max(A.lastP, 1));
    if (ok) merges.push({ name, from: list[i], to: list[i - 1], gapMin: Math.round(gap / 60000), dp });
    else console.log('[skip] ' + name + ' ' + list[i - 1] + '→' + list[i] + ' gap=' + Math.round(gap / 60000) + 'min dp=' + dp);
  }
}
console.log('planned merges: ' + merges.length);
merges.forEach(m => console.log('  ' + m.name + ': id ' + m.from + ' → ' + m.to + '  (gap ' + m.gapMin + 'min, dp ' + m.dp + ')'));

if (DRY) process.exit(0);

// 应用：from 的影子全删（id → to），名字保留 to
const map = new Map(merges.map(m => [m.from, m.to]));
function resolve(id) { while (map.has(id)) id = map.get(id); return id; }
let changedSlots = 0, delSnap = 0;
const out = [];
for (const e of es) {
  if (!e.i) { out.push(e); continue; }
  const seen = new Set();
  const keepP = [], keepW = [], keepR = [], keepI = [];
  for (let k = 0; k < e.i.length; k++) {
    const id = resolve(e.i[k]);
    if (seen.has(id)) { changedSlots++; continue; }   // 合并后同一条里重复 → 去掉影子
    seen.add(id);
    keepI.push(id);
    keepP.push(e.p ? e.p[k] : 0);
    if (e.w) keepW.push(e.w[k]);
    if (e.r) keepR.push(e.r[k]);
  }
  if (keepI.length !== e.i.length) { delSnap++; }
  const n = { ...e, i: keepI, p: keepP };
  if (e.w) n.w = keepW;
  if (e.r) n.r = keepR;
  out.push(n);
}
st.entries = out;
// 删掉影子 id 的名字
for (const m of merges) delete st.names[m.from];
fs.copyFileSync(FILE, FILE.replace(/\.json$/, '.before-merge.json'));
fs.writeFileSync(FILE, JSON.stringify(st), 'utf8');
console.log('done: snapshots=' + out.length + ' changedSlots=' + changedSlots + ' snapshotsDeduped=' + delSnap);
