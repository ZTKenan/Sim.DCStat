/* ===========================================================================
 * patch42：底部「绘图采样间隔」滑块 —— 前端计算抽稀（不改服务端采集）
 * ---------------------------------------------------------------------------
 * 用户口径（2026-12-26）：上游数据源约每 10 分钟更新一次，不需要拉长服务端采集
 *   间隔；保持每 10 分钟原样采集保存，只在界面底部加一个滑块做「计算抽稀」：
 *     10 分钟 = 每个原始快照都参与计算（默认，与以前完全一致）
 *     20 分钟 = 隔一组取一组（每 2 个原始快照取后一个）
 *     30 / 40 / … / 120 分钟 = 每 3 / 4 / … / 12 个原始快照取后一个
 *   （上限 120 分钟；抽稀只影响参与计算的采样密度，不改原始历史。）
 *
 * 实现：
 *   - dcComputeStepMin（10~120，步长10）存 localStorage 键 wfsim-hist-compute-step-v1；
 *   - drawChart() 拿到历史后先调 dcThinByComputeStep()，再走原来的像素密度抽稀
 *     dcThinHistory() 与匿名过滤，因此所有按历史计算的图（增速/相对增速/分差/积分/
 *     区间柱/活跃画像/全站算力）都用抽稀后的点列；分界心电图两层同样生效。
 *   - 从最新一条往回每 k 个一组、保留组内最后一条：最新点一定在；最早一组保留最后一条。
 *   - 被跳过的快照带断点标记（x/xw/xr/nf）时并入留下来那一条的浅拷贝，避免抽稀丢断线；
 *     原历史数组/对象不改写（保存、导出、服务端原始历史都不变）。
 *   - 增速的平滑计算：若抽稀后的间隔比平滑窗口还宽，窗口里一个相邻段都没有，
 *     旧代码会把该点置空导致曲线消失；改为退化成该点的原始相邻差值。
 *   - 面板底部参数行最右新增「绘图采样间隔 [滑块] 10m」，所有视图常显；拖动即重算重画并记住。
 *
 * 注：PATCHES 是精确锚点/替换文本（JSON 字符串，保留换行）。
 * =========================================================================== */
'use strict';

