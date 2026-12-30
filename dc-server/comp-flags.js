'use strict';
/**
 * 上游补分（服务器故障恢复后一次性补发这段时间的平均分）只表现为「所有活跃用户同时冲高、
 * 随即回到原节奏」，上游数据里没有标注，只能从快照里认。判据三件事同时成立：
 *   1. 全站算力的相邻段速度达到邻近段落中位数的 8 倍以上；
 *   2. 广度：有有效邻近基线的活跃用户里，至少 5 人的单段速度达到各自邻近段落中位数的
 *      2.5 倍，且占这些用户六成以上（活跃 = 本段速度 > 100 分/分钟；有效基线 = 邻近存在
 *      正速度 > 100 分/分钟）；
 *   3. 下一段立刻回到邻近节奏（不超过基线的 2 倍），排除持续的高峰行情。
 * 命中的快照标记 c:1，绘图据此过滤该段并画出竖向虚线。
 */
const MIN_JUDGED = 5;
const MIN_BREADTH = 0.6;
const GLOBAL_SPIKE = 8;
const USER_SPIKE = 2.5;
const RECOVER = 2;
const MIN_USER_RATE = 100;

function median(list) {
    if (!list.length) return null;
    const s = list.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
}

/** 每人每段的速度（分/分钟）；不在榜或时间不前进时为 null。 */
function segmentRates(entries) {
    const out = [];
    for (let i = 0; i < entries.length; i++) {
        const map = Object.create(null);
        if (i > 0) {
            const a = entries[i - 1], b = entries[i];
            const dt = (b.t - a.t) / 60000;
            if (dt > 0 && Array.isArray(a.i) && Array.isArray(a.p) && Array.isArray(b.i) && Array.isArray(b.p)) {
                const prevAt = new Map();
                for (let k = 0; k < a.i.length && k < a.p.length; k++) prevAt.set(a.i[k], k);
                for (let k = 0; k < b.i.length && k < b.p.length; k++) {
                    const id = b.i[k];
                    const at = prevAt.get(id);
                    if (at === undefined || a.p[at] == null || b.p[k] == null) continue;
                    map[id] = (b.p[k] - a.p[at]) / dt;
                }
            }
        }
        out.push(map);
    }
    return out;
}

/** 全站合计的每段速度（分/分钟）。 */
function globalRates(entries) {
    const out = new Array(entries.length).fill(null);
    for (let i = 1; i < entries.length; i++) {
        const a = entries[i - 1], b = entries[i];
        if (!a.g || !b.g) continue;
        const dt = (b.t - a.t) / 60000;
        if (dt > 0) out[i] = (b.g.t - a.g.t) / dt;
    }
    return out;
}

/** 邻近段落（前后各 3 段，不含自身）里正速度的中位数。 */
function neighbourMedian(rates, i, minValue) {
    const buf = [];
    for (let k = i - 3; k <= i + 3; k++) {
        if (k === i || k < 1 || k >= rates.length) continue;
        const v = rates[k];
        if (v == null || !(v > (minValue || 0))) continue;
        buf.push(v);
    }
    const m = median(buf);
    return m != null && m > 0 ? m : null;
}

/** 某用户在第 i 段的邻近正速度中位数；没有有效基线时返回 null。 */
function userNeighbourMedian(users, i, id) {
    const buf = [];
    for (let k = i - 3; k <= i + 3; k++) {
        if (k === i || k < 1 || k >= users.length) continue;
        const m = users[k];
        const v = m && m[id];
        if (v == null || !(v > MIN_USER_RATE)) continue;
        buf.push(v);
    }
    const m = median(buf);
    return m != null && m > 0 ? m : null;
}

/** 给历史补上补分标记 c；已存在的保留，只新增。返回新增数量。 */
function markCompFlags(entries) {
    if (!Array.isArray(entries) || entries.length < 5) return 0;
    const users = segmentRates(entries);
    const globals = globalRates(entries);
    let changed = 0;
    for (let i = 1; i < entries.length; i++) {
        const cur = entries[i];
        if (!cur || cur.c) continue;
        if (i + 1 >= entries.length) continue;               // 需要下一段确认恢复
        const g = globals[i];
        if (g == null || !(g > 0)) continue;
        const gBase = neighbourMedian(globals, i, 0);
        if (gBase == null || g < GLOBAL_SPIKE * gBase) continue;
        let judged = 0, spikes = 0;
        const rates = users[i];
        for (const id in rates) {
            const r = rates[id];
            if (r == null || !(r > MIN_USER_RATE)) continue;
            const base = userNeighbourMedian(users, i, id);
            if (base == null) continue;
            judged++;
            if (r >= USER_SPIKE * base) spikes++;
        }
        if (judged < MIN_JUDGED || spikes / judged < MIN_BREADTH) continue;
        const gNext = globals[i + 1];
        if (gNext == null || gNext > RECOVER * gBase) continue;
        cur.c = 1;
        changed++;
    }
    return changed;
}

module.exports = { markCompFlags, segmentRates, globalRates };
