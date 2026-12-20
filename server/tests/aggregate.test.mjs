// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { loadConfig } from '../config.js';
import { createServer } from '../server.js';
import core from '../core.js';

const hour = 3600e3;
const now = Date.now();
const source = 'https://example.invalid/public-stats.json';
const row = { t: now - 60000, n: 160, g: { t: 7425697205 }, bins: [18, 36, 103, 3] };
const merged = { ...row, bins: [18, 36, 106], bounds: [1e6, 1e7] };
const fetchLocal = globalThis.fetch;

function fixture(t, aggregateUrl = source) {
    const dir = mkdtempSync(join(tmpdir(), 'dc-aggregate-'));
    const dataFile = join(dir, 'data.json');
    const config = { dataFile, logFile: join(dir, 'log'), aggregateUrl, basePath: '/stats' };
    core.configure(config);
    core.loadState();
    t.after(() => {
        core.stop();
        rmSync(dir, { recursive: true, force: true });
    });
    return { dir, dataFile, config, stored: () => JSON.parse(readFileSync(dataFile, 'utf8')) };
}

async function serve(t, config) {
    const server = createServer(config);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    assert.equal(server.withdraw, undefined);
    assert.equal(core.readCurve, undefined);
    return (route, opts) => fetchLocal('http://127.0.0.1:' + server.address().port + '/stats/' + route, opts);
}

test('a legacy config and environment cannot reactivate the old source or personal storage', async t => {
    const { dir } = fixture(t, '');
    const configFile = join(dir, 'legacy.json');
    writeFileSync(configFile, JSON.stringify({ upstream: source, curveKeepDays: 7 }));
    const cfg = loadConfig({ DC_CONFIG: configFile, DC_UPSTREAM: source, DC_CURVE_KEEP_DAYS: '7' });
    assert.equal(cfg.aggregateUrl, '');
    assert.equal(cfg.curveKeepDays, undefined);
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
    core.start();
    await assert.rejects(core.sampleOnce(), /not configured/);
    assert.equal(fetch.mock.callCount(), 0);
    assert.deepEqual(readdirSync(dir), ['legacy.json']);
});

test('known raw endpoints, embedded credentials, queries and non-HTTPS fail before fetch', async t => {
    const { config } = fixture(t);
    const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
    for (const url of ['http://example.invalid/data', 'https://example.invalid/stats/contributors.json',
        'https://example.invalid/api/contributors', source + '?profile=123', 'https://user@example.invalid/']) {
        core.configure({ ...config, aggregateUrl: url });
        await assert.rejects(core.sampleOnce(), /public HTTPS/);
    }
    assert.equal(fetch.mock.callCount(), 0);
});

test('only a projected aggregate survives polling, a disk restart, and all historical routes', async t => {
    const { config, dir, stored } = fixture(t);
    const poll = t.mock.method(globalThis, 'fetch', async (url, opts) => {
        assert.equal(url.href, source);
        assert.equal(opts.credentials, 'omit');
        assert.equal(opts.redirect, 'error');
        assert.deepEqual(opts.headers, { accept: 'application/json' });
        return Response.json(row);
    });
    assert.deepEqual(await core.sampleOnce(), { added: true });
    assert.deepEqual(stored().entries, [merged]);
    assert.deepEqual(readdirSync(dir), ['data.json']);
    const get = await serve(t, config);
    for (const route of ['api/bootstrap', 'api/history?days=30', 'api/history?days=1&thin=1']) {
        const response = await get(route, { headers: { cookie: 'wfsim_session=ignored' } });
        const body = await response.json();
        assert.deepEqual(body.entries, [merged]);
        assert.equal(body.meta.minGroup, 5);
        assert.equal(body.meta.stale, false);
        assert.doesNotMatch(JSON.stringify(body), /name|profile|ignored|curve|members|rankings/i);
    }
    assert.equal(poll.mock.callCount(), 1);
});

test('retired routes return no rows even with account selectors or a signed-in cookie', async t => {
    const { config } = fixture(t);
    const get = await serve(t, config);
    for (const route of ['api/contributors', 'api/curves', 'api/curves?profile=test', 'api/curves?name=test']) {
        const res = await get(route, { headers: { cookie: 'wfsim_session=ignored' } });
        assert.equal(res.status, 410);
        assert.deepEqual(await res.json(), { ok: false });
    }
    for (const route of ['api/withdraw', 'api/account/ledger', 'shim.js', 'vendor/wfsim-userscript.js']) {
        assert.equal((await get(route)).status, 404);
    }
    assert.equal((await get('api/withdraw', { method: 'POST' })).status, 405);
    assert.equal((await get('api/bootstrap', { method: 'HEAD' })).status, 200);
});

