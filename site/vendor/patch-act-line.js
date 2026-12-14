// dc: 同一用户的点用细线连起来（旧→新），点仍然叠在线上
        tracks.forEach(function (tr) {
            var n = tr.pts.length;
            if (n < 2) return;
            var isHoverL = (actHoverId === tr.id);
            ctx.save();
            ctx.strokeStyle = hexToRgba(tr.color, isHoverL ? 0.95 : 0.55);
            ctx.lineWidth = isHoverL ? 1.6 : 1;
            ctx.lineJoin = 'round';
            ctx.beginPath();
            for (var li = 0; li < n; li++) {
                var lp = tr.pts[li];
                var lx = xAtV(lp.x), ly = yAtV(lp.y);
                if (li === 0) ctx.moveTo(lx, ly); else ctx.lineTo(lx, ly);
            }
            ctx.stroke();
            ctx.restore();
        });