# Sim.DCStat

**WFSim 贡献者积分统计 · 独立社区项目**

在线站点：<https://dc.jiuuvd.cn/>

Sim.DCStat 把 WFSim 公开贡献榜做成可交互的历史统计面板。它由作者独立维护和部署，不属于 WFSim 官方站点；公开数据来自 WFSim 的贡献者榜单，站内历史、展示与运维由本项目负责。

## 功能

- 八个视图：增速、相对增速、分差、积分、区间柱、积分分布、活跃画像、全站算力；支持周榜、月榜、总榜与名次范围。
- **图像平滑**总滑块（0–20 档）联动像素预算、时间平滑与线型；菜单里的「图像平滑自定义调节」可以单独改窗口、规则、线型和绘图采样间隔，弹层可拖动并记住位置。
- 具名贡献者对比、真实榜位、分差双下拉框，以及随选区缩放的线性时间轴。
- 首次访问可选择浏览器本地“模拟登录”的具名贡献者：按用户名搜索，卡片显示上游贡献者段位 `contributor_rank.rank`、三榜真实名次和积分；之后可在菜单更换或退出。历史图默认显示此人和相邻具名者共五人，头尾不足从另一端补；快捷区和分差滑块使用相对此人的编号，也接受真实名次里的匿名空洞。
- **我的授权小时账本（只读、仅本人）**：首次访问窗与菜单均可连接 WFSim 官方只读授权，与公开用户模拟登录同为默认查看入口。支持只读个人访问令牌（PAT），以及仅在本机 `http://127.0.0.1:<端口>` / `http://localhost:<端口>` 可用的 OAuth 2.0 PKCE（预注册客户端 `sim_dcstat`）。匿名贡献者本人授权也能查看自己的账本。可按 UTC 小时或从最早记录起的累计积分画曲线，选择 7 / 30 / 90 天或全部历史，按设备显示或隐藏，并查看摘要与最近记录。
- 桌面、窄屏与触屏适配；设置保存在浏览器里。
- 一个零依赖的 Node 数据服务：定时采集公开榜、归档逐人快照、压缩历史并通过同源 API 供前端读取。

## 目录

```text
dc-site/
  index.html               页面外壳与主题
  shim.js                  页面适配、数据载入、设置与视图控制
  self-ledger.js           本人只读授权、私有账本聚合与曲线绘制（浏览器直接访问官方接口）
  self-ledger.css          私有账本与授权弹层的独立样式
  vendor/
    wfsim-userscript.orig.js  上游统计脚本原版（v1.74）
    apply-patch.js            生成脚本：把本站补丁打到原版
    patch*.js                 本站补丁（含图像平滑、菜单、移动端等）
    wfsim-userscript.js       实际加载的生成物（v1.78）
  download/                油猴脚本下载版（生成物）
dc-server/
  server.js                采样、快照存储与只读公开 API（Node 内置模块）
dc-server/data/            （运行时生成，不进仓库）真实快照与日志
```

## 本地运行

要求：Node.js 24（服务端只用内置模块，无需 `npm install`）。在仓库根目录执行：

```bash
node dc-server/server.js
# 打开 http://127.0.0.1:40111/
```

服务默认只监听回环地址 `127.0.0.1:40111`，默认每 10 分钟读取一次 <https://cdn.wfsim.app/stats/contributors.json>，把运行数据写到 `dc-server/data/`。可通过环境变量 `DC_PORT`、`DC_HOST`、`DC_UPSTREAM`、`DC_SAMPLE_MS`、`DC_ENGINE_URL`、`DC_ENGINE_POLL_MS` 等覆盖默认值。

公开线上面经反向代理提供；生产域名的 HTTPS、回源和系统服务配置由部署者管理，不在仓库内。

常见接口：

| 路径 | 用途 |
| --- | --- |
| `GET /api/meta` | 服务状态、采样间隔与上游时间 |
| `GET /api/bootstrap` | 首页所需历史、名字表与当前榜单 |
| `GET /api/history`、`GET /api/contributors` | 快照历史、公开榜单转发 |
| `GET /api/export` | 导出当前实例保存的历史快照 |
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

- 服务端唯一的外部数据源是 WFSim 公开贡献榜 `https://cdn.wfsim.app/stats/contributors.json`（10 分钟更新、带 CORS）；服务不读取登录会话、Cookie、账号资料接口或设备/私有账本，也不接收授权凭证。
- 运行快照包含公开榜上的贡献者名字与积分。真实快照、日志、部署域名及运维配置不提交到仓库；部署实例各自保存数据。
- 服务端只为公开具名的贡献者保存个人历史；匿名贡献只计入全站合计，不再像旧版那样写“匿名_…”占位个人行。升级时旧占位行会从名字表、认人映射和全部历史列清除，具名历史与合计保留。
- 新快照里转为匿名或撤回公开名字的人，其名字、映射和全部个人历史点位会一并清除；已选此人为默认用户的浏览器在下次刷新历史时结束模拟登录并说明原因。
- 这里的“模拟登录”只是浏览器本地偏好（`wfsim-dc-viewer-v1`），不会登录或修改 WFSim 账号；它不读取登录会话、Cookie、账号资料接口或设备私有账本。段位徽章只是当前公开榜单元数据，不会生成匿名个人曲线。
- **授权小时账本走独立通道。** 只有用户在本站主动粘贴只读 PAT、或在本机回环地址完成 OAuth 同意后，浏览器才直接向 `https://wfsim.app` 的 `/api/v1/me`、`/api/v1/contribution`、`/api/v1/contribution/ledger` 发只读请求。令牌放在 `Authorization` 请求头，使用 `credentials: omit` 且不缓存；不读取 WFSim Cookie、邮箱或密码。服务端、公共快照、导出 JSON 和排名数据完全不知道这次授权或账本内容。
- 授权的账本响应只在内存中绘图，不写入本站服务端或公共历史，不参与公开排名、五人窗口和积分；匿名贡献者的授权视图也只是当前浏览器里的本人可见视图，不生成公共具名记录。凭据默认仅存当前标签页的 `sessionStorage`，用户明确勾选记住才存本机 `localStorage`；账本响应只存在当前页面内存，不持久化，连接元数据（标签、方式、是否记住）可随记住选项保存在本机。
- **怎么撤回：** 到 [WFSim 账户 → OAuth 与个人访问令牌](https://wfsim.app/account#oauth-access) 撤销 Sim.DCStat 的应用授权或删除对应只读 PAT，再回本站断开/重连。面板里的“撤回当前令牌并断开”会向官方 `/api/oauth/revoke` 发请求，成功后才清除本机连接；“仅断开本机”只删除此浏览器保存的副本，不改变 WFSim 账户里的授权。
- OAuth 一键授权使用本机 HTTP 回环回调（`127.0.0.1` / `localhost` + 端口）；线上站点的 HTTPS 回调域名尚未在 WFSim 注册，目前线上请使用只读 PAT。本机预览地址可使用这两种方式。官方协议见 [WFSim OAuth 文档](https://github.com/magenie33/wfsim/blob/main/docs/OAUTH.md)。
- 本仓库是一份可运行的社区项目源码，不是 WFSim 官方仓库的一部分。

## 许可与署名

代码按 AGPL-3.0 发布，详见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。原贡献者统计脚本与补丁的上游署名保留在文件头和 NOTICE 中。
