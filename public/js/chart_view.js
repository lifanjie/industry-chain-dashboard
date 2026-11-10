/* =============================================================================
 * chart_view.js — 个股详情：分时资金流弹窗 + 业绩/事件块 + Canvas 绘图
 *                 （从 storage_dashboard.html 内联脚本拆出）
 *
 * 内容：
 *   状态   ：chartCode / chartTabMode / chartData、chartCache（60s TTL + 上限淘汰）、chartCacheSweep
 *   弹窗   ：openChart / closeModal / openModal / chartTab
 *   详情   ：renderFin（业绩快照）、eventRowsHtml（个股事件块）
 *   取数与绘图：loadChart（带缓存与重试）、renderChart、clearCanvas、drawChart（双轴面积+涨跌幅线）
 *
 * 依赖（都在**先加载**的文件里；经典 script 共享同一个顶层作用域）：
 *   ui_core.js   ：fmt / cls / esc
 *   market_data.js：fetchFFlowKline / fetchPxKline / buildPctMap / pxKeyOf / todayStr
 *   数据文件     ：FIN / H1 / EVENTS / PRESETS / DAILY_BARS
 *   内联段       ：state、allStocks()、trendInds()、chainNames()、eventBadges()
 *                  —— 都是**运行时**才用到，加载顺序不影响。
 *
 * ⚠️ 注意：`CHAIN_OF` / `chainNames` / `chainTip` / `chainBadge` / `eventBadges` **不在本文件**，
 *    它们被名称列（`eventBadges`）与链级功能直接调用，属于通用查询，留在 HTML。
 *    曾一度被一起拆进来，已搬回（见 roadmap 教训记录）。
 *
 * 登记点（见 deploy.md）：HTML <script src> → sw.js SHELL → server.js STATIC_ALLOW
 *   → pack_deploy.js FRONTEND → test_dashboard.js FRONTEND_JS（第 5 处最隐蔽）。
 * 拆完务必：node test_dashboard.js + node test_split_modules.js <端口>
 * ==========================================================================*/
"use strict";

/* ---- 图表状态（随图表代码一起放在本文件；经典 script 共享顶层作用域，内联段可读写）---- */
let chartCode = null, chartTabMode = "min", chartData = null;
/* 图表缓存：60s TTL + 读取时清理过期项 + 上限淘汰。
 * 原先只有"读的时候判断 ts"，条目永不删除 —— 每点开一只票就永久多留两份 fflow 数组。 */
const chartCache = {};
const CHART_CACHE_MAX = 40;
function chartCacheSweep() {
  const now = Date.now();
  Object.keys(chartCache).forEach(k => { if (now - chartCache[k].ts > 60000) delete chartCache[k]; });
  const keys = Object.keys(chartCache);
  if (keys.length > CHART_CACHE_MAX) {
    keys.sort((a, b) => chartCache[a].ts - chartCache[b].ts);
    keys.slice(0, keys.length - CHART_CACHE_MAX).forEach(k => delete chartCache[k]);
  }
}
/* ========== 个股详情弹窗 ==========
 * ★ 2026-10-05 用户拍板的三条（原话见 roadmap §六百四十八）：
 *   ① **默认展示业绩**（`DEFAULT_TAB = "fin"`）—— 打开就看得见数字，不用等网络；
 *   ② **分时/日线排到最后**，且**只在切到那一页时才发请求** —— 分时走东财分钟接口、**经常限流**，
 *      原先"打开弹窗就 loadChart"会让每次点开都先撞一次限流（失败还要自动重试 2 次，白等 9 秒）；
 *   ③ **筹码从业绩里拆出来**，单独一个「筹码」页（`cyqStats` 容器）—— 两份数据的来源/时钟完全不同
 *      （业绩=财报静态包；筹码=本地递推的日K+换手率），挤在一起时"业绩页"其实半屏是筹码。
 * ⚠ 四个页的**可见性只由 `chartTab()` 一处管**：canvas / chartStats / finStats / cyqStats 四件套。 */
