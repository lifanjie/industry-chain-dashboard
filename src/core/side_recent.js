/* =============================================================================
 * side_recent.js — 三条侧别通道的「近 N 个交易日留痕」（**唯一实现**）
 *
 * 为什么需要（2026-10-01 用户目标实测）：用户点名的 7 只「近期大涨却都没买到」的票，逐日回放
 *   `leftside_core.compute()` 发现**全都亮过信号** —— 漏的不是"发现"，是**留痕**：
 *   面板每天重算并**覆盖** `leftside_watch.json`、只留当天名单，而 🚀强势回踩 每只只亮 2~7 天、
 *   🎯低位转折 只亮 1 天（实测 61 个交易日窗口）⇒ 亮完即消失，当天没看就永久错过、
 *   事后也查不到"哪天亮过、之后涨了多少"（回放工具 `tools/side_history.js` 只能事后补看，
 *   界面要能**当场看见**就得先把历史落盘）。
 *
 * 产物：`<数据根>/side_recent.json` —— `{ gen, keep, days: [ { date, turn[], right[], select[] } ] }`
 *   · `date` = 该面板的**交易日**（`leftside_core.compute()` 的 `asOf`，不是墙钟）；
 *   · 三列分别是 🎯低位转折 / 🚀强势回踩 / ⭐精选（`[{c:代码, n:名称, p:预挂限价}]`；`p` 可为 null
 *     = 规则当日不给预挂价），
 *     名称**随行存**：留痕里的票未必还在今天的名单里，界面无法从当日包反查（存名字是为了
 *     让消费者不必再复制一份"代码→名称"的真相源）。
 *   · **按日期去重**：同一天重复跑（收盘链重试 / CLI 手动跑 / 快照补跑）= **覆盖**那一行，不追加。
 *
 * 消费者：① `server.js` 的 `GET /api/side-history`（弹窗「🕒 近 N 日留痕」块）；
 *   ② 收盘链（`picks_build.js` 算完左侧面板时顺手记一笔，**不另跑一遍面板**）。
 * ⚠ 本模块**不含任何形态判定**：入参就是 `leftside_core.compute()` 的返回值
 *   （与 CLI / 收盘链 / 数据包**同一份**实现，规则不在这里重写）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DATA = require("../../data_root.js").DATA;   /* 数据根（DSH_DATA_DIR 可整体重定向） */

const FILE = "side_recent.json";
/* 留痕天数：🛠 与实测匹配 —— 🚀强势回踩 每只只亮 2~7 天、🎯低位转折 只亮 1 天，
 * 10 个交易日足够覆盖"一个周末没看盘"的典型场景，又不至于让文件无限长大（≈10~15KB）。 */
const KEEP = 10;

const fileOf = dir => path.join(dir || DATA, FILE);

/** 只留「代码 + 名称」两个字段：面板行有十几个字段，整行存进来是白占体积且会随面板口径漂移。 */
function pick(list) {
  /* ★ N344：把**预挂限价**一起存 —— 那是这三张名单唯一的"照着下单"信息：
   *   🚀强势回踩 的锚是 MA10、🎯低位转折/⭐精选 的锚是今收（都是 `leftside_core` 定的，这里只搬运）。
   *   少它，推送只能说"这几只亮过"；有它，推送能说"挂多少"。`limitHint` 为 null 是**规则的正常输出**
   *   （当日涨停附近 ⇒ 规则不给预挂价），原样传下去，由消费方显示"不给价"。 */
  return (list || []).filter(r => r && r.code).map(r => ({ c: String(r.code), n: r.name || null,
    p: (r.limitHint == null || !(r.limitHint > 0)) ? null : r.limitHint }));
}

/** 读留痕。**文件不存在 / 读不动 / 形状不对 / 坏 JSON 一律当"还没有留痕"**（空列表），不抛 ——
 *  它是展示用的附加物，不该让弹窗或健康面因为一个缺失的产物而报错（与 `leftside_watch.json`
 *  在界面上的"不可用"降级同款）。返回 { gen, keep, days }。 */
function read(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(fileOf(dir), "utf8"));
    if (!j || !Array.isArray(j.days)) return { gen: null, keep: KEEP, days: [] };
    return { gen: j.gen || null, keep: KEEP, days: j.days.filter(d => d && d.date) };
  } catch (e) { return { gen: null, keep: KEEP, days: [] }; }
}

/** 用一次 `leftside_core.compute()` 的输出记当天一笔（**未裁剪**的那份：裁剪过的只有 top 30，
 *  普涨日会把真实规模截掉，留痕要的是真实名单）。返回写进去的 `days`（从旧到新）；判不了就返回 null。
 *  ⚠ `out.asOf` 取不到时**不写**：宁可少一行，也不拿墙钟日期冒充交易日（那会让留痕与日历对不上）。 */
function update(dir, out) {
  if (!out || out.error || !out.asOf) return null;
  const date = String(out.asOf).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const row = { date: date, turn: pick(out.turns), right: pick(out.rightSide), select: pick(out.rightSelect) };
  const days = read(dir).days.filter(d => String(d.date) !== date);   /* 同日覆盖，不追加 */
  days.push(row);
  days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const kept = days.slice(-KEEP);
  const body = JSON.stringify({ gen: new Date().toISOString(), keep: KEEP, days: kept });
  /* 原子写（先写 .tmp 再改名）：读方是**另一个进程**（HTTP 服务），半截 JSON 会被它读成"没有留痕" */
  const fp = fileOf(dir);
  try {
    fs.writeFileSync(fp + ".tmp", body, "utf8");
    fs.renameSync(fp + ".tmp", fp);
  } catch (e) { return null; }
  return kept;
}

module.exports = { FILE: FILE, KEEP: KEEP, read: read, update: update };
