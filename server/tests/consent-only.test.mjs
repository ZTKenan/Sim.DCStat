// SPDX-License-Identifier: AGPL-3.0-or-later
// Only rows the feed marks `curve: true` enter the recorded history; a published
// name alone is not consent, and anonymous rows never enter it.
//
//   DC_DEMO=1 node --test server/tests/consent-only.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DC_DEMO = "1";
process.env.DC_DATA = join(mkdtempSync(join(tmpdir(), "dc-consent-")), "state.json");

const require = createRequire(import.meta.url);
const core = require("../core.js");

const clock = Date.UTC(2026, 11, 14, 8, 0, 0);
const feed = rows => ({ at: new Date(clock).toISOString(), day: "2026-12-14", rankings: { all: rows } });
const row = (key, points, extra = {}) => ({
    key,
    points,
    week: points,
    recent: points,
    curve: extra.curve === true,
    profile: extra.profile ?? null,
    name: extra.name ?? null
});

test("history keeps only rows that explicitly consented", () => {
    core.resetHistory();
    core.recordSnapshot(core.buildSnapshot(feed([
        row("a", 100, { name: "Alice", profile: 1, curve: true }),
        row("b", 200, { name: "Bob", profile: 2 }),
        row("c", 300)
    ])), { t: clock, forceNew: true });

    const entry = core.state.entries.at(-1);
    assert.deepEqual(entry.p, [100], "only the consenting named row is recorded");
    assert.deepEqual(Object.keys(core.state.curves), ["p:1"]);
});

test("a snapshot with no consenting row records totals but no people", () => {
    core.resetHistory();
    core.recordSnapshot(core.buildSnapshot(feed([
        row("b", 200, { name: "Bob", profile: 2 }),
        row("c", 300)
    ])), { t: clock, forceNew: true });

    const entry = core.state.entries.at(-1);
    assert.deepEqual(entry.p, [], "no personal row is stored without consent");
    assert.equal(entry.g.t, 500, "site totals still cover everyone");
    assert.deepEqual(core.state.curves, {});
});
