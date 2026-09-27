#!/usr/bin/env node
"use strict";
/* =============================================================================
 * archive/dev-scripts/_histcore_probe.js — 一次性探针（2026-09-26）
 *
 * 目的：查"连续资金流那两类条件为什么永远是 0 只"。
 *   线索：真页面上把 history_recent.js（16 天快照）拉下来之后，
 *   `sigIdx.days.hist` 仍是 0、芯片计数仍是 0 ⇒ 怀疑历史索引根本没建起来。
 *   本探针直接读三件事：① 浏览器里的全局名（`HistCore` vs `HistoryCore`）；
 *   ② `sigHistIndex()` 的返回长度；③ 点「📊 多日对比」后弹窗里的实际文案
 *   （文案会暴露 `if (!window.HistoryCore)` 那条分支）。
 *
 * 用法：node archive/dev-scripts/_histcore_probe.js [--user=admin] [--pass=admin123]
 * ==========================================================================*/
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const DIR = path.resolve(__dirname, "..", "..");
const argv = process.argv.slice(2);
const arg = (k, d) => { const a = argv.find(x => x.indexOf("--" + k + "=") === 0); return a ? a.slice(k.length + 3) : d; };
const USER = arg("user", "admin"), PASS = arg("pass", "admin123");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
const post = (url, obj) => new Promise((res, rej) => {
  const d = Buffer.from(JSON.stringify(obj), "utf8");
  const r = http.request(url, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": d.length } },
    s => { let b = ""; s.on("data", c => b += c); s.on("end", () => res({ code: s.statusCode, cookie: ((s.headers["set-cookie"] || [])[0] || "").split(";")[0] })); });
  r.on("error", rej); r.end(d);
});

(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  const PORT = parseInt(arg("port", "0"), 10) || await freePort();
  const CDP = await freePort();
  const srv = spawn(process.execPath, [path.join(DIR, "server.js"), String(PORT)], { stdio: "ignore" });
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP,
    "--user-data-dir=" + path.join(os.tmpdir(), "histcore-" + process.pid), "about:blank"], { stdio: "ignore" });
  const kill = () => { try { chrome.kill(); } catch (e) { } try { srv.kill(); } catch (e) { } };
  try {
    const base = "http://127.0.0.1:" + PORT;
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(250); try { up = (await new Promise((res, rej) => http.get(base + "/login", s => { s.resume(); res({ code: s.statusCode }); }).on("error", rej))).code === 200; } catch (e) { } }
    if (!up) throw new Error("服务没起来");
    const lg = await post(base + "/api/auth/login", { name: USER, pass: PASS });
    if (lg.code !== 200) throw new Error("登录失败 " + lg.code + "（--pass=你的口令）");

    let ver = null;
    for (let i = 0; i < 60 && !ver; i++) {
      try {
        ver = await new Promise((res, rej) => http.get("http://127.0.0.1:" + CDP + "/json/version", s => {
          let b = ""; s.on("data", c => b += c); s.on("end", () => { try { const j = JSON.parse(b); res(j.webSocketDebuggerUrl ? j : null); } catch (e) { res(null); } });
        }).on("error", rej));
      } catch (e) { }
      await sleep(200);
    }
    if (!ver) throw new Error("Chrome CDP 没起来");
    const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0; const pend = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
    const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });
    const t = await send("Target.createTarget", { url: "about:blank" });
    const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
    const sid = at.result.sessionId;
    await send("Page.enable", {}, sid); await send("Runtime.enable", {}, sid); await send("Network.enable", {}, sid);
    const cookie = lg.cookie || "";
    await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
    const ev = async expr => {
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    await send("Page.navigate", { url: base + "/storage_dashboard.html" }, sid);
    for (let i = 0; i < 60; i++) { await sleep(500); if (await ev("document.querySelectorAll('#tbody tr.stock[data-code]').length") > 0) break; }
    await sleep(1200);

    /* ① 全局名与索引长度（页面里没有任何调用也会先算一次） */
    const a = JSON.parse(await ev(`(() => {
      const bare = (function () { try { return typeof HistCore; } catch (e) { return "ReferenceError"; } })();
      const bareHC = (function () { try { return typeof HistoryCore; } catch (e) { return "ReferenceError"; } })();
      return JSON.stringify({
        win_HistCore: typeof window.HistCore, win_HistoryCore: typeof window.HistoryCore,
        bare_HistCore: bare, bare_HistoryCore: bareHC,
        histCoreApi: (typeof window.HistCore === "object" && window.HistCore) ? Object.keys(window.HistCore).length : 0,
        histIdxLen: sigHistIndex().length,
        histRecLen: (typeof HISTORY_RECENT !== "undefined" && HISTORY_RECENT) ? HISTORY_RECENT.length : 0,
        days: (sigIdx && sigIdx.days) || null
      });
    })()`));
    console.log("=== ① 冷页面（未点任何按钮）===");
    console.log(JSON.stringify(a, null, 1));

    /* ② 点「📊 多日对比」→ 现在应当自动加载存档并渲染；文案能暴露走没走到 window.HistoryCore 那条 */
    await ev(`(function(){ var b = document.getElementById('cmpBtn'); if (b) b.click(); return 1; })()`);
    await sleep(6000);
    const b = JSON.parse(await ev(`(() => JSON.stringify({
      body: (document.getElementById('cmpBody') || {}).textContent ? document.getElementById('cmpBody').textContent.replace(/\\s+/g, ' ').trim().slice(0, 120) : '',
      cmpLoadErr: (typeof cmpLoadErr === 'string') ? cmpLoadErr : '(n/a)',
      histRecLen: (typeof HISTORY_RECENT !== 'undefined' && HISTORY_RECENT) ? HISTORY_RECENT.length : 0,
      histIdxLen: sigHistIndex().length
    }))()`));
    console.log("=== ② 点「📊 多日对比」之后 ===");
    console.log(JSON.stringify(b, null, 1));

    /* ③ 选中「连续净流入」→ 芯片与索引天数 */
    const c = JSON.parse(await ev(`(async () => {
      const sel = document.getElementById('condSel');
      sel.value = 'flowIn'; sel.dispatchEvent(new Event('change', { bubbles: true }));
      const t0 = Date.now();
      while (Date.now() - t0 < 8000 && sigHistIndex().length === 0) await new Promise(r => setTimeout(r, 200));
      const chip = Array.from(document.querySelectorAll('#sigRow .chip.sig')).find(x => /连续净流入/.test(x.textContent || ''));
      const bt = sigByType() || {};
      return JSON.stringify({
        histIdxLen: sigHistIndex().length,
        days: (sigIdx && sigIdx.days) || null,
        flowInN: ((bt.flowIn || {}).items || []).length,
        chip: chip ? chip.textContent.replace(/\\s+/g, ' ').trim() : '(无)',
        chipEmpty: chip ? /empty/.test(chip.className) : null,
        rows: document.querySelectorAll('#tbody tr.stock[data-code]').length
      });
    })()`));
    console.log("=== ③ 选中「连续净流入」之后 ===");
    console.log(JSON.stringify(c, null, 1));
  } catch (e) {
    console.error("探针失败：" + (e && e.stack || e));
    kill(); process.exit(1);
  }
  kill();
  process.exit(0);
})();
