/* =============================================================================
 * loop_obs_facts.js — 观测段（`loop_observe.observe()`）的**机器面投影**（唯一实现）
 *
 * 为什么单列一个模块：这段逻辑本来想直接放进 `loop_diag.js`（"诊断的输入"名义上归它），
 *   但实测 `loop_diag.js` **也是热点文件**：lint 基线 **378** + 容差 5 ⇒ 加 33 行当场被判
 *   `✗ src/core/loop_diag.js 从 378 行涨到 408 行（+ 30 > 容差 5）：热点文件只许拆分、不许加长`。
 *   棘轮的设计意图就是"真需要更长就**拆分**"（本仓已按这条拆过三次套件），所以照办。
 *   顺带也符合 lint 的层依赖方向：`loop_observe` 产观测、本模块**只做投影**、`loop_core` 用它。
 *
 * ★ N96（2026-09-28）：人看那一行「观测：存档 N 天（a → b，资金流缺口 k 天）· 产物 M 步 · 健康 …」
 *   此前**一个字都没进** `--json` / 台账。实测把整份 `--once --dry --json` 当字符串搜
 *   `dates`/`trading`/`nonTrade`/`gaps`/`products`/`thresholds` **全部 0 命中** ——
 *   只读机器面的 agent 知道"有哪些问题"（`issueDetail`），却**看不到诊断的输入**（存档到哪天、
 *   缺哪几天、产物几天没动、阈值是多少）⇒ 既不能复核规则为什么命中，也不能把"我看的是什么数据"
 *   写进后续轮次的理由。证据包里那几行数据面事实**只供人读、没有任何机器消费者**。
 *
 * ⚠ 这里是**投影**、不是另写一份判定：每个数都原样取自 `loop_observe.observe()` 的唯一实现；
 *   唯一的"加工"是两处**限量**（为了让每一轮记录不膨胀 —— 实测见下），没有第二份口径。
 * ==========================================================================*/
"use strict";

/** 观测 → 机器面事实（纯函数：只读输入、不改它，便于单测边界）。
 *  实测体量（2026-09-28 真数据根 / 空数据根）：全量 `observe()` 是 **7458B / 687B**，
 *  本投影是 **944B / 1934B** ⇒ 每轮记录只多约 1.9KB（台账 200 轮上限 ⇒ 最多多 ~0.4MB）。
 *  ⚠ 上面那组数是**当时**的（存档逐日增长 ⇒ 全量长得更快）：2026-09-30 复测本投影 **3764B** / 全量 **14841B**（≈1/4，见 §N281 的体积判据）。
 *  ★ N281：**加字段前先问"规则/证据包读不读它"** —— 「投影吃掉诊断输入」这一同类已出现四次（N96 建投影 → N275 `products.newestKey`
 *   → N280 `waits[].topic` → N281 的 `coverage.beyond`/`latest.flowSources`/`products.live`/`items[].live`）；
 *   判据：`test_loop_cleanup.js` §7 的 N281 三条（含"只缺一格也必须红"的负向）+ `test_loop_docs.js` §7 的逐层形状对拍。
 *  @param {object} obs   `loop_observe.observe()` 的产物
 *  @param {Array}  steps `close_chain` 的步骤表（**只取长度**；缺省 0）
 *  @returns {object} 只含可核事实的扁平结构（键名即契约，见 docs/LoopEngineering方案.md §七） */
