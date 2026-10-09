/* 一次性：只数**主表**的行数，与 visibleStocks() 对拍（只读） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const PORT = 8008, CDP_PORT = Number(process.env.CDP_PORT || 9423);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-rows3-" + process.pid), "about:blank"], { stdio: "ignore" });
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
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
  for (let i = 0; i < 40; i++) { const r = await send("Runtime.evaluate", { expression: "document.readyState==='complete'", returnByValue: true }, sid); if (r.result && r.result.result && r.result.result.value) break; await sleep(300); }
  await sleep(3500);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 200); return r.result && r.result.result ? r.result.result.value : undefined; };
  console.log(await ev(`(function(){
    var v = visibleStocks().map(function(s){return s.code;});
    var domCodes = Array.prototype.slice.call(document.querySelectorAll('[data-code]')).map(function(e){return e.getAttribute('data-code');});
    var domUniq = Array.from(new Set(domCodes));
    var missing = v.filter(function(c){ return domUniq.indexOf(c) < 0; });
    var extra = domUniq.filter(function(c){ return v.indexOf(c) < 0; });
    var tables = Array.prototype.slice.call(document.querySelectorAll('table'));
    var rows = tables.map(function(tb){ return tb.querySelectorAll('tbody tr').length; });
    return JSON.stringify({ 可见数: v.length, DOM唯一dataCode: domUniq.length, 缺的: missing.slice(0,6), 缺数: missing.length,
      多的: extra.slice(0,6), 多数: extra.length, 各表tbody行数: rows.slice(0,6), 表数: tables.length }, null, 1);
  })()`));
  chrome.kill(); process.exit(0);
})();
