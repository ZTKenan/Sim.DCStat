'use strict';
// 主图续改（六）：泳道颜色基准真正只取当前选中行（点击行用名次；默认用户用 id）；无默认用户时快捷按钮用实际名次区间。
module.exports = function (api) {
    const replace = api.replace;
    replace(
        "            // 颜色基准只取一次：优先当前选中行；否则取当前默认用户；仍没有就取所有可见行。\n            var sourceRows = stats.filter(function (ss) { return ss.rank === dcColorAnchor; });\n            if (!sourceRows.length) sourceRows = stats;",
        "            // 颜色基准只取一次：优先当前点击选中的行（名次）；否则取当前默认用户（id）；仍没有才取所有可见行。\n            var sourceRows = [];\n            if (ptsPickRank != null) sourceRows = stats.filter(function (ss) { return ss.rank === ptsPickRank; });\n            else if (dcViewerId() != null) sourceRows = stats.filter(function (ss) { return ss.id === dcViewerId(); });\n            if (!sourceRows.length) sourceRows = stats;",
        'baseline source lookup id vs rank'
    );
    replace(
        "            if (win) {\n                var btns = dcViewerButtons(win);",
        "            if (win) {\n                var btns = dcViewerButtons(win);\n                if (win.syntheticLead) {\n                    btns = btns.map(function (bb) {\n                        var cp = {}; for (var bk in bb) cp[bk] = bb[bk];\n                        cp.label = '#' + bb.a + '~#' + bb.b;\n                        return cp;\n                    });\n                }",
        'quick buttons actual ranks without default viewer'
    );
};
