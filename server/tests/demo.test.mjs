// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readdirSync, rmSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { loadConfig } from '../config.js';
import { createServer } from '../server.js';
import core from '../core.js';

test('mounted demo uses the aggregate fixture only, with no proxy, writes, or tracking assets', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-demo-'));
    const config = loadConfig({
        DC_DEMO: '1', DC_BASE_PATH: '/stats', DC_LOG: join(dir, 'log'), DC_DATA: join(dir, 'real.json'),
        DC_CONFIG: join(dir, 'unused.json')
    });
    const before = readFileSync(config.dataFile);
    const network = t.mock.method(https, 'get', () => { throw new Error('unexpected network'); });
    const server = createServer(config);
    t.after(async () => {
        server.close();
        await once(server, 'close');
        rmSync(dir, { recursive: true, force: true });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    core.start();
    const get = (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options);
    assert.equal((await get('/api/history')).status, 404);
    assert.equal((await get('/stats', { redirect: 'manual' })).headers.get('location'), '/stats/');
    const page = await (await get('/stats/')).text();
    assert.match(page, /src="overview.js"/);
    assert.doesNotMatch(page, /shim.js|userscript|iframe/);
    const js = await (await get('/stats/overview.js')).text();
    assert.doesNotMatch(js, /localStorage|sessionStorage|api\/curves|contributors\.json/);
    assert.equal((await get('/stats/api/contributors')).status, 410);
    assert.equal((await get('/stats/api/engine-events')).status, 200);
    assert.equal((await get('/stats/api/curves')).status, 401);
    assert.equal((await get('/stats/api/reset', { method: 'POST' })).status, 405);
    const { meta, entries } = await (await get('/stats/api/bootstrap')).json();
    assert(meta.demo && !meta.stale);
    assert.equal(entries.length, 720);
    assert.equal((await (await get('/stats/api/history?days=1')).json()).entries.length, 24);
    for (const row of entries) {
        assert.deepEqual(Object.keys(row), ['t', 'n', 'g', 'bins']);
        assert.deepEqual(Object.keys(row.g), ['t']);
        assert.equal(row.bins.reduce((sum, n) => sum + n, 0), row.n);
    }
    assert.deepEqual(readFileSync(config.dataFile), before);
    assert.deepEqual(readdirSync(dir), []);
    assert.equal(network.mock.callCount(), 0);
});
