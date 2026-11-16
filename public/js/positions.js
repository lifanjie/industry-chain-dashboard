/* =============================================================================
 * positions.js — 持仓管理与止损监控（存储 / 决策数据 / 入口接线）
 *
 * 依赖（都在**先加载**的文件里；经典 script 共享同一个顶层作用域）：
 *   ui_core.js     ：fmt / cls / esc
 *   positions_panel.js ：posSummary / posDetail / PosPanel（模型与渲染，桌面 + 手机共用**同一份**）
 *   页面内联段     ：state、watch、visibleStocks()、allStocks()、renderAAlerts()、render() 等
 * 本文件只定义、不主动执行副作用；所有读 DOM 的函数都是被调用时才访问 DOM。
 *
 * ★ 2026-11-13 IA/UI 重构：
 *   · 汇总/明细**搬到 positions_panel.js**（桌面与手机只读抽屉共用，避免两端各算一份）；
 *     本文件保留存储、产业链决策数据（posChainOf/posCandidatesOf/posAnalyze）与入口接线。
 *   · 报价不再只读 `state.map`（那只覆盖当前链 21~32 只）⇒ 用既有唯一实现
 *     `signals_data.js` 的 `/api/snapshot` 全库快照合并；持仓在别的链也能算浮盈亏/距止损。
 *   · 保存失败不再静默：`posDirty` 会显示在弹窗元信息条上，并提供「重试」。
 *
 * 登记点（新增/改名同类文件时必须同步，见 deploy.md）：
 *   桌面 HTML 的 <script src> → sw.js 的 SHELL → server.js 的 STATIC_ALLOW
 *   → test_dashboard.js 的 FRONTEND_JS（第 5 处；漏了不报错，只会让静态检查悄悄失效）
 * ==========================================================================*/
"use strict";

/* ==================== 持仓管理与止损监控 ====================
 * 存储：服务端 /api/positions（positions.json，PC 与手机共享）→ 失败时退回 localStorage
 * 字段：code 代码 / name 名称 / cost 成本价 / shares 股数 / stop 止损价 / target 目标价 /
 *      buyDate 买入日 / note 备注
 * 汇总：总市值、总成本、总盈亏(额/%)、当日盈亏、距止损幅度、仓位（占总市值比） */
let positions = [];
let posLoaded = false;
let posDirty = false;      // 本地有改动但还没成功写进服务端（此时不能被服务端快照覆盖）
let posSaveOk = true;      // 最近一次保存的结果（界面要如实显示，不再静默）
let posSaveAt = null;      // 最近一次保存成功的时间
let posSaveBusy = false;   // 正在写服务端
let posFullHooked = false; // 全库报价只挂钩一次（避免每次渲染都排一次回调）

function posLocalKey() { return "dsh_positions"; }
function loadPosLocal() { try { const a = JSON.parse(LS.getItem(posLocalKey()) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function savePosLocal() { try { LS.setItem(posLocalKey(), JSON.stringify(positions)); } catch (e) { } }
async function loadPositions() {
  /* 全库报价与持仓无关、失败不影响台账：先挂上（一次性），别等弹窗打开才拉 */
  posEnsureFull();
  positions = loadPosLocal();       // 先用本地缓存渲染，避免白屏
  renderPosChip();                  // 角标先按本地缓存画（服务端数据到了会再画一次）
  try {
    const j = await fetchJson("/api/positions", 8000);
    if (j && Array.isArray(j.positions)) {
      /* 服务端可写但浏览器 localStorage 里还有未推上去的改动：不要用服务端覆盖本地（否则刚编辑的持仓会消失）
       * 判据：本地与服务端不一致 且 上次写入服务端失败 */
      const same = JSON.stringify(j.positions) === JSON.stringify(positions);
      /* ★ 2026-09-30（用户报"持仓数据会丢"）：**服务端回空、本地却有**时不许就此覆盖本地。
       *   两条现实路径都会走到这里：① 盘上 positions.json 读不出来（服务端 500 前那版会静默回 0 条）；
       *   ② 服务端刚被换成空台账（损坏留证 .corrupt-<ts> 之后）。此时本地缓存是**唯一还在的副本**，
       *   覆盖掉就真没了 —— 宁可"多留一份"，也不要"一律以服务端为准"。用户要清空，走「清空」按钮。 */
      if (!same && positions.length && !j.positions.length) { posLoaded = true; posDirty = true; return; }
      if (!same && posDirty) { posLoaded = true; return; }
      positions = j.positions;
      posDirty = false;
      posLoaded = true; savePosLocal(); renderAAlerts(); renderPosChip();
    }
  } catch (e) { /* 无服务端：仅本地 */ }
}
async function persistPositions() {
  savePosLocal();
  try {
    const r = await fetch("/api/positions", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ positions: positions })
    });
    posDirty = !(r && r.ok);      // 写失败才置脏，避免下次刷新被服务端旧数据覆盖
    return !!(r && r.ok);
  } catch (e) { posDirty = true; return false; }   // 仅本地保存
}
function posRowOf(code) { return positions.filter(p => p.code === code)[0] || null; }
function posPrice(code) { const d = state.map[code]; return d && d.f2 != null ? d.f2 : null; }
/* 运行时已无消费方（posPrice 的死代码已清）；保留别名因 test_dashboard 的 grab 依赖列表与沙箱注入仍点名它 */
function watchStocksAll() { return allStocks(); }
function posPct(code) { const d = state.map[code]; return d && d.f3 != null ? d.f3 : null; }

