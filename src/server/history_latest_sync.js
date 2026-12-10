/* =============================================================================
 * history_latest_sync.js — 把**当天存档**里已回填的资金流同步回 `market_latest.json`
 *
 * 为什么需要它（2026-11-27 实测）：
 *   `history_backfill.js --flow-gap` 只补 `history/YYYYMMDD.json`，而**看板与信号读的是**
 *   `market_latest.json`（`/api/snapshot` → `Signals.qsOf` 的 up/div、全库扫描）。
 *   实测 11-26：存档 2572/2574 有 `mainFlow`，`market_latest` 却 **0/2574**（`flowSources.none:2574`）
 *   ⇒「质量动量 / 资金背离」对全库非当前链股票整类失效，而补数据的人以为已经补好了。
 *   `deploy_data` 的 HOLD 名单又决定 `market_latest` **不进部署包**，所以生产也要能就地跑这一步。
 *
 * 三条纪律：
 *   ① **只补 `mainFlow == null` 的行**（0 是停牌的有效值），绝不覆盖已有值/价格/成交量；
 *   ② 来源逐行写 `mainFlowSrc`（取存档的 `fsrc` / `mainFlowSrc`）；`flowSources` 用
 *      `snapshot_core.flowSourceCounts`（**唯一实现**）重算，不让文件级标记与行内容自相矛盾；
 *   ③ 落盘**原子**（tmp + rename）：这份文件正被长驻服务按 mtime 缓存读取，半截 JSON 会让
 *      `/api/snapshot` 直接降级。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = require("../../data_root.js").DATA;
const SC = require("./snapshot_core.js");   /* 只为 flowSourceCounts（同一层、无环） */

/** 行里的 mainFlow（对象行 / 数组行都认）。 */
function flowOf(r) {
  if (!r) return null;
  const v = Array.isArray(r) ? r[3] : r.mainFlow;
  return (v == null || isNaN(v)) ? null : Number(v);
}
/** 行里的来源标签（存档回填写 `fsrc`，快照写 `mainFlowSrc`）。 */
function srcOf(r) { return (r && (r.fsrc || r.mainFlowSrc)) || null; }

/**
 * 纯函数：把存档 `snap` 的资金流补进 `latest`（原地改 `latest.stocks`，默认只补 null）。
 * @param {object} latest `market_latest.json` 的内容
 * @param {object} snap   同日存档
 * @param {{overwriteCarried?:boolean}} [opts]
 *        `overwriteCarried:true`（★ 2026-12-10 终稿模式）额外覆盖 `mainFlowCarriedFrom=当日` 的行 ——
 *        那些行是**盘中累计值的继承**，而存档里现在是收盘终稿（实测中位差 44.7%、316 行符号相反，
 *        见 `src/fetch/ftshare_final.js` 抬头）。只覆盖**同日**继承：跨日继承是另一种缺陷，不在这里洗掉。
 * @returns {{patched:number, unknownSrc:number, overwrote:number}}
 */
function mergeFlow(latest, snap, opts) {
  const o = opts || {};
  const dst = (latest && latest.stocks) || {};
  const src = (snap && snap.stocks) || {};
  const sd8 = String((snap && snap.date) || "").replace(/\D/g, "").slice(0, 8);
  let patched = 0, unknownSrc = 0, overwrote = 0;
  Object.keys(dst).forEach(code => {
    const n = dst[code], p = src[code];
    if (!n || !p) return;
    /* ★ 2026-12-10 终稿模式的第一道闸：**存档那一行仍是继承**（终稿里没有这只，例如北交所不在 FTShare 的整市场里）
     *   ⇒ 值保持原样，只把"继承自哪天"这个标记**对齐回存档**。否则上一轮会把它洗成"终稿"（实测 13 只：920xxx 与 601059）。 */
    const pc = String(p.mainFlowCarriedFrom == null ? "" : p.mainFlowCarriedFrom).replace(/\D/g, "").slice(0, 8);
    if (o.overwriteCarried && sd8 && pc === sd8) { if (n.mainFlowCarriedFrom == null) { n.mainFlowCarriedFrom = p.mainFlowCarriedFrom; patched++; } return; }
    /* 已有值（含 0 = 停牌）默认绝不覆盖；终稿模式只放行"同日继承"那一批 */
    let isCarried = false;
    if (flowOf(n) != null) {
      const cd = String(n.mainFlowCarriedFrom == null ? "" : n.mainFlowCarriedFrom).replace(/\D/g, "").slice(0, 8);
      if (!o.overwriteCarried || !cd || !sd8 || cd !== sd8) return;
      isCarried = true;
    }
    const main = flowOf(p);
    if (main == null) return;
    const pct = (p.mainPct == null || isNaN(p.mainPct)) ? null : Number(p.mainPct);
    const xl = (p.xlFlow == null || isNaN(p.xlFlow)) ? null : Number(p.xlFlow);
    const source = srcOf(p);
    if (!source) unknownSrc++;
    if (Array.isArray(n)) {
      n[3] = main;
      if (n.length > 4 && pct != null) n[4] = pct;
    } else {
      n.mainFlow = main;
      n.mainPct = pct;
      n.xlFlow = xl;
      n.mainFlowSrc = source || "history";         /* 没有来源标记时如实写「来自存档同步」 */
      n.flowPatchedFrom = String(snap.date || "").slice(0, 10) || null;
      if (isCarried) { delete n.mainFlowCarriedFrom; overwrote++; }   /* 已是终稿 ⇒ 摘掉继承标记（幂等） */
    }
    patched++;
  });
  return { patched: patched, unknownSrc: unknownSrc, overwrote: overwrote };
}

