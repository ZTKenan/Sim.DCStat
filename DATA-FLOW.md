# Data flow (review copy)

This documents exactly what the service reads, what it keeps, for how long, and
what it serves. It pairs with a fixed review version of the fork. The only
third-party input is WFSim's public contributor feed.

## 1. Sources

| source | what is read | how often | notes |
| --- | --- | --- | --- |
| `https://cdn.wfsim.app/stats/contributors.json` | the public leaderboard: rotating `key`, optional `name`, optional `profile`, `points`, `week`, `recent`, `curve` | once per sampling interval (default 1 hour) | every publicly named contributor is recorded, with no rank cut-off; the service never asks WFSim for private data |
| engine release endpoints (`wfsim.app/release.json`, simfleet releases) | release markers only | every 5 minutes when enabled | kept for the standalone build; the official `/stats/` page will not show engine markers |

A row is **public** when the feed publishes a name for it. A row with only a
`profile` (no name) is treated as anonymous.

## 2. Storage

One JSON file (`dataFile`), rewritten atomically after each sample.

| record | shape | retention |
| --- | --- | --- |
| snapshot `entries[]` | `{t, p, w, r, i, g?}` — named contributors only, `points`/week/month arrays in the same order plus stable integer ids; `g` is the site totals over everyone | 30 days, rolling |
| personal curve `curves{}` | `"p:<profile>"` or `"n:<name>"` -> `{name, pts:[[t, points]]}` | `curveKeepDays` (default 30); 7 days at sampling density, 6-hourly after that |
| local view state `leftmarks`, `logline` | display helpers (left boundary, log split) | until reset |

There is no 400-day or otherwise deeper archive and no export: long-term records
belong to WFSim's own leaderboard and badge archive, while this copy keeps only
what the page needs to draw its 30-day window. The file format is `v4`; an older
`v3` file is ignored because it stored anonymous contributors per person.

## 3. Anonymous contributors

- Anonymous rows never get an id, a name or a series: only their points are
  added into the site totals `g` of each snapshot. There is therefore nothing
  that could be joined across UTC days, and nothing to delete at the day
  boundary.
- Anonymous rows are never drawn on the public page: `/api/curves` can only
  return series for contributors that published a name while opting in.
- An anonymous contributor who later publishes still starts from that moment;
  the service does not back-fill earlier anonymous points.

## 4. Withdrawal and stale feeds

- `curve: false` (or a row that turns anonymous) -> the service stops sampling
  and deletes that person's series on the next successful fetch.
- A row that leaves the rankings is **not** treated as a withdrawal: its series
  stops growing and expires after `curveKeepDays`.
- If the feed stops refreshing, the page must not keep presenting an old
  authorisation as current. When the last successful fetch is older than
  `max(2 x sampleMs, 2 h)`, `/api/meta` reports `stale: true` and `/api/curves`
  answers with no series even though the file still holds them; a resumed feed
  makes them visible again. This covers a broken upstream, an expired
  certificate, a dead sampler or a copy that is simply not being refreshed.
- There is no separate deletion API: the public service has no write endpoints.

## 5. Serving

| endpoint | returns | visibility |
| --- | --- | --- |
| `GET /api/meta` | counts, sample interval, `retentionDays`, `curveKeepDays`, last upstream time, `stale` | public |
| `GET /api/bootstrap` | recent snapshots, id -> name table, left-marks, log line, the current publicly named member list | public |
| `GET /api/history` `?days=` | snapshot series | public |
| `GET /api/curves` | `{"curves":[{"key","name","pts"}]}` | public; named opted-in rows only, hidden while `stale` |
| `GET /api/contributors` | proxy of the public feed | public |
| `GET /api/leftmarks`, `/api/logline` | display state | public |
| `GET /api/engine-events` | release markers | public, informational |

Every `/api/*` write is `405`; maintenance runs locally through
`server/tools/dc.js` while the HTTP service is stopped (a lock file prevents
concurrent writers). CORS answers only the WFSim origins, never `*`.

## 6. Run the review demo

```
DC_DEMO=1 DC_DATA=server/data/sample.json node server/server.js
```

`sample.json` is synthetic (`server/tools/make-sample.mjs`, seeded, no real
accounts, 720 hourly snapshots over 30 days). Demo mode never fetches upstream,
never stores anything and never writes the lock file.
