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
    var chartState = { mode: 'hour', hidden: Object.create(null), smooth: 6, selection: null, removedOpen: false, geom: null, hover: null, pointer: null, modelInfo: null, ledgerRange: null };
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
    // 个人页是独立的历史记录：进入时 pushState，浏览器返回 / 前进都能在公开图像与个人页之间切换。
    var SELF_HASH = '#self';
    function pushSelfHistory() {
        if (location.hash === SELF_HASH) return;
        try { history.pushState({ dcSelf: true }, '', location.pathname + location.search + SELF_HASH); }
        catch (e) { try { location.hash = 'self'; } catch (e2) {} }
    }
    function clearSelfHistory() {
        if (location.hash !== SELF_HASH) return;
        try { history.replaceState(history.state, '', location.pathname + location.search); }
        catch (e) { try { location.hash = ''; } catch (e2) {} }
    }
    function onSelfHistoryChange() {
        if (location.hash === SELF_HASH) {
            if (!isViewing() && getSelfConn()) activateView(true);
        } else if (isViewing()) {
            deactivateView(true);
        }
    }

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
        syncOwnerAfterLoad();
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
            syncOwnerAfterLoad();
            return { ok: true };
        }).catch(function (e) {
            var msg = userMessage(e);
            if (e && e.userKind === 'invalid') {
                var hadManage = !!readManage();
                dropSelfConnection();
                authNotice = msg;
                openSelfDialog({ notice: msg });
                if (hadManage) {
                    return retireManagedData().then(function (gone) {
                        if (gone) notify(msg + ' 本站按授权保存的数据也已清除。', 5600);
                        else notify('WFSim 授权已失效，已断开本机连接；但本站保存的数据暂未能清除。恢复网络后重新连接可清除，或等 30 天自动过期。', 6800);
                        return { ok: false, invalid: true, error: msg, dataRetired: !!gone };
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
            var hadManage = !!readManage();
            dropSelfConnection();
            if (hadManage) {
                var gone = await retireManagedData();
                if (!gone) { notify('已在 WFSim 撤回当前令牌并清除了本机连接；但本站保存的数据暂未能清除。恢复网络后重新连接可清除，或等 30 天自动过期。', 6800); return { ok: true, cleanupFailed: true }; }
                notify('已在 WFSim 撤回当前令牌，并清除了本机连接；本站按授权保存的数据也已清除。', 5400);
                return { ok: true, removedData: true };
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
        clearSelfHistory();
        if (root) root.hidden = true;
        try { document.documentElement.classList.remove('dc-self-viewing'); } catch (e) {}
        changeViewHook();
        try { window.dispatchEvent(new Event('resize')); } catch (e) {}
    }
    async function disconnectSelfLocal() {
        if (!getSelfConn()) return { ok: false };
        dropSelfConnection();
        notify('已断开本机连接并清除浏览器保存的令牌，页面已回到公开图像。WFSim 账户授权与本站留档未改动，重新连接后仍可管理。', 4600);
        return { ok: true };
    }
    function activateView(fromHistory) {
        var c = getSelfConn();
        if (!c || !c.token) return false;
        if (c.meta.viewing !== true) updateSelfMeta({ viewing: true });
        if (!fromHistory) pushSelfHistory();
        ensureOwnUi(); root.hidden = false;
        document.documentElement.classList.add('dc-self-viewing');
        renderSelf(); changeViewHook();
        refresh({ quiet: true });
        requestAnimationFrame(function () { drawSelfChart(); });
        return true;
    }
    function deactivateView(fromHistory) {
        var c = getSelfConn();
        if (c && c.meta.viewing === true) updateSelfMeta({ viewing: false });
        if (root) { root.hidden = true; }
        try { document.documentElement.classList.remove('dc-self-viewing'); } catch (e) {}
        if (!fromHistory) clearSelfHistory();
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
            '<div class="dcs-modal-head"><div><h2 id="dc-self-dialog-title">个人数据与授权</h2>',
            '<p class="dcs-modal-sub" id="dc-self-dialog-sub">只读授权 · 仅本人可见 · 点「公开数据」才会上传</p></div>',
            '<button type="button" class="dcs-modal-x" id="dc-self-dialog-x" aria-label="关闭授权窗口">×</button></div>',
            '<div class="dcs-modal-scroll">',
            '<div id="dc-self-authmsg" class="dcs-authmsg" role="status" aria-live="polite"></div>',
            '<div class="dcs-privnote"><b>这是只读的本人视图。</b> 用 WFSim 只读授权查看自己的小时账本。即使你在 WFSim 榜单上未具名，只要授权含 identity:read，本站也会知道 WFSim 提供的显示名和用户名；默认仍只有你自己看得到。<b>不公开时</b>，账本只在此浏览器内存中绘图，不发送给本站，不进公共历史、榜单或排名。授权只允许读取，不等于同意公开；授权后的账本先在浏览器本地解析，点「公开数据」才会把逐小时合计传到这里并公开。</div>',
            '<div id="dc-self-connected" hidden><div class="dcs-connected"><b id="dc-self-who"></b><small id="dc-self-how"></small>',
            '<button type="button" class="dcs-btn primary" id="dc-self-open">打开个人数据与授权</button>',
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
            '<p class="dcs-help">仅连接和私有查看时，令牌只会放在 Authorization 请求头里发给 <code>https://wfsim.app</code>，不会进入网址、本站日志或公共历史。只读作用域：<code>identity:read</code> 与 <code>contribution:read</code>。点「公开数据」时，令牌才会再发给本站一次用于核对官方账本。</p></div>',
            '<div class="dcs-tabpanel" id="dc-self-panel-oauth" role="tabpanel" aria-labelledby="dc-self-tab-oauth" hidden>',
            '<div class="dcs-oauthbox"><p>用你在 wfsim.app 的已登录会话完成只读同意。Sim.DCStat 已预注册本机回调，不会接触主站 Cookie 或登录密码；授权码只在本机换取令牌。</p>',
            '<ul><li>请求作用域只有 <b>identity:read</b> 与 <b>contribution:read</b></li><li>授权码有效期很短且只能使用一次；PKCE S256 防止被截获后冒用</li><li>返回本机页面后，凭据默认只保存在此标签页；不公开时账本仅在内存中绘图；勾选记住才把凭据写入本机</li></ul>',
            '<button type="button" class="dcs-btn primary" id="dc-self-oauth-start">前往 WFSim 授权</button>',
            '<div class="dcs-oauthoff" id="dc-self-oauth-off" hidden>当前网址不是本机 HTTP loopback（127.0.0.1 / localhost 且带端口）。线上回调域名尚未注册，请在这个页面上使用只读 PAT；在本机预览地址打开时可用一键授权。</div></div>',
            '<p class="dcs-help">回调地址：<code id="dc-self-redirect"></code>（仅本机回环，不经过第三方中转）。</p></div>',
            '<label class="dcs-check"><input type="checkbox" id="dc-self-remember"><span>在本浏览器记住这次授权（默认不勾：只放本标签页的 sessionStorage，关闭标签即清除；勾选后写本机 localStorage。共享电脑请勿勾选。）</span></label>',
            '<p class="dcs-help">连上后不会自动上传：账本先在浏览器本地解析并绘图；只有你点「公开数据」才会把逐小时合计保存到本站。管理入口在个人页底部。</p>',
            '<p class="dcs-help">还没有令牌？到 <a href="' + ACCOUNT_URL + '" target="_blank" rel="noopener noreferrer">WFSim 账户 → OAuth 与个人访问令牌</a> 创建只读 PAT：名称自取，最少权限只选 <code>identity:read</code> 与 <code>contribution:read</code>，按需设有效期。完整协议见 <a href="' + DOC_URL + '" target="_blank" rel="noopener noreferrer">OAuth 文档</a>。</p>',
            '</div></div>',
            '<div class="dcs-modal-foot"><button type="button" class="dcs-btn dcs-ghost" id="dc-self-dialog-later">稍后再说</button></div>',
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

    // ---------------------------------------------------------------- 授权与数据管理（本站）
    var MANAGE_KEY = 'wfsim-dc-owner-manage-v1';   // 本站签发的能力凭据，不是 WFSim 令牌
    var manageBusy = '';
    var manageNotice = '', manageError = '';
    var ownerStatus = null;
    var manageRefreshPromise = null;

    function readManage() {
        var m = readJson(ls(), MANAGE_KEY);
        return m && m.v === 1 && typeof m.manageToken === 'string' && m.manageToken.indexOf('wfsim_dc_owner_') === 0 ? m : null;
    }
    function storeManage(token, info) {
        if (typeof token !== 'string' || !token) return;
        var m = { v: 1, manageToken: token, pid: info && info.id || '', label: info && info.label || '', at: Date.now() };
        try { var st = ls(); if (st) st.setItem(MANAGE_KEY, JSON.stringify(m)); } catch (e) {}
    }
    function clearManage() { try { var st = ls(); if (st) st.removeItem(MANAGE_KEY); } catch (e) {} }
    function authHeader() { var c = getSelfConn(); return c && c.token ? { Authorization: 'Bearer ' + c.token } : {}; }
    function localPost(path, payload, headers) {
        return fetch(path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', 'Accept': 'application/json' }, headers || {}), body: JSON.stringify(payload || {}), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' }).then(function (res) {
            return res.text().then(function (text) { var body = null; try { body = JSON.parse(text); } catch (e) {} return { ok: res.ok && body && body.ok === true, status: res.status, body: body }; });
        }).catch(function () { return { ok: false, status: 0, body: null, network: true }; });
    }
    function ownerError(r) {
        if (!r || r.network) return '连接本站失败，数据没有改动。请检查网络后再试。';
        var code = r.body && r.body.error;
        if (code === 'identity_required') return '这一步需要 identity:read：本站要确认你是在 WFSim 官网上具名的本人。匿名用户本来就不会被本站记录，不需要这一步。';
        if (code === 'contribution_required') return '还需要 contribution:read 才能读取官方小时账本。请到 WFSim 账户重新创建包含该只读作用域的授权。';
        if (code === 'invalid_token' || r.status === 401) return 'WFSim 授权无效或已过期，请重新连接后再试。';
        if (code === 'upstream_busy' || r.status === 429) return 'WFSim 现在限制了请求频率，请稍后再试。';
        if (code === 'upstream_unavailable' || r.status === 503) return 'WFSim 的账本服务暂时不可用，请稍后再试。';
        if (code === 'upstream_unreachable') return '本站连不上 WFSim，请检查网络后再试。';
        if (code === 'https_required') return '这些操作只能通过 HTTPS 或本机预览提交；当前地址不安全，没有发出授权。';
        if (code === 'tracking_refused') return '你已经拒绝追踪自己的数据，这个账号不会再被本站记录。';
        if (code === 'not_tracked') return '本站没有保存这个账号的公开数据或历史快照。';
        if (code === 'invalid_rows') return '提交的小时行格式不对，没有改动。';
        return '操作没有完成（HTTP ' + (r.status || '未知') + '），请稍后再试。';
    }
    async function refreshOwnerStatus() {
        if (manageRefreshPromise) return manageRefreshPromise;
        var c = getSelfConn(); if (!c || !c.token) { renderManage(); return { ok: false }; }
        manageRefreshPromise = localPost('/api/owner/status', {}, authHeader()).then(function (r) {
            if (r.ok && r.body && r.body.ok) { ownerStatus = r.body; manageError = ''; }
            else if (r.status === 401) ownerStatus = null;
            renderManage();
            return r;
        }).then(function (r) { manageRefreshPromise = null; return r; });
        return manageRefreshPromise;
    }
    async function syncOwnerAfterLoad() {
        if (!getSelfConn() || !privateData) return;
        // 没有本站签发的管理凭据 = 还没有授权上传过的留档；此时不把令牌发给本站，
        // 只在浏览器内存里解析官方账本。点「公开数据」才会第一次上传。
        if (!readManage()) {
            if (!ownerStatus) ownerStatus = { owner: null, named: false, blocked: false, auto: null };
            renderManage();
            return;
        }
        await refreshOwnerStatus();
        if (ownerStatus && ownerStatus.owner && ownerStatus.owner.visible && !ownerStatus.blocked) {
            // 已明确公开过：读取本人账本时用同一个公开日循环刷新增量合并。
            var r = await localPost('/api/owner/publish', {}, authHeader());
            if (r.ok && r.body && r.body.info) { ownerStatus.owner = r.body.info; storeManage(r.body.manageToken, r.body.info); manageError = ''; renderManage(); }
            else if (r.status === 410) { ownerStatus.owner = null; clearManage(); renderManage(); }
        }
    }
    function setManageBusy(v) { manageBusy = v || ''; renderManage(); }
    function manageApply(res, okText) {
        if (res && res.ok && res.body) {
            if (res.body.manageToken && res.body.info) storeManage(res.body.manageToken, res.body.info);
            if (res.body.info) { if (!ownerStatus) ownerStatus = {}; ownerStatus.owner = res.body.info; manageError = ''; manageNotice = okText || ''; }
            renderManage(); return true;
        }
        manageNotice = ''; manageError = ownerError(res); renderManage(); notify(manageError, 4200); return false;
    }
    async function doPublish() { if (manageBusy) return; setManageBusy('publish'); var r = await localPost('/api/owner/publish', {}, authHeader()); setManageBusy(''); if (manageApply(r)) { var i = r.body.info; notify('已公开 ' + fmtNum(i.hours) + ' 个小时的合计，并增量合并进公开图像。', 4200); } }
    async function doUnpublish() { if (manageBusy) return; setManageBusy('unpublish'); var r = await localPost('/api/owner/unpublish', {}, authHeader()); setManageBusy(''); if (manageApply(r, '已取消公开：公开图像、公开列表与数据文件里不再有这条记录；本站留档仍在。')) notify('已取消公开，公开图像不再显示这些小时。', 3600); }
    async function retireManagedData() {
        var m = readManage(); if (!m) return true;
        var r = await localPost('/api/owner/withdraw', { manageToken: m.manageToken });
        if (r.ok || r.status === 410) { clearManage(); if (ownerStatus) ownerStatus.owner = null; manageNotice = ''; renderManage(); return true; }
        return false;
    }
    async function doWithdraw() {
        if (manageBusy) return; setManageBusy('withdraw');
        var m = readManage(); var payload = m ? { manageToken: m.manageToken } : {};
        var r = await localPost('/api/owner/withdraw', payload, authHeader());
        setManageBusy('');
        if (!r.ok) { manageNotice = ''; manageError = ownerError(r); renderManage(); notify(manageError, 4200); return; }
        clearManage(); ownerStatus = null; manageNotice = ''; manageError = '';
        dropSelfConnection();
        notify('已在本站撤回授权并清除本站保存的你的数据，本机连接也已断开；WFSim 令牌本身未撤销。若你仍在 WFSim 官网具名，之后的公开榜单采样仍会继续记录你。', 6200);
    }
    async function doOptOut() {
        if (manageBusy) return;
        if (!privateData || privateData.identityRestricted || !privateData.me || !privateData.me.username) { manageNotice = ''; manageError = '拒绝追踪需要 identity:read，且 WFSim 能返回 username 来验证身份。未具名或未给 identity:read 的用户本来就不会被本站自动记录，不需要这一步。'; renderManage(); return; }
        setManageBusy('optout');
        var r = await localPost('/api/owner/opt-out', {}, authHeader());
        setManageBusy('');
        if (!r.ok) { manageNotice = ''; manageError = ownerError(r); renderManage(); notify(manageError, 4200); return; }
        clearManage(); ownerStatus = null; manageNotice = ''; manageError = '';
        dropSelfConnection();
        notify('已拒绝追踪：你在本站的留档、公开曲线和公开榜单历史快照都已清除；以后按用户名与数据源 profile 都不再记录你。', 6200);
    }
    function renderManage() {
        if (!root) return;
        var c = getSelfConn();
        var info = ownerStatus && ownerStatus.owner || null;
        var blocked = !!(ownerStatus && ownerStatus.blocked);
        var hasIdentity = !!(privateData && privateData.me && privateData.me.username && !privateData.identityRestricted);
        var auto = ownerStatus && ownerStatus.auto || null;
        var st = $id('dcs-manage-status');
        if (st) {
            var parts = [];
            if (!c) parts.push('尚未连接 WFSim 授权。');
            else if (!readManage() && !info) parts.push('尚未公开到本站：小时合计目前只在浏览器内存里解析（点「公开数据」才上传）。');
            else if (!ownerStatus) parts.push('正在读取本站保存的授权状态…');
            else {
                if (auto) parts.push(auto.tracked ? '公开榜单自动记录：本站存有你的 ' + fmtNum(auto.snapshots) + ' 个历史快照采样点' : '公开榜单自动记录：本站目前没有你的历史快照');
                if (info) {
                    parts.push('本站留档：' + fmtNum(info.hours) + ' 个小时 · ' + fmtNum(info.points) + ' 分' + (info.firstHour && info.lastHour ? '（' + fmtHourUTC(parseHourMs(info.firstHour)) + ' 至 ' + fmtHourUTC(parseHourMs(info.lastHour)) + '）' : ''));
                    parts.push(info.visible ? '已公开 · 增量合并进公开图像' : '未公开');
                } else parts.push('本站留档：没有你授权上传的小时合计');
                if (blocked) parts.push('已拒绝追踪：本站不会再记录你');
            }
            st.textContent = parts.join(' · ');
        }
        var note = $id('dcs-manage-msg');
        var msg = manageError || manageNotice || ''; note.textContent = msg; note.className = 'dcs-authmsg' + (msg ? ' show' : '') + (manageError ? ' err' : (manageNotice ? ' ok' : ''));
        function btn(id, text, disabled) { var b = $id(id); if (b) { b.disabled = !!disabled || !!manageBusy; b.textContent = text; } }
        btn('dcs-publish', manageBusy === 'publish' ? '公开中…' : (info && info.visible ? '重新公开并更新' : '公开数据'), !c || !privateData || blocked);
        var pubBtn = $id('dcs-publish'); if (pubBtn) pubBtn.title = blocked ? '已拒绝追踪，不能公开' : (!privateData ? '还没读到官方账本；需要 contribution:read' : (info && info.visible ? '重新读取官方账本并增量更新已公开的逐小时合计' : '把浏览器里解析的逐小时合计上传本站并公开；不含设备明细'));
        btn('dcs-unpublish', manageBusy === 'unpublish' ? '取消中…' : '取消公开', !info || !info.visible);
        btn('dcs-withdraw', manageBusy === 'withdraw' ? '清除中…' : '在本站撤回授权', !c && !readManage());
        btn('dcs-optout', blocked ? '已拒绝追踪' : (manageBusy === 'optout' ? '处理中…' : '拒绝追踪我的数据'), blocked || !c || !hasIdentity);
        var optBtn = $id('dcs-optout'); if (optBtn) optBtn.title = blocked ? '这个身份已经被拒绝追踪' : (!hasIdentity ? '需要 identity:read 且 WFSim 返回 username 才能验证身份' : '清除本站数据，并按用户名/profile 永不再自动记录');
        var wdBtn = $id('dcs-withdraw'); if (wdBtn) wdBtn.title = '清除本站保存的你的留档、公开曲线与公开榜单历史快照并断开本机；不撤销 WFSim 令牌';
        var hint = $id('dcs-optout-hint'); if (hint) hint.hidden = hasIdentity || blocked;
    }

    // ---------------------------------------------------------------- 私有账本面板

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
    // 个人页顶栏直接复用公开图像的菜单功能；主题与关于只影响界面偏好。
    function topAction(name) {
        if (typeof hooks.onTopAction === 'function') { try { hooks.onTopAction(name); return; } catch (e) {} }
        if (name === 'theme') { if (window.__dcTheme && window.__dcTheme.toggle) window.__dcTheme.toggle(); }
        else if (name === 'about') { var h = document.getElementById('hint'); if (h) h.classList.toggle('show'); }
        else if (name === 'resetpanel') { try { localStorage.removeItem('wfsim-hist-ui-v2'); } catch (e) {} location.reload(); }
    }
    function returnFromSelf() {
        notify('已返回公开图像。授权仍只保存在本机；浏览器返回 / 前进也能在个人页与公开图像之间切换。', 3000);
        if (history.state && history.state.dcSelf) history.back(); else deactivateView();
    }

    function sig3(v) {
        var n = Number(v);
        if (!isFinite(n) || n === 0) return '0';
        return String(Number(n.toPrecision(3)));
    }
    function fmtPointsShort(v) {
        var n = Number(v) || 0, a = Math.abs(n);
        if (a >= 100000000) return sig3(n / 100000000) + '亿';
        if (a >= 10000) return sig3(n / 10000) + '万';
        return fmtNum(n);
    }
    function simfleetBaseName(label) {
        var s = String(label || '').trim();
        if (!/^simfleet\b/i.test(s)) return '';
        var m = /^(.*?)\s*#\d+$/.exec(s);
        return (m ? m[1] : s).trim();
    }

    function ensureOwnUi() {
        if (root) return root;
        var el = document.createElement('section');
        el.id = 'dc-self-view'; el.hidden = true;
        el.setAttribute('aria-label', '个人数据与授权（仅本人可见）');
        el.innerHTML = [
            '<div class="dcs-shell">',
            '<header class="dcs-topbar" aria-label="个人页面顶栏">',
            '<div class="dcs-topnav">',
            '<button type="button" class="dcs-tbtn dcs-back" id="dcs-return" title="返回公开图像（也可以按浏览器返回）">← 公开榜单</button>',
            '<span class="dcs-topbrand"><b>WFSim</b><span>贡献者积分统计</span></span>',
            '<span class="dcs-topinfo" id="dcs-footinfo"></span>',
            '<span class="dcs-rot">横屏查看更清楚 ↔</span>',
            '<span class="dcs-topspace"></span>',
            '<div class="dcs-topacts" id="dcs-topacts">',
            '<button type="button" class="dcs-tbtn" id="dcs-refresh" title="重新读取 WFSim 只读接口">刷新</button>',
            '<button type="button" class="dcs-tbtn" data-dcs-top="theme">主题</button>',
            '<button type="button" class="dcs-tbtn" data-dcs-top="about">关于</button>',
            '<a class="dcs-tbtn" href="/download/wfsim-contrib-stats.user.js" download="WFSim 贡献者积分统计.user.js" title="下载油猴脚本">油猴脚本</a>',
            '<button type="button" class="dcs-tbtn" data-dcs-top="resetpanel" title="把公开图像的面板位置和大小恢复默认">重置面板</button>',
            '</div>',
            '<button type="button" class="dcs-tbtn dcs-topmenu" id="dcs-topmenu" aria-controls="dcs-topacts" aria-expanded="false">菜单 ☰</button>',
            '</div>',
            '<div class="dcs-banner" id="dcs-banner" role="status" aria-live="polite"></div>',
            '</header>',
            '<div class="dcs-head"><div><div class="dcs-kicker"><span class="dcs-priv">仅本人可见</span><span>设备积分历史 · 授权管理</span></div>',
            '<h2 id="dcs-title">个人数据与授权</h2><div class="dcs-ident" id="dcs-ident"></div></div></div>',
            '<div class="dcs-scroll" id="dcs-scroll">',
            '<div class="dcs-summary" id="dcs-summary" aria-label="我的贡献摘要"></div>',
            '<section class="dcs-chartcard" aria-labelledby="dcs-charttitle">',
            '<div class="dcs-chartbar"><div><h3 id="dcs-charttitle">设备积分历史</h3><div class="dcs-note" id="dcs-note"></div></div>',
            '<div class="dcs-controls"><div class="dcs-seg" id="dcs-modes" role="group" aria-label="图像类型"><button type="button" data-dcs-mode="hour" aria-pressed="true">每分钟积分</button><button type="button" data-dcs-mode="cum" aria-pressed="false">累计积分</button></div></div></div>',
            '<div class="dcs-plot" id="dcs-plot"><canvas id="dcs-canvas" role="img" aria-label="我的设备积分历史图像"></canvas><div class="dcs-empty" id="dcs-empty" hidden></div><div class="dcs-tip" id="dcs-tip" hidden></div></div>',
            '<div class="dcs-chartctl" id="dcs-chartctl">',
            '<div class="dcs-range" id="dcs-range">',
            '<div class="dcs-rangetitle"><span>时间范围</span><b id="dcs-rangelabel">全部历史</b><button type="button" class="dcs-linkbtn" id="dcs-clear-sel">重置</button></div>',
            '<div class="dcs-rangewrap" id="dcs-rangewrap"><div class="dcs-rangetrack" id="dcs-rangetrack"><div class="dcs-rangesel" id="dcs-rangesel"></div></div>',
            '<div class="dcs-rangeh dcs-rangeh-l" id="dcs-rangeL" role="slider" tabindex="0" aria-label="时间范围起点" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>',
            '<div class="dcs-rangeh dcs-rangeh-r" id="dcs-rangeR" role="slider" tabindex="0" aria-label="时间范围终点" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"></div></div></div>',
            '<div class="dcs-smoothctl"><label for="dcs-smooth">图像平滑</label><input type="range" id="dcs-smooth" min="0" max="20" step="1" value="6" aria-label="图像平滑"><b id="dcs-smoothval">6</b></div>',
            '</div>',
            '<div class="dcs-legend" id="dcs-legend" aria-label="设备曲线图例，可点击显示或隐藏"></div></section>',
            '<section class="dcs-manage" id="dcs-manage" aria-labelledby="dcs-manage-title">',
            '<div class="dcs-manage-head"><h3 id="dcs-manage-title">授权与数据管理</h3><p>这里决定本站能保存、公开或继续记录哪些你自己的数据。每个按钮都只影响当前连接的 WFSim 账号。</p></div>',
            '<div class="dcs-manage-status" id="dcs-manage-status" role="status" aria-live="polite"></div>',
            '<div class="dcs-authmsg" id="dcs-manage-msg" role="status" aria-live="polite"></div>',
            '<div class="dcs-manage-grid">',
            '<div class="dcs-mop"><h4>去官网撤回授权</h4><p>到 WFSim 账户撤销 Sim.DCStat 的只读授权或删除对应令牌。官网撤回后，匿名用户在本站按授权保存的数据会在下一次同步时清除；具名用户的公开榜单历史仍会按公开榜单继续记录。</p><a class="dcs-btn dcs-ghost" href="' + ACCOUNT_URL + '" target="_blank" rel="noopener noreferrer">打开 WFSim 账户 ↗</a></div>',
            '<div class="dcs-mop"><h4>在本站撤回授权</h4><p>立即清除本站保存的你的留档、公开曲线与公开榜单历史快照，并断开本机连接。<b>不会撤销 WFSim 的令牌</b>；若仍在官网具名，之后的公开榜单采样仍会自动记录——想永不再被记录要用「拒绝追踪」。</p><button type="button" class="dcs-btn danger" id="dcs-withdraw">在本站撤回授权</button></div>',
            '<div class="dcs-mop"><h4>拒绝追踪我的数据</h4><p>需要 identity:read，并且 WFSim 能返回 username 来验证身份。验证后清除你在本站的留档、公开曲线与公开榜单快照，并按用户名与 profile 永不再记录。未具名或未给 identity:read 时无法验证，也因此不会被本站自动记录。</p><button type="button" class="dcs-btn danger" id="dcs-optout">拒绝追踪我的数据</button><p class="dcs-manage-hint" id="dcs-optout-hint" hidden>当前授权没有 identity:read，或 WFSim 没有给出可验证的用户名：无法验证身份，也因此不会被本站自动记录。</p></div>',
            '<div class="dcs-mop dcs-mop-pub"><h4>公开数据 <span class="dcs-scope">contribution:read</span></h4><p>授权读取的小时合计目前只在你的浏览器内存里。点「公开数据」才会把逐小时合计（不含设备明细）上传本站、按你的署名（或“未具名”）增量合并进公开图像；取消公开会从公开图像移除，留档保留至 30 天过期。对官网匿名的授权用户或本站自动记录不全的人才有实际增益。</p><div class="dcs-mop-actions"><button type="button" class="dcs-btn primary" id="dcs-publish">公开数据</button><button type="button" class="dcs-btn" id="dcs-unpublish">取消公开</button></div></div>',
            '</div>',
            '<div class="dcs-mop dcs-mop-conn"><div><h4>本机连接与撤销令牌</h4><p><b>仅断开本机</b>：只清除此浏览器保存的 WFSim 令牌并关闭个人页（回到公开图像）；不改 WFSim 授权，也不删本站已保存的留档或公开数据。<br><b>撤回当前令牌并断开</b>：调用 WFSim 撤销当前令牌，随后断开本机；如果本机留有本站管理凭据，还会清除本站按授权保存的数据。公开榜单的自动记录仍以「拒绝追踪」为准。</p></div><div class="dcs-mop-actions"><button type="button" class="dcs-btn dcs-ghost" id="dcs-disconnect">仅断开本机</button><button type="button" class="dcs-btn danger" id="dcs-revoke">撤回当前令牌并断开</button></div></div>',
            '</section>',
            '<details class="dcs-details" id="dcs-privacy"><summary>隐私、授权与撤回说明</summary><div class="dcs-detailbody">',
            '<p><b>这是只有你本人能看到的个人页面。</b> 授权后，浏览器用 WFSim 官方只读接口读取并绘制你自己的设备积分历史；即使你在 WFSim 榜单上未具名，也能看到。只要授权含 identity:read，本站就会知道 WFSim 提供的显示名和用户名，但默认仍只有你自己可见。</p>',
            '<p><b>不上传直到你点公开：</b> 授权后，小时合计只在浏览器内存里解析并绘图，不发送数据给本站；未点「公开数据」时本站没有你的留档，也不会收到账本内容。点公开才会把逐小时合计与署名（或“未具名”）上传并增量合并进公开图像，不含设备明细；30 天不更新自动过期删除。本站只请求 <code>identity:read</code> 与 <code>contribution:read</code>，不读 Cookie、邮箱或密码，也没有写权限。</p>',
            '<p><b>令牌在哪：</b> 默认只在当前标签页的 <code>sessionStorage</code>，关闭标签即清除；只有你明确勾选“在本浏览器记住”时才放本机 <code>localStorage</code>。本站签发的能力凭据（不是 WFSim 令牌）会存在本机，用于在本站撤回或取消公开。</p>',
            '<p>撤销、过期或权限不足时，这里只会显示明确的错误提示，不会回退显示别人的数据。协议与 scope 见 <a href="' + DOC_URL + '" target="_blank" rel="noopener noreferrer">WFSim OAuth 文档</a>。</p>',
            '</div></details>',
            '</div>',
            '</div>'
        ].join('');
        document.body.appendChild(el); root = el;
        $id('dcs-return').addEventListener('click', returnFromSelf);
        $id('dcs-refresh').addEventListener('click', function () { refresh().then(function (r) { if (r && r.ok) notify('已读取最新的只读小时账本。', 2400); }); });
        $id('dcs-disconnect').addEventListener('click', function () { disconnectSelfLocal().then(function () { if (dialog && !dialog.hidden) renderDialogState(); }); });
        $id('dcs-revoke').addEventListener('click', function () { if (revokeBusy) return; setBanner('正在请求 WFSim 撤回当前令牌…', ''); revokeCurrent().then(function (r) { if (!r.ok) renderSelf(); }); });
        var topActs = $id('dcs-topacts'), topMenu = $id('dcs-topmenu');
        function closeTopDrawer() { if (!topActs) return; topActs.classList.remove('open'); if (topMenu) topMenu.setAttribute('aria-expanded', 'false'); }
        if (topMenu) topMenu.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (!topActs) return;
            var open = topActs.classList.toggle('open');
            topMenu.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
        if (topActs) topActs.addEventListener('click', function (ev) {
            var b = ev.target && ev.target.closest ? ev.target.closest('[data-dcs-top]') : null;
            if (!b) return;
            closeTopDrawer(); topAction(b.getAttribute('data-dcs-top'));
        });
        document.addEventListener('click', function (ev) {
            if (!topActs || !topActs.classList.contains('open')) return;
            if (topActs.contains(ev.target) || (topMenu && topMenu.contains(ev.target))) return;
            closeTopDrawer();
        });
        $id('dcs-clear-sel').addEventListener('click', function () { chartState.selection = null; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); });
        $id('dcs-publish').addEventListener('click', doPublish);
        $id('dcs-unpublish').addEventListener('click', doUnpublish);
        $id('dcs-withdraw').addEventListener('click', doWithdraw);
        $id('dcs-optout').addEventListener('click', doOptOut);
        $id('dcs-smooth').addEventListener('input', function () { var v = Number(this.value); chartState.smooth = isFinite(v) ? Math.max(0, Math.min(20, Math.round(v))) : 0; $id('dcs-smoothval').textContent = String(chartState.smooth); chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); });
        $id('dcs-modes').addEventListener('click', function (e) { var b = e.target && e.target.closest ? e.target.closest('button[data-dcs-mode]') : null; if (!b) return; chartState.mode = b.getAttribute('data-dcs-mode'); chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); });
        var canvas = $id('dcs-canvas');
        canvas.addEventListener('pointermove', function (ev) { onChartPointer(ev); });
        canvas.addEventListener('pointerleave', function () { chartState.hover = null; chartState.pointer = null; var t = $id('dcs-tip'); if (t) t.hidden = true; drawSelfChart(); });
        setupRangeSlider();
        window.addEventListener('resize', function () { if (isViewing()) { cancelAnimationFrame(drawSelfChart._raf || 0); drawSelfChart._raf = requestAnimationFrame(function () { drawSelfChart(); }); } });
        return el;
    }

    // ---- 时间范围滑块：与增速模式的双滑块相同交互（拖左右把手），不在图上拖选 ----
    function rangeEndpoints(ledger) {
        var minT = ledger && ledger.minT || 0, maxT = ledger && ledger.maxT || 0;
        var n = maxT > minT ? Math.round((maxT - minT) / HOUR_MS) + 1 : 1;
        return { minT: minT, maxT: maxT, n: n };
    }
    function selectionEdges(ledger) {
        var e = rangeEndpoints(ledger);
        var s = chartState.selection;
        return s ? { start: Math.max(e.minT, Math.min(e.maxT, s.start)), end: Math.max(e.minT, Math.min(e.maxT, s.end)) } : { start: e.minT, end: e.maxT };
    }
    function rangePct(t, e) { return e.maxT > e.minT ? (t - e.minT) / (e.maxT - e.minT) * 100 : 0; }
    function renderRangeUI(ledger) {
        if (!ledger) return;
        var e = rangeEndpoints(ledger), edge = selectionEdges(ledger);
        var pL = Math.max(0, Math.min(100, rangePct(edge.start, e))), pR = Math.max(0, Math.min(100, rangePct(edge.end, e)));
        var hL = $id('dcs-rangeL'), hR = $id('dcs-rangeR'), sel = $id('dcs-rangesel'), lbl = $id('dcs-rangelabel');
        if (hL) { hL.style.left = pL + '%'; hL.setAttribute('aria-valuenow', String(Math.round(pL))); hL.setAttribute('aria-valuetext', fmtHourUTC(edge.start)); }
        if (hR) { hR.style.left = pR + '%'; hR.setAttribute('aria-valuenow', String(Math.round(pR))); hR.setAttribute('aria-valuetext', fmtHourUTC(edge.end)); }
        if (sel) { sel.style.left = pL + '%'; sel.style.width = Math.max(0, pR - pL) + '%'; }
        if (lbl) lbl.textContent = chartState.selection && e.n > 1 ? fmtHourUTC(edge.start) + ' – ' + fmtHourUTC(edge.end) : '全部历史';
        chartState.ledgerRange = e;
    }
    function setRangeHandle(which, ev) {
        var e = chartState.ledgerRange; if (!e || e.n < 2) return;
        var track = $id('dcs-rangetrack'); if (!track) return;
        var r = track.getBoundingClientRect(); if (!(r.width > 0)) return;
        var p = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
        var idx = Math.round(p * (e.n - 1));
        var t = e.minT + idx * HOUR_MS, cur = selectionEdges(ledgerModelCache);
        var s = cur.start, en = cur.end;
        if (which === 'L') s = Math.min(t, en - HOUR_MS); else en = Math.max(t, s + HOUR_MS);
        s = Math.max(e.minT, s); en = Math.min(e.maxT, en);
        if (s <= e.minT && en >= e.maxT) chartState.selection = null; else chartState.selection = { start: s, end: en };
        chartState.hover = null; $id('dcs-tip').hidden = true;
        renderSelf();
    }
    function setupRangeSlider() {
        ['L', 'R'].forEach(function (which) {
            var h = $id(which === 'L' ? 'dcs-rangeL' : 'dcs-rangeR'); if (!h) return;
            h.addEventListener('pointerdown', function (ev) {
                if (ev.button != null && ev.button !== 0) return;
                ev.preventDefault();
                try { h.setPointerCapture(ev.pointerId); } catch (e) {}
                chartState.rangeDrag = which;
                function move(e2) { if (chartState.rangeDrag === which) setRangeHandle(which, e2); }
                function up() { chartState.rangeDrag = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); }
                window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
            });
            h.addEventListener('keydown', function (ev) {
                var e = chartState.ledgerRange; if (!e || e.n < 2) return;
                var d = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0; if (!d) return;
                ev.preventDefault();
                var cur = selectionEdges(ledgerModelCache); var s = cur.start, en = cur.end;
                if (which === 'L') { s = Math.max(e.minT, Math.min(en - HOUR_MS, s + d * HOUR_MS)); } else { en = Math.min(e.maxT, Math.max(s + HOUR_MS, en + d * HOUR_MS)); }
                if (s <= e.minT && en >= e.maxT) chartState.selection = null; else chartState.selection = { start: s, end: en };
                chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf();
            });
        });
    }
    var ledgerModelCache = null;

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
        $id('dcs-title').textContent = '个人数据与授权';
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
        var ranks = c.ranks || {};
        return [
            { key: 'total', label: rankOf(ranks.all) ? '总榜#' + ranks.all : '总榜未上榜', value: fmtNum(c.points), sub: '总积分', main: true, cr: contributorRankNumber(c, m) },
            { key: 'month', label: '月积分', value: fmtNum(c.recent), sub: rankOf(ranks.recent) ? '月榜第 ' + ranks.recent + ' 名' : '月榜未上榜' },
            { key: 'week', label: '周积分', value: fmtNum(c.week), sub: rankOf(ranks.week) ? '周榜第 ' + ranks.week + ' 名' : '周榜未上榜' }
        ];
    }
    function renderSummary() {
        var box = $id('dcs-summary'); box.textContent = '';
        summaryItems().forEach(function (it) {
            var card = document.createElement('div'); card.className = 'dcs-stat' + (it.key === 'total' ? ' main dcs-stat-total' : (it.key === 'month' ? ' dcs-stat-month' : ' dcs-stat-week'));
            var s = document.createElement('small'); s.textContent = it.label; card.appendChild(s);
            if (it.key === 'total') {
                var rowEl = document.createElement('div'); rowEl.className = 'dcs-totalrow';
                var rankWrap = document.createElement('span'); rankWrap.className = 'dcs-rankwrap';
                var bl = document.createElement('span'); bl.className = 'dcs-rblabel'; bl.textContent = '段位'; rankWrap.appendChild(bl);
                var badge = document.createElement('span'); badge.className = 'dcs-rankbadge' + (it.cr ? '' : ' is-empty');
                badge.title = it.cr ? ('WFSim 贡献者段位 rank ' + it.cr) : '这份数据没有提供贡献者段位';
                var bv = document.createElement('b'); bv.textContent = it.cr ? String(it.cr) : '—';
                badge.appendChild(bv); rankWrap.appendChild(badge); rankWrap.title = badge.title; rowEl.appendChild(rankWrap);
                var num = document.createElement('b'); num.className = 'dcs-totalnum'; num.textContent = it.value; num.title = it.value;
                rowEl.appendChild(num); card.appendChild(rowEl);
            } else {
                var b = document.createElement('b'); b.textContent = it.value; b.title = it.value; card.appendChild(b);
            }
            var d = document.createElement('span'); d.textContent = it.sub; d.title = it.sub; card.appendChild(d);
            box.appendChild(card);
        });
    }

    function buildLedgerModel() {
        if (!privateData || !privateData.ledger) return null;
        var led = privateData.ledger;
        var raw = Object.create(null);
        (led.devices || []).forEach(function (d) {
            if (!d || typeof d.id !== 'string') return;
            if (!raw[d.id]) raw[d.id] = { id: d.id, label: '', removed: false, refused: false };
            if (d.label) raw[d.id].label = d.label;
            if (d.removed) raw[d.id].removed = true;
            if (d.refused) raw[d.id].refused = true;
        });
        (led.hours || []).forEach(function (h) { if (h && typeof h.id === 'string' && !raw[h.id]) raw[h.id] = { id: h.id, label: '', removed: false, refused: false }; });
        var devices = [], by = Object.create(null), rawToGroup = Object.create(null);
        Object.keys(raw).forEach(function (rid) {
            var d = raw[rid];
            var base = simfleetBaseName(d.label);
            var gid = base ? ('simfleet:' + base.toLowerCase()) : rid;
            var g = by[gid];
            if (!g) { g = { id: gid, label: base || d.label || '', removed: !!d.removed, refused: !!d.refused, totalPoints: 0, rawCount: 0, color: COLORS[devices.length % COLORS.length], colorIndex: devices.length % COLORS.length }; by[gid] = g; devices.push(g); }
            else { if (base && !g.label) g.label = base; if (d.removed) g.removed = true; if (d.refused) g.refused = true; }
            rawToGroup[rid] = gid; g.rawCount++;
        });
        devices.forEach(function (d) { if (!d.label && d.id.indexOf('simfleet:') === 0) d.label = d.id.slice(9); });
        var cells = Object.create(null), records = [];
        (led.hours || []).forEach(function (h) {
            var t = parseHourMs(h.hour); if (!isFinite(t)) return;
            var gid = rawToGroup[h.id] || h.id;
            if (!by[gid]) { var x = { id: gid, label: h.id, removed: false, refused: false, totalPoints: 0, rawCount: 1, color: COLORS[devices.length % COLORS.length], colorIndex: devices.length % COLORS.length }; by[gid] = x; devices.push(x); }
            var key = t + '|' + gid;
            var pts = Number(h.points) || 0;
            if (cells[key]) cells[key].points += pts;
            else { cells[key] = { t: t, id: gid, points: pts }; records.push(cells[key]); }
        });
        records.sort(function (a, b) { return a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
        records.forEach(function (r) { if (by[r.id]) by[r.id].totalPoints += r.points; });
        devices.sort(function (a, b) { return Number(a.removed) - Number(b.removed); });
        var minT = records.length ? records[0].t : 0, maxT = records.length ? records[records.length - 1].t : 0;
        return { devices: devices, byId: by, records: records, minT: minT, maxT: maxT };
    }

    function gaussSmooth(src, count, sigma) {
        var reach = Math.ceil(sigma * 2.5), out = new Float64Array(count); out.fill(NaN);
        for (var j = 0; j < count; j++) {
            if (Number.isNaN(src[j])) continue;
            var sw = 0, sv = 0;
            for (var k = Math.max(0, j - reach); k <= Math.min(count - 1, j + reach); k++) {
                if (Number.isNaN(src[k])) continue;
                var w = Math.exp(-0.5 * Math.pow((k - j) / sigma, 2)); sw += w; sv += w * src[k];
            }
            out[j] = sw ? sv / sw : src[j];
        }
        return out;
    }
    function softenSpikes(arr, count, radius) {
        var out = new Float64Array(count); out.fill(NaN);
        for (var j = 0; j < count; j++) {
            if (Number.isNaN(arr[j])) continue;
            var win = [];
            for (var k = Math.max(0, j - radius); k <= Math.min(count - 1, j + radius); k++) if (k !== j && !Number.isNaN(arr[k]) && arr[k] > 0) win.push(arr[k]);
            if (!win.length) { out[j] = arr[j]; continue; }
            win.sort(function (a, b) { return a - b; });
            var med = win[Math.floor(win.length / 2)];
            out[j] = arr[j] > med * 2.5 ? med + (arr[j] - med) * 0.35 : arr[j];
        }
        return out;
    }
    function buildChartModel(ledger) {
        if (!ledger || !ledger.records.length) return null;
        var allIds = ledger.devices.map(function (d) { return d.id; });
        var firstT = ledger.minT, maxT = ledger.maxT, hour = HOUR_MS;
        var startT = firstT, endT = maxT;
        if (chartState.selection) { startT = Math.max(firstT, Math.min(maxT, chartState.selection.start)); endT = Math.max(startT, Math.min(maxT, chartState.selection.end)); }
        var count = Math.round((endT - startT) / hour) + 1; if (count < 1) return null;
        var times = [], i; for (i = 0; i < count; i++) times.push(startT + i * hour);
        var arrays = Object.create(null);
        var removedCount = ledger.devices.filter(function (d) { return d.removed; }).length;
        var removedFolded = removedCount > 0 && (removedCount >= 4 || ledger.devices.length > 12) && !chartState.removedOpen;
        var eligible = allIds.filter(function (id) { var d = ledger.byId[id]; return d && !chartState.hidden[id] && !(d.removed && removedFolded); });
        if (chartState.mode === 'cum') {
            var fullLen = Math.round((maxT - firstT) / hour) + 1, full = Object.create(null);
            allIds.forEach(function (id) { full[id] = new Float64Array(fullLen); });
            ledger.records.forEach(function (r) { var at = Math.round((r.t - firstT) / hour); if (at >= 0 && at < fullLen && full[r.id]) full[r.id][at] += r.points; });
            allIds.forEach(function (id) { var arr = full[id], run = 0; for (var j = 0; j < arr.length; j++) { run += arr[j]; arr[j] = run; } });
            var offset = Math.round((startT - firstT) / hour);
            allIds.forEach(function (id) { arrays[id] = full[id].slice(offset, offset + count); });
        } else {
            allIds.forEach(function (id) { arrays[id] = new Float64Array(count); arrays[id].fill(NaN); });
            ledger.records.forEach(function (r) { if (r.t < startT || r.t > endT) return; var at = Math.round((r.t - startT) / hour); if (at < 0 || at >= count) return; var arr = arrays[r.id]; if (arr) arr[at] = Number.isNaN(arr[at]) ? r.points / 60 : arr[at] + r.points / 60; });
        }
        if (chartState.smooth > 0) {
            var sigma = chartState.smooth <= 10 ? chartState.smooth : 10 + (chartState.smooth - 10) * 1.5;
            allIds.forEach(function (id) {
                var a = gaussSmooth(arrays[id], count, sigma);
                if (chartState.mode === 'hour' && chartState.smooth > 10) {
                    a = gaussSmooth(a, count, Math.max(2, sigma * 0.8));
                    a = softenSpikes(a, count, Math.max(3, Math.round(chartState.smooth / 2)));
                }
                arrays[id] = a;
            });
        }
        // 合计始终按全部设备计算，不随图例隐藏或折叠而变化。
        var total = new Float64Array(count); if (chartState.mode === 'hour') total.fill(NaN);
        for (i = 0; i < count; i++) {
            var any = false, sum = 0;
            allIds.forEach(function (id) { var v = arrays[id] ? arrays[id][i] : NaN; if (!Number.isNaN(v)) { any = true; sum += v; } });
            if (chartState.mode === 'cum') total[i] = sum; else if (any) total[i] = sum;
        }
        return { times: times, arrays: arrays, total: total, visibleIds: eligible, allIds: allIds, devices: ledger.devices, mode: chartState.mode, startT: startT, endT: endT, maxT: maxT, smooth: chartState.smooth, selection: chartState.selection };
    }

    function renderLegend(ledger) {
        var box = $id('dcs-legend'); box.textContent = '';
        var removed = ledger.devices.filter(function (d) { return d.removed; }), active = ledger.devices.filter(function (d) { return !d.removed; });
        var collapse = removed.length > 0 && (removed.length >= 4 || ledger.devices.length > 12);
        active.concat(removed).forEach(function (d) {
            if (d.removed && collapse && !chartState.removedOpen) return;
            var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'dcs-leg'; btn.setAttribute('data-dcs-device', d.id);
            var hidden = !!chartState.hidden[d.id];
            btn.setAttribute('aria-pressed', hidden ? 'false' : 'true');
            var s = document.createElement('span'); s.className = 'sw'; s.style.background = d.color; btn.appendChild(s);
            var name = document.createElement('span'); name.className = 'nm'; name.textContent = d.label || ('设备 ' + d.id); btn.appendChild(name);
            var pts = document.createElement('b'); pts.className = 'dcs-legpts'; pts.textContent = fmtPointsShort(d.totalPoints); btn.appendChild(pts);
            if (d.removed) { var rm = document.createElement('small'); rm.textContent = '已移除'; btn.appendChild(rm); }
            if (d.refused) { var rf = document.createElement('small'); rf.textContent = '已拒绝'; btn.appendChild(rf); }
            btn.title = (d.label || ('设备 ' + d.id)) + ' · 累计 ' + fmtNum(d.totalPoints) + ' 分' + (d.rawCount > 1 ? '（已合并 ' + d.rawCount + ' 个同名实例）' : '') + (d.removed ? ' · 已移除（历史仍归你）' : '') + (d.refused ? ' · 已拒绝' : '') + ' · 点击显示或隐藏';
            btn.addEventListener('click', function () { chartState.hidden[d.id] = !chartState.hidden[d.id]; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); }); box.appendChild(btn);
        });
        if (removed.length && collapse) {
            var fold = document.createElement('button'); fold.type = 'button'; fold.id = 'dcs-removed-toggle'; fold.className = 'dcs-leg dcs-leg-fold';
            fold.setAttribute('aria-expanded', chartState.removedOpen ? 'true' : 'false');
            fold.textContent = (chartState.removedOpen ? '收起已移除的设备（' : '展开已移除的设备（') + removed.length + '）';
            fold.addEventListener('click', function () { chartState.removedOpen = !chartState.removedOpen; chartState.hover = null; $id('dcs-tip').hidden = true; renderSelf(); });
            box.appendChild(fold);
        }
    }

    function renderSelf() {
        ensureOwnUi();
        var c = getSelfConn();
        syncOwnBusy();
        var mds = root.querySelectorAll('#dcs-modes button');
        Array.prototype.forEach.call(mds, function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-dcs-mode') === chartState.mode ? 'true' : 'false'); });
        if (!privateData) {
            $id('dcs-title').textContent = '个人数据与授权';
            $id('dcs-ident').textContent = c ? ((c.meta && c.meta.label) || '已授权的本人') + ' · 正在读取只读账本…' : '尚未连接授权';
            $id('dcs-summary').textContent = '';
            $id('dcs-legend').textContent = '';
            $id('dcs-note').textContent = '等待 WFSim 只读接口返回…';
            var topinfo = $id('dcs-footinfo');
            topinfo.textContent = c ? ('正在读取 · ' + (c.meta.method === 'oauth' ? 'WFSim OAuth / PKCE' : '只读 PAT') + (c.meta.remember ? ' · 已记住' : ' · 仅本标签页')) : '';
            topinfo.title = c ? '连接方式：' + (c.meta.method === 'oauth' ? 'WFSim OAuth（PKCE 只读）' : '只读个人访问令牌（PAT）') + ' · ' + (c.meta.remember ? '已选择在本浏览器记住（localStorage）' : '仅当前标签页（sessionStorage）') : '';
            showChartEmpty('正在读取 WFSim 只读小时账本…');
            renderManage();
            return;
        }
        renderIdentity(); renderSummary();
        var ledger = buildLedgerModel();
        if (!ledger) ledger = { devices: [], byId: Object.create(null), records: [], minT: 0, maxT: 0 };
        ledgerModelCache = ledger;
        chartState.ledgerRange = rangeEndpoints(ledger);
        renderLegend(ledger);
        var m = c && c.meta || {};
        var topinfo = $id('dcs-footinfo');
        topinfo.textContent = '上次读取 ' + localClock(privateData.fetchedAt) + ' · ' + (m.method === 'oauth' ? 'OAuth PKCE' : '只读 PAT') + (m.remember ? ' · 已记住' : ' · 仅本标签页');
        topinfo.title = '数据来自 wfsim.app 官方只读接口 · 上次读取 ' + localClock(privateData.fetchedAt) + '（本机时间）· 连接方式：' + (m.method === 'oauth' ? 'WFSim OAuth（PKCE 只读）' : '只读 PAT') + ' · ' + (m.remember ? 'Authorization 记在此浏览器 localStorage' : 'Authorization 仅在当前标签页 sessionStorage');
        $id('dcs-smooth').value = String(chartState.smooth);
        $id('dcs-smoothval').textContent = String(chartState.smooth);
        renderRangeUI(ledger);
        $id('dcs-note').textContent = chartState.mode === 'hour'
            ? '每分钟积分 = 小时积分 ÷ 60 · UTC · 缺记录不补 0 · 平滑仅影响显示 · 悬停看设备值'
            : '累计积分 = 官方小时行之和 · UTC · 切换时间范围不重置 · 悬停看设备值';
        drawSelfChart();
        renderManage();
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
    function showChartTip(idx) {
        var g = chartState.geom; if (!g) return;
        var m = g.model, i = Math.max(0, Math.min(m.times.length - 1, idx));
        var tip = $id('dcs-tip'); var ledger = ledgerModelCache || buildLedgerModel();
        var html = '<div class="dcs-tip-head">' + fmtHourUTC(m.times[i]) + ' · ' + (m.mode === 'cum' ? '累计积分' : '每分钟积分') + '</div>';
        function row(color, nm, text) { return '<div class="dcs-tip-row"><span class="sw" style="background:' + color + '"></span><span class="nm">' + escHtml(nm) + '</span><b>' + escHtml(text) + '</b></div>'; }
        if (m.mode === 'hour' && Number.isNaN(m.total[i])) {
            html += '<div class="dcs-tip-row" style="color:var(--muted,#8b93a3)">这一小时官方账本没有返回记录；不按 0 推算，也不补点。</div>';
        } else {
            var items = []; m.visibleIds.forEach(function (id) { var dev = ledger.byId[id]; var v = m.arrays[id] ? m.arrays[id][i] : NaN; if (!Number.isNaN(v)) items.push({ dev: dev, id: id, v: v }); });
            items.sort(function (a, b) { return b.v - a.v; });
            if (m.mode === 'hour') {
                var maxAbs = Math.abs(m.total[i]); items.forEach(function (it) { maxAbs = Math.max(maxAbs, Math.abs(it.v)); });
                var sig = maxAbs < 100;   // 都在两位数以内时保留 3 位有效数字，否则统一取整
                var fv = function (v) { return sig ? sig3(v) : fmtNum(Math.round(v)); };
                html += row(cssColor('--accent', '#4a9eff'), '合计（全部设备）', fv(m.total[i]));
                items.forEach(function (it) { html += row(it.dev ? it.dev.color : '#888', it.dev ? (it.dev.label || '设备 ' + it.id) : it.id, fv(it.v)); });
                if (m.total[i] === 0) html += '<div class="dcs-tip-row" style="color:var(--muted,#8b93a3)">官方返回了这一小时的 0 分记录（与没有记录不同）</div>';
            } else {
                html += row(cssColor('--accent', '#4a9eff'), '累计（全部设备）', fmtNum(m.total[i]));
                items.forEach(function (it) { html += row(it.dev ? it.dev.color : '#888', it.dev ? (it.dev.label || '设备 ' + it.id) : it.id, fmtNum(it.v)); });
            }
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
            manage: ownerStatus ? { blocked: !!ownerStatus.blocked, auto: ownerStatus.auto || null, owner: ownerStatus.owner || null, hasManage: !!readManage() } : null,
            deviceCount: model ? model.devices.length : 0,
            devices: model ? model.devices.map(function (d) { return { id: d.id, label: d.label, removed: d.removed, refused: d.refused, totalPoints: d.totalPoints, rawCount: d.rawCount, visible: !chartState.hidden[d.id] }; }) : [],
            mode: chartState.mode, smoothing: chartState.smooth, selector: chartState.selection ? { start: chartState.selection.start, end: chartState.selection.end } : null, selection: chartState.selection, removedCount: model ? model.devices.filter(function (d) { return d.removed; }).length : 0, removedOpen: chartState.removedOpen,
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
        window.addEventListener('popstate', onSelfHistoryChange);
        window.addEventListener('hashchange', onSelfHistoryChange);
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
