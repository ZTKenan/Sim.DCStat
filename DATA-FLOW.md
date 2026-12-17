# Data flow (review copy)

This documents exactly what the service reads, what it keeps, for how long, and
what it serves. It pairs with a fixed review version of the fork. The only
third-party input is WFSim's public contributor feed.

## 1. Sources

| source | what is read | how often | notes |
| --- | --- | --- | --- |
| `https://cdn.wfsim.app/stats/contributors.json` | the public leaderboard: rotating `key`, optional `name`, optional `profile`, `points`, `week`, `recent`, `curve` | once per sampling interval (default 1 hour) | only rows the feed marks `curve: true` are recorded; every other row contributes to site totals only. The service never asks WFSim for private data |
| engine release endpoints (`wfsim.app/release.json`, simfleet releases) | release markers only | every 5 minutes when enabled | kept for the standalone build; the official `/stats/` page will not show engine markers |

A row is **public** when the feed publishes a name for it. A row with only a
`profile` (no name) is treated as anonymous.

## 2. Storage

One JSON file (`dataFile`), rewritten atomically after each sample.

| record | shape | retention |
| --- | --- | --- |
| snapshot `entries[]` | `{t, p, w, r, i, g?}` — opted-in named contributors only, `points`/week/month arrays in the same order plus stable integer ids; `g` is the site totals over everyone | 30 days, rolling |
| personal curve `curves{}` | `"p:<profile>"` or `"n:<name>"` -> `{name, pts:[[t, points]]}` | `curveKeepDays` (default 30); 7 days at sampling density, 6-hourly after that |
| local view state `leftmarks`, `logline` | `leftmarks` are the timeline record points (the chart's left edge) keyed by slot; `logline` is the linear/log split of the growth axis | until reset |

There is no 400-day or otherwise deeper archive and no export or backup: nothing
that combines a stable id with per-rank point arrays survives the 30-day window.
Long-term numbers are aggregates only (site totals, participant counts, grouped
statistics, with small groups merged or omitted), and weekly/monthly final
results come from WFSim's official settled archive. The file format is `v4`; an
older `v3` file is ignored because it stored anonymous contributors per person.
`v3` is this service's own earlier format, migrated from the author's standalone
project — WFSim has never published such a file.

## 3. Anonymous contributors

- Anonymous rows never get an id, a name or a series. Their points are kept as
  bare numbers: they count into the site totals `g` and into the current
  distribution chart, where the row is labelled `匿名` with no suffix. There is
  therefore nothing that could be joined across UTC days, and nothing to delete
  at the day boundary beyond the current day's bare numbers.
- Anonymous rows are never named and never receive a personal curve:
  `/api/curves` can only return series for contributors that published a name
  while opting in.
- An anonymous contributor who later publishes still starts from that moment;
  the service does not back-fill earlier anonymous points.

## 4. Withdrawal, stale feeds and long-term aggregates

- `curve: false` (or a row that turns anonymous) hides that person's series on
  the official page and in `/api/curves` **immediately**, not at the next
  hourly sample: the service either receives a withdrawal notice or re-checks
  the current authorisation at read time. Once a withdrawal is confirmed it
  clears the personal series and its cache.
- When the current authorisation cannot be confirmed (feed unreachable, or not
  refreshed), the series is hidden first and shown again only after the feed
  confirms consent.
- A rank drop is not a withdrawal: the feed carries every contributing row, with
  no rank cut-off. A row whose points stop growing (no new work, a retired
  device) simply stops sampling and its series expires after `curveKeepDays`.
- Re-opening the switch starts a new series from zero and does not back-fill the
  closed period.
- The curve is off by default; hourly sampling starts only after explicit
  consent and the series is kept for at most 30 days.
- Offline samples in `server/tests/` cover a withdrawal, a transfer to
  anonymous, a rank drop, an upstream outage, and restored consent.
- If the feed stops refreshing, the page must not keep presenting an old
  authorisation as current. When the last successful fetch is older than
  `max(2 x sampleMs, 2 h)`, `/api/meta` reports `stale: true` and `/api/curves`
  answers with no series even though the file still holds them; a resumed feed
  makes them visible again.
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
