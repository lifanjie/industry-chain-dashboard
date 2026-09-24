# AGENTS.md — 产业链每日监控看板（给 AI 助手的工作区约定）

> 这份文件由 DSH 自动加载进每一轮上下文。目的只有一个：**别把时间花在噪音文件上**。
> 本工作区 45.8MB / 269 文件，其中 **38.9MB（85%）是生成数据、抓取原料、备份、部署包与开发期脚本**；
> 真正的源码/配置只有 **5.9MB（13%）**，文档 0.6MB，测试 0.5MB（实测分类见 `AI改码效率核查.md`）。
> 修改任何东西之前先读这一页，能省掉一半的探索轮次。

## 0. 一句话结构

零 npm 依赖的 Node 单进程看板：`server.js`（HTTP + 静态 + 代理 + 收盘链）→ 浏览器端
`storage_dashboard.html`（桌面）与 `mobile.html`（手机）→ 计算核心 `picks_core.js`（选股/IC/四关/留出）、
`cyq_core.js`、`signals_core.js`、`alerts_core.js`、`night_core.js`、`cross_core.js`、`backtest_core.js`。
文档入口：`deploy.md`（部署与变更）、`roadmap.md`（逐轮日志）、`methodology.md`（方法与规律）。

## 1. 别读、别手改的文件（生成物）

| 文件 | 大小 | 说明 |
|---|---|---|
| `daily_bars_long.js` / `daily_bars.js` | 9.0MB / 0.4MB | 日线长/短历史，`bars_fetch.js` 生成 |
| `flows_long.js` | 7.7MB（**12 行**） | 资金流长历史，一行 ~650KB，**读一行就废掉一段上下文** |
| `cyq_bars_long.js` / `cyq_data.js` / `cyq_trend.js` / `cyq_hist.js` | 2.3MB+ | 筹码长历史与快照，`cyq_fetch.js` 生成 |
| `index_bars.js`、`events_data.js`、`character_data.js`、`fin_data.js`、`h1_data.js`、`sectors_data.js`、`history_recent.js`、`picks_data.js`、`night_data.js` | 0.1–0.5MB | 收盘链生成 |
| `picks_log.json`（**单行 0.6MB**）、`market_latest.json`、`alerts_log.json`、`leftside_watch.json`、`walkforward.json` | | 运行期状态/台账 |
| `dashboard-deploy.zip` | 6.5MB | 部署包产物（`node pack_deploy.js` 可重生成） |
| `art_*.html`、`jk_*.html`、`sina_*.html`、`jsst_*.html`、`zhk_ss.html`、`rf_*.html/txt`、`ls_*.txt` | ~3MB | 2026-08 抓取的文章/财报原始原料，**无代码引用**，只作人工参考 |
| `backups/`、`history_quarantine/`、`*.bak`、`*.pre400` | ~11MB | 备份与迁移前副本，**不是源码** |

**规则**：这些文件只允许"被程序读"，不允许手改；要改内容就改生成器（`*_fetch.js` / `*_core.js`）后重跑。
需要看它们的结构时，用 `node -e` 打印摘要，不要整文件读进来。

## 2. 检索纪律（最省时间的一条）

`grep` 默认扫全工作区（含 ignored/hidden）。裸搜一个跨文件符号会返回上百条命中，其中
**~70–90% 来自测试、`_*` 脚本、文档与生成数据**（实测：`scoreAt` 103 条里只有 11 条在源码）。

- 找代码：**永远**带上 `include`（如 `include: "*.js"`）或收窄 `path`（如 `path: "picks_core.js"`）。
- 找定义/调用：优先 `path` 指向具体文件；需要跨文件再放宽。
- `_*.js` / `_*.txt` 是**开发期一次性脚本**（不进部署包），阅读价值低；它们不是项目结构的一部分。
- 别用 `grep` 找数据：数据在生成物里，用 `node -e "console.log(require('./x.js').y)"` 或已有 CLI 看。

## 3. 编辑纪律

- 中文文件**一律用 `edit`/`write` 工具**（字节安全）。**不要**用 PowerShell
  `Get-Content | Set-Content` 改中文文件：曾把 `deploy.md` 写成双重编码、不可逆（roadmap §四十三·8）。
- 确实要用 shell 时显式写 `-Encoding utf8`。
- 全部文本是 UTF-8（无 BOM）。
- 大文件（`picks_core.js` 近 5900 行、`storage_dashboard.html` 2384 行、`test_picks.js` 近 3600 行）
  用 `grep` 定位行号再 `read offset/limit`，不要整读。

## 4. 验证阶梯（实测耗时，2026-09-18 本机）

