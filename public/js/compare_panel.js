/* =============================================================================
 * compare_panel.js — 「📊 多日对比」面板（模型 / 渲染 / 交互 / 懒加载；桌面与手机共用）
 *
 * 旧实现整块在 `dashboard_app.js:460-667`，2026-11-12 实测：**只有 3 天可选**（20 天里 17 天被
 * "窗口最大池"误判 partial）、榜单标题把 top:20 的截断值当真实条数（实为 81/234/1672）、
 * `pickPair` 回退提示被丢掉、「↻ 重载数据」因包是 `const` 而实际无效（deploy.md L188）。
 * 本轮（不改选股/信号/告警、不新增接口）：per-day 覆盖口径 ⇒ 20/20 天可选；两日真实条数+可调阈值；
 * 区间累计（3/5/10/20 存档日）；任意榜行 → 个股逐日轨迹（SVG，零新请求）。
 * 数据：`history_recent.js`（按需加载）；判定口径仍由 `history_core.js` 守（无效行/partial/交集）。
 * ⚠ 全局名是 `HistCore`（写成 HistoryCore ⇒ 连续资金流恒 0 只，见 signals_view.js）。
 * 对外：window.ComparePanel / comparePanelAct / renderCompareModal / loadCompare /
 * loadHistoryPack / cmpJump / openCompareM；Node：module.exports 纯函数（不触 DOM）。
 * ==========================================================================*/
"use strict";

/* ==================== ① 状态 ==================== */
let cmpIndex = null, cmpLoadErr = "", cmpLoading = false;
let cmpCache = null;                       /* {key, index}：HistCore 索引缓存（包不吃变就不重建） */
let cmpSignals = null;                     /* Signals 注入（Node 单测给；浏览器默认全局） */
let cmpCoreRef = null;                     /* HistCore 注入（Node 单测给；浏览器默认 window.HistCore） */
function cmpCore() { return cmpCoreRef || (typeof window !== "undefined" && window.HistCore ? window.HistCore : null); }
const histWaiters = [];
const CMP_UI = {
  tab: "delta", today: "auto", prev: "auto", from: "auto", to: "auto",
  minFlowYi: 0.2, limit: 20, code: null, hostId: "cmpBody", mobile: false, findErr: ""
};

/* ==================== ② 格式化 ==================== */
function cmpEsc0(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
/* 与 ui_core 的 `cls` 同一阈值（0.0001 视为平），Node 单测不依赖全局 */
function cmpCls(v) {
  const n = (typeof v === "number" && isFinite(v)) ? v : null;
  return n == null ? "" : (n > 0.0001 ? "up" : (n < -0.0001 ? "down" : "flat"));
}
function cmpNum(v) { return (typeof v === "number" && isFinite(v)) ? v : null; }
function cmpDate(d) {
  const s = String(d == null ? "" : d).replace(/\D/g, "");
  return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : String(d || "");
}
function cmpYi(v, plus) {
  const n = cmpNum(v);
  if (n == null) return "—";
  return (plus && n > 0 ? "+" : "") + (n / 1e8).toFixed(2) + "亿";
}
function cmpPct(v, plus) {
  const n = cmpNum(v);
  if (n == null) return "—";
  return (plus && n > 0 ? "+" : "") + n.toFixed(2) + "%";
}
function cmpPct1(v) {
  const n = cmpNum(v);
  return n == null ? "—" : n.toFixed(2) + "%";
}
function cmpCard(k, v, cls, sub) {
  return '<div class="poscard"><div class="k">' + cmpEsc0(k) + '</div><div class="v ' + (cls || "") + '">' +
    v + '</div>' + (sub ? '<div class="code">' + sub + '</div>' : "") + '</div>';
}

/* ==================== ③ 模型（纯函数） ==================== */

/* 包（紧凑数组）→ history_core 需要的对象形态。
 * ★ per-day pool：该日自己的 有效行+无效行。旧实现用**窗口最大 count** 当每天 pool，
 *   股票池从 1544 扩到 2203 后，17/20 天被误判 partial 并从下拉里隐藏（2026-11-12 实测）。 */
function cmpNormalize(bundle) {
  return (bundle || []).map(d => {
    const stocks = {};
    Object.keys(d.rows || {}).forEach(c => {
      const r = d.rows[c];
      stocks[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
    });
    const pool = (cmpNum(d.count) || 0) + (cmpNum(d.invalid) || 0);
    return { date: d.date, stocks: stocks, partial: d.partial === true, nonTrade: d.nonTrade === true, coverage: { pool: pool }, _backfill: d.backfilled ? {} : null };
  });
}

/* 索引（带缓存）：同一个包只 buildIndex 一次 */
function cmpIndexOf() {
  const key = (cmpIndex && cmpIndex.length) ? cmpIndex.length + ":" + cmpIndex[cmpIndex.length - 1].date : "";
  if (cmpCache && cmpCache.key === key) return cmpCache.index;
  const HC = cmpCore();
  const index = HC.buildIndex(cmpIndex);
  cmpCache = { key: key, index: index };
  return index;
}

/* 最近两个**完整**截面（面板默认值用；`history_core.pickPair` 的 95%-of-max 规则在池扩容后
 * 会把所有旧日期排除、只剩 1 天 ⇒ 面板不再用它，但 CLI 仍用，行为不变）。 */
function cmpAutoPair(index) {
  const n = index.length;
  if (n < 2) return { today: Math.max(0, n - 1), prev: 0, degraded: true };
  const ok = [];
  for (let i = 0; i < n; i++) if (!index[i].partial) ok.push(i);
  const today = ok.length >= 2 ? ok[ok.length - 1] : n - 1;
  const prev = ok.length >= 2 ? ok[ok.length - 2] : n - 2;
  return { today: today, prev: prev, degraded: !!(index[today].partial || index[prev].partial) };
}
function cmpPrevOf(index, ti) {
  for (let i = ti - 1; i >= 0; i--) { if (!index[i].partial) return i; }
  return Math.max(0, ti - 1);
}function cmpResolvePair(index) {
  const n = index.length, auto = cmpAutoPair(index);
  let ti = CMP_UI.today === "auto" ? auto.today : parseInt(CMP_UI.today, 10);
  if (!(ti >= 0 && ti < n)) ti = auto.today;
  let pi = CMP_UI.prev === "auto" ? null : parseInt(CMP_UI.prev, 10);
  if (pi == null || !(pi >= 0 && pi < n) || pi >= ti) pi = cmpPrevOf(index, ti);
  if (pi === ti) pi = Math.max(0, ti - 1);
  return { ti: ti, pi: pi, degraded: !!(index[ti].partial || index[pi].partial) };
}
function cmpResolveRange(index) {
  const n = index.length;
  let to = CMP_UI.to === "auto" ? n - 1 : parseInt(CMP_UI.to, 10);
  if (!(to >= 0 && to < n)) to = n - 1;
  let from = CMP_UI.from === "auto" ? Math.max(0, to - 4) : parseInt(CMP_UI.from, 10);
  if (!(from >= 0 && from < n)) from = Math.max(0, to - 4);
  if (from > to) { const t = from; from = to; to = t; }
  if (from === to) from = Math.max(0, to - 1);
  return { from: from, to: to };
}

/* 相邻存档之间"工作日无存档"的日期（节假日也可能落在里面 ⇒ 文案如实说"工作日"，不宣称是漏抓） */
function cmpGaps(index) {
  const out = [], set = {};
  index.forEach(d => { set[d.date] = 1; });
  const ymd = dt => dt.getUTCFullYear() + String(dt.getUTCMonth() + 1).padStart(2, "0") + String(dt.getUTCDate()).padStart(2, "0");
  for (let i = 1; i < index.length; i++) {
    const a = String(index[i - 1].date), b = String(index[i].date);
    const t = new Date(Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)));
    const end = new Date(Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8)));
    for (t.setUTCDate(t.getUTCDate() + 1); t < end; t.setUTCDate(t.getUTCDate() + 1)) {
      const s = ymd(t), dow = t.getUTCDay();
      if (dow >= 1 && dow <= 5 && !set[s]) out.push(s);
    }
  }
  return out;
}

