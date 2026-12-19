// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
// Keep raw feed rows out of the public file, request handlers and logs.
const { DEFAULTS } = require('./config');
const { buildSnapshot, publicEntry, privateHistory, writeAtomic } = require('./privacy');
const https = require('https');
const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 30;
let cfg = DEFAULTS;
let personal = privateHistory(cfg);

function configure(next, authority) {
    clearTimeout(expiry);
    cfg = { ...DEFAULTS, ...next };
    personal = privateHistory(cfg, authority);
    return cfg;
}

function config() { return cfg; }

// ---------------------------------------------------------------- 日志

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

// ---------------------------------------------------------------- 状态

function emptyState() {
    return {
        v: 5,
        leftmarks: {},      // 记录点（左界）：slot('rate|total' 等) -> 时间戳
        leftmarksAt: 0,
        logline: null,      // 增速纵轴「线性/对数」分界（分/分钟）
        loglineAt: 0,
        entries: [],        // 快照数组，按 t 升序
        engineEvents: [],
        engineInfo: null,
        engineUpdatedAt: 0,
        lastSampleAt: 0,
        lastError: null,
        upstreamAt: null,
        upstreamDay: null,
        createdAt: Date.now()
    };
}

const state = emptyState();

function sanitizeEngineEvents(events) {
    const list = Array.isArray(events) ? events : [];
    const nativeFirst = Object.create(null);
    for (const e of list) {
        if (!e || e.kind !== 'native' || !e.engine) continue;
        if (nativeFirst[e.engine] == null || e.t < nativeFirst[e.engine]) nativeFirst[e.engine] = e.t;
    }
    // native 已经先于该 upstream 事件发布时，这条 upstream 只是重启后的补记噪声
    return list.filter(e => !(e && e.kind === 'upstream' && e.engine &&
        nativeFirst[e.engine] != null && e.t > nativeFirst[e.engine]));
}

function loadState({ readOnly = false } = {}) {
    Object.assign(state, emptyState());
    if (!readOnly) {
        personal.load(Date.now());
        scheduleExpiry();
    }
    if (!fs.existsSync(cfg.dataFile)) return state;
    const raw = JSON.parse(fs.readFileSync(cfg.dataFile, 'utf8'));
    if (raw.v !== 5 || !Array.isArray(raw.entries)) {
        throw new Error('Use a clean v5 aggregate file. Legacy data must be retired separately.');
    }
    state.entries = raw.entries.map(publicEntry).filter(Boolean);
    state.engineEvents = sanitizeEngineEvents(raw.engineEvents);
    state.engineInfo = raw.engineInfo || null;
    state.engineUpdatedAt = Number(raw.engineUpdatedAt) || 0;
    state.leftmarks = raw.leftmarks || {};
    state.leftmarksAt = Number(raw.leftmarksAt) || 0;
    state.logline = Number.isFinite(raw.logline) ? raw.logline : null;
    state.loglineAt = Number(raw.loglineAt) || 0;
    state.lastSampleAt = Number(raw.lastSampleAt) || 0;
    state.upstreamAt = state.lastSampleAt ? new Date(state.lastSampleAt).toISOString() : null;
    state.upstreamDay = state.upstreamAt?.slice(0, 10) ?? null;
    state.lastError = raw.lastError ? 'sample unavailable' : null;
    if (!cfg.demo && !readOnly) {
        compact();
        if (state.entries.length !== raw.entries.length) save();
        scheduleExpiry();
    }
    return state;
}

function save() {
    if (cfg.demo) return;
    writeAtomic(cfg.dataFile, {
        ...state,
        entries: state.entries.map(publicEntry).filter(Boolean),
        lastError: state.lastError ? 'sample unavailable' : null
    });
}

// ---------------------------------------------------------------- 上游

function fetchJson(url, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
        let settled = false;
        let hard = null;
        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            if (hard) clearTimeout(hard);
            fn(value);
        };
        // 总时长兜底：GitHub 的 releases 可能不紧不慢地吐数据，socket idle timeout 不一定能打断
        hard = setTimeout(() => {
            try { req.destroy(); } catch (e) { /* ignore */ }
            finish(reject, new Error('上游请求超时（总时长）'));
        }, timeoutMs + 2000);
        const req = https.get(url, {
            headers: {
                'user-agent': 'Mozilla/5.0 (compatible; dc-wfsim-stats/1.0)',
                'accept': 'application/json,text/plain,*/*',
                'cache-control': 'no-cache'
            },
            timeout: timeoutMs
        }, res => {
            if (res.statusCode !== 200) {
                res.resume();
                return finish(reject, new Error('上游返回 HTTP ' + res.statusCode));
            }
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                try { finish(resolve, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
                catch (e) { finish(reject, new Error('上游响应不是合法 JSON')); }
            });
        });
        req.on('timeout', () => {
            req.destroy();
            finish(reject, new Error('上游请求超时'));
        });
        req.on('error', e => finish(reject, e));
    });
}

