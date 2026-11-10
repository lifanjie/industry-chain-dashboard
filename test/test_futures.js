#!/usr/bin/env node
/* =============================================================================
 * test_futures.js — 期货看板的专项测试（离线 / --server / 真实浏览器三层）
 *
 * 为什么必须单独测：期货数据的坑全在"字段布局"上 —— 新浪 hf_（外盘）、nf_（国内商品）、
 * nf_（中金所）是三套不同布局，按错的那套解析会算出 +2991% / +367770% 这种垃圾涨跌幅，
 * 而且**不会报错**，只会静静显示错数字。所以这里用固定样本把三套布局钉死。
 *
 * 用法：
 *   node test_futures.js                 # 离线（解析 + 数据完整性 + 五处登记）
 *   node test_futures.js --server N      # 追加接口测试（需服务跑在端口 N）
 *   node test_futures.js --browser N     # 追加真实浏览器渲染测试（需 Chrome/Edge）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), http = require("http");
const DIR = path.resolve(__dirname, "..");
/* 工程化 P3：前端已分层（public/ 页面与壳、public/js 脚本），但 **URL 名保持扁平** ——
 * 统一的 URL→文件 解析在 static_paths.js（server.js 用的是同一份）。 */
const SP = require(path.join(DIR, "static_paths.js"));
const PUB = rel => SP.resolveStatic(rel) || path.join(DIR, rel);
const DATA = require(path.join(DIR, "data_root.js")).DATA;   /* ★ N194：数据根（跟着 DSH_DATA_DIR 走），别再写死 DIR/data */
const args = process.argv.slice(2);
const PORT = parseInt((args.find(a => /^\d+$/.test(a))) || "0", 10);
const WITH_SERVER = args.includes("--server") || args.includes("--browser");
const WITH_BROWSER = args.includes("--browser");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");
const sleep = ms => new Promise(r => setTimeout(r, ms));

const FC = require("../src/core/futures_core.js");
const globals = (file, names) => {
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(PUB(file), "utf8") +
    "\n;this.__R={" + names.map(n => n + ":(typeof " + n + "!==\"undefined\"?" + n + ":undefined)").join(",") + "};", sb);
  return sb.__R;
};
const { FUT_GROUPS, FUT_DEFAULT, FUT_MAP, FUT_UNIT, futUnit } = globals("futures_data.js", ["FUT_GROUPS", "FUT_DEFAULT", "FUT_MAP", "FUT_UNIT", "futUnit"]);
const { PRESETS } = globals("presets.js", ["PRESETS"]);
const html = fs.readFileSync(PUB("storage_dashboard.html"), "utf8");
const mob = fs.readFileSync(PUB("mobile.html"), "utf8");

/* ---------- 固定样本：三套布局各造一条 ---------- */
function nfCommodity(o) {                      // nf_ 商品版：44 字段，[0] 是名称
  const f = new Array(44).fill("0.000");
  f[0] = o.name; f[1] = o.time || "230000"; f[2] = o.open; f[3] = o.high; f[4] = o.low;
  f[6] = o.price; f[7] = o.prev; f[10] = o.prevSettle; f[13] = o.hold || "100"; f[14] = o.vol || "200";
  f[15] = o.ex || "沪"; f[16] = o.prod || o.name; f[17] = o.date || "2026-09-15";
  return f.join(",");
}
function nfCffex(o) {                          // nf_ 中金所版：50 字段，[0] 是数字（判别依据）
  o = o || {};
  const f = new Array(50).fill("0.000");
  /* 默认值 = 2026-09-24 IF2610 的**真实**样本（与中金所官网 XML 逐字段对拍过） */
  f[0] = o.open || "4495.000"; f[1] = o.high || "4495.000"; f[2] = o.low || "4426.000";
  f[3] = o.price || "4428.000"; f[4] = o.vol || "25746"; f[5] = o.amt || "114712729.800";
  f[6] = o.hold || "52944.000"; f[7] = o.last || "4428.000"; f[14] = o.prev || "4510.600";
  f[36] = o.date || "2026-09-24"; f[37] = o.time || "15:00:00"; f[49] = o.name || "沪深300指数期货2610";
  return f.join(",");
}

section("1. 解析：外盘 hf_（15 字段）");
(() => {
  /* 真实抓取样本：hf_CL 纽约原油，现价 105.710 / 昨收 101.390 → +4.26% */
  const raw = ["105.710", "", "105.620", "105.630", "106.750", "101.210", "03:28:09",
    "101.390", "102.010", "0", "1", "4", "2026-09-16", "纽约原油", "0"].join(",");
  const r = FC.parse('var hq_str_hf_CL="' + raw + '";')[0];
  chk("识别为 hf_ 且取到现价", r && r.c === "hf_CL" && r.price === 105.71, r && "price=" + r.price);
  chk("昨收取 [7]、最高取 [4]、最低取 [5]", r.prev === 101.39 && r.high === 106.75 && r.low === 101.21);
  chk("涨跌幅按昨收计算（+4.26%）", Math.abs(r.pct - 4.261) < 0.01, "pct=" + r.pct.toFixed(3));
  chk("名称取 [13]、时间取 [6]", r.name === "纽约原油" && r.time === "03:28:09");
  chk("外盘不暴露未经验证的持仓/成交字段", r.hold === null && r.vol === null);
})();

section("2. 解析：国内商品 nf_（44 字段）");
(() => {
  const raw = nfCommodity({ name: "螺纹钢连续", price: "3121.000", prev: "3122.000", prevSettle: "3122.000", open: "3113.000", high: "3136.000", low: "3111.000", hold: "1582227.000", vol: "401646", prod: "螺纹钢" });
  const r = FC.parse('var hq_str_nf_RB0="' + raw + '";')[0];
  chk("最新价取 [6]（不是 [0]，[0] 是名称）", r && r.price === 3121, r && "price=" + r.price);
  chk("★ 昨结算取 [10]（[7] 是**当日**结算）、今开 [2]、高 [3]、低 [4]", r.prev === 3122 && r.open === 3113 && r.high === 3136 && r.low === 3111, "[10]=" + r.prev);
  chk("涨跌幅 -0.03%（若按错布局会得到巨大值）", Math.abs(r.pct + 0.032) < 0.01, "pct=" + r.pct.toFixed(3));
  chk("持仓 [13] / 成交 [14] / 交易所 [15] / 品种 [16]", r.hold === 1582227 && r.vol === 401646 && r.exchange === "沪" && r.name === "螺纹钢");
  chk("时间 230000 → 23:00", r.time === "23:00", r.time);
  chk("日期取 [17]", r.date === "2026-09-15");
  chk("无 suspect 标记", !r.suspect);
})();

section("3. 解析：中金所 nf_（50 字段）—— 布局已用官方 XML 验证，必须**正确解析**（不再拒收）");
(() => {
  /* 真实样本：2026-09-24 IF2610。官方 XML = 开4495/高4495/低4426/收4428/量25746/持仓52944/昨结4510.6 */
  const r = FC.parse('var hq_str_nf_IF2610="' + nfCffex() + '";')[0];
  chk("不再标记 unsupported，且取到价格", r && !r.unsupported && r.price === 4428,
    r && ("price=" + r.price + " unsupported=" + r.unsupported));
  chk("开[0]/高[1]/低[2] 与官方一致（4495/4495/4426）", r.open === 4495 && r.high === 4495 && r.low === 4426);
  chk("昨结算取 [14]（4510.6）→ 涨跌幅 −1.83%", r.prev === 4510.6 && Math.abs(r.pct + 1.831) < 0.01,
    "pct=" + (r.pct === null ? "null" : r.pct.toFixed(3)));
  chk("量[4]/持仓[6] 与官方一致（25746/52944）", r.vol === 25746 && r.hold === 52944);
  chk("名称取 [49]、日期 [36]、时间 [37] 原样（不再过 hhmm）",
    r.name === "沪深300指数期货2610" && r.date === "2026-09-24" && r.time === "15:00:00");
  chk("交易所标为中金所、layout=cffex", r.exchange === "中金所" && r.layout === "cffex");
  /* 回归锁：按商品布局解析这条会得到 +2991% 并被标 suspect —— 现在必须不被误标 */
  chk("不再被 suspect 误标（旧商品布局会得到 +2991%）", !r.suspect);
  chk("usable() 现在把它算作可用", FC.usable([r]).length === 1);
  /* 国债：真实样本 TF2612，[37]=15:15:00（与国债品种收盘时间一致，是布局正确的旁证） */
  const tf = FC.parse('var hq_str_nf_TF2612="' + nfCffex({
    open: "106.555", high: "106.585", low: "106.535", price: "106.565", vol: "51091",
    hold: "235673.000", prev: "106.535", time: "15:15:00", name: "5年期国债期货2612"
  }) + '";')[0];
  chk("国债同样解析正确（106.565 / 昨结 106.535 / 15:15:00）",
    tf.price === 106.565 && tf.prev === 106.535 && tf.time === "15:15:00");
  /* 宁可不给也不猜：字段数既不是 44 也不足 45 → 丢弃 */
  chk("字段数不足 → 丢弃而不是猜", FC.parseOne("nf_X0", "1,2,3") === null);
})();

