/* ===========================================================================
 * patch41：分差模式的「贪心最长斜线」像素容差去抖（从 20261217d 的直改版找回）
 * ---------------------------------------------------------------------------
 * 背景：2026-12-17 曾在生成后的 wfsim-userscript.js 上直接实现并上线；12-22 改为
 *   从 orig + patch33… 重新生成时这些直改没有进补丁链，于是分差滑块/去抖/近一小时
 *   放大一起丢失。本补丁把它们接回当前结构（UTC 日心电图分层、dcThinHistory 等）。
 *
 * 行为：
 *   - 分差页脚新增「像素容差」滑块（0~40%，默认 2%），只在该模式显示；0 = 原始折线。
 *   - 不压平为平台：在像素空间用贪心算法优先匹配最长直线段。段内所有中间点到
 *     首尾弦的垂直距离 ≤ 容差时，只保留首尾端点（共用端点，折线连续），中间点隐藏，
 *     视觉上是一条斜线跨过抖动段。
 *   - 连三点都拟合不出更长段时，合并相邻两个原始点（只保留前一个），避免大量两点短线。
 *   - 断点 / 空值 / 匿名跨天 / 超过 DASH_GAP_MS（3 小时）的间隔会切断，不跨断点硬连；
 *     UTC 日心电图视角按图层分别计算，不跨层连线。
 *   - 分差的「近一小时放大」一并恢复（复用增速的 RATE_RECENT_WIDTH_PCT 横向映射、
 *     分界刻度与标题；UTC 日心电图视角不显示放大）。放大段保持原始数据，不参与容差合并。
 *
 * 注：PATCHES 里是精确锚点/替换文本（JSON 字符串，便于保留换行）。
 * =========================================================================== */
'use strict';

