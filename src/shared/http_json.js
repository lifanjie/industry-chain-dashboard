/* =============================================================================
 * http_json.js — JSON 响应的**唯一写出实现**（gzip 可选；2026-11-30 新增）
 *
 * 为什么需要：`/api/lhb` 实测 **488 KB 未压缩**（zt 300 / lhb 40 / zb 18），页面交易时段每 60 秒
 *   重取一次 ⇒ 单个标签页每小时约 **29 MB**。实测 gzip(level 6) **98 KB / 8 ms**、brotli5 85 KB / 10 ms；
 *   服务端此前**只对静态文件压缩**（`server.js` 的 static 分支），API JSON 一律 `Content-Encoding: identity`。
 *
 * 契约（全部是「命中才变」）：
 *   · 客户端没带 `Accept-Encoding: gzip` ⇒ 与旧实现**逐字节相同**（含 Content-Length / 头集合）；
 *   · body < 16 KB 不压缩（压缩后反而更大）；
 *   · 压缩时：`Content-Encoding: gzip` + 精确的**压缩后** Content-Length + `Vary: Accept-Encoding`；
 *   · 同步 gzip（8 ms/488 KB）。**不做缓存**：payload 每 60 秒重建一次，缓存键就是 body 本身，
 *     省下的是重复压缩，代价是多存 488 KB —— 现在不划算。
 *
 * 判据：node test/test_json_send.js
 * ==========================================================================*/
"use strict";
const zlib = require("zlib");

const MIN_BYTES = 16 * 1024;
const GZIP_OPT = { level: 6 };

/** 请求是否接受 gzip（大小写不敏感；没有 headers 一律 false）。 */
function acceptsGzip(req) {
  const h = req && req.headers ? (req.headers["accept-encoding"] || req.headers["Accept-Encoding"]) : null;
  return typeof h === "string" && /\bgzip\b/i.test(h);
}

/**
 * 写出 JSON。`opts` = { headers, minBytes, gzip }（都可缺省）。
 * ⚠ 先 `Buffer.byteLength` 再决定是否压缩：非 ASCII 的 JSON 用 `String.length` 会低估（中文 3 字节/字）。
 */
function sendJson(req, res, code, obj, opts) {
  const o = opts || {};
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  const headers = Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Accept-Encoding"
  }, o.headers || {});
  const min = o.minBytes == null ? MIN_BYTES : o.minBytes;
  if (o.gzip === false || !acceptsGzip(req) || body.length < min) {
    headers["Content-Length"] = body.length;
    res.writeHead(code, headers);
    return res.end(body);
  }
  const out = zlib.gzipSync(body, GZIP_OPT);
  headers["Content-Encoding"] = "gzip";
  headers["Content-Length"] = out.length;
  res.writeHead(code, headers);
  return res.end(out);
}

module.exports = { sendJson, acceptsGzip, MIN_BYTES, GZIP_OPT };
