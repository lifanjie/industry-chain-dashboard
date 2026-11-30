# AI 改码效率核查报告（2026-09-18）

> **需求原话**：「检查产业链每日监控看板的性能，目前AI修改代码越来越慢了」
> **方法**：把这句话拆成**两件不同的事**分别实测，避免把"看板慢"和"AI 慢"混成一个结论：
> ① **看板自身的运行时性能**（服务端 / 首屏 / 接口 / 内存）；② **AI 改码闭环的性能**（理解 → 检索 → 编辑 → 验证）。
> 每个数字都给复现命令。沿用项目纪律：**性能结论必须实测归因**（methodology §10.24 · 规律 32），
> 不允许顺着上一轮的说法写。

---

## 0. 结论摘要（三行）

1. **看板没有变慢**：首屏 1291KB → brotli **323KB**、本地服务端合计 **25ms**、重复访问 **304/0 字节**；
   接口响应都 ≤12KB；服务端进程 3 小时 42s CPU / 104MB RSS，无内存膨胀迹象。**慢的不是看板。**
2. **慢的是 AI 的验证闭环**：`node test/test_picks.js` 全套 **≈20–28 分钟**（本机空载实测 **1186s = 19.8 分钟**；
   项目此前记录 27.9 分钟，差异来自机器负载与数据状态），其中 `buildPack`（首次 ≈250s）、
   `12`（228s）、`shortPlan`（137s）、`midPlan`（119s）、`factorIC`（89s）等**少数几个小节占了 84%**；
   而 AI 每改一处都想跑它 —— 这是"越来越慢"的主因（数据越多 → 面板越长 → 重算越贵，**单调恶化**）。
   **内循环压到 18 秒**（`--fast`），**全套再压到 687s（同会话 −34%）**（结果级 memo，见 §2.4）。
3. **第二原因是检索信噪比**：工作区 45.8MB / 269 文件里 **85% 是生成物、备份、部署包与抓取原料**；
   一次裸 `grep` 的命中里只有 **10%–50% 来自源码**（`scoreAt` 103 条命中只有 11 条在源码里）。

**已交付**（详见 §4）：
- round 1：`AGENTS.md`（AI 工作区约定，已实测被自动加载）+ `test_picks.js` 内循环模式
  （`--fast` / `--only=` / `--list` + 逐小节实测耗时）+ `_perf_picks.js`（可复现的归因探针）；
- round 2：**结果级 memo**（`picks_core.js` 的 `memoWrap`，四个目标函数）+ `fresh_require.fingerprintDigest()`
  + 10 条缓存安全断言（`test_picks.js` 第 13 节）+ 把三处**过时的性能注释**改成实测口径。

---

## 1. 看板运行时性能（无退化）

**复现**：`node tools/dev/_perf_audit.js`（连本机 `127.0.0.1:8008`，需要登录口令；`TEST_USER`/`TEST_PASS` 可覆盖）

```
首屏 13 个资源：原始 1291 KB / 25 ms
                gzip 405 KB（省 69%）　brotli 323 KB（省 75%）
/daily_bars.js 419 KB → br 161 KB（Content-Encoding: br）
ETag 重验证：200 首次 161KB → 304 / 0 字节　✓ 未变更不重传
懒加载（按需，不计首屏）：history_recent.js 479KB(gz 218) / sectors_data.js 92KB(gz 21) / backtest_data.js 3KB
API 体积：/api/health 1.9KB　/api/positions 0.2KB　/api/sync 0.8KB　/api/alerts 11.9KB　/api/push/key 0.1KB
```

| 项 | 实测 | 判读 |
|---|---|---|
| 首屏传输 | 1291KB → **323KB br**（25ms/13 个资源，本机） | 与 `docs/TEST_REPORT.md` 第三节（337KB）同量级，**无退化** |
| 重复访问 | **304 / 0 字节** | ETag（size+mtime）生效 |
| 懒加载最大件 | `history_recent.js` **479KB**（gz 218KB） | 首屏无关；仅"多日对比"用。**唯一值得再看的大件** |
| 接口 | 全部 ≤12KB | 不是瓶颈（`/api/alerts` 11.9KB 是最大） |
| 服务端进程 | pid 64032，3h → CPU 42s / RSS 104MB | 无常驻膨胀迹象 |

