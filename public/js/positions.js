/* =============================================================================
 * positions.js — 持仓管理与止损监控（从 storage_dashboard.html 内联脚本拆出）
 *
 * 依赖（都在**先加载**的文件里；经典 script 共享同一个顶层作用域）：
 *   ui_core.js ：fmt / cls / esc
 *   内联段     ：state、watch、visibleStocks()、allStocks()、renderAAlerts()、render() 等
 * 本文件只定义、不主动执行副作用；所有读 DOM 的函数都是被调用时才访问 DOM。
 *
 * 登记点（新增/改名同类文件时必须同步，见 deploy.md）：
 *   桌面 HTML 的 <script src> → sw.js 的 SHELL → server.js 的 STATIC_ALLOW
 *   → test_dashboard.js 的 FRONTEND_JS（第 5 处；漏了不报错，只会让静态检查悄悄失效）
 * 拆完务必跑：node test_split_modules.js <端口>（真实浏览器验证依赖/顺序/功能未失效）。
 * ==========================================================================*/
"use strict";

/* ==================== 持仓管理与止损监控 ====================
 * 存储：服务端 /api/positions（positions.json，PC 与手机共享）→ 失败时退回 localStorage
 * 字段：code 代码 / name 名称 / cost 成本价 / shares 股数 / stop 止损价 / buyDate 买入日 / note 备注
 * 汇总：总市值、总成本、总盈亏(额/%)、当日盈亏、距止损幅度、仓位（占总市值比） */