/* 区间聚合：只对"区间末日仍在池里"的标的算；口径全部写在返回对象里供界面展示 */
function cmpRangeAgg(index, i0, i1) {
  const days = index.slice(i0, i1 + 1);
  const N = days.length;
  const need = Math.max(2, Math.ceil(N * 0.8));
  const last = days[N - 1];
  const out = [];
  Object.keys(last.byCode).forEach(code => {
    const lr = last.byCode[code];
    let flow = 0, flowDays = 0, rowDays = 0, amount = 0, chgF = 1, chgDays = 0, upDays = 0;
    let name = lr.name || code;
    days.forEach(d => {
      const r = d.byCode[code];
      if (!r) return;
      rowDays++;
      if (r.name) name = r.name;
      if (r.mainFlow != null) { flow += r.mainFlow; flowDays++; }
      if (r.amount != null) amount += r.amount;
      if (r.chg != null) { chgF *= (1 + r.chg / 100); chgDays++; if (r.chg > 0) upDays++; }
    });
    out.push({
      code: code, name: name, flow: flow, flowDays: flowDays, rowDays: rowDays, amount: amount,
      chg: chgDays ? (chgF - 1) * 100 : null, chgDays: chgDays, upDays: upDays,
      lastFlow: lr.mainFlow != null ? lr.mainFlow : null, lastPct: lr.mainPct != null ? lr.mainPct : null
    });
  });
  return { days: days, N: N, need: need, last: last, lastCount: out.length, rows: out };
}
function cmpEligible(agg, kind) {
  const need = agg.need;
  return agg.rows.filter(r => kind === "chg" ? (r.chgDays >= need && r.chg != null) : (r.flowDays >= need));
}

/* 逐日序列（含缺行；缺行日给 missing:true，柱/线在那里断开） */
function cmpSeriesOf(index, code, i0, i1) {
  const rows = [];
  let runSign = 0, runDays = 0;
  index.slice(i0, i1 + 1).forEach(d => {
    const r = d.byCode[code];
    if (!r) { rows.push({ date: d.date, missing: true }); runSign = 0; runDays = 0; return; }
    const f = r.mainFlow == null ? null : r.mainFlow;
    const s = (f == null || f === 0) ? 0 : (f > 0 ? 1 : -1);
    if (s === 0) { runSign = 0; runDays = 0; }
    else if (s === runSign) { runDays++; }
    else { runSign = s; runDays = 1; }
    rows.push({
      date: d.date, price: r.price, chg: r.chg, flow: f, pct: r.mainPct, amount: r.amount,
      bf: r.bf === 1, runSign: runSign, runDays: runDays, missing: false
    });  });
  return rows;
}

/* 截至 iTo 的连续净流入/流出 —— **复用 signals_core.flowStreak（唯一实现）**，不写第二份。
 * 拿不到 Signals（Node 单测没注入）时返回 null，界面显示「—」而不是 0。 */
function cmpStreakOf(index, iTo, code, sig) {
  const S = sig || cmpSignals || (typeof Signals !== "undefined" ? Signals : null);
  if (!S || typeof S.flowStreak !== "function") return null;
  return S.flowStreak(index.slice(0, iTo + 1), code, 0.2e8);
}
function cmpStreakText(st) {
  if (!st || !st.days) return "—";
  return (st.sign > 0 ? "↑" : "↓") + st.days;
}

/* 进出榜：多出来的 N 只里，有多少在**窗口更早的存档**出现过（更像补回，而不是池扩张） */
function cmpEnteredSplit(index, iToday, iPrev, entered) {
  const early = {};
  for (let i = 0; i < iPrev; i++) Object.keys(index[i].byCode).forEach(c => { early[c] = 1; });
  let seen = 0, never = 0;
  (entered || []).forEach(x => { if (early[x.code]) seen++; else never++; });
  return { seen: seen, never: never };
}

/* 两日 KPI */
function cmpKpiDelta(index, ti, pi, view) {
  const A = index[ti].byCode, B = index[pi].byCode;
  let n = 0, sNow = 0, sPrev = 0;
  Object.keys(A).forEach(c => {
    const a = A[c], b = B[c];
    if (!a || !b) return;
    if (a.mainFlow != null && b.mainFlow != null) { n++; sNow += a.mainFlow; sPrev += b.mainFlow; }
  });
  let up = 0, dn = 0, flat = 0;
  const chgs = [];
  Object.keys(A).forEach(c => { const g = A[c].chg; if (g == null) return; chgs.push(g); if (g > 0) up++; else if (g < 0) dn++; else flat++; });
  chgs.sort((a, b) => a - b);
  return {
    comparable: view.comparable, flowN: n, sNow: sNow, sPrev: sPrev, dFlow: sNow - sPrev,
    up: up, dn: dn, flat: flat, med: chgs.length ? chgs[Math.floor(chgs.length / 2)] : null,
    turnIn: view.turnIn.length, turnOut: view.turnOut.length
  };
}

/* 区间 KPI（连续 ≥3 日家数用 flowStreak 扫一遍 eligible） */
function cmpKpiRange(index, i0, i1, agg) {
  const eligible = cmpEligible(agg, "flow");
  let sum = 0, inN = 0, outN = 0, streak3 = 0;
  eligible.forEach(r => {
    sum += r.flow;
    if (r.flow > 0) inN++; else if (r.flow < 0) outN++;
    const st = cmpStreakOf(index, i1, r.code);
    if (st && st.sign > 0 && st.days >= 3) streak3++;
  });
  const chgs = cmpEligible(agg, "chg").map(r => r.chg).sort((a, b) => a - b);
  return {
    flowN: eligible.length, sum: sum, inN: inN, outN: outN, streak3: streak3,
    med: chgs.length ? chgs[Math.floor(chgs.length / 2)] : null, chgN: chgs.length,
    lastCount: agg.lastCount, need: agg.need
  };
}

