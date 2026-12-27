    // ★ dc: 触屏 → 鼠标事件桥接
    //   脚本里所有拖拽（时间轴选区、分布图选段、面板移动、右下角改大小）都只监听
    //   mousedown / mousemove / mouseup，手机上完全没反应。这里把单指触摸翻译成同样的
    //   鼠标事件序列，原有的拖拽逻辑一行不改就能跑。
    (function () {
        var hasTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
        if (!hasTouch) return;
        // 这些元素上按住是要「拖」的，不能让它同时滚动页面
        var DRAG_SEL = '[id$="-track"],[id$="-sel"],[id$="-hL"],[id$="-hR"],' +
            '[id$="-disttrack"],[id$="-distsel"],[id$="-disthL"],[id$="-disthR"],' +
            '[id$="-grip"]';
        var touching = false, dragMode = false, lastTouch = null;

        function fire(type, t, target) {
            var ev = new MouseEvent(type, {
                bubbles: true, cancelable: true, view: window,
                clientX: t.clientX, clientY: t.clientY,
                screenX: t.screenX, screenY: t.screenY,
                button: 0, buttons: (type === 'mouseup') ? 0 : 1
            });
            (target || t.target).dispatchEvent(ev);
        }

        panel.addEventListener('touchstart', function (e) {
            if (e.touches.length !== 1) return;
            var t = e.touches[0];
            var el = e.target;
            if (!el || el.nodeType !== 1) return;
            // 原生 range 滑块、输入框交给浏览器自己处理
            if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
            // 顶栏里模式/榜单那两条横滑区：交给浏览器做左右滚动，别翻译成「拖面板」
            if (el.closest && el.closest('.module-tabs')) return;
            touching = true;
            dragMode = (el.id === PANEL_ID + '-bar') || !!(el.closest && el.closest(DRAG_SEL));
            fire('mousedown', t, el);
        }, { passive: true });

        document.addEventListener('touchmove', function (e) {
            if (!touching || e.touches.length !== 1) return;
            var t = e.touches[0];
            lastTouch = t;
            if (dragMode) e.preventDefault();   // 拖控件时别让页面跟着滚
            fire('mousemove', t, window);
        }, { passive: false });

        function endTouch(e) {
            if (!touching) return;
            touching = false;
            dragMode = false;
            var t = (e.changedTouches && e.changedTouches[0]) || lastTouch;
            lastTouch = null;
            if (t) fire('mouseup', t, window);
        }
        document.addEventListener('touchend', endTouch, { passive: true });
        document.addEventListener('touchcancel', endTouch, { passive: true });
    })();
