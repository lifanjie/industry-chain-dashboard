/* =============================================================================
 * render_table.js — 表格渲染与页面交互（从 storage_dashboard.html 内联脚本拆出）
 *
 * 内容：
 *   指标与取数 ：trendInds / sparkSvg / segAgg / allAgg / buildRows
 *   单元格与表头：finCells / cellHtml / renderHead / visibleCols
 *   列管理     ：COL_PRESETS / renderColModal / applyColPreset / setShowFin / toggleCol / resetCols
 *   状态栏文案 ：mktStatus / freshLineHtml
 *   A股预警系统：aaCfg / loadAACfg / saveAACfg / setAACfg / resetAACfg / askNotify / aaPool /
 *               AA_ORDER / evalAAlerts / aaNotified / aaMaybeNotify / renderAAlertModal / renderAAlerts
 *   渲染主干   ：renderTableFull / segInnerFor / render / renderChips  ← 含 B 阶段差量渲染
 *   自选编辑   ：renderWatchModal / toggleWatch / resetWatch
 *   导出与 UI  ：exportCSV / saveUI / applyUI / setPreset / setFilter / setFreq / tick / hiddenPaused
 *
 * ⚠️ 以下**仍留在 HTML**（被多个模块共用，不属于表格私有）：
 *   状态声明 state / watch / BASE_COLS / userColsCustom / MOBILE_COLS / timer / freq / refreshing /
 *   rowSig（差量渲染缓存）；排名辅助 riskGrade / riskScore / riskBadge；列持久化 loadCols / saveCols /
 *   defaultColsForViewport / isMobileView；字号与密度 applyFont / applyDensity；链辅助 chainNames 等。
 *
 * 依赖：ui_core.js（fmt/cls/esc）、alerts_core.js（AAlerts）、daily_bars.js（DAILY_BARS/BARS_META）、
 *       quality.js+fin_data.js（QUAL/FIN）、presets.js、positions.js（positions/loadPositions）、
 *       chart_view.js（openChart/openModal）、signals_view.js（sigPass/sigTagHtml）、market_data.js（loadSparks）。
 *       内联段提供 state/watch 等运行时状态。经典 script 共享顶层作用域。
 *
 * 登记点（见 deploy.md）：HTML <script src> → sw.js SHELL → server.js STATIC_ALLOW
 *   → pack_deploy.js FRONTEND → test_dashboard.js FRONTEND_JS（第 5 处最隐蔽）。
 * 拆完务必：node test_dashboard.js + node test_split_modules.js <端口>
 * ==========================================================================*/
"use strict";

/* ========== 渲染 ========== */
/* P2 #9：股票名点击"跳行情页"的具名收口（原内联写法
 * `onclick="event.stopPropagation();window.open('https://quote.eastmoney.com/…','_blank')"`）。
 * ⚠ 必须自己 `stopPropagation()`：外层的 `<tr data-act="openChart">` 也在委托链上，
 * 不截断就会"点名字既开行情页又开资金流弹窗"（内联时代靠 stopPropagation 拦住冒泡）。 */
function actOpenQuote(code, ev) {
  if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
  const c = String(code || "");
  window.open("https://quote.eastmoney.com/" + (c.startsWith("6") ? "sh" : "sz") + c + ".html", "_blank");
}

/* 趋势指标：由日K(前复权30日收盘)计算 5日/20日涨幅、RSI(14)、MA5/MA20 与多空判定 */
function trendInds(spark) {
  if (!spark || !Array.isArray(spark.closes) || spark.closes.length < 20) return { chg5: null, chg20: null, chg60: null, rsi: null, ma5: null, ma20: null, trend: null };
  const c = spark.closes, n = c.length;
  const avg = arr => arr.reduce((s, v) => s + v, 0) / arr.length;
  const chg5 = n >= 6 ? (c[n - 1] / c[n - 6] - 1) * 100 : null;
  const chg20 = n >= 21 ? (c[n - 1] / c[n - 21] - 1) * 100 : null;
  const chg60 = n >= 61 ? (c[n - 1] / c[n - 61] - 1) * 100 : null;
  let gain = 0, loss = 0;
  const per = Math.min(14, n - 1);
  for (let i = n - per; i < n; i++) { const d = c[i] - c[i - 1]; if (d > 0) gain += d; else loss -= d; }
  const rsi = (gain + loss) === 0 ? 50 : 100 - 100 / (1 + gain / loss);
  const ma5 = avg(c.slice(-5)), ma20 = avg(c.slice(-20));
  const trend = ma5 > ma20 ? "多" : (ma5 < ma20 ? "空" : "震荡");
  return { chg5, chg20, chg60, rsi, ma5, ma20, trend };
}
function buildRows() {
  const q = state.search.trim().toLowerCase();
  const rows = [];
  /* 除**信号条件**外全部过滤条件都通过的只数（空表诊断用：见 `signals_view.js` 的 `sigEmptyHint`） */
  let baseN = 0;
  visibleStocks().forEach(st => {
    if (state.filter !== "全部" && st.seg !== state.filter) return;
    if (q && !(st.name.toLowerCase().includes(q) || st.code.includes(q))) return;
    if (state.riskOnly && (riskGrade(st.code) === "A" || riskGrade(st.code) === "B" || riskGrade(st.code) === "Q")) return;
    if (state.trendOnly) {
      const _sp = state.spark[st.code] || null;
      const _tr = trendInds(_sp);
      if (_tr.trend !== "多") return;
    }
    if (state.posOnly && !(typeof positions !== "undefined" && positions.some(p => p.code === st.code))) return;
    const d = state.map[st.code] || {};
    const spark = state.spark[st.code] || null;
    // f25=年初至今涨跌幅(%)，直接为百分数值
    let ytd = d.f25 != null ? d.f25 : null;
    if (ytd == null && spark && spark.firstClose && d.f2 != null && spark.firstClose > 0) ytd = (d.f2 / spark.firstClose - 1) * 100;
    const tr = trendInds(spark);
    // 背离判定：YTD 与 20日涨幅方向背离 → 反转/转弱信号
    let diver = null;
    if (ytd != null && tr.chg20 != null) {
      if (ytd < 0 && tr.chg20 > 2) diver = "rev";      // YTD负但20日转正：底部反转
      else if (ytd > 5 && tr.chg20 < 0) diver = "weak"; // YTD强但20日转负：高位转弱
    }
    /* 业绩 + 质量评级：提前到量价信号之前 —— qsOf 的 up = 当日上涨 ∩ qMom，需要质量等级（letter） */
    const f = (typeof FIN !== "undefined" && FIN) ? FIN[st.code] : null;
    const g = (typeof QUAL !== "undefined" && QUAL && QUAL.grade) ? QUAL.grade(f) : null;
    // 量价信号：当日上涨 ∩ 质量动量（唯一实现 Signals.qsOf；grade 与 qMom 同源）
    const qs = (typeof Signals !== "undefined" && Signals.qsOf) ? Signals.qsOf(tr.chg20, d.f62, d.f3, g ? g.grade : null) : null;
    if (state.qsOnly && qs !== "up") return;
    /* ★ 信号筛选移到**所有其它条件之后**：先拿到"不受信号条件影响的基数" `baseN`，
     *   空表时才能说清是"这类信号今天全库没有"还是"当前产业链/搜索里没有"（`sigEmptyHint` 读它）。
     *   上面的量价/趋势判定都是廉价查找，先算不影响性能；行集合与移动前完全等价（全是 AND）。 */
    baseN++;
    if (!sigPass(st.code)) return;
    /* 筹码（cyq_view.js 懒加载 cyq_data.js；未加载/未生成时为 null，列显示 "—" 并触发加载） */
    const cq = (typeof cyqOf === "function") ? cyqOf(st.code) : null;
    /* 股性：主口径 s（K 线版），无则退回历史快照版 hs；供「股性 ↓/↑」排序用（与 cell 渲染同一口径） */
    const ch = (typeof CHARACTER !== "undefined" && CHARACTER) ? CHARACTER[st.code] : null;
    /* 业绩列排序：q2 = 26H1 − 26Q1 单季净利（f / g 已在量价信号前算好） */
    const q2 = (f && f.h1 != null && f.nq1 != null) ? (f.h1 - f.nq1) : null;
    const chg30 = (spark && Array.isArray(spark.closes) && spark.closes.length > 1) ? (spark.closes[spark.closes.length - 1] / spark.closes[0] - 1) * 100 : null;
    rows.push({
      st, d, spark,
      price: d.f2 ?? null, chg: d.f3 ?? null, chgAmt: d.f4 ?? null,
      chg5: tr.chg5, chg20: tr.chg20, chg60: tr.chg60, rsi: tr.rsi, trend: tr.trend, ma5: tr.ma5, ma20: tr.ma20, diver, qs,
      /* 趋势三分类 rank（多=2 / 震荡=1 / 空=0 / 无=-1）：sort_registry 的 trend 键用它排序 */
      trendRank: (tr.trend === "多" ? 2 : tr.trend === "震荡" ? 1 : tr.trend === "空" ? 0 : -1),
      open: d.f17 ?? null, high: d.f15 ?? null, low: d.f16 ?? null,
      amount: d.f6 != null ? d.f6 / 1e8 : null, turnover: d.f8 ?? null,
      pe: d.f9 ?? null, ytd, chg30,
      mainFlow: d.f62 != null ? d.f62 / 1e8 : null, mainPct: d.f184 ?? null,
      /* 资金流**口径**来源（不是行情来源）：/api/ulist 降级路径的 f62 来自新浪，
       * 与东财不可比。缺失 = 东财（正常路径），所以这里显式带上 d.flowSrc。 */
      flowSrc: d.flowSrc || null,
      mcap: d.f20 != null ? d.f20 / 1e8 : null,
      cyq: cq,
      cyqW: cq ? cq.w : null, cyqK: cq ? cq.k90 : null, cyqTW5: cq ? cq.tw5 : null,
      /* 形态：`cyqShape` 是**六分类字符串**（供筛选/排序），`cyqShapeR` 是峰形序（多=2/双=1/单=0，供排序比较） */
      cyqShape: cq && cq.shape ? (cq.shape + (cq.dense ? "_dense" : "_loose")) : null,
      cyqShapeR: cq && cq.shape ? (cq.shape === "multi" ? 2 : (cq.shape === "double" ? 1 : 0)) : null,
      cyqPk: cq && cq.pks ? cq.pks : null,
      charMain: ch ? (ch.s != null ? ch.s : ch.hs) : null, luYear: (ch && ch.lu244 != null) ? ch.lu244 : null,
      /* 量比（当日量 ÷ 前 5 日均量）：唯一实现在 `ui_core.js` 的 `volRatioOf`。⚠ 这里**不自己算**：
       *   全库量比由 `signals_view.js` 的 `storeVol`（随信号批次缓存）算一次，这里只查缓存；
       *   缓存还没建就**先催它建**（`sigByType` 按 epoch 缓存，重复调用不重算），避免"首屏量比全空"。
       *   ⚠ 与选股记分卡 ③量比同**公式**但**不同窗口样本**（这里的 `daily_bars` 只留 21 根量）⇒ 数值可能小幅不同。 */
      volRatio: (typeof sigVolRatio === "function" && sigVolRatio(st.code) == null && typeof sigByType === "function") ? (sigByType(), sigVolRatio(st.code)) : (typeof sigVolRatio === "function" ? sigVolRatio(st.code) : null),
      r25: f ? (f.r25 ?? null) : null, n25: f ? (f.n25 ?? null) : null,
      nq1: f ? (f.nq1 ?? null) : null, yq1: f ? (f.yq1 ?? null) : null,
      h1: f ? (f.h1 ?? null) : null, h1yoy: f ? (f.h1yoy ?? null) : null,
      q2, gm: f ? (f.gm ?? null) : null, roe: f ? (f.roe ?? null) : null,
      gradeScore: g ? g.score : null
    });
  });
  const k = state.sort;
  state.sigBaseN = baseN;
  /* ★ 2026-09-26：排序实现搬到 `sort_registry.js`（唯一定义），这里只调用 ——
   *   原先本文件有 `NUM` 键表 + 三个特殊分支，手机端另抄一份 `SORT_KEY`，
   *   两边字段名不同（mainFlow/amount vs flow/amt）且已经漂了。语义与改造前逐字等价
   *   （`_registry_equiv_check.js` 用 67 个键逐行序对拍过：含 null / quality / trend / risk / seg）。 */
  return SortReg.sortRows(rows, k, { platform: "desk", segOrder: curPreset().segOrder });
}


