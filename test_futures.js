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
const DIR = __dirname;
const args = process.argv.slice(2);
const PORT = parseInt((args.find(a => /^\d+$/.test(a))) || "0", 10);
const WITH_SERVER = args.includes("--server") || args.includes("--browser");
const WITH_BROWSER = args.includes("--browser");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");
const sleep = ms => new Promise(r => setTimeout(r, ms));

const FC = require("./futures_core.js");
const globals = (file, names) => {
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DIR, file), "utf8") +
    "\n;this.__R={" + names.map(n => n + ":(typeof " + n + "!==\"undefined\"?" + n + ":undefined)").join(",") + "};", sb);
  return sb.__R;
};
const { FUT_GROUPS, FUT_DEFAULT, FUT_MAP } = globals("futures_data.js", ["FUT_GROUPS", "FUT_DEFAULT", "FUT_MAP"]);
const { PRESETS } = globals("presets.js", ["PRESETS"]);
const html = fs.readFileSync(path.join(DIR, "storage_dashboard.html"), "utf8");
const mob = fs.readFileSync(path.join(DIR, "mobile.html"), "utf8");

/* ---------- 固定样本：三套布局各造一条 ---------- */
function nfCommodity(o) {                      // nf_ 商品版：44 字段，[0] 是名称
  const f = new Array(44).fill("0.000");
  f[0] = o.name; f[1] = o.time || "230000"; f[2] = o.open; f[3] = o.high; f[4] = o.low;
  f[6] = o.price; f[7] = o.prev; f[13] = o.hold || "100"; f[14] = o.vol || "200";
  f[15] = o.ex || "沪"; f[16] = o.prod || o.name; f[17] = o.date || "2026-09-15";
  return f.join(",");
}
function nfCffex(o) {                          // nf_ 中金所版：50 字段，[0] 是数字（这是判别依据）
  const f = new Array(50).fill("0.000");
  f[0] = "4383.000"; f[1] = "4405.000"; f[2] = "4347.800"; f[3] = "4355.800";
  f[6] = "134671.000"; f[7] = "4355.800"; f[16] = o && o.price || "4356.200";
  f[36] = "2026-09-15"; f[37] = "15:00:00"; f[48] = "4376.870"; f[49] = "沪深300指数期货连续";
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
  const raw = nfCommodity({ name: "螺纹钢连续", price: "3121.000", prev: "3122.000", open: "3113.000", high: "3136.000", low: "3111.000", hold: "1582227.000", vol: "401646", prod: "螺纹钢" });
  const r = FC.parse('var hq_str_nf_RB0="' + raw + '";')[0];
  chk("最新价取 [6]（不是 [0]，[0] 是名称）", r && r.price === 3121, r && "price=" + r.price);
  chk("昨收取 [7]、今开 [2]、高 [3]、低 [4]", r.prev === 3122 && r.open === 3113 && r.high === 3136 && r.low === 3111);
  chk("涨跌幅 -0.03%（若按错布局会得到巨大值）", Math.abs(r.pct + 0.032) < 0.01, "pct=" + r.pct.toFixed(3));
  chk("持仓 [13] / 成交 [14] / 交易所 [15] / 品种 [16]", r.hold === 1582227 && r.vol === 401646 && r.exchange === "沪" && r.name === "螺纹钢");
  chk("时间 230000 → 23:00", r.time === "23:00", r.time);
  chk("日期取 [17]", r.date === "2026-09-15");
  chk("无 suspect 标记", !r.suspect);
})();

section("3. 解析：中金所 nf_（50 字段）必须被拒绝，而不是算错");
(() => {
  const r = FC.parse('var hq_str_nf_IF0="' + nfCffex() + '";')[0];
  chk("标记为 unsupported 而非返回价格", r && r.unsupported && r.price === undefined, r && r.unsupported);
  chk("usable() 不把它算作可用", FC.usable([r]).length === 0);
  /* 反例：若按商品布局解析，这条会得到 pct≈+2991% —— 锁死这个回归 */
  const wrong = FC.parseOne("nf_X0", nfCffex().replace(/^4383\.000/, "4383.000"));
  chk("即便强行走商品分支也已被 [0] 数字判别拦住", wrong.unsupported !== undefined);
})();

