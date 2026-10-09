/* 一次性：在真浏览器里渲染选股弹窗 HTML，量**每列的实际 x 坐标**（表头 vs 表体）找出视觉错位（只读）
 * 用法：node archive/dev-scripts/_probe_col_x.js
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const PORT = 8008, CDP_PORT = 9413;
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  const J = JSON.parse(fs.readFileSync(path.join(DATA, "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-colx-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 40 && !ver; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); } catch (e) { await sleep(250); } }
  if (!ver) { chrome.kill(); console.error("CDP 起不来"); process.exit(2); }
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
  for (let i = 0; i < 30; i++) { const r = await send("Runtime.evaluate", { expression: "document.readyState==='complete'", returnByValue: true }, sid); if (r.result && r.result.result && r.result.result.value) break; await sleep(300); }
  await sleep(2500);
  const expr = `(function(){
    var host = document.getElementById('__colx'); if (!host) { host = document.createElement('div'); host.id='__colx'; document.body.appendChild(host); }
    var P = window.__pickPacks && (window.__pickPacks.short || window.__pickPacks[0]);
    if (!P) { for (var k in window) { var v = null; try { v = window[k]; } catch(e){} if (v && v.tracks && v.tracks.short) { P = v; break; } } }
    if (!P) return 'NO_DATA';
    host.innerHTML = window.picksHtml ? window.picksHtml(P, null) : 'NO_FN';
    var res = [];
    Array.prototype.forEach.call(host.querySelectorAll('table'), function(tb, i){
      var hr = tb.rows[0]; if (!hr) return;
      var ths = Array.prototype.slice.call(hr.cells);
      var tr = tb.rows[1]; if (!tr) return;
      var tds = Array.prototype.slice.call(tr.cells);
      var cols = 0; for (var ci = 0; ci < tds.length; ci++) cols += (tds[ci].colSpan || 1);
      if (cols !== ths.length) {
        var hd = ths.map(function(x){return (x.textContent||'').replace(/\s+/g,' ').trim();}).join('|');
        var sec = '', el = tb;
        for (var up = 0; up < 12 && el; up++) { el = el.previousElementSibling; if (!el) break; if (/sec|aasec|pkhd|pkBig/.test(el.className||'')) { sec = (el.textContent||'').replace(/\s+/g,' ').trim().slice(0,70); break; } }
        res.push('表#'+i+' **真不对齐**：表头 '+ths.length+' 列 vs 首行占 '+cols+' 列（td='+tds.length+'）｜表头=「'+hd+'」｜小节=「'+sec+'」');
      }
      var diff = [];
      for (var c = 0; c < Math.min(ths.length, tds.length); c++) {
        var a = ths[c].getBoundingClientRect(), b = tds[c].getBoundingClientRect();
        if (Math.abs(a.left - b.left) > 1.5) diff.push(c + ':' + Math.round(a.left) + '≠' + Math.round(b.left));
      }
      if (diff.length) res.push('表#'+i+'（'+ths.length+'列）列起点不一致 → ' + diff.join(' , '));
    });
    return res.length ? res.join('  ||  ') : ('全部对齐（检查了 ' + host.querySelectorAll('table').length + ' 张表）');
  })()`;
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true }, sid);
  const v = r.result && r.result.result ? r.result.result.value : ("(无返回) " + JSON.stringify(r.result).slice(0, 300));
  console.log("列坐标对拍：" + String(v).slice(0, 2000));
  chrome.kill(); process.exit(0);
})();
