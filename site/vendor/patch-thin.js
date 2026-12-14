// dc: 按绘图密度抽稀历史（横向 1 像素最多 1 个点），几千条快照也不会反复全量重绘
    function dcThinHistory(history, plotW) {
        var n = history ? history.length : 0;
        if (!n) return history;
        var maxPts = Math.max(180, Math.floor(plotW || 900));
        if (n <= maxPts) return history;
        var step = Math.ceil(n / maxPts);
        var out = [];
        for (var i = 0; i < n; i += step) out.push(history[Math.min(n - 1, i + step - 1)]);
        if (out[out.length - 1] !== history[n - 1]) out.push(history[n - 1]);
        return out;
    }

    // dc: 增速图「线性 / 对数」分界（默认 2000，可在「数据 ▾」里改；存 localStorage）
    function dcGetLogLine() {
        try {
            var v = parseFloat(localStorage.getItem('wfsim-hist-logline-v1'));
            if (v === 0) return 1e9;          // 0 = 永远不用对数段
            if (v >= 500 && v <= 100000) return v;
        } catch (e) {}
        return 2000;
    }

    // dc: 菜单里显示的分界值（1e9 = 已关闭对数段）
    function dcLogLineLabel() {
        var v = dcGetLogLine();
        if (v >= 1e6) return '关闭';
        return (Math.round(v / 100) / 10) + 'k';
    }
