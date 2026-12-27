// ---- 菜单项：线性 / 对数分界（增速图纵轴）----
        // 本地访问（网页本机）与油猴脚本版可用；网页远程访问时 shim 会把这一项藏起来
        var loglineMi = dataMenuEl.querySelector('[data-mi="logline"]');
        if (loglineMi) {
            loglineMi.addEventListener('click', function (ev) {
                ev.stopPropagation();
                openDataMenu(false);
                var cur = dcGetLogLine();
                var ans = window.prompt(
                    '增速图「线性 / 对数」分界（分/分钟）。\n' +
                    '窗口内最大值超过它时，超出部分压进对数段；填 0 表示永远不用对数段。\n' +
                    '默认 2000。',
                    cur >= 1e6 ? '0' : String(cur)
                );
                if (ans === null) return;
                var v = parseFloat(ans);
                if (!isFinite(v) || v < 0) return;
                try { localStorage.setItem('wfsim-hist-logline-v1', String(v)); } catch (e) {}
                // ★ 站点共享：本机改的值推给服务端，其他访客的默认值就跟着变（和记录点一样）
                if (window.__dcPushLogLine) { window.__dcPushLogLine(v); return; }
                location.reload();
            });
        }