const DEFAULT_TAB = "fin";
function openChart(code) {
  chartCode = code;
  chartHover = -1;
  const st = allStocks().find(s => s.code === code);
  document.getElementById("chartTitle").textContent = (st ? st.name : code) + "（" + code + "）";
  document.getElementById("chartMask").style.display = "flex";
  /* 默认走业绩页 ⇒ **不发任何网络请求**（原先这里直接 loadChart(false)，每点一只票就撞一次分时限流） */
  chartTab(DEFAULT_TAB);
}
function closeModal(ev) {
  if (ev && ev.target && ev.target.id) { document.getElementById(ev.target.id).style.display = "none"; return; }
  document.querySelectorAll(".modal-mask").forEach(m => m.style.display = "none");
}
function openModal(id) { document.getElementById(id).style.display = "flex"; }
/* 切页。**顺序即 DOM 顺序**：业绩 → 筹码 → 分时 → 近30日（分时/日线是"要联网的那两页"，排最后）。 */
function chartTab(mode) {
  const m = (mode === "min" || mode === "day" || mode === "cyq") ? mode : "fin";
  chartTabMode = m;
  chartHover = -1;
  /* 四个按钮的存在性各自判断：手机页只有三个（没有 tabDay 之外的差异由 mobile_app 自己那套管），
   * 这里写成"有就设"是为了让两个页面的同一函数不互相打架。 */
  [["tabFin", "fin"], ["tabCyq", "cyq"], ["tabMin", "min"], ["tabDay", "day"]].forEach(x => {
    const b = document.getElementById(x[0]);
    if (b) b.className = (m === x[1]) ? "tab active" : (b.className.indexOf("tab") >= 0 ? "tab" : "");
  });
  const cv = document.getElementById("chart");
  const fin = document.getElementById("finStats");
  const cyq = document.getElementById("cyqStats");
  const stats = document.getElementById("chartStats");
  const st = allStocks().find(s => s.code === chartCode);
  const nm = (st ? st.name : chartCode) + "（" + chartCode + "）";
  /* 先全关：四个容器只按 mode 开一个（少一处"忘了关"就两页叠在一起） */
  if (cv) cv.style.display = (m === "min" || m === "day") ? "block" : "none";
  if (fin) fin.style.display = (m === "fin") ? "block" : "none";
  if (cyq) cyq.style.display = (m === "cyq") ? "block" : "none";
  if (stats) stats.style.display = (m === "min" || m === "day") ? "block" : "none";
  if (m === "fin") {
    document.getElementById("chartTitle").textContent = nm + "· 业绩快照";
    if (stats) stats.innerHTML = "";                 /* 清掉上一次分时的"加载中…/限流"残留 */
    setChartInfo("口径：2025 年报 + 2026Q1/H1，金额单位亿元（本地静态包，不联网）");
    renderFin();
    return;
  }
  if (m === "cyq") {
    document.getElementById("chartTitle").textContent = nm + "· 筹码分布";
    if (stats) stats.innerHTML = "";
    /* 筹码块与业绩同一次数据来源（cyq_data.js 按需加载）⇒ 也不联网，加载完 cyqRepaint 会自己重画这一页 */
    renderCyqBlock();
    return;
  }
  document.getElementById("chartTitle").textContent = nm + "· 资金流曲线";
  loadChart(false);
}
/* 筹码页：只渲染筹码块（**唯一实现仍在 cyq_view.cyqDetailRows**，这里只做容器与空态） */
function renderCyqBlock() {
  const box = document.getElementById("cyqStats");
  if (!box) return;
  if (typeof cyqDetailRows !== "function") {
    box.innerHTML = '<div class="fempty">筹码视图未加载（cyq_view.js 不在页面上）</div>';
    return;
  }
  box.innerHTML = cyqDetailRows(chartCode);
}
/* 底部说明行。⚠ 本文件是**桌面专用**（mobile.html 不加载 chart_view.js，手机走 mobile_app.js 自己那套），
 *   所以这里只认桌面的 `#chartInfo` —— 曾经写成 `chartInfo || dInfo` 兜底，直接让静态守卫报
 *   "storage_dashboard.html 缺失 DOM id: dInfo"（桌面页没有那个 id）。 */
