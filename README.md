# Sim.DCStat

**WFSim 贡献者积分统计 · 独立社区项目**

在线站点：<https://dc.jiuuvd.cn/>

Sim.DCStat 把 WFSim 公开贡献榜做成可交互的历史统计面板。它由作者独立维护和部署，不属于 WFSim 官方站点；公开数据来自 WFSim 的贡献者榜单，站内历史、展示与运维由本项目负责。

## 功能

- 八个视图：增速、相对增速、分差、积分、区间柱、积分分布、活跃画像、全站算力；支持周榜、月榜、总榜与名次范围。
- **图像平滑**总滑块（0–20 档）联动像素预算、时间平滑与线型；菜单里的「图像平滑自定义调节」可以单独改窗口、规则、线型和绘图采样间隔，弹层可拖动并记住位置。
- 具名贡献者对比、真实榜位、分差双下拉框，以及随选区缩放的线性时间轴。
- 首次访问可选择浏览器本地“模拟登录”的具名贡献者：按用户名搜索，卡片显示上游贡献者段位 `contributor_rank.rank`、三榜真实名次和积分；之后可在菜单更换或退出。历史图默认显示此人和相邻具名者共五人，头尾不足从另一端补；快捷区和分差滑块使用相对此人的编号，也接受真实名次里的匿名空洞。
- **我的授权小时账本（只读，默认仅本人可见，可选公开）**：首次访问窗与菜单均可连接 WFSim 官方只读授权，与公开用户模拟登录同为默认查看入口。支持只读个人访问令牌（PAT），以及仅在本机 `http://127.0.0.1:<端口>` / `http://localhost:<端口>` 可用的 OAuth 2.0 PKCE（预注册客户端 `sim_dcstat`）。即使未在 WFSim 公开榜具名，本人授权也能查看自己的账本。可按 UTC 小时或从最早记录起的累计积分画曲线，选择 7 / 30 / 90 天或全部历史，按设备显示或隐藏，并查看摘要与最近记录。本人另行点“公开设置”后，公开页才展示其开启后的逐小时汇总与署名，可随时取消；30 天无更新自动删除。
- 桌面、窄屏与触屏适配；设置保存在浏览器里。
- 一个零依赖的 Node 数据服务：定时采集公开榜、归档逐人快照、压缩历史并通过同源 API 供前端读取。

## 目录

```text
dc-site/
  index.html               页面外壳与主题
  shim.js                  页面适配、数据载入、设置与视图控制
  self-ledger.js           本人只读授权、默认私有账本、可选公开设置与曲线绘制（浏览器直接访问官方接口）
  self-ledger.css          私有账本、授权与公开设置弹层的独立样式
  public-ledgers.html      本人主动公开的小时曲线页面
  public-ledgers.js        公开列表、逐小时曲线、数据表与本人取消公开
  public-ledgers.css       公开账本页面样式
  vendor/
    wfsim-userscript.orig.js  上游统计脚本原版（v1.74）
    apply-patch.js            生成脚本：把本站补丁打到原版
    patch*.js                 本站补丁（含图像平滑、菜单、移动端等）
    wfsim-userscript.js       实际加载的生成物（v1.78）
  download/                油猴脚本下载版（生成物）
dc-server/
  server.js                采样、快照、公开榜 API 与可选公开账本接口（Node 内置模块）
  public-ledgers.js        本人明确公开后的逐小时汇总存储、权限、更新与过期删除
  public-ledgers.test.js   汇总口径、令牌不落盘、权限、过期与账号隔离测试
dc-server/data/            （运行时生成，不进仓库）真实快照与日志
```

## 本地运行

要求：Node.js 24（服务端只用内置模块，无需 `npm install`）。在仓库根目录执行：

```bash
node dc-server/server.js
# 打开 http://127.0.0.1:40111/
```

