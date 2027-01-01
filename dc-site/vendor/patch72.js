'use strict';
// 电脑端默认面板放大：宽占页面 80%，高度按绘图区约 2.1:1 反推；换 UI 存档键 v3 让旧默认几何失效。
module.exports = function (api) {
    const replace = api.replace;

    replace("    var UI_KEY = 'wfsim-hist-ui-v2';", "    var UI_KEY = 'wfsim-hist-ui-v3';", '面板几何存档键 v3');

    replace(
        "    function saveUI(o) {\n        try { localStorage.setItem(UI_KEY, JSON.stringify(o)); } catch (e) {}\n    }",
        "    function saveUI(o) {\n        try { localStorage.setItem(UI_KEY, JSON.stringify(o)); } catch (e) {}\n    }\n" +
        "    /** 电脑端默认面板：宽度占页面 80%，高度按绘图区约 2.1:1 反推；手机沿用原小面板。 */\n" +
        "    function defaultPanelGeom() {\n" +
        "        var vw = window.innerWidth, vh = window.innerHeight;\n" +
        "        if (vw <= 900) return { left: 40, top: 12, w: 560, h: 380 };\n" +
        "        var w = Math.min(vw - 16, Math.max(280, Math.round(vw * 0.8)));\n" +
        "        var hh = Math.max(240, Math.min(vh - 16, Math.round((w - 100) / 2.1 + 417)));\n" +
        "        return { left: Math.max(4, Math.round((vw - w) / 2)), top: 12, w: w, h: hh };\n" +
        "    }",
        '电脑端默认面板尺寸'
    );
    replace(
        "    function buildPanel() {\n        var ui = loadUI() || {};",
        "    function buildPanel() {\n        var ui = loadUI() || {};\n        var dg = defaultPanelGeom();",
        '读取默认面板几何'
    );
    replace(
        "            'left:' + (ui.left != null ? ui.left : 40) + 'px;' +\n" +
        "            'top:' + (ui.top != null ? ui.top : 12) + 'px;' +\n" +
        "            'width:' + (ui.w || 560) + 'px;' +\n" +
        "            'height:' + (ui.h || 380) + 'px;' +",
        "            'left:' + (ui.left != null ? ui.left : dg.left) + 'px;' +\n" +
        "            'top:' + (ui.top != null ? ui.top : dg.top) + 'px;' +\n" +
        "            'width:' + (ui.w || dg.w) + 'px;' +\n" +
        "            'height:' + (ui.h || dg.h) + 'px;' +",
        '面板尺寸用默认几何'
    );

    replace('// @version      1.81', '// @version      1.82', 'userscript version 1.82');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.81',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.82',
        'userscript version note 1.82'
    );
};
