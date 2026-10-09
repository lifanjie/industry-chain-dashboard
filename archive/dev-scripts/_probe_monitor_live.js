/* 一次性：把活服务切到 monitor 链，端到端核对（只读，不改任何文件）
 * 判据：表格行数 = 可见数；段选项含 monitor 的两个 seg；无控制台 error；空态文案不出现。
 * 用法：node archive/dev-scripts/_probe_monitor_live.js
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const PORT = 8008, CDP_PORT = Number(process.env.CDP_PORT || 9435);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-mon-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 40 && !ver; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); } catch (e) { await sleep(250); } }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(), errs = [];
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.method === "Runtime.consoleAPICalled" && m.params && m.params.type === "error") errs.push((m.params.args || []).map(a => a.value || a.description || "").join(" ").slice(0, 140));
    if (m.method === "Runtime.exceptionThrown") errs.push("EXC " + String(m.params.exceptionDetails.text || "").slice(0, 140));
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
  await sleep(4500);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 200); return r.result && r.result.result ? r.result.result.value : undefined; };
  /* 切到 monitor 链（走真实的切换入口，不直接改 state） */
  const switched = await ev(`(function(){ try { if (typeof setPreset === 'function') { setPreset('monitor'); return 'setPreset'; }
    var sel = document.getElementById('presetSel'); if (sel) { sel.value='monitor'; sel.dispatchEvent(new Event('change', {bubbles:true})); return 'select'; }
    state.preset='monitor'; watch=loadWatch(); render(); return 'fallback'; } catch(e){ return 'ERR '+e.message; } })()`);
  await sleep(3000);
  console.log("切换方式：" + switched);
  console.log(await ev(`(function(){
    var v = visibleStocks();
    var rows = document.querySelectorAll('#tbody tr.stock').length;
    var segs = Array.prototype.slice.call(document.querySelectorAll('#chips [data-act], #chips button')).map(function(b){return (b.textContent||'').trim();}).slice(0, 8);
    var empty = document.getElementById('tbody').textContent.indexOf('无匹配标的') >= 0;
    var m = PRESETS.monitor;
    return JSON.stringify({ "链": state.preset, "builtAt": m.builtAt, "链内条目": m.stocks.length, "自选数": watch.length,
      "可见": v.length, "主表行数": rows, "空态文案出现": empty, "段筛选": state.filter,
      "芯片前8": segs, "徽章列数": document.querySelectorAll('#tbl thead th').length }, null, 1);
  })()`));
  console.log("控制台 error：" + JSON.stringify(errs.slice(0, 5)));
  chrome.kill(); process.exit(0);
})();
