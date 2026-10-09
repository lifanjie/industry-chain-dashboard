/* =============================================================================
 * sort_registry.js — 工具栏「排序」的**唯一真相源**（2026-09-26）
 *
 * 为什么需要它：同一套排序键曾**散在 5 处**，而且已经漂了 ——
 *   · 桌面 `storage_dashboard.html` 的 `<select>`（67 项）
 *   · 手机 `mobile.html` 的 `<select>`（61 项，少 riskD/peD/amtA/rsiA/cyqkD/cyqtw5D）
 *   · `render_table.js` 的 `NUM` 排序键表 + 排序高亮 `key` 表
 *   · `dashboard_app.js` 的表头点击 `base` 表（`cyqk`/`cyqtw5` 点不到）
 *   · `mobile_app.js` 的 `SORT_KEY` 表（另一套字段名）
 *   ⇒ 加一个排序字段要改 5 处，漏一处就静默失效（本项目踩过两次：
 *     "键存在但行对象没有该字段 → 排序恒为 undefined"，以及手机端 7 项点了没反应）。
 *   现在只声明一次：**两端下拉、表头点击、高亮、比较器**全部由这张表生成。
 *
 * 用法（两端一致）：
 *   SortReg.fillSelect(document.getElementById("sortSel"));
 *   const rows = SortReg.sortRows(built, state.sort, { platform: "desk", segOrder: curPreset().segOrder });
 *   const col  = SortReg.columnOf(state.sort);        // 表头高亮
 *   const base = SortReg.baseOfColumn(th.dataset.k);  // 点表头排序
 *   const canToggle = SortReg.directionsOf(base).length > 1;   // 单方向键不许翻
 *
 * ⚠ 语义与改造前**逐字等价**：`null` 一律排末尾（两个方向都是）、`@seg` 按板块顺序、`@risk` 按
 *   质量评分降序（无评级当 −999）、`@trend` 按三分类 rank、其余按下标数值 D 降 A 升。
 *   同值行的先后仍取决于输入顺序（`Array.sort` 稳定）——**没有**加次级键，别顺手改。
 * ==========================================================================*/
