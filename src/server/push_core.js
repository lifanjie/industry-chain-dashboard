#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * push_core.js — 零依赖 Web Push（RFC 8291 消息加密 + RFC 8292 VAPID 鉴权）
 *
 * 为什么自己实现：
 *   服务器上不想为了推送引入 npm 依赖（web-push 及其依赖树）。Node 自带
 *   ECDH(P-256) / HKDF / AES-128-GCM / ES256 签名，足够完成标准 Web Push。
 *
 * 实现内容：
 *   ① VAPID 密钥对：首次自动生成（VAPID_PUBLIC 是 base64url 未压缩点，前端用它 subscribe）
 *   ② 消息加密（aes128gcm，RFC 8188 内容编码）：
 *        ikm = ECDH(as_priv, ua_pub)
 *        salt 随机 16B
 *        密钥派生 PRK_key = HKDF(salt, ikm, "WebPush: info" || ua_pub || as_pub, 32)
 *        CEK = HKDF(salt, PRK_key, "Content-Encoding: aes128gcm\0", 16)
 *        NONCE = HKDF(salt, PRK_key, "Content-Encoding: nonce\0", 12)
 *        载荷 = 明文 || 0x02 || 0x00…（记录分隔符 + padding）
 *        密文 = AES-128-GCM(CEK, NONCE, 载荷)
 *        body = salt(16) || rs(4, 大端=4096) || idlen(1)=65 || as_pub(65) || 密文
 *   ③ VAPID JWT（ES256）：aud=origin(推送服务的源) / exp=now+12h / sub=mailto:
 *        头 Authorization: vapid t=<jwt>, k=<公钥base64url>
 *   ④ 发送：HTTPS POST（TLS 必需）；201/200 成功，404/410 → 订阅失效应删除
 *
 * 用法：
 *   const P = require("./push_core.js");
 *   P.init(dir)                                   // 读取或生成 VAPID 密钥
 *   P.publicKey()                                 // 给前端的 applicationServerKey
 *   await P.send(subscription, payloadObject)      // 发送一条通知
 *
 * 自检：node push_core.js --selftest （加密后用本地解密回路验证，不需要真订阅）
 * ==========================================================================*/
"use strict";
const crypto = require("crypto"); const fs = require("fs");
const https = require("https");
const path = require("path");

let DIR = DATA, KEYS = null;   /* DIR = 数据/台账目录（`init(dir)` 可覆盖）—— ★ N238：**键文件跟着它走**（旧写法恒用 `DATA` ⇒ `init(dir)` 是个空操作）；KEYS = {pub: Buffer(65), priv: Buffer(32)} 缓存 */const KEY_FILE = () => path.join(DIR, "vapid_keys.json");

/* ---------- base64url ---------- */
const b64u = buf => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");

