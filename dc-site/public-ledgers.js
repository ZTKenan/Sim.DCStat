/* Sim.DCStat · 公开的本人授权小时曲线（只读；数据来自本站 /api/public-ledgers） */
(function () {
    'use strict';
    var PUB_KEY = 'wfsim-dc-publication-v1', HOUR = 3600e3;
    var ledgers = [], selectedId = null, detail = null, mode = 'hour', hover = null, loading = false, geom = null;
    function $(id) { return document.getElementById(id); }
    function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function fmtNum(v) { var n = Number(v) || 0; try { return Math.round(n).toLocaleString('zh-CN'); } catch (e) { return String(Math.round(n)); } }
    function parseHour(h) { return Date.parse(h + ':00:00Z'); }
    function fmtHour(h) { return String(h || '').replace('T', ' ') + ':00'; }
    function fmtLocal(ms) { try { return new Date(Number(ms)).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); } catch (e) { return String(ms); } }
    function fmtAxis(v) { var a = Math.abs(v); if (a >= 1e8) return (v / 1e8).toFixed(1).replace(/\.0$/, '') + '亿'; if (a >= 1e4) return (v / 1e4).toFixed(1).replace(/\.0$/, '') + '万'; if (a >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k'; return String(Math.round(v * 100) / 100); }
    function fmtUtcLabel(t, span) { var d = new Date(t); if (span <= 2 * 864e5) return String(d.getUTCHours()).padStart(2, '0') + ':00'; if (span <= 370 * 864e5) return (d.getUTCMonth() + 1) + '-' + String(d.getUTCDate()).padStart(2, '0') + ' ' + String(d.getUTCHours()).padStart(2, '0') + ':00'; return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); }
    function setStatus(text, err) { var el = $('pp-status'); el.textContent = text || ''; el.className = 'pp-status' + (text ? ' show' : '') + (err ? ' err' : ''); }
    function ownPublication() {
        try { var p = JSON.parse(localStorage.getItem(PUB_KEY) || 'null'); if (p && /^[a-f0-9]{32}$/.test(String(p.id || '')) && typeof p.manageToken === 'string' && p.manageToken.indexOf('wfsim_dc_pub_') === 0) return p; } catch (e) {}
        return null;
    }

    function renderList() {
        $('pp-count').textContent = String(ledgers.length);
        $('pp-list').innerHTML = ledgers.map(function (l) {
            var tail = l.hoursCount ? fmtNum(l.hoursCount) + ' 小时 · ' + fmtNum(l.points) + ' 分' : '已公开 · 等待第一个完整小时';
            return '<button type="button" class="pp-person" data-id="' + esc(l.id) + '" aria-pressed="' + (l.id === selectedId ? 'true' : 'false') + '"><b>' + esc(l.label || '已授权的本人') + '</b><small>' + tail + '</small><small>更新 ' + esc(fmtLocal(l.updatedAt)) + '</small></button>';
        }).join('');
    }
    function showEmpty(message) {
        $('pp-detail').hidden = true; $('pp-empty').hidden = false;
        if (message) $('pp-empty').querySelector('h2').textContent = message;
    }
    function updateOwner() {
        var p = ownPublication(); $('pp-owner').hidden = !(p && detail && p.id === detail.id);
    }
    function renderDetail() {
        if (!detail) return;
        $('pp-detail').hidden = false; $('pp-empty').hidden = true;
        $('pp-name').textContent = detail.label || '已授权的本人';
        $('pp-handle').textContent = detail.username ? '@' + detail.username + ' · 由本人明确选择公开 · 可随时取消' : '由本人明确选择公开 · 可随时取消';
        $('pp-kind').textContent = '本人授权公开 · 从 ' + fmtHour(detail.startHour) + ' UTC 起';
        $('pp-from').textContent = fmtHour(detail.startHour);
        $('pp-hours').textContent = fmtNum(detail.hoursCount) + ' 小时';
        $('pp-points').textContent = fmtNum(detail.points) + ' 分';
        $('pp-updated').textContent = fmtLocal(detail.updatedAt) + ' 本地';
        var hrs = Array.isArray(detail.hours) ? detail.hours : [];
        $('pp-tablebody').innerHTML = hrs.map(function (h) { return '<tr><td>' + esc(fmtHour(h.hour)) + '</td><td>' + fmtNum(h.points) + '</td></tr>'; }).join('');
        $('pp-tablesum').textContent = '查看公开数据表（' + fmtNum(hrs.length) + ' 行）';
        Array.prototype.forEach.call(document.querySelectorAll('[data-pp-mode]'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-pp-mode') === mode ? 'true' : 'false'); });
        $('pp-note').textContent = mode === 'hour' ? '每个点都是官方实际返回的整点记录；相邻小时用线连接，没有记录的地方留空，不补 0。' : '只累加官方实际返回的逐小时合计；没有新记录的时段保持水平，不替空白时间造增长。';
        updateOwner(); draw();
    }

    async function fetchDetail(id) {
        var res = await fetch('/api/public-ledgers/' + encodeURIComponent(id), { credentials: 'omit', cache: 'no-store' });
        if (!res.ok) return null; var j = await res.json(); return j && j.ok ? j.ledger : null;
    }
    async function refreshList(initial) {
        if (loading) return; loading = true;
        try {
            var res = await fetch('/api/public-ledgers', { credentials: 'omit', cache: 'no-store' }); if (!res.ok) throw Error('HTTP ' + res.status);
            var j = await res.json(); if (!j || !j.ok || !Array.isArray(j.ledgers)) throw Error('bad list');
            var before = selectedId; ledgers = j.ledgers;
            var wanted = selectedId || decodeURIComponent(location.hash.slice(1));
            var row = ledgers.find(function (x) { return x.id === wanted; }) || ledgers[0] || null;
            if (!row) { selectedId = null; detail = null; renderList(); updateOwner(); $('pp-detail').hidden = true; showEmpty(before && !initial ? '这条记录已取消公开或过期' : ''); if (location.hash) history.replaceState(null, '', location.pathname); return; }
            selectedId = row.id; renderList();
            var d = await fetchDetail(selectedId);
            if (!d) { selectedId = null; detail = null; history.replaceState(null, '', location.pathname); loading = false; setStatus('这条公开记录已取消公开或过期，已从本站删除。', false); return refreshList(false); }
            if (before && before !== d.id && !initial) setStatus('原来查看的记录已取消公开或过期，已换到下一条。', false);
            detail = d; try { history.replaceState(null, '', '#' + d.id); } catch (e) {}
            renderDetail();
        } catch (e) { setStatus('读取公开列表失败，请稍后点“刷新”再试。' + (e && e.message ? '（' + e.message + '）' : ''), true); }
        finally { loading = false; }
    }

    async function unpublishOwn() {
        var p = ownPublication(); if (!p || !detail || p.id !== detail.id) return;
        var btn = $('pp-unpublish'); btn.disabled = true; setStatus('正在取消公开并删除本站副本…', false);
        try {
            var res = await fetch('/api/public-ledgers/unpublish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', cache: 'no-store', body: JSON.stringify({ id: p.id, manageToken: p.manageToken }) });
            var j = await res.json().catch(function () { return null; });
            if (!res.ok || !j || !j.ok) { throw Error(j && j.error === 'bad_manage_token' ? '本机的撤回凭据已失效；请回首页重新连接并取消公开' : 'HTTP ' + res.status); }
            try { localStorage.removeItem(PUB_KEY); } catch (e) {}
            selectedId = null; detail = null; history.replaceState(null, '', location.pathname);
            setStatus('已取消公开，并删除了本站列表、公开页和数据文件中的这条记录。', false);
            loading = false; await refreshList(false);
        } catch (e) { setStatus('取消公开没有完成：' + (e && e.message || '网络错误') + '。记录仍保持公开。', true); btn.disabled = false; }
    }

    function niceStep(raw) { if (!(raw > 0)) return 1; var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)); var n = raw / p; var m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10; return m * p; }
    function draw() {
        var plot = $('pp-plot'), canvas = $('pp-canvas'), box = plot.getBoundingClientRect(), w = Math.floor(box.width), h = Math.floor(box.height);
        if (!detail || w < 30 || h < 30) return;
        var dpr = Math.min(window.devicePixelRatio || 1, 2); if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
        var ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
        var hrs = detail.hours || [], empty = $('pp-chartempty');
        if (!hrs.length) { empty.textContent = '已经选择公开，还在等第一个完整小时的官方账本记录。'; empty.hidden = false; $('pp-tip').hidden = true; geom = null; return; }
        empty.hidden = true;
        var times = [], vals = [], run = 0; for (var i = 0; i < hrs.length; i++) { var pts = Number(hrs[i].points) || 0; run += pts; times.push(parseHour(hrs[i].hour)); vals.push(mode === 'cum' ? run : pts); }
        var t0 = times[0], t1 = times[times.length - 1], span = Math.max(HOUR, t1 - t0), n = times.length;
        var css = function (name, fallback) { try { return getComputedStyle(canvas).getPropertyValue(name).trim() || fallback; } catch (e) { return fallback; } };
        var accent = '#4a9eff', text = '#a6adbb', muted = '#8b93a3', line = 'rgba(139,147,163,.2)';
        var padL = w < 430 ? 46 : 58, padR = 15, padT = 15, padB = 33, left = padL, right = w - padR, top = padT, bottom = h - padB, pw = Math.max(20, right - left), ph = Math.max(20, bottom - top);
        var maxV = 0; for (i = 0; i < n; i++) if (vals[i] > maxV) maxV = vals[i];
        var step = niceStep(maxV > 0 ? maxV / 4 : 1), topV = step * Math.max(1, Math.ceil(maxV / step)); if (!(topV > 0)) topV = 1;
        function xAt(t) { return n === 1 || t1 === t0 ? left + pw / 2 : left + (t - t0) / span * pw; }
        function yAt(v) { return bottom - Math.max(0, Math.min(topV, v)) / topV * ph; }
        ctx.font = '10.5px system-ui, "Segoe UI", sans-serif'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        for (var tv = 0; tv <= topV + step * 1e-6; tv += step) { var yy = yAt(tv) + 0.5; ctx.strokeStyle = line; ctx.globalAlpha = tv === 0 ? 1 : 0.75; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(right, yy); ctx.stroke(); ctx.globalAlpha = 1; ctx.fillStyle = muted; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(fmtAxis(tv), left - 7, yy); }
        var tickCount = w < 430 ? 4 : 5, prev = null; for (var q = 0; q < tickCount; q++) { var tt = n === 1 ? t0 : t0 + (t1 - t0) * q / (tickCount - 1); if (prev !== null && tt === prev) continue; prev = tt; var xx = xAt(tt); ctx.globalAlpha = 0.45; ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(xx + 0.5, top); ctx.lineTo(xx + 0.5, bottom); ctx.stroke(); ctx.globalAlpha = 1; ctx.fillStyle = muted; ctx.textBaseline = 'top'; ctx.textAlign = q === 0 ? 'left' : (q === tickCount - 1 ? 'right' : 'center'); ctx.fillText(fmtUtcLabel(tt, span), xx, bottom + 8); }
        ctx.strokeStyle = accent; ctx.fillStyle = accent; ctx.lineWidth = 2.2; ctx.beginPath();
        if (mode === 'cum') { ctx.moveTo(xAt(times[0]), yAt(vals[0])); for (i = 1; i < n; i++) { ctx.lineTo(xAt(times[i]), yAt(vals[i - 1])); ctx.lineTo(xAt(times[i]), yAt(vals[i])); } ctx.stroke(); }
        else { for (i = 0; i < n; i++) { if (i === 0) ctx.moveTo(xAt(times[i]), yAt(vals[i])); else if (times[i] - times[i - 1] === HOUR) ctx.lineTo(xAt(times[i]), yAt(vals[i])); else ctx.moveTo(xAt(times[i]), yAt(vals[i])); } ctx.stroke(); }
        for (i = 0; i < n; i++) { if (mode === 'cum' && n > 220 && i !== n - 1 && i !== 0) continue; ctx.beginPath(); ctx.arc(xAt(times[i]), yAt(vals[i]), mode === 'hour' || i === n - 1 ? 2.0 : 1.3, 0, Math.PI * 2); ctx.fill(); }
        geom = { left: left, right: right, top: top, bottom: bottom, pw: pw, xAt: xAt, yAt: yAt, times: times, vals: vals, t0: t0, t1: t1, span: span, w: w, h: h, n: n };
        if (hover != null && hover >= 0 && hover < n) { ctx.save(); ctx.strokeStyle = accent; ctx.globalAlpha = 0.55; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(xAt(times[hover]) + 0.5, top); ctx.lineTo(xAt(times[hover]) + 0.5, bottom); ctx.stroke(); ctx.restore(); ctx.fillStyle = accent; ctx.strokeStyle = '#12151b'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(xAt(times[hover]), yAt(vals[hover]), 4.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); showTip(hover); }
    }
    function showTip(i) {
        if (!geom || !detail) return; var tip = $('pp-tip'), h = detail.hours[i]; if (!h) return;
        var out = '<b>' + esc(fmtHour(h.hour)) + ' UTC</b><span>这一小时官方合计 <em>' + fmtNum(h.points) + '</em> 分</span>';
        if (mode === 'cum') out += '<span>累计（公开后的实际记录） <em>' + fmtNum(geom.vals[i]) + '</em> 分</span>';
        if (mode === 'hour' && Number(h.points) === 0) out += '<span>官方返回的 0 分记录，不是缺失</span>';
        tip.innerHTML = out; tip.hidden = false;
        var x = geom.xAt(geom.times[i]), tw = tip.offsetWidth || 190, th = tip.offsetHeight || 65;
        var l = x + 14; if (l + tw > geom.w - 4) l = x - tw - 14; if (l < 4) l = 4; var t = Math.max(4, Math.min(geom.h - th - 4, 24));
        tip.style.left = l + 'px'; tip.style.top = t + 'px';
    }
    function nearestIndex(clientX) {
        if (!geom) return null; var box = $('pp-canvas').getBoundingClientRect(), px = clientX - box.left; if (px < geom.left - 8 || px > geom.right + 8) return null;
        var lo = 0, hi = geom.n - 1; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (geom.xAt(geom.times[mid]) < px) lo = mid; else hi = mid; }
        return Math.abs(geom.xAt(geom.times[lo]) - px) <= Math.abs(geom.xAt(geom.times[hi]) - px) ? lo : hi;
    }
    function init() {
        $('pp-reload').addEventListener('click', function () { setStatus('', false); refreshList(false); });
        $('pp-list').addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('.pp-person') : null; if (!b) return; var id = b.getAttribute('data-id'); if (!id || id === selectedId) return; selectedId = id; detail = null; hover = null; $('pp-tip').hidden = true; history.replaceState(null, '', '#' + id); refreshList(false); });
        Array.prototype.forEach.call(document.querySelectorAll('[data-pp-mode]'), function (b) { b.addEventListener('click', function () { mode = b.getAttribute('data-pp-mode'); hover = null; $('pp-tip').hidden = true; if (detail) renderDetail(); }); });
        $('pp-unpublish').addEventListener('click', unpublishOwn);
        var canvas = $('pp-canvas');
        canvas.addEventListener('pointermove', function (e) { var idx = nearestIndex(e.clientX); if (idx == null) { hover = null; $('pp-tip').hidden = true; draw(); return; } hover = idx; draw(); });
        canvas.addEventListener('pointerleave', function () { hover = null; $('pp-tip').hidden = true; draw(); });
        var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { $('pp-tip').hidden = true; draw(); }, 130); });
        window.addEventListener('hashchange', function () { var id = decodeURIComponent(location.hash.slice(1)); if (id && id !== selectedId) { selectedId = id; detail = null; refreshList(false); } });
        document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshList(false); });
        setInterval(function () { if (!document.hidden && !loading) refreshList(false); }, 30000);
        refreshList(true);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
