# 产业链每日监控看板 · 持续进化清单（Roadmap v2）

> 版本：v2.0 ｜ 制定日期：2026-09-15 ｜ 上一轮：v1.0（见 `docs/dashboard_review.md`、`docs/app-plan.md`）
> 用法：本文件是**活的清单**。做完一项就把 `[ ]` 改成 `[x]`，并回填「实测」一栏的真实数字（不接受"应该可以"，只接受实测）。

---

<!-- 归档索引：以下是本文件自动生成的，不要手改（见 scripts/archive_roadmap.js） -->
> **往期逐轮日志已按季归档**（本文件只保留最近若干节，继续「只追加」）：
> · [docs/roadmap/2026-Q3.md](2026-Q3.md) —— 38 节（§一 → §三十八），2357 行
> · [docs/roadmap/2026-Q3-2.md](2026-Q3-2.md) —— 58 节（§三十九 → §九十五），2417 行
> · [docs/roadmap/2026-Q3-3.md](2026-Q3-3.md) —— 34 节（§九十六 → §一百二十九），2388 行
> · [docs/roadmap/2026-Q3-4.md](2026-Q3-4.md) —— 40 节（§一百三十 → §一百六十九），2460 行
> · [docs/roadmap/2026-Q3-5.md](2026-Q3-5.md) —— 33 节（§一百七十 → §二百零二），2387 行
> · [docs/roadmap/2026-Q3-6.md](2026-Q3-6.md) —— 58 节（§二百零三 → §二百六十），2470 行
> · [docs/roadmap/2026-Q3-7.md](2026-Q3-7.md) —— 59 节（§二百六十一 → §三百一十九），2485 行
> · [docs/roadmap/2026-Q3-8.md](2026-Q3-8.md) —— 55 节（§三百二十 → §三百七十四），2491 行
> · [docs/roadmap/2026-Q3-9.md](2026-Q3-9.md) —— 73 节（§三百七十五 → §四百四十七），2482 行
> · [docs/roadmap/2026-Q3-10.md](2026-Q3-10.md) —— 56 节（§四百四十八 → §五百零三），1781 行
> · [docs/roadmap/2026-Q4.md](2026-Q4.md) —— 78 节（§五百零四 → §五百七十七），2450 行
> · [docs/roadmap/2026-Q4-2.md](2026-Q4-2.md) —— 49 节（§五百七十八 → §§六百二十六 转向看板本身：**首次真跑浏览器套件**，40 过 1 败（2026-10-04）），2492 行
> · [docs/roadmap/2026-Q4-3.md](2026-Q4-3.md) —— 51 节（§§六百二十七 那条浏览器失败的定性：**判据的假设太窄**，修正后 41/41 全过（2026-10-04） → §§六百五十三 发布：两处显示缺陷修复上线生产（壳 v108 → v114）（2026-10-06）），2497 行
> · [docs/roadmap/2026-Q4-4.md](2026-Q4-4.md) —— 18 节（§§六百五十四 可行性核查：用 `ashare_kline_full` 扩长历史面板（只读，未改任何数据）（2026-10-08） → §【修复】2026-10-09 · 两处"读数/口径"缺陷：个人习惯排序的百分位 + 休市时的"熔断"），886 行
> **保留期 4 季**：更早的季度已移出仓库 → `backups/roadmap-archive/`（**未删除**；`--keep-quarters=0` 可关闭清理）
> 查旧结论：`grep -n "关键字" docs/roadmap/*.md`（归档文件同样可用 grep 定位）

## 〇、结论先行

第六轮（2026-09-15）已完成：基本面覆盖 99.9%（791/792）、日线缓存 `daily_bars.js`（792×61 日，看板零 `/api/kline` 请求）、A 股预警引擎 `alerts_core.js`、持仓管理（服务端按账号隔离）、链级轮动矩阵、事件日历、账号鉴权 + PWA。

**`docs/dashboard_review.md` 的 P0/P1 大部分已闭环。剩余缺口集中在四块：决策闭环、数据一致性、资金流纵深、运维可靠性。**

本轮目标：把看板从"信息齐全的盘面"推进到**"可回溯、可验证、会主动提醒"的决策台"**。

---

## §六百五十九 主表新增「近一年涨停」列 + 工具栏排序键（用户点名；壳 **v125**）（2026-10-08）

**需求**：用户直接指令「把涨停次数做成表格列 + 工具栏可选排序键」（承接 §六百五十五 的记分项）。

**数据侧选型（三条硬约束先排除了大多数方案）**：① `daily_bars_long.js`（640 根）**有意不进浏览器**
（有断言钉着 `GET /daily_bars_long.js → 404`）⇒ 前端**算不出** 244 日窗口；② `picks_data.js` 已 **217 KB / 上限 224 KB**
（`test_picks.js:1327` 的硬门）⇒ 975 条池级映射放不进去；③ `market_latest.json` 不是主表行情源（主表取 `/api/ulist` 的东财字段号）。
⇒ 落在 **`character_data.js`**（股性文件）：**同族**数据（本来就有 `lu`=60 日涨停次数）、已进壳缓存、116 KB 有余量，
且 `character.js`（链里每天跑的那步）是 `Object.assign({}, p, {hs,hd})` **逐股整对象保留** ⇒ 新字段不会被每天抹掉。

**改动**（每处都贴在长度棘轮余量内）：`character_fetch.js` 把 `FETCH_N` 130 → **260**（用 `LuYear.WIN+16`，不另写常量）、
`LONGEST` 并入 244、逐股 `LuYear.count(...)` 写 `lu244`、写盘模板与字段说明同步（**同一个判定函数、同一个 `limitOf`**）；
`dashboard_app.js` 的 `BASE_COLS` 加 `{k:"luYear", l:"近一年涨停", tip:…}`；`render_table.js` 加行字段 + 单元格（≥10 次标绿）；
`sort_registry.js` 的 `REG` 加 `luyear`（**两端下拉/表头点击/高亮/比较器都由这一条生成**）；`mobile_app.js` 加行字段 + 卡片徽章；
`sw.js` CACHE **v123 → v125** + `constraints:update` 同步壳指纹基线（**本次唯一的门禁基线写**，见「留证」）。

**实测**：真抓取（`--limit 3`）⇒ `603986 lu244=13`、**`688008 lu244=0` 而旧 `lu(60日)=3`**、`688123 lu244=1 / lu(60日)=4`
—— 旧口径按**固定 9.5%** 数，20% 板的 +9.5% 根本不是涨停 ⇒ 新列按该股涨跌停幅度判，**当场纠正一个真错**（科创/创业板）。
全量重跑（既有生成器，975/975 成功；本轮东财不可达、全程降级腾讯）⇒ `lu244` 覆盖 **974/976** 条。
★ **两条管道对拍**（同一判定函数、不同数据源）：`character_data.lu244`（上游前复权 K 线）↔ `LuYear.count(daily_bars_long)`
⇒ **962/976 = 98.6% 完全相同**、12 只差 **±1**（差值 = 「上游多含今日 10-08」−「本地多含最早那天」∈{−1,0,1}，与实测分布一致）、
1 只两边都判不了、1 只只上游有。判据：`node .git/dsh-lu-recon.js`（临时脚本，不入版本）。
前端：`test_dashboard` **547 项** · `test_cyq` 256 · `test_chip_shape` 52 · `test_delegation` 48 全绿；排序键**行为验证** 8 项
（含负向：行对象没该字段 ⇒ 顺序不变）⇒ 下拉/表头/两端字段/升降序/null 排末尾都对（`node .git/dsh-lu-ui.js`）。

**⚠ 刷新语义（已写进列的 tooltip，别让用户误以为它每天自动更新）**：`lu244` 是 **K 线版**字段，由 `character_fetch.js`
（**按需/手工**工具）产出，收盘链的 `character` 步只补 `hs/hd` 并原样保留它 ⇒ **与现有「股性60日」列的刷新机制完全一致**；
若很久没跑，该列停在上次抓取那天（生成时间在健康面板的「股性」项里可见）。它与"进排序的那个数"（走本地长历史、每天随 `bars` 刷新）
**数据源不同**，对拍差 ≤1（今日 98.6% 相同）。

**留证**：`npm run check` ⇒ 只剩 `test_badge_clock` 那 4 项**既有数据态红**（与本次无关；见 §六百五十六）。
壳缓存门**拒绝过一次**：我在 `constraints:update` **之后**又改了 `dashboard_app.js`（SHELL 文件）⇒ `--update` 直接**拒绝**
（"内容变了但 CACHE 仍是 v124，先升版本"）⇒ 升 v125 后才同步 —— 这条链路本身就是"不许绕过"的实证；
`test_data_state_counts` 的 N209 也正是被它抓住（三态都 exit 1、字节全等 ⇒ 与数据态无关，先修那份 why）。
未 push / 未 `reset --hard` / 未 `git clean`；`constraints:update` 只把"内容 = 指纹 ↔ CACHE 版本"这一事实重新冻结，未放松任何规则。

---

## §六百五十八 补上第二处接线守卫：`extraFactors` 的 `x_lu1y`（上一节记的「仍不设守卫」已闭环）（2026-10-08）

上一节（§六百五十七）如实记了一处**已知开口**：`picks_factors.extraFactors` 里的 `out.lu1y = luY.n` 被摘掉后，
IC 面那一列会整列变空（`factorIC` 报「无样本」）而**没有任何断言会红**。本节把它补上。

**守卫**（`test/test_picks_gates_frozen.js` ⑬，在 `npm run check` 里、**零数据依赖**）：造 251 根合成收盘价
（其中 3 次 +10%）⇒ `extraFactors(..., dayIdx=249).lu1y === 3`；`dayIdx=100`（窗口不足）⇒ **不出键**
（`!("lu1y" in out)`）—— 后半条同时锁住「缺席不给 0」这条纪律。

**负向验证（守卫不许空转）**：临时把那句改成 `if (false && luY)` ⇒ 该套件 **✗ 1 项（正是 ⑬）**；而另一套
`test_picks_frozen.js`（冻结向量）**照旧全绿** ⇒ 证明 ⑬ 是这条接线**唯一**的守卫。还原后 13 项全过、`git diff src/` 为空。

**判据**：`node test/test_picks_gates_frozen.js` ⇒ 13 项全过（该文件 141 → 146 行，贴容差上限）·
`node scripts/lint.js` ✓ 6 条 · `node scripts/constraints.js --check` ✓ 18 条 · `node scripts/acceptance.js` ✓ 16 项。

---

## §六百五十七 给「第 5 项」补上**接线守卫**：删掉那句接线之前，全仓**没有任何断言会红**（2026-10-08）

**发现的验证缺口**（自查）：第 5 项落地后我逐一试算"如果那句 `add("lu", …)` 被悄悄摘掉，谁会红？"——
  · `test_picks.js` 的变体算术（`score = 四项之和 + contrib.lu`）：`lu` 变 0 后**自洽**，照旧通过；
  · `test_ai` 的「组件分之和 = 总分」：`contribSum` 与总分**同源**，同样自洽；
  · 满分 `CFG.MAX2 = 53`、三套冻结向量、`lu_year.selftest`（只测计数）—— 都不看这句接线。
  ⇒ 一句接线被删掉，**全仓静默**：榜单不再体现用户点名的偏好，而所有测试全绿。

**补的守卫**（`test/test_ai.js` §2，在 `npm run check` 里）：抽池内 200 只，要求 ≥100 只 `lu1y` 可算、
**每一只**都满足 `contrib.lu === CFG.W2.lu × min(1, lu1y/10)`、且**至少一只真的 >0**（三条合起来才算过 ⇒ 不空转）。

**负向验证（守卫不许空转）**：把那句临时改成 `if (false && luN)` ⇒ `test_ai` **87 通过 / 1 失败**，失败项正是这条；
还原后 88/88，`git diff src/core/picks_engine.js` 为空（留证）。

**三态普查抓到我自己的一处缺陷**（这正是那条命令存在的意义）：守卫第一版写了**无条件** `smp.length >= 100`
⇒ 部署口径（slim 包**不含长历史**）日线只有 61 根 < 245 ⇒ 第 5 项**缺席** ⇒ 判成红（部署态 87/1）。
按 N177/N284 的纪律改成"**判不了就登记占位**"（复用本文件已有的 `nf2()`：日线 < 245 根 ⇒ 登记通过并写明理由）。
修后：**本机 88/0 · 未生成 88/0 · 部署 88/0 ⇒ 一致✓**（`node scripts/three_state_survey.js --suites=test/test_ai.js` ⇒ exit 0）。

**原本不设守卫的一处（★ 同一轮已补上，见上一节 §六百五十八）**：`picks_factors.extraFactors` 里的
`out.lu1y = luY.n` —— 它被摘掉只会让 IC 面那一列全空（`factorIC` 报「无样本」），而 `test_picks.js` 的 11i 小节
**不在 `npm run check` 里**（38 分钟收尾套件）、其余热点文件长度余量全为 0。当时如实记为**已知开口**。

**判据**：`node test/test_ai.js` ⇒ 88 项全过 · `node scripts/lint.js` ⇒ 6 条（`test_ai.js` 503 → 508 行，贴容差上限）·
`node scripts/three_state_survey.js --suites=test/test_ai.js` ⇒ 三态一致。

---

## §六百五十六 收尾全套抓到 9 项失败 ⇒ 5 项是我上轮的流程漏检、4 项是读数漂移；按实测把第 5 项权重 6 → **3**（2026-10-08）

**流程错误（先说）**：上一轮（§六百五十五）只跑了 `test_picks.js --fast`（292 项）就提交 —— 它**跳过 16 个重算小节**，
而本页 §4 点过名"HEAVY 小节里藏过 P4/P5 遗留的真缺陷"。跑不带参数的全套（38 分钟）后：**9 项失败 / 743 通过**。

**9 项逐条归因**：

| 类 | 项数 | 断言写的是什么 | 真因 | 处置 |
|---|---|---|---|---|
| A 变体算术 | 4 | `score = 位置+趋势+量能+环节` 四项之和 | 第 5 项**与变体无关** ⇒ 期望式漏了 `contrib.lu` | 补 `+ contrib.lu`（标签写明"第 5 项与变体无关"） |
| B v1/v2 满分算术 | 1 | `sb.max − sa.max === 股性+质量+盘子`（=35） | v1 的 85 = **纯净 50** + 35，与 v2 现在的满分无关；我把标签改成动态时**没看出算术也钉着 50** | 改为 `85 === 50 + 35`（v1 结构）＋ `sa.max === CFG.MAX2`（v2 活不变量） |
| C 读数漂移 | 2 | `d20 > 1`、`reconcile.maxBig ≤ 0.25pp` | 第 5 项改变了名单 ⇒ 两条**已记账读数**被推出原阈值 | 降权重（见下）⇒ 两条都回到原区间，**读数类阈值一个字未动** |
| D 派生判决 | 2 | 台账 L1「已否证」/ L7「方法学结论」（20 日口径） | 与 C 是**同一个量**：v1−v2 中期差被压到 <1pp ⇒ 账本的**自校正逻辑如实降级**为「否证依据失效」/「分歧不可复现」 | 同上 |
| E 旧产物 vs 现算 | 1 | `walkforward.train.mean ≈ picks_data.js 里 shortPlan`（≤0.02pp） | 比的是**当盘那份 2026-10-04 生成的旧包**（旧记分卡 50）与现算 | **已证**：临时数据根重生成包后该条通过（0.22% vs 0.2%）⇒ 收盘链重生成即自愈，不改代码/断言 |

**C/D 的前后实测**（同数据根、同一探针；「改动前」= 另开 worktree 停在 `6197689`）：

| 指标 | 改动前 | W=6 | **W=3** | 阈值 |
|---|---|---|---|---|
| d20（v1−v2，20 日池内超额） | 1.130 | **0.970** ✗ | **1.560 / 1.660** ✓ | >1 |
| d3（3 日） | 0.110 | 0.050 | 0.010 / 0.030 | d20>d3 |
| reconcile.maxBig | 0.19 | **0.27** ✗ | **0.24** ✓ | ≤0.25 |
| reconcile.max | 0.40 | 0.43 | 0.34 | ≤0.5 |

⚠ 这两条读数**都带盘中漂移**：legacy(v1) 口径要读**当前快照**的流通股本（已知局限"门槛层仍有前视偏差"）⇒ v1 侧两次测到
1.28 / 1.38。所以结论取的是"**明显在阈值上方**"这一档（1.56 / 1.66），不是 0.97 与 1.00 的二分；`maxBig` 的余量从 0.19 收到
0.24，**变脆了** —— 它是**诊断**阈值（真正防的是对齐错，由 0.5pp 绝对上限卡着），将来被漂移顶过去请按它的注释处置，别怪这次改动。

**决定：`CFG.W2.lu = 3`（`CFG.MAX2` = 56 → **53**）**。理由**不是**"让测试变绿"：
① 该因子 IC 全期限为负 ⇒ 权重越小越好（证据本身不支持它进排序）；
② 判据是"**不扰动已记账的读数**"：W=6 会把 C 两类推出阈值、并触发 D 两类的自校正降级；W=3 全部回到原区间 ⇒
**读数类阈值一条都没改**，只改了两处因规则变更而失实的期望式（A/B 两类）；
③ 偏好仍**实测生效**（最新面板日 dayIdx=634 / 615 行）：top10 里"≥5 次涨停"从 **3/10 → 5/10**，与不含该项的名单重叠 **8/10**
（W=6 是 6/10、7/10；W=12 是 10/10、3/10）—— 需要更强偏好时改的是一行权重，但代价见上表。

