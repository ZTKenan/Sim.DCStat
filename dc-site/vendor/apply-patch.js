/* ===========================================================================
 *  从上游原版重新生成部署用脚本：node apply-patch.js
 * ---------------------------------------------------------------------------
 *  输入  wfsim-userscript.orig.js   （上游 @version 1.74 原样文件，只改行尾差别）
 *  输出  wfsim-userscript.js        （本部署实际加载的文件）
 *
 *  补丁分两类：
 *    行为补丁（4 处）—— 相对增速别掉 0；面板里的导入 / 导出改走服务端
 *    主题补丁（配色表）—— 面板、弹窗、画布一律用 wfsim.app 的配色变量与命名，
 *                        以后要并回主站时只需保留 CSS，不用再改一遍颜色
 *
 *  任何一处锚点找不到都会直接报错退出（上游改版时第一时间炸出来，不会静默生成
 *  一个只打了一半补丁的文件）。
 * =========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const SRC = path.join(DIR, 'wfsim-userscript.orig.js');
const OUT = path.join(DIR, 'wfsim-userscript.js');
// --standalone：生成「油猴脚本下载版」（去掉只属于本站服务端的补丁，装到 Tampermonkey 里能独立用）
const STANDALONE = process.argv.includes('--standalone');
const OUT_STANDALONE = path.join(DIR, '..', 'download', 'wfsim-contrib-stats.user.js');

let code = fs.readFileSync(SRC, 'utf8');
const log = [];

function must(needle, label) {
    const n = code.split(needle).length - 1;
    if (n !== 1) {
        console.error('[FAIL] 锚点「' + label + '」出现 ' + n + ' 次（应为 1 次），上游结构变了，先人工核对。');
        process.exit(1);
    }
}

function replace(needle, next, label) {
    must(needle, label);
    // 用函数形式替换：补丁片段里可能出现 $ 字符（如 CSS 属性选择器），
    // 字符串形式会被 String.replace 当成 $& / $1 之类的替换模式。
    const at = code.indexOf(needle);
    code = code.slice(0, at) + next + code.slice(at + needle.length);
    log.push('替换：' + label);
}

/** 读一段现成的 JS 片段（vendor 目录下），原样内联进生成的脚本 */
function readPatchFragment(name) {
    return fs.readFileSync(path.join(DIR, name), 'utf8').replace(/\s+$/, '');
}

/** 整段变换（用于批量颜色替换等无法用单个锚点描述的补丁） */
function transform(fn, label) {
    code = fn(code);
    log.push('变换：' + label);
}

function replaceAll(map, label) {
    let total = 0;
    for (const from of Object.keys(map)) {
        const to = map[from];
        const n = code.split(from).length - 1;
        if (!n) continue;
        code = code.split(from).join(to);
        total += n;
        log.push('  颜色 ' + from + ' → ' + to + '  ' + n + ' 处');
    }
    log.push(label + '：共替换 ' + total + ' 处');
    if (!total) {
        console.error('[FAIL] 配色表一处都没匹配到，检查 orig 是否换了写法。');
        process.exit(1);
    }
}

// --------------------------------------------------------------- 1. 主题：tab 按钮
// 原：土黄描边小方块  →  新：主站的胶囊标签（.seg / .on），选中态用主色填充
replace(
    "'.wfsim-hb{background:#2e2513;border:1px solid #6b5a2b;color:#e6d9b3;' +\n" +
    "                'border-radius:6px;padding:1px 8px;font-size:11px;cursor:pointer}' +\n" +
    "                '.wfsim-hb:hover{background:#3a2f18}' +\n" +
    "                '.wfsim-tab{background:#2e2513;border:1px solid #6b5a2b;color:#c9c1b0;' +\n" +
    "                'border-radius:6px;padding:2px 10px;font-size:11px;cursor:pointer}' +\n" +
    "                '.wfsim-tab:hover{background:#3a2f18}' +\n" +
    "                '.wfsim-tab.on{background:#c9a24a;color:#1b160d;border-color:#c9a24a;font-weight:600}';",
    "'.wfsim-hb{background:transparent;border:1px solid var(--line,#2c323d);color:var(--text-2,#a6adbb);' +\n" +
    "                'border-radius:8px;padding:2px 8px;font:inherit;font-size:12px;cursor:pointer}' +\n" +
    "                '.wfsim-hb:hover{background:var(--panel3,#12151b);color:var(--text,#e8eaee)}' +\n" +
    "                '.wfsim-tab,.seg{background:var(--panel2,#1e222b);border:1px solid var(--line,#2c323d);color:var(--text-2,#a6adbb);' +\n" +
    "                'border-radius:999px;padding:3px 11px;font:inherit;font-size:12px;line-height:1.5;cursor:pointer}' +\n" +
    "                '.wfsim-tab:hover,.seg:hover{background:var(--panel3,#12151b);color:var(--text,#e8eaee)}' +\n" +
    "                '.wfsim-tab.on,.seg.on{background:var(--accent,#4a9eff);color:#fff;border-color:var(--accent,#4a9eff);font-weight:600}';",
    'tab 胶囊样式'
);

// --------------------------------------------------------------- 2. 行为：相对增速不掉 0
replace(
    '                    series[b][i] = Math.min(100, (userDeltas[pid2] / totalGlobalDelta) * 100);',
    '                    if (!(userDeltas[pid2] > 0)) continue;   // dc: 测不到增量时留空，别把线扎到 0\n' +
    '                    series[b][i] = Math.min(100, (userDeltas[pid2] / totalGlobalDelta) * 100);',
    '相对增速 0 值跳过'
);

// --------------------------------------------------------------- 3. 行为：导入走服务端（仅本站部署）
if (!STANDALONE) replace(
    '                openDataMenu(false);\n' +
    '                pickHistoryFile();',
    '                openDataMenu(false);\n' +
    '                // dc: 历史在服务端，导入必须走 /api/import，写 localStorage 会被 bootstrap 盖掉\n' +
    '                if (typeof window.__dcPanelImport === \'function\') { window.__dcPanelImport(); return; }\n' +
    '                pickHistoryFile();',
    '数据菜单「导入数据…」转服务端'
);

// --------------------------------------------------------------- 4. 行为：导出走服务端（仅本站部署）
if (!STANDALONE) replace(
    "        dataMenuEl.querySelector('[data-mi=\"export\"]').addEventListener('click', function (ev) {\n" +
    '            ev.stopPropagation();',
    "        dataMenuEl.querySelector('[data-mi=\"export\"]').addEventListener('click', function (ev) {\n" +
    '            ev.stopPropagation();\n' +
    '            // dc: 导出取服务端的 v2 文件（含名字映射与当日 key 映射）\n' +
    '            if (typeof window.__dcPanelExport === \'function\') { window.__dcPanelExport(); return; }',
    '数据菜单「导出数据…」转服务端'
);

// --------------------------------------------------------------- 5. 主题：折线配色
// 原：色相 38°（金色）起步的贪心最远点采样  →  新：先用主站的 8 个系列色（--s1…--s8），
// 不够 8 条时再用贪心补齐。这样前 8 条线跟主站图表是同一套色。
replace(
    '        var chosen = [hslToHex(38, 78, 60)];',
    "        // dc: 主站 dark 主题的系列色 --s1…--s8\n" +
    "        var chosen = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];",
    '折线配色对齐主站系列色'
);

// --------------------------------------------------------------- 6. 主题：整站配色
// 取值全部来自 https://wfsim.app/asset/style.css 的 :root（dark）
replaceAll({
    '#1b160d': '#12151b',          // 面板底 —— --panel3 #12151b
    '#241d0f': '#1a1e26',          // 面板标题条
    '#241d10': '#1a1e26',          // 弹窗标题条
    '#2e2513': '#1e222b',          // 控件底 —— --panel2
    '#3a2f18': '#262b35',          // hover
    '#3d3018': '#252a33',          // 分隔线
    '#4a3c1f': '#252a33',
    '#6b5a2b': '#2c323d',          // 描边
    '#c9a24a': '#4a9eff',          // 强调色 —— --accent
    '#f1cf84': '#e8eaee',          // 亮文字 —— --text
    '#e6d9b3': '#a6adbb',          // --text-2
    '#9c927f': '#8b93a3',          // 次要文字 / 坐标轴
    '#c9c1b0': '#a6adbb',
    '#ffe9a8': '#e8c37a',          // 备注名 —— --gold
    '#ffd479': '#4a9eff',          // 高亮值 —— --accent
    '#ff6b6b': '#e05656',          // 警示 —— --critical
    '#e06c6c': '#e05656',
    '#ffd9d9': '#ffb4b4',
    '#e88f8f': '#f08a8a',
    '#a5dc86': '#3ddc84',          // 正向 —— --good
    'rgba(20,16,8': 'rgba(18,21,27',
    'rgba(201,162,74': 'rgba(74,158,255',   // 金色半透明（时间轴、标注虚线）→ 主色
    'rgba(241,207,132': 'rgba(232,234,238',
    'rgba(120,30,30': 'rgba(224,86,86',
    'rgba(201,193,176': 'rgba(166,173,187'
}, '主题配色');


// --------------------------------------------------------------- 7. 增速纵轴：2k 线性 / 以上按需对数
// 原：0~1200 压缩段 + 1200~2400 线性 + 2400 以上对数（三段，视觉上 0~2k 不等距）
// 新：0~2000 统一线性（占下方 80%），超过 2000 才切出对数段（上方 20%）
replace(
    '        var RATE_LOGLINE = 2400;   // 对数段起点\n' +
    '        var RATE_COMPTOP = 1200;   // 压缩段顶点',
    '        var RATE_LOGLINE = 2000;   // dc: 2k 以下统一线性，以上按需对数\n' +
    '        var RATE_COMPTOP = 2000;   // dc: 压缩段取消（与对数线同值，配合下面 COMP_PCT=1）',
    '增速轴：2k 以下线性'
);
replace(
    '        var RATE_COMP_PCT = 0.30;  // 压缩段占「2400 以下段」高度的比例',
    '        var RATE_COMP_PCT = 1.0;   // dc: 不再压缩，0~2000 铺满线性段',
    '增速轴：取消压缩段'
);
replace(
    "                    var geo = [3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128];",
    "                    var geo = [2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128];",
    '增速轴：对数刻度加 2.5k'
);

// 7b. 对数段按需：按「纯线性时超出 2k 那部分要占多少高度」动态决定
//     超出占比 <= 10% ⇒ 直接线性画到底（2000 多一点点不该为它切出 20% 的对数区）
//     超出越多，对数区越高，但最多还是 RATE_LOG_PCT（20%）
replace(
    '            rateUseLog = rateDataMax > RATE_LOGLINE;\n' +
    '            rateUseComp = rateDataMax > RATE_COMPTOP;\n' +
    '            rateLogTopH = rateUseLog ? plotH * RATE_LOG_PCT : 0;',
    '            // dc: 纯线性时 2k 以上那截要占的高度比例\n' +
    '            var dcNeed = rateDataMax > RATE_LOGLINE\n' +
    '                ? (rateDataMax - RATE_LOGLINE) / rateDataMax : 0;\n' +
    '            rateUseLog = dcNeed > 0.45;   // dc: 溢出不到一半就直接线性铺到底\n' +
    '            rateUseComp = rateDataMax > RATE_COMPTOP;\n' +
    '            rateLogTopH = rateUseLog\n' +
    '                ? plotH * Math.min(0.16, Math.max(0.06, dcNeed * 0.45)) : 0;   // dc: 对数段收紧，别把顶端拉开',
    '增速轴：对数段按需启用'
);
// 没有对数段时，线性轴直接铺到最大值（原判断看的是压缩段，压缩段已取消）
replace(
    '            var h;\n            if (!rateUseComp) {',
    '            var h;\n            if (!rateUseLog) {   // dc: 无对数段时线性到底',
    '增速轴：yAt 线性分支'
);
replace(
    '            } else if (!rateUseComp) {',
    '            } else if (!rateUseLog) {   // dc: 无对数段时线性刻度到底',
    '增速轴：刻度线性分支'
);
// 超过 2000 继续用线性时，刻度步长跟着放大，避免 0.2k 铺到 3k+ 太密
replace(
    '                var rstep = rateDataMax >= 800 ? 200 : 100;',
    '                var rstep = rateDataMax > 2200 ? 500 : (rateDataMax >= 800 ? 200 : 100);   // dc: 线性刻度步长随最大值放大',
    '增速轴：线性刻度步长'
);
// 调试：把增速纵轴的判定结果暴露出来（截图自检 / 排查纵轴问题用）
replace(
    '            rateSubH = plotH - rateLogTopH;',
    '            rateSubH = plotH - rateLogTopH; window.__dcRateAxis = { max: Math.round(rateDataMax), log: rateUseLog, logTopH: Math.round(rateLogTopH), plotH: Math.round(plotH) };   // dc: 调试',
    '增速轴：调试暴露'
);
// 右端时刻标签会跟「近一小时」那排刻度叠字：先算出右端标签宽度，紧挨着它的刻度直接跳过
replace(
    '        recentTicks.forEach(function (tk) {\n' +
    '            finalTicks.push({ t: tk.t, label: tk.label, align: tk.align, px: xAt(tk.t) });\n' +
    '        });\n' +
    '\n' +
    '        // 右端点：分界竖线已经在图上，右端点只写时刻\n' +
    '        finalTicks.push({\n' +
    '            t: t1,\n' +
    "            label: split ? ('0' + new Date(t1).getHours()).slice(-2) + ':' + ('0' + new Date(t1).getMinutes()).slice(-2)\n" +
    '                         : fmtDayTime(t1),\n' +
    '            align: \'right\',\n' +
    '            px: split ? padL + plotW : txAt(t1)\n' +
    '        });',
    '        // dc: 右端时刻标签先算出来，紧挨着它的近一小时刻度就别画了（否则叠字）\n' +
    '        var dcEdgeLabel = split\n' +
    "            ? ('0' + new Date(t1).getHours()).slice(-2) + ':' + ('0' + new Date(t1).getMinutes()).slice(-2)\n" +
    '            : fmtDayTime(t1);\n' +
    '        var dcEdgeW = ctx.measureText(dcEdgeLabel).width;\n' +
    '        recentTicks.forEach(function (tk) {\n' +
    '            var tx2 = xAt(tk.t);\n' +
    '            if ((padL + plotW) - tx2 < dcEdgeW + ctx.measureText(tk.label).width / 2 + 8) return;   // dc: 让开右端标签\n' +
    '            finalTicks.push({ t: tk.t, label: tk.label, align: tk.align, px: tx2 });\n' +
    '        });\n' +
    '\n' +
    '        // 右端点：分界竖线已经在图上，右端点只写时刻\n' +
    '        finalTicks.push({\n' +
    '            t: t1,\n' +
    '            label: dcEdgeLabel,\n' +
    '            align: \'right\',\n' +
    '            px: split ? padL + plotW : txAt(t1)\n' +
    '        });',
    'X 轴：右端标签避让'
);

