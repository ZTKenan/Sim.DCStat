// patch37: 心电图（UTC 日）视角下，引擎指示按「当天 / 前一天」分段绘制。
// 左段（00:00→当前最新时刻）用当天引擎事件；右段（当前最新时刻→次日 00:00）
// 把前一天事件整体 +24h 映射后绘制，并各自裁剪，避免当天的背景/竖线覆盖前一天状态。
module.exports = function (tools) {
    const { replace } = tools;

    replace(
        'function drawEngineBands(ctx, padL, padT, plotW, plotH, xAt, t0, t1) {\n        var evs = engineEvents.slice().sort(function (a, b) { return a.t - b.t; });',
        'function drawEngineBands(ctx, padL, padT, plotW, plotH, xAt, t0, t1, evList) {\n        var evs = (evList || engineEvents).slice().sort(function (a, b) { return a.t - b.t; });',
        '心电图引擎指示：类型背景支持指定事件列表'
    );

    replace(
        '        for (var j = 0; j < evs.length; j++) {\n            var ev = evs[j];\n            var at = Math.max(t0, ev.t);',
        '        for (var j = 0; j < evs.length; j++) {\n            var ev = evs[j];\n            var evt = Number(ev.t);\n            if (!isFinite(evt) || evt > t1) break;\n            var at = Math.max(t0, evt);',
        '心电图引擎指示：类型背景不越过分段右界'
    );

    replace(
        'function drawEngineFade(ctx, padL, padT, plotW, plotH, xAt, t0, t1) {\n        ctx.save();\n        ctx.beginPath();\n        ctx.rect(padL, padT, plotW, plotH);\n        ctx.clip();\n        for (var i = 0; i < engineEvents.length; i++) {\n            var ev = engineEvents[i];',
        'function drawEngineFade(ctx, padL, padT, plotW, plotH, xAt, t0, t1, evList) {\n        var evs = evList || engineEvents;\n        ctx.save();\n        ctx.beginPath();\n        ctx.rect(padL, padT, plotW, plotH);\n        ctx.clip();\n        for (var i = 0; i < evs.length; i++) {\n            var ev = evs[i];',
        '心电图引擎指示：渐隐矩形支持指定事件列表'
    );

    replace(
        'function drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, style) {\n        var evs = engineEvents.slice().sort(function (a, b) { return a.t - b.t; });',
        'function drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, style, evList) {\n        var evs = (evList || engineEvents).slice().sort(function (a, b) { return a.t - b.t; });',
        '心电图引擎指示：类型标签支持指定事件列表'
    );

    replace(
        '        if (kindStart) {\n            drawAt(kindStart, padL + 2);\n            lastKind = kindStart;\n            first = false;\n        }',
        '        if (kindStart) {\n            drawAt(kindStart, xAt(t0) + 2);\n            lastKind = kindStart;\n            first = false;\n        }',
        '心电图引擎指示：分段起点标签贴在分段左缘'
    );

    replace(
        `    function drawEngineMarksV2(ctx, padL, padT, plotW, plotH, xAt, t0, t1) {
        if (engineStyle === 'off' || !engineEvents || !engineEvents.length) return;
        if (engineStyle === 'band') {
            drawEngineBands(ctx, padL, padT, plotW, plotH, xAt, t0, t1);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'band');
        } else if (engineStyle === 'fade') {
            drawEngineFade(ctx, padL, padT, plotW, plotH, xAt, t0, t1);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'fade');
        } else {
            // line：保留原来的竖虚线，文字统一成 AVX2 / 官方
            for (var i = 0; i < engineEvents.length; i++) {
                var ev = engineEvents[i];
                var tt = Number(ev && ev.t);
                if (!isFinite(tt) || tt < t0 || tt > t1) continue;
                var x = xAt(tt);
                if (!isFinite(x) || x < padL - 1 || x > padL + plotW + 1) continue;
                var native = ev.kind === 'native';
                var color = native ? engineKindColor('native', 0.78) : engineKindColor('upstream', 0.88);
                ctx.save();
                ctx.strokeStyle = color;
                ctx.lineWidth = 1;
                ctx.setLineDash(native ? [2, 3] : [5, 3]);
                ctx.beginPath();
                ctx.moveTo(x, padT + 3);
                ctx.lineTo(x, padT + plotH - 2);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.moveTo(x - 3, padT);
                ctx.lineTo(x + 3, padT);
                ctx.lineTo(x, padT + 5);
                ctx.fill();
                ctx.restore();
            }
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'line');
        }
        drawEngineLegend(ctx, padL, padT, plotW, engineStyle);
        drawEngineStatus(ctx, padL, padT, plotW, engineStyle);
    }`,
        `    function drawEngineLines(ctx, padL, padT, plotW, plotH, xAt, t0, t1, evList) {
        var evs = evList || engineEvents;
        for (var i = 0; i < evs.length; i++) {
            var ev = evs[i];
            var tt = Number(ev && ev.t);
            if (!isFinite(tt) || tt < t0 || tt > t1) continue;
            var x = xAt(tt);
            if (!isFinite(x) || x < padL - 1 || x > padL + plotW + 1) continue;
            var native = ev.kind === 'native';
            var color = native ? engineKindColor('native', 0.78) : engineKindColor('upstream', 0.88);
            ctx.save();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.setLineDash(native ? [2, 3] : [5, 3]);
            ctx.beginPath();
            ctx.moveTo(x, padT + 3);
            ctx.lineTo(x, padT + plotH - 2);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(x - 3, padT);
            ctx.lineTo(x + 3, padT);
            ctx.lineTo(x, padT + 5);
            ctx.fill();
            ctx.restore();
        }
    }

    function drawEngineEcgSegment(ctx, padL, padT, plotW, plotH, xAt, a, b, evList, style) {
        if (!(b > a) || !evList || !evList.length) return;
        var xa = xAt(a), xb = xAt(b);
        if (!isFinite(xa) || !isFinite(xb) || Math.abs(xb - xa) < 0.5) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(Math.min(xa, xb), padT, Math.abs(xb - xa), plotH);
        ctx.clip();
        if (style === 'band') {
            drawEngineBands(ctx, padL, padT, plotW, plotH, xAt, a, b, evList);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, a, b, 'band', evList);
        } else if (style === 'fade') {
            drawEngineFade(ctx, padL, padT, plotW, plotH, xAt, a, b, evList);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, a, b, 'fade', evList);
        } else {
            drawEngineLines(ctx, padL, padT, plotW, plotH, xAt, a, b, evList);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, a, b, 'line', evList);
        }
        ctx.restore();
    }

    function drawEngineMarksV2(ctx, padL, padT, plotW, plotH, xAt, t0, t1, tNow) {
        if (engineStyle === 'off' || !engineEvents || !engineEvents.length) return;
        if (dcUtcDayView) {
            var dayMs = 86400000;
            var splitT = (tNow != null && isFinite(tNow)) ? Number(tNow) : ((lastRenderHistory && lastRenderHistory.length) ? lastRenderHistory[lastRenderHistory.length - 1].t : t0);
            if (splitT < t0) splitT = t0;
            if (splitT > t1) splitT = t1;
            // 心电图视角：左段（当天）用当天时间线；右段（前一天）把事件整体 +24h 映射到同一窗口。
            // 两段各自裁剪，当天的背景/竖线不会覆盖右段的前一天状态。
            if (splitT > t0) {
                drawEngineEcgSegment(ctx, padL, padT, plotW, plotH, xAt, t0, splitT, engineEvents, engineStyle);
            }
            if (splitT < t1) {
                var prevEvs = engineEvents.map(function (ev) {
                    var c = {};
                    for (var k in ev) c[k] = ev[k];
                    c.t = Number(ev.t) + dayMs;
                    return c;
                });
                drawEngineEcgSegment(ctx, padL, padT, plotW, plotH, xAt, splitT, t1, prevEvs, engineStyle);
            }
        } else if (engineStyle === 'band') {
            drawEngineBands(ctx, padL, padT, plotW, plotH, xAt, t0, t1);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'band');
        } else if (engineStyle === 'fade') {
            drawEngineFade(ctx, padL, padT, plotW, plotH, xAt, t0, t1);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'fade');
        } else {
            drawEngineLines(ctx, padL, padT, plotW, plotH, xAt, t0, t1, engineEvents);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'line');
        }
        drawEngineLegend(ctx, padL, padT, plotW, engineStyle);
        drawEngineStatus(ctx, padL, padT, plotW, engineStyle);
    }`,
        '心电图引擎指示：当天/前一天分段绘制'
    );

    replace(
        '            drawEngineMarks(ctx, padL, padT, plotW, plotH, xAt, viewT0, viewT1);',
        '            drawEngineMarks(ctx, padL, padT, plotW, plotH, xAt, viewT0, viewT1, tMax);',
        '心电图引擎指示：传入最新数据时刻作为分段点'
    );
};
