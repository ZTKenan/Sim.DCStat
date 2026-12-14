    // dc: 服务端模式的重绘入口（shim 拉到新快照后调用，避免浏览器自己重复采样）
    window.__dcReload = function () {
        // ★ 服务端刚把新历史写进 localStorage；清掉脚本缓存，否则 render 还是旧数据
        memHistory = null;
        render(loadHistory());
    };
