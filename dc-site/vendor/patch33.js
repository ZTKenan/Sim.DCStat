/* ===========================================================================
 *  补丁 33：UTC日心电图扩展到 分差 / 相对增速 / 全站算力
 *  （积分、增速已在补丁 32 中实现）
 * =========================================================================== */
'use strict';

module.exports = function (api) {
    var replace = api.replace;

    // ---- 公共 helper：前一天点映射到当天 24 小时窗口，当天数据覆盖前一天 ----
    replace(
`    // ---------- 模式：分差 ----------
    function drawOneDiff(ctx, history, which, padL, padR, padT, padB, plotW, plotH, W, H, xAt) {`,
`    // dc: 「查看当前UTC日」心电图共用：前一天点映射到当天 24 小时窗口，当天数据覆盖前一天
    function dcEcgCtx(history) {
        var day = 86400000;
        var today = Math.floor(Date.now() / day) * day;
        var prev = today - day;
        var c = {
            on: !!dcUtcDayView,
            day: day,
            today: today,
            prev: prev,
            tNow: history.length ? history[history.length - 1].t : 0
        };
        c.dt = function (t) {
            if (!c.on) return t;
            if (t >= c.today && t < c.today + day) return t;
            if (t >= c.prev && t < c.today) return t + day;
            return null;
        };
        c.layer = function (t) {
            if (!c.on) return '';
            if (t >= c.today) return 'cur';
            if (t >= c.prev) return 'prev';
            return '';
        };
        c.visible = function (t) {
            var d = c.dt(t);
            if (d == null) return false;
            if (c.layer(t) === 'prev' && d <= c.tNow) return false;
            return d >= curViewT0 && d <= curViewT1;
        };
        return c;
    }

    // ---------- 模式：分差 ----------
    function drawOneDiff(ctx, history, which, padL, padR, padT, padB, plotW, plotH, W, H, xAt) {`,
        'UTC日心电图：公共helper'
    );

    // =====================  分差  =====================
    replace(
`        var a = Math.min(diffFrom, diffTo);
        var b = Math.max(diffFrom, diffTo);`,
`        var a = Math.min(diffFrom, diffTo);
        var b = Math.max(diffFrom, diffTo);
        var dcEcg = dcEcgCtx(history);`,
        'UTC日心电图-分差：上下文'
    );
    replace(
`        // ★ 计算图例统计数据（只基于当前窗口内的点）
        var validVals = [];
        for (var k = 0; k < vals.length; k++) {
            if (vals[k] === null) continue;
            if (history[k].t < curViewT0 || history[k].t > curViewT1) continue; // 加这行
            validVals.push({ t: history[k].t, v: vals[k] });
        }`,
`        // ★ 计算图例统计数据（只基于当前窗口内的点）
        // dc: 「查看当前UTC日」心电图：前一天映射到当天窗口，只统计可见部分；
        //     「当前值 / 1小时前」优先取当天这一层，避免被前一天末尾段干扰
        var validVals = [];
        var dcCurVals = [];
        for (var k = 0; k < vals.length; k++) {
            if (vals[k] === null) continue;
            if (!dcEcg.visible(history[k].t)) continue;
            var dk = dcEcg.dt(history[k].t);
            validVals.push({ t: dk, v: vals[k] });
            if (dcEcg.layer(history[k].t) === 'cur') dcCurVals.push({ t: dk, v: vals[k] });
        }
        var statVals = (dcEcg.on && dcCurVals.length) ? dcCurVals : validVals;`,
        'UTC日心电图-分差：图例统计点'
    );
    replace(
`        // ★ 图例统计（此时 rawMax / rawMin 已就绪）
        if (validVals.length > 0) {
            var currentDiff = validVals[validVals.length - 1].v;

            var t1v = validVals[validVals.length - 1].t;
            var oneHourAgo = t1v - 3600000;
            var pastDiff = null;
            for (var k2 = validVals.length - 1; k2 >= 0; k2--) {
                if (validVals[k2].t <= oneHourAgo) { pastDiff = validVals[k2].v; break; }
            }
            if (pastDiff === null && validVals.length > 0) pastDiff = validVals[0].v;`,
`        // ★ 图例统计（此时 rawMax / rawMin 已就绪）
        if (statVals.length > 0) {
            var currentDiff = statVals[statVals.length - 1].v;

            var t1v = statVals[statVals.length - 1].t;
            var oneHourAgo = t1v - 3600000;
            var pastDiff = null;
            for (var k2 = statVals.length - 1; k2 >= 0; k2--) {
                if (statVals[k2].t <= oneHourAgo) { pastDiff = statVals[k2].v; break; }
            }
            if (pastDiff === null && statVals.length > 0) pastDiff = statVals[0].v;`,
        'UTC日心电图-分差：图例统计'
    );
    replace(
`        // ★ Y 轴和最大最小值基于当前窗口内的点
        var inWin = [];
        for (var wi = 0; wi < vals.length; wi++) {
            if (vals[wi] == null) continue;
            if (history[wi].t < curViewT0 || history[wi].t > curViewT1) continue;
            inWin.push(vals[wi]);
        }`,
`        // ★ Y 轴和最大最小值基于当前窗口内的点（UTC日心电图只取可见部分）
        var inWin = [];
        for (var wi = 0; wi < vals.length; wi++) {
            if (vals[wi] == null) continue;
            if (dcEcg.on) {
                if (!dcEcg.visible(history[wi].t)) continue;
            } else if (history[wi].t < curViewT0 || history[wi].t > curViewT1) continue;
            inWin.push(vals[wi]);
        }`,
        'UTC日心电图-分差：Y轴范围'
    );
    replace(
`        var color = COLOR_UP;
        var xs = new Array(history.length);
        for (var xi = 0; xi < history.length; xi++) xs[xi] = xAt(history[xi].t);`,
`        var color = COLOR_UP;
        var xs = new Array(history.length);
        for (var xi = 0; xi < history.length; xi++) {
            var dtx = dcEcg.dt(history[xi].t);
            xs[xi] = xAt(dtx != null ? dtx : history[xi].t);
        }`,
        'UTC日心电图-分差：x坐标'
    );
    replace(
`        // ★ 窗口内首尾索引，前后各多画一个窗口外点
        var firstIn = -1, lastIn = -1;
        for (var fi = 0; fi < history.length; fi++) {
            if (history[fi].t >= curViewT0 && history[fi].t <= curViewT1) {
                if (firstIn < 0) firstIn = fi;
                lastIn = fi;
            }
        }

        if (firstIn >= 0) {
            var drawFrom = Math.max(0, firstIn - 1);
            var drawTo = Math.min(history.length - 1, lastIn + 1);

            // ★ 开启裁剪，限制线条在绘图区内
            ctx.save();
            ctx.beginPath();
            ctx.rect(padL, padT, plotW, plotH);
            ctx.clip();

            // --- 画线 ---
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            // ★ 分差的双一方：任一方是匿名用户，跨天就要断（key 每天轮换）
            var diffAnon = false;
            (function () {
                var snap = history[history.length - 1];
                if (!snap || !snap.i) return;
                var infoA = displayNameInfo(a), infoB = displayNameInfo(b);
                diffAnon = isAnonName(infoA.name) || isAnonName(infoB.name);
            })();

            var lastValid = null;
            for (var i = drawFrom; i <= drawTo; i++) {
                var val = vals[i];
                // ★ 缺失/被清除的数据：跳过但不打断，前后正常点直接连起来
                if (val === null) continue;
                // ★ 断点：真实异常 / 周月清榜 / 匿名跨天
                var y = yAt(val);
                // ★ 只在「上一点 → 本点」这一段断开（清榜 / 匿名跨天）：本点照样画出来，
                //   整点丢弃会让 30 分钟采样凭空少一个点，视觉上等于断了整整 1 小时
                if (isBreakAt(history[i], 'diff', scopeMode) ||
                    isCrossDayBreak(history[i], diffAnon)) {
                    ctx.moveTo(xs[i], y);
                    lastValid = { t: history[i].t, x: xs[i], y: y };
                    continue;
                }
                if (lastValid == null) {
                    ctx.moveTo(xs[i], y);
                } else if (history[i].t - lastValid.t > CONFIG.DASH_GAP_MS) {
                    // ★ 数据间隔 > 3 小时：虚线跨接
                    ctx.save();
                    ctx.setLineDash([4, 2]);
                    ctx.moveTo(lastValid.x, lastValid.y);
                    ctx.lineTo(xs[i], y);
                    ctx.restore();
                } else {
                    ctx.lineTo(xs[i], y);
                }
                lastValid = { t: history[i].t, x: xs[i], y: y };
            }
            ctx.stroke();

            // --- 画点 ---
            ctx.fillStyle = color;
            ctx.beginPath();
            var dots = 0;
            for (var j = 0; j < history.length; j++) {
                if (history[j].t < curViewT0 || history[j].t > curViewT1) continue;
                var v2 = vals[j];
                if (v2 === null) continue;
                if (isBreakAt(history[j], 'diff', scopeMode)) continue;
                if (isCrossDayBreak(history[j], diffAnon)) continue;

                var px = xs[j], py = yAt(v2);
                ctx.moveTo(px + 2, py);
                ctx.arc(px, py, 2, 0, Math.PI * 2);
                dots++;
            }
            if (dots) ctx.fill();

            // ★ 恢复画布状态，保证后续内容不受影响
            ctx.restore();
        }`,
`        // ★ 窗口内首尾索引，前后各多画一个窗口外点
        // dc: 「查看当前UTC日」心电图：前一天点映射到当天同位置，当天数据覆盖前一天；
        //     分层画线，前一天只画尚未被当天覆盖的末尾段（dt > 当前时刻）
        var diffAnon = false;
        (function () {
            var snap = history[history.length - 1];
            if (!snap || !snap.i) return;
            var infoA = displayNameInfo(a), infoB = displayNameInfo(b);
            diffAnon = isAnonName(infoA.name) || isAnonName(infoB.name);
        })();
        var dcLayers = dcEcg.on ? ['prev', 'cur'] : [null];

        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, padT, plotW, plotH);
        ctx.clip();

        dcLayers.forEach(function (layerName) {
            var firstIn = -1, lastIn = -1;
            for (var fi = 0; fi < history.length; fi++) {
                if (dcEcg.on) {
                    if (dcEcg.layer(history[fi].t) !== layerName) continue;
                    var dfi = dcEcg.dt(history[fi].t);
                    if (dfi == null) continue;
                    if (layerName === 'prev' && dfi <= dcEcg.tNow) continue;
                    if (dfi < curViewT0 || dfi > curViewT1) continue;
                } else if (history[fi].t < curViewT0 || history[fi].t > curViewT1) continue;
                if (firstIn < 0) firstIn = fi;
                lastIn = fi;
            }
            if (firstIn < 0) return;

            var drawFrom = Math.max(0, firstIn - 1);
            var drawTo = Math.min(history.length - 1, lastIn + 1);

            // --- 画线 ---
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            var lastValid = null;
            for (var i = drawFrom; i <= drawTo; i++) {
                var val = vals[i];
                // ★ 缺失/被清除的数据：跳过但不打断，前后正常点直接连起来
                if (val === null) continue;
                if (dcEcg.on) {
                    if (dcEcg.layer(history[i].t) !== layerName) continue;
                    var dti = dcEcg.dt(history[i].t);
                    if (dti == null) continue;
                    if (layerName === 'prev' && dti <= dcEcg.tNow) continue;
                }
                // ★ 断点：真实异常 / 周月清榜 / 匿名跨天
                var y = yAt(val);
                // ★ 只在「上一点 → 本点」这一段断开（清榜 / 匿名跨天）：本点照样画出来，
                //   整点丢弃会让 30 分钟采样凭空少一个点，视觉上等于断了整整 1 小时
                if (isBreakAt(history[i], 'diff', scopeMode) ||
                    isCrossDayBreak(history[i], diffAnon)) {
                    ctx.moveTo(xs[i], y);
                    lastValid = { t: history[i].t, x: xs[i], y: y };
                    continue;
                }
                if (lastValid == null) {
                    ctx.moveTo(xs[i], y);
                } else if (history[i].t - lastValid.t > CONFIG.DASH_GAP_MS) {
                    // ★ 数据间隔 > 3 小时：虚线跨接
                    ctx.save();
                    ctx.setLineDash([4, 2]);
                    ctx.moveTo(lastValid.x, lastValid.y);
                    ctx.lineTo(xs[i], y);
                    ctx.restore();
                } else {
                    ctx.lineTo(xs[i], y);
                }
                lastValid = { t: history[i].t, x: xs[i], y: y };
            }
            ctx.stroke();

            // --- 画点 ---
            ctx.fillStyle = color;
            ctx.beginPath();
            var dots = 0;
            for (var j = firstIn; j <= lastIn; j++) {
                var v2 = vals[j];
                if (v2 === null) continue;
                if (isBreakAt(history[j], 'diff', scopeMode)) continue;
                if (isCrossDayBreak(history[j], diffAnon)) continue;

                var px = xs[j], py = yAt(v2);
                ctx.moveTo(px + 2, py);
                ctx.arc(px, py, 2, 0, Math.PI * 2);
                dots++;
            }
            if (dots) ctx.fill();
        });
        ctx.restore();`,
        'UTC日心电图-分差：分层绘制'
    );

    // =====================  相对增速  =====================
    replace(
`    function drawRatioChart(ctx, history, padL, padR, padT, padB, plotW, plotH, W, H, xAt) {
        if (history.length < 2) {
            ctx.fillStyle = '#8b93a3';
            ctx.font = '12px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('至少需要两个快照才能算增量', padL + plotW / 2, padT + plotH / 2);
            return;
        }

        var people = {};
        var lastSnap = history[history.length - 1];`,
`    function drawRatioChart(ctx, history, padL, padR, padT, padB, plotW, plotH, W, H, xAt) {
        if (history.length < 2) {
            ctx.fillStyle = '#8b93a3';
            ctx.font = '12px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('至少需要两个快照才能算增量', padL + plotW / 2, padT + plotH / 2);
            return;
        }

        var people = {};
        var lastSnap = history[history.length - 1];
        var dcEcg = dcEcgCtx(history);`,
        'UTC日心电图-相对增速：上下文'
    );
    replace(
`        var allVals = [];
        series.forEach(function (s) {
            s.forEach(function (v) { if (v != null) allVals.push(v); });
        });`,
`        // dc: 「查看当前UTC日」心电图：Y 轴只统计可见部分（当天层 + 前一天未覆盖的末尾段）
        var allVals = [];
        series.forEach(function (s) {
            for (var si = 0; si < s.length; si++) {
                var v = s[si];
                if (v == null) continue;
                if (dcEcg.on && !dcEcg.visible(history[si].t)) continue;
                allVals.push(v);
            }
        });`,
        'UTC日心电图-相对增速：Y轴范围'
    );
    replace(
`        // ★ 匿名用户集合：跨天时这些人要断线
        var anonSet2 = buildAnonNameSet(ids, nameById);

        ids.forEach(function (id, idx) {
            var color = people[id].color || COLOR_A[idx % COLOR_A.length];
            var smooth = smoothedSeries[idx];
            var vals = series[idx];

            var firstIn = -1, lastIn = -1;
            for (var fi = 0; fi < history.length; fi++) {
                if (history[fi].t >= curViewT0 && history[fi].t <= curViewT1) {
                    if (firstIn < 0) firstIn = fi;
                    lastIn = fi;
                }
            }
            if (firstIn < 0) return;

            var drawFrom = Math.max(0, firstIn - 1);
            var drawTo = Math.min(history.length - 1, lastIn + 1);

            ctx.save();
            ctx.beginPath();
            ctx.rect(padL, padT, plotW, plotH);
            ctx.clip();

            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();

            var lastValid = null;   // { t, x, y } 上一个有效绘制点
            for (var i = drawFrom; i <= drawTo; i++) {
                var v = vals[i];
                // ★ 缺失/被手动清除的数据：跳过但不打断，前后正常点直接连起来
                if (v == null) continue;
                // ★ 断线：真实异常 + 匿名用户跨天
                var x = xAt(history[i].t);
                var y = yAt(smooth.flattenedVals[i] !== null ? smooth.flattenedVals[i] : v);
                if (isBreakAt(history[i], 'ratio', scopeMode) ||
                    isCrossDayBreak(history[i], anonSet2[id])) {
                    // ★ 只断这一段，本点照画（避免 30 分钟采样时少一个点、看起来断了 1 小时）
                    ctx.moveTo(x, y);
                    lastValid = { t: history[i].t, x: x, y: y };
                    continue;
                }
                if (lastValid == null) {
                    ctx.moveTo(x, y);
                } else if (history[i].t - lastValid.t > CONFIG.DASH_GAP_MS) {
                    // ★ 数据间隔 > 3 小时：虚线跨接
                    ctx.save();
                    ctx.setLineDash([4, 2]);
                    ctx.moveTo(lastValid.x, lastValid.y);
                    ctx.lineTo(x, y);
                    ctx.restore();
                } else {
                    ctx.lineTo(x, y);
                }
                lastValid = { t: history[i].t, x: x, y: y };
            }
            ctx.stroke();

            ctx.fillStyle = color;
            ctx.beginPath();
            var dots = 0;
            for (var j = firstIn; j <= lastIn; j++) {
                if (vals[j] == null) continue;
                if (!smooth.keepFlags[j]) continue;
                if (isBreakAt(history[j], 'ratio', scopeMode)) continue;
                if (isCrossDayBreak(history[j], anonSet2[id])) continue;
                var px = xAt(history[j].t);
                var py = yAt(smooth.flattenedVals[j] !== null ? smooth.flattenedVals[j] : vals[j]);
                ctx.moveTo(px + 1.8, py);
                ctx.arc(px, py, 1.8, 0, Math.PI * 2);
                dots++;
            }
            if (dots) ctx.fill();

            ctx.restore();
        });`,
`        // ★ 匿名用户集合：跨天时这些人要断线
        var anonSet2 = buildAnonNameSet(ids, nameById);

        // dc: 「查看当前UTC日」心电图：前一天映射到当天窗口，当天数据覆盖前一天；分层绘制
        var dcLayers = dcEcg.on ? ['prev', 'cur'] : [null];
        ids.forEach(function (id, idx) {
            var color = people[id].color || COLOR_A[idx % COLOR_A.length];
            var smooth = smoothedSeries[idx];
            var vals = series[idx];

            dcLayers.forEach(function (layerName) {
                var firstIn = -1, lastIn = -1;
                for (var fi = 0; fi < history.length; fi++) {
                    if (dcEcg.on) {
                        if (dcEcg.layer(history[fi].t) !== layerName) continue;
                        var dfi = dcEcg.dt(history[fi].t);
                        if (dfi == null) continue;
                        if (layerName === 'prev' && dfi <= dcEcg.tNow) continue;
                        if (dfi < curViewT0 || dfi > curViewT1) continue;
                    } else if (history[fi].t < curViewT0 || history[fi].t > curViewT1) continue;
                    if (firstIn < 0) firstIn = fi;
                    lastIn = fi;
                }
                if (firstIn < 0) return;

                var drawFrom = Math.max(0, firstIn - 1);
                var drawTo = Math.min(history.length - 1, lastIn + 1);

                ctx.save();
                ctx.beginPath();
                ctx.rect(padL, padT, plotW, plotH);
                ctx.clip();

                ctx.strokeStyle = color;
                ctx.lineWidth = 2;
                ctx.beginPath();

                var lastValid = null;   // { t, x, y } 上一个有效绘制点
                for (var i = drawFrom; i <= drawTo; i++) {
                    var v = vals[i];
                    // ★ 缺失/被手动清除的数据：跳过但不打断，前后正常点直接连起来
                    if (v == null) continue;
                    if (dcEcg.on) {
                        if (dcEcg.layer(history[i].t) !== layerName) continue;
                        var dti = dcEcg.dt(history[i].t);
                        if (dti == null) continue;
                        if (layerName === 'prev' && dti <= dcEcg.tNow) continue;
                    }
                    // ★ 断线：真实异常 + 匿名用户跨天
                    var x = xAt(dcEcg.on ? dcEcg.dt(history[i].t) : history[i].t);
                    var y = yAt(smooth.flattenedVals[i] !== null ? smooth.flattenedVals[i] : v);
                    if (isBreakAt(history[i], 'ratio', scopeMode) ||
                        isCrossDayBreak(history[i], anonSet2[id])) {
                        // ★ 只断这一段，本点照画（避免 30 分钟采样时少一个点、看起来断了 1 小时）
                        ctx.moveTo(x, y);
                        lastValid = { t: history[i].t, x: x, y: y };
                        continue;
                    }
                    if (lastValid == null) {
                        ctx.moveTo(x, y);
                    } else if (history[i].t - lastValid.t > CONFIG.DASH_GAP_MS) {
                        // ★ 数据间隔 > 3 小时：虚线跨接
                        ctx.save();
                        ctx.setLineDash([4, 2]);
                        ctx.moveTo(lastValid.x, lastValid.y);
                        ctx.lineTo(x, y);
                        ctx.restore();
                    } else {
                        ctx.lineTo(x, y);
                    }
                    lastValid = { t: history[i].t, x: x, y: y };
                }
                ctx.stroke();

                ctx.fillStyle = color;
                ctx.beginPath();
                var dots = 0;
                for (var j = firstIn; j <= lastIn; j++) {
                    if (vals[j] == null) continue;
                    if (!smooth.keepFlags[j]) continue;
                    if (isBreakAt(history[j], 'ratio', scopeMode)) continue;
                    if (isCrossDayBreak(history[j], anonSet2[id])) continue;
                    var px = xAt(dcEcg.on ? dcEcg.dt(history[j].t) : history[j].t);
                    var py = yAt(smooth.flattenedVals[j] !== null ? smooth.flattenedVals[j] : vals[j]);
                    ctx.moveTo(px + 1.8, py);
                    ctx.arc(px, py, 1.8, 0, Math.PI * 2);
                    dots++;
                }
                if (dots) ctx.fill();

                ctx.restore();
            });
        });`,
        'UTC日心电图-相对增速：分层绘制'
    );

    // =====================  全站算力  =====================
    replace(
`    function drawGlobalChart(ctx, history, padL, padR, padT, padB, plotW, plotH, W, H, xAt) {
        // ★ 全站算力强制使用总榜数据（g.t）
        var isTotal = true;
        var key = 't';`,
`    function drawGlobalChart(ctx, history, padL, padR, padT, padB, plotW, plotH, W, H, xAt) {
        // ★ 全站算力强制使用总榜数据（g.t）
        var isTotal = true;
        var key = 't';
        var dcEcg = dcEcgCtx(history);`,
        'UTC日心电图-全站算力：上下文'
    );
    replace(
`        // y 轴：窗口内
        var inWin = [];
        for (var w = 0; w < raw.length; w++) {
            if (raw[w].t < curViewT0 || raw[w].t > curViewT1) continue;
            if (series[w] == null) continue;
            inWin.push(series[w]);
        }`,
`        // y 轴：窗口内（UTC日心电图只取可见部分）
        var inWin = [];
        for (var w = 0; w < raw.length; w++) {
            if (dcEcg.on) {
                if (!dcEcg.visible(raw[w].t)) continue;
            } else if (raw[w].t < curViewT0 || raw[w].t > curViewT1) continue;
            if (series[w] == null) continue;
            inWin.push(series[w]);
        }`,
        'UTC日心电图-全站算力：Y轴范围'
    );
    replace(
`        var color = COLOR_A[0];

        var firstIn = -1, lastIn = -1;
        for (var fi = 0; fi < raw.length; fi++) {
            if (raw[fi].t >= curViewT0 && raw[fi].t <= curViewT1) {
                if (firstIn < 0) firstIn = fi;
                lastIn = fi;
            }
        }

        if (firstIn >= 0) {
            var drawFrom = Math.max(0, firstIn - 1);
            var drawTo = Math.min(raw.length - 1, lastIn + 1);
            ctx.save();
            ctx.beginPath();
            ctx.rect(padL, padT, plotW, plotH);
            ctx.clip();
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            var lastValid = null;   // { t, x, y } 上一个有效绘制点
            for (var a = drawFrom; a <= drawTo; a++) {
                var v = series[a];
                // ★ 缺失数据：跳过但不打断；全站曲线不存在匿名用户问题，跨天不断
                if (v == null) continue;
                var x = xAt(raw[a].t);
                var y = yAt(resSmooth.flattenedVals[a] !== null ? resSmooth.flattenedVals[a] : v);
                if (isBreakAt(raw[a], 'global', scopeMode)) {
                    // ★ 只在「上一点 → 本点」这一段断开，本点照画（否则会凭空少一个采样点）
                    ctx.moveTo(x, y);
                    lastValid = { t: raw[a].t, x: x, y: y };
                    continue;
                }
                if (lastValid == null) {
                    ctx.moveTo(x, y);
                } else if (raw[a].t - lastValid.t > CONFIG.DASH_GAP_MS) {
                    // ★ 数据间隔 > 3 小时：虚线跨接
                    ctx.save();
                    ctx.setLineDash([4, 2]);
                    ctx.moveTo(lastValid.x, lastValid.y);
                    ctx.lineTo(x, y);
                    ctx.restore();
                } else {
                    ctx.lineTo(x, y);
                }
                lastValid = { t: raw[a].t, x: x, y: y };
            }
            ctx.stroke();

            // ★ 画点
            ctx.fillStyle = color;
            ctx.beginPath();
            var dots = 0;
            for (var b = firstIn; b <= lastIn; b++) {
                if (series[b] == null) continue;
                if (!resSmooth.keepFlags[b]) continue;

                var px = xAt(raw[b].t);
                var py = yAt(resSmooth.flattenedVals[b] !== null ? resSmooth.flattenedVals[b] : series[b]);
                ctx.moveTo(px + 1.8, py);
                ctx.arc(px, py, 1.8, 0, Math.PI * 2);
                dots++;
            }
            if (dots) ctx.fill();
            ctx.restore();
        }`,
`        var color = COLOR_A[0];
        // dc: 「查看当前UTC日」心电图：前一天映射到当天窗口，当天数据覆盖前一天；分层绘制
        var dcLayers = dcEcg.on ? ['prev', 'cur'] : [null];

        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, padT, plotW, plotH);
        ctx.clip();

        dcLayers.forEach(function (layerName) {
            var firstIn = -1, lastIn = -1;
            for (var fi = 0; fi < raw.length; fi++) {
                if (dcEcg.on) {
                    if (dcEcg.layer(raw[fi].t) !== layerName) continue;
                    var dfi = dcEcg.dt(raw[fi].t);
                    if (dfi == null) continue;
                    if (layerName === 'prev' && dfi <= dcEcg.tNow) continue;
                    if (dfi < curViewT0 || dfi > curViewT1) continue;
                } else if (raw[fi].t < curViewT0 || raw[fi].t > curViewT1) continue;
                if (firstIn < 0) firstIn = fi;
                lastIn = fi;
            }
            if (firstIn < 0) return;

            var drawFrom = Math.max(0, firstIn - 1);
            var drawTo = Math.min(raw.length - 1, lastIn + 1);
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            var lastValid = null;   // { t, x, y } 上一个有效绘制点
            for (var a = drawFrom; a <= drawTo; a++) {
                var v = series[a];
                // ★ 缺失数据：跳过但不打断；全站曲线不存在匿名用户问题，跨天不断
                if (v == null) continue;
                if (dcEcg.on) {
                    if (dcEcg.layer(raw[a].t) !== layerName) continue;
                    var dta = dcEcg.dt(raw[a].t);
                    if (dta == null) continue;
                    if (layerName === 'prev' && dta <= dcEcg.tNow) continue;
                }
                var x = xAt(dcEcg.on ? dcEcg.dt(raw[a].t) : raw[a].t);
                var y = yAt(resSmooth.flattenedVals[a] !== null ? resSmooth.flattenedVals[a] : v);
                if (isBreakAt(raw[a], 'global', scopeMode)) {
                    // ★ 只在「上一点 → 本点」这一段断开，本点照画（否则会凭空少一个采样点）
                    ctx.moveTo(x, y);
                    lastValid = { t: raw[a].t, x: x, y: y };
                    continue;
                }
                if (lastValid == null) {
                    ctx.moveTo(x, y);
                } else if (raw[a].t - lastValid.t > CONFIG.DASH_GAP_MS) {
                    // ★ 数据间隔 > 3 小时：虚线跨接
                    ctx.save();
                    ctx.setLineDash([4, 2]);
                    ctx.moveTo(lastValid.x, lastValid.y);
                    ctx.lineTo(x, y);
                    ctx.restore();
                } else {
                    ctx.lineTo(x, y);
                }
                lastValid = { t: raw[a].t, x: x, y: y };
            }
            ctx.stroke();

            // ★ 画点
            ctx.fillStyle = color;
            ctx.beginPath();
            var dots = 0;
            for (var b = firstIn; b <= lastIn; b++) {
                if (series[b] == null) continue;
                if (!resSmooth.keepFlags[b]) continue;

                var px = xAt(dcEcg.on ? dcEcg.dt(raw[b].t) : raw[b].t);
                var py = yAt(resSmooth.flattenedVals[b] !== null ? resSmooth.flattenedVals[b] : series[b]);
                ctx.moveTo(px + 1.8, py);
                ctx.arc(px, py, 1.8, 0, Math.PI * 2);
                dots++;
            }
            if (dots) ctx.fill();
        });
        ctx.restore();`,
        'UTC日心电图-全站算力：分层绘制'
    );

    // 活跃画像没有时间轴，不画「最新数据末尾竖线」
    replace(
`        // dc: 「查看当前UTC日」心电图视图：在当前最新数据末尾画一条竖线
        if (dcUtcDayView && viewMode !== 'bars' && viewMode !== 'pie') {`,
`        // dc: 「查看当前UTC日」心电图视图：在当前最新数据末尾画一条竖线
        if (dcUtcDayView && viewMode !== 'bars' && viewMode !== 'pie' && viewMode !== 'activity') {`,
        'UTC日心电图：活跃画像不画竖线'
    );
};
