/* =============================================================================
 * auction_archive.js — 「竞价快照单独存档」的唯一实现（★ 2026-11-17，用户拍板的节拍增强）
 *
 * 为什么要有它：③ 竞价窗口快照只写 market_latest.json（saveResult 的 preOpen 守卫不写 history/），
 *   09:25 开盘快照一来就被覆盖 ⇒ 本地**竞价历史样本为 0**，竞价买卖规则永远没法预注册+留出检验。
 *   本模块把竞价快照（早 09:15 / 晚 09:23–09:25 两点）**单独**存进 data/auction_history/YYYYMMDD.json：
 *   不碰 history/（那条守卫的语义一字不动）、不碰 market_latest.json（写它的仍是 saveResult）。
 *
 * 四条纪律：
 *   ① 只走 dir/数据根（lint ①）：DSH_DATA_DIR 重定向天然生效（调用方传 dir）。
 *   ② 零成功不存档（snap.count===0 ⇒ 跳过，与 saveResult 保护1 同纪律）；既有存档损坏 ⇒ **拒覆盖**（fail-closed）。
 *   ③ 字段缩减：只留竞价判定要的 name/price/vol/amount/open/prevClose/high/low + src。
 *      全池两点 ≈0.4–0.5MB/日（对照 history/ 单日 0.84MB）。资金流列**不进**竞价存档（竞价段没有资金流语义）。
 *   ④ pro 候选逐笔（auction_marks 调 appendPro）并入同日文件的 pro 段 —— 免费全池 + 付费候选，两层样本同一份文件。
 *      该目录是**永久样本存档**：cleanup.js 默认不触它（不是它的清理目标）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR_NAME = "auction_history";
const day8 = d => String(d || "").replace(/-/g, "").slice(0, 8);
function atomicWrite(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, p);
}
/** 读某日存档：缺失/坏 ⇒ {missing:true, why}（不猜，也不抛）。 */
function readDay(dir, date) {
  const p = path.join(dir || ".", DIR_NAME, day8(date) + ".json");
  try { const j = JSON.parse(fs.readFileSync(p, "utf8")); if (!j || !j.date) return { missing: true, why: "形状不像（缺 date）" }; return j; }
  catch (e) { return { missing: true, why: e.message }; }
}
const slim = s => {
  const o = {};
  if (s.name != null) o.n = s.name;
  [["p", "price"], ["v", "vol"], ["a", "amount"], ["o", "open"], ["pc", "prevClose"], ["h", "high"], ["l", "low"]].forEach(kv => { if (s[kv[1]] != null) o[kv[0]] = s[kv[1]]; });
  if (s.src) o.s = s.src;
  return o;
};
/** 存一份竞价快照（kind: "auction"|"auction-late"）。零成功/无日期/坏存档 ⇒ 不写，如实给原因。同 kind+ts 幂等。 */
function append(dir, kind, snap) {
  if (!snap || !snap.count) return { saved: false, reason: "零成功不存档" };
  const d8 = day8(snap.date);
  if (d8.length !== 8) return { saved: false, reason: "快照无交易日（date=" + snap.date + "）" };
  const p = path.join(dir || ".", DIR_NAME, d8 + ".json");
  let day = null;
  if (fs.existsSync(p)) {
    try { day = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return { saved: false, reason: "既有存档损坏，拒覆盖：" + e.message }; }
    if (!day || !day.date || !Array.isArray(day.samples)) return { saved: false, reason: "既有存档形状不像，拒覆盖" };
  } else day = { date: snap.date, samples: [] };
  if (day.samples.some(x => x.kind === kind && x.ts === snap.ts)) return { saved: false, reason: "同 kind+ts 已存档（幂等）" };
  const stocks = {};
  Object.keys(snap.stocks || {}).forEach(c => { stocks[c] = slim(snap.stocks[c]); });
  day.samples.push({ kind: kind, ts: snap.ts, count: snap.count, pool: snap.pool, source: snap.source || null, stocks: stocks });
  atomicWrite(p, day);
  return { saved: true, path: p, samples: day.samples.length };
}
/** 并入 pro 候选逐笔（auction_marks 调）。entries=[{code,name,summary,rows}]；坏存档同样拒覆盖。 */
function appendPro(dir, date, entries) {
  const d8 = day8(date);
  if (d8.length !== 8) return { saved: false, reason: "无日期" };
  const p = path.join(dir || ".", DIR_NAME, d8 + ".json");
  let day = null;
  if (fs.existsSync(p)) {
    try { day = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return { saved: false, reason: "既有存档损坏，拒覆盖：" + e.message }; }
    if (!day || !day.date) return { saved: false, reason: "既有存档形状不像，拒覆盖" };
  } else day = { date: String(date), samples: [] };
  day.pro = { ts: new Date().toISOString(), entries: entries || [] };
  atomicWrite(p, day);
  return { saved: true, path: p };
}
module.exports = { append, appendPro, readDay, DIR_NAME, day8 };
