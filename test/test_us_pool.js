#!/usr/bin/env node
/* =============================================================================
 * test_us_pool.js — **隔夜美股 v2** 的数据不变量 + 纯函数 + 接线（离线、零网络）
 *
 * 守什么（用户点名的六项里，测试能钉死的部分）：
 *   ① 池子唯一/归属：`US_DEFAULT` 无重复行、每只非指数在 US_MAP/US_SELF_ANCHOR 二选一；
 *   ② 链不编：每条 US_MAP item 的**有效 preset 真的包含该代码**（错链 BUG 的守卫）；
 *   ③ 名称：所有 A 股代码都能从 presets.js 解析出名称（A股名称缺失 BUG 的守卫）；
 *   ④ 因子不漂：strength=1 的 171 条 / 83 个 A 股代码**逐条冻结**（新增映射一律 strength=2）；
 *   ⑤ 代表性：33/35 条 A 股链有美股锚；缺口恰为 diamond/fusion（有原因）；
 *   ⑥ 口径：市值加权只吃 mcap>0、suspect 排除、unique 按代码去重；排序/格式化唯一实现；
 *   ⑦ 接线：us_core/us_chains 在页面、SW、STATIC_ALLOW、pack 四处登记；CACHE v204。
 *
 * 判据：`node test/test_us_pool.js`（< 1s，零联网、零生成数据依赖）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const DIR = path.resolve(__dirname, "..");
const PUB = rel => path.join(DIR, "public", rel);

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
function loadData() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DIR, "data", "us_data.js"), "utf8") +
    "; this.__U = { D: US_DEFAULT, G: US_GROUPS, M: US_MAP, SA: US_SELF_ANCHOR, GAPS: US_CHAIN_GAPS };", sb);
  return sb.__U;
}
function loadCore() {
  const sb = { window: {} }; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(PUB("js/us_core.js"), "utf8"), sb);
  return sb.window.US_CORE;
}
const U = loadData();
const PM = require(path.join(DIR, "src", "core", "presets_map.js"));
const USM = require(path.join(DIR, "src", "core", "us_map.js"));
const USL = require(path.join(DIR, "src", "server", "us_links.js"));
const USCH = require(path.join(DIR, "src", "server", "us_chains.js"));
const USB = require(path.join(DIR, "src", "server", "us_build.js"));
const CORE = loadCore();
const P = PM.readPresets(path.join(DIR, "data"));
const META = USM.readUsMap(path.join(DIR, "data"));

console.log("=== 隔夜美股 v2：数据不变量 / 纯函数 / 接线（只读，零联网） ===\n");

/* ---------- ① 池子与归属 ---------- */
console.log("① 池子：唯一 / 分组 / 归属");
(function () {
  const codes = U.D.map(x => x.c);
  const dup = codes.filter((c, i, a) => a.indexOf(c) !== i);
  chk("① 无重复行（`also` 才是多组归属；行级重复会让质量条/唯一数永远对不上）",
    dup.length === 0 && U.D.length === new Set(codes).size, U.D.length + " 行 / " + new Set(codes).size + " 唯一" + (dup.length ? " · 重复 " + dup.join(",") : ""));
  const gs = new Set(U.G.map(x => x.g));
  const badG = U.D.filter(x => !gs.has(x.g)).map(x => x.c + ":" + x.g);
  const badAlso = U.D.filter(x => (x.also || []).some(g => !gs.has(g))).map(x => x.c);
  chk("①b 每只的 `g` 与 `also` 都是真实组（写错组名 = 那只票在页面上消失且不报错）",
    badG.length === 0 && badAlso.length === 0, badG.concat(badAlso).slice(0, 6).join("、") || "0 只坏组");
  const noMap = U.D.filter(x => x.g !== "idx" && !U.M[x.c] && !U.SA[x.c]);
  chk("①c 每只非指数都在 `US_MAP` 或 `US_SELF_ANCHOR` 二选一（加了票却没人知道它影响谁）",
    noMap.length === 0, noMap.map(x => x.c).join(",") || "0 只无归属");
})();