section("4. 解析：兜底与边界");
(() => {
  chk("可疑涨跌幅会被标记（|pct|>30 加 suspect）", (() => {
    const raw = nfCommodity({ name: "X连续", price: "9999.000", prev: "100.000", open: "1", high: "1", low: "1" });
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
  chk("中金所品种未被收录进默认清单", !FUT_DEFAULT.some(x => /^nf_(IF|IC|IM|IH|T|TF|TS|TL)0$/.test(x.c)));
})();

section("6. 五处登记一致性（漏登记会让静态检查静默失效）");
(() => {
  const FILES = ["futures_core.js", "futures_data.js", "futures_view.js"];
  const sw = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const tst = fs.readFileSync(path.join(DIR, "test_dashboard.js"), "utf8");
  const pack = fs.readFileSync(path.join(DIR, "pack_deploy.js"), "utf8");
  FILES.forEach(f => {
    chk("桌面 HTML 引用 " + f, html.indexOf('<script src="' + f + '"></script>') >= 0);
    chk("移动 HTML 引用 " + f, mob.indexOf('<script src="' + f + '"></script>') >= 0);
    chk("sw.js SHELL 登记 " + f, sw.indexOf('"./' + f + '"') >= 0);
    chk("server.js STATIC_ALLOW 登记 " + f, srv.indexOf('"' + f + '"') >= 0);
    chk("pack_deploy 打包清单含 " + f, pack.indexOf('"' + f + '"') >= 0);
  });
  chk("test_dashboard FRONTEND_JS 含 futures_view.js", tst.indexOf('"futures_view.js"') >= 0);
  chk("test_dashboard 的四处自检正则已覆盖 futures_view",
    /futures_view/.test((tst.match(/const split=tags\.filter\(f=>\/\^\(([^)]+)\)/) || [])[1] || ""));
  chk("sw.js 缓存版本已提升（壳文件变了必须 bump）", /dsh-shell-v(1[7-9]|[2-9][0-9])/.test(sw));
  chk("桌面 HTML 有容器 #futStrip 与 #futTheme", /id="futStrip"/.test(html) && /id="futTheme"/.test(html));
  chk("移动 HTML 有容器与期货 tab", /id="futStrip"/.test(mob) && /id="tabFUT"/.test(mob) && /switchTab\('FUT'\)|switchTab\("FUT"\)/.test(mob));
  chk("server.js 注册了 /api/futures 路由", srv.indexOf('"/api/futures"') >= 0);
  chk("/api/futures 在 GET-only 方法白名单里", /api\/fx" \|\| p === "\/api\/futures"/.test(srv));
  chk("代理做了代码白名单校验（不是任意 URL 跳板）", /FuturesCore\.codeOk/.test(srv));
})();

section("7. 期货告警规则（alerts_core.evalFutures）");
{
  const AC = require("./alerts_core.js");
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
  const AC = require("./alerts_core.js");
  const AS = require("./alerts_server.js");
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
  const src = fs.readFileSync(path.join(DIR, "alerts_server.js"), "utf8");
  chk("期货条目在 stockPicked 之后拼接（不受 ALERT_MIN_LEVEL 过滤）",
    /const picked = stockPicked\.concat\(futItems\)/.test(src));
  chk("期货有独立节拍 refreshFutures（快照钩子只覆盖A股时段，夜里靠它）",
    /async function refreshFutures/.test(src) && /function startFuturesAlerts/.test(fs.readFileSync(path.join(DIR, "server.js"), "utf8")));
  chk("阈值取自 alerts_core 这唯一规则源（不另写一份）",
    /AAlerts\.FUT_DEFAULT/.test(src) && /AAlerts\.evalFutures/.test(src));
  chk("若禁用则明确关闭（ALERT_FUT=0 / ALERT_FUT_MIN=0）",
    /ALERT_FUT === "0"/.test(src) && /ALERT_FUT_MIN === "0"/.test(fs.readFileSync(path.join(DIR, "server.js"), "utf8")));

  /* 阈值编辑界面（前端「⚙ 预警设置」） */
  const RT = fs.readFileSync(path.join(DIR, "render_table.js"), "utf8");
  chk("「⚙ 预警设置」弹窗里已挂上期货阈值区块", /\+[\s\S]{0,40}aaFutSectionHtml\(\)/.test(RT));
  chk("期货阈值写进**同一份** aacfg（从而走 /api/sync 同步到服务端）",
    /aaCfg\.fut/.test(RT) && /function aaFutSetPct/.test(RT) && /saveAACfg\(\)/.test(RT));
  /* 内联事件写在单引号字符串里，源码实际是 aaFutSet(\'def\' —— 前后各有一个转义反斜杠。
   * 与其拼脆弱的转义正则，不如先去掉反斜杠再匹配。 */
  const RTn = RT.replace(/\\/g, "");
  chk("四类编辑都在：逐品种阈值 / 默认值 / 方向 / 恢复出厂",
    /function aaFutSetPct/.test(RT) && /aaFutSet\('def'/.test(RTn) && /aaFutSet\('dir'/.test(RTn) && /function aaFutReset/.test(RT));
  chk("编辑项挂在正确的 DOM 事件上（onchange 而非 onclick）",
    /onchange="aaFutSet\('def'/.test(RTn) && /onchange="aaFutSet\('dir'/.test(RTn) && /onchange="aaFutSet\('on'/.test(RTn));
  chk("有效配置 = 出厂默认 ⊕ 用户覆盖（只存覆盖项）",
    /function aaFutDefault/.test(RT) && /Object\.assign\(\{\}, d\.pct, f\.pct/.test(RT) &&
    /delete aaCfg\.fut\.pct\[code\]/.test(RT));
  chk("改阈值后立即重渲染面板 ⚡（不必等服务端下一轮下发）",
    /if \(typeof futRender === "function"\) futRender\(\)/.test(RT) &&
    /typeof aaFut === "function"/.test(fs.readFileSync(path.join(DIR, "futures_view.js"), "utf8")));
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
    chk("中金所代码被明确列入 unsupported", j1 && (j1.unsupported || []).indexOf("nf_IF0") >= 0, j1 && JSON.stringify(j1.unsupported));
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
    const AS = require("./alerts_server.js");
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
    const MP = path.join(DIR, "memo.json");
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
        const beforeHot = await ev("futHotCount()");
        /* 不能假设"原油一定在命中"—— 外盘涨跌幅是**数据**不是代码，波动小的日子 beforeHot 就是 0，
         * 旧断言会在这种日子假失败。改成不变量：提高阈值绝不允许命中数**增加**；
         * 若原油原本确实命中，则必须严格减少。 */
        const hotCodes = await ev("(function(){var a=[];futWatch.forEach(function(w){var r=futQuote[w.c];var t=futThr(w.c);if(r&&!r.suspect&&r.pct!=null&&t!=null&&Math.abs(r.pct)>=t)a.push(w.c);});return a.join(',');})()");
        const lsPct = () => ev("(function(){try{var j=JSON.parse(localStorage.getItem('dsh_aacfg')||'{}');return JSON.stringify((j.fut&&j.fut.pct)||{});}catch(e){return 'ERR';}})()");
        await ev("aaFutSetPct('hf_CL', 8)"); await sleep(300);
        chk("改高阈值后 futThr 立即变为 8（本地优先，不等服务端下发）", await ev("futThr('hf_CL')") === 8, "futThr=" + await ev("futThr('hf_CL')"));
        const afterHot = await ev("futHotCount()");
        chk("改高阈值后 ⚡ 命中数不会增加（原油原本命中则必须减少）",
          afterHot <= beforeHot && (hotCodes.indexOf("hf_CL") < 0 || beforeHot === 0 || afterHot < beforeHot),
          "当前命中品种 [" + hotCodes + "] · " + beforeHot + " → " + afterHot);
        chk("写入同一份 dsh_aacfg（从而经 /api/sync 同步到服务端 memo.json）", /"hf_CL":\s*8/.test(await lsPct()), await lsPct());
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