> 结论：**"看板慢"这个假设被实测否掉**。用户感觉到的"慢"发生在 AI 改码这一侧，见下。

---

## 2. AI 改码闭环：28 分钟到底花在哪

### 2.1 单函数实测（复现：`node tools/dev/_perf_picks.js`，约 7 分钟）

高负载下的一次全量（与另一套测试并发跑，数字偏大，仅看**占比**）：

| 函数 | 单次耗时 | 占比 | 备注 |
|---|---|---|---|
| `shortPlan` | **117.0s** | 29.3% | 变体 × 状态路由矩阵；`buildPack` 内部也调它 |
| `factorIC([1,3,5,10,20])` | **63.7s** | 16.0% | 因子 × 期限 IC 面板 |
| `promotionCheck` | **58.8s** | 14.7% | 训练段四关 + 留出段组合层 |
| `panelReport({})` | 22.8s | 5.7% | 内部先算 1 份全池面板 |
| `midPlan` | 19.6s | 4.9% | |
| `walkforwardAll` | 18.0s | 4.5% | |
| `panelReport([1,3])` | 17.9s | 4.5% | |
| `capPlan(mid)` | 11.3s | 2.8% | |
| `panelDays({})` | **10.5s** | 2.6% | **+321MB heap**（注释里写的 80MB 已过时） |
| `screenPortfolio([1,3])` | 9.7s | 2.4% | |
| `walkforward` | 9.4s | 2.4% | |
| `panelDays([1,3,5,10,20])` | 8.9s | 2.2% | |
| `compositeIC(3 keys)` | 8.6s | — | |
| `stickyPlan` / `stickyPlan(7 bands)` | 7.5s / 7.4s | — | 7 档扫描几乎不加价（面板复用） |
| `charCheck` / `pickDay` | 0.04s / 0.02s | — | 便宜（吃现成 ic/sc） |

合计 **399.2 秒 / 20 项**。空载复测（`--fast` 子集）普遍低 30% 左右（`panelDays` 7.4s、`panelReport` 16.4s），
说明**并发会让归因数字整体上浮**，但结构不变。

### 2.2 装载已经不快了（不是瓶颈）—— 复核 §四十四 的结论

```
freshCacheStats: {hits:1, misses:6, size:6, keys:[daily_bars_long, fin_data, h1_data, character_data, cyq_bars_long, index_bars]}
buildCtx 单次 382–537ms
```

指纹缓存（`fresh_require.js`）确实在命中，装载只占整套的**几十分之一**。
`docs/deploy.md` 早期那句"耗时变长是因为 freshRequire"已被项目自己改成实测口径（roadmap §四十四）——
**本次复核支持改口后的结论**：慢在**重算**，不在装载。

### 2.3 全套 28 分钟的逐小节实测

`test_picks.js` 现已自带逐小节计时（本轮新增）。**空载全套一次运行（`node test/test_picks.js`，
exit 0 / 671 项全部通过 / 合计 1186.2s ≈ 19.8 分钟）**的实测表：

| 小节 | 耗时 | 占比 | 说明 |
|---|---|---|---|
| `11c` 大盘基准 | **287.1s** | 24.2% | **首次 `buildPack`** 就在这里（≈250s）+ 自己的基准计算 |
| `12` 方法论与证据分级 | **228.1s** | 19.2% | 台账/证据分级重算 |
| `11e` 只做短线作战板 | **136.5s** | 11.5% | 变体 × 状态路由 |
| `11f` 中线作战板 + 两板对照 | **119.3s** | 10.1% | |
| `11b` 因子 × 期限 IC 矩阵 | **88.9s** | 7.5% | `factorIC` |
| `11` 两假设拆分面板 | 77.5s | 6.5% | 4 份全池面板 |
| `11i4` 非重叠 t | 58.4s | 4.9% | 多次 `panelDays` |
| `11i2` 股性四关 | 51.3s | 4.3% | |
| `11j3` 晋级检验 | 44.8s | 3.8% | `promotionCheck` |
| `11j4` 组合约束 A/B | 23.2s | 2.0% | `capPlan` ×2 |
| `11j2` 换手粘性 | 19.6s | 1.7% | |
| `11i5` walk-forward | 18.3s | 1.5% | |
| `5d` 短线三件 | 15.7s | 1.3% | |
| `11i` 候选因子筛选 | 14.2s | 1.2% | |
| 其余 21 个小节 | ≤0.6s | — | 合计 ≈1.5s |

