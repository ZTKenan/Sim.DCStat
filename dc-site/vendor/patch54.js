'use strict';
// 主图综合修正：
// 一、时间标注按用户系统时区；公开图不标时区，完整时间去秒；
// 二、下拉框支持滚轮、左右拖动、到头抖动，选中后另一框跳到已选用户；
// 三、泳道去掉多余的黄色底条/折叠箭头/数量级截断，首尾按时间选区裁剪，颜色基准按选中用户一次性取全数据；
// 四、积分分布统计文本上移，避免压到绘图区。
module.exports = function (api) {
    const replace = api.replace;
    const transform = api.transform;

    // ---- 品牌：用户脚本头与日志使用项目自己的名称，不再把 WFSim 当作品牌 ----
    transform(function (code) {
        return code.replace('// @name         WFSim 贡献者积分统计', '// @name         Sim.DCStat 贡献者积分统计').replace('// @description  贡献者积分统计，包含增速、分差等维度。轮询官方接口https://cdn.wfsim.app/stats/contributors.json获取数据', '// @description  Sim.DCStat · 基于 WFSim 公开贡献者数据的积分统计工具：增速、分差、泳道、积分分布等。读取 https://cdn.wfsim.app/stats/contributors.json').replace("console.log('[WFSim] 备注已重新匹配: ", "console.log('[Sim.DCStat] 备注已重新匹配: ");
    }, 'userscript header brand');

    // ---- 时间：系统时区 X 轴刻度，不再用 UTC 小时/UTC 日期 ----

    // ---- rank picker：滚轮/左右拖动直接调节名次；菜单可滚轮滚动；到头抖动；选中后另一框定位到已选用户 ----
    const pickerOld = `            function makePicker(wrapId, inputId, labelText) {
                // buildPanel 还没 append 到 document.body：先从刚创建的 rangeRow / pickRow 内找。
                var wrap = document.getElementById(wrapId);
                if (!wrap && rangeRow && rangeRow.querySelector) wrap = rangeRow.querySelector('#' + wrapId);
                if (!wrap && pickRow && pickRow.querySelector) wrap = pickRow.querySelector('#' + wrapId);
                if (!wrap) return null;
                var btn = document.createElement('button');
                btn.type = 'button'; btn.className = 'dc-rpbtn'; btn.id = wrapId + '-btn';
                btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
                wrap.appendChild(btn);
                var menu = document.createElement('div');
                menu.className = 'dc-rpmenu'; menu.setAttribute('role', 'listbox'); menu.hidden = true; menu.setAttribute('aria-label', labelText);
                wrap.appendChild(menu);
                var p = { wrap: wrap, btn: btn, menu: menu, inputId: inputId, open: false, close: function () { p.open = false; menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }, menu: menu };
                btn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    if (p.open) { p.close(); return; }
                    closeAll(p); buildMenu(p);
                    p.open = true; menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
                    var rect = menu.getBoundingClientRect();
                    if (rect.bottom > window.innerHeight - 8) { menu.style.top = 'auto'; menu.style.bottom = 'calc(100% + 3px)'; }
                    else { menu.style.top = ''; menu.style.bottom = ''; }
                    scrollSelected(p);
                });
                menu.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    var o = ev.target && ev.target.closest ? ev.target.closest('[data-dc-rank]') : null;
                    if (!o) return;
                    var inp = document.getElementById(inputId);
                    if (!inp) return;
                    p.close();
                    inp.value = o.getAttribute('data-dc-rank');
                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                    // 另一个下拉框保留它已选中的用户；下次打开时自动滚到那位用户的位置。
                    dcRankPickerList.forEach(function (other) { if (other !== p && other.open) scrollSelected(other); });
                });
                wrap.addEventListener('click', function (ev) { ev.stopPropagation(); });
                p.refresh = function () {
                    var inp = document.getElementById(inputId);
                    var val = inp ? String(inp.value) : '';
                    var rows = rowsNow(); var nm = '';
                    for (var k = 0; k < rows.length; k++) if (Number(rows[k].rank) === Number(val)) { nm = rows[k].name; break; }
                    btn.textContent = '#' + val + (nm ? ' ' + nm : '') + ' ▾';
                    btn.title = '当前 #' + val + (nm ? ' ' + nm : '') + ' · 点击选择当前榜单的具名用户';
                    btn.setAttribute('aria-label', labelText + '：#' + val + (nm ? ' ' + nm : ''));
                    if (p.open) { buildMenu(p); scrollSelected(p); }
                };
                dcRankPickerList.push(p); return p;
            }`;
    const pickerNew = `            function makePicker(wrapId, inputId, labelText) {
                // buildPanel 还没 append 到 document.body：先从刚创建的 rangeRow / pickRow 内找。
                var wrap = document.getElementById(wrapId);
                if (!wrap && rangeRow && rangeRow.querySelector) wrap = rangeRow.querySelector('#' + wrapId);
                if (!wrap && pickRow && pickRow.querySelector) wrap = pickRow.querySelector('#' + wrapId);
                if (!wrap) return null;
                var btn = document.createElement('button');
                btn.type = 'button'; btn.className = 'dc-rpbtn'; btn.id = wrapId + '-btn';
                btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
                wrap.appendChild(btn);
                var menu = document.createElement('div');
                menu.className = 'dc-rpmenu'; menu.setAttribute('role', 'listbox'); menu.hidden = true; menu.setAttribute('aria-label', labelText);
                wrap.appendChild(menu);
                var p = { wrap: wrap, btn: btn, menu: menu, inputId: inputId, open: false, close: function () { p.open = false; menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); } };
                function rowsFor() { return rowsNow(); }
                function setRankByIndex(idx, source) {
                    var rows = rowsFor(); if (!rows.length) return false;
                    var clamped = Math.max(0, Math.min(rows.length - 1, idx));
                    var inp = document.getElementById(inputId); if (!inp) return false;
                    var val = String(rows[clamped].rank);
                    if (inp.value === val) { if (clamped !== idx) shake(source, clamped === 0 ? -1 : 1); return false; }
                    inp.value = val;
                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                    return true;
                }
                function indexOfRank(rank) {
                    var rows = rowsFor();
                    for (var k = 0; k < rows.length; k++) if (Number(rows[k].rank) === Number(rank)) return k;
                    return -1;
                }
                var shakeState = { at: 0, raf: 0 };
                function shake(el, dir) {
                    if (!el) return;
                    var now = performance.now(); if (now - shakeState.at < 180) return; shakeState.at = now;
                    if (shakeState.raf) cancelAnimationFrame(shakeState.raf);
                    var start = performance.now();
                    function tick(ts) {
                        var t = Math.min(1, (ts - start) / 240);
                        if (t >= 1) { el.style.transform = ''; shakeState.raf = 0; return; }
                        var amp = 4.5 * (1 - t);
                        el.style.transform = 'translateX(' + (Math.sin(t * Math.PI * 4) * amp * dir).toFixed(2) + 'px)';
                        shakeState.raf = requestAnimationFrame(tick);
                    }
                    shakeState.raf = requestAnimationFrame(tick);
                }
                function scrollSelected(target) {
                    var q = target || p;
                    var inp = document.getElementById(q.inputId);
                    var val = inp ? String(inp.value) : '';
                    var sel = q.menu.querySelector('.dc-rpopt[data-dc-rank="' + val + '"]');
                    if (!sel) return;
                    q.menu.scrollTop = Math.max(0, sel.offsetTop - (q.menu.clientHeight - sel.offsetHeight) / 2);
                }
                function stepRank(delta, source) {
                    var inp = document.getElementById(inputId); if (!inp) return;
                    var idx = indexOfRank(inp.value); if (idx < 0) idx = 0; else idx += delta;
                    setRankByIndex(idx, source);
                }
                function openMenu() {
                    closeAll(p); buildMenu(p);
                    p.open = true; menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
                    var rect = menu.getBoundingClientRect();
                    if (rect.bottom > window.innerHeight - 8) { menu.style.top = 'auto'; menu.style.bottom = 'calc(100% + 3px)'; }
                    else { menu.style.top = ''; menu.style.bottom = ''; }
                    scrollSelected(p);
                }
                var drag = null, suppressClickUntil = 0;
                btn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    if (Date.now() < suppressClickUntil) { suppressClickUntil = 0; return; }
                    if (p.open) { p.close(); return; }
                    openMenu();
                });
                btn.addEventListener('wheel', function (ev) {
                    ev.preventDefault(); ev.stopPropagation();
                    stepRank((ev.deltaY || ev.deltaX) > 0 ? 1 : -1, btn);
                }, { passive: false });
                btn.addEventListener('pointerdown', function (ev) {
                    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
                    drag = { x: ev.clientX, idx: indexOfRank(document.getElementById(inputId) ? document.getElementById(inputId).value : ''), moved: false };
                });
                btn.addEventListener('pointermove', function (ev) {
                    if (!drag) return;
                    var dx = ev.clientX - drag.x;
                    if (!drag.moved && Math.abs(dx) < 4) return;
                    drag.moved = true; suppressClickUntil = Date.now() + 400;
                    var rows = rowsFor(); if (!rows.length) return;
                    var startIdx = drag.idx < 0 ? 0 : drag.idx;
                    var want = startIdx + Math.round(dx / 14);
                    if (want < 0) { shake(btn, -1); want = 0; }
                    if (want > rows.length - 1) { shake(btn, 1); want = rows.length - 1; }
                    setRankByIndex(want, btn);
                });
                function endBtnDrag() { if (drag && drag.moved) suppressClickUntil = Date.now() + 350; drag = null; }
                btn.addEventListener('pointerup', endBtnDrag);
                btn.addEventListener('pointercancel', endBtnDrag);
                menu.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    var o = ev.target && ev.target.closest ? ev.target.closest('[data-dc-rank]') : null;
                    if (!o) return;
                    var inp = document.getElementById(inputId); if (!inp) return;
                    p.close();
                    inp.value = o.getAttribute('data-dc-rank');
                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                    // 点击一个后，另一个下拉框跳到它已经选中的用户位置（关闭时记住，打开时再滚动）。
                    dcRankPickerList.forEach(function (other) {
                        if (other === p) return;
                        other.needScroll = true;
                        if (other.open) { buildMenu(other); scrollSelected(other); }
                    });
                });
                menu.addEventListener('wheel', function (ev) {
                    if (!p.open) return;
                    ev.preventDefault(); ev.stopPropagation();
                    var before = menu.scrollTop, max = Math.max(0, menu.scrollHeight - menu.clientHeight);
                    var next = Math.max(0, Math.min(max, before + (ev.deltaY || ev.deltaX * 0.5)));
                    if (next === before && (ev.deltaY || ev.deltaX)) shake(menu, (ev.deltaY || ev.deltaX) > 0 ? 1 : -1);
                    menu.scrollTop = next;
                }, { passive: false });
                var mDrag = null;
                menu.addEventListener('pointerdown', function (ev) {
                    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
                    mDrag = { x: ev.clientX, top: menu.scrollTop, moved: false };
                });
                menu.addEventListener('pointermove', function (ev) {
                    if (!mDrag) return;
                    var dx = ev.clientX - mDrag.x;
                    if (!mDrag.moved && Math.abs(dx) > 5) { mDrag.moved = true; try { menu.setPointerCapture(ev.pointerId); } catch (e) {} }
                    if (!mDrag.moved) return;
                    var before = menu.scrollTop, max = Math.max(0, menu.scrollHeight - menu.clientHeight);
                    var next = Math.max(0, Math.min(max, mDrag.top - dx * 0.6));
                    if (next === before && Math.abs(dx) > 6) shake(menu, dx > 0 ? 1 : -1);
                    menu.scrollTop = next;
                });
                function endMenuDrag() { if (mDrag && mDrag.moved) suppressClickUntil = Date.now() + 250; mDrag = null; }
                menu.addEventListener('pointerup', endMenuDrag);
                menu.addEventListener('pointercancel', endMenuDrag);
                wrap.addEventListener('click', function (ev) { ev.stopPropagation(); });
                p.refresh = function () {
                    var inp = document.getElementById(inputId);
                    var val = inp ? String(inp.value) : '';
                    var rows = rowsNow(); var nm = '';
                    for (var k = 0; k < rows.length; k++) if (Number(rows[k].rank) === Number(val)) { nm = rows[k].name; break; }
                    btn.textContent = '#' + val + (nm ? ' ' + nm : '') + ' ▾';
                    btn.title = '当前 #' + val + (nm ? ' ' + nm : '') + ' · 点击选择当前榜单的具名用户；滚轮或左右拖动可调节名次';
                    btn.setAttribute('aria-label', labelText + '：#' + val + (nm ? ' ' + nm : ''));
                    if (p.open) { buildMenu(p); scrollSelected(p); }
                };
                dcRankPickerList.push(p); return p;
            }`;
    replace(pickerOld, pickerNew, 'rank picker full rewrite');
    replace(
        "                '.dc-rpbtn{display:inline-block;max-width:190px;padding:2px 8px;border:1px solid var(--line,#2c323d);border-radius:6px;background:var(--panel2,#1e222b);color:var(--text,#e8eaee);font:inherit;font-size:11px;line-height:1.45;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}',",
        "                '.dc-rpbtn{display:inline-block;max-width:190px;padding:2px 8px;border:1px solid var(--line,#2c323d);border-radius:6px;background:var(--panel2,#1e222b);color:var(--text,#e8eaee);font:inherit;font-size:11px;line-height:1.45;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle;touch-action:none;user-select:none}',",
        'rank picker button style'
    );
    replace(
        "                '.dc-rpmenu{position:absolute;left:0;top:calc(100% + 3px);z-index:10001;min-width:190px;max-width:min(310px,80vw);max-height:236px;overflow-y:auto;padding:3px;background:var(--surface,#171a21);border:1px solid var(--line-strong,#2c323d);border-radius:7px;box-shadow:0 10px 28px rgba(0,0,0,.45);scrollbar-width:thin}',",
        "                '.dc-rpmenu{position:absolute;left:0;top:calc(100% + 3px);z-index:10001;min-width:190px;max-width:min(310px,80vw);max-height:236px;overflow-y:auto;overflow-x:hidden;padding:3px;background:var(--surface,#171a21);border:1px solid var(--line-strong,#2c323d);border-radius:7px;box-shadow:0 10px 28px rgba(0,0,0,.45);scrollbar-width:thin;touch-action:none;will-change:transform}',",
        'rank picker menu CSS'
    );
    replace(
        "                '@media (max-width:700px){.dc-rpbtn{max-width:140px}}',",
        "                '@media (max-width:700px){.dc-rpbtn{max-width:140px}}',",
        'rank picker media noop'
    );

    // ---- thigh / swimlane: remove clipped quantities and yellow/blue legacy bars ----
    replace(
        "        var dcColorAnchor = ptsPickRank != null ? ptsPickRank : dcViewerId();\n        var dcColorKeyNow = String(scopeMode) + ':' + String(dcColorAnchor == null ? 'none' : dcColorAnchor);",
        "        var dcColorAnchor = ptsPickRank != null ? ptsPickRank : dcViewerId();\n        var dcColorKeyNow = String(scopeMode) + ':' + String(dcColorAnchor == null ? 'none' : dcColorAnchor);",
        'anchor key no-op check'
    );
    replace(
        "            stats.forEach(function (ss) {\n                var rr = ss.arr || [], prev = null;\n                for (var ri = 0; ri < rr.length; ri++) {\n                    if (rr[ri].t < t0 || rr[ri].t > t1) continue;\n                    if (prev && rr[ri].t > prev.t) {\n                        var rvv = Math.max(0, (rr[ri].v - prev.v) / ((rr[ri].t - prev.t) / 3600e3));\n                        if (rvv > dcRefMax) dcRefMax = rvv;\n                        if (rvv > 0 && rvv < dcRefMin) dcRefMin = rvv;\n                    }\n                    prev = rr[ri];\n                }\n            });",
        "            // 颜色基准只取一次：优先当前选中行；否则取当前默认用户；仍没有就取所有可见行。\n            var sourceRows = stats.filter(function (ss) { return ss.rank === dcColorAnchor; });\n            if (!sourceRows.length) sourceRows = stats;\n            sourceRows.forEach(function (ss) {\n                var rr = ss.arr || [];\n                for (var ri = 1; ri < rr.length; ri++) {\n                    if (rr[ri].t < cutT) continue;\n                    if (rr[ri].t > rr[ri - 1].t) {\n                        var rvv = Math.max(0, (rr[ri].v - rr[ri - 1].v) / ((rr[ri].t - rr[ri - 1].t) / 3600e3));\n                        if (rvv > dcRefMax) dcRefMax = rvv;\n                        if (rvv > 0 && rvv < dcRefMin) dcRefMin = rvv;\n                    }\n                }\n            });",
        'color baseline per selected user full arc'
    );
    replace(
        "            // ★ 对数模式下限制单根柱的跨度：两端最多相差 MAX_DECADES 个数量级。\n            //   否则「从 0 开始」的用户会画成一条横贯全图的超长柱，\n            //   看起来比真正增长量更大的头部用户还长，误导性很强。\n            var MAX_DECADES = 2;\n            var visStart = s.start, visEnd = s.end, clipped = false;\n            if (ptsBarLog) {\n                var hiV = Math.max(s.start, s.end);\n                var loV = Math.min(s.start, s.end);\n                if (hiV > 0) {\n                    var floorV = hiV / Math.pow(10, MAX_DECADES);\n                    if (loV < floorV) {\n                        loV = floorV;\n                        clipped = true;\n                        if (s.end >= s.start) { visStart = loV; visEnd = hiV; }\n                        else { visStart = hiV; visEnd = loV; }\n                    }\n                }\n            }\n            var x1 = xAtVal(visStart);\n            var x2 = xAtVal(visEnd);",
        "            var visStart = s.start, visEnd = s.end, clipped = false;\n            var x1 = xAtVal(visStart);\n            var x2 = xAtVal(visEnd);",
        'remove swimlane quantity clipper'
    );
    replace(
        "            // 泳道：整行一条淡底，区间按增速上色（蓝 → 橙）\n            var dcRate = dcSpanH > 0 ? Math.max(0, (s.end - s.start) / dcSpanH) : 0;\n            var dcT = dcRateMax > 0 ? Math.log1p(dcRate) / Math.log1p(dcRateMax) : 0;\n            var dcHue = Math.round(212 - 192 * dcT);\n            ctx.save();\n            ctx.globalAlpha = isPicked ? 0.55 : (isHover ? 0.42 : 0.22);\n            ctx.fillStyle = dcCv('grid');\n            ctx.beginPath();\n            if (dcRound) ctx.roundRect(padL, padT + r * rowH + 1, plotW, Math.max(2, rowH - 2), Math.min(5, rowH / 3)); else ctx.rect(padL, padT + r * rowH + 1, plotW, Math.max(2, rowH - 2));\n            ctx.fill();\n            ctx.restore();\n            // 逐格颜色已在上面绘制；无采样点时保留一条中性底条。\n            if (!cellPts || cellPts.length < 2) {\n                ctx.fillStyle = 'hsla(52,78%,52%,' + (isPicked ? '0.8' : '0.55') + ')';\n                ctx.beginPath();\n                if (dcRound) ctx.roundRect(left, cy - barH / 2, w, barH, Math.min(barH / 2, 6)); else ctx.rect(left, cy - barH / 2, w, barH);\n                ctx.fill();\n            }\n            if (isPicked) { ctx.strokeStyle = dcCv('text'); ctx.lineWidth = 1.2; ctx.stroke(); }\n\n            // 被截断的左端画一个小三角，提示「实际起点比这更靠左」\n            if (clipped) {\n                ctx.fillStyle = isPicked ? dcCv('text') : dcCv('accent-90');\n                ctx.beginPath();\n                ctx.moveTo(left - 4.5, cy);\n                ctx.lineTo(left + 1, cy - 3.5);\n                ctx.lineTo(left + 1, cy + 3.5);\n                ctx.closePath();\n                ctx.fill();\n            }",
        "            if (isPicked) { ctx.strokeStyle = dcCv('text'); ctx.lineWidth = 1.2; ctx.beginPath(); if (dcRound) ctx.roundRect(left, cy - barH / 2, w, barH, Math.min(barH / 2, 6)); else ctx.rect(left, cy - barH / 2, w, barH); ctx.stroke(); }",
        'remove legacy yellow blue bar'
    );
    // fix ordering: cellPts declared after use in old code, declare before and remove later declaration
    replace(
        "            // 整行悬停/选中的淡色矩形（有效点击范围 = 整行左右到底）",
        "            var cellPts = [];\n            // 整行悬停/选中的淡色矩形（有效点击范围 = 整行左右到底）",
        'declare cellPts before legacy block'
    );
    replace(
        "            // dc: 竖线之间按逐段速度逐格上色；颜色由当前榜单/选中用户建立的一次性标尺决定。\n            var cellPts = [];\n            for (var ci = 0; ci < samples.length; ci++) {\n                var cvv = valAt(s.arr, samples[ci]);\n                if (cvv != null) cellPts.push({ t: samples[ci], v: cvv });\n            }",
        "            // dc: 竖线之间按逐段速度逐格上色，头尾严格按时间选区裁剪。\n            var cellBoundary = [t0].concat(samples.filter(function (st) { return st > t0 && st < t1; }), [t1]);\n            for (var ci = 0; ci < cellBoundary.length; ci++) {\n                var cvv = valAt(s.arr, cellBoundary[ci]);\n                // 选区最左早于首条记录/榜单起点时，补用首条有记录的值，避免第一格被跳过。\n                if (cvv == null) cvv = firstAfterCut(s.arr);\n                if (cvv != null) cellPts.push({ t: cellBoundary[ci], v: cvv, edge: ci === 0 || ci === cellBoundary.length - 1 });\n            }",
        'edge clipped cell points'
    );
    // ensure cellPts null declaration not conflicting with later var (var is fine but our lines use var cellPts=[] not cellPts=cellBoundary). patch above only changed body, still var declaration. fine.
    // remove end-of-sample push in buildSampleTimes (clipped t1), keep t0/t1 boundaries via clipping loop
    replace(
        "        if (!samples.length || samples[samples.length - 1] < t1 - 60e3) samples.push(t1);\n        if (samples.length < 2) samples.push(t1);",
        "        // 后续格子绘制会自动补上 t0/t1 边界，这里不把 t1 当成采样点。\n        if (!samples.length) samples.push(t0);",
        'do not force sample at t1'
    );
    // color key should include anchor full data not time range, so adjust drawPtsBars baseline to full history from selected row (already sourceRows full instead of time filter)
    // remove 'fold' quantity arrow in legend if exists: patch52 probably added "折叠数量级"; inspect generated later

    // ---- Pie stats overlay move up / height ----
    replace(
        "        statsEl.style.cssText = 'position:absolute;left:6px;right:6px;top:0;height:44px;z-index:4;' +",
        "        statsEl.style.cssText = 'position:absolute;left:6px;right:6px;top:0;height:32px;z-index:4;' +",
        'pie stats overlay lower height'
    );
    replace(
        "            'font:11px/1.45 system-ui,sans-serif;color:var(--text-2,#a6adbb);user-select:text;-webkit-user-select:text;' +\n            'cursor:text;display:none;padding:2px 175px 0 2px;pointer-events:auto;';",
        "            'font:11px/1.3 system-ui,sans-serif;color:var(--text-2,#a6adbb);user-select:text;-webkit-user-select:text;' +\n            'cursor:text;display:none;padding:0 175px 0 2px;pointer-events:auto;';",
        'pie stats overlay compact line-height'
    );
    // pie padT increase from 46 to 56 only for pie; bars keep 46
    replace(
        "        var padT = (viewMode === 'pie' || viewMode === 'bars') ? 46 : (viewMode === 'activity' ? 24 : 16);",
        "        var padT = (viewMode === 'pie') ? 58 : (viewMode === 'bars' ? 46 : (viewMode === 'activity' ? 24 : 16));",
        'pie top padding'
    );
    // stats panel third lines might still overflow 32px (3 lines ~43px). Move baseline up by top: -8? Keep stats overlay to 44 and set pie padT 64. Let's not shrink if three lines; restore 44 and padT 64.
    replace(
        "        statsEl.style.cssText = 'position:absolute;left:6px;right:6px;top:0;height:32px;z-index:4;' +",
        "        statsEl.style.cssText = 'position:absolute;left:6px;right:6px;top:0;height:44px;z-index:4;' +",
        'restore stats height'
    );
    replace(
        "            'font:11px/1.3 system-ui,sans-serif;color:var(--text-2,#a6adbb);user-select:text;-webkit-user-select:text;' +\n            'cursor:text;display:none;padding:0 175px 0 2px;pointer-events:auto;';",
        "            'font:11px/1.3 system-ui,sans-serif;color:var(--text-2,#a6adbb);user-select:text;-webkit-user-select:text;' +\n            'cursor:text;display:none;padding:2px 175px 0 2px;pointer-events:auto;';",
        'restore stats padding'
    );
    replace(
        "        var padT = (viewMode === 'pie') ? 58 : (viewMode === 'bars' ? 46 : (viewMode === 'activity' ? 24 : 16));",
        "        var padT = (viewMode === 'pie') ? 64 : (viewMode === 'bars' ? 46 : (viewMode === 'activity' ? 24 : 16));",
        'pie top padding 64'
    );
    // block hover stats in pie uses my<46; update to padT? Already 46 only used for hit; not issue.
};
