'use strict';
// 站点版历史由 shim 从 /api/bootstrap 取回后放进 window.__dcHistory（内存），
// localStorage 装不下时（30 天快照已超过 5MB 配额）脚本也能照常画图。
module.exports = function (api) {
    const replace = api.replace;

    replace(
        "    function loadHistory() {\n" +
        "        if (memHistory) return memHistory;\n" +
        "        var arr = null;\n" +
        "        try { arr = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { arr = null; }\n",
        "    function loadHistory() {\n" +
        "        if (memHistory) return memHistory;\n" +
        "        var arr = null;\n" +
        "        if (Array.isArray(window.__dcHistory)) arr = window.__dcHistory;\n" +
        "        else { try { arr = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { arr = null; } }\n",
        '站点模式优先用内存里的历史'
    );

    replace('// @version      1.91', '// @version      1.92', 'userscript version 1.92');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.91',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.92',
        'userscript version note 1.92'
    );
};