**判读**：

- **前 5 个小节 = 68%**，前 13 个 = 99%。**84% 的时间花在 6 个小节上**（>50s 的那 6 个）。
- `11c` 之所以最贵，是因为它**第一次**调用 `packOnce()` 触发 `buildPack`（≈250s：4 份
  `panelReport` + `shortPlan` + `midPlan` + `boardsPlan` + `walkforwardAll`）。
  因此 `11d/11g/11j` 这些"自己只有 0.1s"的小节**实际上挂着同一份成本**——
  **跳过 `11c` 而留下 `11g`，成本就会挪到 `11g` 头上**（本轮实测踩过：`--fast` 因此从 18s 变成 357s）。
  这条已作为硬约束写进 `test_picks.js` 的 HEAVY 名单注释。
- **数据越多 → 面板越长 → 这些数字单调变大**：这就是"AI 改码越来越慢"的机制本身，
  不是偶发变慢。

**已知的一个大坑**：`buildPack` 首次调用实测 ≈250–336s（视机器负载），而源码注释里仍写着
"1 次 = 6 次全池面板 ≈ 25 秒"（`test_picks.js:128` 附近）—— 长历史提到 400 根、因子变多之后，
这个注释**已经过时十倍以上**。AI 若照注释安排"跑一次包不大"，会严重误判成本。
（**本轮已把这条注释与 `picks_core.js` 里两处同类注释改成实测口径**：见 §4.4。）

### 2.4 那"缓存"能不能解决？—— 实测把两条路分开，一条否掉、一条走通

#### (a) 冗余度实测：全套有 242s（21.8%）是**重复输入的计算**

用 `node -r <探针> test_picks.js` 钩住 `picks_core` 的导出，统计每个重函数"调了几次 / 有几个不同签名"
（探针脚本见 §5；它只统计**顶层调用**，函数内部的嵌套调用由被调函数自己计）：

| 函数 | 调用次数 | 不同签名 | 重复次数 | 总耗时 | 其中**冗余**耗时 |
|---|---|---|---|---|---|
| `buildPack` | 2 | 2 | 0 | 455.8s | 0.0s |
| `shortPlan` | 2 | 1 | 1 | 174.9s | **84.4s** |
| `panelReport` | 12 | 8 | 4 | 150.5s | **60.7s** |
| `factorIC` | 5 | 3 | 2 | 149.8s | **60.9s** |
| `promotionCheck` | 1 | 1 | 0 | 46.0s | 0.0s |
| `panelDays` | 9 | 3 | 6 | 45.7s | 27.9s |
| `stickyPlan` / `capPlan` | 3 / 2 | 3 / 2 | 0 | 17.8s / 17.3s | 0.0s |
| `screenPortfolio` | 2 | 1 | 1 | 14.3s | **6.5s** |
| 其余 | — | — | — | ~55s | ~1s |
| **合计** | | | | **1110.5s** | **242.1s** |

#### (b) 面板级缓存：**否掉**（内存代价与收益不成比例）

| 实测 | 数值 | 说明 |
|---|---|---|
| 一份 `panelDays` 结果常驻 | **234–273MB**（`--expose-gc` 强制回收后） | 源码注释里的"约 80MB/份"**已过时三倍** |
| 挂 2 份 / 3 份 | 538MB / 772MB | 线性增长 |
| 一次调用的**不同面板份数** | `factorIC` 1、`panelReport` 1、`capPlan` 1、`stickyPlan` 1、`midPlan` 1、**`promotionCheck` 5**、**`shortPlan` 5**（v2/s1/auto/mr1/mr2） | 用代码自己的 `ctx._panelCache` 数的 |
| 一个 `buildPack` | 十来份 | ⇒ 缓存面板要 **GB 级**，正是 `panelDays` 注释里记过的 4GB OOM 路径 |

结论：要吃到那 242s 里的面板部分，得挂 5–10 份面板（1.2–2.7GB）；而每份面板只值 6–7s。
**收益上限 18%、内存代价 GB 级、且与项目已记录过的 OOM 同路** —— 不值得。项目在 §四十四 留的
"下一轮：缓存 IC 面板"这条**到此有了实测答案：不该缓存面板**。

#### (c) 结果级缓存：**走通**（缓存"整次调用的返回值"，而不是面板本身）

