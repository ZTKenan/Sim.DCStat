# Data flow for the review service

The [demo](README.md#review-offline) uses synthetic aggregates only. No real
WFSim session, user history or withdrawal channel is wired into this copy.
[中文说明](DATA-FLOW.zh.md)

## Public path

One sample reads `at` and `rankings.all` from the public contributor feed.
The rotating row key is used for deduplication within that sample only. Names
are checked in memory for the presence of a public name. The raw feed is never
cached, proxied to visitors or written to the aggregate store.

`server/privacy.js` projects a v5 entry to `{t, n, g:{t}, bins?}`.
The two occurrences of `t` mean the feed timestamp in milliseconds and the
site-wide total points respectively. `n` counts all participants, including
anonymous and non-consenting rows. Snapshots with fewer than five people are
suppressed. Bins count scores below one million, one to ten million, ten to
one hundred million and one hundred million or more (lower bounds inclusive).
If any nonempty bin has fewer than five people, all bins are withheld to avoid
revealing the small group by subtraction. These are aggregation rules, with
no claim of differential privacy.

The public file retains 30 days of observations. It contains no stable member
IDs, identity mappings, ranked arrays or private samples. The chart displays
gaps over 1.5 sampling intervals as breaks. The overview makes same-origin
reads without credentials and stores nothing in browser storage.

## Private path and host contract

A trusted Node host can supply `createServer(config, authority)` from
`server/server.js`. Use one service instance per process. The test fixture in
[withdraw.test.mjs](server/tests/withdraw.test.mjs) exercises this contract
with a local HTTP listener and temporary files. The production host still
needs to bind it to WFSim and own the sampler lifecycle.

| Host call | Required behavior |
| --- | --- |
| `authority.session(token, signal)` | Verify the opaque `wfsim_session` with WFSim on every read. Return the authenticated profile string, or null for a signed-out session. |
| `authority.current(ids, signal)` | Fetch a fresh Map keyed by profile. Each value is `{named, curve, since}`. A grant requires both booleans true and a positive UTC millisecond start for the current consent interval. Change `since` on every re-opening. Explicit false revokes. Missing or incomplete information gives no permission. |
| `server.withdraw(profile)` | A trusted in-process notification after disabling, going anonymous or deleting the account. Commit the change at the authority first. Deliver even if the profile has left the feed. Retry a failed write. There is no public notification route. |

A lookup has a three-second deadline. A sampling pass checks all candidates and
previously recorded profiles, including missing rows. Only a named row carrying
a profile and explicit `curve: true` can add a point, and only after independent
confirmation for that consent interval. Points are cumulative totals, at most
one per hour. A duplicate, stale or zero feed cannot append a point. Missing
rows pause sampling. A failed consent lookup skips that observation without
backfilling it on recovery.

Private data lives in `<dataFile>.private` as profile to `{since, pts}`,
where `pts` contains timestamp and total pairs. The file is outside the web
root. A confirmed withdrawal or changed consent interval removes the old
series and synchronously replaces the file or removes the empty file, even
when the score and timestamp repeat. A notification invalidates pending
samples and reads. The host must deliver withdrawals promptly. A missed
notification is detected on the next authoritative check. If that check is
unavailable, reads hide the curve and the file may retain it until confirmation
or expiry. Neither a score nor a missing anonymous identifier is used to match
someone across days.

Each request checks the current session and authorization independently.
A failed feed refresh or feed older than the greater of two sampling intervals
and two hours also suppresses reads. The rolling limit is 30 days or the
shorter configured interval. Expiry runs on startup, reads, sampling and a
timer. While the process is stopped, physical cleanup waits for restart.

## HTTP surface

| GET route | Response |
| --- | --- |
| `/api/bootstrap`, `/api/history` | Aggregates and public sampling metadata. Optional `days` up to 30. |
| `/api/meta`, `/api/health` | Service and sampling state only. |
| `/api/curves` | Current owner only. Optional `days`. Returns `{ok:true, curve:{pts}}` or a null curve. No names or identifiers. |
| `/api/contributors` | 410. The raw-feed proxy is retired. |
| `/api/leftmarks`, `/api/logline`, `/api/engine-events` | Local display settings and release metadata. |

The curve route rejects selectors with 400, requires a session (401), and
returns 503 when it cannot confirm access or freshness. Its responses use
`private, no-store` without cross-origin sharing. The public listener accepts
GET, HEAD and allowed preflight requests. No import, export, backup or deletion
endpoint is provided. The service refuses v3/v4 archives and never reads the
old browser caches. Existing copies and third-party downloads require separate
handling. Permanent closed rankings belong to WFSim.