function obsFacts(obs, steps) {
  const o = obs || {}, h = o.history || {}, f = o.flow || {}, fl = o.flowLatest || null, lv = o.live || {}, cv = h.coverage || {};
  return {
    at: o.at || null, recentDays: o.recentDays == null ? null : o.recentDays,
    history: { dates: h.dates || 0, first: h.first || null, last: h.last || null, scanned: h.scanned || 0,
      coverage: { days: cv.days || 0, trading: cv.trading || 0, covered: cv.covered || 0, nonTrade: cv.nonTrade || 0, beyond: cv.beyond || 0, missing: cv.missing || [] } },   /* ★ N281：`beyond`（在日历知识边界**之外**、判定**判不了**的天数）—— 证据包 §一 与 `flow.archive-missing` 都印它，投影此前只留 `missing` ⇒ 只读机器面的人看不到"有天判不了" */
    flow: { dates: (f.dates || []).length, scanned: f.scanned || 0, maxRows: f.maxRows || 0, gaps: (f.gaps || []).length,
      errors: (f.errors || []).length,
      /* ⚠ 只留**有缺口**的天：`flow.days` 在真数据根上是 19 条 ≈**5137B**（一行含 coverage/flowSources 等
       *   十来格）⇒ 整段进台账会把每轮记录顶大一倍。缺口天才是下游要复核的那部分。 */
      daysWithGaps: (f.days || []).filter(d => (d.missing || 0) > 0)
        .map(d => ({ date: d.date, rows: d.rows, missing: d.missing, carried: d.carried, nonTrade: !!d.nonTrade, calSrc: d.calSrc || null })),
      gapDates: (f.gaps || []).map(g => g.date), errorDates: (f.errors || []).map(e => e.date) },
    latest: fl ? { date: fl.date, rows: fl.rows, missing: fl.missing, carried: fl.carried, carriedCrossDay: fl.carriedCrossDay == null ? null : fl.carriedCrossDay, carriedFrom: fl.carriedFrom || {}, src: fl.src || {}, flowSources: fl.flowSources || null, nonTrade: !!fl.nonTrade, calSrc: fl.calSrc || null } : null,   /* ★ N249：搬移**看来源日**（同日继承 vs 跨日）；★ N250：`src` = **逐行**口径分布（文件级的 `flowSources` 可能与它矛盾，见 `flowSourceTruth`）；★ N281：`flowSources` **也要发** —— N250 的纪律是「两侧都印、并点名以逐行源为准」，只发一侧等于让只读机器面的人看不到那个矛盾（实测真数据：逐行 `eastmoney:929` vs 文件级 `none:929`） */
    products: { steps: Array.isArray(steps) ? steps.length : 0,
      /* ⚠ 每条只留 `key/label/ageDays/lagDays/newest/oldestKey`（★ N234 加 `oldestKey`：`ageDays` 现在取最旧那个产物，必须能点名是哪一个）：`products`（文件名清单）是**步骤表**里的静态内容、
       *   `missing` 下面已有整段 —— 实测逐条全发 **2676B**（13 步），只留这几格降到 **1277B**。
       *   ★ N260 有意**没有**把每步的 `missing` 加进来：`test_loop_cleanup.js` §N96 正**禁**这一格（体积政策），
       *   而「哪一步缺了哪一半」在台账里由 `issues[].evidence` 照实点名（N95/N107 契约）⇒ 机器面并不缺这条事实。 */
      items: ((o.products && o.products.items) || []).map(it => { const f = it.fresh; return { key: it.key, label: it.label, ageDays: it.ageDays == null ? null : it.ageDays, tradingAgeDays: (f && f.tradingAgeDays != null) ? f.tradingAgeDays : null, freshHoliday: !!(f && f.freshHoliday), lagDays: it.lagDays == null ? null : it.lagDays, newest: it.newest || null, oldestKey: it.oldestKey || null, live: !!it.live }; }),   /* ★ N281：`live`（运行期状态步骤）也要逐条带 —— `liveNote()` 的结论（"产物由长驻服务随时追加 ⇒ ageDays 不代表链跑过它"）是**按步骤**给的，投影漏了它，读的人会把 `alerts` 的年龄当掉队 · ★ 2026-10-08：`tradingAgeDays`/`freshHoliday`（判据改按交易日、长假不白报）也要逐条带，否则只读机器面的人看不出"为什么这次没报 stale" */
      missing: (o.products && o.products.missing) || [], notFile: (o.products && o.products.notFile) || [], stale: (o.products && o.products.stale) || [], lagging: (o.products && o.products.lagging) || [],
      /* ★ N275：**`lagging` 必须带上它的参照** —— 只发"哪几步落后"而不发"相对谁落后"，机器面上那句话**没法解读**
       *   （实测真台账第 31–36 轮：`products.lagging` 有 6–7 步，而 `newestKey` 不在投影里 ⇒ 读的人不知道比的是谁）。
       *   `laggingPending` 同理（★ N267 起：落后里**窗口还没开**的那些不是掉队）—— 一格数组、≤13 个键，不违 §N96 的体积政策。 */
      newestKey: (o.products && o.products.newestKey) || null, laggingPending: (o.products && o.products.laggingPending) || [], live: (o.products && o.products.live) || [] },   /* ★ N259：`notFile` = **非普通文件**的产物名（真根 `data/sentiment/` 是合法目录产物 ⇒ 只登记，不改"存在/缺失"判据） */   /* ★ N281：`live` = **运行期状态步骤**（产物由长驻服务随时追加：真根 `alerts`）—— `chain.step-lag` 的参照点**已排除**它们，投影漏了这格 ⇒ 只读机器面的人没法复核「已排除 N 个」到底排除了谁 */
    live: { marketLatest: (lv.marketLatest && { ageSec: lv.marketLatest.ageSec, size: lv.marketLatest.size, notFile: !!lv.marketLatest.notFile }) || null,
      snapshotFail: (lv.snapshotFail && { count: lv.snapshotFail.count == null ? null : lv.snapshotFail.count }) || null },   /* ★ N259：`notFile` = 名字在但那不是文件；`snapshotFail.count` 为 `null` = **读不到**（不是 0 条） */
    health: o.health ? { level: o.health.level, headline: o.health.headline || null } : null,
    /* ★ N199：跑着的服务是不是旧代码（`server_started.json` 的启动时间 vs 源码 mtime） */
    server: o.server ? { started: !!o.server.started, at: o.server.at || null, pid: o.server.pid || null, port: o.server.port || null,
      alive: o.server.alive === undefined ? null : o.server.alive,   /* ★ N201：服务其实还活着吗（pid 探活） */
      codeFiles: o.server.codeFiles || 0, newer: o.server.newer || 0, newestMs: o.server.newestMs || null, newest: o.server.newest || null, newerList: Array.isArray(o.server.newerList) ? o.server.newerList : [], dirsUnreadable: o.server.dirsUnreadable || 0, filesUnreadable: o.server.filesUnreadable || 0, stale: !!o.server.stale } : null,   /* ★ N233：`newest` = 最新那个源码文件的路径（"1 个文件比它新"要能点名）；★ N242：`newerList` = **全部**（最多 5 个，新→旧）；★ N257：`*Unreadable` = 被静默跳过的目录/文件数（>0 ⇒ `stale:false` **不是结论**） */
    thresholds: o.thresholds || null
  };
}

module.exports = { obsFacts };
