// Generates server/data/sample.json: a synthetic history for twenty fictional
// contributors, with no real names, profiles or points.
//
// ONE SNAPSHOT PER SAMPLING INTERVAL. The service samples every ten minutes
// (`DC_SAMPLE_MS`, ten minutes by default) and the page derives its time axis and
// growth rates from that interval, so a sparser demo history renders as an empty
// chart. The output is deterministic: the same seed always writes the same bytes.
//
// Run: node server/tools/make-sample.mjs
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "data", "sample.json");

const SAMPLE_MS = 600_000;                     // the service's ten-minute interval
const SNAPSHOTS = 288;                         // 48 hours of history
const END_T = Date.UTC(2026, 11, 14, 8, 0, 0); // fixed so the file stays reproducible
const USERS = 20;

// Deterministic pseudo-random so the sample is reproducible.
let seed = 20261213;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);

const names = {};
const idMap = {};
for (let id = 0; id < USERS; id += 1) {
  names[String(id)] = `Volunteer ${String(id + 1).padStart(2, "0")}`;
  idMap[`sample-${id}`] = id;
}

const score = Array.from({ length: USERS }, () => 500_000 + rnd() * 110_000_000);
// Earlier accounts climb harder, so the ranking has a shape to look at.
const rate = Array.from({ length: USERS }, (_, id) => Math.round(200 + (1 - id / USERS) * (3000 * rnd() + 2500)));
const energy = new Array(USERS).fill(1); // slow random walk of each contributor's activity

const entries = [];
for (let n = 0; n < SNAPSHOTS; n += 1) {
  const t = END_T - (SNAPSHOTS - 1 - n) * SAMPLE_MS;
  for (let id = 0; id < USERS; id += 1) {
    energy[id] = Math.min(2.6, Math.max(0.25, energy[id] + (rnd() - 0.5) * 0.18));
    score[id] += Math.round((rate[id] * energy[id] * (0.6 + rnd() * 0.8)) / 10) * 10;
  }
  const order = [...score.keys()].sort((a, b) => score[b] - score[a] || a - b);
  entries.push({ t, p: order.map((id) => Math.round(score[id])), i: order });
}

const payload = {
  v: 3,
  nextId: USERS,
  idMap,
  profiles: {},
  names,
  curves: {},
  leftmarks: {},
  leftmarksAt: 0,
  logline: null,
  loglineAt: 0,
  entries,
  engineEvents: [],
  engineInfo: null,
  engineUpdatedAt: 0,
  lastSampleAt: entries.at(-1).t,
  upstreamAt: new Date(entries.at(-1).t).toISOString(),
  upstreamDay: new Date(entries.at(-1).t).toISOString().slice(0, 10),
  lastError: null,
};

writeFileSync(out, `${JSON.stringify(payload)}\n`, "utf8");
console.log(`wrote ${out}: ${entries.length} samples, ${USERS} users`);
