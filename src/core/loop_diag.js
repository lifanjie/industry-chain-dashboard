/* =============================================================================
 * loop_diag.js — Loop Engineering 的**诊断层**：把观测事实变成"问题 + 证据 + 候选动作"
 *
 * 为什么是**表驱动**：每条规则自带 `id/focus/level/when/evidence/actions` ⇒ "这轮为什么动它"能逐条列出来（可审计）；
 *   加一条规则 = 表里加一行，规则表就是"循环会做什么"的唯一清单（动作白名单在 loop_act.js，两表由 id 相扣）。
 *
 * 等级语义（**决定自主权**，不是装饰）：blocker 数据不可信/链断了——必须动 · warn 需要留意——有确定性修复器就动、
 *   没有就只记 · info 观察项（如每轮的选股证据包）。
 *
 * ⚠ 一条刻意的自律：**诊断层不许"顺手修"** —— 它只产出 {issue, actions}，执行权/风险档/回滚都在 loop_act / loop_core。
 * ==========================================================================*/
"use strict";
const OB = require("./loop_observe.js");   /* 「最近 N 天」的唯一实现（A18：本文件以前又抄了一份） */

const FOCUS = ["data", "picks", "gate", "robust"];
const LEVEL_RANK = { blocker: 0, warn: 1, info: 2 };

