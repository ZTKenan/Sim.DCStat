'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { markCompFlags } = require('./comp-flags');

function makeEntries(opts = {}) {
    const n = opts.n || 12;
    const users = opts.users || 5;
    const compAt = opts.compAt == null ? 5 : opts.compAt;
    const compAmount = opts.compAmount == null ? 1e6 : opts.compAmount;
    const start = Date.parse('2026-12-30T00:00:00Z');
    const entries = [];
    const p = new Array(users).fill(0);
    let g = 0;
    for (let i = 0; i < n; i++) {
        if (i > 0) {
            for (let u = 0; u < users; u++) p[u] += 10000;   // 1000 分/分钟
            g += users * 10000;                             // 5000 分/分钟
        }
        if (i === compAt) {
            for (let u = 0; u < users; u++) p[u] += compAmount;
            g += users * compAmount;
        }
        if (i === (opts.extraAt == null ? -1 : opts.extraAt)) {
            for (let u = 0; u < users; u++) p[u] += compAmount;
            g += users * compAmount;
        }
        entries.push({ t: start + i * 600000, i: Array.from({ length: users }, (_, k) => k + 1), p: p.slice(), g: { t: g, w: g, r: g } });
    }
    return entries;
}

test('marks a broad one-snapshot compensation and preserves existing flags', () => {
    const entries = makeEntries();
    assert.equal(markCompFlags(entries), 1);
    assert.equal(entries[5].c, 1);
    assert.equal(entries[4].c, undefined);
    assert.equal(entries[6].c, undefined);
    assert.equal(markCompFlags(entries), 0);
    assert.equal(entries[5].c, 1);
});

test('does not mark a spike whose next snapshot is still elevated', () => {
    const entries = makeEntries({ extraAt: 6 });
    markCompFlags(entries);
    assert.equal(entries[5].c, undefined);
    assert.equal(entries[6].c, 1);
});

test('ignores a global spike that is not broad across users', () => {
    const entries = makeEntries({ users: 5, compAmount: 0 });
    // 只有 1 位用户冲高：全站速度也冲高，但广度 1/5 不足
    for (let i = 5; i < entries.length; i++) entries[i].p[0] += 5e6;
    for (let i = 5; i < entries.length; i++) entries[i].g.t += 5e6;
    assert.equal(markCompFlags(entries), 0);
});

test('ignores a sustained global spike with no recovery', () => {
    const entries = makeEntries({ n: 16, compAt: 5, compAmount: 0 });
    // 第 5 段起每段都比正常多 1e6/人：全站持续高速，没有恢复段
    for (let i = 5; i < entries.length; i++) {
        const extra = (i - 4) * 1e6;
        entries[i].g.t += extra * entries[i].p.length;
        for (let u = 0; u < entries[i].p.length; u++) entries[i].p[u] += extra;
    }
    assert.equal(markCompFlags(entries), 0);
});