let positions = [];
let posLoaded = false;
let posDirty = false;      // 本地有改动但还没成功写进服务端（此时不能被服务端快照覆盖）
function posLocalKey() { return "dsh_positions"; }
function loadPosLocal() { try { const a = JSON.parse(LS.getItem(posLocalKey()) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function savePosLocal() { try { LS.setItem(posLocalKey(), JSON.stringify(positions)); } catch (e) { } }
async function loadPositions() {
  positions = loadPosLocal();       // 先用本地缓存渲染，避免白屏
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
      posLoaded = true; savePosLocal(); renderAAlerts();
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
function posPrice(code) {
  const d = state.map[code];
  if (d && d.f2 != null) return d.f2;
  const w = watchStocksAll().filter(s => s.code === code)[0];
  return null;
}
function watchStocksAll() { return allStocks(); }
function posPct(code) { const d = state.map[code]; return d && d.f3 != null ? d.f3 : null; }

/* 持仓汇总：总成本 / 市值 / 盈亏 / 当日盈亏 */
function posSummary() {
  let cost = 0, mv = 0, dayPnl = 0, miss = 0, stopRisk = 0;
  positions.forEach(p => {
    if (p.cost == null || p.shares == null) { miss++; return; }
    const price = posPrice(p.code), chg = posPct(p.code);
    const c = p.cost * p.shares;
    cost += c;
    if (price == null) { mv += c; miss++; return; }
    mv += price * p.shares;
    if (chg != null) dayPnl += (price - price / (1 + chg / 100)) * p.shares;
    if (p.stop != null && p.stop > 0 && price <= p.stop) stopRisk++;
  });
  const pnl = mv - cost;
  return { cost: cost, mv: mv, pnl: pnl, pnlPct: cost > 0 ? pnl / cost * 100 : 0, dayPnl: dayPnl, miss: miss, stopRisk: stopRisk, n: positions.length };
}
/* 单只持仓明细 */
function posDetail(p) {
  const price = posPrice(p.code), chg = posPct(p.code);
  const c = (p.cost != null && p.shares != null) ? p.cost * p.shares : null;
  const mv = (price != null && p.shares != null) ? price * p.shares : null;
  const pnl = (c != null && mv != null) ? mv - c : null;
  const pnlPct = (p.cost && price != null) ? (price / p.cost - 1) * 100 : null;
  const dayPnl = (price != null && chg != null && p.shares != null) ? (price - price / (1 + chg / 100)) * p.shares : null;
  const stopGap = (p.stop != null && p.stop > 0 && price != null) ? (price / p.stop - 1) * 100 : null;
  return { price: price, chg: chg, cost: c, mv: mv, pnl: pnl, pnlPct: pnlPct, dayPnl: dayPnl, stopGap: stopGap };
}
/* ---- 持仓决策数据（纯计算，UI 与测试共用；不依赖 DOM） ----
 * 输入：positions（code/cost/shares/stop/target）、state.map、链条与信号索引
 * 输出：每只持仓的
 *   入选理由：presets.js 里该股 note（跨链时给出所在链）
 *   所属链今日强弱：所在链 1/5/20 日等权涨幅 + 主力净流入 + 四象限
 *   风险距离：距止损（%/元）、距目标（%/元，目标默认 成本×1.1，可用 target 覆盖）
 *   对总资产影响：当日盈亏贡献（占比按当日盈亏绝对值归一）
 *   同链候选对比：同链中"今日有正向信号"的最强几只 + 换股建议
 */
function posChainOf(code) {
  let hit = null;
  Object.keys(PRESETS).forEach(k => {
    if (hit) return;
    if (PRESETS[k].stocks.some(s => s.code === code)) hit = k;
  });
  if (!hit) return null;
  const key = hit;
  const preset = PRESETS[key];
  const st = preset.stocks.filter(s => s.code === code)[0] || null;
  const rows = preset.stocks.map(s => Object.assign({}, s, {
    d: state.map[s.code] || {},
    tr: trendInds(state.spark[s.code] || null)
  }));
  const agg = groupStats(rows);
  const seg = rows.filter(r => r.seg === (st && st.seg));
  const segAgg = seg.length ? groupStats(seg) : null;
  return {
    key: key, label: preset.label, stock: st, note: st ? (st.note || "") : "",
    d1: agg.d1, d5: agg.d5, d20: agg.d20, flow: agg.flow, quad: agg.quad, quadCls: agg.quadCls,
    upN: agg.upN, dnN: agg.dnN,
    segName: st ? st.seg : "", segAgg: segAgg
  };
}
/* 同链候选：排除自身与已持仓，优先"今日有正向信号"的，再按当日涨幅/20日涨幅 */
function posCandidatesOf(code, limit) {
  const ch = posChainOf(code);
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
      const d = state.map[s.code] || {};
      const tr = trendInds(state.spark[s.code] || null);
      return {
        code: s.code, name: s.name, seg: s.seg, note: s.note || "", sameSeg: s.seg === ch.segName,
        chg: d.f3 != null ? d.f3 : null, chg20: tr.chg20, flow: d.f62 != null ? d.f62 : null,
        signals: sigOf(s.code)
      };
    });
  items.sort((a, b) => (b.signals.length - a.signals.length) ||
    ((b.chg == null ? -999 : b.chg) - (a.chg == null ? -999 : a.chg)) ||
    ((b.chg20 == null ? -999 : b.chg20) - (a.chg20 == null ? -999 : a.chg20)));
  return { chain: ch, items: items.slice(0, limit || 6) };
}
/* 单只持仓的决策视图数据 */
function posAnalyze(p, sum) {
  const d = posDetail(p);
  const ch = posChainOf(p.code);
  const cand = posCandidatesOf(p.code, 6);
  const mySig = (typeof sigTypesOf === "function") ? sigTypesOf(p.code) : [];
  const posPct = (sum && sum.mv && d.mv != null) ? d.mv / sum.mv * 100 : null;
  const dayShare = (sum && sum.dayPnl && d.dayPnl != null && Math.abs(sum.dayPnl) > 0) ? d.dayPnl / Math.abs(sum.dayPnl) * 100 : null;
  const target = (p.target != null && p.target > 0) ? p.target
    : (p.cost != null && p.cost > 0 ? Math.round(p.cost * 1.1 * 1000) / 1000 : null);
  const targetGap = (target != null && d.price != null) ? (target / d.price - 1) * 100 : null;
  const targetAmt = (target != null && d.price != null && p.shares != null) ? (target - d.price) * p.shares : null;
  const stopAmt = (p.stop != null && p.stop > 0 && d.price != null && p.shares != null) ? (p.stop - d.price) * p.shares : null;

  const warn = [], flags = [];
  if (d.stopGap != null && d.stopGap <= 0) { warn.push({ level: "down", txt: "已跌破止损价 " + p.stop + "（现价 " + d.price + "）" }); flags.push("stop"); }
  else if (d.stopGap != null && d.stopGap < 3) { warn.push({ level: "warn", txt: "距止损仅 " + d.stopGap.toFixed(2) + "%（还可跌 " + (stopAmt != null ? Math.abs(stopAmt).toFixed(0) : "—") + " 元）" }); flags.push("nearStop"); }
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
    p: p, d: d, chain: ch, cand: cand, mySignals: mySig, posPct: posPct, dayShare: dayShare,
    target: target, targetGap: targetGap, targetAmt: targetAmt, stopAmt: stopAmt,
    warn: warn, flags: flags, suggestion: suggestion
  };
}
function posAnalyzeAll() {
  const sum = posSummary();
  const list = positions.map(p => posAnalyze(p, sum));
  const absSum = list.reduce((a, x) => a + Math.abs(x.d.dayPnl || 0), 0);
  list.forEach(x => { x.dayShareAbs = (absSum > 0 && x.d.dayPnl != null) ? x.d.dayPnl / absSum * 100 : null; });
  return { sum: sum, list: list };
}
function posSaveField(idx, field, val) {
  const p = positions[idx];
  if (!p) return;
  if (field === "name" || field === "note" || field === "buyDate") {
    p[field] = field === "buyDate" ? normDate(val) : val;
  } else {
    const n = parseFloat(val);
    const v = isNaN(n) ? null : n;
    if (field === "cost" && !posCheckCost(p, v)) return renderPosModal();   // 用户取消 → 还原输入框
    p[field] = v;
  }
  persistPositions();
  renderAAlerts();
  renderPosModal();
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
  const price = posPrice(p.code);
  if (price == null || !(nextCost > 0)) return true;
  if (Math.abs(nextCost - price) / price < 0.0005) {
    return confirm("成本价 " + nextCost + " 与当前现价完全相同。\n\n是不是把「现价」填进了「成本价」？\n\n· 点“确定”= 成本确实等于现价（今天刚买入）\n· 点“取消”= 返回修改");
  }
  return true;
}
function posAdd() {
  const ci = document.getElementById("posAddCode");
  const raw = (ci.value || "").trim();
  const code = (raw.match(/\d{6}/) || [])[0];
  if (!code) { alert("请输入 6 位股票代码"); return; }
  if (positions.some(p => p.code === code)) { alert("该股票已在持仓中"); return; }
  const st = allStocks().filter(s => s.code === code)[0];
  const price = posPrice(code);
  positions.push({ code: code, name: st ? st.name : code, cost: price || null, shares: null, stop: null, target: null, buyDate: normDate(todayStr()), note: "" });
  ci.value = "";
  persistPositions(); renderPosModal(); renderAAlerts();
}
function posDel(idx) {
  const p = positions[idx];
  if (!p) return;
  if (!confirm("确认移除持仓 " + (p.name || p.code) + "？")) return;
  positions.splice(idx, 1);
  persistPositions(); renderPosModal(); renderAAlerts();
}
function posClearAll() {
  if (!positions.length) return;
  if (!confirm("确认清空全部 " + positions.length + " 条持仓记录？（不可恢复）")) return;
  positions = [];
  persistPositions(); renderPosModal(); renderAAlerts();
}
function togglePosOnly(on) { state.posOnly = !!on; try { LS.setItem("dsh_posOnly", on ? "1" : "0"); } catch (e) { } render(); }

function renderPosModal() {
  const box = document.getElementById("posBody");
  if (!box) return;
  /* 决策视图里的「筹码风险提示」需要筹码数据（cyq_data.js，按需加载）：
   * 打开持仓弹窗时顺手拉一次（已有单飞守卫，重复调用无副作用），
   * 数据到位后 cyq_view 的 cyqRepaint() 会重画 #posBody。 */
  try { if (typeof cyqHave === "function" && !cyqHave() && typeof cyqLoad === "function") cyqLoad(false, null); } catch (e) { }
  const s = posSummary();
  const cl = v => v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat"));
  const money = v => v == null ? "—" : (v >= 0 ? "+" : "-") + Math.abs(v).toFixed(0) + "元";
  const pctTxt = v => v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%";
  let h = `<div class="possum">
    <div class="poscard"><div class="k">持仓市值</div><div class="v">${s.mv ? (s.mv / 10000).toFixed(2) + " 万" : "—"}</div></div>
    <div class="poscard"><div class="k">总成本</div><div class="v">${s.cost ? (s.cost / 10000).toFixed(2) + " 万" : "—"}</div></div>
    <div class="poscard"><div class="k">总盈亏</div><div class="v ${cl(s.pnl)}">${money(s.pnl)} <span style="font-size:calc(13px * var(--fs));">${pctTxt(s.pnlPct)}</span></div></div>
    <div class="poscard"><div class="k">当日盈亏</div><div class="v ${cl(s.dayPnl)}">${money(s.dayPnl)}</div></div>
    <div class="poscard"><div class="k">止损预警</div><div class="v ${s.stopRisk ? "down" : ""}">${s.stopRisk ? s.stopRisk + " 只已跌破" : "无"}</div></div>
  </div>`;
  h += `<div class="aarow" style="border-bottom:1px solid var(--line); padding-bottom:10px;">
      <span class="aalab">添加持仓</span>
      <input id="posAddCode" placeholder="输入代码如 300058 或直接粘贴 蓝色光标300058" style="flex:1; padding:5px 8px; background:var(--bg); color:var(--txt); border:1px solid var(--line); border-radius:6px;" data-act="posAdd" data-key="Enter" data-arg="[]">
      <button data-act="posAdd" data-arg="[]" style="padding:5px 12px;">＋ 添加</button>
      <button data-act="posClearAll" data-arg="[]" style="padding:5px 12px;">清空</button>
    </div>`;
  if (!positions.length) {
    h += `<div class="fempty">还没有持仓记录。添加后即可看到浮盈亏、仓位占比、距止损幅度，并自动纳入预警监控（成本 ±% / 跌破止损）。</div>`;
    h += `<div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:10px;">
      · 添加持仓后，这里还会出现<b>决策视图</b>：入选理由（该股在产业链里的逻辑）、所属链今日强弱、距止损/目标位的幅度与金额、当日盈亏贡献、以及同链候选对比</div>`;
  } else {
    h += `<table class="postbl"><thead><tr>
      <th>股票</th><th>现价</th><th>涨跌</th><th>成本价</th><th>股数</th><th>市值</th><th>盈亏</th><th>盈亏%</th><th>止损价</th><th>距止损</th><th>目标价</th><th>买入日</th><th>备注</th><th></th>
    </tr></thead><tbody>`;
    positions.forEach((p, i) => {
      const d = posDetail(p);
      const nm = (p.name || p.code);
      h += `<tr>
        <td><b>${esc(nm)}</b><div class="code">${p.code}</div></td>
        <td>${d.price != null ? fmt(d.price) : "—"}</td>
        <td class="${cl(d.chg)}">${d.chg != null ? fmt(d.chg, 2, true) + "%" : "—"}</td>
        <td><input type="number" step="0.001" value="${p.cost == null ? "" : p.cost}" data-act="posSaveField" data-arg="[${i},&quot;cost&quot;,&quot;@value&quot;]"></td>
        <td><input type="number" step="100" value="${p.shares == null ? "" : p.shares}" data-act="posSaveField" data-arg="[${i},&quot;shares&quot;,&quot;@value&quot;]"></td>
        <td>${d.mv != null ? (d.mv / 10000).toFixed(2) + "万" : "—"}</td>
        <td class="${cl(d.pnl)}">${d.pnl != null ? (d.pnl >= 0 ? "+" : "-") + Math.abs(d.pnl).toFixed(0) : "—"}</td>
        <td class="${cl(d.pnlPct)}">${d.pnlPct != null ? fmt(d.pnlPct, 2, true) + "%" : "—"}</td>
        <td><input type="number" step="0.01" value="${p.stop == null ? "" : p.stop}" data-act="posSaveField" data-arg="[${i},&quot;stop&quot;,&quot;@value&quot;]" title="现价跌破该价时预警"></td>
        <td class="${d.stopGap != null && d.stopGap < 3 ? "down" : "flat"}">${d.stopGap != null ? d.stopGap.toFixed(1) + "%" : "—"}</td>
        <td><input type="number" step="0.01" value="${p.target == null ? "" : p.target}" data-act="posSaveField" data-arg="[${i},&quot;target&quot;,&quot;@value&quot;]" title="目标价（留空则决策视图按 成本×1.1 显示）"></td>
        <td><input type="text" value="${esc(p.buyDate || "")}" data-act="posSaveField" data-arg="[${i},&quot;buyDate&quot;,&quot;@value&quot;]" style="width:88px;"></td>
        <td><input type="text" value="${esc(p.note || "")}" data-act="posSaveField" data-arg="[${i},&quot;note&quot;,&quot;@value&quot;]" style="width:110px;"></td>
        <td class="del" data-act="posDel" data-arg="[${i}]" title="移除">✕</td>
      </tr>`;
    });
    h += `</tbody></table>`;
    /* ---- 决策视图：为什么持有它、它所在链今天怎么样、离止损/目标还有多远、同链有没有更强的 ---- */
    const A = posAnalyzeAll();
    h += '<div class="aasec">决策视图<span class="aahint">入选理由 · 所属链强弱 · 距止损/目标 · 同链候选对比</span></div>';
    A.list.forEach(x => {
      const p = x.p, d = x.d, ch = x.chain;
      const cl2 = v => v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat"));
      const pct2 = v => v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%";
      const yuan = v => v == null ? "—" : (v >= 0 ? "+" : "-") + Math.abs(v).toFixed(0) + " 元";
      h += `<div class="posdec">
        <div class="pdhead"><b>${esc(p.name || p.code)}</b><span class="code">${p.code}</span>
          <span class="pdtag ${cl2(d.pnlPct)}">浮盈亏 ${pct2(d.pnlPct)}（${yuan(d.pnl)}）</span>
          ${x.mySignals.length ? x.mySignals.map(s => '<span class="sigtag ' + s.level + '" title="' + esc(s.msg) + '">🎯' + esc(s.label) + '</span>').join("") : '<span class="pdtag warn">今日无信号</span>'}
        </div>
        <div class="pdgrid">
          <div class="pdc"><span class="k">入选理由（该股在本链的逻辑）</span><span class="v">${x.chain && x.chain.note ? esc(x.chain.note) : "（presets.js 里该股没有 note，建议补上）"}</span></div>
          <div class="pdc"><span class="k">所属产业链</span><span class="v">${ch ? esc(ch.label) + "　·　" + esc(ch.segName || "—") : "（不在任何产业链预设里）"}
            ${ch ? `<br>1日 <b class="${cl2(ch.d1)}">${pct2(ch.d1)}</b> · 5日 <b class="${cl2(ch.d5)}">${pct2(ch.d5)}</b> · 20日 <b class="${cl2(ch.d20)}">${pct2(ch.d20)}</b> · 主力 <b class="${cl2(ch.flow)}">${ch.flow == null ? "—" : (ch.flow > 0 ? "+" : "") + ch.flow.toFixed(2) + "亿"}</b> · <b class="${ch.quadCls}">${ch.quad}</b>` : ""}</span></div>
          <div class="pdc"><span class="k">仓位与当日影响</span><span class="v">占持仓市值 <b>${x.posPct == null ? "—" : x.posPct.toFixed(1) + "%"}</b><br>当日盈亏 <b class="${cl2(d.dayPnl)}">${yuan(d.dayPnl)}</b>${x.dayShareAbs != null ? "（贡献 " + (x.dayShareAbs > 0 ? "+" : "") + x.dayShareAbs.toFixed(0) + "%）" : ""}</span></div>
          <div class="pdc"><span class="k">距止损</span><span class="v">${p.stop ? (`止损 <b>${p.stop}</b>　·　还可跌 <b class="${d.stopGap != null && d.stopGap < 3 ? "down" : ""}">${d.stopGap == null ? "—" : d.stopGap.toFixed(2) + "%"}</b>${x.stopAmt != null ? "（" + Math.abs(x.stopAmt).toFixed(0) + " 元）" : ""}`) : '<b class="warnc">未设止损</b>（该股不会进入跌破止损预警）'}</span></div>
          <div class="pdc"><span class="k">距目标位${p.target ? "（自设）" : "（默认 成本×1.1）"}</span><span class="v">${x.target ? (`目标 <b>${x.target}</b>　·　还需涨 <b class="up">${x.targetGap == null ? "—" : x.targetGap.toFixed(2) + "%"}</b>${x.targetAmt != null ? "（" + x.targetAmt.toFixed(0) + " 元）" : ""}`) : "—"}</span></div>
        </div>
        ${x.warn.length ? '<div class="pdwarn">' + x.warn.map(w => '<span class="' + (w.level === "down" ? "down" : "warnc") + '">⚠ ' + esc(w.txt) + "</span>").join("<br>") + "</div>" : ""}
        ${x.suggestion ? '<div class="pdsug">💡 ' + esc(x.suggestion) + "</div>" : ""}
        <div class="pdsub">同链候选（按"今日有信号 + 当日涨幅"排序，点击查看）</div>
        <table class="postbl"><thead><tr><th>名称</th><th>代码</th><th>环节</th><th>今日</th><th>20日</th><th>主力净流入</th><th>信号</th><th>入选理由</th></tr></thead><tbody>` +
        (x.cand.items.length ? x.cand.items.map(c => '<tr class="cmpRow" data-act="openChart" data-arg="[&quot;' + c.code + '&quot;]" title="点击查看该股资金流曲线">' +
          "<td><b>" + esc(c.name) + "</b>" + (c.sameSeg ? "" : ' <span class="aahint">跨环节</span>') + "</td>" +
          '<td class="code">' + c.code + "</td><td>" + esc(c.seg || "") + "</td>" +
          '<td class="' + cl2(c.chg) + '">' + pct2(c.chg) + "</td>" +
          '<td class="' + cl2(c.chg20) + '">' + pct2(c.chg20) + "</td>" +
          '<td class="' + cl2(c.flow) + '">' + (c.flow == null ? "—" : (c.flow / 1e8).toFixed(2) + "亿") + "</td>" +
          "<td>" + (c.signals.length ? c.signals.map(k => '<span class="sigtag ' + Signals.TYPES[k].level + '">' + Signals.TYPES[k].label + "</span>").join("") : "—") + "</td>" +
          '<td class="aahint">' + esc((c.note || "").slice(0, 40)) + "</td></tr>").join("")
          : '<tr><td colspan="8" class="aahint">该股所在链暂无其它候选（或全部已在持仓中）</td></tr>') +
        "</tbody></table></div>";
    });
    /* ★ 底部说明里的数字也一律从数据文件来（`cyq_data.js` 的 `CYQ_META.risk`）：
     * 未加载筹码包时退成"不含数字"的句子，等 cyqRepaint() 重画后再补上 —— 前端不写死阈值/回撤数字。 */
    const RH = (typeof CYQ_META !== "undefined" && CYQ_META && CYQ_META.risk) ? CYQ_META.risk : null;
    h += `<div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:10px;">
      · 成本价/股数改成 0 或留空表示未填，该股不参与汇总（但止损价仍生效）；「目标价」可自设（留空则决策视图按 成本×1.1 显示）<br>
      · <b>距止损</b> = 现价 / 止损价 − 1，小于 3% 标红；现价 ≤ 止损价时进入预警条<br>
      · <b>同链候选</b> 由 presets.js 产业链成员 + 今日信号清单算出，只用于横向对比，不代表建议买入<br>
      · <b>筹码获利盘提示</b> 来自证据台账 <b>${RH && RH.ledger ? esc(RH.ledger) : "L26"}</b>（风控结论）：获利盘 ≥${RH && RH.wHigh != null ? RH.wHigh : 90}% 时历史上 10 日内双向波动同时放大${
        RH && RH.mae != null ? `（平均最深回撤 ${RH.mae}% vs 全池 ${RH.maePool}%）` : ""}⇒ 建议收紧止损/降低加仓幅度，<b>不是看跌信号</b>、也不进预警与排序<br>
      · 数据保存在服务器 <code>positions.json</code>（PC 与手机同步），服务器不可用时退回浏览器本地存储</div>`;
  }
  box.innerHTML = h;
}
function renderPosChip() {
  const btn = document.getElementById("posBtn");
  if (!btn) return;
  const s = posSummary();
  /* 服务端告警角标：页面开着时也能看到"服务端推给你了哪些"（30 分钟内） */
  const srv = (window.__srvAlerts || []).filter(x => x.level === "down");
  const srvBadge = srv.length ? ' <span class="srvdot" title="服务端告警 ' + srv.length + ' 条：' + esc(srv.slice(0, 3).map(x => x.name + " " + x.label).join("、")) + '">🔔' + srv.length + "</span>" : "";
  if (!positions.length) { btn.innerHTML = "💼 持仓" + srvBadge; return; }
  const sign = s.pnl >= 0 ? "+" : "-";
  btn.innerHTML = "💼 持仓 " + positions.length + " 只 <b class=\"" + (s.pnl > 0 ? "up" : s.pnl < 0 ? "down" : "flat") + "\">" + sign + Math.abs(s.pnlPct).toFixed(1) + "%</b>" + srvBadge;
}