/**
 * 给存档自己**重标来源**：把回填写的 `fsrc` 同步成逐行 `mainFlowSrc`，并重算 `flowSources`。
 * 旧实现只有 `fsrc`，于是文件级 `flowSources` 仍写着 `none:2476/2574`（元信息在说谎）。
 */
function retag(snap) {
  if (!snap || !snap.stocks) return { tagged: 0 };
  let tagged = 0;
  Object.keys(snap.stocks).forEach(c => {
    const r = snap.stocks[c];
    if (!r || Array.isArray(r)) return;
    if (r.mainFlow != null && r.mainFlowSrc == null && r.fsrc) { r.mainFlowSrc = r.fsrc; tagged++; }
  });
  snap.flowSources = SC.flowSourceCounts(snap.stocks);
  return { tagged: tagged };
}

/**
 * 把 `market_latest.json` 当天缺失的资金流从同一天存档补进去（幂等、不抛）。
 * @param {string} [dir] 数据根（默认 `data_root.DATA`）
 * @param {{overwriteCarried?:boolean}} [opts] 见 `mergeFlow`（终稿模式）
 * @returns {{ok:boolean, patched:number, overwrote:number, reason:string}}
 */
function sync(dir, opts) {
  const root = dir || DATA;
  const lp = path.join(root, "market_latest.json");
  let latest;
  try { latest = JSON.parse(fs.readFileSync(lp, "utf8")); }
  catch (e) { return { ok: false, patched: 0, overwrote: 0, reason: "读不到 market_latest.json（" + (e.code || e.message) + "）" }; }
  const d8 = String(latest.date || "").replace(/\D/g, "");
  if (d8.length < 8) return { ok: false, patched: 0, overwrote: 0, reason: "market_latest 的 date 判不了（" + String(latest.date) + "）" };
  const hp = path.join(root, "history", d8.slice(0, 8) + ".json");
  let snap;
  try { snap = JSON.parse(fs.readFileSync(hp, "utf8")); }
  catch (e) { return { ok: false, patched: 0, overwrote: 0, reason: "没有 " + d8.slice(0, 8) + " 的同日存档（" + (e.code || e.message) + "）" }; }
  /* 日期必须严格同一天：跨日补资金流就是把别的交易日的累计值当今天（`snapshot_core` 明令禁止） */
  const sd8 = String(snap.date || "").replace(/\D/g, "").slice(0, 8);
  if (sd8 && sd8 !== d8.slice(0, 8)) return { ok: false, patched: 0, overwrote: 0, reason: "存档日期 " + sd8 + " ≠ 快照日期 " + d8.slice(0, 8) + " ⇒ 不跨日补" };

  const m = mergeFlow(latest, snap, opts);
  if (!m.patched) return { ok: true, patched: 0, overwrote: 0, reason: "无需补（快照已有资金流，或存档也没有）" };
  latest.flowSources = SC.flowSourceCounts(latest.stocks);
  latest.flowPatchedAt = new Date().toISOString().slice(0, 19);
  if (m.overwrote) latest.flowFinalAt = latest.flowPatchedAt;   /* 终稿模式留一个可核时刻（与"补空"区分开） */
  const tmp = lp + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(latest, null, 1));
  fs.renameSync(tmp, lp);
  return { ok: true, patched: m.patched, overwrote: m.overwrote, reason: "补 " + m.patched + " 只" + (m.overwrote ? "（其中终稿覆盖 " + m.overwrote + " 只）" : "") + "（" + d8.slice(0, 8) + " 存档 → market_latest）" + (m.unknownSrc ? "，其中 " + m.unknownSrc + " 只来源未知（标 history）" : "") };
}

module.exports = { flowOf, srcOf, mergeFlow, retag, sync };
