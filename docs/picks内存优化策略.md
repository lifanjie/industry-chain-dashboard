# picks 内存优化策略（`picks` 那一步为什么在 8GB 机器上跑不完，以及怎么修）

> **本页数字是"某一次实测的读数"，判据命令才是唯一真相源。** 面板随逐日存档增长（575 天 × 约 690 行 /
> 396,662 行是 2026-10-04 的读数），所以任何一个数字都会漂 —— 要复核就重跑 §七 的命令。
> 立项与逐轮记录：`docs/roadmap.md`；部署侧口径：`docs/上线发布清单.md` 第四章。

---

## 〇、30 秒版

1. **不是机器内存不够**（8GB 上六档堆全试过、机器侧富余 6.9GB），也**不是"堆上限没配对"**
   —— 是**计算过程自身的活对象足迹**。
2. 根因定位到**一行数据结构的写法**：`panelDays` 的行对象用 `r["f"+h] = …` 这类**计算键事后加字段**，
   把整行推进了 V8 的 **dictionary mode**。同一批字段与值，只差"怎么挂上去"：
   **1836B/行 → 612B/行**（`%HasFastProperties` 由 `false` 变 `true`）。
3. 换算到真实面板：**一份面板的堆内占用 1543MB → 602MB**（−61%）；一次 `--reexport` 里要同时/相继
   物化十来份 ⇒ 8GB 机器上那 3.3GB 的峰值就是这么来的。
4. **已落地并实测**：`src/core/picks_engine.js` 的行字面量预占 `f/fo/e/r` 四族键。
   同一份数据：开发机**修前 heap 3072 → 134（V8 堆溢出）@56s；修后 heap 3072 → 0 @818s**。
5. **★ 但"本机 3072 跑通"不能给生产定档（2026-10-05 生产隔离实测）**：
   生产（node v22 / 2 核）在 **3072 上仍 OOM@3.9GB**，**4096 才跑通：退出码 0、墙钟 2099s（35 分钟）、峰值 5.22GB**。
   根因是**同一个 flag 在两边不等于同一个上限**：`heap_size_limit` 生产 **3120MB** vs 开发机 **3264MB**
   （node22 vs node25）。⇒ **容量档位必须在目标机器上量，不许外推。**
6. **结果不变（两条独立判据）**：① 六个面板变体逐行逐字段摘要 sha256 完全一致；
   ② 端到端 `byte_diff --mask-time` ⇒ **`✓ 归一化后逐字节一致`**。
7. **★ 顺手抓到的第二个真缺陷**：`dsh-picks.timer` 定在 03:10，而 `picks`/`leftside` 的守卫都是
   `本地 <15:05 ⇒ "未到收盘时间"`，单元 ExecStart 又**没带 `--refetch`** ⇒ 那一跑每晚
   「跳过 2 步 / 成功 0 / 失败 0」**退出 0**：systemd 记成功、产物永不更新。修法与判据见 §六。

---

## 一、怎么量（口径先立住，不然数字没意义）

**绝不在生产数据上跑 `--reexport`**（它会重写 `data/picks_data.js`）。固定动作：

```bash
# ① 冻结一份数据副本（50MB，秒级），之后所有实验都打在副本上
cp -a data/. /tmp/memtest/
# ② 跑（DSH_DATA_DIR 是数据根的唯一重定向开关）
DSH_DATA_DIR=/tmp/memtest PICKS_MEMTRACE=1 \
  node --expose-gc --max-old-space-size=3072 src/core/picks_core.js --reexport
```

`PICKS_MEMTRACE=1` 是 `src/core/picks_memo.js` 里现成的阶段探针：每个天然安全点打印
`heapUsed(rss) / 面板 N 份≈XMB / memo / segCache 天数`。**它是本页所有阶段数字的来源，本身不用改。**

两个辅助探针（**本仓 `tools/` 里没有**，因为它们是"一次性的量尺"而不是常驻工具；命令与口径照抄下面即可）：

- 面板/行对象的堆内占用：`--allow-natives-syntax --expose-gc` + `%HasFastProperties(row)`，
  阶段之间强制 `global.gc()` 两次 —— **此时的 `heapUsed` 才是活对象**。
  ⚠ 别忘了把 `panelDays` 的**返回值也置空**：只清 `ctx._panelCache` 量到的是 0 变化（返回值自己就持有整份面板）。
- 逐行逐字段对拍：把每行**值为非 null 的键**按键名排序拼成串再 sha256。**不要直接比 `v8.serialize`** ——
  预占键会让字节数变大（单行 1053B → 1124B），那比的是**形状**不是**读数**。

---

## 二、根因：行对象进了 dictionary mode

`panelDays` 逐日给全池打分，每天几百行，每行 63 个字段（2026-10-04 口径）。行的构造是
"字面量给静态字段 → `...Factors.rowOf(...)` 铺因子 → **事后**用计算键补 `r["f"+h]` / `r["e"+h]` /
`r["fo"+h]` / `r["r"+h]`"。

V8 对**事后用计算键**加字段的对象会走 `NormalizeProperties`：整行从 fast-properties 退化成
**字典（哈希表）**存储。合成 A/B（同字段、同值、只差挂法）实测：