section("4. 解析：兜底与边界");
(() => {
  chk("可疑涨跌幅会被标记（|pct|>30 加 suspect）", (() => {
    const raw = nfCommodity({ name: "X连续", price: "9999.000", prev: "9999.000", prevSettle: "100.000", open: "1", high: "1", low: "1" });
    const r = FC.parse('var hq_str_nf_X0="' + raw + '";')[0];
    return r && r.suspect === true;
  })());
  chk("空值记录标记为 empty", (() => {
    const r = FC.parse('var hq_str_nf_ZC0="";')[0];
    return r && r.empty === true;
  })());
  chk("代码校验放行 hf_/nf_，拦住 URL 与穿越", FC.codeOk("hf_CL") && FC.codeOk("nf_RB0") &&
    !FC.codeOk("http://x") && !FC.codeOk("hf_../x") && !FC.codeOk("hf_") && !FC.codeOk("") && !FC.codeOk("IF0"));
  chk("多记录解析保持顺序与数量", (() => {
    const t = 'var hq_str_hf_GC="4342.100,,4340.700,4340.900,4358.200,4301.600,03:28:08,4351.900,4340.300,0,2,1,2026-09-16,纽约黄金,0";' +
      'var hq_str_nf_CU0="' + nfCommodity({ name: "铜连续", price: "107200.000", prev: "107240.000", open: "107430.000", high: "107630.000", low: "106890.000", prod: "铜" }) + '";';
    const a = FC.parse(t);
    return a.length === 2 && a[0].c === "hf_GC" && a[1].c === "nf_CU0" && FC.usable(a).length === 2;
  })());
})();

section("5. futures_data：无死链、分组/强度/方向合法");
(() => {
  const pool = {};
  Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => { pool[s.code] = s.name; }));
  const groups = {}; FUT_GROUPS.forEach(g => { groups[g.g] = 1; });
  const dead = [], wrongName = [], badMeta = [];
  let links = 0;
  Object.keys(FUT_MAP).forEach(fc => {
    if (!FC.codeOk(fc)) badMeta.push("代码 " + fc);
    if (!groups[FUT_MAP[fc].p]) badMeta.push(fc + " 分组 " + FUT_MAP[fc].p);
    (FUT_MAP[fc].items || []).forEach(it => {
      links++;
      if (!pool[it[0]]) dead.push(fc + "→" + it[0] + " " + it[1]);
      else if (pool[it[0]] !== it[1]) wrongName.push(it[0] + " 表里「" + it[1] + "」池里「" + pool[it[0]] + "」");
      if (it[2] !== 1 && it[2] !== 2) badMeta.push(fc + "→" + it[0] + " 强度 " + it[2]);
      if (it[3] !== undefined && it[3] !== 1 && it[3] !== -1) badMeta.push(fc + "→" + it[0] + " 方向 " + it[3]);
    });
  });
  chk("联动表无池外代码（死链）", dead.length === 0, dead.slice(0, 4).join(" ｜ "));
  chk("联动表股票名称与池内一致", wrongName.length === 0, wrongName.slice(0, 3).join(" ｜ "));
  chk("强度/方向/分组取值合法", badMeta.length === 0, badMeta.slice(0, 3).join(" ｜ "));
  chk("联动表规模合理（≥100 条）", links >= 100, links + " 条 / " + Object.keys(FUT_MAP).length + " 个品种");
  const dup = {}; let dupN = 0;
  FUT_DEFAULT.forEach(x => { if (dup[x.c]) dupN++; dup[x.c] = 1; if (!FC.codeOk(x.c)) badMeta.push("默认 " + x.c); if (!groups[x.g]) badMeta.push("默认 " + x.c + " 分组"); });
  chk("默认清单无重复且代码/分组合法", dupN === 0 && badMeta.length === 0);
  chk("常驻细条品种存在（A50 必须在）", FUT_DEFAULT.some(x => x.strip && x.c === "hf_CHA50CFD"));
  /* ★ 2026-09-25 收录中金所（布局经中金所官网 XML 验证）—— 断言从"必须未收录"反转为"必须已收录" */
  const CFFEX = ["nf_IF0", "nf_IH0", "nf_IC0", "nf_IM0", "nf_T0", "nf_TF0", "nf_TS0", "nf_TL0"];
  chk("中金所 8 个品种**已收录**进默认清单", CFFEX.every(c => FUT_DEFAULT.some(x => x.c === c)),
    CFFEX.filter(c => !FUT_DEFAULT.some(x => x.c === c)).join(",") || "全部在");
  chk("中金所有独立的 cffex 分组且该分组已声明", !!groups.cffex && CFFEX.every(c => FUT_DEFAULT.find(x => x.c === c).g === "cffex"));
  chk("中金所单位正确（股指=点、国债=元，**不是**国内商品默认的 元/吨）",
    FUT_UNIT.nf_IF0 === "点" && FUT_UNIT.nf_IC0 === "点" && FUT_UNIT.nf_T0 === "元" && FUT_UNIT.nf_TL0 === "元" &&
    futUnit("nf_IF2610") === "点" && futUnit("nf_T2612") === "元" && futUnit("nf_RB0") === "元/吨",
    "IF0=" + futUnit("nf_IF0") + " T0=" + futUnit("nf_T0") + " IF2610=" + futUnit("nf_IF2610") + " RB0=" + futUnit("nf_RB0"));
  chk("中金所告警阈值逐品种（国债必须远小于默认 def=2.5，否则永不告警）", (() => {
    const AC = require(path.join(DIR, "src", "core", "alerts_core.js"));
    return AC.futThreshold({}, "nf_IF0") === 1.9 && AC.futThreshold({}, "nf_IM0") === 2.6 &&
      AC.futThreshold({}, "nf_T0") === 0.3 && AC.futThreshold({}, "nf_TS0") === 0.1 &&
      AC.futThreshold({}, "nf_NOTLISTED0") === 2.5;
  })());
})();