/* ---- 报价源：实时（当前链）⊕ 服务端全库快照 ----
 * 为什么必须合并：`market_data.js` 只按 `visibleStocks()` 取价（实测 32 只，其中 21 只有价），
 * 持仓若不在当前链 ⇒ 浮盈亏/距止损**永远算不出**，而旧界面只是显示「—」、不说明原因。
 * 合并口径直接用 `signals_data.js` 的既有实现（字段级合并、60s TTL、单飞），不另写一条管道。 */
function posQuotes() {
  const base = (typeof state !== "undefined" && state && state.map) ? state.map : {};
  try {
    if (typeof SignalsData !== "undefined" && SignalsData && SignalsData.mergedMap) return SignalsData.mergedMap(base);
  } catch (e) { }
  return base;
}
function posCoverage(qmap) {
  const M = qmap || posQuotes();
  const base = (typeof state !== "undefined" && state && state.map) ? state.map : {};
  const live = PosPanel.liveN(base);
  const cov = { live: live, full: 0, fullTs: null, err: "", noQuote: 0 };
  try {
    if (typeof SignalsData !== "undefined" && SignalsData && SignalsData.coverage) {
      const c = SignalsData.coverage();
      cov.full = c.n || 0; cov.fullTs = (c.meta && c.meta.ts) || null; cov.err = c.err || "";
    }
  } catch (e) { }
  positions.forEach(p => { if (posQuoteOf(M, p.code) == null) cov.noQuote++; });
  return cov;
}
/* 全库快照只挂一次；回调里重画一次（**必须断开递归**：ensureFull 命中缓存时会同步回调） */
function posEnsureFull() {
  if (posFullHooked) return;
  if (typeof SignalsData === "undefined" || !SignalsData || !SignalsData.ensureFull) return;
  posFullHooked = true;
  try {
    SignalsData.ensureFull(function () {
      setTimeout(function () {
        try { renderPosChip(); } catch (e) { }
        try { if (document.getElementById("posBody")) renderPosModal(); } catch (e) { }
      }, 0);
    });
  } catch (e) { posFullHooked = false; }
}
function posAsOf() {
  try {
    const t = (typeof state !== "undefined" && state && state.lastOk) ? state.lastOk : null;
    if (!t) return "";
    return new Date(t).toLocaleTimeString("zh-CN", { hour12: false });
  } catch (e) { return ""; }
}

/* ---- 持仓决策数据（纯计算，UI 与测试共用；不依赖 DOM） ----
 * 输入：positions（code/cost/shares/stop/target）、报价表、链条与信号索引
 * 输出：每只持仓的
 *   入选理由：presets.js 里该股 note（跨链时给出所在链）
 *   所属链今日强弱：所在链 1/5/20 日等权涨幅 + 主力净流入 + 四象限
 *   风险距离：距止损（%/元）、距目标（%/元，目标默认 成本×1.1，可用 target 覆盖）
 *   对总资产影响：当日盈亏贡献（占比按当日盈亏绝对值归一）
 *   同链候选对比：同链中"今日有正向信号"的最强几只 + 换股建议 */