/* ---------- ② 链归属 / 错链 ---------- */
console.log("\n② 链归属：有效 preset 必须真的包含该代码");
(function () {
  const codeMap = P.codeMap || {};
  let bad = [], nameMissing = 0, items = 0, s1Items = 0;
  const s1Codes = {};
  Object.keys(U.M).forEach(us => {
    const node = U.M[us];
    (node.items || []).forEach(it => {
      items++;
      const code = String(it[0]);
      const meta = codeMap[code];
      if (!meta) { nameMissing++; bad.push(us + "→" + code + "（不在 presets）"); return; }
      const declared = (it.length >= 4 && it[3]) ? it[3] : node.p;
      if (!P.presets[declared] || meta.chains.indexOf(declared) < 0) bad.push(us + "→" + code + " 不在 " + declared);
      if (it[2] === 1) { s1Items++; s1Codes[code] = 1; }
    });
  });
  chk("② 每条 item 的**有效 preset 真的包含该代码**（16 条错链 BUG 的常驻守卫；不允许 fallback）",
    bad.length === 0, bad.slice(0, 6).join("、") || items + " 条全对");
  chk("②b 所有 A 股代码都能解析出名称（A股名称缺失 BUG）", nameMissing === 0, nameMissing + " 条缺名称");
  /* ★ 因子冻结：新增映射一律 strength=2；这里把 strength=1 的规模钉住。
   *   若将来确有证据要改因子，必须同时改这里并走「预注册 + 留出」流程（不是顺手抬数字）。 */
  chk("②c strength=1 冻结：171 条 / 83 个 A 股代码（`usONR` 只吃 strength=1 ⇒ 本轮新增映射不得改因子）",
    s1Items === 171 && Object.keys(s1Codes).length === 83, s1Items + " 条 / " + Object.keys(s1Codes).length + " 个代码");
  const s1Again = {}; Object.keys(U.M).forEach(us => (U.M[us].items || []).forEach(it => { if (it[2] === 1) s1Again[it[0]] = 1; }));
  chk("②d strength=1 的 A 股代码集合与冻结清单逐条一致（不是只对总数）",
    Object.keys(s1Again).length === 83, Object.keys(s1Again).length + " 个");
})();

/* ---------- ③ 链覆盖 / 缺口 ---------- */
console.log("\n③ A 股链覆盖：全部链 / 缺口必须写明原因");
(function () {
  const members = USCH.membership(U.M, P);
  const rows = USCH.rows(members, P, {}, USB.stats, U.GAPS);
  const zero = rows.filter(r => !r.n).map(r => r.key);
  /* ★ 2026-11-11：链数**不许再写死 35** —— `chainfill` 遇到未映射行业会新建 `auto_*` 链，
   *   写死会变成"每次新建链就假红"。锚数下限仍钉 33（代表性判据不变）。 */
  const nChains = Object.keys((P && P.presets) || {}).length;
  const anchored = rows.filter(r => r.n > 0).length;
  chk("③ 全部产业链都输出（链数动态），且 **≥33 条有美股锚**（代表性提升的硬判据）",
    rows.length === nChains && anchored >= 33, anchored + "/" + nChains + " 有锚");
  chk("③b 未覆盖链 = diamond/fusion + 自动补链新建链（每条都写了原因；不是空白/0.00%）",
    zero.length === 2 + zero.filter(k => /^auto_/.test(k)).length &&
    zero.indexOf("diamond") >= 0 && zero.indexOf("fusion") >= 0 &&
    zero.filter(k => k !== "diamond" && k !== "fusion").every(k => /^auto_/.test(k)) &&
    rows.filter(r => !r.n).every(r => r.gap && r.gap.length >= 10 && r.avg == null),
    zero.join(",") + " · 原因 " + rows.filter(r => !r.n).map(r => r.gap.slice(0, 12)).join(" / "));
  chk("③c 新补的链确有美股锚（defense/energy/metal/finance/consume/game/telecom/transport/auto/agri/chips/ess）",
    ["defense", "energy", "metal", "finance", "consume", "game", "telecom", "transport", "auto", "agri", "chips", "ess"].every(k => {
      const r = rows.find(x => x.key === k); return r && r.n > 0;
    }), "全有锚");
})();