function setChartInfo(txt) {
  const el = document.getElementById("chartInfo");
  if (el) el.textContent = txt || "";
}
function renderFin() {
  const box = document.getElementById("finStats");
  const st = allStocks().find(s => s.code === chartCode);
  const f = FIN[chartCode];
  const name = st ? st.name : chartCode;
  document.getElementById("chartTitle").textContent = name + "（" + chartCode + "）· 业绩快照";
  setChartInfo("口径：2025 年报 + 2026Q1，金额单位亿元");
  if (!f) {
    /* ★ 2026-10-05：筹码**不再**塞进业绩页（用户点名"拆出来单独一个按钮"）⇒ 空态只说业绩这一件事，
     *   筹码由「筹码」页负责。以前这里塞了 cyqDetailRows，于是"业绩页"在没有业绩时反而显示筹码。 */
    box.innerHTML = '<div class="fempty">该股暂无业绩快照数据 —— 筹码分布请点上方「筹码」页</div>';
    return;
  }
  const row = (label, val, clsName) => `<div class="frow"><span>${label}</span><b class="${clsName || ""}">${val}</b></div>`;
  const y = v => v != null ? fmt(v, 2, true) + "%" : "—";
  /* 26H1 净利的口径标记：h1note 里「中报披露/业绩快报」是精确值，「预告/预亏」是中值（非精确）。
   * 桌面端此前只在 h1 缺失时才显示 h1note，导致 ~41 只预告股把中值当精确值看。 */
  const h1tag = n => {
    n = (n || "").trim();
    if (!n || n.indexOf("中报披露") === 0) return "";
    if (n.indexOf("业绩快报") === 0) return ' <span class="warnc">快报</span>';
    return ' <span class="warnc">预告中值</span>';
  };
  const g = QUAL && QUAL.grade ? QUAL.grade(f) : { grade: "Q", score: 0, flags: [] };
  // 趋势指标块（由日K计算）
  const sp = state.spark[chartCode] || null;
  const tr = trendInds(sp);
  let trendHtml = "";
  if (tr.trend) {
    const cl = tr.trend === "多" ? "up" : (tr.trend === "空" ? "down" : "flat");
    const ytdT = (sp && sp.firstClose > 0) ? (sp.closes[sp.closes.length - 1] / sp.firstClose - 1) * 100 : null;
    let diverT = null;
    if (ytdT != null && tr.chg20 != null) { if (ytdT < 0 && tr.chg20 > 2) diverT = "🔄 YTD 为负但 20 日转正：底部反转信号"; else if (ytdT > 5 && tr.chg20 < 0) diverT = "⚠️ YTD 仍正但 20 日转负：高位转弱信号"; }
    trendHtml = `<div class="fintbl" style="margin-bottom:10px;">` +
      row("5日涨幅", y(tr.chg5), tr.chg5 != null ? cls(tr.chg5) : "") +
      row("20日涨幅", y(tr.chg20), tr.chg20 != null ? cls(tr.chg20) : "") +
      row("YTD 年初至今", y(ytdT), ytdT != null ? cls(ytdT) : "") +
      row("RSI(14)", tr.rsi != null ? fmt(tr.rsi, 0) + (tr.rsi >= 70 ? "（超买）" : tr.rsi <= 30 ? "（超卖）" : "") : "—", tr.rsi >= 70 ? "up" : tr.rsi <= 30 ? "down" : "") +
      row("MA5 / MA20", tr.ma5 != null ? fmt(tr.ma5, 2) + " / " + fmt(tr.ma20, 2) : "—") +
      row("趋势判定", tr.trend === "多" ? "↑ 多头（MA5>MA20）" : tr.trend === "空" ? "↓ 空头（MA5<MA20）" : "震荡", cl) +
      (diverT ? row("背离提示", diverT, "warnc") : "") +
      `</div>`;
  } else if (sp) {
    trendHtml = `<div class="fintbl" style="margin-bottom:10px;"><div class="fnote">⏳ 趋势数据加载中（日K未就绪），稍后自动更新</div></div>`;
  }
  box.innerHTML = trendHtml +
    `<div class="fintbl">` +
    row("2025 营业收入", f.r25 != null ? fmt(f.r25, 1) + " 亿" : "—") +
    row("2025 归母净利", f.n25 != null ? fmt(f.n25, 2, true) + " 亿" : "—", f.n25 != null ? cls(f.n25) : "") +
    row("2026Q1 营业收入", f.rq1 != null ? fmt(f.rq1, 1) + " 亿" : "—") +
    row("2026Q1 归母净利", f.nq1 != null ? fmt(f.nq1, 2, true) + " 亿" : "—", f.nq1 != null ? cls(f.nq1) : "") +
    row("26Q1 净利同比", y(f.yq1), f.yq1 != null ? cls(f.yq1) : "") +
    row("26Q2 归母净利", (f.h1 != null && f.nq1 != null) ? fmt(f.h1 - f.nq1, 2, true) + " 亿" + h1tag(f.h1note) : (f.h1note ? "待 H1 数据（" + esc(f.h1note) + "）" : "—"), (f.h1 != null && f.nq1 != null) ? cls(f.h1 - f.nq1) : "") +
    row("2026H1 净利", (f.h1 != null ? fmt(f.h1, 2, true) + " 亿" : "—") + h1tag(f.h1note), f.h1 != null ? cls(f.h1) : "") +
    row("26H1 净利同比", y(f.h1yoy), f.h1yoy != null ? cls(f.h1yoy) : "") +
    row("26H1 毛利率 / ROE(25)", (f.gm != null ? fmt(f.gm, 1) + "%" : "—") + " / " + (f.roe != null ? fmt(f.roe, 1) + "%" : "—")) +
    row("中报公告日", f.nd ? esc(f.nd) : "—") +
    row("市值快照", f.mcap != null ? fmt(f.mcap, 0) + " 亿（" + esc(f.mcapDate || "") + "）" : "—") +
    row("质量评级", `<span class="gbadge g${g.grade}">${g.grade}</span> 评分 ${g.score}` + (g.flags.length ? " · " + g.flags.join("、") : "")) +
    row("所属产业链", chainNames(chartCode).length ? chainNames(chartCode).map((x, i) => (CHAIN_OF[chartCode][i] === state.preset ? "<b>" + esc(x) + "</b>" : esc(x))).join("、") + "（加粗=当前链）" : "—") +
    `<div class="fnote">💡 亮点/风险：${esc(f.note || "—")}</div>` +
    /* ★ 2026-10-05：筹码块**搬去「筹码」页**（`renderCyqBlock`），业绩页只留业绩 + 事件 */
    eventRowsHtml(chartCode) +
    `</div>`;
}
/* 个股事件块（嵌入个股详情「业绩」页） */
function eventRowsHtml(code) {
  if (typeof EVENTS === "undefined" || !EVENTS[code]) return "";
  const e = EVENTS[code], row = (label, val, clsName) => `<div class="frow"><span>${label}</span><b class="${clsName || ""}">${val}</b></div>`;
  let h = '<div class="fintbl" style="margin-top:10px;">';
  h += '<div class="fnote" style="background:transparent; border-bottom:1px solid var(--line); font-weight:600; color:var(--txt);">📅 事件与催化</div>';
  if (e.jj && e.jj.length) {
    h += e.jj.map(x => row("限售解禁 " + x.d,
      (x.mv != null ? (x.mv / 10000).toFixed(1) + " 亿" : "—") + "（占流通 " + (x.rt != null ? x.rt.toFixed(2) + "%" : "—") + "）" + (x.t ? " · " + esc(x.t) : ""), "warnc")).join("");
  }
  if (e.cb) {
    /* ★ 2026-10-05（用户点名「业绩的事件催化文字内容有重叠」）：`已披露 …` 行与上方业绩块的
     *   **「中报公告日」是同一件事**（实测 **972/974** 只票两处同日，如 300002 两处都是 2026-08-28）⇒ 同一面板里印两遍。
     *   这里只跳过**日期完全重复**的那一条；未完成的「预约披露」（未来事件）与日期不同的披露照旧 ⇒ 不重复也不丢信息。 */
    const nd = (typeof FIN !== "undefined" && FIN[code]) ? FIN[code].nd : null;
    h += e.cb.filter(x => !(x.done && nd && x.d === nd)).map(x => row((x.done ? "已披露 " : "预约披露 ") + (x.rd || "").slice(5),
      x.d + (x.done ? "（已完成）" : ""), x.done ? "" : "warnc")).join("");
  }
  if (e.yg && e.yg.length) {
    h += e.yg.map(x => row("业绩预告 " + x.d,
      esc(x.t || "") + "（" + (x.lo != null ? fmt(x.lo, 0, true) : "?") + "~" + (x.hi != null ? fmt(x.hi, 0, true) : "?") + "%）" + (x.rd ? " " + x.rd : ""),
      x.lo != null && x.lo > 0 ? "up" : (x.hi != null && x.hi < 0 ? "down" : ""))).join("");
  }
  if (e.rz) h += row("融资余额（" + e.rz.d + "）", (e.rz.ye != null ? e.rz.ye.toFixed(2) + " 亿" : "—") + " · 占流通 " + (e.rz.zb != null ? e.rz.zb.toFixed(2) + "%" : "—") + " · 当日买入 " + (e.rz.mre != null ? e.rz.mre.toFixed(2) + " 亿" : "—"));
  if (e.lh && e.lh.length) h += e.lh.map(x => row("龙虎榜 " + x.d, fmt(x.chg, 2, true) + "% · " + esc(x.exp || ""), x.chg > 0 ? "up" : "down")).join("");
  if (e.dy && e.dy.length) h += e.dy.map(x => row("机构调研 " + x.d, esc((x.obj || "—").slice(0, 30)))).join("");
  if (e.dz && e.dz.length) h += e.dz.map(x => row("大宗交易 " + x.d, (x.p != null ? x.p + " 元" : "—") + " · 溢价 " + (x.pm != null ? fmt(x.pm, 2) : "—") + "% · " + (x.amt != null ? x.amt.toFixed(2) + " 亿" : "—"), x.pm < 0 ? "down" : "up")).join("");
  h += "</div>";
  return h;
}

