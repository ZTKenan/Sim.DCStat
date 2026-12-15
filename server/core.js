'use strict';
/**
 * 数据层：上游抓取、快照存储、历史抽稀、导入导出、引擎事件。
 *
 * 只依赖 Node 内置模块，不做任何 HTTP / 路径假设；server.js 与 tools/dc.js
 * 都通过 configure() 拿到同一份配置后复用这里的逻辑。读接口（server.js）
 * 只读不写；所有会改数据的操作（导入 / 清空 / 记录点 / 纵轴分界 / 强制采样）
 * 只在 CLI 里调用。
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

let TOP_N = 20;                 // 总榜/周榜/月榜各取前 N 名记为快照成员（configure 可改）
const KEEP_RAW_DAYS = 7;        // 最近 7 天保留全部采样
const KEEP_FINE_DAYS = 90;      // 90 天以内按小时抽稀，更早按 6 小时
const KEEP_DAYS = 400;          // 最多留 400 天
const DUP_HEARTBEAT_MS = 6 * 3600e3;
const CACHE_MS = 20e3;

const cfgDefaults = {
    dataFile: path.join(__dirname, 'data', 'dc-data.json'),
    logFile: path.join(__dirname, 'data', 'server.log'),
    upstream: 'https://cdn.wfsim.app/stats/contributors.json',
    engineUrl: 'https://wfsim.app/release.json',
    engineReleasesUrl: 'https://api.github.com/repos/superexboom/simfleet/releases?per_page=40',
    sampleMs: 60 * 60 * 1000,
    curveKeepDays: 30,
    enginePollMs: 5 * 60 * 1000,
    demo: false
};

let cfg = Object.assign({}, cfgDefaults);

function configure(next) {
    cfg = Object.assign({}, cfg, next || {});
    const topN = Math.floor(Number(cfg.topN));
    if (Number.isFinite(topN)) TOP_N = Math.max(1, Math.min(200, topN));
    return cfg;
}

function config() { return cfg; }

// ---------------------------------------------------------------- 日志

function log(...args) {
    const line = new Date().toISOString() + ' ' + args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    console.log(line);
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
        v: 3,
        nextId: 0,
        idMap: {},          // 上游 key -> 稳定整数 id
        profiles: {},       // 上游 profile -> 稳定整数 id（改名 / key 每日轮换都不会断）
        names: {},          // id -> 用户名（导出 v2 的 names 表；导入时以文件为准）
        leftmarks: {},      // 记录点（左界）：slot('rate|total' 等) -> 时间戳
        leftmarksAt: 0,
        logline: null,      // 增速纵轴「线性/对数」分界（分/分钟）
        loglineAt: 0,
        entries: [],        // 快照数组，按 t 升序
        curves: {},         // 公开期间的个人曲线：'p:<profile>' -> { name, pts:[[t,pts]] }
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

/**
 * 上游偶尔会返回「整张榜分数全是 0」的坏快照（站点故障产物），
 * 画出来是一条贴底的假线，而且会把增速 / 相对增速的窗口算歪，所以直接丢弃。
 */
function isZeroSnapshot(p) {
    if (!Array.isArray(p) || !p.length) return false;
    for (const v of p) if (Number(v) > 0) return false;
    return true;
}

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

