// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
// Owner-authorized hourly totals. Import is private; making the hourly totals
// public is a separate explicit choice. Device rows and tokens never persist.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const HOUR_RE = /^\d{4}-\d{2}-\d{2}T\d{2}$/;
const DEFAULT_TTL_MS = 30 * 86400e3;
const MAX_ROWS = 500000;
const ANONYMOUS_NAME = '匿名';

function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function validHour(h) { return typeof h === 'string' && HOUR_RE.test(h) && !Number.isNaN(Date.parse(h + ':00:00Z')); }
function hourMs(h) { return Date.parse(h + ':00:00Z'); }
function labelOf(me) { return String(me.display_name || me.username || ''); }
function validMe(me) { return !!(me && me.ok === true && typeof me.sub === 'string' && me.sub && typeof me.username === 'string' && me.username); }
function isNamedMe(me) { return !!(validMe(me) && me.named === true && me.profile); }

function aggregateHours(rows) {
    const totals = new Map();
    for (const row of rows || []) {
        if (!row || !validHour(row.hour)) continue;
        const p = Number(row.points);
        if (!Number.isFinite(p) || p < 0) continue;
        const v = (totals.get(row.hour) || 0) + p;
        if (!Number.isFinite(v) || totals.size > MAX_ROWS) return null;
        totals.set(row.hour, Math.round(v * 1e6) / 1e6);
    }
    return Array.from(totals, ([hour, points]) => ({ hour, points })).sort((a, b) => a.hour < b.hour ? -1 : a.hour > b.hour ? 1 : 0);
}

