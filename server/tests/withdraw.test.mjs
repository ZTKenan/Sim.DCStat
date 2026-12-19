// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../server.js';
import core from '../core.js';

const HOUR = 3600e3;
const start = Date.now() - 90 * 60e3;
const alice = { profile: 'abc', name: 'Alice', key: 'rotating-A', points: 437815, curve: true };
const bob = { profile: 'def', name: 'Bob', key: 'rotating-B', points: 349112, curve: true };
const anonymous = { key: 'temporary', points: 61315 };
const others = [anonymous, { key: 'one', points: 15 }, { key: 'two', points: 25 },
    { key: 'three', points: 10 }, { key: 'four', points: 11 }];
const grant = { named: true, curve: true, since: start - HOUR };

async function fixture(t, { standalone = false } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'dc-review-'));
    const dataFile = join(dir, 'aggregate.json'), store = dataFile + '.private';
    const grants = new Map([['abc', grant], ['def', grant]]);
    const authority = {
        session: async token => new Map([['session-a', 'abc'], ['session-b', 'def']]).get(token),
        current: async ids => new Map(ids.map(id => [id, grants.get(id)]))
    };
    let server, base;
    const stop = async () => {
        if (!server?.listening) return;
        server.close();
        await once(server, 'close');
    };
    t.after(async () => {
        await stop();
        rmSync(dir, { recursive: true, force: true });
    });
    const restart = async () => {
        await stop();
        server = createServer({ dataFile, logFile: join(dir, 'log'), basePath: '/stats' },
            standalone ? undefined : authority);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        base = 'http://127.0.0.1:' + server.address().port + '/stats/';
    };
    await restart();
    const request = (path, token, options = {}) => fetch(base + path, {
        ...options, headers: { ...(token && { cookie: 'wfsim_session=' + token }), ...options.headers }
    });
    const curve = async (token = 'session-a') => {
        const res = await request('api/curves', token);
        assert.equal(res.headers.get('cache-control'), 'private, no-store');
        const body = await res.json();
        return { status: res.status, curve: body.curve };
    };
    const sample = (rows, time = start, background = others) =>
        core.recordSnapshot(core.buildSnapshot({ at: new Date(time).toISOString(),
            rankings: { all: [...rows, ...background] } }));
    return { grants, authority, dataFile, store, request, curve, sample, restart,
        withdraw: id => server.withdraw(id), files: () => readdirSync(dir) };
}

test('the session selects exactly one curve and cannot be replaced by a public selector', async t => {
    const f = await fixture(t);
    await f.sample([alice, bob]);
    assert.deepEqual(await f.curve(), { status: 200, curve: { pts: [[start, alice.points]] } });
    assert.deepEqual(await f.curve('session-b'), { status: 200, curve: { pts: [[start, bob.points]] } });
    for (const path of ['api/curves?name=Alice', 'api/curves?profile=abc', 'api/curves?key=p:abc']) {
        const res = await f.request(path, 'session-b');
        assert.equal(res.status, 400);
        assert.deepEqual(await res.json(), { ok: false, curve: null });
    }
    const guessed = await f.request('api/curves', null, { headers: { 'x-profile': 'abc' } });
    assert.equal(guessed.status, 401);
    assert.deepEqual(await f.curve('expired'), { status: 401, curve: null });
    const head = await f.request('api/curves', 'session-a', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    const cross = await f.request('api/curves', 'session-a', { headers: { origin: 'https://wfsim.app' } });
    assert.equal(cross.headers.get('access-control-allow-origin'), null);
});

test('raw rows and identifiers stay out of the public file and every public history path', async t => {
    const f = await fixture(t);
    await f.sample([alice, { ...bob, curve: false }]);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(f.store)).curves), ['abc']);
    assert.doesNotMatch(readFileSync(f.store, 'utf8'), /Alice|Bob|rotating|temporary|\b349112\b|\b61315\b/);
    const data = JSON.parse(readFileSync(f.dataFile));
    assert.equal(data.v, 5);
    const privateFields = /abc|def|Alice|Bob|rotating|temporary|\b437815\b|\b349112\b|\b61315\b|"(names|idMap|profiles|curves|members|i|p|w|r)"/;
    assert.doesNotMatch(JSON.stringify(data), privateFields);
    for (const path of ['api/bootstrap', 'api/history?days=0', 'api/history?thin=1', 'api/meta', 'api/contributors']) {
        const res = await f.request(path, 'session-a');
        assert.equal(res.status, path === 'api/contributors' ? 410 : 200);
        assert.doesNotMatch(await res.text(), privateFields);
    }
    assert.equal((await f.request('api/withdraw', 'session-a', { method: 'POST' })).status, 405);
    assert.equal((await f.request('shim.js')).status, 404);
    assert.equal((await f.request('vendor/wfsim-userscript.js')).status, 404);
});

test('unchanged total, timestamp and score still commit withdrawal before a restart', async t => {
    const f = await fixture(t);
    await f.sample([alice]);
    f.grants.set('abc', { ...grant, curve: false });
    const result = await f.sample([{ ...alice, curve: false }]);
    assert.equal(result.added, false);
    assert.equal(result.curvePoints, 0);
    assert.deepEqual(f.files(), ['aggregate.json']);
    await f.restart();
    f.grants.set('abc', { ...grant, since: start + 1 });
    assert.deepEqual(await f.curve(), { status: 200, curve: null });
    await f.sample([alice], start + HOUR);
    assert.deepEqual((await f.curve()).curve.pts, [[start + HOUR, alice.points]]);
});

