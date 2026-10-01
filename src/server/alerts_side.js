/* =============================================================================
 * alerts_side.js — 「侧别信号」告警采集（★ N343）
 *
 * 为什么需要它（用户目标：「确保此后能收到建仓信号」）：
 *   实测（2026-10-01）用户点名的 7 只**全都亮过**侧别信号，但那条链路**从来没推送过** ——
 *   ① 侧别信号根本不在告警规则里；② 机会类默认被 `ALERT_MIN_LEVEL=down` 结构性丢掉。
 *   连榜告警（`collectPicks`）早就为同一类问题单开了一条"机会类独立通道"，这里沿用同一套做法。
 *
 * 数据来源：`<数据根>/side_recent.json` 的**最新一行** —— 由 `src/core/side_recent.js`（唯一实现）
 *   在每个交易日的收盘链里写。本模块**只读取与格式化**：不重算名单、不改判定、不挑票。
 *
 * 一条消息 = 一个交易日的一类通道（最多 3 条：⭐精选 / 🚀强势回踩 / 🎯低位转折），
 *   列出前 `ALERT_SIDE_TOP` 只（默认 8）的「名称(代码) **挂X.XX**」，其余写「等共 N 只」。
 *   ★ N344：价格 = 面板的**预挂限价**（由 `leftside_core` 定：**右侧**通道 ⭐精选/🚀强势回踩 锚 **MA10**，
 *     左侧 🎯低位转折 锚**今收**）—— 推送从"这几只亮过"变成"挂多少"，这才是能照着下单的建仓信号；
 *     规则当日不给价就写「不给价」。
 *   ⚠ ★ N353：锚点**写在 `CHANNEL` 表里**，别再按"名字里有没有 right"推 —— 此前 `select` 不在 `right` 里
 *     就被错标成「锚今收」，可它其实是 `out.rightSelect`（右侧通道的质量子集，`limitHint` = MA10）。
 *     实测 2026-09-30：光洋股份 挂 17.02 是 **MA10**（今收 17.43）、依顿电子 挂 13.95 是 **MA10**（今收 13.83）
 *     ⇒ 同一只票在 ⭐ 与 🚀 两条通道里同价、锚点却写得不一样，照抄的人会看错这一单有多激进。
 *   ⚠ 低位转折一天可以几十上百只（实测 2026-09-18 = 101 只）⇒ **绝不逐只推**。
 *
 * ★ N368：**每条汇总的尾巴上再挂一句「你的池子里还有哪些没列出来」**（`opts.mine` = 自选 ∪ 持仓，调用方给）——
 *   三个通道列的都是**全市场**名单、每条只列前 `ALERT_SIDE_TOP` 只，于是用户自己关心的那只
 *   **大概率被截在「等共 N 只」里**（实测：用户点名的 7 只在 91 个交易日里亮过 **52 条**，
 *   现口径只列得出 **35 条**；若这 7 只在自选里，加这一句就是 52/52 都点名）。
 *   ⚠ 只点**被 `top` 截掉**的那些：已经列出来的名字再念一遍没有信息量（实测生产池子 = 834/941 只）。
 *   ⚠ 它是**展示层**：不改任何判定、不挑票、不加消息条数（`wh` 条数不变 ⇒ 演练/台账的口径都不用动）。
 *   `opts.mine` 缺省/空 ⇒ 一个字符都不加（老行为逐字节不变）。
 *
 * ★ N370：**每条汇总还要说清「这一串对哪一个开盘有效」** —— 消息里的日期是**数据日**，而这串
 *   是给**下一个交易日开盘**用的（长假里能差 8 天：数据日 09-30 → 有效期 **10-08**）。面板那侧早有
 *   一句「清单对下一个交易日开盘有效」（`leftside_core.staleness`），推送这侧没有 ⇒ 用户看到
 *   「(2026-09-30) 先导基电 挂31.90」会当成过期信息，而这正是"我没买到"的一种形态。
 *   ⚠ 用 **`DATA`（模块级数据根）** 走 `trading_days.nextOpen`（**唯一实现**，判不了就返回 null ⇒
 *   不加这一句、绝不编日期）。日历真相源是数据根里的 `daily_bars_long.js`，与 `opts.dir` 无关
 *   （与 `test_badge_clock` 里直接用 `TD.sessionOf(...)` 同一口径）。
 *
 * 开关（只有环境变量；前端「⚙ 预警设置」里没有侧别项，以后要加再走 memo）：
 *   ALERT_SIDE=0        关闭侧别信号告警（**默认开** —— 用户 2026-10-01 明确拍板"做，并默认开启"）
 *   ALERT_SIDE_TOP=n    每条最多列几只（默认 8）
 *
 * 「这一天推过没有」以**告警日志本身**为准（`code` = 交易日，如 `2026-09-30`）：日志里已有该 code
 *   ⇒ 跳过。为什么不只靠 30 分钟去重窗口：留痕一行代表**一个交易日**，而休市日一天里评估上百次。
 * ==========================================================================*/
"use strict";
const DATA = require("../../data_root.js").DATA;
const TD = require("../shared/trading_days.js");   /* ★ N370：下一个交易日（唯一实现：源是数据根里的交易日历） */