服务默认只监听回环地址 `127.0.0.1:40111`，默认每 10 分钟读取一次 <https://cdn.wfsim.app/stats/contributors.json>，把运行数据写到 `dc-server/data/`。可通过环境变量 `DC_PORT`、`DC_HOST`、`DC_UPSTREAM`、`DC_SAMPLE_MS`、`DC_ENGINE_URL`、`DC_ENGINE_POLL_MS` 等覆盖默认值。可选公开账本写到 `dc-server/data/published-ledgers.json`，可用 `DC_PUBLIC_LEDGER_FILE` 改路径；`DC_WFSIM_API` 默认 `https://wfsim.app`，只在本人首次明确公开时由服务端用于核对官方只读接口，本地自动化测试可以指向隔离的模拟接口。

公开线上面经反向代理提供；生产域名的 HTTPS、回源和系统服务配置由部署者管理，不在仓库内。

常见接口：

| 路径 | 用途 |
| --- | --- |
| `GET /api/meta` | 服务状态、采样间隔与上游时间 |
| `GET /api/bootstrap` | 首页所需历史、名字表与当前榜单 |
| `GET /api/history`、`GET /api/contributors` | 快照历史、公开榜单转发 |
| `GET /api/export` | 导出当前实例保存的历史快照 |
| `GET /api/public-ledgers`、`GET /api/public-ledgers/<id>` | 仅列出／读取本人明确选择公开的小时汇总与署名；不存在的记录返回 404 |
| `POST /api/public-ledgers/publish` | 本人首次点公开时调用；浏览器把只读令牌在一次同源请求里交给本站核对（仅 HTTPS 或本机回环） |
| `POST /api/public-ledgers/update`、`POST /api/public-ledgers/unpublish` | 用本站的撤回凭据更新汇总或立即删除；不重发 WFSim 只读令牌 |
| `POST /api/sample`、`POST /api/import`、`POST /api/reset` 等 | 仅回环来源可用的维护操作 |

## 重新生成前端

`dc-site/vendor/wfsim-userscript.js` 是从 `wfsim-userscript.orig.js` 自动生成的，不直接手改：

```bash
cd dc-site/vendor
node apply-patch.js              # 网页加载的版本
node apply-patch.js --standalone # 油猴下载版 → ../download/wfsim-contrib-stats.user.js
```

`apply-patch.js` 的每处替换要求锚点恰好出现一次；上游脚本改版而锚点不匹配时会报错退出，不会留下半成品。补丁说明见 [dc-site/vendor/README-patch.md](dc-site/vendor/README-patch.md)。

## 数据与公开边界

