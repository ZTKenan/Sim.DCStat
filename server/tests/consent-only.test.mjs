// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../config.js';
import { buildSnapshot, publicEntry } from '../privacy.js';

const snapshot = rows => buildSnapshot({ at: new Date().toISOString(), rankings: { all: rows } });
const rows = Array.from({ length: 10 }, (_, i) => ({
    key: 'rotating-' + i, points: i + 1, name: 'Member ' + i, profile: 'member-' + i, curve: i === 0
}));

test('public snapshots never carry individuals, including consenting accounts', () => {
    const { entry, candidates } = snapshot(rows);
    assert.deepEqual([...candidates], [['member-0', 1]]);
    assert.deepEqual(entry, { t: entry.t, n: 10, g: { t: 55 }, bins: [10, 0, 0, 0] });
    assert.deepEqual(publicEntry({ ...entry, p: [1], g: { t: 55, i: [12] }, names: ['Alice'] }), entry);
});

test('a name, a rotating key or just a profile is insufficient to record a curve', () => {
    const { entry, candidates } = snapshot([
        { key: 'anon', profile: 29, points: 40, curve: true },
        { key: 'public', name: 'Name', points: 1, curve: true }, ...rows.slice(1)
    ]);
    assert.equal(entry.g.t, 95);
    assert.equal(candidates.size, 0);
});

test('sparse groups hide all bins including the inferable complement', () => {
    assert.equal(snapshot(rows.slice(0, 4)).entry, null);
    const rare = snapshot([...rows, { key: 'x', points: 101e6 }]).entry;
    assert.deepEqual(Object.keys(rare), ['t', 'n', 'g']);
    assert.equal(loadConfig({ DC_CURVE_KEEP_DAYS: '400' }).curveKeepDays, 30);
});