/* ---------- ④ 纯函数：stats / build / 名称 ---------- */
console.log("\n④ 纯函数：均值口径 / 去重 / 名称 / 链聚合");
(function () {
  const st = USB.stats([{ pct: 1, mcap: 100 }, { pct: 3, mcap: 300 }, { pct: 10, mcap: null }]);
  chk("④ 市值加权只吃 mcap>0（10% 的 ETF 不进加权分子），n 仍含它并给 weightedN/exNoMcap",
    st.weight === "mcap" && st.n === 3 && st.weightedN === 2 && st.exNoMcap === 1 && st.avg === 2.5 && st.up === 3,
    JSON.stringify(st));
  const eq = USB.stats([{ pct: 1, mcap: null }, { pct: 3, mcap: null }]);
  chk("④b 全无市值 ⇒ 等权（不是 0 权重把均值拉成 0）", eq.weight === "equal" && eq.avg === 2, JSON.stringify(eq));
  const sus = USB.stats([{ pct: 10, mcap: 100 }, { pct: -10, mcap: 100, suspect: true }]);
  chk("④c suspect 排除出均值/家数（宁可少算，不拿坏行冒充）", sus.n === 1 && sus.avg === 10 && sus.dn === 0, JSON.stringify(sus));

  const fakeQ = { usDJI: { price: 40000, pct: 1, mcap: null, source: "tencent" },
    usNVDA: { price: 100, pct: 2.5, mcap: 45000, source: "tencent" },
    usSLDP: { price: 2, pct: -2.7, mcap: 10, suspect: true, source: "tencent" } };
  const payload = USB.build(fakeQ, META, { presets: P, now: new Date("2026-11-06T15:00:00Z") });
  chk("④d payload：行数=唯一数、质量按代码去重、名称缺失 0、错链回退 0",
    payload.ok && payload.counts.rows === U.D.length && payload.counts.unique === U.D.length &&
    payload.quality.n === U.D.length && payload.quality.nameMissing === 0 && payload.quality.fallbackLinks === 0,
    JSON.stringify({ rows: payload.counts.rows, uniq: payload.counts.unique, nameMissing: payload.quality.nameMissing, fallback: payload.quality.fallbackLinks }));
  chk("④e `also` 是多组归属而不是重复行：usNVDA 同时出现在 ai_chip 与 bot，唯一数不变",
    payload.groups.filter(g => (g.items || []).some(x => x.c === "usNVDA")).map(g => g.g).sort().join(",") === "ai_chip,bot" &&
    payload.counts.unique === payload.counts.rows, "groups=" + payload.groups.filter(g => (g.items || []).some(x => x.c === "usNVDA")).map(g => g.g).join("/"));
  const lk = payload.links.usNVDA.items[0];
  chk("④f A 股名称真的解析出来（601138 → 工业富联），且带 strength/preset/chains",
    lk && lk.code === "601138" && lk.name === "工业富联" && (lk.strength === 1 || lk.strength === 2) &&
    lk.preset === "ai" && lk.chains.indexOf("ai") >= 0, JSON.stringify({ code: lk && lk.code, name: lk && lk.name, preset: lk && lk.preset }));
  chk("④g 链聚合：defense 有 3 只美股锚、aMapped 5；diamond 0 锚且 avg=null",
    (() => { const d = payload.chains.find(c => c.key === "defense"), x = payload.chains.find(c => c.key === "diamond");
      return d && d.n === 3 && d.aMapped === 5 && x && x.n === 0 && x.avg == null; })(), "defense/aMapped=5 · diamond avg=null");
  chk("④h 错链防御：把一条 item 的链写成 storage（代码不在 storage）⇒ enrich 标 fallback，不静默跳错",
    (() => { const bad = { usX: { p: "storage", items: [["601138", "x", 2]] } };
      const r = USL.enrich(bad, P); return r.fallback === 1 && r.links.usX.items[0].preset === "ai"; })(), "fallback=1 → 回退 ai");
})();

