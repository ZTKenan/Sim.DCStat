'use strict';
// 独立油猴版：按默认查看用户名把记录范围限制为三榜前 10 + 该用户在各榜前后 5 名；
// 不依赖本站服务端，直接在浏览器读写本地历史；选择器只展示公开具名行。
module.exports = function (api) {
    if (!api.standalone) return;
    const replace = api.replace;

    replace(
        "    var viewMode = 'rate';\n    var scopeMode = 'week';   // dc: 默认周榜",
        "    var viewMode = 'rate';\n    var scopeMode = 'week';   // dc: 默认周榜\n" +
        "    // 轻量独立版：当前榜单真实名次与选人目录；服务端网页版由服务端下发同名数据。\n" +
        "    var dcStandaloneRanks = { all: {}, week: {}, recent: {} };\n" +
        "    var dcStandaloneCatalog = [];\n" +
        "    var dcStandaloneViewerName = '';\n" +
        "    try { dcStandaloneViewerName = String(localStorage.getItem('wfsim-dc-standalone-viewer-v1') || '').trim(); } catch (e) {}\n" +
        "    function dcStandaloneKeyFor(name) { return String(name == null ? '' : name).trim().toLowerCase(); }\n" +
        "    function dcStandaloneFindViewerId() {\n" +
        "        if (!dcStandaloneViewerName) return null;\n" +
        "        var h = lastRenderHistory || [], last = h.length ? h[h.length - 1] : null;\n" +
        "        if (!last || !Array.isArray(last.i)) return null;\n" +
        "        for (var i = 0; i < last.i.length; i++) {\n" +
        "            var nm = dcShowName(lastNames[i] || '');\n" +
        "            if (!nm || nm.indexOf('匿名') === 0) continue;\n" +
        "            if (dcStandaloneKeyFor(nm) === dcStandaloneKeyFor(dcStandaloneViewerName)) return Number(last.i[i]);\n" +
        "        }\n" +
        "        return null;\n" +
        "    }",
        'standalone viewer declarations'
    );

    const oldScope = [
        "        if (fullTop && fullTop.length) {",
        "            var rec = top.slice();",
        "            var seen = {};",
        "            for (var i0 = 0; i0 < rec.length; i0++) {",
        "                if (rec[i0] && rec[i0].key != null) seen[rec[i0].key] = 1;",
        "            }",
        "            var addTopBy = function (list, valKey) {",
        "                var arr = [];",
        "                for (var i = 0; i < list.length; i++) {",
        "                    if (list[i] && typeof list[i][valKey] === 'number') arr.push(list[i]);",
        "                }",
        "                arr.sort(function (a, b) { return b[valKey] - a[valKey]; });",
        "                var added = 0;",
        "                for (var j = 0; j < arr.length && added < 20; j++) {",
        "                    var k = arr[j].key;",
        "                    if (k == null || seen[k]) continue;",
        "                    seen[k] = 1;",
        "                    rec.push(arr[j]);",
        "                    added++;",
        "                }",
        "            };",
        "            addTopBy(fullTop, 'week');",
        "            addTopBy(fullTop, 'recent');",
        "            top = rec;",
        "        }",
        "",
        "        lastNames = top.map(function (r) { return dcShowName(r.name); });"
    ].join('\n');
    const newScope = [
        "        // 轻量版：只记录三榜前 10 + 默认查看用户名在各榜前后 5 名。",
        "        var base = (fullTop && fullTop.length) ? fullTop.slice() : top.slice();",
        "        var byKey = {};",
        "        for (var b0 = 0; b0 < base.length; b0++) {",
        "            var br0 = base[b0];",
        "            if (!br0 || br0.key == null) continue;",
        "            if (!byKey[br0.key]) byKey[br0.key] = br0;",
        "        }",
        "        var allRows = Object.keys(byKey).map(function (k) { return byKey[k]; });",
        "        var rankedAll = allRows.slice().sort(function (a, b) { return (Number(b.pts) || 0) - (Number(a.pts) || 0); });",
        "        var rankedWeek = allRows.slice().sort(function (a, b) { return (Number(b.week) || 0) - (Number(a.week) || 0); });",
        "        var rankedRecent = allRows.slice().sort(function (a, b) { return (Number(b.recent) || 0) - (Number(a.recent) || 0); });",
        "        var rankAllByKey = {}, rankWeekByKey = {}, rankRecentByKey = {};",
        "        for (var r0 = 0; r0 < rankedAll.length; r0++) rankAllByKey[rankedAll[r0].key] = r0 + 1;",
        "        for (var r1 = 0; r1 < rankedWeek.length; r1++) rankWeekByKey[rankedWeek[r1].key] = r1 + 1;",
        "        for (var r2 = 0; r2 < rankedRecent.length; r2++) rankRecentByKey[rankedRecent[r2].key] = r2 + 1;",
        "        function isNamedRow(r) { var nm = String((r && r.name) || '').trim(); return !!nm && nm.indexOf('匿名') !== 0; }",
        "        function addBoardTop10(ranked, seen) { for (var t0 = 0; t0 < ranked.length && t0 < 10; t0++) seen[ranked[t0].key] = 1; }",
        "        function addViewerAround(ranked, seen) {",
        "            var needle = dcStandaloneViewerName ? dcStandaloneKeyFor(dcStandaloneViewerName) : '';",
        "            if (!needle) return;",
        "            for (var v0 = 0; v0 < ranked.length; v0++) {",
        "                if (!isNamedRow(ranked[v0]) || dcStandaloneKeyFor(ranked[v0].name) !== needle) continue;",
        "                for (var v1 = Math.max(0, v0 - 5); v1 <= Math.min(ranked.length - 1, v0 + 5); v1++) seen[ranked[v1].key] = 1;",
        "                return;",
        "            }",
        "        }",
        "        var pickKeys = {};",
        "        addBoardTop10(rankedAll, pickKeys); addBoardTop10(rankedWeek, pickKeys); addBoardTop10(rankedRecent, pickKeys);",
        "        addViewerAround(rankedAll, pickKeys); addViewerAround(rankedWeek, pickKeys); addViewerAround(rankedRecent, pickKeys);",
        "        var rec = [];",
        "        for (var rk = 0; rk < rankedAll.length; rk++) if (pickKeys[rankedAll[rk].key]) rec.push(rankedAll[rk]);",
        "        top = rec;",
        "        dcStandaloneRanks = { all: rankAllByKey, week: rankWeekByKey, recent: rankRecentByKey };",
        "        dcStandaloneCatalog = allRows.filter(isNamedRow).map(function (r) { return { name: String(r.name).trim(), points: Number(r.pts) || 0, week: Number(r.week) || 0, recent: Number(r.recent) || 0 }; });",
        "        lastNames = top.map(function (r) { return dcShowName(r.name); });"
    ].join('\n');
    replace(oldScope, newScope, 'standalone scoped record');

    replace(
        "            entry.i = ids.slice();\n\n            if (last && last.t && utcDay(last.t) !== utcDay(now)) {",
        "            entry.i = ids.slice();\n" +
        "            // 记录三榜真实名次，避免只记录子集时图表把第 100 名当成第 1 名。\n" +
        "            entry.ra = top.map(function (r) { return dcStandaloneRanks.all[r.key] || null; });\n" +
        "            entry.rw = top.map(function (r) { return dcStandaloneRanks.week[r.key] || null; });\n" +
        "            entry.rm = top.map(function (r) { return dcStandaloneRanks.recent[r.key] || null; });\n" +
        "            if (dcStandaloneViewerName) {\n" +
        "                var dcWantName = dcStandaloneKeyFor(dcStandaloneViewerName);\n" +
        "                for (var dv = 0; dv < top.length; dv++) {\n" +
        "                    if (dcStandaloneKeyFor(top[dv].name) === dcWantName) { window.__dcViewer = { id: ids[dv] }; dcViewerAnchored = true; dcViewerDiffAnchored = true; break; }\n" +
        "                }\n" +
        "            }\n" +
        "\n            if (last && last.t && utcDay(last.t) !== utcDay(now)) {",
        'standalone true ranks and viewer id'
    );

    // 记录集合已经限制为三榜前 10 + 默认查看前后 5；重复快照比较要按实际集合长度，
    // 不能继续套用旧的“至少 TOP_N=20 行”假设，否则小于 20 行时每个采样都追加重复快照。
    replace(
        "        if (last && last.p && top.length >= TOP_N && last.p.length >= TOP_N &&\n            pointsEqual(last.p.slice(0, TOP_N), nowPts.slice(0, TOP_N)) &&\n            (Date.now() - last.t) < DUP_HEARTBEAT_MS) {",
        "        if (last && last.p && last.p.length === top.length && last.i && last.i.length === top.length &&\n            pointsEqual(last.p, nowPts) &&\n            (Date.now() - last.t) < DUP_HEARTBEAT_MS) {",
        'standalone duplicate check uses actual subset'
    );
    replace(
        "        var sigTop = top.slice(0, TOP_N);\n        var sig = signatureOfPoints(sigTop.map(function (r) { return r.pts; })) +\n            signatureOfPoints(sigTop.map(function (r) { return r.week || 0; })) +\n            signatureOfPoints(sigTop.map(function (r) { return r.recent || 0; }));\n\n        var lastSig = last ? (\n            signatureOfPoints(last.p.slice(0, TOP_N)) +\n            signatureOfPoints((last.w || []).slice(0, TOP_N)) +\n            signatureOfPoints((last.r || []).slice(0, TOP_N))\n        ) : \"\";\n\n        if (last && last.p.length >= TOP_N && top.length >= TOP_N && lastSig === sig) {",
        "        var sigTop = top;\n        var sig = signatureOfPoints(sigTop.map(function (r) { return r.pts; })) +\n            signatureOfPoints(sigTop.map(function (r) { return r.week || 0; })) +\n            signatureOfPoints(sigTop.map(function (r) { return r.recent || 0; }));\n\n        var lastSig = last ? (\n            signatureOfPoints(last.p) +\n            signatureOfPoints(last.w || []) +\n            signatureOfPoints(last.r || [])\n        ) : \"\";\n\n        if (last && last.p.length === top.length && lastSig === sig) {",
        'standalone signature uses actual subset'
    );
    replace(
        "        if (last && last.p.length >= TOP_N && top.length >= TOP_N) {\n            var lastT = last.t;",
        "        if (last && last.p.length === top.length && top.length >= 2) {\n            var lastT = last.t;",
        'standalone reset check actual subset'
    );
    replace(
        "            for (var d = 0; d < TOP_N && d < top.length; d++) {",
        "            for (var d = 0; d < top.length; d++) {",
        'standalone reset loop actual subset'
    );

    // 轻量选人：菜单里加「默认查看用户…」，弹层列出当前目录的公开具名行（搜索 + 点击选择）。
    replace(
        "    var rz;",
        "" +
        "        (function () {\n" +
        "            function dcStandaloneOpenPicker() {\n" +
        "                var old = document.getElementById('dc-standalone-viewer-dialog'); if (old) old.remove();\n" +
        "                var dlg = document.createElement('div'); dlg.id = 'dc-standalone-viewer-dialog';\n" +
        "                dlg.style.cssText = 'position:fixed;inset:0;z-index:100003;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px';\n" +
        "                var box = document.createElement('div'); box.style.cssText = 'width:min(420px,100%);max-height:min(520px,86vh);overflow:auto;background:var(--panel3,#12151b);color:var(--text,#e8eaee);border:1px solid var(--line-strong,#2c323d);border-radius:12px;padding:14px;font:13px/1.5 system-ui,sans-serif';\n" +
        "                box.innerHTML = '<div style=\"display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px\"><b>默认显示的用户</b><button type=\"button\" data-dc-close style=\"background:none;border:0;color:var(--text-2,#a6adbb);font-size:18px;cursor:pointer\">×</button></div>' +\n" +
        "                    '<p style=\"margin:0 0 8px;color:var(--text-2,#a6adbb);font-size:11.5px\">选一位公开了用户名的贡献者。三榜积分（总/周/月）都会显示，按当前选择的榜单排序。</p>' +\n" +
        "                    '<input id=\"dc-standalone-viewer-search\" type=\"search\" placeholder=\"输入用户名\" style=\"width:100%;box-sizing:border-box;padding:7px 9px;border-radius:8px;border:1px solid var(--line,#2c323d);background:var(--panel2,#171a21);color:var(--text,#e8eaee);font:12px system-ui\">' +\n" +
        "                    '<div id=\"dc-standalone-viewer-list\" style=\"margin-top:8px\"></div>' +\n" +
        "                    '<div style=\"margin-top:8px;text-align:right\"><button type=\"button\" id=\"dc-standalone-viewer-clear\" style=\"background:none;border:1px solid var(--line,#2c323d);color:var(--text-2,#a6adbb);border-radius:8px;padding:5px 9px;cursor:pointer;font:12px system-ui\">取消默认查看</button></div>';\n" +
        "                dlg.appendChild(box); document.documentElement.appendChild(dlg);\n" +
        "                var list = box.querySelector('#dc-standalone-viewer-list'), inp = box.querySelector('#dc-standalone-viewer-search');\n" +
        "                function draw() {\n" +
        "                    var q = dcStandaloneKeyFor(inp.value);\n" +
        "                    var rows = (dcStandaloneCatalog || []).filter(function (r) { return !q || dcStandaloneKeyFor(r.name).indexOf(q) >= 0; });\n" +
        "                    var sc = (scopeMode === 'week') ? 'week' : (scopeMode === 'month' ? 'month' : 'total');\n" +
        "                    function pickVal(r) { return sc === 'week' ? (r.week || 0) : (sc === 'month' ? (r.recent || 0) : (r.points || 0)); }\n" +
        "                    rows.sort(function (a, b) { return pickVal(b) - pickVal(a) || (b.points || 0) - (a.points || 0); });\n" +
        "                    rows = rows.slice(0, q ? 40 : 12);\n" +
        "                    list.innerHTML = rows.length ? rows.map(function (r) {\n" +
        "                        var cur = dcStandaloneKeyFor(r.name) === dcStandaloneKeyFor(dcStandaloneViewerName);\n" +
        "                        function cell(lbl, val, on) {\n" +
        "                            return '<span style=\"white-space:nowrap;' + (on ? 'color:var(--text,#e8eaee);font-weight:700;' : 'color:var(--text-2,#a6adbb);') + '\">' + lbl + ' ' + fmtAxis(val || 0) + '</span>';\n" +
        "                        }\n" +
        "                        return '<button type=\"button\" data-dc-pick=\"' + encodeURIComponent(r.name) + '\" style=\"display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;text-align:left;padding:6px 8px;margin:2px 0;border:1px solid ' + (cur ? 'var(--accent,#4a9eff)' : 'transparent') + ';border-radius:7px;background:var(--panel2,#171a21);color:var(--text,#e8eaee);cursor:pointer;font:12px system-ui\"><span>' + dcEscHtml(r.name) + '</span><span style=\"display:flex;gap:8px;font-size:11px;font-variant-numeric:tabular-nums\">' + cell('总', r.points, sc === 'total') + cell('周', r.week, sc === 'week') + cell('月', r.recent, sc === 'month') + '</span></button>';\n" +
        "                    }).join('') : '<div style=\"padding:8px;color:var(--muted,#8b93a3);font-size:12px\">当前榜单里没有匹配的公开用户。</div>';\n" +
        "                }\n" +
        "                function choose(name) {\n" +
        "                    dcStandaloneViewerName = name || '';\n" +
        "                    try { if (name) localStorage.setItem('wfsim-dc-standalone-viewer-v1', name); else localStorage.removeItem('wfsim-dc-standalone-viewer-v1'); } catch (e) {}\n" +
        "                    var v = dcStandaloneFindViewerId();\n" +
        "                    if (v != null) { window.__dcViewer = { id: v }; dcViewerAnchored = true; dcViewerDiffAnchored = true; } else { window.__dcViewer = null; dcViewerAnchored = false; }\n" +
        "                    dlg.remove(); if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory);\n" +
        "                }\n" +
        "                inp.addEventListener('input', draw);\n" +
        "                list.addEventListener('click', function (ev) { var b = ev.target.closest ? ev.target.closest('[data-dc-pick]') : null; if (b) choose(decodeURIComponent(b.getAttribute('data-dc-pick'))); });\n" +
        "                box.querySelector('#dc-standalone-viewer-clear').addEventListener('click', function () { choose(''); });\n" +
        "                box.querySelector('[data-dc-close]').addEventListener('click', function () { dlg.remove(); });\n" +
        "                dlg.addEventListener('click', function (ev) { if (ev.target === dlg) dlg.remove(); });\n" +
        "                draw(); inp.focus();\n" +
        "            }\n" +
        "            function installDefaultViewer() {\n" +
        "                var menu = document.getElementById(PANEL_ID + '-datamenu');\n" +
        "                if (!menu || menu.querySelector('[data-mi=\"dcviewer\"]')) return;\n" +
        "                var item = document.createElement('div'); item.className = PANEL_ID + '-mi'; item.setAttribute('data-mi', 'dcviewer');\n" +
        "                item.style.cssText = 'padding:4px 8px;border-radius:4px;cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;';\n" +
        "                item.textContent = '默认查看用户' + (dcStandaloneViewerName ? '：' + dcStandaloneViewerName : '…');\n" +
        "                item.title = '选择默认查看用户；三榜积分同时显示，按当前榜单排序';\n" +
        "                item.addEventListener('mouseenter', function () { item.style.background = 'var(--hover,#262b35)'; });\n" +
        "                item.addEventListener('mouseleave', function () { item.style.background = 'transparent'; });\n" +
        "                item.addEventListener('click', function (ev) { ev.stopPropagation(); dcStandaloneOpenPicker(); });\n" +
        "                var importEl = menu.querySelector('[data-mi=\"import\"]');\n" +
        "                if (importEl) menu.insertBefore(item, importEl); else menu.appendChild(item);\n" +
        "                if (!dcStandaloneViewerName) return;\n" +
        "                var vid = dcStandaloneFindViewerId();\n" +
        "                if (vid != null) { window.__dcViewer = { id: vid }; dcViewerAnchored = true; dcViewerDiffAnchored = true; }\n" +
        "            }\n" +
        "            setTimeout(function () { installDefaultViewer(); if (!dcStandaloneViewerName) return; var vid = dcStandaloneFindViewerId(); if (vid != null && dcViewerId() !== vid) { window.__dcViewer = { id: vid }; dcViewerAnchored = true; dcViewerDiffAnchored = true; render(lastRenderHistory); } }, 0);\n" +
        "            setTimeout(function () { installDefaultViewer(); }, 800);\n" +
        "            setInterval(installDefaultViewer, 1500);\n" +
        "            render = (function (orig) { return function (h) { var r = orig.apply(this, arguments); return r; }; })(render);\n" +
        "        })();\n" +
        "\n    var rz;",
        'standalone default viewer picker UI and menu'
    );
};
