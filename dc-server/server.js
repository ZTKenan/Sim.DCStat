'use strict';
/**
 * WFSim 贡献者积分统计 —— 服务端采集 + 共享历史接口
 *
 * 目的：历史快照统一存在服务器上，所有访客看到的是同一份数据。
 *   · 每 10 分钟抓一次 https://cdn.wfsim.app/stats/contributors.json
 *   · 快照格式与油猴脚本导出的 JSON 完全一致（{t,p,w,r,g,i,...}），可直接互相导入导出
 *   · 只在局域网/本机回环地址上开放「导入 / 清空 / 强制采样」这类写操作
 *
 * 运行：node server.js（由 nssm 注册成 Windows 服务 dc-wfsim-stats）
 */

const http = require('http');
const https = require('https');
const tls = require('tls');
const { resetTimes, markResetFlags } = require('./reset-flags');
const { markCompFlags } = require('./comp-flags');

// Node 24 默认不加载 Windows 系统证书；GitHub API 会报 unable to verify the first certificate。
// 把系统根证书并入默认信任列表（不设置 NODE_OPTIONS/--use-system-ca，服务重启用原命令即可生效）。
try {
    if (typeof tls.getCACertificates === 'function' && typeof tls.setDefaultCACertificates === 'function') {
        const sys = tls.getCACertificates('system') || [];
        const def = tls.getCACertificates('default') || [];
        tls.setDefaultCACertificates(Array.from(new Set([...def, ...sys])));
    }
} catch (e) { /* 证书扩展失败不阻止启动 */ }
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SITE_DIR = path.resolve(ROOT, '..', 'dc-site');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'dc-data.json');
const LOG_FILE = path.join(DATA_DIR, 'server.log');

const PORT = Number(process.env.DC_PORT || 40111);
const HOST = process.env.DC_HOST || '127.0.0.1';
const UPSTREAM = process.env.DC_UPSTREAM || 'https://cdn.wfsim.app/stats/contributors.json';
const SAMPLE_MS = Math.max(60e3, Number(process.env.DC_SAMPLE_MS || 10 * 60 * 1000));

const TOP_N = 20;               // 总榜/周榜/月榜各取前 N 名记为快照成员（与脚本一致）
const KEEP_RAW_DAYS = 7;        // 最近 7 天保留全部采样
const KEEP_FINE_DAYS = 90;      // 90 天以内按小时抽稀，更早按 6 小时
const KEEP_DAYS = 400;          // 最多留 400 天
const BOOTSTRAP_DAYS = 30;      // /api/bootstrap 默认只发最近 30 天（?days=0 表示全部）
const DUP_HEARTBEAT_MS = 6 * 3600e3;
const MAX_BODY = 64 * 1024 * 1024;
const CACHE_MS = 20e3;          // /api/contributors 上游缓存
const ENGINE_URL = process.env.DC_ENGINE_URL || 'https://wfsim.app/release.json';
const ENGINE_RELEASES_URL = 'https://api.github.com/repos/superexboom/simfleet/releases?per_page=40';
const ENGINE_POLL_MS = Math.max(60e3, Number(process.env.DC_ENGINE_POLL_MS || 5 * 60 * 1000));
const {createOwnerData} = require('./owner-data');
const {createPublicHistory} = require('./public-history');
let historyRevision = 0;

// ---------------------------------------------------------------- 日志

function log(...args) {
    const line = new Date().toISOString() + ' ' + args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    console.log(line);
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 4 * 1024 * 1024) {
            fs.renameSync(LOG_FILE, LOG_FILE + '.1');
        }
        fs.appendFileSync(LOG_FILE, line + '\n');
    } catch (e) { /* 日志失败不影响主流程 */ }
}

// ---------------------------------------------------------------- 状态

const state = {
    v: 2,
    nextId: 0,
    idMap: {},          // 上游 key -> 稳定整数 id
    profiles: {},       // 上游 profile -> 稳定整数 id（改名 / key 每日轮换都不会断）
    names: {},          // id -> 用户名（导出 v2 的 names 表；导入时以文件为准）
    currentMembers: [], // 最新一条成功快照的公开具名成员（三榜名次、积分、贡献者段位；只用于选人）
    leftmarks: {},      // 记录点（左界）：slot('rate|total' 等) -> 时间戳，本机设置后给所有人当默认值
    leftmarksAt: 0,     // 记录点最后一次更新时间
    logline: null,      // 增速纵轴「线性/对数」分界（分/分钟），本机设置后给所有访客当默认值
    loglineAt: 0,       // 分界最后一次更新时间
    entries: [],        // 快照数组，按 t 升序
    engineEvents: [],   // 计算引擎事件（native release 发布时间 / 未就绪的上游更新）
    engineInfo: null,   // 最近一次引擎检查：上游版本、已发布 native、是否回退
    engineUpdatedAt: 0,
    lastSampleAt: 0,
    lastError: null,
    upstreamAt: null,   // 上游榜单的更新时间（接口里的 at 字段）
    upstreamDay: null,
    createdAt: Date.now()
};
const ownerData = createOwnerData({
    file: process.env.DC_OWNER_DATA_FILE || path.join(DATA_DIR, 'owner-data.json'),
    apiBase: process.env.DC_WFSIM_API || 'https://wfsim.app',
    onMerge() { historyRevision++; setTimeout(() => save(), 0); }
});
const publicHistory = createPublicHistory(state, ownerData);
function touchHistory() { historyRevision++; }

