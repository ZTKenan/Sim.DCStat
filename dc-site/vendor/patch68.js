'use strict';
// 独立脚本版（下载给 Tampermonkey 的那份）的存储与数据来源：
//   1) 采集范围放开到全部公开具名用户；历史改存 IndexedDB（localStorage 只有 4MB，
//      全量约 8.4MB，装不下会一路砍半）。
//   2) 优先用本站的历史（按需取数），取不到就继续用本机采的。
//   3) 接受本站下发的「不再追踪」名单：停止记录这些人，并删掉本机已有的历史。
module.exports = function (api) {
    if (!api.standalone) return;
    const replace = api.replace;
    const fs = require('fs');
    const path = require('path');

    // ---- 存储层与数据来源 ----------------
    const frag = fs.readFileSync(path.join(__dirname, 'standalone-idb.frag.js'), 'utf8').replace(/\s+$/, '');
    replace(
        "    function loadHistory() {\n        if (memHistory) return memHistory;",
        frag + "\n\n    function loadHistory() {\n        if (memHistory) return memHistory;",
        '插入独立版存储与数据来源'
    );

    // ---- saveHistory：改走 dcPersistHistory（IndexedDB 为主） ----
    replace(
        "            memHistory = h;\n            localStorage.setItem(STORE_KEY, JSON.stringify(h));\n        } catch (e) {\n            try {\n                h = h.slice(Math.floor(h.length / 2));\n                memHistory = h;\n                localStorage.setItem(STORE_KEY, JSON.stringify(h));\n                presetToast('存储写满了，已丢弃最早的一半');\n            } catch (e2) {}\n        }",
        "            memHistory = h;\n            dcPersistHistory(h);\n        } catch (e) {\n            // dc: 落盘交给 dcPersistHistory；localStorage 满了不代表没存上。\n            try { presetToast('本次写入没有完成，稍后会重试'); } catch (e2) {}\n        }",
        'saveHistory 改走 IndexedDB'
    );

    // ---- 采集范围：三榜前 10 + 前后 5 名 → 全部公开具名用户 ----
    replace(
        "        var pickKeys = {};\n        addBoardTop10(rankedAll, pickKeys); addBoardTop10(rankedWeek, pickKeys); addBoardTop10(rankedRecent, pickKeys);\n        addViewerAround(rankedAll, pickKeys); addViewerAround(rankedWeek, pickKeys); addViewerAround(rankedRecent, pickKeys);\n        var rec = [];\n        for (var rk = 0; rk < rankedAll.length; rk++) if (pickKeys[rankedAll[rk].key]) rec.push(rankedAll[rk]);\n        top = rec;",
        "        // dc: 采集范围放开到全部公开具名用户（原来只留三榜前 10 + 默认查看前后 5 名）。\n" +
        "        //     存储已改走 IndexedDB，装得下；localStorage 那份只是小体积镜像。\n" +
        "        var pickKeys = {};\n" +
        "        for (var pk0 = 0; pk0 < rankedAll.length; pk0++) {\n" +
        "            var pkRow = rankedAll[pk0];\n" +
        "            if (!pkRow || pkRow.key == null) continue;\n" +
        "            if (!isNamedRow(pkRow)) continue;\n" +
        "            // 本站要求不再追踪的人不记。\n" +
        "            if (dcIsBlockedRow(pkRow)) continue;\n" +
        "            pickKeys[pkRow.key] = 1;\n" +
        "        }\n" +
        "        var rec = [];\n" +
        "        for (var rk = 0; rk < rankedAll.length; rk++) if (pickKeys[rankedAll[rk].key]) rec.push(rankedAll[rk]);\n" +
        "        top = rec;",
        '采集范围放开到全部用户'
    );

    // ---- 默认查看用户那份说明文案跟着改 ----
    replace(
        "记录范围只保留三榜前 10 以及此人在各榜前后 5 名；不选时只看默认范围。",
        "记录全部公开具名用户。选一位后默认先看这个人。",
        '选人文案'
    );
    replace(
        "                item.title = '选择默认查看用户；记录范围只保留三榜前 10 和该用户前后 5 名';",
        "                item.title = '选择默认查看用户；记录范围是全部公开具名用户';",
        '选人提示文案'
    );

    // ---- 启动：先取 IndexedDB 历史、再问本站的隐私名单和历史 ----
    replace(
        "        tick();\n    })();\n\n    // ================= 数据导出（控制台用） ================",
        "        dcStartDataSources();\n        tick();\n    })();\n\n    // ================= 数据导出（控制台用） ================",
        '启动接上数据来源'
    );

    // ---- @connect 补上本站域名 ----
    replace(
        "// @connect      cdn.wfsim.app",
        "// @connect      cdn.wfsim.app\n// @connect      dc.jiuuvd.cn",
        '补 @connect 本站域名'
    );
};
