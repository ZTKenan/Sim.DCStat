'use strict';
// 修正名次下拉框在面板尚未插入 DOM 时的初始化查找。
module.exports = function (api) {
 const replace = api.replace;
 replace("                var wrap = document.getElementById(wrapId);\n                if (!wrap) return null;","                // buildPanel 还没 append 到 document.body：先从刚创建的 rangeRow / pickRow 内找。\n                var wrap = document.getElementById(wrapId);\n                if (!wrap && rangeRow && rangeRow.querySelector) wrap = rangeRow.querySelector('#' + wrapId);\n                if (!wrap && pickRow && pickRow.querySelector) wrap = pickRow.querySelector('#' + wrapId);\n                if (!wrap) return null;",'rank picker pre-DOM lookup');
};
