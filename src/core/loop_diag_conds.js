/* =============================================================================
 * loop_diag_conds.js — `loop_diag.RULES` 用的**叶子小工具**：判"是不是最近 / 缺口算不算大 / 是不是非交易日 /
 *   步骤取标签"，外加两个纯格式化函数。
 *
 * 为什么单列（2026-09-28，N122）：`loop_diag.js` 已到 **382 行 = 基线 378 + 容差 5 只剩 1 行**，
 *   而它还要继续长（诊断规则表是这套东西最常改的地方）。按本仓纪律（热点文件只许拆分）把**叶子**搬出来，
 *   主文件 `require` 回来再导出 ⇒ 调用点与 `DG.*` 的对外面**一字不改**（`test_loop.js` 直接调
 *   `DG.gateActions` / `DG.healthActions` / `DG.issueDetailOf`，所以"再导出"是硬要求）。
 *
 * ⚠ 只搬不改：这几条判据的语义、以及在 `RULES` 里的用法都原样。
 * ⚠ **唯一实现**的纪律照样守：`recently()` 仍然只是转调 `loop_observe.withinRecent`
 *   （A18：这里以前抄过第二份日期解析 —— 同一规则两份实现必然漂移）。
 * ==========================================================================*/
"use strict";
const OB = require("./loop_observe.js");   /* 「最近 N 天」的唯一实现（A18：别再抄一份日期解析） */

/* ---------- 纯格式化 ---------- */
const pct = (n, d) => (d ? Math.round(n * 1000 / d) / 10 : null);
const fmtList = (a, n) => (a.length <= (n || 4) ? a.join("、") : a.slice(0, n || 4).join("、") + " 等 " + a.length + " 项");

/* ---------- 规则用的小工具 ---------- */
/** 「某存档日是否落在最近 N 天内」—— 唯一实现在 `loop_observe.withinRecent`。 */
function recently(obs, date) { return OB.withinRecent(date, obs.now, obs.recentDays); }
/* "缺口"看**规模**：个别票（停牌、amount=0）本来就没有资金流数据（实测真故障 916/917、778/929，残留 1/792）。 */
/** ★ 2026-12-01：**非交易日 / 搬运副本不算缺口** —— 实测 `20261129` 是周六（`nonTrade=true`、`date=2026-11-27`），
 *  它的 1914 个空值只是周五那份的翻版，`history_backfill` 补不到（该日 `_backfill.flowPatched=0`）；把它算成缺口
 *  会让 blocker 与 `data.flow-gap` 动作指向一个**修不了**的日子。交易日缺口的判据一字不动。 */
const gapDay = (g) => !(g.nonTrade === true || g.partial === true);
const recentGaps = (obs) => obs.flow.gaps.filter(g => gapDay(g) && recently(obs, g.date));
function broadGap(g) { const rows = (g.coverage && g.coverage.have) || g.rows || 1; return g.missing >= 20 || g.missing / rows >= 0.05; }
const recentBroad = (obs) => recentGaps(obs).filter(broadGap);
/** ★ N249：**搬移要看来源日** —— `snapshot_core` 的"同日资金流继承"规则**只在同一交易日内**继承
 *  （它自己的注释：`mainFlow` 是**当日累计量**，同一天早先的读数仍然有效），并逐只写 `mainFlowCarriedFrom`。
 *  ⇒ `carriedFrom` 里全是**当天**就是"同日继承"（按该规则**有效**，不是数据问题），跨日才是真问题。
 *  ⚠ 旧实现只看 `carried > 0` 就报 warn 并写"mainFlow 来自**更早**的日期" —— 实测真数据根 `20260929`：
 *  929/929 行的 `mainFlowCarriedFrom` **就是当天**、`mainFlowSrc=eastmoney`，那句话是**假的**。 */
