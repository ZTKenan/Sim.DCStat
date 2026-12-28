# Sim.DCStat

**WFSim 贡献者积分统计 · 独立社区项目**

在线站点：<https://dc.jiuuvd.cn/>

Sim.DCStat 把 WFSim 公开贡献榜做成可交互的历史统计面板。它由作者独立维护和部署，不属于 WFSim 官方站点；公开数据来自 WFSim 的贡献者榜单，站内历史、展示与运维由本项目负责。

## 功能

- 八个视图：增速、相对增速、分差、积分、泳道、积分分布、活跃画像、全站算力；支持周榜、月榜、总榜与名次范围。
- **图像平滑**总滑块（0–20 档）联动像素预算、时间平滑与线型；菜单里的「图像平滑自定义调节」可以单独改窗口、规则、线型和绘图采样间隔，弹层可拖动并记住位置。
- 具名贡献者对比、真实榜位、分差双下拉框，以及随选区缩放的线性时间轴。
- 首次访问可选择浏览器本地“模拟登录”的具名贡献者：按用户名搜索，卡片显示上游贡献者段位 `contributor_rank.rank`、三榜真实名次和积分；之后可在菜单更换或退出。历史图默认显示此人和相邻具名者共五人，头尾不足从另一端补；快捷区和分差滑块使用相对此人的编号，也接受真实名次里的匿名空洞。
- **个人数据与授权（仅本人可见）**：首次访问窗与菜单均可连接 WFSim 官方只读授权。支持只读个人访问令牌（PAT），以及仅在本机 `http://127.0.0.1:<端口>` / `http://localhost:<端口>` 可用的 OAuth 2.0 PKCE（预注册客户端 `sim_dcstat`）。个人页含贡献者段位+总积分（段位用官网同款圆角矩形徽章，总积分卡更宽）、月/周积分；设备积分历史按 UTC 小时或累计画线，图下是时间范围双把手与 0–20「图像平滑」滑块；`simfleet · 名称 #2` 等带 `#数字` 后缀的设备自动合并；图例显示累计积分（≥1 万按万/亿、3 位有效数字）；合计始终按全部设备计算。页面底部管理授权：去官网撤回（外链）、在本站撤回、拒绝追踪、导入数据（contribution:read）、公开数据（增量合并）。
- 桌面、窄屏与触屏适配；设置保存在浏览器里。
- 一个零依赖的 Node 数据服务：定时采集公开榜、归档逐人快照、压缩历史并通过同源 API 供前端读取。

## 目录

```text
dc-site/
  index.html               页面外壳与主题
  shim.js                  页面适配、数据载入、设置与视图控制；个人数据/授权入口
  self-ledger.js           个人数据与授权：段位+积分摘要、设备历史图像、时间/平滑滑块、授权管理
  self-ledger.css          个人数据页与授权管理区样式
  vendor/
    wfsim-userscript.orig.js  上游统计脚本原版（v1.74）
    apply-patch.js            生成脚本：把本站补丁打到原版
    patch*.js                 本站补丁（含图像平滑、泳道、菜单、移动端等）
    wfsim-userscript.js       实际加载的生成物
  download/                油猴脚本下载版（生成物）
dc-server/
  server.js                采样、快照、公开榜 API、个人授权管理接口（Node 内置模块）
  owner-data.js            本人明确导入/公开的逐小时合计：增量合并、撤回、拒绝追踪、过期删除
  owner-data.test.js       授权、令牌不落盘、隔离与过期测试
  public-history.js        把已公开的逐小时合计增量合并进公开图像
dc-server/data/            （运行时生成，不进仓库）真实快照、本人授权数据与日志
``````

## 本地运行

要求：Node.js 24（服务端只用内置模块，无需 `npm install`）。在仓库根目录执行：

```bash
node dc-server/server.js
# 打开 http://127.0.0.1:40111/
```

服务默认只监听回环地址 `127.0.0.1:40111`，默认每 10 分钟读取一次 <https://cdn.wfsim.app/stats/contributors.json>，把运行数据写到 `dc-server/data/`。可通过环境变量 `DC_PORT`、`DC_HOST`、`DC_UPSTREAM`、`DC_SAMPLE_MS`、`DC_ENGINE_URL`、`DC_ENGINE_POLL_MS` 等覆盖默认值。可选公开账本写到 `dc-server/data/owner-data.json`，可用 `DC_OWNER_DATA_FILE` 改路径；`DC_WFSIM_API` 默认 `https://wfsim.app`，在本人点导入/公开/拒绝追踪时由服务端在内存中核对官方只读接口，本地自动化测试可以指向隔离的模拟接口。

公开线上面经反向代理提供；生产域名的 HTTPS、回源和系统服务配置由部署者管理，不在仓库内。

常见接口：