/* ==================== ④ 渲染 ==================== */
function cmpDateSelect(id, act, cur, index, opts) {
  const o = opts || {};
  let h = '<select id="' + id + '" data-act="comparePanelAct" data-arg="[&quot;' + act + '&quot;,&quot;@value&quot;]" title="' + cmpEsc0(o.title || "") + '">';
  if (o.auto) h += '<option value="auto"' + (cur == null ? " selected" : "") + '>' + cmpEsc0(o.auto) + '</option>';
  for (let i = index.length - 1; i >= 0; i--) {
    if (o.max != null && i > o.max) continue;
    const d = index[i];
    h += '<option value="' + i + '"' + (cur === i ? " selected" : "") + '>' + cmpDate(d.date) +
      " · " + d.count + " 只" + (d.partial ? "（partial）" : "") + '</option>';
  }
  return h + '</select>';
}
function cmpTimeStrip(index) {
  const last = index[index.length - 1], first = index[0];
  const complete = index.filter(d => !d.partial).length;
  const gaps = cmpGaps(index);
  const parts = [
    "存档 " + index.length + " 天（" + cmpDate(first.date) + " ~ " + cmpDate(last.date) + "）",
    "最近 " + cmpDate(last.date) + "（" + last.count + " 只）",
    "完整截面 " + complete + "/" + index.length
  ];
  if (gaps.length) parts.push("工作日缺档 " + gaps.length + " 处（" + gaps.slice(0, 3).map(cmpDate).join("、") +
    (gaps.length > 3 ? "…" : "") + "）");
  return '<div class="cmptime">' + cmpEsc0(parts.join(" · ")) +
    '　·　连续天数按<b>存档日</b>计，缺档日不补</div>';
}
function cmpTabs() {
  const b = (k, t) => '<button class="' + (CMP_UI.tab === k ? "active" : "") +
    '" data-act="comparePanelAct" data-arg="[&quot;tab&quot;,&quot;' + k + '&quot;]">' + t + '</button>';
  return '<div class="tabs cmptabs">' + b("delta", "两日变化") + b("range", "区间累计") + '</div>';
}

/* 一张榜：桌面表格 / 手机卡片；cols = [{k, cell(x)=>{v,cls}}] */
function cmpTable(title, rows, cols, o) {
  const esc = o.esc || cmpEsc0;
  const limit = o.limit == null ? 20 : o.limit;
  const shown = rows.slice(0, limit);
  const btn = o.csv ? ' <button class="cmpcsv" data-act="comparePanelAct" data-arg="[&quot;csv&quot;,&quot;' +
    o.csv + '&quot;]" title="导出该榜全部（不只是显示的前 N 条）">⬇ CSV</button>' : "";
  let h = '<div class="aasec">' + esc(title) + '（共 ' + rows.length + ' 只' +
    (shown.length < rows.length ? " · 显示前 " + shown.length : "") + '）' + btn + '</div>';
  if (!rows.length) return h + '<div class="fempty">' + esc(o.empty || "（无）") + '</div>';
  const arg = x => '[&quot;stock&quot;,&quot;' + esc(x.code) + '&quot;]';
  if (CMP_UI.mobile) {
    shown.forEach(x => {
      const cells = cols.map(c => { const z = c.cell(x); return c.k + " " + z.v; });
      h += '<div class="cmpitem" data-act="comparePanelAct" data-arg="' + arg(x) +
        '" title="点击看该股逐日轨迹"><div class="r1"><b>' + esc(x.name || x.code) +
        '</b> <span class="code">' + esc(x.code) + '</span></div><div class="r2">' +
        esc(cells.slice(0, 4).join(" · ")) + '</div></div>';
    });
    return h;
  }
  h += '<table class="postbl cmpmin"><thead><tr><th>名称</th><th>代码</th>' + cols.map(c => '<th>' + esc(c.k) + '</th>').join("") + '</tr></thead><tbody>';
  shown.forEach(x => {
    h += '<tr class="cmpRow" data-act="comparePanelAct" data-arg="' + arg(x) +
      '" title="点击看该股逐日轨迹"><td>' + esc(x.name || x.code) + '</td><td class="code">' + esc(x.code) + '</td>' +
      cols.map(c => { const z = c.cell(x); return '<td class="' + (z.cls || "") + '">' + esc(z.v) + '</td>'; }).join("") +
      '</tr>';
  });
  return h + '</tbody></table>';
}

/* 两日变化 tab */
function cmpDeltaHtml(index) {
  const p = cmpResolvePair(index), ti = p.ti, pi = p.pi;
  if (ti === pi) return '<div class="fempty">只有 1 天可用存档，暂无法对比（可先运行 node src/server/history_backfill.js 补齐历史）</div>';
  const HC = cmpCore();
  if (!HC) return '<div class="fempty">history_core.js 未加载（检查脚本标签与 STATIC_ALLOW 白名单）</div>';
  const view = HC.compare(index, ti, pi, { top: 1e9, guard: false, minFlowYi: CMP_UI.minFlowYi });
  if (!view.ok) return '<div class="fempty">' + cmpEsc0(view.reason || "无法对比") + '</div>';
  const k = cmpKpiDelta(index, ti, pi, view);
  const minY = CMP_UI.minFlowYi;
  const selMin = '<select data-act="comparePanelAct" data-arg="[&quot;minFlow&quot;,&quot;@value&quot;]" title="资金反转的最小量级">' +
    [0.2, 0.5, 1].map(v => '<option value="' + v + '"' + (Math.abs(CMP_UI.minFlowYi - v) < 1e-9 ? " selected" : "") + '>反转 ≥ ' + v + ' 亿</option>').join("") + '</select>';
  const selLim = '<select data-act="comparePanelAct" data-arg="[&quot;limit&quot;,&quot;@value&quot;]" title="每张榜最多显示多少行">' +
    [20, 50, 1000].map(v => '<option value="' + v + '"' + (CMP_UI.limit === v ? " selected" : "") + '>' + (v === 1000 ? "显示全部" : "显示 " + v) + '</option>').join("") + '</select>';
  let h = '<div class="aasec">对比区间</div>';
  h += '<div class="fbar2">' +
    cmpDateSelect("cmpToday", "today", CMP_UI.today === "auto" ? null : ti, index, { auto: "今日：自动选最近完整截面", title: "选择对比区间的“今天”" }) +
    cmpDateSelect("cmpPrev", "prev", CMP_UI.prev === "auto" ? null : pi, index, { auto: "对比日：自动选上一完整截面", title: "选择对比基准日（必须早于今日）", max: ti - 1 }) +
    selMin + selLim + '</div>';
  const chip = (t, v) => '<span class="chip sig" data-act="comparePanelAct" data-arg="[&quot;prevOffset&quot;,&quot;' + v + '&quot;]" title="把对比日设为今日往前 ' + (-v) + ' 个存档日">' + t + '</span>';
  h += '<div class="chips cmpchips">对比日：' + chip("上一日", "-1") + chip("5 日前", "-5") + chip("10 日前", "-10") + '</div>';
  h += '<div class="possum cmpkpi">' +
    cmpCard("可比标的", k.comparable + " 只", "", "今日 " + index[ti].count + " 只 · 覆盖 " +
      (index[ti].count ? ((k.comparable / index[ti].count) * 100).toFixed(0) : "0") + "%") +
    cmpCard("可比合计净额", cmpYi(k.sNow), cmpCls(k.sNow), "昨 " + cmpYi(k.sPrev) + " · 变化 " + cmpYi(k.dFlow, true)) +
    cmpCard("涨跌家数", '<span class="up">↑' + k.up + '</span> <span class="down">↓' + k.dn + '</span>', "",
      "平 " + k.flat + " · 中位 " + cmpPct(k.med, true)) +
    cmpCard("资金反转", "转正 " + k.turnIn, "up", "转负 " + k.turnOut + " · 阈值 " + minY + " 亿") +
    '</div>';
  h += cmpReportHtml(view, p.degraded, { index: index, ti: ti, pi: pi, limit: CMP_UI.limit });
  return h;
}