function flowCarriedSameDayOnly(obs) {
  const l = obs.flowLatest || {}, from = l.carriedFrom || {};
  const days = Object.keys(from).filter(d => d);
  return { only: Object.keys(from).length > 0 && days.length === 1 && days[0] === String(l.date || "") && !Number(l.carriedCrossDay || 0),
    days: days, text: days.length ? days.join("、") : "" };
}
/** ★ N250：**"口径"的真话在哪一格** —— 观测里有两个来源分布，读数不许把它们混成一个：
 *  · `src` = `dayStats` **逐行**数出来的（每一行的 `mainFlowSrc`，**就是本轮行内容**）；
 *  · `flowSources` = **文件级**标记（`snapshot_core.saveResult` 里那份）。
 *  旧生成器在**补写 `mainFlowSrc` 之前**算文件级那格 ⇒ 老存档会自相矛盾。实测 `20260929`：
 *  逐行 `{"eastmoney":929}` vs 文件级 `{"eastmoney":0,"sina":0,"none":929}` —— N249 已修**生成侧**
 *  （新快照不再矛盾），但**已存在**的存档不回溯重写 ⇒ 读数必须点名"以逐行源为准"，否则人读成"判据自相矛盾"
 *  （这正是 N249 那轮改完 `--dry` 的形态：证据里印着 `none:929`，结论却说"不是没取到真资金流"）。
 *  ⚠ 缺任一侧（老观测 / 坏字段）⇒ `mismatch:false` 且**不下结论**（判不了就不说，不猜）。 */
function flowSourceTruth(obs) {
  const l = obs.flowLatest || {}, row = l.src || null, file = l.flowSources || null;
  const nz = o => Object.keys(o || {}).filter(k => Number(o[k]) > 0).sort().join(",");
  const mismatch = !!(row && file) && nz(row) !== nz(file);
  return { row: row, file: file, mismatch: mismatch,
    text: "逐行源=" + (row ? JSON.stringify(row) : "（未观测）") + "；文件级 flowSources=" + (file ? JSON.stringify(file) : "（未标）") +
      (mismatch ? "（⚠ **两者不一致 ⇒ 以逐行源为准**：文件级那格是生成器在补写 `mainFlowSrc` **之前**算的旧值 —— N249 已修生成侧，老存档不回溯重写）" : "") };
}
/** ★ N260：**"缺了一部分"的步骤** —— 顶层 `products.missing` 的判据是"这一**步**一个产物都没有"（`newest == null`），
 *  于是"缺一半、另一半很新鲜"（实测 2026-09-30：只缺 `picks_data.js`、`picks_log.json` 是新的）**在诊断里一个字都没有**
 *  —— 观测层其实记着（`items[].missing`），只是没人读。**唯一实现**：诊断的判据、标题、证据、动作都调它。 */
const partialProducts = (obs) => (((obs || {}).products || {}).items || []).filter(x => (x.missing || []).length && x.newest != null);
/** ★ N262：**运行期状态步骤**的读数注记 —— 这类步骤的产物（如 `alerts` 的 `alerts_log.json`）由**长驻服务**随时追加，
 *  于是它**永远看着最新**：`ageDays` 小 **不代表**链跑到过它，也不许当别的步骤的参照点。
 *  实测 2026-09-30：服务 10 分钟 tick 写了一条期货异动告警 ⇒ 链 1.7 天没跑却报 8 个步骤「落后」+ 8 个重跑动作。 */
const liveNote = (it) => (it && it.live) ? "（⚠ **运行期状态步骤**：产物由长驻服务随时追加 ⇒ `ageDays`/「最新」都**不代表链跑过它**）" : "";
/** ★ 2026-10-08：**"看着旧、其实没有落下一个交易日"** 的注记 —— 判据是 `loop_cal_fresh` 的 `freshHoliday`
 *  （交易日历的节假日穷举表说了算，不是墙上时钟）。实测：国庆 10-04~10-07 休市，`leftside_watch.json` 停在 10-03
 *  ⇒ 旧口径报「3.9 天偏旧」并连催三轮，而它记的就是休市前最后一个交易日。**两个数都印**（墙上时钟 + 交易日）。 */
const freshNote = (it) => (it && it.fresh && it.fresh.freshHoliday)
  ? "（✓ 未跨过交易日：墙上时钟 " + it.ageDays + " 天，其中**交易日 0 天** —— 它写的是最近那个交易日（休市/周末/未到收盘都算这一档）⇒ **不是超期**）" : "";