// --------------------------------------------------------------- 7d. 纵轴分界：线性段连续
//     旧写法里 rateCompH === rateSubH（RATE_COMP_PCT = 1），中间那支 `v <= RATE_LOGLINE`
//     算出来恒等于 rateSubH —— 分界配得比 2000 大时，2000~分界 之间整片被压成一条水平线；
//     配得比 2000 小时又会在交界处跳一下。统一成：分界以下线性铺满 rateSubH，分界以上接对数段。
replace(
    '            } else if (v <= RATE_COMPTOP) {',
    '            } else if (false) {   // dc: 旧压缩段已取消',
    '增速轴：去掉压缩段'
);
replace(
    '                h = (v / RATE_COMPTOP) * rateCompH;',
    '                h = 0;',
    '增速轴：压缩段赋值（死代码）'
);
replace(
    '                h = rateCompH + ((v - RATE_COMPTOP) / (upV - RATE_COMPTOP)) * (upH - rateCompH);',
    '                h = (v / RATE_LOGLINE) * rateSubH;   // dc: 分界以下线性铺满，和上面的对数段首尾相接',
    '增速轴：线性段连续'
);
// 分界调到 4000 以上时 0.2k 一档会挤成一片：步长跟着分界放大
replace(
    '                var rstep = rateDataMax > 2200 ? 500 : (rateDataMax >= 800 ? 200 : 100);',
    '                var rstep = RATE_LOGLINE >= 4500 ? 1000 : (RATE_LOGLINE >= 3200 ? 500 : (RATE_LOGLINE >= 1200 ? 200 : 100));   // dc: 刻度步长按分界取，保持 6~10 档',
    '增速轴：刻度步长跟分界'
);
// 有对数段时，线性那一段原来写死每 200 一条：分界调到 3000 以上会挤出十几条刻度
replace(
    '                for (var r2 = 0; r2 <= rTop + 1e-9; r2 += 200) rateTicks.push(r2);',
    '                var dcrStep = RATE_LOGLINE >= 4500 ? 1000 : (RATE_LOGLINE >= 3200 ? 500 : (RATE_LOGLINE >= 1200 ? 200 : 100));\n' +
    '                for (var r2 = 0; r2 <= rTop + 1e-9; r2 += dcrStep) rateTicks.push(r2);',
    '增速轴：对数段线性刻度步长'
);
// 分界拉到 2500 以上时，2.5k / 3k 这些「几何刻度」就落进线性段了，会跟 0.2k 那排重复
replace(
    '                    for (var gi = 0; gi < geo.length; gi++) {',
    '                    for (var gi = 0; gi < geo.length; gi++) {\n' +
    '                        if (geo[gi] * 1000 <= RATE_LOGLINE) continue;   // dc: 分界以下归线性段',
    '增速轴：对数刻度跳过线性段'
);

// --------------------------------------------------------------- 7e. 默认视图：周榜 + 1~5 名
replace(
    "    var scopeMode = 'total';",
    "    var scopeMode = 'week';   // dc: 默认周榜",
    '默认榜单：周榜'
);
replace(
    '    var showTo = 6;',
    '    var showTo = 5;   // dc: 增速类默认展示 1~5 名',
    '默认名次上限'
);
// 右上角快捷名次按钮：去掉所有含第 6 名的组合，剩 10 个
replace(
    '        var pairs = [\n' +
    '            [1,2], [1,3], [1,4], [1,5], [1,6],\n' +
    '            [2,3], [2,4], [2,5], [2,6], [5,6],\n' +
    '            [3,4], [3,5], [3,6], [4,5], [4,6]\n' +
    '        ];',
    '        var pairs = [\n' +
    '            [1,2], [1,3], [1,4], [1,5], [2,3],\n' +
    '            [2,4], [2,5], [3,4], [3,5], [4,5]\n' +
    '        ];   // dc: 去掉含第 6 名的组合',
    '名次快捷按钮'
);

// --------------------------------------------------------------- 7c. 对外暴露视图设置钩子
// 截图/自动化需要「视图 + 榜单 + 名次范围 + 时间窗」一次设好。脚本原先把这些变量藏在
// IIFE 里，只能靠点按钮，而点按钮无法表达「时间窗」和「屏蔽记录点」。这里暴露一个函数，
// 页面侧（shim.js）和 QQ bot 截图都走它。
replace(
    '    window.wfsimStorage = storageInfo;',
    '    window.wfsimStorage = storageInfo;\n' +
    '\n' +
    '    // ★ dc: 一次性设置视图/榜单/名次范围/时间窗（截图与自动化用）\n' +
    '    //   opts = { view, scope, from, to, spanHours, useLeftMark }\n' +
    '    //   spanHours 不给 → 保持记录点（图表左界）那套默认窗口\n' +
    '    window.__dcSetView = function (opts) {\n' +
    '        opts = opts || {};\n' +
    '        var q = function (sel) { return document.querySelector(\'#\' + PANEL_ID + \' \' + sel); };\n' +
    '        if (opts.view) { var vb = q(\'[data-view="\' + opts.view + \'"]\'); if (vb) vb.click(); }\n' +
    '        if (opts.scope) { var sb = q(\'[data-scope="\' + opts.scope + \'"]\'); if (sb) sb.click(); }\n' +
    '        if (opts.from || opts.to) {\n' +
    '            var a = opts.from ? parseInt(opts.from, 10) : showFrom;\n' +
    '            var b = opts.to ? parseInt(opts.to, 10) : showTo;\n' +
    '            if (!(a > 0)) a = showFrom;\n' +
    '            if (!(b > 0)) b = showTo;\n' +
    '            a = Math.max(1, Math.min(TOP_N, a));\n' +
    '            b = Math.max(1, Math.min(TOP_N, b));\n' +
    '            if (a > b) { var tp = a; a = b; b = tp; }\n' +
    '            showFrom = a; showTo = b;\n' +
    '            var fromEl = document.getElementById(PANEL_ID + \'-from\');\n' +
    '            var toEl = document.getElementById(PANEL_ID + \'-to\');\n' +
    '            if (fromEl) fromEl.value = a;\n' +
    '            if (toEl) toEl.value = b;\n' +
    '            var fromVEl = document.getElementById(PANEL_ID + \'-fromv\');\n' +
    '            var toVEl = document.getElementById(PANEL_ID + \'-tov\');\n' +
    '            if (fromVEl) fromVEl.textContent = a;\n' +
    '            if (toVEl) toVEl.textContent = b;\n' +
    '        }\n' +
    '        // ★ 像素容差（0~40，单位 %）：rate=增速 / ratio=相对增速 / global=全站算力\n' +
    '        var pxMap = { rate: opts.ratePx, ratio: opts.ratioPx, global: opts.globalPx };\n' +
    '        for (var pk in pxMap) {\n' +
    '            if (pxMap[pk] == null || !isFinite(pxMap[pk])) continue;\n' +
    '            var pv = Math.max(0, Math.min(40, Math.round(Number(pxMap[pk]))));\n' +
    '            var pin = document.getElementById(PANEL_ID + \'-slider-\' + pk + \'-px-input\');\n' +
    '            var pvl = document.getElementById(PANEL_ID + \'-slider-\' + pk + \'-px-val\');\n' +
    '            var key = pk === \'rate\' ? \'RATE\' : (pk === \'ratio\' ? \'RATIO\' : \'GLOBAL\');\n' +
    '            if (pin) { pin.value = pv; }\n' +
    '            if (pvl) { pvl.textContent = pv; }\n' +
    '            if (key === \'RATE\') { RATE_SMOOTH_TOLERANCE_PX = pv / 100; CONFIG.RATE_SMOOTH_TOLERANCE_PX = pv / 100; }\n' +
    '            else if (key === \'RATIO\') { RATIO_SMOOTH_TOLERANCE_PX = pv / 100; CONFIG.RATIO_SMOOTH_TOLERANCE_PX = pv / 100; }\n' +
    '            else { GLOBAL_SMOOTH_TOLERANCE_PX = pv / 100; CONFIG.GLOBAL_SMOOTH_TOLERANCE_PX = pv / 100; }\n' +
    '        }\n' +
    '        var slot = leftMarkSlotNow();\n' +
    '        if (opts.spanHours > 0) {\n' +
    '            // 明确给了时间窗：按小时铺开，并临时屏蔽「记录点」那格\n' +
    '            viewSpanMs = opts.spanHours * 3600e3;\n' +
    '            viewEndT = null;\n' +
    '            followLatest = true;\n' +
    '            leftMarkTemp[slot] = null;\n' +
    '        } else if (opts.useLeftMark !== false) {\n' +
    '            // 没给时间窗：回到记录点（本机设过的那一格的时刻）\n' +
    '            delete leftMarkTemp[slot];\n' +
    '        }\n' +
    '        render(lastRenderHistory);\n' +
    '    };',
    '对外开放视图设置钩子'
);

// --------------------------------------------------------------- 7c2. 分差模式的名次范围
// __dcSetView 原来只写 showFrom/showTo（增速/积分那些视图用的），而分差视图读的是
// diffFrom/diffTo（默认 1 和 2）—— 所以机器人指定「-u 5-6」时截图永远是第 1 名 vs 第 2 名。
const diffAnchor = '            if (toVEl) toVEl.textContent = b;\n        }';
replace(
    diffAnchor,
    '            if (toVEl) toVEl.textContent = b;\n' + readPatchFragment('patch-diff.js') + '\n        }',
    '分差模式名次范围'
);

// --------------------------------------------------------------- 7d. 高亮用户（积分分布 / 区间柱）
// 这两种「分布类」视图原来只能用鼠标点柱子选中；截图/机器人要能参数化指定。
// pick 支持名次数字或名字片段（子串、忽略大小写），名次口径与增速模式一致。
// 插在 __dcSetView 里「记录点」处理之后、render 之前。
const pickAnchor = '            delete leftMarkTemp[slot];\n        }';
replace(pickAnchor, pickAnchor + '\n' + readPatchFragment('patch-pick.js'), '高亮用户');

// 分布图的名次范围（双滑块）设置器：__dcSetView 收到 range 时直接设，不用去拖滑块
replace(
    '    var globalSyncDistUI = null;',
    '    var globalSyncDistUI = null;\n    var globalSetDist = null;   // dc: 给积分分布设名次范围（__dcSetView 用）',
    '分布图名次范围：声明'
);
replace(
    '        globalSyncDistUI = syncDistUI;',
    '        globalSyncDistUI = syncDistUI;\n        globalSetDist = function (a, b) { distTouched = true; distFrom = a; distTo = b; syncDistUI(); };',
    '分布图名次范围：实现'
);

// 时间滑块那一行原来没设 id，可 pie 模式下要 display:none 的代码找的是 -scrollrow，所以一直没生效
replace(
    "        var scrollRow = document.createElement('div');",
    "        var scrollRow = document.createElement('div');\n        scrollRow.id = PANEL_ID + '-scrollrow';   // dc: 积分分布模式要隐藏时间滑块",
    '时间滑块行补 id'
);

// --------------------------------------------------------------- 9. 根路径也画图
// 油猴脚本只在 /contributors 下渲染面板。站点改成 https://dc.jiuuvd.cn/ 直接出页面后，
// 根路径不满足这个正则就只会后台采样、不画图，所以放宽成「/ 或 /contributors」。
replace(
    "    var SHOW_PANEL_HERE = /^\\/contributors/.test(location.pathname);",
    "    var SHOW_PANEL_HERE = /^\\/(?:(?:en|zh|tc|pt|es|ja|ko|ru)\\/)?(?:contributors)?\\/?$/.test(location.pathname);   // dc: 语言前缀 + 根路径也画图",
    '根路径也画图'
);

// --------------------------------------------------------------- 10. 触屏拖拽
// 脚本里时间轴选区、分布图选段、拖面板、右下角改大小，全都只监听 mousedown / mousemove /
// mouseup。触屏设备上这些事件根本不发，所以手机上「拖动时间滑块没反应」。
// 这里把单指触摸翻译成同样的鼠标事件序列，原有拖拽逻辑一行不改就能用。
replace(
    '        document.documentElement.appendChild(panel);\n' +
    '\n' +
    '        var grip = document.createElement(\'div\');',
    '        document.documentElement.appendChild(panel);\n' +
    '\n' +
    readPatchFragment('patch-touch.js') +
    '\n' +
    '        var grip = document.createElement(\'div\');',
    '触屏拖拽桥接'
);

