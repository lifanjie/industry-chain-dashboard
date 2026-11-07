/* =============================================================================
 * lhb_app.js — 「龙虎榜 / 涨停板晋级看板」页面逻辑（2026-11-06 新增）
 *
 * 只做三件事：① 取 `/api/lhb`（服务端 60s 缓存，取数与聚合在 src/fetch/lhb_live.js）；
 * ② 渲染（连板梯队 / 晋级漏斗 / 晋级概念 / 涨停池 / 炸板池 / 龙虎榜 / 近 5 日情绪）；
 * ③ 交互（搜索、筛选、点列排序、概念下钻、60s 自动刷新、深浅色）。
 *
 * 口径不在本文件里发明：晋级 = 昨日第 N 板今天走到 N+1 板（`promoted` 由服务端算好并下传），
 * 封板率 = 涨停 ÷（涨停 + 炸板）。本文件只负责显示，避免"前端又算一遍"的漂移。
 * ==========================================================================*/
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  /* 页面模式：/lhb（龙虎榜）与 /limitup（涨停板）共用本脚本，只渲染本页存在的挂载点。 */
  var PAGE = (document.body && document.body.getAttribute("data-lhb-page")) || "all";
  var LS = (function () { try { return window.localStorage; } catch (e) { return null; } })();

  var S = {
    data: null, loading: false, q: "", onlyProm: false, onlyHigh: false, flt: "", page: 1, pageSize: 10, hideCols: {}, colOrder: [], colW: {},
    mode: "chain", concept: null, ldTab: "market", lead: {}, leadWhy: {}, probTable: [],
    cross: { zt: {}, zb: {}, lhb: {}, sameDay: false },
    sort: {
      zt: { k: "lbc", d: -1 }, zb: { k: "breakCnt", d: -1 }, lhb: { k: "net", d: -1 },
      series: { k: "date", d: -1 }
    }
  };

  /* ---------------- 小工具 ---------------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function nf(v, d) { var n = num(v); return n == null ? "—" : n.toFixed(d == null ? 2 : d); }
  function yi(v) { var n = num(v); if (n == null) return "—"; var s = (n / 1e8).toFixed(2); return s === "-0.00" ? "0.00" : s; }
  function pct(v, d) { var n = num(v); return n == null ? "—" : (n > 0 ? "+" : "") + n.toFixed(d == null ? 2 : d) + "%"; }
  function cls(v) { var n = num(v); return n == null ? "" : (n > 0 ? "up" : (n < 0 ? "down" : "flat")); }
  function nz(v) { return v == null ? "—" : v; }
  function tag(kind, text, title) {
    return "<span class='tag " + kind + "'" + (title ? " title='" + esc(title) + "'" : "") + ">" + esc(text) + "</span>";
  }
  /* 封板类型：优先用服务端算好的 `sealType`（同花顺 `limit_up_type` + 首封/末封/开板兜底，
   * 唯一实现是 `lhb_analysis.sealTypeOf`）；页面只做兜底显示，不重造口径。 */
  var SEAL_DEF = { "一字板": "一字板：09:25竞价封死未开。买方极强卖方惜售，次日追入难。判定：首封=末封=09:25且炸板0",
    "T字板": "T字板：09:25封后盘中被砸开又回封。有可成交窗口，打板族主要目标。判定：首封09:25、末封更晚或炸板≥1",
    "换手板": "换手板：盘中充分换手后封板(含尾盘封)。筹码交换充分，分歧转一致" };
  var TI_D={"主动":"主动开板(≥2项出货:开板多·成功率低·高换手·尾盘回封·封单薄)⚠","被动":"被动开板(≥2项洗盘:单次开板·成功率高·低换手·早盘回封·封单厚)⚠","中性":"意图不明确(特征不足2项)⚠"};
  function sealType(r) {
    if (!r) return null;
    if (r.sealType) return r.sealType;
    var raw = String(r.limitUpType || r.qType || r.type || "");
    if (/一字/.test(raw)) return "一字板";
    if (/T字/i.test(raw)) return "T字板";
    if (/换手/.test(raw)) return "换手板";
    var first = r.firstSeal, last = r.lastSeal;
    var open = r.breakCnt != null ? r.breakCnt : r.openNum;
    if (first === "09:25" && last === "09:25" && !open) return "一字板";
    if (first === "09:25" && ((last && last !== "09:25") || (open || 0) >= 1)) return "T字板";
    return first ? "换手板" : null;
  }
  function whyOf(code) { return S.leadWhy[code] || null; }
  /* `dashDay` 的唯一实现在 lhb_detail.js（本页两处调用都走它，别再各写一份）。 */
  function dashDay(s) { return window.LhbDetail ? window.LhbDetail.dashDay(s) : String(s || "—"); }
  /* ---------------- 产业链映射：由 lhb_detail.js 建一份，本页只读 ----------------
   * （两页共用同一个 map；本文件不再自己扫 PRESETS，避免 /lhb 与 /limitup 各算一份） */
  var CHAIN = (window.LhbDetail && window.LhbDetail.CHAIN) || { of: {}, label: {} };
  function chainsOf(code) { return window.LhbDetail ? window.LhbDetail.chainsOf(code) : []; }
  /* ---------------- 交叉身份（同一只票在两张榜上） ---------------- */
  function crossMaps() {
    var d = S.data, out = { zt: {}, zb: {}, lhb: {}, sameDay: false };
    if (!d || !d.ok) return out;
    ((d.zt && d.zt.rows) || []).forEach(function (r) { out.zt[r.code] = r; });
    ((d.zb && d.zb.rows) || []).forEach(function (r) { out.zb[r.code] = r; });
    out.sameDay = !!(d.lhb && d.lhb.sameDay);
    if (out.sameDay) ((d.lhb.rows) || []).forEach(function (r) { out.lhb[r.code] = r; });
    return out;
  }
  /* 涨停池行：N天M板（上游 `zttj.days/ct`，不是前端自己数的）+ 今日同时上榜 + 封板类型 + 未入候选原因 */
  function ztBadges(r) {
    var out = "", z = r.ztStat;
    if (z && z.days > z.ct && z.ct >= 2) {
      out += tag("multi", z.days + "天" + z.ct + "板",
        "近 " + z.days + " 个交易日涨停 " + z.ct + " 次（当前 " + r.lbc + " 连板；不是连续 " + z.ct + " 天）");
    }
    if (S.cross.sameDay && S.cross.lhb[r.code]) out += tag("lhb", "上榜", "今日同时上龙虎榜");
    var L = leadOf(r.code);
    if (L) out += tag("lead", "👑", "龙头候选：" + (L.roles || []).join("/") +
      ((L.concepts && L.concepts.length) ? " · " + L.concepts.join("/") : (L.concept ? " · " + L.concept : "")));
    var st = sealType(r);
    if (st) out += tag(st==="一字板"?"risk":(st==="T字板"?"multi":"seal"),st,SEAL_DEF[st]);
    var ti=r.tOpenIntent; if(ti&&TI_D[ti]) out+=tag(ti==="主动"?"risk":(ti==="被动"?"seal":"multi"),ti==="主动"?"⚠主动":(ti==="被动"?"✓被动":"中性"),TI_D[ti]);
    if(r.ftSealValue!=null) out+=tag("seal","💰"+(r.ftSealValue/1e8).toFixed(2)+"亿","FTShare封单"+(r.ftBreakCount!=null?"·炸板"+r.ftBreakCount:"")+(r.ftFirstSeal?"·首封"+r.ftFirstSeal:""));
    if(r.ftTopBuyers&&r.ftTopBuyers.length) out+=tag("lhb","🏛FT榜","FT龙虎榜买1 "+(r.ftTopBuyers[0].net/1e4).toFixed(0)+"万");
    if(r.ladderPos==="最高板") out+=tag("lead","🏔最高板","当日连板高度最高"); else if(r.ladderPos==="第二梯队") out+=tag("multi","📈第二梯队","仅次于最高板");
    if(r.themeWidth!=null&&r.themeWidth>=3) out+=tag(r.themeWidth>=5?"lead":"multi",r.themeWidth>=5?"🔥强联动"+r.themeWidth:"🔗联动"+r.themeWidth,"所属题材当日涨停家数");
    var W = whyOf(r.code);
    if (W && !W.in && (r.lbc || 0) >= 2) out += tag("risk", "未入候选", (W.why || []).join("；"));
    return out;
  }
  function zbBadges(r) {
    return (S.cross.sameDay && S.cross.lhb[r.code]) ? tag("lhb", "上榜", "今日同时上龙虎榜") : "";
  }
  /* 涨停原因（同花顺）：不新增列，压在名称下方一行；完全取不到就不写"—"，由表头备注说明覆盖率 */
  function reasonHtml(r) {
    if (!r.reason) return "";
    var full = r.reason;
    var short = r.reason.length > 26 ? r.reason.slice(0, 26) + "…" : r.reason;
    return "<span class='rsn' title='" + esc(full) + "'>" + esc(short) + "</span>";
  }
  function reasonTag(r) {
    var t = String((r && r.reason) || "").split("+").map(function (x) { return x.trim(); }).filter(Boolean);
    return t.length ? t[0] : "未分类";
  }
  function analysis() { return (S.data && S.data.analysis) || null; }
  function leadOf(code) { return S.lead[code] || null; }
  /* 龙虎榜行：它今天是不是涨停 / 炸板（只有同日榜单才标） */
  function lhbBadges(r) {
    if (!S.cross.sameDay) return "";
    var z = S.cross.zt[r.code];
    if (z) return tag("zt", z.lbc > 1 ? "涨停" + z.lbc + "板" : "涨停", "今日同时涨停");
    if (S.cross.zb[r.code]) return tag("zb", "炸板", "今日涨停被打开（炸板池）");
    return "";
  }
  /* ---------------- 表格框架 ---------------- */
  var COLS = {
    zt: [
      { k: "code", t: "代码", w: "name", fmt: function (r) { return "<span class='code'>" + esc(r.code) + "</span>"; } },
      { k: "name", t: "名称", fmt: function (r) { return "<b>" + esc(r.name) + "</b>" + ztBadges(r) + reasonHtml(r); } },
      { k: "ind", t: "行业", fmt: function (r) { return esc(r.ind || "—"); } },
      { k: "chain", t: "产业链", fmt: function (r) { var c = chainsOf(r.code); return c.length ? c.map(function (x) { return "<span class='tag chain'>" + esc(x) + "</span>"; }).join("") : "<span class='sub'>—</span>"; } },
      { k: "lbc", t: "板数", fmt: function (r) { return "<span class='lbc l" + (r.lbc >= 4 ? 4 : r.lbc) + "'>" + r.lbc + "板</span>"; } },
      { k: "pct", t: "涨幅", fmt: function (r) { return "<span class='" + cls(r.pct) + "'>" + pct(r.pct) + "</span>"; } },
      { k: "price", t: "现价", fmt: function (r) { return nf(r.price); } },
      { k: "fund", t: "封单(亿)", fmt: function (r) { return "<span class='up'>" + yi(r.fund) + "</span>"; } },
      { k: "seal", t: "封单/流通", fmt: function (r) { var v = LhbDetail.sealRatio(r); return v == null ? "—" : nf(v, 2) + "%"; } },
      { k: "prob", t: "次日概率", fmt: function (r) { return probCell(r); } },
      { k: "amount", t: "成交(亿)", fmt: function (r) { return yi(r.amount); } },
      { k: "turnover", t: "换手", fmt: function (r) { return nf(r.turnover) + "%"; } },
      { k: "firstSeal", t: "首封", fmt: function (r) { return esc(r.firstSeal || "—"); } },
      { k: "breakCnt", t: "炸板", fmt: function (r) { return r.breakCnt ? "<span class='down'>" + r.breakCnt + "</span>" : "0"; } },
      { k: "promoted", t: "晋级", fmt: function (r) { return r.promoted ? "<span class='tag prom'>晋级</span>" : "<span class='sub'>—</span>"; } }
    ],
    zb: [
      { k: "code", t: "代码", fmt: function (r) { return "<span class='code'>" + esc(r.code) + "</span>"; } },
      { k: "name", t: "名称", fmt: function (r) { return "<b>" + esc(r.name) + "</b>" + zbBadges(r); } },
      { k: "ind", t: "行业", fmt: function (r) { return esc(r.ind || "—"); } },
      { k: "pct", t: "涨幅", fmt: function (r) { return "<span class='" + cls(r.pct) + "'>" + pct(r.pct) + "</span>"; } },
      { k: "price", t: "现价", fmt: function (r) { return nf(r.price); } },
      { k: "toLimit", t: "距涨停", fmt: function (r) {
        var v = LhbDetail.toLimit(r);
        return v == null ? "—" : "<span class='sub' title='" + esc("涨停价 " + nf(r.ztp) + "（现价 " + nf(r.price) + "）") + "'>" + v.toFixed(2) + "%</span>";
      } },
      { k: "breakCnt", t: "炸板次数", fmt: function (r) { return "<b class='down'>" + (r.breakCnt || 0) + "</b>"; } },
      { k: "amount", t: "成交(亿)", fmt: function (r) { return yi(r.amount); } },
      { k: "turnover", t: "换手", fmt: function (r) { return nf(r.turnover) + "%"; } },
      { k: "amplitude", t: "振幅", fmt: function (r) { return nf(r.amplitude) + "%"; } },
      { k: "firstSeal", t: "首封", fmt: function (r) { return esc(r.firstSeal || "—"); } }
    ],
    lhb: [
      { k: "code", t: "代码", fmt: function (r) { return "<span class='code'>" + esc(r.code) + "</span>"; } },
      { k: "name", t: "名称", fmt: function (r) { return lhbNameCell(r); } },
      { k: "net", t: "净买(亿)", fmt: function (r) {
        var v = LhbDetail.netRatio(r);
        return "<b class='" + cls(r.net) + "'>" + yi(r.net) + "</b>" +
          (v == null ? "" : "<span class='sub r' title='净买额 ÷ 榜内成交额'>" + (v > 0 ? "+" : "") + v.toFixed(1) + "%</span>");
      } },
      { k: "buy", t: "买入(亿)", fmt: function (r) { return yi(r.buy); } },
      { k: "sell", t: "卖出(亿)", fmt: function (r) { return yi(r.sell); } },
      { k: "dealAmt", t: "榜内成交(亿)", fmt: function (r) { return yi(r.dealAmt); } },
      { k: "pct", t: "涨跌幅", fmt: function (r) { return "<span class='" + cls(r.pct) + "'>" + pct(r.pct) + "</span>"; } },
      { k: "turnover", t: "换手", fmt: function (r) { return nf(r.turnover) + "%"; } },
      { k: "orgNet", t: "机构净买(亿)", fmt: function (r) {
        return r.orgNet == null ? "—" : "<span class='" + cls(r.orgNet) + "'>" + yi(r.orgNet) + "</span>" +
          (r.orgSeats ? "<span class='sub r' title='机构买卖席位数'>" + r.orgSeats + "席</span>" : "");
      } },
      { k: "reasons", t: "上榜原因", fmt: function (r) { var t = (r.reasons || []).join("；"); return "<span class='sub' title='" + esc(t) + "'>" + esc(t.length > 26 ? t.slice(0, 26) + "…" : t) + "</span>"; } }
    ],
    series: [
      { k: "date", t: "交易日", fmt: function (r) { return esc(r.date) + (r.missing ? " " + tag("miss", "取数失败", "该日涨停池/炸板池取数失败：留空，不当成 0 家") : ""); } },
      { k: "zt", t: "涨停", fmt: function (r) { return nz(r.zt); } },
      { k: "zb", t: "炸板", fmt: function (r) { return nz(r.zb); } },
      { k: "sealRate", t: "封板率", fmt: function (r) { return r.sealRate == null ? "—" : (r.sealRate * 100).toFixed(1) + "%"; } },
      { k: "baseN", t: "昨日基数", fmt: function (r) { return nz(r.baseN); } },
      { k: "promN", t: "晋级", fmt: function (r) { return nz(r.promN); } },
      { k: "promRate", t: "晋级率", fmt: function (r) { return r.promRate == null ? "—" : (r.promRate * 100).toFixed(1) + "%"; } }
    ]
  };
  S.hideCols = window.LhbDetail ? window.LhbDetail.loadCols(COLS.lhb) : {};
  var lay = window.LhbDetail ? window.LhbDetail.loadLayout(COLS.lhb) : { order: COLS.lhb.map(function (c) { return c.k; }), widths: {} };
  S.colOrder = lay.order; S.colW = lay.widths;

  function sortVal(r, k) {
    if (k === "chain") return chainsOf(r.code).join(",");
    if (k === "seal") return LhbDetail.sealRatio(r);
    if (k === "toLimit") return LhbDetail.toLimit(r);
    if (k === "reasons") return (r.reasons || []).join("；");
    var v = r[k];
    if (typeof v === "boolean") return v ? 1 : 0;
    return v == null ? null : v;
  }
  /* ⚠ 缺失值一律排最后（无论升/降序）：否则「机构净卖」按升序排时，`orgNet=null` 的票会顶到最前面
   *   ——那读起来像"机构净卖最多"，其实是"没有机构数据"。 */
  function sortRows(rows, st) {
    var k = st.k, d = st.d;
    return rows.slice().sort(function (a, b) {
      var x = sortVal(a, k), y = sortVal(b, k);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      if (typeof x === "string" || typeof y === "string") return d * String(x).localeCompare(String(y), "zh-CN");
      return d * (x === y ? 0 : (x < y ? -1 : 1));
    });
  }
  /* 龙虎榜名称格：桌面保持一行；手机上把代码 / 上榜原因 / 机构净买压进名称下方（列在窄屏被隐藏），
   * 这样 390px 宽只需要「名称 · 净买 · 涨跌幅」三列即可读完，不用横向拖。 */
  function lhbNameCell(r) {
    var rs = (r.reasons || []).join("；");
    var short = rs.length > 30 ? rs.slice(0, 30) + "…" : rs;
    var org = num(r.orgNet) == null ? "" : "<span class='mob-org " + cls(r.orgNet) + "'>机构 " + (r.orgNet > 0 ? "+" : "") + yi(r.orgNet) + "亿</span>";
    return "<b>" + esc(r.name) + "</b>" + lhbBadges(r) +
      "<span class='mob-sub'>" + esc(r.code) + "</span>" +
      (short ? "<span class='mob-rsn' title='" + esc(rs) + "'>" + esc(short) + "</span>" : "") + org;
  }
  function renderTable(tbl, kind, rows, emptyText) {
    if (!tbl) return;
    var cols = kind === "lhb" && window.LhbDetail ? window.LhbDetail.orderCols(COLS[kind], S.colOrder) : COLS[kind], st = S.sort[kind];
    var th = "<tr>" + cols.map(function (c) {
      var on = c.k === st.k;
      var ar = on ? (st.d < 0 ? "▼" : "▲") : "";
      var as = on ? (st.d < 0 ? "descending" : "ascending") : "none";
      return "<th class='c-" + c.k + "' data-k='" + c.k + "' tabindex='0' aria-sort='" + as + "' title='点击或按 Enter 按 " + esc(c.t) + " 排序'>" + esc(c.t) + "<span class='ar'>" + ar + "</span></th>";
    }).join("") + "</tr>";
    var tb = rows.length ? rows.map(function (r) {
      /* 龙虎榜行可点开详情：`data-code` 给事件绑定用，键盘 Enter/Space 同效（见 bindLhbRows） */
      var trAttr = kind === "lhb" ? " data-code='" + esc(r.code) + "' tabindex='0' title='点击查看详情'" : "";
      return "<tr" + trAttr + ">" + cols.map(function (c) { return "<td class='c-" + c.k + "' data-k='" + c.k + "'>" + c.fmt(r) + "</td>"; }).join("") + "</tr>";
    }).join("") : "<tr><td colspan='" + cols.length + "' class='empty'>" + esc(emptyText || "没有符合条件的标的") + "</td></tr>";
    tbl.querySelector("thead").innerHTML = th;
    tbl.querySelector("tbody").innerHTML = tb;
    Array.prototype.forEach.call(tbl.querySelectorAll("thead th"), function (el) {
      el.addEventListener("click", function () {
        var k = el.getAttribute("data-k");
        if (st.k === k) st.d = -st.d; else { st.k = k; st.d = (k === "name" || k === "code" || k === "ind" || k === "chain" || k === "firstSeal" || k === "reasons" || k === "toLimit") ? 1 : -1; }
        S.page = 1; renderAll();
      });
    });
    if (window.LhbDetail) window.LhbDetail.wireSortKeys(tbl);
    if (kind === "lhb" && window.LhbDetail) {
      window.LhbDetail.applyColVis(tbl, cols, S.hideCols);
      window.LhbDetail.wireColLayout(tbl, cols, S.colOrder, S.colW, function (rerender) {
        window.LhbDetail.saveLayout(S.colOrder, S.colW);
        if (rerender) renderAll();
      });
    }
  }
  /* ---------------- 过滤 ---------------- */
  /* 龙虎榜行的行业：榜单接口不自带，同日涨停池里有就借过来（不同日不硬编） */
  function indOf(r) {
    var z = S.cross && S.cross.zt && S.cross.zt[r.code];
    return (r && r.ind) || (z && z.ind) || "";
  }
  function matchQ(r) {
    if (!S.q) return true;
    var q = S.q.toLowerCase();
    var hay = [r.code, r.name, indOf(r), r.reason, (r.reasons || []).join(" "), chainsOf(r.code).join(" ")].join(" ").toLowerCase();
    return hay.indexOf(q) >= 0;
  }
  var FLT = { "": "全部", netBuy: "净买", netSell: "净卖", orgBuy: "机构净买", orgSell: "机构净卖" };
  function lhbRows() {
    var rows = ((S.data && S.data.lhb && S.data.lhb.rows) || []).filter(matchQ);
    /* 单一筛选（互斥）：
     * 「净买/净卖」看 **net**（含游资/其他席位）；「机构净买/净卖」看 **orgNet**（唯一机构口径）。
     * `orgNet == null` 是**没有机构数据**，不是"净买为 0" ⇒ 两个机构筛都不收它。 */
    if (S.flt === "netBuy") rows = rows.filter(function (r) { return num(r.net) != null && r.net > 0; });
    else if (S.flt === "netSell") rows = rows.filter(function (r) { return num(r.net) != null && r.net < 0; });
    else if (S.flt === "orgBuy") rows = rows.filter(function (r) { return num(r.orgNet) != null && r.orgNet > 0; });
    else if (S.flt === "orgSell") rows = rows.filter(function (r) { return num(r.orgNet) != null && r.orgNet < 0; });
    return rows;
  }
  function ztRows() {
    var rows = ((S.data && S.data.zt && S.data.zt.rows) || []).filter(matchQ);
    if (S.onlyProm) rows = rows.filter(function (r) { return r.promoted; });
    if (S.onlyHigh) rows = rows.filter(function (r) { return r.lbc >= 2; });
    if (S.concept) rows = rows.filter(function (r) {
      if (S.concept.mode === "ind") return (r.ind || "—") === S.concept.key;
      if (S.concept.mode === "reason") return reasonTag(r) === S.concept.key;
      var ks = CHAIN.of[r.code] || [];
      return S.concept.key === "__none" ? !ks.length : ks.indexOf(S.concept.key) >= 0;
    });
    return rows;
  }
  function zbRows() { return ((S.data && S.data.zb && S.data.zb.rows) || []).filter(matchQ); }

  /* ---------------- 渲染：梯队 / 漏斗 / 概念 ---------------- */
  function renderLadder() {
    var box = $("ladder");
    var rows = ((S.data && S.data.zt && S.data.zt.rows) || []);
    if (!rows.length) { box.innerHTML = "<div class='empty'>没有涨停数据（盘中 09:25 前或休市）</div>"; $("ladderNote").textContent = ""; return; }
    var max = rows.reduce(function (m, r) { return Math.max(m, r.lbc); }, 0);
    var groups = [];
    for (var h = max; h >= 1; h--) {
      var g = rows.filter(function (r) { return r.lbc === h; });
      if (!g.length) continue;
      g.sort(function (a, b) { return (b.fund || 0) - (a.fund || 0); });
      /* 每档最多铺 20 只（按封单降序）：1 板常有 60+ 只，全铺出来会把整页拉得很长（用户点名的「别太密集」）。
       * 剩下的靠档位标题的「N 只」+ 下方涨停池表（可搜索/排序）查看 —— 不是把它们丢掉。 */
      var shown = g.slice(0, 20);
      groups.push("<div class='rung'><div class='h h" + (h >= 4 ? 4 : h) + "'>" + h + " 板<br><span class='sub'>" + g.length + " 只</span></div><div class='names'>" +
        shown.map(function (r) {
          return "<span class='stk" + (r.promoted ? " prom" : "") + "' data-code='" + esc(r.code) + "' tabindex='0' role='button' title='" + esc(r.ind || "") + " · 封单 " + yi(r.fund) + " 亿 · 首封 " + esc(r.firstSeal || "—") + (r.promoted ? " · 晋级" : "") + "（点击或按 Enter 在涨停池定位）" + "'>" +
            "<b>" + esc(r.name) + "</b><span class='c'>" + esc(r.code) + "</span><span class='f'>" + yi(r.fund) + "亿</span></span>";
        }).join("") + (g.length > shown.length ? "<span class='stk more' title='其余 " + (g.length - shown.length) + " 只见下方涨停池'>+" + (g.length - shown.length) + " 只…</span>" : "") + "</div></div>");
    }
    box.innerHTML = groups.join("");
    $("ladderNote").textContent = "最高 " + max + " 板 · 共 " + rows.length + " 只（点名称可在下表定位）";
    Array.prototype.forEach.call(box.querySelectorAll(".stk"), function (el) {
      var go = function () {
        var c = el.getAttribute("data-code");
        S.q = c; $("q").value = c; renderAll();
      };
      el.addEventListener("click", go);
      /* 梯队名称可点 ⇒ 键盘同效（role=button 在生成时已给），与龙虎榜行/龙头表同一口径。 */
      if (window.LhbDetail) window.LhbDetail.keyAct(el, go);
    });
  }
  function renderProm() {
    var box = $("promBox"), d = S.data;
    if (!d || !d.stats || !d.stats.prom) { box.innerHTML = "<div class='empty'>没有晋级数据</div>"; return; }
    var p = d.stats.prom, out = [];
    if (p.prevMissing) {
      /* 取不到昨日池时 base/hit 都是 null —— 不许把它画成 0%，也不许把「算不了」说成「没有晋级」 */
      box.innerHTML = "<div class='empty'>昨日涨停池取数失败 ⇒ 晋级率、新首板、断板都算不了（已如实留空，不拿 0 冒充）</div>";
      return;
    }
    out.push("<div class='promrow'><span class='lv'>合计</span><div class='bar'><i class='" + (p.rate >= 0.25 ? "hot" : "") + "' style='width:" + (p.rate == null ? 0 : Math.min(100, p.rate * 100).toFixed(1)) + "%'></i></div><span class='n'>" + p.hit + " / " + p.base + " · " + (p.rate == null ? "—" : (p.rate * 100).toFixed(1) + "%") + "</span></div>");
    (p.byLbc || []).forEach(function (b) {
      var r = b.n ? b.promoted / b.n : null;
      out.push("<div class='promrow'><span class='lv'>" + b.lbc + " 板 → " + (b.lbc + 1) + " 板</span><div class='bar'><i style='width:" + (r == null ? 0 : Math.min(100, r * 100).toFixed(1)) + "%'></i></div><span class='n'>" + b.promoted + " / " + b.n + " · " + (r == null ? "—" : (r * 100).toFixed(1) + "%") + "</span></div>");
    });
    /* 新首板 / 断板：服务端 promote 实现算出来的量（退潮 = 断板多、新首板少；修复相反） */
    out.push("<div class='sub' style='margin-top:8px'>昨日涨停 " + p.base + " 只 → 今日晋级 " + p.hit + " 只；" +
      "今日新首板 " + nz(p.fresh) + " 只 · 昨日断板 " + nz(p.broken) + " 只。基数很小的档（如 4 板→5 板）晋级率波动大，别当胜率看。</div>");
    box.innerHTML = out.join("");
  }
  function conceptRows() {
    var rows = ((S.data && S.data.zt && S.data.zt.rows) || []);
    var g = {};
    rows.forEach(function (r) {
      var keys;
      if (S.mode === "ind") keys = ["ind:" + (r.ind || "—")];
      else if (S.mode === "reason") keys = ["reason:" + reasonTag(r)];
      else {
        var ks = CHAIN.of[r.code] || [];
        keys = ks.length ? ks.map(function (k) { return "chain:" + k; }) : ["none:"];
      }
      keys.forEach(function (k) {
        var o = g[k] = g[k] || { key: k, n: 0, prom: 0, maxLbc: 0, fund: 0, names: [], mode: k.indexOf("chain:") === 0 ? "chain" : (k.indexOf("ind:") === 0 ? "ind" : (k.indexOf("reason:") === 0 ? "reason" : "none")) };
        o.n++; if (r.promoted) o.prom++;
        o.maxLbc = Math.max(o.maxLbc, r.lbc);
        o.fund += (r.fund || 0);
        o.names.push(r.name + (r.lbc > 1 ? "(" + r.lbc + "板)" : ""));
      });
    });
    var out = Object.keys(g).map(function (k) {
      var o = g[k];
      o.label = o.mode === "ind" ? k.slice(4) : (o.mode === "reason" ? k.slice(7) : (o.mode === "none" ? "未归链" : (CHAIN.label[k.slice(6)] || k.slice(6))));
      o.rate = o.n ? o.prom / o.n : null;
      o.names = o.names.slice(0, 4);
      return o;
    });
    /* 未归链放最后：它是「池里没有的票」，对判断概念晋级没用，别占榜首 */
    out.sort(function (a, b) {
      if (a.mode === "none" || b.mode === "none") return (a.mode === "none" ? 1 : 0) - (b.mode === "none" ? 1 : 0);
      return (b.n - a.n) || (b.maxLbc - a.maxLbc) || (b.fund - a.fund);
    });
    return out;
  }
  function renderConcept() {
    var box = $("conceptBox"), rows = conceptRows();
    if (!rows.length) { box.innerHTML = "<div class='empty'>没有涨停数据</div>"; return; }
    var head = "<tr><th class='no-sort'>" + (S.mode === "ind" ? "行业" : (S.mode === "reason" ? "题材" : "产业链")) + "</th><th class='no-sort'>涨停</th><th class='no-sort'>晋级</th><th class='no-sort'>晋级率</th><th class='no-sort'>最高板</th><th class='no-sort'>代表股</th></tr>";
    var body = rows.slice(0, 20).map(function (o) {
      var sel = S.concept && ((S.concept.mode === "ind" && S.concept.key === o.label) || (S.concept.mode === "reason" && S.concept.key === o.label) || (S.concept.mode === "chain" && "chain:" + S.concept.key === o.key) || (S.concept.mode === "none" && o.mode === "none"));
      return "<tr data-key='" + esc(o.key) + "' class='" + (sel ? "hl" : "") + "' style='cursor:pointer'>" +
        "<td>" + esc(o.label) + "</td><td><b>" + o.n + "</b></td><td>" + o.prom + "</td><td>" + (o.rate == null ? "—" : (o.rate * 100).toFixed(0) + "%") + "</td><td>" + o.maxLbc + " 板</td><td class='sub'>" + esc(o.names.join("、")) + "</td></tr>";
    }).join("");
    var foot = "<tr><td colspan='6' class='sub' style='padding-top:8px'>" + (S.mode === "ind" ? "按东财行业（涨停池自带）聚合" : (S.mode === "reason" ? "按涨停原因的第一个标签聚合（同花顺）" : "按本仓产业链聚合（一只票可属多条链）")) + " · 点一行可筛选涨停池" + (S.concept ? " · 再点一次取消" : "") + "</td></tr>";
    box.innerHTML = "<table><thead>" + head + "</thead><tbody>" + body + foot + "</tbody></table>";
    Array.prototype.forEach.call(box.querySelectorAll("tbody tr[data-key]"), function (tr) {
      tr.addEventListener("click", function () {
        var k = tr.getAttribute("data-key");
        if (k.indexOf("ind:") === 0) { var key = k.slice(4); if (S.concept && S.concept.mode === "ind" && S.concept.key === key) S.concept = null; else S.concept = { mode: "ind", key: key }; }
        else if (k.indexOf("reason:") === 0) { var rk = k.slice(7); if (S.concept && S.concept.mode === "reason" && S.concept.key === rk) S.concept = null; else S.concept = { mode: "reason", key: rk }; }
        else if (k.indexOf("chain:") === 0) { var ck = k.slice(6); if (S.concept && S.concept.mode === "chain" && S.concept.key === ck) S.concept = null; else S.concept = { mode: "chain", key: ck }; }
        else S.concept = (S.concept && S.concept.mode === "none") ? null : { mode: "none", key: "__none" };
        renderAll();
      });
    });
  }

  /* ---------------- 渲染：情绪/推演 + 龙头候选 ---------------- */
  function pct1(v) { var n = num(v); return n == null ? "—" : (n * 100).toFixed(1) + "%"; }
  function rankText(p) { var n = num(p); return n == null ? "—" : "近史分位 " + Math.round(n * 100) + "%"; }
  function statusTag(st) {
    if (st === "passed") return tag("verified", "已验证", "留出段通过预注册判据");
    if (st === "failed") return tag("unverified", "未验证", "留出段未通过预注册判据；仅作描述");
    return tag("unverified", "样本不足");
  }
  function renderMood() {
    var box = $("moodBox"), a = analysis();
    if (!a) {
      box.innerHTML = "<div class='empty'>" + esc((S.data && S.data.analysisError) || "历史统计未生成") +
        "。生成：<code>node src/server/lhb_history.js --days=246 --apply</code></div>";
      $("moodNote").textContent = ""; return;
    }
    var s = a.sentiment || {};
    function card(label, v, p, unit) {
      return "<div class='mcard'><b>" + esc(v) + (unit || "") + "</b><span class='ml'>" + esc(label) +
        "</span><span class='mp'>" + esc(rankText(p)) + "</span></div>";
    }
    var cards = [
      card("涨停家数", s.zt && s.zt.v != null ? s.zt.v : "—", s.zt && s.zt.pct),
      card("晋级率", s.prom && s.prom.v != null ? (s.prom.v * 100).toFixed(1) : "—", s.prom && s.prom.pct, "%"),
      card("封板率", s.seal && s.seal.v != null ? (s.seal.v * 100).toFixed(1) : "—", s.seal && s.seal.pct, "%"),
      card("最高连板", s.maxStreak && s.maxStreak.v != null ? s.maxStreak.v : "—", s.maxStreak && s.maxStreak.pct, "板")
    ];
    var t = a.tomorrow;
    if (t) {
      var qv = function (x) { return x == null ? "—" : Math.round(x); };
      cards.push("<div class='mcard wide'><b>" + (t.p25 != null ? qv(t.p25) + " / <span class='up'>" + qv(t.p50) + "</span> / " + qv(t.p75) : "—") +
        "</b><span class='ml'>同状态次日涨停家数 P25/中位/P75" + (t.verified ? " " + statusTag("passed") : " " + statusTag("failed")) +
        "</span><span class='mp'>n=" + t.n + " · 历史同状态，不是预测</span></div>");
    } else {
      cards.push("<div class='mcard wide'><b>—</b><span class='ml'>同状态次日分布</span><span class='mp'>样本不足（n<10）</span></div>");
    }
    var lv = a.eval && a.eval.leader;
    var tv = a.eval && a.eval.theme;
    var th = tv && tv.holdout;
    var tvDetail = th ? ("留出 n=" + th.nLead + " · " + (th.uplift * 100).toFixed(1) + "pp · |t|=" +
      (th.tUplift && th.tUplift.t != null ? Math.abs(th.tUplift.t).toFixed(2) : "—")) : "留出段未产出";
    cards.push("<div class='mcard wide'><b>题材龙头 H8 " + statusTag(tv ? tv.status : null) + "</b>" +
      "<span class='ml'>题材=≥3只共享的非通用事件标签（名称梗也算）；龙头须 2 板以上</span>" +
      "<span class='mp'>" + esc(tvDetail) + (tv ? "" : "（旧口径 H1 " + (lv ? statusTag(lv.status) : "—") + "）") + "</span></div>");
    var stypes = a.sealTypes || {};
    var stTxt = "换手 " + (stypes["换手板"]||0) + " / T字 " + (stypes["T字板"]||0) + " / 一字 " + (stypes["一字板"]||0);
    cards.push("<div class='mcard wide'><b>" + stTxt + "</b>" +
      "<span class='ml'>封板结构</span><span class='mp'>一字=竞价封死未开(追入难)；T字=开板后回封(可成交窗口)；换手=盘中换手后封板(分歧转一致)</span></div>");
    var ml = a.eval && a.eval.marketLeader;
    if (ml) {
      cards.push("<div class='mcard wide'><b>市场龙头 H4 " + statusTag(ml.status) + "</b>" +
        "<span class='ml'>日线口径：连板→成交额；" + (ml.holdoutDays || "—") + " 天留出</span>" +
        "<span class='mp'>" + (ml.uplift == null ? "—" : "提升 " + (ml.uplift * 100).toFixed(1) + "pp（" + (ml.leaderRate * 100).toFixed(1) + "% vs " + (ml.baseRate * 100).toFixed(1) + "%）" +
          (ml.ci ? " · 90%CI " + (ml.ci[0] * 100).toFixed(0) + "~" + (ml.ci[1] * 100).toFixed(0) + "%" : "")) +
        " · 含一字 " + (ml.oneWordRate == null ? "—" : (ml.oneWordRate * 100).toFixed(0) + "%") +
        " · 可买口径 " + (ml.buyUplift == null ? "—" : (ml.buyUplift * 100).toFixed(1) + "pp") +
        " · 当前上市样本</span></div>");
    }
    box.innerHTML = cards.join("");
    $("moodNote").textContent = "历史 " + (a.windowDays || "—") + " 天 · 截至 " + dashDay(a.asOf) +
      (a.stale ? " · ⚠ 统计已过期" : "") + " · 不是预测";
  }
  function lhbCell(x) {
    if (!x.lhb) return "<span class='sub'>—</span>";
    var l = x.lhb, out = [];
    if (l.orgNet > 0) out.push(tag("lead", "机构+" + yi(l.orgNet), "机构净买 " + yi(l.orgNet) + " 亿 · 席位 " + (l.orgSeats == null ? "—" : l.orgSeats)));
    else if (l.net > 0) out.push(tag("buy", "榜内+" + yi(l.net), "榜内净买 " + yi(l.net) + " 亿（含游资/其他，不是“游资净买”）"));
    else out.push("<span class='sub'>净卖/无</span>");
    return out.join("") + "<span class='sub r'>分" + (x.lhbScore == null ? "—" : x.lhbScore) + "</span>";
  }
  function probForRow(r) {
    if (!r || r.lbc == null || r.lbc < 2) return null;
    var s = r.lbc >= 5 ? ">=5" : String(r.lbc);
    var ow = sealType(r) === "一字板" ? "Y" : "N";
    return (S.probTable || []).find(function (x) { return x.key === s + "|" + ow; }) || null;
  }
  function probCell(x) {
    var c = x.prob || probForRow(x);
    if (!c) return "<span class='sub'>—</span>";
    if (c.n < 20) return "<span class='sub'>样本不足</span>";
    return "<b class='up'>" + (c.p * 100).toFixed(1) + "%</b><span class='sub r'>n=" + c.n +
      (c.ci ? " · " + (c.ci[0] * 100).toFixed(0) + "~" + (c.ci[1] * 100).toFixed(0) + "%" : "") + "</span>";
  }
  function renderLeaders() {
    var tbl = $("leaderTbl"), a = analysis();
    var head = ["代码", "名称", "题材", "连板", "首封", "封板", "封单/流通", "开板", "LHB参考", "次日概率", "历史次日涨停", "风险"];
    if (!a) {
      tbl.querySelector("thead").innerHTML = "";
      tbl.querySelector("tbody").innerHTML = "<tr><td class='empty'>历史统计未生成（见上方说明）</td></tr>";
      $("leaderNote").textContent = ""; return;
    }
    var want = S.ldTab === "buy" ? "buyable" : S.ldTab;
    var rows = (a.leaders || []).filter(function (x) { return (x.roles || [x.role]).indexOf(want) >= 0; });
    tbl.querySelector("thead").innerHTML = "<tr>" + head.map(function (h) { return "<th class='no-sort'>" + h + "</th>"; }).join("") + "</tr>";
    if (!rows.length) {
      tbl.querySelector("tbody").innerHTML = "<tr><td colspan='" + head.length + "' class='empty'>" +
        (S.ldTab === "buy" ? "没有 2 板以上的可买龙头（一字板不计入）"
          : (S.ldTab === "concept" ? "没有 ≥3 只共享题材、且含 2 板以上龙头的组" : "没有符合条件的龙头候选")) + "</td></tr>";
    } else {
      tbl.querySelector("tbody").innerHTML = rows.map(function (x) {
        var base = x.base ? "<b class='" + (x.base.rate >= 0.2 ? "up" : "") + "'>" + (x.base.rate * 100).toFixed(1) + "%</b>" +
          "<span class='sub r'>n=" + x.base.n + " · " + (x.base.ci ? (x.base.ci[0] * 100).toFixed(0) + "~" + (x.base.ci[1] * 100).toFixed(0) + "%" : "—") +
          (x.base.fallback === "streak" ? " · 同板数档" : "") + "</span>"
          : "<span class='sub'>样本不足</span>";
        var flags = (x.flags || []).map(function (f) { return tag("risk", f); }).join("") || "<span class='sub'>—</span>";
        var roles = (x.roles || [x.role]).map(function (r) { return r === "market" ? "市场" : (r === "buyable" ? "可买" : "题材"); }).join("/");
        var cs = x.concepts && x.concepts.length ? x.concepts : (x.concept ? [x.concept] : []);
        var concept = cs.length ? esc(cs[0]) + (cs.length > 1 ? "<span class='sub r'>+" + (cs.length - 1) + "</span>" : "") : "<span class='sub'>—</span>";
        var st = sealType(x);
        return "<tr data-code='" + esc(x.code) + "' tabindex='0' title='点击或按 Enter 在涨停池定位' style='cursor:pointer'>" +
          "<td><span class='code'>" + esc(x.code) + "</span></td>" +
          "<td><b>" + esc(x.name) + "</b> " + tag("lead", roles) + "</td>" +
          "<td title='" + esc(cs.join(" / ")) + "'>" + concept + (x.themeWidthLabel ? " <span class='sub'>" + esc(x.themeWidthLabel) + "</span>" : "") + "</td>" +
          "<td>" + (x.streak != null ? x.streak + " 板" : "—") + (x.days ? "<span class='sub r'>" + x.days + "天" + (x.boards || "") + "板</span>" : "") + (x.ladderPos ? " <span class='sub'>" + esc(x.ladderPos) + "</span>" : "") + "</td>" +
          "<td>" + esc(x.firstSeal || "—") + "</td>" +
          "<td>" + (st ? tag(st==="一字板"?"risk":(st==="T字板"?"multi":"seal"),st,SEAL_DEF[st]) : "—") + (x.tOpenIntent&&TI_D[x.tOpenIntent] ? " "+tag(x.tOpenIntent==="主动"?"risk":(x.tOpenIntent==="被动"?"seal":"multi"),x.tOpenIntent==="主动"?"⚠主动":(x.tOpenIntent==="被动"?"✓被动":"中性"),TI_D[x.tOpenIntent]) : "") + "</td>" +
          "<td>" + (x.sealRatio != null ? (x.sealRatio * 100).toFixed(2) + "%" : "—") + "</td>" +
          "<td>" + (x.openNum != null ? x.openNum : "—") + "</td>" +
          "<td>" + lhbCell(x) + "</td>" +
          "<td>" + probCell(x) + "</td>" +
          "<td>" + base + "</td>" +
          "<td>" + flags + "</td></tr>";
      }).join("");
    }
    Array.prototype.forEach.call(tbl.querySelectorAll("tbody tr[data-code]"), function (tr) {
      var go = function () {
        S.q = tr.getAttribute("data-code"); $("q").value = S.q; renderAll();
        var zt = $("ztTbl"); if (zt && zt.scrollIntoView) zt.scrollIntoView({ behavior: "smooth", block: "center" });
      };
      tr.addEventListener("click", go);
      /* 这一页其它可点元素（龙虎榜行、美股行）都支持 Enter/Space，龙头候选此前只认鼠标 —— 补齐同一口径。 */
      if (window.LhbDetail) window.LhbDetail.keyAct(tr, go);
    });
    var tv = a.eval && a.eval.theme;
    var ml = a.eval && a.eval.marketLeader;
    var mlNote = "";
    if (S.ldTab === "market" && ml) {
      var st = { passed: "已验证", failed: "未验证", insufficient: "样本不足" }[ml.status] || "未验证";
      mlNote = " · 市场龙头日线口径 H4：" + st + "（" + (ml.holdoutDays || "—") + " 天 " +
        (ml.uplift == null ? "—" : (ml.uplift * 100).toFixed(1) + "pp") +
        (ml.oneWordRate == null ? "" : "；含一字 " + (ml.oneWordRate * 100).toFixed(0) + "%") +
        (ml.buyUplift == null ? "" : "；可买口径 " + (ml.buyUplift * 100).toFixed(1) + "pp") +
        "；当前上市样本）";
    } else if (S.ldTab === "concept") {
      mlNote = " · 题材龙头 H8：" + (tv ? ({ passed: "已验证", failed: "未验证", insufficient: "样本不足" })[tv.status] : "未评估") +
        (tv && tv.holdout ? "（留出 n=" + tv.holdout.nLead + " · " + (tv.holdout.uplift * 100).toFixed(1) + "pp · |t|=" +
          (tv.holdout.tUplift && tv.holdout.tUplift.t != null ? Math.abs(tv.holdout.tUplift.t).toFixed(2) : "—") + "）" : "");
    }
    var baseNote = S.ldTab === "market" ? "市场龙头：连板→成交额（H4 口径）"
      : (S.ldTab === "concept" ? "题材：≥3只共享的非通用事件标签（名称梗也算）；龙头须 2 板以上" : "可买：2 板以上且非一字");
    var le = a.eval && a.eval.lhbEval;
    var lhbNote = le ? " · LHB参考：" + ({ passed: "已通过", failed: "未通过", insufficient: "样本不足" }[le.h6] || "未验证") + "（不参与排序）" : "";
    var pe = a.eval && a.eval.probEval;
    var probNote = pe ? " · 次日概率：" + ({ passed: "已验证", failed: "未校准", insufficient: "样本不足" }[pe.status] || "未验证") +
      (pe.status === "passed" ? "（" + pe.n + " 条 · ECE " + (pe.ece * 100).toFixed(1) + "pp · " + String(pe.from).slice(0, 7) + "~" + String(pe.to).slice(0, 7) + "）" : "") : "";
    $("leaderNote").textContent = "共 " + rows.length + " 只 · " + baseNote + mlNote + lhbNote + probNote;
  }

  /* ---------------- 渲染：全部 ---------------- */
  /* 环比小字：null ⇒ 明说「较昨 —」，不画假箭头（例如昨日池取数失败） */
  function setDelta(id, v, pp) {
    var el = $(id);
    if (!el) return;
    if (v == null) { el.className = "dl"; el.textContent = "较昨 —"; return; }
    var txt = pp ? (v * 100).toFixed(1) + "pp" : String(Math.round(v));
    el.textContent = "较昨 " + (v > 0 ? "+" : "") + txt;
    el.className = "dl" + (v > 0 ? " up" : (v < 0 ? " down" : ""));
  }
  function renderKpis() {
    var d = S.data;
    function setTxt(id, v) { var el = $(id); if (el) el.textContent = v; }
    if (!d || !d.ok) {
      ["kZt", "kZb", "kSeal", "kProm", "kMax", "kLhb", "kLhbNet", "kLhbSide", "kLhbOrg"].forEach(function (id) { setTxt(id, "—"); });
      ["kLhbNet", "kLhbOrg"].forEach(function (id) { var el = $(id); if (el) el.className = ""; });
      ["dZt", "dZb", "dSeal", "dProm"].forEach(function (id) { var el = $(id); if (el) { el.textContent = ""; el.className = "dl"; } });
      return;
    }
    var st = d.stats || {}, dl = st.delta || {};
    setTxt("kZt", st.ztCount);
    setTxt("kZb", st.zbCount);
    setTxt("kSeal", st.sealRate == null ? "—" : (st.sealRate * 100).toFixed(1) + "%");
    var pm = st.prom || {};
    /* 「算不了」与「没有晋级」必须分开：前者是昨日池取数失败（null），后者才是 0% */
    setTxt("kProm", pm.rate != null ? (pm.rate * 100).toFixed(1) + "%" : (pm.prevMissing ? "缺昨" : "—"));
    var kp = $("kProm");
    if (kp) kp.title = pm.prevMissing ? "昨日涨停池取数失败 ⇒ 晋级率算不了（不是 0%）" : "昨日第 N 板 → 今日第 N+1 板";
    setTxt("kMax", st.maxLbc ? st.maxLbc + "板" : "—");
    setTxt("kLhb", d.lhb && d.lhb.count != null ? d.lhb.count : "—");
    /* 龙虎榜四件 KPI（合计/买卖家数/机构）由 lhb_detail.js 统一算与写；它不在时退回只显示家数 */
    if (window.LhbDetail && d.lhb) {
      window.LhbDetail.kpis(d).forEach(function (k) {
        var el = $(k.id); if (!el) return;
        el.textContent = k.text;
        if (k.cls != null) el.className = k.cls;
        if (k.title) el.title = k.title;
      });
    }
    setDelta("dZt", dl.zt);
    setDelta("dZb", dl.zb);
    setDelta("dSeal", dl.sealRate, true);
    setDelta("dProm", dl.promRate, true);
    setTxt("dayBadge", "数据日 " + dashDay(d.day));
    setTxt("srcBadge", d.source || "—");
    var sb = $("srcBadge");
    if (sb) sb.title = d.source || "";
  }
  /* 近 5 日龙虎榜：服务端从 `data/lhb/` 存档逐日读（当日用实时合并后的行），页面只交给 detail 渲染 */
  function renderLhbSeries() { if (window.LhbDetail) window.LhbDetail.fillSeries($("lhbSeriesTbl"), $("lhbSeriesNote"), S.data); }
  /* 龙虎榜行可点开详情（鼠标 / Enter / Space）；绑定与键盘语义在 lhb_detail.bindRows */
  function bindLhbRows() { if (window.LhbDetail) window.LhbDetail.bindRows($("lhbTbl"), openLhb); }
  function openLhb(code) {
    if (!window.LhbDetail) return;
    var rows = (S.data && S.data.lhb && S.data.lhb.rows) || [];
    var r = rows.filter(function (x) { return x.code === code; })[0];
    if (!r) return;
    var z = S.cross.zt[code] || null;
    window.LhbDetail.open(r, { zt: z, sameDay: S.cross.sameDay, sealType: z ? sealType(z) : null,
      leader: leadOf(code), prob: z ? probForRow(z) : null, chains: chainsOf(code), day: (S.data.lhb || {}).day, ind: indOf(r) });
  }
  function renderAll() {
    var d = S.data;
    if (!d || !d.ok) {
      S.cross = { zt: {}, zb: {}, lhb: {}, sameDay: false };
      S.lead = {};
      S.leadWhy = {};
      S.probTable = [];
      renderTable($("ztTbl"), "zt", [], "没有涨停数据");
      renderTable($("zbTbl"), "zb", [], "没有炸板数据");
      renderTable($("lhbTbl"), "lhb", [], "没有龙虎榜数据");
      renderTable($("seriesTbl"), "series", [], "没有历史数据");
      renderLhbSeries();
      if (window.LhbDetail) window.LhbDetail.close();
      if ($("ladder")) $("ladder").innerHTML = "<div class='empty'>加载失败或没有数据</div>";
      if ($("promBox")) $("promBox").innerHTML = "<div class='empty'>没有晋级数据</div>";
      if ($("conceptBox")) $("conceptBox").innerHTML = "<div class='empty'>没有涨停数据</div>";
      if ($("moodBox")) renderMood();
      if ($("leaderTbl")) renderLeaders();
      return;
    }
    /* 先建交叉映射，再渲染表格（徽章要用它） */
    S.cross = crossMaps();
    S.lead = {};
    var an = analysis();
    S.leadWhy = (an && an.leadWhy) || {};
    S.probTable = (an && an.probTable) || [];
    if (an) (an.leaders || []).forEach(function (x) { S.lead[x.code] = x; });
    if ($("moodBox")) renderMood();
    if ($("leaderTbl")) renderLeaders();
    if ($("ladder")) renderLadder();
    if ($("promBox")) renderProm();
    if ($("conceptBox")) renderConcept();
    var zt = sortRows(ztRows(), S.sort.zt);
    var zb = sortRows(zbRows(), S.sort.zb);
    var lhb = sortRows(lhbRows(), S.sort.lhb);
    renderTable($("ztTbl"), "zt", zt, "没有符合条件的涨停");
    renderTable($("zbTbl"), "zb", zb, "没有符合条件的炸板");
    var lhbAll = (d.lhb && d.lhb.rows) || [];
    var orgN = lhbAll.filter(function (r) { return num(r.orgNet) != null; }).length;
    var posN = lhbAll.filter(function (r) { return num(r.orgNet) != null && r.orgNet > 0; }).length;
    var negN = lhbAll.filter(function (r) { return num(r.orgNet) != null && r.orgNet < 0; }).length;
    var fltTag = S.flt ? ("「" + FLT[S.flt] + "」") : "";
    var lhbEmpty = (S.flt === "orgBuy" || S.flt === "orgSell")
      ? ("没有" + fltTag + "的票（有机构数据 " + orgN + " 只：净买 " + posN + " / 净卖 " + negN + "）")
      : (S.flt ? ("没有" + fltTag + "的票（全表 " + lhbAll.length + " 只）") : "没有符合条件的龙虎榜");
    var pg = window.LhbDetail ? window.LhbDetail.sliceRows(lhb, S.page, S.pageSize) : { rows: lhb, page: 1 };
    S.page = pg.page; renderTable($("lhbTbl"), "lhb", pg.rows, lhbEmpty);
    if (window.LhbDetail) window.LhbDetail.fillPager($("lhbPager"), $("lhbPageInfo"), $("lhbPrev"), $("lhbNext"), lhb.length, S.page, S.pageSize);
    bindLhbRows();
    renderLhbSeries();
    renderTable($("seriesTbl"), "series", sortRows((d.series || []), S.sort.series), "没有历史数据");
    /* 涨停池里有多少同时上榜：只在同日榜单下算（滞后的榜单不做交叉） */
    var onLhb = S.cross.sameDay ? zt.filter(function (r) { return S.cross.lhb[r.code]; }).length : null;
    var rs = (d.zt && d.zt.reasons) || null;
    var rsnNote = rs ? (rs.ok ? " · 原因 " + rs.matched + "/" + rs.total : " · 原因取不到") : "";
    if ($("ztNote")) $("ztNote").textContent = "共 " + zt.length + " 只" + (onLhb == null ? "" : " · 其中 " + onLhb + " 只同时上龙虎榜") + rsnNote +
      (S.onlyProm ? " · 仅晋级" : "") + (S.onlyHigh ? " · 2 板以上" : "") + (S.concept ? " · 已按概念筛选" : "") + (S.q ? " · 搜索「" + S.q + "」" : "");
    if ($("zbNote")) $("zbNote").textContent = "共 " + zb.length + " 只 · 封板率 = 涨停 ÷（涨停 + 炸板）";
    var lb = d.lhb || {};
    /* 净买合计/买卖家数：服务端 `lhb.summary` 是唯一实现；旧缓存缺它时才用展示层兜底求和 */
    var sm = lb.summary || (window.LhbDetail ? window.LhbDetail.summary(lhbAll) : null);
    var netTxt = sm && sm.net != null ? ((sm.net > 0 ? "+" : "") + yi(sm.net) + " 亿") : "—";
    if ($("lhbNote")) $("lhbNote").innerHTML = lb.day
      ? ("共 " + lb.count + " 只 · 净买合计 " + netTxt + "（" + (sm ? sm.netBuy + " 买 / " + sm.netSell + " 卖" : "—") + "）" +
        " · 机构数据 " + orgN + "（净买 " + posN + " / 净卖 " + negN + "）" +
        (S.flt ? " · <b>仅" + esc(FLT[S.flt]) + "</b>（" + lhb.length + " 只）" : "") +
        " · 榜单日 " + esc(lb.day) +
        (lb.sameDay ? " · 与涨停池同日" : " <span class='tag lag'>滞后：与数据日不同</span> · 不做交叉标记"))
      : "取不到（可能未到发布日）";
    if ($("conceptNote")) {
      if (S.concept) $("conceptNote").textContent = "已选中：" + (S.concept.mode === "ind" ? S.concept.key : (S.concept.mode === "reason" ? S.concept.key : (S.concept.mode === "chain" ? (CHAIN.label[S.concept.key] || S.concept.key) : "未归链"))) + "（再点一次取消）";
      else $("conceptNote").textContent = S.mode === "reason" ? "按涨停原因首标签排序 · 点一行筛选" : "按今日涨停家数排序 · 点一行筛选";
    }
  }

  /* ---------------- 取数 ---------------- */
  function setErr(msg) {
    var el = $("errBox");
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ""; return; }
    el.hidden = false; el.textContent = msg;
  }
  function load(force) {
    if (S.loading) return;
    S.loading = true;
    var rb = $("btnRefresh");
    if (rb) { rb.disabled = true; rb.textContent = "…"; }
    fetch("/api/lhb" + (force ? "?t=" + Date.now() : ""), { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) {
          setErr((j && j.error) || "取数失败（/api/lhb 返回空）");
          if (!S.data) S.data = { ok: false };
        } else {
          setErr("");
          S.data = j;
        }
        S.loading = false;
        if (rb) { rb.disabled = false; rb.textContent = "↻ 刷新"; }
        var ao = $("asOf");
        if (ao) ao.textContent = "更新 " + new Date().toLocaleTimeString("zh-CN", { hour12: false }) + (j && j.cached ? "（缓存）" : "") + " · 60 秒自动刷新";
        renderKpis(); renderAll();
      })
      .catch(function (e) {
        setErr("取数失败：" + (e && e.message ? e.message : e) + "（登录过期请回看板重新登录）");
        S.loading = false;
        if (rb) { rb.disabled = false; rb.textContent = "↻ 刷新"; }
        renderKpis(); renderAll();
      });
  }

  /* ---------------- 交互 ---------------- */
  function bind() {
    ["q"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("input", function (e) { S.q = e.target.value.trim(); S.page = 1; renderAll(); });
    });
    [["onlyProm", "onlyProm"], ["onlyHigh", "onlyHigh"]].forEach(function (p) {
      var el = $(p[0]);
      if (!el) return;
      el.addEventListener("click", function () { S[p[1]] = !S[p[1]]; this.classList.toggle("on", S[p[1]]); renderAll(); });
    });
    /* 龙虎榜单一筛选（互斥；再点一次回到「全部」）。「机构净买」保留 id=onlyOrg（既有契约）。 */
    var FLT_IDS = { fltAll: "", onlyNetBuy: "netBuy", onlyNetSell: "netSell", onlyOrg: "orgBuy", onlyOrgSell: "orgSell" };
    function syncFlt() { Object.keys(FLT_IDS).forEach(function (id) { var x = $(id); if (x) x.classList.toggle("on", FLT_IDS[id] === S.flt); }); }
    Object.keys(FLT_IDS).forEach(function (id) {
      var el = $(id); if (!el) return;
      el.addEventListener("click", function () {
        var k = FLT_IDS[id];
        S.flt = (k && S.flt === k) ? "" : k; S.page = 1;
        /* 筛「净卖/机构净卖」时把排序也拨到对应方向：否则表里先显示净买最大的票，与筛选意图相反 */
        if (S.flt === "netSell") S.sort.lhb = { k: "net", d: 1 };
        else if (S.flt === "netBuy") S.sort.lhb = { k: "net", d: -1 };
        else if (S.flt === "orgSell") S.sort.lhb = { k: "orgNet", d: 1 };
        else if (S.flt === "orgBuy") S.sort.lhb = { k: "orgNet", d: -1 };
        syncFlt(); renderAll();
      });
    });
    syncFlt();
    /* 手机分页：上一页/下一页 + 屏幕尺寸变化后重画（桌面切换回手机时按当前页夹取） */
    [["lhbPrev", -1], ["lhbNext", 1]].forEach(function (p) {
      var el = $(p[0]); if (el) el.addEventListener("click", function () { S.page = Math.max(1, S.page + p[1]); renderAll(); });
    });
    if (window.LhbDetail) window.LhbDetail.onResize(renderAll);
    ["chain", "ind", "reason"].forEach(function (m) {
      var el = $("mode" + m.charAt(0).toUpperCase() + m.slice(1));
      if (!el) return;
      el.addEventListener("click", function () {
        if (S.mode === m) return;
        S.mode = m; S.concept = null;
        ["modeChain", "modeInd", "modeReason"].forEach(function (id) { var x = $(id); if (x) x.classList.remove("on"); });
        el.classList.add("on"); renderAll();
      });
    });
    function ldTab(t) {
      S.ldTab = t;
      ["ldMarket", "ldConcept", "ldBuy"].forEach(function (id) {
        var x = $(id); if (x) x.classList.toggle("on", id === ({ market: "ldMarket", concept: "ldConcept", buy: "ldBuy" })[t]);
      });
      if ($("leaderTbl")) renderLeaders();
    }
    [["ldMarket", "market"], ["ldConcept", "concept"], ["ldBuy", "buy"]].forEach(function (p) {
      var el = $(p[0]); if (el) el.addEventListener("click", function () { ldTab(p[1]); });
    });
    var br = $("btnRefresh"); if (br) br.addEventListener("click", function () { load(true); });
    if (window.LhbDetail) window.LhbDetail.wireCols($("btnCols"), $("colPop"), COLS.lhb, S.hideCols, function () {
      window.LhbDetail.saveCols(S.hideCols);
      window.LhbDetail.applyColVis($("lhbTbl"), COLS.lhb, S.hideCols);
    }, function () {
      S.colOrder = COLS.lhb.map(function (c) { return c.k; }); S.colW = {};
      window.LhbDetail.saveCols(S.hideCols); window.LhbDetail.saveLayout(S.colOrder, S.colW); renderAll();
    });
    /* 主题：键/迁移/属性都走 theme_core.js（全站唯一实现）；此处只管本页按钮图标。
     * 旧键 `dsh_lhb_theme` 的迁移与删除在 theme_core.read() 里完成（读一次就搬走）。 */
    applyTheme(Theme.read());
    var bt = $("btnTheme"); if (bt) bt.addEventListener("click", function () { applyTheme(Theme.toggle()); });
    setInterval(function () { if (!document.hidden) load(false); }, 60000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) load(false); });
  }
  /* 主题落地走 theme_core 的 `Theme.apply`（唯一实现；此前本页自己又拼了一遍 data-theme）。 */
  function applyTheme(t) { Theme.apply(t); var bt = $("btnTheme"); if (bt) bt.textContent = t === "light" ? "🌙" : "☀️"; }

  bind();
  load(false);
})();