const PATCHES = [
    [
        "    var DIFF_SMOOTH_TOLERANCE_PX = CONFIG.DIFF_SMOOTH_TOLERANCE_PX;\n    var STORE_KEY = 'wfsim-contrib-history-v2';",
        "    var DIFF_SMOOTH_TOLERANCE_PX = CONFIG.DIFF_SMOOTH_TOLERANCE_PX;\n\n    // ★ 图表「绘图采样间隔」（分钟）：10 = 每个原始快照都参与计算；20 = 每两个原始快照取后一个参与；\n    //   以此类推。只在绘图前对历史抽稀（前端计算），不改服务端采集与保存的原始历史。\n    //   默认 10 分钟；滑块范围 10~120 分钟，存在本机 localStorage（和像素容差/平滑窗口一样各自浏览器独立）。\n    var DC_COMPUTE_STEP_KEY = 'wfsim-hist-compute-step-v1';\n    var DC_COMPUTE_STEP_MAX = 120;   // 上限120分钟：只影响前端参与计算的采样密度，不改原始历史\n    var dcComputeStepMin = 10;\n    try {\n        var _dcCs0 = parseInt(localStorage.getItem(DC_COMPUTE_STEP_KEY), 10);\n        if (isFinite(_dcCs0) && _dcCs0 >= 10 && _dcCs0 <= DC_COMPUTE_STEP_MAX) dcComputeStepMin = Math.round(_dcCs0 / 10) * 10;\n    } catch (e) {}\n    function dcSaveComputeStep() {\n        try { localStorage.setItem(DC_COMPUTE_STEP_KEY, String(dcComputeStepMin)); } catch (e) {}\n    }\n    var STORE_KEY = 'wfsim-contrib-history-v2';",
        "compute config"
    ],
    [
        "// dc: 按绘图密度抽稀历史（横向 1 像素最多 1 个点），几千条快照也不会反复全量重绘\n    function dcThinHistory(history, plotW) {",
        "// ★ dc: 绘图采样间隔抽稀 —— 从最新一条往回，每 k 个原始快照只取最后一个参与计算\n    //   （例：20 分钟 = k=2，隔一组取一组；最新一条一定保留，最早一组保留该组最后一条）。\n    //   纯函数：不改原始历史数组/对象；被跳过的快照如果带断点标记（x/xw/xr/nf），\n    //   合并到留下来的那一条的浅拷贝上，避免抽稀把清榜/跨天断线丢掉。\n    function dcThinByComputeStep(history) {\n        if (!history || history.length < 2) return history;\n        var stepMin = Math.max(10, Math.min(DC_COMPUTE_STEP_MAX, Math.round((dcComputeStepMin || 10) / 10) * 10));\n        var k = Math.max(1, Math.round(stepMin / 10));\n        if (k <= 1) return history;\n        var rev = [];\n        for (var end = history.length - 1; end >= 0; end -= k) {\n            var start = Math.max(0, end - k + 1);\n            var keep = history[end];\n            var bx = 0, bxw = 0, bxr = 0, bnf = 0;\n            for (var j = start; j <= end; j++) {\n                var e = history[j];\n                if (!e) continue;\n                if (e.x) bx = 1;\n                if (e.xw) bxw = 1;\n                if (e.xr) bxr = 1;\n                if (e.nf) bnf = 1;\n            }\n            if (bx || bxw || bxr || bnf) {\n                var copy = {};\n                for (var fld in keep) copy[fld] = keep[fld];\n                if (bx) copy.x = 1;\n                if (bxw) copy.xw = 1;\n                if (bxr) copy.xr = 1;\n                if (bnf) copy.nf = 1;\n                keep = copy;\n            }\n            rev.push(keep);\n        }\n        rev.reverse();\n        return rev;\n    }\n\n    // dc: 按绘图密度抽稀历史（横向 1 像素最多 1 个点），几千条快照也不会反复全量重绘\n    function dcThinHistory(history, plotW) {",
        "compute thinning function"
    ],
    [
        "        var plotW = W - padL - padR;\n        if (viewMode !== 'rate') history = dcThinHistory(history, plotW);   // dc: 按密度抽稀展示（降低重绘负载）；增速图不抽稀，避免短平滑窗口被拉成斜线/空白\n        history = dcFilterAnonHistory(history);    // dc: 匿名用户只画当前 UTC 日\n        var plotH = H - padT - padB;",
        "        var plotW = W - padL - padR;\n        history = dcThinByComputeStep(history);   // dc: 按底部「绘图采样间隔」滑块抽稀参与计算的历史（默认10分钟=不抽）；只影响前端，不改服务端原始快照\n        if (viewMode !== 'rate') history = dcThinHistory(history, plotW);   // dc: 按密度抽稀展示（降低重绘负载）；增速图不抽稀，避免短平滑窗口被拉成斜线/空白\n        history = dcFilterAnonHistory(history);    // dc: 匿名用户只画当前 UTC 日\n        var plotH = H - padT - padB;",
        "drawChart apply compute thinning"
    ],
    [
        "        var diffGroup = diffPxSlider;",
        "        var diffGroup = diffPxSlider;\n\n        // ★ 绘图采样间隔滑块（所有模式都显示）：10~120 分钟，每 10 分钟一档；只做前端计算抽稀\n        var computeGroup = document.createElement('div');\n        computeGroup.id = PANEL_ID + '-slider-compute-step';\n        computeGroup.style.cssText = 'display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;';\n        computeGroup.title = '图表绘图采样间隔：每 N 分钟取一个原始快照参与计算（10 = 每个都用；20 = 隔一组用一组，依此类推）。只抽稀前端计算，服务端仍每 10 分钟原样采集保存。';\n        computeGroup.innerHTML =\n            '<span>绘图采样间隔</span>' +\n            '<input type=\"range\" id=\"' + PANEL_ID + '-slider-compute-step-input\" min=\"10\" max=\"' + DC_COMPUTE_STEP_MAX + '\" step=\"10\" value=\"' + dcComputeStepMin + '\" style=\"width:75px\">' +\n            '<b id=\"' + PANEL_ID + '-slider-compute-step-val\" style=\"color:var(--text,#e8eaee);display:inline-block;flex:0 0 32px;width:32px;text-align:left\">' + dcComputeStepMin + 'm</b>';",
        "compute slider create"
    ],
    [
        "        sliderWrap.appendChild(smoothRow);\n\n        var scrollRow = document.createElement('div');",
        "        sliderWrap.appendChild(smoothRow);\n        sliderWrap.appendChild(computeGroup);   // dc: 绘图采样间隔放底部参数行最右，所有模式可见\n\n        var scrollRow = document.createElement('div');",
        "append compute slider"
    ],
    [
        "        // 根据模式控制滑块显隐的函数\n        function updateSliderVisibility() {",
        "        // ★ 绘图采样间隔滑块事件：改完立即按新粒度重算重画，并记住选择（刷新后仍在）\n        var computeStepInp = sliderWrap.querySelector('#' + PANEL_ID + '-slider-compute-step-input');\n        var computeStepVal = sliderWrap.querySelector('#' + PANEL_ID + '-slider-compute-step-val');\n        computeStepInp.addEventListener('input', function () {\n            var v = parseInt(this.value, 10);\n            if (!isFinite(v)) v = 10;\n            v = Math.max(10, Math.min(DC_COMPUTE_STEP_MAX, Math.round(v / 10) * 10));\n            dcComputeStepMin = v;\n            computeStepVal.textContent = v + 'm';\n            dcSaveComputeStep();\n            render(lastRenderHistory);\n        });\n\n        // 根据模式控制滑块显隐的函数\n        function updateSliderVisibility() {",
        "compute slider binding"
    ],
    [
        "                        out[i] = den > 0 ? (num / den) : null;\n                    }\n                    // ★ 极值兜底：超过该用户中位增速 10 倍、且绝对值 >5000 的单点 → 置空",
        "                        if (den > 0) {\n                            out[i] = num / den;\n                        } else {\n                            // dc: 绘图采样间隔抽稀后，平滑窗口里可能一个相邻段都没有（窗口比抽稀后的间隔还窄）。\n                            //     退化为该点的原始相邻差值，别把整条增速线置空。\n                            var pvFb = (i > 0) ? arr[i - 1].v : null;\n                            var cvFb = arr[i].v;\n                            var dtMinFb = (i > 0) ? (arr[i].t - arr[i - 1].t) / 60000 : 0;\n                            out[i] = (pvFb != null && cvFb != null && dtMinFb > 0) ? (cvFb - pvFb) / dtMinFb : null;\n                            if (!(out[i] > 0)) out[i] = null;\n                        }\n                    }\n                    // ★ 极值兜底：超过该用户中位增速 10 倍、且绝对值 >5000 的单点 → 置空",
        "rate smoothing fallback when thinned"
    ]

];

module.exports = function (api) {
    for (const [oldText, newText, label] of PATCHES) api.replace(oldText, newText, label);
};
