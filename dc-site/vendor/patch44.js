/* ===========================================================================
 * patch44：把显示设置收进「菜单」
 * ---------------------------------------------------------------------------
 * 用户口径（2026-12-26）：
 *   - 「计算间隔」改名「绘图采样间隔」；
 *   - 容差、平滑窗口与规则、绘图采样间隔三项都在菜单里做设置项；
 *   - 平滑窗口与规则合成一个设置项（同一个弹层里同时有窗口滑块和规则按钮）。
 *
 * 做法：底栏不再常驻这些滑块，菜单新增三个「…」入口，点了打开同一个设置
 *   弹层（按项只显示对应的一段）。容差弹层一次列出四个视图的像素容差；
 *   平滑弹层承载原来的 smoothRow（滑块 + 规则按钮）；采样弹层承载
 *   computeGroup。点遮罩、关闭按钮或 Esc 收起。
 * =========================================================================== */
'use strict';

const DIALOG = `
        // ★ 三项显示设置收进「菜单」弹层：容差、平滑窗口与规则、绘图采样间隔。
        //   底栏只留数据状态和工具按钮，不再常驻滑块。
        var dcSetMask = document.createElement('div');
        dcSetMask.id = PANEL_ID + '-settingsmask';
        dcSetMask.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:100050;display:none;background:rgba(0,0,0,.28);';
        dcSetMask.innerHTML =
            '<div id="' + PANEL_ID + '-settingsdlg" role="dialog" aria-modal="true" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(380px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;box-sizing:border-box;padding:12px 14px;background:var(--panel3,#12151b);color:var(--text,#e8eaee);border:1px solid var(--accent,#4a9eff);border-radius:12px;box-shadow:0 20px 56px rgba(0,0,0,.55);font:13px/1.5 system-ui,sans-serif;">' +
              '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;"><b id="' + PANEL_ID + '-settings-title" style="font-size:13px;"></b><span style="flex:1"></span><button id="' + PANEL_ID + '-settings-close" type="button" style="background:transparent;border:1px solid var(--line,#252a33);color:var(--text-2,#a6adbb);border-radius:8px;padding:2px 8px;font:inherit;font-size:11px;cursor:pointer;">关闭</button></div>' +
              '<div data-dcset="tolerance" style="display:none;flex-direction:column;gap:6px;"></div>' +
              '<div data-dcset="smooth" style="display:none;flex-direction:column;gap:6px;"></div>' +
              '<div data-dcset="sampling" style="display:none;flex-direction:column;gap:6px;"></div>' +
            '</div>';
        document.documentElement.appendChild(dcSetMask);
        var dcSetSecs = dcSetMask.querySelectorAll('[data-dcset]');
        function dcSetSection(kind) {
            for (var si = 0; si < dcSetSecs.length; si++) {
                if (dcSetSecs[si].getAttribute('data-dcset') === kind) return dcSetSecs[si];
            }
            return null;
        }
        function dcSetHint(sec, text) {
            var d = document.createElement('div');
            d.style.cssText = 'font-size:11px;color:var(--muted,#8b93a3);';
            d.textContent = text;
            sec.appendChild(d);
        }
        var dcTolSec = dcSetSection('tolerance');
        dcSetHint(dcTolSec, '按绘图区高度的百分比（0–40%），0 = 关闭；各视图分别保存。');
        dcTolSec.appendChild(rateGroup);
        dcTolSec.appendChild(ratioGroup);
        dcTolSec.appendChild(globalGroup);
        dcTolSec.appendChild(diffGroup);
        var dcSmoothSec = dcSetSection('smooth');
        dcSetHint(dcSmoothSec, '只影响增速图。窗口宽度 0 = 关闭平滑；规则可选前后对称或主要看之后。');
        dcSmoothSec.appendChild(smoothRow);
        var dcSamplingSec = dcSetSection('sampling');
        dcSetHint(dcSamplingSec, '只影响绘图计算，不改服务端采集与保存的原始快照；拖动后立即重画并记住。');
        dcSamplingSec.appendChild(computeGroup);
        var dcSetTitles = { tolerance: '容差', smooth: '平滑窗口与规则', sampling: '绘图采样间隔' };
        function openDcSettings(kind) {
            if (!dcSetTitles[kind]) return;
            dcSetMask.querySelector('#' + PANEL_ID + '-settings-title').textContent = dcSetTitles[kind];
            for (var si = 0; si < dcSetSecs.length; si++) {
                dcSetSecs[si].style.display = dcSetSecs[si].getAttribute('data-dcset') === kind ? 'flex' : 'none';
            }
            dcSetMask.style.display = 'block';
        }
        function closeDcSettings() { dcSetMask.style.display = 'none'; }
        dcSetMask.addEventListener('click', function (ev) {
            if (ev.target === dcSetMask) closeDcSettings();
        });
        dcSetMask.querySelector('#' + PANEL_ID + '-settings-close').addEventListener('click', closeDcSettings);
        document.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape' && dcSetMask.style.display === 'block') closeDcSettings();
        });
        function wireDcSettingMenu(kind) {
            var mi = dataMenuEl.querySelector('[data-mi="' + kind + '"]');
            if (!mi) return;
            mi.addEventListener('click', function (ev) {
                ev.stopPropagation();
                openDataMenu(false);
                openDcSettings(kind);
            });
        }
        wireDcSettingMenu('tolerance');
        wireDcSettingMenu('smooth');
        wireDcSettingMenu('sampling');
`;

