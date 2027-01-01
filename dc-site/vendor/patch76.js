'use strict';
// 砍掉加速豁免（菜单项 + 窗口 + 计数），并修正几处统计口径：
//   · 掉分判断改按人比较，不再按下标（名次换位会被误判成掉分）
//   · 独立版排名/目录不含匿名用户，历史里的匿名行一并清掉
//   · 时间选区按榜单限制：起点不早于本期榜单开始，跨度上限 3 / 7 / 15 天
module.exports = function (api) {
    const replace = api.replace;
    const transform = api.transform;

    // ---- 1. 加速豁免：删菜单项、删点击处理、删计数、删窗口 ----
    replace(
        "            // 加速豁免\n" +
        "            '<div class=\"' + PANEL_ID + '-mi\" data-mi=\"exempt\" style=\"padding:4px 8px;border-radius:4px;' +\n" +
        "            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;\">加速豁免' +\n" +
        "            '<span id=\"' + PANEL_ID + '-exemptn\" style=\"color:var(--muted,#8b93a3)\"></span></div>' +\n",
        '',
        '删加速豁免菜单项'
    );
    replace(
        "        // ---- 菜单项：加速豁免 ----\n        dataMenuEl.querySelector('[data-mi=\"exempt\"]').addEventListener('click', function (ev) {\n            ev.stopPropagation();\n            openDataMenu(false);\n            toggleExemptPanel();\n        });\n\n",
        '',
        '删加速豁免点击处理'
    );
    replace(
        "        // 菜单上的计数：手动豁免了几个\n        function refreshExemptMenuCount() {\n            var span = dataMenuEl.querySelector('#' + PANEL_ID + '-exemptn');\n            if (!span) return;\n            var cfg = loadExemptCfg();\n            var n = exemptIds().length;\n            span.textContent = n ? ' (' + n + (cfg.auto ? '+榜首' : '') + ')' : (cfg.auto ? ' (榜首)' : '');\n        }\n        exemptMenuCountFn = refreshExemptMenuCount;\n        refreshExemptMenuCount();\n\n",
        '',
        '删加速豁免菜单计数'
    );
    replace('菜单：图像平滑自定义调节 / 用户备注 / 绕缓存 / 加速豁免 / 采样间隔 / 导出',
        '菜单：图像平滑自定义调节 / 用户备注 / 绕缓存 / 采样间隔 / 导出', '菜单提示文案去掉加速豁免');
    transform(function (code) {
        const from = code.indexOf('    // ---------- 加速豁免窗口 ----------');
        const to = code.indexOf('    function closeExemptPanel() {');
        if (from < 0 || to < 0 || to < from) throw new Error('加速豁免窗口锚点异常');
        const end = code.indexOf('\n    }\n', to + 10);
        if (end < 0) throw new Error('加速豁免窗口结尾异常');
        return code.slice(0, from) + code.slice(end + 7);
    }, '删加速豁免窗口');

    // ---- 2. 掉分判断按人比较 ----
    transform(function (code) {
        const marker = '            // ★ 只比较前 TOP_N 位（总榜部分位置稳定；后面追加的周/月榜用户成员会变动）\n';
        const at = code.indexOf(marker);
        if (at < 0) throw new Error('掉分锚点缺失');
        const head = marker +
            '            var dcPrevPts = {};\n' +
            '            var dcPrevNames = loadIdNames();\n' +
            '            if (Array.isArray(last.i)) {\n' +
            '                for (var dp = 0; dp < last.i.length && dp < last.p.length; dp++) {\n' +
            '                    var dpName = dcPrevNames[last.i[dp]] || dcPrevNames[String(last.i[dp])];\n' +
            '                    if (dpName) dcPrevPts[dpName] = last.p[dp];\n' +
            '                }\n' +
            '            }\n';
        code = code.slice(0, at) + head + code.slice(at + marker.length);
        const line = '                if (top[d].pts < last.p[d]) dropped++;';
        if (code.split(line).length !== 2) throw new Error('掉分行锚点缺失');
        return code.replace(line,
            '                var dqName = dcShowName(top[d].name);\n' +
            '                if (dqName && dcPrevPts[dqName] != null && top[d].pts < dcPrevPts[dqName]) dropped++;');
    }, '掉分按人比较');

    // ---- 3. 独立版：排名和选人目录都不含匿名用户 ----
    transform(function (code) {
        const anchor = '        var allRows = Object.keys(byKey).map(function (k) { return byKey[k]; });';
        if (code.split(anchor).length !== 2) return code;
        return code.replace(anchor,
            '        function isNamedRow(r) { var nm = String((r && r.name) || \'\').trim(); return !!nm && nm.indexOf(\'匿名\') !== 0; }\n' +
            '        var allRows = Object.keys(byKey).map(function (k) { return byKey[k]; }).filter(isNamedRow);');
    }, '独立版排名去掉匿名');
    transform(function (code) {
        const dup = "        function isNamedRow(r) { var nm = String((r && r.name) || '').trim(); return !!nm && nm.indexOf('匿名') !== 0; }\n";
        const first = code.indexOf(dup);
        if (first < 0) return code;
        const second = code.indexOf(dup, first + dup.length);
        if (second < 0) return code;
        return code.slice(0, second) + code.slice(second + dup.length);
    }, '去掉重复的 isNamedRow');
    transform(function (code) {
        const anchor = '    function dcIsBlockedRow(row) {\n        if (!row || !dcBlockedRows.length) return false;';
        if (code.split(anchor).length !== 2) return code;
        return code.replace(anchor,
            '    function dcIsBlockedRow(row) {\n' +
            '        if (row && /^匿名/.test(String(row.name == null ? \'\' : row.name))) return true;   // 匿名用户不记录\n' +
            '        if (!row || !dcBlockedRows.length) return false;');
    }, '匿名用户按不记录处理');

    // ---- 4. 时间选区：起点不早于本期榜单，跨度上限 3 / 7 / 15 天 ----
    replace(
        "        viewSpanMs = t1 - t0;\n        viewEndT = t1;",
        "        var dcScopeMaxSpan = (scopeMode === 'week') ? 3 * 86400e3 : (scopeMode === 'month' ? 7 * 86400e3 : 15 * 86400e3);\n" +
        "        var dcScopeFloor = scopeStartT(tMax);\n" +
        "        if (dcScopeFloor == null || dcScopeFloor < tMin) dcScopeFloor = tMin;\n" +
        "        if (t0 < dcScopeFloor) t0 = dcScopeFloor;\n" +
        "        if (t1 - t0 > dcScopeMaxSpan) { t0 = t1 - dcScopeMaxSpan; if (t0 < dcScopeFloor) t0 = dcScopeFloor; }\n" +
        "        if (t1 - t0 < minSpan) t1 = Math.min(tMax, t0 + minSpan);\n" +
        "        viewSpanMs = t1 - t0;\n        viewEndT = t1;",
        '时间选区按榜单限幅'
    );

    replace('// @version      1.85', '// @version      1.86', 'userscript version 1.86');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.85',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.86',
        'userscript version note 1.86'
    );
};
