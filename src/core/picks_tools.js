/* =============================================================================
 * picks_tools.js — 运行时小工具与输出/台账文案工具（P2 第 9 步从 picks_core.js 拆出，276 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `GC_STAT` / `gcPoint` / `gcStats`  主动回收点与自检（内存治理；只在带 --expose-gc 时生效）
 *   `gateReasonText`  「为什么它没进榜」的人话措辞（按时间尺度分组：perm/mid/data/day）
 *   `restampAgo`      写日志前把**派生字段** ago 按当前面板重算（date 才是绝对坐标）
 *   `wfStats`         滚动前进（walk-forward）的判据分量：池化均值 + 日级 t + 非重叠 t
 *   `verifyOut`       verify() 原始输出 → 界面用的舍入版（两榜共用，口径不会一处圆一处不圆）
 *   `buildText`       picks_data.js 的文件头 + 文本装载（导出文案，界面/文档都照它读口径）
 *
 * 为什么这么切：`node tools/picks_split_plan.js --group=…` 量出
 *   「② 需要注入的顶层函数 = **0**」、③ 模块级常量里只有 `CFG` 要注入。
 *   这六个符号都是**只被调用、不调用引擎**的叶子：删除它们不会牵动任何调用链，
 *   代价只有 CFG 一个注入项。③ 的 `statsOf`（backtest_core）与 ③b 的 `round`/`round1`
 *   （picks_stats）由本模块自己 require —— 与 picks_plans 同一套做法：
 *   **绝不 require 回 picks_core**（那会成环并静默拿到半成品 exports）。
 * ==========================================================================*/
"use strict";
const BTStats = require("./backtest_stats.js");   /* ★ 统计原语是零依赖叶子：不再反向 require backtest_core（那会成加载期环） */
const Stats = require("./picks_stats.js");
const statsOf = BTStats.statsOf;
const round = Stats.round, round1 = Stats.round1;   /* wfStats / verifyOut 的取整工具 */

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null;
const REQUIRED = ["CFG"];
const depValue = { CFG: () => CFG };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_tools.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 主动回收点（2026-09-25 内存治理）
 *
 * 为什么要它：收盘链的 `picks` 一步会**连续跑十几遍** buildPack / panelReport / shortPlan，
 *   而每次 `panelDays` 会产生 234–273MB 的**临时面板**，之后立刻变成垃圾
 *   （结果级 memo 只缓存小结果，**故意不缓存面板**，见上面那段说明）。
 *   实测（`_perf_picks.js --fast`，未强制 GC）：`panelDays` 单次堆增量 **+513MB**。
 *   十几个调用叠起来就是 GB 级垃圾滞留在老生代里等 GC —— 这正是默认堆（4.3GB）OOM 的
 *   直接原因（实测崩在堆 3975–4051MB）。V8 自己的 GC 跟不上这个分配速率。
 *
 * 做法：在这些**天然安全点**（一次调用已结束、结果已聚合成小对象）主动回收一次，
 *   把峰值从"十几份垃圾叠加"压到"一份的量级"。
 *   **接线位置**（`buildPack` 里，紧跟在重调用之后）：panelReport ×3 / shortPlan / midPlan /
 *   walkforward / leftside / 面板缓存释放 / factorIC / screenPortfolio / promotionCheck /
 *   costPlan / stickyPlan / capPlan。判据是"这一步的返回值已经聚合成小对象了，输入面板已成垃圾"。
 * ⚠ 两个前提，缺一不可：
 *   ① **必须带 `--expose-gc`** —— 没有它 `global.gc` 不存在，本函数是**空操作**，
 *      行为与改动前逐字节一致（所以它不会让没带参数的调用变慢或变怪）。
 *   ② **未到压力线就不回收**（`CFG.GC_AT` × 堆上限，默认 0.5）：内存宽裕时不付 GC 的代价，
 *      只在真的攒起来时才收。自检：`gcStats()` 报触发次数与最后一次的堆占用。
 * ══════════════════════════════════════════════════════════════════════════ */