function createOwnerData(opts) {
    opts = opts || {};
    const file = opts.file;
    if (!file) throw new Error('owner data store needs a file path');
    const apiBase = String(opts.apiBase || 'https://wfsim.app').replace(/\/$/, '');
    const fetchImpl = opts.fetch || fetch;
    const now = opts.now || Date.now;
    const ttlMs = Math.max(60e3, Number(opts.ttlMs || DEFAULT_TTL_MS));
    const upstreamTimeoutMs = Number(opts.upstreamTimeoutMs || 20000);
    const onMerge = opts.onMerge || (() => {});
    let data = { v: 1, owners: [], optOuts: [] };
    let revision = 0;

    function readStore() {
        try {
            if (!fs.existsSync(file)) return;
            const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (!raw || raw.v !== 1 || !Array.isArray(raw.owners)) return;
            data.owners = raw.owners.filter(o => o && typeof o.pid === 'string' && Array.isArray(o.hours) && Array.isArray(o.ownerKeys)).map(o => Object.assign({}, o, {
                hours: o.hours.filter(h => h && validHour(h.hour) && Number.isFinite(Number(h.points)) && Number(h.points) >= 0).map(h => ({ hour: h.hour, points: Number(h.points) })).sort((a, b) => a.hour < b.hour ? -1 : 1),
                visible: o.visible === true, named: o.named === true
            }));
            data.optOuts = Array.isArray(raw.optOuts) ? raw.optOuts.filter(x => x && (x.profile || x.username)).map(x => ({ profile: typeof x.profile === 'string' ? x.profile : null, username: typeof x.username === 'string' ? x.username : '', displayName: typeof x.displayName === 'string' ? x.displayName : '', at: Number(x.at) || 0 })) : [];
        } catch (e) { console.error('[owner-data] read failed:', e.message); }
    }
    function writeStore() {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
        fs.renameSync(tmp, file);
    }
    function touch() { revision++; onMerge(); }
    function sweep(ts) {
        if (!Array.isArray(data.owners)) return;
        const before = data.owners.length;
        data.owners = data.owners.filter(o => !(o.expiresAt && Number(o.expiresAt) <= ts));
        if (data.owners.length !== before) { writeStore(); touch(); }
    }
    function aggPoints(hours) { let s = 0; for (const h of hours || []) s += Number(h.points) || 0; return s; }
    function view(o) {
        if (!o) return null;
        const hours = o.hours || [];
        return { imported: true, visible: o.visible === true, named: o.named === true, anonymousDisplay: o.named === true && o.anonymousDisplay === true, label: o.label || '', username: o.username || '', displayName: o.displayName || '', profile: o.profile || null, hours: hours.length, points: aggPoints(hours), firstHour: hours.length ? hours[0].hour : null, lastHour: hours.length ? hours[hours.length - 1].hour : null, importedAt: o.importedAt || null, publishedAt: o.publishedAt || null, updatedAt: o.updatedAt || null, expiresAt: o.expiresAt || null };
    }
    function publicView(o) { return Object.assign(view(o), { id: o.pid }); }
    function makeCapability() { return 'wfsim_dc_owner_' + crypto.randomBytes(32).toString('base64url'); }
    function parseBearer(authorization) { const m = /^Bearer +([^\s]+)$/i.exec(String(authorization || '')); return m ? m[1] : null; }

    async function getOfficial(pathname, token) {
        try {
            const res = await fetchImpl(apiBase + pathname, { method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(upstreamTimeoutMs) });
            let body = null; try { body = await res.json(); } catch (e) {}
            return { status: res.status, ok: res.ok, body };
        } catch (e) { return { status: 0, network: true, body: null }; }
    }
    function upstreamError(r) {
        if (!r) return { status: 502, code: 'upstream_unreachable' };
        if (r.network) return { status: 502, code: 'upstream_unreachable' };
        if (r.status === 429) return { status: 429, code: 'upstream_busy' };
        if (r.status === 503) return { status: 503, code: 'upstream_unavailable' };
        if (r.status === 401) return { status: 401, code: 'invalid_token' };
        return null;
    }

    /** Read identity with the official token. A 403 means the token has no identity:read scope;
     *  a successful /me with named:false is an anonymous but identity-verified account. */
    async function identityOf(token) {
        const meR = await getOfficial('/api/v1/me', token);
        const err = upstreamError(meR);
        if (err) return { error: err };
        if (meR.status === 403) {
            return { identityScope: false, named: false, username: '', displayName: '', profile: null, label: '', sub: null, key: null };
        }
        if (meR.ok && validMe(meR.body)) {
            const me = meR.body;
            const displayName = labelOf(me);
            const named = isNamedMe(me);
            const sub = me.sub;
            const key = sha256('sim-dcstat-owner-v1\0' + sub);
            return { identityScope: true, named, username: me.username, displayName, profile: named ? String(me.profile) : null, label: named ? (displayName || me.username) : ANONYMOUS_NAME, sub, key };
        }
        return { error: { status: 502, code: 'upstream_invalid_identity' } };
    }

    async function readLedger(token) {
        const ledR = await getOfficial('/api/v1/contribution/ledger?from=', token);
        const err = upstreamError(ledR);
        if (err) return { error: err };
        if (ledR.status === 403) return { error: { status: 403, code: 'contribution_required' } };
        const led = ledR.body;
        if (!ledR.ok || !led || led.ok !== true || !Array.isArray(led.hours)) return { error: { status: 502, code: 'upstream_invalid_ledger' } };
        const hours = aggregateHours(led.hours);
        if (!hours) return { error: { status: 502, code: 'upstream_invalid_ledger' } };
        let officialPoints = null;
        try { const cr = await getOfficial('/api/v1/contribution', token); if (cr.ok && cr.body && cr.body.ok === true && Number.isFinite(Number(cr.body.points)) && Number(cr.body.points) >= 0) officialPoints = Number(cr.body.points); } catch (e) {}
        return { hours, officialPoints };
    }

    function findOwner(identity) {
        if (!identity || !identity.identityScope) return null;
        if (identity.named) {
            if (identity.profile) { const byProfile = data.owners.find(o => o.named && o.profile === identity.profile); if (byProfile) return byProfile; }
            const byKey = data.owners.find(o => o.ownerKeys.includes(identity.key)); if (byKey) return byKey;
            return data.owners.find(o => o.named && o.username && o.username === identity.username && (!o.profile || !identity.profile)) || null;
        }
        return data.owners.find(o => !o.named && identity.key && o.ownerKeys.includes(identity.key)) || null;
    }
    function mergeHours(prev, rows) {
        const map = new Map((prev || []).map(h => [h.hour, h.points]));
        for (const h of rows || []) map.set(h.hour, h.points);
        return Array.from(map, ([hour, points]) => ({ hour, points })).sort((a, b) => a.hour < b.hour ? -1 : 1);
    }
    function ensureOwner(identity, ts) {
        let o = findOwner(identity);
        if (!o) {
            o = { pid: crypto.randomBytes(16).toString('hex'), named: identity.named, username: identity.username, displayName: identity.displayName, label: identity.label, profile: identity.profile, ownerKeys: [], hours: [], visible: false, importedAt: null, publishedAt: null, updatedAt: ts, expiresAt: ts + ttlMs };
            data.owners.push(o);
        }
        if (!o.ownerKeys.includes(identity.key)) o.ownerKeys.push(identity.key);
        o.named = identity.named; o.username = identity.username; o.displayName = identity.displayName; o.label = identity.label; o.profile = identity.profile;
        return o;
    }
    function ownerFromManage(manageToken) {
        if (typeof manageToken !== 'string' || !manageToken) return null;
        const got = Buffer.from(sha256(manageToken), 'hex');
        for (const o of data.owners) { const want = Buffer.from(String(o.manageHash || ''), 'hex'); if (want.length === got.length && crypto.timingSafeEqual(got, want)) return o; }
        return null;
    }
    function rememberManage(o) { const token = makeCapability(); o.manageHash = sha256(token); return token; }
    function blockedIdentity(identity) {
        if (!identity || !identity.identityScope || !identity.named) return false;
        for (const x of data.optOuts) {
            if (x.profile && identity.profile && x.profile === identity.profile) return true;
            if (x.username && identity.username && x.username === identity.username) return true;
        }
        return false;
    }
    function isBlocked(person) {
        if (!person) return false;
        const profile = person.profile != null ? String(person.profile) : null;
        const names = [person.username, person.displayName, person.name, person.label].filter(Boolean).map(String);
        for (const x of data.optOuts) {
            if (x.profile && profile && x.profile === profile) return true;
            if (x.username && names.includes(x.username)) return true;
            if (x.displayName && names.includes(x.displayName)) return true;
        }
        return false;
    }
    function removeOwner(o) { const i = data.owners.indexOf(o); if (i < 0) return false; data.owners.splice(i, 1); return true; }

    async function importData(authorization) {
        const token = parseBearer(authorization); if (!token) return { status: 401, body: { ok: false, error: 'missing_token' } };
        const ident = await identityOf(token); if (ident.error) return { status: ident.error.status, body: { ok: false, error: ident.error.code } };
        if (!ident.identityScope) return { status: 403, body: { ok: false, error: 'identity_required' } };
        const led = await readLedger(token); if (led.error) return { status: led.error.status, body: { ok: false, error: led.error.code } };
        const ts = now(); sweep(ts);
        if (blockedIdentity(ident)) return { status: 403, body: { ok: false, error: 'tracking_refused' } };
        const o = ensureOwner(ident, ts);
        o.hours = mergeHours(o.hours, led.hours);
        if (led.officialPoints != null) o.officialPoints = led.officialPoints;
        if (!o.importedAt) o.importedAt = ts;
        o.updatedAt = ts; o.expiresAt = ts + ttlMs;
        const manageToken = rememberManage(o);
        writeStore(); touch();
        return { status: 200, body: { ok: true, manageToken, info: publicView(o) } };
    }
    async function publish(authorization, opts) { opts = opts || {};
        const token = parseBearer(authorization); if (!token) return { status: 401, body: { ok: false, error: 'missing_token' } };
        const ident = await identityOf(token); if (ident.error) return { status: ident.error.status, body: { ok: false, error: ident.error.code } };
        if (!ident.identityScope) return { status: 403, body: { ok: false, error: 'identity_required' } };
        const led = await readLedger(token); if (led.error) return { status: led.error.status, body: { ok: false, error: led.error.code } };
        const ts = now(); sweep(ts);
        if (blockedIdentity(ident)) return { status: 403, body: { ok: false, error: 'tracking_refused' } };
        const o = ensureOwner(ident, ts);
        o.hours = mergeHours(o.hours, led.hours);
        if (led.officialPoints != null) o.officialPoints = led.officialPoints;
        if (!o.importedAt) o.importedAt = ts;
        // Omitted means “keep the stored choice”: background refreshes must not turn an anonymous publication back into a named one.
        if (typeof opts.anonymousDisplay === 'boolean') o.anonymousDisplay = opts.anonymousDisplay;
        if (!o.visible) o.publishedAt = ts;
        o.visible = true; if (!o.publishedAt) o.publishedAt = ts;
        o.updatedAt = ts; o.expiresAt = ts + ttlMs;
        const manageToken = rememberManage(o);
        writeStore(); touch();
        return { status: 200, body: { ok: true, manageToken, info: publicView(o) } };
    }
    async function resolveOwner(authorization, manageToken) {
        const byManage = ownerFromManage(manageToken);
        if (byManage) return { owner: byManage };
        const token = parseBearer(authorization); if (!token) return { error: { status: 401, body: { ok: false, error: 'missing_token' } } };
        const ident = await identityOf(token); if (ident.error) return { error: { status: ident.error.status, body: { ok: false, error: ident.error.code } } };
        if (!ident.identityScope) return { error: { status: 403, body: { ok: false, error: 'identity_required' } } };
        const o = findOwner(ident); if (!o) return { error: { status: 410, body: { ok: false, error: 'not_tracked' } } };
        return { owner: o, identity: ident };
    }
    async function unpublish(authorization, manageToken) {
        const r = await resolveOwner(authorization, manageToken); if (r.error) return r.error;
        const ts = now(); const o = r.owner;
        o.visible = false; o.updatedAt = ts; o.expiresAt = ts + ttlMs;
        writeStore(); touch();
        return { status: 200, body: { ok: true, info: publicView(o) } };
    }
    async function withdraw(authorization, manageToken) {
        const r = await resolveOwner(authorization, manageToken); if (r.error) return r.error;
        const o = r.owner; const removed = publicView(o); const pid = o.pid;
        removeOwner(o); writeStore(); touch();
        return { status: 200, body: { ok: true, removed: true, pid, info: removed } };
    }
    async function optOut(authorization) {
        const token = parseBearer(authorization); if (!token) return { status: 401, body: { ok: false, error: 'missing_token' } };
        const ident = await identityOf(token); if (ident.error) return { status: ident.error.status, body: { ok: false, error: ident.error.code } };
        if (!ident.identityScope) return { status: 403, body: { ok: false, error: 'identity_required' } };
        if (!ident.named) return { status: 403, body: { ok: false, error: 'opt_out_not_applicable' } };
        const ts = now(); sweep(ts);
        if (!data.optOuts.some(x => (ident.profile && x.profile === ident.profile) || (x.username && x.username === ident.username))) data.optOuts.push({ profile: ident.profile, username: ident.username, displayName: ident.displayName, at: ts });
        const removedPids = [];
        for (const o of data.owners.slice()) if ((ident.profile && o.profile === ident.profile) || (ident.username && o.username === ident.username) || o.ownerKeys.includes(ident.key)) { removedPids.push(o.pid); removeOwner(o); }
        writeStore(); touch();
        return { status: 200, body: { ok: true, blocked: true, removedPids, identity: { username: ident.username, displayName: ident.displayName, profile: ident.profile } } };
    }
    async function cancelOptOut(authorization) {
        const token = parseBearer(authorization); if (!token) return { status: 401, body: { ok: false, error: 'missing_token' } };
        const ident = await identityOf(token); if (ident.error) return { status: ident.error.status, body: { ok: false, error: ident.error.code } };
        if (!ident.identityScope) return { status: 403, body: { ok: false, error: 'identity_required' } };
        if (!ident.named) return { status: 403, body: { ok: false, error: 'opt_out_not_applicable' } };
        const ts = now(); sweep(ts);
        const before = data.optOuts.length;
        data.optOuts = data.optOuts.filter(x => !((ident.profile && x.profile === ident.profile) || (ident.username && x.username === ident.username)));
        const changed = data.optOuts.length !== before;
        if (changed) { writeStore(); touch(); }
        return { status: 200, body: { ok: true, blocked: false, changed, identity: { username: ident.username, displayName: ident.displayName, profile: ident.profile } } };
    }
    async function clearData(authorization, manageToken) {
        const token = parseBearer(authorization);
        const byManage = ownerFromManage(manageToken);
        let ident = null;
        if (token) { ident = await identityOf(token); if (ident.error) return { status: ident.error.status, body: { ok: false, error: ident.error.code } }; }
        const ts = now(); sweep(ts);
        const removedPids = [];
        if (byManage) {
            if (blockedIdentity({ identityScope: true, named: byManage.named, profile: byManage.profile, username: byManage.username })) return { status: 200, body: { ok: true, removed: false, cleared: false, noop: true, blocked: true, named: byManage.named, info: publicView(byManage), removedPids: [] } };
            const info = publicView(byManage); removedPids.push(byManage.pid); removeOwner(byManage); writeStore(); touch();
            return { status: 200, body: { ok: true, removed: true, cleared: true, named: info.named, info, pid: info.id, removedPids } };
        }
        // A stale manage capability has nothing left to clear; without any live token this is a safe no-op.
        if (!token) return { status: manageToken ? 200 : 401, body: manageToken ? { ok: true, removed: false, cleared: false, noop: true, blocked: false, named: false, removedPids: [] } : { ok: false, error: 'missing_token' } };
        if (!ident || !ident.identityScope) return { status: 403, body: { ok: false, error: 'identity_required' } };
        if (blockedIdentity(ident)) return { status: 200, body: { ok: true, removed: false, cleared: false, noop: true, blocked: true, named: ident.named, identity: { username: ident.username, displayName: ident.displayName, profile: ident.profile }, removedPids: [] } };
        for (const o of data.owners.slice()) {
            const hit = ident.named
                ? ((ident.profile && o.profile === ident.profile) || (ident.username && o.username === ident.username) || o.ownerKeys.includes(ident.key))
                : (!o.named && o.ownerKeys.includes(ident.key));
            if (hit) { removedPids.push(o.pid); removeOwner(o); }
        }
        if (removedPids.length) { writeStore(); touch(); }
        return { status: 200, body: { ok: true, removed: removedPids.length > 0, cleared: removedPids.length > 0, named: ident.named, identity: { username: ident.username, displayName: ident.displayName, profile: ident.profile }, removedPids } };
    }
    async function disconnect(authorization, opts) {
        opts = opts || {};
        const token = parseBearer(authorization); if (!token) return { status: 401, body: { ok: false, error: 'missing_token' } };
        const ident = await identityOf(token); if (ident.error) return { status: ident.error.status, body: { ok: false, error: ident.error.code } };
        const ts = now(); sweep(ts);
        let revoked = false;
        if (opts.revoke === true) {
            let rv;
            try {
                const res = await fetchImpl(apiBase + '/api/oauth/revoke', { method: 'POST', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(upstreamTimeoutMs) });
                let body = null; try { body = await res.json(); } catch (e) {}
                rv = { status: res.status, ok: res.ok, body };
            } catch (e) { rv = { status: 0, network: true, body: null }; }
            if (!rv.ok || !rv.body || rv.body.ok !== true) return { status: rv.network ? 502 : (rv.status || 502), body: { ok: false, error: rv.network ? 'upstream_unreachable' : 'revoke_failed' } };
            revoked = true;
        }
        let cleared = false, keptOptOut = false, named = ident.named; const removedPids = [];
        if (ident.identityScope && blockedIdentity(ident)) keptOptOut = true;
        else if (ident.identityScope) {
            // 断开授权时清除本站按授权保存的数据：匿名授权账号的记录，以及具名账号的公开小时留档；
            // 具名账号的公开榜单自动采样历史仍由拒绝追踪控制，这里不伪装成已停止自动记录。
            for (const o of data.owners.slice()) {
                const hit = ident.named
                    ? ((ident.profile && o.profile === ident.profile) || (ident.username && o.username === ident.username) || o.ownerKeys.includes(ident.key))
                    : (!o.named && o.ownerKeys.includes(ident.key));
                if (hit) { removedPids.push(o.pid); removeOwner(o); cleared = true; }
            }
            if (cleared) { writeStore(); touch(); }
        } else if (opts.manageToken) {
            const mo = ownerFromManage(opts.manageToken);
            if (mo) { removedPids.push(mo.pid); removeOwner(mo); cleared = true; writeStore(); touch(); }
        }
        return { status: 200, body: { ok: true, revoked, cleared, keptOptOut, named, removedPids, identity: ident.identityScope ? { username: ident.username, displayName: ident.displayName, profile: ident.profile } : null } };
    }
    async function status(authorization) {
        const token = parseBearer(authorization); if (!token) return { status: 401, body: { ok: false, error: 'missing_token' } };
        const ident = await identityOf(token); if (ident.error) return { status: ident.error.status, body: { ok: false, error: ident.error.code } };
        sweep(now());
        if (!ident.identityScope) return { status: 200, body: { ok: true, identityScope: false, named: false, username: '', displayName: '', profile: null, label: '', blocked: false, owner: null } };
        const o = findOwner(ident);
        return { status: 200, body: { ok: true, identityScope: true, named: ident.named, username: ident.username, displayName: ident.displayName, profile: ident.profile, label: ident.label, blocked: blockedIdentity(ident), owner: o ? publicView(o) : null } };
    }
    function listPublic() {
        sweep(now());
        return data.owners.filter(o => o.visible === true && Array.isArray(o.hours) && o.hours.length).map(o => ({ pid: o.pid, key: o.pid, visible: true, named: o.named === true, anonymousDisplay: o.named === true && o.anonymousDisplay === true, label: o.label, username: o.username, profile: o.profile, hours: o.hours, officialPoints: Number.isFinite(Number(o.officialPoints)) ? Number(o.officialPoints) : null, updatedAt: o.updatedAt, expiresAt: o.expiresAt, publishedAt: o.publishedAt }));
    }
    function ownerCount() { return data.owners.length; }

    readStore(); sweep(now());
    // 对外只给「不追踪」需要的两个键：profile 和用户名。displayName 只是显示用，
// 和上游榜单里的 name 不一定一致，拿它去匹配会误伤同名用户。
function optOutKeys() {
    return data.optOuts.map(x => ({ profile: x.profile || null, username: x.username || null }));
}
return { importData, publish, unpublish, withdraw, clearData, disconnect, optOut, cancelOptOut, status, listPublic, isBlocked, blockedIdentity, aggregateHours, optOutKeys, _file: file, _records: () => data.owners, _optOuts: () => data.optOuts, _ownerCount: ownerCount, get revision() { return revision; } };
}
module.exports = { createOwnerData, aggregateHours, validHour, hourMs, DEFAULT_TTL_MS, ANONYMOUS_NAME };
