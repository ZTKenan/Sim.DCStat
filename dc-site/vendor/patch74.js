'use strict';
// 交互卡顿：Tampermonkey 沙箱里每次全局查找都要过一层代理（实测比页面内慢百倍以上），
// 把常用全局作为参数传进主闭包变成局部变量；再缓存局部采样间隔、把连续拖动合并到一帧。
module.exports = function (api) {
    const replace = api.replace;
    const transform = api.transform;

    const GLOBALS = ['Math', 'Date', 'parseInt', 'parseFloat', 'Number', 'String', 'Boolean', 'JSON', 'Object', 'Array',
        'isNaN', 'isFinite', 'RegExp', 'Error', 'Promise', 'WeakMap', 'document', 'window', 'localStorage',
        'sessionStorage', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
        'cancelAnimationFrame', 'performance', 'console', 'Blob', 'URL', 'fetch', 'navigator', 'Event', 'MouseEvent',
        'CustomEvent', 'KeyboardEvent', 'Element', 'HTMLElement', 'Node', 'getComputedStyle', 'location', 'matchMedia',
        'Intl', 'devicePixelRatio', 'XMLHttpRequest'];
    const HEAD = "(function () {\n    'use strict';\n";

    transform(function (code) {
        if (code.split(HEAD).length !== 2) throw new Error('主闭包开头锚点异常');
        code = code.replace(HEAD, '(function (' + GLOBALS.join(', ') + ") {\n    'use strict';\n");
        if (!/\}\)\(\);\s*$/.test(code)) throw new Error('主闭包结尾锚点异常');
        code = code.replace(/\}\)\(\);\s*$/, '})(' + GLOBALS.join(', ') + ');\n');
        return code;
    }, '常用全局提为闭包参数');

    // 局部采样间隔：同一条序列里每个下标最多被问两次，缓存住
    replace(
        '    function dcLocalStepMs(arr, idx) {\n        if (!arr || arr.length < 2) return 10 * 60000;\n        var ds = [];\n        var from = Math.max(1, idx - 4), to = Math.min(arr.length - 1, idx + 4);\n        for (var j = from; j <= to; j++) {\n            var dt = arr[j].t - arr[j - 1].t;\n            if (dt > 0) ds.push(dt);\n        }\n        if (!ds.length) return 10 * 60000;\n        ds.sort(function (a, b) { return a - b; });\n        return ds[ds.length >> 1];\n    }',
        '    var dcStepCache = new WeakMap();\n' +
        '    function dcLocalStepMs(arr, idx) {\n' +
        '        if (!arr || arr.length < 2) return 10 * 60000;\n' +
        '        var c = dcStepCache.get(arr);\n' +
        '        if (!c) { c = new Array(arr.length); dcStepCache.set(arr, c); }\n' +
        '        var hit = c[idx];\n' +
        '        if (hit !== undefined) return hit;\n' +
        '        var ds = [];\n' +
        '        var from = Math.max(1, idx - 4), to = Math.min(arr.length - 1, idx + 4);\n' +
        '        for (var j = from; j <= to; j++) {\n' +
        '            var dt = arr[j].t - arr[j - 1].t;\n' +
        '            if (dt > 0) ds.push(dt);\n' +
        '        }\n' +
        '        var out = 10 * 60000;\n' +
        '        if (ds.length) {\n' +
        '            ds.sort(function (a, b) { return a - b; });\n' +
        '            out = ds[ds.length >> 1];\n' +
        '        }\n' +
        '        c[idx] = out;\n' +
        '        return out;\n' +
        '    }',
        '局部采样间隔缓存'
    );

    // 连续拖动（时间选区、平滑滑块、名次下拉）合并到下一帧，只画一次
    replace(
        '    function render(history) {',
        '    var dcRenderPending = 0;\n' +
        '    function dcScheduleRender() {\n' +
        '        if (dcRenderPending) return;\n' +
        '        dcRenderPending = requestAnimationFrame(function () {\n' +
        '            dcRenderPending = 0;\n' +
        '            render(lastRenderHistory);\n' +
        '        });\n' +
        '    }\n' +
        '    function render(history) {',
        '连续拖动合并到一帧'
    );
    transform(function (code) {
        const from = '            render(lastRenderHistory);\n        });';
        const n = code.split(from).length - 1;
        if (!n) throw new Error('交互重绘锚点缺失');
        return code.split(from).join('            dcScheduleRender();\n        });');
    }, '交互事件改用合并重绘');
    replace(
        '        refreshDefLeftBtn();\n        render(lastRenderHistory);\n    };',
        '        refreshDefLeftBtn();\n        dcScheduleRender();\n    };',
        '时间选区拖动改用合并重绘'
    );
};
