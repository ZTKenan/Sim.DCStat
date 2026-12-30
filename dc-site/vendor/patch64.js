'use strict';
// 补分（上游故障恢复后一次性补发平均分）的识别/过滤 + 时间轴竖虚线；
// 另外把相对增速、全站算力在 7 天前小时/6 小时采样下的窗口改成随采样间隔自适应。
module.exports = function (api) {
    const replace = api.replace;

    // 1) localStorage 读回时保留补分标记（服务端 c 标记不能在客户端丢失）
    replace(
        "                if (e.nf) o.nf = e.nf;   // ★ 跨天标记必须持久化，否则重载后匿名用户断线失效",
        "                if (e.nf) o.nf = e.nf;   // ★ 跨天标记必须持久化，否则重载后匿名用户断线失效\n" +
        "                if (e.c) o.c = e.c;      // 补分快照标记",
        '保留补分标记 c'
    );

    replace(
        "    var IMPORT_KEEP_KEYS = ['i', 'w', 'r', 'g', 'x', 'xw', 'xr', 'nf'];",
        "    var IMPORT_KEEP_KEYS = ['i', 'w', 'r', 'g', 'x', 'xw', 'xr', 'nf', 'c'];",
        '导入保留补分标记'
    );

    // 2) 渲染入口统一过滤补分，所有模式和统计都使用同一份过滤后的历史
    replace(
        "    function render(history) {\n        lastRenderHistory = history || [];",
        "    function render(history) {\n        history = dcCompFilterHistory(history || []);\n        lastRenderHistory = history;",
        '渲染入口过滤补分数据'
    );

    // 3) 插入补分检测/过滤/虚线函数（放在 drawChart 之前，函数声明会提升）
    replace(
        "    function drawChart(canvas, history) {\n        if (!canvas) return;",
        dcCompHelpers() + "\n\n    function drawChart(canvas, history) {\n        if (!canvas) return;",
        '插入补分检测与过滤函数'
    );

    // 4) drawChart 也过滤一次（关着面板后重开等直接调用的情况），并保存标记时间
    replace(
        "        history = dcThinByComputeStep(history);   // dc: 按底部「绘图采样间隔」滑块抽稀参与计算的历史（默认10分钟=不抽）；只影响前端，不改服务端原始快照",
        "        history = dcCompFilterHistory(history);   // dc: 过滤补分快照（c 标记或本地判定），额外增量不计入后续曲线\n" +
        "        var dcCompMarksNow = history.__dcCompMarks || [];\n" +
        "        history = dcThinByComputeStep(history);   // dc: 按底部「绘图采样间隔」滑块抽稀参与计算的历史（默认10分钟=不抽）；只影响前端，不改服务端原始快照",
        'drawChart 过滤补分'
    );

    // 5) 所有有时间轴的模式都画补分竖虚线（不受引擎标记样式/开关控制）
    replace(
        "        if (viewMode === 'rate' || viewMode === 'ratio' || viewMode === 'global') {\n            drawEngineMarks(ctx, padL, padT, plotW, plotH, xAt, viewT0, viewT1, tMax);\n        }",
        "        if (viewMode === 'rate' || viewMode === 'ratio' || viewMode === 'global') {\n            drawEngineMarks(ctx, padL, padT, plotW, plotH, xAt, viewT0, viewT1, tMax);\n        }\n" +
        "        if (viewMode !== 'pie' && viewMode !== 'activity' && viewMode !== 'bars') {\n" +
        "            drawCompMarks(ctx, padL, padT, plotW, plotH, xAt, viewT0, viewT1, tMax, dcCompMarksNow);\n" +
        "        }",
        '补分竖虚线（独立于引擎标记）'
    );

    // 6) 相对增速：7 天前按小时/6 小时采样时，按局部采样间隔放宽 1 小时窗口
    replace(
        "        // ★ 相对增速：每个人过去 1 小时内的总分增量占全站（全体用户）这 1 小时增量的百分比\n" +
        "        var series = [];\n" +
        "        ids.forEach(function () {\n" +
        "            series.push(new Array(history.length).fill(null));\n" +
        "        });\n" +
        "\n" +
        "        var LOOKBACK_MS = 60 * 60 * 1000;",
        "        // ★ 相对增速：每个人过去 1 小时内的总分增量占全站（全体用户）这 1 小时增量的百分比\n" +
        "        var series = [];\n" +
        "        ids.forEach(function () {\n" +
        "            series.push(new Array(history.length).fill(null));\n" +
        "        });\n" +
        "\n" +
        "        var LOOKBACK_MS = 60 * 60 * 1000;\n" +
        "        var LOOKBACK_MAX_MS = 48 * 60 * 60 * 1000;   // dc: 更老的 6 小时采样最多放宽到 48 小时",
        '相对增速窗口上限'
    );
    replace(
        "        for (var i = 0; i < history.length; i++) {\n            var currT = history[i].t;\n            var loIdx = lowerIdxT(history, currT - LOOKBACK_MS);",
        "        for (var i = 0; i < history.length; i++) {\n            var currT = history[i].t;\n" +
        "            // dc: 7 天前服务端按小时/6 小时抽稀，固定 1 小时窗只剩一段；按局部采样间隔放宽窗口\n" +
        "            var lookbackMs = Math.max(LOOKBACK_MS, 4 * dcLocalStepMs(history, i));\n" +
        "            if (lookbackMs > LOOKBACK_MAX_MS) lookbackMs = LOOKBACK_MAX_MS;\n" +
        "            var loIdx = lowerIdxT(history, currT - lookbackMs);",
        '相对增速自适应窗口'
    );

    // 7) 全站算力：回归半窗与横向平滑窗随局部采样间隔自适应
    replace(
        "            var HALF = 60 * 60 * 1000;          // 回归半窗 15 分钟\n" +
        "            var HALF_MAX = 6 * 3600 * 1000;     // 最多放宽到 6 小时\n" +
        "            var MIN_PTS = 3;",
        "            var HALF = 60 * 60 * 1000;          // 回归半窗下限 1 小时\n" +
        "            var HALF_MAX = 6 * 3600 * 1000;     // 兜底放宽上限（首轮自适应可超过它）\n" +
        "            var MIN_PTS = 5;",
        '全站算力回归最少点数'
    );
    replace(
        "                var ti = raw[k].t;\n                var half = HALF, lo, hi, cnt;",
        "                var ti = raw[k].t;\n" +
        "                var half = Math.max(HALF, 2 * dcLocalStepMs(raw, k));   // dc: 小时/6 小时采样时放大回归窗，保证有足够样本\n" +
        "                var lo, hi, cnt;",
        '全站算力自适应回归窗'
    );
    replace(
        "            var WIN_MS = 60 * 60 * 1000;          // 平滑窗口总宽（前后各 30 分钟）\n" +
        "            var HALF_W = WIN_MS / 2;\n" +
        "            var RAW_RECENT = 60 * 60 * 1000;      // 最新 1 小时用原值",
        "            var WIN_MS = 60 * 60 * 1000;          // 平滑窗口总宽下限（前后各 30 分钟）\n" +
        "            var RAW_RECENT = 60 * 60 * 1000;      // 最新 1 小时用原值",
        '全站算力平滑窗口下限'
    );
    replace(
        "                var num2 = 0, den2 = 0;\n" +
        "                for (var k3 = 0; k3 < raw.length; k3++) {\n" +
        "                    if (series[k3] == null) continue;\n" +
        "                    var dAbs = Math.abs(raw[k3].t - raw[k2].t);\n" +
        "                    if (dAbs > HALF_W) continue;\n" +
        "                    var wgt = 1 - dAbs / HALF_W;\n" +
        "                    num2 += series[k3] * wgt * wgt;\n" +
        "                    den2 += wgt * wgt;\n" +
        "                }",
        "                var halfW = Math.max(WIN_MS / 2, 4 * dcLocalStepMs(raw, k2));   // dc: 小时/6 小时采样时保证平滑窗覆盖相邻点\n" +
        "                var num2 = 0, den2 = 0;\n" +
        "                for (var k3 = 0; k3 < raw.length; k3++) {\n" +
        "                    if (series[k3] == null) continue;\n" +
        "                    var dAbs = Math.abs(raw[k3].t - raw[k2].t);\n" +
        "                    if (dAbs > halfW) continue;\n" +
        "                    var wgt = 1 - dAbs / halfW;\n" +
        "                    num2 += series[k3] * wgt * wgt;\n" +
        "                    den2 += wgt * wgt;\n" +
        "                }",
        '全站算力自适应平滑窗'
    );
};

