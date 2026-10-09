/* 一次性：**在浏览器里复现并验证**"段筛选跨链失效 ⇒ 表格空白"的修复
 * 步骤：① 先注入一条失效的持久化（filter=ai 链的段）→ 刷新 → 数行数（修后应为 57）
 *       ② 再注入一条合法段 → 刷新 → 该段应被保留（行数 = 该段可见数）
 * 用法：node archive/dev-scripts/_probe_filter_fix.js
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const PORT = 8008, CDP_PORT = Number(process.env.CDP_PORT || 9431);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-filt-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 40 && !ver; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); } catch (e) { await sleep(250); } }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map();
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (me, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: me, params: p, sessionId: s } : { id: i, method: me, params: p })); });
  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid);
  await send("Network.setCookie", { name: "dsh_sid", value: token, domain: "127.0.0.1", path: "/" }, sid);
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);
  const goto = async () => {
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
    for (let i = 0; i < 40; i++) { const r = await send("Runtime.evaluate", { expression: "document.readyState==='complete'", returnByValue: true }, sid); if (r.result && r.result.result && r.result.result.value) break; await sleep(300); }
    await sleep(4000);
  };
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 200); return r.result && r.result.result ? r.result.result.value : undefined; };
  const probe = () => ev(`(function(){ return JSON.stringify({ filter: state.filter, rows: document.querySelectorAll('#tbody tr.stock').length,
    segRows: document.querySelectorAll('#tbody tr.seg').length, visible: visibleStocks().length }); })()`);

  await goto();
  /* ① 注入"失效段"（ai 链的环节）到 storage 链的持久化里，然后刷新 */
  await ev(`(function(){ var v = JSON.parse(localStorage.getItem('dsh_ui_storage')||'{}'); v.filter='AI应用/云软件'; localStorage.setItem('dsh_ui_storage', JSON.stringify(v)); return 1; })()`);
  await goto();
  console.log("① 注入失效段后刷新 ⇒ " + await probe());
  /* ② 注入合法段（取当前链的第一个真实段）→ 刷新，应被保留 */
  const seg = await ev(`(function(){ var x = curPreset().segOrder.filter(function(s){return visibleStocks().some(function(y){return y.seg===s;});}); return x[0]||null; })()`);
  await ev(`(function(){ var v = JSON.parse(localStorage.getItem('dsh_ui_storage')||'{}'); v.filter=` + JSON.stringify(seg) + `; localStorage.setItem('dsh_ui_storage', JSON.stringify(v)); return 1; })()`);
  await goto();
  console.log("② 注入合法段「" + seg + "」后刷新 ⇒ " + await probe());
  chrome.kill(); process.exit(0);
})();
