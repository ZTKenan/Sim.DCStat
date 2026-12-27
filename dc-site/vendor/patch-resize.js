var dcW3 = Math.max(380, ow + (e.clientX - sx));
                // dc: 改宽度时两边一起动（左边界跟着让一半，保持居中）
                panel.style.width = dcW3 + 'px';
                panel.style.left = Math.max(0, Math.min(
                    Math.round(dcOx - (dcW3 - ow) / 2),
                    Math.max(0, window.innerWidth - dcW3)
                )) + 'px';
                panel.style.height = Math.max(240, oh + (e.clientY - sy)) + 'px';