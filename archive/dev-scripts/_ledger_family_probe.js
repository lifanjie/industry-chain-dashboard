/* 一次性探针（N302，用完即删）：把"读失败 ⇒ 当空 ⇒ 整份覆盖"这一族在**其余台账**上量一遍。
 * 覆盖两种故障形态：① **损坏**（JSON 解析失败，写一半/断电）② **读不出来**（目录占位/权限）。
 * push_subs.json 走真模块（子进程 + DSH_DATA_DIR）；
 * memo.json 走**真 server.js 的 /api/sync**（起临时服务，AUTH_OFF=1，临时数据根）。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const http = require("http");
const { spawn, spawnSync } = require("child_process");
const ROOT = "D:/dsh";
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) { pass++; console.log("  ✓ " + l + (x ? " ｜ " + x : "")); } else { fail++; console.log("  ✗ " + l + (x ? " ｜ " + x : "")); } };
const runNode = (code, dir) => spawnSync(process.execPath, ["-e", code], {
  cwd: ROOT, encoding: "utf8", env: Object.assign({}, process.env, { DSH_DATA_DIR: dir })
});
function httpReq(o, b) {
  return new Promise((res, rej) => {
    const r = http.request(o, rr => { let s = ""; rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, body: s })); });
    r.on("error", rej); if (b) r.write(b); r.end();
  });
}
async function startServer(dir, port) {
  const s = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: dir, AUTH_OFF: "1", PORT: String(port) }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  for (let i = 0; i < 80; i++) { await sleep(250); try { if ((await httpReq({ host: "127.0.0.1", port, path: "/api/sync" })).code > 0) return s; } catch (e) { } }
  throw new Error("服务没起来");
}
const PUSH_THREE = { updated: "2026-09-30T00:00:00.000Z", subs: [
  { endpoint: "https://push.example/A", keys: { p256dh: "k1", auth: "a1" }, user: "admin" },
  { endpoint: "https://push.example/B", keys: { p256dh: "k2", auth: "a2" }, user: "liwei" }
] };

/* ---------------- 1. push_subs.json ---------------- */
console.log("=== push_subs.json（推送订阅：丢了 = 服务器再也推不到那台设备） ===");
{
  /* 1a 损坏（JSON 解析失败）⇒ 必须留证、且**不许**把已有订阅静默写没 */
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-subs-a-"));
  const raw = JSON.stringify(PUSH_THREE);
  fs.writeFileSync(path.join(d, "push_subs.json"), raw.slice(0, Math.floor(raw.length * 0.6)), "utf8");
  const partial = fs.readFileSync(path.join(d, "push_subs.json"), "utf8");
  const r = runNode("const a=require('./src/server/alerts_server.js'); console.log(JSON.stringify(a.addSub({endpoint:'https://push.example/C',keys:{p256dh:'k3',auth:'a3'}},'admin')));", d);
  const ev = fs.readdirSync(d).find(f => /^push_subs\.json\.corrupt-/.test(f));
  chk("★ 损坏 ⇒ 原件**逐字节留证**（不丢字节，人工可救）", !!ev && fs.readFileSync(path.join(d, ev), "utf8") === partial,
    ev ? ("留证 " + ev + "（" + partial.length + " 字节，与原文件逐字节相同）") : "没有任何留证");
  chk("★ 损坏后仍能继续登记新订阅（用户侧可用）", /"added":true/.test(r.stdout || ""), (r.stdout || "").trim().slice(0, 80));
  fs.rmSync(d, { recursive: true, force: true });

  /* 1b 读不出来（目录占位）⇒ **拒写**：原件一个字都不许动 */
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-subs-b-"));
  fs.mkdirSync(path.join(d2, "push_subs.json"));
  const r2 = runNode("const a=require('./src/server/alerts_server.js'); console.log(JSON.stringify(a.addSub({endpoint:'https://push.example/C',keys:{p256dh:'k3',auth:'a3'}},'admin')));", d2);
  const isDirStill = fs.statSync(path.join(d2, "push_subs.json")).isDirectory();
  chk("★ 读不出来 ⇒ 拒写（那个占位目录原样还在）", isDirStill && /读不出来|被拒/.test(r2.stdout || ""), (r2.stdout || "").trim().slice(0, 110));
  fs.rmSync(d2, { recursive: true, force: true });
}

