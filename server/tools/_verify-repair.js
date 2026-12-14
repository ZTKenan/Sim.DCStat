const s = require(process.env.DC_DATA || process.argv[2] || require('path').join(__dirname, '..', 'data', 'dc-data.json'));
const es = s.entries;

// 1. 快照内 id 重复
let dupSnap = 0;
for (const e of es) {
  if (!e.i) continue;
  const set = new Set(e.i);
  if (set.size !== e.i.length) dupSnap++;
}
console.log('snapshots with duplicate ids:', dupSnap);

// 2. 同名多 id
const nameIds = {};
for (const [id, name] of Object.entries(s.names || {})) {
  if (!name || /^匿名_/.test(name)) continue;
  (nameIds[name] = nameIds[name] || []).push(Number(id));
}
const multi = Object.entries(nameIds).filter(([, ids]) => ids.length > 1);
console.log('non-anon names:', Object.keys(nameIds).length, ' with multiple ids:', multi.length);
console.log(multi.slice(0, 12).map(([n, ids]) => n + ':' + ids.join('/')).join('  '));

// 3. 跳变统计
let tot = 0, bad = 0, drop = 0, big = 0;
for (let i = 1; i < es.length; i++) {
  const A = es[i - 1], B = es[i];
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
console.log('transitions=' + tot, 'bad=', (bad / tot * 100).toFixed(2) + '%', 'drop=', (drop / tot * 100).toFixed(2) + '%', 'bigjump=', (big / tot * 100).toFixed(2) + '%');

// 4. 秋裤 (id 16) 近期时间线
const rows = [];
for (const e of es) {
  if (!e.i) continue;
  const k = e.i.indexOf(16);
  if (k >= 0) rows.push([new Date(e.t).toISOString().slice(5, 16), e.p[k], e.w ? e.w[k] : null]);
}
console.log('id16 秋裤 samples=' + rows.length);
console.log(rows.slice(-6).map(r => r.join(' ')).join(' | '));
console.log(rows.slice(-40, -34).map(r => r.join(' ')).join(' | '));

// 5. 每人曲线是否「一个人」：统计 id 首末出现跨度
let ids = new Set();
for (const e of es) for (const id of (e.i || [])) ids.add(id);
console.log('distinct ids:', ids.size, ' names:', Object.keys(s.names || {}).length);
