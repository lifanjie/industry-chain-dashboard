#!/usr/bin/env node
/* =============================================================================
 * perf_frontend.js — 看板「运行期性能」探针（只读、零依赖、可复跑）
 *
 * 为什么需要：`docs/工程结构评估与优化方案.md` 评的是**结构与代码**，
 *   它答不了"打开看板要多久 / 卡在哪一段 / 首屏拉了多少字节"这类**运行期**问题。
 *   没有探针时，这类结论只能靠"感觉挺快" —— 而本项目的一贯纪律是「先量后议」。
 *
 * 量什么（全部来自浏览器自己的 Performance 接口，不是估算）：
 *   ① 首屏字节：按资源类型汇总 transferSize / encodedBodySize（含 gzip 前的原始大小）
 *   ② 关键时点：navigation → domContentLoaded → load → FCP → **主表出现第一行**
 *   ③ 主线程阻塞：longtask 总时长 / 最长一段（>50ms 的任务才算）
 *   ④ 加载后堆占用（performance.memory，仅 Chrome）
 *   ⑤ 每个脚本的耗时与体积（找出"最贵的那个"）
 *
 * 用法：
 *   node server.js 8008            # 另开一个窗口把服务跑起来
 *   node tools/perf_frontend.js 8008 [--page=mobile] [--json] [--repeat=3]
 *
 *   登录沿用其它套件的约定：TEST_USER / TEST_PASS（默认 admin / admin123）。
 *   --repeat=N 会跑 N 次取**中位数**，并每次都开一个**全新标签页**（避开缓存）；
 *   ⚠ Service Worker 壳缓存在同一 profile 下会命中，首次与后续口径要分开看（报告里会标注）。
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--page","--json","--repeat","--headless","--disable-gpu","--no-sandbox","--remote-debugging-port","--user-data-dir","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/perf_frontend.js [--page] [--json] [--repeat] [--headless] [--disable-gpu] [--no-sandbox] [--remote-debugging-port] [--user-data-dir]"); if (_g.exit !== null) process.exit(_g.exit);
const path = require("path");
const http = require("http");
const fs = require("fs");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const argv = process.argv.slice(2);
const PORT = parseInt(argv.find(a => /^\d+$/.test(a)) || "8008", 10);
const PAGE = (argv.find(a => a.startsWith("--page=")) || "--page=desktop").split("=")[1];
const AS_JSON = argv.includes("--json");
const REPEAT = Math.max(1, parseInt((argv.find(a => a.startsWith("--repeat=")) || "--repeat=1").split("=")[1], 10) || 1);
const CDP_PORT = parseInt(process.env.PERF_CDP_PORT || "8799", 10);
const PAGE_FILE = PAGE === "mobile" ? "mobile.html" : "storage_dashboard.html";
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome", "/usr/bin/chromium",
].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const httpReq = (o, b) => new Promise((res, rej) => {
  const r = http.request(o, rr => { let s = ""; rr.setEncoding("utf8"); rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: s })); });
  r.on("error", rej); if (b) r.write(b); r.end();
});
const getJSON = u => new Promise((res, rej) => {
  http.get(u, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej);
});
const kb = n => (n / 1024).toFixed(1);
const pct = (a, b) => (b > 0 ? (a / b * 100).toFixed(1) + "%" : "—");
const median = xs => { const s = xs.slice().sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

/* 页面里执行的采集脚本：返回一个普通对象（可 structuredClone）。
 * ⚠ 只读叶子字段，不把 DOM/性能条目对象本身带出来。 */
const COLLECT = `(() => {
  const nav = performance.getEntriesByType("navigation")[0] || {};
  const res = performance.getEntriesByType("resource") || [];
  const paints = performance.getEntriesByType("paint") || [];
  const by = { script: { n: 0, size: 0, bytes: 0 }, css: { n: 0, size: 0, bytes: 0 }, fetch: { n: 0, size: 0, bytes: 0 }, other: { n: 0, size: 0, bytes: 0 } };
  const files = [];
  for (const e of res) {
    const t = e.initiatorType === "script" ? "script" : e.initiatorType === "link" ? "css" : (e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest") ? "fetch" : "other";
    const o = by[t]; o.n++; o.size += (e.decodedBodySize || 0); o.bytes += (e.transferSize || 0);
    files.push({ name: e.name.replace(/^https?:\\/\\/[^/]+/, ""), type: t, ms: Math.round(e.duration), enc: e.decodedBodySize || 0, net: e.transferSize || 0 });
  }
  files.sort((a, b) => b.ms - a.ms);
  const rows = document.querySelectorAll("#tbody tr").length;
  const mem = (performance.memory && performance.memory.usedJSHeapSize) || 0;
  return {
    timing: {
      dcl: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0),
      responseEnd: Math.round(nav.responseEnd || 0),
      domInteractive: Math.round(nav.domInteractive || 0),
      fcp: Math.round((paints.find(p => p.name === "first-contentful-paint") || {}).startTime || 0),
    },
    by, files: files.slice(0, 12), rows, heap: mem,
    sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
    longtask: window.__perfLong ? { n: window.__perfLong.n, total: Math.round(window.__perfLong.total), max: Math.round(window.__perfLong.max) } : { n: 0, total: 0, max: 0 },
    errors: (window.__perfErr || []).slice(0, 5),
  };
})()`;