/* 规则名 → 展示名。**只服务端推送用**，所以不并进 `alerts_core` 那份前后端共享的 LABEL 表。 */
const LABEL = { sideSelect: "精选", sideRight: "强势回踩", sideTurn: "低位转折" };
/* 顺序有意：先把**门槛最高**的那条放最前（精选 = 质量 A/B + 成交额 ≥2 亿），
 * 用户扫一眼就知道"要不要看下去"；低位转折最宽，放最后。
 * 第 4 项 = 该通道的**锚点文案**（★ N353）：锚点是**规则的性质**，必须写死在表里 ——
 * `select` 与 `right` 同出于右侧通道（`out.rightSelect` / `out.rightSide`），预挂限价都是 MA10；
 * 只有 `turn` 来自左侧（`out.turns`），锚今收。（`side_recent.js` 的 `update` 就是按这个映射存的。） */
const CHANNEL = [["sideSelect", "select", "⭐精选", "（锚 MA10）"], ["sideRight", "right", "🚀强势回踩", "（锚 MA10）"], ["sideTurn", "turn", "🎯低位转折", "（锚今收）"]];

/** 采集（纯函数：只读产物 + 只读日志，不写任何文件）。
 *  @param logStore 告警日志（`readLog()` 的返回值；用它判"这一天推过没有"）
 *  @param opts { dir } 数据根 @returns { items, meta?, skipped? } */
function collect(logStore, opts) {
  const o = opts || {};
  if (process.env.ALERT_SIDE === "0") return { items: [], skipped: "侧别信号告警已关闭（ALERT_SIDE=0）" };
  let SR = null;
  try { SR = require("../core/side_recent.js"); } catch (e) { return { items: [], skipped: "side_recent.js 未加载：" + e.message }; }
  const r = SR.read(o.dir || DATA);
  const row = (r.days || [])[r.days.length - 1];
  if (!row) return { items: [], skipped: "还没有留痕（side_recent.json 为空或未生成）" };
  const date = String(row.date);
  const seen = ((logStore && logStore.items) || []).some(x => x && String(x.code) === date);
  if (seen) return { items: [], skipped: "这一天的留痕已经推过（" + date + "）", meta: { date: date } };
  const top = Math.max(1, parseInt(process.env.ALERT_SIDE_TOP || "8", 10) || 8);
  /* ★ N370：这一串挂价是给**下一个交易日开盘**用的（数据日 ≠ 有效期；长假里能差 8 天）。判不了 ⇒ 空串。 */
  const validDay = TD.nextOpen(date, DATA);
  const validTxt = validDay ? "　⏰ 对 " + validDay + " 开盘有效" : "";
  /* ★ N368：用户的池子（自选 ∪ 持仓，**由调用方给**：合并所有账号 watch 的口径在 `alerts_server`） */
  const mineSet = {};
  (Array.isArray(o.mine) ? o.mine : Object.keys(o.mine || {})).forEach(c => { if (c) mineSet[String(c)] = 1; });
  const fmtRow = function (x) {
    if (!x) return "";
    const base = x.n ? x.n + "(" + x.c + ")" : String(x.c);
    if (x.p == null) return base + (("p" in x) ? " 不给价" : "");
    return base + " 挂" + Number(x.p).toFixed(2);
  };
  let mineHits = 0;
  const items = [];
  CHANNEL.forEach(function (c) {
    const arr = row[c[1]] || [];
    if (!arr.length) return;
    /* ★ N344：每条带**预挂限价**（有则写"挂X.XX"，规则当日不给价就写"不给价"）——
     *   推送的价值从"这几只亮过"变成"挂多少"，这才是能照着下单的建仓信号。
     *   `p` 缺（老留痕行只有 c/n）时**不编**：省略价格，绝不拿现价凑。 */
    const names = arr.slice(0, top).map(fmtRow);
    /* ★ N368：只点**在用户池子里、却又没挤进上面那 `top` 个**的那些 —— 已经列出来的名字再念一遍
     *   没有信息量（实测：生产池子里有 834/941 只，全念一遍等于把整条消息抄两遍）。 */
    const hit = arr.slice(top).filter(x => x && mineSet[String(x.c)]);
    mineHits += hit.length;
    const mineTxt = hit.length
      ? "　★你的池子里还有：" + hit.slice(0, top).map(fmtRow).filter(Boolean).join("、") + (hit.length > top ? " 等共 " + hit.length + " 只" : "")
      : "";
    const anchor = c[3];   /* ★ N353：锚点取自表里那一列（不再按通道名推） */
    items.push({
      code: date, rule: c[0], level: "up",
      name: c[2] + " " + arr.length + " 只",
      msg: names.filter(Boolean).join("、") + anchor + (arr.length > top ? " 等共 " + arr.length + " 只" : "") + validTxt + mineTxt
    });
  });
  return { items: items, meta: { date: date, top: top, turn: (row.turn || []).length,
    right: (row.right || []).length, select: (row.select || []).length, validDay: validDay,
    mine: Object.keys(mineSet).length, mineHits: mineHits } };
}

module.exports = { LABEL: LABEL, CHANNEL: CHANNEL, collect: collect };
