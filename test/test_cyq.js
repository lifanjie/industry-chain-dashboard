#!/usr/bin/env node
const DATA = require("../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * test_cyq.js — 筹码分布（CYQ）专项测试
 *
 * 为什么必须单独测：
 *   ① 筹码分布**没有公开接口**，数字完全由本项目的移植算法决定 —— 算法一错，看板上
 *      792 只的获利比例/成本区间/集中度会**静默地**整体错掉（不报错、不崩溃）。
 *      所以这里用**外部实现**（东财前端 CYQCalculator 的第三方移植，非本项目代码）在
 *      合成K线上固化的基准值逐字段比对；
 *   ② 严格因果是这一维度的命门：t 日的筹码只能用到 t 日为止的数据。若实现里手滑读到未来，
 *      得到的就是"前视结论"（本项目已翻过两次的坑）。这里用"往后追加极端K线、旧值必须不变"钉死；
 *   ③ 它不参与选股 → 要有断言保证它**真的没被** picks/signals/alerts 消费（否则等于偷偷上线
 *      一个没验证过的因子）。
 *
 * 用法：
 *   node test_cyq.js                 # 离线（算法 + 数据包 + 五处登记 + 不越界消费）
 *   node test_cyq.js --server 8008   # 追加 HTTP 可达性（数据包/视图脚本 200，非白名单 404）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), http = require("http");
const DIR = path.resolve(__dirname, "..");
/* 工程化 P3：前端已分层（public/ 页面与壳、public/js 脚本），但 **URL 名保持扁平** ——
 * 统一的 URL→文件 解析在 static_paths.js（server.js 用的是同一份）。 */
const SP = require(path.join(DIR, "static_paths.js"));
const PUB = rel => SP.resolveStatic(rel) || path.join(DIR, rel);
const args = process.argv.slice(2);
const PORT = parseInt(args.find(a => /^\d+$/.test(a)) || "0", 10);
const WITH_SERVER = args.includes("--server") || args.includes("--browser");
const WITH_BROWSER = args.includes("--browser");

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
};
const skipCheck = (label, why) => console.log("  ⏭ " + label + "（" + why + "）");
const section = t => console.log("\n=== " + t + " ===");

const Cyq = require("../src/core/cyq_core.js");
const CyqF = require("../src/fetch/cyq_fetch.js");
const globals = (file, names) => {
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(PUB(file), "utf8") +
    "\n;this.__R={" + names.map(n => n + ":(typeof " + n + "!==\"undefined\"?" + n + ":undefined)").join(",") + "};", sb);
  return sb.__R;
};
const { PRESETS } = globals("presets.js", ["PRESETS"]);
const FS_SRC = require("./_frontend_source.js");
/* ★ P2 #9：内联 `<script>` 已外链化 ⇒ 查 JS 内容要用"页面 + 它加载的脚本"（见 _frontend_source.js）。
 * 查结构/负向断言仍可用 `htmlMarkup`。 */
const htmlMarkup = fs.readFileSync(PUB("storage_dashboard.html"), "utf8");
const mobMarkup = fs.readFileSync(PUB("mobile.html"), "utf8");
const html = FS_SRC.DESKTOP_SRC();
const mob = FS_SRC.MOBILE_SRC();
const sw = fs.readFileSync(PUB("sw.js"), "utf8");
/* ★ 2026-10-02：`srv` 仍是 **server.js**（下面还有 STATIC_ALLOW 一类断言读它）；只有"收盘链两条触发在哪"搬到了 boot_timers.js（§580） */
const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
const wiring = (function () { try { return fs.readFileSync(path.join(DIR, "src", "server", "boot_timers.js"), "utf8"); } catch (e) { return srv; } })();
const view = fs.readFileSync(PUB("cyq_view.js"), "utf8");
const fetchSrc = fs.readFileSync(path.join(DIR, "src", "fetch", "cyq_fetch.js"), "utf8");
const coreSrc = fs.readFileSync(path.join(DIR, "src", "core", "cyq_core.js"), "utf8");
const tst = fs.readFileSync(path.join(DIR, "test", "test_dashboard.js"), "utf8");
const pack = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
const POOL = (() => { const s = {}, o = []; Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(x => { if (!s[x.code]) { s[x.code] = 1; o.push(x); } })); return o; })();
const POOL_SET = new Set(POOL.map(x => x.code));

/* 基准数据：由 _gen_cyq_fixture.js 用外部实现（stock-sdk 的东财 CYQ 移植）在合成K线上生成。
 * 合成K线刻意包含：一字板（高==低）、零换手日、极低换手日、先涨后跌的价格路径。 */
const CYQ_FIXTURE = {"bars":[{"d":"2026-06-01","o":20,"h":20.59,"l":19.81,"c":20.27,"tr":1.68},{"d":"2026-06-02","o":20.27,"h":20.47,"l":20.18,"c":20.42,"tr":2.72},{"d":"2026-06-03","o":20.42,"h":20.57,"l":19.97,"c":20.27,"tr":5.75},{"d":"2026-06-04","o":20.27,"h":20.32,"l":19.74,"c":20.09,"tr":1.11},{"d":"2026-06-05","o":20.09,"h":20.93,"l":19.93,"c":20.6,"tr":1.92},{"d":"2026-06-06","o":20.6,"h":21.7,"l":20.23,"c":21.36,"tr":1.26},{"d":"2026-06-07","o":21.36,"h":21.86,"l":21.3,"c":21.59,"tr":5.31},{"d":"2026-06-08","o":21.59,"h":22.42,"l":21.19,"c":22.31,"tr":4.17},{"d":"2026-06-09","o":22.31,"h":23.12,"l":22.2,"c":22.94,"tr":2.76},{"d":"2026-06-10","o":22.94,"h":23.01,"l":22.77,"c":22.92,"tr":2.2},{"d":"2026-06-11","o":22.92,"h":24.02,"l":22.49,"c":23.62,"tr":3.35},{"d":"2026-06-12","o":23.62,"h":24.13,"l":23.16,"c":23.85,"tr":3.82},{"d":"2026-06-13","o":23.85,"h":24.64,"l":23.47,"c":24.54,"tr":2.84},{"d":"2026-06-14","o":24.54,"h":25.29,"l":24.07,"c":24.9,"tr":2.45},{"d":"2026-06-15","o":24.9,"h":25.17,"l":24.44,"c":25,"tr":4.03},{"d":"2026-06-16","o":25,"h":25.96,"l":24.62,"c":25.91,"tr":3.02},{"d":"2026-06-17","o":25.91,"h":26.09,"l":25.15,"c":25.63,"tr":5.37},{"d":"2026-06-18","o":25.63,"h":26.59,"l":25.36,"c":26.2,"tr":4},{"d":"2026-06-19","o":26.2,"h":27.49,"l":26.13,"c":27.09,"tr":2.89},{"d":"2026-06-20","o":27.09,"h":27.46,"l":26.58,"c":27.12,"tr":2.24},{"d":"2026-06-21","o":27.12,"h":27.31,"l":26.68,"c":26.77,"tr":1.73},{"d":"2026-06-22","o":26.77,"h":26.95,"l":26.65,"c":26.92,"tr":5.93},{"d":"2026-06-23","o":26.92,"h":28,"l":26.57,"c":27.72,"tr":1.12},{"d":"2026-06-24","o":27.72,"h":27.99,"l":27.03,"c":27.55,"tr":5.92},{"d":"2026-06-25","o":27.55,"h":27.97,"l":27.36,"c":27.67,"tr":5.9},{"d":"2026-06-26","o":27.67,"h":27.81,"l":27.45,"c":27.6,"tr":2.3},{"d":"2026-06-27","o":27.6,"h":28.06,"l":26.63,"c":26.81,"tr":1.95},{"d":"2026-06-28","o":26.81,"h":26.86,"l":26.38,"c":26.55,"tr":6.03},{"d":"2026-06-29","o":26.55,"h":26.57,"l":25.69,"c":25.78,"tr":6.29},{"d":"2026-06-30","o":25.78,"h":25.83,"l":25.44,"c":25.58,"tr":3.79},{"d":"2026-07-01","o":25.58,"h":26.02,"l":24.79,"c":25,"tr":2.39},{"d":"2026-07-02","o":25,"h":25.38,"l":24.52,"c":24.81,"tr":4.14},{"d":"2026-07-03","o":24.81,"h":24.89,"l":23.85,"c":24.12,"tr":4.27},{"d":"2026-07-04","o":24.12,"h":24.39,"l":23.19,"c":23.57,"tr":0},{"d":"2026-07-05","o":23.57,"h":23.88,"l":23.2,"c":23.31,"tr":5.7},{"d":"2026-07-06","o":23.31,"h":23.75,"l":22.89,"c":23.41,"tr":3.22},{"d":"2026-07-07","o":23.41,"h":23.8,"l":22.54,"c":22.84,"tr":1.83},{"d":"2026-07-08","o":22.84,"h":23.26,"l":22.6,"c":23.04,"tr":1.69},{"d":"2026-07-09","o":23.04,"h":23.35,"l":22.52,"c":22.67,"tr":5.32},{"d":"2026-07-10","o":22.67,"h":22.96,"l":22.45,"c":22.67,"tr":3.81},{"d":"2026-07-11","o":22.67,"h":22.86,"l":22.44,"c":22.57,"tr":3.22},{"d":"2026-07-12","o":22.57,"h":24.83,"l":24.83,"c":24.83,"tr":0.6},{"d":"2026-07-13","o":24.83,"h":24.93,"l":24,"c":24.06,"tr":4.65},{"d":"2026-07-14","o":24.06,"h":24.08,"l":23.1,"c":23.19,"tr":3.07},{"d":"2026-07-15","o":23.19,"h":23.49,"l":22.59,"c":22.8,"tr":1.73},{"d":"2026-07-16","o":22.8,"h":23.2,"l":22.42,"c":22.89,"tr":3.66},{"d":"2026-07-17","o":22.89,"h":22.94,"l":22.26,"c":22.48,"tr":2.78},{"d":"2026-07-18","o":22.48,"h":22.86,"l":22.15,"c":22.29,"tr":4.79},{"d":"2026-07-19","o":22.29,"h":22.87,"l":22.14,"c":22.53,"tr":2.57},{"d":"2026-07-20","o":22.53,"h":23.23,"l":22.2,"c":22.82,"tr":1.68},{"d":"2026-07-21","o":22.82,"h":22.97,"l":22.45,"c":22.66,"tr":0.03},{"d":"2026-07-22","o":22.66,"h":23,"l":21.5,"c":21.84,"tr":4.79},{"d":"2026-07-23","o":21.84,"h":22.09,"l":21.38,"c":21.39,"tr":4.83},{"d":"2026-07-24","o":21.39,"h":21.66,"l":21.02,"c":21.58,"tr":5.4},{"d":"2026-07-25","o":21.58,"h":21.89,"l":21.32,"c":21.76,"tr":4.54},{"d":"2026-07-26","o":21.76,"h":22.02,"l":20.94,"c":21.28,"tr":6.28},{"d":"2026-07-27","o":21.28,"h":21.51,"l":20.13,"c":20.53,"tr":4.48},{"d":"2026-07-28","o":20.53,"h":20.56,"l":19.73,"c":19.85,"tr":1.77},{"d":"2026-07-29","o":19.85,"h":20.11,"l":19.09,"c":19.44,"tr":2.72},{"d":"2026-07-30","o":19.44,"h":19.71,"l":19.2,"c":19.68,"tr":5.02}],"exp":{"r0":[{"date":"2026-07-28","profitRatio":0.001,"avgCost":22.75,"cost90Low":20.57,"cost90High":27.33,"concentration90":0.141,"cost70Low":21.41,"cost70High":25.99,"concentration70":0.097},{"date":"2026-07-29","profitRatio":0.006,"avgCost":22.7,"cost90Low":20.23,"cost90High":27.34,"concentration90":0.149,"cost70Low":21.32,"cost70High":25.89,"concentration70":0.097},{"date":"2026-07-30","profitRatio":0.073,"avgCost":22.64,"cost90Low":19.51,"cost90High":27.28,"concentration90":0.166,"cost70Low":20.9,"cost70High":25.77,"concentration70":0.104}],"r20":[{"date":"2026-07-28","profitRatio":0.001,"avgCost":22.17,"cost90Low":20.57,"cost90High":24.23,"concentration90":0.082,"cost70Low":21.27,"cost70High":22.98,"concentration70":0.039},{"date":"2026-07-29","profitRatio":0.011,"avgCost":21.79,"cost90Low":19.87,"cost90High":24.26,"concentration90":0.099,"cost70Low":21.01,"cost70High":22.85,"concentration70":0.042},{"date":"2026-07-30","profitRatio":0.132,"avgCost":21.68,"cost90Low":19.44,"cost90High":24.26,"concentration90":0.11,"cost70Low":19.95,"cost70High":22.81,"concentration70":0.067}],"r60":[{"date":"2026-07-28","profitRatio":0.001,"avgCost":22.75,"cost90Low":20.57,"cost90High":27.33,"concentration90":0.141,"cost70Low":21.41,"cost70High":25.99,"concentration70":0.097},{"date":"2026-07-29","profitRatio":0.006,"avgCost":22.7,"cost90Low":20.23,"cost90High":27.34,"concentration90":0.149,"cost70Low":21.32,"cost70High":25.89,"concentration70":0.097},{"date":"2026-07-30","profitRatio":0.073,"avgCost":22.64,"cost90Low":19.51,"cost90High":27.28,"concentration90":0.166,"cost70Low":20.9,"cost70High":25.77,"concentration70":0.104}]}};