/* ---------- VAPID 密钥 ---------- */
function init(dir, opts) {
  DIR = dir || DIR;
  const o = opts || {};
  if (o.vapidPublic && o.vapidPrivate) {
    const pub = unb64u(o.vapidPublic), priv = unb64u(o.vapidPrivate);
    if (pub.length === 65 && priv.length === 32) { KEYS = { pub: pub, priv: priv }; return KEYS; }
  }
  try {
    const j = JSON.parse(fs.readFileSync(KEY_FILE(), "utf8"));
    if (j.publicKey && j.privateKey) {
      const pub = unb64u(j.publicKey), priv = unb64u(j.privateKey);
      if (pub.length === 65 && priv.length === 32) { KEYS = { pub: pub, priv: priv }; return KEYS; }
      throw new Error("密钥长度不对（公钥 " + pub.length + " / 私钥 " + priv.length + " 字节" + (priv.length === 31 ? "；★ N279：旧版生成器会丢前导零，升级后不再产生这种文件" : "") + "）");
    }
    throw new Error("缺少 publicKey/privateKey 字段");
  } catch (e) {
    /* 密钥文件损坏（截断、手工改过、被临时脚本写坏）时**自动重建**，否则后面签名会抛出
     * 看不懂的 "asn1 not enough data"（实测踩过）。重建后旧订阅需重新订阅。 */
    if (fs.existsSync(KEY_FILE())) {
      console.log("[push] vapid_keys.json 不可用（" + e.message + "）→ 重新生成；旧订阅需重新订阅");
      try { fs.renameSync(KEY_FILE(), KEY_FILE() + ".bad"); } catch (e2) { }
    }
  }
  const ecdh = o.ecdh || crypto.createECDH("prime256v1"); if (!o.ecdh) ecdh.generateKeys();   /* ★ N279：`opts.ecdh` 只为**可测**（把"前导零私钥"这种 1/256 的偶发**确定地**注入进来） */
  const p0 = ecdh.getPrivateKey();   /* ★ N279：**`getPrivateKey()` 在标量最高字节为 0 时会去掉那个前导零**（实测 20000 对里 74 对短一字节 = 0.37% ⇒ 与 1/256 相符）：31 字节的私钥写进文件、同进程还会拿它签出**验不过**的 JWT（push 端点 403），下个进程读到时又判"长度不对"⇒ 改名 `.bad` 重新生成 ⇒ **所有订阅失效**。左补零到 32 字节是**同一个标量**，必须补 */
  KEYS = { pub: ecdh.getPublicKey(), priv: p0.length === 32 ? p0 : Buffer.concat([Buffer.alloc(Math.max(0, 32 - p0.length)), p0]) };
  try {
    /* ★ N238：**原子落盘**（同目录 `tmp` + `rename`）—— 非原子写会让"正好在写"的读者看到**半个文件**；实测 2026-09-30
     *   `npm run check` 的③部署口径就崩在 `jwt()` 的 `createPrivateKey`（asn1 not enough data），`rename` 后读者只见完整版。 */
    const tmp = KEY_FILE() + ".tmp" + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({
      publicKey: b64u(KEYS.pub), privateKey: b64u(KEYS.priv),
      gen: new Date().toISOString(), note: "Web Push VAPID 密钥（勿泄露私钥；删除后所有订阅需重新订阅）"
    }, null, 1));
    fs.renameSync(tmp, KEY_FILE());
    console.log("[push] 已生成 VAPID 密钥 → vapid_keys.json");
  } catch (e) { console.log("[push] VAPID 密钥写入失败（仍可用于本次运行）：" + e.message); }
  return KEYS;
}
/* ★ N238：`ensure()` 也**复核长度**（不只看 `KEYS` 在不在）—— 短私钥一律**重建**，别让签名抛看不懂的 asn1 错。 */
function ensure() { if (!KEYS || !KEYS.priv || KEYS.priv.length !== 32 || !KEYS.pub || KEYS.pub.length !== 65) init(DIR); return KEYS; }
function publicKey() { return b64u(ensure().pub); }

/* ---------- 消息加密（aes128gcm） ---------- */
function hkdf(salt, ikm, info, len) {
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from(info), len));
}
function encrypt(payloadBuf, uaPubBuf, opts) {
  const o = opts || {};
  const k = ensure();
  const as = crypto.createECDH("prime256v1");
  as.setPrivateKey(k.priv);
  const asPub = k.pub;
  if (!Buffer.isBuffer(uaPubBuf) || uaPubBuf.length !== 65) throw new Error("订阅公钥格式不对（应为 65 字节未压缩点）");
  const shared = as.computeSecret(uaPubBuf);
  const salt = o.salt ? Buffer.from(o.salt) : crypto.randomBytes(16);
  const ikmInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPubBuf, asPub]);
  const prk = hkdf(salt, shared, ikmInfo, 32);
  const cek = hkdf(salt, prk, "Content-Encoding: aes128gcm\0", 16);
  const nonce = hkdf(salt, prk, "Content-Encoding: nonce\0", 12);
  /* 单记录：明文 + 记录分隔符 0x02（+ 可选 padding 全 0） */
  const pad = Buffer.alloc(o.pad || 0);
  const plain = Buffer.concat([payloadBuf, Buffer.from([2]), pad]);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(o.rs || 4096, 0);
  return { body: Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]), salt: salt, cek: cek, nonce: nonce, asPub: asPub };
}
/* 本地解密回路（仅用于自检：验证加密可被对应私钥还原） */
function decryptLocal(enc, uaPrivate, uaPub) {
  const salt = enc.salt;
  const asPub = enc.asPub;
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPub);
  const ikmInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, asPub]);
  const prk = hkdf(salt, shared, ikmInfo, 32);
  const cek = hkdf(salt, prk, "Content-Encoding: aes128gcm\0", 16);
  const nonce = hkdf(salt, prk, "Content-Encoding: nonce\0", 12);
  const buf = enc.body;
  const cipherText = buf.slice(21 + 65);
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(cipherText.slice(-16));
  const out = Buffer.concat([d.update(cipherText.slice(0, -16)), d.final()]);
  return out.slice(0, -1);      // 去掉记录分隔符
}

