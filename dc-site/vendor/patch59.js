'use strict';
// 独立油猴版：轻量默认查看用户配置、记录范围限制、面板收起动画和“数据统计”展开按钮；以及引擎背景在第一条明确记录前不着色。
module.exports = function (api) {
    const replace = api.replace;
    const transform = api.transform;

    // 面板收起：滑向右下角，展开按钮贴着页面右下角“九九”按钮上方，同尺寸、无图标、文字“数据统计”。
    replace(
        "        document.getElementById(PANEL_ID + '-x').addEventListener('click', function () {\n            panel.style.display = 'none';\n            var ui2 = loadUI() || {};\n            ui2.closed = true;\n            saveUI(ui2);\n            showReopen();\n        });",
        "        document.getElementById(PANEL_ID + '-x').addEventListener('click', function () {\n            var dcR = panel.getBoundingClientRect();\n            panel.style.transformOrigin = '0 0';\n            panel.style.transition = 'transform .22s ease, opacity .22s ease';\n            panel.style.transform = 'translate(' + Math.max(0, window.innerWidth - dcR.left - 70) + 'px,' + Math.max(0, window.innerHeight - dcR.top - 20) + 'px) scale(.08)';\n            panel.style.opacity = '0';\n            panel.style.pointerEvents = 'none';\n            setTimeout(function () {\n                panel.style.display = 'none';\n                panel.style.transition = '';\n                panel.style.transform = '';\n                panel.style.opacity = '';\n                panel.style.pointerEvents = '';\n                var ui2 = loadUI() || {};\n                ui2.closed = true;\n                saveUI(ui2);\n                showReopen();\n            }, 230);\n        });",
        'panel collapse animation'
    );
    replace(
        "    function showReopen() {\n        if (document.getElementById(PANEL_ID + '-reopen')) return;\n        var b = document.createElement('button');\n        b.id = PANEL_ID + '-reopen';\n        b.textContent = '📈 积分变化图';\n        b.style.cssText =\n            'position:fixed;right:14px;bottom:14px;z-index:99999;' +\n            'background:var(--panel3,#12151b);color:var(--text,#e8eaee);border:1px solid var(--accent,#4a9eff);border-radius:8px;' +\n            'padding:6px 12px;font:12px system-ui,sans-serif;cursor:pointer;box-shadow:0 3px 10px rgba(0,0,0,.4)';\n        b.addEventListener('click', function () {\n            var p = document.getElementById(PANEL_ID);\n            if (p) p.style.display = '';\n            b.remove();\n            var ui = loadUI() || {};\n            ui.closed = false;\n            saveUI(ui);\n            render(lastRenderHistory);\n        });\n        document.documentElement.appendChild(b);\n    }",
        "    function showReopen() {\n        if (document.getElementById(PANEL_ID + '-reopen')) return;\n        var b = document.createElement('button');\n        b.id = PANEL_ID + '-reopen';\n        b.textContent = '数据统计';\n        b.title = '展开 Sim.DCStat 数据统计面板';\n        b.style.cssText =\n            'position:fixed;right:18px;bottom:calc(74px + env(safe-area-inset-bottom,0px));z-index:61;height:44px;min-width:44px;padding:0 16px;' +\n            'border:none;border-radius:22px;background:var(--accent,#4a9eff);color:#fff;font:700 14px/1 system-ui,sans-serif;cursor:pointer;' +\n            'box-shadow:0 4px 14px rgba(0,0,0,.18)';\n        b.addEventListener('click', function () {\n            var p = document.getElementById(PANEL_ID);\n            b.remove();\n            if (p) {\n                p.style.display = 'flex';\n                p.style.opacity = '0';\n                p.style.transition = 'opacity .2s ease';\n                requestAnimationFrame(function () { p.style.opacity = '1'; setTimeout(function () { p.style.transition = ''; p.style.opacity = ''; }, 220); });\n                render(lastRenderHistory);\n            }\n            var ui = loadUI() || {};\n            ui.closed = false;\n            saveUI(ui);\n        });\n        document.documentElement.appendChild(b);\n    }",
        'reopen button placement and size'
    );

    // 引擎类型背景：首条明确记录之前不要猜颜色（矩形/渐隐/竖线均由各自分支处理；这里去掉首段兜底的默认着色）。
    replace(
        "        var cur = t0;\n        // 颜色只由“当时生效的引擎类型”决定：蓝=AVX2，橙=官方\n        var kind = evs.length ? (evs[0].kind || 'native') : 'native';\n        for (var i = 0; i < evs.length; i++) {\n            if (evs[i].t <= t0) kind = evs[i].kind || 'native';\n            else break;\n        }",
        "        var cur = t0;\n        // 首条明确记录之前没有可依据的引擎类型，不着色。\n        var kind = null;\n        for (var i = 0; i < evs.length; i++) {\n            if (evs[i].t <= t0) kind = evs[i].kind || 'native';\n            else break;\n        }",
        'engine band no guessed color before first record'
    );
    replace(
        "            if (at > cur) drawEngineBandFill(ctx, xAt(cur), xAt(at), padT, plotH, kind);\n            cur = Math.max(cur, at);\n            kind = ev.kind || 'native';",
        "            if (at > cur && kind) drawEngineBandFill(ctx, xAt(cur), xAt(at), padT, plotH, kind);\n            cur = Math.max(cur, at);\n            kind = ev.kind || 'native';",
        'engine band skip undecided segment'
    );
    replace(
        "                vline.title = '浏览器里的模拟登录，不是上游网站的登录态；可在面板菜单里更换或退出。';",
        "                vline.title = '浏览器里的默认查看设置，不是上游网站的登录态；可在面板菜单里更换或取消。';",
        'default viewer tooltip wording'
    );
    transform(function (code) {
        return code
            .replace('// dc: 浏览器默认查看的用户（模拟登录）。会话在 shim.js；这里只管窗口和排序。', '// dc: 浏览器默认查看的用户。会话在 shim.js；这里只管窗口和排序。')
            .replace('// ================= dc: 默认查看的用户（浏览器模拟登录） =================', '// ================= dc: 默认查看的用户 =================')
            .replace('// dc: 当前默认查看的用户（浏览器模拟登录状态）；没有选择时隐藏。', '// dc: 当前默认查看的用户；没有选择时隐藏。')
            .replace('// dc: shim.js 调用的默认查看用户 API（模拟登录）。会话真源在 localStorage，由 shim 管。', '// dc: shim.js 调用的默认查看用户 API。会话真源在 localStorage，由 shim 管。')
            .replace('// 已认可的在榜具名用户可以暂时在当前榜未上榜；窗口为空也要让模拟登录生效。', '// 已认可的在榜具名用户可以暂时在当前榜未上榜；窗口为空也要让默认查看生效。');
    }, 'default viewer wording in vendor comments');

    // 版本号：油猴独立版递增到 1.79（写回脚本头与版本约定注释）。
    transform(function (code) {
        return code
            .replace('// @version      1.78', '// @version      1.79')
            .replace('// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.78', '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.79');
    }, 'userscript version 1.79');

    // 先计算 nowPts/nowW/nowR，再做全 0 快照与重复快照判断（原版顺序会让独立版读取 undefined）。
    replace(
        "// dc: 上游偶发返回全 0 榜单（站点抽风）→ 直接丢弃，别写进历史（服务端也有同样的判断）\n        var dcAnyPos = false;\n        for (var zi = 0; zi < nowPts.length; zi++) { if (nowPts[zi] > 0) { dcAnyPos = true; break; } }\n        if (!nowPts.length || !dcAnyPos) {\n            console.warn('[WFSim] 上游返回全 0 榜单，本次快照丢弃');\n            return;\n        }\n        var nowPts = top.map(function (r) { return r.pts; });\n        var nowW = top.map(function (r) { return r.week || 0; });\n        var nowR = top.map(function (r) { return r.recent || 0; });",
        "        var nowPts = top.map(function (r) { return r.pts; });\n        var nowW = top.map(function (r) { return r.week || 0; });\n        var nowR = top.map(function (r) { return r.recent || 0; });\n// dc: 上游偶发返回全 0 榜单（站点抽风）→ 直接丢弃，别写进历史（服务端也有同样的判断）\n        var dcAnyPos = false;\n        for (var zi = 0; zi < nowPts.length; zi++) { if (nowPts[zi] > 0) { dcAnyPos = true; break; } }\n        if (!nowPts.length || !dcAnyPos) {\n            console.warn('[WFSim] 上游返回全 0 榜单，本次快照丢弃');\n            return;\n        }",
        'record computes points before zero check'
    );
    // 展开按钮与“九九”同尺寸（90×44）、同右边距、无图标，位于其上方。
    replace(
        "            'position:fixed;right:18px;bottom:calc(74px + env(safe-area-inset-bottom,0px));z-index:61;height:44px;min-width:44px;padding:0 16px;' +\n            'border:none;border-radius:22px;background:var(--accent,#4a9eff);color:#fff;font:700 14px/1 system-ui,sans-serif;cursor:pointer;' +",
        "            'position:fixed;right:18px;bottom:calc(74px + env(safe-area-inset-bottom,0px));z-index:61;height:44px;width:90px;padding:0;display:flex;align-items:center;justify-content:center;' +\n            'border:none;border-radius:22px;background:var(--accent,#4a9eff);color:#fff;font:700 14px/1 system-ui,sans-serif;cursor:pointer;' +",
        'reopen button same size as nona fab'
    );

    // 可见文案统一：上游 → WFSim，技术词换成用户能看懂的表达（仅改会显示在界面上的文字）。
    replace(
        "                ctx.fillText(native ? 'native' : '上游', 0, 0);",
        "                ctx.fillText(native ? 'native' : 'WFSim', 0, 0);",
        'copy: engine band label WFSim'
    );
    replace(
        "        if (engineInfo.fallback) return \"引擎 上游\" + up + \" · native 未就绪\";",
        "        if (engineInfo.fallback) return \"引擎 WFSim\" + up + \" · native 未就绪\";",
        'copy: engine fallback label'
    );
    replace(
        "        return up ? \"引擎 上游\" + up : \"\";",
        "        return up ? \"引擎 WFSim\" + up : \"\";",
        'copy: engine version label'
    );
    replace(
        "btn.title = '当前 #' + val + (nm ? ' ' + nm : '') + ' · 点击选择当前榜单的具名用户；滚轮或左右拖动可调节名次';",
        "btn.title = '当前 #' + val + (nm ? ' ' + nm : '') + ' · 点击选择当前榜单的用户；滚轮或左右拖动可调节名次';",
        'copy: rank picker title'
    );
    replace(
        "vline.textContent = '默认查看 ' + win.name + ' · 当前' + scopeLabel + '第 ' + win.rank + ' 名 · ' + (dcViewerAnchored ? ('相邻 ' + win.items.length + ' 位具名用户（以我为 0）') : '已手动调整显示范围（仍以我为 0）');",
        "vline.textContent = '默认查看 ' + win.name + ' · 当前' + scopeLabel + '第 ' + win.rank + ' 名 · ' + (dcViewerAnchored ? ('相邻 ' + win.items.length + ' 位用户（以我为 0）') : '已手动调整显示范围（仍以我为 0）');",
        'copy: viewer info line'
    );
    replace(
        "vline.title = '浏览器里的默认查看设置，不是上游网站的登录态；可在面板菜单里更换或取消。';",
        "vline.title = '浏览器里的默认查看设置，不是 WFSim 网站的登录态；可在面板菜单里更换或取消。';",
        'copy: viewer title'
    );
    replace(
        "                var na = ld.idA != null ? dcNameForId(ld.idA, '') : '匿名（未公开具名）';\n                var nb = ld.idB != null ? dcNameForId(ld.idB, '') : '匿名（未公开具名）';",
        "                var na = ld.idA != null ? dcNameForId(ld.idA, '') : '匿名（未公开用户名）';\n                var nb = ld.idB != null ? dcNameForId(ld.idB, '') : '匿名（未公开用户名）';",
        'copy: diff anonymous labels'
    );
    replace(
        "                '<span>暂无分差数据：所选的具名锚点未在当前榜公开。</span>';",
        "                '<span>暂无分差数据：所选用户未在当前榜公开。</span>';",
        'copy: diff anchor empty'
    );
    replace(
        "            '<br>上游榜单数据约每 10 分钟更新一次。' +",
        "            '<br>WFSim 榜单数据约每 10 分钟更新一次。' +",
        'copy: about refresh cadence'
    );
    transform(function (code) {
        return code
            .replace(/相邻 ('?\s*\+?\s*win\.items\.length\s*\+?\s*'?)\s*位具名用户/g, '相邻 $1 位用户');
    }, 'copy: vendor remaining 具名 visible strings');
};