关键观测：这些函数的**返回值很小**，而重算很贵。

| 目标 | 重算 | 结果 JSON | `structuredClone` |
|---|---|---|---|
| `shortPlan({})` | 85.5s | 3.7KB | 0.18ms |
| `factorIC([1,3,5,10,20])` | 39.5s | 38.4KB | 0.42ms |
| `panelReport({raw,halves})` | 16.4s | 184.4KB | 1.56ms |
| `screenPortfolio([1,3])` | 6.0s | 0.8KB | 0.08ms |

**用 1 毫秒换 6–85 秒。** 于是实现 `memoWrap`（`picks_core.js` 顶部），只包
`panelReport` / `factorIC` / `screenPortfolio` / `shortPlan` 四个。
三个安全前提（缺一条都不该上）：

1. **键 = 数据指纹 + ctx 签名 + CFG 摘要 + 规范化 opts**。数据指纹是 `fresh_require` 新增的
   `fingerprintDigest()`（sha1，覆盖 **size + mtimeMs + ctimeMs + 头/尾 64B** —— 与它自己的新鲜度判据
   **逐项一致**，不引入第二套真假标准）；收盘链重写文件 ⇒ 指纹变 ⇒ 旧结果自然失效。
2. **只认 `buildCtx` 产出的 ctx**（挂**不可枚举**标记 `__fileBacked`）。测试里的合成 ctx、
   `Object.assign({}, ctx, …)` 派生副本一律不参与 —— 否则两个不同的 ctx 可能撞同一个键，那是**静默错数**。
3. **存/取都 `structuredClone`**：调用方拿到独立副本。这不是洁癖 —— `buildPack` 真的会
   `delete A.raw` 就地改 `panelReport` 的返回值，不隔离缓存就会被污染。

另有两条纪律：结果里带 `error` 的不入缓存；深拷失败则**放弃这一次缓存**（fail-open）。
开关 `PICKS_MEMO=0`（出问题一键兜底）、容量 `PICKS_MEMO_CAP`（默认 24 条，结果都小）、
自检 `memoStats()/memoClear()/memoConfig()`。

#### (d) 效果（同一台机器、同一份数据、**同一会话内对照**）

> 对照口径很重要：round 1 那次 1186.2s 是在**另有并发任务**时测的；下面用同一会话、
> 同一份 `test_picks.js`（除开关外完全同版本）跑的 ON / OFF 两次，才是可比的数字。

| | 全套耗时 | 通过项 | 峰值 RSS |
|---|---|---|---|
| 结果级 memo **关闭**（`PICKS_MEMO=0`） | **1036.3s** | 681 | 3832MB |
| 结果级 memo **打开**（默认） | **676–687s**（两次） | 681 | **3571MB** |
| （参考）round 1 并发环境下的基线 | 1186.2s | 671 | — |

省 **349–360s（−34%）**，**峰值内存没有变差**（3571MB vs 3832MB，差异在噪声内 ——
缓存条目本身只有 0.8–184KB × ≤24 条）。主要来自这几个小节（同一会话的前后对比）：

| 小节 | 前 | 后 | 省 |
|---|---|---|---|
| `11f` 中线作战板 | 103.2s | **0.0s** | −103.2s |
| `11e` 短线作战板 | 103.3s | **24.2s** | −79.1s |
| `11c` 大盘基准（含首次 buildPack） | 254.3s | **196.7s** | −57.6s |
| `11i2` 股性四关 | 43.7s | **0.1s** | −43.6s |
| `11j3` 晋级检验 | 40.8s | **6.2s** | −34.6s |
| `11b` IC 矩阵 | 73.2s | **59.8s** | −13.4s |
| `11` 两假设拆分 | 63.9s | 51.0s | −12.9s |

> 比预估的 18% 多省了不少：因为 `shortPlan` 内部那 5 次 `panelReport`、`promotionCheck` 内部的
> `factorIC`、以及后面小节对同一份 `panelReport`/`factorIC` 的复用**全都命中**了 ——
> 这正是必须"包在定义处、而不是只包导出对象"的原因。
> 反过来也说明：**探针只能给"上限"，真实命中面比"顶层签名重复"更大**。


---

## 3. 第二原因：检索信噪比（命中里只有一两成是源码）

### 3.1 工作区构成（复现：见 §5 的命令）

