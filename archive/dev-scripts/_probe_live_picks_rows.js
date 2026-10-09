/* 一次性：从**真弹窗**里读选股连榜（短线/中线）表的表头与行，逐列对拍语义（只读）
 * 用法：node archive/dev-scripts/_probe_live_picks_rows.js
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const PORT = 8008, CDP_PORT = 9415;
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  const J = JSON.parse(fs.readFileSync(path.join(DATA, "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-rows-" + process.pid), "about:blank"], { stdio: "ignore" });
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
  for (let i = 0; i < 30; i++) { const r = await send("Runtime.evaluate", { expression: "document.readyState==='complete'", returnByValue: true }, sid); if (r.result && r.result.result && r.result.result.value) break; await sleep(300); }
  await sleep(2500);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 200); return r.result && r.result.result ? r.result.result.value : undefined; };
  /* 直接打开选股弹窗（有 window.renderPicksModal / loadPicks） */
  console.log("loadPicks 存在？ " + await ev("typeof loadPicks") + " · picksHtml？ " + await ev("typeof picksHtml"));
  await ev("(function(){ try { if (typeof loadPicks === 'function') loadPicks(function(){}); } catch(e){} return 1; })()");
  await sleep(4000);
  /* ★ 不折腾弹窗入口：把 `picksHtml(真数据包)` 渲染到一个**可见**容器里再量（上一轮探针证明这条能拿到真布局） */
  const mount = await ev(`(function(){
    var P = null;
    for (var k in window) { var v = null; try { v = window[k]; } catch(e){} if (v && v.tracks && v.tracks.short) { P = v; break; } }
    if (!P) return 'NO_DATA（没找到带 tracks 的数据包）';
    var host = document.getElementById('__layoutHost');
    if (host) host.remove();
    host = document.createElement('div'); host.id = '__layoutHost';
    host.style.cssText = 'position:fixed;left:0;top:0;width:1920px;background:#0b0f14;z-index:99999;';
    host.innerHTML = (typeof picksHtml === 'function') ? picksHtml(P, null) : 'NO_FN';
    document.body.appendChild(host);
    return 'mounted ' + host.querySelectorAll('table').length + ' 张表';
  })()`);
  console.log("挂载：" + mount);
  await sleep(600);
  const out = await ev(`(function(){
    /* ⚠ 只量**我挂载的宿主**里的表：文档里同时存在未打开弹窗里的同名表（宽=0，量不到布局）——
     *   第一版就是被它们污染、所有读数都是 0。 */
    var host = document.getElementById('__layoutHost'); if (!host) return 'NO_HOST';
    var res = [];
    Array.prototype.slice.call(host.querySelectorAll('table')).forEach(function(tb, i){
      var h = (tb.rows[0] || {}).textContent || '';
      if (!/连榜天数|环节|产业链/.test(h)) return;
      var cs = getComputedStyle(tb);
      var th = Array.prototype.slice.call(tb.rows[0].cells);
      var tr = tb.rows[1] || null;
      var tds = tr ? Array.prototype.slice.call(tr.cells) : [];
      var pairs = [];
      for (var c = 0; c < Math.max(th.length, tds.length); c++) pairs.push((th[c] ? (th[c].textContent||'').trim() : '—') + ' ⇐ ' + (tds[c] ? (tds[c].textContent||'').replace(/\\s+/g,' ').trim().slice(0,18) : '—'));
      res.push({ 表: i, 宽: Math.round(tb.getBoundingClientRect().width), 列数: th.length + '/' + tds.length,
        对拍: pairs.slice(0, 10) });
    });
    return JSON.stringify(res, null, 1);
  })()`);
  /* ★ 用 Node 自己写 UTF-8（PowerShell 的 `>` 重定向会写成 UTF-16，读回来全是空字节 —— 踩过） */
  fs.writeFileSync(path.join(os.tmpdir(), "dsh-align.json"), String(out), "utf8");
  console.log(String(out).slice(0, 1200));
  console.log("（完整结果 → " + path.join(os.tmpdir(), "dsh-align.json") + "）");
  chrome.kill(); process.exit(0);
})();
