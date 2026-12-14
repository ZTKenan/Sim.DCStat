// ★ dc: 身份优先跟着上游 profile（稳定用户 id）走。
            //   上游的 key 会每日轮换，改名之后连名字也对不上，
            //   以前只靠「名字 / 分数」重连，次日 08:00 就会把同一个人当成新用户，
            //   历史线在那一刻断成两条、旧的那条看着像被清零。
            (function () {
                var pm = loadProfiles(), dirty = false, claimed = {};
                for (var q = 0; q < ids.length; q++) {
                    var pf = top[q] && top[q].profile;
                    if (!pf) continue;
                    var pk = 'p:' + pf;
                    var known = pm[pk];
                    if (typeof known === 'number' && claimed[known] == null) {
                        if (ids[q] !== known) { ids[q] = known; dirty = true; }
                        claimed[known] = 1;
                    } else if (known == null) {
                        pm[pk] = ids[q];
                        dirty = true;
                    }
                }
                if (dirty) {
                    saveProfiles(pm);
                    // 把纠正后的 id 写回当日 key 映射，本次会话后续采样直接沿用，
                    // 也免得下一次日界重连又靠名字去猜。
                    try { rebindTodayKeys(top, ids); } catch (e) {}
                }
            })();