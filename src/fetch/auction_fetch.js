/* =============================================================================
 * auction_fetch.js — pro /v1/auction（集合竞价）的唯一消费实现（★ 2026-11-17，候选级接线）
 *
 * 口径（全部 2026-11-17 实测，sh600519）：
 *   · 当日 mode=stock：分钟标签多笔（83 行/日）；历史 mode=stock-history：**秒级**（HH:MM:SS，92–189 行/日），
 *     实测可用下界 2024-06-03（≥29 个月；更早未穷举）。历史模式**没有 open_px** ⇒ 用末笔价并标 openIsLast。
 *   · volume 是**累计匹配量（手）**（实测单调增 10→188）⇒ 取段内末行，**不许求和**。
 *   · stage（0/1）语义**未核** ⇒ 不用它分相位；相位按钟点分：<09:20 可撤单 / ≥09:20 不可撤单。
 *   · 厂商信封 meta（is_limit_up/down、up_px/down_px、open_px/preclose_px、hprice/lprice）经
 *     ashare_source.call 的 **keepMeta opt-in** 带出（norm 默认只取 rows，meta 会丢 —— 实测确认）。
 *     ⚠ 429+PoW 重发那条路仍只回 rows（meta=null）⇒ summary 里相应格为 null，不冒充。
 *   · 触及涨停判定 = 厂商 is_limit_up（竞价段最高价 ≥ 数据源原始涨停价），**不自己另算一份**。
 *
 * 两条纪律：
 *   ① 所有取数走 ashare_source.call（test_ashare_source §12 静态守卫：主机名/SDK require 只住适配层）。
 *   ② summarize **纯描述性**：不产生买卖建议标签。把竞价量接进选股评分属方法论证伪（预注册+留出），本轮不做。
 * ==========================================================================*/
"use strict";
const AS = require("./ashare_source.js");
const num = v => (v == null || v === "" || !isFinite(parseFloat(v))) ? null : parseFloat(v);
const pct = (a, b) => (a != null && b != null && b !== 0) ? Math.round((a - b) / b * 10000) / 100 : null;

/** rows=[{time,price,volume,stage?}]，meta=厂商信封 meta（可 null）。纯函数，固定向量见 selftest()。 */
function summarize(rows, meta) {
  const rs = (Array.isArray(rows) ? rows : []).filter(r => r && num(r.price) != null);
  const m = meta || {};
  const first = rs.length ? rs[0] : null, last = rs.length ? rs[rs.length - 1] : null;
  let hi = null, lo = null;
  rs.forEach(r => { const p = num(r.price); if (hi == null || p > hi) hi = p; if (lo == null || p < lo) lo = p; });
  const f = first ? num(first.price) : null, l = last ? num(last.price) : null;
  const pc = num(m.preclose_px);
  const openPx = num(m.open_px) != null ? num(m.open_px) : l;
  const cancel = rs.filter(r => String(r.time || "") < "09:20");
  const noCancel = rs.filter(r => String(r.time || "") >= "09:20");
  const volOf = a => a.length ? num(a[a.length - 1].volume) : null;
  return {
    n: rs.length, first: f, last: l, high: hi, low: lo,
    chgPct: pct(l, f),                       /* 竞价首笔→末笔（轨迹方向） */
    gapPct: pct(openPx, pc),                 /* 09:25 撮合价 vs 昨收（开盘跳空） */
    openPx: openPx, openIsLast: num(m.open_px) == null, preclosePx: pc,
    volCancel: volOf(cancel), volNoCancel: volOf(noCancel), volTotal: last ? num(last.volume) : null,
    isLimitUp: m.is_limit_up === true, isLimitDown: m.is_limit_down === true,
    upPx: num(m.up_px), downPx: num(m.down_px),
    lastTime: last ? String(last.time || "") : null
  };
}

/** 单只。返回 {ok, rows, meta, summary, reason, state}；失败/空 ⇒ ok:false，不拿旧数据冒充。 */
async function fetchOne(code, opts) {
  const o = opts || {};
  const params = { code: code, mode: o.mode || "stock" };
  if (o.date) params.date = o.date;
  const r = await AS.call("request", ["/v1/auction", params], Object.assign({}, o.callOpts, { keepMeta: true }));
  if (!r.ok) return { ok: false, rows: null, meta: null, summary: null, reason: r.reason, state: r.state };
  const rows = r.rows || (Array.isArray(r.data) ? r.data : null);
  if (!rows || !rows.length) return { ok: false, rows: null, meta: r.meta || null, summary: null, reason: "空结果（无竞价行）", state: "notFound" };
  return { ok: true, rows: rows, meta: r.meta || null, summary: summarize(rows, r.meta), reason: null, state: "ok" };
}

/** 多只**串行**（call() 自带队列+间隔，这里不再并发）；逐只 ok，缺了哪只一眼可见。 */
async function fetchMany(codes, opts) {
  const out = [];
  for (const c of (codes || [])) {
    let r = null;
    try { r = await fetchOne(c, opts); } catch (e) { r = { ok: false, rows: null, meta: null, summary: null, reason: String(e && e.message || e), state: "threw" }; }
    out.push(Object.assign({ code: c }, r));
  }
  return out;
}

/** 固定向量自检（零网络，进门禁）。 */
function selftest() {
  const rows = [{ time: "09:15", price: 10, volume: 5 }, { time: "09:19", price: 10.5, volume: 20 }, { time: "09:20", price: 10.2, volume: 30 }, { time: "09:24", price: 10.8, volume: 60 }];
  const s = summarize(rows, { preclose_px: 10, open_px: 10.8, is_limit_up: false, is_limit_down: false, up_px: 11, down_px: 9 });
  const t = [];
  const ok = (l, c) => t.push([l, !!c]);
  ok("n=4", s.n === 4);
  ok("first=10 / last=10.8", s.first === 10 && s.last === 10.8);
  ok("high=10.8 / low=10", s.high === 10.8 && s.low === 10);
  ok("chgPct=8（首→末）", s.chgPct === 8);
  ok("gapPct=8（开→昨收）", s.gapPct === 8);
  ok("volCancel=20 / volNoCancel=60 / volTotal=60（累计取末行，不求和）", s.volCancel === 20 && s.volNoCancel === 60 && s.volTotal === 60);
  ok("openPx=10.8 且 openIsLast=false", s.openPx === 10.8 && s.openIsLast === false);
  const s2 = summarize(rows, null);
  ok("无 meta ⇒ openPx=末笔 / openIsLast=true / gapPct=null", s2.openPx === 10.8 && s2.openIsLast === true && s2.gapPct === null);
  const s3 = summarize([], null);
  ok("空 rows ⇒ 全 null 不抛", s3.n === 0 && s3.first === null && s3.volTotal === null);
  const s4 = summarize([{ time: "09:25", price: 11, volume: 9 }], { preclose_px: 10, up_px: 11, is_limit_up: true });
  ok("触及涨停旗标原样透传（不自己另算）", s4.isLimitUp === true && s4.upPx === 11);
  const s5 = summarize([{ time: "09:15", price: null, volume: 1 }, { time: "09:16", price: 10, volume: 2 }], null);
  ok("price=null 的行被剔（停牌 0 价同纪律）", s5.n === 1 && s5.first === 10);
  return { ok: t.every(x => x[1]), n: t.length, fails: t.filter(x => !x[1]).map(x => x[0]) };
}

module.exports = { fetchOne, fetchMany, summarize, selftest };