| 类别 | 文件数 | 体积 | 占比 |
|---|---|---|---|
| 生成数据（`*_data.js`/`*_bars*.js`/`flows_long.js`/`picks_log.json`…） | 29 | 22.53 MB | **49.2%** |
| 备份 / 隔离副本（`backups/`、`history_quarantine/`） | 5 | 6.68 MB | 14.6% |
| 部署包 `dist/dashboard-deploy.zip` | 1 | 6.52 MB | 14.2% |
| **源码 / 配置** | 110 | **5.88 MB** | **12.8%** |
| 抓取原料（`art_*`/`jk_*`/`sina_*`/`rf_*`/`ls_*`，**无代码引用**） | 30 | 2.33 MB | 5.1% |
| 开发期脚本 `_*`（不进部署包） | 73 | 0.78 MB | 1.7% |
| 文档 | 13 | 0.57 MB | 1.2% |
| 测试 | 8 | 0.52 MB | 1.1% |
| **合计** | **269** | **45.82 MB** | 非源码 **≈85%** |

> 口径说明：分类按**文件名/路径**单次归桶，不重叠。"生成数据"里有 **6.28MB 其实是根目录的旧副本**
> （`daily_bars_long.js.pre400` 4.75MB、`daily_bars.js.pre400` 0.41MB、`picks_log.json.bak-*` 0.59MB、
> 5 个 `*_data.js.bak` 0.53MB）—— 按名字被归进"生成数据"。
> 结论不变：**真正的源码/配置只有 5.88MB。**
>
> ⚠ **本表是 2026-09-26（工程化改造 P0）的按文件名分类快照 —— 别再拿它当现状**：之后 P0–P7 把文件全搬进
> `data/`/`archive/`/`src/`/`public/` 等子目录，`backups/` 也从 6.68MB 涨到 93MB（停车区 gzip 归档）。
> **当前工作树构成**改由 `node scripts/ws_size.js`（唯一实现）给出，AGENTS.md 开头那组数就是它的输出，
> 并由 `constraints.js` 的 `ws-size` / `ws-code-mb` 两条 claim **带带宽**守着（口径：不含 `.git`/`node_modules`，
> "非源码"= `data/`+`archive/`+`backups/`+`dist/`+`history_quarantine/`，与上表**按文件名**的口径不同）。

### 3.2 一次 `grep` 的命中分布（与 DSH 工具**同参数**：`rg --no-ignore --hidden --json`）

| 模式 | 总命中 | 源码 | 测试 | `_*` 脚本 | 生成数据 | 文档 |
|---|---|---|---|---|---|---|
| `scoreAt` | 103 | **11（10.7%）** | 35（34.0%） | 25（24.3%） | 13（12.6%） | 19（18.4%） |
| `require(` | 433 | **214（49.4%）** | 113（26.1%） | 85（19.6%） | 12（2.8%） | 9（2.1%） |
| `function ` | 1780 | 1311（73.7%） | 212（11.9%） | 111（6.2%） | 140（7.9%） | — |

工具侧边界（读 DSH 源码得到，`packages/fs/tool-fs-search/src/`）：
grep 只内联保留**前 250 条**、每条预览**≤2000 字节**；raw stdout 上限 20MB；
`glob`/`grep` 强制 `--no-ignore --hidden`（**因此放 `.gitignore` 不会让搜索变快**，只有真正的隔离/归档才行）。

### 3.3 一次误读就能废掉一段上下文

| 文件 | 体积 | 行数 | 每行均值 |
|---|---|---|---|
| `flows_long.js` | 7.68 MB | **12** | **656 KB/行** |
| `picks_log.json` | 0.60 MB | **1** | 617 KB/行 |
| `daily_bars_long.js` | 8.99 MB | 803 | 11.5 KB/行 |

read 工具对**单行**有 2000 字节预览上限（所以不会真把 650KB 塞进来），但
`grep` 的**命中年限**与**扫描成本**照旧，且"读错了文件"这类误判会白烧几轮。

### 3.4 文档体积

`docs/roadmap.md` 253KB / 2098 行 + `docs/deploy.md` 103KB + `docs/methodology.md` 98KB = **454KB**。
按项目惯例"每轮在 roadmap 追加一节"，**读**它是主要成本（整读一次 ≈ 10 万 token 量级），追加本身很便宜。

---

## 4. 本轮已做的改动（都带验证）

