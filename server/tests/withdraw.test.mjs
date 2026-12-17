// SPDX-License-Identifier: AGPL-3.0-or-later
// Offline checks for the personal-curve rules: a withdrawal clears the series,
// publishing a name does not, a rank drop is not a withdrawal, an upstream
// outage keeps the last state, and restored consent starts from zero.
//
//   DC_DEMO=1 node --test server/tests/withdraw.test.mjs
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DC_DEMO = "1";
process.env.DC_DATA = join(mkdtempSync(join(tmpdir(), "dc-curves-")), "state.json");

const require = createRequire(import.meta.url);
const core = require("../core.js");

let clock = Date.UTC(2026, 11, 14, 8, 0, 0);

const feed = (rows, at = clock) => ({
    at: new Date(at).toISOString(),
    day: "2026-12-14",
    rankings: { all: rows }
});

const row = (key, points, extra = {}) => ({
    key,
    points,
    week: extra.week ?? points,
    recent: extra.recent ?? points,
    curve: extra.curve === true,
    profile: extra.profile ?? null,
    name: extra.name ?? null
});

function sample(rows) {
    clock += 3600e3;
    return core.recordSnapshot(core.buildSnapshot(feed(rows, clock)), { t: clock, forceNew: true });
}

const names = () => Object.keys(core.state.curves).sort();

beforeEach(() => {
    clock = Date.UTC(2026, 11, 14, 8, 0, 0);
    core.resetHistory();
});

test("public curve with consent is recorded, withdrawal clears it", () => {
    sample([row("k1", 100, { curve: true, name: "Ann", profile: "p1" })]);
    assert.deepEqual(names(), ["p:p1"]);
    assert.equal(core.state.curves["p:p1"].pts.length, 1);

    sample([row("k1", 140, { curve: true, name: "Ann", profile: "p1" })]);
    assert.equal(core.state.curves["p:p1"].pts.length, 2);

    sample([row("k1", 140, { name: "Ann", profile: "p1" })]);
    assert.deepEqual(names(), [], "withdrawal removes the series on the next fetch");
});

test("turning anonymous without a withdrawal signal also clears the series", () => {
    sample([row("k1", 100, { curve: true, name: "Ann", profile: "p1" })]);
    assert.deepEqual(names(), ["p:p1"]);

    sample([row("k1", 160, { curve: true, profile: "p1" })]);
    assert.deepEqual(names(), []);
});

test("a lower score is a rank drop, not a withdrawal", () => {
    sample([row("k1", 100, { curve: true, name: "Ann", profile: "p1" })]);
    sample([row("k1", 40, { curve: true, name: "Ann", profile: "p1" })]);
    assert.deepEqual(names(), ["p:p1"]);
    assert.equal(core.state.curves["p:p1"].pts.length, 2);
});

test("an upstream outage keeps the last state and adds no snapshot", () => {
    sample([row("k1", 100, { curve: true, name: "Ann", profile: "p1" })]);
    const entries = core.state.entries.length;

    assert.throws(() => core.buildSnapshot({ rankings: { all: [] } }), /rankings\.all/);
    clock += 3600e3;
    const res = core.recordSnapshot(core.buildSnapshot(feed([
        row("k1", 0, { curve: true, name: "Ann", profile: "p1" })
    ], clock)), { t: clock, forceNew: true });
    assert.equal(res.skipped, "zero");
    assert.equal(core.state.entries.length, entries);
    assert.deepEqual(names(), ["p:p1"]);
});

test("restored consent starts a series from zero, with no back-fill", () => {
    sample([row("k1", 100, { curve: true, name: "Ann", profile: "p1" })]);
    sample([row("k1", 140, { name: "Ann", profile: "p1" })]);
    assert.deepEqual(names(), []);

    const res = sample([row("k1", 500, { curve: true, name: "Ann", profile: "p1" })]);
    assert.equal(res.curvePoints, 1);
    assert.deepEqual(core.state.curves["p:p1"].pts, [[clock, 500]]);
});

test("anonymous rows never enter the snapshot members or the curve store", () => {
    sample([
        row("k1", 100, { curve: true, name: "Ann", profile: "p1" }),
        row("k2", 900)
    ]);
    assert.deepEqual(names(), ["p:p1"]);
    const last = core.state.entries.at(-1);
    assert.equal(last.p.length, 1, "only the named row is stored per person");
    assert.equal(last.g.t, 1000, "the anonymous points still count into the site total");
});