function clearCanvas() {
  const cv = document.getElementById("chart");
  if (!cv) return;
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, cv.width, cv.height);
}
async function loadChart(force, retries) {
  const info = document.getElementById("chartInfo");
  const stats = document.getElementById("chartStats");
  if (!chartCode) return;
  const klt = chartTabMode === "min" ? 1 : 101;
  const key = chartCode + "_" + klt;
  if (!force && chartCache[key] && Date.now() - chartCache[key].ts < 60000) {
    chartData = chartCache[key].data; renderChart(); return;
  }
  // 新加载：清掉上一只股票/上一标签页的残留曲线，避免失败时显示旧图
  chartHover = -1;
  chartData = null;
  clearCanvas();
  stats.textContent = "加载中…"; info.textContent = "";
  try {
    const [data, px] = await Promise.all([
      fetchFFlowKline(chartCode, klt),
      fetchPxKline(chartCode, klt).catch(() => null)
    ]);
    data.pctMap = buildPctMap(data, px, klt, chartTabMode === "min");
    chartCache[key] = { ts: Date.now(), data };
    chartCacheSweep();
    chartData = data; renderChart();
  } catch (e) {
    // 分时资金流失败：先自动重试 2 次（限流通常是临时的），再降级为当日快照
    if (klt === 1 && (retries || 0) < 2) {
      const n = (retries || 0) + 1;
      stats.innerHTML = "⚠ 分时资金流获取失败，" + (n === 1 ? "3 秒后" : "6 秒后") + "自动重试（第 " + n + "/2 次）…";
      info.textContent = "接口暂不可用（东财限流），将自动重试";
      setTimeout(() => loadChart(true, n), n === 1 ? 3000 : 6000);
      return;
    }
    if (klt === 1) {
      const q = state.map[chartCode] || {};
      if (q.f62 != null) {
        const main = q.f62 / 1e8;
        const pct = q.f184 != null ? q.f184 : null;
        stats.innerHTML = "⚠ 分时资金流暂不可用（东财接口限流）<br>当日快照：主力净流入 <b class=\"" + cls(main) + "\">" + fmt(main, 2, true) + " 亿</b>" +
          (pct != null ? "　·　主力占比 " + fmt(pct, 2, true) + "%" : "") +
          "　·　点击“↻ 刷新数据”重试";
      } else {
        stats.innerHTML = "⚠ 分时资金流数据获取失败：" + esc(e.message) + "（点击“↻ 刷新数据”重试）";
      }
      info.textContent = "";
    } else {
      stats.innerHTML = "⚠ 资金流数据获取失败：" + esc(e.message) + "（点击“↻ 刷新数据”重试）";
      info.textContent = "";
    }
  }
}
function renderChart() {
  const data = chartData;
  if (!data || !data.length) return;
  const last = data[data.length - 1];
  const isMin = chartTabMode === "min";
  const mainY = (v) => v / 1e8;
  const lastPct = data.pctMap ? data.pctMap.get(pxKeyOf(last.t, isMin)) : null;
  document.getElementById("chartStats").innerHTML =
    (isMin ? "盘中主力净流入累计" : "最近交易日主力净流入") + "：<b class=\"" + cls(last.main) + "\">" + fmt(mainY(last.main), 2, true) + " 亿</b>" +
    (lastPct != null ? "　·　涨跌幅 <b class=\"" + cls(lastPct) + "\">" + fmt(lastPct, 2, true) + "%</b>" : "") +
    "　·　" + (isMin ? "时间" : "日期") + " " + esc(last.t);
  document.getElementById("chartInfo").textContent = "共 " + data.length + " 个点" +
    (isMin ? "（分钟级，盘中实时）" : "（日线，近30个交易日）") +
    (data.pctMap ? "；琥珀色线 = 涨跌幅(%)" : "；涨跌幅线暂不可用");
  drawChart(data, isMin);
}