(function () {
  "use strict";
  /* 每项：base 排序键前缀 · g 下拉分组 · col 桌面表头列（null = 没有独立列，表头点不到）·
   *   f 桌面行字段（`@seg` / `@risk` 是两种特殊语义）· mob 手机行字段（与桌面不同才写）·
   *   m 各方向的**下拉文案**（键 "" = 无方向；D 降序、A 升序；**书写顺序即下拉顺序**，与改造前一致）。 */
  const REG = [
    { base: "seg", g: "基础", col: "name", f: "@seg", m: { "": "按板块顺序" } },
    { base: "chg", g: "行情", col: "chg", f: "chg", m: { D: "涨幅 ↓", A: "涨幅 ↑" } },
    { base: "flow", g: "资金", col: "mainFlow", f: "mainFlow", mob: "flow", m: { D: "主力净流入 ↓", A: "主力净流入 ↑" } },
    { base: "ytd", g: "行情", col: "ytd", f: "ytd", m: { D: "年初至今 ↓", A: "年初至今 ↑" } },
    { base: "risk", g: "质量", col: null, f: "@risk", m: { D: "质量(风险优先) ↓" } },
    { base: "pe", g: "行情", col: "pe", f: "pe", m: { A: "市盈率 ↑ (低优先)", D: "市盈率 ↓" } },
    { base: "amt", g: "资金", col: "amount", f: "amount", mob: "amt", m: { D: "成交额 ↓", A: "成交额 ↑" } },
    { base: "chg5", g: "技术", col: "chg5", f: "chg5", m: { D: "5日涨幅 ↓", A: "5日涨幅 ↑" } },
    { base: "chg20", g: "技术", col: "chg20", f: "chg20", m: { D: "20日涨幅 ↓", A: "20日涨幅 ↑" } },
    { base: "chg60", g: "技术", col: "chg60", f: "chg60", m: { D: "60日涨幅 ↓", A: "60日涨幅 ↑" } },
    { base: "rsi", g: "技术", col: "rsi", f: "rsi", m: { D: "RSI ↓", A: "RSI ↑" } },
    { base: "trend", g: "技术", col: "trend", f: "trendRank", m: { D: "趋势：多头优先", A: "趋势：空头优先" } },
    { base: "char", g: "技术", col: "character", f: "charMain", m: { D: "股性 ↓（高弹性优先）", A: "股性 ↑（低弹性优先）" } },
    { base: "vol", g: "技术", col: "volRatio", f: "volRatio", m: { D: "量比 ↓", A: "量比 ↑" } },
    { base: "luyear", g: "技术", col: "luYear", f: "luYear", m: { D: "近一年涨停次数 ↓", A: "近一年涨停次数 ↑" } },
    /* ★ 2026-10-08（用户点名）：**个人选股习惯**的复合排序 = 量比 + 股性 + 近一年涨停次数。
     *   三项各自都是描述性读数（③量比与股性在最近一年实测 IC 为负，见 picks_cfg 注释），这里**不是**
     *   把它包装成"已验证因子"，而是"按我自己的习惯先看哪几只"的排布 ⇒ 合成口径如实写在文案里。
     *   合成 = **三项各自名次的百分位等权相加**（缺项按 0 计）；与其它键不同，它**没有** null 排末尾那种
     *   忽上忽下的观感 —— 那正是复合键要避免的。合成分写回行上的 `pickScore`，主表「量比」列的
     *   tooltip 会把三个分项与名次一起报出来（用户要看得到数，而不是只看到结果）。 */
    { base: "pickq", g: "技术", col: "volRatio", f: "pickScore", m: { D: "个人习惯：量比+股性+近一年涨停 ↓" } },
    { base: "cyq", g: "筹码", col: "cyq", f: "cyqW", m: { D: "获利盘 ↓", A: "获利盘 ↑" } },
    { base: "cyqk", g: "筹码", col: "cyq", f: "cyqK", m: { A: "筹码集中度 ↑（最集中优先）", D: "筹码集中度 ↓（最分散优先）" } },
    { base: "cyqtw5", g: "筹码", col: "cyq", f: "cyqTW5", m: { D: "获利盘5日变化 ↓" } },
    /* ★ 2026-10-05：形态有独立列了（此前只有下拉项、表头点不到）⇒ 表头点击与下拉都由这一条生成。
     *   `cyqShapeR` 是峰形序（多=2/双=1/单=0）：排序按"峰最多优先"，同序内由 sortRows 的稳定序决定。 */
    { base: "cyqshape", g: "筹码", col: "cyqShape", f: "cyqShapeR", m: { D: "筹码形态：峰多优先（多峰→双峰→单峰）", A: "筹码形态：峰少优先（单峰→双峰→多峰）" } },
    { base: "price", g: "行情", col: "price", f: "price", m: { D: "现价 ↓", A: "现价 ↑" } },
    { base: "chgAmt", g: "行情", col: "chgAmt", f: "chgAmt", m: { D: "涨跌额 ↓", A: "涨跌额 ↑" } },
    { base: "open", g: "行情", col: "open", f: "open", m: { D: "今开 ↓", A: "今开 ↑" } },
    { base: "high", g: "行情", col: "high", f: "high", m: { D: "最高 ↓", A: "最高 ↑" } },
    { base: "low", g: "行情", col: "low", f: "low", m: { D: "最低 ↓", A: "最低 ↑" } },
    { base: "turnover", g: "行情", col: "turnover", f: "turnover", m: { D: "换手率 ↓", A: "换手率 ↑" } },
    { base: "mainPct", g: "资金", col: "mainPct", f: "mainPct", m: { D: "主力占比 ↓", A: "主力占比 ↑" } },
    { base: "spark", g: "技术", col: "spark", f: "chg30", m: { D: "近30日涨幅 ↓", A: "近30日涨幅 ↑" } },
    { base: "mcap", g: "行情", col: "mcap", f: "mcap", m: { D: "总市值 ↓", A: "总市值 ↑" } },
    { base: "r25", g: "财务", col: "r25", f: "r25", m: { D: "2025营收 ↓", A: "2025营收 ↑" } },
    { base: "n25", g: "财务", col: "n25", f: "n25", m: { D: "2025净利 ↓", A: "2025净利 ↑" } },
    { base: "nq1", g: "财务", col: "nq1", f: "nq1", m: { D: "26Q1净利 ↓", A: "26Q1净利 ↑" } },
    { base: "yq1", g: "财务", col: "yq1", f: "yq1", m: { D: "26Q1同比 ↓", A: "26Q1同比 ↑" } },
    { base: "h1", g: "财务", col: "h1", f: "h1", m: { D: "26H1净利 ↓", A: "26H1净利 ↑" } },
    { base: "h1yoy", g: "财务", col: "h1yoy", f: "h1yoy", m: { D: "26H1同比 ↓", A: "26H1同比 ↑" } },
    { base: "q2", g: "财务", col: "q2", f: "q2", m: { D: "26Q2净利 ↓", A: "26Q2净利 ↑" } },
    { base: "gm", g: "财务", col: "gm", f: "gm", m: { D: "毛利率 ↓", A: "毛利率 ↑" } },
    { base: "roe", g: "财务", col: "roe", f: "roe", m: { D: "ROE ↓", A: "ROE ↑" } },
    { base: "quality", g: "质量", col: "quality", f: "gradeScore", m: { D: "质量评分 ↓", A: "质量评分 ↑" } }
  ];

  const byBase = {};
  REG.forEach(e => { byBase[e.base] = e; });
  /* 同列多键时取**第一个**（`cyq` 列 → 获利盘；集中度/5日变化没有独立列，只能从下拉选） */
  const byCol = {};
  REG.forEach(e => { if (e.col && !byCol[e.col]) byCol[e.col] = e.base; });

  function baseOf(key) { return String(key || "seg").replace(/[DA]$/, "") || "seg"; }
  function dirOf(key) { const k = String(key || ""); return /A$/.test(k) ? "A" : (/D$/.test(k) ? "D" : ""); }
  function entry(key) { return byBase[baseOf(key)] || byBase.seg; }
  function label(key) { const e = entry(key); const d = dirOf(key); return (e.m && e.m[d]) || e.m[""] || e.base; }
  function columnOf(key) { return entry(key).col || null; }
  function baseOfColumn(col) { return byCol[String(col)] || "seg"; }
  function directionsOf(base) { const e = byBase[String(base)]; return e ? Object.keys(e.m).filter(d => d !== "") : []; }
  function fieldOf(base, platform) { const e = byBase[String(base)]; if (!e) return null; return (platform === "mob" && e.mob) ? e.mob : e.f; }

  /* 下拉项：顺序 = REG 顺序、方向顺序 = m 的书写顺序（与改造前的 67 项逐项一致 —— 有断言钉住） */
  function options() {
    const out = [];
    REG.forEach(e => Object.keys(e.m).forEach(d => out.push({ v: e.base + d, l: e.m[d], g: e.g })));
    return out;
  }
  /* 一次性填好 <select>（用 optgroup 分组；顺手补 aria-label —— 67 项平铺对读屏不友好） */
  function fillSelect(sel, aria) {
    if (!sel) return sel;
    let html = "", cur = null;
    options().forEach(o => {
      if (o.g !== cur) { if (cur !== null) html += "</optgroup>"; html += '<optgroup label="' + o.g + '">'; cur = o.g; }
      html += '<option value="' + o.v + '">' + o.l + "</option>";
    });
    if (cur !== null) html += "</optgroup>";
    sel.innerHTML = html;
    try { sel.setAttribute("aria-label", aria || ("排序方式（" + options().length + " 项）")); } catch (e) { /* 老浏览器忽略 */ }
    return sel;
  }
  /* 排序实现（两端共用，语义与改造前逐字等价；`opts.segOrder` 由调用方给） */
  function sortRows(rows, key, opts) {
    const o = opts || {};
    const k = String(key || "seg");
    const e = entry(k);
    const f = fieldOf(e.base, o.platform);
    const at = r => (r && r.st != null) ? r.st : (r || {});
    if (e.base === "seg" || !f) {
      const order = o.segOrder || [];
      rows.sort((a, b) => order.indexOf(at(a).seg) - order.indexOf(at(b).seg) || String(at(a).code).localeCompare(String(at(b).code)));
      return rows;
    }
    if (f === "@risk") {
      /* 质量评分降序；无评级当 −999（与旧的 riskScore(code) 同值 —— 那正是行上的 gradeScore） */
      const sc = r => (r && r.gradeScore != null) ? r.gradeScore : -999;
      rows.sort((a, b) => (sc(b) - sc(a)) || String(at(a).name || "").localeCompare(String(at(b).name || "")));
      return rows;
    }
    const desc = (/A$/.test(k) ? 1 : -1);
    if (e.base === "pickq") {
      /* 复合键：**排名百分位等权相加**（不是把三个量纲不同的数直接相加 —— 量比 1~10、股性 0~100、
       * 涨停次数 0~40，直接相加等于只有股性在起作用）。缺项按 0 计，缺失行自然沉底；
       * 同分行的先后仍交给 `Array.sort` 的稳定序（与其它键同一约定，不加次级键）。 */
      const cols = ["volRatio", "charMain", "luYear"];
      const rank = {};
      cols.forEach(c => {
        const seen = rows.filter(r => r && r[c] != null).sort((x, y) => x[c] - y[c]);
        rank[c] = {};
        /* ★ 2026-10-09：**只有一项**时百分位取 **0.5（中位）**，不是 1（=100 分）。
         *   原写法 `seen.length > 1 ? i/(len-1) : 1` 把"全场唯一一个有该数据的票"当成**该项满分** ——
         *   实测：只是"近一年涨停 1 次"的独苗拿到 100 分（与 40 次的满分等价），
         *   而"三项齐全但涨停 0 次"的票在该项拿 0 分 ⇒ 同一列的 **1 次与 40 次不可分**。
         *   取中位还让"三项齐全"与"只测到一项"两种行的分数**量程相同**（都落在 [0, 100]），
         *   比较才有意义；缺项仍按 0 ⇒ "缺失行沉底"的原意不变（中位 50 − 两项缺 0 = 50 > 0）。 */
        seen.forEach((r, i) => { rank[c][r.st.code] = seen.length > 1 ? i / (seen.length - 1) : 0.5; });
      });
      const sc = r => cols.reduce((a, c) => a + (r && r[c] != null ? rank[c][r.st.code] || 0 : 0), 0) / cols.length * 100;
      rows.forEach(r => { r.pickScore = sc(r); });
      rows.sort((a, b) => desc * (sc(a) - sc(b)));
      return rows;
    }
    rows.sort((a, b) => {
      const A = a ? a[f] : null, B = b ? b[f] : null;
      if (A == null && B == null) return 0;
      if (A == null) return 1;
      if (B == null) return -1;
      return desc * (A - B);
    });
    return rows;
  }

  /* 行序是否按板块**连续分组** —— 决定"要不要画分组标题行"（桌面的 `tr.seg` / 手机的 seg 项）。
   *
   * 为什么需要这个判断（2026-09-26 查清的真缺陷）：
   *   `sortRows` 对**指标键**（涨幅/资金/股性…）是**全局排序** —— 涨幅榜就是全表涨幅序，板块必然互相穿插；
   *   而两个渲染器都是"相邻板块名不同就发一条标题行"。于是按涨幅排序时，一个板块会被发**多次**
   *   （实测 7 个板块 → 20 条标题行），更糟的是**差量渲染按 `data-seg` 建索引**（同名后者覆盖前者）：
   *   更新写进最后一条、用户看到的是第一条 ⇒ 分组聚合值（平均涨幅/涨跌家数）停在旧值。
   *
   * 约定：只有"每个板块名只出现在一段连续区间"时才画标题行；否则整表按**平铺**渲染
   *   （各板块的聚合值仍在上方的「板块芯片」里，信息不丢）。
   *   ⚠ 若以后想让指标排序也保留分组，正确做法是改 `sortRows` 成"组内排序"（先按 segOrder、再按指标），
   *     而不是让标题行重复出现。 */
  function rowsGrouped(rows, opts) {
    const at = r => (r && r.st != null) ? r.st : (r || {});
    const seen = Object.create(null);
    let last = null;
    const list = rows || [];
    for (let i = 0; i < list.length; i++) {
      const s = String(at(list[i]).seg);
      if (s === last) continue;
      if (seen[s]) return false;
      seen[s] = 1; last = s;
    }
    return true;
  }

  const api = { REG: REG, baseOf: baseOf, dirOf: dirOf, entryOf: entry, labelOf: label,
    columnOf: columnOf, baseOfColumn: baseOfColumn, directionsOf: directionsOf, fieldOf: fieldOf,
    options: options, fillSelect: fillSelect, sortRows: sortRows, rowsGrouped: rowsGrouped, count: options().length };
  if (typeof window !== "undefined") window.SortReg = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