### 4.1 `AGENTS.md`（新增）—— 已实测被 DSH 自动加载

DSH 的 `agent-instructions` 会在启动时加载工作区根的 `AGENTS.md`（`packages/context/agent-instructions`；
候选名默认 `AGENTS.md`/`CLAUDE.md`）。**本工作区没有 `.git`**，实测仍生效：
写入后**下一轮**的系统提示里出现 `Instructions from: AGENTS.md`（内容已被注入）。

内容：生成物清单（别读/别手改）、检索纪律（`grep` 必须带 `include`/收窄 `path`）、
编辑纪律（中文文件用 `edit` 工具，别用 `Get-Content|Set-Content`——项目曾被这样写成双重编码且不可逆）、
验证阶梯（各套件实测耗时）、新鲜读取纪律、文档纪律。

### 4.2 `test_picks.js`：内循环模式 + 逐小节实测耗时

改造前：只有"全套 28 分钟"一档，AI 每改一处要么不验、要么等半小时。
改造后（**默认行为一个字不变**）：

```bash
node test/test_picks.js --list            # 列出小节 id / 是否重算
node test/test_picks.js --only=7b         # 只跑指定小节（逗号分隔）
node test/test_picks.js --fast            # 跳过重算小节
node test/test_picks.js                   # 全套（收尾必跑）
```

- 每个小节结束打印 `⏱ 本节用时 Ns`；结尾打印**按耗时排序的逐小节表**（名单据此维护，不靠感觉）。
- 跳过时**逐条明说**，结尾再汇总一次，并打印
  "被跳过的小节里的断言**这一次没有执行** —— 收尾/提交前必须跑一次不带参数的全套"。
  **不做成"静默跳过"**：项目纪律是"禁止看起来没问题"。

**验证**：

| 检查 | 结果 |
|---|---|
| `node --check test/test_picks.js` | 通过 |
| `node test/test_picks.js --list` | 正确列出 37 个小节、16 个标"重算" |
| `node test/test_picks.js --only=7b` | **0.9s** 退出 0，通过 26 项，明确报告"跳过 34 个小节" |
| `node test/test_picks.js --fast`（第一版名单） | 357.6s —— **被逐小节计时抓到 `11d` 一节就 336.3s**（它首次触发 `buildPack`） |
| `node test/test_picks.js --fast`（按实测表修订后） | **17.9s** 退出 0，通过 **231 项**，跳过 16 节并逐条列出 |
| `node test/test_picks.js`（不带参数，全套） | **1186.2s** 退出 0，**671 项全部通过**（改造前整套也是全绿；项数随数据状态浮动） |
| `node tools/pack_deploy.js --check` | 通过（`test_picks.js` 随包，改动未破坏四项一致校验） |

**内循环效果**：同样一次"改完验一遍"，从 **≈20 分钟 → 18 秒（66×）**；
不再需要"要么不验、要么等半小时"。

> 这次"名单被实测纠正"正是加计时的原因：**凭感觉分类会把 5 分钟的小节当轻量**，
> 也会把"自己 0.1s、但挂着 `buildPack`"的小节当成可以留下。

### 4.3 `_perf_picks.js`（新增，`_` 前缀 = 不进部署包）

把"哪个函数慢"变成一行命令（`node tools/dev/_perf_picks.js` / `--fast` / `shortPlan`）。
它替掉了口头结论：上面 §2.1 的表就是它打印的。

### 4.4 结果级 memo（round 2 主体：`picks_core.js` + `fresh_require.js`）

**改了什么**（设计依据与实测见 §2.4）：

| 文件 | 改动 |
|---|---|
| `fresh_require.js` | 新增 `fingerprintDigest()`（sha1 摘要，覆盖 size+mtimeMs+ctimeMs+头/尾 64B，**与它自己的新鲜度判据逐项一致**）并导出；`freshCacheStats()` 顺带报出 digest |
| `picks_core.js` | 顶部新增 `memoWrap` / `memoStats` / `memoClear` / `memoConfig`；`buildCtx` 给返回的 ctx 挂**不可枚举** `__fileBacked`；文件末尾把 `panelReport` / `factorIC` / `screenPortfolio` / `shortPlan` 重新赋值为包装版（内部调用方也命中）；新增 3 个导出 |
| `test_picks.js` | 新增第 **13** 节：10 条缓存安全断言（0.1s，不列入 `--fast` 跳过名单）；三处过时性能注释改成实测口径 |
| `picks_core.js` 注释 | `panelDays` 的"80MB/份"→ **实测 234–273MB**；`buildPack` 的"≈25s / 2–3 分钟"→ **实测首次 ≈250–290s**；并写明"别再打面板级缓存的主意"及原因 |