| 写法 | 字段数 | 堆内字节/行 | `%HasFastProperties` |
|---|---|---|---|
| 现状：字面量 + 事后计算键 | 37 | **1836 B** | **false** |
| 字面量里一次给全 | 37 | **612 B** | **true** |

⇒ **每行省 1224B（−67%）**，而且**不是靠删字段** —— 字段一个没少，只是不再进字典。

真实面板的对照（同一份冻结数据、同一台机器、期限 1/3/5）：

| 量 | 修前 | 修后 |
|---|---|---|
| 一份面板 **堆内活对象** | **1543 MB** | **602 MB** |
| 一份面板 `v8.serialize` | 398 MB | 446 MB |
| 单行 `v8.serialize` | 1053 B | 1124 B |
| 行字段数 | 63 | 75（多出的是预占的 `null` 键） |

⚠ **注意 serialize 那一列反着走**：它量的是"落盘要多少字节"，多出来的 `null` 键要占字节，
而堆内占用反而砍掉六成。**拿 `v8.serialize` 当内存指标会得出完全相反的结论** —— 这就是当年
源码注释里"一份面板约 80MB"为什么会过时到 1543MB 的原因（口径本身选错了）。

另外两个基线读数（修前，同一份冻结数据）：

- `ctx` 活对象只有 **120MB**（n=640 根，池 975 只）—— 数据装载**不是**瓶颈；
- 单次 `panelDays` 的**瞬时**堆增量 **+1606MB**（155MB → 1761MB，不强制 GC）
  ⇒ 其中约 602–1543MB 是活对象，其余是 `scoreAt` 每只每天 new 出来的垃圾。

于是"3.2GB 崩溃"的账就清楚了：**ctx 120MB + 同时驻留的 2 份面板（修前 3.1GB / 修后 1.2GB）
+ 下一份面板计算时的瞬时 churn**。

---

## 三、已落地的改动（一处，8 行）

`src/core/picks_engine.js` 的 `panelDays`：在行字面量里**预占** `f/fo/e/r` 四族键
（列的是全仓 `panelDays` 用到的期限并集 `{1,2,3,5,10,20}` —— `costPlan` 默认就带 2 日档），
事后仍然照旧赋值，只是不再"加键"。

- **为什么不是删字段**：字段一个没少，值一个没变；多出来的键值是 `null`，与本来的"不存在"
  在全部消费方那里等价（消费方一律 `r["f"+h] != null` / `isFinite` 判定）。
- **代价**：行形状变大（63 → 75 键），`picks_data.js` 与它无关（面板**不进**数据包）；
  进程堆内占用降 61%。
- **回滚**：`git revert` 这一处即可，没有数据迁移、没有新文件、没有环境变量。

### 结果不变的判据（三条，都真跑过）

```bash
# ① 逐行逐字段对拍：两个源码树各跑一次，六个面板变体的摘要必须逐字节一致
node --expose-gc --max-old-space-size=6144 probe_hash.js D:/dsh        # 修后
node --expose-gc --max-old-space-size=6144 probe_hash.js D:/dsh_base   # 修前（对照树）
```

| 面板变体 | 修前摘要 | 修后摘要 |
|---|---|---|
| auto/short/[1,3,5] | `c5fbe0e3cf3bb296deaeca24` | **同** |
| legacy/[1,3,5] | `c3d6514115092ada3e452939` | **同** |
| swing/[5,10,20] | `839b5375bc7466ea7dec0953` | **同** |
| ic/[1,3,5,10,20] | `404e6d9d0a178963c5c74359` | **同** |
| cost/[1,2,3,5,10,20] | `16d014427d1332cbdd58b511` | **同** |
| promote/[1,3,5,20] | `2f9e0a0bba79841515a2a03b` | **同** |

⚠ 对照树必须自证是真的未改版：`git hash-object <对照树的 picks_engine.js>` 要等于
`git rev-parse HEAD:src/core/picks_engine.js`（实测都是 `30223509e8b8…`）。

```bash
# ② 全门（17 条命令）+ 选股链套件（`--fast` 快；收尾再跑一次不带参数的）
npm run check
node test/test_picks.js --fast          # 实测 292 项通过
```

```bash
# ③ 端到端逐字节（**控制组必须是同一份冻结数据**）：两条命令各跑一次，再比产物
#    修前必须把堆给到 8192 才跑得完；修后 3072 就够
DSH_DATA_DIR=/tmp/memtest node --expose-gc --max-old-space-size=8192 <对照树>/src/core/picks_core.js --reexport
DSH_DATA_DIR=/tmp/memtest node --expose-gc --max-old-space-size=3072 src/core/picks_core.js --reexport
node tools/byte_diff.js <对照组的产物> <修改组的产物> --mask-time
# ⇒ 实测输出：`✓ 归一化后逐字节一致`（两边都是 222,804B / sha256 f92944805d444e8a）
```

---

## 四、实测对照表（同一台机器、同一份冻结数据）