function sparkSvg(r) {
  const sp = r.spark;
  if (!sp || !Array.isArray(sp.closes) || sp.closes.length < 2) return '<span class="flat" style="font-size:calc(11px * var(--fs));">—</span>';
  const c = sp.closes;
  const up = c[c.length - 1] >= c[0];
  const col = up ? "#f85149" : "#2ea043";
  const w = 90, h = 26, pad = 2;
  const mn = Math.min(...c), mx = Math.max(...c), span = (mx - mn) || 1;
  const pts = c.map((v, i) => (pad + i / (c.length - 1) * (w - pad * 2)).toFixed(1) + "," + (pad + (mx - v) / span * (h - pad * 2)).toFixed(1)).join(" ");
  const chg30 = (c[c.length - 1] / c[0] - 1) * 100;
  const tr = trendInds(r.spark);
  const tip = "近30日涨跌 " + fmt(chg30, 1, true) + "%" + (tr.trend ? " · MA5/MA20 " + (tr.trend === "多" ? "多头" : tr.trend === "空" ? "空头" : "纠缠") : "");
  return `<svg width="${w}" height="${h}" style="vertical-align:middle;" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="${col}" stroke-width="1.5" points="${pts}"/></svg><span class="code" title="${tip}">${fmt(chg30, 1, true)}%</span>`;
}

function segAgg(seg) {
  let sum = 0, n = 0, flow = 0, upN = 0, dnN = 0;
  visibleStocks().forEach(st => {
    if (st.seg !== seg) return;
    const d = state.map[st.code] || {};
    const chg = d.f3;
    /* 只在**有行情**时计数：原先 n++ 无条件执行、sum 只在有值时累加，
     * 等于把"没拿到报价的标的"当成 0% 参与平均；而手机端是"没报价就排除"。
     * 同一板块两个页面显示不同平均涨幅（实测差 0.05pp），现在统一为排除。 */
    if (chg != null) { n++; sum += chg; if (chg > 0.0001) upN++; else if (chg < -0.0001) dnN++; }
    const mf = d.f62; if (mf != null) flow += mf / 1e8;
  });
  return { avgChg: n ? sum / n : 0, flow, upN, dnN };
}
function allAgg() {
  let sum = 0, n = 0, flow = 0, upN = 0, dnN = 0;
  visibleStocks().forEach(st => {
    const d = state.map[st.code] || {};
    const chg = d.f3;
    if (chg != null) { n++; sum += chg; if (chg > 0.0001) upN++; else if (chg < -0.0001) dnN++; }
    const mf = d.f62; if (mf != null) flow += mf / 1e8;
  });
  return { avgChg: n ? sum / n : 0, flow, upN, dnN };
}

function finCells(r) {
  const f = FIN[r.st.code];
  const g = QUAL && QUAL.grade ? QUAL.grade(f) : null;
  if (!f) return `<td class="fin flat" colspan="10">—</td>`;
  const q2 = (f.h1 != null && f.nq1 != null) ? f.h1 - f.nq1 : null;
  const q2tip = q2 != null
    ? ("26Q2 = H1(" + (f.h1note || "") + ") - Q1(" + fmt(f.nq1, 2) + ") = " + fmt(q2, 2) + " 亿")
    : (f.h1note ? "H1 数据：" + f.h1note + "（缺 Q1 无法算 Q2）" : "暂无 26H1 数据（中报未披露或无预告）");
  const roeTip = "加权ROE：2025年报 " + (f.roe != null ? f.roe + "%" : "—") + " / 26H1 " + (f.roeH1 != null ? f.roeH1 + "%" : "—") +
    (f.grH1 != null ? "\\n26H1 营收同比 " + fmt(f.grH1, 1, true) + "%" : "") +
    (f.nd ? "\\n中报公告日 " + f.nd : "");
  const gTip = "质量评级 " + g.grade + "（评分 " + g.score + "）" + (g.flags.length ? "：" + g.flags.join("、") : "");
  const gCell = `<td class="fin"><span class="gbadge g${g.grade}" title="${esc(gTip)}">${g.grade}</span></td>`;
  return `<td class="fin num">${f.r25 != null ? fmt(f.r25, 1) : "—"}</td>` +
         `<td class="fin ${f.n25 != null ? cls(f.n25) : "flat"}">${f.n25 != null ? fmt(f.n25, 2, true) : "—"}</td>` +
         `<td class="fin ${f.nq1 != null ? cls(f.nq1) : "flat"}">${f.nq1 != null ? fmt(f.nq1, 2, true) : "—"}</td>` +
         `<td class="fin ${f.yq1 != null ? cls(f.yq1) : "flat"}">${f.yq1 != null ? fmt(f.yq1, 1, true) + "%" : "—"}</td>` +
         `<td class="fin ${f.h1 != null ? cls(f.h1) : "flat"}">${f.h1 != null ? fmt(f.h1, 2, true) : "—"}</td>` +
         `<td class="fin ${f.h1yoy != null ? cls(f.h1yoy) : "flat"}">${f.h1yoy != null ? fmt(f.h1yoy, 1, true) + "%" : "—"}</td>` +
         `<td class="fin ${q2 != null ? cls(q2) : "flat"}" title="${esc(q2tip)}">${q2 != null ? fmt(q2, 2, true) : "—"}</td>` +
         `<td class="fin num">${f.gm != null ? fmt(f.gm, 1) + "%" : "—"}</td>` +
         `<td class="fin num" title="${esc(roeTip)}">${f.roe != null ? fmt(f.roe, 1) : (f.roeH1 != null ? fmt(f.roeH1, 1) : "—")}</td>` +
         gCell;
}

