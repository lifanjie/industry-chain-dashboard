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
  /* ★ CSP 违规收集（第 8 节用）：`Log.enable` 之后，浏览器把"被 CSP 拦下/被 Report-Only 记下"的
   * 每条违规作为 `Log.entryAdded` 事件推过来（source === "security"）。
   * 单靠"页面看起来正常"证明不了 CSP 能收紧 —— 拦截是**静默**的（点了没反应），必须听控制台。 */
  const securityLogs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.method === "Log.entryAdded" && m.params && m.params.entry) securityLogs.push(m.params.entry);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  };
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

  /* ---- 4. 排序 / 筛选 / 搜索 → 行集合不变时**只重排节点**；集合变了才整体重建 ---- */
  {
    const r = await ev(`(() => {
      const out = {};
      const nodesOf = () => Array.from(document.querySelectorAll('#tbody tr.stock'));
      const codesOf = () => nodesOf().map(tr => tr.dataset.code);
      /* 先给**两只不同板块**的票以真实涨幅：指标排序必然把它们打散，于是进入"平铺"模式
       * （分组标题行只在行序按板块连续时才画 —— 见第 5 节，这是 2026-09-26 修掉的那个缺陷）。 */
      const rows0 = buildRows();
      const a = (rows0[0] || {}).st ? rows0[0].st.code : null;
      const bx = rows0.find(x => a && x.st.seg !== rows0[0].st.seg);
      if (a && bx) { state.map[a] = Object.assign({}, state.map[a], { f3: 9.5 }); state.map[bx.st.code] = Object.assign({}, state.map[bx.st.code], { f3: -9.5 }); }
      state.sort = "chgD"; render();
      out.flatByMetric = document.querySelectorAll('#tbody tr.seg').length === 0;
      out.distinct = new Set(buildRows().map(x => x.st.seg)).size;
      const n1 = nodesOf(), c1 = codesOf();
      /* ① 同为"平铺"模式内换排序键（涨幅 ↓ → ↑）：行集合不变 ⇒ 按 P1⑤ 应只重排既有节点 */
      state.sort = "chgA"; render();
      const n2 = nodesOf(), c2 = codesOf();
      out.orderChanged = c1.join(",") !== c2.join(",");
      out.reusedOnSwap = n2.length === n1.length && n2.every(tr => n1.indexOf(tr) >= 0);
      out.sameRowSetOnSwap = JSON.stringify(c2.slice().sort()) === JSON.stringify(c1.slice().sort());
      out.orderSigKept = (typeof rowSig !== 'undefined') ? (rowSig.order.length > 0) : null;
      /* ② "平铺 → 分组"是**结构**变化（要加回标题行）⇒ 允许整表重建，但行集合必须一致 */
      state.sort = "seg"; render();
      out.segBack = document.querySelectorAll('#tbody tr.seg').length;
      out.sameRowSetOnGroup = JSON.stringify(codesOf().slice().sort()) === JSON.stringify(c1.slice().sort());
      out.rowCount = codesOf().length;
      /* 搜索一个必然存在的关键词：用第一只票的名字 */
      const nm = (buildRows()[0] || {}).st ? buildRows()[0].st.name : "";
      state.search = nm; render();
      out.searchRows = document.querySelectorAll('#tbody tr.stock').length;
      state.search = ""; render();
      out.restoredRows = document.querySelectorAll('#tbody tr.stock').length;
      return JSON.stringify(Object.assign(out, { nm }));
    })()`);
    const d = JSON.parse(r);
    chk("指标排序下有真实涨幅 ⇒ 自动平铺（不画分组标题行）", d.flatByMetric === true, "股票行 " + d.rowCount);
    chk("排序后行序变化（涨幅 ↓ → ↑）", d.orderChanged === true);
    chk("★ 换排序**只重排节点**（同一分组模式下：行节点被复用 = 没有整表重建）", d.reusedOnSwap === true && d.sameRowSetOnSwap === true,
      "复用=" + d.reusedOnSwap + " 行集合一致=" + d.sameRowSetOnSwap + " 行序签名=" + d.orderSigKept);
    chk("★ 平铺 → 分组排序：允许整表重建，但行集合一致且标题行按板块数回来",
      d.sameRowSetOnGroup === true && d.segBack === d.distinct, d.segBack + " 条 / " + d.distinct + " 个板块");
    chk("搜索后行数收窄且可恢复", d.searchRows > 0 && d.searchRows <= d.restoredRows && d.restoredRows === d.rowCount,
      "搜索\"" + d.nm + "\" → " + d.searchRows + " 行，清空后 " + d.restoredRows + " 行");
  }

  /* ---- 5. 分组行聚合值随行情更新 ----
   * 两处修正（2026-09-26）：
   *  ① 原判据写死改 `watch[0]`，而**首个分组行未必包含 watch[0]**（storage 预设首行是「设计/接口」，
   *     兆易创新属另一组）⇒ 聚合值当然不变。现在从首个 `tr.seg` 往下找**它自己组内**第一只带
   *     `data-code` 的股票行。
   *  ② 改对之后暴露出**真缺陷**并已修：`renderTableFull` 曾"相邻板块名不同就发一条标题行"，
   *     而指标排序（涨幅/资金/股性…）是**全局排序**、板块互相穿插 ⇒ 一个板块被发多次
   *     （探针实测 7 个板块 → **20 条标题行**）；差量渲染按 `data-seg` 建索引只命中**最后一条**，
   *     用户看到的**第一条**永不更新（聚合值停在旧值）。
   *     修法：`SortReg.rowsGrouped(rows)` 判定"每个板块名是否只占一段连续区间"，
   *     只有分组时才画标题行（平铺时聚合值仍在顶部板块芯片里），并把「是否分组」并入结构签名
   *     （否则两种排序行集合相同 → 差量路径既不重建、也不加/去标题行）。
   * 本节三段：分组/平铺行为 → 切回分组能恢复 → 分组行聚合值**差量**更新（原缺陷处）。 */
  {
    const r = await ev(`(() => {
      const names = () => Array.from(document.querySelectorAll('#tbody tr.seg')).map(t => t.getAttribute('data-seg'));
      const out = {};
      /* 基准：按板块排序；并给一只票真实涨幅 —— 指标排序才会真的把板块打散 */
      state.sort = 'seg'; render();
      out.distinct = new Set(buildRows().map(x => x.st.seg)).size;
      state.map[watch[0]] = Object.assign({}, state.map[watch[0]], { f3: 9.5 });
      render();
      const s1 = names();
      out.groupSegs = s1.length;
      out.groupDup = s1.length !== new Set(s1).size;
      /* 按涨幅排序：板块必然穿插 ⇒ 必须平铺（0 条标题行），绝不能出现重复板块名 */
      state.sort = 'chgD'; render();
      const s2 = names();
      out.metricSegs = s2.length;
      out.metricDup = s2.length !== new Set(s2).size;
      out.stockRows = document.querySelectorAll('#tbody tr.stock').length;
      /* 切回板块排序：标题行必须回来（靠结构签名里的"是否分组"位触发重建） */
      state.sort = 'seg'; render();
      const s3 = names();
      out.backSegs = s3.length;
      out.backDup = s3.length !== new Set(s3).size;
      return JSON.stringify(out);
    })()`);
    const d = JSON.parse(r);
    chk("按板块排序：每个板块恰好一条标题行（无重复）",
      d.groupSegs === d.distinct && d.groupDup === false && d.groupSegs > 1,
      d.groupSegs + " 条 / " + d.distinct + " 个板块");
    chk("★ 指标排序（涨幅）下自动平铺：不画标题行、不出现重复板块名",
      d.metricSegs === 0 && d.metricDup === false && d.stockRows > 0,
      "标题行=" + d.metricSegs + " ｜ 股票行=" + d.stockRows);
    chk("★ 切回板块排序，标题行恢复（结构签名含「是否分组」）",
      d.backSegs === d.distinct && d.backDup === false, d.backSegs + " 条");
  }
  {
    /* 分组行聚合值的**差量**更新：这就是原缺陷的现场（修好后应为真断言） */
    const r = await ev(`(() => {
      const segTr = document.querySelector('#tbody tr.seg');
      if (!segTr) return JSON.stringify({ skip: true });
      const segName = segTr.getAttribute('data-seg') || '';
      const before = segTr.textContent;
      let code = null, el = segTr.nextElementSibling;
      while (el && !el.classList.contains('seg')) {
        if (el.getAttribute('data-code')) { code = el.getAttribute('data-code'); break; }
        el = el.nextElementSibling;
      }
      if (!code) return JSON.stringify({ skip: true, why: '首个分组行后面没有带 data-code 的股票行' });
      const segRows = document.querySelectorAll('#tbody tr.seg').length;
      state.map[code] = Object.assign({}, state.map[code], { f3: 88.88 });
      render();
      const after = (document.querySelector('#tbody tr.seg') || {}).textContent || '';
      return JSON.stringify({ skip: false, code: code, segName: segName, segRows: segRows,
        before: before.slice(0, 40), after: after.slice(0, 40), changed: after !== before });
    })()`);
    const d = JSON.parse(r);
    if (d.skip) chk("分组行存在（可测聚合更新）", false, "该预设无分组行：" + (d.why || ""));
    else chk("★ 分组行聚合值随行情更新（差量路径；" + d.code + " @ " + d.segName + "，" + d.segRows + " 条标题行）",
      d.changed === true, d.before + " → " + d.after);
  }

  /* ---- 5b. 徽章布置（2026-09-26 用户决定）：左侧两枚去掉，只留 🚀「强势回踩」----
   * 背景：`🌅左池/🌅转折` 与 `🎯低位观察/🎯低位转折` 是同一条规则（唯一实现 `signals_core.lsState`）
   * 却由两条管道算（收盘链数据包 vs 前端实时），实测 489 vs 491、6 只不一致 ⇒ 用户拍板：
   * 左侧只看信号家族（实时、芯片/面板/行内都在），`🌅` 两枚删掉，右侧徽章改名「强势回踩」。 */
  {
    const r = await ev(`(() => {
      const rows = Array.from(document.querySelectorAll('#tbody tr.stock'));
      const isLeftTag = h => /sidetag (pool|turn)/.test(h);
      let sideRight = 0, leftTag = 0, sigLow = 0;
      rows.forEach(tr => {
        const cell = tr.querySelector('td');
        if (!cell) return;
        const txt = cell.textContent || '', html = cell.innerHTML || '';
        if (/sidetag right/.test(html)) sideRight++;
        if (isLeftTag(html)) leftTag++;
        if (/低位观察|低位转折/.test(txt)) sigLow++;
      });
      return JSON.stringify({ rows: rows.length, sideRight: sideRight, leftTag: leftTag, sigLow: sigLow,
        sideLabel: (document.querySelector('#tbody .sidetag') || {}).textContent || '' });
    })()`);
    const d = JSON.parse(r);
    chk("★ 行内不再有 🌅 左池/转折徽章（同一条规则只由 🎯 信号家族表达）",
      d.leftTag === 0, "扫描 " + d.rows + " 行：🌅 左侧 " + d.leftTag + " 行 ｜ 🎯低位类 " + d.sigLow + " 行");
    chk("右侧徽章标签已改名「强势回踩」",
      d.sideRight === 0 || /强势回踩/.test(d.sideLabel), "🚀 " + d.sideRight + " 行 ｜ 首枚标签：" + d.sideLabel.replace(/\s+/g, ""));
  }

  /* ---- 5b2. 「📊 多日对比」一打开就自动加载存档，且**加载完必须让信号索引失效重算**（2026-09-26）
   * 两件事各修过一个真缺陷：
   *   ① 原先点开弹窗只是"正在加载…"，必须再点弹窗里的「↻ 重载数据」才会真的去请求；
   *   ② 从这条路径加载进来的存档**没有清信号索引缓存**（`sigIdx` 只按 state.lastOk 缓存），
   *      于是"存档在了、连续净流入/净流出还是 0 只" —— 用户看到的就是"条件无效"。
   * 这条断言故意在 5c（条件里自动补数据）**之前**跑：走的就是"对比弹窗"这条路径。 */
  {
    const r = await ev(`(async () => {
      const before = (typeof HISTORY_RECENT !== 'undefined' && HISTORY_RECENT) ? HISTORY_RECENT.length : 0;
      const b = document.getElementById('cmpBtn');
      if (b) b.click();
      const body = () => (document.getElementById('cmpBody') || {}).textContent || '';
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        const pack = (typeof HISTORY_RECENT !== 'undefined' && HISTORY_RECENT) ? HISTORY_RECENT.length : 0;
        if (pack && sigHistIndex().length > 0 && sigIdx && sigIdx.days && sigIdx.days.hist > 0 && /对比区间/.test(body())) break;
        await new Promise(r => setTimeout(r, 150));
      }
      const bt = sigByType() || {};
      const chip = Array.from(document.querySelectorAll('#sigRow .chip.sig')).find(x => /连续净流入/.test(x.textContent || ''));
      const out = { before: before,
        pack: (typeof HISTORY_RECENT !== 'undefined' && HISTORY_RECENT) ? HISTORY_RECENT.length : 0,
        histIdx: sigHistIndex().length, histDays: (sigIdx && sigIdx.days) ? sigIdx.days.hist : 0,
        complete: (sigIdx && sigIdx.days) ? sigIdx.days.complete : 0,
        flowN: ((bt.flowIn || {}).items || []).length,
        chip: chip ? chip.textContent.replace(/\\s+/g, ' ').trim() : '',
        err: (typeof cmpLoadErr === 'string') ? cmpLoadErr : '',
        body: body().replace(/\\s+/g, ' ').slice(0, 70), bodyFull: body().replace(/\\s+/g, ' ') };
      closeModal();
      return JSON.stringify(out);
    })()`);
    const d = JSON.parse(r);
    chk("★ 点「📊 多日对比」一次就把存档拉下来并渲染（不必再点弹窗里的「↻ 重载数据」）",
      d.pack > 0 && d.pack >= d.before && /对比区间/.test(d.bodyFull) && d.err === "",
      "存档 " + d.pack + " 天 ｜ 弹窗：" + d.body);
    chk("★ 从弹窗路径加载也要让信号索引重算（否则两类资金流恒为 0 只）",
      d.histIdx > 0 && d.histDays > 0 && d.flowN >= 0 && d.chip.indexOf("连续净流入 " + d.flowN) >= 0,
      "索引 " + d.histIdx + " 天（完整截面 " + d.complete + "）｜芯片 " + JSON.stringify(d.chip));
  }

  /* ---- 5c. 工具栏「条件」下拉**逐条**都能筛表（用户 2026-09-26：先要求三枚，再问"其他信号的
   *          查询条件是否有效"）----
   * 这里枚举下拉里**每一个**选项（不筛选 / 7 类信号 / 🚀强势回踩）+ 只有芯片没有选项的
   * 「全部信号」，用**真实的 select + 真实 change 事件**（走事件委托）逐条验：
   *   ① 渲染行数 == 该条件 ∩ 当前可见集；② 逐行都属于该条件；③ 只有 1 枚芯片高亮；
   *   ④ 筛成空表时，空表文案必须**写清原因**（全库几只 / 当前范围几只 / 存档没加载）。
   * ⚠ 真页面上今天有 5 类是 0 只（行情/存档不配合）⇒ 断言不要求"每类都有行"，
   *   只要求"至少一枚非空"防空转 —— 每类**逻辑**的正确性由 `test_dashboard` 8g 用伪造数据逐键验。 */
  {
    const r = await ev(`(() => {
      const sel = document.getElementById('condSel');
      if (!sel) return JSON.stringify({ skip: true, why: '页面没有 #condSel' });
      const bt = sigByType() || {};
      const ORDER = Signals.ORDER;
      const vis = new Set(visibleStocks().map(s => s.code));
      const setOf = { rightSide: new Set(String((PICKS.leftside.filterCodes || {}).rightSide || '').split(',').filter(Boolean)) };
      ORDER.forEach(k => { setOf[k] = new Set(((bt[k] || {}).items || []).map(x => x.code)); });
      setOf.any = new Set();
      ORDER.forEach(k => { setOf[k].forEach(c => setOf.any.add(c)); });
      const expectN = k => { let n = 0; setOf[k].forEach(c => { if (vis.has(c)) n++; }); return n; };
      const rowsNow = () => Array.from(document.querySelectorAll('#tbody tr.stock[data-code]'));
      const emptyTxt = () => {
        const td = document.querySelector('#tbody tr.stock td');
        return td ? (td.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80) : '';
      };
      const pick = k => {
        sel.value = k;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        const rows = rowsNow();
        /* 'off' 没有码集（= 不筛选）⇒ 只核对行数与芯片，不做成员判定 */
        return { n: rows.length, ok: !setOf[k] || rows.every(tr => setOf[k].has(tr.dataset.code)),
          exp: setOf[k] ? expectN(k) : -1, cls: setOf[k] ? setOf[k].size : 0,
          chips: document.querySelectorAll('#sigRow .chip.sig.active').length,
          empty: rows.length ? '' : emptyTxt() };
      };
      const n0 = rowsNow().length;
      const out = { skip: false, opts: Array.from(sel.options).map(o => o.value), n0: n0, keys: {}, order: ORDER.slice(),
        shape: { has: !!sel.querySelector('optgroup[label="筹码形态"]'), keys: (typeof SHAPE_KEYS === "object" && SHAPE_KEYS) ? Object.keys(SHAPE_KEYS) : [] } };
      ORDER.concat(['rightSide']).forEach(k => { out.keys[k] = pick(k); });
      const off = pick('off');
      out.nBack = off.n; out.selVal = sel.value; out.activeChips = off.chips;
      const chipAnySel = '#sigRow .chip.sig[data-arg*="any"]';
      const chipAny = document.querySelector(chipAnySel);
      if (chipAny) {
        chipAny.click();
        const rows = rowsNow();
        out.any = { n: rows.length, exp: expectN('any'), cls: setOf.any.size, chips: document.querySelectorAll('#sigRow .chip.sig.active').length,
          ok: rows.every(tr => setOf.any.has(tr.dataset.code)) };
        /* ⚠ 必须**重新取**节点：render() 会重建 #sigRow，旧节点已脱离文档 ⇒ 再 click() 不会
         *   冒泡到委托层（第一版就漏了这点，表现为"再点一次没取消"）。 */
        const chipAny2 = document.querySelector(chipAnySel);
        if (chipAny2) chipAny2.click();
      }
      out.nAfterAny = rowsNow().length;
      out.selValEnd = sel.value;
      return JSON.stringify(out);
    })()`);
    const d = JSON.parse(r);
    if (d.skip) chk("工具栏「条件」下拉存在（可测筛选）", false, d.why);
    else {
      const keys = d.order.concat(['rightSide']);
      /* ★ 2026-10-07（第十二轮）：下拉其实有**三组** —— `off` + 三大重点 + `Signals.ORDER` 其余 + **筹码形态 `SHAPE_KEYS`**（2026-10-05 加的）。
       *   旧断言只按 `ORDER` 建模型 ⇒ 那 6 个形态键被判成"多出来的" ⇒ 本套件一直红（它**要服务、不在 `npm run check` 里** ⇒ 门禁看不见）。
       *   修法照旧：**判据用同一个唯一来源**（`SHAPE_KEYS` 注册表），不写死个数。 */
      const need = ['off'].concat(keys, (d.shape && d.shape.has) ? d.shape.keys : []);
      chk("★ 工具栏「条件」下拉 = 不筛选 + 三大重点 + `Signals.ORDER` 其余 + 筹码形态 `SHAPE_KEYS`（选项由唯一来源生成，页面里不写死）",
        need.every(k => d.opts.indexOf(k) >= 0) && d.opts.every(k => need.indexOf(k) >= 0),
        d.opts.length + " 个选项：" + d.opts.join(","));
      const bad = keys.filter(k => d.keys[k].n !== d.keys[k].exp || !d.keys[k].ok || d.keys[k].chips !== 1);
      const nonEmpty = keys.filter(k => d.keys[k].n > 0);
      chk("★ 全部查询条件逐条核对：行数 == 该类 ∩ 当前可见集、逐行都属于该类、且只有 1 枚芯片高亮",
        bad.length === 0 && nonEmpty.length > 0,
        "可见 " + d.n0 + " 行 ｜ " + keys.map(k => k + " " + d.keys[k].n + "/" + d.keys[k].exp).join(" ｜ ") +
        (bad.length ? " ｜ ✗ " + bad.join(",") : ""));
      const empties = keys.filter(k => d.keys[k].n === 0);
      /* 两类连续资金流在"存档还在加载"时给的是 loading 文案（没有"全库"二字），也算写清了原因 */
      const noHint = empties.filter(k => !/已按「/.test(d.keys[k].empty) ||
        !(/全库/.test(d.keys[k].empty) || /正在加载多日快照存档/.test(d.keys[k].empty)));
      chk("★ 筛成空表时必须写清原因（全库几只 / 当前范围几只 / 存档是否加载），不能只给一句「无匹配标的」",
        empties.length === 0 || noHint.length === 0,
        empties.length + " 个空条件" + (noHint.length ? " ｜ ✗ 没说明：" + noHint.join(",") :
          (empties.length ? " ｜ 例：" + d.keys[empties[0]].empty : " ｜ 今天没有空条件")));
      const flows = ['flowIn', 'flowOut'].filter(k => d.keys[k].n === 0);
      /* ★ 2026-10-04 修正假设（详见 roadmap §六百二十七）：还有第四种正当情形 ——
       *   存档已加载、全库确有该类标的，但它们与当前产业链的可见集不相交（措辞"换个产业链"是对的）。
       *   意图不变：只接受三种**数据侧**原因，或**同时点名「全库 N 只」与「当前范围 M 只」**。 */
      const DATA_SIDE = /连续资金流要 ≥3 天|正在加载多日快照存档|缺主力净流入/;
      const NAMES_BOTH = /全库\s*<b>\d+<\/b>\s*只[\s\S]{0,80}?只里一只都没有|全库\s*\d+\s*只[\s\S]{0,80}?里一只都没有/;
      chk("★ 连续资金流为空时说的是**可行动的原因**（数据侧三选一，或点名「全库 N 只 vs 当前 M 只」，不许只说「今天没有」）",
        flows.every(k => DATA_SIDE.test(d.keys[k].empty) || NAMES_BOTH.test(d.keys[k].empty)),
        flows.map(k => k + "：" + d.keys[k].empty).join(" ｜ ") || "两类今日都有行");
      chk("★ 「全部信号」（下拉里没有这一项，只有芯片）= 各类的并集：点一次筛、再点一次取消",
        !!d.any && d.any.n === d.any.exp && d.any.ok && d.any.cls > 0 && d.any.chips === 1 && d.nAfterAny === d.n0,
        d.any ? ("全库 " + d.any.cls + " 只 ｜ 可见内 " + d.any.n + "/" + d.any.exp + " ｜ 再点一次恢复 " + d.nAfterAny + " 行") : "没有「全部信号」芯片");
      chk("★ 选回「不筛选」→ 行数恢复、下拉值与芯片都归位",
        d.nBack === d.n0 && d.selVal === 'off' && d.activeChips === 0,
        d.nBack + " 行 ｜ 下拉=" + d.selVal + " ｜ 高亮芯片 " + d.activeChips + " 个");
    }
  }

  /* ---- 5d. 「连续资金流」选中即**自动补数据包**（2026-09-26）----
   * 这两类信号完全建立在逐日快照包（history_recent.js，820KB）上，而首屏有意不加载它
   * ⇒ 选中必然 0 行，看起来像"条件坏了"（用户正是这么问的）。现在选中即静默补一次
   * （不弹对比弹窗），这里真点一次并等它落地：存档要真的进来、索引要重算、芯片计数要更新。 */
  {
    const r = await ev(`(async () => {
      const before = (typeof HISTORY_RECENT !== 'undefined' && HISTORY_RECENT) ? HISTORY_RECENT.length : 0;
      const chipTxt = () => {
        const c = Array.from(document.querySelectorAll('#sigRow .chip.sig')).find(x => /连续净流入/.test(x.textContent || ''));
        return c ? (c.textContent || '').replace(/\\s+/g, ' ').trim() : '';
      };
      const chipBefore = chipTxt();
      const sel = document.getElementById('condSel');
      sel.value = 'flowIn';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      /* 等到**功能真的跑完**：存档到位 + 历史索引建得起来 + 信号索引已按新存档重算。
       * 只等 HISTORY_RECENT 不够 —— 赋值发生在脚本执行时，而重算在它的 onload 之后。 */
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        const hasPack = (typeof HISTORY_RECENT !== 'undefined' && HISTORY_RECENT && HISTORY_RECENT.length);
        if (hasPack && sigHistIndex().length > 0 && sigIdx && sigIdx.days && sigIdx.days.hist > 0) break;
        await new Promise(r => setTimeout(r, 150));
      }
      const after = (typeof HISTORY_RECENT !== 'undefined' && HISTORY_RECENT) ? HISTORY_RECENT.length : 0;
      const bt = sigByType() || {};
      const out = { before: before, after: after, histDays: (sigIdx && sigIdx.days) ? sigIdx.days.hist : 0,
        complete: (sigIdx && sigIdx.days) ? sigIdx.days.complete : 0,
        n: ((bt.flowIn || {}).items || []).length, chipBefore: chipBefore, chipAfter: chipTxt(),
        rows: document.querySelectorAll('#tbody tr.stock[data-code]').length, selVal: sel.value };
      sel.value = 'off';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return JSON.stringify(out);
    })()`);
    const d = JSON.parse(r);
    chk("★ 选中「连续净流入」会自动把多日快照包拉下来（不必先去点「📊 多日对比」）",
      d.after > 0 && d.after >= d.before, "history_recent：" + d.before + " → " + d.after + " 天");
    /* 这一条是本次修的核心：`sigHistIndex()` 曾因全局名写成 HistoryCore（导出名是 HistCore）
     * 永远返回 []，于是"存档加载成功、天数统计却是 0、两类资金流恒为 0 只"。 */
    chk("★ 存档到位后历史索引真的建得起来、信号索引重算：天数统计与芯片计数同步更新",
      d.histDays > 0 && d.histDays <= d.after && d.complete > 0 && d.chipAfter.indexOf("连续净流入 " + d.n) >= 0,
      "存档 " + d.histDays + " 天（完整截面 " + d.complete + "）｜芯片 " + JSON.stringify(d.chipBefore) +
      " → " + JSON.stringify(d.chipAfter) + " ｜该类 " + d.n + " 只");
    chk("★ 加载期间/加载后表格都不报错，选中态与行数自洽（可回到不筛选）",
      d.selVal === 'flowIn' && d.rows >= 0, d.rows + " 行 ｜ 选中=" + d.selVal);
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

  /* ---- 7. 委托层（P2 #9）：data-arg 结构化 + 键盘路径 data-key ---- */
  {
    const r = await ev(`(() => {
      /* ① data-arg 必须是**结构化**参数：委托层解析失败会把整串当成一个字符串参数（静默错参）。
            历史上 19 处写成字面量单引号（\`data-arg="['600000']"\`）⇒ 点股票名打开空图表。 */
      const bad = Array.from(document.querySelectorAll('[data-act]')).filter(el => {
        const raw = el.getAttribute('data-arg');
        if (raw == null || raw === '') return false;
        try { return !Array.isArray(JSON.parse(raw)); } catch (e) { return true; }
      }).map(el => el.getAttribute('data-act') + ' → ' + el.getAttribute('data-arg'));
      const nAct = document.querySelectorAll('[data-act]').length;
      /* ② 键盘路径端到端：注入探针 + 带 data-key 的元素，真派发 keydown（不碰业务函数，避免副作用） */
      window.__kargs = null; window.__kouter = 0;
      window.__kprobe = function () { window.__kargs = Array.prototype.slice.call(arguments); };
      window.__kouterFn = function () { window.__kouter++; };
      const holder = document.createElement('div');
      holder.setAttribute('data-act', '__kouterFn');
      const inp = document.createElement('input');
      inp.setAttribute('data-act', '__kprobe');
      inp.setAttribute('data-key', 'Enter');
      inp.setAttribute('data-arg', '["@value"]');
      inp.value = '300058';
      holder.appendChild(inp); document.body.appendChild(holder);
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const onEnter = { args: window.__kargs, outer: window.__kouter };
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      const onOther = { args: window.__kargs, outer: window.__kouter };
      holder.remove();
      return JSON.stringify({ nAct, badN: bad.length, bad: bad.slice(0, 3), onEnter, onOther });
    })()`);
    const d = JSON.parse(r);
    chk("页面上 " + d.nAct + " 个 data-act 的 data-arg 都能解析成 JSON 数组（结构化参数）",
      d.badN === 0, d.badN ? d.badN + " 处例如 " + d.bad[0] : "全部结构化");
    chk("键盘路径端到端：data-key=Enter 命中 ⇒ 处理函数收到 @value",
      !!(d.onEnter.args && d.onEnter.args[0] === "300058"), JSON.stringify(d.onEnter.args));
    chk("键盘路径不沿祖先链（祖先 data-act 不执行）", d.onEnter.outer === 0 && d.onOther.outer === 0);
    chk("非匹配键不触发（按 'a' 不执行）", !!(d.onOther.args && d.onOther.args[0] === "300058"));
  }

  /* ---- 9. 自选编辑：把「备选池」一键放出来（2026-09-26 用户要求「把备选池的股票都放出来」） ----
   *  表格范围 = `visibleStocks() = curPreset().stocks ∩ watch`，而 presets.js 里每个链有 20–40% 的条目
   *  是 `def:false`（备选池）⇒ 不把它们加进自选就永远看不见。这里真点一次「＋ 全部加入」，
   *  断言：行数 = 该链全部股票数、备选列清空、可一键退回默认（不留下一次性状态）。 */
  {
    await ev('setPreset("infra"); 1');
    await sleep(900);
    /* ★ 自动「放出来」：本套件用的是全新浏览器 profile（localStorage 空）⇒ 版本键 `dsh_watch_release`
     *   没设过，页面 load 时应当已经**自动**把 33 条链的备选池写进各自的自选。
     *   这里先量它（在手动 resetWatch 之前），证明"不用点任何按钮也看得见"。 */
    const auto = JSON.parse(await ev(`JSON.stringify({
      rows: document.querySelectorAll('#tbody tr.stock').length,
      released: String(LS.getItem('dsh_watch_release')),
      n: curPreset().stocks.length
    })`));
    chk("首次加载就自动把备选池放出来（不用点按钮）——版本键一次性", auto.released === "3" && auto.rows === auto.n,
      "自选版本键=" + auto.released + "，行数 " + auto.rows + "（该链全池 " + auto.n + "）");
    await ev("resetWatch(); 1");
    await sleep(400);
    const before = await ev("document.querySelectorAll('#tbody tr.stock').length");
    const meta = JSON.parse(await ev(`JSON.stringify({ n: curPreset().stocks.length, def: curPreset().stocks.filter(s => s.def).length, preset: state.preset })`));
    await ev("openModal('watchMask'); renderWatchModal(); 1");
    await sleep(300);
    const btn = JSON.parse(await ev(`(function () { var b = document.getElementById('watchAllBtn'); return JSON.stringify({ label: b ? b.textContent : null, disabled: b ? !!b.disabled : null }); })()`));
    await ev("document.getElementById('watchAllBtn').click(); 1");
    await sleep(600);
    const after = await ev("document.querySelectorAll('#tbody tr.stock').length");
    const detail = JSON.parse(await ev(`JSON.stringify({
      jin: /金螳螂/.test(document.getElementById('tbody').textContent),
      poolEmpty: /备选池为空|无匹配/.test(document.getElementById('wpool').textContent),
      wcnt: document.getElementById('wcnt').textContent,
      labelNow: document.getElementById('watchAllBtn').textContent
    })`));
    await ev("resetWatch(); 1");
    await sleep(400);
    const back = await ev("document.querySelectorAll('#tbody tr.stock').length");
    await ev("closeModal(); 1");
    chk("备选池默认**不在**表格里（只显示自选 = def 条目）", before === meta.def && meta.n > meta.def,
      "链 " + meta.preset + "：默认 " + before + " 行 / 全池 " + meta.n + " 只（备选 " + (meta.n - meta.def) + " 只）");
    chk("「＋ 全部加入」按钮写明还差几只（不是让人自己数）", btn.label === "＋ 全部加入 " + (meta.n - meta.def) + " 只" && btn.disabled === false, btn.label);
    chk("★ 点一次「＋ 全部加入」⇒ 备选池全部出现在表格里", after === meta.n && detail.jin === true,
      "行数 " + before + " → " + after + "（期望 " + meta.n + "）；含金螳螂=" + detail.jin + "；自选计数=" + detail.wcnt);
    chk("加入后备选列清空 + 按钮变「已全部加入」", detail.poolEmpty === true && detail.labelNow === "已全部加入", detail.labelNow);
    chk("「恢复默认」能一键退回（放出来这件事不留一次性状态）", back === meta.def, back + " 行（期望 " + meta.def + "）");
    /* 33 条链一起放：写的是各链自己的 `dsh_watch_<k>`（经 `LS` 包装 ⇒ 真实键 `dsh:<user>:dsh_watch_<k>`）。
     * ⚠ 必须用页面的 `LS.getItem` 读；直接读 localStorage 拿到 null（命名空间在 dashboard_boot.js 里）。 */
    const chains = JSON.parse(await ev(`(function () {
      watchAddAllChains();
      var ks = Object.keys(PRESETS), miss = [];
      ks.forEach(function (k) { try { var v = JSON.parse(LS.getItem('dsh_watch_' + k) || '[]'); if (v.length !== PRESETS[k].stocks.length) miss.push(k); } catch (e) { miss.push(k); } });
      return JSON.stringify({ chains: ks.length, miss: miss, rowsNow: document.querySelectorAll('#tbody tr.stock').length, cur: state.preset });
    })()`));
    chk("「🌐 全部链」把 33 条产业链的备选池都写进各自的自选（经 LS 命名空间）", chains.chains >= 30 && chains.miss.length === 0,
      chains.chains + " 条链，缺 " + chains.miss.length + " 条；当前链行数 " + chains.rowsNow);
    /* 收拾干净：当前链回默认、预设切回本套件的 PRESET。 */
    await ev("resetWatch(); 1");
    await ev('setPreset("' + PRESET + '"); 1');
    await sleep(600);
  }

  /* ---- 8. CSP 违规扫描（三个页面）★ P2 #9 收尾：内联 `<script>` 与内联 `on*` 都已清零，
   *  "能否把 CSP 从 Report-Only 收紧为强制"不再靠嘴说 —— 这里听浏览器控制台的 security 日志。
   *  判据：**当前策略下 0 条违规**（Report-Only 也会逐条上报；策略串与将来强制的完全同一份）。 */
  {
    await send("Log.enable", {}, sid);
    const PAGES = [
      ["桌面", "storage_dashboard.html", "#tbody tr.stock", "dashboard.css", 200],
      ["手机", "mobile.html", ".mcard, #tbl, .mchips", "mobile.css", 100],
      ["登录", "auth.html", "body", null, 0],   /* 已登录访问 /auth.html 会被服务端重定向到看板 ⇒ 样式表另测（见下） */
    ];
    const found = [];
    const cssBad = [];
    /* 期望规则数按页面给（登录页样式表本来就小：auth.css 38 条，
     * 用统一阈值会把"加载成功但规则少"误判成失败 —— 本轮实测踩过）。 */
    const cssOf = async (wantCss, minRules) => {
      const raw = await ev(`(() => {
        const links = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute('href'));
        const loaded = Array.from(document.styleSheets).filter(s => s.href && /\\.css(\\?|$)/.test(s.href))
          .map(s => ({ href: s.href.split('/').pop(), rules: (function () { try { return s.cssRules.length; } catch (e) { return -1; } })() }));
        return JSON.stringify({ links: links, loaded: loaded });
      })()`);
      const d = JSON.parse(raw);
      return d.loaded.some(x => x.href === wantCss && x.rules >= minRules);
    };
    for (const [label, file, anchor, wantCss, minRules] of PAGES) {
      const mark = securityLogs.length;
      await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/" + file }, sid);
      for (let i = 0; i < 40; i++) {
        await sleep(400);
        if (await ev("!!document.querySelector(" + JSON.stringify(anchor) + ")") === true) break;
      }
      await sleep(1200);
      securityLogs.slice(mark).forEach(en => {
        const t = (en.text || "") + " " + (en.url || "");
        if (/Content Security Policy|Refused to|violates the following/i.test(t)) found.push(label + "：" + (en.text || "").slice(0, 120));
      });
      /* ★ P2：`<style>` 已外链成 `public/css/*.css` —— 静态断言只能证明"页面引用了它"，证明不了
       * "浏览器真的解析到了"（404 / 没进 STATIC_ALLOW / 路径写错都会**静默无样式**）。这里读 `document.styleSheets`。 */
      if (wantCss && !(await cssOf(wantCss, minRules))) {
        const raw = await ev(`JSON.stringify(Array.from(document.styleSheets).filter(s => s.href && /\\.css(\\?|$)/.test(s.href)).map(s => s.href.split('/').pop()))`);
        cssBad.push(label + "：期望 " + wantCss + " 且规则 ≥" + minRules + "，实际 " + raw);
      }
    }
    /* 登录页要**匿名**才能拿到（带会话访问 /auth.html 会被重定向到看板）；最后一步，不必还原会话。 */
    await send("Network.deleteCookies", { name: cookie.split("=")[0], domain: "127.0.0.1", path: "/" }, sid);
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/login" }, sid);
    let authCssOk = false;
    for (let i = 0; i < 12 && !authCssOk; i++) { await sleep(400); authCssOk = await cssOf("auth.css", 20); }
    if (!authCssOk) cssBad.push("登录页（匿名 /login）：auth.css 未加载或规则数 <20");
    chk("三个页面在**当前 CSP 策略**下 0 条违规（收紧为强制的前置证据）", found.length === 0,
      found.length ? found.slice(0, 3).join(" ｜ ") : "桌面/手机/登录 各 " + securityLogs.length + " 条日志中无 security 违规");
    chk("三个页面的外链样式表都真的被浏览器解析（在 + 规则数达标，防「静默无样式」）", cssBad.length === 0,
      cssBad.length ? cssBad.join(" ｜ ") : "dashboard.css(≥200) / mobile.css(≥100) / auth.css(≥20) 各 1 张，全部达标");
    /* ★ 2026-10-04：控制台错误 / 破图（理由见 `_page_errs.js` 抬头与 roadmap §六百二十八）。 */
    const pageErrs = require("./_page_errs.js").browserErrors(securityLogs, PORT), brokenImgs = await ev("Array.from(document.images).filter(i => i.complete && i.naturalWidth === 0).length");
    chk("三个页面控制台**无 error 级消息**（脚本异常 / 资源 404 都算）、且无破图", pageErrs.length === 0 && !brokenImgs, (pageErrs.length ? pageErrs.slice(0, 3).join(" ｜ ") : ("0 条 error（共 " + securityLogs.length + " 条日志）") + (brokenImgs ? " ｜ 破图 " + brokenImgs : "")));
  }

  console.log("\n" + (fail === 0 ? "✓ 全部通过（" + pass + " 项）" : "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项"));
  ws.close(); chrome.kill();
  process.exit(fail ? 1 : 0);
})();
