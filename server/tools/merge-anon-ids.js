/**
 * 匿名用户身份接续修复
 *   规则（保守）：新 id 第一次出现时，上一条快照里有个**消失了**的旧 id，
 *   且总分几乎没变（|Δp| ≤ max(200, 0.05%)）→ 认作同一个人，把新 id 的历史并到旧 id 上。
 *   只处理「新 id 是匿名」的接续（实名用户靠 profile，不需要这条）。
 * 用法：node merge-anon-ids.js [--dry]
 */
const fs = require('fs');
const path = require('path');
const DATA = path.join(__dirname, '..', 'data', 'dc-data.json');
const dry = process.argv.includes('--dry');

const raw = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const es = (raw.entries || raw.history || []).slice().sort((a, b) => a.t - b.t);
const names = raw.names || {};
const isAnonName = (id) => /^匿名/.test(String(names[id] || ''));

function pAt(e, id) { const k = e.i.indexOf(id); return k < 0 ? null : e.p[k]; }

let links = [];
for (let pass = 0; pass < 6; pass++) {
    const firstIdx = new Map();
    es.forEach((e, i) => e.i.forEach((id) => { if (!firstIdx.has(id)) firstIdx.set(id, i); }));
    const found = [];
    for (const [id, fi] of firstIdx) {
        if (fi === 0) continue;
        if (!isAnonName(id)) continue;
        const cur = pAt(es[fi], id);
        const prevE = es[fi - 1];
        const cands = prevE.i.filter((aid) => !es[fi].i.includes(aid)).map((aid) => {
            const pv = pAt(prevE, aid);
            const dp = Math.abs(pv - cur);
            const kw = prevE.w ? prevE.w[prevE.i.indexOf(aid)] : 0;
            const kr = prevE.r ? prevE.r[prevE.i.indexOf(aid)] : 0;
            const cw = es[fi].w ? es[fi].w[es[fi].i.indexOf(id)] : 0;
            const cr = es[fi].r ? es[fi].r[es[fi].i.indexOf(id)] : 0;
            return { aid, dp, extra: Math.abs((kw || 0) - (cw || 0)) + Math.abs((kr || 0) - (cr || 0)) };
        }).filter((x) => x.dp <= Math.max(200, cur * 0.0005))
            .sort((a, b) => (a.dp + a.extra * 0.2) - (b.dp + b.extra * 0.2));
        if (!cands.length) continue;
        found.push({ id, old: cands[0].aid, dp: cands[0].dp, at: new Date(es[fi].t).toISOString() });
    }
    if (!found.length) break;
    // 应用：新 id 从它首次出现起改成旧 id；若两者在同一快照里同时出现则跳过
    let applied = 0;
    for (const f of found) {
        let collide = false;
        for (const e of es) { if (e.i.includes(f.id) && e.i.includes(f.old)) { collide = true; break; } }
        if (collide) continue;
        for (const e of es) {
            const k = e.i.indexOf(f.id);
            if (k >= 0) e.i[k] = f.old;
        }
        if (names[f.id] && !names[f.old]) names[f.old] = names[f.id];
        if (names[f.id]) delete names[f.id];
        links.push(f);
        applied++;
    }
    if (!applied) break;
}

// 去重：同一快照里万一出现重复 id，保留先出现的
let fixed = 0;
for (const e of es) {
    const seen = new Set();
    for (let k = 0; k < e.i.length; k++) {
        if (seen.has(e.i[k])) { fixed++; e.i[k] = e.i[k]; }
        seen.add(e.i[k]);
    }
}
const dupSnap = es.filter((e) => new Set(e.i).size !== e.i.length).length;

console.log('接续合并', links.length, '组；快照内重复 id 的快照数', dupSnap);
for (const l of links.slice(0, 40)) console.log(`  ${l.id} -> ${l.old} (dp=${l.dp}) @${l.at}`);
if (dry) { console.log('[dry] 不写文件'); process.exit(0); }

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const bak = path.join(__dirname, '..', 'data', `dc-data.before-anon-merge-${stamp}.json`);
fs.copyFileSync(DATA, bak);

// 关键：把 key→id / profile→id 映射里指向「已合并掉的新 id」的值改回旧 id，
// 否则重启后同样的 key 还会被分到旧号上，下一分钟又会分裂一次。
const remap = new Map();
for (const l of links) remap.set(l.id, l.old);
// 传递闭包：237→13→9 要一路解析到最终旧号
const resolve = (v) => {
    let cur = v, guard = 0;
    while (remap.has(cur) && guard++ < 10) cur = remap.get(cur);
    return cur;
};
if (raw.idMap) {
    for (const k of Object.keys(raw.idMap)) raw.idMap[k] = resolve(raw.idMap[k]);
}
if (raw.profiles) {
    for (const k of Object.keys(raw.profiles)) raw.profiles[k] = resolve(raw.profiles[k]);
}
raw.entries = es;
raw.names = names;
fs.writeFileSync(DATA, JSON.stringify(raw));
console.log('已写入；备份', bak, '；重映射映射条目', remap.size);