const GC_STAT = { fired: 0, skipped: 0, lastHeapMB: null, lastExtMB: null, lastLimitMB: null };
function gcPoint(tag) {
  if (typeof global.gc !== "function") return false;
  const limit = require("v8").getHeapStatistics().heap_size_limit;
  /* ★ L5（2026-11-15）：行存储改成 v8 blob（Buffer 在 `external`，**不在 arrayBuffers**）后，只看 heapUsed 会让
   *   多个面板的 blob 无人回收（V8 不把外部内存算进堆压力）；压力线改为 heapUsed + external，没有 blob 时与旧口径一致。 */
  const mu = process.memoryUsage();
  const used = mu.heapUsed + (mu.external || 0);
  if (used < limit * (CFG.GC_AT == null ? 0.5 : CFG.GC_AT)) { GC_STAT.skipped++; return false; }
  try { global.gc(); } catch (e) { return false; }
  GC_STAT.fired++;
  const mu2 = process.memoryUsage();
  GC_STAT.lastHeapMB = Math.round(mu2.heapUsed / 1048576);
  GC_STAT.lastExtMB = Math.round((mu2.external || 0) / 1048576);
  GC_STAT.lastLimitMB = Math.round(limit / 1048576);
  if (process.env.PICKS_GC_VERBOSE) {
    console.log("[gc] " + tag + " → heapUsed " + GC_STAT.lastHeapMB + "MB + external " + GC_STAT.lastExtMB + "MB / 上限 " + GC_STAT.lastLimitMB + "MB");
  }
  return true;
}
function gcStats() { return Object.assign({ exposeGc: typeof global.gc === "function", at: CFG.GC_AT }, GC_STAT); }
/* 把 gatesOf 的结果讲成人话：**按时间尺度分组**，永久约束才说"出局"。
 * 四类必须分开说（2026-09-24 外审新增）—— 一句"进不了榜"其实混着四件完全不同的事：
 *   perm 永久（规则/交易权限，换时点也不变，如科创板 688/689）· mid 中期（随财报/评级变，如质量 D）·
 *   data 数据缺口（补齐后自动可用）· day 当日价位（今天买不到，**只约束这一天**）。
 * 压成一句就会把"今天这个价格追不进"读成"这只票出局"：2026-09-24 早盘把 VNA 池写成
 * "没有一只进得了榜"，当天 301689 电科思仪 **+13.45%**、002819 东方中科 **二连板**。故 `gatesOf`
 * 在 `fails` 之外**并行维护 `failCls`**（按下标对齐）；措辞统一供 ai_api / 复盘报告使用。 */
function gateReasonText(g) {
  if (!g) return "";
  if (g.pass) return "过门槛";
  const by = { perm: [], mid: [], data: [], day: [] };
  (g.fails || []).forEach((f, i) => { const c = (g.failCls || [])[i] || "day"; (by[c] = by[c] || []).push(f); });
  const parts = [];
  if (by.perm.length) parts.push("**出局**（永久约束）：" + by.perm.join("、"));
  if (by.mid.length) parts.push("**暂不可选**（中期约束，随财报/评级变化）：" + by.mid.join("、"));
  if (by.data.length) parts.push("**数据不足**（补齐后自动可用）：" + by.data.join("、"));
  if (by.day.length) parts.push("**仅今天买不到**（换时点/价位即可）：" + by.day.join("、"));
  return parts.join("；");
}
/* ★ 保存日志前，把每条记录的 `ago` **按当前面板重算**（四十五轮补）。
 * 为什么：`ago` 是**派生量**（"距最新一根 bar 的偏移"），而日志里的 `date` 才是绝对坐标。
 * 一旦之后又追加了新 bar，旧记录里存的 ago 就整体偏一天 —— 实测日志里两条记录的 ago 都是 0
 * （20260915 与 20260916），"date ↔ ago 可反推"这条不变量直接被打破。
 * 连榜/验证本来就按 date 定位（不受影响），但**留着一个会悄悄变旧的派生字段就是埋雷**：
 * 下游（界面、AI 接口、任何按 ago 取数的脚本）都会拿到错位的一天。
 * 重算不改变任何结论，只让"写入即自洽"。 */
function restampAgo(days, ctx) {
  if (!ctx || typeof ctx.dayIdxOfDate !== "function") return 0;
  let n = 0;
  (days || []).forEach(d => {
    const i = ctx.dayIdxOfDate(d.date);
    if (i == null) return;
    const a = (ctx.n - 1) - i;
    ["picks", "picksMid"].forEach(f => {
      (d[f] || []).forEach(p => { if (p && p.ago !== a) { p.ago = a; n++; } });
    });
  });
  return n;
}
/* 在一条日序列上算判据分量。
 * ★ 均值/两半段用**池化**口径（把逐日的个股超额直接平均），与 panelReport 的
 *   `groups["new"][h].exc` **逐字一致** —— 否则滚动评估的数字与既有判据不可比，
 *   "通过/不通过"就变成了另一件事。t 则必须按**日**算（同日 10 只高度相关），
 *   且非重叠档每 H 天取一个（相邻日的 H 日窗口重叠会让日级 t 被高估）。 */
