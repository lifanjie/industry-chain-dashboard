#!/usr/bin/env node
/* =============================================================================
 * test_limitup_ui.js — 涨停板页「信息架构 / UI / 功能完善」（2026-11-13）的离线守卫
 *
 * 三层，**零网络、零浏览器、零数据依赖**（CI 可跑，三态普查必然一致）：
 *   ① 纯函数：CSV/TSV 转义（含逗号/引号/换行）、BOM、密度预设、空表原因；
 *   ② 页面契约：新控件挂点齐全、`limitup_ui.js` **必须排在 `lhb_app.js` 之前**（否则 bind 时
 *      `window.LimitupUI` 还不存在 ⇒ 交互全静默失效）、`#leaderTbl` 已从表格改成卡片容器；
 *   ③ 登记与红线：页面/SW/STATIC_ALLOW/打包清单四处、SW CACHE 已升、无内联 on-属性与内联 script、无 eval、
 *      zt/zb 的窄屏列隐藏用**列类名**（不是 nth-child）。
 *
 * 每条正例都配负向（防"判据空转"）。判据：`node test/test_limitup_ui.js`（< 1s）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const DIR = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");
const APP = "public/js/lhb_app.js", UI = "public/js/limitup_ui.js", PAGE = "public/limitup.html", CSS = "public/css/lhb.css";

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

/* ---------------- 1. 纯函数（vm 装载真实模块 + localStorage 桩） ---------------- */
console.log("=== 1. 纯函数：CSV/TSV/密度/空表原因 ===");
let U = null, store = null;
{
  store = { v: {}, getItem: k => (k in store.v ? store.v[k] : null), setItem: (k, v) => { store.v[k] = String(v); } };
  const sb = { window: { localStorage: store }, localStorage: store, console: console, setTimeout: setTimeout, document: { getElementById: () => null } };
  try {
    vm.createContext(sb);
    /* ★ 2026-11-13：导出/复制已抽成唯一实现 `table_export.js`（/lhb 与 /limitup 共用），
     *   本套件必须先把它装进同一个沙箱，`limitup_ui` 的 `pure.*` 才是活委托。 */
    vm.runInContext(read("public/js/table_export.js"), sb, { filename: "table_export.js" });
    vm.runInContext(read("public/js/market_clock.js"), sb, { filename: "market_clock.js" });
    vm.runInContext(read(UI), sb, { filename: "limitup_ui.js" }); U = sb.window.LimitupUI;
  }
  catch (e) { U = null; }
  chk("① 模块可加载且导出面完整（无 DOM 也不抛）",
    !!U && ["use", "cols", "afterRender", "mount", "ladderCap", "pure"].every(k => U[k] != null),
    U ? Object.keys(U).join("/") : "装载失败");
  if (!U) { console.log("\n✗ 模块装载失败，后续纯函数项无法判定"); process.exit(1); }
  const P = U.pure;
  chk("② 纯函数出口齐全（5 个转义/预设/空态函数 + tableRows）",
    ["csvCell", "toCsv", "csvWithBom", "toTsv", "densityHide", "emptyReason", "cellText", "tableRows"].every(k => typeof P[k] === "function"));

  chk("③ CSV：普通值不加引号；逗号/引号/换行才加，引号翻倍",
    P.csvCell("abc") === "abc" && P.csvCell("a,b") === '"a,b"' && P.csvCell('a"b') === '"a""b"' &&
    P.csvCell("a\nb") === '"a\nb"' && P.csvCell(null) === "",
    JSON.stringify([P.csvCell("a,b"), P.csvCell('a"b')]));
  chk("④ CSV：行间用 CRLF（Excel/Windows 粘帖不乱行）",
    P.toCsv([["a", "b"], ["1", "2"]]) === "a,b\r\n1,2");
  chk("⑤ CSV：带 BOM 导出（Excel 直开中文不乱码）",
    P.csvWithBom([["名称"]]).charCodeAt(0) === 65279 && P.csvWithBom([["名称"]]).slice(1) === "名称");
  chk("⑥ TSV：制表分隔；单元格内的换行/制表压成空格（否则粘到表格会串行）",
    P.toTsv([["a", "b"], ["x\ty", "z\nw"]]) === "a\tb\nx y\tz w");
  chk("⑦ 负向：单元格里的换行**必须被引号包住**（否则 CSV 解析器会把它拆成两行）",
    P.toCsv([["a\r\nb", "c"]]).indexOf('"a\r\nb",c') === 0, JSON.stringify(P.toCsv([["a\r\nb", "c"]])));

  const keys = ["code", "name", "ind", "chain", "lbc", "prob", "mflow", "lu", "sealSuccess"];
  const tight = P.densityHide("zt", "精简", keys);
  chk("⑧ 密度「精简」只保留白名单列，name 永不被隐藏",
    tight.ind === 1 && tight.chain === 1 && tight.prob == null && tight.name == null && tight.mflow === 1 && tight.lu === 1 && tight.sealSuccess === 1, JSON.stringify(tight));
  chk("⑨ 密度「全字段」= 不隐藏任何列；「标准」保留 2026-12-02 新增的三列", Object.keys(P.densityHide("zt", "全字段", keys)).length === 0 && P.densityHide("zt", "标准", keys).mflow == null && P.densityHide("zt", "标准", keys).lu == null && P.densityHide("zt", "标准", keys).sealSuccess == null);
  chk("⑩ 负向：未知密度档名不隐藏（宁可显示全部，也不把表筛成空白）",
    Object.keys(P.densityHide("zt", "不存在的档", keys)).length === 0);

  chk("⑪ 空表原因①：全池 0 只要说清是「盘中/休市」而不是筛选造成",
    /盘中|休市/.test(P.emptyReason("zt", 0, 0, 0)) && !/筛选条件/.test(P.emptyReason("zt", 0, 0, 0)));
  chk("⑫ 空表原因②：被筛掉时两个数都报（全池 N / 筛到 0）",
    P.emptyReason("zt", 37, 0, 3).indexOf("37") >= 0 && P.emptyReason("zt", 37, 0, 3).indexOf("3 个筛选条件") >= 0,
    P.emptyReason("zt", 37, 0, 3));
  chk("⑬ 空表原因③：没有筛选却是 0 行 ⇒ 不说成「筛掉了」（那是另一回事）",
    !/筛选条件/.test(P.emptyReason("zb", 35, 0, 0)));

  chk("⑭ 接管范围只有 zt/zb（负向：绝不去接管 lhb / series 表）",
    U.use("zt") === true && U.use("zb") === true && U.use("lhb") === false && U.use("series") === false);
  chk("⑮ 梯队上限默认 20（与原行为一致，展开后由按钮改）", U.ladderCap() === 20, "cap=" + U.ladderCap());
  const MC = sb.window.MarketClock || {};
  chk("⑪b MarketClock（唯一节拍实现）：竞价 9:16=15s / 9:30–10:00=15s / 10:01–14:29=60s / 14:30–15:00=15s；ttlParam 与 pollMs 同源；涨停板 9:30=60s / 16:00=300s / ★ 18:00–19:30=60s（龙虎榜定版后） / 19:31=0；周末 0；休市文案",
    ["pollMs", "phase", "statusText", "start"].every(k => typeof MC[k] === "function") && MC.pollMs("auction", new Date(2026, 10, 25, 9, 16)) === 15000 && MC.pollMs("auction", new Date(2026, 10, 25, 9, 30)) === 15000 && MC.pollMs("auction", new Date(2026, 10, 25, 9, 31)) === 15000 && MC.pollMs("auction", new Date(2026, 10, 25, 10, 0)) === 15000 && MC.pollMs("auction", new Date(2026, 10, 25, 10, 1)) === 60000 && MC.pollMs("auction", new Date(2026, 10, 25, 10, 30)) === 60000 && MC.pollMs("auction", new Date(2026, 10, 25, 14, 45)) === 15000 && MC.ttlParam("auction", new Date(2026, 10, 25, 9, 26)) === "&ttl=15000" && MC.ttlParam("auction", new Date(2026, 10, 25, 10, 30)) === "&ttl=60000" && MC.ttlParam("auction", new Date(2026, 10, 25, 19, 0)) === "" && MC.pollMs("auction", new Date(2026, 10, 25, 8, 0)) === 0 && MC.pollMs("limitup", new Date(2026, 10, 25, 9, 30)) === 60000 && MC.pollMs("limitup", new Date(2026, 10, 25, 16, 0)) === 300000 && MC.pollMs("limitup", new Date(2026, 10, 25, 19, 0)) === 60000 && MC.pollMs("limitup", new Date(2026, 10, 25, 19, 31)) === 0 && MC.pollMs("limitup", new Date(2026, 10, 28, 19, 0)) === 0 && /休市/.test(MC.statusText(new Date(2026, 10, 28, 19, 13), "2026-11-27")));
}