function posChainOf(code, qmap) {
  let hit = null;
  Object.keys(PRESETS).forEach(k => {
    if (hit) return;
    if (PRESETS[k].stocks.some(s => s.code === code)) hit = k;
  });
  if (!hit) return null;
  const key = hit;
  const preset = PRESETS[key];
  const st = preset.stocks.filter(s => s.code === code)[0] || null;
  /* 全库快照（合并后）优先：否则非当前链的「主力净流入」恒为 — */
  const rows = preset.stocks.map(s => Object.assign({}, s, {
    d: (qmap || state.map)[s.code] || {},
    tr: trendInds(state.spark[s.code] || null)
  }));
  const agg = groupStats(rows, { state: { map: qmap || state.map } });
  const seg = rows.filter(r => r.seg === (st && st.seg));
  const segAgg = seg.length ? groupStats(seg, { state: { map: qmap || state.map } }) : null;
  return {
    key: key, label: preset.label, stock: st, note: st ? (st.note || "") : "",
    d1: agg.d1, d5: agg.d5, d20: agg.d20, flow: agg.flow, quad: agg.quad, quadCls: agg.quadCls,
    upN: agg.upN, dnN: agg.dnN,
    segName: st ? st.seg : "", segAgg: segAgg
  };
}
/* 同链候选：排除自身与已持仓，优先"今日有正向信号"的，再按当日涨幅/20日涨幅 */
function posCandidatesOf(code, limit, qmap) {
  const ch = posChainOf(code, qmap);
  if (!ch) return { chain: null, items: [] };
  const held = {};
  positions.forEach(p => { held[p.code] = 1; });
  const bt = (typeof sigByType === "function") ? sigByType() : null;
  const posKeys = bt ? Signals.ORDER.filter(k => Signals.TYPES[k].level === "up" && bt[k] && bt[k].items.length) : [];
  const sigOf = c2 => {
    const out = [];
    if (!bt) return out;
    posKeys.forEach(k => { if (bt[k].items.some(it => it.code === c2)) out.push(k); });
    return out;
  };
  const items = PRESETS[ch.key].stocks.filter(s => s.code !== code && !held[s.code])
    .map(s => {
      const d = (qmap || state.map)[s.code] || {};
      const tr = trendInds(state.spark[s.code] || null);
      /* 20 日涨幅：`state.spark` 只有当前链 ⇒ 其余标的回退本地日线（barsCloses 是唯一实现） */
      const cl = (tr.chg20 == null && typeof barsCloses === "function") ? barsCloses(s.code) : null;
      return {
        code: s.code, name: s.name, seg: s.seg, note: s.note || "", sameSeg: s.seg === ch.segName,
        chg: d.f3 != null ? d.f3 : null, chg20: tr.chg20 != null ? tr.chg20 : (cl ? retN(cl, 20) : null), flow: d.f62 != null ? d.f62 : null,
        signals: sigOf(s.code)
      };
    });
  items.sort((a, b) => (b.signals.length - a.signals.length) ||
    ((b.chg == null ? -999 : b.chg) - (a.chg == null ? -999 : a.chg)) ||
    ((b.chg20 == null ? -999 : b.chg20) - (a.chg20 == null ? -999 : a.chg20)));
  return { chain: ch, items: items.slice(0, limit || 6) };
}
/* 单只持仓的决策视图数据 */
function posAnalyze(p, sum, qmap) {
  const d = posDetail(p, qmap);
  const ch = posChainOf(p.code, qmap);
  const cand = posCandidatesOf(p.code, 6, qmap);
  const mySig = (typeof sigTypesOf === "function") ? sigTypesOf(p.code) : [];
  const posPct2 = (sum && sum.mv && d.mv != null) ? d.mv / sum.mv * 100 : null;
  const dayShare = (sum && sum.dayPnl && d.dayPnl != null && Math.abs(sum.dayPnl) > 0) ? d.dayPnl / Math.abs(sum.dayPnl) * 100 : null;
  const target = (p.target != null && p.target > 0) ? p.target
    : (p.cost != null && p.cost > 0 ? Math.round(p.cost * 1.1 * 1000) / 1000 : null);
  const targetGap = (target != null && d.price != null) ? (target / d.price - 1) * 100 : null;
  const targetAmt = (target != null && d.price != null && p.shares != null) ? (target - d.price) * p.shares : null;
  const stopAmt = (p.stop != null && p.stop > 0 && d.price != null && p.shares != null) ? (p.stop - d.price) * p.shares : null;

  const warn = [], flags = [];
  if (d.stopGap != null && d.stopGap <= 0) { warn.push({ level: "down", txt: "已跌破止损价 " + p.stop + "（现价 " + d.price + "）" }); flags.push("stop"); }
  else if (d.stopGap != null && d.stopGap < POS_NEAR_PCT) { warn.push({ level: "warn", txt: "距止损仅 " + d.stopGap.toFixed(2) + "%（还可跌 " + (stopAmt != null ? Math.abs(stopAmt).toFixed(0) : "—") + " 元）" }); flags.push("nearStop"); }
  else if (p.stop == null || !(p.stop > 0)) warn.push({ level: "warn", txt: "未设止损价：该股不会进入「跌破止损」预警" });
  if (d.pnlPct != null && d.pnlPct <= -10) warn.push({ level: "down", txt: "浮亏 " + d.pnlPct.toFixed(2) + "% 已超过 10%" });
  /* 数据体检：成本价与现价几乎相同 → 极可能是把"现价"填进了"成本价"（历史上真的发生过） */
  if (d.price != null && p.cost != null && d.price > 0 && Math.abs(p.cost - d.price) / d.price < 0.0005) {
    warn.push({ level: "warn", txt: "成本价(" + p.cost + ")与现价几乎相同：若是把「现价」当成本填了，浮盈亏会失真，请核对" });
  }
  if (ch && ch.quad === "弱势") warn.push({ level: "warn", txt: "所属「" + ch.label + "」处于弱势象限（5日 " + (ch.d5 == null ? "—" : ch.d5.toFixed(2) + "%") + " / 20日 " + (ch.d20 == null ? "—" : ch.d20.toFixed(2) + "%") + "）" });
  if (!mySig.length) warn.push({ level: "warn", txt: "今日无信号（不在任何信号清单里）" });
  /* 筹码风险提示（来源 = 证据台账 L26 / cyq_core.RISK_HINT）：
   * 阈值与数字**全部来自数据文件**（CYQ_META.risk），前端不写死；
   * 只在数据到位、且非 lowTurn（窗口累计换手 <100% ⇒ 分布不可信）时提示。
   * 主张是「风险放大」不是「看跌」——文案里明确写着，避免被当成清仓指令。 */
  const rh = (typeof CYQ_META !== "undefined" && CYQ_META && CYQ_META.risk) ? CYQ_META.risk : null;
  const cq = (rh && typeof cyqOf === "function") ? cyqOf(p.code) : null;
  if (rh && cq && cq.w != null && !cq.lowTurn && cq.w >= rh.wHigh) {
    warn.push({ level: "warn", txt: "筹码获利盘 " + cq.w.toFixed(1) + "%（≥" + rh.wHigh + "%）：" +
      rh.text + "（台账 " + rh.ledger + "）" });
    flags.push("cyqRisk");
  }
  const best = cand.items.filter(x => x.signals.length)[0] || null;
  let suggestion = null;
  if (best && (!mySig.length || (d.chg != null && best.chg != null && best.chg - d.chg >= 3))) {
    suggestion = "同链「" + best.name + "」今日 " + best.signals.map(k => Signals.TYPES[k].label).join("+") +
      "（" + (best.chg == null ? "—" : (best.chg > 0 ? "+" : "") + best.chg.toFixed(2) + "%") + "），可对比是否换股";
  }
  return {
    p: p, d: d, chain: ch, cand: cand, mySignals: mySig, posPct: posPct2, dayShare: dayShare,
    target: target, targetGap: targetGap, targetAmt: targetAmt, stopAmt: stopAmt,
    warn: warn, flags: flags, suggestion: suggestion
  };
}
function posAnalyzeAll(qmap) {
  const sum = posSummary(positions, qmap);
  const list = positions.map(p => posAnalyze(p, sum, qmap));
  const absSum = list.reduce((a, x) => a + Math.abs(x.d.dayPnl || 0), 0);
  list.forEach(x => { x.dayShareAbs = (absSum > 0 && x.d.dayPnl != null) ? x.d.dayPnl / absSum * 100 : null; });
  return { sum: sum, list: list };
}