async function recordSnapshot(snap, opts = {}) {
    if (cfg.demo) throw new Error('demo is read-only');
    const now = opts.t ?? Date.now();
    const latest = state.lastSampleAt;
    const t = snap.at;
    if (t < latest || t > now || t <= now - Math.max(2 * cfg.sampleMs, 2 * 3600e3)) {
        throw new Error('stale or future feed');
    }
    // Process revocations before duplicate / empty snapshot handling.
    const curvePoints = await personal.record(snap, now, t > latest);
    compact(now);
    if (!snap.total) {
        state.lastError = 'sample unavailable';
        save();
        return { added: false, skipped: 'zero', curvePoints };
    }
    const added = !!snap.entry && t > state.lastSampleAt;
    if (added) state.entries.push(snap.entry);
    scheduleExpiry();
    state.lastSampleAt = Math.max(state.lastSampleAt, t);
    state.upstreamAt = new Date(state.lastSampleAt).toISOString();
    state.upstreamDay = state.upstreamAt.slice(0, 10);
    state.lastError = null;
    save();
    return { added, curvePoints };
}

function compact(now = Date.now()) {
    state.entries = state.entries.filter(e => e.t > now - KEEP_DAYS * 86400e3 && e.t <= now);
    personal.compact(now);
}

// Retention continues during an outage, even with no reader or new snapshot.
let expiry;
function scheduleExpiry(retry = false) {
    clearTimeout(expiry);
    if (cfg.demo) return;
    const first = state.entries[0]?.t ?? Infinity;
    const next = Math.min(first + KEEP_DAYS * 86400e3, personal.nextExpiry());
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

/** 按采样间隔抽稀：同一个 stepMs 桶里只留最后一条（导出用） */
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

async function sampleOnce(opts = {}) {
    if (cfg.demo) throw new Error('demo is read-only');
    try {
        const json = await fetchJson(cfg.upstream);
        return await recordSnapshot(buildSnapshot(json), opts);
    } catch (error) {
        state.lastError = 'sample unavailable';
        compact();
        save();
        throw error;
    }
}

// ---------------------------------------------------------------- 采样循环

let sampling = false;
let sampleTimer = null;
let lastAttemptAt = 0;
let started = false;

async function tickSample() {
    if (sampling) return;
    sampling = true;
    lastAttemptAt = Date.now();
    let nextDelay = cfg.sampleMs;
    try {
        const res = await sampleOnce();
        log('[sample]', res.added ? 'new aggregate' : 'unchanged', state.entries.length);
    } catch {
        nextDelay = 60e3;
        log('[sample] unavailable, retry in 60s');
    } finally {
        sampling = false;
        clearTimeout(sampleTimer);
        sampleTimer = setTimeout(tickSample, nextDelay);
        if (sampleTimer.unref) sampleTimer.unref();
    }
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

// ---------------------------------------------------------------- 计算引擎事件

/**
 * 两路数据源：
 *   1) wfsim.app/release.json —— 上游当前 engine/wasm/data，权威且轻量
 *   2) GitHub simfleet releases 的 engine-<12hex> —— native 构建是否已发布，带 exact published_at
 * 只把「native 发布」当精确时间点；上游换了但 native 还没发布时，按首次观察到的时间记一条回退事件。
 */
let engineTimer = null;
let engineBusy = false;

function shortEngine(id) { return String(id || '').slice(0, 12); }

function addEngineEvent(events, ev) {
    if (!ev || !ev.id || !isFinite(ev.t)) return false;
    if (events.some(x => x.id === ev.id)) return false;
    events.push(ev);
    return true;
}

async function fetchNativeReleases(engine) {
    let list = null;
    // 优先只查当前上游对应的精确 tag：比全量 releases 小得多，轮询时不会被 293KB 拖到超时
    if (engine && /^[0-9a-f]{12}$/i.test(String(engine))) {
        try {
            const one = await fetchJson('https://api.github.com/repos/superexboom/simfleet/releases/tags/engine-' +
                encodeURIComponent(engine), 15000);
            if (one && one.tag_name) list = [one];
        } catch (e) {
            if (/HTTP 404/.test(String(e && e.message))) {
                // 当前上游还没发布 native：不要为了一个不存在的 tag 去拉 293KB 全量列表
                log('[engine] 当前上游 ' + shortEngine(engine) + ' 的 native 尚未发布');
                if (state.engineEvents && state.engineEvents.length) list = [];
            } else {
                log('[engine] 精确 tag 查询失败，回退全量列表：' + (e && e.message));
            }
        }
    }
    if (!list) list = await fetchJson(cfg.engineReleasesUrl, 25000);
    if (!Array.isArray(list)) throw new Error('GitHub releases 不是数组');
    const out = [];
    for (const r of list) {
        if (!r || r.draft) continue;
        const m = /^engine-([0-9a-f]{12})$/i.exec(String(r.tag_name || ''));
        if (!m) continue;
        const t = Date.parse(r.published_at || r.created_at || '');
        if (!isFinite(t)) continue;
        out.push({
            id: 'native:engine-' + m[1],
            kind: 'native',
            engine: m[1],
            t,
            tag: r.tag_name,
            url: r.html_url || ''
        });
    }
    return out;
}

async function pollEngine() {
    if (cfg.demo) return;
    if (engineBusy) return;
    engineBusy = true;
    try {
        let rel = null, natives = null;
        try { rel = await fetchJson(cfg.engineUrl, 20000); } catch (e) { log('[engine] release.json 失败：' + e.message); }

        const now = Date.now();
        const prevEngine = state.engineInfo && state.engineInfo.upstream && state.engineInfo.upstream.engine;
        let changed = false;

        let up = null;
        if (rel && /^[0-9a-f]{12}$/i.test(String(rel.engine || ''))) {
            up = {
                engine: rel.engine,
                wasm: rel.wasm || null,
                data: rel.data || null,
                release: rel.release || null,
                commit: rel.commit || null,
                protocols: Array.isArray(rel.protocols_served) ? rel.protocols_served : null,
                seenAt: now
            };
        }

        // 拿到上游版本后再查 native：精确 tag 只需几 KB，避免全量 releases 超时
        try { natives = await fetchNativeReleases(up && up.engine); } catch (e) { log('[engine] GitHub releases 失败：' + e.message); }

        if (natives) {
            for (const ev of natives) {
                if (addEngineEvent(state.engineEvents, ev)) changed = true;
            }
        }

        const currentNative = up && natives ? (natives.find(x => x.engine === up.engine) || null) : null;
        // 只有 upstream 已切换且 native 尚未发布时才记「官方回退」；已发布 native 的引擎不补 upstream 噪声
        if (up && natives && !currentNative && prevEngine !== up.engine) {
            if (addEngineEvent(state.engineEvents, {
                id: 'upstream:' + up.engine,
                kind: 'upstream',
                engine: up.engine,
                t: now,
                wasm: up.wasm,
                data: up.data,
                release: up.release
            })) changed = true;
        }

        if (up || natives) {
            const sorted = state.engineEvents.slice().sort((a, b) => a.t - b.t);
            const cutoff = now - 400 * 86400e3;
            state.engineEvents = sorted.filter(e => e.t >= cutoff).slice(-600);
            const latestNative = state.engineEvents.filter(e => e.kind === 'native').slice(-1)[0] || null;
            state.engineInfo = {
                upstream: up,
                native: latestNative,
                fallback: up && natives ? !currentNative : null,
                nativeKnown: !!natives,
                checkedAt: now
            };
            state.engineUpdatedAt = now;
            changed = true;
        }

        if (changed) {
            save();
            const evs = state.engineEvents.filter(e => e.kind === 'native');
            log('[engine] 事件 ' + state.engineEvents.length + ' 条（native ' + evs.length + '），当前上游 ' +
                (up ? shortEngine(up.engine) : '?') + '，native 最新 ' +
                (state.engineInfo && state.engineInfo.native ? shortEngine(state.engineInfo.native.engine) : '无'));
        }
    } catch (e) {
        log('[engine] 检查失败：' + (e && e.message));
    } finally {
        engineBusy = false;
        clearTimeout(engineTimer);
        engineTimer = setTimeout(pollEngine, cfg.enginePollMs);
        if (engineTimer.unref) engineTimer.unref();
    }
}

function engineOlderThan(ms) {
    return Date.now() - Number((state.engineInfo && state.engineInfo.checkedAt) || 0) > ms;
}

/** 启动后台循环；demo 模式不启动（只读样本，不碰上游、不写盘） */
function start() {
    if (started) return;
    started = true;
    if (cfg.demo) return;
    tickSample();
    pollEngine();
}

// ---------------------------------------------------------------- 清空

function resetHistory() {
    const n = state.entries.length;
    state.entries = [];
    personal.reset();
    state.lastSampleAt = 0;
    state.upstreamAt = null;
    state.upstreamDay = null;
    state.lastError = null;
    save(true);
    log('[reset] 已清空 ' + n + ' 条历史');
    return { cleared: n };
}

/** 记录点（左界）：CLI 写入，服务端只读 */
function setLeftmarks(marks, now = Date.now()) {
    state.leftmarks = marks;
    state.leftmarksAt = now;
    save(true);
    log('[leftmarks] 更新记录点 ' + Object.keys(marks).length + ' 条');
    return { marks: state.leftmarks, updatedAt: state.leftmarksAt };
}

/** 纵轴分界：CLI 写入，服务端只读 */
function setLogline(value, now = Date.now()) {
    state.logline = value;
    state.loglineAt = now;
    save(true);
    log('[logline] 更新纵轴分界 = ' + (value == null ? '关闭' : value));
    return { value: state.logline, updatedAt: state.loglineAt };
}

module.exports = {
    configure,
    config,
    state,
    loadState,
    save,
    log,
    readCurve: (token, days) => personal.read(token, days, feedStale),
    withdraw: id => personal.withdraw(id),
    stopExpiry: () => clearTimeout(expiry),
    buildSnapshot,
    recordSnapshot,
    compact,
    entriesWithin,
    thinByInterval,
    queryDays,
    sampleOnce,
    start,
    lastAttempt,
    pollEngine,
    engineOlderThan,
    resetHistory,
    setLeftmarks,
    setLogline,
    lastFeedAt,
    feedStale,
    KEEP_DAYS
};
