#!/usr/bin/env node
/* =============================================================================
 * test_json_send.js — `src/shared/http_json.js` 的离线守卫（2026-11-30 新增）
 *
 * 覆盖：
 *   ① 不带 Accept-Encoding ⇒ 与旧实现逐字节相同（Content-Length = body 长度、无 Content-Encoding）；
 *   ② 带 gzip 且 body 够大 ⇒ 压缩、header 正确、解压后与 JSON 完全一致（含中文）；
 *   ③ 小 body（< 16 KB）不压缩（避免"压缩后更大"）；
 *   ④ `gzip:false` 强制不压缩；
 *   ⑤ `Vary: Accept-Encoding` 在每个响应里（浏览器/CDN 缓存不会把两种形态混用）；
 *   ⑥ 负向：按 `String.length` 判长度会低估中文 body —— 用 < 16KB 的中文 JSON 证明判据用的是字节数。
 *
 * 零网络、零数据依赖。判据：node test/test_json_send.js
 * ==========================================================================*/
"use strict";
const zlib = require("zlib");
const path = require("path");
const { sendJson, acceptsGzip, MIN_BYTES } = require(path.resolve(__dirname, "..", "src", "shared", "http_json.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

/** 假 res：记录 writeHead 的头与 end 的 body（Buffer）。 */
function fakeRes() {
  const r = { code: 0, headers: null, body: null };
  r.writeHead = (c, h) => { r.code = c; r.headers = h; return r; };
  r.end = b => { r.body = Buffer.isBuffer(b) ? b : Buffer.from(String(b == null ? "" : b), "utf8"); return r; };
  return r;
}
const reqWith = enc => ({ headers: enc ? { "accept-encoding": enc } : {} });

const BIG = { rows: new Array(400).fill(0).map((_, i) => ({ code: String(600000 + i), name: "测试股票" + i,
  reason: "连续三个交易日内涨幅偏离值累计达到20%的证券", net: i * 1000 })) };
const BIG_JSON = JSON.stringify(BIG);

console.log("=== 1. 身份路径：与旧实现一致 ===");
{
  const res = fakeRes();
  sendJson(reqWith(""), res, 200, { ok: true, n: 1 });
  const expected = Buffer.from(JSON.stringify({ ok: true, n: 1 }), "utf8");
  chk("① 无 Accept-Encoding ⇒ 原文输出、Content-Length = 字节数、无 Content-Encoding",
    res.code === 200 && res.body.equals(expected) && res.headers["Content-Length"] === expected.length &&
    res.headers["Content-Encoding"] == null && res.headers["Content-Type"].indexOf("application/json") >= 0,
    JSON.stringify({ len: res.headers["Content-Length"], enc: res.headers["Content-Encoding"] }));
  chk("② req 没有 headers 也不抛，且按不压缩处理", (() => {
    const r2 = fakeRes(); sendJson({}, r2, 200, { a: 1 });
    return r2.headers["Content-Encoding"] == null && r2.body.equals(Buffer.from('{"a":1}'));
  })());
  chk("③ 每个响应都带 Vary: Accept-Encoding（缓存不许把两种形态混用）",
    res.headers["Vary"] === "Accept-Encoding");
}

console.log("\n=== 2. gzip 路径 ===");
{
  const res = fakeRes();
  sendJson(reqWith("gzip, deflate, br"), res, 200, BIG);
  const gun = zlib.gunzipSync(res.body);
  chk("① 带 gzip ⇒ Content-Encoding: gzip、长度 = 压缩后长度、解压后与 JSON 完全一致",
    res.headers["Content-Encoding"] === "gzip" && res.headers["Content-Length"] === res.body.length &&
    gun.toString("utf8") === BIG_JSON,
    "raw " + Buffer.byteLength(BIG_JSON) + " → gz " + res.body.length + " 字节");
  chk("② 压缩确实变小（< 原文 50%）且 > 0", res.body.length > 0 && res.body.length < Buffer.byteLength(BIG_JSON) * 0.5,
    Math.round(res.body.length / Buffer.byteLength(BIG_JSON) * 100) + "%");
  chk("③ 大小写/带 q 值的 Accept-Encoding 也认（'GZip;q=0.8'）",
    (() => { const r = fakeRes(); sendJson(reqWith("GZip;q=0.8"), r, 200, BIG); return r.headers["Content-Encoding"] === "gzip"; })());
  chk("④ 负向：只写 'br'（不带 gzip）⇒ 不压缩，不能拿未声明的编码去回",
    (() => { const r = fakeRes(); sendJson(reqWith("br"), r, 200, BIG); return r.headers["Content-Encoding"] == null && r.body.length === Buffer.byteLength(BIG_JSON); })());
}

console.log("\n=== 3. 阈值与开关 ===");
{
  const small = { ok: true, msg: "小响应" };
  const r1 = fakeRes(); sendJson(reqWith("gzip"), r1, 200, small);
  chk("① 小 body（< 16 KB）不压缩（压缩后反而更大）", r1.headers["Content-Encoding"] == null &&
    r1.body.length === Buffer.byteLength(JSON.stringify(small)), r1.body.length + "B / 阈值 " + MIN_BYTES);
  const r2 = fakeRes(); sendJson(reqWith("gzip"), r2, 200, BIG, { gzip: false });
  chk("② `gzip:false` 强制不压缩（给需要原样 body 的调用方）", r2.headers["Content-Encoding"] == null &&
    r2.body.equals(Buffer.from(BIG_JSON, "utf8")));
  const r3 = fakeRes(); sendJson(reqWith("gzip"), r3, 200, BIG, { minBytes: 10 * 1024 * 1024 });
  chk("③ `minBytes` 可覆盖（大阈值 ⇒ 压缩关闭）", r3.headers["Content-Encoding"] == null);
  chk("④ 默认阈值 = 16 KB（写死在模块常量里，调用方不传也一致）", MIN_BYTES === 16 * 1024);
}

console.log("\n=== 4. 中文/字节长度（判据有牙） ===");
{
  /* 300 个汉字 ≈ 900 字节 / String.length = 300 —— 用 String.length 判阈值会把它当"小 body" */
  const cn = { text: "涨".repeat(300) };
  const r = fakeRes(); sendJson(reqWith("gzip"), r, 200, cn, { minBytes: 500 });
  chk("① 按**字节数**判阈值：300 个汉字（900B）≥ 500 ⇒ 压缩（按 length 会判 300 < 500 而不压缩）",
    r.headers["Content-Encoding"] === "gzip" && zlib.gunzipSync(r.body).toString("utf8") === JSON.stringify(cn),
    "length=300 / bytes=" + Buffer.byteLength(JSON.stringify(cn)));
  chk("② 负向：把同一 body 的 minBytes 提到 2000 ⇒ 不压缩（证明 ① 不是恒真）",
    (() => { const r2 = fakeRes(); sendJson(reqWith("gzip"), r2, 200, cn, { minBytes: 2000 }); return r2.headers["Content-Encoding"] == null; })());
}

console.log("\n=== 5. 纯函数 acceptsGzip ===");
{
  chk("① true/false 向量", acceptsGzip({ headers: { "accept-encoding": "gzip" } }) === true &&
    acceptsGzip({ headers: { "Accept-Encoding": "deflate, gzip" } }) === true &&
    acceptsGzip({ headers: { "accept-encoding": "identity" } }) === false &&
    acceptsGzip(null) === false && acceptsGzip({}) === false);
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
