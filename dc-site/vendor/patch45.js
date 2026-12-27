/* ===========================================================================
 * patch45：增速图去掉「近一小时放大」区域，只保留最新一条原始差值
 * ---------------------------------------------------------------------------
 * 用户口径（2026-12-26）：近一小时放大的原始数据震荡太大；改成只有最新一条
 *   显示原始数据，不再用虚线画一个放大区域。
 *   - 增速图：时间轴改成和积分等视图一样的纯线性（不再分区、不再有虚线分界/标签）；
 *   - 增速平滑：最新一条仍用未经平滑/容差/补分压缩的原始相邻差值，其余所有点
 *     都走平滑窗口；容差平滑的原始区也只保留最新一条；
 *   - 分差模式自己的近一小时放大保持不变。
 * =========================================================================== */
'use strict';

const PATCHES = [
    [`    // ★ 增速图：最近 1 小时固定占用绘图区宽度的比例（0 = 不分割，恢复纯线性时间轴），`,
     `    // ★ 分差图：最近 1 小时固定占用绘图区宽度的比例（0 = 不分割，恢复纯线性时间轴），`,
     'config comment'],

    [`
        // ★ 增速模式：把绘图区横向切成两段。
        //   右段「最近 1 小时」固定占宽度的 RATE_RECENT_WIDTH_PCT（不随时间窗口缩放），
        //   左段（更早的数据）拿到剩下的宽度、按时间平均展开。
        //   两段之间画一条竖线分界，刻度也按「左段 / 右段」各自生成。
        //   增速和分差都启用（分差按 20261217 的规则恢复；UTC 日心电图视角不启用）。
        var RECENT_WIN = 3600e3;
        var recentPct = ((viewMode === 'rate' || viewMode === 'diff') && !dcUtcDayView) ? (CONFIG.RATE_RECENT_WIDTH_PCT || 0) : 0;`,
     `
        // ★ 分差模式：把绘图区横向切成两段（近一小时放大）。
        //   右段「最近 1 小时」固定占宽度的 RATE_RECENT_WIDTH_PCT（不随时间窗口缩放），
        //   左段（更早的数据）拿到剩下的宽度、按时间平均展开。
        //   两段之间画一条竖线分界，刻度也按「左段 / 右段」各自生成。
        //   增速图已经不再分区：时间轴线性，只有最新一条保留原始差值。
        var RECENT_WIN = 3600e3;
        var recentPct = (viewMode === 'diff' && !dcUtcDayView) ? (CONFIG.RATE_RECENT_WIDTH_PCT || 0) : 0;`,
     'recent zoom only for diff'],

    [`        function xAt(t) {
            if (viewMode === 'rate' || viewMode === 'diff') return xAtRate(t);
            if (span <= 0) return padL + plotW / 2;`,
     `        function xAt(t) {
            if (viewMode === 'diff') return xAtRate(t);
            if (span <= 0) return padL + plotW / 2;`,
     'xAt linear for rate'],

    [`                var RAW_RECENT_MS = 3600e3;
                var tLast = arr[arr.length - 1].t;
`,
     ``,
     'drop raw recent window'],

    [`                    if (SMOOTH_OFF || arr[i].t > tLast - RAW_RECENT_MS) {
                        // —— 最新 1 小时（近一小时放大）：始终用未经平滑/容差/补分压缩的原始相邻差值 ——`,
     `                    if (SMOOTH_OFF || i === arr.length - 1) {
                        // —— 最新一条：用未经平滑/容差/补分压缩的原始相邻差值 ——`,
     'raw only for latest point'],

    [`            var recentWinMs = 3600e3;
            var tLastP = arr.length ? arr[arr.length - 1].t : 0;
            var isRawZone = function (t) { return rateSmoothWindowH <= 0 || t > tLastP - recentWinMs; };`,
     `            var tLastP = arr.length ? arr[arr.length - 1].t : 0;
            var isRawZone = function (t) { return rateSmoothWindowH <= 0 || t === tLastP; };`,
     'tolerance raw only for latest point']
];

module.exports = function (api) {
    for (const [oldText, newText, label] of PATCHES) api.replace(oldText, newText, label);
};
