// Generates server/data/sample.json for the audit demo.
//
// The service samples every ten minutes (DC_SAMPLE_MS, ten minutes by
// default), and the page derives its time axis and growth rate from that
// interval. A demo history that is thinner than one interval per point makes
// the chart render empty, so this generator emits one snapshot per interval
// and never reuses a timestamp.
//
// Output is deterministic: the same seed always writes the same bytes.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const SAMPLE_MS = 600_000;
const SNAPSHOTS = 288;                       // 48 hours at one snapshot per interval
const ACCOUNTS = 20;
const END_T = Date.UTC(2026, 11, 14, 8, 0, 0); // fixed so output stays reproducible
const SEED = 0x5eed_2026;

const rand = (() => {
  let s = SEED >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
})();

const base = [];
const rate = [];
for (let a = 0; a < ACCOUNTS; a++) {
  const rank = 1 - a / ACCOUNTS;             // earlier accounts are the steady climbers
  base.push(Math.round(500_000 + rand() * 110_000_000));
  rate.push(Math.round(200 + rank * (3000 * rand() + 2500))); // points per snapshot
}

const names = {};
const idMap = {};
for (let a = 0; a < ACCOUNTS; a++) {
  names[a] = `Volunteer ${String(a + 1).padStart(2, "0")}`;
  idMap[`sample-${a}`] = a;
}

const entries = [];
const points = base.slice();
const energy = base.map(() => 1);            // slow random walk of each account's activity
for (let n = 0; n < SNAPSHOTS; n++) {
  const t = END_T - (SNAPSHOTS - 1 - n) * SAMPLE_MS;
  for (let a = 0; a < ACCOUNTS; a++) {
    energy[a] = Math.min(2.6, Math.max(0.25, energy[a] + (rand() - 0.5) * 0.18));
    const inc = rate[a] * energy[a] * (0.6 + rand() * 0.8);
    points[a] += Math.round(inc / 10) * 10;
  }
  const order = points
    .map((pts, a) => ({ pts, a }))
    .sort((x, y) => y.pts - x.pts || x.a - y.a)
    .slice(0, 20);
  entries.push({ t, p: order.map((o) => o.pts), i: order.map((o) => o.a) });
}

const lastT = entries[entries.length - 1].t;
const out = {
  v: 2,
  nextId: ACCOUNTS,
  idMap,
  profiles: {},
  names,
  leftmarks: {},
  leftmarksAt: 0,
  logline: null,
  loglineAt: 0,
  entries,
  engineEvents: [],
  engineInfo: {},
  engineUpdatedAt: lastT,
  lastSampleAt: lastT,
  upstreamAt: new Date(lastT).toISOString(),
  upstreamDay: new Date(lastT).toISOString().slice(0, 10),
  lastError: null,
};

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, "..", "data", "sample.json");
writeFileSync(target, `${JSON.stringify(out)}\n`);
console.log(`wrote ${target}: ${entries.length} snapshots, ${ACCOUNTS} accounts`);