function loadState() {
    try {
        if (!fs.existsSync(cfg.dataFile)) return state;
        const raw = JSON.parse(fs.readFileSync(cfg.dataFile, 'utf8'));
        if (!raw || !Array.isArray(raw.entries)) return state;
        const before = raw.entries.length;
        state.entries = raw.entries.filter(e => e && typeof e.t === 'number' && Array.isArray(e.p) && !isZeroSnapshot(e.p));
        if (before !== state.entries.length) log('[load] 丢弃全 0 坏快照 ' + (before - state.entries.length) + ' 条');
        const loadedEngineEvents = Array.isArray(raw.engineEvents) ? raw.engineEvents.filter(e => e && e.id && typeof e.t === 'number') : [];
        state.engineEvents = sanitizeEngineEvents(loadedEngineEvents);
        if (loadedEngineEvents.length !== state.engineEvents.length) {
            log('[engine] 清理 ' + (loadedEngineEvents.length - state.engineEvents.length) + ' 条 native 已发布后的 upstream 补记');
        }
        state.engineInfo = raw.engineInfo && typeof raw.engineInfo === 'object' ? raw.engineInfo : null;
        state.engineUpdatedAt = Number(raw.engineUpdatedAt) || 0;
        state.idMap = raw.idMap && typeof raw.idMap === 'object' ? raw.idMap : {};
        state.profiles = raw.profiles && typeof raw.profiles === 'object' ? raw.profiles : {};
        state.names = raw.names && typeof raw.names === 'object' ? raw.names : {};
        state.leftmarks = raw.leftmarks && typeof raw.leftmarks === 'object' ? raw.leftmarks : {};
        state.leftmarksAt = Number(raw.leftmarksAt) || 0;
        state.logline = (raw.logline === 0 || (typeof raw.logline === 'number' && raw.logline > 0)) ? Number(raw.logline) : null;
        state.loglineAt = Number(raw.loglineAt) || 0;
        state.curves = raw.curves && typeof raw.curves === 'object' ? raw.curves : {};
        state.nextId = Math.max(Number(raw.nextId) || 0, ...state.entries.flatMap(e => (e.i || [])).filter(n => typeof n === 'number').map(n => n + 1), 0);
        state.lastSampleAt = Number(raw.lastSampleAt) || 0;
        state.upstreamAt = raw.upstreamAt || null;
        state.upstreamDay = raw.upstreamDay || null;
        state.lastError = raw.lastError || null;
        log('[load] 已载入历史 ' + state.entries.length + ' 条、曲线 ' + Object.keys(state.curves).length + ' 条，id 水位 ' + state.nextId);
    } catch (e) {
        log('[load] 读取数据失败：' + e.message);
    }
    return state;
}

let saveTimer = null;
function save(now = false) {
    if (cfg.demo) return; // demo 只读：不覆盖随仓库发布的样本
    if (saveTimer && !now) return;
    if (!now) {
        saveTimer = setTimeout(() => { saveTimer = null; save(true); }, 800);
        return;
    }
    try {
        fs.mkdirSync(path.dirname(cfg.dataFile), { recursive: true });
        const payload = JSON.stringify({
            v: state.v,
            nextId: state.nextId,
            idMap: state.idMap,
            profiles: state.profiles,
            names: state.names,
            leftmarks: state.leftmarks,
            leftmarksAt: state.leftmarksAt || 0,
            logline: state.logline,
            loglineAt: state.loglineAt || 0,
            entries: state.entries,
            curves: state.curves,
            engineEvents: state.engineEvents,
            engineInfo: state.engineInfo,
            engineUpdatedAt: state.engineUpdatedAt,
            lastSampleAt: state.lastSampleAt,
            upstreamAt: state.upstreamAt,
            upstreamDay: state.upstreamDay,
            lastError: state.lastError
        });
        const tmp = cfg.dataFile + '.tmp';
        fs.writeFileSync(tmp, payload, 'utf8');
        fs.renameSync(tmp, cfg.dataFile);
    } catch (e) {
        log('[save] 写盘失败：' + e.message);
    }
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
                catch (e) { finish(reject, new Error('上游响应不是合法 JSON：' + e.message)); }
            });
        });
        req.on('timeout', () => {
            req.destroy();
            finish(reject, new Error('上游请求超时'));
        });
        req.on('error', e => finish(reject, e));
    });
}

let upCache = { at: 0, json: null };
async function getUpstream(force) {
    if (!force && upCache.json && Date.now() - upCache.at < CACHE_MS) return upCache.json;
    const json = await fetchJson(cfg.upstream);
    upCache = { at: Date.now(), json };
    return json;
}

