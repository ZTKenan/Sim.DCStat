'use strict';
// 1) 主题切换提速：调色板按主题缓存，生成颜色时把 Math 提到局部，避免热循环里反复读全局。
// 2) 积分图竖直掉榜线不再伸到 0 以下：y 轴下限钳到 0，掉榜虚线落在 0 线上。
module.exports = function (api) {
    const replace = api.replace;

    // ---- 调色板按主题缓存 ----
    replace(
        '    var COLOR_A = generatePalette(24);',
        "    var dcPaletteCache = { dark: null, light: null };\n    var COLOR_A = (dcPaletteCache[dcIsLight() ? 'light' : 'dark'] = generatePalette(24));",
        '调色板首次生成即缓存'
    );
    replace(
        '    function dcRefreshPalette() {\n        COLOR_A = generatePalette(24);',
        "    function dcRefreshPalette() {\n        var dcKey = dcIsLight() ? 'light' : 'dark';\n        if (!dcPaletteCache[dcKey]) dcPaletteCache[dcKey] = generatePalette(24);\n        COLOR_A = dcPaletteCache[dcKey];",
        '调色板缓存复用'
    );

    // ---- 调色板生成：全局 Math 提到局部 ----
    replace(
        '    function hslToHex(h, s, l) {\n        s /= 100; l /= 100;\n        var c = (1 - Math.abs(2 * l - 1)) * s;\n        var x = c * (1 - Math.abs((h / 60) % 2 - 1));\n        var m = l - c / 2;',
        '    function hslToHex(h, s, l) {\n        var abs = Math.abs, round = Math.round;\n        s /= 100; l /= 100;\n        var c = (1 - abs(2 * l - 1)) * s;\n        var x = c * (1 - abs((h / 60) % 2 - 1));\n        var m = l - c / 2;',
        'hslToHex Math 本地化'
    );
    replace('            var n = Math.round((v + m) * 255);', '            var n = round((v + m) * 255);', 'hslToHex round 本地化');
    replace(
        '        function hexRgb(c) {\n            return [parseInt(c.substr(1, 2), 16), parseInt(c.substr(3, 2), 16), parseInt(c.substr(5, 2), 16)];\n        }\n        // 加权 RGB 距离（人眼对绿更敏感）\n        function dist(a, b) {\n            var x = hexRgb(a), y = hexRgb(b);\n            var dr = x[0] - y[0], dg = x[1] - y[1], db = x[2] - y[2];\n            return Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db);\n        }',
        '        var dcSqrt = Math.sqrt;\n        function hexRgb(c) {\n            function h2(i) {\n                var a = c.charCodeAt(i), b = c.charCodeAt(i + 1);\n                a = a >= 97 ? a - 87 : (a >= 65 ? a - 55 : a - 48);\n                b = b >= 97 ? b - 87 : (b >= 65 ? b - 55 : b - 48);\n                return a * 16 + b;\n            }\n            return [h2(1), h2(3), h2(5)];\n        }\n        // 加权 RGB 距离（人眼对绿更敏感）\n        function dist(a, b) {\n            var x = hexRgb(a), y = hexRgb(b);\n            var dr = x[0] - y[0], dg = x[1] - y[1], db = x[2] - y[2];\n            return dcSqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db);\n        }',
        '调色板距离计算去全局查找'
    );

    // ---- 积分图：纵轴下限不越过 0，掉榜线落在 0 线上 ----
    replace(
        '            var padV = (maxV - minV) * 0.08;\n            minV -= padV; maxV += padV;',
        '            var padV = (maxV - minV) * 0.08;\n            minV = (minV >= 0 && minV - padV < 0) ? 0 : (minV - padV);\n            maxV += padV;',
        '积分图纵轴下限钳到 0'
    );
    replace(
        '                    tolPx: (viewMode === \'pts\') ? 0 : rateTolPx,\n                    curve: (viewMode === \'pts\') ? false : !!dcReadCurve,\n                    color: color, dotRadius: 1.8, dropY: padT + plotH',
        '                    tolPx: (viewMode === \'pts\') ? 0 : rateTolPx,\n                    curve: (viewMode === \'pts\') ? false : !!dcReadCurve,\n                    color: color, dotRadius: 1.8, dropY: yAt(0)',
        '掉榜线落在 0 线上'
    );

    replace('// @version      1.82', '// @version      1.83', 'userscript version 1.83');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.82',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.83',
        'userscript version note 1.83'
    );
};