/**
 * 上游偶尔会返回「整张榜分数全是 0」的坏快照（2026-11-11 08:43、11-12 00:37 这类），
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
        if (!fs.existsSync(DATA_FILE)) return;
        const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        if (!raw || !Array.isArray(raw.entries)) return;
        const before = raw.entries.length;
        state.entries = raw.entries.filter(e => e && typeof e.t === 'number' && Array.isArray(e.p) && !isZeroSnapshot(e.p));
        if (before !== state.entries.length) log('[load] 丢弃全 0 坏快照 ' + (before - state.entries.length) + ' 条');
        const resetFlagsAdded = markResetFlags(state.entries);
        if (resetFlagsAdded) log('[load] 补齐历史周/月清榜断点 ' + resetFlagsAdded + ' 个');
        const compFlagsAdded = markCompFlags(state.entries);
        if (compFlagsAdded) log('[load] 补齐历史补分标记 ' + compFlagsAdded + ' 个');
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
        // 旧版曾把匿名占位写成个人行；加载时按隐私口径清掉，具名历史保留。
        const anonIds = Object.keys(state.names).filter(id => /^匿名/.test(state.names[id] || '')).map(Number);
        state.currentMembers = cleanCurrentMembers(raw.currentMembers).filter(p => {
            if (/^匿名/.test(p.name || '')) return false;
            const mid = p.profile ? state.profiles['p:' + p.profile] : state.idMap[p.key];
            return mid == null || anonIds.indexOf(Number(mid)) < 0;
        });
        if (anonIds.length) {
            anonIds.forEach(purgePerson);
            log('[load] 清除旧版匿名个人行 ' + anonIds.length + ' 人（具名历史保留）');
        }
        state.leftmarks = raw.leftmarks && typeof raw.leftmarks === 'object' ? raw.leftmarks : {};
        state.leftmarksAt = Number(raw.leftmarksAt) || 0;
        state.logline = (raw.logline === 0 || (typeof raw.logline === "number" && raw.logline > 0)) ? Number(raw.logline) : null;
        state.loglineAt = Number(raw.loglineAt) || 0;
        let maxId = Math.max(Number(raw.nextId) || 0, 0);
        for (const e of state.entries) for (const n of (e.i || [])) if (typeof n === 'number' && n + 1 > maxId) maxId = n + 1;
        for (const v of Object.values(state.idMap)) { const n = Number(v); if (Number.isFinite(n) && n + 1 > maxId) maxId = n + 1; }
        state.nextId = maxId;
        state.lastSampleAt = Number(raw.lastSampleAt) || 0;
        state.upstreamAt = raw.upstreamAt || null;
        state.upstreamDay = raw.upstreamDay || null;
        state.lastError = raw.lastError || null;
        log('[load] 已载入历史 ' + state.entries.length + ' 条，id 水位 ' + state.nextId);
        if (anonIds.length || resetFlagsAdded || compFlagsAdded) save(true);   // 立即落盘，不把旧匿名个人行/旧清榜/补分标记留到下一轮
    } catch (e) {
        log('[load] 读取数据失败：' + e.message);
    }
}

let saveTimer = null;
function save(now = false) {
    if (saveTimer && !now) return;
    if (!now) {
        saveTimer = setTimeout(() => { saveTimer = null; save(true); }, 800);
        return;
    }
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const payload = JSON.stringify({
            v: state.v,
            nextId: state.nextId,
            idMap: state.idMap,
            profiles: state.profiles,
            names: state.names,
            currentMembers: state.currentMembers,
            leftmarks: state.leftmarks,
            leftmarksAt: state.leftmarksAt || 0,
            logline: state.logline,
            loglineAt: state.loglineAt || 0,
            entries: state.entries,
            engineEvents: state.engineEvents,
            engineInfo: state.engineInfo,
            engineUpdatedAt: state.engineUpdatedAt,
            lastSampleAt: state.lastSampleAt,
            upstreamAt: state.upstreamAt,
            upstreamDay: state.upstreamDay,
            lastError: state.lastError
        });
        const tmp = DATA_FILE + '.tmp';
        fs.writeFileSync(tmp, payload, 'utf8');
        fs.renameSync(tmp, DATA_FILE);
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
let upRefresh = null;
let upAttemptAt = 0;
const UPSTREAM_MIN_GAP_MS = 60e3;   // 后台刷新最短间隔，避免访客多时把上游打爆
/** 后台刷新上游；同一时刻只跑一个。 */
function refreshUpstream() {
    if (upRefresh) return upRefresh;
    upAttemptAt = Date.now();
    upRefresh = fetchJson(UPSTREAM).then(json => {
        upCache = { at: Date.now(), json };
        return json;
    }).catch(e => {
        throw e;
    }).finally(() => { upRefresh = null; });
    return upRefresh;
}
async function getUpstream(force) {
    if (!force && upCache.json && Date.now() - upCache.at < CACHE_MS) return upCache.json;
    return refreshUpstream();
}
/**
 * 请求路径专用：不等回源。有缓存就先用缓存（过期也先用着），同时后台刷新；
 * 一次缓存都没有时返回 null，由调用方退回到上一轮快照的成员。
 * 采样循环每轮都会刷新 upCache，所以这份缓存最多也就是一个采样间隔那么旧。
 */