// --------------------------------------------------------------- 11. X 轴刻度按标签宽度避让
// 窄屏（手机 390px）下「11/22 16:32」这种左端标签有 60+ 像素宽，原来的固定 40px 间距
// 会让它跟「11/24」叠字。改成按 measureText 的实际宽度算间距：宽标签自动让开，
// 宽屏（桌面）下标签本来就不挤，行为与原来一致。
replace(
    "        var finalTicks = [];\n        var lastPix2 = -999;\n\n        finalTicks.push({ t: t0, label: fmtDayTime(t0), align: 'left' });\n        lastPix2 = txAt(t0);\n\n        midTicks.forEach(function (tk) {\n            var tx = split ? lxAt(tk.t) : txAt(tk.t);\n            if (tx - lastPix2 < 40) return;\n            var rightEdge = split ? splitX : txAt(t1);\n            if (rightEdge - tx < 40) return;\n            finalTicks.push({ t: tk.t, label: tk.label, align: tk.align, px: tx });\n            lastPix2 = tx;\n        });",
    "        var finalTicks = [];\n        var lastPix2 = -999;\n\n        // dc: 下面要 measureText 算间距，先把字体设好\n        ctx.font = '10px system-ui, sans-serif';\n        var dcFirstLabel = fmtDayTime(t0);\n        finalTicks.push({ t: t0, label: dcFirstLabel, align: 'left' });\n        lastPix2 = txAt(t0) + ctx.measureText(dcFirstLabel).width + 8;\n\n        midTicks.forEach(function (tk) {\n            var tx = split ? lxAt(tk.t) : txAt(tk.t);\n            var dcHalf = ctx.measureText(tk.label).width / 2;\n            if (tx - dcHalf - lastPix2 < 8) return;\n            var rightEdge = split ? splitX : txAt(t1);\n            if (rightEdge - tx < 46) return;\n            finalTicks.push({ t: tk.t, label: tk.label, align: tk.align, px: tx });\n            lastPix2 = tx + dcHalf;\n        });",
    'X 轴刻度按标签宽度避让'
);

// --------------------------------------------------------------- 12. 加速豁免：默认所有人豁免
// 需求（2026-11-30）：豁免功能影响面偏大且不好维护，先隐藏，默认全体豁免。
replace(
    "    function isExemptId(id, rank) {\n        var cfg = loadExemptCfg();\n        if (cfg.auto && rank === 1) return true;\n        if (id == null) return false;\n        return !!cfg.ids[String(id)];\n    }",
    readPatchFragment('patch-exempt.js'),
    '默认所有人豁免'
);

// --------------------------------------------------------------- 13. 豁免窗口里两个列表固定等分
// 原来两个列表都是 flex:1 1 auto（基准=内容高度），名单一多就会把「图中用户」那栏往下挤。
// 改成 flex:1 1 0：两块永远各占一半，内容自己滚动，勾选/取消不会改变布局。
replace(
    'class="wfsim-rscroll" style="flex:1 1 auto;min-height:0;padding:0 8px 4px;"></div>',
    'class="wfsim-rscroll" style="flex:1 1 0;min-height:0;overflow-y:auto;padding:0 8px 4px;"></div>',
    '豁免名单固定高度'
);
replace(
    'class="wfsim-rscroll" style="flex:1 1 auto;min-height:0;padding:0 8px 6px;"></div>',
    'class="wfsim-rscroll" style="flex:1 1 0;min-height:0;overflow-y:auto;padding:0 8px 6px;"></div>',
    '图中用户固定高度'
);
// --------------------------------------------------------------- 14. 豁免窗口文案跟着改（功能已隐藏）
replace(
    "            countEl.textContent = '手动 ' + ids.length + ' 个' + (cfg.auto ? ' · 自动豁免榜首' : '');",
    "            countEl.textContent = '（已默认全体豁免，本名单暂不生效）';",
    '豁免计数文案'
);
replace(
    "            '在这里加入名单的人<b style=\"color:#e8eaee\">不受该上限限制</b>。' +",
    "            '现在所有人默认豁免，这条上限不再区别对待任何用户。' +",
    '豁免说明文案'
);
// --------------------------------------------------------------- 8. 面板几何改用 v2 键
// 旧键里可能是最早那版 seed 的 left:10（偏左），换键让所有人重新拿一次居中几何
replaceAll({ 'wfsim-hist-ui-v1': 'wfsim-hist-ui-v2' }, '面板几何键 v1→v2');

// 7e. 面板水平居中 + 右下角缩放两边一起动
const dcMountAnchor = '        document.documentElement.appendChild(panel);\n\n    // ★ dc: 触屏 → 鼠标事件桥接';
replace(
    dcMountAnchor,
    '        document.documentElement.appendChild(panel);\n' + readPatchFragment('patch-center.js') + '\n\n    // ★ dc: 触屏 → 鼠标事件桥接',
    '面板挂载后水平居中'
);
replace(
    '            var resizing = false, sx = 0, sy = 0, ow = 0, oh = 0;',
    '            var resizing = false, sx = 0, sy = 0, ow = 0, oh = 0, dcOx = 0;',
    '缩放记录起始左边界'
);
replace(
    '                ow = panel.offsetWidth; oh = panel.offsetHeight;',
    '                ow = panel.offsetWidth; oh = panel.offsetHeight;\n                dcOx = panel.getBoundingClientRect().left;',
    '缩放起始位置'
);
replace(
    "                panel.style.width = Math.max(380, ow + (e.clientX - sx)) + 'px';\n                panel.style.height = Math.max(240, oh + (e.clientY - sy)) + 'px';",
    readPatchFragment('patch-resize.js'),
    '缩放两边一起动'
);

// 7f. 积分分布：线性模式纵轴从 0 开始
replace(
    "        var FLOOR = useCompress ? 1000 : Math.max(1, lo * (distLogScale ? 0.85 : 1));\n        var TOP = hi * 1.12;\n        if (TOP <= FLOOR) TOP = FLOOR * 1.2;",
    "        // dc: 线性模式纵轴从 0 起（对数模式仍从最小值起）\n        var FLOOR = useCompress ? 1000 : (distLogScale ? Math.max(1, lo * 0.85) : 0);\n        var TOP = hi * 1.12;\n        if (TOP <= FLOOR) TOP = (FLOOR || 1) * 1.2;",
    '积分分布线性从 0 起'
);
// 7g. 活跃画像：细线连线 + 每人名次标签
replace(
    "        var colorMap = assignColors(tracks.map(function (t) { return t.id; }));\n        tracks.forEach(function (tr) {\n            tr.color = colorMap[tr.id] || COLOR_A[0];\n        });",
    "        var colorMap = assignColors(tracks.map(function (t) { return t.id; }));\n        tracks.forEach(function (tr) {\n            tr.color = colorMap[tr.id] || COLOR_A[0];\n        });" + '\n' + readPatchFragment('patch-act-line.js'),
    '活跃画像细线连线'
);
replace(
    "        lastPeopleList = tracks.map(function (tr) {\n            return {\n                id: tr.id, name: tr.name, rank: tr.rank,\n                color: tr.color, isRemark: tr.isRemark,\n                windowMs: tr.windowMs",
    readPatchFragment('patch-act-label.js') + '\n' + "        lastPeopleList = tracks.map(function (tr) {\n            return {\n                id: tr.id, name: tr.name, rank: tr.rank,\n                color: tr.color, isRemark: tr.isRemark,\n                windowMs: tr.windowMs",
    '活跃画像名次标签'
);
// 7h. 全 0 快照直接丢弃
replace(
    "        var nowPts = top.map(function (r) { return r.pts; });\n        var nowW = top.map(function (r) { return r.week || 0; });\n        var nowR = top.map(function (r) { return r.recent || 0; });",
    readPatchFragment('patch-zero.js') + '\n' + "        var nowPts = top.map(function (r) { return r.pts; });\n        var nowW = top.map(function (r) { return r.week || 0; });\n        var nowR = top.map(function (r) { return r.recent || 0; });",
    '全 0 快照丢弃'
);
// 7i. 身份优先跟随上游 profile（改名 / key 每日轮换都不再断线）
replace(
    "    var KEYS_KEY = 'wfsim-contrib-keys-v1';",
    "    var KEYS_KEY = 'wfsim-contrib-keys-v1';\n" +
    "    var PROFILES_KEY = 'wfsim-contrib-profiles-v1';   // dc: 上游 profile → id（改名、key 轮换都不断）",
    'profile 映射键'
);
replace(
    "    function loadKeyState(day) {",
    "    function loadProfiles() {\n" +
    "        try {\n" +
    "            var saved = JSON.parse(localStorage.getItem(PROFILES_KEY));\n" +
    "            return (saved && typeof saved === 'object') ? saved : {};\n" +
    "        } catch (e) { return {}; }\n" +
    "    }\n" +
    "    function saveProfiles(pm) {\n" +
    "        try { localStorage.setItem(PROFILES_KEY, JSON.stringify(pm)); } catch (e) {}\n" +
    "    }\n" +
    "\n" +
    "    function loadKeyState(day) {",
    'profile 映射读写'
);
replace(
    "                                recent: c.recent,\n" +
    "                                week: c.week,\n" +
    "                                key: c.key\n" +
    "                            };",
    "                                recent: c.recent,\n" +
    "                                week: c.week,\n" +
    "                                key: c.key,\n" +
    "                                profile: c.profile || null\n" +
    "                            };",
    'fetchTop 带 profile'
);
replace(
    "                                recent: c.recent || 0,\n" +
    "                                key: c.key\n" +
    "                            };",
    "                                recent: c.recent || 0,\n" +
    "                                key: c.key,\n" +
    "                                profile: c.profile || null\n" +
    "                            };",
    'fetchTopFull 带 profile'
);
replace(
    "        var ids = idsOf(top, now);\n" +
    "        if (ids) {\n" +
    "            if (last && last.i && last.t) {",
    "        var ids = idsOf(top, now);\n" +
    "        if (ids) {\n" +
    readPatchFragment('patch-profile.js') + "\n" +
    "            if (last && last.i && last.t) {",
    'profile 身份重连'
);
replace(
    "                    if (top[q] && top[q].key != null) ksU.map[String(top[q].key)] = nid;\n" +
    "                    fixed++;",
    "                    if (top[q] && top[q].key != null) ksU.map[String(top[q].key)] = nid;\n" +
    "                    if (top[q] && top[q].profile) { var pmU = loadProfiles(); pmU['p:' + top[q].profile] = nid; saveProfiles(pmU); }\n" +
    "                    fixed++;",
    '重复 id 修正时同步 profile'
);

// --------------------------------------------------------------- 18. 身份：profile 唯一，删掉跨天匹配
// 上游每条记录都带 profile（稳定的用户 id），改名、key 轮换都不变，所以「跨天靠名字/分数
// 重新匹配 id」这套已经没有必要，反而会张冠李戴（2026-12-02 那次 16↔111 互换就是它干的）。
replace(
    '    var lastNames = ["test1","test2"];',
    '    var lastNames = [];   // dc: 不再用 test1/test2 占位（名字还没到就先显示「第N名」）',
    '去掉默认名 test1/test2'
);
replace(
    '        keyState = (saved && saved.day === day && saved.map)\n' +
    '            ? { day: day, next: saved.next || 0, map: saved.map }\n' +
    '            : { day: day, next: 0, map: {} };',
    '        // dc: 匿名 key 按 UTC 日轮换：日界后 key→id 映射清空，新 key 发新 id；id 计数器跨天延续，避免撞号\n' +
    '        keyState = (saved && saved.day === day && saved.map)\n' +
    '            ? { day: day, next: saved.next || 0, map: saved.map }\n' +
    '            : { day: day, next: (saved && saved.next) || 0, map: {} };',
    'keyState 按日清空映射'
);
replace(
    '                if (thisDay !== lastDay) {\n' +
    '                    ids = reconnectIds(ids, top, last, history, now);\n' +
    '                    // ★ 把「今日 key → 接续后的旧 id」写回当日映射，后续快照沿用同一 id\n' +
    '                    rebindTodayKeys(top, ids);\n' +
    "                    console.log('[WFSim] 跨天接续匹配完成');\n" +
    '                }',
    '                if (thisDay !== lastDay) {\n' +
    '                    // dc: 跨天不再做名字/分数匹配 —— 身份由 profile 统一接续\n' +
    "                    console.log('[WFSim] 跨天：profile 接续，不再重新匹配');\n" +
    '                }',
    '删掉跨天名字/分数匹配'
);
replace(
    '    function reconnectIds(newIds, top, last, historyRef, nowRef) {',
    '    // dc: 已废弃 —— 身份改由 profile 决定，record() 不再调用（保留定义只为兼容旧引用）\n' +
    '    function reconnectIds(newIds, top, last, historyRef, nowRef) {',
    '标记 reconnectIds 为废弃'
);

