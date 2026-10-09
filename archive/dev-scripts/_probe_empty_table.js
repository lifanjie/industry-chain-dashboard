/* 一次性：主表为空态时的现场（控制台错误 / tbody HTML / 行构建数）（只读） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const PORT = 8008, CDP_PORT = Number(process.env.CDP_PORT || 9427);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-empty-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 40 && !ver; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); } catch (e) { await sleep(250); } }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(), logs = [];
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.method === "Runtime.consoleAPICalled" && m.params && m.params.type === "error") logs.push((m.params.args || []).map(a => a.value || a.description || "").join(" ").slice(0, 200));
    if (m.method === "Runtime.exceptionThrown") logs.push("EXC " + String(m.params.exceptionDetails.text || "").slice(0, 160));
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (me, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: me, params: p, sessionId: s } : { id: i, method: me, params: p })); });
  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid);
  await send("Runtime.enable", {}, sid);
  await send("Network.setCookie", { name: "dsh_sid", value: token, domain: "127.0.0.1", path: "/" }, sid);
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
  for (let i = 0; i < 40; i++) { const r = await send("Runtime.evaluate", { expression: "document.readyState==='complete'", returnByValue: true }, sid); if (r.result && r.result.result && r.result.result.value) break; await sleep(300); }
  await sleep(5000);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 200); return r.result && r.result.result ? r.result.result.value : undefined; };
  console.log("控制台 error：" + JSON.stringify(logs.slice(0, 6)));
  console.log(await ev(`(function(){
    var tb = document.getElementById('tbody') || document.getElementById('tbl');
    var html = tb ? String(tb.querySelector('tbody') ? tb.querySelector('tbody').innerHTML : tb.innerHTML) : '(无 tbody)';
    var v = visibleStocks();
    var first = v[0];
    var st = first ? PRESETS[state.preset].stocks.filter(function(s){return s.code===first;})[0] : null;
    var dep = { hasChar: (typeof CHARACTER !== 'undefined') && !!CHARACTER[first], hasFin: (typeof FIN !== 'undefined') && !!FIN[first],
      hasBars: (typeof BARS !== 'undefined') || (typeof DAILY_BARS !== 'undefined'), perm: JSON.stringify(PERM||null), board: st?st.board:null };
    var rowsTried = 0;
    return JSON.stringify({ tbody前300字: html.slice(0,300), 可见首码: first, 该票依赖: dep,
      表头列数: document.querySelectorAll('#tbl thead th').length, tbl存在: !!document.getElementById('tbl') }, null, 1);
  })()`));
  chrome.kill(); process.exit(0);
})();