test('loss of consent service hides immediately, recovery and withdrawal are checked on read', async t => {
    const f = await fixture(t);
    await f.sample([alice]);
    const current = f.authority.current;
    f.authority.current = async () => { throw new Error('unreachable'); };
    assert.equal(core.feedStale(), false);
    assert.deepEqual(await f.curve(), { status: 503, curve: null });
    f.authority.current = current;
    assert.deepEqual((await f.curve()).curve.pts, [[start, alice.points]]);
    f.grants.delete('abc');
    assert.deepEqual(await f.curve(), { status: 503, curve: null });
    assert(existsSync(f.store));
    f.grants.set('abc', { ...grant, curve: false });
    assert.deepEqual(await f.curve(), { status: 200, curve: null });
    assert(!existsSync(f.store));
});

test('dropping out pauses sampling, anonymity without a profile clears confirmed history', async t => {
    const f = await fixture(t);
    await f.sample([alice]);
    await f.sample([], start + 1000);
    assert.deepEqual((await f.curve()).curve.pts, [[start, alice.points]]);
    f.grants.set('abc', { ...grant, named: false });
    await f.sample([{ key: 'new-key', points: alice.points }], start + HOUR);
    assert(!existsSync(f.store));
    assert.doesNotMatch(readFileSync(f.dataFile, 'utf8'), /new-key|Alice|abc/);
});

test('reopening between samples cannot restore the old interval or backfill cached scores', async t => {
    const f = await fixture(t);
    await f.sample([alice]);
    f.grants.set('abc', { ...grant, since: start + 60000 });
    await f.sample([alice], start + 1000);
    assert.deepEqual(await f.curve(), { status: 200, curve: null });
    await f.sample([alice], start + HOUR);
    assert.deepEqual((await f.curve()).curve.pts, [[start + HOUR, alice.points]]);
});

test('a withdrawal notification fences an in-flight sample and survives restart', async t => {
    const f = await fixture(t);
    await f.sample([alice]);
    const current = f.authority.current;
    const pending = Promise.withResolvers();
    f.authority.current = () => pending.promise;
    const sample = f.sample([alice], start + HOUR);
    f.withdraw('abc');
    pending.resolve(new Map([['abc', grant]]));
    await sample;
    assert(!existsSync(f.store));
    f.authority.current = current;
    await f.restart();
    assert.equal((await f.curve()).curve, null);
});

test('a zero feed hides activity and cannot append a fake point', async t => {
    const f = await fixture(t);
    await f.sample([alice]);
    assert.throws(() => core.buildSnapshot({ rankings: { all: [] } }), /rankings.all/);
    await f.sample([{ ...alice, points: 0 }], start + 1000, []);
    assert.deepEqual(await f.curve(), { status: 503, curve: null });
    await f.sample([alice], start + HOUR);
    assert.deepEqual((await f.curve()).curve.pts, [[start, alice.points], [start + HOUR, alice.points]]);
});

test('a pending owner read cannot return a withdrawn curve', async t => {
    const f = await fixture(t);
    await f.sample([alice, bob]);
    const ready = Promise.withResolvers(), pending = Promise.withResolvers();
    f.authority.current = () => { ready.resolve(); return pending.promise; };
    const response = f.curve();
    await ready.promise;
    f.withdraw(alice.profile);
    pending.resolve(new Map([['abc', grant]]));
    assert.deepEqual(await response, { status: 503, curve: null });
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(f.store)).curves), ['def']);
});

test('a hung authorization times out without exposing the previously authorized series', async t => {
    const f = await fixture(t);
    await f.sample([alice]);
    let aborted = false;
    f.authority.current = (_, signal) => new Promise(() => {
        signal.addEventListener('abort', () => { aborted = true; });
    });
    assert.deepEqual(await f.curve(), { status: 503, curve: null });
    assert(aborted);
});

test('authorization outages skip private samples while the aggregate continues', async t => {
    const f = await fixture(t);
    const current = f.authority.current;
    f.authority.current = async () => { throw new Error('unavailable'); };
    assert((await f.sample([alice])).added);
    f.authority.current = current;
    assert.equal((await f.sample([alice])).curvePoints, 0);
    assert.equal((await f.curve()).curve, null);
    await f.sample([alice], start + HOUR);
    await f.sample([alice], start + HOUR + 60000);
    assert.deepEqual((await f.curve()).curve.pts, [[start + HOUR, alice.points]]);
    await f.restart();
    assert.deepEqual((await f.curve()).curve.pts, [[start + HOUR, alice.points]]);
});

test('an unconfigured host never collects personal histories', async t => {
    const f = await fixture(t, { standalone: true });
    await f.sample([alice]);
    assert.deepEqual(await f.curve(), { status: 503, curve: null });
    assert(!existsSync(f.store));
});

test('retention cleans the private file even when no new sample arrives', async t => {
    const f = await fixture(t);
    await f.sample([alice]);
    core.compact(start + 30 * 86400e3);
    assert(!existsSync(f.store));
    assert.equal(core.state.entries.length, 0);
});

test('a legacy archive is refused without loading it into the public API', async t => {
    const f = await fixture(t);
    writeFileSync(f.dataFile, JSON.stringify({ v: 4, entries: [], names: { 1: 'old' } }));
    assert.throws(() => core.loadState(), /legacy/i);
});