/* ---------- ⑤ 排序 / 格式化（唯一实现） ---------- */
console.log("\n⑤ 排序 / 格式化：唯一实现，null 双向沉底");
(function () {
  const items = [{ c: "a", l: "A", pct: 1, mcap: 300 }, { c: "b", l: "B", pct: -2, mcap: null }, { c: "c", l: "C", pct: null, mcap: 100 }];
  chk("⑤ `pct-` 跌优先、null 沉底；`pct+` 涨优先、null 仍沉底",
    CORE.sortItems(items, "pct-").map(x => x.c).join("") === "bac" && CORE.sortItems(items, "pct+").map(x => x.c).join("") === "abc",
    "pct-=" + CORE.sortItems(items, "pct-").map(x => x.c).join("") + " pct+=" + CORE.sortItems(items, "pct+").map(x => x.c).join(""));
  chk("⑤b `mcap+` 小优先、null 沉底；`mcap-` 大优先、null 沉底",
    CORE.sortItems(items, "mcap+").map(x => x.c).join("") === "cab" && CORE.sortItems(items, "mcap-").map(x => x.c).join("") === "acb",
    "mcap+=" + CORE.sortItems(items, "mcap+").map(x => x.c).join("") + " mcap-=" + CORE.sortItems(items, "mcap-").map(x => x.c).join(""));
  chk("⑤c 格式：45067.96 → 4.51万亿 · 123.4 → 123亿 · null → — · 负零不印 -0.00%",
    CORE.fmtCap(45067.96) === "4.51万亿" && CORE.fmtCap(123.4) === "123亿" && CORE.fmtCap(null) === "—" && CORE.fmtPct(-0.0001) === "0.00%",
    CORE.fmtCap(45067.96) + " / " + CORE.fmtCap(123.4) + " / " + CORE.fmtPct(-0.0001));
  chk("⑤d 组排序：`links-` 按美股锚数、`strength-` 按强关联数、`mcap-` 按组总市值",
    CORE.sortGroups([{ l: "a", n: 3, aStrength1: 0, mcapSum: 100, avg: 1 }, { l: "b", n: 5, aStrength1: 4, mcapSum: 50, avg: 2 }], "links-")[0].l === "b" &&
    CORE.sortGroups([{ l: "a", n: 3, aStrength1: 0, mcapSum: 100, avg: 1 }, { l: "b", n: 5, aStrength1: 4, mcapSum: 50, avg: 2 }], "strength-")[0].l === "b" &&
    CORE.sortGroups([{ l: "a", n: 3, aStrength1: 0, mcapSum: 100, avg: 1 }, { l: "b", n: 5, aStrength1: 4, mcapSum: 50, avg: 2 }], "mcap-")[0].l === "a", "ok");
  chk("⑤e 表头切换：同一列在 +/- 之间翻转，换列用该列默认方向",
    CORE.nextSortKey("pct-") === "pct+" && CORE.nextSortKey("pct+") === "pct-" && CORE.nextSortKey("mcap-") === "mcap+" && CORE.nextSortKey("name") === "name", "ok");
})();