// --------------------------------------------------------------- 19. 记住视图 / 榜单页签
replace(
    '    function saveUI(o) {\n' +
    '        try { localStorage.setItem(UI_KEY, JSON.stringify(o)); } catch (e) {}\n' +
    '    }',
    '    function saveUI(o) {\n' +
    '        try { localStorage.setItem(UI_KEY, JSON.stringify(o)); } catch (e) {}\n' +
    '    }\n' +
    readPatchFragment('patch-tabs-fn.js'),
    '记住视图/榜单：新增 dcSaveTabs'
);
replace(
    "                viewMode = btn.getAttribute('data-view');",
    "                viewMode = btn.getAttribute('data-view');\n" +
    '                dcSaveTabs();',
    '视图切换后记住'
);
replace(
    "                scopeMode = this.getAttribute('data-scope');",
    "                scopeMode = this.getAttribute('data-scope');\n" +
    '                dcSaveTabs();',
    '榜单切换后记住'
);
replace(
    '            buildPanel();\n' +
    '            var h = loadHistory();',
    '            buildPanel();\n' +
    readPatchFragment('patch-restore-tabs.js') + '\n' +
    '            var h = loadHistory();',
    '启动时还原视图/榜单'
);

// ---- dc 2026-12-02：配色对比 / 峰值标注 / 抽稀展示 / 可配置纵轴分界 ----
replace(
    '            for (var li = 0; li < 4; li++) {',
    '            for (var li = 0; li < 6; li++) {',
    '配色：明度 6 档'
);
replace(
    '            for (var si = 0; si < 2; si++) {',
    '            for (var si = 0; si < 3; si++) {',
    '配色：饱和 3 档'
);
replace(
    '                    var c = hslToHex(h, 60 + si * 12, 55 + li * 7);',
    '                    var c = hslToHex(h, 55 + si * 20, 44 + li * 8);   // dc: 色差加大 50%（饱和 55/75/95、明度 44~84）',
    '配色：色差加大 50%'
);
replace(
    `ctx.strokeStyle = '#e8eaee';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(padL - 3, yPeak);
            ctx.lineTo(padL + 5, yPeak);
            ctx.stroke();
            var peakTy = yPeak < padT + 6 ? padT + 6 : yPeak;
            ctx.font = 'bold 10px system-ui, sans-serif';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#4a9eff';
            ctx.fillText(peakTxt, padL - 6, peakTy);`,
    readPatchFragment('patch-peak.js'),
    '峰值标注：短线改蓝、数字上移不压纵轴'
);
replace(
    '                        if (gv >= maxV) break;',
    '                        if (gv >= maxV * 0.97) break;   // dc: 离峰值太近的刻度不画，免得和峰值标注叠在一起',
    '峰值附近不重复画刻度'
);
replace(
    '    function chooseNiceStep(ideal) {',
    readPatchFragment('patch-thin.js') + '\n\n    function chooseNiceStep(ideal) {',
    '抽稀展示 + 可配置分界（工具函数）'
);
replace(
    '        var plotW = W - padL - padR;',
    '        var plotW = W - padL - padR;\n        history = dcThinHistory(history, plotW);   // dc: 按密度抽稀展示（降低重绘负载）',
    'drawChart：按密度抽稀'
);
replace(
    `    function snapshotOnce() {
        if (fetching) return Promise.resolve(false);`,
    `    function snapshotOnce() {
        if (window.__dcServerMode) {
            // dc: 网页版的历史由服务端给，这里只补「完整榜单」（积分分布 / 区间柱 / 活跃画像要用）
            if (fetching) return Promise.resolve(false);
            fetching = true;
            return fetchTopFull().then(function (fullTop) {
                fetching = false;
                if (fullTop) lastFullLeaderboard = fullTop;
                if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory);
                return false;
            }, function () { fetching = false; return false; });
        }
        if (fetching) return Promise.resolve(false);`,
    '服务端模式：只拉完整榜单，不自己记历史'
);
replace(
    '        var RATE_LOGLINE = 2000;   // dc: 2k 以下统一线性，以上按需对数',
    '        var RATE_LOGLINE = dcGetLogLine();   // dc: 线性/对数分界（「数据 ▾」可配置，默认 2000）',
    '增速纵轴分界可配置'
);
replace(
    '            // 导入 / 导出\n',
    readPatchFragment('patch-logline-menu.js') + '\n            // 导入 / 导出\n',
    '数据菜单：纵轴分界项'
);
replace(
    '        // ---- 菜单项：导入（读取导出的 JSON，合并或覆盖本地历史）----',
    readPatchFragment('patch-logline-handler.js') + '\n\n        // ---- 菜单项：导入（读取导出的 JSON，合并或覆盖本地历史）----',
    '数据菜单：纵轴分界改值'
);
replace(
    '    window.__dcSetView = function (opts) {',
    readPatchFragment('patch-reload.js') + '\n\n    window.__dcSetView = function (opts) {',
    '服务端模式重绘入口 __dcReload'
);

// ---- 16. 分差模式：名字改成按 id 取（网页版 lastNames 数组是空的，会退化成 #id）----
replace(
    '        var infoA2 = displayNameInfo(a);',
    [
        '        function dcNameOfId(id, rank) {',
        '            var m = loadIdNames();',
        '            var nm = (id != null) ? (m[id] || m[String(id)]) : null;',
        '            if (!nm) nm = displayNameInfo(rank).name;',
        '            var rk = (id != null) ? loadRemarks()[id] : null;',
        '            return (rk && rk.text) ? { name: rk.text, isRemark: true } : { name: nm, isRemark: false };',
        '        }',
        '        var infoA2 = dcNameOfId(idA, a);'
    ].join('\n'),
    '分差标题：按 id 取名字'
);
replace(
    '        var infoB2 = displayNameInfo(b);',
    '        var infoB2 = dcNameOfId(idB, b);',
    '分差标题：按 id 取名字（B）'
);
replace(
    '                                           : { name: (lastNames[ia] || (\'#\' + anc.idA)), isRemark: false };',
    '                                           : { name: (loadIdNames()[anc.idA] || loadIdNames()[String(anc.idA)] || (\'#\' + anc.idA)), isRemark: false };',
    '分差图例：按 id 取名字（A）'
);
replace(
    '                                           : { name: (lastNames[ib] || (\'#\' + anc.idB)), isRemark: false };',
    '                                           : { name: (loadIdNames()[anc.idB] || loadIdNames()[String(anc.idB)] || (\'#\' + anc.idB)), isRemark: false };',
    '分差图例：按 id 取名字（B）'
);
replace(
    '        for (var r = 1; r <= 6; r++) {\n            var hit = scopeRankedEntry(lastE, r);\n            if (!hit) break;\n            var name = hit.name || (\'#\' + r);',
    [
        '        for (var r = 1; r <= 5; r++) {   // dc: 顶部只列前 5 名',
        '            var hit = scopeRankedEntry(lastE, r);',
        '            if (!hit) break;',
        '            var dcNmMap = loadIdNames();',
        '            var name = (hit.id != null && (dcNmMap[hit.id] || dcNmMap[String(hit.id)])) || hit.name || (\'#\' + (hit.id != null ? hit.id : r));'
    ].join('\n'),
    '分差顶部名次条：显示用户名、只到第 5 名'
);

// ---- 17. 时间轴：最近一小时只标「一小时前」和「最新时刻」两个点 ----
replace(
    [
        '        recentTicks.forEach(function (tk) {',
        '            var tx2 = xAt(tk.t);',
        '            if ((padL + plotW) - tx2 < dcEdgeW + ctx.measureText(tk.label).width / 2 + 8) return;   // dc: 让开右端标签',
        '            finalTicks.push({ t: tk.t, label: tk.label, align: tk.align, px: tx2 });',
        '        });'
    ].join('\n'),
    [
        '        // dc: 最近一小时只标两个时刻：分界点（一小时前）与最新时刻，中间不再画其他时间标记',
        '        if (split) {',
        '            var dcSplitLab = (\'0\' + new Date(splitT).getHours()).slice(-2) + \':\' + (\'0\' + new Date(splitT).getMinutes()).slice(-2);',
        '            ctx.font = \'10px system-ui, sans-serif\';',
        '            var dcSplitW = ctx.measureText(dcSplitLab).width;',
        '            if ((padL + plotW) - (splitX + 4) < dcSplitW + 52) {',
        '                // 右边放不下：把「一小时前」放到虚线左侧，别和右端最新时刻叠在一起',
        '                finalTicks.push({ t: splitT, label: dcSplitLab, align: \'right\', px: splitX - 5 });',
        '            } else {',
        '                finalTicks.push({ t: splitT, label: dcSplitLab, align: \'left\', px: splitX + 4 });',
        '            }',
        '        }'
    ].join('\n'),
    '时间轴：近一小时只留两个时刻'
);

// ---- 18. 有数据时清掉「还没有记录」这句残留（首屏空渲染留的） ----
replace(
    [
        '        var last = history[history.length - 1].p;',
        '        if (!last || !last.length) {',
        "            head.textContent = '快照为空';",
        '            return;',
        '        }',
        '',
        '        drawChart(canvas, history);'
    ].join('\n'),
    [
        '        var last = history[history.length - 1].p;',
        '        if (!last || !last.length) {',
        "            head.textContent = '快照为空';",
        '            return;',
        '        }',
        '',
        "        head.textContent = '';   // dc: 有数据了，清掉首屏空渲染留下的提示",
        '        drawChart(canvas, history);'
    ].join('\n'),
    '标题残留清理'
);

// ---- 20. 导入 / 导出互通：带上 profile 表，导入时按同一套规则重排 id ----
replace(
    "        var names = loadIdNames();\n        var today = utcDay(Date.now());",
    "        var names = loadIdNames();\n        var profiles = loadProfiles();\n        var today = utcDay(Date.now());",
    "导出：读 profiles"
);
replace(
    "            history: h,\n            names: names\n        };",
    "            history: h,\n            names: names,\n            profiles: profiles\n        };",
    "导出：payload 带 profiles"
);
replace(
    "        var out = { names: {}, keys: null };",
    "        var out = { names: {}, keys: null, profiles: {} };",
    "导入：extras 初始化 profiles"
);
replace(
    "        var ks = raw.keys || raw.keyState;",
    "        var pm = raw.profiles || raw.profileMap;\n" +
    "        if (pm && typeof pm === 'object') {\n" +
    "            for (var pk in pm) {\n" +
    "                if (!Object.prototype.hasOwnProperty.call(pm, pk)) continue;\n" +
    "                if (typeof pm[pk] === 'number') out.profiles[pk] = pm[pk];\n" +
    "            }\n" +
    "        }\n" +
    "        var ks = raw.keys || raw.keyState;",
    "导入：解析 profiles"
);
replace(
    "        var res = { names: 0, keys: 0, keysSkipped: false };",
    "        var res = { names: 0, keys: 0, profiles: 0, keysSkipped: false };",
    "导入：extras 结果带 profiles"
);
replace(
    "        if (extras.keys) {\n            var kk = Object.keys(extras.keys.map);",
    "        if (extras.profiles) {\n" +
    "            var pk2 = Object.keys(extras.profiles);\n" +
    "            if (pk2.length) {\n" +
    "                var pmL = loadProfiles();\n" +
    "                for (var pi = 0; pi < pk2.length; pi++) {\n" +
    "                    // 本地已经认领过的 profile 不覆盖（和「不改已认领的人」同一条底线）\n" +
    "                    if (typeof pmL[pk2[pi]] === 'number') continue;\n" +
    "                    pmL[pk2[pi]] = extras.profiles[pk2[pi]];\n" +
    "                    res.profiles++;\n" +
    "                }\n" +
    "                if (res.profiles) saveProfiles(pmL);\n" +
    "            }\n" +
    "        }\n\n" +
    "        if (extras.keys) {\n            var kk = Object.keys(extras.keys.map);",
    "导入：合并 profiles"
);
replace(
    "    function applyImport(list, mode, extras) {\n        var base = (mode === 'replace') ? [] : (loadHistory() || []);",
    "    function applyImport(list, mode, extras) {\n        var base = (mode === 'replace') ? [] : (loadHistory() || []);\n" +
    "        // ★ dc: 两边的 id 各自分配，合并前先对齐（规则同服务端 planImportIdRemap）\n" +
    "        (function () {\n" +
    "            if (mode === 'replace' || !base.length) return;\n" +
    "            var srcNames = (extras && extras.names) || {};\n" +
    "            var localNames = loadIdNames() || {};\n" +
    "            var used = {}, bi, bk, k2;\n" +
    "            for (bi = 0; bi < base.length; bi++) {\n" +
    "                var bIds = base[bi].i;\n" +
    "                if (!bIds) continue;\n" +
    "                for (bk = 0; bk < bIds.length; bk++) used[bIds[bk]] = 1;\n" +
    "            }\n" +
    "            var byName = {}, nid;\n" +
    "            for (nid in localNames) {\n" +
    "                if (!Object.prototype.hasOwnProperty.call(localNames, nid)) continue;\n" +
    "                var ln = localNames[nid];\n" +
    "                if (!ln || /^匿名/.test(ln)) continue;\n" +
    "                ln = String(ln).trim();\n" +
    "                if (!ln) continue;\n" +
    "                if (!byName[ln]) byName[ln] = [];\n" +
    "                byName[ln].push(Number(nid));\n" +
    "            }\n" +
    "            var remap = {}, moved = 0, ksR = null, nextId = -1;\n" +
    "            for (var li = 0; li < list.length; li++) {\n" +
    "                var ids = list[li].i;\n" +
    "                if (!ids) continue;\n" +
    "                for (k2 = 0; k2 < ids.length; k2++) {\n" +
    "                    var id = ids[k2];\n" +
    "                    if (remap[id] != null) { ids[k2] = remap[id]; continue; }\n" +
    "                    var nm2 = srcNames[id];\n" +
    "                    var cand = (nm2 && !/^匿名/.test(nm2)) ? (byName[String(nm2).trim()] || []) : [];\n" +
    "                    if (cand.length === 1 && cand[0] !== id) { remap[id] = cand[0]; ids[k2] = cand[0]; moved++; continue; }\n" +
    "                    if (!used[id]) continue;\n" +
    "                    var cur = localNames[id];\n" +
    "                    if (cur && nm2 && cur === nm2) continue;\n" +
    "                    if (!ksR) { ksR = loadKeyState(utcDay(Date.now())); nextId = ksR.next; }\n" +
    "                    remap[id] = nextId; ids[k2] = nextId; nextId++; moved++;\n" +
    "                }\n" +
    "            }\n" +
    "            if (ksR) { ksR.next = Math.max(ksR.next, nextId); saveKeyState(); }\n" +
    "            if (moved) console.log('[WFSim] 导入时重排 id ' + moved + ' 个（避免撞号）');\n" +
    "        })();",
    "导入：id 重排"
);

