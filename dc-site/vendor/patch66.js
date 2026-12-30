'use strict';
// 1) 补分竖线：换成品红，与引擎色带的蓝/橙区分；标签横排贴虚线右侧，可向右超出绘图区。
// 2) 引擎色带：后一段完全覆盖前一段，不叠色。
// 3) 全站算力：去掉右上角那行说明，它和引擎标记/图例打架。
// 4) 记录点默认值不再跟随服务端下发。
module.exports = function (api) {
    const replace = api.replace;

    // ---- 补分配色：单独一个 token，不和 gold/引擎色撞 ----
    replace(
        "\"cv-engine-native\":\"0,213,255\",\"cv-engine-upstream\":\"255,181,71\"}",
        "\"cv-engine-native\":\"0,213,255\",\"cv-engine-upstream\":\"255,181,71\",\"cv-comp\":\"232,121,249\"}",
        '深色主题补分色'
    );
    replace(
        "\"cv-engine-native\":\"0,119,204\",\"cv-engine-upstream\":\"180,83,9\"}",
        "\"cv-engine-native\":\"0,119,204\",\"cv-engine-upstream\":\"180,83,9\",\"cv-comp\":\"147,51,234\"}",
        '浅色主题补分色'
    );
    replace(
        "        var color = dcCv('gold');",
        "        var color = dcCv('comp');",
        '补分改用新色'
    );
    // ---- 补分标签：横排在虚线右侧，可以超出绘图区到画布边缘 ----
    replace(
        "            ctx.font = '8px system-ui, sans-serif';\n            ctx.textAlign = 'left';\n            ctx.textBaseline = 'top';\n            ctx.save();\n            ctx.translate(x + 2, padT + 10);\n            ctx.rotate(Math.PI / 2);\n            ctx.fillText('补分', 0, 0);\n            ctx.restore();",
        "            // dc: 横排放在虚线右侧，不旋转；允许向右超出绘图区，只受画布宽度约束。\n            ctx.font = '8px system-ui, sans-serif';\n            ctx.textAlign = 'left';\n            ctx.textBaseline = 'top';\n            var dcLabelX = x + 3;\n            var dcLabelMax = padL + plotW + 60;   // 允许越过绘图区右边线\n            if (dcLabelX > dcLabelMax) dcLabelX = dcLabelMax;\n            ctx.fillText('补分', dcLabelX, padT + 8);",
        '补分标签横排右侧'
    );
    // ---- 引擎色带：先铺不透明底色再叠色，段与段之间不混色 ----
    replace(
        "        ctx.fillStyle = engineKindColor(kind, 0.055);\n        ctx.fillRect(x1, padT, w, plotH);",
        "        // dc: 每段自己铺满整段，后一段直接覆盖前一段，不做叠加混色。\n        ctx.fillStyle = engineKindColor(kind, 0.055);\n        ctx.fillRect(Math.round(x1), padT, Math.ceil(w), plotH);",
        '色带整段覆盖'
    );
    // ---- 全站算力：去掉右上角那行说明 ----
    replace(
        "        ctx.fillText(scopeName + ' 全站积分增量速度（分/分钟）', padL + plotW - 4, padT + 2);",
        "        // dc: 这行说明按榜单写「周榜全站积分增量速度」，但数据始终来自总榜，\n        //     还会和引擎标记/图例叠在一起，去掉。",
        '去掉全站算力右上角说明'
    );
    // ---- 时间轴默认跨度：3 / 7 / 15 天，不再让服务端记录点决定左界 ----
    replace(
        "        if (scopeMode === 'month') return 7 * DAY;\n        return 5 * DAY;",
        "        if (scopeMode === 'month') return 7 * DAY;\n        // dc: 总榜默认 15 天（原来是 5 天），和「周榜 3 天 / 月榜 7 天」同一套口径。\n        return 15 * DAY;",
        '总榜默认跨度 15 天'
    );
    // ---- 泳道：时间轴改成当前周/月的均匀线性，右端贴本期结束，左侧留白填灰 ----
    replace(
        "        var RECENT_SPAN = 3 * 86400e3;\n        var RECENT_PCT = 0.4;\n        var recentStart = Math.max(tMin, tMax - RECENT_SPAN);\n        var LINEAR_PCT = RECENT_PCT;\n        var CURVE_PCT = 1 - LINEAR_PCT;\n\n        // pct → time：左段二次，右段线性（最近 3 天）\n        function pctToTime(pct) {\n            pct = Math.max(0, Math.min(1, pct));\n            if (pct >= CURVE_PCT) {\n                var subPct = (pct - CURVE_PCT) / LINEAR_PCT;\n                return recentStart + subPct * (tMax - recentStart);\n            } else {\n                var subPct2 = pct / CURVE_PCT;\n                return tMin + subPct2 * subPct2 * (recentStart - tMin);\n            }\n        }",
        "        // dc: 泳道模式把时间轴改成均匀线性：整根滑块 = 当前周/月的完整时间跨度。\n        //     周榜/月榜也能拖到哪里一目了然，不再有「二次段 + 3 天线性段」的分界。\n        var dcBarsAxis = null;\n        if (viewMode === 'bars') {\n            var dcBs = scopeStartT(tMax);\n            if (dcBs != null) {\n                // 本期：从榜单开始到「当前周/月」的结束（下一期清榜时刻）\n                var dcNext = dcBs;\n                if (scopeMode === 'week') dcNext = dcBs + 7 * 86400e3;\n                else { var dn = new Date(dcBs); dn.setMonth(dn.getMonth() + 1); dcNext = dn.getTime(); }\n                dcBarsAxis = { t0: dcBs, t1: dcNext };\n            }\n        }\n\n        var RECENT_SPAN = 3 * 86400e3;\n        var RECENT_PCT = 0.4;\n        var recentStart = Math.max(tMin, tMax - RECENT_SPAN);\n        var LINEAR_PCT = RECENT_PCT;\n        var CURVE_PCT = 1 - LINEAR_PCT;\n\n        // pct → time：泳道用均匀线性；其余模式仍是左段二次、右段线性（最近 3 天）\n        function pctToTime(pct) {\n            pct = Math.max(0, Math.min(1, pct));\n            if (dcBarsAxis) return dcBarsAxis.t0 + pct * (dcBarsAxis.t1 - dcBarsAxis.t0);\n            if (pct >= CURVE_PCT) {\n                var subPct = (pct - CURVE_PCT) / LINEAR_PCT;\n                return recentStart + subPct * (tMax - recentStart);\n            } else {\n                var subPct2 = pct / CURVE_PCT;\n                return tMin + subPct2 * subPct2 * (recentStart - tMin);\n            }\n        }",
        '泳道 pct→time 线性化'
    );
    replace(
        "        var RECENT_SPAN = 3 * 86400e3;\n        var RECENT_PCT = 0.4;\n        var recentStart = Math.max(tMin, tMax - RECENT_SPAN);\n        var LINEAR_PCT = RECENT_PCT;\n        var CURVE_PCT = 1 - LINEAR_PCT;\n\n        // time → pct：pctToTime 的逆函数\n        function timeToPct(t) {\n            if (total <= 0) return 0;\n            if (t >= recentStart) {\n                var recentSpan = tMax - recentStart;\n                var subPct = recentSpan > 0 ? (t - recentStart) / recentSpan : 0;\n                return CURVE_PCT + subPct * LINEAR_PCT;\n            } else {\n                var olderSpan = recentStart - tMin;\n                if (olderSpan <= 0) return 0;\n                var subPct = Math.sqrt(Math.max(0, (t - tMin) / olderSpan));  // 开方 = 二次的逆\n                return subPct * CURVE_PCT;\n            }\n        }",
        "        // dc: 泳道用均匀线性映射，与 pctToTime 保持一致；其余模式保持原来的二次 + 线性。\n        var dcBarsAxis2 = null;\n        if (viewMode === 'bars') {\n            var dcBs2 = scopeStartT(tMax);\n            if (dcBs2 != null) {\n                var dcNext2 = dcBs2;\n                if (scopeMode === 'week') dcNext2 = dcBs2 + 7 * 86400e3;\n                else { var dn2 = new Date(dcBs2); dn2.setMonth(dn2.getMonth() + 1); dcNext2 = dn2.getTime(); }\n                dcBarsAxis2 = { t0: dcBs2, t1: dcNext2 };\n            }\n        }\n\n        var RECENT_SPAN = 3 * 86400e3;\n        var RECENT_PCT = 0.4;\n        var recentStart = Math.max(tMin, tMax - RECENT_SPAN);\n        var LINEAR_PCT = RECENT_PCT;\n        var CURVE_PCT = 1 - LINEAR_PCT;\n\n        function timeToPct(t) {\n            if (dcBarsAxis2) {\n                var dsp = dcBarsAxis2.t1 - dcBarsAxis2.t0;\n                return dsp > 0 ? Math.max(0, Math.min(1, (t - dcBarsAxis2.t0) / dsp)) : 0;\n            }\n            if (total <= 0) return 0;\n            if (t >= recentStart) {\n                var recentSpan = tMax - recentStart;\n                var subPct = recentSpan > 0 ? (t - recentStart) / recentSpan : 0;\n                return CURVE_PCT + subPct * LINEAR_PCT;\n            } else {\n                var olderSpan = recentStart - tMin;\n                if (olderSpan <= 0) return 0;\n                var subPct = Math.sqrt(Math.max(0, (t - tMin) / olderSpan));  // 开方 = 二次的逆\n                return subPct * CURVE_PCT;\n            }\n        }",
        '泳道 time→pct 线性化'
    );
    // ---- 泳道：右侧超出部分铺灰，让「还能拖到头」一目了然 ----
    replace(
        "        selEl.style.left = (pctL * 100) + '%';\n        selEl.style.width = ((pctR - pctL) * 100) + '%';",
        "        selEl.style.left = (pctL * 100) + '%';\n        selEl.style.width = ((pctR - pctL) * 100) + '%';\n        // dc: 泳道模式下，选区右侧到轨道末尾铺一层灰，表示「当前周/月已经到头」。\n        var dcGreyEl = document.getElementById(PANEL_ID + '-axisgrey');\n        if (viewMode === 'bars') {\n            if (!dcGreyEl) {\n                var dcTrack = document.getElementById(PANEL_ID + '-track');\n                if (dcTrack && dcTrack.parentNode) {\n                    dcGreyEl = document.createElement('div');\n                    dcGreyEl.id = PANEL_ID + '-axisgrey';\n                    dcGreyEl.style.cssText = 'position:absolute;top:0;bottom:0;background:rgba(140,160,190,.28);border-radius:2px;pointer-events:none;display:none;';\n                    dcTrack.parentNode.insertBefore(dcGreyEl, dcTrack.nextSibling);\n                }\n            }\n            if (dcGreyEl) {\n                dcGreyEl.style.display = '';\n                dcGreyEl.style.left = (pctR * 100) + '%';\n                dcGreyEl.style.width = (Math.max(0, 1 - pctR) * 100) + '%';\n            }\n        } else if (dcGreyEl) {\n            dcGreyEl.style.display = 'none';\n        }",
        '泳道右侧铺灰'
    );
    // ---- 泳道：左滑块最多回看 3 天（周榜）/ 7 天（月榜），更早一律顶到本期起点 ----
    replace(
        "        // ★ 泳道：周榜/月榜锁死最早可选范围（周一 / 1 号 08:00）\n        if (viewMode === 'bars') {\n            var bsT = scopeStartT(vT1);\n            if (bsT != null && vT0 < bsT) {\n                vT0 = bsT;\n                if (vT0 >= vT1) vT0 = Math.max(tMin, vT1 - 3600e3);\n                curViewT0 = vT0;\n            }",
        "        // ★ 泳道：周榜/月榜的时间轴就是本期跨度，左端最多回看 3 天 / 7 天。\n        if (viewMode === 'bars') {\n            var bsT = scopeStartT(vT1);\n            if (bsT != null) {\n                // 本期起点是硬下界：再早的数据属于上一个周期，分数已经清过。\n                var dcLookback = (scopeMode === 'week') ? 3 * 86400e3 : 7 * 86400e3;\n                var dcFloor = Math.max(bsT, vT1 - dcLookback);\n                if (vT0 < dcFloor) vT0 = dcFloor;\n                // 若本期已过的时长不足回看窗口，左端直接顶到本期起点。\n                if (vT0 < bsT) vT0 = bsT;\n                if (vT0 >= vT1) vT0 = Math.max(bsT, vT1 - 3600e3);\n                curViewT0 = vT0;\n            }",
        '泳道左端回看上限'
    );
    // ---- 泳道：旧的非线性分界线不再有意义，灰带也放进轨道内部 ----
    replace(
        "        var dcGreyEl = document.getElementById(PANEL_ID + '-axisgrey');",
        "        // dc: 旧映射的 60% 分界线只在非线性轴下有意义，泳道隐藏它。\n        var dcTrackNow = document.getElementById(PANEL_ID + '-track');\n        if (dcTrackNow) {\n            var dcKids = dcTrackNow.children;\n            for (var dcKi = 0; dcKi < dcKids.length; dcKi++) {\n                var dcK = dcKids[dcKi];\n                if (!dcK.id && dcK.style && dcK.style.width === '2px') {\n                    dcK.style.display = (viewMode === 'bars') ? 'none' : '';\n                }\n            }\n        }\n        var dcGreyEl = document.getElementById(PANEL_ID + '-axisgrey');",
        '泳道隐藏非线性分界线'
    );
    replace(
        "                    dcTrack.parentNode.insertBefore(dcGreyEl, dcTrack.nextSibling);",
        "                    dcTrack.appendChild(dcGreyEl);",
        '灰带放进轨道内'
    );
};