**判据命令**：`node --max-old-space-size=8192 test/test_picks.js` ⇒ **W=3：1 项失败 / 751 通过**（那 1 项 = E 类，已证自愈）·
探针 `node --max-old-space-size=8192 .git/dsh-probe4.js`（临时文件，不入版本）· 临时根复现：
`DSH_DATA_DIR=D:\dsh-tmpdata node src/core/picks_core.js --reexport` 之后 `--only=11i5` ⇒ ✓ 13 项全过。

---

## §六百五十五 第 5 个计分项「近一年涨停次数」：用户点名的排序偏好 —— **实测 IC 全期限为负**，按最小权重 6 落地（2026-10-08）

**需求**（用户原话）：「选股策略需要优先选择近一年涨停次数多的股票，排序需要靠前」。用户三次确认口径：
① 先提交遗留工作 → ② 加进 v2 记分卡作为加分项、默认生效 → ③ 拿到负 IC 读数后仍选「小权重进记分卡」。

> ⚠ **本节当时的权重 6 与满分 56 已被上一节（§六百五十六）按实测修正为 `lu: 3` / 满分 53**
> （理由：W=6 会把 v1−v2 中期差与两层基准和解差推出已记账阈值、并触发台账 L1 自校正降级；W=3 全部回到原区间）。
> 本节其余读数（IC 表、排序代价表）与口径说明仍然有效。

**口径与唯一实现**：新增 `src/core/lu_year.js`（热点文件棘轮余量全为 0 ⇒ 新模块承载）。
某日涨停 ⇔ `(close[k]/close[k−1]−1)×100 ≥ limitOf(code) − 0.6`（**复用 `picks_admit.limitOf`**，
与 `gatesOf`/`lockedAt` 同一判据，不另写阈值表）；窗口 **244** 个交易日（约定值）、逐日滚动、只用截至 dayIdx 的收盘
（无前视）；缺席（新股/停牌窗口不完整）**返回 null 不给 0**；归一化 `min(1, n/10)`（线性、无阈值悬崖）。
计的是**收盘涨停**，不判盘中触板（日线只有收盘口径）。

**① 实测 IC（面板 560 天 × 975 只，其中因子可算 **376** 天 / 覆盖率 69.7%；口径与 `factorIC` 逐条对齐）**：

| 期限 | IC | t | 非重叠 t | 前半 | 后半 | 同号 | qTop−qBot |
|---|---|---|---|---|---|---|---|
| h1 | **−0.0204** | −2.14 | **−2.14** | −0.0244 | −0.0164 | 是 | −0.08 |
| h3 | **−0.0276** | −3.02 | −1.72 | −0.0340 | −0.0212 | 是 | −0.09 |
| h5 | **−0.0271** | −3.00 | −1.54 | −0.0364 | −0.0178 | 是 | −0.06 |
| h20 | **−0.0312** | −3.55 | −1.10 | −0.0468 | −0.0155 | 是 | +0.05 |

最近 240 个可用交易日同向（h3 −0.0242 / t −2.06）。与**已被降级为标签的「股性」**截面秩相关 **0.483**
⇒ 它基本是同一族读数，而本仓早已测出股性不进排序。

**② 「优先选择涨停次数多的」的代价（top10 池内超额，逐日再平均；376 天）**：

| 排序口径 | h1 | h3 | h5 | top10 里「≥5 次」占比 | 与现行名单重叠 |
|---|---|---|---|---|---|
| 现行（不看涨停次数） | −0.04 | −0.21 | −0.36 | 27.4% | 100% |
| **只看涨停次数（诉求极限形态）** | **−0.16** | −0.28 | −0.28 | 100% | **1.4%** |
| 现行分数 + 6×min(1,n/10) | −0.05 | −0.26 | −0.37 | 49.2% | 76.1% |
| 现行分数 + 20× | −0.04 | −0.16 | −0.33 | 87.3% | 36.9% |

（判据命令：`node --max-old-space-size=8192 archive/dev-scripts/_lu_year_ic.js`，20.4s，只读。
⚠ 该脚本首版把计数存在包装对象上却从面板行取 ⇒「≥5 次占比」恒报 0.0%，**读数自相矛盾**（按涨停次数排序却 0%）才发现，已修。）

**③ 落地**（用户拍板 A）：`CFG.W2` 加第 5 项 `lu: 6`、`CFG.MAX2 = 五项之和 = **56**`；`scoreAt` 里
`add("lu", W.lu × min(1, n/10))`，并在 `reasons` 打印「近一年涨停 N 次」；因子同时登记进 `EXTRA_FACTORS`
（`lu1y`，内置 **19 → 20**）⇒ 进 IC 面长期监测。**回退只有一行**：删掉 `CFG.W2` 里的 `lu: 6`。
据此选小权重：top10 换掉 24%、h3 池内超额 −0.21→−0.26pp（h1 几乎不变）—— 代价可见、可测、可退。

**登记面（新模块必须逐处接上，缺一处就静默降级）**：`tools/pack_deploy.js` BACKEND（少了它收盘链
`picks` 步骤 MODULE_NOT_FOUND）· `test/test_picks_frozen.js` ⑩ 跑 `lu_year.selftest()`（7 项含 2 条负向：
同一根 +10%/+15% 换到 20% 板必须不计数 ⇒ 判据不恒真）· `structure_audit` 的「测试未覆盖的 src 模块」·
`repo_inventory` 清单 · `AGENTS.md` 两个文档数字（运行模块 139→**140**、require **577→587** 处 /
**324→328 文件** —— 是门禁 `constraints` 抓出来的，不是我记得改）。

**门禁与留证**：`node --check` 全部 ✓ · `lint` 6 条 ✓（新模块 91 行，未超 800 硬上限；6 个改动文件都在 5 行容差内）·
`constraints --check` ✓（18 条文档数字）· `structure_audit --check` ✓ · `check_requires` ✓（328 文件 / 587 处）·
`pack_deploy --check` ✓ · `acceptance` ✓（16 项）· `selftest_wiring` ✓ · `picks_split` ✓（88 项）·
`test_picks_frozen` ✓（10 项）· `test_ai` ✓（87 项）· `test_dashboard_modules` ✓（71 项）·
`test_picks.js --fast` ✓（**292 项**，跳过 16 节）。
⚠ **整门未绿**：`npm run check` 在 `test_badge_clock.js` 红 4 项 —— 已用**只读 worktree**（detached HEAD=dbff24e、
同一数据根）对照，**逐字复现** ⇒ 与本次改动无关；根因是**数据态**（`daily_bars*.js` 停在 2026-09-30、
快照/存档已到 2026-10-08，节后首日盘中 ⇒ `snapHasNewQuote()` 为 true，打破该套件「三种 today 同解」的合成前提），
`close_chain` 的 `bars` 步骤 `window:"close"`（本地 ≥15:05）⇒ **收盘链跑完自动恢复**，此后必须补跑一次全套
（`assert_counts` 那 4 处违例**同源**：badge_clock 105/109 项 + 连带 `data_state_counts` 29/30 项）。
未 push / 未 `reset --hard` / 未 `git clean`；未改任何门禁阈值（`--update/--baseline` 一次都没跑）。

---

## 【实施】2026-10-07 · MA 走势弹窗叠布林上下轨(20,2)（壳 v122 → **v123**）：**只作图、不进排序**

**需求**：「为选股分析添加 BOLL 的技术分析方式，这个方案合理吗」。先查了一遍：本仓**早就有 BOLL**，而且是**被检验过的负结果** —— `src/core/formulas_ext.js` 的 `bollPos`（布林 %b(20,2)，`sign:0` 不设先验、只作正交化对照）早已并入候选因子池（内置 19 + 外部 12 = **31**）。

**先观测（判据命令 → 实测）**：
- `node -e "const s=require('./data/picks_data.js').PICKS.icScreen;console.log(s.cands,s.passed)"` → **31 / 15**；`PICKS.promotion` → tested **30** · promoted **0**（留出段不显著 30 / 不为正 19 / 两半段不同为正 27）。
- `bollPos` 与 **①位置（61日区间位 `f_pos`）秩相关 +0.685** ⇒ 基本是换名；正交化残差 IC / 日级 t：1 日 **−0.021 / −2.85**、3 日 −0.015 / −2.24、5 日 −0.012 / −1.77、10/20 日**两半段反号**（原表在 `docs/roadmap/2026-Q4-2.md` §五百九十六；口径见 `docs/选股公式借入可行性.md` §三·族B）。
- ⇒「把 BOLL 当选股因子」已被实测否掉（36 格里 **34 格**倒在 ④ 有效价差 < 往返成本 **0.30%**）⇒ 本轮只走**图表展示**这一条路（用户当轮选定）。

**做了什么**（`public/js/dashboard_app.js`，该文件在 SHELL 里）：
- 新增 `bollBands(c, k, mult)` —— **唯一实现**，口径与因子 `bollPos` **同式** `(c − MA20) / (2σ20)`；上/下轨 = MA20 ± 2σ；σ=0 时 `%b` **缺席**（null，不是 0）。
- `buildMASvg()` 叠画上/下轨、y 轴范围扩到包含轨线；`openMATrend()` 读数行加「布林 上/中/下 · %b」。
- **不净增行数**：图例三行并一行、两处 `let x = ""; for(...)` 合并 ⇒ 1777 → **1779** 行（基线 1777 + 容差 5 ⇒ 余量 3）。
- 壳 CACHE **v122 → v123**（`sw.js` 里带说明行）；`node scripts/constraints.js --update`（**用户当轮明确授权**）只刷壳指纹 —— diff 仅 `reason / updatedAt / shell.cache / shell.digest / dashboard_app.js` 哈希，**未动任何阈值、规则数、命令集合**。

**门禁与实测（判据命令 → 实测）**：
- `npm run check` → **exit 0**；其中 `npm run lint` 6 条全绿（文件长度棘轮「无文件超过基线」、`data-paths` **301** 文件 / **623** 处、内联 on* 仍 **0**、约束门 **18** 条 claim 全一致）。
- `node test/test_dashboard.js` **547/547** · `test_dashboard_modules.js` **71/71** · `test_delegation.js` **48/48**。
- **真浏览器复核**（临时探针、不入仓：headless Chrome + CDP，登录 `127.0.0.1:8008` 后真调 `openMATrend()`）：探针取到的第一只自选 **603986**（61 根收盘）→ 上/中/下 **404.40 / 377.83 / 351.27**、`%b` **−0.90**、SVG **5 条 path**、图例含「布林上/下轨(20,2)」、控制台 error **0** ⇒ exit 0。
- 纯函数另测（node 内 eval 该函数源码）：恒定序列 σ=0 ⇒ 三轨相等且 `%b` 缺席；闭式 c=1..20 ⇒ 中轨 10.5、上/下轨 10.5±2σ、`%b`=(20−10.5)/(2σ) 逐位一致。
- 红线复核：未 `push` / 未 `reset --hard` / **未手改任何 `data/` 文件** / `CFG.W2` 未动（BOLL **不进排序、不进合成**）/ 只跑过用户授权的 `constraints --update`（`lint:baseline`、`assert-counts:update` 一次都没跑）。

**还剩什么**：① 真缺口是**布林带宽 / 开口**（本仓只有 %b = 位置）—— 要它进选股必须先补**外部先验方向**，再走预注册 + 留出段（现有证据下 `promoted = 0`）；② 手机页（`mobile.html`）**没有** MA 弹窗，本次未涉及；③ 环路台账里 `chain.step-lag` 连续 4 轮未消、`health.warn` 连续 19 轮从未跑过自动修复、服务跑的是旧代码（pid 19988）—— 与本轮无关但仍在挂着。

---

## 【发布】2026-10-07 16:42 · 阿里云生产：壳 v121 → **v122**（三件修复一起上，用户直接指令发布）

**用户直接指令**："直接执行上面的交接清单，不要再做探索性读取，并且发布阿里云生产环境" ⇒ 原计划的"等 10-08 15:05 前"作废，
**当刻就发**（并接受假日 + 已过 15:05 时重启会真跑窗口步的代价，见下"实测代价"）。

| 步骤 | 实测留证 |
|---|---|
| 0 打包 | HEAD `164616f`（树干净）· 包 **14,647,671 B** · sha256 `39375df154e9f3471a371154f10b8f913d168a6b71f882a8c5543a71a02c6ae6` · 远端逐字符一致 |
| 1 停+备份 | `systemctl stop` ⇒ inactive；备份 `/opt/dashboard-backup-20261007-164240`（**52M**） |
| 2 解压 | `unzip -o -q … -x 'data/*'`（exit 0）；★ **数据未动**：`picks_log.json e860d422…` · `picks_data.js ea232d68…` 前后**逐项相同**；`sw.js` → **v122** |
| 3 三件就位判据 | `grep -c 'startsWith(DATA)' server.js` ⇒ **1**（仓外数据根 403 修复）· `grep -c '"Content-Type": mime' server.js` ⇒ **2**（304 修复 + baseHeaders）· `grep -c 'typeof FIN' public/js/dashboard_app.js` ⇒ **1**（FIN 守卫） |
| 4 重启 | active · MainPID **19705** · **NRestarts=0** · 本机 **302** · 外网 **302** · ★ **外网 `sw.js` = v122** |
| 5 内存/故障 | `available 6.9GB` · RSS 194MB · 无新 `killed process`（`dmesg` 仍只有 10-04 那条历史 OOM） |
| 6 收尾 | 新包转正（14,647,671 B）；备份计 **7 份**（10-06 起） |

⚠ **实测代价（预期之内、用户已拍板）**：重启发生在 **假日 16:42（已过 15:05）** ⇒ 启动补算**真跑**窗口步（探针时正跑到 `[1/11] character OK`，
`bars`/`cyq`/`events` 等会打上游，量级同 10-06 那次 **331.6s**）。**该链是否全程无错、最后一轮是否 `NRestarts=0`，本轮未及复看**（下一轮第一件事）。

**这次发布带上的三件**（都经临时根/只读探针实测过）：
① 仓外数据根 403（`server.js`，`GET /fin_data.js` 403 → **200**）· ② 304 缺 Content-Type（304 现带 `text/javascript`）·
③ `FIN` typeof 守卫（`fin_data.js` 缺失时不再把本文件顶层后续语句全掐掉）+ 壳 **v122**。

**还剩什么**：① 复看那条链是否跑完无错、`/api/health` 正常；② **10-08 验收六步**（③④⑤⑥ 真盘口，判据见上一节）；
③ `AGENTS.md` 那行示例命令；④ 按交易日历判产物新鲜度。

---

## 【计划】2026-10-07 · 发布时机与 10-08 验收：**不在假日的 16:28 发**，改到 10-08 15:05 之前

**为什么现在不发**（不是拖延，是实测定的）：现在本机 **10-07 16:28**（假日、且已过 15:05）。
本仓 10-06 记过一次一模一样的事故：假日的 15:11 重启 ⇒ 启动补算**真跑**了 `bars`/`cyq`/`events` 等（**11 ok / 2 skip / 331.6s**，白打上游）；
而 15:05 之前重启实测只要 **6.3–9.3 秒**（窗口步一律 `SKIPPED 未到收盘时间`，见第六轮）。
⇒ **同一个动作，时点差 8 小时 = 白烧 5 分钟上游**；而 10-08 是交易日，那天 15:05 的链本来就要跑。

**10-08 的顺序（写下来，照做）**：
1. **15:05 之前**（例如上午）发布：`node tools/pack_deploy.js` → 五步流程（停→备份→解压 `-x 'data/*'`→重启），
   本包带上第十五轮那两个修复（**仓外数据根 403** + **304 缺 Content-Type**）；`server.js` **不在 SHELL 里** ⇒ 不用升 CACHE。
   验证：本机/外网 `sw.js` 仍 **v121** ✓、`grep -c 'startsWith(DATA)' /opt/dashboard/server.js` = 1 ✓、`NRestarts=0` ✓、链 `SKIPPED 未到收盘时间` ✓。
2. **09:15–09:25 之间**：③ 竞价快照。判据（新加的日志）：`journalctl -u dashboard | grep 竞价` 与
   `[intraday] 盘前已生成：… · 快照日 20261008 · 采用日 20261008 · 快照 N/M 只` —— **一行同时判 ③（有没有当日数据）与 ④（样本薄不薄）**。
3. **09:20 / 09:35 / 11:30 / 14:35**：④ 与 ⑤ 各槽；判据同上（每槽一行日志）+ 页面「★ 盘中重算清单」那一节是否出现、
   标题是否随相位变（盘前/午休/盘中）、口径句里是否带「这一次读到的快照覆盖 N/M 只」。
4. **15:05 之后**：收盘链整条（生产 `CHAIN_SKIP=picks,leftside`）；页面那一节**自动消失**、各块回到收盘口径 ✓。
5. **21:00–21:40**：⑥ 晚补（`events/sectors/sentiment` 强制跑一次）—— 生产**首次**运行，看 `chain_last_run.json` 只含这三步。
6. 复查 `/api/health`：`intraday` 那格应为 `{staleMin: 小, phase: "盘中", maxGap: 60}`（第六轮那条 ⑦ 观测面），
   且**不应**出现「盘中口径标记 N 分钟没更新」。

**还剩什么**：① 上面这套 10-08 验收（唯一未决）；② 15:05 前的发版；③ `AGENTS.md` 那行示例命令（伴随下次改它）；
④ 那处 `FIN` 潜在不对称（**建议与这次发版一起带上** —— 它也要升 CACHE，正好同一次发布里占一个壳版本）；
⑤ 按交易日历判产物新鲜度。

---

## 【纠错】2026-10-07 · `test_cyq --browser` 那 8 项是**我调用错了**（端口是**位置参数**，默认 0）—— 补端口后 **✓ 314 项全过**

