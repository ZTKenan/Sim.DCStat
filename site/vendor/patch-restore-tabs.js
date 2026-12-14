// dc: 还原上次手选的视图 / 榜单；没存过就按默认（周榜 / 增速）把按钮态对齐
            (function dcRestoreTabs() {
                var dcU = loadUI() || {};
                var dcScopeWant = dcU.s || scopeMode;
                var dcSb = document.getElementById(PANEL_ID + '-scopebox');
                if (dcScopeWant && dcSb) {
                    var dcBs = dcSb.querySelector('[data-scope="' + dcScopeWant + '"]');
                    if (dcBs && !dcBs.classList.contains('on')) dcBs.click();
                }
                var dcViewWant = dcU.v || viewMode;
                if (dcViewWant) {
                    var dcBv = document.querySelector('#' + PANEL_ID + '-bar [data-view="' + dcViewWant + '"]');
                    if (dcBv && !dcBv.classList.contains('on')) dcBv.click();
                }
            })();