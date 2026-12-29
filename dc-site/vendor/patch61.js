'use strict';
// 图像平滑：把窗口上限从 12 小时放宽到 24 小时，减弱保边权重造成的锯齿，并允许更大的采样间隔。
module.exports = function (api) {
    const replace = api.replace;
    replace(
        'rateSmoothWindowH = Math.max(0, Math.min(12, rd.windowH));',
        'rateSmoothWindowH = Math.max(0, Math.min(24, rd.windowH));',
        'smoothing load window max 24'
    );
    replace(
        '        var baseWin = 0.5 + 11.5 * Math.pow(u, 1.25);\n        var cap = Math.max(0.5, spanH * 0.20);\n        var winH = Math.max(0.5, Math.min(12, baseWin, cap));',
        '        var baseWin = 0.5 + 23.5 * Math.pow(u, 1.15);\n        var cap = Math.max(0.5, spanH * 0.35);\n        var winH = Math.max(0.5, Math.min(24, baseWin, cap));',
        'smoothing auto plan window max 24'
    );
    replace(
        '        var windowMs = Math.max(0, Math.min(12, rateSmoothWindowH)) * 3600e3;',
        '        var windowMs = Math.max(0, Math.min(24, rateSmoothWindowH)) * 3600e3;',
        'smoothing soften window max 24'
    );
    replace(
        '        var SMOOTH_WIN_MS = Math.max(0, Math.min(12, rateSmoothWindowH)) * 3600e3;',
        '        var SMOOTH_WIN_MS = Math.max(0, Math.min(24, rateSmoothWindowH)) * 3600e3;',
        'smoothing rate window max 24'
    );
    replace(
        "'<input type=\"range\" id=\"' + PANEL_ID + '-slider-rate-window-input\" min=\"0\" max=\"12\" step=\"0.1\" value=\"' + rateSmoothWindowH + '\" style=\"width:80px\">' +",
        "'<input type=\"range\" id=\"' + PANEL_ID + '-slider-rate-window-input\" min=\"0\" max=\"24\" step=\"0.1\" value=\"' + rateSmoothWindowH + '\" style=\"width:80px\">' +",
        'smoothing window slider max 24'
    );
    replace(
        '    var DC_COMPUTE_STEP_MAX = 120;',
        '    var DC_COMPUTE_STEP_MAX = 240;',
        'sampling interval max 240'
    );
    replace(
        `    function dcReadSoftenRun(run, tolPx) {
        var n = run.length;
        if (n < 3 || !(tolPx > 0)) return run;
        var windowMs = Math.max(0, Math.min(24, rateSmoothWindowH)) * 3600e3;
        var half = windowMs / 2;
        if (!(half > 0)) return run;
        var rangeSigma = Math.max(1.5, tolPx * 0.75);
        var out = new Array(n);
        var lo = 0, hi = 0;
        for (var i = 0; i < n; i++) {
            var ti = run[i].t, yi = run[i].y, num = 0, den = 0;
            while (lo < n && run[lo].t < ti - half) lo++;
            if (hi < lo) hi = lo;
            while (hi < n && run[hi].t <= ti + half) hi++;
            for (var j = lo; j < hi; j++) {
                var ws = 1 - Math.abs(run[j].t - ti) / half;
                var dy = (run[j].y - yi) / rangeSigma;
                var w = ws * ws * Math.exp(-dy * dy);
                num += run[j].y * w;
                den += w;
            }
            out[i] = {
                x: run[i].x, y: den > 0 ? num / den : yi, t: run[i].t, raw: run[i].raw, edge: run[i].edge
            };
        }
        return out;
    }`,
        `    function dcReadSoftenRun(run, tolPx) {
        var n = run.length;
        if (n < 3 || !(tolPx > 0)) return run;
        var windowMs = Math.max(0, Math.min(24, rateSmoothWindowH)) * 3600e3;
        var half = windowMs / 2;
        if (!(half > 0)) return run;
        // 两遍时间域平滑：随着容差和窗口拉大，更宽的横向权重压过局部起伏；
        // 纵向权重放宽，避免保边核把锯齿原样留下。
        var rangeSigma = Math.max(2.5, tolPx * 1.25 + 2);
        var src = run, out = run;
        var passes = tolPx >= 8 ? 2 : 1;
        for (var pass = 0; pass < passes; pass++) {
            out = new Array(n);
            var lo = 0, hi = 0;
            for (var i = 0; i < n; i++) {
                var ti = src[i].t, yi = src[i].y, num = 0, den = 0;
                while (lo < n && src[lo].t < ti - half) lo++;
                if (hi < lo) hi = lo;
                while (hi < n && src[hi].t <= ti + half) hi++;
                for (var j = lo; j < hi; j++) {
                    var ws = 1 - Math.abs(src[j].t - ti) / half;
                    var dy = (src[j].y - yi) / rangeSigma;
                    var w = ws * ws * Math.exp(-dy * dy * 0.5);
                    num += src[j].y * w;
                    den += w;
                }
                out[i] = {
                    x: src[i].x, y: den > 0 ? num / den : yi, t: src[i].t, raw: src[i].raw, edge: src[i].edge
                };
            }
            src = out;
        }
        return out;
    }`,
        'smoothing soften kernel two pass'
    );
    replace(
        "window.__dcReload = function () {",
        "window.__dcRedrawPublic = function () { if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory); else if (dcRefreshViewerUI) dcRefreshViewerUI(lastRenderHistory); };\n    window.__dcReload = function () {",
        'public redraw hook after personal view'
    );
};