/** 把上游 rankings 拆成「快照成员（总榜前 N + 周榜前 N + 月榜前 N 去重）」、全站合计、全员 */
function buildSnapshot(json) {
    const all = (json && json.rankings && json.rankings.all) || [];
    if (!Array.isArray(all) || all.length < TOP_N) throw new Error('上游数据不完整（rankings.all 只有 ' + (all ? all.length : 0) + ' 条）');

    const seen = Object.create(null);
    const people = [];
    for (const c of all) {
        if (!c || c.key == null) continue;
        const key = String(c.key);
        if (seen[key]) continue;
        seen[key] = 1;
        const name = (typeof c.name === 'string' && c.name.trim()) ? c.name : ('匿名_' + key.slice(0, 4));
        people.push({
            key,
            name,
            publicName: typeof c.name === 'string' && !!c.name.trim(),
            profile: c.profile ? String(c.profile) : null,
            curve: c.curve === true,
            pts: Number(c.points) || 0,
            week: Number(c.week) || 0,
            recent: Number(c.recent) || 0
        });
    }

    const byPts = people.slice().sort((a, b) => b.pts - a.pts);
    const top = byPts.slice(0, TOP_N);
    const used = Object.create(null);
    top.forEach(p => { used[p.key] = 1; });
    const addBy = field => {
        const arr = people.filter(p => typeof p[field] === 'number').sort((a, b) => b[field] - a[field]);
        let added = 0;
        for (let i = 0; i < arr.length && added < TOP_N; i++) {
            const p = arr[i];
            if (used[p.key]) continue;
            used[p.key] = 1;
            top.push(p);
            added++;
        }
    };
    addBy('week');
    addBy('recent');

    const g = { t: 0, w: 0, r: 0 };
    for (const p of people) { g.t += p.pts; g.w += p.week; g.r += p.recent; }

    return { top, g, people: byPts, at: json.at || null, day: json.day || null };
}

// ---------------------------------------------------------------- 快照记录

const utcDay = t => new Date(t).toISOString().slice(0, 10);

function arraysEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

function pointsEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const x = a[i], y = b[i];
        if (x == null && y == null) continue;
        if (x !== y) return false;
    }
    return true;
}

/** 清榜时刻（本地时间：周一 08:00 / 每月 1 日 08:00） */
function resetTimes(nowMs) {
    const d = new Date(nowMs);
    const week = new Date(d);
    week.setHours(8, 0, 0, 0);
    const dow = week.getDay();
    week.setDate(week.getDate() - (dow === 0 ? 6 : dow - 1));
    let weekT = week.getTime();
    if (nowMs < weekT) weekT -= 7 * 86400e3;

    const month = new Date(d);
    month.setHours(8, 0, 0, 0);
    month.setDate(1);
    let monthT = month.getTime();
    if (nowMs < monthT) {
        month.setMonth(month.getMonth() - 1);
        monthT = month.getTime();
    }
    return { weekT, monthT };
}

function detectResets(last, top, now) {
    const { weekT, monthT } = resetTimes(now);
    let dropped = 0;
    let isWeekCrossed = false, isMonthCrossed = false;
    let weekVerified = false, monthVerified = false;
    let weekHadData = false, monthHadData = false;

    if (last && last.p && last.p.length >= TOP_N && top.length >= TOP_N) {
        isWeekCrossed = last.t < weekT && now >= weekT;
        isMonthCrossed = last.t < monthT && now >= monthT;
        for (let d = 0; d < TOP_N && d < top.length; d++) {
            if (top[d].pts < last.p[d]) dropped++;
            if (last.w && last.w[d] != null) {
                weekHadData = true;
                if (isWeekCrossed && last.w[d] > 1000 && top[d].week < last.w[d] * 0.5) weekVerified = true;
            }
            if (last.r && last.r[d] != null) {
                monthHadData = true;
                if (isMonthCrossed && last.r[d] > 1000 && top[d].recent < last.r[d] * 0.5) monthVerified = true;
            }
        }
    }
    return {
        dropped,
        clearWeek: weekVerified || (isWeekCrossed && !weekHadData),
        clearMonth: monthVerified || (isMonthCrossed && !monthHadData)
    };
}

/**
 * 给快照成员分配稳定 id。
 * 已知 key 直接用 map 里的 id；未知 key 先尝试按「分数最接近上一条快照里的成员」继承旧 id，
 * 这样导入历史之后，服务端继续采样时能跟历史里的 id 接上（曲线不串人）。
 */
