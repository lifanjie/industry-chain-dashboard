/* =============================================================================
 * sectors_panel.js — 「🌐 资金纵深」面板（信息架构 / UI / 交互；模型可在 Node 里单测）
 *
 * 为什么单独成文件：旧实现把 8 张表、9 张卡**平铺**在 `sectors_view.js` 的 `html()` 里
 * （桌面/手机共用那一份）。2026-11-11 实测：弹窗正文 931px 而内容约 3 屏；推开先看到 6 张卡，
 * 要滚到底才知道"钱流向哪"；1027 个板块里只露 36 个（3.5%）；35 条链只渲染 20 条且**不说**；
 * 更严重的是两列**数据在、界面空**（见下）。
 *
 * ★ 本轮修掉的三个真缺陷（都有实测判据）：
 *   ① 「领涨股」列 0/1027 全空：生成器字段两轮尝试「先窄后宽」，窄集一成功就不再试宽集
 *      ⇒ `f128/f140`（领涨股+代码）与 `f104/f105`（内部涨跌家数）**从未落盘**。修在
 *      `src/fetch/fetch_sectors.js` 的 `fetchBoards()`（改宽集优先），落盘 1027/1027。
 *   ② 「链内 20 日等权」只有当前链有值（2/35）：它读 `state.spark`，而 `sparksFromBars()` 只装
 *      当前链的 32 只 ⇒ 其余 34 条恒「—」。本文件改读本地 `DAILY_BARS`（1745 只、零请求），
 *      喂**同一个** `trendInds()` 算 chg20 —— 不写第二份公式。
 *   ③ 北向提示里写死"上面那个 0.81×"，与数据无关（实测当日 0.78×）⇒ 改成随值渲染。
 *
 * ⚠ 全局函数名必须与既有前端脚本**不重名**（`test_dashboard` 有"无重复函数定义"断言）⇒
 *   本文件的函数一律带 `sec` 前缀或写成局部名（`panelHtml`），只有 `window.secPanelAct`
 *   与 `window.SectorsPanel` 是对外入口。
 *
 * 数据来源：`sectors_data.js`（`fetch_sectors.js` 生成，懒加载）。本文件**只读、只渲染**：
 * 不打网络、不写任何东西、不改任何分数/名单。
 *
 * 依赖注入（`deps`）：`esc` / `PRESETS` / `state`（含 spark）/ `trendInds` / `mobile`；
 * 另可选 `barsOf(code)` 覆盖「本地日线」来源（测试用），默认惰性读全局 `DAILY_BARS`。
 *
 * 对外（浏览器）：window.SectorsPanel / window.secPanelAct / window.SectorsPanel.openM
 * 对外（Node 测试）：module.exports 的纯函数（html / chainStats / filterBoards / csvOf …）
 * ==========================================================================*/
