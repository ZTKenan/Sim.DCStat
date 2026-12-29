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
test('anonymous import is keyed only by a hash of the token and is labelled 匿名 when public', async () => {
    const nowRef = {t:NOW0}; const {store} = make({'/api/v1/me': {status:200, body:{ok:true, sub:'anon-subject-1', username:'alice', display_name:null, named:false, profile:null}}}, nowRef);
    const r = await store.importData('Bearer ' + TOKEN);
    assert.equal(r.status, 200); assert.equal(r.body.info.named, false); assert.equal(r.body.info.label, '匿名');
    await store.publish('Bearer ' + TOKEN);
    assert.equal(store.listPublic()[0].name, undefined); assert.equal(store.listPublic()[0].named, false);
    assert.equal(fs.readFileSync(store._file, 'utf8').includes(TOKEN), false);
});
test('only identity scope cannot read the ledger or publish, and reports named status from /me', async () => {
    const nowRef = {t:NOW0}; const {store} = make({'/api/v1/contribution/ledger': {status:403, body:{ok:false}}, '/api/v1/contribution': {status:403, body:{ok:false}}}, nowRef);
    const st = await store.status('Bearer ' + TOKEN);
    assert.equal(st.status, 200); assert.equal(st.body.identityScope, true); assert.equal(st.body.named, true); assert.equal(st.body.blocked, false);
    const r = await store.publish('Bearer ' + TOKEN);
    assert.equal(r.status, 403); assert.equal(r.body.error, 'contribution_required');
    assert.equal(store._records().length, 0);
});
test('only contribution scope cannot identify or publish', async () => {
    const nowRef = {t:NOW0}; const {store} = make({'/api/v1/me': {status:403, body:{ok:false, reason:'insufficient_scope'}}}, nowRef);
    const st = await store.status('Bearer ' + TOKEN);
    assert.equal(st.status, 200); assert.equal(st.body.identityScope, false); assert.equal(st.body.owner, null);
    const r = await store.publish('Bearer ' + TOKEN);
    assert.equal(r.status, 403); assert.equal(r.body.error, 'identity_required');
    assert.equal(store._records().length, 0);
});
test('anonymous opt-out is not applicable, while a named opt-out can be cancelled and recording resumes', async () => {
    const nowRef = {t:NOW0}; const anon = make({'/api/v1/me': {status:200, body:{ok:true, sub:'anon-subject-1', username:'alice', display_name:null, named:false, profile:null}}}, nowRef).store;
    const anonOut = await anon.optOut('Bearer ' + TOKEN);
    assert.equal(anonOut.status, 403); assert.equal(anonOut.body.error, 'opt_out_not_applicable');
    const {store} = make({}, nowRef);
    await store.publish('Bearer ' + TOKEN);
    assert.equal((await store.optOut('Bearer ' + TOKEN)).body.blocked, true);
    const cancel = await store.cancelOptOut('Bearer ' + TOKEN);
    assert.equal(cancel.status, 200); assert.equal(cancel.body.blocked, false); assert.equal(cancel.body.changed, true);
    assert.equal(store.isBlocked({name:'Alice', profile:'profile-alice'}), false);
    assert.equal((await store.publish('Bearer ' + TOKEN)).status, 200);
});
test('clear-data removes records and stops anonymous tracking; named users remain auto-recorded', async () => {
    const nowRef = {t:NOW0}; const anon = make({'/api/v1/me': {status:200, body:{ok:true, sub:'anon-subject-1', username:'alice', display_name:null, named:false, profile:null}}}, nowRef).store;
    await anon.publish('Bearer ' + TOKEN);
    const ac = await anon.clearData('Bearer ' + TOKEN);
    assert.equal(ac.status, 200); assert.equal(ac.body.cleared, true); assert.equal(anon._records().length, 0);
    const {store} = make({}, nowRef);
    const pub = await store.publish('Bearer ' + TOKEN);
    const namedClear = await store.clearData('Bearer ' + TOKEN);
    assert.equal(namedClear.status, 200); assert.equal(namedClear.body.named, true); assert.equal(namedClear.body.cleared, true);
    assert.equal(store._records().length, 0); assert.equal(store.isBlocked({name:'Alice'}), false);
    // A manage capability from before the clear still works and is idempotent.
    const byManage = await store.clearData(undefined, pub.body.manageToken);
    assert.equal(byManage.status, 200); assert.equal(byManage.body.removed, false); assert.equal(byManage.body.noop, true);
    // A refused identity cannot be cleared into tracking again (publish is rejected while refused).
    const refused = await store.optOut('Bearer ' + TOKEN);
    assert.equal(refused.body.blocked, true);
    assert.equal((await store.publish('Bearer ' + TOKEN)).body.error, 'tracking_refused');
    const blockedClear = await store.clearData('Bearer ' + TOKEN);
    assert.equal(blockedClear.status, 200); assert.equal(blockedClear.body.blocked, true); assert.equal(store._records().length, 0);
});
test('disconnect can optionally revoke the official token; refusal survives and anonymous data is cleared', async () => {
    const nowRef = {t:NOW0};
    const calls = [];
    const api = async (url, init) => {
        calls.push({url, method: init.method});
        const p = new URL(url).pathname;
        if (p === '/api/oauth/revoke') return new Response(JSON.stringify({ok:true}), {status:200});
        if (p === '/api/v1/me') return new Response(JSON.stringify({ok:true, sub:'anon-subject-1', username:'alice', display_name:null, named:false, profile:null}), {status:200});
        if (p === '/api/v1/contribution/ledger') return new Response(JSON.stringify({ok:true, hours:[{hour:'2026-12-27T08', id:'dev1', points:10}]}), {status:200});
        if (p === '/api/v1/contribution') return new Response(JSON.stringify({ok:true, points:10}), {status:200});
        throw new Error('unexpected ' + url);
    };
    const store = createOwnerData({file: tmpFile(), fetch: api, now: () => nowRef.t, apiBase:'https://official.test', upstreamTimeoutMs:1000});
    await store.publish('Bearer ' + TOKEN);
    const keep = await store.disconnect('Bearer ' + TOKEN, {revoke:false});
    assert.equal(keep.status, 200); assert.equal(keep.body.revoked, false); assert.equal(keep.body.cleared, true); assert.equal(store._records().length, 0);
    assert.equal(store.isBlocked({name:'alice'}), false, 'disconnect does not stop named auto-recording');
    assert.equal(calls.some(c => c.url.endsWith('/api/oauth/revoke')), false);
    await store.publish('Bearer ' + TOKEN);
    const rev = await store.disconnect('Bearer ' + TOKEN, {revoke:true});
    assert.equal(rev.status, 200); assert.equal(rev.body.revoked, true); assert.equal(rev.body.cleared, true);
    assert.equal(calls.some(c => c.url.endsWith('/api/oauth/revoke') && c.method === 'POST'), true);
    const bad = createOwnerData({file: tmpFile(), fetch: async (url, init) => new URL(url).pathname === '/api/oauth/revoke' ? new Response(JSON.stringify({ok:false}), {status:502}) : api(url, init), now: () => nowRef.t, apiBase:'https://official.test', upstreamTimeoutMs:1000});
    assert.equal((await bad.disconnect('Bearer ' + TOKEN, {revoke:true})).body.error, 'revoke_failed');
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

test('a named owner can publish under anonymous display, and a background refresh keeps that choice', async () => {
    const nowRef = {t:NOW0}; const {file, store} = make({}, nowRef);
    const pub = await store.publish('Bearer ' + TOKEN, {anonymousDisplay:true});
    assert.equal(pub.status, 200); assert.equal(pub.body.info.visible, true); assert.equal(pub.body.info.named, true); assert.equal(pub.body.info.anonymousDisplay, true);
    let row = store.listPublic()[0]; assert.equal(row.named, true); assert.equal(row.anonymousDisplay, true); assert.equal(row.label, 'Alice');
    const refreshed = await store.publish('Bearer ' + TOKEN, {});
    assert.equal(refreshed.body.info.anonymousDisplay, true, 'omitted option preserves the stored anonymous choice');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).owners[0].anonymousDisplay, true);
    const namedAgain = await store.publish('Bearer ' + TOKEN, {anonymousDisplay:false});
    assert.equal(namedAgain.body.info.anonymousDisplay, false, 'owner can switch back to named display');
    assert.equal(store.listPublic()[0].anonymousDisplay, false);
});