| 配置 | 退出码 | 峰值 RSS | 墙钟 | 结果 |
|---|---|---|---|---|
| 修前 · heap 3072 | **134** | 3280 MB | 56 s | V8 堆溢出 @`panelReport auto/short` 之后 |
| **修前 · heap 8192（对照组，能跑完）** | **0** | **7722 MB** | 807 s | 只有把堆给到 8GB 才跑得完、吃掉 **7.7GB** ⇒ **8GB 机器上必死**（生产实测 8192 → 137@6882MB） |
| 修前 · heap 3072 · `PICKS_PANEL_CACHE=1` | **134** | 3255 MB | 54 s | **同一个崩点** ⇒ 缓存上限不是瓶颈 |
| 修前 · heap 3072 · `PICKS_PANEL_CACHE=0` | **134** | 3204 MB | 515 s | 活对象降到 1157–1276MB、**走到第 11 段**，但单次 churn 仍顶破 3072 |
| **修后 · heap 3072（开发机）** | **0** | 4233 MB | **818 s** | **写盘成功**，且与对照组**逐字节一致** |
| 修后 · heap 2048（开发机） | **134** | 2724 MB | 137 s | 崩在 `panelReport swing` 之后 ⇒ 开发机上 3072 是下限 |
| **修后 · heap 3072（★ 生产 node22）** | **134** | 3992 MB | 769 s | **同代码、同档位，生产仍然 OOM** @`panelReport swing` 之后 |
| **修后 · heap 4096（★ 生产 node22，最终定档）** | **0** | **5648 MB**（VmHWM） | **2099 s** | **跑通并写盘** ⇒ 生产用 4096 |

⇒ 一句话：**这一步的内存需求从「heap 8192 / RSS 7.7GB」降到「生产 heap 4096 / 峰值 5.2GB」，而产物逐字节没变。**

### 4b、为什么"本机 3072 跑通"不能给生产定档（★ 这一条是本节最贵的一课）

同一个 `--max-old-space-size=3072`，两边**不是同一个上限**：

| | node | `heap_size_limit`（3072 档） | 核数 |
|---|---|---|---|
| 开发机（Windows） | v25.2.1 | **3264 MB** | 多核 |
| 生产（Alibaba Cloud Linux） | v22.13.1 | **3120 MB** | **2** |

差 144MB 的上限 + V8 大版本差异 + 只有 2 个核（并发标记更弱）⇒ 同一份活对象（两次跑批的
`heapUsed` 读数几乎逐段相同：面板 1 份 425MB / 2 份 755MB / swing 段 1336MB）在生产更容易顶破。
⇒ **档位只在目标机器上有意义**；本页那张表里凡标"开发机/生产"的就是这条纪律的产物。

以及生产（8GB Linux，`docs/上线发布清单.md` §4.2b）的六档旧读数：3072→134@3281MB、
4096→134@4314MB、6144→>30min 未结束、8192→137@6882MB。

修后那次 818s 的分段账（`PICKS_MEMTRACE=1`，heapUsed 是**每次 gcPoint 之后**的活对象）：

| 阶段 | 累计秒 | heapUsed | 面板 | 本段耗时 |
|---|---|---|---|---|
| 面板缓存已开 | 0.7 | 144 MB | 0 | |
| panelReport auto/short | 35.8 | 1556 MB | 1 | 35 s |
| panelReport legacy | 62.5 | 1254 MB | 2 | 27 s |
| panelReport swing | 95.1 | 1336 MB | 2 | 33 s |
| **shortPlan** | 311.1 | 2266 MB | 2 | **216 s** |
| midPlan + boards | 315.7 | 2266 MB | 2 | 5 s |
| **walkforward** | 413.2 | 2270 MB | 2 | **97 s** |
| leftside | 441.2 | 2267 MB | 2 | 28 s |
| 面板缓存释放 | 441.5 | 1710 MB | 0 | |
| **factorIC** | 542.8 | 1275 MB | 0 | **101 s** |
| screenPortfolio | 561.8 | 1276 MB | 0 | 19 s |
| **promotionCheck** | 735.7 | 1276 MB | 0 | **174 s** |
| costPlan / stickyPlan | 770.1 | 1277 MB | 0 | 34 s |
| capPlan | 817.5 | 1277 MB | 0 | **47 s** |
| buildLedger | 817.5 | 1279 MB | 0 | <1 s |

⇒ 修后**活对象峰值只有 2.27GB**（heap 3072 够用），墙钟 818s 里 40% 花在
`shortPlan / walkforward`（同一批面板的不同消费方），20% 在 `promotionCheck`。

---

## 五、还剩哪些杠杆（按"收益/代价/可回滚"排序）

> **2026-10-05 取舍：这四条都先不做。** 依据是实测 —— 修后**活对象峰值 2270MB** ⇒ L1 单独做**到不了 2048**；
> 而生产 4096 档实测峰值 5.22GB / 6.9GB 可用 **够用** ⇒ 没有理由再动选股链的计分热路径（L3 风险最高）。
> 下面留着当备选，**每条都写清预期、代价与判据**，将来真缺内存时按顺序取用。

