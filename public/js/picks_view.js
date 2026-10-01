/* =============================================================================
 * picks_view.js — 每日选股 + 连榜面板（自包含：自带样式/挂载/渲染）
 *
 * 两个用途：
 *   ① 主表名称列的 📈N 徽章 —— 一眼看出自选/持仓里谁的连榜天数高
 *   ② 「📈 短线选股 / 🎯 中线选股」弹窗（桌面，两个入口按钮 + 榜切换条）与「📈 选股」栏（手机）
 *      —— 每榜各自的今日清单 + 连榜榜 + 验证表（可切到「两榜对照」）
 *
 * 数据：picks_data.js（由 picks_core.js --export 生成，走 DATA_FILES 的 network-first）。
 *   **必须早加载**（而不是等用户点开面板）：表格徽章要用它。22KB 左右，异步注入不阻塞首屏。
 *
 * 依赖：ui_core.js 的 fmt/esc/cls（手机端在各自内联段里也有同名定义）。
 * 找不到挂载点（#pkBody / #picksView）时静默退出，不影响任何页面。
 *
 * ⚠️ 面板必须始终显示 picks_core 给出的四条局限：这是"连榜≠会涨"的唯一防线。
 *
 * ★ 证据分级（第 5 节）：每个结论旁挂一枚等级徽章。等级与理由**全部来自 picks_data.ledger**
 *   （picks_core.buildLedger 由实测数字算出），前端一个数字都不写死 —— 手写等级会随数据变化
 *   变成假话，而这正是本会话两次翻案的根因。等级定义与禁用清单是"规则"，作为常量放在本文件。
 * ==========================================================================*/
"use strict";

var pkData = null, pkLoading = false, pkErr = "", pkTried = false;
/* 当前聚焦的榜：all（两榜对照）/ short / mid。
 * 工具栏拆成两个按钮后，点「📈 短线」直接落到短线榜、点「🎯 中线」落到中线榜 ——
 * 焦点只影响**渲染哪几节**，数据始终是同一份（切换不需要重新加载）。 */
var pkFocus = "all";
/* 左侧「观察池」是否只看精选（质量 A/B + 成交额 ≥2 亿）。默认 false = 看全集。 */
var lsSelectOnly = false;
function pkToggleLsSelect() { lsSelectOnly = !lsSelectOnly; renderPicksModal(); }

/* ---------- 主表徽章：两榜各自的连榜天数 ----------
 * 短线 📈（沿用旧图标，老习惯不变）、中线 🎯。
 * **两个徽章都在**：只显示一个会让人以为"它只有那一条记录"。
 * 无数据 / 不在榜 → 空串，与 sigTagHtml 同款降级。 */
/* ★ N323（方案 O1 的界面那一半）：徽章的**数据日**必须看得见（取不到就留空，**不许编**）。
 *   `leftside.asOf` = 收盘链 leftside 步写的；`meta.barsLast` = 日线末根（短线/中线连榜同源）。 */
function pkAsOf() { try { var L = (pkData && pkData.leftside) || {}; return L.asOf || L.barLast || (pkData && pkData.meta && pkData.meta.barsLast) || ""; } catch (e) { return ""; } }
function pkBadgeTagHtml(icon, n, label) {
  var asOf = pkAsOf();
  var tip = "连续 " + n + " 天被" + label + "选股选中（入选记录，不代表会涨；详见「📈 短线选股 / 🎯 中线选股」）" +
    (asOf ? "｜**收盘口径**，数据日 " + asOf + "（盘中不刷新 —— 与「低位观察 / 低位转折」那两枚实时徽章不是同一个时钟）" : "");
  return '<span class="pktag' + (n >= 3 ? " hot" : "") + (icon === "🎯" ? " mid" : "") + '" title="' + esc(tip) + '">' + icon + n + "</span>";
}
function picksBadgeHtml(code) {
  if (!pkData) return "";
  var ts = pkData.tracks || {};
  var s = (ts.short && ts.short.badges) || pkData.badges || {};
  var mo = (ts.mid && ts.mid.badges) || {};
  var out = "";
  if (s[code]) out += pkBadgeTagHtml("📈", s[code], "短线");
  if (mo[code]) out += pkBadgeTagHtml("🎯", mo[code], "中线");
  return out;
}

/* ---------- 主表徽章：右侧「强势回踩」（2026-09-25 用户要求"在名称代码加上右侧的标志"）----------
 * 与 📈/🎯 徽章同一个位置、同一套形状，数据来自 `picks_data.js` 的 `leftside.filterCodes.rightSide`
 * （**全集代码**，不是只发前 N 行的展示列表）。
 *
 * ★ 2026-09-26 用户决定：**左侧的两枚（🌅左池 / 🌅转折）去掉** —— 它们是
 *   `signals_core.lsState` 的同一条规则，而「🎯低位观察 / 🎯低位转折」信号徽章与
 *   「低位观察 / 低位转折」信号芯片本来就在（实时口径），行内不需要再来一套。
 *   于是这里只剩一枚：**🚀 强势回踩**（`⚠热` = 20 日涨幅 ≥60% 的过热票，它**不给目标价**）。
 *   左侧的「预挂单」清单/预告价仍在选股面板与 `leftside_watch.js` CLI 里，不受影响。
 *
 * 降级与 `sigTagHtml` / `picksBadgeHtml` 一致：数据没到位（picks_data.js 还在路上）→ 返回空串，
 * 不抛、不显示占位。`loadPicks()` 的 onload 里有 `render()` 兜底重绘，所以徽章会"稍后出现"。 */
var sideSetCache = null, sideSetBy = null;
function sideBadgeSet() {
  try {
    /* 数据源优先 `PICKS`（页面全局，loadPicks 注入的也是它），回退 `pkData`（模块内缓存）——
     * 两条都认，是因为离线测试只注入 `pkData`（document 是桩、loadPicks 跑不起来），
     * 而真页面上 `PICKS` 才是那份 script 载入的全局。`typeof` 守护：两者都未声明也不抛。 */
    var src = (typeof PICKS !== "undefined" && PICKS) ? PICKS : pkData;
    if (!src || !src.leftside) return null;
    if (sideSetCache && sideSetBy === src) return sideSetCache;
    var fc = src.leftside.filterCodes || {};
    var mk = function (v) {
      var s = {};
      if (typeof v !== "string") return s;
      v.split(",").forEach(function (c) { if (c) s[c] = 1; });
      return s;
    };
    sideSetCache = { right: mk(fc.rightSide) };
    sideSetBy = src;
    return sideSetCache;
  } catch (e) { return null; }
}
function pkSideTagHtml(icon, label, cls, tip) {
  return '<span class="sidetag ' + cls + '" title="' + esc(tip) + '">' + icon + esc(label) + "</span>";
}
function sideBadgeHtml(code) {
  var S = sideBadgeSet();
  if (!S) return "";
  var out = "";
  if (S.right[code]) {
    /* 过热票单独标：右侧清单里 20 日涨幅 ≥60% 的那批**不给目标价**，徽章上要说出来 */
    var hot = false;
    try {
      var src = (typeof PICKS !== "undefined" && PICKS) ? PICKS : pkData;
      var rs = ((src && src.leftside && src.leftside.rightSide) || []).filter(function (r) { return r.code === code; })[0];
      hot = !!(rs && rs.hot);
    } catch (e) { }
    out += pkSideTagHtml("🚀", hot ? "强势回踩⚠热" : "强势回踩", hot ? "right hot" : "right",
      "右侧·强势回踩：>MA60/>MA20 · 近 20 日 ≥20% · 现价回到 MA10 ±3%；预挂限价 = MA10，止损 −8%" +
      (hot ? "。⚠ 20 日涨幅 ≥60% 的过热票**不给目标价**" : ""));
  }
  return out;
}

function pkEnsureCss() {
  if (document.getElementById("pkCss")) return;
  var box = document.createElement("div");
  box.innerHTML = '<style id="pkCss">' + [
    ".pktag{font-size:calc(9px * var(--fs)); padding:0 4px; border-radius:6px; margin-right:4px; white-space:nowrap;",
    "  background:var(--warnbg); color:#e3b341; border:1px solid var(--warn, #d29922);}",
    ".pktag.hot{background:#3d2414; color:#ffb86b; border-color:#d29922; font-weight:700;}",
    /* 中线徽章：与短线同形状、不同色，两枚并排时可区分 */
    ".pktag.mid{background:#122a2e; color:#5fd0e0; border-color:#2f7a86;}",
    ".pktag.mid.hot{background:#123a40; color:#8ef0ff; border-color:#39a4b4; font-weight:700;}",
    /* 右侧标志（2026-09-25 用户要求；2026-09-26 只留这一枚）：与 📈/🎯 同形状，橙红＝强势回踩。
     * 左侧那两枚（🌅左池/转折）已去掉 —— 同一条规则由「🎯低位观察/低位转折」信号徽章与信号芯片表达。 */
    ".sidetag{font-size:calc(9px * var(--fs)); padding:0 4px; border-radius:6px; margin-right:4px;",
    "  white-space:nowrap; border:1px solid var(--line);}",
    '.sidetag.right{background:#33200f; color:#ffab5e; border-color:#b5701f; font-weight:700;}',
    '.sidetag.right.hot{background:#3d1a12; color:#ff8a6b; border-color:#c0392b;}',
    /* 证据等级徽章：等级低→高 由灰到绿；已否证=红、事实/方法学=蓝、数据不可用=褐 */
    ".mcg{display:inline-block; min-width:calc(20px * var(--fs)); text-align:center;",
    "  font-size:calc(10px * var(--fs)); padding:0 4px; border-radius:5px; margin-right:4px;",
    "  font-weight:700; vertical-align:middle; white-space:nowrap;",
    "  background:var(--panel2); color:var(--sub); border:1px solid var(--line);}",
    ".mcg.g0{background:#2a2320; color:#b08968; border-color:#5a4632;}",
    ".mcg.g1{background:#2a2320; color:#d0a26a; border-color:#6b5233;}",
    ".mcg.g2{background:#1f2a1c; color:#8fbf7f; border-color:#3f5a34;}",
    ".mcg.g3{background:#1b2f22; color:#5fd39a; border-color:#2f7a52;}",
    ".mcg.g4{background:#12331f; color:#7ef0b0; border-color:#2f9e63;}",
    ".mcg.gx{background:#33202a; color:#e08a9a; border-color:#7a3b4c;}",
    ".mcg.gf{background:var(--panel2); color:var(--accent); border-color:#39507a;}",
    ".mcTop{border-left:3px solid var(--warn, #d29922); padding-left:8px;}",
    "html[data-fsbig='1'] .pktag{display:none;}",
    ".pkwrap{font-size:calc(13px * var(--fs));}",
    ".pkwrap table{width:100%; border-collapse:collapse; margin:6px 0 10px;}",
    ".pkwrap th{text-align:left; color:var(--sub); font-weight:600; font-size:calc(11px * var(--fs));",
    "  border-bottom:1px solid var(--line); padding:4px 6px; white-space:nowrap;}",
    ".pkwrap td{padding:4px 6px; border-bottom:1px solid var(--line); vertical-align:top;}",
    ".pkwrap tr:hover td{background:var(--panel2);}",
    ".pkwrap .code{color:var(--sub); font-size:calc(11px * var(--fs)); margin-left:4px;}",
    ".pkwrap .why{color:var(--sub); font-size:calc(11px * var(--fs));}",
    ".pkwrap .sec{margin:12px 0 2px; font-size:calc(12px * var(--fs)); color:var(--accent); font-weight:700;",
    "  border-bottom:1px solid var(--line); padding-bottom:4px;}",
    ".pkwrap .lim{color:var(--sub); font-size:calc(11px * var(--fs)); line-height:1.7;}",
    ".pkwrap .num{font-variant-numeric:tabular-nums;}",
    ".pkwrap .pkhd{color:var(--sub); font-size:calc(12px * var(--fs)); margin-bottom:6px; line-height:1.7;}",
    ".pkwrap .chip{display:inline-block; padding:0 6px; border-radius:6px; background:var(--panel2); color:var(--txt);",
    "  font-size:calc(11px * var(--fs)); margin-right:6px;}",
    /* 榜切换条：工具栏拆成两个按钮之后，这里还能就地切换（不必关弹窗重开） */
    ".pktabs{display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:0 0 10px;",
    "  padding:8px 10px; background:var(--panel2); border:1px solid var(--line); border-radius:10px;",
    "  position:sticky; top:0; z-index:2;}",
    ".pktabs button{background:var(--panel); border:1px solid var(--line); color:var(--sub);",
    "  padding:5px 12px; border-radius:8px; cursor:pointer; font-size:calc(12px * var(--fs)); white-space:nowrap;}",
    ".pktabs button:hover{border-color:var(--accent); color:var(--txt);}",
    ".pktabs button.active{background:var(--accent); color:var(--onaccent); border-color:var(--accent); font-weight:700;}",
    ".pktabs .pkthint{color:var(--sub); font-size:calc(11px * var(--fs)); margin-left:auto;}"
  ].join("\n") + "</style>";
  document.head.appendChild(box.firstElementChild);
}

/* ---------- 取数（幂等；失败只记录，不弹错） ---------- */
/* focus：'all' | 'short' | 'mid'（工具栏两个按钮各自落到自己那一榜；不传则保持当前焦点） */
function loadPicks(force, focus) {
  if (focus) pkFocus = focus;
  if (force) { pkData = null; pkTried = false; }
  if (pkData || pkLoading) { if (pkData) renderPicksModal(); return; }
  if (typeof PICKS !== "undefined" && PICKS && !force) { pkData = PICKS; renderPicksModal(); return; }
  if (pkLoading) return;
  pkLoading = true; pkErr = "";
  renderPicksModal();
  var s = document.createElement("script");
  /* 不能带 ?_= 时间戳：URL 每次都变会让 ETag/304 永不命中，每开一次面板就整份重传
   * （test_dashboard.js 有回归断言锁定这条） */
  s.src = "picks_data.js";
  s.onload = function () {
    pkLoading = false; pkTried = true;
    if (typeof PICKS === "undefined" || !PICKS) { pkErr = "选股数据为空"; return renderPicksModal(); }
    pkData = PICKS; renderPicksModal();
    /* 徽章要用同一份数据 → 数据到位后重绘一次表格（diff-render，代价很低） */
    try { if (typeof render === "function") render(); } catch (e) { }
  };
  s.onerror = function () {
    pkLoading = false; pkTried = true;
    pkErr = "加载失败：请先运行 node picks_core.js --export 生成 picks_data.js";
    renderPicksModal();
  };
  document.head.appendChild(s);
}

/* 就地切换聚焦的榜（只重绘面板，不重新取数） */
function pkSetTrack(k) {
  pkFocus = (k === "short" || k === "mid") ? k : "all";
  renderPicksModal();
  /* 弹窗/页面滚动回顶部：切换后停在半空中会看不到刚切换的结果 */
  try {
    var box = document.getElementById("picksView");
    var m = box && box.closest ? box.closest(".modal") : null;
    if (m) m.scrollTop = 0;
  } catch (e) { }
}

/* ============================================================================
 * 🌅 左侧「预挂单」清单（提前埋伏用）
 *
 * 这一块回答的是「我偏向提前埋伏，怎么提前建仓」。它与上面所有块的关系：
 *   上面的榜是**右侧**的（②站上MA20 + ③温和放量 都是"转折已经发生"的结果），
 *   结构上买不到低位 —— 实测 002281 在低位两天只给 4.7/50（名次 431/792）。
 *   所以左侧另给一份清单，而它**唯一确定的优势是入场价**：
 *   实测转折日开盘仅高于前收盘 0.37%（169.00 对 188.00 的确认日开盘，差 11.4pp）。
 *
 * ⚠ 前端一个数字都不写死：规则、计数、清单、免责全部来自 pack.leftside（leftside_core 算的）。
 *   缺失（旧数据包）时只显示一句"请重跑 --reexport"，不抛。
 * ==========================================================================*/
