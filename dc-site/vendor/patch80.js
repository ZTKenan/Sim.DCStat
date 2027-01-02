'use strict';
// 上线规格修正（2027-01-02，审读落地后的生产规格审查）：
//   1. 图例转义：分差图例与通用图例里的用户名/备注先过 dcEscHtml 再拼 innerHTML / title（名字来自上游，不能当可信 HTML）。
//   2. 周榜/月榜日界跟随 WFSim 的 UTC 日：周一 00:00 UTC、每月 1 日 00:00 UTC（北京 08:00），
//      不再按浏览器本地 08:00 算；与服务端 reset-flags.js 同口径。
//   3. 独立版选人窗：按审读稿规范只能点 × 或 Esc 关闭，去掉点遮罩关闭。
//   4. 清理死代码：备注面板（菜单入口早已删除，零引用）、maintainRemarks、displayNameAt/displayNameHtml。
//   5. 菜单按钮 tooltip 去掉「用户备注」；「查看当前UTC日」tooltip 不再写「本地 08:00」。
//   6. 版本号 1.89 → 1.90。
module.exports = function (api) {
    const replace = api.replace;
    const transform = api.transform;
    const standalone = !!api.standalone;

    // 把 [startAnchor 起, endAnchor 前) 整段换成 replacement；两个锚点都必须唯一，且 end 在 start 之后。
    function replaceBetween(code, startAnchor, endAnchor, replacement, label) {
        const i = code.indexOf(startAnchor);
        if (i < 0 || code.indexOf(startAnchor, i + 1) >= 0) throw new Error(label + '：起始锚点不是恰好一次');
        const j = code.indexOf(endAnchor, i);
        if (j < 0 || code.indexOf(endAnchor, j + 1) >= 0) throw new Error(label + '：结束锚点不是恰好一次');
        return code.slice(0, i) + replacement + code.slice(j);
    }

    // ---- 1. 图例转义 ----
    replace(
        "                var nmA = infoA.isRemark\n                    ? '<i style=\"font-style:italic;color:var(--gold,#e8c37a);\">' + infoA.name + '</i>'\n                    : infoA.name;\n                var nmB = infoB.isRemark\n                    ? '<i style=\"font-style:italic;color:var(--gold,#e8c37a);\">' + infoB.name + '</i>'\n                    : infoB.name;",
        "                // 名字 / 备注来自上游或本地输入，拼进 innerHTML 前必须转义\n                var nmA = infoA.isRemark\n                    ? '<i style=\"font-style:italic;color:var(--gold,#e8c37a);\">' + dcEscHtml(infoA.name) + '</i>'\n                    : dcEscHtml(infoA.name);\n                var nmB = infoB.isRemark\n                    ? '<i style=\"font-style:italic;color:var(--gold,#e8c37a);\">' + dcEscHtml(infoB.name) + '</i>'\n                    : dcEscHtml(infoB.name);",
        '图例转义：分差图例名字'
    );
    replace(
        "                    '<span title=\"' + nm + '（当前第' + p.rank + '名' + tipExtra + '）\" style=\"' + itStyle + '\">' +",
        "                    '<span title=\"' + dcEscHtml(nm) + '（当前第' + p.rank + '名' + tipExtra + '）\" style=\"' + itStyle + '\">' +",
        '图例转义：通用图例 title'
    );
    replace(
        "                    (p.rank != null ? p.rank : '?') + '</span>' +\n                    nm +\n                    '</span>'",
        "                    (p.rank != null ? p.rank : '?') + '</span>' +\n                    dcEscHtml(nm) +\n                    '</span>'",
        '图例转义：通用图例正文'
    );

    // ---- 2. 周榜 / 月榜日界改 UTC ----
    transform(function (code) {
        return replaceBetween(code,
            "    // ★ 榜单开始时刻：周榜 = 本地周一 08:00，月榜 = 本地每月 1 日 08:00，总榜不限\n    function scopeStartT(now) {",
            "    // dc: 泳道时间轴 = 当前周/月的完整跨度。",
            "    // ★ 榜单开始时刻：周榜 = 周一 00:00 UTC，月榜 = 每月 1 日 00:00 UTC（北京时间 08:00），总榜不限。\n" +
            "    //   跟随 WFSim 的 UTC 日界，与服务端 reset-flags.js 同口径，不随浏览器时区漂移。\n" +
            "    function scopeStartT(now) {\n" +
            "        if (scopeMode !== 'week' && scopeMode !== 'month') return null;\n" +
            "        var d = new Date(now);\n" +
            "        var today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());\n" +
            "        var dow = new Date(today).getUTCDay();\n" +
            "        var start;\n" +
            "        if (scopeMode === 'week') {\n" +
            "            start = today - (dow === 0 ? 6 : dow - 1) * 86400e3;\n" +
            "        } else {\n" +
            "            start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);\n" +
            "        }\n" +
            "        // 还没到本期的清榜时刻 → 用上一期\n" +
            "        if (start > now) {\n" +
            "            if (scopeMode === 'week') start -= 7 * 86400e3;\n" +
            "            else start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);\n" +
            "        }\n" +
            "        return start;\n" +
            "    }\n\n",
            'scopeStartT 日界');
    }, '周/月榜起点改 UTC');
    replace(
        "        else { var d = new Date(bs); d.setMonth(d.getMonth() + 1); next = d.getTime(); }",
        "        else { var bd = new Date(bs); next = Date.UTC(bd.getUTCFullYear(), bd.getUTCMonth() + 1, 1); }",
        '泳道月轴下一期按 UTC 算'
    );
    transform(function (code) {
        return replaceBetween(code,
            "    function resetCrossed(prevT, t, scope) {",
            "    function isBreakAt(flags, mode, scope, prevT, t) {",
            "    function resetCrossed(prevT, t, scope) {\n" +
            "        if (typeof prevT !== 'number' || typeof t !== 'number' || prevT >= t) return false;\n" +
            "        var d = new Date(t);\n" +
            "        var y = d.getUTCFullYear(), m = d.getUTCMonth();\n" +
            "        if (scope === 'week') {\n" +
            "            var dow = d.getUTCDay();\n" +
            "            var wb = Date.UTC(y, m, d.getUTCDate()) - (dow === 0 ? 6 : dow - 1) * 86400e3;\n" +
            "            if (wb > t) wb -= 7 * 86400e3;\n" +
            "            return prevT < wb && wb <= t;\n" +
            "        }\n" +
            "        if (scope === 'month') {\n" +
            "            var mb = Date.UTC(y, m, 1);\n" +
            "            if (mb > t) mb = Date.UTC(y, m - 1, 1);\n" +
            "            return prevT < mb && mb <= t;\n" +
            "        }\n" +
            "        return false;\n" +
            "    }\n",
            'resetCrossed 日界');
    }, '清榜断线判断改 UTC');
    transform(function (code) {
        return replaceBetween(code,
            "        // ★ 本周清榜时间（本地时间周一 08:00——与匿名 key 轮换同时刻）",
            "        var dropped = 0;\n        var isResetWindow = false;",
            "        // ★ 本周清榜时间：周一 00:00 UTC（北京 08:00）——与 WFSim 匿名 key 按 UTC 日轮换同时刻。\n" +
            "        // 一律按 UTC 算，不随浏览器时区漂移（与服务端 reset-flags.js 同口径）。\n" +
            "        var utcDay0 = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());\n" +
            "        var utcDow = new Date(utcDay0).getUTCDay();\n" +
            "        var weekResetT = utcDay0 - (utcDow === 0 ? 6 : utcDow - 1) * 86400e3;\n" +
            "        if (nowT < weekResetT) weekResetT -= 7 * 86400e3;\n\n" +
            "        // 本月清榜时间：每月 1 日 00:00 UTC\n" +
            "        var monthResetT = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1);\n" +
            "        if (nowT < monthResetT) monthResetT = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - 1, 1);\n\n",
            '采样清榜检测日界');
    }, '采样清榜检测改 UTC');
    // 文案与注释同步
    replace(
        "'查看当前UTC日：时间轴固定为当前 UTC 日（本地 08:00 至次日 08:00）。\\n' +",
        "'查看当前UTC日：时间轴固定为当前 UTC 日（UTC 0 点至次日 0 点，即北京时间 08:00）。\\n' +",
        '「查看当前UTC日」tooltip 不再写本地 08:00'
    );
    replace("固定为当前 UTC 日的 24 小时窗口（本地 08:00 至次日 08:00）", "固定为当前 UTC 日的 24 小时窗口（UTC 0 点至次日 0 点）", 'UTC 日视图注释');
    replace("匿名用户每天 8 点换 key、匹配不可靠，保险起见断开。", "匿名用户每天 UTC 0 点（北京 08:00）换 key、匹配不可靠，保险起见断开。", '跨天断线注释');
    replace("（本地周一 08:00 / 每月 1 日 08:00）", "（周一 00:00 UTC / 每月 1 日 00:00 UTC）", '榜单限制注释');
    replace("（周一 / 1 号 08:00）", "（周一 / 1 号 00:00 UTC）", '泳道范围注释');
    replace("次日 08:00 就会把同一个人当成新用户", "次日 UTC 0 点（北京 08:00）就会把同一个人当成新用户", '重连注释');

    // ---- 5. 菜单按钮 tooltip（网站版会被 shim 改写，这里保证独立版也不再提「用户备注」）----
    replace(
        "title=\"菜单：图像平滑自定义调节 / 用户备注 / 采样间隔 / 导出\"",
        "title=\"菜单：采样间隔 / 纵轴分界 / 图像平滑自定义调节 / 主题 / 导入 / 导出 / 引擎标记 / 默认查看\"",
        '菜单按钮 tooltip 去掉用户备注'
    );

    // ---- 4. 死代码 ----
    transform(function (code) {
        return replaceBetween(code,
            "    // ★ 备注重匹配（类似跨天匹配）：备注绑定的 id 消失",
            "    function loadProfiles() {",
            "",
            'maintainRemarks');
    }, '删除 maintainRemarks（零调用）');
    replace(
        "    // ---------- 匿名备注：独立浮动窗口 ----------\n    var remarkPanelEl = null;\n\n    function ensureRemarkStyle() {",
        "    // ---------- 备注 / 采样间隔窗口共用的滚动条与输入框样式 ----------\n    function ensureRemarkStyle() {",
        '备注面板：节头与变量'
    );
    transform(function (code) {
        return replaceBetween(code,
            "    function buildRemarkPanel() {",
            "    // ---------- 采样间隔（分层降采样）设置 ----------",
            "",
            '备注面板 UI');
    }, '删除备注面板 UI（入口已删，零引用）');
    transform(function (code) {
        return replaceBetween(code,
            "    // ★ 列出当前总榜前 20 的匿名用户，支持填写备注（备注用斜体）",
            "    function updateLegendUI() {",
            "",
            'updateRemarkUI');
    }, '删除 updateRemarkUI（零调用）');
    transform(function (code) {
        return replaceBetween(code,
            "    function displayNameAt(rank) {",
            "    // dc: 「查看当前UTC日」心电图共用：前一天点映射到当天 24 小时窗口，当天数据覆盖前一天",
            "\n",
            'displayNameAt/Html');
    }, '删除未使用的 displayNameAt/displayNameHtml');

    // ---- 3. 独立版选人窗：只能点 × 或 Esc 关闭 ----
    if (standalone) {
        replace(
            "                var old = document.getElementById('dc-standalone-viewer-dialog'); if (old) old.remove();",
            "                var old = document.getElementById('dc-standalone-viewer-dialog');\n" +
            "                if (old) { if (old._dcEsc) document.removeEventListener('keydown', old._dcEsc, true); old.remove(); }",
            '独立版选人窗：重开时摘掉旧 Esc 监听'
        );
        replace(
            "                    dlg.remove(); if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory);",
            "                    closePicker(); if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory);",
            '独立版选人窗：选中后走 closePicker'
        );
        replace(
            "                box.querySelector('[data-dc-close]').addEventListener('click', function () { dlg.remove(); });\n" +
            "                dlg.addEventListener('click', function (ev) { if (ev.target === dlg) dlg.remove(); });\n" +
            "                draw(); inp.focus();",
            "                // 审读稿规范：小窗口只能点右上角 × 或按 Esc 关闭，点遮罩空白不关\n" +
            "                function closePicker() { document.removeEventListener('keydown', onEsc, true); dlg.remove(); }\n" +
            "                function onEsc(ev) { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closePicker(); } }\n" +
            "                dlg._dcEsc = onEsc;\n" +
            "                box.querySelector('[data-dc-close]').addEventListener('click', closePicker);\n" +
            "                document.addEventListener('keydown', onEsc, true);\n" +
            "                draw(); inp.focus();",
            '独立版选人窗：Esc 关闭、去遮罩关闭'
        );
    }

    // ---- 6. 版本号 ----
    replace('// @version      1.89', '// @version      1.90', 'userscript version 1.90');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.89',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.90',
        'userscript version note 1.90'
    );
};