function upstreamCached() {
    const stale = Date.now() - upCache.at >= CACHE_MS;
    const canTry = Date.now() - upAttemptAt >= UPSTREAM_MIN_GAP_MS;
    if (upCache.json) {
        if (stale && canTry) refreshUpstream().catch(() => {});
        return upCache.json;
    }
    if (canTry) refreshUpstream().catch(() => {});
    return null;
}

/** 一次上游抓取：公开具名的贡献者逐人记录；匿名只累进全站合计，不保留个人历史。 */
function buildSnapshot(json) {
    const all = (json && json.rankings && json.rankings.all) || [];
    if (!Array.isArray(all) || !all.length) throw new Error('上游数据不完整（rankings.all 为空）');
    const rankings = (json && json.rankings) || {};
    const rankMapOf = list => {
        const out = Object.create(null);
        if (!Array.isArray(list)) return out;
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (c && c.key != null) out[String(c.key)] = i + 1;
        }
        return out;
    };
    const rankAll = rankMapOf(rankings.all), rankWeek = rankMapOf(rankings.week), rankRecent = rankMapOf(rankings.recent);
    const seen = Object.create(null);
    const people = [];
    for (const c of all) {
        if (!c || c.key == null) continue;
        const key = String(c.key);
        if (seen[key]) continue;
        seen[key] = 1;
        const publicName = typeof c.name === 'string' && !!c.name.trim();
        people.push({
            key, name: publicName ? c.name.trim() : '', publicName,
            profile: c.profile ? String(c.profile) : null,
            pts: Number(c.points) || 0,
            week: Number(c.week) || 0,
            recent: Number(c.recent) || 0,
            rankAll: rankAll[key] || null,
            rankWeek: rankWeek[key] || null,
            rankRecent: rankRecent[key] || null,
            contributorRank: contributorRankOf(c)
        });
    }
    const g = { t: 0, w: 0, r: 0 };
    for (const p of people) { g.t += p.pts; g.w += p.week; g.r += p.recent; }
    const named = people.filter(p => p.publicName).sort((a, b) => b.pts - a.pts);
    return { top: named, members: named, g, people, at: json.at || null, day: json.day || null };
}

