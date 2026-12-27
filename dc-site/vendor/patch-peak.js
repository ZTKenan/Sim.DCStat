ctx.strokeStyle = '#4a9eff';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(padL - 3, yPeak);
            ctx.lineTo(padL + 6, yPeak);
            ctx.stroke();
            // dc: 峰值数字挪到纵轴刻度列的正上方（顶部留白条里、右对齐），
            //     再往上抬一点，别和最高的那条刻度数字叠在一起
            ctx.font = 'bold 10px system-ui, sans-serif';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#4a9eff';
            ctx.fillText(peakTxt, padL - 6, Math.max(8, padT - 12));
            ctx.textAlign = 'left';