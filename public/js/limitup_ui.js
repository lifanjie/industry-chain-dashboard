/* =============================================================================
 * limitup_ui.js — 涨停板页（/limitup）专有的交互层（2026-11-13 新增）
 *
 * 只做「这一页」的东西，而 `/lhb` 不加载它：
 *   ① 涨停池 / 炸板池各自的 ⚙ 列（显隐 / 拖序 / 拖宽 / 密度预设）；
 *   ② 每张表的排序下拉（选项由 COLS 生成，不另抄一份字段表）；
 *   ③ 行下钻：复用 `LhbDetail.open(row, {zt|zb})` 的抽屉（30 日走势 / 封板时刻轴 / 席位）；
 *   ④ 复制 TSV / 导出 CSV（当前视图，含表头与生效筛选）；
 *   ⑤ 筛选状态回流（「全池 N 只 · 筛掉 M 只」+ 清空筛选）与空表原因；
 *   ⑥ 连板梯队「展开全部」。
 *
 * 口径与校验**不在这里重写**：列的合法性/顺序/宽度一律走 `LhbDetail.normCols/normOrder/normWidths/orderCols`；
 * 封板类型、概率、抽屉内容全由 `LhbDetail` 与服务端下传决定；本文件不发请求、不 eval、不写内联 on*。
 * ==========================================================================*/
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var LS = (function () { try { return window.localStorage; } catch (e) { return null; } })();
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  var U = {
    deps: null, mounted: false,
    hide: { zt: {}, zb: {} }, order: { zt: [], zb: {} }, width: { zt: {}, zb: {} },
    /* ★ 2026-11-13：`dense` = 「精简」档同时收起名称下那行涨停原因（否则行高 49px，37 行只能看 16 行）。
     *   与列显隐分开存：它不是一个"列"，而是一行版式。 */
    dense: { zt: false, zb: false },
    cap: 20, expanded: false, kind: ["zt", "zb"]
  };

  /* ---------------- 存储：只碰这三把键（/lhb 的 dsh_lhb_* 一概不碰） ---------------- */
  function keyCols(kind) { return "dsh_lu_cols_" + kind; }
  function keyLayout(kind) { return "dsh_lu_layout_" + kind; }
  function loadAll(kind) {
    var L = window.LhbDetail;
    var keys = (U.deps && U.deps.baseCols && U.deps.baseCols[kind] ? U.deps.baseCols[kind] : []).map(function (c) { return c.k; });
    try {
      U.hide[kind] = L ? L.normCols(JSON.parse(LS.getItem(keyCols(kind)) || "[]"), keys) : {};
    } catch (e) { U.hide[kind] = {}; }
    try {
      var j = JSON.parse(LS.getItem(keyLayout(kind)) || "{}");
      U.order[kind] = L ? L.normOrder(j.order, keys) : (j.order || []);
      U.width[kind] = L ? L.normWidths(j.widths, keys) : {};
      U.dense[kind] = !!j.dense;
    } catch (e) { U.order[kind] = []; U.width[kind] = {}; U.dense[kind] = false; }
    /* ★ 2026-12-02：**首次访问**（无存量布局）套默认密度：桌面「标准」14 列 / ≤700px「精简」8 列；涨停池再默认收起原因行（悬停仍可读） */
    if (!LS.getItem(keyCols(kind)) && !LS.getItem(keyLayout(kind))) { var dn = (window.innerWidth <= 700) ? "精简" : "标准"; U.hide[kind] = densityHide(kind, dn, keys); U.dense[kind] = dn === "精简" || kind === "zt"; }
  }
  /** 「精简」版式：收起名称下的原因行（CSS `#ztTbl.dense td .rsn{display:none}`）。
   *  信息不丢：原因全文同时挂在名称的 `title` 上（见 lhb_app.js 的 COLS.zt.name）。 */
  function syncDense(kind) {
    var tbl = $(kind === "zb" ? "zbTbl" : "ztTbl");
    if (tbl && tbl.classList) tbl.classList.toggle("dense", !!U.dense[kind]);
  }
  function saveCols(kind) {
    try { LS.setItem(keyCols(kind), JSON.stringify(Object.keys(U.hide[kind]).filter(function (k) { return k !== "name"; }))); } catch (e) { /* 隐私模式 */ }
  }
  function saveLayout(kind) {
    try { LS.setItem(keyLayout(kind), JSON.stringify({ order: U.order[kind] || [], widths: U.width[kind] || {}, dense: U.dense[kind] ? 1 : 0 })); } catch (e) { /* 隐私模式 */ }
  }

  /* ---------------- 密度预设（只给「看多少列」，不预设隐藏任何信息） ----------------
   * 三档都是**列的显隐**，不是三份渲染逻辑：改档 = 调 `hide`。 */
  var DENSITY = {
    zt: {
      "精简": ["code", "name", "lbc", "fund", "seal", "prob", "firstSeal", "breakCnt", "sealQ"],
      "标准": ["code", "name", "ind", "chain", "lbc", "pct", "fund", "seal", "mflow", "prob", "lu", "sealSuccess", "amount", "turnover", "firstSeal", "breakCnt", "sealQ"],
      "全字段": null
    },
    zb: {
      "精简": ["code", "name", "pct", "toLimit", "breakCnt", "amount"],
      "标准": ["code", "name", "ind", "chain", "pct", "toLimit", "breakCnt", "amount", "turnover", "firstSeal"],
      "全字段": null
    }
  };

  /* ---------------- 导出/复制：**唯一实现**在 table_export.js（本页只做薄委托） ----------------
   * 为什么要委托：/lhb 也要同一套 CSV/TSV/剪贴板；两页各写一份必然漂（本仓在 sort_registry /
   *   pw_policy 上已经吃过这个亏）。取值全部**惰性**读 `window.TableExport` —— 即使脚本顺序被换过，
   *   也不会在装载期就拿到 undefined。 */
  function TE() { var t = window.TableExport; if (!t) throw new Error("table_export.js 未加载"); return t; }
  function csvCell(v) { return TE().csvCell(v); }
  function toCsv(rows) { return TE().toCsv(rows); }
  function csvWithBom(rows) { return TE().csvWithBom(rows); }
  function toTsv(rows) { return TE().toTsv(rows); }
  /** 密度档 → 应隐藏的列键集合（`null` 档 = 全字段 = 不隐藏）。 */
  function densityHide(kind, name, allKeys) {
    var keep = (DENSITY[kind] || {})[name];
    var out = {};
    if (!keep) return out;
    (allKeys || []).forEach(function (k) { if (k !== "name" && keep.indexOf(k) < 0) out[k] = 1; });
    return out;
  }
  /** 空表原因：把「全池空」与「被筛掉」分开说 —— 用户要能分辨"今天没有"和"我筛没了"。 */
  function emptyReason(kind, total, shown, activeN) {
    var what = kind === "zb" ? "炸板" : "涨停";
    if (!total) return "今日没有" + what + "（全池 0 只：盘中 09:25 前或休市，不是筛选造成的）";
    if (activeN > 0) return "全池 " + total + " 只" + what + "，被 " + activeN + " 个筛选条件筛到 0 只 —— 点「清空筛选」恢复";
    return "全池 " + total + " 只" + what + "，当前视图 0 只（数据可能刚刷新，试试 ↻）";
  }

  /* ---------------- DOM 取数：把**当前视图**读成二维数组（导出/复制共用，实现见 table_export.js） ---------------- */
  function cellText(td) { return TE().cellText(td); }
  function tableRows(tbl) { return TE().tableRows(tbl); }
  function stamp() { return TE().stamp(); }
  function download(name, text, mime) { return TE().download(name, text, mime); }
  function copyText(text) { return TE().copyText(text); }

  /* ---------------- 生效的筛选（只用于「筛掉几只」的口径与清空） ---------------- */
  function activeFilters() {
    var S = U.deps && U.deps.state;
    if (!S) return [];
    var out = [];
    if (S.q) out.push("搜索「" + S.q + "」");
    if (S.onlyProm) out.push("仅晋级");
    if (S.onlyHigh) out.push("2 板以上");
    if (S.onlyFirst) out.push("仅首板");
    if (S.sealQ70) out.push("封板质量≥70");
    if (S.mainIn) out.push("主力流入");
    if (S.earlyThick) out.push("早封+厚封单");
    if (S.sealFlt) out.push("封板 " + S.sealFlt);
    if (S.intentFlt) out.push("意图 " + S.intentFlt);
    if (S.concept) out.push("已按概念下钻");
    return out;
  }
  function clearFilters() {
    var S = U.deps && U.deps.state;
    if (!S) return;
    S.q = ""; S.page = 1; S.onlyProm = false; S.onlyHigh = false; S.onlyFirst = false; S.sealQ70 = false;
    S.mainIn = false; S.earlyThick = false; S.sealFlt = ""; S.intentFlt = ""; S.concept = null;
    var q = $("q"); if (q) q.value = "";
    ["onlyProm", "onlyHigh", "onlyFirst", "sealQ70", "mainIn", "earlyThick"].forEach(function (id) {
      var b = $(id); if (b) b.classList.remove("on");
    });
    ["sealFlt", "intentFlt"].forEach(function (id) { var s = $(id); if (s) s.value = ""; });
    if (U.deps.renderAll) U.deps.renderAll();
  }

  /* ---------------- 排序下拉：选项由 COLS 生成（不另抄字段表） ---------------- */
  function fillSort(kind) {
    var sel = $("sort" + (kind === "zb" ? "Zb" : "Zt"));
    if (!sel || !U.deps) return;
    var base = (U.deps.baseCols || {})[kind] || [];
    if (!base.length || sel.getAttribute("data-filled") === "1") return;
    sel.innerHTML = base.map(function (c) { return "<option value='" + esc(c.k) + "'>" + esc(c.t) + "</option>"; }).join("");
    sel.setAttribute("data-filled", "1");
    sel.addEventListener("change", function () {
      var S = U.deps.state, st = S.sort[kind], k = this.value;
      if (!k) return;
      st.d = (st.k === k) ? -st.d : -1;
      st.k = k;
      if (U.deps.renderAll) U.deps.renderAll();
    });
  }
  function syncSort(kind) {
    var sel = $("sort" + (kind === "zb" ? "Zb" : "Zt")), S = U.deps && U.deps.state;
    if (sel && S && S.sort[kind]) sel.value = S.sort[kind].k;
  }

  /* ---------------- 列管理（弹层 = LhbDetail.wireCols + 本页的密度预设行） ---------------- */
  function mountCols(kind) {
    var L = window.LhbDetail;
    var btn = $("btnCols" + (kind === "zb" ? "Zb" : "Zt")), pop = $("colPop" + (kind === "zb" ? "Zb" : "Zt"));
    var base = (U.deps.baseCols || {})[kind];
    if (!L || !btn || !pop || !base) return;
    function refresh() {
      var tbl = $(kind === "zb" ? "zbTbl" : "ztTbl");
      if (tbl) L.applyColVis(tbl, L.orderCols(base, U.order[kind]), U.hide[kind]);
      syncChecks();
    }
    function syncChecks() {
      Array.prototype.forEach.call(pop.querySelectorAll("input[data-k]"), function (x) {
        var k = x.getAttribute("data-k"); x.checked = !U.hide[kind][k];
      });
    }
    L.wireCols(btn, pop, base, U.hide[kind], function () { saveCols(kind); refresh(); }, function () {
      U.order[kind] = base.map(function (c) { return c.k; }); U.width[kind] = {};
      saveCols(kind); saveLayout(kind);
      if (U.deps.renderAll) U.deps.renderAll();
    });
    /* wireCols 里的重置按钮 id 是固定的 `colReset`：两张表同页会撞 id ⇒ 就地改成本表专有 id */
    var rst = pop.querySelector("#colReset"); if (rst) rst.id = "colReset" + (kind === "zb" ? "Zb" : "Zt");
    /* 密度预设行（追加在复选框之后；只改 `hide`，再同步勾选状态） */
    var pre = document.createElement("div");
    pre.className = "colpreset";
    pre.innerHTML = "<span>密度</span>" + Object.keys(DENSITY[kind]).map(function (n) {
      return "<button type='button' class='btn sm' data-d='" + esc(n) + "'>" + esc(n) + "</button>";
    }).join("");
    pop.appendChild(pre);
    pre.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-d]") : null;
      if (!b) return;
      var dn = b.getAttribute("data-d");
      U.hide[kind] = densityHide(kind, dn, base.map(function (c) { return c.k; }));
      U.dense[kind] = dn === "精简";
      saveCols(kind); saveLayout(kind); syncDense(kind); syncChecks();
      var tbl = $(kind === "zb" ? "zbTbl" : "ztTbl");
      if (tbl) L.applyColVis(tbl, L.orderCols(base, U.order[kind]), U.hide[kind]);
    });
  }

  /* ---------------- 行下钻：复用 lhb_detail 的抽屉 ---------------- */
  function bindRowClick(tbl, kind) {
    var L = window.LhbDetail, S = U.deps && U.deps.state;
    if (!L || !L.bindRows || !tbl) return;
    L.bindRows(tbl, function (code) { openRow(kind, code); });
  }
  function openRow(kind, code) {
    var L = window.LhbDetail, S = U.deps && U.deps.state, d = S && S.data;
    if (!L || !d) return;
    var pool = kind === "zb" ? (d.zb && d.zb.rows) : (d.zt && d.zt.rows);
    var r = (pool || []).filter(function (x) { return x.code === code; })[0];
    if (!r) return;
    /* 抽屉要的是「行情 + 龙虎榜 + 涨停」三块字段：涨停行的价叫 price、流通市值叫 qFloatCap，
     * 这里做一层**只读**适配（不改原对象，避免回写渲染态）。 */
    var row = Object.assign({}, r, { close: r.close != null ? r.close : r.price, floatCap: r.floatCap != null ? r.floatCap : r.qFloatCap });
    /* ★ 2026-11-29：涨停池行**没有**龙虎榜字段（net/buy/sell/orgNet/reasons）⇒ 同日上榜时把榜单行交给抽屉，
     *   否则抽屉只能画 5 个「—」（实测 2026-11-27：18/417 只同日上榜，这 18 只全被画成占位）。 */
    var lhbRow = (S.cross && S.cross.sameDay && S.cross.lhb) ? (S.cross.lhb[code] || null) : null;
    L.open(row, {
      zt: kind === "zt" ? r : null,
      zb: kind === "zb" ? r : null,
      sameDay: !!(S.cross && S.cross.sameDay),
      sealType: kind === "zt" && U.deps.sealType ? U.deps.sealType(r) : null,
      leader: U.deps.leadOf ? U.deps.leadOf(code) : null,
      prob: kind === "zt" ? (r.prob || null) : null,
      chains: U.deps.chainsOf ? U.deps.chainsOf(code) : [],
      /* 席位只在**同日上榜**时取；不同日传空 ⇒ 抽屉显示「缺少榜单日」，不拿昨天的榜单标今天 */
      day: S.cross && S.cross.sameDay ? ((d.lhb && d.lhb.day) || "") : "",
      lhb: lhbRow,
      lhbNote: lhbRow ? "" : ((S.cross && S.cross.sameDay) ? "今日未上榜（不在同日龙虎榜）。" : ((d.lhb && d.lhb.day) ? "榜单日 " + L.dashDay(d.lhb.day) + " 与数据日不同（滞后），不做交叉标记。" : "当日龙虎榜未发布或取不到。")),   /* 三态说清，不画「—」也不拿旧榜凑数 */
      ind: r.ind
    });
    if (lhbRow && window.LhbOps) window.LhbOps.onDrawer(lhbRow);   /* hist.byCode 只覆盖今日在榜股 ⇒ 未上榜时不调，免得说不准的话 */
  }

  /* ---------------- 状态回流：筛掉几只 / 空表原因 ---------------- */
  function updateInfo(kind, shown) {
    var S = U.deps && U.deps.state, d = S && S.data;
    var el = $((kind === "zb" ? "zb" : "zt") + "FilterInfo");
    if (!el || !d) return;
    var total = (((d[kind] || {}).rows) || []).length;
    var acts = activeFilters();
    el.textContent = total ? ("全池 " + total + " 只" + (acts.length ? " · 已筛 " + acts.length + " 个条件（" + acts.join(" / ") + "）· 筛掉 " + Math.max(0, total - shown) + " 只" : "")) : "";
    var clr = $((kind === "zb" ? "zb" : "zt") + "Clear");
    if (clr) clr.hidden = !acts.length;
  }
  function updateEmpty(tbl, kind, shown) {
    if (shown > 0) return;
    var td = tbl.querySelector("tbody td.empty");
    var S = U.deps && U.deps.state, d = S && S.data;
    if (!td || !d) return;
    td.textContent = emptyReason(kind, (((d[kind] || {}).rows) || []).length, shown, activeFilters().length);
  }

  /* ---------------- afterRender：lhb_app 每次画完表就调一次 ---------------- */
  function afterRender(tbl, kind, cols, rows) {
    if (!U.mounted || !window.LhbDetail || (kind !== "zt" && kind !== "zb")) return;
    window.LhbDetail.applyColVis(tbl, cols, U.hide[kind]);
    window.LhbDetail.wireColLayout(tbl, cols, U.order[kind], U.width[kind], function (rerender) {
      saveLayout(kind);
      if (rerender && U.deps.renderAll) U.deps.renderAll();
    });
    bindRowClick(tbl, kind);
    syncDense(kind);
    syncSort(kind);
    updateInfo(kind, (rows || []).length);
    updateEmpty(tbl, kind, (rows || []).length);
  }

  /* ---------------- mount：把本页控件接上（lhb_app 的 bind 末尾调一次） ---------------- */
  function mount(deps) {
    if (U.mounted) return;
    U.deps = deps || {};
    U.kind.forEach(function (kind) {
      loadAll(kind);
      fillSort(kind);
      mountCols(kind);
      var cp = $("btnCopy" + (kind === "zb" ? "Zb" : "Zt")), cs = $("btnCsv" + (kind === "zb" ? "Zb" : "Zt"));
      if (cp) cp.addEventListener("click", function () {
        var rows = tableRows($(kind === "zb" ? "zbTbl" : "ztTbl"));
        if (rows.length < 2) return;
        copyText(toTsv(rows)).then(function (ok) {
          cp.textContent = ok ? "✓ 已复制" : "✗ 复制失败";
          setTimeout(function () { cp.textContent = "⧉ 复制"; }, 1400);
        });
      });
      if (cs) cs.addEventListener("click", function () {
        var rows = tableRows($(kind === "zb" ? "zbTbl" : "ztTbl"));
        if (rows.length < 2) return;
        download("limitup-" + kind + "-" + stamp() + ".csv", csvWithBom(rows));
      });
      var clr = $(kind + "Clear");
      if (clr) clr.addEventListener("click", clearFilters);
    });
    var la = $("ladderAll");
    if (la) la.addEventListener("click", function () {
      U.expanded = !U.expanded;
      U.cap = U.expanded ? 9999 : 20;
      la.textContent = U.expanded ? "收起（每档 20 只）" : "展开全部";
      if (U.deps.renderAll) U.deps.renderAll();
    });
    U.mounted = true;
  }

  window.LimitupUI = {
    use: function (kind) { return kind === "zt" || kind === "zb"; },
    cols: function (kind, base) {
      var L = window.LhbDetail;
      return L ? L.orderCols(base, U.order[kind] || []) : base;
    },
    afterRender: afterRender,
    mount: mount,
    ladderCap: function () { return U.cap; },
    /* 纯函数出口（test/test_limitup_ui.js 在 vm 里直接调，不需要真实 DOM/网络） */
    pure: { csvCell: csvCell, toCsv: toCsv, csvWithBom: csvWithBom, toTsv: toTsv, densityHide: densityHide, emptyReason: emptyReason, cellText: cellText, tableRows: tableRows },
    _state: U
  };
})();
