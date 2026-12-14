    // ================= dc: 引擎更新展示模式（每用户可配置） =================
    // band = 按当时引擎类型着色的浅色背景铺满到下一次更新；fade = 事件后一小段向右渐隐；line = 原来的竖虚线；off = 关闭
    var ENGINE_STYLE_KEY = 'wfsim-hist-engine-style-v1';
    var ENGINE_STYLE_OPTIONS = [
        { key: 'band', label: '类型背景' },
        { key: 'fade', label: '渐隐矩形' },
        { key: 'line', label: '竖线' },
        { key: 'off', label: '关闭' }
    ];
    var engineStyle = 'band';
    try {
        var es0 = localStorage.getItem(ENGINE_STYLE_KEY);
        for (var es1 = 0; es1 < ENGINE_STYLE_OPTIONS.length; es1++) {
            if (ENGINE_STYLE_OPTIONS[es1].key === es0) engineStyle = es0;
        }
    } catch (e) { /* ignore */ }
    var engineStyleMi = null;

    function engineStyleLabel(key) {
        for (var i = 0; i < ENGINE_STYLE_OPTIONS.length; i++) {
            if (ENGINE_STYLE_OPTIONS[i].key === key) return ENGINE_STYLE_OPTIONS[i].label;
        }
        return '类型背景';
    }
    function engineKindText(kind) {
        return kind === 'native' ? 'AVX2' : '官方';
    }
    function engineKindColor(kind, alpha) {
        return kind === 'native'
            ? 'rgba(74,158,255,' + alpha + ')'
            : 'rgba(224,164,58,' + alpha + ')';
    }
    function refreshEngineStyleMenu() {
        if (!engineStyleMi) return;
        engineStyleMi.textContent = '引擎标记:' + engineStyleLabel(engineStyle);
        engineStyleMi.style.color = engineStyle === 'off' ? '#8b93a3' : '#e8eaee';
    }
    function setEngineStyle(key, persist) {
        var valid = false;
        for (var vi = 0; vi < ENGINE_STYLE_OPTIONS.length; vi++) {
            if (ENGINE_STYLE_OPTIONS[vi].key === key) { valid = true; break; }
        }
        engineStyle = valid ? key : 'band';
        if (persist) {
            try { localStorage.setItem(ENGINE_STYLE_KEY, engineStyle); } catch (e) {}
        }
        refreshEngineStyleMenu();
        if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory);
    }

    function drawEngineLegend(ctx, padL, padT, plotW, style) {
        // 放在绘图区上方，和左侧增速最大值同一行；x 坐标保持不变
        var x = padL + 8, y = Math.max(8, padT - 12);
        ctx.save();
        ctx.font = '8.5px system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        function label(kind, lx, text) {
            ctx.fillStyle = engineKindColor(kind, 0.72);
            ctx.fillText(text, lx, y);
        }
        var desc = '';
        if (style === 'band' || style === 'fade') {
            ctx.fillStyle = engineKindColor('native', 0.55);
            ctx.fillRect(x, y - 4, 8, 8);
            label('native', x + 12, 'AVX2');
            ctx.fillStyle = engineKindColor('upstream', 0.55);
            ctx.fillRect(x + 48, y - 4, 8, 8);
            label('upstream', x + 60, '官方');
            desc = style === 'band'
                ? '背景颜色指示当时生效的引擎'
                : '色带颜色指示当时生效的引擎';
        } else if (style === 'line') {
            ctx.strokeStyle = engineKindColor('native', 0.8);
            ctx.setLineDash([2, 3]);
            ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke();
            ctx.setLineDash([]);
            label('native', x + 6, 'AVX2');
            ctx.strokeStyle = engineKindColor('upstream', 0.9);
            ctx.setLineDash([5, 3]);
            ctx.beginPath(); ctx.moveTo(x + 46, y - 4); ctx.lineTo(x + 46, y + 4); ctx.stroke();
            ctx.setLineDash([]);
            label('upstream', x + 52, '官方');
            desc = '虚线颜色指示当时生效的引擎';
        }
        if (desc) {
            ctx.font = '8px system-ui, sans-serif';
            ctx.fillStyle = 'rgba(160,170,185,0.8)';
            ctx.fillText(desc, x + (style === 'line' ? 78 : 84), y);
        }
        ctx.restore();
    }

    function drawEngineStatus(ctx, padL, padT, plotW, style) {
        if (style === 'off' || !engineInfo) return;
        var kind = null;
        if (engineInfo.fallback) kind = 'upstream';
        else if (engineInfo.native && engineInfo.upstream && engineInfo.native.engine === engineInfo.upstream.engine) kind = 'native';
        else if (engineInfo.upstream && !engineInfo.native) kind = 'upstream';
        if (!kind) return;
        var text = kind === 'upstream' ? '当前引擎：官方' : '当前引擎：AVX2';
        ctx.save();
        ctx.font = '9px system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        var y = Math.max(8, padT - 12);
        ctx.fillStyle = engineKindColor(kind, 0.95);
        ctx.fillText(text, padL + plotW - 4, y);
        ctx.restore();
    }

    function drawEngineBandFill(ctx, x1, x2, padT, plotH, kind) {
        var w = Math.max(0, x2 - x1);
        if (!(w > 0.5)) return;
        // 蓝=AVX2，橙=官方；没有官方记录时整段就是蓝色
        ctx.fillStyle = engineKindColor(kind, 0.055);
        ctx.fillRect(x1, padT, w, plotH);
    }

    function drawEngineBands(ctx, padL, padT, plotW, plotH, xAt, t0, t1) {
        var evs = engineEvents.slice().sort(function (a, b) { return a.t - b.t; });
        if (!evs.length) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, padT, plotW, plotH);
        ctx.clip();
        var cur = t0;
        // 颜色只由“当时生效的引擎类型”决定：蓝=AVX2，橙=官方
        var kind = evs.length ? (evs[0].kind || 'native') : 'native';
        for (var i = 0; i < evs.length; i++) {
            if (evs[i].t <= t0) kind = evs[i].kind || 'native';
            else break;
        }
        for (var j = 0; j < evs.length; j++) {
            var ev = evs[j];
            var at = Math.max(t0, ev.t);
            if (at > cur) drawEngineBandFill(ctx, xAt(cur), xAt(at), padT, plotH, kind);
            cur = Math.max(cur, at);
            kind = ev.kind || 'native';
        }
        if (cur < t1) drawEngineBandFill(ctx, xAt(cur), xAt(t1), padT, plotH, kind);
        ctx.restore();
    }

    function drawEngineFade(ctx, padL, padT, plotW, plotH, xAt, t0, t1) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, padT, plotW, plotH);
        ctx.clip();
        for (var i = 0; i < engineEvents.length; i++) {
            var ev = engineEvents[i];
            var tt = Number(ev && ev.t);
            if (!isFinite(tt) || tt < t0 || tt > t1) continue;
            var x = xAt(tt);
            if (!isFinite(x) || x < padL - 1 || x > padL + plotW + 1) continue;
            var w = Math.min(64, padL + plotW - x);
            if (w <= 0) continue;
            // 铺满整个绘图高度，颜色比之前更淡，向右渐隐
            var g = ctx.createLinearGradient(x, 0, x + w, 0);
            g.addColorStop(0, engineKindColor(ev.kind, 0.045));
            g.addColorStop(1, engineKindColor(ev.kind, 0));
            ctx.fillStyle = g;
            ctx.fillRect(x, padT, w, plotH);
        }
        ctx.restore();
    }

    function drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, style) {
        var evs = engineEvents.slice().sort(function (a, b) { return a.t - b.t; });
        if (!evs.length) return;
        ctx.save();
        ctx.font = '8px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        // 放在图例下方，避免和左上角图例重叠；AVX2 上移，夹在“近一小时放大”和“官方”之间
        var lastKind = null;
        var first = true;
        function drawAt(kind, x) {
            var lx = Math.max(padL + 2, Math.min(x + 2, padL + plotW - 20));
            var labelY = padT + (kind === 'native' ? 20 : 30);
            ctx.fillStyle = engineKindColor(kind, 0.82);
            if (style === 'line') {
                ctx.save();
                ctx.translate(lx + 4, labelY);
                ctx.rotate(Math.PI / 2);
                ctx.fillText(engineKindText(kind), 0, 0);
                ctx.restore();
            } else {
                ctx.fillText(engineKindText(kind), lx, labelY);
            }
        }
        // 三种模式一致：选区左端已经落在某个引擎区间内时，先标当前生效的引擎
        var kindStart = null;
        for (var s = 0; s < evs.length; s++) {
            if (Number(evs[s].t) <= t0) kindStart = evs[s].kind || 'native';
            else break;
        }
        // 选区左端已经在某个引擎区间里才在左端标；否则等第一个可见事件
        if (kindStart) {
            drawAt(kindStart, padL + 2);
            lastKind = kindStart;
            first = false;
        }
        for (var i = 0; i < evs.length; i++) {
            var ev = evs[i];
            var tt = Number(ev && ev.t);
            if (!isFinite(tt) || tt < t0 || tt > t1) continue;
            var x = xAt(tt);
            if (!isFinite(x) || x < padL - 1 || x > padL + plotW + 1) continue;
            var kind = ev.kind || 'native';
            // 和上一个引擎相同就不重复标；但选区里第一个可见范围一定标
            if (!first && kind === lastKind) continue;
            drawAt(kind, x);
            lastKind = kind;
            first = false;
        }
        ctx.restore();
    }

    function drawEngineMarksV2(ctx, padL, padT, plotW, plotH, xAt, t0, t1) {
        if (engineStyle === 'off' || !engineEvents || !engineEvents.length) return;
        if (engineStyle === 'band') {
            drawEngineBands(ctx, padL, padT, plotW, plotH, xAt, t0, t1);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'band');
        } else if (engineStyle === 'fade') {
            drawEngineFade(ctx, padL, padT, plotW, plotH, xAt, t0, t1);
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'fade');
        } else {
            // line：保留原来的竖虚线，文字统一成 AVX2 / 官方
            for (var i = 0; i < engineEvents.length; i++) {
                var ev = engineEvents[i];
                var tt = Number(ev && ev.t);
                if (!isFinite(tt) || tt < t0 || tt > t1) continue;
                var x = xAt(tt);
                if (!isFinite(x) || x < padL - 1 || x > padL + plotW + 1) continue;
                var native = ev.kind === 'native';
                var color = native ? engineKindColor('native', 0.78) : engineKindColor('upstream', 0.88);
                ctx.save();
                ctx.strokeStyle = color;
                ctx.lineWidth = 1;
                ctx.setLineDash(native ? [2, 3] : [5, 3]);
                ctx.beginPath();
                ctx.moveTo(x, padT + 3);
                ctx.lineTo(x, padT + plotH - 2);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.moveTo(x - 3, padT);
                ctx.lineTo(x + 3, padT);
                ctx.lineTo(x, padT + 5);
                ctx.fill();
                ctx.restore();
            }
            drawEngineTypeLabels(ctx, padL, padT, plotW, xAt, t0, t1, 'line');
        }
        drawEngineLegend(ctx, padL, padT, plotW, engineStyle);
        drawEngineStatus(ctx, padL, padT, plotW, engineStyle);
    }
    drawEngineMarks = drawEngineMarksV2;

    engineStatusText = function () {
        if (!engineInfo) return '';
        var up = engineInfo.upstream ? String(engineInfo.upstream.engine || '').slice(0, 4) : '';
        var nat = engineInfo.native ? String(engineInfo.native.engine || '').slice(0, 4) : '';
        if (engineInfo.fallback) return '引擎 ' + (up || '?') + ' · 官方回退';
        if (nat) return '引擎 ' + nat + ' · AVX2 就绪';
        return up ? '引擎 ' + up + ' · 官方' : '';
    };

    function installEngineStyleMenu() {
        var menu = document.getElementById(PANEL_ID + '-datamenu');
        if (!menu || menu.querySelector('[data-mi="enginestyle"]')) return;
        var importEl = menu.querySelector('[data-mi="import"]');
        var item = document.createElement('div');
        item.className = PANEL_ID + '-mi';
        item.setAttribute('data-mi', 'enginestyle');
        item.style.cssText = 'padding:4px 8px;border-radius:4px;cursor:pointer;color:#e8eaee;white-space:nowrap;user-select:none;';
        item.title = '点击切换：类型背景 / 渐隐矩形 / 竖线 / 关闭';
        item.addEventListener('mouseenter', function () { item.style.background = '#262b35'; });
        item.addEventListener('mouseleave', function () { item.style.background = 'transparent'; });
        item.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var cur = 0;
            for (var i = 0; i < ENGINE_STYLE_OPTIONS.length; i++) {
                if (ENGINE_STYLE_OPTIONS[i].key === engineStyle) cur = i;
            }
            setEngineStyle(ENGINE_STYLE_OPTIONS[(cur + 1) % ENGINE_STYLE_OPTIONS.length].key, true);
        });
        var before = importEl ? (importEl.previousElementSibling || importEl) : null;
        if (before) menu.insertBefore(item, before);
        else menu.appendChild(item);
        engineStyleMi = item;
        refreshEngineStyleMenu();
    }
    setTimeout(installEngineStyleMenu, 0);
    setTimeout(installEngineStyleMenu, 800);
    setInterval(installEngineStyleMenu, 1500);
    if (lastRenderHistory && lastRenderHistory.length) render(lastRenderHistory);
