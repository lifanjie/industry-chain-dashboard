/* =============================================================================
 * lhb_api.js — `GET /api/lhb` 的唯一路由实现（2026-11-06 新增）
 *
 * 只做三件事：调 `src/fetch/lhb_live.js`（取数 + 聚合 + 60s 缓存）、把 JSON 写回去、
 * 失败时**如实**返回 502 + `{ok:false,error}`（页面据此显示红条，不拿旧数据冒充新数据）。
 * 为什么单独一个模块：server.js 有行数棘轮（只许拆分、不许加长），而这段要能被 test_lhb 单测。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");
const Live = require("../fetch/lhb_live.js");
const Seats = require("../fetch/lhb_seats.js");
const Analysis = require("./lhb_analysis.js");
const SealMin = require("../fetch/seal_minute.js");
const FtEnrich = require("../fetch/ftshare_enrich.js");
const Lu244 = require("./lhb_lu244.js");   /* ★ P2.3：近一年涨停次数只读注入（见该文件抬头） */

/* 历史统计是收盘后由 `lhb_history --stats` 生成的**只读文件**；读不到就降级（analysis:null），不现算。
 * 市场龙头 H4（日线 100 天留出）是独立研究文件 `market_eval.json`，有就挂上、没有就不提。 */
function statsOf() {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(path.join(DATA, "lhb", "stats.json"), "utf8")); } catch (e) { s = null; }
  if (s) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(DATA, "lhb", "market_eval.json"), "utf8"));
      if (m && m.schema === 1) s.marketLeader = m;
    } catch (e) { /* 可选研究文件 */ }
    try {
      const l = JSON.parse(fs.readFileSync(path.join(DATA, "lhb", "lhb_eval.json"), "utf8"));
      if (l && l.schema === 1) s.lhbEval = { h6: l.h6 && l.h6.h6 && l.h6.h6.status, h6b: l.h6 && l.h6.h6b && l.h6.h6b.status,
        h7: l.h7 && l.h7.status, from: l.from, to: l.to };
    } catch (e) { /* 可选研究文件 */ }
    try {
      const p = JSON.parse(fs.readFileSync(path.join(DATA, "lhb", "prob_eval.json"), "utf8"));
      if (p && p.schema === 1) s.probEval = p;
    } catch (e) { /* 可选研究文件 */ }
  }
  return s;
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function handle(req, res) {
  const asOf = new Date().toISOString();
  Live.build().then(j => {
    if (!j || !j.ok) return send(res, 502, Object.assign({ ok: false, asOf: asOf }, j || { error: "取数失败" }));
    let payload = j;
    try { payload = Analysis.attach(j, statsOf()); }
    catch (e) { payload = Object.assign({}, j, { analysis: null, analysisError: "analysis 失败：" + (e && e.message || e) }); }
    /* ★ FTShare 数据增强（免费版）：封单 + 龙虎榜明细 + 资金流向 */
    const dayStr = (payload.day || "").replace(/-/g, "");
    const ztRows = (payload.zt && payload.zt.rows) || [];
    const zbRows = (payload.zb && payload.zb.rows) || [];
    /* ★ P2.3：注入近一年涨停次数（lu244，读不到就跳过） */
    const lu = Lu244.map(); if (Object.keys(lu).length) [ztRows, zbRows].forEach(rows => rows.forEach(r => { if (r.code && lu[r.code] != null) r.lu244 = lu[r.code]; }));
    if (dayStr.length === 8 && SealMin.apiKey()) {
      Promise.all([
        SealMin.getSealMap(dayStr),
        FtEnrich.fetchLhbDetails(dayStr).then(r => r.ok ? r.rows : []).catch(() => []),
      ]).then(([sealMap, lhbDetails]) => {
        /* 封单数据注入（涨停池 + 炸板池共用同一份 sealMap） */
        if (sealMap && Object.keys(sealMap).length > 0) {
          [ztRows, zbRows].forEach(rows => rows.forEach(r => {
            const bare = String(r.code || "").replace(/[^0-9]/g, "");
            const seal = sealMap[bare];
            if (seal) {
              r.ftSealValue = seal.sealValue; r.ftBreakCount = seal.breakCount;
              r.ftFirstSeal = seal.firstSeal; r.ftEnterTimes = seal.enterTimes; r.ftBreakTimes = seal.breakTimes;
              const sq = SealMin.sealQuality(seal);
              if (sq) r.ftSealQuality = sq;
              if (r.tOpenIntent) { const e = SealMin.enrichIntent(seal, r.tOpenIntent); if (e !== r.tOpenIntent) r.tOpenIntent = e; }
            }
          }));
        }
        /* 龙虎榜明细注入（FTShare top_buyers/top_sellers） */
        if (lhbDetails.length > 0) {
          const detMap = {};
          lhbDetails.forEach(d => { const bare = (d.symbol || "").replace(/[^0-9]/g, ""); if (bare.length === 6) detMap[bare] = d; });
          ztRows.forEach(r => {
            const det = detMap[r.code];
            if (det) { r.ftLhbReason = det.reason; r.ftTopBuyers = det.topBuyers; r.ftTopSellers = det.topSellers; }
          });
        }
        send(res, 200, payload);
      }).catch(() => { send(res, 200, payload); });
    } else {
      send(res, 200, payload);
    }
  }).catch(e => {
    send(res, 502, { ok: false, asOf: asOf, error: String(e && e.message || e), source: "eastmoney" });
  });
}

/** `GET /api/lhb/seats?day=YYYY-MM-DD&code=6位` —— 按需取一只票的营业部席位（买/卖各 Top5，按上榜原因分组）。
 *  与 /api/lhb 分开：63 只票 × 2 份报表不该在首屏一次拉完；页面只在抽屉打开时取，服务端再缓存 10 分钟。 */
function handleSeats(req, res) {
  const asOf = new Date().toISOString();
  let u = null;
  try { u = new URL(req.url, "http://localhost"); } catch (e) { u = null; }
  const day = u ? String(u.searchParams.get("day") || "") : "";
  const code = u ? String(u.searchParams.get("code") || "") : "";
  if (!Seats._pure.validDay(day) || !Seats._pure.validCode(code)) {
    return send(res, 400, { ok: false, asOf: asOf, error: "参数非法：需要 day=YYYY-MM-DD 且 code=6 位代码" });
  }
  Seats.fetchSeats(day, code).then(j => {
    if (!j || !j.ok) return send(res, 502, Object.assign({ ok: false, asOf: asOf }, j || { error: "席位取数失败" }));
    send(res, 200, Object.assign({ asOf: asOf }, j));
  }).catch(e => {
    send(res, 502, { ok: false, asOf: asOf, error: String(e && e.message || e) });
  });
}

module.exports = { handle: handle, handleSeats: handleSeats, send: send, statsOf: statsOf };