/* 报告：三张榜 + 进出榜（保留原函数名与「不代表真实变化」契约，test_dashboard 8f 直接调） */
function cmpReportHtml(view, degraded, opts) {
  const o = opts || {};
  const index = o.index || [], ti = o.ti, pi = o.pi;
  const limit = o.limit == null ? 20 : o.limit;
  const minY = CMP_UI.minFlowYi;
  const A = index[ti] ? index[ti].byCode : {}, B = index[pi] ? index[pi].byCode : {};
  const en = x => Object.assign({}, x, { pct: (A[x.code] || {}).mainPct, chg: (A[x.code] || {}).chg, prevChg: (B[x.code] || {}).chg });
  const flowCols = [
    { k: "昨日", cell: x => ({ v: cmpYi(x.prev), cls: cmpCls(x.prev) }) },
    { k: "今日", cell: x => ({ v: cmpYi(x.now), cls: cmpCls(x.now) }) },
    { k: "变化", cell: x => ({ v: cmpYi(x.delta, true), cls: cmpCls(x.delta) }) },
    { k: "今日净额占比", cell: x => ({ v: cmpPct1(x.pct), cls: cmpCls(x.pct) }) },
    { k: "今日涨跌", cell: x => ({ v: cmpPct(x.chg, true), cls: cmpCls(x.chg) }) }
  ];
  let h = degraded ? '<div class="hwarn">⚠ 所选日期中有 partial（覆盖不足/非交易日）：结论仅供参考，残缺日不参与自动选择</div>' : "";
  h += cmpTable("资金由流出转净流入 Top", view.turnIn.map(en), flowCols,
    { limit: limit, csv: "turnIn", esc: o.esc, cls: o.cls, empty: "没有满足「昨日净流出、今日净流入 ≥" + minY + " 亿」的标的" });
  h += cmpTable("资金由流入转净流出 Top", view.turnOut.map(en), flowCols,
    { limit: limit, csv: "turnOut", esc: o.esc, cls: o.cls, empty: "没有满足「昨日净流入、今日净流出 ≥" + minY + " 亿」的标的" });
  h += cmpTable("涨幅改善 Top", view.chgJump.map(en), [
    { k: "昨日涨跌", cell: x => ({ v: cmpPct(x.prev, true), cls: cmpCls(x.prev) }) },
    { k: "今日涨跌", cell: x => ({ v: cmpPct(x.now, true), cls: cmpCls(x.now) }) },
    { k: "改善", cell: x => ({ v: (x.delta > 0 ? "+" : "") + x.delta.toFixed(2) + "pp", cls: cmpCls(x.delta) }) },
    { k: "今日净额", cell: x => ({ v: cmpYi(A[x.code] && A[x.code].mainFlow), cls: cmpCls(A[x.code] && A[x.code].mainFlow) }) }
  ], { limit: limit, csv: "chgJump", esc: o.esc, cls: o.cls, empty: "没有可比的涨跌数据" });
  if (view.churnReliable !== false) {
    h += cmpTable("今日新进有效数据", view.entered.map(en), [
      { k: "今日净额", cell: x => ({ v: cmpYi(A[x.code] && A[x.code].mainFlow), cls: cmpCls(A[x.code] && A[x.code].mainFlow) }) },
      { k: "今日涨跌", cell: x => ({ v: cmpPct(x.chg, true), cls: cmpCls(x.chg) }) }
    ], { limit: limit, esc: o.esc, cls: o.cls, empty: "今日没有新进有效数据的标的" });
    h += cmpTable("今日变为无效/缺失", view.left.map(en), [
      { k: "昨日净额", cell: x => ({ v: cmpYi(B[x.code] && B[x.code].mainFlow), cls: cmpCls(B[x.code] && B[x.code].mainFlow) }) },
      { k: "昨日涨跌", cell: x => ({ v: cmpPct(x.prevChg, true), cls: cmpCls(x.prevChg) }) }
    ], { limit: limit, esc: o.esc, cls: o.cls, empty: "今日没有变为无效/缺失的标的" });
  } else {
    const split = cmpEnteredSplit(index, ti, pi, view.entered);
    const prevN = index[pi] ? index[pi].count : view.prev.count;
    const todayN = index[ti] ? index[ti].count : view.today.count;
    const ratio = (Math.min(prevN, todayN) / Math.max(1, Math.max(prevN, todayN))).toFixed(2);
    h += '<div class="hwarn">⚠ 两日覆盖量级差异过大（' + prevN + " vs " + todayN + "，比 " + ratio +
      '）："新进/掉榜"<b>不代表真实变化，已省略</b>。<br>今日档案多出 <b>' + view.entered.length +
      '</b> 只（其中 <b>' + split.seen + '</b> 只在本窗口更早存档出现过 ⇒ 更像数据补齐；<b>' + split.never +
      '</b> 只窗口内从未出现 ⇒ 更像池扩张/新入池）；少 <b>' + view.left.length + '</b> 只。</div>';
  }
  h += '<div class="note">💡 用法：<b>资金由流出转净流入</b> = 昨天净流出、今天净流入（且量级 ≥' + minY +
    ' 亿），是"资金刚开始回来"；<b>涨幅改善</b>用于发现同链里今天强于昨天的标的；点任意行看它的逐日轨迹。' +
    '口径：只统计<b>两日都有有效数据</b>的标的（price≤0 剔除）；进出榜在覆盖量级差异 >20% 时不出结论。' +
    '数据源：每日快照存档，由 <b>history_export.js</b> 打包、<b>history_core.js</b> 守口径。</div>';
  return h;
}

