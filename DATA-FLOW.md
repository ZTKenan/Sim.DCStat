# Data flow

This documents what the archived review implementation in this repository reads,
keeps, for how long, and serves. It describes only this audit snapshot, which
is not deployed anywhere; it is not the data-flow record of the separately
maintained live site. The only third-party input is WFSim's public contributor
feed.

## 1. Sources

| source | what is read | how often | notes |
| --- | --- | --- | --- |
| `https://cdn.wfsim.app/stats/contributors.json` | the public leaderboard: rotating `key`, optional `name`, optional `profile`, `points`, `week`, `recent` | once per sampling interval (default 1 hour) | a name shown on the public ranking is the single consent signal (WFSim #46 final policy); named rows enter personal records, anonymous rows contribute to site totals only. The service never asks WFSim for private data |
| engine release endpoints (`wfsim.app/release.json`, simfleet releases) | release markers only | disabled by default (`engineEnabled: false`, `DC_ENGINE_ENABLED=0` or `enginePollMs: 0`); when enabled, every 5 minutes | kept for the standalone review build; this is the snapshot's default, not a statement about the separately maintained live site |

A row is **public** when the feed publishes a name for it. A row with only a
`profile` (no name) is treated as anonymous.

## 2. Storage

One JSON file (`dataFile`), rewritten atomically after each sample.

| record | shape | retention |
| --- | --- | --- |
| snapshot `entries[]` | `{t, p, w, r, i, g?, ra?, rw?, rm?}` — named contributors only, `points`/week/month arrays in the same order plus stable integer ids; `ra`/`rw`/`rm` hold each named row's actual leaderboard rank (all / week / recent, anonymous positions included, so ranks can have gaps); `g` is the site totals over everyone | `keepDays` (default 400 days), rolling; six-hourly thinning after 90 days |
| local view state `leftmarks`, `logline` | `leftmarks` are the timeline record points (the chart's left edge) keyed by slot; `logline` is the linear/log split of the growth axis | until reset |

There is no deeper archive or export: per-person records older than `keepDays`
are dropped. Per-person series are read from these snapshots; there is no
separate curve table or endpoint. This review implementation does not read
WFSim's official settled archive or serve historical weekly/monthly final
boards. The file format is `v4`; an older `v3` file is ignored
because it stored anonymous contributors per person. `v3` is this service's own
earlier format, migrated from the author's standalone project — WFSim has never
published such a file.

## 3. Anonymous contributors

- Anonymous rows never get an id, a name or a series. Their points are kept as
  bare numbers: they count into the site totals `g` and into the current
  distribution chart, where the row is labelled `匿名` with no suffix. There is
  therefore nothing that could be joined across UTC days, and nothing to delete
  at the day boundary beyond the current day's bare numbers.
- Anonymous rows are never named and never receive a personal series: a name on
  the public ranking is the consent signal and no second switch is needed.
- An anonymous contributor who later publishes still starts from that moment;
  the service does not back-fill earlier anonymous points.

## 4. Withdrawal, stale feeds and long-term aggregates

- When a row turns anonymous, or a regular sample finds it no longer in the
  named list, that sample stops recording and deletes the person's name and
  per-person snapshot points from the whole stored history (withdrawal);
  already aggregated site totals are left as they are.
- While the feed is stale (last successful fetch older than
  `max(2 x sampleMs, 2 h)`) `/api/meta` reports `stale: true`; a resumed feed
  keeps recording the currently named rows.
- Disappearing from the named list counts as a withdrawal: the feed is the full
  ranking, so a named row that is gone is no longer shown; a contributor who
  stops working but stays named keeps the series until `keepDays` expires.
- Publishing a name again starts a fresh series with no back-fill of the
  anonymous period.
- Sampling is hourly, and a named row is recorded with no second consent
  switch.
- Offline samples in `server/tests/` cover named-is-recorded, anonymous-into-
  totals, transfer to anonymous, no cross-day anonymous stitching, an upstream
  outage, restored naming, disabled engine polling (no release/GitHub outbound
  request) and malformed URL handling (`published-name.test.mjs`,
  `stale.test.mjs`, `deploy.test.mjs`).
- If the feed stops refreshing, the page must not keep presenting an old
  authorisation as current. When the last successful fetch is older than
  `max(2 x sampleMs, 2 h)`, `/api/meta` reports `stale: true`; a resumed feed
  records again.
- There is no separate deletion API: the public service has no write endpoints.

## 5. Serving

| endpoint | returns | visibility |
| --- | --- | --- |
| `GET /api/meta` | counts, sample interval, `retentionDays`, last upstream time, `stale` | public |
| `GET /api/bootstrap` | recent snapshots, id -> name table, key/profile identity tables, left-marks, log line, the current publicly named member list | public |
| `GET /api/history` `?days=` | snapshot series | public |
| `GET /api/contributors` | proxy of the public feed | public |
| `GET /api/leftmarks`, `/api/logline` | display state | public |
| `GET /api/engine-events` | release markers | public, informational |

The mount is configurable as a root or a prefixed path. This repository is not
deployed, so nothing here establishes the live service's host, origin or mount.
The CORS defaults below are the snapshot's configuration, not an operator record.

Every `/api/*` write is `405`; maintenance runs locally through
`server/tools/dc.js` while the HTTP service is stopped (a lock file prevents
concurrent writers). CORS answers only the WFSim origins (`https://wfsim.app`,
`https://www.wfsim.app`, `https://stats.wfsim.app`), never `*`.

## 6. Run the review demo

```
cd server
DC_DEMO=1 DC_DATA=data/sample.json node server.js
```

`sample.json` is synthetic (`server/tools/make-sample.mjs`, seeded, no real
accounts, 720 hourly snapshots over 30 days). Half of its 40 `Volunteer NN`
fixtures are named and the other half count only in the totals and actual
leaderboard positions, so the named rows' ranks show gaps; 120 further
anonymous fixtures are totals only. Demo mode never fetches upstream, never
stores anything and never writes the lock file.