function allocateIds(top, lastEntry) {
    const out = new Array(top.length).fill(null);
    const used = Object.create(null);

    // 第一轮：profile 已知的人先认领 id。上游 profile 是稳定的用户 id，
    //   改名、key 每日轮换都不变，比「名字 / 分数接近」可靠得多。
    for (let j = 0; j < top.length; j++) {
        const pf = top[j].profile ? ('p:' + top[j].profile) : null;
        if (!pf) continue;
        const known = state.profiles[pf];
        if (typeof known === 'number' && used[known] == null) {
            out[j] = known;
            used[known] = 1;
        }
    }

    // 第一轮半：匿名用户（上游没有 profile）在日界会换 key，靠 key 认不出来。
    //   保守接续：上一条快照里有 id「消失」了、而且总分几乎没变（|Δp| ≤ max(200, 0.05%)），
    //   就把那个旧 id 给这个人。只接受一对一、且最佳候选明显领先的情况，避免张冠李戴。
    if (lastEntry && Array.isArray(lastEntry.i) && lastEntry.i.length) {
        const liveIds = new Set();
        for (let j = 0; j < top.length; j++) {
            const mapped = state.idMap[top[j].key];
            if (typeof mapped === 'number') liveIds.add(mapped);
        }
        const vanished = [];
        for (let k = 0; k < lastEntry.i.length; k++) {
            const id = lastEntry.i[k];
            if (used[id] != null || liveIds.has(id)) continue;
            vanished.push({
                id,
                p: lastEntry.p[k],
                w: lastEntry.w ? lastEntry.w[k] : 0,
                r: lastEntry.r ? lastEntry.r[k] : 0
            });
        }
        for (let j = 0; j < top.length; j++) {
            if (out[j] != null) continue;
            const person = top[j];
            if (person.profile) continue;
            if (state.idMap[person.key] != null) continue;
            const tol = Math.max(200, person.pts * 0.0005);
            let best = null, bestScore = Infinity, second = Infinity;
            for (let k = 0; k < vanished.length; k++) {
                const c = vanished[k];
                if (used[c.id] != null) continue;
                const dp = Math.abs(c.p - person.pts);
                if (dp > tol) continue;
                const score = dp + 0.2 * (Math.abs((c.w || 0) - (person.week || 0)) + Math.abs((c.r || 0) - (person.recent || 0)));
                if (score < bestScore) { second = bestScore; bestScore = score; best = c; } else if (score < second) second = score;
            }
            if (best && second > bestScore * 1.5 + 1) {
                out[j] = best.id;
                used[best.id] = 1;
            }
        }
    }

    // 第二轮：key 映射 → 与上一条快照分数接近者继承 → 新 id
    for (let j = 0; j < top.length; j++) {
        if (out[j] != null) continue;
        const person = top[j];
        let id = state.idMap[person.key];
        if (id != null && used[id] != null) id = null;   // 已被别的 profile 认领，改走分数继承
        // dc: 不再用「分数最接近」去认人。分数相邻的两个人（比如都冻结在同一个分数上）
        //     会被张冠李戴，2026-12-02 00:01 那次 16 ↔ 111 互换就是这么来的。
        //     现在只认 profile（稳定用户 id）和 key，都没有就发新 id。
        if (id == null || used[id] != null) id = state.nextId++;
        used[id] = 1;
        out[j] = id;
    }

    // 第三轮：写回 key / profile / 用户名映射
    for (let j = 0; j < top.length; j++) {
        const person = top[j];
        const id = out[j];
        state.idMap[person.key] = id;
        if (person.profile) state.profiles['p:' + person.profile] = id;
        if (person.name) state.names[id] = person.name;
    }
    return out;
}

/**
 * 个人曲线：只记本人明确打开开关（curve:true）且仍在公开署名的人，追加一个点；
 * 关闭或转匿名的人立即停采并清掉对应历史（撤回），榜单行消失只当掉榜，
 * 交给 curveKeepDays 自然过期，不补记。
 */
function recordCurves(people, now) {
    let added = 0;
    let withdrawn = 0;
    const present = Object.create(null);
    for (const p of people) {
        const key = p.profile ? 'p:' + p.profile : (p.publicName ? 'n:' + p.name.trim() : null);
        if (!key) continue;
        if (p.curve !== true || !p.publicName) { present[key] = 2; continue; }
        present[key] = 1;
        let rec = state.curves[key];
        if (!rec || !Array.isArray(rec.pts)) rec = state.curves[key] = { name: p.name, pts: [] };
        rec.name = p.name;
        const last = rec.pts[rec.pts.length - 1];
        if (last && last[0] === now) continue;
        rec.pts.push([now, p.pts]);
        added++;
    }
    for (const key of Object.keys(state.curves)) {
        if (present[key] === 2) { delete state.curves[key]; withdrawn++; }
    }
    if (withdrawn) log('[curves] 撤回 ' + withdrawn + ' 条曲线（上游 curve 已关闭），对应历史已清除');
    return added;
}