- 公开榜采样、历史、导出和排名只使用 WFSim 公开贡献榜 `https://cdn.wfsim.app/stats/contributors.json`（10 分钟更新、带 CORS），不读取 WFSim 登录 Cookie、邮箱或密码。下面单独说明的本人授权是另一条通道。
- 运行快照包含公开榜上的贡献者名字与积分。真实快照、日志、部署域名及运维配置不提交到仓库；部署实例各自保存数据。
- 服务端只为公开具名的贡献者保存个人历史；匿名贡献只计入全站合计，不再像旧版那样写“匿名_…”占位个人行。升级时旧占位行会从名字表、认人映射和全部历史列清除，具名历史与合计保留。
- 新快照里转为匿名或撤回公开名字的人，其名字、映射和全部个人历史点位会一并清除；已选此人为默认用户的浏览器在下次刷新历史时结束模拟登录并说明原因。
- 这里的“模拟登录”只是浏览器本地偏好（`wfsim-dc-viewer-v1`），不会登录或修改 WFSim 账号；它不读取登录会话、Cookie、账号资料接口或设备私有账本。段位徽章只是当前公开榜单元数据，不会生成匿名个人曲线。
- **本人授权默认是私人视图。** 只有用户在本站主动粘贴只读 PAT、或在本机回环地址完成 OAuth 同意后，浏览器才直接向 `https://wfsim.app` 的 `/api/v1/me`、`/api/v1/contribution`、`/api/v1/contribution/ledger` 发只读请求。令牌放在 `Authorization` 请求头，使用 `credentials: omit` 且不缓存；本站不读取 WFSim Cookie、邮箱或密码。不公开时，服务端不接收这次授权或账本，账本只存在当前页面内存；公开快照、导出 JSON、原公开历史和排名都不含这些数据。
- **`contribution:read` 只允许读取，不是公开同意。** `identity:read` 会让本站读到 WFSim 提供的账号标识、用户名与显示名，即使 WFSim 自己把此人标为未具名；因此“在 WFSim 未具名”不等于“在本站匿名”。默认仍只有本人可见，本站不会因为授权、具名身份或原来的公开曲线就自动发布本人账本。公开必须在账本里单独点“公开设置”明确选择。
- **可选公开只发布开启后的逐小时汇总。** 开启后，浏览器把一次只读令牌随同源请求发给本站；Node 服务只在内存里用它向 WFSim 核对 `/api/v1/me` 并读取账本，验证后立即丢弃，不保存、不写日志。公开记录只保留随机记录 ID、WFSim 公开署名（显示名或用户名）、开启／更新时间、过期时间、公开起点、逐小时 `hour` 与跨可见设备合计 `points`；不含设备 ID、设备名、各设备分数、开启前历史、排名、邮箱或登录状态。本站只保存撤回凭据的哈希，明文只在本机网站数据里，不是 WFSim 令牌。之后的更新只发汇总和本站撤回凭据。
- 公开起点严格是点下公开后的下一个完整 UTC 小时，不回溯历史。曲线只画官方实际返回、且不早于起点的小时；没返回的小时不按 0 补，官方明确返回的 0 才画 0。官方账户摘要的 `points` 先汇总原始工作量再取整，逐小时行是每小时各自取整，所以两者可能相差数十分到数千分，并随新数据变化；摘要照官方数显示，行合计据实相加，说明差额，但绝不把差额摊进某个小时或倒推出未返回的曲线。
- 公开记录 30 天没有更新后自动隐藏并从数据文件删除；本人在本站刷新账本时自动更新。本人点“取消公开并删除本站副本”会立即删除列表、详情和磁盘记录；成功后无法再撤回别人已下载或截图的副本。断开本机或撤回当前令牌成功时会先尝试一起删除本人的公开副本；网络失败会明确提示，旧副本最迟随 30 天过期移除。到 WFSim 外部撤回授权后，本站下次刷新得知失效时也会尝试取消公开副本，但若网络失败仍需重连或等过期。浏览器本地撤回凭据按 WFSim 账号绑定，换另一个账号连接不会更新旧账号的公开记录；同一浏览器里的旧凭据仍可删除那条旧副本。
- 凭据默认仅存当前标签页的 `sessionStorage`；用户明确勾选记住才把只读令牌存本机 `localStorage`。不公开时账本响应只存在当前页面内存，不持久化；连接元数据（标签、方式、是否记住）可随记住选项保存在本机。公开开启后，本机 `localStorage` 会另存公开记录 ID、署名摘要与本站撤回凭据，不保存 WFSim 令牌。
- **怎么撤回：** 到 [WFSim 账户 → OAuth 与个人访问令牌](https://wfsim.app/account#oauth-access) 撤销 Sim.DCStat 的应用授权或删除对应只读 PAT，再回本站断开／重连。面板里的“撤回当前令牌并断开”会向官方 `/api/oauth/revoke` 发请求，成功后才清除本机连接，并尝试删除本人的公开副本；“仅断开本机”删除此浏览器保存的只读令牌并尝试删除本站公开副本，不改变 WFSim 账户里的授权。官方 revoked 成功但公开副本清理失败时，面板和提示会明确说明。
- OAuth 一键授权使用本机 HTTP 回环回调（`127.0.0.1` / `localhost` + 端口）；线上站点的 HTTPS 回调域名尚未在 WFSim 注册，目前线上请使用只读 PAT。本机预览地址可使用这两种方式。官方协议见 [WFSim OAuth 文档](https://github.com/magenie33/wfsim/blob/main/docs/OAUTH.md)。
- 网站自有可见文案集中在 [网站文案台账](docs/WEBSITE-COPY.md)，供统一斟酌；运行时不会读取该 Markdown 文件，修改后仍需同步到对应页面源文件。
- 本仓库是一份可运行的社区项目源码，不是 WFSim 官方仓库的一部分。

## 许可与署名

代码按 AGPL-3.0 发布，详见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。原贡献者统计脚本与补丁的上游署名保留在文件头和 NOTICE 中。
