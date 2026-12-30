'use strict';
// 全站算力纵轴最低固定为 0。
module.exports = function (api) {
    api.replace(
        "        var minV = Math.min.apply(null, allVals);\n        var maxV = Math.max.apply(null, allVals);\n        if (minV === maxV) { minV -= 1; maxV += 1; }\n        var padV = (maxV - minV) * 0.08;\n        minV -= padV; maxV += padV;\n        // 增量速度允许为负（清榜/掉分），0 不一定在范围内，正常",
        "        var minV = 0;\n        var maxV = Math.max.apply(null, allVals);\n        if (!(maxV > 0)) maxV = 1;\n        maxV += maxV * 0.08;",
        '全站算力纵轴最低固定为 0'
    );
};