| 命令 | 耗时 | 何时跑 |
|---|---|---|
| `node --check <file>.js` | <0.2s | 每次改完立刻 |
| `node test_dashboard.js` | **6s**（384 项） | 改 server/前端/数据健康后 |
| `node test_ai.js` | **1.2s**（81 项） | 改 `ai_api.js` / `ai_export.js` 后 |
| `node test_cyq.js` | **0.6s**（196 项） | 改筹码链后 |
| `node pack_deploy.js --check` | 数秒 | 加/删文件、改 `STATIC_ALLOW` 后 |
| `node --max-old-space-size=8192 test_picks.js` | **～1410s**（725 项，memo 开） | **只在收尾/提交前跑**，不要每改一处就跑 |
| `node test_picks.js --fast` | **18s**（278 项；跳重算小节，逐条播报跳过了什么） | 改选股链但只想验结构/语义时 |
| `node test_picks.js --only=11j3` | 只跑指定小节（`--list` 看 id） | 改一处只想验那一处时 |
| `node test_picks.js --only=13` | **0.1s**（缓存安全断言） | 动了 `fresh_require.js` / `memoWrap` 后 |
| `node _perf_picks.js [--fast]` | 全量 ≈7 分钟 / `--fast` ≈1 分钟 | 想证明"到底哪一步慢"时（归因专用） |

> ⚠ **全套必须加 `--max-old-space-size=8192`**（2026-09-24 起）。股票池 917 → 929 只后，
> 默认堆上限（本机 4288MB）在 §12 / §11c 处会 `FATAL ERROR: Ineffective mark-compacts near heap
> limit` 直接崩（实测崩在 984s、堆已到 4051MB）；加 8GB 上限后 725 项全过。本机 32GB RAM，
> 峰值 3.6–4.1GB，代价可接受。`--fast` 不跑那两节，不需要该参数。

`test_picks.js` 慢的**实测归因**（完整表见 `AI改码效率核查.md` §2.3）：不是装载
（指纹缓存已把装载压到 0ms/0.4s），而是**重算** —— `buildPack` 首次 **250–290s**、`shortPlan` **85s**、
`factorIC` **40s**、`promotionCheck` **45s**、`panelDays` 单次 6–7s（**常驻 234–273MB**）。
其中一部分**重复输入**的计算已被结果级 memo 消掉（同会话 1036s → 676–687s），剩下的主要是
两份 `buildPack`（short / swing）与各变体的**固有**证据计算。
内循环请用 `--fast` / `--only=`，或定向单跑：

```bash
node picks_core.js --promote        # 晋级检验单跑
node picks_core.js --sticky         # 换手粘性单跑
node _perf_picks.js --fast          # 只量便宜项（约 1 分钟）
```

## 4b. 结果级 memo（改 `picks_core.js` 前必读）

`picks_core.js` 顶部有一个结果级缓存 `memoWrap`，包了 `panelReport` / `factorIC` / `screenPortfolio` /
`shortPlan` 四个函数（**缓存"整次调用的返回值"，不是面板**）：

- **不要在派生 ctx 上期待命中**：只有 `buildCtx()` 返回的 ctx 带（不可枚举的）`__fileBacked` 标记，
  `Object.assign({}, ctx, …)` 的副本一律绕过缓存 —— 这是防"两个不同 ctx 撞键 → 静默错数"的闸门；
- **数据/配置一变就自动失效**：键含 `fresh_require.fingerprintDigest()`（sha1：size+mtime+ctime+头尾 64B）
  与 `JSON.stringify(CFG)`，不需要手工清理；
- **调用方拿到的是深拷副本**，可以就地改（`buildPack` 就 `delete A.raw`）—— 但别指望"我改了返回值能传给下一个调用方"；
- **怀疑数字不对时**：`PICKS_MEMO=0 node test_picks.js` 跑一遍对照，或 `PC.memoStats()` 看命中；
  要加新目标函数，先答三问（只依赖 数据/ctx/opts/CFG？有没有别处就地改返回值？能否 `structuredClone`？）；
- **别再打"把 `panelDays` 面板缓存搬到进程级"的主意**：一份面板常驻 **234–273MB**（旧注释写 80MB 已过时），
  一次调用要 5–10 份，收益上限 18% —— 实测结论写在 `AI改码效率核查.md` §2.4。

## 5. 数据新鲜度（别绕过）

生产模块里 `require`「收盘链会重新生成的数据文件」**必须**走 `FR.freshRequire`
（`fresh_require.js`）；只有 `fresh_require.STATIC_OK` 列出的代码/配置模块允许裸 `require`。
裸 `require` 会让同进程"先写后读"静默拿到旧数据 —— `test_dashboard.js` 8m 有硬断言钉住这一点。

## 6. 文档纪律

`roadmap.md` 253KB / 2098 行，只追加（每轮一节），**不要整体读**：用 `grep -n` 定位章节后
按 `offset/limit` 读。同类：`deploy.md` 103KB、`methodology.md` 98KB。
写完改动后：在 `roadmap.md` 追加本轮小节（含实测数字），必要时同步 `deploy.md` 的变更清单。
