#!/usr/bin/env node
/* =============================================================================
 * test_split_modules.js — 拆分文件（ui_core.js / positions.js / …）的**端到端加载检查**
 *
 * 为什么需要：静态语法检查只能证明"文件本身没写错"，证明不了
 *   · 文件是否真的被页面加载到（HTML <script src> 漏登记 → 函数 undefined）
 *   · 是否被服务器放行（STATIC_ALLOW 漏登记 → 404）
 *   · 加载顺序是否满足依赖（positions.js 依赖 ui_core.js 的 fmt/cls/esc）
 *   · 拆分后功能是否还活着（函数搬走了但调用点失效）
 * 这些都只有**真的打开页面**才能发现。
 *
 * 用法：node server.js 8010 & node test_split_modules.js 8010
 * ==========================================================================*/
"use strict";
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");
const fs = require("fs");

const PORT = parseInt(process.argv.find(a => /^\d+$/.test(a)) || "8010", 10);
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
const CDP_PORT = 8791;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const httpReq = (o, b) => new Promise((res, rej) => {
  const r = http.request(o, rr => { let s = ""; rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: s })); });
  r.on("error", rej); if (b) r.write(b); r.end();
});
const getJSON = u => new Promise((res, rej) => {
  http.get(u, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej);
});

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };

