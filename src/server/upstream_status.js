/* =============================================================================
 * upstream_status.js — 「数据源凭据 / 付费额度」的只读组装（★ 2026-12-01）
 *
 * 为什么要有它（实测）：
 *   `/api/health` 只看得见**文件里的数**，看不见**进程里有没有凭据**。2026-11-30 22:47 那份快照写着
 *   `ftFlow.skipped="未配置 FTSHARE_API_KEY"`，而同一天 `ashare_usage.json` 记着 **1409 次付费调用**
 *   —— 两把 key 写在**同一个 `.env`**，读的人只能猜"到底是没配、还是配了进程没读到"。
 *   这层把"猜"变成"看得见"：只回**布尔与计数**，永不回值、前缀或长度。
 *
 * 纪律：
 *   ① **只回有无** —— `envOf()` 的返回值可以整体打印/落盘/进日志；
 *   ② 读不到就 **null**（不猜 0、不假装有），`paidToday()` 对缺失/坏文件一视同仁；
 *   ③ 分档按**后果**：FTShare 缺 ⇒ warn（资金流缺口只能逐只新浪补，全池约 15 分钟）；
 *     付费行情缺 ⇒ info（只是最后兜底与 PE 日频不可用，主链照常）；
 *   ④ 文案里**不写 Markdown**（健康横幅按纯文本渲染，`**` 会原样显示 —— 见 chips 那处教训）。
 *
 * 注入面：`opts.env` / `opts.dir` / `opts.deps.fs` ⇒ 测试零文件系统依赖。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const FTS_NAME = "FTSHARE_API_KEY";
/* 付费源的 key：本仓以 `ASHAREAPI_KEY` 为准，兼容 SDK 自己的变量名（与 ashare_source.js 同口径） */
const ASH_NAMES = ["ASHAREAPI_KEY", "ASHARE_API_KEY"];

/** 进程环境里两把 key 有没有 —— `{ftshare:boolean, ashare:boolean}`（**不含任何值**）。 */
function envOf(env) {
  const e = env || process.env;
  const has = (k) => !!String(e[k] == null ? "" : e[k]).trim();
  return { ftshare: has(FTS_NAME), ashare: ASH_NAMES.some(has) };
}

/** 今日付费调用用量（读 `<数据根>/ashare_usage.json`）；读不到 / 形状不对 ⇒ `null`。 */
function paidToday(dir, deps) {
  const fsx = (deps && deps.fs) || fs;
  let txt;
  try { txt = fsx.readFileSync(path.join(String(dir || ""), "ashare_usage.json"), "utf8"); }
  catch (e) { return null; }
  try {
    const j = JSON.parse(txt);
    if (!j || j.day == null) return null;
    return { day: String(j.day), used: Number(j.used) || 0 };
  } catch (e) { return null; }
}

/** 纯函数：`{ftshare, ashare}` + 用量 → `[{level,text}]`（与 badge_clock/upstream_patrol 同形的 items）。 */
function itemsOf(state, paid) {
  const s = state || {}, out = [];
  const paidTxt = paid ? "（付费今日已用 " + paid.used + " 次 · " + paid.day + "）" : "（付费用量台账读不到）";
  if (s.ftshare && s.ashare) out.push({ level: "ok", text: "数据源凭据：FTShare ✓ · 付费行情 ✓" + paidTxt });
  if (!s.ftshare) out.push({ level: "warn", text: "FTShare 未配置（FTSHARE_API_KEY）：资金流缺口只能逐只新浪补（全池约 15 分钟，且口径是新浪）⇒ 在 .env 补上后重启服务" });
  if (!s.ashare) out.push({ level: "info", text: "付费行情未配置（ASHAREAPI_KEY）：快照的最后兜底与 PE 日频任务不可用（主链不受影响）" });
  return out;
}

/** 并入 `/api/health` 载荷：写 `upstream.env` / `upstream.paidToday`，并按后果追加 items。 */
function applyTo(out, opts) {
  if (!out) return out;
  const o = opts || {};
  const dir = o.dir || require("../../data_root.js").DATA;
  const state = envOf(o.env), paid = paidToday(dir, o);
  out.upstream = out.upstream || {};
  out.upstream.env = state;
  out.upstream.paidToday = paid;
  const extra = itemsOf(state, paid);
  if (!extra.length) return out;
  out.items = (out.items || []).concat(extra);
  if (extra.some(x => x.level === "warn") && out.level === "ok") out.level = "warn";
  const bad = out.items.filter(x => x.level !== "ok");
  if (bad.length) out.headline = bad[0].text + (bad.length > 1 ? " 等 " + bad.length + " 项" : "");
  return out;
}

module.exports = { FTS_NAME, ASH_NAMES, envOf, paidToday, itemsOf, applyTo };