| 路径 | 用途 |
| --- | --- |
| `GET /api/meta` | 服务状态、采样间隔与上游时间 |
| `GET /api/bootstrap` | 首页所需历史、名字表与当前榜单 |
| `GET /api/history`、`GET /api/contributors` | 快照历史、公开榜单转发 |
| `GET /api/export` | 导出当前实例保存的历史快照 |
| `POST /api/owner/import` | 用只读令牌读取官方逐小时账本并合并进本人留档（默认不公开） |
| `POST /api/owner/publish`、`POST /api/owner/unpublish` | 明确公开（增量合并进公开图像）或取消公开 |
| `POST /api/owner/withdraw` | 清除本人留档/公开数据与公开榜单历史快照（可用本站签发的能力凭据） |
| `POST /api/owner/opt-out` | 用含 identity:read 的令牌验证具名身份后，清除数据并永不记录 |
| `POST /api/owner/status` | 本人留档、公开状态、自动记录数与拒绝追踪状态 |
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
- **本人授权默认是私人视图。** 只有用户在本站主动粘贴只读 PAT、或在本机回环地址完成 OAuth 同意后，浏览器才直接向 `https://wfsim.app` 的 `/api/v1/me`、`/api/v1/contribution`、`/api/v1/contribution/ledger` 发只读请求。令牌放在 `Authorization` 请求头，使用 `credentials: omit` 且不缓存；本站不读取 WFSim Cookie、邮箱或密码。不点「导入数据」或「公开数据」时，服务端不接收这次授权或账本，账本只存在当前页面内存。
- **授权读取不等于公开同意。** `contribution:read` 只允许读取，`identity:read` 会让本站读到 WFSim 提供的账号标识、用户名与显示名，即使 WFSim 自己把此人标为未具名。默认仍只有本人可见；公开必须在个人数据页底部「公开数据」单独点一次。
- **导入与公开只保存逐小时合计。** 点「导入数据」或「公开数据」后，浏览器把一次只读令牌随同源请求交给本站；Node 服务只在内存里用它向 WFSim 核对 `/api/v1/me`、`/api/v1/contribution` 与 `/api/v1/contribution/ledger`，验证后立即丢弃，不保存、不写日志。留档只含随机记录 ID、WFSim 公开署名（显示名或用户名）、用户名/profile（授权读到才有）、时间戳、逐小时 `hour` 与全设备合计 `points`；不含设备 ID、设备名、各设备分、原始设备行、排名、邮箱或登录状态。本站只保存能力凭据的哈希，明文只在本机网站数据里，不是 WFSim 令牌。
- **增量合并。** 公开的小时合计只补充公开图像里本站还没记录的小时/片段，已有公开快照值保留，不覆盖。官方摘要的 `points` 与逐小时行合计可能有取整差；摘要照官方显示，行合计据实相加，不再展示对账技术说明。
- **撤回与拒绝追踪。** 「在本站撤回授权」立即删除本人留档、公开曲线与公开榜单历史快照并断开本机连接；仍在 WFSim 官网具名的人之后仍会被公开采样记录。「拒绝追踪」需要具名并用 `identity:read` 验证身份，之后按用户名与数据源 profile 永不再记录。「去官网撤回授权」是外链，匿名用户在本站按授权保存的数据会在下一次同步时清除。导入/公开记录 30 天没有更新自动过期删除。
- **凭据默认仅存当前标签页的 `sessionStorage`**；用户明确勾选记住才把只读令牌存本机 `localStorage`。本站签发的能力凭据（用于取消公开/撤回，不是 WFSim 令牌）存本机 `localStorage`。账本响应只存在当前页面内存。
- **怎么撤回：** 页面底部有「去官网撤回授权」外链（[WFSim 账户 → OAuth 与个人访问令牌](https://wfsim.app/account#oauth-access)）、「在本站撤回授权」、「拒绝追踪我的数据」；页脚还有「撤回当前令牌并断开」（向官方 `/api/oauth/revoke` 发请求成功后清本机连接并清除本站按授权保存的数据）与「仅断开本机」（只删本机 WFSim 令牌，本站留档仍在）。网络失败会在页面和提示里明确说明。
- OAuth 一键授权使用本机 HTTP 回环回调（`127.0.0.1` / `localhost` + 端口）；线上站点的 HTTPS 回调域名尚未在 WFSim 注册，目前线上请使用只读 PAT。本机预览地址可使用这两种方式。官方协议见 [WFSim OAuth 文档](https://github.com/magenie33/wfsim/blob/main/docs/OAUTH.md)。
- 网站自有可见文案集中在 [网站文案台账](docs/WEBSITE-COPY.md)，供统一斟酌；运行时不会读取该 Markdown 文件，修改后仍需同步到对应页面源文件。
- 本仓库是一份可运行的社区项目源码，不是 WFSim 官方仓库的一部分。

## 许可与署名

代码按 AGPL-3.0 发布，详见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。原贡献者统计脚本与补丁的上游署名保留在文件头和 NOTICE 中。
