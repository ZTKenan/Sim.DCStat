'use strict';
// 1) 积分（pts）不做平滑：原值和原折线，和最新数据一致。
// 2) 分差恢复原来的贪心斜线（弦误差去抖 + 折线），最新一个点保持原始值。
module.exports = function (api) {
    const replace = api.replace;

    // ---- 积分模式：平滑全部关掉，走原始折线 ----
    replace(
        "                dcReadDrawSeq(ctx, seq, {\n                    tolPx: rateTolPx, curve: !!dcReadCurve, color: color, dotRadius: 1.8, dropY: padT + plotH\n                });",
        "                // dc: 积分模式不做平滑，原始点直接连成折线；增速才走平滑。\n" +
        "                dcReadDrawSeq(ctx, seq, {\n" +
        "                    tolPx: (viewMode === 'pts') ? 0 : rateTolPx,\n" +
        "                    curve: (viewMode === 'pts') ? false : !!dcReadCurve,\n" +
        "                    color: color, dotRadius: 1.8, dropY: padT + plotH\n" +
        "                });",
        '积分布骤关平滑'
    );

    // ---- 分差：恢复贪心斜线（弦误差去抖 + 折线），最后一个点保持原始值 ----
    replace(
        "            dcReadDrawSeq(ctx, seq, {\n                tolPx: diffTolPx, curve: !!dcReadCurve, color: color, dotRadius: 2\n            });",
        "            // dc: 分差回到贪心斜线：容差内合并、其余画折线；最新一个点保持原始值。\n" +
        "            dcReadDrawSeq(ctx, seq, {\n" +
        "                tolPx: diffTolPx, curve: false, color: color, dotRadius: 2\n" +
        "            });",
        '分差恢复贪心斜线'
    );
};
