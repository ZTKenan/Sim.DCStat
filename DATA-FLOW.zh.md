# 数据流（评审副本）

本文说明该服务读什么、存什么、存多久、对外提供什么，与 fork 的固定评审版本配套。唯一的第三方输入是 WFSim 的公开贡献者 feed。

## 1. 数据来源

| 来源 | 读取内容 | 频率 | 说明 |
| --- | --- | --- | --- |
| `https://cdn.wfsim.app/stats/contributors.json` | 公开榜单：按天轮换的 `key`、可选 `name`、可选 `profile`、`points`、`week`、`recent`、`curve` | 每个采样周期一次（默认 1 小时） | 所有公开署名的贡献者都会被记录，不设名次门槛；服务从不向 WFSim 索取任何非公开数据 |
| 引擎版本接口（`wfsim.app/release.json`、simfleet releases） | 仅版本标记 | 启用时每 5 分钟 | 仅为独立版保留；官方 `/stats/` 页面不展示引擎标记 |

feed 为某行发布 `name` 时，该行才算**公开**。只有 `profile` 没有名字的行按匿名处理。

## 2. 存储

一份 JSON 文件（`dataFile`），每次采样后整体原子重写。

| 记录 | 结构 | 保留期 |
| --- | --- | --- |
| 快照 `entries[]` | `{t, p, w, r, i, g?}`：只含公开署名的贡献者，`points`/周/月数组按相同顺序加稳定整数 id；`g` 是所有人合成的站点总量 | 30 天，滚动删除 |
| 个人曲线 `curves{}` | `"p:<profile>"` 或 `"n:<name>"` → `{name, pts:[[t, points]]}` | `curveKeepDays`（默认 30）；前 7 天保留采样密度，之后按 6 小时抽稀 |
| 本地视图状态 `leftmarks`、`logline` | `leftmarks` 是“时间轴记录点”（图表左界）的时间戳集合；`logline` 是增速纵轴线性/对数的分界值 | 直到重置 |

没有 400 天档，也没有更深的归档和导出：长期记录属于 WFSim 自己的榜单与徽章归档，本副本只保留页面画 30 天窗口所需的数据。文件格式为 `v4`；旧 `v3` 文件因曾按人保存匿名贡献者而不读——`v3` 是本服务自己的早期格式（从作者的独立项目移植而来），不是上游 WFSim 发布过的格式。

## 3. 匿名贡献者

- 匿名行不生成 id、名字或曲线，只保留裸数字：其 points 计入每条快照的站点总量 `g`，并计入当前的积分分布图（该行显示为“匿名”，不带任何后缀）。因此不存在可跨 UTC 日拼接的个人记录，日界只需丢弃当天的裸数字。
- 匿名行永远不署名、也不会有个人曲线：`/api/curves` 只返回“曾公开署名且选项打开”的贡献者曲线。
- 匿名贡献者之后公开署名时，从那一刻起重新记录；服务不回填其匿名期的 points。

## 4. 撤回与数据源失联

- `curve: false`（或该行转为匿名）：服务停止采样，并在下一次成功抓取时删除该行曲线。
- 不存在“跌出榜单”这种撤回情形：feed 带的是所有参与贡献的行，没有名次截断。points 不再增长的行走（不再贡献、设备退役）只是停止采样，曲线在 `curveKeepDays` 后自然过期。
- feed 停止刷新时，页面不能继续把旧授权当成当前状态。当最后一次成功抓取早于 `max(2 × sampleMs, 2 小时)` 时，`/api/meta` 会给出 `stale: true`，`/api/curves` 即使文件中仍有数据也不返回曲线；feed 恢复后自动重新可见。它覆盖上游故障、证书过期、采样进程挂掉，以及“这份副本本来就没在刷新”的情况。
- 没有单独的删除接口：公开服务没有任何写入口。

## 5. 对外提供

| 接口 | 返回 | 可见性 |
| --- | --- | --- |
| `GET /api/meta` | 计数、采样周期、`retentionDays`、`curveKeepDays`、最近上游时间、`stale` | 公开 |
| `GET /api/bootstrap` | 近期快照、id→名字表、左边线、对数线、当前公开署名的成员列表 | 公开 |
| `GET /api/history` `?days=` | 快照序列 | 公开 |
| `GET /api/curves` | `{"curves":[{"key","name","pts"}]}` | 公开；仅公开署名且打开选项的行，`stale` 期间隐藏 |
| `GET /api/contributors` | 公开 feed 的代理 | 公开 |
| `GET /api/leftmarks`、`/api/logline` | 展示状态 | 公开 |
| `GET /api/engine-events` | 版本标记 | 公开，仅作信息展示 |

所有 `/api/*` 的写操作一律返回 `405`；维护操作在 HTTP 服务停止后于本机通过 `server/tools/dc.js` 执行（lock 文件防止并发写入）。CORS 只回应 WFSim 的固定 origin，绝不为 `*`。

## 6. 运行评审 demo

```
DC_DEMO=1 DC_DATA=server/data/sample.json node server/server.js
```

`sample.json` 为合成数据（`server/tools/make-sample.mjs` 生成，固定种子，无真实账号，30 天 720 条小时快照）。demo 模式不抓上游、不写任何数据、也不创建 lock 文件。
