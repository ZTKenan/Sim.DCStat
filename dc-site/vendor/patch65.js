'use strict';
// 1) 断档阈值随局部采样间隔放宽：服务端 7 天前按小时抽稀、前端再按像素抽稀后，点距会到
//    2~3 小时，固定 3 小时阈值会把整段旧数据误判成断档并整段清空（全站算力、相对增速首当其冲）。
// 2) 相对增速改用时间查表，并接上增速那套时间域平滑；长窗口不再卡，也不再全是毛刺。
module.exports = function (api) {
    const replace = api.replace;

    // ---- 图表工具：自适应断档阈值 / 共用平滑 / 时间查表 ----
    replace(
        "    function dcLocalStepMs(arr, idx) {",
        "    // dc: 断档阈值随局部采样间隔放宽。服务端 7 天前按小时抽稀、前端再按像素抽稀后\n    //     点距会到 2~3 小时，固定 3 小时阈值会把整段旧数据误判成断档并整段清空。\n    function dcAdaptiveGapMs(arr, idx) {\n        var need = dcLocalStepMs(arr, idx) * 2.5;\n        return need > CONFIG.DASH_GAP_MS ? need : CONFIG.DASH_GAP_MS;\n    }\n\n    // dc: 与增速同一条时间域平滑：三角核平方加权，按「对称 → 向后」配比分配前后窗口。\n    function dcSmoothByWindow(vals, arr, winH, ruleMix) {\n        var winMs = Math.max(0, Math.min(24, winH)) * 3600e3;\n        if (!(winMs > 0)) return vals;\n        var past = (winMs / 2) * (1 - ruleMix) + Math.min(winMs / 4, 30 * 60e3) * ruleMix;\n        var future = winMs - past;\n        var out = vals.slice(), n = vals.length, lo = 0, hi = 0;\n        for (var i = 0; i < n; i++) {\n            if (vals[i] == null) continue;\n            var ti = arr[i].t;\n            while (lo < n && arr[lo].t < ti - past) lo++;\n            if (hi < lo) hi = lo;\n            while (hi < n && arr[hi].t <= ti + future) hi++;\n            var num = 0, den = 0;\n            for (var j = lo; j < hi; j++) {\n                if (vals[j] == null) continue;\n                var dt = arr[j].t - ti;\n                var half = dt < 0 ? past : future;\n                if (!(half > 0)) continue;\n                var w = 1 - Math.abs(dt) / half;\n                if (!(w > 0)) continue;\n                w = w * w;\n                num += vals[j] * w; den += w;\n            }\n            if (den > 0) out[i] = num / den;\n        }\n        return out;\n    }\n\n    // dc: {t: v} 时间查表，把「每条快照都全表扫用户曲线」降成一次哈希查询。\n    function dcTimeMap(pts) {\n        var map = Object.create(null);\n        for (var i = 0; i < pts.length; i++) map[pts[i].t] = pts[i].v;\n        return map;\n    }\n\n    function dcLocalStepMs(arr, idx) {",
        '插入自适应断档阈值、共用平滑与时间查表'
    );

    // ---- 所有断档判据改用自适应阈值 ----
    replace(
        "if (arr[qs].t - arr[qs - 1].t > CONFIG.DASH_GAP_MS) continue;",
        "if (arr[qs].t - arr[qs - 1].t > dcAdaptiveGapMs(arr, qs)) continue;",
        '增速段间距'
    );
    replace(
        "if (prevValidT != null && arr[i].t - prevValidT > CONFIG.DASH_GAP_MS) {",
        "if (prevValidT != null && arr[i].t - prevValidT > dcAdaptiveGapMs(arr, i)) {",
        '增速缺口'
    );
    replace(
        "if (raw[g2].t - raw[g2 - 1].t > CONFIG.DASH_GAP_MS) { hasGap = true; break; }",
        "if (raw[g2].t - raw[g2 - 1].t > dcAdaptiveGapMs(raw, g2)) { hasGap = true; break; }",
        '全站回归缺口'
    );
    replace(
        "else if (raw[a].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = 'dash';",
        "else if (raw[a].t - prevSeq.t > dcAdaptiveGapMs(raw, a)) edge = 'dash';",
        '全站连线缺口'
    );
    replace(
        "if (i > 0 && history[i].t - history[i - 1].t > CONFIG.DASH_GAP_MS) continue;",
        "if (i > 0 && history[i].t - history[i - 1].t > dcAdaptiveGapMs(history, i)) continue;",
        '相对增速缺口'
    );
    replace(
        "if (history[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = dcGapLeftBoard(history, id, prevSeq.t, history[i].t) ? 'drop' : 'dash';",
        "if (history[i].t - prevSeq.t > dcAdaptiveGapMs(history, i)) edge = dcGapLeftBoard(history, id, prevSeq.t, history[i].t) ? 'drop' : 'dash';",
        '相对增速连线缺口'
    );
    replace(
        "else if (history[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = 'dash';",
        "else if (history[i].t - prevSeq.t > dcAdaptiveGapMs(history, i)) edge = 'dash';",
        '分差连线缺口'
    );
    replace(
        "else if (pts[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = dcGapLeftBoard(history, id, prevSeq.t, pts[i].t) ? 'drop' : 'dash';",
        "else if (pts[i].t - prevSeq.t > dcAdaptiveGapMs(pts, i)) edge = dcGapLeftBoard(history, id, prevSeq.t, pts[i].t) ? 'drop' : 'dash';",
        '积分连线缺口'
    );

    // ---- 相对增速：时间查表代替全表扫 ----
    replace(
        "            var userDeltas = {};\n            ids.forEach(function(pid){ userDeltas[pid] = 0; });\n\n            for (var j = loIdx + 1; j <= i; j++) {\n                var prev = history[j - 1];\n                var next = history[j];\n                for (var a = 0; a < ids.length; a++) {\n                    var pid = ids[a];\n                    var pCur = people[pid].pts;\n                    var vPrev = null, vNext = null;\n                    for (var m = 0; m < pCur.length; m++) {\n                        if (pCur[m].t === prev.t) vPrev = pCur[m].v;\n                        if (pCur[m].t === next.t) vNext = pCur[m].v;\n                    }\n                    if (vPrev != null && vNext != null) {\n                        var d2 = vNext - vPrev;\n                        // ★ 与增速同一条判据：单段增量折成每分钟超过上限（榜一除外）的，\n                        //   是故障补分 / 跨天错配，不是真的产出，不能进分子（进了分子就会\n                        //   凭空刷出一个 100% 以上的占比）\n                        var dtMin2 = (next.t - prev.t) / 60000;\n                        var cap2 = isExemptId(pid, people[pid].lastRank)\n                            ? Infinity : (CONFIG.RATE_STEP_CAP_PER_MIN || 2000);\n                        if (d2 > 0 && dtMin2 > 0 && (d2 / dtMin2) <= cap2 &&\n                            !(compStepSet[pid] && compStepSet[pid][next.t])) userDeltas[pid] += d2;\n                    }\n                }\n            }",
        "            var userDeltas = {};\n            ids.forEach(function(pid){ userDeltas[pid] = 0; });\n\n            for (var j = loIdx + 1; j <= i; j++) {\n                var prev = history[j - 1];\n                var next = history[j];\n                for (var a = 0; a < ids.length; a++) {\n                    var pid = ids[a];\n                    // dc: 时间查表代替全表扫；同一份 pts 只建一次\n                    var pCur = people[pid].tMap || (people[pid].tMap = dcTimeMap(people[pid].pts));\n                    var vPrev = pCur[prev.t], vNext = pCur[next.t];\n                    if (vPrev != null && vNext != null) {\n                        var d2 = vNext - vPrev;\n                        // ★ 与增速同一条判据：单段增量折成每分钟超过上限（榜一除外）的，\n                        //   是故障补分 / 跨天错配，不是真的产出，不能进分子（进了分子就会\n                        //   凭空刷出一个 100% 以上的占比）\n                        var dtMin2 = (next.t - prev.t) / 60000;\n                        var cap2 = isExemptId(pid, people[pid].lastRank)\n                            ? Infinity : (CONFIG.RATE_STEP_CAP_PER_MIN || 2000);\n                        if (d2 > 0 && dtMin2 > 0 && (d2 / dtMin2) <= cap2 &&\n                            !(compStepSet[pid] && compStepSet[pid][next.t])) userDeltas[pid] += d2;\n                    }\n                }\n            }",
        '相对增速按时间查表'
    );

    // ---- 相对增速接上时间域平滑 ----
    replace(
        "        // 相对增速沿用上面算好的 1 小时占比；容差点与曲线由 dcReadDrawSeq 统一处理。\n        var ratioTolPx = RATIO_SMOOTH_ENABLED ? plotH * RATIO_SMOOTH_TOLERANCE_PX : 0;",
        "        // 相对增速沿用上面算好的 1 小时占比；容差点与曲线由 dcReadDrawSeq 统一处理。\n        var ratioTolPx = RATIO_SMOOTH_ENABLED ? plotH * RATIO_SMOOTH_TOLERANCE_PX : 0;\n        // dc: 这一小时的「占比」比增速更容易抖；接上增速那套时间域平滑\n        //     （三角核平方加权 + 对称/向后配比），长窗口下才不至于全是毛刺。\n        if (RATIO_SMOOTH_ENABLED && rateSmoothWindowH > 0) {\n            for (var rs2 = 0; rs2 < series.length; rs2++) {\n                series[rs2] = dcSmoothByWindow(series[rs2], history, rateSmoothWindowH, rateSmoothRuleMix);\n            }\n        }",
        '相对增速接上时间域平滑'
    );
};