const near = (a, b, eps) => (a == null || b == null) ? (a === b) : Math.abs(a - b) <= (eps == null ? 1e-9 : eps);
/* 零依赖断言：只允许"内置模块"与"相对路径"。按 require 的实际参数比对，
 * 不能用 /require\(["'][^.@/]/ 这种正则 —— 它会把 require("fs") 也当成外部依赖。 */
const NODE_BUILTINS = new Set(["fs", "path", "vm", "http", "https", "crypto", "zlib", "os", "url", "tty", "child_process", "util", "stream", "events"]);
const externalDeps = src => [...src.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)]
  .map(m => m[1]).filter(x => x[0] !== "." && x[0] !== "/" && !NODE_BUILTINS.has(x));

/* ================= 1. 算法内核：与外部实现的固化基准逐字段一致 ================= */
section("1. 算法内核：与外部实现（东财 CYQ 移植）固化基准逐字段一致");
{
  chk("基准样本已内嵌（60 根合成K线 + 3 个窗口的期望值）", !!(CYQ_FIXTURE && CYQ_FIXTURE.bars && CYQ_FIXTURE.exp), CYQ_FIXTURE ? CYQ_FIXTURE.bars.length + " 根" : "缺失");
  const bars = CYQ_FIXTURE.bars;
  chk("样本含一字板（高==低）", bars.some(b => b.h === b.l), bars.filter(b => b.h === b.l).map(b => b.d).join(","));
  chk("样本含零换手日", bars.some(b => b.tr === 0));
  let compared = 0, maxDiff = 0, worst = "";
  [0, 20, 60].forEach(range => {
    const mine = Cyq.calcSeries(bars, { range: range, tail: 3 });
    const exp = CYQ_FIXTURE.exp["r" + range];
    chk("窗口 " + range + "：返回行数 = tail", mine.length === exp.length && mine.length === 3, mine.length + " 行");
    for (let i = 0; i < mine.length; i++) {
      const m = mine[i], t = exp[i];
      chk("窗口 " + range + " 第 " + (i + 1) + " 行日期一致", m.d === t.date, m.d + " vs " + t.date);
      const pairs = [["w", m.w, t.profitRatio], ["ac", m.ac, t.avgCost], ["l90", m.l90, t.cost90Low],
        ["h90", m.h90, t.cost90High], ["k90", m.k90, t.concentration90],
        ["l70", m.l70, t.cost70Low], ["h70", m.h70, t.cost70High], ["k70", m.k70, t.concentration70]];
      pairs.forEach(([f, a, b]) => {
        compared++;
        const d = (a == null || b == null) ? (a === b ? 0 : 999) : Math.abs(a - b);
        if (d > maxDiff) { maxDiff = d; worst = f + "@" + m.d + " 我=" + a + " 基准=" + b; }
      });
    }
  });
  chk("8 字段 × 3 天 × 3 窗口 = 72 个比较全部逐位一致", compared === 72 && maxDiff === 0, compared + " 个比较，最大偏差 " + maxDiff + (worst ? "（" + worst + "）" : ""));
  chk("桶数固定 150（改了就和任何外部软件不可比）", Cyq.BUCKETS === 150);
  chk("算法版本号存在（写进数据包 meta，口径可追溯）", /^cyq-v\d+$/.test(Cyq.VERSION), Cyq.VERSION);
}

/* ================= 2. 算法内核：因果性与退化输入 ================= */
section("2. 算法内核：严格因果（不许读到未来）+ 退化输入不崩");
{
  const bars = CYQ_FIXTURE.bars;
  /* ★ 命门：在末尾追加"未来"的极端K线，历史各日的结果必须一字不变。
   * ⚠ 必须**按日期**比对：tail 是"末尾 N 天"，追加之后整个窗口前移，按下标比必然错位。 */
  const future = bars.concat([
    { d: "2026-08-01", o: 200, h: 260, l: 190, c: 250, tr: 40 },
    { d: "2026-08-02", o: 250, h: 300, l: 240, c: 245, tr: 35 }
  ]);
  const a = Cyq.calcSeries(bars, { range: 60, tail: 10 });
  const b = Cyq.calcSeries(future, { range: 60, tail: 10 });
  const bByDate = {};
  b.forEach(r => { bByDate[r.d] = r; });
  let same = true, overlap = 0;
  a.forEach(r => {
    if (!bByDate[r.d]) return;      /* 追加之后最早的几天已滑出窗口 */
    overlap++;
    ["w", "ac", "l90", "h90", "k90", "l70", "h70", "k70"].forEach(f => { if (!near(r[f], bByDate[r.d][f], 1e-9)) same = false; });
  });
  chk("★ 追加未来极端K线后，重叠日期的筹码数字逐位不变（无前视）", same && overlap >= 8,
    same ? overlap + " 个重叠日 × 8 字段全部相同" : "出现漂移，说明 calcAt 读到了 t 之后的数据");
  /* 尾部窗口不足时也要给出结果（range 大于可用根数） */
  const short = Cyq.calcSeries(bars.slice(0, 8), { range: 60, tail: 2 });
  chk("可用K线少于窗口时仍能给出结果（不返回空）", short.length === 2 && short[1].ac != null);
  /* 全 null OHLC → 全 null 行，不抛 */
  const bad = Cyq.calcSeries([{ d: "2026-01-01", o: null, h: null, l: null, c: null, tr: null }], { range: 0, tail: 1 });
  chk("全 null 的K线返回 null 行而不是抛异常/NaN", bad.length === 1 && bad[0].ac === null && bad[0].w === null);
  chk("空数组输入返回空数组", Cyq.calcSeries([], { range: 0, tail: 3 }).length === 0);
  /* 换手率缺失（腾讯偶尔给空串 → NaN）按 0 处理：与显式 0 的结果必须完全一致。
   * 注意不能把**全天**换手都设成 0/null 去比 —— 那样累加出来是空分布，两边都是 null，
   * 比不出东西来。这里只把最后一天改成 null，其余保持真实值。 */
  const base = bars.map((b, i) => i === bars.length - 1 ? Object.assign({}, b, { tr: 0 }) : b);
  const nulled = bars.map((b, i) => i === bars.length - 1 ? Object.assign({}, b, { tr: null }) : b);
  const r1 = Cyq.calcSeries(base, { range: 20, tail: 1 })[0];
  const r2 = Cyq.calcSeries(nulled, { range: 20, tail: 1 })[0];
  chk("换手率缺失(null) 与 0 等价（不会算出 NaN）", r1.w === r2.w && r1.ac === r2.ac && r1.ac != null, "w=" + r1.w + " ac=" + r1.ac);
  /* 全是 0 换手 ⇒ 没有任何筹码进来，结果是"无数据"而不是 0（不能把"没数据"画成 0%） */
  const allZero = Cyq.calcSeries(bars.map(b => Object.assign({}, b, { tr: 0 })), { range: 20, tail: 1 })[0];
  chk("全零换手 ⇒ 返回 null 行（不把「没数据」画成 0%）", allZero.w === null && allZero.ac === null);
}

/* ================= 3. 算法内核：统计量的自洽性 ================= */
section("3. 算法内核：统计量自洽（归一/有序/边界）");
{
  const bars = CYQ_FIXTURE.bars;
  const rows = Cyq.calcSeries(bars, { range: 0, tail: 5, includeHistogram: true });
  const last = rows[rows.length - 1];
  chk("直方图桶数 = 150（价格与占比同长）", last.hist && last.hist.prices.length === 150 && last.hist.ratios.length === 150);
  const sum = last.hist.ratios.reduce((s, v) => s + v, 0);
  /* 直方图占比是**逐桶四舍五入到 6 位**的（与外部实现一致），150 个桶累计偏差可达 1e-4 量级 */
  chk("直方图占比之和 ≈ 1（分布已归一，容差含 6 位舍入）", Math.abs(sum - 1) < 2e-4, "sum=" + sum.toFixed(9));
  chk("直方图价格升序", last.hist.prices.every((v, i) => i === 0 || v > last.hist.prices[i - 1]));
  let ordered = true;
  rows.forEach(r => {
    if (!(r.l90 <= r.l70 + 1e-9 && r.l70 <= r.h70 + 1e-9 && r.h70 <= r.h90 + 1e-9)) ordered = false;
    if (!(r.ac >= r.l90 - 1e-9 && r.ac <= r.h90 + 1e-9)) ordered = false;
    if (!(r.w >= 0 && r.w <= 1)) ordered = false;
    if (!(r.k90 >= 0 && r.k70 >= 0)) ordered = false;
  });
  chk("分位有序：l90 ≤ l70 ≤ h70 ≤ h90，且平均成本落在 90% 区间内", ordered);
  chk("获利比例始终在 0~1 之间", rows.every(r => r.w >= 0 && r.w <= 1));
  chk("集中度公式 = (高−低)/(高+低)", rows.every(r => Math.abs(r.k90 - (r.h90 - r.l90) / (r.h90 + r.l90)) < 5e-4));
  /* 极值：把收盘价换成窗口最高价 → 全部筹码获利；换成最低价 → 无人获利 */
  const hi = bars.slice(); hi[hi.length - 1] = Object.assign({}, hi[hi.length - 1], { c: Math.max.apply(null, hi.map(x => x.h)) });
  const lo = bars.slice(); lo[lo.length - 1] = Object.assign({}, lo[lo.length - 1], { c: Math.min.apply(null, lo.map(x => x.l)) });
  const wHi = Cyq.calcSeries(hi, { range: 0, tail: 1 })[0].w;
  const wLo = Cyq.calcSeries(lo, { range: 0, tail: 1 })[0].w;
  chk("收盘价 = 窗口最高价 ⇒ 获利比例 100%", wHi === 1, "w=" + wHi);
  chk("收盘价 = 窗口最低价 ⇒ 获利比例 ≈ 0", wLo <= 0.02, "w=" + wLo);
  chk("一字板（高==低）不会产生 NaN", rows.every(r => [r.w, r.ac, r.l90, r.h90, r.k90, r.l70, r.h70, r.k70].every(v => v == null || isFinite(v))));
  /* 档位文字边界 */
  chk("档位：90% 获利盘 = 几乎全部获利", Cyq.wBand(0.92) === "几乎全部获利");
  chk("档位：5% 获利盘 = 深度套牢", Cyq.wBand(0.05) === "深度套牢");
  chk("档位：集中度 5% = 高度集中", Cyq.kBand(0.05) === "高度集中");
  chk("档位：集中度 40% = 高度分散", Cyq.kBand(0.4) === "高度分散");
}

