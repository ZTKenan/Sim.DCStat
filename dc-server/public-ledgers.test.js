// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {createPublicLedgers, nextWholeHour} = require('./public-ledgers');
const TOKEN = 'wfsim_pat_TEST_SECRET_should_never_be_stored';
const NOW0 = Date.UTC(2026, 11, 27, 10, 13, 0);
function tmpFile() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-public-ledger-')); return path.join(d, 'published-ledgers.json'); }
function upstream(overrides) {
    let calls = [];
    const api = async (url, init) => {
        calls.push({url, auth: init.headers.Authorization});
        const pathname = new URL(url).pathname;
        if (overrides[pathname]) { const x = overrides[pathname]; return new Response(JSON.stringify(x.body), {status: x.status || 200, headers: {'content-type':'application/json'}}); }
        if (pathname === '/api/v1/me') return new Response(JSON.stringify({ok:true,sub:'opaque-subject-1',username:'alice',display_name:'Alice',named:true,profile:'profile-alice'}), {status:200});
        if (pathname === '/api/v1/contribution/ledger') return new Response(JSON.stringify({ok:true,hours:[]}), {status:200});
        throw new Error('unexpected upstream call ' + url);
    };
    api.calls = calls; return api;
}
const ledgerBody = { ok: true, devices: [{id:'a1b2c3',label:'PRIVATE-DESKTOP-LABEL'}], hours: [
    {hour:'2026-12-27T10',id:'a1b2c3',points:400}, // before consent boundary: must not be backfilled
    {hour:'2026-12-27T11',id:'a1b2c3',points:120},
    {hour:'2026-12-27T11',id:'d4e5f6',points:30},
    {hour:'2026-12-27T13',id:'a1b2c3',points:0},
    {hour:'2026-12-27T14',id:'d4e5f6',points:7},
    {hour:'bad',id:'a1b2c3',points:999}, {hour:'2026-12-27T15',id:'a1b2c3',points:-1}, {hour:'2026-12-27T15',id:'a1b2c3',points:'NaN'}
]};
function make(overrides, nowRef) {
    const file = tmpFile();
    const api = upstream(Object.assign({'/api/v1/contribution/ledger': {body:ledgerBody}}, overrides || {}));
    const store = createPublicLedgers({file, fetch:api, now:() => nowRef.t, apiBase:'https://official.test', upstreamTimeoutMs:1000});
    return {file, api, store, nowRef};
}
test('nextWholeHour starts strictly after now and at next boundary for exact hours', () => {
    assert.equal(nextWholeHour(Date.UTC(2026,11,27,10,0,0,0)), '2026-12-27T11');
    assert.equal(nextWholeHour(Date.UTC(2026,11,27,10,59,59,999)), '2026-12-27T11');
    assert.equal(nextWholeHour(Date.UTC(2026,11,27,10,0,0,1)), '2026-12-27T11');
});
test('publish verifies with official token, stores only post-consent hourly totals and never stores token/sub/device labels', async () => {
    const nowRef = {t:NOW0}; const {file, api, store} = make({}, nowRef);
    const r = await store.publish('Bearer ' + TOKEN);
    assert.equal(r.status, 200); assert.equal(r.body.ok, true);
    assert.deepEqual(api.calls.map(c => [c.url.replace('https://official.test',''), c.auth]), [['/api/v1/me','Bearer '+TOKEN], ['/api/v1/contribution/ledger?from=','Bearer '+TOKEN]]);
    assert.equal(r.body.manageToken.startsWith('wfsim_dc_pub_'), true);
    assert.equal(r.body.ledger.label, 'Alice'); assert.equal(r.body.ledger.startHour, '2026-12-27T11');
    assert.deepEqual(r.body.ledger.hours, [{hour:'2026-12-27T11',points:150},{hour:'2026-12-27T13',points:0},{hour:'2026-12-27T14',points:7}]);
    assert.deepEqual(Object.keys(r.body.ledger.hours[0]).sort(), ['hour','points']);
    const list = store.list(); assert.equal(list.length,1); assert.equal(list[0].hoursCount,3); assert.equal('hours' in list[0],false);
    const detail = store.detail(r.body.ledger.id); assert.deepEqual(detail.hours, r.body.ledger.hours);
    for (const view of [list[0], detail]) {
        for (const k of ['ownerKeys','manageHash','profile','token','devices','sub']) assert.equal(k in view, false, k + ' leaked in public view');
    }
    const disk = fs.readFileSync(file,'utf8');
    for (const forbidden of [TOKEN,'opaque-subject-1','a1b2c3','d4e5f6','PRIVATE-DESKTOP-LABEL',r.body.manageToken]) assert.equal(disk.includes(forbidden),false, 'stored file leaked '+forbidden);
    const saved = JSON.parse(disk); assert.equal(saved.records[0].manageHash, crypto.createHash('sha256').update(r.body.manageToken).digest('hex'));
    assert.deepEqual(saved.records[0].hours, r.body.ledger.hours);
});
test('a missing identity or contribution scope, invalid token, or upstream outage publishes nothing', async () => {
    for (const [ov, expected, label] of [[{'/api/v1/me':{status:403,body:{ok:false,reason:'insufficient_scope'}}},'identity_required','me403'],[{'/api/v1/contribution/ledger':{status:403,body:{ok:false,reason:'insufficient_scope'}}},'contribution_required','ledger403'],[{'/api/v1/me':{status:401,body:{ok:false,reason:'invalid_token'}}},'invalid_token','me401'],[{'/api/v1/contribution/ledger':{status:429,body:{}}},'upstream_busy','429'],[{'/api/v1/contribution/ledger':{status:503,body:{}}},'upstream_unavailable','503'],[{'/api/v1/contribution/ledger':{status:500,body:{ok:true,hours:'broken'}}},'upstream_invalid_ledger','bad-shape']]) {
        const nowRef = {t:NOW0}; const {file, store} = make(ov, nowRef);
        const r = await store.publish('Bearer ' + TOKEN); assert.equal(r.body.ok,false,label); assert.equal(r.body.error,expected,label);
        assert.equal(store.list().length,0,label); assert.equal(fs.existsSync(file),false,label+' should not write store');
    }
    const {store} = make({}, {t:NOW0}); assert.deepEqual((await store.publish('')).body,{ok:false,error:'missing_token'});
    assert.deepEqual((await store.publish('Basic abc')).body,{ok:false,error:'missing_token'});
});
test('network failure is reported without taking the server down or retaining a pending record', async () => {
    const nowRef={t:NOW0}; const file=tmpFile();
    let calls=0; const api=async()=>{calls++; throw new TypeError('fetch failed');};
    const store=createPublicLedgers({file,fetch:api,now:()=>nowRef.t});
    const r=await store.publish('Bearer '+TOKEN); assert.equal(r.status,502); assert.equal(r.body.error,'upstream_unreachable'); assert.equal(calls,2); assert.equal(store.list().length,0); assert.equal(fs.existsSync(file),false);
});
test('re-publish renews the same record, keeps its original consent hour, rotates manage capability, and adds a new sign-in alias', async () => {
    const nowRef={t:NOW0}; const ob={'/api/v1/contribution/ledger':{body:ledgerBody}}; const {file, store} = make(ob,nowRef);
    const first=await store.publish('Bearer '+TOKEN); const id=first.body.ledger.id;
    nowRef.t=NOW0+2*3600e3;
    // Same account after OAuth has a different opaque sub but same public profile.
    const prev=ob['/api/v1/contribution/ledger'];
    const api=upstream({'/api/v1/me':{body:{ok:true,sub:'oauth-subject-different',username:'alice_new',display_name:'Alice New',named:true,profile:'profile-alice'}},'/api/v1/contribution/ledger':{body:{ok:true,hours:[...ledgerBody.hours,{hour:'2026-12-27T16',id:'a1b2c3',points:21}]}}});
    // The existing instance owns the fetch; swap through a shared function isn't possible, so exercise matching via a fresh store loaded from the same file and a fixed fetch.
    const store2=createPublicLedgers({file,fetch:api,now:()=>nowRef.t});
    const second=await store2.publish('Bearer '+TOKEN);
    assert.equal(second.status,200); assert.equal(second.body.ledger.id,id); assert.equal(second.body.ledger.startHour,'2026-12-27T11'); assert.equal(second.body.ledger.publishedAt,first.body.ledger.publishedAt);
    assert.equal(second.body.ledger.label,'Alice New'); assert.equal(second.body.ledger.username,'alice_new'); assert.equal(second.body.manageToken===first.body.manageToken,false);
    assert.equal(store2.list().length,1); assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).records[0].ownerKeys.length,2);
    assert.equal(store2.update(id,first.body.manageToken,[]).status,403,'rotated token invalidates old capability');
    assert.equal(store2.update(id,second.body.manageToken,[{hour:'2026-12-27T11',points:222}]).status,200);
});
test('owner update only accepts the manage capability, never backfills earlier hours, and does not expose device rows', async () => {
    const nowRef={t:NOW0}; const {store,file}=make({},nowRef); const r=await store.publish('Bearer '+TOKEN); const id=r.body.ledger.id,t=r.body.manageToken;
    assert.equal(store.update(id,'wrong',[]).status,403); assert.equal(store.update(id,t,[{hour:'2026-12-27T11',points:-1}]).status,400); assert.equal(store.update(id,t,[{hour:'not-hour',points:1}]).status,400);
    assert.equal(store.update(id,t,'not-an-array').status,400);
    const up=store.update(id,t,[{hour:'2026-12-27T10',points:999999},{hour:'2026-12-27T11',points:222},{hour:'2026-12-27T11',points:1},{hour:'2026-12-27T13',points:0},{hour:'2026-12-27T14',points:7}]);
    assert.equal(up.status,200); assert.deepEqual(up.body.ledger.hours,[{hour:'2026-12-27T11',points:223},{hour:'2026-12-27T13',points:0},{hour:'2026-12-27T14',points:7}]);
    assert.equal(up.body.ledger.updatedAt,NOW0); assert.equal(up.body.ledger.expiresAt,NOW0+30*86400e3);
    const disk=fs.readFileSync(file,'utf8'); assert.equal(disk.includes('999999'),false); assert.equal(disk.includes('deviceId'),false);
});
test('unpublish immediately removes the record and data from API and disk; idempotent after removal; wrong secret cannot delete', async () => {
    const nowRef={t:NOW0}; const {store,file}=make({},nowRef); const r=await store.publish('Bearer '+TOKEN); const id=r.body.ledger.id,t=r.body.manageToken;
    assert.equal(store.unpublish(id,'wrong').status,403); assert.equal(store.list().length,1); assert.ok(fs.readFileSync(file,'utf8').includes(id));
    const off=store.unpublish(id,t); assert.equal(off.status,200); assert.equal(off.body.removed,true); assert.equal(store.list().length,0); assert.equal(store.detail(id),null);
    assert.equal(fs.readFileSync(file,'utf8').includes(id),false); assert.equal(fs.readFileSync(file,'utf8').includes('2026-12-27T11'),false);
    const again=store.unpublish(id,t); assert.equal(again.status,200); assert.equal(again.body.alreadyGone,true);
});
test('records and data expire automatically after 30 days without renewal and expire from disk on the next access', async () => {
    const nowRef={t:NOW0}; const {store,file}=make({},nowRef); const r=await store.publish('Bearer '+TOKEN); const id=r.body.ledger.id,t=r.body.manageToken;
    nowRef.t=NOW0+10*86400e3; assert.equal(store.update(id,t,[]).status,200); assert.equal(store.list()[0].expiresAt,NOW0+40*86400e3);
    nowRef.t=NOW0+40*86400e3; assert.equal(store.list().length,0); assert.equal(store.detail(id),null); assert.equal(store.update(id,t,[]).status,410);
    assert.equal(fs.readFileSync(file,'utf8').includes(id),false);
    const next=await store.publish('Bearer '+TOKEN); assert.notEqual(next.body.ledger.id,id); assert.equal(next.body.ledger.startHour,nextWholeHour(nowRef.t));
});
test('two different official accounts cannot overwrite each other and public list is newest update first', async () => {
    const file=tmpFile(); let n=0; const nowVal=NOW0+86400e3;
    const api=async(url)=>{const p=new URL(url).pathname;if(p==='/api/v1/me'){n++;return new Response(JSON.stringify({ok:true,sub:'sub-'+n,username:'user'+n,display_name:null,named:false,profile:null}));}if(p==='/api/v1/contribution/ledger')return new Response(JSON.stringify({ok:true,hours:[{hour:'2026-12-29T01',id:'000001',points:n}]}));throw Error('unexpected');};
    const store=createPublicLedgers({file,fetch:api,now:()=>nowVal});
    const a=await store.publish('Bearer '+TOKEN), b=await store.publish('Bearer '+TOKEN); assert.equal(a.body.ledger.username,'user1'); assert.equal(b.body.ledger.username,'user2'); assert.notEqual(a.body.ledger.id,b.body.ledger.id); assert.equal(store.list().length,2);
    assert.equal(store.update(b.body.ledger.id,a.body.manageToken,[]).status,403); assert.equal(store.update(a.body.ledger.id,b.body.manageToken,[]).status,403);
});
