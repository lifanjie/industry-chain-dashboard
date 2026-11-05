/* =============================================================================
 * lhb_api.js — `GET /api/lhb` 的唯一路由实现（2026-11-06 新增）
 *
 * 只做三件事：调 `src/fetch/lhb_live.js`（取数 + 聚合 + 60s 缓存）、把 JSON 写回去、
 * 失败时**如实**返回 502 + `{ok:false,error}`（页面据此显示红条，不拿旧数据冒充新数据）。
 * 为什么单独一个模块：server.js 有行数棘轮（只许拆分、不许加长），而这段要能被 test_lhb 单测。
 * ==========================================================================*/
"use strict";
const Live = require("../fetch/lhb_live.js");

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
    send(res, 200, j);
  }).catch(e => {
    send(res, 502, { ok: false, asOf: asOf, error: String(e && e.message || e), source: "eastmoney" });
  });
}

module.exports = { handle: handle, send: send };
