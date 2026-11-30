/* =============================================================================
 * lhb_detail.js — 龙虎榜页的「摘要 KPI / 近 5 日序列 / 个股详情抽屉」渲染
 * （2026-11-07 从 lhb_app.js 拆出，纯展示；热点文件行数受 lint ② 硬上限约束）
 *
 * 分工：
 *   · `lhb_live.js` 算数（净买/机构/近 5 日序列由服务端下传，页面不重算口径）；
 *   · 本文件只把 row / series 变成可读的行与面板，并提供抽屉的打开/关闭。
 *   · `lhb_app.js` 负责取数、筛选、排序与把数据交给这里。
 * ⚠ 不在这里发请求、不读写 localStorage、不 eval；所有文本都过 esc()。
 * ==========================================================================*/
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function nf(v, d) { var n = num(v); return n == null ? "—" : n.toFixed(d == null ? 2 : d); }
  function yi(v) { var n = num(v); if (n == null) return "—"; var s = (n / 1e8).toFixed(2); return s === "-0.00" ? "0.00" : s; }
  function pct(v, d) { var n = num(v); return n == null ? "—" : (n > 0 ? "+" : "") + n.toFixed(d == null ? 2 : d) + "%"; }
  function cls(v) { var n = num(v); return n == null ? "" : (n > 0 ? "up" : (n < 0 ? "down" : "flat")); }
  /* 三个展示口径（2026-11-07 从 lhb_app.js 搬来，与上面的 nf/yi/pct 同一层）： */
  /* ★ 2026-11-07 修：封单额字段名因来源而异（实时=fund / 历史=orderAmount / 旧写法=sealAmount），
   *   流通市值同理（floatCap / qFloatCap）。与服务端 lhb_analysis.sealRatioOf 保持同一份 fallback。 */
  function sealRatio(r) {
    /* ★ 优先同花顺口经（qSealAmount/qFloatCap），与历史 stats 同源；
     *   回退到东财 fund/floatCap（实时数据）和旧写法 sealAmount/orderAmount */
    var raw = r.qSealAmount != null ? r.qSealAmount : (r.sealAmount != null ? r.sealAmount : (r.fund != null ? r.fund : r.orderAmount));
    var a = num(raw), b = num(r.qFloatCap != null ? r.qFloatCap : r.floatCap);
    return (a != null && b) ? a / b * 100 : null;
  }
  function toLimit(r) { var p = num(r.price), z = num(r.ztp); return (p && z && z >= p) ? (z - p) / p * 100 : null; }
  function netRatio(r) { var a = num(r.net), b = num(r.dealAmt); return (a != null && b) ? a / b * 100 : null; }
  function tag(kind, text, title) { return "<span class='tag " + kind + "'" + (title ? " title='" + esc(title) + "'" : "") + ">" + esc(text) + "</span>"; }
  function dashDay(s) { var t = String(s || "").replace(/\D/g, ""); return t.length >= 8 ? t.slice(0, 4) + "-" + t.slice(4, 6) + "-" + t.slice(6, 8) : (s || "—"); }
  var BOARD = { main: "主板", gem: "创业板", star: "科创板", bj: "北交所" };
  var SEAL_DEF = {
    "一字板": "一字板：09:25 竞价直接封死，全天未打开。买方极强、卖方惜售，次日追入难度大",
    "T字板": "T字板：09:25 竞价即封，盘中被砸开后重新封回。存在可成交窗口，打板族主要目标",
    "换手板": "换手板：盘中充分换手后封板（含尾盘封）。筹码交换充分，分歧转一致"
  };
  /* ★ T字板开板意图逐维度明细（与 lhb_app.js 的 tiDetail + 服务端 tOpenIntent 同口径）。
   *   2026-11-07 修：每级 fallback 与服务端对齐（qOpenNum/qTurnover/qLastSeal/sealAmount|orderAmount/qFloatCap），
   *   否则历史存档行的 tooltip 会显示"缺失"而服务端实际有数据。 */
  function tiDetailD(row) {
    if (!row) return "";
    var parts = [];
    var open = row.openNum != null ? row.openNum : (row.qOpenNum != null ? row.qOpenNum : (row.breakCnt != null ? row.breakCnt : null));
    if (open != null) { if (open >= 3) parts.push("🔴 开板" + open + "次"); else if (open === 1) parts.push("🟢 仅开板1次"); else parts.push("⚪ 开板" + open + "次"); }
    else parts.push("⚪ 开板次数缺失");
    var sr = row.qSuccessRate != null ? row.qSuccessRate : (row.successRate != null ? row.successRate : null);
    if (sr != null && isFinite(sr)) { var sp = (sr * 100).toFixed(0); if (sr < 0.5) parts.push("🔴 成功率" + sp + "%"); else if (sr >= 0.8) parts.push("🟢 成功率" + sp + "%"); else parts.push("⚪ 成功率" + sp + "%"); }
    else parts.push("⚪ 成功率无数据");
    var to = row.qTurnover != null ? row.qTurnover : (row.turnover != null ? row.turnover : null);
    if (to != null && isFinite(to)) { if (to > 15) parts.push("🔴 换手" + to.toFixed(1) + "%"); else if (to < 8) parts.push("🟢 换手" + to.toFixed(1) + "%"); else parts.push("⚪ 换手" + to.toFixed(1) + "%"); }
    else parts.push("⚪ 换手率缺失");
    var last = row.lastSeal || row.qLastSeal || null;
    if (last) { var m = String(last).match(/(\d{1,2}):(\d{2})/); var min = m ? parseInt(m[1],10)*60+parseInt(m[2],10) : null; if (min != null) { if (min > 14*60) parts.push("🔴 末封" + last); else if (min <= 11*60) parts.push("🟢 末封" + last); else parts.push("⚪ 末封" + last); } else parts.push("⚪ 末封" + last); }
    else parts.push("⚪ 末封时间缺失");
    var fvRaw = row.sealAmount != null ? row.sealAmount : (row.fund != null ? row.fund : row.orderAmount);
    var fv = fvRaw, fc = row.floatCap != null ? row.floatCap : row.qFloatCap;
    if (fv != null && fc != null && fc > 0) { var ratio = fv / fc; if (ratio < 0.01) parts.push("🔴 封单/流通" + (ratio*100).toFixed(2) + "%"); else if (ratio >= 0.03) parts.push("🟢 封单/流通" + (ratio*100).toFixed(2) + "%"); else parts.push("⚪ 封单/流通" + (ratio*100).toFixed(2) + "%"); }
    else parts.push("⚪ 封单/流通比缺失");
    return parts.join("\n");
  }
  function tiTipD(intent, row) {
    var label = intent === "主动" ? "⚠ 判定：出货倾向" : (intent === "被动" ? "✓ 判定：洗盘倾向" : "⚪ 判定：意图不明");
    return label + "\n\n" + tiDetailD(row) + "\n\n⚠ 仅供参考，不参与概率计算";
  }

  /* ---------------- 产业链映射（来自 /presets.js，失败则空） ----------------
   * 两页共用（/lhb 与 /limitup 都加载本文件）；`lhb_app` 通过 LhbDetail.CHAIN 读同一份，
   * 避免"两个页面各建一份 map、结果不一致"。 */
  var CHAIN = { of: {}, label: {} };
  function buildChainMap() {
    try {
      if (typeof PRESETS === "undefined" || !PRESETS) return;
      Object.keys(PRESETS).forEach(function (k) {
        CHAIN.label[k] = String(PRESETS[k].label || k).replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "");
        (PRESETS[k].stocks || []).forEach(function (s) { (CHAIN.of[s.code] = CHAIN.of[s.code] || []).push(k); });
      });
    } catch (e) { /* 没有池子也不影响本页其余部分 */ }
  }
  function chainsOf(code) {
    var ks = CHAIN.of[code] || [], out = [];
    for (var i = 0; i < ks.length && out.length < 2; i++) out.push(CHAIN.label[ks[i]] || ks[i]);
    return out;
  }
  buildChainMap();

  /* 服务端已给 `lhb.summary`；这里只是**旧缓存/旧进程**的兜底（60 秒后会被新 payload 替换）。
   * 兜底与 `lhb_live.sumLhb` 同一口径：缺字段不参与求和、全为 null 时保持 null。 */
  function summary(rows) {
    var list = rows || [], out = { count: list.length, net: null, buy: null, sell: null, orgNet: null,
      orgCount: 0, netBuy: 0, netSell: 0, orgBuy: 0, orgSell: 0 };
    var n = 0, b = 0, s = 0, o = 0, hasN = false, hasB = false, hasS = false, hasO = false;
    list.forEach(function (r) {
      var x = num(r && r.net); if (x != null) { n += x; hasN = true; if (x > 0) out.netBuy++; else if (x < 0) out.netSell++; }
      var y = num(r && r.buy); if (y != null) { b += y; hasB = true; }
      var z = num(r && r.sell); if (z != null) { s += z; hasS = true; }
      var q = num(r && r.orgNet); if (q != null) { o += q; hasO = true; out.orgCount++; if (q > 0) out.orgBuy++; else if (q < 0) out.orgSell++; }
    });
    if (hasN) out.net = n;
    if (hasB) out.buy = b;
    if (hasS) out.sell = s;
    if (hasO) out.orgNet = o;
    return out;
  }

  /** KPI 四件：上榜家数 / 净买合计 / 净买·净卖家数 / 机构净买合计。返回 [{id,text,cls,title}]。 */
  function kpis(d) {
    var lb = (d && d.lhb) || {}, rows = lb.rows || [];
    var s = lb.summary || summary(rows);
    return [
      { id: "kLhb", text: lb.count != null ? String(lb.count) : "—", cls: "",
        title: "当日上榜家数（按代码去重；榜单日 " + dashDay(lb.day) + "）" },
      { id: "kLhbNet", text: s.net == null ? "—" : (s.net > 0 ? "+" : "") + yi(s.net), cls: s.net == null ? "" : cls(s.net),
        title: "净买合计（亿元）= 买入 − 卖出，含游资/其他席位" },
      { id: "kLhbSide", text: s.net == null ? "—" : s.netBuy + " / " + s.netSell, cls: "",
        title: "净买家数 / 净卖家数（net>0 / net<0；net 缺失的票不计入）" },
      { id: "kLhbOrg", text: s.orgNet == null ? "—" : (s.orgNet > 0 ? "+" : "") + yi(s.orgNet), cls: s.orgNet == null ? "" : cls(s.orgNet),
        title: "机构席位净买合计（亿元）；有机构数据 " + s.orgCount + " 只（净买 " + s.orgBuy + " / 净卖 " + s.orgSell + "）" }
    ];
  }

  function seriesHead() {
    return "<tr><th>交易日</th><th>上榜家数</th><th>净买合计(亿)</th><th>机构净买(亿)</th><th class='c-orgN'>机构参与</th></tr>";
  }
  /** 近 5 日龙虎榜行。missing 的日一律显示「— + 无存档」，不画 0。 */
  function seriesRows(series) {
    return (series || []).map(function (r) {
      var miss = !!r.missing;
      var netTxt = miss || r.net == null ? "—" : (r.net > 0 ? "+" : "") + yi(r.net);
      var orgTxt = miss || r.orgNet == null ? "—" : (r.orgNet > 0 ? "+" : "") + yi(r.orgNet);
      return "<tr>" +
        "<td>" + esc(r.day) + (miss ? " " + tag("miss", "无存档", "该日没有同日龙虎榜存档；不当成 0 家") : "") + "</td>" +
        "<td>" + (miss ? "—" : r.count) + "</td>" +
        "<td class='" + (miss ? "" : cls(r.net)) + "' title='净买合计 = 买入 − 卖出'>" + netTxt + "</td>" +
        "<td class='" + (miss ? "" : cls(r.orgNet)) + "'>" + orgTxt + "</td>" +
        "<td class='c-orgN'>" + (miss || r.orgCount == null ? "—" : r.orgCount) + "</td>" +
        "</tr>";
    }).join("");
  }

  /** 填「近 5 日龙虎榜」面板（表头 + 行 + 备注）。缺数据时给空表理由，不画 0。 */
  function fillSeries(tbl, note, data) {
    if (!tbl) return;
    var rows = (data && data.lhbSeries) || [];
    tbl.querySelector("thead").innerHTML = seriesHead();
    tbl.querySelector("tbody").innerHTML = rows.length ? seriesRows(rows)
      : "<tr><td colspan='5' class='empty'>没有近 5 日存档</td></tr>";
    if (!note) return;
    var lb = (data && data.lhb) || {};
    note.textContent = rows.length
      ? ("当日用实时榜单、历史日读 data/lhb/ 存档" + (lb.lag ? " · 榜单滞后至 " + dashDay(lb.day) : "") + " · 缺日「无存档」不当 0")
      : "还没有近 5 日存档";
  }

  function sheet(items) {
    return "<div class='dgrid'>" + items.map(function (x) {
      return "<div class='dcell'><span>" + esc(x[0]) + "</span><b" + (x[2] ? " class='" + x[2] + "'" : "") + ">" + x[1] + "</b></div>";
    }).join("") + "</div>";
  }
  /** 详情抽屉正文。`opt` = {zt, sameDay, sealType, leader, prob, chains, day, ind, lhb（同日榜单行）, lhbNote（缺榜原因文案）}。 */
  function drawerHtml(row, opt) {
    var o = opt || {}, z = o.zt || null, out = [];
    var board = BOARD[row.board] || "";
    out.push("<div class='dhrow'>" + (board ? tag("chain", board) : "") +
      (o.ind ? tag("chain", o.ind) : "") + (row.pct != null ? "<span class='" + cls(row.pct) + "'>" + pct(row.pct) + "</span>" : "") + "</div>");

    out.push("<h3>当日行情</h3>" + sheet([
      ["收盘", nf(row.close), ""],
      ["换手", nf(row.turnover) + "%", ""],
      ["成交额", yi(row.amount) + " 亿", ""],
      ["流通市值", yi(row.floatCap) + " 亿", ""]
    ]));

    /* ★ P2.3：近30日 K线缩略图（占位；open() 里异步取 /api/kline 填充） */
    out.push("<h3>近30日走势</h3><div id='dSpark' class='dspark'><div class='dnote'>加载中…</div></div>");
    /* ★ 2026-11-29：龙虎榜块只认「同日榜单行」（/lhb 的 row 就是它；/limitup 由 limitup_ui 传 S.cross.lhb）——
     *   涨停池行没有 net/reasons 这些键，旧写法把 18/417 只同日上榜股的 5 格与上榜原因全画成「—」。 */
    var LB = ("lhb" in o) ? o.lhb : ((num(row.net) != null || (row.reasons || []).length) ? row : null);
    var ratio = (LB && num(LB.net) != null && num(LB.dealAmt)) ? LB.net / LB.dealAmt * 100 : null;
    out.push("<h3>龙虎榜</h3>" + (LB ? sheet([
      ["净买", (LB.net == null ? "—" : (LB.net > 0 ? "+" : "") + yi(LB.net) + " 亿"), cls(LB.net)],
      ["买入", yi(LB.buy) + " 亿", ""],
      ["卖出", yi(LB.sell) + " 亿", ""],
      ["榜内成交", yi(LB.dealAmt) + " 亿", ""],
      ["净买/榜内", ratio == null ? "—" : (ratio > 0 ? "+" : "") + ratio.toFixed(1) + "%", cls(ratio)]
    ]) : "<div class='dnote'>" + (o.lhbNote || "今日未上榜（不在同日龙虎榜）。") + "</div>"));
    if (LB) out.push("<h3>机构席位</h3>" + (LB.orgNet == null
      ? "<div class='dnote'>该股在同日龙虎榜上，但机构明细里没有它（这不等于没有机构买入）。</div>"
      : sheet([["机构净买", (LB.orgNet > 0 ? "+" : "") + yi(LB.orgNet) + " 亿", cls(LB.orgNet)],
        ["买卖席位", LB.orgSeats == null ? "—" : LB.orgSeats + " 席", ""]])));

    /* 营业部席位是**另一份报表**（RPT_BILLBOARD_DAILYDETAILSBUY/SELL），按需加载；先占位。 */
    out.push("<h3>买卖席位</h3><div id='dSeats' class='dseats'><div class='dnote'>加载中…</div></div>");

    var ztHtml;
    if (!o.sameDay) ztHtml = "<div class='dnote'>榜单日与数据日不同，不做交叉标记。</div>";
    else if (!z) ztHtml = o.zb ? ("<div class='dnote'>今日炸板（不在涨停池）：炸板 " + (o.zb.breakCnt == null ? "—" : o.zb.breakCnt) + " 次 · 距涨停 " + (o.zb.toLimit == null ? "—" : o.zb.toLimit.toFixed(2) + "%") + "</div>") : "<div class='dnote'>今日未涨停（不在涨停池）。</div>";
    else {
      var p = o.prob && num(o.prob.n) >= 20 ? (o.prob.p * 100).toFixed(1) + "%<span class='sub r'>n=" + o.prob.n + (o.prob.sampleTo ? " · 训练至 " + o.prob.sampleTo : "") + "</span>" : "<span class='sub'>样本不足或无概率</span>";
      var sqRow = z.ftSealQuality ? ["封板质量", "<b class='" + (z.ftSealQuality.score >= 70 ? "up" : (z.ftSealQuality.score < 40 ? "down" : "")) + "'>" + z.ftSealQuality.score + "</b><span class='sub r'> 持续" + z.ftSealQuality.sealPct + "% · 开板" + z.ftSealQuality.avgBreakSec + "s · 封" + z.ftSealQuality.enterCount + "次</span>", "<span class='sub'>质量高 ≠ 次日概率高：强封次日涨停率更高，但开盘溢价也更高（开盘买收益更低）</span>"] : null;
      ztHtml = sheet([
        ["连板", (z.lbc || 1) + " 板", ""],
        ["首封", esc(z.firstSeal || "—"), ""],
        ["封单", yi(z.fund) + " 亿", ""],
        ["封板", o.sealType ? tag(o.sealType === "一字板" ? "risk" : (o.sealType === "T字板" ? "multi" : "seal"), o.sealType, SEAL_DEF[o.sealType]) : "—", ""],
        ["开板意图", z.tOpenIntent ? tag(z.tOpenIntent==="主动"?"risk":(z.tOpenIntent==="被动"?"seal":"multi"), z.tOpenIntent==="主动"?"⚠T字·出货":(z.tOpenIntent==="被动"?"✓T字·洗盘":"T字·不明"), tiTipD(z.tOpenIntent, z)) : "—", ""],
        sqRow,
        ["近一年涨停", z.lu244 != null ? z.lu244 + " 次" : "—<span class='sub'>（不在股性数据覆盖的股票池里）</span>", ""],
        ["次日概率（次日仍涨停）", p, ""]
      ].filter(Boolean)) + (o.leader ? "<div class='dnote'>龙头候选：" + esc((o.leader.roles || [o.leader.role]).join("/")) +
        (o.leader.concepts && o.leader.concepts.length ? " · " + esc(o.leader.concepts.join("/")) : "") + "</div>" : "");
      /* ★ 封板时刻时间轴（FTShare enterTimes/breakTimes） */
      if (z.ftEnterTimes && z.ftEnterTimes.length > 1) {
        var tlParts = [];
        var allEvents = [];
        z.ftEnterTimes.forEach(function(t) { allEvents.push({ t: t, type: "enter" }); });
        (z.ftBreakTimes || []).forEach(function(t) { allEvents.push({ t: t, type: "break" }); });
        allEvents.sort(function(a, b) { return a.t < b.t ? -1 : 1; });
        allEvents.forEach(function(e) {
          var cls = e.type === "enter" ? "up" : "down";
          var lbl = e.type === "enter" ? "封" : "炸";
          tlParts.push("<span class='" + cls + "' style='margin-right:4px'>" + lbl + " " + esc(e.t) + "</span>");
        });
        ztHtml += "<div class='dnote' style='margin-top:6px'><b>封板时序：</b>" + tlParts.join("") + "</div>";
      }
    }
    out.push("<h3>同日涨停/炸板</h3>" + ztHtml);

    var rs = LB ? (LB.reasons || []) : [];
    out.push("<h3>上榜原因</h3><ul class='drsn'>" + (rs.length
      ? rs.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("")
      : "<li class='sub'>" + (LB ? "—" : "今日未上榜，无上榜原因") + "</li>") + "</ul>");

    var cs = o.chains || [];
    out.push("<h3>所属产业链</h3><div class='dchains'>" + (cs.length
      ? cs.map(function (x) { return tag("chain", x); }).join("")
      : "<span class='sub'>池外（不在产业链预设里）</span>") + "</div>");

    out.push("<p class='dfoot'>榜单日 " + esc(dashDay(o.day)) +
      " · 净买含游资/其他席位；机构净买单列（orgNet），两者不可混说。</p>");
    return out.join("");
  }

  /** 给龙虎榜行绑「点开详情」：鼠标点击 + Enter/Space（键盘/无障碍），回调收到代码。 */
  function bindRows(tbl, onOpen) {
    if (!tbl || typeof onOpen !== "function") return;
    Array.prototype.forEach.call(tbl.querySelectorAll("tbody tr[data-code]"), function (tr) {
      function go(e) {
        if (e) {
          if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
        }
        onOpen(tr.getAttribute("data-code"));
      }
      tr.addEventListener("click", go);
      tr.addEventListener("keydown", go);
    });
  }

  /* 可点元素的**键盘等价**（2026-11-07）：Enter/Space 与 click 同一次动作。
   * 为什么放这里：lhb / limitup 两页共用 `<th>` 排序与"点名称定位"，两个页面各写一份必然漂移
   * （本仓在 sort_registry / pw_policy 上已经吃过一次亏）。 */
  function keyAct(el, fn) {
    if (!el || typeof fn !== "function") return;
    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); }
    });
  }
  /** 表头排序键：渲染完 `<th tabindex=0>` 之后调用一次；Space 要挡掉页面滚动。 */
  function wireSortKeys(tbl) {
    if (!tbl) return;
    Array.prototype.forEach.call(tbl.querySelectorAll("thead th[data-k]"), function (el) {
      keyAct(el, function () { el.click(); });
    });
  }

  /* ---------------- 营业部席位（按需；同一上榜原因下买/卖各 Top5） ----------------
   * 口径：`/api/lhb/seats` 按 TRADE_ID（= 上榜原因）分组；不同原因的金额不相加。
   * 失败与"没有席位"分开显示；10 分钟服务端缓存 + 本页按 code+day 复用一个结果。 */
  var seatCache = new Map(), seatSeq = 0;
  /** 游资/量化标签：只来自 `youzi_seats.js` 的公开名单精确命中；未命中返回空串（不猜）。
   *  游资类有 alias 时直接显示名号（如「章盟主」），没有则显示「游资」；量化显示「量化」。 */
  function seatTag(r) {
    if (!r || !r.youzi || !r.youzi.cats || !r.youzi.cats.length) return "";
    var cats = r.youzi.cats.slice().sort(function (a, b) { return a === "youzi" ? -1 : (b === "youzi" ? 1 : 0); });
    var low = r.youzi.conf === "C";   /* ★ 2026-11-30：C-低只作暗色提示，不生成人名、不进主表统计 */
    return cats.map(function (c) {
      var label = low ? ((c === "quant" ? "量化" : "游资") + "·低") : (c === "quant" ? "量化" : (r.youzi.alias || "游资"));
      var title = (c === "quant" ? "公开名单：量化" : ("公开名单：游资" + (r.youzi.alias ? " · " + r.youzi.alias : ""))) +
        "（" + r.youzi.version + "）" + (low ? " · 置信度 C-低（单项观测），只作提示" : "") + "；仅标签，不指认";
      return tag(low ? "lowconf" : (c === "quant" ? "quant" : "youzi"), label, title);
    }).join("");
  }
  function seatTable(title, rows, side) {
    var body = (rows || []).map(function (r) {
      var amt = side === "sell" ? r.sell : r.buy;
      return "<tr><td class='seatname' title='" + esc(r.name) + "'>" + esc(r.name) + seatTag(r) + "</td>" +
        "<td class='" + (side === "sell" ? "down" : "up") + "'>" + yi(amt) + "</td>" +
        "<td class='" + cls(r.net) + "'>" + (r.net == null ? "—" : (r.net > 0 ? "+" : "") + yi(r.net)) + "</td></tr>";
    }).join("");
    return "<div class='dseat'><div class='dseatTitle'>" + title + "</div><table class='seattbl'><thead><tr><th>营业部</th><th>" +
      (side === "sell" ? "卖出(亿)" : "买入(亿)") + "</th><th>净额(亿)</th></tr></thead><tbody>" +
      (body || "<tr><td colspan='3' class='sub'>—</td></tr>") + "</tbody></table></div>";
  }
  function renderSeatGroup(data, idx) {
    var box = $("dSeatBody");
    if (!box) return;
    var g = (data.groups || [])[idx];
    box.innerHTML = g ? seatTable("买入 Top5", g.buy, "buy") + seatTable("卖出 Top5", g.sell, "sell") : "";
  }
  function renderSeats(data) {
    var box = $("dSeats");
    if (!box) return;
    if (!data || !data.groups || !data.groups.length) {
      box.innerHTML = "<div class='dnote'>无席位明细（该股未上榜，或当日席位尚未发布）。" +
        (data && data.errors ? " · 取数失败：" + esc(data.errors.join("；")) : "") + "</div>";
      return;
    }
    var sel = data.groups.length > 1
      ? "<select id='dSeatReason' class='dsel' aria-label='选择上榜原因'>" +
        data.groups.map(function (g, i) {
          return "<option value='" + i + "'>" + esc(g.reason) + "（买 " + g.buy.length + " / 卖 " + g.sell.length + "）</option>";
        }).join("") + "</select>"
      : "";
    var yz = data.youzi || {}, ysum = (yz.aN || yz.cN) ? (" · 知名游资 <b>" + yz.aN + "</b> 席" + (yz.buyAB ? "（A/B 净买 " + yi(yz.buyAB) + " 亿）" : "") + (yz.cN ? " · 低置信 " + yz.cN : "")) : "";
    box.innerHTML = "<div class='dseatNote'>东财营业部明细 · 同一上榜原因下买/卖各 Top5 · 单位亿元 · 游资/量化标签及名号来自公开复盘名单（仅标签，不指认；未命中不标）" + ysum +
      (data.partial ? " · <b>部分取数失败</b>：" + esc((data.errors || []).join("；")) : "") + "</div>" +
      sel + "<div id='dSeatBody'></div>";
    renderSeatGroup(data, 0);
    var s = $("dSeatReason");
    if (s) s.addEventListener("change", function () { renderSeatGroup(data, parseInt(this.value, 10) || 0); });
  }
  function loadSeats(row, opt) {
    var seq = ++seatSeq;
    var day = (opt && opt.day) || "";
    function show(msg) { var b = $("dSeats"); if (b) b.innerHTML = "<div class='dnote'>" + esc(msg) + "</div>"; }
    if (opt && "lhb" in opt && !opt.lhb) return show((opt.lhbNote || "今日未上榜（不在同日龙虎榜）。") + "无席位明细。");   /* 不打注定空的上游请求（涨停池 96% 属这类） */
    if (!day) return show("缺少榜单日，无法取席位明细。");
    var key = day + "|" + row.code;
    var hit = seatCache.get(key);
    if (hit) { if (seq === seatSeq) renderSeats(hit); return; }
    fetch("/api/lhb/seats?day=" + encodeURIComponent(day) + "&code=" + encodeURIComponent(row.code),
      { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (seq !== seatSeq) return;
        if (!j || !j.ok) { show("席位取数失败：" + ((j && j.error) || "接口返回空")); return; }
        seatCache.set(key, j);
        renderSeats(j);
      })
      .catch(function (e) { if (seq === seatSeq) show("席位取数失败：" + (e && e.message ? e.message : e)); });
  }

  /** 分页窗口（纯函数，便于离线测）：把 page 夹到 [1, pages]，返回切片下标。
   *  手机端 10 行/页，避免 63 行塞进 70vh 的嵌套滚动区；桌面端不调用它（一次显示全部）。 */
  function pageWindow(total, page, size) {
    var n = Math.max(0, Math.floor(Number(total) || 0));
    var sz = Math.max(1, Math.floor(Number(size) || 10));
    var pages = Math.max(1, Math.ceil(n / sz));
    var p = Math.min(Math.max(1, Math.floor(Number(page) || 1)), pages);
    return { page: p, pages: pages, from: (p - 1) * sz, to: Math.min(n, p * sz), total: n, size: sz };
  }

  function isMobile() {
    try { return !!(window.matchMedia && window.matchMedia("(max-width:700px)").matches); }
    catch (e) { return typeof innerWidth === "number" && innerWidth <= 700; }
  }
  /** 手机分页切片；桌面（>700px）不分页，一次返回全部。 */
  function sliceRows(rows, page, size) {
    var list = rows || [];
    if (!isMobile()) return { rows: list, page: 1, pages: 1, total: list.length, mobile: false };
    var w = pageWindow(list.length, page, size);
    return { rows: list.slice(w.from, w.to), page: w.page, pages: w.pages, total: w.total, mobile: true };
  }
  /** 更新分页条：桌面或总数不超过一页时整体隐藏（不占位置）。 */
  function fillPager(box, info, prev, next, total, page, size) {
    if (!box) return;
    var w = pageWindow(total, page, size);
    var show = isMobile() && w.total > w.size;
    box.hidden = !show;
    if (!show) return;
    if (info) info.textContent = "共 " + w.total + " 只 · 第 " + w.page + " / " + w.pages + " 页";
    if (prev) prev.disabled = w.page <= 1;
    if (next) next.disabled = w.page >= w.pages;
  }
  /** 屏幕尺寸变化（手机↔桌面）后重画一次；防抖，避免 resize 风暴。 */
  function onResize(cb) {
    if (typeof cb !== "function") return;
    var t = null;
    window.addEventListener("resize", function () { clearTimeout(t); t = setTimeout(cb, 150); });
  }

  /** 列显隐配置：只接受当前表里真实存在的列键；`name` 固定显示（不给关）。
   *  存储格式 = 隐藏键数组（默认空 = 全显示；以后加列自动可见）。 */
  var COLS_KEY = "dsh_lhb_cols";
  function normCols(saved, keys) {
    var valid = {};
    (keys || []).forEach(function (k) { valid[k] = 1; });
    var out = {};
    (Array.isArray(saved) ? saved : []).forEach(function (k) {
      if (k && k !== "name" && valid[k]) out[k] = 1;
    });
    return out;
  }
  function loadCols(cols) {
    try {
      var keys = (cols || []).map(function (c) { return c.k; });
      return normCols(JSON.parse(localStorage.getItem(COLS_KEY) || "[]"), keys);
    } catch (e) { return {}; }
  }
  function saveCols(hide) {
    var keys = Object.keys(hide || {}).filter(function (k) { return k !== "name"; });
    try { localStorage.setItem(COLS_KEY, JSON.stringify(keys)); } catch (e) { /* 隐私模式 */ }
  }
  /** 把隐藏列设成 display:none；**手机上清掉 inline**（窄屏的列隐藏由 CSS 媒体查询负责，别被 inline 覆盖）。 */
  function applyColVis(tbl, cols, hide, mobile) {
    if (!tbl) return;
    var m = mobile == null ? isMobile() : mobile;
    (cols || []).forEach(function (c) {
      var d = (!m && c.k !== "name" && hide && hide[c.k]) ? "none" : "";
      Array.prototype.forEach.call(tbl.querySelectorAll("[data-k='" + c.k + "']"), function (el) { el.style.display = d; });
    }); if (!m) { var empty = tbl.querySelector("tbody td.empty"); if (empty) empty.colSpan = (cols || []).filter(function (c) { return c.k === "name" || !hide || !hide[c.k]; }).length; }
  }
  /** 工具栏「⚙ 列」弹层：复选框 + 重置；点外部/Esc 关闭。hide 对象就地改，onChange 负责存盘/重画。 */
  function wireCols(btn, pop, cols, hide, onChange, onReset) {
    if (!btn || !pop) return;
    var list = (cols || []).filter(function (c) { return c.k !== "name"; });
    pop.innerHTML = "<div class='colhead'>显示列（名称固定）<button type='button' class='btn colreset' id='colReset'>重置</button></div>" +
      "<div class='colhint'>⋮ 拖表头调顺序 · 拖右边缘调列宽 · 重置恢复全部</div>" +
      list.map(function (c) {
        return "<label class='colitem'><input type='checkbox' data-k='" + esc(c.k) + "'" + (hide[c.k] ? "" : " checked") + "> " + esc(c.t) + "</label>";
      }).join("");
    function sync() { list.forEach(function (c) { var x = pop.querySelector("input[data-k='" + c.k + "']"); if (x) x.checked = !hide[c.k]; }); }
    function close() { pop.hidden = true; btn.setAttribute("aria-expanded", "false"); }
    function open() { pop.hidden = false; btn.setAttribute("aria-expanded", "true"); }
    pop.addEventListener("change", function (e) {
      var k = e.target.getAttribute("data-k");
      if (!k) return;
      if (e.target.checked) delete hide[k]; else hide[k] = 1;
      if (onChange) onChange();
    });
    var rst = pop.querySelector("#colReset");
    if (rst) rst.addEventListener("click", function () { list.forEach(function (c) { delete hide[c.k]; }); sync(); if (onReset) onReset(); else if (onChange) onChange(); });
    btn.addEventListener("click", function (e) { e.stopPropagation(); if (pop.hidden) open(); else close(); });
    document.addEventListener("click", function (e) { if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) close(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !pop.hidden) close(); });
  }

  /* ---------------- 列宽 / 列顺序（桌面） ----------------
   * 存储 `dsh_lhb_layout = {order:[key…], widths:{key:百分比}}`；只接受真实列键。
   * 宽度按百分比存：容器宽度变化（窗口缩放）时比例保持，不会把列挤成 0。 */
  var LAYOUT_KEY = "dsh_lhb_layout";
  function normOrder(saved, keys) {
    var valid = {}, out = [];
    (keys || []).forEach(function (k) { valid[k] = 1; });
    (Array.isArray(saved) ? saved : []).forEach(function (k) {
      if (valid[k] && out.indexOf(k) < 0) out.push(k);
    });
    (keys || []).forEach(function (k) { if (out.indexOf(k) < 0) out.push(k); });
    return out;
  }
  function normWidths(saved, keys) {
    var valid = {}, out = {};
    (keys || []).forEach(function (k) { valid[k] = 1; });
    Object.keys(saved || {}).forEach(function (k) {
      var n = Number(saved[k]);
      if (valid[k] && isFinite(n) && n >= 3 && n <= 60) out[k] = Math.round(n * 10) / 10;
    });
    return out;
  }
  function loadLayout(cols) {
    var keys = (cols || []).map(function (c) { return c.k; });
    try {
      var j = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}");
      return { order: normOrder(j.order, keys), widths: normWidths(j.widths, keys) };
    } catch (e) { return { order: normOrder(null, keys), widths: {} }; }
  }
  function saveLayout(order, widths) {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify({ order: order || [], widths: widths || {} })); } catch (e) { /* 隐私模式 */ }
  }
  function orderCols(cols, order) {
    var map = {}, out = [];
    (cols || []).forEach(function (c) { map[c.k] = c; });
    (order || []).forEach(function (k) { if (map[k] && out.indexOf(map[k]) < 0) out.push(map[k]); });
    (cols || []).forEach(function (c) { if (out.indexOf(c) < 0) out.push(c); });
    return out;
  }
  function applyWidths(tbl, cols, widths) {
    if (!tbl) return;
    var any = Object.keys(widths || {}).length > 0;
    tbl.style.tableLayout = any ? "fixed" : "";
    (cols || []).forEach(function (c) {
      var th = tbl.querySelector("th[data-k='" + c.k + "']");
      if (th) th.style.width = widths && widths[c.k] != null ? widths[c.k] + "%" : "";
    });
  }
  /** 给表头加「拖宽 / 拖顺序」手柄；DOM 每次重画都是新的，所以每次渲染后调用一次。 */
  function wireColLayout(tbl, cols, order, widths, onChange) {
    if (!tbl) return;
    applyWidths(tbl, cols, widths);
    var dragKey = null;
    Array.prototype.forEach.call(tbl.querySelectorAll("thead th"), function (th) {
      var k = th.getAttribute("data-k");
      if (!k) return;
      var dh = document.createElement("span");
      dh.className = "dragh"; dh.draggable = true; dh.title = "拖动调整列顺序"; dh.textContent = "⋮";
      var res = document.createElement("span");
      res.className = "colres"; res.title = "拖动调整列宽";
      th.appendChild(dh); th.appendChild(res);
      dh.addEventListener("click", function (e) { e.stopPropagation(); });
      dh.addEventListener("dragstart", function (e) {
        dragKey = k; th.classList.add("dragging");
        try { e.dataTransfer.setData("text/plain", k); e.dataTransfer.effectAllowed = "move"; } catch (x) { /* 老浏览器 */ }
      });
      dh.addEventListener("dragend", function () { th.classList.remove("dragging"); dragKey = null; });
      th.addEventListener("dragover", function (e) { if (dragKey && dragKey !== k) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } });
      th.addEventListener("drop", function (e) {
        e.preventDefault();
        if (!dragKey || dragKey === k) return;
        var from = order.indexOf(dragKey), to = order.indexOf(k);
        if (from < 0 || to < 0) return;
        order.splice(from, 1); order.splice(to, 0, dragKey);
        dragKey = null;
        if (onChange) onChange(true);
      });
      res.addEventListener("click", function (e) { e.stopPropagation(); });
      res.addEventListener("mousedown", function (e) {
        e.preventDefault(); e.stopPropagation();
        var startX = e.clientX, startW = th.getBoundingClientRect().width, tblW = tbl.getBoundingClientRect().width;
        function move(ev) {
          var w = Math.max(50, Math.min(tblW - 80, startW + (ev.clientX - startX)));
          widths[k] = Math.round(w / tblW * 1000) / 10;
          th.style.width = widths[k] + "%";
          tbl.style.tableLayout = "fixed";
        }
        function up() {
          document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up);
          if (onChange) onChange(false);
        }
        document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
      });
    });
  }

  var lastFocus = null;
  function open(row, opt) {
    var box = $("lhbDrawer"), mask = $("lhbMask"), body = $("dBody");
    var nm = $("dName"), cd = $("dCode");
    if (!box || !mask || !body || !nm || !cd || !row) return;
    var o = opt || {};
    lastFocus = document.activeElement;
    nm.textContent = row.name || "";
    cd.textContent = row.code || "";
    body.innerHTML = drawerHtml(row, o);
    loadSeats(row, o);
    if (window.LhbSpark) window.LhbSpark.load(row);   /* ★ P2.3：近30日走势缩略图（见 lhb_spark.js） */
    mask.hidden = false;
    box.hidden = false;
    box.setAttribute("aria-hidden", "false");
    document.body.classList.add("drawerOpen");
    var c = $("dClose");
    if (c && c.focus) c.focus();
  }
  function close() {
    var box = $("lhbDrawer"), mask = $("lhbMask"), body = $("dBody");
    if (!box || !mask) return;
    seatSeq++;   /* 让在途的席位请求回来后不再写已关闭的抽屉 */
    if (window.LhbSpark) window.LhbSpark.reset();   /* 让在途的走势请求回来后不再写已关闭的抽屉 */
    box.hidden = true;
    mask.hidden = true;
    box.setAttribute("aria-hidden", "true");
    if (body) body.innerHTML = "";
    document.body.classList.remove("drawerOpen");
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) { /* 元素已不在 */ } }
    lastFocus = null;
  }
  function bind() {
    var box = $("lhbDrawer"), mask = $("lhbMask"), c = $("dClose");
    if (!box || !mask) return;
    if (c) c.addEventListener("click", close);
    mask.addEventListener("click", close);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !box.hidden) close();
    });
  }
  bind();

  window.LhbDetail = { summary: summary, kpis: kpis, seriesHead: seriesHead, seriesRows: seriesRows, fillSeries: fillSeries,
    drawerHtml: drawerHtml, bindRows: bindRows, open: open, close: close, pageWindow: pageWindow,
    isMobile: isMobile, sliceRows: sliceRows, fillPager: fillPager, onResize: onResize,
    normCols: normCols, loadCols: loadCols, saveCols: saveCols, applyColVis: applyColVis, wireCols: wireCols,
    normOrder: normOrder, normWidths: normWidths, loadLayout: loadLayout, saveLayout: saveLayout,
    orderCols: orderCols, applyWidths: applyWidths, wireColLayout: wireColLayout,
    dashDay: dashDay, keyAct: keyAct, wireSortKeys: wireSortKeys,
    sealRatio: sealRatio, toLimit: toLimit, netRatio: netRatio,
    tiDetail: tiDetailD, tiTip: tiTipD, SEAL_DEF: SEAL_DEF,
    CHAIN: CHAIN, buildChainMap: buildChainMap, chainsOf: chainsOf };
})();