function pkLeftsideBlock(L) {
  var h = '<div class="sec" style="border:0;margin-top:10px;">🌅 左侧「预挂单」清单：提前埋伏怎么落地</div>';
  if (!L || L.error) {
    h += '<div class="fempty">左侧清单不可用' + (L && L.error ? "：" + esc(L.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 <code>node picks_core.js --reexport</code>；或直接 <code>node leftside_watch.js</code></div>";
    return h;
  }
  var st = L.staleness || {};
  /* ★ 左右两侧**各自的**量能状态适用规则（用户要求"左右两侧各自独立成规则"）。
   *   两条规则的触发与执行互不相同，只有"什么时候可以用"共用同一套实测依据
   *   —— 这一栏必须放在清单**之前**，因为"今天该不该动手"比"买哪只"更靠前。 */
  var SG = L.stateGates;
  if (SG && SG.left && SG.right) {
    var gcls = function (g) { return g.allow ? "up" : "down"; };
    /* ★ 两侧的实测依据**从 pack 读**。旧版在这里写死了「放量 +0.95%（非重叠 t 0.7）／…」这两串数字，
     *   后端 2026-09-25 补跑长历史（另一条复权序列）之后，前端那串就成了**假数字**。
     *   两段面板并列，功效一律用**非重叠 t**（i），重叠口径的日 t 会高估。 */
    var gateEv = function (g) {
      var EV = (g && g.evidence) || {};
      var f = function (bs, label) {
        if (!bs) return "";
        return label + " " + ["放量", "中性", "缩量"].map(function (k) {
          var b = bs[k]; if (!b) return k + " —";
          return k + " <b>" + (b.net > 0 ? "+" : "") + pkNum(b.net, 2) + "%</b>（i" + pkNum(b.ti, 1) +
            " · " + b.days + " 天）";
        }).join("／");
      };
      return f(EV.byState, "生产") + (EV.byStateLong ? "<br>" + f(EV.byStateLong, "长历史") : "") +
        (EV.caveat ? '<br><span class="why">' + esc(EV.caveat) + "</span>" : "");
    };
    h += '<div class="pkhd"><b>🚦 今天这两侧能不能用（各自独立判断，依据 = t−1 量能状态「' +
      esc(SG.prevState || "—") + '」）</b></div>' +
      '<table><tr><th>侧</th><th>形态</th><th>该侧规则</th><th>今天</th><th>依据（同状态实测净超额 · 5 日 · i = 非重叠 t）</th></tr>' +
      '<tr><td><b>左侧</b></td><td class="why">低位转折：跌透了会反转</td>' +
      '<td class="why">收盘 &lt; MA60 且区间位 ≤35% + 当日涨 ≥2% + 量比 ≥1.3；<b>预挂限价 = 今收</b>，止损 −8%</td>' +
      '<td class="' + gcls(SG.left) + '"><b>' + (SG.left.allow ? "✅ 可动用" : "⛔ 不动手") + '</b></td>' +
      '<td class="why">' + gateEv(SG.left) + '</td></tr>' +
      '<tr><td><b>右侧</b></td><td class="why">强势回踩：强势股回均线再上</td>' +
      '<td class="why">收盘 &gt; MA60 且 &gt; MA20 · 近 20 日 ≥20% · 现价在 MA10 ±3% 内；<b>预挂限价 = MA10</b>，止损 −8%</td>' +
      '<td class="' + gcls(SG.right) + '"><b>' + (SG.right.allow ? "✅ 可动用" : "⛔ 不动手") + '</b></td>' +
      '<td class="why">' + gateEv(SG.right) + '</td></tr></table>' +
      '<div class="pkhd why">' + esc(SG.left.reason) + '<br>' + esc(SG.right.reason) + '<br>' +
      esc(SG.note) + '<br>⚠ 两条的**非重叠 t 都 < 2**（左侧放量 0.7~0.8、右侧放量 0.4 / 长样本 −2.2）' +
      '⇒ 这是「少在负期望状态里动手」的纪律，不是「放量就一定赚」。基准：' + esc((SG.left.evidence || {}).panel || "") + '</div>';
  }
  h += '<div class="pkhd">现行选股榜是<b>右侧</b>的（②站上 MA20 + ③温和放量 都是「转折已发生」的结果），' +
    '结构上买不到低位 → 本栏另给一份低位清单。它<b>不参与排序</b>：入场价上确有一点优势（实测转折日开盘仅高于前收盘 <b>0.37%</b>，002281），' +
    '但按「预挂限价 = 今收」下单<b>只有 88.9% 能成交</b> —— 挂不到的 11.1% 全是高开票（5 日 <b>+8.32%</b> 对成交组 +1.23%）。</div>';

  /* 时效：这一行是这块的"保质期标签"，判错的后果是照着一份过期清单挂单 */
  h += '<div class="pkhd ' + (st.fresh ? "" : "why") + '">生成 <b>' + esc(L.gen || "—") + '</b> · 日线至 ' +
    esc(L.barLast || "—") + ' · 快照 ' + esc(L.snapTs || "—") + ' · <b>' + esc(st.note || "") + '</b></div>';
  if (!st.fresh) {
    h += '<div class="pkhd why">⚠ 盘前口径：日线还没含当日，清单用<b>快照价补了一根</b>算出来的 —— ' +
      '它比收盘口径更"活"（成交量还是半截的，量比会变）。收盘链会在 15:05 后自动重算成收盘口径。</div>';
  }

  var c = L.counts || {};
  h += '<div class="pkhd">规则：' + esc((L.rule || {}).pool || "—") + '；预告 = 池 + 当日涨 ≥ ' +
    esc(String((L.rule || {}).chgMin)) + '% + 量比 ≥ ' + esc(String((L.rule || {}).volX)) +
    ' · 观察池 <b>' + (c.pool == null ? "—" : c.pool) + '</b> 只（' + (c.poolPct == null ? "—" : c.poolPct) + '%）' +
    ' · 预告 <b>' + (c.turn == null ? "—" : c.turn) + '</b> 只 · 日线停更 <b>' + (c.stale == null ? "—" : c.stale) + '</b> 只（†）</div>';

  /* 预挂单表：这是"能照着下单"的那张表。精选开关同样过滤预告（质量A/B + 成交额≥2亿）。 */
  h += '<div class="pkhd" style="margin-top:8px;"><b>① 预告（低位转折：当天已放量收阳）—— ' +
    '次日开盘前按「预挂限价」挂单</b>' +
    (lsSelectOnly ? ' <span class="why">（精选：质量A/B + 成交额≥2亿）</span>' : '') + '</div>';
  var turns = lsSelectOnly ? (L.turnsSelect || []) : (L.turns || []);
  var turnsTotal = lsSelectOnly ? (L.turnsSelectTotal == null ? turns.length : L.turnsSelectTotal)
    : (L.turnsTotal == null ? turns.length : L.turnsTotal);
  if (!turns.length) {
    h += '<div class="fempty">' + (lsSelectOnly
      ? '今日无精选预告 —— 触发且「质量 A/B + 成交额≥2亿」的标的为空。'
      : '今日无预告 —— 触发条件较严（实测平均 26 只/天、只覆盖 149/335 天）。这时左侧要做的就是"没有就不动手"。') + '</div>';
  } else {
    if (turnsTotal > turns.length) {
      h += '<div class="pkhd why">⚠ 共 <b>' + turnsTotal + '</b> 只，此处只展示前 <b>' + turns.length +
        '</b> 只（按当日涨幅降序）—— 完整清单：<code>node leftside_watch.js</code></div>';
    }
    h += "<table><tr><th>代码</th><th>名称</th><th>环节</th><th>现价</th><th>涨跌%</th>" +
      "<th>区间位%</th><th>距MA60%</th><th>量比</th><th>预挂限价</th><th>止损价(−8%)</th></tr>";
    turns.forEach(function (r) {
      h += "<tr><td>" + esc(r.code) + "</td><td><b>" + esc(r.name) + (r.stale ? "†" : "") + "</b></td>" +
        '<td class="why">' + esc(r.seg || "—") + "</td>" +
        '<td class="num">' + pkNum(r.price, 2) + "</td>" +
        '<td class="num ' + cls(r.chg) + '">' + pkPct(r.chg) + "</td>" +
        '<td class="num">' + pkNum(r.pos, 0) + "</td>" +
        '<td class="num ' + cls(r.dev60) + '">' + pkPct(r.dev60) + "</td>" +
        '<td class="num">' + pkNum(r.volRatio, 2) + "</td>" +
        '<td class="num"><b>' + pkNum(r.limitHint, 2) + "</b></td>" +
        '<td class="num" style="color:var(--warn);">' + pkNum(r.stopPrice, 2) + "</td></tr>";
    });
    h += "</table>";
  }

  /* 观察池：不是"精选名单"，是"还在地上"的全集 → 必须把规模说清。
   * 精选观察池：加「质量 A/B + 成交额 ≥2 亿」工程约束（与中线榜同阈值），
   * 只是把全集收窄成可操作名单，不声称 alpha（两个视图并存，点开关切换）。 */
  var pool = lsSelectOnly ? (L.poolSelect || []) : (L.pool || []);
  var poolTotal = lsSelectOnly ? (L.poolSelectTotal == null ? pool.length : L.poolSelectTotal)
    : (L.poolTotal == null ? pool.length : L.poolTotal);
  var shown = lsSelectOnly ? (L.poolSelectShown == null ? pool.length : L.poolSelectShown)
    : (L.poolShown == null ? pool.length : L.poolShown);
  if ((L.pool || []).length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>② 观察池</b>' +
      '<span style="float:right;font-weight:400;"><button data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;pkToggleLsSelect&quot;,[]]]" style="cursor:pointer;">' +
      (lsSelectOnly ? "🔍 精选（质量A/B + ≥2亿）" : "🔍 看精选") + "</button></span>" +
      "<br>按距 MA60 从深到浅，展示前 " + shown +
      " / " + poolTotal + "）—— " + (lsSelectOnly ? "精选名单（质量 A/B + 成交额 ≥2 亿）" : "它是<b>超集</b>，不是精选名单") + "</div>";
    h += "<table><tr><th>代码</th><th>名称</th><th>环节</th><th>现价</th><th>涨跌%</th>" +
      "<th>区间位%</th><th>距MA60%</th><th>量比</th></tr>";
    pool.forEach(function (r) {
      h += "<tr><td>" + esc(r.code) + "</td><td>" + esc(r.name) + (r.stale ? "†" : "") + "</td>" +
        '<td class="why">' + esc(r.seg || "—") + "</td>" +
        '<td class="num">' + pkNum(r.price, 2) + "</td>" +
        '<td class="num ' + cls(r.chg) + '">' + pkPct(r.chg) + "</td>" +
        '<td class="num">' + pkNum(r.pos, 0) + "</td>" +
        '<td class="num ' + cls(r.dev60) + '">' + pkPct(r.dev60) + "</td>" +
        '<td class="num">' + pkNum(r.volRatio, 2) + "</td></tr>";
    });
    h += "</table>";
  }

  /* 执行四条：这一块真正值钱的部分（纯机制，不依赖预测力） */
  h += '<div class="pkhd" style="margin-top:8px;"><b>③ 执行（左侧的钱在这里，不在选得更准）</b></div>' +
    '<div class="lim">' +
    "1) <b>开盘前挂限价单</b>，限价锚 = 今收 —— 转折日开盘只比前收盘高 0.37%（买到的<b>价</b>更好）；但限价单<b>只成交 88.9%</b>，挂不到的高开票 5 日 +8.32% 对成交组 +1.23% ⇒ 这条买法自己扣掉约 1.2pp（判据 <code>node tools/ls_fill_audit.js</code>）。<br>" +
    "2) <b>分 3 笔</b>：触发日 1/3、次日 1/3、确认后 1/3 —— 左侧的早期触发要先挨 −2.4% ~ −8.0% 的浮亏（002281 实测）。<br>" +
    "3) <b>持有 5–10 天</b>：成本/天 1日 0.30% → 5日 0.06% → 10日 0.03%，套短线 5 日档会把优势吃光。<br>" +
    "4) <b>止损 −8% ~ −10%</b>（不是 −4%）、单票 5–8%：左侧是「多次小亏 + 少数大赚」，靠盈亏比不靠胜率。<br>" +
    "5) 第 3 笔的条件用实测的那一条：首仓后第 3 个交易日看<b>资金是否持续</b>（+0.57% 对 −0.96%）；" +
    "缩量整理 / 仍站上 MA20 / 首仓后浮盈 <b>都不加分</b>。</div>";

  h += '<div class="lim"><b>⚠ 这不是买入信号</b>：' +
    '<b>没有已验证的超额</b>（文档口径：扣费后净 +0.07%/3日、+0.05%/5日，非重叠 t≈1.9 &lt; 2，留出段与三段切分均反号；' +
    '当前窗口全部触发：5 日池内净超额 −0.00%、非重叠 t 0.76）。8 条左侧排序 + 16 个「触发×排序」组合<b>全部过不了留出检验</b>；' +
    '「精选」（质量 A/B + 成交额 ≥2 亿）与非精选两组也都 |t| &lt; 2 ⇒ 它只回答「拿不拿得住」，<b>不是选股优势</b>。见 <code>左侧交易改造方案.md</code>。</div>';
  h += '<div class="pkhd why">复现：<code>node leftside_watch.js --pool 25</code> · ' +
    '<code>node _ls_holdout.js</code>（推翻结论的那一步）</div>';

  /* ⑤ 右侧「强势回踩」—— 用户要求"大涨的票多考虑"，先量了追涨、再给能落地的那一半。
   * 数据全部来自 pack.leftside.rightSide / rightNote（leftside_core 算的），前端不写死数字。
   * ★ 排序里**不参与**：这条形态只到"方向一致的待验证假设"（非重叠 t 未达 2），所以它只出现在这一栏。 */
  var rs = L.rightSide || [];
  var rsSel = L.rightSelect || rs.filter(function (r) { return (r.grade === "A" || r.grade === "B") && r.amountYi >= 2; });
  var cnt = L.counts || {};
  var RN = (L.rightNote && typeof L.rightNote === "object") ? L.rightNote : null;
  h += '<div class="sec" style="border:0;margin-top:14px;">🚀 右侧「强势回踩」：大涨过的票，只能这样买</div>';
  /* ① 追涨为什么不成立 —— 这一节必须放在名单**前面**：先给反证，再给能挂单的行。 */
  if (RN && RN.chase) {
    h += '<div class="pkhd"><b>' + esc(RN.chase.title) + '</b></div><table>';
    RN.chase.rows.forEach(function (r) {
      h += '<tr><td class="why" style="width:46%;">' + esc(r.label) + '</td><td>' + esc(r.v) + "</td></tr>";
    });
    h += "</table>";
    h += '<div class="pkhd why">' + esc(RN.chase.verdict) + '</div>';
    /* ★ 来源与"能不能当精确读数用"必须一起显示（本轮复检发现这组数**无法用当前脚本逐数复现**） */
    if (RN.chase.source) h += '<div class="pkhd why">' + esc(RN.chase.source) + '</div>';
  }
  /* ② 能落地的那一半 + 量能状态分档（§九十八 的教训：同一形态的超额由大盘量能状态决定）
   *   ★ 2026-09-25 复检：两段面板并列（生产 499 天 / 冻结长历史 859 天，另一条复权序列）。
   *     后端 499 天那列与旧文案同源并逐数复现，长历史那列是本轮补跑的 —— 前端两段都渲染，
   *     否则"长样本推翻放量最强"这个结论在界面上就看不见。 */
  if (RN && RN.pullback) {
    var pbRows = function (rows) {
      var t = "<table><tr><th>大盘量能状态</th><th>事件/覆盖天数</th><th>次日开盘超额(5日)</th><th>扣费净</th>" +
        "<th>中位</th><th>胜率</th><th>日t</th><th>非重叠t</th></tr>";
      (rows || []).forEach(function (s) {
        t += "<tr><td><b>" + esc(s.state) + "</b></td><td class=\"num\">" + esc(s.n) + "</td>" +
          '<td class="num ' + cls(parseFloat(s.mean)) + '">' + esc(s.mean) + "</td>" +
          '<td class="num ' + cls(parseFloat(s.net)) + '">' + esc(s.net) + "</td>" +
          '<td class="num why">' + esc(s.med) + "</td><td class=\"num\">" + esc(s.win) + "</td>" +
          '<td class="num">' + esc(s.t) + '</td><td class="num">' + esc(s.ti) + "</td></tr>";
      });
      return t + "</table>";
    };
    h += '<div class="pkhd" style="margin-top:8px;"><b>' + esc(RN.pullback.title) + '</b></div>';
    h += '<div class="pkhd">' + esc((RN.pullback.pooled || {}).label || "") + "：<b>" + esc((RN.pullback.pooled || {}).v || "") + "</b></div>";
    if (RN.pullback.pooledLong) {
      h += '<div class="pkhd">' + esc(RN.pullback.pooledLong.label || "") + "：<b>" + esc(RN.pullback.pooledLong.v || "") + "</b></div>";
    }
    h += pbRows(RN.pullback.byState);
    if (RN.pullback.byStateLong) {
      h += '<div class="pkhd why" style="margin-top:6px;">↓ 同口径 · <b>冻结长历史 859 天</b>（另一条复权序列）—— 顺序会反过来</div>';
      h += pbRows(RN.pullback.byStateLong);
    }
    h += '<div class="pkhd why">' + esc(RN.pullback.verdict) + '</div>';
  }
  if (RN && RN.basis) h += '<div class="pkhd why">' + esc(RN.basis) + '</div>';
  /* ③ 名单 */
  if (!rs.length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>今日名单</b></div>';
    h += '<div class="fempty">今日无强势回踩标的 —— 条件：站上 MA60 且 MA20 · 近 20 日涨幅 ≥ 20% · 现价回到 MA10 ±3% 内。这时"没有就不动手"。</div>';
  } else {
    h += '<div class="pkhd" style="margin-top:8px;"><b>今日名单（规则：' + esc((L.rule || {}).right || "—") + '）</b>' +
      '<span class="why">　★ 收 ' + esc(pkAsOf() || "—") + ' 口径（形态层只读日线，盘中不刷）· 预挂限价 = MA10</span></div>' +
      '<div class="pkhd">符合 <b>' + (L.rightTotal == null ? rs.length : L.rightTotal) + '</b> 只' +
      '，其中「质量 A/B + 成交额 ≥2 亿」的精选 <b>' + (L.rightSelectTotal == null ? rsSel.length : L.rightSelectTotal) + '</b> 只' +
      '，20 日涨幅 ≥60% 的过热票 <b>' + (cnt.rightHot == null ? "—" : cnt.rightHot) + '</b> 只（不给目标价）' +
      ' —— 展示前 ' + rs.length + ' 只（按距 MA10 由近到远）</div>';
    h += "<table><tr><th>代码</th><th>名称</th><th>环节</th><th>现价</th><th>涨跌%</th><th>20日%</th>" +
      "<th>距MA10%</th><th>区间位%</th><th>质量</th><th>成交额亿</th><th>预挂限价(=MA10)</th><th>止损(−8%)</th><th>目标(+10%)</th></tr>";
    rs.forEach(function (r) {
      h += "<tr><td>" + esc(r.code) + "</td><td><b>" + esc(r.name) + (r.stale ? "†" : "") + "</b></td>" +
        '<td class="why">' + esc(r.seg || "—") + "</td>" +
        '<td class="num">' + pkNum(r.price, 2) + "</td>" +
        '<td class="num ' + cls(r.chg) + '">' + pkPct(r.chg) + "</td>" +
        '<td class="num ' + (r.hot ? "why" : "") + '">' + pkPct(r.r20) + (r.hot ? " ⚠热" : "") + "</td>" +
        '<td class="num ' + cls(r.dev10) + '">' + pkPct(r.dev10) + "</td>" +
        '<td class="num">' + pkNum(r.pos61, 0) + "</td>" +
        '<td class="num">' + esc(r.grade || "—") + "</td>" +
        '<td class="num">' + pkNum(r.amountYi, 2) + "</td>" +
        '<td class="num"><b>' + (r.nearLimit ? "涨停附近不挂" : pkNum(r.limitHint, 2)) + "</b></td>" +
        '<td class="num" style="color:var(--warn);">' + pkNum(r.stopPrice, 2) + "</td>" +
        '<td class="num">' + (r.takePrice == null ? "过热带不给" : pkNum(r.takePrice, 2)) + "</td></tr>";
    });
    h += "</table>";
  }
  /* ④ 执行四条 */
  if (RN && RN.action) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>' + esc(RN.action.title) + '</b></div><div class="lim">';
    (RN.action.items || []).forEach(function (t, i) { h += (i + 1) + ") " + esc(t) + "<br>"; });
    h += "</div>";
  }
  /* ⑤ 用户提到的个例（万业企业）现在的位置：逐条给数，不给结论性形容词 */
  if (RN && RN.meyer) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>' + esc(RN.meyer.title) + '</b></div><table>';
    RN.meyer.rows.forEach(function (r) {
      h += '<tr><td class="why" style="width:46%;">' + esc(r.label) + '</td><td>' + esc(r.v) + "</td></tr>";
    });
    h += "</table>";
  }
  /* ⑥ 本项目最像「买活跃股」的那条信号（股性升温）point-in-time 复核为负 + 它的股性画像 */
  [RN && RN.heat, RN && RN.sustained].forEach(function (sec) {
    if (!sec) return;
    h += '<div class="pkhd" style="margin-top:8px;"><b>' + esc(sec.title) + '</b></div><table>';
    (sec.rows || []).forEach(function (r) {
      h += '<tr><td class="why" style="width:46%;">' + esc(r.label) + '</td><td>' + esc(r.v) + "</td></tr>";
    });
    h += "</table>";
    if (sec.verdict) h += '<div class="pkhd why">' + esc(sec.verdict) + '</div>';
  });

  /* ④ 历史复盘（前瞻收益）：来自 pack.leftside.verify（leftside_core.verify 算的）。
   * 把"无已验证超额"从免责里的一句话，变成一行可读的数字（过去 N 日预告的实测收益）。 */
  var v = L.verify;
  if (v && v.byH && !v.error) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>④ 历史复盘（过去 ' + esc(v.days) +
      ' 天预告的实测收益）</b></div>';
    h += "<table><tr><th>期限</th><th>触发次数</th><th>原始均值</th><th>胜率</th>" +
      "<th>超额(减池均值)</th><th>非重叠t</th><th>独立样本</th></tr>";
    (v.horizons || []).forEach(function (h) {
      var b = v.byH[h]; if (!b) return;
      h += "<tr><td>" + h + "日</td>" +
        '<td class="num">' + b.turnN + "</td>" +
        '<td class="num ' + cls(b.rawMean) + '">' + pkPct(b.rawMean) + "</td>" +
        '<td class="num">' + (b.winPct == null ? "—" : b.winPct + "%") + "</td>" +
        '<td class="num ' + cls(b.exMean) + '">' + pkPct(b.exMean) + "</td>" +
        '<td class="num">' + (b.tIndep == null ? "—" : b.tIndep) + "</td>" +
        '<td class="num">' + b.nIndep + "</td></tr>";
    });
    h += "</table>";
  }
  return h;
}

/* ---------- 渲染 ---------- */
function renderPicksModal() {
  var box = document.getElementById("picksView");
  if (!box) return;
  box.innerHTML = picksHtml(pkData, pkFocus);
  /* 作战单是独立文件（要用美股当晚与夜盘行情），异步加载到位后只重绘这一块，
   * 不重绘整页 —— 否则每次打开面板都要把两份数据都等到齐才显示。 */
  loadNight(false, function () {
    var nb = document.getElementById("pkNightBox");
    if (nb) nb.innerHTML = pkNightBlock();
  });
}

function pkPct(v) { return v == null ? "—" : (v > 0 ? "+" : "") + fmt(v, 2) + "%"; }
function pkNum(v, d) { return v == null ? "—" : fmt(v, d == null ? 2 : d); }

/* ---------- 证据等级徽章 ----------
 * 等级与理由**全部来自数据包**（picks_core.buildLedger 由实测数字算出），前端一个数字都不写死：
 * 手写等级会随数据变化变成假话，而这正是本会话两次翻案的根因。 */
var MC_LEVELS = [
  ["E0", "直觉：没有可用数据"],
  ["E1", "可算出：不可回放或缺纯净口径对照"],
  ["E2", "可回放：point-in-time 可重建，但未过门槛"],
  ["E3", "有超额：过 G3（独立交易日 ≥ 60 且日级配对占优）与 G4（三档一致）"],
  ["E4", "稳健：E3 且跨越 ≥ 2 种量能状态"]
];
/* 方法论禁令：常量，不属于数据，所以放前端；与 picks_core.MC.banned 同源同序 */
var MC_BANNED = [
  "禁止用当前快照给历史日打分后宣称优势",
  "禁止用合并 n 代替日级配对（重叠窗口会把同一段行情重复计数上万次）",
  "禁止只用 top10 名单做样本（30 日 = 300 个高度重叠的观测）",
  "禁止回填首日不做 warmup（首日会被误标成「新进」）",
  "禁止在未减自相关时使用「越长越好 / 连续越多越好」",
  "禁止在量能序列不足时做量能条件化结论",
  "禁止改窗口而不重报旧窗口结果"
];

function mcGradeHtml(grade, why) {
  if (!grade) return "";
  var cls = grade === "已否证" ? "gx"
    : (grade === "数据不可用" || grade === "等级未评估") ? "g0"
    : (grade === "事实" || grade === "方法学结论") ? "gf"
    : (/^E[0-4]$/.test(String(grade)) ? "g" + String(grade).slice(1) : "g0");
  return '<span class="mcg ' + cls + '" title="' + esc(why || "") + '">' + esc(grade) + "</span>";
}

/* 纯渲染（可离线测试）：返回完整 HTML 字符串。
 * focus：'all'（默认，两榜对照）/ 'short' / 'mid' —— 只影响**渲染哪几节**，
 * 共享证据（两假设拆分 / IC / 作战板 / 方法论 / 局限）始终都在。 */
function picksHtml(P, focus) {
  var box = (typeof pkErr === "string") ? pkErr : "";
  if (box) return '<div class="pkwrap"><div class="fempty">' + esc(box) + "</div></div>";
  if (pkLoading && !P) return '<div class="pkwrap"><div class="fempty">正在加载选股数据（picks_data.js）…</div></div>';
  if (!P || !P.meta) return '<div class="pkwrap"><div class="fempty">选股数据格式不正确</div></div>';
  var FOCUS = (focus === "short" || focus === "mid") ? focus : "all";
  var m = P.meta;
  var h = '<div class="pkwrap">';

  /* 证据台账 → id 索引。缺 ledger（旧版数据包）时全部降级为"等级未评估"，不抛。
   * 与两榜区块共用同一份索引（pkBadge），避免"同一页两个等级函数"分叉。 */
  pkSetLedger(P);
  function badge(id) { return pkBadge(id); }

  /* ★ 榜切换条放最前：工具栏是两个按钮进来的，这里要能就地换榜（且写清当前在只看哪一榜） */
  h += pkTabsHtml(P, FOCUS);

  h += '<div class="pkhd">记分卡 <b>' + esc(m.scorecard || m.rule) + "</b>（<b>两榜排序相同</b>）· 每日 top" + m.top +
    " · 往返成本 " + pkNum(m.roundTripCostPct) + "%" +
    " · 日志 <b>" + (P.meta.logDays || 0) + "</b> 日" +
    (P.logRules && Object.keys(P.logRules).length > 1
      ? "（<b>规则混合：" + esc(Object.keys(P.logRules).map(function (k) { return k + " " + P.logRules[k] + " 天"; }).join(" / ")) + "</b>）"
      : "") +
    " · 日线截至 " + esc(m.barsLast || "—") + "（<b>" + (m.barsN || "?") + "</b> 根，来源 " +
    esc(m.barsSource || "—") + (m.barsLong ? " 长历史" : " ⚠ 短历史回退") + "）" +
    " · 生成 " + esc(m.gen) + "</div>";

  /* ★ 拆榜的第一句话：两榜口径不同，不是两套参数 */
  h += pkTrackHead(P);

  /* 被排除的日志日：规则已退休 / K 线长度变了（旧记录的 dayIdx、ago 指向另一根 bar）→ 必须显性告知 */
  if (P.excludedDays && P.excludedDays.length) {
    h += '<div class="pkhd"><b>⚠ 已从统计中排除 ' + P.excludedDays.length + " 个日志日</b>：" +
      esc(P.excludedDays.map(function (x) {
        return x.date + "（" + x.why + "）";
      }).join("、")) + " —— 它们仍在日志里保留，但不参与连榜与验证。</div>";
  }

  /* ★ 全页最高证据等级：这一行是本页最重要的一句话 */
  var tg = m.topGrade || {};
  var isReady = tg.grade === "E3" || tg.grade === "E4";
  h += '<div class="pkhd mcTop">本页结论最高证据等级：' + mcGradeHtml(tg.grade, tg.why) +
    "（" + esc((MC_LEVELS.filter(function (x) { return x[0] === tg.grade; })[0] || [])[1] || "—") + "）" +
    "<br><b>" + (isReady ? "已达「有超额」门槛，仍需自行判断风险。" :
      "未达「有超额（E3）」门槛 —— <b>不构成买卖依据</b>。G3 要求独立交易日 ≥ " +
      ((m.gates && m.gates.indepDays) || 60) + "，当前面板 " + (m.indepDays || 0) + " 天。") + "</b></div>";

  /* ⓪ 大盘量能（只报状态与覆盖度：数据长度不足以做量能条件化回测，硬做就是编） */
  var rg = P.regime || {};
  if (!rg.error) {
    h += '<div class="pkhd">' + badge("L4") + " 大盘量能：<b class=\"" + (rg.state === "缩量" ? "dn" : rg.state === "放量" ? "up" : "") + "\">" +
      esc(rg.state || "未知") + "</b>（近 5 日均量 " + pkNum(rg.ma5Yi) + " vs 前 5 日 " + pkNum(rg.prev5Yi) +
      " 亿手 · 趋势比 " + pkNum(rg.trendRatio) + "；当日/5 日均 " + pkNum(rg.ratio) + "）· 量能序列 <b>" +
      (rg.volDays || 0) + "</b> 日 · 面板区间跨越 <b>" + (rg.panelStates || 1) + "</b> 种状态" +
      (rg.panelStatesDetail ? "（" + esc(Object.keys(rg.panelStatesDetail).map(function (k) { return k + " " + rg.panelStatesDetail[k] + " 天"; }).join("、")) + "）" : "") +
      " ⇒ 量能条件化回测" + (rg.canBacktest ? "<b>数据前提已满足</b>（但尚未实现）" : "仍不可做") + "</div>";
  }

  /* ① 首日上榜（观测名单）—— 文案必须带等级，不能只写"更好"：
   *    当前等级是 E2（未过 G3/G4），所以只能说"方向上有这个迹象"，不能说"是买点"。
   * ★ 拆榜后这一节**两榜各一份**：首日上榜的名单本来就不同（准入不同）。
   *   焦点为某一榜时只渲染那一份（工具栏两个按钮进来的语义）。 */
  h += pkFreshBlocks(P, FOCUS);

  /* ② 今日清单：每榜一张表（v2 的标签列 + 建议仓位 + 该榜的进入/退出口径） */
  h += pkTodayBlocks(P, FOCUS);

  /* ③ 连榜榜（记录，不是信号）—— 两榜各一份，连榜天数**不可跨榜比较** */
  h += pkStreakBlocks(P, FOCUS);

  /* ④ 验证表（日志口径，样本小）—— 两榜各一份 */
  h += pkVerifyBlocks(P, FOCUS);

  /* ③b 两假设拆分：新进 vs 持续（全池面板口径，样本远大于上面的日志分桶） */
  h += pkSplitBlock(P.split, m.topGrade);

  /* ③ 两套作战板 + 两板对照：用户的持有习惯在短线，但中线板必须一起看（成本/样本/输入的差别）
   * 顺序：对照表（决定用哪块）→ 短线板 → 中线板 */
  /* ③a 🌙 明日作战单：放在最前面 —— 用户 22:00 后打开看的就是这一块。
   * 包一层 #pkNightBox：它是独立数据文件，异步到位后只重绘这一块。 */
  h += '<div id="pkNightBox">' + pkNightBlock() + "</div>";
  /* ③a2 🌅 左侧「预挂单」清单：与作战单同属"明天怎么做"，紧挨着放。
   * 它存在的理由写在块内（现行榜是右侧的、买不到低位），数据全部来自 pack.leftside。 */
  h += pkLeftsideBlock(P.leftside);
  /* 🆚 三策略历史复盘对照：短线/中线/左侧的 verify 并排，一眼看哪个策略在哪个期限有优势 */
  h += pkVerifyCompare(P);
  h += pkBoardsBlock(P.boards);
  h += pkShortBlock(P.shortPlan, P);
  /* ③b1 滚动前进协议：紧接短线板 —— 它回答的正是"要不要换掉现行 v2 默认" */
  h += pkWfBlock(P.walkforward, P.walkforwardAll);
  h += pkMidBlock(P.midPlan);

  /* ③c 因子 × 期限 IC 矩阵：「尺度匹配」的证据 */
  h += pkIcBlock(P.ic);
  /* ③d 候选因子筛选：「还能不能优化」的直接答案（四关 + 组合层） */
  h += pkIcScreenBlock(P.icScreen);
  /* ③d2 股性专项：把"股性该不该进排序"这张可判的表放在候选筛选后面（同一个问题域） */
  h += pkCharBlock(P.charCheck);
  /* ③d3 晋级检验：四关只是 IC 层 —— 那 4 个过四关的候选到底能不能用，看这一块 */
  h += pkPromoteBlock(P.promotion);
  /* ③e 成本侧作战计划：承接"因子全部卡在成本"的结论 —— 能动的只有成本 */
  h += pkCostBlock(P.costPlan);
  /* ③f 换手粘性实验：成本侧唯一"已经确定有效"的方向上的**一次实测**（结论：预注册 band 不采纳） */
  h += pkStickyBlock(P.stickyPlan);
  /* ③g 组合约束粒度 A/B：这一块解释"为什么 capByFamily 默认开"，数字可复核 */
  h += pkCapBlock(P.capPlan);

  /* ⑤ 方法论：等级定义 + 禁用清单 + 证据台账（每条含被推翻的历史） */
  h += mcMethodHtml(P);

  /* ⑤ 局限（必须始终显示） */
  h += '<div class="sec">局限（读数前请先看这里）</div><div class="lim">';
  (m.limitations || []).forEach(function (x, i) { h += "ⓘ " + esc(x) + (i < m.limitations.length - 1 ? "<br>" : ""); });
  h += "<br>ⓘ 前瞻收益为收盘价口径，未处理涨跌停无法买入/停牌等真实约束。</div>";
  h += "</div>";
  return h;
}

