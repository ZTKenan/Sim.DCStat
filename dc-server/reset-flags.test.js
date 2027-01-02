'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resetTimes, markResetFlags } = require('./reset-flags');

// 清榜时刻跟随 WFSim 的 UTC 日界：周一 00:00 UTC / 每月 1 日 00:00 UTC。
// 用例全部写成带 Z 的 UTC 时刻，期望值不随跑测试的机器时区变化。
// 2026-12-28 是周一。
const T = (s) => new Date(s).getTime();

test('backfills the first snapshot after each weekly reset', () => {
    const entries = [
        { t: T('2026-12-27T10:00:00Z') },
        { t: T('2026-12-28T00:15:00Z') },
        { t: T('2026-12-28T09:00:00Z') },
    ];
    assert.equal(markResetFlags(entries), 1);
    assert.equal(entries[1].xw, 1);
    assert.equal(entries[2].xw, undefined);
});

test('backfills monthly resets and preserves existing flags', () => {
    const entries = [
        { t: T('2026-11-30T09:00:00Z'), xr: 1 },
        { t: T('2026-12-01T00:00:00Z') },
        { t: T('2026-12-02T09:00:00Z') },
    ];
    const before = entries[0].xr;
    assert.equal(markResetFlags(entries), 1);
    assert.equal(entries[0].xr, before);
    assert.equal(entries[1].xr, 1);
    assert.equal(entries[2].xr, undefined);
});

test('does not mark a snapshot before the reset hour', () => {
    const entries = [
        { t: T('2026-12-27T09:00:00Z') },
        { t: T('2026-12-27T23:59:00Z') },
        { t: T('2026-12-28T00:00:00Z') },
    ];
    assert.equal(markResetFlags(entries), 1);
    assert.equal(entries[1].xw, undefined);
    assert.equal(entries[2].xw, 1);
});

test('resetTimes returns the latest boundary not after now', () => {
    const r = resetTimes(T('2026-12-27T23:00:00Z'));
    assert.equal(r.weekT, T('2026-12-21T00:00:00Z'));
    assert.equal(r.monthT, T('2026-12-01T00:00:00Z'));
    const onMonday = resetTimes(T('2026-12-28T00:00:00Z'));
    assert.equal(onMonday.weekT, T('2026-12-28T00:00:00Z'));
});

test('resetTimes crosses the year boundary in UTC', () => {
    const r = resetTimes(T('2027-01-01T00:30:00Z'));   // 周五
    assert.equal(r.weekT, T('2026-12-28T00:00:00Z'));
    assert.equal(r.monthT, T('2027-01-01T00:00:00Z'));
    const prev = resetTimes(T('2026-12-31T23:30:00Z'));
    assert.equal(prev.weekT, T('2026-12-28T00:00:00Z'));
    assert.equal(prev.monthT, T('2026-12-01T00:00:00Z'));
});

// 回归守卫：周一 00:00 UTC 刚过的快照必须被标为清榜点，不管机器在哪个时区
// （旧实现按机器本地 08:00 算，在 UTC 机器上会漏掉这一条）。
test('the weekly boundary is Monday 00:00 UTC regardless of machine timezone', () => {
    const entries = [
        { t: T('2026-12-27T20:00:00Z') },
        { t: T('2026-12-28T00:30:00Z') },
    ];
    assert.equal(markResetFlags(entries), 1);
    assert.equal(entries[1].xw, 1);
});