// ---- 21. 榜单按钮按 scopeMode 点亮（面板重建 / 油猴脚本里也不会错亮成总榜） ----
replace(
    "        Array.prototype.forEach.call(viewBtns, function (b) {\n" +
    "            b.classList.toggle('on', b.getAttribute('data-view') === viewMode);\n" +
    "        });",
    "        Array.prototype.forEach.call(viewBtns, function (b) {\n" +
    "            b.classList.toggle('on', b.getAttribute('data-view') === viewMode);\n" +
    "        });\n" +
    "        // ★ dc: 榜单按钮原来只在「点击」时才点亮，HTML 里写死总榜亮 —— 面板重建（关掉再打开）\n" +
    "        //   或油猴脚本环境里就会变成「数据是周榜、亮着总榜」。这里按当前 scopeMode 点一次。\n" +
    "        Array.prototype.forEach.call(scopeBtns, function (b) {\n" +
    "            b.classList.toggle('on', b.getAttribute('data-scope') === scopeMode);\n" +
    "        });",
    "榜单按钮初始点亮"
);

// ---- 22. 窄屏左右留白收紧（手机上绘图区两边空白太大） ----
replace(
    "        var padL = 52, padR = 20, padB = 22;",
    "        // ★ dc: 窄屏（手机）把左右留白收紧，绘图区尽量铺满，别浪费横向空间\n" +
    "        var dcNarrow = W < 600;\n" +
    "        var padL = dcNarrow ? 30 : 52, padR = dcNarrow ? 6 : 20, padB = 22;",
    "窄屏左右留白"
);

// ---- 23. 备注通用化：实名也能备注 / 名字不带匿名尾巴 / 菜单按钮不显示人数 ----
replace(
    "数据 ▾<span id=\"' + PANEL_ID + '-remarkn\" style=\"color:#8b93a3\">(0)</span></div>",
    "数据 ▾</div>",
    "备注：菜单按钮去掉人数"
);
replace(
    "cursor:pointer;color:#a6adbb;white-space:nowrap;user-select:none;\">匿名备注…</div>",
    "cursor:pointer;color:#a6adbb;white-space:nowrap;user-select:none;\">备注…</div>",
    "备注：菜单项改名"
);
replace(
    "if (nEl) nEl.textContent = rows.length;",
    "if (nEl) nEl.textContent = '';   // dc: 菜单按钮上不再显示匿名人数",
    "备注：不再写人数"
);
replace(
    "var nm = lastNames[k] || '';",
    "var dcIdsMap = loadIdNames();\n                var nm = dcIdsMap[lastSnap.i[k]] || dcIdsMap[String(lastSnap.i[k])] || lastNames[k] || '';",
    "备注：名字优先取服务端 id→名字"
);
replace(
    "if (!isAnonName(nm)) continue;   // 只列匿名用户",
    "// dc: 不再只列匿名用户 —— 实名用户也能加备注",
    "备注：实名用户也列出"
);
replace(
    "rows.push({ k: k, id: lastSnap.i[k], name: nm, r: remarks[lastSnap.i[k]] });",
    "rows.push({ k: k, id: lastSnap.i[k], name: isAnonName(nm) ? '匿名' : nm, r: remarks[lastSnap.i[k]] });",
    "备注：匿名不再带 key 尾巴"
);
replace(
    "<span style=\"color:#e8eaee;font-weight:600;\">匿名备注</span>",
    "><span style=\"color:#e8eaee;font-weight:600;\">备注</span>",
    "备注：窗口标题改名"
);
replace(
    "备注会覆盖图表里的匿名名并自动跟随该用户",
    "备注会覆盖图表里的名字并自动跟随该用户",
    "备注：底部说明文案"
);
replace(
    "前 20 名里没有匿名用户",
    "前 20 名里没有用户",
    "备注：空列表文案"
);
replace(
    "        var padT = (viewMode === 'pie' || viewMode === 'bars') ? 46 : (viewMode === 'global' ? 6 : (viewMode === 'activity' ? 24 : 16));",
    "        var padT = (viewMode === 'pie' || viewMode === 'bars') ? 46 : (viewMode === 'global' ? 6 : (viewMode === 'activity' ? 24 : 16));\n        if (viewMode === 'rate') padT += 14;   // dc: 顶部留一条给峰值数字",
    "峰值：增速图顶部留白"
);

// ---- 24. 用户备注：改名 / 匿名保留后缀 / 按当前榜单名次排序 ----
replace(
    "            for (var k = 0; k < lastSnap.i.length && k < 20 && k < lastSnap.p.length; k++) {\n                var dcIdsMap = loadIdNames();\n                var nm = dcIdsMap[lastSnap.i[k]] || dcIdsMap[String(lastSnap.i[k])] || lastNames[k] || '';\n                // dc: 不再只列匿名用户 —— 实名用户也能加备注\n                rows.push({ k: k, id: lastSnap.i[k], name: isAnonName(nm) ? '匿名' : nm, r: remarks[lastSnap.i[k]] });\n            }",
    "            var dcIdsMap = loadIdNames();\n            // dc: 按「当前榜单」（周榜 / 月榜 / 总榜）的名次排 1..20 —— 榜单里排在前面的优先展示\n            for (var r = 1; r <= 20; r++) {\n                var hit = scopeRankedEntry(lastSnap, r);\n                if (!hit || hit.id == null) break;\n                var nm = dcIdsMap[hit.id] || dcIdsMap[String(hit.id)] || hit.name || lastNames[r - 1] || '';\n                rows.push({ k: r - 1, id: hit.id, name: nm, r: remarks[hit.id] });\n            }",
    "用户备注：按当前榜单名次排序、匿名保留后缀"
);
replace(
    "user-select:none;\">备注…</div>",
    "user-select:none;\">用户备注…</div>",
    "用户备注：菜单项改名"
);
replace(
    "<span style=\"color:#e8eaee;font-weight:600;\">备注</span>",
    "<span style=\"color:#e8eaee;font-weight:600;\">用户备注</span>",
    "用户备注：窗口标题改名"
);
replace(
    "前 20 名里没有用户",
    "当前榜单前 20 名里没有用户",
    "用户备注：空列表文案"
);
replace(
    "title=\"数据菜单：匿名备注 / 绕缓存 / 加速豁免 / 导出\"",
    "title=\"数据菜单：用户备注 / 绕缓存 / 加速豁免 / 导出\"",
    "用户备注：菜单按钮 title"
);

// ---- 25. 网页版不采样时补齐 lastNames / 快捷名次按钮同步点亮 ----
replace(
    "    function render(history) {\n        lastRenderHistory = history || [];",
    "    function render(history) {\n        lastRenderHistory = history || [];\n        // dc: 网页版不自己采样，lastNames 永远是空的 —— 用服务端下发的 id→名字回填，\n        //     否则相对增速 / 区间柱 / 活跃画像 的图例和统计带里只有 #id，没有用户名。\n        (function () {\n            var dcN = loadIdNames();\n            var dcAny = false;\n            for (var dcQ in dcN) { dcAny = true; break; }\n            if (!dcAny) return;\n            var dcE = (history && history.length) ? history[history.length - 1] : null;\n            if (!dcE || !dcE.i) return;\n            lastNames = dcE.i.map(function (id) {\n                var v = (id == null) ? null : (dcN[id] || dcN[String(id)]);\n                return v || '';\n            });\n        })();",
    "名字回填：render 里补 lastNames"
);
replace(
    "                updateSliderVisibility();",
    "                updateSliderVisibility();\n                syncTriHighlight();   // dc: 切模式后按钮组要立刻反映当前选区",
    "快捷名次按钮：切模式后同步点亮"
);
replace(
    "                // ★ 换榜单 = 换「左界」存档格，按钮要立刻反映新格的状态\n                refreshDefLeftBtn();",
    "                // ★ 换榜单 = 换「左界」存档格，按钮要立刻反映新格的状态\n                refreshDefLeftBtn();\n                syncTriHighlight();   // dc: 换榜单后按钮组同步",
    "快捷名次按钮：换榜单后同步点亮"
);

// ---- 26. 窄屏纵轴：整条轴统一斜排（桌面端保持水平） ----
replace(
    "        var padL = dcNarrow ? 30 : 52, padR = dcNarrow ? 6 : 20, padB = 22;",
    "        var padL = dcNarrow ? 38 : 52, padR = dcNarrow ? 6 : 20, padB = 22;",
    "纵轴：窄屏左留白略放宽给斜标签"
);
replace(
    "            ctx.fillText(labels[ti], padL - 6, y);",
    "            var labTxt = labels[ti];\n" +
    "            // ★ dc: 桌面端（padL=52）始终水平；手机端只要这条轴出现 4 字以上标签，\n" +
    "            //   整条轴全部斜排，避免长短标签混排时基线/间距不齐。\n" +
    "            var dcTiltAll = (padL < 45) && labels.some(function (s) { return s.length >= 4; });\n" +
    "            if (dcTiltAll) {\n" +
    "                ctx.save();\n" +
    "                ctx.translate(padL - 4, y);\n" +
    "                ctx.rotate(-Math.PI / 4);\n" +
    "                ctx.font = '9px system-ui, sans-serif';\n" +
    "                ctx.textAlign = 'right';\n" +
    "                ctx.textBaseline = 'top';\n" +
    "                ctx.fillText(labTxt, 0, 0);\n" +
    "                ctx.restore();\n" +
    "            } else {\n" +
    "                ctx.fillText(labTxt, padL - 6, y);\n" +
    "            }",
    "纵轴：手机端整轴统一斜排"
);

// ---- 27. 增速：2000/分钟上限只过滤「孤立」补分尖峰，连续高速（总榜第二 4000+/分）保留 ----
replace(
    "    RATE_STEP_CAP_PER_MIN: 2000,  // 除榜一外，单段每分钟增量上限；超过即判为补分/错配，不画",
    "    RATE_STEP_CAP_PER_MIN: 2000,  // 非榜一「孤立」单段每分钟增量上限；邻段也高速时视为真实持续增速，保留",
    "增速：上限含义改为只挡孤立尖峰"
);
replace(
    "                var badStep = new Array(arr.length).fill(false);\n" +
    "                for (var q = 1; q < arr.length; q++) {\n" +
    "                    if (arr[q].v == null || arr[q - 1].v == null) continue;\n" +
    "                    var dtq = (arr[q].t - arr[q - 1].t) / 60000;\n" +
    "                    if (!(dtq > 0)) continue;\n" +
    "                    var perMin = (arr[q].v - arr[q - 1].v) / dtq;\n" +
    "                    if (perMin < 0) badStep[q] = true;                       // 清榜/回退\n" +
    "                    else if (!isTop1 && perMin > STEP_CAP) badStep[q] = true; // 补分/错配\n" +
    "                }",
    "                // ★ dc: 先算出每段速率；2000/分钟上限只用来识别「孤立」补分尖峰。\n" +
    "                //   连续多段都超过上限 = 真实持续高速（总榜第二确实能长时间跑 4000+/分），\n" +
    "                //   旧逻辑一律丢弃，曲线就只剩 100 多的低速段。\n" +
    "                var perMinArr = new Array(arr.length);\n" +
    "                for (var q0 = 1; q0 < arr.length; q0++) {\n" +
    "                    if (arr[q0].v == null || arr[q0 - 1].v == null) continue;\n" +
    "                    var dtq0 = (arr[q0].t - arr[q0 - 1].t) / 60000;\n" +
    "                    if (!(dtq0 > 0)) continue;\n" +
    "                    perMinArr[q0] = (arr[q0].v - arr[q0 - 1].v) / dtq0;\n" +
    "                }\n" +
    "                var badStep = new Array(arr.length).fill(false);\n" +
    "                for (var q = 1; q < arr.length; q++) {\n" +
    "                    var perMin = perMinArr[q];\n" +
    "                    if (perMin == null) continue;\n" +
    "                    if (perMin < 0) { badStep[q] = true; continue; }        // 清榜/回退\n" +
    "                    if (isTop1 || perMin <= STEP_CAP) continue;\n" +
    "                    // 邻段速率（前后各 3 段，约 ±30 分钟）——用中位数比较，避免被尖峰本身带偏\n" +
    "                    var nbRates = [];\n" +
    "                    for (var qn = Math.max(1, q - 3); qn <= Math.min(arr.length - 1, q + 3); qn++) {\n" +
    "                        if (qn === q) continue;\n" +
    "                        if (perMinArr[qn] != null && perMinArr[qn] > 0) nbRates.push(perMinArr[qn]);\n" +
    "                    }\n" +
    "                    nbRates.sort(function (a, b) { return a - b; });\n" +
    "                    var nbMed = nbRates.length ? nbRates[Math.floor(nbRates.length / 2)] : 0;\n" +
    "                    // 只比邻段高 3 倍以内的，视为同一段持续行情；远高于邻段且邻段很低才是补分\n" +
    "                    if (perMin > Math.max(nbMed * 3, STEP_CAP)) badStep[q] = true;\n" +
    "                }",
    "增速：孤立尖峰判定"
);
replace(
    "                    if (!isTop1 && rs > STEP_CAP) continue;                          // 非豁免超上限",
    "                    if (badStep[qs]) continue;                                        // 只跳过孤立补分/错配尖峰",
    "增速：平滑样本不再一刀切"
);
replace(
    "                        if (out[i] != null && !isTop1 && out[i] > STEP_CAP) out[i] = null;",
    "                        // 孤立尖峰已由 badStep 剔除；连续高速保留（方便看出 4000+/分的行情）",
    "增速：最近 1 小时不再按上限清零"
);
replace(
    "                    if (out[i] != null && medRate > 0 && out[i] > Math.max(10 * medRate, 5000)) out[i] = null;",
    "                    // ★ dc: 孤立尖峰已由 badStep 剔除；不再按中位增速倍数砍持续高速，避免 4000+/分被抹掉",
    "增速：不再按中位倍数砍持续高速"
);
replace(
    "            var STEP_CAP = CONFIG.RATE_STEP_CAP_PER_MIN || 2000;   // 除榜一外，每分钟最多涨这么多",
    "            var STEP_CAP = CONFIG.RATE_STEP_CAP_PER_MIN || 2000;   // 非榜一「孤立」单段上限；连续高速保留",
    "增速：STEP_CAP 注释同步"
);

