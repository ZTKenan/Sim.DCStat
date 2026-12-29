'use strict';
// 下拉筛选交互：拖拽在鼠标松开后必须停止；点选后另一个下拉框滚到已选用户。
// 积分曲线：周榜/月榜清榜点断开；旧数据没有标记时按清榜时刻推断。
module.exports = function (api) {
    const replace = api.replace;

    replace(
        "    function isBreakAt(flags, mode, scope) {\n        if (!flags) return false;\n        // 两个增速图用总榜连续数据，清榜不影响总分 → 一律不断（真掉分由调用方单独判断）\n        if (mode === 'rate' || mode === 'ratio') return false;\n        if (flags.x) return true;\n        if (scope === 'week') return !!flags.xw;\n        if (scope === 'month') return !!flags.xr;\n        return false;\n    }",
        "    function resetCrossed(prevT, t, scope) {\n        if (typeof prevT !== 'number' || typeof t !== 'number' || prevT >= t) return false;\n        var d = new Date(t);\n        d.setHours(8, 0, 0, 0);\n        if (scope === 'week') {\n            var dow = d.getDay();\n            d.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));\n            var wb = d.getTime();\n            if (wb > t) wb -= 7 * 86400e3;\n            return prevT < wb && wb <= t;\n        }\n        if (scope === 'month') {\n            d.setDate(1);\n            var mb = d.getTime();\n            if (mb > t) { d.setMonth(d.getMonth() - 1); mb = d.getTime(); }\n            return prevT < mb && mb <= t;\n        }\n        return false;\n    }\n    function isBreakAt(flags, mode, scope, prevT, t) {\n        if (!flags) return false;\n        // 两个增速图用总榜连续数据，清榜不影响总分 → 一律不断（真掉分由调用方单独判断）\n        if (mode === 'rate' || mode === 'ratio') return false;\n        if (flags.x) return true;\n        if (scope === 'week') return !!flags.xw || resetCrossed(prevT, t, 'week');\n        if (scope === 'month') return !!flags.xr || resetCrossed(prevT, t, 'month');\n        return false;\n    }",
        '客户端补算旧数据清榜断点'
    );

    replace(
        "            function scrollSelected(p) {\n                var inp = document.getElementById(p.inputId);\n                var val = inp ? String(inp.value) : '';\n                var sel = p.menu.querySelector('.dc-rpopt[data-dc-rank=\"' + val + '\"]');\n                if (!sel) return;\n                p.menu.scrollTop = Math.max(0, sel.offsetTop - (p.menu.clientHeight - sel.offsetHeight) / 2);\n            }",
        "            function scrollSelected(p) {\n                var inp = document.getElementById(p.inputId);\n                var val = inp ? String(inp.value) : '';\n                var sel = p.menu.querySelector('.dc-rpopt[data-dc-rank=\"' + val + '\"]');\n                if (!sel) return;\n                var top = 0, node = sel;\n                while (node && node !== p.menu) { top += node.offsetTop; node = node.offsetParent; }\n                var max = Math.max(0, p.menu.scrollHeight - p.menu.clientHeight);\n                p.menu.scrollTop = Math.max(0, Math.min(max, top - (p.menu.clientHeight - sel.offsetHeight) / 2));\n            }",
        '下拉滚动定位用菜单内偏移'
    );

    replace(
        "                    else { menu.style.top = ''; menu.style.bottom = ''; }\n                    scrollSelected(p);",
        "                    else { menu.style.top = ''; menu.style.bottom = ''; }\n                    scrollSelected(p);\n                    requestAnimationFrame(function () { if (p.open) scrollSelected(p); });",
        '打开下拉后下一帧再定位一次'
    );

    replace(
        "                btn.addEventListener('pointerdown', function (ev) {\n                    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;\n                    drag = { x: ev.clientX, idx: indexOfRank(document.getElementById(inputId) ? document.getElementById(inputId).value : ''), moved: false };\n                });",
        "                btn.addEventListener('pointerdown', function (ev) {\n                    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;\n                    drag = { x: ev.clientX, idx: indexOfRank(document.getElementById(inputId) ? document.getElementById(inputId).value : ''), moved: false, pointerId: ev.pointerId };\n                    try { btn.setPointerCapture(ev.pointerId); } catch (e) {}\n                });",
        '按钮拖拽记录指针并捕获'
    );

    replace(
        "                btn.addEventListener('pointermove', function (ev) {\n                    if (!drag) return;\n                    var dx = ev.clientX - drag.x;",
        "                btn.addEventListener('pointermove', function (ev) {\n                    if (!drag) return;\n                    if (ev.pointerId !== drag.pointerId || (ev.buttons & 1) === 0) { drag = null; return; }\n                    var dx = ev.clientX - drag.x;",
        '按钮拖拽松开后停止'
    );

    replace(
        "                menu.addEventListener('pointerdown', function (ev) {\n                    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;\n                    mDrag = { x: ev.clientX, top: menu.scrollTop, moved: false };\n                });",
        "                menu.addEventListener('pointerdown', function (ev) {\n                    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;\n                    mDrag = { x: ev.clientX, top: menu.scrollTop, moved: false, pointerId: ev.pointerId };\n                    try { menu.setPointerCapture(ev.pointerId); } catch (e) {}\n                });",
        '菜单拖拽记录指针并捕获'
    );

    replace(
        "                menu.addEventListener('pointermove', function (ev) {\n                    if (!mDrag) return;\n                    var dx = ev.clientX - mDrag.x;",
        "                menu.addEventListener('pointermove', function (ev) {\n                    if (!mDrag) return;\n                    if (ev.pointerId !== mDrag.pointerId || (ev.buttons & 1) === 0) { mDrag = null; return; }\n                    var dx = ev.clientX - mDrag.x;",
        '菜单拖拽松开后停止'
    );

    replace(
        "                function endMenuDrag() { if (mDrag && mDrag.moved) suppressClickUntil = Date.now() + 250; mDrag = null; }\n                menu.addEventListener('pointerup', endMenuDrag);\n                menu.addEventListener('pointercancel', endMenuDrag);",
        "                function endMenuDrag() { if (mDrag && mDrag.moved) suppressClickUntil = Date.now() + 250; mDrag = null; }\n                menu.addEventListener('pointerup', endMenuDrag);\n                menu.addEventListener('pointercancel', endMenuDrag);\n                window.addEventListener('pointerup', endBtnDrag);\n                window.addEventListener('pointercancel', endBtnDrag);\n                window.addEventListener('pointerup', endMenuDrag);\n                window.addEventListener('pointercancel', endMenuDrag);\n                btn.addEventListener('lostpointercapture', endBtnDrag);\n                menu.addEventListener('lostpointercapture', endMenuDrag);",
        '窗口级松开与丢失捕获兜底'
    );

    replace(
        "                        var brk = !!(pts[i].x && prevPv != null && pts[i].pv != null && pts[i].pv < prevPv * 0.5);\n                        brk = brk || isCrossDayBreak(pts[i], anonSet[id]);\n                        var prevSeq = seq[seq.length - 1];",
        "                        var brk = !!(pts[i].x && prevPv != null && pts[i].pv != null && pts[i].pv < prevPv * 0.5);\n                        brk = brk || isCrossDayBreak(pts[i], anonSet[id]);\n                        var prevSeq = seq[seq.length - 1];\n                        brk = brk || isBreakAt(pts[i], 'points', scopeMode, prevSeq.t, pts[i].t);",
        '积分曲线在清榜点断开'
    );

    replace(
        "                    var brk = isBreakAt(history[i], 'diff', scopeMode) || isCrossDayBreak(history[i], diffAnon);",
        "                    var brk = isBreakAt(history[i], 'diff', scopeMode, prevSeq.t, history[i].t) || isCrossDayBreak(history[i], diffAnon);",
        '分差曲线补算旧清榜断点'
    );

    replace(
        "                    if (isBreakAt(raw[a], 'global', scopeMode)) edge = 'break';",
        "                    if (isBreakAt(raw[a], 'global', scopeMode, prevSeq.t, raw[a].t)) edge = 'break';",
        '全局曲线补算旧清榜断点'
    );
};