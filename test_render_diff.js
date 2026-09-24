#!/usr/bin/env node
/* =============================================================================
 * test_render_diff.js — B2 差量渲染的行为契约测试（真实页面 + headless Chrome）
 *
 * 为什么必须单独测：差量渲染最大的风险是**漏更新**（显示陈旧值）与**行错位**。
 * 纯静态检查看不出来，必须真的改数据、真的渲染，再读回 DOM 比对。
 *
 * 覆盖：
 *   1. 行情变化后，变化的行必须更新（不是陈旧值）
 *   2. 未变化的行不应被重写（复用同一 <tr> 节点 = 差量生效）
 *   3. 滚动位置与文本选中在刷新后保持（整表重建会丢，这是改动的核心收益）
 *   4. 排序/筛选/搜索/列变化 → 结构变 → 必须整体重建且行序正确
 *   5. 分组行聚合值随行情更新
 *
 * 用法：node server.js 8010 & node test_render_diff.js 8010 [--preset storage]
 * ==========================================================================*/
"use strict";
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const argv = process.argv.slice(2);
const PORT = parseInt(argv.find(a => /^\d+$/.test(a)) || "8010", 10);
const PRESET = (() => { const i = argv.indexOf("--preset"); return i >= 0 ? argv[i + 1] : "storage"; })();
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find(p => { try { return require("fs").existsSync(p); } catch (e) { return false; } });
const CDP_PORT = 8790;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const httpReq = (o, b) => new Promise((res, rej) => {
  const r = http.request(o, rr => { let s = ""; rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: s })); });
  r.on("error", rej); if (b) r.write(b); r.end();
});
const getJSON = u => new Promise((res, rej) => {
  http.get(u, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej);
});

let pass = 0, fail = 0;
const chk = (label, cond, extra) => {
  if (cond) pass++; else fail++;
  console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : ""));
};

