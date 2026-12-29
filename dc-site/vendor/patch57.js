'use strict';
// 主图续改（七）：选中/悬停泳道不再整行铺底色；只描当前行的实际色条，去掉顶层用户下面突兀的黄色矩形。
module.exports = function (api) {
    const replace = api.replace;
    replace(
        "            var cellPts = [];\n            // 整行悬停/选中的淡色矩形（有效点击范围 = 整行左右到底）\n            if (isPicked) ctx.fillStyle = dcCv('cell-picked');\n            else if (isHover) ctx.fillStyle = dcCv('cell-hover');\n            if (isPicked || isHover) ctx.fillRect(padL, padT + r * rowH, plotW, rowH);",
        "            var cellPts = [];",
        'remove full-row picked hover fill'
    );
};
