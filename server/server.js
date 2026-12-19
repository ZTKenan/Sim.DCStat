// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
// Public listener for the review copy. Only a trusted host can supply the
// session and consent adapter. The standalone process serves aggregates.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./config');
const core = require('./core');

const { BOUNDS, MIN_GROUP } = require('./privacy');
let cfg;

const JSON_TYPE = 'application/json; charset=utf-8';

function originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return null;
    return cfg.allowOrigins.indexOf(origin) >= 0 ? origin : null;
}

function sendJson(req, res, code, obj, headers = {}) {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    const h = Object.assign({
        'Content-Type': JSON_TYPE,
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'Vary': 'Origin',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS'
    }, headers);
    const origin = h['Cache-Control'].includes('private') ? null : originAllowed(req);
    if (origin) h['Access-Control-Allow-Origin'] = origin;
    res.writeHead(code, h);
    res.end(req.method === 'HEAD' ? undefined : body);
}

function sendMethodNotAllowed(req, res) {
    sendJson(req, res, 405, {
        ok: false,
        error: 'read-only service: writes run locally through server/tools/dc.js'
    }, { 'Allow': 'GET, HEAD, OPTIONS' });
}

/** 上游多久没成功刷新就按「数据源失联」处理：至少 2 小时，或两个采样间隔 */
function feedStale() {
    if (cfg.demo) return false;
    return core.feedStale();
}

function metaPayload(req) {
    const state = core.state;
    const es = state.entries;
    return {
        ok: true,
        readOnly: true,
        demo: !!cfg.demo,
        count: es.length,
        first: es.length ? es[0].t : null,
        last: es.length ? es[es.length - 1].t : null,
        sampleMs: cfg.sampleMs,
        retentionDays: core.KEEP_DAYS,
        curveKeepDays: cfg.curveKeepDays,
        lastSampleAt: state.lastSampleAt || null,
        lastAttemptAt: core.lastAttempt(),
        upstreamAt: state.upstreamAt,
        upstreamDay: state.upstreamDay,
        lastError: state.lastError ? 'sample unavailable' : null,
        minGroup: MIN_GROUP,
        bounds: BOUNDS,
        stale: feedStale(),
        nextSampleAt: state.lastSampleAt ? state.lastSampleAt + cfg.sampleMs : null,
        serverTime: Date.now()
    };
}

