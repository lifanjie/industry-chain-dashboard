/* 一次性：查 monitor 链的自选到底有没有落盘（只读） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const PORT = 8008, CDP_PORT = Number(process.env.CDP_PORT || 9439);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-ls-" + process.pid), "about:blank"], { stdio: "ignore" });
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
  await sleep(4000);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 200); return r.result && r.result.result ? r.result.result.value : undefined; };
  console.log("切链前 localStorage 的 dsh_* 键：" + await ev(`JSON.stringify(Object.keys(localStorage).filter(k=>k.indexOf('dsh_')===0).sort())`));
  await ev(`(function(){ if (typeof setPreset==='function') setPreset('monitor'); return 1; })()`);
  await sleep(2500);
  console.log("切链后：" + await ev(`(function(){
    var keys = Object.keys(localStorage).filter(function(k){return k.indexOf('dsh_')===0;}).sort();
    var w = localStorage.getItem('dsh_watch_monitor');
    return JSON.stringify({ 键: keys, watch_monitor长度: w ? w.length : null, watch内存数: (typeof watch!=='undefined'?watch.length:null),
      可见: visibleStocks().length, builtAt: PRESETS.monitor.builtAt, LS前缀: (typeof LS!=='undefined') ? 'defined' : 'undefined' });
  })()`));
  chrome.kill(); process.exit(0);
})();