(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge，可设 CHROME_PATH"); process.exit(2); }
  const lb = JSON.stringify({ name: process.env.TEST_USER || "admin", pass: process.env.TEST_PASS || "admin123" });
  const lg = await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(lb) } }, lb);
  if (lg.code !== 200) { console.error("登录失败 HTTP " + lg.code + "（用 TEST_USER/TEST_PASS 覆盖）"); process.exit(2); }
  const cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];
  const ckName = cookie.split("=")[0], ckVal = cookie.split("=").slice(1).join("=");

  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(process.env.TEMP || "/tmp", "perf" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/version`); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  if (!ver) { console.error("Chrome 未就绪"); chrome.kill(); process.exit(2); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(); const events = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method) events.push(m); };
  const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });

  const runs = [];
  for (let k = 0; k < REPEAT; k++) {
    const t = await send("Target.createTarget", { url: "about:blank" });
    const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
    const sid = at.result.sessionId;
    await send("Page.enable", {}, sid);
    await send("Runtime.enable", {}, sid);
    await send("Network.enable", {}, sid);
    await send("Network.setCookie", { name: ckName, value: ckVal, domain: "127.0.0.1", path: "/" }, sid);
    const ev = async expr => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid); if (r.result && r.result.exceptionDetails) return undefined; return r.result && r.result.result ? r.result.result.value : undefined; };
    /* 在文档开始前装 longtask 观察器与错误收集器 */
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__perfLong = { n: 0, total: 0, max: 0 };
      try { new PerformanceObserver(l => { for (const e of l.getEntries()) { window.__perfLong.n++; window.__perfLong.total += e.duration; if (e.duration > window.__perfLong.max) window.__perfLong.max = e.duration; } }).observe({ entryTypes: ["longtask"] }); } catch (e) {}
      window.__perfErr = [];
      window.addEventListener("error", e => window.__perfErr.push(String(e.message).slice(0, 120)));
      window.addEventListener("unhandledrejection", e => window.__perfErr.push("reject: " + String(e.reason).slice(0, 120)));
    ` }, sid);
    const t0 = Date.now();
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/" + PAGE_FILE }, sid);
    /* 等主表出现第一行（这是用户真正"看到东西"的时刻），最多 40s */
    let ready = -1;
    for (let i = 0; i < 200; i++) {
      const r = await ev(`document.querySelectorAll("#tbody tr").length`);
      if (typeof r === "number" && r > 0) { ready = Date.now() - t0; break; }
      await sleep(200);
    }
    await sleep(400);   // 让 load / longtask 落定
    const m = await ev(COLLECT) || {};
    runs.push(Object.assign({ ready, wall: Date.now() - t0 }, m));
    await send("Target.closeTarget", { targetId: t.result.targetId });
  }
  ws.close(); chrome.kill();

  const pick = (f) => runs.map(r => f(r));
  const med = (f) => median(pick(f));
  const summary = {
    page: PAGE_FILE, port: PORT, repeat: REPEAT,
    ready: med(r => r.ready),
    load: med(r => (r.timing || {}).load),
    dcl: med(r => (r.timing || {}).dcl),
    fcp: med(r => (r.timing || {}).fcp),
    heap: med(r => r.heap),
    longtask: { n: med(r => (r.longtask || {}).n), total: med(r => (r.longtask || {}).total), max: med(r => (r.longtask || {}).max) },
    by: (runs[0] || {}).by,
    slowest: (runs[0] || {}).files,
    errors: (runs[0] || {}).errors,
  };
  if (AS_JSON) { console.log(JSON.stringify(summary, null, 2)); return; }

  console.log(`=== 看板运行期性能（${PAGE_FILE} @ 127.0.0.1:${PORT}，n=${REPEAT}，取中位数）===\n`);
  console.log("  逐次（首次与后续口径不同：Service Worker 壳缓存在第二次起才接管）");
  for (let i = 0; i < runs.length; i++) console.log(`    #${i + 1}  可用 ${runs[i].ready} ms · load ${(runs[i].timing || {}).load} ms · SW ${runs[i].sw ? "命中" : "未接管"}`);
  console.log();
  console.log(`  主表出现第一行（用户可用）   ${summary.ready} ms`);
  console.log(`  FCP（首次内容绘制）          ${summary.fcp} ms`);
  console.log(`  DOMContentLoaded             ${summary.dcl} ms`);
  console.log(`  load（所有同步资源就绪）      ${summary.load} ms`);
  console.log(`  加载后 JS 堆                 ${kb(summary.heap)} KB`);
  console.log(`  长任务                       ${summary.longtask.n} 个 / 合计 ${summary.longtask.total} ms / 最长 ${summary.longtask.max} ms`);
  if (summary.errors && summary.errors.length) console.log(`  ⚠ 页面错误                   ${summary.errors.join(" | ")}`);
  console.log("\n  首屏字节（按 initiatorType；解压前 = decodedBodySize，网络 = transferSize）");
  let tot = 0, totNet = 0;
  for (const k of ["script", "css", "fetch", "other"]) {
    const o = summary.by[k]; if (!o || !o.n) continue;
    tot += o.size; totNet += o.bytes;
    console.log(`    ${k.padEnd(6)} ${String(o.n).padStart(3)} 个   ${kb(o.size).padStart(9)} KB 解压前   ${kb(o.bytes).padStart(8)} KB 网络`);
  }
  console.log(`    ${"合计".padEnd(6)} ${" ".padStart(3)}      ${kb(tot).padStart(9)} KB 解压前   ${kb(totNet).padStart(8)} KB 网络`);
  console.log("\n  最慢的 12 个资源");
  for (const f of summary.slowest) console.log(`    ${String(f.ms).padStart(5)} ms  ${kb(f.enc).padStart(8)} KB  ${f.type.padEnd(6)} ${f.name}`);
})();
