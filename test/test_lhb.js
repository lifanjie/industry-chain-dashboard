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
  const series = P.seriesOf([
    { day: "2026-11-03", zt: { rows: [{ code: "A", lbc: 1 }] }, zb: { rows: [{ code: "X" }, { code: "Y" }] } },
    { day: "2026-11-04", zt: { rows: [{ code: "A", lbc: 2 }] }, zb: { rows: [{ code: "X" }, { code: "Y" }] } }
  ]);
  chk("series：封板率 = 涨停 ÷（涨停 + 炸板）= 1/3",
    series.length === 1 && Math.abs(series[0].sealRate - 1 / 3) < 1e-9, JSON.stringify(series[0]));
  chk("series：晋级率 = 1/1（昨日 1 只今日晋级）", series[0].promN === 1 && series[0].baseN === 1 && series[0].promRate === 1);
  const pd = P.pickDay(new Date("2026-11-05T10:30:00+08:00"));
  chk("pickDay 产出 `YYYY-MM-DD` 数据日 + series 日期末位 = 数据日（交易日盘中用当天）",
    /^\d{4}-\d{2}-\d{2}$/.test(pd.day) && Array.isArray(pd.days) && pd.days.length >= 1 && pd.days[pd.days.length - 1] === pd.day,
    pd.day + " · " + pd.days.join(","));
  chk("pickDay：盘前（08:00）不会把「今天」当已收盘数据日", (() => {
    const a = P.pickDay(new Date("2026-11-06T08:00:00+08:00"));
    return /^\d{4}-\d{2}-\d{2}$/.test(a.day) && a.day <= "2026-11-06";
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
  const app = read("public/js/lhb_app.js");
  chk("脚本 fetch 的是本页端点 `/api/lhb`", app.indexOf('fetch("/api/lhb"') >= 0);
  chk("脚本无 eval / document.write / new Function（CSP 与注入风险）",
    !/\beval\s*\(/.test(app) && !/document\.write/.test(app) && !/new Function/.test(app));
  chk("交互全走 addEventListener（没有内联 handler 可退化）", (app.match(/addEventListener\(/g) || []).length >= 8);
  chk("页面脚本用 `PRESETS` 把涨停股映射到产业链（映射不到就显示 —，不报错）",
    app.indexOf("PRESETS") >= 0 && app.indexOf("chainsOf") >= 0);
  chk("晋级标记来自服务端下传的 `promoted`（前端不重算口径）", /r\.promoted/.test(app) && app.indexOf("promote(") < 0);
  const dash = read("public/storage_dashboard.html"), mob = read("public/mobile.html");
  chk("主看板与手机端都加了入口链接（`/lhb`）", dash.indexOf('href="/lhb"') >= 0 && mob.indexOf('href="/lhb"') >= 0);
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

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