### L1 面板内部的 GC 压力点
`gcPoint()` 只在 `buildPack` 的**阶段之间**触发，而**一次 `panelDays` 内部**的垃圾就能堆到 ~1GB
（`scoreAt` 每只每天 new 一个对象 + `m.extra`）。修后 heap 2048 仍失败（@137s），原因就在这。
- 做法：在 `panelDays` 的天数循环里每 N 天（如 64）检查一次 `heapUsed > limit × CFG.GC_AT`，超了才 `global.gc()`。
- **⚠ 预期必须按实测收窄（2026-10-05 修正）**：修后那次 heap 3072 的跑批里，
  **强制 GC 之后的活对象峰值是 2270MB**（`shortPlan` 段）——**2048 的堆装不下 2270MB 的活对象**，
  所以**只加 GC 压力点不可能降到 2048**（GC 只回收垃圾，收不掉活对象）。
  要落到 2048 必须**同时**降活对象：L2（`PICKS_PANEL_CACHE=1`，省约 590MB/份面板）是必要条件。
- 那么 L1 单独值不值得做？值在**别的两处**：把 churn 峰值压下来（修后 heap 3072 的余量只剩 ~800MB）、
  以及把**峰值 RSS**（本机实测 4233MB）往下拉。**不改任何读数**（GC 只回收垃圾）。
- 判据：heap 3072 那一跑的**峰值 RSS 下降**、墙钟不显著变差，且 §三 的六个摘要**不变**。
  想验"能不能到 2048"就跑 **L1+L2 组合**（`PICKS_PANEL_CACHE=1` + 压力点），单独跑 L1 没有意义。

### L2 面板缓存上限（**不用改代码，今天就能用**）
`PICKS_PANEL_CACHE=1` 或 `0`（`picks_cfg.js` 已支持环境变量）。实测（修前、heap 3072）：
`=0` 把活对象压到 1157–1276MB、进度从 55s 推进到 515s，但**没有解决崩溃**（崩点相同的根因是 churn）。
⇒ 它是**配合** L1 用的第二只手，不是主攻。代价是被淘汰的面板要重算（墙钟上升，`=0` 那轮 515s 就崩了、
无法给出完整墙钟）。

### L3 削 `scoreAt` 的分配 churn（收益大、风险也大）
每次调用 new 一个对象 + `m.extra`，975 只 × 575 天 × 十来份 ≈ **数千万个对象**。按日复用 scratch 对象
可直接砍掉 ~1GB/份的垃圾。
- 为什么排在后面：**它改的是计分热路径**，别名/复用写错会**静默改数**（不是崩溃，是悄悄换结论）。
- 前置条件：先用 §三 的"逐行逐字段摘要"当靶子（现成的），改完必须一致。

### L4 把 `buildPack` 拆成 2–3 个进程各写 partial 再合并
每段自己的 live 上限更低（最大的一段是 `shortPlan+walkforward`）。代价：新的编排层 + 合并面，
回滚面比 L1/L2 大一档。**只有当 L1+L2 仍不够时才值得做。**

### L5 列式 / typed array 存面板
理论收益最大（1053B/行 → 每字段 8B），但它要改**全部面板消费方**（`picks_panel/plans/promote/factors/wf`）。
**现在不建议做**：L1–L3 的收益已经够，而这一条把"改一行"变成"改一层"。

### 不建议做（都已否证，别再试）
- **把面板缓存搬到进程级**：`docs/AI改码效率核查.md` 已否证（一份 234–273MB → 现在 398MB，
  一次调用要 5–10 份，收益上限 18%、内存代价 GB 级）。
- **加机器内存**：8GB 上"堆越大峰值越高"（3072→3281MB、8192→6882MB 被杀）—— 瓶颈不是规格。
- **只调 swap / swappiness**：实测内核真实 `pswpout` 一轮只换出 52MB，提到 60 行为不变。

---

## 六、部署侧怎么用（**上线前必读**）

### 6.1 ★★ 先修一个"看着像在跑、其实每晚空转"的真缺陷（2026-10-05 抓到）

`dsh-picks.timer` 定在 **03:10**，而 `picks_build.refresh` 与 `leftside_core.refresh` 的第一句守卫都是
`if (!o.force) { if (本地时 < 15:05) return { saved:false, reason:"未到收盘时间" } }`；
单元的 `ExecStart` 又**没有** `--refetch`。后果**不是报错**，是：

```
[picks]  skipped  未到收盘时间     ← 退出码 0、systemd 记成功、picks_data.js 永不更新
```

**"失败被记成了幂等跳过"** —— 这正是本仓最忌讳的形态。判据（`test/test_chain_skip.js` ⑥⑦⑧，已入 `npm run check`）：

```bash
# ⑥ 时钟注入：把时钟拨到 03:10 ⇒ 两个 refresh 都必须自报"未到收盘时间"
# ⑦ 反例：同一条命令带 --refetch(force) ⇒ 必须**不再**是那句原因（证明这道守卫能按掉）
# ⑧ 单元静态核对：ExecStart 必须同时有 --only=picks,leftside 与 --refetch；OnCalendar 必须早于 15:05；
#    TimeoutStartSec ≥ 1800
node test/test_chain_skip.js          # 实测 8 项全过；把 --refetch 删掉 ⇒ ⑧ 当场变红（判别力已验证）
```

