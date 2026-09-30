#!/usr/bin/env node
/* =============================================================================
 * perf_render.js — 桌面看板 render() 渲染性能基准（B 阶段用）
 *
 * 为什么不用合成表格：合成的行数/列数/数据形状与真实看板差异很大，
 * 之前那次「名称列重叠」的排查就吃过自造用例的亏（在假表格上得出
 * 与真机相反的结论）。这里改为**加载真实看板**：真登录、真 674 行池、
 * 真列配置，量真实 render() 的耗时。
 *
 * 用法：
 *   node perf_render.js [端口] [--preset ai] [--all]
 *   例：node server.js 8010 &  node perf_render.js 8010 --preset ai
 *       --all 会把该预设全部股票加入自选（造出接近全池的压力样本）
 *
 * 为什么要可调：默认预设只有 36 行，不代表真实压力。实测各预设 def 数：
 *   ai=81、drug=38、storage=36、defense=32…，全池唯一代码 792。
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--preset","--all","--headless","--disable-gpu","--no-sandbox","--remote-debugging-port","--user-data-dir","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/perf_render.js [--preset] [--all] [--headless] [--disable-gpu] [--no-sandbox] [--remote-debugging-port] [--user-data-dir]"); if (_g.exit !== null) process.exit(_g.exit);
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const argv = process.argv.slice(2);
const PORT = parseInt(argv.find(a => /^\d+$/.test(a)) || "8010", 10);
const PRESET = (() => { const i = argv.indexOf("--preset"); return i >= 0 ? argv[i + 1] : "storage"; })();
const ALL = argv.includes("--all");
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find(p => { try { return require("fs").existsSync(p); } catch (e) { return false; } });

const USER = process.env.TEST_USER || "admin";
const PASS = process.env.TEST_PASS || "admin123";
const CDP_PORT = 8777;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function httpReq(opts, body) {
  return new Promise((res, rej) => {
    const r = http.request(opts, rr => {
      let b = ""; rr.on("data", d => b += d);
      rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: b }));
    });
    r.on("error", rej);
    if (body) r.write(body);
    r.end();
  });
}
const getJSON = url => new Promise((res, rej) => {
  http.get(url, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej);
});

(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge，可设 CHROME_PATH 指定"); process.exit(2); }
  /* 1. 确认服务在跑 */
  try { await httpReq({ host: "127.0.0.1", port: PORT, path: "/login", method: "GET", timeout: 5000 }); }
  catch (e) { console.error("服务未在 127.0.0.1:" + PORT + " 运行（先 node server.js " + PORT + "）"); process.exit(2); }

  /* 2. 登录拿会话 Cookie */
  const loginBody = JSON.stringify({ name: USER, pass: PASS });
  const lg = await httpReq({
    host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST",
    headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(loginBody) },
  }, loginBody);
  if (lg.code !== 200) { console.error("登录失败（" + lg.code + "）：" + lg.body.slice(0, 120) + "\n可用 TEST_USER/TEST_PASS 覆盖"); process.exit(2); }
  const cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];
  console.log("已登录 " + USER + "，会话 " + cookie.slice(0, 18) + "…");

  /* 3. 起 Chrome + CDP */
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox",
    "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(process.env.TEMP, "cdpperf" + process.pid),
    "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/version`); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  if (!ver || !ver.webSocketDebuggerUrl) { console.error("CDP 未就绪"); chrome.kill(); process.exit(2); }

  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });

  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid);
  await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);

  /* 等表格真正渲染出行（等 tbody 里有 .stock 行） */
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await send("Runtime.evaluate", { expression: "document.querySelectorAll('#tbody tr.stock').length", returnByValue: true }, sid);
    const n = r.result && r.result.result && r.result.result.value;
    if (n > 0) { ready = true; break; }
  }
  if (!ready) { console.error("页面未渲染出行（可能未登录成功或数据缺失）"); ws.close(); chrome.kill(); process.exit(2); }

  /* 切到指定预设（可选把该预设全部股票加入自选，制造更大压力样本） */
  const setup = `(() => {
    try {
      setPreset(${JSON.stringify(PRESET)});
      ${ALL ? `
      const p = curPreset();
      watch = p.stocks.map(s => s.code);
      saveWatch();
      render();` : ""}
      return JSON.stringify({ preset: state.preset, label: curPreset().label, watch: watch.length });
    } catch (e) { return "ERR: " + e.message; }
  })()`;
  const su = await send("Runtime.evaluate", { expression: setup, returnByValue: true }, sid);
  console.log("预设设置：" + (su.result && su.result.result && su.result.result.value));
  await sleep(800);

  /* 4. 量测：真实 render() 重复执行 */
  const probe = `(() => {
    const tbody = document.getElementById('tbody');
    const rows = tbody.querySelectorAll('tr.stock').length;
    const segs = tbody.querySelectorAll('tr.seg').length;
    const cells = tbody.querySelectorAll('td').length;
    const heads = document.querySelectorAll('thead th').length;
    /* 不能直接 new Array(50).fill().map(render) —— render 会读 state，重复执行是幂等的 */
    const N = 12;
    const ts = [];
    for (let i = 0; i < N; i++) {
      const t0 = performance.now();
      render();
      ts.push(performance.now() - t0);
    }
    ts.sort((a,b) => a-b);
    const html = tbody.innerHTML.length;
    return JSON.stringify({
      rows: rows, segs: segs, cells: cells, heads: heads,
      htmlKB: Math.round(html/1024),
      nodes: tbody.querySelectorAll('*').length,
      min: +ts[0].toFixed(1), med: +ts[Math.floor(ts.length/2)].toFixed(1), max: +ts[ts.length-1].toFixed(1),
      all: ts.map(x => +x.toFixed(1)),
    });
  })()`;
  const r = await send("Runtime.evaluate", { expression: probe, returnByValue: true }, sid);
  const d = JSON.parse(r.result.result.value);

  console.log("\n===== 桌面看板 render() 基准（真实数据）=====");
  console.log("  行数(含分组)    : " + d.rows + " 行股票 + " + d.segs + " 行分组");
  console.log("  可见列 / 单元格 : " + d.heads + " 列 / " + d.cells + " 个 <td>");
  console.log("  tbody 元素节点  : " + d.nodes);
  console.log("  innerHTML 体积  : " + d.htmlKB + " KB");
  console.log("  render() 耗时   : min " + d.min + "ms  中位 " + d.med + "ms  max " + d.max + "ms");
  console.log("  全部样本        : " + d.all.join(", ") + " ms");
  console.log("\n（15 秒自动刷新一次，即每 15s 付出一次上述成本）");

  ws.close(); chrome.kill();
  process.exit(0);
})();
