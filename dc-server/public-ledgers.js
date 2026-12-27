// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
// Owner-confirmed public hourly history. Permission to read is not consent to publish.
// Device details never enter this store: hourly aggregates only, no tokens/subjects.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const HOUR_RE = /^\d{4}-\d\d-\d\dT\d\d$/;
const ID_RE = /^[a-f0-9]{32}$/;
const MAX_ROWS = 200000;
const MAX_BACKFILL = 400000;
const DEFAULT_TTL_MS = 30 * 86400e3;
const ANONYMOUS_NAME = '未具名';

function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function nextWholeHour(ms) { return new Date(Math.ceil((ms + 1) / 3600e3) * 3600e3).toISOString().slice(0, 13); }
function rateOf(points) { return points / 60; }
function validHour(h) { return typeof h === 'string' && HOUR_RE.test(h) && !Number.isNaN(Date.parse(h + ':00:00Z')); }
function labelOf(me) { return String(me.display_name || me.username || ''); }
function validIdentity(me) { return !!(me && me.ok === true && typeof me.sub === 'string' && me.sub && typeof me.username === 'string' && me.username); }
function canonicalPublicId(s) { s = String(s || ''); if (ID_RE.test(s)) return s; if (s.startsWith('anon-') && ID_RE.test(s.slice(5))) return s; return null; }

