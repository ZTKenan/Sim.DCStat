// Generates server/data/sample.json: a synthetic 30-day history in the shape the
// service writes. No real names, profiles or points are reproduced.
//
// ONE SNAPSHOT PER SAMPLING INTERVAL. The service samples hourly by default and
// the page derives its time axis and growth rates from `meta.sampleMs`, so a
// sparser demo history renders as an empty chart. The output is deterministic:
// the same seed always writes the same bytes.
//
// The demo fixture contains only aggregates. It uses the production projection.
// Run: node server/tools/make-sample.mjs
import privacy from "../privacy.js";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "data", "sample.json");

const SAMPLE_MS = 3_600_000;                   // the service's hourly interval
const SNAPSHOTS = 720;                         // 30 days of history
const END_T = Date.UTC(2026, 11, 14, 8, 0, 0); // fixed so the file stays reproducible
const NAMED = 40;                              // publicly named contributors
const ANON = 120;                              // anonymous contributors, totals only

// Deterministic pseudo-random so the sample is reproducible.
let seed = 20261213;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);

const score = Array.from({ length: NAMED }, () => 70_000_000 + rnd() * 85_000_000);
// Earlier accounts climb harder, so the ranking has a shape to look at.
const rate = Array.from({ length: NAMED }, (_, id) => Math.round(200 + (1 - id / NAMED) * (3000 * rnd() + 2500)));
const energy = new Array(NAMED).fill(1);
const anonScore = Array.from({ length: ANON }, (_, i) => {
  if (i < 18) return 100_000 + rnd() * 250_000;
  if (i < 54) return 1_000_000 + rnd() * 7_000_000;
  return 10_000_000 + rnd() * 50_000_000;
});
const anonRate = Array.from({ length: ANON }, (_, i) => Math.round(100 + (i < 18 ? 150 : 1200) * rnd()));

const entries = [];
for (let n = 0; n < SNAPSHOTS; n += 1) {
  const t = END_T - (SNAPSHOTS - 1 - n) * SAMPLE_MS;
  const activity = 1 + 0.25 * Math.sin(n * Math.PI / 12) + 0.12 * Math.cos(n * Math.PI / 80);
  for (let id = 0; id < NAMED; id += 1) {
    energy[id] = Math.min(2.6, Math.max(0.25, energy[id] + (rnd() - 0.5) * 0.18));
    const gain = Math.round((rate[id] * energy[id] * activity * (0.6 + rnd() * 0.8)) / 10) * 10;
    score[id] += gain;
  }
  for (let id = 0; id < ANON; id += 1) anonScore[id] += Math.round(anonRate[id] * activity * (0.6 + rnd() * 0.8));

  const bins = Array(privacy.BOUNDS.length + 1).fill(0);
  let total = 0;
  for (const scoreValue of [...score, ...anonScore]) {
    const points = Math.round(scoreValue);
    total += points;
    bins[privacy.BOUNDS.filter(bound => points >= bound).length]++;
  }
  entries.push(privacy.publicEntry({ t, n: NAMED + ANON, g: { t: total }, bins }));
}

const payload = {
  v: 5,
  leftmarks: {},
  leftmarksAt: 0,
  logline: null,
  loglineAt: 0,
  entries,
  lastSampleAt: entries.at(-1).t,
  upstreamAt: new Date(entries.at(-1).t).toISOString(),
  upstreamDay: new Date(entries.at(-1).t).toISOString().slice(0, 10),
  lastError: null,
};

writeFileSync(out, `${JSON.stringify(payload)}\n`, "utf8");
console.log(`wrote ${out}: ${entries.length} hourly samples, ${NAMED + ANON} synthetic rows (totals only)`);
