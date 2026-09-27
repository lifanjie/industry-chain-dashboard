/* 盘中核对：把开盘前的判断拿现在的行情验一遍。
 * 只读行情（腾讯 qt.gtimg.cn），不写任何生产文件。
 * 用法：node _postopen_check.js [--debug]
 */
"use strict";
const https = require("https");
const PC = require("../../src/core/picks_core.js");
const DIR = path.resolve(__dirname, "../..");
const DEBUG = process.argv.indexOf("--debug") >= 0;

const mktOf = c => String(c).startsWith("6") ? "sh" : /^([48]\d{5}|920)/.test(String(c)) ? "bj" : "sz";
function get(u) {
  return new Promise((res, rej) => {
    const r = https.get(u, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://gu.qq.com/" } }, x => {
      const d = []; x.on("data", c => d.push(c));
      x.on("end", () => {
        const buf = Buffer.concat(d);
        /* 名称字段是 GBK，不解码会乱码（数字字段不受影响） */
        try { res(new TextDecoder("gbk").decode(buf)); } catch (e) { res(buf.toString("latin1")); }
      });
    });
    r.on("error", rej); r.setTimeout(20000, () => r.destroy(new Error("timeout")));
  });
}
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };

async function quotes(syms) {
  const out = {};                       // ★ 键用**完整符号**（sh000001 与 sz000001 会撞车）
  const B = 60;
  for (let i = 0; i < syms.length; i += B) {
    const batch = syms.slice(i, i + B);
    let txt = null;
    for (let a = 0; a < 3 && txt == null; a++) {
      try { txt = await get("https://qt.gtimg.cn/q=" + batch.join(",")); } catch (e) { }
    }
    if (txt == null) continue;
    const re = /v_([a-z]{2}\d{6})="([^"]*)"/g;
    let m;
    while ((m = re.exec(txt))) out[m[1]] = m[2].split("~");
  }
  return out;
}