/* =============================================================================
 * 选股连榜 · 短线 / 中线 两榜（本轮拆分）
 *
 * 数据来自 picks_data.js 的 `tracks`：每榜自带 today / streak / badges / verify / verifyLevel /
 * portfolio，以及 meta（评估期限、退出规则、准入条件）。**前端不写死任何一条口径** ——
 * 退出规则、期限、准入四条全部读 meta.tracks，写死就会与后端分叉（本项目吃过一次这种亏）。
 *
 * 旧数据包（没有 tracks）→ 明确标成「未拆分」，用顶层字段渲染一份，不假装有两榜。
 * ==========================================================================*/
var PK_TRACK_ORDER = ["short", "mid"];
var PK_TRACK_ICON = { short: "📈", mid: "🎯" };

/* 台账索引：块函数各自置一次，单独调用（离线测试）也能拿到等级 */
var pkLedger = {};
function pkSetLedger(P) {
  pkLedger = {};
  ((P && P.ledger) || []).forEach(function (x) { if (x && x.id) pkLedger[x.id] = x; });
}
function pkBadge(id) {
  var e = pkLedger[id];
  return e ? mcGradeHtml(e.grade, e.why + (e.note ? "｜" + e.note : ""))
    : mcGradeHtml("等级未评估", "数据包缺少 ledger 字段（旧版 picks_data.js），请重跑 --reexport");
}

/* 取两条轨道；旧数据包退化成"一份"，并如实标注。
 * focus='short'/'mid' 时只返回那一条（范围过滤），'all' 返回全部。 */
function pkTracksOf(P, focus) {
  var out;
  if (P && P.tracks && (P.tracks.short || P.tracks.mid)) {
    var order = (P.trackOrder && P.trackOrder.length) ? P.trackOrder : PK_TRACK_ORDER;
    out = [];
    order.forEach(function (k) { if (P.tracks[k]) out.push(P.tracks[k]); });
    Object.keys(P.tracks).forEach(function (k) { if (order.indexOf(k) < 0) out.push(P.tracks[k]); });
  } else {
    out = [{ key: "legacy", label: "未拆分（旧数据包）", listField: "picks", meta: null,
      badges: (P && P.badges) || {}, streak: (P && P.streak) || [], streakTotal: P && P.streakTotal,
      statDays: P && P.statDays, totalDays: null, unmeasuredDays: 0,
      today: (P && P.today) || null, verify: (P && P.verify) || {},
      verifyLevel: (P && P.verifyLevel) || {}, portfolio: (P && P.portfolio) || null, todayMissing: false }];
  }
  var f = (focus === "short" || focus === "mid") ? focus : null;
  return f ? out.filter(function (t) { return t.key === f; }) : out;
}
/* 榜切换条：ALL + 每条轨道一个按钮。切换是**就地重绘**，不重新取数。 */
function pkTabsHtml(P, focus) {
  var f = (focus === "short" || focus === "mid") ? focus : "all";
  var all = pkTracksOf(P, "all");
  if (all.length < 2) {
    return '<div class="pktabs"><span class="why">' +
      esc(all.length === 1 ? "只有一份名单（" + all[0].label + "）" : "无选股数据") + "</span></div>";
  }
  var h = '<div class="pktabs">';
  h += '<button class="' + (f === "all" ? "active" : "") + '" data-act="pkSetTrack" data-arg="[&quot;all&quot;]">两榜对照</button>';
  all.forEach(function (t) {
    h += '<button class="' + (f === t.key ? "active" : "") + '" data-act="pkSetTrack" data-arg="[&quot;' + t.key + '&quot;]">' +
      pkIconOf(t) + " " + esc(t.label) + "</button>";
  });
  var cur = all.filter(function (t) { return t.key === f; })[0];
  h += '<span class="pkthint">' + (cur
    ? "当前只显示 <b>" + pkIconOf(cur) + " " + esc(cur.label) + "</b> 的名单与验证（口径对照表始终显示两榜）"
    : "两榜并列（连榜天数不可跨榜比较）") + "</span>";
  h += "</div>";
  return h;
}
function pkIconOf(t) { return PK_TRACK_ICON[t.key] || "📈"; }
function pkSecTitle(t, text, gradeId) {
  return '<div class="sec">' + pkBadge(gradeId) + " <b>" + pkIconOf(t) + " " + esc(t.label) + "</b> · " + text + "</div>";
}
function pkMetaOf(t) { return t.meta || {}; }

/* 两榜口径总表 + 今日重叠率（拆榜后最容易骗人的一句是"两块板子不同"，所以直接给数） */
function pkTrackHead(P) {
  pkSetLedger(P);
  var ts = pkTracksOf(P);
  if (!ts.length) return "";
  var h = '<div class="sec">选股连榜：短线 / 中线 两条轨道</div>';
  h += '<div class="pkhd">拆的是<b>记录与评估口径</b>，不是选股规则：两榜排序都是 <b>' +
    esc((P.meta || {}).scorecard || "v2（只用可回放项）") + "</b>，差别在<b>准入</b>与<b>期限 / 退出</b>。" +
    "连榜天数、前瞻收益<b>都不可跨榜比较</b>（同一句「连榜 3 天」在两榜里含义不同）。</div>";
  h += "<table><tr><th>榜</th><th>评估期限</th><th>退出规则</th><th>准入（中线多出来的条件）</th><th>可测量日志</th><th>当前在榜</th></tr>";
  ts.forEach(function (t) {
    var m = pkMetaOf(t);
    var mf = m.midFilter;
    var cur = (t.streak || []).filter(function (x) { return x.isCurrent; }).length;
    h += "<tr><td><b>" + pkIconOf(t) + " " + esc(t.label) + "</b></td>" +
      '<td class="num">' + ((m.horizons || []).join(" / ") || "—") + " 日" +
      (m.mainH ? '<span class="why">（主口径 ' + m.mainH + " 日）</span>" : "") + "</td>" +
      '<td class="why">' + esc(m.exitRule || "—") + "</td>" +
      '<td class="why">' + (mf ? "质量 " + esc((mf.grades || []).join("/")) + " · 成交额 ≥" + mf.amountMinYi +
        "亿 · 收盘 > MA60 · 近 5 日 ≤+" + mf.maxChg5Pct + "%" +
        (mf.sameRanking ? "<br><b>排序与短线相同</b>（窗口不足，无证据改排序）" : "")
        : "现有门槛（与拆分前一致）") + "</td>" +
      '<td class="num">' + (t.statDays == null ? "—" : t.statDays) +
      (t.unmeasuredDays ? '<span class="why">（漏测 ' + t.unmeasuredDays + " 日）</span>" : "") + "</td>" +
      '<td class="num">' + cur + " 只</td></tr>";
  });
  h += "</table>";
  var ov = P.trackOverlap;
  if (ov && ov.midN != null) {
    h += '<div class="pkhd">今日两榜重叠：短线 ' + ov.shortN + " 只 / 中线 " + ov.midN + " 只 → <b>" +
      (ov.pct == null ? "—" : ov.pct + "%") + "</b>（" + ov.both + "/" + ov.midN + "）—— " + esc(ov.note || "") + "</div>";
  }
  ts.forEach(function (t) {
    if (t.todayMissing) {
      h += '<div class="pkhd">⚠ <b>' + esc(t.label) + "榜在当前日志日（" + esc(t.latestDate || "—") +
        "）没有记录</b>：这是拆榜前写下的旧日志格式，它<b>既不算入选也不算缺席</b>（不当成「今天没入选」，" +
        "否则会凭空打断连榜）。补齐：<b>node picks_core.js --backfill 60 --export</b></div>";
    }
  });
  return h;
}

/* ① 首日上榜：两榜各一份（首日名单本来就不同） */
function pkFreshBlocks(P, focus) {
  pkSetLedger(P);
  var m = P.meta || {};
  var h = "";
  pkTracksOf(P, focus).forEach(function (t) {
    if (!t.today || !t.today.picks || !t.today.picks.length) return;
    var badges = t.badges || {};
    var fresh = t.today.picks.filter(function (p) { return (badges[p.code] || 1) === 1; });
    h += pkSecTitle(t, "首日上榜（观察名单 " + fresh.length + " 只）", "L2");
    h += '<div class="pkhd">今天第一次进入该榜 top' + (m.top || 10) + "（昨天不在榜）。在 <b>v2 现行记分卡</b>（只用可回放项）下，" +
      "新进的方向好于持续；但该结论<b>等级不足</b> —— 见下方「两假设拆分」的档位一致性与独立交易日数。" +
      "<b>当观察名单用，不当买点用。</b>「连榜越长越好」已被否证，见底部台账。</div>";
    if (fresh.length) {
      h += "<table><tr><th>#</th><th>名称</th><th>涨跌</th><th>评分</th><th>依据</th></tr>";
      fresh.forEach(function (p) {
        h += "<tr><td class='num'>" + p.rank + "</td>" +
          "<td>" + esc(p.name) + '<span class="code">' + p.code + "</span></td>" +
          '<td class="num ' + cls(p.chg) + '">' + pkPct(p.chg) + "</td>" +
          '<td class="num">' + pkNum(p.score, 1) + "</td>" +
          '<td class="why">' + pkEntryRisk(p) + esc((p.reasons || []).join("；")) + "</td></tr>";
      });
      h += "</table>";
    } else {
      h += '<div class="fempty">该榜今天没有首日上榜的标的（全部是昨日已在榜）</div>';
    }
  });
  return h;
}

/* ② 今日清单：每榜一张表 + 该榜的组合与门槛覆盖率 */
function pkEntryRisk(p) { var r = p && p.entryRisk; return (r && r.note) ? '<span class="pktag hot">⚠ ' + esc(r.note) + "（开盘 " + (r.gapPct >= 0 ? "+" : "") + r.gapPct + "%）</span> " : ""; }
/* 精选：今日清单 */
function pkTodayBlocks(P, focus) {
  pkSetLedger(P);
  var m = P.meta || {};
  var h = "";
  pkTracksOf(P, focus).forEach(function (t) {
    if (!t.today || !t.today.picks || !t.today.picks.length) {
      h += pkSecTitle(t, "今日入选", "L6");
      h += '<div class="fempty">该榜还没有记录。收盘后服务端会自动写入，或手动跑 node picks_core.js --export' +
        (t.key === "mid" ? "（中线还要 --backfill 才能补齐历史）" : "") + "</div>";
      return;
    }
    var T = t.today, mm = pkMetaOf(t);
    var badges = t.badges || {};
    h += pkSecTitle(t, "今日入选全部（" + esc(T.date) + (T.bf ? " · 回放日" : "") +
      (T.flowOk ? " · 含资金确认" : " · 无资金确认") + " · 退出 " + esc(mm.exitRule || "—") + "）", "L6");
    h += '<div class="pkhd">评分为 <b>' + esc(m.scorecard || "") + "</b>（只用可回放项）。" +
      "股性/流通/成交额/主力<b>不参与排序</b>，只作门槛与标签 —— 它们是当前快照或仅实盘可得，拿去排序就没法回测。</div>";
    h += "<table><tr><th>#</th><th>名称</th><th>涨跌</th><th>连榜</th><th>评分</th><th>建议仓位</th><th>标签（不计分）</th><th>依据</th></tr>";
    T.picks.forEach(function (p) {
      var nn = badges[p.code] || 1;
      var ic = pkIconOf(t);
      var tags = "质量 " + (p.grade || "?") +
        " · 股性 " + (p.s30 == null ? "—" : p.s30) +
        " · " + (p.sizeBand || "—") + " " + (p.capYi == null ? "" : pkNum(p.capYi, 0) + "亿") +
        " · 额 " + (p.amountYi == null ? "—" : pkNum(p.amountYi, 2) + "亿") +
        " · 主力 " + (p.flowYi == null ? "—" : pkPct(p.flowYi * 1e0) + "亿");
      h += "<tr><td class='num'>" + p.rank + "</td>" +
        "<td>" + esc(p.name) + '<span class="code">' + p.code + "</span></td>" +
        '<td class="num ' + cls(p.chg) + '">' + pkPct(p.chg) + "</td>" +
        '<td class="num">' + (nn >= 3 ? '<span class="pktag hot">' + ic + nn + "</span>" : ic + nn) + "</td>" +
        '<td class="num">' + pkNum(p.score, 1) + "/" + (p.max || "—") + "</td>" +
        '<td class="num">' + (p.weight == null ? "—" : p.weight + "%") + "</td>" +
        '<td class="why">' + esc(tags) + "</td>" +
        '<td class="why">' + pkEntryRisk(p) + esc((p.reasons || []).join("；")) + "</td></tr>";
    });
    h += "</table>";
    var pf = t.portfolio;
    if (pf) {
      h += '<div class="pkhd">组合：' + pf.n + " 只 / <b>" + pf.distinctSegs + "</b> 个环节（单一环节上限 " +
        pf.maxPerSeg + " 只，超出会被挤掉）· 环节分布：" +
        esc(Object.keys(pf.bySeg || {}).map(function (k) { return k + "×" + pf.bySeg[k]; }).join("、")) + "</div>";
      h += '<div class="pkhd">建议仓位合计 <b>' + pkNum(pf.weightSum, 1) + "%</b> —— " + esc(pf.weightNote) + "</div>";
    }
    /* 中线那一份要报"准入把它们分开了多少"，否则"两榜不同"就只是口号 */
    if (T.midRejectedN != null) {
      h += '<div class="pkhd">中线准入：候选 <b>' + (T.shortCandidates == null ? "—" : T.shortCandidates) +
        "</b> 只 → 放行 <b>" + (T.midCandidates == null ? "—" : T.midCandidates) + "</b> 只，剔除 <b>" +
        T.midRejectedN + "</b> 只（逐条：<b>只记第一条未过的条件</b>，所以剔除只数 = 候选 − 放行）：" +
        esc(Object.keys(T.midRejected || {}).map(function (k) { return k + " " + T.midRejected[k]; }).join(" · ") || "—") + "</div>";
    }
    if (T.coverage) {
      h += '<div class="pkhd">门槛覆盖率（<b>跳过 = 回放里没有这条约束</b>）：' +
        esc(Object.keys(T.coverage).map(function (k) {
          return k + " 评估 " + T.coverage[k].checked + "/跳过 " + T.coverage[k].skipped;
        }).join(" · ")) + "</div>";
    }
  });
  return h;
}

/* ③ 连榜榜（记录，不是信号）—— 两榜各一份 */
function pkStreakBlocks(P, focus) {
  pkSetLedger(P);
  var h = "";
  pkTracksOf(P, focus).forEach(function (t) {
    var st = (t.streak || []).filter(function (x) { return x.isCurrent; });
    var ic = pkIconOf(t);
    h += pkSecTitle(t, "连榜（记录，不是买入信号）—— 当前在榜 " + st.length + " 只", "L1");
    h += '<div class="pkhd">这一节只说明“它连续被选中了几天”。<b>连榜长不代表更值得买</b>：' +
      "纯净口径下日级配对是新进占优（见下）—— 而这条否证是在 <b>3 日</b>口径下得到的；" +
      "20 日口径下持续组是唯一出现正净收益的地方，但只有 6 个非重叠窗口 → <b>不可判</b>。" +
      "这正是要拆榜的原因：<b>" + esc(t.label) + "的连榜天数只在" + esc(t.label) + "的口径下可读</b>。</div>";
    if (st.length) {
      h += "<table><tr><th>连榜</th><th>名称</th><th>跨度</th><th>资金确认</th><th>最近入选</th><th>评分</th></tr>";
      st.forEach(function (r) {
        var tip = "跨度 " + r.spanDays + " 个自然日，其中 " + r.gaps + " 天无记录（含周末/服务未运行）；" +
          "回放日 " + r.bfDays + " 天，有资金确认 " + r.flowDays + " 天";
        h += '<tr title="' + esc(tip) + '"><td class="num">' + r.streak + " 天</td>" +
          "<td>" + esc(r.name) + '<span class="code">' + r.code + "</span></td>" +
          '<td class="num">' + r.spanDays + " 天</td>" +
          '<td class="num">' + r.flowDays + " / " + r.streak + "</td>" +
          '<td class="num">' + esc(r.lastDate) + "</td>" +
          '<td class="num">' + pkNum(r.lastScore, 1) + "</td></tr>";
      });
      h += "</table>";
    } else {
      h += '<div class="fempty">该榜当前无在榜标的' +
        (t.unmeasuredDays ? "（该榜有 " + t.unmeasuredDays + " 个日志日没有记录）" : "") + "</div>";
    }
    if (t.unmeasuredDays) {
      h += '<div class="pkhd">可测量日志 <b>' + t.statDays + "</b> / " + t.totalDays + " 日（另有 " +
        t.unmeasuredDays + " 日没有这份名单）—— 缺字段<b>既不算入选也不算缺席</b>，不会凭空打断连榜。</div>";
    }
    h += '<div class="pkhd">全量连榜（含已掉出）：<b>node picks_core.js --streak</b> · 主表徽章 ' + ic +
      (ic === "🎯" ? "（中线）" : "（短线）") + "</div>";
  });
  return h;
}

/* ④ 验证表（日志口径）—— 两榜各一份，各自带证据等级 */
function pkVerifyBlocks(P, focus) {
  pkSetLedger(P);
  var m = P.meta || {};
  var hs = m.horizons || [];
  var h = "";
  pkTracksOf(P, focus).forEach(function (t) {
    var v = t.verify || {};
    var vl = t.verifyLevel || {};
    /* 列用**该榜自己的期限**（短线 1/3/5、中线 5/20）—— 同一张表套两个尺度就是拆了个寂寞 */
    var ths = (pkMetaOf(t).horizons && pkMetaOf(t).horizons.length) ? pkMetaOf(t).horizons : hs;
    ths = ths.filter(function (x) { return hs.indexOf(x) >= 0; });
    if (!ths.length) ths = hs;
    h += '<div class="sec">' + mcGradeHtml(vl.grade, vl.why) + " <b>" + pkIconOf(t) + " " + esc(t.label) +
      "</b> · 连榜档位 × 前瞻收益（日志口径，样本小）—— 样本远更大的面板口径见下一节</div>";
    if (v.buckets && Object.keys(v.buckets).length) {
      h += "<table><tr><th>档位</th>";
      ths.forEach(function (x) { h += "<th>" + x + "日 均值/胜率/n</th>"; });
      h += "<th>结论</th></tr>";
      ["1", "2", "3", "4+"].forEach(function (b) {
        if (!v.buckets[b]) return;
        h += "<tr><td>" + b + " 天</td>";
        ths.forEach(function (x) {
          var r = v.buckets[b][x] || {};
          h += '<td class="num ' + cls(r.mean) + '">' + pkPct(r.mean) + " / " + pkNum(r.win, 0) + "% / " + (r.n || 0) + "</td>";
        });
        var f = v.buckets[b][ths[0]] || {};
        h += '<td class="why">' + esc(f.verdict || "—") + "</td></tr>";
      });
      h += "</table>";
      if (v.flow) {
        h += '<div class="pkhd" style="margin-top:2px;">按当日是否有资金确认拆分（' +
          (ths[ths.length - 1] || 20) + "日）</div><table><tr><th>分组</th><th>n</th><th>均值</th><th>胜率</th></tr>";
        Object.keys(v.flow).forEach(function (b) {
          var r = v.flow[b][ths[ths.length - 1] || 20] || v.flow[b][hs[hs.length - 1]] || v.flow[b][ths[0]] || {};
          h += "<tr><td>" + esc(b) + '</td><td class="num">' + (r.n || 0) + '</td><td class="num ' + cls(r.mean) + '">' +
            pkPct(r.mean) + '</td><td class="num">' + pkNum(r.win, 0) + "%</td></tr>";
        });
        h += "</table>";
      }
      h += '<div class="pkhd">样本：成熟 ' + ((v.sample || {}).matured || 0) + " 笔 / 未成熟 " +
        ((v.sample || {}).pending || 0) + " 笔（未成熟＝前瞻窗口还没走完，不计入统计）· 独立交易日 <b>" +
        ((v.sample || {}).maturedDays || 0) + "</b>（样本量 ≠ 证据量）</div>";
    } else {
      h += '<div class="fempty">该榜样本不足，暂无法验证' +
        (t.unmeasuredDays ? "（" + t.unmeasuredDays + " 个日志日没有这份名单）" : "") + "</div>";
    }
  });
  return h;
}

/* 三策略历史复盘对照：把短线/中线（新进组）与左侧（预告）的前瞻收益并排，
 * 一眼看出哪个策略在哪个期限上有没有优势。数据：短线/中线来自 tracks.*.verify.buckets["1"]，
 * 左侧来自 pack.leftside.verify.byH（leftside_core.verify 算的，进包时挂上）。 */
