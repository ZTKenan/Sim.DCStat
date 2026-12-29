// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createPublicHistory, anonymousLabel} = require('./public-history');
const H = 3600e3;
function make(storeRows) {
    const state = {names:{}, idMap:{}, profiles:{}, nextId: 0};
    return {state, ph: createPublicHistory(state, {listPublic: () => storeRows()})};
}
function owner(over) {
    return Object.assign({pid:'p1', visible:true, named:true, label:'Alice', username:'alice', profile:'profile-alice', officialPoints:150, hours:[{hour:'2026-10-09T00',points:100},{hour:'2026-10-09T08',points:50}]}, over||{});
}
test('sparse hourly ledger holds through a gap without crashing at times inside it', () => {
    let rows = [owner()]; const {ph,state} = make(() => rows);
    const gapTime = Date.parse('2026-10-09T07:30:00Z');
    const out = ph.project([{t: gapTime, i:[], p:[], w:[], r:[]}], 0);
    assert.ok(out.length >= 4);
    const at = out.find(e => e.t === gapTime); assert.ok(at && at.i.length === 1);
    assert.equal(at.p[0], 100, 'value is held during the unrecorded hours');
    const midnight = out.find(e => e.t === Date.parse('2026-10-09T08:00:00Z'));
    assert.equal(midnight.p[0], 100, 'next observed hour starts from the previous cumulative total');
    const later = Date.parse('2026-10-09T08:30:00Z');
    const shape = ph._shape({id: 1, name: 'Alice', named: true, r: owner()});
    assert.equal(shape.valueAt(later), 125, 'observed hour interpolates normally');
    const last = out[out.length-1]; assert.ok(Number.isFinite(last.p[0]));
});
test('a named owner who publishes anonymously has no name or leaderboard flag in the public projection', () => {
    let rows = [owner({anonymousDisplay:true})]; const {ph, state} = make(() => rows);
    const out = ph.project([], 0), last = out[out.length-1];
    assert.equal(last.i.length, 1); assert.equal(last.p[0], 150);
    for (const [id, name] of Object.entries(state.names)) assert.equal(name, '匿名');
    assert.equal(anonymousLabel, '匿名');
    const members = ph.members([]);
    assert.equal(members.length, 0, 'an anonymous publication does not enter the public leaderboard');
    assert.deepEqual(state.names, {}, 'no public name is registered for the anonymous curve');
    assert.equal(JSON.stringify(out).includes('Alice'), false);
});
test('a named owner without anonymousDisplay still projects the named curve', () => {
    let rows = [owner()]; const {ph, state} = make(() => rows);
    const last = ph.project([],0).pop();
    assert.equal(state.names[last.i[0]], 'Alice'); assert.equal(ph.members([])[0].name, 'Alice');
});
