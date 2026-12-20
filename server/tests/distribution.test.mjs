// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicEntry, MIN_GROUP, BOUNDS } from '../privacy.js';

const totals = { t: 1797235200000, n: 160, g: { t: 7425697205 } };
const row = { ...totals, bins: [18, 36, 81, 25] };

test('a low score range can have many members, including everyone', () => {
    assert.deepEqual(publicEntry(row), row);
    const low = { ...totals, bins: [160, 0, 0, 0], g: { t: 700000 } };
    assert.deepEqual(publicEntry(low), low);
    assert.deepEqual(publicEntry(totals), totals);
});

test('exactly five stays visible at either end, four is folded into its neighbor', () => {
    const edge = { ...totals, bins: [5, 50, 100, 5] };
    assert.deepEqual(publicEntry(edge), edge);
    assert.deepEqual(publicEntry({ ...totals, bins: [4, 51, 100, 5] }),
        { ...totals, bins: [55, 100, 5], bounds: [1e7, 1e8] });
    assert.deepEqual(publicEntry({ ...totals, bins: [18, 36, 103, 3] }),
        { ...totals, bins: [18, 36, 106], bounds: [1e6, 1e7] });
});

test('adjacent and empty ranges are handled without revealing a remainder', () => {
    assert.deepEqual(publicEntry({ ...totals, bins: [20, 2, 0, 138] }),
        { ...totals, bins: [20, 140], bounds: [1e6] });
    assert.deepEqual(publicEntry({ ...totals, bins: [1, 1, 2, 156] }), totals);
    assert.equal(publicEntry({ ...totals, n: 4 }), null);
    assert.equal(publicEntry({ ...totals, n: 4, bins: [1, 1, 1, 1] }), null);
});

test('merges preserve totals, interval labels and the privacy floor on repeated reads', () => {
    for (let code = 0; code < 8 ** 4; code++) {
        const bins = Array.from({ length: 4 }, (_, i) => (code >> (i * 3)) & 7);
        const n = bins.reduce((a, b) => a + b, 0);
        const input = { ...totals, n, bins: Object.freeze(bins) };
        const result = publicEntry(input);
        if (n < MIN_GROUP) { assert.equal(result, null); continue; }
        assert.equal(result.n, n);
        assert.deepEqual(publicEntry(result), result);
        if (!result.bins) { assert.equal(result.bounds, undefined); continue; }
        const edges = result.bounds ?? BOUNDS;
        const expected = Array(edges.length + 1).fill(0);
        bins.forEach((count, i) => {
            const start = i ? BOUNDS[i - 1] : 0;
            expected[edges.filter(bound => start >= bound).length] += count;
        });
        assert.deepEqual(result.bins, expected);
        assert(result.bins.every(c => c === 0 || c >= MIN_GROUP));
    }
});

test('counts, totals, timestamp and permitted cutoffs must agree with the schema', () => {
    for (const change of [
        { bins: [1, 2, 3] }, { bins: [0, 0, 0, 159] }, { bins: [-1, 161, 0, 0] },
        { bins: [0.5, 159.5, 0, 0] }, { bins: [18, 142], bounds: [19999] },
        { bins: [18, 36, 106], bounds: [1e7, 1e6] }, { bounds: null },
        { t: 0 }, { t: Number.MAX_SAFE_INTEGER }, { g: { t: 0 } }, { n: '160' }
    ]) assert.throws(() => publicEntry({ ...row, ...change }), /invalid aggregate/);
});

test('names, raw rankings, even a single extra field in totals are rejected', () => {
    for (const change of [
        { rankings: { all: [] } }, { profile: 'p' }, { i: [] }, { names: {} },
        { members: [] }, { g: { t: totals.g.t, r: [3] } }, { curves: {} }
    ]) assert.throws(() => publicEntry({ ...row, ...change }), /invalid aggregate/);
});
