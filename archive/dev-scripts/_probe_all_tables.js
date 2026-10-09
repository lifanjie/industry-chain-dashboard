/* 一次性：全站表格「表头列数 = 每行占列数（含 colspan）」体检（只读）
 * 用法：node archive/dev-scripts/_probe_all_tables.js [--mobile]
 * 覆盖：桌面看板主表 + 选股弹窗（picksHtml 真渲染）+ 手机页。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const PORT = 8008, CDP_PORT = Number(process.env.CDP_PORT || 9417);
const MOBILE = process.argv.indexOf("--mobile") >= 0;
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
(async () => {
  const J = JSON.parse(fs.readFileSync(path.join(DATA, "sessions.json"), "utf8"));
  const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
    .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-alltbl-" + process.pid), "about:blank"], { stdio: "ignore" });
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
  await send("Emulation.setDeviceMetricsOverride", { width: MOBILE ? 390 : 1920, height: MOBILE ? 844 : 1080, deviceScaleFactor: MOBILE ? 3 : 1, mobile: MOBILE }, sid);
  const page = MOBILE ? "mobile.html" : "storage_dashboard.html";
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/" + page }, sid);
  for (let i = 0; i < 40; i++) { const r = await send("Runtime.evaluate", { expression: "document.readyState==='complete'", returnByValue: true }, sid); if (r.result && r.result.result && r.result.result.value) break; await sleep(300); }
  await sleep(3000);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return "**EXC** " + JSON.stringify(r.result.exceptionDetails.exception || {}).slice(0, 200); return r.result && r.result.result ? r.result.result.value : undefined; };
  /* 先把选股弹窗的内容渲染进一个可见宿主（桌面页才做；手机页只查现有 DOM） */
  if (!MOBILE) {
    const mount = await ev(`(function(){
      if (typeof loadPicks === 'function') { try { loadPicks(function(){}); } catch(e){} }
      var P = null; for (var k in window) { var v = null; try { v = window[k]; } catch(e){} if (v && v.tracks && v.tracks.short) { P = v; break; } }
      var host = document.getElementById('__allTbl'); if (host) host.remove();
      host = document.createElement('div'); host.id = '__allTbl';
      host.style.cssText = 'position:fixed;left:0;top:0;width:1920px;background:#0b0f14;z-index:99999;';
      host.innerHTML = (P && typeof picksHtml === 'function') ? picksHtml(P, null) : '';
      document.body.appendChild(host);
      return '宿主表数 ' + host.querySelectorAll('table').length;
    })()`);
    console.log("挂载选股内容：" + mount);
    await sleep(600);
  }
  const out = await ev(`(function(){
    var host = document.getElementById('__allTbl');
    var scope = host || document;
    var bad = [], n = 0;
    Array.prototype.slice.call(scope.querySelectorAll('table')).forEach(function(tb){
      var hr = tb.rows[0]; if (!hr) return;
      var ths = Array.prototype.slice.call(hr.cells).filter(function(c){ return c.tagName === 'TH'; });
      if (!ths.length) return;                       /* 无表头（数据表）跳过 */
      n++;
      var want = 0; ths.forEach(function(c){ want += (c.colSpan || 1); });
      var badRow = [];
      Array.prototype.slice.call(tb.rows).slice(1).forEach(function(r, i){
        if (!r.cells.length) return;
        var c0 = 0; for (var k = 0; k < r.cells.length; k++) c0 += (r.cells[k].colSpan || 1);
        if (c0 !== want) badRow.push('行' + (i + 1) + '占' + c0 + '列');
      });
      if (badRow.length) {
        var sec = '', el = tb;
        for (var up = 0; up < 14 && el; up++) { el = el.previousElementSibling; if (!el) break; if (/sec|aasec|pkhd|card|hd/.test(el.className || '')) { sec = (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 50); break; } }
        bad.push({ 表头列: want, 标题: ths.map(function(x){return (x.textContent||'').trim();}).join('|').slice(0, 70), 小节: sec, 坏行: badRow.slice(0, 4), 共: badRow.length });
      }
    });
    return JSON.stringify({ 检查表数: n, 不对齐: bad }, null, 1);
  })()`);
  fs.writeFileSync(path.join(os.tmpdir(), "dsh-alltbl.json"), String(out), "utf8");
  console.log(String(out).slice(0, 2200));
  chrome.kill(); process.exit(0);
})();
