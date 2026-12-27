// dc: 记住用户手选的「视图 / 榜单」，下次打开面板时还原
    function dcSaveTabs() {
        var u = loadUI() || {};
        u.v = viewMode;
        u.s = scopeMode;
        saveUI(u);
    }