/** ★ N267：落后的步骤里**窗口还没开**的那些 —— 它们"落后"是**在等窗口**（各步守卫要求本地 ≥15:05），不是掉队：
 *  服务**每 5 分钟**（快照成功后）就触发一整条收盘链，未到窗口的步骤会自报 `未到收盘时间` 秒过
 *  （实测 2026-09-30 09:29 那一轮只刷新了 character/backtest/futuresBars，其余 **8 步**停在 1.7 天前）。
 *  ⇒ 这类要降档为 **info** 且**不发重跑动作**（发了也只是 SKIP：台账第 35/36/49 轮已实测）。 */
const lagPending = (obs) => (((obs || {}).products || {}).laggingPending || []);
/** ★ N378/N379：**「这台机器怎么重启看板服务」的唯一实现** —— 两副面孔：
 *   · `prose`  给人看的文案（`server.stale` 的证据、`healthLinkNote`、`loop_brief` 证据包、待人工的提示档都取它）；
 *   · `argv`   **给执行器用的**命令（`loop_act_ops.js` 的重启动作取它，不另抄一份）。
 *  动机（实测 2026-10-03 本机）：这句话原先**三处各写一遍** `systemctl restart dashboard`，而这台 Windows 机器上
 *  **根本没有 systemd**（`deploy/register_task.ps1` 抬头第一句就写着"There is NO systemd here"），真正的形状是
 *  计划任务 `dsh-dashboard` + 包装脚本 `deploy\run_dashboard.cmd`；原文给的第二条建议 `node server.js` 在这台机器上
 *  **也会失败**（旧进程仍占着 8008 —— 2026-10-02 真踩过，见 `docs/roadmap.md` §578 ⑧，当时被误当成"代码挂了"排查了一阵）。
 *  给错命令的代价不是"少一句话"：照做的人会得出"重启过了/起不来是代码 bug"的错误结论。
 *  ⚠ `prose` 是**裸命令短语**（不带「重启：」前缀）—— 各消费点句式不同（「先把它起起来 —— X」「…不生效，重启：X」），
 *    前缀由它们自己写，才不会有「先把它起起来（重启（Windows）：…）」这种套娃。
 *  ⚠ 只有这一处许写 `systemctl` / `run_dashboard.cmd` / `dsh-dashboard` 这些字面量
 *    （`test_loop_manual_cli.js` §N378 的静态守卫钉着"全仓只此一处"，剥注释后扫）。
 *  ⚠ `platform`/`root`/`fsx` 全可注入 ⇒ 两条分支、以及"启动器在不在"都能单测。 */
function restartPlan(platform, root, fsx) {
  const p = String(platform == null ? process.platform : platform);
  if (p === "win32") {
    const rel = "deploy\\run_dashboard.cmd";
    const cmd = root ? require("path").join(String(root), "deploy", "run_dashboard.cmd") : rel;
    let exists = true;
    if (root && fsx && typeof fsx.existsSync === "function") { try { exists = fsx.existsSync(cmd); } catch (e) { exists = false; } }
    return { win: true, cmd: cmd, exists: exists, argv: ["cmd.exe", ["/c", cmd]],
      prose: "计划任务 `dsh-dashboard`：先 `schtasks /End /TN dsh-dashboard` 再 `schtasks /Run /TN dsh-dashboard`；没注册任务时用包装脚本 `" + rel + "` —— ⚠ **先停掉占着 8008 的旧进程**，直接再起一个 `node server.js` 会因端口被占而失败（见 roadmap §578 ⑧）" };
  }
  return { win: false, cmd: "systemctl", exists: true, argv: ["systemctl", ["restart", "dashboard"]],
    prose: "`systemctl restart dashboard`（systemd 服务，见 `deploy/dashboard.service`）或 `node server.js`（本机手工起的）" };
}
function restartHint(platform) { return restartPlan(platform).prose; }