function cellHtml(r, k) {
  /* em 的含义是"这一行的资金流数据是否可信"，应由**数据**决定而不是由数据源标签决定：
   * 本机代理 /api/ulist 的第二级兜底其实也带了 f62/f184（东财代理），却被标成 source=tencent，
   * 结果整列主力净流入显示"—"，而排序/预警仍在用这些值 —— 页面自相矛盾（审计发现）。 */
  const c = cls(r.chg), cf = cls(r.mainFlow), em = state.source === "eastmoney" || r.mainFlow != null;
  /* ★ 口径标记：这一行的资金流是哪来的（**四态**）：`sina`（新浪 netamount，尺度约 1.6 倍）·
   *   `ashareapi`（付费 main_net，差约 2%）· **无数据**（mainFlow 为空 —— 不编口径）· 其余即东财 f62。 */
  const sinaFlow = r.flowSrc === "sina", paidFlow = r.flowSrc === "ashareapi";
  const flowTip = "主力净流入（亿元）" + (r.mainFlow == null
    ? "　⚠ **本行没有资金流数据**（该票在降级/限流窗口里没抓到）—— 显示 — 是缺数据，不是 0"
    : r.flowSrc === "tencent" ? "　腾讯主力净流入，与东财不可比" : sinaFlow
      ? "　⚠ 本行来自**新浪**口径（腾讯降级路径），与东财口径不可比：同日 |主力占比| 中位 8.34% vs 5.23%"
      : paidFlow
        ? "　⚠ 本行来自**付费 A股数据 API**（新浪未覆盖、由付费源补），与东财口径差约 2%（实测 sh600667）"
        : "　口径：东方财富 f62");
  switch (k) {
    case "name": return `<td>${riskBadge(r.st.code)}${eventBadges(r.st.code)}${chainBadge(r.st.code)}${picksBadgeHtml(r.st.code)}${sideBadgeHtml(r.st.code)}${sigTagHtml(r.st.code)}<span class="name" title="${esc((r.st.note || "") + chainTip(r.st.code))}" data-act="actOpenQuote" data-arg="[&quot;${r.st.code}&quot;,&quot;@event&quot;]">${esc(r.st.name)}</span>${r.diver === "rev" ? '<span class="dbadge drev" title="YTD 为负但 20 日涨幅转正：底部反转信号">🔄反转</span>' : ""}${r.diver === "weak" ? '<span class="dbadge dweak" title="YTD 仍正但 20 日涨幅转负：高位转弱信号">⚠️转弱</span>' : ""}${r.qs === "up" ? '<span class="dbadge drev" title="20日涨幅>3% 且当日上涨 且主力净流入>0：量价齐升">📈量价齐升</span>' : ""}${r.qs === "div" ? '<span class="dbadge dweak" title="20日涨幅>5% 但当日下跌且主力净流出：资金背离，警惕趋势转折">⚠️资金背离</span>' : ""}<span class="code">${r.st.code}</span></td>`;
    case "price": return `<td class="${c}">${fmt(r.price)}</td>`;
    case "chg": return `<td class="${c}">${fmt(r.chg, 2, true)}%</td>`;
    case "chgAmt": return `<td class="${c}">${fmt(r.chgAmt, 2, true)}</td>`;
    case "chg5": return `<td class="${cls(r.chg5)}">${fmt(r.chg5, 1, true)}%</td>`;
    case "chg20": return `<td class="${cls(r.chg20)}">${fmt(r.chg20, 1, true)}%</td>`;
    case "rsi": return `<td class="${r.rsi != null && r.rsi >= 70 ? "up" : (r.rsi != null && r.rsi <= 30 ? "down" : "num")}" title="RSI(14)：>70 超买，<30 超卖">${fmt(r.rsi, 0)}</td>`;
    case "chg60": return `<td class="${cls(r.chg60)}">${fmt(r.chg60, 1, true)}%</td>`;
    case "trend": return `<td class="${r.trend === "多" ? "up" : (r.trend === "空" ? "down" : "flat")}" style="cursor:pointer;" title="MA5=${fmt(r.ma5, 2)} / MA20=${fmt(r.ma20, 2)}（点击查看 MA 走势）" data-act="openMATrend" data-arg="[&quot;${r.st.code}&quot;]">${r.trend ? (r.trend === "多" ? "↑多头" : r.trend === "空" ? "↓空头" : "震荡") : "—"}</td>`;
    case "open": return `<td class="num">${fmt(r.open)}</td>`;
    case "high": return `<td class="num">${fmt(r.high)}</td>`;
    case "low": return `<td class="num">${fmt(r.low)}</td>`;
    case "amount": return `<td class="num">${fmt(r.amount)}</td>`;
    case "turnover": return `<td class="num">${fmt(r.turnover)}%</td>`;
    case "character": {
      const ch = (typeof CHARACTER !== "undefined" && CHARACTER) ? CHARACTER[r.st.code] : null;
      if (!ch) return `<td class="num flat" title="暂无股性数据（运行 node character_fetch.js 从历史K线生成，或累积 ≥3 个交易日快照后由 character.js 生成）">—</td>`;
      const cMain = (ch.s != null) ? ch.s : ch.hs;   // 主口径；无K线数据时退回历史快照版
      if (cMain == null) return `<td class="num flat" title="暂无股性数据">—</td>`;
      const lvl = cMain >= 45 ? "up" : cMain >= 30 ? "num" : "flat";
      const hasWin = (ch.s30 != null || ch.s60 != null || ch.s120 != null);
      const winTxt = hasWin ? `\\n三窗口：30日 ${fmt(ch.s30, 1)} / 60日 ${fmt(ch.s60, 1)} / 120日 ${fmt(ch.s120, 1)}` : "";
      const wTxt = (ch.w != null && hasWin)
        ? `\\n稳定性 ${ch.w}/3：${ch.w === 3 ? "三窗口都活跃（弹性持续）" : ch.w === 2 ? "两窗口活跃" : ch.w === 1 ? "仅单一窗口活跃（可能是脉冲，谨慎）" : "各窗口均不活跃"}`
        : "";
      const ht = (ch.hs != null) ? `\\n历史快照版 ${ch.hs}（样本 ${ch.hd} 日，仅供盘中预览对照）` : "";
      const tip = `股性评分 ${cMain}（主口径 ${ch.days} 日${ch.s30 == null ? "，历史快照版" : ""}）` + winTxt + wTxt +
        `\\n波动σ ${ch.sigma}%\\n平均振幅 ${ch.amp}%` +
        (ch.to != null ? `\\n平均换手 ${ch.to}%` : "") +
        `\\n大涨(≥7%) ${ch.big} 次\\n涨停 ${ch.lu} 次\\n区间累计 ${ch.cum}%` + ht;
      const dot = hasWin ? (ch.w === 3 ? `<span style="color:#22a06b;font-size:calc(9px * var(--fs));vertical-align:super;" title="30/60/120 日三窗口都活跃（弹性持续）">●</span>`
        : ch.w === 2 ? `<span style="color:var(--sub);font-size:calc(9px * var(--fs));vertical-align:super;" title="两个窗口活跃">◐</span>`
        : ch.w === 1 ? `<span style="color:#e0813a;font-size:calc(9px * var(--fs));vertical-align:super;" title="仅单一窗口活跃，可能是一波脉冲（谨慎）">○</span>`
        : "") : "";
      return `<td class="${lvl}" title="${esc(tip)}">${fmt(cMain, 1)}${dot}</td>`;
    }
    case "luYear": return r.luYear == null
      ? `<td class="num flat" title="暂无「近一年涨停次数」（character_data.js 里的 lu244 由 character_fetch.js 生成；窗口不足 <244 交易日时为 —）">—</td>`
      : `<td class="${r.luYear >= 10 ? "up" : (r.luYear > 0 ? "num" : "flat")}" title="近一年（244 个交易日）收盘涨停 ${r.luYear} 次｜按该股涨跌停幅度判（创业板/科创板 20%、其余 10%）｜与选股记分卡第 5 项同一个判定函数">${r.luYear}</td>`;
    case "volRatio": return r.volRatio == null
      ? `<td class="num flat" title="量比取不到：要么日线缓存未加载/不足 6 根量，要么前 5 日均量样本 <3（新股/停牌缺口）">—</td>`
      : `<td class="${r.volRatio >= 2 ? "up" : (r.volRatio < 0.7 ? "flat" : "num")}" title="量比 = 当日成交量 ÷ 前 5 日均量（${r.volRatio >= 1.3 && r.volRatio <= 3.5 ? "温和放量区间" : (r.volRatio > 3.5 ? "放量偏猛" : (r.volRatio < 1 ? "缩量" : "中性"))}）。口径：daily_bars 尾部那根（若实时报价已是新的一根则用实时量）；与选股记分卡 ③量比同公式、窗口样本可能不同。描述性读数：单独用它选股实测 IC 为负，这里只做**你自己习惯**的排序输入。\n★ 个人习惯三项（排序键「个人习惯：量比+股性+近一年涨停 ↓」的输入）：量比 ${fmt(r.volRatio, 2)} · 股性 ${r.charMain == null ? "—" : fmt(r.charMain, 1)} · 近一年涨停 ${r.luYear == null ? "—" : r.luYear} 次\n合成 = 三项各自名次的百分位等权相加，当前 ${r.pickScore == null ? "—" : fmt(r.pickScore, 0) + "/100"}">${fmt(r.volRatio, 2)}</td>`;
    case "pe": return `<td class="num" title="市盈率 TTM（滚动 12 个月）。⚠ 不是动态市盈率：本列取自腾讯行情串 f[39]，与付费 A股数据 API 的 /v1/snapshot 逐只对拍 13/13 等于 pe_ttm；pe_dynamic 最大偏 2409% 且在个别股票上正负号相反，两者不可混用。来历见 src/server/snapshot_paid.js 抬头。">${fmt(r.pe, 1)}</td>`;
    case "cyq": return (typeof cyqCell === "function") ? cyqCell(r) : `<td class="num flat" title="筹码视图模块未加载（cyq_view.js）">—</td>`;
    case "cyqShape": return (typeof cyqShapeCell === "function") ? cyqShapeCell(r) : `<td class="flat" title="筹码视图模块未加载（cyq_view.js）">—</td>`;
    case "mainFlow": return `<td class="${cf}" title="${flowTip}">${em ? fmt(r.mainFlow, 2, true) + (r.flowSrc === "tencent" ? "<sup>腾</sup>" : sinaFlow ? '<sup style="color:var(--warn);cursor:help" title="新浪口径，与东财不可比">*</sup>' : paidFlow ? '<sup style="color:var(--warn);cursor:help" title="付费 A股数据 API 口径，与东财差约 2%">†</sup>' : "") : "—"}</td>`;
    case "mainPct": return `<td class="${cls(r.mainPct)}" title="主力占比 = 主力净额 ÷ 成交额 × 100（口径随该行资金流：东财 f184 / 新浪 netamount 不可横比）">${r.mainPct != null ? fmt(r.mainPct, 2, true) + "%" : "—"}</td>`;
    case "ytd": return `<td class="${cls(r.ytd)}">${fmt(r.ytd, 1, true)}%</td>`;
    case "spark": return `<td style="text-align:left;">${sparkSvg(r)}</td>`;
    case "mcap": return `<td class="num">${fmt(r.mcap)}</td>`;
    default: return "";
  }
}
/* 动态表头（列自定义用） */
function renderHead() {
  /* tabindex=0：表头是可排序控件，键盘用户必须能聚焦到它（Enter/Space 的接线在 dashboard_app.js 的 tbl keydown）。 */
  const ths = BASE_COLS.filter(c => state.cols[c.k]).map(c =>
    `<th data-k="${c.k}" tabindex="0" class="${c.trend ? "trendcol" : ""}${c.gstart ? " gstart" : ""}"${c.tip ? ` title="${esc(c.tip)}"` : ""}>${c.l}</th>`).join("");
  const fin = `<th class="fin gstart" tabindex="0" data-k="r25" title="2025 年报营业收入（亿元）">2025营收(亿)</th>` +
    `<th class="fin" tabindex="0" data-k="n25" title="2025 年报归母净利（亿元）">2025净利(亿)</th>` +
    `<th class="fin" tabindex="0" data-k="nq1" title="2026Q1 归母净利（亿元）">26Q1净利(亿)</th>` +
    `<th class="fin" tabindex="0" data-k="yq1" title="2026Q1 归母净利同比（%）">26Q1同比</th>` +
    `<th class="fin" tabindex="0" data-k="h1" title="2026H1 归母净利（亿元，中报披露值）">26H1净利(亿)</th>` +
    `<th class="fin" tabindex="0" data-k="h1yoy" title="2026H1 归母净利同比（%）">26H1同比</th>` +
    `<th class="fin" tabindex="0" data-k="q2" title="26Q2 单季净利 = 2026H1 − 26Q1">26Q2净利(亿)</th>` +
    `<th class="fin" tabindex="0" data-k="gm" title="2026H1 销售毛利率（%）">毛利率</th>` +
    `<th class="fin" tabindex="0" data-k="roe" title="加权 ROE（%）：2025 年报 / 2026H1">ROE</th>` +
    `<th class="fin" tabindex="0" data-k="quality" title="质量评级：A 优 / B 良好 / C 关注 / D 风险（考量亏损、中报同比、ROE、备注风险信号）">质量</th>`;
  document.getElementById("tbl").querySelector("thead tr").innerHTML = ths + fin;
}
function visibleCols() { return BASE_COLS.filter(c => state.cols[c.k]); }
/* 列自定义弹窗 */
function renderColModal() {
  document.getElementById("colList").innerHTML = BASE_COLS.map(c => {
    const on = state.cols[c.k] !== false;
    const lock = c.force ? ' disabled' : '';
    return `<label class="${on ? "" : "off"}${c.force ? " locked" : ""}"><input type="checkbox" data-k="${c.k}"${lock} ${on ? "checked" : ""} data-act="toggleCol" data-arg="[&quot;${c.k}&quot;,&quot;@checked&quot;]">${c.trend ? '<span class="tl">' + c.l + '</span>' : esc(c.l)}</label>`;
  }).join("");
  /* 一键列预设：按屏幕宽度快速取舍（宽屏全开，窄屏精简避免横向滚动） */
  const box = document.getElementById("colPresets");
  if (box) {
    const nOn = BASE_COLS.filter(c => state.cols[c.k] !== false).length;
    box.innerHTML = `<span class="aascope">一键预设：</span>` +
      `<button data-act="applyColPreset" data-arg="[&quot;full&quot;]" title="显示全部 ${BASE_COLS.length} 列（宽屏推荐）">全列 ${BASE_COLS.length}</button>` +
      `<button data-act="applyColPreset" data-arg="[&quot;std&quot;]" title="隐藏 涨跌额/今开/最高/最低/总市值 等次要列（1920px 推荐）">标准 ${BASE_COLS.length - COL_PRESETS.std.off.length}</button>` +
      `<button data-act="applyColPreset" data-arg="[&quot;slim&quot;]" title="只留决策相关列并收起业绩列（1440px 笔记本推荐：一屏可见全部、无需横向滚动）">精简 ${COL_PRESETS.slim.on.length}</button>` +
      `<span class="aascope">当前 ${nOn} 列</span>`;
  }
}
const COL_PRESETS = {
  /* §七百一十九：默认标准列 = 决策相关的 15 列；估值/日内高低/量比/筹码/市值等 10 列收进“全列”。 */
  std: { off: ["chgAmt", "open", "high", "low", "volRatio", "pe", "luYear", "cyq", "cyqShape", "mcap"] },
  slim: { on: ["name", "price", "chg", "chg5", "chg20", "chg60", "trend", "mainFlow", "character", "spark"] }
};
function applyColPreset(kind) {
  userColsCustom = true;
  if (kind === "full") BASE_COLS.forEach(c => { state.cols[c.k] = true; });
  else if (kind === "std") BASE_COLS.forEach(c => { state.cols[c.k] = COL_PRESETS.std.off.indexOf(c.k) < 0; });
  else if (kind === "slim") BASE_COLS.forEach(c => { state.cols[c.k] = COL_PRESETS.slim.on.indexOf(c.k) >= 0; });
  state.cols.name = true;
  setShowFin(kind !== "slim");   // 精简模式同时收起 10 列财务区 → 一屏内不再横向滚动
  saveCols();
  renderColModal();
  renderHead();
  render();
}
function setShowFin(on) {
  state.showFin = !!on;
  try { LS.setItem("dsh_showFin", on ? "1" : "0"); } catch(e){}
  const sf = document.getElementById("showFin"); if (sf) sf.checked = !!on;
}
function toggleCol(k, on) {
  userColsCustom = true;   // 用户主动改列 → 之后视口切换不再自动重置
  state.cols[k] = on;
  saveCols();
  renderHead();
  render();
}
function resetCols() {
  userColsCustom = true;
  BASE_COLS.forEach(c => state.cols[c.k] = true);
  saveCols();
  renderHead();
  renderColModal();
  render();
}

