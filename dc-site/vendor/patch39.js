// patch39: 页脚布局与记录点按钮修复
// - 平滑窗口数值固定宽度，避免拖动滑块时标签宽度变化挤动布局
// - 页脚快照数量/采样间隔文本隐藏（shim.js 同步处理）
// - 记录点按钮不再被打包 CSS 隐藏（shim.js 同步处理）
module.exports = function ({ replace }) {
    replace(
        '<b id="\' + PANEL_ID + \'-slider-rate-window-val" style="color:var(--text,#e8eaee)">\' + (rateSmoothWindowH > 0 ? rateSmoothWindowH + \'h\' : \'关闭\') + \'</b>\' +',
        '<b id="\' + PANEL_ID + \'-slider-rate-window-val" style="color:var(--text,#e8eaee);display:inline-block;flex:0 0 36px;width:36px;text-align:left">\' + (rateSmoothWindowH > 0 ? rateSmoothWindowH + \'h\' : \'关闭\') + \'</b>\' +',
        '平滑窗口数值固定宽度'
    );
};