/** ★ N266：健康面那句「行情快照已 N 分钟未更新（**服务可能已停止**）」把成因指向一个**在它自己的信道里不可能成立**的方向
 *  —— 这条是通过 `GET /api/health` 读到的，而那是**服务在跑时**才答得出来的（真停了那一步会记 `health.unobserved`）。
 *  实测 2026-09-30：pid 15140 活着、`alerts_log.json` 8 分钟前刚写（定时器在跑），而快照 **1105 分钟**没更新 ——
 *  生产上它当时印的正是这句。环路手里另有一份**独立**事实（`obs.server.alive` = pid 探活，N201）⇒ 两个方向都要说得出；
 *  服务状态**判不了**时**不许**替它断言"服务在跑"（判不了 ≠ 没事）。只在那句话真的出现时才补注，别每轮印一遍。 */
const healthLinkNote = (obs) => {
  const w = (obs || {}).health, s = (obs || {}).server || null;
  if (!(w && (w.items || []).some(x => /服务可能已停止/.test(String(x.text || ""))))) return "";
  if (s && s.alive === true) return "（⚠ 「**服务可能已停止**」这句在**这里不成立**：这条是通过 `GET /api/health` 读到的 —— 真停了那一步会记 `health.unobserved`；本机 pid " + (s.pid || "?") + " **探活=活** ⇒ 去查**抓取/落盘**那一环，别去重启服务）";
  if (s && s.alive === false) return "（⚠ 本机 pid " + (s.pid || "?") + " **探活=已停** ⇒ 「服务可能已停止」这句**成立**：先把它起起来 —— " + restartHint() + "）";
  return "（⚠ 服务进程**这一轮判不了**（没读到启动记录 / pid）⇒ 「服务可能已停止」这句**既没被证实也没被否证**，别当成结论）";
};
/** ★ N286：**"在等窗口" 有个隐含前提：链真的会被触发** —— 而链的触发挂在**外部条件**上：服务是「**快照成功后**跑一遍
 *  收盘链」（`server.js` 的 `onAfterSave`）。上游冷却 / 快照全失败时它**一次都不会触发** —— 实测 2026-09-30
 *  14:05–14:55：快照 90 分钟全失败、服务日志里 `[快照后] 收盘链完成` **0 次**，而环路照旧只写「8 个步骤**在等窗口** ⇒ 不是掉队」
 *  ⇒ 读的人会以为"过了 15:05 自己就好"，实际要等**上游恢复**（当天冷却到 15:44）。
 *  ⇒ 健康面出现「冷却 / 限流 / 熔断 / 抓取失败 / 未取到」这类字眼时，把这句话补成「**在等窗口 ≠ 会自己好**」。
 *  **唯一实现**：规则证据尾巴调它；**没有这类字眼时返回空串**（不许每轮印噪声）。
 *  ★ N288：冷却那段原文是 **UTC**（`冷却至 2026-09-30T05:39:32.589Z`），而运维读的是**本地**钟 —— 现场实测：
 *    环路自己的证据里写着 `05:39Z`、服务日志写着 `15:44`（本地），同一件事两个写法 ⇒ 人得自己加 8 小时。
 *    ⇒ 命中时顺手把那个 ISO **换成本地带偏移**（`tz.isoLocal`，与 `--status`/日志同一实现）并说清还剩多久；
 *    解析不到 ISO 时**只说原因、不编时间**（判不了 ≠ 现在）。时钟取 `obs.now`（观测自带）⇒ 判据可注入、不依赖真钟。 */
