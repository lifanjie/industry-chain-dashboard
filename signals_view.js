/* =============================================================================
 * signals_view.js — 今日信号面板（从 storage_dashboard.html 内联脚本拆出）
 *
 * 职责：把 signals_core.js 的全库扫描结果呈现出来 —— 顶部筛选条（renderSigBar）、
 *       行内徽章（sigTagHtml）、清单弹窗（renderSignalModal）、以及筛表用的 sigPass。
 *       规则本身在 signals_core.js（纯函数），本文件只做展示与筛选。
 *
 * 依赖（都在**先加载**的文件里；经典 script 共享同一个顶层作用域）：
 *   ui_core.js ：esc
 *   内联段     ：state、allStocks()、trendInds()、riskGrade()、render()、openChart()、
 *               openModal()、closeModal()、cmpJump()、loadBacktest()、todayStr()
 *   数据/库    ：signals_core.js（Signals）、DAILY_BARS、HISTORY_RECENT、BACKTEST
 *   本文件只定义、不主动执行副作用。
 *
 * 登记点（见 deploy.md）：HTML <script src> → sw.js SHELL → server.js STATIC_ALLOW
 *   → pack_deploy.js FRONTEND → test_dashboard.js FRONTEND_JS（第 5 处最隐蔽）。
 * 拆完务必：node test_dashboard.js + node test_split_modules.js <端口>
 * ==========================================================================*/
"use strict";

/* ==================== 今日信号（signals_core.js 全库扫描） ====================
 * 与预警的分工：
 *   预警(alerts_core) = 持仓/自选范围内"已发生的事"（涨跌幅/放量/破位/止损）→ 要立刻看
 *   信号(signals_core) = 全库范围"可行动的机会"（连续资金流/放量新高/股性升温/质量动量）→ 挑标的
 * 数据依赖：state.map（实时行情）+ state.sigSpark（日线缓存，**全库**，不随当前链变化）
 *          + HISTORY_RECENT（连续资金流；未加载时该两类信号自动不出，并在面板里说明原因）
 * 性能：按"数据批次(epoch)"缓存，每批数据只全库算一次，逐行徽章与面板共用同一结果 */
let sigIdx = null, sigEpoch = -1, sigSpark = null, sigCtx = null;
let sigOnly = "off",   // off = 不过滤；"any" = 只看有任意信号；否则为具体信号类型 key
    sigCounts = { total: 0, byType: {} };

function sigSparkFor(code) {
  const b = (typeof DAILY_BARS !== "undefined" && DAILY_BARS) ? DAILY_BARS[code] : null;
  if (!b || !Array.isArray(b.c) || b.c.length < 21) return null;
  return { closes: b.c, vols: b.v || null, firstClose: b.y0 };
}

