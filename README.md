# Sim.DCStat

WFSim contributor statistics by **kenan**. This review service shows site-wide
points, hourly changes, participant counts and grouped distributions. It uses
Node built-ins. See [WFSim #46](https://github.com/magenie33/wfsim/issues/46)
and the data flow in [English](DATA-FLOW.md) or [中文](DATA-FLOW.zh.md).

## Review offline

From the repository root on Node 22 or newer, run the checks and start the
demo with the bundled synthetic data.

```sh
node --test "server/tests/*.test.mjs"
DC_DEMO=1 DC_BASE_PATH=/stats node server/server.js
```

In PowerShell use the following commands.

```powershell
$env:DC_DEMO = '1'
$env:DC_BASE_PATH = '/stats'
node server/server.js
```

Open <http://127.0.0.1:40111/stats/>. Omit `DC_BASE_PATH` to use the root.
The demo uses only `server/data/sample.json`, which contains 720 hourly
aggregates. It skips networking, logging to disk and the lock file. Rebuild
the sample with `node server/tools/make-sample.mjs`.

## Review boundary

This draft follows [option B in the design discussion](https://github.com/magenie33/wfsim/issues/46#issuecomment-7877860892).
WFSim owns all account-specific views. This site consumes a single public
aggregate per refresh. No WFSim account, credentials, consent handling or
callback is needed. The retired curves and leaderboard routes return 410.
The release poller and engine event route are disabled.

**No live aggregate feed is assumed.** Without an explicitly configured
source the service stays offline. The old `DC_UPSTREAM` variable and
`upstream` setting are ignored. The publisher should merge small
populations before publication using the [proposed format](DATA-FLOW.md).
The minimum of five people per nonempty band is a review default.
The dashboard shows the number and percentage of contributors in each band.

The HTTP service serves only `site/overview.html`, `overview.js` and
`overview.css`. Keep legacy standalone assets and historical repair tools
outside this deployment. Use a clean data path. Older v3/v4 archives are
refused. Operators should retire legacy private files, caches, exports and
backups separately.

## Configuration

`server/config.js` reads an optional JSON file (`DC_CONFIG` or `--config`)
and environment overrides. See [config.example.json](server/config.example.json).
The defaults below apply outside demo mode.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DC_HOST`, `DC_PORT` | `127.0.0.1`, `40111` | HTTP listener |
| `DC_BASE_PATH` | empty | Optional same-origin mount, e.g. `/stats` |
| `DC_DATA` | `server/data/dc-data.json` | Aggregate file outside the web root |
| `DC_LOG` | `server/data/server.log` | Runtime log |
| `DC_AGGREGATE_URL` | unset | Dedicated public HTTPS snapshot, up to 4 KiB, no credentials, query or redirects |
| `DC_SAMPLE_MS` | 3600000 | Public sampling interval, at least 60 seconds |
| `DC_DEMO` | unset | `1` or `true` forces the offline fixture |

Keep the aggregate archive outside the web root. Use one writer per data
directory. Run `node server/tools/dc.js status` to check it. Stop the service
before local maintenance (`sample`, `marks`, `logline`, `reset`). Reset clears
the public history. The 30-day retention period applies to the aggregates.
Operator ownership and a publication contract still need agreement before deployment.

## License

AGPL-3.0. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