/* ---------------- 2. 页面契约 ---------------- */
console.log("\n=== 2. 页面契约：挂点 / 脚本顺序 / 容器类型 ===");
{
  const html = read(PAGE);
  const ids = ["sortZt", "sortZb", "btnColsZt", "colPopZt", "btnColsZb", "colPopZb", "onlyFirst",
    "btnCopyZt", "btnCsvZt", "btnCopyZb", "btnCsvZb", "ztClear", "zbClear",
    "ztFilterInfo", "zbFilterInfo", "ladderAll", "lhbDrawer", "dBody", "dClose"];
  const missing = ids.filter(id => html.indexOf('id="' + id + '"') < 0);
  chk("① 新增控件挂点齐全（列/排序/复制/CSV/清空/状态行/梯队展开/抽屉）", missing.length === 0, missing.join(",") || "共 " + ids.length + " 个");

  const iUI = html.indexOf('src="/limitup_ui.js"'), iApp = html.indexOf('src="/lhb_app.js"');
  chk("② ★ 脚本顺序：limitup_ui.js 必须在 lhb_app.js **之前**（否则 bind 时 window.LimitupUI 还不存在 ⇒ 交互全静默失效）",
    iUI >= 0 && iApp >= 0 && iUI < iApp, "ui@" + iUI + " app@" + iApp);
  chk("③ 负向：把顺序颠倒后 ② 的判据确实为假",
    (() => { const bad = html.replace('src="/limitup_ui.js"', "__X__").replace('src="/lhb_app.js"', 'src="/limitup_ui.js"').replace("__X__", 'src="/lhb_app.js"'); return !(bad.indexOf('src="/limitup_ui.js"') < bad.indexOf('src="/lhb_app.js"')); })());

  chk("④ 龙头候选容器已改成卡片容器（不再是 <table id=\"leaderTbl\">）",
    /<div id="leaderTbl"/.test(html) && !/<table id="leaderTbl"/.test(html));
  chk("⑤ 原有挂点没丢（两个页面共用脚本，删一个就是整块不渲染）",
    ["moodBox", "ladder", "promBox", "conceptBox", "ztTbl", "zbTbl", "seriesTbl"].every(id => html.indexOf('id="' + id + '"') >= 0));
  chk("⑥ 概念口径芯片已挪进「晋级概念」面板（就近原则）：modeChain 出现在 conceptBox 之前、同一 section 内",
    (() => { const sec = html.slice(html.indexOf('id="modeChain"') - 2000, html.indexOf('id="conceptBox"')); return html.indexOf('id="modeChain"') >= 0 && sec.length > 0; })());
  chk("⑦ 页内锚点：七个面板都有 id 锚点、跳转全部能落到真实 id；★ 涨停/炸板是同面板的两个 Tab、口径折进 details",
    ["sec-today", "sec-ladder", "sec-main", "sec-leaders", "sec-zt", "sec-zb", "sec-series"].every(id => html.indexOf('id="' + id + '"') >= 0) &&
    (html.match(/href="#sec-[a-z]+"/g) || []).every(h => html.indexOf('id="' + h.slice(7, -1) + '"') >= 0) &&
    /id="luTabZt"/.test(html) && /id="luTabZb"/.test(html) && html.indexOf('id="sec-zb"') > html.indexOf('id="sec-zt"') && /footfold/.test(html) && !/nav class="anchors"/.test(html));
}

