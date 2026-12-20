// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const { DEFAULTS } = require('./config');
const { publicEntry } = require('./privacy');
const fs = require('node:fs');
const path = require('node:path');

const KEEP_DAYS = 30;
let cfg = DEFAULTS;
let expiry, sampleTimer, controller;
let lastAttemptAt = 0;

function stop() {
    clearTimeout(expiry);
    clearTimeout(sampleTimer);
    controller?.abort();
    controller = undefined;
}

function configure(next) {
    stop();
    lastAttemptAt = 0;
    cfg = { ...DEFAULTS, ...next };
    return cfg;
}

function log(...args) {
    const line = new Date().toISOString() + ' ' + args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    console.log(line);
    if (cfg.demo) return;
    try {
        const dir = path.dirname(cfg.logFile);
        fs.mkdirSync(dir, { recursive: true });
        if (fs.existsSync(cfg.logFile) && fs.statSync(cfg.logFile).size > 4 * 1024 * 1024) {
            fs.renameSync(cfg.logFile, cfg.logFile + '.1');
        }
        fs.appendFileSync(cfg.logFile, line + '\n');
    } catch (e) { /* 日志失败不影响主流程 */ }
}

function emptyState() {
    return {
        v: 5, entries: [], lastSampleAt: 0, lastError: null,
        upstreamAt: null, upstreamDay: null,
        leftmarks: {}, leftmarksAt: 0, logline: null, loglineAt: 0
    };
}

const state = emptyState();

function loadState({ readOnly = false } = {}) {
    Object.assign(state, emptyState());
    if (!fs.existsSync(cfg.dataFile)) return state;
    const raw = JSON.parse(fs.readFileSync(cfg.dataFile, 'utf8'));
    if (raw?.v !== 5 || !Array.isArray(raw.entries)) {
        throw new Error('Use a clean v5 aggregate file. Legacy data must be retired separately.');
    }
    const entries = raw.entries.map(publicEntry).filter(Boolean);
    if (entries.some((row, i) => i && row.t <= entries[i - 1].t)) throw new Error('unordered aggregates');
    state.entries = entries;
    state.leftmarks = Object.fromEntries(Object.entries(raw.leftmarks || {}).filter(([slot, t]) =>
        /^[a-z]+\|[a-z]+$/.test(slot) && Number.isSafeInteger(t)));
    state.leftmarksAt = Number(raw.leftmarksAt) || 0;
    state.logline = Number.isFinite(raw.logline) ? raw.logline : null;
    state.loglineAt = Number(raw.loglineAt) || 0;
    state.lastError = raw.lastError ? 'sample unavailable' : null;
    if (cfg.demo) setLatest();
    else compact();
    if (!cfg.demo && !readOnly) {
        if (JSON.stringify(state.entries) !== JSON.stringify(raw.entries)) save();
        scheduleExpiry();
    }
    return state;
}

function setLatest() {
    state.lastSampleAt = state.entries.at(-1)?.t ?? 0;
    state.upstreamAt = state.lastSampleAt ? new Date(state.lastSampleAt).toISOString() : null;
    state.upstreamDay = state.upstreamAt?.slice(0, 10) ?? null;
}

function save() {
    if (cfg.demo) return;
    const file = cfg.dataFile;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + '.tmp';
    try {
        fs.writeFileSync(temp, JSON.stringify({ ...state, entries: state.entries.map(publicEntry).filter(Boolean) }),
            { mode: 0o600, flush: true });
        fs.renameSync(temp, file);
    } finally {
        fs.rmSync(temp, { force: true });
    }
}

function recordSnapshot(row, now = Date.now()) {
    if (cfg.demo) throw new Error('demo is read-only');
    const entry = publicEntry(row);
    if (!entry) return { added: false, skipped: 'small' };
    const t = entry.t;
    if (t < state.lastSampleAt || t > now || t <= now - Math.min(KEEP_DAYS * 86400e3, Math.max(2 * cfg.sampleMs, 2 * 3600e3))) {
        throw new Error('stale or future aggregate');
    }
    // Never publish two breakdowns for one timestamp.
    const added = t > state.lastSampleAt;
    if (added) state.entries.push(entry);
    compact(now);
    state.lastError = null;
    save();
    scheduleExpiry();
    return { added };
}

function compact(now = Date.now()) {
    state.entries = state.entries.filter(e => e.t > now - KEEP_DAYS * 86400e3 && e.t <= now);
    setLatest();
}

// Retention continues during an outage, even with no reader or new snapshot.
function scheduleExpiry(retry = false) {
    clearTimeout(expiry);
    if (cfg.demo) return;
    const first = state.entries[0]?.t ?? Infinity;
    const next = first + KEEP_DAYS * 86400e3;
    if (!retry && !Number.isFinite(next)) return;
    const delay = retry ? 60000 : Math.max(1, Math.min(next - Date.now(), 86400e3));
    expiry = setTimeout(() => {
        try {
            compact();
            save();
            scheduleExpiry();
        } catch {
            log('[retention] storage unavailable');
            scheduleExpiry(true);
        }
    }, delay);
    expiry.unref();
}