**验证（四层，都可复现）**：

| 层 | 证据 | 结果 |
|---|---|---|
| ① 安全不变量 | 15 条：命中 / 别名隔离 / 跨 ctx 复用 / **数据改写必失效** / 数据改回仍失效 / 合成 ctx 不入缓存 / CFG 进键 / 可关闭 | **15/15 通过** |
| ② 真实数据等价性 | 同一份真实数据，`PICKS_MEMO=1` 与 `=0` 各跑一次，四个函数输出 JSON 的 **sha1 逐一对比** | 四个 hash **完全相同** |
| ③ 专用回归 | `node test/test_picks.js --only=13` | 10 项通过（`PICKS_MEMO=0` 时**同样 10 项通过** —— 该节测机制，不测默认开关） |
| ④ 全套 | `node test/test_picks.js`（memo 默认开） | **exit 0 / 681 项全部通过 / 687s** |
| ⑤ **全日志逐行比对** | ON 与 OFF 两次全套（同版本，只差开关）的日志去掉计时行后逐行 diff | **760 行 vs 760 行，仅 5 行不同**，且全部是固有非确定性：临时目录名、临时文件时间戳、由它们派生的指纹（2 行），以及本测试**故意报告**的"启动时开关是开还是关" |

**效果**：全套 **1036s → 687s（−34%，同一会话对照）**；`--fast` 内循环仍在 18s 量级（13 节只加 0.1s）。
代价：memo 条目本身很小（结果 0.8–184KB × ≤24 条 ≈ 数 MB），`PICKS_MEMO=0` 可一键回到旧行为。

---

## 5. 复现命令清单

```bash
# ① 看板运行时
node tools/dev/_perf_audit.js                     # 首屏体积/耗时/压缩/ETag/接口体积（需服务在 8008）

# ② AI 闭环：单函数归因
node tools/dev/_perf_picks.js                     # 全量（约 7 分钟）
node tools/dev/_perf_picks.js --fast              # 便宜项（约 1 分钟）

# ③ AI 闭环：套件耗时（round 2 之后的实测）
node test/test_dashboard.js                  # 4.1s / 319 项
node test/test_ai.js                         # 1.2s / 81 项
node test/test_cyq.js                        # 0.6s / 196 项
node test/test_picks.js                      # 全套 687s / 681 项（memo 开）；PICKS_MEMO=0 可对照
node test/test_picks.js --fast               # 内循环 18s（跳重算小节，逐条播报跳过了什么）
node test/test_picks.js --only=13            # 只跑缓存安全断言（0.1s）

# ④ 缓存自检 / 对照
node -e "const PC=require('./picks_core.js');console.log(JSON.stringify(PC.memoStats()))"
PICKS_MEMO=0 node test/test_picks.js         # 关掉 memo 跑全套，用于等价性对照

# ⑤ 工作区构成（§3.1 的数字）
Get-ChildItem -Recurse -File -Force | Measure-Object Length -Sum
rg --no-ignore --hidden --count-matches -e scoreAt
```

---

## 6. 建议（按性价比排序）

### P0（已做，立即可用）
- 内循环：`--fast` / `--only=`（18s），**收尾跑一次不带参数的全套**（687s）。纪律已写进 `AGENTS.md`；
- 结果级 memo 默认开启；怀疑"数字不对"时用 `PICKS_MEMO=0` 对照跑一次（最快的排除法）。

### P1（已完成 —— 项目在 §四十四 留的"下一轮缓存 IC 面板"到此有了实测答案）
**结论：不该缓存面板**（一份常驻 234–273MB、一次调用要 5–10 份、收益上限 18%、且与已记录的 OOM 同路），
**改为缓存"整次调用的返回值"**（0.8–184KB / 1ms 级克隆换 6–85s），已实现并验证（§2.4 / §4.4）。

若还要继续压，下一步的杠杆**不是"再缓存"，而是减少重算本身**：
- 现在最大两块是 `11c`（196.7s）与 `12`（205.6s），各占 ~29%，本质是**两份 `buildPack`**
  （short / swing 两个 profile，面板确实不同）；