function pkVerifyCompare(P) {
  var short = (P.tracks && P.tracks.short && P.tracks.short.verify && P.tracks.short.verify.buckets)
    ? P.tracks.short.verify.buckets["1"] : null;
  var mid = (P.tracks && P.tracks.mid && P.tracks.mid.verify && P.tracks.mid.verify.buckets)
    ? P.tracks.mid.verify.buckets["1"] : null;
  var ls = (P.leftside && P.leftside.verify && P.leftside.verify.byH) ? P.leftside.verify.byH : null;
  if (!short && !mid && !ls) return "";
  var h = '<div class="sec" style="margin-top:10px;">🆚 三策略历史复盘对照（新进 / 预告 · 前瞻收益）</div>';
  h += '<div class="pkhd">短线 / 中线取「新进组（连榜 1 天）」的前瞻收益，左侧取「预告（低位转折）」的前瞻收益。' +
    '三者的样本口径、期限、成本都不同，只做<b>方向对照</b>，不跨策略比绝对值。</div>';
  h += "<table><tr><th>期限</th><th>📈 短线（新进）</th><th>🎯 中线（新进）</th><th>🌅 左侧（预告）</th></tr>";
  [1, 3, 5, 10, 20].forEach(function (x) {
    var s = short && short[x] ? short[x] : null;
    var m = mid && mid[x] ? mid[x] : null;
    var l = ls && ls[x] ? ls[x] : null;
    if (!s && !m && !l) return;
    h += "<tr><td>" + x + "日</td>";
    h += '<td class="num">' + (s ? pkPct(s.mean) + " / " + pkNum(s.win, 0) + "% <span class='why'>(n" + s.n + ")</span>" : "—") + "</td>";
    h += '<td class="num">' + (m ? pkPct(m.mean) + " / " + pkNum(m.win, 0) + "% <span class='why'>(n" + m.n + ")</span>" : "—") + "</td>";
    h += '<td class="num">' + (l ? pkPct(l.rawMean) + " / " + pkNum(l.winPct, 0) + "% · 超额" + pkPct(l.exMean) +
      " · t" + (l.tIndep == null ? "—" : l.tIndep) : "—") + "</td></tr>";
  });
  h += "</table>";
  h += '<div class="lim">⚠ 这是**对照**不是结论：t &lt; 2 或均值约等于 0 都读作「无已验证优势」。' +
    '完整口径看各自原表（📈/🎯 连榜验证、🌅 左侧历史复盘）。</div>';
  return h;
}

/* 纯渲染：两假设拆分区块。与 picksHtml 一样可离线测试。 */
var PK_GROUPS = [["new", "新进（连榜 1 天）"], ["hold", "持续（连榜 ≥2 天）"],
  ["hold2", "连榜 2 天"], ["hold3", "连榜 ≥3 天"], ["none", "未入选（当日对照）"]];

/* 方法论区块：等级定义 + 门槛 + 禁用清单 + 证据台账。
 * 等级定义与禁用清单是**规则**（常量，放前端）；台账是**数据**（来自 picks_data.js）。 */
function mcMethodHtml(P) {
  var m = (P && P.meta) || {};
  var g = m.gates || {};
  var h = '<div class="sec">方法论：证据等级 · 上线门槛 · 禁用清单</div>';
  h += '<div class="pkhd">所有选股结论按同一套门槛评级，<b>等级由实测数字算出而非手写</b>——手写会随数据变化变成假话。</div>';
  h += "<table><tr><th>等级</th><th>含义</th></tr>";
  MC_LEVELS.forEach(function (x) {
    h += "<tr><td>" + mcGradeHtml(x[0]) + '</td><td class="why">' + esc(x[1]) + "</td></tr>";
  });
  h += "</table>";
  h += '<div class="pkhd">门槛：G1 可回放 · G2 纯净口径对照 · G3 独立交易日 ≥ <b>' + (g.indepDays || 60) +
    "</b> 且日级配对占优 · G4 三档定义（top10 / top30 / top100）结论一致 · G5 反例留档</div>";
  h += '<div class="pkhd"><b>禁用清单</b>（违反其中任一条得出的结论一律无效）</div>';
  h += '<div class="lim">' + MC_BANNED.map(function (x, i) { return (i + 1) + ". " + esc(x); }).join("<br>") + "</div>";

  /* 输入可用性台账：哪些输入"根本不可回放"。
   * 没有这一段，读者会以为"面板里没出现的因子就是没用"，而真相是它们还没被存档、无从验证。 */
  var IL = P && P.inputLedger;
  if (IL && !IL.error && IL.archive) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>输入可用性台账</b>（哪些输入可回放，哪些完全不可回放）</div>';
    h += '<div class="lim">情绪/资金面逐日存档：<b>' + IL.archive.days + "</b> 天" +
      (IL.archive.days ? "（" + esc(IL.archive.from) + " ~ " + esc(IL.archive.to) + "）" : "") +
      "，门槛 " + IL.archive.gate + " 天 → <b>" + (IL.archive.canReplay ? "已可回放" : "仍不可回放") + "</b><br>" +
      esc(IL.archive.why || "") + "</div>";
    h += "<table><tr><th>输入</th><th>现在可回放？</th><th>存档起点</th></tr>";
    (IL.replayableNow || []).forEach(function (x) {
      h += '<tr><td>' + esc(x.name) + '</td><td class="up">可</td><td class="why">—</td></tr>';
    });
    (IL.snapshotOnly || []).forEach(function (x) {
      h += '<tr><td>' + esc(x.name) + '</td><td class="down">不可</td><td class="why">' +
        esc(x.archivedSince || "尚未存档") + "</td></tr>";
    });
    h += "</table>";
    h += '<div class="lim">⚠ ' + esc(IL.note || "") + "</div>";
  } else if (IL && IL.error) {
    h += '<div class="lim">输入可用性台账不可用：' + esc(IL.error) + "</div>";
  }

  var lg = P && P.ledger;
  if (lg && lg.length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>证据台账</b>（含被推翻的历史；G5 要求反例必须留档）</div>';
    lg.forEach(function (e) {
      h += '<div class="pkhd">' + mcGradeHtml(e.grade, e.why) + " <b>" + esc(e.name) + "</b>" +
        '<br><span class="why">' + esc(e.why || "") + "</span>";
      if (e.note) h += '<br><span class="why">' + esc(e.note) + "</span>";
      (e.history || []).forEach(function (x) {
        h += '<br><span class="why">· [' + esc(x.round) + "] " + esc(x.verdict) + "：" + esc(x.detail) + "</span>";
      });
      h += "</div>";
    });
  } else {
    h += '<div class="fempty">台账缺失（旧版 picks_data.js）—— 请重跑 node picks_core.js --reexport</div>';
  }
  return h;
}

/* 明细表：某一口径下、某个定义的五个分组。抽出来是为了把两个口径并排渲染。
 * 第三参 idx = 大盘基准块（可能为 null / ok:false）—— 有它才多出「vs 大盘」列。 */
function pkDefsTable(src, key, H, hs, tag, idx) {
  var d = src.defs[key];
  if (!d || !d.groups) return "";
  var hasIdx = !!(idx && idx.ok);
  var h = '<div class="pkhd" style="margin-top:8px;">' + esc(tag) + " · 每日入选 " + d.top + " 只 · 入选股票日 " +
    d.selected + " 个（首日 " + d.warmupExcluded + " 个不计入分组）</div>";
  h += "<table><tr><th>分组</th><th>n</th>";
  hs.forEach(function (x) { h += "<th>" + x + "日</th>"; });
  h += "<th>" + H + "日超额<br>(池内)</th>" +
    (hasIdx ? "<th>" + H + "日超额<br>(vs " + esc(idx.primaryName || idx.primary) + ")</th>" : "") +
    "<th>" + H + "日净收益</th><th>" + H + "日净收益<br>(次日开盘入场)</th>" +
    "<th>胜率<br>毛&gt;0.5%</th><th>胜率<br>净&gt;0</th>" +
    "<th>" + H + "日残差</th><th>前20日涨幅</th>" +
    "<th>退出净收益*</th><th>持有天数*</th><th>净/天*</th><th>需毛/天*</th><th>跌停顺延*</th><th>离场原因*</th><th>结论</th></tr>";
  PK_GROUPS.forEach(function (g) {
    var x = d.groups[g[0]];
    if (!x) return;
    var m = x[H] || {}, ex = x.exit || {};
    h += '<tr><td' + (g[0] === "none" ? ' class="why"' : "") + ">" + esc(g[1]) + "</td>" +
      '<td class="num">' + (m.n || 0) + "</td>";
    hs.forEach(function (hh) { var y = x[hh] || {};
      h += '<td class="num ' + cls(y.mean) + '">' + pkPct(y.mean) + "</td>"; });
    h += '<td class="num ' + cls(m.exc) + '">' + pkPct(m.exc) + "</td>" +
      (hasIdx ? '<td class="num ' + cls(m.vsIndex) + '" title="' + esc("= 池内超额 + theme（池等权 − 指数）") + '">' +
        pkPct(m.vsIndex) + "</td>" : "") +
      '<td class="num ' + cls(m.netAt) + '">' + pkPct(m.netAt) + "</td>" +
      '<td class="num ' + cls(m.netAtOpen) + '">' + pkPct(m.netAtOpen) +
        (m.entryBlocked ? '<span class="why"> (' + m.entryBlocked + " 个开盘涨停买不到)</span>" : "") + "</td>" +
      '<td class="num">' + pkNum(m.win, 0) + "%</td>" +
      '<td class="num ' + cls(m.winNet == null ? null : m.winNet - 50) + '">' + pkNum(m.winNet, 0) + "%</td>" +
      '<td class="num ' + cls(m.resid) + '">' + pkPct(m.resid) + "</td>" +
      '<td class="num ' + cls(x.prev20) + '">' + pkPct(x.prev20) + "</td>" +
      '<td class="num ' + cls(ex.net) + '">' + pkPct(ex.net) + "</td>" +
      '<td class="num">' + pkNum(ex.days, 1) + "</td>" +
      '<td class="num ' + cls(ex.netPerDay) + '">' + pkPct(ex.netPerDay) + "</td>" +
      '<td class="num">' + pkPct(ex.requiredGrossPerDay) + "</td>" +
      '<td class="num">' + (ex.deferred == null ? "—" : ex.deferred) + "</td>" +
      '<td class="why">' + esc(Object.keys(ex.why || {}).map(function (w) { return w + "×" + ex.why[w]; }).join(" ") || "—") + "</td>" +
      '<td class="why">' + esc(m.verdict || "—") + "</td></tr>";
  });
  h += "</table>";
  var pd = d.paired;
  if (pd) {
    h += '<div class="pkhd">日级配对：可比 <b>' + pd.days + "</b> 天 · 持续占优 <b>" +
      pd.holdBetter + "</b> 天 / 新进占优 <b>" + pd.newBetter + "</b> 天 · 平均差 " +
      '<span class="' + cls(pd.meanDiff) + '">' + pkPct(pd.meanDiff) + "</span>" +
      (pd.newBetter > pd.holdBetter ? " → <b>新进占优</b>" : pd.holdBetter > pd.newBetter ? " → 持续占优" : " → 平手") + "</div>";
  }
  return h;
}

function pkSplitBlock(sp, topGrade) {
  var h = '<div class="sec">' + mcGradeHtml((topGrade || {}).grade, (topGrade || {}).why) +
    " 两假设拆分：新进 vs 持续（全池面板，样本远大于上面的日志分桶）</div>";
  if (!sp || sp.error) {
    h += '<div class="fempty">面板数据不可用' + (sp && sp.error ? "：" + esc(sp.error) : "") + "</div>";
    return h;
  }
  if (!sp.panel || !sp.defs) return h + '<div class="fempty">面板数据格式不正确</div>';
  var P = sp.panel, H = P.mainHorizon, hs = P.horizons || [], old = sp.legacy;

  h += '<div class="pkhd">面板 <b>' + P.days + "</b> 个交易日 × <b>" + P.universe + "</b> 只 × 定义 " +
    (P.definitions || []).join(" / ") + " · 主口径 " + H + " 日 · 记分卡 " + esc(P.scorecard || "—") +
    "（满分 " + (P.maxScore || "—") + "）· 日线 " + (P.barsN || "?") + " 根（" + esc(P.barsSource || "—") +
    (P.barsLong ? " 长历史" : " ⚠ 短历史回退") + "）<br>" +
    "<b>非重叠窗口 " + (P.indepWindows == null ? "—" : P.indepWindows) + " 个</b>（= " + P.days + " 天 ÷ " + H +
    " 日期限）—— 独立性看窗口数，不看相邻交易日数。结论列取自<b>超额</b>：<u>池内超额</u>＝个股收益 − 当日全池均值，" +
    "<u>相对大盘</u>＝个股收益 − 指数（见下方「两层基准」）。" +
    (P.segSize ? "<br>环节规模：共 " + P.segSize.segs + " 个，单成员 " + P.segSize.single + " / ≤2 成员 " +
      P.segSize.le2 + " / 中位 " + P.segSize.p50 + " / 最大 " + P.segSize.max +
      "（④ 已 leave-one-out：单成员环节该因子置 null，不再与 ② 重复计分）" : "") +
    (P.ohlc ? "<br>成交性数据：" + (P.ohlc.ok ? "<b>OHLC 全覆盖</b>（" + P.ohlc.codes + "/" + P.ohlc.total +
      "）→ 次日开盘入场、一字板不可买、跌停卖不掉三项检验均已生效" :
      "⚠ <b>无 OHLC</b>（" + P.ohlc.codes + "/" + P.ohlc.total + "）→ 三项成交性检验全部跳过，只能按收盘价口径读") : "") +
    (P.corrScorePrev20 ? "<br>诊断 corr(score, prev20)：" + hs.map(function (x) {
      return x + "日 " + (P.corrScorePrev20[x] == null ? "—" : P.corrScorePrev20[x]); }).join(" · ") +
      "（chg20 与 prev20 本是恒等式，但 ② 是分档函数、又被 ①③④ 稀释，实测线性相关很低 → 旧版残差并非无效，正交化只是让它语义更干净）" : "") +
    "</div>";

  /* ★ 口径对照：现行 v2（只用可回放项） vs 旧 v1（含股性/质量/盘子前视项）。
   *   两个口径只差"是否把当前快照计入分数"，而这三项在回放里逐日恒定 → 结论完全相反。 */
  if (old && old.defs) {
    h += '<div class="sec" style="border:0; margin-top:10px;">★ 口径对照：同一面板，只差“是否把当前快照计入分数”</div>';
    h += '<div class="pkhd">旧 v1 把股性 12 + 质量 12 + 盘子 11 = <b>35 分（满分 85）给了当前快照</b>，在回放里逐日不变：' +
      "它既让“连榜”变成机械结果，又把近期赢家塞进持续组。<b>v2 把这 35 分移出计分后，结论方向改变。</b></div>";
    h += "<table><tr><th>定义</th><th>口径</th><th>新进超额</th><th>持续超额</th><th>日级配对 持续 : 新进</th><th>读法</th></tr>";
    (P.definitions || []).forEach(function (key) {
      [["v2 现行（只用可回放项）", sp], ["v1 旧（含前视项）", old]].forEach(function (pair) {
        var src = pair[1];
        if (!src || !src.defs || !src.defs[key]) return;
        var dd = src.defs[key], gN = dd.groups["new"][H] || {}, gH = dd.groups["hold"][H] || {}, pd = dd.paired || {};
        var verdict = pd.newBetter > pd.holdBetter ? "新进占优" : (pd.holdBetter > pd.newBetter ? "持续占优" : "平手");
        h += "<tr><td>" + esc(key) + "</td><td>" + esc(pair[0]) + "</td>" +
          '<td class="num ' + cls(gN.exc) + '">' + pkPct(gN.exc) + "</td>" +
          '<td class="num ' + cls(gH.exc) + '">' + pkPct(gH.exc) + "</td>" +
          '<td class="num">' + (pd.holdBetter || 0) + " : " + (pd.newBetter || 0) + "</td>" +
          '<td class="why">' + esc(verdict) + "</td></tr>";
      });
    });
    h += "</table>";
  }

  /* 退出规则与成本：v1 完全没有，只能算固定期限收益 */
  if (sp.exitRule) {
    h += '<div class="sec" style="border:0; margin-top:10px;">退出规则与交易成本（固定期限收益回答不了“这笔交易怎么活下来”）</div>';
    h += '<div class="pkhd">' + esc(sp.exitRule.rule) + "；" + esc(sp.exitRule.costNote) + "</div>";
    h += '<div class="pkhd"><b>* 带星号的三列不可跨组比收益</b>：' + esc(sp.exitRule.comparability || "") +
      " 横向比较请用「" + H + "日净收益」列（同期限、同成本）。</div>";
  }

  /* ★ 短线成本拆解：这一块才是"做短线"的核心 —— 毛收益/天几乎不随持有期变化，
   *   但成本/天 = 往返成本 ÷ 平均持有天数，持有期越短越贵。 */
  if (sp.defs && sp.defs.top10 && sp.defs.top10.groups["new"]) {
    var gn = sp.defs.top10.groups["new"], ge = gn.exit || {};
    var mH = sp.defs.top10.groups["new"][H] || {};
    h += '<div class="sec" style="border:0; margin-top:10px;">★ 短线成本拆解（top10 · 新进组 · ' + H + " 日）</div>";
    h += '<div class="pkhd">毛收益/天 <b>' + pkPct(mH.mean == null || !ge.days ? null : mH.mean / ge.days) +
      "</b> · 成本/天 <b>" + pkPct(ge.requiredGrossPerDay) + "</b>（= " + pkNum(sp.exitRule.roundTripCostPct) +
      "% ÷ 平均持有 " + pkNum(ge.days, 1) + " 天）· 净收益/天 <b class=\"" + cls(ge.netPerDay) + "\">" +
      pkPct(ge.netPerDay) + "</b><br>" +
      "<b>要打平，毛超额至少得达到 " + pkPct(ge.requiredGrossPerDay) + "/天</b>（成本/天那一列）。" +
      "持有期从 7 天缩到 1 天，成本/天会涨 7 倍 —— 短线的对手是换手成本，不是市场。</div>";
  }

  var IX = P.index;
  h += '<div class="sec" style="border:0; margin-top:12px;">两层基准（池内等权 / 大盘指数）</div>';
  if (IX && IX.ok) {
    h += '<div class="pkhd">主基准 <b>' + esc(IX.primaryName || IX.primary) + "</b>（" + esc(IX.primary) +
      "）—— 由<b>池流通市值中位数 " + pkNum(IX.pick && IX.pick.medianCapYi, 0) + " 亿</b>实测选定（≥500亿→沪深300 / 200~500亿→中证500 / &lt;200亿→中证1000），" +
      "不写死。指数序列 " + IX.barsN + " 根，末根 " + esc(IX.last || "—") + "，按<b>序列末尾对齐</b>（日期字符串按自然日回推、不跳周末，不可靠）。</div>";
    h += "<table><tr><th>期限</th><th>池等权（当前基准）</th><th>" + esc(IX.primaryName || IX.primary) +
      "</th><th>theme ＝ 池等权 − 指数</th></tr>";
    hs.forEach(function (x) {
      var b = ((IX.bench || {})[IX.primary] || { mk: {} }).mk[x] || {};
      h += "<tr><td>" + x + "日</td><td>" + pkPct(sp.baseline[x] && sp.baseline[x].mean) + '</td><td class="num ' +
        cls(b.mean) + '">' + pkPct(b.mean) + '</td><td class="num ' + cls(IX.theme[x]) + '">' + pkPct(IX.theme[x]) + "</td></tr>";
    });
    h += "</table>";
    h += '<div class="pkhd">其它基准同期收益：' + hs.map(function (x) {
      return x + "日 " + Object.keys(IX.bench).map(function (c) {
        var m = (IX.bench[c].mk || {})[x] || {};
        return esc(IX.bench[c].name) + " " + pkPct(m.mean);
      }).join(" / ");
    }).join("　·　") + "</div>";
    h += '<div class="pkhd"><b>为什么两层都要</b>：<u>exc</u>（池内超额）只回答「在池子里挑得准不准」，' +
      "<u>vsIndex</u>（个股 − 指数 ＝ exc + theme）才回答「相对大盘有没有超额」。只报池内超额就是<b>拿 beta 当 alpha</b>——" +
      "全池一起跑输大盘时，池内超额可以很漂亮。反之 theme 为正说明这套<b>池子</b>选得好（与选股规则无关）。</div>";
    if (IX.reconcile) {
      h += '<div class="pkhd">自检 <b>和解差</b>（|vsIndex − (exc + theme)|）：全池对照组 <b>' +
        pkNum(IX.reconcile.none, 3) + "pp</b> · n≥1000 的组最大 <b>" + pkNum(IX.reconcile.maxBig, 3) +
        "pp</b> · 全体最大 <b>" + pkNum(IX.reconcile.max, 3) + "pp</b> @" + esc(IX.reconcile.at || "—") +
        "<br><span class=\"why\">" + esc(IX.reconcile.why) + "</span></div>";
    }
  } else {
    h += '<div class="lim">⚠ 大盘基准<b>不可用</b>：' + esc((IX && IX.reason) || "index_bars.js 未生成") +
      "<br>→ 下面所有「超额」都只是<b>池内相对</b>（减当日全池等权均值），<b>不能当作相对大盘的超额</b>。" +
      "生成方式：<b>node index_fetch.js</b>（服务端专用，6 个指数约 2 秒）。</div>";
  }

  h += '<div class="sec" style="border:0; margin-top:12px;">现行 v2 口径明细（<b>这一段才是可信的</b>：排序只用可回放项，实盘与回放同一套）</div>';
  (P.definitions || []).forEach(function (key) { h += pkDefsTable(sp, key, H, hs, "v2 现行", IX); });

  if (old && old.defs) {
    h += '<div class="pkhd">旧 v1 口径（<b>仅供对照</b>）只保留上表所需字段 —— 整份面板会让数据包翻倍；要看完整明细可跑 <b>node picks_core.js --split</b>。</div>';
  }
  /* 换 profile 对照：直接回答"换个期限，结论是否一样" */
  var op = sp.otherProfile;
  if (op && op.defs && op.defs.top10) {
    h += '<div class="sec" style="border:0; margin-top:12px;">对照：波段口径（' + esc(op.panel.profileLabel || op.panel.profile) +
      " · 主口径 " + op.panel.mainHorizon + " 日 · 非重叠窗口 " + (op.panel.indepWindows == null ? "—" : op.panel.indepWindows) +
      "）<span class=\"why\">—— 这一块只作「为什么只做短线」的证据，不是可选策略</span></div>";
    h += "<table><tr><th>定义</th><th>分组</th><th>n</th><th>净收益</th><th>净收益(开盘入场)</th><th>超额</th></tr>";
    ["top10"].forEach(function (k) {
      ["new", "hold", "none"].forEach(function (g) {
        var y = op.defs[k].groups[g];
        if (!y) return;
        h += "<tr><td>" + esc(k) + "</td><td>" + esc(g) + '</td><td class="num">' + (y.n || 0) +
          '</td><td class="num ' + cls(y.netAt) + '">' + pkPct(y.netAt) +
          '</td><td class="num ' + cls(y.netAtOpen) + '">' + pkPct(y.netAtOpen) +
          '</td><td class="num ' + cls(y.exc) + '">' + pkPct(y.exc) + "</td></tr>";
      });
    });
    h += "</table>";
    h += '<div class="pkhd">这一节的作用是：<b>同一套记分卡、只换期限，结论会不会变</b>。' +
      "若两个期限都指向同一个方向，说明结论对期限稳健；若相反，就必须按自己的持有期取用。</div>";
  }

  h += '<div class="pkhd">全池基准：' + hs.map(function (x) { var b = (sp.baseline || {})[x] || {};
    return x + "日 n=" + (b.n || 0) + " 均值 " + pkPct(b.mean) + " 胜率 " + pkNum(b.win, 0) + "%"; }).join(" · ") + "</div>";

  if (sp.notes && sp.notes.length) {
    h += '<div class="lim">' + sp.notes.map(function (x) { return "ⓘ " + esc(x); }).join("<br>") + "</div>";
  }
  if (sp.limitations && sp.limitations.length) {
    h += '<div class="lim" style="margin-top:6px;">' +
      sp.limitations.map(function (x) { return "⚠ " + esc(x); }).join("<br>") + "</div>";
  }
  return h;
}