/* 区间累计 tab */
function cmpRangeHtml(index) {
  const r = cmpResolveRange(index), from = r.from, to = r.to;
  if (from === to) return '<div class="fempty">区间至少需要 2 个存档日</div>';
  const agg = cmpRangeAgg(index, from, to);
  const k = cmpKpiRange(index, from, to, agg);
  const inRows = cmpEligible(agg, "flow").slice().sort((a, b) => b.flow - a.flow);
  const outRows = cmpEligible(agg, "flow").slice().sort((a, b) => a.flow - b.flow);
  const chgRows = cmpEligible(agg, "chg").slice().sort((a, b) => b.chg - a.chg);
  const divRows = cmpEligible(agg, "flow").filter(x => x.flow < 0 && x.chg != null && x.chg > 0)
    .sort((a, b) => a.flow - b.flow).slice(0, 10);
  const chip = (t, n) => '<span class="chip sig" data-act="comparePanelAct" data-arg="[&quot;range&quot;,&quot;' + n + '&quot;]" title="最近 ' + n + ' 个存档日">' + t + '</span>';
  let h = '<div class="aasec">累计区间</div>';
  h += '<div class="fbar2">' +
    cmpDateSelect("cmpFrom", "from", CMP_UI.from === "auto" ? null : from, index, { auto: "起：自动（区间末日往前 5 日）", title: "区间起始存档日" }) +
    cmpDateSelect("cmpTo", "to", CMP_UI.to === "auto" ? null : to, index, { auto: "止：自动（最近存档日）", title: "区间结束存档日" }) +
    '<select data-act="comparePanelAct" data-arg="[&quot;limit&quot;,&quot;@value&quot;]" title="每张榜最多显示多少行">' +
    [20, 50, 1000].map(v => '<option value="' + v + '"' + (CMP_UI.limit === v ? " selected" : "") + '>' + (v === 1000 ? "显示全部" : "显示 " + v) + '</option>').join("") + '</select></div>';
  h += '<div class="chips cmpchips">' + chip("近 3 日", "3") + chip("近 5 日", "5") + chip("近 10 日", "10") + chip("近 20 日", "20") + '</div>';
  h += '<div class="possum cmpkpi">' +
    cmpCard("区间", cmpDate(agg.days[0].date) + " ~ " + cmpDate(agg.last.date), "", agg.N + " 个存档日 · 覆盖门槛 " + agg.need + " 天") +
    cmpCard("参与标的", k.flowN + " 只", "", "末日有效 " + k.lastCount + " 只 · 资金有效 ≥" + k.need + " 天") +
    cmpCard("区间合计净额", cmpYi(k.sum), cmpCls(k.sum), "净流入 " + k.inN + " 只 · 净流出 " + k.outN + " 只") +
    cmpCard("区间中位涨跌", cmpPct(k.med, true), cmpCls(k.med), "红盘/共 " + k.chgN + " 只 · 连续净流入≥3 日 " + k.streak3 + " 只") +
    '</div>';
  const cells = [
    { k: "累计净额", cell: x => ({ v: cmpYi(x.flow), cls: cmpCls(x.flow) }) },
    { k: "有效天", cell: x => ({ v: x.flowDays + "/" + agg.N, cls: "" }) },
    { k: "连续", cell: x => ({ v: cmpStreakText(cmpStreakOf(index, to, x.code)), cls: "" }) },
    { k: "区间涨跌", cell: x => ({ v: cmpPct(x.chg, true), cls: cmpCls(x.chg) }) },
    { k: "资金/成交额", cell: x => ({ v: x.amount > 0 ? (x.flow / x.amount * 100).toFixed(2) + "%" : "—", cls: "" }) },
    { k: "红盘天", cell: x => ({ v: x.upDays + "/" + x.chgDays, cls: "" }) }
  ];
  h += cmpTable("区间净流入 Top", inRows, cells, { limit: CMP_UI.limit, csv: "rangeIn", empty: "没有资金有效天达标的标的（可能是资金字段缺失）" });
  h += cmpTable("区间净流出 Top", outRows, cells, { limit: CMP_UI.limit, csv: "rangeOut", empty: "没有资金有效天达标的标的（可能是资金字段缺失）" });
  h += cmpTable("区间涨幅 Top", chgRows, [
    { k: "区间涨跌", cell: x => ({ v: cmpPct(x.chg, true), cls: cmpCls(x.chg) }) },
    { k: "累计净额", cell: x => ({ v: cmpYi(x.flow), cls: cmpCls(x.flow) }) },
    { k: "有效天", cell: x => ({ v: x.flowDays + "/" + agg.N, cls: "" }) },
    { k: "红盘天", cell: x => ({ v: x.upDays + "/" + x.chgDays, cls: "" }) }
  ], { limit: CMP_UI.limit, csv: "rangeChg", empty: "没有涨跌有效天达标的标的" });
  if (divRows.length) {
    h += cmpTable("⚠ 资金-价格背离（区间涨、资金净流出）", divRows, [
      { k: "区间涨跌", cell: x => ({ v: cmpPct(x.chg, true), cls: cmpCls(x.chg) }) },
      { k: "累计净额", cell: x => ({ v: cmpYi(x.flow), cls: cmpCls(x.flow) }) },
      { k: "有效天", cell: x => ({ v: x.flowDays + "/" + agg.N, cls: "" }) }
    ], { limit: 10, empty: "" });
    h += '<div class="note" style="margin-top:0;">⚠ 背离是<b>描述性标记</b>（未经回测），不参与排序/信号/预警。</div>';
  }
  h += '<div class="note">💡 口径：区间 = 选中的 <b>' + agg.N + ' 个存档日</b>；累计净额 = 逐日 `mainFlow` 相加；' +
    '区间涨跌 = 逐日涨跌幅<b>复利</b>；只列「区间末日仍在池里 且 有效天 ≥' + agg.need + '」的标的；' +
    '<b>—</b> 表示没有数据（不是 0）。连续天数截至区间末日，用 `Signals.flowStreak`（唯一实现）。</div>';
  return h;
}

