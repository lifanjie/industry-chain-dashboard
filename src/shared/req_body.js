/* =============================================================================
 * req_body.js — 请求体（JSON）读取的**唯一实现**（`server.js` 与 `auth_core.js` 共用）
 *
 * 为什么收口（2026-09-26）：原先两份实现已经漂移得很明显 ——
 *   · `server.js` 那份：上限 1MB、超限先回 413 再 `req.destroy()`、**不校验 Content-Type**、
 *     **没有超时**（只发头不发体的半开连接会一直挂着）、回调给的是**字符串**
 *     （于是 5 个调用点各自 `JSON.parse` + 各自回 400）；
 *   · `auth_core.js` 那份：上限 64KB、只收 `application/json`（415）、半开连接 10s 回 408、
 *     回调给**已解析的对象**、响应带 `Cache-Control: no-store`。
 * 结果：同一个看板的两类接口，对同一份错误请求给出完全不同的状态码与文案（"bad json" vs 415/408）。
 * 现在合成一份，行为由调用方通过 `opts` 选择（上限 / 是否只收 JSON / 是否允许数组 / 超时）。
 *
 * 约定（与收口前 auth_core 的行为一致，且被 `test_auth` 钉住）：
 *   · 失败时**本模块自己响应**（415 非 JSON / 413 超限 / 400 坏 JSON 或形状不符 / 408 半开超时），
 *     然后回调 `null`；调用方只需 `readJsonBody(req, res, j => { if (!j) return; ... })`。
 *   · 响应**发完再断开**（直接 destroy 会把还没 flush 的 408/413 一起掐掉，客户端又变回"网络错误"）。
 *   · **没写** Content-Type 时放行（curl / 老脚本），写了别的类型才拒 —— 跨站表单提交带不了
 *     `application/json`，这是 CSRF 的一层纵深防御。
 * ==========================================================================*/
"use strict";

const DEFAULTS = {
  max: 64 * 1024,      // 体积上限（字节）
  jsonOnly: true,      // 只收 application/json（缺失时放行，见文件头）
  allowArray: false,   // 顶层数组是否合法（持仓、AI 消息面接受裸数组）
  timeoutMs: 10 * 1000 // 半开连接超时；0 = 不设
};

/* 统一的 JSON 响应出口（带 no-store；headersSent 守卫避免二次写头抛 ERR_HTTP_HEADERS_SENT） */
function sendJson(res, code, obj, headers) {
  if (!res || res.headersSent || res.writableEnded) return;
  res.writeHead(code, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, headers || {}));
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, res, cb, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  const limit = Math.floor(o.max / 1024) + "KB";
  const fail = (code, obj) => { sendJson(res, code, obj); cb(null); };

  const ct = String((req.headers && req.headers["content-type"]) || "").split(";")[0].trim().toLowerCase();
  if (o.jsonOnly && ct && ct !== "application/json") return fail(415, { error: "请求体必须是 application/json" });
  const len = parseInt((req.headers && req.headers["content-length"]) || "0", 10) || 0;
  if (len > o.max) return fail(413, { error: "payload too large", hint: "请求体过大（上限 " + limit + "）", max: o.max });

  let d = "", done = false;
  /* 断开要等响应**真的发完**再 destroy（否则客户端只看到 socket 重置、"网络错误"） */
  const closeAfterReply = r => {
    const kill = () => { try { req.destroy(); } catch (e) { } };
    if (r.writableFinished) kill(); else r.on("finish", kill);
  };
  const finish = j => {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    req.removeListener("data", onData);
    req.removeListener("end", onEnd);
    cb(j);
  };
  const tooBig = () => {
    sendJson(res, 413, { error: "payload too large", hint: "请求体过大（上限 " + limit + "）", max: o.max });
    closeAfterReply(res);
    finish(null);
  };
  const timer = o.timeoutMs > 0 ? setTimeout(() => {
    if (done) return;
    sendJson(res, 408, { error: "请求超时" });
    closeAfterReply(res);
    finish(null);
  }, o.timeoutMs) : null;
  const onData = c => { if (done) return; d += c; if (d.length > o.max) tooBig(); };
  const onEnd = () => {
    if (done) return;
    let j = null;
    try { j = JSON.parse(d || "{}"); } catch (e) { j = null; }
    const shape = j !== null && typeof j === "object" && (o.allowArray || !Array.isArray(j));
    if (!shape) return fail(400, { error: "bad json" });
    finish(j);
  };
  req.on("data", onData);
  req.on("end", onEnd);
  req.on("error", () => finish(null));
}

module.exports = { readJsonBody: readJsonBody, sendJson: sendJson, DEFAULTS: DEFAULTS };