/* ---- 保存：写失败必须说话 ---- */
function posSaveState() { return { ok: posSaveOk, at: posSaveAt, dirty: posDirty, busy: posSaveBusy }; }
function posPaintSave() {
  const el = document.getElementById("posState");
  if (el && typeof PosPanel !== "undefined") el.innerHTML = PosPanel.saveText(posSaveState());
}
function posPersistWithState() {
  posSaveBusy = true; posPaintSave();
  persistPositions().then(ok => {
    posSaveBusy = false;
    posSaveOk = !!ok;
    if (ok) posSaveAt = Date.now();
    posPaintSave();
  });
}
function posRetrySave() { posPersistWithState(); }
function posSaveField(idx, field, val, ev) {
  /* 只认 change（blur 提交）与 Enter：委托层对 click/input 也派发，不守卫就会每敲一键重建全弹窗、抢走焦点（2026-11-17 实测）。 */
  if (ev && ev.type !== "change" && !(ev.type === "keydown" && ev.key === "Enter")) return;
  const p = positions[idx];
  if (!p) return;
  const r = PosPanel.cleanField(field, val, p);
  if (r.err) { alert(r.err); return renderPosModal(); }
  if (field === "cost" && !posCheckCost(p, r.v)) return renderPosModal();   // 用户取消 → 还原输入框
  p[field] = r.v;
  renderAAlerts(); renderPosChip();
  PosPanel.refreshDerived({ positions: positions, qmap: posQuotes(), save: posSaveState() });
  posPersistWithState();
}
/* 日期归一：20260915 / 2026.09.15 / 2026/9/15 / 2026-9-5 → 2026-09-15（服务端只按字符串截断，不补连字符） */
function normDate(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s) return "";
  const d = s.replace(/[^\d]/g, "");
  if (d.length === 8) return d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6, 8);
  if (d.length === 7) return d.slice(0, 4) + "-0" + d.slice(4, 5) + "-" + d.slice(5, 7);   // 2026915 → 2026-09-15
  if (d.length === 6) return d.slice(0, 4) + "-0" + d.slice(4, 5) + "-0" + d.slice(5, 6);   // 202695 → 2026-09-05
  return s.slice(0, 10);
}
/* 成本价体检：把"现价"当"成本"填是最常见的一类错误（本次 E1-4 就是），提交前先问一句 */
function posCheckCost(p, nextCost) {
  const price = posPrice(p.code) || posQuoteOf(posQuotes(), p.code);
  if (price == null || !(nextCost > 0)) return true;
  if (Math.abs(nextCost - price) / price < 0.0005) {
    return confirm("成本价 " + nextCost + " 与当前现价完全相同。\n\n是不是把「现价」填进了「成本价」？\n\n· 点“确定”= 成本确实等于现价（今天刚买入）\n· 点“取消”= 返回修改");
  }
  return true;
}
function posAdd(ev) {
  /* 只认按钮点击或输入框 Enter：委托层对输入框自身的 click/input 也派发，不守卫第一个字符就弹 alert（实测）。 */
  if (ev && ev.type !== "keydown" && !(ev.type === "click" && ev.target && ev.target.tagName === "BUTTON")) return;
  const ci = document.getElementById("posAddCode");
  const raw = (ci.value || "").trim();
  const code = (raw.match(/\d{6}/) || [])[0];
  if (!code) { alert("请输入 6 位股票代码"); return; }
  if (positions.some(p => p.code === code)) { alert("该股票已在持仓中"); return; }
  const st = allStocks().filter(s => s.code === code)[0];
  /* 报价优先当前链实时价；不在当前链就用全库快照（否则新加的持仓成本预填永远是空） */
  const price = posPrice(code) || posQuoteOf(posQuotes(), code);
  positions.push({ code: code, name: st ? st.name : code, cost: price || null, shares: null, stop: null, target: null, buyDate: normDate(todayStr()), note: "" });
  ci.value = "";
  const U = PosPanel.ui(); U.edit = true; U.filter = "all";   // 新行必须可见且可立即填（「只看风险」筛选下新行会看不见）
  renderPosModal(); renderAAlerts(); posPersistWithState();
  const ni = document.getElementById("posf_" + (positions.length - 1) + "_cost"); if (ni) { ni.focus(); ni.select(); }
}
function posDel(idx) {
  const p = positions[idx];
  if (!p) return;
  if (!confirm("确认移除持仓 " + (p.name || p.code) + "？")) return;
  positions.splice(idx, 1); PosPanel.act.adjustSel(idx);
  renderPosModal(); renderAAlerts(); posPersistWithState();
}
function posClearAll() {
  if (!positions.length) return;
  if (!confirm("确认清空全部 " + positions.length + " 条持仓记录？（不可恢复）")) return;
  positions = []; PosPanel.ui().sel = -1;
  renderPosModal(); renderAAlerts(); posPersistWithState();
}
function togglePosOnly(on) { state.posOnly = !!on; try { LS.setItem("dsh_posOnly", on ? "1" : "0"); } catch (e) { } render(); }

