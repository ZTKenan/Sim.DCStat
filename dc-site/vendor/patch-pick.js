        // ★ 高亮某个用户：pick 支持「名次数字」或「名字片段」（子串、忽略大小写）。
        //   名次口径与其它视图一致：当前榜单按当前榜单值（总/周/月）降序排第几。
        function dcRankOfPick(pickText) {
            if (pickText == null) return 0;
            var ps = String(pickText).trim();
            if (!ps) return 0;
            if (/^\d+$/.test(ps)) return parseInt(ps, 10);
            var needle = ps.toLowerCase().replace(/[\s·・.\-_()（）【】\[\]]+/g, '');
            var lb = lastFullLeaderboard || [];
            var arr = [];
            for (var pi = 0; pi < lb.length; pi++) {
                var pu = lb[pi];
                var pv = scopeMode === 'week' ? pu.week : (scopeMode === 'month' ? pu.recent : pu.pts);
                if (pv == null || pv <= 0) continue;
                arr.push({ name: pu.name, value: pv });
            }
            arr.sort(function (a, b) { return b.value - a.value; });
            for (var pj = 0; pj < arr.length; pj++) {
                var hay = String(arr[pj].name || '').toLowerCase().replace(/[\s·・.\-_()（）【】\[\]]+/g, '');
                if (hay.indexOf(needle) >= 0) return pj + 1;
            }
            // 还没命中就按「子序列」再找一遍：季宅 → 季·术宅（名字中间的间隔符/装饰字符允许跳过）
            if (needle.length >= 2) {
                for (var pk = 0; pk < arr.length; pk++) {
                    var hay2 = String(arr[pk].name || '').toLowerCase().replace(/[\s·・.\-_()（）【】\[\]]+/g, '');
                    var k = 0;
                    for (var hi = 0; hi < hay2.length && k < needle.length; hi++) {
                        if (hay2.charAt(hi) === needle.charAt(k)) k++;
                    }
                    if (k === needle.length) return pk + 1;
                }
            }
            return 0;
        }
        // 区间柱：时间窗参数落到它自己的「每个榜单一份窗口」状态里（否则只认它自己的滑块）
        if (viewMode === 'bars' && opts.spanHours > 0) {
            barsView[scopeMode] = { end: null, span: opts.spanHours * 3600e3, touched: true };
            barsLastScope = null;
        }
        // 积分分布：名次范围直接给分布图的双滑块（它自己最多能到 30+，不受增速模式 20 条线的限制）
        if (viewMode === 'pie' && globalSetDist) {
            var dcFrom = opts.from != null ? Math.max(1, opts.from) : distFrom;
            var dcTo = opts.to != null ? Math.max(dcFrom, opts.to) : Math.max(dcFrom, distTo);
            globalSetDist(dcFrom, dcTo);
        }
        if (opts.pick === null) {
            distPick = null; ptsPickRank = null;
        } else if (opts.pick !== undefined && opts.pick !== '') {
            var pickRank = dcRankOfPick(opts.pick);
            if (pickRank > 0) {
                if (viewMode === 'pie') {
                    distPick = { idx: pickRank };
                    if (globalSetDist) globalSetDist(Math.min(distFrom, pickRank), Math.max(distTo, pickRank));
                } else if (viewMode === 'bars') {
                    ptsPickRank = pickRank;
                }
                window.__dcPick = { view: viewMode, rank: pickRank, from: distFrom, to: distTo };   // dc: 调试
            }
        }
        // ★ 坐标轴模式（积分分布 / 区间柱 / 活跃画像）：'log' 对数、'linear' 线性。
        //   这三类视图各有一个「对数 / 线性」切换按钮，点它比自己改内部变量稳（会同步按钮态并重绘）。
        if (opts.axis && (viewMode === 'pie' || viewMode === 'bars' || viewMode === 'activity')) {
            var dcWantLog = opts.axis !== 'linear';
            var dcAxisBtn = (viewMode === 'pie')
                ? document.getElementById(PANEL_ID + '-distlog')
                : document.getElementById(PANEL_ID + '-ptsaxis');
            if (dcAxisBtn && dcAxisBtn.classList.contains('on') !== dcWantLog) dcAxisBtn.click();
            window.__dcAxis = { view: viewMode, log: dcWantLog, label: dcAxisBtn ? dcAxisBtn.textContent : null };   // dc: 调试
        }
