// ★ dc: 两边的 id 各自分配（服务端 / 本地 keyState 各一套），直接按 id 合并会把人接错。
            //   规则和服务端 planImportIdRemap 一致：
            //     · 覆盖导入或本地是空库 → 原样接受（当种子）
            //     · 实名且本地同名唯一 → 用本地那个 id
            //     · 匿名且本地没占用这个号 → 保留原号
            //     · 撞号且不是同一人 → 发新号（同一文件里同 id 保持一致）
            (function () {
                if (mode === 'replace' || !base.length) return;
                var srcNames = (extras && extras.names) || {};
                var localNames = loadIdNames() || {};
                var used = {}, bi, bk, k2;
                for (bi = 0; bi < base.length; bi++) {
                    var bIds = base[bi].i;
                    if (!bIds) continue;
                    for (bk = 0; bk < bIds.length; bk++) used[bIds[bk]] = 1;
                }
                var byName = {}, nid;
                for (nid in localNames) {
                    if (!Object.prototype.hasOwnProperty.call(localNames, nid)) continue;
                    var ln = localNames[nid];
                    if (!ln || /^匿名/.test(ln)) continue;
                    ln = ln.trim();
                    if (!ln) continue;
                    if (!byName[ln]) byName[ln] = [];
                    byName[ln].push(Number(nid));
                }
                var remap = {}, moved = 0;
                var ksR = null, nextId = -1;
                for (var li = 0; li < list.length; li++) {
                    var ids = list[li].i;
                    if (!ids) continue;
                    for (k2 = 0; k2 < ids.length; k2++) {
                        var id = ids[k2];
                        if (remap[id] != null) { ids[k2] = remap[id]; continue; }
                        var nm2 = srcNames[id];
                        var cand = (nm2 && !/^匿名/.test(nm2)) ? (byName[String(nm2).trim()] || []) : [];
                        if (cand.length === 1 && cand[0] !== id) { remap[id] = cand[0]; ids[k2] = cand[0]; moved++; continue; }
                        if (!used[id]) continue;
                        var cur = localNames[id];
                        if (cur && nm2 && cur === nm2) continue;
                        if (!ksR) { ksR = loadKeyState(utcDay(Date.now())); nextId = ksR.next; }
                        remap[id] = nextId;
                        ids[k2] = nextId;
                        nextId++;
                        moved++;
                    }
                }
                if (ksR) { ksR.next = Math.max(ksR.next, nextId); saveKeyState(); }
                if (moved) console.log('[WFSim] 导入时重排 id ' + moved + ' 个（避免和服务端/本地已有身份撞号）');
            })();