function dcCompHelpers() {
    return [
        "    // ================= dc: 补分快照检测与过滤 =================",
        "    // 判据与服务端 dc-server/comp-flags.js 一致：全站冲高 + 活跃用户普遍冲高 + 下一段恢复。",
        "    // 服务端会给命中快照打 c:1；独立脚本没有服务端标记时，这里按同一判据本地补标。",
        "    function dcCompMedian(list) {",
        "        if (!list.length) return null;",
        "        var s = list.slice().sort(function (a, b) { return a - b; });",
        "        return s[Math.floor(s.length / 2)];",
        "    }",
        "    function dcCompUsersRates(history) {",
        "        var out = [];",
        "        for (var i = 0; i < history.length; i++) {",
        "            var map = {};",
        "            if (i > 0) {",
        "                var a = history[i - 1], b = history[i];",
        "                var dt = (b.t - a.t) / 60000;",
        "                if (dt > 0 && Array.isArray(a.i) && Array.isArray(a.p) && Array.isArray(b.i) && Array.isArray(b.p)) {",
        "                    var prevAt = {};",
        "                    for (var k = 0; k < a.i.length && k < a.p.length; k++) prevAt[a.i[k]] = k;",
        "                    for (var k2 = 0; k2 < b.i.length && k2 < b.p.length; k2++) {",
        "                        var id = b.i[k2];",
        "                        var at = prevAt[id];",
        "                        if (at === undefined || a.p[at] == null || b.p[k2] == null) continue;",
        "                        map[id] = (b.p[k2] - a.p[at]) / dt;",
        "                    }",
        "                }",
        "            }",
        "            out.push(map);",
        "        }",
        "        return out;",
        "    }",
        "    function dcCompGlobalRates(history) {",
        "        var out = new Array(history.length).fill(null);",
        "        for (var i = 1; i < history.length; i++) {",
        "            var a = history[i - 1], b = history[i];",
        "            if (!a.g || !b.g) continue;",
        "            var dt = (b.t - a.t) / 60000;",
        "            if (dt > 0) out[i] = (b.g.t - a.g.t) / dt;",
        "        }",
        "        return out;",
        "    }",
        "    function dcCompNeighbourMedian(rates, i, minValue) {",
        "        var buf = [];",
        "        for (var k = i - 3; k <= i + 3; k++) {",
        "            if (k === i || k < 1 || k >= rates.length) continue;",
        "            var v = rates[k];",
        "            if (v == null || !(v > (minValue || 0))) continue;",
        "            buf.push(v);",
        "        }",
        "        var m = dcCompMedian(buf);",
        "        return m != null && m > 0 ? m : null;",
        "    }",
        "    function dcCompUserNeighbourMedian(users, i, id) {",
        "        var buf = [];",
        "        for (var k = i - 3; k <= i + 3; k++) {",
        "            if (k === i || k < 1 || k >= users.length) continue;",
        "            var v = users[k] && users[k][id];",
        "            if (v == null || !(v > 100)) continue;",
        "            buf.push(v);",
        "        }",
        "        var m = dcCompMedian(buf);",
        "        return m != null && m > 0 ? m : null;",
        "    }",
        "    function dcCompMarkLocal(history) {",
        "        if (!history || history.length < 5) return 0;",
        "        var users = dcCompUsersRates(history);",
        "        var globals = dcCompGlobalRates(history);",
        "        var changed = 0;",
        "        for (var i = 1; i < history.length; i++) {",
        "            var cur = history[i];",
        "            if (!cur || cur.c) continue;",
        "            if (i + 1 >= history.length) continue;",
        "            var g = globals[i];",
        "            if (g == null || !(g > 0)) continue;",
        "            var gBase = dcCompNeighbourMedian(globals, i, 0);",
        "            if (gBase == null || g < 8 * gBase) continue;",
        "            var judged = 0, spikes = 0;",
        "            var rates = users[i];",
        "            for (var id in rates) {",
        "                if (!Object.prototype.hasOwnProperty.call(rates, id)) continue;",
        "                var r = rates[id];",
        "                if (r == null || !(r > 100)) continue;",
        "                var base = dcCompUserNeighbourMedian(users, i, id);",
        "                if (base == null) continue;",
        "                judged++;",
        "                if (r >= 2.5 * base) spikes++;",
        "            }",
        "            if (judged < 5 || spikes / judged < 0.6) continue;",
        "            var gNext = globals[i + 1];",
        "            if (gNext == null || gNext > 2 * gBase) continue;",
        "            cur.c = 1;",
        "            changed++;",
        "        }",
        "        return changed;",
        "    }",
        "    function dcCompGetVal(entry, field, id) {",
        "        if (!entry) return null;",
        "        if (id == null) return entry.g && entry.g[field] != null ? entry.g[field] : null;",
        "        if (!entry.i || !entry[field]) return null;",
        "        var k = entry.i.indexOf(id);",
        "        return k >= 0 && entry[field][k] != null ? entry[field][k] : null;",
        "    }",
        "    // 该段比正常节奏多出来的分；正常节奏优先用下一段（补分后立刻恢复）的分/分钟。",
        "    function dcCompExcess(cur, prev, next, prevprev, field, id, dt) {",
        "        var c = dcCompGetVal(cur, field, id), p = dcCompGetVal(prev, field, id);",
        "        if (c == null || p == null) return 0;",
        "        var dv = c - p;",
        "        if (!(dv > 0)) return 0;",
        "        var rate = null;",
        "        if (next) {",
        "            var n = dcCompGetVal(next, field, id);",
        "            var dn = (next.t - cur.t) / 60000;",
        "            if (n != null && dn > 0) rate = (n - c) / dn;",
        "        }",
        "        if (rate != null && !(rate > 0)) rate = null;",
        "        if (rate == null && prevprev) {",
        "            var pv = dcCompGetVal(prevprev, field, id);",
        "            var dp = (prev.t - prevprev.t) / 60000;",
        "            if (pv != null && dp > 0) rate = (p - pv) / dp;",
        "        }",
        "        if (rate == null || !(rate > 0)) rate = 0;",
        "        var ex = dv - rate * dt;",
        "        return ex > 0 ? ex : 0;",
        "    }",
        "    // 过滤补分：去掉补分快照，把多出来的分从之后所有累计值里减掉；",
        "    // 周榜/月榜的差值到下一次清榜就失效，避免清榜后继续减成负数。",
        "    function dcCompFilterHistory(history) {",
        "        if (!Array.isArray(history) || !history.length) {",
        "            if (Array.isArray(history)) history.__dcCompMarks = history.__dcCompMarks || [];",
        "            return history;",
        "        }",
        "        if (history.__dcCompFiltered) return history;",
        "        var last = history[history.length - 1];",
        "        var checkKey = history.length + '|' + (last ? last.t : '');",
        "        if (!window.__dcServerMode && history.__dcCompCheckKey !== checkKey) {",
        "            dcCompMarkLocal(history);",
        "            history.__dcCompCheckKey = checkKey;",
        "        }",
        "        var flags = [];",
        "        for (var i = 0; i < history.length; i++) {",
        "            if (history[i] && history[i].c) flags.push(i);",
        "        }",
        "        if (!flags.length) { history.__dcCompMarks = []; return history; }",
        "        var flagSet = {};",
        "        for (var fi = 0; fi < flags.length; fi++) flagSet[flags[fi]] = 1;",
        "        var marks = [];",
        "        var offP = Object.create(null), offW = Object.create(null), offR = Object.create(null);",
        "        var offGT = 0, offGW = 0, offGR = 0;",
        "        var out = [];",
        "        var prevKeptT = null;",
        "        var carry = null;",
        "        for (var j = 0; j < history.length; j++) {",
        "            var src = history[j];",
        "            if (!src) continue;",
        "            if (flagSet[j]) {",
        "                marks.push(src.t);",
        "                var prev = history[j - 1], next = history[j + 1], prevprev = history[j - 2];",
        "                if (prev && next) {",
        "                    var dt = (src.t - prev.t) / 60000;",
        "                    if (dt > 0) {",
        "                        var idsSeen = {};",
        "                        for (var k = 0; k < (src.i || []).length; k++) {",
        "                            var id = src.i[k];",
        "                            if (idsSeen[id]) continue;",
        "                            idsSeen[id] = 1;",
        "                            var eP = dcCompExcess(src, prev, next, prevprev, 'p', id, dt);",
        "                            if (eP > 0) offP[id] = (offP[id] || 0) + Math.round(eP);",
        "                            var eW = dcCompExcess(src, prev, next, prevprev, 'w', id, dt);",
        "                            if (eW > 0) offW[id] = (offW[id] || 0) + Math.round(eW);",
        "                            var eR = dcCompExcess(src, prev, next, prevprev, 'r', id, dt);",
        "                            if (eR > 0) offR[id] = (offR[id] || 0) + Math.round(eR);",
        "                        }",
        "                        var eGT = dcCompExcess(src, prev, next, prevprev, 't', null, dt);",
        "                        if (eGT > 0) offGT += Math.round(eGT);",
        "                        var eGW = dcCompExcess(src, prev, next, prevprev, 'w', null, dt);",
        "                        if (eGW > 0) offGW += Math.round(eGW);",
        "                        var eGR = dcCompExcess(src, prev, next, prevprev, 'r', null, dt);",
        "                        if (eGR > 0) offGR += Math.round(eGR);",
        "                    }",
        "                }",
        "                if (!carry) carry = {};",
        "                if (src.x) carry.x = 1;",
        "                if (src.xw) carry.xw = 1;",
        "                if (src.xr) carry.xr = 1;",
        "                if (src.nf) carry.nf = 1;",
        "                continue;",
        "            }",
        "            var cXw = src.xw || (carry && carry.xw);",
        "            var cXr = src.xr || (carry && carry.xr);",
        "            if (cXw || (prevKeptT != null && typeof resetCrossed === 'function' && resetCrossed(prevKeptT, src.t, 'week'))) {",
        "                offW = Object.create(null); offGW = 0;",
        "            }",
        "            if (cXr || (prevKeptT != null && typeof resetCrossed === 'function' && resetCrossed(prevKeptT, src.t, 'month'))) {",
        "                offR = Object.create(null); offGR = 0;",
        "            }",
        "            var hasOff = offGT || offGW || offGR || carry;",
        "            if (!hasOff) { for (var op in offP) { hasOff = true; break; } }",
        "            if (!hasOff) { for (var ow in offW) { hasOff = true; break; } }",
        "            if (!hasOff) { for (var or in offR) { hasOff = true; break; } }",
        "            if (!hasOff) { out.push(src); prevKeptT = src.t; continue; }",
        "            var e = {};",
        "            for (var fld in src) e[fld] = src[fld];",
        "            if (Array.isArray(src.p)) e.p = src.p.slice();",
        "            if (Array.isArray(src.w)) e.w = src.w.slice();",
        "            if (Array.isArray(src.r)) e.r = src.r.slice();",
        "            if (src.g) e.g = { t: src.g.t, w: src.g.w, r: src.g.r };",
        "            if (src.i) {",
        "                for (var k2 = 0; k2 < src.i.length; k2++) {",
        "                    var id2 = src.i[k2];",
        "                    if (offP[id2] && e.p) e.p[k2] -= offP[id2];",
        "                    if (offW[id2] && e.w) e.w[k2] -= offW[id2];",
        "                    if (offR[id2] && e.r) e.r[k2] -= offR[id2];",
        "                }",
        "            }",
        "            if (src.g) {",
        "                if (offGT) e.g.t -= offGT;",
        "                if (offGW) e.g.w -= offGW;",
        "                if (offGR) e.g.r -= offGR;",
        "            }",
        "            if (carry) { for (var cf in carry) e[cf] = 1; carry = null; }",
        "            if (e.c) delete e.c;",
        "            out.push(e);",
        "            prevKeptT = src.t;",
        "        }",
        "        out.__dcCompFiltered = true;",
        "        out.__dcCompMarks = marks;",
        "        history.__dcCompMarks = marks;",
        "        return out;",
        "    }",
        "    // 补分竖虚线：样式仿引擎竖线（虚线 + 顶部三角 + 旋转标签），但完全不受引擎标记开关控制。",
        "    function drawCompMarksRange(ctx, padL, padT, plotW, plotH, xAt, a, b, marks, shift, color) {",
        "        if (!marks || !marks.length) return;",
        "        for (var i = 0; i < marks.length; i++) {",
        "            var tt = Number(marks[i]) + (shift || 0);",
        "            if (!isFinite(tt) || tt < a || tt > b) continue;",
        "            var x = xAt(tt);",
        "            if (!isFinite(x) || x < padL - 1 || x > padL + plotW + 1) continue;",
        "            ctx.save();",
        "            ctx.strokeStyle = color;",
        "            ctx.fillStyle = color;",
        "            ctx.globalAlpha = 0.88;",
        "            ctx.lineWidth = 1;",
        "            ctx.setLineDash([5, 3]);",
        "            ctx.beginPath();",
        "            ctx.moveTo(x, padT + 3);",
        "            ctx.lineTo(x, padT + plotH - 2);",
        "            ctx.stroke();",
        "            ctx.setLineDash([]);",
        "            ctx.beginPath();",
        "            ctx.moveTo(x - 3, padT);",
        "            ctx.lineTo(x + 3, padT);",
        "            ctx.lineTo(x, padT + 5);",
        "            ctx.fill();",
        "            ctx.font = '8px system-ui, sans-serif';",
        "            ctx.textAlign = 'left';",
        "            ctx.textBaseline = 'top';",
        "            ctx.save();",
        "            ctx.translate(x + 2, padT + 10);",
        "            ctx.rotate(Math.PI / 2);",
        "            ctx.fillText('补分', 0, 0);",
        "            ctx.restore();",
        "            ctx.restore();",
        "        }",
        "    }",
        "    function drawCompMarks(ctx, padL, padT, plotW, plotH, xAt, t0, t1, tNow, marks) {",
        "        if (!marks || !marks.length) return;",
        "        var color = dcCv('gold');",
        "        if (dcUtcDayView) {",
        "            var dayMs = 86400000;",
        "            var splitT = (tNow != null && isFinite(tNow)) ? Number(tNow) : ((lastRenderHistory && lastRenderHistory.length) ? lastRenderHistory[lastRenderHistory.length - 1].t : t0);",
        "            if (splitT < t0) splitT = t0;",
        "            if (splitT > t1) splitT = t1;",
        "            drawCompMarksRange(ctx, padL, padT, plotW, plotH, xAt, t0, splitT, marks, 0, color);",
        "            drawCompMarksRange(ctx, padL, padT, plotW, plotH, xAt, splitT, t1, marks, dayMs, color);",
        "        } else {",
        "            drawCompMarksRange(ctx, padL, padT, plotW, plotH, xAt, t0, t1, marks, 0, color);",
        "        }",
        "    }",
        "    // 局部采样间隔（毫秒）：取位置前后各 4 个相邻间隔的中位数。",
        "    function dcLocalStepMs(arr, idx) {",
        "        if (!arr || arr.length < 2) return 10 * 60000;",
        "        var ds = [];",
        "        var from = Math.max(1, idx - 4), to = Math.min(arr.length - 1, idx + 4);",
        "        for (var j = from; j <= to; j++) {",
        "            var dt = arr[j].t - arr[j - 1].t;",
        "            if (dt > 0) ds.push(dt);",
        "        }",
        "        if (!ds.length) return 10 * 60000;",
        "        ds.sort(function (a, b) { return a - b; });",
        "        return ds[ds.length >> 1];",
        "    }"
    ].join('\n');
}
