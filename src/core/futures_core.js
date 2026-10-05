/* =============================================================================
 * futures_core.js — 期货行情解析（server.js / 浏览器 / 离线测试共用，UMD 风格自包含）
 *
 * 为什么必须单独成模块：新浪 hq.sinajs.cn 的期货字段布局**不统一**，实测三套：
 *
 *   hf_（外盘，15 字段）
 *     [0]现价 [2]买价 [3]卖价 [4]最高 [5]最低 [6]时间HH:MM:SS [7]昨收
 *     [8]今开 [12]日期 [13]名称
 *     验证：黄金 4342.1 vs 昨收 4351.9 = -0.23%，与腾讯 hf_GC 的 -0.21% 一致
 *
 *   nf_（国内商品：上期/大商/郑商，44 字段）
 *     [0]名称 [1]时间HHMMSS [2]今开 [3]最高 [4]最低 [6]最新价
 *     **[7]当日结算（不是昨结！）** **[10]上一交易日结算** [13]持仓量 [14]成交量 [15]交易所 [16]品种 [17]日期
 *
 *   nf_（中金所：股指/国债，50 字段）—— 已支持（2026-09-25 用官方数据独立交叉验证）
 *     [0]今开 [1]最高 [2]最低 [3]最新价/收盘 [4]成交量 [5]成交额 [6]持仓量
 *     [14]昨结算 [36]日期 [37]时间HH:MM:SS [49]合约名
 *     验证：**中金所官网官方每日行情 XML**（658 合约）取 2026-09-24 的 IF2610/IH2610/IC2610/
 *       IM2610 逐字段对拍全中（IF2610 官方 开4495/高4495/低4426/收4428/量25746/持仓52944/
 *       昨结4510.6 ↔ 新浪 [0][1][2][3][4][6][14]）；旁证 [37] 股指 15:00:00、国债 15:15:00。
 *     ⚠️ 判别依据：**CFFEX 版 [0] 是数字、字段数 50**；商品版 [0] 是名称、字段数 44。
 *       按商品布局解析 CFFEX 会得到 +2991% 这种垃圾涨跌幅（旧坑，已被判别拦住）。
 *     ⚠️ 未做：把它加进 `data/futures_data.js` 默认清单（那是"展示+阈值"的收录，与解析是两件事）；
 *       见 docs/数据来源与计算规则登记.md §9。
 *
 * ★ 商品布局的昨结算 = **[10]**（2026-10-05 修，别再改回去）：
 *   旧代码取 [7] 当"昨结算"，而 **[7] 其实是当日结算** ⇒ 算出的 (price/prev−1) 实际是
 *   「最新价 / 当日结算 − 1」≈ 0：34 个商品 13 天 |日涨跌| 恒 0.02%~0.20%，而告警阈值是 2%~4%
 *   ⇒ **32 个 nf_ 映射键 100% 永不触发**（判据 `node tools/rel_audit.js` §3）。
 *   实测 10 品种（CU0/RB0/AG0/I0/M0/SC0/LC0/LH0/AU0/TA0）：实时 [10] **逐个等于**日线**前一根**的
 *   结算价 s（10/10）；而 [9] 只在 CU0 上碰巧相等（那天前收盘恰等于前结算）。
 *   ⚠ **这正是我第一版判错的地方**：只拿**一个品种 + 一个交易日**比，会把"当日值"误判成"昨结算"
 *   （据此还多造了一层日线抓取——已删）。多品种复核才定得下来 —— 教训写在这里，别再只比一个。
 *   外盘 hf_（[7] 是昨收）与中金所 nf_（[14] 是官方昨结算）本来就对，不受影响。
 *
 * 另设 `suspect` 兜底：|涨跌幅| > 30% 标为可疑（字段错位的最后一道闸），前端据此不显示涨跌色。
 * ==========================================================================*/
