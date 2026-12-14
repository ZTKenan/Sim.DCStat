// One-shot patcher: configurable rate smoothing (off / current / engine-isolated),
// smoothing window, and rate sample display interval. Applies the same edits to
// the served vendor script and the standalone userscript.
const fs = require('fs');

const files = [
  'dc-site/vendor/wfsim-userscript.js',
  'dc-site/download/wfsim-contrib-stats.user.js'
];

const helpers = `
    // ================= dc: 增速平滑设置（所有用户可配置） =================
    var DC_RATE_CFG_KEY = 'wfsim-hist-rate-smooth-v1';
    var DC_RATE_MODE_OPTIONS = [
        { key: 'off', label: '不平滑' },
        { key: 'current', label: '现有平滑' },
        { key: 'engine', label: '按引擎隔离' }
    ];
    var DC_RATE_WINDOW_HOURS = [1, 2, 4, 6, 8];
    var DC_RATE_SAMPLE_MIN = [10, 20, 30, 60, 120];
    function dcRateSettings() {
        var mode = 'current', wh = 4, sm = 10;
        try {
            var o = JSON.parse(localStorage.getItem(DC_RATE_CFG_KEY) || 'null');
            if (o && typeof o === 'object') {
                for (var i = 0; i < DC_RATE_MODE_OPTIONS.length; i++) {
                    if (DC_RATE_MODE_OPTIONS[i].key === o.mode) { mode = o.mode; break; }
                }
                if (isFinite(o.windowH)) wh = Math.max(1, Math.min(24, Number(o.windowH)));
                if (isFinite(o.sampleMin)) sm = Math.max(1, Math.min(180, Number(o.sampleMin)));
            }
        } catch (e) { /* ignore */ }
        return { mode: mode, windowH: wh, windowMs: wh * 3600e3, sampleMin: sm, sampleMs: sm * 60000 };
    }
    function dcRateModeLabel() {
        var s = dcRateSettings();
        for (var i = 0; i < DC_RATE_MODE_OPTIONS.length; i++) {
            if (DC_RATE_MODE_OPTIONS[i].key === s.mode) return DC_RATE_MODE_OPTIONS[i].label;
        }
        return '现有平滑';
    }
    function dcSaveRateSettings(patch) {
        var s = dcRateSettings();
        if (patch && patch.mode) s.mode = patch.mode;
        if (patch && isFinite(patch.windowH)) s.windowH = Math.max(1, Math.min(24, Number(patch.windowH)));
        if (patch && isFinite(patch.sampleMin)) s.sampleMin = Math.max(1, Math.min(180, Number(patch.sampleMin)));
        try {
            localStorage.setItem(DC_RATE_CFG_KEY, JSON.stringify({
                mode: s.mode, windowH: s.windowH, sampleMin: s.sampleMin
            }));
        } catch (e) { /* ignore */ }
        if (typeof refreshRateMenu === 'function') refreshRateMenu();
        if (typeof lastRenderHistory !== 'undefined' && lastRenderHistory && lastRenderHistory.length) {
            render(lastRenderHistory);
        }
    }
    // 引擎段标识 = 类型 + 引擎 hash；没有事件时返回 none。
    // 缓存排序结果，避免每个点都重排 engineEvents。
    var _dcSegSrc = null, _dcSegTimes = [], _dcSegIds = [];
    function dcEngineSegAt(t) {
        if (!engineEvents || !engineEvents.length) return 'none';
        if (_dcSegSrc !== engineEvents) {
            _dcSegSrc = engineEvents;
            var evs = engineEvents.slice().sort(function (a, b) { return a.t - b.t; });
            _dcSegTimes = [];
            _dcSegIds = [];
            for (var i = 0; i < evs.length; i++) {
                var et = Number(evs[i] && evs[i].t);
                if (!isFinite(et)) continue;
                _dcSegTimes.push(et);
                _dcSegIds.push((evs[i].kind || 'native') + '|' + (evs[i].engine || ''));
            }
        }
        var lo = 0, hi = _dcSegTimes.length - 1, ans = -1;
        while (lo <= hi) {
            var mid = (lo + hi) >> 1;
            if (_dcSegTimes[mid] <= t) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
        }
        return ans >= 0 ? _dcSegIds[ans] : 'none';
    }
`;

