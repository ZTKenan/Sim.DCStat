# vendor/wfsim-userscript.js 的部署端补丁

`wfsim-userscript.js` 是油猴脚本 `WFSim 贡献者积分统计.user.js`（上游 **v1.74**，7897 行）的拷贝，
**由 `apply-patch.js` 从 `wfsim-userscript.orig.js` 自动生成，不要手改**——手改下次重新生成就被覆盖了。

```
cd "C:\Program Files\nginx-1.29.5\dc-site\vendor"
node apply-patch.js
```

脚本用「锚点必须恰好命中 1 次」的硬匹配：上游一改、锚点对不上就直接
`[FAIL] 锚点…出现 N 次` 退出，不会写出半成品。升级上游的流程：
覆盖 `wfsim-userscript.orig.js` → 跑 `node apply-patch.js` → 报锚点失败就按提示改锚点 → 再跑一遍。

补丁一共 10 组，全部标了 `★ 部署端改动（dc.jiuuvd.cn）`：

| # | 位置 | 改什么 | 为什么 |
| - | ---- | ------ | ------ |
| A | `drawRatioChart` | `userDeltas == 0` 时不记 0，留 `null` | 相对增速别每隔半小时扎到底 |
| B | 数据菜单「导入数据…」 | 转调 `window.__dcPanelImport()` | 历史在服务端，脚本自带导入只写 localStorage |
| C | 数据菜单「导出数据…」 | 转调 `window.__dcPanelExport()` | 导出走 `/api/export`（v2 外壳，带 names/keys） |
| D | 注入的 `#wfsim-hb-style` | tab 改成主站胶囊用色（颜色全部变量化） | 和 wfsim.app 的深色风格一致 |
| E | `generatePalette()` 起始色 | 换成主站 --s1…--s8 折线色 | 折线配色跟主站一致 |
| F | 脚本里的硬编码色值 | 统一替换为主站 design token（共 234 处） | 时间轴/图例/弹窗/标注都是同一套灰蓝 |
| G | 增速纵轴常量 | `RATE_LOGLINE`/`RATE_COMPTOP` → 2000/2000、`RATE_COMP_PCT` → 1.0、对数刻度补 2.5k | 2k 以下统一线性、以上按需对数 |
| H | `UI_KEY` | `wfsim-hist-ui-v1` → `wfsim-hist-ui-v2` | 旧存档可能是偏左的几何，换键重新取居中默认值 |
| I | `drawRankChart` 增速轴 | 对数段「按需」启用 + yAt/刻度分支改看 `rateUseLog` | 最大值只比 2k 多一点点时不该切出 20% 对数区 |
| J | 脚本末尾 | 暴露 `window.__dcSetView({view,scope,from,to,spanHours,useLeftMark})` | 截图/QQ 机器人/自动化要一次性设置视图+榜单+名次+时间窗 |


`wfsim-userscript.orig.js` 是没打补丁的同一版上游原版（v1.74），留作对照 / 回滚：

```powershell
Copy-Item "C:\Program Files\nginx-1.29.5\dc-site\vendor\wfsim-userscript.orig.js" `
          "C:\Program Files\nginx-1.29.5\dc-site\vendor\wfsim-userscript.js" -Force
