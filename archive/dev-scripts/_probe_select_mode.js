/* 一次性：真浏览器里核「精选模式」能出双向表（新码集路径）；只读
 * 判据：pack 的 turnsSelect 是码集 → pkSelRows 取出行 → 预告表有数据行（>0）。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const PORT = 8008, CDP_PORT = Number(process.env.CDP_PORT || 9443);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-sel-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 40 && !ver; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); } catch (e) { await sleep(250); } }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(), errs = [];
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.method === "Runtime.consoleAPICalled" && m.params && m.params.type === "error") errs.push((m.params.args || []).map(a => a.value || a.description || "").join(" ").slice(0, 160));
    if (m.method === "Runtime.exceptionThrown") errs.push("EXC " + String(m.params.exceptionDetails.text || "").slice(0, 160));
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (me, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: me, params: p, sessionId: s } : { id: i, method: me, params: p })); });
  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid); await send("Runtime.enable", {}, sid);
  await send("Network.setCookie", { name: "dsh_sid", value: token, domain: "127.0.0.1", path: "/" }, sid);
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
  for (let i = 0; i < 40; i++) { const r = await send("Runtime.evaluate", { expression: "document.readyState==='complete'", returnByValue: true }, sid); if (r.result && r.result.result && r.result.result.value) break; await sleep(300); }
  await sleep(5000);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 200); return r.result && r.result.result ? r.result.result.value : undefined; };
  /* 打开侧别面板，读精选前后的预告行数 */
  console.log(await ev(`(function(){
    var out = { pkSelRows存在: (typeof pkSelRows === 'function'), 旧: null, 新: null };
    if (!out.pkSelRows存在) return JSON.stringify(out);
    var L = PICKS && PICKS.leftside;
    if (!L) { out.旧 = '没有 leftside'; return JSON.stringify(out); }
    out.旧 = { turnsSelect类型: typeof (L.turnsSelect||[])[0], turnsSelect条数: (L.turnsSelect||[]).length,
      turns条数: (L.turns||[]).length, pool条数: (L.pool||[]).length, poolSelect条数: (L.poolSelect||[]).length,
      rightSelect: (L.rightSelect === undefined ? '不发' : '有') };
    out.新 = { 预告精选行: pkSelRows(L.turnsSelect, L.turns).length, 观察池精选行: pkSelRows(L.poolSelect, L.pool).length };
    return JSON.stringify(out, null, 1);
  })()`));
  console.log("控制台 error：" + JSON.stringify(errs.slice(0, 4)));
  chrome.kill(); process.exit(0);
})();