/* ========== Canvas 绘图 ========== */
let chartHover = -1;
function drawChart(data, isMin) {
  const cv = document.getElementById("chart");
  const W = 920, H = 340, padL = 66, padR = 66, padT = 16, padB = 30;
  const dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);
  /* 画布颜色随主题（浅色/深色）：读 :root 的 CSS 变量，避免图表在浅色主题下白字白底 */
  const cs = getComputedStyle(document.documentElement);
  const cLine = (cs.getPropertyValue("--line") || "#2a3240").trim();
  const cSub = (cs.getPropertyValue("--sub") || "#8b949e").trim();
  const cTxt = (cs.getPropertyValue("--txt") || "#e6edf3").trim();
  const cUp = (cs.getPropertyValue("--up") || "#f85149").trim();
  const cWarn = (cs.getPropertyValue("--warn") || "#d29922").trim();
  const cTipbg = (cs.getPropertyValue("--tipbg") || "rgba(13,17,23,0.94)").trim();
  const iw = W - padL - padR, ih = H - padT - padB;
  const n = data.length;
  const vals = data.map(d => d.main / 1e8);
  let mn = Math.min(0, ...vals), mx = Math.max(0, ...vals);
  if (mn === mx) { mn -= 0.5; mx += 0.5; }
  const span = (mx - mn) || 1;
  const yF = v => padT + (mx - v) / span * ih;
  const xF = i => padL + (n > 1 ? i / (n - 1) : 0) * iw;
  // 涨跌幅序列（双Y轴右轴）
  const pcts = data.pctMap ? data.map(d => { const v = data.pctMap.get(pxKeyOf(d.t, isMin)); return (v === undefined || v === null || isNaN(v)) ? null : v; }) : null;
  let pmin = 0, pmax = 0;
  if (pcts && pcts.some(v => v != null)) {
    const pv = pcts.filter(v => v != null);
    pmin = Math.min(0, ...pv); pmax = Math.max(0, ...pv);
    if (pmin === pmax) { pmin -= 1; pmax += 1; }
  }
  const pspan = (pmax - pmin) || 1;
  const yPct = v => padT + (pmax - v) / pspan * ih;
  ctx.strokeStyle = cLine; ctx.fillStyle = cSub; ctx.font = "11px sans-serif";
  // 左轴
  ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const v = mn + (mx - mn) * i / 4, yy = yF(v);
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(W - padR, yy); ctx.stroke();
    ctx.fillText(v.toFixed(1), padL - 6, yy);
  }
  // 右轴（涨跌幅%）
  if (pcts && pcts.some(v => v != null)) {
    ctx.fillStyle = cWarn; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    for (let i = 0; i <= 3; i++) {
      const v = pmin + (pmax - pmin) * i / 3;
      const yy = yPct(v);
      ctx.fillText((v > 0 ? "+" : "") + v.toFixed(1), W - padR + 6, yy);
    }
  }
  // 涨跌幅线（琥珀色，缺口处断线）
  if (pcts && pcts.some(v => v != null)) {
    ctx.strokeStyle = cWarn; ctx.lineWidth = 1.4;
    ctx.beginPath(); let started = false;
    for (let i = 0; i < n; i++) {
      const v = pcts[i];
      if (v == null) { started = false; continue; }
      if (!started) { ctx.moveTo(xF(i), yPct(v)); started = true; }
      else ctx.lineTo(xF(i), yPct(v));
    }
    ctx.stroke();
  }
  // 时间轴标签
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  const tickIdx = [0, Math.floor(n*0.25), Math.floor(n*0.5), Math.floor(n*0.75), n-1];
  tickIdx.forEach(i => ctx.fillText(isMin ? data[i].t.slice(11) : data[i].t.slice(5), xF(i), H - padB + 8));
  // 零线
  if (mn < 0 && mx > 0) {
    ctx.strokeStyle = cLine; ctx.setLineDash([4,4]);
    ctx.beginPath(); ctx.moveTo(padL, yF(0)); ctx.lineTo(W - padR, yF(0)); ctx.stroke();
    ctx.setLineDash([]);
  }
  // 主力净流入：正值红/负值绿 面积（过零处插值到零线，避免锯齿）
  const drawArea = (positive, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    let inRun = false;
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      const is = positive ? v >= 0 : v < 0;
      if (is && !inRun) {
        ctx.moveTo(xF(i), yF(0));
        ctx.lineTo(xF(i), yF(v));
        inRun = true;
      } else if (is && inRun) {
        ctx.lineTo(xF(i), yF(v));
      } else if (!is && inRun) {
        if (i > 0) {
          const v0 = vals[i - 1];
          const denom = v0 - v;
          if (denom !== 0) {
            const f = v0 / denom;
            if (f >= 0 && f <= 1) ctx.lineTo(xF(i - 1) + (xF(i) - xF(i - 1)) * f, yF(0));
          }
        }
        inRun = false;
      }
    }
    if (inRun) ctx.lineTo(xF(n - 1), yF(0));
    ctx.closePath();
    ctx.fill();
  };
  if (isMin) {
    drawArea(true, "rgba(248,81,73,0.32)");
    drawArea(false, "rgba(46,160,67,0.32)");
    // 主曲线
    ctx.strokeStyle = cUp; ctx.lineWidth = 1.6; ctx.beginPath();
    vals.forEach((v, i) => i ? ctx.lineTo(xF(i), yF(v)) : ctx.moveTo(xF(i), yF(v)));
    ctx.stroke();
  } else {
    // 日级：柱状
    const bw = Math.max(3, Math.min(14, iw / n * 0.6));
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      const y0 = yF(0), y1 = yF(v);
      ctx.fillStyle = v >= 0 ? "rgba(248,81,73,0.75)" : "rgba(46,160,67,0.75)";
      ctx.fillRect(xF(i) - bw/2, Math.min(y0, y1), bw, Math.abs(y1 - y0));
    }
  }
  // 图例
  ctx.font = "12px sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillStyle = cUp; ctx.fillText("■ 主力净流入(亿元)", padL + 8, padT + 12);
  if (pcts && pcts.some(v => v != null)) {
    ctx.strokeStyle = cWarn; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(padL + 8, padT + 28); ctx.lineTo(padL + 24, padT + 28); ctx.stroke();
    ctx.fillStyle = cWarn; ctx.fillText("涨跌幅(%)", padL + 28, padT + 28);
  }
  // hover 十字线
  if (chartHover >= 0 && chartHover < n) {
    const xx = xF(chartHover);
    ctx.strokeStyle = cSub;
    ctx.beginPath(); ctx.moveTo(xx, padT); ctx.lineTo(xx, H - padB); ctx.stroke();
    const k = data[chartHover], km = k.main / 1e8;
    const pv = pcts ? pcts[chartHover] : null;
    let txt = (isMin ? k.t.slice(11) : k.t) + "  主力 " + fmt(km, 2, true) + "亿";
    if (pv != null) txt += "  涨跌幅 " + fmt(pv, 2, true) + "%";
    ctx.font = "12px sans-serif";
    const tw = ctx.measureText(txt).width + 18;
    let bx = xx + 10; if (bx + tw > W - 6) bx = xx - tw - 10;
    const by = padT + 4;
    ctx.fillStyle = cTipbg; ctx.strokeStyle = cLine;
    ctx.beginPath(); ctx.rect(bx, by, tw, 24); ctx.fill(); ctx.stroke();
    ctx.fillStyle = cTxt; ctx.textAlign = "left";
    ctx.fillText(txt, bx + 9, by + 12);
  }
  cv.onmousemove = e => {
    const rect = cv.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width * W;
    let idx = Math.round((px - padL) / iw * (n - 1));
    if (idx >= 0 && idx < n && idx !== chartHover) { chartHover = idx; drawChart(data, isMin); }
  };
  cv.onmouseleave = () => { if (chartHover >= 0) { chartHover = -1; drawChart(data, isMin); } };
}