`test/test_cyq.js:28`：`const PORT = parseInt(args.find(a => /^\d+$/.test(a)) || "0", 10);` —— 端口是**位置参数**、缺省 **`0`**。
我（以及 `AGENTS.md` 里那行示例）写的是 `node test/test_cyq.js --browser` ⇒ 它去访问 `http://127.0.0.1:0/…` ⇒ 报出来的
`/cyq_view.js 404 0B` 之类**全是这个假象**（真服务的 404 会带 body，而我自己的只读探针对这些 URL 拿到的是 200/401）。
**正确用法**：`node test/test_cyq.js 8008 --browser` ⇒ **✓ 通过 314 项（全部通过）**、退出码 0。

⇒ 两轮里积下来的"cyq 8 项"**不是产品问题**（与十一/十二轮"真服务已证清白"的推断一致）；正确用法已写进 `deploy/ci.sh` 抬头那段手工命令
（`AGENTS.md` 那行示例同样是错的，但它是**字节上限**卡着的文件 ⇒ 伴随下次改它时一起改并减字节）。

**顺带清账：`ci.sh` 抬头点名的"门禁外"现状** —— `render_diff` **✓ 42 项**（十二轮修）· `split_modules` **✓ 96 项**（十二轮修）·
**页面探针 4 种全 ✓** · `test_picks.js` **✓ 752 项**（十一轮修）· `test_auth --browser` **✓ 136 项**（十五轮修）·
`test_cyq --browser` **✓ 314 项**（本轮：调用修正）。

**还剩什么**：① **10-08 真盘口实测**（唯一未决）；② **403/304 那两个修复要上生产**（影响真实部署的仓外数据根 + 热缓存重载）；
③ `AGENTS.md` 那行示例命令；④ 那处 `FIN` 潜在不对称；⑤ 按交易日历判产物新鲜度。

---

## 【修复】2026-10-07 · 真根因找到：**数据根在仓外时静态守卫一律 403**（`server.js` 只认 `ROOT`）⇒ `test_auth --browser` 5 项全清

**线索怎么来的**：上一轮把 304 补上了，重跑 auth 仍是 `MIME type ('')`（报错端口 = 本轮自己的）⇒ 还有第二条路。
于是**起一台临时数据根的真 server.js**（`DSH_DATA_DIR=<临时目录>` + `AUTH_OFF=1` + 现取空闲端口 —— 与 `test_positions_http` 同一套做法），直接探：

```
temp root files: daily_bars.js,fin_data.js,h1_data.js
GET /fin_data.js   -> 403 | ct: undefined | bytes: 3 | body: 403      ← ★ 就它
```

`server.js:1192` 原先写的是 `if (file && !file.startsWith(ROOT)) → 403` —— **只认代码根 `ROOT`**，
而 `DSH_DATA_DIR` 完全可以把**数据根**放到仓外（临时根、独立挂载、Docker 卷都常见）⇒ 那些布置下**所有数据文件一律 403**，
且 `res.writeHead(403)` **不带 Content-Type** ⇒ 浏览器对 `<script src="fin_data.js">` 报
`MIME type ('') is not executable` **拒执行** ⇒ `FIN`/`H1`/`PRESETS`… 全 undefined ⇒ **看板初始化走不完**
（表现正是那 5 项：改密弹窗点不开、设备列表空白）。⚠ 这是**真实部署形态**会踩的坑，不只是测试的事。

**修**（`server.js`，净增 0 行）：`if (file && !file.startsWith(ROOT) && !file.startsWith(DATA))` —— 两个根都放行、越界照旧拦；
并把 403 的 Content-Type 补成 `text/plain`（原先裸 `writeHead(403)`，与 404 那条不一致）。

**临时根复验（决定性）**：

```
GET /fin_data.js     -> 200 | ct: "text/javascript; charset=utf-8" | bytes: 245590   （改前 403 / 3 字节）
GET + If-None-Match  -> 304 | ct: "text/javascript; charset=utf-8"                   （★ 上一轮那处 304 修复也一并直证了）
```

**夹具**（`test_auth.js`）：临时根要**像个真的数据根** —— `data/` 下每个 `.js`（<2MB，长历史十几 MB 跳过）都复制进去，
**静态加载的与懒加载的都算**（`loadNight`/`loadPicks`/`cyq_view` 按需插 `<script>`；实测依次暴露过 `fin_data.js`→`presets.js`→`night_data.js`→`picks_data.js`）。

**结果**：`node test/test_auth.js --browser` ⇒ **✓ 全部通过（136 项）**、退出码 0（改前 `✗ 5 / ✓ 131`）。
⇒ 三条（403 根判定 + 304 的 Content-Type + 夹具）合起来清空了那一串红；**`test_cyq --browser` 的 8 项极可能同源**（下一轮验）。

**还剩什么**：① **10-08 真盘口实测**；② `test_cyq --browser` 8 项复验；③ **这条 403/304 修复要上生产**（影响真实部署与本机热缓存重载）；
④ 那处 `FIN` 潜在不对称；⑤ 按交易日历判产物新鲜度。

---

## 【修复】2026-10-07 · 找到那条线的**根因**：**304 不带 `Content-Type`**（真服务实测复现，净增 0 行的修）

**怎么找到的**：上一轮把问题缩成"那台套件服务为什么对 `.js` 不给 Content-Type"，而**真服务**对照是好的。
这一轮读 `server.js` 的静态分支（1198–1225）：200 走 `MIME[ext]` ✓，但 **304 那条只写 `ETag`/`Cache-Control`** ✗：

```js
if (req.headers["if-none-match"] === etag) { res.writeHead(304, { "ETag": etag, "Cache-Control": "no-cache" }); … }
const mime = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";   // ← 在 304 之后才算
```

**只读探针在真服务上实测（用自己的会话表；cookie 不打印）**：

```
1st  /fin_data.js      -> 200 | content-type: "text/javascript; charset=utf-8" | etag: "3bf56-1a102e90197" | bytes: 245590
2nd  + If-None-Match   -> 304 | content-type: null                            | bytes: 0
1st  /dashboard_app.js -> 200 | content-type: "text/javascript; charset=utf-8" | etag: "1b608-1a11557fffa" | bytes: 112136
2nd  + If-None-Match   -> 304 | content-type: null                            | bytes: 0
```

⇒ **真服务也带着这个毛病**（不只是那个套件）：Chrome 会拿 304 的头**覆盖缓存条目的元数据** ⇒ 随后报
`Refused to execute script … MIME type ('') is not executable` ⇒ **脚本被拒执行**。热缓存下**重载页面**就会这样：
数据脚本被挡 ⇒ `FIN`/`H1`/… 全 undefined ⇒ 看板初始化走不完（表现正是那 5 项：改密弹窗点不开、设备列表空白）。
RFC 7232 §4.1 本就要求 304 带与 200 相同的头。

**修**（`server.js`，**净增 0 行**：把 `const mime = …` 提到 304 之前并写进 304 的头；棘轮 1273 _ base 1269+5 内）：

```js
const mime = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";   /* ★ 304 也必须带 Content-Type */
if (req.headers["if-none-match"] === etag) { res.writeHead(304, { "Content-Type": mime, "ETag": etag, "Cache-Control": "no-cache" }); … }
```

**效果（可量）**：`node test/test_auth.js --browser` 里**「登录页阶段无 CSP 违规」由红转绿** ✓（改前 5 项含它、改后不在清单里）
⇒ 修**必要**；但仍有 4 项红（含后面那次 CSP）⇒ **不充分**，还有**第二条路/另一个时点**在丢 MIME ⇒ 下一轮用同一套只读探针钉下来。
⚠ 直证"304 现在带 Content-Type"需要**新起的服务进程**：本地服务是旧代码，而现在（16:0x、假日已过 15:05）重启会
**真跑整条链** —— 10-06 记过的事故 ⇒ **留给下一次重启/发布后第一时间复验**。

`server.js` **不在 SHELL 里** ⇒ 不需升 CACHE / `constraints:update` ✓；但要**上生产**得发一次包。

**门禁**：`node scripts/lint.js` ✓ 6 条 · `npm run check` **exit 0**（54 套件运行期项数未下降）。

**还剩什么**：① **10-08 真盘口实测**（唯一未决）；② 那条"第二条丢 MIME 的路"；③ **建议下一步发一次生产**（这条缺陷影响真实用户的**热缓存重载**）；
④ `test_cyq.js --browser` 8 项（很可能同源）；⑤ 那处 `FIN` 潜在不对称；⑥ 按交易日历判产物新鲜度。

---

## 【查账】2026-10-07 · 把第十二轮那 5 项 `test_auth --browser` 追到**具体一层**：不是选择器旧了，是那个环境里的 **MIME**

**方法（先把"假设"逐个排除）**：
1. 断言点的选择器**全都存在**（不属于"旧断言"那一类）：`storage_dashboard.html:21` 的 `data-act="openPassModal"` ✓、
   `#passBody`（232/235 行）✓、`#sessBox`（由 `openPassModal` 生成）✓ ⇒ **排除"选择器漂移"**。
2. `openPassModal()` 的实现是 `const box = document.getElementById("passBody"); if (!box) return;` ⇒
   它没跑/提前 return 时 **`#sessBox` 根本不存在** ⇒ 读 `(…||{}).textContent` 得空串 —— 与实测 `共 undefined 台：` 完全吻合。
3. 定位到 `dashboard_app.js:196`：`if (typeof H1 !== "undefined") Object.keys(H1).forEach(c => { if (FIN[c]) … })`
   —— **`H1` 守了、`FIN` 没守**（不对称）。但实测这一步**不会**抛：`h1_data.js` 也没加载 ⇒ `typeof H1` 为假 ⇒
   `&&` **短路**，`FIN` 根本没被求值。⇒ 我先前的推断（"这一句把整页搞死"）**是错的**，已改口；那处**潜在**不对称进待办。
4. 于是做**夹具实验**：`test_auth.js` 的临时数据根是 `mkdtempSync` 出来的**空目录**，而看板页会**静态**加载
   `fin_data.js`/`h1_data.js`/`character_data.js`/`daily_bars.js`/`events_data.js`/`us_data.js`/`futures_data.js`
   ⇒ 七个请求全 404（体是 `text/plain`）⇒ ① 浏览器报 **CSP 违规**（本套件为此连红）② `FIN`/`H1`/`CHAR`… 全 undefined。
   给夹具**补上这几个数据脚本的副本**后再跑 ⇒ **失败模式变了**：
   ```
   改前： Refused to execute script … /fin_data.js … MIME type ('text/plain') …
   改后： Refused to execute script … /fin_data.js … MIME type ('') …
   ```
   ⇒ 文件**找得到了**（说明夹具那一步是对的），但**响应头里没有 Content-Type** ✗。

**对照真服务（只读、用自己的会话表）**：

```
/fin_data.js  200 | content-type: "text/javascript; charset=utf-8" | bytes: 245590
/h1_data.js   200 | content-type: "text/javascript; charset=utf-8" | bytes: 66769
/pickle.js    404 | content-type: "text/plain; charset=utf-8"    | bytes: 25
```
⇒ **真服务是好的**（登录态 desk 探针也是 0 条 console error）：同一个文件、同一份代码，**只有那个套件自己起的服务**
给出空 MIME ✗。⇒ 下一轮的问题缩到一句话：**那台服务为什么对 `.js` 不给 `Content-Type`**（它与真服务的启动环境差在哪）。
判据：`node test/test_auth.js --browser` ⇒ 现 `✗ 失败 5 项 / 通过 131 项`（比改前**更适合查**：报错从 404 变成 MIME）。

**本轮落地**：夹具补数据根（`test_auth.js`，+4 行，在棘轮 807/808 内）✓。**有意未落地**：
`FIN` 那处不对称是**潜在**缺陷（`h1_data.js` 在、`fin_data.js` 缺时才炸），而 `dashboard_app.js` 是**壳文件**
⇒ 要升 `sw.js` 的 CACHE + `constraints:update` + 重发生产才生效；它**不是**本次 5 项的原因 ⇒ 不为一处潜在问题占一次发布，
**记下配方**（`&& typeof FIN !== "undefined"`）留给下一次伴随发布（git 里那处试探性改动已 `git checkout` 还原）。

**门禁**：`node scripts/lint.js` ✓ 6 条（树干净）。

**还剩什么**：① **10-08 真盘口实测**（唯一未决）；② 上面那条"套件自己的服务为什么空 MIME"（已缩成一句话）；
③ `test_cyq.js --browser` 那 8 项（同样先查"它自己那台服务/根"，真服务已证清白）；④ 那处 `FIN` 潜在不对称；⑤ 按交易日历判产物新鲜度。

---

## 【验证】2026-10-07 · 扫**门禁跑不到的那一面**（`ci.sh` 抬头点名的 4 条）⇒ 又抓到 2 个真缺陷（已修）+ 2 处待查

**为什么扫**：第十一轮证明"不在 `npm run check` 里的套件会静默腐烂"。`deploy/ci.sh` 抬头**逐条点名**了离线门跑不到的：
`test_render_diff.js`（要服务 + headless Chrome）· `test_split_modules.js`（同上）· **页面探针**（4 种姿势）· 外加 `--browser/--server` 这些**模式**。
这一轮把它们全跑一遍。

### 先确认那一面本身是好的（4 种探针全过）

| 探针 | 实测 |
|---|---|
| `page_probe --page=mobile` | ✓ 落点/标题对 · 控制台 **0 error** · 破图 0 · 健康盒两端判定一致（server=warn/browser=warn）· 休市灯「A股 休市（国庆节假期）· 15:32（10-08 开市）」· 无横向溢出 |
| `--page=mobile --mobile`（390×844 DPR3 + 移动 UA） | ✓ 同上 · 横向溢出 **false** |
| `--page=desk` | ✓ 57 行 · **0 error** · 健康盒 5 项（东财限流）两端一致 · 无溢出 |
| `--page=auth --anon` | ✓ 匿名取到登录页 · **0 error** · 无 CSP 违规 |

### 缺陷④：`test_render_diff.js` 的「条件」下拉断言模型**少了一整组**（一直红）

```
✗ 工具栏「条件」下拉含 不筛选 + 7 类信号 + 强势回踩 ｜ 15 个选项：off,rightSide,lsPool,lsTurn,flowIn,volBreak,heat,qMom,flowOut,
   single_dense,single_loose,double_dense,double_loose,multi_dense,multi_loose
```
`fillCondSelect()` 其实有**三组**：`off` + 三大重点（`rightSide`/`lsPool`/`lsTurn`）+ `Signals.ORDER` 其余（「其它信号」）+ **筹码形态 `SHAPE_KEYS`**（2026-10-05 加的第三组）。
旧断言只按 `ORDER` 建模型 ⇒ 那 6 个形态键被判成"多出来的" ⇒ 一直红。
**修**：判据改用**同一个唯一来源**（`SHAPE_KEYS` 注册表 + `Signals.ORDER`），不写死个数 ⇒ **✓ 全部通过（42 项）**。

### 缺陷⑤：`test_split_modules.js` 的图表断言模型**停在 2026-10-05 之前**（一直红）

```
✗ 图表取数链路可走通（取到数据，或给出明确失败/重试提示） ｜ 接口不可用时的提示：（空）
```
`chart_view.js` 的注释写着用户拍板的三条：**① 默认业绩页 ② 分时/日线只在切过去时才发请求 ③ 筹码单独一页**。
⇒ `openChart()` **故意不发任何网络请求**（原先一打开就 `loadChart` ⇒ 每点一只票撞一次东财分时限流、失败还要重试 2 次白等 9 秒）。
旧断言按"打开就有数据或失败提示"建模型 ⇒ 打开时既无数据也无提示 ⇒ 一直红。
**修**：分两段钉 —— **① 打开即业绩页（有内容 + 零请求）② 切到分时才判"有数据 or 有明确提示"**。
实测：`业绩页 2628 字符 · 打开时 chartStats 长度 0` ✓；切到分时后 `⚠ 分时资金流获取失败，6 秒后自动重试（第 2/2 次）` ✓ ⇒ **✓ 全部通过（96 项）**。

### 两处**待查**（已留精确证据，下一轮处理）

| 套件 | 失败 | 初步归因 |
|---|---|---|
| `test_cyq.js --browser` | **8 项**：`/cyq_view.js`、`/cyq_data.js`、`/cyq_trend.js`、`/cyq_core.js`、`/cyq_analysis.js` 全 **404 0B**；`window.CyqView` 未挂载；懒加载的 `cyq_data.js` 未到位；页面里 `TypeError: Cannot read properties of null (reading 'textContent')` | ★ 但**真服务是好的**：`page_probe --page=desk` 登录态下 **0 条 console error**、破图 0（匿名 curl 那 5 个 URL 是 **401**，属登录守卫、不是 404）⇒ 这 8 项更像**该套件自己那套临时数据根/端口**的问题，不是产品坏了。要查的是它用哪个根、以及那个 `textContent` 的 null 是页面还是驱动脚本 |
| `test_auth.js --browser` | **5 项**：`Refused to execute script … /fin_data.js … MIME ('text/plain')`（CSP 违规）· 改密弹窗「登录设备」列表 `共 undefined 台` · 点「退出其它所有设备」未生效 · **看板改密即时拦弱口令：提示为空（请求数 0）** | `fin_data.js` 是**数据文件**，在它的临时根里缺失 ⇒ 404 体是 `text/plain` ⇒ CSP 报错（环境问题）；但「弱口令提示为空」像**真问题**（AGENTS.md 点名过"看板/登录页要在**用它之前**加载 `pw_policy.js`"）⇒ 下一轮先查这一条 |