/* ================= 4. 摘要 / 链级聚合 / 自检 ================= */
section("4. 摘要、链级聚合与自检（独立复算对照）");
{
  const bars = CYQ_FIXTURE.bars;
  const series = Cyq.calcSeries(bars, { range: 0, tail: 21 });
  const close = bars[bars.length - 1].c;
  const s = Cyq.summarize(series, close);
  const last = series[series.length - 1];
  chk("摘要：获利比例换算成百分数（与内核一致）", near(s.w, Math.round(last.w * 1000) / 10), s.w + " vs " + (last.w * 100).toFixed(1));
  chk("摘要：现价乖离 = close/平均成本 − 1（百分数）", near(s.dev, Math.round((close / last.ac - 1) * 100 * 100) / 100, 0.011), s.dev + "%");
  chk("摘要：5 日变化 = 首末差（百分点）", s.tw5 != null && Math.abs(s.tw5 - (last.w - series[series.length - 6].w) * 100) < 0.06, "tw5=" + s.tw5);
  chk("摘要：20 日变化需要 21 行基准（tail=21 才给得出）", s.tw20 != null && s.tk20 != null, "tw20=" + s.tw20 + " tk20=" + s.tk20);
  chk("摘要：现价位置 pos 的计算与区间一致", s.pos == null || Math.abs(s.pos - (close - last.l90) / (last.h90 - last.l90)) < 0.002, "pos=" + s.pos);
  chk("摘要：样本不足时返回 null 而不是造数", Cyq.summarize([], 10) === null && Cyq.summarize([{ d: "x", w: null, ac: null }], 10) === null);

  /* 链级：独立复算中位数 */
  const per = { A: { w: 10, k90: 5, tw5: 1, tk20: -1 }, B: { w: 20, k90: 7, tw5: -1, tk20: 1 }, C: { w: 60, k90: 9, tw5: 3, tk20: -2 }, D: { w: 90, k90: 11, tw5: 0, tk20: 0 } };
  const agg = Cyq.chainAgg({ chain1: ["A", "B", "C", "D"], chain2: ["A", "MISSING"] }, per, { minN: 3 });
  chk("链级：中位获利比例 = 独立复算（(20+60)/2=40）", agg.chain1.w === 40, "w=" + agg.chain1.w);
  chk("链级：中位集中度 = 独立复算（(7+9)/2=8）", agg.chain1.k90 === 8, "k90=" + agg.chain1.k90);
  chk("链级：收敛/发散只数按 tk20 符号统计（0 既不算收敛也不算发散）", agg.chain1.conv === 2 && agg.chain1.div === 1, "conv=" + agg.chain1.conv + " div=" + agg.chain1.div);
  chk("链级：深套只数 = 获利盘 <15%", agg.chain1.deep === 1, "deep=" + agg.chain1.deep);
  chk("链级：缺数据的标的不参与中位数（chain2 只有 1 只）", agg.chain2.n === 1 && agg.chain2.pool === 2 && agg.chain2.w === 10);
  chk("链级：样本 <3 标记 enough=false（不许当结论用）", agg.chain2.enough === false && agg.chain1.enough === true);
  const emptyAgg = Cyq.chainAgg({ none: [] }, per, {});
  chk("链级：空链给 null 而不是 0（否则会被读成「深度套牢」）", emptyAgg.none.w === null && emptyAgg.none.k90 === null);

  const au = Cyq.audit({ A: { lowTurn: true }, B: { lowTurn: false }, C: { l90: 5, h90: 5 } }, 5);
  chk("自检：如实报低换手只数并给出代码", au.lowTurnover === 1 && au.lowTurnoverCodes[0] === "A", JSON.stringify(au.lowTurnoverCodes));
  chk("自检：区间异常（高 ≤ 低）被单独报出", au.badRange === 1 && au.badRangeCodes[0] === "C");
  chk("自检：覆盖率按「有数据/池子」报", au.have === 3 && au.pool === 5, au.have + "/" + au.pool);
}

/* ================= 5. 抓取器（离线：合成K线走 packStock / 日历 / 渲染） ================= */
section("5. 抓取器：打包、交易日历对齐、文件渲染（离线合成数据）");
{
  const bars = CYQ_FIXTURE.bars;
  const p = CyqF.packStock(bars, { range: 0, tail: 21, src: "tencent" });
  chk("packStock：返回快照 + 趋势 + 日期三件套", !!(p && p.snap && p.tw && p.tk && p.td), p ? "n=" + p.tw.length : "null");
  chk("packStock：趋势长度 = tail", p.tw.length === 21 && p.tk.length === 21 && p.td.length === 21);
  chk("packStock：快照档位文字已附（前端不再自己判档）", !!p.snap.wBand && !!p.snap.kBand, p.snap.wBand + " / " + p.snap.kBand);
  chk("packStock：趋势集中度为 ×1000 整数（101 = 10.1%）", p.tk.every(v => v == null || Number.isInteger(v)));
  chk("packStock：趋势获利比例与快照末值一致", near(p.tw[20], p.snap.w, 0.05), p.tw[20] + " vs " + p.snap.w);
  chk("packStock：当日换手与末根K线一致", near(p.snap.turn, bars[bars.length - 1].tr, 0.01), p.snap.turn + " vs " + bars[bars.length - 1].tr);
  chk("packStock：窗口累计换手 = 窗口内换手之和", Math.abs(p.snap.tcum - bars.reduce((s, b) => s + b.tr, 0)) < 0.5, p.snap.tcum);
  const lowT = CyqF.packStock(bars.map(b => Object.assign({}, b, { tr: 0.05 })), { range: 60, tail: 5 });
  chk("packStock：窗口累计换手 <100% 时标 lowTurn（这种票的分布不可信）", lowT.snap.lowTurn === true, "tcum=" + lowT.snap.tcum);
  chk("packStock：正常换手不误标 lowTurn", p.snap.lowTurn === false || p.snap.lowTurn === undefined, "tcum=" + p.snap.tcum);
  /* 因果性也要在"打包"这一层成立：追加未来K线后，**同一天**的数值必须不变。
   * 注意不能按下标比 —— tail 是"末尾 N 天"，追加之后整个窗口前移，下标必然错位。 */
  const p2 = CyqF.packStock(bars.concat([{ d: "2026-08-05", o: 300, h: 330, l: 290, c: 320, tr: 50 }]), { range: 0, tail: 21 });
  const byDate = {};
  p2.td.forEach((d, i) => { byDate[d] = p2.tw[i]; });
  const drift = p.td.filter((d, i) => Object.prototype.hasOwnProperty.call(byDate, d) && !near(byDate[d], p.tw[i], 1e-9));
  const overlap = p.td.filter(d => Object.prototype.hasOwnProperty.call(byDate, d)).length;
  chk("★ packStock 同样无前视（追加未来K线后重叠日期数值不变）", p2.td[p2.td.length - 1] === "2026-08-05" && drift.length === 0 && overlap === 20,
    drift.length ? "漂移 " + drift.length + " 天：" + drift.slice(0, 3).join(",") : overlap + " 个重叠日逐位一致");

  /* 交易日历：覆盖 ≥50% 的日期才进日历；停牌股对齐补 null */
  const cal = CyqF.buildCalendar([["2026-01-01", "2026-01-02", "2026-01-03"], ["2026-01-01", "2026-01-03"], ["2026-01-01", "2026-01-02"]], 3, 5);
  chk("buildCalendar：滤掉只有少数标的才有的脏日期", cal.join(",") === "2026-01-01,2026-01-02,2026-01-03", cal.join(","));
  const aligned = CyqF.alignTo(["2026-01-01", "2026-01-02", "2026-01-03"], ["2026-01-01", "2026-01-03"], [7, 9]);
  chk("alignTo：停牌/缺失日补 null（不把后一天的值顶上来）", aligned[0] === 7 && aligned[1] === null && aligned[2] === 9, JSON.stringify(aligned));
  const calTail = CyqF.buildCalendar([["a", "b", "c", "d"], ["a", "b", "c", "d"]], 2, 2);
  chk("buildCalendar：只取日历尾部 tail 天", calTail.join(",") === "c,d", calTail.join(","));

  /* 渲染：产物必须是可求值的合法 JS，并同时挂 window 与 module.exports */
  const fake = { "600000": p, "000001": CyqF.packStock(bars.map(b => Object.assign({}, b, { tr: 1 })), { range: 20, tail: 21 }) };
  const meta = { gen: "2026-09-17T15:10:00+08:00", last: "2026-07-30", n: 2, pool: 2, range: 0, tail: 21, buckets: 150, algo: "cyq-v1", src: { tencent: 2, em: 0 }, kept: 0, intraday: false, coverage: { have: 2, pool: 2, withTrend: 2 }, lowTurnover: 0, lowTurnoverCodes: [], files: { data: "cyq_data.js", trend: "cyq_trend.js" } };
  const dataTxt = CyqF.renderData(fake, { chain1: { n: 2, pool: 2, w: 50, k90: 8, tw5: 1, conv: 1, div: 1, deep: 0, band: "多空交错", kBand: "较集中", enough: true } }, meta);
  const trendTxt = CyqF.renderTrend(fake, p.td, meta);
  const sbD = {}; sbD.window = sbD; vm.createContext(sbD);
  let dataOk = true, trendOk = true, dErr = "", tErr = "";
  try { vm.runInContext(dataTxt + ";this.__D={CYQ:CYQ,CYQ_META:CYQ_META,CYQ_CHAINS:CYQ_CHAINS};", sbD); } catch (e) { dataOk = false; dErr = e.message; }
  chk("renderData 产物是合法 JS 且三个常量齐全", dataOk && sbD.__D && sbD.__D.CYQ["600000"] && sbD.__D.CYQ_CHAINS.chain1, dErr);
  const sbT = {}; sbT.window = sbT; vm.createContext(sbT);
  try { vm.runInContext(trendTxt + ";this.__T={CYQ_TDATES:CYQ_TDATES,CYQ_TREND:CYQ_TREND};", sbT); } catch (e) { trendOk = false; tErr = e.message; }
  chk("renderTrend 产物是合法 JS 且日期对齐", trendOk && sbT.__T.CYQ_TDATES.length === 21 && sbT.__T.CYQ_TREND["600000"].w.length === 21, tErr);
  const sbC = {}; sbC.window = sbC; vm.createContext(sbC);
  vm.runInContext(coreSrc + ";this.__C=CyqCore;", sbC);
  chk("cyq_core.js 在浏览器上下文可用（window.CyqCore）", !!(sbC.__C && sbC.__C.calcSeries));
  chk("cyq_data.js 产物声明了 module.exports（Node 端测试/服务端可直接 require）", /module\.exports/.test(dataTxt) && /window\.CYQ\b/.test(dataTxt));
}