/* 个股轨迹（从任意榜行点进来） */
function cmpSparkSvg(series) {
  const W = 640, H = 120, P = 8;
  const prices = series.map(r => r.missing ? null : r.price).filter(x => x != null && x > 0);
  const flows = series.map(r => r.missing ? null : r.flow).filter(x => x != null);
  if (!prices.length && !flows.length) return "";
  const mn = prices.length ? Math.min.apply(null, prices) : 0, mx = prices.length ? Math.max.apply(null, prices) : 0;
  const x = i => P + (W - 2 * P) * (series.length <= 1 ? 0.5 : i / (series.length - 1));
  const y = v => P + (H - 2 * P) * (1 - (v - mn) / ((mx - mn) || 1));
  let line = "", started = false;
  series.forEach((r, i) => {
    if (r.missing || r.price == null) { started = false; return; }
    line += (started ? "L" : "M") + x(i).toFixed(1) + " " + y(r.price).toFixed(1) + " ";
    started = true;
  });
  const maxAbs = Math.max(1, Math.max.apply(null, flows.map(v => Math.abs(v))));
  const bw = Math.max(1.5, (W - 2 * P) / series.length * 0.55);
  let bars = "";
  series.forEach((r, i) => {
    if (r.missing || r.flow == null) return;
    const hh = Math.abs(r.flow) / maxAbs * (H / 2 - P);
    const yy = r.flow >= 0 ? H / 2 - hh : H / 2;
    bars += '<rect class="' + (r.flow >= 0 ? "pbar upbar" : "pbar downbar") + '" x="' + (x(i) - bw / 2).toFixed(1) +
      '" y="' + yy.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0.6, hh).toFixed(1) + '"></rect>';
  });
  return '<svg class="cmpsvg" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="逐日收盘与主力净额">' + '<line class="pbase" x1="' + P + '" y1="' + (H / 2) + '" x2="' + (W - P) + '" y2="' + (H / 2) + '"></line>' + bars +
    (line ? '<path class="pline" d="' + line.trim() + '"></path>' : "") + '</svg>' +
    '<div class="cmplegend">线=收盘 ' + (prices.length ? mn.toFixed(2) + "~" + mx.toFixed(2) : "—") +
    ' · 柱=主力净额（红入绿出，最大 ±' + (maxAbs / 1e8).toFixed(2) + '亿）</div>';
}
function cmpDetailHtml(index) {
  const code = CMP_UI.code;
  const back = '<div class="fbar2"><button class="secbtn" data-act="comparePanelAct" data-arg="[&quot;back&quot;]">← 返回榜单</button>' +
    '<button class="secbtn" data-act="comparePanelAct" data-arg="[&quot;locate&quot;,&quot;' + cmpEsc0(code || "") + '&quot;]">↗ 在看板中定位</button></div>';
  if (!code) return '<div class="fempty">没有选中标的</div>';
  const series = cmpSeriesOf(index, code, 0, index.length - 1);
  const present = series.filter(r => !r.missing);
  if (!present.length) return back + '<div class="fempty">窗口内没有该标的（' + cmpEsc0(code) + '）的存档</div>';
  const name = (index[index.length - 1].byCode[code] || present[present.length - 1] || {}).name || code;
  let flow = 0, flowDays = 0, chgF = 1, chgDays = 0, amount = 0;
  present.forEach(r => {
    if (r.flow != null) { flow += r.flow; flowDays++; }
    if (r.chg != null) { chgF *= (1 + r.chg / 100); chgDays++; }
    if (r.amount != null) amount += r.amount;
  });
  const st = cmpStreakOf(index, index.length - 1, code);
  let h = back;
  h += '<div class="possum cmpkpi">' +
    cmpCard("区间累计净额", cmpYi(flow), cmpCls(flow), "有效 " + flowDays + "/" + index.length + " 天") +
    cmpCard("截至末日连续", st ? ((st.sign > 0 ? "净流入 " : "净流出 ") + st.days + " 天") : "—", st ? cmpCls(st.sign) : "", st ? "合计 " + cmpYi(st.amount) : "信号内核未加载") +
    cmpCard("窗口涨跌", cmpPct((chgF - 1) * 100, true), cmpCls((chgF - 1) * 100), "复利 " + chgDays + " 天") +
    cmpCard("累计成交额", cmpYi(amount), "", "日均 " + (present.length ? cmpYi(amount / present.length) : "—")) +
    '</div>';
  h += cmpSparkSvg(series);
  h += '<div class="aasec">逐日明细（' + cmpDate(index[0].date) + " ~ " + cmpDate(index[index.length - 1].date) + '，最新在最后）</div>';
  h += '<table class="postbl cmpmin"><thead><tr><th>日期</th><th>收盘</th><th>涨跌</th><th>主力净额</th><th>净额占比</th><th>成交额</th><th>连续</th></tr></thead><tbody>';
  series.forEach((r, i) => {
    const last = i === series.length - 1;
    if (r.missing) { h += '<tr><td>' + cmpDate(r.date) + '</td><td colspan="6" class="fempty">缺档</td></tr>'; return; }
    h += '<tr' + (last ? ' class="curchain"' : "") + '><td>' + cmpDate(r.date) + (last ? " · 最新" : "") + '</td>' +
      '<td>' + (r.price == null ? "—" : r.price.toFixed(2)) + '</td>' +
      '<td class="' + cmpCls(r.chg) + '">' + cmpPct(r.chg, true) + '</td>' +
      '<td class="' + cmpCls(r.flow) + '">' + cmpYi(r.flow) + '</td>' +
      '<td class="' + cmpCls(r.pct) + '">' + cmpPct1(r.pct) + '</td>' +
      '<td>' + cmpYi(r.amount) + '</td>' +
      '<td>' + (r.runSign ? (r.runSign > 0 ? "↑" : "↓") + r.runDays : "—") + (r.bf ? ' <span class="dbadge">回填</span>' : "") + '</td></tr>';
  });
  return h + '</tbody></table>';
}

/* 用法/口径（每次只渲染一份） */
function cmpHelpHtml() {
  return '<div class="note">💡 点任意行 → <b>个股轨迹</b>（逐日行 + 收盘线/净额柱）；顶部搜索框可按代码/名称直接跳。' +
    '两日榜只统计<b>两日都有有效数据</b>的标的；区间榜只列<b>末日有行且覆盖 ≥80%</b> 的标的；<b>—</b> = 没有数据（不是 0）。' +
    '资金-价格背离只做描述性标记，不进信号。数据由 <b>history_export.js</b> 打包、<b>history_core.js</b> 守口径；刚收盘请点「↻ 重载数据」。</div>';
}
/* 搜索框 */
function cmpFindHtml() {
  const msg = CMP_UI.findErr ? '<div class="fempty">' + cmpEsc0(CMP_UI.findErr) + '</div>' : "";
  return '<div class="fbar2"><input id="cmpFind" placeholder="代码/名称 → 个股轨迹" data-act="comparePanelAct" data-arg="[&quot;find&quot;,&quot;@value&quot;]" data-key="Enter" style="min-width:200px;"></div>' + msg;
}

/* ==================== ⑤ 装配 ==================== */
function cmpBuild(deps) {
  const d = deps || {};
  if (typeof d.mobile === "boolean") CMP_UI.mobile = d.mobile;
  if (d.signals) cmpSignals = d.signals;
  if (d.core) cmpCoreRef = d.core;
  else if (typeof window !== "undefined" && window.HistCore) cmpCoreRef = window.HistCore;
  const index = d.index || (cmpIndex ? cmpIndexOf() : []);
  if (!cmpSignals && typeof Signals !== "undefined") cmpSignals = Signals;
  if (index.length < 2) return { html: '<div class="fempty">只有 1 天可用存档，暂无法对比（可先运行 node src/server/history_backfill.js 补齐历史）</div>', index: index };
  let h = cmpTimeStrip(index) + cmpTabs() + cmpFindHtml();
  if (CMP_UI.code) h += cmpDetailHtml(index);
  else if (CMP_UI.tab === "range") h += cmpRangeHtml(index);
  else h += cmpDeltaHtml(index);
  h += cmpHelpHtml();
  return { html: h, index: index };
}