const snapBlockedNote = (obs) => {
  const o = obs || {}, w = o.health;
  const hit = ((w && w.items) || []).map(x => String((x && x.text) || "")).filter(t => /冷却|限流|熔断|抓取全部失败|抓取失败|未取到/.test(t));
  if (!hit.length) return "";
  const iso = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/.exec(hit.join(" "));
  const end = iso ? Date.parse(iso[1]) : NaN;
  const mins = isFinite(end) ? Math.round((end - (o.now || Date.now())) / 60000) : NaN;
  const when = isFinite(end) ? "（冷却结束 **" + require("../shared/tz.js").isoLocal(new Date(end)) + "**" +
    (mins > 0 ? "，还剩约 " + mins + " 分钟" : "，**已到点** ⇒ 下一轮应当已恢复") + "）" : "（⚠ 那句话里**没有可解析的冷却时刻** ⇒ 判不了还剩多久，别自己算）";
  return "（⚠ **在等窗口 ≠ 会自己好**：链的触发挂在「**快照成功后**」（服务端 `onAfterSave`）—— 健康面现在报的是「" +
    hit[0].slice(0, 40) + "」⇒ 上游恢复前**一次都不会触发**，等到 15:05 也不会自己好 ⇒ " + when + "，或人工补跑（R6：别为此反复打上游））";
};
/* 非交易日快照（`nonTrade` 由 loop_observe.dayStats 判：存档自标 `nonTrade` 或自报 date 早于文件名） */const isNonTrade = (obs) => !!(obs.flowLatest && obs.flowLatest.nonTrade);
/** ★ N213：`flow.carried` 的**判据分档** —— 日历说它是交易日 / 日历说是非交易日 / **日历只判不了、
 *  靠存档自标** / **两边都判不了**。第三、四类最容易说错话：`trading_days.nonTradeOf()` 在"日历知识边界
 *  之外"（实测：日历末日 `2026-09-28` 而存档是 `20260929`）返回 `{nonTrade:存档自标, src:"日历不可用 ⇒ …"}`，
 *  旧文案却接着写"当天**是交易日**却几乎全搬移" ⇒ **同一句证据自相矛盾**（读它的人会以为判据搞错了）。 */
function flowCarriedCase(obs) {
  const l = obs.flowLatest || {}, src = String(l.calSrc || "");
  /* ⚠ 只认**正面证据**：没有"日历：交易日"这一句就不许说"是交易日"（来源缺失/写法变了 ⇒ 一律判不了） */
  if (!l.nonTrade) return /日历：交易日/.test(src) ? "tradingday" : "undecidable";
  return /日历：非交易日/.test(src) ? "nontrade-cal" : "nontrade-arch";
}
/** 标题里的括注（四种分档各说各的，**不许**把"判不了"说成"是交易日"；★ N249：**同日继承**另算一档） */
function flowCarriedTitleNote(obs) {
  const sd = flowCarriedSameDayOnly(obs);
  if (sd.only) return "（**同日继承**：搬移自 " + sd.text + " 更早一份快照 ⇒ 按 `snapshot_core` 的规则**有效**，不是数据问题）";
  return { "tradingday": "（mainFlow 来自更早的日期）",
    "nontrade-cal": "（**非交易日快照** ⇒ 正常，不是数据问题）",
    "nontrade-arch": "（**非交易日快照**（存档自标）⇒ 正常，不是数据问题）",
    "undecidable": "（mainFlow 来自更早的日期；**是否交易日判不了** ⇒ 见证据）" }[flowCarriedCase(obs)];
}
/** 证据的结论句：只说**判据支持得住**的那部分（carried/rows 与 flowSources 与"是否交易日"无关） */
function flowCarriedEvidenceTail(obs) {
  const l = obs.flowLatest || {}, c = flowCarriedCase(obs), sd = flowCarriedSameDayOnly(obs);
  if (sd.only) return " ⇒ " + l.carried + "/" + l.rows + " 行的 `mainFlowCarriedFrom` **就是当天**（" + sd.text +
    "）⇒ 这是 `snapshot_core` 的**同日继承**（当日累计量在同一天更早的快照里取到过），**不是**「没取到真资金流」" +
    "（跨日搬移才需要查上游/降级链）";
  if (c === "tradingday") return " ⇒ 当天**是交易日**却几乎全搬移，行数看着 100% 覆盖、其实没真取到资金流（只看行数的体检看不见这件事）";
  if (c === "nontrade-cal") return " ⇒ 当天是**非交易日**（日历判）⇒ 没有新报价，搬移是不可能避免的";
  if (c === "nontrade-arch") return " ⇒ 日历判不了这一天，**存档自标非交易日** ⇒ 按 N11 视为正常（依**存档自标**，日历没确认过）";
  return " ⇒ **是否交易日判不了**（日历的知识边界之外、存档也没自标）；但 " + l.carried + "/" + l.rows +
    " 全为搬移口径" + (sd.days.length ? "（来源日：" + sd.text + (l.carriedCrossDay == null ? "" : "，跨日 " + Number(l.carriedCrossDay) + " 行") + "）" : "、flowSources 全 none") +
    " ⇒ 当天**确实没取到真资金流** —— 这一条与是否交易日无关（先按数据问题看：查上游/降级链）";
}
function stepOf(obs, key) { return (obs.products.items.filter(x => x.key === key)[0]) || { key: key }; }
function stepLabel(obs, key) { return stepOf(obs, key).label || key; }