/** 用一次上游快照更新历史；返回 {added, updated} */
function recordSnapshot(snap, opts = {}) {
    const now = opts.t || Date.now();
    const top = snap.top;
    const p = top.map(r => r.pts);
    const w = top.map(r => r.week);
    const r = top.map(r => r.recent);
    const last = state.entries[state.entries.length - 1];

    const curvePoints = snap.people ? recordCurves(snap.people, now) : 0;

    if (isZeroSnapshot(p)) {
        log('[sample] 上游返回全 0 榜单（疑似站点故障），本次快照丢弃');
        state.lastError = '上游返回全 0 榜单，已丢弃';
        save();
        return { added: false, updated: false, skipped: 'zero', curvePoints };
    }

    const sameTop = last && Array.isArray(last.p) && last.p.length >= TOP_N && top.length >= TOP_N &&
        pointsEqual(last.p.slice(0, TOP_N), p.slice(0, TOP_N));

    if (sameTop && !opts.forceNew && now - last.t < DUP_HEARTBEAT_MS) {
        // 上游还没刷新：不新增快照，只把周榜/月榜/全站字段就地更新
        let dirty = false;
        if (!arraysEqual(last.w, w)) { last.w = w; dirty = true; }
        if (!arraysEqual(last.r, r)) { last.r = r; dirty = true; }
        if (snap.g) {
            const ng = { t: snap.g.t, w: snap.g.w, r: snap.g.r };
            if (!last.g || last.g.t !== ng.t || last.g.w !== ng.w || last.g.r !== ng.r) { last.g = ng; dirty = true; }
        }
        if (dirty || curvePoints) save();
        return { added: false, updated: dirty, curvePoints };
    }

    const resets = detectResets(last, top, now);
    const ids = allocateIds(top, last);

    const entry = { t: now, p, w, r, i: ids };
    if (snap.g) entry.g = { t: snap.g.t, w: snap.g.w, r: snap.g.r };
    if (resets.dropped > 2) entry.x = 1;
    if (resets.clearWeek) entry.xw = 1;
    if (resets.clearMonth) entry.xr = 1;
    if (last && last.t && utcDay(last.t) !== utcDay(now)) entry.nf = 1;

    state.entries.push(entry);
    state.lastSampleAt = now;
    state.upstreamAt = snap.at;
    state.upstreamDay = snap.day;
    state.lastError = null;
    compact();
    save();
    return { added: true, updated: false, curvePoints };
}

/** 最近 7 天全留；7~90 天按小时；更早按 6 小时；超过 400 天丢弃 */
function compact() {
    const now = Date.now();
    const rawCut = now - KEEP_RAW_DAYS * 86400e3;
    const fineCut = now - KEEP_FINE_DAYS * 86400e3;
    const hardCut = now - KEEP_DAYS * 86400e3;
    const es = state.entries;
    const out = [];
    for (let i = 0; i < es.length; i++) {
        const e = es[i];
        if (e.t < hardCut) continue;
        if (e.t >= rawCut) { out.push(e); continue; }
        const next = es[i + 1];
        if (e.t < fineCut) {
            // 更老的按 6 小时一段，历史越长也不会无限膨胀
            if (!next || Math.floor(next.t / (6 * 3600e3)) !== Math.floor(e.t / (6 * 3600e3))) out.push(e);
            continue;
        }
        if (!next || Math.floor(next.t / 3600e3) !== Math.floor(e.t / 3600e3)) out.push(e);
    }
    if (out.length !== es.length) {
        state.entries = out;
        log('[compact] 抽稀后剩余 ' + out.length + ' 条');
    }
    compactCurves(now - Math.max(1, cfg.curveKeepDays) * 86400e3);
    pruneNames();
}

