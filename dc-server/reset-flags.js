'use strict';
/** 本地时间周一 08:00 / 每月 1 日 08:00：周榜、月榜清榜时刻。 */
function resetTimes(nowMs) {
    const d = new Date(nowMs);
    const week = new Date(d);
    week.setHours(8, 0, 0, 0);
    const dow = week.getDay();
    week.setDate(week.getDate() - (dow === 0 ? 6 : dow - 1));
    let weekT = week.getTime();
    if (nowMs < weekT) weekT -= 7 * 86400e3;
    const month = new Date(d);
    month.setHours(8, 0, 0, 0);
    month.setDate(1);
    let monthT = month.getTime();
    if (nowMs < monthT) {
        month.setMonth(month.getMonth() - 1);
        monthT = month.getTime();
    }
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