/* ---------- 因子 × 期限 IC 矩阵 ----------
 * 回答"记分卡里哪个因子配哪个期限"。数据全部来自 picks_core.factorIC（实测），
 * 前端一个字都不写死结论 —— 与前几节同一个规矩。 */
function pkIcIcCell(x) {
  if (!x || x.ic == null) return '<td class="num flat">—</td>';
  var bad = x.sameSign !== true;
  return '<td class="num ' + cls(x.ic) + '"' + (bad ? ' style="opacity:.55"' : "") +
    ' title="' + esc((x.verdict || "") + "；前半 " + pkNum(x.h1, 3) + " / 后半 " + pkNum(x.h2, 3) +
      "；独立窗口 " + x.indep) + '">' + fmt(x.ic, 3) + (bad ? " *" : "") + "</td>";
}
function pkIcBlock(ic) {
  var h = '<div class="sec">因子 × 期限 IC 矩阵（「尺度匹配」的可测版）</div>';
  if (!ic) {
    h += '<div class="fempty">无 IC 数据（旧版 picks_data.js）—— 请重跑 node picks_core.js --reexport</div>';
    return h;
  }
  if (ic.error || !ic.factors) {
    h += '<div class="fempty">IC 数据不可用' + (ic.error ? "：" + esc(ic.error) : "") + "</div>";
    return h;
  }
  var hs = ic.horizons || [];
  h += '<div class="pkhd">把记分卡的每个因子<b>单独</b>拎出来，在 ' + hs.join(" / ") +
    ' 日上量它的预测力。rank-IC（Spearman 秩相关）<b>逐日算完再平均</b>（不是把股票日混在一起），' +
    "样本 " + (ic.days || 0) + " 个交易日 × 全池。<b>带 * 的格子＝前后半段反号（不稳定，该期限不可用）</b>。" +
    "「设计方向」是记分卡给分的方向；<b>aligned=与设计方向是否一致</b>。</div>";

  h += "<table><tr><th>因子</th><th>设计方向</th>" +
    hs.map(function (x) { return "<th>" + x + "日 IC</th>"; }).join("") + "<th>1–5 日可用性</th></tr>";
  Object.keys(ic.factors).forEach(function (k) {
    var f = ic.factors[k];
    var near = hs.filter(function (x) { return x <= 5; });
    /* 可用性只由后端 verdict 文本决定 —— 前端不重复实现阈值，否则两处会漂移 */
    var ok = near.filter(function (x) {
      var y = f.byH[x];
      return y && !/不稳定|无预测力|相反/.test(String(y.verdict));
    });
    h += "<tr><td>" + esc(f.label) + '</td><td class="why">' +
      (f.sign > 0 ? "越大越好" : (f.sign < 0 ? "越小越好" : "—")) + "</td>" +
      hs.map(function (x) { return pkIcIcCell(f.byH[x]); }).join("") +
      '<td class="why">' + (ok.length ? "可用：" + ok.join("/") + " 日" : "<b>不可用</b>") + "</td></tr>";
  });
  h += "</table>";
  h += '<div class="pkhd" style="margin-top:2px;">独立窗口数（' + (ic.days || 0) + " 天 ÷ 期限，前瞻窗口重叠，只有这么多真正独立）：" +
    hs.map(function (x) { return x + "日 " + Math.floor((ic.days || 0) / x); }).join(" · ") + "</div>";

  /* 分组价差：相关系数没有量纲、看不出"能不能赚"，这两个数能。 */
  h += '<div class="pkhd" style="margin-top:8px;"><b>因子分组价差</b>：当日按因子值排序，取前 20% 与后 20% 的前瞻收益，' +
    "逐日平均后相减。<b>按设计方向的有效价差 ＝ 好端 − 坏端</b>（正 = 因子按设计方向有效）；" +
    "t ＝ 均值 ÷（逐日价差σ ÷ √天数），|t| < 2 不能当结论。</div>";
  h += "<table><tr><th>因子</th>" + hs.map(function (x) {
    return "<th>" + x + "日 好端−坏端</th><th>t</th>"; }).join("") + "</tr>";
  Object.keys(ic.factors).forEach(function (k) {
    var f = ic.factors[k];
    h += "<tr><td>" + esc(f.label) + "</td>";
    hs.forEach(function (x) {
      var y = f.byH[x] || {};
      h += '<td class="num ' + cls(y.edge) + '" title="' + esc("均值 " + pkPct(y.spread) +
        " / 中位 " + pkPct(y.spreadMed) + " / σ " + pkNum(y.spreadStd, 2)) + '">' + pkPct(y.edge) + "</td>";
      h += '<td class="num ' + (y.spreadT != null && Math.abs(y.spreadT) >= 2 ? cls(y.spreadT) : "flat") + '">' +
        pkNum(y.spreadT, 1) + "</td>";
    });
    h += "</tr>";
  });
  h += "</table>";

  h += '<div class="lim">⚠ 读法：① <b>IC 与价差可能互相矛盾</b>（④环节项 IC≈0 却价差最大）→ 关系非线性或由尾部个股主导，' +
    "此时以 IC 为准（它衡量的是<u>整条排序</u>）。② 因子在<b>全池</b>上的单调性 ≠ 前 10 名的表现；" +
    "但下面的「两假设拆分」直接量了前 10 名的超额，两个角度结论一致才敢下判断。" +
    "③ 日IC的 t 值按日数算，h&gt;1 时前瞻窗口重叠 → t 被高估，请对照上面的独立窗口数。④ " +
    esc(ic.note || "") + "</div>";
  return h;
}

/* 候选因子筛选：「还能不能优化」的直接答案。
 * 两步缺一不可 —— 单因子四关（统计） + **组合层**（能不能赚）。 */
