#!/usr/bin/env node
/* 对照实验：在真实看板上比较两种写入策略的 DOM 代价
 *   A 全表写入   ：tbody.innerHTML = 拼好的整表 HTML（现状）
 *   B 逐行写入   ：只对"签名变了"的行做 tr.innerHTML = 该行 cells（B2 方案）
 *
 * 为什么要单独量：render() 里 buildRows/cellHtml 的字符串计算**两种策略都要付**，
 * 差别只在 DOM 写入。直接量 DOM 写入才能判断差量更新到底值不值。
 * 这里让两种策略写入**完全相同的内容**，只差"写几个 tr"，保证可比。
 *
 * 用法：node server.js 8010 & node perf_write.js 8010 [--preset ai]
 */
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--preset","--headless","--disable-gpu","--no-sandbox","--remote-debugging-port","--user-data-dir","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/perf_write.js [--preset] [--headless] [--disable-gpu] [--no-sandbox] [--remote-debugging-port] [--user-data-dir]"); if (_g.exit !== null) process.exit(_g.exit);
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const argv = process.argv.slice(2);
const PORT = parseInt(argv.find(a => /^\d+$/.test(a)) || "8010", 10);
const PRESET = (() => { const i = argv.indexOf("--preset"); return i >= 0 ? argv[i + 1] : "ai"; })();
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find(p => { try { return require("fs").existsSync(p); } catch (e) { return false; } });
const CDP_PORT = 8778;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const httpReq = (opts, body) => new Promise((res, rej) => {
  const r = http.request(opts, rr => { let b = ""; rr.on("data", d => b += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: b })); });
  r.on("error", rej); if (body) r.write(body); r.end();
});
const getJSON = url => new Promise((res, rej) => {
  http.get(url, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej);
});

(async () => {
  const loginBody = JSON.stringify({ name: process.env.TEST_USER || "admin", pass: process.env.TEST_PASS || "admin123" });
  const lg = await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(loginBody) } }, loginBody);
  if (lg.code !== 200) { console.error("登录失败 " + lg.code); process.exit(2); }
  const cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];

  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(process.env.TEMP, "cdpw" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/version`); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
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
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await send("Runtime.evaluate", { expression: "document.querySelectorAll('#tbody tr.stock').length", returnByValue: true }, sid);
    if (r.result && r.result.result && r.result.result.value > 0) break;
  }
  await send("Runtime.evaluate", { expression: `setPreset(${JSON.stringify(PRESET)}); 1`, returnByValue: true }, sid);
  await sleep(900);

  const probe = `(() => {
    const tb = document.getElementById('tbody');
    const vcols = visibleCols();
    const rows = buildRows();
    const span = vcols.length + (state.showFin ? 10 : 0);

    /* 复刻 render() 的整表 HTML（含分组行），作为两种策略的共同内容 */
    const buildHtml = () => {
      let html = '', lastSeg = null;
      rows.forEach(r => {
        if (r.st.seg !== lastSeg) {
          const agg = segAgg(r.st.seg);
          html += '<tr class="seg"><td colspan="' + span + '">' + esc(r.st.seg) + '　·　平均涨幅 <b class="' + cls(agg.avgChg) + '">' + fmt(agg.avgChg) + '%</b>' +
            (state.source === 'eastmoney' ? '　·　主力净流入合计 <b class="' + cls(agg.flow) + '">' + fmt(agg.flow) + '亿</b>' : '') +
            '　·　涨 ' + agg.upN + ' / 跌 ' + agg.dnN + '</td></tr>';
          lastSeg = r.st.seg;
        }
        const cells = vcols.map(c => cellHtml(r, c.k)).join('');
        html += '<tr class="stock" onclick="openChart(\\'' + r.st.code + '\\')">' + cells + (state.showFin ? finCells(r) : '') + '</tr>';
      });
      return html;
    };

    const N = 12;
    const timeFull = [], timeRow = [], timePartial = [];

    /* A 全表写入 */
    for (let i = 0; i < N; i++) {
      const html = buildHtml();
      const t0 = performance.now();
      tb.innerHTML = html;
      timeFull.push(performance.now() - t0);
    }
    /* 重建一次，恢复结构 */
    tb.innerHTML = buildHtml();

    /* B 逐行写入：只更新"内容有变"的 tr。
       现实场景下 15 秒刷新通常只有少数行变化；这里用两种比例量：
       全部行都变（最坏）与 10% 行变（典型）。 */
    const trs = () => Array.from(tb.querySelectorAll('tr.stock'));
    const perRowHtml = () => rows.map(r => vcols.map(c => cellHtml(r, c.k)).join('') + (state.showFin ? finCells(r) : ''));

    for (const ratio of [1, 0.1]) {
      const all = perRowHtml();
      const nChange = Math.max(1, Math.round(all.length * ratio));
      const idx = [];
      for (let i = 0; i < nChange; i++) idx.push(Math.floor(i * all.length / nChange));
      for (let k = 0; k < N; k++) {
        const els = trs();
        const t0 = performance.now();
        for (const i of idx) { if (els[i]) els[i].innerHTML = all[i]; }
        const dt = performance.now() - t0;
        if (ratio === 1) timeRow.push(dt); else timePartial.push(dt);
      }
    }

    const stat = a => { const s = a.slice().sort((x,y)=>x-y); return { min:+s[0].toFixed(2), med:+s[Math.floor(s.length/2)].toFixed(2), max:+s[s.length-1].toFixed(2) }; };
    return JSON.stringify({
      rowsStock: tb.querySelectorAll('tr.stock').length,
      rowsSeg: tb.querySelectorAll('tr.seg').length,
      tds: tb.querySelectorAll('td').length,
      htmlKB: Math.round(buildHtml().length/1024),
      full: stat(timeFull),
      rowAll: stat(timeRow),
      row10: stat(timePartial),
    });
  })()`;
  const r = await send("Runtime.evaluate", { expression: probe, returnByValue: true }, sid);
  const d = JSON.parse(r.result.result.value);
  console.log("\n===== DOM 写入策略对照（真实数据，预设 " + PRESET + "）=====");
  console.log("  股票行 / 分组行 / <td> : " + d.rowsStock + " / " + d.rowsSeg + " / " + d.tds);
  console.log("  整表 innerHTML 体积    : " + d.htmlKB + " KB");
  console.log("");
  console.log("  A 全表写入 tb.innerHTML          : 中位 " + d.full.med + "ms  (min " + d.full.min + " / max " + d.full.max + ")");
  console.log("  B 逐行写入 · 全部行都变（最坏）  : 中位 " + d.rowAll.med + "ms  (min " + d.rowAll.min + " / max " + d.rowAll.max + ")");
  console.log("  B 逐行写入 · 仅 10% 行变（典型） : 中位 " + d.row10.med + "ms  (min " + d.row10.min + " / max " + d.row10.max + ")");
  const gainTypical = (1 - d.row10.med / d.full.med) * 100;
  const gainWorst = (1 - d.rowAll.med / d.full.med) * 100;
  console.log("");
  console.log("  典型场景（10% 行变）写入耗时下降 : " + gainTypical.toFixed(1) + "%");
  console.log("  最坏场景（全部行变）写入耗时下降 : " + gainWorst.toFixed(1) + "%");

  ws.close(); chrome.kill(); process.exit(0);
})();