const ui = `
    // ================= dc: 增速平滑设置菜单 =================
    var rateModeMi = null, rateWinMi = null, rateSampleMi = null;
    function refreshRateMenu() {
        var s = dcRateSettings();
        if (rateModeMi) {
            rateModeMi.textContent = '平滑:' + dcRateModeLabel();
            rateModeMi.style.color = s.mode === 'off' ? '#8b93a3' : '#e8eaee';
        }
        if (rateWinMi) rateWinMi.textContent = '窗口:' + s.windowH + 'h';
        if (rateSampleMi) rateSampleMi.textContent = '采样:' + s.sampleMin + 'm';
    }
    function installRateMenu() {
        var menu = document.getElementById(PANEL_ID + '-datamenu');
        if (!menu) return;
        if (menu.querySelector('[data-mi="ratecfg"]')) { refreshRateMenu(); return; }
        var importEl = menu.querySelector('[data-mi="import"]');
        function mkItem(mi, title, onClick) {
            var it = document.createElement('div');
            it.className = PANEL_ID + '-mi';
            it.setAttribute('data-mi', mi);
            it.style.cssText = 'padding:4px 8px;border-radius:4px;cursor:pointer;color:#e8eaee;white-space:nowrap;user-select:none;';
            it.title = title;
            it.addEventListener('mouseenter', function () { it.style.background = '#262b35'; });
            it.addEventListener('mouseleave', function () { it.style.background = 'transparent'; });
            it.addEventListener('click', function (ev) { ev.stopPropagation(); onClick(); });
            return it;
        }
        var modeItem = mkItem('ratecfg', '增速平滑：不平滑 / 现有 / 按引擎隔离', function () {
            var s = dcRateSettings(), cur = 0;
            for (var i = 0; i < DC_RATE_MODE_OPTIONS.length; i++) {
                if (DC_RATE_MODE_OPTIONS[i].key === s.mode) cur = i;
            }
            var next = DC_RATE_MODE_OPTIONS[(cur + 1) % DC_RATE_MODE_OPTIONS.length];
            dcSaveRateSettings({ mode: next.key });
        });
        var winItem = mkItem('ratewin', '增速平滑窗口长度（总宽度，前后各一半）', function () {
            var s = dcRateSettings(), cur = 0;
            for (var i = 0; i < DC_RATE_WINDOW_HOURS.length; i++) {
                if (DC_RATE_WINDOW_HOURS[i] === s.windowH) cur = i;
            }
            dcSaveRateSettings({ windowH: DC_RATE_WINDOW_HOURS[(cur + 1) % DC_RATE_WINDOW_HOURS.length] });
        });
        var sampleItem = mkItem('ratesample', '增速图采样点展示间隔（只影响画点，不改变数据）', function () {
            var s = dcRateSettings(), cur = 0;
            for (var i = 0; i < DC_RATE_SAMPLE_MIN.length; i++) {
                if (DC_RATE_SAMPLE_MIN[i] === s.sampleMin) cur = i;
            }
            dcSaveRateSettings({ sampleMin: DC_RATE_SAMPLE_MIN[(cur + 1) % DC_RATE_SAMPLE_MIN.length] });
        });
        modeItem.setAttribute('data-mi', 'ratecfg');
        winItem.setAttribute('data-mi', 'ratewin');
        sampleItem.setAttribute('data-mi', 'ratesample');
        var before = importEl ? (importEl.previousElementSibling || importEl) : null;
        if (before) {
            menu.insertBefore(modeItem, before);
            menu.insertBefore(winItem, before);
            menu.insertBefore(sampleItem, before);
        } else {
            menu.appendChild(modeItem);
            menu.appendChild(winItem);
            menu.appendChild(sampleItem);
        }
        rateModeMi = modeItem;
        rateWinMi = winItem;
        rateSampleMi = sampleItem;
        refreshRateMenu();
    }
    setTimeout(installRateMenu, 0);
    setTimeout(installRateMenu, 800);
    setInterval(installRateMenu, 1500);
`;