"use strict";
(function () {
  const PAGE = 50;                 /* 「全部板块」每页行数 */
  const TABS = [
    { key: "board", label: "板块资金", hint: "钱在往哪个行业/概念走" },
    { key: "chain", label: "链 → 板块", hint: "你的池子跟没跟上板块" },
    { key: "margin", label: "两融 · 外资", hint: "杠杆在加还是在撤" }
  ];
  /* 交互态：只影响"哪些行显示"，不改任何数字 */
  const PS = { tab: "board", btype: "industry", bq: "", bsort: "flow", blimit: PAGE, csort: "flow", exp: false };
  /* 最近一次渲染用的数据（act 里做局部重渲要用；panelHtml 本身仍是纯函数） */
  let LAST = null;

  /* ---------- 格式化（口径与 sectors_view 旧实现逐字一致） ---------- */
  function esc0(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  const num = v => (typeof v === "number" && isFinite(v)) ? v : null;
  const pct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
  const yi = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "亿");
  const cl = v => (v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat")));
  const arr = v => Array.isArray(v) ? v : [];
  /** 组内第一（生成器按主力净流入降序；降级源不保证序 ⇒ 这里再取一次 max，不依赖上游排序） */
  function secTopBy(list, key) {
    let best = null;
    arr(list).forEach(b => { if (b && num(b[key]) != null && (!best || b[key] > best[key])) best = b; });
    return best;
  }

  /* ---------- 依赖读取 ---------- */
  function secDeps(d) {
    const o = d || {};
    return {
      esc: typeof o.esc === "function" ? o.esc : esc0,
      PRESETS: (o.PRESETS && typeof o.PRESETS === "object") ? o.PRESETS : {},
      state: (o.state && typeof o.state === "object") ? o.state : { map: {}, spark: {} },
      trendInds: typeof o.trendInds === "function" ? o.trendInds : function () { return null; },
      mobile: o.mobile === true,
      barsOf: typeof o.barsOf === "function" ? o.barsOf : null
    };
  }
  /** 单只标的的收盘序列：优先注入 → 全局 DAILY_BARS → 当前链 spark（旧路径，兜底） */
  function secCloses(code, d) {
    if (d.barsOf) { const c = d.barsOf(code); if (c && c.length) return c; }
    try {
      if (typeof DAILY_BARS !== "undefined" && DAILY_BARS && DAILY_BARS[code] && Array.isArray(DAILY_BARS[code].c)) return DAILY_BARS[code].c;
    } catch (e) { }
    const sp = (d.state.spark || {})[code];
    return (sp && Array.isArray(sp.closes)) ? sp.closes : null;
  }
  /** 本地日线末日（温度计的口径日；判不了返回空串，绝不写 undefined） */
  function secBarsDay() {
    try {
      if (typeof BARS_META !== "undefined" && BARS_META && BARS_META.last) return String(BARS_META.last);
    } catch (e) { }
    return "";
  }
  /** 板块 → 链 反查（chainMatch 是 链→板块；同名板块取第一条链，不硬凑） */
  function secBoardChain(S) {
    const out = {};
    const cm = (S && S.chainMatch) || {};
    Object.keys(cm).forEach(k => {
      if (k === "__unmatched") return;
      const b = cm[k];
      if (b && b.board && !out[b.board]) out[b.board] = k;
    });
    return out;
  }

  /* ---------- 模型 ①：链 → 板块（含 35/35 的链内 20 日） ---------- */
  function chainStats(S, deps) {
    const d = secDeps(deps);
    const cm = (S && S.chainMatch) || {};
    const keys = Object.keys(cm).filter(k => k !== "__unmatched");
    return keys.map(k => {
      const m = cm[k] || {};
      const pr = d.PRESETS[k];
      const stocks = pr && Array.isArray(pr.stocks) ? pr.stocks : [];
      const vals = [];
      stocks.forEach(st => {
        const c = st && secCloses(st.code, d);
        if (!c || c.length < 21) return;
        const r = d.trendInds({ closes: c });
        if (r && Number.isFinite(r.chg20)) vals.push(r.chg20);
      });
      return {
        key: k,
        label: (pr && pr.label) ? pr.label : k,
        board: m.board, boardChg: num(m.chg), boardFlow: num(m.mainFlow), boardPct: num(m.mainPct),
        chain20: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null,
        chainN: vals.length, why: m.matched
      };
    });
  }
  function sortChains(rows, key) {
    const k = key || "flow";
    const g = r => (k === "chg20" ? r.chain20 : (k === "boardChg" ? r.boardChg : r.boardFlow));
    return rows.slice().sort((a, b) => {
      const x = g(a), y = g(b);
      if (x == null && y == null) return 0;
      return (y == null ? -1e9 : y) - (x == null ? -1e9 : x);
    });
  }

  /* ---------- 模型 ②：全部板块（过滤 / 排序 / 分页） ---------- */
  function allBoards(S, type) {
    const b = (S && S.boards) || {};
    return arr(type === "concept" ? b.concept : b.industry);
  }
  function filterBoards(S, o) {
    const opt = o || {};
    const type = opt.type === "concept" ? "concept" : "industry";
    const q = String(opt.q == null ? "" : opt.q).trim().toLowerCase();
    let rows = allBoards(S, type);
    if (q) rows = rows.filter(b => (String(b.name || "").toLowerCase().indexOf(q) >= 0) ||
      (String(b.leader || "").toLowerCase().indexOf(q) >= 0) ||
      (String(b.code || "").toLowerCase().indexOf(q) >= 0));
    const sort = opt.sort || "flow";
    const val = b => (sort === "chg" ? b.chg : sort === "pct" ? b.mainPct
      : sort === "breadth" ? (b.upN != null && (b.upN + (b.dnN || 0)) > 0 ? b.upN / (b.upN + (b.dnN || 0)) : null)
        : sort === "name" ? null : b.mainFlow);
    rows = rows.slice().sort((a, b) => {
      if (sort === "name") return String(a.name || "").localeCompare(String(b.name || ""), "zh");
      const x = val(a), y = val(b);
      if (x == null && y == null) return 0;
      return (y == null ? -1e9 : y) - (x == null ? -1e9 : x);
    });
    const lim = Math.max(1, parseInt(opt.limit, 10) || PAGE);
    return { type: type, total: rows.length, rows: rows.slice(0, lim), limit: lim };
  }

  /* ---------- 模型 ③：基调条 ---------- */
  function divergence(S) {
    const ind = allBoards(S, "industry");
    return {
      n: ind.length,
      flowUpPxDown: ind.filter(b => num(b.mainFlow) > 0 && num(b.chg) < 0).length,
      flowDownPxUp: ind.filter(b => num(b.mainFlow) < 0 && num(b.chg) > 0).length
    };
  }
  /** 领涨股覆盖：0 时界面要说明"本轮源没给"，不许把一整列"—"当成数据 */
  function secCoverage(S) {
    const ind = allBoards(S, "industry"), con = allBoards(S, "concept");
    const tot = ind.length + con.length;
    const lead = ind.filter(b => b.leader).length + con.filter(b => b.leader).length;
    return { total: tot, leader: lead, ok: tot > 0 && lead > 0 };
  }

  /* ---------- 渲染：时点条 / 基调 / tab ---------- */
  function metaLine(S, meta, d) {
    const parts = [];
    if (meta && meta.gen) parts.push("板块 " + String(meta.gen).slice(0, 16).replace("T", " "));
    if (S && S.margin && S.margin.market && S.margin.market.date) parts.push("两融 " + S.margin.market.date + "（T+1）");
    if (S && S.north && S.north.date) parts.push("北向 " + S.north.date);
    parts.push("温度计 " + (secBarsDay() || "—") + "（本地日线）");
    return '<div class="secmeta" title="各块取数日可能不同：板块/北向是当日、两融是 T+1 披露、温度计来自本地日线末根">数据时点：' +
      d.esc(parts.join(" · ")) + "</div>";
  }
  function secCard(k, v, cls, sub) {
    return '<div class="poscard"><div class="k">' + k + '</div><div class="v ' + (cls || "") + '">' + v + "</div>" +
      (sub ? '<div class="code">' + sub + "</div>" : "") + "</div>";
  }
  function kpiHtml(S, meta, d) {
    let h = "";
    const t = S && S.heat;
    if (t) {
      const tone = t.upRatio == null ? "flat" : (t.upRatio >= 60 ? "up" : t.upRatio <= 40 ? "down" : "flat");
      h += secCard("涨 / 跌 / 平", t.up + " / " + t.down + " / " + t.flat, tone);
      h += secCard("上涨占比", (t.upRatio == null ? "—" : t.upRatio.toFixed(1) + "%"), tone,
        "有效样本 " + (t.total == null ? "—" : t.total) + " 只");
      h += secCard("涨停 / 跌停", '<span class="up">' + t.limitUp + '</span> / <span class="down">' + t.limitDown + "</span>",
        "", "按各票板块幅度（10/20/30cm、ST 5）");
      h += secCard("连板高度", (t.lbHeight == null ? "—" : t.lbHeight + " 板"), t.lbHeight ? "up" : "flat",
        (t.lbHeight == null ? "本地日线不足，判不了" : ("连板 ≥2 板 <b>" + (t.lbCount == null ? "—" : t.lbCount) + "</b> 只 · 从最新一根往回数")));
      h += secCard("成交额分位", (t.volPctile == null ? "—" : t.volPctile + "%"),
        (t.volPctile == null ? "flat" : (t.volPctile >= 70 ? "up" : t.volPctile <= 30 ? "down" : "flat")),
        (t.volLatest == null ? "池内成交额（量×收盘价近似）"
          : ("最新 " + t.volLatest + " 亿 · 近 " + t.volDays + " 日 " + t.volMin + "~" + t.volMax + " 亿")));
    }
    const bi = secTopBy(allBoards(S, "industry"), "mainFlow");
    const bc = secTopBy(allBoards(S, "concept"), "mainFlow");
    h += secCard("行业最强", bi ? d.esc(bi.name) : "—", bi ? cl(bi.mainFlow) : "flat",
      bi ? ("主力 " + yi(bi.mainFlow) + " · " + pct(bi.chg)) : "本轮板块未取到");
    h += secCard("概念最强", bc ? d.esc(bc.name) : "—", bc ? cl(bc.mainFlow) : "flat",
      bc ? ("主力 " + yi(bc.mainFlow) + " · " + pct(bc.chg)) : "本轮板块未取到");
    const dv = divergence(S);
    h += secCard("资金-价格背离", dv.flowDownPxUp + " 个", "flat",
      '行业口径（共 ' + dv.n + ' 个）：<span class="down">' + dv.flowDownPxUp + '</span> 个净流出但上涨（派发）· <span class="up">' +
      dv.flowUpPxDown + "</span> 个净流入但下跌（承接）");
    return '<div class="possum">' + h + "</div>";
  }
  function secTabsHtml() {
    return TABS.map(t => '<button class="secTab' + (PS.tab === t.key ? " active" : "") + '" role="tab" data-tab="' + t.key +
      '" aria-selected="' + (PS.tab === t.key ? "true" : "false") + '" data-act="secPanelAct" data-arg="[&quot;tab&quot;,&quot;' +
      t.key + '&quot;]" title="' + t.hint + '">' + t.label + "</button>").join("");
  }

  /* ---------- 渲染：板块（双榜 + 全部板块） ---------- */
  function boardRow(b, rank, d) {
    const code = b.code || "—";
    const tip = esc0(b.name + "（板块代码 " + code + "）· 领涨股 " + (b.leader || "—") +
      " · 主力净流入 " + yi(b.mainFlow) + (b.flowSrc ? " · 源 " + b.flowSrc : "") +
      (b.upN != null ? " · 内部 " + b.upN + " 涨 / " + (b.dnN == null ? "—" : b.dnN) + " 跌" : ""));
    const chainKey = (d._boardChain || {})[b.name] || null;
    const nm = chainKey
      ? '<button class="seclink" data-act="secPanelAct" data-arg="[&quot;chain&quot;,&quot;' + esc0(chainKey) +
      '&quot;]" title="切到这条产业链（板块对应）">' + esc0(b.name) + "</button>"
      : "<b>" + esc0(b.name) + "</b>";
    const lead = b.leader
      ? (b.leaderCode
        ? '<button class="seclink" data-act="secPanelAct" data-arg="[&quot;chart&quot;,&quot;' + esc0(b.leaderCode) +
        '&quot;]" title="看领涨股 ' + esc0(b.leader) + "（" + esc0(b.leaderCode) + '）的图表">' + esc0(b.leader) + "</button>"
        : esc0(b.leader))
      : "—";
    const breadth = b.upN == null ? "—"
      : ('<span class="up">' + b.upN + '</span>/<span class="down">' + (b.dnN == null ? "—" : b.dnN) + "</span>");
    let tds = "<td>" + (d.mobile ? "" : '<span class="rk">' + rank + "</span> ") + nm + "</td><td>" + lead +
      '</td><td class="' + cl(b.chg) + '">' + pct(b.chg) +
      '</td><td class="' + cl(b.mainFlow) + '">' + yi(b.mainFlow) + "</td>";
    if (!d.mobile) tds += '<td class="' + cl(b.mainPct) + '">' + (b.mainPct == null ? "—" : b.mainPct.toFixed(2) + "%") +
      '</td><td class="secb">' + breadth + "</td>";
    return '<tr title="' + tip + '">' + tds + "</tr>";
  }
  function boardHead(d) {
    return "<thead><tr><th>板块</th><th>领涨股</th><th>今日涨跌</th><th>主力净流入</th>" +
      (d.mobile ? "" : "<th>主力净占比</th><th>内部涨跌</th>") + "</tr></thead>";
  }
  function boardTable(title, list, hint, d, TCLS) {
    return '<div class="aasec">' + title + (hint ? '<span class="aahint">' + hint + "</span>" : "") + "</div>" +
      (list.length
        ? '<table class="' + TCLS + '">' + boardHead(d) + "<tbody>" + list.map((b, i) => boardRow(b, i + 1, d)).join("") + "</tbody></table>"
        : '<div class="' + (d.mobile ? "empty" : "fempty") + '">（无）</div>');
  }
  function covText(meta, n, kind) {
    const src = String((meta && meta.boardsSrc) || "");
    return (/tencent|sina/.test(src)
      ? "本次覆盖 " + n + " 个" + kind + "（降级源 " + src + "，不是全市场）"
      : "全市场 " + n + " 个" + kind);
  }
  /** 「全部板块」里的列表本体（单独成块 ⇒ 搜索/排序只重渲这一块，输入框不失焦） */
  function boardListHtml(S, meta, d, TCLS) {
    const m = filterBoards(S, { type: PS.btype, q: PS.bq, sort: PS.bsort, limit: PS.blimit });
    const total = allBoards(S, PS.btype).length;
    let h = '<div class="secmore" style="margin:4px 0 6px;">' +
      covText(meta, total, PS.btype === "concept" ? "概念板块" : "行业板块") +
      " · 匹配 <b>" + m.total + "</b> / 显示 " + m.rows.length + "</div>";
    h += m.rows.length
      ? '<table class="' + TCLS + '">' + boardHead(d) + "<tbody>" + m.rows.map((b, i) => boardRow(b, i + 1, d)).join("") + "</tbody></table>"
      : '<div class="' + (d.mobile ? "empty" : "fempty") + '">没有匹配的板块（换个关键词，或把排序改回"主力净流入"）</div>';
    if (m.total > m.rows.length) h += '<div class="secmore"><button class="secbtn" data-act="secPanelAct" data-arg="[&quot;more&quot;]">显示更多（还有 ' + (m.total - m.rows.length) + " 个）</button></div>";
    return h;
  }
  function expHtml(S, meta, d, TCLS) {
    if (!PS.exp) {
      const n1 = allBoards(S, "industry").length, n2 = allBoards(S, "concept").length;
      return '<div class="secmore"><button class="secbtn" data-act="secPanelAct" data-arg="[&quot;exp&quot;]"' +
        ' title="在全部 ' + (n1 + n2) + " 个板块里按名称/领涨股搜索、按净流入/涨幅/内部广度排序（数据已在本地，不额外下载）\">" +
        "🔍 全部板块（行业 " + n1 + " · 概念 " + n2 + "）</button></div>";
    }
    const sel = (v, cur, label) => '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + label + "</option>";
    const h = '<div class="secfilter">' +
      '<select class="secsel" data-act="secPanelAct" data-arg="[&quot;btype&quot;,&quot;@value&quot;]" title="行业 / 概念">' +
      sel("industry", PS.btype, "行业板块") + sel("concept", PS.btype, "概念板块") + "</select>" +
      '<input id="secQ" class="secq" type="search" value="' + esc0(PS.bq) + '" placeholder="搜板块 / 领涨股 / 代码"' +
      ' data-act="secPanelAct" data-arg="[&quot;bq&quot;,&quot;@value&quot;]" title="按板块名、领涨股名或板块代码过滤">' +
      '<select class="secsel" data-act="secPanelAct" data-arg="[&quot;bsort&quot;,&quot;@value&quot;]" title="排序（降序）">' +
      sel("flow", PS.bsort, "主力净流入") + sel("chg", PS.bsort, "今日涨跌") + sel("pct", PS.bsort, "主力净占比") +
      sel("breadth", PS.bsort, "内部上涨占比") + sel("name", PS.bsort, "板块名") + "</select>" +
      '<button class="secbtn" data-act="secPanelAct" data-arg="[&quot;csv&quot;]" title="导出当前筛选/排序下的全部行（不只是本页）">⬇ CSV</button>' +
      '<button class="secbtn" data-act="secPanelAct" data-arg="[&quot;exp&quot;]">收起</button></div>';
    return h + '<div id="secList">' + boardListHtml(S, meta, d, TCLS) + "</div>";
  }
  function boardTabHtml(S, meta, d, TCLS) {
    const bi = allBoards(S, "industry"), bc = allBoards(S, "concept");
    let h = "";
    if (meta && meta.boardsStale === true && (bi.length || bc.length)) {
      h += '<div class="fnote warnc">⚠ 板块资金流本次未取到（东财接口限流/改版）——下表为沿用 <b>' +
        esc0(String(meta.boardsFrom || "上一份（时间未知）").slice(0, 16)) + "</b> 的旧数据</div>";
    } else if (meta && meta.boardsSrc && String(meta.boardsSrc).indexOf("ftshare") >= 0 && (bi.length || bc.length)) {
      h += '<div class="fnote warnc">⚠ 板块资金流本轮来自 <b>FTShare（东财同口径代理' + (meta.boardsDate ? "，数据日 " + esc0(String(meta.boardsDate)) : "") +
        "）</b>——资金流与东财同源；但本轮的涨跌幅 / 涨跌家数 / 领涨股缺失（那三项只有东财 push2 给）⇒ 对应列显示 —</div>";
    } else if (meta && meta.boardsSrc && String(meta.boardsSrc).indexOf("tencent") >= 0 && (bi.length || bc.length)) {
      h += '<div class="fnote warnc">⚠ 板块资金流本轮来自 <b>腾讯降级源</b>（' + esc0(meta.boardsSrc) +
        "）——覆盖与口径与东财不同（行业 31 vs 约 300），别与平时直接比</div>";
    }
    const cv = secCoverage(S);
    if (cv.total && !cv.ok) {
      h += '<div class="fnote">⚠ 本轮板块源没有给「领涨股 / 内部涨跌」（该源不提供涨跌家数/领涨股）——对应列显示 —，不是没有数据。</div>';
    }
    if (!bi.length && !bc.length) {
      return h + '<div class="aasec">板块资金流</div><div class="' + (d.mobile ? "empty" : "fempty") +
        '">未取到（东财接口限流或改版）。可重跑：<code>node src/fetch/fetch_sectors.js --only boards</code></div>';
    }
    /* 排序：流入取前 N；流出取**尾部**再反转（与旧实现同口径，不另算一套） */
    const desc = a => a.slice().sort((x, y) => (y.mainFlow == null ? -1e9 : y.mainFlow) - (x.mainFlow == null ? -1e9 : x.mainFlow));
    const biD = desc(bi), bcD = desc(bc);
    h += boardTable("行业板块 · 资金流入前 10", biD.slice(0, 10), covText(meta, bi.length, "行业板块"), d, TCLS);
    h += boardTable("行业板块 · 资金流出前 10", biD.slice(-10).reverse(), "按主力净流入升序（钱撤得最多）", d, TCLS);
    h += boardTable("概念板块 · 资金流入前 8", bcD.slice(0, 8), covText(meta, bc.length, "概念板块"), d, TCLS);
    h += boardTable("概念板块 · 资金流出前 8", bcD.slice(-8).reverse(), "与流入榜**同一批**板块的尾端（东财/腾讯都只给全量排序）", d, TCLS);
    h += '<div id="secExp">' + expHtml(S, meta, d, TCLS) + "</div>";
    return h;
  }

  /* ---------- 渲染：链 → 板块 ---------- */
  function chainTabHtml(S, d, TCLS) {
    const rows = sortChains(chainStats(S, d), PS.csort);
    if (!rows.length) return '<div class="aasec">链 → 板块对照</div><div class="' + (d.mobile ? "empty" : "fempty") + '">本轮板块未取到，链对照无法生成</div>';
    const miss = rows.filter(r => r.chain20 == null).length;
    const sel = (v, cur, label) => '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + label + "</option>";
    let h = '<div class="aasec">链 → 板块对照<span class="aahint">板块涨幅=全市场口径，链内 20 日=你的池子口径；背离大说明池子不代表该板块</span></div>';
    h += '<div class="secfilter">' +
      '<select class="secsel" data-act="secPanelAct" data-arg="[&quot;csort&quot;,&quot;@value&quot;]" title="排序（降序）">' +
      sel("flow", PS.csort, "板块主力净流入") + sel("chg20", PS.csort, "链内 20 日") + sel("boardChg", PS.csort, "板块今日涨跌") + "</select>" +
      '<span class="secmore" style="margin:0;">共 <b>' + rows.length + "</b> 条链 · 全部列出（不再截断）" +
      (miss ? " · " + miss + " 条链缺本地日线 ⇒ 链内 20 日显示 —" : "") + "</span></div>";
    h += '<table class="' + TCLS + '"><thead><tr><th>产业链</th><th>匹配板块</th><th>板块今日</th><th>板块主力净流入</th>' +
      (d.mobile ? "<th>链内 20 日</th>" : "<th>板块主力净占比</th><th>链内 20 日等权</th>") + "</tr></thead><tbody>";
    rows.forEach(r => {
      h += '<tr class="secrow" data-act="secPanelAct" data-arg="[&quot;chain&quot;,&quot;' + esc0(r.key) + '&quot;]"' +
        ' title="' + esc0("匹配依据：" + (typeof r.why === "number" ? "链名/环节关键词最长匹配（" + r.why + " 字）" : String(r.why || "—")) +
          " · 点击切到该产业链") + '">' +
        "<td><b>" + esc0(r.label) + "</b></td><td>" + esc0(r.board) + '</td><td class="' + cl(r.boardChg) + '">' + pct(r.boardChg) +
        '</td><td class="' + cl(r.boardFlow) + '">' + yi(r.boardFlow) + "</td>";
      if (!d.mobile) h += '<td class="' + cl(r.boardPct) + '">' + (r.boardPct == null ? "—" : r.boardPct.toFixed(2) + "%") + "</td>";
      h += '<td class="' + cl(r.chain20) + '">' + pct(r.chain20) + "</td></tr>";
    });
    h += "</tbody></table>";
    const un = ((S.chainMatch || {}).__unmatched || []);
    if (un.length) h += '<div class="fnote">未匹配到板块的链（未硬凑）：' + esc0(un.join("、")) + "　·　可在目录放 <code>sectors_match.json</code> 手工指定</div>";
    return h;
  }

  /* ---------- 渲染：两融 · 外资 ---------- */
  function mgRow(x, rank) {
    return '<tr class="cmpRow" data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + x.code + '&quot;]]]" title="点击查看该股资金流曲线">' +
      "<td>" + (rank || "") + " " + esc0(x.name) + '</td><td class="code">' + x.code + "</td><td>" + (x.bal == null ? "—" : x.bal.toFixed(2) + "亿") +
      '</td><td class="' + cl(x.chgBal) + '">' + yi(x.chgBal) + '</td><td class="' + cl(x.chgPct) + '">' + pct(x.chgPct) +
      '</td><td>' + (x.pct == null ? "—" : x.pct.toFixed(2) + "%") + "</td></tr>";
  }
  function mgTable(title, list, hint, d, TCLS, totalN) {
    const more = (totalN && totalN > list.length) ? " · 共 " + totalN + " 只，显示前 " + list.length : "";
    return '<div class="aasec">' + title + ((hint || more) ? '<span class="aahint">' + (hint || "") + more + "</span>" : "") + "</div>" +
      (list.length
        ? '<table class="' + TCLS + '"><thead><tr><th>名称</th><th>代码</th><th>融资余额</th><th>日增额</th>' +
        (d.mobile ? "" : "<th>日增幅</th>") + "<th>占流通市值</th></tr></thead><tbody>" +
        list.map((x, i) => mgRow(x, i + 1)).join("") + "</tbody></table>"
        : '<div class="' + (d.mobile ? "empty" : "fempty") + '">（无）</div>');
  }
  function marginTabHtml(S, meta, d, TCLS) {
    const mg = S && S.margin;
    let h = "";
    if (mg && mg.market) {
      const m = mg.market;
      const pool = meta && meta.pool ? meta.pool : null;
      h += '<div class="aasec">两融（' + esc0(m.date) + "，" + (pool ? ("有数据 " + m.n + " / 池 " + pool + " 只") : ("池内 " + m.n + " 只")) +
        '）<span class="aahint">融资余额=借钱买入的规模（杠杆情绪），不是净买入' +
        (pool && m.n < pool ? "；其余 " + (pool - m.n) + " 只没有两融资格或未披露" : "") + "</span></div>";
      h += '<div class="possum">' +
        secCard("融资余额合计", (m.bal == null ? "—" : (m.bal / 10000).toFixed(2) + " 万亿"), "") +
        secCard("较 " + esc0(m.prevDate), yi(m.chgBal), cl(m.chgBal)) +
        secCard("日变化", pct(m.chgPct), cl(m.chgPct)) + "</div>";
      const vf = mg.verify;
      if (vf) {
        const vt = vf.ok === true ? '<span class="up">✓ 与上交所官方逐只一致</span>'
          : (vf.ok == null ? '<span class="flat">○ 本轮没核成（不下结论）</span>'
            : '<span class="down">⚠ 与官方有出入</span>');
        h += '<div class="fnote">' + vt + "：官方接口逐只对拍" +
          (vf.n != null ? "　可比 <b>" + vf.n + "</b> 只" : "") +
          (vf.ok === true ? "　全部逐元一致（最大差 " + (vf.maxAbs == null ? 0 : vf.maxAbs) + " 元）" : "") +
          (vf.ok === false ? "　不一致 <b>" + (vf.mismatch == null ? "?" : vf.mismatch) + "</b> 只（最大差 " + vf.maxAbs + " 元）" : "") +
          (vf.truncated ? "　·　官方单页上限 2000 行，本轮 " + (vf.covered == null ? "?" : vf.covered) + "/" + (vf.poolSSE == null ? "?" : vf.poolSSE) + " 只被覆盖" : "") +
          (vf.why ? "　·　" + esc0(String(vf.why)) : "") +
          "　·　只核不改（复核结论不动任何一个数字）</div>";
      }
      h += mgTable("融资加仓前 10", arr(mg.top).slice(0, 10), "余额单日增幅最大", d, TCLS, arr(mg.top).length);
      h += mgTable("融资减仓前 10", arr(mg.bottom).slice(0, 10), "余额单日降幅最大（杠杆撤离）", d, TCLS, arr(mg.bottom).length);
      h += mgTable("杠杆拥挤度前 10", arr(mg.crowded).slice(0, 10), "融资余额占流通市值越高，回撤时越容易踩踏", d, TCLS, arr(mg.crowded).length);
    } else {
      h += '<div class="aasec">两融</div><div class="' + (d.mobile ? "empty" : "fempty") +
        '">未取到（可重跑 node src/fetch/fetch_sectors.js --only margin）</div>';
    }
    /* 北向：净流入已停披露 → 只展示**成交活跃度**，且必须显式标注"不是净流入" */
    h += '<div class="aasec">北向资金</div><div class="fnote">' +
      (S && S.north && S.north.metric === "dealAmt"
        ? ("最新 " + esc0(S.north.date) + " 北向成交活跃度 <b>" +
          (S.north.ratio == null ? "—" : esc0(String(S.north.ratio))) + "×</b>（当日成交额 ÷ 近 20 日均值）。" +
          "<b>这是成交额口径，不是净流入</b> —— 北向净流入自 2024-08 起停止披露；" +
          "原始值单位未核实，故只给比值。（源：" + esc0(S.north.src || "") + "）")
        : (S && S.north && S.north.net != null
          ? ("最新 " + esc0(S.north.date) + " 净买入 " + yi(S.north.net) + "（" + esc0(S.north.src || "") + "）")
          : "<b>北向净流入自 2024-08 起停止披露</b>（接口不再返回 NET_DEAL_AMT 字段）→ 本项目不展示北向净流入数字，避免用停更数据推断资金流向。")) +
      "</div>";
    if (S && S.north && S.north.metric === "dealAmt" && Array.isArray(S.north.series)) {
      const ser = S.north.series.map(x => (x && typeof x.dealAmt === "number" && x.dealAmt > 0) ? x.dealAmt : null).filter(v => v != null);
      if (ser.length >= 6) {
        const mean = ser.reduce((a, b) => a + b, 0) / ser.length;
        const f = v => (v / mean).toFixed(2) + "×";
        /* ★ 旧实现在这里写死"上面那个 0.81×"，与实际值无关（实测当日 0.78×）⇒ 改成随值渲染 */
        h += '<div class="fnote">近 5 日活跃度（左新右旧）：<b>' + ser.slice(0, 5).map(f).join(" · ") + "</b>　20 日区间 " +
          f(Math.min.apply(null, ser)) + " ~ " + f(Math.max.apply(null, ser)) +
          '<span class="aahint">比值口径与上面那个 ' + f(ser[0]) + " 同源（同一份 series），不另算第二套</span></div>";
      }
    }
    return h;
  }

  /* ---------- 组装 ---------- */
  function panelHtml(S, meta, deps) {
    const d = secDeps(deps);
    if (!S) return '<div class="' + (d.mobile ? "empty" : "fempty") + '">无数据</div>';
    d._boardChain = secBoardChain(S);
    const TCLS = d.mobile ? "mtbl" : "postbl fitbl";
    LAST = { S: S, meta: meta, deps: deps };
    let h = metaLine(S, meta, d);
    h += kpiHtml(S, meta, d);
    h += '<div class="sectabs" id="secTabs" role="tablist">' + secTabsHtml() + "</div>";
    h += '<div class="secgrp" data-grp="board"' + (PS.tab === "board" ? "" : " hidden") + ">" + boardTabHtml(S, meta, d, TCLS) + "</div>";
    h += '<div class="secgrp" data-grp="chain"' + (PS.tab === "chain" ? "" : " hidden") + ">" + chainTabHtml(S, d, TCLS) + "</div>";
    h += '<div class="secgrp" data-grp="margin"' + (PS.tab === "margin" ? "" : " hidden") + ">" + marginTabHtml(S, meta, d, TCLS) + "</div>";
    h += '<div class="note">💡 用法：先看顶部<b>基调条</b>（上涨占比定攻势 · 成交额分位看放量 · 连板高度看情绪宽度），' +
      "再在<b>板块资金</b>里看钱流向哪（点板块名可切到对应产业链，点领涨股看它的图表，点「全部板块」可搜 1000+ 个板块），" +
      "在<b>链 → 板块</b>里对照「板块今天涨多少 / 我的池子 20 日涨多少」，在<b>两融 · 外资</b>看杠杆在加还是在撤（数字可被上交所官方接口逐只复核）。" +
      (meta ? "　数据生成于 " + esc0(String(meta.gen || "").slice(0, 16).replace("T", " ")) + "。" : "") + "</div>";
    return h;
  }

  /* ---------- CSV ---------- */
  function secCsvOf(rows) {
    const head = ["板块", "板块代码", "领涨股", "领涨股代码", "今日涨跌%", "主力净流入亿", "主力净占比%", "上涨家数", "下跌家数"];
    const q = v => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const line = arr(rows).map(b => [b.name, b.code, b.leader, b.leaderCode,
      b.chg == null ? "" : b.chg, b.mainFlow == null ? "" : b.mainFlow,
      b.mainPct == null ? "" : b.mainPct, b.upN == null ? "" : b.upN, b.dnN == null ? "" : b.dnN].map(q).join(","));
    return [head.join(",")].concat(line).join("\r\n");
  }

  /* ---------- 交互（浏览器） ---------- */
  function secDepsNow() { return LAST ? secDeps(LAST.deps) : null; }
  function secRenderList() {
    const el = document.getElementById("secList");
    if (!el || !LAST) return;
    const d = secDeps(LAST.deps);
    d._boardChain = secBoardChain(LAST.S);
    el.innerHTML = boardListHtml(LAST.S, LAST.meta, d, d.mobile ? "mtbl" : "postbl fitbl");
  }
  function secRenderExp() {
    const el = document.getElementById("secExp");
    if (!el || !LAST) return;
    const d = secDeps(LAST.deps);
    d._boardChain = secBoardChain(LAST.S);
    el.innerHTML = expHtml(LAST.S, LAST.meta, d, d.mobile ? "mtbl" : "postbl fitbl");
  }
  function secRenderChain() {
    const el = document.querySelector('[data-grp="chain"]');
    if (!el || !LAST) return;
    const d = secDeps(LAST.deps);
    d._boardChain = secBoardChain(LAST.S);
    el.innerHTML = chainTabHtml(LAST.S, d, d.mobile ? "mtbl" : "postbl fitbl");
  }
  function secPaintTabs() {
    const tabs = document.querySelectorAll(".secTab");
    for (let i = 0; i < tabs.length; i++) {
      const on = tabs[i].getAttribute("data-tab") === PS.tab;
      if (on) { tabs[i].classList.add("active"); tabs[i].setAttribute("aria-selected", "true"); }
      else { tabs[i].classList.remove("active"); tabs[i].setAttribute("aria-selected", "false"); }
    }
    const grps = document.querySelectorAll(".secgrp");
    for (let i = 0; i < grps.length; i++) {
      if (grps[i].getAttribute("data-grp") === PS.tab) grps[i].removeAttribute("hidden");
      else grps[i].setAttribute("hidden", "");
    }
  }
  function secClosePanel() {
    try { if (typeof closeModal === "function") closeModal(); } catch (e) { }
  }
  function secSwitchChain(key) {
    if (!key) return;
    secClosePanel();
    if (typeof setPreset === "function") setPreset(String(key));
  }
  function secOpenStock(code) {
    const c = String(code || "");
    if (!c) return;
    try {
      if (typeof openChart === "function") { openChart(c); return; }
      if (typeof openDrawer === "function") { openDrawer(c); return; }
    } catch (e) { }
  }
  function secExportCsv() {
    if (!LAST) return;
    const m = filterBoards(LAST.S, { type: PS.btype, q: PS.bq, sort: PS.bsort, limit: 1e9 });
    if (!m.total) return;
    const blob = new Blob(["\ufeff" + secCsvOf(m.rows)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "资金纵深_" + (PS.btype === "concept" ? "概念" : "行业") + "_" + (secBarsDay() || "export") + ".csv";
    document.body.appendChild(a); a.click();
    setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (e) { } a.remove(); }, 0);
  }
  function secAct(kind, val) {
    switch (kind) {
      case "tab": PS.tab = String(val || "board"); secPaintTabs(); break;
      case "exp": PS.exp = !PS.exp; secRenderExp(); break;
      case "btype": PS.btype = (String(val) === "concept" ? "concept" : "industry"); PS.blimit = PAGE; secRenderList(); break;
      case "bq": PS.bq = String(val == null ? "" : val); PS.blimit = PAGE; secRenderList(); break;
      case "bsort": PS.bsort = String(val || "flow"); PS.blimit = PAGE; secRenderList(); break;
      case "csort": PS.csort = String(val || "flow"); secRenderChain(); break;
      case "more": PS.blimit += PAGE; secRenderList(); break;
      case "csv": secExportCsv(); break;
      case "chart": secOpenStock(val); break;
      case "chain": secSwitchChain(val); break;
    }
  }

  /* ---------- 手机入口（抽屉；与桌面同一份渲染） ---------- */
  function secOpenM() {
    const g = (typeof window !== "undefined") ? window : {};
    if (typeof g.openToolM !== "function") return;
    let PR = g.PRESETS, ST = g.state, TI = g.trendInds, ES = esc0;
    try { if (typeof PRESETS !== "undefined") PR = PRESETS; } catch (e) { }
    try { if (typeof state !== "undefined") ST = state; } catch (e) { }
    try { if (typeof trendInds !== "undefined") TI = trendInds; } catch (e) { }
    try { if (typeof esc !== "undefined") ES = esc; } catch (e) { }
    g.openToolM("🌐 资金纵深", panelHtml(g.SECTORS || null, g.SECTORS_META || null,
      { PRESETS: PR, state: ST, trendInds: TI, esc: ES, mobile: true }));
  }

  const api = {
    html: panelHtml, csvOf: secCsvOf, chainStats: chainStats, filterBoards: filterBoards, sortChains: sortChains,
    coverage: secCoverage, divergence: divergence, openM: secOpenM, _state: PS, _topBy: secTopBy
  };
  if (typeof window !== "undefined") { window.SectorsPanel = api; window.secPanelAct = secAct; }
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
