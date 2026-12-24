/* =============================================================================
 * loop_diag_rules.js — `loop_diag` 的**规则表**（只搬不改；2026-09-30，N236）
 *
 * 为什么单列：`loop_diag.js` 贴死 `lint.js` 的文件长度棘轮（基线 378 + 容差 5 = **383**，实测就是 383 ⇒ **零余量**），
 *   而**规则表是这套东西最常改的地方**（N211/N213/N214/N215/N233/N234 都在改它的判据或措辞，每次都得把改动折进已有行里）。
 *   按本仓纪律（热点文件只许拆分、不许加长）把**整张表**搬出来 ⇒ 规则文案的改动有了空间；`loop_diag.js` 只剩装配面。
 *
 * ⚠ 拆分纪律：**只搬不改** —— 规则文本逐字节照搬。判据：拆分前后把 `RULES` 的可观测面
 *   （id/focus/level/when/title/evidence/actions 在同一个固定合成 obs 上取值）做 sha1 ⇒ 两边都是 `435c16482c7981f8`。
 *   `loop_diag.js` 用 `require` 回来**再导出** ⇒ `DG.RULES` 的所有调用点（`diagnose` / 各套件 / `test_loop_docs` §2 与 §N201）一行都不用改。
 * ==========================================================================*/
"use strict";
/* ★ N122：规则用的叶子小工具的唯一实现在 `loop_diag_conds.js`（这里只 require 回来用）。 */
const { pct, fmtList, recently, recentGaps, broadGap, recentBroad, isNonTrade, flowCarriedCase, flowCarriedSameDayOnly, flowSourceTruth, partialProducts, liveNote, freshNote, lagPending, restartHint, snapBlockedNote, nightPlanNote, healthLinkNote, flowCarriedTitleNote, flowCarriedEvidenceTail, oldGaps, oldBroad, missingOldTitle, missingOldEvidence, stepOf, stepLabel } = require("./loop_diag_conds.js");
/* ★ 2026-10-08：产物新鲜度的**日历感知**判据 —— 判据侧只读它的 `ageFor`（`tradingAgeDays` 优先，缺了退回墙上时钟）。 */
const CF = require("./loop_cal_fresh.js");
/* ★ N115：探活结果的**唯一文案源**在 `loop_health.js`。 */
const { healthProbeText } = require("./loop_health.js");
/* ★ N131：动作面（明细 → 白名单动作 id 的翻译）在 `loop_diag_actions.js`。 */
const { healthActions, gateActions } = require("./loop_diag_actions.js");
/* ★ N269：**最近一次链跑的结果**（`close_chain` 现在把它落盘给环路读）—— 此前链的 SKIP/error 只打到服务端 stdout、环路看不到。 */
const CL = require("./chain_run_log.js"); const CFW = require("./loop_chainfill_window.js"); /* ★ WS3：chainfill 盘后抑制的判据唯一实现（窗口外/非交易日单跑注定 L3 红⇒回滚数据产物，第 23 轮实测） */
/** ★ N295：**"环路自己该跑的那天没跑"** 的判据 —— **唯一实现**仍是 `loop_ledger.staleTradingItem()`（与 `--status` 同一份口径），
 *  这里只把三样输入接起来：日历（`dctx.tradingDates` / `dctx.calendarLast`，由 `scripts/loop.js` 用 `trading_days` 读、`loop_core` 放进 dctx）、
 *  台账最近一轮的 `at`（`dctx.ledger.rounds`）、时钟（`obs.now`，**可注入** ⇒ 判据不依赖真钟）。判不了就返回 null ⇒ 规则不报（N12/N73）。 */
function staleTrading(o, c) {
  try {
    const L = require("./loop_ledger.js"), rs = (c && c.ledger && c.ledger.rounds) || [];
    return L.staleTradingItem((c && c.tradingDates) || null, c && c.calendarLast, (rs[rs.length - 1] || {}).at, o && o.now);
  } catch (e) { return null; }
}
/** ★ N269：这些步骤在**最近一次链跑**里各是什么结果。链的三条规则此前只能写「是 SKIP 还是跑了没落盘，循环看不到」，
 *  现在读得到就说出来；**读不到（没记录 / 判不了）也照实说** —— 「没有记录」**不许**当成「没跑过」。最多点 3 个，其余报数。
 *  ★ N270：**`changed` 也要印**（记录里有、上一版却没读）：`ok` 而产物**一个都没动** = **跑了没落盘**，
 *  与 `ok` 且产物动了（那次真成功了）、`error`（真报错）、`skipped`（没轮到它）是**四种不同的事**，不许都印成一句 status。 */
