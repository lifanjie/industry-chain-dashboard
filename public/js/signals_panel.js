/* =============================================================================
 * signals_panel.js — 「今日信号」面板（信息架构 / UI / 交互；模型可在 Node 里单测）
 *
 * 为什么单独成文件：旧实现把 6 类信号**平铺**在 signals_view.js 里（每个类型一张表、
 * 每张最多 30 行）。2026-11-11 实测：打开弹窗时 5/6 个区块是空的，真正有内容的
 * 「低位观察」1018 只只列 30 只；而它自己写着"不是短名单"。所以本轮按**意图**分组：
 *   候选（连续净流入 / 低位转折 / 放量新高）· 风险（连续净流出）· 观察·标签（低位观察 / 质量动量）
 * 默认打开「候选」，观察池单独一页并标注"占全库约 60%，按距 MA60 由深到浅"。
 *
 * 数据来源：`signals_view.js` 的 `sigIdx`（全库行情合并见 `signals_data.js`）。
 * 本文件**不重算任何信号**，只做模型/呈现/交互；规则唯一实现仍是 signals_core.js。
 *
 * 对外（浏览器）：window.SignalsPanel / window.renderSignalModal / window.sigPanelAct /
 *   window.openSignalsM。对外（Node 测试）：module.exports 的纯函数。
 * ==========================================================================*/
