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
 * 口径与校验**不在这里重写**：
 *   · 列的合法性/顺序/宽度一律走 `LhbDetail.normCols / normOrder / normWidths / orderCols`（唯一实现）；
 *   · 封板类型、概率、抽屉内容全由 `LhbDetail` 与服务端下传决定；
 *   · 本文件不发请求、不 eval、不写内联 on*（CSP 已强制）。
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
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }

  var U = {
    deps: null, mounted: false,
    hide: { zt: {}, zb: {} }, order: { zt: [], zb: {} }, width: { zt: {}, zb: {} },
    cap: 20, expanded: false, kind: ["zt", "zb"]
  };
  var K = function (kind) { return kind === "zb" ? "zb" : "zt"; };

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
    } catch (e) { U.order[kind] = []; U.width[kind] = {}; }
  }
  function saveCols(kind) {
    try { LS.setItem(keyCols(kind), JSON.stringify(Object.keys(U.hide[kind]).filter(function (k) { return k !== "name"; }))); } catch (e) { /* 隐私模式 */ }
  }
  function saveLayout(kind) {
    try { LS.setItem(keyLayout(kind), JSON.stringify({ order: U.order[kind] || [], widths: U.width[kind] || {} })); } catch (e) { /* 隐私模式 */ }
  }

  /* ---------------- 密度预设（只给「看多少列」，不预设隐藏任何信息） ----------------
   * 三档都是**列的显隐**，不是三份渲染逻辑：改档 = 调 `hide`。 */
  var DENSITY = {
    zt: {
      "精简": ["code", "name", "lbc", "fund", "seal", "prob", "firstSeal", "breakCnt", "sealQ"],
      "标准": ["code", "name", "ind", "chain", "lbc", "pct", "fund", "seal", "prob", "amount", "turnover", "firstSeal", "breakCnt", "sealQ"],
      "全字段": null
    },
    zb: {
      "精简": ["code", "name", "pct", "toLimit", "breakCnt", "amount"],
      "标准": ["code", "name", "ind", "chain", "pct", "toLimit", "breakCnt", "amount", "turnover", "firstSeal"],
      "全字段": null
    }
  };

  /* ---------------- 纯函数（可离线单测：不碰 DOM / 网络） ---------------- */
  /** CSV 单元格：含逗号 / 引号 / 换行才加引号，引号翻倍。 */
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /** 二维数组 → CSV 文本（**无 BOM**；BOM 在下载时加，见 `csvWithBom`）。 */
  function toCsv(rows) { return (rows || []).map(function (r) { return (r || []).map(csvCell).join(","); }).join("\r\n"); }
  function csvWithBom(rows) { return "\ufeff" + toCsv(rows); }
  /** 二维数组 → TSV（把单元格里的制表/换行压成空格，否则粘到表格里会串行）。 */
  function toTsv(rows) {
    return (rows || []).map(function (r) {
      return (r || []).map(function (v) { return String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ").trim(); }).join("\t");
    }).join("\n");
  }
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

  /* ---------------- DOM 取数：把**当前视图**读成二维数组（导出/复制共用） ---------------- */
  /** 单元格文本：先摘掉徽章（`.tag`）——名称列 6–7 枚徽章会让导出变成"日出东方👑换手板💰1.83亿…"。 */
  function cellText(td) {
    if (!td) return "";
    var c = td.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll(".tag"), function (t) { if (t.parentNode) t.parentNode.removeChild(t); });
    /* 名称格里「涨停原因」是块级：直接 textContent 会与名称粘成「日出东方“东方系”+光伏」⇒ 补一个空格 */
    Array.prototype.forEach.call(c.querySelectorAll(".rsn"), function (n) { n.textContent = " " + (n.textContent || ""); });
    return String(c.textContent || "").replace(/\s+/g, " ").trim();
  }
  function visibleIdx(tbl) {
    var ths = tbl.querySelectorAll("thead th"), out = [];
    Array.prototype.forEach.call(ths, function (th, i) { if (th.style.display !== "none") out.push(i); });
    return out;
  }
  function tableRows(tbl) {
    if (!tbl) return [];
    var idx = visibleIdx(tbl), ths = tbl.querySelectorAll("thead th"), rows = [];
    /* 表头会带排序箭头（▼▲）与拖序手柄（⋮）⇒ 导出前摘掉，别让 CSV 表头变成「板数▼⋮」 */
    rows.push(idx.map(function (i) { return String(ths[i].textContent || "").replace(/[▼▲⋮]/g, "").trim(); }));
    Array.prototype.forEach.call(tbl.querySelectorAll("tbody tr"), function (tr) {
      var tds = tr.querySelectorAll("td");
      if (tds.length === 1 && tds[0].classList.contains("empty")) return;   /* 空态行不进导出 */
      rows.push(idx.map(function (i) { return cellText(tds[i]); }));
    });
    return rows;
  }
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
  }
  function download(name, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || "text/csv;charset=utf-8" });
      var a = document.createElement("a"), url = URL.createObjectURL(blob);
      a.href = url; a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 0);
      return true;
    } catch (e) { return false; }
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var t = document.createElement("textarea");
      t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(t);
      return !!ok;
    } catch (e) { return false; }
  }

  /* ---------------- 生效的筛选（只用于「筛掉几只」的口径与清空） ---------------- */
  function activeFilters() {
    var S = U.deps && U.deps.state;
    if (!S) return [];
    var out = [];
    if (S.q) out.push("搜索「" + S.q + "」");
    if (S.onlyProm) out.push("仅晋级");
    if (S.onlyHigh) out.push("2 板以上");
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
    S.q = ""; S.page = 1; S.onlyProm = false; S.onlyHigh = false; S.sealQ70 = false;
    S.mainIn = false; S.earlyThick = false; S.sealFlt = ""; S.intentFlt = ""; S.concept = null;
    var q = $("q"); if (q) q.value = "";
    ["onlyProm", "onlyHigh", "sealQ70", "mainIn", "earlyThick"].forEach(function (id) {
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
      U.hide[kind] = densityHide(kind, b.getAttribute("data-d"), base.map(function (c) { return c.k; }));
      saveCols(kind); syncChecks();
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
      ind: r.ind
    });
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