const pct = (n, d) => (d ? Math.round(n * 1000 / d) / 10 : null);
const fmtList = (a, n) => (a.length <= (n || 4) ? a.join("、") : a.slice(0, n || 4).join("、") + " 等 " + a.length + " 项");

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
    id: "flow.missing-old", focus: "data", level: "warn",
    when: (obs) => obs.flow.gaps.some(g => !recently(obs, g.date)),
    title: (obs) => "另有 " + obs.flow.gaps.filter(g => !recently(obs, g.date)).length + " 个**较早**的存档日主力净流入为空",
    evidence: (obs) => obs.flow.gaps.filter(g => !recently(obs, g.date))
      .map(g => g.date + "（" + g.missing + "/" + g.rows + "）").join("；") +
      " —— 按 R6 不自动抓（避免为陈年缺口反复打上游），需要时人工跑 `node src/server/history_backfill.js --flow-gap`",
    actions: () => []                                    /* 只有证据与人工命令，没有自动动作 */
  },
  {
    id: "flow.carried", focus: "data", level: "warn",
    when: (obs) => !!(obs.flowLatest && obs.flowLatest.rows && obs.flowLatest.carried / obs.flowLatest.rows > 0.5),
    /* ★ N11：**非交易日**快照的搬移是正常的（周末/节假日没有当天新报价 ⇒ 不可能有当天资金流）。
     *   旧实现一律报 warn 并请 agent ⇒ **每个周末必命中**（实测 0925/0926/0927 全是 929/929 carried）。 */
    levelOf: (obs) => (isNonTrade(obs) ? "info" : "warn"),
    title: (obs) => "最新存档日 " + obs.flowLatest.date + " 有 " + pct(obs.flowLatest.carried, obs.flowLatest.rows) + "% 行是**搬移口径**" + (isNonTrade(obs) ? "（**非交易日快照** ⇒ 正常，不是数据问题）" : "（mainFlow 来自更早的日期）"),
    evidence: (obs) => "carried " + obs.flowLatest.carried + "/" + obs.flowLatest.rows + "；flowSources=" + JSON.stringify(obs.flowLatest.flowSources) + "；判据来源：" + (obs.flowLatest.calSrc || "（未标）") + (isNonTrade(obs) ? " ⇒ 当天没有新报价，搬移是不可能避免的" : " ⇒ 当天**是交易日**却几乎全搬移，行数看着 100% 覆盖、其实没真取到资金流（只看行数的体检看不见这件事）"),
    actions: (obs) => (isNonTrade(obs) ? [] : [{ action: "agent.dossier", args: { topic: "flow-carried" }, why: "口径问题需要判断，不属确定性修复" }])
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
    title: (obs) => obs.flow.errors.length + " 个存档日**读不出来**（JSON 解析失败）",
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
    when: (obs) => !!(obs.products && obs.products.missing.length),
    title: (obs) => obs.products.missing.length + " 个收盘链步骤的产物**一个都不存在**",
    evidence: (obs) => obs.products.missing.map(k => stepLabel(obs, k) + "(" + k + ")").join("、") +
      " —— 这些步骤本轮大概率报过 error",
    actions: (obs) => obs.products.missing.map(k => ({ action: "data.chain-step", args: { step: k }, why: "产物缺失 = 该步没成功过" }))
  },
  {
    id: "chain.product-stale", focus: "data", level: "warn",
    when: (obs) => !!(obs.products && obs.products.stale.length),
    title: (obs) => obs.products.stale.length + " 个步骤的产物偏旧",
    evidence: (obs) => obs.products.stale.map(k => {
      const it = stepOf(obs, k);
      return stepLabel(obs, k) + "(" + k + ") " + it.ageDays + " 天";
    }).join("、") + "（阈值 " + obs.thresholds.staleWarnDays + " 天）",
    actions: (obs) => obs.products.stale.map(k => ({ action: "data.chain-step", args: { step: k }, why: "产物超期 = 该步被守卫跳过或失败" }))
  },
  {
    id: "chain.product-ancient", focus: "data", level: "blocker",
    when: (obs) => !!(obs.products && obs.products.items.some(x => x.ageDays != null && x.ageDays >= obs.thresholds.staleErrDays)),
    title: (obs) => "有步骤产物 ≥ " + obs.thresholds.staleErrDays + " 天未更新（链实际上没在跑）",
    evidence: (obs) => obs.products.items.filter(x => x.ageDays != null && x.ageDays >= obs.thresholds.staleErrDays)
      .map(x => stepLabel(obs, x.key) + " " + x.ageDays + " 天").join("、"),
    actions: (obs) => obs.products.items.filter(x => x.ageDays != null && x.ageDays >= obs.thresholds.staleErrDays)
      .map(x => ({ action: "data.chain-step", args: { step: x.key }, why: "严重超期" }))
  },
  {
    id: "chain.step-lag", focus: "robust", level: "warn",
    when: (obs) => !!(obs.products && obs.products.lagging.length),
    title: (obs) => obs.products.lagging.length + " 个步骤落后「最新产物」超过 " + obs.thresholds.lagWarnDays + " 天",
    evidence: (obs) => obs.products.lagging.map(k => {
      const it = stepOf(obs, k);
      return stepLabel(obs, k) + " 落后 " + it.lagDays + " 天（最新产物来自 " + obs.products.newestKey + "）";
    }).join("、") + " —— 这个判据与周末/节假日无关，专抓「链跑过了但某步被静默跳过」",
    actions: (obs) => obs.products.lagging.map(k => ({ action: "data.chain-step", args: { step: k }, why: "掉队" }))
  },

  /* ---------------- 数据健康（消费 /api/health 的结论，不重算） ----------------
   * ★ A3：判据只在 `/api/health` 的返回值里 ⇒ 标 `freshRequired`（VERIFY 取不到重新取的健康面 ⇒ 记「无法复验」，不回滚别的） */
  {
    id: "health.error", focus: "data", level: "blocker", freshRequired: true,
    when: (obs) => !!(obs.health && obs.health.level === "error"),
    title: (obs) => "数据健康 = error：" + obs.health.headline,
    evidence: (obs) => (obs.health.items || []).filter(x => x.level !== "ok").map(x => "[" + x.level + "] " + x.text).join("；"),
    actions: (obs) => healthActions(obs)
  },
  {
    id: "health.warn", focus: "data", level: "warn", freshRequired: true,
    when: (obs) => !!(obs.health && obs.health.level === "warn"),
    title: (obs) => "数据健康 = warn：" + obs.health.headline,
    evidence: (obs) => (obs.health.items || []).filter(x => x.level !== "ok").map(x => "[" + x.level + "] " + x.text).join("；"),
    actions: (obs) => healthActions(obs)
  },
  {
    id: "health.unobserved", focus: "robust", level: "info", escalateOnRepeat: true,
    when: (obs) => !obs.health,
    title: () => "本轮**未观测到** /api/health（服务没在跑或没给凭据）⇒ 给 `DSH_HEALTH_USER`/`DSH_HEALTH_PASS` 或 `--health-url` 即可点亮",
    evidence: (obs) => "最新快照文件 " + (obs.live.marketLatest.mtime ? obs.live.marketLatest.ageSec + " 秒前" : "**不存在**") +
      "；未归档失败清单 " + obs.live.snapshotFail.count + " 条 —— ⚠ 不猜等级：宁可记「未观测」，也不自己抄一份判定（抄了必漂移）。" +
      "**点亮方式**（N32：光说「没观测到」不可行动）：`DSH_HEALTH_USER` / `DSH_HEALTH_PASS`（循环自己 POST /api/auth/login 换会话、过期自动重登一次）" +
      "或现成会话 `DSH_HEALTH_COOKIE='dsh_sid=…'`（`data/sessions.json` 取）；命令行走 `--health-url` / `--health-user` / `--health-pass`。见 AGENTS.md §0c",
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
    title: () => "门禁探针全绿、工作区干净",
    evidence: (obs, ctx) => "HEAD " + String(ctx.git.head || "").slice(0, 8) + "（" + (ctx.git.branch || "?") + "）",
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

/* ---------- 规则用的小工具 ---------- */
/* 「某存档日是否落在最近 N 天内」——**唯一实现在 `loop_observe.withinRecent`**。
 * A18：这里以前又抄了一份同样的日期解析 —— 正是本仓最忌讳的"同一规则两份实现必然漂移"。 */
function recently(obs, date) { return OB.withinRecent(date, obs.now, obs.recentDays); }
/* "缺口"看**规模**：个别票（停牌、amount=0）本来就没有资金流数据（实测真故障 916/917、778/929，残留 1/792）。 */
const recentGaps = (obs) => obs.flow.gaps.filter(g => recently(obs, g.date));
function broadGap(g) { const rows = (g.coverage && g.coverage.have) || g.rows || 1; return g.missing >= 20 || g.missing / rows >= 0.05; }
const recentBroad = (obs) => recentGaps(obs).filter(broadGap);
/* 非交易日快照（`nonTrade` 由 loop_observe.dayStats 判：存档自标 `nonTrade` 或自报 date 早于文件名） */
const isNonTrade = (obs) => !!(obs.flowLatest && obs.flowLatest.nonTrade);
function stepOf(obs, key) { return (obs.products.items.filter(x => x.key === key)[0]) || { key: key }; }
function stepLabel(obs, key) { return stepOf(obs, key).label || key; }

/** `/api/health` 明细 → 候选动作。**只映射确定性可修的那几条**，其余交给 agent/人 */
function healthActions(obs) {
  const out = [];
  const texts = (obs.health.items || []).filter(x => x.level !== "ok").map(x => x.text).join(" ");
  if (/板块资金流.*(未取到|沿用|未更新)/.test(texts) || /腾讯降级源/.test(texts)) {
    out.push({ action: "data.chain-step", args: { step: "sectors", force: true }, why: "板块列表沿用旧份/降级：重跑该步**并强制重取**（当天幂等守卫会被 --force 按下；限流时会如实再标记）" });
  }
  if (/日线缓存.*天未更新/.test(texts) || /指数基准.*天未更新|指数基准落后/.test(texts)) {
    out.push({ action: "data.chain-step", args: { step: "bars" }, why: "日线/指数基准陈旧 —— 注意 bars 必须先于 index 跑（顺序在 STEPS 表里）" });
    out.push({ action: "data.chain-step", args: { step: "index" }, why: "指数基准必须与日线同拍" });
  }
  if (/明日作战单落后/.test(texts)) out.push({ action: "data.chain-step", args: { step: "picks" }, why: "作战单由 picks 一步产出" });
  if (/快照|抓取失败/.test(texts) && !out.length) {
    out.push({ action: "agent.dossier", args: { topic: "snapshot" }, why: "上游抓取问题要判断是限流还是改版，不属确定性修复" });
  }
  return out;
}

/** lint 违例 → 候选动作（id 必须在 loop_act 的 ACTIONS 里登记） */
function gateActions(violations, ctx) {
  const out = [], seen = {};
  const push = (action, why, args) => { const k = action + ":" + JSON.stringify(args || {}); if (!seen[k]) { seen[k] = 1; out.push({ action: action, args: args || {}, why: why }); } };
  violations.forEach(v => {
    const t = v.rule + " " + v.msg;
    if (/壳缓存/.test(t)) {
      /* ★ N108：单独跑 bump **注定被回滚**（实测：升完 CACHE 门禁仍报「基线指纹还是旧的」⇒ L3 红 ⇒ R3 回滚）。
       *  ⇒ 只有开了 `--allow-baseline-update` 才发 bump（那时 bump+record 是一对、能一起过门）；"CACHE 已变"那条连 bump 都不发（再升一版是无操作）。 */
      if (/(仍是|先升)/.test(t) && ctx && ctx.allowBaselineUpdate) push("fixer.shell-cache-bump", "SHELL 内容变了但 CACHE 没升版 ⇒ 老客户端命中旧壳");
      push("fixer.baseline-record", "壳缓存指纹要同步：**先**把 public/sw.js 的 CACHE 升一版，**再**跑这条（否则工具会拒绝记录）", { which: "constraints", reason: "loop: 壳缓存指纹同步" });
    }
    else if (/roadmap\s*体量/.test(t)) push("fixer.roadmap-archive", "roadmap 超上限 ⇒ 按季归档（幂等、节内逐字节照搬）");
    else if (/门禁棘轮|CI 一致性|约束项/.test(t)) push("fixer.baseline-record", "门禁基线要记录既成事实", { reason: "loop: " + t.slice(0, 70) });
    else if (/文件长度/.test(t)) push("fixer.baseline-record", "文件变短/新增，棘轮可收紧", { reason: "loop: " + t.slice(0, 70) });
    else push("agent.dossier", "非确定性违例（需理解语义再改）", { topic: "gate:" + v.rule });
  });
  return out;
}

/** 诊断：obs + ctx ⇒ { issues, actions, counts }；ctx = { gates, git, ledger, agentCmd, withPicks } */
function diagnose(obs, ctx) {
  const c = ctx || {};
  const issues = [];
  RULES.forEach(r => {
    let hit = false;
    try { hit = !!r.when(obs, c); } catch (e) { hit = false; }
    if (!hit) return;
    let actions = [];
    try { actions = r.actions(obs, c) || []; } catch (e) { actions = []; }
    issues.push({
      id: r.id, focus: r.focus, level: (typeof r.levelOf === "function" ? r.levelOf(obs, c) : r.level), freshRequired: !!r.freshRequired,
      title: safe(r.title, obs, c, r.id), evidence: safe(r.evidence, obs, c, r.id),
      actions: actions
    });
  });
  /* ★ 自省规则：同一 issue 连续 ≥3 轮还在 ⇒ 自动修复无效，升级（否则循环会永远"成功"地做同一件无效的事） */
  const repeat = repeats(obs, c);
  repeat.forEach(x => {
    const base = issues.filter(i => i.id === x.id)[0];
    /* ★ N27：自省只**计数**、不改规则给的等级；只有规则显式声明 `escalateOnRepeat`（今仅 `health.unobserved`）才抬（§四等级语义）。 */
    if (base) {
      base.repeated = x.rounds; base.baseLevel = base.level;
      if ((RULES.filter(r => r.id === x.id)[0] || {}).escalateOnRepeat) { base.level = base.level === "blocker" ? "blocker" : "warn"; base.escalated = true; }
      /* ★ 自省的**动作面**（方案 §四 N22）：升级后撤下 `force` 动作（它按定义就是"按下幂等守卫、再打一次上游"，
       *   实测第 17/18/19 轮连打三次、输出逐字相同）；幂等动作照发。 */
      const acts = base.actions || [], kept = acts.filter(a => !(a.args && a.args.force === true));
      if (kept.length !== acts.length) {
        base.actions = kept.concat([{ action: "agent.dossier", args: { topic: "repeat-force:" + base.id }, why: "`force` 动作连续 " + x.rounds + " 轮无效 ⇒ 不再重打上游（R6）；未配 --agent-cmd 时它是 `pending`（不算成功，也不叫收敛）" }]);
        base.title += "（自省：已撤下连续 " + x.rounds + " 轮无效的 `force` 动作，改交 agent/人工）";
      }
    }
    else issues.push({ id: "loop.repeat:" + x.id, focus: "robust", level: "warn", repeated: x.rounds, escalated: true, baseLevel: "info",
      title: "`" + x.id + "` 已连续 " + x.rounds + " 轮未消（自动修复无效）",
      evidence: "台账里最近 " + x.rounds + " 轮都命中同一条 ⇒ 升级为人工/agent 处理，别再加一轮同样的动作",
      actions: [{ action: "agent.dossier", args: { topic: "repeat:" + x.id }, why: "自动修复已被证明无效 ⇒ 交出去；**不许**因为「这一轮恰好没观测到它」就变成没有动作的「收敛」" }] });
  });
  issues.sort((a, b) => (LEVEL_RANK[a.level] - LEVEL_RANK[b.level]) || a.id.localeCompare(b.id));
  const counts = { blocker: 0, warn: 0, info: 0 }; issues.forEach(i => { counts[i.level]++; });
  const focusCounts = {};
  FOCUS.forEach(f => { focusCounts[f] = issues.filter(i => i.focus === f).length; });
  return { issues: issues, counts: counts, focusCounts: focusCounts };
}
/* ★ 给下游脚本的**结构化**诊断（`--json` 与台账同源）：只发 id 的话，"原生告警 vs 自省升级的稳态"下游分不清。
 *   ★ N45：`actionIds` 也一样 —— 只给 `actions` 的**条数**，下游分不清"这条 blocker 本来就没有动作"与
 *   "它的动作被本轮 `--skip` 排除掉了"（`scripts/loop.js` 的汇总要用这个区分，实测见方案 §九 N45）。
 *   ★ N95：**`title` 也要发** —— 它是这条诊断的**可读结论**（人看那一面 `loop_core` 打的就是它：
 *   `[level] id —— title`），而机器面此前**只有 id**：实测 `--once --dry --json` 里
 *   "整份 JSON 连「搬移口径」「停牌」「非交易日快照」这些**判读依据**都不出现"（都是 `title` 里的字）。
 *   后果与 §N8 同类：只读机器面的 agent 知道 `flow.carried` **这个名字**，却不知道这条规则自己写着
 *   "**非交易日快照 ⇒ 正常，不是数据问题**" ⇒ 会去修一个不是问题的问题。
 *   ⚠ 口径**原样透出**（`title` 是规则里唯一的可读结论，`diagnose()` 里已渲染成字符串），不在这里另写措辞。 */
const issueDetailOf = (issues) => (issues || []).map(i => ({ id: i.id, focus: i.focus, level: i.level, baseLevel: i.baseLevel || i.level, escalated: !!i.escalated, repeated: i.repeated || 0, actions: (i.actions || []).length, actionIds: (i.actions || []).map(a => a.action), title: String(i.title == null ? "" : i.title), evidence: String(i.evidence == null ? "" : i.evidence) }));
/** ★ N45：哪些 blocker 的可用动作**一个不剩地全被 `--skip` 排除**了 —— `scripts/loop.js` 的汇总靠它把
 *   "真的没有可用动作" 与 "有动作、但**人自己**跳过了" 分开（实测：空数据根上 13 个动作全被
 *   `--skip=data.chain-step` 排除 ⇒ 旧输出照样说"没有可用动作"）。放这里是为了**能单测边界**：
 *   部分跳过（不影响计划）不提、没有动作的不提、落在 `focus` 外的不提（那是 N44 那行的职责）。 */
function skippedBlockers(issueDetail, opts) {
  const o = opts || {}, skip = o.skip || [], focus = o.focus && o.focus.length ? o.focus : null, out = [];
  (issueDetail || []).forEach(i => {
    if (i.level !== "blocker" || (focus && focus.indexOf(i.focus) < 0)) return;
    const ids = i.actionIds || [];
    if (ids.length && ids.every(a => skip.indexOf(a) >= 0)) out.push({ id: i.id, actionIds: Array.from(new Set(ids)) });
  });
  return out;
}
function safe(fn, obs, ctx, id) {
  try { return String(fn(obs, ctx)); } catch (e) { return "（规则 " + id + " 的证据渲染失败：" + e.message + "）"; }
}

/** 连续命中统计：从最近一轮往回数，同一条 issue 连续出现的轮数 */
function repeats(obs, ctx) {
  const rounds = (ctx.ledger && ctx.ledger.rounds) || [];
  if (rounds.length < 2) return [];
  const ids = new Set();
  rounds.slice(-8).forEach(r => (r.issues || []).forEach(i => ids.add(i)));
  const out = [];
  ids.forEach(id => {
    const rule = RULES.filter(x => x.id === id)[0] || {};
    /* ★ N23/N29：`steady`（常态/成功类）与**自省自己的产物**（`loop.repeat:*`）都不进自省 —— 前者的"连续"不含信息，
     *   后者会在基础 id 掉出 8 轮窗口后自己变成"连续 ≥3 轮"、套娃成 `loop.repeat:loop.repeat:*`（实测可复现）；★ N26：`freshRequired` 的"连续"按观测到的轮次数。 */
    if (rule.steady || /^loop\.repeat:/.test(id)) return;
    let n = 0;
    for (let i = rounds.length - 1; i >= 0; i--) {
      const rr = rounds[i];
      if (rule.freshRequired && (rr.issues || []).indexOf("health.unobserved") >= 0) continue;
      if ((rr.issues || []).indexOf(id) < 0) break;
      n++;
    }
    if (n >= 3) out.push({ id: id, rounds: n });
  });
  return out;
}

/** 去重后的动作计划（保序；同一动作+参数只出一次；chain-step 之间按 STEPS 顺序） */
function plan(issues, opts) {
  const o = opts || {};
  const focus = o.focus && o.focus.length ? o.focus : FOCUS.slice();
  const skip = o.skip || [];
  const seen = {}, out = [];
  issues.forEach(i => {
    if (focus.indexOf(i.focus) < 0) return;
    if (i.level === "info" && i.actions.length === 0) return;
    i.actions.forEach(a => {
      if (skip.indexOf(a.action) >= 0) return;
      const k = a.action + ":" + JSON.stringify(a.args || {});
      if (seen[k]) return;
      seen[k] = 1;
      out.push({
        action: a.action, args: a.args || {}, why: a.why || "",
        from: i.id, focus: i.focus, level: i.level,
        freshRequired: !!i.freshRequired      /* A3：判据只在健康面里的动作，必须能重新取到健康面 */
      });
    });
  });
  return orderChainSteps(out, o.steps);
}

/**
 * ★ A8：多个 close_chain 步骤**必须按 `STEPS` 表下标执行**（旧实现按"等级+id"排 ⇒ `index` 会排在 `bars` 前，
 *   拿昨日大盘比今日个股：不报错、只**静默产错数据**）。这里只重排 chain-step，**槽位不动**（调用方还要用
 *   `level` 决定先修哪个）。判据与负向用例见方案 §四 A8。
 */
function orderChainSteps(list, steps) {
  if (!steps || !steps.length) return list;
  const idxOf = (item) => {
    const step = item.args && item.args.step;
    for (let i = 0; i < steps.length; i++) if (steps[i].key === step) return i;
    return steps.length;                       /* 未知步骤排最后 */
  };
  const slots = [];
  list.forEach((x, i) => { if (x.action === "data.chain-step") slots.push(i); });
  if (slots.length < 2) return list;
  const items = slots.map(i => list[i]).sort((a, b) => idxOf(a) - idxOf(b));
  slots.forEach((pos, k) => { list[pos] = items[k]; });
  return list;
}

/** 证据包渲染搬到了 `loop_brief.js`（文件长度棘轮：六个环路文件都是 0 行余量 ⇒ 按仓里做法拆），此处**再导出**，调用点不变 */
const { dossier } = require("./loop_brief.js");

module.exports = { RULES, FOCUS, LEVEL_RANK, diagnose, plan, orderChainSteps, dossier, repeats, recently, healthActions, gateActions, issueDetailOf, skippedBlockers };