// --------------------------------------------------------------- 29. 引擎更新标记
// 服务端 /api/engine-events 汇总 wfsim release.json + simfleet native release 的发布时间。
replace("    var trackIdentity = true;", "    var trackIdentity = true;\n\n    // dc: 计算引擎更新标记（服务端 /api/engine-events 下发）\n    var engineEvents = [];\n    var engineInfo = null;", "引擎更新：状态变量");
replace("    // ---------- 画图主入口 ----------", "    // ---------- 画图主入口 ----------\n    // dc: 拉服务端汇总的引擎事件；失败就静默，不影响主图\n    function loadEngineEvents() {\n        try {\n            fetch('/api/engine-events', { cache: 'no-store' }).then(function (r) {\n                if (!r.ok) throw new Error('HTTP ' + r.status);\n                return r.json();\n            }).then(function (j) {\n                if (!j || !j.ok) return;\n                engineEvents = Array.isArray(j.events) ? j.events : [];\n                engineInfo = j.info || null;\n                if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory);\n            }).catch(function () { /* 服务端未启用该接口时保持无标记 */ });\n        } catch (e) { /* ignore */ }\n    }\n\n    // dc: 引擎更新竖线。橙虚线=上游已切但 native 未就绪（正在回退），蓝点线=native release 已发布。\n    function drawEngineMarks(ctx, padL, padT, plotW, plotH, xAt, t0, t1) {\n        if (!engineEvents || !engineEvents.length) return;\n        var lastLabelX = -999;\n        for (var i = 0; i < engineEvents.length; i++) {\n            var ev = engineEvents[i];\n            var tt = Number(ev && ev.t);\n            if (!isFinite(tt) || tt < t0 || tt > t1) continue;\n            var x = xAt(tt);\n            if (!isFinite(x) || x < padL - 1 || x > padL + plotW + 1) continue;\n            var native = ev.kind === 'native';\n            var color = native ? 'rgba(80,170,220,0.78)' : 'rgba(224,164,58,0.88)';\n            ctx.save();\n            ctx.strokeStyle = color;\n            ctx.lineWidth = 1;\n            ctx.setLineDash(native ? [2, 3] : [5, 3]);\n            ctx.beginPath();\n            ctx.moveTo(x, padT + 3);\n            ctx.lineTo(x, padT + plotH - 2);\n            ctx.stroke();\n            ctx.setLineDash([]);\n            ctx.fillStyle = color;\n            ctx.beginPath();\n            ctx.moveTo(x - 3, padT);\n            ctx.lineTo(x + 3, padT);\n            ctx.lineTo(x, padT + 5);\n            ctx.fill();\n            // 事件太密时只画线不写标签，避免糊成一团\n            if (x - lastLabelX > 58) {\n                ctx.save();\n                ctx.translate(x + 4, padT + 8);\n                ctx.rotate(Math.PI / 2);\n                ctx.font = '8px system-ui, sans-serif';\n                ctx.textAlign = 'left';\n                ctx.textBaseline = 'middle';\n                ctx.fillText(native ? 'native' : '上游', 0, 0);\n                ctx.restore();\n                lastLabelX = x;\n            }\n            ctx.restore();\n        }\n    }", "引擎更新：拉取与竖线函数");
replace("            drawRankChart(ctx, history, padL, padR, padT, padB, plotW, plotH, W, H, xAt);\n            drawXAxis(ctx, history, padL, padT, padB, plotW, plotH, W, H, xAt, viewT0, viewT1, xAxisOpts);\n        }\n        renderStatsPanel();", "            drawRankChart(ctx, history, padL, padR, padT, padB, plotW, plotH, W, H, xAt);\n            drawXAxis(ctx, history, padL, padT, padB, plotW, plotH, W, H, xAt, viewT0, viewT1, xAxisOpts);\n        }\n        if (viewMode === 'rate' || viewMode === 'ratio' || viewMode === 'global') {\n            drawEngineMarks(ctx, padL, padT, plotW, plotH, xAt, viewT0, viewT1);\n        }\n        renderStatsPanel();", "引擎更新：三张图叠加竖线");
replace("    console.log('%c[WFSim] 数据导出：wfsimExportRatio() 相对增速 CSV；wfsimExportHistory() 原始快照 JSON；wfsimHistory() 历史数组；wfsimStorage() 查看存储占用',\n        'color:#4a9eff');\n\n    var rz;", "    console.log('%c[WFSim] 数据导出：wfsimExportRatio() 相对增速 CSV；wfsimExportHistory() 原始快照 JSON；wfsimHistory() 历史数组；wfsimStorage() 查看存储占用',\n        'color:#4a9eff');\n\n    // dc: 引擎更新事件（服务端每 5 分钟检查一次；这里 10 分钟拉一次足够）\n    setTimeout(loadEngineEvents, 1500);\n    setInterval(loadEngineEvents, 10 * 60e3);\n\n    var rz;", "引擎更新：定时拉取");

replace("    function drawChart(canvas, history) {", "    // dc: 底部状态短文案（native 是否就绪）\n    function engineStatusText() {\n        if (!engineInfo) return \"\";\n        var up = engineInfo.upstream ? String(engineInfo.upstream.engine || \"\").slice(0, 4) : \"\";\n        var nat = engineInfo.native ? String(engineInfo.native.engine || \"\").slice(0, 4) : \"\";\n        if (engineInfo.fallback) return \"引擎 上游\" + up + \" · native 未就绪\";\n        if (nat) return \"引擎 \" + nat + \" · native 就绪\";\n        return up ? \"引擎 上游\" + up : \"\";\n    }\n    function drawChart(canvas, history) {", "引擎更新：状态文案");
replace("        cnt.textContent = history.length + '次快照';", "        var dcEngineState = engineStatusText();\n        cnt.textContent = history.length + '次快照' + (dcEngineState ? ' · ' + dcEngineState : '');", "引擎更新：底部状态");

replace("    setTimeout(loadEngineEvents, 1500);\n    setInterval(loadEngineEvents, 10 * 60e3);", "    setTimeout(loadEngineEvents, 1500);\n    setInterval(loadEngineEvents, 10 * 60e3);" + "\n\n" + readPatchFragment("engine-modes.frag.js"), "引擎更新：展示模式");

// --------------------------------------------------------------- 30. 匿名记录：只保留当前 UTC 日
// 隐私口径（2026-12-20）：匿名用户按 UTC 日轮换 key，不跨日拼接、不跨日找回；
// 图像上匿名用户最多只显示当前 UTC 日（旧版跨天合并过的匿名 id 也只画当日点）。
replace(
    "var followLatest = true;         // 新快照是否自动贴右",
    "var followLatest = true;         // 新快照是否自动贴右\n" +
    "var dcUtcDayView = false;        // dc: 「查看当前UTC日」视图（时间轴固定为当前 UTC 日）",
    "UTC日视图：状态变量"
);
replace(
`            // 绑定的 id 消失：按分数连续性重新匹配
            var elapsedMin = r.lastT ? Math.max(0, (now - r.lastT) / 60000) : 0;`,
`            // 绑定的 id 消失：按分数连续性重新匹配
            // dc: 匿名用户不跨 UTC 日找回（隐私口径：匿名记录只在当日内有效）
            if (r.lastT && utcDay(r.lastT) !== utcDay(now) && (r.named === false || isAnonName(r.name))) {
                r.lost = true;
                continue;
            }
            var elapsedMin = r.lastT ? Math.max(0, (now - r.lastT) / 60000) : 0;`,
    "匿名备注不跨日重匹配"
);
replace(
`    function drawChart(canvas, history) {`,
`    // dc: 匿名用户图像最多只保留当前 UTC 日：旧版跨天合并过的匿名 id 可能有更早的点，
    //     渲染前把非当前 UTC 日的匿名点置空（返回浅拷贝，不改动 lastRenderHistory）。
    function dcFilterAnonHistory(history) {
        if (!history || !history.length) return history;
        var today = utcDay(Date.now());
        var names = {};
        try {
            var savedNames = loadIdNames() || {};
            for (var sid in savedNames) names[sid] = savedNames[sid];
        } catch (e) {}
        var last = history[history.length - 1];
        if (last && last.i) {
            for (var k = 0; k < last.i.length && k < lastNames.length; k++) {
                if (lastNames[k]) names[last.i[k]] = lastNames[k];
            }
        }
        var anonCache = {};
        function isAnonId(id) {
            if (anonCache[id] != null) return anonCache[id];
            return (anonCache[id] = isAnonName(names[id] || ''));
        }
        var changed = false;
        var out = new Array(history.length);
        for (var n = 0; n < history.length; n++) {
            var e = history[n];
            if (!e || !Array.isArray(e.i) || utcDay(e.t) === today) { out[n] = e; continue; }
            var copy = null;
            for (var j = 0; j < e.i.length; j++) {
                var id = e.i[j];
                if (id == null || !isAnonId(id)) continue;
                if (!copy) {
                    copy = {};
                    for (var f in e) copy[f] = e[f];
                    if (Array.isArray(e.p)) copy.p = e.p.slice();
                    if (Array.isArray(e.w)) copy.w = e.w.slice();
                    if (Array.isArray(e.r)) copy.r = e.r.slice();
                }
                if (copy.p && j < copy.p.length) copy.p[j] = null;
                if (copy.w && j < copy.w.length) copy.w[j] = null;
                if (copy.r && j < copy.r.length) copy.r[j] = null;
            }
            if (copy) changed = true;
            out[n] = copy || e;
        }
        return changed ? out : history;
    }

    function drawChart(canvas, history) {`,
    "匿名历史按当前UTC日过滤：函数"
);
replace(
    "        history = dcThinHistory(history, plotW);   // dc: 按密度抽稀展示（降低重绘负载）",
    "        history = dcThinHistory(history, plotW);   // dc: 按密度抽稀展示（降低重绘负载）\n" +
    "        history = dcFilterAnonHistory(history);    // dc: 匿名用户只画当前 UTC 日",
    "匿名历史按当前UTC日过滤：调用"
);
replace(
`        if (followLatest) {
            vT1 = tMax;
        } else {
            if (vT1 > tMax) vT1 = tMax;   // 不能超出最新
            if (vT1 < vT0 + 60e3) vT1 = vT0 + 60e3; // 至少 1 分钟
        }`,
`        if (followLatest) {
            vT1 = tMax;
        } else {
            if (vT1 > tMax) vT1 = tMax;   // 不能超出最新
            if (vT1 < vT0 + 60e3) vT1 = vT0 + 60e3; // 至少 1 分钟
        }

        // dc: 「查看当前UTC日」视图：固定为当前 UTC 日的 24 小时窗口（本地 08:00 至次日 08:00）
        if (dcUtcDayView && viewMode !== 'bars' && viewMode !== 'pie') {
            var dcTodayStart = Math.floor(Date.now() / 86400000) * 86400000;
            vT0 = dcTodayStart;
            vT1 = dcTodayStart + 86400000;
            viewSpanMs = 86400000;
        }`,
    "UTC日视图：窗口计算"
);
replace(
`        leftMarkT = null;
        if (viewMode !== 'bars' && viewMode !== 'pie') {
            var lmSlot = leftMarkSlotNow();`,
`        leftMarkT = null;
        if (!dcUtcDayView && viewMode !== 'bars' && viewMode !== 'pie') {
            var lmSlot = leftMarkSlotNow();`,
    "UTC日视图：跳过记录点覆盖"
);
replace(
`        var total = tMax - tMin;
        if (total <= 0) return;

        var RECENT_SPAN = 3 * 86400e3;`,
`        var total = tMax - tMin;
        if (total <= 0) return;

        dcUtcDayView = false;   // dc: 手动拖动时间轴即退出「查看当前UTC日」视图

        var RECENT_SPAN = 3 * 86400e3;`,
    "UTC日视图：拖动即退出"
);
replace(
`        tools.appendChild(defLeftBtnObj);
        // 交给 IIFE 级的 refreshDefLeftBtn 接管（按钮本身也挂在那边的变量上）
        defLeftBtn = defLeftBtnObj;
        refreshDefLeftBtn();`,
`        tools.appendChild(defLeftBtnObj);
        // 交给 IIFE 级的 refreshDefLeftBtn 接管（按钮本身也挂在那边的变量上）
        defLeftBtn = defLeftBtnObj;
        refreshDefLeftBtn();

        // dc: 「查看当前UTC日」按钮，放在记录点按钮右侧（眼睛图标）
        var defUtcDayBtnObj = mkBtn('', '查看当前UTC日', function () {
            if (viewMode === 'bars' || viewMode === 'pie') { presetToast('该模式不使用时间轴'); return; }
            var h = lastRenderHistory || [];
            if (!h.length) { presetToast('还没有数据'); return; }
            var tMax = h[h.length - 1].t;
            var todayStart = Math.floor(Date.now() / 86400000) * 86400000;
            if (tMax < todayStart) { presetToast('当前 UTC 日还没有数据'); return; }
            dcUtcDayView = true;
            followLatest = true;
            viewEndT = null;
            viewSpanMs = 86400000;
            refreshDefLeftBtn();
            presetToast('时间轴已切到当前 UTC 日');
            render(lastRenderHistory);
        });
        defUtcDayBtnObj.style.flex = '0 0 auto';
        defUtcDayBtnObj.style.display = 'inline-flex';
        defUtcDayBtnObj.style.alignItems = 'center';
        defUtcDayBtnObj.style.justifyContent = 'center';
        defUtcDayBtnObj.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block;pointer-events:none"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
        defUtcDayBtnObj.setAttribute('aria-label', '查看当前UTC日');
        tools.appendChild(defUtcDayBtnObj);
        defUtcDayBtn = defUtcDayBtnObj;
        refreshDefLeftBtn();`,
    "UTC日视图：按钮"
);
replace(
`    var defLeftBtn;
    var defLeftBtnOnClick;`,
`    var defLeftBtn;
    var defLeftBtnOnClick;
    var defUtcDayBtn;`,
    "UTC日视图：按钮声明"
);
replace(
`                '再按一次覆盖，右键取消。区间柱、积分分布不受影响。';
        }
    }`,
`                '再按一次覆盖，右键取消。区间柱、积分分布不受影响。';
        }
        if (defUtcDayBtn) {
            var utcable = tickable;
            var dayActive = !!dcUtcDayView && utcable;
            defUtcDayBtn.style.color = utcable ? (dayActive ? '#e8eaee' : '#a6adbb') : '#5c5546';
            defUtcDayBtn.style.borderColor = dayActive ? '#4a9eff' : '#2c323d';
            defUtcDayBtn.title = utcable
                ? '查看当前UTC日：时间轴固定为当前 UTC 日（本地 08:00 至次日 08:00）。\\n' +
                  '新一天的数据会覆盖前一天同位置的数据，并在最新数据末尾画一条竖线。\\n' +
                  '匿名用户只保留当日的记录，跨天后不再显示前一天的数据。\\n' +
                  '拖动时间轴或点记录点会退出这个视图。'
                : '区间柱/积分分布模式不使用时间轴。';
        }
    }`,
    "UTC日视图：按钮状态"
);
replace(
`            setLeftMark(viewMode, scopeMode, t);
            leftMarkClearedTab = null;`,
`            dcUtcDayView = false;
            setLeftMark(viewMode, scopeMode, t);
            leftMarkClearedTab = null;`,
    "UTC日视图：记录点退出"
);
replace(
`            if (loadLeftMark(viewMode, scopeMode) == null) return;
            clearLeftMark(viewMode, scopeMode);`,
`            if (loadLeftMark(viewMode, scopeMode) == null) return;
            dcUtcDayView = false;
            clearLeftMark(viewMode, scopeMode);`,
    "UTC日视图：取消记录点退出"
);