test('rejecting a raw feed never copies the response to disk or the API', async t => {
    const { config, dataFile, stored } = fixture(t);
    core.recordSnapshot(row);
    const get = await serve(t, config);
    t.mock.method(globalThis, 'fetch', async () => Response.json({
        ...row, rankings: { all: [{ key: 'canary', points: 7821 }] }
    }));
    await assert.rejects(core.sampleOnce(), /aggregate sample unavailable/);
    assert.equal(core.feedStale(), true);
    assert.deepEqual(stored().entries, [merged]);
    assert.doesNotMatch(readFileSync(dataFile, 'utf8'), /canary|rankings/);
    const body = await (await get('api/bootstrap')).json();
    assert.equal(body.meta.stale, true);
    assert.deepEqual(body.entries, [merged]);
    assert.doesNotMatch(JSON.stringify(body), /canary|rankings/);
});

test('a failed sample recovers without duplicate or alternate breakdowns at one timestamp', async t => {
    const { stored } = fixture(t);
    core.recordSnapshot(row);
    let reply = new Response('error', { status: 503 });
    t.mock.method(globalThis, 'fetch', async () => reply);
    await assert.rejects(core.sampleOnce());
    assert(core.feedStale());
    reply = Response.json({ ...row, bins: [18, 36, 81, 25] });
    assert.deepEqual(await core.sampleOnce(), { added: false });
    assert.equal(core.feedStale(), false);
    assert.deepEqual(stored().entries, [merged]);
    reply = Response.json({ ...row, t: now });
    assert.deepEqual(await core.sampleOnce(), { added: true });
    assert.equal(stored().entries.length, 2);
});

test('stale, future, zero and tiny inputs cannot add misleading points', t => {
    const { dir } = fixture(t);
    for (const when of [now - 2 * hour, now + 1]) {
        assert.throws(() => core.recordSnapshot({ ...row, t: when }, now), /stale or future/);
    }
    assert.throws(() => core.recordSnapshot({ ...row, g: { t: 0 } }), /invalid aggregate/);
    assert.deepEqual(core.recordSnapshot({ t: now, n: 3, g: row.g }), { added: false, skipped: 'small' });
    assert.deepEqual(readdirSync(dir), []);
    assert.equal(core.state.entries.length, 0);
});

test('expired data is retired on restart and legacy private files stay untouched', t => {
    const { dataFile, stored } = fixture(t);
    writeFileSync(dataFile + '.private', 'not valid JSON');
    writeFileSync(dataFile, JSON.stringify({ v: 5, entries: [{ ...row, t: now - 30 * 24 * hour }, row] }));
    core.loadState();
    assert.deepEqual(stored().entries, [merged]);
    core.resetHistory();
    assert.deepEqual(stored().entries, []);
    assert.equal(readFileSync(dataFile + '.private', 'utf8'), 'not valid JSON');
});

test('rejects legacy archives, rows with extra identity fields and unordered data', t => {
    const { dataFile } = fixture(t);
    for (const raw of [{ v: 4, entries: [] }, { v: 5, entries: [{ ...row, p: [1] }] },
        { v: 5, entries: [row, row] }]) {
        writeFileSync(dataFile, JSON.stringify(raw));
        assert.throws(() => core.loadState());
        assert.equal(core.state.entries.length, 0);
    }
});

test('invalid media types, oversized documents and parse failures never replace the last good row', async t => {
    const { stored } = fixture(t);
    core.recordSnapshot(row);
    const responses = [
        new Response(JSON.stringify(row), { headers: { 'content-type': 'application/json-patch+json' } }),
        new Response(' '.repeat(4097) + JSON.stringify(row), { headers: { 'content-type': 'application/json' } }),
        new Response('{', { headers: { 'content-type': 'application/json' } })
    ];
    t.mock.method(globalThis, 'fetch', async () => responses.shift());
    while (responses.length) {
        await assert.rejects(core.sampleOnce(), /aggregate sample unavailable/);
        assert.deepEqual(stored().entries, [merged]);
    }
});

test('shutting down a pending poll cannot write to a newly configured instance', async t => {
    const { config, dir } = fixture(t);
    const request = Promise.withResolvers();
    let signal;
    t.mock.method(globalThis, 'fetch', (_, options) => {
        signal = options.signal;
        return request.promise;
    });
    core.start();
    assert(!signal.aborted);
    core.configure({ ...config, aggregateUrl: '' });
    assert(signal.aborted);
    request.resolve(Response.json(row));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(core.state.entries.length, 0);
    assert.deepEqual(readdirSync(dir), []);
});