/* ==================== ⑥ 数据包懒加载（唯一入口） ==================== */
function loadHistoryPack(cb, force) {
  if (!force && typeof HISTORY_RECENT !== "undefined" && HISTORY_RECENT && HISTORY_RECENT.length) {
    if (!cmpIndex) cmpIndex = cmpNormalize(HISTORY_RECENT);
    if (cb) cb("");
    return;
  }
  if (cb) histWaiters.push(cb);
  if (cmpLoading) return;
  cmpLoading = true;
  cmpLoadErr = "";
  const s = document.createElement("script");
  /* 不加时间戳：URL 不变才能命中 ETag/304（服务端 no-cache + ETag；347KB→1.9MB 后更值钱） */
  s.src = "history_recent.js";
  const fin = err => {
    cmpLoading = false;
    cmpLoadErr = err || "";
    if (!err) {
      cmpIndex = cmpNormalize(HISTORY_RECENT);
      cmpCache = null;
      /* 多了一包逐日快照 ⇒ 信号索引失效（sigIdx 只按 state.lastOk 的 epoch 缓存） */
      if (typeof sigInvalidate === "function") sigInvalidate();
      if (typeof render === "function") render();
    }
    histWaiters.splice(0).forEach(f => { try { f(cmpLoadErr); } catch (e) { } });
  };
  s.onload = () => {
    if (!window.HistCore) return fin("history_core.js 未加载（检查脚本标签与 STATIC_ALLOW 白名单）");
    if (typeof HISTORY_RECENT === "undefined" || !HISTORY_RECENT || !HISTORY_RECENT.length) return fin("数据包为空");
    fin("");
  };
  s.onerror = () => fin("加载失败：请在有服务的环境下打开，或先执行 node src/server/history_export.js 生成 history_recent.js");
  document.head.appendChild(s);
}

function renderCompareModal(hostId) {
  if (typeof document === "undefined") return;
  const id = hostId || CMP_UI.hostId || "cmpBody";
  const box = document.getElementById(id);
  if (!box) return;
  CMP_UI.hostId = id;
  if (cmpLoadErr) {
    box.innerHTML = '<div class="fempty">' + cmpEsc0(cmpLoadErr) +
      ' <button class="secbtn" data-act="comparePanelAct" data-arg="[&quot;reload&quot;]">重试</button></div>';
    return;
  }
  if (!cmpIndex) {
    box.innerHTML = '<div class="fempty">正在加载多日对比数据（history_recent.js，约 1.9MB）…</div>';
    loadCompare(false);
    return;
  }
  if (!window.HistCore) { box.innerHTML = '<div class="fempty">history_core.js 未加载（检查脚本标签与 STATIC_ALLOW 白名单）</div>'; return; }
  cmpCoreRef = window.HistCore;
  const index = cmpIndexOf();
  if (index.length < 2) { box.innerHTML = '<div class="fempty">只有 1 天可用存档，暂无法对比（可先运行 node src/server/history_backfill.js 补齐历史）</div>'; return; }
  if (!index.some(d => !d.partial)) {
    box.innerHTML = '<div class="fempty">没有完整截面可用于对比（现有 ' + index.length + ' 天都标了 partial）。可先在服务器执行 <b>node src/server/history_backfill.js</b> 补齐历史覆盖。</div>';
    return;
  }
  box.innerHTML = cmpBuild({ mobile: CMP_UI.mobile, index: index }).html;
}
function loadCompare(force) {
  const box = document.getElementById(CMP_UI.hostId || "cmpBody");
  if (force) { cmpIndex = null; cmpCache = null; }
  if (cmpIndex) return renderCompareModal();
  if (box) box.innerHTML = '<div class="fempty">正在加载多日对比数据（history_recent.js，约 1.9MB）…</div>';
  loadHistoryPack(() => renderCompareModal(), force === true);
}

/* ==================== ⑦ 交互 ==================== */
function comparePanelAct(kind, val) {
  const index = cmpIndex ? cmpIndexOf() : [];
  const p = index.length >= 2 ? cmpResolvePair(index) : { ti: 0, pi: 0 };
  switch (kind) {
    case "tab": CMP_UI.tab = val === "range" ? "range" : "delta"; CMP_UI.code = null; CMP_UI.findErr = ""; break;
    case "today": CMP_UI.today = val === "auto" ? "auto" : String(val); CMP_UI.findErr = ""; break;
    case "prev": CMP_UI.prev = val === "auto" ? "auto" : String(val); break;
    case "prevOffset": CMP_UI.prev = String(Math.max(0, p.ti + (parseInt(val, 10) || -1))); break;
    case "from": CMP_UI.from = val === "auto" ? "auto" : String(val); break;
    case "to": CMP_UI.to = val === "auto" ? "auto" : String(val); break;
    case "range": {
      const n = parseInt(val, 10) || 5;
      CMP_UI.to = String(index.length - 1);
      CMP_UI.from = String(Math.max(0, index.length - n));
      break;
    }
    case "minFlow": CMP_UI.minFlowYi = parseFloat(val) || 0.2; break;
    case "limit": CMP_UI.limit = val === "all" ? 1000 : (parseInt(val, 10) || 20); break;
    case "stock": CMP_UI.code = String(val); CMP_UI.findErr = ""; break;
    case "back": CMP_UI.code = null; break;
    case "locate": {
      const code = String(val || "");
      if (CMP_UI.mobile && typeof state !== "undefined") {
        state.search = code;
        if (typeof closeDrawer === "function") closeDrawer();
        if (typeof render === "function") render();
      } else if (typeof cmpJump === "function") cmpJump(code);
      return;
    }
    case "find": {
      const q = String(val || "").trim();
      if (!q || !index.length) return;
      const hit = index[index.length - 1].byCode;
      let code = Object.keys(hit).filter(c => c === q)[0];
      if (!code) code = Object.keys(hit).filter(c => String(hit[c].name || "").indexOf(q) >= 0)[0];
      if (!code) { CMP_UI.findErr = "没有匹配“" + q + "”的标的"; }
      else { CMP_UI.code = code; CMP_UI.findErr = ""; }
      break;
    }
    case "csv": { cmpDownloadCsv(val); return; }
    case "reload": { loadCompare(true); return; }
  }
  if (typeof document === "undefined") return;   /* Node 单测：只核状态迁移，不触 DOM */
  renderCompareModal();
}

