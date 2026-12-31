'use strict';
// 1) 补分竖虚线加粗，和引擎类型标记同一视觉分量（类型背景模式下才看得清）。
// 2) 泳道周/月：右把手不能拖到还没到的时间，拖到最右不再「跳一下」。
// 3) 未经过的时间置灰：灰带按「现在」划界（不跟着右把手走），并加斜线纹。
module.exports = function (api) {
    const replace = api.replace;

    // ---- 补分竖虚线加粗 ----
    replace(
        "            ctx.globalAlpha = 0.88;\n            ctx.lineWidth = 1;\n            ctx.setLineDash([5, 3]);",
        "            ctx.globalAlpha = 0.9;\n            // dc: 虚线加粗到 2px，和引擎类型标记同一分量；类型背景模式下细线看不清。\n            ctx.lineWidth = 2;\n            ctx.setLineDash([5, 3]);",
        '补分虚线加粗'
    );

    // ---- 泳道轴：抽出公共函数，供拖拽限位和灰带共用 ----
    replace(
        "    // dc: 每个榜单的默认时间选区：",
        "    // dc: 泳道时间轴 = 当前周/月的完整跨度。返回 {t0, t1}；非泳道或总榜返回 null。\n" +
        "    function dcBarsAxisOf(tMax) {\n" +
        "        if (viewMode !== 'bars') return null;\n" +
        "        var bs = scopeStartT(tMax);\n" +
        "        if (bs == null) return null;\n" +
        "        var next = bs;\n" +
        "        if (scopeMode === 'week') next = bs + 7 * 86400e3;\n" +
        "        else { var d = new Date(bs); d.setMonth(d.getMonth() + 1); next = d.getTime(); }\n" +
        "        if (!(next > bs)) return null;\n" +
        "        return { t0: bs, t1: next };\n" +
        "    }\n" +
        "\n" +
        "    // dc: 泳道里「已经过到哪儿」的百分比：右把手最多拖到这里，再往右是还没到的时间。\n" +
        "    function dcBarsReachedPct() {\n" +
        "        var h = lastRenderHistory;\n" +
        "        if (!h || !h.length) return 1;\n" +
        "        var tMax = h[h.length - 1].t;\n" +
        "        var ax = dcBarsAxisOf(tMax);\n" +
        "        if (!ax) return 1;\n" +
        "        var p = (tMax - ax.t0) / (ax.t1 - ax.t0);\n" +
        "        return Math.max(0.001, Math.min(1, p));\n" +
        "    }\n" +
        "\n" +
        "    // dc: 每个榜单的默认时间选区：",
        '泳道轴公共函数'
    );

    // ---- 拖拽：右把手和整段平移都不能越过「现在」 ----
    replace(
        "                    trackEl.dataset.pctL = l;\n                    trackEl.dataset.pctR = rr;\n                    updateHandles(l, rr);\n                    applyWindow(l, rr, kind === 'L' || kind === 'mid');",
        "                    // dc: 泳道模式右把手不能拖到还没到的时间，整段平移也不能越过「现在」。\n" +
        "                    if (viewMode === 'bars') {\n" +
        "                        var dcCap = dcBarsReachedPct();\n" +
        "                        if (rr > dcCap) { rr = dcCap; if (l > rr - 0.001) l = Math.max(0, rr - 0.001); }\n" +
        "                    }\n" +
        "                    trackEl.dataset.pctL = l;\n                    trackEl.dataset.pctR = rr;\n                    updateHandles(l, rr);\n                    applyWindow(l, rr, kind === 'L' || kind === 'mid');",
        '泳道右把手限位'
    );

    // ---- 点击空白轨道：同样不能点到还没到的时间 ----
    replace(
        "            trackEl.dataset.pctL = l;\n            trackEl.dataset.pctR = rr;\n            updateHandles(l, rr);\n            applyWindow(l, rr, dragKind === 'L');",
        "            if (viewMode === 'bars') {\n" +
        "                var dcCapClick = dcBarsReachedPct();\n" +
        "                if (rr > dcCapClick) { rr = dcCapClick; if (l > rr - 0.001) l = Math.max(0, rr - 0.001); }\n" +
        "            }\n" +
        "            trackEl.dataset.pctL = l;\n            trackEl.dataset.pctR = rr;\n            updateHandles(l, rr);\n            applyWindow(l, rr, dragKind === 'L');",
        '泳道点击限位'
    );

    // ---- applyWindow：泳道右端也不许超过最新数据，避免拖过去又弹回来 ----
    replace(
        "        // ★ 泳道模式：周榜/月榜锁死最早可选范围（周一 / 1 号 08:00）\n        if (viewMode === 'bars') {\n            barsTouchPending = true;\n            var bsDrag = scopeStartT(t1);",
        "        // ★ 泳道模式：周榜/月榜锁死最早可选范围（周一 / 1 号 08:00）\n        if (viewMode === 'bars') {\n            barsTouchPending = true;\n            // dc: 右端不许超过最新数据（还没到的时间不在可选范围里）\n            if (t1 > tMax) t1 = tMax;\n            if (t0 > t1 - minSpan) t0 = Math.max(tMin, t1 - minSpan);\n            var bsDrag = scopeStartT(t1);",
        '泳道 applyWindow 右端限位'
    );

    // ---- 灰带：按「现在」划界，不跟右把手走；加斜线纹 ----
    replace(
        "            if (dcGreyEl) {\n                dcGreyEl.style.display = '';\n                dcGreyEl.style.left = (pctR * 100) + '%';\n                dcGreyEl.style.width = (Math.max(0, 1 - pctR) * 100) + '%';\n            }",
        "            if (dcGreyEl) {\n" +
        "                // dc: 未经过的时间 = 最新数据时刻到本期结束，和右把手位置无关。\n" +
        "                var dcReached = dcBarsReachedPct();\n" +
        "                dcGreyEl.style.display = '';\n" +
        "                dcGreyEl.style.left = (dcReached * 100) + '%';\n" +
        "                dcGreyEl.style.width = (Math.max(0, 1 - dcReached) * 100) + '%';\n" +
        "            }",
        '灰带按现在划界'
    );

    // ---- 灰带样式：降低饱和与亮度，并加斜线纹 ----
    replace(
        "                    dcGreyEl.style.cssText = 'position:absolute;top:0;bottom:0;background:rgba(140,160,190,.28);border-radius:2px;pointer-events:none;display:none;';",
        "                    // dc: 斜线纹 + 低饱和底色；只填「还没到」的时间。\n" +
        "                    dcGreyEl.style.cssText = 'position:absolute;top:0;bottom:0;border-radius:2px;pointer-events:none;display:none;' +\n" +
        "                        'background-color:rgba(120,130,145,.16);' +\n" +
        "                        // dc: 固定 8×8 图块画同一条斜线（右上→左下），两角补上延续段：\n" +
        "                        //     图块逐块相同，每条线像素级一致，不会因相位漂移显得粗细不匀。\n" +
        "                        'background-image:url(\"data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%278%27%20height=%278%27%3E%3Cpath%20d=%27M-2%202%20L2%20-2%20M0%208%20L8%200%20M6%2010%20L10%206%27%20stroke=%27rgba(150,160,175,0.32)%27%20stroke-width=%272%27%20fill=%27none%27/%3E%3C/svg%3E\");' +\n" +
        "                        'background-size:8px 8px;background-repeat:repeat;';",
        '灰带斜线纹'
    );

    // ---- 轨道里没有 id 的装饰子元素（旧非线性渐变底、60% 分界线）在泳道下隐藏 ----
    replace(
        "                if (!dcK.id && dcK.style && dcK.style.width === '2px') {\n                    dcK.style.display = (viewMode === 'bars') ? 'none' : '';\n                }",
        "                if (!dcK.id) {\n" +
        "                    // dc: 非线性渐变底和 60% 分界线都属于旧映射，泳道下隐藏。\n" +
        "                    dcK.style.display = (viewMode === 'bars') ? 'none' : '';\n" +
        "                }",
        '泳道隐藏旧装饰'
    );
};