function pkIcScreenBlock(sc) {
  var h = '<div class="sec" style="border:0;margin-top:10px;">候选因子筛选：还能不能优化？</div>';
  if (!sc || sc.error || !sc.portfolio) {
    h += '<div class="fempty">筛选结果不可用' + (sc && sc.error ? "：" + esc(sc.error) : "") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  h += '<div class="pkhd">本轮把日线上**能算出的、此前从未量过**的 <b>' + sc.cands +
    "</b> 个可回放因子一次性摆上来量（前 1/5 日收益、隔夜跳空、振幅、收盘位置、距 MA5/20/60、" +
    "20 日波动率、上涨占比、5日/20日量比）。<br>" +
    "过四关才算可用：<b>两半段同号 + |t|≥2 + 与方向假设一致 + |有效价差| ≥ 往返成本 " + pkNum(sc.cost, 2) + "%</b></div>";
  h += '<div class="pkhd">通过：' + (sc.passed
    ? "<b class=\"up\">" + sc.passed + " 个</b>（" + esc((sc.passedList || []).join(" · ")) + "）"
    : "<b class=\"down\">0 个</b> —— 没有一个单因子能同时过硬门槛") + "</div>";
  if ((sc.promising || []).length) {
    h += '<div class="pkhd">方向对但不够强的（下一轮该盯的）：</div>';
    h += "<table><tr><th>因子</th><th>期限</th><th>IC</th><th>t</th><th>前半</th><th>后半</th><th>有效价差</th></tr>";
    sc.promising.forEach(function (r) {
      h += "<tr><td>" + esc(r.label) + '</td><td class="num">' + r.h + '日</td>' +
        '<td class="num ' + cls(r.ic) + '">' + pkNum(r.ic, 3) + '</td><td class="num">' + pkNum(r.t, 2) + '</td>' +
        '<td class="num ' + cls(r.h1) + '">' + pkNum(r.h1, 3) + '</td>' +
        '<td class="num ' + cls(r.h2) + '">' + pkNum(r.h2, 3) + '</td>' +
        '<td class="num">' + pkPct(r.edge) + ' <span class="why">/ 成本 ' + pkNum(sc.cost, 2) + "%</span></td></tr>";
    });
    h += "</table>";
  }
  var pf = sc.portfolio;
  if (pf.rows && pf.rows.length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>★ 组合层</b>：把这些因子等权合成后，' +
      "每日 top" + pf.topN + " 的**当日均值超额**（t 按<b>日</b>算，不按股票日）<br>" +
      "<span class=\"why\">为什么必须看这一步：IC 正不代表选出的票能赚 —— IC 衡量整条排序，" +
      "正 IC 可以由分布中段贡献，而极端头部另有动力学。</span></div>";
    h += "<table><tr><th>期限</th><th>有效天数</th><th>全样本超额</th><th>t</th><th>前半</th><th>后半</th>" +
      "<th>独立窗口</th><th>判定</th></tr>";
    pf.rows.forEach(function (r) {
      var judge = r.bothPositive ? "两半段都正" : (r.sameSign ? "同号但非都正" : "**两半段反号（状态赌注）**");
      h += "<tr><td>" + r.h + "日</td><td class=\"num\">" + r.full.days + "</td>" +
        '<td class="num ' + cls(r.full.mean) + '">' + pkPct(r.full.mean) + '</td>' +
        '<td class="num">' + pkNum(r.full.t, 2) + '</td>' +
        '<td class="num ' + cls(r.h1.mean) + '">' + pkPct(r.h1.mean) + '</td>' +
        '<td class="num ' + cls(r.h2.mean) + '">' + pkPct(r.h2.mean) + '</td>' +
        '<td class="num">' + r.full.indep + '</td><td class="why">' + judge + "</td></tr>";
    });
    h += "</table>";
    h += '<div class="lim">' + esc(pf.note || "") + "</div>";
  }
  h += '<div class="lim">' + esc(sc.note || "") + "　复现：<b>node picks_core.js --screen</b>（打印全部 11 个因子 × 5 个期限的四关明细）</div>";
  return h;
}

/* 「股性该不该进排序」专项：数据全部来自 picks_core.charCheck（实测），前端不写死结论。
 * 这一块回答的是一个**具体的历史问题**：v1 给股性 12/100 分、v2 给 0 分，两边都没量过。
 * 现在股性被做成可回放的，于是可以判了。 */
/* 滚动前进（walk-forward）协议：把"默认排序该不该换成 auto"变成一个**有终点的流程**。
 * 这一块不是又一张收益表，而是一条"预注册判据 + 只评估不改默认"的流程记录 ——
 * 它存在的理由就是：一次性 50/50 切分永远等不到"新样本"，而这段数据切完了就是切完了。 */
function pkWfBlock(wf, wfAll) {
  var h = '<div class="sec" style="border:0;margin-top:10px;">滚动前进协议：默认排序该不该换？</div>';
  if (!wf || wf.error) {
    h += '<div class="fempty">滚动前进评估不可用' + (wf && wf.error ? "：" + esc(wf.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  var W = wf.protocol || {};
  h += '<div class="pkhd">现行默认 <b>v2</b>。规则映射一旦冻结就<b>不因新数据改</b>，每积累 ' +
    (W.cadenceDays == null ? "—" : W.cadenceDays) + ' 个交易日在<b>纯新样本</b>上复核一次；' +
    '每个候选<b>冻结日不同</b> —— 训练段里混进后来才提出的规则，协议就失效了。</div>';
  h += '<div class="pkhd">预注册判据：非重叠窗口 ≥ <b>' + (W.minWindows == null ? "—" : W.minWindows) +
    '</b> · 超额与两半段 > 0 · 非重叠 t ≥ <b>' + (W.minTIndep == null ? "—" : W.minTIndep) +
    '</b>。判定用**非重叠 t** —— h&gt;1 时相邻日的窗口重叠，日级 t 会被系统性高估。</div>';
  /* ★ 候选一览（多候选）：只渲染一行摘要，逐候选的明细在下面第一个候选的表里。
   *   为什么要有这一行：登记的候选一多，"哪些规则正在被复核、各自冻结在哪天"必须一眼看见，
   *   否则界面上只会显示主候选，第二条候选等于隐身。 */
  var all = (wfAll && wfAll.length) ? wfAll : ((wf && wf.all && wf.all.length) ? wf.all : [wf]);
  h += '<div class="pkhd" style="margin-top:8px;"><b>正在被复核的候选（' + all.length + ' 条）</b></div>';
  h += "<table><tr><th>候选</th><th>冻结日</th><th>训练段超额</th><th>新样本</th><th>结论</th></tr>";
  all.forEach(function (x) {
    h += "<tr><td><b>" + esc(x.variant || "—") + "</b></td><td>" + esc(x.frozenAt || "—") + "</td>" +
      '<td class="num ' + cls((x.train || {}).mean) + '">' + pkPct((x.train || {}).mean) + "</td>" +
      '<td class="num">' + (((x.fresh || {}).days == null) ? "—" : (x.fresh.days + " 天 / " + (x.fresh.windows || 0) + " 窗口")) + "</td>" +
      '<td class="why">' + (x.passed ? '<span class="up">通过</span>' : "未通过（挂起）") + "</td></tr>";
  });
  h += "</table>";
  h += '<div class="pkhd" style="margin-top:8px;"><b>训练段 vs 新样本</b>（主候选 <b>' +
    esc(wf.variant || "auto") + '</b>，冻结于 ' + esc(wf.frozenAt || W.frozenAt || "—") +
    '；训练段就是规则被选出来的那段，只作对照）</div>';
  h += "<table><tr><th>段</th><th>天数</th><th>非重叠窗口</th><th>池内超额</th><th>前半</th><th>后半</th>" +
    "<th>日级 t</th><th>非重叠 t</th></tr>";
  var row = function (lab, s) {
    s = s || {};
    return "<tr><td>" + lab + '</td><td class="num">' + (s.days == null ? "—" : s.days) + '</td>' +
      '<td class="num">' + (s.windows == null ? "—" : s.windows) + '</td>' +
      '<td class="num ' + cls(s.mean) + '">' + pkPct(s.mean) + "</td>" +
      '<td class="num ' + cls(s.h1) + '">' + pkPct(s.h1) + "</td>" +
      '<td class="num ' + cls(s.h2) + '">' + pkPct(s.h2) + "</td>" +
      '<td class="num">' + pkNum(s.t, 2) + "</td>" +
      '<td class="num"><b>' + pkNum(s.tIndep, 2) + '</b> <span class="why">n=' + (s.nIndep == null ? "—" : s.nIndep) + "</span></td></tr>";
  };
  h += row("训练段", wf.train);
  h += row("新样本", wf.fresh);
  h += "</table>";
  h += '<div class="pkhd"><b>判据结论：' + (wf.passed ? '<span class="up">通过</span>' : "未通过") + "</b> —— " +
    esc(wf.reason || "") + "</div>";
  h += '<div class="pkhd why">' + esc(wf.note || "") + "</div>";
  h += '<div class="pkhd why">纪律：本协议**只产出建议与记录**、不改默认值 —— 翻转 CFG.variant 仍是一次有人复核的代码提交。' +
    "复现：<code>node picks_core.js --walkforward</code></div>";
  return h;
}

/* 换手粘性实验：把"降名单换手"这条成本侧唯一确定有效的方向**实测一次**。
 * 结论（预注册 band 不采纳）与敏感性扫描**必须同屏**：只给结论会让人以为这条路没戏，
 * 只给扫描会让人去挑最优 band —— 那是同一段数据上的网格寻优。 */
function pkStickyBlock(sk) {
  var h = '<div class="sec" style="border:0;margin-top:10px;">换手粘性实验（只测量、不改默认）</div>';
  if (!sk || sk.error) {
    h += '<div class="fempty">粘性实验不可用' + (sk && sk.error ? "：" + esc(sk.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  var P = sk.params || {};
  h += '<div class="pkhd">问题：把「仍在名次带内的老面孔」优先留任，能不能在不明显损失选股质量的前提下' +
    '把<b>每日替换只数</b>降下来？名次带预注册为 <b>' + esc(String(P.bandMult)) + ' × top</b>（= ' +
    (sk.band == null ? "—" : sk.band) + '），判据预注册为「降幅 ≥ <b>' + (P.minCut == null ? "—" : (P.minCut * 100) + "%") +
    '</b> 且 净效应/天 > 0」—— <b>两者都不许调</b>。</div>';
  h += "<table><tr><th>口径</th><th>每日替换</th><th>没换天数</th><th>隐含持有</th><th>成本/天</th><th>池内超额</th><th>t</th></tr>";
  var row = function (lab, s, strong) {
    s = s || {};
    return "<tr><td>" + (strong ? "<b>" + lab + "</b>" : lab) + "</td>" +
      '<td class="num">' + pkNum(s.avgChanged, 2) + " /日</td>" +
      '<td class="num">' + (s.noChangeDays == null ? "—" : s.noChangeDays) + "</td>" +
      '<td class="num">' + pkNum(s.impliedHold, 2) + " 天</td>" +
      '<td class="num">' + pkNum(s.costPerDayList, 2) + "%</td>" +
      '<td class="num ' + cls(s.exc) + '">' + pkPct(s.exc) + "</td>" +
      '<td class="num">' + pkNum(s.t, 2) + "</td></tr>";
  };
  h += row("现状（不粘）", sk.base, false);
  h += row("粘性（预注册 band）", sk.sticky, true);
  h += "</table>";
  var e = sk.effect || {};
  h += '<div class="pkhd">效应：替换降幅 <b>' + (e.cutPct == null ? "—" : e.cutPct + "%") + '</b>' +
    '（门槛 ' + (P.minCut == null ? "—" : (P.minCut * 100) + "%") + '） · 每笔超额差 <b>' + pkNum(e.excDelta, 2) +
    'pp</b> · 省成本/天 <b>' + pkNum(e.costSavedPerDay, 2) + 'pp</b> · <b>净效应/天 ' + pkNum(e.netPerDay, 2) +
    'pp</b>（净效应 = 超额差 ÷ ' + (sk.mainH == null ? "—" : sk.mainH) + ' + 省下的成本/天）</div>';
  h += '<div class="pkhd"><b>结论：' + (sk.pass ? '<span class="up">通过</span>' : "不通过") + "</b> —— " +
    esc(sk.verdict || "") + "</div>";
  h += '<div class="pkhd" style="margin-top:8px;"><b>敏感性扫描</b>（★ 只作诊断，不许据此挑参数）</div>';
  h += "<table><tr><th>名次带</th><th>每日替换</th><th>降幅</th><th>隐含持有</th><th>成本/天</th><th>池内超额</th></tr>";
  (sk.sweep || []).forEach(function (s) {
    h += "<tr><td>" + s.band + (s.preregistered ? ' <span class="up">★预注册</span>' : "") + "</td>" +
      '<td class="num">' + pkNum(s.avgChanged, 2) + " /日</td>" +
      '<td class="num">' + (s.cutPct == null ? "—" : s.cutPct + "%") + "</td>" +
      '<td class="num">' + pkNum(s.impliedHold, 2) + " 天</td>" +
      '<td class="num">' + pkNum(s.costPerDayList, 2) + "%</td>" +
      '<td class="num ' + cls(s.exc) + '">' + pkPct(s.exc) + "</td></tr>";
  });
  h += "</table>";
  h += '<div class="pkhd why">' + esc(sk.sweepNote || "") + "</div>";
  h += '<div class="pkhd why">⚠ ' + esc(sk.caveat || "") + "</div>";
  h += '<div class="pkhd why">' + esc(sk.note || "") + ' 复现：<code>node picks_core.js --sticky</code></div>';
  return h;
}

/* 候选因子晋级检验：四关只是 IC 层，过四关 ≠ 能用。
 * 这一块补的是"那 4 个过四关的候选到底能不能用"——组合层 + 留出检验。 */
/* 组合约束粒度 A/B：审计 D2 的处置 —— 上限按"精确子环节"还是"产业链族"计。
 * 这一块的作用是让"开关为什么默认开"变成可复核的数字，而不是一句说明。 */
function pkCapBlock(cp) {
  var h = '<div class="sec" style="border:0;margin-top:10px;">组合约束粒度：按精确环节 vs 按产业链族</div>';
  if (!cp || cp.error) {
    h += '<div class="fempty">组合约束 A/B 不可用' + (cp && cp.error ? "：" + esc(cp.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  h += '<div class="pkhd">背景：`maxPerSeg=2`（每环节最多 2 只）按<b>精确环节串</b>计，而同一产业链在 presets 里' +
    '被拆成多个子环节名（<code>游戏-研发/发行</code> | <code>游戏-平台/运营</code>、<code>电池 | 电池/组件 | 电池/电芯</code>）' +
    '⇒ 一条产业链可占 2+2=4 个名额。开关 <b>CFG.FILTER.capByFamily</b> 当前 = <b>' +
    (cp.now ? "开（按族）" : "关（按精确环节）") + '</b>。</div>';
  h += '<div class="pkhd">口径：两侧取自<b>同一份面板、同日同池</b>，只有 `selectTop` 的 cap 键不同 ' +
    '⇒ 差异只来自这个开关。收益 = 每日 top10 的池内超额；配对差 = 同一天 (族级 − 精确)。</div>';
  h += "<table><tr><th>轨道</th><th>族级 ≥" + (cp.short && cp.short.concThreshold || 3) +
    " 只天数</th><th>单日最坏</th><th>名单重叠</th><th>最坏换掉</th><th>换手/日</th><th>超额</th>" +
    "<th>非重叠 t</th><th>配对差 / t</th><th>判读</th></tr>";
  ["short", "mid"].forEach(function (k) {
    var x = cp[k];
    if (!x || x.error) {
      h += "<tr><td>" + (k === "short" ? "短线" : "中线") + '</td><td colspan="9" class="why">' +
        esc((x && x.error) || "不可用") + "</td></tr>";
      return;
    }
    h += "<tr><td>" + (k === "short" ? "短线" : "中线") + "（" + x.mainH + " 日）</td>" +
      '<td class="num">' + x.conc.beforeDays + " → <b>" + x.conc.afterDays + "</b></td>" +
      '<td class="num">' + x.conc.beforeMax + " → <b>" + x.conc.afterMax + "</b></td>" +
      '<td class="num">' + (x.list.overlapPct == null ? "—" : x.list.overlapPct + "%") +
      ' <span class="why">' + x.list.identicalDays + "/" + x.list.overlapDays + " 天逐只相同</span></td>" +
      '<td class="num">' + (x.list.worstChanged == null ? "—" : x.list.worstChanged + " 只") + "</td>" +
      '<td class="num">' + pkNum(x.base.avgChanged, 2) + " → " + pkNum(x.family.avgChanged, 2) + "</td>" +
      '<td class="num ' + cls(x.family.exc) + '">' + pkPct(x.base.exc) + " → " + pkPct(x.family.exc) + "</td>" +
      '<td class="num">' + pkNum(x.base.tIndep, 2) + " → " + pkNum(x.family.tIndep, 2) + "</td>" +
      '<td class="num ' + cls(x.pair.mean) + '">' + pkPct(x.pair.mean) + " / " + pkNum(x.pair.t, 2) + "</td>" +
      "<td>" + (x.pass ? '<span class="up">★ 通过</span>' : "未通过") + "</td></tr>";
  });
  h += "</table>";
  (cp.short && !cp.short.error) && (h += '<div class="pkhd"><b>短线轨结论：</b>' + esc(cp.short.verdict) + "</div>");
  (cp.mid && !cp.mid.error) && (h += '<div class="pkhd"><b>中线轨结论：</b>' + esc(cp.mid.verdict) + "</div>");
  h += '<div class="pkhd why">回退只有一行：把 <code>CFG.FILTER.capByFamily</code> 改回 false。' +
    '日志每天记 <code>capFam</code>，两套规则混在同一份日志里时由数据包如实披露。' +
    "复现：<code>node picks_core.js --cap</code></div>";
  return h;
}

function pkPromoteBlock(pm) {
  var h = '<div class="sec" style="border:0;margin-top:10px;">晋级检验：过四关 ≠ 能用（先切分后选因子）</div>';
  if (!pm || pm.error) {
    h += '<div class="fempty">晋级检验不可用' + (pm && pm.error ? "：" + esc(pm.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  var P = pm.params || {};
  h += '<div class="pkhd">四关（稳/显/向/本）**只是 IC 层**的门槛 —— 本项目自己实测过「IC 正 ≠ 组合能赚」，' +
    '所以过四关只到 E2。本层再要两道：<b>组合层</b>（每日按该因子取朴素 top' + (pm.topN == null ? "—" : pm.topN) +
    '）与<b>留出检验</b>。</div>';
  h += '<div class="pkhd"><b>口径：先切分后选因子</b> —— 四关<b>只在训练段</b>上算、组合层<b>只在留出段</b>上评，' +
    '两段不相交。若先在全样本上选因子再拿同一段"留出"自证，那是 selection bias（本项目第一版就是这么错的）。</div>';
  h += '<div class="pkhd">预注册判据：训练段过四关 + 留出段 &gt; 0 且两半段同为正 且窗口 ≥ <b>' +
    (P.minWindows == null ? "—" : P.minWindows) + '</b> 且非重叠 t ≥ <b>' + (P.minTIndep == null ? "—" : P.minTIndep) +
    '</b>。留出段 = max(' + (P.minHoldoutDays == null ? "—" : P.minHoldoutDays) + ' 天, ' +
    (P.minWindows == null ? "—" : P.minWindows) + ' × 该期限) —— h=20 时留出段要 ' +
    ((P.minWindows || 0) * 20) + ' 天。</div>';

  h += "<table><tr><th>期限</th><th>训练段</th><th>留出段</th><th>留出段超额(日 / 非重叠)</th>" +
    "<th>非重叠 t</th><th>窗口</th><th>判读</th></tr>";
  (pm.byHorizon || []).forEach(function (x) {
    if (x.infeasible) {
      h += "<tr><td>" + x.h + " 日</td><td>—</td><td>" +
        (x.holdoutDays == null ? "—" : x.holdoutDays + " 天") + "</td>" +
        '<td colspan="4" class="why">⚠ ' + esc(x.infeasible) + "</td></tr>";
      return;
    }
    var train = x.trainDays + " 天 / " + x.trainWin + " 窗口，过四关 <b>" + x.trainPassed + "</b> 个";
    if (!(x.rows || []).length) {
      h += "<tr><td>" + x.h + " 日</td><td>" + train + "</td><td>" + x.holdoutDays + " 天</td>" +
        '<td colspan="4" class="why">训练段没有候选过四关 → 留出段没有可检验的对象</td></tr>';
      return;
    }
    (x.rows || []).forEach(function (r, i) {
      var need = "";
      if (!r.pass) {
        need = r.needUnreachable
          ? "需 " + r.needWindowsRaw + " 个窗口（均值相对噪声过小 → 按此估计<b>不可达</b>）"
          : (r.needWindows == null ? "—" : "还需约 " + r.needDays + " 天留出段（≈ " + r.needBars + " 根 K 线）");
      }
      h += "<tr>" +
        (i === 0 ? "<td>" + x.h + " 日</td><td>" + train + "</td>" : "<td></td><td></td>") +
        '<td class="num">' + x.holdoutDays + " 天</td>" +
        '<td class="num ' + cls(r.hold.mean) + '">' + pkPct(r.hold.mean) + " / " + pkPct(r.hold.meanIndep) + "</td>" +
        '<td class="num">' + pkNum(r.hold.tIndep, 2) + "</td>" +
        '<td class="num">' + r.hold.windows + "</td>" +
        "<td>" + (r.pass ? '<span class="up">★ 晋级</span>' : esc(r.label) + "：" + esc((r.miss || []).join("；"))) +
        (need ? '<div class="why">↳ 还差：' + need + "</div>" : "") + "</td></tr>";
    });
  });
  h += "</table>";
  if ((pm.infeasible || []).length) {
    h += '<div class="pkhd why">无法检验的期限：' +
      pm.infeasible.map(function (x) { return x.h + " 日（" + esc(x.why) + "）"; }).join("；") + "</div>";
  }
  h += '<div class="pkhd"><b>结论：' + (pm.promoted > 0 ? '<span class="up">' + pm.promoted + " 个晋级</span>" :
    "0 个晋级（均停在 E2）") + "</b> —— " + esc(pm.verdict || "") + "</div>";
  h += '<div class="pkhd why">' + esc(pm.note || "") + ' 复现：<code>node picks_core.js --promote</code></div>';
  return h;
}

function pkCharBlock(cc) {
  var h = '<div class="sec" style="border:0;margin-top:10px;">股性该不该进排序？可回放版实测</div>';
  if (!cc || cc.error || !cc.byH) {
    h += '<div class="fempty">股性专项不可用' + (cc && cc.error ? "：" + esc(cc.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  var V = cc.verdict || {};
  h += '<div class="pkhd">公式 <b>' + esc(cc.formula || "—") + "</b> · 窗口 " + cc.window + " 日 · 含换手项 <b>" +
    (cc.turnoverIncluded ? "是" : "否") + "</b>（换手率需要流通股本，本地只有当前 fcap → 取它等于" +
    "拿当前股数算历史换手，正是本项目禁止的前视）</div>";
  if (cc.agree) {
    h += '<div class="pkhd">① 先证明算的是同一个东西：可回放版与 <b>character_data.s30</b> 的当日截面秩相关 <b>' +
      pkNum(cc.agree.rankCorr, 3) + "</b>（n=" + (cc.agree.n || 0) + "）—— " +
      (cc.agree.rankCorr >= 0.9 ? "去掉换手项没有改变排序" : "<span class=\"down\">低于 0.9：去掉换手项改变了排序，需要复核</span>") + "</div>";
  }
  h += '<div class="pkhd">② 现行权重：<b>' + esc(String(cc.weightNow)) + " 分</b> —— " + esc(cc.weightNowWhy || "") + "</div>";
  h += '<div class="pkhd">③ 方向假设：<b>' + (cc.signHypothesis > 0 ? "高股性更好" : "低股性更好") + "</b> —— " +
    esc(cc.signWhy || "") + "</div>";

  var ks = Object.keys(cc.byH).map(Number).sort(function (a, b) { return a - b; });
  h += '<div class="pkhd" style="margin-top:8px;"><b>④ 四关（稳 / 显 / 向 / 本）+ 对 ' +
    esc(cc.orthoOn || "③量比") + " 正交化后的增量</b></div>";
  h += "<table><tr><th>期限</th><th>IC</th><th>t</th><th>两半段</th><th>方向</th><th>有效价差</th>" +
    "<th>与" + esc(cc.orthoOn || "③量比") + "秩相关</th><th>正交化后 IC</th><th>判读</th></tr>";
  ks.forEach(function (k) {
    var x = cc.byH[k] || {};
    h += '<tr><td class="num">' + k + " 日</td>" +
      '<td class="num ' + cls(x.ic) + '">' + pkNum(x.ic, 4) + "</td>" +
      '<td class="num">' + pkNum(x.t, 2) + "</td>" +
      '<td class="num">' + (x.sameSign === true ? "同号" : (x.sameSign === false ? '<span class="down">反号</span>' : "—")) + "</td>" +
      '<td class="num">' + (x.aligned === true ? '<span class="up">一致</span>' : '<span class="down">相反</span>') + "</td>" +
      '<td class="num ' + cls(x.edge) + '">' + pkPct(x.edge) + "</td>" +
      '<td class="num">' + pkNum(x.corrWith, 3) + "</td>" +
      '<td class="num ' + cls(x.icResid) + '">' + pkNum(x.icResid, 4) + " <span class=\"why\">t " + pkNum(x.tResid, 2) + "</span></td>" +
      '<td class="why">' + esc(x.verdict || "—") + "</td></tr>";
  });
  h += "</table>";
  if (cc.ortho) {
    h += '<div class="pkhd">正交化的意义：<b>与 ' + esc(cc.ortho.on || "③量比") + " 的当日截面秩相关只有 <b>" +
      pkNum(cc.ortho.corrWith, 3) + "</b></b> → 股性<b>不是</b>「把量比换个名字」，正交化后 IC " +
      pkNum(cc.ortho.ic, 4) + " → " + pkNum(cc.ortho.icResid, 4) + "（几乎不变）—— " +
      "它确实是一份独立信息，问题不在重复计分，而在<b>方向与显著性</b>。</div>";
  }

  if (cc.list) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>⑤ 隐性暴露</b>：今天短线榜的股性中位 <b>' +
      pkNum(cc.list.listMedian, 1) + "</b> vs 全池中位 <b>" + pkNum(cc.list.poolMedian, 1) + "</b>（榜内 &lt;15 的 " +
      (cc.list.below15 || 0) + " 只 / ≥25 的 " + (cc.list.above25 || 0) + " 只，n=" + (cc.list.n || 0) + "）<br>" +
      esc(cc.list.note || "") + "</div>";
  }

  h += '<div class="pkhd"><b>结论（四关全过才算可用）：' +
    (V.pass ? '<span class="up">过</span>' : '<span class="down">不给权重</span>') + "</b></div>";
  h += '<div class="lim">' + (V.text || "—") + "</div>";
  h += '<div class="lim">⚠ 这一块的读法与别处一致：<b>可回放</b>只是入场券；' +
    "「四关过了」也还不是「有超额」，还要过组合层与留出。<br>" +
    "复现：<b>node picks_core.js --char</b></div>";
  return h;
}

/* 「只做短线」作战板：把短线这个操作习惯需要的东西压成一屏。
 * 数据全部来自 picks_core.shortPlan（实测），前端不写死任何一条结论。 */
function pkShortBlock(sp, P) {
  var h = '<div class="sec">只做短线：作战板' + (sp && sp.profileLabel ? "（" + esc(sp.profileLabel) + "）" : "") + "</div>";
  if (!sp || sp.error || !sp.rows) {
    h += '<div class="fempty">短线作战板不可用' + (sp && sp.error ? "：" + esc(sp.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  h += '<div class="pkhd">面板 <b>' + sp.days + "</b> 天 × " + sp.universe + " 只 · 主口径 <b>" + sp.mainH +
    "</b> 日 · 非重叠窗口 <b>" + sp.indepWindows + "</b> 个 · 往返成本 <b>" + pkNum(sp.roundTripCostPct, 2) + "%</b><br>" +
    "退出规则：" + sp.hold.maxDays + " 日内先触发的先离场 —— 止损 " + sp.hold.stopPct + "% / 止盈 +" +
    sp.hold.takePct + "% / 收盘跌破 MA" + sp.hold.maExit + " / 到期平仓</div>";

  /* ★ 短线「新开仓」量能状态纪律（2026-09-25 用户确认转为纪律）。
   *   放在最前面：它回答"今天该不该照这份名单动手"，比"名单里有谁"更靠前。
   *   口径由后端单一实现（picks_core.shortOpenGate → pack.shortGate），前端不写死任何阈值或数字。 */
  var SG = P && P.shortGate;
  if (SG && !SG.error) {
    var ok = SG.allow === true;
    var EVS = SG.evidence || {};
    /* ★ 三档实测值**从 pack 读**，前端不写死数字。旧版这里写死了「+0.24%（t 2.4 · n 1185）／
     *   −0.36%／−0.45%」—— 后端改口径（面板池化 → 真实路径、重叠 t → 非重叠 t）之后，
     *   前端那串数字就成了**假数字**（这正是本轮"更正硬编码证据块"要修的第二处）。 */
    var tier = function (bs, label) {
      if (!bs) return "";
      return label + " " + ["放量", "中性", "缩量"].map(function (k) {
        var b = bs[k]; if (!b) return k + " —";
        return k + " <b>" + (b.net > 0 ? "+" : "") + pkNum(b.net, 2) + "%</b>（非重叠 t " +
          pkNum(b.tIndep, 2) + " · " + b.n + " 天）";
      }).join("／");
    };
    h += '<div class="pkhd" style="border-left:4px solid ' + (ok ? "#22c55e" : "#ef4444") + ';padding-left:8px;">' +
      "<b>🚦 短线开仓纪律：" + (ok ? '<span class="up">✅ 今天允许新开短线仓</span>' : '<span class="down">⛔ 今天不新开短线仓</span>') +
      "</b><br>" + esc(SG.reason) + "<br>" +
      '<span class="why">规则：' + esc(SG.rule || "") + "　基准：" + esc((SG.evidence || {}).panel || "") + "<br>" +
      "实测三档净超额（**3 日 · 真实 pickDay 路径**）—— " + tier(EVS.byState, "生产") +
      (EVS.byStateLong ? "；" + tier(EVS.byStateLong, "长历史") : "") + "。<br>" +
      "只在放量出手覆盖 <b>" + esc(String(EVS.coverageDays || "")) + "</b> 天。" +
      esc(EVS.caveat || "") + "<br>" +
      "⚠ 这条**不改分数、不改名单、不改门槛** —— 名单仍照常生成与记账，被它挡下的是「照这份名单去开新仓」这个动作。</span></div>";
  }

  /* 「短线持多久」是操作习惯问题，必须比"5 日内"更具体 —— 而且三个不同的量要分开说 */
  var ex = sp.exit;
  if (ex) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>① 持仓时间</b>（三个不同的量，别混成一个数）</div>';
    h += '<div class="lim">' +
      "① <b>评估前瞻期限</b>：" + (ex.horizons || []).join(" / ") + " 日（主口径 " + ex.mainH + " 日）—— 用来量收益的<br>" +
      "② <b>退出规则上限</b>：" + ex.maxDays + " 个交易日（" + ex.stopPct + "% / +" + ex.takePct + "% / 破 MA" +
      ex.maExit + " / 到期），<b>从次日起判定（T+1，当天买不能当天卖）</b><br>" +
      "③ <b>实测持有</b>：均值 <b>" + pkNum(ex.mean, 2) + " 天</b>，中位 <b>" + pkNum(ex.median, 0) +
      " 天</b>（n=" + (ex.n || 0) + "；未入选对照 " + pkNum(ex.controlMean, 2) + " 天）<br>" +
      "<span class=\"why\">" + esc(ex.note || "") + "</span></div>";
    var ks = Object.keys(ex.dist || {}).map(Number).sort(function (a, b) { return a - b; });
    if (ks.length) {
      h += "<table><tr><th>持有天数</th>" + ks.map(function (k) { return "<th>" + k + " 天</th>"; }).join("") + "</tr>";
      h += "<tr><td>占比</td>" + ks.map(function (k) { return '<td class="num">' + pkNum(ex.dist[k], 1) + "%</td>"; }).join("") + "</tr>";
      h += "<tr><td>条</td>" + ks.map(function (k) {
        return '<td><span style="display:inline-block;background:#3b82f6;height:8px;width:' +
          Math.max(2, Math.round(ex.dist[k])) + 'px"></span></td>'; }).join("") + "</tr></table>";
    }
    h += '<div class="lim">离场原因（' + esc(ex.reasonGroup || "") + "，n=" + (ex.reasonN || 0) + "）：" +
      Object.keys(ex.reasons || {}).map(function (k) {
        return esc(k) + " " + ex.reasons[k] + " 次（" + Math.round(ex.reasons[k] / Math.max(1, ex.reasonN) * 100) + "%）";
      }).join("　·　") + "</div>";
    h += '<div class="lim">→ 成本/天 = ' + pkNum(sp.roundTripCostPct, 2) + "% ÷ " + pkNum(ex.mean, 2) + " 天 = <b>" +
      pkNum(ex.costPerDay, 2) + "%/天</b>（打平至少要有这么多毛超额/天）；净/天 <b class=\"" +
      cls(ex.netPerDay) + "\">" + pkPct(ex.netPerDay) + "</b></div>";
  }

  /* ★ 短线「持有纪律」（2026-09-25 用户拍板）：拿住到退出条件触发，不跟着名单每天换。
   *   与开仓闸门是**一对**：闸门管"今天要不要开新仓"，这条管"已有的仓怎么处理"。
   *   口径由后端单一实现（picks_core.shortHoldGate → pack.shortHoldGate），前端不写死数字。 */
  var HG = P && P.shortHoldGate;
  if (HG && !HG.error) {
    var ld = HG.listDiscipline || {}, hd = HG.holdDiscipline || {};
    var sv = HG.saving || {};
    var better = (ld.netPerDay != null && hd.netPerDay != null) ? (hd.netPerDay > ld.netPerDay) : null;
    h += '<div class="pkhd" style="margin-top:8px;border-left:4px solid ' + (better === false ? "#ef4444" : "#f59e0b") +
      ';padding-left:8px;"><b>📏 短线持有纪律：拿住到退出条件触发，不跟着名单每天换</b><br>' +
      '<span class="why">' + (HG.rules || []).map(function (t, i) { return (i + 1) + ") " + esc(t); }).join("<br>") + "</span></div>";
    h += "<table><tr><th>实操</th><th>持有</th><th>成本/天</th><th>净/天</th></tr>" +
      "<tr><td class=\"why\">照名单每天调仓</td><td class=\"num\">" + pkNum(ld.hold, 2) + " 天<br><span class=\"why\">每日替换 " +
      pkNum(ld.turnoverPerDay, 1) + "/" + (ld.topN || 10) + "</span></td>" +
      '<td class="num down">−' + pkNum(ld.costPerDay, 2) + '%</td><td class="num ' + cls(ld.netPerDay) + '">' + pkPct(ld.netPerDay) + "</td></tr>" +
      "<tr><td class=\"why\"><b>拿住到退出条件触发</b><br><span class=\"why\">" + esc(hd.exitRule || "") + "</span></td>" +
      '<td class="num">' + pkNum(hd.hold, 2) + ' 天</td><td class="num down">−' + pkNum(hd.costPerDay, 2) + '%</td>' +
      '<td class="num ' + cls(hd.netPerDay) + '"><b>' + pkPct(hd.netPerDay) + "</b></td></tr></table>";
    h += '<div class="pkhd why">成本/天从 ' + pkNum(sv.listCost, 2) + '% 降到 ' + pkNum(sv.holdCost, 2) + '%（<b>' +
      pkNum(sv.ratio, 2) + ' 倍</b>），净/天从 ' + pkPct(sv.netList) + ' 改善到 ' + pkPct(sv.netHold) + "。" +
      "毛/天 " + pkPct(HG.grossPerDay) + "（取可判档位里最好的一档 = " + (HG.grossHorizon == null ? "—" : HG.grossHorizon + " 日") + "）<br>" +
      (HG.pass ? "✅ 这条纪律在当前因子上**能转正**（净/天 > 0）。" : "⚠ " + esc(HG.caveat || "")) + "</div>";
  }

  h += '<div class="pkhd" style="margin-top:8px;"><b>② 成本纪律</b>（这是短线真正的对手）</div>';
  h += '<div class="lim">' + esc((sp.costLaw || {}).note || "") + "</div>";
  h += "<table><tr><th>持有天数</th><th>成本/天</th><th>读法</th></tr>";
  ((sp.costLaw || {}).perHold || []).forEach(function (x) {
    h += "<tr><td>" + x.days + ' 天</td><td class="num down">−' + pkNum(x.costPerDay, 2) + "%</td>" +
      '<td class="why">打平至少要有 <b>' + pkNum(x.costPerDay, 2) + "%/天</b> 的毛超额</td></tr>";
  });
  h += "</table>";

  /* ★ 最近一年（240 日）那一列：**只看全样本会掩盖"最近一年是不是已经失效"**。
   *   数据来自 sp.recent（后端用同一份面板的 selectTop + 连榜 ≤1 现算，口径与全样本那一列逐字一致）。
   *   实测 v2：全样本 3 日 +0.06% vs 最近一年 **−0.47%（净）** —— 符号相反，这一列必须显示。 */
  var RC = sp.recent;
  h += '<div class="pkhd" style="margin-top:8px;"><b>④ 排序变体实测</b>（top10 · 新进组 · ' + sp.mainH +
    " 日；净＝扣成本）<br>判据：全样本超额 &gt; 0 且 前后半段都 &gt; 0 且 与 v2 名单重叠 &lt; 60%</div>";
  if (RC && RC.byH) {
    var rcMain = RC.byH[sp.mainH] || RC.main || {};
    h += '<div class="pkhd" style="border-left:4px solid ' + (rcMain.net > 0 ? "#22c55e" : "#ef4444") + ';padding-left:8px;">' +
      "<b>🚦 最近一年（" + esc(RC.days) + " 个面板日 · " + esc(String(RC.from)) + " ~ " + esc(String(RC.to)) + "）：" +
      sp.mainH + " 日超额 <b class=\"" + cls(rcMain.exc) + "\">" + pkPct(rcMain.exc) + "</b>　净 <b class=\"" +
      cls(rcMain.net) + "\">" + pkPct(rcMain.net) + "</b></b><br>" +
      '<span class="why">' + esc(RC.note || "") + "。**全样本那一列会被更早的行情拉正**，所以两列必须一起看 —— " +
      "本项目实测：②趋势 / ②站上MA20 / ③量比 在最近一年**全部显著反向**（IC 约 −0.03、日 t −2.1~−2.9），" +
      "而这三项占 50 分里的 40 分 ⇒ 短线记分卡当前是「多数权重压错方向」。" +
      "⚠ 不许据此翻符号（同段数据二次假设）；这一列的作用是**别让全样本给假信心**。</span></div>";
  }
  h += "<table><tr><th>口径</th><th>全样本 n</th><th>全样本超额</th><th>全样本净</th><th>前半超额</th>" +
    "<th>后半·留出超额</th><th>后半净</th><th>最近一年净</th><th>与 v2 名单重叠</th><th>判据</th></tr>";
  (sp.rows || []).forEach(function (r) {
    /* 各变体的"最近一年"由后端逐变体给（sp.recentByVariant）；缺了就显示 —，不猜 */
    var rv = (sp.recentByVariant || {})[r.key] || null;
    var rvMain = rv && rv.byH ? rv.byH[sp.mainH] : null;
    h += "<tr><td>" + esc(r.label) + '</td><td class="num">' + (r.full.n || 0) + '</td>' +
      '<td class="num ' + cls(r.full.exc) + '">' + pkPct(r.full.exc) + '</td>' +
      '<td class="num ' + cls(r.full.net) + '">' + pkPct(r.full.net) + '</td>' +
      '<td class="num ' + cls(r.half1.exc) + '">' + pkPct(r.half1.exc) + '</td>' +
      '<td class="num ' + cls(r.half2.exc) + '">' + pkPct(r.half2.exc) + '</td>' +
      '<td class="num ' + cls(r.half2.net) + '">' + pkPct(r.half2.net) + '</td>' +
      '<td class="num ' + (rvMain ? cls(rvMain.net) : "") + '">' + (rvMain ? pkPct(rvMain.net) : "—") + "</td>" +
      '<td class="num">' + (r.overlap == null ? "基准" : pkNum(r.overlap, 1) + "%") + "</td>" +
      '<td class="why">' + (r.passed ? "<b>过</b>" : "未过") + "</td></tr>";
  });
  h += "</table>";

  var sts = Object.keys((sp.states || {}).v2 || {});
  if (sts.length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>⑤ 按当日大盘量能状态</b>（top10 · 新进组：超额 / 净）<br>' +
      "回答「这条规则是普适的，还是只在某一种状态里好」—— 只在一种状态里好 = 状态规则，不是短线规则</div>";
    h += "<table><tr><th>状态</th><th>交易日</th><th>独立窗口</th>";
    ["v2", "s1", "auto"].forEach(function (k) { h += "<th>" + k + " 超额</th><th>" + k + " 净</th>"; });
    h += "</tr>";
    sts.forEach(function (st) {
      var d0 = (((sp.states.v2 || {})[st] || {}).days) || 0;
      h += "<tr><td><b>" + esc(st) + "</b></td><td class=\"num\">" + d0 + '</td><td class="num">' +
        Math.floor(d0 / sp.mainH) + "</td>";
      ["v2", "s1", "auto"].forEach(function (k) {
        var m = ((sp.states[k] || {})[st]) || {};
        h += '<td class="num ' + cls(m.exc) + '">' + pkPct(m.exc) + '</td><td class="num ' + cls(m.net) + '">' + pkPct(m.net) + "</td>";
      });
      h += "</tr>";
    });
    h += "</table>";
  }

  h += '<div class="pkhd" style="margin-top:8px;"><b>⑥ 今日状态 → 建议规则</b></div>';
  h += '<div class="lim">当前量能状态 <b>' + esc(sp.stateNow || "未知") + "</b> → 建议用 <b>" +
    esc((sp.advice || {}).rule || "—") + "</b><br>" + esc((sp.advice || {}).why || "") + "</div>";

  var v = sp.verdict || {};  h += '<div class="pkhd"><b>⑦ 判据结论：' + (v.pass ? "可转正" : "<span class=\"down\">不转正</span>") + "</b></div>";
  h += '<div class="lim">' + esc(v.text || "") + (v.s1text ? "<br>" + esc(v.s1text) : "") + "</div>";
  /* ★ 最近一年那一句：**必须紧跟在结论后面**，否则"全样本 +0.06%"会被读成"还能用" */
  if (v.recentText) {
    h += '<div class="lim" style="border-left:4px solid #ef4444;padding-left:8px;"><b>短期有效性复核</b><br>' +
      esc(v.recentText) + "</div>";
  }
  h += '<div class="pkhd">启用方式：<b>node picks_core.js --export --variant auto</b>（或 <b>--s1</b> 用不带路由的 s1）；' +
    "复现上表：<b>node picks_core.js --short</b> / <b>--variant-diff</b>。<br>" +
    "<span class=\"why\">按既定判据「任一不过 → 只作选项、不改默认」，当前默认仍是 v2；" +
    "要转正需要一段**新的**（滚动前进的）样本，而不是再切一次同一段行情。</span></div>";
  return h;
}

/* ---------- 中线作战板 ----------
 * 与短线板**结构相同、结论类型完全不同**：中线只有 6 个非重叠窗口 → 不可判。
 * 所以这块板子给的是「纪律 + 待办输入清单」，不给"哪条规则更好"。 */
function pkMidBlock(mp) {
  var h = '<div class="sec">中线作战板' + (mp && mp.profileLabel ? "（" + esc(mp.profileLabel) + "）" : "") + "</div>";
  if (!mp || mp.error || !mp.exit) {
    h += '<div class="fempty">中线作战板不可用' + (mp && mp.error ? "：" + esc(mp.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  var g = mp.gate || {};
  h += '<div class="sec" style="border:0;margin-top:6px;">★ 证据门槛：' +
    (g.ok ? "可判" : "<span class=\"down\">不可判</span>") + "</div>";
  h += '<div class="lim">非重叠窗口 <b>' + g.indepWindows + "</b> 个（G3 要求 ≥ " + g.need + "）—— " +
    esc(g.why || "") + "</div>";
  h += '<div class="pkhd">面板 <b>' + mp.days + "</b> 天 × " + mp.universe + " 只 · 主口径 <b>" + mp.mainH +
    "</b> 日 · 往返成本 <b>" + pkNum(mp.cost, 2) + "%</b><br>退出规则：" + mp.hold.maxDays + " 日内先触发的先离场 —— 止损 " +
    mp.hold.stopPct + "% / 止盈 +" + mp.hold.takePct + "% / 收盘跌破 MA" + mp.hold.maExit + " / 到期平仓</div>";

  var ex = mp.exit;
  h += '<div class="pkhd" style="margin-top:8px;"><b>① 持仓时间</b>（三个不同的量）</div>';
  h += '<div class="lim">' +
    "① <b>评估前瞻期限</b>：" + (ex.horizons || []).join(" / ") + " 日（主口径 " + ex.mainH + " 日）<br>" +
    "② <b>退出规则上限</b>：" + ex.maxDays + " 个交易日（<b>从次日起判定，T+1</b>）<br>" +
    "③ <b>实测持有</b>：均值 <b>" + pkNum(ex.mean, 2) + " 天</b>，中位 <b>" + pkNum(ex.median, 0) +
    " 天</b>（n=" + (ex.n || 0) + "；未入选对照 " + pkNum(ex.controlMean, 2) + " 天）</div>";
  var ks = Object.keys(ex.dist || {}).map(Number).sort(function (a, b) { return a - b; });
  if (ks.length) {
    h += '<div class="pkhd">持有天数分布：' + ks.map(function (k) {
      return k + "天 " + pkNum(ex.dist[k], 1) + "%"; }).join("　·　") + "</div>";
  }
  h += '<div class="lim">离场原因（' + esc(ex.reasonGroup || "") + "，n=" + (ex.reasonN || 0) + "）：" +
    Object.keys(ex.reasons || {}).map(function (k) {
      return esc(k) + " " + ex.reasons[k] + " 次（" + Math.round(ex.reasons[k] / Math.max(1, ex.reasonN) * 100) + "%）";
    }).join("　·　") + "</div>";

  h += '<div class="pkhd" style="margin-top:8px;"><b>② 成本纪律</b>（中线唯一确定的结构性优势）</div>';
  h += '<div class="lim">' + esc((mp.costLaw || {}).note || "") + "　→ 实测落在 <b>" + pkNum(ex.mean, 1) +
    " 天</b>档 = <b>" + pkNum(ex.costPerDay, 2) + "%/天</b>；净/天 <b class=\"" + cls(ex.netPerDay) + "\">" +
    pkPct(ex.netPerDay) + "</b></div>";

  h += '<div class="pkhd" style="margin-top:8px;"><b>③ 分组读数</b>（<span class="down">只作观察，不作结论</span>——窗口不足）</div>';
  h += "<table><tr><th>分组</th><th>n</th><th>均值</th><th>超额</th><th>净收益</th><th>净胜率</th></tr>";
  [["新进（连榜 1 天）", mp.groups["new"]], ["持续（连榜 ≥2 天）", mp.groups["hold"]],
    ["未入选（对照）", mp.groups.control]].forEach(function (x) {
    var m = x[1] || {};
    h += "<tr><td>" + esc(x[0]) + '</td><td class="num">' + (m.n || 0) + '</td>' +
      '<td class="num ' + cls(m.mean) + '">' + pkPct(m.mean) + '</td>' +
      '<td class="num ' + cls(m.exc) + '">' + pkPct(m.exc) + '</td>' +
      '<td class="num ' + cls(m.net) + '">' + pkPct(m.net) + '</td>' +
      '<td class="num">' + (m.winNet == null ? "—" : pkNum(m.winNet, 1) + "%") + "</td></tr>";
  });
  h += "</table>";

  var sts = Object.keys(mp.states || {});
  if (sts.length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>④ 按量能状态</b>（每格 ≤4 个独立窗口 → 只能当<b>假设</b>）</div>';
    h += "<table><tr><th>状态</th><th>交易日</th><th>独立窗口</th><th>超额</th><th>净</th><th>n</th></tr>";
    sts.forEach(function (st) {
      var m = mp.states[st];
      h += "<tr><td><b>" + esc(st) + '</b></td><td class="num">' + m.days + '</td><td class="num">' + m.windows +
        '</td><td class="num ' + cls(m.exc) + '">' + pkPct(m.exc) + '</td><td class="num ' + cls(m.net) + '">' +
        pkPct(m.net) + '</td><td class="num">' + (m.n || 0) + "</td></tr>";
    });
    h += "</table>";
  }

  /* ★ 中线独立排序 A/B（2016-09-25 用户要求"为中线开一条独立排序"）。
   *   只报**真实 pickDay 路径** —— 面板池化口径与它结论相反、且在这个数据包里根本复现不了，
   *   所以后端只发 realPath；前端照搬，不自己算、不自己下结论。 */
  var SV = mp.sortVariants;
  if (SV && SV.realPath && SV.realPath.off && SV.realPath.dev60) {
    var rp = SV.realPath;
    h += '<div class="pkhd" style="margin-top:8px;"><b>⑥ 中线独立排序 A/B</b>' +
      "<span class=\"why\">（当前默认：<b>" + esc(SV.defaultKey === "dev60" ? "dev60 独立排序" : "off · 与短线共用 v2") + "</b>）</span></div>";
    h += "<table><tr><th>排序</th><th>5 日超额</th><th>20 日超额</th><th>20 日净</th><th>新进样本</th><th>每日换手</th></tr>" +
      "<tr><td><b>off</b> · 与短线共用 v2 四项</td>" +
      '<td class="num ' + cls(rp.off.h5) + '">' + pkPct(rp.off.h5) + "</td>" +
      '<td class="num ' + cls(rp.off.h20) + '">' + pkPct(rp.off.h20) + "</td>" +
      '<td class="num ' + cls(rp.off.net20) + '">' + pkPct(rp.off.net20) + "</td>" +
      '<td class="num">' + rp.off.newPicks + '</td><td class="num">' + pkNum(rp.off.turnoverPerDay, 1) + "</td></tr>" +
      "<tr><td><b>dev60</b> · 距 MA60 从深到浅（停用 &gt;MA60 准入）</td>" +
      '<td class="num ' + cls(rp.dev60.h5) + '">' + pkPct(rp.dev60.h5) + "</td>" +
      '<td class="num ' + cls(rp.dev60.h20) + '">' + pkPct(rp.dev60.h20) + "</td>" +
      '<td class="num ' + cls(rp.dev60.net20) + '">' + pkPct(rp.dev60.net20) + "</td>" +
      '<td class="num">' + rp.dev60.newPicks + '</td><td class="num">' + pkNum(rp.dev60.turnoverPerDay, 1) + "</td></tr></table>";
    h += '<div class="pkhd why">' + esc(rp.verdict) + "<br>口径：" + esc(rp.panel) + "<br>复现：" + esc(rp.how) +
      "<br>⚠ 面板池化口径（不经过 pickDay 的硬门槛）会给出**相反**的结论 —— 本页刻意不报它。" +
      "这与 §一百〇七 的教训同类：合成口径说「改进了」时必须先过真实代码路径。</div>";
  }

  h += '<div class="pkhd" style="margin-top:8px;"><b>⑤ 中线真正缺的东西：输入</b></div>';
  if (mp.inputs) {
    h += '<div class="lim">' + esc(mp.inputs.note) + "<br>情绪/资金面存档：<b>" + mp.inputs.archiveDays +
      "</b> 天 / 需 <b>" + mp.inputs.gateDays + "</b> 天 → <b>" +
      (mp.inputs.canReplay ? "可回放" : "仍不可回放") + "</b><br>尚不可回放的输入：" +
      esc((mp.inputs.missing || []).join(" · ")) + "</div>";
  }
  h += '<div class="pkhd">最高证据等级：' + mcGradeHtml((mp.topGrade || {}).grade, (mp.topGrade || {}).why) +
    " " + esc((mp.topGrade || {}).why || "") + "<br>" +
    "复现：<b>node picks_core.js --mid</b>　·　两板对照：<b>node picks_core.js --boards</b></div>";
  return h;
}

/* ---------- 两板对照 + 期限×状态 路由表 ---------- */
function pkBoardsBlock(bp) {
  var h = '<div class="sec">短线 / 中线 两套作战板对照</div>';
  if (!bp || bp.error || !bp.rows) {
    h += '<div class="fempty">两板对照不可用' + (bp && bp.error ? "：" + esc(bp.error) : "") + " —— 请重跑 --reexport</div>";
    return h;
  }
  /* ★ 成本结构（该在哪下注）：换排序已充分证伪，唯一确定有效的杠杆是成本/持有期。
   * 成本/毛 = 往返成本 ÷ 毛收益（CFG 注释里的实测：波段 39% → 5 日 102% → 3 日 175% → 1 日 341%），
   * 5 日档成本吃光毛收益 → 短线「不转正」的根因是成本，不是选股。 */
  h += '<div class="pkhd" style="margin-top:8px;padding:8px;border:1px solid var(--warn);background:var(--panel2);">' +
    '<b>★ 成本结构 · 该在哪下注</b>：换排序<b>无用</b>（已证伪），<b>成本才是杠杆</b>。<br>' +
    '<span class="down">短线</span> 成本/天 <b>' + pkNum(bp.rows[0].costPerDay, 2) + '%</b>（成本/毛 ≈102% → 毛收益被成本吃光 → 不转正）' +
    '　　vs　　<span class="up">中线</span> 成本/天 <b>' + pkNum(bp.rows[1].costPerDay, 2) + '%</b>（成本/毛 ≈39% → 低换手是唯一结构优势）' +
    '</div>';
  h += '<div class="pkhd">两块板子不是「两套参数」，而是<b>两种尺度</b>。下表每一列都是实测值，不是设定值。</div>';
  h += "<table><tr><th>板子</th><th>口径</th><th>实测持有</th><th>中位</th><th>规则上限</th>" +
    "<th>成本/天</th><th>非重叠窗口</th><th>判据</th></tr>";
  (bp.rows || []).forEach(function (r) {
    h += "<tr><td><b>" + esc(r.name) + "</b></td><td class=\"why\">" + esc(r.profile) + "</td>" +
      '<td class="num">' + pkNum(r.holding, 2) + ' 天</td><td class="num">' + pkNum(r.holdingMedian, 0) + ' 天</td>' +
      '<td class="num">' + r.maxDays + ' 天</td><td class="num">' + pkNum(r.costPerDay, 2) + "%</td>" +
      '<td class="num ' + (r.judgeable ? "up" : "down") + '">' + r.windows + " / 需 " + r.need + "</td>" +
      '<td class="why">' + esc(r.verdict) + "</td></tr>";
  });
  h += "</table>";
  h += '<div class="pkhd">主导离场机制（决定"实际持多久"的不是上限，是它）：' +
    (bp.rows || []).map(function (r) { return esc(r.name) + " → <b>" + esc(r.mainExit) + "</b>"; }).join("　·　") +
    "<br>排序口径：" + (bp.rows || []).map(function (r) { return esc(r.name) + " → " + esc(r.ranking); }).join("　·　") +
    "<br>输入：" + (bp.rows || []).map(function (r) { return esc(r.name) + " → " + esc(r.inputs); }).join("　·　") + "</div>";

  var rt = bp.route || [];
  if (rt.length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>期限 × 状态 路由表</b>（路由有<b>两个</b>维度，只按一个会漏掉一半）</div>';
    h += "<table><tr><th>状态</th><th>短线 天数/窗口</th><th>短线路由</th><th>短线 超额 / 净</th>" +
      "<th>中线 超额 / 净</th><th>中线窗口</th><th>该用</th></tr>";
    rt.forEach(function (r) {
      var warn = /仅参考/.test(r.pick || "");
      h += "<tr><td><b>" + esc(r.state) + '</b></td><td class="num">' + r.shortDays + " / " + r.shortWin +
        '</td><td class="num">' + esc(r.shortRule) + '</td><td class="num ' + cls(r.shortPickExc) + '">' +
        pkPct(r.shortPickExc) + " / " + pkPct(r.shortNet) + '</td><td class="num ' + cls(r.midExc) + '">' +
        pkPct(r.midExc) + " / " + pkPct(r.midNet) + '</td><td class="num">' + r.midWin +
        '</td><td class="why' + (warn ? " down" : "") + '">' + esc(r.pick) + "</td></tr>";
    });
    h += "</table>";
    h += '<div class="lim">' + esc(bp.routeNote || "") + "</div>";
  }
  if ((bp.explanation || []).length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>为什么是两套板子</b></div>';
    h += '<div class="lim">' + bp.explanation.map(function (x, i) {
      return (i + 1) + ") " + esc(x); }).join("<br>") + "</div>";
  }
  h += '<div class="pkhd">命令行：<b>node picks_core.js --boards</b>（本表）· <b>--short</b> · <b>--mid</b></div>';
  return h;
}

/* ---------- 🌙 明日作战单（独立数据文件 night_data.js） ----------
 * 为什么单独一份文件：它要用**美股当晚**与**夜盘**行情，而 picks_data.js 是 15:05 收盘时生成的。
 * 合并进同一个文件就只能二选一：要么丢掉隔夜层，要么每天 22 点重写选股包。
 *
 * 这一块是**唯一按持仓分桶**的地方 —— 持仓按账号隔离，服务端不碰，所以只在浏览器里合并。 */
var pkNight = null, pkNightLoading = false, pkNightErr = "";
function loadNight(force, cb) {
  if (force) { pkNight = null; }
  if (pkNight) { if (cb) cb(); return; }
  if (typeof NIGHT !== "undefined" && NIGHT && !force) { pkNight = NIGHT; if (cb) cb(); return; }
  if (pkNightLoading) return;
  pkNightLoading = true; pkNightErr = "";
  var s = document.createElement("script");
  s.src = "night_data.js";                 // 同样不带时间戳（否则 304 永不命中）
  s.onload = function () {
    pkNightLoading = false;
    if (typeof NIGHT === "undefined" || !NIGHT) { pkNightErr = "作战单为空"; }
    else pkNight = NIGHT;
    if (cb) cb();
  };
  s.onerror = function () {
    pkNightLoading = false;
    pkNightErr = "暂无作战单：每天 22:00 后由服务端自动生成（也可手动 node night_core.js）";
    if (cb) cb();
  };
  document.head.appendChild(s);
}
/* 持仓（positions.js 的全局 positions，字段：code/cost/shares/stop） */
function pkPositions() {
  try { return (typeof positions !== "undefined" && Array.isArray(positions)) ? positions : []; }
  catch (e) { return []; }
}
function pkRegimeCls(lv) { return lv === "risk-on" ? "up" : (lv === "risk-off" ? "down" : "flat"); }
function pkTagHtml(t, st) {
  if (t) {
    var c = t.net > 0 ? "up" : (t.net < 0 ? "down" : "flat");
    return '<span class="' + c + '" title="' + esc((t.why || []).join("；")) + '">' +
      (t.net > 0 ? "+" : "") + pkNum(t.net, 2) + "</span> <span class=\"why\">" +
      esc((t.why || [])[0] || "") + "</span>";
  }
  /* 个股级映射没有这只 → 退到**环节级**（映射本身是代码级的，聚合到环节是明确标注的约定） */
  if (st) {
    var c2 = st.net > 0 ? "up" : (st.net < 0 ? "down" : "flat");
    return '<span class="' + c2 + '">' + (st.net > 0 ? "+" : "") + pkNum(st.net, 2) +
      '</span> <span class="why">环节级（' + st.n + " 只有映射）</span>";
  }
  return '<span class="why">—</span>';
}
function pkNightTable(list, kind) {
  if (!list || !list.length) return '<div class="fempty">无候选</div>';
  var h = "<table><tr><th>#</th><th>代码</th><th>名称</th><th>环节</th><th>分数</th><th>质量</th>" +
    "<th>成交额</th><th>建议仓位</th><th>外部联动</th><th>买入/止损/离场</th><th>失效条件</th></tr>";
  list.forEach(function (p, i) {
    var e = p.exit || {};
    h += "<tr><td>" + (i + 1) + '</td><td class="num">' + esc(p.code) + "</td><td>" + esc(p.name) + "</td>" +
      '<td class="why">' + esc(p.seg || "") + '</td><td class="num">' + pkNum(p.score, 1) + "</td>" +
      '<td class="num">' + esc(p.grade || "?") + '</td><td class="num">' + (p.amountYi == null ? "—" : pkNum(p.amountYi, 2) + "亿") + "</td>" +
      '<td class="num">' + (p.weight == null ? "—" : pkNum(p.weight, 1) + "%") +
      (p.adjWeight == null ? "" : ' <span class="why">→' + pkNum(p.adjWeight, 1) + "%</span>") + "</td>" +
      "<td>" + pkTagHtml(p.tag, p.segTag) + "</td>" +
      '<td class="num">收 ' + pkNum(p.lastClose, 2) + " · 止 " + pkNum(e.stopPrice, 2) + " · 破 " +
      esc(e.maExitName || "") + " " + pkNum(e.maExitPrice, 2) + "</td>" +
      '<td class="why">' + esc(e.rule || "") + "</td></tr>";
  });
  return h + "</table>";
}
/* 持仓的现价与均线：用浏览器本地的 daily_bars.js（61 根收盘）。
 * 不引新数据源 —— 持仓视图本来就用它算"距止损"。 */
function pkBarsOf(code) {
  try {
    if (typeof DAILY_BARS === "undefined" || !DAILY_BARS) return null;
    var b = DAILY_BARS[code];
    return (b && b.c && b.c.length) ? b.c : null;
  } catch (e) { return null; }
}
function pkPxOf(code) { var c = pkBarsOf(code); return c ? c[c.length - 1] : null; }
function pkMaOf(code, n) {
  var c = pkBarsOf(code);
  if (!c || c.length < n) return null;
  var s = 0;
  for (var i = c.length - n; i < c.length; i++) { if (!(c[i] > 0)) return null; s += c[i]; }
  return s / n;
}
/* 减仓判定：**按优先级**给出理由，并明确"单日掉出池子不算信号"。
 * 依据是本轮实测：每日换手 8.39/10，"今天不在池里"几乎必然发生，
 * 单独拿它当减仓理由会天天误报 —— 这是这一轮最该修的一个语义错误。 */
function pkCutReason(q, since) {
  var px = pkPxOf(q.code), ma5 = pkMaOf(q.code, 5), ma20 = pkMaOf(q.code, 20);
  var stop = (q.stop > 0) ? q.stop : null, tgt = (q.target > 0) ? q.target : null;
  var out = { px: px, ma5: ma5, ma20: ma20, since: since,
    toStop: (px != null && stop) ? (px / stop - 1) * 100 : null,
    toTarget: (px != null && tgt) ? (tgt / px - 1) * 100 : null };
  if (px != null && stop && px <= stop) return Object.assign(out, { lv: 3, tag: "应减", text: "已跌破止损 " + pkNum(stop, 2) });
  if (px != null && tgt && px >= tgt) return Object.assign(out, { lv: 2, tag: "可止盈", text: "已达目标 " + pkNum(tgt, 2) });
  if (px != null && ma20 != null && px < ma20) return Object.assign(out, { lv: 2, tag: "走坏", text: "跌破 MA20（" + pkNum(ma20, 2) + "）" });
  if (px != null && ma5 != null && px < ma5) return Object.assign(out, { lv: 1, tag: "注意", text: "跌破 MA5（" + pkNum(ma5, 2) + "）" });
  if (since != null && since >= 3) return Object.assign(out, { lv: 1, tag: "弱信号", text: "连续 " + since + " 天不在池" });
  if (since === 0) return Object.assign(out, { lv: 0, tag: "持有", text: "今天仍在池" });
  return Object.assign(out, { lv: 0, tag: "无理由",
    text: (since == null ? "不在池（未被跟踪）" : "仅 " + since + " 天不在池") + " · 未跌破均线 → **不构成减仓理由**" });
}
function pkNightBuckets(n) {
  if (!n) return null;
  var pos = pkPositions();
  var held = {};
  pos.forEach(function (p) { if (p && p.code) held[p.code] = p; });
  var pool = {};
  (n.short.picks || []).forEach(function (p) { pool[p.code] = { p: p, kind: "短线" }; });
  (n.mid.picks || []).forEach(function (p) {
    if (pool[p.code]) pool[p.code].kind = "短+中"; else pool[p.code] = { p: p, kind: "中线" };
  });
  var fade = {};
  (((n.plan || {}).fade || {}).codes || []).forEach(function (x) { fade[x.code] = x; });
  var avoid = {};
  (((n.plan || {}).avoid || [])).forEach(function (x) { avoid[x.code] = x; });
  var seen = (((n.plan || {}).poolHistory || {}).lastSeen) || {};
  var open = [], add = [], cut = [];
  Object.keys(pool).forEach(function (c) {
    var e = pool[c];
    if (held[c]) add.push({ code: c, name: e.p.name, kind: e.kind, pos: held[c], p: e.p });
    else open.push({ code: c, name: e.p.name, kind: e.kind, p: e.p });
  });
  pos.forEach(function (q) {
    if (!q || !q.code) return;
    if (pool[q.code]) return;                    // 还在池子里 → 归入「加仓/持有」
    var since = (seen[q.code] === undefined) ? null : seen[q.code];
    var why = [];
    if (fade[q.code]) why.push("昨日在池、今日掉出");
    if (avoid[q.code]) {
      var kk = avoid[q.code].kinds || [];
      /* 调研太常见，只作池内提示、不进持仓减仓；龙虎榜/大宗才进减仓参考 */
      if (kk.some(function (k) { return k === "龙虎榜" || k === "大宗"; })) {
        why.push("近 10 日有龙虎榜/大宗（规避）");
      }
    }
    cut.push({ code: q.code, name: q.name, pos: q, why: why,
      r: pkCutReason(q, since) });
  });
  cut.sort(function (a, b) { return b.r.lv - a.r.lv; });   // 该减的排前面
  return { open: open, add: add, cut: cut, heldN: pos.length,
    histDays: ((n.plan || {}).poolHistory || {}).days || 0 };
}
function pkNightBlock() {
  var h = '<div class="sec">🌙 明日作战单（次日可建仓 / 加仓 / 减仓）</div>';
  if (pkNightErr) {
    h += '<div class="fempty">' + esc(pkNightErr) + "</div>";
    return h + '<div class="pkhd"><button data-act="loadNight" data-arg="[true,&quot;@fn:renderPicksModal&quot;]">重试 / 重新加载</button></div>';
  }
  if (!pkNight) { h += '<div class="fempty">加载中…</div>'; return h; }
  var n = pkNight, m = n.meta || {}, cr = n.cross || {}, rg = cr.regime || {};
  /* ★ 方向层**必须排在名单之前**（2026-09-24 外审）：作战单原来直接甩"短线 10 只 / 中线 10 只"，
   *   而普跌日里那些名单的"超额"只说明跌得比平均少，不等于赚钱 —— 当天 82% 个股下跌、
   *   池中位 −1.30%，一切名单的绝对收益都是负的。先给宽度与仓位结论，再给选谁。 */
  var br = n.breadth || {};
  if (br.n) {
    var brCls = (br.level === "panic" || br.level === "weak") ? "down" : (br.level === "strong" ? "up" : "flat");
    h += '<div class="pkhd" style="border-left:3px solid currentColor;padding-left:8px">🧭 <b>方向层（先看这里）</b>：' +
      "涨 <b class=\"up\">" + br.up + "</b> / 跌 <b class=\"down\">" + br.dn + "</b> / 平 " + br.flat +
      "（下跌占比 <b>" + pkNum(br.dnShare, 0) + "%</b>，中位 " + pkNum(br.medChg, 2) + "%）" +
      "　涨停 " + br.limitUp + " / 跌停 " + br.limitDn + "<br>" +
      '<span class="' + brCls + '">' + esc(br.verdict || "—") + "</span>" +
      '<br><span class="lim">' + esc(br.note || "") +
      "　<span style=\"opacity:.7\">（口径 " + esc(br.src === "snapshot" ? "收盘快照" : "日线") +
      "，快照日 " + esc(br.snapDay || "—") + " / 日线末根 " + esc(br.barDay || "—") +
      (br.snapSameDay ? "" : (br.snapNewQuote === true ? "，快照报价已变新（日期仍同） → 已回退日线" : "，两者不同日 → 已回退日线")) + "）</span></span>";
    /* ★ 指数口径（第二只眼睛）：池内宽度只看自选产业链名单，池内大盘股扎堆 AI/光模块，
     *   与全市值加权的指数可能给出**相反**的市值风格结论 —— 两个都摆出来，冲突时不替使用者选。 */
    var ix = br.indices || {};
    if (ix.available && ix.list) {
      h += '<br><span class="lim">指数口径：' + ix.list.map(function (x) {
        return esc(x.name) + " <b class=\"" + (x.chg1 > 0 ? "up" : x.chg1 < 0 ? "down" : "flat") + "\">" +
          pkNum(x.chg1, 2) + "%</b>";
      }).join("　") + "</span>";
      /* 市值风格交叉核对：结果由服务端 breadhAt 算好（styleCheck），前端只负责显示 ——
       * 判定规则只能有一处实现，否则"未定"这条纪律会在前端被悄悄绕过。 */
      var sv = br.styleCheck;
      if (sv && sv.diffA != null && sv.diffB != null) {
        h += '<br><span class="lim">市值风格交叉核对：池内 小盘−大盘 <b>' + pkNum(sv.diffA, 2) + "pp</b>　指数 中证1000−沪深300 <b>" +
          pkNum(sv.diffB, 2) + "pp</b>　→ " + esc(sv.verdict || "—") + "</span>";
      }
    } else if (ix.reason) {
      h += '<br><span class="lim">指数口径不可用：' + esc(ix.reason) + "</span>";
    }
    var ra = n.regimeAdvice || {};
    if (ra.enabled && ra.statePrev) {
      h += '<br><span class="lim">量能档位建议（口径 <b>' + esc(ra.statePrev) + "·前一交易日</b>）：" +
        esc(ra.advice || "—") +
        (ra.evidence ? "　<span style=\"opacity:.7\">（该档历史 5 日超额 " + pkNum(ra.evidence.excess5Pct, 2) +
          "%，t=" + pkNum(ra.evidence.t, 1) + "，" + ra.evidence.indepWindows + " 个非重叠窗口）</span>" : "") +
        '<br><span style="opacity:.7">' + esc(ra.gateNote || "") + "　" + esc(ra.note || "") + "</span></span>";
    }
    h += "</div>";
  }
  h += '<div class="pkhd">数据日 <b>' + esc(m.date || "—") + "</b> · 生成 " + esc(m.gen || "—") +
    " · 规则 " + esc(m.rule || "—") + " · 票池 " + (m.universe || 0) + " 只 · " + esc(m.finishBy || "") + "<br>" +
    "隔夜档位：<b class=\"" + pkRegimeCls(rg.level) + "\">" + esc(rg.level || "—") + "</b>　" + esc(rg.note || "") + "</div>";
  /* ★ 行情新鲜度：这一层最容易被误读成"今晚美股" —— 必须显式标出它到底是哪一段 */
  var ss = cr.session;
  if (ss) {
    h += '<div class="lim">🕒 <b>隔夜数据新鲜度</b>：' + esc(ss.usLabel || "—") +
      (ss.usAgeMin == null ? "" : "（指数行情 " + ss.usAgeMin + " 分钟前" +
        (ss.usNewestCode ? "，最新 " + esc(ss.usNewestCode) : "") + "）") +
      "<br>" + esc(ss.note || "") + "</div>";
  }
  var hot = ((cr.fut || {}).hot || []);
  h += '<div class="pkhd">期货异动 <b>' + hot.length + "</b> 个" +
    (hot.length ? "：" + hot.slice(0, 6).map(function (x) {
      return '<span class="' + (x.pct > 0 ? "up" : "down") + '">' + esc(x.name) + " " +
        (x.pct > 0 ? "+" : "") + pkNum(x.pct, 2) + "%</span>"; }).join("　") : "（无）") + "</div>";

  var pb = n.playbook || {}, tc = n.tagCover || {};
  if (pb.text) {
    h += '<div class="pkhd"><b>隔夜档位手册</b>（' + esc(pb.level) + "，仓位系数 <b>" +
      (pb.factor == null ? "—" : pkNum(pb.factor, 1)) + "</b>）：" + esc(pb.text) +
      "<br><span class=\"why\">" + esc(pb.note || "") + "</span></div>";
  }
  h += '<div class="pkhd">外部联动覆盖率：<b>个股级 ' + (tc.codeLevel || 0) + "</b> / 环节级 <b>" +
    (tc.segLevel || 0) + "</b> / 无 <b>" + (tc.none || 0) + "</b>（共 " + (tc.picks || 0) +
    " 只）<br><span class=\"why\">" + esc(tc.note || "") + "</span></div>";

  var b = pkNightBuckets(n);
  if (b) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>按你的持仓分桶</b>（持仓 ' + b.heldN +
      " 只；持仓数据按账号隔离，只在浏览器里合并，服务端不碰）</div>";
    h += '<div class="pkhd">① 可建仓 <b>' + b.open.length + "</b> 只 · ② 可加仓 <b>" + b.add.length +
      "</b> 只 · ③ 建议减仓 <b>" + b.cut.length + "</b> 只" +
      (b.histDays ? '　<span class="why">（池子历史 ' + b.histDays + " 天）</span>" : "") + "</div>";
    if (b.cut.length) {
      h += "<table><tr><th>③ 减仓参考</th><th>现价</th><th>止损</th><th>距止损</th><th>距目标</th>" +
        "<th>MA5 / MA20</th><th>不在池</th><th>判定</th></tr>";
      b.cut.forEach(function (x) {
        var r = x.r, cls2 = r.lv >= 3 ? "down" : (r.lv === 2 ? "down" : (r.lv === 1 ? "flat" : "why"));
        h += '<tr><td><b class="' + cls2 + '">' + esc(r.tag) + "</b> " + esc(x.name || "") +
          "(" + esc(x.code) + ")</td>" +
          '<td class="num">' + pkNum(r.px, 2) + '</td><td class="num">' + pkNum(x.pos.stop, 2) + "</td>" +
          '<td class="num ' + cls(r.toStop) + '">' + (r.toStop == null ? "—" : pkNum(r.toStop, 2) + "%") + "</td>" +
          '<td class="num">' + (r.toTarget == null ? "—" : pkNum(r.toTarget, 2) + "%") + "</td>" +
          '<td class="num why">' + pkNum(r.ma5, 2) + " / " + pkNum(r.ma20, 2) + "</td>" +
          '<td class="num why">' + (r.since == null ? ">15" : r.since) + " 天</td>" +
          '<td class="why">' + esc(r.text) + (x.why && x.why.length ? "；" + esc(x.why.join("；")) : "") + "</td></tr>";
      });
      h += "</table>";
      h += '<div class="lim">⚠ 减仓理由是**按优先级**给的（跌破止损 → 已达目标 → 跌破 MA20 → 跌破 MA5 → ' +
        "连续 ≥3 天不在池），而且 <b>单日掉出池子不算理由</b> —— 实测每日换手 <b>8.39/10</b>，'今天不在池' 几乎必然发生。" +
        "**这不是卖出指令**，只是把可判定的读数摆出来。</div>";
    }
    if (b.add.length) {
      h += '<div class="lim">② 可加仓（已持有且在池内）：' + b.add.map(function (x) {
        return esc(x.name) + "(" + esc(x.code) + " · " + esc(x.kind) + " · 建议仓位 " +
          pkNum(x.p.adjWeight, 1) + "%)"; }).join("　") + "</div>";
    }
    if (!b.add.length && b.heldN) {
      h += '<div class="lim">② 可加仓：<b>0 只</b> —— 当前持仓没有一只落在今日两池内（这是常态：池子每日换手 8.39/10）。</div>';
    }
  }
  h += '<div class="pkhd" style="margin-top:8px;"><b>短线 10 只</b> · ' + esc((n.short || {}).rule || "") +
    "<br><span class=\"why\">" + esc((n.short || {}).hold || "") + "：次日开盘买入，" +
    "每天收盘前按破均线/止损/止盈三条线判一次</span></div>";
  h += pkNightTable((n.short || {}).picks, "short");
  h += '<div class="pkhd" style="margin-top:8px;"><b>中线 10 只</b> · ' + esc((n.mid || {}).rule || "") +
    "<br><span class=\"why\">同一套 v2 排序 + 更严的中期准入；过滤器剔除：" +
    esc(Object.keys((n.mid || {}).rejected || {}).map(function (k) { return k + " " + n.mid.rejected[k]; }).join(" · ")) +
    "（候选 " + ((n.mid || {}).candidates || 0) + " 只）</span></div>";
  h += pkNightTable((n.mid || {}).picks, "mid");
  /* ★ 左侧交易方案：与短线/中线并排进「明日作战单」。数据同源于 leftside_core，
   * 与下方「左侧预挂单」栏（来自 picks_data.js 的 pack.leftside）是同一份，不重算。 */
  var ls = n.leftside;
  if (ls && !ls.error) {
    var lc = ls.counts || {};
    h += '<div class="pkhd" style="margin-top:8px;"><b>🌅 左侧交易方案</b> · 观察池 <b>' +
      (lc.pool == null ? "—" : lc.pool) + "</b> 只（" + (lc.poolPct == null ? "—" : lc.poolPct) +
      "%）· 预告 <b>" + (lc.turn == null ? "—" : lc.turn) + "</b> 只 · 精选观察/预告 <b>" +
      (lc.poolSelect == null ? "—" : lc.poolSelect) + "/" + (lc.turnSelect == null ? "—" : lc.turnSelect) +
      '</b><br><span class="why">' + esc(ls.staleness ? ls.staleness.note : "") +
      " · 预挂限价锚 = 今收（转折日开盘仅高于前收盘 0.37%；但限价单只成交 88.9%，挂不到的高开票最强）。完整清单见下方「左侧预挂单」栏</span></div>";
    var lturns = ls.turns || [];
    if (lturns.length) {
      h += "<table><tr><th>代码</th><th>名称</th><th>环节</th><th>当日涨</th><th>预挂限价</th><th>止损</th></tr>";
      lturns.slice(0, 10).forEach(function (t) {
        h += '<tr><td>' + esc(t.code) + "</td><td>" + esc(t.name || "") + "</td><td>" +
          esc(t.seg || "") + '</td><td class="num ' + cls(t.chg) + '">' + pkPct(t.chg) + "</td>" +
          '<td class="num">' + pkNum(t.limitHint, 2) + "</td><td class=\"num\">" +
          pkNum(t.stopPrice, 2) + "</td></tr>";
      });
      h += "</table>";
      if (ls.turnsTotal > lturns.length) {
        h += '<div class="lim">预告共 <b>' + ls.turnsTotal + "</b> 只，此处只列前 " +
          lturns.length + " 只（完整清单看 <code>node leftside_watch.js</code>）。</div>";
      }
    } else {
      h += '<div class="lim">今日无预告 —— 触发条件较严（低位 + 当日涨 ≥2% + 量比 ≥1.3）。左侧要做的就是「没有就不动手」。</div>';
    }
  }
  h += '<div class="pkhd">两池重叠 <b>' + ((n.overlap || {}).pct == null ? "—" : n.overlap.pct + "%") +
    "</b>（" + ((n.overlap || {}).both || 0) + "/" + (((n.mid || {}).picks || []).length) + "）—— " +
    esc((n.overlap || {}).note || "") + "</div>";
  var fd = ((n.plan || {}).fade || {});
  if ((fd.codes || []).length) {
    h += '<div class="pkhd">退潮（昨日在池、今日掉出，' + esc(fd.from || "") + "）：" +
      fd.codes.map(function (x) { return esc(x.name) + "(" + esc(x.code) + ")"; }).join(" ") +
      '<br><span class="why">' + esc(fd.note || "") + "</span></div>";
  }
  /* ★ 规避标记：近 10 交易日有龙虎榜/大宗/调研（事件回测负向），纯提示、不改分不改榜。
   * 全量避免清单在 night_data.js 的 plan.avoid（供持仓减仓交叉）；这里只列「在池」的子集。 */
  var av = ((n.plan || {}).avoid || []);
  var inPoolSet = {};
  (n.short.picks || []).forEach(function (p) { inPoolSet[p.code] = 1; });
  (n.mid.picks || []).forEach(function (p) { inPoolSet[p.code] = 1; });
  var avInPool = av.filter(function (x) { return inPoolSet[x.code]; });
  if (avInPool.length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>⚠ 规避提示（在池）</b>——' +
      avInPool.map(function (x) { return esc(x.name) + "(" + esc(x.code) + "·" + esc((x.kinds || []).join("/")) + ")"; }).join("　") +
      '<br><span class="why">龙虎榜/大宗/调研 都是事件回测负向。其中调研太常见，仅作<b>池内提示</b>、不进持仓减仓；龙虎榜/大宗才进减仓参考。纯提示、不改分不改榜，不构成卖出指令。</span></div>';
  }
  h += '<div class="lim">' + (n.disclosure || []).map(function (x) { return "⚠ " + esc(x); }).join("<br>") + "</div>";
  h += '<div class="pkhd">复现：<b>node night_core.js</b>（22:00 后由服务端自动生成；<b>NIGHT_OFF=1</b> 可关）</div>';
  return h;
}

/* 成本侧作战计划：换手率 + 最优持有期曲线。
 * 承接候选因子筛选「全部卡在成本」的结论 —— 既然信号不够强，能动的只有成本。
 * 里面有两件反直觉但可执行的事：①换手率极高（隐含持有 1.19 天）；
 * ②照名单调仓的成本是 0.25%/天，按退出规则持有只要 0.11%/天。 */
function pkCostBlock(cp) {
  var h = '<div class="sec" style="border:0;margin-top:10px;">成本侧作战计划：换手率 + 最优持有期</div>';
  if (!cp || cp.error || !cp.rows) {
    h += '<div class="fempty">成本侧数据不可用' + (cp && cp.error ? "：" + esc(cp.error) : "") +
      " —— 请重跑 node picks_core.js --reexport</div>";
    return h;
  }
  var tn = cp.turnover || {};
  h += '<div class="pkhd">面板 <b>' + cp.days + "</b> 天 · 每日 top" + cp.topN + " · 往返成本 <b>" +
    pkNum(cp.cost, 2) + "%</b></div>";

  h += '<div class="pkhd"><b>① 换手率</b>（含环节上限，与实盘同一套 selectTop）</div>';
  h += '<div class="lim">每日平均替换 <b class="down">' + pkNum(tn.avgChanged, 2) + " / " + cp.topN +
    "</b> 只（" + tn.pairs + " 对相邻日）· 完全没换 <b>" + tn.noChangeDays + "</b> 天 · 全换 <b>" +
    tn.fullChangeDays + "</b> 天<br>替换只数分布：" +
    Object.keys(tn.dist || {}).sort(function (a, b) { return a - b; })
      .map(function (k) { return k + "只 " + tn.dist[k] + "天"; }).join(" · ") + "</div>";
  h += '<div class="lim">★ <b>两个持有期口径不是同一件事</b>：隐含持有期 <b>' + pkNum(tn.impliedHold, 2) +
    "</b> 天（排行榜多久换一次）vs 退出规则实测 <b>" + pkNum(tn.exitDays, 2) + "</b> 天（一笔交易能活多久）。" +
    "照名单每天调仓的成本/天 = <b class=\"down\">" + pkNum(tn.costPerDayList, 2) + "%</b>，" +
    "按退出规则持有 = <b>" + pkNum(tn.costPerDayHold, 2) + "%</b> —— 差 <b>" +
    (tn.costPerDayHold > 0 ? pkNum(tn.costPerDayList / tn.costPerDayHold, 1) : "—") +
    " 倍</b>。这本身就是一条操作纪律：<b>拿住直到退出条件触发，不要跟着名单每天换。</b></div>";

  h += '<div class="pkhd" style="margin-top:8px;"><b>② 毛超额 / 净收益 随持有期的变化</b>' +
    "（净 = 池内超额 − " + pkNum(cp.cost, 2) + "%；<b>净/天</b> 是唯一能跨持有期比较的量）</div>";
  h += "<table><tr><th>持有期</th><th>天数</th><th>独立窗口</th><th>毛超额</th><th>毛/天</th>" +
    "<th>净收益</th><th>净/天</th><th>t(日级)</th><th>前半</th><th>后半</th></tr>";
  (cp.rows || []).forEach(function (r) {
    var weak = r.indep < 12;
    h += "<tr><td><b>" + r.h + " 日</b>" + (weak ? ' <span class="why">⚠窗口不足</span>' : "") + "</td>" +
      '<td class="num">' + r.days + '</td><td class="num">' + r.indep + '</td>' +
      '<td class="num ' + cls(r.gross) + '">' + pkPct(r.gross) + '</td>' +
      '<td class="num ' + cls(r.grossPerDay) + '">' + pkPct(r.grossPerDay) + '</td>' +
      '<td class="num ' + cls(r.net) + '">' + pkPct(r.net) + '</td>' +
      '<td class="num ' + cls(r.netPerDay) + '">' + pkPct(r.netPerDay) + '</td>' +
      '<td class="num">' + pkNum(r.t, 2) + '</td>' +
      '<td class="num ' + cls(r.h1) + '">' + pkPct(r.h1) + '</td>' +
      '<td class="num ' + cls(r.h2) + '">' + pkPct(r.h2) + "</td></tr>";
  });
  h += "</table>";
  h += '<div class="pkhd"><b>③ 结论</b>：' + (cp.verdict && cp.verdict.pass ? "可判" : "不可判为盈利") + "</div>";
  h += '<div class="lim">' + esc((cp.verdict || {}).text || "") + "</div>";
  h += '<div class="lim">' + esc(cp.note || "") + "　复现：<b>node picks_core.js --cost</b></div>";
  return h;
}

/* ---------- 挂载 ----------
 * 桌面：弹窗 #pkMask 内的 #picksView；手机：#viewPICKS 里的 #picksView。
 * **两端共用同一个容器 id** —— 一个挂载点、一套渲染，少一处两端不一致的机会。 */
function pkBoot() {
  var box = document.getElementById("picksView");
  if (!box) return;                 // 本页没有选股容器 → 静默不启用
  pkEnsureCss();
  /* 徽章要用数据，所以开机就异步拉一次（65KB，不阻塞首屏）；失败也不影响页面 */
  loadPicks();
  if (!box.innerHTML) renderPicksModal();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", pkBoot);
else pkBoot();

if (typeof window !== "undefined") {
  window.loadPicks = loadPicks; window.renderPicksModal = renderPicksModal; window.pkSetTrack = pkSetTrack;
  window.picksHtml = picksHtml; window.picksBadgeHtml = picksBadgeHtml; window.sideBadgeHtml = sideBadgeHtml; window.pkBoot = pkBoot;
  window.pkToggleLsSelect = pkToggleLsSelect;
  window.pkSplitBlock = pkSplitBlock;
  window.pkShortBlock = pkShortBlock;
  window.pkNightBlock = pkNightBlock;
  window.pkIcScreenBlock = pkIcScreenBlock; window.pkCostBlock = pkCostBlock; window.pkCharBlock = pkCharBlock;
  window.pkCutReason = pkCutReason; window.pkMaOf = pkMaOf; window.pkPxOf = pkPxOf; window.loadNight = loadNight; window.pkNightBuckets = pkNightBuckets;
  window.pkMidBlock = pkMidBlock;
  window.pkBoardsBlock = pkBoardsBlock;
  window.pkWfBlock = pkWfBlock;
  window.pkStickyBlock = pkStickyBlock;
  window.pkCapBlock = pkCapBlock;
  window.pkPromoteBlock = pkPromoteBlock;
  /* 拆榜后的两榜区块（离线测试直接调它们，所以必须导出） */
  window.pkTrackHead = pkTrackHead; window.pkFreshBlocks = pkFreshBlocks;
  window.pkTodayBlocks = pkTodayBlocks; window.pkStreakBlocks = pkStreakBlocks;
  window.pkVerifyBlocks = pkVerifyBlocks; window.pkTracksOf = pkTracksOf; window.pkTabsHtml = pkTabsHtml;
  window.pkIcBlock = pkIcBlock;
  window.mcGradeHtml = mcGradeHtml; window.mcMethodHtml = mcMethodHtml;
  window.MC_LEVELS = MC_LEVELS; window.MC_BANNED = MC_BANNED;
}
