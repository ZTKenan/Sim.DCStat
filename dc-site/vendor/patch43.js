/* ===========================================================================
 * patch43：相对增速的 1 小时窗口与纵轴刻度
 * ---------------------------------------------------------------------------
 * 绘图采样间隔拉到 60 分钟以上后，抽稀后的相邻点相隔 > 1 小时。原来窗口起点用
 * lowerIdxT（第一个 >= 起点）会落到当前帧自己，i - loIdx = 0 把所有点都跳过，
 * 相对增速就整条空白。和官方站一样：起点越过当前帧时退到上一条，窗口至少
 * 覆盖相邻两点。
 *
 * 同时把相对增速线性纵轴的刻度改为随数据最大值取档（官方站已修）：数据 max
 * 不到 10% 时固定 0/10/20/… 的刻度只剩 0%，看起来像没有纵坐标。
 * =========================================================================== */
'use strict';

const PATCHES = [
    [`
        for (var i = 0; i < history.length; i++) {
            var currT = history[i].t;
            var loIdx = lowerIdxT(history, currT - LOOKBACK_MS);
            if (i - loIdx < 1) continue;
            // ★ 缺口 > 3 小时后第一个点（值被稀释）→ 置空，虚线跨接`,
    `
        for (var i = 0; i < history.length; i++) {
            var currT = history[i].t;
            var loIdx = lowerIdxT(history, currT - LOOKBACK_MS);
            if (loIdx >= i) loIdx = i - 1;   // 窗口起点落在上一条之后：退一条兜底
            if (loIdx < 0 || i - loIdx < 1) continue;
            // ★ 缺口 > 3 小时后第一个点（值被稀释）→ 置空，虚线跨接`,
     'ratio lookback boundary'],

    [`        var ticks = [0, 10, 20, 30, 40, 50];
        if (maxV > 50) ticks.push(Math.floor(maxV / 10) * 10);
        var uniqueTicks = [];`,
     `        var ratioTickStep = 0;
        var ticks;
        if (ratioUseLog) {
            ticks = [0, 10, 20, 30, 40, 50];
            var ratioTopTick = Math.floor(maxV / 10) * 10;
            if (ratioTopTick > 50) ticks.push(ratioTopTick);
        } else {
            // 线性轴刻度跟着数据最大值取档：小比例时固定从 10% 起会只剩 0% 一条。
            ratioTickStep = chooseNiceStep(maxV / 5);
            if (!(ratioTickStep > 0)) ratioTickStep = 1;
            ticks = [];
            for (var ratioTickI = 0; ratioTickI * ratioTickStep <= maxV + 1e-9; ratioTickI++) {
                ticks.push(ratioTickI * ratioTickStep);
            }
        }
        var uniqueTicks = [];`,
     'ratio adaptive ticks'],

    [`            ctx.fillText(Math.round(v) + '%', padL - 6, y);`,
     `            ctx.fillText((Math.round(v * 100) / 100) + '%', padL - 6, y);`,
     'ratio tick label precision'],

    [`
        for (var i = 1; i < history.length; i++) {
            var currT = history[i].t;
            var loIdx = lowerIdxT(history, currT - LOOKBACK_MS);
            if (i - loIdx < 1) continue;
            var gNowI = gPre[i], gBaseI = gPre[loIdx];`,
     `
        for (var i = 1; i < history.length; i++) {
            var currT = history[i].t;
            var loIdx = lowerIdxT(history, currT - LOOKBACK_MS);
            if (loIdx >= i) loIdx = i - 1;
            if (loIdx < 0 || i - loIdx < 1) continue;
            var gNowI = gPre[i], gBaseI = gPre[loIdx];`,
     'ratio export lookback boundary']
];

module.exports = function (api) {
    for (const [oldText, newText, label] of PATCHES) api.replace(oldText, newText, label);
};
