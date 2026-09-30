/* 一次性探针（第二轮）：修完之后重跑同一批场景，验证"持仓不再丢"。
 * 临时数据根 + 真 server.js，不碰 data/。 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawn } = require("child_process");
const http = require("http");

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "posprobe2-"));
const PORT = 8932, ROOT = "D:/dsh";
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
const POS = path.join(DIR, "positions.json");
const GOOD = [{ code: "603893", name: "瑞芯微", cost: 190.071, shares: 200, stop: null, target: null, buyDate: "2026-09-21", note: "" },
  { code: "300058", name: "蓝色光标", cost: 13.875, shares: 4800, stop: 12.5, target: 15.5, buyDate: "2026-09-15", note: "不该丢" }];

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: DIR, AUTH_OFF: "1", PORT: String(PORT) }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let log = ""; srv.stdout.on("data", c => log += c); srv.stderr.on("data", c => log += c);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(250); try { up = (await req("GET", "/api/positions")).code > 0; } catch (e) { } }
  if (!up) { console.log("服务没起来：\n" + log.slice(-1200)); srv.kill(); process.exit(1); }

  console.log("== A 基线：往返 + 原子写 ==");
  console.log("POST →", (await req("POST", "/api/positions", { positions: GOOD })).code);
  let g = JSON.parse((await req("GET", "/api/positions")).body);
  console.log("GET 条数 =", g.positions.length, "｜ .tmp 残留 =", fs.existsSync(POS + ".tmp"), "｜ .bak =", fs.existsSync(POS + ".bak"));

  console.log("\n== B 盘上文件损坏（截断）：真持仓必须救得回，且不被后续保存抹掉 ==");
  fs.writeFileSync(POS, '{"updated":"2026-09-30T00:00:00.000Z","accounts":{"admin":[{"code":"6038', "utf8");
  let r = await req("GET", "/api/positions");
  console.log("GET →", r.code, "条数 =", JSON.parse(r.body).positions.length, "｜ corrupt =", JSON.parse(r.body).corrupt);
  const quar = fs.readdirSync(DIR).filter(f => f.includes(".corrupt-"));
  console.log("留证文件 =", quar, "｜ 留证里那 2 条还在 =", quar.length ? fs.readFileSync(path.join(DIR, quar[0]), "utf8").includes("603893") : false);
  r = await req("POST", "/api/positions", { positions: [{ code: "600000", name: "浦发银行" }] });
  console.log("POST 新持仓 →", r.code, r.body.slice(0, 60));
  console.log("留证文件仍在 =", fs.readdirSync(DIR).filter(f => f.includes(".corrupt-")).length === 1);
  console.log("⇒ 原 2 条：", fs.readdirSync(DIR).some(f => f.includes(".corrupt-") && fs.readFileSync(path.join(DIR, f), "utf8").includes("603893")) ? "**可从留证恢复**" : "**丢了**");

  console.log("\n== C 文件读不出来（用目录占位）：两个方向都必须拒绝，不许覆盖 ==");
  fs.rmSync(POS, { force: true }); fs.rmSync(POS + ".bak", { force: true });
  fs.mkdirSync(POS);
  r = await req("GET", "/api/positions");
  console.log("GET →", r.code, r.body.slice(0, 110));
  r = await req("POST", "/api/positions", { positions: [{ code: "600519", name: "贵州茅台" }] });
  console.log("POST →", r.code, r.body.slice(0, 110));
  console.log("那个目录还在（原件没被动过）= ", fs.statSync(POS).isDirectory());
  fs.rmdirSync(POS);

  console.log("\n== D 并发两次 POST（两个标签页）：不许互相抹掉 ==");
  fs.writeFileSync(POS, JSON.stringify({ accounts: {} }), "utf8");
  const [a, b] = await Promise.all([
    req("POST", "/api/positions", { positions: [{ code: "600519", name: "贵州茅台" }] }),
    req("POST", "/api/positions", { positions: [{ code: "000001", name: "平安银行" }] })
  ]);
  g = JSON.parse((await req("GET", "/api/positions")).body);
  console.log("两次都成功 =", a.code === 200 && b.code === 200, "｜ 最终条数 =", g.positions.length, "（1 是正常的：同一账号最后一次覆盖；关键是账号没被清空）");

  fs.rmSync(DIR, { recursive: true, force: true });
  srv.kill();
  process.exit(0);
})().catch(e => { console.error("探针异常：", e && e.stack); process.exit(2); });