**★ 这一轮的元教训**：`npm run check` 只覆盖**离线**那一面；**要服务/要浏览器的 4 条 + 那些 `--browser/--server` 模式**没有任何门在跑。
实测**两轮**（十一、十二）在那一面抓出 **5 个真缺陷**，全部是"断言钉了实现细节 / 计数，而后来（有些还是用户拍板的）行为变了"。
⇒ **新纪律**（已写进下面的"还剩什么"）：每轮收尾顺手扫一遍那一面 ≈ **5 分钟**（4 个探针 + `render_diff` + `split_modules` + 两个 `--browser`）。

**门禁**：`node scripts/lint.js` ✓ 6 条 · `test_render_diff.js` **✓ 42 项** · `test_split_modules.js` **✓ 96 项** ·
4 个页面探针全 ✓；`test_picks.js` 上一轮已 **✓ 752 项**。
**棘轮**：`test_render_diff.js` 667 → **670**（+3）、`test_split_modules.js` 333 → **337**（+4）—— 都在容差 5 内。

**还剩什么**：① **10-08 真盘口实测**（唯一未决）；② 上面那两处待查（cyq 8 项 / auth 5 项）；
③ 更根本的「按交易日历判产物是否已对最新交易日新鲜」。

---

## 【验证】2026-10-07 · 跑收尾套件（`test_picks.js`，28 分钟、**不在 `npm run check` 里**）⇒ 抓到**两个真缺陷**，都已修

**为什么这一轮才跑**：AGENTS.md §4 明写它"只在收尾/提交前跑"，而①–⑩ 轮我一直用 `--fast`/快跑门禁 ⇒ **它自第四轮起就是红的**，
门禁永远绿、没人知道。这一轮补上，立刻兑现了那句"`--fast` 跳过的重小节里藏着东西"。

### 缺陷①：离线 vm 装载表**漏了一个文件** ⇒ §8 自第四轮起一直抛异常、整卷在 §8 **中断**

```
ReferenceError: pkClockHtml is not defined
  at Object.picksHtml (test/test_picks.js:879)
```
`picksHtml` 里有一句**无条件**的 `pkClockHtml()`，而那三个函数第四轮搬去了 `picks_intra_view.js`；
而 `test_picks.js` 的 `loadPicksView()` 只装了 `["picks_side_view.js", "picks_view.js"]` ⇒ **装载表与页面脱钩**。
页面（权威）顺序是 `picks_side_view.js` → `picks_intra_view.js` → `picks_view.js`。

**修**：装载表补 `picks_intra_view.js` 并按页面顺序 ✓。**判据（0.2 秒）**：`node test/test_picks.js --only=8` ⇒ **✓ 26 项**。
**防复发守卫**（写在**门禁里**的套件，这才拦得住）：`test/test_phase_windows.js` §12 新增一条 ——
"收尾套件的 vm 装载表必须与页面**同源同序**"，用 `storage_dashboard.html` 里的 `picks_*.js` 当权威；
并带**负向**：把装载表改回事故当时那一版必须判失败（守卫不许空转）⇒ 该套件 **96 → 97 项**。

### 缺陷②：§11g 断言钉的是**实现细节**，第四轮搬走后**永远红**

旧断言要求 `server.js` 里出现 `startNightPlan` / `NIGHT_OFF`、且窗口判定写在 `night_core.js` 里 ——
三项**全都不再成立**（窗口判定第四轮搬进 `night_schedule.js` 唯一实现、接线搬进 `boot_timers.js`）。
**改钉意图**：① 作战单**不在** `close_chain.STEPS` 的步骤表里；② 独立节拍在 `boot_timers.js` 里调 `nc.refresh`；
③ 夜窗 ≥22:00 的判定在 `night_schedule.js`（`22 * 60`）；④ `NIGHT_OFF` 仍可关。
判据（不必等 13.7 分钟的那一节）：直接求值该谓词 ⇒ `链里没有 night = true · nc.refresh = true · NIGHT_OFF = true · 22*60 = true ⇒ 断言 = true`。

⚠ 第一版我多加了一条**否定实现细节**的 `!/startNightPlan/.test(srv)` ⇒ 仍然红：因为 `srv` 是
**`server.js` + `boot_timers.js` 的合并源**（2026-10-03 就为这类假红合并过），而 `boot_timers.js` 的**抬头注释**
里还写着旧名 `startNightPlan()`。⇒ 教训：**断言要钉"接到了哪个函数 / 哪张表"，不要钉"某个旧名字不在源里"**。
顺手把那处漂移的注释也改了（抬头 ② 现在写的是 `startNight()` 与两个窗口）。

### 顺带：这一轮"先观测再动手"的三条结论（都没动手，但都有据）

| 候选 | 量/查了什么 | 结论 |
|---|---|---|
| ① 作战单早窗要不要真彩排 | `test_phase_windows.js` §9 已有**时钟注入 + 零上游**的集成判据（"非交易日早窗不重算"就在里面）；正向的 `build()` 就是夜窗每晚跑的那个函数 | **不重复打上游** —— 彩排只会白打美股/期货 |
| `chain.product-ancient`（blocker）会不会被长假顶出来 | 逐步骤量产物天龄：最旧 `leftside` **3.4 天**、`picks` 2.6 天、其余 ≤0.9 天；blocker 阈值 **7 天** | **不紧迫**；且**不该**把第八轮那套"只降动作"套到 blocker 层 —— 真卡住时 R11 的 `blocked`（退出码 4）才是诚实出口 |
| 消息面有没有"看不出新不新" | 读 `news_feed_view.js` 的渲染 | 它本来就印「最近一次成功 / 最近一轮取回 N 条 / 命中池内标的 N 条」⇒ **假设关闭** |

### 缺陷③（同一轮的第三次）：§11h 两条断言把**某一版的文案**写死了

`✗ ★ 21:00 不生成` 与 `✗ ★ 同一天第二次调用被挡住` —— **行为全对**（`saved:false`），
错在理由文案：第四轮把窗口判定搬进 `night_schedule.js` 后，「未到 22:00」变成「已过早窗（…），夜窗要 ≥22:00」、
「当天已生成」变成「当天**已经**生成过一次」⇒ 两条**一直红**。
**修**：只钉"理由里点到那个时点 / 那次生成"（`/22:00/`、`/生成过一次/`）—— 这正是 `test_loop_calendar.js` 里
N269 那条教训（"判据不许把某个时刻的 SKIP 原因写死"）的同一个坑。判据：`node test/test_picks.js --only=11h` ⇒ **✓ 4 项（0.8s，离线、零上游）**。

**三次修复的最终判据**：各自单验 —— `--only=8` ✓ **26 项** · §11g 谓词直接求值 = **true** · `--only=11h` ✓ **4 项**；
然后**重跑一次完整套件**（15:22 结束）⇒ **✓ 通过 752 项（全部通过）**、退出码 0
（上一次完整跑是 `✓ 750 / ✗ 2`，那 2 项恰好就是上面 §11h 那两条）。

**棘轮**：`test/test_picks.js` 4115 → **4119**（+4；第一版 +10、第二版 +8 都被判红 ⇒ 注释压到一两行才过）、
`src/server/boot_timers.js` 293 → **297**（+4，同上）。
**门禁**：`node scripts/lint.js` ✓ 6 条 · `npm run check` **exit 0**（54 套件运行期项数未下降）。

**还剩什么**：① **10-08 真盘口实测**（唯一未决）；② 更根本的「按交易日历判产物是否已对最新交易日新鲜」；
③ ⚠ **新纪律**：改了 `public/js/picks_*.js` 或选股链之后，收尾套件必须**真跑一次**（廉价探针 `--only=8` 只要 0.2 秒，全套 ≈28 分钟）。

---

## 【发布】2026-10-07 · 第四次发生产（壳 v120 → **v121**）：页面上说清基础样本覆盖

**触发**：用户拍板「都授权（升 CACHE + 上报 + 重发生产）」。

| 步骤 | 实测留证 |
|---|---|
| 0 打包 | HEAD `b5951bb`（树干净）· 包 **14,644,966 B** · sha256 `4f49183558e39de3a0c7509c7c67d0682decc67a414fe98a38eeb6ded6c14802` · 远端逐字符一致 |
| 1 停+备份 | `systemctl stop` ⇒ inactive；备份 `/opt/dashboard-backup-20261007-131021`（**52M**） |
| 2 解压 | `-x 'data/*'`（exit 0）；★ **数据未动**：`picks_log.json e860d422…` · `picks_data.js ea232d68…` 前后**逐项相同**；`sw.js` → **v121**；就位判据 `grep -c '这一次读到的快照覆盖' public/js/picks_intra_view.js` ⇒ **1** |
| 3 重启 | active · MainPID **19199** · **NRestarts=0** · 本机 302 · 外网 302 |
| ★ 决定性判据 | **本机 `sw.js` = v121 · 外网 `sw.js` = v121**（老客户端会换新壳） |
| 4 盯链 | 链 **成功 4 / 跳过 7 / 失败 0，6.4s**（13:10 未到 15:05）· 无新 `ABRT/OOM/FATAL`（`dmesg` 仍只有 10-04 那条）· `available 6.9GB`、RSS 126MB |
| 5 收尾 | 旧包 → `dashboard-deploy.zip.old-20261007-131033`（**改用 `mv -f` + 带时间戳的名字**，修掉第九轮那处 `mv -n` 静默不搬）；目录级备份现有 **5 份**；磁盘 26% 用、28G 可用 |

**两处"看着像故障"的读数，查清了都不算故障（如实记）**：

1. `curl https://lifanjie.cn/picks_intra_view.js | grep '这一次读到的快照覆盖'` ⇒ **0 条** —— 因为**匿名 401**：
   看板脚本在登录守卫之后（`/sw.js` 是 `auth_core.PUBLIC` 里的，所以匿名 200 ✓）。**判前端版本要看 `sw.js`，不是看脚本**。
2. `ls -l /opt/dashboard-deploy*.zip` 只列出一个包 —— 因为我的**通配写错了**：归档名是
   `dashboard-deploy.zip.old-<ts>`（**不以 `.zip` 结尾**）⇒ `*.zip` 匹配不到；`ls -la /opt/ | grep -i deploy` 才看得全。
   ⚠ 第九轮那条"包归档只剩每天第一版"的读数**是对的**（当时确实被 `mv -n` + `cp -f` 覆盖了一个），本轮已修。

---

## 【实施】2026-10-07 · 页面上说清「盘中重算清单」的**基础样本有多大**（壳 v120 → **v121**）

**病灶**：那一节（`picks_intra_view.js`）自称「服务端在**各槽**用**当日快照价**重算」，
却**不说基础样本覆盖多少** ⇒ 拿到一份 **302/975** 的快照，四份名单照样各有 10/10/25/9 条，
页面看上去与满样本时**一模一样**（第九轮把服务端的数记进了产物与日志，但**页面上的读者**还看不到）。

| 改动 | 文件 | 要点 |
|---|---|---|
| 口径句带上覆盖数 | `public/js/picks_intra_view.js`（110 → **116**，**不在棘轮里**） | `var sz = (pkIntra.session && pkIntra.session.snapCount != null) ? "，这一次读到的快照覆盖 N/M 只" : ""` ⇒ 旧产物**一个字都不印**（不编 975、也不出 `undefined`） |
| 壳 | `public/sw.js` | `CACHE` v120 → **v121**（用户拍板）+ `constraints:update`（壳指纹 `fb3ccf0112a1`） |
| 守卫 | `test/test_phase_windows.js` **§12 运行期**（95 → **96** 项） | 故意喂 `snapCount: 302 / snapPool: 975` ⇒ 必须印出「覆盖 302/975 只」；喂**旧产物形状**（没有这两格）⇒ 不许出现「快照覆盖」、也不许出现 `undefined` |

**渲染出来长这样**（新增部分就是最后那一截）：

```
★ 盘中重算清单　★ 盘中 14:35 口径（服务端在各槽用当日快照价重算，非收盘口径，这一次读到的快照覆盖 975/975 只）
```

**为什么"只陈述、不判好坏"**：304/975 该不该报警是**健康面**的事（阈值与判级的唯一实现在那边）；
前端自己发明一个阈值，就会出现"页面说正常、健康面说 warn"这种第二份判定 —— 这正是本仓反复钉的那条纪律。

**门禁**：`node test/test_phase_windows.js` ⇒ ✓ **96 项** · `node scripts/lint.js` ✓ 6 条 · `npm run check` **exit 0**。

**还剩什么**：① **10-08 真盘口实测**（唯一未决；现在**日志**（服务端那一行）与**页面**（这一节）都能读到覆盖数）；
② 更根本的「按交易日历判产物是否已对最新交易日新鲜」（第八轮只治了"发了动作"那一半）。

---

## 【发布】2026-10-07 · 第三次发生产（把「快照 N/M 只」带上；壳仍 **v120**）

**触发**：用户拍板「现在就重发（让生产的 10-08 日志也带上『快照 N/M 只』）」。

| 步骤 | 实测留证 |
|---|---|
| 0 打包 | HEAD `9c4c346`（树干净）· 包 **14,644,397 B** · sha256 `641e5cd9b4e23db0cc3fb3a505decddfd3a3a997ff19f61899ef33c73808c795` · 远端逐字符一致 |
| 1 停+备份 | `systemctl stop` ⇒ inactive、8008 释放；备份 `/opt/dashboard-backup-20261007-124719`（**52M**） |
| 2 解压 | `-x 'data/*'`（exit 0）；★ **数据未动**：`picks_log.json e860d422…` · `picks_data.js ea232d68…` 前后**逐项相同**；壳仍 v120（本轮零壳改动） |
| 3 就位判据 | `grep -c 'snapCount' /opt/dashboard/src/server/intraday_marks.js` ⇒ **3** |
| 4 重启 | active · MainPID **18948** · **NRestarts=0** · 本机 302 · 外网 302 · 外网 `sw.js` = v120 |
| 5 盯链 | 链 **成功 4 / 跳过 7 / 失败 0，6.5s**（12:47 未到 15:05 ⇒ 窗口步全跳过）· 无新 `ABRT/OOM/FATAL`（`dmesg` 仍只有 10-04 那条）· `available 6.9GB`、RSS 124MB |
| 6 收尾 | 旧包归档（⚠ 见下）；新包转正；盘上现有 **3 份目录级备份**（003220 / 113154 / 124719）—— 那才是回滚用的 |

⚠ **一处要如实说的小瑕疵（我自己那几行 housekeeping 脚本的）**：收尾用 `mv -n`（不覆盖）⇒ **同一天第二次发布时**
目标名（`.old-YYYYMMDD`）已存在 ⇒ 这次 `mv` 静默没动、紧接着 `cp -f` 把**当天上一版包覆盖掉了**。
影响：包归档只剩"每天第一版"；**真正的回滚路径是目录级备份**（每发一次一份，未受影响）⇒ 不是事故，
但下次该改成带时间戳的包名（`.old-YYYYMMDD-HHMMSS`）。

---

## 【实施】2026-10-07 · 盘前那一槽的**基础样本有多大**也要能事后判：产物与日志都带上「快照 N/M 只」

**要解决的隐患**：第七轮把 ③ 的判据写进了日志，但它只答「竞价段有没有拿到**当日**数据」，
**答不了**「那一份快照**是不是薄的**」。而这一条对 ④（09:20 竞价槽）是**静默**的：
`picks_core.runToday` / `leftside_core.compute` 拿到一份 300 只的快照照样算出 10/10/25/9 条，
页面看不出基础样本只有全池三成 —— 名单看着正常、其实建立在一份残样上。

**改动（净增 0 行；零壳改动）**：把快照自报的覆盖数原样带出来（`market_latest.json` 顶层本来就有 `count`/`pool`）：

| 位置 | 内容 |
|---|---|
| 产物 `session` | 多两格 `snapCount` / `snapPool`（值直接取 `ctx.snap.count` / `ctx.snap.pool`，**不是新算的**；缺失 ⇒ `null`） |
| 生成日志 | 那一行尾部再追加 `· 快照 975/975 只` |

⇒ **10-08 的日志一行答两问**：`… · 快照日 20261008 · 采用日 20261008 · 快照 975/975 只`。

**实测（冻结副本 + 10-08 09:20 注入，零污染）**：

```json
{ "saved": true, "phase": "盘前", "slot": "09:20",
  "snapDay": "20260930", "todayUsed": "20260930", "snapCount": 975, "snapPool": 975 }
# 产物 session：snapDay/snapTs/barsLast/todayUsed/fresh/snapCount/snapPool
# 日志那一行：[intraday] 盘前已生成：…（短线 10 / 中线 10 / 左侧 25 / 右侧 9）· 快照日 20260930 · 采用日 20260930 · 快照 975/975 只
```

**守卫**：`test/test_phase_windows.js` 那条静态断言扩到六个片段（`snapCount`/`snapPool` 两格 + 日志里那两处）⇒ **95 项**全绿。
**棘轮**：`intraday_marks.js` **一行没涨**（171+5 = 176 顶格 —— 第一版把日志拆成 3 行 ⇒ 判红，合并回 2 行才过）。
**门禁**：`node scripts/lint.js` ✓ 6 条 · `npm run check` **exit 0**。

**还剩什么**：① **10-08 真盘口实测**（唯一未决；现在读日志就能同时判 ③ 的**有无**与 ④ 的**薄厚**）；
② 页面要不要把「快照 N/M 只」也显示出来（`picks_intra_view.js` 在 SHELL 里 ⇒ 要升 CACHE + `constraints:update`）
—— 建议**先看 10-08 的实测值**再决定值不值得占一次壳版本；
③ 更根本的「按交易日历判产物是否已对最新交易日新鲜」（第八轮只治了"发了动作"那一半）。

