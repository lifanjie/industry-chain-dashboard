/* =============================================================================
 * picks_wf.js — **滚动前进（walk-forward）协议**（P2 第 16 步从 picks_core.js 拆出，113 行）
 *
 * 内容（原样搬运，逐字节未改）：`WF_NAME` · `wfPath` · `loadWalkforward` · `saveWalkforward` ·
 *   `wfSeries`（逐日「新进组」池内超额序列）· `walkforward`（单候选评估）· `walkforwardAll`（多候选）。
 *
 * 为什么合成一族：文件头那段「预注册 + 滚动」协议就是这几个函数**合起来的语义** ——
 *   规则在 frozenAt 冻结，此后只在新样本上复核；序列（wfSeries）、判据（walkforward）、
 *   多候选遍历（walkforwardAll）与落盘（load/save）任何一块单独搬走，读起来都不再是那份协议。
 * 两条自我约束（注释里原文保留）：① 判定用**非重叠 t**；② 只评估、不自动改 CFG.variant。
 * `--group=…` 量出「② = 0」；③ 的 fs/path/TZ/DIR 自取，③b 也自取：
 *   `panelDays`/`profileOf`/`selectTop`（picks_engine）· `wfStats`（picks_tools）· `fmtPctAny`（picks_boards）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = require("../../data_root.js").DATA;   /* 数据/台账目录（WF_NAME 与台账同根） */
const TZ = require("../shared/tz.js");
const Engine = require("./picks_engine.js");
const Tools = require("./picks_tools.js");
const Boards = require("./picks_boards.js");
const RowStore = require("./rowstore.js");         /* ★ L5：滚动评估算完即释放列存 */
const panelDays = Engine.panelDays, profileOf = Engine.profileOf, selectTop = Engine.selectTop;
const wfStats = Tools.wfStats, fmtPctAny = Boards.fmtPctAny;

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null;
const REQUIRED = ["CFG"];
const depValue = { CFG: () => CFG };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_wf.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}
/* ============================================================================
 * 滚动前进（walk-forward）协议 —— 让"默认规则该不该换"有一个**有终点的流程**
 *
 * 为什么需要它：现行判据是一次性 50/50 切分，而 auto 卡在"前半段 > 0"上的值是 **−0.01%**。
 * 按现行判据它永远不转正，而这段数据切完了就是切完了 —— 没有机制去积累新样本。
 * 本函数把判据变成**预注册 + 滚动**：规则在 frozenAt 冻结，此后只在新样本上复核。
 *
 * ★ 两条自我约束：
 *   ① 判定用**非重叠 t**（日级 t 在 h>1 时被系统性高估，实测同数据 3.04 vs 1.34）；
 *   ② 只评估、不自动改 CFG.variant（改生产默认值必须是一次有人复核的提交）。
 * ==========================================================================*/
const WF_NAME = "walkforward.json";
function wfPath(dir) { return path.join(dir || DIR, WF_NAME); }
function loadWalkforward(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(wfPath(dir), "utf8"));
    if (!j || !Array.isArray(j.evals)) throw new Error("evals 不是数组");
    return j;
  } catch (e) { return { updated: null, protocol: null, evals: [] }; }
}
function saveWalkforward(dir, wf) {
  /* 只保留最近 200 次：一天一次的话也够五年，且不会让文件无限膨胀 */
  const out = { updated: TZ.isoLocal(), protocol: wf.protocol || CFG.WALKFORWARD, evals: (wf.evals || []).slice(-200) };
  fs.writeFileSync(wfPath(dir), JSON.stringify(out, null, 1), "utf8");
  return { saved: true, path: wfPath(dir), evals: out.evals.length, bytes: fs.statSync(wfPath(dir)).size };
}
/* 逐日「新进组」池内超额序列 —— **必须与 panelReport 的定义逐字一致**，否则滚动评估的
 * 数字与既有判据（shortPlan 的 auto 门）不可比，记录下来的"通过/不通过"就是另一回事。
 *   · 组定义：`streakAt` 连续入选计数，streak ≤ 1 = 新进（与 panelReport 的 k="new" 同源）；
 *   · **首日 warmup 剔除**：第一天的"是否新进"不可知，项目禁用清单里明令禁止把它当新进；
 *   · 连榜状态**跨冻结线连续累计**再按日期切分 —— 否则冻结后第一天会被误标成"新进"。 */
