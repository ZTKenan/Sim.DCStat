# Public contributor statistics

[中文](DATA-FLOW.zh.md) · [Offline demo](README.md#review-offline)

This is a review of [option B in WFSim #46](https://github.com/magenie33/wfsim/issues/46#issuecomment-7877860892). WFSim owns account sessions, the existing personal hourly ledger and any private visualization. The community service stores only public aggregates. It has no session adapter, personal history, consent flag or withdrawal callback.

## Proposed public snapshot

The publisher calculates totals and merges sparse intervals **before** publication. A response contains one JSON object. This example is synthetic.

```json
{"t":1797235200000,"n":160,"g":{"t":7425697205},"bins":[18,36,81,25]}
```

- `t` is the UTC timestamp in milliseconds, `n` the contributor count and `g.t` total points. Use nonnegative safe integers. The reader rejects zero timestamps or totals, stale or future snapshots and unknown fields.
- Optional `bins` are counts of people. The default lower-inclusive cutoffs are 1 million, 10 million and 100 million points. Counts must sum to `n`. The bar lengths represent shares of the total population. The first interval contains 18 of 160 people, or 11.25%.
- Optional `bounds` identifies the remaining cutoffs after merging. Supply a strictly increasing subset of the defaults with one fewer value than the number of counts. The UI uses the cutoffs from that snapshot. Totals are sufficient when no breakdown is available.

## Small populations

The proposed minimum is five people per nonempty interval, regardless of point value. It is independent of the original chart's initial rank selection. For example, given counts of `[18,36,103,3]`, publish only the following combined distribution.

```json
{"t":1797235200000,"n":160,"g":{"t":7425697205},"bins":[18,36,106],"bounds":[1000000,10000000]}
```

See [publicEntry](server/privacy.js) for an implementation that the producer can reuse. Merge the first nonempty interval below the threshold upward, or downward at the upper end. Drop the shared edge and repeat. Zero counts are permitted. Omit the breakdown if only one interval remains. Withhold the entire sample below five contributors. The reader applies the same checks. Hiding one number alone would leave it recoverable by subtraction.

The threshold reduces disclosure in a single release. Changes between snapshots and other public data still require review. The publisher and the community operator need to agree on cadence, threshold and deployment before any real connection.

## Runtime

The consumer starts without a source. It accepts an explicitly configured HTTPS aggregate endpoint, with no credentials or redirects. The old per-person feed and environment variable are disabled. Sampling defaults to hourly. A failed refresh marks the history stale. A timestamp is recorded once. The chart breaks lines over gaps above 1.5 intervals.

The local v5 file retains 30 days of aggregates. The service prunes it at startup, at sampling and on a timer. Older v3/v4 files are refused. The old operator must retire older files, private copies, backups and browser caches separately.

Only the overview assets are served. The browser reads `/api/bootstrap` without credentials or browser storage. History and status are available at `/api/history`, `/api/meta` and `/api/health`. The old `/api/curves` and `/api/contributors` endpoints return 410. Engine polling is disabled. The HTTP service exposes no write routes or individual lookups. The legacy renderer and repair tools remain outside this deployment.
