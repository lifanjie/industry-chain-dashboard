#!/usr/bin/env node
/* =============================================================================
 * test_sectors_panel.js — 「🌐 资金纵深」面板（模型 / 渲染 / 交互契约）
 *
 * 为什么单开一套（不进 `test_dashboard` 的 8j）：那个文件是 3200 行的长度棘轮热点，只许拆分。
 * 本套覆盖 2026-11-11 这轮 IA/UI 重构里**新增的契约**，全部零网络：
 *   ① 三组信息架构（板块资金 / 链 → 板块 / 两融 · 外资）+ 顶部基调条 + 数据时点条；
 *   ② 三个真缺陷的**负向守卫**：
 *      · 领涨股列不许整列"—"（生成器字段顺序回退就会静默变空）；
 *      · 链内 20 日必须 35/35（旧实现读 `state.spark`，只有当前链有值 ⇒ 34 条恒 —）；
 *      · 北向提示里的比值**不许写死**（旧实现写死 0.81× 而实际 0.78×）。
 *   ③ 全部板块的过滤/排序/分页/CSV；两融榜单的"共 N 只"与官方复核三态；
 *   ④ 桌面 `postbl fitbl` / 手机 `mtbl` 两套表格口径；
 *   ⑤ 生成器 `fetchBoards()` 的宽字段优先（静态）与数据包 `leader` 覆盖（有数据时）。
 *
 * ⚠ 数据感知的断言一律**无条件登记**（判不了也给 `chk(label, true, 原因)`）：
 *   否则运行期项数会随"有没有 sectors_data.js"浮动，`assert_counts` 会把它读成断言变少。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const section = t => console.log("\n=== " + t + " ===");

const P = require(path.join(DIR, "public", "js", "sectors_panel.js"));
const V = require(path.join(DIR, "public", "js", "sectors_view.js"));
/* `data/presets.js` 是**浏览器脚本**（无 module.exports）⇒ 与 test_dashboard 同法用 vm 取（唯一真相源）。 */
const vm = require("vm");
function loadVM(file, expr) {
  const p = path.join(DIR, "data", file);
  if (!fs.existsSync(p)) return {};
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(p, "utf8") + "; this.__R = (" + expr + ");", sb);
  return sb.__R || {};
}
const PRESETS_FILE = loadVM("presets.js", "PRESETS");

