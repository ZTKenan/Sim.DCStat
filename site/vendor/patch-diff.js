// dc: 分差模式比的是 diffFrom/diffTo（默认 1 vs 2），不是 showFrom/showTo ——
            //     所以直接驱动它自己的两个滑块：派发 input 让脚本的监听器去改状态、同步 UI 并重绘。
            if (viewMode === 'diff') {
                var dcDFromEl = document.getElementById(PANEL_ID + '-diffFrom');
                var dcDToEl = document.getElementById(PANEL_ID + '-diffTo');
                if (dcDFromEl) { dcDFromEl.value = a; dcDFromEl.dispatchEvent(new Event('input', { bubbles: true })); }
                if (dcDToEl) { dcDToEl.value = b; dcDToEl.dispatchEvent(new Event('input', { bubbles: true })); }
            }