/* ---------- VAPID JWT（ES256） ---------- */
function jwt(audience, subject) {
  const k = ensure();
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const now = Math.floor(Date.now() / 1000);
  const claims = b64u(Buffer.from(JSON.stringify({ aud: audience, exp: now + 12 * 3600, sub: subject || "mailto:admin@localhost" })));
  const input = header + "." + claims;
  const der = crypto.sign("sha256", Buffer.from(input), {
    key: crypto.createPrivateKey({ key: pkcs8(ensure().priv, ensure().pub), format: "der", type: "pkcs8" }),
    dsaEncoding: "ieee-p1363"      // 输出原始 r||s（64 字节），JWS 需要这个格式而不是 DER
  });
  return input + "." + b64u(der);
}
/* 原始 32 字节私钥 → PKCS#8 DER（EC P-256）：
 *   30 2e                                  SEQUENCE(46)
 *     02 01 00                             版本 0
 *     30 05 06 03 2b 65 6e                 算法 OID 1.2.840.10045.3.1.7（prime256v1）
 *     04 22 00 <32 字节私钥>                 OCTET STRING 内含 ECPrivateKey
 * 注意：这里只放私钥，**不能**再拼 65 字节公钥（曾因此报 asn1 not enough data） */
/* 原始 32 字节私钥 + 65 字节公钥 → PKCS#8 DER（EC P-256），手工构造（实测可通过 OpenSSL 解析）：
 *   30 81 87                                  SEQUENCE(135)
 *     02 01 00                                   version = 0
 *     30 13                                      AlgorithmIdentifier(19)
 *       06 07 2a8648ce3d0201                        OID 1.2.840.10045.2.1（id-ecPublicKey）
 *       06 08 2a8648ce3d030107                      prime256v1
 *     04 6d                                      OCTET STRING(109)
 *       30 6b                                      ECPrivateKey SEQUENCE(107)
 *         02 01 01                                   version = 1
 *         04 20 <32 字节私钥>                          privateKey
 *         a1 44                                      [1]（公钥，显式标记）
 *           03 42 00 04 <X||Y 64 字节>                 BIT STRING
 * 三个实测踩过的坑（都会报 asn1/DECODER 错误）：
 *   ① 曲线参数 OID（prime256v1）不能省
 *   ② [1] 里嵌的是完整 BIT STRING（03 42 00 04…），长度 0x44 而不是 0x42
 *   ③ 私钥必须与内嵌公钥配对 —— 不能拿 Node 导出的骨架换掉末 32 字节（会报 point is not on curve） */
