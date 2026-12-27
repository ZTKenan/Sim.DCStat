// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
// Opt-in public copies of an owner-authorized hourly ledger.
// Scope grant is NOT publish consent: a record is created only by an explicit publish call.
// Public records carry only effective name + per-hour aggregate points from the first full hour
// after that call. Device ids, labels, tokens, subjects and private viewing data never enter it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const HOUR_RE = /^\d{4}-\d\d-\d\dT\d\d$/;
const ID_RE = /^[a-f0-9]{32}$/;
const MAX_ROWS = 20000;
const DEFAULT_TTL_MS = 30 * 86400e3;

function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function nextWholeHour(ms) { return new Date(Math.ceil((ms + 1) / 3600e3) * 3600e3).toISOString().slice(0, 13); }
function hourMs(h) { return Date.parse(h + ':00:00Z'); }
function labelOf(me) { return String(me.display_name || me.username || '已授权的本人'); }

function createPublicLedgers(opts) {
    opts = opts || {};
    const file = opts.file;
    if (!file) throw new Error('public ledger store needs a file path');
    const apiBase = String(opts.apiBase || 'https://wfsim.app').replace(/\/$/, '');
    const fetchImpl = opts.fetch || fetch;
    const now = opts.now || Date.now;
    const ttlMs = Math.max(60e3, Number(opts.ttlMs || DEFAULT_TTL_MS));
    const upstreamTimeoutMs = Number(opts.upstreamTimeoutMs || 20000);
    let data = { v: 1, records: [] };

    function readStore() {
        try {
            if (!fs.existsSync(file)) return;
            const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (!raw || raw.v !== 1 || !Array.isArray(raw.records)) return;
            data.records = raw.records.filter(r => r && typeof r.id === 'string' && ID_RE.test(r.id) && Array.isArray(r.hours) && Array.isArray(r.ownerKeys));
        } catch (e) { console.error('[public-ledgers] read failed:', e.message); }
    }
    function writeStore() {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
        fs.renameSync(tmp, file);
    }
    function sweep(nowMs) {
        const before = data.records.length;
        data.records = data.records.filter(r => Number(r.expiresAt) > nowMs);
        if (data.records.length !== before) writeStore();
        return before - data.records.length;
    }
    function publicView(r, detail) {
        const hours = r.hours || [];
        let points = 0; for (const h of hours) points += Number(h.points) || 0;
        const out = {
            id: r.id, label: r.label, username: r.username,
            publishedAt: r.publishedAt, updatedAt: r.updatedAt, expiresAt: r.expiresAt,
            startHour: r.startHour, hoursCount: hours.length,
            firstHour: hours.length ? hours[0].hour : null,
            lastHour: hours.length ? hours[hours.length - 1].hour : null,
            points: points
        };
        if (detail) out.hours = hours.map(h => ({ hour: h.hour, points: h.points }));
        return out;
    }
    function list() { sweep(now()); return data.records.slice().sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt)).map(r => publicView(r, false)); }
    function detail(id) { sweep(now()); if (!ID_RE.test(String(id || ''))) return null; const r = data.records.find(x => x.id === id); return r ? publicView(r, true) : null; }
    function aggregatePoints(rows, strict) {
        const totals = new Map();
        for (const row of rows || []) {
            if (!row || typeof row.hour !== 'string' || !HOUR_RE.test(row.hour)) { if (strict) return null; continue; }
            const p = Number(row.points);
            if (!Number.isSafeInteger(p) || p < 0) { if (strict) return null; continue; }
            totals.set(row.hour, (totals.get(row.hour) || 0) + p);
            if (totals.size > MAX_ROWS) return null;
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
    function classify(a, b) {
        if (!a || !b) return { status: 502, code: 'upstream_unreachable' };
        if (a.network || b.network) return { status: 502, code: 'upstream_unreachable' };
        if (a.status === 429 || b.status === 429) return { status: 429, code: 'upstream_busy' };
        if (a.status === 503 || b.status === 503) return { status: 503, code: 'upstream_unavailable' };
        if (a.status === 401 || b.status === 401) return { status: 401, code: 'invalid_token' };
        if (a.status === 403) return { status: 403, code: 'identity_required' };
        if (b.status === 403) return { status: 403, code: 'contribution_required' };
        return null;
    }

    async function publish(authorization, remember) {
        const m = /^Bearer +([^\s]+)$/i.exec(String(authorization || ''));
        if (!m) return { status: 401, body: { ok: false, error: 'missing_token' } };
        const token = m[1];
        const rs = await Promise.all([getOfficial('/api/v1/me', token), getOfficial('/api/v1/contribution/ledger?from=', token)]);
        const meR = rs[0], ledR = rs[1];
        const err = classify(meR, ledR);
        if (err) return { status: err.status, body: { ok: false, error: err.code } };
        const me = meR.body, led = ledR.body;
        if (!meR.ok || !me || me.ok !== true || typeof me.sub !== 'string' || !me.sub || typeof me.username !== 'string' || !me.username) return { status: 502, body: { ok: false, error: 'upstream_invalid_identity' } };
        if (!ledR.ok || !led || led.ok !== true || !Array.isArray(led.hours)) return { status: 502, body: { ok: false, error: 'upstream_invalid_ledger' } };
        const all = aggregatePoints(led.hours);
        if (!all) return { status: 502, body: { ok: false, error: 'upstream_invalid_ledger' } };
        const ts = now(); sweep(ts);
        const key = sha256('sim-dcstat-owner-v1\0' + me.sub);
        let r = data.records.find(x => x.ownerKeys.includes(key));
        if (!r && me.profile) r = data.records.find(x => x.profile && x.profile === me.profile);
        if (!r && !me.profile) r = data.records.find(x => !x.profile && x.username === me.username);
        if (!r) {
            r = { id: crypto.randomBytes(16).toString('hex'), publishedAt: ts, startHour: nextWholeHour(ts), ownerKeys: [] };
            data.records.push(r);
        }
        if (!r.ownerKeys.includes(key)) r.ownerKeys.push(key);
        r.label = labelOf(me);
        r.username = me.username;
        r.profile = typeof me.profile === 'string' && me.profile ? me.profile : null;
        r.updatedAt = ts; r.expiresAt = ts + ttlMs;
        r.hours = all.filter(h => h.hour >= r.startHour);
        const manageToken = 'wfsim_dc_pub_' + crypto.randomBytes(32).toString('base64url');
        r.manageHash = sha256(manageToken);
        r.table = 'hourly-total-only';
        writeStore();
        return { status: 200, body: { ok: true, manageToken: manageToken, ledger: publicView(r, true) } };
    }

    function validManage(record, token) {
        if (!record || typeof token !== 'string' || !token) return false;
        const got = Buffer.from(sha256(token), 'hex'), want = Buffer.from(String(record.manageHash || ''), 'hex');
        return got.length === want.length && crypto.timingSafeEqual(got, want);
    }
    function update(id, manageToken, rows) {
        const ts = now(); sweep(ts);
        const r = data.records.find(x => x.id === id);
        if (!r) return { status: 410, body: { ok: false, error: 'not_published' } };
        if (!validManage(r, manageToken)) return { status: 403, body: { ok: false, error: 'bad_manage_token' } };
        if (!Array.isArray(rows) || rows.length > MAX_ROWS) return { status: 400, body: { ok: false, error: 'invalid_rows' } };
        const all = aggregatePoints(rows, true);
        if (!all) return { status: 400, body: { ok: false, error: 'invalid_rows' } };
        r.hours = all.filter(h => h.hour >= r.startHour);
        r.updatedAt = ts; r.expiresAt = ts + ttlMs;
        writeStore();
        return { status: 200, body: { ok: true, ledger: publicView(r, true) } };
    }
    function unpublish(id, manageToken) {
        const ts = now(); sweep(ts);
        const r = data.records.find(x => x.id === id);
        if (!r) return { status: 200, body: { ok: true, removed: false, alreadyGone: true } };
        if (!validManage(r, manageToken)) return { status: 403, body: { ok: false, error: 'bad_manage_token' } };
        data.records = data.records.filter(x => x.id !== id);
        writeStore();
        return { status: 200, body: { ok: true, removed: true } };
    }

    readStore(); sweep(now());
    return { publish, update, unpublish, list, detail, _file: file, _ttlMs: ttlMs, _sweep: () => sweep(now()) };
}

module.exports = { createPublicLedgers, DEFAULT_TTL_MS, nextWholeHour, HOUR_RE, ID_RE };
