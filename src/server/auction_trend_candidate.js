/* =============================================================================
 * auction_trend_candidate.js — 「竞价轨迹形态 → 信号方向」的**预注册待裁决项**（只登记，不改动作）
 *
 * 为什么单列一份登记：把 `auction_spark.trendOf` 的形态（尾盘抢筹/竞价拉升/竞价砸盘/平稳）
 *   接进竞价页 `signalOf` 的买卖方向，是**信号类改动**（不是改描述）。没有登记就按读数随手改，
 *   等于拿**同一段竞价历史**做第二次筛选（多重比较）—— 项目纪律禁止。
 *   所以走**预注册走查**：先把假设 / 通过线 / 冻结日 / 收益口径写死，此后只在新样本上复核；
 *   通过前**不改 `signalOf`**，通过后仍需一次人工提交（与 `LS_TIGHT_CANDIDATE` / `SIDE_GATES` 同一套约定）。
 *
 * ⚠ 本模块**没有任何生产路径读它**（与 LS_TIGHT_CANDIDATE 的 note 同款）：只作登记与复核靶子。
 *   静态守卫在 `test/test_auction.js` §12 —— 谁把形态直接接进 `signalOf` 的买卖方向、又没走完走查，
 *   那条会立刻红。
 *
 * 四个形态 → 信号方向（各自独立假设，方向是「赌注」不是结论，冻结日后新样本判）：
 *   尾盘抢筹（09:22 后量占比≥40% 且价升）→ **买入**：次日净超额 > 0（资金抢筹、非拉高出货）
 *   竞价拉升（chgPct > 0.5）→ **买入**：次日净超额 > 0（竞价段走强 = 强势启动、次日延续）
 *   竞价砸盘（chgPct < −0.5）→ **回避**：次日净超额 < 0（竞价段走弱 = 弱势延续）
 *   平稳（|chgPct| ≤ 0.5）→ **观望**：次日净超额无显著偏离 0（非重叠 |t| < 2 ⇒ 确认维持观望）
 *   ⚠ 「砸盘 → 回避」是顺势赌注；若数据反着走（超跌反弹），如实记反例、不落地，不悄悄翻方向。
 *
 * 收益口径（冻结，不许事后调）：
 *   入场 = 竞价日 D 收盘；出场 = 次日 D+1 收盘；单只收益 = c[D+1]/c[D] − 1。
 *   池内净超额 = 单只收益 − 当日全部有收益样本的均值（同一天配对，d = 收益 − 基准）。
 *   数据源：`auction_history/<D>.json` 的 pro.entries（code + summary + rows）+ `daily_bars.js`（c 序列，末根 = BARS_META.last）。
 *   ⚠ daily_bars 只有收盘价、无逐日开盘，故入场取「竞价日收盘」而非「次日开盘」——口径在此冻结。
 *
 * 通过线（判据 = 冻结日之后的新样本；冻结日之前都是训练段）：
 *   buy/sell：净超额 >0 / <0 ∧ 非重叠窗口 ≥ 12 ∧ 两半段同号 ∧ 非重叠 |t| ≥ 2
 *   neutral：净超额非重叠 |t| < 2（无显著方向性 ⇒ 确认维持观望）
 * ==========================================================================*/
"use strict";
const path = require("path");
const AA = require("./auction_archive.js");

const FROZEN_AT = "2026-11-19";   /* 冻结日：之前的数据是训练段；之后才是判据样本 */
const MIN_WINDOWS = 12, MIN_TINDEP = 2, H = 3;

/** 各方向通过线（方向符号不同，其余同款）。neutral = 无显著方向性，判据是「不显著」而非「同号」+「|t|≥2」。 */
function critOf(dir) {
  if (dir === "buy") return "冻结日之后的新样本：净超额 > 0 ∧ 非重叠窗口 ≥ " + MIN_WINDOWS + " ∧ 两半段同号 ∧ 非重叠 |t| ≥ " + MIN_TINDEP;
  if (dir === "sell") return "冻结日之后的新样本：净超额 < 0 ∧ 非重叠窗口 ≥ " + MIN_WINDOWS + " ∧ 两半段同号 ∧ 非重叠 |t| ≥ " + MIN_TINDEP;
  return "冻结日之后的新样本：净超额非重叠 |t| < " + MIN_TINDEP + "（无显著方向性 ⇒ 确认维持观望）";
}