(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  const lb = JSON.stringify({ name: process.env.TEST_USER || "admin", pass: process.env.TEST_PASS || "admin123" });
  const lg = await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(lb) } }, lb);
  if (lg.code !== 200) { console.error("登录失败 " + lg.code); process.exit(2); }
  const cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];

  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(process.env.TEMP, "cdpd" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/version`); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });
  const ev = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid);
  await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if (await ev("document.querySelectorAll('#tbody tr.stock').length") > 0) break;
  }
  await ev(`setPreset(${JSON.stringify(PRESET)}); 1`);
  await sleep(900);
  await ev(`document.getElementById('tbody').scrollIntoView(); 1`);

  console.log("=== B2 差量渲染行为契约（真实页面，预设 " + PRESET + "）===\n");

  /* ---- 1. 价格变化 → 该行必须更新 ---- */
  {
    const r = await ev(`(() => {
      const code = watch[0];
      /* 按"行内出现该代码"定位 tr，不要用 "idx + 1" 猜偏移：
         分组行数量随预设变化（storage 首行是股票、ai 首行是分组），
         用下标算偏移会定位到分组行上，得到假失败。 */
      const findTr = c => Array.from(document.querySelectorAll('#tbody tr.stock'))
        .find(tr => tr.querySelector('td .code') && tr.querySelector('td .code').textContent.trim() === c) || null;
      const before = (state.map[code]||{}).f2;
      const trBefore = findTr(code);
      state.map[code] = Object.assign({}, state.map[code], { f2: 99999.5 });
      render();
      const trAfter = findTr(code);
      return JSON.stringify({
        code, before,
        found: !!trAfter,
        hasNew: trAfter ? trAfter.innerHTML.indexOf("99999") >= 0 : null,
        sameNode: trBefore && trAfter ? trBefore === trAfter : null,
        text: trAfter ? trAfter.textContent.slice(0, 50) : null,
      });
    })()`);
    const d = JSON.parse(r);
    chk("改价后该行内容更新（不是陈旧值）", d.found && d.hasNew === true, d.code + " 原价 " + d.before + " → 行内出现 99999");
    chk("改价行仍是同一个 DOM 节点（原地更新，不重建）", d.sameNode === true);
  }

  /* ---- 2. 未变化的行复用同一节点（差量生效） ---- */
  {
    const r = await ev(`(() => {
      const trs = Array.from(document.querySelectorAll('#tbody tr.stock'));
      /* 给每个 tr 打标记，再渲染一次（数据未变） */
      trs.forEach((tr, i) => tr.__mark = i);
      render();
      const after = Array.from(document.querySelectorAll('#tbody tr.stock'));
      const kept = after.filter((tr, i) => tr.__mark === i).length;
      return JSON.stringify({ total: trs.length, kept });
    })()`);
    const d = JSON.parse(r);
    chk("数据未变时不重建行（DOM 节点被复用）", d.kept === d.total && d.total > 0, d.kept + "/" + d.total + " 个 tr 复用");
  }

  /* ---- 3. 滚动位置与选中在刷新后保持 ---- */
  {
    const r = await ev(`(() => {
      const sv = document.getElementById('scrollView') || document.scrollingElement;
      window.scrollTo(0, 400);
      const sel = window.getSelection();
      const firstCell = document.querySelector('#tbody tr.stock td .name');
      if (firstCell) { const rg = document.createRange(); rg.selectNodeContents(firstCell); sel.removeAllRanges(); sel.addRange(rg); }
      const selTextBefore = sel.toString();
      const scrollBefore = window.scrollY;
      render();
      const selTextAfter = window.getSelection().toString();
      return JSON.stringify({ scrollBefore, scrollAfter: window.scrollY, selLenBefore: selTextBefore.length, selLenAfter: selTextAfter.length, same: selTextBefore === selTextAfter });
    })()`);
    const d = JSON.parse(r);
    chk("刷新后文本选中保持（整表重建会丢失）", d.selLenBefore > 0 && d.same, "选中 " + d.selLenBefore + " 字 → " + d.selLenAfter + " 字");
    chk("刷新后滚动位置基本不变", Math.abs(d.scrollAfter - d.scrollBefore) <= 2, d.scrollBefore + " → " + d.scrollAfter);
  }

  /* ---- 4. 排序 / 筛选 / 搜索 → 结构变 → 整体重建且行序正确 ---- */
  {
    const r = await ev(`(() => {
      const out = {};
      /* 排序：按涨跌幅，行序应变化 */
      const before = Array.from(document.querySelectorAll('#tbody tr.stock')).map(tr => tr.textContent.slice(0,8)).join("|");
      state.sort = "chgD"; saveUI ? 0 : 0; render();
      const after = Array.from(document.querySelectorAll('#tbody tr.stock')).map(tr => tr.textContent.slice(0,8)).join("|");
      out.orderChanged = before !== after;
      out.structReset = (typeof rowSig !== 'undefined') ? (rowSig.struct.length > 0) : null;
      out.rowCount = document.querySelectorAll('#tbody tr.stock').length;
      /* 搜索一个必然存在的关键词：用第一只票的名字 */
      const nm = (buildRows()[0] || {}).st ? buildRows()[0].st.name : "";
      state.search = nm; render();
      out.searchRows = document.querySelectorAll('#tbody tr.stock').length;
      state.search = ""; render();
      out.restoredRows = document.querySelectorAll('#tbody tr.stock').length;
      state.sort = "seg"; render();
      return JSON.stringify(Object.assign(out, { nm }));
    })()`);
    const d = JSON.parse(r);
    chk("排序后行序变化（结构变化触发重建）", d.orderChanged === true, d.rowCount + " 行");
    chk("搜索后行数收窄且可恢复", d.searchRows > 0 && d.searchRows <= d.restoredRows && d.restoredRows === d.rowCount,
      "搜索\"" + d.nm + "\" → " + d.searchRows + " 行，清空后 " + d.restoredRows + " 行");
  }

  /* ---- 5. 分组行聚合值随行情更新 ---- */
  {
    const r = await ev(`(() => {
      const segTr = document.querySelector('#tbody tr.seg');
      if (!segTr) return JSON.stringify({ skip: true });
      const before = segTr.textContent;
      /* 把该组内一只票的涨幅改大，聚合平均值应变化 */
      const code = watch[0];
      state.map[code] = Object.assign({}, state.map[code], { f3: 88.88 });
      render();
      const segTr2 = document.querySelector('#tbody tr.seg');
      return JSON.stringify({ skip: false, before: before.slice(0, 50), after: segTr2 ? segTr2.textContent.slice(0, 50) : null,
        changed: segTr2 ? segTr2.textContent !== before : null });
    })()`);
    const d = JSON.parse(r);
    if (d.skip) chk("分组行存在（可测聚合更新）", false, "该预设无分组行");
    else chk("分组行聚合值随行情更新", d.changed === true, d.before + " → " + d.after);
  }

  /* ---- 6. 变化行过多时回退全量（兜底不崩、行数正确、内容不错位） ---- */
  {
    const r = await ev(`(() => {
      /* 把所有行情都换掉 → 变化率 100% → 应走全量兜底。
         注意不要断言 "rowSig.struct === ''"：renderTableFull 结束时会把它重新填上，
         那样断言只能测到"最后一行代码执行过"，测不到真正的兜底分支。
         改为断言结果正确性：行数与行序不变、且内容确实换新（不错位、不漏行）。 */
      const codesBefore = Array.from(document.querySelectorAll('#tbody tr.stock')).map(tr => (tr.textContent.match(/\\d{6}/) || [''])[0]);
      Object.keys(state.map).forEach(c => { state.map[c] = Object.assign({}, state.map[c], { f2: (state.map[c].f2||1) + 1 }); });
      render();
      const codesAfter = Array.from(document.querySelectorAll('#tbody tr.stock')).map(tr => (tr.textContent.match(/\\d{6}/) || [''])[0]);
      return JSON.stringify({
        n: codesAfter.length,
        sameOrder: JSON.stringify(codesBefore) === JSON.stringify(codesAfter),
        noEmpty: codesAfter.every(c => c.length === 6),
        structOk: rowSig.struct.length > 0,
      });
    })()`);
    const d = JSON.parse(r);
    chk("全部行都变时兜底走全量：行数不变、行序不错位、无空行",
      d.n > 0 && d.sameOrder && d.noEmpty, d.n + " 行，行序一致=" + d.sameOrder + "，无空行=" + d.noEmpty);
  }

  console.log("\n" + (fail === 0 ? "✓ 全部通过（" + pass + " 项）" : "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项"));
  ws.close(); chrome.kill();
  process.exit(fail ? 1 : 0);
})();
