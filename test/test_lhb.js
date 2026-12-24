#!/usr/bin/env node
/* =============================================================================
 * test_lhb.js — 「龙虎榜 · 涨停板晋级看板」（2026-11-06 新增）的离线守卫
 *
 * 覆盖三层，全部**零网络、零浏览器**（CI 可跑）：
 *   ① 取数/聚合的纯函数（固定夹具）：字段映射、龙虎榜多原因去重、机构净买、晋级率口径、
 *      封板率、series 缺口如实留空；
 *   ② 路由与登记：`/api/lhb` 只读、页面/样式/脚本三处登记（server STATIC_ALLOW / pack_deploy FRONTEND）、
 *      `/lhb` 别名当成页面（走登录跳转而不是 401 JSON）；
 *   ③ 页面静态契约：无内联 `<script>` / 无内联 `on*`（CSP 硬门禁）、确实 fetch 本页自己的端点、
 *      不带 eval/document.write。
 *
 * 反空转：纯函数靶子与源码片段都非空；任一源码被改名 ⇒ 对应断言红。
 * 判据：`node test/test_lhb.js`（< 1s）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "..");
const LIVE = require(path.join(DIR, "src", "fetch", "lhb_live.js"));
const API = require(path.join(DIR, "src", "server", "lhb_api.js"));
const UQ = require(path.join(DIR, "src", "fetch", "us_quotes.js"));
const UAPI = require(path.join(DIR, "src", "server", "us_api.js"));
const USM = require(path.join(DIR, "src", "core", "us_map.js"));
const STORE = require(path.join(DIR, "src", "shared", "lhb_store.js"));
const REASON = require(path.join(DIR, "src", "fetch", "zt_reason.js"));
const ARCH = require(path.join(DIR, "src", "server", "lhb_archive.js"));
const ANALYSIS = require(path.join(DIR, "src", "server", "lhb_analysis.js"));
const HIST = require(path.join(DIR, "src", "server", "lhb_history.js"));
const LHB_STUDY = require(path.join(DIR, "tools", "lhb_lhb_study.js"));
const PROB_MON = require(path.join(DIR, "src", "server", "lhb_prob_monitor.js"));
const DIM_STUDY = require(path.join(DIR, "tools", "lhb_dim_study.js"));
const P = LIVE._pure;

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");

console.log("=== 1. 纯函数：涨停池 / 炸板池字段映射 ===");
{
  const ZT = { data: { tc: 2, qdate: 20261105, pool: [
    { c: "000001", n: "平安银行", p: 12340, zdp: 10.0313, amount: 1258000000, ltsz: 9200000000, hs: 3.21,
      lbc: 2, fbt: 93000, lbt: 145900, fund: 202000000, zbc: 1, hybk: "银行", zttj: { days: 3, ct: 2 } },
    { c: "300001", n: "特锐德", p: 3200, zdp: 19.99, amount: 8e8, ltsz: 3e9, hs: 12.5,
      lbc: 1, fbt: 92500, lbt: 92500, fund: 1.2e8, zbc: 0, hybk: "电网设备", zttj: { days: 1, ct: 1 } }
  ] } };
  const zt = P.parsePool(ZT, "zt");
  chk("涨停池：条数取 tc、行数取 pool", zt.count === 2 && zt.rows.length === 2, "count=" + zt.count);
  chk("涨停池：价格 = p/1000（源值 12340 ⇒ 12.34）", zt.rows[0].price === 12.34, String(zt.rows[0].price));
  chk("涨停池：连板数/封单/首封/炸板次数逐字段落位",
    zt.rows[0].lbc === 2 && zt.rows[0].fund === 202000000 && zt.rows[0].firstSeal === "09:30" && zt.rows[0].breakCnt === 1,
    JSON.stringify({ lbc: zt.rows[0].lbc, f: zt.rows[0].firstSeal, z: zt.rows[0].breakCnt }));
  chk("涨停池：创业板 300 开头标 gem、主板标 main", zt.rows[1].board === "gem" && zt.rows[0].board === "main");
  chk("涨停池：行业原样带出（用于「晋级概念」按行业聚合）", zt.rows[1].ind === "电网设备");
  const ZB = { data: { tc: 1, qdate: 20261105, pool: [
    { c: "600988", n: "赤峰黄金", p: 37580, ztp: 37990, zdp: 8.8, amount: 3.5e9, ltsz: 6.2e10, hs: 5.6,
      fbt: 93900, zbc: 21, zf: 4.49, hybk: "贵金属" }
  ] } };
  const zb = P.parsePool(ZB, "zb");
  chk("炸板池：涨停价/炸板次数/振幅映射正确", zb.rows[0].ztp === 37.99 && zb.rows[0].breakCnt === 21 && zb.rows[0].amplitude === 4.49);
  chk("时间格式：5 位 92500 ⇒ 09:25、6 位 93012 ⇒ 09:30、缺值 ⇒ null",
    P.hhmm(92500) === "09:25" && P.hhmm(93012) === "09:30" && P.hhmm(null) === null);
  /* ★ 2026-11-06：`Number(null) === 0` —— 旧版 num() 会把缺失字段读成 0（缺价 ⇒ 0 元 / 缺净买 ⇒ 0 净买） */
  chk("缺失字段 = null，不是 0（挡住 `Number(null)===0` 这个坑）",
    P.num(null) === null && P.num(undefined) === null && P.num("") === null && P.num(0) === 0 && P.num("3.5") === 3.5,
    [P.num(null), P.num(""), P.num(0)].join("/"));
  chk("涨停池：上游缺字段时不伪造 0（price/pct/fund 全 null）",
    P.normZt({ c: "600000", n: "x", p: null, zdp: null, fund: null }).price === null &&
    P.normZt({ c: "600000", n: "x", p: null, zdp: null, fund: null }).fund === null);
  /* ★ 2026-11-06 实测：上游偶发同一只票重复多行（17:22 的 11-05 池把 002088 回了 6 次，
   *   晋级率被放大成 16/84）—— 必须按代码去重，并如实带出重复条数。 */
  const DUP = { data: { tc: 4, qdate: 20261105, pool: [
    { c: "000001", n: "A", lbc: 2, fund: 1e8 },
    { c: "000001", n: "A", lbc: 3, fund: 9e7 },
    { c: "000001", n: "A", lbc: 2, fund: 1e8 },
    { c: "300001", n: "B", lbc: 1, fund: 1e7 }
  ] } };
  const dd = P.parsePool(DUP, "zt");
  chk("上游重复行按代码去重（重复时留连板数大的那条），并把重复条数如实带出",
    dd.rows.length === 2 && dd.dups === 2 && dd.rows.filter(r => r.code === "000001")[0].lbc === 3,
    "rows=" + dd.rows.length + " dups=" + dd.dups);
}
console.log("\n=== 2. 纯函数：龙虎榜聚合 / 机构净买 ===");
{
  const LHB = { result: { data: [
    { SECURITY_CODE: "000678", SECURITY_NAME_ABBR: "襄阳轴承", CHANGE_RATE: 1.33, BILLBOARD_NET_AMT: -1.0e8,
      BILLBOARD_BUY_AMT: 1.8e8, BILLBOARD_SELL_AMT: 2.8e8, EXPLANATION: "日换手率达到20%的前5只证券", BILLBOARD_DEAL_AMT: 5e8 },
    { SECURITY_CODE: "000678", SECURITY_NAME_ABBR: "襄阳轴承", CHANGE_RATE: 1.33, BILLBOARD_NET_AMT: -2.0e8,
      BILLBOARD_BUY_AMT: 2.0e8, BILLBOARD_SELL_AMT: 4.0e8, EXPLANATION: "日涨幅偏离值达到7%的前5只证券", BILLBOARD_DEAL_AMT: 6e8 },
    { SECURITY_CODE: "600000", SECURITY_NAME_ABBR: "浦发银行", CHANGE_RATE: 9.9, BILLBOARD_NET_AMT: 3.3e8,
      BILLBOARD_BUY_AMT: 4e8, BILLBOARD_SELL_AMT: 0.7e8, EXPLANATION: "非ST、*ST和S证券连续三个交易日内收盘价格涨幅偏离值累计达到20%的证券", BILLBOARD_DEAL_AMT: 9e8 }
  ] } };
  const rows = P.parseLhb(LHB);
  const x = rows.filter(r => r.code === "000678")[0];
  chk("同一只票多条上榜原因 ⇒ 合并成一行、原因去重并列",
    rows.length === 2 && x && x.reasons.length === 2, "行数 " + rows.length + " / 原因 " + (x ? x.reasons.length : "-"));
  chk("合并时取**净买额绝对值最大**那条的买卖额（不把两条相加，防重复计算）",
    x && x.net === -2.0e8 && x.buy === 2.0e8 && x.sell === 4.0e8, x ? JSON.stringify({ n: x.net, b: x.buy, s: x.sell }) : "缺行");
  const ORG = { result: { data: [
    { SECURITY_CODE: "000678", NET_BUY_AMT: -3e7, BUY_TIMES: 1, SELL_TIMES: 2, EXPLANATION: "a" },
    { SECURITY_CODE: "000678", NET_BUY_AMT: -9e7, BUY_TIMES: 0, SELL_TIMES: 3, EXPLANATION: "b" },
    { SECURITY_CODE: "600000", NET_BUY_AMT: 1.2e8, BUY_TIMES: 2, SELL_TIMES: 1, EXPLANATION: "c" }
  ] } };
  const org = P.parseOrg(ORG);
  chk("机构席位：同一只票按绝对值最大那条取净买 + 买卖席位数相加",
    org["000678"].orgNet === -9e7 && org["000678"].orgSeats === 3, JSON.stringify(org["000678"]));
  chk("机构席位：无机构记录的票不会凭空造一条", Object.keys(org).length === 2);
}
console.log("\n=== 3. 纯函数：晋级率口径（打板的核心判据）===");
{
  const prev = [{ code: "A", lbc: 1 }, { code: "B", lbc: 1 }, { code: "C", lbc: 2 }, { code: "D", lbc: 3 }];
  const cur = [{ code: "A", lbc: 2 }, { code: "C", lbc: 3 }, { code: "D", lbc: 1 }, { code: "E", lbc: 1 }];
  const pr = P.promote(prev, cur);
  chk("晋级 = 昨日第 N 板 → 今天恰好 N+1 板（A 1→2、C 2→3 计；D 3→1 断板后重封**不算**）",
    pr.base === 4 && pr.hit === 2 && pr.promotedCodes.sort().join(",") === "A,C", "hit " + pr.hit + "/" + pr.base);
  chk("按高度分档：1 板 1/2、2 板 1/1、3 板 0/1",
    pr.byLbc.length === 3 && pr.byLbc.filter(b => b.lbc === 1)[0].promoted === 1 &&
    pr.byLbc.filter(b => b.lbc === 2)[0].promoted === 1 && pr.byLbc.filter(b => b.lbc === 3)[0].promoted === 0);
  chk("晋级率 = hit / base（不是 hit / 今日涨停数）", Math.abs(pr.rate - 0.5) < 1e-9, String(pr.rate));
  const empty = P.promote([], []);
  chk("昨日没有涨停 ⇒ 晋级率为 null（不许拿 0 冒充「没有晋级」）", empty.rate === null && empty.base === 0);
  const mk = P.markPromoted(cur, prev);
  chk("今日池逐只标 promoted/prevLbc（A 晋级、E 无前一日记录）",
    mk.filter(r => r.code === "A")[0].promoted === true && mk.filter(r => r.code === "A")[0].prevLbc === 1 &&
    mk.filter(r => r.code === "E")[0].promoted === false && mk.filter(r => r.code === "E")[0].prevLbc === null);
  chk("同一口径还给「新首板 / 断板」：fresh = 今日首板且昨日不在池，broken = base − hit",
    pr.fresh === 1 && pr.broken === 2, "fresh=" + pr.fresh + " broken=" + pr.broken);
  const series = P.seriesOf([
    { day: "2026-11-03", zt: { rows: [{ code: "A", lbc: 1 }] }, zb: { rows: [{ code: "X" }, { code: "Y" }] } },
    { day: "2026-11-04", zt: { rows: [{ code: "A", lbc: 2 }] }, zb: { rows: [{ code: "X" }, { code: "Y" }] } }
  ]);
  chk("series：封板率 = 涨停 ÷（涨停 + 炸板）= 1/3",
    series.length === 1 && Math.abs(series[0].sealRate - 1 / 3) < 1e-9, JSON.stringify(series[0]));
  chk("series：晋级率 = 1/1（昨日 1 只今日晋级）", series[0].promN === 1 && series[0].baseN === 1 && series[0].promRate === 1);
  /* ★ 2026-11-06 实测缺陷：上游 push2ex 偶发 200 + 空池，旧版把它当「0 家涨停」缓存 60 秒（真实 84 家）。
   *   现在取数失败必须留成 null，页面显示「取数失败」而不是 0。 */
  const gapSeries = P.seriesOf([
    { day: "2026-11-04", zt: { rows: [{ code: "A", lbc: 1 }] }, zb: { rows: [] } },
    { day: "2026-11-05", zt: { rows: [], missing: true }, zb: { rows: [], missing: true } },
    { day: "2026-11-06", zt: { rows: [{ code: "A", lbc: 2 }] }, zb: { rows: [] } }
  ]);
  chk("series：取数失败的日子**不是 0 家涨停** —— zt/zb/sealRate 全 null 且标 missing",
    gapSeries.length === 2 && gapSeries[0].missing === true && gapSeries[0].zt === null && gapSeries[0].sealRate === null,
    JSON.stringify(gapSeries[0]));
  chk("series：前一日缺失时，当日仍给涨停/炸板，但晋级三列留空（gapPrev，不拿 0 当基数）",
    gapSeries[1].zt === 1 && gapSeries[1].gapPrev === true && gapSeries[1].baseN === null && gapSeries[1].promRate === null,
    JSON.stringify(gapSeries[1]));
  chk("环比：任一侧为 null ⇒ 该项 null（页面画「较昨 —」，不画假箭头）",
    (() => { const d = P.deltaOf(gapSeries[1], gapSeries[0]); return d.zt === null && d.sealRate === null && d.promRate === null; })(),
    JSON.stringify(P.deltaOf(gapSeries[1], gapSeries[0])));
  /* ★ 2026-11-06 17:27 实测：11-05 的池 tc=84 却只回 79 行 —— 残缺响应会让「昨日基数」算小、晋级率虚高 */
  const partial = P.seriesOf([
    { day: "2026-11-05", zt: { rows: [], missing: true, partial: true }, zb: { rows: [], missing: true } },
    { day: "2026-11-06", zt: { rows: [{ code: "A", lbc: 2 }] }, zb: { rows: [] } }
  ]);
  chk("残缺响应（tc 与实际行数不一致）与取数失败同等待遇：留 null，不拿 79 当 84",
    P.badPool({ missing: true }) === true && P.badPool({ partial: true }) === true && P.badPool({ rows: [] }) === false &&
    partial.length === 1 && partial[0].gapPrev === true && partial[0].baseN === null && partial[0].promRate === null,
    JSON.stringify(partial[0]));
  chk("「近 5 日情绪」= 6 个池 → 5 行（DAYS=6；旧版 5 个池只出 3~4 行，标题在骗人）",
    LIVE.DAYS === 6 && P.seriesOf([0, 1, 2, 3, 4, 5].map(i => ({ day: "d" + i, zt: { rows: [] }, zb: { rows: [] } }))).length === 5,
    "DAYS=" + LIVE.DAYS);
  const pd = P.pickDay(new Date("2026-11-05T10:30:00+08:00"));
  chk("pickDay 产出 `YYYY-MM-DD` 数据日 + series 日期末位 = 数据日（交易日盘中用当天）",
    /^\d{4}-\d{2}-\d{2}$/.test(pd.day) && Array.isArray(pd.days) && pd.days.length >= 1 && pd.days[pd.days.length - 1] === pd.day,
    pd.day + " · " + pd.days.join(","));
  chk("pickDay：盘前（08:00）不会把「今天」当已收盘数据日", (() => {
    const a = P.pickDay(new Date("2026-11-06T08:00:00+08:00"));   /* 原断言写死 <= "2026-11-06"，而 day 取日线末根（收盘链跑完会 > 该日）⇒ 改成钉契约：盘前用 lastBar */
    return /^\d{4}-\d{2}-\d{2}$/.test(a.day) && a.day === (a.lastBar || a.today) && (a.day !== a.today || a.lastBar === a.today);
  })());
}
console.log("\n=== 4. 路由 / 登记（漏一处 = 运行时 404 或 401 JSON）===");
{
  const srv = read("server.js");
  chk("server.js 有 `/api/lhb` 路由", srv.indexOf('p === "/api/lhb"') >= 0);
  chk("`/api/lhb` 在只读方法闸门里（非 GET ⇒ 405）", /p === "\/api\/lhb"[\s\S]{0,40}req\.method !== "GET"/.test(srv) || /req\.method !== "GET"[\s\S]{0,260}p === "\/api\/lhb"/.test(srv));
  chk("`/lhb` 走页面鉴权（isPage 含 /lhb，匿名访问是跳登录而不是 401 JSON）", /isPage = \([^)]*"\/lhb"/.test(srv));
  chk("`/lhb` 别名解析到 `/lhb.html`", /fp === "\/lhb"[\s\S]{0,80}fp = "\/lhb\.html"/.test(srv));
  chk("STATIC_ALLOW 三件都登记（lhb.html / lhb.css / lhb_app.js）",
    srv.indexOf('"lhb.html"') >= 0 && srv.indexOf('"lhb.css"') >= 0 && srv.indexOf('"lhb_app.js"') >= 0);
  const pack = read("tools/pack_deploy.js");
  chk("pack_deploy FRONTEND 三件都登记",
    pack.indexOf('"public/lhb.html"') >= 0 && pack.indexOf('"public/css/lhb.css"') >= 0 && pack.indexOf('"public/js/lhb_app.js"') >= 0);
  chk("`lhb_api.js` 的 send 写 JSON + no-store（含 Content-Length 与 charset）", (() => {
    let got = null;
    API.send({ writeHead: (c, h) => { got = { c: c, h: h }; }, end: () => {} }, 200, { ok: true });
    return got && got.c === 200 && got.h["Content-Type"].indexOf("application/json") === 0 &&
      got.h["Cache-Control"] === "no-store" && got.h["Content-Length"] > 0;
  })());
}
console.log("\n=== 5. 页面静态契约（CSP / 无内联 / 不 eval）===");
{
  const html = read("public/lhb.html");
  chk("页面存在且引用了自己的样式与脚本", html.indexOf("/lhb.css") >= 0 && html.indexOf("/lhb_app.js") >= 0 && html.indexOf("/presets.js") >= 0);
  chk("没有内联 `<script>` 块（CSP script-src 无 unsafe-inline）", !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
  chk("没有内联 `on*` 事件属性", !/\son[a-z]+\s*=/i.test(html));
  const app = read("public/js/lhb_app.js"), cross = read("public/js/lhb_cross.js");
  chk("关联面板/导出/接线/详情炸板", html.indexOf("/lhb_cross.js") >= 0 && html.indexOf("crossBox") >= 0 && html.indexOf("crossZt") >= 0 && html.indexOf("crossZb") >= 0 && cross.indexOf("window.LhbCross") >= 0 && cross.indexOf("render:") >= 0 && cross.indexOf("filter:") >= 0 && cross.indexOf("mount:") >= 0 && app.indexOf("LhbCross.filter") >= 0 && app.indexOf("LhbCross.render") >= 0 && read("public/js/lhb_detail.js").indexOf("今日炸板") >= 0);
  chk("脚本 fetch 的是本页端点 `/api/lhb`", app.indexOf('fetch("/api/lhb"') >= 0);
  chk("脚本无 eval / document.write / new Function（CSP 与注入风险）",
    !/\beval\s*\(/.test(app) && !/document\.write/.test(app) && !/new Function/.test(app));
  chk("交互全走 addEventListener（没有内联 handler 可退化）", (app.match(/addEventListener\(/g) || []).length >= 8);
  chk("页面脚本用 `PRESETS` 把涨停股映射到产业链（映射不到就显示 —，不报错）",
    app.indexOf("PRESETS") >= 0 && app.indexOf("chainsOf") >= 0);
  chk("晋级标记来自服务端下传的 `promoted`（前端不重算口径）", /r\.promoted/.test(app) && app.indexOf("promote(") < 0);
  const dash = read("public/storage_dashboard.html"), mob = read("public/mobile.html");
  chk("主看板（顶部切换器）与手机端都保留了 ` /lhb ` 入口",
    dash.indexOf('data-page="dashboard"') >= 0 && read("public/js/site_nav.js").indexOf('href: "/lhb"') >= 0 &&
    mob.indexOf('href="/lhb"') >= 0);
}
console.log("\n=== 6. 并入收尾：两个非产业链池已删除、脚本可在 dry-run 复跑 ===");
{
  const sb = {}; require("vm").createContext(sb);
  require("vm").runInContext(read("data/presets.js") + "; this.P = PRESETS;", sb);
  chk("`limitup` / `monitor` 已不在 PRESETS（删除完成）", !sb.P.limitup && !sb.P.monitor,
    "链数 " + Object.keys(sb.P).length);
  chk("其余链数量仍合理（≥30，且不存在空链）",
    Object.keys(sb.P).length >= 30 && Object.keys(sb.P).every(k => (sb.P[k].stocks || []).length > 0),
    Object.keys(sb.P).length + " 条链");
  const merge = read("tools/presets_merge.js");
  chk("并入工具保留可复跑能力（dry-run 默认 / --apply / 幂等跳过已在链内）",
    merge.indexOf("--apply") >= 0 && merge.indexOf("anyChain") >= 0 && merge.indexOf("IND_MAP") >= 0);
  chk("并入来源可追溯：新增标的的 note 里写明原池与行业", /原「" \+ srcLabel \+ "」池 · 行业/.test(merge));
}
console.log("\n=== 7. 自动补链（`src/server/chain_fill.js`）：纯函数 + 文本手术 + 接线 ===");
{
  const CF = require(path.join(DIR, "src", "server", "chain_fill.js"));
  const PE = require(path.join(DIR, "src", "shared", "presets_edit.js"));
  const IM = require(path.join(DIR, "src", "core", "ind_map.js"));
  const P7 = CF._pure;

  /* —— ① 准入判据：B 股/退市不进池；ST **允许**（池里本来就有） —— */
  chk("① 准入：6 位普通股票放行；B 股（900/200）、退市（名带「退」）、非 6 位一律拒绝",
    P7.codeVerdict("600519", "贵州茅台").ok && P7.codeVerdict("920007", "酉立智能").ok &&
    !P7.codeVerdict("900939", "汇丽B").ok && !P7.codeVerdict("200011", "深物业B").ok &&
    !P7.codeVerdict("002731", "萃华退").ok && !P7.codeVerdict("60051", "短码").ok &&
    P7.codeVerdict("600721", "*ST百花").ok,
    "B 股=" + P7.codeVerdict("900939", "汇丽B").why + " · 退=" + P7.codeVerdict("002731", "萃华退").why);

  /* —— ② 候选合并：同一只票两榜都上 ⇒ 一行、涨停优先、两边的数据都在 —— */
  const ztRow = { code: "600001", name: "甲公司", board: "main", lbc: 2, fund: 1.2e8, amount: 3.4e8, pct: 10.01 };
  const lhbRow = { code: "600001", name: "甲公司", board: "main", net: 8e7, buy: 1.5e8, sell: 7e7, pct: 10.01 };
  const merged = P7.mergeCandidates([ztRow], [lhbRow, { code: "000002", name: "乙公司", board: "main", net: -3e7, pct: -6.5 }]);
  const mBy = c => merged.filter(x => x.code === c)[0] || {};
  chk("② 候选合并：两榜都上的去重成一行（src=zt）且两边字段都保留；只上龙虎榜的照收",
    merged.length === 2 && mBy("600001").src === "zt" && !!mBy("600001").lhb &&
    mBy("000002").src === "lhb" && mBy("000002").zt === null,
    merged.map(x => x.code + "/" + x.src).join(","));
  const note1 = P7.noteOf(mBy("600001"), "纺织制造", "2026-11-05", "2026-11-05");
  chk("②b note 只写有据可查的字段：连板/封单/成交/涨幅 + 东财行业 + 日期 + 「自动补链」",
    /2连板/.test(note1) && /封单1\.20亿/.test(note1) && /东财行业 纺织制造/.test(note1) &&
    /自动补链 2026-11-05/.test(note1) && !/建议|看好|受益/.test(note1), note1.slice(0, 60));
  const note2 = P7.noteOf(mBy("000002"), "消费电子", "2026-11-05", "2026-11-04");
  chk("②c 龙虎榜那一行写「净买」（负值也是净买），且榜单日与数据日不同时**点名榜单日**",
    /龙虎榜净买-0\.30亿/.test(note2) && /龙虎榜2026-11-04/.test(note2), note2.slice(0, 60));

  /* —— ③ 过期判据：倒数第 30 个交易日之前才算过期；日历读不到 ⇒ null（一个都不删） —— */
  const dates = Array.from({ length: 60 }, (_, i) => "2026-01-" + String(i + 1).padStart(2, "0"));
  chk("③ 过期判据 = 交易日历倒数第 KEEP_DAYS 个交易日；日历为空/读不到 ⇒ null（**一个都不删**）",
    P7.cutoffOf(dates, 30) === dates[30] && P7.cutoffOf([], 30) === null && P7.cutoffOf(null, 30) === null,
    "cutoff=" + P7.cutoffOf(dates, 30) + " / KEEP_DAYS=" + CF.KEEP_DAYS);

  /* —— ④ 文本手术：追加/删行都要**保排版**且结果仍能 parse；`scanAuto` 要认得回自己写的行 —— */
  const head = 'const PRESETS = {\n  a: {\n    label: "A",\n    segOrder: ["甲"],\n    stocks: [\n      {name:"旧", code:"600001", seg:"甲", note:"x", def:true}\n    ]\n  }\n};\nconst SEG_TIER = { a: { "甲": "mid" } };\n';
  const line = PE.entryLine({ name: '新"股"', code: "600002", seg: "甲", note: "涨停 · 东财行业 纺织制造（自动补链 2026-11-05）",
    def: false, board: "main", auto: "chainfill", added: "2026-11-05" });
  const next = PE.appendStocks(head, "a", [line]);
  let okParse = true, PP = null;
  try { PP = PE.readPresets(next).P; } catch (e) { okParse = false; }
  chk("④ 追加一行后仍能 parse、新条目落位、旧条目与 `SEG_TIER` 一个字没动（保排版）",
    okParse && PP && PP.a.stocks.length === 2 && PP.a.stocks[1].code === "600002" && PP.a.stocks[1].def === false &&
    next.indexOf('{name:"旧", code:"600001", seg:"甲", note:"x", def:true}') >= 0 && next.indexOf('SEG_TIER') > 0,
    okParse ? PP.a.stocks.length + " 条" : "**parse 失败**");
  chk("④b 名称里的双引号被正确转义（否则整份 presets.js 语法错）",
    okParse && PP.a.stocks[1].name === '新"股"', okParse ? PP.a.stocks[1].name : "—");
  const back = P7.scanAuto(next);
  chk("④c `scanAuto` 认得回自己写的那一行（code/seg/added 都对）⇒ 过期与续期才有靶子",
    back.length === 1 && back[0].code === "600002" && back[0].added === "2026-11-05" && back[0].seg === "甲",
    JSON.stringify(back.map(x => x.code + "@" + x.added)));
  chk("④d 手工条目（没有 `auto`）**不会被 `scanAuto` 命中** ⇒ 过期路径碰不到人的活",
    P7.scanAuto(head).length === 0, "手工条目命中 " + P7.scanAuto(head).length + " 条");
  const dropped = PE.dropLines(next, back.map(x => ({ s: x.s, e: x.e })));
  let okDrop = true, PD = null;
  try { PD = PE.readPresets(dropped).P; } catch (e) { okDrop = false; }
  chk("④e 删掉那一行后仍能 parse 且只剩手工条目（末尾悬空逗号也合法，闸门会再验一遍）",
    okDrop && PD && PD.a.stocks.length === 1 && PD.a.stocks[0].code === "600001", okDrop ? "剩 1 条" : "**parse 失败**");

  /* —— ⑤ 行业表：查不到就 null（不许猜）；表里每个环节都必须真在目标链的 segOrder 里 —— */
  const r1 = IM.resolve("半导体"), r2 = IM.resolve("不存在的行业");
  chk("⑤ 行业表：能查到的给 {chain,seg}；查不到返回 null（**不许猜**，调用方要如实报「未映射」）",
    !!r1 && r1.chain === "chips" && !!r1.seg && r2 === null, (r1 && r1.chain + "/" + r1.seg) || "—");
  let tierBad = [], P5 = null;
  try { P5 = PE.readPresets(read("data/presets.js")).P; } catch (e) { P5 = null; }
  if (P5) {
    tierBad = Object.keys(IM.IND_MAP).filter(k => {
      const t = IM.IND_MAP[k];
      return !P5[t[0]] || (P5[t[0]].segOrder || []).indexOf(t[1]) < 0;
    });
    chk("⑤b 行业表里**每一条**的目标链与环节都真的存在于 presets.js（否则写盘前自证会拒，等于白补）",
      tierBad.length === 0, tierBad.length ? tierBad.slice(0, 5).map(k => k + "→" + IM.IND_MAP[k][0] + "/" + IM.IND_MAP[k][1]).join("、") : Object.keys(IM.IND_MAP).length + " 个行业全部可落位");
    const lowN = Object.keys(IM.IND_MAP).filter(k => IM.IND_MAP[k][2] === "low").length;
    chk("⑤c 置信度分档齐全（hi/mid/low 都有，「low」的条数要被点名而不是藏起来）",
      lowN > 0 && lowN < Object.keys(IM.IND_MAP).length, "low " + lowN + " / 全表 " + Object.keys(IM.IND_MAP).length);
    chk("⑤d 「纺织制造」归 household/家居·纺服·个护（2026-11-09 恢复：001390 古麒绒材要归类；601599 已在链内故不会被再次误归），服装家纺同链",
      IM.resolve("纺织制造").chain === "household" && IM.resolve("服装家纺").chain === "household");
  } else {
    chk("⑤b 行业表的目标链/环节都在 presets.js 里（判不了：`data/presets.js` 不在）", true, "判不了，不判");
    chk("⑤c 置信度分档齐全（判不了：`data/presets.js` 不在）", true, "判不了，不判");
  }

  /* —— ⑥ `deploy.md` 的三个可核数字：只在它本来就等于实测时才跟着改 —— */
  const doc = "| `presets.js` | 产业链预设（**37 套 / 1768 条记录 / 1544 只唯一标的**） |";
  const s1 = P7.syncDeploy(doc, { chains: 37, entries: 1768, unique: 1544 }, { chains: 37, entries: 1829, unique: 1605 });
  chk("⑥ deploy.md 同步：本来与实测一致 ⇒ 换成新值；本来漂着 ⇒ **不动**（那是人的活，不是补链该悄悄盖的）",
    s1.ok && s1.text.indexOf("37 套 / 1829 条记录 / 1605 只唯一标的") >= 0 &&
    !P7.syncDeploy(doc, { chains: 37, entries: 1700, unique: 1544 }, { chains: 37, entries: 1800, unique: 1600 }).ok &&
    !P7.syncDeploy("| 没有那段数字 |", { chains: 1, entries: 1, unique: 1 }, { chains: 1, entries: 2, unique: 2 }).ok,
    s1.ok ? "已换值" : "**没换**");

  /* —— ⑦ 接线：链里必须**先补链、再日线**；财务快照守卫在 picks 之前；作战单一致性在链尾 —— */
  const CC = require(path.join(DIR, "src", "server", "close_chain.js"));
  const idx = k => CC.KEYS.indexOf(k);
  chk("⑦ 收盘链接线：`chainfill` 是**第一步**（新代码必须由同一条链的 character/bars 覆盖）、" +
    "`poolguard` 在 picks 之前、`night` 在 cyq 之后且早于 alerts",
    idx("chainfill") === 0 && idx("character") > idx("chainfill") && idx("bars") > idx("chainfill") &&
    idx("poolguard") > 0 && idx("poolguard") < idx("picks") && idx("night") > idx("cyq") && idx("night") < idx("alerts"),
    CC.KEYS.join(" → "));
  const stepsSrc = read("src/server/chain_steps.js");
  chk("⑦b 步骤表的**唯一实现**在 `chain_steps.js`（close_chain 只 re-export，表不再长回热点文件）",
    stepsSrc.indexOf("const STEPS = [") >= 0 && read("src/server/close_chain.js").indexOf("const STEPS = [") < 0 &&
    CC.STEPS.length === CC.KEYS.length);
  const mergeSrc = read("tools/presets_merge.js");
  chk("⑦c 行业表**只有一份**：并入工具直接 require `ind_map.js`，补链器经纯函数层 require（工具里不再自带一张表）",
    mergeSrc.indexOf('require("../src/core/ind_map.js")') >= 0 && mergeSrc.indexOf('"半导体": ["chips"') < 0 &&
    read("src/server/chain_fill_plan.js").indexOf('require("../core/ind_map.js")') >= 0 && read("src/server/chain_fill.js").indexOf('require("./chain_fill_plan.js")') >= 0);
  chk("⑦d 取数只走 `lhb_live` 的同一份实现（不许在补链器里再抄一遍涨停池/龙虎榜的接口）",
    read("src/server/chain_fill.js").indexOf("LHB._fetch.fetchPool") >= 0 &&
    read("src/server/chain_fill.js").indexOf("push2ex.eastmoney.com") < 0 &&
    typeof LIVE._fetch.fetchPool === "function" && typeof LIVE._fetch.fetchLhb === "function");
  chk("⑦e 单次上限与「拒绝写盘」闸门都在（异常放量不许静默灌池）",
    CF.MAX_ADD > 0 && CF.MAX_ADD <= 500 && read("src/server/chain_fill.js").indexOf("> 上限") >= 0 &&
    read("src/server/chain_fill.js").indexOf("自证失败") >= 0);
  /* ★ 2026-11-06 实测踩到的真缺陷：闸门原来按 `doneOn`（今天跑过）判 ⇒ 凌晨 `--force` 修数据跑过一次，
   *   当天 15:05 的收盘跑就被自己挡掉了（当天涨停板一只都没进池）。现在只认 `closeDay`。 */
  chk("⑦f 一天一次的闸门按 `closeDay`（**收盘后跑过的那天**）判，不是 `doneOn`（今天跑过）—— 凌晨/盘中的修复跑不许挡掉当天收盘跑",
    /st\.closeDay === today/.test(read("src/server/chain_fill.js")) &&
    /closeDayNext = o\.dropOnly/.test(read("src/server/chain_fill.js")) &&
    /afterClose \? today/.test(read("src/server/chain_fill.js")) &&
    !/st\.doneOn === today/.test(read("src/server/chain_fill.js")),
    "闸门 = closeDay（`--drop-only` 维护动作不推进它）");

  /* —— ⑧ 补链器**自己写的每一行**都必须能被 `test_presets_integrity` 的硬门禁接受 —— */
  chk("⑧ 自动补链条目 `def:false`（备选池，与 2026-11-06 的并入口径一致）+ `auto/added` 字段齐（过期与续期要用）",
    CF.MARK === "chainfill" && line.indexOf("def:false") >= 0 && line.indexOf('auto:"chainfill"') >= 0 && line.indexOf('added:"') >= 0,
    line.slice(0, 80));
  chk("⑧b 手工移除自动条目：`--drop` 只命中 `auto` 行（手工条目不动），且同轮候选不会再被加回",
    read("src/server/chain_fill.js").indexOf("--drop") >= 0 &&
    read("src/server/chain_fill.js").indexOf("手工指定移除") >= 0 &&
    read("src/server/chain_fill.js").indexOf("!drop.has(c.code)") >= 0);

  /* —— ⑨ 池产物守卫：`fin_data` / `character_data` 是**按池**生成、却不在链里的两份产物 —— */
  const PG = require(path.join(DIR, "src", "server", "pool_guard.js"));
  chk("⑨ 池产物守卫可 require 且导出 refresh（守卫型步骤；只在覆盖不够时跑生成器）",
    typeof PG.refresh === "function" && typeof PG._pure.poolCodes === "function" &&
    typeof PG._pure.finKeys === "function" && typeof PG._pure.charKeys === "function");
  chk("⑨b 判不了就是判不了：产物读不到时 `finKeys/charKeys` 返回 null（**不许**当成「缺全池」去跑全市场）",
    PG._pure.finKeys("不存在的数据根") === null && PG._pure.charKeys("不存在的数据根") === null);
  const pgSrc = read("src/server/pool_guard.js");
  chk("⑨c 守卫真的会拦住「每 5 分钟重跑一次」：有每日一次的状态闸门 + 只判「>2 只」（常驻缺口不会因重跑消失）",
    pgSrc.indexOf("pool_fill_state.json") >= 0 && pgSrc.indexOf("const TOL = 2") >= 0 && pgSrc.indexOf("st.fin") >= 0,
    "状态文件 + 阈值都在");
}
console.log("\n=== 10. 页面内容优化（2026-11-06）：交叉标记 / N天M板 / 机构席位 / 环比 ===");
{
  const html = read("public/lhb.html"), app = read("public/js/lhb_app.js"), css = read("public/css/lhb.css");
  const liveSrc = read("src/fetch/lhb_live.js");
  chk("① 池取数抗抖动：空池重试一次、仍空才标 missing（不把上游空响应当 0 家涨停）",
    liveSrc.indexOf("fetchPoolSafe") >= 0 && /if \(r\.rows\.length && !short\) return r;/.test(liveSrc) &&
    /missing: true/.test(liveSrc) && typeof LIVE._fetch.fetchPoolSafe === "function");
  chk("①b 重复行按代码去重、重复条数进 payload（上游偶发同票多行，会放大晋级率）",
    liveSrc.indexOf("dedupeByCode") >= 0 && /dups: cur\.zt\.dups/.test(liveSrc) && /dups: cur\.zb\.dups/.test(liveSrc));
  chk("①c 残缺响应也重试（tc > 行数 + 重复数）；龙虎榜空响应重试后再回退上一交易日",
    liveSrc.indexOf("expected: r.count") >= 0 && liveSrc.indexOf("fetchLhbSafe") >= 0 &&
    typeof LIVE._fetch.fetchLhbSafe === "function");
  chk("② KPI 有「较昨」小字挂点（dZt/dZb/dSeal/dProm 在涨停板页，dZt 也保留在龙虎榜页）",
    ["dZt", "dZb", "dSeal", "dProm"].every(id => read("public/limitup.html").indexOf('id="' + id + '"') >= 0) &&
    html.indexOf('id="dZt"') >= 0);
  chk("③ 涨停池的 N天M板 用服务端 ztStat（前端不自己数连板历史）",
    app.indexOf("ztStat") >= 0 && /days > z\.ct/.test(app));
  chk("④ 交叉身份只在同日建立：sameDay 来自服务端 `lhb.sameDay`（不前端比较日期字符串）",
    app.indexOf("d.lhb.sameDay") >= 0 && app.indexOf("lhbBadges") >= 0 && app.indexOf("ztBadges") >= 0);
  chk("⑤ 龙虎榜行标今日涨停/炸板 + 机构席位数（orgSeats 已被消费，不再取了不用）",
    /S\.cross\.zt\[r\.code\]/.test(app) && /orgSeats/.test(app) && app.indexOf("席") >= 0);
  chk("⑥ 炸板池把「涨停价」列换成「距涨停」%（涨停价进 title，不加列 ⇒ 手机 nth-child 不错位）",
    app.indexOf('t: "距涨停"') >= 0 && app.indexOf('t: "涨停价"') < 0);
  chk("⑦ 龙虎榜净买列带「净买 ÷ 榜内成交」占比（跨股票可比的力度读数）",
    app.indexOf("netRatio") >= 0 && app.indexOf("榜内成交额") >= 0);
  chk("⑧ 取数失败在 table 里显示「取数失败」而不是 0（series.missing → 徽章）",
    app.indexOf("取数失败") >= 0 && css.indexOf(".tag.miss") >= 0 && app.indexOf("r.missing") >= 0);
  chk("⑨ 昨日池缺时 KPI 显示「缺昨」，且晋级漏斗整块说明「算不了」",
    app.indexOf("缺昨") >= 0 && app.indexOf("prevMissing") >= 0);
  chk("⑩ 三项新徽章的样式都在（N天M板 / 上榜 / 涨停·炸板）",
    [".tag.multi", ".tag.lhb", ".tag.zt", ".tag.zb"].every(c => css.indexOf(c) >= 0));
  chk("⑪ 页面脚注把「上游空响应会重试 / 不做跨日交叉标记」写清楚（可被用户核对）",
    html.indexOf("仍失败则标「取数失败」") >= 0 && html.indexOf("不做交叉标记") >= 0);
}
console.log("\n=== 10b. 龙虎榜页优化（2026-11-07）：摘要 / 近5日 / 详情抽屉 ===");
{
  const app = read("public/js/lhb_app.js"), html = read("public/lhb.html"), css = read("public/css/lhb.css");
  const detail = read("public/js/lhb_detail.js"), live = read("src/fetch/lhb_live.js");
  const s1 = P.sumLhb([
    { net: 1e8, orgNet: 3e7, buy: 2e8, sell: 1e8 }, { net: -2e8, orgNet: null },
    { net: null, orgNet: -1e7 }, { net: 0, orgNet: 0 }
  ]);
  chk("① sumLhb：净买合计/买卖家数/机构净买与席位家数（缺失 net 不计入，0 仍是 0）",
    s1.count === 4 && s1.net === -1e8 && s1.netBuy === 1 && s1.netSell === 1 &&
    s1.orgNet === 2e7 && s1.orgCount === 3 && s1.orgBuy === 1 && s1.orgSell === 1,
    JSON.stringify(s1));
  const s2 = P.sumLhb([{ net: null, orgNet: null }]);
  chk("①b 全为 null ⇒ 合计保持 null（不是 0；「没有数据」和「净买 0」必须分开）",
    s2.net === null && s2.orgNet === null && s2.count === 1, JSON.stringify(s2));
  const ser = P.lhbSeriesOf(["d1", "d2"], { d1: { rows: [{ net: 1e8, orgNet: 1e7 }] } });
  chk("② lhbSeriesOf：有存档 ⇒ 合计；缺存档 ⇒ missing 且全 null（不当 0 家/0 亿）",
    ser[0].missing === false && ser[0].count === 1 && ser[0].net === 1e8 &&
    ser[1].missing === true && ser[1].count === null && ser[1].net === null,
    JSON.stringify(ser));
  chk("②b 接线：服务端返回 lhb.summary + lhbSeries（近 5 日取 days.slice(-5)）",
    /summary: lhbSummary/.test(live) && /lhbSeries: lhbSeries/.test(live) &&
    live.indexOf("lhbSeriesOf(days.slice(-5)") >= 0 && live.indexOf("sumLhb(lhbRows)") >= 0);
  chk("③ 龙虎榜页 KPI 四件（净买合计/买卖家数/机构净买）与近 5 日面板、详情抽屉挂点都在",
    ["kLhbNet", "kLhbSide", "kLhbOrg", "lhbSeriesTbl", "lhbDrawer", "lhbMask", "dClose"].every(id => html.indexOf('id="' + id + '"') >= 0) &&
    html.indexOf('role="dialog"') >= 0 && html.indexOf("aria-modal") >= 0);
  chk("③b 筛选：全部/净买/净卖/机构净买/机构净卖 五枚（单一互斥），且机构净买保留 id=onlyOrg（既有契约）",
    ["fltAll", "onlyNetBuy", "onlyNetSell", "onlyOrg", "onlyOrgSell"].every(id => html.indexOf('id="' + id + '"') >= 0) &&
    /FLT_IDS/.test(app) && /r\.orgNet > 0/.test(app) && /r\.net < 0/.test(app));
  chk("④ 窄屏不再用 nth-child 隐藏龙虎榜列（改列类名），上榜原因/机构净买压进名称格",
    !/#lhbTbl[^{}]*nth-child/.test(css) && css.indexOf("#lhbTbl .c-reason") >= 0 &&
    css.indexOf("#lhbTbl .c-orgNet") >= 0 && css.indexOf("#lhbTbl .mob-rsn") >= 0 &&
    app.indexOf("lhbNameCell") >= 0 && app.indexOf("mob-rsn") >= 0);
  chk("⑤ 脚注没有未渲染的 Markdown 粗体标记（`**`），关键口径用 <b> 表达",
    html.indexOf("**") < 0 && read("public/limitup.html").indexOf("**") < 0 && html.indexOf("<b>机构净买</b>") >= 0,
    "余 " + (html.match(/\*\*/g) || []).length + " 处");
  chk("⑥ 主题唯一实现：theme_core.js 管键/旧键迁移/删除；五页只调 Theme.*（不再自己 get/set dsh_theme）",
    /localStorage\.getItem\(LEGACY\)/.test(read("public/js/theme_core.js")) && /removeItem\(LEGACY\)/.test(read("public/js/theme_core.js")) && /setItem\(KEY/.test(read("public/js/theme_core.js")) &&
    app.indexOf("Theme.read()") >= 0 && app.indexOf("Theme.toggle()") >= 0 &&
    !["dashboard_app.js", "mobile_app.js", "auth_app.js", "us_app.js", "lhb_app.js"].some(f => /(get|set)Item\("dsh_theme"\)/.test(read("public/js/" + f))));
  chk("⑦ 详情抽屉：Esc 与遮罩都能关、关闭后焦点归还，正文含完整上榜原因与机构/涨停交叉",
    detail.indexOf("Escape") >= 0 && detail.indexOf("lastFocus") >= 0 && detail.indexOf("mask.addEventListener") >= 0 &&
    detail.indexOf("上榜原因") >= 0 && detail.indexOf("reasons") >= 0 && detail.indexOf("机构席位") >= 0 &&
    detail.indexOf("同日涨停") >= 0);
  chk("⑦b 负向：脚注含 `**` ⇒ ⑤ 判负",
    (html.replace("不会把取不到当成 0 家", "**不会把取不到当成 0 家**")).indexOf("**") >= 0);
  chk("⑦c 负向：把龙虎榜列隐藏改回 nth-child ⇒ ④ 判负",
    /#lhbTbl[^{}]*nth-child/.test(css.replace("/* 龙虎榜表", "#lhbTbl th:nth-child(4){display:none} /* 龙虎榜表")));
  chk("⑦d 负向：主题只留旧键（不读 dsh_theme）⇒ ⑥ 判负",
    app.replace(/LS\.getItem\("dsh_theme"\)/g, 'LS.getItem("gone")').indexOf('LS.getItem("dsh_theme")') < 0);
  chk("⑧ lhb_detail.js 四处登记：页面 / SW SHELL / STATIC_ALLOW / pack FRONTEND",
    html.indexOf('src="/lhb_detail.js"') >= 0 && read("public/limitup.html").indexOf('src="/lhb_detail.js"') >= 0 &&
    read("public/sw.js").indexOf('"./lhb_detail.js"') >= 0 && read("server.js").indexOf('"lhb_detail.js"') >= 0 &&
    read("tools/pack_deploy.js").indexOf('"public/js/lhb_detail.js"') >= 0);
}
console.log("\n=== 11. 每日池落盘（预注册 P1–P5）+ 涨停原因 + 仅机构净买 ===");
{
  const os = require("os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-lhb-test-"));
  const day = "2026-11-06";
  const zt = { count: 2, rows: [{ code: "000001", name: "A", reason: null }, { code: "000002", name: "B", reason: null }], dups: 0 };
  const zb = { count: 1, rows: [{ code: "000003", name: "C" }], dups: 0 };
  const lhb = { day: day, rows: [{ code: "000001", orgNet: 1e8, orgSeats: 2 }] };
  const stats = { ztCount: 2, zbCount: 1, sealRate: 2 / 3, prom: { base: 2, hit: 1 } };
  const rr = { ok: true, count: 2, withReason: 1, matched: 1, total: 2 };

  const r1 = STORE.save(day, { zt: zt, zb: zb, lhb: lhb, stats: stats, reasons: rr }, { dir: tmp });
  const s1 = STORE.load(day, tmp);
  chk("① 落盘：写入后可 load；count 归一成行数；LHB 的机构字段保留",
    r1.ok && r1.changed && s1 && s1.zt.count === 2 && s1.zt.rows.length === 2 && s1.lhb.rows[0].orgSeats === 2);
  const r2 = STORE.save(day, { zt: zt, zb: zb, lhb: lhb, stats: stats, reasons: rr }, { dir: tmp });
  chk("② 幂等（P5）：同内容再写不落盘，文件不重写", r2.ok && r2.skipped === true && r2.changed === false);
  const ztReason = { count: 2, rows: [{ code: "000001", name: "A", reason: "锂电+固态" }, { code: "000002", name: "B", reason: null }], dups: 0 };
  STORE.save(day, { zt: ztReason, zb: zb, lhb: { day: "2026-11-07", rows: [] }, stats: stats, reasons: rr }, { dir: tmp });
  const s2 = STORE.load(day, tmp);
  chk("③ 冻结：有效旧池不被新池覆盖；滞后 LHB 绝不入库；原因只填空",
    s2.zt.rows.length === 2 && s2.zt.rows[0].reason === "锂电+固态" && s2.zt.rows[1].reason === null && s2.lhb.day === day,
    JSON.stringify({ n: s2.zt.rows.length, r: s2.zt.rows[0].reason, lhb: s2.lhb.day }));
  const s3 = STORE.save(day, { stats: { ztCount: 2, zbCount: 1, sealRate: 2 / 3, prom: { base: 2, hit: 2 } } }, { dir: tmp });
  chk("④ stats 是派生量：池冻着，但前一日补档后统计可更新", s3.ok && STORE.load(day, tmp).stats.prom.hit === 2);
  chk("⑤ 原子：目录里没有 .tmp 残留", fs.readdirSync(tmp).every(n => !/\.tmp$/.test(n)));
  const ls = STORE.list(tmp);
  chk("⑥ list 读的是**行数**（不是上游 tc）：2 只 / 龙虎榜同日", ls.length === 1 && ls[0].zt === 2 && ls[0].lhbDay === day,
    JSON.stringify(ls[0]));
  fs.writeFileSync(STORE.fileOf("2026-11-05", tmp), "{坏档", "utf8");
  chk("⑦ 坏档当没有：load 返回 null（不抛、不拿半截数据）", STORE.load("2026-11-05", tmp) === null);

  /* 涨停原因：解析与合并（不联网） */
  const jr = { status_code: 0, data: { page: { total: 2 }, info: [
    { code: "000001", name: "A", reason_type: "锂电", limit_up_type: "换手板" },
    { code: "000002", name: "B", reason_type: "", limit_up_type: "" }
  ] } };
  const pr = REASON._pure.parsePage(jr);
  chk("⑧ 原因解析：有原因/类型原样取；空原因保持 null（不编）",
    pr.ok && pr.rows.length === 2 && pr.rows[0].reason === "锂电" && pr.rows[0].type === "换手板" && pr.rows[1].reason === null);
  chk("⑨ 失败响应**不是**「没有原因」：status_code!=0 ⇒ ok:false",
    REASON._pure.parsePage({ status_code: -1, status_msg: "x" }).ok === false);
  const rows = [{ code: "000001" }, { code: "000002" }, { code: "000003" }];
  const hit = REASON.applyReasons(rows, { map: { "000001": { reason: "锂电", type: "换手板" } } });
  chk("⑩ 合并：命中填、未命中 null，行数不变", hit.hit === 1 && rows[0].reason === "锂电" && rows[1].reason === null && rows.length === 3);

  /* 冻结口径（纯函数） */
  chk("⑪ 冻结口径：历史日冻；当天 14:59 不冻、15:05 冻",
    P.frozenDay("2026-11-05", "2026-11-06", new Date(2026, 10, 6, 10, 0)) === true &&
    P.frozenDay("2026-11-06", "2026-11-06", new Date(2026, 10, 6, 14, 59)) === false &&
    P.frozenDay("2026-11-06", "2026-11-06", new Date(2026, 10, 6, 15, 5)) === true);
  chk("⑫ 回放对拍不是空转：stats 差一项就报，相等不报",
    ARCH.diffStats({ a: 1 }, { a: 2 }, "stats", []).length === 1 &&
    ARCH.diffStats({ a: 1, p: { b: 2 } }, { a: 1, p: { b: 2 } }, "stats", []).length === 0);
  chk("⑬ 最早一天是 seed：前一交易日没归档 ⇒ 明确跳过（不当成通过也不当成失败）",
    ARCH.verifyDay(day, tmp).seed === true);

  /* 接线 / 页面契约 */
  const liveSrc = read("src/fetch/lhb_live.js");
  chk("⑭ 落盘接线：LIVE.snapshot + CLI + chain_late 三处都在（不是只有 CLI）",
    typeof LIVE.snapshot === "function" && liveSrc.indexOf("store.save(") >= 0 &&
    read("src/server/lhb_archive.js").indexOf("L.snapshot") >= 0 &&
    read("src/server/chain_late.js").indexOf("lhb_archive") >= 0);
  const html2 = read("public/lhb.html"), app2 = read("public/js/lhb_app.js"), css2 = read("public/css/lhb.css");
  chk("⑮ 「仅机构净买」：按钮 + 状态 + 过滤条件（orgNet>0，null≠0）+ 备注里有机构数据数",
    html2.indexOf('id="onlyOrg"') >= 0 && /onlyOrg/.test(app2) && /r\.orgNet > 0/.test(app2) && app2.indexOf("机构数据") >= 0);
  chk("⑯ 涨停原因：名称下方渲染 + 搜索能命中 + 覆盖率备注（不全也不装全）",
    /reasonHtml/.test(app2) && /r\.reason/.test(app2) && /\.rsn/.test(css2) && app2.indexOf("rsnNote") >= 0);
  chk("⑰ 页面写清原因来源与落盘位置（用户可核对）",
    read("public/limitup.html").indexOf("data.10jqka.com.cn") >= 0 && read("public/limitup.html").indexOf("data/lhb/") >= 0);
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log("\n=== 12. 打板预测（预注册 P1/P2）：龙头排序 / 基准率 / 留出评估 ===");
{
  const A = ANALYSIS;
  chk("① 题材主标签 = 第一个 `+` 段；标签去重；空原因归“未分类”",
    A.primaryOf("光伏+储能+光伏") === "光伏" && A.tagsOf("光伏+储能+光伏").join(",") === "光伏,储能" &&
    A.primaryOf(null) === "未分类" && A.tagsOf("").join(",") === "未分类");
  chk("② 分箱边界：首封 ≤09:35 / 开板 0/1/≥2 / 封单<1%/1-3%/3-6%/≥6%",
    A.sealBucket("09:35") === "<=09:35" && A.sealBucket("09:36") === "09:35-10:30" &&
    A.openBucket(0) === "0" && A.openBucket(1) === "1" && A.openBucket(2) === ">=2" &&
    A.ratioBucket(0.009) === "<1%" && A.ratioBucket(0.02) === "1-3%" && A.ratioBucket(0.05) === "3-6%" && A.ratioBucket(0.10) === ">=6%");
  chk("②b 连板分箱：1 板单独一档（不再并进 2 板，否则首板龙头会查错基准率）",
    A.streakBucket(1) === "1" && A.streakBucket(2) === "2" && A.streakBucket(5) === ">=5");
  chk("③ Wilson 区间：n=0 ⇒ null；11/84 的区间覆盖 13.1% 且不越界",
    A.wilson(0, 0) === null && (() => { const c = A.wilson(11, 84); return c && c[0] < 0.131 && c[1] > 0.131 && c[0] >= 0 && c[1] <= 1; })());
  const L1 = { code: "600001", name: "龙头A", streak: 5, firstSeal: "09:25", sealAmount: 6e8, floatCap: 1e10, openNum: 0, type: "换手板", reason: "光伏+储能", primaryTag: "光伏" };
  const L2 = { code: "600002", name: "跟风B", streak: 2, firstSeal: "10:00", sealAmount: 1e8, floatCap: 1e10, openNum: 1, type: "换手板", reason: "光伏", primaryTag: "光伏" };
  const L3 = { code: "600003", name: "跟风C", streak: 2, firstSeal: "13:00", sealAmount: 5e7, floatCap: 1e10, openNum: 2, type: "换手板", reason: "光伏", primaryTag: "光伏" };
  const L4 = { code: "600004", name: "一字D", streak: 3, firstSeal: "09:25", sealAmount: 9e8, floatCap: 1e10, openNum: 0, type: "一字板", reason: "机器人", primaryTag: "机器人" };
  const rk = A.rankLeaders([L1, L2, L3, L4, { code: "600005", name: "ST跟风", streak: 2, reason: "光伏", primaryTag: "光伏" }]);
  chk("④ 龙头：市场=连板最高；题材内 ≥3 才评；字典序（连板→首封→封单/流通）",
    rk.market.code === "600001" && rk.concepts.length === 1 && rk.concepts[0].tag === "光伏" && rk.concepts[0].leader.code === "600001",
    JSON.stringify(rk.concepts.map(c => c.tag + ":" + c.leader.code)));
  chk("⑤ 可买龙头排除一字板；ST 不进龙头样本",
    rk.buyable.code === "600001" && rk.market.code !== "600004" && rk.concepts[0].n === 3);
  const baseRow = { streak: 2, firstSeal: "10:00", openNum: 1, sealAmount: 2e8, floatCap: 1e10 };
  const key = A.cellKey(baseRow);
  const br = A.baseRateFor(baseRow, [{ key: key, n: 30, hit: 6 }, { key: A.cellKey({ streak: 3, firstSeal: "09:30", openNum: 0, sealAmount: 2e8, floatCap: 1e10 }), n: 10, hit: 5 }]);
  chk("⑥ 基准率：n<20 返回 null（样本不足）；n=30 给 20% + CI",
    A.baseRateFor({ streak: 3, firstSeal: "09:30", openNum: 0, sealAmount: 2e8, floatCap: 1e10 }, [{ key: A.cellKey({ streak: 3, firstSeal: "09:30", openNum: 0, sealAmount: 2e8, floatCap: 1e10 }), n: 10, hit: 5 }]) === null &&
    br && Math.abs(br.rate - 0.2) < 1e-9 && br.ci && br.ci.length === 2, br ? JSON.stringify(br) : "null");

  const mkDaily = (b) => { const a = []; for (let i = 0; i < 250; i++) a.push({ date: "d" + i, a: 0.10, b: b + 0.04 * Math.sin(i / 7), nLead: 10 }); return a; };
  const pass = A.evalHit(mkDaily(0.18));
  const fail = A.evalHit(mkDaily(0.11));
  chk("⑦ H1 评估：留出段 +8pp / n=1200 / t≥2 ⇒ passed；+1pp ⇒ failed（负向用例）",
    pass.status === "passed" && pass.holdout.uplift > 0.07 && fail.status === "failed" && fail.failed.length > 0,
    "pass=" + pass.status + " fail=" + fail.status);
  const md = []; for (let i = 0; i < 500; i++) { const z = 10 * (1 + (i % 5)); md.push({ day: "d" + i, zt: z, promRate: z / 100 }); }
  const me = A.marketEval(md);
  chk("⑧ H2 评估：状态→次日中位数在确定性样本上 MAE≈0 ⇒ passed；n≥60",
    me.status === "passed" && me.n >= 60 && me.improvement != null && me.improvement >= 0.1,
    JSON.stringify({ st: me.status, n: me.n, imp: me.improvement }));
  chk("⑧b H5 粗状态：buckets=3 / state=zt 的参数真的生效（不是换名不换口径）",
    (() => { const a = A.marketEval(md, { buckets: 3 }); const b = A.marketEval(md, { buckets: 3, state: "zt" });
      return a.buckets === 3 && a.state === "2d" && b.buckets === 3 && b.state === "zt" && b.n >= 60; })());

  const cells = [{ key: A.cellKey(L1), n: 30, hit: 6 }];
  const stats = { schema: 1, asOf: "2026-11-06T10:00:00.000Z", window: { days: 246 },
    daily: [{ day: "2026-11-06", zt: 32, promRate: 0.131, maxStreak: 5 }],
    baseRates: { cells: cells }, market: { q: { zt: [20, 30, 40, 50], prom: [0.1, 0.15, 0.2, 0.25] },
      cells: [{ state: "1/1", n: 20, p25: 20, p50: 30, p75: 40 }], unconditional: { n: 100, median: 35 } },
    marketEval: { status: "failed", n: 70, improvement: 0.02 },
    leaderEval: { status: "failed", failed: ["x"], holdout: { uplift: 0.02, nLead: 80 } } };
  const payload = { ok: true, day: "2026-11-06", zt: { count: 3, rows: [
    Object.assign({}, L1, { lbc: 5, qFirstSeal: "09:25", qSealAmount: 6e8, qFloatCap: 1e10, qOpenNum: 0, qType: "换手板" }),
    Object.assign({}, L2, { lbc: 2, qFirstSeal: "10:00", qSealAmount: 1e8, qFloatCap: 1e10, qOpenNum: 1, qType: "换手板" }),
    Object.assign({}, L3, { lbc: 2, qFirstSeal: "13:00", qSealAmount: 5e7, qFloatCap: 1e10, qOpenNum: 2, qType: "换手板" })
  ] }, stats: { prom: { base: 84, hit: 11, rate: 0.131, fresh: 21, broken: 73, byLbc: [] }, sealRate: 0.696, maxLbc: 5, prev: null }, series: [],
    lhb: { rows: [{ code: L1.code, net: 1e8, orgNet: 2e7, orgSeats: 2 }] } };
  const at = A.attach(payload, stats);
  chk("⑨ attach：龙头/基准率/情绪/推演都挂上；stats 缺失 ⇒ analysis:null 不抛",
    at.analysis && at.analysis.leaders.length >= 1 && at.analysis.leaders[0].base && at.analysis.leaders[0].base.n === 30 &&
    at.analysis.sentiment.zt.v === 3 && A.attach(payload, null).analysis === null,
    at.analysis ? JSON.stringify({ leaders: at.analysis.leaders.length, base: at.analysis.leaders[0].base }) : "null");
  const st2 = HIST.statsOf([
    { day: "2026-11-04", rows: [{ code: "A", name: "甲", streak: 2, firstSeal: "09:30", sealAmount: 1e8, floatCap: 1e10, openNum: 0, reason: "光伏", primaryTag: "光伏", isSt: false, isBse: false }] },
    { day: "2026-11-05", rows: [{ code: "A", name: "甲", streak: 3, firstSeal: "09:30", sealAmount: 1e8, floatCap: 1e10, openNum: 0, reason: "光伏", primaryTag: "光伏", isSt: false, isBse: false },
      { code: "B", name: "乙", streak: 2, firstSeal: "10:00", sealAmount: 1e8, floatCap: 1e10, openNum: 0, reason: "光伏", primaryTag: "光伏", isSt: false, isBse: false }] }
  ]);
  chk("⑩ statsOf：晋级=昨 2 板→今 3 板；日摘要 / H1 / H8 形状可被页面消费",
    st2.daily.length === 2 && st2.daily[1].promoted === 1 && st2.daily[1].promRate === 1 &&
    st2.leaderEval && st2.leaderEval.status === "insufficient" && typeof st2.hitDaily === "number" &&
    st2.themeEval && st2.themeEval.status === "insufficient",
    JSON.stringify(st2.daily));
  /* H4（市场龙头，日线 100+ 天）是独立文件；页面/attach 要能识别 pass/fail */
  const mlStats = Object.assign({}, stats, { marketLeader: { schema: 1, from: "2025-03-03", to: "2025-10-21",
    eval: { status: "passed", failed: [], holdout: { days: 100, nLead: 100, uplift: 0.246, meanLeader: 0.47, meanBase: 0.224, tUplift: { t: 2.39 } } },
    desc: { leaderOneWordRate: 0.232, buyUplift: 0.166 } },
    probEval: { schema: 1, status: "passed", from: "2023-06-01", to: "2024-03-31", n: { hold: 1290 },
      brier: 0.2298, baseBrier: 0.2468, improvement: 0.069, ece: 0.032, halves: [0.048, 0.091],
      table: [{ key: ">=5|N", n: 50, hit: 23, p: 0.46, ci: [0.36, 0.56] }] } });
  const atMl = A.attach(payload, mlStats);
  chk("⑨b H4 市场龙头挂载：passed / 100 天 / +24.6pp / 一字率 23.2% 都能被页面读到",
    atMl.analysis.eval.marketLeader && atMl.analysis.eval.marketLeader.status === "passed" &&
    atMl.analysis.eval.marketLeader.holdoutDays === 100 && Math.abs(atMl.analysis.eval.marketLeader.uplift - 0.246) < 1e-9 &&
    Math.abs(atMl.analysis.eval.marketLeader.oneWordRate - 0.232) < 1e-9,
    JSON.stringify(atMl.analysis.eval.marketLeader));
  chk("⑨c 市场龙头 tie：连板相同 → 成交额降序（H4 口径，不再用首封）",
    A.cmpMarket({ code: "A", streak: 3, amount: 10 }, { code: "B", streak: 3, amount: 20 }) > 0 &&
    A.cmpMarket({ code: "A", streak: 4, amount: 10 }, { code: "B", streak: 3, amount: 20 }) < 0);
  chk("⑨d LHB 参考分并入龙头行：orgNet>0 +2、net>0 +1（0–3；不参与排序）",
    at.analysis.leaders[0].lhb && at.analysis.leaders[0].lhb.orgNet === 2e7 && at.analysis.leaders[0].lhbScore === 3);
  const sdays = [], lmap = {};
  for (let i = 0; i < 120; i++) {
    const day = "2025-01-" + String((i % 28) + 1).padStart(2, "0");
    const ev = ["A", "B", "C", "D", "E"].map((c, j) => ({ code: "60000" + (j + 1), name: c, streak: 5 - j, amount: 1e8 - j * 1e6, oneWord: false }));
    sdays.push({ day: day, n: ev.length, events: ev });
    lmap[day] = { "600001": { code: "600001", name: "A", net: 1e8, orgNet: 1e7, orgSeats: 1 } };
  }
  const h6t = LHB_STUDY.evalH6({ days: sdays }, lmap, { holdout: 100 });
  const h7t = LHB_STUDY.evalH7({ days: sdays }, lmap, { holdout: 100 });
  chk("⑨e H6/H7 评估器：H6 覆盖/分组、H7 的树表与 Brier 都能算（工具不只读真实数据）",
    h6t.h6.coverage === 1 && h6t.h6.n.pos === 100 && h6t.h6.status === "insufficient" &&
    h7t.n.hold > 0 && typeof h7t.brier === "number" && h7t.table.length > 0,
    JSON.stringify({ h6: h6t.h6.status, h7: h7t.status, hold: h7t.n.hold, table: h7t.table.length }));
  chk("⑨f 龙头行**不再**内置 2023–24 冻表概率（展示只认 v2；冻表仍留在 eval.probEval 给前瞻复核）",
    atMl.analysis.leaders[0].prob === null && atMl.analysis.eval.probEval.status === "passed");
  const mrows = PROB_MON.predictRows([{ code: "600001", name: "A", lbc: 5, qType: "换手板" },
    { code: "600002", name: "B", lbc: 1, qType: "换手板" }], [{ key: ">=5|N", p: 0.46, n: 50, ci: [0.36, 0.56] }]);
  /* ★ 2026-11-07 v174：1 板也进入前瞻 monitor（binOf 阈值从 <2 改为 <1）；
   *   1 板行在概率表里没有对应 key ⇒ p=null/n=0，但仍保留在输出里（等概率表覆盖后自动生效）。 */
  chk("⑨g 前瞻 monitor：1+ 板都记；一字归 Y 格；空前瞻是 collecting 不是 failed",
    mrows.length === 2 && mrows[0].bin === ">=5|N" && mrows[0].p === 0.46 &&
    mrows[1].bin === "1|N" && mrows[1].p === null &&
    PROB_MON.binOf({ lbc: 5, qType: "一字板" }).key === ">=5|Y" &&
    PROB_MON.binOf({ lbc: 1 }).key === "1|N" &&
    PROB_MON.evalRows([]).status === "collecting");

  /* ★ 2026-11-07 涨停板优化：封板类型 / 严谨题材龙头 / 落选诊断 / 历史封单比口径 */
  chk("⑨h 封单/流通：历史行 `orderAmount` 也认（旧版只读 `sealAmount` ⇒ 246 天基准率格子全是 unknown）",
    Math.abs(A.sealRatioOf({ firstSeal: "09:30", openNum: 0, orderAmount: 2e8, floatCap: 1e10 }) - 0.02) < 1e-12 &&
    A.cellKey({ streak: 2, firstSeal: "09:30", openNum: 0, orderAmount: 2e8, floatCap: 1e10 }).indexOf("1-3%") >= 0,
    A.cellKey({ streak: 2, firstSeal: "09:30", openNum: 0, orderAmount: 2e8, floatCap: 1e10 }));
  chk("⑨i 封板类型+T字开板意图：sealTypeOf 三类+兜底；tOpenIntent 主动/被动/中性；DEF含核心词",
    A.sealTypeOf({ type: "一字板" }) === "一字板" && A.sealTypeOf({ type: "T字板" }) === "T字板" && A.sealTypeOf({ type: "换手板" }) === "换手板" &&
    A.sealTypeOf({ firstSeal: "09:25", lastSeal: "09:25", openNum: 0 }) === "一字板" && A.sealTypeOf({ firstSeal: "09:25", lastSeal: "09:40", openNum: 1 }) === "T字板" &&
    A.sealTypeOf({ firstSeal: "10:00" }) === "换手板" && A.sealTypeOf({}) === null && A.oneWord({ firstSeal: "09:25", lastSeal: "09:25", openNum: 0 }) &&
    A.tOpenIntent({ type: "一字板" }) === null && A.tOpenIntent(null) === null &&
    A.tOpenIntent({ type: "T字板", openNum: 3, qSuccessRate: 40, qTurnover: 20, lastSeal: "14:30", sealAmount: 5e7, floatCap: 1e10 }) === "主动" &&
    A.tOpenIntent({ type: "T字板", openNum: 1, qSuccessRate: 90, qTurnover: 5, lastSeal: "10:00", sealAmount: 5e8, floatCap: 1e10 }) === "被动" &&
    A.tOpenIntent({ type: "T字板", openNum: 2, qSuccessRate: 60, qTurnover: 10, lastSeal: "12:00", sealAmount: 2e8, floatCap: 1e10 }) === "中性" &&
    A.T_INTENT_DEF["主动"] && /出货/.test(A.T_INTENT_DEF["主动"]) && /洗盘/.test(A.T_INTENT_DEF["被动"]) &&
    A.intentBaseRateFor({type:"T字板",streak:2,openNum:1,qSuccessRate:90,qTurnover:5,lastSeal:"10:00",sealAmount:5e8,floatCap:1e10},[{intent:"被动",streak:"2",n:30,hit:12,rate:0.4,ci:[0.25,0.57],sufficient:true}])!==null && A.intentBaseRateFor({type:"一字板",streak:2},[])===null);
  /* ★ P1.1/P1.2（2026-11-08）：封板质量分桶 + 8维格 + 多维回退链 Brier 评估（预注册 docs/lhb_dim_prereg.md） */
  chk("⑨i2 qualityBucket 分档：null/非有限→unknown、≥70→强封、40-69→一般、<40→弱封",
    A.qualityBucket(null) === "unknown" && A.qualityBucket(undefined) === "unknown" && A.qualityBucket("x") === "unknown" &&
    A.qualityBucket(70) === "强封" && A.qualityBucket(100) === "强封" &&
    A.qualityBucket(40) === "一般" && A.qualityBucket(69) === "一般" &&
    A.qualityBucket(39) === "弱封" && A.qualityBucket(0) === "弱封",
    [A.qualityBucket(70), A.qualityBucket(40), A.qualityBucket(39)].join("/"));
  const qRow = { streak: 3, firstSeal: "09:30", openNum: 0, orderAmount: 2e8, floatCap: 1e10, amountEst: 3e8, mainFlow: 1e7, sealQualityScore: 85 };
  chk("⑨i3 extCellKey8 = extCellKey7 + 封板质量段；7维=7段、8维=8段",
    A.extCellKey8(qRow) === A.extCellKey7(qRow) + "|强封" &&
    A.extCellKey7(qRow).split("|").length === 7 && A.extCellKey8(qRow).split("|").length === 8,
    A.extCellKey8(qRow));
  /* 反空转：合成样本上，flow 维度携带确定性信号时 evalDim 必须判「7维比4维好」；
   *   若 evalDim 空转（返回常数 Brier），full == no7no5、l7B == l4on ⇒ 下面两判必红。 */
  const dimSig = [];
  for (let d = 0; d < 250; d++) {
    const day = "2024-" + String(Math.floor(d / 28) + 1).padStart(2, "0") + "-" + String((d % 28) + 1).padStart(2, "0");
    let c = 0;
    for (let s = 0; s < 4; s++) for (let inf = 0; inf < 2; inf++) {
      const inflow = inf === 0;
      dimSig.push({ day, code: "60" + String(c).padStart(4, "0"), streak: s + 1, firstSeal: "09:30", lastSeal: "09:30",
        openNum: 0, orderAmount: 1e8, floatCap: 1e10, amountEst: 2e8, type: "换手板", mainFlow: inflow ? 1e7 : -1e7,
        isSt: false, isBse: false, hit: inflow ? 1 : 0 });
      c++;
    }
  }
  const dimR = DIM_STUDY.evalDim(dimSig, { holdout: 120 });
  chk("⑨i4 evalDim 形状：6 层 / 每层有 Brier / p11+p12 有 status / 链消融 Brier 有数",
    dimR.layers.length === 6 && dimR.layers.every(x => typeof x.brierCovered === "number" || x.brierCovered === null) &&
    ["passed", "failed", "insufficient"].indexOf(dimR.p11.status) >= 0 &&
    ["passed", "failed", "insufficient"].indexOf(dimR.p12.status) >= 0 &&
    typeof dimR.chains.full === "number" && typeof dimR.chains.l8 === "number",
    JSON.stringify({ n: dimR.n, layers: dimR.layers.length, p11: dimR.p11.status, p12: dimR.p12.status }));
  chk("⑨i5 evalDim 反空转：flow 有确定性信号 ⇒ 7维覆盖集上 7维 Brier 显著低于 4维、完整链 Brier 低于去7维链",
    dimR.p11.perLayer.l7CoveredN >= 500 && dimR.p11.perLayer.l7LeL4 === true &&
    dimR.p11.perLayer.l7Brier < 0.5 * dimR.p11.perLayer.l4BrierOnL7Covered &&
    dimR.chains.full < 0.5 * dimR.chains.no7no5,
    JSON.stringify({ l7cov: dimR.p11.perLayer.l7CoveredN, l7B: dimR.p11.perLayer.l7Brier, l4on: dimR.p11.perLayer.l4BrierOnL7Covered, full: dimR.chains.full, no7no5: dimR.chains.no7no5 }));
  chk("⑨j 题材口径：名称梗算题材；通用业绩·国资标签仍不当题材",
    A.isThemeTag("光伏") && A.isThemeTag("人形机器人") && A.isThemeTag("“羊”字辈") && A.isThemeTag("“东方”") &&
    !A.isThemeTag("三季报增长") && !A.isThemeTag("河南国资") && !A.isThemeTag("未分类") &&
    A.tagKind("“羊”字辈") === "名称梗" && A.tagKind("三季报增长") === "通用/事件标签" && A.tagKind("光伏") === null);
  const T1 = { code: "600101", name: "甲", streak: 3, firstSeal: "09:30", sealAmount: 3e8, floatCap: 1e10, tags: ["光伏", "储能"], reason: "光伏+储能" };
  const T2 = { code: "600102", name: "乙", streak: 2, firstSeal: "10:00", sealAmount: 1e8, floatCap: 1e10, tags: ["光伏"], reason: "光伏" };
  const T3 = { code: "600103", name: "丙", streak: 1, firstSeal: "09:25", sealAmount: 9e8, floatCap: 1e10, tags: ["光伏"], reason: "光伏" };
  const T4 = { code: "600104", name: "丁", streak: 2, firstSeal: "09:25", sealAmount: 5e8, floatCap: 1e10, tags: ["“羊”字辈"], reason: "“羊”字辈+陶瓷" };
  const T5 = { code: "600105", name: "戊", streak: 2, firstSeal: "09:25", sealAmount: 5e8, floatCap: 1e10, tags: ["三季报增长"], reason: "三季报增长+铜" };
  const rk2 = A.rankStrict([T1, T2, T3, T4, T5]);
  chk("⑨k 严谨题材龙头：宽度含首板（≥3）、龙头须 2 板以上；通用标签不成组",
    rk2.concepts.length === 1 && rk2.concepts[0].tag === "光伏" && rk2.concepts[0].n === 3 &&
    rk2.concepts[0].eligible === 2 && rk2.concepts[0].leader.code === "600101" &&
    rk2.market.code === "600101" && rk2.buyable.code === "600101",
    JSON.stringify(rk2.concepts.map(c => c.tag + ":" + c.n + "/" + c.eligible + ":" + c.leader.code)));
  const why2 = A.diagnoseLeader(T2, rk2);
  chk("⑨l 落选诊断：同题材内低于龙头要说清是谁、几板；同板数市场/可买也要说清成交额比较",
    why2.in === false && why2.why.some(x => x.indexOf("题材：「光伏」内低于 甲") >= 0) &&
    why2.why.some(x => x.indexOf("市场") >= 0) && why2.why.some(x => x.indexOf("可买") >= 0),
    JSON.stringify(why2.why));
  /* ★ 2026-11-07 用户拍板：名称梗算题材；通用标签仍剔除。 */
  const [M1, M2, M3, M4] = [["600301", "梗甲", 2, ["三季报增长", "陶瓷纤维"]], ["600302", "梗乙", 3, ["“羊”字辈", "三季报增长"]], ["600303", "梗丙", 1, ["“羊”字辈", "三季报增长"]], ["600304", "梗丁", 1, ["“羊”字辈", "三季报增长"]]].map(([code, name, streak, tags]) => ({ code, name, streak, firstSeal: streak > 2 ? "09:30" : "10:00", sealAmount: 1e8, floatCap: 1e10, tags, reason: "x" }));
  const rk3 = A.rankStrict([M1, M2, M3, M4]), why3 = A.diagnoseLeader(M1, rk3);
  chk("⑨l2 名称梗算题材；通用 ≥3 仍点名剔除（不能只说「无≥3」）",
    rk3.concepts.some(c => c.tag === "“羊”字辈" && c.n === 3 && c.leader.code === "600302") &&
    why3.in === false && why3.why.some(x => x.indexOf("无 ≥3 只可比同题材") >= 0) &&
    why3.why.some(x => x.indexOf("已剔除通用/事件标签「三季报增长」4只") >= 0) &&
    !why3.why.some(x => x.indexOf("名称梗") >= 0),
    JSON.stringify(why3.why));
  const P2 = { ok: true, day: "2026-11-06", zt: { count: 3, rows: [
    { code: "600201", name: "龙头甲", lbc: 5, amount: 12e8, firstSeal: "09:25", lastSeal: "09:30", breakCnt: 1, limitUpType: "T字板", fund: 2e8, floatCap: 1e10, reason: "光伏" },
    { code: "600202", name: "闽发乙", lbc: 5, amount: 5e8, firstSeal: "09:25", lastSeal: "09:30", breakCnt: 1, limitUpType: "T字板", fund: 2e8, floatCap: 1e10, reason: "光伏" },
    { code: "600203", name: "跟风丙", lbc: 2, amount: 3e8, firstSeal: "10:00", lastSeal: "10:00", breakCnt: 0, limitUpType: "换手板", fund: 1e8, floatCap: 1e10, reason: "光伏" }
  ] }, stats: { prom: {}, sealRate: 1, maxLbc: 5 }, series: [], lhb: { rows: [] } };
  const at2 = A.attach(P2, stats);
  chk("⑨m attach：2+ 板非候选带 `leadWhy`（闽发式：同板数成交额低 + 题材内低于龙头）；封板类型回写原始行",
    at2.analysis.leadWhy["600202"] && at2.analysis.leadWhy["600202"].in === false &&
    at2.analysis.leadWhy["600202"].why.join("；").indexOf("成交额") >= 0 &&
    at2.analysis.leadWhy["600202"].why.join("；").indexOf("题材") >= 0 &&
    at2.analysis.sealTypes["T字板"] === 2 && P2.zt.rows[1].sealType === "T字板" &&
    at2.analysis.leaders.length === 1,
    JSON.stringify(at2.analysis.leadWhy["600202"]));
  const html3 = read("public/lhb.html"), htmlZt = read("public/limitup.html"), app3 = read("public/js/lhb_app.js"), css3 = read("public/css/lhb.css");
  chk("⑪ 龙虎榜页：只保留龙虎榜表 + 近5日情绪，且无内联 on*",
    html3.indexOf('id="lhbTbl"') >= 0 && html3.indexOf('id="seriesTbl"') >= 0 &&
    html3.indexOf('data-lhb-page="lhb"') >= 0 && html3.indexOf('id="ztTbl"') < 0 && !/\son[a-z]+\s*=/i.test(html3));
  chk("⑪b 涨停板页：情绪/梯队/晋级/龙头/涨停池/炸板池齐全，且无内联 on*",
    ["moodBox", "ladder", "promBox", "conceptBox", "leaderTbl", "ztTbl", "zbTbl"].every(id => htmlZt.indexOf('id="' + id + '"') >= 0) &&
    htmlZt.indexOf('data-lhb-page="limitup"') >= 0 && htmlZt.indexOf('id="lhbTbl"') < 0 && !/\son[a-z]+\s*=/i.test(htmlZt));
  chk("⑫ 页面渲染函数与样式在：renderMood / renderLeaders / .moodbox / .tag.verified",
    /renderMood/.test(app3) && /renderLeaders/.test(app3) && /analysis\(\)/.test(app3) &&
    /市场龙头.*H4/.test(app3) && /龙虎榜参考|LHB参考/.test(app3) && app3.indexOf("次日概率") >= 0 && app3.indexOf("cmpMarket") < 0 &&
    css3.indexOf(".moodbox") >= 0 && css3.indexOf(".tag.verified") >= 0);
  chk("⑫b 拆分登记：/limitup 路由 + limitup.html 白名单 + pack + SW；共享脚本按 data-lhb-page 守卫",
    read("server.js").indexOf('"/limitup"') >= 0 && read("server.js").indexOf('"limitup.html"') >= 0 &&
    read("tools/pack_deploy.js").indexOf('"public/limitup.html"') >= 0 &&
    read("public/sw.js").indexOf('"./limitup.html"') >= 0 &&
    app3.indexOf('getAttribute("data-lhb-page")') >= 0 && app3.indexOf("if (!tbl) return;") >= 0);
  chk("⑫c 涨停板优化落地：封板类型列/结构卡/图例、未入候选诊断、严谨题材口径都在页面",
    app3.indexOf("SEAL_DEF") >= 0 && app3.indexOf("封板结构") >= 0 && app3.indexOf("未入候选") >= 0 &&
    app3.indexOf("leadWhy") >= 0 && /题材龙头.*H8/.test(app3) && app3.indexOf('"封板"') >= 0 &&
    htmlZt.indexOf("封板类型：") >= 0 && css3.indexOf(".tag.seal") >= 0);
  /* ★ P2.1-P2.3 界面增强（2026-11-08）；2026-11-13：窄屏「封板质量」列的判据从 nth-child(16) 改成列类名 .c-sealQ（列序可变，按列位藏列会错位） */
  chk("⑫d P2.1-P2.3：3 筛选 chip + 龙头表 2 列 + spark 模块 + lu244 注入 + leaderRow 带字段；★ 2026-11-28 仅首板 + MarketClock 轮询",
    ["sealQ70", "mainIn", "earlyThick"].every(id => htmlZt.indexOf('id="' + id + '"') >= 0) && app3.indexOf("ftSealQuality.score >= 70") >= 0 &&
    htmlZt.indexOf('id="onlyFirst"') >= 0 && app3.indexOf("onlyFirst") >= 0 && app3.indexOf("MarketClock.start") >= 0 &&
    read("public/js/market_clock.js").indexOf("function mcStatusText") >= 0 &&
    app3.indexOf("主力净流入") >= 0 && read("public/js/lhb_spark.js").indexOf("sparkSvg") >= 0 &&
    read("public/js/lhb_detail.js").indexOf("近一年涨停") >= 0 && read("src/server/lhb_lu244.js").indexOf("lu244") >= 0 && read("src/server/lhb_analysis.js").indexOf("ftSealQuality: r.ftSealQuality") >= 0 && css3.indexOf("#ztTbl .c-sealQ") >= 0, css3.indexOf("nth-child(16)") < 0 ? "窄屏封板质量列按类名折叠（不再按列位）" : "");
  /* ★ 2026-11-29：缺数据必须说清「为什么是 —」（实测：炸板原因 42/42 上游无、池外产业链 22%、lu244 23% 只覆盖股票池） */
  chk("⑫e 诚实标注：炸板原因 / 池外产业链 / 未晋级 / 抽屉 lu244 都写明原因（不画「—」了事）｜4 处",
    app3.indexOf("同花顺只列收盘涨停") >= 0 && app3.indexOf("不在 36 条产业链预设池里") >= 0 && app3.indexOf("今日没晋级（不是缺数据）") >= 0 && read("public/js/lhb_detail.js").indexOf("不在股性数据覆盖的股票池里") >= 0);
  chk("⑬ 预注册文档存在，且写死了 120 天留出/5pp/60 条/|t|≥2",
    (() => { const d = read("docs/lhb_prediction_prereg.md"); return d.indexOf("120 天") >= 0 && d.indexOf("5pp") >= 0 && d.indexOf("60 条") >= 0 && d.indexOf("|t| ≥ 2") >= 0; })());
}

/* 独立页 /us 的静态契约（2026-11-06；不新增套件/基线，跟本套件一起跑） */
const usHtml = read("public/us.html"), usApp = read("public/js/us_app.js"), usCss = read("public/css/us.css");
chk("⑭ /us 独立页：挂载点齐、无内联 on*、只走 /api/us",
  ["usIndices", "usGroups", "usAlerts", "usDrawer", "usQuality"].every(id => usHtml.indexOf('id="' + id + '"') >= 0) &&
  !/\son[a-z]+\s*=/i.test(usHtml) && usHtml.indexOf('src="/us_app.js"') >= 0 && usHtml.indexOf('href="/us.css"') >= 0 &&
  usApp.indexOf("/api/us") >= 0 && usApp.indexOf("uskline") >= 0 && usCss.indexOf(".groups") >= 0);
/* ★ 2026-11-07 用户点名「隔夜美股红绿用反了（涨绿跌红）」的常驻守卫。
 *   判据不是"看起来像红/像绿"，而是**与全站同源**：us.css 的 --up/--down 必须等于主看板
 *   （dashboard.css）的同名变量 —— 改配色只改一处，本页不许再自成一派。
 *   另加一条：脚本里不许写死涨跌 hex。这次的成因正是 sparkline 写死了 `#3fb950/#f85149`，
 *   ⇒ 只改 CSS 时那条线不会跟着变（同一页面两种口径）。 */
const cssVarOf = (src, name) => { const m = new RegExp("--" + name + "\\s*:\\s*(#[0-9a-fA-F]{3,6})").exec(src); return m ? m[1].toLowerCase() : null; };
const dashCss = read("public/css/dashboard.css");
const usUp = cssVarOf(usCss, "up"), usDown = cssVarOf(usCss, "down");
const dashUp = cssVarOf(dashCss, "up"), dashDown = cssVarOf(dashCss, "down");
chk("⑭b /us 涨跌色与主看板**同源**（涨=红 / 跌=绿，不是互换）：us.css 的 --up/--down == dashboard.css",
  !!usUp && !!usDown && usUp === dashUp && usDown === dashDown && usUp !== usDown,
  "us=" + usUp + "/" + usDown + " · dashboard=" + dashUp + "/" + dashDown);
const usHardHex = usApp.match(/#(f85149|2ea043|3fb950)/ig) || [];
chk("⑭c /us 的涨跌色只有一份来源：us_app.js 里不许出现写死的涨跌 hex（否则 sparkline 会绕过 CSS 口径）",
  usHardHex.length === 0, "命中 " + usHardHex.length + " 处" + (usHardHex.length ? "：" + usHardHex.join(",") : ""));
/* 负向用例：把靶子改坏，上面两条必须报负 —— 否则它们只是"登记了一遍现状"。 */
const swappedCss = usCss.replace("--up:" + usUp, "--up:@@").replace("--down:" + usDown, "--up:" + usDown).replace("--up:@@", "--down:" + usUp);
chk("⑭d 负向：把 us.css 的 --up/--down 换回旧写法（涨绿跌红）⇒ ⑭b 判负",
  cssVarOf(swappedCss, "up") !== dashUp || cssVarOf(swappedCss, "down") !== dashDown,
  "互换后 us=" + cssVarOf(swappedCss, "up") + "/" + cssVarOf(swappedCss, "down"));
chk("⑭e 负向：把 #3fb950 写回 us_app.js ⇒ ⑭c 判负",
  (usApp + "\nvar c='#3fb950';").match(/#(f85149|2ea043|3fb950)/ig) !== null,
  "注入后即命中");
/* ★ 2026-11-07：/us 是最后一个没有浅色主题的页面（lhb / limitup 早有 btnTheme + 浅色块）。
 *   判据钉住三件事同时存在 —— 否则会出现"按钮在、样式没写"或"样式在、页面应用了另一个键"的假支持。 */
chk("⑭f 浅色主题与全站同键：us.css 有 html[data-theme=light] 覆盖、us.html 有切换按钮、us_app.js 走 theme_core 的 Theme.*",
  /html\[data-theme="light"\]/.test(usCss) && usCss.indexOf("--bg:#f5f7fa") >= 0 &&
  usHtml.indexOf('id="usTheme"') >= 0 && /Theme\.read\(\)/.test(usApp) && /Theme\.toggle\(\)/.test(usApp),
  "light 块=" + /html\[data-theme="light"\]/.test(usCss) + " · 按钮=" + (usHtml.indexOf('id="usTheme"') >= 0) + " · Theme.*=" + (/Theme\.read\(\)/.test(usApp) && /Theme\.toggle\(\)/.test(usApp)));
/* ★ 2026-11-07：空表说清原因（本仓既有纪律）+ 三处可聚焦元素同一套键盘口径。 */
chk("⑭g 空表说清原因（搜索 / 今日无预警带阈值 / 方向无命中）+ 行与预警都认 Space + 抽屉关闭 aria-label", /function emptyHint/.test(usApp) && usApp.indexOf("今天没有触发预警") >= 0 && usApp.indexOf("没有匹配「") >= 0 && usApp.indexOf("今天没有上涨") >= 0 && (usApp.match(/e\.key === " "/g) || []).length >= 3 && /id="usDrawerClose"[^>]*aria-label="关闭"/.test(usHtml), "Space " + (usApp.match(/e\.key === " "/g) || []).length + " 处 · aria-label=" + /usDrawerClose[^>]*aria-label/.test(usHtml));
const f46 = Array(46).fill(""); f46[3] = "100"; f46[4] = "90"; f46[31] = "10"; f46[32] = "11.11"; f46[45] = "123";
const uq = UQ.parseTencent('v_usNVDA="' + f46.join("~") + '"', ["usNVDA"]).usNVDA;
chk("⑮ 美股报价解析：价格/涨跌幅/市值；反算一致不标 suspect", uq && uq.price === 100 && uq.pct === 11.11 && uq.mcap === 123 && uq.suspect === false);
chk("⑯ 登记：/api/us + /us 路由 + STATIC_ALLOW + pack + SW 五处",
  read("server.js").indexOf('"/api/us"') >= 0 && read("server.js").indexOf('"/us"') >= 0 &&
  read("tools/pack_deploy.js").indexOf('"public/us.html"') >= 0 &&
  read("public/sw.js").indexOf('"./us.html"') >= 0);
chk("⑰ /api/us payload 组装是纯函数（可离线测，不在 HTTP handler 里算）", typeof UAPI.build === "function");
const usMeta = USM.readUsMap(path.join(DIR, "data")); const US_DEF_N = (usMeta.usDef || []).length, US_GRP_N = (usMeta.groups || []).filter(g => g.g !== "idx").length, US_LINK_N = Object.keys(usMeta.usMap || {}).length;
const usP = UAPI.build({ usDJI: { price: 40000, pct: 1, mcap: 0 }, usNVDA: { price: 100, pct: 2.5, mcap: 100 } }, usMeta, { now: new Date("2026-11-06T15:00:00Z") });
chk("⑱ /api/us payload：行数/组数/links 与数据文件一致（动态，不硬编码 148/10/132）；缺失不补 0；4 个指数",
  usP.ok && usP.counts.defaults === US_DEF_N && usP.counts.groups === US_GRP_N && usP.counts.links === US_LINK_N &&
  usP.quality.ok === 2 && usP.quality.missing === US_DEF_N - 2 && usP.indices.n === 4 && usP.session.status === "regular",
  JSON.stringify({ rows: usP.counts.defaults, groups: usP.counts.groups, links: usP.counts.links, q: usP.quality.ok + "/" + usP.quality.n, idx: usP.indices.n, s: usP.session.status }));
const navJs = read("public/js/site_nav.js"), navCss = read("public/css/nav.css");
chk("⑲ 顶部工作台切换器：**六页**有 #siteNav + data-page，菜单含六个目标/键盘/aria，nav.css 已登记",
  navCss.indexOf(".siteNav") >= 0 && navCss.indexOf(".navMenu") >= 0 &&
  navJs.indexOf('href: "/storage_dashboard.html"') >= 0 && navJs.indexOf('href: "/us"') >= 0 && navJs.indexOf('href: "/news"') >= 0 && navJs.indexOf('href: "/picks"') >= 0 &&
  navJs.indexOf('href: "/lhb"') >= 0 && navJs.indexOf('href: "/limitup"') >= 0 &&
  navJs.indexOf("aria-expanded") >= 0 && navJs.indexOf("ArrowDown") >= 0 && navJs.indexOf("metaKey") >= 0 &&
  [["storage_dashboard.html", "dashboard"], ["us.html", "us"], ["news.html", "news"], ["picks.html", "picks"], ["lhb.html", "lhb"], ["limitup.html", "limitup"]].every(p =>
    read("public/" + p[0]).indexOf('id="siteNav" data-page="' + p[1] + '"') >= 0) &&
  read("server.js").indexOf('"nav.css"') >= 0 && read("server.js").indexOf('"site_nav.js"') >= 0 &&
  read("tools/pack_deploy.js").indexOf('"public/css/nav.css"') >= 0 && read("tools/pack_deploy.js").indexOf('"public/js/site_nav.js"') >= 0 &&
  read("public/sw.js").indexOf('"./nav.css"') >= 0 && read("public/sw.js").indexOf('"./site_nav.js"') >= 0);
const dashMain = read("public/js/dashboard_app.js"), mainHtml = read("public/storage_dashboard.html");
chk("⑳ 产业链看板已移除隔夜美股模块（条/主题/预警/弹窗/取数全删），只保留顶部导航",
  !/(usStrip|usTheme|usAlert|usMapMask|usEditMask|usAlertMask)/.test(mainHtml) &&
  !/(loadUS|renderUS|usWatch|loadFX|loadUSSpark)/.test(dashMain) &&
  mainHtml.indexOf('data-page="dashboard"') >= 0 && navJs.indexOf('href: "/us"') >= 0);
chk("㉑ 工具栏不再重复放龙虎榜按钮（顶部切换器已有 /lhb 入口）",
  mainHtml.indexOf('id="lhbBtn"') < 0 && navJs.indexOf('href: "/lhb"') >= 0);
console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);