/* ---------------- 2. memo.json 走真 /api/sync ---------------- */
(async () => {
console.log("\n=== memo.json（多端同步：自选/阈值/列配置，按账号隔离）===");
{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-memo-"));
  const P = path.join(d, "memo.json");
  const two = { updated: "2026-09-30T00:00:00.000Z", accounts: {
    admin: { watch: { storage: ["600519"] }, aacfg: { on: true, chgUp: 5 } },
    liwei: { watch: { storage: ["300058"] }, sort: "chgD" }
  } };
  fs.writeFileSync(P, JSON.stringify(two), "utf8");
  const raw = JSON.stringify(two);
  fs.writeFileSync(P, raw.slice(0, Math.floor(raw.length * 0.6)), "utf8");
  const partial = fs.readFileSync(P, "utf8");
  const srv = await startServer(d, 8936);
  const body = Buffer.from(JSON.stringify({ data: { sort: "pnlD" } }), "utf8");
  const post = await httpReq({ host: "127.0.0.1", port: 8936, path: "/api/sync", method: "POST",
    headers: { "Content-Type": "application/json", "Content-Length": body.length } }, body);
  const ev = fs.readdirSync(d).find(f => /^memo\.json\.corrupt-/.test(f));
  const after = fs.existsSync(P) ? fs.readFileSync(P, "utf8") : "";
  chk("★ 损坏 ⇒ 原件逐字节留证（截断前的字节一个不少）", !!ev && fs.readFileSync(path.join(d, ev), "utf8") === partial,
    ev ? ("留证 " + ev + "（" + partial.length + " 字节，与原文件逐字节相同）") : "没有留证");
  chk("★ 损坏后 /api/sync 保存照常成功", post.code === 200, "HTTP " + post.code + " " + post.body.slice(0, 60));
  srv.kill(); await sleep(300);

  /* 2b 读不出来（目录占位）⇒ POST 必须 500、目录原样 */
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-memo-b-"));
  fs.mkdirSync(path.join(d2, "memo.json"));
  const srv2 = await startServer(d2, 8937);
  const body2 = Buffer.from(JSON.stringify({ data: { sort: "pnlD" } }), "utf8");
  const post2 = await httpReq({ host: "127.0.0.1", port: 8937, path: "/api/sync", method: "POST",
    headers: { "Content-Type": "application/json", "Content-Length": body2.length } }, body2);
  const get2 = await httpReq({ host: "127.0.0.1", port: 8937, path: "/api/sync" });
  chk("★ 读不出来 ⇒ POST 500（不再静默覆盖）", post2.code === 500, "HTTP " + post2.code + " " + post2.body.slice(0, 90));
  chk("★ 读不出来 ⇒ GET 也 500（不把「判不了」说成「没有配置」）", get2.code === 500, "HTTP " + get2.code);
  chk("★ 那个占位目录原样还在（原件没被动过）", fs.statSync(path.join(d2, "memo.json")).isDirectory());
  srv2.kill(); await sleep(300);
  fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(d2, { recursive: true, force: true });
}

/* ---------------- 3. alerts_log.json ---------------- */
console.log("\n=== alerts_log.json（告警历史；顺手确认同一族已收口） ===");
{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-log-"));
  const raw = JSON.stringify({ updated: "x", items: [{ code: "600519", rule: "chgUp" }, { code: "300058", rule: "stop" }] });
  fs.writeFileSync(path.join(d, "alerts_log.json"), raw.slice(0, Math.floor(raw.length * 0.6)), "utf8");
  const partial = fs.readFileSync(path.join(d, "alerts_log.json"), "utf8");
  const r = runNode("const a=require('./src/server/alerts_server.js'); const j=a.readLog(); console.log(JSON.stringify({items:j.items.length, wrote:a.writeLog({updated:new Date().toISOString(),items:[{code:'000001',rule:'x'}]})}));", d);
  const ev = fs.readdirSync(d).find(f => /^alerts_log\.json\.corrupt-/.test(f));
  chk("★ 告警历史损坏也留证（同一族已收口）", !!ev && fs.readFileSync(path.join(d, ev), "utf8") === partial, ev ? ("留证 " + ev) : "没有留证");
  fs.rmSync(d, { recursive: true, force: true });
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）"));
process.exit(fail ? 1 : 0);
})().catch(e => { console.error("探针异常：" + (e && e.stack)); process.exit(2); });
