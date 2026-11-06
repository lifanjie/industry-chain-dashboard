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
const Analysis = require("./lhb_analysis.js");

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
    send(res, 200, payload);
  }).catch(e => {
    send(res, 502, { ok: false, asOf: asOf, error: String(e && e.message || e), source: "eastmoney" });
  });
}

module.exports = { handle: handle, send: send, statsOf: statsOf };