---

## 【修复·真缺陷】2026-10-09 · **午休不算盘中**：`sessionOf` 把 09:25–15:05 当成一整段

### 怎么抓到的：把"该不该自动快照"在**一整天**上跑了一遍

`snapshot_schedule.dueSnapshot()` 是"这一次该不该抓"的唯一实现。用真实钟点（`TD.sessionOf` 当 `inWindow`）
把 2026-10-09 逐 5 分钟跑一遍，触发槽位里出现了不该有的东西：

```
09:15 auction · 09:25…11:30 in-session · **11:35…12:55 in-session（17 个）** · 13:00…15:05 in-session · 15:10 post-close
```

⇒ **午休那 17 个槽位全被排成盘中**：每 5 分钟白打一遍 975 只上游（午休/收盘后本来就最容易被限流），
`/api/health` 的 `open` 在 11:31–12:59 也报 true（界面徽章跟着错）。

### 根因：`sessionOf` 只有一个连续窗口，而全仓其余地方都写着**两个窗口**

`trading_days.sessionOf` 原写 `mins >= 9*60+25 && mins <= 15*60+5` —— **没有午休**。而：

| 出处 | 写的窗口 |
|---|---|
| `snapshot_core.localTrade()`（**已不可达**的兜底） | `09:25–11:30 / 13:00–15:05` |
| `AGENTS.md` §5「当日是否已经在日线里」那节 | 同上两个窗口 |
| `intraday_schedule` 的相位标签 | 有独立的 **`午休`** 相位（`PHASE.lunch`） |
| `snapshot_schedule` 抬头 | 只写"09:25–15:05"（它引的就是这里 ⇒ 跟着错） |

⇒ 口径统一到**两个窗口**，并多给一个 `midday`（是否午休）供界面说清"为什么现在不抓"。

### 修后实测

```
11:29 open=true  midday=false      ← 上午
11:30 open=true  midday=false      ← 边界含在窗口内
11:31 open=false midday=true       ← 午休
12:59 open=false midday=true
13:00 open=true  midday=false      ← 下午
15:05 open=true（含这一分钟） 15:06 open=false
调度槽位：09:15 auction · 09:25–11:30 · 13:00–15:05 · 15:10 post-close   ← 午休 0 个槽位
```

### 守卫（`test_phase_windows` +2 项）

① **边界四点**：`11:31/12:59 ⇒ open=false 且 midday=true`、`09:25/11:30/13:00/15:05 ⇒ open=true`；
② **端到端**：拿真调度器把午休的 17 个槽位跑一遍，`dueSnapshot` **一个都不许排**。
⚠ 这道窗口判据此前**完全没被测过** —— 这正是缺陷活下来的原因（`test_badge_clock` 只测了节假日/周末与盘中）。
行数基线因此按实测重设（`test_phase_windows 546→561`，理由写进 `--reason`）。

**判据现状**：`npm run check` **69 条命令 0 红**（`test_phase_windows` **100 项**）。

---

## 【实施·用户点名】2026-10-09 · 新增「龙虎榜 · 涨停板」监控池 + 侧别表把「区间位%」换成所属产业链

### 一、把龙虎榜与涨停板纳入股票池（口径由用户拍板 = **B**）

用户指令：「更新龙虎榜和涨停板，添加到股票池」。我先按**既有补池口径**（池外 · 非ST · 流通≥30亿 ·
**20日涨幅≥35%**）量了一遍，结果**反直觉**：**龙虎榜池外 23 只一只都不合格**（当天全市场 4452 家下跌，
上榜的多是**异动/下跌**票，20 日涨幅 −27% ~ +34.4%）；涨停板池外 24 只里**只有 3 只**合格。
⇒ 把两种口径摊给用户，用户拍板 **B**：要的是"把这两类异动票纳入监控"，而不是"符合涨幅门槛才能进池"。

**新增一条链**（`data/presets.js` 的 `monitor`，键名与 `segOrder` 见下），由**新工具**生成/更新：

```
node tools/pool_monitor.js            # dry-run：只打印今天会写什么
node tools/pool_monitor.js --apply    # 真写 presets.js（只动 monitor 链，其余逐字节不动）
```

取数与三条实测纪律（都写进工具抬头了）：
- 涨停池：东财 `push2ex.eastmoney.com/getTopicZTPool`（**通**，实测 28 只 / 126ms）。
- 龙虎榜：东财 `datacenter-web.eastmoney.com` 的 `RPT_ORGANIZATION_TRADE_DETAILS`（**通**）。⚠ 两条教训：
  ① 排序参数写 `NET_BUY_AMT` 会回 `NET_BUY_AMT排序列不存在`（**不是没数据**）；
  ② **龙虎榜 18:00 后才发布** —— `filter=(TRADE_DATE='今天')` 盘中一律回 `返回数据为空 code:9201`
  ⇒ 工具**回退到最近有数据的交易日并在输出里点名是哪天**（实测 10-09 空 / 10-08 有 46 条）。
  ⚠ 这一点推翻了我自己先前的读数：我一度以为拿到的是"今天的机构榜"，其实那是 **10-08** 的（数字逐条相同）。
- **无日线历史的不进池**：链的因子/股性都建立在日线上，新上市标的进池只会让 `daily_bars` 覆盖判据与因子一起失真
  ⇒ 工具在写入前剔掉"日线 <60 根"的（实测当天剔了 `301686/301699/920025/920201` 4 只，全 0 根）。

**实测结果**：链数 **33 → 34** · 条目 **1156 → 1215** · 唯一代码 **975 → 1018** · `def:true` **738 → 801**（门限 400–1000）；
`monitor` 链 **59 条**（涨停连板 27 + 龙虎榜机构 32）· `loadCodes` 实测 1018。

**池子变更配套**（门禁按设计点名"产物还停在旧规模"，给了补跑命令，逐条跑了）：
`character_data`（1023 只）· `fin_data`+`h1_data`（1022 只）· `events_data` · `daily_bars`（1018 只 / 39.5s）·
`market_latest.json`（1018 只）· `night_data.js` · `leftside_watch.json`（597 只观察池）。

### 二、三张侧别表：把「区间位%」换成**所属产业链**（用户点名）

改的是 `picks_side_view.js` 里 🌅左侧「预挂单」/ 🌅②观察池 / 🚀右侧「强势回踩」三处表头与单元格
（`区间位%` → `产业链`）。侧别数据里本来**没有链名**，所以：

- 数据侧：`leftside_core` 的两处建行补 `preset: st.preset`（`ctx.stocks` 每个都有 preset —— 实测 1018/1018）。
- 前端：新增 `pkChainTxt()`，从全局 `PRESETS[r.preset].label` 剥掉 emoji 与「产业链」后缀
  ⇒ 实测变形：`storage ⇒ 存储`、`ai ⇒ AI算力+AI应用`、`monitor ⇒ 龙虎榜 · 涨停板`、缺字段 ⇒ `—`。
- 数据补跑后实测带 `preset` 的行：turns **11/11** · pool **597/597** · rightSide **7/7**。
- ⚠ 「区间位」**没有丢**：它在主表排序键（`sort_registry` 的 `pos`）里仍然是独立一列；删掉的只是侧别表里的重复展示。
- ⚠ 改的是壳文件 ⇒ `sw.js` 的 `CACHE` **v134 → v135 → v136**（两轮改动）。

### 三、★ 接第二节：**我把它改错了次序，用户报「标题和行内容不一致，没有对齐」**（已修 + 已加回归锁）

用户报的正是第二节那三张表。排查记录（含我自己两次误判，都留着当教训）：

1. **先按"结构性错位"查**：静态数表头格数 → 主表 8/8、档位表动态 3/3 都对；又写了个 CDP 探针
   把 `picksHtml(真数据包)` 挂进**可见宿主**里量**56 张表**的列坐标 ⇒ `全部对齐（检查了 56 张表）`。
   ⇒ 说明**主表（选股连榜主榜/连榜跨度/档位）没问题**。
2. **探针第一版有两个假阳性，都记着**：① 把"表头那一行"也算进表体（误报 🌅②观察池 8 vs 6）；
   ② 用 `tr.cells.length` 数而不算 `colspan`（误报预注册判据表"4 vs 7"—— 那一行本来就 `colspan="4"`）。
   改成 colspan 感知 + 只量自建宿主后，才看到真问题。
3. **真缺陷**：我加「产业链」列时把 `<td>` 插在了**现价/涨跌之后**，而表头写的是在「环节」**之后**
   ⇒ 三张表整行错位一格。浏览器实测读数（修前）：
   `产业链 ⇐ 12.45`（那是预挂限价）、`现价 ⇐ +5.24%`（那是涨跌）、`涨跌% ⇐ 军工商业航天`（那是链名）。
   修后同一探针读数：`产业链 ⇐ 军工商业航天 / 可控核聚变 / AI算力+AI应用`、`现价 ⇐ 12.45 / 9.99 / 88.00` ✓。
4. **回归锁**：新开 `test/test_table_align.js`（仓库纪律：热点文件只许拆分，不许加长 ——
   `test_phase_windows.js` 一度被我加了 38 行、触发长度棘轮，已整段撤回，恢复 565 行/101 项）。
   它**真装载真渲染** `picks_side_view.js`（喂合成一行），判三条：① 每张表**每行**格数 = 表头格数；
   ② 负向 —— 真出了 ≥3 张表且每张都有数据行（否则"每行都对"是空集对空集）；
   ③ 反向 —— 三张表**都真的有「产业链」列**。零数据依赖（三态普查必然"一致"）。
   **负向验证过**：删掉一个 `<td>` ⇒ 守卫报 `#0 表头10 行[9]` 判失败；还原后 103+4 项全过。
   接进 `npm run check` / `test:all` / `deploy/ci.sh` 三处，并入 `constraints` 的断言站点棘轮。

### 四、当前**唯一残留红**：收盘链那一步还没到钟点（不是缺陷，别去"修"）

`npm run check` 只剩 `test_cyq` 的 **3 项**红，根因同一件：**筹码步（第 11 步 cyq）还没跑**。

- 我为了补池把日线强推了一次（`bars_fetch.refresh({force:true})`，因为 `--refetch` 只按掉"当天已生成"、**不按钟点**），
  于是 `daily_bars` 的末日变成 **2026-10-09**（盘中那根），而 `cyq_data.js` / `cyq_bars_long.js` 还是 **10-08**（链的正常节奏）。
- 表现：① 链级聚合覆盖 33 条（**产物侧**还没含我新增的 `monitor` 链，断言读的是 `CHAIN` 的键数 vs `PRESETS` 的键数）；
  ② 筹码长历史与 `DATES_LONG` 首末不一致；③ `buildCtx` 的 `cyqOk=false`（**这是设计好的降级**，界面如实报"筹码不可用"，不是坏数据）。
- ⚠ **不许**为了变绿去强推 cyq：`close_chain.js` 第 11 步自带 `window: "close"` 守卫，注释写明
  「盘中那根 K 线换手率没走完，当日筹码增量会偏小」—— 我强推 bars 已经踩过这个坑，不再踩第二次。
- 到点（本地 ≥15:05 的正确收盘链）这三项自然消失；判据命令：`node test/test_cyq.js`。

### 五、2026-10-09 第二轮：追 `flow.missing-recent`（blocker）+ **一次自我推翻的"假缺陷"**

**① 口径观测**（`node scripts/loop.js --once --dry`）：诊断 7 条（blocker 1 / warn 1 / info 5），
blocker = `flow.missing-recent` —— 最新存档日 `20261009` 只有 **28/1022** 行有主力净流入。
判据阈值在 `loop_diag_conds.broadGap`：`missing ≥ 20 或 ≥5%`（28 ≥ 20 ⇒ blocker 成立）。
⚠ 另有一条 info 点名：`20261009` 的 **994/1022 行是"同日继承"**（`mainFlowCarriedFrom` = 当天）⇒ 按设计有效，不是缺。

**② 按环路计划真跑数据动作**：`history_backfill --flow-gap --conc 2 --pace 400` 两次（第二次**等东财冷却
`blockedUntil` 过期后**再跑）⇒ **补齐 0 条、失败 44 条**，28 只仍缺。
⇒ 这是**已复核、有判据的 blocker 归因**（"问题没消失"），不是"命令退 0 就算修好"。

**③ 但"补不上"的真正原因不是上游没数据** —— 我直连接口实测：
`301699`/`688048`/`002565`/`600000` 的**当日资金流都在**（`push2` 未被掐的窗口）；
只有北证 `920627` 回 `data:null`。⇒ 那 28 只里绝大多数**本该能补**，静态归因留给下一轮（今夜链后会自证）。

**④ ★ 我自己造了一个"假缺陷"，并亲手推翻它（这段最值钱，写下来防复发）**：
我以为找到真缺陷 —— `snapshot_core` / `history_backfill.fetchFlowRows` / `cyq_fetch.fetchEM` /
`character_fetch.emKlineUrl` 四处都写 `code.startsWith("6") ? "1." : "0."`，**北交所被当深市**。
第一次在**资金流**接口测到 `0.920627` ⇒ `data:null`、`1.920627` ⇒ 有数据 ⇒ 于是动手"统一"成
`sh/bj ⇒ 1.`、`sz ⇒ 0.`，还往 `market_of.js` 加了 `secidOf`、改了 4 个文件、写了回归断言。

**然后做了带对照的复测，结论正好相反**：
- `push2his` **K线**接口：`0.920627` ⇒ **744 根** ✓ ／ `1.920627` ⇒ `data:null`
- **资金流**接口：`0.920627` ⇒ `data:null` ／ `1.920627` ⇒ 有数据
⇒ **同一只北证票，两个东财接口要用不同的市场号**。我那套"统一"会让**筹码/股性/日K**的北证取数全变空。
⇒ 已**逐处回退**（`git checkout src/shared/market_of.js` + 3 个 src 文件 `git diff` 归零），
并在 `test/test_table_align.js` 的 §② 留下一段**碑文 + 断言**：谁把这段说明删了，套件就红 ——
因为这类"看着像缺陷、统一了就坏"的地方，最贵的成本是**第二个人再来修一遍**。

**⑤ 本轮的净产出**：① 数据动作真跑并如实记下"没修好"；② 三张侧别表列对齐的回归锁
（`test/test_table_align.js`，6 项）；③ 上面那块碑；④ 把"四处市场号各自是对的"这个反直觉结论钉进代码。

### 六、2026-10-09 第三轮：**找到了第 ⑤ 项那个"补不上"的真原因 —— 一行真缺陷**

接着上一轮"上游有数据、补写却没生效"往下查，三步定案：

1. **读补写循环**（`history_backfill.runFlowGap` 的 worker）⇒ 第 350 行是 `flow = await fetchFlowRowsSina(code)`
   ——**只调新浪**，注释理由是"东财两个节点已确认不可达，去撞只是白等"。**东财这条源在补写路径上根本不试**。
2. **对 24 只缺口逐只对拍两条源**（用代码里**真实**的串：新浪走 `prefixOf(code)+code`、东财走 `(startsWith("6")?"1.":"0.")+code`）：
   ```
   新浪：24 只 **全无**当日数据（HTTP 200 但那天没有）
   东财：24 只里 **7 只有**（其余是通道 ERR）
   ```
   ⇒ "只问新浪"等于把**能补的**也判成失败（下面 `failed.push`），缺口**永远清不掉**。
3. **改一行**：`fetchFlowRowsSina(code)` → `fetchFlowRows(code)`（它就是"东财优先 + 新浪兜底"，
   并在结果里带 `__src`，`fsrc` 已在下游记录来源）。

**当轮验证**：改完又跑了两次 `--flow-gap` ⇒ 仍 0 只 —— 因为**东财此刻正被掐**（直调 `fetchFlowRows`
对 12 只全空、对照票也 `ECONNRESET`）。⇒ 修对了但**此刻验不出效果**，如实记着；
今夜链跑完后这个缺口会由链自己重写，届时可比对 `flowMissing` 是否归零。

**回归锁**（`test/test_table_align.js` §③，2 项）：静态断言补写 worker 里**真的**是 `await fetchFlowRows(code)`
且**不是** `await fetchFlowRowsSina(code)`；负向再断言"新浪这条兜底仍在模块里"（不许删成只剩东财）。

⚠ **验证这条锁时我连踩两个坑，都写进注释了**：① 守卫第一版**匹配到了注释**（新加的说明里本身写着
`fetchFlowRows(code)` 这几个字）⇒ 把缺陷还原回去它照样绿；② 用 `.replace()` 复现缺陷**只改了第一处**
（同一行在 `fetchOne` 里也有），验证看起来像"守卫没红"。⇒ 现在守卫**先剥注释**、复现脚本**全量替换**。
判据：还原 ⇒ `✗ 7 项通过，1 项失败`；修复 ⇒ `✓ 8 项通过`。

### 七、2026-10-09 第四轮：观测（不改代码）——两页全站表格体检 + 修复副作用实测

1. **东财此刻仍不通**（带沪市对照逐一试：`1.600000`/`0.002565`/`0.301699`/`0.920201` **全 ERR**）
   ⇒ 上一轮那个修复的效果**仍验不出**，如实留着。上游退避已到 `streak:2`、`nextCooldownMs` 翻到 **1 小时**。
2. **修复的副作用我自己核了**（这是我改动的风险点）：补写现在每只都先试东财两跳，
   在东财被掐时会不会把动作拖到超时？实测 `--flow-gap --days=1`：**28 只 / 15.5 秒**（≈0.55s/只）
   ⇒ `FLOW_MAX` 量级也不会撞超时，**不引入性能回归**。
