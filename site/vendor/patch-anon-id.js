// ★ dc: 匿名用户没有 profile，日界换 key 后会被当成新人（历史线断开）。
            //   这里用和服务端 allocateIds 同一套保守规则接续：
            //   上一条快照里有个 id 消失了、且总分几乎没变（|Δp| ≤ max(200, 0.05%)），
            //   一对一、最佳候选明显领先才认；并列或差得多就宁可发新号（防止张冠李戴）。
            if (last && last.i && last.p) {
                (function () {
                    var usedNow = {}, q;
                    for (q = 0; q < ids.length; q++) if (ids[q] != null) usedNow[ids[q]] = 1;
                    var vanished = [];
                    for (q = 0; q < last.i.length; q++) {
                        var vid = last.i[q];
                        if (vid == null || usedNow[vid]) continue;
                        vanished.push({
                            id: vid,
                            p: last.p[q],
                            w: (last.w ? last.w[q] : 0) || 0,
                            r: (last.r ? last.r[q] : 0) || 0
                        });
                    }
                    if (!vanished.length) return;
                    var ksC = null, touched = 0;
                    for (q = 0; q < ids.length; q++) {
                        var id = ids[q];
                        if (id == null) continue;
                        if (last.i.indexOf(id) >= 0) continue;   // 上一条快照里就有，不用接
                        var person = top[q] || {};
                        if (person.profile) continue;            // 实名用户走 profile
                        var pts = Number(person.pts) || 0;
                        var tol = Math.max(200, pts * 0.0005);
                        var best = null, bestScore = Infinity, second = Infinity;
                        for (var k = 0; k < vanished.length; k++) {
                            var c = vanished[k];
                            if (usedNow[c.id]) continue;
                            var dp = Math.abs(c.p - pts);
                            if (dp > tol) continue;
                            var score = dp + 0.2 * (Math.abs(c.w - (Number(person.week) || 0)) + Math.abs(c.r - (Number(person.recent) || 0)));
                            if (score < bestScore) { second = bestScore; bestScore = score; best = c; }
                            else if (score < second) second = score;
                        }
                        if (!best || second <= bestScore * 1.5 + 1) continue;
                        ids[q] = best.id;
                        usedNow[best.id] = 1;
                        if (!ksC) ksC = loadKeyState(utcDay(now));
                        if (ksC && person.key != null) ksC.map[String(person.key)] = best.id;
                        touched++;
                    }
                    if (touched && ksC) saveKeyState();
                    if (touched) console.log('[WFSim] 匿名用户接续 ' + touched + ' 个（日界换 key）');
                })();
            }