const newSmooth = `                // ★ 前后各 N 小时的加权窗口（三角核的平方：中心权重 1，向两边衰减到 0）。
                //   平滑窗口长度可配置；默认 4h 总宽 = 前后各 2h。
                //   引擎隔离模式只使用同一引擎段内的采样，段边界处不跨段平均。
                var _rateCfg = dcRateSettings();
                var _smoothMode = _rateCfg.mode || 'current';
                var WIN_HALF_MS = Math.max(0, (_rateCfg.windowMs || 4 * 3600e3) / 2);
                var RAW_RECENT_MS = 3600e3;
                var tLast = arr[arr.length - 1].t;
                var _segOf = function (t) {
                    return _smoothMode === 'engine' ? dcEngineSegAt(t) : '';
                };

                if (_smoothMode === 'off') {
                    // 不平滑：直接用原始分段速率，并保留孤立补分过滤。
                    for (var oi = 0; oi < arr.length; oi++) {
                        arr[oi].dcSeg = null;
                        out[oi] = (oi > 0 && perMinArr[oi] != null && !badStep[oi] && perMinArr[oi] >= 0)
                            ? perMinArr[oi] : null;
                    }
                } else {
                    // 每段（相邻两点之间）先折成「分/分钟」作为加权样本。
                    // 用 valsUse：豁免用户的补分段已被压回局部节奏，不会把窗口整体抬高。
                    var segs = [];
                    for (var qs = 1; qs < arr.length; qs++) {
                        if (arr[qs].v == null || arr[qs - 1].v == null) continue;
                        if (valsUse[qs] == null || valsUse[qs - 1] == null) continue;
                        if (arr[qs].t - arr[qs - 1].t > CONFIG.DASH_GAP_MS) continue;   // 跨缺口
                        var dtS = (arr[qs].t - arr[qs - 1].t) / 60000;
                        if (!(dtS > 0)) continue;
                        var rs = (valsUse[qs] - valsUse[qs - 1]) / dtS;
                        if (!(rs >= 0)) continue;                                        // 清榜/回退
                        if (badStep[qs]) continue;                                        // 只跳过孤立补分/错配尖峰
                        var _midS = (arr[qs].t + arr[qs - 1].t) / 2;
                        segs.push({ m: _midS, r: rs, seg: _segOf(_midS) });
                    }
                    var wAt = function (d) {
                        var wg = 1 - d / WIN_HALF_MS;
                        return wg > 0 ? wg * wg : 0;
                    };

                    var prevValidT = null;
                    var slo = 0, shi = 0;
                    for (var i = 0; i < arr.length; i++) {
                        // 窗口指针只向前推进（segs 已按时间升序）
                        while (slo < segs.length && segs[slo].m < arr[i].t - WIN_HALF_MS) slo++;
                        while (shi < segs.length && segs[shi].m <= arr[i].t + WIN_HALF_MS) shi++;
                        if (shi < slo) shi = slo;

                        var _pointSeg = _segOf(arr[i].t);
                        arr[i].dcSeg = _pointSeg;
                        if (arr[i].v == null) { out[i] = null; continue; }
                        // ★ 数据缺口 > 3 小时：缺口后第一个增速值被稀释（增量摊到整段缺口上），
                        //   置空不画，改由虚线直接跨接缺口两端
                        if (prevValidT != null && arr[i].t - prevValidT > CONFIG.DASH_GAP_MS) {
                            out[i] = null;
                            prevValidT = arr[i].t;
                            continue;
                        }

                        if (arr[i].t > tLast - RAW_RECENT_MS) {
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
                        } else {
                            // —— 更早的点：前后 N 小时加权平均；引擎隔离模式只取同一段 ——
                            var num = 0, den = 0;
                            for (var s = slo; s < shi; s++) {
                                if (segs[s].seg !== _pointSeg) continue;
                                var wSeg = wAt(Math.abs(segs[s].m - arr[i].t));
                                if (wSeg <= 0) continue;
                                num += segs[s].r * wSeg;
                                den += wSeg;
                            }
                            out[i] = den > 0 ? (num / den) : null;
                        }
                        prevValidT = arr[i].t;
                    }
                }

                for (var j = 0; j < arr.length; j++) {
                    arr[j].v = out[j];
                }
`;

const platformOld = `            if (!RATE_SMOOTH_ENABLED || viewMode !== 'rate') {`;
const platformNew = `            var _rateCfg2 = dcRateSettings();
            if (!RATE_SMOOTH_ENABLED || viewMode !== 'rate' || _rateCfg2.mode === 'off') {`;

const platformResetOld = `            for (var i = 0; i < n; i++) {
                var v = arr[i].v;`;
const platformResetNew = `            for (var i = 0; i < n; i++) {
                // 引擎隔离：段边界处强制换平台，前后引擎的数据不互相抹平
                if (_rateCfg2.mode === 'engine' && i > 0 && arr[i].dcSeg !== arr[i - 1].dcSeg) {
                    currentPid = -1;
                }
                var v = arr[i].v;`;