section("5b. 期货日线归档（futures_bars_fetch：只归档 / 不进排序 / 服务端专用）");
(() => {
  const FB = require(path.join(DIR, "src", "fetch", "futures_bars_fetch.js"));
  /* ① 品种来源 = futures_data 的 FUT_DEFAULT 全部 hf_/nf_（不是另一份硬编码名单 —— 两处名单必然漂） */
  const codes = FB.loadCodes().map(x => x.c);
  chk("归档范围 = FUT_DEFAULT 全部 hf_/nf_ 品种（三族：中金所 / 国内商品 / 外盘）",
    codes.length >= 40 && codes.indexOf("nf_IF0") >= 0 && codes.indexOf("nf_RB0") >= 0 &&
    codes.indexOf("hf_CL") >= 0 && codes.indexOf("hf_CHA50CFD") >= 0,
    "共 " + codes.length + " 个（hf_ " + codes.filter(c => c.indexOf("hf_") === 0).length +
    " / nf_ " + codes.filter(c => c.indexOf("nf_") === 0).length + "）");
  /* ② 两族端点是**不同服务**，按前缀分派 */
  chk("endpointOf 按前缀分族（hf_ → GlobalFuturesService；nf_ → InnerFuturesNewService）",
    /GlobalFuturesService\.getGlobalFuturesDailyKLine\?symbol=CL$/.test(FB.endpointOf("hf_CL")) &&
    /InnerFuturesNewService\.getDailyKLine\?symbol=RB0$/.test(FB.endpointOf("nf_RB0")) &&
    /InnerFuturesNewService\.getDailyKLine\?symbol=IF0$/.test(FB.endpointOf("nf_IF0")),
    FB.endpointOf("hf_CL").slice(-46) + " | " + FB.endpointOf("nf_RB0").slice(-40));
  /* ② JSONP 解析：真实响应外层带 <script> 注释 + var 前缀，JSON 在最后一对括号里 */
  const sample = "/*<script>location.href='//sina.com';</script>*/ var _IF0=([" +
    '{"d":"2017-01-17","o":"3308.600","h":"3326.000","l":"3291.400","c":"3315.400","v":"10767"},' +
    '{"d":"2017-01-18","o":"3315.200","h":"3320.000","l":"3300.000","c":"3310.000","v":"10000"}]);';
  const rows = FB.parseKline(sample);
  chk("JSONP 解析出 d/c/v（跳过外层注释与 var）",
    !!rows && rows.length === 2 && rows[0].d === "2017-01-17" && rows[0].c === 3315.4 && rows[0].v === 10767,
    rows && JSON.stringify(rows[0]));
  /* ★ 外盘那一族的键名**不同**（date/close/volume）—— 只认一套会让外盘归档全空且不报错 */
  const sampleHf = "/*<script>location.href='//sina.com';</script>*/ var hf_CL=([" +
    '{"date":"2026-09-24","open":"94.760","high":"94.750","low":"92.040","close":"94.090","volume":"100"},' +
    '{"date":"2026-09-25","open":"95.000","high":"95.500","low":"94.000","close":"95.200","volume":"120"}]);';
  const rowsHf = FB.parseKline(sampleHf);
  chk("parseKline 兼容外盘键名（date/close/volume）",
    !!rowsHf && rowsHf.length === 2 && rowsHf[0].d === "2026-09-24" && rowsHf[0].c === 94.09 && rowsHf[1].v === 120,
    rowsHf && JSON.stringify(rowsHf[0]));
  chk("非 JSONP / 空 / 无有效行 → null（不抛）",
    FB.parseKline("") === null && FB.parseKline("garbage") === null &&
    FB.parseKline('var x=([{"d":"","c":"1"}]);') === null);
  /* ③ 归档**数据文件**是服务端专用：两个前端登记面都不该出现它
   *   （⚠️ 不能拿整个 server.js 去 indexOf —— 它现在**合法地**引用了抓取器与归档读取，
   *    要查的是 STATIC_ALLOW 这张白名单里有没有它；
   *    ⚠️ 同理不能拿整个 `tools/pack_deploy.js` 去 indexOf：它现在**合法地**把归档登记在
   *    `BACKEND_DATA`（服务端专用清单）里 —— 要查的是 `FRONTEND` 那张表。2026-09-26 实测踩过：
   *    粗查整文件时，上一次"补登记"反而把这条断言弄红了。） */
  const sw = fs.readFileSync(PUB("sw.js"), "utf8");
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const pack = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
  const allow = (srv.match(/STATIC_ALLOW\s*=\s*\[[\s\S]*?\]/) || [""])[0];
  /* 抽某个清单数组的**文本块**（`const X = [ … ];`）：必须用 `?];` 这种不依赖换行的收尾，
   * 因为数组写法可能把 `];` 收在最后一个条目同一行（`…"];`）。返回空串表示没抽到 —— 调用方要判空，
   * 否则"抽不到"会让断言**静默变永真**。 */
  const blockOf = name => {
    const m = pack.match(new RegExp("const " + name + " = \\[[\\s\\S]*?\\];"));
    return m ? m[0] : "";
  };
  const frontBlock = blockOf("FRONTEND");
  const bdBlock = blockOf("BACKEND_DATA");
  chk("归档**数据文件**不进前端（壳缓存 / STATIC_ALLOW 白名单 / 打包 FRONTEND 清单 均无）",
    !!frontBlock && sw.indexOf("futures_bars.js") < 0 && allow.indexOf("futures_bars.js") < 0 && frontBlock.indexOf("futures_bars.js") < 0,
    "STATIC_ALLOW 命中=" + (allow.indexOf("futures_bars.js") >= 0) + " sw=" + (sw.indexOf("futures_bars.js") >= 0) +
    " FRONTEND 命中=" + (frontBlock.indexOf("futures_bars.js") >= 0) + "（FRONTEND 块 " + frontBlock.length + " 字）");
  /* ★ 反向锁：它必须登记在 **BACKEND_DATA**（服务端专用数据清单）。
   *   漏登记时它**不会**被自动并入（数据文件不在 require 闭包里）⇒ 部署包静默少这个文件、
   *   期货日线上下文少一块且不报错（实测：修前打的 zip 里 grep 不到 futures_bars.js）。 */
  chk("归档**数据文件**已登记进 BACKEND_DATA（服务端专用清单；漏登记会静默不进包）",
    !!bdBlock && bdBlock.indexOf("futures_bars.js") >= 0,
    "BACKEND_DATA 块 " + bdBlock.length + " 字，命中=" + (bdBlock.indexOf("futures_bars.js") >= 0));
  /* ④ 产物若已生成 → 校验内部一致性（等长 / 升序 / meta 对齐）
   * ★ N194：原来写死成 `DIR` 与 `data` 两段拼接 ⇒ **`DSH_DATA_DIR` 重定向时它读的还是本仓**（同批套件两个数据根）。
   * ★ N194：缺产物时**也登记站点**（N177/N190 纪律）—— 原来整段 `else { chk("未生成（跳过…）") }` ⇒ 项数 112→110。 */
  let fb = null; try { fb = require(path.join(DATA, "futures_bars.js")); } catch (e) { }
  const FB_OK = !!(fb && fb.FUTURES_BARS);
  const NDF = "判不了：本机没有归档产物 `data/futures_bars.js`（先跑 node src/fetch/futures_bars_fetch.js）";
  const ks = FB_OK ? Object.keys(fb.FUTURES_BARS) : [];
  const badF = FB_OK ? ks.filter(c => {
    const b = fb.FUTURES_BARS[c];
    return !(b.d.length === b.c.length && b.c.length === b.v.length && b.d.length > 20);
  }) : [];
  chk("归档产物 d/c/v 等长且非空（" + ks.length + " 个品种）", FB_OK ? badF.length === 0 : true, FB_OK ? badF.join(",") : NDF);
  const mono = FB_OK ? ks.every(c => {
    const d = fb.FUTURES_BARS[c].d;
    for (let i = 1; i < d.length; i++) if (d[i] <= d[i - 1]) return false;
    return true;
  }) : false;
  chk("归档产物日期严格升序（升序约定不能被破坏）", FB_OK ? mono : true, FB_OK ? "" : NDF);
  chk("meta 与产物一致（codes / n / last 格式）",
    FB_OK ? (fb.FUTURES_BARS_META.codes === ks.length && fb.FUTURES_BARS_META.n >= 20 && /^\d{4}-\d{2}-\d{2}$/.test(fb.FUTURES_BARS_META.last)) : true,
    FB_OK ? "" : NDF);
  /* ★ N194：数据根不许写死（`DSH_DATA_DIR` 重定向时同批套件出现两个数据根 —— N179 那类） */
  chk("★ N194：归档读的是**数据根**（源码里不再有写死的 `DIR/data` 拼接）",
    !/path\.join\(DIR, "data"/.test(fs.readFileSync(__filename, "utf8")), "数据根=" + DATA);
  /* ⑤ 日线上下文 histCtx：纯函数，只陈述事实（20 日新低/新高、连涨连跌），**不给方向判断** */
  const up = []; for (let i = 0; i < 30; i++) up.push(100 + i);
  const mk = a => ({ d: a.map((_, i) => "2026-07-" + String(i + 1).padStart(2, "0")), c: a.slice(), v: a.map(() => 1) });
  const bars30 = mk(up);
  chk("histCtx：价格高于 20 日区间 → newHigh20，且 20 日涨幅算对",
    (() => { const c = FB.histCtx({ X: bars30 }, "X", 200, null); return c && c.newHigh20 === true && c.newLow20 === false && c.chg20 === 81.82; })(),
    JSON.stringify(FB.histCtx({ X: bars30 }, "X", 200, null)));
  chk("histCtx：价格低于 20 日区间 → newLow20（递增序列里只有今天在跌 ⇒ 连跌 -1）",
    (() => { const c = FB.histCtx({ X: bars30 }, "X", 50, null); return c && c.newLow20 === true && c.newHigh20 === false && c.streak === -1; })(),
    JSON.stringify(FB.histCtx({ X: bars30 }, "X", 50, null)));
  /* 连跌天数：末三根递减 + 今天更低 ⇒ -3；再往前持平即停 */
  const dn = up.slice(0, 27).concat([126, 125, 124]);
  chk("histCtx：连跌天数正确（连跌 3 天后遇持平即停 ⇒ -3）",
    (() => { const c = FB.histCtx({ X: mk(dn) }, "X", 123, null); return c && c.streak === -3; })(),
    JSON.stringify(FB.histCtx({ X: mk(dn) }, "X", 123, null)));
  chk("histCtx：归档末根已是当天 → 先剔掉再算窗口（n 减 1，不把今天当历史基准）",
    (() => { const c = FB.histCtx({ X: bars30 }, "X", 200, "2026-07-30"); return c && c.n === 29; })(),
    JSON.stringify(FB.histCtx({ X: bars30 }, "X", 200, "2026-07-30")));
  chk("histCtx：数据不足/缺品种/价格非法/整包为空 → null（不抛、不给半成品）",
    FB.histCtx({ X: bars30 }, "MISSING", 100, null) === null &&
    FB.histCtx({ X: mk(up.slice(0, 10)) }, "X", 100, null) === null &&
    FB.histCtx({ X: bars30 }, "X", NaN, null) === null && FB.histCtx(null, "X", 100, null) === null);
  /* ⑥ 服务端确实把上下文随行情下发（否则前端那段徽章永远拿不到数据） */
  const srvSrc = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  chk("server.js 读归档并下发 ctx（且用 mtime 缓存而不是 require 缓存）",
    /futuresHist\(\)/.test(srvSrc) && /out\.ctx = ctx/.test(srvSrc) && /FuturesBars\.histCtx/.test(srvSrc) &&
    !/require\(path\.join\(DATA, "futures_bars\.js"\)\)/.test(srvSrc));
  const viewSrc = fs.readFileSync(path.join(DIR, "public", "js", "futures_view.js"), "utf8");
  chk("futures_view.js 渲染日线上下文徽章（futCtx + futCtxHtml）",
    /futCtx = j\.ctx \|\| \{\}/.test(viewSrc) && /function futCtxHtml/.test(viewSrc) && /futCtxHtml\(w\.c\)/.test(viewSrc));
})();

section("6. 五处登记一致性（漏登记会让静态检查静默失效）");
(() => {
  const FILES = ["futures_core.js", "futures_data.js", "futures_view.js"];
  const sw = fs.readFileSync(PUB("sw.js"), "utf8");
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const tst = fs.readFileSync(path.join(DIR, "test", "test_dashboard.js"), "utf8");
  const pack = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
  FILES.forEach(f => {
    chk("桌面 HTML 引用 " + f, html.indexOf('<script src="' + f + '"></script>') >= 0);
    chk("移动 HTML 引用 " + f, mob.indexOf('<script src="' + f + '"></script>') >= 0);
    chk("sw.js SHELL 登记 " + f, sw.indexOf('"./' + f + '"') >= 0);
    chk("server.js STATIC_ALLOW 登记 " + f, srv.indexOf('"' + f + '"') >= 0);
    chk("pack_deploy 打包清单含 " + f, pack.indexOf('"' + f + '"') >= 0 || pack.indexOf('"public/js/' + f + '"') >= 0 || pack.indexOf('"data/' + f + '"') >= 0 || ["core","server","fetch","shared"].some(d => pack.indexOf('"src/' + d + '/' + f + '"') >= 0));
  });
  chk("test_dashboard FRONTEND_JS 含 futures_view.js", tst.indexOf('"futures_view.js"') >= 0);
  chk("test_dashboard 的四处自检正则已覆盖 futures_view",
    /futures_view/.test((tst.match(/const split=tags\.filter\(f=>\/\^\(([^)]+)\)/) || [])[1] || ""));
  chk("sw.js 缓存版本已提升（壳文件变了必须 bump）", /dsh-shell-v(\d{3,}|1[7-9]|[2-9][0-9])/.test(sw));
  chk("桌面 HTML 有容器 #futStrip 与 #futTheme", /id="futStrip"/.test(html) && /id="futTheme"/.test(html));
  /* ★ P2 #9：`switchTab('FUT')` 的接线方式可能是内联 `onclick=`，也可能是事件委托 `data-act="switchTab" data-arg='["FUT"]'`。
   * 断言只关心"期货 tab 能不能切过去"，两种写法都接受。 */
  chk("移动 HTML 有容器与期货 tab", /id="futStrip"/.test(mob) && /id="tabFUT"/.test(mob) &&
    (/switchTab\('FUT'\)|switchTab\("FUT"\)/.test(mob) || /data-act="switchTab"[^>]*FUT/.test(mob)));
  chk("server.js 注册了 /api/futures 路由", srv.indexOf('"/api/futures"') >= 0);
  chk("/api/futures 在 GET-only 方法白名单里", /api\/fx" \|\| p === "\/api\/futures"/.test(srv));
  chk("代理做了代码白名单校验（不是任意 URL 跳板）", /FuturesCore\.codeOk/.test(srv));
})();

section("7. 期货告警规则（alerts_core.evalFutures）");
{
  const AC = require("../src/core/alerts_core.js");
  const q = (c, pct, extra) => Object.assign({ c: c, market: c.slice(0, 2), name: c, price: 100, prev: 100, pct: pct }, extra || {});
  const cfg = AC.FUT_DEFAULT;

  chk("阈值：单列品种取表内值（原油 3%）", AC.futThreshold(cfg, "hf_CL") === 3);
  chk("阈值：未单列品种取默认 def", AC.futThreshold(cfg, "nf_NOTLISTED0") === cfg.def);
  chk("阈值：自定义 cfg.pct 可覆盖", AC.futThreshold({ pct: { hf_CL: 5 } }, "hf_CL") === 5);
  chk("阈值：A50 用更小的 0.8%（否则 A50 从不告警）", AC.futThreshold(cfg, "hf_CHA50CFD") === 0.8);

  const hit = AC.evalFutures(cfg, [q("hf_CL", 4.47), q("hf_GC", 0.3)], FUT_MAP);
  chk("只有越过阈值的才告警", hit.length === 1 && hit[0].code === "hf_CL", "命中 " + hit.length + " 条");
  chk("告警含阈值与联动提示（利好/承压）",
    /阈值 3%/.test(hit[0].msg) && /利好/.test(hit[0].msg) && /承压/.test(hit[0].msg), hit[0].msg.slice(0, 56));
  chk("level 按涨跌给（涨=up，跌=down）", hit[0].level === "up" &&
    AC.evalFutures(cfg, [q("hf_CL", -4.47)], FUT_MAP)[0].level === "down");
  chk("dir=down 时不推上涨", AC.evalFutures(Object.assign({}, cfg, { dir: "down" }), [q("hf_CL", 4.47)], FUT_MAP).length === 0);
  chk("dir=up 时不推下跌", AC.evalFutures(Object.assign({}, cfg, { dir: "up" }), [q("hf_CL", -4.47)], FUT_MAP).length === 0);
  chk("on=false 全部不告警", AC.evalFutures(Object.assign({}, cfg, { on: false }), [q("hf_CL", 9)], FUT_MAP).length === 0);
  chk("suspect 不告警（字段错位时宁可漏报，不假报）", AC.evalFutures(cfg, [q("hf_CL", 40, { suspect: true })], FUT_MAP).length === 0);
  chk("unsupported / empty 记录不告警",
    AC.evalFutures(cfg, [{ c: "nf_IF0", unsupported: "x" }, { c: "nf_ZC0", empty: true }], FUT_MAP).length === 0);
  chk("按异动幅度降序（推送标题取第一条）", (() => {
    const r = AC.evalFutures(cfg, [q("hf_CL", 3.2), q("nf_LC0", 9.9)], FUT_MAP);
    return r.length === 2 && r[0].code === "nf_LC0";
  })());
  chk("无 FUT_MAP 映射时也能告警（只是没有联动提示）", (() => {
    const r = AC.evalFutures(cfg, [q("hf_CL", 4.5)], null);
    return r.length === 1 && r[0].msg.indexOf("利好") < 0;
  })());
}

section("8. 告警管线不变量（时间戳 / 去重 / 独立通道）");
{
  const AC = require("../src/core/alerts_core.js");
  const AS = require("../src/server/alerts_server.js");
  const raw = AC.evalFutures(AC.FUT_DEFAULT, [{ c: "hf_CL", market: "hf", name: "纽约原油", price: 100, pct: 4.5 }], FUT_MAP);

  chk("stampFutures 补 ts 与 label —— 漏了会让去重彻底失效（真实踩过的 bug）", (() => {
    const st = AS.stampFutures(raw);
    return st.length === 1 && !!st[0].ts && !isNaN(Date.parse(st[0].ts)) && st[0].label === "期货异动";
  })());
  chk("去重记忆生效：同 code+rule 在窗口内被抑制", (() => {
    const st = AS.stampFutures(raw);
    const r = AS.dedupFilter(st.slice(), { items: st.slice() }, 30);
    return r.keep.length === 0 && r.dropped.length === 1;
  })());
  chk("无 ts 的条目**无法**被去重（把这个 bug 钉住）", (() => {
    const r = AS.dedupFilter(raw.slice(), { items: raw.slice() }, 30);
    return r.keep.length === 1 && r.dropped.length === 0;
  })());
  const src = fs.readFileSync(path.join(DIR, "src", "server", "alerts_server.js"), "utf8");
  chk("期货条目在 stockPicked 之后拼接（不受 ALERT_MIN_LEVEL 过滤）",
    /const picked = stockPicked\.concat\(futItems\)/.test(src));
  const wiring = (function () { try { return fs.readFileSync(path.join(DIR, "src", "server", "boot_timers.js"), "utf8"); } catch (e) { return ""; } })();
  chk("期货有独立节拍 refreshFutures（快照钩子只覆盖A股时段，夜里靠它）",
    /async function refreshFutures/.test(src) && /function startFuturesAlerts/.test(wiring));
  chk("阈值取自 alerts_core 这唯一规则源（不另写一份）",
    /AAlerts\.FUT_DEFAULT/.test(src) && /AAlerts\.evalFutures/.test(src));
  chk("若禁用则明确关闭（ALERT_FUT=0 / ALERT_FUT_MIN=0）",
    /ALERT_FUT === "0"/.test(src) && /ALERT_FUT_MIN === "0"/.test(wiring));

  /* 阈值编辑界面（前端「⚙ 预警设置」） */
  const RT = fs.readFileSync(PUB("render_table.js"), "utf8");
  chk("「⚙ 预警设置」弹窗里已挂上期货阈值区块", /\+[\s\S]{0,40}aaFutSectionHtml\(\)/.test(RT));
  chk("期货阈值写进**同一份** aacfg（从而走 /api/sync 同步到服务端）",
    /aaCfg\.fut/.test(RT) && /function aaFutSetPct/.test(RT) && /saveAACfg\(\)/.test(RT));
  /* 内联事件写在单引号字符串里，源码实际是 aaFutSet(\'def\' —— 前后各有一个转义反斜杠。
   * 与其拼脆弱的转义正则，不如先去掉反斜杠再匹配。 */
  const RTn = RT.replace(/\\/g, "");
  /* ★ P2 #9：接线可能写成内联 `onchange="aaFutSet('def', this.value)"`，也可能是委托
   * `data-act="aaFutSet" data-arg="[&quot;def&quot;,&quot;@value&quot;]"`（上面已去掉反斜杠，故匹配 `&quot;def&quot;`）。 */
  const wired = (act, key) => new RegExp("onchange=\"aaFutSet\\(." + key).test(RTn) ||
    new RegExp("data-act=\"aaFutSet\"[^>]*" + key).test(RTn);
  chk("四类编辑都在：逐品种阈值 / 默认值 / 方向 / 恢复出厂",
    /function aaFutSetPct/.test(RT) && (wired("aaFutSet", "def") || /aaFutSet\('def'/.test(RTn)) &&
    (wired("aaFutSet", "dir") || /aaFutSet\('dir'/.test(RTn)) && /function aaFutReset/.test(RT));
  chk("编辑项挂在正确的 DOM 事件上（onchange 而非 onclick）",
    wired("aaFutSet", "def") && wired("aaFutSet", "dir") && wired("aaFutSet", "on") &&
    !/onclick="aaFutSet\(/.test(RTn));
  chk("有效配置 = 出厂默认 ⊕ 用户覆盖（只存覆盖项）",
    /function aaFutDefault/.test(RT) && /Object\.assign\(\{\}, d\.pct, f\.pct/.test(RT) &&
    /delete aaCfg\.fut\.pct\[code\]/.test(RT));
  chk("改阈值后立即重渲染面板 ⚡（不必等服务端下一轮下发）",
    /if \(typeof futRender === "function"\) futRender\(\)/.test(RT) &&
    /typeof aaFut === "function"/.test(fs.readFileSync(PUB("futures_view.js"), "utf8")));
}

/* ---------- 服务端接口 ---------- */
const httpReq = (o, b) => new Promise((res, rej) => {
  const r = http.request(o, rr => { let s = ""; rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: s })); });
  r.on("error", rej); if (b) r.write(b); r.end();
});
const getJSON = u => new Promise((res, rej) => {
  http.get(u, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej);
});

(async () => {
  /* ---------- 8b. 抓取层：futures_fetch（全离线：注入 fetchText，不碰网络） ----------
   * 为什么补这一节：`futures_fetch.js` 在 structure_audit 的"测试完全没提到"名单里 —— 它却是
   * 面板与期货告警**共用**的抓取/缓存层（当初拆出来就是为了两处价格不漂移），改坏了没有任何断言会红。
   * 这里只测"注入之后的行为"：白名单规范化、缓存命中/绕过、**上游抖动时退回上一次成功值**。 */
  {
    const FF = require("../src/fetch/futures_fetch.js");
    section("8b. 抓取层 futures_fetch（注入 fetchText，全离线）");
    chk("normalizeCodes：去空/去重/过白名单（URL 与穿越串被拦）",
      FF.normalizeCodes(" hf_CL , hf_CL ,nf_RB0,IF0,,http://x ").join(",") === "hf_CL,nf_RB0",
      JSON.stringify(FF.normalizeCodes(" hf_CL , hf_CL ,nf_RB0,IF0,,http://x ")));
    chk("normalizeCodes：超过 MAX_CODES 截断、空输入安全",
      FF.normalizeCodes(Array.from({ length: 100 }, (_, i) => "hf_C" + i)).length === FF.MAX_CODES &&
      FF.normalizeCodes(null).length === 0, "MAX_CODES=" + FF.MAX_CODES);
    chk("decode：ASCII 部分原样保留（编入 ICU 与否都不影响代码/数字）",
      FF.decode(Buffer.from("hf_CL,105.710", "ascii")).indexOf("hf_CL,105.710") === 0);
    const raw = ["105.710", "", "105.620", "105.630", "106.750", "101.210", "03:28:09",
      "101.390", "102.010", "0", "1", "4", "2026-09-16", "纽约原油", "0"].join(",");
    const text = 'var hq_str_hf_CL="' + raw + '";';
    const good = await FF.fetchQuotes("hf_CL", { fetchText: () => Promise.resolve(text), fresh: true });
    chk("fetchQuotes：注入抓取函数后解析可用（ok/ask/items/usable）",
      good.ok === true && good.ask === "hf_CL" && good.items.length === 1 && good.usable === 1 && good.missing.length === 0,
      "usable=" + good.usable);
    const hit = await FF.fetchQuotes("hf_CL", { fetchText: () => Promise.reject(new Error("不该被调用")) });
    chk("fetchQuotes：TTL 内命中缓存（不再打上游）", hit.cached === true && hit.items.length === 1);
    const byp = await FF.fetchQuotes("hf_CL", { fetchText: () => Promise.resolve(text), fresh: true });
    chk("fetchQuotes：fresh 绕过缓存", byp.cached === false && byp.ok === true);
    const stale = await FF.fetchQuotes("hf_CL", { fetchText: () => Promise.reject(new Error("HTTP 456")), fresh: true });
    chk("fetchQuotes：上游失败退回上一次成功值并标 stale（告警不因抖动变空）",
      stale.stale === true && stale.cached === true && stale.items.length === 1 && /HTTP 456/.test(stale.error || ""),
      stale.error);
    chk("fetchQuotes：非法代码直接 ok:false（不白发一次请求）",
      (await FF.fetchQuotes("IF0", { fetchText: () => Promise.reject(new Error("不该被调用")) })).ok === false);
    const part = await FF.fetchQuotes("hf_CL,nf_RB0", { fetchText: () => Promise.resolve(text), fresh: true });
    chk("fetchQuotes：多代码时如实报 missing（缺的没被伪装成有）",
      part.missing.join(",") === "nf_RB0" && part.usable === 1, "missing=" + part.missing.join(","));
  }

  let cookie = "";
  if (WITH_SERVER && PORT) {
    section("9. 接口 /api/futures（端口 " + PORT + "）");
    const lb = JSON.stringify({ name: process.env.TEST_USER || "admin", pass: process.env.TEST_PASS || "admin123" });
    let lgCode = 0;
    try {
      const lg = await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(lb) } }, lb);
      lgCode = lg.code;
      cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];
    } catch (e) { }
    /* 登录失败必须立刻停：否则没 cookie 时 mobile.html 会 302 到 /login，
     * DOM 里什么都没有，后面的断言会抛 "Cannot read properties of null" 这种费解错误
     * （实测踩过：服务用 AUTH_OFF=1 启动时 /api/auth/login 返回 401）。 */
    if (lgCode !== 200 || !cookie) {
      console.error("登录失败（HTTP " + lgCode + "）：请确认服务未用 AUTH_OFF=1 启动，且账号密码正确。");
      process.exit(2);
    }
    const q = (p, m, b) => httpReq({ host: "127.0.0.1", port: PORT, path: p, method: m || "GET", headers: Object.assign({ Cookie: cookie }, b ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(b) } : {}) }, b);
    const r1 = await q("/api/futures?codes=hf_CHA50CFD,hf_CL,nf_RB0,nf_CU0,nf_IF0");
    let j1 = null; try { j1 = JSON.parse(r1.body); } catch (e) { }
    chk("200 且返回 items", r1.code === 200 && j1 && Array.isArray(j1.items), "HTTP " + r1.code);
    chk("可用记录 ≥4（A50/原油/螺纹/沪铜）", j1 && j1.usable >= 4, j1 && ("usable=" + j1.usable));
    chk("中金所代码不再被拒收（布局已用中金所官网 XML 验证）", j1 && (j1.unsupported || []).indexOf("nf_IF0") < 0, j1 && JSON.stringify(j1.unsupported));
    chk("所有可用记录都带价格且涨跌幅不超阈值", j1 && FC.usable(j1.items).every(x => x.price > 0 && (x.pct === null || Math.abs(x.pct) < FC.SUSPECT_PCT)));
    chk("/api/futures 下发告警阈值（面板 ⚡ 与推送依据同一组数）",
      !!(j1 && j1.alerts && j1.alerts.pct) && j1.alerts.pct.hf_CL === 3,
      j1 && j1.alerts ? ("hf_CL=" + j1.alerts.pct.hf_CL + "% / A50=" + j1.alerts.pct.hf_CHA50CFD + "% / def=" + j1.alerts.def + "%") : "缺 alerts 字段");
    const r2 = await q("/api/futures?codes=http://evil.com,hf_../x,hf_CL,hf_CL");
    let j2 = null; try { j2 = JSON.parse(r2.body); } catch (e) { }
    chk("非法代码被过滤、重复去重（只剩 hf_CL）", j2 && j2.ask === "hf_CL", j2 && j2.ask);
    chk("无合法代码 → 400", (await q("/api/futures?codes=evil,..%2F")).code === 400);
    chk("非 GET → 405", (await q("/api/futures", "POST", "{}")).code === 405);
    const a = await q("/api/futures?codes=hf_CL"), b2 = await q("/api/futures?codes=hf_CL");
    let ja = null, jb = null; try { ja = JSON.parse(a.body); jb = JSON.parse(b2.body); } catch (e) { }
    chk("30s 缓存生效（两次 ts 相同）", ja && jb && ja.ts === jb.ts);

    /* 整条管线可离线注入：用合成行情走完 解析 → 阈值判定 → 盖时间戳 → 去重 全流程，
     * 既不打网络也不写 alerts_log.json（dry 提前返回）。 */
    const AS = require("../src/server/alerts_server.js");
    const synth = 'var hq_str_hf_CL="105.7,,105.6,105.6,106.7,101.2,03:28:09,101.39,102.01,0,1,4,2026-09-16,纽约原油,0";';
    const rr = await AS.run({ futuresOnly: true, dry: true, fetchText: async function () { return synth; } });
    chk("离线注入整条管线：解析→阈值→打戳→去重 全通",
      rr.futEvaluated === 1 && rr.picked === 1 && !!rr.fut && rr.fut.usable === 1,
      "命中 " + rr.futEvaluated + " / 可用 " + (rr.fut && rr.fut.usable) + " / picked " + rr.picked);
    chk("离线管线产出的告警带 label 与合法时间戳",
      !rr.sample || rr.sample.length === 0 || rr.sample.every(x => x.label === "期货异动" && !isNaN(Date.parse(x.ts))),
      (rr.sample || []).map(x => x.code + "@" + x.ts).join(",") || "本轮被去重（日志已有近期记录）");

    /* 端到端：界面产出的 aacfg.fut 经真实 /api/sync 落盘，并且**真的改变告警判定**。
     * 这是"界面上改阈值 ⇒ 推送按新阈值"这条链路的唯一完整证明。
     * 用 try/finally 原样恢复 memo.json，绝不污染用户配置。 */
    /* ★ P3 lint 抓出的真缺陷连带修正：服务端写的是**数据根**的 `memo.json`
     * （`server.js` 原来是 `SNAPSHOT_DIR || ROOT` ⇒ 默认落在项目根，而 `alerts_server` 读 `data/memo.json`）。
     * 测试必须先指向服务端真正用的那个文件，否则"恢复原值"恢复的是另一个文件，断言也会莫名红。 */
    const MP = SP.resolveStatic("memo.json") || path.join(DIR, "memo.json");
    const rawMemo = fs.existsSync(MP) ? fs.readFileSync(MP, "utf8") : null;
    let curAcct = {};
    try { curAcct = (JSON.parse(rawMemo || "{}").accounts || {}).admin || {}; } catch (e) { }
    const payload = JSON.stringify({ aacfg: Object.assign({}, curAcct.aacfg || {}, {
      fut: { on: true, dir: "both", def: 2.5, pct: { hf_CL: 999 } }        // 999% 任何品种都到不了
    }) });
    const futNow = async () => (await AS.run({ futuresOnly: true, dry: true })).futEvaluated;
    const beforeN = await futNow();
    let syncCode = 0, midN = -1;
    try {
      const sr = await q("/api/sync", "POST", payload);
      syncCode = sr.code;
      midN = await futNow();
    } finally {
      if (rawMemo !== null) fs.writeFileSync(MP, rawMemo);
      else { try { fs.unlinkSync(MP); } catch (e) { } }
    }
    const backN = await futNow();
    chk("/api/sync 接受 aacfg.fut（嵌套键不被白名单丢弃）", syncCode === 200, "HTTP " + syncCode);
    chk("阈值改成 999% 后不再命中（界面改动确实决定推送）", midN === 0, "改前 " + beforeN + " → 改后 " + midN);
    chk("恢复 memo.json 后命中数回到原值（测试不污染用户配置）", backN === beforeN, "恢复后 " + backN + " / 原 " + beforeN);
  }

  /* ---------- 真实浏览器 ---------- */
  if (WITH_BROWSER && PORT) {
    const { spawn } = require("child_process");
    const CHROME = process.env.CHROME_PATH || [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
    if (!CHROME) { console.log("\n⚠ 未找到 Chrome/Edge，跳过浏览器测试（设 CHROME_PATH）"); }
    else {
      section("10. 真实浏览器渲染");
      const CDP = 8793;
      const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP,
        "--user-data-dir=" + path.join(process.env.TEMP, "futcdp" + process.pid), "about:blank"], { stdio: "ignore" });
      try {
        let ver = null;
        for (let i = 0; i < 60; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP + "/json/version"); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
        const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
        await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
        let id = 0; const pend = new Map();
        ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
        const send = (m, p, sid) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(sid ? { id: i, method: m, params: p, sessionId: sid } : { id: i, method: m, params: p })); });
        const target = await send("Target.createTarget", { url: "about:blank" });
        const at = await send("Target.attachToTarget", { targetId: target.result.targetId, flatten: true });
        const sid = at.result.sessionId;
        await send("Network.enable", {}, sid);
        if (cookie) await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
        const ev = async expr => {
          const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
          if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
          return r.result && r.result.result ? r.result.result.value : undefined;
        };
        await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
        await sleep(2500);
        const errs = await ev("JSON.stringify(window.__loadErrors||[])");
        let bad = []; try { bad = JSON.parse(errs); } catch (e) { }
        chk("桌面页无脚本加载错误", bad.length === 0, bad.join(" ｜ "));
        chk("futures_view.js 已挂载（window.futLoad 存在）", await ev("typeof window.futLoad==='function'") === true);
        chk("顶部细条已渲染且含“期货看板”", (await ev("(document.getElementById('futStrip')||{}).innerHTML||''")).indexOf("期货看板") >= 0);
        /* ★ 2026-11-10（§七百一十九）：桌面默认折叠分组（首屏让给主表）——先断默认值，再展开做既有断言。 */
        const collapsed0 = await ev("futCollapsed === true");
        chk("桌面默认折叠分组（首屏让给主表）", collapsed0);
        if (collapsed0) { await ev("futToggle()"); await sleep(150); }
        const cards = await ev("document.querySelectorAll('#futTheme .futcard').length");
        chk("分组卡片已渲染（≥5 组）", cards >= 5, "卡片 " + cards + " 个");
        const items = await ev("Object.keys(window.FUT_MAP||{}).length && (function(){var n=0;document.querySelectorAll('#futTheme .futitem').forEach(function(){});return document.querySelectorAll('#futTheme .futitem').length;})()");
        chk("分组内品种条目已渲染（≥20）", items >= 20, "条目 " + items + " 个");
        chk("行情已取到（futQuote 非空）", await ev("Object.keys(futQuote||{}).length") > 0, "记录 " + await ev("Object.keys(futQuote||{}).length") + " 条");
        chk("A50 出现在细条且带涨跌幅", /富时中国A50/.test(await ev("(document.getElementById('futStrip')||{}).innerHTML||''")));
        chk("面板阈值来自服务端下发（futThr('hf_CL')=3）", await ev("futThr('hf_CL')") === 3, "futThr=" + await ev("futThr('hf_CL')"));
        const hotIndep = await ev("(function(){var n=0;futWatch.forEach(function(w){var r=futQuote[w.c];if(r&&!r.suspect&&r.pct!=null&&Math.abs(r.pct)>=futThr(w.c))n++;});return n;})()");
        const hotPanel = await ev("futHotCount()");
        chk("⚡ 命中数 = 用同一阈值独立算出的结果（面板与推送不会两套口径）", hotIndep === hotPanel, "独立 " + hotIndep + " / 面板 " + hotPanel);
        chk("有品种越阈值时顶部显示「⚡ 异动 N」",
          hotPanel === 0 || /⚡ 异动/.test(await ev("(document.getElementById('futStrip')||{}).innerHTML||''")), "命中 " + hotPanel + " 个");
        /* 点开联动弹窗 */
        await ev("futOpenMap('hf_CL')");
        await sleep(300);
        const mask = await ev("(document.getElementById('futMask')||{}).style && document.getElementById('futMask').style.display");
        chk("点击品种能打开联动弹窗", mask === "flex", "display=" + mask);
        const body = await ev("(document.getElementById('futMaskBody')||{}).innerHTML||''");
        chk("弹窗列出 A股 且区分利好/承压", /中国石油/.test(body) && /利好/.test(body) && /承压/.test(body));
        chk("弹窗含“相关性假设、不是因果”的免责说明", /相关性假设/.test(body));
        await ev("futClose('futMask')");
        /* 编辑弹窗与折叠 */
        await ev("futOpenEdit()"); await sleep(250);
        /* 标题在 mask 头部、正文才在 Body 里 —— 断言要看真实内容（品种名 + 恢复默认按钮），
         * 而不是去 Body 里找只存在于标题的文案。 */
        const edDisp = await ev("(document.getElementById('futEditMask')||{}).style ? document.getElementById('futEditMask').style.display : ''");
        const edBody = await ev("(document.getElementById('futEditMaskBody')||{}).innerHTML||''");
        chk("编辑弹窗能打开", edDisp === "flex", "display=" + edDisp);
        chk("编辑弹窗列出现有品种与恢复默认", /螺纹钢/.test(edBody) && /恢复默认/.test(edBody), edBody.length + " 字节");
        await ev("futClose('futEditMask')");
        const before = await ev("document.querySelectorAll('#futTheme .futcard').length");
        await ev("futToggle()"); await sleep(150);
        const after = await ev("document.querySelectorAll('#futTheme .futcard').length");
        chk("折叠能隐藏分组卡片", before > 0 && after === 0, before + " → " + after);
        await ev("futToggle()");
        /* ---- 阈值编辑界面（⚙ 预警设置）---- */
        await ev("openModal('aAlertMask'); renderAAlertModal();");
        await sleep(350);
        const aaBody = await ev("(document.getElementById('aaBody')||{}).innerHTML||''");
        chk("「⚙ 预警设置」里出现期货阈值区块", /期货异动阈值/.test(aaBody) && /启用期货异动告警/.test(aaBody) && /推送方向/.test(aaBody));
        chk("列出可调品种（含原油/螺纹钢）与实时涨跌幅", /纽约原油/.test(aaBody) && /螺纹钢/.test(aaBody));
        chk("给出「按当前阈值会命中 N 个品种」预览", /会命中/.test(aaBody));
        const thrInput = await ev("(function(){var a=document.querySelectorAll('#aaBody input[type=number]');for(var i=0;i<a.length;i++){if((a[i].title||'').indexOf('hf_CL')>=0)return a[i].value;}return null;})()");
        chk("原油阈值输入框显示出厂默认 3%", thrInput === "3", "value=" + thrInput);
        /* ★ P2 #9 端到端：**默认阈值**输入框已改事件委托（`data-act="aaFutSet" data-arg='["def","@value"]'`）。
         * 这里真的派发一次 `change`，走委托层而不是直接调函数 —— 直接调 `aaFutSet(...)` 的测试
         * 对"属性写错了"完全瞎。（逐品种那一列 2026 P2 #9 也已委托化，见下面的实派发断言。） */
        const disp = await ev("(function(){var el=document.querySelector('#aaBody input[data-act=\"aaFutSet\"][type=number]');if(!el)return 'no-el';var b=(window.EVDelegate&&EVDelegate.stats.handled)||0;el.value='4.5';el.dispatchEvent(new Event('change',{bubbles:true}));return JSON.stringify({def:(typeof aaCfg==='object'&&aaCfg.fut)?aaCfg.fut.def:null,handled:((window.EVDelegate&&EVDelegate.stats.handled)||0)-b});})()");
        let dj = null; try { dj = JSON.parse(disp); } catch (e) { }
        chk("委托层接住输入框 change（@value 真的把值传给了 aaFutSet）",
          !!(dj && dj.handled >= 1 && dj.def === 4.5), disp);
        await ev("aaFutSet('def', 3)"); await sleep(200);            /* 还原，别污染后面的断言 */
        /* ★ P2 #9 收尾：逐品种那一列**也已**改事件委托（原来是内联 `onchange="aaFutSetPct('x', this.value)"`，
         * 这条断言当时是"还没搬"的护栏）。现在两层：① 静态确认没有内联形态、且 data-arg 带 @value；
         * ② 真派发 change，验证委托层把 **(code, 值) 两个参数**都传对（`fn()` 与 `fn(event)` 那类错参只有实派发能抓）。 */
        const RTraw = fs.readFileSync(PUB("render_table.js"), "utf8");
        chk("逐品种阈值输入框已改委托（data-act=aaFutSetPct + @value，无内联 onchange）",
          /data-act="aaFutSetPct"[^>]*@value/.test(RTraw) && !/onchange="aaFutSetPct\(/.test(RTraw));
        const dpx = await ev("(function(){var el=document.querySelector('#aaBody input[data-act=\"aaFutSetPct\"]');" +
          "if(!el)return JSON.stringify({noEl:true});" +
          "var code=JSON.parse(el.getAttribute('data-arg'))[0];" +
          "var def=(typeof aaFutDefault==='function'&&(aaFutDefault().pct||{})[code]);" +
          "var v=(def===undefined?7:def+1.5);var b=(window.EVDelegate&&EVDelegate.stats.handled)||0;" +
          "el.value=String(v);el.dispatchEvent(new Event('change',{bubbles:true}));" +
          "var pct=(aaCfg.fut&&aaCfg.fut.pct)||{};var ok=(pct[code]===v);" +
          "el.value='';el.dispatchEvent(new Event('change',{bubbles:true}));" +   /* 还原：留空 = 删掉覆盖项 */
          "return JSON.stringify({noEl:false,ok:ok,code:code,want:v,got:pct[code]===undefined?null:pct[code]," +
          "handled:((window.EVDelegate&&EVDelegate.stats.handled)||0)-b});})()");
        let djx = null; try { djx = JSON.parse(dpx); } catch (e) { }
        if (djx && djx.noEl) chk("逐品种阈值列在当前数据下为空（接线已由上面静态断言覆盖）", true, "跳过端到端派发");
        else chk("委托层接住逐品种阈值 change（code 与 @value 两参都对）",
          !!(djx && djx.ok && djx.handled >= 1), dpx);
        const beforeHot = await ev("futHotCount()");
        /* 不能假设"原油一定在命中"—— 外盘涨跌幅是**数据**不是代码，波动小的日子 beforeHot 就是 0，
         * 旧断言会在这种日子假失败。改成不变量：提高阈值绝不允许命中数**增加**；
         * 若原油原本确实命中，则必须严格减少。 */
        const hotCodes = await ev("(function(){var a=[];futWatch.forEach(function(w){var r=futQuote[w.c];var t=futThr(w.c);if(r&&!r.suspect&&r.pct!=null&&t!=null&&Math.abs(r.pct)>=t)a.push(w.c);});return a.join(',');})()");
        /* ★ 页面登录后 localStorage 的键是**按账号命名空间**的（`dsh:<user>:<key>`，见页面里的 `ukey()`），
         * 原来只读裸 `dsh_aacfg` ⇒ 登录态下永远读到 `{}`，这条断言长期假失败（与本轮 P3 连带修正）。 */
        const LSKEY = "dsh:" + (process.env.TEST_USER || "admin") + ":dsh_aacfg";
        const lsPct = () => ev("(function(){try{var raw=localStorage.getItem('" + LSKEY + "')||localStorage.getItem('dsh_aacfg')||'{}';var j=JSON.parse(raw);return JSON.stringify((j.fut&&j.fut.pct)||{});}catch(e){return 'ERR';}})()");
        await ev("aaFutSetPct('hf_CL', 8)"); await sleep(300);
        chk("改高阈值后 futThr 立即变为 8（本地优先，不等服务端下发）", await ev("futThr('hf_CL')") === 8, "futThr=" + await ev("futThr('hf_CL')"));
        const afterHot = await ev("futHotCount()");
        chk("改高阈值后 ⚡ 命中数不会增加（原油原本命中则必须减少）",
          afterHot <= beforeHot && (hotCodes.indexOf("hf_CL") < 0 || beforeHot === 0 || afterHot < beforeHot),
          "当前命中品种 [" + hotCodes + "] · " + beforeHot + " → " + afterHot);
        chk("写入同一份 dsh_aacfg（从而经 /api/sync 同步到服务端 memo.json）", /"hf_CL":\s*8/.test(await lsPct()), await lsPct());
        /* ★ 端到端锁（P3 抓出的真缺陷回归锁）：界面改阈值 ⇒ /api/sync ⇒ **服务端台账**
         * （`alerts_server.futCfg()` 读的就是这份 memo）。修之前这条链是断的：server.js 把 memo 写在项目根、
         * 告警读数据根 ⇒ 界面改了阈值推送却按旧的走。这里直接问服务端要 `/api/sync`（同一份存储），
         * 不用 sleep 猜落盘时刻 —— 轮询到出现为止。 */
        let synced = {};
        for (let t = 0; t < 8; t++) {
          await sleep(400);
          try {
            const sr2 = await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/sync", method: "GET", headers: { Cookie: cookie } });
            synced = (JSON.parse(sr2.body).data) || {};
            if (synced.aacfg && synced.aacfg.fut && synced.aacfg.fut.pct && synced.aacfg.fut.pct.hf_CL === 8) break;
          } catch (e) { }
        }
        chk("界面改动经 /api/sync 回到服务端台账（服务端告警读的就是这一份）",
          !!(synced.aacfg && synced.aacfg.fut && synced.aacfg.fut.pct && synced.aacfg.fut.pct.hf_CL === 8),
          "aacfg.fut=" + JSON.stringify(synced.aacfg && synced.aacfg.fut));
        await ev("aaFutSetPct('hf_CL', 3)"); await sleep(300);
        chk("改回默认值即删除覆盖项（配置保持精简）",
          await ev("futThr('hf_CL')") === 3 && !/hf_CL/.test(await lsPct()), "覆盖项 " + await lsPct());
        /* 方向：只推下跌时，上涨的品种不应再标 ⚡（否则标记就是在骗人） */
        await ev("aaFutSet('dir','down')"); await sleep(250);
        const downHotIndep = await ev("(function(){var n=0;futWatch.forEach(function(w){var r=futQuote[w.c];var t=futThr(w.c);if(r&&!r.suspect&&r.pct!=null&&t!=null&&r.pct<=-t)n++;});return n;})()");
        chk("方向=只推下跌时，⚡ 命中数恰为「下跌且越阈值」的数量（上涨的不再标 ⚡）",
          await ev("futHotCount()") === downHotIndep, "独立算出 " + downHotIndep + " / 面板 " + await ev("futHotCount()"));
        await ev("aaFutSet('dir','both')"); await sleep(200);
        await ev("aaFutReset()"); await sleep(300);
        chk("「期货阈值恢复出厂」清空覆盖项", await ev("futThr('hf_CL')") === 3 && !/hf_CL/.test(await lsPct()), "覆盖项 " + await lsPct());
        await ev("closeModal()");
        /* 移动端 tab */
        await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/mobile.html" }, sid);
        await sleep(2200);
        const mErr = await ev("JSON.stringify(window.__loadErrors||[])");
        let mBad = []; try { mBad = JSON.parse(mErr); } catch (e) { }
        chk("移动页无脚本加载错误", mBad.length === 0, mBad.join(" ｜ "));
        await ev("switchTab('FUT')"); await sleep(1500);
        chk("移动端期货 tab 能切到 viewFUT", await ev("document.getElementById('viewFUT').style.display") === "block");
        chk("移动端期货细条已渲染", (await ev("(document.getElementById('futStrip')||{}).innerHTML||''")).indexOf("期货看板") >= 0);
        chk("移动端分组卡片已渲染", await ev("document.querySelectorAll('#futTheme .futcard').length") >= 5);
        /* 回归：switchTab 被我加了一个分支，必须确认原有两栏没被破坏 */
        await ev("switchTab('A')"); await sleep(250);
        chk("移动端切回 A股栏正常", await ev("document.getElementById('viewA').style.display") === "block" &&
          await ev("document.getElementById('viewFUT').style.display") === "none");
        await ev("switchTab('US')"); await sleep(400);
        chk("移动端切到 美股栏正常", await ev("document.getElementById('viewUS').style.display") === "block" &&
          await ev("document.getElementById('viewFUT').style.display") === "none");
        ws.close();
      } finally { chrome.kill(); }
    }
  }

  console.log("\n" + "=".repeat(56));
  console.log((fail ? "✗ 失败 " + fail + " 项，" : "") + "✓ 通过 " + pass + " 项" + (fail ? "" : "（全部通过）"));
  process.exit(fail ? 1 : 0);
})();
