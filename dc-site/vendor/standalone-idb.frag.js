    // ================= dc: 独立版存储与数据来源 =================
    // 采集全部公开具名用户后，一次快照约 6KB，几十天就是好几 MB，localStorage 的
    // 4MB 配额装不下（实测 8.4MB），超了会一路砍半。历史改存 IndexedDB，
    // localStorage 只留一小份最近的快照当同步读的缓存。
    var DC_IDB_NAME = 'wfsim-dc-history';
    var DC_IDB_STORE = 'kv';
    var DC_IDB_KEY = 'history';
    var DC_LS_MIRROR_MAX = 900000;   // localStorage 只镜像这么多字节，超了就只留 IndexedDB
    var DC_SITE_BASE = 'https://dc.jiuuvd.cn';
    var DC_BLOCK_KEY = 'wfsim-dc-standalone-blocked-v1';
    var DC_PULL_MS = 30 * 60 * 1000;
    var dcIdbDb = null;
    var dcIdbOpening = null;

    function dcIdbOpen() {
        if (dcIdbDb) return Promise.resolve(dcIdbDb);
        if (dcIdbOpening) return dcIdbOpening;
        dcIdbOpening = new Promise(function (resolve) {
            var done = false;
            function finish(db) { if (done) return; done = true; resolve(db || null); }
            try {
                var req = indexedDB.open(DC_IDB_NAME, 1);
                req.onupgradeneeded = function () {
                    var db = req.result;
                    if (!db.objectStoreNames.contains(DC_IDB_STORE)) db.createObjectStore(DC_IDB_STORE);
                };
                req.onsuccess = function () { dcIdbDb = req.result; finish(dcIdbDb); };
                req.onerror = function () { finish(null); };
                req.onblocked = function () { finish(null); };
            } catch (e) { finish(null); }
            setTimeout(function () { finish(dcIdbDb); }, 4000);
        });
        return dcIdbOpening;
    }
    function dcIdbRead() {
        return dcIdbOpen().then(function (db) {
            if (!db) return null;
            return new Promise(function (resolve) {
                try {
                    var req = db.transaction(DC_IDB_STORE, 'readonly').objectStore(DC_IDB_STORE).get(DC_IDB_KEY);
                    req.onsuccess = function () { resolve(req.result || null); };
                    req.onerror = function () { resolve(null); };
                } catch (e) { resolve(null); }
            });
        });
    }
    function dcIdbWrite(list) {
        return dcIdbOpen().then(function (db) {
            if (!db) return false;
            return new Promise(function (resolve) {
                try {
                    var tx = db.transaction(DC_IDB_STORE, 'readwrite');
                    tx.objectStore(DC_IDB_STORE).put(list, DC_IDB_KEY);
                    tx.oncomplete = function () { resolve(true); };
                    tx.onerror = function () { resolve(false); };
                    tx.onabort = function () { resolve(false); };
                } catch (e) { resolve(false); }
            });
        });
    }
    // 采样是同步触发的，而 IndexedDB 是异步读的：启动后头几秒里还没读到那份完整历史，
    // 这时候落盘会把只剩一两条的新历史写回去，把 IndexedDB 里的完整历史冲掉。
    // 所以读完之前只写 localStorage 镜像，读完再把内存里的合并结果写回。
    var dcHistoryReady = false;
    var dcHistoryDirty = false;

    /// 落盘：IndexedDB 存全部，localStorage 只在体积够小时镜像一份。
    function dcPersistHistory(list) {
        var raw = '';
        try { raw = JSON.stringify(list); } catch (e) { raw = ''; }
        if (raw && raw.length <= DC_LS_MIRROR_MAX) {
            try { localStorage.setItem(STORE_KEY, raw); } catch (e) {}
        } else {
            try { localStorage.removeItem(STORE_KEY); } catch (e) {}
        }
        if (!dcHistoryReady) { dcHistoryDirty = true; return; }
        dcIdbWrite(list);
    }

    /// 启动时从 IndexedDB 取回历史：localStorage 里那份可能因为体积没镜像。
    function dcHydrateHistory() {
        return dcIdbRead().then(function (stored) {
            var local = memHistory || loadHistory() || [];
            var out;
            if (!Array.isArray(stored) || !stored.length) {
                // 第一次用 IndexedDB：把 localStorage 里已有的历史搬过去。
                out = local;
            } else {
                // 合并而不是二选一：读完之前可能已经采到更新的快照，那些点不能丢，
                // 反过来也不能让几条新点盖掉 IndexedDB 里的完整历史。
                var storedLast = stored[stored.length - 1].t;
                out = stored.slice();
                for (var i = 0; i < local.length; i++) {
                    if (local[i] && typeof local[i].t === 'number' && local[i].t > storedLast) out.push(local[i]);
                }
                out.sort(function (a, b) { return a.t - b.t; });
            }
            memHistory = out;
            dcHistoryReady = true;
            if (out && out.length) dcIdbWrite(out);
            else if (dcHistoryDirty) dcHistoryDirty = false;
            if (SHOW_PANEL_HERE && out && out.length) {
                if (lastRenderHistory && lastRenderHistory.length) render(out);
                else { var p = document.getElementById(PANEL_ID); if (p) render(out); }
            }
            return !!(out && out.length);
        }).catch(function () {
            // 读不出来也不能卡住落盘，否则之后采的点一条都存不上。
            dcHistoryReady = true;
            if (dcHistoryDirty && memHistory && memHistory.length) dcIdbWrite(memHistory);
            return false;
        });
    }

    // ---------- 不再追踪名单（由本站下发） ----------
    function dcLoadBlocked() {
        try {
            var raw = localStorage.getItem(DC_BLOCK_KEY);
            var o = raw ? JSON.parse(raw) : null;
            if (o && Array.isArray(o.rows)) return o.rows;
        } catch (e) {}
        return [];
    }
    // 和 i 并列的数组：删人时长度必须保持一致，否则快照会被判成非法。
    var PARALLEL_FIELDS = ['p', 'w', 'r', 'ra', 'rw', 'rm'];
    var dcBlockedRows = dcLoadBlocked();
    function dcSaveBlocked(rows) {
        dcBlockedRows = rows || [];
        try { localStorage.setItem(DC_BLOCK_KEY, JSON.stringify({ v: 1, rows: dcBlockedRows })); } catch (e) {}
    }
    function dcIsBlockedRow(row) {
        if (!row || !dcBlockedRows.length) return false;
        var prof = row.profile != null ? String(row.profile) : '';
        var name = String(row.name == null ? '' : row.name).trim();
        for (var i = 0; i < dcBlockedRows.length; i++) {
            var b = dcBlockedRows[i];
            if (b.profile && prof && String(b.profile) === prof) return true;
            if (b.username && name && String(b.username) === name) return true;
        }
        return false;
    }
    /// 收到「不再追踪」后，把本机已有的这些人的历史一并删掉。
    function dcPurgeBlocked() {
        if (!dcBlockedRows.length) return 0;
        var names = loadIdNames();
        var profiles = loadProfiles();
        var dropIds = {};
        var i, k;
        for (k in names) {
            if (!Object.prototype.hasOwnProperty.call(names, k)) continue;
            if (dcIsBlockedRow({ name: names[k] })) dropIds[k] = 1;
        }
        for (k in profiles) {
            if (!Object.prototype.hasOwnProperty.call(profiles, k)) continue;
            var prof = String(k).replace(/^p:/, '');
            if (dcIsBlockedRow({ profile: prof })) dropIds[String(profiles[k])] = 1;
        }
        var drop = Object.keys(dropIds);
        if (!drop.length) return 0;
        var h = memHistory || loadHistory();
        var removed = 0;
        for (var e = 0; e < h.length; e++) {
            var entry = h[e];
            if (!entry || !Array.isArray(entry.i)) continue;
            var keepI = [], keepIdx = [];
            for (i = 0; i < entry.i.length; i++) {
                if (dropIds[String(entry.i[i])]) { removed++; continue; }
                keepI.push(entry.i[i]); keepIdx.push(i);
            }
            if (keepI.length === entry.i.length) continue;
            entry.i = keepI;
            for (var f = 0; f < PARALLEL_FIELDS.length; f++) {
                var fld = PARALLEL_FIELDS[f];
                if (!Array.isArray(entry[fld])) continue;
                var na = [];
                for (i = 0; i < keepIdx.length; i++) na.push(entry[fld][keepIdx[i]]);
                entry[fld] = na;
            }
        }
        for (i = 0; i < drop.length; i++) {
            delete names[drop[i]];
            delete names[String(drop[i])];
        }
        saveIdNames(names);
        for (k in profiles) {
            if (!Object.prototype.hasOwnProperty.call(profiles, k)) continue;
            if (dropIds[String(profiles[k])]) delete profiles[k];
        }
        saveProfiles(profiles);
        if (removed) {
            memHistory = h;
            dcPersistHistory(h);
            if (lastRenderHistory && lastRenderHistory.length) render(h);
        }
        return removed;
    }
    /// 拉本站的「不再追踪」名单。本站不接受追踪指令时静默跳过。
    function dcPullPrivacy() {
        return new Promise(function (resolve) {
            try {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: DC_SITE_BASE + '/api/privacy',
                    timeout: 12000,
                    onload: function (res) {
                        if (res.status !== 200) return resolve(false);
                        var j = null;
                        try { j = JSON.parse(res.responseText); } catch (e) { return resolve(false); }
                        if (!j || !j.ok || !Array.isArray(j.optOuts)) return resolve(false);
                        var rows = j.optOuts.map(function (x) {
                            return { profile: x.profile || null, username: x.username || null };
                        });
                        var before = JSON.stringify(dcBlockedRows);
                        dcSaveBlocked(rows);
                        var purged = dcPurgeBlocked();
                        if (purged) presetToast('已按本站要求清除 ' + purged + ' 个点位');
                        resolve(before !== JSON.stringify(rows) || purged > 0);
                    },
                    onerror: function () { resolve(false); },
                    ontimeout: function () { resolve(false); }
                });
            } catch (e) { resolve(false); }
        });
    }

    // ---------- 优先用本站的历史（按需取数） ----------
    var dcPullBusy = false;
    function dcPullServerHistory() {
        if (dcPullBusy) return Promise.resolve(false);
        dcPullBusy = true;
        return new Promise(function (resolve) {
            try {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: DC_SITE_BASE + '/api/bootstrap?days=0',
                    timeout: 30000,
                    onload: function (res) {
                        dcPullBusy = false;
                        if (res.status !== 200) return resolve(false);
                        var j = null;
                        try { j = JSON.parse(res.responseText); } catch (e) { return resolve(false); }
                        if (!j || !j.ok || !Array.isArray(j.entries)) return resolve(false);
                        try {
                            // 沿用本站那套 id，本机后续采样才能和取回的历史接上同一个人。
                            if (j.keys && j.keys.map) localStorage.setItem(KEYS_KEY, JSON.stringify(j.keys));
                            if (j.names && typeof j.names === 'object') saveIdNames(Object.assign(loadIdNames(), j.names));
                            if (j.profiles && typeof j.profiles === 'object') saveProfiles(Object.assign(loadProfiles(), j.profiles));
                        } catch (e) {}
                        var server = j.entries.filter(validEntry);
                        var local = memHistory || loadHistory();
                        var serverLast = server.length ? server[server.length - 1].t : 0;
                        var merged = server.slice();
                        for (var i = 0; i < local.length; i++) {
                            if (local[i] && typeof local[i].t === 'number' && local[i].t > serverLast) merged.push(local[i]);
                        }
                        merged.sort(function (a, b) { return a.t - b.t; });
                        memHistory = merged;
                        dcPersistHistory(merged);
                        if (SHOW_PANEL_HERE && merged.length) render(merged);
                        resolve(true);
                    },
                    onerror: function () { dcPullBusy = false; resolve(false); },
                    ontimeout: function () { dcPullBusy = false; resolve(false); }
                });
            } catch (e) { dcPullBusy = false; resolve(false); }
        });
    }
    // 本站偶尔会被 Cloudflare 判成 522（源站超时）。以前一次失败就要等半小时的下一次轮询，
    // 这段时间里新装脚本的人只看到本机刚采的一两条，时间轴也就拖不到几十天前。
    // 失败后改成每 45 秒重试，直到拿到为止；成功后再回到半小时一次的节奏。
    var dcPullRetryTimer = null;
    function dcPullServerHistoryUntilOk() {
        dcPullServerHistory().then(function (ok) {
            if (ok) return;
            if (dcPullRetryTimer) clearTimeout(dcPullRetryTimer);
            dcPullRetryTimer = setTimeout(function () {
                dcPullRetryTimer = null;
                dcPullServerHistoryUntilOk();
            }, 45 * 1000);
        });
    }
    /// 本站优先：能取到就用它的历史，取不到就继续用本机的。
    function dcStartDataSources() {
        dcHydrateHistory().then(function () {
            return dcPullPrivacy();
        }).then(function () {
            dcPullServerHistoryUntilOk();
        }).then(function () {
            if (SHOW_PANEL_HERE && (memHistory || []).length) render(memHistory);
        }).catch(function () {});
        setInterval(function () { dcPullPrivacy(); }, 10 * 60 * 1000);
        setInterval(function () { dcPullServerHistory(); }, DC_PULL_MS);
    }