function wfStats(series, H, MID) {
  const pool = a => { const z = []; a.forEach(x => { z.push.apply(z, x.vals); }); return z; };
  const st = statsOf(pool(series));
  /* ★ 两半段的切分点必须与 panelReport 一致：它按**面板日下标** `di < MID` 切，
   *   而不是按"有效日的个数"切 —— 用后者会让边界整体挪位，报出来的前后半段对不上。 */
  const m1 = statsOf(pool(series.filter(x => MID == null || x.di < MID))).mean;
  const m2 = statsOf(pool(series.filter(x => MID == null || x.di >= MID))).mean;
  /* 日级 t 只用"当天 ≥3 只"的天（与 panelReport 的日级配对同一条门槛） */
  const perDay = series.filter(x => x.exc != null).map(x => x.exc);
  const dt = statsOf(perDay);
  const tDaily = (dt.n > 1 && dt.std > 0) ? dt.mean / (dt.std / Math.sqrt(dt.n)) : null;
  const no = [];
  for (let i = 0; i < perDay.length; i += H) no.push(perDay[i]);
  const so = statsOf(no);
  const tIndep = (so.n > 1 && so.std > 0) ? so.mean / (so.std / Math.sqrt(so.n)) : null;
  return { days: series.length, n: st.n, mean: round1(st.mean), h1: round1(m1), h2: round1(m2),
    t: round(tDaily, 2), nIndep: so.n, tIndep: round(tIndep, 2),
    windows: Math.floor(perDay.length / H) };
}
/* verify() 的原始输出 → 界面用的舍入版（两榜共用，口径不会一处圆一处不圆） */
function verifyOut(ver) {
  const out = { sample: ver.sample, buckets: {}, flow: {} };
  Object.keys(ver.buckets).forEach(b => {
    out.buckets[b] = {};
    Object.keys(ver.buckets[b]).forEach(h => {
      const x = ver.buckets[b][h];
      out.buckets[b][h] = { n: x.n, mean: round(x.mean), median: round(x.median),
        win: round(x.win, 1), mae: round(x.mae), verdict: x.verdict };
    });
  });
  Object.keys(ver.flow).forEach(b => {
    out.flow[b] = {};
    Object.keys(ver.flow[b]).forEach(h => {
      const x = ver.flow[b][h];
      out.flow[b][h] = { n: x.n, mean: round(x.mean), win: round(x.win, 1), verdict: x.verdict };
    });
  });
  return out;
}
function buildText(pack) {
  const ov = pack.trackOverlap || {};
  return "/* picks_data.js — 每日选股 + 连榜 · **短线 / 中线两榜**（由 picks_core.js --export 于 " + pack.meta.gen + " 生成）\n" +
    " * 规则：" + pack.meta.rule + " | 每日 top" + pack.meta.top + " | 日志 " + pack.meta.logDays + " 日 | 日线截至 " + pack.meta.barsLast + "\n" +
    " * 两榜：" + (pack.meta.tracks || []).map(t => t.label + "（" + t.profileLabel + " · 退出 " + t.exitRule + "）").join(" / ") +
    " | 今日重叠 " + (ov.pct == null ? "—" : ov.pct + "%") + "\n" +
    " * 局限：① 股性/质量为当前快照（前视偏差）② 池子含幸存者偏差 ③ 未计交易成本 ④ 连榜不是收益预测\n" +
    " *       ⑤ 两榜**排序相同**（中线窗口不足），差别只在准入与评估口径 ⑥ 中线准入四条是工程约束，不是收益主张\n" +
    " * 字段：tracks.short / tracks.mid —— 每榜各自带 today 今日入选 / streak 连榜表（**只含当前在榜**，全量见 --streak）\n" +
    " *       / badges 代码→连榜天数 / verify 连榜档位×前瞻收益 / verifyLevel 证据等级 / portfolio 组合\n" +
    " *       顶层只保留 badges（=短线徽章索引）与 verifyLevel（=短线等级）：两榜内容**不在顶层复制**，避免两个真相源\n" +
    " *       charCheck 股性专项（可回放版 vs 存档 s30 的一致性 / 四关 / 对③量比正交化后的增量 / 今日隐性暴露）\n" +
    " *       split 两假设拆分（新进 vs 持续，全池面板口径：mean/exc/resid 三种统计）\n" +
    " *       ledger 证据台账（每条结论的证据等级由实测数字算出）/ regime 大盘量能\n" +
    " * 不要放进 sw.js 壳缓存：它每天变，走 network-first 的 DATA_FILES 名单 */\n" +
    "var PICKS = " + JSON.stringify(pack) + ";\n" +
    "if (typeof window !== \"undefined\") window.PICKS = PICKS;\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { PICKS: PICKS };\n";
}

module.exports = { init, gcPoint, gcStats, gateReasonText, restampAgo, wfStats, verifyOut, buildText };