// ---- 31. 名字显示：匿名一律「匿名」、不出现 #id、加载表随 localStorage 刷新 ----
replace(
`    var NAMES_KEY = 'wfsim-contrib-names-v1';
    var idNameMap = null;

    function loadIdNames() {
        if (idNameMap) return idNameMap;
        try { idNameMap = JSON.parse(localStorage.getItem(NAMES_KEY)) || {}; } catch (e) { idNameMap = {}; }
        return idNameMap;
    }`,
`    var NAMES_KEY = 'wfsim-contrib-names-v1';
    var idNameMap = null;
    var idNamesRaw = null;

    // dc: 匿名用户一律只显示「匿名」两个字（去掉 _xxxx 尾巴）；其它名字保留
    function dcShowName(n) {
        if (n == null) return '';
        var s = String(n).trim();
        if (!s) return '';
        if (s === '匿名' || s.indexOf('匿名') === 0) return '匿名';
        return s;
    }
    // dc: 统一显示名解析：传入名 → id→名字表 → 「匿名」，绝不回落成 #id
    function dcNameForId(id, name) {
        var nm = dcShowName(name);
        if (nm) return nm;
        if (id != null) {
            var m = loadIdNames();
            nm = dcShowName(m[id] != null ? m[id] : m[String(id)]);
            if (nm) return nm;
        }
        return '匿名';
    }

    function loadIdNames() {
        var raw = null;
        try { raw = localStorage.getItem(NAMES_KEY); } catch (e) { raw = null; }
        if (idNameMap && raw === idNamesRaw) return idNameMap;
        try { idNameMap = raw ? (JSON.parse(raw) || {}) : {}; } catch (e) { idNameMap = {}; }
        idNamesRaw = raw;
        for (var dcK in idNameMap) {
            if (Object.prototype.hasOwnProperty.call(idNameMap, dcK)) idNameMap[dcK] = dcShowName(idNameMap[dcK]);
        }
        return idNameMap;
    }`,
    "名字显示：归一化与表刷新"
);
replace(
`    function saveIdNames(m) {
        try { localStorage.setItem(NAMES_KEY, JSON.stringify(m)); } catch (e) {}
    }`,
`    function saveIdNames(m) {
        try {
            var raw = JSON.stringify(m);
            localStorage.setItem(NAMES_KEY, raw);
            idNamesRaw = raw;
        } catch (e) {}
        idNameMap = m;
    }`,
    "名字显示：saveIdNames 保留缓存串"
);
replace(
`var nm = top[i].name;`,
`var nm = dcShowName(top[i].name);`,
    "名字显示：rememberIdNames 归一化"
);
replace(
`name: c.name || ('匿名_' + (c.key ? c.key.slice(0, 4) : '?')),`,
`name: dcNameForId(null, c.name),`,
    "名字显示：fetchTop 归一化"
);
replace(
`name: c.name || ('匿名_' + (c.key ? c.key.slice(0,4) : '?')),`,
`name: dcNameForId(null, c.name),`,
    "名字显示：fetchTopFull 归一化"
);
replace(
`            var name = nameEl ? nameEl.textContent.trim() : ('#' + (i + 1));`,
`            var name = nameEl ? dcShowName(nameEl.textContent.trim()) : '';
            if (!name) name = '匿名';`,
    "名字显示：scrapeTop 归一化"
);
replace(
`                if (newest && newest.n) lastNames = newest.n.slice();`,
`                if (newest && newest.n) lastNames = newest.n.map(function (x) { return dcShowName(x); });`,
    "名字显示：loadHistory 归一化"
);
replace(
`                var v = (id == null) ? null : (dcN[id] || dcN[String(id)]);
                return v || '';`,
`                var v = (id == null) ? null : (dcN[id] || dcN[String(id)]);
                return dcShowName(v || '');`,
    "名字显示：render 回填归一化"
);
replace(
`        lastNames = top.map(function (r) { return r.name; });`,
`        lastNames = top.map(function (r) { return dcShowName(r.name); });`,
    "名字显示：lastNames 归一化"
);
replaceAll({
    "nameById[id] || ('#' + id)": "dcNameForId(id, nameById[id])"
}, "名字显示：nameById 回落匿名");
replace(
`            var name = (hit.id != null && (dcNmMap[hit.id] || dcNmMap[String(hit.id)])) || hit.name || ('#' + (hit.id != null ? hit.id : r));`,
`            var name = dcNameForId(hit.id, hit.name || dcNmMap[hit.id] || dcNmMap[String(hit.id)]);`,
    "名字显示：顶部名次归一化"
);
replace(
`                                           : { name: (loadIdNames()[anc.idA] || loadIdNames()[String(anc.idA)] || ('#' + anc.idA)), isRemark: false };`,
`                                           : { name: dcNameForId(anc.idA, ''), isRemark: false };`,
    "名字显示：分差图例 A 归一化"
);
replace(
`                                           : { name: (loadIdNames()[anc.idB] || loadIdNames()[String(anc.idB)] || ('#' + anc.idB)), isRemark: false };`,
`                                           : { name: dcNameForId(anc.idB, ''), isRemark: false };`,
    "名字显示：分差图例 B 归一化"
);
replace(
`                var nm = dcIdsMap[hit.id] || dcIdsMap[String(hit.id)] || hit.name || lastNames[r - 1] || '';`,
`                var nm = dcNameForId(hit.id, hit.name || lastNames[r - 1] || '');`,
    "名字显示：备注列表归一化"
);
replace(
`                    var nm = u.name || ('#' + u.id);`,
`                    var nm = dcNameForId(u.id, u.name);`,
    "名字显示：豁免列表归一化"
);
replace(
`    function exemptNameOf(id) {
        var m = loadIdNames();
        return m[id] || m[String(id)] || '';
    }`,
`    function exemptNameOf(id) {
        var m = loadIdNames();
        return dcShowName(m[id] || m[String(id)] || '');
    }`,
    "名字显示：exemptNameOf 归一化"
);
replace(
`            arr.push({ v: src[k], id: entry.i[k], name: lastNames[k] });`,
`            arr.push({ v: src[k], id: entry.i[k], name: dcNameForId(entry.i[k], lastNames[k]) });`,
    "名字显示：scopeRankedEntry 归一化"
);
replace(
`        var nm = hit ? (hit.name || ('第' + rank + '名')) : (lastNames[rank - 1] || ('第' + rank + '名'));`,
`        var nm = hit ? dcNameForId(hit.id, hit.name) : (dcShowName(lastNames[rank - 1]) || ('第' + rank + '名'));`,
    "名字显示：displayNameInfo 归一化"
);
replace(
`            items.push({ id: null, name: u.name, value: val });`,
`            items.push({ id: null, name: dcShowName(u.name) || '匿名', value: val });`,
    "名字显示：分布列表归一化"
);
replace(
`            if (rmm.name) remarkByName[rmm.name] = rmm.text;
            if (lastE && lastE.i) {
                var idn = parseInt(rk, 10);
                var pos = lastE.i.indexOf(idn);
                if (pos >= 0 && lastNames[pos]) remarkByName[lastNames[pos]] = rmm.text;
            }`,
`            // dc: 匿名归一成「匿名」后不再唯一，不能按名字套给所有匿名用户
            if (rmm.name && !isAnonName(rmm.name)) remarkByName[rmm.name] = rmm.text;
            if (lastE && lastE.i) {
                var idn = parseInt(rk, 10);
                var pos = lastE.i.indexOf(idn);
                if (pos >= 0 && lastNames[pos] && !isAnonName(lastNames[pos])) remarkByName[lastNames[pos]] = rmm.text;
            }`,
    "名字显示：分布备注不按匿名名广播"
);