/* 止损/盈亏类触发：用**同一个** alerts_core 引擎，但 pool 固定为持仓 ——
 * 不读 `aaCfg.scope`（那只是页面预警条的扫描范围）。 */
function posStopTriggers(qmap) {
  if (typeof AAlerts === "undefined" || typeof aaCfg === "undefined") return null;
  let list;
  try {
    list = AAlerts.eval({
      map: qmap || posQuotes(),
      bars: (typeof DAILY_BARS !== "undefined") ? DAILY_BARS : null,
      meta: (typeof BARS_META !== "undefined") ? BARS_META : null,
      positions: positions,
      cfg: aaCfg,
      today: (typeof todayStr === "function") ? todayStr() : "",
      pool: positions.map(p => ({ code: p.code, name: p.name || p.code }))
    });
  } catch (e) { return { err: String((e && e.message) || e) }; }
  const keep = list.filter(x => x.rule === "stop" || x.rule === "cost" || x.rule === "costUp");
  keep.sort((a, b) => ((AAlerts.ORDER[a.rule] || 9) - (AAlerts.ORDER[b.rule] || 9)));
  return { items: keep, all: list.length };
}

/* 弹窗装配：模型/渲染全在 positions_panel.js（桌面与手机同一份口径） */
function renderPosModal() {
  const box = document.getElementById("posBody");
  if (!box) return;
  /* 决策视图里的「筹码风险提示」需要筹码数据（cyq_data.js，按需加载）：
   * 打开持仓弹窗时顺手拉一次（已有单飞守卫，重复调用无副作用），
   * 数据到位后 cyq_view 的 cyqRepaint() 会重画 #posBody（POS_UI 在面板模块里，tab/排序不会丢）。 */
  try { if (typeof cyqHave === "function" && !cyqHave() && typeof cyqLoad === "function") cyqLoad(false, null); } catch (e) { }
  posEnsureFull();
  if (typeof PosPanel === "undefined") {
    box.innerHTML = '<div class="fempty">持仓面板未加载（positions_panel.js）—— 请刷新页面或检查静态资源登记。</div>';
    return;
  }
  const qmap = posQuotes();
  const A = posAnalyzeAll(qmap);
  const view = {
    positions: positions, qmap: qmap, asOf: posAsOf(), coverage: posCoverage(qmap),
    save: posSaveState(), analyze: A.list, sum: A.sum,
    cfg: (typeof aaCfg !== "undefined") ? aaCfg : null,
    triggers: posStopTriggers(qmap),
    sigOf: function (code) { return (typeof sigTypesOf === "function") ? sigTypesOf(code) : []; }
  };
  const st = box.scrollTop, fc = PosPanel.captureFocus(box);
  box.innerHTML = PosPanel.html(view);
  box.scrollTop = st; PosPanel.restoreFocus(box, fc);
}
function renderPosChip() {
  const btn = document.getElementById("posBtn");
  if (!btn) return;
  const s = posSummary(positions, posQuotes());
  /* 服务端告警角标：页面开着时也能看到"服务端推给你了哪些"（30 分钟内） */
  const srv = (window.__srvAlerts || []).filter(x => x.level === "down");
  const srvBadge = srv.length ? ' <span class="srvdot" title="服务端告警 ' + srv.length + ' 条：' + esc(srv.slice(0, 3).map(x => x.name + " " + x.label).join("、")) + '">🔔' + srv.length + "</span>" : "";
  /* 风险角标：跌破 + 接近（同一套判据；报价覆盖情况见弹窗顶部，别在这里假装全覆盖） */
  const riskN = (s.stopRisk || 0) + (s.nearStop || 0);
  const riskBadge = riskN ? ' <span class="posriskbadge" title="跌破止损 ' + s.stopRisk + ' 只 / 距止损 <' + POS_NEAR_PCT + '% ' + s.nearStop + ' 只">⚠' + riskN + "</span>" : "";
  if (!positions.length) { btn.innerHTML = "💼 持仓" + riskBadge + srvBadge; return; }
  const sign = s.pnl >= 0 ? "+" : "-";
  btn.innerHTML = "💼 持仓 " + positions.length + " 只 <b class=\"" + (s.pnl > 0 ? "up" : s.pnl < 0 ? "down" : "flat") + "\">" + sign + Math.abs(s.pnlPct).toFixed(1) + "%</b>" + riskBadge + srvBadge;
}