/** 个人曲线只留 curveKeepDays（默认 30）天；7 天外按小时抽稀，到期即删 */
function compactCurves(cut) {
    let removed = 0;
    for (const key of Object.keys(state.curves)) {
        const rec = state.curves[key];
        if (!rec || !Array.isArray(rec.pts)) { delete state.curves[key]; removed++; continue; }
        const kept = [];
        let bucket = null;
        for (const pt of rec.pts) {
            if (!pt || pt[0] < cut) continue;
            const age = Date.now() - pt[0];
            const stepMs = age < KEEP_RAW_DAYS * 86400e3 ? 0 : 3600e3;
            if (!stepMs) { kept.push(pt); bucket = null; continue; }
            const b = Math.floor(pt[0] / stepMs);
            if (b === bucket) { kept[kept.length - 1] = pt; continue; }
            bucket = b;
            kept.push(pt);
        }
        if (!kept.length) { delete state.curves[key]; removed++; continue; }
        rec.pts = kept;
        if (!rec.name) rec.name = key.replace(/^[pn]:/, '');
    }
    if (removed) log('[curves] 清理 ' + removed + ' 条空曲线');
}

/** 只取最近 days 天（0 / 非正数 = 全部） */
function entriesWithin(days) {
    const es = state.entries;
    if (!(days > 0)) return es;
    const cut = Date.now() - days * 86400e3;
    let i = 0;
    while (i < es.length && es[i].t < cut) i++;
    return es.slice(i);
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

/** names 只留「历史里出现过 / 当前映射还在用」的 id，避免无限膨胀 */
function pruneNames() {
    const keys = Object.keys(state.names);
    if (keys.length <= 1200) return;
    const alive = Object.create(null);
    for (const e of state.entries) for (const id of (e.i || [])) alive[id] = 1;
    for (const k of Object.keys(state.idMap)) alive[state.idMap[k]] = 1;
    let removed = 0;
    for (const id of keys) if (!alive[id]) { delete state.names[id]; removed++; }
    if (removed) log('[names] 剪枝 ' + removed + ' 条，剩 ' + Object.keys(state.names).length + ' 条');
}

async function sampleOnce(opts = {}) {
    const json = await getUpstream(true);
    const snap = buildSnapshot(json);
    return recordSnapshot(snap, opts);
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
        log('[sample] ' + (res.added ? '新增快照' : res.updated ? '上游未变，就地更新周/月/全站' : '上游未变，跳过') +
            '，历史 ' + state.entries.length + ' 条');
    } catch (e) {
        state.lastError = e.message;
        save();
        nextDelay = 60e3;   // 失败后 1 分钟重试，别干等 10 分钟
        log('[sample] 失败：' + e.message + '，60 秒后重试');
    } finally {
        sampling = false;
        clearTimeout(sampleTimer);
        sampleTimer = setTimeout(tickSample, nextDelay);
        if (sampleTimer.unref) sampleTimer.unref();
    }
}

function lastAttempt() { return lastAttemptAt || null; }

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
    if (isDemo) return;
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

// ---------------------------------------------------------------- 导入 / 清空

function normalizeIncoming(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.t !== 'number' || !isFinite(raw.t)) return null;
    const e = { t: Math.round(raw.t) };
    if (Array.isArray(raw.p)) e.p = raw.p.map(v => Number(v) || 0);
    else if (Array.isArray(raw.snap)) e.p = raw.snap.map(s => Number(s && s.pts) || 0);   // 旧格式
    else return null;
    if (!e.p.length) return null;
    if (isZeroSnapshot(e.p)) return null;   // 整张榜全 0 的坏快照（站点故障产物）不导入
    if (Array.isArray(raw.w)) e.w = raw.w.map(v => Number(v) || 0);
    if (Array.isArray(raw.r)) e.r = raw.r.map(v => Number(v) || 0);
    if (Array.isArray(raw.i)) e.i = raw.i.map(v => Number(v)).filter(v => isFinite(v));
    if (raw.g && typeof raw.g === 'object') {
        e.g = { t: Number(raw.g.t) || 0, w: Number(raw.g.w) || 0, r: Number(raw.g.r) || 0 };
    }
    for (const f of ['x', 'xw', 'xr', 'nf']) if (raw[f]) e[f] = 1;   // xs / nr 已废弃（脚本 1.74 起不再读写）
    return e;
}