修法就是在 `ExecStart` 末尾加 **`--refetch`**（`close_chain` 的语义：按掉**本次选中步骤**的当日幂等守卫）。
⚠ 安全性已验证：`picks_log.mergeDays` 是**按 date 的并集、新数据为准**（且实盘日不被回放日覆盖）
⇒ 同一天重跑是**替换**，不会重复或串号。

### 6.2 定档（**已按生产实测，不再是反推值**）

| 参数 | 值 | 依据 |
|---|---|---|
| `--max-old-space-size` | **4096** | 生产隔离实测：3072 → **134 OOM @3.9GB / 769s**；4096 → **退出码 0 / 峰值 5.22GB / 2099s** |
| `TimeoutStartSec` | **3000** | ★ **生产真跑实测**（2026-10-05 02:07 手动触发）：`[1/2] picks OK 2047.6s` + `[2/2] leftside OK 53.9s` = **2101.5s**，3000 是 **1.43×** 余量 |
| `--refetch` | **必须有** | 见 6.1；实测那一跑是 `成功 2 / 跳过 0 / 失败 0`（不带它就会是"跳过 2"） |
| `CHAIN_SKIP` | 保留 `picks,leftside` | 常驻服务只需几百 MB，这一步要 ~5GB 峰值 |
| `Restart` | `no` | 重试只会叠加内存压力 |

**真跑交付物留证**（这就是"跑通了"的硬证据；**两次都是全绿**）：

```
# ① 手动触发（02:07）—— 为了让"能不能产出"当天就有答案
Oct 05 02:41:21  dsh-picks[10312]: [1/2] picks      OK  2047.6s  → picks_data.js, picks_log.json, side_recent.json
Oct 05 02:42:15  dsh-picks[10312]: [2/2] leftside   OK    53.9s  → leftside_watch.json
Oct 05 02:42:15  dsh-picks[10312]: 收盘链完成：成功 2 / 跳过 0 / 失败 0，共 2101.5s
Oct 05 02:42:15  systemd[1]: dsh-picks.service: Succeeded.

# ② ★ 定时器自己触发（03:10:16）—— 这才是"无人值守会不会产出"的答案
Oct 05 03:44:33  dsh-picks[11528]: [1/2] picks      OK  2057.0s  → picks_data.js, picks_log.json, side_recent.json
Oct 05 03:45:28  dsh-picks[11528]: [2/2] leftside   OK    55.0s  → leftside_watch.json
Oct 05 03:45:28  dsh-picks[11528]: 收盘链完成：成功 2 / 跳过 0 / 失败 0，共 2112.1s
Oct 05 03:45:28  systemd[1]: dsh-picks.service: Succeeded.   （NEXT = 次日 03:10，已 armed）
```

`picks_data.js` 223KB / mtime 03:44:33（此前**从 2026-10-04 20:37 起就没变过**）；服务全程 `NRestarts=0`。
⚠ 同一夜跑两次（02:07 与 03:10）的台账核查：`days=74 unique=74 dup=0` ⇒ **`--refetch` 的重跑是"按日替换"**，
没有把日志撑重复（这是 §6.1 那条安全性结论的实测确认）。
⚠ 两跑 2101.5s / 2112.1s（差 0.5%）⇒ 墙钟稳定；`TimeoutStartSec=3000` = 1.42× 余量。
⚠ 面板逐日增长 ⇒ 墙钟会缓慢上抬：journalctl 里某天 **>2500s** 就该再抬 `TimeoutStartSec`。

### 6.3 上线后的判据（**不是"服务起来了"**）

```bash
systemctl show dsh-picks.service -p ExecStart -p TimeoutStartSec --no-pager   # 必须带 --refetch / 3600
journalctl -u dsh-picks --no-pager | tail -40    # 必须**不是**「跳过 2 步 / 成功 0」；且无 FATAL ERROR / Killed / status=6
ls -l --time-style=full-iso /opt/dashboard/data/picks_data.js   # mtime 必须是本次触发之后（这是唯一硬证据）
free -m · dmesg -T | grep -i 'killed process' | tail -3         # 峰值 5.2GB ⇒ 跑完 available 应仍有 1GB+

---

## 七、判据命令清单（可复制）

```bash
# 1) 一份面板的堆内占用（修前 1543MB / 修后 602MB）
node --allow-natives-syntax --expose-gc --max-old-space-size=6144 probe_live.js
# 2) 逐行逐字段对拍（两个源码树必须同摘要）
node --expose-gc --max-old-space-size=6144 probe_hash.js <源码树>
# 3) 端到端：这条命令的退出码就是判据（生产用 **4096**、开发机用 3072）
DSH_DATA_DIR=/tmp/memtest PICKS_MEMTRACE=1 \
  node --expose-gc --max-old-space-size=4096 src/core/picks_core.js --reexport