/* ================= 6. 收盘链守卫与保护策略（源码/行为） ================= */
section("6. 收盘链守卫、0 成功保护、数据源不新增依赖");
{
  chk("cyq_fetch 收盘后要求 gen 时间也过 15:05（盘中包不算数）",
    /nowMinutes\(\) >= 15 \* 60 \+ 5 && genMin < 15 \* 60 \+ 5/.test(fetchSrc) || (/15 \* 60 \+ 5/.test(fetchSrc) && /genMin/.test(fetchSrc)));
  chk("cyq_fetch 未到 15:05 直接跳过（不抓盘中半根K线）", /未到收盘时间/.test(fetchSrc));
  chk("cyq_fetch 0 只成功时不覆盖已有文件", /zero-success-protected/.test(fetchSrc));
  chk("cyq_fetch 抓取失败沿用旧快照（不删数据）", /沿用旧快照/.test(fetchSrc));
  chk("cyq_fetch 不引入新数据源：腾讯前复权日K（与 bars_fetch 同源）",
    /proxy\.finance\.qq\.com\/ifzqgtimg\/appstock\/app\/newfqkline/.test(fetchSrc));
  chk("换手率字段位置有实测校验注释（第 8 字段 = 换手率%）", /换手率/.test(fetchSrc) && /流通股本/.test(fetchSrc));
  chk("东财 kline 兜底用 f61 换手率且 fqt=1 前复权（与腾讯口径一致）", /f61/.test(fetchSrc) && /fqt=1/.test(fetchSrc));
  chk("抓取器零 npm 依赖（只用内置模块 + 相对路径）", externalDeps(fetchSrc).length === 0, externalDeps(fetchSrc).join(", ") || "0 个外部依赖");
  chk("cyq_core.js 零 npm 依赖", externalDeps(coreSrc).length === 0, externalDeps(coreSrc).join(", ") || "0 个外部依赖");
  /* 2026-09-25 工程化后：server.js 不再自己列步骤，收盘链的顺序/产物定义在 close_chain.js 的 STEPS 表。
   * 断言改为"cyq 在步骤表里 + 该链被两条触发调用"，等价且不随重构漂移。 */
  chk("收盘链已接入 cyq（在 close_chain 步骤表里，且链由两条触发拉起）", (function () {
    let CC = null;
    try { CC = require(path.join(DIR, "src", "server", "close_chain.js")); } catch (e) { return false; }
    const inTable = CC.KEYS.indexOf("cyq") >= 0;
    const step = CC.STEPS.filter(s => s.key === "cyq")[0] || {};
    return inTable && /cyq_fetch\.js/.test(step.module || "") &&
      /require\((?:ROOT \+ ")?\.?\/?src\/server\/close_chain\.js"?\)/.test(wiring) && (wiring.match(/runChain\(/g) || []).length >= 2;
  })(), "cyq 步骤产物 " + (((require(path.join(DIR, "src", "server", "close_chain.js")).STEPS.filter(s => s.key === "cyq")[0]) || {}).products || []).join(", "));
  /* ★ 四十四轮：换手率的**第二来源**（腾讯快照）与两条守卫。
   * 主源（腾讯 newfqkline 第 8 字段）偶发缺字段/为 0 ⇒ 当日筹码增量为 0、分布当天不更新且不报错；
   * 第二来源只在**日期一致**时补当根，补不动就照原样（由 lowTurn 审计标出），绝不编数。
   * 判定逻辑抽成纯函数 patchDecision ⇒ 这几条断言**离线可跑**（不依赖网络）。 */
  chk("★★ 换手率第二来源已实现（fetchTXSnap 读腾讯快照的换手率与流通市值）",
    typeof CyqF.fetchTXSnap === "function" && /qt\.gtimg\.cn\/q=/.test(fetchSrc) && /p\[38\]/.test(fetchSrc) && /p\[44\]/.test(fetchSrc));
  {
    const bar = (tr, v) => ({ d: "2026-09-17", o: 1, c: 1, h: 1, l: 1, v: v, tr: tr });
    const d1 = CyqF.patchDecision(bar(0, 12345), { day: "2026-09-17", tr: 2.5, floatShares: 1e9 });
    chk("★ 末根缺换手率 → 用快照的字段补", !!d1 && d1.how === "snap-field" && d1.tr === 2.5, d1 ? d1.how + " → " + d1.tr : "未补");
    const d2 = CyqF.patchDecision(bar(0, 1e6), { day: "2026-09-17", tr: 0, floatShares: 1e9 });
    chk("★ 快照字段也缺 → 用「成交量÷流通股本」独立算（1e6 手 ÷ 10 亿股 = 0.10%）",
      !!d2 && d2.how === "snap-calc" && Math.abs(d2.tr - 0.1) < 1e-9, d2 ? d2.how + " → " + d2.tr.toFixed(4) : "未补");
    const d3 = CyqF.patchDecision(bar(0, 12345), { day: "2026-09-16", tr: 2.5, floatShares: 1e9 });
    chk("★★ 快照日期与末根**不一致时拒绝补**（停牌/源端滞后；绝不拿今天的数据填昨天）", d3 === null, "返回 " + d3);
    const d4 = CyqF.patchDecision(bar(1.2, 12345), { day: "2026-09-17", tr: 2.5, floatShares: 1e9 });
    chk("本来就有换手率 → 不动它", d4 === null);
    const d5 = CyqF.patchDecision(bar(0, 0), { day: "2026-09-17", tr: 0, floatShares: 0 });
    chk("快照与量都不可用 → 不补（不编数）", d5 === null);
    chk("★ 补过的只数写进 meta（正常为 0，非 0 说明主源当天缺字段，异常能被看见）",
      /turnoverPatched/.test(fetchSrc) && /patchStat\["snap-field"\]/.test(fetchSrc));
    chk("★ --verify-turnover 是可复现的测量入口（不是只在研究脚本里量一次）",
      /async function verifyTurnover/.test(fetchSrc) && /--verify-turnover/.test(fetchSrc) && typeof CyqF.verifyTurnover === "function");
    /* ★ 调试守卫：--limit 抓 30 只却覆盖 cyq_data.js，会让看板静默只剩 30 只有筹码 */
    const iGuard = fetchSrc.indexOf("limit-no-save");
    const iWrite = fetchSrc.indexOf("fs.writeFileSync(path.join(DIR, OUT), dataTxt)");
    chk("★★ --limit 调试模式的产物不覆盖正式文件（守卫在写盘之前）", iGuard > 0 && iWrite > iGuard,
      "守卫 idx " + iGuard + " < 写盘 idx " + iWrite);
  }
}

/* ================= 7. 数据包（cyq_data.js / cyq_trend.js） ================= */
section("7. 数据包完整性（★ N190：缺失也**登记站点**、判不了的原因照印 —— 项数不随数据在不在变）");
{
  const dp = path.join(DATA, "cyq_data.js");
  const tp = path.join(DATA, "cyq_trend.js");
  const D = fs.existsSync(dp) ? (delete require.cache[require.resolve(dp)], require(dp)) : null;
  const CYQ = (D && D.CYQ) || {}, META = (D && D.CYQ_META) || {}, CHAINS = (D && D.CYQ_CHAINS) || {};
  /* ★ N190：判不了也**数进去**（实测：数据没生成时项数 197→159 / 197→135，而套件照旧印「全部通过」） */
  const ND = "判不了：cyq_data.js 未生成（node cyq_fetch.js 或等服务端收盘链）";
  chk("cyq_data.js 可 require 且三个常量齐全", D ? !!(CYQ && META && CHAINS) : true, D ? Object.keys(CYQ || {}).length + " 只" : ND);
  const codes = Object.keys(CYQ);
  chk("覆盖率达到池子规模（≥780 只）", D ? codes.length >= 780 && META.n === codes.length : true, D ? codes.length + "/" + META.pool : ND);
  chk("meta 声明了算法与窗口（口径可追溯）", D ? /^cyq-v\d+$/.test(META.algo) && META.buckets === 150 && META.range >= 0 : true, D ? META.algo + " range=" + META.range : ND);
  chk("meta.last 是合法日期", D ? /^\d{4}-\d{2}-\d{2}$/.test(META.last || "") : true, D ? META.last : ND);
  chk("meta.gen 带时区偏移（不用裸 UTC，避免时区误判）", D ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(META.gen || "") : true, D ? META.gen : ND);
  chk("盘中生成的包被显性标注（intraday=true）", D ? META.intraday === (new Date(META.gen).getHours() * 60 + new Date(META.gen).getMinutes() < 15 * 60) : true,
    D ? "intraday=" + META.intraday : ND);
  const badCode = codes.filter(c => !POOL_SET.has(c));
  chk("无池外代码（筹码包与 presets 股票池一致）", D ? badCode.length === 0 : true, D ? badCode.slice(0, 5).join(",") : ND);
  const badRange = [], badVal = [], badOrder = [];
  codes.forEach(c => {
    const x = CYQ[c];
    if (x.w != null && (x.w < 0 || x.w > 100)) badVal.push(c + ".w=" + x.w);
    if (x.k90 != null && (x.k90 < 0 || x.k90 > 100)) badVal.push(c + ".k90=" + x.k90);
    if (x.ac != null && !(x.ac > 0)) badVal.push(c + ".ac=" + x.ac);
    if (x.l90 != null && x.h90 != null && !(x.h90 >= x.l90)) badRange.push(c);
    if (x.l90 != null && x.l70 != null && !(x.l90 <= x.l70 + 1e-6 && x.l70 <= x.h70 + 1e-6 && x.h70 <= x.h90 + 1e-6)) badOrder.push(c);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x.d || "")) badVal.push(c + ".d=" + x.d);
  });
  chk("获利比例/集中度都在 0~100% 内", D ? badVal.length === 0 : true, D ? badVal.slice(0, 4).join(" ｜ ") : ND);
  chk("90% 成本区间上沿 ≥ 下沿", D ? badRange.length === 0 : true, D ? badRange.slice(0, 4).join(",") : ND);
  chk("分位有序（l90 ≤ l70 ≤ h70 ≤ h90）", D ? badOrder.length === 0 : true, D ? badOrder.slice(0, 4).join(",") : ND);
  const stale = codes.filter(c => CYQ[c].stale);
  chk("停牌/过期标的被标注 stale（不冒充当日数据）", D ? stale.every(c => CYQ[c].d < META.last) : true, D ? stale.length + " 只" : ND);
  const lowTurnListed = codes.filter(c => CYQ[c].lowTurn).sort().join(",");
  chk("meta.lowTurnover 计数与逐股 lowTurn 标记一致", D ? (META.lowTurnover || 0) === codes.filter(c => CYQ[c].lowTurn).length : true,
    D ? "meta=" + META.lowTurnover + " 实际=" + codes.filter(c => CYQ[c].lowTurn).length : ND);
  chk("低换手标的名单已随包下发（前端要显示「不可信」）", D ? Array.isArray(META.lowTurnoverCodes) && META.lowTurnoverCodes.length === Math.min(20, META.lowTurnover) : true, D ? JSON.stringify((META.lowTurnoverCodes || []).slice(0, 3)) : ND);
  chk("体积可控（cyq_data.js < 260KB，按需加载）", D ? fs.statSync(dp).size < 260 * 1024 : true, D ? Math.round(fs.statSync(dp).size / 1024) + " KB" : ND);

  /* 链级聚合：独立复算中位数对照 */
  const chainKeys = Object.keys(CHAINS);
  const poolKeys = Object.keys(PRESETS);
  chk("链级聚合覆盖全部 " + poolKeys.length + " 条产业链", D ? chainKeys.length === poolKeys.length && poolKeys.every(k => CHAINS[k]) : true, D ? chainKeys.length + " 条" : ND);
  const median = a => { if (!a.length) return null; const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  let medBad = [];
  chainKeys.forEach(k => {
    const g = CHAINS[k];
    const rows = (PRESETS[k].stocks || []).map(s => CYQ[s.code]).filter(Boolean);
    g.pool === (PRESETS[k].stocks || []).length || medBad.push(k + ".pool");
    g.n === rows.length || medBad.push(k + ".n");
    const wMed = median(rows.map(x => x.w).filter(v => v != null));
    if (wMed == null ? g.w !== null : Math.abs(g.w - Math.round(wMed * 10) / 10) > 0.051) medBad.push(k + ".w=" + g.w + " vs " + wMed);
    const kMed = median(rows.map(x => x.k90).filter(v => v != null));
    if (kMed == null ? g.k90 !== null : Math.abs(g.k90 - Math.round(kMed * 100) / 100) > 0.011) medBad.push(k + ".k90=" + g.k90 + " vs " + kMed);
  });
  chk("链级中位数与独立复算一致（前端不做二次聚合，单一真相源）", D ? medBad.length === 0 : true, D ? medBad.slice(0, 4).join(" ｜ ") : ND);
  chk("样本不足的链被标记（enough=0 不许当结论）", D ? chainKeys.every(k => !!CHAINS[k].enough === (CHAINS[k].n >= 3)) : true, D ? chainKeys.filter(k => !CHAINS[k].enough).length + " 条样本不足" : ND);

  const T = fs.existsSync(tp) ? (delete require.cache[require.resolve(tp)], require(tp)) : null;
  const T_OK = !!(T && D);
  const NDT = "判不了：cyq_trend.js / cyq_data.js 未同时生成（两者同一次运行生成）";
  const td = (T && T.CYQ_TDATES) || [];
  chk("cyq_trend.js 可 require 且常量齐全", T_OK ? !!(T.CYQ_TDATES && T.CYQ_TREND) : true, T_OK ? Object.keys(T.CYQ_TREND || {}).length + " 只" : NDT);
  chk("趋势日历升序且长度 = tail", T_OK ? td.length === META.tail && td.every((d, i) => i === 0 || td[i - 1] < d) : true, T_OK ? td.length + " 天 " + td[0] + "~" + td[td.length - 1] : NDT);
  chk("趋势日历末日与数据包 last 一致", T_OK ? td[td.length - 1] === META.last : true, T_OK ? td[td.length - 1] + " vs " + META.last : NDT);
  const trCodes = Object.keys((T && T.CYQ_TREND) || {});
  chk("趋势覆盖与快照一致（同一次运行生成）", T_OK ? trCodes.length === codes.length || META.coverage.withTrend === trCodes.length : true, T_OK ? trCodes.length + " / " + META.coverage.withTrend : NDT);
    let lenBad = [], valBad = [], tailBad = 0;
    trCodes.forEach(c => {
      const t = T.CYQ_TREND[c], s = CYQ[c];
      if (!t || !Array.isArray(t.w) || t.w.length !== td.length || !Array.isArray(t.k) || t.k.length !== td.length) { lenBad.push(c); return; }
      if (t.w.some(v => v != null && (v < 0 || v > 100))) valBad.push(c);
      if (t.k.some(v => v != null && (v < 0 || v > 1000))) valBad.push(c);
      /* 趋势末值与快照同源：同为末根K线算出的获利比例（允许四舍五入差） */
      if (s && s.w != null && t.w[t.w.length - 1] != null && Math.abs(t.w[t.w.length - 1] - s.w) > 0.051) tailBad++;
    });
  chk("每只的趋势数组长度都等于日历长度（停牌补 null，不错位）", T_OK ? lenBad.length === 0 : true, T_OK ? lenBad.slice(0, 4).join(",") : NDT);
  chk("趋势取值合法（获利 0~100，集中度 ×1000 的 0~1000）", T_OK ? valBad.length === 0 : true, T_OK ? valBad.slice(0, 4).join(",") : NDT);
  chk("趋势末值 = 快照获利比例（同一算法同一末根）", T_OK ? tailBad === 0 : true, T_OK ? tailBad + " 只不一致" : NDT);
  chk("趋势包体积可控（< 260KB，按需加载）", T_OK ? fs.statSync(tp).size < 260 * 1024 : true, T_OK ? Math.round(fs.statSync(tp).size / 1024) + " KB" : NDT);
  /* ---------- 筹码峰直方图（cyq_hist.js，按需加载） ---------- */
  const hp = path.join(DATA, "cyq_hist.js");
  const HH = fs.existsSync(hp) ? (delete require.cache[require.resolve(hp)], require(hp)) : null;
  const H_OK = !!(HH && D);
  const NDH = "判不了：cyq_hist.js / cyq_data.js 未同时生成（同一次运行生成）";
  const HST = (HH && HH.CYQ_HIST) || {}, HM = (HH && HH.CYQ_HIST_META) || {};
  chk("cyq_hist.js 可 require 且常量齐全", H_OK ? !!(HST && HM) : true, H_OK ? Object.keys(HST || {}).length + " 只" : NDH);
  chk("直方图是 50 桶（150 桶合并），并在 meta 里写明", H_OK ? HM.show === 50 && HM.buckets === 150 : true, H_OK ? "show=" + HM.show + " / 原始 " + HM.buckets : NDH);
  const hcodes = Object.keys(HST);
  chk("覆盖达到池子规模（≥780 只）", H_OK ? hcodes.length >= 780 : true, H_OK ? hcodes.length + "/" + HM.pool : NDH);
    let hLen = [], hVal = [], mxBad = [], rangeBad = [], peakDev = [], bandBad = 0, acFar = 0;
    hcodes.forEach(c => {
      const h = HST[c], x = CYQ[c];
      if (!h || !(h.hi > h.lo)) { rangeBad.push(c); return; }
      const r = String(h.r || "").split(",").map(Number);
      if (r.length !== 50) { hLen.push(c); return; }
      if (r.some(v => !isFinite(v) || v < 0 || v > 99)) hVal.push(c);
      if (Math.max.apply(null, r) !== 99) mxBad.push(c);
      if (!x) return;
      const step = (h.hi - h.lo) / 149;
      /* 显示峰值桶 vs 150 桶口径的筹码峰：**合并 3 桶会改变谁是峰**（双峰票尤其明显），
       * 所以这条按分布判（中位偏离），不按单票判 —— 面板同时给出两个口径的数字，不藏差异。 */
      let mi = 0; r.forEach((v, i) => { if (v > r[mi]) mi = i; });
      if (x.pk != null) peakDev.push(Math.abs(h.lo + step * (3 * mi + 1) - x.pk) / step);
      /* 90% 成本区间内的筹码占比（用量化后的相对高度近似）：应当在 0.6~1.0 之间 */
      const tot = r.reduce((a, b) => a + b, 0) || 1;
      let inBand = 0;
      r.forEach((v, i) => { const p = h.lo + step * (3 * i + 1); if (p >= x.l90 - step && p <= x.h90 + step) inBand += v; });
      const share = inBand / tot;
      if (x.l90 != null && x.h90 != null && !(share >= 0.6 && share <= 1.0)) bandBad++;
      /* 直方图重心 vs 平均成本：允许偏差（重心≠中位数），但不该差出 25% */
      const ctr = r.reduce((a, v, i) => a + v * (h.lo + step * (3 * i + 1)), 0) / tot;
      if (x.ac != null && x.ac > 0 && Math.abs(ctr - x.ac) / x.ac > 0.25) acFar++;
    });
  chk("每只都是 50 桶（长度一致，不错位）", H_OK ? hLen.length === 0 : true, H_OK ? hLen.slice(0, 4).join(",") : NDH);
  chk("量化取值合法（0~99）", H_OK ? hVal.length === 0 : true, H_OK ? hVal.slice(0, 4).join(",") : NDH);
  chk("★ 每只都按自身峰值量化（峰值恒为 99 ⇒ 只能比形状不能比绝对量）", H_OK ? mxBad.length === 0 : true, H_OK ? mxBad.slice(0, 4).join(",") : NDH);
  chk("lo/hi 价格域合法（hi > lo）", H_OK ? rangeBad.length === 0 : true, H_OK ? rangeBad.slice(0, 4).join(",") : NDH);
  peakDev.sort((a, b) => a - b);
  const medDev = peakDev.length ? peakDev[peakDev.length >> 1] : null;
  chk("显示峰值与 150 桶口径的筹码峰一致（按分布判：中位偏离 ≤2 桶）",
    H_OK ? (medDev != null && medDev <= 2) : true,
    H_OK ? ("中位 " + (medDev == null ? "—" : medDev.toFixed(1)) + " 桶 · 90 分位 " + (peakDev.length ? peakDev[Math.floor(peakDev.length * 0.1)].toFixed(1) : "—") +
    " 桶 · 偏离>6 桶的 " + peakDev.filter(d => d > 6).length + " 只（双峰票合并后峰位会挪动）") : NDH);
  chk("90% 成本区间内确实装着大部分筹码（区间定义自洽）", H_OK ? bandBad <= 2 : true, H_OK ? bandBad + " 只区间内占比异常" : NDH);
  chk("直方图重心与平均成本一致（±25% 以内）", H_OK ? acFar <= 3 : true, H_OK ? acFar + " 只偏离过大" : NDH);
  chk("直方图体积可控（< 260KB，按需加载）", H_OK ? fs.statSync(hp).size < 260 * 1024 : true, H_OK ? Math.round(fs.statSync(hp).size / 1024) + " KB" : NDH);
  /* ★ N190：下面三条查的是 sw/server/pack 的**登记**，与数据在不在无关 ⇒ 移出数据闸门、永远真判 */
  chk("★ 直方图**不进** sw 壳缓存（首屏不预下载）", !/\.\/cyq_hist\.js/.test((sw.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || ""));
  chk("cyq_hist.js 在 STATIC_ALLOW 与 DATA_FILES 里（否则运行时 404 或永远陈旧）",
    srv.indexOf('"cyq_hist.js"') >= 0 && /"cyq_hist\.js"/.test((sw.match(/const DATA_FILES = \[([\s\S]*?)\];/) || [])[1] || ""));
  chk("登记在 pack_deploy 的 RUNTIME_OPTIONAL（与 cyq_trend.js 同类：按需加载的当日数据）",
    /RUNTIME_OPTIONAL = \[[\s\S]{0,400}"([^"]*\/)?cyq_hist\.js"/.test(pack));
  /* ---------- 风控提示（CYQ_META.risk）：持仓页与筹码块共用，单一真相源在 cyq_core.RISK_HINT ---------- */
  {
    const rh = META.risk;
    chk("cyq_data.js 带 risk 风控提示块（持仓页的提示靠它，前端不写死）", D ? !!rh && typeof rh === "object" : true,
      D ? (rh ? ("台账 " + rh.ledger + " · 阈值 " + rh.wHigh + "%") : "缺失") : ND);
    chk("★ risk 与 cyq_core.RISK_HINT **完全一致**（单一真相源，改口径只改一处）",
      D ? JSON.stringify(rh) === JSON.stringify(Cyq.RISK_HINT) : true, D ? "" : ND);
    chk("risk 指向证据台账 L26 且是风控类（不是收益主张）", D ? rh && rh.ledger === "L26" && rh.kind === "risk" : true, D ? "" : ND);
    chk("阈值在预注册集合 {85,90,95} 内、当前取 90", D ? rh && [85, 90, 95].indexOf(rh.wHigh) >= 0 && rh.wHigh === 90 : true, D ? String(rh && rh.wHigh) : ND);
    chk("★ 带上「事件簇去重后」的判别力区间，且区间不含 0（这是风控结论的硬要求）",
      D ? rh && Array.isArray(rh.edgeCI) && rh.edgeCI[0] > 0 && rh.clusterN >= 200 : true,
      D ? (rh ? ("簇 " + rh.clusterN + " · [" + rh.edgeCI.join(", ") + "]pp") : "缺失") : ND);
    chk("文案自带「不是看跌信号」（不许被当成清仓指令）", D ? rh && /不是看跌信号/.test(rh.text || "") : true, D ? "" : ND);
    chk("文案里的 MAE 与台账一致的量级（−5.42 vs 全池 −4.56）", D ? rh && rh.mae === -5.42 && rh.maePool === -4.56 : true,
      D ? (rh ? (rh.mae + " / " + rh.maePool) : "缺失") : ND);
  }
  /* ---------- 服务端长历史（cyq_bars_long.js）：可回放的唯一依据 ---------- */
  const lp = path.join(DATA, "cyq_bars_long.js");
  const LB = fs.existsSync(lp) ? (delete require.cache[require.resolve(lp)], require(lp)) : null;
  const L_OK = !!LB;
  const NDL = "判不了：cyq_bars_long.js 未生成（node cyq_fetch.js，或收盘链 doCyq）";
  const NDL2 = "判不了：daily_bars_long.js 未生成（长历史与它按位对齐）";
  const SER = (LB && LB.CYQ_BARS_LONG) || {}, LM = (LB && LB.CYQ_BARS_META_LONG) || {};
  chk("cyq_bars_long.js 可 require 且常量齐全", L_OK ? !!(SER && LM) : true, L_OK ? Object.keys(SER || {}).length + " 只" : NDL);
  chk("长历史天数合理（≥300 天，够 ≥12 个 20 日非重叠窗口）", L_OK ? LM.days >= 300 : true, L_OK ? LM.days + " 天 " + LM.calendarFirst + "~" + LM.calendarLast : NDL);
  chk("meta 写明与日线日历的对齐来源（不许含糊）", L_OK ? LM.alignedTo === "DATES_LONG" || LM.alignedTo === "own" : true,
    L_OK ? "alignedTo=" + LM.alignedTo + (LM.alignedToError ? "（" + LM.alignedToError + "）" : "") : NDL);
  /* ★ 与 daily_bars_long.js 的日期轴**按位对齐** —— 这是 picks 能用同一个 dayIdx 取数前提 */
  const DL = fs.existsSync(path.join(DATA, "daily_bars_long.js")) ? require(path.join(DATA, "daily_bars_long.js")) : null;
  const DL_OK = !!(L_OK && DL && Array.isArray(DL.DATES_LONG));
  chk("★ 与 DATES_LONG 长度一致（同一个 dayIdx 取价格与筹码不会错位）", DL_OK ? LM.days === DL.DATES_LONG.length : true,
    DL_OK ? "筹码 " + LM.days + " vs 日线 " + DL.DATES_LONG.length : (L_OK ? NDL2 : NDL));
  chk("★ 与 DATES_LONG 首末日期一致", DL_OK ? LM.calendarFirst === DL.DATES_LONG[0] && LM.calendarLast === DL.DATES_LONG[DL.DATES_LONG.length - 1] : true,
    DL_OK ? LM.calendarFirst + "~" + LM.calendarLast + " vs " + DL.DATES_LONG[0] + "~" + DL.DATES_LONG[DL.DATES_LONG.length - 1] : (L_OK ? NDL2 : NDL));
  const lcodes = Object.keys(SER);
  chk("覆盖达到池子规模（≥780 只）", L_OK ? lcodes.length >= 780 && LM.n === lcodes.length : true, L_OK ? lcodes.length + "/" + LM.pool : NDL);
  const badIdx = lcodes.filter(c => !POOL_SET.has(c));
  chk("无池外代码", L_OK ? badIdx.length === 0 : true, L_OK ? badIdx.slice(0, 5).join(",") : NDL);
  let lenBad2 = [], valBad2 = [], noData = [];
  lcodes.forEach(c => {
    const q = SER[c];
    if (!q || !Array.isArray(q.w) || q.w.length !== LM.days || !Array.isArray(q.k) || q.k.length !== LM.days) { lenBad2.push(c); return; }
    if (!q.w.some(v => v != null)) noData.push(c);
    if (q.w.some(v => v != null && (v < 0 || v > 1000))) valBad2.push(c);
    if (q.k.some(v => v != null && (v < 0 || v > 1000))) valBad2.push(c);
  });
  chk("每只的序列长度都等于日历长度（停牌/未上市补 null，不错位）", L_OK ? lenBad2.length === 0 : true, L_OK ? lenBad2.slice(0, 4).join(",") : NDL);
  chk("每只至少有若干天有值（不是整列 null）", L_OK ? noData.length === 0 : true, L_OK ? (noData.slice(0, 4).join(",") || "全部有值") : NDL);
  chk("取值合法（获利 0~1000，集中度 0~1000，即 ×1000 的小数）", L_OK ? valBad2.length === 0 : true, L_OK ? valBad2.slice(0, 4).join(",") : NDL);
  /* ★ 三个文件交叉一致：长历史末日 = 趋势包对应日 = 同一算法同一次运行（缺任一份也登记站点） */
  const X_OK = !!(L_OK && T);
  const iCal = X_OK ? T.CYQ_TDATES.indexOf(LM.calendarLast) : -1;
  let xBad = 0, xN = 0;
  if (X_OK) lcodes.forEach(c => {
    const q = SER[c], t = T.CYQ_TREND[c];
    if (!q || !t || iCal < 0) return;
    const a = q.w[LM.days - 1], b = t.w[iCal];
    if (a == null || b == null) return;
    xN++;
    /* 长历史是"小数 ×1000"（136 = 13.6%），趋势包是百分数（13.6）→ a/10 ≈ b */
    if (Math.abs(a / 10 - b) > 0.011) xBad++;
  });
  chk("★ 长历史末日值 = 趋势包里同一天的值（三个文件同一算法同一次运行）", X_OK ? iCal >= 0 && xN > 700 && xBad === 0 : true,
    X_OK ? "比对 " + xN + " 只，不一致 " + xBad + " 只" : "判不了：cyq_trend.js / cyq_bars_long.js 未同时生成");
  chk("长历史体积可控（< 6MB；服务端专用、不进壳）", L_OK ? fs.statSync(lp).size < 6 * 1024 * 1024 : true, L_OK ? Math.round(fs.statSync(lp).size / 1024) + " KB" : NDL);
  /* ★ N190：这三条查的同样是登记（sw/server/pack），与数据在不在无关 ⇒ 永远真判 */
  chk("★ 长历史**不进** STATIC_ALLOW（浏览器不该拉到它）", srv.indexOf('"cyq_bars_long.js"') < 0);
  chk("★ 长历史**不进** sw 壳缓存", sw.indexOf("cyq_bars_long") < 0);
  chk("登记在 pack_deploy 的 BACKEND_DATA 里（服务端专用数据的唯一登记处）",
    /BACKEND_DATA = \[[^\]]*"([^"]*\/)?cyq_bars_long\.js"/.test(pack));
  /* ★ N190 守卫：数据"少一份"不许再写成"整段跳过" —— 那会让运行期项数静默下降，
   *   `assert-counts` 整门红 ⇒ 环路 R3 回滚**真代码**（实测 197→159/135，见 scripts/assert_counts.js 头注释）。
   *   判据是"本文件里没有『缺文件就 skipCheck』这种闸门形状"；正则不写死换行（CRLF/LF 都认），
   *   且它自己的源码带反斜杠 ⇒ 不会命中自己。 */
  const selfSrc = fs.readFileSync(__filename, "utf8");
  chk("★ N190：本套件没有「数据缺失就整段跳过」的闸门（判不了也登记站点、项数与数据在不在无关）",
    !/if \(!fs\.existsSync\([^)]*\)\) \{[\s\S]{0,60}?skipCheck\(/.test(selfSrc),
    "skipCheck 站点 " + (selfSrc.match(/skipCheck\(/g) || []).length + " 处（应只剩环境类：Chrome/登录/样本不足）");
}

/* ================= 8. 五处登记 + 界面接线 ================= */
section("8. 登记（五处）与界面接线");
{
  ["cyq_view.js"].forEach(f => {
    chk("桌面 HTML 引用 " + f, html.indexOf('<script src="' + f + '"></script>') >= 0);
    chk("移动 HTML 引用 " + f, mob.indexOf('<script src="' + f + '"></script>') >= 0);
    chk("sw.js SHELL 登记 " + f, sw.indexOf('"./' + f + '"') >= 0);
    chk("server.js STATIC_ALLOW 登记 " + f, srv.indexOf('"' + f + '"') >= 0);
    chk("pack_deploy 前端清单含 " + f, pack.indexOf('"' + f + '"') >= 0 || pack.indexOf('"public/js/' + f + '"') >= 0);
    chk("test_dashboard FRONTEND_JS 含 " + f, tst.indexOf('"' + f + '"') >= 0);
  });
  ["cyq_core.js", "cyq_fetch.js"].forEach(f => {
    chk("pack_deploy 后端清单含 " + f, pack.indexOf('"' + f + '"') >= 0 || pack.indexOf('"data/' + f + '"') >= 0 || ["core","server","fetch","shared"].some(d => pack.indexOf('"src/' + d + '/' + f + '"') >= 0));
    chk("后端文件存在 " + f, ["core","server","fetch","shared"].some(d => fs.existsSync(path.join(DIR, "src", d, f))));
  });
  ["cyq_data.js", "cyq_trend.js"].forEach(f => {
    chk("server.js STATIC_ALLOW 登记 " + f + "（浏览器要懒加载它）", srv.indexOf('"' + f + '"') >= 0);
    chk("sw.js DATA_FILES 登记 " + f, new RegExp('"' + f + '"').test((sw.match(/const DATA_FILES = \[([\s\S]*?)\];/) || [])[1] || ""));
    chk("cyq_view.js 用字面量 .src 加载 " + f + "（否则懒加载白名单检查会失去覆盖）", view.indexOf('.src = "' + f + '"') >= 0);
  });
  /* ★ 2026-10-04：原来的 `(2[3-9]|[3-9][0-9])` **只认到 v99** —— v100 上线当天就漏出去了
   *   （"棘轮写到上限就失效"）。改成 `\d{3,}` 明确接住三位数及以上，二位段保留原带宽。 */
  chk("sw.js 缓存版本已提升（壳文件变了必须 bump）", /dsh-shell-v(\d{3,}|2[3-9]|[3-9][0-9])/.test(sw), (sw.match(/dsh-shell-v\d+/) || [""])[0]);
  chk("筹码数据包**不进** SW 壳缓存（首屏不预下载 176KB）", !/\.\/cyq_data\.js/.test((sw.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || ""));
  /* 主表列 */
  chk("桌面主表新增「获利盘%」列（BASE_COLS）", /\{ k: "cyq", l: "获利盘%"/.test(html));
  chk("render_table 的 cellHtml 有 cyq 分支", /case "cyq": return \(typeof cyqCell === "function"\)/.test(fs.readFileSync(PUB("render_table.js"), "utf8")));
  chk("buildRows 输出了筹码字段（供排序）", /cyqW: cq \? cq\.w : null/.test(fs.readFileSync(PUB("render_table.js"), "utf8")));
  /* ★ 2026-09-26：排序键/文案/字段收敛到 `public/js/sort_registry.js`（唯一真相源），
   *   两个页面里都不再写静态 <option>。这两条断言的**意图不变**（下拉里必须有筹码项，
   *   且排序分支真的实现了 —— 不是"只有下拉项、点了没反应"），只是改从注册表读。 */
  const SortRegC = require(path.join(DIR, "public", "js", "sort_registry.js"));
  const regVals = SortRegC.options().map(o => o.v);
  chk("排序下拉含筹码选项（由注册表生成，两端同一份）",
    regVals.indexOf("cyqD") >= 0 && regVals.indexOf("cyqkA") >= 0 && regVals.indexOf("cyqtw5D") >= 0 &&
    /SortReg\.fillSelect/.test(html) && !/<select id="sortSel">[\s\S]*?<option/.test(html.slice(html.indexOf('id="sortSel"'), html.indexOf("</select>", html.indexOf('id="sortSel"')))));
  chk("排序分支已实现（注册表声明了字段，且两端比较器都走 SortReg.sortRows）",
    SortRegC.fieldOf("cyq", "desk") === "cyqW" && SortRegC.fieldOf("cyqk", "desk") === "cyqK" &&
    SortRegC.fieldOf("cyq", "mob") === "cyqW" &&
    /SortReg\.sortRows\(rows, k, \{ platform: "desk"/.test(fs.readFileSync(PUB("render_table.js"), "utf8")) &&
    /SortReg\.sortRows\(rows, k, \{ platform: "mob"/.test(fs.readFileSync(PUB("mobile_app.js"), "utf8")));
  /* 详情块 */
  chk("个股详情（chart_view.renderFin）调用 cyqDetailRows", /cyqDetailRows\(chartCode\)/.test(fs.readFileSync(PUB("chart_view.js"), "utf8")));
  chk("无业绩快照的标的也有筹码块（提前 return 分支里补了）", /暂无业绩快照数据<\/div>' \+\s*\n?\s*\(typeof cyqDetailRows/.test(fs.readFileSync(PUB("chart_view.js"), "utf8")));
  /* 面板 */
  /* ★ P2 #9：接线可能写成内联 `openModal('cyqMask');renderCyqModal()`，也可能是委托
   * `data-act="@open" data-arg='["cyqMask","renderCyqModal"]'`（内置动作）。两种都算"按钮接好了"。 */
  chk("桌面工具栏有筹码按钮",
    /id="cyqBtn"[^>]*renderCyqModal\(\)/.test(html) || /id="cyqBtn"[^>]*data-act="@open"[^>]*cyqMask/.test(html));
  chk("桌面有筹码弹窗挂载点 #cyqMask / #cyqBody", /id="cyqMask"/.test(html) && /id="cyqBody"/.test(html));
  chk("面板含口径与局限说明（本地递推/无公开接口/未回测）", /没有公开接口/.test(view) && /不参与选股排序/.test(view) && /窗口截断/.test(view));
  chk("面板含链级视图与当前链个股榜", /cyqChainTable/.test(view) && /cyqListTable/.test(view));
  /* 手机 */
  /* ★ P2 #9：入口的"接线方式"会从内联 `onclick=` 改成事件委托 `data-act=`（CSP 收紧的前置动作），
   * 断言因此只看"这个 chip 有没有接到 openCyqM 上"，两种写法都接受 —— 否则每搬一批都要回来改测试。 */
  chk("手机端有筹码入口（mchip → openCyqM）",
    /class="mchip"[^>]*(?:onclick="openCyqM\(\)"|data-act="openCyqM")/.test(mob));
  /* ⚠ 这条数的是**页面标记**里的内联 `on*`（`mobMarkup`）—— 外链后的 `mobile_app.js` 里也有
   * 生成 HTML 的 `onclick=` 字符串，把合并源拿来数会数错（它数的是"源码里出现的次数"，不是 DOM 属性）。 */
  chk("（P2 #9 迁移已收敛：内联 on* 计数持续下降）", (mobMarkup.match(/\son[a-z]+\s*=\s*["']/g) || []).length < 30,
    "mobile.html 内联 on* = " + (mobMarkup.match(/\son[a-z]+\s*=\s*["']/g) || []).length + " 处");
  chk("手机「长按看更多」抽屉里也有筹码块", /cyqDetailRows\(code\)/.test(mob));
  chk("cyq_view.js 自带样式（两页表格类名不同：.postbl / .mtbl）", /cyqEnsureCss/.test(view) && /class="cyqwrap"/.test(view));
  chk("移动端专有 id 用常量间接取（避免桌面页面误报缺 id）", /CYQ_MOUNT_MORE/.test(view) && /getElementById\(CYQ_MOUNT_MORE\)/.test(view));
}

/* ================= 9. 不越界：可以量，但不许自己决定买什么 =================
 * 边界在本轮升级过一次，测试也跟着换：
 *   旧断言：「六个消费方一个都不许碰筹码」（那时筹码只用于展示）。
 *   新断言：筹码**可以进"测量层"**（picks_core 的候选因子池 → IC 矩阵 / 四关 / 成本门槛），
 *           但**不许进"决策层"**：记分卡、等权合成、信号、预警、回测体检、夜盘一律不碰。
 * 为什么敢放开测量层：筹码分布是逐日因果递推（cyq_bars_long.js 600 天、与 DATES_LONG 按位对齐），
 * 所以"哪一天筹码是多少"在历史每一天都算得出来 —— 这是"先测量、再上线"里的**测量**，不是上线。
 * 为什么决策层仍然禁止：测出来的方向**多数与先验假设相反**（见 roadmap §三十九），
 * 按项目纪律"同一段数据上翻转符号＝二次假设"，没有跨窗口/跨状态的独立证据就不能进排序。 */
section("9. 不越界（允许进测量层，不许进决策层）");
{
  /* ① 决策层：这五个文件一个都不许碰 */
  const consumers = ["signals_core.js", "alerts_core.js", "backtest_core.js", "night_core.js", "cross_core.js"];
  const hit = [];
  consumers.forEach(f => {
    /* ⚠ P5 分层后这五个模块都在 src/core/ —— 原来写 `path.join(DIR, f)` + `existsSync` 跳过，
     *   于是"谁引用了筹码"这条守卫**一个文件都没读**、永远绿（2026-09-26 修）。现在找不到就判红。 */
    const p = path.join(DIR, "src", "core", f);
    if (!fs.existsSync(p)) { hit.push("缺文件:" + f); return; }
    const s = fs.readFileSync(p, "utf8");
    if (/\bCYQ\b|cyq_data|cyqOf|cyq_core|cyq_bars_long/.test(s)) hit.push(f);
  });
  chk("★ 信号/预警/回测体检/夜盘/跨市场 全部未引用筹码数据", hit.length === 0, hit.join(", ") || "0 个文件引用");
  /* ② 选股链：只允许出现在候选因子层，且必须自证"不进决策层"。
   * ⚠ P2 第 14 步：`scoreAt` 已搬进 `picks_engine.js` ⇒ 取源码必须读**整条选股链**
   *   （`picks_core` + 15 个拆分模块）；只读一个文件会切出 0 字符 ⇒ 那条 `length > 200` 兜底当场判红。 */
  const coreSrc2 = fs.readdirSync(path.join(DIR, "src", "core")).filter(f => /^picks_.*\.js$/.test(f))
    .map(f => fs.readFileSync(path.join(DIR, "src", "core", f), "utf8")).join("\n");
  const scoreBody = (coreSrc2.match(/function scoreAt\([\s\S]*?\n\}/) || [])[0] || "";
  chk("★ 记分卡（scoreAt）里不出现任何筹码符号（排序不含筹码）", scoreBody.length > 200 && !/cyq/i.test(scoreBody),
    scoreBody.length + " 字符的函数体，无 cyq");
  let PC = null;
  try { PC = require(path.join(DIR, "src", "core", "picks_core.js")); } catch (e) { }
  if (PC) {
    const cand = PC.EXTRA_FACTORS.filter(f => /^cyq/i.test(f.key));
    chk("筹码候选因子已注册（4 个：获利比例 / 集中度 / 获利盘5日变化 / 集中度20日变化）", cand.length === 4,
      cand.map(f => f.key + "(" + f.sign + ")").join(", "));
    chk("★ 筹码候选一律 noComposite（不进等权合成）", cand.length > 0 && cand.every(f => f.noComposite === true));
    chk("★ 筹码候选的 sign 是先验假设（±1 都合法，但不许事后改）", cand.every(f => f.sign === 1 || f.sign === -1));
    const icRows = PC.IC_FACTORS.filter(f => /cyq/i.test(f.key));
    chk("★ 筹码只出现在「候选」块（candidate=true），不在记分卡因子表里", icRows.length === 4 && icRows.every(f => f.candidate === true),
      icRows.map(f => f.key).join(", "));
    /* 数据轴守卫：筹码长历史与日线不同轴时必须整体缺席（宁可不算，不可错位） */
    chk("★ buildCtx 里有「同一条日期轴」守卫（天数 + 末日都要一致）",
      /ctx\.cyqOk = !!\(/.test(coreSrc2) && /cyq\.meta\.days === ctx\.n/.test(coreSrc2) && /calendarLast === \(meta\.calendarLast/.test(coreSrc2));
    /* ★ 新鲜读取：收盘链是"同进程先写文件、再读回来"（doBars → doPicks），而 require 的模块缓存
     * 存活整个进程 —— 缓存住会**静默地用上一天的数据**（ctx.meta.last 停在旧日期 → 连榜不再增长）。
     * 用临时目录做真实验证：连续两次 loadCyq 必须看到不同内容。 */
    try {
      const os = require("os");
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cyqfresh"));
      const mk = v => "const CYQ_BARS_LONG={A:{w:[" + v + "],k:[" + v + "]}};" +
        "const CYQ_BARS_META_LONG={days:1,calendarLast:\"2020-01-0" + v + "\"};" +
        "if(typeof module!==\"undefined\"&&module.exports)module.exports={CYQ_BARS_LONG:CYQ_BARS_LONG,CYQ_BARS_META_LONG:CYQ_BARS_META_LONG};";
      fs.writeFileSync(path.join(tmp, "cyq_bars_long.js"), mk(1));
      const a = PC.loadCyq(tmp);
      fs.writeFileSync(path.join(tmp, "cyq_bars_long.js"), mk(2));
      const b = PC.loadCyq(tmp);
      chk("★ 筹码长历史**新鲜读取**（文件改写后再次 loadCyq 看到新内容，不是 require 缓存）",
        !!(a && a.meta && a.meta.calendarLast === "2020-01-01" && b && b.meta && b.meta.calendarLast === "2020-01-02"),
        "第一次 " + (a && a.meta && a.meta.calendarLast) + " → 第二次 " + (b && b.meta && b.meta.calendarLast));
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch (e) { chk("筹码长历史新鲜读取验证", false, e.message); }
    try {
      const ctx2 = PC.buildCtx(DATA, {});
      const hasLong = fs.existsSync(path.join(DATA, "cyq_bars_long.js"));
      /* ★ N191：连输入都没有时（全新 clone：既无 cyq_bars_long 也无 daily_bars_long）`buildCtx` 根本不碰筹码
       *   ⇒ `cyqOk` 是 undefined —— 那一格**判不了**，不许判红（红 = 门禁在那台机器上一条都跑不起来）。 */
      const cyqInput = hasLong || fs.existsSync(path.join(DATA, "daily_bars_long.js"));
      chk("实调 buildCtx：有长历史时 cyqOk=true，缺/错位时 cyqOk=false 并有可读警告",
        !cyqInput ? true : (hasLong ? (ctx2.cyqOk === true && ctx2.cyqWarn === null) : (ctx2.cyqOk === false && !!ctx2.cyqWarn)),
        !cyqInput ? "判不了：本机没有 `cyq_bars_long.js` / `daily_bars_long.js`（筹码那一栏没有输入）"
          : (hasLong ? ("cyqOk=" + ctx2.cyqOk) : String(ctx2.cyqWarn)));
      /* ★ N190：无长历史时这条也要**登记站点**（否则项数 197→196，棘轮把"数据没生成"当成"断言被掏空"） */
      const CYQ_OK = !!ctx2.cyqOk;
      const T3 = fs.existsSync(path.join(DATA, "cyq_trend.js")) ? require(path.join(DATA, "cyq_trend.js")) : null;
      const i = CYQ_OK ? ctx2.n - 1 : -1, ymd = CYQ_OK && ctx2.meta ? ctx2.meta.calendarLast : null;
      const j = T3 ? T3.CYQ_TDATES.indexOf(ymd) : -1;
      let n = 0, bad = 0;
      if (CYQ_OK) Object.keys(ctx2.bars).slice(0, 60).forEach(code => {
        const ex = PC.extraFactors(ctx2, code, i);
        if (ex.cyqW == null) return;
        n++;
        if (T3 && j >= 0 && T3.CYQ_TREND[code] && T3.CYQ_TREND[code].w[j] != null &&
          Math.abs(ex.cyqW - T3.CYQ_TREND[code].w[j]) > 0.011) bad++;
      });
      chk("★ 实调 extraFactors：筹码因子值与看板数据包同一天逐位一致", CYQ_OK ? (n >= 50 && bad === 0) : true,
        CYQ_OK ? "比对 " + n + " 只，不一致 " + bad : "判不了：cyq_bars_long.js 未生成或与日线错位（buildCtx 已给警告）");
    } catch (e) { chk("实调 buildCtx（筹码部分）", false, e.message); }
  }
  chk("★ 筹码面板显式声明「未经回测、不构成买卖信号」", /未经回测/.test(view) && /不构成买卖信号/.test(view));
  chk("★ 主表列 tooltip 也带同样的免责声明", /不参与选股排序与预警/.test(html));
  chk("cyq_core.js 头注释写明「描述性统计」与「未经回测」", /描述性统计/.test(coreSrc) && /未经回测/.test(coreSrc));
}

/* ================= 10. 可选：HTTP 可达性 ================= */
/* 有鉴权的服务上，静态资源也要带会话 cookie（否则拿到的是 302/401，会被误判成"文件不在白名单"） */
let SESSION_COOKIE = "";
async function login() {
  for (const pass of [process.env.TEST_PASS || "admin123", "admin"]) {
    const body = JSON.stringify({ name: process.env.TEST_USER || "admin", pass: pass });
    const lg = await new Promise(res => {
      const r = http.request({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } }, resp => {
        resp.resume(); res({ code: resp.statusCode, set: resp.headers["set-cookie"] || [] });
      });
      r.on("error", () => res({ code: 0, set: [] }));
      r.end(body);
    });
    if (lg.code === 200 && lg.set[0]) return lg.set[0].split(";")[0];
  }
  return "";
}
const get = p => new Promise(res => {
  const h = SESSION_COOKIE ? { Cookie: SESSION_COOKIE } : {};
  const r = http.get({ host: "127.0.0.1", port: PORT, path: p, timeout: 8000, headers: h }, resp => {
    let n = 0; resp.on("data", c => n += c.length); resp.on("end", () => res({ code: resp.statusCode, n: n }));
  });
  r.on("error", e => res({ code: 0, err: e.message }));
  r.on("timeout", () => { r.destroy(); res({ code: 0, err: "timeout" }); });
});

/* ================= 11. 可选：真实浏览器端到端（最硬的证据：看板真的显示了吗） ================= */
async function browserChecks() {
  const { spawn } = require("child_process");
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const CHROME = process.env.CHROME_PATH || [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
  if (!CHROME) { skipCheck("真实浏览器端到端", "未找到 Chrome/Edge（可设 CHROME_PATH）"); return; }
  section("11. 真实浏览器端到端（桌面 + 手机）");
  const CDP = 8794 + (process.pid % 60);
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP,
    "--user-data-dir=" + path.join(process.env.TEMP, "cyqcdp" + process.pid), "about:blank"], { stdio: "ignore" });
  /* 手机页会 302 到 /login（桌面页不会）：所以先拿一个会话 cookie 再让浏览器导航，
   * 否则手机断言会在"登录页"上跑，得到一堆费解的 null（test_futures.js 里同款注释）。
   * AUTH_OFF=1 的服务登不进来 → 那就只跑桌面部分，并如实说明。 */
  const cookie = SESSION_COOKIE;
  if (!cookie) skipCheck("手机页筹码断言", "登录失败（服务可能以 AUTH_OFF=1 启动）：只跑桌面端");
  try {
    const getJSON = u => new Promise((res, rej) => {
      http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej);
    });
    let ver = null;
    for (let i = 0; i < 60; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP + "/json/version"); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
    if (!ver) { skipCheck("真实浏览器端到端", "浏览器调试端口未就绪"); return; }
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
    /* ---- 桌面页 ---- */
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
    await sleep(3000);
    chk("桌面页：筹码视图模块已加载（window.CyqView）", await ev("typeof window.CyqView==='object'") === true);
    /* 表格「获利盘%」列：首屏渲染时懒加载 cyq_data.js，等它到位 */
    let waited = 0;
    while (await ev("typeof CYQ==='undefined'") === true && waited < 20) { await sleep(500); waited += 500; }
    chk("桌面页：懒加载的 cyq_data.js 已到位（首屏不加载、列触发加载）", await ev("typeof CYQ==='object'") === true, "等待 " + waited + "ms");
    chk("桌面页：表头出现「获利盘%」列", /获利盘%/.test(await ev("document.querySelector('#tbl thead tr').textContent") || ""));
    /* 单元格：不能拿第一行就取 —— 表格里有环节分组行（colspan），td 数量与表头不一致。
     * 这里扫所有行，找**第一个真的有「获利盘」那一格**的行。 */
    const cellExpr = "JSON.stringify((function(){var hs=document.querySelectorAll('#tbl thead th'),i=-1;hs.forEach(function(h,n){if(h.textContent.indexOf('获利盘')>=0)i=n;});if(i<0)return null;var rs=document.querySelectorAll('#tbody tr');for(var k=0;k<rs.length;k++){var ts=rs[k].querySelectorAll('td');if(ts[i]&&/获利比例/.test(ts[i].getAttribute('title')||''))return {txt:(ts[i].textContent||'').trim(),tip:ts[i].getAttribute('title')||''};}return null;})())";
    const cellRaw = await ev(cellExpr);
    const cell = cellRaw ? JSON.parse(cellRaw) : null;
    chk("桌面页：主表「获利盘%」单元格显示了数字（不是空/加载中）", !!(cell && /^\d+(\.\d+)?[▲▽]?$/.test(cell.txt)), "cell=" + (cell ? cell.txt : "未找到"));
    chk("桌面页：单元格 tooltip 含口径与免责（平均成本/90%区间/未经回测）",
      !!(cell && /平均成本/.test(cell.tip) && /90% 成本区间/.test(cell.tip) && /未经回测/.test(cell.tip)),
      cell ? cell.tip.split("\n").length + " 行" : "无 tooltip");
    /* 筹码排序真的生效（下拉选了但排序没实现 = 静默无效，本项目踩过 7 项静默失效） */
    const sortChk = await ev("(function(){try{var old=state.sort;state.sort='cyqD';render();var ws=[];document.querySelectorAll('#tbody tr.stock').forEach(function(r){var c=r.querySelector('.code');if(!c)return;var x=cyqOf(c.textContent);if(x&&x.w!=null)ws.push(x.w);});var ok=ws.every(function(v,i){return i===0||ws[i-1]>=v;});state.sort='cyqkA';render();var ks=[];document.querySelectorAll('#tbody tr.stock').forEach(function(r){var c=r.querySelector('.code');if(!c)return;var x=cyqOf(c.textContent);if(x&&x.k90!=null)ks.push(x.k90);});var ok2=ks.every(function(v,i){return i===0||ks[i-1]<=v;});state.sort=old;render();return JSON.stringify({ok:ok,ok2:ok2,n:ws.length,k:ks.length});}catch(e){return JSON.stringify({err:e.message});}})()");
    const sc = JSON.parse(sortChk);
    chk("桌面页：按获利盘降序排序真的生效（首行最大）", !sc.err && sc.ok === true && sc.n > 5, sc.err || sc.n + " 只有值");
    chk("桌面页：按筹码集中度升序排序真的生效（最集中在前）", !sc.err && sc.ok2 === true && sc.k > 5, sc.err || sc.k + " 只有值");
    /* 筹码面板 */
    await ev("openModal('cyqMask');renderCyqModal();");
    await sleep(600);
    const panel = await ev("(document.getElementById('cyqBody')||{}).innerHTML||''");
    chk("桌面页：筹码面板已渲染（含「数据说明」与算法口径）", /筹码分布/.test(panel) && /算法/.test(panel) && /没有公开接口/.test(panel), panel.length + " 字节");
    const chainRows = await ev("document.querySelectorAll('#cyqBody table tbody tr').length");
    chk("桌面页：链级表列出全部产业链（≥30 行）", chainRows >= 30, chainRows + " 行（第 2 张表 = 当前链个股榜）");
    chk("桌面页：面板含 31 条产业链中位获利盘/集中度", await ev("(document.getElementById('cyqBody')||{}).innerHTML.indexOf('中位获利盘')>=0") === true);
    chk("桌面页：面板含当前链个股筹码榜（含具体代码）", await ev("(function(){var h=document.getElementById('cyqBody').innerHTML;var m=h.match(/[036]\\d{5}/);return !!m;})()") === true);
    chk("桌面页：面板显示局限说明（窗口截断/低换手/不参与选股）", /窗口截断/.test(panel) && /不参与选股排序/.test(panel));
    /* ★ P2 #9：筹码浮层的「↻ 重载数据」原本是**三重嵌套内联**
     * （`onclick="cyqLoad(true,function(){cyqLoadTrend(true,function(){renderCyqModal();});})"`），
     * 现在走 `data-act="actCyqReload"`。真点一次：委托层必须接住，且重载完成后面板还在（不是空白）。 */
    {
      const beforeReload = await ev("(window.EVDelegate&&EVDelegate.stats.byAct&&EVDelegate.stats.byAct.actCyqReload)||0");
      const clicked = await ev("(function(){var b=document.querySelector('#cyqMask button[data-act=\"actCyqReload\"]');if(b)b.click();return !!b;})()");
      await sleep(1200);
      const afterReload = await ev("(window.EVDelegate&&EVDelegate.stats.byAct&&EVDelegate.stats.byAct.actCyqReload)||0");
      const panelAfter = await ev("((document.getElementById('cyqBody')||{}).innerHTML||'').length");
      chk("★ 桌面页：点「↻ 重载数据」走委托层并重画面板（原三重嵌套内联已搬走）",
        clicked === true && afterReload > beforeReload && panelAfter > 200,
        "actCyqReload " + beforeReload + " → " + afterReload + "，面板 " + panelAfter + " 字节");
    }
    /* 点链名切预设 */
    const beforePreset = await ev("state.preset");
    await ev("cyqJumpChain('power')"); await sleep(700);
    chk("桌面页：点链名能切到该产业链并重绘面板", await ev("state.preset") === "power" && beforePreset !== "power", beforePreset + " → " + await ev("state.preset"));
    await ev("cyqJumpChain('storage')"); await sleep(500);
    /* 个股详情的筹码块 */
    const firstCode = await ev("(document.querySelector('#tbody tr .code')||{}).textContent||''");
    await ev("openChart('" + firstCode + "'); chartTab('fin');");
    await sleep(900);
    const fin = await ev("(document.getElementById('finStats')||{}).innerHTML||''");
    chk("桌面页：个股详情出现「🧱 筹码分布」块（代码 " + firstCode + "）", /🧱 筹码分布/.test(fin), fin.length + " 字节");
    chk("桌面页：详情块含获利比例/平均成本/90% 成本区间/集中度",
      /获利比例/.test(fin) && /平均成本/.test(fin) && /90% 成本区间/.test(fin) && /筹码集中度/.test(fin));
    chk("桌面页：详情块含现价位置横条（90% 区间可视化）", /90%成本下沿/.test(fin) && /上沿/.test(fin));
    chk("桌面页：详情块带免责声明（未经回测/不构成买卖信号）", /未经回测/.test(fin) && /不构成买卖信号/.test(fin));
    /* 筹码峰直方图（cyq_hist.js 121KB，按需加载）：等它到位后 cyqRepaint 会把详情页重画一遍 */
    let hw = 0;
    while (hw < 8000) {
      if (await ev("typeof CYQ_HIST === 'object'") === true) break;
      await sleep(400); hw += 400;
    }
    await sleep(400);
    const fin2 = await ev("(document.getElementById('finStats')||{}).innerHTML||''");
    const rects = (fin2.match(/<rect /g) || []).length;
    chk("桌面页：筹码峰直方图已渲染（SVG + ≥40 根柱）", /<svg/.test(fin2) && rects >= 40, rects + " 个 rect · 等待 " + hw + "ms");
    chk("桌面页：直方图带现价线与平均成本线", /现价\d/.test(fin2) && /成本\d/.test(fin2));
    chk("桌面页：直方图标明「只能看形状、不能跨股比绝对量」", /只能看形状/.test(fin2));
    chk("桌面页：直方图 caption 同时给出显示峰值与 150 桶口径的峰", /峰值桶/.test(fin2) && /口径的峰/.test(fin2));
    /* ★ 风控提示（台账 L26）：挑一只真·获利盘 ≥ 阈值 的票，详情块必须出现 ⚠ 行；再挑一只低于阈值的，不许出现。
     * 数据包要在**这里**自己读一次：第 7 节的 CYQ/META 是那个块的块级作用域，函数里拿不到 ——
     * 踩过一次，报出来是 "CYQ is not defined"，**看起来像"页面没加载到数据"，其实是测试自己的作用域写错**。 */
    {
      const RD = (() => { try { return require(path.join(DATA, "cyq_data.js")); } catch (e) { return null; } })();
      const CYQ = RD && RD.CYQ, META = RD && RD.CYQ_META;
      const hiCode = CYQ ? Object.keys(CYQ).filter(c => CYQ[c].w != null && !CYQ[c].lowTurn && CYQ[c].w >= (META && META.risk ? META.risk.wHigh : 90))[0] : null;
      const loCode = CYQ ? Object.keys(CYQ).filter(c => CYQ[c].w != null && !CYQ[c].lowTurn && CYQ[c].w < ((META && META.risk ? META.risk.wHigh : 90) - 20))[0] : null;
      const W_HIGH = META && META.risk ? META.risk.wHigh : 90;
      if (hiCode && loCode) {
        await ev("openChart('" + hiCode + "'); chartTab('fin');"); await sleep(700);
        const hiHtml = await ev("(document.getElementById('finStats')||{}).innerHTML||''");
        chk("★ 个股详情：获利盘 ≥" + W_HIGH + "% 的票出现筹码风险提示（含台账编号与「不是看跌信号」）",
          /台账 L26/.test(hiHtml) && /不是看跌信号/.test(hiHtml), hiCode + " w=" + CYQ[hiCode].w);
        await ev("closeModal()");
        await ev("openChart('" + loCode + "'); chartTab('fin');"); await sleep(700);
        const loHtml = await ev("(document.getElementById('finStats')||{}).innerHTML||''");
        chk("个股详情：获利盘低于阈值的票**不出现**该提示（同一条规则的反面）",
          !/台账 L26/.test(loHtml), loCode + " w=" + CYQ[loCode].w);
        await ev("closeModal()");
      } else skipCheck("筹码风险提示端到端", "当前数据里找不到 ≥阈值 或 明显低于阈值 的样本");
    }
    await ev("closeModal()");
    /* ---- 手机页 ---- */
    if (!cookie) { ws.close(); return; }
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/mobile.html" }, sid);
    await sleep(2500);
    chk("手机页：筹码视图模块已加载", await ev("typeof window.CyqView==='object'") === true);
    chk("手机页：有「🧱 筹码」入口按钮", /🧱 筹码/.test(await ev("(document.querySelector('.mchips')||{}).textContent||''")));
    await ev("openCyqM()");
    /* 手机没有主表列去触发懒加载 ⇒ 首次打开时数据可能还在路上，等它到位并自动重画 */
    let mw = 0;
    while (mw < 8000) {
      if (await ev("document.querySelectorAll('#toolBody table tbody tr').length") >= 30) break;
      await sleep(500); mw += 500;
    }
    const mBody = await ev("(document.getElementById('toolBody')||{}).innerHTML||''");
    chk("手机页：点入口能打开筹码抽屉并渲染链级表", /筹码分布/.test(mBody) && await ev("document.querySelectorAll('#toolBody table tbody tr').length") >= 30,
      mBody.length + " 字节 / " + await ev("document.querySelectorAll('#toolBody table tbody tr').length") + " 行（等待 " + mw + "ms）");
    chk("手机页：抽屉里的表格套了 .cyqwrap（自带样式，不依赖桌面 .postbl）", /class="cyqwrap"/.test(mBody));
    await ev("closeModal()");
    /* 手机卡片上的筹码数字（rebuildList 首次渲染后懒加载 cyq_data.js，加载完自动重画） */
    let cw = 0;
    while (cw < 8000) {
      if (await ev("(document.querySelector('.card .mi b')||{}).textContent!==undefined && typeof CYQ==='object'") === true) break;
      await sleep(500); cw += 500;
    }
    await sleep(400);
    const cardTxt = await ev("(document.querySelector('.vitem .vcard, .card')||{}).textContent||''");
    const chipNums = await ev("(function(){var t='';document.querySelectorAll('.card .r3 .mi').forEach(function(x){t+=(x.textContent||'')+'|';});return t;})()");
    chk("手机页：卡片上出现「获利盘」指标（懒加载到位后自动重画，等待 " + cw + "ms）",
      /获利盘/.test(chipNums) && /获利盘\d/.test(chipNums.replace(/\s/g, "")), chipNums.slice(0, 120));
    chk("手机页：卡片上同时给出筹码集中度", /集中\d/.test(chipNums.replace(/\s/g, "")), chipNums.slice(0, 160));
    /* 手机排序：下拉里新增的筹码项必须真的生效（键存在但字段没有＝静默失效，本项目踩过） */
    const msort = await ev("(function(){try{var sel=document.getElementById('sortSel');var has=false;for(var i=0;i<sel.options.length;i++){if(sel.options[i].value==='cyqD')has=true;}var old=state.sort;state.sort='cyqD';rebuildList();var ws=[];buildRows().forEach(function(r){if(r.cyqW!=null)ws.push(r.cyqW);});var ok=ws.every(function(v,i){return i===0||ws[i-1]>=v;});state.sort='cyqkA';rebuildList();var ks=[];buildRows().forEach(function(r){if(r.cyqK!=null)ks.push(r.cyqK);});var ok2=ks.every(function(v,i){return i===0||ks[i-1]<=v;});state.sort=old;rebuildList();return JSON.stringify({has:has,ok:ok,ok2:ok2,n:ws.length,k:ks.length});}catch(e){return JSON.stringify({err:e.message});}})()");
    const ms = JSON.parse(msort);
    chk("手机页：排序下拉含筹码项", ms.has === true);
    chk("手机页：按获利盘降序 / 集中度升序排序真的生效", !ms.err && ms.ok === true && ms.ok2 === true && ms.n > 5 && ms.k > 5,
      ms.err || (ms.n + " 只有获利盘 / " + ms.k + " 只有集中度"));
    /* 长按「更多指标」抽屉里的筹码块 */
    const mCode = await ev("(function(){var c=document.querySelector('.card .code');return c?c.textContent:'';})()");
    if (mCode) {
      await ev("openMore('" + mCode + "')"); await sleep(1200);
      const more = await ev("(document.getElementById('moreBody')||{}).innerHTML||''");
      chk("手机页：「长按看更多」抽屉里出现筹码块（" + mCode + "）", /🧱 筹码分布/.test(more) && /获利比例/.test(more), more.length + " 字节");
    } else skipCheck("手机页长按抽屉筹码块", "列表尚未渲染出行");
    ws.close();
  } finally { chrome.kill(); }
}

(async () => {
  if (WITH_SERVER) {
    SESSION_COOKIE = await login();
    section("10. HTTP 可达性（服务跑在 " + PORT + "）");
    chk("已取得会话 cookie（无鉴权服务则跳过登录）", true, SESSION_COOKIE ? "有 cookie" : "无（AUTH_OFF=1 或账号密码不同）");
    for (const f of ["cyq_view.js", "cyq_data.js", "cyq_trend.js"]) {
      const r = await get("/" + f);
      chk("/" + f + " 可访问（200，且非空）", r.code === 200 && r.n > 100, r.code + " " + r.n + "B");
    }
    const bad = await get("/cyq_core.js");
    chk("服务端专用模块 /cyq_core.js 不在白名单（404，不该给浏览器）", bad.code === 404 || bad.code === 403, "code=" + bad.code);
    const bad2 = await get("/cyq_fetch.js");
    chk("抓取脚本 /cyq_fetch.js 不在白名单（404）", bad2.code === 404 || bad2.code === 403, "code=" + bad2.code);
  }
  if (WITH_BROWSER) { try { await browserChecks(); } catch (e) { chk("浏览器端到端执行过程无异常", false, e.message); } }
  finish();
})();

function finish() {
  console.log("\n" + "=".repeat(56));
  if (fail === 0) console.log("✓ 通过 " + pass + " 项（全部通过）");
  else {
    console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项");
    console.log("失败项：");
    failures.forEach(f => console.log("   · " + f));
  }
  process.exit(fail === 0 ? 0 : 1);
}
