/* ===========================================================================
 *  补丁 34：极客/赛博主题（深色 + 浅色切换）
 *  - 画布：所有写死的颜色改为按主题读取（dcCv / dcRgba）
 *  - DOM：写死的 hex 改成 CSS 变量（带原来的 fallback）
 *  - 新增主题 token、注入主题 CSS、菜单里的「主题」切换项、眼睛按钮高亮
 *  - __dcSetView 增加 utcDay 支持（给截图插件用）
 * =========================================================================== */
'use strict';

module.exports = function (api) {
    var replace = api.replace;
    var transform = api.transform;

    function repAll(map, label) {
        transform(function (code) {
            var total = 0, logLines = [];
            for (var from in map) {
                if (!Object.prototype.hasOwnProperty.call(map, from)) continue;
                var n = code.split(from).length - 1;
                if (!n) continue;
                code = code.split(from).join(map[from]);
                total += n;
                logLines.push('  ' + from + ' → ' + map[from] + '  ×' + n);
            }
            if (!total) throw new Error('补丁34 锚点一个都没匹配：' + label);
            return code;
        }, label + '（' + Object.keys(map).length + ' 组）');
    }

    // ===================== 1. 主题 token + 工具函数（插在 generatePalette 前面） =====================
    var DARK = {
        'plane': '#060a12',
        'surface': '#0b1322',
        'panel2': '#0f1b2e',
        'panel3': '#081120',
        'panel-head': '#070d18',
        'card-2': '#0a1526',
        'text': '#e8f8ff',
        'text-2': '#a7c7e8',
        'muted': '#6c8cb0',
        'muted-dim': '#46617f',
        'line': 'rgba(80,180,255,.14)',
        'line-strong': 'rgba(80,180,255,.32)',
        'line-soft': 'rgba(80,180,255,.08)',
        'accent': '#00e5ff',
        'accent-2': '#ff4fd8',
        'accent-rgb': '0,229,255',
        'accent-ink': '#03121a',
        'good': '#2ff3b0',
        'gold': '#ffd166',
        'critical': '#ff4d6d',
        'danger-soft': '#ff8a9e',
        'hover': '#12233c',
        'glow': 'rgba(0,229,255,.55)',
        'glow-soft': 'rgba(0,229,255,.16)',
        'glow-bg': 'rgba(0,229,255,.12)',
        'tooltip-bg': '#071018',
        'grid-line': 'rgba(80,200,255,.055)',
        'cv-muted': '#6c8cb0',
        'cv-text-2': '#a7c7e8',
        'cv-text': '#e8f8ff',
        'cv-accent': '#00e5ff',
        'cv-accent-22': 'rgba(0,229,255,.22)',
        'cv-accent-55': 'rgba(0,229,255,.55)',
        'cv-accent-90': 'rgba(0,229,255,.9)',
        'cv-muted-dim': '#46617f',
        'cv-gold': '#ffd166',
        'cv-danger': '#ff4d6d',
        'cv-danger-bg': 'rgba(255,77,109,.82)',
        'cv-danger-text': '#ffb4b4',
        'cv-grid-zero': 'rgba(0,229,255,.68)',
        'cv-grid': 'rgba(90,200,255,.14)',
        'cv-grid-2': 'rgba(90,200,255,.07)',
        'cv-grid-soft': 'rgba(90,200,255,.04)',
        'cv-divider-50': 'rgba(190,235,255,.5)',
        'cv-divider-58': 'rgba(190,235,255,.58)',
        'cv-zoom-bg': 'rgba(6,10,18,.86)',
        'cv-tooltip-stroke': 'rgba(6,10,18,.86)',
        'cv-cell-picked': 'rgba(0,229,255,.18)',
        'cv-cell-hover': 'rgba(0,229,255,.08)',
        'cv-muted-75': 'rgba(167,199,232,.75)',
        'cv-gray-80': 'rgba(150,185,220,.8)',
        'cv-fill-06': 'rgba(90,200,255,.07)',
        'cv-stroke-soft': 'rgba(160,220,255,.35)',
        'cv-stroke-100': 'rgba(210,245,255,.85)',
        'cv-engine-native': '0,213,255',
        'cv-engine-upstream': '255,181,71'
    };
    var LIGHT = {
        'plane': '#eef4fb',
        'surface': '#ffffff',
        'panel2': '#ffffff',
        'panel3': '#e6eff9',
        'panel-head': '#f2f8ff',
        'card-2': '#f7fbff',
        'text': '#081a2e',
        'text-2': '#365576',
        'muted': '#6b87a6',
        'muted-dim': '#8ca3bd',
        'line': 'rgba(10,60,110,.14)',
        'line-strong': 'rgba(10,60,110,.28)',
        'line-soft': 'rgba(10,60,110,.08)',
        'accent': '#0086b3',
        'accent-2': '#c026d3',
        'accent-rgb': '0,134,179',
        'accent-ink': '#ffffff',
        'good': '#0b9d6e',
        'gold': '#a86a00',
        'critical': '#d32444',
        'danger-soft': '#d32444',
        'hover': '#dfeaf7',
        'glow': 'rgba(0,134,179,.35)',
        'glow-soft': 'rgba(0,134,179,.12)',
        'glow-bg': 'rgba(0,134,179,.08)',
        'tooltip-bg': '#ffffff',
        'grid-line': 'rgba(10,90,160,.07)',
        'cv-muted': '#6b87a6',
        'cv-text-2': '#365576',
        'cv-text': '#081a2e',
        'cv-accent': '#0086b3',
        'cv-accent-22': 'rgba(0,134,179,.22)',
        'cv-accent-55': 'rgba(0,134,179,.55)',
        'cv-accent-90': 'rgba(0,134,179,.9)',
        'cv-muted-dim': '#8ca3bd',
        'cv-gold': '#a86a00',
        'cv-danger': '#d32444',
        'cv-danger-bg': 'rgba(211,36,68,.85)',
        'cv-danger-text': '#7a0018',
        'cv-grid-zero': 'rgba(0,134,179,.7)',
        'cv-grid': 'rgba(10,90,160,.16)',
        'cv-grid-2': 'rgba(10,90,160,.09)',
        'cv-grid-soft': 'rgba(10,90,160,.06)',
        'cv-divider-50': 'rgba(10,60,110,.55)',
        'cv-divider-58': 'rgba(10,60,110,.62)',
        'cv-zoom-bg': 'rgba(238,244,251,.88)',
        'cv-tooltip-stroke': 'rgba(238,244,251,.88)',
        'cv-cell-picked': 'rgba(0,134,179,.16)',
        'cv-cell-hover': 'rgba(0,134,179,.08)',
        'cv-muted-75': 'rgba(54,85,118,.75)',
        'cv-gray-80': 'rgba(54,85,118,.8)',
        'cv-fill-06': 'rgba(10,90,160,.09)',
        'cv-stroke-soft': 'rgba(10,60,110,.35)',
        'cv-stroke-100': 'rgba(10,60,110,.6)',
        'cv-engine-native': '0,119,204',
        'cv-engine-upstream': '180,83,9'
    };

    var themeBlock = `    // ================= dc: 深色（赛博）/ 浅色主题 =================
    var DC_THEME_TOKENS_DARK = ${JSON.stringify(DARK)};
    var DC_THEME_TOKENS_LIGHT = ${JSON.stringify(LIGHT)};
    var dcCvCache = { theme: null, map: {} };
    function dcIsLight() {
        try { return document.documentElement.getAttribute('data-dc-theme') === 'light'; } catch (e) { return false; }
    }
    function dcThemeName() { return dcIsLight() ? 'light' : 'dark'; }
    function dcCvTokens() { return dcIsLight() ? DC_THEME_TOKENS_LIGHT : DC_THEME_TOKENS_DARK; }
    function dcCv(key) {
        var name = dcThemeName();
        if (dcCvCache.theme !== name) dcCvCache = { theme: name, map: {} };
        if (dcCvCache.map[key] != null) return dcCvCache.map[key];
        var m = dcCvTokens();
        var v = m['cv-' + key];
        if (v == null) v = m['cv-muted'] || '#6c8cb0';
        dcCvCache.map[key] = v;
        return v;
    }
    function dcRgba(key, alpha) {
        var raw = dcCv(key);
        if (raw.indexOf('rgb') === 0) return raw;
        return 'rgba(' + raw + ',' + alpha + ')';
    }
    function dcThemeCss() {
        function block(sel, map) {
            var out = sel + '{';
            for (var k in map) {
                if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
                out += '--' + k + ':' + map[k] + ';';
            }
            return out + '}';
        }
        var d = ':root[data-dc-theme="dark"] #wfsim-hist-panel,:root[data-dc-theme="dark"] [id^="wfsim-hist-panel-"]';
        var l = ':root[data-dc-theme="light"] #wfsim-hist-panel,:root[data-dc-theme="light"] [id^="wfsim-hist-panel-"]';
        return block(d, DC_THEME_TOKENS_DARK) + block(l, DC_THEME_TOKENS_LIGHT) +
            d + '{color-scheme:dark}' + l + '{color-scheme:light}' +
            // 眼睛按钮（当前UTC日）激活态：用 !important 压过 shim 注入的普通按钮样式
            '#wfsim-hist-panel .dc-foot > span:last-child > button[aria-pressed="true"]{' +
            'background:var(--accent)!important;color:var(--accent-ink)!important;' +
            'border-color:var(--accent)!important;box-shadow:0 0 12px var(--glow)!important;font-weight:700!important}';
    }
    function dcInjectThemeStyle() {
        try {
            if (document.getElementById('wfsim-dc-theme-css')) return;
            if (!document.head) return;
            var st = document.createElement('style');
            st.id = 'wfsim-dc-theme-css';
            st.textContent = dcThemeCss();
            document.head.appendChild(st);
        } catch (e) {}
    }
    function dcSyncThemeMenu() {
        try {
            var mi = document.querySelector('#' + PANEL_ID + '-datamenu [data-mi="theme"]');
            if (!mi) return;
            var light = dcIsLight();
            mi.textContent = '主题：' + (light ? '浅色' : '深色');
            mi.title = '点击切换：深色（赛博）/ 浅色';
        } catch (e) {}
    }
    function dcApplyTheme(theme, persist) {
        theme = theme === 'light' ? 'light' : 'dark';
        try { document.documentElement.setAttribute('data-dc-theme', theme); } catch (e) {}
        if (persist !== false) { try { localStorage.setItem('dc-theme', theme); } catch (e) {} }
        dcCvCache = { theme: null, map: {} };
        dcRefreshPalette();
        dcSyncThemeMenu();
        try {
            if (typeof render === 'function') {
                if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory);
                else { var hh = loadHistory(); if (hh && hh.length) render(hh); }
            }
        } catch (e) {}
    }
    function dcInitTheme() {
        var t = 'dark';
        try { var s = localStorage.getItem('dc-theme'); if (s === 'light' || s === 'dark') t = s; } catch (e) {}
        try { document.documentElement.setAttribute('data-dc-theme', t); } catch (e) {}
        dcInjectThemeStyle();
        dcCvCache = { theme: null, map: {} };
        dcSyncThemeMenu();
    }
    dcInitTheme();
    window.__dcTheme = { get: dcThemeName, set: function (t) { dcApplyTheme(t, true); }, toggle: function () { dcApplyTheme(dcIsLight() ? 'dark' : 'light', true); } };
    function generatePalette(n) {`;

    replace('    function generatePalette(n) {', themeBlock, '主题 token 与工具函数');

    // 调色板候选：按主题调整明度/饱和度
    replace(
`        // 候选：色相每 10°、四档明度、两档饱和度
        var cands = [], seen = {};
        for (var h = 0; h < 360; h += 10) {
            for (var li = 0; li < 6; li++) {
                for (var si = 0; si < 3; si++) {
                    var c = hslToHex(h, 55 + si * 20, 44 + li * 8);   // dc: 色差加大 50%（饱和 55/75/95、明度 44~84）
                    if (seen[c]) continue;
                    seen[c] = 1;
                    cands.push(c);
                }
            }
        }`,
`        // 候选：色相每 10°、六档明度、三档饱和度（深色用更亮的霓虹色，浅色用更深的实色）
        var dcLight = dcIsLight();
        var cands = [], seen = {};
        for (var h = 0; h < 360; h += 10) {
            for (var li = 0; li < 6; li++) {
                for (var si = 0; si < 3; si++) {
                    var c = dcLight
                        ? hslToHex(h, 55 + si * 15, 34 + li * 5)
                        : hslToHex(h, 70 + si * 15, 52 + li * 6);
                    if (seen[c]) continue;
                    seen[c] = 1;
                    cands.push(c);
                }
            }
        }`,
        '主题调色板候选'
    );
    replace(
`        // dc: 主站 dark 主题的系列色 --s1…--s8
        var chosen = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];`,
`        // dc: 深色（赛博）/ 浅色主题的系列主色
        var chosen = dcLight
            ? ['#0891b2', '#c026d3', '#4f46e5', '#b45309', '#16a34a', '#dc2626', '#7c3aed', '#a16207']
            : ['#22d3ee', '#ff5fd2', '#8b93ff', '#ffb547', '#4ade80', '#ff6b6b', '#c084fc', '#facc15'];`,
        '主题调色板种子'
    );
    replace(
`    var COLOR_A = generatePalette(24);
    var COLOR_UP = '#4fb3ff';
    var COLOR_OTHER = '#5a5148';`,
`    var COLOR_A = generatePalette(24);
    var COLOR_UP = dcIsLight() ? '#0077cc' : '#22d3ee';
    var COLOR_OTHER = dcIsLight() ? '#94a3b8' : '#475569';
    function dcRefreshPalette() {
        COLOR_A = generatePalette(24);
        COLOR_UP = dcIsLight() ? '#0077cc' : '#22d3ee';
        COLOR_OTHER = dcIsLight() ? '#94a3b8' : '#475569';
    }`,
        '主题调色板刷新'
    );

    // ===================== 2. tab 胶囊 CSS 改成主题变量（无旧 hex fallback） =====================
    replace(
`                '.wfsim-hb{background:transparent;border:1px solid var(--line,#2c323d);color:var(--text-2,#a6adbb);' +
                'border-radius:8px;padding:2px 8px;font:inherit;font-size:12px;cursor:pointer}' +
                '.wfsim-hb:hover{background:var(--panel3,#12151b);color:var(--text,#e8eaee)}' +
                '.wfsim-tab,.seg{background:var(--panel2,#1e222b);border:1px solid var(--line,#2c323d);color:var(--text-2,#a6adbb);' +
                'border-radius:999px;padding:3px 11px;font:inherit;font-size:12px;line-height:1.5;cursor:pointer}' +
                '.wfsim-tab:hover,.seg:hover{background:var(--panel3,#12151b);color:var(--text,#e8eaee)}' +
                '.wfsim-tab.on,.seg.on{background:var(--accent,#4a9eff);color:#fff;border-color:var(--accent,#4a9eff);font-weight:600}';`,
`                '.wfsim-hb{background:transparent;border:1px solid var(--line);color:var(--text-2);' +
                'border-radius:8px;padding:2px 8px;font:inherit;font-size:12px;cursor:pointer}' +
                '.wfsim-hb:hover{background:var(--panel3);color:var(--text)}' +
                '.wfsim-tab,.seg{background:var(--panel2);border:1px solid var(--line);color:var(--text-2);' +
                'border-radius:999px;padding:3px 11px;font:inherit;font-size:12px;line-height:1.5;cursor:pointer}' +
                '.wfsim-tab:hover,.seg:hover{background:var(--panel3);color:var(--text)}' +
                '.wfsim-tab.on,.seg.on{background:var(--accent);color:var(--accent-ink);border-color:var(--accent);font-weight:600}';`,
        'tab 胶囊样式改主题变量'
    );

    // ===================== 3. 画布颜色：逐处换成 dcCv / dcRgba =====================
    replace(
        "            var color = native ? 'rgba(80,170,220,0.78)' : 'rgba(224,164,58,0.88)';",
        "            var color = native ? dcRgba('engine-native', 0.78) : dcRgba('engine-upstream', 0.88);",
        '画布：引擎标记颜色'
    );
    replace(
`    function engineKindColor(kind, alpha) {
        return kind === 'native'
            ? 'rgba(74,158,255,' + alpha + ')'
            : 'rgba(224,164,58,' + alpha + ')';
    }`,
`    function engineKindColor(kind, alpha) {
        return dcRgba(kind === 'native' ? 'engine-native' : 'engine-upstream', alpha);
    }`,
        '画布：engineKindColor 主题化'
    );
    replace(
`        drawTitlePart('第 ' + a + ' 名 ', false, '#a6adbb');
        drawTitlePart(infoA2.name, infoA2.isRemark, infoA2.isRemark ? '#e8c37a' : '#a6adbb');
        drawTitlePart(' − 第 ' + b + ' 名 ', false, '#a6adbb');
        drawTitlePart(infoB2.name, infoB2.isRemark, infoB2.isRemark ? '#e8c37a' : '#a6adbb');`,
`        drawTitlePart('第 ' + a + ' 名 ', false, dcCv('text-2'));
        drawTitlePart(infoA2.name, infoA2.isRemark, infoA2.isRemark ? dcCv('gold') : dcCv('text-2'));
        drawTitlePart(' − 第 ' + b + ' 名 ', false, dcCv('text-2'));
        drawTitlePart(infoB2.name, infoB2.isRemark, infoB2.isRemark ? dcCv('gold') : dcCv('text-2'));`,
        '画布：分差标题颜色'
    );

    var canvasMap = {
        "ctx.strokeStyle = isZero ? 'rgba(74,158,255,.6)' : 'rgba(255,255,255,.08)';":
            "ctx.strokeStyle = isZero ? dcCv('grid-zero') : dcCv('grid');",
        "ctx.fillStyle = opts.highlightZero && Math.abs(tv) < 1e-9 ? '#e8eaee' : '#8b93a3';":
            "ctx.fillStyle = opts.highlightZero && Math.abs(tv) < 1e-9 ? dcCv('text') : dcCv('muted');",
        "ctx.fillStyle = '#8b93a3';": "ctx.fillStyle = dcCv('muted');",
        "ctx.strokeStyle = 'rgba(232,234,238,.58)';": "ctx.strokeStyle = dcCv('divider-58');",
        "ctx.strokeStyle = 'rgba(255,255,255,.03)';": "ctx.strokeStyle = dcCv('grid-soft');",
        "ctx.strokeStyle = 'rgba(255,255,255,.06)';": "ctx.strokeStyle = dcCv('grid-2');",
        "ctx.fillStyle = 'rgba(255,255,255,.06)';": "ctx.fillStyle = dcCv('fill-06');",
        "ctx.strokeStyle = 'rgba(232,234,238,.5)';": "ctx.strokeStyle = dcCv('divider-50');",
        "ctx.fillStyle = 'rgba(18,21,27,.72)';": "ctx.fillStyle = dcCv('zoom-bg');",
        "ctx.fillStyle = '#4a9eff';": "ctx.fillStyle = dcCv('accent');",
        "ctx.strokeStyle = 'rgba(74,158,255,.22)';": "ctx.strokeStyle = dcCv('accent-22');",
        "ctx.strokeStyle = '#4a9eff';": "ctx.strokeStyle = dcCv('accent');",
        "ctx.fillStyle = '#a6adbb';": "ctx.fillStyle = dcCv('text-2');",
        "ctx.strokeStyle = 'rgba(255,255,255,.08)';": "ctx.strokeStyle = dcCv('grid');",
        "ctx.fillStyle = 'rgba(224,86,86,.85)';": "ctx.fillStyle = dcCv('danger-bg');",
        "ctx.strokeStyle = '#e05656';": "ctx.strokeStyle = dcCv('danger');",
        "ctx.fillStyle = '#ffb4b4';": "ctx.fillStyle = dcCv('danger-text');",
        "ctx.fillStyle = isPicked ? '#e8eaee' : '#4a9eff';":
            "ctx.fillStyle = isPicked ? dcCv('text') : dcCv('accent');",
        "if (isPicked) ctx.fillStyle = 'rgba(232,234,238,.14)';":
            "if (isPicked) ctx.fillStyle = dcCv('cell-picked');",
        "else if (isHover) ctx.fillStyle = 'rgba(255,255,255,.05)';":
            "else if (isHover) ctx.fillStyle = dcCv('cell-hover');",
        "ctx.fillStyle = s.isRemark ? '#e8c37a' : '#8b93a3';":
            "ctx.fillStyle = s.isRemark ? dcCv('gold') : dcCv('muted');",
        "ctx.fillStyle = isPicked ? '#e8eaee' : 'rgba(74,158,255,.55)';":
            "ctx.fillStyle = isPicked ? dcCv('text') : dcCv('accent-55');",
        "ctx.fillStyle = isPicked ? '#e8eaee' : 'rgba(74,158,255,.9)';":
            "ctx.fillStyle = isPicked ? dcCv('text') : dcCv('accent-90');",
        "ctx.strokeStyle = isPicked ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.35)';":
            "ctx.strokeStyle = isPicked ? dcCv('stroke-100') : dcCv('stroke-soft');",
        "ctx.strokeStyle = 'rgba(10,12,16,.85)';": "ctx.strokeStyle = dcCv('tooltip-stroke');",
        "ctx.fillStyle = '#6f6653';": "ctx.fillStyle = dcCv('muted-dim');",
        "ctx.fillStyle = 'rgba(166,173,187,.75)';": "ctx.fillStyle = dcCv('muted-75');",
        "ctx.fillStyle = 'rgba(160,170,185,0.8)';": "ctx.fillStyle = dcCv('gray-80');"
    };
    repAll(canvasMap, '画布颜色换成主题变量');

    // ===================== 4. 菜单加「主题」项 + 点击切换 =====================
    replace(
`            // 导入 / 导出
            '<div style="height:1px;background:#2c323d;margin:4px 6px;opacity:.6"></div>' +`,
`            // 主题（深色 / 浅色）
            '<div class="' + PANEL_ID + '-mi" data-mi="theme" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:#a6adbb;white-space:nowrap;user-select:none;">主题：深色</div>' +
            // 导入 / 导出
            '<div style="height:1px;background:#2c323d;margin:4px 6px;opacity:.6"></div>' +`,
        '菜单：主题项'
    );
    replace(
`        // ---- 菜单项：匿名备注 ----
        dataMenuEl.querySelector('[data-mi="remark"]').addEventListener('click', function (ev) {
            ev.stopPropagation();
            openDataMenu(false);
            toggleRemarkPanel();
        });`,
`        // ---- 菜单项：匿名备注 ----
        dataMenuEl.querySelector('[data-mi="remark"]').addEventListener('click', function (ev) {
            ev.stopPropagation();
            openDataMenu(false);
            toggleRemarkPanel();
        });

        // ---- 菜单项：深色 / 浅色主题 ----
        var themeMi = dataMenuEl.querySelector('[data-mi="theme"]');
        if (themeMi) {
            themeMi.addEventListener('click', function (ev) {
                ev.stopPropagation();
                dcApplyTheme(dcIsLight() ? 'dark' : 'light', true);
                dcSyncThemeMenu();
            });
            dcSyncThemeMenu();
        }`,
        '菜单：主题点击切换'
    );

    // ===================== 5. 眼睛按钮（当前UTC日）高亮 =====================
    replace(
`    function refreshDefLeftBtn() {
        if (!defLeftBtn) return;`,
`    function refreshDefLeftBtn() {
        window.__dcRefreshDefLeftBtn = refreshDefLeftBtn;
        if (!defLeftBtn) return;`,
        '记录点按钮刷新函数暴露给 __dcSetView'
    );
    replace(
`            defUtcDayBtn.style.color = utcable ? (dayActive ? '#e8eaee' : '#a6adbb') : '#5c5546';
            defUtcDayBtn.style.borderColor = dayActive ? '#4a9eff' : '#2c323d';`,
`            defUtcDayBtn.style.background = dayActive ? 'var(--accent)' : 'transparent';
            defUtcDayBtn.style.color = !utcable ? 'var(--muted-dim)' : (dayActive ? 'var(--accent-ink)' : 'var(--text-2)');
            defUtcDayBtn.style.borderColor = dayActive ? 'var(--accent)' : 'var(--line-strong)';
            defUtcDayBtn.style.boxShadow = dayActive ? '0 0 12px var(--glow)' : 'none';
            defUtcDayBtn.style.fontWeight = dayActive ? '700' : '400';
            defUtcDayBtn.style.opacity = utcable ? '1' : '.55';
            defUtcDayBtn.setAttribute('aria-pressed', dayActive ? 'true' : 'false');`,
        '眼睛按钮高亮'
    );

    // ===================== 6. __dcSetView 支持 utcDay（截图插件用） =====================
    replace(
`        var slot = leftMarkSlotNow();
        if (opts.spanHours > 0) {`,
`        // dc: 「查看当前UTC日」心电图视图开关（截图插件默认用；指定时间窗时关闭）
        if (opts.utcDay === true && viewMode !== 'bars' && viewMode !== 'pie') {
            dcUtcDayView = true;
            viewSpanMs = 86400000;
            viewEndT = null;
            followLatest = true;
        } else if (opts.utcDay === false || (opts.spanHours > 0 && opts.utcDay !== true)) {
            dcUtcDayView = false;
        } else if (viewMode === 'bars' || viewMode === 'pie') {
            dcUtcDayView = false;
        }
        try { if (window.__dcRefreshDefLeftBtn) window.__dcRefreshDefLeftBtn(); } catch (e) {}
        var slot = leftMarkSlotNow();
        if (opts.spanHours > 0) {`,
        '__dcSetView：utcDay 支持'
    );

    // ===================== 7. 全局 hex → CSS 变量（只处理剩余 DOM 字符串） =====================
    var domMap = {
        '#8b93a3': 'var(--muted,#8b93a3)',
        '#e8eaee': 'var(--text,#e8eaee)',
        '#a6adbb': 'var(--text-2,#a6adbb)',
        '#4a9eff': 'var(--accent,#4a9eff)',
        '#2c323d': 'var(--line-strong,#2c323d)',
        '#252a33': 'var(--line,#252a33)',
        '#1a1e26': 'var(--panel-head,#1a1e26)',
        '#1e222b': 'var(--panel2,#1e222b)',
        '#12151b': 'var(--panel3,#12151b)',
        '#262b35': 'var(--hover,#262b35)',
        '#5c5546': 'var(--muted-dim,#5c5546)',
        '#6f6653': 'var(--muted-dim,#6f6653)',
        '#e8c37a': 'var(--gold,#e8c37a)',
        '#e05656': 'var(--critical,#e05656)',
        '#f08a8a': 'var(--danger-soft,#f08a8a)',
        '#3ddc84': 'var(--good,#3ddc84)',
        '#221b0d': 'var(--surface,#221b0d)',
        '#1b1710': 'var(--panel3,#1b1710)',
        '#2a2318': 'var(--hover,#2a2318)',
        '#221c12': 'var(--card-2,#221c12)',
        '#5d5443': 'var(--muted-dim,#5d5443)',
        'rgba(74,158,255,': 'rgba(var(--accent-rgb,74,158,255),',
        'rgba(255,255,255,0.2)': 'var(--line-strong,rgba(255,255,255,0.2))',
        'rgba(255,255,255,.06)': 'var(--line,rgba(255,255,255,.06))',
        'rgba(255,255,255,.05)': 'var(--line-soft,rgba(255,255,255,.05))'
    };
    repAll(domMap, 'DOM 颜色换成主题变量');
};
