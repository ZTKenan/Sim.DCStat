// Generates dcstat/server/data/sample.json — a synthetic 30-day, 6-hour-granularity
// history for twenty fictional contributors. No real names, profiles or points are used.
// Run: node tools/make-sample.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "data", "sample.json");
const DAY = 86400 * 1000;
const STEP = 6 * 3600 * 1000;
const USERS = 20;
const DAYS = 30;

// Deterministic pseudo-random so the sample is reproducible.
let seed = 20261213;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);

const names = {};
const idMap = {};
for (let id = 0; id < USERS; id += 1) {
  names[String(id)] = `Volunteer ${String(id + 1).padStart(2, "0")}`;
  idMap[`sample-${id}`] = id;
}

const start = Math.floor(Date.now() / STEP) * STEP - DAYS * DAY;
const score = new Array(USERS).fill(0).map(() => 1_000_000 + rnd() * 9_000_000);
const entries = [];
for (let t = start; t <= Date.now(); t += STEP) {
  for (let id = 0; id < USERS; id += 1) score[id] += rnd() * 120_000;
  const order = [...score.keys()].sort((a, b) => score[b] - score[a]);
  entries.push({
    t,
    p: order.map((id) => Math.round(score[id])),
    i: order,
  });
}

const payload = {
  v: 2,
  nextId: USERS,
  idMap,
  profiles: {},
  names,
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

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(payload), "utf8");
console.log(`wrote ${out}: ${entries.length} samples, ${USERS} users`);
