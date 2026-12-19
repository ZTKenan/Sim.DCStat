// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional offline integration check. Run against a local WFSim checkout
// with its scripts/pg test dependencies installed.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from '../server.js';
import core from '../core.js';

if (process.argv.length !== 3) throw new Error('usage: node server/tools/check-wfsim.mjs <wfsim-checkout>');
const fromRepo = file => import(pathToFileURL(resolve(process.argv[2], file)).href);
const { testDb } = await fromRepo('scripts/pg/test_db.mjs');
const { sessionAccount, sha256 } = await fromRepo('worker/accounts.js');
const ACCOUNTS = await testDb('accounts');
const at = Date.now() - 60000;
const time = new Date(at).toISOString();
const consent = new Map();
const rows = [];
for (const [id, points] of [['a', 75], ['b', 812]]) {
    const profile = 'profile-' + id;
    await ACCOUNTS.run('INSERT INTO entity_accounts (id, created_at, username, profile_id) VALUES (?, ?, ?, ?)',
        id, time, id, profile);
    await ACCOUNTS.run('INSERT INTO state_login_sessions (token_hash, account, expires_at) VALUES (?, ?, ?)',
        await sha256('test-' + id), id, '2999-01-01');
    await ACCOUNTS.run('INSERT INTO state_account_public_attribution (account, named, chosen_at) VALUES (?, 1, ?)', id, time);
    consent.set(profile, { curve: true, since: at });
    rows.push({ key: id, profile, name: id, points, curve: true });
}

// WFSim owns sessions and attribution. Only the proposed curve switch is simulated.
const host = {
    async session(token) {
        const request = new Request('https://example.invalid/', { headers: { cookie: 'wfsim_session=' + token } });
        const id = await sessionAccount({ ACCOUNTS }, request);
        if (!id) return null;
        return (await ACCOUNTS.get('SELECT profile_id FROM entity_accounts WHERE id = ?', id)).profile_id;
    },
    async current(ids) {
        const grants = new Map();
        for (const profile of ids) {
            const row = await ACCOUNTS.get(`SELECT p.named FROM entity_accounts a
                LEFT JOIN state_account_public_attribution p ON a.id = p.account WHERE a.profile_id = ?`, profile);
            grants.set(profile, { ...consent.get(profile), named: row?.named === 1 });
        }
        return grants;
    }
};

const dir = mkdtempSync(join(tmpdir(), 'dc-wfsim-'));
const dataFile = join(dir, 'test.json');
const server = createServer({ dataFile, logFile: join(dir, 'log') }, host);
try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port + '/api/curves';
    const read = async (id, query = '') => {
        const response = await fetch(url + query, { headers: { cookie: 'wfsim_session=test-' + id } });
        return [response.status, (await response.json()).curve];
    };
    await core.recordSnapshot(core.buildSnapshot({ at: time, rankings: { all: rows } }));
    assert.deepEqual(await read('a'), [200, { pts: [[at, 75]] }]);
    assert.deepEqual(await read('b'), [200, { pts: [[at, 812]] }]);
    assert.deepEqual(await read('b', '?profile=profile-a'), [400, null]);
    await ACCOUNTS.run("DELETE FROM state_login_sessions WHERE account = 'a'");
    assert.deepEqual(await read('a'), [401, null]);
    await ACCOUNTS.run("UPDATE state_account_public_attribution SET named = 0 WHERE account = 'b'");
    assert.deepEqual(await read('b'), [200, null]);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(dataFile + '.private')).curves), ['profile-a']);
    console.log('WFSim session isolation, logout, anonymous transition and private deletion passed');
} finally {
    server.close();
    await once(server, 'close');
    rmSync(dir, { recursive: true, force: true });
}
