'use strict';
/** 周榜、月榜清榜时刻跟随 WFSim 的 UTC 日界：周一 00:00 UTC、每月 1 日 00:00 UTC（北京时间 08:00）。
 *  一律按 UTC 算，不随服务器时区漂移；前端面板的周/月榜起点用同一口径。 */
const DAY = 86400e3;
function resetTimes(nowMs) {
    const d = new Date(nowMs);
    const y = d.getUTCFullYear(), m = d.getUTCMonth();
    const today = Date.UTC(y, m, d.getUTCDate());
    const dow = new Date(today).getUTCDay();   // 0 = 周日
    let weekT = today - (dow === 0 ? 6 : dow - 1) * DAY;
    if (nowMs < weekT) weekT -= 7 * DAY;
    let monthT = Date.UTC(y, m, 1);
    if (nowMs < monthT) monthT = Date.UTC(y, m - 1, 1);   // Date.UTC 自己处理跨年
    return { weekT, monthT };
}

/**
 * 给旧历史补上周榜/月榜清榜断点：相邻快照跨过清榜时刻时，后一条标记 xw/xr。
 * 已存在的标记保留；不修改数值数组。
 */
function markResetFlags(entries) {
    let changed = 0;
    if (!Array.isArray(entries)) return 0;
    for (let i = 1; i < entries.length; i++) {
        const prev = entries[i - 1], cur = entries[i];
        if (!prev || !cur || typeof prev.t !== 'number' || typeof cur.t !== 'number') continue;
        if (!(cur.t > prev.t)) continue;
        const { weekT, monthT } = resetTimes(cur.t);
        if (weekT > prev.t && weekT <= cur.t && !cur.xw) { cur.xw = 1; changed++; }
        if (monthT > prev.t && monthT <= cur.t && !cur.xr) { cur.xr = 1; changed++; }
    }
    return changed;
}

module.exports = { resetTimes, markResetFlags };