/**
 * 导出 v2 附带的两张表（与脚本 importExtras 同口径）：
 *   names = id → 用户名；keys = 当日「站点 key → 内部 id」映射（隔天自动作废，不能合并）
 */
function importExtras(payload) {
    const out = { names: {}, keys: null, profiles: {}, curves: {} };
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return out;
    const nm = payload.names || payload.idNames || payload.nameMap;
    if (nm && typeof nm === 'object') {
        for (const k of Object.keys(nm)) {
            if (typeof nm[k] === 'string' && nm[k]) out.names[k] = nm[k];
        }
    }
    const pm = payload.profiles || payload.profileMap;
    if (pm && typeof pm === 'object') {
        for (const k of Object.keys(pm)) {
            const v = Number(pm[k]);
            if (isFinite(v)) out.profiles[k] = v;
        }
    }
    if (payload.curves && typeof payload.curves === 'object') {
        for (const k of Object.keys(payload.curves)) {
            const rec = payload.curves[k];
            if (rec && Array.isArray(rec.pts)) out.curves[k] = rec;
        }
    }
    const ks = payload.keys || payload.keyState;
    if (ks && typeof ks === 'object' && ks.map && typeof ks.map === 'object') {
        out.keys = { day: String(ks.day || ''), next: Number(ks.next) || 0, map: {} };
        for (const k of Object.keys(ks.map)) {
            const v = Number(ks.map[k]);
            if (isFinite(v)) out.keys.map[k] = v;
        }
    }
    return out;
}

/** 把导入里的 names / 当日 keys 并进服务端状态；返回合并计数 */
function applyImportExtras(extras) {
    const res = { names: 0, keys: 0, profiles: 0, curves: 0, keysSkipped: false, nextRaised: false };
    if (!extras) return res;
    let dirty = false;

    if (extras.profiles) {
        for (const k of Object.keys(extras.profiles)) {
            const id = extras.profiles[k];
            if (state.profiles[k] === id) continue;
            // 同一个 profile 已经有 id 就保留目标那份（不能把已认领的人改到别的号上）
            if (typeof state.profiles[k] === 'number') continue;
            state.profiles[k] = id;
            res.profiles++;
            dirty = true;
            if (id + 1 > state.nextId) { state.nextId = id + 1; res.nextRaised = true; }
        }
    }

    for (const id of Object.keys(extras.names)) {
        const name = extras.names[id];
        if (state.names[id] !== name) { state.names[id] = name; res.names++; dirty = true; }
    }

    if (extras.curves) {
        for (const key of Object.keys(extras.curves)) {
            const src = extras.curves[key];
            if (!src || !Array.isArray(src.pts) || !src.pts.length) continue;
            const rec = state.curves[key] || { name: src.name || '', pts: [] };
            const byT = new Map(rec.pts.map(pt => [pt[0], pt]));
            for (const pt of src.pts) {
                if (Array.isArray(pt) && isFinite(pt[0]) && isFinite(pt[1])) byT.set(pt[0], [pt[0], Number(pt[1])]);
            }
            rec.pts = Array.from(byT.values()).sort((a, b) => a[0] - b[0]);
            if (src.name) rec.name = src.name;
            state.curves[key] = rec;
            res.curves++;
            dirty = true;
        }
    }

    if (extras.keys && Object.keys(extras.keys.map).length) {
        const today = utcDay(Date.now());
        if (extras.keys.day && extras.keys.day === today) {
            let maxId = -1;
            for (const key of Object.keys(extras.keys.map)) {
                const id = extras.keys.map[key];
                if (state.idMap[key] !== id) { state.idMap[key] = id; res.keys++; dirty = true; }
                if (id > maxId) maxId = id;
            }
            // ★ next 是「下一个新 key 用的 id」，必须越过导入里出现过的最大 id，
            //   否则下一个新成员会拿到已被占用的 id，那条线立刻和旧人重合。
            if (maxId + 1 > state.nextId) { state.nextId = maxId + 1; res.nextRaised = true; dirty = true; }
        } else {
            res.keysSkipped = true;
        }
    }
    if (dirty) save();
    return res;
}

