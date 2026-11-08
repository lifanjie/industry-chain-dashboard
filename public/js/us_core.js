/* 隔夜美股 /us — 排序与格式化的**唯一定义**（2026-11-09）
 *
 * 为什么单独一份：
 *   ① 排序键要同时服务「A股产业链」与「美股行业」两个视图，以及表头点击；
 *      定义散在页面里迟早两端漂移（本项目其它页已有 sort_registry 的先例）。
 *   ② 市值/涨跌幅/负零的格式只许一处 —— 曾出现 -0.001 印成 "-0.00%"（负零）。
 * 禁止在 us_app.js / us_chains.js 里再抄一份 REG/SORTS。
 */
(function () {
  "use strict";

  /* v = 下拉值；kind = 取值字段；dir = 1 升序 / -1 降序。null 一律沉底，与方向无关。 */
  var SORTS = [
    /* ★ pct：跌优先 = 升序（-2% 在 +1% 前）；涨优先 = 降序。别把 dir 写反 ——
     *   旧页面自己写的是 `pct-` 升序、`pct+` 降序，这里与它同一口径。 */
    { v: "pct-", l: "涨跌幅（跌优先）", kind: "pct", dir: 1 },
    { v: "pct+", l: "涨跌幅（涨优先）", kind: "pct", dir: -1 },
    { v: "mcap-", l: "市值（大优先）", kind: "mcap", dir: -1 },
    { v: "mcap+", l: "市值（小优先）", kind: "mcap", dir: 1 },
    { v: "links-", l: "A股映射（多优先）", kind: "links", dir: -1 },
    { v: "strength-", l: "强关联（多优先）", kind: "strength", dir: -1 },
    { v: "name", l: "名称", kind: "name", dir: 1 }
  ];
  var BY = {};
  SORTS.forEach(function (s) { BY[s.v] = s; });
  function spec(key) { return BY[key] || BY["pct-"]; }

  function num(v) { return (v == null || !isFinite(v)) ? null : Number(v); }
  function raw(x, kind) {
    if (!x) return null;
    if (kind === "pct") return num(x.pct);
    if (kind === "mcap") return num(x.mcap);
    if (kind === "links") return x.linksN == null ? 0 : x.linksN;
    if (kind === "strength") return x.strength1N == null ? 0 : x.strength1N;
    return String(x.l || x.name || x.key || "");
  }
  /* 升/降序都由 dir 决定，null **永远**在最后（否则选“市值小优先”时缺数据的 ETF 会顶到最前）。 */
  function cmp(a, b, key) {
    var s = spec(key), va = raw(a, s.kind), vb = raw(b, s.kind);
    var an = (va == null || va === ""), bn = (vb == null || vb === "");
    if (an && bn) return 0;
    if (an) return 1;
    if (bn) return -1;
    if (s.kind === "name") { var c = String(va).localeCompare(String(vb), "zh-CN"); return c * s.dir; }
    return (va - vb) * s.dir;
  }
  function stableSort(list, key) {
    var a = (list || []).slice();
    var idx = new Map(); a.forEach(function (x, i) { idx.set(x, i); });
    a.sort(function (x, y) { return cmp(x, y, key) || (idx.get(x) - idx.get(y)); });
    return a;
  }
  function sortItems(items, key) { return stableSort(items, key); }

  /* 组/链行：pct=均值；mcap=组内总市值；links=美股锚数；strength=强关联 A 股数。 */
  function groupVal(g, kind) {
    if (kind === "pct") return num(g.avg);
    if (kind === "mcap") return num(g.mcapSum);
    /* 链行用 n（美股锚数）；行业组用 linksN（组内映射条数）—— 两者都叫“A股映射（多优先）”。 */
    if (kind === "links") return g.linksN != null ? g.linksN : (g.n == null ? 0 : g.n);
    if (kind === "strength") return g.aStrength1 != null ? g.aStrength1 : (g.strength1N || 0);
    return String(g.l || g.key || "");
  }
  function sortGroups(groups, key) {
    var s = spec(key), a = (groups || []).slice();
    var idx = new Map(); a.forEach(function (x, i) { idx.set(x, i); });
    a.sort(function (x, y) {
      var vx = groupVal(x, s.kind), vy = groupVal(y, s.kind);
      var xn = (vx == null || vx === ""), yn = (vy == null || vy === "");
      if (xn && yn) return idx.get(x) - idx.get(y);
      if (xn) return 1;
      if (yn) return -1;
      var c = s.kind === "name" ? String(vx).localeCompare(String(vy), "zh-CN") : (vx - vy);
      return c * s.dir || (idx.get(x) - idx.get(y));
    });
    return a;
  }

  /* 表头点击：同一 kind 在 +/- 之间翻转；换列则用该列默认方向（涨跌幅/市值默认降序）。 */
  function nextSortKey(key) {
    var s = spec(key);
    if (s.kind !== "pct" && s.kind !== "mcap") return s.v;
    /* 按**当前键的后缀**翻转，不按 dir —— pct-/mcap- 的 dir 不同（一个是升、一个是降）。 */
    return String(key).slice(-1) === "-" ? s.kind + "+" : s.kind + "-";
  }

  function fmtCap(v) {
    if (v == null || !isFinite(v)) return "—";
    if (v >= 10000) return (v / 10000).toFixed(2) + "万亿";
    if (v >= 100) return Math.round(v).toLocaleString("zh-CN") + "亿";
    return Number(v).toFixed(1) + "亿";
  }
  function fmtPct(v) {
    if (v == null || !isFinite(v)) return "—";
    var x = Math.abs(v) < 0.005 ? 0 : v;
    return (x > 0 ? "+" : "") + x.toFixed(2) + "%";
  }
  function cls(v) { return v > 0 ? "up" : (v < 0 ? "down" : "flat"); }

  function fillSort(sel) {
    if (!sel) return;
    var cur = sel.value;
    sel.innerHTML = SORTS.map(function (s) {
      return "<option value='" + s.v + "'>" + s.l + "</option>";
    }).join("");
    sel.value = BY[cur] ? cur : "pct-";
  }

  window.US_CORE = { SORTS: SORTS, spec: spec, cmp: cmp, sortItems: sortItems, sortGroups: sortGroups,
    nextSortKey: nextSortKey, fmtCap: fmtCap, fmtPct: fmtPct, cls: cls, fillSort: fillSort };
})();
