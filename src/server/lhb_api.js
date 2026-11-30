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
const { sendJson } = require("../shared/http_json.js");   /* ★ 2026-11-30：gzip 的唯一实现在这里 */
const Live = require("../fetch/lhb_live.js");
const Seats = require("../fetch/lhb_seats.js");
const Analysis = require("./lhb_analysis.js");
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
      if (l && l.schema === 1) {
        const h6 = l.h6 && l.h6.h6, h6b = l.h6 && l.h6.h6b, h7 = l.h7;
        s.lhbEval = { h6: h6 && h6.status, h6b: h6b && h6b.status, h7: h7 && h7.status, from: l.from, to: l.to,
          h6n: h6 && h6.n, h6rate: h6 && h6.rate, h6diff: h6 && h6.diff, h6cov: h6 && h6.coverage,
          h7n: h7 && h7.n && h7.n.hold, h7imp: h7 && h7.improvement, h7ece: h7 && h7.ece };
      }
    } catch (e) { /* 可选研究文件 */ }
    try {
      const c = JSON.parse(fs.readFileSync(path.join(DATA, "lhb", "cross_eval.json"), "utf8"));
      if (c && c.schema === 1) s.crossEval = c;
    } catch (e) { /* 可选研究文件：未跑 H10 就不展示结果 */ }
    try {
      const p = JSON.parse(fs.readFileSync(path.join(DATA, "lhb", "prob_eval.json"), "utf8"));
      if (p && p.schema === 1) s.probEval = p;
    } catch (e) { /* 可选研究文件 */ }
  }
  return s;
}

/** 写 JSON。`req` 可选：带了且客户端声明 gzip 时压缩（实测 488 KB → 98 KB，见 http_json.js 抬头）。
 *  ⚠ 保持 `(res, code, obj)` 这个**三参**兼容形态 —— 既有契约测试与调用方都按它写。 */
function send(res, code, obj, req) {
  return sendJson(req, res, code, obj);
}

function handle(req, res) {
  const asOf = new Date().toISOString();
  Live.build().then(async j => {
    if (!j || !j.ok) return send(res, 502, Object.assign({ ok: false, asOf: asOf }, j || { error: "取数失败" }), req);
    const st = statsOf();
    const ztRows = (j.zt && j.zt.rows) || [], zbRows = (j.zb && j.zb.rows) || [];
    /* ★ P2.3：注入近一年涨停次数（lu244，读不到就跳过） */
    const lu = Lu244.map(); if (Object.keys(lu).length) [ztRows, zbRows].forEach(rows => rows.forEach(r => { if (r.code && lu[r.code] != null) r.lu244 = lu[r.code]; }));
    /* ★ 顺序很重要：先 enrich（写 ft* / ftIntent）再 attach —— 反过来的话龙头行永远拿不到封板质量
     *   （2026-11-08 实测：首屏 0%，要在 60s 缓存窗口里再刷新一次才出现）。可选源失败不影响出数。 */
    try { await require("./lhb_enrich.js").enrich(j); } catch (e) { /* 质量列显示「—」即可 */ }
    let payload = j;
    try { payload = Analysis.attach(j, st); }
    catch (e) { payload = Object.assign({}, j, { analysis: null, analysisError: "analysis 失败：" + (e && e.message || e) }); }
    /* ★ 2026-11-30：同日游资席位（按日批量缓存，2 请求/天）。超时/未发布/滞后都只写原因，不影响出数。 */
    try { await require("./lhb_youzi.js").attach(payload); } catch (e) { /* 面板显示原因即可 */ }
    try { require("./lhb_prob_model.js").annotate(payload, st); } catch (e) { /* v2 不可用 ⇒ 保持旧链 */ }
    /* ★ 2026-11-13：多日痕迹（读 data/lhb/ 逐日存档；不可用时面板显示原因，不影响出数） */
    try { require("./lhb_hist.js").apply(payload); } catch (e) { /* 面板显示"多日存档不可用"即可 */ }
    send(res, 200, payload, req);
  }).catch(e => {
    send(res, 502, { ok: false, asOf: asOf, error: String(e && e.message || e), source: "eastmoney" }, req);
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
    return send(res, 400, { ok: false, asOf: asOf, error: "参数非法：需要 day=YYYY-MM-DD 且 code=6 位代码" }, req);
  }
  /* ★ 2026-11-30：先走**按日批量**（一天 2 个请求、全市场共用一份缓存）；批量不可用才回落逐股。 */
  require("../fetch/lhb_seats_day.js").groupFor(day, code).then(j => {
    if (j && j.ok) return send(res, 200, Object.assign({ asOf: asOf }, j), req);
    return Seats.fetchSeats(day, code).then(k => {
      if (!k || !k.ok) return send(res, 502, Object.assign({ ok: false, asOf: asOf }, k || { error: "席位取数失败" }), req);
      send(res, 200, Object.assign({ asOf: asOf }, k, { fallbackFrom: "bulk" }), req);
    });
  }).catch(e => {
    send(res, 502, { ok: false, asOf: asOf, error: String(e && e.message || e) }, req);
  });
}

module.exports = { handle: handle, handleSeats: handleSeats, send: send, statsOf: statsOf };