/**
 * 导入时的 id 重映射：两边的 id 各自独立分配，直接混用会把人接错。
 *   - 目标是空库（第一次导入）：原样接受文件里的 id（种子）。
 *   - 实名用户：文件里同名的人在目标里唯一存在 → 就用目标那个 id。
 *   - 匿名用户：目标里这个号没被占用就保留；被别的名字占了就发新号。
 * 返回 Map<导入 id, 目标 id>（只包含需要改的）。
 */
function planImportIdRemap(incoming, extras) {
    const remap = new Map();
    if (!state.entries.length) return remap;
    const srcNames = (extras && extras.names) || {};
    const used = new Set();
    for (const e of state.entries) for (const id of e.i) used.add(id);
    const byName = new Map();
    for (const id of Object.keys(state.names)) {
        const n = state.names[id];
        if (!n || /^匿名/.test(n)) continue;
        const k = n.trim();
        if (!k) continue;
        if (!byName.has(k)) byName.set(k, []);
        byName.get(k).push(Number(id));
    }
    const ids = new Set();
    for (const e of incoming) if (e.i) for (const id of e.i) ids.add(id);
    let next = state.nextId;
    for (const id of ids) {
        const nm = srcNames[id];
        const cand = (nm && !/^匿名/.test(nm)) ? (byName.get(String(nm).trim()) || []) : [];
        if (cand.length === 1 && cand[0] !== id) { remap.set(id, cand[0]); continue; }
        if (!used.has(id)) continue;                 // 目标里没这个号，原样保留
        const cur = state.names[id];
        if (cur && nm && cur === nm) continue;       // 同号同名，就是同一个人
        remap.set(id, next++);                       // 撞号且不是同一个人 → 换新号
    }
    state.nextId = next;
    return remap;
}

function importEntries(list, opts = {}) {
    if (!Array.isArray(list)) throw new Error('导入内容必须是数组（脚本导出的 JSON）');
    const incoming = [];
    let maxId = -1;
    for (const raw of list) {
        const e = normalizeIncoming(raw);
        if (!e) continue;
        if (e.i) for (const id of e.i) if (id > maxId) maxId = id;
        incoming.push(e);
    }
    if (!incoming.length) throw new Error('没有可用的快照（需要 {t,p,...} 结构）');
    if (maxId >= state.nextId) state.nextId = maxId + 1;

    // 两边的 id 各自独立分配，合并前先对齐（见 planImportIdRemap）
    const extras = opts.extras || null;
    const remap = planImportIdRemap(incoming, extras);
    for (const e of incoming) {
        if (!e.i) continue;
        for (let k = 0; k < e.i.length; k++) {
            const to = remap.get(e.i[k]);
            if (to != null) e.i[k] = to;
        }
    }
    const srcNames = (extras && extras.names) || {};
    for (const [from, to] of remap) {
        const nm = srcNames[from];
        if (nm && !state.names[to]) state.names[to] = nm;
    }

    const byT = new Map(state.entries.map(e => [e.t, e]));
    if (opts.replace) byT.clear();
    let added = 0, replaced = 0;
    for (const e of incoming) {
        const old = byT.get(e.t);
        if (!old) { byT.set(e.t, e); added++; continue; }
        // 同一时刻：以导入的为准
        byT.set(e.t, e);
        replaced++;
    }
    state.entries = Array.from(byT.values()).sort((a, b) => a.t - b.t);
    compact();
    save(true);
    log('[import] 导入 ' + incoming.length + ' 条：新增 ' + added + '，覆盖 ' + replaced + '，现有 ' + state.entries.length + ' 条');
    return { added, replaced, total: state.entries.length, skipped: list.length - incoming.length, idsRemapped: remap.size };
}

function resetHistory() {
    const n = state.entries.length;
    state.entries = [];
    state.idMap = {};
    state.profiles = {};
    state.names = {};
    state.curves = {};
    state.nextId = 0;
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
    getUpstream,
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
    importEntries,
    importExtras,
    applyImportExtras,
    resetHistory,
    setLeftmarks,
    setLogline,
    utcDay,
    isZeroSnapshot,
    getTopN: () => TOP_N,
    KEEP_DAYS
};