async function sendCurve(req, res, query) {
    const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Origin' };
    const reply = (status, curve = null) => sendJson(req, res, status, { ok: status === 200, curve }, headers);
    if ([...query.keys()].some(k => k !== 'days')) return reply(400);
    const sessions = (req.headers.cookie || '').split(';').map(c => c.trim())
        .filter(c => c.startsWith('wfsim_session='));
    const token = sessions.length === 1 && sessions[0].slice('wfsim_session='.length);
    try {
        const result = await core.readCurve(token, core.queryDays(query, 0));
        return reply(result.status, result.curve);
    } catch {
        return reply(503);
    }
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

function sendStatic(req, res, url) {
    let rel = decodeURIComponent(url || '/');
    if (rel === '/' || rel === '' || rel === '/index.html') rel = '/overview.html';
    // Legacy standalone assets include an independent collector and local cache.
    if (!['/overview.html', '/overview.js', '/overview.css'].includes(rel)) {
        res.writeHead(404);
        return res.end('not found');
    }
    const file = path.resolve(cfg.siteDir, '.' + rel);
    const relPath = path.relative(cfg.siteDir, file);
    if (!relPath || relPath.startsWith('..') || path.isAbsolute(relPath)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('forbidden');
    }
    fs.readFile(file, (err, buf) => {
        if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
        res.writeHead(200, {
            'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
            'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
            'Cache-Control': 'no-store'
        });
        res.end(req.method === 'HEAD' ? undefined : buf);
    });
}

async function handler(req, res) {
    const rawUrl = req.url || '/';
    let url = rawUrl.split('?')[0];
    const query = new URLSearchParams(rawUrl.split('?')[1] || '');
    const method = (req.method || 'GET').toUpperCase();

    try {
        const basePath = (cfg.basePath || '').replace(/\/+$/, '');
        if (basePath) {
            if (url === basePath) {
                res.writeHead(302, { Location: basePath + '/' + (rawUrl.includes('?') ? '?' + rawUrl.split('?')[1] : '') });
                return res.end();
            }
            if (!url.startsWith(basePath + '/')) {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                return res.end('not found');
            }
            url = url.slice(basePath.length) || '/';
        }
        if (method === 'OPTIONS') {
            if (!originAllowed(req)) {
                res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
                return res.end('origin not allowed');
            }
            res.writeHead(204, { 'Access-Control-Allow-Origin': req.headers.origin,
                'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', Vary: 'Origin' });
            return res.end();
        }
        if (method !== 'GET' && method !== 'HEAD') return sendMethodNotAllowed(req, res);

        if (url === '/api/health') {
            return sendJson(req, res, 200, { ok: true, pid: process.pid, uptime: Math.round(process.uptime()), count: core.state.entries.length });
        }

        if (url === '/api/meta') return sendJson(req, res, 200, metaPayload(req));

        if (url === '/api/bootstrap') {
            const days = core.queryDays(query, 30);
            const entries = core.entriesWithin(days);
            return sendJson(req, res, 200, { ok: true, entries,
                meta: { ...metaPayload(req), windowDays: days, windowCount: entries.length } });
        }

        if (url === '/api/history') {
            const days = core.queryDays(query, 0);
            let entries = core.entriesWithin(days);
            if (query.get('thin') === '1') entries = core.thinByInterval(entries, cfg.sampleMs);
            return sendJson(req, res, 200, { ok: true, meta: metaPayload(req), entries });
        }

        // 记录点（左界）：只读；写入用 tools/dc.js marks
        if (url === '/api/leftmarks') {
            const state = core.state;
            return sendJson(req, res, 200, { ok: true, marks: state.leftmarks, updatedAt: state.leftmarksAt || null });
        }

        // 纵轴分界：只读；写入用 tools/dc.js logline
        if (url === '/api/logline') {
            const state = core.state;
            return sendJson(req, res, 200, { ok: true, value: state.logline, updatedAt: state.loglineAt || null });
        }

        if (url === '/api/curves') return await sendCurve(req, res, query);

        if (url === '/api/engine-events') {
            // 机器睡眠/定时器停摆后，页面一打开就把引擎检查踢活；client 会在几秒后重取
            if (!cfg.demo && core.engineOlderThan(10 * 60e3)) {
                try { core.pollEngine(); } catch (e) { /* 让下面的响应先返回旧状态 */ }
            }
            const state = core.state;
            return sendJson(req, res, 200, {
                ok: true,
                events: state.engineEvents,
                info: state.engineInfo,
                updatedAt: state.engineUpdatedAt || null
            });
        }

        if (url === '/api/contributors') return sendJson(req, res, 410, { ok: false });

        if (url.startsWith('/api/')) return sendJson(req, res, 404, { ok: false, error: '未知接口 ' + url });

        return sendStatic(req, res, url);
    } catch (e) {
        if (!res.headersSent) sendJson(req, res, 500, { ok: false, error: 'request failed' });
        else res.end();
    }
}

// One storage instance per process. The host may call withdraw(profile) when
// a consent change commits, including a transition to an unidentifiable row.
function createServer(config, authority) {
    cfg = core.configure(config, authority);
    core.loadState();
    const server = http.createServer(handler);
    server.requestTimeout = 120e3;
    server.headersTimeout = 60e3;
    server.withdraw = core.withdraw;
    server.once('close', core.stopExpiry);
    return server;
}

function run() {
    const argv = process.argv.slice(2);
    const index = argv.indexOf('--config');
    const env = index === -1 ? process.env : { ...process.env, DC_CONFIG: path.resolve(argv[index + 1]) };
    const config = loadConfig(env);
    const lock = config.dataFile + '.lock';
    if (!config.demo) {
        fs.mkdirSync(path.dirname(lock), { recursive: true });
        fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
        process.once('exit', () => fs.rmSync(lock, { force: true }));
    }
    const server = createServer(config);
    server.listen(cfg.port, cfg.host, () => {
        core.log('[start] http://' + cfg.host + ':' + server.address().port + cfg.basePath + '/');
        core.start();
    });
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.once(sig, () => {
        server.close(() => process.exit(0));
    });
}

if (require.main === module) run();
module.exports = { createServer };
