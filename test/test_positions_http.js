#!/usr/bin/env node
"use strict";
/* =============================================================================
 * test/test_positions_http.js — 持仓接口的**进程级**往返套件（真 `server.js`，临时数据根）
 *
 * 为什么单独一套（前三轮的盲区）：
 *   `test_positions_store.js` 判的是**模块**（读判据/留证/原子写），`test_dashboard.js --server` 判的是
 *   **当前那个服务进程**（`GET/POST /api/positions` 往返 + 落盘），两者都**没有**覆盖：
 *     ① 服务**重启之后**还认不认盘上那份（"写完能读"≠"进程重来还能读"）；
 *     ② **多账号**：`admin` 之外还有 `liwei`（生产 `data/users.json` 实测两个账号）——
 *        保存一个账号**绝不能**把另一个账号的持仓抹掉（这正是本仓历史上"整份覆盖"类缺陷的形态）；
 *     ③ 损坏/读不出来时**接口层**的回码（模块层对了，接口层可能还在把"判不了"翻译成 200+空数组）。
 *   做法：自起真 `server.js`（`DSH_DATA_DIR` 指向临时目录、`AUTH_OFF=1` 单机模式、端口现取空闲），
 *   每一步都断言"盘上的字节 + 接口的读数"，结束时杀进程、删临时根。**不碰 `data/`**。
 *
 * 用法：`node test/test_positions_http.js`（约 3–6s，不需要服务在跑）
 * ==========================================================================*/
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-poshttp-"));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
};
const section = t => console.log("\n=== " + t + " ===");

/* ---------- 真服务：现取一个空闲端口 + 临时数据根 ---------- */
let srv = null;
function freePort() {
  return new Promise((res, rej) => {
    const s = require("net").createServer();
    s.on("error", rej);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
function req(port, method, p, body) {
  return new Promise((res, rej) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body), "utf8");
    const q = http.request({ host: "127.0.0.1", port: port, path: p, method,
      headers: data ? { "Content-Type": "application/json", "Content-Length": data.length } : {} }, s => {
      let d = ""; s.setEncoding("utf8"); s.on("data", c => d += c);
      s.on("end", () => res({ code: s.statusCode, body: d }));
    });
    q.on("error", rej); q.end(data);
  });
}
let PORT = 0, srvLog = "";
async function startServer() {
  srv = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: TMP, AUTH_OFF: "1", PORT: String(PORT) }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  srv.stdout.on("data", c => srvLog += c); srv.stderr.on("data", c => srvLog += c);
  for (let i = 0; i < 80; i++) {
    await sleep(250);
    try { const r = await req(PORT, "GET", "/api/positions"); if (r.code > 0) return; } catch (e) { }
  }
  throw new Error("服务没起来（端口 " + PORT + "）：\n" + srvLog.slice(-600));
}
async function restartServer() { await stopServer(); await startServer(); }
async function stopServer() {
  if (!srv) return;
  const p = srv; srv = null;
  try { p.kill(); } catch (e) { }
  await sleep(400);
}
const disk = () => { try { return JSON.parse(fs.readFileSync(path.join(TMP, "positions.json"), "utf8")); } catch (e) { return null; } };
const codesOf = j => { const a = (j && j.accounts) || {}; return Object.keys(a).map(k => k + ":" + (a[k] || []).map(x => x.code).join("+")); };