/* A股大盘交易时段状态灯（按北京时间） */
function mktStatus() {
  const now = new Date();
  let parts;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(now).map(p => [p.type, p.value]));
  } catch(e) {
    parts = { weekday: "", hour: String(now.getHours()), minute: String(now.getMinutes()) };
  }
  const h = parseInt(parts.hour, 10), m = parseInt(parts.minute, 10);
  const min = h * 60 + m, hm = h + ":" + String(m).padStart(2, "0");
  const wd = parts.weekday || "";
  /* ★ 休市（法定节假日/周末）：以服务端开市态为准（唯一判定 `trading_days.js`，经 /api/health 的 `session`
   *   下发）——本地只看星期会漏节假日，且"（周一 9:30 开盘）"在长假前的周末也是错的；拿不到才退回本地钟点。 */
  const se = state.session;
  if (se && (se.state === "holiday" || se.state === "weekend")) return { cls: "closed", txt: (se.state === "holiday" ? "休市（" + se.why + "）" : "周末休市") + " · " + hm + (se.nextOpen ? "（" + se.nextOpen.slice(5) + " 9:30 开市）" : "") };
  if (wd.includes("六") || wd.includes("日")) return { cls: "closed", txt: "周末休市 · " + hm + "（周一 9:30 开盘）" };
  if (min < 9 * 60 + 15) return { cls: "pre", txt: "未开盘 · " + hm };
  if (min < 9 * 60 + 25) return { cls: "pre", txt: "集合竞价 9:15–9:25 · " + hm };
  if (min < 9 * 60 + 30) return { cls: "pre", txt: "待开盘 9:25–9:30 · " + hm };
  if (min < 11 * 60 + 30) return { cls: "open", txt: "交易中（上午）· " + hm };
  if (min < 13 * 60) return { cls: "closed", txt: "午间休市 11:30–13:00 · " + hm };
  if (min < 15 * 60) return { cls: "open", txt: "交易中（下午）· " + hm };
  return { cls: "closed", txt: "已收盘 · " + hm };
}
function renderMkt() {   /* 徽章落 DOM：健康面拿到服务端开市态后要立刻重画一次（dashboard_app.renderHealth） */
  const mk = mktStatus(), md = document.getElementById("mktDot"), mt = document.getElementById("mktTxt");
  if (md) md.className = "dot " + mk.cls;
  if (mt) mt.textContent = "A股 " + mk.txt;
}


/* ==================== A股预警系统 ====================
 * 规则：涨跌幅 / 放量 / 主力资金异动 / MA20 突破跌破 / 涨跌停异动 / 持仓成本 ±% / 跌破止损位
 * 扫描范围：当前产业链自选（默认）/ 持仓 / 全库
 * 数据来源：实时行情（state.map）+ 本地日线缓存（DAILY_BARS，算均量与 MA20）+ 持仓（positions）
 * 通知：页面顶部预警条（点击跳个股）+ 可选浏览器通知（同一标的同一规则 30 分钟内去重） */
const AA_DEFAULT = (typeof AAlerts !== "undefined") ? AAlerts.DEFAULT : { on: true, scope: "watch", chgUp: 5, chgDown: 5, vol: 2.5, flow: 1, ma20: true, surge: true, cost: 5, stop: true, notify: false };
let aaCfg = loadAACfg();
function loadAACfg() { try { const v = JSON.parse(LS.getItem("dsh_aacfg") || "null"); return Object.assign({}, AA_DEFAULT, v || {}); } catch (e) { return Object.assign({}, AA_DEFAULT); } }
function saveAACfg() { try { LS.setItem("dsh_aacfg", JSON.stringify(aaCfg)); } catch (e) { } syncPush("aacfg"); }
function setAACfg(k, v) {
  if (k === "on" || k === "ma20" || k === "surge" || k === "stop" || k === "notify") aaCfg[k] = !!v;
  else if (k === "scope") aaCfg[k] = v;
  else { const n = parseFloat(v); aaCfg[k] = isNaN(n) ? 0 : n; }
  saveAACfg(); renderAAlerts();
}
function resetAACfg() { aaCfg = Object.assign({}, AA_DEFAULT); saveAACfg(); renderAAlertModal(); renderAAlerts(); }

/* ---------- 期货异动阈值（与 A股预警同一份配置：aaCfg.fut） ----------
 * 为什么并入 aacfg 而不是另开一份：aacfg 已经走 /api/sync 同步到服务端 memo.json，
 * 而 alerts_server.futCfg() 正是从 memo.accounts[*].aacfg.fut 读阈值。
 * 用同一个 key，就天然做到"界面上改的阈值 = 推送依据的阈值"，不需要另一条同步链路。
 * 手机上读的也是 dsh_aacfg，所以手机端能立刻看到同一套阈值。 */
function aaFutDefault() {
  return (typeof AAlerts !== "undefined" && AAlerts.FUT_DEFAULT)
    ? AAlerts.FUT_DEFAULT : { on: true, dir: "both", def: 2.5, pct: {} };
}
/* 有效配置 = 默认 ⊕ 用户覆盖（只存覆盖项，未改的品种不落冗余数据） */
function aaFut() {
  const d = aaFutDefault(), f = aaCfg.fut || {};
  const def = parseFloat(f.def);
  return {
    on: f.on !== undefined ? !!f.on : d.on,
    dir: f.dir || d.dir,
    def: (isFinite(def) && def > 0) ? def : d.def,
    pct: Object.assign({}, d.pct, f.pct || {})
  };
}
function aaFutSet(k, v) {
  aaCfg.fut = Object.assign({}, aaCfg.fut || {});
  if (k === "on") aaCfg.fut.on = !!v;
  else if (k === "dir") aaCfg.fut.dir = v;
  else { const n = parseFloat(v); aaCfg.fut.def = (isNaN(n) || n <= 0) ? aaFutDefault().def : n; }
  saveAACfg(); renderAAlertModal(); if (typeof futRender === "function") futRender();
}
function aaFutSetPct(code, v) {
  const n = parseFloat(v), def = aaFutDefault().pct[code];
  aaCfg.fut = Object.assign({}, aaCfg.fut || {});
  aaCfg.fut.pct = Object.assign({}, aaCfg.fut.pct || {});
  /* 留空或与默认相同 ⇒ 删掉覆盖项（保持配置精简，也便于"恢复默认"语义清晰） */
  if (isNaN(n) || n <= 0 || (def !== undefined && Math.abs(n - def) < 1e-9)) delete aaCfg.fut.pct[code];
  else aaCfg.fut.pct[code] = n;
  saveAACfg(); renderAAlertModal(); if (typeof futRender === "function") futRender();
}
function aaFutReset() {
  delete aaCfg.fut;
  saveAACfg(); renderAAlertModal(); if (typeof futRender === "function") futRender();
}
/* 可调品种 = 期货看板当前观察的 ∪ futures_data 默认清单（保证"看得见的都能调"） */
function aaFutList() {
  const out = [], seen = {};
  const push = (c, l) => { if (c && !seen[c]) { seen[c] = 1; out.push({ c: c, l: l || c }); } };
  if (typeof futWatch !== "undefined" && futWatch) futWatch.forEach(x => push(x.c, x.l));
  if (typeof FUT_DEFAULT !== "undefined" && FUT_DEFAULT) FUT_DEFAULT.forEach(x => push(x.c, x.l));
  /* 用户手工加过阈值、但不在上面两个清单里的代码（加了又移除观察的情况） */
  Object.keys((aaCfg.fut && aaCfg.fut.pct) || {}).forEach(c => push(c, c));
  return out;
}
function aaFutQuote(code) {
  try { if (typeof futQuote !== "undefined" && futQuote && futQuote[code]) return futQuote[code]; } catch (e) { }
  return null;
}
/* 当前阈值下会命中几项 —— 改阈值时立刻看到后果，不用等下一轮推送 */
function aaFutHitsNow() {
  try {
    if (typeof AAlerts === "undefined" || !AAlerts.evalFutures) return null;
    if (typeof futQuote === "undefined" || !futQuote) return null;
    const qs = Object.keys(futQuote).map(k => futQuote[k]);
    if (!qs.length) return null;
    return AAlerts.evalFutures(aaFut(), qs, (typeof FUT_MAP !== "undefined") ? FUT_MAP : null);
  } catch (e) { return null; }
}
function aaFutSectionHtml() {
  const f = aaFut(), list = aaFutList(), hits = aaFutHitsNow();
  const hit = {};
  (hits || []).forEach(x => { hit[x.code] = 1; });
  const fn = (typeof fmt === "function") ? fmt : (v, d) => String(v);
  const cl = (typeof cls === "function") ? cls : () => "";
  const rows = list.map(it => {
    const q = aaFutQuote(it.c);
    const thr = (typeof AAlerts !== "undefined" && AAlerts.futThreshold) ? AAlerts.futThreshold(f, it.c) : f.def;
    const defThr = aaFutDefault().pct[it.c];
    const pctTxt = (q && q.pct !== null && q.pct !== undefined)
      ? '<span class="aapct ' + cl(q.pct) + '">' + (q.pct >= 0 ? "+" : "") + fn(q.pct, 2) + "%</span>"
      : '<span class="aapct" style="color:var(--sub);">未加载</span>';
    const unit = (typeof futUnit === "function") ? futUnit(it.c) : "";
    return '<label class="aarow' + (hit[it.c] ? " aaHit" : "") + '">' +
      '<span class="aalab">' + esc(it.l) + (unit ? ' <span class="aatip">' + esc(unit) + "</span>" : "") + "</span>" +
      '<input type="number" step="0.1" min="0" value="' + thr + '" title="' + esc(it.c) +
      (defThr !== undefined ? "｜出厂默认 " + defThr + "%" : "｜出厂默认（未单列，取下方默认值）") +
      '" data-act="aaFutSetPct" data-arg="[&quot;' + it.c + '&quot;,&quot;@value&quot;]">"' +
      '<span class="aunit">%</span>' + pctTxt +
      (hit[it.c] ? '<span class="aaHitTag">⚡ 会推送</span>' : "") + "</label>";
  }).join("");
  return '<div class="aasec">期货异动阈值（外盘 / 国内商品夜盘）</div>' +
    '<label class="aarow"><input type="checkbox" ' + (f.on ? "checked" : "") + ' data-act="aaFutSet" data-arg="[&quot;on&quot;,&quot;@checked&quot;]"> <b>启用期货异动告警</b>' +
    '<span class="aatip">与 A股告警共用同一条推送链路（Web Push + Webhook），同一品种 30 分钟内只推一次</span></label>' +
    '<label class="aarow"><span class="aalab">推送方向</span><select data-act="aaFutSet" data-arg="[&quot;dir&quot;,&quot;@value&quot;]">' +
    [["both", "涨跌都推"], ["up", "只推上涨（找机会）"], ["down", "只推下跌（避险）"]].map(o =>
      '<option value="' + o[0] + '"' + (f.dir === o[0] ? " selected" : "") + ">" + o[1] + "</option>").join("") +
    '<span class="aatip">期货不受上面「只推风险类」限制：+4% 的原油对上游是利好、对下游是成本</span></select></label>' +
    '<label class="aarow"><span class="aalab">未单列品种默认</span>' +
    '<input type="number" step="0.5" min="0" value="' + f.def + '" data-act="aaFutSet" data-arg="[&quot;def&quot;,&quot;@value&quot;]">' +
    '<span class="aunit">%</span><span class="aatip">逐品种阈值见下表；留空或改回默认值即删除该覆盖项</span></label>' +
    (rows || '<div class="aatip">期货看板未加载观察列表 —— 打开一次期货面板（或刷新行情）后即可逐品种调整</div>') +
    '<div class="aafoot"><button data-act="aaFutReset" data-arg="[]">期货阈值恢复出厂</button>' +
    '<span class="aastat">' + (hits === null ? "期货行情未加载，无法预览命中"
      : ("按当前阈值会命中 <b>" + hits.length + "</b> 个品种" + (hits.length ? "：" + hits.slice(0, 4).map(x => esc(x.name)).join("、") + (hits.length > 4 ? " 等" : "") : ""))) +
    "</span></div>";
}
function askNotify() {
  if (typeof Notification === "undefined") { alert("当前浏览器不支持通知"); return; }
  Notification.requestPermission().then(p => {
    aaCfg.notify = (p === "granted");
    saveAACfg(); renderAAlertModal(); renderAAlerts();
    if (p !== "granted") alert("未授权浏览器通知（仍可在页面顶部看到预警条）");
  });
}

