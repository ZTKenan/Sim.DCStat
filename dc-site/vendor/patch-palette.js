        for (var h = 0; h < 360; h += 10) {
            for (var li = 0; li < 6; li++) {
                for (var si = 0; si < 3; si++) {
                    var c = hslToHex(h, 55 + si * 20, 44 + li * 8);   // dc: 色差加大 50%（饱和 55/75/95、明度 44~84）