const PATCHES = [
    [`
            '<div class="' + PANEL_ID + '-mi" data-mi="smoothwin" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">平滑窗口：显示</div>' +
            '<div class="' + PANEL_ID + '-mi" data-mi="smoothrule" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">平滑规则：显示</div>' +`,
     `
            '<div class="' + PANEL_ID + '-mi" data-mi="tolerance" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">容差…</div>' +
            '<div class="' + PANEL_ID + '-mi" data-mi="smooth" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">平滑窗口与规则…</div>' +
            '<div class="' + PANEL_ID + '-mi" data-mi="sampling" style="padding:4px 8px;border-radius:4px;' +
            'cursor:pointer;color:var(--text-2,#a6adbb);white-space:nowrap;user-select:none;">绘图采样间隔…</div>' +`,
     'menu settings entries'],

    [`
        // ---- 菜单项：平滑窗口 / 平滑规则 显示开关 ----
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
`,
     `
        // 平滑窗口与规则现在是「菜单 → 平滑窗口与规则…」的设置弹层，不再有显示开关。
`,
     'drop old show/hide menu handlers'],

    [`createSlider('像素容差', 'slider-rate-px'`, `createSlider('增速', 'slider-rate-px'`, 'rate tolerance label'],
    [`createSlider('像素容差', 'slider-ratio-px'`, `createSlider('相对增速', 'slider-ratio-px'`, 'ratio tolerance label'],
    [`createSlider('像素容差', 'slider-global-px'`, `createSlider('全站算力', 'slider-global-px'`, 'global tolerance label'],
    [`createSlider('像素容差', 'slider-diff-px'`, `createSlider('分差', 'slider-diff-px'`, 'diff tolerance label'],

    [`
        sliderWrap.appendChild(rateGroup);
        sliderWrap.appendChild(ratioGroup);
        sliderWrap.appendChild(globalGroup);
        sliderWrap.appendChild(diffGroup);
`,
     `
`,
     'remove footer tolerance appends'],

    [`
        sliderWrap.appendChild(smoothRow);
        sliderWrap.appendChild(computeGroup);   // dc: 绘图采样间隔放底部参数行最右，所有模式可见

        var scrollRow = document.createElement('div');`,
     DIALOG + `
        var scrollRow = document.createElement('div');`,
     'settings dialog replaces footer rows'],

    [`
        // 根据模式控制滑块显隐的函数
        function updateSliderVisibility() {
            rateGroup.style.display = (viewMode === 'rate') ? 'inline-flex' : 'none';
            ratioGroup.style.display = (viewMode === 'ratio') ? 'inline-flex' : 'none';
            globalGroup.style.display = (viewMode === 'global') ? 'inline-flex' : 'none';
            diffGroup.style.display = (viewMode === 'diff') ? 'inline-flex' : 'none';
            var showRate = (viewMode === 'rate');
            if (smoothWinWrap) smoothWinWrap.style.display = (showRate && smoothWinShow) ? 'inline-flex' : 'none';
            if (rateRuleBtn) rateRuleBtn.style.display = (showRate && smoothRuleShow) ? '' : 'none';
            smoothRow.style.display = (showRate && (smoothWinShow || smoothRuleShow)) ? 'inline-flex' : 'none';
        }
`,
     `
        // 这些控件已经收进「菜单」设置弹层：各视图的容差都在同一个弹层里显示，不再按页签隐藏。
        function updateSliderVisibility() {}
`,
     'dialog owns visibility']
];

module.exports = function (api) {
    for (const [oldText, newText, label] of PATCHES) api.replace(oldText, newText, label);
    // 10 处控件查询改为全文档查找（控件现在在设置弹层里，不再在 sliderWrap 里）。
    const sliderVars = [
        ['ratePxInp', 'slider-rate-px-input'], ['ratePxVal', 'slider-rate-px-val'],
        ['ratioPxInp', 'slider-ratio-px-input'], ['ratioPxVal', 'slider-ratio-px-val'],
        ['globalPxInp', 'slider-global-px-input'], ['globalPxVal', 'slider-global-px-val'],
        ['diffPxInp', 'slider-diff-px-input'], ['diffPxVal', 'slider-diff-px-val'],
        ['computeStepInp', 'slider-compute-step-input'], ['computeStepVal', 'slider-compute-step-val']
    ];
    for (const [sym, id] of sliderVars) {
        api.replace(`var ${sym} = sliderWrap.querySelector('#' + PANEL_ID + '-${id}');`,
            `var ${sym} = document.querySelector('#' + PANEL_ID + '-${id}');`, 'slider lookup ' + sym);
    }
};
