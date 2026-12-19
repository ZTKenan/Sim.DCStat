// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import core from '../core.js';

test('a fresh copy with no fetch yet is stale', () => {
    assert.equal(core.state.lastSampleAt, 0);
    assert.equal(core.feedStale(), true);
});

test('failure hides a recently sampled feed immediately', () => {
    const now = Date.now();
    core.state.lastSampleAt = now - 60e3;
    assert.equal(core.feedStale(now), false);
    core.state.lastError = 'unavailable';
    assert.equal(core.feedStale(now), true);
    core.state.lastError = null;
});

test('feed age is an additional bound of two hours or two sampling intervals', () => {
    const now = Date.now();
    core.state.lastSampleAt = now - 3 * 3600e3;
    assert.equal(core.feedStale(now), true);
    core.state.lastSampleAt = now - 90 * 60e3;
    assert.equal(core.feedStale(now), false);
    core.configure({ sampleMs: 3 * 3600e3 });
    core.state.lastSampleAt = now - 5 * 3600e3;
    assert.equal(core.feedStale(now), false);
});