(function () {
  "use strict";

  /* 商品期货的每个交易日最大波动远小于 30%（螺纹/铜等主力多在 ±5% 内），超过即说明字段错位。 */
  var SUSPECT_PCT = 30;

  function num(v) { var x = parseFloat(v); return isFinite(x) ? x : null; }

  /* "230000" → "23:00"（新浪国内期货时间无分隔符） */
  function hhmm(s) {
    var t = String(s || "").replace(/\D/g, "");
    if (t.length < 4) return "";
    return t.slice(0, 2) + ":" + t.slice(2, 4);
  }

  function codeOk(c) { return /^(hf|nf)_[A-Za-z0-9]{1,14}$/.test(String(c || "")); }

  /* 解析一条 v_xxx="..." 记录；返回 null 表示应跳过。 */
  function parseOne(code, body) {
    var f = String(body).split(",");
    var out = { c: code, market: code.slice(0, 2) };
    if (code.slice(0, 3) === "hf_") {
      /* —— 外盘 —— */
      if (f.length < 14) return null;
      out.name = f[13] || "";
      out.price = num(f[0]);
      out.prev = num(f[7]);
      out.open = num(f[8]);
      out.high = num(f[4]);
      out.low = num(f[5]);
      out.time = f[6] || "";
      out.date = f[12] || "";
      /* hf_ 的持仓/成交字段位置无法用独立数据源交叉验证 ⇒ 不写不确定含义的字段，避免下游误用 */
      out.hold = null; out.vol = null;
    } else if (code.slice(0, 3) === "nf_") {
      /* 布局判别：CFFEX 版 [0] 是数字且 50 字段；商品版 [0] 是名称且 44 字段 */
      var f0 = num(f[0]);
      if (f0 !== null) {
        /* —— 中金所（股指/国债，50 字段）—— [14] 是官方 presettlementprice，不需要 ref —— */
        if (f.length < 45) return null;        /* 既不像商品也不足 50 → 布局未知，宁可不给数据 */
        out.name = f[49] || "";
        out.price = num(f[3]);                 /* 官方 closeprice / openprice / highest / lowest */
        out.prev = num(f[14]);                 /* 官方 presettlementprice */
        out.open = num(f[0]); out.high = num(f[1]); out.low = num(f[2]);
        out.vol = num(f[4]); out.hold = num(f[6]);   /* 官方 volume / openinterest */
        out.date = f[36] || "";
        out.time = f[37] || "";                /* 已是 HH:MM:SS，不能再过 hhmm()（那是给商品的 HHMMSS） */
        out.exchange = "中金所";
        out.layout = "cffex";
      } else {
        /* —— 国内商品（44 字段）：昨结算在 **[10]**（[7] 是当日结算，取它会算出 ≈0 的假日涨跌） —— */
        if (f.length < 18) return null;
        out.name = f[16] || f[0] || "";
        out.fullName = f[0] || "";
        out.price = num(f[6]);
        out.prev = num(f[10]);              /* ★ 上一交易日结算（[7] 是**当日**结算，不是昨结） */
        out.open = num(f[2]);
        out.high = num(f[3]);
        out.low = num(f[4]);
        out.hold = num(f[13]);
        out.vol = num(f[14]);
        out.exchange = f[15] || "";
        out.date = f[17] || "";
        out.time = hhmm(f[1]);
        out.layout = "commodity";
      }
    } else {
      return null;
    }
    if (out.price === null || !out.price) return null;
    if (out.prev !== null && out.prev > 0) {
      out.chg = out.price - out.prev;
      out.pct = (out.price / out.prev - 1) * 100;
    } else {
      out.chg = null; out.pct = null;
    }
    if (out.pct !== null && Math.abs(out.pct) > SUSPECT_PCT) out.suspect = true;
    return out;
  }

  /* 解析整段响应（"var hq_str_hf_CL=\"...\";\n..."），有序返回数组。 */
  function parse(text) {
    var out = [];
    var re = /hq_str_([A-Za-z0-9_]+)="([^"]*)"/g, m;
    while ((m = re.exec(String(text || "")))) {
      if (!m[2].trim()) { out.push({ c: m[1], market: m[1].slice(0, 2), empty: true }); continue; }
      var one = parseOne(m[1], m[2]);
      if (!one) { out.push({ c: m[1], market: m[1].slice(0, 2), empty: true }); continue; }
      out.push(one);
    }
    return out;
  }

  /* 只保留"可用"的记录（有价、非空、非不支持布局） */
  function usable(items) {
    return (items || []).filter(function (x) {
      return x && !x.empty && !x.unsupported && x.price !== null && isFinite(x.price);
    });
  }

  var api = { parse: parse, parseOne: parseOne, usable: usable, codeOk: codeOk, hhmm: hhmm, SUSPECT_PCT: SUSPECT_PCT };
  if (typeof window !== "undefined") window.FuturesCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