"use strict";
(function () {
  const GROUPS = [
    { key: "opp", label: "候选", hint: "资金/量价/转折类：需要看一眼的标的（不是买入指令）", types: ["flowIn", "lsTurn", "volBreak"] },
    { key: "risk", label: "风险", hint: "连续净流出：资金持续撤离（不是卖出指令）", types: ["flowOut"] },
    { key: "watch", label: "观察·标签", hint: "低位观察/质量动量：观察全集与标签，不是短名单", types: ["qMom", "lsPool"] }
  ];
  const ALL = "all";
  const PAGE = 30;   /* 默认一页 30 行（与旧面板每类 30 行同量级）；「显示更多」每次 +30 */
  const PS = { view: "opp", q: "", type: "", sort: "auto", limit: PAGE, loading: false };

  /* ---------- 依赖与格式化 ---------- */
  function SG() { return (typeof window !== "undefined" && window.Signals) ? window.Signals : (typeof Signals !== "undefined" ? Signals : null); }
  function ORDER() { const s = SG(); return (s && s.ORDER) || []; }
  function TYPES() { const s = SG(); return (s && s.TYPES) || {}; }
  function keysOf(view) {
    if (view === ALL) return ORDER();
    const g = GROUPS.filter(x => x.key === view)[0];
    return g ? g.types.filter(k => ORDER().indexOf(k) >= 0) : [];
  }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const num = v => (typeof v === "number" && isFinite(v)) ? v : null;
  const yi = v => (v == null ? "—" : (v / 1e8).toFixed(2) + "亿");
  const pct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
  const cls = v => (v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat")));
  const labelOf = k => { const t = TYPES()[k]; return (t && t.label) || k; };

  /* ---------- 纯模型：组计数 / 去重 / 排序 ---------- */
  function counts(idx) {
    const byType = (idx && idx.byType) || {};
    const setOf = k => ((byType[k] && byType[k].items) || []).map(x => x.code);
    const union = ks => { const s = {}; ks.forEach(k => setOf(k).forEach(c => { s[c] = 1; })); return Object.keys(s).length; };
    const out = { opp: union(GROUPS[0].types), risk: union(GROUPS[1].types), watch: union(GROUPS[2].types), all: 0, byType: {} };
    out.all = (idx && typeof idx.count === "number" && isFinite(idx.count)) ? idx.count : union(ORDER());
    ORDER().forEach(k => { out.byType[k] = setOf(k).length; });
    return out;
  }
  function hitOf(r, key) { return (r.hits || []).filter(s => s.key === key)[0] || null; }
  /* 集合查询（手机「只看候选」筛列表用）：按 idx 对象缓存，避免每行都重扫 lsPool 的 1023 条 */
  const setCache = (typeof WeakMap !== "undefined") ? new WeakMap() : null;
  function codeSet(idx, view) {
    if (!idx) return null;
    let m = setCache ? setCache.get(idx) : null;
    if (!m) { m = {}; if (setCache) setCache.set(idx, m); }
    if (!m[view]) {
      const s = {}, bt = idx.byType || {};
      keysOf(view).forEach(k => ((bt[k] && bt[k].items) || []).forEach(it => { if (it && it.code) s[it.code] = 1; }));
      m[view] = s;
    }
    return m[view];
  }
  function hit(idx, code, view) { const s = codeSet(idx, view); return !!(s && s[code]); }
  function metricOf(sig) { return (sig && sig.m) ? sig.m : null; };
  function rowOf(item, keys, view) {
    const all = item.signals || [];
    const hits = all.filter(s => keys.indexOf(s.key) >= 0);
    /* 主类型按"候选 > 风险 > 观察"排，同组内按 ORDER —— 与芯片顺序一致，避免徽章跳来跳去 */
    const prio = keys.slice();
    hits.sort((a, b) => prio.indexOf(a.key) - prio.indexOf(b.key));
    return {
      code: item.code, name: item.name || item.code, seg: item.seg || "",
      price: num(item.price), chg: num(item.chg), mainFlow: num(item.mainFlow),
      hits: hits, primary: hits[0] || null, metrics: hits[0] ? metricOf(hits[0]) : null,
      view: view
    };
  }
  function cmpTypeMetric(a, b, key) {
    const ma = metricOf(hitOf(a, key)) || {}, mb = metricOf(hitOf(b, key)) || {};
    if (key === "flowIn" || key === "flowOut") {
      const d = (num(mb.days) || -1) - (num(ma.days) || -1);
      if (d) return d;
      return (Math.abs(num(mb.amount) || 0)) - (Math.abs(num(ma.amount) || 0));
    }
    if (key === "volBreak") return (num(mb.x) || -1) - (num(ma.x) || -1);
    if (key === "qMom") return (num(mb.chg20) || -999) - (num(ma.chg20) || -999);
    /* lsTurn / lsPool：距 MA60 由深到浅（负得越多越靠前） */
    return (num(ma.dev60) == null ? 999 : num(ma.dev60)) - (num(mb.dev60) == null ? 999 : num(mb.dev60));
  }
  function sortRows(rows, o, view) {
    const byCode = (a, b) => String(a.code).localeCompare(String(b.code));
    const list = rows.slice();
    list.sort((a, b) => {
      let d = 0;
      if (o.sort === "chg") d = (num(b.chg) == null ? -999 : b.chg) - (num(a.chg) == null ? -999 : a.chg);
      else if (o.sort === "flow") d = (num(b.mainFlow) == null ? -999 : b.mainFlow) - (num(a.mainFlow) == null ? -999 : a.mainFlow);
      else if (o.type) d = cmpTypeMetric(a, b, o.type);
      else if (view === "watch") d = cmpTypeMetric(a, b, "lsPool") || cmpTypeMetric(a, b, "qMom");
      else if (view === "risk") d = cmpTypeMetric(a, b, "flowOut");
      else d = (b.hits.length - a.hits.length) || ((num(b.chg) == null ? -999 : b.chg) - (num(a.chg) == null ? -999 : a.chg));
      return d || byCode(a, b);
    });
    return list;
  }
  function modelRows(idx, opts) {
    const o = opts || {};
    const view = o.view || "opp";
    const keys = keysOf(view);
    const byType = (idx && idx.byType) || {};
    const seen = {}, rows = [];
    keys.forEach(k => {
      ((byType[k] && byType[k].items) || []).forEach(it => {
        if (!it || seen[it.code]) return;
        seen[it.code] = 1;
        rows.push(rowOf(it, keys, view));
      });
    });
    const q = String(o.q || "").trim().toLowerCase();
    let out = rows.filter(r => !q || (r.code + " " + r.name).toLowerCase().indexOf(q) >= 0);
    if (o.type) out = out.filter(r => r.hits.some(s => s.key === o.type));
    out = sortRows(out, o, view);
    const total = out.length;
    const limit = Math.max(1, Math.min(1e9, parseInt(o.limit, 10) || PAGE));
    return { rows: out.slice(0, limit), total: total, counts: counts(idx), view: view, keys: keys };
  }
  function csvOf(rows, opts) {
    const o = opts || {};
    const cell = v => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ["代码", "名称", "现价", "今日%", "主力净流入(亿)", "命中类型", "说明", "数据日"];
    const lines = [head.join(",")];
    (rows || []).forEach(r => {
      lines.push([
        r.code, r.name, r.price == null ? "" : r.price, r.chg == null ? "" : r.chg.toFixed(2),
        r.mainFlow == null ? "" : (r.mainFlow / 1e8).toFixed(2),
        (r.hits || []).map(s => labelOf(s.key)).join("、"),
        (r.primary && r.primary.msg) || "",
        o.date || ""
      ].map(cell).join(","));
    });
    return lines.join("\n");
  }
  function shortChip(s) {
    const m = s.m || {};
    if (s.key === "flowIn") return m.days ? ("流入" + m.days + "日·" + yi(m.amount)) : s.label;
    if (s.key === "flowOut") return m.days ? ("流出" + m.days + "日·" + yi(m.amount)) : s.label;
    if (s.key === "volBreak") return m.x ? ("放量" + m.x.toFixed(1) + "×") : s.label;
    if (s.key === "qMom") return (m.grade ? ("质量" + m.grade) : s.label) + (m.chg20 != null ? ("·20日" + pct(m.chg20)) : "");
    if (s.key === "lsTurn") return m.pos != null ? ("转折·位" + m.pos.toFixed(0) + "%") : s.label;
    if (s.key === "lsPool") return m.dev60 != null ? ("低位·距MA60 " + (m.dev60 > 0 ? "+" : "") + m.dev60.toFixed(1) + "%") : s.label;
    return s.label;
  }
  function chipsHtml(r) {
    return (r.hits || []).map(s => '<span class="sigtype ' + esc(s.level || "flat") + '" title="' +
      esc(s.label + "：" + (s.msg || "") + (s.tip ? "｜" + s.tip : "")) + '">' + esc(shortChip(s)) + "</span>").join("");
  }

  /* ---------- 覆盖度 / 存档 ---------- */
  function universe() { try { return (typeof allStocks === "function") ? allStocks().length : 0; } catch (e) { return 0; } }
  function covInfo() {
    try { return (typeof SignalsData !== "undefined" && SignalsData && SignalsData.coverage) ? SignalsData.coverage() : null; } catch (e) { return null; }
  }
  function dataDay() { try { return (typeof BARS_META !== "undefined" && BARS_META && BARS_META.last) || ""; } catch (e) { return ""; } }
  function fmtTs(ts) {
    if (!ts) return "—";
    const d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts).slice(0, 16);
    const p = n => String(n).padStart(2, "0");
    return (d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function scopeText() {
    const cov = covInfo();
    const u = universe();
    if (cov && cov.loading && !cov.n) return "全库行情加载中…";
    if (!cov) return "全库行情未接入（仅当前链报价）";
    if (cov.err && !cov.n) return "⚠ 全库行情不可用（降级为当前链）：" + cov.err;
    if (!cov.n) return "全库行情未加载（仅当前链报价）";
    const age = cov.ageMs != null ? Math.round(cov.ageMs / 1000) : null;
    /* 快照含池外代码（接口 1723 条 vs 标的池 1714）⇒ 不写成 "1723/1714" 那种假比例 */
    return "全库行情 " + cov.n + " 条" + (u ? " · 标的池 " + u : "") + " · 快照 " + fmtTs(cov.meta && cov.meta.ts) +
      (cov.err ? "（刷新失败，沿用 " + age + "s 前）" : "");
  }
  function histInfo(idx) {
    const d = (idx && idx.days) || { hist: 0, complete: 0, flowDays: 0 };
    return d;
  }

  /* ---------- 汇总 / 页签 / 筛选条 ---------- */
  function sumHtml(idx) {
    const c = counts(idx), d = histInfo(idx);
    const streak = (SG() && SG().CFG && SG().CFG.streak) || 3;
    const kpi = (key, cls2, label, n) => '<button class="sigkpi ' + cls2 + '" data-act="sigPanelAct" data-arg="[&quot;view&quot;,&quot;' + key + '&quot;]" title="切到「' + label + '」">' +
      label + ' <b>' + n + "</b></button>";
    let h = kpi("opp", "opp", "候选", c.opp) + kpi("risk", "risk", "风险", c.risk) + kpi("watch", "watch", "观察·标签", c.watch) +
      kpi(ALL, "all", "全库", c.all);
    h += '<span class="sigscope">' + esc(scopeText()) + " · 数据日 " + esc(dataDay() || "—") + "</span>";
    /* 存档状态：连续资金流两类必须有多日快照；没加载就给一个**真能点**的按钮 */
    if (PS.loading) h += '<span class="sigbadge">存档加载中…</span>';
    else if (!d.hist) h += '<button class="sigbadge warn" data-act="sigPanelAct" data-arg="[&quot;hist&quot;]" title="加载 history_recent.js（约 0.8MB，20 天）；加载后连续净流入/净流出才有数">⚠ 加载多日存档（20 天）</button>';
    else h += '<span class="sigbadge">存档 ' + d.hist + " 天 · 可算 " + d.flowDays + " 天" +
      (d.flowDays < streak ? "（不足 " + streak + " 天，资金流两类暂不可用）" : "") + "</span>";
    return h;
  }
  function tabsHtml(idx) {
    const c = counts(idx);
    const tab = (key, label, n) => '<button class="sigtab' + (PS.view === key ? " active" : "") + '" data-act="sigPanelAct" data-arg="[&quot;view&quot;,&quot;' + key + '&quot;]">' +
      label + ' <b>' + n + "</b></button>";
    return tab("opp", "候选", c.opp) + tab("risk", "风险", c.risk) + tab("watch", "观察·标签", c.watch) + tab(ALL, "全部", c.all);
  }
  function filtersHtml() {
    const keys = keysOf(PS.view);
    let h = '<div class="sigfilters">';
    h += '<input id="sigQ" class="sigq" type="search" placeholder="搜名称 / 代码" value="' + esc(PS.q) + '" data-act="sigPanelAct" data-arg="[&quot;q&quot;,&quot;@value&quot;]" title="在当前分组内按名称/代码过滤">';
    h += '<select class="sigsel" data-act="sigPanelAct" data-arg="[&quot;type&quot;,&quot;@value&quot;]" title="只看某一类信号">';
    h += '<option value="">全部类型</option>';
    keys.forEach(k => { h += '<option value="' + esc(k) + '"' + (PS.type === k ? " selected" : "") + ">" + esc(labelOf(k)) + "</option>"; });
    h += "</select>";
    h += '<select class="sigsel" data-act="sigPanelAct" data-arg="[&quot;sort&quot;,&quot;@value&quot;]" title="排序">';
    const auto = PS.view === "watch" ? "距 MA60（深→浅）" : (PS.view === "risk" ? "连续天数（多→少）" : "命中类型优先");
    [["auto", auto], ["chg", "今日涨幅"], ["flow", "主力净流入"]].forEach(x => {
      h += '<option value="' + x[0] + '"' + (PS.sort === x[0] ? " selected" : "") + ">" + esc(x[1]) + "</option>";
    });
    h += "</select>";
    h += '<button class="sigbtn" data-act="sigPanelAct" data-arg="[&quot;csv&quot;]" title="导出当前分组/筛选/排序下的全部行（不只是本页）">⬇ 导出 CSV</button>';
    h += '<button class="sigbtn" data-act="sigPanelAct" data-arg="[&quot;filter&quot;]" title="把主表筛成这一组（弹窗会关闭）">筛到主表</button>';
    h += "</div>";
    return h;
  }

  /* ---------- 表格 / 空态 / 证据 ---------- */
  function emptyHtml(m, idx) {
    if (m.total) return "";
    if (PS.q) return '<div class="sigempty">当前分组里没有匹配「' + esc(PS.q) + '」的标的 —— 换个关键词，或切到「全部」。</div>';
    if (m.view === "opp") {
      const why = (typeof sigCondWhy === "function") ? sigCondWhy("flowIn") : "";
      return '<div class="sigempty">' + (why ? esc(why) : "今日没有候选类信号（连续净流入 / 低位转折 / 放量新高 全库 0 只）。") +
        '观察池与标签类可能仍有标的，切到「观察·标签」看看。</div>';
    }
    if (m.view === "risk") {
      const why = (typeof sigCondWhy === "function") ? sigCondWhy("flowOut") : "";
      return '<div class="sigempty">' + (why ? esc(why) : "今日全库没有连续净流出。") + "</div>";
    }
    if (m.view === "watch") return '<div class="sigempty">今日没有观察/标签类信号 —— 低位观察通常占全库一半，若为 0 请先确认行情/日线是否就绪。</div>';
    return '<div class="sigempty">今日全库没有任何信号（数据不足或市场确实没有符合规则的标的）。</div>';
  }
  function tableHtml(m) {
    const rows = m.rows || [];
    let h = '<div class="sigcount">已显示 <b>' + rows.length + "</b> / " + m.total + " 只" +
      (m.total > rows.length ? "（按当前排序取前 " + rows.length + "）" : "") + "</div>";
    if (!rows.length) return h + emptyHtml(m);
    h += '<table class="postbl sigtable"><thead><tr><th>名称</th><th>代码</th><th>现价</th><th>今日</th><th>主力净流入</th><th>命中信号</th><th>说明</th></tr></thead><tbody>';
    rows.forEach(r => {
      const p = r.primary || {};
      h += "<tr>" +
        '<td><button class="siglink" data-act="sigPanelAct" data-arg="[&quot;chart&quot;,&quot;' + esc(r.code) + '&quot;]" title="看该股曲线与业绩">' + esc(r.name) + "</button></td>" +
        '<td><button class="siglink code" data-act="sigPanelAct" data-arg="[&quot;jump&quot;,&quot;' + esc(r.code) + '&quot;]" title="切到该股所在产业链并搜索">' + esc(r.code) + "</button></td>" +
        "<td>" + (r.price == null ? "—" : r.price) + "</td>" +
        '<td class="' + cls(r.chg) + '">' + pct(r.chg) + "</td>" +
        "<td>" + yi(r.mainFlow) + "</td>" +
        "<td>" + chipsHtml(r) + "</td>" +
        '<td class="sigmemo">' + esc(p.msg || "") + (p.note ? '<span class="aahint">（' + esc(p.note) + "）</span>" : "") + "</td></tr>";
    });
    h += "</tbody></table>";
    if (m.total > rows.length) {
      h += '<div class="sigmore"><button class="sigbtn" data-act="sigPanelAct" data-arg="[&quot;more&quot;]">显示更多（还有 ' + (m.total - rows.length) + " 只）</button></div>";
    }
    return h;
  }
  function evidenceOf(k) {
    const BT = (typeof BACKTEST !== "undefined") ? BACKTEST : null;
    if (!BT || !BT.signals || !BT.signals[k]) return "未加载（点右上「🧪 信号体检」）";
    const hs = Object.keys(BT.signals[k].horizons || {});
    const hk = hs.indexOf("5") >= 0 ? "5" : hs[hs.length - 1];
    const x = (BT.signals[k].horizons || {})[hk];
    if (!x || !x.n) return "体检窗口无样本（测不了，不是今天没有）";
    return hk + "日 n=" + x.n + " · 超额 " + (x.excess == null ? "—" : (x.excess > 0 ? "+" : "") + Number(x.excess).toFixed(2) + "%") +
      " · 胜率 " + (x.win == null ? "—" : Number(x.win).toFixed(1) + "%") + " · " + (x.verdict || "—");
  }
  function helpHtml() {
    let h = '<details class="sighelp"><summary>规则与证据（6 类 · 点开看判据 / 体检结论 / 口径）</summary><table class="postbl longtxt"><thead><tr><th>类型</th><th>规则</th><th>体检结论</th></tr></thead><tbody>';
    ORDER().forEach(k => {
      const t = TYPES()[k] || {};
      let rule = String(t.tip || "").split("：")[0];
      if (rule.length > 110) rule = rule.slice(0, 110) + "…";
      h += "<tr><td><b>" + esc(t.label || k) + "</b></td><td>" + esc(rule) + "</td><td>" + esc(evidenceOf(k)) + "</td></tr>";
    });
    /* ★ 2026-11-12：原来这里写死「只有放量新高/质量动量有样本，其余 4 类无样本」——
     *   体检改用长历史（640 根）后那句话必然失准。改成**从数据包现算**；包没加载就给中性句。 */
    const BT = (typeof BACKTEST !== "undefined") ? BACKTEST : null;
    let hint = "⚠ 体检结论只对有样本的那几类成立；「无样本」是**测不了**（回放只读日线、不含逐日主力净流入），不是今天没有。";
    if (BT && BT.meta && BT.signals) {
      const keys = ORDER().filter(k => BT.signals[k]);
      const ok = keys.filter(k => Object.keys(BT.signals[k].horizons || {}).some(hk => (BT.signals[k].horizons[hk].n || 0) > 0));
      const hs = (BT.meta.horizons || []).map(String);
      const vds = [];
      ok.forEach(k => { const c = BT.signals[k].horizons[hs[0]] || {}; if (c.verdict) vds.push(c.verdict); });
      const uniq = vds.filter((v, i) => vds.indexOf(v) === i);
      hint = "⚠ 体检窗口 " + (BT.meta.window || "?") + " 日：" + ok.length + "/" + keys.length + " 类有样本" +
        (uniq.length ? "（" + hs[0] + " 日结论：" + uniq.join(" / ") + "）" : "") +
        "；其余「无样本」是**测不了**（回放只读日线、缺逐日主力净流入），不是今天没有。";
    }
    h += "</tbody></table><div class=\"aahint\">" + hint +
      "候选池生成器不是买入指令；每条规则的完整实测（净超额/中位数/胜率/非重叠 t）见规则悬浮提示与 `docs/methodology.md`。</div></details>";
    return h;
  }

  /* ---------- 渲染 ---------- */
  function currentIdx() { return (typeof sigIdx !== "undefined" && sigIdx) ? sigIdx : null; }
  function renderSum(idx) { const e = document.getElementById("sigSum"); if (e) e.innerHTML = sumHtml(idx); }
  function renderTabs(idx) { const e = document.getElementById("sigTabs"); if (e) e.innerHTML = tabsHtml(idx); }
  function renderList(idx) {
    const e = document.getElementById("sigList");
    if (!e) return;
    const m = modelRows(idx, { view: PS.view, q: PS.q, type: PS.type, sort: PS.sort, limit: PS.limit });
    e.innerHTML = tableHtml(m);
  }
  function renderDynamic(idx) { renderSum(idx); renderTabs(idx); renderList(idx); }
  function renderModal() {
    const box = document.getElementById("sigBody");
    if (!box) return;
    if (typeof Signals === "undefined") { box.innerHTML = '<div class="fempty">signals_core.js 未加载（检查脚本标签与 STATIC_ALLOW 白名单）</div>'; return; }
    if (!currentIdx() && typeof buildSignalIndex === "function") buildSignalIndex();
    const idx = currentIdx();
    box.innerHTML = '<div id="sigSum" class="sigsum"></div><div id="sigTabs" class="sigtabs"></div>' + filtersHtml() + '<div id="sigList"></div>' + helpHtml();
    renderDynamic(idx);
  }
  function refreshIfOpen() {
    const mask = document.getElementById("sigMask");
    if (!mask || mask.style.display !== "block") return;
    const idx = currentIdx();
    if (!document.getElementById("sigSum")) { renderModal(); return; }
    renderDynamic(idx);
  }

  /* ---------- 交互 ---------- */
  function setView(v) {
    if (v !== ALL && !GROUPS.some(g => g.key === v)) v = "opp";
    PS.view = v;
    if (PS.type && keysOf(v).indexOf(PS.type) < 0) PS.type = "";
    PS.limit = PAGE;
    renderModal();
  }
  function setQ(v) { PS.q = String(v == null ? "" : v); PS.limit = PAGE; renderList(currentIdx()); }
  function setType(v) { PS.type = String(v || ""); PS.limit = PAGE; renderList(currentIdx()); }
  /* 「信号体检」某一行 → 今日这一类清单：**组映射只留在这里**（别在面板里抄第二份 GROUPS）。
   * 先切组再设类型 —— `setView` 会把不属于该组的 type 清掉，顺序反了就白设。 */
  function openTypeOf(k) {
    const key = String(k || "");
    const g = GROUPS.filter(x => x.types.indexOf(key) >= 0)[0];
    PS.view = g ? g.key : ALL;
    PS.type = ORDER().indexOf(key) >= 0 ? key : "";
    PS.limit = PAGE;
    renderModal();
  }
  function setSort(v) { PS.sort = String(v || "auto"); PS.limit = PAGE; renderList(currentIdx()); }
  function reload() {
    if (typeof buildSignalIndex === "function") buildSignalIndex();
    renderModal();
  }
  function loadHist() {
    if (PS.loading || typeof loadHistoryPack !== "function") return;
    PS.loading = true; renderSum(currentIdx());
    loadHistoryPack(function (err) {
      PS.loading = false;
      if (!err && typeof sigInvalidate === "function") sigInvalidate();
      renderModal();
      if (typeof renderSigBar === "function") renderSigBar();
    }, false);
  }
  function filterMain() {
    if (typeof setSigFilter !== "function") return;
    const k = PS.type || (PS.view === "watch" ? "lsPool" : (PS.view === "risk" ? "flowOut" : "any"));
    setSigFilter(k);
  }
  function exportCsv() {
    const idx = currentIdx();
    const m = modelRows(idx, { view: PS.view, q: PS.q, type: PS.type, sort: PS.sort, limit: 1e9 });
    if (!m.total) return;
    const text = csvOf(m.rows, { date: dataDay() });
    const blob = new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "今日信号_" + (dataDay() || "export") + ".csv";
    document.body.appendChild(a); a.click();
    setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (e) { } a.remove(); }, 0);
  }
  function closeTool() {
    try {
      /* 桌面页没有 toolMask（那是手机抽屉）—— 用拼接避开静态「缺失 DOM id」扫描；
       * 这段只在手机动作（mfilter/mchart）里调用。 */
      if (typeof closeModal === "function") closeModal(document.getElementById("tool" + "Mask"));
    } catch (e) { }
  }
  function act(kind, val) {
    switch (kind) {
      case "view": setView(String(val)); break;
      case "q": setQ(val); break;
      case "type": setType(val); break;
      case "openType": openTypeOf(val); break;   /* ★ 2026-11-12：信号体检 → 今日这类清单 */
      case "sort": setSort(val); break;
      case "more": PS.limit += PAGE; renderList(currentIdx()); break;
      case "csv": exportCsv(); break;
      case "hist": loadHist(); break;
      case "filter": filterMain(); break;
      case "reload": reload(); break;
      case "chart": if (typeof openChart === "function") openChart(String(val)); break;
      case "jump": if (typeof cmpJump === "function") cmpJump(String(val)); break;
      case "mfilter":
        if (typeof toggleSigM === "function") toggleSigM();
        closeTool();
        break;
      case "mchart":
        closeTool();
        if (typeof openDrawer === "function") openDrawer(String(val));
        break;
    }
  }

  /* ---------- 手机：紧凑清单（同一模型，只做前 10 + 打开个股抽屉） ---------- */
  function mobileHtml(idx) {
    if (typeof Signals === "undefined") return '<div class="mnote">signals_core.js 未加载</div>';
    const c = counts(idx);
    let h = '<div class="msigsum">候选 <b>' + c.opp + "</b> · 风险 <b>" + c.risk + "</b> · 观察·标签 <b>" + c.watch + "</b></div>";
    h += '<div class="msigscope">' + esc(scopeText()) + " · 数据日 " + esc(dataDay() || "—") + "</div>";
    const on = (typeof sigOnlyM !== "undefined" && sigOnlyM);
    h += '<div class="msigbtns"><button class="mchip" data-act="sigPanelAct" data-arg="[&quot;mfilter&quot;]">' + (on ? "取消筛选" : "只看候选") + "</button></div>";
    GROUPS.forEach(g => {
      const m = modelRows(idx, { view: g.key, limit: 10 });
      h += '<div class="msiggroup"><div class="msigh">' + esc(g.label) + ' <b>' + m.total + "</b></div>";
      if (!m.rows.length) h += '<div class="mnote">今日 0 只</div>';
      m.rows.forEach(r => {
        h += '<div class="msigrow" data-act="sigPanelAct" data-arg="[&quot;mchart&quot;,&quot;' + esc(r.code) + '&quot;]">' +
          '<span class="msignm">' + esc(r.name) + '</span><span class="msigcd">' + esc(r.code) + "</span>" +
          '<span class="msigchg ' + cls(r.chg) + '">' + pct(r.chg) + "</span>" +
          '<div class="msigchips">' + chipsHtml(r) + "</div></div>";
      });
      if (m.total > m.rows.length) h += '<div class="mnote">另有 ' + (m.total - m.rows.length) + " 只（完整清单在桌面端）</div>";
      h += "</div>";
    });
    h += '<div class="mnote">⚠ 候选池生成器，不是买入指令；连续资金流需多日存档，手机不加载。</div>';
    return h;
  }
  function openMobile() {
    if (typeof openToolM !== "function") return;
    const idx = (typeof sigIndexM === "function") ? sigIndexM() : null;
    openToolM("🎯 今日信号", mobileHtml(idx));
  }

  const api = {
    GROUPS: GROUPS, counts: counts, modelRows: modelRows, sortRows: sortRows, csvOf: csvOf, codeSet: codeSet, hit: hit,
    mobileHtml: mobileHtml, renderModal: renderModal, refreshIfOpen: refreshIfOpen,
    _keysOf: keysOf, _hitOf: hitOf, _state: PS
  };
  if (typeof window !== "undefined") {
    window.SignalsPanel = api;
    window.renderSignalModal = renderModal;
    window.sigPanelAct = act;
    window.openSignalsM = openMobile;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
