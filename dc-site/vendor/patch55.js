'use strict';
// 主图续改（五）：没有默认查看用户时，也以当前榜单最靠前的具名用户作为展示锚点；
// 快速按钮与下拉框显示真实名次+用户名，不再退回纯数字 1~5。
module.exports = function (api) {
    const replace = api.replace;
    replace(
        "        // dc: 默认查看的用户决定五人窗口和分差配对；手动拖过滑块/点过快捷区后就保留手选。\n        // dc: 没选默认用户时，分差默认名次若落在匿名空位就落到最近的具名行（手选后不干预）。\n        if (dcViewerId() == null && dcViewerDiffAnchored && lastRenderHistory && lastRenderHistory.length) {",
        "        // dc: 没有默认查看用户时，用当前榜单最靠前的具名用户作为展示锚点；有默认用户时仍以用户为 0。\n        if (dcViewerId() == null && dcViewerAnchored && lastRenderHistory && lastRenderHistory.length) {\n            var dcLeadRows = dcViewerRows(lastRenderHistory[lastRenderHistory.length - 1], lastNames);\n            if (dcLeadRows.length) { showFrom = dcLeadRows[0].rank; showTo = dcLeadRows[Math.min(4, dcLeadRows.length - 1)].rank; }\n            else { showFrom = 1; showTo = Math.min(5, TOP_N); }\n        }\n        // dc: 默认查看的用户决定五人窗口和分差配对；手动拖过滑块/点过快捷区后就保留手选。\n        // dc: 没选默认用户时，分差默认名次若落在匿名空位就落到最近的具名行（手选后不干预）。\n        if (dcViewerId() == null && dcViewerDiffAnchored && lastRenderHistory && lastRenderHistory.length) {",
        'lead named fallback in render'
    );
    replace(
        "        // 右上快捷区由当前默认用户驱动：标签是相对编号，data-pick 仍是真实名次。\n        dcRefreshViewerUI = function (history) {\n            var win = dcViewerWindow(history || lastRenderHistory);\n            var html = '';\n            if (win) {",
        "        // 右上快捷区由当前默认用户驱动：标签是相对编号，data-pick 仍是真实名次；\n        // 没有默认用户时以当前榜单最靠前的具名用户为锚点（0~+4），避免退回纯数字 1~5。\n        dcRefreshViewerUI = function (history) {\n            var hh = history || lastRenderHistory || [];\n            var win = dcViewerWindow(hh);\n            if (!win && hh.length) {\n                var leadRows = dcViewerRows(hh[hh.length - 1], lastNames);\n                if (leadRows.length) {\n                    var lw = Math.min(5, leadRows.length), litems = [];\n                    for (var lq = 0; lq < lw; lq++) litems.push({ id: leadRows[lq].id, name: leadRows[lq].name, rank: leadRows[lq].rank, ordinal: leadRows[lq].ordinal, offset: -lq });\n                    win = { id: leadRows[0].id, name: leadRows[0].name, rank: leadRows[0].rank, index: 0, rows: leadRows, items: litems, start: 0, width: lw, lo: litems[0].rank, hi: litems[lw - 1].rank, maxRank: leadRows[leadRows.length - 1].rank, syntheticLead: true };\n                }\n            }\n            var html = '';\n            if (win) {",
        'quick buttons lead named fallback'
    );
    replace(
        "            } else {\n                // 没选默认用户（或所选用户已不在榜）：保留原来的第 1~5 名快捷区。\n                var legacyPairs = [[1,2],[1,3],[1,4],[1,5],[2,3],[2,4],[2,5],[3,4],[3,5],[4,5]];",
        "            } else {\n                // 完全没有具名数据时才用纯名次占位。\n                var legacyPairs = [[1,2],[1,3],[1,4],[1,5],[2,3],[2,4],[2,5],[3,4],[3,5],[4,5]];",
        'quick fallback comment only'
    );
};