function lastRunNote(obs, keys) {
  const ks = (keys || []).filter(Boolean);
  if (!ks.length) return "";
  const rl = CL.read((obs && obs.dir) || "");
  if (rl.error) return "（⚠ 最近一次链跑的结果**读不到**（" + rl.error + "）⇒ 「是 SKIP 还是跑了没落盘」**仍然判不了**）";
  if (!rl.exists) return "（⚠ 最近一次链跑的记录**不存在** ⇒ 这**不是**「没跑过」的判据，是**没有记录**：先真跑一次 `node src/server/close_chain.js --only=" + ks[0] + "` 再看）";
  const hit = ks.map(k => ({ k: k, s: CL.stepOf(rl, k) })).filter(x => x.s), miss = ks.filter(k => !CL.stepOf(rl, k));
  if (!hit.length) return "（最近一次链跑（" + (rl.at || "?") + "）的结果里**没有这些步骤** ⇒ 那一次没轮到它们）";
  const fmt = (x) => {
    const s = x.s, ch = s.changed || [];
    if (s.status === "error") return x.k + "=**error**（" + (s.detail || "没记原因") + "）";
    if (s.status === "ok" && !ch.length) return x.k + "=ok 但**产物一个都没动** ⇒ 这一次是**跑了没落盘**";
    if (s.status === "ok") return x.k + "=ok（产物动了：" + ch.join("、") + "）";
    return x.k + (s.status === "skipped" ? "=skipped" : "=" + (s.status || "?")) + (s.detail ? "（" + s.detail + "）" : "");
  };
  return "（最近一次链跑 " + (rl.at || "?") + "：" + hit.slice(0, 3).map(fmt).join(" · ") +
    (hit.length > 3 ? " · …另有 " + (hit.length - 3) + " 步" : "") + (miss.length ? " · 另有 " + miss.length + " 步不在那次结果里" : "") + "）";
}

/** ★ N241：一步的**两个端点**（最旧 / 最新成员的名字与各多少天）—— 纯函数，只用 obs 里已有的
 *  `items[].products[].{name,mtime}` 与 `obs.now`（**不新增任何观测字段**；`products` 为空/坏值 ⇒ `null`）。
 *  为什么需要它：N234 只把**最旧**那个点名（`ageDays` 取 min），于是"**这一步跑了一半**"——同一个步骤里
 *  有产物还在动、有产物停住了——仍然看不见。实测（2026-09-30，真数据根）：`picks` 的
 *  `picks_data.js` **3.1** 天、`picks_log.json` **1.5** 天 ⇒ 上一次跑**日志写了、包没落盘**（差 1.6 天），
 *  而证据里只有一句「最旧：picks_data.js」⇒ 读的人分不清"整步没跑"与"跑了一半"（我上一轮就分错了）。 */
function stepEnds(it, obs) {
  const ps = (((it || {}).products) || []).filter(x => x && x.mtime != null);
  if (!ps.length) return null;
  const now = Number(obs && obs.now) || Date.now(), r1 = (v) => Math.round(v * 10) / 10;
  const o = ps.reduce((m, x) => (x.mtime < m.mtime ? x : m)), n = ps.reduce((m, x) => (x.mtime > m.mtime ? x : m));
  const od = r1((now - o.mtime) / 86400000), nd = r1((now - n.mtime) / 86400000);
  return { oldest: o.name, oldestDays: od, newest: n.name, newestDays: nd, spread: r1(od - nd) };
}
/** ★ N241：两个端点的**可读证据片段**（`products` 拿不到 ⇒ `""`，绝不猜）。`spread ≥ 1` 天才说「跑了一半」：
 *  "不同天写"是**事实**，而"跑了一半"是它唯一说得通的解释（同一步的产物本该在同一次运行里一起落盘）。 */
function stepEndsText(it, obs) {
  const e = stepEnds(it, obs);
  if (!e) return "";
  return "（最旧：" + e.oldest + " " + e.oldestDays + " 天 · 最新：" + e.newest + " " + e.newestDays + " 天" +
    (e.spread >= 1 ? " ⇒ **这一步跑了一半**：两件**不同天**写的 ⇒ 查该步的**落盘/导出**那一段，不是「整步没跑」" : "") + "）";
}

/** ★ 2026-12-10：收盘后（本地 ≥15:05）—— 同日继承不再是"当时唯一已知值"，必须换成当日终稿。
 *  时钟取 `obs.now`（与其它规则同源、可注入 ⇒ 判据不依赖真钟）。 */
function afterClose(obs) { const d = new Date(Number(obs && obs.now) || Date.now()); return d.getHours() * 60 + d.getMinutes() >= 15 * 60 + 5; }

/* =============================================================================
 * 规则表：每条规则 { id, focus, level, when, title, evidence, actions }；`actions` 返回 [{action, args, why}]，
 *   白名单在 loop_act.js（未知 id 拒执行）；`steady:true` = 常态/成功类（设计上每轮都该命中 ⇒ 不进自省）；
 *   `escalateOnRepeat:true` = "未消本身就是坏消息"（N27 ⇒ 自省允许把它的连续未消抬成 warn，今仅 `health.unobserved`）。
 * ==========================================================================*/
