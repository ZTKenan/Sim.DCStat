// dc: 每人一条名次标签（锚在他最新的点上），纵向互相避让，不出绘图区
        (function drawActRankLabels() {
            var labels = [];
            tracks.forEach(function (tr) {
                var n = tr.pts.length;
                if (!n) return;
                var ap = tr.pts[n - 1];
                labels.push({ tr: tr, ax: xAtV(ap.x), ay: yAtV(ap.y), x: 0, y: 0, text: String(tr.rank), align: 'left' });
            });
            if (!labels.length) return;
            var LB_H = 12;                                  // 标签之间的最小纵向间距
            var topY = padT + 8, botY = padT + plotH - 8;   // 上下边界（不出绘图区）
            labels.forEach(function (lb) {
                var wantX = lb.ax + 7;
                lb.align = (wantX > padL + plotW - 4) ? 'right' : 'left';
                lb.x = lb.align === 'right' ? Math.min(lb.ax - 7, padL + plotW - 3) : Math.max(wantX, padL + 3);
                lb.y = lb.ay;
            });
            labels.sort(function (a, b) { return a.y - b.y; });
            var prevY = -1e9;
            labels.forEach(function (lb) {
                if (lb.y < topY) lb.y = topY;
                if (lb.y - prevY < LB_H) lb.y = prevY + LB_H;
                prevY = lb.y;
            });
            if (labels[labels.length - 1].y > botY) {
                labels[labels.length - 1].y = botY;
                for (var i = labels.length - 2; i >= 0; i--) {
                    if (labels[i + 1].y - labels[i].y < LB_H) labels[i].y = labels[i + 1].y - LB_H;
                    if (labels[i].y < topY) labels[i].y = topY;
                }
            }
            ctx.font = 'bold 10px system-ui, sans-serif';
            labels.forEach(function (lb) {
                var col = lb.tr.color;
                if (Math.abs(lb.y - lb.ay) > 1.5) {          // 标签被挪开了就画一根引线
                    ctx.strokeStyle = hexToRgba(col, 0.45);
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(lb.ax, lb.ay);
                    ctx.lineTo(lb.x, lb.y);
                    ctx.stroke();
                }
                ctx.textAlign = lb.align;
                ctx.textBaseline = 'middle';
                ctx.lineWidth = 2.4;
                ctx.strokeStyle = 'rgba(10,12,16,.85)';
                ctx.strokeText(lb.text, lb.x, lb.y);
                ctx.lineWidth = 1;
                ctx.fillStyle = col;
                ctx.fillText(lb.text, lb.x, lb.y);
            });
        })();