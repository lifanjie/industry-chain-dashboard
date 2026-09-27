/* 固化"443 是否已解除注释"的判定，并把指纹打进 .pack_info.txt，
 * 这样任何时候都能从"包外"核对包内那份配置的真实状态。
 * 判定要点：**只看未注释行**——文里有多处含 `listen 443` 的中文说明注释，
 * 用全文正则去数会把说明文字误当成配置（这正是"看起来还没解除"的常见误解来源）。 */
"use strict";
const fs = require("fs");
const path = require("path");
const P = process.argv[2] || path.join(__dirname, "..", "deploy", "nginx-dashboard.conf");

const raw = fs.readFileSync(P, "utf8");
const LF = raw.split(/\r?\n/);
const activeLines = LF
  .map((l, i) => ({ i: i + 1, text: l }))
  .filter(o => !/^\s*#/.test(o.text));

const active443 = activeLines.filter(o => /^\s*listen\s+(\[::\]:)?443\s+ssl\s*;/.test(o.text));
const active80 = activeLines.filter(o => /^\s*listen\s+(\[::\]:)?80\s*;/.test(o.text));
const activeServers = activeLines.filter(o => /^\s*server\s*\{/.test(o.text));
const activeFwd = activeLines.filter(o => /proxy_set_header\s+X-Forwarded-Proto\s+https/.test(o.text));
const activeCert = activeLines.filter(o => /^\s*ssl_certificate\s+\S+/.test(o.text));
const redirect301 = activeLines.filter(o => /return\s+301\s+https:/.test(o.text));

/* 注释里提到 443 的行（说明文字），单独统计以便和"真配置"区分 */
const comment443 = LF.filter(l => /^\s*#/.test(l) && /listen.*443/.test(l));

const httpsEnabled = active443.length === 2 && activeCert.length === 1 && activeFwd.length === 1;
const out = {
  file: P,
  bytes: Buffer.byteLength(raw),
  sha256: require("crypto").createHash("sha256").update(raw).digest("hex"),
  active_server_blocks: activeServers.map(o => o.i),
  active_listen_443: active443.map(o => o.i + ":" + o.text.trim()),
  active_listen_80: active80.map(o => o.i + ":" + o.text.trim()),
  active_ssl_certificate: activeCert.map(o => o.i + ":" + o.text.trim()),
  active_x_forwarded_proto_https: activeFwd.map(o => o.i),
  active_return_301: redirect301.map(o => o.i + ":" + o.text.trim()),
  comment_only_lines_mentioning_443: comment443.length,
  https_enabled: httpsEnabled,
};

console.log("=== " + P + " ===");
console.log("  活动 server 块           : 第 " + out.active_server_blocks.join("/") + " 行（共 " + activeServers.length + " 个）");
console.log("  活动 listen 443 ssl      : " + (out.active_listen_443.join("  ") || "无"));
console.log("  活动 listen 80           : " + (out.active_listen_80.join("  ") || "无"));
console.log("  活动 ssl_certificate     : " + (out.active_ssl_certificate.join("  ") || "无"));
console.log("  活动 X-Forwarded-Proto   : " + (out.active_x_forwarded_proto_https.length ? "https（第 " + out.active_x_forwarded_proto_https.join("/") + " 行）" : "无"));
console.log("  活动 301 跳转            : " + (out.active_return_301.join("  ") || "无"));
console.log("  仅注释里提到 443 的行     : " + out.comment_only_lines_mentioning_443 + " 行（说明文字，不是配置）");
console.log("  sha256                   : " + out.sha256.slice(0, 16) + "…");
console.log("  HTTPS 状态               : " + (httpsEnabled ? "✓ 已启用（443 两处 listen + 证书 + XFP https 齐备）" : "✗ 未启用"));

/* 状态文件写到 **`archive/dev-out/`（开发期输出区，P1 约定）**，不跟 CWD 走、也不放仓库根：
 *   ① 原来是裸 `writeFileSync(".nginx_conf_status.json")` ⇒ 在哪个目录执行就写到哪
 *      （实测在 `data/` 下跑过一次，于是 data/ 里多了一个没人认领的 `.nginx_conf_status.json`）；
 *   ② 改成写仓库根虽然确定，但根目录有**白名单**（`structure_audit` 的 EXPECTED 只认 11 个文件），
 *      多一个就会被层依赖门禁判为"根目录残留" —— 不该为一份开发期状态去放宽那条门禁。
 *   本文件没有任何程序读取方（只有 stdout 给人看），所以放归档区最合适。 */
const OUT = path.join(__dirname, "..", "archive", "dev-out", "nginx_status.json");
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log("  （状态已写入 " + path.relative(path.join(__dirname, ".."), OUT) + "）");
process.exit(httpsEnabled ? 0 : 1);