```

对照上游新版时注意行尾：上游文件是 LF，直接 `diff` 会因为行尾差异整篇不同，
要用 `diff --strip-trailing-cr -u wfsim-userscript.orig.js "<上游文件>"`。

## 补丁 A：相对增速别掉 0

原逻辑在这段（v1.74 的 2916 行附近）：

```js
if (totalGlobalDelta > 0) {
    for (var b = 0; b < ids.length; b++) {
        var pid2 = ids[b];
        series[b][i] = Math.min(100, (userDeltas[pid2] / totalGlobalDelta) * 100);
    }
}
```

`userDeltas[pid]` 只有「相邻两个快照之间该用户涨分、折算每分钟不超过 2000 分、且不是故障补分段」时才累加。
所以 `userDeltas == 0` 有几种完全不同的含义，而它们全被画成了同一个 0%：

1. **测不到**：这一小时每一段都因为超过 2000 分/分钟被当成补分剔除（采样间隔 30 分钟时涨 6 万分就触发）；
2. **停更**：这个人这段时间根本没涨分（退坑账号，分数卡死不动，比如导入数据里的 id 5）；
3. **掉分**：清榜 / 跨天 id 接续造成的负增量，也被丢弃。

数据体检（927 条服务端快照，最近 3 天 225 点）：id 2 的 15 个 0 全是「超上限剔除」，id 4 的 63 个 0 多数是
「这段没涨分」，id 5 恒为 0（停更）。同一算法在原始导出样本上 11.9% 的 0、在服务端数据上 12.3%，说明算法同源，
0 来自数据本身。

改成：

```diff
             if (totalGlobalDelta > 0) {
                 for (var b = 0; b < ids.length; b++) {
                     var pid2 = ids[b];
+                    // ★ 部署端改动（dc.jiuuvd.cn）：这一小时里该用户没有任何「可信增量」时不再记 0。
+                    //   0 会被画成一条直落到底的竖线，看起来像「占比为零」；留空让前后点直接连过去。
+                    //   常见成因：单段增速超过 2000 分/分钟被当成补分剔除、清榜/跨天造成的 id 错配、
+                    //   或者这个人本来就停更（这种情况整条线都不会再画出来）。
+                    if (!(userDeltas[pid2] > 0)) continue;
                     series[b][i] = Math.min(100, (userDeltas[pid2] / totalGlobalDelta) * 100);
                 }
             }
```

脚本本来就把 `null` 当「这点没数据」：画线时跳过、用前后有效点连过去，间隔超过 `DASH_GAP_MS`（3 小时）才画虚线跨接。

## 补丁 B / C：面板里的「导入数据…」「导出数据…」改走服务端

v1.74 在「数据 ▾」菜单里加了「导入数据…」。脚本自带的 `applyImport()` 只写 localStorage，
而这个站点的历史每 10 分钟会从 `/api/bootstrap` 覆盖回来——本地导入的数据下次刷新就没了。
所以把这两个菜单项转调 shim 里的钩子：

```diff
             importMi.addEventListener('click', function (ev) {
                 ev.stopPropagation();
                 openDataMenu(false);
+                if (typeof window.__dcPanelImport === 'function') { window.__dcPanelImport(); return; }
                 pickHistoryFile();
             });
