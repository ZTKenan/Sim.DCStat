// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const DAY = 86400e3;
const MIN_GROUP = 5;
const HOUR = 3600e3;
const BOUNDS = [1e6, 1e7, 1e8];
const validPoints = n => Number.isSafeInteger(n) && n >= 0;
const validProfile = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);

function writeAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + '.tmp';
    try {
        fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flush: true });
        fs.renameSync(temp, file);
    } finally {
        fs.rmSync(temp, { force: true });
    }
}

// The same allowlist applies at ingestion, reload and HTTP serialization.
// A small bin also suppresses its complement, which subtraction could recover.
function publicEntry(row) {
    if (!row || !validPoints(row.t) || !validPoints(row.n) || row.n < MIN_GROUP ||
        !validPoints(row.g?.t) || !row.g.t) return null;
    const out = { t: row.t, n: row.n, g: { t: row.g.t } };
    const bins = row.bins;
    if (Array.isArray(bins) && bins.length === BOUNDS.length + 1 &&
        bins.every(n => validPoints(n) && (!n || n >= MIN_GROUP)) &&
        bins.reduce((a, b) => a + b, 0) === row.n) out.bins = bins.slice();
    return out;
}

function buildSnapshot(feed) {
    const all = feed?.rankings?.all;
    if (!Array.isArray(all) || !all.length) throw new Error('missing rankings.all');
    const at = Date.parse(feed.at);
    if (!validPoints(at)) throw new Error('invalid feed timestamp');
    const seen = new Set(), candidates = new Map(), denied = new Set();
    const bins = Array(BOUNDS.length + 1).fill(0);
    let total = 0;
    for (const row of all) {
        if (row?.key == null || seen.has(String(row.key))) continue;
        if (!validPoints(row.points)) throw new Error('invalid points');
        seen.add(String(row.key));
        total += row.points;
        bins[BOUNDS.filter(x => row.points >= x).length]++;
        const profile = String(row.profile ?? '');
        if (!validProfile(profile)) continue;
        if (row.curve === true && typeof row.name === 'string' && row.name.trim()) {
            candidates.set(profile, row.points);
        } else if (row.curve === false || !row.name?.trim?.()) {
            denied.add(profile);
        }
    }
    if (!seen.size || !validPoints(total)) throw new Error('invalid rankings.all');
    return { at, total, candidates, denied, entry: publicEntry({ t: at, n: seen.size, g: { t: total }, bins }) };
}

// A hanging session or consent lookup must fail closed too.
async function lookup(authority, method, value) {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
        return await Promise.race([
            authority[method](value, signal),
            new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('authority timeout'))))
        ]);
    } finally {
        clearTimeout(timer);
    }
}

// Host integration is injected in process. Only the host can resolve a session,
// confirm a consent interval, or deliver a withdrawal. The public listener has
// no administrative routes or identity headers.
function privateHistory(cfg, authority) {
    const file = cfg.dataFile + '.private';
    const series = new Map();
    const retention = Math.min(30, Math.max(1, cfg.curveKeepDays)) * DAY;
    let revision = 0;
    let dirty = false;

    function flush() {
        if (!dirty || cfg.demo) return;
        if (series.size) writeAtomic(file, { v: 1, curves: Object.fromEntries(series) });
        else fs.rmSync(file, { force: true });
        dirty = false;
    }

    function drop(id) {
        if (series.delete(id)) {
            dirty = true;
            revision++;
        }
    }

    function compact(now) {
        for (const [id, curve] of series) {
            const pts = curve.pts.filter(([t]) => t > now - retention && t >= curve.since && t <= now);
            if (!pts.length) drop(id);
            else if (pts.length !== curve.pts.length) {
                curve.pts = pts;
                dirty = true;
            }
        }
        flush();
    }

    function load(now) {
        series.clear();
        if (cfg.demo) return;
        fs.rmSync(file + '.tmp', { force: true });
        if (!fs.existsSync(file)) return;
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw.v !== 1 || !raw.curves) throw new Error('unexpected private history format');
        for (const [id, rec] of Object.entries(raw.curves)) {
            if (!validProfile(id) || !validPoints(rec?.since) || !Array.isArray(rec.pts) ||
                !rec.pts.every(p => Array.isArray(p) && p.length === 2 && p.every(validPoints))) {
                throw new Error('invalid private history');
            }
            series.set(id, { since: rec.since, pts: rec.pts });
        }
        compact(now);
    }

    function withdraw(profile) {
        // Fence a sample which started before the first point was committed.
        revision++;
        drop(String(profile));
        flush();
    }

    function reconcile(id, grant, now) {
        if (grant?.named === false || grant?.curve === false) {
            drop(id);
            return false;
        }
        if (grant?.named !== true || grant.curve !== true || !validPoints(grant.since)
            || grant.since === 0 || grant.since > now) return null;
        if (series.has(id) && series.get(id).since !== grant.since) drop(id);
        return true;
    }

    async function record(snap, now, append) {
        compact(now);
        for (const id of snap.denied) {
            if (series.has(id) && series.get(id).since <= snap.at) drop(id);
        }
        flush();
        // Include former members so a change to anonymity can be confirmed even
        // when the public feed no longer has a row carrying the old profile.
        const ids = [...new Set([...series.keys(), ...snap.candidates.keys()])];
        if (cfg.demo || !authority || !ids.length) return 0;
        const before = revision;
        const grants = await lookup(authority, 'current', ids).catch(() => null);
        if (revision !== before || !(grants instanceof Map)) return 0;
        let added = 0;
        for (const id of ids) {
            const grant = grants.get(id);
            if (!reconcile(id, grant, now) || !append || !snap.total || snap.denied.has(id) ||
                !snap.candidates.has(id) || snap.at < grant.since || snap.at <= now - retention) continue;
            const curve = series.get(id) || { since: grant.since, pts: [] };
            if (curve.pts.length && snap.at - curve.pts.at(-1)[0] < HOUR) continue;
            curve.pts.push([snap.at, snap.candidates.get(id)]);
            series.set(id, curve);
            dirty = true;
            added++;
        }
        flush();
        return added;
    }

    async function read(token, days, feedUnavailable) {
        const unavailable = { status: 503, curve: null };
        const signedOut = { status: 401, curve: null };
        if (!token || cfg.demo) return signedOut;
        if (!authority) return unavailable;
        const id = await lookup(authority, 'session', token);
        if (id == null) return signedOut;
        if (!validProfile(id)) return unavailable;
        const before = revision;
        const grants = await lookup(authority, 'current', [id]);
        if (before !== revision) return unavailable;
        const now = Date.now();
        const enabled = reconcile(id, grants.get(id), now);
        compact(now);
        if (enabled === null || feedUnavailable()) return unavailable;
        const record = series.get(id);
        const pts = record?.pts.filter(([t]) => !days || t > now - days * DAY);
        return { status: 200, curve: enabled && pts?.length ? { pts } : null };
    }

    function reset() {
        series.clear();
        revision++;
        dirty = true;
        flush();
    }

    function nextExpiry() {
        let next = Infinity;
        for (const record of series.values()) next = Math.min(next, record.pts[0][0] + retention);
        return next;
    }
    return { load, record, read, withdraw, compact, reset, nextExpiry };
}

module.exports = { publicEntry, buildSnapshot, privateHistory, writeAtomic, BOUNDS, MIN_GROUP };
