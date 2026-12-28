// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {createOwnerData} = require('./owner-data');
const TOKEN = 'wfsim_pat_TEST_SECRET_should_never_be_stored';
const NOW0 = Date.UTC(2026, 11, 27, 10, 13, 0);
function tmpFile() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-owner-data-')); return path.join(d, 'owner-data.json'); }
function makeApi(overrides) {
    const calls = [];
    const api = async (url, init) => {
        calls.push({url, auth: init.headers.Authorization});
        const p = new URL(url).pathname;
        const ov = overrides && overrides[p];
        if (ov) return new Response(JSON.stringify(ov.body), {status: ov.status || 200, headers: {'content-type': 'application/json'}});
        if (p === '/api/v1/me') return new Response(JSON.stringify({ok:true, sub:'opaque-subject-1', username:'alice', display_name:'Alice', named:true, profile:'profile-alice'}), {status:200});
        if (p === '/api/v1/contribution/ledger') return new Response(JSON.stringify({ok:true, hours:[{hour:'2026-12-27T08', id:'dev1', points:100},{hour:'2026-12-27T08', id:'dev2', points:20},{hour:'2026-12-27T09', id:'dev1', points:30}]}), {status:200});
        if (p === '/api/v1/contribution') return new Response(JSON.stringify({ok:true, points:600}), {status:200});
        throw new Error('unexpected upstream call ' + url);
    };
    api.calls = calls;
    return api;
}
function make(overrides, nowRef) {
    const file = tmpFile();
    const api = makeApi(overrides);
    const store = createOwnerData({file, fetch:api, now:() => nowRef.t, apiBase:'https://official.test', upstreamTimeoutMs:1000});
    return {file, api, store, nowRef};
}
test('import merges hourly totals privately, sums devices, and never persists tokens or device ids', async () => {
    const nowRef = {t:NOW0}; const {file, api, store} = make({}, nowRef);
    const r = await store.importData('Bearer ' + TOKEN);
    assert.equal(r.status, 200); assert.equal(r.body.ok, true);
    assert.equal(r.body.info.visible, false); assert.equal(r.body.info.hours, 2); assert.equal(r.body.info.points, 150);
    assert.equal(store.listPublic().length, 0, 'import must stay private');
    assert.equal(r.body.manageToken.startsWith('wfsim_dc_owner_'), true);
    const disk = fs.readFileSync(file, 'utf8');
    for (const forbidden of [TOKEN, 'opaque-subject-1', 'dev1', 'dev2', r.body.manageToken]) assert.equal(disk.includes(forbidden), false, 'stored file leaked ' + forbidden);
    assert.equal(api.calls.some(c => c.auth !== 'Bearer ' + TOKEN), false);
});
test('publish is an explicit separate choice, exposes hourly totals only, and unpublish hides them', async () => {
    const nowRef = {t:NOW0}; const {store} = make({}, nowRef);
    await store.importData('Bearer ' + TOKEN);
    const pub = await store.publish('Bearer ' + TOKEN);
    assert.equal(pub.status, 200); assert.equal(pub.body.info.visible, true);
    const list = store.listPublic();
    assert.equal(list.length, 1); assert.equal(list[0].named, true); assert.deepEqual(list[0].hours.map(h => h.hour), ['2026-12-27T08', '2026-12-27T09']);
    for (const k of ['ownerKeys', 'manageHash', 'token', 'devices', 'sub', 'hours2']) assert.equal(k in list[0], false, k + ' leaked');
    const off = await store.unpublish('Bearer ' + TOKEN);
    assert.equal(off.status, 200); assert.equal(off.body.info.visible, false); assert.equal(store.listPublic().length, 0);
    assert.equal(store._records().length, 1, 'unpublish keeps a private copy');
    const again = await store.unpublish(undefined, off.body.info && pub.body.manageToken);
    assert.equal(again.status, 200);
});
test('a manage capability can withdraw or unpublish after the official token is gone, and withdrawal deletes the record', async () => {
    const nowRef = {t:NOW0}; const {file, store} = make({}, nowRef);
    const imp = await store.importData('Bearer ' + TOKEN);
    const off = await store.unpublish(undefined, imp.body.manageToken);
    assert.equal(off.status, 200);
    assert.equal((await store.withdraw(undefined, imp.body.manageToken)).body.removed, true);
    assert.equal(store._records().length, 0);
    assert.equal(fs.readFileSync(file, 'utf8').includes(imp.body.info.id), false);
    assert.equal((await store.withdraw(undefined, 'wrong')).status, 401);
});
test('anonymous import is keyed only by a hash of the token and is labelled 未具名 when public', async () => {
    const nowRef = {t:NOW0}; const {store} = make({'/api/v1/me': {status:403, body:{ok:false, reason:'insufficient_scope'}}}, nowRef);
    const r = await store.importData('Bearer ' + TOKEN);
    assert.equal(r.status, 200); assert.equal(r.body.info.named, false); assert.equal(r.body.info.label, '未具名');
    await store.publish('Bearer ' + TOKEN);
    assert.equal(store.listPublic()[0].name, undefined); assert.equal(store.listPublic()[0].named, false);
    assert.equal(fs.readFileSync(store._file, 'utf8').includes(TOKEN), false);
});
test('missing contribution scope, invalid token and upstream outage change nothing', async () => {
    for (const [ov, expected, label] of [
        [{'/api/v1/contribution/ledger': {status:403, body:{ok:false}}}, 'contribution_required', 'ledger403'],
        [{'/api/v1/me': {status:401, body:{ok:false}}}, 'invalid_token', 'me401'],
        [{'/api/v1/contribution/ledger': {status:429, body:{}}}, 'upstream_busy', '429'],
        [{'/api/v1/contribution/ledger': {status:503, body:{}}}, 'upstream_unavailable', '503'],
        [{'/api/v1/contribution/ledger': {status:200, body:{ok:true, hours:'broken'}}}, 'upstream_invalid_ledger', 'badshape']
    ]) {
        const nowRef = {t:NOW0}; const {file, store} = make(ov, nowRef);
        const r = await store.importData('Bearer ' + TOKEN);
        assert.equal(r.body.ok, false, label); assert.equal(r.body.error, expected, label);
        assert.equal(store._records().length, 0, label); assert.equal(fs.existsSync(file), false, label);
    }
    const {store} = make({}, {t:NOW0});
    assert.equal((await store.importData('')).body.error, 'missing_token');
    assert.equal((await store.importData('Basic abc')).body.error, 'missing_token');
});
test('opt-out requires identity, removes the owner record, and blocks future recording by profile or username', async () => {
    const nowRef = {t:NOW0}; const {store} = make({}, nowRef);
    await store.publish('Bearer ' + TOKEN);
    assert.equal(store.isBlocked({name:'Alice', profile:'profile-alice'}), false);
    const out = await store.optOut('Bearer ' + TOKEN);
    assert.equal(out.status, 200); assert.equal(out.body.blocked, true);
    assert.equal(store._records().length, 0);
    assert.equal(store.listPublic().length, 0);
    assert.equal(store.isBlocked({name:'Alice'}), true, 'display name blocks');
    assert.equal(store.isBlocked({name:'x', profile:'profile-alice'}), true, 'profile blocks');
    assert.equal(store.isBlocked({name:'bob', profile:'profile-bob'}), false);
    const after = await store.importData('Bearer ' + TOKEN);
    assert.equal(after.status, 403); assert.equal(after.body.error, 'tracking_refused');
    const anonStore = createOwnerData({file: tmpFile(), fetch: makeApi({'/api/v1/me': {status:403, body:{ok:false}}}), apiBase:'https://official.test'});
    assert.equal((await anonStore.optOut('Bearer ' + TOKEN)).body.error, 'identity_required');
});
test('status reports the private/public state and expiry removes stale records', async () => {
    const nowRef = {t:NOW0}; const {store} = make({}, nowRef);
    let st = await store.status('Bearer ' + TOKEN);
    assert.equal(st.status, 200); assert.equal(st.body.owner, null); assert.equal(st.body.blocked, false);
    await store.importData('Bearer ' + TOKEN);
    st = await store.status('Bearer ' + TOKEN);
    assert.equal(st.body.owner.visible, false); assert.equal(st.body.owner.hours, 2);
    nowRef.t = NOW0 + 31 * 86400e3;
    st = await store.status('Bearer ' + TOKEN);
    assert.equal(st.body.owner, null);
    assert.equal(store._records().length, 0);
});
test('records from one account cannot be managed by another account', async () => {
    const nowRef = {t:NOW0}; const {store} = make({}, nowRef);
    const a = await store.publish('Bearer ' + TOKEN);
    assert.ok(a.body.ok);
    const other = await store.unpublish(undefined, 'wfsim_dc_owner_not-the-token');
    assert.equal(other.status, 401);
    assert.equal(store.listPublic().length, 1);
});