// --------------------------------------------------------------- 32. UTC日视图：心电图式覆盖
replace(
    "        var recentPct = (viewMode === 'rate') ? (CONFIG.RATE_RECENT_WIDTH_PCT || 0) : 0;",
    "        var recentPct = (viewMode === 'rate' && !dcUtcDayView) ? (CONFIG.RATE_RECENT_WIDTH_PCT || 0) : 0;",
    "UTC日心电图：不显示近一小时放大"
);
replace(
`        if (viewMode === 'rate' || viewMode === 'ratio' || viewMode === 'global') {
            drawEngineMarks(ctx, padL, padT, plotW, plotH, xAt, viewT0, viewT1);
        }
        renderStatsPanel();`,
`        if (viewMode === 'rate' || viewMode === 'ratio' || viewMode === 'global') {
            drawEngineMarks(ctx, padL, padT, plotW, plotH, xAt, viewT0, viewT1);
        }
        // dc: 「查看当前UTC日」心电图视图：在当前最新数据末尾画一条竖线
        if (dcUtcDayView && viewMode !== 'bars' && viewMode !== 'pie') {
            var dcNowX = xAt(tMax);
            if (isFinite(dcNowX)) {
                ctx.save();
                ctx.strokeStyle = 'rgba(232,234,238,.58)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(dcNowX + 0.5, padT);
                ctx.lineTo(dcNowX + 0.5, padT + plotH);
                ctx.stroke();
                ctx.restore();
            }
        }
        renderStatsPanel();`,
    "UTC日心电图：新数据末尾竖线"
);
replace(
`                    if (arr[i].t > tLast - RAW_RECENT_MS) {
                        // —— 最新 1 小时：原始值，不做加权 ——
                        if (badStep[i]) { out[i] = null; prevValidT = arr[i].t; continue; }
                        var pv = (i > 0) ? valsUse[i - 1] : null;
                        var cv = valsUse[i];
                        var dtMinR = (i > 0) ? (arr[i].t - arr[i - 1].t) / 60000 : 0;
                        if (pv == null || cv == null || !(dtMinR > 0)) {
                            out[i] = null;
                            prevValidT = arr[i].t;
                            continue;
                        }
                        out[i] = (cv - pv) / dtMinR;
                        if (!(out[i] > 0)) out[i] = null;
                        // 孤立尖峰已由 badStep 剔除；连续高速保留（方便看出 4000+/分的行情）
                    } else {`,
`                    if (arr[i].t > tLast - RAW_RECENT_MS) {
                        // —— 最新 1 小时（近一小时放大）：始终用未经平滑/容差/补分压缩的原始相邻差值 ——
                        var pv = (i > 0) ? arr[i - 1].v : null;
                        var cv = arr[i].v;
                        var dtMinR = (i > 0) ? (arr[i].t - arr[i - 1].t) / 60000 : 0;
                        if (pv == null || cv == null || !(dtMinR > 0)) {
                            out[i] = null;
                            prevValidT = arr[i].t;
                            continue;
                        }
                        out[i] = (cv - pv) / dtMinR;
                        if (!(out[i] > 0)) out[i] = null;
                    } else {`,
    "近一小时放大：原始数据"
);
replace(
`    function drawRankChart(ctx, history, padL, padR, padT, padB, plotW, plotH, W, H, xAt) {
        var people = {};
        var lastSnap = history[history.length - 1];`,
`    function drawRankChart(ctx, history, padL, padR, padT, padB, plotW, plotH, W, H, xAt) {
        var people = {};
        var lastSnap = history[history.length - 1];

        // dc: 「查看当前UTC日」心电图：前一天点映射到当天 24 小时窗口，当天数据覆盖前一天；
        //     只有 积分（pts）和 增速（rate）这两张按人画线的图生效
        var dcEcgOn = !!dcUtcDayView && (viewMode === 'pts' || viewMode === 'rate');
        var dcEcgDay = 86400000;
        var dcEcgToday = Math.floor(Date.now() / dcEcgDay) * dcEcgDay;
        var dcEcgPrev = dcEcgToday - dcEcgDay;
        var tEcgNow = history.length ? history[history.length - 1].t : 0;
        function dcEcgDt(t) {
            if (!dcEcgOn) return t;
            if (t >= dcEcgToday && t < dcEcgToday + dcEcgDay) return t;
            if (t >= dcEcgPrev && t < dcEcgToday) return t + dcEcgDay;
            return null;
        }`,
    "UTC日心电图：时间映射"
);
replace(
`                people[id].pts.push({
                    t: entry.t, v: val,
                    pv: entry.p[k],          // 原始总分（判断是否真的掉分）
                    x: entry.x ? 1 : 0,
                    xw: entry.xw ? 1 : 0,
                    xr: entry.xr ? 1 : 0,
                    nf: entry.nf ? 1 : 0     // 跨天标记（匿名用户跨天要断线）
                });`,
`                people[id].pts.push({
                    t: entry.t, v: val,
                    pv: entry.p[k],          // 原始总分（判断是否真的掉分）
                    x: entry.x ? 1 : 0,
                    xw: entry.xw ? 1 : 0,
                    xr: entry.xr ? 1 : 0,
                    nf: entry.nf ? 1 : 0,    // 跨天标记（匿名用户跨天要断线）
                    dt: dcEcgDt(entry.t),
                    dcLayer: dcEcgOn ? (entry.t >= dcEcgToday ? 'cur' : (entry.t >= dcEcgPrev ? 'prev' : '')) : ''
                });`,
    "UTC日心电图：点带映射时间/图层"
);
replace(
`        var allVals = [];
        ids.forEach(function (id) {
            people[id].pts.forEach(function (p) {
                if (p.v == null) return;
                if (p.t < curViewT0 || p.t > curViewT1) return;
                allVals.push(p.v);
            });
        });`,
`        var allVals = [];
        ids.forEach(function (id) {
            people[id].pts.forEach(function (p) {
                if (p.v == null) return;
                if (dcEcgOn) {
                    if (p.dt == null) return;
                    // 前一天的曲线只保留最新数据右侧还没被覆盖的部分
                    if (p.dcLayer === 'prev' && p.dt <= tEcgNow) return;
                    if (p.dt < curViewT0 || p.dt > curViewT1) return;
                } else if (p.t < curViewT0 || p.t > curViewT1) return;
                allVals.push(p.v);
            });
        });`,
    "UTC日心电图：纵轴范围按可见部分"
);
replace(
`        ids.forEach(function (id) {
            var color = people[id].color || COLOR_A[0];
            var pts = people[id].pts;

            var firstIn = -1, lastIn = -1;
            for (var fi = 0; fi < pts.length; fi++) {
                if (pts[fi].t >= curViewT0 && pts[fi].t <= curViewT1) {
                    if (firstIn < 0) firstIn = fi;
                    lastIn = fi;
                }
            }
            if (firstIn < 0) return;

            var drawFrom = Math.max(0, firstIn - 1);
            var drawTo = Math.min(pts.length - 1, lastIn + 1);`,
`        ids.forEach(function (id) {
            var color = people[id].color || COLOR_A[0];
            var pts = people[id].pts;

            var dcLayers = dcEcgOn ? ['prev', 'cur'] : [null];
            dcLayers.forEach(function (layerName) {

            var firstIn = -1, lastIn = -1;
            for (var fi = 0; fi < pts.length; fi++) {
                var pfi = pts[fi];
                if (dcEcgOn) {
                    if (pfi.dcLayer !== layerName || pfi.dt == null) continue;
                    if (layerName === 'prev' && pfi.dt <= tEcgNow) continue;
                    if (pfi.dt >= curViewT0 && pfi.dt <= curViewT1) {
                        if (firstIn < 0) firstIn = fi;
                        lastIn = fi;
                    }
                } else if (pfi.t >= curViewT0 && pfi.t <= curViewT1) {
                    if (firstIn < 0) firstIn = fi;
                    lastIn = fi;
                }
            }
            if (firstIn < 0) return;

            var drawFrom = Math.max(0, firstIn - 1);
            var drawTo = Math.min(pts.length - 1, lastIn + 1);
            if (dcEcgOn) {
                while (drawFrom < firstIn && (pts[drawFrom].dcLayer !== layerName || pts[drawFrom].dt == null ||
                        (layerName === 'prev' && pts[drawFrom].dt <= tEcgNow))) drawFrom++;
                while (drawTo > lastIn && (pts[drawTo].dcLayer !== layerName || pts[drawTo].dt == null ||
                        (layerName === 'prev' && pts[drawTo].dt <= tEcgNow))) drawTo--;
            }`,
    "UTC日心电图：图层绘制准备"
);
replace(
`            for (var i = drawFrom; i <= drawTo; i++) {
                // ★ 手动清除/缺失的数据：跳过但不打断，前后正常点直接连起来
                if (pts[i].v == null) continue;`,
`            for (var i = drawFrom; i <= drawTo; i++) {
                if (dcEcgOn && pts[i].dcLayer !== layerName) continue;
                // ★ 手动清除/缺失的数据：跳过但不打断，前后正常点直接连起来
                if (pts[i].v == null) continue;`,
    "UTC日心电图：只画本层"
);
replace(
`                    var prevPv = null;
                    for (var bk = i - 1; bk >= drawFrom; bk--) {
                        if (pts[bk].pv != null) { prevPv = pts[bk].pv; break; }
                    }`,
`                    var prevPv = null;
                    for (var bk = i - 1; bk >= drawFrom; bk--) {
                        if (dcEcgOn && pts[bk].dcLayer !== layerName) continue;
                        if (pts[bk].pv != null) { prevPv = pts[bk].pv; break; }
                    }`,
    "UTC日心电图：断线判定不分层"
);
replace(
`                var x = xAt(pts[i].t);
                var y = yAt(pts[i].smoothVal !== null ? pts[i].smoothVal : pts[i].v);`,
`                var x = xAt(dcEcgOn ? pts[i].dt : pts[i].t);
                var y = yAt(pts[i].smoothVal !== null ? pts[i].smoothVal : pts[i].v);`,
    "UTC日心电图：线用映射时间"
);
replace(
`            var dots = 0;
            for (var j = firstIn; j <= lastIn; j++) {
                if (!pts[j].smoothKeep) continue;
                if (pts[j].v == null) continue;
                // ★ 断点/跨天断点不画圆点，避免留下孤立点
                if (isBreakAt(pts[j], viewMode, scopeMode)) continue;
                if (isCrossDayBreak(pts[j], anonSet[id])) continue;
                var px = xAt(pts[j].t);
                var py = yAt(pts[j].smoothVal !== null ? pts[j].smoothVal : pts[j].v);
                ctx.moveTo(px + 1.8, py);
                ctx.arc(px, py, 1.8, 0, Math.PI * 2);
                dots++;
            }
            if (dots) ctx.fill();

            ctx.restore();
        });
    }`,
`            var dots = 0;
            for (var j = firstIn; j <= lastIn; j++) {
                if (dcEcgOn && pts[j].dcLayer !== layerName) continue;
                if (!pts[j].smoothKeep) continue;
                if (pts[j].v == null) continue;
                // ★ 断点/跨天断点不画圆点，避免留下孤立点
                if (isBreakAt(pts[j], viewMode, scopeMode)) continue;
                if (isCrossDayBreak(pts[j], anonSet[id])) continue;
                var px = xAt(dcEcgOn ? pts[j].dt : pts[j].t);
                var py = yAt(pts[j].smoothVal !== null ? pts[j].smoothVal : pts[j].v);
                ctx.moveTo(px + 1.8, py);
                ctx.arc(px, py, 1.8, 0, Math.PI * 2);
                dots++;
            }
            if (dots) ctx.fill();

            ctx.restore();
            });
        });
    }`,
    "UTC日心电图：圆点用映射时间+关闭图层"
);

require('./patch33')({ replace: replace });
require('./patch34')({ replace: replace, transform: transform });
require('./patch35')({ replace: replace });
require('./patch36')({ replace: replace });
require('./patch37')({ replace: replace });
require('./patch38')({ replace: replace });
require('./patch39')({ replace: replace });
require('./patch40')({ replace: replace });
require('./patch41')({ replace: replace });
require('./patch42')({ replace: replace });
require('./patch43')({ replace: replace });
require('./patch44')({ replace: replace });
require('./patch45')({ replace: replace });
require('./patch46')({ replace: replace });
require('./patch47')({ replace: replace });
require('./patch48')({ replace: replace });
require('./patch49')({ replace: replace, transform: transform });
require('./patch50')({ replace: replace });
require('./patch51')({ replace: replace });
require('./patch52')({ replace: replace });
require('./patch53')({ replace: replace });
require('./patch54')({ replace: replace, transform: transform });
require('./patch55')({ replace: replace });
require('./patch56')({ replace: replace });
require('./patch57')({ replace: replace });
// 记录点按钮：泳道/积分分布模式置灰且不可点击（patch58）。
require('./patch58')({ replace: replace });
require('./patch59')({ replace: replace, transform: transform });
require('./patch60')({ replace: replace, transform: transform, standalone: STANDALONE });
require('./patch61')({ replace: replace });
require('./patch62')({ replace: replace });
require('./patch63')({ replace: replace });
require('./patch64')({ replace: replace });
require('./patch65')({ replace: replace });
require('./patch66')({ replace: replace });
require('./patch67')({ replace: replace });
require('./patch68')({ replace: replace, standalone: STANDALONE });
require('./patch69')({ replace: replace });
require('./patch70')({ replace: replace });
require('./patch71')({ replace: replace });
require('./patch72')({ replace: replace });
require('./patch73')({ replace: replace });
require('./patch74')({ replace: replace, transform: transform });
require('./patch75')({ replace: replace });
require('./patch76')({ replace: replace, transform: transform });
require('./patch77')({ replace: replace, transform: transform });
// 文案审读落地：平滑弹窗重排、隐藏联动、全角冒号、独立版选人窗对齐、版本 1.88（patch78）
require('./patch78')({ replace: replace, transform: transform, standalone: STANDALONE });
require('./patch79')({ replace: replace, standalone: STANDALONE });
// 上线规格修正：图例转义、周/月榜日界改 UTC、独立版选人窗 Esc、删备注面板死代码、版本 1.90（patch80）
require('./patch80')({ replace: replace, transform: transform, standalone: STANDALONE });
require('./patch81')({ replace: replace, standalone: STANDALONE });
require('./patch82')({ replace: replace, standalone: STANDALONE });
// 独立版选人窗：可拖动、三榜积分分列对齐、滚动条只包住用户列表（patch83）
require('./patch83')({ replace: replace, standalone: STANDALONE });
// 独立版选人窗跟随主题、加宽、显示真实名次；独立版名次按全量榜单计算（patch84）
require('./patch84')({ replace: replace, standalone: STANDALONE });
// 独立版选默认查看用户后菜单立即刷新（patch85）
require('./patch85')({ replace: replace, standalone: STANDALONE });
// 分差：图像平滑映射为匹配斜线容差，折线按容差只连保留点（patch86）
require('./patch86')({ replace: replace, standalone: STANDALONE });

const TARGET = STANDALONE ? OUT_STANDALONE : OUT;
fs.writeFileSync(TARGET, code, 'utf8');
console.log(log.join('\n'));
console.log('\n已生成 ' + path.basename(TARGET) + '（' + code.split('\n').length + ' 行，' + Buffer.byteLength(code) + ' 字节）' +
    (STANDALONE ? '  [standalone 构建：已跳过服务端导入/导出补丁]' : ''));
