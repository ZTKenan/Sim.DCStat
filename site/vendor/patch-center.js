// dc: 面板挂载后水平居中（改宽度时两边一起动，见 grip 的缩放补丁）
        (function () {
            var dcW0 = panel.offsetWidth || parseFloat(panel.style.width) || 560;
            var dcL0 = Math.round((window.innerWidth - dcW0) / 2);
            panel.style.left = Math.max(0, Math.min(dcL0, Math.max(0, window.innerWidth - dcW0))) + 'px';
        })();