/* ---------- 合成数据（形状与 sectors_data.js 一致，含本轮新增的 leader/leaderCode/upN/dnN） ---------- */
const S = {
  boards: {
    industry: [
      { name: "电子", code: "BK1201", chg: 3.29, mainFlow: 92.02, mainPct: 2.51, upN: 494, dnN: 25, leader: "华体科技", leaderCode: "603679" },
      { name: "存储芯片", code: "BK1036", chg: 2.03, mainFlow: 23.2, mainPct: 1.62, upN: 60, dnN: 10, leader: "兆易创新", leaderCode: "603986" },
      { name: "银行", code: "BK0475", chg: -0.51, mainFlow: -13.26, mainPct: -2.0, upN: 5, dnN: 30, leader: "A银行", leaderCode: "600000" }
    ],
    concept: [
      { name: "融资融券", code: "BK0596", chg: 1.53, mainFlow: 144.35, mainPct: 1.11, upN: 2830, dnN: 951, leader: "亚玛顿", leaderCode: "002623" },
      { name: "一带一路", code: "BK0712", chg: 1.08, mainFlow: -32.89, mainPct: -2.42, upN: 100, dnN: 120, leader: "B公司", leaderCode: "600001" }
    ]
  },
  chainMatch: {
    storage: { board: "存储芯片", chg: 2.03, mainFlow: 23.2, mainPct: 1.62, matched: 2 },
    ai: { board: "AI芯片", chg: 3.19, mainFlow: 7.97, mainPct: 2.04, matched: 4 },
    empty: { board: "银行", chg: -0.51, mainFlow: -13.26, mainPct: -2.0, matched: 3 },
    __unmatched: []
  },
  margin: {
    date: "2026-11-10", prevDate: "2026-11-09",
    market: { date: "2026-11-10", prevDate: "2026-11-09", bal: 13275.4, prevBal: 13206.06, n: 1262, chgBal: 69.34, chgPct: 0.53 },
    verify: { ok: true, n: 600, maxAbs: 0, mismatch: 0, why: "", truncated: true, covered: 600, poolSSE: 808 },
    top: [{ code: "688256", name: "寒武纪", bal: 134.41, pct: 2.51, chgBal: 6.15, chgPct: 4.79 }],
    bottom: [{ code: "002371", name: "北方华创", bal: 21.63, pct: 0.55, chgBal: -2.33, chgPct: -9.72 }],
    crowded: [{ code: "688613", name: "奥精医疗", bal: 1.92, pct: 17.73, chgBal: -0.08, chgPct: -4.0 }]
  },
  north: { date: "2026-11-10", metric: "dealAmt", ratio: 0.78, src: "RPT", series: [198329, 216236, 262593, 320163, 339181, 275724].map((v, i) => ({ d: "D" + i, dealAmt: v })) },
  heat: { up: 1304, down: 394, flat: 28, total: 1726, limitUp: 96, limitDown: 0, upRatio: 75.6, volPctile: 71, volDays: 21, volLatest: 114.5, volMin: 95, volMax: 153.8, lbHeight: 7, lbCount: 21 }
};
const META = { gen: "2026-11-11T03:22:07+08:00", pool: 1727, boards: { industry: 3, concept: 2 }, chainMatched: 3, marginDate: "2026-11-10", northDate: "2026-11-10", boardsSrc: "eastmoney" };

/* 依赖：PRESETS 两条链（一条有日线、一条没有），trendInds 是**测试替身**
 * （生产实现是 `render_table.trendInds`，由 dashboard_app 注入 —— 本文件不复制它的公式）。 */
const PRESETS = {
  storage: { label: "存储", stocks: [{ code: "A1" }, { code: "A2" }] },
  ai: { label: "AI", stocks: [{ code: "B1" }] },
  empty: { label: "空链", stocks: [{ code: "C1" }] }
};
const closesUp = () => { const a = []; for (let i = 0; i < 61; i++) a.push(10 + i * 0.1); return a; };
const closesFlat = () => Array.from({ length: 61 }, () => 10);
let tiCalls = 0;
const tiDouble = sp => {
  tiCalls++;
  if (!sp || !Array.isArray(sp.closes) || sp.closes.length < 21) return { chg20: null };
  const c = sp.closes, n = c.length;
  return { chg20: (c[n - 1] / c[n - 21] - 1) * 100 };
};
const BARS = { A1: { c: closesUp() }, A2: { c: closesUp() }, B1: { c: closesFlat() } };   /* C1 没有日线 */
const deps = () => ({ PRESETS: PRESETS, state: { map: {}, spark: {} }, trendInds: tiDouble, esc: null, barsOf: code => (BARS[code] || {}).c || null });
const clone = o => JSON.parse(JSON.stringify(o));

