// patch38:
// 1) 平滑窗口上限 12h、支持 0 关闭
// 2) 平滑窗口/平滑规则 两个显示开关放进「数据」菜单
// 3) 平滑配置移到像素容差右边
// 4) 删除刷新按钮 / 用户备注功能
// 5) 采样间隔说明补充「上游每 10 分钟更新」
// 6) 增速图不再抽稀（抽稀会拉大点距，破坏 0.5h 等短平滑窗口）
module.exports = function ({ replace }) {

    // 1) 窗口上限改为 12h，允许 0
    replace(
`            if (typeof _rs0.windowH === 'number' && isFinite(_rs0.windowH)) {
                rateSmoothWindowH = Math.max(0.5, Math.min(24, _rs0.windowH));
            }`,
`            if (typeof _rs0.windowH === 'number' && isFinite(_rs0.windowH)) {
                rateSmoothWindowH = Math.max(0, Math.min(12, _rs0.windowH));
            }`,
        '平滑窗口加载范围 0..12'
    );

    // 2) 菜单显示开关状态
    replace(
`    function saveRateSmoothSettings() {
        try { localStorage.setItem(RATE_SMOOTH_KEY, JSON.stringify({ windowH: rateSmoothWindowH, rule: rateSmoothRule })); } catch (e) {}
    }`,
`    function saveRateSmoothSettings() {
        try { localStorage.setItem(RATE_SMOOTH_KEY, JSON.stringify({ windowH: rateSmoothWindowH, rule: rateSmoothRule })); } catch (e) {}
    }
    // ★ 平滑窗口 / 平滑规则 两个配置项在面板上的显示开关（数据菜单里切换）
    var SMOOTH_UI_KEY = 'wfsim-hist-smooth-ui-v1';
    var smoothWinShow = true;
    var smoothRuleShow = true;
    try {
        var _sui0 = JSON.parse(localStorage.getItem(SMOOTH_UI_KEY) || 'null');
        if (_sui0 && typeof _sui0 === 'object') {
            if (_sui0.win === false) smoothWinShow = false;
            if (_sui0.rule === false) smoothRuleShow = false;
        }
    } catch (e) {}
    function saveSmoothUi() {
        try { localStorage.setItem(SMOOTH_UI_KEY, JSON.stringify({ win: smoothWinShow, rule: smoothRuleShow })); } catch (e) {}
    }`,
        '平滑配置显示开关状态'
    );

    // 3) 增速图不抽稀（抽稀会破坏短窗口平滑）
    replace(
`        history = dcThinHistory(history, plotW);   // dc: 按密度抽稀展示（降低重绘负载）`,
`        if (viewMode !== 'rate') history = dcThinHistory(history, plotW);   // dc: 按密度抽稀展示（降低重绘负载）；增速图不抽稀，避免短平滑窗口被拉成斜线/空白`,
        '增速图不抽稀'
    );

    // 4) 平滑窗口上限 12h、允许 0 关闭
    replace(
`                // ★ 平滑窗口长度由滑块控制（默认 4 小时，等于原来前后各 2 小时）
                var SMOOTH_WIN_MS = Math.max(0.5, Math.min(24, rateSmoothWindowH)) * 3600e3;
                var RAW_RECENT_MS = 3600e3;`,
`                // ★ 平滑窗口长度由滑块控制（默认 4 小时，等于原来前后各 2 小时；最大 12 小时，0 = 关闭）
                var SMOOTH_OFF = !(rateSmoothWindowH > 0);
                var SMOOTH_WIN_MS = Math.max(0, Math.min(12, rateSmoothWindowH)) * 3600e3;
                var RAW_RECENT_MS = 3600e3;`,
        '平滑窗口计算 0..12'
    );

    // 5) 窗口为 0 时所有点走原始差值分支
    replace(
`                    if (arr[i].t > tLast - RAW_RECENT_MS) {`,
`                    if (SMOOTH_OFF || arr[i].t > tLast - RAW_RECENT_MS) {`,
        '窗口为0关闭平滑'
    );

    // 5b) 向后规则：前面的窗口最多 30 分钟，小窗口时取总宽度的 1/4，保证主要受后面影响
    replace(
`                //   fwd = 向后看：前面的窗口最多 30 分钟，其余窗口都放在这个点之后。
                var SMOOTH_PAST_MS = (rateSmoothRule === 'fwd')
                    ? Math.min(SMOOTH_WIN_MS / 2, 30 * 60e3)
                    : SMOOTH_WIN_MS / 2;`,
`                //   fwd = 向后看：前面的窗口最多 30 分钟（小窗口取总宽度的 1/4），其余窗口都放在这个点之后。
                var SMOOTH_PAST_MS = (rateSmoothRule === 'fwd')
                    ? Math.min(SMOOTH_WIN_MS / 4, 30 * 60e3)
                    : SMOOTH_WIN_MS / 2;`,
        '向后规则前半宽不超过总宽1/4'
    );

    // 6) 窗口为 0 时连像素容差平滑也关闭（全部显示原始值）
    replace(
`            var isRawZone = function (t) { return t > tLastP - recentWinMs; };`,
`            var isRawZone = function (t) { return rateSmoothWindowH <= 0 || t > tLastP - recentWinMs; };`,
        '窗口为0关闭容差平滑'
    );

    // 7) 数据菜单标题去掉「用户备注」，并加两个显示开关
    replace(
`            '<div id="' + PANEL_ID + '-remarkhead" title="数据菜单：用户备注 / 绕缓存 / 加速豁免 / 导出" ' +`,
`            '<div id="' + PANEL_ID + '-remarkhead" title="数据菜单：绕缓存 / 加速豁免 / 采样间隔 / 导出" ' +`,
        '数据菜单标题'
    );
    replace(
`            // 匿名备注
            '<div class="' + PANEL_ID + '-mi" data-mi="remark" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">用户备注…</div>' +
            // 绕缓存`,
`            // 绕缓存`,
        '移除用户备注菜单项'
    );
    replace(
`            '<div class="' + PANEL_ID + '-mi" data-mi="logline" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">纵轴分界 ' + dcLogLineLabel() + '…</div>' +`,
`            '<div class="' + PANEL_ID + '-mi" data-mi="logline" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">纵轴分界 ' + dcLogLineLabel() + '…</div>' +
            '<div class="' + PANEL_ID + '-mi" data-mi="smoothwin" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">平滑窗口：显示</div>' +
            '<div class="' + PANEL_ID + '-mi" data-mi="smoothrule" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">平滑规则：显示</div>' +`,
        '添加平滑配置显示菜单项'
    );

    // 8) 移除用户备注菜单点击处理，加入平滑显示开关处理
    replace(
`        // ---- 菜单项：匿名备注 ----
        dataMenuEl.querySelector('[data-mi="remark"]').addEventListener('click', function (ev) {
            ev.stopPropagation();
            openDataMenu(false);
            toggleRemarkPanel();
        });

        // ---- 菜单项：深色 / 浅色主题 ----`,
`        // ---- 菜单项：平滑窗口 / 平滑规则 显示开关 ----
        var smoothWinMi = dataMenuEl.querySelector('[data-mi="smoothwin"]');
        var smoothRuleMi = dataMenuEl.querySelector('[data-mi="smoothrule"]');
        function refreshSmoothMenu() {
            if (smoothWinMi) smoothWinMi.textContent = '平滑窗口：' + (smoothWinShow ? '显示' : '隐藏');
            if (smoothRuleMi) smoothRuleMi.textContent = '平滑规则：' + (smoothRuleShow ? '显示' : '隐藏');
        }
        if (smoothWinMi) {
            smoothWinMi.addEventListener('click', function (ev) {
                ev.stopPropagation();
                smoothWinShow = !smoothWinShow;
                saveSmoothUi();
                refreshSmoothMenu();
                updateSliderVisibility();
            });
        }
        if (smoothRuleMi) {
            smoothRuleMi.addEventListener('click', function (ev) {
                ev.stopPropagation();
                smoothRuleShow = !smoothRuleShow;
                saveSmoothUi();
                refreshSmoothMenu();
                updateSliderVisibility();
            });
        }
        refreshSmoothMenu();

        // ---- 菜单项：深色 / 浅色主题 ----`,
        '移除备注菜单处理并加平滑显示开关'
    );

    // 9) 删除刷新按钮
    replace(
`        // ★ 绕缓存 / 导出 已收进「数据 ▾」二级菜单（见 sliderWrap 的 remarkRow）
        tools.appendChild(mkBtn('刷新', '立即拉取榜单', function () {
            forceRefresh();
        }));`,
`        // ★ 绕缓存 / 导出 已收进「数据 ▾」二级菜单（见 sliderWrap 的 remarkRow）
        // ★ 上游约每 10 分钟更新一次，不再提供手动刷新按钮`,
        '移除刷新按钮'
    );

    // 10) 平滑设置行：放到像素容差右边，滑块 0..12，0 显示「关闭」
    replace(
`        // ★ 增速平滑设置行：窗口长度滑块 + 规则切换（只在增速模式显示）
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
        });`,
`        // ★ 增速平滑设置：窗口长度滑块 + 规则切换（放在像素容差右边，只在增速模式显示）
        var smoothRow = document.createElement('div');
        smoothRow.id = PANEL_ID + '-smoothrow';
        smoothRow.style.cssText = 'flex:0 0 auto;display:inline-flex;align-items:center;gap:8px;font-size:10px;color:var(--muted,#8b93a3);';
        smoothRow.innerHTML =
            '<span id="' + PANEL_ID + '-smoothwinwrap" style="display:inline-flex;align-items:center;gap:4px">' +
            '<span>平滑窗口</span>' +
            '<input type="range" id="' + PANEL_ID + '-slider-rate-window-input" min="0" max="12" step="0.5" value="' + rateSmoothWindowH + '" style="width:80px">' +
            '<b id="' + PANEL_ID + '-slider-rate-window-val" style="color:var(--text,#e8eaee)">' + (rateSmoothWindowH > 0 ? rateSmoothWindowH + 'h' : '关闭') + '</b>' +
            '</span>';
        var rateRuleBtn = mkBtn('规则：' + (rateSmoothRule === 'fwd' ? '向后' : '对称'),
            '平滑规则切换。\\n对称：取点前后各半个窗口的数据加权平均（原有行为）。\\n向后：前面的窗口最多 30 分钟（小窗口取总宽度的 1/4），其余窗口都取点之后的数据。\\n因为 WFSim 要等另一名用户验算通过才发放积分，头部用户算得快时，增速的瓶颈在验算速度，点的数值更多由后面的数据反映。',
            function () {
                rateSmoothRule = (rateSmoothRule === 'fwd') ? 'sym' : 'fwd';
                saveRateSmoothSettings();
                rateRuleBtn.textContent = '规则：' + (rateSmoothRule === 'fwd' ? '向后' : '对称');
                render(lastRenderHistory);
            });
        smoothRow.appendChild(rateRuleBtn);
        var rateWinInp = smoothRow.querySelector('#' + PANEL_ID + '-slider-rate-window-input');
        var rateWinVal = smoothRow.querySelector('#' + PANEL_ID + '-slider-rate-window-val');
        var smoothWinWrap = smoothRow.querySelector('#' + PANEL_ID + '-smoothwinwrap');
        rateWinInp.addEventListener('input', function () {
            rateSmoothWindowH = parseFloat(this.value);
            rateWinVal.textContent = rateSmoothWindowH > 0 ? rateSmoothWindowH + 'h' : '关闭';
            saveRateSmoothSettings();
            render(lastRenderHistory);
        });
        sliderWrap.appendChild(smoothRow);`,
        '平滑设置行布局与0关闭显示'
    );

    // 11) 不再把平滑行挂到图表下方
    replace(
`        foot.appendChild(cnt);
        foot.appendChild(tools);
        body.appendChild(smoothRow);
        body.appendChild(scrollRow);`,
`        foot.appendChild(cnt);
        foot.appendChild(tools);
        body.appendChild(scrollRow);`,
        '移除图表下方平滑行'
    );

    // 12) 显示控制函数
    replace(
`        function updateSliderVisibility() {
            rateGroup.style.display = (viewMode === 'rate') ? 'inline-flex' : 'none';
            ratioGroup.style.display = (viewMode === 'ratio') ? 'inline-flex' : 'none';
            globalGroup.style.display = (viewMode === 'global') ? 'inline-flex' : 'none';
            smoothRow.style.display = (viewMode === 'rate') ? 'flex' : 'none';
        }`,
`        function updateSliderVisibility() {
            rateGroup.style.display = (viewMode === 'rate') ? 'inline-flex' : 'none';
            ratioGroup.style.display = (viewMode === 'ratio') ? 'inline-flex' : 'none';
            globalGroup.style.display = (viewMode === 'global') ? 'inline-flex' : 'none';
            var showRate = (viewMode === 'rate');
            if (smoothWinWrap) smoothWinWrap.style.display = (showRate && smoothWinShow) ? 'inline-flex' : 'none';
            if (rateRuleBtn) rateRuleBtn.style.display = (showRate && smoothRuleShow) ? '' : 'none';
            smoothRow.style.display = (showRate && (smoothWinShow || smoothRuleShow)) ? 'inline-flex' : 'none';
        }`,
        '平滑配置显示控制'
    );

    // 13) 砍掉用户备注功能（不再读取/保存/重匹配/更新）
    replace(
`    function loadRemarks() {
        try { return JSON.parse(localStorage.getItem(REMARKS_KEY)) || {}; } catch (e) { return {}; }
    }
    function saveRemarks(r) {
        try { localStorage.setItem(REMARKS_KEY, JSON.stringify(r)); } catch (e) {}
    }`,
`    function loadRemarks() { return {}; }
    function saveRemarks(r) {}`,
        '禁用备注存取'
    );
    replace(
`        drawChart(canvas, history);
        updateLegendUI();
        syncScrollUI();
        updateRemarkUI();
        renderStatsPanel();`,
`        drawChart(canvas, history);
        updateLegendUI();
        syncScrollUI();
        renderStatsPanel();`,
        '移除备注 UI 更新'
    );
    replace(
`            // ★ 维护匿名用户备注（重匹配跟踪）
            maintainRemarks(top, ids, now);

            // ★ 记录 id → 用户名，供以后跨天重新匹配使用`,
`            // ★ 记录 id → 用户名，供以后跨天重新匹配使用`,
        '移除备注重匹配调用'
    );

    // 14) 采样间隔说明：上游每 10 分钟更新
    replace(
`            '小时可以写 <b style="color:var(--text,#e8eaee)">3*24</b> 这样的算式。第一行之前的数据原样保留。' +
            '</div>' +`,
`            '小时可以写 <b style="color:var(--text,#e8eaee)">3*24</b> 这样的算式。第一行之前的数据原样保留。' +
            '<br>上游榜单数据约每 10 分钟更新一次。' +
            '</div>' +`,
        '采样间隔说明补上游更新频率'
    );
};
