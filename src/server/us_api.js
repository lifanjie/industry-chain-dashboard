/* =============================================================================
 * us_api.js — 隔夜美股独立页 `/api/us` 的 HTTP handler（2026-11-06 新增）
 *
 * ★ 2026-11-09：payload 计算已拆到 `us_build.js`（纯函数、可离线测），
 *   本文件只负责：读 `us_data.js` 元数据 → 读 `presets.js`（链/名称）→ 抓报价 → 转发。
 *   口径/统计/链聚合只在 `us_build.js` 写一次；这里不重算，避免两个口径。
 * ==========================================================================*/
"use strict";
const DATA = require("../../data_root.js").DATA;
const USM = require("../core/us_map.js");
const PM = require("../core/presets_map.js");
const Q = require("../fetch/us_quotes.js");
const B = require("./us_build.js");

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

function handle(req, res) {
  let meta = null, presets = null;
  try { meta = USM.readUsMap(DATA); } catch (e) { meta = { error: e.message }; }
  try { presets = PM.readPresets(DATA); } catch (e) { presets = { error: e.message, presets: null, order: [], codeMap: {} }; }
  if (!meta || !meta.usDef) return send(res, 502, { ok: false, error: "us_data.js 读取失败：" + ((meta && meta.error) || "无 US_DEFAULT") });
  const fresh = /(?:^|[?&])fresh=1(?:&|$)/.test(String(req.url || ""));
  require("./academic_us.js").fetchQuotes(meta, Q, { fresh: fresh }).then(r => {
    const payload = B.build(r.quotes, meta, { now: new Date(), cache: r.cached ? "hit" : "miss", presets: presets });
    if (r.errors && r.errors.length) payload.upstreamErrors = r.errors;
    if (presets && presets.error) payload.presetsError = presets.error;
    send(res, payload.ok ? 200 : 502, payload);
  }).catch(e => send(res, 502, { ok: false, error: "报价抓取失败：" + (e && e.message || e) }));
}

module.exports = { build: B.build, handle: handle, etNow: B.etNow, stats: B.stats, view: B.view };