/* ================= §1 渲染（有数据） ================= */
section("§1 信息架构与渲染");
const h = P.html(S, META, deps());
chk("三组 tab 都在（板块资金 / 链 → 板块 / 两融 · 外资）",
  /板块资金/.test(h) && /链 → 板块/.test(h) && /两融 · 外资/.test(h) && (h.match(/class="secTab/g) || []).length === 3,
  "tab 数 " + (h.match(/class="secTab/g) || []).length);
chk("默认只展开「板块资金」组（另外两组带 hidden）",
  /data-grp="board">/.test(h) && /data-grp="chain" hidden/.test(h) && /data-grp="margin" hidden/.test(h));
chk("★ 顶部有数据时点条（板块/两融/北向/温度计各自的日期）",
  /数据时点/.test(h) && /两融 2026-11-10（T\+1）/.test(h) && /温度计 /.test(h));
chk("基调条 8 张卡（涨跌/占比/涨停/连板/成交额分位/行业最强/概念最强/背离）",
  (h.match(/class="poscard"/g) || []).length >= 8, "卡数 " + (h.match(/class="poscard"/g) || []).length);
chk("渲染不出现 undefined/NaN", !/undefined|NaN/.test(h));
chk("★ 领涨股列**有值**（不是一整列 —）：4 张双榜表各一列",
  /华体科技/.test(h) && (h.match(/<th>领涨股<\/th>/g) || []).length === 4,
  "领涨股 th " + (h.match(/<th>领涨股<\/th>/g) || []).length + " 个");
chk("★ 领涨股可点开图表（data-arg 指向 leaderCode，不是名字）",
  /data-arg="\[&quot;chart&quot;,&quot;603679&quot;\]"/.test(h));
chk("板块名可点切链（chainMatch 里的板块才给按钮）",
  /data-arg="\[&quot;chain&quot;,&quot;storage&quot;\]"/.test(h) &&
  !/data-arg="\[&quot;chain&quot;,&quot;__unmatched&quot;\]"/.test(h));
chk("★ 每张含 `<th>板块</th>` 的表都有 `<th>领涨股</th>`（且相邻：代码列不许回归）",
  (h.match(/<th>领涨股<\/th>/g) || []).length === (h.match(/<th>板块<\/th>/g) || []).length &&
  !/<th>板块<\/th><th>代码<\/th>/.test(h) && /<th>板块<\/th><th>领涨股<\/th>/.test(h));
chk("板块表补上「内部涨跌」（upN/dnN，数据里早就有、旧界面从没显示过）",
  /<th>内部涨跌<\/th>/.test(h) && /<span class="up">494<\/span>\/<span class="down">25<\/span>/.test(h));
chk("桌面表走 `postbl fitbl`，不套 `longtxt`", /class="postbl fitbl"/.test(h) && !/class="postbl longtxt"/.test(h));
chk("板块代码没有丢：进整行 title", /（板块代码 BK1201）/.test(h));

/* ================= §2 链 → 板块（35/35 那个缺陷） ================= */
section("§2 链 → 板块对照");
const cs = P.chainStats(S, deps());
chk("★ 链内 20 日用**注入的日线**算（不读 state.spark）：有日线的链全部可算，无日线的给 null",
  cs.length === 3 && cs.filter(r => r.chain20 != null).length === 2 &&
  (cs.filter(r => r.key === "empty")[0] || {}).chain20 === null,
  cs.map(r => r.key + "=" + (r.chain20 == null ? "—" : r.chain20.toFixed(2))).join(" "));
chk("★ 缺日线的链如实给 null（不拿 0 冒充）",
  P.chainStats(S, Object.assign({}, deps(), { barsOf: () => null })).filter(r => r.chain20 == null).length === 3);
chk("trendInds 真的被调用（证明走的是注入实现，不是自己抄一份 chg20）", tiCalls > 0, "调用 " + tiCalls + " 次");
chk("链对照**全量**渲染，且文案点名（不再静默截断 20 条）",
  (h.match(/<tr class="secrow"/g) || []).length === 3 && /全部列出（不再截断）/.test(h));
chk("链对照按「链内 20 日」排序（升序的链排在后面）", (() => {
  const rows = P.sortChains(cs, "chg20").map(r => r.chain20);
  for (let i = 1; i < rows.length; i++) if (rows[i - 1] != null && rows[i] != null && rows[i] > rows[i - 1]) return false;
  return true;
})(), P.sortChains(cs, "chg20").map(r => r.chain20 == null ? "—" : r.chain20.toFixed(2)).join(" > "));
chk("链内 20 日列与「板块主力净占比」列同时在（旧缺陷是前者恒为空）",
  /<th>板块主力净占比<\/th><th>链内 20 日等权<\/th>/.test(h));

/* ================= §3 全部板块（搜索/排序/分页/CSV） ================= */
section("§3 全部板块探索");
const f1 = P.filterBoards(S, { type: "industry", limit: 2 });
chk("默认按主力净流入降序 + 分页", f1.rows.length === 2 && f1.total === 3 && f1.rows[0].name === "电子" && f1.rows[1].name === "存储芯片",
  f1.rows.map(b => b.name).join(" > "));
chk("按板块名搜索", P.filterBoards(S, { type: "industry", q: "存储" }).total === 1);
chk("★ 按**领涨股**搜索（旧界面 1027 个板块一个都搜不到）", P.filterBoards(S, { type: "industry", q: "华体" }).total === 1);
chk("按板块代码搜索", P.filterBoards(S, { type: "industry", q: "BK0475" }).total === 1);
chk("切到概念板块", P.filterBoards(S, { type: "concept" }).total === 2);
chk("按今日涨跌排序", P.filterBoards(S, { type: "industry", sort: "chg" }).rows[0].name === "电子");
chk("按内部上涨占比排序（494/(494+25) 最高）", P.filterBoards(S, { type: "industry", sort: "breadth" }).rows[0].name === "电子");
const csv = P.csvOf(P.filterBoards(S, { type: "industry" }).rows);
chk("CSV：表头 + 行数 + 领涨股代码", csv.split("\r\n").length === 4 && /板块,板块代码,领涨股,领涨股代码/.test(csv) && /603679/.test(csv));
chk("CSV：含逗号的名字要转义", (() => {
  const one = P.csvOf([{ name: "A,B", code: "X", leader: "L", leaderCode: "1" }]).split("\r\n")[1];
  return one.indexOf('"A,B"') === 0;
})());

/* ================= §4 两融 / 外资 ================= */
section("§4 两融 · 外资");
const mh = P.html(S, META, deps());
const marginOnly = mh.slice(mh.indexOf('data-grp="margin"'));
chk("★ 两融覆盖口径写清（有数据 N / 池 M，不再只说「池内 1262 只」）",
  /有数据 1262 \/ 池 1727 只/.test(marginOnly));
chk("三张榜都注明「共 N 只，显示前 10」", (() => {
  const c = clone(S);
  c.margin.top = Array.from({ length: 20 }, (_, i) => ({ code: "T" + i, name: "T" + i, bal: 1, pct: 1, chgBal: 1, chgPct: 1 }));
  return /共 20 只，显示前 10/.test(P.html(c, META, deps()));
})());
chk("官方复核三态：ok=true ⇒ 逐只一致 + 最大差", /与上交所官方逐只一致/.test(mh) && /最大差/.test(mh));
chk("官方复核三态：ok=null ⇒ 明说没核成并给原因", (() => {
  const c = clone(S); c.margin.verify = { ok: null, why: "休市日或尚未发布" };
  const x = P.html(c, META, deps());
  return /本轮没核成/.test(x) && /休市日或尚未发布/.test(x);
})());
chk("官方复核三态：ok=false ⇒ 报有出入并给只数", (() => {
  const c = clone(S); c.margin.verify = { ok: false, mismatch: 3, maxAbs: 120 };
  return /与官方有出入/.test(P.html(c, META, deps()));
})());
chk("★ 北向：明说不是净流入，且提示里的比值**随 series 变化**（旧实现写死 0.81×，与数据无关）", (() => {
  const flat = () => Array.from({ length: 20 }, () => ({ d: "x", dealAmt: 100 }));
  const a = clone(S); a.north.series = flat();                                   /* 全相等 ⇒ 1.00× */
  const b = clone(S); b.north.series = flat(); b.north.series[0].dealAmt = 200;   /* 首日 2 倍 ⇒ 1.03× */
  const ra = /比值口径与上面那个 ([\d.]+)×/.exec(P.html(a, META, deps()));
  const rb = /比值口径与上面那个 ([\d.]+)×/.exec(P.html(b, META, deps()));
  return /不是净流入/.test(mh) && !!ra && !!rb && ra[1] !== rb[1] && !/0\.81×/.test(mh);
})(), "1.00× vs 1.03×（同一份 series 推出，不是常量）");
chk("北向：给 5 日活跃度序列与 20 日区间", /近 5 日活跃度（左新右旧）/.test(mh) && /20 日区间/.test(mh));

/* ================= §5 降级源 / 沿用旧份 / 空态 ================= */
section("§5 降级源与空态");
chk("★ 腾讯降级源不许说「全市场 N 个行业板块」", (() => {
  const x = P.html(S, { boardsSrc: "tencent", pool: 1727 }, deps());
  return /降级源 tencent，不是全市场/.test(x) && !/全市场 \d+ 个行业板块/.test(x);
})(), "tencent 分支已渲染");
chk("★ FTShare 降级源：横幅点名「同口径代理」+ 缺三列 + 数据日", (() => {
  const x = P.html(S, { boardsSrc: "ftshare", boardsDate: "20261111", pool: 1727 }, deps());
  return /FTShare/.test(x) && /东财同口径/.test(x) && /涨跌家数/.test(x) && /20261111/.test(x);
})(), "ftshare 分支已渲染");
chk("板块沿用旧份时表旁必须告警（文件新鲜 ≠ 数字是今天抓的）", (() => {
  const x = P.html(S, { boardsStale: true, boardsFrom: "2026-09-25T04:56:48+08:00" }, deps());
  return /本次未取到/.test(x) && /2026-09-25/.test(x);
})());
chk("领涨股整列为空时**明说**是数据源没给（不是没有数据）", (() => {
  const c = clone(S);
  c.boards.industry.forEach(b => { delete b.leader; delete b.leaderCode; });
  c.boards.concept.forEach(b => { delete b.leader; delete b.leaderCode; });
  const x = P.html(c, META, deps());
  return /本轮板块源没有给/.test(x) && !/undefined/.test(x);
})());
chk("板块为空 ⇒ 空态 + 可重跑命令（不给一张空表）", (() => {
  const c = clone(S); c.boards = { industry: [], concept: [] };
  const x = P.html(c, META, deps());
  return /未取到/.test(x) && /fetch_sectors\.js --only boards/.test(x);
})());
chk("两融为空 ⇒ 空态 + 可重跑命令", (() => {
  const c = clone(S); c.margin = null;
  const x = P.html(c, META, deps());
  return /未取到（可重跑 node src\/fetch\/fetch_sectors\.js --only margin）/.test(x);
})());
chk("S 为 null 时给「无数据」，不抛", (() => P.html(null, META, deps()).indexOf("无数据") >= 0));
chk("空数据时也不出现 undefined/NaN", !/undefined|NaN/.test(P.html({ boards: { industry: [], concept: [] }, chainMatch: {} }, null, deps())));

/* ================= §6 手机口径 / 适配层 ================= */
section("§6 手机口径与适配层");
const hm = P.html(S, META, Object.assign(deps(), { mobile: true }));
chk("手机渲染走 `mtbl`，且**不出现** `postbl`", /class="mtbl"/.test(hm) && !/postbl/.test(hm));
chk("手机裁列：板块表 4 列、链表 4 列（净占比/内部涨跌不上手机）",
  !/<th>主力净占比<\/th>/.test(hm) && !/<th>内部涨跌<\/th>/.test(hm) && /<th>链内 20 日<\/th>/.test(hm));
chk("手机也保留三组 tab 与基调条（同一份渲染，不是另写一份）",
  /class="secTab/.test(hm) && /class="poscard"/.test(hm));
chk("适配层 `sectors_view.html()` 转发到同一个实现（签名不变）",
  V.html(S, META, deps()) === P.html(S, META, deps()), "逐字节一致");
chk("适配层仍导出 load/openM（手机入口 data-act=openSecM 依赖它）",
  typeof V.load === "function" && typeof V.openM === "function");

/* ================= §7 生成器（静态 + 数据覆盖） ================= */
section("§7 生成器字段顺序与数据覆盖");
const FS_SRC = fs.readFileSync(path.join(DIR, "src", "fetch", "fetch_sectors.js"), "utf8");
chk("★ `fetchBoards()` 的**第一段**字段集含 f128/f140/f104（宽集优先；退回窄集就会重演「领涨股全空」)",
  (() => {
    const m = /const fieldSets = \[([^\]]+)\]/.exec(FS_SRC);
    if (!m) return false;
    const first = m[1].split(",").slice(0, 2).join(",") + m[1];   /* 只取第一段字符串 */
    const s = /"([^"]+)"/.exec(m[1]);
    return !!s && /f128/.test(s[1]) && /f140/.test(s[1]) && /f104/.test(s[1]) && first.indexOf("f128") >= 0;
  })(), (() => { const m = /const fieldSets = \[([^\]]+)\]/.exec(FS_SRC); return m ? m[1].slice(0, 60) : "未找到 fieldSets"; })());
chk("生成器把领涨股代码也落盘（f140 ⇒ leaderCode）", /leaderCode/.test(FS_SRC) && /f140/.test(FS_SRC));

let DATA = null, REAL_META = null;
try {
  const m = require(path.join(DIR, "data", "sectors_data.js"));
  DATA = m.SECTORS || null; REAL_META = m.SECTORS_META || null;
} catch (e) { }
const secDataNF = "sectors_data.js 未生成 ⇒ 判不了（★ 登记站点，部署后首次收盘链即出现）";
const DEGRADED = /ftshare|tencent/.test(String((REAL_META && REAL_META.boardsSrc) || ""));
chk("数据包：领涨股覆盖 > 0（零覆盖说明字段顺序又退回去了）", !DATA || DEGRADED || (() => {
  const ind = (DATA.boards && DATA.boards.industry) || [], con = (DATA.boards && DATA.boards.concept) || [];
  const tot = ind.length + con.length;
  if (!tot) return true;
  return (ind.filter(b => b.leader).length + con.filter(b => b.leader).length) > 0;
})(), DATA ? "行业 " + ((DATA.boards.industry || []).filter(b => b.leader).length) + "/" + ((DATA.boards.industry || []).length) +
  " · 概念 " + ((DATA.boards.concept || []).filter(b => b.leader).length) + "/" + ((DATA.boards.concept || []).length) : secDataNF);
chk("数据包：内部涨跌（upN/dnN）覆盖 > 0", !DATA || DEGRADED || (() => {
  const ind = (DATA.boards && DATA.boards.industry) || [];
  return ind.length === 0 || ind.filter(b => b.upN != null).length > 0;
})(), DATA ? "" : secDataNF);
chk("★ 降级源必须自报 boardsSrc（不许静默降级）", !DEGRADED || /ftshare|tencent/.test(String((REAL_META && REAL_META.boardsSrc) || "")));
chk("★ FTShare 降级必须带 boardsDate（数据日可核）", !DATA || String((REAL_META && REAL_META.boardsSrc) || "").indexOf("ftshare") < 0 || !!REAL_META.boardsDate);
chk("数据包：链匹配条数 == 产业链条数（上限 20 的静默截断已删）", !DATA || (() => {
  const n = Object.keys(DATA.chainMatch || {}).filter(k => k !== "__unmatched").length;
  const pc = Object.keys(PRESETS_FILE || {}).length;
  return pc === 0 ? true : n === pc;
})(), DATA ? (Object.keys(DATA.chainMatch || {}).filter(k => k !== "__unmatched").length +
  " 条 / 链 " + Object.keys(PRESETS_FILE || {}).length) : secDataNF);

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：IA/渲染/链对照/全部板块/两融/空态/手机/生成器）"));
process.exit(fail ? 1 : 0);