const RULES = [
  /* ---------------- 数据新鲜度：历史存档资金流 ---------------- */
  {
    id: "flow.missing-recent", focus: "data", level: "blocker",
    /* ★ N10：只对**成规模**的缺口报 blocker —— 个别票（停牌、amount=0）本来就没有资金流数据 */
    when: (obs) => recentGaps(obs).length > 0,
    levelOf: (obs) => (recentBroad(obs).length ? "blocker" : "info"),
    title: (obs) => recentGaps(obs).length + " 个存档日缺" + (recentBroad(obs).length ? "主力净流入" : "**个别票**资金流（多为停牌：amount=0，无数据可补）") + "（最近 " + obs.recentDays + " 天内）",
    evidence: (obs) => recentGaps(obs).map(g => g.date + "（" + g.missing + "/" + g.rows + " 行）").join("；") + " —— " + (recentBroad(obs).length ? "`Signals.flowStreak` 遇 mainFlow=null 就停 ⇒ 连续净流入/净流出会整类为 0" : "占比 <5% 且 <20 只 ⇒ 循环**不为它打上游**（R6：越重试越封），只留证"),
    actions: (obs) => (recentBroad(obs).length ? [{ action: "data.flow-gap", args: { days: obs.recentDays }, why: "只补 mainFlow/xlFlow/mainPct 三列，幂等；最近缺口修得起（窗口 = recentDays=" + obs.recentDays + "）" }] : [])
  },
  {
    id: "flow.missing-old", focus: "data", level: "warn", levelOf: (obs) => (oldBroad(obs).length ? "warn" : "info"),
    /* ★ N214：与「最近缺口」**共用规模判据**（`broadGap`）—— 旧实现一律 warn，把"一只停牌票"也说成 warn
     *   并建议跑 `history_backfill --flow-gap`（停牌票补不到）；同一事实两条规则给出**相反的分档与建议**。 */
    when: (obs) => oldGaps(obs).length > 0,
    title: (obs) => missingOldTitle(obs),
    evidence: (obs) => missingOldEvidence(obs),
    actions: () => []                                    /* 只有证据与人工命令，没有自动动作 */
  },
  {
    id: "flow.carried", focus: "data", level: "warn",
    when: (obs) => !!(obs.flowLatest && obs.flowLatest.rows && (obs.flowLatest.carried / obs.flowLatest.rows > 0.1 || Number(obs.flowLatest.carriedCrossDay || 0) > 0)),
    /* ★ N11：**非交易日**快照的搬移是正常的（周末/节假日没有当天新报价 ⇒ 不可能有当天资金流）。
     *   旧实现一律报 warn 并请 agent ⇒ **每个周末必命中**（实测 0925/0926/0927 全是 929/929 carried）。
     * ★ N249：**同日继承**不是"数据问题"、也不是"陈旧" —— `snapshot_core` 只在**同一交易日内**继承（`mainFlow` 是当日累计量）。
     * ★ 2026-12-10 实测**纠正**：作为**当时的观测**它有效，但**收盘存档要的是终稿** —— 12-10 存档 1925/2725 行是同日继承，
     *   与 FTShare 收盘后同口径终稿逐只对拍：中位偏差 **44.7%**、70% 向零低估、**316 行符号相反** ⇒ 收盘后必须换成终稿。 */
    levelOf: (obs) => ((isNonTrade(obs) ? false : (Number(obs.flowLatest.carriedCrossDay || 0) > 0 || (afterClose(obs) && obs.flowLatest.carried / obs.flowLatest.rows > 0.2))) ? "warn" : "info"),
    title: (obs) => "最新存档日 " + obs.flowLatest.date + " 有 " + pct(obs.flowLatest.carried, obs.flowLatest.rows) + "% 行是**搬移口径**" + flowCarriedTitleNote(obs),
    /* ★ N250：口径**两个来源都要印、并点名哪个为准** —— 旧实现只印文件级的 `flowSources`，
     *   而老存档那格是生成器补写 `mainFlowSrc` **之前**算的（实测 `20260929` 印 `none:929`，结论却说
     *   "不是没取到真资金流" ⇒ 读的人看到的是"判据自相矛盾"）。判据：`flowSourceTruth`（唯一实现）。 */
    evidence: (obs) => "carried " + obs.flowLatest.carried + "/" + obs.flowLatest.rows + "；" + flowSourceTruth(obs).text + "；判据来源：" + (obs.flowLatest.calSrc || "（未标）") + flowCarriedEvidenceTail(obs),
    /* ★ N242：动作的 `why` 要跟**证据的结论句**同框。★ 2026-12-10：确定性修复器**已存在**（FTShare 按 `trade_date` 有当日终稿）
     *   ⇒ 原来的 `agent.dossier`（理由"快照只能当天抓、补不了"）换成 `data.flow-gap --flow-final`；非交易日/盘前仍不给动作。
     *   `recentBroad` 为真时由 `flow.missing-recent` 计划同一个动作 ⇒ 这里让位，避免同一动作被计划两遍。 */
    actions: (obs) => (isNonTrade(obs) ? [] : (Number(obs.flowLatest.carriedCrossDay || 0) > 0 ? [{ action: "agent.dossier", args: { topic: "flow-carried" }, why: "存档里是**别的交易日**的累计值（同日继承之外的口径污染）⇒ 先查降级链为什么写进跨日值；同一次 `data.flow-gap --flow-final` 也会覆盖它，但病因要人看" }] : ((!afterClose(obs) || recentBroad(obs).length || obs.flowLatest.carried < 20) ? [] : [{ action: "data.flow-gap", args: { days: obs.recentDays }, why: "收盘后仍是**盘中累计值**（实测与终稿中位差 44.7%、316 行符号相反）⇒ 让生成器按 `trade_date` 用 FTShare 终稿覆盖**继承来的**行（幂等，只动这些行）" }])))
  },
  {
    id: "flow.coverage", focus: "data", level: "warn",
    when: (obs) => !!(obs.flowLatest && obs.flow.maxRows && obs.flowLatest.rows < obs.flow.maxRows * 0.95),
    title: (obs) => "最新存档日行数 " + obs.flowLatest.rows + " < 历史最大 " + obs.flow.maxRows + " 的 95%",
    evidence: (obs) => obs.flowLatest.date + " 行数 " + obs.flowLatest.rows + "/" + obs.flow.maxRows +
      " —— 多日对比会把「从未入档的标的」误判成新进/掉榜",
    actions: () => [{ action: "agent.dossier", args: { topic: "flow-coverage" }, why: "回填股票池需要判断池的口径" }]
  },
  {
    id: "flow.unreadable", focus: "data", level: "blocker",
    when: (obs) => obs.flow.errors.length > 0,
    /* ★ N255：**"目录本身读不到"与"某天的 JSON 坏了"都算"读不出来"** —— 前者是 N255 补上的（旧实现把
     *   `history` 变成文件/没权限的那种读失败 catch 成空数组 ⇒ 观测报「存档 0 天、缺口 0 天」，与"真没存档"逐字相同）。 */
    title: (obs) => obs.flow.errors.length + " 处**读不出来**" + (obs.flow.errors.some(e => e.dir) ? "（含**存档目录本身**）" : "（存档日 JSON 解析失败）"),
    evidence: (obs) => obs.flow.errors.map(e => e.date + "：" + e.error).join("；") +
      " —— ⚠ 「读不出来」被当成「没有缺口」是最危险的假绿，所以这里必须是 blocker",
    actions: () => [{ action: "agent.dossier", args: { topic: "flow-unreadable" }, why: "损坏存档要判断是重新生成还是从备份取回" }]
  },

  {
    /* ★ N34：**整天**没有存档（不是某列缺数据）—— 这是"看不见的数据洞"：多日对比与 `Signals.flowStreak`
     *   会**静默跳过**这一天（界面只会说"今天没有"），而它**无法追溯重建**（快照只能当天抓）。
     *   判据用 N33 的 `trading_days.coverage`：日历**判不了**的日子（`isTradingDay === null`）不算缺。 */
    id: "flow.archive-missing", focus: "data", level: "warn",
    when: (obs) => !!(obs.history && obs.history.coverage && obs.history.coverage.missing.length),
    title: (obs) => obs.history.coverage.missing.length + " 个**交易日**整天没有存档（不是缺某一列，是缺整天）",
    evidence: (obs) => "缺：" + obs.history.coverage.missing.join("、") + "（判据 = 交易日历 `trading_days.coverage`；日历判不了的日子不算缺）" +
      " —— ⚠ **无法追溯重建**：快照只能当天抓，`history_backfill --flow-gap` 只补**已存在**存档里的 mainFlow；" +
      "后果是多日对比与 `Signals.flowStreak` 会**静默跳过**这一天（不是算错，是看不见）",
    actions: () => []                        /* R6 的老纪律：没有可追溯重建的办法 ⇒ 不给自动动作，只留证 */
  },

  /* ---------------- 生产链路：收盘链产物 ---------------- */
  {
    id: "chain.product-missing", focus: "data", level: "blocker",
    /* ★ N260：**"缺了一部分"也要报** —— 顶层 `products.missing` 的判据是「这一**步**一个产物都没有」（`newest == null`），
     *   于是"缺一半、另一半很新鲜"（实测：只缺 `picks_data.js`、`picks_log.json` 是新的）**在诊断里一个字都没有**
     *   —— 观测层其实记着（`items[].missing`），只是没人读。⇒ 全缺仍 **blocker**、**部分缺降为 warn**（同一条规则、同款动作）。 */
    when: (obs) => !!(obs.products && (obs.products.missing.length || partialProducts(obs).length)),
    levelOf: (obs) => (obs.products.missing.length ? "blocker" : "warn"),
    title: (obs) => (obs.products.missing.length
      ? obs.products.missing.length + " 个收盘链步骤的产物**一个都不存在**"
      : partialProducts(obs).length + " 个步骤的产物**缺了一部分**（其余在用，所以行数/覆盖率都看不出来）"),
    /* ★ N243：**不许把观测不到的原因写成结论** —— 旧文案写「这些步骤本轮大概率报过 error」，而环路**没有**
     *   链的运行结果（观测面只有产物 mtime）⇒ "报错"是猜的，读的人会去翻一场不存在的 error。把边界说清。
     *   ⚠ N259 第一版在这里加过「存在但不是文件 ⇒ 按没有产物算」，**当场在真根误报一个 blocker**（`data/sentiment/`
     *   就是合法的目录产物）⇒ 撤销：非文件只**登记**（见 `chain.product-stale` 与投影），不改"存在/缺失"的判据。 */
    evidence: (obs) => obs.products.missing.map(k => stepLabel(obs, k) + "(" + k + ")").join("、") +
      (partialProducts(obs).length ? (obs.products.missing.length ? "；另有 " : "") + "**缺了一部分**的：" +
        partialProducts(obs).map(x => stepLabel(obs, x.key) + "(" + x.key + ") 缺 " + x.missing.map(n => "`" + n + "`").join("、")).join("、") : "") +
      (obs.products.missing.length
        ? " —— ⚠ 这是「**这个步骤从来没有过产物**」，**不是**「本轮报过 error」的判据：链的运行结果**只在** `chain_last_run.json` 那一份里（N269；上面若印了就是它）—— 那份**读不到 / 没有这一步**时才只能说「循环**看不到**」（观测面只剩产物 mtime）；要看 error 全文得去读链自己的输出"
        : " —— ⚠ 「缺了一部分」更像**上一次只跑了一半**（有一个产物落盘、另一个没有）：重跑该步后看缺的那个有没有出现；这**不是**「本轮报过 error」的判据（观测面只有产物 mtime）") + (obs.products.missing.concat(partialProducts(obs).map(x => x.key)).some(k => CFW.blocked(obs, k)) ? CFW.note() : ""),
    /* ★ N260：`why` 也分档 —— 部分缺时说「从没成功过」会与**同一条**的 evidence 自相矛盾（那是"跑了一半"，不是"没跑过"）。★ WS3：窗口外/非交易日的 chainfill 不发重跑动作（注定 L3 红⇒回滚数据产物）。 */
    actions: (obs) => obs.products.missing.concat(partialProducts(obs).map(x => x.key)).filter(k => k !== "acadlong" && !CFW.blocked(obs, k)).map(k => ({ action: "data.chain-step", args: { step: k },
      why: obs.products.missing.indexOf(k) >= 0 ? "产物缺失 = 该步从没成功过（⤷ 为什么没成：先看 `chain_last_run.json` 里这一步的 status/detail；那份也读不到时才只能说**看不到**）" : "产物**缺了一部分** = 该步上一次大概率只跑了一半（其余产物还在用）" }))
  },
  {
    id: "chain.product-stale", focus: "data", level: "warn",
    when: (obs) => !!(obs.products && obs.products.stale.length),
    title: (obs) => obs.products.stale.length + " 个步骤的产物偏旧",
    /* ★ 2026-10-08：清单里只剩**真跨过交易日**的；一个都不剩就降 info —— 「长假里没人写产物」不是要人处理的事。★ WS3：只剩"窗口外注定修不了"的 chainfill 也降 info（N267 同款）。 */ levelOf: (obs) => (obs.products.stale.some(k => !CFW.blocked(obs, k)) ? "warn" : "info"),
    evidence: (obs) => obs.products.stale.map(k => {
      const it = stepOf(obs, k);
      return stepLabel(obs, k) + "(" + k + ") " + it.ageDays + " 天" + (it.fresh && it.fresh.tradingAgeDays != null ? "（交易日 " + it.fresh.tradingAgeDays + " 天）" : "") + (it.oldestKey ? (stepEndsText(it, obs) || "（最旧：" + it.oldestKey + "）") : "") +
        ((it.notFile || []).length ? "（⚠ 它的产物里有**非普通文件**（目录/别的）：`" + it.notFile.join("`、`") + "` —— `statSync` 对目录同样成功、mtime 是**目录的**；`sentiment` 那种**本来就是目录**，别一律当成故障）" : "") + liveNote(it) + freshNote(it);   /* ★ N259：**登记但不判定**（真根 `data/sentiment/` 是合法目录产物 ⇒ 只陈述事实）· ★ N234：**点名**最旧那个 · ★ N241：能拿到 `products` 时**两端都报** · ★ N262：运行期状态步骤的 `ageDays` 不代表链跑过它 · ★ 2026-10-08：`freshNote` 说清"看着旧、其实没跨交易日" */
    }).join("、") + "（阈值 " + obs.thresholds.staleWarnDays + " 天）" + lastRunNote(obs, obs.products.stale) + (obs.products.stale.some(k => CFW.blocked(obs, k)) ? CFW.note() : ""),   /* ★ N269：**最近一次链跑里它是什么结果**（SKIP 的原因 / error 的原文）——「循环看不到」这一句从此有答案；★ WS3：被抑制的 chainfill 点名理由 */
    actions: (obs) => obs.products.stale.filter(k => k !== "acadlong" && !CL.skippedLast((obs && obs.dir) || "", k) && !CFW.blocked(obs, k)).map(k => ({ action: "data.chain-step", args: { step: k }, why: "产物超期 = 该步被守卫跳过或失败" }))
  },
  /* 2026-10-08：年龄按**交易日**判 —— 语义＝它写完之后真的落下了至少一个交易日。 */
  {
    id: "chain.product-ancient", focus: "data", level: "blocker",
    when: (obs) => !!(obs.products && obs.products.items.some(x => CF.ageFor(x) != null && CF.ageFor(x) >= obs.thresholds.staleErrDays)),
    title: (obs) => "有步骤产物 ≥ " + obs.thresholds.staleErrDays + " 天未更新（链实际上没在跑）",
    evidence: (obs) => obs.products.items.filter(x => CF.ageFor(x) != null && CF.ageFor(x) >= obs.thresholds.staleErrDays)
      .map(x => stepLabel(obs, x.key) + " " + CF.ageFor(x) + " 天" + stepEndsText(x, obs) + liveNote(x)).join("、") +
      lastRunNote(obs, obs.products.items.filter(x => CF.ageFor(x) != null && CF.ageFor(x) >= obs.thresholds.staleErrDays).map(x => x.key)) + (obs.products.items.some(x => CF.ageFor(x) != null && CF.ageFor(x) >= obs.thresholds.staleErrDays && CFW.blocked(obs, x.key)) ? CFW.note() : ""),   /* ★ N241：严重超期这一步同样把两端报出来（"跑了一半"在这里更该说清）；★ N262：运行期状态步骤补注；★ N269：最近一次链跑的结果；★ WS3：被抑制的 chainfill 点名理由（等级仍 blocker） */
    actions: (obs) => obs.products.items.filter(x => CF.ageFor(x) != null && CF.ageFor(x) >= obs.thresholds.staleErrDays && x.key !== "acadlong" && !CFW.blocked(obs, x.key))
      .map(x => ({ action: "data.chain-step", args: { step: x.key }, why: "严重超期 " + CF.ageFor(x) + " 天（≥ 阈值 " + obs.thresholds.staleErrDays + "，按**交易日**计）⇒ 链实际上没在跑，重跑该步" }))   /* ★ N243：`why` 与其它两条链规则同口径（说清"发生了什么"，不猜成因） */
  },
  {
    id: "chain.step-lag", focus: "robust", level: "warn",
    when: (obs) => !!(obs.products && obs.products.lagging.length),
    /* ★ N267：**窗口还没开的那些不是掉队** —— 服务每 5 分钟（快照成功后）就触发一整条收盘链，而带收盘窗口守卫的步骤
     *   （`window:"close"`，9 步：bars/index/events/history/picks/leftside/sectors/sentiment/cyq）会自报「未到收盘时间」秒过
     *   ⇒ 盘中它们必然落在参照点后面。此时：**降档为 info**、**不发重跑动作**（发了也只是 SKIP），但**照旧报出来**（事实不能丢）。
     *   窗口开了（本地 ≥15:05）还在落后 ⇒ 那才是真信号，照旧 warn + 动作。 */
    levelOf: (obs) => (obs.products.lagging.some(k => lagPending(obs).indexOf(k) < 0 && !CFW.blocked(obs, k)) ? "warn" : "info"),
    title: (obs) => obs.products.lagging.length + " 个步骤落后「最新**链**产物」超过 " + obs.thresholds.lagWarnDays + " 天" +
      (lagPending(obs).length ? "（其中 " + lagPending(obs).length + " 个**在等窗口**：收盘后（本地 ≥15:05）才轮得到它们）" : ""),
    /* ★ N243：判据与动作 `why` 都要说清**能判什么、不能判什么** —— 旧文案「专抓『链跑过了但某步被静默跳过』」
     *   把两种成因里的**一种**写成了结论（另一头是"跑了但没落盘"）；而旧 `why` 只有两个字「掉队」。
     *   ★ N262：参照点**已排除运行期状态步骤**（`products.live`）—— 它们的产物由长驻服务随时追加（实测 2026-09-30：
     *   服务写入一条期货异动告警 ⇒ 链 1.7 天没跑，却把 8 个步骤报成「落后」并给出 8 个重跑动作）。排除这件事必须**说出来**。 */
    evidence: (obs) => obs.products.lagging.map(k => {
      const it = stepOf(obs, k);
      return stepLabel(obs, k) + " 落后 " + it.lagDays + " 天（最新**链**产物来自 " + obs.products.newestKey + "）" +
        (lagPending(obs).indexOf(k) >= 0 ? "（**在等窗口**：这一步的守卫要求本地 ≥15:05 ⇒ 服务每 5 分钟触发的链**不会让它动**，`未到收盘时间` 秒过 —— **不是掉队**）" : (CFW.blocked(obs, k) ? CFW.note() : ""));
    }).join("、") + ((obs.products.live || []).length ? "（⚠ 参照点**已排除 " + obs.products.live.length + " 个运行期状态步骤**：" + obs.products.live.join("、") + " —— 它们的产物由**长驻服务随时追加**，不代表「链跑到哪一步」）" : "") + lastRunNote(obs, obs.products.lagging) + snapBlockedNote(obs) + " —— 这个判据与周末/节假日无关，专抓「链跑过了、但**这一步没跟上**」；⚠ 「被守卫 SKIP」还是「跑了没落盘」**现在先看** `chain_last_run.json`（上面那句就是它；N269/N270）—— 只有那份**读不到 / 没有这一步**时，才退回「观测面只有产物 mtime ⇒ 循环**看不到**」",   /* ★ N269：`lastRunNote` 把「看不到」的那一半补上；★ N277：尾巴那句**必须跟着改口**；★ N286：**有在等窗口的步骤**时，若健康面报上游冷却/抓取失败，必须补一句「在等窗口 ≠ 会自己好」（链只在**快照成功后**被触发） */
    actions: (obs) => obs.products.lagging.filter(k => k !== "acadlong" && lagPending(obs).indexOf(k) < 0 && !CFW.blocked(obs, k)).map(k => ({ action: "data.chain-step", args: { step: k },
      why: "掉队：该步最新产物落后全场最新产物 " + (stepOf(obs, k).lagDays) + " 天（**窗口已开**：本地 ≥15:05）⇒ 重跑该步（跑完看产物有没有变新；链跑记录里一般也带着这一步的结果，见台账证据 —— 记录没有时才是「循环看不到」）" }))
  },

  /* ---------------- 本机服务是不是**旧代码**（★ N199/N201）：动机见 N198；**重启有外部副作用 ⇒ 只给人工命令、不给动作**。
   *   ⚠ N201：`obs.server.stale` 已经含"pid 还活着"这一条（服务停了就不算）—— R1 负责探活，本规则不重复判。 */
  {
    id: "server.stale", focus: "robust", level: "warn",
    /* ★ N257：源码目录/文件**读不到**时**不能断言"服务不是旧代码"** —— 实测（注入假 fs）：`src/core` 读不到时
     *   `newer` 从 1 掉到 0、`stale` 从 true 变成 false（**漏报"该重启"**），而证据里一个字都不提。
     *   ⇒ 判不了也**登记站点**（info，不给动作 —— 权限/路径是人去看）。判定面 `stale` 语义不动。 */
    when: (obs) => !!(obs.server && (obs.server.stale || obs.server.dirsUnreadable > 0 || obs.server.filesUnreadable > 0)),
    levelOf: (obs) => (obs.server.stale ? "warn" : "info"),
    title: (obs) => obs.server.stale
      ? ("跑着的服务是**旧代码**：" + obs.server.newer + " 个源码文件比服务进程新（服务起于 " + obs.server.at + "）")
      : ("**判不了**跑着的服务是不是旧代码：" + (obs.server.dirsUnreadable || 0) + " 个源码目录 / " + (obs.server.filesUnreadable || 0) + " 个源码文件**读不到**（那些子树被静默跳过）"),
    evidence: (obs) => obs.server.stale
      ? ((obs.server.newerList || []).length ? "比它新的源文件（新→旧）：" + obs.server.newerList.map(p => "`" + p + "`").join("、") +
        (obs.server.newer > obs.server.newerList.length ? "（另有 " + (obs.server.newer - obs.server.newerList.length) + " 个未列出）" : "") + " · " : "最新源码 mtime " + new Date(obs.server.newestMs).toISOString() + " · ") + "pid=" + (obs.server.pid || "—") +
        " ⇒ `/api/*` 与页面仍在跑旧版、改了也不生效（口径：`server.js` + `src/**` **减** `loop_*.js` —— 那是环路自己的代码，服务不加载）。重启：" + restartHint(process.platform)
      : "⚠ 读不到的目录/文件会被**静默跳过** ⇒ `codeFiles=" + obs.server.codeFiles + "`、`newer=" + obs.server.newer + "` 只是**读得到的那些**的计数，" +
        "**「不是旧代码」这个结论不成立**（实测：`src/core` 读不到时 `newer` 从 1 掉到 0、`stale` 从 true 变成 false）⇒ 先看那些路径的权限/是否存在，再决定要不要重启",
    /* ★ N379：这条规则此前是**零动作**（原文写着"重启有外部副作用 ⇒ 只给人工命令、不给动作"）。用户 2026-10-03 拍板
     *   给它加一个**与 `--allow-push` 同级、默认关**的闸（`--allow-restart`）⇒ 动作**照发**（与 `data.chain-step[alerts]`
     *   同一取舍）：被闸挡下时记 `deferred` / `wait:"gate"` 并**点名开关** ⇒ `--dry` 的计划行会告诉人"这件事能自动做、加哪个开关"。
     *   只发不出的动作等于没有：发不出 = 读的人不知道有这条路。
     *   ⚠ 判不了那一档（`dirsUnreadable>0`）**不发动作** —— 那时连"是不是旧代码"都不知道，重启是无的放矢。 */
    actions: (obs) => (obs.server.stale ? [{ action: "ops.restart-service", args: {}, why: "跑着的服务是**旧代码**（改了不生效）⇒ 重启它。⚠ 有外部副作用（短暂中断 `/api/*` 与页面），且**它起不来时无人知道** ⇒ 默认关，要 `--allow-restart`（动作自己会**复查新 pid 是否出现**再算成功）" }] : [])
  },

  /* ---------------- ★ N295：环路**自己**该跑的那天没跑 ----------------
   *  动机（实测 2026-09-30）：最近一轮是本地 02:01、当天是交易日、15:40 的窗口早过了 —— 而 `--dry` 的诊断 **7 条里一个字都没提**，
   *  最新证据包 `data/loop_briefs/round-49.md` 里既搜不到「该跑的那天没跑」也搜不到「定时器」（这条事实**只在 `--status` 那一面**）。
   *  ⇒ 无人值守/隔天回来读证据包的人看到的是"一切照旧"。判据复用唯一实现，**不重算**：`loop_ledger.staleTradingItem()`。
   *  ⚠ 措辞必须自洽：**本轮若正常完成即消除**（台账会多一轮），所以它出现 ≠ "现在还得做点什么"；
   *  它是给"**连续出现**"读的 —— 那说明定时器（`Mon..Fri 15:40`）没触发，或跑了没写台账。 */
  {
    id: "ledger.stale-trading", focus: "robust", level: "warn",
    when: (o, c) => !!staleTrading(o, c),
    title: (o, c) => "环路**该跑的那天没跑**：" + staleTrading(o, c),
    evidence: (o, c) => staleTrading(o, c) + " —— 环路**不是定时器**（没人跑就一直等）：本轮若正常完成即消除；**连续出现**说明定时器没触发（或跑了没写台账）。" +
      "补一轮：`npm run loop -- --once --auto-commit --health-session=auto`（人工/定时器动作，不在动作白名单里；判据 = 唯一实现 `loop_ledger.staleTradingItem()`，与 `--status` 同一份口径）",
    actions: () => []
  },

  /* ---------------- 数据健康（消费 /api/health 的结论，不重算） ----------------
   * ★ A3：判据只在 `/api/health` 的返回值里 ⇒ 标 `freshRequired`（VERIFY 取不到重新取的健康面 ⇒ 记「无法复验」，不回滚别的） */
  {
    id: "health.error", focus: "data", level: "blocker", freshRequired: true,
    when: (obs) => !!(obs.health && obs.health.level === "error"),
    title: (obs) => "数据健康 = error：" + obs.health.headline,
    evidence: (obs) => (obs.health.items || []).filter(x => x.level !== "ok").map(x => "[" + x.level + "] " + x.text).join("；") + healthLinkNote(obs),   /* ★ N266：健康面把「快照过期」的成因说成"服务可能已停止"时，用环路自己的 pid 探活事实纠正/确认它 */
    actions: (obs) => healthActions(obs)
  },
  {
    id: "health.warn", focus: "data", level: "warn", freshRequired: true,
    when: (obs) => !!(obs.health && obs.health.level === "warn"),
    title: (obs) => "数据健康 = warn：" + obs.health.headline,
    evidence: (obs) => (obs.health.items || []).filter(x => x.level !== "ok").map(x => "[" + x.level + "] " + x.text).join("；") + healthLinkNote(obs) + nightPlanNote(obs),   /* ★ N266：健康面把「快照过期」的成因说成"服务可能已停止"时，用环路自己的 pid 探活事实纠正/确认它；★ N296：作战单落后要说清它**不是收盘链的活** */
    actions: (obs) => healthActions(obs)
  },
  {
    id: "health.unobserved", focus: "robust", level: "info", escalateOnRepeat: true,
    when: (obs) => !obs.health,
    title: (obs) => "本轮**未观测到** /api/health（" + healthProbeText(obs, "short") + "）",
    evidence: (obs) => "最新快照文件 " + (obs.live.marketLatest.mtime ? obs.live.marketLatest.ageSec + " 秒前" : (obs.live.marketLatest.notFile ? "**存在但不是文件**（目录/别的）" : "**不存在**")) +
      "；未归档失败清单 " + (obs.live.snapshotFail.count == null ? "**读不到**（判不了，别当成 0 条）" : obs.live.snapshotFail.count + " 条") + "；门户探活 " + healthProbeText(obs, "long") +
      " —— ⚠ 不猜等级：宁可记「未观测」，也不自己抄一份判定（抄了必漂移）",
    actions: () => []
  },

  /* ---------------- 门禁与代码健康（消费 lint 探针的输出） ---------------- */
  {
    id: "gate.red", focus: "gate", level: "blocker",
    when: (obs, ctx) => !!(ctx.gates && ctx.gates.ok === false),
    title: (obs, ctx) => "门禁探针（scripts/lint.js）未过：" + ctx.gates.violations.length + " 处违例",
    evidence: (obs, ctx) => ctx.gates.violations.map(v => "[" + v.rule + "] " + v.msg).join("；").slice(0, 600),
    actions: (obs, ctx) => gateActions(ctx.gates.violations, ctx)
  },
  {
    id: "git.dirty", focus: "gate", level: "warn",
    when: (obs, ctx) => !!(ctx.git && ctx.git.dirty),
    title: (obs, ctx) => "工作区不干净（" + ctx.git.files.length + " 个文件有改动）⇒ 本轮**禁用代码动作**",
    evidence: (obs, ctx) => fmtList(ctx.git.files) +
      " —— 起点不干净时没法区分「谁改的」，回滚会把人的活一起丢掉（方案 §2 R2）",
    actions: () => []
  },
  {
    id: "repo.clean", focus: "gate", level: "info", steady: true,
    when: (obs, ctx) => !!(ctx.gates && ctx.gates.ok) && !!ctx.git && !ctx.git.dirty,
    /* ★ N211：只许点名 **lint**（`ctx.gates` = `scripts/lint.js --quiet`）；全门的口径见方案 §三 表第 15 行。 */
    title: () => "lint 探针全绿、工作区干净",
    evidence: (obs, ctx) => "HEAD " + String(ctx.git.head || "").slice(0, 8) + "（" + (ctx.git.branch || "?") + "）· 探针 = `scripts/lint.js`（含约束门）；**全门** `npm run check` 只在做代码动作时由 L3 跑",
    actions: () => []
  },

  /* ---------------- 选股质量（有 agent 钩子时才成为动作） ---------------- */
  {
    id: "picks.dossier", focus: "picks", level: "info", steady: true,
    when: (obs, ctx) => !!ctx.withPicks,
    title: () => "选股链证据包（交给外部 agent 做「发明性」改进）",
    evidence: (obs, ctx) => "可核读数入口：`node tools/chase_audit.js --indep`（追高/隔夜跳空）·`node src/core/picks_core.js --promote`（晋级检验）" +
      "·`node src/core/picks_core.js --sticky`（换手粘性）·`data/walkforward.json`（滚动前进候选）" +
      (ctx.agentCmd ? "；本轮将用 --agent-cmd 交给外部 agent，并**把它改出来的东西原样送进门禁**" : "；未配置 --agent-cmd ⇒ 只产出证据包，不动代码"),
    actions: (obs, ctx) => ctx.agentCmd ? [{ action: "agent.dossier", args: { topic: "picks" }, why: "外部 agent 负责发明，循环负责验证" }] : []
  }
];

module.exports = { RULES };