# 4) 口径变化的兜底（只应差时间戳与运行期数据）
node tools/byte_diff.js data/picks_data.js <新产物> --mask-time
# 5) 门禁
npm run check && node test/test_picks.js --fast
# 6) ★ 在**生产**上量档位（隔离：只写 /tmp，不碰 /opt/dashboard/data）
#    先把修好的 picks_engine.js scp 到 /tmp/picks_engine.fixed.js，再在机上：
#    cp -a /opt/dashboard/src /tmp/mt/ ; cp -a /opt/dashboard/data /tmp/mt_data/
#    cp /tmp/picks_engine.fixed.js /tmp/mt/src/core/picks_engine.js      # 注入后 grep 自证
#    DSH_DATA_DIR=/tmp/mt_data PICKS_MEMTRACE=1 node --expose-gc \
#      --max-old-space-size=4096 /tmp/mt/src/core/picks_core.js --reexport
#    # 判据：退出码 0 + 采样 /proc/<pid>/status 的 VmHWM（实测 5.22GB / 2099s）
```

⚠ **第 4 条只在"控制组与现值同源"时才有意义**：`market_latest.json` / `daily_bars.js` 这类
**运行期数据**每个链跑都在变，跨机器比一定会差（2026-10-05 实测：开发机与生产的
`market_latest.json` md5 与体积都不同 —— 462,898B vs 499,247B ⇒ 两边产物差 503B 是**数据**差，
不是代码差）。要证明"代码没改数"，控制组必须是**同一份数据 + 同一时刻**。

---

## 八、局限与不确定（写清楚，免得被当成保证）

- **档位是机器相关的，本页有两套数**：开发机（node25 / 多核）3072 够、生产（node22 / 2 核）要 4096。
  §4b 给了原因（`heap_size_limit` 3264 vs 3120）。**换机器必须重量一次**（§七 第 6 条）。
- **生产峰值 5.22GB 对一台 7.46GB 的机器不算宽裕**：跑批期间 `available` 会掉到 ~2.5GB。
  所以这一步**只能**在低峰（03:10）跑、且服务侧必须继续 `CHAIN_SKIP` 掉它。
- **`PICKS_PANEL_CACHE=0` 的完整墙钟没有量到**（那一轮仍以 134 结束），所以 L2 的时间代价只有方向、没有数字。
- **期限并集是硬编码在行字面量里的**（`{1,2,3,5,10,20}`）。将来真要跑别的期限（如 `--horizons=60`），
  那一档会退回"事后加键"、单独变慢 —— **不会算错**，但也不会享受这次的优化。
  判据：`grep -rn "horizons" src/core/picks_*.js` 看有没有新期限。
- 面板随存档逐日增长（575 天 → 还在涨），**"4096 够用"这句话有保质期**。§四 的账要定期重算
  （重算命令就是 §七 第 6 条；⚠ 它要占满 2 核约 35 分钟，别在盘中跑）。

---

## 九、2026-11-14：2220 池的第二次定标（cache 2 → 0；4096 + 默认 GC 会 OOM）

### 9.1 背景
池从 1668 涨到 **2220**（2026-11-11 回填 +455），面板 **575 天 × 约 1170 行 = 672,543 行**，
单份面板 serialize **734–756MB**。生产 8GB（7.46GB 可用），`dsh-picks.timer` 自 2026-11-10 起禁用。

### 9.2 实测（`--reexport`，冻结副本，node v25.2.1 / 12 核）

| 配置 | 退出码 | 峰值 RSS（maxRSS） | 墙钟 | 产物 |
|---|---|---|---|---|
| cache 2 / 8192 / 默认 GC | 0 | **8069MB** | ~37 min | 基线 |
| cache 0 / 4096 / 默认 GC | **134** | @4080MB（V8 堆溢出） | 22.7 min | — |
| cache 0 / 5632 / 默认 GC | 0 | 5789MB | ~25 min | 与基线逐字节一致 |
| **cache 0 / 5120 / GC_AT 0.45** | **0** | **5437MB** | ~24 min | ✅ 与基线逐字节一致 |

判据命令：
```bash
DSH_DATA_DIR=D:/dsh_memtest/data PICKS_PANEL_CACHE=2 PICKS_MEMPEAK=1 \
  node --expose-gc --max-old-space-size=8192 src/core/picks_core.js --reexport   # R1
DSH_DATA_DIR=D:/dsh_memtest/data PICKS_PANEL_CACHE=0 PICKS_GC_AT=0.45 PICKS_MEMPEAK=1 \
  node --expose-gc --max-old-space-size=5120 src/core/picks_core.js --reexport   # R2d
