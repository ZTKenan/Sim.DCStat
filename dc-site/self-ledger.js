/* Sim.DCStat · 本人授权的只读小时账本
 *
 * 私有层：token 和账本只存在当前浏览器（默认仅本标签页的 sessionStorage，
 * 由用户明确选择才记到本机 localStorage）；账本响应只在内存里绘图。
 * 不写本项目的 localStorage 公共历史，不进服务端，不参与任何公共排名。
 */
(function () {
    'use strict';

    var API_BASE = 'https://wfsim.app';
    var ACCOUNT_URL = 'https://wfsim.app/account#oauth-access';
    var DOC_URL = 'https://github.com/magenie33/wfsim/blob/main/docs/OAUTH.md';
    var META_KEY = 'wfsim-dc-self-v1';
    var TOKEN_KEY = 'wfsim-dc-self-token-v1';
    var PENDING_KEY = 'wfsim-dc-self-oauth-v1';
    var PUB_KEY = 'wfsim-dc-publication-v1';   // 仅本人明确公开后才写：本站公开记录 id + 撤回凭据（不是 WFSim 令牌）
    var HOUR_MS = 3600 * 1000;
    var HOUR_RE = /^\d{4}-\d\d-\d\dT\d\d$/;
    var COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767', '#00a7c4', '#9c6b30'];

    var hooks = {};
    var selfConn = null;       // { storage: 'session' | 'local' | 'memory', token, meta }
    var privateData = null;    // 只在内存：{ me, contribution, ledger, identityRestricted, fetchedAt }
    var authNotice = '';
    var authTab = 'pat';
    var loadingConnect = false;
    var refreshing = false;
    var refreshPromise = null;
    var autoTimer = null;
    var root = null;
    var dialog = null;
    var pubDialog = null;
    var memoryPublication = null;
    var pubBusy = false, pubNotice = '', pubError = '', pubSyncPromise = null;
    var chartState = { mode: 'hour', hidden: Object.create(null), threshold: 0, smooth: 6, selection: null, removedOpen: false, drag: null, geom: null, hover: null, modelInfo: null };
    var themeObserver = null;

    function ss() { try { return window.sessionStorage; } catch (e) { return null; } }
    function ls() { try { return window.localStorage; } catch (e) { return null; } }
    function storeOf(name) { return name === 'local' ? ls() : (name === 'session' ? ss() : null); }
    function readJson(st, key) {
        if (!st) return null;
        try { var raw = st.getItem(key); if (raw == null) return null; var v = JSON.parse(raw); return v && typeof v === 'object' ? v : null; }
        catch (e) { return null; }
    }
    function readRaw(st, key) { if (!st) return null; try { return st.getItem(key); } catch (e) { return null; } }
    function notify(msg, ms) { try { if (typeof hooks.onToast === 'function') hooks.onToast(msg, ms); } catch (e) {} }
    function changeViewHook() { try { if (typeof hooks.onViewChange === 'function') hooks.onViewChange(); } catch (e) {} }

    function getSelfConn() {
        if (selfConn) return selfConn;
        var names = ['session', 'local'];
        for (var i = 0; i < names.length; i++) {
            var st = storeOf(names[i]);
            var meta = readJson(st, META_KEY);
            var token = readRaw(st, TOKEN_KEY);
            if (meta && meta.v === 1 && meta.connected === true && typeof token === 'string' && token) {
                selfConn = { storage: names[i], token: token, meta: meta };
                return selfConn;
            }
        }
        return null;
    }
    function clearStoredConn() {
        var stores = [ss(), ls()];
        for (var i = 0; i < stores.length; i++) {
            var st = stores[i];
            if (!st) continue;
            try { st.removeItem(META_KEY); st.removeItem(TOKEN_KEY); } catch (e) {}
        }
    }
    function saveConn(meta, token, storeName) {
        clearStoredConn();
        var st = storeName === 'local' ? ls() : ss();
        try {
            if (st) { st.setItem(META_KEY, JSON.stringify(meta)); st.setItem(TOKEN_KEY, token); }
            selfConn = { storage: st ? storeName : 'memory', token: token, meta: meta };
            return true;
        } catch (e) {
            selfConn = { storage: 'memory', token: token, meta: meta };
            return false;
        }
    }
    function updateSelfMeta(patch) {
        var c = getSelfConn();
        if (!c) return;
        for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) c.meta[k] = patch[k];
        var st = storeOf(c.storage);
        if (!st) return;
        try { st.setItem(META_KEY, JSON.stringify(c.meta)); } catch (e) {}
    }
    function pendingRequest() {
        var st = ss();
        var p = readJson(st, PENDING_KEY);
        return (p && p.v === 1 && typeof p.state === 'string' && typeof p.verifier === 'string') ? p : null;
    }
    function savePending(p) { var st = ss(); if (!st) return false; try { st.setItem(PENDING_KEY, JSON.stringify(p)); return true; } catch (e) { return false; } }
    function clearPending() { var st = ss(); if (st) { try { st.removeItem(PENDING_KEY); } catch (e) {} } }

    function makeError(kind, message) { var e = new Error(message); e.userKind = kind; e.userMessage = message; return e; }
    function userMessage(e) { return (e && (e.userMessage || e.message)) ? (e.userMessage || e.message) : '操作没有完成，请稍后再试。'; }

    function apiRequest(path, token, options) {
        options = options || {};
        var headers = {};
        if (token) headers.Authorization = 'Bearer ' + token;
        if (options.body) headers['Content-Type'] = 'application/json';
        return fetch(API_BASE + path, {
            method: options.method || 'GET', headers: headers,
            body: options.body ? JSON.stringify(options.body) : undefined,
            credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'
        }).then(function (res) {
            return res.text().then(function (text) {
                var body = null;
                try { body = JSON.parse(text); } catch (e) {}
                return { httpOk: !!res.ok, status: res.status, body: body };
            });
        }).catch(function () { return { httpOk: false, status: 0, body: null, network: true }; });
    }

    async function loadOwnerData(token) {
        var rs = await Promise.all([
            apiRequest('/api/v1/me', token),
            apiRequest('/api/v1/contribution', token),
            apiRequest('/api/v1/contribution/ledger?from=', token)
        ]);
        var meR = rs[0], conR = rs[1], ledR = rs[2];
        if (meR.status === 401 || conR.status === 401 || ledR.status === 401) {
            throw makeError('invalid', '授权无效、已过期或已被撤回。请到 WFSim 账户重新创建 PAT 或重新授权。');
        }
        if (meR.network || conR.network || ledR.network) throw makeError('network', '连接 WFSim 失败，请检查网络或稍后再试。');
        if (conR.status === 429 || ledR.status === 429) throw makeError('rate', 'WFSim 返回请求过于频繁（429），请稍候再刷新。');
        if (conR.status === 403 || ledR.status === 403) {
            throw makeError('scope', '这份令牌缺少只读作用域 contribution:read。请到 WFSim 账户重新创建令牌或授权，两个只读作用域都选上。');
        }
        if (conR.status === 503 || ledR.status === 503) throw makeError('unavailable', 'WFSim 的小时账本暂时不可用（503），请稍后再试。');
        var ce = conR.body, le = ledR.body;
        if (!conR.httpOk || !ledR.httpOk || !ce || ce.ok !== true || !le || le.ok !== true) {
            throw makeError('server', '读取 WFSim 账本失败（HTTP ' + Math.max(conR.status || 0, ledR.status || 0) + '），请稍后再试。');
        }
        var me = null;
        if (meR.httpOk && meR.body && meR.body.ok === true) me = meR.body;
        var devices = [], byId = Object.create(null);
        function putDevice(d) {
            if (!d || typeof d.id !== 'string' || !d.id) return;
            var id = d.id;
            if (!byId[id]) { byId[id] = { id: id, label: null, removed: false, refused: false }; devices.push(byId[id]); }
            if (typeof d.label === 'string' && d.label.trim()) byId[id].label = d.label.trim();
            if (typeof d.name === 'string' && d.name.trim() && !byId[id].label) byId[id].label = d.name.trim();
            if (d.removed === true) byId[id].removed = true;
            if (d.refused === true) byId[id].refused = true;
        }
        if (Array.isArray(le.devices)) le.devices.forEach(putDevice);
        if (Array.isArray(ce.devices)) ce.devices.forEach(putDevice);
        var hours = [];
        if (Array.isArray(le.hours)) {
            for (var i = 0; i < le.hours.length; i++) {
                var row = le.hours[i];
                if (!row || typeof row.hour !== 'string' || !HOUR_RE.test(row.hour)) continue;
                var pts = Number(row.points);
                if (!isFinite(pts)) continue;
                var did = typeof row.id === 'string' && row.id ? row.id : 'unknown';
                putDevice({ id: did });
                hours.push({ hour: row.hour, id: did, points: pts });
            }
        }
        hours.sort(function (a, b) { return a.hour < b.hour ? -1 : a.hour > b.hour ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
        return {
            me: me, contribution: ce, identityRestricted: me == null,
            ledger: { from: typeof le.from === 'string' ? le.from : '', hours: hours, devices: devices },
            fetchedAt: Date.now()
        };
    }

    function ownerLabel() {
        if (!privateData) return '已授权的本人';
        var m = privateData.me || {};
        return String(m.display_name || m.username || '已授权的本人');
    }
    function ownerMeta(method, remember) {
        var m = privateData && privateData.me || {};
        return {
            v: 1, connected: true, viewing: true, remember: !!remember, method: method || 'pat',
            label: ownerLabel(), username: typeof m.username === 'string' ? m.username : '',
            connectedAt: Date.now()
        };
    }

    // Private hours are refreshed when the view is opened or becomes visible, never on a timer.
    function startAuto() { stopAuto(); }
    function stopAuto() { if (autoTimer) { clearInterval(autoTimer); autoTimer = null; } }

    async function connectToken(token, method, remember) {
        var raw = String(token == null ? '' : token).trim();
        if (!/^wfsim_(?:pat|oat)_[A-Za-z0-9_-]+$/.test(raw)) {
            throw makeError('format', '令牌格式不对：请粘贴以 wfsim_pat_ 开头的只读个人访问令牌（或 OAuth 返回的 wfsim_oat_ 令牌）。');
        }
        loadingConnect = true;
        syncDialogBusy();
        var loaded;
        try { loaded = await loadOwnerData(raw); }
        finally { loadingConnect = false; syncDialogBusy(); }
        var rememberOn = !!remember;
        // 先放入已读取的私有数据，身份标签/用户名才能从 /me 取到；这些只在内存与本次凭证元数据里。
        privateData = loaded;
        var meta = ownerMeta(method || (/^wfsim_oat_/.test(raw) ? 'oauth' : 'pat'), rememberOn);
        var saved = saveConn(meta, raw, rememberOn ? 'local' : 'session');
        authNotice = ''; clearPending();
        if (!saved) notify('浏览器禁止了存储；这次连接仅在当前页面有效，刷新后需重连。', 4500);
        if (typeof hooks.onFirstRunSettled === 'function') hooks.onFirstRunSettled();
        closeSelfDialog();
        activateView();
        if (readPublication()) syncPublicationFromPrivate();
        return { ok: true, label: meta.label };
    }

    async function refresh(opts) {
        opts = opts || {};
        if (refreshPromise) return refreshPromise;
        var c = getSelfConn();
        if (!c) return { ok: false, error: '尚未连接授权账本。' };
        var token = c.token;
        refreshing = true; syncOwnBusy();
        if (!privateData) setBanner('正在读取你的只读小时账本…', '');
        refreshPromise = loadOwnerData(token).then(function (loaded) {
            privateData = loaded;
            setBanner('', '');
            renderSelf();
            if (readPublication()) syncPublicationFromPrivate();
            return { ok: true };
        }).catch(function (e) {
            var msg = userMessage(e);
            if (e && e.userKind === 'invalid') {
                var hadPublic = !!readPublication() && publicationMatchesOwner(readPublication());
                dropSelfConnection();
                authNotice = msg;
                openSelfDialog({ notice: msg });
                if (hadPublic) {
                    return retirePublication().then(function (gone) {
                        if (gone) notify(msg + ' 本站的公开副本也已取消并删除。', 5600);
                        else notify('WFSim 授权已失效，已断开本机连接；但本站的公开副本暂未能取消。恢复网络后重新连接并在公开设置里取消，或等它过期。', 6800);
                        return { ok: false, invalid: true, error: msg, publicRetired: !!gone };
                    });
                }
                notify(msg, 4500);
                return { ok: false, invalid: true, error: msg };
            }
            setBanner((privateData ? '刷新失败，当前显示上次读取的数据：' : '读取失败：') + msg, 'err');
            if (!opts.quiet) notify(msg, 3500);
            return { ok: false, error: msg };
        }).then(function (result) {
            refreshing = false; refreshPromise = null; syncOwnBusy();
            return result;
        });
        return refreshPromise;
    }

    async function revokeCurrent() {
        var c = getSelfConn();
        if (!c) return { ok: false, error: '尚未连接授权账本。' };
        var token = c.token;
        setOwnBusy(true);
        var r = await apiRequest('/api/oauth/revoke', token, { method: 'POST' });
        setOwnBusy(false);
        if (r.httpOk && r.body && r.body.ok === true) {
            var hadPublic = !!readPublication() && publicationMatchesOwner(readPublication());
            dropSelfConnection();
            if (hadPublic) {
                var gone = await retirePublication();
                if (!gone) { notify('已在 WFSim 撤回当前令牌并清除了本机连接；但本站的公开副本暂未能取消。恢复网络后重新连接并在公开设置里取消，或等它 30 天内过期删除。', 6800); return { ok: true, unpublishFailed: true }; }
                notify('已在 WFSim 撤回当前令牌，并清除了本机连接；本站的公开副本也已取消并删除。', 5400);
                return { ok: true, removedPublic: true };
            }
            notify('已在 WFSim 撤回当前令牌，并清除了本机连接。', 4500);
            return { ok: true };
        }
        var msg = '未能确认撤回（' + (r.network ? '网络不可用' : 'HTTP ' + r.status) + '）。请到 WFSim 账户 → OAuth 与个人访问令牌里手动撤销，或先点“仅断开本机”。';
        setBanner(msg, 'err');
        return { ok: false, error: msg };
    }

    function dropSelfConnection() {
        stopAuto();
        selfConn = null; privateData = null; refreshPromise = null;
        clearStoredConn(); clearPending();
        if (root) root.hidden = true;
        try { document.documentElement.classList.remove('dc-self-viewing'); } catch (e) {}
        changeViewHook();
        try { window.dispatchEvent(new Event('resize')); } catch (e) {}
    }
    async function retirePublication() {
        var p = readPublication(); if (!p) return true;
        var r = await localPost('/api/public-ledgers/unpublish', { id: p.id, manageToken: p.manageToken });
        if (r.ok || (r.status === 410) || (r.body && r.body.error === 'not_published')) {
            clearPublication(); renderPublicationState(); if (pubDialog && !pubDialog.hidden) renderPubDialog();
            return true;
        }
        if (pubDialog && !pubDialog.hidden) { pubNotice = ''; pubError = publicationError(r); renderPubDialog(); }
        return false;
    }
    async function disconnectSelfLocal() {
        if (!getSelfConn()) return { ok: false };
        var hadPublic = !!readPublication() && publicationMatchesOwner(readPublication());
        if (hadPublic) {
            var gone = await retirePublication();
            dropSelfConnection();
            if (!gone) { notify('已断开本机私有连接并清除 WFSim 令牌；但本站的公开副本暂未能取消。恢复网络后重新连接并取消公开，或等它过期。', 6000); return { ok: true, unpublishFailed: true }; }
            notify('已断开本机连接并清除 WFSim 令牌；本站的公开副本也已取消并删除。WFSim 账户里的授权未改变。', 5200);
            return { ok: true, removedPublic: true };
        }
        dropSelfConnection();
        notify('已断开本机连接并清除此浏览器保存的令牌；WFSim 账户里的授权未改变。', 4200);
        return { ok: true };
    }
    function activateView() {
        var c = getSelfConn();
        if (!c || !c.token) return false;
        if (c.meta.viewing !== true) updateSelfMeta({ viewing: true });
        ensureOwnUi(); root.hidden = false;
        document.documentElement.classList.add('dc-self-viewing');
        renderSelf(); changeViewHook();
        refresh({ quiet: true });
        requestAnimationFrame(function () { drawSelfChart(); });
        return true;
    }
    function deactivateView() {
        var c = getSelfConn();
        if (c && c.meta.viewing === true) updateSelfMeta({ viewing: false });
        if (root) { root.hidden = true; }
        try { document.documentElement.classList.remove('dc-self-viewing'); } catch (e) {}
        changeViewHook();
        // 原面板在私有视图期间被隐藏；请求它按当前视口重绘，并由尺寸适配收回旧内联尺寸。
        try { window.dispatchEvent(new Event('resize')); } catch (e) {}
    }
    function isConnected() { return !!getSelfConn(); }
    function isViewing() { var c = getSelfConn(); return !!(c && c.meta.viewing === true && c.token); }

    function oauthAvailable() {
        return location.protocol === 'http:' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost') && !!location.port;
    }
    function oauthRedirectUri() { return location.origin + location.pathname; }
    function b64url(bytes) {
        var s = '';
        for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
        return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function randomB64url(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); }
    async function startOAuth(remember) {
        if (!oauthAvailable()) throw makeError('oauth_origin', '当前地址不是本机 HTTP loopback，线上回调域名尚未注册；请改用只读 PAT。');
        if (!window.crypto || !window.crypto.subtle || !window.crypto.getRandomValues) throw makeError('oauth_crypto', '此浏览器不支持 PKCE 所需的加密随机数，请改用只读 PAT。');
        var verifier = randomB64url(32);
        var hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
        var challenge = b64url(new Uint8Array(hash));
        var state = randomB64url(24);
        var redirect = oauthRedirectUri();
        var pending = { v: 1, state: state, verifier: verifier, redirectUri: redirect, remember: !!remember, at: Date.now() };
        if (!savePending(pending)) throw makeError('storage', '浏览器不允许保存本次授权所需的临时状态（sessionStorage），请改用只读 PAT。');
        var q = new URLSearchParams();
        q.set('response_type', 'code'); q.set('client_id', 'sim_dcstat'); q.set('redirect_uri', redirect);
        q.set('scope', 'identity:read contribution:read'); q.set('state', state);
        q.set('code_challenge_method', 'S256'); q.set('code_challenge', challenge);
        location.assign(API_BASE + '/oauth/authorize?' + q.toString());
        return { redirecting: true };
    }

    function cleanupOAuthUrl() {
        try {
            var u = new URL(location.href);
            u.searchParams.delete('code'); u.searchParams.delete('state'); u.searchParams.delete('error'); u.searchParams.delete('error_description');
            history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
        } catch (e) {}
    }
    async function resumeOAuthReturn() {
        var q;
        try { q = new URLSearchParams(location.search); } catch (e) { return { handled: false }; }
        if (!q.has('code') && !q.has('error')) return { handled: false };
        var returnedState = q.get('state') || '';
        var pending = pendingRequest();
        cleanupOAuthUrl(); clearPending();
        function oauthFail(msg) { authNotice = msg; if (dialog && !dialog.hidden) setAuthMessage(msg, 'err'); return { handled: true, ok: false, error: msg }; }
        if (!pending || returnedState !== pending.state) return oauthFail('授权回调的状态校验失败，已忽略这次回调。请重新发起授权或改用只读 PAT。');
        if (q.get('error')) return oauthFail(q.get('error') === 'access_denied' ? '你取消了 WFSim 授权，没有连接帐本。可以重新授权或改用只读 PAT。' : 'WFSim 授权没有完成，请重新尝试或改用只读 PAT。');
        var code = q.get('code');
        if (!code) return oauthFail('WFSim 没有返回授权码，请重新授权或改用只读 PAT。');
        var r = await apiRequest('/api/oauth/token', '', { method: 'POST', body: { grant_type: 'authorization_code', code: code, code_verifier: pending.verifier, client_id: 'sim_dcstat', redirect_uri: pending.redirectUri } });
        if (!r.httpOk || !r.body || r.body.ok !== true || typeof r.body.access_token !== 'string') {
            var reason = r.body && (r.body.error || r.body.reason);
            return oauthFail(reason === 'invalid_grant' ? '授权码已失效或已经使用，请重新发起授权。' : '换取授权令牌失败' + (r.status ? '（HTTP ' + r.status + '）' : '（网络不可用）') + '，请重新授权或改用只读 PAT。');
        }
        try {
            var res = await connectToken(r.body.access_token, 'oauth', pending.remember);
            return { handled: true, ok: true, label: res.label };
        } catch (e) {
            return oauthFail(userMessage(e));
        }
    }

    // ---------------------------------------------------------------- 授权弹层 UI
    function $id(id) { return document.getElementById(id); }
    function setAuthMessage(msg, tone) {
        if (!dialog) return;
        var el = $id('dc-self-authmsg');
        if (!el) return;
        el.textContent = msg || '';
        el.className = 'dcs-authmsg' + (msg ? ' show' : '') + (tone ? ' ' + tone : '');
    }
    function ensureDialog() {
        if (dialog) return dialog;
        var el = document.createElement('div');
        el.id = 'dc-self-dialog'; el.hidden = true;
        el.innerHTML = [
            '<div class="dcs-modal" role="dialog" aria-modal="true" aria-labelledby="dc-self-dialog-title" aria-describedby="dc-self-dialog-sub">',
            '<div class="dcs-modal-head"><div><h2 id="dc-self-dialog-title">我的授权小时账本</h2>',
            '<p class="dcs-modal-sub" id="dc-self-dialog-sub">只读授权 · 默认仅本人可见 · 公开需另行开启</p></div>',
            '<button type="button" class="dcs-modal-x" id="dc-self-dialog-x" aria-label="关闭授权窗口">×</button></div>',
            '<div class="dcs-modal-scroll">',
            '<div id="dc-self-authmsg" class="dcs-authmsg" role="status" aria-live="polite"></div>',
            '<div class="dcs-privnote"><b>这是只读的本人视图。</b> 用 WFSim 只读授权查看自己的小时账本。即使你在 WFSim 榜单上未具名，只要授权含 identity:read，本站也会知道 WFSim 提供的显示名和用户名；默认仍只有你自己看得到。<b>不公开时</b>，账本只在此浏览器内存中绘图，不发送给本站，不进公共历史、榜单或排名。授权只允许读取，不等于同意公开；要公开，请连接到账本后点“公开设置”另行开启。</div>',
            '<div id="dc-self-connected" hidden><div class="dcs-connected"><b id="dc-self-who"></b><small id="dc-self-how"></small>',
            '<button type="button" class="dcs-btn primary" id="dc-self-open">查看我的账本</button>',
            '<button type="button" class="dcs-btn dcs-ghost" id="dc-self-dialog-localout">仅断开本机</button>',
            '<button type="button" class="dcs-btn danger" id="dc-self-dialog-revoke">撤回当前令牌并断开</button></div>',
            '<p class="dcs-help">撤回授权的方法：到 <a href="' + ACCOUNT_URL + '" target="_blank" rel="noopener noreferrer">WFSim 账户 → OAuth 与个人访问令牌</a> 撤销 Sim.DCStat 的应用授权或删除对应 PAT；也可以点上面的“撤回当前令牌并断开”。</p></div>',
            '<div id="dc-self-connect">',
            '<div class="dcs-tabs" role="tablist" aria-label="连接方式">',
            '<button type="button" class="dcs-tab" role="tab" id="dc-self-tab-pat" data-dcs-authtab="pat" aria-selected="true" aria-controls="dc-self-panel-pat">个人访问令牌（PAT）</button>',
            '<button type="button" class="dcs-tab" role="tab" id="dc-self-tab-oauth" data-dcs-authtab="oauth" aria-selected="false" aria-controls="dc-self-panel-oauth">WFSim 授权（PKCE）</button></div>',
            '<div class="dcs-tabpanel" id="dc-self-panel-pat" role="tabpanel" aria-labelledby="dc-self-tab-pat">',
            '<form id="dc-self-pat-form" autocomplete="off"><div class="dcs-field"><label for="dc-self-pat">只读个人访问令牌</label>',
            '<div class="dcs-field-row"><input id="dc-self-pat" type="password" name="wfsim-pat" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="粘贴 wfsim_pat_…" aria-describedby="dc-self-authmsg">',
            '<button type="submit" class="dcs-btn primary" id="dc-self-pat-submit">连接并查看</button></div></div></form>',
            '<p class="dcs-help">仅连接和私有查看时，令牌只会放在 Authorization 请求头里发给 <code>https://wfsim.app</code>，不会进入网址、本站日志或公共历史。只读作用域：<code>identity:read</code> 与 <code>contribution:read</code>。若之后主动开启公开，令牌会再发给本站一次做核对，详见公开设置。</p></div>',
            '<div class="dcs-tabpanel" id="dc-self-panel-oauth" role="tabpanel" aria-labelledby="dc-self-tab-oauth" hidden>',
            '<div class="dcs-oauthbox"><p>用你在 wfsim.app 的已登录会话完成只读同意。Sim.DCStat 已预注册本机回调，不会接触主站 Cookie 或登录密码；授权码只在本机换取令牌。</p>',
            '<ul><li>请求作用域只有 <b>identity:read</b> 与 <b>contribution:read</b></li><li>授权码有效期很短且只能使用一次；PKCE S256 防止被截获后冒用</li><li>返回本机页面后，凭据默认只保存在此标签页；不公开时账本仅在内存中绘图；勾选记住才把凭据写入本机</li></ul>',
            '<button type="button" class="dcs-btn primary" id="dc-self-oauth-start">前往 WFSim 授权</button>',
            '<div class="dcs-oauthoff" id="dc-self-oauth-off" hidden>当前网址不是本机 HTTP loopback（127.0.0.1 / localhost 且带端口）。线上回调域名尚未注册，请在这个页面上使用只读 PAT；在本机预览地址打开时可用一键授权。</div></div>',
            '<p class="dcs-help">回调地址：<code id="dc-self-redirect"></code>（仅本机回环，不经过第三方中转）。</p></div>',
            '<label class="dcs-check"><input type="checkbox" id="dc-self-remember"><span>在本浏览器记住这次授权（默认不勾：只放本标签页的 sessionStorage，关闭标签即清除；勾选后写本机 localStorage。共享电脑请勿勾选。）</span></label>',
            '<p class="dcs-help">还没有令牌？到 <a href="' + ACCOUNT_URL + '" target="_blank" rel="noopener noreferrer">WFSim 账户 → OAuth 与个人访问令牌</a> 创建只读 PAT：名称自取，最少权限只选 <code>identity:read</code> 与 <code>contribution:read</code>，按需设有效期。完整协议见 <a href="' + DOC_URL + '" target="_blank" rel="noopener noreferrer">OAuth 文档</a>。</p>',
            '</div></div>',
            '<div class="dcs-modal-foot"><button type="button" class="dcs-btn dcs-ghost" id="dc-self-dialog-later">稍后再说</button><span class="dcs-spacer"></span><a href="' + ACCOUNT_URL + '" target="_blank" rel="noopener noreferrer">管理或撤回我的授权</a></div>',
            '</div>'
        ].join('');
        document.body.appendChild(el); dialog = el;
        el.addEventListener('click', function (e) { if (e.target === el) closeSelfDialog(); });
        $id('dc-self-dialog-x').addEventListener('click', closeSelfDialog);
        $id('dc-self-dialog-later').addEventListener('click', closeSelfDialog);
        $id('dc-self-tab-pat').addEventListener('click', function () { authTab = 'pat'; renderDialogState(); });
        $id('dc-self-tab-oauth').addEventListener('click', function () { authTab = 'oauth'; renderDialogState(); });
        $id('dc-self-oauth-start').addEventListener('click', function () {
            var rem = !!($id('dc-self-remember') && $id('dc-self-remember').checked);
            setAuthMessage('', '');
            startOAuth(rem).catch(function (e) { setAuthMessage(userMessage(e), 'err'); });
        });
        $id('dc-self-pat-form').addEventListener('submit', function (ev) {
            ev.preventDefault(); if (loadingConnect) return;
            var inp = $id('dc-self-pat'); var raw = inp.value; inp.value = '';
            var rem = !!($id('dc-self-remember') && $id('dc-self-remember').checked);
            setAuthMessage('正在用只读令牌读取你的账本…', '');
            connectToken(raw, 'pat', rem).then(function () { setAuthMessage('', ''); }).catch(function (e) { setAuthMessage(userMessage(e), 'err'); });
        });
        $id('dc-self-open').addEventListener('click', function () { closeSelfDialog(); activateView(); });
        $id('dc-self-dialog-localout').addEventListener('click', function () { disconnectSelfLocal().then(function () { renderDialogState(); }); });
        $id('dc-self-dialog-revoke').addEventListener('click', function () { setAuthMessage('正在请求 WFSim 撤回当前令牌…', ''); revokeCurrent().then(function (r) { if (r.ok) setAuthMessage('已撤回当前令牌并断开本机连接。', 'ok'); else setAuthMessage(r.error || '撤回没有完成。', 'err'); renderDialogState(); }); });
        document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog && !dialog.hidden) { e.preventDefault(); e.stopPropagation(); closeSelfDialog(); } }, true);
        return el;
    }
    function syncDialogBusy() {
        if (!dialog) return;
        var btn = $id('dc-self-pat-submit'); if (btn) { btn.disabled = loadingConnect; btn.textContent = loadingConnect ? '读取账本中…' : '连接并查看'; }
        var inp = $id('dc-self-pat'); if (inp) inp.disabled = loadingConnect;
    }
    function renderDialogState() {
        if (!dialog) return;
        var c = getSelfConn();
        $id('dc-self-connected').hidden = !c;
        $id('dc-self-connect').hidden = !!c;
        var rem = $id('dc-self-remember');
        if (c) {
            var m = c.meta;
            $id('dc-self-who').textContent = m.label || '已授权的本人';
            $id('dc-self-how').textContent = '已连接 · ' + (m.method === 'oauth' ? 'WFSim 只读 OAuth' : '只读个人访问令牌（PAT）') + ' · ' + (m.remember ? '记住在此浏览器（localStorage）' : '只在本标签页（sessionStorage）');
            $id('dc-self-dialog-localout').hidden = false;
            $id('dc-self-dialog-revoke').hidden = false;
        } else {
            $id('dc-self-tab-pat').setAttribute('aria-selected', authTab === 'pat' ? 'true' : 'false');
            $id('dc-self-tab-oauth').setAttribute('aria-selected', authTab === 'oauth' ? 'true' : 'false');
            $id('dc-self-panel-pat').hidden = authTab !== 'pat';
            $id('dc-self-panel-oauth').hidden = authTab !== 'oauth';
            var avail = oauthAvailable();
            $id('dc-self-oauth-start').hidden = !avail;
            $id('dc-self-oauth-off').hidden = avail;
            $id('dc-self-redirect').textContent = oauthAvailable() ? oauthRedirectUri() : '仅当页面在本机 http://127.0.0.1:<端口> 或 http://localhost:<端口> 时启用';
        }
        syncDialogBusy();
    }
    function openSelfDialog(opts) {
        opts = opts || {};
        ensureDialog();
        if (opts.notice) authNotice = opts.notice;
        setAuthMessage(authNotice || '', authNotice ? 'err' : '');
        renderDialogState();
        dialog.hidden = false;
        setTimeout(function () {
            if (!dialog || dialog.hidden) return;
            var target = getSelfConn() ? $id('dc-self-open') : (authTab === 'pat' ? $id('dc-self-pat') : $id('dc-self-oauth-start'));
            if (target) target.focus();
        }, 30);
    }
    function closeSelfDialog() { if (dialog) dialog.hidden = true; }

    // ---------------------------------------------------------------- 可选公开（本站的独立选择）
    function readPublication() {
        if (memoryPublication) return memoryPublication;
        var p = readJson(ls(), PUB_KEY);
        if (!p || p.v !== 1 || !/^[a-f0-9]{32}$/.test(String(p.id || '')) || typeof p.manageToken !== 'string' || p.manageToken.indexOf('wfsim_dc_pub_') !== 0) return null;
        return p;
    }
    function storePublication(p) {
        memoryPublication = p;
        var st = ls(), ok = false;
        try { if (st) { st.setItem(PUB_KEY, JSON.stringify(p)); ok = true; } } catch (e) {}
        return ok;
    }
    function clearPublication() {
        memoryPublication = null;
        try { var st = ls(); if (st) st.removeItem(PUB_KEY); } catch (e) {}
    }
    function publicationFromLedger(l, manageToken, ownerSub) {
        return { v: 1, id: l.id, manageToken: manageToken, label: l.label, username: l.username, publishedAt: l.publishedAt, updatedAt: l.updatedAt, expiresAt: l.expiresAt, startHour: l.firstHour || null, hoursCount: l.hoursCount, points: l.points, firstHour: l.firstHour || null, lastHour: l.lastHour || null, ownerSub: typeof ownerSub === 'string' ? ownerSub : '' };
    }
    // Public sync must never cross account boundaries. The local site capability alone can manage an old record, but only its owning WFSim account may supply new hours.
    function publicationMatchesOwner(p) {
        if (!p || !privateData || !privateData.me || typeof privateData.me.sub !== 'string' || !privateData.me.sub) return false;
        return typeof p.ownerSub === 'string' && p.ownerSub === privateData.me.sub;
    }

    function aggregateForPublic(ledger, minHour) {
        var sums = Object.create(null), rows = ledger && Array.isArray(ledger.hours) ? ledger.hours : [];
        for (var i = 0; i < rows.length; i++) {
            var h = rows[i]; if (!h || typeof h.hour !== 'string' || !HOUR_RE.test(h.hour) || h.hour < minHour) continue;
            var v = Number(h.points); if (!Number.isSafeInteger(v) || v < 0) continue;
            sums[h.hour] = (sums[h.hour] || 0) + v;
        }
        return Object.keys(sums).sort().map(function (hour) { return { hour: hour, points: sums[hour] }; });
    }
    function localPost(path, payload, headers) {
        return fetch(path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', 'Accept': 'application/json' }, headers || {}), body: JSON.stringify(payload || {}), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' }).then(function (res) {
            return res.text().then(function (text) { var body = null; try { body = JSON.parse(text); } catch (e) {} return { ok: res.ok && body && body.ok === true, status: res.status, body: body }; });
        }).catch(function () { return { ok: false, status: 0, body: null, network: true }; });
    }
    function publicationError(r) {
        if (!r || r.network) return '连接本站失败，公开状态没有改变。请检查网络后再试。';
        var code = r.body && r.body.error;
        if (code === 'identity_required') return '公开需要 identity:read，让本站确认要署名的账号。当前授权仍可私下查看；请改用同时含 identity:read 与 contribution:read 的只读授权。';
        if (code === 'contribution_required') return '公开还需要 contribution:read 来读取小时账本。当前授权仍可私下查看，但不能发布。';
        if (code === 'invalid_token' || r.status === 401) return 'WFSim 授权无效或已过期，没有公开。请重新连接后再试。';
        if (code === 'upstream_busy' || r.status === 429) return 'WFSim 现在限制了请求频率，没有修改公开状态。请稍后再试。';
        if (code === 'upstream_unavailable' || r.status === 503) return 'WFSim 的账本服务暂时不可用，没有修改公开状态。请稍后再试。';
        if (code === 'upstream_unreachable') return '本站连不上 WFSim，没有修改公开状态。请检查网络后再试。';
        if (code === 'https_required') return '公开只能通过 HTTPS 或本机预览提交；当前地址不安全，没有发出授权。';
        if (code === 'bad_manage_token') return '本机的本站撤回凭据已失效（可能在别处重新公开过）。请重新连接 WFSim 后，再点一次“公开”获取新凭据，或直接取消公开。';
        if (code === 'not_published') return '本站的公开记录已经过期或被移除。';
        if (code === 'invalid_rows') return '提交的小时行格式不对，公开内容没有改动。';
        return '公开操作没有完成（HTTP ' + (r.status || '未知') + '），请稍后再试。';
    }
    function pubToggleBusy() { if (pubDialog) { var pp = readPublication(); $id('dc-pub-enable').disabled = pubBusy || !!pp || !privateData || !privateData.me || !privateData.me.sub || !!privateData.identityRestricted; $id('dc-pub-disable').disabled = pubBusy; $id('dc-pub-refresh').disabled = pubBusy || !pp || !publicationMatchesOwner(pp); } if (root) { var b = $id('dcs-public-open'); if (b) b.disabled = pubBusy; } }
    function renderPublicationState() {
        if (!root) return;
        var p = readPublication(), card = $id('dcs-publiccard'); if (!card) return;
        var own = !!p && publicationMatchesOwner(p);
        card.classList.toggle('is-public', own);
        if (p && own) {
            $id('dcs-pub-title').textContent = '我的小时账本已选择公开';
            $id('dcs-pub-state').textContent = '公开页只显示 ' + (p.label || '已授权的本人') + ' 的逐小时合计：从 ' + fmtHourUTC(parseHourMs(p.startHour)) + ' 起，已收到 ' + fmtNum(p.hoursCount || 0) + ' 个小时，合计 ' + fmtNum(p.points || 0) + ' 分。上次更新 ' + localClock(p.updatedAt) + '（本机时间），30 天内不更新会自动隐藏。';
            $id('dcs-public-open').textContent = '管理公开设置…';
        } else if (p) {
            $id('dcs-pub-title').textContent = '这个浏览器保存着另一份公开设置';
            $id('dcs-pub-state').textContent = '这条公开记录署名 ' + (p.label || '已授权的本人') + '，不属于当前连接的 WFSim 账号。当前账号不会更新它，也不会沿用它署名；可以切回原账号管理，或在这里取消并删除旧副本。30 天内不更新会自动过期删除。';
            $id('dcs-public-open').textContent = '管理已保存的公开设置…';
        } else {
            $id('dcs-pub-title').textContent = '公开我的曲线（可选）';
            $id('dcs-pub-state').textContent = '默认只在自己浏览器里可见。公开是单独的明确选择：只会显示账号名和开启之后的逐小时合计，不含设备或此前历史。';
            $id('dcs-public-open').textContent = '公开设置…';
        }
    }
    function renderPubDialog() {
        if (!pubDialog) return;
        var p = readPublication(), c = getSelfConn();
        $id('dc-pub-off-panel').hidden = !!p; $id('dc-pub-on-panel').hidden = !p;
        var msg = pubError || pubNotice || '';
        $id('dc-pub-msg').textContent = msg; $id('dc-pub-msg').className = 'dcs-authmsg' + (msg ? ' show' : '') + (pubError ? ' err' : (pubNotice ? ' ok' : ''));
        if (p) {
            $id('dc-pub-on-summary').textContent = (p.label || '已授权的本人') + ' · 从 ' + fmtHourUTC(parseHourMs(p.startHour)) + ' 起公开 · ' + fmtNum(p.hoursCount || 0) + ' 个小时记录 · 合计 ' + fmtNum(p.points || 0) + ' 分';
            $id('dc-pub-on-expiry').textContent = '最后更新：' + localClock(p.updatedAt) + '（本机时间）。30 天内没有更新会自动隐藏并删除；在本站刷新本人账本时会自动更新。' + (publicationMatchesOwner(p) ? '' : ' 注意：这份公开记录不属于当前连接的 WFSim 账号，当前账号不会更新它；请切回原账号，或在这里取消并删除旧副本。');
            $id('dc-pub-view').href = '/';
        } else {
            var why = '';
            if (!c) why = '尚未连接 WFSim 只读授权，请先连接。';
            else if (!privateData) why = '正在读取账本，请稍候再公开。';
            else if (privateData.identityRestricted || !privateData.me || !privateData.me.username) why = '当前授权没有读到身份（identity:read），本站不知道要公开在谁名下。它仍可作为默认私有的本人账本；要公开请改用同时含 identity:read 与 contribution:read 的只读授权。';
            $id('dc-pub-precondition').textContent = why; $id('dc-pub-precondition').hidden = !why;
        }
        pubToggleBusy();
    }
    function ensurePublicDialog() {
        if (pubDialog) return pubDialog;
        var el = document.createElement('div'); el.id = 'dc-pub-dialog'; el.hidden = true;
        el.innerHTML = [
            '<div class="dcs-modal" role="dialog" aria-modal="true" aria-labelledby="dc-pub-dialog-title">',
            '<div class="dcs-modal-head"><div><h2 id="dc-pub-dialog-title">公开我的小时积分曲线</h2><p class="dcs-modal-sub">可选 · 默认不公开 · 只发布开启后的逐小时合计</p></div><button type="button" class="dcs-modal-x" id="dc-pub-x" aria-label="关闭公开设置">×</button></div>',
            '<div class="dcs-modal-scroll">',
            '<div class="dcs-authmsg" id="dc-pub-msg" role="status" aria-live="polite"></div>',
            '<div id="dc-pub-off-panel"><div class="dcs-privnote"><b>授权只允许读取，不等于同意公开。</b> 不点“公开”按钮，本站不会发布这份账本。</div>',
            '<ul class="dcs-pub-list"><li><b>会公开：</b>你的 WFSim 显示名（没有显示名则用用户名），以及开启之后官方账本实际返回的逐小时合计积分。</li><li><b>不会公开：</b>设备名称、设备 ID、每台设备的分数、开启之前的历史、排名、邮箱或登录状态。</li><li>从开启后的下一个完整 UTC 小时开始，不补以前的历史。官方没返回的小时不按 0 记；在本站刷新本人账本时会更新公开页。30 天内没有更新，公开记录会自动过期并删除。</li><li>开启时只读令牌会随请求发给本站一次，用来向 WFSim 确认身份并读取账本；本站不保存令牌、不写日志。之后更新只用保存在本机网站数据里的撤回凭据，它不是你的 WFSim 令牌。</li><li>即使你在 WFSim 榜单上未具名，开启后本站仍会显示 WFSim 在 identity:read 里给出的显示名或用户名。这只影响 Sim.DCStat 的公开页，不会改变 WFSim 的署名或匿名设置。</li><li>要立即停止公开，请在这里点“取消公开并删除本站副本”；公开页也能由本机取消。断开本机或撤回令牌时会先尝试一起删除公开副本；“仅断开本机”仍不会改变 WFSim 账户里的授权。30 天无更新的公开记录会自动过期删除。</li></ul>',
            '<p class="dcs-pub-pre" id="dc-pub-precondition" hidden></p>',
            '<div class="dcs-pub-actions"><button type="button" class="dcs-btn primary" id="dc-pub-enable">公开我的曲线</button><button type="button" class="dcs-btn dcs-ghost" id="dc-pub-later">暂不公开</button></div></div>',
            '<div id="dc-pub-on-panel" hidden><div class="dcs-connected"><b>已公开</b><small id="dc-pub-on-summary"></small><small id="dc-pub-on-expiry"></small></div>',
            '<p><a id="dc-pub-view" href="/" target="_blank" rel="noopener">到主站积分图像查看公开状态</a></p>',
            '<p class="dcs-help">只有你明确开启之后的小时才会出现在这里；“取消公开”会立即从本站公开页、列表和公开数据文件里删除这条记录，但已下载或截图保存的副本无法收回。若 WFSim 授权失效，本站下次刷新得知后会停止更新并取消公开。</p>',
            '<div class="dcs-pub-actions"><button type="button" class="dcs-btn primary" id="dc-pub-refresh">立即更新公开曲线</button><button type="button" class="dcs-btn danger" id="dc-pub-disable">取消公开并删除本站副本</button></div></div>',
            '</div><div class="dcs-modal-foot"><span class="dcs-spacer"></span><button type="button" class="dcs-btn dcs-ghost" id="dc-pub-close">关闭</button></div></div>'
        ].join('');
        document.body.appendChild(el); pubDialog = el;
        el.addEventListener('click', function (e) { if (e.target === el) closePubDialog(); });
        $id('dc-pub-x').addEventListener('click', closePubDialog); $id('dc-pub-close').addEventListener('click', closePubDialog); $id('dc-pub-later').addEventListener('click', closePubDialog);
        $id('dc-pub-enable').addEventListener('click', function () { enablePublication(); });
        $id('dc-pub-disable').addEventListener('click', function () { disablePublication(); });
        $id('dc-pub-refresh').addEventListener('click', function () { refresh({ quiet: true }); });
        document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && pubDialog && !pubDialog.hidden) { e.preventDefault(); e.stopPropagation(); closePubDialog(); } }, true);
        return el;
    }
    function openPubDialog() { ensurePublicDialog(); if (!pubError) pubNotice = ''; renderPubDialog(); pubDialog.hidden = false; setTimeout(function () { if (pubDialog && !pubDialog.hidden) { var b = $id('dc-pub-enable'); if (b && !b.hidden && !b.disabled && !$id('dc-pub-off-panel').hidden) b.focus(); } }, 30); }
    function closePubDialog() { if (pubDialog) pubDialog.hidden = true; }
    function enablePublication() {
        if (pubBusy) return; var c = getSelfConn();
        if (!c || !c.token) { pubError = '先连接你的 WFSim 只读授权。'; renderPubDialog(); return; }
        var oldPub = readPublication();
        if (oldPub) { pubError = publicationMatchesOwner(oldPub) ? '当前已有公开记录，请直接管理。' : '这个浏览器还保存着另一个账号的公开记录。请先取消并删除那条旧记录，再用当前账号公开。'; renderPubDialog(); return; }
        if (!privateData || privateData.identityRestricted || !privateData.me || !privateData.me.username || !privateData.me.sub) { pubError = '公开需要身份读取（identity:read）；当前连接仍可私下使用，但没有可署名的身份。'; renderPubDialog(); return; }
        pubBusy = true; pubError = ''; pubNotice = '正在请 WFSim 核对身份并读取账本…'; renderPubDialog();
        localPost('/api/public-ledgers/publish', { includeHistory: true, historyDays: 0 }, { Authorization: 'Bearer ' + c.token }).then(function (r) {
            pubBusy = false; if (!r.ok) { pubNotice = ''; pubError = publicationError(r); renderPubDialog(); renderPublicationState(); return; }
            var p = publicationFromLedger(r.body.info, r.body.manageToken, privateData && privateData.me && privateData.me.sub), stored = storePublication(p);
            pubError = ''; pubNotice = stored ? '已公开。已授权的逐小时合计会合入本站公开图像；以后读取这份积分历史时会自动更新。' : '已公开，但浏览器禁止本机存储，无法记住管理凭据。请保持本页开启，或重新连接后再点公开获取新凭据。';
            renderPublicationState(); renderPubDialog(); notify(stored ? '已公开我的小时曲线；在公开设置里可随时取消。' : pubNotice, 4000);
        });
    }
    function disablePublication() {
        if (pubBusy) return; var p = readPublication(); if (!p) { pubNotice = '当前没有公开记录。'; renderPubDialog(); return; }
        pubBusy = true; pubError = ''; pubNotice = '正在取消公开并删除本站副本…'; renderPubDialog();
        localPost('/api/public-ledgers/unpublish', { id: p.id, manageToken: p.manageToken }).then(function (r) {
            pubBusy = false; if (!r.ok) { pubNotice = ''; pubError = publicationError(r); renderPubDialog(); return; }
            clearPublication(); pubError = ''; pubNotice = '已取消公开，本站的列表、公开页和保存的数据里都已删除这条记录。'; renderPublicationState(); renderPubDialog(); notify('已取消公开并删除本站副本。', 3800);
        });
    }
    function syncPublicationFromPrivate() {
        if (pubSyncPromise) return pubSyncPromise; var p = readPublication(); if (!p || !privateData || !getSelfConn()) return Promise.resolve({ ok: false });
        if (!publicationMatchesOwner(p)) return Promise.resolve({ ok: false, foreign: true });
        var rows = aggregateForPublic(privateData.ledger, '0000');
        var officialPoints = privateData.contribution && Number.isFinite(Number(privateData.contribution.points)) ? Number(privateData.contribution.points) : null;
        pubSyncPromise = localPost('/api/public-ledgers/update', { id: p.id, manageToken: p.manageToken, hours: rows, public: true, includeHistory: true, historyDays: 0, officialPoints: officialPoints }).then(function (r) {
            if (r.ok) { var np = publicationFromLedger(r.body.info, r.body.manageToken || p.manageToken, p.ownerSub); storePublication(np); renderPublicationState(); if (pubDialog && !pubDialog.hidden) renderPubDialog(); return { ok: true }; }
            if (r.status === 410 || (r.body && r.body.error === 'not_published')) { clearPublication(); notify('本站的公开记录已经过期或被移除。需要时可在公开设置里重新开启。', 4200); renderPublicationState(); if (pubDialog && !pubDialog.hidden) renderPubDialog(); return { ok: false, expired: true }; }
            var msg = publicationError(r); if (pubDialog && !pubDialog.hidden) { pubNotice = ''; pubError = msg; renderPubDialog(); } notify('公开曲线暂未更新：' + msg, 4200); return { ok: false, error: msg };
        }).catch(function () { return { ok: false }; }).then(function (res) { pubSyncPromise = null; return res; });
        return pubSyncPromise;
    }

    // ---------------------------------------------------------------- 私有账本面板
    var revokeBusy = false;
    function escHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function fmtNum(v) {
        var n = Number(v);
        if (!isFinite(n)) return '—';
        try { return Math.abs(n - Math.round(n)) < 1e-9 ? Math.round(n).toLocaleString('zh-CN') : n.toLocaleString('zh-CN', { maximumFractionDigits: 2 }); }
        catch (e) { return String(n); }
    }
    function fmtCompact(v) {
        var n = Number(v) || 0, a = Math.abs(n);
        if (a >= 100000000) return (n / 100000000).toFixed(a >= 1000000000 ? 0 : 1) + '亿';
        if (a >= 10000) return (n / 10000).toFixed(a >= 100000 ? 0 : 1) + '万';
        return fmtNum(n);
    }
    function two(n) { return n < 10 ? '0' + n : String(n); }
    function hourDate(t) { return new Date(t); }
    function fmtHourUTC(t) { var d = hourDate(t); return String(d.getUTCFullYear()) + '-' + two(d.getUTCMonth() + 1) + '-' + two(d.getUTCDate()) + ' ' + two(d.getUTCHours()) + ':00 UTC'; }
    function localClock(t) { var d = new Date(t); return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); }
    function parseHourMs(s) { if (!HOUR_RE.test(s)) return NaN; return Date.parse(s + ':00:00Z'); }

    function setBanner(msg, tone) {
        if (!root) return;
        var el = $id('dcs-banner'); if (!el) return;
        el.textContent = msg || '';
        el.className = 'dcs-banner' + (msg ? ' show' : '') + (tone ? ' ' + tone : '');
    }
    function syncOwnBusy() {
        if (!root) return;
        var rf = $id('dcs-refresh'), rv = $id('dcs-revoke'), dc = $id('dcs-disconnect');
        if (rf) { rf.disabled = refreshing || revokeBusy; rf.textContent = refreshing ? '刷新中…' : '刷新'; }
        if (rv) { rv.disabled = revokeBusy || refreshing; rv.textContent = revokeBusy ? '正在撤回…' : '撤回当前令牌并断开'; }
        if (dc) dc.disabled = revokeBusy;
    }
    function setOwnBusy(v) { revokeBusy = !!v; syncOwnBusy(); }

    function ensureOwnUi() {
        if (root) return root;
        var el = document.createElement('section');
        el.id = 'dc-self-view'; el.hidden = true;
        el.setAttribute('aria-label', '我的授权小时账本（默认仅本人可见，公开需另行开启）');
        el.innerHTML = [
            '<div class="dcs-shell">',
            '<header class="dcs-head"><div><div class="dcs-kicker"><span class="dcs-priv">默认私有 · 公开可选</span><span>只读授权 · 官方小时账本</span></div>',
            '<h2 id="dcs-title">我的小时账本</h2><div class="dcs-ident" id="dcs-ident"></div></div>',
            '<div class="dcs-headacts"><button type="button" class="dcs-btn" id="dcs-refresh" title="重新读取 WFSim 只读接口，不写入任何公共历史">刷新</button>',
            '<button type="button" class="dcs-btn primary" id="dcs-return">返回公开榜单</button></div></header>',
            '<div class="dcs-banner" id="dcs-banner" role="status" aria-live="polite"></div>',
            '<div class="dcs-scroll" id="dcs-scroll">',
            '<div class="dcs-summary" id="dcs-summary" aria-label="我的贡献摘要"></div>',
            '<div class="dcs-reconcile" id="dcs-reconcile"></div>',
            '<section class="dcs-publiccard" id="dcs-publiccard" aria-labelledby="dcs-pub-title"><div><h3 id="dcs-pub-title">公开我的曲线（可选）</h3><p id="dcs-pub-state"></p></div><button type="button" class="dcs-btn" id="dcs-public-open">公开设置…</button></section>',
            '<section class="dcs-chartcard" aria-labelledby="dcs-charttitle">',
            '<div class="dcs-chartbar"><div><h3 id="dcs-charttitle">每分钟积分图像</h3><div class="dcs-note" id="dcs-note"></div></div>',
            '<div class="dcs-controls"><div class="dcs-seg" id="dcs-modes" role="group" aria-label="图像类型"><button type="button" data-dcs-mode="hour" aria-pressed="true">每分钟积分</button><button type="button" data-dcs-mode="cum" aria-pressed="false">累计积分</button></div><button type="button" class="dcs-btn dcs-ghost" id="dcs-clear-sel">全部历史</button></div></div>',
            '<div class="dcs-filters"><span id="dcs-brushtext">拖动图像选择一段时间；拖动边缘可重新选择</span>',
            '<label>设备累计积分低于 <input type="number" min="0" step="100" value="0" id="dcs-threshold" aria-label="过滤低于此累计积分的设备"> 分就不画</label>',
            '<label>平滑 <input type="range" id="dcs-smooth" min="0" max="24" step="1" value="6" aria-label="图像平滑小时数"><span id="dcs-smoothval">6 小时</span></label></div>',
            '<div class="dcs-plot" id="dcs-plot"><canvas id="dcs-canvas" role="img" aria-label="我的每分钟积分图像"></canvas><div class="dcs-empty" id="dcs-empty" hidden></div><div class="dcs-tip" id="dcs-tip" hidden></div></div>',
            '<div class="dcs-legend" id="dcs-legend" aria-label="设备曲线图例，可点击显示或隐藏"></div></section>',
            '<details class="dcs-details" id="dcs-tablebox"><summary id="dcs-tablesummary">查看最近记录表</summary><div class="dcs-tablewrap"><table class="dcs-table"><thead><tr><th scope="col">UTC 小时</th><th scope="col">设备</th><th scope="col" class="num">积分</th></tr></thead><tbody id="dcs-tablebody"></tbody></table></div></details>',
            '<details class="dcs-details" id="dcs-privacy"><summary>隐私、授权与撤回方法</summary><div class="dcs-detailbody">',
            '<p><b>这是只读的本人视图。</b> 你授权后，这里用 WFSim 官方只读接口画你自己的逐小时账本；即使你在 WFSim 榜单上未具名，本人授权也能查看自己的账本。只要授权含 identity:read，本站就会知道 WFSim 提供的显示名和用户名：你可以看到自己的署名，但默认仍只有本人可见，不会因为授权而自动公开，也不会生成公共具名记录。</p>',
            '<p><b>默认私有：</b> 不公开时，账本响应只在此标签页的内存中绘图，不发送给本站，也不写入公共快照或浏览器历史缓存；它不参与现有公开榜单、五名窗口、名次或积分。要公开，必须在页面上方点「公开设置」另行确认：本站只保存开启后的逐小时合计与账号名，不保存设备明细。本站只请求 <code>identity:read</code> 与 <code>contribution:read</code>；不读取 WFSim 登录 Cookie、邮箱或密码，也没有任何写权限。</p>',
            '<p><b>令牌在哪：</b> 默认只在当前标签页的 <code>sessionStorage</code>，关闭标签即清除；只有你明确勾选“在本浏览器记住”时才放本机 <code>localStorage</code>。账本本身和令牌都不会进入本项目的公共历史或导出 JSON。</p>',
            '<p><b>撤回授权：</b> 到 <a href="' + ACCOUNT_URL + '" target="_blank" rel="noopener noreferrer">WFSim 账户 → OAuth 与个人访问令牌</a> 撤销 Sim.DCStat 的应用授权或删除对应只读 PAT，之后回到这里刷新或重连即可。也可以点下方“撤回当前令牌并断开”，它会请求官方只读 <code>/api/oauth/revoke</code> 并在成功后清除本机令牌；“仅断开本机”只清此浏览器的副本，不会改变 WFSim 账户里的授权。</p>',
            '<p>撤销、过期或权限不足时，这里只会显示明确的错误提示，不会回退显示别人的数据。协议与 scope 见 <a href="' + DOC_URL + '" target="_blank" rel="noopener noreferrer">WFSim OAuth 文档</a>。</p>',
            '</div></details>',
            '</div>',
            '<footer class="dcs-foot"><div class="dcs-footinfo" id="dcs-footinfo"></div><div class="dcs-footacts">',
            '<a href="' + ACCOUNT_URL + '" target="_blank" rel="noopener noreferrer">管理或撤回 WFSim 授权</a>',
            '<button type="button" class="dcs-btn danger" id="dcs-revoke">撤回当前令牌并断开</button><button type="button" class="dcs-btn dcs-ghost" id="dcs-disconnect">仅断开本机</button></div></footer>',
            '</div>'
        ].join('');
        document.body.appendChild(el); root = el;
        $id('dcs-return').addEventListener('click', function () { deactivateView(); notify('已返回公开榜单。授权仍只保存在本机，可在菜单里再次打开。', 3200); });
        $id('dcs-refresh').addEventListener('click', function () { refresh().then(function (r) { if (r && r.ok) notify('已读取最新的只读小时账本。', 2400); }); });
        $id('dcs-public-open').addEventListener('click', function () { pubError = ''; pubNotice = ''; openPubDialog(); });
        $id('dcs-disconnect').addEventListener('click', function () { disconnectSelfLocal().then(function () { if (dialog && !dialog.hidden) renderDialogState(); }); });
        $id('dcs-revoke').addEventListener('click', function () { if (revokeBusy) return; setBanner('正在请求 WFSim 撤回当前令牌…', ''); revokeCurrent().then(function (r) { if (!r.ok) renderSelf(); }); });
        $id('dcs-clear-sel').addEventListener('click', function () { chartState.selection = null; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); });
        $id('dcs-threshold').addEventListener('input', function () { var v = Number(this.value); chartState.threshold = isFinite(v) && v > 0 ? v : 0; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); });
        $id('dcs-smooth').addEventListener('input', function () { var v = Number(this.value); chartState.smooth = isFinite(v) ? Math.max(0, Math.min(24, Math.round(v))) : 0; $id('dcs-smoothval').textContent = chartState.smooth ? chartState.smooth + ' 小时' : '关闭'; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); });
        $id('dcs-modes').addEventListener('click', function (e) { var b = e.target && e.target.closest ? e.target.closest('button[data-dcs-mode]') : null; if (!b) return; chartState.mode = b.getAttribute('data-dcs-mode'); chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); });
        var canvas = $id('dcs-canvas');
        canvas.style.touchAction = 'none';
        canvas.addEventListener('pointermove', function (ev) { if (chartState.drag) { updateChartDrag(ev); return; } onChartPointer(ev); });
        canvas.addEventListener('pointerdown', function (ev) { var g = chartState.geom; if (!g || ev.button && ev.button !== 0) return; var r = canvas.getBoundingClientRect(), x = ev.clientX - r.left; if (x < g.left || x > g.right) return; ev.preventDefault(); try { canvas.setPointerCapture(ev.pointerId); } catch (e) {} chartState.drag = { x0: x, x1: x }; chartState.hover = null; $id('dcs-tip').hidden = true; drawSelfChart(); });
        canvas.addEventListener('pointerup', function (ev) { finishChartDrag(ev); });
        canvas.addEventListener('pointercancel', function () { chartState.drag = null; drawSelfChart(); });
        canvas.addEventListener('dblclick', function () { chartState.selection = null; renderSelf(); });
        canvas.addEventListener('pointerleave', function () { if (chartState.drag) return; chartState.hover = null; chartState.pointer = null; var t = $id('dcs-tip'); if (t) t.hidden = true; drawSelfChart(); });
        canvas.addEventListener('pointerleave', function () { chartState.hover = null; chartState.pointer = null; var t = $id('dcs-tip'); if (t) t.hidden = true; drawSelfChart(); });
        window.addEventListener('resize', function () { if (isViewing()) { cancelAnimationFrame(drawSelfChart._raf || 0); drawSelfChart._raf = requestAnimationFrame(function () { drawSelfChart(); }); } });
        return el;
    }

    function rankOf(v) { var n = Number(v); return isFinite(n) && n > 0 ? n : null; }
    function contributorRankNumber(c, me) {
        var a = c && c.contributor_rank, b = me && me.contributor_rank;
        var r = a && typeof a === 'object' ? a.rank : (b && typeof b === 'object' ? b.rank : null);
        return rankOf(r);
    }
    function renderIdentity() {
        var ident = $id('dcs-ident'); ident.textContent = '';
        var m = privateData && privateData.me || {};
        var label = ownerLabel();
        $id('dcs-title').textContent = label + ' 的小时账本';
        var b = document.createElement('b'); b.textContent = label; ident.appendChild(b);
        if (m.username) { var u = document.createElement('span'); u.textContent = '  @' + m.username; ident.appendChild(u); }
        var pill = document.createElement('span');
        if (privateData && privateData.identityRestricted) { pill.className = 'dcs-pill anon'; pill.textContent = '身份读取未授权'; }
        else if (m.named) { pill.className = 'dcs-pill'; pill.textContent = '具名贡献者'; }
        else { pill.className = 'dcs-pill anon'; pill.textContent = 'WFSim 未具名 · 仅本人可见'; }
        ident.appendChild(pill);
        if (m.developer_honors && m.developer_honors.length) {
            var h = document.createElement('span'); h.textContent = '· 社区开发者'; ident.appendChild(h);
        }
    }
    function summaryItems() {
        var c = privateData && privateData.contribution || {}, m = privateData && privateData.me || {};
        var ranks = c.ranks || {}, devs = Array.isArray(c.devices) ? c.devices : [];
        var ledgerDevs = privateData && privateData.ledger && privateData.ledger.devices || [];
        var removed = ledgerDevs.filter(function (d) { return d.removed; }).length;
        var cr = contributorRankNumber(c, m);
        return [
            { label: '总积分', value: fmtNum(c.points), sub: rankOf(ranks.all) ? '总榜第 ' + ranks.all + ' 名' : '总榜未上榜', main: true },
            { label: '月榜积分', value: fmtNum(c.recent), sub: rankOf(ranks.recent) ? '月榜第 ' + ranks.recent + ' 名' : '月榜未上榜' },
            { label: '周榜积分', value: fmtNum(c.week), sub: rankOf(ranks.week) ? '周榜第 ' + ranks.week + ' 名' : '周榜未上榜' },
            { label: '贡献者段位', value: cr ? '#' + cr : '—', sub: '官方 contributor_rank' },
            { label: '贡献设备', value: String(devs.length), sub: '当前' + (removed ? ' · 账本含已移除 ' + removed + ' 台' : '') }
        ];
    }
    function renderSummary() {
        var box = $id('dcs-summary'); box.textContent = '';
        summaryItems().forEach(function (it) {
            var card = document.createElement('div'); card.className = 'dcs-stat' + (it.main ? ' main' : '');
            var s = document.createElement('small'); s.textContent = it.label;
            var b = document.createElement('b'); b.textContent = it.value; b.title = it.value;
            var d = document.createElement('span'); d.textContent = it.sub; d.title = it.sub;
            card.appendChild(s); card.appendChild(b); card.appendChild(d); box.appendChild(card);
        });
    }

    function buildLedgerModel() {
        if (!privateData || !privateData.ledger) return null;
        var led = privateData.ledger;
        var devices = [], by = Object.create(null);
        (led.devices || []).forEach(function (d) {
            if (!d || typeof d.id !== 'string') return;
            if (!by[d.id]) { var x = { id: d.id, label: d.label || '', removed: !!d.removed, refused: !!d.refused, color: COLORS[devices.length % COLORS.length], colorIndex: devices.length % COLORS.length }; by[d.id] = x; devices.push(x); }
            else { if (d.label) by[d.id].label = d.label; if (d.removed) by[d.id].removed = true; if (d.refused) by[d.id].refused = true; }
        });
        var cells = Object.create(null), records = [];
        (led.hours || []).forEach(function (h) {
            var t = parseHourMs(h.hour); if (!isFinite(t)) return;
            if (!by[h.id]) { var x = { id: h.id, label: '', removed: false, refused: false, color: COLORS[devices.length % COLORS.length], colorIndex: devices.length % COLORS.length }; by[h.id] = x; devices.push(x); }
            var key = t + '|' + h.id;
            if (cells[key]) cells[key].points += Number(h.points) || 0;
            else { cells[key] = { t: t, id: h.id, points: Number(h.points) || 0 }; records.push(cells[key]); }
        });
        records.sort(function (a, b) { return a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
        devices.sort(function (a, b) { return Number(a.removed) - Number(b.removed); });
        devices.forEach(function (d) { d.totalPoints = 0; }); records.forEach(function (r) { if (by[r.id]) by[r.id].totalPoints += r.points; });
        var minT = records.length ? records[0].t : 0, maxT = records.length ? records[records.length - 1].t : 0;
        return { devices: devices, byId: by, records: records, minT: minT, maxT: maxT };
    }
    function buildChartModel(ledger) {
        if (!ledger || !ledger.records.length) return null;
        var ids = ledger.devices.map(function (d) { return d.id; });
        var firstT = ledger.minT, maxT = ledger.maxT, hour = HOUR_MS;
        var startT = firstT, endT = maxT;
        if (chartState.selection) { startT = Math.max(firstT, Math.min(maxT, chartState.selection.start)); endT = Math.max(startT, Math.min(maxT, chartState.selection.end)); }
        var count = Math.round((endT - startT) / hour) + 1; if (count < 1) return null;
        var times = [], i; for (i = 0; i < count; i++) times.push(startT + i * hour);
        var arrays = Object.create(null);
        var removedCount = ledger.devices.filter(function (d) { return d.removed; }).length;
        var removedFolded = removedCount > 0 && (removedCount >= 4 || ledger.devices.length > 12) && !chartState.removedOpen;
        var eligible = ids.filter(function (id) { var d = ledger.byId[id]; return !chartState.hidden[id] && (d.totalPoints || 0) >= chartState.threshold && !(d.removed && removedFolded); });
        if (chartState.mode === 'cum') {
            var fullLen = Math.round((maxT - firstT) / hour) + 1, full = Object.create(null);
            ids.forEach(function (id) { full[id] = new Float64Array(fullLen); });
            ledger.records.forEach(function (r) { var at = Math.round((r.t - firstT) / hour); if (at >= 0 && at < fullLen && full[r.id]) full[r.id][at] += r.points; });
            ids.forEach(function (id) { var arr = full[id], run = 0; for (var j = 0; j < arr.length; j++) { run += arr[j]; arr[j] = run; } });
            var offset = Math.round((startT - firstT) / hour);
            ids.forEach(function (id) { arrays[id] = full[id].slice(offset, offset + count); });
        } else {
            ids.forEach(function (id) { arrays[id] = new Float64Array(count); arrays[id].fill(NaN); });
            ledger.records.forEach(function (r) { if (r.t < startT || r.t > endT) return; var at = Math.round((r.t - startT) / hour); if (at < 0 || at >= count) return; var arr = arrays[r.id]; if (arr) arr[at] = Number.isNaN(arr[at]) ? r.points / 60 : arr[at] + r.points / 60; });
        }
        if (chartState.smooth > 0) {
            var sigma = chartState.smooth, reach = Math.ceil(sigma * 2.5);
            ids.forEach(function (id) { var src = arrays[id], out = new Float64Array(count); out.fill(NaN); for (var j = 0; j < count; j++) { if (Number.isNaN(src[j])) continue; var sw = 0, sv = 0; for (var k = Math.max(0, j - reach); k <= Math.min(count - 1, j + reach); k++) { if (Number.isNaN(src[k])) continue; var w = Math.exp(-0.5 * Math.pow((k - j) / sigma, 2)); sw += w; sv += w * src[k]; } out[j] = sw ? sv / sw : src[j]; } arrays[id] = out; });
        }
        var total = new Float64Array(count); if (chartState.mode === 'hour') total.fill(NaN);
        for (i = 0; i < count; i++) {
            var any = false, sum = 0;
            eligible.forEach(function (id) { var v = arrays[id] ? arrays[id][i] : NaN; if (!Number.isNaN(v)) { any = true; sum += v; } });
            if (chartState.mode === 'cum') total[i] = sum; else if (any) total[i] = sum;
        }
        return { times: times, arrays: arrays, total: total, visibleIds: eligible, devices: ledger.devices, mode: chartState.mode, startT: startT, endT: endT, maxT: maxT, threshold: chartState.threshold, smooth: chartState.smooth, selection: chartState.selection };
    }

    function renderLegend(ledger) {
        var box = $id('dcs-legend'); box.textContent = '';
        var head = document.createElement('div'); head.className = 'dcs-leg-head';
        var total = document.createElement('span'); total.className = 'dcs-leg dcs-leg-total'; var sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = 'var(--accent,#4a9eff)'; total.appendChild(sw); var tn = document.createElement('span'); tn.className = 'nm'; tn.textContent = '总计'; total.appendChild(tn); head.appendChild(total);
        var removed = ledger.devices.filter(function (d) { return d.removed; }), active = ledger.devices.filter(function (d) { return !d.removed; });
        var collapse = removed.length > 0 && (removed.length >= 4 || ledger.devices.length > 12);
        if (removed.length && collapse) { var fold = document.createElement('button'); fold.type = 'button'; fold.id = 'dcs-removed-toggle'; fold.className = 'dcs-btn dcs-ghost dcs-removed-toggle'; fold.setAttribute('aria-expanded', chartState.removedOpen ? 'true' : 'false'); fold.textContent = (chartState.removedOpen ? '收起' : '展开') + '已移除的设备（' + removed.length + '）'; fold.addEventListener('click', function () { chartState.removedOpen = !chartState.removedOpen; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); }); head.appendChild(fold); }
        box.appendChild(head);
        active.concat(removed).forEach(function (d) {
            if (d.removed && collapse && !chartState.removedOpen) return;
            var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'dcs-leg'; btn.setAttribute('data-dcs-device', d.id);
            var hidden = !!chartState.hidden[d.id], low = d.totalPoints < chartState.threshold, on = !hidden && !low;
            btn.setAttribute('aria-pressed', on ? 'true' : 'false'); if (low) btn.classList.add('dcs-below');
            var s = document.createElement('span'); s.className = 'sw'; s.style.background = d.color; btn.appendChild(s);
            var name = document.createElement('span'); name.className = 'nm'; name.textContent = d.label || ('设备 ' + d.id); btn.appendChild(name);
            if (d.removed) { var rm = document.createElement('small'); rm.textContent = '已移除'; btn.appendChild(rm); }
            if (d.refused) { var rf = document.createElement('small'); rf.textContent = '已拒绝'; btn.appendChild(rf); }
            if (low) { var lowMark = document.createElement('small'); lowMark.textContent = '低于 ' + fmtNum(chartState.threshold) + ' 分'; btn.appendChild(lowMark); }
            if (d.label) { var id = document.createElement('small'); id.style.background = 'transparent'; id.style.color = 'var(--muted,#8b93a3)'; id.textContent = d.id; btn.appendChild(id); }
            btn.title = (d.label || ('设备 ' + d.id)) + ' · 累计 ' + fmtNum(d.totalPoints) + ' 分' + (d.removed ? ' · 已移除（历史仍归你）' : '') + (d.refused ? ' · 已拒绝' : '') + ' · 点击显示或隐藏';
            btn.addEventListener('click', function () { chartState.hidden[d.id] = !chartState.hidden[d.id]; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); }); box.appendChild(btn);
        });
    }

    function renderTable(ledger) {
        var tb = $id('dcs-tablebody'); tb.textContent = '';
        var rows = ledger.records.slice(-120).reverse();
        $id('dcs-tablesummary').textContent = '查看最近记录（' + (ledger.records.length > 120 ? '最近 120 / ' : '') + '共 ' + ledger.records.length + ' 条设备·小时记录）';
        if (!rows.length) { var tr = document.createElement('tr'); var td = document.createElement('td'); td.colSpan = 3; td.className = 'muted'; td.textContent = '这份账本还没有小时积分记录。'; tr.appendChild(td); tb.appendChild(tr); return; }
        rows.forEach(function (r) {
            var dev = ledger.byId[r.id] || { label: '', id: r.id };
            var tr = document.createElement('tr');
            var t1 = document.createElement('td'); t1.textContent = fmtHourUTC(r.t).replace(/ UTC$/, ''); t1.title = 'UTC'; tr.appendChild(t1);
            var t2 = document.createElement('td'); t2.textContent = (dev.label || '设备 ' + r.id) + ' · ' + r.id + (dev.removed ? '（已移除）' : '') + (dev.refused ? '（已拒绝）' : ''); tr.appendChild(t2);
            var t3 = document.createElement('td'); t3.className = 'num points'; t3.textContent = fmtNum(r.points); tr.appendChild(t3);
            tb.appendChild(tr);
        });
    }

    function renderSelf() {
        ensureOwnUi();
        var c = getSelfConn();
        syncOwnBusy();
        var mds = root.querySelectorAll('#dcs-modes button');
        Array.prototype.forEach.call(mds, function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-dcs-mode') === chartState.mode ? 'true' : 'false'); });
        if (!privateData) {
            $id('dcs-title').textContent = '我的小时账本';
            $id('dcs-ident').textContent = c ? ((c.meta && c.meta.label) || '已授权的本人') + ' · 正在读取只读账本…' : '尚未连接授权账本';
            $id('dcs-summary').textContent = '';
            $id('dcs-reconcile').textContent = '正在核对官方账户摘要与逐小时账本的合计口径…';
            $id('dcs-legend').textContent = '';
            $id('dcs-note').textContent = '等待 WFSim 只读接口返回…';
            $id('dcs-tablesummary').textContent = '查看最近记录表';
            $id('dcs-tablebody').textContent = '';
            $id('dcs-footinfo').textContent = c ? ('连接方式：' + (c.meta.method === 'oauth' ? 'WFSim OAuth（PKCE 只读）' : '只读个人访问令牌（PAT）') + ' · ' + (c.meta.remember ? '已选择在本浏览器记住（localStorage）' : '仅当前标签页（sessionStorage）')) : '';
            showChartEmpty('正在读取 WFSim 只读小时账本…');
            renderPublicationState();
            return;
        }
        renderIdentity(); renderSummary();
        var ledger = buildLedgerModel();
        if (!ledger) ledger = { devices: [], byId: Object.create(null), records: [], minT: 0, maxT: 0 };
        renderLegend(ledger); renderTable(ledger);
        var m = c && c.meta || {};
        $id('dcs-footinfo').textContent = '数据来自 wfsim.app 官方只读接口 · 上次读取 ' + localClock(privateData.fetchedAt) + '（本机时间）· 连接方式：' + (m.method === 'oauth' ? 'WFSim OAuth（PKCE 只读）' : '只读 PAT') + ' · ' + (m.remember ? 'Authorization 记在此浏览器 localStorage' : 'Authorization 仅在当前标签页 sessionStorage');
        $id('dcs-threshold').value = String(chartState.threshold);
        $id('dcs-smooth').value = String(chartState.smooth);
        $id('dcs-smoothval').textContent = chartState.smooth ? chartState.smooth + ' 小时' : '关闭';
        var spanLabel = chartState.selection ? '已选择 ' + fmtHourUTC(chartState.selection.start) + ' 至 ' + fmtHourUTC(chartState.selection.end) : '全部可用历史';
        $id('dcs-brushtext').textContent = chartState.selection ? spanLabel + '；拖动图像重新选择，双击恢复全部历史' : '拖动图像选择一段时间；拖动边缘可重新选择';
        var modeLabel = chartState.mode === 'hour' ? '每分钟积分 = 该小时获得的积分 ÷ 60。只画官方返回的小时，没有记录的小时不补 0；平滑仅影响显示。' : '累计积分只累加官方返回的小时行；未返回的小时不加点数，切换范围不重置累计。';
        $id('dcs-note').textContent = modeLabel + ' 按 UTC；鼠标悬停查看各设备当前值。';
        var ledgerSum = 0, ledRows = privateData.ledger.hours || []; for (var li = 0; li < ledRows.length; li++) ledgerSum += Number(ledRows[li].points) || 0;
        var officialSum = Number(privateData.contribution && privateData.contribution.points) || 0;
        var gap = officialSum - ledgerSum;
        $id('dcs-reconcile').textContent = gap === 0
            ? '官方总积分与逐小时合计相同：' + fmtNum(officialSum) + ' 分。'
            : '官方总积分为 ' + fmtNum(officialSum) + ' 分，逐小时行合计为 ' + fmtNum(ledgerSum) + ' 分，相差 ' + fmtNum(Math.abs(gap)) + ' 分。差额来自官方汇总的取整或范围差异，图像不补差额，也不把它摊进某一小时。';
        drawSelfChart();
        renderPublicationState();
    }
    function showChartEmpty(text) {
        var canvas = $id('dcs-canvas'), empty = $id('dcs-empty');
        if (!canvas || !empty) return;
        try { var ctx = canvas.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); } catch (e) {}
        empty.textContent = text || ''; empty.hidden = !text;
        chartState.geom = null; chartState.modelInfo = null;
        $id('dcs-tip').hidden = true;
    }
    function niceStep(raw) { if (!(raw > 0)) return 1; var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)); var n = raw / p; var m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10; return m * p; }
    function cssColor(name, fallback) { try { var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return v || fallback; } catch (e) { return fallback; } }
    function fmtAxis(v) { var a = Math.abs(v); if (a >= 100000000) return (v / 100000000).toFixed(1).replace(/\.0$/, '') + '亿'; if (a >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + '万'; if (a >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k'; return String(Math.round(v * 100) / 100); }
    function fmtTickTime(t, span) {
        var d = new Date(t);
        if (span <= 2 * 86400000) return two(d.getUTCHours()) + ':00';
        if (span <= 370 * 86400000) return two(d.getUTCMonth() + 1) + '-' + two(d.getUTCDate());
        return d.getUTCFullYear() + '-' + two(d.getUTCMonth() + 1);
    }

    function drawSelfChart() {
        if (!root || root.hidden) return;
        var canvas = $id('dcs-canvas'); if (!canvas) return;
        var box = canvas.getBoundingClientRect();
        var w = Math.floor(box.width), h = Math.floor(box.height);
        if (w < 30 || h < 30) return;
        var dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
        var ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
        if (!privateData) { showChartEmpty('正在读取 WFSim 只读小时账本…'); return; }
        var ledger = buildLedgerModel();
        if (!ledger || !ledger.records.length) { showChartEmpty('这份授权账本还没有小时积分记录。'); return; }
        var model = buildChartModel(ledger);
        if (!model || !model.times.length) { showChartEmpty('这一时间范围内没有记录。'); return; }
        if (!model.visibleIds.length) { showChartEmpty('所有设备曲线都被隐藏了。点击下方图例里的设备即可重新显示。'); return; }
        var anyObserved = false; for (var ai = 0; ai < model.total.length; ai++) if (!Number.isNaN(model.total[ai])) { anyObserved = true; break; }
        if (!anyObserved) { showChartEmpty('这一时间范围内没有官方账本返回的记录。没有记录的小时不按 0 补画。'); return; }
        var empty = $id('dcs-empty'); empty.hidden = true; empty.textContent = '';
        var accent = cssColor('--accent', '#4a9eff'), text = cssColor('--text-2', '#a6adbb'), muted = cssColor('--muted', '#8b93a3'), line = cssColor('--line', '#262c36');
        var padL = w < 430 ? 48 : 62, padR = w < 430 ? 12 : 20, padT = 16, padB = 32;
        var left = padL, right = w - padR, top = padT, bottom = h - padB, plotW = Math.max(20, right - left), plotH = Math.max(20, bottom - top);
        var n = model.times.length, i, j;
        var yMaxData = 0;
        for (i = 0; i < n; i++) if (model.total[i] > yMaxData) yMaxData = model.total[i];
        var step = niceStep(yMaxData > 0 ? yMaxData / 4 : 1), topY = step * Math.max(1, Math.ceil(yMaxData / step));
        if (!(topY > 0)) topY = 1;
        function xAt(k) { return n === 1 ? left + plotW / 2 : left + (k / (n - 1)) * plotW; }
        function yAt(v) { return bottom - Math.max(0, Math.min(topY, v)) / topY * plotH; }
        function gCoord(px) { return Math.max(left, Math.min(right, px)); }
        ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.font = '10.5px system-ui, "Segoe UI", sans-serif';
        // 水平网格和纵轴
        for (var tv = 0; tv <= topY + step * 1e-6; tv += step) {
            var y = yAt(tv);
            ctx.strokeStyle = line; ctx.globalAlpha = tv === 0 ? 0.95 : 0.58; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(left, y + 0.5); ctx.lineTo(right, y + 0.5); ctx.stroke();
            ctx.globalAlpha = 1; ctx.fillStyle = muted; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(fmtAxis(tv), left - 8, y);
        }
        // 时间刻度（UTC）
        var span = model.maxT - model.startT;
        var ticks = n === 1 ? [0] : [0, Math.round((n - 1) * 0.25), Math.round((n - 1) * 0.5), Math.round((n - 1) * 0.75), n - 1];
        var seen = {};
        ticks.forEach(function (k, ix) {
            if (seen[k]) return; seen[k] = 1;
            var x = xAt(k);
            ctx.globalAlpha = 0.4; ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(x + 0.5, top); ctx.lineTo(x + 0.5, bottom); ctx.stroke(); ctx.globalAlpha = 1;
            ctx.fillStyle = muted; ctx.textBaseline = 'top'; ctx.textAlign = ix === 0 && n > 1 ? 'left' : (ix === ticks.length - 1 && n > 1 ? 'right' : 'center');
            ctx.fillText(fmtTickTime(model.times[k], span), x, bottom + 9);
        });
        // 每台可见设备一条曲线，最后用强调色画合计。小时模式的 NaN 断开线段，
        // 只有官方实际返回的小时才有圆点；累计模式只有实际返回的行会加点数。
        var multi = model.visibleIds.length > 1;
        function drawSeries(arr, color, alpha, width, dots) {
            ctx.strokeStyle = color; ctx.globalAlpha = alpha; ctx.lineWidth = width; ctx.beginPath();
            var prev = -2;
            for (var k = 0; k < n; k++) {
                var v = arr[k]; if (Number.isNaN(v)) { prev = -2; continue; }
                var px = xAt(k), py = yAt(v); if (prev === k - 1) ctx.lineTo(px, py); else ctx.moveTo(px, py); prev = k;
            }
            ctx.stroke();
            if (dots && n <= 400) { ctx.fillStyle = color; for (var q = 0; q < n; q++) { var dv = arr[q]; if (Number.isNaN(dv)) continue; ctx.beginPath(); ctx.arc(xAt(q), yAt(dv), 1.45, 0, Math.PI * 2); ctx.fill(); } }
            ctx.globalAlpha = 1;
        }
        model.visibleIds.forEach(function (id) {
            var dev = ledger.byId[id], arr = model.arrays[id]; if (!arr) return;
            drawSeries(arr, dev ? dev.color : accent, multi ? 0.72 : 0.95, multi ? 1.3 : 2, model.mode === 'hour' && !chartState.smooth);
        });
        drawSeries(model.total, accent, 1, 2.4, model.mode === 'hour');
        if (chartState.drag) { var da = gCoord(chartState.drag.x0), db = gCoord(chartState.drag.x1); ctx.save(); ctx.fillStyle = accent; ctx.globalAlpha = 0.14; ctx.fillRect(Math.min(da, db), top, Math.abs(db - da), plotH); ctx.globalAlpha = 0.9; ctx.strokeStyle = accent; ctx.strokeRect(Math.min(da, db) + 0.5, top + 0.5, Math.abs(db - da), plotH - 1); ctx.restore(); }
        chartState.geom = { left: left, right: right, top: top, bottom: bottom, plotW: plotW, plotH: plotH, xAt: xAt, yAt: yAt, model: model, topY: topY };
        // 当前悬停列：竖线 + 总点圈
        var hi = chartState.hover;
        if (hi != null && hi >= 0 && hi < n) {
            ctx.save(); ctx.globalAlpha = 0.55; ctx.strokeStyle = accent; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(xAt(hi) + 0.5, top); ctx.lineTo(xAt(hi) + 0.5, bottom); ctx.stroke(); ctx.restore();
            if (!Number.isNaN(model.total[hi])) { ctx.fillStyle = accent; ctx.strokeStyle = cssColor('--panel3', '#12151b'); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(xAt(hi), yAt(model.total[hi]), 4.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
        }
        chartState.modelInfo = { points: n, visibleDevices: model.visibleIds.length, start: model.times[0], end: model.times[n - 1], max: yMaxData };
        if (hi != null) showChartTip(hi);
    }

    function onChartPointer(ev) {
        var g = chartState.geom; if (!g) return;
        var canvas = $id('dcs-canvas'), r = canvas.getBoundingClientRect();
        var x = ev.clientX - r.left, y = ev.clientY - r.top;
        chartState.pointer = { x: x, y: y };
        if (x < g.left - 6 || x > g.right + 6) { if (chartState.hover != null) { chartState.hover = null; $id('dcs-tip').hidden = true; drawSelfChart(); } return; }
        var n = g.model.times.length;
        var idx = n === 1 ? 0 : Math.round((Math.max(g.left, Math.min(g.right, x)) - g.left) / g.plotW * (n - 1));
        if (chartState.hover !== idx) { chartState.hover = idx; drawSelfChart(); }
        if (chartState.geom) showChartTip(idx); else { chartState.hover = null; $id('dcs-tip').hidden = true; }
    }
    function chartDragIndex(px) {
        var g = chartState.geom; if (!g) return 0; var n = g.model.times.length;
        return n === 1 ? 0 : Math.round((Math.max(g.left, Math.min(g.right, px)) - g.left) / g.plotW * (n - 1));
    }
    function updateChartDrag(ev) {
        var d = chartState.drag, g = chartState.geom; if (!d || !g) return; var r = $id('dcs-canvas').getBoundingClientRect(); d.x1 = ev.clientX - r.left; drawSelfChart();
        var a = g.model.times[chartDragIndex(Math.min(d.x0, d.x1))], b = g.model.times[chartDragIndex(Math.max(d.x0, d.x1))];
        $id('dcs-brushtext').textContent = '选择 ' + fmtHourUTC(a) + ' 至 ' + fmtHourUTC(b);
    }
    function finishChartDrag(ev) {
        var d = chartState.drag, g = chartState.geom; if (!d || !g) return; var r = $id('dcs-canvas').getBoundingClientRect(); d.x1 = ev.clientX - r.left; chartState.drag = null;
        if (Math.abs(d.x1 - d.x0) < 4) { drawSelfChart(); return; }
        var a = chartDragIndex(Math.min(d.x0, d.x1)), b = chartDragIndex(Math.max(d.x0, d.x1)); var m = g.model;
        chartState.selection = { start: Math.min(m.times[a], m.times[b]), end: Math.max(m.times[a], m.times[b]) }; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf();
    }
    function showChartTip(idx) {
        var g = chartState.geom; if (!g) return;
        var m = g.model, i = Math.max(0, Math.min(m.times.length - 1, idx));
        var tip = $id('dcs-tip'); var ledger = buildLedgerModel();
        var html = '<div class="dcs-tip-head">' + fmtHourUTC(m.times[i]) + ' · ' + (m.mode === 'cum' ? '累计积分' : '每分钟积分') + '</div>';
        function row(color, nm, val) { return '<div class="dcs-tip-row"><span class="sw" style="background:' + color + '"></span><span class="nm">' + escHtml(nm) + '</span><b>' + escHtml(fmtNum(val)) + '</b></div>'; }
        if (m.mode === 'hour' && Number.isNaN(m.total[i])) {
            html += '<div class="dcs-tip-row" style="color:var(--muted,#8b93a3)">这一小时官方账本没有返回记录；不按 0 推算，也不补点。</div>';
        } else {
            html += row(cssColor('--accent', '#4a9eff'), m.mode === 'cum' ? '累计（可见设备）' : '合计（可见设备）', m.total[i]);
            var items = []; m.visibleIds.forEach(function (id) { var dev = ledger.byId[id]; var v = m.arrays[id] ? m.arrays[id][i] : NaN; if (!Number.isNaN(v)) items.push({ dev: dev, id: id, v: v }); });
            items.sort(function (a, b) { return b.v - a.v; });
            items.forEach(function (it) { html += row(it.dev ? it.dev.color : '#888', it.dev ? (it.dev.label || '设备 ' + it.id) : it.id, it.v); });
            if (m.mode === 'hour' && m.total[i] === 0) html += '<div class="dcs-tip-row" style="color:var(--muted,#8b93a3)">官方返回了这一小时的 0 分记录（与没有记录不同）</div>';
        }
        tip.innerHTML = html; tip.hidden = false;
        var pt = chartState.pointer || { x: g.xAt(i), y: g.top + g.plotH / 2 };
        var tw = tip.offsetWidth || 190, th = tip.offsetHeight || 80, canvas = $id('dcs-canvas'), r = canvas.getBoundingClientRect();
        var left = pt.x + 14; if (left + tw > r.width - 4) left = pt.x - tw - 14; if (left < 4) left = 4;
        var topY = Math.max(4, Math.min(r.height - th - 4, pt.y - 18));
        tip.style.left = left + 'px'; tip.style.top = topY + 'px';
    }

    function info() {
        var c = getSelfConn();
        var model = null;
        try { model = privateData ? buildLedgerModel() : null; } catch (e) {}
        var cm = buildChartModel(model);
        var hours = privateData && privateData.ledger ? privateData.ledger.hours : [];
        var sum = 0; for (var i = 0; i < hours.length; i++) sum += Number(hours[i].points) || 0;
        var items = privateData ? summaryItems() : [];
        return {
            connected: !!c, viewing: isViewing(),
            label: c ? String(c.meta.label || '') : '',
            username: c ? String(c.meta.username || '') : '',
            method: c ? String(c.meta.method || '') : '',
            remember: c ? !!c.meta.remember : false,
            storage: c ? c.storage : null,
            hasData: !!privateData, fetchedAt: privateData ? privateData.fetchedAt : null,
            identityRestricted: privateData ? !!privateData.identityRestricted : false,
            named: privateData && privateData.me ? !!privateData.me.named : null,
            summary: items.reduce(function (o, it) { o[it.label] = { value: it.value, sub: it.sub }; return o; }, {}),
            contributorRank: privateData ? contributorRankNumber(privateData.contribution, privateData.me) : null,
            hoursRows: hours.length, pointsSum: sum,
            officialPoints: privateData && privateData.contribution ? Number(privateData.contribution.points) || 0 : null,
            ledgerPointsSum: sum,
            rangeObservedCount: cm ? Array.prototype.reduce.call(cm.total, function (n, v) { return n + (Number.isNaN(v) ? 0 : 1); }, 0) : 0,
            publication: (function () { var p = readPublication(); return p ? { published: true, belongsToCurrent: publicationMatchesOwner(p), id: p.id, startHour: p.startHour, updatedAt: p.updatedAt, expiresAt: p.expiresAt, hoursCount: p.hoursCount, points: p.points, label: p.label, manageStored: true } : { published: false }; })(),
            deviceCount: model ? model.devices.length : 0,
            devices: model ? model.devices.map(function (d) { return { id: d.id, label: d.label, removed: d.removed, refused: d.refused, visible: !chartState.hidden[d.id] }; }) : [],
            mode: chartState.mode, threshold: chartState.threshold, smoothing: chartState.smooth, selector: chartState.selection ? { start: chartState.selection.start, end: chartState.selection.end } : null, selection: chartState.selection, removedCount: model ? model.devices.filter(function (d) { return d.removed; }).length : 0, removedOpen: chartState.removedOpen,
            renderedIds: cm ? cm.visibleIds.slice() : [],
            rangePoints: cm ? Array.prototype.map.call(cm.total, function (v) { return Number.isNaN(v) ? null : v; }) : [],
            rangeTimes: cm ? cm.times.map(function (t) { return new Date(t).toISOString().slice(0, 13); }) : [],
            toasts: document.getElementById('toast') ? document.getElementById('toast').textContent : ''
        };
    }

    function init(hooksArg) {
        hooks = hooksArg || {};
        selfConn = getSelfConn();
        if (window.MutationObserver && !themeObserver) {
            try { themeObserver = new MutationObserver(function () { if (isViewing()) drawSelfChart(); }); themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-dc-theme'] }); } catch (e) {}
        }
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible' && isViewing()) refresh({ quiet: true });
        });
        return Promise.resolve();
    }

    window.DCSelfLedger = {
        init: init,
        resumeOAuthReturn: resumeOAuthReturn,
        isConnected: isConnected, isViewing: isViewing,
        getLabel: function () { var c = getSelfConn(); return c ? String(c.meta.label || '已授权的本人') : ''; },
        activateView: activateView, deactivateView: deactivateView,
        openDialog: openSelfDialog, closeDialog: closeSelfDialog,
        connectToken: function (token, remember) { return connectToken(token, 'pat', !!remember); },
        startOAuth: startOAuth,
        refresh: refresh, revokeCurrent: revokeCurrent,
        disconnectLocal: function () { return disconnectSelfLocal(); },
        info: info, chartState: chartState, model: function () { return buildChartModel(privateData ? buildLedgerModel() : null); }, tip: showChartTip
    };
})();