const sampleMark = `        // ★ 采样点展示间隔：只控制画点密度，平滑仍按完整采样序列计算
        var _sampleCfg = dcRateSettings();
        if (viewMode === 'rate' && _sampleCfg.sampleMs > 0) {
            ids.forEach(function (id) {
                var arr = people[id].pts;
                var lastBucket = null;
                for (var si = 0; si < arr.length; si++) {
                    var sp = arr[si];
                    sp.dcRateShow = true;
                    if (sp.t == null) { lastBucket = null; continue; }
                    var sb = Math.floor(sp.t / _sampleCfg.sampleMs);
                    if (si > 0 && si < arr.length - 1 && sb === lastBucket) sp.dcRateShow = false;
                    if (si === 0) sp.dcRateShow = true;
                    if (si > 0 && _sampleCfg.mode === 'engine' && sp.dcSeg !== arr[si - 1].dcSeg) sp.dcRateShow = true;
                    if (sp.dcRateShow) lastBucket = sb;
                }
                if (arr.length) arr[arr.length - 1].dcRateShow = true;
            });
        }

        // ★ 纵轴：与分差模式共用同一套逻辑`;

const drawLineOld = `                // ★ 手动清除/缺失的数据：跳过但不打断，前后正常点直接连起来
                if (pts[i].v == null) continue;`;
const drawLineNew = `                // ★ 手动清除/缺失的数据：跳过但不打断，前后正常点直接连起来
                if (viewMode === 'rate' && pts[i].dcRateShow === false) continue;
                if (pts[i].v == null) continue;`;

const drawDotOld = `            for (var j = firstIn; j <= lastIn; j++) {
                if (!pts[j].smoothKeep) continue;
                if (pts[j].v == null) continue;`;
const drawDotNew = `            for (var j = firstIn; j <= lastIn; j++) {
                if (!pts[j].smoothKeep) continue;
                if (viewMode === 'rate' && pts[j].dcRateShow === false) continue;
                if (pts[j].v == null) continue;`;

function replaceOnce(s, from, to, label) {
  const idx = s.indexOf(from);
  if (idx < 0) throw new Error('marker not found: ' + label);
  if (s.indexOf(from, idx + 1) >= 0) throw new Error('marker appears twice: ' + label);
  return s.slice(0, idx) + to + s.slice(idx + from.length);
}

for (const f of files) {
  let s = fs.readFileSync(f, 'utf8');
  const orig = s;
  if (!s.includes('dcRateSettings')) {
    if (!s.includes('    var engineInfo = null;')) throw new Error('engineInfo marker missing in ' + f);
    s = replaceOnce(s, '    var engineInfo = null;', '    var engineInfo = null;\n' + helpers, 'engineInfo');
  }
  if (!s.includes('installRateMenu')) {
    if (!s.includes('    var rz;\n    window.addEventListener')) throw new Error('end marker missing in ' + f);
    s = replaceOnce(s, '    var rz;\n    window.addEventListener', ui + '\n    var rz;\n    window.addEventListener', 'end');
  }
  if (!s.includes('var _rateCfg = dcRateSettings();')) {
    const start = '                // ★ 前后各 2 小时的加权窗口（三角核的平方：中心权重 1，向两边衰减到 0）。';
    const end = '                for (var j = 0; j < arr.length; j++) {\n                    arr[j].v = out[j];\n                }\n';
    const a = s.indexOf(start), b = s.indexOf(end, a);
    if (a < 0 || b < 0) throw new Error('smooth block missing in ' + f);
    s = s.slice(0, a) + newSmooth + s.slice(b + end.length);
  }
  s = replaceOnce(s, platformOld, platformNew, 'platform guard');
  s = replaceOnce(s, platformResetOld, platformResetNew, 'platform reset');
  s = replaceOnce(s, drawLineOld, drawLineNew, 'draw line skip');
  s = replaceOnce(s, drawDotOld, drawDotNew, 'draw dot skip');
  if (!s.includes('_sampleCfg = dcRateSettings();')) {
    s = replaceOnce(s, '        // ★ 纵轴：与分差模式共用同一套逻辑', sampleMark, 'sample mark');
  }
  fs.writeFileSync(f, s, 'utf8');
  console.log(f, orig.length, '->', s.length);
}