/* 信号上下文（map 直接传引用：refresh 会整体替换 state.map，故用 getter 每次取最新） */
function sigVisible() { return typeof Signals !== "undefined" && Signals; }
function refreshSigContext() {
  if (!sigVisible()) return null;
  if (!sigSpark) {
    sigSpark = {};
    (typeof DAILY_BARS !== "undefined" && DAILY_BARS ? allStocks() : []).forEach(st => {
      const sp = sigSparkFor(st.code);
      if (sp) sigSpark[st.code] = sp;
    });
  }
  const hist = sigHistIndex();
  const trendOf = code => {
    const sp = sigSpark[code] || null;
    return sp ? trendInds(sp) : { chg20: null };
  };
  sigCtx = {
    stocks: allStocks(), map: state.map, bars: (typeof DAILY_BARS !== "undefined" ? DAILY_BARS : null),
    meta: (typeof BARS_META !== "undefined" ? Object.assign({}, BARS_META, { today: todayStr() }) : null),
    hist: hist, char: (typeof CHARACTER !== "undefined" ? CHARACTER : null),
    grades: null, trendOf: trendOf
  };
  return sigCtx;
}
function sigGrades() {
  const g = {};
  allStocks().forEach(st => { g[st.code] = riskGrade(st.code); });
  return g;
}
/* 历史索引：优先用已加载的 HISTORY_RECENT（多日对比包），否则用服务端 api/health 的 coverage 不足以代替 → 返回 [] */
function sigHistIndex() {
  if (typeof HISTORY_RECENT === "undefined" || !HISTORY_RECENT || !HISTORY_RECENT.length) return [];
  if (!window.HistoryCore || !HistoryCore.buildIndex) return [];
  const maxCount = HISTORY_RECENT.reduce((a, d) => Math.max(a, d.count || 0), 0);
  const snaps = HISTORY_RECENT.map(d => ({
    date: d.date, partial: d.partial === true, coverage: { pool: maxCount },
    stocks: Object.keys(d.rows || {}).reduce((o, c) => {
      const r = d.rows[c];
      o[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
      return o;
    }, {})
  }));
  return HistoryCore.buildIndex(snaps);
}
function buildSignalIndex() {
  const ctx = refreshSigContext();
  if (!ctx) { sigIdx = null; return {}; }
  ctx.grades = sigGrades();
  const r = Signals.evalAll(ctx);
  sigIdx = r;
  sigCounts = { total: r.count, byType: {} };
  Signals.ORDER.forEach(k => { sigCounts.byType[k] = (r && r.byType[k]) ? r.byType[k].items.length : 0; });
  return r.byType;
}
function sigByType() {
  const epoch = (state.lastOk || 0);
  if (!sigIdx || sigEpoch !== epoch) { sigEpoch = epoch; return buildSignalIndex(); }
  const bt = {};
  Signals.ORDER.forEach(k => { bt[k] = sigIdx.byType[k]; });
  return bt;
}
function sigTypesOf(code) {
  const bt = sigByType();
  const out = [];
  if (!bt) return out;
  /* 把该股在各类型清单里的条目，还原成"带 label/level"的信号对象（与 Signals.evalCode 输出同构） */
  Signals.ORDER.forEach(k => {
    const t = Signals.TYPES[k];
    (bt[k] && bt[k].items || []).forEach(it => {
      if (it.code !== code) return;
      const s = (it.signals || []).filter(x => x.key === k)[0] || {};
      out.push({ key: k, label: (s.label || t.label), level: (s.level || t.level), msg: s.msg || "", note: s.note || "", tip: s.tip || t.tip });
    });
  });
  return out;
}
/* 表格行过滤：any = 有任意信号；具体 key = 含该类型信号 */
function sigPass(code) {
  if (!sigOnly || sigOnly === "off") return true;
  if (typeof Signals === "undefined") return true;
  const bt = sigByType();
  if (!bt) return true;
  if (sigOnly === "any") return Signals.ORDER.some(k => (bt[k] && bt[k].items || []).some(it => it.code === code));
  return (bt[sigOnly] && bt[sigOnly].items || []).some(it => it.code === code);
}
function setSigFilter(k) {
  sigOnly = (sigOnly === k) ? "off" : k;
  closeModal();
  render();
}

/* -------- 工具栏按钮 + 信号行 -------- */
function renderSigBar() {
  const btn = document.getElementById("sigBtn");
  if (btn) {
    const n = sigCounts.total || 0;
    btn.innerHTML = "🎯 今日信号" + (n ? ' <b class="' + (n >= 60 ? "up" : "") + '">' + n + "</b>" : "");
    btn.title = n ? ("全库 " + n + " 只有信号，点击看分类型清单；也可用下方信号行直接筛表")
      : "今日无信号（数据不足或市场无符合规则的标的）";
  }
  const row = document.getElementById("sigRow");
  if (!row) return;
  if (typeof Signals === "undefined") { row.style.display = "none"; return; }
  const bt = sigByType();
  if (!bt) { row.style.display = "none"; return; }
  const any = sigCounts.total || 0;
  const chip = (key, label, cnt, level, tip) => {
    const act = (sigOnly === key) || (key === "any" && sigOnly === "any");
    return '<span class="chip sig ' + level + (act ? " active" : "") + (cnt ? "" : " empty") + '" onclick="setSigFilter(\'' + key + '\')" title="' +
      esc(tip) + '｜点击' + (act ? "取消筛选" : "只看这些标的") + '">' + label + ' <b>' + cnt + "</b></span>";
  };
  let h = chip("any", "全部信号", any, "level-any", "含任意一类信号的标的（全库扫描，不受当前产业链限制）");
  Signals.ORDER.forEach(k => {
    const t = Signals.TYPES[k];
    const cnt = bt[k] ? bt[k].items.length : 0;
    h += chip(k, t.label, cnt, t.level, t.tip);
  });
  if (sigOnly && sigOnly !== "off") h += '<span class="sigclear" onclick="setSigFilter(\'' + sigOnly + '\')" title="取消信号筛选">✕ 清除筛选</span>';
  row.innerHTML = h;
  row.style.display = "";
}
function sigTagHtml(code) {
  const list = sigTypesOf(code);
  if (!list.length) return "";
  const first = list[0];
  const tip = list.map(s => s.label + "：" + s.msg + (s.note ? "（" + s.note + "）" : "")).join("\n") + "\n\n" + (first.tip || "");
  const more = list.length > 1 ? "+" + (list.length - 1) : "";
  return '<span class="sigtag ' + first.level + '" title="' + esc(tip) + '">🎯' + esc(first.label + more) + "</span>";
}
/* -------- 弹窗：分类型清单 -------- */
function renderSignalModal() {
  const box = document.getElementById("sigBody");
  if (!box) return;
  if (typeof Signals === "undefined") { box.innerHTML = '<div class="fempty">signals_core.js 未加载（检查脚本标签与 STATIC_ALLOW 白名单）</div>'; return; }
  buildSignalIndex();
  const r = sigIdx || { list: [], byType: {}, days: null };
  const days = r.days || { hist: 0, complete: 0, flowDays: 0 };
  const yi = v => (v == null ? "—" : (v / 1e8).toFixed(2) + "亿");
  const pct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");

  let h = '<div class="note" style="margin-top:0;">全库扫描 <b>' + (r.count || 0) + "</b> 只有信号　·　" +
    "连续资金流可算天数：<b>" + days.flowDays + "</b>（快照存档 " + days.hist + " 天，其中完整截面 " + days.complete + " 天）";
  if (days.flowDays < Signals.CFG.streak) h += "　·　⚠ 不足 " + Signals.CFG.streak + " 天，连续资金流信号暂不可用";
  if (!days.hist) h += "　·　⚠ 多日对比包未加载（点工具栏「📊 多日对比」加载一次即可）";
  /* 回测结论摘要：只在已加载过体检数据时显示（避免打开弹窗就多发一个请求） */
  if (typeof BACKTEST !== "undefined" && BACKTEST && BACKTEST.signals) {
    const hs = (BACKTEST.meta.horizons || []).map(String);
    const lastH = hs[hs.length - 1];
    const parts = Signals.ORDER.map(k => {
      const row = BACKTEST.signals[k];
      const x = row && row.horizons ? row.horizons[lastH] : null;
      if (!x || !x.n) return null;
      return Signals.TYPES[k].label + " " + lastH + "日 " + (x.mean > 0 ? "+" : "") + x.mean.toFixed(2) + "%（胜率 " + x.win.toFixed(0) + "%，n=" + x.n + "，<b>" + x.verdict + "</b>）";
    }).filter(Boolean);
    if (parts.length) h += '<br>🧪 <b>回测</b>（窗口 ' + BACKTEST.meta.window + ' 日，相对基准）：' + parts.join("　·　") +
      '　<a style="cursor:pointer;color:var(--accent);" onclick="closeModal();openModal(\'btMask\');loadBacktest()">看完整体检 →</a>';
  }
  h += "</div>";

  Signals.ORDER.forEach(k => {
    const t = Signals.TYPES[k];
    const items = (r.byType[k] && r.byType[k].items) || [];
    h += '<div class="aasec">' + t.label + '（' + items.length + "）<span class=\"aahint\">" + esc(t.tip) + "</span></div>";
    if (!items.length) { h += '<div class="fempty">今日无符合条件的标的</div>'; return; }
    h += '<table class="postbl"><thead><tr><th>名称</th><th>代码</th><th>现价</th><th>今日</th><th>主力净流入</th><th>信号详情</th></tr></thead><tbody>';
    items.slice(0, 30).forEach(x => {
      const s = x.signals.filter(y => y.key === k)[0] || {};
      h += '<tr class="cmpRow">' +
        '<td onclick="event.stopPropagation();openChart(\'' + x.code + '\')" title="点击查看该股资金流曲线与业绩" style="cursor:pointer;"><b>' + esc(x.name) + "</b></td>" +
        '<td class="code" onclick="event.stopPropagation();cmpJump(\'' + x.code + '\')" title="切到该股所在产业链并搜索" style="cursor:pointer;">' + x.code + "</td>" +
        "<td>" + (x.price == null ? "—" : x.price) + "</td>" +
        '<td class="' + cls(x.chg) + '">' + pct(x.chg) + "</td>" +
        "<td>" + yi(x.mainFlow) + "</td>" +
        "<td>" + esc(s.msg || "") + (s.note ? '<span class="aahint">（' + esc(s.note) + "）</span>" : "") + "</td></tr>";
    });
    h += "</tbody></table>";
    if (items.length > 30) h += '<div class="fempty">另有 ' + (items.length - 30) + " 只未列出</div>";
  });
  h += '<div class="note">💡 用法：点<b>信号行</b>上的类型可把表格筛成"只有该类信号"；点<b>名称</b>看该股曲线，点<b>代码</b>切到它所在产业链。' +
    '信号是<b>候选池生成器</b>（全库扫描），不是买卖指令——每条规则的历史胜率与样本量见工具栏「🧪 信号体检」。</div>';
  box.innerHTML = h;
}