3. **全站表格体检**（新探针 `_probe_all_tables.js`：真浏览器 + 可见宿主 + **colspan 感知**）：
   桌面页 **52 张表全部对齐**（含选股弹窗 56 张里的 52 张带表头的表）· `test/page_probe.js --page=desk` **✓ 通过**
   （0 控制台 error、0 破图、两端健康判定 `{"server":"warn","browser":"warn","same":true}`）。
   ⚠ 手机页那次探针**不可信**：Chrome 复用 `--user-data-dir` 会把上一次的标签页一起恢复，
   第二次跑读到的是桌面页的 DOM（读数与桌面**逐字相同**）⇒ 别把那个"52 张全对齐"当成手机页的结论。
   ⇒ 手机页仍是"只有 `page_probe --mobile` 覆盖"的状态（它自带视口/触控/窄屏断言，已 ✓）。
4. **一处已记录的设计取舍**（不再追）：快照在东财冷却时整列降级腾讯，而新浪逐只补流被 `FLOW_MAX=150` 挡住
   （池 1018 > 150）⇒ 那 28 只的流**在快照路径上就注定拿不到**；`snapshot_core.js` 第 486 行的注释早已写明这个坑。

### 八、2026-10-09 第五轮：`class_audit` 真捞出一个漏网，并把它**接成门禁**

`node tools/class_audit.js`（把 JS 里**挂出去**的 class 与「样式表 + 运行期注入的 `<style>`」对拍）
报出 **2 个"没有任何规则"** 的：`sigsep`（早已定性无害）与 **`r5`**。而该工具抬头写着
「2026-10-04 首次全扫：153 个里**只有** `sigsep` 一个」⇒ **`r5` 是后来新增的漏网**。

- **真身**：`mobile_app.js` 第 490 行 `<div class="r5 cyqsum">🧱 …</div>`。
  手机卡片是**行级 class 家族** `.r1`–`.r4`（各自有 `display:flex` 布局规则），而 `.r5` **一条规则都没有**
  —— 看着像"少写了一条 `.r5`"，其实这一行是**摘要块**、样式全由 `.cyqsum` 给（它自带 `margin-top:6px`）。
- **修法**：删掉那个挂钩（**零视觉变化**，因为 `.cyqsum` 已提供全部样式）＋ 行内注明"行级家族到 `.r4` 为止"。
  判据：`node tools/class_audit.js` ⇒ 现在只剩 `sigsep`、**退出码 0**。
- **治本**：这个工具上线以来**既不在 `check` 也不在 `ci.sh`** ⇒ 它永远只是"建议"，所以漏网能攒下来。
  本轮把它接成常驻门禁（`test/test_table_align.js` §④，2 项）：断言它**退出码 0**（= 没有"未定义规则又没登记"的 class），
  外加负向"工具真读到了东西"（有 `sigsep`、且自报定义了 337 个 class）。
  **负向验证过**：塞一个无规则的 `zzznope` ⇒ `class_audit` 退 1、套件 `✗ 9 项通过 1 项失败`；还原 ⇒ `✓ 10 项通过`。
- ⚠ 改的是壳文件（`mobile_app.js`）⇒ `sw.js` 的 `CACHE` **v136 → v137**；手机页体检 `node test/page_probe.js --page=mobile --mobile` **✓ 通过**（0 error）。

### 九、2026-10-09 第六轮：**闭环了** —— 缺口 28 → 14（东财那条源原来一直在被自己的判据丢掉）

第六轮等到东财窗口（13:56:16 探到通）真跑 `--flow-gap`，**判据通过：缺口 28 → 14**（`补齐 14 条`，14 只全部标 `fsrc=eastmoney`）。
但第一次跑（13:51:40 那次窗口）**仍是 0** —— 于是把东财那条路挖到底，找到**第二处真缺陷**：

**用代码里逐字节相同的 URL 打东财，拿到的响应是**：
```
klines = ["2026-10-09","-144094415.0","61373616.0","82720800.0","3046240.0","-147140655.0"]
       = [日期, 主力净额, 小单, 中单, 大单, 超大单]      ← **只有 6 个字段**
```
而 `fetchFlowRows` 判的是 **`if (f.length < 7) return;`** ⇒ **每一条都被丢掉**、`out` 恒空、
`__src` 却还写 `"eastmoney"` ⇒ 调用方按 `flow[date]` 取到 `undefined` ⇒ **东财这条源在补写路径上从未生效过**。
第 7 项（主力占比）**这个接口根本不回**。

**修法（两处，共 4 行）**：
1. 判据 `f.length < 7` → **`< 6`**；第 7 项取不到时 `mainPct` 留 **`null`**（下游只对 `fl.main` 严格）。
2. 配套：解析后 `out` 为空 ⇒ **抛错**退到新浪，**别 return 空对象还谎报 `__src="eastmoney"`**
   —— 那会把"东财没给"记成"东财给了但那天没有"。

**判据与验证**：
- 端到端：`--flow-gap` 缺口 **28 → 14**（`补齐 14 条`）★
- 解析级（零网络、喂实测样本，`test/test_table_align.js` §⑤ 新增 3 项）：6 字段样本解析出 **2 天**（旧代码得 **0 天**）、
  `main`=`f[1]`、`xl`=`f[5]`、`mainPct` 为 `null` 而非 `NaN`、坏行仍被丢。
- 环路诊断：`flow.missing-recent` **从 blocker 降级为 info**（14 < 20 的 blocker 门槛）★

**仍缺 14 只**（全是 `002/000/001` 段深市）—— 失败原因是上游退避："连续 6 批连接层失败 ⇒ 冷却 60 分钟（第 3 次）"，
即环境限制，不是代码；下一轮窗口再补。

### 十、2026-10-09 第七轮：**我上一轮的补写被自动快照覆盖了** —— 查清"当天存档是滚动覆盖"这条顺序约束

上一轮闭环后回到存档一看：**缺口又回到 28**（补进去的 14 只没了、`_backfill` 字段被清空）。
追下去不是缺陷、是**设计**，而且这条**从来没人写进文档**（我搜了全仓 73 处 `flow-gap` 引用，只有"幂等/窗口/退避"）：

- 服务端**每 5 分钟一拍**快照，收盘后（15:05–15:59）还补一拍 —— 判据的唯一实现在 `src/server/snapshot_schedule.js`
  （`inTradingWindow` 09:25–11:30 + 13:00–15:05 · `CLOSE_MIN`=15:05 · `CLOSE_TAIL`=15:59）；
- **每一拍都用当天全量 1022 行重写 `history/<日期>.json`**。实测三拍：`14:00:43 → 14:05:43 → 14:10:43`（mtime 与 `ts` 同步前进）；
- ⇒ **盘中跑的补写，下一拍就没了**（我 13:56:16 补进 14 只 ⇒ 14:00:40 那一拍回到缺 28）。
- **正确顺序**：等 15:05 之后的收盘快照 **与** 收盘链都跑完（`>15:59` 不再写）再跑 `--flow-gap`，补进去的才留得住。
  ⚠ 这**只影响当天**；更早的存档日不再被重拍，随时可补。

**这条已写进运维文档**（`docs/deploy.md` 的资金流告警块，两行），因为它是**操作顺序**而不是代码行为：
不知道它的人会以为"补写没生效"（我这一轮就差点这么记）。

**同轮补一条把文档钉住的断言**（`test/test_table_align.js` §⑥，4 项）：那些话依赖 `snapshot_schedule.js`
的两个常量与"晚窗只到 21:40"这个事实，谁改了它们、文档就成了假话。断言：
① 收盘补拍窗口 `CLOSE_MIN`=905 / `CLOSE_TAIL`=959；
② **15:59 之后一律不拍**（16:00 / 20:00 / 23:30 全 `null`）—— 这就是"收盘后再补才留得住"的依据；
③ 反向：15:05 那一分钟**该拍**（否则第 ② 条是恒真）；
④ 晚窗（21:00–21:40）只补 `events/sectors/sentiment` 三步、**不含**写存档的步骤（⇒ 15:59 后确实没有别的写手）。
判据：`node test/test_table_align.js` ⇒ **17 项通过**。

### 十一、2026-10-09 第八轮：把两处"我自己写的守卫"改硬（都是**守卫自身的弱点**）

1. **§⑤ 的运行期对拍原来用的是我在测试里重写的解析** —— 那样只能证明"我写的那份对"，
   **证明不了源文件里就是它**。改成**从真源码里正则抽出那段 `kl.forEach(line => {...})`** 再跑（实测抽出 **292 字符**），
   并加一条前置断言：**抽不到就红**（否则运行期对拍会静默空转）。
2. **§⑥（顺序约束）另加了 4 项**：窗口常量 · 15:59 后不拍 · 反向"15:05 该拍" · 晚窗不含写存档的步骤。

判据：`node test/test_table_align.js` ⇒ **18 项通过**。

**同轮核了三件"看着可疑、查完没问题"的事**（都留了读数，省后来人重查）：
① `character` 步报"当天已更新(盘中预览版)" —— 是**设计**：`character.js` 用**两个记账**
  （盘中 `computedDay` / 收盘 `computedCloseDay`，:186/:195），所以 15:05 后的链仍会算收盘版；
② 降级链的用户可见性 —— 健康横幅 / 熔断文案 / **行级口径 tooltip** / **混入口径计数** 四个面全都在；
③ `monitor` 链端到端 —— 行情 59/59 · 日线 59/59 · 股性 59/59（筹码包 16/59 是**产物陈旧**，链跑完自愈）。

### 十二、2026-10-09 第九轮：又一个**真缺陷** —— 主力净流入 tooltip 把"没数据"说成"有数据"

查"降级日的口径标记准不准"时发现：**994 只同日搬移行的口径标记是准的**（沿用 `snapshot_core:504`，
实测 `eastmoney 944 / sina 50`），但那 28 只**根本没有资金流**的行**没有标记**，
而 `render_table.js` 的口径判据是**三态**（`sina` / `ashareapi` / **"缺失即东财"**）
⇒ 悬停一个显示 `—` 的空格子，tooltip 却说 **"口径：东方财富 f62"**。

**修法**：补**第四态** `noFlow`（`mainFlow == null`）⇒ 明说
"⚠ **本行没有资金流数据**（该票在降级/限流窗口里没抓到）—— 显示 — 是缺数据，不是 0"。

**回归锁**（`test/test_table_align.js` §⑦，3 项；18 → 21 项）：**从真源码抽出 `flowTip` 那几行**再跑
（与 §⑤ 同一手法，抽不到就红）——① 无数据必须明说缺数据、且**不许**出现"东方财富"；② 反向：`sina` 仍带"不可比"、
正常行才说"东方财富 f62"。**负向验证过**：改回三态 ⇒ 报 `"口径：东方财富 f62"` 判失败；还原 ⇒ **21 项通过**。

⚠ 改的是壳文件（`render_table.js`）⇒ `sw.js` 的 `CACHE` **v137 → v138**；桌面页体检 `page_probe` **✓ 通过**。

### 十三、2026-10-09 第十轮：**每日批次链会在第二天"自己消失"** —— monitor 链的自选跨天问题

复核我自己加的 `monitor` 链时发现一个**功能性缺陷**（不是显示问题）：这类链**内容每天全换**，
而自选（`watch`）按代码存在 localStorage、`loadWatch` 只剔"池里没有的"：

- `visibleStocks() = curPreset().stocks ∩ watch`（`dashboard_app.js:388`）⇒ 第二天 `watch ∩ 今日内容` 几乎为空；
- 实测四种场景（用**真 `loadWatch` 源码**跑）：跨天 + 旧自选 ⇒ **只剩交集**（极端情况空白）；
- ⚠ `state.preset` 也是**持久的**（`dsh_preset`）⇒ 用户切到 monitor 链后下次打开仍在这条链上，**必然撞上**。

**修法**：链上盖 `builtAt`（当日构建日），**当日沿用自选、跨天重置为当日默认**（`def:true` 那批就是今天该看的）：

- `tools/pool_monitor.js` 写入时带 `builtAt`；`data/presets.js` 的 `monitor` 链已盖 `20261009`；
- `loadWatch` 加判据（`daily = builtAt && builtAt !== 本机今天` ⇒ 跳过"沿用自选"分支，直接回默认）。

**判据与验证**（`test/test_table_align.js` §⑧，3 项；21 → 24 项；全部从**真源码**抽 `loadWatch` 再跑）：

| 场景 | 期望 | 实测 |
|---|---|---|
| 链是**昨天**构建 + 旧自选 | 重置为当日默认 | **59 只** ✓ |
| 链是**今天**构建 + 自选 9 只 | 尊重用户自选 | **9 只** ✓ |
| 普通链（无 `builtAt`） | 不受影响 | 7 只 ✓ |

**负向验证过**：拿掉跨天判据 ⇒ §⑧ 报失败（23 通过 1 失败）；还原 ⇒ **24 项通过**。
⚠ 改的是壳文件（`dashboard_app.js` / `presets.js`）⇒ `sw.js` 的 `CACHE` **v138 → v139**；`test_presets_integrity` 24 项仍全过。

### 十四、2026-10-09 第十一轮：**表格会整片空白**（段筛选跨链失效）+ 一条**未修**的独立发现

**① 真缺陷（实测真数据根，用户能直接看到）**：我先看到"主表 0 行、空表文案说'无匹配标的（可在自选编辑中添加）'，
而自选里明明有 57 只"。逐层查下去是：
`applyUI()` 从 `dsh_ui_<链>` 恢复 `state.filter` 时**不校验这个段在当前链里是否合法** ——
真数据根里 `storage` 链的持久化带着 `filter:"AI应用/云软件"`（那是 `ai` 链的环节）
⇒ `buildRows()` 过滤后 0 行 ⇒ **表格整片空白**，而空表文案还**误导**用户去自选里加（加也没用）。

**修法**：判据抽成 `ui_core.js` 的 `filterOK`（两个前端脚本共享顶层作用域 ⇒ 不新增登记），
`applyUI` 不合法一律退回"全部"。
**判据与验证**（`test/test_table_align.js` §⑨，2 项；24 → 26 项）：判据函数四组输入 +
`applyUI` **真的调用它**（不接线等于没修）。**负向验证过**：改回旧写法 ⇒ 报 `applyUI 调用=false` 判失败；还原 ⇒ **26 项通过**。

⚠ 排查中我**自己误判过两次**（都记着）：① 先用 `#tbody`/`#tbl` 猜容器、读到 `#wpool` 的空态文案；
② 以为 `tr.seg` 为 0 是缺陷，其实是**排序=charD 时本来就不画分组行**（`SortReg.rowsGrouped` 为 false）。

**② 一条未修的独立发现（记下来交给人裁）**：`ui_core.js:25-26` 与 `mobile_app.js:13-14` 各有一份
`marketOf = code => code.startsWith("6") ? "1." : "0."`（**同一 Bug 家族**，北证被当深市），
而且**活着**：`dashboard_app.js:507`、`mobile_app.js:133/195/961/967/974/1407` 都用它拼东财 `secid`
⇒ 北证标的在这几条取数路径（分时/K线/多日）上会**取空**。
⚠ **为什么不当场修**：本会话已实测过"两个东财接口对北证用的市场号**不同**"（资金流用 `1.`、K线用 `0.`），
而这批调用点跨了两个接口族 ⇒ 必须**逐点验明该用哪个号**再改，否则会把能用的取数改坏（我第 15 轮就差点这么干）。
⇒ 留作下一轮的独立任务，判据是"每一个调用点都按接口实测过前缀"。

### 十五、2026-10-09 第十二轮：**更正上一轮那条结论 —— `marketOf` 不是缺陷**（附两族端点的实测）

上一轮我把 `ui_core.marketOf`（`startsWith("6") ? "1." : "0."`）记成"同族缺陷、北证取空"。
本轮**逐族实测，把它推翻了**（用**混合批次**做对照，这是关键手法）：

| 端点 | 北证用 `0.`（现写法） | 北证用 `1.` |
|---|---|---|
| `push2his` **K线**（`kline/get`） | `0.920627` ⇒ **744 根** ✓ | `1.920627` ⇒ `data:null` |
| `push2` **批量报价**（`ulist.np`，混合批次对照） | `0.002565,0.920627` ⇒ **2 行**（含 920627）✓ | `0.002565,1.920627` ⇒ **1 行**（北证被丢） |
| 服务端 `/api/ulist`（混合批次对照） | 2 行 ✓ | 2 行（该路径会归一化） |

⇒ **北证用 `0.` 是对的，两个族一致；`marketOf`（含 `mobile_app` 那份同值拷贝）都不是缺陷。**
**如果照上一轮那条"发现"去统一成 `1.`，K线的北证取数会变成空** —— 我第 15 轮就差点这么干过一次。

**留下的碑**（`test/test_table_align.js` §⑩，2 项）：① 市场号仍是"沪 `1.`、其余 `0.`"；
② 两族的调用点都在（谁把它们改成 `1.` 就红，**逼他先拿实测说话**）。判据：`node test/test_table_align.js` ⇒ **28 项通过**。

**方法论教训（写下来）**：北证的市场号**不是常量**，只能**按端点实测**；而实测必须用**混合批次**做对照 ——
单只测会分不清"这个号不对"与"这只票没数据"（我第一轮就是单只测、得出过相反结论）。

### 十六、2026-10-09 第十三轮：`monitor` 链**活服务端到端**核对（含着两次我自己差点报错的读数）

用无痕浏览器切到 `monitor` 链实测（走真实入口 `setPreset('monitor')`）：

