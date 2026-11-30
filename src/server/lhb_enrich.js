/* =============================================================================
 * lhb_enrich.js — FTShare 数据增强（封单/封板质量/龙虎榜明细）的唯一入口（2026-11-08）
 *
 * 为什么单独抽出来（原来写在 lhb_api.handle 里）：
 *   ① **顺序 bug**：原实现先 `Analysis.attach()` 生成龙头行、**再**注入 FTShare 字段 ⇒
 *      龙头行的 `ftSealQuality` 永远是 null，只有命中 Live 60s 缓存的**第二次**请求才出现
 *      （实测：首屏 0%，刷新一次才有，60s 后又消失）。
 *   ② **意图两套**：注入后会改 `r.tOpenIntent`，但龙头行已经复制走旧值 ⇒ 同一天同一只票，
 *      涨停池显示「被动」、龙头候选显示「中性」。
 *   现在：enrich 在 attach **之前**跑；细化后的意图写在 `r.ftIntent`，由 `A.tOpenIntent` 统一读取。
 *
 * 容错：FTShare 无 key / 超时（800ms）/ 报错 ⇒ 返回 `{ok:false}`，页面照常出数（质量列显示「—」），
 *   绝不因为一个可选数据源把整页拖死。进程内按日 memo 60s，避免每次轮询都重读/重算。
 * ==========================================================================*/
"use strict";
const SealMin = require("../fetch/seal_minute.js");
const FtEnrich = require("../fetch/ftshare_enrich.js");
const A = require("./lhb_analysis.js");

const TTL = 60 * 1000;
const TIMEOUT = 800;
let memo = { day: null, at: 0, seal: null, lhb: null };

function withTimeout(p, ms) {
  return Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
}

/** 把封单/质量/意图写回原始行（zt + zb 共用同一份 sealMap） */
function applySeal(rows, sealMap) {
  if (!sealMap) return 0;
  let n = 0;
  (rows || []).forEach(r => {
    const bare = String(r.code || "").replace(/[^0-9]/g, "");
    const seal = sealMap[bare];
    if (!seal) return;
    n++;
    r.ftSealValue = seal.sealValue; r.ftBreakCount = seal.breakCount;
    r.ftFirstSeal = seal.firstSeal; r.ftEnterTimes = seal.enterTimes; r.ftBreakTimes = seal.breakTimes;
    const sq = SealMin.sealQuality(seal);
    if (sq) r.ftSealQuality = sq;
    /* 意图细化只写 ftIntent（A.tOpenIntent 优先读它）—— 不在两个地方各改一次 */
    const base = A.tOpenIntent(r);
    const e = base ? SealMin.enrichIntent(seal, base) : null;
    if (e && e !== base) r.ftIntent = e;
  });
  return n;
}

/** 龙虎榜明细（同花顺）注入涨停池行 */
function applyLhb(rows, details) {
  if (!details || !details.length) return 0;
  const detMap = {};
  details.forEach(d => { const bare = (d.symbol || "").replace(/[^0-9]/g, ""); if (bare.length === 6) detMap[bare] = d; });
  let n = 0;
  (rows || []).forEach(r => {
    const det = detMap[r.code];
    if (det) { n++; r.ftLhbReason = det.reason; r.ftTopBuyers = det.topBuyers; r.ftTopSellers = det.topSellers; }
  });
  return n;
}

/**
 * 注入 FTShare 字段（原地改 payload.zt.rows / zb.rows）。**必须在 Analysis.attach 之前调用。**
 * @returns {Promise<{ok:boolean, day?:string, seal?:number, lhb?:number, error?:string, cached?:boolean}>}
 */
async function enrich(payload, opts) {
  const o = opts || {};
  const day = String((payload && payload.day) || "").replace(/\D/g, "").slice(0, 8);
  if (day.length !== 8) return { ok: false, error: "无交易日" };
  if (!SealMin.apiKey()) return { ok: false, error: "未配置 FTSHARE_API_KEY" };
  const now = Date.now();
  let seal = null, lhb = null, cached = false;
  if (memo.day === day && now - memo.at < TTL) { seal = memo.seal; lhb = memo.lhb; cached = true; }
  else {
    const [sm, det] = await Promise.all([
      withTimeout(SealMin.getSealMap(day, { expect: ((payload.zt && payload.zt.rows) || []).length }).catch(() => null), o.timeout || TIMEOUT),   /* ★ expect = 当前涨停家数：缓存只覆盖一小撮时要重取（见 day_cache.js） */
      withTimeout(FtEnrich.fetchLhbDetails(day).then(r => (r && r.ok ? r.rows : [])).catch(() => []), o.timeout || TIMEOUT),
    ]);
    seal = sm || null; lhb = det || [];
    if (seal && Object.keys(seal).length) memo = { day: day, at: now, seal: seal, lhb: lhb };
  }
  if (!seal) return { ok: false, day: day, error: "FTShare 取数超时/失败" };
  const nSeal = applySeal(((payload.zt && payload.zt.rows) || []), seal)
    + applySeal(((payload.zb && payload.zb.rows) || []), seal);
  const nLhb = applyLhb((payload.zt && payload.zt.rows) || [], lhb);
  return { ok: true, day: day, seal: nSeal, lhb: nLhb, cached: cached };
}

module.exports = { enrich: enrich, applySeal: applySeal, applyLhb: applyLhb, TTL: TTL, TIMEOUT: TIMEOUT };