```

```diff
         dataMenuEl.querySelector('[data-mi="export"]').addEventListener('click', function (ev) {
             ev.stopPropagation();
             openDataMenu(false);
+            if (typeof window.__dcPanelExport === 'function') { window.__dcPanelExport(); return; }
```

`dc-site/shim.js` 里：

- `window.__dcPanelImport` = 非本机直接提示「导入只允许在本机」；本机则点顶栏那个文件选择框，
  走的是 `POST /api/import`（带预览对话框：文件 / 快照数 / 时间跨度 / 名字映射 / 当日映射 / 服务端现有条数）。
- `window.__dcPanelExport` = 直接 `doExport()`，取 `/api/export` 的 v2 外壳。

## 补丁 D / E / F：把面板配色换成主站那套

⚠ 面板的**外部**（卡片、标题栏、菜单、按钮）在 `dc-site/shim.js` 的 `PANEL_CSS` 里改，不改脚本；
这里动的只是脚本**内部绘制**出来的颜色：注入的 tab 样式、折线调色板、以及散落在绘图代码里的硬编码色值。

D. 注入样式里 `.wfsim-tab / .wfsim-hb` 整块替换成主站胶囊（颜色全部走 `var(--line)` 这类变量）：

```css
.wfsim-hb{border:1px solid var(--line);border-radius:999px;background:var(--panel2);color:var(--text-2)}
.wfsim-tab{border-radius:999px;padding:3px 11px;background:var(--panel2);border:1px solid var(--line);color:var(--text-2)}
.wfsim-tab.on{background:var(--accent);color:#fff;border-color:var(--accent)}
```

E. 折线调色板的起始色（原来只有一支金色 `hslToHex(38,78,60)`，其余由贪心最远点采样自动补）：

```diff
-    var chosen = [hslToHex(38, 78, 60)];
+    var chosen = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];
```

F. 脚本里 234 处硬编码色值一次性替换成主站 token，例如：
`#c9a24a→#4a9eff`（26 处）、`#f1cf84→#e8eaee`（41 处）、`#9c927f→#8b93a3`（53 处）、
`#6b5a2b→#2c323d`（15 处）、`rgba(201,162,74,…)→rgba(74,158,255,…)`（9 处，时间轴/标注虚线）、
`#a5dc86→#3ddc84`、`#ff6b6b→#e05656`。完整映射表见 `apply-patch.js` 里的 `COLOR_MAP`。

## 补丁 G / I：增速纵轴（2k 以下线性、以上按需对数）

G 把三处常量改成主线性的形态：

```diff
-    var RATE_LOGLINE = 2400;   // 对数段起点
-    var RATE_COMPTOP = 1200;   // 压缩段顶点
+    var RATE_LOGLINE = 2000;   // dc: 2k 以下统一线性，以上按需对数
+    var RATE_COMPTOP = 2000;   // dc: 压缩段取消（与对数线同值，配合下面 COMP_PCT=1）
-    var RATE_COMP_PCT = 0.30;
+    var RATE_COMP_PCT = 1.0;   // dc: 不再压缩，0~2000 铺满线性段
```

I 再把「什么时候切对数段」改成按需——先算纯线性时 2000 以上那截要占多少高度：

```js
var dcNeed = rateDataMax > RATE_LOGLINE
    ? (rateDataMax - RATE_LOGLINE) / rateDataMax : 0;
rateUseLog = dcNeed > 0.10;            // 只超出一点点就用纯线性
rateLogTopH = rateUseLog
    ? plotH * Math.min(RATE_LOG_PCT, Math.max(0.08, dcNeed)) : 0;
```

同时把 `yAt` 与刻度里「无压缩段 ⇒ 线性到底」的判断从 `!rateUseComp` 改成 `!rateUseLog`：
`RATE_COMP_PCT = 1.0` 之后 `rateCompH == plotH`，若仍按 `rateUseComp` 走第三分支，
2000 以上的点会全部贴顶。

实测（plotH=600）：max=2100 → 纯线性；max=2222 → 纯线性；max=2400 → 对数区 16.7%；max=6000 → 对数区封顶 20%。

## 补丁 J：`window.__dcSetView(opts)`

脚本的 `viewMode` / `scopeMode` / `showFrom` / `showTo` / `viewSpanMs` 都在 IIFE 里，外面拿不到。
J 在 `window.wfsimStorage = storageInfo;` 之后挂了一个一次性设置函数：

```js
window.__dcSetView = function (opts) {
    opts = opts || {};
    if (opts.view) 点 [data-view="…"] 按钮
    if (opts.scope) 点 [data-scope="…"] 按钮
    if (opts.from || opts.to) 写 showFrom/showTo + #-from/#-to 的 value + #-fromv/#-tov 文字
    if (opts.spanHours > 0) { viewSpanMs = spanHours*3600e3; viewEndT = null;
                             followLatest = true; leftMarkTemp[slot] = null; }  // 屏蔽记录点
    else if (opts.useLeftMark !== false) delete leftMarkTemp[slot];            // 回到记录点
    render(lastRenderHistory);
};
```

页面侧入口是 `?view=&scope=&range=&span=`（见 `DC-SITE-README.md` 的「截图参数」一节），
`shim.js` 解析完会调它，并在 `window.__dcViewApplied` 留下应用记录供截图侧轮询。

## 补丁 48：浏览器默认查看的具名用户

`patch48.js` 接在 patch47 之后，由 `apply-patch.js` 作为第 48 个补丁调用。它是托管基线 `feat/viewer-session-hosted` 的个人版适配，生成后的 `wfsim-userscript.js` 和 `download/wfsim-contrib-stats.user.js` 都由生成器产出，不要手改生成物。

- `rankByCurrentScope`、`scopeRankedEntry`、分差锚定和顶部前五名改用最新快照的 `ra` / `rw` / `rm` 真实名次（允许 `null`）；`loadHistory` 的内存白名单也必须保留这三个数组，缺数组的旧导入数据才回退到旧的密集排序。
- `window.__dcViewer` 的 id 是五人窗口的 0：`dcViewerWindow` 按当前榜的具名顺序取滑动五名，头尾不足从另一端补；`dcViewerButtons` 生成相对编号的十个快捷按钮，`data-pick-a/b` 仍是实际名次。个人版另有 `diffFrom` / `diffTo` 两条滑块，默认取本人与紧邻上方具名者，换榜重新居中。
- 用户在当前榜没有名次（例如只在总榜具名）时不伪造名次：提示“当前周榜未上榜”，暂按该榜最靠前的五个具名名次显示，分差暂取最靠前两位具名者；切到有排名的榜后恢复正常以该用户为中心的窗口。
- 个人版分差可手选任意名次区间。边界落在匿名空位时不会借用邻位用户的名字，也不会保留上一组统计：图例显示“匿名（未公开具名）”和“暂无分差数据”。
- `window.__dcViewerApi.info/setViewer/clearViewer` 是自动化入口；`setViewer` 对最新快照里认可的在榜具名 id 生效，即使此人在当前榜未上榜。`__dcSetView` 等个人版原有入口保留。

`dc-site/shim.js` 负责首次访问弹窗、按用户名搜索、贡献者段位徽章与三榜真实名次/积分、本地默认查看设置（`wfsim-dc-viewer-v1`）、菜单里的更换/退出，以及新快照撤回具名后的自动退出。它只根据服务端的具名成员表渲染，不含账号登录、Cookie 或上游私有接口。

个人版服务端的同名口径：`buildSnapshot` 从上游全部榜项读取具名者的三榜真实名次与 `contributor_rank`，匿名只计入全站合计；`recordSnapshot` 只写具名个人行和真实名次数组；转匿名/撤回公开的人在下一次采样由 `reconcileNamed` / `purgePerson` 清除名字、认人映射、全部历史列和 `currentMembers`。加载旧数据时还会清除旧版 `匿名_…` 占位个人行并立即保存，具名历史和全站合计不变。


## 补丁 54–58：主图交互、泳道与记录点

- **patch54**：主图脚本 header 改用 Sim.DCStat 品牌（并注明基于 WFSim）；重写展示/分差名次下拉框，支持滚轮、左右拖动调节名次、到头抖动，选中一个后另一个自动定位；泳道取消单行数量级截断和整行黄蓝底，改为按选中用户（无则默认查看用户）全历史速度建立红—黄—绿逐格色标并缓存，拖时间不重算，首尾格按选区裁剪；积分分布绘图区顶部留白提高到 64px。
- **patch55**：没有默认查看用户时，展示范围自动取当前榜最靠前的 5 个具名用户真实名次；快捷区间也基于这 5 人。
- **patch56**：泳道颜色基准按选中行名次或默认用户 id 取全历史速度；快捷按钮在无默认用户时显示真实名次区间（如 #1~#6）。
- **patch57**：删除泳道选中/悬停整行填充矩形，只保留逐格色块与选中描边。
- **patch58**：时间轴记录点按钮在泳道、积分分布模式 disabled、aria-disabled=true、置灰（opacity .55 + grayscale）；其他模式恢复。泳道选中描边移到逐格色块之后绘制。

重新生成：在 `dc-site/vendor` 执行 `node apply-patch.js` 和 `node apply-patch.js --standalone`，两份生成物不要手改。

## 注意

- `dc.jiuuvd.cn.conf` 里 `/vendor/` 特意设成 `Cache-Control: no-cache`（走 ETag/304 校验），
  改完补丁刷新页面就能生效，不用担心浏览器拿着 600 秒的旧缓存。
- 补丁 A 只动「相对增速」的数值计算，其它视图（增速 / 分差 / 积分 / 区间柱 / 积分分布 / 活跃画像 / 全站算力）不受影响。
- 补丁 B / C 只改菜单项的去向；脚本面板自己采到的样本仍然写 localStorage（那是本地缓存，服务端是唯一真源）。

## 补丁 59–60：面板收起、引擎着色与轻量独立版

- **patch59**：面板关闭时向右下角收起并淡出，展开按钮贴近官网“九九”按钮上方，与其同为 90×44、无图标，文字「数据统计」；引擎类型背景在首条明确记录之前不着色，不再猜默认引擎；界面与注释统一称呼「默认查看」，不出现“模拟登录”；独立版版本号升到 1.79。
- **patch60（仅 standalone）**：轻量油猴版不依赖本站服务端。面板菜单新增「默认查看用户」，只在 `wfsim.app/contributors` 读取官方公开榜单并在本机保存历史；记录范围限制为三榜前 10 加默认查看用户名在各榜前后 5 名，并写入三榜真实名次，避免子集排序失真；默认查看用户名保存在本机 `wfsim-dc-standalone-viewer-v1`。

## 补丁 61：图像平滑

- **patch61**：图像平滑窗口上限由 12 小时放宽到 24 小时；自动档随滑块增大窗口与容差；软化核放宽纵向保边，强档做两遍时间域平滑；底部「绘图采样间隔」上限提高到 240 分钟。个人页小时模式在开启平滑时不再叠加每小时圆点，避免线条已平滑但圆点仍呈锯齿；个人页平滑档位保持 0–20，并改为独立平滑合计曲线。

## 补丁 62–64：清榜断线、补分与采样自适应

- **patch62**：周榜/月榜的清榜点只断开积分与分差曲线；增速、相对增速不做清榜断线（总榜连续）。旧数据没有断点标记时，客户端按周一 08:00 / 每月 1 日 08:00 补算（patch80 起改为周一 00:00 UTC / 每月 1 日 00:00 UTC，与服务端同口径）。
- **patch63**：全站算力纵轴最低固定为 0。
- **patch64**：补分快照（上游故障恢复后一次性补发平均分）的识别、过滤与时间轴标注。服务端 `comp-flags.js` 给命中快照打 `c:1`，客户端读回时保留该标记；渲染前过滤补分快照，并把多出来的增量从之后所有累计值里逐人减掉（周榜/月榜差值到下一次清榜失效），所以曲线在补分点不会断层。时间轴用金色竖虚线（顶部三角 + 旋转「补分」标签）标出该时刻，**不受「引擎标记」开关与样式控制**（泳道、积分分布、活跃画像没有时间轴，不画）。相对增速的 1 小时窗口、全站算力的回归半窗与横向平滑窗改为按局部采样间隔自适应，7 天前按小时/6 小时抽稀的区段不再抖动。

## 补丁 65–77：抽稀、泳道、独立版存储与性能（摘要，细节见各补丁文件头注释）

- **patch65**：断档阈值随局部采样间隔放宽（7 天前小时抽稀后点距 2–3 小时，固定 3 小时阈值会把整段旧数据误判成断档并清空）；相对增速改用时间查表并接上增速那套时间域平滑。
- **patch66**：补分竖线改品红、标签横排可超出绘图区；引擎色带后段完全覆盖前段不叠色；全站算力去掉右上角说明行。
- **patch67**：补分竖虚线加粗到与引擎类型标记同一视觉分量；泳道周/月右把手不能拖到未到的时间；未经过的时间按「现在」置灰并加斜线纹。
- **patch68（仅 standalone）**：采集范围放开到全部公开具名用户；历史改存 IndexedDB（localStorage 4MB 装不下约 8.4MB 的全量）。
- **patch69**：积分（pts）不做平滑，原值原折线；分差恢复贪心斜线（弦误差去抖 + 折线），最新一点保持原始值。
- **patch70**：`@match` 兼容带语言前缀的贡献者页（如 `/zh/contributors`）；版本 1.80。
- **patch71**：本站历史取数失败后自动重试；版本 1.81。
- **patch72**：电脑端默认面板放大（宽占页面 80%，高度按绘图区约 2.1:1 反推），UI 存档键换 v3 让旧默认几何失效。
- **patch73**：主题切换提速（调色板按主题缓存）；积分图竖直掉榜线不再伸到 0 以下。
- **patch74**：Tampermonkey 沙箱里全局查找要过代理，把常用全局作为参数传进主闭包；缓存局部采样间隔、连续拖动合并到一帧。
- **patch75**：面板默认尺寸改按窗口高度取：网页版 65%、脚本版 45%；宽度按绘图区约 2.1:1 反推。
- **patch76**：砍掉加速豁免（菜单项 + 窗口 + 计数）；掉分判断改按人比较；独立版排名/目录不含匿名用户，历史里的匿名行一并清掉。
- **patch77**：脚本版对齐网页版：去掉默认查看蓝字、砍掉绕缓存菜单、抓取间隔下限 10 分钟。

## 补丁 78：文案审读落地（审读稿一/二/三）

- **patch78**：「图像平滑自定义调节」弹窗重排——去掉压灰遮罩；删「在这里单独改某一项……」段；线条按钮（去 tooltip）与规则按钮置顶；小节按真实绘图管线排序（绘图采样间隔 → 像素容差 → 平滑窗口）并换审读稿三条说明；弹窗内滑块轨道、数值框、标签字号统一。**隐藏「联动」规则**：`dcReadRuleLabel` 只返回对称/向后，主滑块（`dcReadAutoPlan`）不再自动改规则，旧存档的小数 `ruleMix` 归到 0/1；规则 tooltip 换审读稿版。「引擎标记：」「纵轴分界：」改全角冒号，纵轴分界去掉省略号。独立版选人窗对齐网站版（标题「设置默认查看的用户」、按钮「清除默认查看」、菜单项「默认查看：【用户名】／设置默认查看用户」）。版本号 1.87 → 1.88。

## 补丁 79：独立版引擎标记改走本站接口

- **patch79**：独立版脚本跑在 wfsim.app 上时，相对路径 `/api/engine-events` 会落到 wfsim.app 自己的接口并返回 404。改为向本站 `https://dc.jiuuvd.cn/api/engine-events` 请求（本站响应已带 `Access-Control-Allow-Origin: *`），网站版保持同源相对路径。版本号 1.88 → 1.89。

## 补丁 80：上线规格修正

- **patch80**：审读落地后的生产规格审查修正。① 图例转义——分差图例与通用图例里的用户名/备注先过 `dcEscHtml` 再拼进 `innerHTML` / `title`（名字来自上游，不能当可信 HTML）。② 周榜/月榜日界跟随 WFSim 的 UTC 日：周一 00:00 UTC、每月 1 日 00:00 UTC（北京 08:00），`scopeStartT` / `resetCrossed` / 采样清榜检测 / 泳道月轴全部按 UTC 算，不再随浏览器时区漂移；服务端 `reset-flags.js` 同口径。③ 独立版选人窗只能点 × 或 Esc 关闭，去掉点遮罩关闭。④ 清理零引用的死代码：`maintainRemarks`、备注面板（`buildRemarkPanel` / `clampRemarkPanel` / `toggleRemarkPanel` / `closeRemarkPanel` / `updateRemarkUI`，菜单入口早已删除）、未使用的 `displayNameAt` / `displayNameHtml`；网站版少 248 行、独立版少 243 行。`ensureRemarkStyle` 保留（采样间隔窗口复用）。⑤ 菜单按钮 tooltip 去掉「用户备注」；「查看当前UTC日」tooltip 不再写「本地 08:00」。版本号 1.89 → 1.90。

## 补丁 81：时间选区只默认不限制

- **patch81**：只有泳道模式强制限定在当前榜单周期内；其它模式只是**默认**选区向前 3 / 7 / 15 天（周榜 / 月榜 / 总榜，最早到本期榜单开始），手动拖动时间选区仍可继续往前看历史。去掉 `applyWindow` 里 patch76 加的 3 / 7 / 15 天跨度上限与榜单起点硬限幅；`defaultScopeSpan` 对月榜同样按「最早到本月开始」计算。版本号 1.90 → 1.91。

## 补丁 82：历史优先用内存，localStorage 写不下时改存 gzip

- **patch82**：网站版 30 天的历史 JSON 已经超过 localStorage 的 5MB 配额（实测 `/api/bootstrap` 5.39MB），写入失败后页面就没有历史可画、数据停在最后一次写成功的时刻，清除站点数据后也画不出曲线。改法：① `shim.js` 把服务端取回的历史同时放进 `window.__dcHistory`（内存），所有 `readHistory()` 优先读内存；② 明文写入超配额时改用 `CompressionStream('gzip')` 存到 `wfsim-contrib-history-v2-gz`（约 0.5MB），启动时异步解压；③ 脚本 `loadHistory()` 优先取 `window.__dcHistory`。版本号 1.91 → 1.92。

## 补丁 83：独立版选人窗可拖动、三榜分列对齐、列表滚动条

- **patch83**（仅独立版）：独立版「设置默认查看的用户」弹窗的标题栏可按住拖动（限制在视口内）；每一行的总/周/月积分改为固定列宽并各自对齐；改为只在用户列表区域滚动并套用同色系细滚动条（Firefox 用 scrollbar-color，Chromium 用 ::-webkit-scrollbar）。版本号 1.92 → 1.93。

## 补丁 84：独立版选人窗跟随主题、加宽、显示真实名次

- **patch84**（仅独立版）：独立版「设置默认查看的用户」弹窗套用当前插件主题的配色变量（深色/浅色跟随菜单里的主题设置）；弹窗加宽到 560px，总/周/月三列各 104px、列间距 16px；每列在积分旁显示该榜的真实名次（`#N`），名次由全量榜单计算（含匿名空位，因此可能不连续）。同时恢复独立版名次按全量榜单（含匿名）计算，历史里记录的 ra/rw/rm 与选人目录都使用真实名次。版本号 1.93 → 1.94。

## 补丁 85：独立版换默认查看用户后菜单立即更新

- **patch85**（仅独立版）：`installDefaultViewer` 每 1.5 秒检查时发现菜单项已存在就直接返回，选中或清除默认查看用户后菜单文字仍停在旧值，必须刷新页面才变。现在抽出 `syncDefaultViewerMenu()`，菜单项已存在时也刷新文字与 tooltip；`choose()` 选中/清除后立即调用。版本号改为三段式，上一版 1.94 记作 1.0.94，本版 1.0.95。

## 补丁 86：分差的图像平滑改为匹配斜线容差

- **patch86**：分差模式始终画折线，但 `dcReadDrawSeq` 的折线分支原来只把容差用于圆点锚点，连线仍穿过所有点，所以拖动「图像平滑」在分差图上几乎看不出变化。现在折线分支只连接弦容差内保留的点（匹配斜线），分差单独把图像平滑档位映射为占图高 0–15% 的容差（0 档 = 不合并），其它模式的折线也按它们自己的容差只连保留点。版本号 1.0.95 → 1.0.96。