function wfSeries(built, H, ctx) {
  const out = [];
  const streakAt = {};
  built.days.forEach((day, di) => {
    const sel = {};
    selectTop(day.rows, CFG.top).forEach(r => { sel[r.code] = 1; });
    Object.keys(streakAt).forEach(c => { if (!sel[c]) delete streakAt[c]; });
    Object.keys(sel).forEach(c => { streakAt[c] = (streakAt[c] || 0) + 1; });
    if (di === 0) return;                                   // warmup：首日不算
    const v = day.rows.filter(r => sel[r.code] && streakAt[r.code] <= 1)
      .map(r => r["e" + H]).filter(x => x != null && isFinite(x));
    /* ★ 池化口径要**收全部有值的天**（哪怕当天只有 1 只），否则均值与 panelReport 的
     *   `groups["new"][h].exc` 对不上；只有"日级 t"才需要"当天 ≥3 只"的过滤。 */
    if (v.length) out.push({ di: di, date: String(ctx.ymdOf ? ctx.ymdOf(day.i) : ""), vals: v,
      exc: v.length >= 3 ? v.reduce((a, x) => a + x, 0) / v.length : null });
  });
  return out;
}
function walkforward(ctx, opts) {
  const o = opts || {};
  const W = CFG.WALKFORWARD;
  const variant = o.variant || W.variant;
  /* ★ horizons 必须走**短线 profile 的默认**（[1,3,5]，maxH=5）。
   *   传更长的期限（如 20）会把 `end = n-1-maxH` 往前挪、面板日变少，
   *   于是这里算出的数字与 shortPlan 的 auto 门**不是同一批天**，记录下来的
   *   "通过/不通过"就与既有判据不可比。 */
  const built = panelDays(ctx, { variant: variant });
  if (built.error) return { error: built.error };
  const H = profileOf({ profile: "short" }).mainH;          // 主口径 3 日（与短线板一致）
  const frozenAt = o.frozenAt || W.frozenAt;
  const series = wfSeries(built, H, ctx);                   // 连榜状态跨线累计，再按日期切分
  const MID = Math.floor(built.days.length / 2);            // 与 panelReport 同一半段边界
  const trainS = series.filter(x => !frozenAt || x.date <= frozenAt);
  const freshS = series.filter(x => frozenAt && x.date > frozenAt);
  const train = wfStats(trainS, H, MID);
  const fresh = wfStats(freshS, H, Math.floor(freshS.length / 2));
  /* 判据（全部来自 CFG.WALKFORWARD，不许在别处另写一份） */
  const miss = [];
  if (fresh.windows < W.minWindows) miss.push("新样本非重叠窗口 " + fresh.windows + " < " + W.minWindows);
  if (!(fresh.mean > 0)) miss.push("新样本超额 " + fmtPctAny({ exc: fresh.mean }) + " ≤ 0");
  if (!(fresh.h1 > 0)) miss.push("新样本前半 " + fmtPctAny({ exc: fresh.h1 }) + " ≤ 0");
  if (!(fresh.h2 > 0)) miss.push("新样本后半 " + fmtPctAny({ exc: fresh.h2 }) + " ≤ 0");
  if (!(fresh.tIndep != null && fresh.tIndep >= W.minTIndep)) {
    miss.push("新样本非重叠 t " + (fresh.tIndep == null ? "—" : fresh.tIndep) + " < " + W.minTIndep);
  }
  const passed = miss.length === 0;
  const lastDate = String((ctx.meta && ctx.meta.last) || "").slice(0, 10);
  RowStore.release(built.days, ctx);                 /* L5：记录只留统计量/日期 */
  return {
    date: lastDate, variant: variant, mainH: H,
    /* ★ 每个候选**自带的**冻结日必须随记录一起落盘：顶层 protocol.frozenAt 是主候选的日期，
     *   多候选下它不再能代表这一条记录用的是哪条线（共用会把"后来才提的规则"追认成早就冻结）。 */
    frozenAt: frozenAt, candidateNote: o.candidateNote || null,
    protocol: W,
    trainDisc: { from: null, to: frozenAt }, newDisc: { from: frozenAt, to: lastDate },
    train: train, fresh: fresh,
    passed: passed,
    reason: passed
      ? "新样本过全部预注册判据（窗口 ≥" + W.minWindows + "、超额与两半段 > 0、非重叠 t ≥ " + W.minTIndep + "）"
        + " → **建议把默认排序改为 " + variant + "**（仍需一次人工提交）"
      : (fresh.days === 0
        ? "frozenAt(" + frozenAt + ") 之后**尚无新样本** → 判据不成立，按项目原则只能继续挂起（不转正）"
        : "未过：" + miss.join("；")),
    note: "判定口径：top" + CFG.top + " **新进组**（连榜 ≤1 天，首日 warmup 已剔除）· " + H +
      " 日 · 池内超额（减当日全池均值）· 非重叠 t。规则映射已在 frozenAt=" + frozenAt + " 冻结，" +
      "本协议只评估、不改默认值。"
  };
}
/* 对**全部已登记候选**各评估一次（第三十五轮起 CFG.WALKFORWARD.candidates 是多候选）。
 * 为什么需要它：协议的判据是"在纯新样本上复核"，而**每个候选的冻结日不同** ——
 * 一次只评一个候选，就得有人记得换 o.variant 再跑一遍，记录里就会缺项。
 * 契约：返回数组，第 [0] 个 = 主候选（= 顶层 variant），与既有单候选调用逐字一致。 */
function walkforwardAll(ctx, opts) {
  const W = CFG.WALKFORWARD;
  const list = (Array.isArray(W.candidates) && W.candidates.length)
    ? W.candidates : [{ variant: W.variant, frozenAt: W.frozenAt }];
  return list.map(c => {
    const r = walkforward(ctx, Object.assign({}, opts, {
      variant: c.variant, frozenAt: c.frozenAt, candidateNote: c.note }));
    r.candidateNote = c.note || null;
    return r;
  });
}

module.exports = { init, WF_NAME, wfPath, loadWalkforward, saveWalkforward, wfSeries, walkforward, walkforwardAll };