node tools/byte_diff.js R1.js R2d.js --mask-time
```
**4096 为什么 OOM**：`--expose-gc` 之后 `panelReport` 的活对象仍有约 **2.8GB**（当前面板 + 聚合数组），
4096 档的活对象 + churn 顶破；这不是"GC_AT 没调好"，是**活对象**装不下。5632 能跑，但 5120 + GC_AT 0.45 更省。

### 9.3 为什么 cache 0 是主攻
cache 2 时算新面板 = **2 份缓存 + 1 份正在算**（3 份面板）；cache 0 只留当前 1 份。
`_mem_probe`（cache 0）实测每份面板后 heap **1.3–2.0GB** / RSS **3.1–3.4GB**；
整条 `--reexport` 峰值 **5437MB**。`PICKS_PANEL_CACHE=0` 是纯缓存开关，**不改任何数值**（`byte_diff` 已证）。

### 9.4 生产定档（2026-11-14）
- `dsh-picks.service`：`PICKS_PANEL_CACHE=0` · `PICKS_GC_AT=0.45` · `PICKS_MEMPEAK=1` ·
  `--max-old-space-size=5120` · `TimeoutStartSec=7200`（2 小时）。
- 生产隔离副本实测（node v22.13.1 / 2 核）：**峰值 RSS 5708MB / 墙钟 1:17:42 / exit 0**（`/usr/bin/time -v`
  的 maxRSS 5,844,584KB；跑批期间 available 1.75GB）。本地同配置 5437MB / 24min ⇒ 生产约 **3.2×** 墙钟。
  峰值比 5.5GB 的目标高 0.208GB（3.8%），但 available 仍 ≥1GB；**没有再压 GC 频率**（那会把 78min 继续拉长）。
- `ExecStartPre=-/bin/systemctl restart dashboard.service`：dashboard 常驻实测 ~980MB（V8 晚回收），
  跑批前重启压回 ~300MB，给 8GB 机器留 ≥1GB available；启动时不跑收盘链（链的守卫在 15:05）。
- 代码改动只有两处：`picks_build.js` 的 `PICKS_MEMPEAK` 峰值打印（仅日志）、`picks_cfg.js` 的
  `PICKS_GC_AT` / `PICKS_GC_EVERY` 旋钮（**默认值不变**）。

### 9.5 重新定标（换机 / 扩池必跑）
```bash
cp -a data/. /tmp/mt_data/      # 绝不拿生产 data 跑 --reexport
DSH_DATA_DIR=/tmp/mt_data PICKS_PANEL_CACHE=0 PICKS_GC_AT=0.45 PICKS_MEMPEAK=1 \
  node --expose-gc --max-old-space-size=5120 src/core/picks_core.js --reexport
# 生产上另用 /usr/bin/time -v 看 Maximum resident set size；与本地比只能比方向，不能外推
```

### 9.6 局限
- 这是 **2220 池**的读数；池子每涨约 10% 要重跑 9.5。
- 生产 node22 的 `heap_size_limit` 与本地 node25 不同（§4b），**生产必须在隔离副本上重量**。
- 这次 cache 0 的墙钟（24 min）反而比 cache 2（37 min）短：8192 堆下 GC 抖动更大；
  不要把"降内存一定变慢"当结论，墙钟以实测为准。

---

## 十、2026-11-14 第二轮：聚合数组流式化（`none` 组）

### 10.1 改了什么
`panelReport` 原先给每个组/期限/族保留 `f/e/r/fo` 全量数组，`none`（未入选）占 99%+ 行；
组统计只消费 `n/mean/win/winNet`，**不用 median/std**。新增 `src/core/stat_stream.js`：
`none` 组走 O(1) 流式桶（`n/sum/win/net`），`new/hold2/hold3` 仍保留小数组（要 concat）；
`statsOf` 本身不动（`baseline/index/screen` 仍用它，median 必需）。
浮点口径：过滤条件、求和顺序与 `statsOf` 逐值一致；`merge` 拒绝合并多个流式桶（防求和顺序漂移）。

### 10.2 实测（`--reexport`，冻结副本，cache 0 / GC_AT 0.45）
| 配置 | 退出码 | 峰值 RSS（maxRSS） | 墙钟 | 产物 |
|---|---|---|---|---|
| 旧聚合 / 5120 | 0 | **5437MB** | ~24 min | 基线 |
| **新聚合 / 5120** | **0** | **5198MB** | ~24 min | **逐字节一致** |
| 新聚合 / 4608 | **134** | @4800MB（V8 堆溢出） | 24 min | — |
| 新聚合 / 5120 / GC_AT 0.40 | 未完成（36 min+，采样 5066MB） | — | 太慢 | — |

判据：
```bash
DSH_DATA_DIR=D:/dsh_memtest/data PICKS_PANEL_CACHE=0 PICKS_GC_AT=0.45 PICKS_MEMPEAK=1 \
  node --expose-gc --max-old-space-size=5120 src/core/picks_core.js --reexport