/** 上游 contributor_rank 的段位徽章；只保留页面显示需要的字段。 */
function contributorRankOf(c) {
    const cr = c && c.contributor_rank;
    if (!cr || typeof cr !== 'object') return null;
    const rank = Number(cr.rank);
    if (!Number.isFinite(rank) || rank <= 0) return null;
    const num = v => (v == null || !Number.isFinite(Number(v))) ? null : Number(v);
    return { rank: Math.round(rank), xp: num(cr.xp), xpAtRank: num(cr.xp_at_rank), xpAtNext: num(cr.xp_at_next) };
}
function publicCurrentMembers(members) {
    return (Array.isArray(members) ? members : []).map(p => ({
        key: String(p.key), name: p.name || '', profile: p.profile == null ? null : String(p.profile),
        pts: Number(p.pts) || 0, week: Number(p.week) || 0, recent: Number(p.recent) || 0,
        rankAll: p.rankAll == null ? null : Number(p.rankAll),
        rankWeek: p.rankWeek == null ? null : Number(p.rankWeek),
        rankRecent: p.rankRecent == null ? null : Number(p.rankRecent),
        contributorRank: p.contributorRank || null
    }));
}
function cleanCurrentMembers(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(p => p && p.key != null && p.name).map(p => ({
        key: String(p.key), name: String(p.name), profile: p.profile == null ? null : String(p.profile),
        pts: Number(p.pts) || 0, week: Number(p.week) || 0, recent: Number(p.recent) || 0,
        rankAll: Number.isFinite(Number(p.rankAll)) ? Number(p.rankAll) : null,
        rankWeek: Number.isFinite(Number(p.rankWeek)) ? Number(p.rankWeek) : null,
        rankRecent: Number.isFinite(Number(p.rankRecent)) ? Number(p.rankRecent) : null,
        contributorRank: p.contributorRank && Number.isFinite(Number(p.contributorRank.rank)) ? p.contributorRank : null
    }));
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
 * 实名用户按 profile 接续；已知 key 沿用旧 id；都没有就发新 id。
 * 匿名用户没有 profile，按 UTC 日换 key 后不跨天接续、不按分数/名字猜测身份（2026-12-20 隐私口径）。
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

    // 第二轮：已知 key 的 id → 新 id（匿名用户不跨 UTC 日接续）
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

/** 撤回：转匿名或删号的人在下一次采样停记，名字、认人表和所有历史点位一起清掉。 */
function reconcileNamed(people) {
    const presentP = Object.create(null), presentN = Object.create(null), activeIds = new Set();
    for (const p of people) {
        if (!p || !p.publicName) continue;
        if (p.profile) presentP[p.profile] = 1;
        if (p.name) presentN[p.name.trim()] = 1;
        let id = p.profile ? state.profiles['p:' + p.profile] : undefined;
        if (id == null) id = state.idMap[p.key];
        if (id != null) activeIds.add(Number(id));
    }
    for (const k of Object.keys(state.names)) {
        const id = Number(k);
        if (!activeIds.has(id) && presentN[state.names[k]]) activeIds.add(id);
    }
    const known = new Set();
    for (const id of Object.values(state.profiles)) if (id != null) known.add(Number(id));
    for (const k of Object.keys(state.idMap)) if (!k.startsWith('hourly-history:')) { const id = state.idMap[k]; if (id != null) known.add(Number(id)); }
    for (const k of Object.keys(state.names)) known.add(Number(k));
    let withdrawn = 0;
    for (const id of known) if (!activeIds.has(id)) { purgePerson(id); withdrawn++; }
    if (withdrawn) log('[withdraw] 撤回 ' + withdrawn + ' 人的个人历史（上游已不具名），对应历史已清除');
    return withdrawn;
}
function purgePerson(id) {
    if (id == null || !Number.isFinite(Number(id))) return;
    id = Number(id);
    for (const e of state.entries) {
        if (!Array.isArray(e.i) || e.i.indexOf(id) < 0) continue;
        const drop = e.i.map((v, k) => (v === id ? k : -1)).filter(k => k >= 0);
        for (const f of ['p', 'w', 'r', 'i', 'ra', 'rw', 'rm']) {
            if (Array.isArray(e[f])) e[f] = e[f].filter((_, k) => drop.indexOf(k) < 0);
        }
    }
    delete state.names[id];
    delete state.names[String(id)];
    for (const k of Object.keys(state.idMap)) if (state.idMap[k] === id) delete state.idMap[k];
    for (const k of Object.keys(state.profiles)) if (state.profiles[k] === id) delete state.profiles[k];
}

function purgeIdentityState(identity) {
    if (!identity) return 0;
    const targets = new Set();
    if (identity.profile) for (const [k, v] of Object.entries(state.profiles)) if (k === 'p:' + identity.profile) targets.add(Number(v));
    const names = new Set([identity.username, identity.displayName, identity.label].filter(Boolean));
    for (const [k, nm] of Object.entries(state.names)) if (names.has(nm)) targets.add(Number(k));
    for (const id of targets) purgePerson(id);
    if (Array.isArray(state.currentMembers) && state.currentMembers.length) state.currentMembers = state.currentMembers.filter(p => !ownerData.isBlocked({ profile: p.profile, name: p.name }) && !names.has(p.name));
    return targets.size;
}
/** Drop the browser-made hourly projection id for an anonymous owner record. */
function dropHourlyProjection(pid, named) {
    if (!pid || named) return;
    const id = state.idMap['hourly-history:anonymous:' + pid];
    if (id != null) purgePerson(Number(id));
}
function ownerAutoStats(identity) {
    const ids = new Set();
    if (identity && identity.profile) for (const [k, v] of Object.entries(state.profiles)) if (k === 'p:' + identity.profile) ids.add(Number(v));
    const names = new Set([identity && identity.username, identity && identity.displayName].filter(Boolean));
    for (const [k, nm] of Object.entries(state.names)) if (names.has(nm)) ids.add(Number(k));
    let snapshots = 0;
    for (const e of state.entries) if (Array.isArray(e.i) && e.i.some(id => ids.has(Number(id)))) snapshots++;
    return { tracked: snapshots > 0, snapshots };
}

/** 用一次上游快照更新历史；匿名只进 g，不产生个人行。 */
function recordSnapshot(snap, opts = {}) {
    const now = opts.t || Date.now();
    // Refused-tracking identities are never recorded again, even if upstream still lists them.
    const recorded = (snap.members || snap.top || []).filter(m => m && m.publicName && !ownerData.isBlocked(m));
    const p = recorded.map(r => r.pts);
    const w = recorded.map(r => r.week);
    const r = recorded.map(r => r.recent);
    const ra = recorded.map(r => r.rankAll == null ? null : r.rankAll);
    const rw = recorded.map(r => r.rankWeek == null ? null : r.rankWeek);
    const rm = recorded.map(r => r.rankRecent == null ? null : r.rankRecent);
    const last = state.entries[state.entries.length - 1];
    const withdrawn = snap.people ? reconcileNamed(snap.people.filter(p => !ownerData.isBlocked(p))) : 0;
    if (snap.g ? snap.g.t === 0 : isZeroSnapshot(p)) {
        log('[sample] 上游返回全 0 榜单（疑似站点故障），本次快照丢弃');
        state.lastError = '上游返回全 0 榜单，已丢弃';
        save();
        return { added: false, updated: false, skipped: 'zero', withdrawn };
    }
    const nextMembers = publicCurrentMembers(recorded);
    const membersChanged = JSON.stringify(nextMembers) !== JSON.stringify(state.currentMembers || []);
    state.currentMembers = nextMembers;
    const sameTop = last && Array.isArray(last.p) && last.p.length === p.length && pointsEqual(last.p, p);
    if (sameTop && !opts.forceNew && now - last.t < DUP_HEARTBEAT_MS) {
        let dirty = false;
        if (!arraysEqual(last.w, w)) { last.w = w; dirty = true; }
        if (!arraysEqual(last.r, r)) { last.r = r; dirty = true; }
        if (!arraysEqual(last.ra, ra)) { last.ra = ra; dirty = true; }
        if (!arraysEqual(last.rw, rw)) { last.rw = rw; dirty = true; }
        if (!arraysEqual(last.rm, rm)) { last.rm = rm; dirty = true; }
        if (snap.g) {
            const ng = { t: snap.g.t, w: snap.g.w, r: snap.g.r };
            if (!last.g || last.g.t !== ng.t || last.g.w !== ng.w || last.g.r !== ng.r) { last.g = ng; dirty = true; }
        }
        if (dirty || withdrawn || membersChanged) save();
        return { added: false, updated: dirty || membersChanged, withdrawn };
    }
    const resets = detectResets(last, recorded, now);
    const ids = allocateIds(recorded, last);
    const entry = { t: now, p, w, r, i: ids, ra, rw, rm };
    if (snap.g) entry.g = { t: snap.g.t, w: snap.g.w, r: snap.g.r };
    if (resets.dropped > 2) entry.x = 1;
    if (resets.clearWeek) entry.xw = 1;
    if (resets.clearMonth) entry.xr = 1;
    if (last && last.t && utcDay(last.t) !== utcDay(now)) entry.nf = 1;
    state.entries.push(entry);
    const compFlagsAdded = markCompFlags(state.entries);
    if (compFlagsAdded) log('[sample] 识别补分快照 ' + compFlagsAdded + ' 条');
    state.lastSampleAt = now;
    state.upstreamAt = snap.at;
    state.upstreamDay = snap.day;
    state.lastError = null;
    compact();
    save();
    return { added: true, updated: false, withdrawn };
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
        // 补分快照即使落在被抽稀的桶里也保留，否则时间轴上的虚线会随抽稀消失。
        if (e.c) { out.push(e); continue; }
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
    pruneNames();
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

async function tickSample() {
    if (sampling) return;
    sampling = true;
    lastAttemptAt = Date.now();
    let nextDelay = SAMPLE_MS;
    try {
        const res = await sampleOnce();
        log('[sample] ' + (res.added ? '新增快照' : res.updated ? '上游未变，就地更新周/月/全站' : '上游未变，跳过') +
            '，历史 ' + state.entries.length + ' 条');
    } catch (e) {
        state.lastError = e.message;
        save();
        nextDelay = 60e3;
        log('[sample] 失败：' + e.message + '，60 秒后重试');
    } finally {
        sampling = false;
        clearTimeout(sampleTimer);
        sampleTimer = setTimeout(tickSample, nextDelay);
        if (sampleTimer.unref) sampleTimer.unref();
    }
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
    if (!list) list = await fetchJson(ENGINE_RELEASES_URL, 25000);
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
    if (engineBusy) return;
    engineBusy = true;
    try {
        let rel = null, natives = null;
        try { rel = await fetchJson(ENGINE_URL, 20000); } catch (e) { log('[engine] release.json 失败：' + e.message); }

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

        // GitHub 偶尔失败（证书/限流/网络）时，不能因此丢失「官方已切换」的判断：
        // 用已有 native 事件推断当前上游是否已有 native 构建。
        const latestNativeBefore = state.engineEvents.filter(e => e.kind === 'native').slice(-1)[0] || null;
        const currentNative = up
            ? (natives
                ? (natives.find(x => x.engine === up.engine) || null)
                : (latestNativeBefore && latestNativeBefore.engine === up.engine ? latestNativeBefore : null))
            : null;
        // 上游已切换且当前引擎尚无 native 构建时才记「官方回退」；已发布 native 的引擎不补 upstream 噪声。
        // 不再要求本次 GitHub 查询成功（natives 非空），否则证书失败会永久漏掉事件。
        if (up && !currentNative && prevEngine && prevEngine !== up.engine) {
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
                // true=官方回退（上游引擎当前无 native 构建）；false=已有对应 native；null=未知
                fallback: up ? (currentNative ? false : ((natives || latestNative) ? true : null)) : null,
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
        engineTimer = setTimeout(pollEngine, ENGINE_POLL_MS);
        if (engineTimer.unref) engineTimer.unref();
    }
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
    for (const f of ['x', 'xw', 'xr', 'nf', 'c']) if (raw[f]) e[f] = 1;   // xs / nr 已废弃（脚本 1.74 起不再读写）
    return e;
}

/**
 * 导出 v2 附带的两张表（与脚本 importExtras 同口径）：
 *   names = id → 用户名；keys = 当日「站点 key → 内部 id」映射（隔天自动作废，不能合并）
 */
function importExtras(payload) {
    const out = { names: {}, keys: null, profiles: {} };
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
    const res = { names: 0, keys: 0, profiles: 0, keysSkipped: false, nextRaised: false };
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
    state.currentMembers = [];
    state.nextId = 0;
    state.lastSampleAt = 0;
    state.upstreamAt = null;
    state.upstreamDay = null;
    state.lastError = null;
    save(true);
    log('[reset] 已清空 ' + n + ' 条历史');
    return { cleared: n };
}

// ---------------------------------------------------------------- HTTP 辅助

const JSON_TYPE = 'application/json; charset=utf-8';

function sendJson(res, code, obj) {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(code, {
        'Content-Type': JSON_TYPE,
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
    });
    res.end(body);
}

function clientIp(req) {
    const raw = req.headers['x-real-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '';
    return String(raw).trim().replace(/^::ffff:/, '');
}

function isLocal(req) {
    const ip = clientIp(req);
    return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

function requestIsSecure(req) {
    return req.socket.encrypted === true || isLocal(req) || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
}

async function readJsonSmall(req) {
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        throw Object.assign(new Error('需要 JSON 请求'), { status: 415 });
    }
    const text = await readBody(req, 2 * 1024 * 1024);
    try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch (e) {}
    throw Object.assign(new Error('不是合法 JSON 对象'), { status: 400 });
}

function readBody(req, maxBytes) {
    const cap = Number(maxBytes) > 0 ? Number(maxBytes) : MAX_BODY;
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', c => {
            size += c.length;
            if (size > cap) { reject(Object.assign(new Error('请求体过大'), { status: 413 })); req.destroy(); return; }
            chunks.push(c);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

function clientMember(p) {
    let rawId = p.profile ? state.profiles['p:' + p.profile] : undefined;
    if (rawId == null) rawId = state.idMap[p.key];
    return {
        id: Number.isFinite(Number(rawId)) ? Number(rawId) : null,
        key: String(p.key), name: p.name || '', profile: p.profile == null ? null : String(p.profile),
        pts: Number(p.pts) || 0, week: Number(p.week) || 0, recent: Number(p.recent) || 0,
        rankAll: p.rankAll == null ? null : Number(p.rankAll),
        rankWeek: p.rankWeek == null ? null : Number(p.rankWeek),
        rankRecent: p.rankRecent == null ? null : Number(p.rankRecent),
        contributorRank: p.contributorRank || null
    };
}

function metaPayload(req) {
    const es = state.entries;
    return {
        ok: true,
        local: isLocal(req),
        clientIp: clientIp(req),
        count: es.length,
        first: es.length ? es[0].t : null,
        last: es.length ? es[es.length - 1].t : null,
        historyRevision: ownerData.revision + ':' + historyRevision,
        sampleMs: SAMPLE_MS,
        lastSampleAt: state.lastSampleAt || null,
        lastAttemptAt: lastAttemptAt || null,
        upstreamAt: state.upstreamAt,
        upstreamDay: state.upstreamDay,
        lastError: state.lastError,
        nextSampleAt: state.lastSampleAt ? state.lastSampleAt + SAMPLE_MS : null,
        serverTime: Date.now()
    };
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

function serveStatic(req, res) {
    let rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.resolve(SITE_DIR, '.' + rel);
    if (!file.startsWith(SITE_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (err, buf) => {
        if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(buf);
    });
}

// ---------------------------------------------------------------- 路由

const server = http.createServer(async (req, res) => {
    const rawUrl = req.url || '/';
    const url = rawUrl.split('?')[0];
    const query = new URLSearchParams(rawUrl.split('?')[1] || '');
    const method = (req.method || 'GET').toUpperCase();

    try {
        if (url === '/api/health') {
            return sendJson(res, 200, { ok: true, pid: process.pid, uptime: Math.round(process.uptime()), count: state.entries.length });
        }

        if (url === '/api/meta' && method === 'GET') {
            return sendJson(res, 200, metaPayload(req));
        }

        // 一次拿全：历史 + key→id 映射 + 当前榜单（首屏只发一个请求）
        if (url === '/api/bootstrap' && method === 'GET') {
            // 首屏不等回源：上游回源慢的时候，这一等就是整个首屏的等待时间。
            let top = [];
            try {
                const cached = upstreamCached();
                if (cached) top = buildSnapshot(cached).top.filter(m => !ownerData.isBlocked(m)).map(clientMember);
            } catch (e) {
                state.lastError = e.message;
            }
            // 上游临时失联或还没缓存时，最近一次成功快照的公开成员仍可用来选人看历史。
            if (!top.length) top = (state.currentMembers || []).map(clientMember);
            const days = queryDays(query, BOOTSTRAP_DAYS);
            const entries = entriesWithin(days);
            const mergedEntries = publicHistory.project(entries, days);
            const hourlyMembers = publicHistory.members(entriesWithin(0));
            return sendJson(res, 200, {
                ok: true,
                meta: Object.assign(metaPayload(req), { windowDays: days, windowCount: mergedEntries.length }),
                entries: mergedEntries,
                names: state.names,
                leftmarks: state.leftmarks,
                logline: state.logline,
                keys: { day: utcDay(Date.now()), next: state.nextId, map: state.idMap },
                profiles: state.profiles,
                top: top.concat(hourlyMembers.filter(h => !ownerData.isBlocked({ name: h.name, profile: h.profile }) && !top.some(t => t.id != null && Number(t.id) === Number(h.id))))
            });
        }

        if (url === '/api/history' && method === 'GET') {
            const days = queryDays(query, 0);
            let entries = entriesWithin(days);
            if (query.get('thin') === '1') entries = thinByInterval(entries, SAMPLE_MS);
            // names / profiles 一并下发：长开页面的名字表也能随历史刷新（匿名 show「匿名」、不出现 #id）
            return sendJson(res, 200, { ok: true, meta: metaPayload(req), entries: publicHistory.project(entries, days), names: state.names, profiles: state.profiles });
        }

        // 记录点（左界）：GET 公开读；POST 只有本机能写（规则不变）。
        // 本机用户调好的记录点会成为其他访客的默认值（脚本本地已存过的那份仍然优先）。
        // 空表不覆盖已有记录点，免得没设过的访客把服务端那份冲掉。
        if (url === '/api/leftmarks' && method === 'GET') {
            return sendJson(res, 200, { ok: true, marks: state.leftmarks, updatedAt: state.leftmarksAt || null });
        }

        if (url === '/api/leftmarks' && method === 'POST') {
            if (!isLocal(req)) return sendJson(res, 403, { ok: false, error: '记录点只允许在本机（127.0.0.1）设置' });
            let payload;
            try { payload = JSON.parse((await readBody(req)).replace(/^\uFEFF/, '')); }
            catch (e) { return sendJson(res, 400, { ok: false, error: '不是合法 JSON：' + e.message }); }
            const marks = {};
            const src = (payload && payload.marks && typeof payload.marks === 'object') ? payload.marks : payload;
            for (const k of Object.keys(src || {})) {
                const v = Number(src[k]);
                if (/^[a-z]+\|[a-z]+$/.test(k) && isFinite(v) && v > 0) marks[k] = Math.round(v);
            }
            state.leftmarks = marks;
            state.leftmarksAt = Date.now();
            save(true);
            log('[leftmarks] 本机更新记录点 ' + Object.keys(marks).length + ' 条');
            return sendJson(res, 200, { ok: true, marks: state.leftmarks, updatedAt: state.leftmarksAt });
        }

        // 纵轴分界：GET 公开读；POST 只有本机能写（和记录点同一套规则）
        if (url === '/api/logline' && method === 'GET') {
            return sendJson(res, 200, { ok: true, value: state.logline, updatedAt: state.loglineAt || null });
        }

        if (url === '/api/logline' && method === 'POST') {
            if (!isLocal(req)) return sendJson(res, 403, { ok: false, error: '纵轴分界只允许在本机（127.0.0.1）设置' });
            let payload;
            try { payload = JSON.parse((await readBody(req)).replace(/^\uFEFF/, '')); }
            catch (e) { return sendJson(res, 400, { ok: false, error: '不是合法 JSON：' + e.message }); }
            const v = Number(payload && payload.value);
            if (!isFinite(v) || v < 0) return sendJson(res, 400, { ok: false, error: 'value 必须是非负数（0 = 不用对数段）' });
            state.logline = Math.round(v);
            state.loglineAt = Date.now();
            save(true);
            log('[logline] 本机更新纵轴分界 = ' + state.logline);
            return sendJson(res, 200, { ok: true, value: state.logline, updatedAt: state.loglineAt });
        }

        if (url === '/api/engine-events' && method === 'GET') {
            // 机器睡眠/定时器停摆后，页面一打开就把引擎检查踢活；client 会在几秒后重取
            var engineAge = Date.now() - Number((state.engineInfo && state.engineInfo.checkedAt) || 0);
            if (engineAge > 10 * 60e3) {
                try { pollEngine(); } catch (e) { /* 让下面的响应先返回旧状态 */ }
            }
            return sendJson(res, 200, {
                ok: true,
                events: state.engineEvents,
                info: state.engineInfo,
                updatedAt: state.engineUpdatedAt || null
            });
        }

        // Owner-authorized data management. Import stays private; publishing is explicit.
        if (url === '/api/owner/import' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            await readJsonSmall(req);
            const out = await ownerData.importData(req.headers.authorization);
            return sendJson(res, out.status, out.body);
        }
        if (url === '/api/owner/publish' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            const b = await readJsonSmall(req);
            const out = await ownerData.publish(req.headers.authorization, { anonymousDisplay: (b && typeof b.anonymousDisplay === 'boolean') ? b.anonymousDisplay : undefined });
            if (out.body && out.body.info) touchHistory();
            return sendJson(res, out.status, out.body);
        }
        if (url === '/api/owner/unpublish' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            const b = await readJsonSmall(req);
            const out = await ownerData.unpublish(req.headers.authorization, b.manageToken);
            if (out.body && out.body.ok) { dropHourlyProjection(out.body.info && out.body.info.id, out.body.info && out.body.info.named); touchHistory(); }
            return sendJson(res, out.status, out.body);
        }
        if (url === '/api/owner/withdraw' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            const b = await readJsonSmall(req);
            const out = await ownerData.withdraw(req.headers.authorization, b.manageToken);
            if (out.body && out.body.ok) {
                const info = out.body.info || {};
                if (info.named) purgeIdentityState({ profile: info.profile, username: info.username, displayName: info.displayName, label: info.label });
                dropHourlyProjection(out.body.pid, info.named);
                save(true); touchHistory();
            }
            return sendJson(res, out.status, out.body);
        }
        if (url === '/api/owner/opt-out' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            await readJsonSmall(req);
            const out = await ownerData.optOut(req.headers.authorization);
            if (out.body && out.body.ok) {
                purgeIdentityState(out.body.identity);
                for (const pid of (out.body.removedPids || [])) dropHourlyProjection(pid, false);
                save(true); touchHistory();
            }
            return sendJson(res, out.status, out.body);
        }
        if (url === '/api/owner/opt-out/cancel' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            await readJsonSmall(req);
            const out = await ownerData.cancelOptOut(req.headers.authorization);
            return sendJson(res, out.status, out.body);
        }
        if (url === '/api/owner/clear' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            const b = await readJsonSmall(req);
            const out = await ownerData.clearData(req.headers.authorization, b.manageToken);
            if (out.body && out.body.ok) {
                if (out.body.named && out.body.identity) purgeIdentityState(out.body.identity);
                for (const pid of (out.body.removedPids || [])) dropHourlyProjection(pid, !!out.body.named);
                save(true); touchHistory();
            }
            return sendJson(res, out.status, out.body);
        }
        if (url === '/api/owner/disconnect' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            const b = await readJsonSmall(req);
            const out = await ownerData.disconnect(req.headers.authorization, { revoke: b.revoke === true, manageToken: b.manageToken });
            if (out.body && out.body.ok && out.body.cleared) {
                for (const pid of (out.body.removedPids || [])) dropHourlyProjection(pid, false);
                save(true); touchHistory();
            }
            return sendJson(res, out.status, out.body);
        }
        if (url === '/api/owner/status' && method === 'POST') {
            if (!requestIsSecure(req)) return sendJson(res, 403, { ok: false, error: 'https_required' });
            await readJsonSmall(req);
            const out = await ownerData.status(req.headers.authorization);
            if (out.body && out.body.ok) out.body.auto = (out.body.identityScope && out.body.named) ? ownerAutoStats({ profile: out.body.profile, username: out.body.username, displayName: out.body.displayName, label: out.body.label }) : { tracked: false, snapshots: 0 };
            return sendJson(res, out.status, out.body);
        }

        // 隐私指令：本站接受「不再追踪 / 清除数据」请求后，把名单下发给独立脚本，
        // 让它停止记录这些人并删掉本机已有的历史。只下发匹配键，不含显示名和原因。
        if (url === '/api/privacy' && method === 'GET') {
            const optOuts = ownerData.optOutKeys ? ownerData.optOutKeys() : [];
            return sendJson(res, 200, {
                ok: true,
                optOuts,
                updatedAt: ownerData.revision ? ownerData.revision : null,
                serverTime: Date.now()
            });
        }

        if (url === '/api/contributors' && method === 'GET') {
            try {
                // 有缓存就立刻返回（过期也先用着，后台刷新），只有一次都没有时才等回源。
                const json = upstreamCached() || await refreshUpstream();
                return sendJson(res, 200, json);
            } catch (e) {
                return sendJson(res, 502, { ok: false, error: e.message });
            }
        }

        if (url === '/api/sample' && method === 'POST') {
            if (!isLocal(req)) return sendJson(res, 403, { ok: false, error: '强制采样只允许在本机操作' });
            try {
                const out = await sampleOnce({ forceNew: true });
                return sendJson(res, 200, Object.assign({ ok: true }, out, { count: state.entries.length }));
            } catch (e) {
                state.lastError = e.message;
                save();
                return sendJson(res, 502, { ok: false, error: e.message });
            }
        }

        if (url === '/api/reset' && method === 'POST') {
            if (!isLocal(req)) return sendJson(res, 403, { ok: false, error: '清空历史只允许在本机操作' });
            return sendJson(res, 200, Object.assign({ ok: true }, resetHistory()));
        }

        if (url.startsWith('/api/')) return sendJson(res, 404, { ok: false, error: '未知接口 ' + url });

        return serveStatic(req, res);
    } catch (e) {
        log('[http] ' + method + ' ' + url + ' 出错：' + (e && e.message));
        if (!res.headersSent) sendJson(res, e.status || 500, { ok: false, error: e.message || String(e) });
        else res.end();
    }
});

server.requestTimeout = 120e3;
server.headersTimeout = 60e3;

loadState();

server.listen(PORT, HOST, () => {
    log('[start] dc-wfsim-stats 监听 http://' + HOST + ':' + PORT + '，历史 ' + state.entries.length + ' 条，采样间隔 ' + Math.round(SAMPLE_MS / 1000) + ' 秒');
    tickSample();
    pollEngine();
});

process.on('uncaughtException', e => log('[uncaught] ' + (e && e.stack || e)));
process.on('unhandledRejection', e => log('[unhandled] ' + (e && e.stack || e)));

function shutdown(sig) {
    log('[exit] 收到 ' + sig + '，保存数据后退出');
    save(true);
    setTimeout(() => process.exit(0), 200);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGBREAK', () => shutdown('SIGBREAK'));