| 读数 | 实测 |
|---|---|
| 主表行数 / 可见数 | **52 / 52**（一致，无空态文案） |
| 段芯片 | **涨停连板** · **龙虎榜机构**（两个 seg 都在，聚合值也在） |
| 控制台 error | **0** |
| 徽章列数 | 35 |
| `presets.js` 里的链 | **59 条**（涨停连板 27 / 龙虎榜机构 32）· `builtAt=20261009` |

**59 vs 52 的差我追到底是 7 只**（不是缺陷）：`board` 分布 `main 52 / star 5 / bj 2`，
而服务器给这个账号下发的是 **`perm={"star":false,"bj":false}`**（`/api/sync` 实测）
⇒ **52 = 59 − 5(科创板) − 2(北证)**，正是该账号权限下应见的数目。
⚠ 我一度按 `dashboard_app:1054` 的 `star: d.perm.star !== false` 推断"科创板默认可见"，
那是对的（`undefined !== false`）—— 但这个账号**显式设成了 false**，所以两者不矛盾。**查了 API 才定案，没靠推断。**

### 十七、2026-10-09 第十四轮：**第三次自我误判 + 主动回退**（查错键前缀 ⇒ 结论不成立）

上一轮我看到"`localStorage` 里没有 `dsh_watch_monitor` 键"，推断"自选没落盘 ⇒ 用户改动会丢"，
并给它加了一行"无存档时落一次盘"。本轮用**真键前缀**重验，**把它推翻了**：

- `LS` **不是原生 localStorage**，而是 `dashboard_boot.js` 的命名空间包装
  （`ukey(k) = "dsh:" + 用户名 + ":" + k`）⇒ 键的真身是 **`dsh:admin:dsh_watch_monitor`**；
  我上次按 `dsh_` 前缀翻 `localStorage`，**当然找不到**。
- 用真键重验：键**存在**；而且"去掉一只 → 刷新 → 仍是少 1"**实测通过** ⇒ **用户改动确实持久**，前提不成立。
- 那个"落一次盘"的收益论证也不成立（保存的默认值**恒等于**重算的默认值）⇒ **已主动回退**（净 −1 行）。

**记下这条的代价与教训**：我为了它反复压缩行数、过程中还**误删过 `saveWatch` 的函数体**
（被 `render_table` / `mobile_app` 十几处调用）——多花了三四轮。⇒ **"判据要打在对的键前缀上"**
（本仓的前端存储是**命名空间包装**，不能直接翻 `localStorage` 验证），这句话已写进代码注释与本节。

**本轮净产出**：① 正面验证了自选持久与 `monitor` 链两次加载的一致性（都是 ✓）；
② 一次**主动回退**（不合格的改动不留在树上）；③ 把钥匙前缀这个坑记进 roadmap，防下一个人重踩。

---
## 【修复】2026-10-09 · 测试探针每次登录一条 ⇒ 把真人会话挤出上限（`page_probe` 改为复用会话）

**怎么发现的**：服务日志里一行 `[auth] admin 的会话超过上限 20，已踢掉最久未用的 1 条`。查 `data/sessions.json`：

```
会话条数 = 20（每账号上限 MAX_SESSIONS=20）
20 条里 **18 条 ua 为空**、时间戳与我这几个小时的探针完全吻合；只有 2 条是真浏览器
```

`auth_sessions.js` 的设计是"每账号最多 20 条、超出踢**最久未用**的"（防撞库/脚本刷登录把凭证表撑爆）。
于是**探针跑得越勤，真人的浏览器越容易被挤掉线** —— 而本仓对"观测"这件事早有既定做法：
环路的 **`--health-session=auto`**（"不为观测新登录一次"，见 `AGENTS.md` §0c）。

**修法**：`test/page_probe.js` 先读**同一数据根**的 `sessions.json`，取"未过期且最近用过"的那条按 cookie 注入；
读不到/都过期才退回登录。留 `DSH_PROBE_LOGIN=1` 强制走登录（验登录链路时用）。
⚠ 只动**测试工具**，不碰任何生产路径。

**实测（真跑两遍）**：

```
复用已有会话（admin）—— 不为观测新登录一条（会话上限 20/账号）
两次探针后 会话数 = 20（不变）· DSH_PROBE_LOGIN=1 时仍 20（新增 1 条同时踢掉最久未用的 1 条）
```

**守卫**（`test_phase_windows` +1 项 ⇒ **101 项**）：静态断言 `page_probe` 里同时有"读 sessions.json / 复用已有会话 /
`DSH_PROBE_LOGIN` 开关"三处接线（少了任何一处就退回"每跑一次登一条"）。

---

## 【修复·真缺陷】2026-10-09 · **兜底链静默失效**：主源被掐时"降级腾讯"补回 **0 只**

### 怎么抓到的

竞价窗口那一槽触发时（`[09:17:55] 行情快照开始(竞价窗口)`）日志连出两行：

```
[快照] 东财未返回 975 只（0 只已有行）→ 降级腾讯行情…
[快照] 腾讯降级补回 0 只，仍失败 975 只        ← 18 秒就"失败"
```

而**单独探上游**（只读）：东财 `push2`/`push2delay` **ECONNRESET**（133/76ms，连接层立刻复位），
腾讯 `HTTP 200 · 443B · 113ms`、新浪 `HTTP 200 · 205B · 74ms` —— **兜底源是通的**。
再把**生产里那个降级函数**拿出来裸调：**120 只 4.1s 全补回**。⇒ 不是上游的问题，是**这条接线**的问题。

### 根因：交给降级链的是**字符串**，而降级函数要**对象**

```js
// snapshot_core.js（错）
failed.push(...miss.map(x => x.code));       // ← 推入 "603986" 这样的**字符串**
const still = await fetchWithTencentFallback(failed, out, cfg);
// fetchWithTencentFallback 内部：
batch.map(x => mktOf(x.code) + x.code)       // "603986".code === undefined
// ⇒ URL 拼成 https://qt.gtimg.cn/q=undefined,undefined,…  ⇒ 一只都对不上 ⇒ 静默补回 0 只
```

同一处还有 `failed.push(...pending.map(x => x.code))`（三轮后仍失败那条）。危害等级高：
**主源一被掐，"兜底"这条路等于不存在** —— 快照永远 0 只、界面永远停在上一份截面。

### 修法与实测

① 两处改回**对象**（`failed.push(...miss)` / `...pending`，消费方本来就只要 `.code`）；
② 降级函数入口加**形状容错 + 哨兵**：接受字符串（自动归成 `{code}`）、拼出 `undefined` 级空码就大声报，
   不许再无声失败（"主源被掐时唯一的活路"不该靠人看日志才发现）。

```
隔离数据根（DSH_DATA_DIR 指临时目录，绝不碰真 data/）跑真 fetchAll：
  修前：降级补回 0 只    · count=0 · fail=6
  修后：降级补回 6 只    · count=6 · source=eastmoney+tencent · fallbackCount=6 · fail=0
  放大：降级补回 120 只  · count=120 · fail=0
```

### 守卫

`test_snapshot_backoff` **+1 项**：止损时 `_fetchWithFallback` 交给降级链的**每个元素都必须有 `.code`**
（`typeof x === "object"`）—— 直接钉住那个形状契约，而不是"函数还在不在"（旧断言只查了函数名存在，
所以这个缺陷活了很久）。套件 **45 项**。

### 收尾时又抓到两件（都记在这一轮）

**① `isTradingDay` 与 `dayStateOf` 对"今天"给相反答案。** 修完降级链后 `npm run check` 报 N13 真数据红：
`20261009.json` 与日历不一致。查下来 `isTradingDay('20261009') === false` 而
`dayStateOf('2026-10-09') === "trading"` —— 同一模块两条判据矛盾。根因是 `isTradingDay` 用
`BARS_META_LONG.gen`（**今天 00:33，开盘前**）当知识边界 ⇒ "抓过 ⇒ 那天没开市"把**当天**判成非交易日，
而 `dayStateOf` 得**自己再拿 `beyondCal` 校正一遍**才判对。⇒ 把规则收敛到 `isTradingDay` 一处：
**公告过的年份由交易所的穷举休市表定**（列了 ⇒ 休市；没列且工作日 ⇒ 交易日），`dayStateOf` 不再校正。
实测两条判据逐日一致，**31 天存档不一致数 1 → 0**（`2026-10-09/10-08/10-12 ⇒ trading`、`09-25/10-01 ⇒ holiday`、
`2027-01-04 ⇒ unknown`）。

**② 两条"每个交易日盘中必然红"的假阳性**（AGENTS.md ⓖ 点名的那类 ⇒ 会让环路 R3 **回滚真代码**）：

| 断言 | 为什么盘中必然红 | 处置 |
|---|---|---|
| N312「三时钟同解」 | 它传 `meta.last = snap.date` ⇒ 只在**日线已含当日**时同解。盘中快照日 **10-09** vs 日线末日 **10-08**（链 15:05/21:00 才重生）⇒ 次日那支走"合成补一根"必然分叉（实测 lsPool 569 vs 565、lsTurn 11 vs 5）—— 而**同节 N316 正断言"次日会分叉"**，两条自相矛盾 | 加前置条件 `sameDay`；`false` 时如实报"判不了"并**照样登记** |
| N358「同一规则两条管道」 | 重算用今日快照，面板 `leftside_watch.asOf` 还停在昨天（10-08 vs 10-09）⇒ 两条管道读的是**两天的数据**，必然不同数（实测 11 只 vs 25 只） | 加前置条件 `asOf === 快照日`；不同时同样"判不了也登记" |

⚠ 关键点：**判不了也必须登记**（`chk(label, true, 理由)`）—— 否则 `assert_counts` 的运行期项数会掉
（实测 590→588）⇒ 整门红 ⇒ 反而制造更严重的假阳性。改完 `test_badge_clock` **110 项**（108 → 110）。

**判据现状**：`npm run check` **69 条命令 0 红**；页面探针 `✓`、状态灯 `A股 交易中（上午）`。

---

## 【修复·真缺陷】2026-10-09 · 「错误样例」把**上一轮**的错当本轮贴出来

### 判决性证据：修好的兜底链在真实生产路径上被用上了

重启后本地服务的实际日志（**东财被网络层封禁**，腾讯/新浪通）：

```
[快照] ⛔ 东财连续 6 批连接层失败 ⇒ 本轮止损：只发出 6 个请求（旧实现 336 个），冷却 30 分钟
[快照] 腾讯降级补回 975 只                      ← 修好之后：975/975 由腾讯供
[10:07:00] 快照完成 975 只
market_latest.stocks 每行 src = {"tencent": 975}
```

**修复前**同一台机器：`降级补回 0 只` → `快照完成 50 只，失败 925`。⇒ 这条兜底路现在是**唯一在供数**的路，
缺陷若没修，看板会整天空在上一份截面上。

### 缺陷：`market_snapshot_error.json` 只写不删

健康面在**成功**那一轮里仍然多挂一条：

```
[ok]   行情快照 4 分钟前更新
[warn] 历史上出现过抓取全失败（2026-10-09 02:01），当前快照已恢复     ← 分档是对的
[warn] 错误样例：上游冷却中，本轮未发起请求（冷却至 …02:01:57）        ← **那是上一轮的错**
```

读方 `snapshot_health` ③ 的两档判定本身正确（`e.ts > s.ts ⇒ error`、否则"当前已恢复"），
问题在它随后**无条件**贴 `e.diag.lastErrors[0]`；而写入方**只在失败时写、成功时从不删**。
这正是 **N290 只治了一半**：`snapshot_fail.txt` 当年就是"上一轮的清单一直挂着"，
被改成"无条件重写（0 失败 ⇒ 清成 0 字节）"，而错误记录没跟着改。

**修法**（契约与 N290 同一句：**"最近一次"由写入方维持**）：成功路径上 `unlinkSync` 掉它，
失败了照旧写。读方不必再自己判"这条还算不算现状"。

### 守卫

`test_dashboard` **+1 项**（549 项）：`saveResult` 跑「有失败 → 成功」之后，错误记录必须**不在**。
⚠ 时序是关键：本节随后还有一步**零成功**（保护1）会**合法地**把错误文件重新写出来 ⇒
第一版把判据写成"整节跑完文件不在"，**当场红了** —— 判据必须紧跟成功那一步。

---

## 【修复·真缺陷】2026-10-09 · `/api/health` 把「池子逐日增长」读成「历史存档覆盖不足」

### 现象与判据

健康面长期挂着一条 `warn`：

```
[warn] 历史存档 3/19 个**交易日**覆盖不足（多日对比会自动跳过这些日期）
```

而**逐日对拍磁盘**（复刻 `snapshot_health` ⑥ 的判据）结果是 **0/19**：

```
20260916 行 792 有资金流 792 (100%)    ← 当天 792/792 全覆盖
20260917 行 792 · 20260918 行 792      ← 同上
```

### 根因：缺 `coverage` 时把**今天的快照数**当成池子

`server.js` 组 `out.history[]` 时写的是：

```js
const pool = cov.pool || (out.snapshot && out.snapshot.count) || count;
```

而**池子是逐日增长的**（实测 09-16/17/18 是 **792**、09-30 是 **929**、10-09 已 **975**）⇒
`792 < 975 × 0.95` 成立 ⇒ 那三天被 `snapshot_health` 判成"覆盖不足"。**把"池子变大了"读成了"数据缺了"。**

**修法**：池子**只能是当天自己的** —— `cov.pool || count`。实测每个存档都自带 `coverage.pool`
（`792/792`、`917/917`、`929/929`），所以那个回退本来就不需要；没有它时用自己行数
（= 当时抓到的全部，是唯一说得通的池子口径）。

### 守卫

`test_dashboard` **+1 项（550 项）**：静态钉住那句 `pool` **不许引用 `out.snapshot`**。
⚠ 这类"用今天的规模量历史"的误判有个共同形状 —— **拿一个随时间增长的量当分母**；
本次与上一节的"探针把真人会话挤出上限"是同一族（分母/上限不随被量对象变化）。

### 顺带

`node scripts/ws_size.js` 实测工作树 **1167 文件 / 180 MB**（`AGENTS.md` 写 1149/178，已被约束门按 ±12 判违例）
⇒ 按纪律更新说明书里那一句（**唯一实现仍是 `ws_size.js`**，正文只引用它的输出）。

---

## 【修复·真缺陷】2026-10-09 · 东财冷却期「整轮什么都不做」⇒ 快照停摆（**而腾讯是通的**）

### 现象与判据

同一段日志里连着三行，把因果说得很清楚：

```
[ok]    行情快照 10 分钟前更新
[error] 最近一次快照抓取失败（…02:57）：抓取全部失败(0只)，已保留上次有效快照
[warn]  东财限流：本轮快照已止损（未再连打上游，约 6 分钟后重试）
```

日志原文：

```
[10:52:46] 快照完成 975 只                     ← 止损那一刻兜底救回了完整截面
[10:57:26] ⏸ 东财冷却中（至 …）⇒ 本轮跳过，不发任何请求
[10:57:26] ⚠️ 快照失败(0只)                    ← 冷却 15min⇒30min 指数增长 ⇒ 期间**彻底停摆**
```

### 根因：冷却的是**东财**，却被当成"这一轮什么都不做"

`fetchAll` 的冷却闸门写的是**整轮 return**：

```js
if (!cfg.ignoreCooldown && emBackoff.cooling()) { …; return out; }   // count=0
```

⇒ 冷却期内**降级链（腾讯/新浪）也被跳过**。危害是双重的：报价截面**一直陈旧**，
而且每轮"全失败"都会写一条错误记录 ⇒ 健康面 `level=error` 反复上屏。

### 修法与实测

① 闸门判定**移到付费主源之前**（这样 `codes` 保持"付费源没覆盖到的那些"，兜底链拿到的是对的列表）；
② 喂给东财那一批的用 `emCold ? [] : codes` ⇒ **东财一个请求都不发**（纪律不变），
其余流程照走；③ 降级那段的条件补上 `emCold`（否则 `emFailed` 是空的、兜底链还是不会跑 —— 第一版就漏了这步，
套件当场报 `count=0`）。

```
冷却期内跑 fetchAll（注入 get 只拦东财）：
  东财调用 0 次 ✓ · count=37（腾讯补回）· src=eastmoney+tencent
活体验证（重启后那一轮）：东财未返回 975 只 → 腾讯降级补回 975 只 → 快照完成 975 只（3 秒补全）
```

### 守卫

`test_snapshot_backoff` §4 改写成新契约（**45 项**，与改写前同数 ⇒ 断言棘轮不接受减少，
第一版把两条并成一条导致 43→44 被门拒绝，于是拆成 `blocked` 与 `upstream` 两条 —— 反而更细）：
① 冷却期**东财 0 调用**（纪律不变）；② **降级链仍在干**（`count > 0`）；③ `blocked` 与 `upstream` 可读。

---

## 2026-10-09（晚）· 待人工拍板一项：`picks_data.js` 超出体积预算（234742 B / 229376 B，超 5366 B）

**这是当前 `npm run check` 的唯一红**（`test_badge_clock` §11 的 N324 ＋ 被它带红的 `test_data_state_counts` 一项）。

### 实测字节账（`archive/dev-scripts/_probe_pack_account.js`）

| 块 | 字节 | 说明 |
|---|---|---|
| `leftside` | **51772** | turns 30 条(9813) · turnsSelect 30(9826) · pool 20(6296) · poolSelect 20(6340) · rightSide 9(2937) · rightSelect 7(2274) · **stateGates 4926** · **rightNote 7131** |
| `split` | 35574 | defs 12221 · panel 8739 · byRegime 4452 · legacy 3636 |
| `ledger` | 33332 | |
| `promotion` | 25479 | |
| `tracks` | 23923 | |
| 其余 22 块 | 59562 | |

