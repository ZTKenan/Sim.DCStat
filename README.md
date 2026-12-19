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
The demo reads only `server/data/sample.json`, a reproducible set of 720
hourly aggregates. It skips the upstream, engine polling, private store, log
and lock file. Rebuild the fixture with `node server/tools/make-sample.mjs`.

The page uses `site/overview.html`, `overview.js` and `overview.css`.
The Node server allowlists these three assets. Use it to serve the mount
as a whole. Serving the entire `site/` directory would expose the separate
standalone renderer and its historical caching behavior.

To exercise WFSim's own session verifier against synthetic accounts, use a
local checkout with the `scripts/pg` dependencies available. The check creates
an in-memory accounts database and simulates only the proposed curve consent.

```sh
npm ci --prefix ../wfsim/scripts/pg --ignore-scripts
node server/tools/check-wfsim.mjs ../wfsim
```

## Review boundary

- The public dashboard reads only aggregate JSON. The former raw-feed proxy
  returns 410. HTTP writes return 405.
- The standalone entry point has no WFSim authority. Personal recording and
  reads require an in-process host that verifies WFSim sessions and current
  consent. The offline tests use a synthetic host. Real user data, credentials
  and a production adapter are outside this review copy.
- Start with a **new data path**. This version refuses v3 and v4. An operator
  must retire old archives, temporary files, caches and exports separately.
  Never migrate or restore personal histories from them.
- Confirm hosting, the session and consent contract, withdrawal delivery,
  deletion handling and on-call ownership before connecting a live service.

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
| `DC_UPSTREAM` | WFSim public feed | Source for aggregate samples |
| `DC_SAMPLE_MS` | 3600000 | Public sampling interval, at least 60 seconds |
| `DC_CURVE_KEEP_DAYS` | 30 | Private retention, clamped to 1–30 days |
| `DC_ENGINE_URL`, `DC_ENGINE_POLL_MS` | WFSim release JSON, 300000 | Standalone release metadata |
| `DC_DEMO` | unset | `1` or `true` forces the offline fixture |

The private file uses the aggregate path with `.private` appended. Keep both
paths outside any static file server and exclude private history and temporary
files from backups. Give only the service account access. Use one writer per
data directory. Run `node server/tools/dc.js status` to inspect aggregate
status. Stop the service before local maintenance (`sample`, `marks`,
`logline`, `reset`). Reset also clears private data. The legacy repair and
identity-merging tools target older formats and must stay out of a v5 deployment.

## License

AGPL-3.0. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
