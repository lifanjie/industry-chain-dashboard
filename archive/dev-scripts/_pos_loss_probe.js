/* 一次性探针：复现「持仓数据丢失」的服务端路径。
 * 用临时数据根 + AUTH_OFF=1 起真 server.js，全程不碰 data/。
 * 判据：
 *   P1 正常往返（基线）
 *   P2 positions.json 存在但**读不出来**（模拟写了一半/权限/损坏）时，
 *      GET 是否静默回空、POST 是否把空 store 写回盘 ⇒ 真持仓永久丢失
 *   P3 并发 POST 是否丢账号
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawn } = require("child_process");
const http = require("http");

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "posprobe-"));
const PORT = 8931;
const ROOT = "D:/dsh";

function req(method, p, body) {
  return new Promise((res, rej) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body), "utf8");
    const q = http.request({ host: "127.0.0.1", port: PORT, path: p, method,
      headers: data ? { "Content-Type": "application/json", "Content-Length": data.length } : {} }, s => {
      let d = ""; s.setEncoding("utf8"); s.on("data", c => d += c);
      s.on("end", () => res({ code: s.statusCode, body: d }));
    });
    q.on("error", rej); q.end(data);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: DIR, AUTH_OFF: "1", PORT: String(PORT), DSH_PORT: String(PORT) }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let log = "";
  srv.stdout.on("data", c => log += c); srv.stderr.on("data", c => log += c);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(250); try { const r = await req("GET", "/api/positions"); up = r.code > 0; } catch (e) { } }
  if (!up) { console.log("服务没起来，日志：\n" + log.slice(-1500)); srv.kill(); process.exit(1); }

  const POS = path.join(DIR, "positions.json");
  const GOOD = { updated: "2026-09-30T00:00:00.000Z", accounts: { admin: [
    { code: "603893", name: "瑞芯微", cost: 190.071, shares: 200, stop: null, target: null, buyDate: "2026-09-21", note: "" },
    { code: "300058", name: "蓝色光标", cost: 13.875, shares: 4800, stop: 12.5, target: 15.5, buyDate: "2026-09-15", note: "不该丢" }
  ] } };

  console.log("== P1 正常往返 ==");
  let r = await req("POST", "/api/positions", { positions: GOOD.accounts.admin });
  console.log("POST →", r.code, r.body.slice(0, 80));
  r = await req("GET", "/api/positions");
  let g = JSON.parse(r.body);
  console.log("GET  → 条数 =", g.positions.length, "| 落盘 accounts.admin =", (JSON.parse(fs.readFileSync(POS, "utf8")).accounts.admin || []).length);

  console.log("\n== P2 盘上文件读不出来（模拟写了一半 / 损坏 / 权限）==");
  fs.writeFileSync(POS, '{"updated":"2026-09-30T00:00:00.000Z","accounts":{"admin":[{"code":"6038', "utf8");   // 截断的 JSON
  r = await req("GET", "/api/positions");
  g = JSON.parse(r.body);
  console.log("GET  → 条数 =", g.positions.length, "（好数据还在文件里，但读不出来）");
  r = await req("POST", "/api/positions", { positions: [{ code: "600000", name: "浦发银行" }] });
  console.log("POST →", r.code, r.body.slice(0, 80));
  const after = fs.readFileSync(POS, "utf8");
  const nAfter = (JSON.parse(after).accounts.admin || []).length;
  console.log("落盘后 accounts.admin =", nAfter, "｜ 文件内容 =", after.replace(/\s+/g, " ").slice(0, 140));
  console.log("⇒ 损坏前那 2 条真持仓：" + (after.includes("603893") ? "还在" : "**已永久丢失**"));

  console.log("\n== P3 并发 POST（两个标签页各存一次）==");
  fs.writeFileSync(POS, JSON.stringify({ accounts: {} }), "utf8");
  await Promise.all([
    req("POST", "/api/positions", { positions: [{ code: "600519", name: "贵州茅台" }] }),
    req("POST", "/api/positions", { positions: [{ code: "000001", name: "平安银行" }] })
  ]);
  g = JSON.parse((await req("GET", "/api/positions")).body);
  console.log("并发两次 POST 后 GET 条数 =", g.positions.length, "（期望 1：每个账号一份，看谁最后写）");

  fs.rmSync(DIR, { recursive: true, force: true });
  srv.kill();
  process.exit(0);
})().catch(e => { console.error("探针异常：", e && e.stack); process.exit(2); });