单条 `leftside` 行**约 327 B**：`pos/dev60/ma60/volRatio` **各 18 B**（长浮点未截位）· `seg` 16 · `name` 12 · `barLast` 10（**逐行重复的同一个日期**）· 其余 4–6 B。

### 为什么现在才超

预算 **214 → 224 KB 是 2026 年按用户拍板抬的**（提交 `8522c34`），当时余量 ~7 KB。本次**扩池 975 → 1022 只** ＋ 面板增长 ＋ 左侧策略命中从十几只涨到 **79 只**（`turnsSelect` 42）⇒ 吃掉了余量。

### 我量过的「可去」，但凑不够

- 全包**重复长字符串**约 **1.7 KB**（`walkforwardAll` 那类逐条 protocol 的冗余**早已去掉**，不在了）
- `barLast` 逐行冗余：leftside 约 86 行 × 10 B ≈ **0.9 KB**
- ⇒ 合计约 **2.6 KB，不够 5.4 KB**；且要动 pack 装配（消费者面逐处核）——属**单独一轮**的改造
- `trim` 的截断**是生效的**（turns 30 / pool 20，契约没坏）——我一度以为它没生效，**是错的**

### 需要你选一条（我不擅自动预算，也不在数据产物上再试错）

1. **我按实测做一次专业瘦身**（动 pack 装配：浮点截位 / 逐行冗余消除 / 逐字段核消费者），单独一轮，判据是回到 224 KiB 内且那两套全绿；**或**
2. **你批准按实测体积抬预算**（例如 234 KiB，附上面这张账），两处同步改（`test_picks.js` §11 与 `test_badge_clock.js` §11）——按仓库规矩「额度上调一律与实测体积绑定」。

> ⚠ 顺带更正今晚一处口径错误：`picks_data.js` 我一度按**字符数**（186166）读成「在预算内」，实际**字节数 234742**（中文 UTF-8 占 3 字节）。判据必须用 `fs.statSync().size` / `Buffer.byteLength`，**不是 `.length`**。

### 已办（用户选①：专业瘦身）—— `Select` 块不再重复整行

**做法**：前端为「精选模式」要一份 `turnsSelect`/`poolSelect` 行源，而它与主清单**不是子集**（各多 11 / 5 行）、
却把重叠部分**逐字节复本**又发了一遍。改成：

- 主清单发**并集**（主前 N ∪ 精选前 N 里多出来的），并**必须截断**（第一版漏了截断 ⇒ 体积反而涨到 396888 B，当场被预算门抓住）；
- `*Select` 只发**码集**（几十个字符串）；`rightSelect` **不发**（前端按既有规则现算：质量 A/B + 成交额≥2 亿）；
- 前端 `picks_side_view.js` 的 `pkSelRows` **新旧包都读**（码集 → 从并集按码取；整行 → 直接用）。

**实测**：`234742 B → 221929 B`（**省 12813 B**，余量 7447 B）；`turns 41`（30+11）· `pool 25`（20+5）· 精选码全在并集里。
判据：`node test/test_badge_clock.js`（N324 那条）＋ `npm run check` ⇒ **全绿**。

**同轮顺手修掉三处被这次改动/既有定时炸弹暴露的问题**：

1. **`test_dashboard` 两条旧契约断言**：`rightSelect` 不再下发（改判 `undefined` + `rightSelectTotal` 仍可读）；
   "主清单长度 = 上限"改成"长度在 `[上限, 上限+精选前 N]` 内、上限核 `*Shown`"。
2. **`monitor` 链没在 `SEG_TIER` 登记**（`test_presets_integrity` §② 报"整链未登记"）：按 `broker`/`drug` 先例记
   `{ "涨停连板": null, "龙虎榜机构": null }`（**有意不分层**——它是按当日异动抓进来的名单，不是产业链）。
   ⚠ 根因是 `tools/pool_monitor.js` **只写 `PRESETS`、不写 `SEG_TIER`** ⇒ 每次重跑都把它抹掉；已给生成器补上（幂等）。
3. **`test_alerts_side` §4f 的「定时炸弹」夹具**：数据日写死 `2026-10-08`，而验收工具不传 `--now` ⇒ 取**系统时钟**，
   `pushItems` 的 `deadline && panelDate < today` 一过零点就必红（实测报 `[warn] 侧别信号没有生成（留痕停在 2026-10-08 < 今天 2026-10-09）`）。
   改成**随机器今天**（`tz.ymdLocal(new Date())`）⇒ 自包含。⚠ **工具的判据没错**（留痕真停在昨天时那条 warn 应当报）—— 是夹具缺了 `leftside_watch.json`、又不随日期走。
   ★ 这条**用 `git stash` 验过**：stash 掉本轮全部改动后它**照样红** ⇒ 既有缺陷，不是本轮引入。

### 收尾（同日晚）：`--flow-gap` 补写完成

- **时机**：17:58 跑（**>15:59** ⇒ 当天不再有快照写档，补进去的留得住 —— 这正是本轮前几节钉进 `test_table_align` §⑥ 的那条顺序约束）。
- **实测**：`data/history/20261009.json` 缺 `mainFlow` **28 → 0**（补 28 条、失败 16 条）；环路诊断 **blocker 1 → 0**（总条数 8 → 7）。
- ⚠ **`flowSources` 仍是补写前那份**（`{"eastmoney":944,"sina":50,"none":28}`）—— 它是**生成本身**算的、补写只改逐行 `mainFlow`，
  两者会不一致（已知口径，细则见 `docs/deploy.md` 的资金流告警块；**读逐行 `mainFlowSrc` 才是对的**）。

### 一条留给下一轮的观察（不再动手）

`picks_log.json` 的 **77 天全是 `bf=true`**（回填路径），末行 `dayIdx=639` = `n-1` ⇒ 回填**是跑到最新一根日线**的、
**选股内容就是当天的**（`n=640` 根）；缺的只是 `bf` 标记与 `snapTs`（所以 `snapFreshness` 对这份产物**判不了陈旧**、
`test_ai` 那两条端到端只能登记不判）。
⇒ **不是数据错**；若要让它带上 `snapTs`，得让收盘链的 `picks` 步在**当日回填行存在时也重跑一次**（现在 `refresh` 的
`already` 守卫见到当天行就跳过）。改它会动到"当日选股 + 留痕"的写入路径，**必须单独一轮并带负向用例**，本轮不动。

### 已办（下一轮就动手了）：`picks` 步"当日只有回填行时必须重跑"

**改法**（`src/core/picks_build.js` 的 `refresh`）：把"当天已写入"的判据从**看日期**改成**看那行的 `bf`** ——
`prev && prev.bf !== true` 才跳过。配套语义已经在 `picks_log.mergeDays:36`（实盘 `bf:false` 不被回填 `bf:true` 覆盖），
所以重跑后实盘行会**胜出**，不需要额外的合并逻辑。

**实测（真跑一次 `refresh`）**：

| | 改前 | 改后 |
|---|---|---|
| 日志末行 | `bf=true · snapTs=""` | **`bf=false · snapTs="2026-10-09T07:09:32.241Z"`** |
| `payload.snapshot` | `usedSnapTs:null · note:"产物未携带 snapTs（无法判定是否陈旧）"` | **`usedSnapTs=latestSnapTs · stale:false · note:"产物快照与磁盘快照一致"`** |
| 幂等 | —— | 实盘行已存在 ⇒ `saved:false · "当天已写入（20261009）"`（**不许每次重跑都重写**）|
| 包体积 | 221929 B | 221923 B（仍在 224 KiB 内）|

**连带处理**：重跑后包的实盘名单与**更早生成的** `night_data.js`（明日作战单，由 22:00 / 06:00–09:15 定时器生成、
**不在收盘链**）不再一致 ⇒ `test_badge_clock` N312 红 3 项。按纪律**用既有生成器**重算：
`night_core.refresh(DATA, {force:true})` ⇒ `day=20261009`、short 10 只 ⇒ 三套全绿。
⚠ 22:00 的夜窗会**再算一次**（那时外部层更完整），这次重算只是把时间错位补齐。
判据：`test_ai` / `test_dashboard` / `test_badge_clock` 全 exit 0 ＋ `npm run check` **exit 0、顶层 ✗ 行 0**。

### 补上守卫（★ 这一轮踩了三个坑，都记下来）

把"当日只有回填行(bf:true) ⇒ 必须重跑"钉成守卫时，连着踩了三个坑：

1. **断言放进了 `--server` 分支** ⇒ 默认运行根本不执行（`test_ai` 计数仍是 88，**没变**才发现）；
2. 发现后放进 `finish()` **之后** ⇒ 它内部 `process.exit`，**永远到不了**；
3. 真正原因：`test_ai` 里 `if (si < 0) { finish(); return; }` 在**早退** —— 断言必须在它**之前**；且路径变量名是 `DIR` 不是 `ROOT`。

最终落地：**`test_ai` 加 2 行静态判据**（`/prev\.bf !== true/` 必须在、`/const already = \(log\.days/` 必须不在），
判据值里带出被改的那一行原文（`test_ai` **88 → 89 项**，可自证它真的跑了）。

⚠ **行为级守卫（临时目录 + 回填行，实测 `saved:true` / 实盘行 `saved:false`）我写好了又撤掉** ——
`test_dashboard` 是热点文件、只剩 5 行容差，而那段最少 16 行 ⇒ 按它自己的规矩（"只许拆分、不许加长"）不硬塞。
**留作下一轮的活**：把它放进 `test_ai` 或新建套件（并登记四处）。静态那条已能抓住"把判据改回看日期"这个回归。

### 已办：行为级守卫落进**新套件** `test/test_picks_bfguard.js`（3 项）

按上一轮记的活做掉了。**为什么不塞进已有的热点文件**：`test_dashboard` 只剩 5 行容差、那段最少 16 行，
而所有套件的余量都在 0–5 行 ⇒ 按"热点文件只许拆分、不许加长"的规矩新建套件更干净。

**判据（3 项，实测全过）**：① 当日只有回填行(`bf:true`) ⇒ `refresh` **必须重跑**（`saved:true`）；
② 重跑后那行变成**实盘版**（`bf` 不再为 true）；③ **负向**：已有实盘行 ⇒ 照旧跳过（`saved:false`，"不许每次调用都重写"）。

**夹具（实测够用）**：临时数据根 + **4 个文件**（`presets.js` / `market_latest.json` / `daily_bars.js` / `picks_data.js`）
—— 不碰生产、无网络、< 1s。

**四处登记都做了**：`package.json` 的 `check` 与 `test:all`（命令数 **70 → 71**）、`deploy/ci.sh`（第 158 行）、
`scripts/constraints_baseline.json`（断言站点 **74 → 75** 个文件）。判据：`npm run check` ⇒ **exit 0、顶层 ✗ 行 0**。

---

### 2026-10-09 晚·生产发布暴露并修掉：`-x 'data/*'` 一刀切把**入版本的 data/ 文件**也挡在门外

**缺陷（本次发布实测）**：`docs/上线发布清单.md` 的解压命令是 `unzip … -x 'data/*'`
（2026-10-04 为防"拿开发副本盖掉生产账本/日线历史"而加）。但它**一刀切** ⇒ 把 `tools/pack_deploy.js` 里
明确登记为"**看着像数据、实为共享逻辑模块**"的 `data/presets.js` / `data/us_data.js` / `data/futures_data.js`
（**入版本**＝源码真相源、链**不会**生成）也挡了。实测后果：生产 `data/presets.js` 停在 **10-04**（153643 B）、
**没有 monitor 链**，本次只能手工 scp 补一个文件。

**正确边界（本次量出来的）**：看**是否入版本**（`git ls-files`）——

| 类别 | 例子 | 该不该解出来 |
|---|---|---|
| **入版本** = 源码真相源 | `presets.js` · `us_data.js` · `futures_data.js` | **必须显式放行**（生产那份常比开发机旧，且链不生成） |
| 非入版本 = 生成物 | `daily_bars.js` · `cyq_data.js` · `picks_data.js` · 四个存档目录 | **一律排除**（生产那份常比开发机**新**：实测 `picks_data.js` 生产 225132 B > 本机 221923 B ⇒ 盖过去就是数据回退） |

**改了三处**：
1. `tools/pack_deploy.js` 第 5 条门改成**双向**守：命令缺 `-x 'data/*'` ⇒ 报错；**缺第 ② 条**（单独解入版本文件）⇒ 报错；
   第 ② 条里混入**非入版本**的 data/ 路径 ⇒ 也报错（防有人顺手放行生成物）。新增 `isTracked()`（`git ls-files --error-unmatch`）当判据。
   ⚠ **只认非注释行**：清单开头那段给人看的示例（`#` 开头）如果算进来，"删掉真命令"会被注释掩盖（我第一版就踩了）。
2. `docs/上线发布清单.md` 的解压改成**两条命令**（详见下表的实测依据），并写清为什么。
3. 包内路径复核：`unzip -l` 里确为 `data/presets.js`（**无前导 `./`**）⇒ 清单命令能真正解出文件。

**关键实测（在生产机上用真 `unzip` 6.00 跑的，**推翻了我中途的两个错误结论**）**：

| 写法 | `./data/` 下解出 | 结论 |
|---|---|---|
| `-x 'data/*'`（原写法） | **0** | ✅ **它本来就连子目录一起排除** —— 我一度以为它漏子目录，**是错的**（那次是 `find` 模式太宽、把 `data_root.js`/`src/*/data/*` 也数进去了） |
| `-x 'data/**'` | 0 | 等价安全（没必要改） |
| 单列那 3 个文件（**单独一条命令**） | **3** | ✅ 这才是能解出它们的形式 |
| `-x 'data/**'` **再接**那 3 个文件（同一条命令） | **0** | ❌ **`-x` 优先于 list**（该机 unzip 无 `-i`）：例外写法**一个都解不出来**，还报 `excluded filename not matched` |

⇒ 硬约束是「**`-x` 优先于 list**」，所以**一个命令做不到"排除 data + 放行例外"，必须两条命令**。
（我中途写过"`-x` 之后列出的路径是例外、覆盖前面的通配" —— 那句是**错的**，已按实测改掉。）

**判据**：`node tools/pack_deploy.js --check` ⇒ exit 0，提示「解压命令都带 `-x 'data/*'` ＋ 显式放行 3 个入版本 data/ 文件」。
**负向验证**（`archive/dev-scripts/_verify_packgate.js`）：去掉显式放行 ⇒ exit 1 且首条 ✗ 点名「**没有显式放行**」；
还原 ⇒ exit 0、**清单逐字节还原干净**。`npm run check` ⇒ **exit 0、顶层 ✗ 行 0**
（`test_dashboard.js:290` 本来就真跑 `pack_deploy --check` ⇒ 新门自动被全门覆盖）。

---

### 2026-10-09 晚·用户拍板：`ws-size` claim 口径**不含 `dist/`**（门禁别再变噪音）

**问题**：`AGENTS.md` 头条那组"工作树多大/多少文件"由 `scripts/ws_size.js` 量、被 `constraints.js` 的
`ws-size`/`ws-code-mb` 两条 claim 按带宽盯着。但它把 **`dist/`（打包产物）**也算进去了 ⇒
**每次重建部署包这组数就跳**：本次会话为它改了 **3 次** AGENTS.md 数字（185→194→176），
而这跟"仓库是不是变臃肿"**毫无关系** —— 典型的"门禁变噪音"，长期后果是**人会习惯性地刷数字而不是看数**。

**改法（两处，都很小）**：
1. `scripts/ws_size.js`：`dist` 从 `NOISE`（算作"非源码体积"）挪进 `SKIP`（**根本不量它**，与 `.git`/`node_modules` 同理）。
2. `AGENTS.md` 头条：数字改为实测 **1296 文件 / 176 MB**，并加一句"`dist/` 起不计入（用户拍板）"。

**实测对照**：含 dist = 1296 文件 / **194.12 MB**；不含 = 1296 文件 / **176.14 MB**
（`dist/` 内只有 **3** 个文件 —— 包 `≈14.7MB` + `.sha256` + `.pack_info.txt`）。
⇒ **文件数只差 3，关键是这 3 个文件的体积随打包跳动。**

**保留了什么**：claim 仍能抓"量级跑偏 / 口径被悄悄换掉"（例如把 `backups/` 排除会让占比从 93% 掉到 3%）——
那正是它设计要抓的；它**不再**抓"今天打包了没"。

**判据**：`node scripts/ws_size.js` ⇒ 1296 / 176.14 MB，且**列表里不再出现 `dist/`**；
`node scripts/constraints.js --check` ⇒ ✓ 通过（文档数字 18 条）；`npm run lint` ⇒ 6 条规则全过；
`npm run check` ⇒ **exit 0、顶层 ✗ 行 0**。

⚠ **本轮我踩的两个坑（都记下来，别重演）**：
1. **加字没先减字**：按纪律往 `AGENTS.md` 加了 4 行说明 ⇒ 越过 65200 字节预算，**DSH 把注入副本静默截断**
   （末尾「§6 文档纪律」整节读不到）。修法就是它自己写的那句"**加字必须先减字**"。
2. **改数字时顺手改坏了 claim 的括号**：我在 `（**不含** \`.git\` / \`node_modules\`）` 里插了 `dist/`
   ⇒ claim 正则**匹配不到**（门报"删掉句子不算过门"）。**claim 正则是判据，不是可随意改写的文案** ——
   要动口径就动 `expect()`/`tol` 与文档**一起**，别只改文档那边。

---
