'use strict';
// 面板默认尺寸改成按窗口高度取：网页版 65%，脚本版 45%；宽度按绘图区约 2.1:1 反推。
module.exports = function (api) {
    const replace = api.replace;

    replace(
        '    /** 电脑端默认面板：宽度占页面 80%，高度按绘图区约 2.1:1 反推；手机沿用原小面板。 */\n' +
        '    function defaultPanelGeom() {\n' +
        '        var vw = window.innerWidth, vh = window.innerHeight;\n' +
        '        if (vw <= 900) return { left: 40, top: 12, w: 560, h: 380 };\n' +
        '        var w = Math.min(vw - 16, Math.max(280, Math.round(vw * 0.8)));\n' +
        '        var hh = Math.max(240, Math.min(vh - 16, Math.round((w - 100) / 2.1 + 417)));\n' +
        '        return { left: Math.max(4, Math.round((vw - w) / 2)), top: 12, w: w, h: hh };\n' +
        '    }',
        '    /** 脚本版默认面板：高度占窗口 45%，宽度按绘图区约 2.1:1 反推；手机沿用原小面板。 */\n' +
        '    function defaultPanelGeom() {\n' +
        '        var vw = window.innerWidth, vh = window.innerHeight;\n' +
        '        if (vw <= 900) return { left: 40, top: 12, w: 560, h: 380 };\n' +
        '        var h = Math.max(300, Math.min(vh - 16, Math.round(vh * 0.45)));\n' +
        '        var w = Math.max(420, Math.min(vw - 16, Math.round((h - 230) * 2.1 + 100)));\n' +
        '        return { left: Math.max(4, Math.round((vw - w) / 2)), top: 12, w: w, h: h };\n' +
        '    }',
        '脚本版默认面板尺寸'
    );
    replace("    var UI_KEY = 'wfsim-hist-ui-v3';", "    var UI_KEY = 'wfsim-hist-ui-v5';", '面板几何存档键 v5');
    replace('// @version      1.83', '// @version      1.85', 'userscript version 1.85');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.83',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.85',
        'userscript version note 1.85'
    );
};
