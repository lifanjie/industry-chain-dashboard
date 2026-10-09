/* 一次性：在真浏览器里**渲染选股弹窗的 HTML**，逐表数「表头格数 vs 表体格数」找出没对齐的表（只读）
 * 用法：node archive/dev-scripts/_probe_picks_align.js
 * 手法与 test/page_probe.js 同源：headless Chrome + CDP + 复用 data/sessions.json 的会话。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const PORT = 8008, CDP_PORT = 9411;
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const http = require("http");
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  const J = JSON.parse(fs.readFileSync(path.join(DATA, "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const cookie = "dsh_sid=" + token;
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-align-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 40 && !ver; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); } catch (e) { await sleep(250); } }
  if (!ver) { chrome.kill(); console.error("Chrome CDP 起不来"); process.exit(2); }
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
  for (let i = 0; i < 40; i++) { const r = await send("Runtime.evaluate", { expression: "document.readyState==='complete' && !!window.picksHtml", returnByValue: true }, sid); if (r.result && r.result.result && r.result.result.value) break; await sleep(300); }
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 300); return r.result && r.result.result ? r.result.result.value : undefined; };
  /* 拿数据 + 渲染（picksHtml 是纯函数：P + focus） */
  const out = await ev(`(async function(){
    if (!window.__pickPack) { await new Promise(function(res){ try { loadPicks(function(){ res(1); }); } catch(e){ res(1); } }); }
    await new Promise(function(r){ setTimeout(r, 1500); });
    var P = window.__pickPack;
    if (!P) return "**没有取到 picks 数据包**（loadPicks 没成）";
    var host = document.createElement("div"); host.id = "__alignHost";
    host.innerHTML = picksHtml(P, null);
    document.body.appendChild(host);
    var res = [];
    Array.prototype.forEach.call(host.querySelectorAll("table"), function(tb, ti){
      var ths = tb.querySelectorAll("thead th, tr:first-child th");
      var nTh = ths.length;
      var title = (ths.length ? Array.prototype.map.call(ths, function(x){return (x.textContent||"").replace(/\\s+/g," ").trim();}).join(" | ") : "(无表头)").slice(0, 110);
      var bad = [];
      Array.prototype.forEach.call(tb.querySelectorAll("tbody tr, tr"), function(tr){
        if (tr.querySelector("th")) return;
        var n = tr.querySelectorAll("td").length;
        if (n !== nTh) bad.push(n);
      });
      if (bad.length) res.push({ i: ti, th: nTh, title: title, badTd: bad.slice(0, 6), rows: bad.length });
    });
    return JSON.stringify({ total: host.querySelectorAll("table").length, bad: res });
  })()`);
  console.log(String(out).slice(0, 3000));
  chrome.kill();
  process.exit(0);
})();