function createPublicLedgers(opts) {
    opts = opts || {};
    const file = opts.file;
    if (!file) throw new Error('public ledger store needs a file path');
    const apiBase = String(opts.apiBase || 'https://wfsim.app').replace(/\/$/, '');
    const fetchImpl = opts.fetch || fetch;
    const now = opts.now || Date.now;
    const ttlMs = Math.max(60e3, Number(opts.ttlMs || DEFAULT_TTL_MS));
    const upstreamTimeoutMs = Number(opts.upstreamTimeoutMs || 20000);
    const onMerge = opts.onMerge || (() => {});
    const historyAdapter = opts.history || null;
    let data = { v: 2, records: [] };
    let revision = 0;

    function validStoredHour(h) { return h && HOUR_RE.test(String(h.hour)) && !Number.isNaN(Date.parse(h.hour + ':00:00Z')) && typeof h.points === 'number' && Number.isFinite(h.points) && h.points >= 0; }
    function readStore() {
        try {
            if (!fs.existsSync(file)) return;
            const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (!raw || (raw.v !== 1 && raw.v !== 2) || !Array.isArray(raw.records)) return;
            data.records = raw.records.filter(r => r && ID_RE.test(String(r.id)) && Array.isArray(r.hours) && Array.isArray(r.ownerKeys) && r.hours.every(validStoredHour)).map(r => {
                const anon = raw.v === 1 || r.table === 'hourly-total-only';
                return Object.assign({}, r, { publicId: typeof r.publicId === 'string' && ID_RE.test(r.publicId) ? r.publicId : (anon ? 'anon-' + r.id : r.id), named: !!r.named && !anon });
            }).sort((a, b) => Number(a.publishedAt) - Number(b.publishedAt));
        } catch (e) { console.error('[public-ledgers] read failed:', e.message); }
    }
    function writeStore() {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
        fs.renameSync(tmp, file);
    }
    function normalize() {
        let changed = data.v !== 2; data.v = 2;
        for (const r of data.records) {
            r.named = r.named === true && r.table !== 'hourly-total-only';
            if (!r.publicId || !canonicalPublicId(r.publicId)) { r.publicId = r.named ? r.id : 'anon-' + r.id; changed = true; }
            r.table = 'owner-confirmed-hourly-history'; r.visible = r.visible !== false;
        }
        if (changed) { revision++; writeStore(); }
    }
    function sweep(nowMs) {
        if (!Array.isArray(data.records)) return 0;
        const before = data.records.length;
        data.records = data.records.filter(r => Number(r.expiresAt) > nowMs);
        const removed = before - data.records.length;
        if (removed) { revision++; writeStore(); onMerge(); }
        return removed;
    }
    function aggregatePoints(rows, strict) {
        const totals = new Map();
        for (const row of rows || []) {
            if (!row || !validHour(row.hour)) { if (strict) return null; continue; }
            const p = Number(row.points);
            if (!Number.isFinite(p) || p < 0) { if (strict) return null; continue; }
            const v = (totals.get(row.hour) || 0) + p;
            if (!Number.isFinite(v) || totals.size > MAX_ROWS) return null;
            totals.set(row.hour, Math.round(v * 1e6) / 1e6);
        }
        return Array.from(totals, ([hour, points]) => ({ hour, points })).sort((a, b) => a.hour < b.hour ? -1 : a.hour > b.hour ? 1 : 0);
    }
    async function getOfficial(pathname, token) {
        try {
            const res = await fetchImpl(apiBase + pathname, { method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(upstreamTimeoutMs) });
            let body = null; try { body = await res.json(); } catch (e) {}
            return { status: res.status, ok: res.ok, body };
        } catch (e) { return { status: 0, network: true, body: null }; }
    }
    function upstreamError(led) {
        if (!led) return { status: 502, code: 'upstream_unreachable' };
        if (led.network) return { status: 502, code: 'upstream_unreachable' };
        if (led.status === 429) return { status: 429, code: 'upstream_busy' };
        if (led.status === 503) return { status: 503, code: 'upstream_unavailable' };
        if (led.status === 401) return { status: 401, code: 'invalid_token' };
        if (led.status === 403) return { status: 403, code: 'contribution_required' };
        return null;
    }
    function makeCapability() { return 'wfsim_dc_pub_' + crypto.randomBytes(32).toString('base64url'); }
    function publicIdentity(r) { return r.named ? { id: r.publicId, label: r.label, username: r.username, contributor: true } : { id: r.publicId, label: ANONYMOUS_NAME, username: '', contributor: false }; }
    function publicView(r) {
        const hours = r.hours || [], out = { id: r.publicId, ...publicIdentity(r), visible: r.visible !== false, publishedAt: r.publishedAt, updatedAt: r.updatedAt, expiresAt: r.expiresAt, hoursCount: hours.length, firstHour: hours.length ? hours[0].hour : null, lastHour: hours.length ? hours[hours.length - 1].hour : null, points: hours.reduce((s, h) => s + Number(h.points || 0), 0) };
        return out;
    }
    function payload(r, token) { return { ok: true, info: publicView(r), manageToken: token }; }
    function invalidate() { revision++; onMerge(); }

    async function publish(authorization, body) {
        const m = /^Bearer +([^\s]+)$/i.exec(String(authorization || ''));
        if (!m) return { status: 401, body: { ok: false, error: 'missing_token' } };
        const token = m[1];
        const optsIn = body || {};
        if (typeof optsIn.includeHistory !== 'boolean') return { status: 400, body: { ok: false, error: 'invalid_publication_options' } };
        if (Number(body.historyDays) !== 0 && (!Number.isInteger(body.historyDays) || body.historyDays < 1 || body.historyDays > 3650)) return { status: 400, body: { ok: false, error: 'invalid_publication_options' } };
        const ledR = await getOfficial('/api/v1/contribution/ledger?from=', token);
        const err = upstreamError(ledR);
        if (err) return { status: err.status, body: { ok: false, error: err.code } };
        const led = ledR.body;
        if (!ledR.ok || !led || led.ok !== true || !Array.isArray(led.hours)) return { status: 502, body: { ok: false, error: 'upstream_invalid_ledger' } };
        const all = aggregatePoints(led.hours);
        if (!all) return { status: 502, body: { ok: false, error: 'upstream_invalid_ledger' } };
        let officialPoints = null;
        try { const cr = await getOfficial('/api/v1/contribution', token); if (cr.ok && cr.body && cr.body.ok === true && Number.isFinite(Number(cr.body.points)) && Number(cr.body.points) >= 0) officialPoints = Number(cr.body.points); } catch (e) {}
        // A failed identity lookup must never silently downgrade a named publication.
        const meR = await getOfficial('/api/v1/me', token);
        const meErr = upstreamError(meR);
        if (meErr) return { status: meErr.status, body: { ok: false, error: meErr.code === 'contribution_required' ? 'identity_required' : meErr.code } };
        let me = null, named = false;
        if (meR.ok && validIdentity(meR.body)) { me = meR.body; named = true; }
        else if (meR.status === 403) { named = false; me = { sub: 'anon-token:' + sha256(token), username: '', display_name: '' }; }
        else return { status: 502, body: { ok: false, error: 'upstream_invalid_identity' } };
        if (optsIn.eraseBefore) {
            if (typeof optsIn.eraseBefore !== 'string' || !validHour(optsIn.eraseBefore)) return { status: 400, body: { ok: false, error: 'invalid_publication_options' } };
            if (named) return { status: 400, body: { ok: false, error: 'named_history_keeps_previous_hours' } };
        }
        const ts = now(); sweep(ts);
        const prior = typeof optsIn.resumeManage === 'string' ? data.records.find(x => validManage(x, optsIn.resumeManage)) : null;
        if (prior && prior.named) return { status: 401, body: { ok: false, error: 'identity_or_manage_required' } };
        const firstHour = all.length ? all[0].hour : nextWholeHour(ts);
        const publishedAt = ts;
        const portalCreated = typeof optsIn.publishedAt === 'number' && Number.isFinite(optsIn.publishedAt) ? Math.max(ts - 400 * 86400e3, Math.min(ts, Math.round(optsIn.publishedAt))) : ts;
        const consent = typeof optsIn.consentedAt === 'number' && Number.isFinite(optsIn.consentedAt) ? Math.max(publishedAt, Math.min(ts, Math.round(optsIn.consentedAt))) : publishedAt;
        const ownerKey = sha256('sim-dcstat-owner-v1\0' + me.sub);
        let r;
        if (me.profile) r = data.records.find(x => x.profile === me.profile);
        if (!r) r = data.records.find(x => x.named === named && x.ownerKeys.includes(ownerKey) && (named ? x.label + '\n' + x.username === labelOf(me) + '\n' + me.username : true));
        // With no identity permission only a site-issued explicit grant can retrieve
        // an earlier anonymous record; a new WFSim anonymous identity never adopts it.
        if (optsIn.resumeManage && typeof optsIn.resumeManage === 'string') {
            if (!prior || prior.named) return { status: 401, body: { ok: false, error: 'identity_or_manage_required' } };
            r = prior;
        }
        const created = !r;
        if (!r) r = { id: crypto.randomBytes(16).toString('hex'), publicId: named ? publicIdFor(me) : 'anon-' + crypto.randomBytes(16).toString('hex'), publishedAt, portalPublishedAt: portalCreated, consentedAt: consent, eraseBefore: named ? '' : nextWholeHour(otherConsent(data.records, ownerKey, consent, true)), ownerKeys: [] };
        function publicIdFor(m) { return m.profile ? sha256('sim-dcstat-named-history-v1\0' + m.profile).slice(0, 32) : sha256('sim-dcstat-named-history-v1\0' + m.sub).slice(0, 32); }
        // A named record must not share a slot with an anonymous row; retire its
        // anonymous scope atomically when the same account revokes identity privacy.
        if (named) {
            const sameOwnerOther = data.records.filter(x => x !== r && x.ownerKeys.includes(ownerKey) && x.named !== r.named);
            if (sameOwnerOther.length) { data.records = data.records.filter(x => !sameOwnerOther.includes(x)); r = r && data.records.find(x => x.id === r.id); }
        }
        if (!r) r = { id: crypto.randomBytes(16).toString('hex'), publicId: named ? publicIdFor(me) : 'anon-' + crypto.randomBytes(16).toString('hex'), publishedAt, portalPublishedAt: portalCreated, consentedAt: consent, eraseBefore: '', ownerKeys: [] };
        else if (created) r.ownerKeys = [];
        if (!r.ownerKeys.includes(ownerKey)) r.ownerKeys.push(ownerKey);
        r.named = named; r.label = named ? labelOf(me) : ANONYMOUS_NAME; r.username = named ? me.username : '';
        r.profile = named && typeof me.profile === 'string' && me.profile ? me.profile : null;
        r.table = 'owner-confirmed-hourly-history';
        // A membership without identity only proves account continuity, never a name.
        r.updatedAt = ts; r.expiresAt = ts + ttlMs; r.visible = true; r.hours = mergeHistory(r, all, named, optsIn, ts); if (officialPoints != null) r.officialPoints = officialPoints;
        if (created && historyAdapter) {
            data.records.push(r); writeStore();
            try {
                if (historyAdapter.replace) {
                                        const before = await historyAdapter.beforeRecall(r.publicId, r);
                    const actual = await historyAdapter.replace(r.publicId, r.hours, before, r);
                    r.hours = all.slice();
                } else {
                    await historyAdapter.apply(r.publicId, r.hours, r);
                }
            } catch (e) {
                data.records = data.records.filter(x => x.id !== r.id);
                writeStore(); invalidate();
                return { status: 503, body: { ok: false, error: 'history_store_unavailable' } };
            }
        }
        if (historyAdapter && !created) { try { historyAdapter.apply(r.publicId, r.visible ? r.hours : [], r.visible ? r : null, r); } catch (e) { return { status: 503, body: { ok: false, error: 'history_store_unavailable' } }; } }
        data.records.sort((a, b) => Number(a.publishedAt) - Number(b.publishedAt));
        const tokenOut = makeCapability();
        r.manageHash = sha256(tokenOut);
        writeStore(); invalidate();
        return { status: 200, body: payload(r, tokenOut) };
    }
    function hourMs(h) { return Date.parse(h + ':00:00Z'); }
    function otherConsent(records, ownerKey, consent, named) {
        const ts = records.filter(x => x.ownerKeys.includes(ownerKey) && x.named === named && typeof x.consentedAt === 'number').map(x => x.consentedAt);
        return ts.length ? Math.min(consent, ...ts) : consent;
    }
    function mergeHistory(r, all, named, opts, ts) {
        if (!opts.includeHistory) return [];
        if (!named) return all.filter(h => h.hour >= r.eraseBefore);
        // A named account can keep a continuous stash while it withdraws visibility,
        // but never publishes a previously unconsented historical hour.
        const first = opts.eraseBefore || r.eraseBefore || '';
        if (opts.replaceAll) return all.filter(h => h.hour >= first && (opts.historyDays === 0 || hourMs(h.hour) >= ts - opts.historyDays * 86400e3));
        const merged = new Map((r.hours || []).map(h => [h.hour, h.points]));
        for (const h of all) if (h.hour >= first && (opts.historyDays === 0 || hourMs(h.hour) >= ts - opts.historyDays * 86400e3)) merged.set(h.hour, h.points);
        return Array.from(merged, ([hour, points]) => ({ hour, points })).sort((a, b) => a.hour < b.hour ? -1 : a.hour > b.hour ? 1 : 0);
    }
    function validManage(record, token) {
        if (!record || typeof token !== 'string' || !token) return false;
        const got = Buffer.from(sha256(token), 'hex'), want = Buffer.from(String(record.manageHash || ''), 'hex');
        return got.length === want.length && crypto.timingSafeEqual(got, want);
    }
    function update(id, token, rows, opts) {
        const ts = now(); sweep(ts);
        const r = data.records.find(x => validManage(x, token) && (x.publicId === id || x.id === id));
        if (!r) return { status: 410, body: { ok: false, error: 'not_published' } };
        if (!Array.isArray(rows) || rows.length > MAX_ROWS) return { status: 400, body: { ok: false, error: 'invalid_rows' } };
        const all = aggregatePoints(rows, true);
        if (!all) return { status: 400, body: { ok: false, error: 'invalid_rows' } };
        opts = opts || {};
        if (typeof opts.public !== 'boolean') return { status: 400, body: { ok: false, error: 'invalid_publication_options' } };
        if (opts.public && !r.publishedAt) r.publishedAt = ts;
        if (opts.public && r.eraseBefore === null) r.eraseBefore = nextWholeHour(ts);
        if (opts.officialPoints != null && Number.isFinite(Number(opts.officialPoints)) && Number(opts.officialPoints) >= 0) r.officialPoints = Number(opts.officialPoints);
        r.visible = opts.public === true;
        if (r.named) {
            if (opts.includeHistory === false) r.hours = [];
            else if (opts.public) r.hours = mergeHistory(r, all, true, { ...opts, includeHistory: opts.includeHistory !== false }, ts);
            // Pausing leaves the named account's chosen hours available only to that account.
        } else r.hours = opts.public ? all.filter(h => h.hour >= r.eraseBefore) : [];
        r.updatedAt = ts; r.expiresAt = ts + ttlMs;
        if (historyAdapter) { try { historyAdapter.apply(r.publicId, opts.public ? r.hours : [], opts.public ? r : null, r); } catch (e) { return { status: 503, body: { ok: false, error: 'history_store_unavailable' } }; } }
        r.updatedAt = ts; r.expiresAt = ts + ttlMs;
        writeStore(); invalidate();
        return { status: 200, body: { ok: true, info: publicView(r) } };
    }
    function unpublish(id, token, remember) {
        const ts = now(); sweep(ts);
        const r = data.records.find(x => x.publicId === id || x.id === id);
        if (!r) return { status: 200, body: { ok: true, removed: false } };
        if (!validManage(r, token)) return { status: 403, body: { ok: false, error: 'bad_manage_token' } };
        if (r.named) { r.visible = false; } else { r.visible = false; r.hours = []; r.eraseBefore = nextWholeHour(ts); }
        r.updatedAt = ts; r.expiresAt = ts + ttlMs;
        if (historyAdapter) { try { historyAdapter.apply(r.publicId, [], null, r); } catch (e) { return { status: 503, body: { ok: false, error: 'history_store_unavailable' } }; } }
        writeStore(); invalidate();
        return { status: 200, body: { ok: true, removed: true, summary: publicView(r) } };
    }

    readStore(); normalize(); sweep(now());
    return { publish, update, unpublish, aggregatePoints, _file: file, _ttlMs: ttlMs, _sweep: () => sweep(now()), _records: () => data.records };
}
function createHistoryStore(opts) { return createPublicLedgers(opts); }
module.exports = { createPublicLedgers, createHistoryStore, DEFAULT_TTL_MS, nextWholeHour, HOUR_RE, ID_RE, ANONYMOUS_NAME, canonicalPublicId, rateOf, validHour };