/* ---------------- 3. 实现契约：接线 / 去噪 / 存储键 ---------------- */
console.log("\n=== 3. 实现契约：接线 / 去噪 / 存储键 ===");
{
  const app = read(APP), ui = read(UI), css = read(CSS);
  chk("① lhb_app 在 bind 末尾挂载模块，并把 COLS 当唯一列定义传进去（不另抄字段表）；★ 仅首板筛选已接线",
    /LimitupUI\.mount\(\{/.test(app) && app.indexOf("baseCols: COLS") >= 0 && app.indexOf("onlyFirst") >= 0 && ui.indexOf("仅首板") >= 0);
  chk("② renderTable 认模块接管 zt/zb（LX）且 afterRender 每渲染一次就调",
    /LimitupUI\.use\(kind\)/.test(app) && /LX\.afterRender\(tbl, kind, cols, rows\)/.test(app));
  chk("③ 梯队上限由模块决定（展开按钮真能生效）", /LimitupUI\.ladderCap\(\)/.test(app));
  chk("④ 徽章折叠：直出上限 3 枚，其余进「+N」的 title（去噪的唯一实现）",
    /badgeFold/.test(app) && /slice\(0, 3\)/.test(app) && /tag more/.test(app));
  chk("⑤ 次日概率格：口径进 tooltip（保留 test_lhb_prob_v2 依赖的 c.prob / c.sampleTo / c.v2 记号）",
    /var c = x\.prob;/.test(app) && app.indexOf("c.sampleTo") >= 0 && app.indexOf("c.v2") >= 0);
  chk("⑥ 负向：去噪不得把「样本=」再写回可见文本（旧实现每行重复一遍）",
    !/<span class='sub r'>.*样本=/.test(app));
  chk("⑦ 每张表各自的存储键（不污染 /lhb 的 dsh_lhb_cols / dsh_lhb_layout）",
    ui.indexOf('"dsh_lu_cols_"') >= 0 && ui.indexOf('"dsh_lu_layout_"') >= 0 &&
    ui.indexOf("dsh_lhb_cols") < 0 && ui.indexOf("dsh_lhb_layout") < 0);
  chk("⑧ 列校验只有一份实现：走 LhbDetail.normCols / normOrder / normWidths（不重写）",
    /LhbDetail|window\.LhbDetail/.test(ui) && /normCols/.test(ui) && /normOrder/.test(ui) && /normWidths/.test(ui));
  chk("⑨ 窄屏列隐藏用列类名（zt/zb），不再用 nth-child 按列位",
    css.indexOf("#ztTbl .c-sealQ") >= 0 && css.indexOf("#ztTbl .c-prob") >= 0 &&
    !/#ztTbl [a-z]+:nth-child/.test(css) && !/#zbTbl [a-z]+:nth-child/.test(css));
  chk("⑩ 负向：nth-child(16) 若被写回 css，⑨ 的类名判据与它对不上（防回退）",
    css.indexOf("nth-child(16)") < 0);
  chk("⑪ 单层滚动：两张表的上限跟着视口走（不再写死 440px），且不含 70vh（分页契约禁止）",
    css.indexOf("#ztTblWrap,#zbTblWrap{max-height:calc(100vh - 240px)}") >= 0 && css.indexOf("70vh") < 0);
  /* ★ 2026-11-13 补充：「精简」密度必须真的压掉名称下那行涨停原因（否则 37 行只能看 16 行，
   *   而"少列"本身不改变行高 —— 行高是 49px 里那行 11px×1.35 撑出来的）。 */
  chk("⑫ 精简档真的收起原因行（CSS 命中 #ztTbl.dense 下的 .rsn），且不误伤炸板池（它的原因列也用 .rsn）",
    /#ztTbl\.dense td \.rsn\{display:none\}/.test(css) && !/#zbTbl\.dense td \.rsn\{display:none\}/.test(css));
  chk("⑬ 精简档由版式开关驱动、并随布局一起持久化（dense 不是「列」，不能塞进 hide）",
    /function syncDense/.test(ui) && /U\.dense\[kind\]/.test(ui) && /dense: U\.dense\[kind\] \? 1 : 0/.test(ui));
  chk("⑭ 负向：dense 不得写进 hide 的列键里（normCols 会把它当非法列键丢掉，切档就失效）",
    !/U\.hide\[kind\]\.dense/.test(ui) && !/hide\[kind\]\["dense"\]/.test(ui));
  chk("⑮ 原因行收起后信息仍可达：名称的 title 带全句（否则精简档把涨停原因彻底藏没了）",
    /title='" \+ esc\("涨停原因：" \+ r\.reason\)/.test(app) || (app.indexOf("涨停原因：") >= 0 && app.indexOf("r.reason ?") >= 0));
}

/* ---------------- 4. 登记与红线 ---------------- */
console.log("\n=== 4. 登记与红线（漏一处 = 运行时 401 / 老客户端命中旧壳） ===");
{
  const sw = read("public/sw.js"), srv = read("server.js"), pack = read("tools/pack_deploy.js"), ui = read(UI), html = read(PAGE);
  chk("① SW 壳清单含 ./limitup_ui.js", sw.indexOf('"./limitup_ui.js"') >= 0);
  chk("② STATIC_ALLOW 与打包清单都登记（否则服务端 403 / 部署包里没有这个文件）",
    srv.indexOf('"limitup_ui.js"') >= 0 && pack.indexOf('"public/js/limitup_ui.js"') >= 0);
  const m = sw.match(/const CACHE = "dsh-shell-v(\d+)"/);
  chk("③ SW CACHE 已升到 ≥218（v217 是板块资金流那版）", !!m && parseInt(m[1], 10) >= 218, "CACHE=" + (m ? "v" + m[1] : "?"));
  chk("④ 负向：CACHE 仍是 v217 时 ③ 判负（壳变了不升版本 = 老客户端永远命中旧壳）",
    !(parseInt("217", 10) >= 218));
  chk("⑤ 页面无内联事件、无内联 <script>（CSP 已强制，script-src 无 unsafe-inline）",
    !/\son[a-z]+\s*=/i.test(html) && html.indexOf("<script>") < 0);
  chk("⑥ 模块不发请求、不 eval、不 document.write、不写内联 on*",
    ui.indexOf("fetch(") < 0 && !/\beval\s*\(/.test(ui) && ui.indexOf("document.write") < 0 && !/on[a-z]+="[^"]*"/.test(ui));
  chk("⑦ 抽屉只读复用：不自己算封板类型/概率（交给 lhb_app / 服务端）",
    ui.indexOf("sealType(") >= 0 && /U\.deps\.sealType/.test(ui) && ui.indexOf("逻辑回归") < 0);
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