node tools/byte_diff.js ../dsh_memtest/R2d.js ../dsh_memtest/data/picks_data.js --mask-time
# ⇒ ✓ 归一化后逐字节一致（233,927B / sha256 4b65578111d305e5）
```

### 10.3 结论与边界
- 峰值 **5437 → 5198MB（−239MB / −4.4%）**，产物逐字节一致，墙钟不变；生产 unit **不需要改档**
  （仍是 5120 / GC_AT 0.45）。软目标 5.0GB 未达到：**4608 会 OOM，GC_AT 0.40 又太慢**。
- 剩下的峰值**不是聚合数组**了：主要是面板行对象（575 天 × 约 1170 行）与 `panelDays` 的 churn；
  再往下要动行存储（列式/typed array），那是 L5 级改动，不在本轮。
- `PICKS_MEMPEAK=1` 的 `[mt] peak RSS` 仍是唯一判据；换池/换机按 §9.5 重跑。

## 十一、L5 列式行存储（2026-11-15）：单面板降了，整包 ≤5.0GB 未达

**做了什么**：新增 `src/core/rowstore.js`，`panelDays` 的每天行数组按字段存成 typed array
（number → Float64 + null/undefined 状态位；string → Int32 字典；boolean → Uint8），`day.rows` 是
**非枚举 getter**、只缓存最近一天；行工厂（77 字段一次对象字面量）把 30 遍全 panel 解码压到 **11.1s**。
`gcPoint` 压力线改为 `heapUsed + external`（v8 Buffer 不计入 `arrayBuffers`，这是原盲区）。

**单面板本体**（只 `panelDays`）：**heap 446MB + external 425MB**，改造前活对象约 1.3–1.4GB。

**整包峰值（cache0 / GC_AT 0.45）**：

| 配置 | peak RSS |
|---|---|
| 旧行对象基线 | 5238MB |
| 列式，一次低水位（J） | 4436MB（**后续未复现**） |
| 列式 + 消费方释放（K/L） | **5617 / 5624MB** |
| 列式不释放（N） | 5312MB |
| 4608 堆（M/O） | 5053（未跑完） / 5497MB |
| **生产隔离副本（5120，已发布代码）** | **5857MB / maxRSS 约 5.72GB，exit 0** |

**结论**：行对象确实降了，但整包 RSS 被 V8 堆高水位、多份 typed columns 与释放时点吃掉；
**5.0GB 硬目标未达**，4036/4436 不能当稳定读数。继续只能做 L5-B2（跨面板列存复用/一次性遍历或把列存搬出 V8 堆），
本轮不做；**没有改任何阈值/断言来"变绿"**。

**判据命令**：`DSH_DATA_DIR=<冻结副本> PICKS_PANEL_CACHE=0 PICKS_GC_AT=0.45 PICKS_MEMPEAK=1 node --expose-gc --max-old-space-size=5120 src/core/picks_core.js --reexport`；
`node tools/byte_diff.js B.js 产物 --mask-time` 必须一致；全套 `test_picks` 与 `npm run check` 见 roadmap §七百五十七。

## 十二、L5-B2 预注册方案（只立项，不改代码；2026-11-15）

**本轮实测否掉的 A 子路线（2026-11-16）**：
- `factorIC` 直接读列、不物化行（B2A2c）：**byte 一致**，峰值 **5614MB**（对照 L 5624MB），**无增益**。
- `panelReport` baseline + `screenPortfolio` 单遍（B2A1）：**byte 一致**，峰值 **6043MB**，**更差**。
- 结论：A 的“减少解码遍数”本身不解决 V8 RSS 高水位；两条实验已 revert，下一步走 B（列存落盘/worker），
  或先定位多面板 retained heap。**不靠调阈值。**

**路线 B 已落地（2026-11-16）**：`PICKS_ROWSTORE_DISK=1` 把每天列存写到
`os.tmpdir()/dsh-rowstore-*`，V8 只留文件路径 + 单日副本；`release`/`buildPack` finally/进程退出清理。
实测：本地冻结副本 **peak 4611MB / 29min / 字节一致**；生产隔离副本 **peak 4392MB / maxRSS 4.29GB /
约 73min / exit 0**。**≤5.0GB 达成**；生产 unit 已加 `PICKS_ROWSTORE_DISK=1`，下一夜 03:10 真跑待观察。
生产产物与 R0 的差异来自数据时点（R0 04:25 vs 隔离数据 12:37），本地同数据逐字节证明不受影响。

**前提**：L5 已把单面板行对象降到 **heap 446MB + external 425MB**；整包峰值仍 5.86GB，
**≤5.0GB 未达**。本方案**只预注册路线与判据**，不调 `GC_AT`/堆上限/阈值，不删断言。

**路线 A（优先）：跨面板列存复用 + 一次性遍历**
- `panelReport` 的 baseline 按 `hs` 外层三遍、分组按 `def` 三遍 → 合并成**单遍**；
  `factorIC` 的 6 因子 × 5 期限（30 遍）改成**日外层单遍**；`screenPortfolio`/`picks_promote` 共用同一份日迭代。
- 目标：同一面板只解码一次/少量次，typed columns 不再被多份消费方重复持有；
  预期把整包外存高水位从“多份 425MB”压到“一份 425MB + 单日副本”。
- 风险：浮点求和顺序/过滤顺序必须逐值保持；用冻结 B 产物逐字节对拍。
- 预期：本地峰值 **≤5.0GB**；墙钟不高于当前 5617/5624MB 版本；生产隔离 ≤5.0GB。

**路线 B（兜底）：把列存搬出 V8 堆**
- 按日写紧凑列文件（或独立 worker 进程持有列存），消费方按日 `read` + 解码一批、用完丢弃；
  不引入原生依赖，优先 `fs` 顺序读。
- 代价：磁盘 I/O 与解码复杂度；只 A 不达标时做。

**统一验收**：新冻结副本跑基线 B 与候选 C；`byte_diff` 必须一致；峰值 **≤5.0GB**（本地+生产隔离）；
墙钟 ≤ 当前版本；全套 `test_picks` 751/752（11b 不变）· `npm run check` exit 0。
**不做**：调 `GC_AT`/`--max-old-space-size` 换数字、删断言、抬基线、把 5.0 改成 5.2 之类“达标”。