const CANDIDATES = [
  {
    key: "auctionTrendGrab", direction: "buy", trigger: "09:22 后量增量占全天 ≥40% 且该段价升",
    label: "竞价形态：尾盘抢筹 → 买入方向",
    hypothesis: "尾盘抢筹候选的次日池内净超额 > 0，且非重叠 |t| ≥ 2（不是尾盘拉高出货）",
    entry: "竞价日 D 收盘", exit: "次日 D+1 收盘", benchmark: "当日全部有收益样本的均值（同一天配对）",
    criteria: critOf("buy"), status: "走查中（待样本）",
    note: "默认 `signalOf` 一行未动；本模块只作登记与复核靶子，没有任何生产路径读它。"
  },
  {
    key: "auctionTrendRally", direction: "buy", trigger: "chgPct > 0.5",
    label: "竞价形态：竞价拉升 → 买入方向",
    hypothesis: "竞价拉升候选的次日池内净超额 > 0，且非重叠 |t| ≥ 2（竞价段走强 = 强势启动、次日延续）",
    entry: "竞价日 D 收盘", exit: "次日 D+1 收盘", benchmark: "当日全部有收益样本的均值（同一天配对）",
    criteria: critOf("buy"), status: "走查中（待样本）",
    note: "默认 `signalOf` 一行未动；本模块只作登记与复核靶子，没有任何生产路径读它。"
  },
  {
    key: "auctionTrendDump", direction: "sell", trigger: "chgPct < −0.5",
    label: "竞价形态：竞价砸盘 → 回避方向",
    hypothesis: "竞价砸盘候选的次日池内净超额 < 0，且非重叠 |t| ≥ 2（竞价段走弱 = 弱势延续）；⚠ 若数据显示超跌反弹，记反例不落地",
    entry: "竞价日 D 收盘", exit: "次日 D+1 收盘", benchmark: "当日全部有收益样本的均值（同一天配对）",
    criteria: critOf("sell"), status: "走查中（待样本）",
    note: "默认 `signalOf` 一行未动；本模块只作登记与复核靶子，没有任何生产路径读它。"
  },
  {
    key: "auctionTrendFlat", direction: "neutral", trigger: "|chgPct| ≤ 0.5",
    label: "竞价形态：平稳 → 观望方向",
    hypothesis: "平稳候选的次日池内净超额无显著偏离 0（非重叠 |t| < 2）⇒ 确认维持观望、不接方向",
    entry: "竞价日 D 收盘", exit: "次日 D+1 收盘", benchmark: "当日全部有收益样本的均值（同一天配对）",
    criteria: critOf("neutral"), status: "走查中（待样本）",
    note: "默认 `signalOf` 一行未动；本模块只作登记与复核靶子，没有任何生产路径读它。"
  }
];

/** 读某日存档的 pro.entries（缺失/坏 ⇒ null）。 */
function entriesOf(dir, date) {
  const day = AA.readDay(dir, date);
  if (day.missing || !day.pro || !Array.isArray(day.pro.entries)) return null;
  return day.pro.entries;
}

/** 近 N 个交易日的竞价存档日期（倒序，最新在前；不含未来）。 */
function historyDays(dir, today) {
  const fs = require("fs");
  const p = path.join(dir || ".", AA.DIR_NAME);
  let names = [];
  try { names = fs.readdirSync(p).filter(f => /^\d{8}\.json$/.test(f)); } catch (e) { return []; }
  return names.map(f => f.slice(0, 8)).sort().reverse().filter(d => d <= String(today || "").replace(/-/g, ""));
}

/** 复核：数「冻结日之后」的交易日窗口数。现在只如实报样本缺口，不算统计量。 */
function verify(dir, today) {
  const days = historyDays(dir, today);
  const frozen8 = FROZEN_AT.replace(/-/g, "");
  const newDays = days.filter(d => d > frozen8);   /* 冻结日之后的纯新样本 */
  const verdict = newDays.length >= MIN_WINDOWS
    ? "可判（待接算统计量）"
    : "待样本（还差约 " + (MIN_WINDOWS - newDays.length) + " 个交易日）";
  return {
    today: today, frozenAt: FROZEN_AT, historyTotalDays: days.length,
    newSampleDays: newDays, minWindows: MIN_WINDOWS, verdict: verdict,
    candidates: CANDIDATES.map(c => ({ key: c.key, direction: c.direction, trigger: c.trigger, status: c.status, verdict: verdict }))
  };
}

module.exports = { CANDIDATES, FROZEN_AT, MIN_WINDOWS, MIN_TINDEP, H, historyDays, entriesOf, verify };

/* ---------- CLI：--list / --verify（入参闸门唯一实现 cli_flags） ---------- */
if (require.main === module) {
  const KNOWN = ["--list", "--verify", "--help", "-h"];
  const g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/auction_trend_candidate.js [--list|--verify]");
  if (g.exit !== null) process.exit(g.exit);
  const DATA = require("../../data_root.js").DATA;
  const args = process.argv.slice(2);
  if (args.indexOf("--list") >= 0) {
    console.log(JSON.stringify(CANDIDATES, null, 1));
  } else {
    const v = verify(DATA, require("../shared/day_key.js").ymdLocal(new Date()));
    console.log("竞价趋势形态 → 信号方向 预注册复核（只读，4 个形态各独立假设）");
    console.log("  冻结日 " + v.frozenAt + " · 竞价历史 " + v.historyTotalDays + " 天 · 冻结后新样本 " + v.newSampleDays.length + " 天");
    v.candidates.forEach(c => console.log("  " + c.key + "（" + c.direction + "，触发 " + c.trigger + "）→ " + c.verdict));
    process.exit(0);
  }
}
