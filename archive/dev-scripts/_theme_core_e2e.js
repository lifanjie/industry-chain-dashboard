#!/usr/bin/env node
/* 一次性探针：theme_core 抽取后的跨页 E2E（旧键迁移 / 四页应用 / 控制台零错）。
 * 用法：node archive/dev-scripts/_theme_core_e2e.js [--port=8099]   只读。 */
"use strict";
const { spawn } = require("child_process");
const http = require("http"), fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const args = process.argv.slice(2);
const PORT = parseInt((args.find(x => x.indexOf("--port=") === 0) || "--port=8099").slice(7), 10);
const CDP_PORT = 9500 + (process.pid % 90);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = u => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
function cookie() {
  const S = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8")).sessions || {};
  const k = Object.keys(S).filter(x => S[x] && (S[x].exp == null || S[x].exp > Date.now())).sort((a, b) => (S[b].seen || 0) - (S[a].seen || 0))[0];
  return k ? "dsh_sid=" + k : null;
}
(async () => {
  const ck = cookie(); if (!ck) { console.error("无会话"); process.exit(2); }
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-tc-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(); let logs = [];
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.method === "Log.entryAdded" && m.params && m.params.entry) logs.push(m.params.entry);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (me, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: me, params: p, sessionId: s } : { id: i, method: me, params: p })); });
  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid); await send("Log.enable", {}, sid);
  await send("Network.setCookie", { name: ck.split("=")[0], value: ck.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sid);
  const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); return r.result && r.result.result ? r.result.result.value : undefined; };
  const go = async (p, ms) => { logs = []; await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + p }, sid); await sleep(ms || 2600); };
  const st = async () => JSON.parse(await ev(`JSON.stringify({ attr: document.documentElement.getAttribute('data-theme'), key: localStorage.getItem('dsh_theme'), legacy: localStorage.getItem('dsh_lhb_theme'), theme: typeof window.Theme })`));
  const errs = () => logs.filter(l => l.level === "error").map(l => String(l.text).slice(0, 90));
  const out = {};
  /* ① 只留旧键 → /lhb 迁移并删除；Theme 存在 */
  await go("/us");
  await ev("localStorage.setItem('dsh_lhb_theme','light'); localStorage.removeItem('dsh_theme');");
  await go("/lhb"); out.lhb = Object.assign(await st(), { errs: errs() });
  /* ② 切一次（走 Theme.toggle）→ dark；再切回 light */
  await ev("(document.getElementById('btnTheme')||{click:function(){}}).click()"); await sleep(250);
  out.lhbAfterToggle = await st();
  await ev("(document.getElementById('btnTheme')||{click:function(){}}).click()"); await sleep(250);
  /* ③ 跨页：看板 / 手机 / 美股 都应为 light 且零 console error */
  await go("/storage_dashboard.html", 4200); out.dash = Object.assign(await st(), { errs: errs() });
  await go("/mobile.html", 3200); out.mobile = Object.assign(await st(), { errs: errs() });
  await go("/us", 3200); out.us = Object.assign(await st(), { errs: errs() });
  console.log(JSON.stringify(out, null, 1));
  ws.close(); try { chrome.kill(); } catch (e) { }
})();