/* CSV：BOM + CRLF；每张榜导出**全部**（不是只导显示的前 N 条） */
function cmpCsvText(head, rows) {
  const cell = v => { const s = String(v == null ? "" : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [head.map(cell).join(",")].concat(rows.map(r => r.map(cell).join(","))).join("\r\n") + "\r\n";
}
function cmpCsvOf(kind, rows, meta) {
  const m = meta || {};
  if (kind === "turnIn" || kind === "turnOut") {
    return cmpCsvText(["名称", "代码", "昨日净额(亿)", "今日净额(亿)", "变化(亿)", "今日净额占比(%)", "今日涨跌(%)"],
      (rows || []).map(x => [x.name, x.code, (x.prev / 1e8).toFixed(2), (x.now / 1e8).toFixed(2), (x.delta / 1e8).toFixed(2), x.pct == null ? "" : x.pct.toFixed(2), x.chg == null ? "" : x.chg.toFixed(2)]));
  }
  if (kind === "chgJump") {
    return cmpCsvText(["名称", "代码", "昨日涨跌(%)", "今日涨跌(%)", "改善(pp)", "今日净额(亿)"],
      (rows || []).map(x => [x.name, x.code, x.prev == null ? "" : x.prev.toFixed(2), x.now == null ? "" : x.now.toFixed(2), x.delta.toFixed(2), x.now_flow == null ? "" : (x.now_flow / 1e8).toFixed(2)]));
  }
  if (kind === "rangeIn" || kind === "rangeOut" || kind === "rangeChg") {
    return cmpCsvText(["名称", "代码", "累计净额(亿)", "资金有效天", "区间天", "连续", "区间涨跌(%)", "资金/成交额(%)", "红盘天", "末日净额(亿)"],
      (rows || []).map(x => [x.name, x.code, (x.flow / 1e8).toFixed(2), x.flowDays, m.N, m.index ? cmpStreakText(cmpStreakOf(m.index, m.to, x.code)) : "—",
        x.chg == null ? "" : x.chg.toFixed(2), x.amount > 0 ? (x.flow / x.amount * 100).toFixed(2) : "", x.upDays + "/" + x.chgDays,
        x.lastFlow == null ? "" : (x.lastFlow / 1e8).toFixed(2)]));
  }
  return "";
}
function cmpDownloadCsv(kind) {
  const index = cmpIndexOf();
  let text = "", name = "多日对比.csv";
  if (kind === "turnIn" || kind === "turnOut" || kind === "chgJump") {
    const p = cmpResolvePair(index);
    const HC = cmpCore();
    if (!HC) return;
    const view = HC.compare(index, p.ti, p.pi, { top: 1e9, guard: false, minFlowYi: CMP_UI.minFlowYi });
    const A = index[p.ti].byCode, B = index[p.pi].byCode;
    const en = x => Object.assign({}, x, { pct: (A[x.code] || {}).mainPct, chg: (A[x.code] || {}).chg, now_flow: (A[x.code] || {}).mainFlow });
    const rows = kind === "chgJump" ? view.chgJump.map(en) : (kind === "turnIn" ? view.turnIn : view.turnOut).map(en);
    text = cmpCsvOf(kind, rows);
    name = "多日对比_" + index[p.pi].date + "_" + index[p.ti].date + "_" + kind + ".csv";
  } else {
    const r = cmpResolveRange(index);
    const agg = cmpRangeAgg(index, r.from, r.to);
    const rows = kind === "rangeChg" ? cmpEligible(agg, "chg").slice().sort((a, b) => b.chg - a.chg)
      : cmpEligible(agg, "flow").slice().sort((a, b) => kind === "rangeIn" ? b.flow - a.flow : a.flow - b.flow);
    text = cmpCsvOf(kind, rows, { N: agg.N, index: index, to: r.to });
    name = "多日区间_" + index[r.from].date + "_" + index[r.to].date + "_" + kind + ".csv";
  }
  if (!text) return;
  const blob = new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (e) { } a.remove(); }, 0);
}

/* ==================== ⑧ 跳转（信号面板也用这个全局名） ==================== */
function presetKeyOfCode(code) {
  const keys = Object.keys(PRESETS);
  for (let i = 0; i < keys.length; i++) {
    if (PRESETS[keys[i]].stocks.some(s => s.code === code)) return keys[i];
  }
  return null;
}
function cmpJump(code) {
  const st = allStocks().filter(s => s.code === code)[0];
  if (!st) { alert("该标的已不在股票池中（" + code + "）"); return; }
  const owner = presetKeyOfCode(code);
  if (owner && state.preset !== owner) setPreset(owner);
  if (!watch.includes(code)) { watch.push(code); saveWatch(); }
  state.search = code;
  const si = document.getElementById("search");
  if (si) si.value = code;
  closeModal();
  render();
}

/* ==================== ⑨ 手机端入口（复用移动抽屉，不新建弹窗） ==================== */
function openCompareM() {
  if (typeof openToolM !== "function") return;
  openToolM("📊 多日对比", '<div class="fempty">正在加载多日对比数据（约 1.9MB）…</div>');
  CMP_UI.mobile = true;
  CMP_UI.hostId = "toolBody";
  CMP_UI.code = null;
  CMP_UI.findErr = "";
  if (cmpIndex) return renderCompareModal("toolBody");
  loadHistoryPack(function (err) {
    if (err) { CMP_UI.hostId = "toolBody"; return renderCompareModal("toolBody"); }
    renderCompareModal("toolBody");
  }, false);
}

/* ==================== ⑩ 导出 ==================== */
const ComparePanel = {
  html: deps => cmpBuild(deps).html,
  render: function (el, deps) {
    if (!el) return null;
    const d = Object.assign({}, deps || {});
    if (typeof d.mobile === "boolean") CMP_UI.mobile = d.mobile;
    const b = cmpBuild(d);
    CMP_UI.hostId = el.id || CMP_UI.hostId;
    el.innerHTML = b.html;
    return b;
  },
  normalize: cmpNormalize, autoPair: cmpAutoPair, resolvePair: cmpResolvePair, resolveRange: cmpResolveRange,
  rangeAgg: cmpRangeAgg, eligible: cmpEligible, seriesOf: cmpSeriesOf, gaps: cmpGaps,
  enteredSplit: cmpEnteredSplit, kpiDelta: cmpKpiDelta, kpiRange: cmpKpiRange,
  reportHtml: cmpReportHtml, deltaHtml: cmpDeltaHtml, rangeHtml: cmpRangeHtml, detailHtml: cmpDetailHtml,
  sparkSvg: cmpSparkSvg, csvOf: cmpCsvOf, csvText: cmpCsvText, streakOf: cmpStreakOf, act: comparePanelAct,
  ui: CMP_UI,
  reset: function () {
    CMP_UI.tab = "delta"; CMP_UI.today = "auto"; CMP_UI.prev = "auto"; CMP_UI.from = "auto"; CMP_UI.to = "auto";
    CMP_UI.minFlowYi = 0.2; CMP_UI.limit = 20; CMP_UI.code = null; CMP_UI.findErr = ""; CMP_UI.mobile = false;
    cmpSignals = null; cmpCoreRef = null; cmpCache = null;
  }
};
if (typeof window !== "undefined") {
  window.ComparePanel = ComparePanel;
  window.cmpNormalize = cmpNormalize;
  window.comparePanelAct = comparePanelAct;
  window.renderCompareModal = renderCompareModal;
  window.loadCompare = loadCompare;
  window.loadHistoryPack = loadHistoryPack;
  window.cmpJump = cmpJump;
  window.presetKeyOfCode = presetKeyOfCode;
  window.openCompareM = openCompareM;
}
if (typeof module !== "undefined" && module.exports) module.exports = ComparePanel;
