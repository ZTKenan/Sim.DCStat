/* ===========================================================================
 *  补丁 35：UTC日心电图视角的 x 轴时间标签
 *  - 分界线右侧是前一天数据映射 +24h 画出来的，时间标签减一天显示真实时间
 *  - 分界线在界面中间时，在分界线左右标出各自日期
 * =========================================================================== */
'use strict';

module.exports = function (api) {
    var replace = api.replace;

    replace(
`        var olderPx = split ? opts.olderPx : plotW;

        function txAt(ts) { return padL + ((ts - t0) / span) * plotW; }`,
`        var olderPx = split ? opts.olderPx : plotW;

        // dc: 心电图视角（UTC日）。分界线右侧是前一天数据映射 +24h 画出来的，
        //     时间标签要减一天才是真实时间；左侧是当天，照原样显示。
        var dcAxisEcg = !!dcUtcDayView && !split;
        var dcAxisTNow = history.length ? history[history.length - 1].t : 0;
        function dcAxisReal(ts) {
            return (dcAxisEcg && ts > dcAxisTNow) ? ts - DAY : ts;
        }

        function txAt(ts) { return padL + ((ts - t0) / span) * plotW; }`,
    'UTC日心电图：轴标签真实时间 helper'
);

    replace(
`                    midTicks.push({ t: dayTicks[i], label: fmtDay(dayTicks[i]), align: 'center' });`,
`                    midTicks.push({ t: dayTicks[i], label: fmtDay(dcAxisReal(dayTicks[i])), align: 'center' });`,
    'UTC日心电图：日刻度标签减一天'
);

    replace(
`                        midTicks.push({ t: ct, label: fmtHour(ct), align: 'center' });`,
`                        midTicks.push({ t: ct, label: fmtHour(dcAxisReal(ct)), align: 'center' });`,
    'UTC日心电图：小时刻度标签减一天'
);

    replace(
`        var dcFirstLabel = fmtDayTime(t0);`,
`        var dcFirstLabel = fmtDayTime(dcAxisReal(t0));`,
    'UTC日心电图：左端标签真实时间'
);

    replace(
`            : fmtDayTime(t1);`,
`            : fmtDayTime(dcAxisReal(t1));`,
    'UTC日心电图：右端标签真实时间'
);

    replace(
`            ctx.fillText(lbl, bx + lpadX, by + lpadY);
            ctx.restore();
        }
    }

    function lowerIdxT(arr, v) {`,
`            ctx.fillText(lbl, bx + lpadX, by + lpadY);
            ctx.restore();
        }

        // dc: 心电图视角：分界线在界面中间时，在分界线左右标出各自日期
        if (dcAxisEcg && dcAxisTNow >= t0 && dcAxisTNow <= t1) {
            var dcDivX = xAt(dcAxisTNow);
            ctx.save();
            ctx.font = 'bold 9px system-ui, sans-serif';
            ctx.textBaseline = 'top';
            var dcLeftDate = fmtDay(dcAxisTNow);
            var dcRightDate = fmtDay(dcAxisTNow - DAY);
            var dcPadX = 4, dcBoxH = 13, dcBoxY = padT + 4;
            var dcLw = ctx.measureText(dcLeftDate).width + dcPadX * 2;
            var dcRw = ctx.measureText(dcRightDate).width + dcPadX * 2;
            if (dcDivX - 4 - dcLw > padL + 2 && dcDivX + 4 + dcRw < padL + plotW - 2) {
                function dcAxisTag(bx, bw, txt, color) {
                    ctx.fillStyle = dcCv('zoom-bg');
                    ctx.beginPath();
                    var rr = 3;
                    ctx.moveTo(bx + rr, dcBoxY);
                    ctx.lineTo(bx + bw - rr, dcBoxY);
                    ctx.quadraticCurveTo(bx + bw, dcBoxY, bx + bw, dcBoxY + rr);
                    ctx.lineTo(bx + bw, dcBoxY + dcBoxH - rr);
                    ctx.quadraticCurveTo(bx + bw, dcBoxY + dcBoxH, bx + bw - rr, dcBoxY + dcBoxH);
                    ctx.lineTo(bx + rr, dcBoxY + dcBoxH);
                    ctx.quadraticCurveTo(bx, dcBoxY + dcBoxH, bx, dcBoxY + dcBoxH - rr);
                    ctx.lineTo(bx, dcBoxY + rr);
                    ctx.quadraticCurveTo(bx, dcBoxY, bx + rr, dcBoxY);
                    ctx.closePath();
                    ctx.fill();
                    ctx.fillStyle = color;
                    ctx.textAlign = 'left';
                    ctx.fillText(txt, bx + dcPadX, dcBoxY + 2);
                }
                dcAxisTag(dcDivX - 4 - dcLw, dcLw, dcLeftDate, dcCv('accent'));
                dcAxisTag(dcDivX + 4, dcRw, dcRightDate, dcCv('muted'));
            }
            ctx.restore();
        }
    }

    function lowerIdxT(arr, v) {`,
    'UTC日心电图：分界线左右日期'
);
};