function entriesWithin(days) {
    const now = cfg.demo ? state.lastSampleAt : Date.now();
    const cut = now - (days || KEEP_DAYS) * 86400e3;
    return state.entries.filter(e => e.t > cut && e.t <= now).map(publicEntry).filter(Boolean);
}

/** 按采样间隔抽稀：同一个 stepMs 桶里只留最后一条 */
function thinByInterval(entries, stepMs) {
    const out = [];
    let bucket = null;
    for (let i = 0; i < entries.length; i++) {
        const b = Math.floor(entries[i].t / stepMs);
        if (b === bucket) { out[out.length - 1] = entries[i]; continue; }
        bucket = b;
        out.push(entries[i]);
    }
    return out;
}

/** 从 URL 取 days 参数：没传用 defaultDays，0 表示全部 */
function queryDays(query, defaultDays) {
    if (!query.has('days')) return defaultDays;
    const n = Number(query.get('days'));
    if (!isFinite(n) || n < 0) return defaultDays;
    return Math.min(KEEP_DAYS, Math.round(n));
}

// This endpoint is explicitly configured by the operator. A legacy leaderboard
// URL must never become an implicit fallback, even under an old config file.
function sourceURL() {
    if (!cfg.aggregateUrl) throw new Error('DC_AGGREGATE_URL is not configured');
    let url;
    try { url = new URL(cfg.aggregateUrl); }
    catch { throw new Error('expected a public HTTPS aggregate URL'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        /\/contributors(?:\.json)?\/?$/i.test(decodeURIComponent(url.pathname))) {
        throw new Error('expected a public HTTPS aggregate URL');
    }
    return url;
}

async function sampleOnce(signal) {
    if (cfg.demo) throw new Error('demo is read-only');
    const url = sourceURL();
    const timeout = AbortSignal.timeout(20000);
    try {
        const res = await fetch(url, {
            headers: { accept: 'application/json' }, credentials: 'omit', redirect: 'error',
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout
        });
        if (!res.ok || !/^application\/json\s*(;|$)/i.test(res.headers.get('content-type') || '')) {
            await res.body?.cancel();
            throw new Error('unavailable aggregate');
        }
        // A normal aggregate is under 200 bytes. Bound a misconfigured source
        // before parsing so even a large ranking document cannot be buffered.
        const chunks = [];
        let size = 0;
        for await (const chunk of res.body) {
            size += chunk.byteLength;
            if (size > 4096) throw new Error('oversize aggregate');
            chunks.push(chunk);
        }
        let row;
        try { row = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { throw new Error('invalid JSON'); }
        signal?.throwIfAborted();
        return recordSnapshot(row);
    } catch {
        signal?.throwIfAborted();
        state.lastError = 'sample unavailable';
        compact();
        save();
        throw new Error('aggregate sample unavailable');
    }
}

async function tickSample(signal) {
    lastAttemptAt = Date.now();
    let delay = cfg.sampleMs;
    try {
        const res = await sampleOnce(signal);
        log('[sample]', res.added ? 'new aggregate' : 'unchanged', state.entries.length);
    } catch {
        if (signal.aborted) return;
        delay = 60e3;
        log('[sample] unavailable, retry in 60s');
    }
    if (!signal.aborted) {
        sampleTimer = setTimeout(tickSample, delay, signal);
        sampleTimer.unref();
    }
}

function start() {
    if (cfg.demo || !cfg.aggregateUrl || controller) return;
    sourceURL();
    controller = new AbortController();
    tickSample(controller.signal);
}

function lastAttempt() { return lastAttemptAt || null; }

/** 最近一次成功从上游取到数据的时间；0 表示从未成功 */
function lastFeedAt() {
    return state.lastSampleAt || 0;
}

/** 上游多久没成功刷新就按「数据源失联」处理：至少 2 小时，或两个采样间隔 */
function feedStale(now = Date.now()) {
    const at = lastFeedAt();
    if (!at || state.lastError) return true;
    return now - at > Math.max(2 * cfg.sampleMs, 2 * 3600e3);
}

function resetHistory() {
    const n = state.entries.length;
    state.entries = [];
    clearTimeout(expiry);
    setLatest();
    state.lastError = null;
    save();
    log('[reset] 已清空 ' + n + ' 条历史');
    return { cleared: n };
}

/** 记录点（左界）：CLI 写入，服务端只读 */
function setLeftmarks(marks, now = Date.now()) {
    state.leftmarks = marks;
    state.leftmarksAt = now;
    save();
    log('[leftmarks] 更新记录点 ' + Object.keys(marks).length + ' 条');
    return { marks: state.leftmarks, updatedAt: state.leftmarksAt };
}

/** 纵轴分界：CLI 写入，服务端只读 */
function setLogline(value, now = Date.now()) {
    state.logline = value;
    state.loglineAt = now;
    save();
    log('[logline] 更新纵轴分界 = ' + (value == null ? '关闭' : value));
    return { value: state.logline, updatedAt: state.loglineAt };
}

module.exports = {
    configure, log, state, loadState, recordSnapshot, compact, entriesWithin, thinByInterval,
    queryDays, sampleOnce, start, stop, lastAttempt, resetHistory, setLeftmarks,
    setLogline, feedStale, KEEP_DAYS
};