const PATCHES = [
    [
        "    RATIO_SMOOTH_TOLERANCE_PX: 0.10,  // 分差：平台半带宽 = plotH × 该比例\n\n    GLOBAL_SMOOTH_TOLERANCE_PCT: 0.0,",
        "    RATIO_SMOOTH_TOLERANCE_PX: 0.10,  // 分差：平台半带宽 = plotH × 该比例\n\n    // ★ 分差容差去抖（不画平台，只保留斜线端点）：像素容差 = 绘图区高度 plotH × 该比例\n    //   0 = 关闭；默认 2%，在分差页脚的「像素容差」滑块调（0~40%，不写入存档）\n    DIFF_SMOOTH_TOLERANCE_PX: 0.02,\n\n    GLOBAL_SMOOTH_TOLERANCE_PCT: 0.0,",
        "config"
    ],
    [
        "    var GLOBAL_SMOOTH_TOLERANCE_PX = CONFIG.GLOBAL_SMOOTH_TOLERANCE_PX;\n    var GLOBAL_SMOOTH_MAX_WINDOW_MS = CONFIG.GLOBAL_SMOOTH_MAX_WINDOW_MS;\n    var GLOBAL_SMOOTH_ENABLED = CONFIG.GLOBAL_SMOOTH_ENABLED;\n    var STORE_KEY = 'wfsim-contrib-history-v2';",
        "    var GLOBAL_SMOOTH_TOLERANCE_PX = CONFIG.GLOBAL_SMOOTH_TOLERANCE_PX;\n    var GLOBAL_SMOOTH_MAX_WINDOW_MS = CONFIG.GLOBAL_SMOOTH_MAX_WINDOW_MS;\n    var GLOBAL_SMOOTH_ENABLED = CONFIG.GLOBAL_SMOOTH_ENABLED;\n    var DIFF_SMOOTH_TOLERANCE_PX = CONFIG.DIFF_SMOOTH_TOLERANCE_PX;\n    var STORE_KEY = 'wfsim-contrib-history-v2';",
        "diff var"
    ],
    [
        "        //   两段之间画一条竖线分界，刻度也按「左段 / 右段」各自生成。\n        //   只对增速图生效；其他模式仍是纯线性时间轴。\n        var RECENT_WIN = 3600e3;\n        var recentPct = (viewMode === 'rate' && !dcUtcDayView) ? (CONFIG.RATE_RECENT_WIDTH_PCT || 0) : 0;",
        "        //   两段之间画一条竖线分界，刻度也按「左段 / 右段」各自生成。\n        //   增速和分差都启用（分差按 20261217 的规则恢复；UTC 日心电图视角不启用）。\n        var RECENT_WIN = 3600e3;\n        var recentPct = ((viewMode === 'rate' || viewMode === 'diff') && !dcUtcDayView) ? (CONFIG.RATE_RECENT_WIDTH_PCT || 0) : 0;",
        "recentPct"
    ],
    [
        "        function xAt(t) {\n            if (viewMode === 'rate') return xAtRate(t);\n            if (span <= 0) return padL + plotW / 2;",
        "        function xAt(t) {\n            if (viewMode === 'rate' || viewMode === 'diff') return xAtRate(t);\n            if (span <= 0) return padL + plotW / 2;",
        "xAt"
    ],
    [
        "        if (viewMode === 'diff') {\n            drawOneDiff(ctx, history, 'up', padL, padR, padT, padB, plotW, plotH, W, H, xAt);\n            drawXAxis(ctx, history, padL, padT, padB, plotW, plotH, W, H, xAt, viewT0, viewT1);\n        } else if (viewMode === 'pie') {",
        "        if (viewMode === 'diff') {\n            drawOneDiff(ctx, history, 'up', padL, padR, padT, padB, plotW, plotH, W, H, xAt);\n            drawXAxis(ctx, history, padL, padT, padB, plotW, plotH, W, H, xAt, viewT0, viewT1, xAxisOpts);\n        } else if (viewMode === 'pie') {",
        "diff xaxis"
    ],
    [
        "        var ratePxInp = null, ratioPxInp = null, globalPxInp = null;\n        var ratePxVal = null, ratioPxVal = null, globalPxVal = null;",
        "        var ratePxInp = null, ratioPxInp = null, globalPxInp = null, diffPxInp = null;\n        var ratePxVal = null, ratioPxVal = null, globalPxVal = null, diffPxVal = null;",
        "panel decl"
    ],
    [
        "        var globalPxSlider = createSlider('像素容差', 'slider-global-px', pctInit(CONFIG.GLOBAL_SMOOTH_TOLERANCE_PX), SLIDER_MAX);\n\n        // 只使用单个像素容差滑块\n        var rateGroup = ratePxSlider;\n        var ratioGroup = ratioPxSlider;\n        var globalGroup = globalPxSlider;",
        "        var globalPxSlider = createSlider('像素容差', 'slider-global-px', pctInit(CONFIG.GLOBAL_SMOOTH_TOLERANCE_PX), SLIDER_MAX);\n        // ★ 分差：容差控制贪心斜线去抖的像素带宽（0 = 原始折线）\n        var diffPxSlider = createSlider('像素容差', 'slider-diff-px', pctInit(CONFIG.DIFF_SMOOTH_TOLERANCE_PX), SLIDER_MAX);\n\n        // 只使用单个像素容差滑块\n        var rateGroup = ratePxSlider;\n        var ratioGroup = ratioPxSlider;\n        var globalGroup = globalPxSlider;\n        var diffGroup = diffPxSlider;",
        "slider create"
    ],
    [
        "        sliderWrap.appendChild(rateGroup);\n        sliderWrap.appendChild(ratioGroup);\n        sliderWrap.appendChild(globalGroup);\n\n        foot.appendChild(sliderWrap);",
        "        sliderWrap.appendChild(rateGroup);\n        sliderWrap.appendChild(ratioGroup);\n        sliderWrap.appendChild(globalGroup);\n        sliderWrap.appendChild(diffGroup);\n\n        foot.appendChild(sliderWrap);",
        "append"
    ],
    [
        "        globalPxInp.addEventListener('input', function() {\n            var value = parseInt(this.value, 10) / 100;\n            CONFIG.GLOBAL_SMOOTH_TOLERANCE_PX = value;\n            GLOBAL_SMOOTH_TOLERANCE_PX = value;\n            globalPxVal.textContent = Math.round(value * 100);\n            render(lastRenderHistory);\n        });\n\n        // 根据模式控制滑块显隐的函数\n        function updateSliderVisibility() {\n            rateGroup.style.display = (viewMode === 'rate') ? 'inline-flex' : 'none';\n            ratioGroup.style.display = (viewMode === 'ratio') ? 'inline-flex' : 'none';\n            globalGroup.style.display = (viewMode === 'global') ? 'inline-flex' : 'none';",
        "        globalPxInp.addEventListener('input', function() {\n            var value = parseInt(this.value, 10) / 100;\n            CONFIG.GLOBAL_SMOOTH_TOLERANCE_PX = value;\n            GLOBAL_SMOOTH_TOLERANCE_PX = value;\n            globalPxVal.textContent = Math.round(value * 100);\n            render(lastRenderHistory);\n        });\n\n        // ★ 分差像素容差滑块：0~40%，只影响分差的贪心斜线去抖\n        var diffPxInp = sliderWrap.querySelector('#' + PANEL_ID + '-slider-diff-px-input');\n        var diffPxVal = sliderWrap.querySelector('#' + PANEL_ID + '-slider-diff-px-val');\n\n        diffPxInp.addEventListener('input', function() {\n            var value = parseInt(this.value, 10) / 100;\n            CONFIG.DIFF_SMOOTH_TOLERANCE_PX = value;\n            DIFF_SMOOTH_TOLERANCE_PX = value;\n            diffPxVal.textContent = Math.round(value * 100);\n            render(lastRenderHistory);\n        });\n\n        // 根据模式控制滑块显隐的函数\n        function updateSliderVisibility() {\n            rateGroup.style.display = (viewMode === 'rate') ? 'inline-flex' : 'none';\n            ratioGroup.style.display = (viewMode === 'ratio') ? 'inline-flex' : 'none';\n            globalGroup.style.display = (viewMode === 'global') ? 'inline-flex' : 'none';\n            diffGroup.style.display = (viewMode === 'diff') ? 'inline-flex' : 'none';",
        "slider events+visibility"
    ],
    [
        "            diffAnon = isAnonName(infoA.name) || isAnonName(infoB.name);\n        })();\n        var dcLayers = dcEcg.on ? ['prev', 'cur'] : [null];\n\n        ctx.save();\n        ctx.beginPath();\n        ctx.rect(padL, padT, plotW, plotH);\n        ctx.clip();\n\n        dcLayers.forEach(function (layerName) {",
        "            diffAnon = isAnonName(infoA.name) || isAnonName(infoB.name);\n        })();\n        var dcLayers = dcEcg.on ? ['prev', 'cur'] : [null];\n\n        // ★ 分差容差去抖参数：像素带宽 = 绘图区高度 × 百分比（滑块 0~40%）\n        var diffTolPx = plotH * DIFF_SMOOTH_TOLERANCE_PX;\n        // ★ 近一小时放大段始终展示原始数据，不参与容差合并（UTC 日心电图视角没有放大段）\n        var rawRecentT0 = Infinity;\n        if (!dcEcg.on && CONFIG.RATE_RECENT_WIDTH_PCT > 0 &&\n            curViewT1 - curViewT0 > 3600e3 + 60e3) {\n            rawRecentT0 = curViewT1 - 3600e3;\n        }\n\n        ctx.save();\n        ctx.beginPath();\n        ctx.rect(padL, padT, plotW, plotH);\n        ctx.clip();\n\n        dcLayers.forEach(function (layerName) {",
        "diff tol/raw constants"
    ],
    [
        "            var drawTo = Math.min(history.length - 1, lastIn + 1);\n\n            // --- 画线 ---\n            ctx.strokeStyle = color;\n            ctx.lineWidth = 2;\n            ctx.beginPath();\n            var lastValid = null;\n            for (var i = drawFrom; i <= drawTo; i++) {\n                var val = vals[i];",
        "            var drawTo = Math.min(history.length - 1, lastIn + 1);\n\n            // ★ 容差斜线去抖（贪心最长段）：从当前点出发，从最远的候选端点往回找，\n            //   优先匹配能容纳最多点的一条直线。只要段内各点离「首尾连线」的垂直\n            //   距离都不超过像素容差，就只保留首尾两个端点，中间点不画 —— 折线在\n            //   首尾之间自然形成一条长斜线，而不是压成平台。\n            //   若连三点都拟合不出更长段，则把相邻的两个原始点合并成一个（只留前一个），\n            //   避免出现大量「两个点一组」的短线；容差为 0 时完全恢复原始折线。\n            //   断点、空值、匿名跨天、超过 3 小时的采样间隔都会切断，不跨断点硬连；\n            //   最近一小时放大段不参与合并。心电图两层各自计算，不能跨层连线。\n            var diffShow = null;\n            if (diffTolPx > 0) {\n                diffShow = new Array(history.length);\n                for (var dcDi = 0; dcDi < history.length; dcDi++) diffShow[dcDi] = true;\n\n                // 本图层真正参与画线的可见点下标（与下面画线循环的筛选条件一致）\n                var dcVis = [];\n                for (var dcVi = drawFrom; dcVi <= drawTo; dcVi++) {\n                    if (vals[dcVi] == null) continue;\n                    if (dcEcg.on) {\n                        if (dcEcg.layer(history[dcVi].t) !== layerName) continue;\n                        var dcVdt = dcEcg.dt(history[dcVi].t);\n                        if (dcVdt == null) continue;\n                        if (layerName === 'prev' && dcVdt <= dcEcg.tNow) continue;\n                    }\n                    dcVis.push(dcVi);\n                }\n\n                // 段内所有中间点到首尾弦的垂直距离（按 y 像素差）都不超过容差才算拟合\n                var dcFits = function (s, e) {\n                    var x1 = xs[s], y1 = yAt(vals[s]);\n                    var x2 = xs[e], y2 = yAt(vals[e]);\n                    var dx = x2 - x1;\n                    if (!dx) return false;\n                    for (var k = s + 1; k < e; k++) {\n                        var expected = y1 + (y2 - y1) * (xs[k] - x1) / dx;\n                        if (Math.abs(yAt(vals[k]) - expected) > diffTolPx) return false;\n                    }\n                    return true;\n                };\n\n                var dcP = 0;\n                while (dcP < dcVis.length) {\n                    var dcS = dcVis[dcP];\n                    // 断点 / 跨天 / 原始放大段：原样显示，不参与容差合并\n                    if (history[dcS].t >= rawRecentT0 ||\n                        isBreakAt(history[dcS], 'diff', scopeMode) ||\n                        isCrossDayBreak(history[dcS], diffAnon)) { dcP++; continue; }\n\n                    // 找从 dcS 出发能连续扫到的最远位置（中间不能有空值/断点/超长间隔）\n                    var dcQ = dcP;\n                    while (dcQ + 1 < dcVis.length) {\n                        var dcNext = dcVis[dcQ + 1];\n                        if (dcNext !== dcVis[dcQ] + 1) break;   // 中间隔了空值或别的图层\n                        if (history[dcNext].t >= rawRecentT0) break;\n                        if (history[dcNext].t - history[dcVis[dcQ]].t > CONFIG.DASH_GAP_MS) break;\n                        if (isBreakAt(history[dcNext], 'diff', scopeMode) ||\n                            isCrossDayBreak(history[dcNext], diffAnon)) break;\n                        dcQ++;\n                    }\n\n                    // 贪心：从最远的候选端点往回找，优先要最长的那条斜线\n                    var dcEnd = -1;\n                    for (var dcCand = dcQ; dcCand >= dcP + 2; dcCand--) {\n                        if (dcFits(dcS, dcVis[dcCand])) { dcEnd = dcCand; break; }\n                    }\n                    if (dcEnd >= dcP + 2) {\n                        for (var dcHide = dcP + 1; dcHide < dcEnd; dcHide++) diffShow[dcVis[dcHide]] = false;\n                        dcP = dcEnd;   // 与下一段共用端点，保证折线连续\n                    } else if (dcQ >= dcP + 1) {\n                        // 连三点都拟合不出更长段：合并相邻两点，只保留前一个\n                        diffShow[dcVis[dcP + 1]] = false;\n                        dcP += 2;\n                    } else {\n                        // 下一点是空值/断点/原始段：不合并、不跳过，交给下一轮单独处理\n                        dcP++;\n                    }\n                }\n            }\n\n            // --- 画线 ---\n            ctx.strokeStyle = color;\n            ctx.lineWidth = 2;\n            ctx.beginPath();\n            var lastValid = null;\n            for (var i = drawFrom; i <= drawTo; i++) {\n                if (diffShow && !diffShow[i]) continue;\n                var val = vals[i];",
        "diff show algorithm"
    ],
    [
        "            for (var j = firstIn; j <= lastIn; j++) {\n                var v2 = vals[j];\n                if (v2 === null) continue;\n                if (isBreakAt(history[j], 'diff', scopeMode)) continue;\n                if (isCrossDayBreak(history[j], diffAnon)) continue;\n\n                var px = xs[j], py = yAt(v2);",
        "            for (var j = firstIn; j <= lastIn; j++) {\n                if (diffShow && !diffShow[j]) continue;\n                var v2 = vals[j];\n                if (v2 === null) continue;\n                if (isBreakAt(history[j], 'diff', scopeMode)) continue;\n                if (isCrossDayBreak(history[j], diffAnon)) continue;\n\n                var px = xs[j], py = yAt(v2);",
        "diff dots skip"
    ]
];

module.exports = function (api) {
    for (const [oldText, newText, label] of PATCHES) api.replace(oldText, newText, label);
};
