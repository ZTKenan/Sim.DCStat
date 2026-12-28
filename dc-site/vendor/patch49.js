'use strict';
// 个人站图表可读性续作：相对增速轴、平滑 >10 的二次抚平与尖峰压低、泳道、
// 积分分布纵轴亿、上下榜断口的竖直虚线。
module.exports = function (api) {
    const replace = api.replace;

    // 泳道 → 泳道：所有对用户可见的旧名统一替换（含 title / tooltip / 帮助文案）
    api.transform(function (code) {
        return code.split('区间柱').join('泳道');
    }, '区间柱改名泳道');

    const edits = [
  [
    "    function fmtAxis(v) {\n        if (v === 0) return '0';\n        if (v >= 10000) return (Math.round(v / 1000) / 10) + '万';",
    "    function fmtAxis(v) {\n        if (v === 0) return '0';\n        // dc: 积分分布与积分模式一样，达到一亿后按亿显示。\n        if (v >= 100000000) {\n            var fyi = Math.round(v / 1e6) / 100;\n            return (fyi % 1 === 0 ? fyi.toFixed(0) : fyi.toFixed(2).replace(/0+$/, '').replace(/\\.$/, '')) + '亿';\n        }\n        if (v >= 10000) return (Math.round(v / 1000) / 10) + '万';",
    '积分分布纵轴亿'
  ],
  [
    "    /// Draw an ordered visible sequence with shared simplification and curves.",
    "    // dc: 长缺口期间若中间有快照、但该用户一个都不在其中，多半是老数据的上下榜清零。\n    //     这种断口用竖直向下的虚线，不在空中斜连两端。\n    function dcGapLeftBoard(history, id, t0, t1) {\n        if (!history || !history.length) return false;\n        var inside = 0;\n        for (var gi = 0; gi < history.length; gi++) {\n            var ge = history[gi];\n            if (!ge || ge.t <= t0 || ge.t >= t1) continue;\n            inside++;\n            if (ge.i && ge.i.indexOf(id) >= 0) return false;\n        }\n        return inside > 0;\n    }\n\n    // dc: 图像平滑 >10 的额外抚平：再做一遍时间域高斯平均，并用邻域中位数压低激进尖峰。\n    function dcRateExtraSmooth(vals, arr, level) {\n        var n = vals.length, k = Math.max(1, level - 10), i, j;\n        var sigma = k * 0.75 * 3600e3;\n        var reach = sigma * 2.5;\n        var r2 = Math.max(2 * 3600e3, sigma * 1.2);\n        var out = vals.slice();\n        var lo = 0, hi = 0;\n        for (i = 0; i < n; i++) {\n            if (vals[i] == null || !(vals[i] > 0)) continue;\n            var ti = arr[i].t;\n            while (lo < n && arr[lo].t < ti - reach) lo++;\n            if (hi < lo) hi = lo;\n            while (hi < n && arr[hi].t <= ti + reach) hi++;\n            var sw = 0, sv = 0, near = [];\n            for (j = lo; j < hi; j++) {\n                if (vals[j] == null || !(vals[j] > 0)) continue;\n                var dt = arr[j].t - ti;\n                var w = Math.exp(-0.5 * (dt / sigma) * (dt / sigma));\n                sw += w; sv += w * vals[j];\n                if (j !== i && Math.abs(dt) <= r2) near.push(vals[j]);\n            }\n            if (sw > 0) out[i] = sv / sw;\n            if (near.length >= 3) {\n                near.sort(function (a, b) { return a - b; });\n                var med = near[Math.floor(near.length / 2)];\n                if (out[i] > med * 2.2) out[i] = med + (out[i] - med) * Math.max(0.08, 0.42 - k * 0.03);\n            }\n        }\n        return out;\n    }\n\n    /// Draw an ordered visible sequence with shared simplification and curves.",
    '平滑>10 二次抚平与尖峰压制 helper'
  ],
  [
    "            if (runStart > 0 && drawnLast && (first.edge === 'dash' || first.edge === 'straight')) {\n                if (first.edge === 'dash') {",
    "            if (runStart > 0 && drawnLast && first.edge === 'drop') {\n                ctx.save();\n                ctx.setLineDash([4, 2]);\n                ctx.beginPath();\n                ctx.moveTo(drawnLast.x, drawnLast.y);\n                ctx.lineTo(drawnLast.x, opts.dropY != null ? opts.dropY : drawnLast.y);\n                ctx.stroke();\n                ctx.restore();\n            } else if (runStart > 0 && drawnLast && (first.edge === 'dash' || first.edge === 'straight')) {\n                if (first.edge === 'dash') {",
    '断口竖直虚线段绘制'
  ],
  [
    "                        else if (pts[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = 'dash';",
    "                        else if (pts[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = dcGapLeftBoard(history, id, prevSeq.t, pts[i].t) ? 'drop' : 'dash';",
    '积分/增速上下榜断口'
  ],
  [
    "                        else if (history[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = 'dash';\n                        else if (prevSeq.raw + 1 !== i) edge = 'straight';\n                        else edge = 'curve';\n                    }\n                    seq.push({ x: x, y: y, t: history[i].t, raw: i, edge: edge });",
    "                        else if (history[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = dcGapLeftBoard(history, id, prevSeq.t, history[i].t) ? 'drop' : 'dash';\n                        else if (prevSeq.raw + 1 !== i) edge = 'straight';\n                        else edge = 'curve';\n                    }\n                    seq.push({ x: x, y: y, t: history[i].t, raw: i, edge: edge });",
    '相对增速上下榜断口'
  ],
  [
    "                dcReadDrawSeq(ctx, seq, {\n                    tolPx: rateTolPx, curve: !!dcReadCurve, color: color, dotRadius: 1.8\n                });",
    "                dcReadDrawSeq(ctx, seq, {\n                    tolPx: rateTolPx, curve: !!dcReadCurve, color: color, dotRadius: 1.8, dropY: padT + plotH\n                });",
    '积分/增速传递竖直落点'
  ],
  [
    "                dcReadDrawSeq(ctx, seq, {\n                    tolPx: ratioTolPx, curve: !!dcReadCurve, color: color, dotRadius: 1.8\n                });",
    "                dcReadDrawSeq(ctx, seq, {\n                    tolPx: ratioTolPx, curve: !!dcReadCurve, color: color, dotRadius: 1.8, dropY: padT + plotH\n                });",
    '相对增速传递竖直落点'
  ],
  [
    "                for (var j = 0; j < arr.length; j++) {\n                    arr[j].v = out[j];\n                }",
    "                if (dcReadLevel > 10) out = dcRateExtraSmooth(out, arr, dcReadLevel);\n                for (var j = 0; j < arr.length; j++) {\n                    arr[j].v = out[j];\n                }",
    '平滑>10 应用于增速序列'
  ],
  [
    "        // ★ 相对增速轴：同样只在数据真的超过线性上限（50%）时才启用对数段，\n        //   否则纯线性铺满，避免顶部空出一块\n        var RATIO_LIN_MAX = 50;\n        var ratioDataMax = Math.max.apply(null, allVals);\n        if (ratioDataMax <= 0) ratioDataMax = 1;\n        var minV = 0;\n        var maxV = ratioDataMax * 1.1;\n        var ratioUseLog = ratioDataMax > RATIO_LIN_MAX;",
    "        // ★ 相对增速轴：≤50% 时按数据动态取整数值域；>50% 才启用 0–50% 线性 + 以上对数段。\n        var RATIO_LIN_MAX = 50;\n        var ratioDataMax = Math.max.apply(null, allVals);\n        if (ratioDataMax <= 0) ratioDataMax = 1;\n        var minV = 0;\n        var ratioUseLog = ratioDataMax > RATIO_LIN_MAX;\n        var maxV;\n        if (ratioUseLog) {\n            maxV = ratioDataMax * 1.1;\n        } else {\n            var ratioAutoStep = chooseNiceStep((ratioDataMax * 1.1) / 4);\n            if (!(ratioAutoStep > 0)) ratioAutoStep = 1;\n            maxV = Math.max(ratioDataMax, Math.ceil((ratioDataMax * 1.1) / ratioAutoStep) * ratioAutoStep);\n        }",
    '相对增速<=50% 动态数值域'
  ],
  [
    "        if (ratioUseLog) {\n            ticks = [0, 10, 20, 30, 40, 50];\n            var ratioTopTick = Math.floor(maxV / 10) * 10;\n            if (ratioTopTick > 50) ticks.push(ratioTopTick);\n        } else {",
    "        if (ratioUseLog) {\n            ticks = [0, 10, 20, 30, 40, 50];\n            var ratioLogTicks = [60, 70, 80, 90, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1500, 2000];\n            for (var rlti = 0; rlti < ratioLogTicks.length; rlti++) {\n                if (ratioLogTicks[rlti] < maxV * 0.97) ticks.push(ratioLogTicks[rlti]);\n            }\n        } else {",
    '相对增速>50% 对数段多刻度'
  ],
  [
    "        var n = stats.length;\n        var rowH = plotH / n;",
    "        var n = stats.length;\n        var rowH = plotH / n;\n        var dcSpanH = Math.max(1e-6, (t1 - t0) / 3600e3);\n        var dcRateMax = 0;\n        stats.forEach(function (sx) { var rv = Math.max(0, (sx.end - sx.start) / dcSpanH); if (rv > dcRateMax) dcRateMax = rv; });\n        var dcRound = typeof CanvasRenderingContext2D !== 'undefined' && CanvasRenderingContext2D.prototype && typeof CanvasRenderingContext2D.prototype.roundRect === 'function';",
    '泳道增速色阶准备'
  ],
  [
    "            // 泳道\n            ctx.fillStyle = isPicked ? dcCv('text') : dcCv('accent-55');\n            ctx.fillRect(left, cy - barH / 2, w, barH);",
    "            // 泳道：整行一条淡底，区间按增速上色（蓝 → 橙）\n            var dcRate = dcSpanH > 0 ? Math.max(0, (s.end - s.start) / dcSpanH) : 0;\n            var dcT = dcRateMax > 0 ? Math.log1p(dcRate) / Math.log1p(dcRateMax) : 0;\n            var dcHue = Math.round(212 - 192 * dcT);\n            ctx.save();\n            ctx.globalAlpha = isPicked ? 0.55 : (isHover ? 0.42 : 0.22);\n            ctx.fillStyle = dcCv('grid');\n            ctx.beginPath();\n            if (dcRound) ctx.roundRect(padL, padT + r * rowH + 1, plotW, Math.max(2, rowH - 2), Math.min(5, rowH / 3)); else ctx.rect(padL, padT + r * rowH + 1, plotW, Math.max(2, rowH - 2));\n            ctx.fill();\n            ctx.restore();\n            var dcGrad = ctx.createLinearGradient(left, 0, left + Math.max(1, w), 0);\n            dcGrad.addColorStop(0, 'hsla(' + dcHue + ',72%,46%,' + (isPicked ? 0.9 : 0.62) + ')');\n            dcGrad.addColorStop(1, 'hsla(' + dcHue + ',88%,60%,' + (isPicked ? 1 : 0.95) + ')');\n            ctx.fillStyle = dcGrad;\n            ctx.beginPath();\n            if (dcRound) ctx.roundRect(left, cy - barH / 2, w, barH, Math.min(barH / 2, 6)); else ctx.rect(left, cy - barH / 2, w, barH);\n            ctx.fill();\n            if (isPicked) { ctx.strokeStyle = dcCv('text'); ctx.lineWidth = 1.2; ctx.stroke(); }",
    '泳道渐变与圆角底轨'
  ]
    ];
    for (const [from, to, label] of edits) replace(from, to, label);
};
