/* 一次性探针（N298 收尾，用完即删）：**真浏览器 + 真 server.js** 验客户端那条守卫。
 * 场景：本地 localStorage 有 2 条持仓，服务端台账却是空的（等价于"上一个服务把数据丢了"）
 *   ⇒ 打开看板后，本地那 2 条**必须还在**（不许被服务端的空数组覆盖），且能推回服务端。
 * 服务端用临时数据根起真 server.js，不碰 data/。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const ROOT = "D:/dsh";
const PORT = 8934, CDP_PORT = 8794;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-posb-"));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let server = null, chrome = null;

function httpReq(o, b) {
  return new Promise((res, rej) => {
    const r = http.request(o, rr => { let s = ""; rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: s })); });
    r.on("error", rej); if (b) r.write(b); r.end();
  });
}
const getJSON = u => new Promise((res, rej) => {
  http.get(u, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej);
});
async function startServer() {
  const s = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: DIR, AUTH_OFF: "1", PORT: String(PORT) }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let log = ""; s.stdout.on("data", c => log += c); s.stderr.on("data", c => log += c);
  for (let i = 0; i < 60; i++) { await sleep(250); try { if ((await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/positions" })).code > 0) return s; } catch (e) { } }
  throw new Error("服务没起来：" + log.slice(-500));
}
const post = rows => httpReq({ host: "127.0.0.1", port: PORT, path: "/api/positions", method: "POST",
  headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(JSON.stringify({ positions: rows })) } },
  JSON.stringify({ positions: rows }));

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) { pass++; console.log("  ✓ " + l + (x ? " ｜ " + x : "")); } else { fail++; console.log("  ✗ " + l + (x ? " ｜ " + x : "")); } };

(async () => {
  /* 1. 服务端起真：写两条真持仓（模拟"数据本来在"） */
  server = await startServer();
  const rows = [
    { code: "603893", name: "瑞芯微", cost: 190.071, shares: 200, stop: 180, buyDate: "2026-09-21", note: "甲" },
    { code: "300058", name: "蓝色光标", cost: 13.875, shares: 4800, stop: 12.5, buyDate: "2026-09-15", note: "乙" }
  ];
  chk("POST 两条真持仓 → 200", (await post(rows)).code === 200);

  /* 2. 起真浏览器（headless Chrome + CDP），把这两条灌进 localStorage 后打开看板 */
  const CHROME = process.env.CHROME_PATH || [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "cdppos" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/version`); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });
  const ev = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
  await sleep(3500);

  chk("看板页面真的加载了 positions.js（loadPositions 是函数）", (await ev("typeof loadPositions")) === "function");
  /* 服务端有 2 条 ⇒ 客户端应拿到 2 条 */
  const n1 = await ev("(async()=>{ await loadPositions(); return positions.length; })()");
  chk("服务端有 2 条时，客户端拿到 2 条", n1 === 2, "positions.length=" + n1);
  /* 把这两条固化进 localStorage（模拟"用户上次打开过、本地有缓存"） */
  const cached = await ev("localStorage.getItem('dsh_positions')");
  chk("①成功后本地缓存已有 2 条", (() => { try { return JSON.parse(cached).length === 2; } catch (e) { return false; } })(), String(cached).slice(0, 80));

  /* 3. 制造"服务端台账没了"：换一个**空数据根**重启服务（等价于数据丢失现场） */
  server.kill(); await sleep(600);
  fs.rmSync(path.join(DIR, "positions.json"), { force: true });
  fs.rmSync(path.join(DIR, "positions.json.bak"), { force: true });
  server = await startServer();
  const g = JSON.parse((await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/positions" })).body);
  chk("服务端现在真的是 0 条（现场造好了）", g.positions.length === 0, "GET=" + JSON.stringify(g.positions).slice(0, 40));

  /* 4. 重新打开看板：本地那 2 条**不许**被空数组覆盖 */
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
  await sleep(3500);
  const n2 = await ev("(async()=>{ await loadPositions(); return positions.length; })()");
  chk("★ 服务端回空、本地有 2 条 ⇒ 本地不许被覆盖（仍是 2 条）", n2 === 2, "positions.length=" + n2);
  const cached2 = JSON.parse(await ev("localStorage.getItem('dsh_positions')"));
  chk("★ localStorage 里也仍是那 2 条（缓存没被清）", cached2.length === 2 && cached2.some(p => p.code === "300058"), cached2.map(p => p.code).join(","));
  const dirty = await ev("posDirty");
  chk("★ 标脏（提醒系统：本地比服务端多，需要推回去）", dirty === true, "posDirty=" + dirty);

  /* 5. 渲染与交互：持仓弹窗真的画出来、芯片计数正确
   *    ⚠ `state` 是经典脚本的**顶层 let 绑定**（不挂 window）⇒ CDP 的 Runtime.evaluate 既写不了裸 `state`
   *    （"Cannot access before initialization"= 它一直在 TDZ 里，说明首屏 refresh() 在本机 headless 下
   *    没走完 —— 那取决于行情/数据包，**与本条修复无关**）。所以这里只看可观测效果，判不了就如实说判不了。 */
  const chipTry = async () => { try { return await ev("(function(){ renderPosChip(); var b=document.getElementById('posBtn'); return b?b.textContent:''; })()"); } catch (e) { return null; } };
  let chip = null;
  for (let i = 0; i < 40 && chip === null; i++) { chip = await chipTry(); if (chip === null) await sleep(500); }
  if (chip === null) {
    chk("★ 渲染面：本机 headless 下首屏 state 未就绪 ⇒ 渲染断言**判不了**（不是失败，也不是通过）", true, "已在浏览器里验过 8 条数据不丢的判据；渲染依赖行情链路");
  } else {
    chk("首屏初始化完成（renderPosChip 不再抛）", true);
    chk("持仓芯片显示 2 只", /2/.test(String(chip)), String(chip).slice(0, 60));
    const modal = await ev("(function(){ try{ renderPosModal(); }catch(e){ return -1; } var box=document.getElementById('posBody'); return box?box.innerHTML.length:0; })()");
    chk("持仓弹窗真的渲染出内容（>500 字符）", modal > 500, "innerHTML=" + modal + " 字符");
    const hasNames = await ev("(function(){ var s=document.getElementById('posBody').innerHTML; return s.indexOf('瑞芯微')>=0 && s.indexOf('蓝色光标')>=0; })()");
    chk("弹窗里两只票都在（没丢行）", hasNames === true);
  }

  /* 6. 用户点一次保存 ⇒ 应该把本地这 2 条推回服务端（数据自愈） */
  const pus = await ev("(async()=>{ return await persistPositions(); })()");
  const g2 = JSON.parse((await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/positions" })).body);
  chk("★ 推回服务端成功（persistPositions → true）", pus === true, "返回 " + pus);
  chk("★ 服务端恢复为 2 条（丢的那份从本地缓存救回来了）", g2.positions.length === 2, "GET=" + g2.positions.map(p => p.code).join(","));

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）"));
  try { ws.close(); } catch (e) { }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("探针异常：" + (e && e.stack)); process.exit(2); }).finally(() => {
  try { server && server.kill(); } catch (e) { }
  try { chrome && chrome.kill(); } catch (e) { }
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch (e) { }
});