/* ---------- ★ N214：`flow.missing-old` 用**与最近缺口同一套规模判据** ----------
 * 旧实现：窗口外的缺口**一律 warn** + 证据尾永远挂着"需要时人工跑 `history_backfill --flow-gap`"。
 * 而同一个现象（**一只停牌票**没有资金流，实测 `20260915（1/792）`）在**最近缺口**那条里是 info +
 * "占比 <5% 且 <20 只 ⇒ 循环不为它打上游（R6）、无数据可补" ⇒ 两条规则对同一事实给出**相反的分档与建议**，
 * 而"老的"那一档恰恰更不可行动（停牌票 backfill 也补不到）。现在两边共用 `broadGap`（唯一实现）。 */
const oldGaps = (obs) => obs.flow.gaps.filter(g => gapDay(g) && !recently(obs, g.date));
const oldBroad = (obs) => oldGaps(obs).filter(broadGap);
function missingOldTitle(obs) {
  const all = oldGaps(obs), b = oldBroad(obs);
  return "另有 " + all.length + " 个**较早**的存档日" + (b.length ? "主力净流入为空" : "只有**个别票**缺资金流（多为停牌：amount=0，无数据可补）");
}
function missingOldEvidence(obs) {
  const b = oldBroad(obs);
  const list = oldGaps(obs).map(g => g.date + "（" + g.missing + "/" + g.rows + (broadGap(g) ? "，**规模缺口**" : "，个别票/停牌") + "）").join("；");
  return list + (b.length
    ? " —— 按 R6 **不自动抓**（陈年缺口反复打上游只会更封）⇒ 其中**规模缺口**那几天值得人工跑 `node src/server/history_backfill.js --flow-gap`"
    : " —— 占比 <5% 且 <20 只 ⇒ 与「最近缺口」同一口径：**不打上游**（R6：越重试越封），停牌票 backfill 也补不到 ⇒ 只留证");
}

/** ★ N296：健康面报「明日作战单落后」时，说清**它不是收盘链的活**（唯一判据 = 健康面原文，不重算）。
 *  动机：环路旧映射发 `data.chain-step[picks]`（why 写"作战单由 picks 一步产出"）⇒ 实测 2026-09-30 第 50 轮
 *  picks 自报 SKIPPED、issue 照旧、产物没前进 ⇒ 那一轮被 L1 判 **failed**（退出码 1），而这条动作**结构上永远清不掉它**。 */
function nightPlanNote(obs) {
  const t = ((obs && obs.health && obs.health.items) || []).filter(x => x.level !== "ok").map(x => x.text).join(" ");
  if (!/明日作战单落后/.test(t)) return "";
  return " —— ⚠ **明日作战单不在收盘链的 13 步里**：它由**服务端**在当天 **22:00 后**生成（`boot_timers.js` 的夜窗 tick → `night_core.refresh`，窗口判定在 `night_schedule.js`；`NIGHT_OFF=1` 会关掉它），"
    + "所以 22:00 之后仍落后 ⇒ 先看服务在不在（pid 探活那一条）与 `NIGHT_OFF`，人工补：`node src/core/night_core.js`（会打美股/期货上游，R6：别反复重试）";
}

module.exports = { pct, fmtList, recently, recentGaps, broadGap, recentBroad, isNonTrade, flowCarriedCase, flowCarriedSameDayOnly, flowSourceTruth, partialProducts, liveNote, freshNote, lagPending, restartPlan, restartHint, snapBlockedNote, nightPlanNote, healthLinkNote, flowCarriedTitleNote, flowCarriedEvidenceTail, oldGaps, oldBroad, missingOldTitle, missingOldEvidence, stepOf, stepLabel };