/* 从 HTML 里解析出实际的 <script src> 顺序（以此为准，而不是手写清单） */
const htmlSrc = fs.readFileSync(path.join(path.resolve(__dirname, ".."), "public", "storage_dashboard.html"), "utf8");
const SCRIPTS = [...htmlSrc.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const SPLIT = SCRIPTS.filter(f => /^(ui_core|positions|market_data|render_table|signals_view|signals_panel|chart_view|futures_view|picks_side_view|picks_view|cyq_view)\.js$/.test(f));

(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  const lb = JSON.stringify({ name: process.env.TEST_USER || "admin", pass: process.env.TEST_PASS || "admin123" });
  const lg = await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(lb) } }, lb);
  if (lg.code !== 200) { console.error("登录失败 " + lg.code); process.exit(2); }
  const cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];

  console.log("=== 拆分模块端到端检查（预设端口 " + PORT + "）===");
  console.log("  HTML 声明的拆分文件：" + (SPLIT.join(", ") || "（无）") + "\n");

  /* 1. 每个拆分文件都能被服务器取到（白名单登记） */
  for (const f of SPLIT) {
    const r = await httpReq({ host: "127.0.0.1", port: PORT, path: "/" + f, headers: { Cookie: cookie } });
    chk("可访问 /" + f + "（STATIC_ALLOW 已登记）", r.code === 200, "HTTP " + r.code + " / " + r.body.length + " 字节");
  }

  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(process.env.TEMP, "cdps" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/version`); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });
  const ev = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 260));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  const failed = [];
  await send("Network.enable", {}, sid);
  await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
  await sleep(1500);

  /* 2. 加载失败/解析异常（漏登记或依赖顺序错会在这里暴露） */
  const errs = await ev(`JSON.stringify(window.__loadErrors || [])`);
  let bad = [];
  try { bad = JSON.parse(errs); } catch (e) { }
  chk("拆分文件无加载错误（script error）", bad.length === 0, bad.join(" ｜ "));

  /* 3. ui_core 的符号可用 */
  for (const n of ["fmt", "cls", "esc", "marketData_tmp"]) {
    if (n === "marketData_tmp") continue;
    const ok = await ev(`typeof ${n} === "function"`);
    chk("ui_core 导出可用：" + n, ok === true);
  }
  /* 4c. market_data 的符号可用，并实调取数路径（真发一次请求，验证 fetchJson/EM_FIELDS 都通） */
  if (SPLIT.indexOf("market_data.js") >= 0) {
    for (const n of ["loadEastmoney", "loadTencent", "parseDiff", "sparksFromBars", "loadSparks", "fetchFFlowKline", "fetchPxKline"]) {
      const ok = await ev(`typeof ${n} === "function"`);
      chk("market_data 导出可用：" + n, ok === true);
    }
    /* 真跑一次取行情（东财直连或 /api/ulist 兜底），确认拆分后链路仍然通 */
    const r = await ev(`(async () => {
      try {
        const m = await loadEastmoney();
        const keys = Object.keys(m || {});
        return JSON.stringify({ err: null, n: keys.length, sample: keys.slice(0, 3) });
      } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`);
    const d = JSON.parse(r);
    chk("实调 loadEastmoney() 取回行情", !d.err && d.n > 0, d.err || (d.n + " 只，例：" + d.sample.join(",")));
    /* 本地日线缓存路径（零请求）也要通 */
    const r2 = await ev(`(() => {
      try { const sp = sparksFromBars(); const n = Object.keys(sp || {}).length;
        return JSON.stringify({ err: null, n }); } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`);
    const d2 = JSON.parse(r2);
    chk("sparksFromBars() 从本地日线缓存产出走势", !d2.err && d2.n > 0, d2.err || (d2.n + " 只"));
  }
  /* 4e. chart_view 的符号可用，并实调打开图表（chartCache/openChart/drawChart 链路） */
  if (SPLIT.indexOf("chart_view.js") >= 0) {
    for (const n of ["openChart", "closeModal", "openModal", "chartTab", "renderFin", "loadChart", "renderChart", "drawChart", "clearCanvas", "chartCacheSweep", "eventRowsHtml"]) {
      const ok = await ev(`typeof ${n} === "function"`);
      chk("chart_view 导出可用：" + n, ok === true);
    }
    for (const n of ["chartCode", "chartTabMode", "chartData", "chartCache", "CHART_CACHE_MAX"]) {
      const t = await ev(`typeof ${n}`);
      chk("chart_view 状态存在：" + n, t !== "undefined", "typeof = " + t);
    }
    /* 实调：打开一只票的图表（会走 loadChart → fetchFFlowKline → drawChart）
     * 注意：这一条**不能**断言"一定取到数据"——东财资金流接口可能限流/502（实测本机就返回 502），
     * 那时正确行为是走重试与降级提示。所以两种情况都算通过：
     *   ① 取到数据：chartData 有内容、chartCache 有条目
     *   ② 未取到：stats 里出现明确的失败/重试提示（不是静默空白）
     * 真正要防的是"拆分后链路断了却悄无声息"。 */
    const r = await ev(`(async () => {
      try {
        const code = watch[0];
        openChart(code);
        const finLen = ((document.getElementById("finStats") || {}).innerHTML || "").length, stats0 = ((document.getElementById("chartStats") || {}).textContent || "").length;   /* 拍板后：打开即业绩页且零请求 ⇒ 应是 finLen>0 且 stats0=0 */
        chartTab("min");
        await new Promise(res => setTimeout(res, 4500));
        const cv = document.getElementById("chart");
        const st = document.getElementById("chartStats");
        const statsText = st ? (st.textContent || "") : "";
        return JSON.stringify({ err: null, code, finLen, stats0,
          maskShown: document.getElementById("chartMask").style.display,
          title: (document.getElementById("chartTitle").textContent || "").slice(0, 30),
          canvasW: cv ? cv.width : -1, canvasH: cv ? cv.height : -1,
          gotData: !!chartData, cacheKeys: Object.keys(chartCache).length,
          statsText: statsText.slice(0, 60) });
      } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`);
    const d = JSON.parse(r);
    chk("实调 openChart() 打开弹窗并设置标题", !d.err && d.maskShown === "flex" && !!d.title, d.err || d.title);
    chk("图表 Canvas 已初始化尺寸", d.canvasW > 0 && d.canvasH > 0, d.canvasW + "×" + d.canvasH);
    /* ★ 2026-10-07（第十二轮）：2026-10-05 拍板让 openChart **不再一打开就取数** ⇒ 旧断言按"打开就有数据或失败提示"建模型、本套件（**要服务、不在 `npm run check` 里**）一直红。现在分两段钉：打开时"业绩页有内容 + 零请求"、切到分时后才判"有数据 or 有明确提示"。 */
    chk("★ 打开即「业绩」页（有内容 + **零取数请求**）—— 分时/日线只在切过去时才请求",
      !d.err && d.finLen > 0 && d.stats0 === 0, "业绩页 " + d.finLen + " 字符 · 打开时 chartStats 长度 " + d.stats0);
    chk("图表取数链路可走通（切到分时后：取到数据，或给出明确失败/重试提示）",
      !d.err && (d.gotData || d.statsText.length > 0),
      d.gotData ? ("已取到数据，缓存键 " + d.cacheKeys) : ("接口不可用时的提示：" + d.statsText));
    /* chartTab 切到「近30日」「业绩」不应报错 */
    const r2 = await ev(`(() => {
      try { chartTab("day"); const t1 = document.getElementById("chartTitle").textContent;
        chartTab("fin"); const t2 = document.getElementById("chartTitle").textContent;
        const stats = (document.getElementById("finStats") || {}).innerHTML || "";
        return JSON.stringify({ err: null, t2, finLen: stats.length }); }
      catch (e) { return JSON.stringify({ err: e.message }); }
    })()`);
    const d2 = JSON.parse(r2);
    chk("chartTab 切换日线/业绩不报错", !d2.err, d2.err || d2.t2);
    chk("业绩页渲染出内容", (d2.finLen || 0) > 0, (d2.finLen || 0) + " 字符");
    await ev(`closeModal(); 1`);
    chk("closeModal() 可关闭弹窗", (await ev(`document.getElementById("chartMask").style.display`)) === "none");
  }
  /* 4f. render_table 的符号可用 + 实调渲染主干（这是全页最核心的模块） */
  if (SPLIT.indexOf("render_table.js") >= 0) {
    for (const n of ["trendInds", "buildRows", "cellHtml", "renderHead", "visibleCols", "renderTableFull",
      "segInnerFor", "render", "renderChips", "exportCSV", "applyUI", "setPreset", "tick",
      "evalAAlerts", "renderAAlerts", "renderAAlertModal", "aaPool"]) {
      const ok = await ev(`typeof ${n} === "function"`);
      chk("render_table 导出可用：" + n, ok === true);
    }
    /* 实调：渲染主干 + 分组聚合 + 导出。注意两个真实行为：
     *   · 表头是 `<thead><tr></tr>`（无 id），列数用第一个 tr 的 children 数
     *   · exportCSV() 走 Blob 下载、**没有返回值** → 通过桩掉 URL.createObjectURL 与 a.click()
     *     来验证它确实构造了 CSV 内容，而不是断言返回值（那会永远失败） */
    const r = await ev(`(() => {
      try {
        const rows = buildRows();
        const seg = rows.length ? segAgg(rows[0].st.seg) : null;
        /* ★ 2026-10-04：本项断言「渲染出**分组行**」，而分组只在 state.sort==="seg" 时才有
         *   （指标排序按设计**自动平铺** —— test_render_diff 有专门判据）。页面会从**持久化的 UI 状态**
         *   恢复排序（实测加载后 state.sort === "charD" ⇒ 分组行 0 ⇒ 本项**假失败**）。
         *   ⇒ 这里显式设成 seg，让本项只测「拆分模块渲染得出来」，不依赖用户上次选的排序。 */
        state.sort = "seg";
        render();
        const nRows = document.querySelectorAll("#tbody tr.stock").length;
        const nSeg = document.querySelectorAll("#tbody tr.seg").length;
        const theadTr = document.querySelector("#tbl thead tr");
        const headCols = theadTr ? theadTr.children.length : -1;
        /* 桩：捕获 CSV 内容 */
        let csvBlob = null, clicked = false;
        const origCreate = URL.createObjectURL;
        URL.createObjectURL = (b) => { csvBlob = b; return "blob:stub"; };
        const origClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () { clicked = true; };
        let csvErr = null;
        try { exportCSV(); } catch (e) { csvErr = e.message; }
        URL.createObjectURL = origCreate;
        HTMLAnchorElement.prototype.click = origClick;
        return JSON.stringify({ err: null,
          rows: rows.length, nRows, nSeg, headCols,
          segAvgChg: seg ? seg.avgChg : null,
          csvBlob: !!csvBlob, csvSize: csvBlob ? csvBlob.size : -1, csvClicked: clicked, csvErr,
          chips: document.querySelectorAll("#chips .chip").length,
          alertsText: (document.getElementById("aAlert")||{}).textContent ? "有" : "空" });
      } catch (e) { return JSON.stringify({ err: e.message + " @ " + (e.stack||"").split("\\n")[1] }); }
    })()`);
    const d = JSON.parse(r);
    chk("实调 render() 渲染出表格行与分组行", !d.err && d.nRows > 0 && d.nSeg > 0, d.err || (d.nRows + " 股票行 / " + d.nSeg + " 分组行"));
    chk("表头列数 > 0", d.headCols > 0, d.headCols + " 列");
    chk("segAgg() 可求值（分组平均涨幅）", d.segAvgChg !== null && d.segAvgChg !== undefined, String(d.segAvgChg));
    chk("renderChips() 渲染出链级 chips", d.chips > 0, d.chips + " 个");
    chk("exportCSV() 构造出 CSV 并触发下载（无返回值是设计如此）",
      !d.csvErr && d.csvBlob && d.csvSize > 0 && d.csvClicked, d.csvErr || (d.csvSize + " 字节，已触发下载=" + d.csvClicked));
    chk("renderAAlerts() 已执行（预警条有内容或为空但无异常）", !d.err, d.alertsText);
    /* 差量渲染相关（B 阶段）在拆分后仍可用 */
    const r2 = await ev(`(() => {
      try {
        const before = document.querySelectorAll("#tbody tr")[0];
        render();                                  /* 结构未变 → 应走差量路径 */
        const after = document.querySelectorAll("#tbody tr")[0];
        return JSON.stringify({ err: null, reused: before === after, struct: rowSig.struct.length > 0 });
      } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`);
    const d2 = JSON.parse(r2);
    chk("差量渲染在拆分后仍生效（行节点被复用）", !d2.err && d2.reused === true, d2.err || ("结构签名非空=" + d2.struct));
  }
  /* 4d. positions 的符号可用 + 能真的渲染持仓弹窗 */
  for (const n of ["loadPositions", "renderPosModal", "posSummary", "posAnalyzeAll"]) {
    const ok = await ev(`typeof ${n} === "function"`);
    chk("positions 导出可用：" + n, ok === true);
  }
  /* 4b. signals_view 的符号可用，并实调 renderSigBar / renderSignalModal */
  if (SPLIT.indexOf("signals_view.js") >= 0) {
    for (const n of ["sigSparkFor", "buildSignalIndex", "sigTypesOf", "sigTagHtml", "renderSigBar", "sigPass"]) {
      const ok = await ev(`typeof ${n} === "function"`);
      chk("signals_view 导出可用：" + n, ok === true);
    }
    const r = await ev(`(() => {
      try {
        /* renderSigBar 写的是 #sigBtn（工具栏计数徽章）与 #sigRow（类型筛选条），
           不是 #sigBar —— 不要凭印象猜 id。 */
        const btn0 = document.getElementById("sigBtn");
        const row0 = document.getElementById("sigRow");
        renderSigBar();
        const btn = document.getElementById("sigBtn");
        const row = document.getElementById("sigRow");
        renderSignalModal();
        const body = document.getElementById("sigBody");
        return JSON.stringify({ err: null,
          hasEls: !!btn0 && !!row0,
          btnText: btn ? (btn.textContent || "").trim().slice(0, 40) : null,
          rowLen: row ? (row.innerHTML || "").length : -1,
          bodyLen: body ? (body.innerHTML || "").length : -1,
          types: (typeof sigTypesOf === "function") ? sigTypesOf(watch[0]).length : -1 });
      } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`);
    const d = JSON.parse(r);
    chk("信号工具栏元素存在（#sigBtn / #sigRow）", d.hasEls === true);
    chk("实调 renderSigBar() 更新工具栏文案", !d.err && !!d.btnText, d.err || ("按钮文案「" + d.btnText + "」"));
    chk("实调 renderSignalModal() 产出内容", !d.err && d.bodyLen > 0, d.err || (d.bodyLen + " 字符"));
    chk("sigTypesOf() 对真实标的可求值", d.types >= 0, "返回 " + d.types + " 条");
  }
  {
    const r = await ev(`(() => {
      try {
        renderPosModal();
        const h = document.getElementById("posBody").innerHTML || "";
        return JSON.stringify({ len: h.length, hasView: h.indexOf("决策视图") >= 0 || h.indexOf("持仓") >= 0, err: null });
      } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`);
    const d = JSON.parse(r);
    chk("调用 renderPosModal() 不报错且产出内容", !d.err && d.len > 0, d.err || (d.len + " 字符"));
  }
  /* 4·B cyq_view（筹码分布）：导出可用 + 实调面板。
   * 数据包 cyq_data.js 是**懒加载**的（主表「获利盘%」列首次渲染时触发）→ 这里先等它到位，
   * 等不到就只验"不报错"，不把"数据没生成"变成假失败。 */
  {
    for (const n of ["cyqCell", "cyqDetailRows", "cyqHtml", "renderCyqModal", "openCyqM"]) {
      const ok = await ev(`typeof ${n} === "function"`);
      chk("cyq_view 导出可用：" + n, ok === true);
    }
    let waited = 0;
    while (await ev(`typeof CYQ === "undefined"`) === true && waited < 6000) { await sleep(500); waited += 500; }
    const haveData = await ev(`typeof CYQ === "object"`);
    const r = await ev(`(() => {
      try {
        const code = (document.querySelector("#tbody tr.stock .code") || {}).textContent || "";
        const html = renderCyqModal();
        const rows = document.querySelectorAll("#cyqBody table tbody tr").length;
        const detail = code ? cyqDetailRows(code) : "";
        return JSON.stringify({ err: null, code, len: (html || "").length, rows, detailLen: (detail || "").length,
          cell: code ? cyqCell(buildRows().find(x => x.st.code === code) || { st: { code: code } }) : "" });
      } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`);
    const d = JSON.parse(r);
    chk("实调 renderCyqModal() 不报错且产出内容", !d.err && d.len > 200, d.err || (d.len + " 字符"));
    if (haveData) {
      chk("筹码面板渲染出链级表（≥30 行 = 31 条产业链）", d.rows >= 30, d.rows + " 行");
      chk("个股详情筹码块产出内容（含标的 " + d.code + "）", d.detailLen > 300 && d.detailLen !== 0, d.detailLen + " 字符");
      chk("主表筹码单元格返回 td（不是空串）", /^<td/.test(d.cell || ""), (d.cell || "").slice(0, 40));
    } else {
      chk("筹码面板在无数据时也产出「生成命令」提示而不是空白", d.len > 200 && d.rows === 0, "未生成 cyq_data.js");
    }
  }
  /* 5. 页面主表仍能渲染（拆分别把主流程带坏） */
  {
    const n = await ev(`document.querySelectorAll("#tbody tr.stock").length`);
    chk("主表仍正常渲染出行", n > 0, n + " 行");
  }
  /* 6. 页面自身没有 script 加载失败（用 performance 资源项判断） */
  {
    /* 正则由 SPLIT 推导，不再手写第二份清单 —— 新增 futures_view 时就是因为这里
     * 还留着旧的硬编码清单，导致 SPLIT 有 7 个而匹配到 6 个、误报"未被请求"。 */
    const splitAlt = SPLIT.map(f => f.replace(/\.js$/, "")).join("|");
    const r = await ev(`JSON.stringify(performance.getEntriesByType("resource").filter(e => /\\/(${splitAlt})\\.js/.test(e.name)).map(e => ({ n: e.name.split("/").pop(), size: e.transferSize })))`);
    let list = [];
    try { list = JSON.parse(r); } catch (e) { }
    chk("拆分文件确实被浏览器请求过", list.length === SPLIT.length, list.map(x => x.n + "(" + x.size + "B)").join(", "));
  }

  console.log("\n" + (fail === 0 ? "✓ 全部通过（" + pass + " 项）" : "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项"));
  ws.close(); chrome.kill();
  process.exit(fail ? 1 : 0);
})();