function aaPool() {
  if (aaCfg.scope === "all") return allStocks();
  // 范围=持仓：即使持仓为空也返回空池（不能回退到自选，否则界面显示"持仓"却在扫自选）
  if (aaCfg.scope === "pos") {
    return (typeof positions !== "undefined" ? positions : []).map(p => ({ code: p.code, name: p.name || p.code }));
  }
  return visibleStocks();
}
const AA_ORDER = (typeof AAlerts !== "undefined") ? AAlerts.ORDER : {};

function evalAAlerts() {
  if (typeof AAlerts === "undefined") return [];     // alerts_core.js 未加载时静默降级
  return AAlerts.eval({
    map: state.map,
    bars: (typeof DAILY_BARS !== "undefined") ? DAILY_BARS : null,
    meta: (typeof BARS_META !== "undefined") ? BARS_META : null,
    positions: (typeof positions !== "undefined") ? positions : [],
    cfg: aaCfg,
    today: todayStr(),
    pool: aaPool()
  });
}

let aaNotified = {};
try { aaNotified = JSON.parse(LS.getItem("dsh_aa_notified") || "{}") || {}; } catch (e) { aaNotified = {}; }
function aaMaybeNotify(list) {
  if (!aaCfg.notify || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const now = Date.now(), TTL = 30 * 60 * 1000;
  let changed = false;
  list.forEach(x => {
    const key = x.code + "|" + x.rule;
    if (aaNotified[key] && now - aaNotified[key] < TTL) return;
    aaNotified[key] = now; changed = true;
    try { new Notification("🔔 " + x.name + " " + x.msg, { tag: key }); } catch (e) { }
  });
  Object.keys(aaNotified).forEach(k => { if (now - aaNotified[k] > 86400000) delete aaNotified[k]; });
  if (changed) { try { LS.setItem("dsh_aa_notified", JSON.stringify(aaNotified)); } catch (e) { } }
}

/* ---------- 连榜新进告警阈值（与期货同一份配置：aaCfg.pick，同样走 /api/sync） ---------- */
function aaPickDefault() {
  return (typeof AAlerts !== "undefined" && AAlerts.PICK_DEFAULT) ? AAlerts.PICK_DEFAULT : { on: true, minDays: 3, onlyNew: true };
}
function aaPick() {
  const d = aaPickDefault(), p = aaCfg.pick || {};
  const n = parseInt(p.minDays, 10);
  return {
    on: p.on !== undefined ? !!p.on : d.on,
    minDays: (isFinite(n) && n > 0) ? n : d.minDays,
    onlyNew: p.onlyNew !== undefined ? !!p.onlyNew : d.onlyNew
  };
}
function aaPickSet(k, v) {
  aaCfg.pick = Object.assign({}, aaCfg.pick || {});
  if (k === "on" || k === "onlyNew") aaCfg.pick[k] = !!v;
  else { const n = parseInt(v, 10); aaCfg.pick.minDays = (isNaN(n) || n < 1) ? aaPickDefault().minDays : n; }
  saveAACfg(); renderAAlertModal();
}
function aaPickSectionHtml() {
  const p = aaPick();
  /* 用已加载的选股数据预览"会命中几只"，避免用户凭感觉定阈值。
   * ★ 拆榜后连榜有两条轨道：预览必须**分开报**（短线/中线各自达标几只）——
   *   否则用户以为阈值作用于一份名单，实际告警会从两榜各推一批。 */
  const T = (typeof pkData !== "undefined" && pkData && pkData.tracks) ? pkData.tracks : null;
  const one = (t) => {
    const cur = ((t && t.streak) || []).filter(x => x.isCurrent);
    return { n: cur.length, reach: cur.filter(x => x.streak >= p.minDays).length,
      top: cur.length ? Math.max.apply(null, cur.map(x => x.streak)) : 0 };
  };
  const s = T ? one(T.short) : null, m = T ? one(T.mid) : null;
  const stat = (!s) ? "选股数据未加载 —— 打开一次「📈 短线选股」或「🎯 中线选股」即可预览会命中几只"
    : ("按当前设置会命中 <b>" + (s.reach + m.reach) + "</b> 只（📈 短线 " + s.reach + "/" + s.n +
      " 只在榜，最长 " + s.top + " 天；🎯 中线 " + m.reach + "/" + m.n + " 只在榜，最长 " + m.top + " 天）");
  return '<div class="aasec">连榜新进告警（每日选股连续入选 · 短线 / 中线两榜分别计）</div>' +
    '<label class="aarow"><input type="checkbox" ' + (p.on ? "checked" : "") + ' data-act="aaPickSet" data-arg="[&quot;on&quot;,&quot;@checked&quot;]"> <b>连榜达标时推送</b>' +
    '<span class="aatip">默认关闭——「连榜越长越值得建仓」已实测否证，本告警只当"入选记录"提醒、不当买点；开启后与 A股告警共用推送链路，告警会标明是哪一榜</span></label>' +
    '<label class="aarow"><span class="aalab">连榜达到</span>' +
    '<input type="number" step="1" min="1" value="' + p.minDays + '" data-act="aaPickSet" data-arg="[&quot;minDays&quot;,&quot;@value&quot;]">' +
    '<span class="aunit">天</span></label>' +
    '<label class="aarow"><input type="checkbox" ' + (p.onlyNew ? "checked" : "") + ' data-act="aaPickSet" data-arg="[&quot;onlyNew&quot;,&quot;@checked&quot;]"> 只在「刚够线」那天推' +
    '<span class="aatip">勾掉＝每天提醒（靠 30 分钟去重兜底）</span></label>' +
    '<div class="aafoot"><span class="aastat">' + stat + "</span></div>";
}

function renderAAlertModal() {
  const box = document.getElementById("aaBody");
  if (!box) return;
  const chk = (k, label, tip) => `<label class="aarow"><input type="checkbox" ${aaCfg[k] ? "checked" : ""} data-act="setAACfg" data-arg="[&quot;${k}&quot;,&quot;@checked&quot;]"> ${label}<span class="aatip">${tip}</span></label>`;
  const num = (k, label, step, unit) => `<label class="aarow"><span class="aalab">${label}</span><input type="number" step="${step}" value="${aaCfg[k]}" data-act="setAACfg" data-arg="[&quot;${k}&quot;,&quot;@value&quot;]"><span class="aunit">${unit}</span></label>`;
  box.innerHTML =
    `<label class="aarow"><input type="checkbox" ${aaCfg.on ? "checked" : ""} data-act="setAACfg" data-arg="[&quot;on&quot;,&quot;@checked&quot;]"> <b>启用 A股预警</b></label>` +
    `<label class="aarow"><span class="aalab">扫描范围</span>
       <select data-act="setAACfg" data-arg="[&quot;scope&quot;,&quot;@value&quot;]">
         <option value="watch"${aaCfg.scope === "watch" ? " selected" : ""}>当前产业链自选</option>
         <option value="pos"${aaCfg.scope === "pos" ? " selected" : ""}>仅持仓</option>
         <option value="all"${aaCfg.scope === "all" ? " selected" : ""}>全库 792 只（条数多）</option>
       </select></label>` +
    `<div class="aasec">价格与资金</div>` +
    num("chgUp", "涨幅 ≥", 0.5, "%") + num("chgDown", "跌幅 ≥", 0.5, "%") +
    num("vol", "放量 ≥", 0.5, "倍均量") + num("flow", "主力净流入/流出 ≥", 0.5, "亿") +
    `<div class="aasec">技术形态</div>` + chk("ma20", "MA20 突破 / 跌破", "用本地日线缓存的 20 日均线判定") +
    chk("surge", "涨跌停异动", "当日涨跌幅绝对值 ≥ 9.5%") +
    `<div class="aasec">持仓风控（需先录入持仓）</div>` + num("cost", "盈亏 ≥ ±", 1, "%") + chk("stop", "跌破止损位", "现价 ≤ 持仓里设置的止损价") +
    /* 2026-11-13：这里只放**规则开关**；"哪几只已经跌破/接近止损"在持仓弹窗的「止损监控」tab 里看
     *（同一份规则，不在两处各算一遍）——此前改完阈值，没有任何入口能知道现状。 */
    `<div class="aarow"><span class="aalab">持仓止损监控</span><button data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openModal&quot;,[&quot;posMask&quot;]],[&quot;renderPosModal&quot;,[]]]">💼 打开持仓止损监控</button><span class="aatip">跌破/接近止损、距止损与「未设止损」都在那边</span></div>` +
    `<div class="aasec">通知</div>` +
    `<label class="aarow"><input type="checkbox" ${aaCfg.notify ? "checked" : ""} data-act="setAACfg" data-arg="[&quot;notify&quot;,&quot;@checked&quot;]"> 浏览器通知<span class="aatip">同一标的同一规则 30 分钟内只提醒一次</span></label>` +
    `<div class="aafoot"><button data-act="askNotify" data-arg="[]">申请通知权限</button><button data-act="resetAACfg" data-arg="[]">恢复默认</button>
       <span class="aastat" id="aaStat"></span></div>` +
    aaFutSectionHtml() +
    aaPickSectionHtml();
  const st = document.getElementById("aaStat");
  if (st) {
    const _l = evalAAlerts();
    const _g = (typeof AAlerts !== "undefined" && AAlerts.group) ? AAlerts.group(_l) : _l;
    const n = _g.length;
    st.textContent = "当前触发 " + n + " 只标的（" + _l.length + " 条信号）" + (typeof Notification !== "undefined" ? "｜通知权限：" + Notification.permission : "｜浏览器不支持通知");
  }
}


function renderAAlerts() {
  const box = document.getElementById("aAlert");
  if (!box) return;
  const list = evalAAlerts();
  /* 按股票聚合：同一只票只占一个位置，多条信号合并显示（避免"涨停 + 涨10%"这类重复观感） */
  const groups = (typeof AAlerts !== "undefined" && AAlerts.group)
    ? AAlerts.group(list)
    : list.map(x => ({ code: x.code, name: x.name, level: x.level, items: [{ rule: x.rule, msg: x.msg, level: x.level }] }));
  const btn = document.getElementById("aAlertBtn");
  if (btn) btn.innerHTML = "🔔 预警" + (groups.length ? " <b>" + groups.length + "</b>" : "");
  if (!groups.length) { box.style.display = "none"; box.innerHTML = ""; return; }
  const scopeTxt = aaCfg.scope === "all" ? "全库" : (aaCfg.scope === "pos" ? "持仓" : "当前自选");
  /* 同类限流：单一规则最多占 6 个位置，保证不同规则都能露头（全库扫描时"跌破MA20"可能几十只） */
  const perRule = {}, picked = [];
  const CAP = 6;
  groups.forEach(g => {
    const top = g.items[0].rule;
    if ((perRule[top] || 0) >= CAP) return;
    perRule[top] = (perRule[top] || 0) + 1;
    if (picked.length < 14) picked.push(g);
  });
  const items = picked.map(g => {
    const msgs = g.items.map(i => i.msg);
    const shown = msgs.slice(0, 3).join(" · ") + (msgs.length > 3 ? " +" + (msgs.length - 3) : "");
    const tip = g.name + "：" + g.items.map(i => (AAlerts.LABEL[i.rule] || i.rule) + " " + i.msg).join("；") + "（点击查看图表）";
    return `<span class="aitem ${g.level}" data-act="openChart" data-arg="[&quot;${g.code}&quot;]" title="${esc(tip)}">${esc(g.name)} <b>${esc(shown)}</b></span>`;
  }).join("");
  /* 规则分布概览（提示还有哪些类型、各多少只） */
  const ruleCnt = {};
  groups.forEach(g => g.items.forEach(i => { ruleCnt[i.rule] = (ruleCnt[i.rule] || 0) + 1; }));
  const distTxt = Object.keys(ruleCnt).sort((a, b) => ruleCnt[b] - ruleCnt[a])
    .map(r => (AAlerts.LABEL[r] || r) + " " + ruleCnt[r]).join(" · ");
  box.style.display = "";
  /* ★ 2026-12-01：改成原生 `<details>` 折叠（与手机端 `#aaBar` 同款）—— 展开条 115px 换来的是
   *   "每 15 秒重新评估一次"的同类信息；默认收起后首屏多出 ~75px。有 error 级时**默认展开**（别把警报藏起来）。 */
  const hasErr = groups.some(g => g.level === "error");
  box.innerHTML = `<details class="aabar"${hasErr ? " open" : ""}><summary>🔔 <b>${groups.length} 只标的预警</b><span class="aascope">（${scopeTxt}，共 ${list.length} 条信号）</span></summary>` +
    `<div class="aaitems">` + items +
    (groups.length > picked.length ? `<span class="aitem more" title="${esc(distTxt)}">…另 ${groups.length - picked.length} 只（同类限流，悬停看分布）</span>` : "") +
    `<button class="aaCfg" data-act="@open" data-arg="[&quot;aAlertMask&quot;,&quot;renderAAlertModal&quot;]">⚙ 预警设置</button></div></details>`;
  aaMaybeNotify(list);
}

/* 整表重建（首次渲染 / 结构变化 / 差量兜底都走这里）。
 * 同时把**行集合/行顺序/每行 HTML 签名**记进 rowSig，供后续差量比对使用。
 * ★ 2026-09-26：每行带 `data-code`、每个分组行带 `data-seg` —— 差量比对与重排都靠它，
 *   不再按下标（换排序后下标必然错位）。 */
function renderTableFull(tb, rows, vcols, span) {
  /* 分组标题行只在**行序确实按板块分组**时才画（`SortReg.rowsGrouped`）。
   * 指标排序（涨幅/资金/股性…）是全局排序，板块会互相穿插；若照旧"相邻不同就发一条"，
   * 一个板块会出现多次（实测 7 个板块 → 20 条标题行），而差量渲染按 `data-seg` 建索引只命中最后一条
   * ⇒ 用户看到的第一条永远不更新（聚合值停在旧值）。平铺时聚合值仍在顶部「板块芯片」里。 */
  const grouped = (typeof SortReg !== "undefined" && SortReg.rowsGrouped) ? SortReg.rowsGrouped(rows, { platform: "desk" }) : true;
  let html = "", lastSeg = null;
  const byCode = {}, segMap = {}, order = [];
  rows.forEach(r => {
    if (grouped && r.st.seg !== lastSeg) {
      const inner = segInnerFor(r.st.seg, span);
      html += `<tr class="seg" data-seg="${esc(r.st.seg)}">${inner}</tr>`;
      segMap[r.st.seg] = inner;
      lastSeg = r.st.seg;
    }
    const cells = vcols.map(c => cellHtml(r, c.k)).join("") + (state.showFin ? finCells(r) : "");
    html += `<tr class="stock" data-code="${esc(r.st.code)}" data-act="openChart" data-arg="[&quot;${esc(r.st.code)}&quot;]" title="点击查看分时资金流曲线">${cells}</tr>`;
    byCode[r.st.code] = cells;
    order.push(r.st.seg + "|" + r.st.code);
  });
  /* 空表要说清**为什么**空：信号条件生效时给三种原因的区分与下一步动作（`sigEmptyHint`）；
   * 没有信号条件时也不能只说「无匹配标的」—— 搜索词 / 段筛选 / 自选为空三种成因的下一步完全不同，
   * 而旧文案一律建议"去自选编辑里添加"，在搜索筛空时是**指错方向**（2026-11-07 实测：深链留下的
   * 搜索词把整条链筛成 0 行，页面却让人去加自选）。 */
  if (!rows.length) {
    const hint = (typeof sigEmptyHint === "function" ? sigEmptyHint() : "") || emptyReasonHtml();
    html = `<tr class="stock"><td colspan="${span}" style="text-align:center;color:var(--sub);padding:24px;line-height:1.9;">` +
      hint + "</td></tr>";
  }
  tb.innerHTML = html;
  rowSig.byCode = byCode;
  rowSig.segMap = segMap;
  rowSig.order = order.join(",");
  rowSig.struct = rowSig_signature(order, span, grouped);
  rowSig.lastSeg = lastSeg;
  rowSig.grouped = grouped;
}
/* 结构签名（行集合 + 列集合 + **是否分组**）：分组与否必须参与比较，
 * 否则"按板块排序 ↔ 按涨幅排序"之间行集合相同却结构不同，差量路径会既不重建也不加/去标题行。 */
function rowSig_signature(order, span, grouped) {
  return order.slice().sort().join(",") + "#" + span + "#" + (state.showFin ? 1 : 0) + "#" + (grouped ? 1 : 0);
}
/* 把既有 <tr> 按新顺序**最小移动**重排：已经在目标位置上的节点一个都不动。
 * 为什么不用 innerHTML 重建：那正是 P1⑤ 要消灭的代价（实测 6.7–15.2ms，且丢滚动/悬停/选中）。 */
function reorderRows(tb, rows, stockEl, segEl) {
  const want = [];
  let lastSeg = null;
  rows.forEach(r => {
    if (r.st.seg !== lastSeg) { want.push(segEl[r.st.seg]); lastSeg = r.st.seg; }
    want.push(stockEl[r.st.code]);
  });
  let cursor = tb.firstChild;
  want.forEach(el => {
    if (!el) return;                       /* 缺节点：调用方已确认行集合一致，这里只是防御 */
    if (el === cursor) { cursor = cursor.nextSibling; return; }
    tb.insertBefore(el, cursor);
  });
}
/* 分组行内容：与 render 内的 segInner 同义，但可在 render 之外调用（避免闭包耦合） */
function segInnerFor(seg, span) {
  const agg = segAgg(seg);
  return `<td colspan="${span}">${esc(seg)}　·　平均涨幅 <b class="${cls(agg.avgChg)}">${fmt(agg.avgChg)}%</b>` +
    (hasFlow(state.source) ? `　·　主力净流入合计 <b class="${cls(agg.flow)}">${fmt(agg.flow)}亿</b>` : "") +
    `　·　涨 ${agg.upN} / 跌 ${agg.dnN}</td>`;
}

function render() {
  const live = state.lastOk > 0 && Date.now() - state.lastOk < 90000;
  const dot = document.getElementById("liveDot");
  dot.className = "dot" + (live ? " live" : "");
  document.getElementById("liveTxt").textContent = state.source ? (live ? "实时" : "数据较旧") : "加载中…";
  const src = document.getElementById("srcBadge");
  /* ★ 四种状态都要有分支（此前只写两支 ⇒ 混合源 "eastmoney+tencent" 都不命中、徽章停在过期文案）。
   *   ⚠ 三种"降级"必须分开说：`state.source==="tencent"` 只来自 JSONP（真无资金流）；`/api/ulist` 的
   *   腾讯降级发生在外层 "eastmoney" **内部**，补进来的资金流**分两种**（新浪 `sina` / 付费 API `ashareapi`）
   *   ⇒ 由 `fm` 那几支按**实际只数**说明。混成一句就会写错。 */
  const fm = flowMixNote();
  /* 降级那一支按**实际是哪几种口径**分开报 —— 只说"新浪"会漏报付费补进来的那些（2026-10-08）。 */
  const fmText = (fm.ashareapi ? fm.ashareapi + " 只付费 API 口径" : "") + (fm.ashareapi && fm.sina ? " + " : "") + (fm.sina ? fm.sina + " 只新浪口径" : "");
  if (state.source === "eastmoney" && !fm.n) { src.textContent = "数据源：东方财富（行情+资金流）"; src.className = "badge ok"; }
  else if (state.source === "ashareapi") { src.textContent = "数据源：付费行情 + 东财资金流" + (fmText ? "（" + fmText + "）" : ""); src.className = "badge ok"; }
  else if (state.source === "academic-research") { src.textContent = "数据源：academic-research 统一数据服务 · 滚动 PE · 主力净额覆盖 " + Object.values(state.map || {}).filter(x => x && Number.isFinite(x.f62)).length + " 只"; src.className = "badge ok"; }
  else if (state.source === "snapshot") { src.textContent = "数据源：" + (state.snapLabel || "最近快照") + " · 实时更新中…"; src.className = "badge warn"; }
  else if (state.source === "eastmoney") { src.textContent = "数据源：东方财富 + 降级（" + fmText + "）"; src.className = "badge warn"; }
  else if (state.source === "eastmoney+tencent") { src.textContent = "数据源：东财为主 + 腾讯降级 " + (state.fallbackCount || 0) + " 只" + (fmText ? "（" + fmText + "）" : "（资金流口径混合）"); src.className = "badge warn"; }
  else if (state.source === "tencent") { src.textContent = "数据源：腾讯行情（无资金流数据）"; src.className = "badge warn"; }
  if (state.lastOk) document.getElementById("lastUpdate").textContent = new Date(state.lastOk).toLocaleTimeString("zh-CN", {hour12:false});
  // 大盘状态灯 + 数据新鲜度
  renderMkt();   // 大盘状态灯（休市态 = 服务端 session，见 mktStatus/renderMkt）
  const fl = document.getElementById("freshLine");
  if (fl) fl.innerHTML = freshLineHtml();
  document.getElementById("stockCount").textContent = visibleStocks().length;
  const pn = document.getElementById("presetName");
  if (pn) pn.textContent = curPreset().label;
  document.getElementById("tbl").classList.toggle("hidefin", !state.showFin);
  applyDensity();
  applyFont();       // 字号缩放（同步 A−/A+ 标签，保证 UI 与实际一致）
  renderChips();
  renderAAlerts();   // A股预警条（涨跌幅/放量/资金异动/MA20/持仓止损）
  renderPosChip();   // 持仓盈亏按钮角标
  renderSigBar();    // 今日信号（全库）：按钮计数 + 信号筛选项

  const rows = buildRows();
  renderMatchNote(rows);
  const tb = document.getElementById("tbody");
  const vcols = visibleCols();
  const span = vcols.length + (state.showFin ? 10 : 0);
  // 表格最小宽度按可见列数自适应（桌面保持 1420 下限，移动端精简列时收窄减少横向滚动）
  try { document.getElementById("tbl").style.minWidth = Math.max(Math.min(span * 92, 3600), 600) + "px"; } catch(e){}

  /* ---------- 差量渲染：只写内容变了的行 ----------
   * 背景：原先每次 refresh（默认 15s）都 tb.innerHTML = 整表，实测（真实数据）
   *   storage 预设 36 行/93KB → 中位 6.7ms；ai 预设 81 行+71 分组/211KB → 中位 15.2ms。
   *   代价不只是毫秒：整表重建会丢掉滚动位置、文本选中与悬停状态，刷新瞬间有跳变。
   * 收益（同一页面实测 DOM 写入）：10% 行变化时 10.7ms → 0.9ms（−92%）；
   *   全部行都变时反而略慢（−8%），所以必须带"变化过多就回退全量"的兜底。
   *
   * ★ 2026-09-26（P1⑤）：结构签名拆成「**行集合**」与「**行顺序**」两件事 ——
   * 换排序只改顺序、一个单元格内容都不变，而旧写法把顺序也算进结构签名
   * ⇒ 每次换排序都整表重建（还丢掉滚动/悬停/选中）。现在：
   * · 行集合变了（筛选 / 搜索 / 预设 / 列集合）→ 整表重建；
   * · **只有顺序变了** → 把既有 `<tr>` **最小移动重排**，内容再逐行比对；
   * 比对必须按 `data-code`（不是下标）—— 重排之后下标已经对不上了。 */
  const rowIds = rows.map(r => r.st.seg + "|" + r.st.code);
  const orderSig = rowIds.join(",");
  /* ⚠ 结构签名含「**是否分组**」（见 rowSig_signature 的注释）：按板块排序 ↔ 按涨幅排序行集合相同、
   * 但一个要画标题行一个不要，必须让签名不同才能触发整表重建。 */
  const grouped = (typeof SortReg !== "undefined" && SortReg.rowsGrouped) ? SortReg.rowsGrouped(rows, { platform: "desk" }) : true;
  const setSig = rowSig_signature(rowIds, span, grouped);
  const sameStructure = setSig === rowSig.struct && tb.children.length > 0 &&
    tb.querySelectorAll("tr.stock").length === rows.length;

  if (sameStructure) {
    /* 元素索引：一次扫描按 data-code / data-seg 建映射（不拼查询字符串，段名带引号也不会炸） */
    const stockEl = {}, segEl = {};
    Array.prototype.forEach.call(tb.children, el => {
      if (el.classList.contains("stock") && el.dataset.code) stockEl[el.dataset.code] = el;
      else if (el.classList.contains("seg") && el.dataset.seg) segEl[el.dataset.seg] = el;
    });
    /* 按 code / seg 算内容签名（**与下标无关**，重排后也能对上），并统计变化数 */
    const sigOf = {}, segSig = {};
    let changed = 0;
    for (const r of rows) {
      const cells = vcols.map(c => cellHtml(r, c.k)).join("") + (state.showFin ? finCells(r) : "");
      sigOf[r.st.code] = cells;
      if (rowSig.byCode[r.st.code] !== cells) changed++;
    }
    /* 标题行只在不分组时才没有 —— 平铺时 `segSig` 为空，别去更新不存在的行 */
    if (grouped) rows.forEach(r => { if (segSig[r.st.seg] == null) segSig[r.st.seg] = segInnerFor(r.st.seg, span); });
    Object.keys(segSig).forEach(s => { if (rowSig.segMap[s] !== segSig[s]) changed++; });
    /* 兜底：变化行占比过高时，逐行写比整表重建还慢（实测最坏 −8%），改走全量 */
    if (changed > rows.length * 0.5) {
      rowSig.struct = "";                              /* 让下一次也走全量，避免抖动 */
      renderTableFull(tb, rows, vcols, span);
    } else {
      /* 只有顺序变了 → 重排**既有节点**（最小移动），内容一个字节都不重写 */
      if (orderSig !== rowSig.order) reorderRows(tb, rows, stockEl, segEl);
      for (const r of rows) {
        const el = stockEl[r.st.code];
        if (el && rowSig.byCode[r.st.code] !== sigOf[r.st.code]) el.innerHTML = sigOf[r.st.code];
      }
      Object.keys(segSig).forEach(s => {
        const el = segEl[s];
        if (el && rowSig.segMap[s] !== segSig[s]) el.innerHTML = segSig[s];
      });
      rowSig.byCode = sigOf;
      rowSig.segMap = segSig;
      rowSig.order = orderSig;
      rowSig.struct = setSig;
    }
  } else {
    renderTableFull(tb, rows, vcols, span);
  }

  /* 排序可见（2026-09-26）：
   *   ① 表头列高亮 + `aria-sort`（读屏与键盘用户也能知道"现在按哪列排、升还是降"）；
   *   ② 工具栏「当前排序」文案 —— 由 `sort_registry.js` 的 labelOf() 给，**任何键都有反馈**。
   *   背景：`riskD`（质量/风险优先）这类**没有独立列**的排序此前**零反馈**（高亮表里查不到 → 什么都不加），
   *   选了之后界面上一句提示都没有。 */
  const ths = document.querySelectorAll("thead th");
  ths.forEach(th => {
    th.classList.remove("sorted", "asc", "desc");
    try { th.removeAttribute("aria-sort"); } catch (e) { /* 老浏览器忽略 */ }
  });
  const sortKey = state.sort || "seg";
  const sortCol = (typeof SortReg !== "undefined") ? SortReg.columnOf(sortKey) : null;
  if (sortCol && sortKey !== "seg") {
    const th = document.querySelector('thead th[data-k="' + sortCol + '"]');
    if (th) {
      const asc = /A$/.test(sortKey);
      th.classList.add("sorted");
      th.classList.add(asc ? "asc" : "desc");
      try { th.setAttribute("aria-sort", asc ? "ascending" : "descending"); } catch (e) { /* 同上 */ }
    }
  }
  const snEl = document.getElementById("sortNow");
  if (snEl) snEl.textContent = (typeof SortReg !== "undefined") ? ("排序：" + SortReg.labelOf(sortKey)) : "";
}


/* ★ 2026-10-09：段筛选的合法性判据在 `ui_core.js` 的 `filterOK`（两个前端脚本共享同一顶层作用域） */
function renderChips() {
  const segs = ["全部"].concat(curPreset().segOrder.filter(s => visibleStocks().some(x => x.seg === s)));
  /* ★ 2026-12-01：口径注释**只出现一次**（旧实现把 `fmc.note` 拼进**每枚**芯片 —— 5 枚 × 同一长句 ⇒
   *   `#chips` 275px / 3 行，把主表推到 y=806；而且那句里的 `**…**` 是 Markdown，页面上原样显示星号）。
   *   现在改成 chips 下方**一行图例**，芯片本身只留决策信息。 */
  const fmc = flowMixNote();
  const mixNote = fmc.n ? '<div class="chipnote">⚠ 其中 <b>' + fmc.n + '</b> 只资金流为<b>非东财</b>口径（' +
    (fmc.tencent ? "腾讯 " + fmc.tencent + (fmc.sina || fmc.ashareapi ? " · " : "") : "") + (fmc.sina ? "新浪 " + fmc.sina : "") + (fmc.sina && fmc.ashareapi ? " · " : "") + (fmc.ashareapi ? "付费 API " + fmc.ashareapi : "") +
    '）：与东财口径不可比，跨股票横比需谨慎</div>' : "";
  let html = "";
  segs.forEach(seg => {
    const agg = seg === "全部" ? allAgg() : segAgg(seg);
    const act = state.filter === seg ? "active" : "";
    /* ★ 2026-10-08（用户点名）：芯片上标出该环节在**供应链分层**里的位置（上/中/下游）。
     *   取数只有一份实现：`data/presets.js` 的 `tierOf(chain, seg)`；判不了（或该段刻意不分层，
     *   如券商各业务线）就**不标**——空着比编一个"中游"可信。 */
    const lv = (typeof tierOf === "function") ? tierOf(state.preset, seg) : null;
    html += `<div class="chip ${act}" tabindex="0" role="button" aria-pressed="${act ? "true" : "false"}" data-act="setFilter" data-arg="[&quot;${seg}&quot;]">
      <div class="t">${lv ? '<span class="tier tier-' + lv + '" title="供应链分层：' + TIER_LABEL[lv] + '（口径见 data/presets.js 的 SEG_TIER）">' + TIER_LABEL[lv] + '</span>' : ""}${esc(seg)}</div>
      <div class="v ${cls(agg.avgChg)}">${fmt(agg.avgChg)}%<small>　主力 <b>${hasFlow(state.source) ? fmt(agg.flow) + "亿" : "—"}</b></small></div>
      <div class="cnt">涨 ${agg.upN} / 跌 ${agg.dnN}</div>
    </div>`;
  });
  document.getElementById("chips").innerHTML = html + mixNote;
}

/* ========== 自选编辑 ========== */
function renderWatchModal() {
  const cur = visibleStocks();
  document.getElementById("wcnt").textContent = cur.length;
  const rb = document.getElementById("resetWatchBtn");
  if (rb) rb.textContent = "恢复默认 " + curPreset().stocks.filter(s => s.def).length + " 只";
  /* 「＋ 全部加入」把**备选池**（`presets.js` 里 def=false 的条目）也放出来：表格只显示自选
   * （`visibleStocks = preset.stocks ∩ watch`），备选池默认是隐藏的 —— 按钮上直接写还差几只。 */
  const ab = document.getElementById("watchAllBtn");
  if (ab) {
    const miss = curPreset().stocks.filter(s => !watch.includes(s.code)).length;
    ab.textContent = miss ? "＋ 全部加入 " + miss + " 只" : "已全部加入";
    ab.disabled = !miss;
  }
  let h = "";
  cur.forEach(s => {
    h += `<div class="witem"><span class="wname">${esc(s.name)}</span><span class="wcode">${s.code}</span><span class="wseg">${esc(s.seg)}</span><button class="wdel" data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;toggleWatch&quot;,[&quot;${s.code}&quot;]]]">移除</button></div>`;
  });
  document.getElementById("wlist").innerHTML = h || '<div class="wempty">暂无自选，从右侧添加</div>';
  const q = document.getElementById("wsearch").value.trim().toLowerCase();
  let p = "";
  curPreset().stocks.forEach(s => {
    if (watch.includes(s.code)) return;
    if (q && !(s.name.toLowerCase().includes(q) || s.code.includes(q))) return;
    p += `<div class="witem add" data-act="toggleWatch" data-arg="[&quot;${s.code}&quot;]"><span class="wname">${esc(s.name)}</span><span class="wcode">${s.code}</span><span class="wseg">${esc(s.seg)}</span><span class="wadd">＋ 添加</span><span class="wadd" data-act="aucAddFromDash" data-arg="[&quot;${s.code}&quot;]" title="加入竞价关注池" style="margin-left:4px;opacity:.7">🔔</span></div>`;
  });
  document.getElementById("wpool").innerHTML = p || '<div class="wempty">无匹配标的</div>';
}
function toggleWatch(code) {
  const i = watch.indexOf(code);
  if (i >= 0) watch.splice(i, 1); else watch.push(code);
  saveWatch(); renderWatchModal(); render(); loadSparks();
}
function resetWatch() {
  watch = curPreset().stocks.filter(s => s.def).map(s => s.code);
  saveWatch(); renderWatchModal(); render(); loadSparks();
}
/* 把**备选池**放出来（2026-09-26 用户要求「把备选池的股票都放出来」）：
 *   表格的范围是 `visibleStocks() = curPreset().stocks.filter(在 watch 里)`，
 *   而 presets.js 里每个产业链有 20–40% 的条目是 `def:false`（注释块写着"—— 备选池 ——"）
 *   ⇒ 不把它们加进自选，它们永远不会出现在表格里（数据早就全都有：实测 332/332 的备选池代码
 *   在 daily_bars(_long) / cyq_data / character_data / market_latest 里都有覆盖）。
 * 两个粒度：当前链（watchAddAll）与**全部链**一起（watchAddAllChains，条数按 PRESETS 现算）。
 * 两者都走同一份存储约定 `dsh_watch_<preset>`（localStorage + syncPush 同步到服务端），
 * 所以「恢复默认」逐链可退回，不留任何一次性状态。 */
function watchAddAll() {
  watch = curPreset().stocks.map(s => s.code);
  saveWatch(); renderWatchModal(); render(); loadSparks();
}
function watchAddAllChains() {
  const n = {};
  Object.keys(PRESETS).forEach(k => {
    const codes = PRESETS[k].stocks.map(s => s.code);
    n[k] = codes.length;
    try { LS.setItem("dsh_watch_" + k, JSON.stringify(codes)); } catch (e) { }
  });
  watch = loadWatch();                 /* 当前链从刚才写入的存储里重新读，避免两套口径 */
  saveWatch(); renderWatchModal(); render(); loadSparks();
  console.log("[watch] " + Object.keys(PRESETS).length + " 条产业链的备选池已全部加入自选：" +
    Object.keys(n).map(k => k + "=" + n[k]).join(" ") + "（共 " +
    Object.keys(PRESETS).reduce((s, k) => s + PRESETS[k].stocks.length, 0) + " 条）");
}

/* 一次性「放出来」：用户要求（2026-09-26）备选池也要在看板上可见，而不是只留一个按钮等人点。
 *   · 用**版本键** `dsh_watch_release`（经 LS 命名空间 = `dsh:<user>:dsh_watch_release`）
 *     保证每台设备/每个账号只自动跑一次 —— 跑过之后用户手动点的「＋ 全部加入 / 恢复默认」不会再被覆盖。
 *   · 只写各链自己的 `dsh_watch_<preset>`（与按钮同一份存储约定），所以「恢复默认」逐链可退回。
 *   · 返回是否真的跑过（调用方据此重载 watch 并重绘）。 */
const WATCH_RELEASE_KEY = "dsh_watch_release";   /* 值 = 已放出到第几版：1 = 首发（2026-09-26 备选池放出来）；2 = 2026-10-03 池内新增 27 只近期强势股；3 = 2026-10-03 再补 8 只（斯菱智驱等，含 1 只 def:true）⇒ 再放一次 */
function releaseBackupPoolOnce() {
  try {
    if (LS.getItem(WATCH_RELEASE_KEY) === "3") return false;
    let n = 0;
    Object.keys(PRESETS).forEach(k => {
      const codes = PRESETS[k].stocks.map(s => s.code);
      LS.setItem("dsh_watch_" + k, JSON.stringify(codes));
      n += codes.length;
    });
    LS.setItem(WATCH_RELEASE_KEY, "3");
    console.log("[watch] 备选池自动放出（版本键=3，池内已含 2026-10-03 新增的 27+8 只）：共 " + n + " 条；" +
      "要收回请各链点「恢复默认」，或删掉 " + WATCH_RELEASE_KEY + " 这个键）");
    return true;
  } catch (e) { return false; }
}

/* ========== 导出当前表格为 CSV ========== */
function exportCSV() {
  const rows = buildRows();
  if (!rows.length) return;
  const csvv = (v, d) => (v === null || v === undefined || isNaN(v)) ? "" : Number(v).toFixed(d);
  const esc = v => { const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const headers = ["板块", "名称", "代码", "现价", "涨跌幅%", "涨跌额", "5日%", "20日%", "RSI", "今开", "最高", "最低", "成交额亿", "换手率%", "PE", "主力净流入亿", "主力占比%", "YTD%", "30日%", "总市值亿"];
  if (state.showFin) headers.push("2025营收亿", "2025净利亿", "26Q1净利亿", "26Q1同比%", "26Q2净利亿", "质量");
  const lines = [headers.join(",")];
  rows.forEach(r => {
    const sp = state.spark[r.st.code];
    const chg30 = (sp && sp.closes && sp.closes.length > 1) ? (sp.closes[sp.closes.length - 1] / sp.closes[0] - 1) * 100 : null;
    const row = [r.st.seg, r.st.name, r.st.code, csvv(r.price, 2), csvv(r.chg, 2), csvv(r.chgAmt, 2),
      csvv(r.chg5, 1), csvv(r.chg20, 1), csvv(r.rsi, 0), csvv(r.open, 2), csvv(r.high, 2), csvv(r.low, 2),
      csvv(r.amount, 2), csvv(r.turnover, 2), csvv(r.pe, 1), csvv(r.mainFlow, 2), csvv(r.mainPct, 1),
      csvv(r.ytd, 1), csvv(chg30, 1), csvv(r.mcap, 0)];
    if (state.showFin) {
      const f = FIN[r.st.code];
      const q2 = (f && f.h1 != null && f.nq1 != null) ? (f.h1 - f.nq1) : null;
      row.push(f ? csvv(f.r25, 1) : "", f ? csvv(f.n25, 2) : "", f ? csvv(f.nq1, 2) : "", f ? csvv(f.yq1, 1) : "", q2 != null ? csvv(q2, 2) : "", riskGrade(r.st.code));
    }
    lines.push(row.map(esc).join(","));
  });
  const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  const date = new Date().toISOString().slice(0, 10);
  a.download = "看板_" + curPreset().label.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, "") + "_" + date + ".csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ========== 排序/搜索/筛选 按预设记忆 ==========
 * ⚠ 2026-11-07：**搜索词不再持久化**（`dsh_ui_<链>` 只存 sort/filter，也不进 `/api/sync`）。
 *   实测证据：`/us` 的「影响 A 股」深链是 `?q=<代码>`，`us_link.js` 把代码填进搜索框并派发 input，
 *   旧实现 `saveUI()` 立刻把**这个代码**写进 localStorage 并推给服务端；于是**下一个设备/下一次打开**
 *   （或任何从服务端恢复配置的新浏览器）看板一进来就只剩 0–1 行 —— 用户看到的是"整条链没有数据"。
 *   实测 2026-11-07：服务端 memo 里就留着 `ui.search="688521"`，探针读到 `visibleStocks()=89`
 *   而 `buildRows()=0`。
 *   搜索是**瞬时的定位动作**（深链/榜单跳转），不是布局偏好：排序与段筛选仍然记住，搜索只在本次会话有效。
 *   `/api/sync` 的文档口径本来就只写「排序/筛选」，不含搜索 —— 这次是让实现回到文档（不是改口径）。 */
function saveUI() {
  try { LS.setItem("dsh_ui_" + state.preset, JSON.stringify({ sort: state.sort, filter: state.filter })); } catch(e){}
  syncPush("ui");
}
function applyUI() {
  try {
    const v = JSON.parse(LS.getItem("dsh_ui_" + state.preset) || "null");
    if (v) {
      state.sort = v.sort || "seg";
      /* 旧版本存过 `search`：**一律忽略**（兼容旧数据即止，不再恢复）。输入框保持页面默认的空值；
       * 深链（`?q=`）由 `us_link.js` 在 load 之后写入，晚于本函数，所以不会被这里清掉。 */
      /* ★ 2026-10-09：段筛选按链持久化却不校验合法性 ⇒ `storage` 链带 `ai` 链的段 ⇒ 表**整片空白** */
      state.filter = filterOK(v.filter, ["全部"].concat(curPreset().segOrder.filter(s => visibleStocks().some(x => x.seg === s))));
      const ss = document.getElementById("sortSel");
      /* ★ P0④（2026-09-26）：恢复的排序值可能已不在下拉里（改过注册表 / 旧 localStorage 存了
       *   单方向键的 A 变体）—— `ss.value = x` 失败时 select 会变空，而 state 仍是 x。
       *   这里显式退回 seg，保证"界面显示的"与"实际用的"永远一致。 */
      if (ss) { ss.value = state.sort; if (ss.value !== state.sort) { state.sort = "seg"; ss.value = "seg"; } }
    }
  } catch(e){}
}

/* ========== 控件 ========== */
function setPreset(p) {
  if (p === state.preset) return;
  state.preset = p;
  try { LS.setItem("dsh_preset", p); } catch(e){}
  /* 切链时清掉上一次的搜索定位：搜索只在同一条链的查看过程中有效，
   * 否则旧关键词会直接把新链筛成空表（旧实现靠"每链各记一个搜索词"掩盖了这个问题）。 */
  state.search = "";
  const si = document.getElementById("search");
  if (si) si.value = "";
  watch = loadWatch();
  applyUI();
  /* ★ 2026-12-01：先画**快照首帧**（≤200ms，标「快照 HH:MM」），实时价由 refresh() 随后覆盖 —— 切链不再空白等 3.5s */
  if (window.SnapshotFirst) SnapshotFirst.paint();
  render(); loadSparks(); refresh(); loadPositions();
}
function setFilter(f) { state.filter = f; saveUI(); render(); }
let stopPoll = null;
function startPoll() {
  if (stopPoll) { stopPoll(); stopPoll = null; }
  if (freq > 0 && typeof MarketClock !== "undefined") stopPoll = MarketClock.start("dashboard", refresh, freq * 1000);
  tick();
}
function setFreq(f) { freq = parseInt(f, 10); startPoll(); }
/* ★ 2026-12-01：节拍交给 `MarketClock`（唯一实现）—— 隐藏/休市不发请求、盘中用用户选的 freq。
 *   旧实现是裸 `setInterval(freq)`：桌面**从未启动过**（实测打开 20 秒只发了 1 次 `/api/ulist`、倒计时却在跳），
 *   而手机端一进页面就 24 小时照打。两端现在同一接法（见 `mobile_app.js`）。 */
function tick() {
  const el = document.getElementById("countdown");
  clearInterval(window.__cd);
  if (!freq) { el.textContent = "已暂停"; return; }
  const lim = (typeof MarketClock !== "undefined") ? MarketClock.pollMs("dashboard", new Date(), freq * 1000) : freq * 1000;
  if (!lim) { el.textContent = "休市"; el.title = "休市中不轮询（开市自动恢复，也可手动刷新）"; return; }
  el.title = "";
  const step = Math.max(1, Math.round(lim / 1000));
  el.textContent = step;
  let remain = step;
  window.__cd = setInterval(() => { remain--; if (remain < 0) remain = step; el.textContent = remain; }, 1000);
}

/* 一次性「备选池放出来」的执行点：必须等 dashboard_app.js 初始化完（`watch` 在那里声明、
 * 本文件的顶层代码执行时它还不存在），所以挂 `load`。版本键已设时是个空操作。 */
/* ★ 2026-11-18：从看板主表「加入竞价关注池」的逻辑已拆到 auction_watch_api.js，
 * 本文件只保留 data-act="aucAddFromDash" 调用点（由 event_delegate 派发）。 */

window.addEventListener("load", function () {
  try {
    if (!releaseBackupPoolOnce()) return;
    watch = loadWatch();                    /* 从刚写入的存储重新读，避免两套口径 */
    saveWatch();                            /* 顺带把全部链一起推到服务端（syncPush 会带上整份 watch） */
    renderWatchModal(); render();
  } catch (e) { console.warn("[watch] 备选池自动放出来失败：" + (e && e.message)); }
});

