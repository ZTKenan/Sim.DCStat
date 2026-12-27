/* ===========================================================================
 *  补丁 36：增速平滑窗口滑块 + 平滑规则切换 + 眼睛按钮再次点击退出 UTC 日视图
 *
 *  平滑规则：
 *    sym  前后对称（原有行为）：前后各占窗口宽度的一半。
 *    fwd  向后看（验算延迟规则）：前面的窗口最多 30 分钟，其余窗口都放在点之后。
 *         WFSim 的分数要等另一名用户验算通过才一起发放；头部用户算得很快时，
 *         增速的瓶颈是别人的验算速度，所以一个点的值更多由它后面的数据反映出来。
 * =========================================================================== */
'use strict';

module.exports = function (api) {
    var replace = api.replace;

    replace(
`    var RATE_SMOOTH_MAX_WINDOW_MS = CONFIG.RATE_SMOOTH_MAX_WINDOW_MS;
    var RATE_SMOOTH_ENABLED = CONFIG.RATE_SMOOTH_ENABLED;`,
`    var RATE_SMOOTH_MAX_WINDOW_MS = CONFIG.RATE_SMOOTH_MAX_WINDOW_MS;
    var RATE_SMOOTH_ENABLED = CONFIG.RATE_SMOOTH_ENABLED;

    // ★ 增速平滑窗口（总宽度，小时）与平滑规则（sym=前后对称 / fwd=向后看）
    var RATE_SMOOTH_KEY = 'wfsim-hist-rate-smooth-v2';
    var rateSmoothWindowH = 4;
    var rateSmoothRule = 'sym';
    try {
        var _rs0 = JSON.parse(localStorage.getItem(RATE_SMOOTH_KEY) || 'null');
        if (_rs0 && typeof _rs0 === 'object') {
            if (typeof _rs0.windowH === 'number' && isFinite(_rs0.windowH)) {
                rateSmoothWindowH = Math.max(0.5, Math.min(24, _rs0.windowH));
            }
            if (_rs0.rule === 'sym' || _rs0.rule === 'fwd') rateSmoothRule = _rs0.rule;
        }
    } catch (e) {}
    function saveRateSmoothSettings() {
        try { localStorage.setItem(RATE_SMOOTH_KEY, JSON.stringify({ windowH: rateSmoothWindowH, rule: rateSmoothRule })); } catch (e) {}
    }`,
    '增速平滑窗口/规则：状态与持久化'
);

    replace(
`                var WIN_HALF_MS = 2 * 3600e3;
                var RAW_RECENT_MS = 3600e3;
                var tLast = arr[arr.length - 1].t;`,
`                // ★ 平滑窗口长度由滑块控制（默认 4 小时，等于原来前后各 2 小时）
                var SMOOTH_WIN_MS = Math.max(0.5, Math.min(24, rateSmoothWindowH)) * 3600e3;
                var RAW_RECENT_MS = 3600e3;
                var tLast = arr[arr.length - 1].t;
                // ★ 平滑规则：
                //   sym = 前后对称，前后各占窗口的一半（原有行为）；
                //   fwd = 向后看：前面的窗口最多 30 分钟，其余窗口都放在这个点之后。
                var SMOOTH_PAST_MS = (rateSmoothRule === 'fwd')
                    ? Math.min(SMOOTH_WIN_MS / 2, 30 * 60e3)
                    : SMOOTH_WIN_MS / 2;
                var SMOOTH_FUTURE_MS = (rateSmoothRule === 'fwd')
                    ? (SMOOTH_WIN_MS - SMOOTH_PAST_MS)
                    : SMOOTH_WIN_MS / 2;`,
    '增速平滑窗口：总宽度与前后半宽'
);

    replace(
`                var wAt = function (d) {
                    var wg = 1 - d / WIN_HALF_MS;
                    return wg > 0 ? wg * wg : 0;
                };`,
`                var wAt = function (tSeg, tPoint) {
                    var dtSeg = tSeg - tPoint;
                    var half = dtSeg < 0 ? SMOOTH_PAST_MS : SMOOTH_FUTURE_MS;
                    var wg = 1 - Math.abs(dtSeg) / half;
                    return wg > 0 ? wg * wg : 0;
                };`,
    '增速平滑窗口：两侧各自衰减的权重'
);

    replace(
`                    while (slo < segs.length && segs[slo].m < arr[i].t - WIN_HALF_MS) slo++;
                    while (shi < segs.length && segs[shi].m <= arr[i].t + WIN_HALF_MS) shi++;`,
`                    while (slo < segs.length && segs[slo].m < arr[i].t - SMOOTH_PAST_MS) slo++;
                    while (shi < segs.length && segs[shi].m <= arr[i].t + SMOOTH_FUTURE_MS) shi++;`,
    '增速平滑窗口：指针按前后半宽推进'
);

    replace(
`                        // —— 更早的点：前后 2 小时加权平均 ——
                        var num = 0, den = 0;
                        for (var s = slo; s < shi; s++) {
                            var wSeg = wAt(Math.abs(segs[s].m - arr[i].t));`,
`                        // —— 更早的点：按窗口/规则做加权平均 ——
                        var num = 0, den = 0;
                        for (var s = slo; s < shi; s++) {
                            var wSeg = wAt(segs[s].m, arr[i].t);`,
    '增速平滑窗口：改用按方向的权重'
);

    replace(
`            dcUtcDayView = true;
            followLatest = true;
            viewEndT = null;
            viewSpanMs = 86400000;
            refreshDefLeftBtn();
            presetToast('时间轴已切到当前 UTC 日');
            render(lastRenderHistory);
        });`,
`            if (dcUtcDayView) {
                // ★ 再次点击眼睛按钮：切回普通视角（恢复进入前的窗口状态）
                dcUtcDayView = false;
                viewSpanMs = (dcPreUtcSpanMs != null) ? dcPreUtcSpanMs : VIEW_MAX_MS;
                viewEndT = (dcPreUtcViewEndT != null) ? dcPreUtcViewEndT : null;
                followLatest = (dcPreUtcSpanMs != null) ? dcPreUtcFollowLatest : true;
                dcPreUtcSpanMs = null;
                dcPreUtcViewEndT = null;
                refreshDefLeftBtn();
                presetToast('已切回普通视角');
                render(lastRenderHistory);
                return;
            }
            dcPreUtcSpanMs = viewSpanMs;
            dcPreUtcViewEndT = viewEndT;
            dcPreUtcFollowLatest = followLatest;
            dcUtcDayView = true;
            followLatest = true;
            viewEndT = null;
            viewSpanMs = 86400000;
            refreshDefLeftBtn();
            presetToast('时间轴已切到当前 UTC 日（再点一次眼睛退出）');
            render(lastRenderHistory);
        });`,
    '眼睛按钮：再次点击退出 UTC 日视图'
);

    replace(
`        var defUtcDayBtnObj = mkBtn('', '查看当前UTC日', function () {`,
`        var dcPreUtcSpanMs = null, dcPreUtcViewEndT = null, dcPreUtcFollowLatest = true;
        var defUtcDayBtnObj = mkBtn('', '查看当前UTC日', function () {`,
    '眼睛按钮：记录退出前的普通视角状态'
);

    replace(
`        tools.appendChild(defUtcDayBtnObj);
        defUtcDayBtn = defUtcDayBtnObj;
        refreshDefLeftBtn();

        var scrollRow = document.createElement('div');`,
`        tools.appendChild(defUtcDayBtnObj);
        defUtcDayBtn = defUtcDayBtnObj;
        refreshDefLeftBtn();

        // ★ 增速平滑设置行：窗口长度滑块 + 规则切换（只在增速模式显示）
        var smoothRow = document.createElement('div');
        smoothRow.id = PANEL_ID + '-smoothrow';
        smoothRow.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:8px;font-size:10px;color:var(--muted,#8b93a3);margin-top:6px;width:100%;';
        smoothRow.innerHTML =
            '<span style="display:inline-flex;align-items:center;gap:4px">' +
            '<span>平滑窗口</span>' +
            '<input type="range" id="' + PANEL_ID + '-slider-rate-window-input" min="0.5" max="24" step="0.5" value="' + rateSmoothWindowH + '" style="width:90px">' +
            '<b id="' + PANEL_ID + '-slider-rate-window-val" style="color:var(--text,#e8eaee)">' + rateSmoothWindowH + 'h</b>' +
            '</span>';
        var rateRuleBtn = mkBtn('规则：' + (rateSmoothRule === 'fwd' ? '向后' : '对称'),
            '平滑规则切换。\\n对称：取点前后各半个窗口的数据加权平均（原有行为）。\\n向后：前面的窗口最多 30 分钟，其余窗口都取点之后的数据。\\n因为 WFSim 要等另一名用户验算通过才发放积分，头部用户算得快时，增速的瓶颈在验算速度，点的数值更多由后面的数据反映。',
            function () {
                rateSmoothRule = (rateSmoothRule === 'fwd') ? 'sym' : 'fwd';
                saveRateSmoothSettings();
                rateRuleBtn.textContent = '规则：' + (rateSmoothRule === 'fwd' ? '向后' : '对称');
                render(lastRenderHistory);
            });
        smoothRow.appendChild(rateRuleBtn);
        var rateWinInp = smoothRow.querySelector('#' + PANEL_ID + '-slider-rate-window-input');
        var rateWinVal = smoothRow.querySelector('#' + PANEL_ID + '-slider-rate-window-val');
        rateWinInp.addEventListener('input', function () {
            rateSmoothWindowH = parseFloat(this.value);
            rateWinVal.textContent = rateSmoothWindowH + 'h';
            saveRateSmoothSettings();
            render(lastRenderHistory);
        });

        var scrollRow = document.createElement('div');`,
    '增速平滑设置行：创建滑块与规则按钮'
);

    replace(
`        foot.appendChild(cnt);
        foot.appendChild(tools);
        body.appendChild(scrollRow);`,
`        foot.appendChild(cnt);
        foot.appendChild(tools);
        body.appendChild(smoothRow);
        body.appendChild(scrollRow);`,
    '增速平滑设置行：挂到图表下方'
);

    replace(
`        function updateSliderVisibility() {
            rateGroup.style.display = (viewMode === 'rate') ? 'inline-flex' : 'none';
            ratioGroup.style.display = (viewMode === 'ratio') ? 'inline-flex' : 'none';
            globalGroup.style.display = (viewMode === 'global') ? 'inline-flex' : 'none';
        }`,
`        function updateSliderVisibility() {
            rateGroup.style.display = (viewMode === 'rate') ? 'inline-flex' : 'none';
            ratioGroup.style.display = (viewMode === 'ratio') ? 'inline-flex' : 'none';
            globalGroup.style.display = (viewMode === 'global') ? 'inline-flex' : 'none';
            smoothRow.style.display = (viewMode === 'rate') ? 'flex' : 'none';
        }`,
    '增速平滑设置行：只随增速模式显示'
);

    replace(
`                  '匿名用户只保留当日的记录，跨天后不再显示前一天的数据。\\n' +
                  '拖动时间轴或点记录点会退出这个视图。'`,
`                  '匿名用户只保留当日的记录，跨天后不再显示前一天的数据。\\n' +
                  '再次点击眼睛按钮、拖动时间轴或点记录点都会退出这个视图。'`,
    '眼睛按钮：提示文案说明再次点击可退出'
);
};