(async () => {
  section("0. 起真服务（临时数据根）");
  PORT = await freePort();
  await startServer();
  chk("服务已就绪（GET /api/positions 有响应）", true, "端口 " + PORT + " · 数据根 " + TMP);
  chk("全新部署：文件不存在时 GET 回空数组（不是 500）", (await req(PORT, "GET", "/api/positions")).code === 200);

  section("1. 多账号：保存一个账号**不许**抹掉另一个账号（历史缺陷形态）");
  /* 直接往盘上写一份"两个人各有持仓"的 v2 台账，再让服务从盘上读 —— 这就是 `liwei` 的现场 */
  fs.writeFileSync(path.join(TMP, "positions.json"), JSON.stringify({
    updated: "2026-09-30T00:00:00.000Z",
    accounts: {
      admin: [{ code: "603893", name: "瑞芯微", cost: 190.071, shares: 200, target: 210, buyDate: "2026-09-21", note: "甲的" }],
      liwei: [{ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4800, stop: 12.5, buyDate: "2026-09-15", note: "乙的" }]
    }
  }, null, 1), "utf8");
  await restartServer();
  const g1 = JSON.parse((await req(PORT, "GET", "/api/positions")).body);
  chk("★ 重启后认得盘上那份（admin 的持仓在）", (g1.positions || []).some(p => p.code === "603893"), JSON.stringify((g1.positions || []).map(p => p.code)));
  chk("★ 重启后 admin 那条的字段完整（cost/target/buyDate 都在）",
    !!g1.positions[0] && g1.positions[0].cost === 190.071 && g1.positions[0].target === 210 && g1.positions[0].buyDate === "2026-09-21",
    JSON.stringify(g1.positions[0] || {}).slice(0, 120));
  chk("AUTH_OFF 单机模式 = admin 视角（只回自己那份）", (g1.positions || []).length === 1 && g1.positions[0].code === "603893");
  /* 保存 admin（只发它自己那一条）—— liwei 那份必须原样留着 */
  const put = await req(PORT, "POST", "/api/positions", { positions: [{ code: "603893", name: "瑞芯微", cost: 191.5, shares: 200, buyDate: "2026-09-21" }] });
  chk("POST 保存 admin 成功", put.code === 200, put.body.slice(0, 60));
  const onDisk = disk();
  chk("★★ 盘上 liwei 的持仓**一条不少**（保存一个账号不覆盖另一个账号）",
    !!(onDisk && onDisk.accounts && onDisk.accounts.liwei && onDisk.accounts.liwei.length === 1 && onDisk.accounts.liwei[0].code === "300058"),
    "盘上账号 = " + JSON.stringify(codesOf(onDisk)));
  chk("admin 那份已被新值替换（cost 190.071 → 191.5）", !!onDisk.accounts.admin[0] && onDisk.accounts.admin[0].cost === 191.5);

  section("2. 重启：进程重来之后盘上那份仍能读回（不只「写进去了」）");
  await restartServer();
  const g2 = JSON.parse((await req(PORT, "GET", "/api/positions")).body);
  chk("★ 重启后读回的是**新值**（cost 191.5）", (g2.positions[0] || {}).cost === 191.5, JSON.stringify(g2.positions[0] || {}).slice(0, 100));
  const onDisk2 = disk();
  chk("★ 重启没有把另一个账号写丢（liwei 仍在盘上）", !!(onDisk2.accounts.liwei && onDisk2.accounts.liwei.length === 1));

  section("3. 接口层对「读不出来」的回码（模块对了，接口可能还回 200+空数组）");
  /* 3a 文件不存在 ⇒ 200 + 空（全新部署的正常初态，**不能**是 500） */
  const emptyDir = path.join(TMP, "empty-root");
  fs.mkdirSync(emptyDir, { recursive: true });
  await stopServer();
  const savedDir = TMP;                                    // 复用同一端口，换一个数据根
  srv = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: emptyDir, AUTH_OFF: "1", PORT: String(PORT) }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let up = false;
  for (let i = 0; i < 80 && !up; i++) { await sleep(250); try { up = (await req(PORT, "GET", "/api/positions")).code > 0; } catch (e) { } }
  const gEmpty = await req(PORT, "GET", "/api/positions");
  chk("文件不存在 ⇒ 200 + 空数组（全新部署不许被判成故障）", gEmpty.code === 200 && JSON.parse(gEmpty.body).positions.length === 0, "HTTP " + gEmpty.code);
  /* 3b 用目录占位（读不出来）⇒ 500 + 明确理由；且**不许**把它当空写回 */
  fs.mkdirSync(path.join(emptyDir, "positions.json"), { recursive: true });
  const gBad = await req(PORT, "GET", "/api/positions");
  chk("★ 读不出来 ⇒ 500（不把「判不了」说成「没有持仓」）", gBad.code === 500, "HTTP " + gBad.code + " " + gBad.body.slice(0, 90));
  const pBad = await req(PORT, "POST", "/api/positions", { positions: [{ code: "600000", name: "浦发银行" }] });
  chk("★ 读不出来 ⇒ POST 也 500（拒绝覆盖）", pBad.code === 500, "HTTP " + pBad.code + " " + pBad.body.slice(0, 90));
  chk("★ 那个占位目录原样还在（原件没被动过）", fs.statSync(path.join(emptyDir, "positions.json")).isDirectory());
  await stopServer();
  void savedDir;

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  if (fail) console.log("失败项：\n  - " + failures.join("\n  - "));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { }
  process.exit(fail ? 1 : 0);
})().catch(async e => {
  console.error("套件自身抛错：" + (e && e.stack));
  console.error((srvLog || "").slice(-800));
  await stopServer();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e2) { }
  process.exit(1);
});