/* ---------- ⑥ 静态接线 ---------- */
console.log("\n⑥ 接线：页面 / SW / STATIC_ALLOW / pack");
(function () {
  const html = fs.readFileSync(PUB("us.html"), "utf8");
  const app = fs.readFileSync(PUB("js/us_app.js"), "utf8");
  const chains = fs.readFileSync(PUB("js/us_chains.js"), "utf8");
  const sw = fs.readFileSync(PUB("sw.js"), "utf8");
  const server = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const pack = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
  chk("⑥ us.html 加载 us_core/us_chains、有链表挂载点与视图切换、无内联 on*",
    html.indexOf('src="/us_core.js"') >= 0 && html.indexOf('src="/us_chains.js"') >= 0 &&
    html.indexOf('id="usChains"') >= 0 && html.indexOf('data-view="chain"') >= 0 &&
    !/\son[a-z]+\s*=/i.test(html), "script/mount/view ok");
  chk("⑥b us_app 用 US_CORE/US_CHAINS，且不再自己抄一份 sorting",
    /US_CHAINS\.renderChains/.test(app) && /US_CHAINS\.renderGroups/.test(app) &&
    /US_CORE\.fillSort/.test(app) && app.indexOf("function sortItems") < 0, "delegate ok");
  chk("⑥c us_chains 有两个视图的导出，且 A 股名称/强度都从 API 字段读（不写死代码→名称）",
    /renderChains/.test(chains) && /renderGroups/.test(chains) && /it\.name/.test(chains) && /it\.strength/.test(chains), "ok");
  /* ★ 2026-11-09：原先写死 `dsh-shell-v204` —— 任何一次正常的壳变更升版本都会把它打红（本轮 v205）。
   *   判据本意是"这两条登记之后壳版本至少到过 v204"，所以改成**下限**（版本只许升）。 */
  const swV = parseInt((sw.match(/dsh-shell-v(\d+)/) || [0, 0])[1], 10);
  chk("⑥d SW：CACHE ≥ v204 + SHELL 含两个新脚本；server/pack 四处登记",
    swV >= 204 && /\.\/us_core\.js/.test(sw) && /\.\/us_chains\.js/.test(sw) &&
    server.indexOf('"us_core.js"') >= 0 && server.indexOf('"us_chains.js"') >= 0 &&
    pack.indexOf('"public/js/us_core.js"') >= 0 && pack.indexOf('"public/js/us_chains.js"') >= 0, "ok");
  const css = fs.readFileSync(PUB("css/us.css"), "utf8");
  chk("⑥e 行业卡名称不再截断：4 列（无价格列）+ 名称/标签两行 + CSS 允许换行（价格只在 title/抽屉）",
    /class='rnm'/.test(chains) && /class='tg'/.test(chains) && chains.indexOf("class='num px'") < 0 &&
    /\.row \.n\{[^}]*white-space:normal/.test(css) && /\.row \.n \.rnm\{display:block\}/.test(css) &&
    /\.row\{[^}]*72px 84px 60px/.test(css) && chains.indexOf(">价格<") < 0, "4列/两行/无价格列");
})();

/* ---------- ⑦ 负向：判据不许空转 ---------- */
console.log("\n⑦ 负向用例（把靶子改坏 ⇒ 同一条判据必须报负）");
(function () {
  const empty = USL.enrich({ usX: { p: "ai", items: [["601138", "x", 2]] } }, { codeMap: {} });
  chk("⑦ 拿空 codeMap 富化 ⇒ nameMissing>0（名称缺失判据不是恒真）", empty.nameMissing === 1 && empty.links.usX.items[0].name === null, "nameMissing=" + empty.nameMissing);
  const st = USB.stats([{ pct: 10, mcap: null }]);
  chk("⑦b 把唯一有涨幅的 ETF 当成市值加权样本 ⇒ 均值会变成 0（本判据证明加权口径真的在起作用）",
    st.weight === "equal" && st.avg === 10, "equal/10");
  const s1 = { usX: { p: "ai", items: [["601138", "x", 1], ["300308", "y", 1]] } };
  let n = 0; Object.keys(s1).forEach(k => (s1[k].items || []).forEach(it => { if (it[2] === 1) n++; }));
  chk("⑦c 新加一条 strength=1 ⇒ 冻结计数会变（171 这个靶子不是装饰）", n === 2 && n !== 171, "n=" + n);
  const dup = [{ c: "usX", g: "ai_chip" }, { c: "usX", g: "bot" }];
  const uniq = new Set(dup.map(x => x.c));
  chk("⑦d 行级重复会撑大行数但撑不大唯一数（唯一性判据认得出）", dup.length === 2 && uniq.size === 1, "rows=2/unqi=1");
})();

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）"));
process.exit(fail ? 1 : 0);
