'use strict';
// 下拉筛选交互：拖动只允许从下拉按钮本体开始，菜单项目保持普通点击。
// 打开一个下拉框时滚到配对下拉框当前选中的名次，方便在小范围里微调。
// 周榜/月榜清榜点只断开积分和分差；增速/相对增速不做清榜断线。
module.exports = function (api) {
    const replace = api.replace;

    replace(
        "    function isBreakAt(flags, mode, scope) {\n        if (!flags) return false;\n        // 两个增速图用总榜连续数据，清榜不影响总分 → 一律不断（真掉分由调用方单独判断）\n        if (mode === 'rate' || mode === 'ratio') return false;\n        if (flags.x) return true;\n        if (scope === 'week') return !!flags.xw;\n        if (scope === 'month') return !!flags.xr;\n        return false;\n    }",
        "    function resetCrossed(prevT, t, scope) {\n        if (typeof prevT !== 'number' || typeof t !== 'number' || prevT >= t) return false;\n        var d = new Date(t);\n        d.setHours(8, 0, 0, 0);\n        if (scope === 'week') {\n            var dow = d.getDay();\n            d.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));\n            var wb = d.getTime();\n            if (wb > t) wb -= 7 * 86400e3;\n            return prevT < wb && wb <= t;\n        }\n        if (scope === 'month') {\n            d.setDate(1);\n            var mb = d.getTime();\n            if (mb > t) { d.setMonth(d.getMonth() - 1); mb = d.getTime(); }\n            return prevT < mb && mb <= t;\n        }\n        return false;\n    }\n    function isBreakAt(flags, mode, scope, prevT, t) {\n        if (!flags) return false;\n        // 两个增速图用总榜连续数据，清榜不影响总分 → 一律不断（真掉分由调用方单独判断）\n        if (mode === 'rate' || mode === 'ratio') return false;\n        if (flags.x) return true;\n        if (scope === 'week') return !!flags.xw || resetCrossed(prevT, t, 'week');\n        if (scope === 'month') return !!flags.xr || resetCrossed(prevT, t, 'month');\n        return false;\n    }",
        '客户端补算旧数据清榜断点'
    );

    replace(
        "            function scrollSelected(p) {\n                var inp = document.getElementById(p.inputId);\n                var val = inp ? String(inp.value) : '';\n                var sel = p.menu.querySelector('.dc-rpopt[data-dc-rank=\"' + val + '\"]');\n                if (!sel) return;\n                p.menu.scrollTop = Math.max(0, sel.offsetTop - (p.menu.clientHeight - sel.offsetHeight) / 2);\n            }",
        "            function peerInputId(id) {\n                if (/-diffFrom$/.test(id)) return id.replace(/-diffFrom$/, '-diffTo');\n                if (/-diffTo$/.test(id)) return id.replace(/-diffTo$/, '-diffFrom');\n                if (/-from$/.test(id)) return id.replace(/-from$/, '-to');\n                if (/-to$/.test(id)) return id.replace(/-to$/, '-from');\n                return null;\n            }\n            function scrollSelected(p, preferRank) {\n                var inp = document.getElementById(p.inputId);\n                var own = inp ? String(inp.value) : '';\n                var val = preferRank != null && preferRank !== '' ? String(preferRank) : own;\n                var sel = p.menu.querySelector('.dc-rpopt[data-dc-rank=\"' + val + '\"]');\n                if (!sel && val !== own) sel = p.menu.querySelector('.dc-rpopt[data-dc-rank=\"' + own + '\"]');\n                if (!sel) return;\n                var top = 0, node = sel;\n                while (node && node !== p.menu) { top += node.offsetTop; node = node.offsetParent; }\n                var max = Math.max(0, p.menu.scrollHeight - p.menu.clientHeight);\n                p.menu.scrollTop = Math.max(0, Math.min(max, top - (p.menu.clientHeight - sel.offsetHeight) / 2));\n            }",
        '下拉滚动定位用菜单内偏移并支持配对名次'
    );

    replace(
        "                    else { menu.style.top = ''; menu.style.bottom = ''; }\n                    scrollSelected(p);",
        "                    else { menu.style.top = ''; menu.style.bottom = ''; }\n                    var peerId = peerInputId(inputId);\n                    var peerEl = peerId ? document.getElementById(peerId) : null;\n                    var peerVal = peerEl ? String(peerEl.value) : '';\n                    scrollSelected(p, peerVal);\n                    requestAnimationFrame(function () { if (p.open) scrollSelected(p, peerVal); });",
        '打开下拉时滚到配对下拉框当前选中项'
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
        "                    drag.moved = true; suppressClickUntil = Date.now() + 400;",
        "                    drag.moved = true; suppressClickUntil = Date.now() + 400;\n                    if (p.open) p.close();",
        '按钮拖动时关闭筛选菜单'
    );

    replace(
        "                function endBtnDrag() { if (drag && drag.moved) suppressClickUntil = Date.now() + 350; drag = null; }\n                btn.addEventListener('pointerup', endBtnDrag);\n                btn.addEventListener('pointercancel', endBtnDrag);",
        "                function endBtnDrag() { if (drag && drag.moved) suppressClickUntil = Date.now() + 350; drag = null; }\n                btn.addEventListener('pointerup', endBtnDrag);\n                btn.addEventListener('pointercancel', endBtnDrag);\n                window.addEventListener('pointerup', endBtnDrag);\n                window.addEventListener('pointercancel', endBtnDrag);\n                btn.addEventListener('lostpointercapture', endBtnDrag);",
        '窗口级松开与丢失捕获兜底'
    );

    replace(
        "                        var brk = !!(pts[i].x && prevPv != null && pts[i].pv != null && pts[i].pv < prevPv * 0.5);\n                        brk = brk || isCrossDayBreak(pts[i], anonSet[id]);\n                        var prevSeq = seq[seq.length - 1];",
        "                        var brk = false;\n                        if (viewMode !== 'rate') {\n                            brk = !!(pts[i].x && prevPv != null && pts[i].pv != null && pts[i].pv < prevPv * 0.5);\n                            brk = brk || isCrossDayBreak(pts[i], anonSet[id]);\n                        }\n                        var prevSeq = seq[seq.length - 1];\n                        brk = brk || (viewMode === 'pts' && isBreakAt(pts[i], 'points', scopeMode, prevSeq.t, pts[i].t));",
        '积分曲线在清榜点断开，增速不做断线'
    );

    replace(
        "                        if (isBreakAt(history[i], 'ratio', scopeMode) ||\n                            isCrossDayBreak(history[i], anonSet2[id])) edge = 'break';\n                        else if (history[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = dcGapLeftBoard(history, id, prevSeq.t, history[i].t) ? 'drop' : 'dash';",
        "                        if (history[i].t - prevSeq.t > CONFIG.DASH_GAP_MS) edge = dcGapLeftBoard(history, id, prevSeq.t, history[i].t) ? 'drop' : 'dash';",
        '相对增速不做清榜或跨天断线'
    );

    replace(
        "                    var brk = isBreakAt(history[i], 'diff', scopeMode) || isCrossDayBreak(history[i], diffAnon);",
        "                    var brk = isBreakAt(history[i], 'diff', scopeMode, prevSeq.t, history[i].t) || isCrossDayBreak(history[i], diffAnon);",
        '分差曲线补算旧清榜断点'
    );
    replace(
        "                function scrollSelected(target) {\n                    var q = target || p;\n                    var inp = document.getElementById(q.inputId);\n                    var val = inp ? String(inp.value) : '';\n                    var sel = q.menu.querySelector('.dc-rpopt[data-dc-rank=\"' + val + '\"]');\n                    if (!sel) return;\n                    q.menu.scrollTop = Math.max(0, sel.offsetTop - (q.menu.clientHeight - sel.offsetHeight) / 2);\n                }",
        "                function scrollSelected(target, preferRank) {\n                    var q = target || p;\n                    var inp = document.getElementById(q.inputId);\n                    var own = inp ? String(inp.value) : '';\n                    var val = preferRank != null && preferRank !== '' ? String(preferRank) : own;\n                    var sel = q.menu.querySelector('.dc-rpopt[data-dc-rank=\"' + val + '\"]');\n                    if (!sel && val !== own) sel = q.menu.querySelector('.dc-rpopt[data-dc-rank=\"' + own + '\"]');\n                    if (!sel) return;\n                    var top = 0, node = sel;\n                    while (node && node !== q.menu) { top += node.offsetTop; node = node.offsetParent; }\n                    var max = Math.max(0, q.menu.scrollHeight - q.menu.clientHeight);\n                    q.menu.scrollTop = Math.max(0, Math.min(max, top - (q.menu.clientHeight - sel.offsetHeight) / 2));\n                }",
        '内层 scrollSelected 使用配对名次与菜单内偏移'
    );

};