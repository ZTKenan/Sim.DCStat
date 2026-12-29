'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resetTimes, markResetFlags } = require('./reset-flags');

test('backfills the first snapshot after each weekly reset', () => {
    const entries = [
        { t: new Date(2026, 11, 27, 10, 0).getTime() },
        { t: new Date(2026, 11, 28, 8, 15).getTime() },
        { t: new Date(2026, 11, 28, 9, 0).getTime() },
    ];
    assert.equal(markResetFlags(entries), 1);
    assert.equal(entries[1].xw, 1);
    assert.equal(entries[2].xw, undefined);
});

test('backfills monthly resets and preserves existing flags', () => {
    const entries = [
        { t: new Date(2026, 10, 30, 9, 0).getTime(), xr: 1 },
        { t: new Date(2026, 11, 1, 9, 0).getTime() },
        { t: new Date(2026, 11, 2, 9, 0).getTime() },
    ];
    const before = entries[0].xr;
    assert.equal(markResetFlags(entries), 1);
    assert.equal(entries[0].xr, before);
    assert.equal(entries[1].xr, 1);
    assert.equal(entries[2].xr, undefined);
});

test('does not mark a snapshot before the reset hour', () => {
    const entries = [
        { t: new Date(2026, 11, 27, 9, 0).getTime() },
        { t: new Date(2026, 11, 28, 7, 59).getTime() },
        { t: new Date(2026, 11, 28, 8, 0).getTime() },
    ];
    assert.equal(markResetFlags(entries), 1);
    assert.equal(entries[1].xw, undefined);
    assert.equal(entries[2].xw, 1);
});

test('resetTimes returns the latest boundary not after now', () => {
    const t = new Date(2026, 11, 28, 7, 0).getTime();
    const r = resetTimes(t);
    assert.equal(r.weekT, new Date(2026, 11, 21, 8, 0).getTime());
    assert.equal(r.monthT, new Date(2026, 11, 1, 8, 0).getTime());
});
