#!/usr/bin/env node
/* =============================================================================
 * webhook_preflight.js — 「今晚这条推送真的发得出去吗」的**投递链路预检**（★ N373）
 *
 * 为什么要它：到 N372 为止，"配了没有"只看 `hookUrl()` 非空、"发没发出去"只能事后读台账；
 *   中间那一段（**域名还解析得出来吗 / 主机还连得上吗 / 证书还受信吗**）**没有任何检查** ——
 *   而它们一旦坏掉，收盘链那一步会把 `webhook=ECONNREFUSED…` 记进台账，**当天就再也补不回来了**
 *   （有界重试只重试 3 次、几秒钟的事）。开盘前跑一次这条，能把"收不到"挡在事发之前。
 *
 * 三条硬约束（都是有意写死的）：
 *   ① **绝不 POST** —— 本工具一个消息都不发（要发真消息用现成入口
 *      `node src/server/alerts_server.js --test-webhook`，它才是那件事的唯一实现）；
 *   ② **绝不回显地址** —— Server酱/企业微信的密钥就在 URL 的**路径或查询串**里，本工具只打印
 *      协议 + 主机 + 端口；`--json` 同理（配置只报来源，不报值）；
 *   ③ 判不了就说判不了 —— 本地**证明不了**"密钥还有效"与"消息到了手机"，结论里如实写上。
 *
 * 用法：node tools/webhook_preflight.js [--dir=<数据根>] [--timeout=8000] [--json]
 * 退出码：0 = 配置在且 DNS/TCP/TLS 全通；1 = 有结论性的问题（没配 / 解析不了 / 连不上 / 证书不受信）；2 = 参数错
 * ==========================================================================*/
"use strict";
const path = require("path"), dns = require("dns"), net = require("net"), tls = require("tls");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const Delivery = require(path.join(ROOT, "src", "server", "alerts_delivery.js"));

const args = process.argv.slice(2);
/* 入参闸门走**唯一实现**（`--help` 退 0、未知标志退 2，都在"做任何事之前"）：
 * 本工具会真去连一个外部主机，拼错一个字母就变成"跑一件别的事"。⚠ 写法必须让 N293 的探测器认出来
 * （它认字面量 `require("../src/shared/cli_flags.js")` 或 `const KNOWN… = [`）。 */
const KNOWN = ["--dir", "--timeout", "--json"];
const _g = require("../src/shared/cli_flags.js").apply(args, KNOWN, "用法：node tools/webhook_preflight.js [--dir=<数据根>] [--timeout=8000] [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const VAL = (n, d) => { const a = args.filter(x => x.indexOf(n + "=") === 0)[0]; return a == null ? d : a.slice(n.length + 1); };
const DIR = VAL("--dir", DATA);
const MS = Math.max(500, parseInt(VAL("--timeout", "8000"), 10) || 8000);
const AS_JSON = args.indexOf("--json") >= 0;

const out = { configured: false, source: null, protocol: null, host: null, port: null,
  dns: { ok: false, addr: null, code: null }, tcp: { ok: false, ms: null, code: null },
  tls: { ok: null, authorized: null, ms: null, code: null }, ok: false, verdict: "" };
const say = s => { if (!AS_JSON) console.log(s); };
const finish = () => { if (AS_JSON) console.log(JSON.stringify(out, null, 1)); process.exit(out.ok ? 0 : 1); };

const url = Delivery.hookUrl(DIR);   /* ★ 配置解析走**唯一实现**（env 优先，其次 <数据根>/.alert_webhook） */
if (!url) {
  out.source = process.env.ALERT_WEBHOOK ? "ALERT_WEBHOOK（环境变量）" : path.join(DIR, ".alert_webhook");
  out.verdict = "没有配置投递端点 ⇒ **一条推送也发不出去**（面板照旧有名单，用户什么也收不到）";
  say("投递端点预检（**不发任何消息**，也**不回显地址** —— 路径/查询串里是密钥）");
  say("✗ 配置：没找到 —— 看过的地方：" + out.source);
  say("→ " + out.verdict);
  finish();
}
let u;
try { u = new URL(url); } catch (e) {
  out.verdict = "配置了，但**不是合法 URL**：" + e.message;
  say("✗ " + out.verdict); finish();
}
out.configured = true;
out.source = process.env.ALERT_WEBHOOK ? "ALERT_WEBHOOK（环境变量）" : path.join(DIR, ".alert_webhook");
out.protocol = u.protocol;
out.host = u.hostname;
out.port = Number(u.port || (u.protocol === "https:" ? 443 : 80));

say("投递端点预检（**不发任何消息**，也**不回显地址** —— 路径/查询串里是密钥）");
say("配置：configured（来源 " + out.source + "）· 端点 " + out.protocol + "//" + out.host + ":" + out.port);

dns.lookup(out.host, (e, addr) => {
  if (e) { out.dns.code = e.code; out.verdict = "DNS 解析失败（" + e.code + "）⇒ 现在这条推送发不出去"; say("✗ DNS  " + e.code); return finish(); }
  out.dns = { ok: true, addr: addr, code: null };
  say("✓ DNS  " + out.host + " → " + addr);
  const t0 = Date.now();
  const sock = net.connect({ host: out.host, port: out.port }, () => {
    out.tcp = { ok: true, ms: Date.now() - t0, code: null };
    say("✓ TCP  " + out.port + " 端口连通（" + out.tcp.ms + "ms）");
    if (u.protocol !== "https:") {
      out.tls = null; out.ok = true; out.verdict = "HTTP 端点可达（未做 TLS）——本地证明不了「密钥有效」与「到你手机」";
      sock.end(); return finish();
    }
    const t1 = Date.now();
    const ts = tls.connect({ socket: sock, servername: out.host }, () => {
      out.tls = { ok: true, authorized: ts.authorized === true, ms: Date.now() - t1, code: ts.authorizationError || null };
      say("✓ TLS  " + (out.tls.authorized ? "证书可信" : "**证书未通过校验**（" + out.tls.code + "）") + " · " + out.tls.ms + "ms");
      out.ok = true;
      out.verdict = "网络这一段通。⚠ 本地**证明不了**「密钥仍然有效」与「消息到了你手机」——" +
        "要证明密钥有效请用现成入口 `node src/server/alerts_server.js --test-webhook`（**它会真发一条**）";
      say("→ " + out.verdict);
      ts.end(); finish();
    });
    ts.on("error", err => { out.tls = { ok: false, authorized: false, ms: Date.now() - t1, code: err.code || err.message }; out.verdict = "TLS 握手失败（" + out.tls.code + "）⇒ 推送发不出去"; say("✗ TLS  " + out.tls.code); sock.destroy(); finish(); });
  });
  sock.setTimeout(MS, () => { out.tcp.code = "ETIMEDOUT"; out.verdict = "TCP 超时（" + MS + "ms 没连上）⇒ 推送发不出去"; say("✗ TCP  超时"); sock.destroy(); finish(); });
  sock.on("error", err => { out.tcp.code = err.code || err.message; out.verdict = "TCP 连不上（" + out.tcp.code + "）⇒ 推送发不出去"; say("✗ TCP  " + out.tcp.code); finish(); });
});
