/* ===========================================================================
 *  WFSim 贡献者积分统计 · 网页版适配层（服务端共享数据版）
 * ---------------------------------------------------------------------------
 *  这一层只做「补环境 + 搬数据」，图表的绘制逻辑全在 vendor/wfsim-userscript.js 里：
 *    1. 补 GM_xmlhttpRequest（把 cdn.wfsim.app 的请求改写成同源 /api/contributors）
 *    2. 面板几何必须在脚本解析前写进 localStorage（脚本初始化时按 560×380 建面板）
 *    3. 首屏从 /api/bootstrap 一次取回：服务端历史 + key→id 映射 + id→用户名 + 当前榜单，
 *       写进 localStorage 之后才动态加载脚本本体
 *    4. 导入 / 清空只在服务端判定为「本机访问」时显示，写操作直接打到服务端
 *    5. 导出取 /api/export、导入 POST /api/import，都是脚本 1.74 的 v2 格式
 *       （{v,exported,history,names,keys}；旧的裸数组也认），面板「数据 ▾」里的
 *       导入/导出菜单项也被 vendor 补丁转到这里（window.__dcPanelImport / __dcPanelExport）
 * =========================================================================== */
(function () {
    'use strict';

    var HISTORY_KEY = 'wfsim-contrib-history-v2';
    var KEYS_KEY = 'wfsim-contrib-keys-v1';
    var NAMES_KEY = 'wfsim-contrib-names-v1';
    var PROFILES_KEY = 'wfsim-contrib-profiles-v1';
    var UI_KEY = 'wfsim-hist-ui-v5';        // v5：桌面默认高度 65% + 绘图区约 2.1:1，换键让旧默认重取一次
    var LEFT_MARK_KEY = 'wfsim-hist-leftmark-v1';   // 脚本的记录点存档 {v:2, marks:{slot:t}}
    var LOG_LINE_KEY = 'wfsim-hist-logline-v1';     // 增速纵轴「线性/对数」分界（分/分钟），0 = 不用对数段
    var PANEL_ID = 'wfsim-hist-panel';
    // 脚本本体换过一次（apply-patch 重新生成）时改这个号，让浏览器别用缓存里的旧 vendor 脚本
    var SCRIPT_VER = '20270103d';   // 规格修正：图例转义、周/月榜 UTC 日界、独立版选人窗 Esc（patch80，1.90）；时间选区只默认不限制（patch81，1.91）；历史改内存+gzip 存储（patch82，1.92）；独立版选人窗可拖动并对齐三榜（patch83，1.93）；独立版选人窗跟随主题并显示真实名次（patch84，1.94）；独立版换默认查看用户后菜单立即刷新（patch85，1.0.95）；分差图像平滑改为匹配斜线容差（patch86，1.0.96）
    var VENDOR_SRC = '/vendor/wfsim-userscript.js?v=' + SCRIPT_VER;
    var TOP_BAR_H = 0;   // dc: 网页顶栏已隐藏，面板从窗口顶部开始
    // ?noclamp=1：截图用。放开「面板必须压在顶栏下面」的限制，允许顶到最上面
    //（QQ 截图插件会在最上面画一条 dc 域名横幅，需要这块地方）
    var NO_CLAMP = /[?&]noclamp=1/.test(location.search);
    // ?all=1：截图用，强制载入全部历史（网页默认只载最近 30 天）
    var FORCE_ALL = /[?&]all=1/.test(location.search);
    // 首屏默认只载入服务端最近 30 天；图表「数据 ▾」里可以切到全部历史（记在本机）
    var ALL_HISTORY_KEY = 'wfsim-dc-allhistory-v1';
    var MENU_USED_KEY = 'wfsim-dc-menu-used-v1';   // 点过任意菜单项后记 1，菜单按钮不再呼吸引导
    // 载入全部历史时只保留当前查看的用户本人（以及同榜的少量人）：
    // 每条快照的 i/p/w/r… 是并列数组，长度就是当前榜人数，占了几乎所有体积。
    // 只裁剪本地存档，服务端原始数据不动；换一批人看会重新拉一次。
    var ALL_HISTORY_MAX_USERS = 10;
    var BOOTSTRAP_DAYS = 30;

    var isLocal = false;
    var lastMeta = null;
    var scriptLoaded = false;
    var selfBootResult = null;

    // 浏览器默认查看的用户（本地偏好）。只存公开具名用户的数字 id，不是 WFSim 会话。
    var VIEWER_KEY = 'wfsim-dc-viewer-v1';
    var viewerRows = [];
    var viewerUi = null;
    var viewerBootMode = null;

    function $(id) { return document.getElementById(id); }

    function toast(msg, ms) {
        var el = $('toast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toast._t);
        toast._t = setTimeout(function () { el.classList.remove('show'); }, ms || 2600);
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
        });
    }

    function fmtTime(t) {
        if (!t) return '—';
        var d = new Date(t);
        function p(n) { return (n < 10 ? '0' : '') + n; }
        return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    // ---------------------------------------------------------------- 本地存储

    function readStoredHistory() {
        try {
            var a = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
            return Array.isArray(a) ? a : [];
        } catch (e) { return []; }
    }
    // dc: 历史优先用内存里那份（shim 从服务端取回后放的）；localStorage 装不下时也能画图
    function readHistory() {
        if (Array.isArray(window.__dcHistory)) return window.__dcHistory;
        return readStoredHistory();
    }

    /** 整张榜全 0 的坏快照（站点抽风时 WFSim 会返回）——一律不认 */
    function isZeroEntry(e) {
        if (!e || !Array.isArray(e.p) || !e.p.length) return true;
        for (var i = 0; i < e.p.length; i++) { if (Number(e.p[i]) > 0) return false; }
        return true;
    }

    /// 载入全部历史时把每条快照裁到 topN 人以内。返回新数组，不改服务端数据。
    /// 全部历史只在用户主动切换后才走这条路；平时 30 天窗口原样保存。
    function trimHistoryUsers(list, maxUsers) {
        var cap = Number(maxUsers) > 0 ? Number(maxUsers) : ALL_HISTORY_MAX_USERS;
        if (!Array.isArray(list) || !list.length) return list;
        // 用最新一条快照里的名次顺序决定留谁：越靠前越可能是当前关心的用户。
        var last = list[list.length - 1];
        var keepIds = [];
        if (last && Array.isArray(last.i)) {
            for (var k = 0; k < last.i.length && keepIds.length < cap; k++) {
                var idv = last.i[k];
                if (idv != null) keepIds.push(idv);
            }
        }
        if (!keepIds.length) return list;
        var keepSet = {};
        for (var q = 0; q < keepIds.length; q++) keepSet[String(keepIds[q])] = true;
        var out = [];
        for (var n = 0; n < list.length; n++) {
            var e = list[n];
            if (!e || !Array.isArray(e.i)) { out.push(e); continue; }
            var ni = [], idxs = [];
            for (var m = 0; m < e.i.length; m++) {
                if (!keepSet[String(e.i[m])]) continue;
                ni.push(e.i[m]); idxs.push(m);
            }
            if (ni.length === e.i.length) { out.push(e); continue; }
            var copy = {};
            for (var fld in e) copy[fld] = e[fld];
            copy.i = ni;
            for (var ai = 0; ai < PARALLEL_FIELDS.length; ai++) {
                var key = PARALLEL_FIELDS[ai];
                var arr = e[key];
                if (!Array.isArray(arr)) continue;
                var na = [];
                for (var j = 0; j < idxs.length; j++) na.push(arr[idxs[j]]);
                copy[key] = na;
            }
            out.push(copy);
        }
        return out;
    }
    // 与 i 并列的数组：裁剪时长度必须保持一致，否则 vendor 侧会判定快照非法。
    var PARALLEL_FIELDS = ['p', 'w', 'r', 'ra', 'rw', 'rm'];

    // dc: 30 天的历史 JSON 已经超过 localStorage 5MB 配额，写不进明文就改存 gzip（约 0.5MB）。
    var HISTORY_GZ_KEY = 'wfsim-contrib-history-v2-gz';
    function dcB64FromBytes(u8) {
        var s = '';
        for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        return btoa(s);
    }
    function dcBytesFromB64(b64) {
        var s = atob(b64), u = new Uint8Array(s.length);
        for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        return u;
    }
    function readStoredHistoryAsync() {
        var gz = null;
        try { gz = localStorage.getItem(HISTORY_GZ_KEY); } catch (e) {}
        if (!gz || typeof DecompressionStream !== 'function') return Promise.resolve(readStoredHistory());
        try {
            var bytes = dcBytesFromB64(gz);
            return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
                .then(function (txt) { var a = JSON.parse(txt); return Array.isArray(a) ? a : readStoredHistory(); })
                .catch(function () { return readStoredHistory(); });
        } catch (e) { return Promise.resolve(readStoredHistory()); }
    }
    function writeHistory(list) {
        try {
            localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
            try { localStorage.removeItem(HISTORY_GZ_KEY); } catch (e) {}
            return true;
        } catch (e) {
            writeHistoryGz(list);
            return false;
        }
    }
    function writeHistoryGz(list) {
        if (typeof CompressionStream !== 'function') { toast('本地存储写入失败（空间不足？仍可从服务器读取）', 4000); return; }
        try {
            var stream = new Response(JSON.stringify(list)).body.pipeThrough(new CompressionStream('gzip'));
            new Response(stream).arrayBuffer().then(function (buf) {
                try {
                    localStorage.setItem(HISTORY_GZ_KEY, dcB64FromBytes(new Uint8Array(buf)));
                    try { localStorage.removeItem(HISTORY_KEY); } catch (e) {}
                } catch (e) { toast('本地存储写入失败（空间不足？仍可从服务器读取）', 4000); }
            }).catch(function () { toast('本地存储写入失败（空间不足？仍可从服务器读取）', 4000); });
        } catch (e) { toast('本地存储写入失败（空间不足？仍可从服务器读取）', 4000); }
    }

    /**
     * 面板首次出现的几何：高度取窗口一半，宽度按绘图区约 2.1:1 反推，居中、顶到顶栏下方。
     * 只在 localStorage 里没有 wfsim-hist-ui-v1 时用一次；之后位置大小全归用户。
     */
    function autoGeom() {
        var vw = window.innerWidth, vh = window.innerHeight;
        // 手机（含横屏）：直接铺满视口，自己拖大小那套在窄屏上没有意义
        // （原来存的竖屏高度 924 到了横屏会超出屏幕，下半截被裁掉）
        if (vw <= 900) {
            return {
                left: 4,
                top: 4,
                w: Math.max(240, vw - 8),
                h: Math.max(240, vh - 8)
            };
        }
        // 手机上不能再按 420 起步：390 宽的机型会直接撑出屏幕（原来 maxWidth 的 480 下限同理）
        var h = Math.max(300, Math.min(vh - TOP_BAR_H - 16, Math.round(vh * 0.65)));
        var w = Math.max(420, Math.min(vw - 16, Math.round((h - 230) * 2.1 + 100)));
        return {
            left: Math.max(4, Math.round((vw - w) / 2)),
            top: TOP_BAR_H + 4,
            w: w,
            h: h
        };
    }

    /** 面板几何：脚本第一次 buildPanel 时读 UI_KEY，所以必须在脚本解析前写好 */
    function seedUi() {
        try {
            if (localStorage.getItem(UI_KEY)) return;   // 存过就完全用用户的
            localStorage.setItem(UI_KEY, JSON.stringify(autoGeom()));
        } catch (e) { /* 无痕模式等 */ }
    }
    seedUi();

    // ---------------------------------------------------------------- GM_xmlhttpRequest

    function installGM() {
        if (window.GM_xmlhttpRequest) return;
        window.GM_xmlhttpRequest = function (opt) {
            opt = opt || {};
            var url = String(opt.url || '');
            // WFSim 榜单走同源代理（/api/contributors 由服务端转发，带 20 秒缓存）
            if (/cdn\.wfsim\.app\/stats\/contributors\.json/.test(url)) {
                var qi = url.indexOf('?');
                url = '/api/contributors' + (qi >= 0 ? url.slice(qi) : '');
            }

            var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            var settled = false;
            var timer = null;
            function settle(fn, payload) {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                if (fn) try { fn(payload); } catch (e) { console.error('[dc] 回调出错', e); }
            }

            if (opt.timeout && ctrl) {
                timer = setTimeout(function () {
                    try { ctrl.abort(); } catch (e) {}
                    settle(opt.ontimeout || opt.onerror, { status: 0, statusText: 'timeout', responseText: '', finalUrl: url });
                }, opt.timeout);
            }

            fetch(url, {
                method: opt.method || 'GET',
                headers: opt.headers || {},
                cache: 'no-store',
                credentials: 'same-origin',
                signal: ctrl ? ctrl.signal : undefined
            }).then(function (r) {
                return r.text().then(function (txt) { return { r: r, txt: txt }; });
            }).then(function (x) {
                var resp = {
                    status: x.r.status,
                    statusText: x.r.statusText,
                    responseText: x.txt,
                    response: x.txt,
                    finalUrl: url,
                    readyState: 4
                };
                if (x.r.status >= 200 && x.r.status < 300) settle(opt.onload, resp);
                else settle(opt.onerror, resp);
            }).catch(function (e) {
                settle(opt.onerror, { status: 0, statusText: String(e && e.message || e), responseText: '', finalUrl: url, error: e });
            });
        };
    }
    installGM();

    // ---------------------------------------------------------------- 隐藏榜单（脚本读名字的兜底）

    function dcShowName(n) {
        if (n == null) return '';
        var s = String(n).trim();
        if (!s) return '';
        if (s === '匿名' || s.indexOf('匿名') === 0) return '匿名';
        return s;
    }

    /** 写入 id→用户名表（匿名 key 尾巴统一归成「匿名」两个字） */
    function applyNames(names) {
        if (!names || typeof names !== 'object') return;
        var store = {};
        for (var k in names) {
            if (!Object.prototype.hasOwnProperty.call(names, k)) continue;
            var v = dcShowName(names[k]);
            if (v) store[k] = v;
        }
        try { localStorage.setItem(NAMES_KEY, JSON.stringify(store)); } catch (e) {}
    }

    function paintBoard(top) {
        var list = $('dc-rank-list');
        if (!list || !top || !top.length) return;
        var html = '';
        for (var i = 0; i < top.length; i++) {
            var p = top[i];
            var name = dcShowName(p.name) || '匿名';
            html += '<div class="rank-row"><span class="rank-name">' + esc(name) +
                '</span><span class="rank-pts">' + (p.pts == null ? 0 : p.pts) + '</span></div>';
        }
        list.innerHTML = html;
    }

    // ---------------------------------------------------------------- 状态栏

    function renderStatus(meta, count, err) {
        var el = $('status');
        if (!el) return;
        if (err) {
            el.innerHTML = '<b>服务器接口异常</b> · ' + esc(err) + '（仍显示本地缓存）';
            renderPanelMeta(null, count);
            return;
        }
        if (!meta) { el.textContent = '正在连接服务器…'; return; }
        lastMeta = meta;
        // 快照数量在面板底部已经有了，顶栏不再重复，只留本机标记
        var n = Number(count || meta.count || 0);
        el.innerHTML = (window.__dcLocal || meta.local) ? '<span class="badge">本机</span>' : '';
        renderPanelMeta(meta, n);
    }

    /** 面板底部靠右的那行小字：时间窗 + 采样间隔 + 榜单更新时间；快照条数不显示。 */
    function renderPanelMeta(meta, count) {
        var p = $(PANEL_ID);
        if (!p) return;
        var foot = p.querySelector('#' + PANEL_ID + '-count');
        if (!foot) return;
        var footer = foot.parentNode;                   // 页脚整行（flex）
        if (!footer) return;
        if (footer.classList) footer.classList.add('dc-foot');   // 窄屏换行用（见 PANEL_CSS）
        // 小字跟总滑块一起放在底栏中间的 readCenter 里；旧页面没有这个容器时仍插在右下工具左边。
        var center = document.getElementById(PANEL_ID + '-readcenter');
        var btns = null;
        for (var i = 0; i < footer.children.length; i++) {
            var c = footer.children[i];
            if (c !== foot && c !== center && c.querySelector && c.querySelector('button')) { btns = c; break; }
        }
        var el = document.getElementById('dc-panel-meta');
        if (!el) {
            el = document.createElement('span');
            el.id = 'dc-panel-meta';
        }
        if (center) {
            if (el.parentNode !== center) center.appendChild(el);
        } else if (el.parentNode !== footer) {
            if (btns) footer.insertBefore(el, btns); else footer.appendChild(el);
        }
        if (!meta) { el.textContent = ''; return; }
        var parts = [];
        var narrow = window.innerWidth <= 640;
        if (meta.windowDays && meta.count && meta.windowCount < meta.count) parts.push('当前 ' + meta.windowDays + ' 天窗口');
        parts.push((narrow ? '' : '每 ') + Math.round((meta.sampleMs || 600000) / 60000) + ' 分钟采样' + (narrow ? '' : '一次'));
        if (meta.upstreamAt) parts.push('更新于 ' + fmtTime(Date.parse(meta.upstreamAt)));
        if (meta.lastError) parts.push('⚠ ' + meta.lastError);
        var text = parts.join(' · ');
        el.textContent = text;
        el.title = text;
    }

    // ---------------------------------------------------------------- 本机专属按钮

    function applyLocalUi(local) {
        isLocal = !!local;
        window.__dcLocal = isLocal;
        var importBtn = $('btn-import');
        var clearBtn = $('btn-clear');
        // 注意：样式表里 .local-only 是 display:none，这里必须给具体值，置空会落回样式表
        if (importBtn) importBtn.style.display = local ? 'inline-block' : 'none';
        if (clearBtn) clearBtn.style.display = local ? 'inline-block' : 'none';
        // 加速豁免 / 采样间隔：只在本机访问时才出现在「数据 ▾」里
        document.documentElement.classList.toggle('is-local', local);
        decoratePanel();
    }

    // ---------------------------------------------------------------- 服务端交互

    function fetchJson(url, opt) {
        opt = opt || {};
        var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opt.timeout || 12000) : null;
        return fetch(url, {
            cache: 'no-store',
            method: opt.method || 'GET',
            headers: opt.headers,
            body: opt.body,
            signal: ctrl ? ctrl.signal : undefined
        }).then(function (r) {
            return r.text().then(function (t) {
                var data = null;
                try { data = JSON.parse(t); } catch (e) { data = null; }
                return { ok: r.ok, status: r.status, data: data, text: t };
            });
        }).then(function (out) {
            if (timer) clearTimeout(timer);
            return out;
        }, function (e) {
            if (timer) clearTimeout(timer);
            throw e;
        });
    }

    function readAllHistory() {
        try { return localStorage.getItem(ALL_HISTORY_KEY) === '1'; } catch (e) { return false; }
    }

    /** 把「条数 × 采样间隔」折算成大致记录时长，只用于提示；不显示原始快照条数。 */
    function recordDurationLabel(count, sampleMs) {
        var n = Number(count) || 0;
        var step = Number(sampleMs) || 0;
        if (!(n > 0) || !(step > 0)) return '';
        var totalMin = Math.round(n * step / 60000);
        if (totalMin < 1) return '不到 1 分钟';
        if (totalMin < 60) return totalMin + ' 分钟';
        var totalHours = Math.round(totalMin / 60);
        var days = Math.floor(totalHours / 24);
        var hours = totalHours % 24;
        if (days > 0) return days + ' 天' + (hours > 0 ? ' ' + hours + ' 小时' : '');
        return totalHours + ' 小时';
    }

    /** 「菜单」里补一条：切换长期历史模式 / 退出（切换后重载页面）。
     *  审读稿：筛选的用户超过 10 位时选项置灰——打开菜单那一刻按名次下拉框的实际范围判断。 */
    var ALL_HISTORY_TIP_OVER = '选中的用户不超过10位时，方可进入该模式';
    var ALL_HISTORY_TIP_OK = '筛选的用户不超过10位时，可以在此选择载入全部历史数据';
    var ALL_HISTORY_TIP_ON = '当前已载入全部历史数据；点一下改回最近 30 天';
    function allHistoryGate() {
        // 两个名次下拉框背后的隐藏 input 直接存名次值；读不到就当允许
        var f = $(PANEL_ID + '-from'), t = $(PANEL_ID + '-to');
        var a = f ? parseInt(f.value, 10) : NaN, b = t ? parseInt(t.value, 10) : NaN;
        if (!(a >= 0) || !(b >= 0)) return { width: 0, over: false };
        var width = Math.abs(b - a) + 1;
        return { width: width, over: width > ALL_HISTORY_MAX_USERS };
    }
    function decorateDataMenu(meta) {
        var dm = $(PANEL_ID + '-datamenu');
        if (!dm || dm.querySelector('[data-dc-all]')) return;
        var all = readAllHistory();
        var total = meta && meta.count ? Number(meta.count) : 0;
        var win = meta && meta.windowCount ? Number(meta.windowCount) : 0;
        var stepMs = meta && meta.sampleMs ? Number(meta.sampleMs) : 600000;
        var totalDur = recordDurationLabel(total, stepMs);
        var winDur = recordDurationLabel(win, stepMs);
        var allNote = totalDur ? '；全部历史约记录 ' + totalDur : '';
        var winNote = winDur ? '（按当前采样间隔折算，约记录 ' + winDur + '）' : '';
        var totalNote = totalDur ? '（按当前采样间隔折算，约记录 ' + totalDur + '）' : '';
        var item = document.createElement('div');
        item.className = PANEL_ID + '-mi';
        item.setAttribute('data-dc-all', '1');
        item.style.cssText = 'padding:4px 8px;border-radius:4px;cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;';
        item.textContent = all ? '退出长期历史模式' : '切换长期历史模式';
        item.title = all ? (ALL_HISTORY_TIP_ON + totalNote) : ('当前载入最近 ' + BOOTSTRAP_DAYS + ' 天的数据' + winNote + allNote + '；' + ALL_HISTORY_TIP_OK);
        item.addEventListener('click', function () {
            if (!all && allHistoryGate().over) { toast(ALL_HISTORY_TIP_OVER, 2600); return; }
            var on = !readAllHistory();
            try { localStorage.setItem(ALL_HISTORY_KEY, on ? '1' : '0'); } catch (e) {}
            toast(on ? '正在载入全部历史…' : ('改回最近 ' + BOOTSTRAP_DAYS + ' 天…'), 2000);
            setTimeout(function () { location.reload(); }, 350);
        });
        dm.appendChild(item);
        // 菜单每次打开都重新判断一次（筛选范围随时会变）
        if (!dm.getAttribute('data-dc-allgate')) {
            dm.setAttribute('data-dc-allgate', '1');
            if (window.MutationObserver) {
                try {
                    new MutationObserver(function () { refreshAllHistoryGate(); }).observe(dm, { attributes: true, attributeFilter: ['style', 'class'] });
                } catch (e) {}
            }
            dm.addEventListener('click', function () { refreshAllHistoryGate(); }, true);
        }
        refreshAllHistoryGate();
        syncAllHistoryLock();
    }
    /** >10 位时置灰并换提示；已在模式内则始终可点（要能退出） */
    function refreshAllHistoryGate() {
        var item = document.querySelector('[data-dc-all]');
        if (!item) return;
        if (readAllHistory()) return;
        var g = allHistoryGate();
        item.style.opacity = g.over ? '.45' : '';
        item.style.cursor = g.over ? 'not-allowed' : '';
        if (g.over) item.setAttribute('aria-disabled', '1'); else item.removeAttribute('aria-disabled');
        item.title = ALL_HISTORY_TIP_OVER;
    }
    /** 长期历史模式内：两个名次下拉框置灰，右侧给一个「退出长期历史模式」按钮 */
    function syncAllHistoryLock() {
        var p = $(PANEL_ID);
        if (!p) return;
        var on = readAllHistory();
        var pickRow = null;
        var pickWrap = $(PANEL_ID + '-fromPick');
        // 往上找到同时包含起止两个下拉框的那一行
        for (var n = pickWrap; n && n !== p; n = n.parentNode) {
            if (n.querySelector && n.querySelector('#' + PANEL_ID + '-toPick')) { pickRow = n; break; }
        }
        var visible = !!(pickRow && pickRow.offsetParent !== null);
        p.classList.toggle('dc-allhist-lock', on && visible);
        var exit = $('dc-exit-allhist');
        if (on && visible) {
            if (!exit) {
                exit = document.createElement('button');
                exit.type = 'button';
                exit.id = 'dc-exit-allhist';
                exit.className = 'wfsim-hb';
                exit.textContent = '退出长期历史模式';
                exit.title = ALL_HISTORY_TIP_ON;
                exit.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    try { localStorage.setItem(ALL_HISTORY_KEY, '0'); } catch (e) {}
                    toast('改回最近 ' + BOOTSTRAP_DAYS + ' 天…', 2000);
                    setTimeout(function () { location.reload(); }, 350);
                });
                (pickRow.parentNode || p).insertBefore(exit, pickRow.nextSibling);
            }
        } else if (exit && exit.parentNode) {
            exit.parentNode.removeChild(exit);
        }
    }

    /** 首屏：取服务端历史，合并本地还没上报的旧条目，写进 localStorage，再加载脚本 */
    function loadBootstrap() {
        var url = '/api/bootstrap' + ((readAllHistory() || FORCE_ALL) ? '?days=0' : '');
        return readStoredHistoryAsync().then(function (stored) {
            return fetchJson(url, { timeout: 15000 }).then(function (r) {
            if (!r.ok || !r.data || !r.data.ok) throw new Error('bootstrap 返回 ' + r.status);
            var d = r.data;
            var server = (Array.isArray(d.entries) ? d.entries : []).filter(function (e) { return !isZeroEntry(e); });
            var local = (Array.isArray(stored) ? stored : []).filter(function (e) { return !isZeroEntry(e); });   // 顺手清掉本地残存的全 0 快照

            // 服务端是唯一真源；只保留本地比服务端更新的条目（本页会话里自己采到的）
            var serverLast = server.length ? server[server.length - 1].t : 0;
            var merged = server.slice();
            for (var i = 0; i < local.length; i++) {
                if (local[i] && typeof local[i].t === 'number' && local[i].t > serverLast) merged.push(local[i]);
            }
            merged.sort(function (a, b) { return a.t - b.t; });
            merged = merged.filter(function (e) { return !isZeroEntry(e); });

            // 载入全部历史时按人数裁剪，控制 localStorage 体积；30 天窗口原样保存。
            var toStore = (readAllHistory() || FORCE_ALL) ? trimHistoryUsers(merged, ALL_HISTORY_MAX_USERS) : merged;
            window.__dcHistory = toStore;   // 内存一份：localStorage 装不下时也照常画图
            if (toStore.length) writeHistory(toStore);

            // key→id 映射：让本页自己采的样本用服务端那套 id，历史与新点才能接上同一个人
            if (d.keys && d.keys.map) {
                try { localStorage.setItem(KEYS_KEY, JSON.stringify(d.keys)); } catch (e) {}
            }

            // id→用户名：用于显示/判断是否匿名（匿名记录只保留当前 UTC 日）
            applyNames(d.names);

            // profile→id：上游 profile 是稳定的用户 id，改名和 key 每日轮换都不变。
            // 合并写入（服务端优先），实名用户靠它跨天接续。
            if (d.profiles && typeof d.profiles === 'object') {
                var pmMerge = {};
                try {
                    var pmOld = JSON.parse(localStorage.getItem(PROFILES_KEY) || '{}');
                    if (pmOld && typeof pmOld === 'object') pmMerge = pmOld;
                } catch (e) {}
                for (var pk in d.profiles) pmMerge[pk] = d.profiles[pk];
                try { localStorage.setItem(PROFILES_KEY, JSON.stringify(pmMerge)); } catch (e) {}
            }

            // 默认用户选人器：最新快照 id + 三榜实际名次/积分 + WFSim 贡献者段位。
            installViewerRows(d);

            paintBoard(d.top);
            applyLocalUi(d.meta && d.meta.local);
            // dc: 记录点默认值不再跟随服务端（见 applyServerLeftMarks）。
            applyServerLogLine(d.logline);
            lastMeta = d.meta;
            renderStatus(d.meta, merged.length);
            return merged.length;
            });
        });
    }

    // ---------------------------------------------------------------- 记录点（左界）共享
    // 本机用户调的记录点会 POST 到服务端；其他访客首屏从 /api/bootstrap 拿到当默认值。
    // 只填「本地还没有的那几格」，不覆盖访客自己设过的。

    function readLocalMarks() {
        try {
            var o = JSON.parse(localStorage.getItem(LEFT_MARK_KEY) || 'null');
            if (o && o.marks && typeof o.marks === 'object') return o.marks;
        } catch (e) {}
        return {};
    }

    /// 记录点（时间轴左界）只用本机存档，不再跟随服务端下发的默认值：
    /// 网站管理员设过的记录点不应该变成访客的默认视图。保留函数以免遗漏调用点。
    function applyServerLeftMarks(marks) {
        return;
        var local = readLocalMarks();
        var changed = false;
        for (var k in marks) {
            if (!(k in local) && typeof marks[k] === 'number' && marks[k] > 0) {
                local[k] = marks[k];
                changed = true;
            }
        }
        if (!changed) return;
        try { localStorage.setItem(LEFT_MARK_KEY, JSON.stringify({ v: 2, marks: local })); } catch (e) {}
    }

    // 纵轴分界：和记录点一样由服务端下发，本地没设过的访客直接跟随网站
    function applyServerLogLine(v) {
        if (typeof v !== 'number' || !isFinite(v) || v < 0) return;
        try {
            if (localStorage.getItem(LOG_LINE_KEY) != null) return;   // 自己设过就以自己的为准
            localStorage.setItem(LOG_LINE_KEY, String(v));
        } catch (e) {}
    }

    /** 本机在「数据 ▾」里改分界时调用：先写服务端再刷新页面 */
    window.__dcPushLogLine = function (v) {
        var done = function () { location.reload(); };
        if (!isLocal) { done(); return; }
        fetchJson('/api/logline', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: Number(v) }),
            timeout: 5000
        }).then(done, done);
    };

    var lastPushedMarks = '';
    function pushLeftMarks(force) {
        if (!isLocal) return;
        var local = readLocalMarks();
        if (!Object.keys(local).length) return;   // 空的别推，免得把服务端那份冲掉
        var sig = JSON.stringify(local);
        if (!force && sig === lastPushedMarks) return;
        lastPushedMarks = sig;
        fetchJson('/api/leftmarks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ marks: local }),
            timeout: 8000
        }).then(function (r) {
            if (r.ok) console.log('[dc] 记录点已同步到服务端：' + Object.keys(local).length + ' 条');
        }).catch(function () {});
    }

    /** 面板页脚「记录点」按钮是本机操作：点完把本地那份表推给服务端（延迟一拍等脚本写完 localStorage） */
    function watchLeftMarks() {
        document.addEventListener('click', function (ev) {
            var t = ev.target;
            if (!t || !t.closest) return;
            var p = t.closest('#wfsim-hist-panel');
            if (!p) return;
            if (!/记录点/.test(t.textContent || '')) return;
            setTimeout(function () { pushLeftMarks(true); }, 220);
        }, true);
        // 兜底：本机访问时每 5 分钟对一次（右键清除等非点击路径也能同步）
        setInterval(function () { pushLeftMarks(false); }, 5 * 60 * 1000);
    }


    // 面板沿用 wfsim.app 的浮动窗口命名与配色变量（.jump / .jump-head / .jump-x /
    // .jump-body / .jump-grip / .seg / .on），类名跟主站一致，将来要并进主站时
    // 这套样式可以直接搬过去。
    var PANEL_CSS = [
        // 和主站 .jump-panel 同一个思路：尺寸由 CSS 兜住视口上限，脚本里那套自适应才不会互相打架
        // ⚠ 这一条必须自带结尾的 }：少写会把这些声明并进上一条规则里当嵌套（CSS Nesting），
        //   max-width/max-height 就整条失效（手机上会撑出屏幕）。
        '#wfsim-hist-panel.jump{background:var(--surface,#171a21)!important;',
        'max-width:calc(100vw - 16px)!important;max-height:calc(100vh - 16px)!important;',
        'border:1px solid var(--line,rgba(255,255,255,.09))!important;border-radius:14px!important;',
        'box-shadow:0 20px 56px rgba(0,0,0,.5)!important;color:var(--text,#f2f4f8)!important;',
        'overflow:hidden!important;font:13px/1.5 system-ui,"Segoe UI",sans-serif!important}',

        '#wfsim-hist-panel .jump-head{background:var(--panel3,#12151b)!important;',
        'border-bottom:1px solid var(--line,rgba(255,255,255,.09))!important;',
        'padding:7px 8px 7px 12px!important;gap:6px!important;cursor:grab!important}',
        '#wfsim-hist-panel .jump-head:active{cursor:grabbing!important}',
        '#wfsim-hist-panel .jump-x{background:none!important;border:0!important;',
        'color:var(--muted,#6b7280)!important;padding:4px 7px!important;border-radius:6px!important;',
        'font:inherit!important;font-size:12px!important;line-height:1!important;cursor:pointer!important}',
        '#wfsim-hist-panel .jump-x:hover{background:var(--panel2,#1e222b)!important;color:var(--text,#f2f4f8)!important}',

        '#wfsim-hist-panel .jump-body{max-height:none!important;overflow:visible!important;',
        'padding:10px 12px 8px!important}',
        '#wfsim-hist-panel .jump-grip{opacity:.5}',
        '#wfsim-hist-panel .jump-grip:hover{opacity:1}',

        '#wfsim-hist-panel-topnames,#wfsim-hist-panel-diff,#wfsim-hist-panel-legend,',
        '#wfsim-hist-panel-range,#wfsim-hist-panel-pickrow,#wfsim-hist-panel-statstext{',
        'color:var(--text-2,#a6adbb)!important}',
        '#wfsim-hist-panel-head{color:var(--text,#f2f4f8)!important}',
        '#wfsim-hist-panel b{color:var(--text,#f2f4f8)!important;font-weight:600}',

        // 「数据 ▾」菜单：主站浮动卡片的观感；本机额外两项
        '#wfsim-hist-panel-remarkhead{background:var(--panel2,#1e222b)!important;',
        'border:1px solid var(--line,rgba(255,255,255,.09))!important;border-radius:8px!important;',
        'color:var(--text-2,#a6adbb)!important;padding:2px 8px!important}',
        '#wfsim-hist-panel-datamenu{background:var(--surface,#171a21)!important;',
        'border:1px solid var(--line,rgba(255,255,255,.09))!important;border-radius:10px!important;',
        'box-shadow:0 12px 32px rgba(0,0,0,.45)!important;padding:5px!important;min-width:168px!important;',
        'width:max-content!important;max-width:min(360px,86vw)!important}',
        '.wfsim-hist-panel-mi{color:var(--text-2,#a6adbb)!important;border-radius:7px!important;',
        'white-space:nowrap!important;padding:6px 10px!important}',
        '.wfsim-hist-panel-mi:hover{background:var(--panel2,#1e222b)!important;color:var(--text,#f2f4f8)!important}',
        '[data-mi="bust"],[data-mi="import"],[data-mi="export"]{display:none!important}',
        // dc: 加速豁免功能已隐藏（脚本里默认所有人豁免），菜单项对所有人都不出
        '[data-mi="exempt"],[data-mi="tiers"],[id$="-exemptpanel"]{display:none!important}',
        'html.is-local [data-mi="tiers"]{display:block!important}',
        // dc: 增速图纵轴分界（线性/对数）——只在本机访问时露出来，远程访客看不到
        '[data-mi="logline"]{display:none!important}',
        'html.is-local [data-mi="logline"]{display:block!important}',

        // 页脚：快照计数不显示；菜单在左下、记录点/心电图视角在右下；图像平滑滑块靠左顶到菜单旁，状态小字靠右顶到右侧按钮旁。
        '#wfsim-hist-panel-count{display:none!important}',
        '#dc-panel-meta{color:var(--muted,#6b7280)!important;font-size:11px!important;',
        'font-variant-numeric:tabular-nums!important;white-space:nowrap!important;overflow:hidden!important;',
        'text-overflow:ellipsis!important;flex:0 1 auto!important;min-width:0!important;margin-left:auto!important;',
        'line-height:21px!important;text-align:right!important}',
        '#wfsim-hist-panel .dc-foot > span:last-child > button:nth-child(-n+2){display:none!important}',
        '#wfsim-hist-panel .dc-foot > span:last-child > button{background:var(--panel2,#1e222b)!important;',
        'border:1px solid var(--line,rgba(255,255,255,.09))!important;border-radius:8px!important;',
        'color:var(--text-2,#a6adbb)!important;padding:3px 9px!important}',
        '#wfsim-hist-panel .dc-foot > span:last-child > button:hover{background:var(--panel3,#12151b)!important;color:var(--text,#f2f4f8)!important}',
        '#wfsim-hist-panel input[type=range]{accent-color:var(--accent,#4a9eff)!important}',

        // 弹窗（加速豁免 / 采样间隔）跟浮动卡片同一套皮
        '#wfsim-hist-panel-rdlg,#wfsim-hist-panel-xdlg,#wfsim-hist-panel-tdlg,#wfsim-hist-panel-importdlg{',
        'border-radius:12px!important;box-shadow:0 20px 56px rgba(0,0,0,.5)!important;',
        'font:13px/1.5 system-ui,"Segoe UI",sans-serif!important}',
        '#wfsim-hist-panel-rdlg input,#wfsim-hist-panel-xdlg input,#wfsim-hist-panel-tdlg input{',
        'border-radius:8px!important}',

        // 触摸拖拽的元件要禁用浏览器默认手势，否则手指一动就被当成滚动页面
        // （配合 vendor 脚本里的「触屏 → 鼠标事件」桥接补丁）
        '#wfsim-hist-panel-track,#wfsim-hist-panel-sel,#wfsim-hist-panel-hL,#wfsim-hist-panel-hR,',
        '#wfsim-hist-panel-disttrack,#wfsim-hist-panel-distsel,#wfsim-hist-panel-disthL,',
        '#wfsim-hist-panel-disthR,#wfsim-hist-panel-grip{',
        'touch-action:none!important}',

        // 窄屏（手机）：标题栏的 tab 会换行成两三行、把图表挤没；这里整体收紧一档，
        // 并让内容区可以纵向滚动 —— 宁可滚，也别把下半截（时间轴、记录点、图像平滑）裁掉。
        '@media (max-width:900px), (max-height:520px){',
        '#wfsim-hist-panel .jump-head{padding:5px 6px!important;gap:4px!important;font-size:11px!important}',
        // 手机：模式（8 个视图）第一行、榜单（周/月/总）第二行，两行都横向可滑
        '#wfsim-hist-panel-bar{display:flex!important;flex-direction:column!important;align-items:stretch!important;',
        'flex-wrap:nowrap!important;overflow:visible!important;gap:3px!important;',
        'padding:6px 8px!important;touch-action:pan-x!important}',
        // 行内那个 flex:1 的撑开占位去掉，否则榜单那组会被推到看不见的地方
        '#wfsim-hist-panel-bar > span[style*="flex:1"]{display:none!important}',
        '#wfsim-hist-panel-bar .module-tabs{flex-wrap:nowrap!important;overflow-x:auto!important;',
        'overflow-y:hidden!important;flex:0 0 auto!important;max-width:100%!important;scrollbar-width:none!important;',
        'touch-action:pan-x!important;-webkit-overflow-scrolling:touch!important}',
        '#wfsim-hist-panel-bar .module-tabs::-webkit-scrollbar{display:none!important}',
        '#wfsim-hist-panel-bar .module-tabs > button{flex:0 0 auto!important;white-space:nowrap!important}',
        // 榜单那组独占第二行
        '#wfsim-hist-panel-scopebox{flex:0 0 100%!important;max-width:100%!important}',
        // 面板常驻，关闭键没用了；右下角拉大小在手机上也没意义
        '#wfsim-hist-panel-x{display:none!important}',
        '#wfsim-hist-panel-grip{display:none!important}',
        // 字号缩一档，8 个模式按钮正好排成一行
        '#wfsim-hist-panel .wfsim-tab,#wfsim-hist-panel .seg{padding:1px 5px!important;font-size:10px!important}',
        // 图例（用户颜色）压成一行横向滚动，别占两行把图挤小
        '#wfsim-hist-panel-legend{flex-wrap:nowrap!important;overflow-x:auto!important;overflow-y:hidden!important;',
        'max-height:none!important;white-space:nowrap!important;gap:10px!important;padding-bottom:1px!important;',
        'scrollbar-width:none!important}',
        '#wfsim-hist-panel-legend::-webkit-scrollbar{display:none!important}',
        '#wfsim-hist-panel-body{padding:6px 8px!important}',
        '#wfsim-hist-panel .jump-body{padding:6px 8px 6px!important;overflow-y:auto!important;',
        'overscroll-behavior:contain!important;-webkit-overflow-scrolling:touch!important}',
        '#wfsim-hist-panel-wrap{min-height:150px!important}',
        '#wfsim-hist-panel-from,#wfsim-hist-panel-to{width:72px!important}',
        '#wfsim-hist-panel-legend{font-size:11px!important}',
        '#dc-panel-meta{font-size:10px!important}',
        '#wfsim-hist-panel .jump-grip{width:22px!important;height:22px!important}',
        // 页脚一行在手机上放不下（滑块组 200 + 小字 + 记录点按钮），让小字单独占一行、按钮换到下一行
        // 名次快捷按钮是 3 行 × 5 个（手机上占 300 多像素高），改成一行横向滚动，把高度留给图
        // display 也要 !important：脚本切换视图时会内联写 display:block 把 flex 顶掉
        // 名次快捷按钮的祖先都是按内容收缩的，撑满宽度才能显示更多按钮
        '#wfsim-hist-panel-body div:has(#wfsim-hist-panel-tribox){width:100%!important;min-width:0!important}',
        '#wfsim-hist-panel-tribox{display:flex!important;flex-flow:row!important;flex-wrap:nowrap!important;',
        'align-items:center!important;justify-content:flex-start!important;overflow-x:auto!important;',
        'width:100%!important;max-width:100%!important;padding-bottom:2px!important;scrollbar-width:none!important}',
        '#wfsim-hist-panel-tribox::-webkit-scrollbar{display:none!important}',
        '#wfsim-hist-panel-tribox > div{display:contents!important}',
        '#wfsim-hist-panel [data-mi="import"],#wfsim-hist-panel [data-mi="export"]{display:none!important}',
        '#wfsim-hist-panel-tribox button{flex:0 0 38px!important;width:38px!important;min-width:38px!important;max-width:38px!important;box-sizing:border-box!important;text-align:center!important;overflow:hidden!important;',
        'white-space:nowrap!important;padding:2px 0!important}',
        '}',
        // 窄屏底栏分两排：第一排从左到右是菜单、图像平滑滑块、记录点/视角，滑块紧跟菜单；状态小字整行靠右排在第二排。
        '@media (max-width:700px){',
        '#wfsim-hist-panel .dc-foot{flex-wrap:wrap!important;justify-content:flex-start!important;column-gap:8px!important;row-gap:6px!important}',
        '#wfsim-hist-panel .dc-foot > span:last-child{margin-left:auto!important}',
        '#wfsim-hist-panel-readcenter{display:contents!important}',
        '#dc-panel-meta{flex:1 1 100%!important;white-space:normal!important;order:2!important;text-overflow:clip!important;line-height:1.5!important}',
        '#wfsim-hist-panel-slider-read-state{display:none!important}',
        '}',
        // 特别窄的手机（约 360px 及以下）：缩短滑块轨道，让菜单、图像平滑和右侧按钮仍能排在同一排。
        '@media (max-width:380px){',
        '#wfsim-hist-panel-slider-read-input{width:60px!important}',
        '}',
        // 手机横屏：模式与榜单排成一行，右侧放一键全屏；纵向不再占两行高度。
        '@media (orientation:landscape) and (max-height:520px){',
        '#wfsim-hist-panel-bar{flex-direction:row!important;align-items:center!important;flex-wrap:nowrap!important;',
        'overflow-x:auto!important;overflow-y:hidden!important;scrollbar-width:none!important}',
        '#wfsim-hist-panel-bar::-webkit-scrollbar{display:none!important}',
        '#wfsim-hist-panel-bar .module-tabs{flex:1 1 auto!important;min-width:0!important}',
        '#wfsim-hist-panel-scopebox{flex:0 0 auto!important;max-width:none!important}',
        '#dc-panel-fs{display:inline-flex!important;margin-left:auto!important;flex:0 0 auto!important}',
        '}',
        // 一键全屏按钮：只在窄屏/矮屏出现，桌面端保持原样。
        '#dc-panel-fs{display:none;align-items:center;gap:4px;background:transparent;border:1px solid var(--line,#2c323d);',
        'color:var(--text-2,#a6adbb);border-radius:8px;padding:2px 8px;font:inherit;font-size:11px;line-height:1.5;cursor:pointer;white-space:nowrap}',
        '#dc-panel-fs:hover{background:var(--panel3,#081120);color:var(--text,#e8eaee)}',
        '@media (orientation:landscape) and (max-height:520px){#dc-panel-fs{display:inline-flex!important}}',
        '#dc-panel-fs-hint{display:none}',
        // 长期历史模式：两个名次下拉框置灰（范围锁定），旁边给退出按钮
        '.dc-allhist-lock .dc-rpbtn{opacity:.45;pointer-events:none}',
        '#dc-exit-allhist{display:inline-flex;align-items:center;gap:4px;margin-left:8px;background:transparent;border:1px solid var(--line,#2c323d);',
        'color:var(--text-2,#a6adbb);border-radius:8px;padding:2px 8px;font:inherit;font-size:11px;line-height:1.5;cursor:pointer;white-space:nowrap}',
        '#dc-exit-allhist:hover{border-color:var(--accent,#4a9eff);color:var(--text,#e8eaee)}',
        // 菜单呼吸引导：从未点过菜单功能时缓慢亮暗；系统减少动态效果时关掉
        '@keyframes dcMenuBreath{0%,100%{opacity:.55}50%{opacity:1}}',
        '#wfsim-hist-panel-remarkhead.dc-menu-breath{animation:dcMenuBreath 2.4s ease-in-out infinite}',
        '@media (prefers-reduced-motion:reduce){#wfsim-hist-panel-remarkhead.dc-menu-breath{animation:none}}',
        // 手机横屏（高度只有 390 左右）：把「名次快捷按钮」「图例留白」这些省掉，把高度让给图
        '@media (max-height:470px){',
        '#wfsim-hist-panel-tribox{display:none!important}',
        '#wfsim-hist-panel .jump-body{padding:4px 8px!important}',
        '#wfsim-hist-panel-legend{max-height:18px!important}',
        '#wfsim-hist-panel .jump-head{padding:3px 6px!important}',
        '}'
    ].join('');

    // dc: 顶栏收进面板「菜单」后的覆盖样式
    var EXTRA_CSS = [
        '.topbar{display:none!important}',
        '#wfsim-hist-panel-datamenu{max-height:min(72vh,540px);overflow-y:auto;scrollbar-width:thin}',
        '#wfsim-hist-panel-datamenu::-webkit-scrollbar{width:8px}',
        '#wfsim-hist-panel-datamenu::-webkit-scrollbar-thumb{background:var(--line-strong,#2c323d);border-radius:4px}',
        '[data-mi="import"],[data-mi="export"]{display:block!important}',
        'html:not(.is-local) [data-mi="import"]{display:none!important}',
        'html:not(.is-local) [data-mi="clear"]{display:none!important}',
        // dc: 关于卡片改为居中浮层（定位与高度见 index.html 的 #hint.show），这里不再用 !important 顶到右上角
        '#wfsim-hist-panel-head{display:none!important}',
        // 面板已经常驻在页面里，关闭键没有意义（关了整页就空了）
        '#wfsim-hist-panel-x{display:none!important}',
        // 顶部旧行：默认查看提示与当前榜单名单都已移进更清楚的图例/控件里，不再显示。
        '#wfsim-hist-panel-viewer,#wfsim-hist-panel-topnames{display:none!important}',
        '[data-mi="import"],[data-mi="export"]{display:none!important}',
        // 手机竖屏：面板菜单改成右侧栏；横屏时不占额外高度。
        '@media (max-width:700px){#wfsim-hist-panel-datamenu{position:fixed!important;left:auto!important;right:0!important;top:0!important;bottom:0!important;width:min(280px,82vw)!important;min-width:0!important;max-width:none!important;max-height:none!important;border-radius:0!important;border:0!important;border-left:1px solid var(--line-strong,#2c323d)!important;padding:14px 10px!important;box-shadow:-14px 0 40px rgba(0,0,0,.5)!important}#wfsim-hist-panel-datamenu .wfsim-hist-panel-mi{padding:10px 12px!important;font-size:12.5px!important}}'
    ].join('\n');

    var VIEWER_CSS = [
        '#dc-viewer-dialog{position:fixed;inset:0;z-index:200000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(8,10,14,.72);backdrop-filter:blur(4px)}',
        '#dc-viewer-dialog[hidden]{display:none}',
        '#dc-viewer-dialog *{box-sizing:border-box}',
        '.dcv-card{width:min(720px,100%);max-height:min(820px,calc(100vh - 32px));display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--line-strong,#303846);border-radius:16px;background:var(--panel3,#12151b);color:var(--text,#e8eaee);box-shadow:0 26px 80px rgba(0,0,0,.62);font:13px/1.55 system-ui,"Segoe UI",sans-serif}',
        '.dcv-head{display:flex;align-items:flex-start;gap:12px;padding:18px 22px 8px;flex:0 0 auto}',
        '.dcv-head h2{margin:0 0 4px;font-size:18px;line-height:1.35;color:var(--text,#f2f4f8)}',
        '.dcv-sub{margin:0;color:var(--text-2,#a6adbb);font-size:12px}',
        '.dcv-x{margin-left:auto;flex:none;padding:2px 9px;border:0;border-radius:8px;background:transparent;color:var(--muted,#8b93a3);font-size:20px;line-height:1.2;font-family:inherit;cursor:pointer}',
        '.dcv-x:hover{background:var(--panel2,#1e222b);color:var(--text,#fff)}',
        '.dcv-notice{margin:4px 22px 8px;padding:8px 11px;border:1px solid rgba(232,195,122,.3);border-radius:9px;background:rgba(232,195,122,.08);color:var(--gold,#e8c37a);font-size:12px;display:none;flex:0 0 auto}',
        '.dcv-look{padding:8px 22px 3px;flex:0 0 auto}',
        '.dcv-look label{display:block;margin-bottom:5px;color:var(--text-2,#a6adbb);font-size:12px}',
        '#dc-viewer-search{width:100%;padding:10px 12px;border:1px solid var(--line-strong,#303846);border-radius:10px;background:var(--panel2,#1e222b);color:var(--text,#e8eaee);font:14px system-ui,sans-serif;outline:none}',
        '#dc-viewer-search:focus{border-color:var(--accent,#4a9eff);box-shadow:0 0 0 3px rgba(74,158,255,.13)}',
        '.dcv-count{padding:6px 22px 4px;color:var(--muted,#8b93a3);font-size:11px;min-height:24px;flex:0 0 auto}',
        '#dc-viewer-results{flex:1 1 auto;overflow-y:auto;margin:0 12px;padding:2px 6px 6px;scrollbar-width:thin;min-height:120px}',
        '.dcv-row{display:grid;grid-template-columns:62px minmax(0,1fr);gap:11px;align-items:center;width:100%;margin:4px 0;padding:10px;border:1px solid var(--line,#262c36);border-radius:11px;background:var(--surface,#171a21);color:var(--text,#e8eaee);text-align:left;cursor:pointer;font:inherit}',
        '.dcv-row:hover,.dcv-row:focus-visible{border-color:var(--accent,#4a9eff);background:var(--panel2,#1e222b);outline:none}',
        '.dcv-row[data-current="1"]{border-color:var(--accent,#4a9eff);box-shadow:inset 0 0 0 1px var(--accent,#4a9eff)}',
        '.dcv-badge{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:46px;padding:4px 2px;border:1px solid rgba(74,158,255,.28);border-radius:9px;background:rgba(74,158,255,.08)}',
        '.dcv-badge small{font-size:9px;letter-spacing:.06em;color:var(--muted,#8b93a3)}',
        '.dcv-badge b{font-size:21px;line-height:1.18;color:var(--accent,#4a9eff);font-variant-numeric:tabular-nums}',
        '.dcv-who{display:flex;align-items:baseline;gap:8px;min-width:0;margin-bottom:6px}',
        '.dcv-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:650;color:var(--text,#f2f4f8)}',
        '.dcv-current{margin-left:auto;flex:none;padding:1px 6px;border-radius:99px;background:rgba(74,158,255,.15);color:var(--accent,#4a9eff);font-size:10px}',
        '.dcv-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}',
        '.dcv-metric{min-width:0;padding:4px 7px;border-radius:6px;background:rgba(255,255,255,.035)}',
        '.dcv-metric small{display:block;font-size:10px;color:var(--muted,#8b93a3)}',
        '.dcv-metric b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-weight:600;color:var(--text,#e8eaee);font-variant-numeric:tabular-nums}',
        '.dcv-empty{padding:22px 10px;color:var(--muted,#8b93a3);text-align:center;font-size:12px}',
        '.dcv-hint{margin:2px 20px 10px;padding:9px 11px;border-radius:9px;background:rgba(255,255,255,.035);color:var(--text-2,#a6adbb);font-size:11.5px;line-height:1.65;flex:0 0 auto}',
        '.dcv-hint a{color:var(--accent,#4a9eff);text-decoration:none}',
        '.dcv-hint a:hover{text-decoration:underline}',
        '.dcv-hint b{color:var(--text,#e8eaee);font-weight:600}',
        '.dcv-foot{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 22px 16px;border-top:1px solid var(--line,#252a33);flex:0 0 auto}',
        '.dcv-foot button{padding:6px 12px;border-radius:8px;border:1px solid var(--line-strong,#303846);background:var(--panel2,#1e222b);color:var(--text-2,#a6adbb);font:12px system-ui,sans-serif;cursor:pointer}',
        '.dcv-foot button:hover{border-color:var(--accent,#4a9eff);color:var(--text,#f2f4f8)}',
        '.dcv-foot .dcv-logout{color:#efb0a6;border-color:rgba(239,176,166,.25)}',
        '.dcv-foot .dcv-esc{margin-left:auto}',
        '@media (max-width:620px){.dcv-head{padding:14px 14px 6px}.dcv-look{padding:6px 14px 2px}.dcv-count{padding:6px 14px 4px}#dc-viewer-results{margin:0 4px}.dcv-hint{margin:2px 12px 8px}.dcv-foot{padding:10px 14px 14px}.dcv-row{grid-template-columns:54px minmax(0,1fr);gap:8px;padding:8px}.dcv-metrics{gap:3px}.dcv-metric{padding:3px 4px}.dcv-metric b{font-size:10px}}'
    ].join('\n');

    function menuItem(key, label, handler, title) {
        var it = document.createElement('div');
        it.className = PANEL_ID + '-mi';
        it.setAttribute('data-dc-' + key, '1');
        if (key === 'clear') it.setAttribute('data-mi', 'clear');
        it.style.cssText = 'padding:4px 8px;border-radius:4px;cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;';
        it.textContent = label;
        if (title) it.title = title;
        it.addEventListener('click', handler);
        return it;
    }

    // ---------------------------------------------------------------- 默认查看的用户
    // 浏览器本地的默认查看偏好：不上传、不认证、不改 WFSim 账号。只记一个公开具名
    // 用户的稳定 id，由 vendor 用它把历史窗口居中。撤回/转匿名由最新快照的不存在来判断。

    function readViewerSession() {
        try {
            var raw = localStorage.getItem(VIEWER_KEY);
            if (raw == null) return null;
            var s = JSON.parse(raw);
            return (s && s.v === 1) ? s : null;
        } catch (e) { return null; }
    }
    function writeViewerSession(s) {
        try { localStorage.setItem(VIEWER_KEY, JSON.stringify(s)); return true; }
        catch (e) { return false; }
    }
    function viewerRank(v) {
        var n = Number(v);
        return (v != null && isFinite(n) && n > 0) ? n : null;
    }
    function viewerBadge(raw) {
        if (!raw || typeof raw !== 'object') return null;
        var rank = Number(raw.rank);
        if (!isFinite(rank) || rank <= 0) return null;
        var num = function (v) { var n = Number(v); return v == null || !isFinite(n) ? null : n; };
        return { rank: Math.round(rank), xp: num(raw.xp), xpAtRank: num(raw.xpAtRank != null ? raw.xpAtRank : raw.xp_at_rank), xpAtNext: num(raw.xpAtNext != null ? raw.xpAtNext : raw.xp_at_next) };
    }

    /** 只把最新快照里仍在公开具名的真实用户放进搜索结果；用 id 对齐三榜和工时。 */
    function installViewerRows(d) {
        var es = (d && Array.isArray(d.entries)) ? d.entries : [];
        // /api/bootstrap 的 top 是当前公开榜单的具名成员（含最新快照与小时账本公开成员），
        // 快照因历史压缩或本机临时失败时仍用它填满选人列表，避免弹窗显示“还没有公开用户名的用户数据”。
        var topList = (d && Array.isArray(d.top)) ? d.top : [];
        var last = es.length ? es[es.length - 1] : null;
        var names = (d && d.names) || {};
        var byId = {};
        if (last && Array.isArray(last.i)) {
            for (var k = 0; k < last.i.length; k++) {
                var rawId = last.i[k];
                if (rawId == null) continue;
                var id = Number(rawId);
                if (!isFinite(id)) continue;
                var nm = names[id] != null ? names[id] : names[String(id)];
                nm = String(nm == null ? '' : nm).trim();
                if (!nm || nm.indexOf('匿名') === 0) continue;
                byId[id] = {
                    id: id, name: nm,
                    pts: Number(last.p && last.p[k]) || 0,
                    week: Number(last.w && last.w[k]) || 0,
                    recent: Number(last.r && last.r[k]) || 0,
                    rankAll: viewerRank(last.ra && last.ra[k]),
                    rankWeek: viewerRank(last.rw && last.rw[k]),
                    rankRecent: viewerRank(last.rm && last.rm[k]),
                    contributorRank: null
                };
            }
        }
        if (!Object.keys(byId).length && topList.length) {
            for (var t = 0; t < topList.length; t++) {
                var tr = topList[t]; if (!tr || tr.id == null) continue;
                var tid = Number(tr.id); if (!isFinite(tid)) continue;
                var tn = String(tr.name == null ? '' : tr.name).trim();
                if (!tn || tn.indexOf('匿名') === 0) continue;
                byId[tid] = { id: tid, name: tn, pts: Number(tr.pts) || 0, week: Number(tr.week) || 0, recent: Number(tr.recent) || 0,
                    rankAll: viewerRank(tr.rankAll), rankWeek: viewerRank(tr.rankWeek), rankRecent: viewerRank(tr.rankRecent), contributorRank: viewerBadge(tr.contributorRank) };
            }
        }
        var memberList = (d && Array.isArray(d.members)) ? d.members : topList;
        if (memberList.length) {
            for (var j = 0; j < memberList.length; j++) {
                var m = memberList[j];
                if (!m || m.id == null) continue;
                var row = byId[Number(m.id)];
                if (!row) {
                    var mn0 = String(m.name == null ? '' : m.name).trim();
                    if (!mn0 || mn0.indexOf('匿名') === 0) continue;
                    row = byId[Number(m.id)] = { id: Number(m.id), name: mn0, pts: 0, week: 0, recent: 0, rankAll: viewerRank(m.rankAll), rankWeek: viewerRank(m.rankWeek), rankRecent: viewerRank(m.rankRecent), contributorRank: viewerBadge(m.contributorRank) };
                    continue;
                }
                var mn = String(m.name == null ? '' : m.name).trim();
                if (mn && mn.indexOf('匿名') !== 0) row.name = mn;
                if (m.pts != null) row.pts = Number(m.pts) || 0;
                if (m.week != null) row.week = Number(m.week) || 0;
                if (m.recent != null) row.recent = Number(m.recent) || 0;
                row.rankAll = viewerRank(m.rankAll) || row.rankAll;
                row.rankWeek = viewerRank(m.rankWeek) || row.rankWeek;
                row.rankRecent = viewerRank(m.rankRecent) || row.rankRecent;
                row.contributorRank = viewerBadge(m.contributorRank) || row.contributorRank;
            }
        }
        viewerRows = Object.keys(byId).map(function (id) { return byId[id]; });
        viewerRows.sort(function (a, b) {
            var ar = a.rankAll == null ? 1e9 : a.rankAll, br = b.rankAll == null ? 1e9 : b.rankAll;
            return ar - br || b.pts - a.pts || a.id - b.id;
        });
    }

    function latestSnapshotHasId(id) {
        if (id == null) return false;
        var h = readHistory();
        var last = h.length ? h[h.length - 1] : null;
        if (!last || !Array.isArray(last.i)) return false;
        for (var i = 0; i < last.i.length; i++) if (Number(last.i[i]) === Number(id)) return true;
        return false;
    }
    function viewerDisplayName(s) {
        if (!s) return '';
        for (var i = 0; i < viewerRows.length; i++) if (Number(viewerRows[i].id) === Number(s.id)) return viewerRows[i].name;
        return s.name || ('#' + s.id);
    }
    function viewerActiveSession() {
        var s = readViewerSession();
        return (s && s.skipped !== true && s.id != null) ? s : null;
    }
    function viewerFmtPoints(v) {
        var n = Number(v) || 0;
        try { return Math.round(n).toLocaleString('zh-CN'); }
        catch (e) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
    }
    function viewerFmtRank(rk) { return rk == null ? '未上榜' : ('第 ' + rk + ' 名'); }

    function updateViewerMenu() {
        var active = viewerActiveSession();
        var s = readViewerSession();
        var change = document.querySelector('[data-dc-viewer]');
        var out = document.querySelector('[data-dc-viewerlogout]');
        var sl = window.DCSelfLedger || null;
        var selfView = !!(sl && sl.isViewing());
        var selfItem = document.querySelector('[data-dc-self]');
        if (selfItem) {
            // 审读稿：单一标签，不随连接状态变化，也不带 tooltip
            selfItem.textContent = '数据解析与授权…';
            selfItem.title = '';
        }
        if (change) {
            var tip = '每次访问页面时，默认查看该用户附近5名用户的数据';
            if (selfView) {
                change.textContent = '默认查看：我的授权账本';
                change.title = tip;
            } else if (active) {
                change.textContent = '默认查看：' + viewerDisplayName(active);
                change.title = tip;
            } else if (s && s.revokedName) {
                change.textContent = '设置默认查看用户';
                change.title = '上次默认查看的 ' + s.revokedName + ' 已转为匿名或撤回公开';
            } else {
                change.textContent = '设置默认查看用户';
                change.title = tip;
            }
        }
        if (out) {
            out.style.display = active ? '' : 'none';
            out.title = active ? '取消本机的默认查看设置，不操作 WFSim 账号' : '';
        }
    }

    function buildViewerUi() {
        if (viewerUi) return viewerUi;
        var el = document.createElement('div');
        el.id = 'dc-viewer-dialog';
        el.hidden = true;
        el.innerHTML = [
            '<div class="dcv-card" role="dialog" aria-modal="true" aria-labelledby="dc-viewer-title" aria-describedby="dc-viewer-sub">',
            '  <div class="dcv-head"><div><h2 id="dc-viewer-title">设置默认查看的用户</h2>',
            '    <p class="dcv-sub" id="dc-viewer-sub">您可以根据用户名搜索<b>具名用户</b>（已在WFSim公开了用户名的用户）。选中后，涉及积分历史的功能将默认展示该用户及与其相邻的前后各 2 位公开了积分历史的用户。</p></div>',
            '    <button type="button" class="dcv-x" id="dc-viewer-close" aria-label="关闭选人弹窗">×</button></div>',
            '  <div class="dcv-notice" id="dc-viewer-notice" role="status"></div>',
            '  <div class="dcv-look"><label for="dc-viewer-search">搜索WFSim用户</label>',
            '    <input id="dc-viewer-search" type="search" autocomplete="off" spellcheck="false" placeholder="输入用户名"></div>',
            '  <div class="dcv-count" id="dc-viewer-count" role="status" aria-live="polite"></div>',
            '  <div id="dc-viewer-results" role="listbox" aria-label="公开用户名的贡献者搜索结果"></div>',
            '  <div class="dcv-hint">想让自己也能被搜到？可以在 <a href="https://wfsim.app/signup" target="_blank" rel="noopener noreferrer">WFSim 注册 / 登录</a>，再到 <a href="https://wfsim.app/account" target="_blank" rel="noopener noreferrer">账户设置</a>里公开用户名；或保持匿名，授权网页定期获取积分历史，并自由选择是否上传到网站、是否公开用户名。<br>',
            '    根据WFSim隐私要求，只有具名用户才会被本站自动记录积分历史。变更为匿名后，服务器将在下一次同步数据时（每10分钟）清除其所有数据。<br>',
            '    您可以将本功能理解为浏览器的模拟登录，不会登录或修改你的 WFSim 账号。</div>',
            '  <div class="dcv-foot"><button type="button" class="dcv-logout" id="dc-viewer-logout">清除默认查看</button>',
            '    <button type="button" class="dcv-esc" id="dc-viewer-skip">暂不选择</button></div>',
            '</div>'
        ].join('');
        document.body.appendChild(el);
        viewerUi = el;
        // dc: 弹窗只能点 × 关闭，点遮罩空白不再关闭（审读稿规范）。
        document.getElementById('dc-viewer-close').addEventListener('click', cancelViewerPicker);
        document.getElementById('dc-viewer-skip').addEventListener('click', cancelViewerPicker);
        document.getElementById('dc-viewer-logout').addEventListener('click', logoutViewerSession);
        document.getElementById('dc-viewer-search').addEventListener('input', function () { renderViewerResults(this.value); });
        document.getElementById('dc-viewer-results').addEventListener('click', function (e) {
            var btn = e.target && e.target.closest ? e.target.closest('button[data-viewer-id]') : null;
            if (btn) chooseViewerRow(Number(btn.getAttribute('data-viewer-id')));
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && viewerUi && !viewerUi.hidden) { e.preventDefault(); e.stopPropagation(); cancelViewerPicker(); }
        }, true);
        return el;
    }

    function viewerMetricHtml(label, rank, pts) {
        var rk = rank == null ? '未上榜' : ('第 ' + rank + ' 名');
        return '<div class="dcv-metric"><small>' + label + ' · ' + rk + '</small><b>' + viewerFmtPoints(pts) + ' 分</b></div>';
    }
    /** 当前图表面板选中的榜单（周/月/总），选人列表按它排序。 */
    function viewerScopeNow() {
        try {
            var el = document.querySelector('#wfsim-hist-panel #wfsim-hist-panel-scopebox .on[data-scope]');
            var s = el ? el.getAttribute('data-scope') : '';
            if (s === 'week' || s === 'month' || s === 'total') return s;
        } catch (e) {}
        return 'total';
    }
    function viewerSortByScope(list) {
        var sc = viewerScopeNow();
        var rk = sc === 'week' ? 'rankWeek' : (sc === 'month' ? 'rankRecent' : 'rankAll');
        var pk = sc === 'week' ? 'week' : (sc === 'month' ? 'recent' : 'pts');
        list.sort(function (a, b) {
            var ar = a[rk] == null ? 1e9 : a[rk], br = b[rk] == null ? 1e9 : b[rk];
            return ar - br || (b[pk] || 0) - (a[pk] || 0) || a.id - b.id;
        });
        return list;
    }
    function renderViewerResults(query) {
        if (!viewerUi) return;
        var box = document.getElementById('dc-viewer-results');
        var cnt = document.getElementById('dc-viewer-count');
        var q = String(query == null ? '' : query).trim();
        var needle = q.toLowerCase();
        var matches = viewerSortByScope(needle ? viewerRows.filter(function (r) { return r.name.toLowerCase().indexOf(needle) >= 0; }) : viewerRows.slice());
        if (!needle) matches = matches.slice(0, 8);
        if (!viewerRows.length) {
            cnt.textContent = '还没有公开用户名的用户数据';
            box.innerHTML = '<div class="dcv-empty">首次同步公开用户名单后，就可以在这里搜索选人。</div>';
            return;
        }
        if (!needle) {
            cnt.textContent = '共 ' + viewerRows.length + ' 位公开用户名的贡献者；输入用户名搜索，目前先列出当前榜单前 8 位。';
        } else {
            cnt.textContent = matches.length ? ('找到 ' + matches.length + ' 位匹配的用户' + (matches.length > 100 ? '，先显示前 100 位，请继续输入缩小范围。' : '。')) : ('没有找到用户名包含「' + q + '」的公开用户名用户。');
        }
        if (!matches.length) {
            box.innerHTML = '<div class="dcv-empty">' + (needle ? '换个关键词试试；也可以到 WFSim 注册并公开用户名。' : '') + '</div>';
            return;
        }
        var active = viewerActiveSession();
        var shown = matches.slice(0, 100);
        var html = '';
        for (var i = 0; i < shown.length; i++) {
            var r = shown[i];
            var cr = r.contributorRank;
            var tierTitle = cr ? ('贡献者段位 rank ' + cr.rank + (cr.xp == null ? '' : ' · 经验 ' + viewerFmtPoints(cr.xp))) : '这份数据没有提供贡献者段位 rank';
            var current = active && Number(active.id) === Number(r.id);
            html += '<button type="button" class="dcv-row" role="option" data-viewer-id="' + r.id + '"' +
                (current ? ' data-current="1" aria-selected="true"' : '') + ' title="设为默认查看：' + esc(r.name) + '">' +
                '<span class="dcv-badge" title="' + esc(tierTitle) + '"><small>段位</small><b>' + (cr ? esc(String(cr.rank)) : '—') + '</b></span>' +
                '<span><span class="dcv-who"><span class="dcv-name">' + esc(r.name) + '</span>' +
                (current ? '<span class="dcv-current">当前默认</span>' : '') + '</span>' +
                '<span class="dcv-metrics">' + viewerMetricHtml('总榜', r.rankAll, r.pts) + viewerMetricHtml('周榜', r.rankWeek, r.week) + viewerMetricHtml('月榜', r.rankRecent, r.recent) + '</span></span>' +
                '</button>';
        }
        box.innerHTML = html;
    }

    function openViewerPicker(opts) {
        opts = opts || {};
        buildViewerUi();
        var active = viewerActiveSession();
        var s = readViewerSession();
        var mode = opts.reason || (active ? 'change' : 'choose');
        // 审读稿：标题固定，不随场景变化
        var notice = document.getElementById('dc-viewer-notice');
        if (mode === 'revoked') {
            var old = opts.name || (s && s.revokedName) || '所选用户';
            notice.textContent = '「' + old + '」已不再公开用户名。站点从下一条快照起清除了此人的个人历史，这里的默认查看设置也已退出。你可以重新选一位，或先按排名浏览。';
            notice.style.display = 'block';
        } else {
            notice.textContent = '';
            notice.style.display = 'none';
        }
        document.getElementById('dc-viewer-logout').style.display = active ? '' : 'none';
        document.getElementById('dc-viewer-skip').textContent = '暂不选择';
        document.getElementById('dc-viewer-search').value = '';
        viewerUi.hidden = false;
        renderViewerResults('');
        setTimeout(function () {
            if (!viewerUi || viewerUi.hidden) return;
            var inp = document.getElementById('dc-viewer-search');
            if (inp) inp.focus();
        }, 30);
    }

    function closeViewerPickerUi() { if (viewerUi) viewerUi.hidden = true; }
    function cancelViewerPicker() {
        // 首次访问点了「暂不选择」、关闭、按 Esc 或点遮罩，都记下来，不每次刷新都追问。
        if (readViewerSession() === null) writeViewerSession({ v: 1, skipped: true });
        closeViewerPickerUi();
        updateViewerMenu();
    }
    function chooseViewerRow(id, quiet) {
        var row = null;
        for (var i = 0; i < viewerRows.length; i++) if (Number(viewerRows[i].id) === Number(id)) { row = viewerRows[i]; break; }
        if (!row) return false;
        if (!latestSnapshotHasId(row.id)) {
            if (!quiet) document.getElementById('dc-viewer-count').textContent = '这位用户已不在最新公开榜单，请刷新页面后再试。';
            return false;
        }
        var applied = window.__dcViewerApi ? window.__dcViewerApi.setViewer(row.id) : false;
        if (!applied) {
            if (!quiet) document.getElementById('dc-viewer-count').textContent = '暂时无法切换（图表还没准备好），请刷新页面后再试。';
            return false;
        }
        window.__dcViewer = { id: Number(row.id) };
        writeViewerSession({ v: 1, skipped: false, id: Number(row.id), name: row.name });
        if (window.DCSelfLedger && window.DCSelfLedger.isViewing()) window.DCSelfLedger.deactivateView();
        closeViewerPickerUi();
        updateViewerMenu();
        if (!quiet) toast('默认查看：' + row.name + ' · ' + viewerFmtRank(row.rankAll), 3000);
        return true;
    }
    // 审读稿：具名用户授权身份后静默设为默认查看——self-ledger 拿到 WFSim 用户名后调这里，由榜单名单找到本人
    window.__dcViewerAutoSet = {
        setByName: function (name) {
            var uname = String(name == null ? '' : name).trim();
            if (!uname) return false;
            for (var i = 0; i < viewerRows.length; i++) {
                if (viewerRows[i].name === uname) return chooseViewerRow(viewerRows[i].id, true);
            }
            return false;
        }
    };
    function logoutViewerSession() {
        var s = viewerActiveSession();
        if (!s) { toast('当前没有默认查看', 2000); closeViewerPickerUi(); return; }
        var oldName = viewerDisplayName(s);
        writeViewerSession({ v: 1, skipped: true });
        window.__dcViewer = null;
        if (window.__dcViewerApi) window.__dcViewerApi.clearViewer();
        closeViewerPickerUi();
        updateViewerMenu();
        toast('已清除默认查看：' + oldName + '；图表回到默认前 5 名。这里只是浏览器的模拟登录，不影响 WFSim 账号。', 3500);
    }
    function markViewerRevoked(s) {
        var oldName = viewerDisplayName(s);
        writeViewerSession({ v: 1, skipped: true, revokedName: oldName, revokedAt: Date.now() });
        window.__dcViewer = null;
        return oldName;
    }
    /** 下一条快照里没有这个 id（已转匿名/撤回公开）→ 清除本机默认查看设置并提示。 */
    function checkViewerInvalidation() {
        var s = viewerActiveSession();
        if (!s || latestSnapshotHasId(s.id)) return false;
        var oldName = markViewerRevoked(s);
        if (window.__dcViewerApi) window.__dcViewerApi.clearViewer();
        updateViewerMenu();
        // 正在看自己的私有授权账本时，后台默认查看设置失效不应打断本人视图。
        if (window.DCSelfLedger && window.DCSelfLedger.isViewing()) return true;
        setTimeout(function () { openViewerPicker({ reason: 'revoked', name: oldName }); }, 0);
        return true;
    }

    /** 顶栏那些按钮收进面板左下角菜单：弹层标题改成「菜单」，项插在最前面 */
    function injectMenuExtras() {
        var dm = $(PANEL_ID + '-datamenu');
        if (!dm || dm.querySelector('[data-dc-hint]')) return;
        var head = $(PANEL_ID + '-remarkhead');
        if (head) {
            for (var i = 0; i < head.childNodes.length; i++) {
                var nd = head.childNodes[i];
                if (nd.nodeType === 3 && nd.nodeValue && nd.nodeValue.indexOf('数据') >= 0) {
                    nd.nodeValue = nd.nodeValue.replace('数据', '菜单');
                    break;
                }
            }
            head.title = '面板菜单：默认用户 / 数据解析与授权 / 关于 / 下载脚本；★ 为仅本机访问可用的管理项';
        }
        var items = [
            menuItem('viewer', '设置默认查看用户', function () {
                openViewerPicker({ reason: viewerActiveSession() ? 'change' : 'choose' });
            }),
            menuItem('self', '数据解析与授权…', function () {
                var sl = window.DCSelfLedger;
                if (!sl) { toast('个人数据模块未加载，请强制刷新后再试', 3500); return; }
                if (sl.isConnected() && !sl.isViewing()) { sl.activateView(); updateViewerMenu(); return; }
                sl.openDialog({ reason: 'menu' });
            }),
            menuItem('hint', '关于Sim.DCStat', function () {
                var h = $('hint');
                if (h) h.classList.toggle('show');
            }),
            menuItem('script', '下载油猴脚本', function () {
                window.open('/download/wfsim-contrib-stats.user.js?v=1.0.96', '_blank');
            }, '该版本除向服务器获取历史数据外，用户端也可自行采集数据，当网站不稳定时可作为备用')
        ];
        for (var j = items.length - 1; j >= 0; j--) dm.insertBefore(items[j], dm.firstChild);
        // 砍掉导入/导出与清空服务端历史：普通访客与管理员都从菜单里看不见。
        Array.prototype.forEach.call(dm.querySelectorAll('[data-mi="import"],[data-mi="export"],[data-mi="clear"]'), function (n) { n.remove(); });
        // ★ 只标本机访问才出现的管理指令（来自 vendor 的采样间隔 / 纵轴分界）。
        Array.prototype.forEach.call(dm.querySelectorAll('[data-mi="tiers"],[data-mi="logline"]'), function (n) {
            if (n.getAttribute('data-dc-star') === '1') return;
            n.setAttribute('data-dc-star', '1');
            n.textContent = '★ ' + n.textContent;
            n.title = '★ 仅在本机访问（127.0.0.1 / localhost）时才开放的管理项';
        });
        // dc: ★ 项对远程访客是隐藏的，「★ 仅本机访问可用」也只在知道自己是谁之后再追加（原来对所有人生成，远程用户看到提示却找不到 ★ 项）
        if (isLocal && !dm.querySelector('[data-dc-starhint]')) {
            var starHint = document.createElement('div');
            starHint.setAttribute('data-dc-starhint', '1');
            starHint.style.cssText = 'padding:4px 10px 3px;color:var(--muted,#8b93a3);font-size:10px;white-space:nowrap';
            starHint.textContent = '★ 仅本机访问可用';
            dm.appendChild(starHint);
        }
        // dc: 菜单呼吸引导——从未点过任何菜单功能时，菜单按钮缓慢亮暗；第一次点击任意菜单项即停并记住
        if (!dm.getAttribute('data-dc-menuseen')) {
            dm.setAttribute('data-dc-menuseen', '1');
            dm.addEventListener('click', function () {
                try { localStorage.setItem(MENU_USED_KEY, '1'); } catch (e) {}
                syncMenuBreath();
            }, true);
        }
        syncMenuBreath();
        updateViewerMenu();
    }

    // 菜单按钮「呼吸」：只在从未用过菜单时亮暗；系统开启减少动态效果时不动画
    function syncMenuBreath() {
        var head = $(PANEL_ID + '-remarkhead');
        if (!head) return;
        var used = false;
        try { used = localStorage.getItem(MENU_USED_KEY) === '1'; } catch (e) {}
        head.classList.toggle('dc-menu-breath', !used);
    }

    // The vendor rebuilds the quick buttons with inline @media widths. Keep
    // all ten selection buttons equal regardless of their labels or viewport.
    function equalizeQuickButtons() {
        var box = document.getElementById(PANEL_ID + '-tribox'); if (!box) return;
        var rows = Array.from(box.querySelectorAll('button[data-pick-a][data-pick-b]')); if (!rows.length) return;
        var size = '38px';
        rows.forEach(function (button) { button.style.setProperty('width', size, 'important'); button.style.setProperty('min-width', size, 'important'); button.style.setProperty('max-width', size, 'important'); button.style.setProperty('flex', '0 0 ' + size, 'important'); button.style.setProperty('padding', '2px 0', 'important'); button.style.setProperty('text-align', 'center', 'important'); });
    }

    function injectPanelCss() {
        if (document.getElementById('dc-panel-css')) return;
        var st = document.createElement('style');
        st.id = 'dc-panel-css';
        st.textContent = PANEL_CSS + EXTRA_CSS + VIEWER_CSS;
        document.head.appendChild(st);
    }

    /** 窄屏/横屏时在面板顶栏右边加一个「全屏」按钮：浏览器全屏后图表能多出几十像素高度。 */
    function ensureFullscreenButton(bar) {
        if (!bar || bar.querySelector('#dc-panel-fs')) return;
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'dc-panel-fs';
        btn.className = 'wfsim-hb';
        btn.textContent = '⛶ 全屏';
        btn.title = '把浏览器切到全屏，图表能多显示一些高度（再点一次或按 Esc 退出）';
        btn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var doc = document;
            var el = doc.documentElement;
            if (doc.fullscreenElement || doc.webkitFullscreenElement) {
                (doc.exitFullscreen || doc.webkitExitFullscreen || function () {}).call(doc);
                return;
            }
            var req = el.requestFullscreen || el.webkitRequestFullscreen;
            if (!req) { toast('这个浏览器不支持网页全屏，可以用系统手势把浏览器横过来看。', 3200); return; }
            var p = req.call(el);
            if (p && p.catch) p.catch(function () { toast('浏览器拒绝了全屏请求，可以手动把浏览器切到全屏。', 3200); });
        });
        bar.appendChild(btn);
        document.addEventListener('fullscreenchange', function () {
            var on = !!document.fullscreenElement;
            btn.textContent = on ? '⛶ 退出全屏' : '⛶ 全屏';
        });
    }

    /** 给脚本生成的 DOM 挂上主站的类名（只加类，不改结构，脚本重绘也不会乱） */
    var quickObserver = new MutationObserver(equalizeQuickButtons);
    function decoratePanel() {
            var p = $(PANEL_ID);
            if (!p) return;
            p.classList.add('jump', 'open', 'jump-panel');
    
            var bar = $(PANEL_ID + '-bar');
            if (bar) {
                bar.classList.add('jump-head');
                var title = bar.firstElementChild;
                // 「积分变化图」这五个字顶栏已经有位置信息了，删掉重复标题
                if (title && title.tagName === 'SPAN' && /^\s*积分变化图\s*$/.test(title.textContent || '')) {
                    title.parentNode.removeChild(title);
                }
                var box = $(PANEL_ID + '-scopebox');
                var tabsBox = bar.children.length ? Array.prototype.slice.call(bar.children).filter(function (n) {
                    return n !== box && n.querySelector && n.querySelector('.wfsim-tab');
                }) : [];
                for (var i = 0; i < tabsBox.length; i++) tabsBox[i].classList.add('module-tabs');
                if (box) box.classList.add('module-tabs');
                ensureFullscreenButton(bar);
            }
    
            var body = $(PANEL_ID + '-body');
            if (body) body.classList.add('jump-body');
            var x = $(PANEL_ID + '-x');
            if (x) x.classList.add('jump-x');
            var grip = $(PANEL_ID + '-grip');
            if (grip) grip.classList.add('jump-grip');
    
            var tabs = p.querySelectorAll('.wfsim-tab');
            for (var j = 0; j < tabs.length; j++) tabs[j].classList.add('seg');
    
            // 菜单里那几条分隔线：导入/导出藏起来之后它们会留下一条空线
            var dm = $(PANEL_ID + '-datamenu');
            if (dm) {
                for (var k = 0; k < dm.children.length; k++) {
                    var c = dm.children[k];
                    if (c.tagName === 'DIV' && !c.classList.contains('wfsim-hist-panel-mi')) c.style.display = 'none';
                }
            }
            decorateDataMenu(lastMeta);
            injectMenuExtras();
            updateViewerMenu();
            // decoratePanel 会被反复调用；长期历史模式的锁与退出按钮在这里同步（decorateDataMenu 已存在时不会重跑）
            syncAllHistoryLock();
        quickObserver.disconnect();
        quickObserver.observe(p, { childList: true, subtree: true });
        equalizeQuickButtons();
    }

    // ---------------------------------------------------------------- 面板尺寸
    // 尺寸策略照主站那个浮动窗口（.jump / .jump-panel）：**只在第一次打开时铺一次**，
    // 之后位置和大小完全属于用户——脚本自己会把拖动/缩放结果写进 wfsim-hist-ui-v1。
    // 浏览器窗口变化时只保证「别超出视口、标题栏别跑出去」，绝不动用户调好的尺寸。
    // （之前那套「auto 自适应」会在拖动过程中重算并回写，所以一拖就弹回默认尺寸。）

    function applyGeom(g, persist) {
        var p = $(PANEL_ID);
        if (!p) return;
        p.style.left = g.left + 'px';
        p.style.top = g.top + 'px';
        p.style.width = g.w + 'px';
        p.style.height = g.h + 'px';
        if (persist !== false) {
            try { localStorage.setItem(UI_KEY, JSON.stringify({ left: g.left, top: g.top, w: g.w, h: g.h })); } catch (e) {}
        }
    }

    /** 只在「超出视口」时才收：缩到刚好放得下，并把位置拽回可视区；不会放大、不写回存储 */
    function viewportFit(r) {
        var vw = window.innerWidth, vh = window.innerHeight;
        // 下限跟着视口走（原来写死 480/300，手机上反而比屏幕还宽）
        // 上边界至少留出顶栏，否则手机上会把说明/刷新那排按钮盖住
        // 窄屏（手机竖屏/横屏）：始终铺满视口，旋转屏幕后也重新铺一次
        // （不然竖屏存的 924 高度带到横屏，图表下半截会被屏幕裁掉）
        if (vw <= 900 && !NO_CLAMP) {
            return { left: 4, top: 4, w: Math.max(240, vw - 8), h: Math.max(240, vh - 8) };
        }
        var minTop = NO_CLAMP ? 2 : TOP_BAR_H + 4;
        var maxW = Math.max(240, vw - 12), maxH = Math.max(200, vh - minTop - 4);
        var w = Math.min(r.w, maxW), h = Math.min(r.h, maxH);
        var top = Math.min(Math.max(minTop, r.top), Math.max(minTop, vh - h - 2));
        if (top + h > vh - 2) h = Math.max(200, vh - 2 - top);
        return {
            w: w,
            h: h,
            left: Math.min(Math.max(2, r.left), Math.max(2, vw - w - 2)),
            top: top
        };
    }

    // 窄屏/矮屏：模式一行、榜单独占第二行（CSS 里的 flex-basis 在部分环境被脚本内联样式压过，
    // 这里直接写内联样式兜底，横竖屏切换时也能立刻生效）
    function applyMobileBar() {
        var sc = $(PANEL_ID + '-scopebox');
        var bar = $(PANEL_ID + '-bar');
        if (!sc || !bar) return;
        var narrow = (window.innerWidth <= 900) || (window.innerHeight <= 520);
        var basis = narrow ? '100%' : '';
        if (sc.style.flexBasis !== basis) {
            sc.style.flexBasis = basis;
            sc.style.flexGrow = '0';
            sc.style.flexShrink = '0';
        }
        if (bar.style.flexDirection !== (narrow ? 'column' : '')) bar.style.flexDirection = narrow ? 'column' : '';
    }

    function clampPanelIntoView() {
        var p = $(PANEL_ID);
        if (!p) return;
        // 私有账本显示期间或用户主动关闭时，原面板是 display:none，量到的是 0×0。
        // 这不是用户尺寸：不能把它写回内联样式，否则返回公开榜单会只剩一圈边框。
        if (p.style.display === 'none' || p.getClientRects().length === 0) return;
        applyMobileBar();
        var r = p.getBoundingClientRect();
        if (!(r.width > 1 && r.height > 1)) return;
        var g = viewportFit({ left: r.left, top: r.top, w: r.width, h: r.height });
        if (Math.abs(g.w - r.width) > 1 || Math.abs(g.h - r.height) > 1 ||
            Math.abs(g.left - r.left) > 1 || Math.abs(g.top - r.top) > 1) {
            applyGeom(g, false);
            try { window.dispatchEvent(new Event('resize')); } catch (e) {}
        }
        if (/[?&]dbg=1/.test(location.search)) {
            var rr = p.getBoundingClientRect();
            var dbg = $('dc-dbg') || document.body.appendChild(document.createElement('div'));
            dbg.id = 'dc-dbg';
            dbg.style.display = 'none';
            dbg.textContent = JSON.stringify({
                vw: window.innerWidth, vh: window.innerHeight,
                panel: [Math.round(rr.left), Math.round(rr.top), Math.round(rr.width), Math.round(rr.height)]
            });
        }
    }

    function watchPanelGeometry() {
        // 真实视口变化才收一下；脚本自己派发的 resize 事件（画布重绘）也走这里，但没有尺寸变化就是空转
        var timer = null;
        window.addEventListener('resize', function () {
            clearTimeout(timer);
            timer = setTimeout(clampPanelIntoView, 160);
        });
    }

    function loadUserscript() {
        if (scriptLoaded) return;
        scriptLoaded = true;
        var s = document.createElement('script');
        s.src = VENDOR_SRC;
        s.async = false;
        s.onerror = function () { toast('脚本加载失败，请强制刷新（Ctrl+F5）', 5000); };
        s.onload = function () {
            decoratePanel();
            // 首次进入时如果存下来的几何放不进当前视口，收一下（不写回存储，换大屏还能还原）
            clampPanelIntoView();
            applyViewParam();
            renderPanelMeta(lastMeta, readHistory().length);
            // 脚本偶尔会把弹窗/菜单节点推迟建，隔一拍再补一次类名（幂等）
            setTimeout(decoratePanel, 600);
            // 视口尺寸可能晚一拍才定下来，补一次「只收不放」的检查
            setTimeout(clampPanelIntoView, 800);
            // 首次访问：弹「关于」卡片引导（审读稿），不再弹选人窗；选人窗只从菜单进。
            // 记下 skipped，只在第一次来时弹一次。
            if (viewerBootMode === 'self' && window.DCSelfLedger) {
                window.DCSelfLedger.activateView();
                updateViewerMenu();
            } else if (viewerBootMode === 'first') {
                var firstHint = $('hint');
                if (firstHint) firstHint.classList.add('show');
                if (readViewerSession() === null) writeViewerSession({ v: 1, skipped: true });
            } else if (viewerBootMode === 'revoked') {
                var rv = readViewerSession();
                openViewerPicker({ reason: 'revoked', name: rv && rv.revokedName });
            } else if (window.__dcViewer && window.__dcViewerApi) {
                window.__dcViewerApi.setViewer(window.__dcViewer.id);
                updateViewerMenu();
            }
            if (selfBootResult && selfBootResult.handled && !selfBootResult.ok && window.DCSelfLedger) {
                window.DCSelfLedger.openDialog({ notice: selfBootResult.error });
            }
            viewerBootMode = null;
        };
        document.body.appendChild(s);
    }

    /** 把 "24" / "7*24" / "1.5*24" 之类的写法换算成小时数，认不出来返回 0 */
    function parseHours(s) {
        if (!s) return 0;
        var t = String(s).trim().toLowerCase().replace(/h(ours)?$/, '').replace(/\s+/g, '');
        if (!/^[\d.*/]+$/.test(t)) return 0;
        var parts = t.split('*');
        var v = 1;
        for (var i = 0; i < parts.length; i++) {
            var n = parseFloat(parts[i]);
            if (!isFinite(n) || n <= 0) return 0;
            v *= n;
        }
        return isFinite(v) && v > 0 ? v : 0;
    }

    /** 像素容差（0~40 的百分数），没给返回 -1 表示「不改」 */
    function parsePct(s) {
        if (s == null || s === '') return -1;
        var v = parseFloat(String(s).replace(/[%％]$/, '').trim());
        if (!isFinite(v)) return -1;
        return Math.max(0, Math.min(40, Math.round(v)));
    }

    /** 调试用：?view=global&scope=week&range=1-6&span=7*24 直接设好视图（方便截图/排查） */
    function applyViewParam() {
        var q;
        try { q = new URLSearchParams(location.search); } catch (e) { return; }
        var view = q.get('view');
        var scope = q.get('scope');
        var range = q.get('range');
        var pick = q.get('pick');   // 高亮用户：名次或名字片段（积分分布 / 区间柱）
        var axis = q.get('axis');   // 坐标轴模式：log 对数 / linear 线性（积分分布 / 区间柱 / 活跃画像）
        var spanHours = parseHours(q.get('span'));
        // 像素容差（0~40，单位 %）：px-rate / px-ratio / px-global
        var ratePx = parsePct(q.get('px-rate'));
        var ratioPx = parsePct(q.get('px-ratio'));
        var globalPx = parsePct(q.get('px-global'));
        var wantHint = !!q.get('hint');
        var wantMenu = !!q.get('menu');
        // 「查看当前UTC日」心电图视图：utc=1 开，utc=0 关，缺省不传（不改变脚本当前状态）
        var utcRaw = q.get('utc');
        var utcDay = (utcRaw === '1' || utcRaw === 'true') ? true
            : ((utcRaw === '0' || utcRaw === 'false' || utcRaw === '') && utcRaw !== null ? false : null);
        if (!view && !scope && !range && !spanHours && !pick && !axis && ratePx < 0 && ratioPx < 0 && globalPx < 0 && !wantHint && !wantMenu && utcDay === null) return;
        var from = 0, to = 0;
        if (range) {
            var m = String(range).match(/^(\d+)\s*[-~到]\s*(\d+)$/);
            if (m) { from = parseInt(m[1], 10); to = parseInt(m[2], 10); }
        }
        setTimeout(function () {
            var panel = $('wfsim-hist-panel');
            var hasPx = ratePx >= 0 || ratioPx >= 0 || globalPx >= 0;
            if ((view || scope || from || to || spanHours || hasPx || utcDay !== null) && typeof window.__dcSetView === 'function') {
                window.__dcSetView({
                    view: view || null,
                    scope: scope || null,
                    from: from || null,
                    to: to || null,
                    spanHours: spanHours || 0,
                    pick: pick || null,
                    axis: (axis === 'log' || axis === 'linear') ? axis : null,
                    ratePx: ratePx >= 0 ? ratePx : null,
                    ratioPx: ratioPx >= 0 ? ratioPx : null,
                    globalPx: globalPx >= 0 ? globalPx : null,
                    utcDay: utcDay
                });
                // 脚本切视图是同步 render，但画布/图例还要一两帧才稳定，留个标记给截图侧等
                window.__dcViewApplied = {
                    view: view, scope: scope, from: from, to: to, spanHours: spanHours, pick: pick || null, axis: axis || null,
                    ratePx: ratePx, ratioPx: ratioPx, globalPx: globalPx, utcDay: utcDay, at: Date.now()
                };
            }
            if (wantHint) {
                var h = $('hint');
                if (h) h.classList.add('show');
            }
            if (wantMenu) {
                var rh = $(PANEL_ID + '-remarkhead');
                if (rh) rh.click();
            }
        }, 400);
    }

    function refreshMeta() {
        return fetchJson('/api/meta', { timeout: 8000 }).then(function (r) {
            if (!r.ok || !r.data || !r.data.ok) return;
            var prev = lastMeta;
            lastMeta = r.data;
            var n = readHistory().length;
            renderStatus(r.data, r.data.count != null ? r.data.count : n);
            applyLocalUi(r.data.local);
            // dc: 服务端有了新快照就拉下来重画（网页版不再让脚本自己采样，省 CPU）
            if (prev && (prev.count !== r.data.count || prev.last !== r.data.last || prev.historyRevision !== r.data.historyRevision)) syncHistoryFromServer();
        }).catch(function () {});
    }

    // ★ dc: 页面失焦/切到后台期间，浏览器会节流定时器；回来时先对 meta，变了就立刻拉历史重画。
    //   同时监听 visibilitychange（切标签/最小化）和 window blur/focus（切到别的窗口），
    //   两者不完全等价，合起来才覆盖“人离开页面”的所有常见情况。
    var awayMetaStamp = null;
    function metaStamp(meta) {
        return meta ? String(meta.count != null ? meta.count : '') + '|' + String(meta.last != null ? meta.last : '') + '|' + String(meta.historyRevision != null ? meta.historyRevision : '') : '';
    }
    function notePageAway() {
        if (awayMetaStamp == null) awayMetaStamp = metaStamp(lastMeta);
    }
    function refreshAfterAway() {
        if (awayMetaStamp == null) return;
        var before = awayMetaStamp;
        awayMetaStamp = null;
        fetchJson('/api/meta', { timeout: 8000 }).then(function (r) {
            if (!r.ok || !r.data || !r.data.ok) return;
            var prev = metaStamp(lastMeta);
            lastMeta = r.data;
            renderStatus(r.data, r.data.count != null ? r.data.count : readHistory().length);
            applyLocalUi(r.data.local);
            var now = metaStamp(r.data);
            if (now !== before || now !== prev) {
                // 有更新：拉历史并让 vendor 脚本重绘；顺手刷新当前榜单名字
                syncHistoryFromServer();
                refreshBoard();
            }
        }).catch(function () {});
    }

    /** 服务端采样模式：拉到最新历史写入本地，再让面板重绘 */
    function syncHistoryFromServer() {
        // 窗口要和首屏 /api/bootstrap 一致，否则「新增 N 条」会把窗口差算进去
        var histUrl = '/api/history' + ((readAllHistory() || FORCE_ALL) ? '?days=0' : '?days=' + BOOTSTRAP_DAYS);
        return fetchJson(histUrl, { timeout: 30000 }).then(function (r) {
            if (!r.ok || !r.data || !r.data.ok || !r.data.entries) return;
            var before = readHistory().length;
            var after = r.data.entries.length;
            var storeList = (readAllHistory() || FORCE_ALL) ? trimHistoryUsers(r.data.entries, ALL_HISTORY_MAX_USERS) : r.data.entries;
            window.__dcHistory = storeList;
            writeHistory(storeList);
            // 服务端已清掉转匿名者的行：下一条快照一到，默认查看设置立即失效，窗口回到前 5 名。
            checkViewerInvalidation();
            applyNames(r.data.names);
            if (r.data.profiles && typeof r.data.profiles === 'object') {
                var pmMerge2 = {};
                try {
                    var pmOld2 = JSON.parse(localStorage.getItem(PROFILES_KEY) || '{}');
                    if (pmOld2 && typeof pmOld2 === 'object') pmMerge2 = pmOld2;
                } catch (e) {}
                for (var pk2 in r.data.profiles) pmMerge2[pk2] = r.data.profiles[pk2];
                try { localStorage.setItem(PROFILES_KEY, JSON.stringify(pmMerge2)); } catch (e) {}
            }
            if (typeof window.__dcReload === 'function') window.__dcReload();
            if (lastMeta) renderStatus(lastMeta, after);
            // 只在新快照真的进来时提示一下，不再常驻显示「更新于 …」之外的状态文字
            if (after > before) {
                var n = after - before;
                toast('数据已更新 · 新增 ' + n + ' 条快照', 2400);
            }
        }).catch(function () {});
    }

    function refreshBoard() {
        return fetchJson('/api/contributors', { timeout: 15000 }).then(function (r) {
            if (!r.ok || !r.data || !r.data.rankings) return;
            var all = r.data.rankings.all || [];
            var top = [];
            for (var i = 0; i < all.length && i < 60; i++) {
                var c = all[i];
                if (!c || c.key == null) continue;
                top.push({
                    key: String(c.key),
                    name: (typeof c.name === 'string' && c.name.trim()) ? c.name : '',
                    pts: Number(c.points) || 0
                });
            }
            paintBoard(top);
        }).catch(function () {});
    }

    // ---------------------------------------------------------------- 按钮

    function download(name, text) {
        try {
            var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = name;
            document.body.appendChild(a);
            a.click();
            setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
            return true;
        } catch (e) { return false; }
    }

    function tsName() {
        var d = new Date();
        function p(n) { return (n < 10 ? '0' : '') + n; }
        return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
    }

    // 导出文件名用「数据起止日期」：web-export-20261028-20261127.json（同一天的只写一个日期）
    function rangeName(entries) {
        function ymd(t) {
            var d = new Date(t);
            function p(n) { return (n < 10 ? '0' : '') + n; }
            return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
        }
        var first = entries[0] && entries[0].t, last = entries[entries.length - 1] && entries[entries.length - 1].t;
        if (!first || !last) return tsName();
        var a = ymd(first), b = ymd(last);
        return a === b ? a : (a + '-' + b);
    }

    // 导出：服务端历史 → 与脚本 1.74 同款的 v2 外壳 {v,exported,history,names,keys?}
    function doExport() {
        toast('正在从服务器取历史…', 1200);
        fetchJson('/api/export', { timeout: 60000 }).then(function (r) {
            var d = r.data;
            if (!d || !Array.isArray(d.history) || !d.history.length) { toast('服务端还没有历史数据'); return; }
            var ok = download('web-export-' + rangeName(d.history) + '.json', JSON.stringify(d));
            var nName = d.names ? Object.keys(d.names).length : 0;
            var nKey = (d.keys && d.keys.map) ? Object.keys(d.keys.map).length : 0;
            toast(ok
                ? ('已导出 ' + d.history.length + ' 条，名字映射 ' + nName + ' 条，当日映射 ' + nKey + ' 条')
                : '导出失败', 3600);
        }).catch(function (e) { toast('导出失败：' + e.message, 4000); });
    }

    var IMPORT_DLG_ID = 'dc-import-dlg';

    function closeImportDialog() {
        var el = $(IMPORT_DLG_ID);
        if (!el) return;
        if (el._mask && el._mask.parentNode) el._mask.parentNode.removeChild(el._mask);
        if (el.parentNode) el.parentNode.removeChild(el);
    }

    function utcDay(t) { return new Date(t).toISOString().slice(0, 10); }

    /** 从导入文件里抽出两张附带表（与脚本 importExtras 同口径） */
    function importExtras(raw) {
        var out = { names: {}, keys: null };
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
        var nm = raw.names || raw.idNames || raw.nameMap;
        if (nm && typeof nm === 'object') {
            for (var k in nm) if (Object.prototype.hasOwnProperty.call(nm, k) && typeof nm[k] === 'string' && nm[k]) out.names[k] = nm[k];
        }
        var ks = raw.keys || raw.keyState;
        if (ks && typeof ks === 'object' && ks.map && typeof ks.map === 'object') {
            out.keys = { day: String(ks.day || ''), next: Number(ks.next) || 0, map: {} };
            for (var k2 in ks.map) if (Object.prototype.hasOwnProperty.call(ks.map, k2) && isFinite(Number(ks.map[k2]))) out.keys.map[k2] = Number(ks.map[k2]);
        }
        return out;
    }

    /** 统一成服务端认的信封：裸数组 / {history} / {h} / {entries} 都接 */
    function buildImportPayload(parsed, mode) {
        var base = null;
        if (Array.isArray(parsed)) base = { history: parsed };
        else if (parsed && typeof parsed === 'object') {
            base = {};
            for (var k in parsed) if (Object.prototype.hasOwnProperty.call(parsed, k)) base[k] = parsed[k];
            if (!Array.isArray(base.history)) {
                if (Array.isArray(base.h)) base.history = base.h;
                else if (Array.isArray(base.entries)) base.history = base.entries;
            }
        }
        if (!base || !Array.isArray(base.history)) return null;
        base.mode = mode;
        return base;
    }

    function postImport(payload) {
        toast('正在写入服务端…', 1600);
        fetchJson('/api/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            timeout: 180000
        }).then(function (r) {
            if (!r.ok || !r.data || !r.data.ok) {
                toast('导入失败：' + ((r.data && r.data.error) || ('HTTP ' + r.status)), 5000);
                return;
            }
            var d = r.data;
            var msg = (d.added != null ? (payload.mode === 'replace' ? '已覆盖为 ' + d.total + ' 条' : '已合并：新增 ' + d.added + ' 条，共 ' + d.total + ' 条') : '导入完成');
            if (d.namesMerged) msg += '，名字映射 +' + d.namesMerged;
            if (d.keysMerged) msg += '，当日映射 +' + d.keysMerged;
            if (d.keysSkipped) msg += '，当日映射已过期跳过';
            closeImportDialog();
            toast(msg, 4200);
            setTimeout(function () { location.reload(); }, 1600);
        }).catch(function (e) { toast('导入失败：' + e.message, 5000); });
    }

    function showImportDialog(parsed, list, fileName, fileSize) {
        closeImportDialog();
        var extras = importExtras(parsed);
        var cur = readHistory();
        var t0 = list[0].t, t1 = list[list.length - 1].t;
        var maxP = 0;
        for (var i = 0; i < list.length; i++) if (list[i] && list[i].p && list[i].p.length > maxP) maxP = list[i].p.length;
        var spanDays = (t1 - t0) / 86400000;
        var nName = Object.keys(extras.names).length;
        var nKey = extras.keys ? Object.keys(extras.keys.map).length : 0;
        var keyTxt;
        if (!nKey) keyTxt = '无';
        else if (extras.keys.day === utcDay(Date.now())) keyTxt = nKey + ' 条（今天，可合并）';
        else keyTxt = nKey + ' 条（' + (extras.keys.day || '未知日期') + '，已过期，跳过）';
        var rows = [
            ['文件', fileName + '（' + (fileSize / 1024).toFixed(0) + ' KB）'],
            ['快照', list.length + ' 条'],
            ['时间', fmtTime(t0) + ' → ' + fmtTime(t1)],
            ['跨度', spanDays >= 1 ? spanDays.toFixed(1) + ' 天' : ((t1 - t0) / 3600000).toFixed(1) + ' 小时'],
            ['人数', '单条最多 ' + maxP + ' 人'],
            ['名字映射', nName ? nName + ' 条（id → 用户名）' : '无'],
            ['当日映射', keyTxt],
            ['服务端现有', cur.length + ' 条快照']
        ];

        var dlg = document.createElement('div');
        dlg.id = IMPORT_DLG_ID;
        dlg.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:360px;' +
            'padding:12px 14px 10px;background:var(--panel3,#1b1710);border:1px solid var(--line-strong,#6b5a2b);border-radius:8px;' +
            'box-shadow:0 10px 30px rgba(0,0,0,.6);z-index:100003;font:11px/1.6 system-ui,sans-serif;' +
            'color:var(--text-2,#c9c1b0);user-select:none;';
        var html = '<div style="font-size:12px;color:var(--gold,#f1cf84);margin-bottom:8px;">导入历史数据到服务端</div>';
        for (var r = 0; r < rows.length; r++) {
            html += '<div style="display:flex;gap:8px;white-space:nowrap;">' +
                '<span style="color:var(--muted,#9c927f);flex:0 0 62px;">' + esc(rows[r][0]) + '</span>' +
                '<span style="flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;text-align:right;">' +
                esc(rows[r][1]) + '</span></div>';
        }
        html += '<div style="margin-top:8px;color:var(--muted,#9c927f);font-size:10px;line-height:1.5;">' +
            '合并 = 历史按时间合并（同一时刻以导入的为准）；覆盖 = 丢弃服务端现有历史，只留这份文件。' +
            '两种方式都会把「id → 用户名」映射并进来；当日映射只有文件日期是今天时才合并' +
            '（站点 key 每天重新分配，隔天的表合并会错配）。</div>' +
            '<div class="dc-import-btns" style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px;"></div>';
        dlg.innerHTML = html;

        function mkBtn(text, primary) {
            var b = document.createElement('button');
            b.textContent = text;
            b.style.cssText = 'padding:3px 10px;font:11px system-ui,sans-serif;border-radius:4px;cursor:pointer;' +
                'background:' + (primary ? 'var(--hover,#2a2318)' : 'var(--card-2,#221c12)') + ';border:1px solid ' + (primary ? 'var(--gold,#c9a24a)' : 'var(--line-strong,#6b5a2b)') + ';' +
                'color:' + (primary ? 'var(--gold,#f1cf84)' : 'var(--text-2,#c9c1b0)') + ';';
            return b;
        }
        var btnRow = dlg.querySelector('.dc-import-btns');
        var btnMerge = mkBtn('合并导入', true);
        var btnReplace = mkBtn('覆盖导入', false);
        var btnCancel = mkBtn('取消', false);
        btnMerge.addEventListener('click', function () { postImport(buildImportPayload(parsed, 'merge')); });
        btnReplace.addEventListener('click', function () {
            if (!confirm('覆盖导入会丢弃服务端现有的 ' + cur.length + ' 条快照（名字映射会保留并合并），确定继续？')) return;
            postImport(buildImportPayload(parsed, 'replace'));
        });
        btnCancel.addEventListener('click', closeImportDialog);
        btnRow.appendChild(btnMerge);
        btnRow.appendChild(btnReplace);
        btnRow.appendChild(btnCancel);

        var mask = document.createElement('div');
        mask.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:100002;';
        mask.addEventListener('click', closeImportDialog);
        document.body.appendChild(mask);
        dlg._mask = mask;
        document.body.appendChild(dlg);
    }

    function doImport(file) {
        if (!isLocal) { toast('导入只允许在本机（127.0.0.1）操作'); return; }
        var reader = new FileReader();
        reader.onload = function () {
            var text = String(reader.result || '').replace(/^\uFEFF/, '');
            var parsed = null;
            try { parsed = JSON.parse(text); } catch (e) { toast('导入失败：不是合法 JSON（' + e.message + '）', 5000); return; }
            var payload = buildImportPayload(parsed, 'merge');
            if (!payload) { toast('导入失败：文件里没有可用的快照数组', 5000); return; }
            var list = payload.history.filter(function (e) { return e && typeof e.t === 'number' && (Array.isArray(e.p) || Array.isArray(e.snap)); });
            if (!list.length) { toast('导入失败：文件里没有可用的快照', 5000); return; }
            list.sort(function (a, b) { return a.t - b.t; });
            showImportDialog(parsed, list, file.name, file.size);
        };
        reader.onerror = function () { toast('读取文件失败'); };
        reader.readAsText(file, 'utf-8');
    }

    function doClear() {
        if (!isLocal) { toast('清空历史只能在本机（127.0.0.1）操作'); return; }
        if (!confirm('确定清空服务器上保存的 ' + (lastMeta && lastMeta.count != null ? lastMeta.count : '') + ' 条历史快照？\n加速豁免等本地设置会保留。')) return;
        fetchJson('/api/reset', { method: 'POST', timeout: 30000 }).then(function (r) {
            if (r.ok && r.data && r.data.ok) {
                toast('已清空 ' + r.data.cleared + ' 条', 2000);
                setTimeout(function () { location.reload(); }, 800);
            } else {
                toast('清空失败：' + ((r.data && r.data.error) || ('HTTP ' + r.status)), 4000);
            }
        }).catch(function (e) { toast('清空失败：' + e.message, 4000); });
    }

    function wireButtons() {
        var hint = $('hint');
        var hintBtn = $('btn-hint');
        if (hintBtn) hintBtn.addEventListener('click', function () {
            hint.classList.toggle('show');
        });

        var exportBtn = $('btn-export');
        if (exportBtn) exportBtn.addEventListener('click', doExport);

        var importBtn = $('btn-import');
        var fileInput = $('file-input');
        if (importBtn && fileInput) {
            importBtn.addEventListener('click', function () { fileInput.value = ''; fileInput.click(); });
            fileInput.addEventListener('change', function () {
                if (fileInput.files && fileInput.files[0]) doImport(fileInput.files[0]);
            });
        }

        var clearBtn = $('btn-clear');
        if (clearBtn) clearBtn.addEventListener('click', doClear);

        var resetBtn = $('btn-reset-ui');
        if (resetBtn) resetBtn.addEventListener('click', function () {
            try {
                localStorage.removeItem(UI_KEY);
            } catch (e) {}
            location.reload();
        });

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && hint && hint.classList.contains('show')) hint.classList.remove('show');
        });
        // dc: 关于卡片只能点右上角 ×（或 Esc）关闭，点卡片外面不再收起（审读稿规范）
        var hintX = $('hint-close');
        if (hintX) hintX.addEventListener('click', function () { hint.classList.remove('show'); });
    }

    // ---------------------------------------------------------------- 启动

    function start() {
        injectPanelCss();
        watchPanelGeometry();
        watchLeftMarks();
        wireButtons();
        // 调试参数：?hint=1 直接展开说明卡片（截图/排查用）
        try {
            if (/[?&]hint=1/.test(location.search)) {
                var h0 = $('hint');
                if (h0) h0.classList.add('show');
            }
        } catch (e) {}
        // 先取数据再加载脚本：脚本同步初始化，迟于数据写入才画得出曲线
        var selfInit = Promise.resolve();
        if (window.DCSelfLedger) {
            selfInit = window.DCSelfLedger.init({
                onToast: toast,
                onViewChange: function () {
                    if (viewerUi && !viewerUi.hidden && window.DCSelfLedger.isViewing()) closeViewerPickerUi();
                    updateViewerMenu();
                },
                onFirstRunSettled: function () {
                    if (readViewerSession() === null) writeViewerSession({ v: 1, skipped: true, viaSelf: true });
                }
            }).then(function () { return window.DCSelfLedger.resumeOAuthReturn(); }).then(function (res) {
                selfBootResult = res || null;
            }).catch(function (e) { console.warn('[dc] 个人数据与授权初始化失败：', e && e.message); });
        }
        var boot = selfInit.then(function () {
            return loadBootstrap().catch(function (e) {
                console.warn('[dc] 服务端接口不可用：', e);
                renderStatus(null, readHistory().length, e.message || String(e));
            });
        });
        // dc: 网页版数据以服务端为准 —— 脚本不再自己抓 WFSim、自己写历史（省 CPU，也不会再和张冠李戴的历史打架）
        window.__dcServerMode = true;
        boot.then(function () {
            var s = readViewerSession();
            if (window.DCSelfLedger && (window.DCSelfLedger.isViewing() || (location.hash === '#self' && window.DCSelfLedger.isConnected()))) {
                viewerBootMode = 'self';
            } else if (s === null) {
                viewerBootMode = 'first';
            } else if (s.skipped !== true && s.id != null) {
                if (latestSnapshotHasId(s.id)) {
                    window.__dcViewer = { id: Number(s.id) };
                    viewerBootMode = 'active';
                } else {
                    markViewerRevoked(s);
                    viewerBootMode = 'revoked';
                }
            } else {
                viewerBootMode = 'skipped';
            }
            loadUserscript();
        });
    }

    start();

    // 状态栏 60 秒一刷；榜单名字 10 分钟一刷（跟脚本自己的采样节奏一致）
    setInterval(refreshMeta, 60 * 1000);
    setInterval(refreshBoard, 10 * 60 * 1000);
    setTimeout(function () { refreshBoard(); }, 3000);

    // ★ dc: 切标签用 visibilitychange，切窗口用 blur/focus；回来时只比对 meta，真有更新才重画。
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') notePageAway();
        else refreshAfterAway();
    });
    window.addEventListener('blur', notePageAway);
    window.addEventListener('focus', refreshAfterAway);
    window.addEventListener('pagehide', notePageAway);
    window.addEventListener('pageshow', function (e) {
        if (e.persisted) refreshAfterAway();   // 从 BFCache 回来
    });

    // 脚本面板「数据 ▾」里的导入/导出菜单项会被 vendor 补丁转到这里：
    // 历史在服务端，脚本自带的那套只改 localStorage，刷新后会被服务端数据盖掉。
    window.__dcPanelImport = function () {
        if (!isLocal) { toast('导入只允许在本机（127.0.0.1）操作'); return; }
        var fileInput = $('file-input');
        if (!fileInput) return;
        fileInput.value = '';
        fileInput.click();
    };
    window.__dcPanelExport = function () { doExport(); };
    window.__dcSyncHistory = syncHistoryFromServer;

    // 调试用
    window.__dc = {
        readHistory: readHistory,
        isLocal: function () { return isLocal; },
        meta: function () { return lastMeta; },
        refreshMeta: refreshMeta,
        refreshBoard: refreshBoard,
        loadUserscript: loadUserscript,
        exportData: doExport,
        importData: doImport
    };
})();