- `11i4`（54.0s）与 `11b`（59.8s）是**多次面板 + IC 重算**，属于"证据计算的固有成本"；
- 真要动它们，属于**产品/证据层面的取舍**（少算几个变体、少一个 profile 对照），不是性能技巧；
- 动之前先量：`node tools/dev/_perf_picks.js` + `test_picks.js` 结尾的逐小节表，**不要凭感觉**（§四十四 的教训）。

### P2（检索层）
`AGENTS.md` 已写纪律。进一步的**归档**（把 `_*` 脚本、抓取原料、`.pre400`、部署包移出工作区）**一律没动**：
实测它们对 ripgrep 耗时贡献 <100ms，主要影响是命中噪音；而 `positions.json.bak` 被
`test_dashboard.js` 断言引用、`daily_bars_long.js.pre400` 是迁移前副本 —— **用户数据不该由 AI 顺手处置**。
若要做，建议单独一轮，移入 `D:\dsh-archive\<日期>\` 并留 manifest + 回滚命令。

### P3
- 文档分层：`docs/roadmap.md` 按时代拆成 `roadmap/2026-08.md`、`roadmap/2026-09.md` + 索引（本轮未动，等确认）。
- `history_recent.js` 479KB（gz 218KB）懒加载包：与首屏无关，若手机端"多日对比"慢再议。
- 初始化 git（`git init` + `.gitignore`）：收益是**能 diff**（AI 不用重读文件确认改动），
  但注意 **DSH 的 grep/glob 走 `--no-ignore`，`.gitignore` 不会让搜索变快**。

---

## 7. 没做的（如实记录）

1. **没有把 memo 扩到更多函数**：只包了实测有冗余的四个。要给 `promotionCheck` / `capPlan` /
   `walkforward` 等加缓存，先答 `memoWrap` 注释里的三个问题（只依赖 数据/ctx/opts/CFG？有没有别处就地改返回值？
   能否 `structuredClone`？），并用 `memoStats()` 量收益 —— 别凭感觉加。
2. **没删/没移任何文件**（含 11MB 备份与 6.5MB 部署包）——理由见 P2。
3. 没做真机/浏览器端首屏实测（需 Chrome + `--browser`），服务端侧数字不覆盖手机渲染。
4. HEAVY 名单与 §2.3 的逐小节表依据**本机、当期数据**（400 根长历史）的实测；
   数据继续变长后请按每次运行结尾的实测表复核。
5. 没做"跨进程"缓存（例如把 `buildPack` 的结果落盘复用）：那会引入"文件何时过期"的新问题，
   且与项目已有的 `picks_data.js`（收盘链落盘的那一份）职责重叠 —— 需要先设计再动手。

---

## 4b. 结果级 memo（改 `picks_core.js` 前必读）

`picks_core.js` 顶部有一个结果级缓存 `memoWrap`，包了 `panelReport` / `factorIC` / `screenPortfolio` /
`shortPlan` 四个函数（**缓存"整次调用的返回值"，不是面板**）：

- **不要在派生 ctx 上期待命中**：只有 `buildCtx()` 返回的 ctx 带（不可枚举的）`__fileBacked` 标记，
  `Object.assign({}, ctx, …)` 的副本一律绕过缓存 —— 这是防"两个不同 ctx 撞键 → 静默错数"的闸门；
- **数据/配置一变就自动失效**：键含 `fresh_require.fingerprintDigest()`（sha1：size+mtime+ctime+头尾 64B）
  与 `JSON.stringify(CFG)`，不需要手工清理；
- **调用方拿到的是深拷副本**，可以就地改（`buildPack` 就 `delete A.raw`）—— 但别指望"我改了返回值能传给下一个调用方"；
- **怀疑数字不对时**：`PICKS_MEMO=0 node test/test_picks.js` 跑一遍对照，或 `PC.memoStats()` 看命中；
  要加新目标函数，先答三问（只依赖 数据/ctx/opts/CFG？有没有别处就地改返回值？能否 `structuredClone`？）；
- **别再打"把 `panelDays` 面板缓存搬到进程级"的主意**：一份面板常驻 **234–273MB**（旧注释写 80MB 已过时），
  一次调用要 5–10 份，收益上限 18% —— 实测结论写在 `docs/AI改码效率核查.md` §2.4。