(async () => {
  const stocks = PC.loadStocks(DIR);
  const IDX = [["sh000001", "上证指数"], ["sz399001", "深证成指"], ["sz399006", "创业板指"],
    ["sh000688", "科创50"], ["sh000300", "沪深300"], ["sh000852", "中证1000"], ["sh000016", "上证50"]];
  const syms = IDX.map(x => x[0]).concat(stocks.map(s => mktOf(s.code) + s.code));
  const Q = await quotes(syms);

  if (DEBUG) {
    const f = Q["sh600519"] || Q["sz000001"];
    if (f) f.forEach((v, i) => console.log("  [" + i + "] " + v));
  }
  const f0 = Q["sh000001"] || [];
  console.log("腾讯行情时点字段: " + (f0[30] || "—") + "　（本地 " + new Date().toLocaleString("zh-CN") + "）");

  console.log("\n=== 指数 ===");
  IDX.forEach(([c, nm]) => {
    const f = Q[c]; if (!f || f.length < 38) { console.log("  " + nm + " 无数据"); return; }
    const op = (num(f[4]) > 0 && num(f[5]) > 0) ? (num(f[5]) / num(f[4]) - 1) * 100 : null;
    console.log("  " + nm.padEnd(8) + " " + num(f[3]).toFixed(2).padStart(10) + "  " +
      (num(f[32]) >= 0 ? "+" : "") + num(f[32]).toFixed(2) + "%  开 " +
      (op == null ? "—" : (op >= 0 ? "+" : "") + op.toFixed(2) + "%") + "  成交额 " +
      (num(f[37]) == null ? "—" : (num(f[37]) / 1e4).toFixed(0) + "亿"));
  });

  /* 池广度 */
  const rows = [];
  stocks.forEach(s => {
    const f = Q[mktOf(s.code) + s.code];
    if (!f || f.length < 46 || num(f[3]) == null || !(num(f[4]) > 0)) return;
    const chg = num(f[32]);
    if (chg == null) return;
    const limit = /^(30|68)/.test(s.code) ? 20 : (/^([48]\d{5}|920)/.test(s.code) ? 30 : 10);
    rows.push({ code: s.code, name: s.name, seg: s.seg, preset: s.preset, px: num(f[3]), chg: chg,
      open: num(f[5]), prev: num(f[4]), amtYi: num(f[37]) == null ? null : num(f[37]) / 1e4,
      vr: num(f[49]), limit: limit });
  });
  const chgs = rows.map(r => r.chg).sort((a, b) => a - b);
  const med = chgs.length ? (chgs.length % 2 ? chgs[(chgs.length - 1) / 2] : (chgs[chgs.length / 2 - 1] + chgs[chgs.length / 2]) / 2) : null;
  const up = rows.filter(r => r.chg > 0).length, dn = rows.filter(r => r.chg < 0).length;
  const lu = rows.filter(r => r.chg >= r.limit - 0.6).length, ld = rows.filter(r => r.chg <= -(r.limit - 0.6)).length;
  const gaoKai = rows.filter(r => r.open > r.prev * 1.001).length;
  /* ★ 第一层只回答方向：今天该不该有仓位。绝对收益 > 相对超额。
   * 措辞直接复用 picks_core.breadthVerdict —— 实盘核对与收盘链必须说同一句话。 */
  const dnShare = dn / rows.length;
  const bv = PC.breadthVerdict(dnShare);
  console.log("\n=== 方向层（先看这个，再谈选哪只）· level=" + bv.level + " ===");
  console.log("  池等权 " + (rows.reduce((a, r) => a + r.chg, 0) / rows.length).toFixed(2) + "%　中位 " +
    (med >= 0 ? "+" : "") + med.toFixed(2) + "%　下跌占比 " + (dnShare * 100).toFixed(0) + "%");
  console.log("  → " + bv.verdict);
  console.log("  ⚠ 下面所有名单的「超额」只说明跌得比平均少；今天账户上发生的事看**绝对收益**那一列。");
  console.log("\n=== 池广度（" + rows.length + " / " + stocks.length + " 只取到行情）===");
  console.log("  上涨 " + up + " / 下跌 " + dn + " / 平 " + (rows.length - up - dn) +
    "　中位 " + (med >= 0 ? "+" : "") + med.toFixed(2) + "%　涨停 " + lu + " / 跌停 " + ld +
    "　高开 " + gaoKai + " 只");

  /* ★ 验证"高开被卖"这个推断本身（盘前我说了这句话，但当时没有证据）*/
  const gap = [[0.005, 9, "高开 >+0.5%"], [-0.005, 0.005, "平开 ±0.5%"], [-9, -0.005, "低开 <-0.5%"]];
  console.log("  开盘分层 → 平均涨跌：");
  gap.forEach(g => {
    const a = rows.filter(r => { const o = r.open / r.prev - 1; return o > g[0] && o <= g[1]; });
    if (!a.length) return;
    const m = a.reduce((x, r) => x + r.chg, 0) / a.length;
    console.log("    " + g[2].padEnd(14) + " n=" + String(a.length).padStart(4) + "  平均 " +
      (m >= 0 ? "+" : "") + m.toFixed(2) + "%");
  });

  /* ★ 量能：用**项目自己的口径**算「今日池成交量 vs 近5日均量」，而不是比成交额（口径易错） */
  try {
    const LB = require("../../data/daily_bars_long.js");
    const B = LB.DAILY_BARS_LONG || LB.DAILY_BARS;
    let sum5 = 0, n5 = 0;
    stocks.forEach(s => {
      const f = Q[mktOf(s.code) + s.code]; const b = B[s.code];
      if (!f || !b || !Array.isArray(b.v)) return;
      let s5 = 0, c5 = 0;
      for (let k = b.v.length - 5; k < b.v.length; k++) { if (b.v[k] > 0) { s5 += b.v[k]; c5++; } }
      const t = num(f[6]);
      if (c5 === 5 && t > 0) { sum5 += s5 / 5; n5++; }
    });
    const now = rows.reduce((a, r) => { const f = Q[mktOf(r.code) + r.code]; return a + (num(f[6]) || 0); }, 0);
    const el = (function () { const d = new Date(); const m = d.getHours() * 60 + d.getMinutes(); return Math.max(0, Math.min(120, m - 570)) + Math.max(0, Math.min(120, m - 780)); })();
    if (n5 && sum5 > 0) {
      console.log("  量能（项目口径 · 池成交量）: 今日累计 " + (now / 1e8).toFixed(2) + " 亿手 vs 近5日均量 " +
        (sum5 / 1e8).toFixed(2) + " 亿手 → 比值 " + (now / sum5).toFixed(2) +
        "　（已开盘 " + el + " 分钟 / 240，按时间线性折算全天 ≈ " + (now / sum5 * 240 / Math.max(1, el)).toFixed(2) + "×）");
    }
  } catch (e) { console.log("  量能估算失败: " + e.message); }

  const show = (title, codes) => {
    console.log("\n=== " + title + " ===");
    codes.forEach(c => {
      const r = rows.find(x => x.code === c);
      if (!r) { console.log("  " + c + " 无行情"); return; }
      console.log("  " + r.code + " " + String(r.name).padEnd(6, "　") + " " +
        (r.chg >= 0 ? "+" : "") + r.chg.toFixed(2).padStart(6) + "%   现价 " +
        r.px.toFixed(2).padStart(8) + "  开 " + ((r.open / r.prev - 1) * 100 >= 0 ? "+" : "") +
        ((r.open / r.prev - 1) * 100).toFixed(2) + "%  成交 " + (r.amtYi == null ? "—" : r.amtYi.toFixed(1) + "亿"));
    });
    const arr = codes.map(c => rows.find(x => x.code === c)).filter(Boolean);
    if (arr.length) {
      const m = arr.reduce((a, r) => a + r.chg, 0) / arr.length;
      console.log("  —— 等权平均 " + (m >= 0 ? "+" : "") + m.toFixed(2) + "%　（池中位 " +
        (med >= 0 ? "+" : "") + med.toFixed(2) + "%）　超额 " + ((m - med) >= 0 ? "+" : "") + (m - med).toFixed(2) + "pp");
    }
  };

  show("① 弹性前 10（按 screen_today 弹性口径选出）",
    ["300499", "300802", "300563", "300558", "300913", "300785", "603663", "002881", "300792", "300007"]);
  show("② 上升趋势中的回调 14 只",
    ["601595", "300802", "600316", "002881", "600685", "603888", "603009", "002292", "002232", "600583", "002468", "300622", "002906", "601099"]);
  show("③ VNA 概念池 15 只",
    ["301689", "688112", "688337", "688628", "688283", "920961", "002819", "688115", "688600", "301050", "300123", "688375", "002463", "300502", "002179"]);
  show("④ 09-23 缩量回调（上一版 ≤300 亿那 10 只）",
    ["300252", "603005", "002518", "300493", "002472", "300558", "603728", "603606", "002487", "603345"]);

  /* 市值分层 × 今日涨跌（验"缩量不选大市值"这条用不用得上） */
  console.log("\n=== 今日按流通市值分层（用快照 fcap，若缺则跳过）===");
  const snapPath = require("path").join(DIR, "market_latest.json");
  let cap = {};
  try { const s = JSON.parse(require("fs").readFileSync(snapPath, "utf8")); Object.keys(s.stocks || {}).forEach(c => { if (s.stocks[c].fcap) cap[c] = s.stocks[c].fcap / 1e8; }); } catch (e) { }
  if (!Object.keys(cap).length) console.log("  无市值快照，跳过");
  else {
    const band = { 小盘: [], 中盘: [], 大盘: [] };
    rows.forEach(r => { const c = cap[r.code]; if (!c) return; band[c >= 300 ? "大盘" : c >= 80 ? "中盘" : "小盘"].push(r.chg); });
    Object.keys(band).forEach(k => {
      const a = band[k]; if (!a.length) return;
      const m = a.reduce((x, y) => x + y, 0) / a.length;
      console.log("  " + k + " n=" + String(a.length).padStart(4) + "  等权 " + (m >= 0 ? "+" : "") + m.toFixed(2) + "%");
    });
    /* ★ 池内大盘股集中在光模块/AI（正是隔夜被砸的那条链）⇒ 上面的分层被**行业结构**污染。
     *   剔掉 ai/storage/vna 三条链再看一次，才能回答"是市值效应还是行业效应"。 */
    const band2 = { 小盘: [], 中盘: [], 大盘: [] };
    rows.filter(r => ["ai", "storage", "vna"].indexOf(r.preset) < 0).forEach(r => {
      const c = cap[r.code]; if (!c) return; band2[c >= 300 ? "大盘" : c >= 80 ? "中盘" : "小盘"].push(r.chg);
    });
    console.log("  —— 剔除 ai/storage/vna 三条链后（去掉行业结构）——");
    const m2 = {};
    Object.keys(band2).forEach(k => {
      const a = band2[k]; if (!a.length) return;
      const m = a.reduce((x, y) => x + y, 0) / a.length;
      m2[k] = m;
      console.log("  " + k + " n=" + String(a.length).padStart(4) + "  等权 " + (m >= 0 ? "+" : "") + m.toFixed(2) + "%");
    });

    /* ★★ 「口径冲突 → 未定」自动判定（2026-09-24 外审新增）。
     * 池内分层与指数分层是**两个独立口径**。二者方向相反时，正确结论只能是"未定"——
     * 上一次我在两口径相反的情况下挑了对自己有利的那个说"支持"，那是确认偏误。
     * 这里把这条纪律写成代码：只要符号相反就强制打印"未定"并指出冲突来源。 */
    const poolDiff = (m2["小盘"] != null && m2["大盘"] != null) ? (m2["小盘"] - m2["大盘"]) : null;
    const idx = c => { const f = Q[c]; return (f && num(f[32]) != null) ? num(f[32]) : null; };
    const idxDiff = (idx("sh000852") != null && idx("sh000016") != null) ? (idx("sh000852") - idx("sh000016")) : null;
    console.log("\n=== 口径交叉核对（市值效应是否成立）===");
    console.log("  口径A 池内等权（剔行业结构）：小盘 − 大盘 = " + (poolDiff == null ? "—" : (poolDiff >= 0 ? "+" : "") + poolDiff.toFixed(2) + "pp") + "（" + (poolDiff > 0 ? "小盘抗跌" : "小盘更弱") + "）");
    console.log("  口径B 指数：中证1000 − 上证50 = " + (idxDiff == null ? "—" : (idxDiff >= 0 ? "+" : "") + idxDiff.toFixed(2) + "pp") + "（" + (idxDiff > 0 ? "小盘抗跌" : "小盘更弱") + "）");
    if (poolDiff == null || idxDiff == null) console.log("  → 有一侧不可算，**不下结论**。");
    else if (poolDiff * idxDiff < 0) {
      console.log("  → **两个口径方向相反 ⇒ 结论「未定」**，不许挑对自己有利的那个说「支持」。");
      console.log("     冲突来源：池子是自选产业链名单（大盘股扎堆 AI/光模块），指数是全市值加权，两者行业构成不同。");
    } else console.log("  → 两个口径方向一致，可以采信；但仍是**单日**读数，不构成统计结论。");
  }
})();
