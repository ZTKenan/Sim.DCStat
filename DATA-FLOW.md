# Data flow (review copy)

This documents exactly what the service reads, what it keeps, for how long, and
what it serves. It pairs with a fixed review version: tag `review-1` of this
repository. The only third-party input is WFSim's public contributor feed.

## 1. Sources

| source | what is read | how often | notes |
| --- | --- | --- | --- |
| `https://cdn.wfsim.app/stats/contributors.json` | public leaderboard rows: rotating `key`, `name` (optional), `profile` (optional), `points`, `week`, `recent`, `curve` | one fetch per sampling interval (default 1 hour) | the service never asks WFSim for private data; it cannot see accounts that are not on the public list |
| engine release endpoints (`wfsim.app/release.json`, simfleet releases) | release markers only | every 5 minutes when enabled | kept for the standalone build; the official `/stats/` page will not show engine markers |

`curve` is the only per-person privacy flag: it is `true` only while that person
has chosen to publish their personal curve. Rows without `curve` (or with
`curve: false`) are never stored per person.

## 2. Storage

One JSON file (`dataFile`), rewritten atomically after each sample. Three kinds
of records:

| record | shape | retention |
| --- | --- | --- |
| snapshot `entries[]` | `{t, p, w, r, i, g?}` — top-`N` total/week/month `points` arrays plus stable integer ids | 7 days raw, hourly up to 90 days, 6-hourly up to 400 days, dropped after 400 days |
| personal curve `curves{}` | `"p:<profile>"` or `"n:<name>"` → `{name, pts:[[t, points]]}` | `curveKeepDays` (default 30), pruned with hourly thinning past 7 days |
| local view state `leftmarks`, `logline` | display helpers (left boundary, log split) | until reset |

Snapshots never contain names of anonymous rows in the archive projection: the
public API returns aggregated `points` arrays only.

## 3. Withdrawal

- `curve: false` (or a row that turns anonymous) → the service stops sampling
  and deletes that person's series on the next successful fetch.
- A row that leaves the top lists (drops out, names change) is **not** treated as
  a withdrawal: its series stops growing and expires after `curveKeepDays`.
- If the feed is unreachable, no new points are written; existing data is served
  with `lastError`/`upstreamAt` in `/api/meta` so a page can show staleness
  instead of pretending freshness.
- There is no separate deletion API: the public service has no write endpoints.

## 4. Serving

| endpoint | returns | visibility |
| --- | --- | --- |
| `GET /api/meta` | counts, sample interval, `curveKeepDays`, last upstream time | public |
| `GET /api/bootstrap` | recent snapshots + curves for rows with `curve: true` | public, curves only for opted-in rows |
| `GET /api/history` `?days=` | snapshot series | public |
| `GET /api/curves` | `{"curves":[{"key","name","pts"}]}` | public; only rows that opted in |
| `GET /api/contributors` | proxy of the public feed | public |
| `GET /api/leftmarks`, `/api/logline` | display state | public |
| `GET /api/engine-events` | release markers | public, informational |

Every `/api/*` write is `405`; maintenance runs locally through
`server/tools/dc.js` while the HTTP service is stopped (a lock file prevents
concurrent writers). CORS answers only the WFSim origins, never `*`.

## 5. Run the review demo

```
cd server
DC_DEMO=1 DC_DATA=data/sample.json node server.js
# http://127.0.0.1:40111/
```

`DC_DEMO=1` disables sampling, engine polling and the lock file, so the demo is
offline and never writes. `server/data/sample.json` is synthetic.

## 6. What this review copy does not do yet

- No server-side identity beyond the public `profile` field; no cross-day key
  stitching, no private-account data.
- No "immediate" withdrawal signal beyond the next fetch; a stale-feed window of
  at most one sampling interval is possible.
- The 400-day archive keeps snapshot point arrays, not per-account history.
