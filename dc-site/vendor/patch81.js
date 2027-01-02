'use strict';
// 时间选区：只有泳道强制限定在当前榜单内；其它模式只是默认选 3 / 7 / 15 天（最早到榜单开始），
// 手动拖动可以继续往前看历史，不再被 3 / 7 / 15 天和榜单开始时间卡住。
module.exports = function (api) {
    const replace = api.replace;

    // 1. 去掉 applyWindow 里手动拖动的硬限幅（泳道自己的限幅在别的分支，保留）
    replace(
        "        var dcScopeMaxSpan = (scopeMode === 'week') ? 3 * 86400e3 : (scopeMode === 'month' ? 7 * 86400e3 : 15 * 86400e3);\n" +
        "        var dcScopeFloor = scopeStartT(tMax);\n" +
        "        if (dcScopeFloor == null || dcScopeFloor < tMin) dcScopeFloor = tMin;\n" +
        "        if (t0 < dcScopeFloor) t0 = dcScopeFloor;\n" +
        "        if (t1 - t0 > dcScopeMaxSpan) { t0 = t1 - dcScopeMaxSpan; if (t0 < dcScopeFloor) t0 = dcScopeFloor; }\n" +
        "        if (t1 - t0 < minSpan) t1 = Math.min(tMax, t0 + minSpan);\n",
        '',
        '时间选区去掉硬限幅'
    );

    // 2. 默认选区：周/月榜向前 3/7 天，但最早只到本期榜单开始；总榜 15 天。
    replace(
        "    // dc: 每个榜单的默认时间选区：\n" +
        "    //   周榜 = min(3 天, 本周已过时间)，月榜 = 7 天，总榜 = 5 天。\n" +
        "    function defaultScopeSpan(now) {\n" +
        "        var DAY = 86400e3;\n" +
        "        if (scopeMode === 'week') {\n" +
        "            var bs = scopeStartT(now);\n" +
        "            var elapsed = (bs != null) ? Math.max(3600e3, now - bs) : 3 * DAY;\n" +
        "            return Math.max(3600e3, Math.min(3 * DAY, elapsed));\n" +
        "        }\n" +
        "        if (scopeMode === 'month') return 7 * DAY;\n" +
        "        // dc: 总榜默认 15 天（原来是 5 天），和「周榜 3 天 / 月榜 7 天」同一套口径。\n" +
        "        return 15 * DAY;\n" +
        "    }",
        "    // dc: 每个榜单的默认时间选区（只影响默认，不限制手动回看）：\n" +
        "    //   周榜 = min(3 天, 本周已过时间)，月榜 = min(7 天, 本月已过时间)，总榜 = 15 天。\n" +
        "    function defaultScopeSpan(now) {\n" +
        "        var DAY = 86400e3;\n" +
        "        if (scopeMode === 'week' || scopeMode === 'month') {\n" +
        "            var base = (scopeMode === 'week') ? 3 * DAY : 7 * DAY;\n" +
        "            var bs = scopeStartT(now);\n" +
        "            var elapsed = (bs != null) ? Math.max(3600e3, now - bs) : base;\n" +
        "            return Math.max(3600e3, Math.min(base, elapsed));\n" +
        "        }\n" +
        "        // dc: 总榜默认 15 天（原来是 5 天），和「周榜 3 天 / 月榜 7 天」同一套口径。\n" +
        "        return 15 * DAY;\n" +
        "    }",
        '默认选区最早到榜单开始'
    );

    replace('// @version      1.90', '// @version      1.91', 'userscript version 1.91');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.90',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.91',
        'userscript version note 1.91'
    );
};