function pkcs8(priv32, pub65) {
  const p = Buffer.from(priv32), q = Buffer.from(pub65 || []);
  if (q.length !== 65) throw new Error("pkcs8 需要 65 字节未压缩公钥");
  const inner = Buffer.concat([
    Buffer.from("0201010420", "hex"), p,
    Buffer.from("a14403420004", "hex"), q.slice(1)
  ]);                                                        // 内容 107
  const octet = Buffer.concat([Buffer.from("046d30 6b".replace(/ /g, ""), "hex"), inner]);
  return Buffer.concat([Buffer.from("308187020100301306072a8648ce3d020106082a8648ce3d030107", "hex"), octet]);
}
/* ---------- 发送 ---------- */
function post(urlStr, headers, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error("订阅端点不是合法 URL")); }
    if (u.protocol !== "https:") return reject(new Error("Web Push 端点必须是 HTTPS"));
    const req = https.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + (u.search || ""), method: "POST",
      headers: Object.assign({ "Content-Length": body.length, "TTL": "86400", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream" }, headers),
      timeout: timeoutMs || 12000
    }, r => {
      let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c);
      r.on("end", () => resolve({ status: r.statusCode, body: d.slice(0, 200) }));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("推送超时")); });
    req.end(body);
  });
}
/* 返回 { ok, status, gone }；gone=true 表示订阅已失效（调用方应删除） */
async function send(sub, payload, opts) {
  const o = opts || {};
  if (!sub || !sub.endpoint) return { ok: false, error: "缺少 endpoint" };
  const uaPub = unb64u((sub.keys && (sub.keys.p256dh || sub.keys.P256DH)) || "");
  const auth = unb64u((sub.keys && (sub.keys.auth || sub.keys.AUTH)) || "");
  if (uaPub.length !== 65 || !auth.length) return { ok: false, error: "订阅缺少 p256dh/auth" };
  const data = Buffer.from(JSON.stringify(payload || {}), "utf8");
  const enc = encrypt(data, uaPub, { pad: o.pad });
  const aud = new URL(sub.endpoint).origin;
  const token = jwt(aud, o.subject);
  const r = await post(sub.endpoint, {
    Authorization: "vapid t=" + token + ", k=" + publicKey()
  }, enc.body, o.timeout);
  const gone = r.status === 404 || r.status === 410;
  return { ok: r.status === 200 || r.status === 201, status: r.status, gone: gone, body: r.body };
}

/* ---------- 自检：加密→本地解密回路 + VAPID JWT 可解析 ---------- */
if (require.main === module) {
  const KNOWN = ["--selftest", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/push_core.js --selftest（加密↔解密回路 + VAPID JWT 自检；**不发推送**）"); if (_g.exit !== null) process.exit(_g.exit);   /* ★ N248：入参闸门（`--help` 退 0、未知标志退 2）—— 放在 `--selftest` 判断**之前**，否则 `--bogus` 会被"条件不成立"静默放过 */
  if (process.argv.indexOf("--selftest") >= 0) {
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "push-"));
  const K = init(tmp);
  console.log("VAPID 公钥长度", K.pub.length, "私钥长度", K.priv.length);
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  const msg = Buffer.from(JSON.stringify({ title: "测试", body: "蓝色光标 跌破止损 12.5", tag: "x" }));
  const enc = encrypt(msg, ua.getPublicKey(), { salt: Buffer.alloc(16, 7) });
  console.log("加密体长度", enc.body.length, "（21 头部 + 65 公钥 + 明文 + 17 tag）");
  const back = decryptLocal(enc, ua.getPrivateKey(), ua.getPublicKey());
  console.log("解密回环:", back.toString("utf8") === msg.toString("utf8") ? "✓ 明文一致" : "✗ 不一致");
  const tk = jwt("https://fcm.googleapis.com");
  const parts = tk.split(".");
  console.log("JWT 段数", parts.length, "头:", Buffer.from(parts[0], "base64").toString("utf8"), "声明:", Buffer.from(parts[1], "base64").toString("utf8"));
  const sig = unb64u(parts[2]);
  console.log("签名长度", sig.length, sig.length === 64 ? "✓（ES256 原始 r||s 64 字节）" : "✗ 应为 64");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("自检完成");
  }
}

module.exports = { init, ensure, publicKey, encrypt, decryptLocal, jwt, send, b64u, unb64u, KEY_FILE };
