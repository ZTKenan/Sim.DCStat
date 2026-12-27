// dc: 上游偶发返回全 0 榜单（站点抽风）→ 直接丢弃，别写进历史（服务端也有同样的判断）
        var dcAnyPos = false;
        for (var zi = 0; zi < nowPts.length; zi++) { if (nowPts[zi] > 0) { dcAnyPos = true; break; } }
        if (!nowPts.length || !dcAnyPos) {
            console.warn('[WFSim] 上游返回全 0 榜单，本次快照丢弃');
            return;
        }