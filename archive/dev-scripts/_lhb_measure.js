#!/usr/bin/env node
/* 一次性探针：量 /lhb 页的布局读数 + 截图（优化前后对照用）。
 * 用法：node archive/dev-scripts/_lhb_measure.js [--width=1440] [--height=1000] [--mobile] [--theme=light|dark] [--out=archive/dev-out/lhb-x.png]
 * 只读，不写业务文件。 */
"use strict";
const { spawn } = require("child_process");
const http = require("http"), fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const args = process.argv.slice(2);
const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
const PORT = parseInt(opt("port", "8008"), 10);
const MOBILE = args.indexOf("--mobile") >= 0;
const W = parseInt(opt("width", MOBILE ? "390" : "1440"), 10);
const H = parseInt(opt("height", MOBILE ? "844" : "1000"), 10);
const THEME = opt("theme", "");
const PAGE = opt("page", "/lhb");
const CDP_PORT = 9700 + (process.pid % 150);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
function sessionCookie() {
  try {
    const S = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8")).sessions || {};
    const k = Object.keys(S).filter(x => S[x] && (S[x].exp == null || S[x].exp > Date.now())).sort((a, b) => (S[b].seen || 0) - (S[a].seen || 0))[0];
    return k ? "dsh_sid=" + k : null;
  } catch (e) { return null; }
}
(async () => {
  const cookie = sessionCookie();
  if (!cookie) { console.error("无可用会话"); process.exit(2); }
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-lhb-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  if (!ver) { console.error("CDP 没起来"); try { chrome.kill(); } catch (e) { } process.exit(2); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(); const logs = [];
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } if (m.method === "Log.entryAdded" && m.params && m.params.entry) logs.push(m.params.entry); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (me, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: me, params: p, sessionId: s } : { id: i, method: me, params: p })); });
  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid);
  await send("Log.enable", {}, sid);
  await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: MOBILE ? 3 : 1, mobile: MOBILE }, sid);
  if (MOBILE) {
    await send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" }, sid);
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sid);
  }
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + PAGE }, sid);
  for (let i = 0; i < 40; i++) { await sleep(250); const ready = await send("Runtime.evaluate", { expression: "document.readyState==='complete'", returnByValue: true }, sid); if (ready.result && ready.result.result && ready.result.result.value) break; }
  await sleep(1200);
  if (THEME) {
    await send("Runtime.evaluate", { expression: "try{localStorage.setItem('dsh_theme','" + THEME + "');localStorage.removeItem('dsh_lhb_theme')}catch(e){}", returnByValue: true }, sid);
    await send("Page.reload", {}, sid);
    await sleep(2500);
  }
  for (let i = 0; i < 40; i++) { const n = await send("Runtime.evaluate", { expression: "document.querySelectorAll('#lhbTbl tbody tr').length", returnByValue: true }, sid); if (n.result && n.result.result && n.result.result.value) break; await sleep(250); }
  await sleep(800);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); return r.result && r.result.result ? r.result.result.value : undefined; };
  const out = await ev(`(function(){
    var t = document.getElementById('lhbTbl');
    var wrap = t ? t.parentNode : null;
    var rows = document.querySelectorAll('#lhbTbl tbody tr');
    var ths = Array.prototype.slice.call(document.querySelectorAll('#lhbTbl thead th'));
    var visTh = ths.filter(function(h){ return getComputedStyle(h).display !== 'none'; }).map(function(h){ return h.textContent.replace(/[▲▼]/g,'').trim(); });
    var first = rows[0] ? Array.prototype.slice.call(rows[0].children).map(function(td){ return td.textContent.trim().slice(0,40); }) : [];
    var kpis = Array.prototype.slice.call(document.querySelectorAll('.kpi')).map(function(k){ return k.textContent.replace(/\\s+/g,' ').trim(); });
    var panels = Array.prototype.slice.call(document.querySelectorAll('main > .panel')).map(function(p){ var r=p.getBoundingClientRect(); return { h: Math.round(r.height), head: (p.querySelector('h2')||{}).textContent }; });
    return JSON.stringify({
      page: document.body.getAttribute('data-lhb-page'),
      theme: document.documentElement.getAttribute('data-theme'),
      kpis: kpis,
      rows: rows.length,
      columns: ths.length,
      visibleColumns: visTh,
      firstRow: first,
      tableScrollW: wrap ? wrap.scrollWidth : null,
      tableClientW: wrap ? wrap.clientWidth : null,
      seriesScrollW: (function(){var s=document.getElementById('lhbSeriesTbl'); if(!s) return null; var w=s.parentNode; return {scroll:w.scrollWidth, client:w.clientWidth};})(),
      seriesPanelH: (function(){var s=document.getElementById('lhbSeriesTbl'); return s ? Math.round(s.closest('.panel').getBoundingClientRect().height) : null;})(),
      docW: document.documentElement.scrollWidth,
      innerW: innerWidth,
      topH: Math.round((document.querySelector('header.top')||{getBoundingClientRect:function(){return {height:0}}}).getBoundingClientRect().height),
      panels: panels,
      drawer: !!document.getElementById('lhbDrawer'),
      sortArrows: Array.prototype.slice.call(document.querySelectorAll('#lhbTbl thead th .ar')).map(function(a){return a.textContent}).join(''),
      notes: { lhb: (document.getElementById('lhbNote')||{}).textContent || '', asOf: (document.getElementById('asOf')||{}).textContent || '' }
    }, null, 1);
  })()`);
  console.log(out);
  if (args.indexOf("--layout") >= 0) {
    await ev("try{localStorage.removeItem('dsh_lhb_layout')}catch(e){}; location.reload();");
    await sleep(2200);
    const l1 = await ev(`(function(){return JSON.stringify({heads:Array.prototype.map.call(document.querySelectorAll('#lhbTbl thead th'),function(t){return t.getAttribute('data-k')}),layout:localStorage.getItem('dsh_lhb_layout')});})()`);
    console.log("layout1 = " + l1);
    await ev(`(function(){var dt=new DataTransfer();var src=document.querySelector('#lhbTbl th[data-k="code"] .dragh');var tgt=document.querySelector('#lhbTbl th[data-k="buy"]');src.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));tgt.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt}));tgt.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));})()`);
    await sleep(400);
    const l2 = await ev(`(function(){return JSON.stringify({heads:Array.prototype.map.call(document.querySelectorAll('#lhbTbl thead th'),function(t){return t.getAttribute('data-k')}),layout:localStorage.getItem('dsh_lhb_layout')});})()`);
    console.log("layout2 = " + l2);
    await ev(`(function(){var th=document.querySelector('#lhbTbl th[data-k="buy"]');var r=th.getBoundingClientRect();var h=th.querySelector('.colres');h.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,clientX:r.right}));document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.right+80}));document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,clientX:r.right+80}));})()`);
    await sleep(300);
    const l3 = await ev(`(function(){var th=document.querySelector('#lhbTbl th[data-k="buy"]');return JSON.stringify({w:Math.round(th.getBoundingClientRect().width),layout:localStorage.getItem('dsh_lhb_layout')});})()`);
    console.log("layout3 = " + l3);
    await ev("var r=document.getElementById('colReset'); if(r)r.click();");
    await sleep(350);
    const l4 = await ev(`(function(){return JSON.stringify({heads:Array.prototype.map.call(document.querySelectorAll('#lhbTbl thead th'),function(t){return t.getAttribute('data-k')}),layout:localStorage.getItem('dsh_lhb_layout')});})()`);
    console.log("layout4 = " + l4);
  }
  if (args.indexOf("--colspersist") >= 0) {
    await ev("var b=document.getElementById('btnCols'); if(b) b.click();");
    await sleep(150);
    await ev("var cb=document.querySelector('#colPop input[data-k=\"buy\"]'); if(cb){cb.checked=false;cb.dispatchEvent(new Event('change',{bubbles:true}));}");
    await sleep(250);
    const p1 = await ev(`(function(){return JSON.stringify({saved:localStorage.getItem('dsh_lhb_cols'),display:getComputedStyle(document.querySelector('#lhbTbl th[data-k="buy"]')).display});})()`);
    console.log("persist1 = " + p1);
    await send("Page.reload", {}, sid);
    await sleep(2200);
    const p2 = await ev(`(function(){var b=document.getElementById('btnCols');if(b)b.click();var cb=document.querySelector('#colPop input[data-k="buy"]');return JSON.stringify({saved:localStorage.getItem('dsh_lhb_cols'),display:getComputedStyle(document.querySelector('#lhbTbl th[data-k="buy"]')).display,checked:cb?cb.checked:null});})()`);
    console.log("persist2 = " + p2);
    await ev("var r=document.getElementById('colReset'); if(r)r.click();");
  }
  if (args.indexOf("--cols") >= 0) {
    const c1 = await ev(`(function(){var b=document.getElementById('btnCols');return JSON.stringify({btn:!!b,hidden:b?getComputedStyle(b.parentNode).display:null,popHidden:document.getElementById('colPop').hidden});})()`);
    console.log("cols1 = " + c1);
    await ev("document.getElementById('btnCols').click()");
    await sleep(200);
    const c2 = await ev(`(function(){var p=document.getElementById('colPop');return JSON.stringify({popHidden:p.hidden,labels:Array.prototype.map.call(p.querySelectorAll('.colitem'),function(x){return x.textContent.trim()}),checked:p.querySelectorAll('input:checked').length});})()`);
    console.log("cols2 = " + c2);
    await ev("var cb=document.querySelector('#colPop input[data-k=\"buy\"]'); cb.checked=false; cb.dispatchEvent(new Event('change',{bubbles:true}));");
    await sleep(250);
    const c3 = await ev(`(function(){var th=document.querySelector('#lhbTbl th[data-k="buy"]'),td=document.querySelector('#lhbTbl td[data-k="buy"]');return JSON.stringify({th:th?getComputedStyle(th).display:null,td:td?getComputedStyle(td).display:null,cols:document.querySelectorAll('#lhbTbl thead th').length,saved:localStorage.getItem('dsh_lhb_cols')});})()`);
    console.log("cols3 = " + c3);
    await ev("document.getElementById('colReset').click()");
    await sleep(250);
    const c4 = await ev(`(function(){var th=document.querySelector('#lhbTbl th[data-k="buy"]');return JSON.stringify({th:th?getComputedStyle(th).display:null,saved:localStorage.getItem('dsh_lhb_cols')});})()`);
    console.log("cols4 = " + c4);
  }
  if (args.indexOf("--pager") >= 0) {
    const p1 = await ev(`(function(){var b=document.getElementById('lhbPager');return JSON.stringify({hidden:b?b.hidden:null,info:(document.getElementById('lhbPageInfo')||{}).textContent,rows:document.querySelectorAll('#lhbTbl tbody tr').length,first:(document.querySelector('#lhbTbl tbody tr td')||{}).textContent});})()`);
    console.log("pager1 = " + p1);
    await ev("document.getElementById('lhbNext').click()");
    await sleep(300);
    const p2 = await ev(`(function(){return JSON.stringify({info:(document.getElementById('lhbPageInfo')||{}).textContent,rows:document.querySelectorAll('#lhbTbl tbody tr').length,first:(document.querySelector('#lhbTbl tbody tr td')||{}).textContent});})()`);
    console.log("pager2 = " + p2);
    await ev("for(var i=0;i<12;i++){var b=document.getElementById('lhbNext'); if(b && !b.disabled) b.click();}");
    await sleep(300);
    const p3 = await ev(`(function(){return JSON.stringify({info:(document.getElementById('lhbPageInfo')||{}).textContent,rows:document.querySelectorAll('#lhbTbl tbody tr').length,first:(document.querySelector('#lhbTbl tbody tr td')||{}).textContent,nextDisabled:(document.getElementById('lhbNext')||{}).disabled});})()`);
    console.log("pager3 = " + p3);
  }
  const DRAWER = opt("drawer", "");
  if (DRAWER) {
    const d = await ev(`(function(){var tr=document.querySelector('#lhbTbl tbody tr[data-code="${DRAWER}"]'); if(!tr) return 'no-row'; tr.click(); var b=document.getElementById('lhbDrawer'); return JSON.stringify({hidden:b.hidden,aria:b.getAttribute('aria-hidden'),sections:Array.prototype.map.call(document.querySelectorAll('#dBody h3'),function(h){return h.textContent}),text:(document.getElementById('dBody').textContent||'').replace(/\\s+/g,' ').slice(0,160)});})()`);
    console.log("drawer = " + d);
    for (let i = 0; i < 40; i++) {
      const n = await ev("document.querySelectorAll('#dSeatBody tr').length");
      if (n) break;
      await sleep(250);
    }
    const seats = await ev(`(function(){var b=document.getElementById('dSeatBody'); if(!b) return 'no-seat-body'; return JSON.stringify({rows:document.querySelectorAll('#dSeatBody tbody tr').length, tables:document.querySelectorAll('#dSeatBody .seattbl').length, options:Array.prototype.map.call(document.querySelectorAll('#dSeatReason option'),function(o){return o.textContent}), text:(b.textContent||'').replace(/\\s+/g,' ').slice(0,260)});})()`);
    console.log("seats = " + seats);
  }
  const errs = logs.filter(l => l.level === 'error' || (l.source === 'network' && l.level === 'error'));
  console.log("console error = " + errs.length + (errs.length ? "：" + errs.map(e => (e.text || e.url || "").slice(0, 120)).join(" ｜ ") : ""));
  const OUT = opt("out", "");
  if (OUT) {
    const lm = await send("Page.getLayoutMetrics", {}, sid);
    const ch = Math.ceil(lm.result.cssContentSize ? lm.result.cssContentSize.height : 0) || 900;
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: W, height: Math.min(ch, 5000), scale: 1 } }, sid);
    const file = path.resolve(ROOT, OUT);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(shot.result.data, "base64"));
    console.log("截图 = " + file + "（" + W + "×" + Math.min(ch, 5000) + "）");
  }
  if (DRAWER) {
    const esc = await ev(`(function(){document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));return document.getElementById('lhbDrawer').hidden;})()`);
    console.log("esc_closed = " + esc);
  }
  ws.close(); try { chrome.kill(); } catch (e) { }
})();
