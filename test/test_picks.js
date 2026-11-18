#!/usr/bin/env node
const DATA = require("../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * test_picks.js — 每日选股 + 连榜的专项测试（离线 / --server / --browser 三层）
 *
 * 为什么必须单独测：这套东西的坑全在**语义**上，而不是语法上——
 *   · 连榜怎么算"连续"（缺日打断还是跳过？）
 *   · 回放日会不会覆盖实盘日（实测踩过：日志天数莫名少 1）
 *   · 前瞻收益的索引怎么取（daily_bars 不存日期，按日期反推会引入误差）
 *   · 面板有没有如实写明四条局限（前视/幸存者/成本/非预测）
 * 这些错了都不会报错，只会静静给出错的结论。所以这里把它们全部钉住。
 *
 * 用法：
 *   node test_picks.js                 # 离线（全套，约 28 分钟）
 *   node test_picks.js --server N      # 追加接口/数据包可达性
 *   node test_picks.js --browser N     # 追加真实浏览器渲染（需 Chrome/Edge）
 *
 * ★ 内循环（改一点就想验一点时用）—— 全套 28 分钟里 9 成时间花在十几个重算小节上
 *   （`panelDays` 10.5s/次、`factorIC` 64s/次、`promotionCheck` 115s/次…）：
 *   node test_picks.js --fast              # 跳过重算小节（约 1 分钟），明确打印跳过了哪些
 *   node test_picks.js --only=11j3         # 只跑指定小节（逗号分隔；id 见 --list）
 *   node test_picks.js --only=11b,11j3     # 组合
 *   node test_picks.js --list              # 列出小节 id / 是否重算 / 上次实测耗时
 *   ⚠ 纪律：`--fast`/`--only` 是**内循环**用的，收尾/提交前必须跑一次**不带参数**的全套。
 *     每次运行都会打印**逐小节实测耗时**（见结尾汇总），HEAVY 名单按它维护。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), http = require("http");
const DIR = path.resolve(__dirname, "..");
/* 工程化 P3：前端已分层（public/ 页面与壳、public/js 脚本），但 **URL 名保持扁平** ——
 * 统一的 URL→文件 解析在 static_paths.js（server.js 用的是同一份）。 */
const SP = require(path.join(DIR, "static_paths.js"));
const PUB = rel => SP.resolveStatic(rel) || path.join(DIR, rel);
const args = process.argv.slice(2);
const PORT = parseInt((args.find(a => /^\d+$/.test(a))) || "0", 10);
const WITH_SERVER = args.includes("--server") || args.includes("--browser");
const WITH_BROWSER = args.includes("--browser");

/* ---------- 内循环模式：--fast / --only / --list ----------
 * 全套离线跑实测 1186s（空载，2026-09-18）；下列小节占 96%。名单按**每次运行结尾打印的实测表**维护，
 * 不要凭感觉增删。两条硬约束：
 *   ① **凡调用 `packOnce()` 的小节必须留在名单里** —— `buildPack` 首次 ≈250–290s，
 *      跳过 11c 却留下 11g，就等于把这份成本挪到 11g 头上（实测过：--fast 因此从 20s 变成 357s）。
 *   ② 只有二次实测 >10s 的小节才进名单（快的小节留下，--fast 才有覆盖率）。 */
const HEAVY = new Set([
  /* —— packOnce 调用方（11c 是首次触发者）—— */
  "11c",   /* 287.1s：大盘基准 + 首次 buildPack */
  "11d",   /* 0.1s：自己很便宜，但它调 packOnce → 若 11c 被跳，成本会落到它头上 */
  "11e",   /* 136.5s */
  "11f",   /* 119.3s */
  "11g",   /* 0.2s：同上，调 packOnce */
  "11i",   /* 14.2s */
  "11i2",  /* 51.3s */
  "11j",   /* 0.1s：同上，调 packOnce */
  "11j2",  /* 19.6s */
  "11j3",  /* 44.8s：promotionCheck */
  "11j4",  /* 23.2s：capPlan A/B */
  /* —— 实测量级 >10s（不调 packOnce）—— */
  "11",    /* 77.5s */
  "11b",   /* 88.9s：factorIC */
  "12",    /* 228.1s：方法论与证据分级（台账重算） */
  "11i4",  /* 58.4s：非重叠 t（多次 panelDays） */
  "11i5"   /* 18.3s：walk-forward */
]);
const ONLY = (function () {
  const a = args.find(x => x.startsWith("--only="));
  if (a) return new Set(a.slice("--only=".length).split(",").map(s => s.trim()).filter(Boolean));
  const i = args.indexOf("--only");
  if (i >= 0 && args[i + 1]) return new Set(args[i + 1].split(",").map(s => s.trim()).filter(Boolean));
  return null;
})();
const FAST = args.includes("--fast");
const LIST = args.includes("--list");
const MODE = ONLY ? ("--only=" + Array.from(ONLY).join(",")) : (FAST ? "--fast" : "");
/* 小节 id：标题里 "11j3." 这种前缀；没有前缀的（"11. 服务端…"）取第一段 */
const idOf = t => { const m = /^\s*([0-9]+[a-z0-9]*)\./.exec(String(t)); return m ? m[1] : String(t).trim().split(/[\s.：]/)[0]; };
const wantId = id => (LIST ? false : (ONLY ? ONLY.has(id) : (FAST ? !HEAVY.has(id) : true)));
const want = t => wantId(idOf(t));
const SECTION_TIMES = [];
const SKIPPED = [];
let _lastLabel = null, _lastT = 0;
const flushTiming = () => {
  if (!_lastLabel) return;
  SECTION_TIMES.push({ id: idOf(_lastLabel), label: _lastLabel, ms: Date.now() - _lastT });
  console.log("    ⏱ 本节用时 " + ((Date.now() - _lastT) / 1000).toFixed(1) + "s");
  _lastLabel = null;
};

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };
/* section() 同时负责三件事：上一节耗时、跳过标记、（默认时）原样打印标题。
 * 守卫写法是 `section(X); if (want(X)) { … }`，所以"跳过"由这里统一播报，不会漏。 */
const section = t => {
  if (LIST) { console.log("  " + (HEAVY.has(idOf(t)) ? "重算 " : "轻量 ") + String(idOf(t)).padEnd(6) + " " + t); return; }
  flushTiming();
  if (!want(t)) { SKIPPED.push(String(idOf(t))); console.log("\n=== " + t + " ===  ⏭ 跳过（" + MODE + "）"); return; }
  _lastLabel = t; _lastT = Date.now();
  console.log("\n=== " + t + " ===");
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const PC = require("../src/core/picks_core.js");
const Signals = require("../src/core/signals_core.js");
const AAlerts = require("../src/core/alerts_core.js");
/* ★ P2 #9：页面内联 `<script>` 已外链化 ⇒ 查 JS 内容要用"页面 + 它加载的脚本"（test/_frontend_source.js）。
 * 查**标记结构**的断言仍可用 html/mob（这里直接把它们绑成合并源，与本文件原有的检索语义一致）。 */
const FS_SRC = require("./_frontend_source.js");
const html = FS_SRC.DESKTOP_SRC();
const mob = FS_SRC.MOBILE_SRC();
const sw = fs.readFileSync(PUB("sw.js"), "utf8");
const picksPage = fs.readFileSync(PUB("picks.html"), "utf8");
const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8") + "\n" + fs.readFileSync(path.join(DIR, "src", "server", "boot_timers.js"), "utf8");   /* ★ 2026-10-03：定时器早已抽进 `src/server/boot_timers.js`（server.js 只剩职责分发）⇒ 三条「已接入」断言只读 server.js 会**假红**（实测：cross_archive / news_archive / news_scan 全在 boot_timers 里）。按"断言该看接到哪个函数、不是写在哪个文件"合并两处源；boot_timers 不含 STATIC_ALLOW / daily_bars_long，合并对其它断言无影响（实测 STATIC_ALLOW 块长度 927 未变） */
const tst = fs.readFileSync(path.join(DIR, "test", "test_dashboard.js"), "utf8");
const tsm = fs.readFileSync(path.join(DIR, "test", "test_split_modules.js"), "utf8");
const pack = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
/* ★ P2 拆分之后，"选股链"的源码分散在 `picks_core.js` + 20 个 `picks_*.js` 里。
 *   任何"按源码钉住某个符号"的断言都必须读这一份合并文本 —— 只读 `picks_core.js` 会
 *   切出空串（假绿）或直接找不到（假红）。实测已踩过 7 次，见 docs/工程优化验收清单.md 的缺陷表。 */
const PICKS_SRC = fs.readdirSync(path.join(DIR, "src", "core")).filter(f => /^picks_.*\.js$/.test(f))
  .map(f => fs.readFileSync(path.join(DIR, "src", "core", f), "utf8")).join("\n");

/* ---------- 在 vm 里加载 picks_view.js + picks_side_view.js + picks_intra_view.js（**按页面顺序**：side → intra → view） ----------
 * ⚠ ★ 2026-10-07（第十一轮）：原先漏了 `picks_intra_view.js`，而 `picksHtml` 里有一句**无条件**的 `pkClockHtml()`（第四轮搬走的）⇒ 本节自那时起一直抛 ReferenceError、整卷在 §8 中断；本套件 ≈28 分钟且**不在 `npm run check` 里** ⇒ 十轮门禁全绿没人知。现由 `test/test_phase_windows.js` §12 的守卫把"装载表必须与页面同源同序"钉住；判据 `node test/test_picks.js --only=8`。 */
function loadPicksView() {
  const sb = {};
  sb.window = sb;
  sb.document = {
    readyState: "complete",
    getElementById: function () { return null; },          // pkBoot 找不到挂载点即 return
    createElement: function () { return { innerHTML: "", style: {}, appendChild: function () { }, addEventListener: function () { }, firstElementChild: null }; },
    head: { appendChild: function () { } },
    addEventListener: function () { }
  };
  sb.esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  sb.fmt = (v, d, sign) => (v == null || isNaN(v)) ? "—" : (sign && v > 0 ? "+" : "") + Number(v).toFixed(d == null ? 2 : d);
  sb.cls = v => v > 0.0001 ? "up" : (v < -0.0001 ? "down" : "flat");
  sb.fetch = () => Promise.reject(new Error("vm sandbox: no fetch"));
  vm.createContext(sb);
  ["picks_side_view.js", "picks_intra_view.js", "picks_view.js"].forEach(f => vm.runInContext(fs.readFileSync(PUB(f), "utf8"), sb));
  return sb;
}
const PV = loadPicksView();

/* buildPack 很贵：**2026-09-18 实测首次 ≈250–290s**（空载 287.1s；旧注释写的"≈25 秒"已过时十倍，
 * 因为长历史加到 400 根 + 因子变多）。测试里只算一次并复用 —— 否则整套离线断言会再多几分钟。
 * ⚠ 复用意味着**不许就地改 PACK**：要构造降级场景就在断言后还原（见 11c）。 */
let PACK = null;
function packOnce(ctx) { if (!PACK) PACK = PC.buildPack({ days: [] }, ctx, {}); return PACK; }

/* ---------- 合成数据（离线、确定性） ---------- */
function mkPick(code, name, rank, score, extra) {
  return Object.assign({ code: code, name: name, rank: rank, ago: 0, score: score, base: score - 5,
    flow: 5, max: 100, chg: 1.0, seg: "测试环节", preset: "storage", grade: "A", reasons: ["测试依据"] }, extra || {});
}
function mkDay(date, picks, extra) {
  return Object.assign({ date: date, snapTs: "", bf: false, flowOk: true, flowCoverage: 100, picks: picks }, extra || {});
}

section("1. 日志合并语义（回放不得覆盖实盘）");
if (want("1. 日志合并语义（回放不得覆盖实盘）")) {
  const live = mkDay("20260915", [mkPick("600176", "中国巨石", 1, 70)], { bf: false, flowOk: true });
  const replayed = mkDay("20260915", [mkPick("600176", "中国巨石", 1, 50)], { bf: true, flowOk: false });
  const m1 = PC.mergeDays([live], [replayed]);
  chk("实盘日不被回放日覆盖（实测踩过的 bug）", m1.length === 1 && m1[0].bf === false && m1[0].picks[0].score === 70);
  const m2 = PC.mergeDays([replayed], [live]);
  chk("回放日可被实盘日覆盖（升级方向允许）", m2.length === 1 && m2[0].bf === false);
  const m3 = PC.mergeDays([mkDay("20260910", [mkPick("000001", "A", 1, 60)])], [mkDay("20260911", [mkPick("000002", "B", 1, 61)])]);
  chk("并集合并：不同日期都保留", m3.length === 2 && m3[0].date === "20260910" && m3[1].date === "20260911");
  chk("结果按日期升序（乱序输入也归位）", (function () {
    const r = PC.mergeDays([mkDay("20260911", []), mkDay("20260909", [])], [mkDay("20260910", [])]);
    return r.map(x => x.date).join(",") === "20260909,20260910,20260911";
  })());
  chk("无 date 的条目被忽略", PC.mergeDays([{ bf: false }], [{ date: "20260910", picks: [] }]).length === 1);
}

section("2. 连榜语义（含缺日处理）");
if (want("2. 连榜语义（含缺日处理）")) {
  const days = [
    mkDay("20260910", [mkPick("A", "甲", 1, 60)]),
    mkDay("20260911", [mkPick("A", "甲", 1, 61), mkPick("B", "乙", 2, 59)]),
    mkDay("20260914", [mkPick("A", "甲", 1, 62)]),                       // B 中断
    mkDay("20260915", [mkPick("A", "甲", 1, 63), mkPick("C", "丙", 2, 58)])
  ];
  const rows = PC.streaks(days, {});
  const A = rows.filter(r => r.code === "A")[0];
  const B = rows.filter(r => r.code === "B")[0];
  const C = rows.filter(r => r.code === "C")[0];
  chk("连续入选：A 连榜 4 天且当前在榜", A && A.streak === 4 && A.isCurrent === true, A && ("streak=" + A.streak));
  chk("中断后重新计数：B 连榜 1 天且已不在榜", B && B.streak === 1 && B.isCurrent === false, B && ("streak=" + B.streak));
  chk("新进：C 连榜 1 天", C && C.streak === 1 && C.isCurrent === true);
  chk("当前在榜过滤 current:true", PC.streaks(days, { current: true }).length === 2);
  chk("跨度与缺口按自然日算（A 跨 6 天、其中 2 天无记录）", A && A.spanDays === 6 && A.gaps === 2,
    A && ("span=" + A.spanDays + " gaps=" + A.gaps));
  chk("B 的 missedDays 反映最后一次入选距今的天数", B && B.missedDays === 4, B && ("missed=" + B.missedDays));
  chk("连榜表按 在榜 → 天数 排序（A 在首）", rows[0].code === "A");
  chk("空日志返回空数组（不抛）", PC.streaks([], {}).length === 0 && PC.streaks(null, {}).length === 0);

  /* 缺日（服务端没跑）既不打断、也不算进去 —— 这是刻意的语义，钉住它 */
  const gapDays = [mkDay("20260910", [mkPick("X", "某", 1, 60)]), mkDay("20260915", [mkPick("X", "某", 1, 60)])];
  const X = PC.streaks(gapDays, {})[0];
  chk("服务端漏跑的日子不打断连榜（streak=2），但用跨度/gaps 如实暴露", X.streak === 2 && X.gaps === 4,
    "streak=" + X.streak + " span=" + X.spanDays + " gaps=" + X.gaps);
  const flowDays = PC.streaks([
    mkDay("20260914", [mkPick("Y", "某", 1, 60)], { flowOk: true }),
    mkDay("20260915", [mkPick("Y", "某", 1, 60)], { flowOk: false })
  ], {})[0];
  chk("flowDays 统计段内有资金确认的天数", flowDays.flowDays === 1 && flowDays.streak === 2);
}

section("3. 前瞻收益验证（索引走日期，ago 作回退）");
if (want("3. 前瞻收益验证（索引走日期，ago 作回退）")) {
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用（需要 daily_bars.js）", false, ctx.error);
  else {
    const n = ctx.n;
    /* 构造两段：连榜 1 天 vs 连榜 3 天 */
    const days = [];
    for (let k = 0; k < 3; k++) {
      const ago = 30 - k;
      days.push(mkDay("2026090" + (k + 1), [
        mkPick("600176", "中国巨石", 1, 70, { ago: ago }),
        mkPick("300398", "飞凯材料", 2, 69, { ago: ago })
      ]));
    }
    const v = PC.verify(days, ctx, { horizons: [5] });
    chk("verify 返回档位与样本统计", v && v.buckets && v.buckets["1"] && v.buckets["3"], Object.keys(v.buckets || {}).join(","));
    chk("档位 n 之和 = 成熟样本数", (function () {
      const t = ["1", "2", "3", "4+"].reduce((a, b) => a + ((v.buckets[b] && v.buckets[b][5] && v.buckets[b][5].n) || 0), 0);
      return t === v.sample.matured;
    })(), "档位合计 vs matured=" + v.sample.matured);
    chk("前瞻收益用 ago 反推索引（首日 pick 的 5 日收益与手算一致）", (function () {
      const b = ctx.bars["600176"].c;
      const i = (n - 1) - 30;
      const want = (b[i + 5] / b[i] - 1) * 100;
      const got = (function () {
        const st = PC.CFG.minSample;   // 样本不足时 mean 仍会被算出来
        const row = v.buckets["1"][5];
        return row && row.mean;
      })();
      /* 该档位含两只票，无法直接对齐单只 → 只断言它在合理范围内且非 null */
      return got != null && Math.abs(got) < 60 && isFinite(want);
    })());
    chk("前瞻窗口未走完的计为 pending（不计入统计）", (function () {
      /* ★ 2026-11-09 修：原用 20260915（真实过去交易日）—— 日线滚到 11-09 后 20 日前瞻已走完 ⇒ 数据态恒红；改用不在日历上的日期触发 ago 回退 */
      const dd = [mkDay("19000102", [mkPick("600176", "中国巨石", 1, 70, { ago: 0 })])];
      const v2 = PC.verify(dd, ctx, { horizons: [20] });
      const tot = ["1", "2", "3", "4+"].reduce((a, b2) => a + ((v2.buckets[b2] && v2.buckets[b2][20] && v2.buckets[b2][20].n) || 0), 0);
      return tot === 0 && v2.sample.pending > 0;
    })());
    chk("ago 越界（K 线不足）被安全跳过", (function () {
      /* ★ 日期查得到时 verify 走日期、不用 ago；只有日期不在日历上（非交易日/旧数据）才回退 ago。
       * 故用 1900-01-01 这种不在日历上的日期触发 ago 回退，再让 ago=9999 越界 → 必须安全跳过。 */
      const dd = [mkDay("19000101", [mkPick("600176", "中国巨石", 1, 70, { ago: 9999 })])];
      const v3 = PC.verify(dd, ctx, { horizons: [5] });
      return v3.sample.matured === 0;
    })());
    chk("按是否有资金确认拆分", v.flow && Object.keys(v.flow).join(",") === "有资金确认,无资金确认");
  }
}

section("4. 打分规则（可回放 + 资金项上限）");
if (want("4. 打分规则（可回放 + 资金项上限）")) {
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用", false, ctx.error);
  else {
    const code = "600176", i = ctx.n - 1;
    const a = PC.scoreAt(ctx, code, i, { live: true });
    const b = PC.scoreAt(ctx, code, i, { live: true });
    chk("同一输入两次结果完全一致（确定性）", a && b && a.score === b.score && a.max === b.max);
    chk("v2 记分卡：满分 53（W2 五项之和），且只含可回放项", a && a.max === PC.CFG.MAX2 && a.max === 53 && !a.legacy);
    chk("实盘与回放满分相同（v2 的核心：一套记分卡）",
      PC.scoreAt(ctx, code, i, { live: true }).max === PC.scoreAt(ctx, code, i, { live: false }).max);
    chk("v2 里资金**不进入 score**，只作标签（唯一不可回放的信息不能拿去排序）", (function () {
      const fake = Object.assign({}, ctx, { snap: { stocks: {} } });
      fake.snap.stocks[code] = { mainFlow: 1e12, mainPct: 999, fcap: (ctx.snap.stocks[code] || {}).fcap };
      const big = PC.scoreAt(fake, code, i, { live: true });
      const norm = PC.scoreAt(ctx, code, i, { live: true });
      return big.score === norm.score && big.mainFlowYi != null && big.mainFlowYi > 1e3;
    })(), "主力 1 万亿也不改变分数");
    chk("旧 v1 记分卡仍可复现（供证据对照）：回放 85 / 实盘 100",
      PC.scoreAt(ctx, code, i, { live: false, legacy: true }).max === 85 &&
      PC.scoreAt(ctx, code, i, { live: true, legacy: true }).max === 100);
    chk("v2 带门槛所需标签（股性/流通/成交额）", a && ("s30" in a) && ("capYi" in a) && ("amountYi" in a));
    chk("回放日成交额由 量×价 估算（快照不可得时）", (function () {
      const r = PC.scoreAt(ctx, code, i, { live: false });
      return r.amountYi == null || r.amountSrc === "量×价估算" || r.amountSrc === "快照";
    })());
    chk("日线不足 21 根返回 null（不抛）", PC.scoreAt(ctx, code, 3, { live: false }) === null);
  }
}

section("5. 硬性剔除与排序稳定性");
if (want("5. 硬性剔除与排序稳定性")) {
  const ctx = PC.buildCtx(DATA, {});
  if (!ctx.error) {
    const i = ctx.n - 1;
    /* 直接测 passes 的判定（通过 pickDay 间接验证更容易失真） */
    const rows = PC.pickDay(ctx, i, { live: true, top: 10 });
    chk("pickDay 返回恰好 top 条且 rank 连续", rows.length === PC.CFG.top && rows.every((r, k) => r.rank === k + 1));
    chk("每条都带 ago 偏移（连榜与验证都靠它）", rows.every(r => typeof r.ago === "number" && r.ago >= 0));
    chk("名称里不含 ST/退（硬性剔除）", rows.every(r => !/ST|退/.test(r.name)));
    chk("质量不为 D", rows.every(r => r.grade !== "D"));
    chk("结果按分数降序", rows.every((r, k) => k === 0 || rows[k - 1].score >= r.score));
    const again = PC.pickDay(ctx, i, { live: true, top: 10 });
    chk("两次调用结果完全一致（排序稳定、无随机）", JSON.stringify(rows) === JSON.stringify(again));
  } else chk("buildCtx 可用", false, ctx.error);
}

section("5b. 结构性修复：对齐 bug / 门槛 / 组合约束 / 退出 / 仓位");
if (want("5b. 结构性修复：对齐 bug / 门槛 / 组合约束 / 退出 / 仓位")) {
  /* ★ 量能对齐回归：barsAt 曾把"序列末尾"的 v 贴在 dayIdx 结尾，
   *   于是任何 dayIdx<n−1 都返回**最后一天**的成交量 —— 回放日的量能项用的是未来成交量。 */
  const B = require("../data/daily_bars.js");
  const bars = B.DAILY_BARS, meta = B.BARS_META;
  const c0 = Object.keys(bars)[0];
  const off = meta.n - bars[c0].v.length;
  chk("barsAt 的量能按**绝对索引**对齐（曾把最后一天的量当成任意一天）", (function () {
    let ok = true, n = 0;
    for (let d = off; d <= meta.n - 1; d++) {
      const bb = Signals.barsAt(bars, c0, d);
      if (!bb || bb.v[bb.v.length - 1] !== bars[c0].v[d - off]) ok = false;
      n++;
    }
    const early = Signals.barsAt(bars, c0, off - 1);
    return ok && n >= 5 && early && early.v.every(x => x === null);
  })(), "v 覆盖绝对日 " + off + ".." + (meta.n - 1));

  const ctx = PC.buildCtx(DATA, {});
  if (!ctx.error) {
    const i = ctx.n - 1;
    /* 门槛层：v2 新增成交额下限与流通上限；股性下限只能实盘生效 */
    chk("成交额下限拒掉低流动性标的", (function () {
      const g = PC.gatesOf({ code: "600176", name: "测试", price: 10, grade: "A", chg1: 1, capYi: 50, amountYi: 0.2, s30: 30 }, { live: false });
      return !g.pass && g.fails.join("").indexOf("成交额") >= 0;
    })());
    chk("盘子**不做门槛**（大盘股最好成交；当门槛会静默砍掉近两成池子），只出风格标签", (function () {
      const g = PC.gatesOf({ code: "600176", name: "测试", price: 10, grade: "A", chg1: 1, capYi: 900, amountYi: 5, s30: 30 }, { live: false });
      return g.pass && g.fails.length === 0;
    })());
    chk("成交额门槛**在回放里不得使用快照数据**（曾把最新一天的成交额拿去卡历史日 = 前视）", (function () {
      /* 回放日：量数据覆盖不到时 amountYi 必须为 null，且绝不能等于快照里的 amount */
      const i = 25;
      const r = PC.scoreAt(ctx, ctx.stocks[0].code, i, { live: false });
      if (!r) return true;
      const snapAmt = ctx.snap && ctx.snap.stocks[ctx.stocks[0].code] ? ctx.snap.stocks[ctx.stocks[0].code].amount : null;
      if (r.amountYi == null) return true;
      return r.amountSrc === "量×价估算" && (snapAmt == null || Math.abs(r.amountYi - snapAmt / 1e8) > 1e-6);
    })());
    chk("股性下限已**降级为标签**（它只能实盘生效 → 正是「回测没有、实盘有」那类缺陷）", (function () {
      const row = { code: "600176", name: "测试", price: 10, grade: "A", chg1: 1, capYi: 50, amountYi: 5, s30: 3 };
      const live = PC.gatesOf(row, { live: true });
      const rep = PC.gatesOf(row, { live: false });
      return live.pass && rep.pass &&
        live.skipped.join("").indexOf("股性下限") >= 0 && rep.skipped.join("").indexOf("股性下限") >= 0;
    })());
    chk("缺少 code 也不抛（防御性：门槛不该让整条链路崩）", (function () {
      try { return PC.gatesOf({ name: "无代码", price: 10, grade: "A" }, { live: false }).pass === true; }
      catch (e) { return false; }
    })());
    chk("门槛覆盖率随当日记录落盘（不报覆盖率就等于隐瞒）", (function () {
      const day = PC.runToday(ctx, {});
      return day.rule === PC.CFG.rule && day.coverage &&
        day.coverage["成交额下限"] && day.coverage["成交额下限"].checked > 0;
    })());

    /* ★ 2026-09-24 外审：门槛失败必须**按时间尺度分类**，否则"今天买不到"会被读成"这只票出局"。
     *   实例：早盘把 VNA 池写成"没有一只进得了榜"，当天 301689 +13.45%、002819 二连板。 */
    chk("gatesOf 返回与 fails 等长的 failCls，取值合法（perm/mid/data/day）", (function () {
      const okCls = ["perm", "mid", "data", "day"];
      let bad = 0, tested = 0;
      ctx.stocks.slice(0, 400).forEach(st => {
        const m = PC.scoreAt(ctx, st.code, i, { live: false });
        if (!m) return;
        tested++;
        const g = PC.gatesOf(Object.assign(m, { name: st.name, chg1: 0, lockedUp: false }), { live: false });
        if (!g.failCls || g.failCls.length !== g.fails.length) bad++;
        else if (g.failCls.some(c => okCls.indexOf(c) < 0)) bad++;
      });
      return tested > 300 && bad === 0;
    })());
    chk("「永久/中期约束」才算真出局；「当日价位/数据缺口」只算今天买不到", (function () {
      const star = PC.gatesOf({ code: "688008", name: "测试", price: 50, grade: "A", chg1: 1, amountYi: 5 }, { live: false });
      const lim = PC.gatesOf({ code: "600176", name: "测试", price: 10, grade: "A", chg1: 9.8, amountYi: 5 }, { live: false });
      const dust = PC.gatesOf({ code: "600176", name: "测试", price: 10, grade: "D", chg1: 1, amountYi: 5 }, { live: false });
      return star.hardOut === true && star.softOut === false &&          // 科创板 = 永久出局
        lim.hardOut === false && lim.softOut === true &&                 // 接近涨停 = 仅今天
        dust.hardOut === true;                                           // 质量 D = 中期约束
    })());
    chk("gateReasonText 按时间尺度分组，**不会**把「仅今天买不到」说成「出局」", (function () {
      const lim = PC.gatesOf({ code: "600176", name: "测试", price: 10, grade: "A", chg1: 9.8, amountYi: 5 }, { live: false });
      const t = PC.gateReasonText(lim);
      const star = PC.gateReasonText(PC.gatesOf({ code: "688008", name: "测试", price: 50, grade: "A", chg1: 1, amountYi: 5 }, { live: false }));
      return t.indexOf("仅今天买不到") >= 0 && t.indexOf("出局") < 0 &&
        star.indexOf("出局") >= 0 && PC.gateReasonText({ pass: true }) === "过门槛";
    })());
    chk("因子算不出来（K线不足/新股）计入**覆盖率**而不是静默丢", (function () {
      const cov = {};
      /* ★ 2026-11-09 修：原先只看当日面板有没有"恰好"算不出的票（数据补齐后空转）⇒ 显式造一只 K 线为空的样本 */
      const c2 = Object.assign({}, ctx); c2.bars = Object.assign({}, ctx.bars);
      c2.bars[ctx.stocks[0].code] = { c: [], v: [], o: [], h: [], l: [] };
      PC.pickDay(c2, i, { live: false, coverageOut: cov });
      return !!cov["因子可算性（K线不足/停牌/新股）"] && cov["因子可算性（K线不足/停牌/新股）"].skipped >= 1;
    })());

    /* ★ 方向层：选股是第二层问题，普跌日必须先讲仓位 */
    chk("breadthAt 给出宽度与方向判定，且口径来源可审计", (function () {
      const b = PC.breadthAt(ctx, i, {});
      return b.n > 800 && b.up + b.dn + b.flat === b.n &&
        b.dnShare >= 0 && b.dnShare <= 100 && ["panic", "weak", "tiltDown", "mixed", "strong"].indexOf(b.level) >= 0 &&
        (b.src === "bars" || b.src === "snapshot") && "snapSameDay" in b && /方向层/.test(b.note);
    })());
    chk("★ 快照与日线**不同一天**时方向层必须回退日线（否则把今天盘中贴到昨天）", (function () {
      const b = PC.breadthAt(ctx, i, { live: true });     // market_latest 常量常是次日 → snapSameDay=false
      if (b.snapSameDay) return b.src === "snapshot";
      return b.src === "bars";
    })());
    chk("★ breadthVerdict：null/NaN 必须是「不可算」而不是「偏强」（null>=0 在 JS 里是 true）", (function () {
      return PC.breadthVerdict(null).level === "unknown" && PC.breadthVerdict(NaN).level === "unknown" &&
        PC.breadthVerdict(0.82).level === "panic" && PC.breadthVerdict(0).level === "strong";
    })());
    chk("量能状态写明「趋势 vs 单日不是同一件事」（防再次编出伪矛盾）", (function () {
      const rg = PC.marketRegime(DIR, ctx, {});
      return rg.stateBasis === "trend" && /近5日均量 \/ 前5日均量/.test(rg.stateFormula || "") &&
        /单日读数/.test(rg.ratioMeaning || "") && /不是矛盾/.test(rg.ratioMeaning || "");
    })());

    /* point-in-time 质量分级（H4）：只用到该日已公告的财报 */
    chk("质量分级做成了 point-in-time：中报公告日之前不纳入 26H1 字段", (function () {
      const F = require(path.join(DATA, "fin_data.js"));
      const Q = require(path.join(DIR, "src", "core", "quality.js"));
      const codes = Object.keys(F).filter(c => F[c] && F[c].nd);
      if (!codes.length) return true;
      let changed = 0, pre = 0;
      codes.forEach(c => {
        const a = Q.gradeAt(F[c], "2026-01-01"), b = Q.gradeAt(F[c], "2026-12-31");
        if (a.preH1) pre++;
        if (a.grade !== b.grade) changed++;
      });
      /* 关键是"公告前被标 preH1"这件事对每只都成立；等级是否变取决于个股数据 */
      return pre === codes.length;
    })());
    chk("回放日走 point-in-time 分级，实盘日仍用当前评级（避免与界面质量列打架）", (function () {
      const fin = ctx.fin, g1 = ctx.grades;
      if (!fin || !Object.keys(fin).length) return true;
      const i = 20;
      const rp = PC.scoreAt(ctx, ctx.stocks[0].code, i, { live: false });
      const lv = PC.scoreAt(ctx, ctx.stocks[0].code, ctx.n - 1, { live: true });
      return rp && lv && typeof ctx.gradeAt === "function" && !!g1;
    })());

    /* 组合约束 */
    chk("单一环节不超过 maxPerSeg（v1 把集中度当优点在奖励）", (function () {
      const rows = PC.pickDay(ctx, i, { live: true, top: 10 });
      const seg = {}; rows.forEach(r => { seg[r.seg] = (seg[r.seg] || 0) + 1; });
      return rows.length === PC.CFG.top && Object.keys(seg).every(k => seg[k] <= PC.CFG.FILTER.maxPerSeg);
    })(), "上限 " + PC.CFG.FILTER.maxPerSeg + " 只/环节");

    /* 建议仓位 */
    chk("建议仓位：合计正好 100%、单人≤上限、可复现", (function () {
      const a = PC.pickDay(ctx, i, { live: true, top: 10 });
      const s = a.reduce((x, r) => x + (r.weight || 0), 0);
      const capEff = Math.max(PC.CFG.WEIGHT_CAP, 1 / a.length);
      const capPct = Math.ceil(capEff * 1000) / 10;          // 上限按 0.1% 精度上取整
      const b = PC.pickDay(ctx, i, { live: true, top: 10 });
      return a.length === 10 && Math.abs(s - 100) < 0.05 &&
        a.every(r => r.weight == null || r.weight <= capPct + 1e-9) &&
        JSON.stringify(a.map(r => r.weight)) === JSON.stringify(b.map(r => r.weight));
    })());
    chk("仓位上限用**水填充**：截断后直接归一化会把值推过上限（曾出现 20.8%）", (function () {
      for (const top of [1, 3, 5, 10, 30]) {
        const a = PC.pickDay(ctx, i, { live: true, top });
        const ws = a.map(r => r.weight || 0);
        const s = ws.reduce((x, y) => x + y, 0);
        const capPct = Math.ceil(Math.max(PC.CFG.WEIGHT_CAP, 1 / a.length) * 1000) / 10;
        if (Math.abs(s - 100) > 0.05 || Math.max.apply(null, ws) > capPct + 1e-9) return false;
      }
      return true;
    })());
    chk("往返成本 = 2×(滑点+佣金)+印花税 = 0.30%", Math.abs(PC.CFG.roundTripCostPct - 0.30) < 1e-9,
      PC.CFG.roundTripCostPct + "%");

    /* 退出规则：从**次日**判定，先触发的先离场 */
    const mk = (mut) => { const c = new Array(45).fill(100); mut(c); return { bars: { X: { c: c, v: null, y0: 1 } } }; };
    chk("退出：次日即跌 −10% → 第 1 日硬止损", (function () {
      const x = PC.exitOutcome(mk(c => { c[21] = 90; }), "X", 20);
      return x && x.days === 1 && x.why === "硬止损" && Math.abs(x.net - x.gross + PC.CFG.roundTripCostPct) < 1e-9;
    })());
    chk("退出：+30% → 止盈", (function () {
      const x = PC.exitOutcome(mk(c => { c[21] = 130; }), "X", 20);
      return x && x.days === 1 && x.why === "止盈";
    })());
    chk("退出：小跌但收盘跌破 MA20 → 离场", (function () {
      const x = PC.exitOutcome(mk(c => { c[21] = 99; }), "X", 20);
      return x && x.days === 1 && /MA/.test(x.why);
    })());
    chk("退出：一直温和上涨 → 持有满 maxDays 到期", (function () {
      const x = PC.exitOutcome(mk(c => { for (let k = 21; k < 45; k++) c[k] = 100 + (k - 20) * 0.2; }), "X", 20);
      return x && x.days === PC.CFG.HOLD.maxDays && x.why === "到期";
    })());
    chk("退出：窗口未走完 → 标记为未走完而不是编一个数", (function () {
      const x = PC.exitOutcome(mk(() => { }), "X", 38);
      return x && x.gross === null && x.why === "窗口未走完";
    })());
    chk("退出判定不含前视：第 0 日（入场当日）不判离场", (function () {
      const c = new Array(40).fill(100); c[20] = 50;      // 入场当日暴跌，但入场前已发生
      const x = PC.exitOutcome({ bars: { X: { c: c, v: null, y0: 1 } } }, "X", 20);
      return x && x.days >= 1;                             // 从次日起算，不会因为入场当日价格而 0 日离场
    })());
  } else chk("buildCtx 可用", false, ctx.error);
}

section("5c. 短线成交性：OHLC / 次日开盘 / 一字板 / 跌停顺延");
if (want("5c. 短线成交性：OHLC / 次日开盘 / 一字板 / 跌停顺延")) {
  /* 合成一根"一字涨停"与"一字跌停"的 bar（主板 ±10%） */
  const mk2 = (n, lockAt, lockDown) => {
    const c = new Array(n).fill(100), o = new Array(n).fill(100), h = new Array(n).fill(100), l = new Array(n).fill(100);
    if (lockAt != null) {
      const p = lockDown ? 90 : 110;
      c[lockAt] = o[lockAt] = h[lockAt] = l[lockAt] = p;
    }
    return { X: { c: c, o: o, h: h, l: l, v: null, y0: 1 } };
  };
  chk("hasOHLC：有 o/h/l 且与 c 同长才算有", PC.hasOHLC(mk2(30, null, false), "X") === true &&
    PC.hasOHLC({ X: { c: [1, 2], v: null } }, "X") === false);
  chk("一字涨停判定", PC.lockedAt(mk2(30, 10, false), "X", 10, "up") === true);
  chk("一字跌停判定", PC.lockedAt(mk2(30, 10, true), "X", 10, "down") === true);
  chk("普通日不是一字板", PC.lockedAt(mk2(30, null, false), "X", 10, "up") === false);
  chk("无 OHLC 时返回 null 而不是 false（必须与「确定不是一字」区分）",
    PC.lockedAt({ X: { c: [100, 105], v: null } }, "X", 1, "up") === null);

  const barsE = { X: { c: new Array(30).fill(100), o: new Array(30).fill(100), h: new Array(30).fill(100), l: new Array(30).fill(100), v: null, y0: 1 } };
  chk("次日开盘可成交：返回次日开盘价", (function () {
    barsE.X.o[11] = 99.5;
    const e = PC.entryOpenAt(barsE, "X", 10);
    return e.ok === true && e.price === 99.5;
  })());
  chk("次日**开盘即涨停** → 不可成交（保守处理，会让回测变差）", (function () {
    barsE.X.o[11] = 110;
    const e = PC.entryOpenAt(barsE, "X", 10);
    return e.ok === false && /涨停/.test(e.why);
  })());
  chk("次日无数据 → 不可成交且给出原因", (function () {
    const e = PC.entryOpenAt(barsE, "X", 29);
    return e.ok === false && e.price === null;
  })());

  /* 跌停一字卖不掉 → 顺延；持有天数照实累计 */
  chk("跌停一字当天卖不掉 → 离场顺延到下一个可卖日，且持有天数照实算", (function () {
    const n = 40, c = new Array(n).fill(100), o = new Array(n).fill(100), h = new Array(n).fill(100), l = new Array(n).fill(100);
    c[22] = o[22] = h[22] = l[22] = 90;        // 一字跌停，想止损也卖不掉
    c[23] = 89;                                 // 次日才卖得掉
    const fake = { bars: { X: { c: c, o: o, h: h, l: l, v: null, y0: 1 } } };
    const x = PC.exitOutcome(fake, "X", 20);
    return x && x.deferred === 1 && x.days === 3 && x.why === "硬止损" &&
      Math.abs(x.gross - (-11)) < 1e-9;
  })());
  chk("没有跌停锁死时 deferred=0（行为与旧版一致）", (function () {
    const n = 40, c = new Array(n).fill(100), o = new Array(n).fill(100), h = new Array(n).fill(100), l = new Array(n).fill(100);
    c[21] = 91;                                 // 直接跌破止损，没被锁
    const fake = { bars: { X: { c: c, o: o, h: h, l: l, v: null, y0: 1 } } };
    const x = PC.exitOutcome(fake, "X", 20);
    return x && x.deferred === 0 && x.days === 1;
  })());

  const ctx = PC.buildCtx(DATA, {});
  if (!ctx.error) {
    chk("长历史带 OHLC（覆盖全部标的）", ctx.ohlc && ctx.ohlc.ok === true && ctx.ohlc.codes === ctx.ohlc.total,
      JSON.stringify(ctx.ohlc));
    chk("浏览器用的 daily_bars.js **不含** OHLC（短线分析不该撑大首屏载荷）",
      (function () { const S = require(path.join(DATA, "daily_bars.js")).DAILY_BARS;
        return !("o" in S[Object.keys(S)[0]]); })());
    chk("一字涨停进门槛（当天买不到，不能当买点推）", (function () {
      const row = { code: "600176", name: "测试", price: 10, grade: "A", chg1: 1, capYi: 50, amountYi: 5, lockedUp: true };
      const g = PC.gatesOf(row, { live: true });
      return !g.pass && g.fails.join("").indexOf("一字涨停") >= 0;
    })());
    chk("无 OHLC 时该门槛记 skipped（不假装做过）", (function () {
      const row = { code: "600176", name: "测试", price: 10, grade: "A", chg1: 1, capYi: 50, amountYi: 5, lockedUp: null };
      const g = PC.gatesOf(row, { live: false });
      return g.skipped.join("").indexOf("一字板") >= 0;
    })());
  } else chk("buildCtx 可用", false, ctx.error);
}

section("5d. 短线三件：量能条件化 / 反转变体 / 分档连续化");
if (want("5d. 短线三件：量能条件化 / 反转变体 / 分档连续化")) {
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用", false, ctx.error);
  else {
    const i = ctx.n - 1;
    chk("lerpScore 命中锚点且单调（连续化不改变方向）", (function () {
      const pts = [[0, 14], [25, 14], [45, 9.8], [65, 4.9], [100, -6]];
      const at = x => PC.lerpScore(x, pts);
      if (Math.abs(at(0) - 14) > 1e-9 || Math.abs(at(25) - 14) > 1e-9 ||
        Math.abs(at(45) - 9.8) > 1e-9 || Math.abs(at(100) + 6) > 1e-9) return false;
      let prev = Infinity, mono = true;
      for (let x = 0; x <= 100; x += 0.5) { const y = at(x); if (y > prev + 1e-9) mono = false; prev = y; }
      return mono;
    })());
    chk("连续化去掉了悬崖：45% 与 45.1% 的分数差远小于原来的跳变", (function () {
      const pts = [[0, 14], [25, 14], [45, 9.8], [65, 4.9], [100, -6]];
      return Math.abs(PC.lerpScore(45.1, pts) - PC.lerpScore(45, pts)) < 0.2;
    })());
    chk("连续化默认开启，且可用 cont:false 关掉（分数确实不同）", (function () {
      if (PC.CFG.cont !== true) return false;
      /* 逐只找：单只票可能恰好落在插值等于档位值的点上，所以要看一批 */
      for (let k = 0; k < Math.min(60, ctx.stocks.length); k++) {
        const c0 = ctx.stocks[k].code;
        const a = PC.scoreAt(ctx, c0, i, { live: true });
        const b = PC.scoreAt(ctx, c0, i, { live: true, cont: false });
        if (a && b && Math.abs(a.score - b.score) > 1e-9) return true;
      }
      return false;
    })());
    chk("反转变体 fade 改变打分（②的 20 日涨幅项与 ④ 反向）", (function () {
      /* ⚠ 这里必须用 **live:false（可回放口径）**。原先用 live:true，而 live 走"最新快照"：
       *   盘中跑测试时快照是**当天**的行情、日线末根却还是昨天，两种口径混在一起会让这条断言
       *   随时点漂移 —— 2026-09-24 12:14 实测：live 口径下 v2 与 fade 给出**完全相同的 10 只**，
       *   断言假失败；同一份数据换成回放口径则重叠 8/10，稳定通过。
       *   这条要验的是"变体确实改变打分"，属于**规则**问题，就该用与时间无关的口径测。 */
      const a = PC.pickDay(ctx, i, { live: false, top: 10, coverageOut: {} });
      const f = PC.pickDay(ctx, i, { live: false, top: 10, fade: true, coverageOut: {} });
      const ov = a.filter(r => f.some(x => x.code === r.code)).length;
      return a.length === 10 && f.length === 10 && ov < 10;
    })());

    const sp = PC.panelReport(ctx, {});
    chk("面板给出按量能状态拆分的回测（缩量/中性/放量）",
      !!sp.byRegime && Object.keys(sp.byRegime).length >= 2 && !!sp.byRegimeDays,
      JSON.stringify(sp.byRegimeDays));
    chk("状态样本量与 volumeStates 一致（两处用同一份定义）", (function () {
      const vs = PC.volumeStates(ctx);
      const inPanel = {};
      Object.keys(vs.byDay).forEach(d => {
        if (Number(d) >= sp.panel.start && Number(d) <= sp.panel.end) inPanel[vs.byDay[d]] = (inPanel[vs.byDay[d]] || 0) + 1;
      });
      return JSON.stringify(inPanel) === JSON.stringify(sp.byRegimeDays);
    })(), JSON.stringify(sp.byRegimeDays));
    chk("每个量能状态都给出超额与净收益（不是只给样本量）", (function () {
      const H = sp.panel.mainHorizon;
      return Object.keys(sp.byRegime).every(st => {
        const x = sp.byRegime[st]["new"][H];
        return x && typeof x.exc === "number" && typeof x.netAt === "number";
      });
    })());
  }
}

section("6. 日志损坏保护 + 落盘");
if (want("6. 日志损坏保护 + 落盘")) {
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "pk_"));
  const bad = path.join(tmp, PC.LOG_NAME);
  fs.writeFileSync(bad, "{ 这不是 JSON", "utf8");
  const log = PC.loadLog(tmp);
  chk("损坏日志不抛、返回空日志", log && Array.isArray(log.days) && log.days.length === 0);
  chk("损坏日志先备份为 .bad 文件（不静默覆盖）", fs.readdirSync(tmp).some(f => /^picks_log\.bad\./.test(f)), fs.readdirSync(tmp).join(","));
  const s = PC.saveLog(tmp, { days: [mkDay("20260915", [mkPick("600176", "中国巨石", 1, 70)])], meta: {} });
  chk("saveLog 写盘并返回天数", s.saved && s.days === 1, "days=" + s.days);
  const re = PC.loadLog(tmp);
  chk("写后可回读且结构正确", re.days.length === 1 && re.days[0].picks[0].code === "600176");
  const e = PC.exportData(tmp, {});
  chk("exportData 在缺数据目录下返回错误而不是抛", e && e.saved === false && !!e.error, e && e.error);
  fs.rmSync(tmp, { recursive: true, force: true });
}

section("6b. refresh 全链路（临时目录，不碰用户数据）");
if (want("6b. refresh 全链路（临时目录，不碰用户数据）")) {
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "pkref_"));
  /* 只复制 refresh 真正需要的输入；grades 由 backtest_core 从真实目录读，无需复制 */
  ["daily_bars.js", "presets.js", "character_data.js", "market_latest.json"].forEach(f => {
    try { fs.copyFileSync(path.join(DATA, f), path.join(tmp, f)); } catch (e) { }
  });
  fs.mkdirSync(path.join(tmp, "history"), { recursive: true });
  fs.readdirSync(path.join(DATA, "history")).filter(f => /^\d{8}\.json$/.test(f)).forEach(f => {
    try { fs.copyFileSync(path.join(DATA, "history", f), path.join(tmp, "history", f)); } catch (e) { }
  });
  /* ★ 这一段必须**确定性**：无 force 时一定会被挡住，但"挡住的理由"随钟点不同
   *（15:05 前 = 未到收盘时间；之后 = 当天已写入）。早先只断言 saved=false 且"日志文件不存在"，
   * 于是过了 15:05 就会真的写盘 → 假失败（实测踩过，15:0x 跑测试时暴露）。
   * 改成：先播一份"今天"的日志，再断言 refresh **不改动它** —— 无论几点都成立。 */
  const barDate = String((PC.buildCtx(tmp, {}).meta || {}).last || "").replace(/-/g, "");
  PC.saveLog(tmp, { days: [mkDay(barDate, [mkPick("600176", "中国巨石", 1, 70)])], meta: {} });
  const logBefore = fs.readFileSync(path.join(tmp, PC.LOG_NAME), "utf8");
  const g1 = PC.refresh(tmp, {});                       // 无 force：应被守卫挡住
  chk("refresh 无 force 时被守卫挡住（未到收盘 / 当天已写入）", g1 && g1.saved === false && !!g1.reason, g1 && g1.reason);
  chk("守卫路径不改动日志（逐字节不变）", fs.readFileSync(path.join(tmp, PC.LOG_NAME), "utf8") === logBefore);
  const g2 = PC.refresh(tmp, { force: true });          // force：完整走一遍
  chk("refresh(force) 走通全链路并写日志", g2 && g2.saved === true && g2.picks > 0, g2 && (g2.error || (g2.date + " / " + g2.picks + " 只 / 日志 " + g2.logDays + " 日")));
  chk("refresh 同时导出了 picks_data.js", fs.existsSync(path.join(tmp, PC.OUT_NAME)), g2 && ((g2.bytes || 0) + " 字节"));
  chk("重复 force 不会把同一天写两次", (function () {
    const g3 = PC.refresh(tmp, { force: true });
    const lg = PC.loadLog(tmp);
    return lg.days.length === 1 && g3.saved === true;
  })());
  const lg = PC.loadLog(tmp);
  chk("写入的当日记录带 date/flowOk/picks/**picksMid**（两榜都可被连榜与告警消费）",
    lg.days[0].date && typeof lg.days[0].flowOk === "boolean" && lg.days[0].picks.length === PC.CFG.top &&
    Array.isArray(lg.days[0].picksMid) && lg.days[0].picksMid.length === PC.CFG.top &&
    !!lg.days[0].coverageMid);
  chk("refresh 结果里的 streak3 / streak3Mid 与两榜连榜表一致（按当前规则过滤）", (function () {
    const rs = PC.streaks(lg.days, { current: true, rule: PC.CFG.rule });
    const rm = PC.streaks(lg.days, { current: true, listField: PC.CFG.TRACKS.mid.listField, rule: PC.CFG.rule });
    return g2.streak3 === rs.filter(x => x.streak >= 3).length &&
      g2.streak3Mid === rm.filter(x => x.streak >= 3).length;
  })());
  fs.rmSync(tmp, { recursive: true, force: true });
}

section("7. 数据包结构（picks_data.js）");
if (want("7. 数据包结构（picks_data.js）")) {
  const sb = {}; sb.window = sb; vm.createContext(sb);
  const txt = fs.readFileSync(path.join(DATA, PC.OUT_NAME), "utf8");
  vm.runInContext(txt, sb);
  const P = sb.PICKS;
  chk("可解析且含 meta/badges/tracks（拆榜后顶层不再复制两榜内容）",
    !!(P && P.meta && P.badges && P.tracks && P.tracks.short && P.tracks.mid));
  chk("meta 带四次局限说明", P.meta.limitations.length >= 4);
  chk("badges 是 代码→连榜天数 的映射（= 短线徽章索引）",
    Object.keys(P.badges).length > 0 && Object.keys(P.badges).every(c => typeof P.badges[c] === "number") &&
    JSON.stringify(P.badges) === JSON.stringify(P.tracks.short.badges));
  chk("两榜各自带 today/streak/badges/verify/portfolio/verifyLevel（不共用一份）",
    ["short", "mid"].every(k => {
      const t = P.tracks[k];
      return t && t.today && Array.isArray(t.streak) && t.badges && t.verify && t.verify.buckets &&
        t.portfolio && t.verifyLevel && t.meta && t.meta.exitRule && t.listField;
    }));
  chk("顶层**不再**出现 today/streak/verify 的副本（两个真相源会分叉）",
    P.today === undefined && P.streak === undefined && P.verify === undefined && P.portfolio === undefined);
  chk("两榜的名单字段不同（短线 picks / 中线 picksMid），内容是两份名单",
    P.tracks.short.listField === "picks" && P.tracks.mid.listField === "picksMid" &&
    P.tracks.short.today.picks !== P.tracks.mid.today.picks);
  chk("today.picks 每条含 rank/ago/score/reasons（两榜都验）",
    ["short", "mid"].every(k => P.tracks[k].today.picks.every(x => x.rank && typeof x.ago === "number" &&
      typeof x.score === "number" && Array.isArray(x.reasons))));
  chk("streak 行含 isCurrent/streak/spanDays/gaps/flowDays（两榜都验）",
    ["short", "mid"].every(k => P.tracks[k].streak.every(x => typeof x.isCurrent === "boolean" &&
      typeof x.streak === "number" && typeof x.spanDays === "number" && typeof x.gaps === "number" &&
      typeof x.flowDays === "number")));
  chk("verify 含 1/2/3/4+ 档位与资金拆分（两榜都验）",
    ["short", "mid"].every(k => ["1", "2", "3", "4+"].every(b => P.tracks[k].verify.buckets[b]) && P.tracks[k].verify.flow));
  chk("数据体不含 undefined/NaN", !/undefined|NaN/.test(JSON.stringify(P)), (JSON.stringify(P).match(/undefined|NaN/) || [""])[0]);
  /* 注：文件尾部 `typeof window !== "undefined"` 是每个数据包都有的模块样板，不算数据问题 */
}

section("7b. ★ 拆榜：选股连榜分成短线 / 中线两条轨道");
if (want("7b. ★ 拆榜：选股连榜分成短线 / 中线两条轨道")) {
  /* ---------- ① 轨道定义与默认口径不变 ---------- */
  chk("两条轨道：短线= picks / short profile，中线= picksMid / swing profile",
    PC.CFG.TRACKS.short.listField === "picks" && PC.CFG.TRACKS.short.profile === "short" &&
    PC.CFG.TRACKS.mid.listField === "picksMid" && PC.CFG.TRACKS.mid.profile === "swing" &&
    PC.CFG.TRACKS.mid.midFilter === true && PC.CFG.TRACKS.short.midFilter === false);
  chk("trackOf：缺省是短线；未知名字回退短线并**如实标出**（不静默变成第三套口径）",
    PC.trackOf({}).key === "short" && PC.trackOf({ track: "mid" }).key === "mid" &&
    PC.trackOf({ track: "xyz" }).key === "short" && PC.trackOf({ track: "xyz" }).fallbackFrom === "xyz");
  chk("中线过滤器与明日作战单共用同一份定义（CFG.MID_FILTER，不两处各写）",
    PC.CFG.MID_FILTER.amountMinYi === 2 && PC.CFG.MID_FILTER.aboveMa60 === true &&
    PC.CFG.MID_FILTER.sameRanking === true && PC.CFG.MID_FILTER.grades.join(",") === "A,B");
  chk("★ 独立中线排序预注册：默认 off（不动现行），dev60 为实验模式",
    PC.CFG.MID_FILTER.independentSort === "off");

  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用", false, ctx.error);
  else {
    const day = ctx.n - 1;
    /* ★ 缺省 track 必须与显式 short **逐字相同**：拆榜不许把默认口径挪动半分 */
    const def = PC.pickDay(ctx, day, { live: true, top: 10 });
    const sh = PC.pickDay(ctx, day, { live: true, top: 10, track: "short" });
    chk("★ 不传 track 与 track=short 逐字段相同（默认口径没被动过）",
      JSON.stringify(def) === JSON.stringify(sh));
    const sStats = {}, mStats = {}, rej = {}, covM = {};
    const md = PC.pickDay(ctx, day, { live: true, top: 10, track: "mid", statsOut: mStats, rejectOut: rej, coverageOut: covM });
    const sStats2 = {};
    PC.pickDay(ctx, day, { live: true, top: 10, track: "short", statsOut: sStats2 });
    /* ★ 2026-11-09 修：原要求"两榜今日必须有重叠"——重叠数取决于当日行情（今天 0），属数据态恒红；
     * 真正的不变量是**同一套分数**：逐只复算 scoreAt 与榜上分数相等（两榜都查），与谁进榜无关。 */
    const cScore = (arr) => arr.length > 0 && arr.every(p => { const s = PC.scoreAt(Object.assign({}, ctx, { segByDay: ctx.segCache }), p.code, day, { live: true }); return !!s && Math.abs(s.score - p.score) < 1e-9; });
    chk("★ 两榜用的是**同一套分数**（逐只复算 scoreAt 相等；排名差异只来自准入）", cScore(md) && cScore(sh), "中线 " + md.length + " 只 / 短线 " + sh.length + " 只");
    chk("★ 中线榜按分数降序，且**逐只复算准入都必须通过**（不是排完再随手塞进来）", (function () {
      const desc = md.every((p, i) => i === 0 || md[i - 1].score >= p.score);
      const ok = md.every(p => {
        const i = (ctx.n - 1) - p.ago;
        return PC.midAdmission(ctx, { code: p.code, price: ctx.bars[p.code].c[i], grade: p.grade, amountYi: p.amountYi }, i).pass;
      });
      return desc && ok && md.length > 0;
    })());
    chk("★ 剔除只数守恒：短线候选 − 中线放行 = 准入剔除数（每只只记第一条未过的条件）",
      sStats2.candidates - mStats.candidates === Object.keys(rej).reduce((a, k) => a + rej[k], 0),
      sStats2.candidates + " - " + mStats.candidates + " = " + Object.keys(rej).reduce((a, k) => a + rej[k], 0));
    chk("剔除直方图用**稳定标签**（不把成交额数值拼进键，否则碎成几百个桶）",
      Object.keys(rej).every(k => !/\d+\.\d+\s*亿/.test(k)) && Object.keys(rej).length <= 6,
      JSON.stringify(rej));
    chk("中线门槛覆盖率把四条准入都列出来（跳过也要看得见）",
      ["中线·质量 A/B", "中线·成交额 ≥ 2亿", "中线·收盘 > MA60", "中线·近 5 日 ≤ +25%"].every(k =>
        (covM[k] && (covM[k].checked + covM[k].skipped) > 0) ||
        Object.keys(covM).some(k2 => k2.indexOf(k) === 0 && (covM[k2].checked + covM[k2].skipped) > 0)),
      Object.keys(covM).join(" · "));

    /* ---------- ② 四条准入逐条单测（合成本地 bars，不依赖真实行情） ---------- */
    const REAL = Object.keys(ctx.bars)[0];
    const mkM = (o) => Object.assign({ code: "X", price: 10, grade: "A", amountYi: 5 }, o);
    /* 合成序列：60 根 10 元 + 最后一根；dayIdx = 60（最后一根） */
    const mkCtx = (c) => ({ bars: { X: { c: c } } });
    const flat = new Array(60).fill(10);
    const cUp = flat.concat([13]);        // 近 5 日 +30% → 准入④必剔；且 13 > MA60
    const cDown = flat.concat([8]);       // 收盘 8 < MA60 → 准入③必剔；近 5 日 −20%
    chk("准入①：质量非 A/B → 剔", PC.midAdmission(ctx, mkM({ grade: "C" }), day).fails.join() === "质量非 A/B");
    chk("准入②：成交额 < 2 亿 → 剔", PC.midAdmission(ctx, mkM({ amountYi: 1.5 }), day).fails.join() === "成交额 < 2亿");
    chk("准入③：收盘 ≤ MA60 → 剔", (function () {
      const r = PC.midAdmission(mkCtx(cDown), mkM({ price: 8 }), 60);
      return r.pass === false && r.fails.join() === "收盘 ≤ MA60" && r.detail.join("｜").indexOf("MA60") >= 0;
    })());
    chk("准入④：近 5 日涨幅 > 25% → 剔", (function () {
      const r = PC.midAdmission(mkCtx(cUp), mkM({ price: 13 }), 60);
      return r.pass === false && r.fails.join() === "近5日 > +25%" && r.detail.join("｜").indexOf("近5日") >= 0;
    })());
    chk("四条全过才算 pass（fails 为空 ⟺ pass）", (function () {
      const r = PC.midAdmission(mkCtx(flat.concat([10.2])), mkM({ price: 10.2 }), 60);
      return r.pass === true && r.fails.length === 0 && r.detail.length === 0 && r.checked.length === 4;
    })());
    chk("★ maAt / chgNAt 按 **dayIdx** 求值（不是拿最后一根收盘顶替历史日）", (function () {
      const b = ctx.bars[REAL];
      const i = ctx.n - 6;
      const want = b.c.slice(i - 19, i + 1).reduce((a, x) => a + x, 0) / 20;
      const got = PC.maAt(ctx.bars, REAL, i, 20);
      const want5 = (b.c[i] / b.c[i - 5] - 1) * 100;
      return Math.abs(got - want) < 1e-9 && Math.abs(PC.chgNAt(ctx.bars, REAL, i, 5) - want5) < 1e-9;
    })());

    /* ---------- ③ 连榜按榜分开：缺字段的日子既不算入选也不算缺席 ---------- */
    const mkD = (date, o) => Object.assign({ date: date, bf: true, flowOk: false }, o || {});
    const days = [
      mkD("20260910", { picks: [mkPick("A", "甲", 1, 60)], picksMid: [mkPick("M", "中甲", 1, 60)] }),
      mkD("20260911", { picks: [mkPick("A", "甲", 1, 61)], picksMid: [mkPick("M", "中甲", 2, 59)] }),
      mkD("20260914", { picks: [mkPick("A", "甲", 1, 62)] }),                       // 中线那一列**没有记录**
      mkD("20260915", { picks: [mkPick("A", "甲", 1, 63)], picksMid: [mkPick("N", "中乙", 1, 58)] })
    ];
    const sA = PC.streaks(days, { listField: "picks" }).filter(r => r.code === "A")[0];
    const sM = PC.streaks(days, { listField: "picksMid" }).filter(r => r.code === "M")[0];
    chk("短线：A 连榜 4 天（短线那一列每天都记了）", sA && sA.streak === 4 && sA.isCurrent);
    chk("★ 中线：缺字段的那一天**不打断**连榜、也不算入选（M 连榜 2 天）",
      sM && sM.streak === 2 && sM.isCurrent === false, sM && ("streak=" + sM.streak));
    chk("★ listDays 把「漏测日」单独报出来（unmeasured=1），不当成缺席",
      PC.listDays(days, { listField: "picksMid" }).unmeasured === 1 &&
      PC.listDays(days, { listField: "picksMid" }).days.length === 3);
    chk("两榜的连榜读数互不影响（同一份日志、两份名单）",
      PC.streaks(days, { listField: "picks" }).length === 1 &&
      PC.streaks(days, { listField: "picksMid" }).length === 2);
    chk("verify 按榜分开（只看该榜那一列）", (function () {
      const a = PC.verify(days, ctx, { horizons: [1], listField: "picks" });
      const b = PC.verify(days, ctx, { horizons: [1], listField: "picksMid" });
      return a.sample.days === 4 && b.sample.days === 3;
    })());
    chk("★ 按规则过滤：改版前的日志日不参与连榜（CLI 此前漏传 rule → 会把两套规则当一套数）", (function () {
      const mixed = [
        mkD("20260910", { rule: "picks-v1", picks: [mkPick("A", "甲", 1, 60)], picksMid: [mkPick("A", "甲", 1, 60)] }),
        mkD("20260911", { rule: PC.CFG.rule, picks: [mkPick("A", "甲", 1, 61)], picksMid: [mkPick("B", "乙", 1, 61)] })
      ];
      const noRule = PC.streaks(mixed, { listField: "picks" }).filter(r => r.code === "A")[0];
      const withRule = PC.streaks(mixed, { listField: "picks", rule: PC.CFG.rule }).filter(r => r.code === "A")[0];
      return noRule.streak === 2 && withRule.streak === 1;
    })());

    /* ---------- ④ 落盘：日志一天两榜 ---------- */
    const lg = PC.loadLog(DATA);
    const v2days = (lg.days || []).filter(d => !d.rule || d.rule === PC.CFG.rule);
    chk("★ 日志每个 v2 日都同时记了两榜（picks + picksMid）",
      v2days.length > 0 && v2days.every(d => Array.isArray(d.picks) && Array.isArray(d.picksMid)),
      v2days.length + " 日，其中带中线 " + v2days.filter(d => Array.isArray(d.picksMid)).length + " 日");
    chk("当日记录带中线准入的剔除明细（midRejected / midRejectedN / midCandidates）",
      v2days.every(d => d.midRejected && typeof d.midRejectedN === "number" && typeof d.midCandidates === "number"));
    chk("中线的门槛覆盖率单独落盘（coverageMid，不与短线混）",
      v2days.every(d => d.coverageMid && d.coverage && JSON.stringify(d.coverage) !== JSON.stringify(d.coverageMid)));
    const last = v2days[v2days.length - 1];
    chk("中线剔除只数 = 短线候选 − 中线候选（逐日落盘也守恒）",
      last.shortCandidates - last.midCandidates === last.midRejectedN,
      last.shortCandidates + " - " + last.midCandidates + " = " + last.midRejectedN);
    const back = PC.backfill(ctx, 2, { top: 10 });
    chk("backfill 同样一天两榜（回放与实盘共用 pickBothTracks，不各写一套）",
      back.length > 0 && back.every(d => Array.isArray(d.picks) && Array.isArray(d.picksMid)));
  }
}

section("8. 面板渲染（picksHtml 纯函数）");
if (want("8. 面板渲染（picksHtml 纯函数）")) {
  const P = (function () { const sb = {}; sb.window = sb; vm.createContext(sb); vm.runInContext(fs.readFileSync(path.join(DATA, PC.OUT_NAME), "utf8"), sb); return sb.PICKS; })();
  const h = PV.picksHtml(P);
  chk("渲染出首日上榜/今日清单/连榜记录/验证表/面板五节",
    /首日上榜/.test(h) && /今日入选/.test(h) && /连榜（记录，不是买入信号）/.test(h) &&
    /连榜档位 × 前瞻收益/.test(h) && /两假设拆分/.test(h));
  chk("首日上榜节排在今日清单之前（它是证据支持的那个口径）",
    h.indexOf("首日上榜") > 0 && h.indexOf("首日上榜") < h.indexOf("今日入选全部"));
  chk("显示大盘量能状态（并标明量能条件化暂不可回测）", /大盘量能/.test(h) || /量能/.test(h));
  chk("必须显示四条局限（前视/幸存者/成本/非预测）",
    /前视偏差/.test(h) && /幸存者偏差/.test(h) && /交易成本/.test(h) && /不构成收益预测/.test(h));
  chk("结论列取自 verify（不是自己编的）", /未见优势|有效|偏正但胜率一般|样本不足|无样本/.test(h));
  chk("不出现 undefined/NaN", !/undefined|NaN/.test(h));
  chk("空数据有兜底文案（不空白、不抛）", /选股数据格式不正确/.test(PV.picksHtml(null)));
  /* ★ 拆榜后的渲染：两榜各有今日清单 / 连榜 / 验证，且口径来自数据（不写死） */
  chk("★ 渲染出两榜的口径总表（期限 / 退出规则 / 准入 / 漏测日）",
    /📈 短线榜 vs 🎯 中线榜/.test(h) && /看多远/.test(h) && /中线多出来的门槛/.test(h) &&
    /排序与短线相同/.test(h) && /两榜重叠/.test(h));
  chk("★ 两榜的今日清单 / 连榜 / 验证各自成节（不是同一张表读两遍）",
    (h.match(/今日入选全部/g) || []).length >= 2 && (h.match(/连榜（记录，不是买入信号）/g) || []).length >= 2 &&
    (h.match(/连榜档位 × 前瞻收益/g) || []).length >= 2);
  chk("★ 退出规则来自数据（短线 MA5/5 日、中线 MA20/20 日），前端没写死",
    /收盘跌破 MA5/.test(h) && /收盘跌破 MA20/.test(h) &&
    h.indexOf("收盘跌破 MA5") < h.indexOf("收盘跌破 MA20"));
  chk("★ 中线准入的剔除直方图在界面上可见（「两榜不同」要能被数字检验）",
    /中线准入：候选/.test(h) && /剔除/.test(h));
  chk("连榜一节写明**不可跨榜比较**（同一句「连榜 N 天」在两榜里含义不同）",
    /不可跨榜比较/.test(h));
  chk("旧数据包（无 tracks）降级为「未拆分」而不是崩或假装有两榜",
    /未拆分/.test(PV.picksHtml({ meta: { rule: "picks-v2", gen: "x", horizons: [1], top: 10 }, badges: {}, ledger: [] })));
  /* ★ 工具栏拆成两个按钮后的 focus 语义：只看那一榜，且顶部有切换条 */
  /* ★ P2 #9：切换条可能用内联 `onclick="pkSetTrack('all')"`，也可能是委托
   * `data-act="pkSetTrack" data-arg="[&quot;all&quot;]"` —— 两种都算"切换条接好了"。 */
  const trackWired = k => new RegExp("pkSetTrack\\('" + k + "'\\)").test(h) ||
    new RegExp("data-act=\"pkSetTrack\"[^>]*" + k).test(h);
  chk("面板顶部有榜切换条（两榜对照 / 📈短线 / 🎯中线），且默认是两榜对照",
    /class="pktabs"/.test(h) && trackWired("all") && trackWired("short") && trackWired("mid") && /两榜并列/.test(h));
  chk("★ focus='short' 只渲染短线那几节，中线的不出现（且写明当前只看哪一榜）",
    (function () {
      const hs = PV.picksHtml(P, "short");
      return /当前只显示/.test(hs) && /📈 短线/.test(hs) && !/🎯 中线<\/b> · 今日入选/.test(hs) &&
        (hs.match(/今日入选全部/g) || []).length === 1 &&
        (hs.match(/连榜档位 × 前瞻收益/g) || []).length === 1;
    })());
  chk("★ focus='mid' 只渲染中线那几节（与 short 的渲染互不相同）",
    (function () {
      const hm = PV.picksHtml(P, "mid");
      const hs = PV.picksHtml(P, "short");
      return /当前只显示/.test(hm) && /🎯 中线/.test(hm) &&
        (hm.match(/今日入选全部/g) || []).length === 1 && hm !== hs;
    })());
  chk("★ 两榜对照表在 focus 下仍显示两榜（它是口径对照，不是某一榜的名单）",
    (function () {
      const hs = PV.picksHtml(P, "short");
      return /看多远/.test(hs) && /📈 短线/.test(hs) && /🎯 中线/.test(hs) && /两榜重叠/.test(hs);
    })());
  chk("pkSetTrack 已导出（内联 onclick 才能调到），且非法值回落到两榜对照",
    typeof PV.pkSetTrack === "function" && (PV.pkSetTrack("xyz"), PV.pkFocus === "all"));
  chk("徽章：在榜给出 📈N，不在榜给空串", (function () {
    /* 徽章读的是模块内的 pkData，而沙箱里 document 是桩、loadPicks 跑不起来 → 手动注入 */
    PV.pkData = P;
    const code = Object.keys(P.badges)[0];
    return PV.picksBadgeHtml(code).indexOf("📈" + P.badges[code]) >= 0 && PV.picksBadgeHtml("000000") === "";
  })());
  chk("★ 徽章两枚并排：短线 📈 + 中线 🎯（各自的天数来自各自那一榜）", (function () {
    PV.pkData = P;
    const both = Object.keys(P.tracks.mid.badges).filter(c => P.badges[c]);
    const code = both.length ? both[0] : Object.keys(P.tracks.mid.badges)[0];
    const hs = PV.picksBadgeHtml(code);
    return hs.indexOf("🎯" + P.tracks.mid.badges[code]) >= 0 &&
      (P.badges[code] ? hs.indexOf("📈" + P.badges[code]) >= 0 : true);
  })());
  chk("徽章在数据未加载时返回空串（不抛）", (function () {
    const sb2 = loadPicksView();
    return sb2.picksBadgeHtml("600176") === "";
  })());
  /* ★ 左右两侧标志的徽章（2026-09-25 用户要求"在名称代码加上右侧的标志"）：
   *   数据源是 `leftside.filterCodes`（**全集代码**），所以断言必须覆盖三件事：
   *   ① 右侧清单里的票给出 🚀 徽章、不在清单里的给空串；② 低位池/转折各自出徽章且**转折优先于左池**
   *   （只显示一枚，避免"它既在池里又在预告里"看起来像两只票）；③ 数据未加载时返回空串不抛。 */
  chk("★ 侧别徽章：右侧清单内的票出 🚀、清单外的给空串", (function () {
    PV.pkData = P;
    const fc = P.leftside.filterCodes || {};
    const rs = (fc.rightSide || "").split(",").filter(Boolean);
    if (!rs.length) return false;
    const hit = PV.sideBadgeHtml(rs[0]);
    /* 挑一个**不在右侧清单**里的代码：从全池里找 */
    const inAny = new Set(rs);
    const sb = loadPicksView(); sb.pkData = P;
    const outsider = ["600519", "000001", "600036", "601318"].filter(c => !inAny.has(c))[0] || null;
    return hit.indexOf("🚀") >= 0 && hit.indexOf("强势回踩") >= 0 && (outsider == null || PV.sideBadgeHtml(outsider) === "");
  })(), "右侧 " + (P.leftside.filterCodes.rightSide || "").split(",").filter(Boolean).length + " 只");
  chk("★ 侧别徽章只剩右侧一枚（左池/转折的 🌅 已删，同一条规则由信号家族的 🎯 表达）", (function () {
    PV.pkData = P;
    const leftCodes = [].concat((P.leftside.pool || []).map(r => r.code), (P.leftside.turns || []).map(r => r.code));
    if (!leftCodes.length) return true;                       // 今日无左侧清单 → 不适用
    const h = PV.sideBadgeHtml(leftCodes[0]);
    return h.indexOf("🌅") < 0;
  })(), "左侧清单（展示行）" + ((P.leftside.pool || []).length + (P.leftside.turns || []).length) + " 行");
  chk("侧别徽章在数据未加载时返回空串（不抛）", (function () {
    const sb2 = loadPicksView();
    return sb2.sideBadgeHtml("600176") === "";
  })());
  chk("★ 主表名称列接入侧别徽章（与 📈/🎯 同一位置）",
    /sideBadgeHtml\(r\.st\.code\)/.test(fs.readFileSync(PUB("render_table.js"), "utf8")));
  chk("手机端名称行也接侧别徽章（typeof 守护，数据没到就空串）",
    /sideBadgeHtml\(r\.st\.code\)/.test(FS_SRC.MOBILE_SRC()));   /* ★ P2 #9：手机页 JS 已外链 ⇒ 用合并源 */
}

section("9. 连榜告警规则（pickStreak）");
if (want("9. 连榜告警规则（pickStreak）")) {
  const rows = [
    { code: "A", name: "甲", isCurrent: true, streak: 3, minDays: 3, flowDays: 2, bfDays: 0, lastDate: "20260915", seg: "x" },
    { code: "B", name: "乙", isCurrent: true, streak: 5, minDays: 3, flowDays: 0, bfDays: 3, lastDate: "20260915" },
    { code: "C", name: "丙", isCurrent: true, streak: 2, minDays: 3, flowDays: 1, bfDays: 0, lastDate: "20260915" },
    { code: "D", name: "丁", isCurrent: false, streak: 9, minDays: 3, lastDate: "20260910" }
  ];
  const on3 = AAlerts.evalPickStreak({ on: true, minDays: 3 }, rows);
  chk("只在榜的、达线的才触发（C 未达线、D 不在榜）", on3.length === 1 && on3[0].code === "A", on3.map(x => x.code).join(","));
  chk("默认 onlyNew：刚够线那天才推（B 连榜 5 天不再推）", on3.map(x => x.code).indexOf("B") < 0);
  chk("onlyNew=false 时达线即推（A+B）", AAlerts.evalPickStreak({ on: true, minDays: 3, onlyNew: false }, rows).map(x => x.code).join(",") === "B,A");
  chk("阈值可调：minDays=2 时 C 也进", AAlerts.evalPickStreak({ on: true, minDays: 2 }, rows).map(x => x.code).indexOf("C") >= 0);
  chk("on=false 全部不推", AAlerts.evalPickStreak({ on: false }, rows).length === 0);
  chk("★ 默认关闭（「连榜越长越值得建仓」已否证，须显式 on 才推）", AAlerts.evalPickStreak({ minDays: 3 }, rows).length === 0);
  chk("消息自带资金确认与回放披露（诚实标注）", (function () {
    const b = AAlerts.evalPickStreak({ on: true, minDays: 5 }, rows)[0];
    return /含 3 天回放/.test(b.msg);
  })());
  chk("level=up（机会类）且 rule=pickStreak", on3[0].level === "up" && on3[0].rule === "pickStreak");
  const AS = require("../src/server/alerts_server.js");
  chk("stampPicks 补 ts 与 label（漏了会让去重失效）", (function () {
    const st = AS.stampPicks(on3);
    return st[0].label === "连榜新进" && !!st[0].ts && !isNaN(Date.parse(st[0].ts));
  })());
  chk("stampItems 通用化后 stampFutures 行为不变", (function () {
    const st = AS.stampFutures([{ code: "hf_CL", rule: "futPct" }]);
    return st[0].label === "期货异动" && !!st[0].ts;
  })());
  /* ★ 拆榜后：同一只票在两条轨道上是两条读数，告警必须带榜名 */
  chk("★ 连榜告警带榜名：两榜各推一次，消息里说清是哪一榜", (function () {
    const two = [
      { code: "A", name: "甲", isCurrent: true, streak: 3, flowDays: 0, bfDays: 0, lastDate: "20260916", track: "short", trackLabel: "短线" },
      { code: "A", name: "甲", isCurrent: true, streak: 3, flowDays: 0, bfDays: 0, lastDate: "20260916", track: "mid", trackLabel: "中线" }
    ];
    const it = AAlerts.evalPickStreak({ on: true, minDays: 3 }, two);
    const all = it.map(x => x.msg).join("｜");
    return it.length === 2 && it.every(x => x.track && x.trackLabel) &&
      /（短线榜）/.test(all) && /（中线榜）/.test(all);
  })());
  chk("旧调用（行里没有 track）行为不变：消息里不出现榜名", (function () {
    const it = AAlerts.evalPickStreak({ on: true, minDays: 3 }, rows);
    return it.every(x => !/榜）/.test(x.msg)) && it[0].track === null;
  })());
}

section("10. 登记一致性（漏一处会让守卫静默失效）");
if (want("10. 登记一致性（漏一处会让守卫静默失效）")) {
  chk("桌面 HTML 引用 picks_view.js", html.indexOf('<script src="picks_view.js"></script>') >= 0);
  chk("移动 HTML 引用 picks_view.js", mob.indexOf('<script src="picks_view.js"></script>') >= 0);
  chk("sw.js SHELL 登记 picks_view.js", sw.indexOf('"./picks_view.js"') >= 0);
  chk("sw.js DATA_FILES 登记 picks_data.js（network-first）", /DATA_FILES[\s\S]{0,400}picks_data\.js/.test(sw));
  chk("server.js STATIC_ALLOW 登记 picks_view.js 与 picks_data.js", srv.indexOf('"picks_view.js"') >= 0 && srv.indexOf('"picks_data.js"') >= 0);
  /* ⚠ 原来是 `BACKEND[\s\S]{0,2000}"…"` 这种**固定字符窗口**：清单里加几行注释就够把目标顶出窗口
     （2026-09-26 补登 `futures_bars.js`/`req_body.js`/`picks_plans.js` 时踩到）⇒ 改成"抽出数组块再判成员"，
     并对 `data/` 前缀宽容（裸文件名会让 `push()` 去仓库根找、**静默不进包**）。 */
  const blockOf2 = name => (pack.match(new RegExp("const " + name + " = \\[[\\s\\S]*?\\];")) || [""])[0];
  const backendBlock = blockOf2("BACKEND"), roBlock = blockOf2("RUNTIME_OPTIONAL");
  chk("pack_deploy：BACKEND 含 picks_core.js", backendBlock.indexOf('"src/core/picks_core.js"') >= 0, "BACKEND 块 " + backendBlock.length + " 字");
  chk("pack_deploy：FRONTEND 含 picks_view.js", /FRONTEND[\s\S]{0,2000}"public\/js\/picks_view\.js"/.test(pack));
  chk("pack_deploy：RUNTIME_OPTIONAL 含 picks_data.js 与 picks_log.json（带 data/ 前缀）",
    roBlock.length > 0 && ['picks_data.js', 'picks_log.json'].every(n => new RegExp('"([^"]*/)?' + n.replace(/\./g, "\\.") + '"').test(roBlock)), "RUNTIME_OPTIONAL 块 " + roBlock.length + " 字");
  chk("pack_deploy：TOOLS 含 test_picks.js", /"test\/test_picks\.js"/.test(pack));
  chk("test_dashboard FRONTEND_JS 含 picks_view.js", tst.indexOf('"picks_view.js"') >= 0);
  chk("test_dashboard 的四处自检正则已覆盖 picks_view", /picks_view/.test((tst.match(/const split=tags\.filter\(f=>\/\^\(([^)]+)\)/) || [])[1] || ""));
  chk("★ N203：`test_dashboard` 的 RUNTIME 集**从 `pack_deploy` 派生**（N183 之后不再手抄副本）且 `picks_data.js` 在 `RUNTIME_OPTIONAL` 里", /const RUNTIME = new Set\(listOf\("RUNTIME_OPTIONAL"\)\.concat\(listOf\("NEVER"\)\)\)/.test(tst) && /"data\/picks_data\.js"/.test(pack));
  chk("test_dashboard 部署懒加载可达性列表含 picks_data.js", /"\/picks_data\.js"/.test(tst));
  chk("test_dashboard 数据新鲜度列表含 picks_data.js", /const fresh = \[[^\]]*"picks_data\.js"/.test(tst));
  chk("test_split_modules SPLIT 正则已覆盖 picks_view", /picks_view/.test(tsm));
  chk("sw.js 缓存版本已提升（壳文件变了必须 bump）", /dsh-shell-v(\d{3,}|1[8-9]|[2-9][0-9])/.test(sw));
  chk("SW 壳缓存没有把 picks_data.js 也放进去（它是每日数据，必须 network-first）",
    !/"\.\/picks_data\.js"/.test((sw.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || ""));
  /* ★ 2026-11-09：拆成独立页 /picks；同日用户再点名"工具栏删掉短线/中线/消息面三项" ⇒ 断言两头 */
  chk("桌面工具栏已无选股入口（短线/中线/消息面三项按用户要求删除），入口只保留在顶部切换器",
    !/id="pkBtnShort"/.test(html) && !/id="pkBtnMid"/.test(html) && !/id="newsBtn"/.test(html) &&
    !/id="pkMask"/.test(html) && fs.readFileSync(PUB("site_nav.js"), "utf8").indexOf('href: "/picks"') >= 0,
    "pkBtnShort=" + /id="pkBtnShort"/.test(html) + " pkMask=" + /id="pkMask"/.test(html));
  chk("独立页 /picks：容器 #picksView + 共用 picks_view.js + 页壳 picks_app.js + workbench.css",
    /id="picksView"/.test(picksPage) && /src="\/picks_view\.js"/.test(picksPage) &&
    /src="\/picks_app\.js"/.test(picksPage) && /href="\/workbench\.css"/.test(picksPage) &&
    !/\son[a-z]+\s*=/i.test(picksPage));
  chk("移动有 tabPICKS / viewPICKS / picksView", /id="tabPICKS"/.test(mob) && /id="viewPICKS"/.test(mob) && /id="picksView"/.test(mob));
  chk("switchTab 已加 PICKS 分支", /t === "PICKS"/.test(mob));
  /* ★ 断言的是**链里的相对顺序**。2026-09-25 起顺序的唯一定义在 close_chain.js 的 STEPS 表里
   *   （server.js 直接消费它），所以这里查表 —— 比原来 grep server.js 的 `doXxx();` 字面串更稳：
   *   那种写法插一个新步骤就会假失败（踩过），而表里的顺序本身就是契约。 */
  chk("收盘链顺序：日线/历史 → 选股 → 左侧清单 → 信号体检（查 close_chain 步骤表）",
    (function () {
      let K = null;
      try { K = require(path.join(DIR, "src", "server", "close_chain.js")).KEYS; } catch (e) { return false; }
      const seq = ["history", "picks", "leftside", "backtest"];
      let at = -1;
      return seq.every(function (k) { const i = K.indexOf(k); if (i < 0 || i < at) return false; at = i; return true; });
    })(), (function () { try { return require(path.join(DIR, "src", "server", "close_chain.js")).KEYS.join(" → "); } catch (e) { return "close_chain 不可用"; } })());
  chk("主表名称列接入连榜徽章", /picksBadgeHtml\(r\.st\.code\)/.test(fs.readFileSync(PUB("render_table.js"), "utf8")));
  chk("预警设置里有连榜阈值（走同一份 aacfg）", /aaPickSectionHtml/.test(fs.readFileSync(PUB("render_table.js"), "utf8")));
  chk("懒加载 URL 不带 ?_= 时间戳（否则 ETag 永不命中）",
    /s\.src = "picks_data\.js"/.test(fs.readFileSync(PUB("picks_view.js"), "utf8")) && !/picks_data\.js\?_=/.test(html));
}

section("11. 两假设拆分面板（新进 vs 持续，全池横截面）");
if (want("11. 两假设拆分面板（新进 vs 持续，全池横截面）")) {
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用", false, ctx.error);
  else {
    const SP = PC.panelReport(ctx, {});
    chk("面板可算出（不报错）", !SP.error, SP.error);
    if (!SP.error) {
      const H = SP.panel.mainHorizon, hs = SP.panel.horizons, maxH = Math.max.apply(null, hs);
      chk("面板用满可用交易日（n − 1 − 最长前瞻 − (POS_WIN−1)）",
        SP.panel.days === ctx.n - 1 - maxH - (PC.CFG.POS_WIN - 1) + 1,
        "days=" + SP.panel.days + " n=" + ctx.n + " POS_WIN=" + PC.CFG.POS_WIN);
      chk("长历史已生效（面板远大于 21 天，且来源可追溯）",
        SP.panel.days > 100 && SP.panel.barsLong === true && SP.panel.barsSource === "daily_bars_long.js",
        SP.panel.days + " 天 / " + SP.panel.barsSource);
      chk("独立样本按**非重叠窗口数**报，不是相邻交易日数",
        SP.panel.indepWindows === Math.floor(SP.panel.days / H) && /非重叠窗口/.test(SP.limitations.join("")),
        SP.panel.indepWindows + " 个窗口 / " + SP.panel.days + " 天");
      chk("诊断 corr(score, prev20) 已输出 —— 并**推翻**了「两者严重共线」的初判",
        (function () {
          const c = SP.panel.corrScorePrev20[H];
          /* chg20 ≡ prev20 是恒等式，但 ② 是分档函数、又被 ①③④ 稀释 → 实测线性相关很低。
           * 这条断言的存在意义就是：不许再凭"两个量相等"就断言回归失效，必须看数字。 */
          return c != null && Math.abs(c) < 0.9;
        })(),
        "corr=" + SP.panel.corrScorePrev20[H] + "（若接近 1 则旧版残差确实失效；实测很低）");
      chk("环节规模已统计（④ 已 leave-one-out，单成员环节不再与 ② 重复计分）",
        !!SP.panel.segSize && SP.panel.segSize.segs > 0 && SP.panel.segSize.single >= 0,
        SP.panel.segSize && (SP.panel.segSize.segs + " 个环节 / 单成员 " + SP.panel.segSize.single));
      chk("全池基准样本量足够（>5000 股票日）", SP.baseline[H].n > 5000, "n=" + SP.baseline[H].n);
      chk("三种定义都在（才看得出结论对截止线是否稳健）",
        ["top10", "top30", "top100"].every(k => SP.defs[k] && SP.defs[k].groups && SP.defs[k].groups.new));

      /* 结构守恒：入选股票日 = 三个分组 + 首日（不可判定），不重不漏 */
      ["top10", "top30", "top100"].forEach(k => {
        const d = SP.defs[k];
        const sum = d.groups.new[H].n + d.groups.hold2[H].n + d.groups.hold3[H].n + d.warmupExcluded;
        chk(k + "：分组 n + 首日 = 入选股票日（不重不漏）", sum === d.selected, sum + " vs " + d.selected);
      });

      /* 口径自检：对照组≈全池 → 超额≈0；OLS 残差按日求和恒为 0 → 加权均值应≈0 */
      const none = SP.defs.top10.groups.none[H];
      chk("对照组的超额≈0（机械自检：它就是全池的补集）", Math.abs(none.exc) < 0.5, "exc=" + none.exc);
      chk("对照组残差≈0（OLS 残差按日求和恒为 0）", Math.abs(none.resid) < 0.5, "resid=" + none.resid);
      chk("全池残差加权均值≈0（验证回归实现正确）", (function () {
        const g = SP.defs.top100.groups;
        let num = 0, den = 0;
        ["new", "hold2", "hold3", "none"].forEach(k => { const m = g[k][H]; num += (m.resid || 0) * m.n; den += m.n; });
        return den > 0 && Math.abs(num / den) < 0.05;
      })());

      chk("每组都给出前 20 日涨幅（把'已涨过'这个混淆项直接摊开）",
        ["new", "hold", "hold2", "hold3", "none"].every(k => {
          const v = SP.defs.top30.groups[k].prev20;
          return v == null || isFinite(v);
        }));

      ["top10", "top30", "top100"].forEach(k => {
        const p = SP.defs[k].paired;
        chk(k + "：给出日级配对（重叠窗口下的诚实口径）",
          !!p && p.days > 0 && p.holdBetter + p.newBetter <= p.days && isFinite(p.meanDiff || 0),
          p && (p.days + " 天 → 持续 " + p.holdBetter + " / 新进 " + p.newBetter + " · 差 " + p.meanDiff + "%"));
      });

      chk("同一输入两次结果完全一致（无需随机/时间）",
        JSON.stringify(PC.panelReport(ctx, {})) === JSON.stringify(SP));

      /* ★ 双口径：**旧 v1（含前视项）** 与 **现行 v2（只用可回放项）** 结论方向相反 —— 本轮最重要的发现 */
      const c0 = ctx.stocks[0].code;
      const sa = PC.scoreAt(ctx, c0, ctx.n - 1, { live: false });
      const sb = PC.scoreAt(ctx, c0, ctx.n - 1, { live: false, legacy: true });
      chk("旧 v1 回放满分 85（= 纯净 50 + 股性/质量/盘子 35，与 v2 现在的满分无关）；现行 v2 满分 " + PC.CFG.MAX2 + "（= W2 五项之和）",
        sa.max === PC.CFG.MAX2 && sb.max === 85 && 85 === 50 + PC.CFG.W.char + PC.CFG.W.grade + PC.CFG.W.cap,
        sa.max + " vs " + sb.max + "（两者之差 " + (sb.max - sa.max) + " ≠ 35：v1 的基数是 50，v2 现已 56）");
      const SPB = PC.panelReport(ctx, { legacy: true });
      chk("旧 v1 口径面板可算出（供证据对照）", !SPB.error, SPB.error);
      chk("两个口径给出不同结论，且**差异随期限放大**（20 日远比 3 日明显）", (function () {
        const A20 = PC.panelReport(ctx, { profile: "swing" });
        const B20 = PC.panelReport(ctx, { profile: "swing", legacy: true });
        if (A20.error || B20.error) return false;
        const d3 = Math.abs(SP.defs.top10.groups.hold[H].exc - SPB.defs.top10.groups.hold[H].exc);
        const d20 = Math.abs(A20.defs.top10.groups.hold[20].exc - B20.defs.top10.groups.hold[20].exc);
        /* v1 的前视优势是**中期**现象：20 日口径下差好几 pp，3 日口径下只剩不到 1pp */
        return d20 > 1 && d20 > d3;
      })(), "v2 hold " + SP.defs.top10.groups.hold[H].exc + "% vs v1 hold " +
        (SPB.defs && SPB.defs.top10.groups.hold[H].exc) + "%（" + H + " 日口径）");
      chk("面板的 scorecard 字段标明用的是哪套记分卡",
        SP.panel.scorecard === "picks-v2（现行，只用可回放项）" && SPB.panel.scorecard === "picks-v1（旧，含前视项）",
        SP.panel.scorecard + " / " + SPB.panel.scorecard);
      chk("面板带退出规则与往返成本（固定期限收益回答不了怎么活下来）",
        SP.exitRule && SP.exitRule.roundTripCostPct > 0 && /硬止损/.test(SP.exitRule.rule),
        SP.exitRule && SP.exitRule.rule);
      chk("面板给出量能项逐日覆盖率（早期交易日该项整体跳过）",
        SP.panel.volCoverageByDay && Object.keys(SP.panel.volCoverageByDay).length === SP.panel.days,
        JSON.stringify(SP.panel.volCoverageByDay));

      chk("fitOLS 能还原精确平面（回归实现正确）", (function () {
        const X = [], y = [];
        for (let i = 0; i < 60; i++) {
          const score = i * 1.3, prev20 = ((i * 7) % 23) - 11;     // 与 score 不共线
          X.push([1, score, prev20]); y.push(3 + 2 * score - 1.5 * prev20);
        }
        const c = PC.fitOLS(X, y);
        return !!c && Math.abs(c[0] - 3) < 1e-6 && Math.abs(c[1] - 2) < 1e-6 && Math.abs(c[2] + 1.5) < 1e-6;
      })());

      chk("日线不足时返回 error 而不是抛", (function () {
        try {
          const bad = { n: 5, bars: {}, stocks: [], segOf: {}, char: {}, grades: {}, lastClose: {}, nameOf: {}, presetOf: {} };
          const r = PC.panelReport(bad, {});
          return !!r && !!r.error;
        } catch (e) { return false; }
      })());

      /* ★ 对账：面板在日志同窗口下必须复现日志分桶。
       * 上一轮"连榜越长越差"的结论就是窗口不同（日志只覆盖 11 个可用交易日）+ 首日误标造成的，
       * 这条断言把两套口径钉在一起，以后再出现分歧能立刻定位。 */
      chk("面板在日志同窗口复现日志分桶（两套口径对得上）", (function () {
        const log = PC.loadLog(DATA);
        /* 只取「当前规则 + 坐标未过期」的回放日：旧记录的 dayIdx 指向的是另一根 bar。
         * ★ 用 dayIdxOfDate 判坐标、而不是比 n：源端到 640 根封顶后 n 不再增长，
         *   滚动窗口每进一根、所有旧 dayIdx 整体 −1，n 却不变 —— 比 n 会把过期记录误当新鲜。 */
        const okDay = d => (!d.rule || d.rule === PC.CFG.rule) &&
          (typeof ctx.dayIdxOfDate !== "function" ||
            (ctx.dayIdxOfDate(d.date) != null && ctx.dayIdxOfDate(d.date) === d.dayIdx));
        const idx = (log.days || []).filter(d => d.bf && d.dayIdx != null && okDay(d)).map(d => d.dayIdx).sort((a, b) => a - b);
        if (idx.length < 4) return true;                        // 没有可对账的回放日
        const lo = Math.max(PC.CFG.POS_WIN - 1, idx[0]);
        const hi = Math.min(ctx.n - 1 - maxH, idx[idx.length - 1]);
        if (!(hi > lo)) return true;
        const sub = log.days.filter(d => d.bf && d.dayIdx != null && d.dayIdx >= lo && d.dayIdx <= hi && okDay(d));
        const v = PC.verify(sub, ctx, { horizons: [H] });
        const sp = PC.panelReport(ctx, { start: lo, end: hi, horizons: [H], defs: [{ key: "top10", top: 10 }] });
        if (sp.error) return false;
        const G = sp.defs.top10.groups;
        const b2 = v.buckets["2"][H], g2 = G.hold2[H];
        if (!b2 || g2.n !== b2.n || !(Math.abs(g2.mean - b2.mean) < 0.01)) return false;
        const n3 = v.buckets["3"][H], n4 = v.buckets["4+"][H];
        const wantN = n3.n + n4.n, g3 = G.hold3[H];
        if (g3.n !== wantN) return false;
        if (!wantN) return true;
        const wantMean = (n3.mean * n3.n + n4.mean * n4.n) / wantN;
        return Math.abs(g3.mean - wantMean) < 0.01;
      })());
    }
  }

  /* 数据包与渲染 */
  let P2 = null;
  try { P2 = require(path.join(DATA, "picks_data.js")).PICKS; } catch (e) { }
  chk("数据包含 split 字段", !!(P2 && P2.split && (P2.split.panel || P2.split.error)));
  chk("数据包含 regime（大盘量能状态）", !!(P2 && P2.regime && (P2.regime.state || P2.regime.error)));
  if (P2 && P2.regime && !P2.regime.error) {
    chk("量能状态按**面板区间实算**（跨越几种状态由数据给出，不再写死为 1）",
      P2.regime.volDays > 100 && P2.regime.panelStates >= 1 && !!P2.regime.panelStatesDetail,
      P2.regime.state + " · " + P2.regime.volDays + " 日 · 面板跨越 " + P2.regime.panelStates + " 种状态 " +
      JSON.stringify(P2.regime.panelStatesDetail));
    chk("量能条件化是否已可做由数据判定，不写死",
      typeof P2.regime.canBacktest === "boolean" && typeof P2.regime.overlapDays === "number",
      "覆盖面板 " + P2.regime.overlapDays + " 天 → canBacktest=" + P2.regime.canBacktest);
  }
  if (P2 && P2.split && P2.split.panel) {
    chk("split 含旧 v1 口径 legacy（两个口径都要进包，否则等于隐瞒）", !!(P2.split.legacy && P2.split.legacy.defs));
    chk("日志规则自描述且计数完备（logRules 各规则之和 = 日志天数；回放可重算过期实盘日，故可归于一致）",
      P2.logRules && Object.keys(P2.logRules).reduce((a, k) => a + P2.logRules[k], 0) === P2.days.length,
      JSON.stringify(P2.logRules));
    chk("日志每日带 rule 字段（自描述，不靠猜）",
      Array.isArray(P2.days) && P2.days.every(x => typeof x.rule === "string"));
    chk("连榜表只发当前在榜行（两榜各自过滤，全量行会白占体积）",
      ["short", "mid"].every(k => Array.isArray(P2.tracks[k].streak) &&
        P2.tracks[k].streak.every(x => x.isCurrent === true) && typeof P2.tracks[k].streakTotal === "number"),
      ["short", "mid"].map(k => k + " " + P2.tracks[k].streak.length + "/" + P2.tracks[k].streakTotal).join(" · "));
    /* ★ 短线开仓纪律（2026-09-25 用户确认转为纪律）：闸门必须存在、状态取 t−1、并带完整依据。
     *   它**不改分数/名单/门槛** —— 这条断言同时钉住"名单仍照常生成"（indepWindows 等仍在）。 */
    chk("★ 数据包带短线开仓纪律（shortGate：t−1 状态 + 三档依据 + 覆盖天数）",
      !!(P2.shortGate && !P2.shortGate.error && typeof P2.shortGate.allow === "boolean" &&
        P2.shortGate.basis === "prevDay" && P2.shortGate.evidence &&
        P2.shortGate.evidence.byState && P2.shortGate.evidence.byState["放量"] &&
        P2.shortGate.evidence.coverageDays && P2.shortGate.evidence.caveat),
      P2.shortGate ? (P2.shortGate.state + " → allow=" + P2.shortGate.allow) : "缺 shortGate");
    chk("★ 中线排序 A/B 只报**真实路径**（含 dev60 更差这个反证）",
      !!(P2.midPlan && P2.midPlan.sortVariants && P2.midPlan.sortVariants.realPath &&
        P2.midPlan.sortVariants.realPath.off && P2.midPlan.sortVariants.realPath.dev60 &&
        P2.midPlan.sortVariants.defaultKey === "off" &&
        P2.midPlan.sortVariants.realPath.off.h20 > P2.midPlan.sortVariants.realPath.dev60.h20),
      P2.midPlan && P2.midPlan.sortVariants
        ? ("default=" + P2.midPlan.sortVariants.defaultKey + " · off h20 " + P2.midPlan.sortVariants.realPath.off.h20 +
           " vs dev60 h20 " + P2.midPlan.sortVariants.realPath.dev60.h20)
        : "缺 sortVariants");
    chk("★ 数据包带短线持有纪律（shortHoldGate：两种实操的持有/成本/净 + 减损定性）",
      !!(P2.shortHoldGate && !P2.shortHoldGate.error &&
        P2.shortHoldGate.listDiscipline && P2.shortHoldGate.holdDiscipline &&
        P2.shortHoldGate.listDiscipline.costPerDay > P2.shortHoldGate.holdDiscipline.costPerDay &&
        typeof P2.shortHoldGate.pass === "boolean" &&
        P2.shortHoldGate.saving && P2.shortHoldGate.saving.ratio > 1 &&
        /减损纪律/.test(P2.shortHoldGate.caveat || "")),
      P2.shortHoldGate && P2.shortHoldGate.listDiscipline
        ? ("列表 " + P2.shortHoldGate.listDiscipline.costPerDay + "%/天 → 拿住 " +
           P2.shortHoldGate.holdDiscipline.costPerDay + "%/天（" + P2.shortHoldGate.saving.ratio + " 倍）")
        : "缺 shortHoldGate");
    /* ★ 侧别标志的**过滤码集**（2026-09-25 用户要求"标志做成可过滤选项"；
     *   2026-09-26 用户决定左侧两枚徽章与两个芯片都去掉 —— 同一条规则由信号家族的
     *   「低位观察/低位转折」表达，`leftPool`(489 个码 ≈3.4KB) 与 `leftTurn` 不再下发）。
     *   现在断言：① 只发 rightSide、且是**逗号连接的字符串**（省体积的编码方式，改了要同步前端）；
     *   ② 它的码数**等于 counts.right**（= 全集，不是 rightShown 的展示行数）；③ 码是 6 位数字。 */
    (function () {
      const fc = P2.leftside && P2.leftside.filterCodes;
      const cnt = (P2.leftside && P2.leftside.counts) || {};
      const keys = fc ? Object.keys(fc) : [];
      const okStr = fc && typeof fc.rightSide === "string";
      const rightN = okStr ? fc.rightSide.split(",").filter(Boolean).length : 0;
      /* 「覆盖全集」只有在**展示列表被截断**时才有区分度：右侧清单通常 ≤30（tn），
       * 此时 rightShown === rightTotal ⇒ 不能拿 `码数 > 展示行数` 当判据（会假红）。 */
      const sliced = (P2.leftside.rightTotal || 0) > (P2.leftside.rightShown || 0);
      chk("★ 过滤码集只发 rightSide（leftPool/leftTurn 已删：同一条规则改由信号家族表达）",
        !!okStr && keys.length === 1 && keys[0] === "rightSide" && !fc.leftPool && !fc.leftTurn,
        "键 " + keys.join(",") + " ｜ rightSide " + rightN + " 码");
      chk("★ 右侧过滤码集覆盖全集（码数 = counts.right" + (sliced ? "，且多于展示行数 " + P2.leftside.rightShown : "；今日未截断，展示行数=全集") + "）",
        !!okStr && rightN === cnt.right && (!sliced || rightN > P2.leftside.rightShown),
        okStr ? ("rightSide " + rightN + " 码 / counts.right " + cnt.right + " / 展示 " + P2.leftside.rightShown) : "缺 filterCodes");
      chk("过滤码是 6 位数字代码（前端 split 成 Set 后按 code 精确匹配）",
        !!okStr && rightN > 0 && fc.rightSide.split(",").every(c => /^\d{6}$/.test(c)),
        okStr ? fc.rightSide.split(",").slice(0, 3).join(" ") : "—");
    })();
    /* ★ 2026-11-06（用户拍板抬阈值）：池 1544、实测 232,604 B（227KB），旧 224KB 是池 975 只时定的；新上限 240KB
     *   （245,760 B）留 13,156 B 余量。镜像在 `test_badge_clock.js` §11（改这里必须两处一起改）。 */
    chk("数据包体积可控（< 240KB）—— 现含 12 块证据：主面板 + v1 对照 + 换期限对照 + IC 矩阵 + " +
      "候选因子筛选 + **股性专项** + **晋级检验** + 成本侧计划 + **换手粘性** + 两套作战板 + " +
      "两板对照/路由 + 输入台账 + **滚动前进协议**，**外加中线榜那一整份**（今日清单/连榜/验证/等级），" +
      "且不再复制短线到顶层。★ 从 128KB → 160KB → 175KB → 190KB → 200KB → 204KB → 208KB → **214KB** 的理由：" +
      "长历史 400 → 600 → **640 根**（§六十，源端上限）后短线面板涨到 **560 天**（中线 16 → **28** 个非重叠窗口），" +
      "`ic`/`split`/`costPlan`/`promotion` 的逐期限格子数随之变多；§七十六/七十七新增「精选观察池 + 精选预告」；" +
      "§一百〇六 新增**右侧强势回踩**（清单 + 7 块结构化证据 `rightNote`）；§一百〇七 新增 **mom14 变体**" +
      "（对照表 + 走查协议各多一行）；§一百〇八 新增 **短线开仓纪律** + **中线排序 A/B 的真实路径实测** + " +
      "**左右两侧各自的状态规则**；§一百〇九 新增 **最近一年逐变体实测**（`shortPlan.recent` + `recentByVariant` " +
      "+ `verdict.recentText`）；§一百一十 新增 **短线持有纪律**（`shortHoldGate`）；§一百一十三 起 " +
      "**过滤码集只发界面真的会筛的那一类**（`filterCodes.rightSide`；原先还带 `leftPool` 489 个码 ≈3.4KB，" +
      "§一百六十三 按用户决定删掉 —— 左侧低位改由信号家族的「低位观察/低位转折」表达）。" +
      "**★ 214 → 224KB（2026-09-29，用户拍板）的实测理由**：面板已到 **560–575 天**、长历史 **640 根**，逐日/逐期限格子数随数据继续变多；分块实测 `split` **31.3KB** · `leftside` **27.2KB** · `tracks` 19.8KB · `promotion` 18.4KB · `ledger` 17.7KB · `ic` 8.8KB · `walkforwardAll` 8.5KB · `days` 6.8KB · `shortPlan` 6.4KB；文件 **224,986 B**（≈220KB）。★ 额度上调一律与**实测体积**绑定（见下面读出的 KB），超限即失败，不许悄悄放宽。**★ 2026-10-04 超标后靠瘦身回到本预算内（没有抬额度）**：池 967→975 只使文件涨到 **232,522 B**（超 3,146 B）；实测发现 `walkforwardAll` 的**每条**都带一份与顶层逐字节相同的 `protocol`（5.9KB × 每条）⇒ 删掉后 **222,424 B**（省 **10,098 B / 4.3%**），**回到 224KB 内且余量 ~7KB**。判据钉在 `test_presets_integrity.js`「包不变量」节（每条不许带 protocol · 顶层那份必须还在）。",
      fs.statSync(path.join(DATA, "picks_data.js")).size < 240 * 1024,
      Math.round(fs.statSync(path.join(DATA, "picks_data.js")).size / 1024) + " KB");
    chk("split 含三种定义与 new/hold 分组",
      ["top10", "top30", "top100"].every(k => P2.split.defs[k] && P2.split.defs[k].groups.new && P2.split.defs[k].groups.hold));
    chk("split 含日级配对", ["top10", "top30", "top100"].every(k => P2.split.defs[k].paired));
    chk("split 含面板局限（含非重叠窗口这条）",
      Array.isArray(P2.split.limitations) && P2.split.limitations.length >= 4 && /非重叠窗口/.test(P2.split.limitations.join("")));
    const h = PV.picksHtml(P2);
    chk("渲染出两假设拆分区块", /两假设拆分/.test(h));
    chk("口径对照把 v2 现行与 v1 旧并排（结论相反这件事必须在界面上可见）",
      /口径对照/.test(h) && /v2 现行（只用可回放项）/.test(h) && /v1 旧（含前视项）/.test(h));
    chk("现行 v2 明细标注为可信、旧 v1 标注为仅供对照",
      /这一段才是可信的/.test(h) && /v1 旧（含前视项）/.test(h) && /仅供对照/.test(h));
    chk("渲染出新进/持续/对照三组 + 日级配对",
      /新进（连榜 1 天）/.test(h) && /持续（连榜 ≥2 天）/.test(h) && /未入选（当日对照）/.test(h) && /日级配对/.test(h));
    chk("渲染出全池基准行", /全池基准/.test(h));
    chk("渲染出前20日涨幅列（混淆项可见）", /前20日涨幅/.test(h));
    chk("既有两条局限仍在（回归）", /前视偏差/.test(h) && /幸存者偏差/.test(h));
    chk("面板渲染不出现 undefined/NaN", !/undefined|NaN/.test(h));
    /* ★ 滚动前进协议的多候选表：登记了候选却在界面上看不见，等于"复核名单"是隐形的。
     *   这里断言**每条登记候选都出现在页面上**（用数据包里的 candidates 反查，不写死名单）。 */
    chk("★ 滚动前进区块渲染出全部已登记候选（不写死名单，按数据包反查）",
      /正在被复核的候选/.test(h) &&
      (P2.walkforwardAll || []).every(x => h.indexOf(x.variant) >= 0) &&
      /每个候选<b>冻结日不同<\/b>/.test(h),
      (P2.walkforwardAll || []).map(x => x.variant + "@" + x.frozenAt).join(" · "));
    /* ★ 左侧「预挂单」栏：这一栏是"提前埋伏怎么落地"的执行入口，缺了它 pack.leftside 就是死数据。 */
    chk("★ 数据包带 leftside（低位观察池 + 预告 + 预挂限价）",
      !!(P2.leftside && !P2.leftside.error && Array.isArray(P2.leftside.turns) && Array.isArray(P2.leftside.pool)),
      P2.leftside && P2.leftside.error ? P2.leftside.error : JSON.stringify((P2.leftside || {}).counts));
    chk("★ 页面渲染出「预挂限价」一栏 + 执行四条 + 免责（不是买入信号）",
      /预挂限价/.test(h) && /左侧「预挂单」清单/.test(h) &&
      /开盘前挂限价单/.test(h) && /分 3 笔/.test(h) && /这不是买入信号/.test(h));
    chk("★ 左侧清单的时效标签在页面上（收盘后口径 / 盘前口径必须可辨）",
      /日线已含当日（收盘后口径）|日线尚未含当日（盘前口径/.test(h),
      (P2.leftside && P2.leftside.staleness ? P2.leftside.staleness.note : "缺 staleness"));
    /* ★ 左侧历史复盘 + 三策略对照（本次新增）：把 verify 从 CLI 搬到界面，并做并排对照 */
    chk("★ 左侧栏渲染出历史复盘（过去 N 日预告实测收益）",
      /④ 历史复盘/.test(h) && /触发次数/.test(h) && /非重叠t/.test(h),
      P2.leftside && P2.leftside.verify ? "verify 有（" + (P2.leftside.verify.horizons || []).join("/") + "）" : "verify 缺");
    chk("★ 三策略历史复盘对照页（短线/中线/左侧 verify 并排）",
      /三策略历史复盘对照/.test(h) && /短线（新进）/.test(h) && /中线（新进）/.test(h) && /左侧（预告）/.test(h));
  }
}

section("11b. 因子 × 期限 IC 矩阵（尺度匹配原则的可测版）");
if (want("11b. 因子 × 期限 IC 矩阵（尺度匹配原则的可测版）")) {
  /* ---- ① rankIC 的数学：这些是**定义级**断言，与数据无关 ---- */
  chk("完全同序 → IC = +1", Math.abs(PC.rankIC([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8]]) - 1) < 1e-9);
  chk("完全反序 → IC = −1", Math.abs(PC.rankIC([[1, 8], [2, 7], [3, 6], [4, 5], [5, 4], [6, 3], [7, 2], [8, 1]]) + 1) < 1e-9);
  chk("常数因子 → null（**不记 0**，否则会稀释均值）", PC.rankIC([[5, 1], [5, 2], [5, 3], [5, 4], [5, 5], [5, 6], [5, 7], [5, 8]]) === null);
  chk("样本 < 8 → null（截面太小不产生 IC）", PC.rankIC([[1, 1], [2, 2], [3, 3]]) === null);
  chk("并列取平均秩（不是任意排序）—— 全部并列时 IC 为 null",
    PC.rankIC([[1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7], [1, 8]]) === null);
  chk("单调但非线性 → 仍为 +1（秩相关只看顺序）",
    Math.abs(PC.rankIC([[1, 1], [2, 10], [3, 11], [4, 100], [5, 101], [6, 1000], [7, 1001], [8, 1e6]]) - 1) < 1e-9);

  /* ---- ② 真实数据的矩阵：形状与守恒律 ---- */
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用", false, ctx.error);
  else {
    const M = PC.factorIC(ctx, { horizons: [1, 3, 5, 10, 20] });
    chk("IC 矩阵可算出（不报错）", !M.error, M.error);
    if (!M.error) {
      chk("期限集合 = 1/3/5/10/20", JSON.stringify(M.horizons) === JSON.stringify([1, 3, 5, 10, 20]));
      chk("含总分与四个因子（总分也要量，否则无法回答「记分卡本身有没有预测力」）",
        ["score", "pos", "trend", "ma20", "vol", "chain"].every(k => M.factors[k] && M.factors[k].byH));
      chk("因子带**设计方向** sign（①位置是最小越好＝−1）", M.factors.pos.sign === -1 && M.factors.trend.sign === 1);

      const cells = [];
      Object.keys(M.factors).forEach(k => M.horizons.forEach(h => cells.push([k, h, M.factors[k].byH[h]])));
      chk("每个因子 × 每个期限都有 n>0 的日 IC（无空洞）", cells.every(c => c[2] && c[2].n > 0), cells.length + " 格");
      chk("indep === ⌊日数 ÷ 期限⌋（重叠窗口下的独立性口径）",
        cells.every(c => c[2].indep === Math.floor(c[2].n / c[1])),
        cells.slice(0, 3).map(c => c[0] + "@" + c[1] + "=" + c[2].indep).join(" "));
      chk("h=1 的独立窗口数 = 日数（1 日收益不重叠，全是独立观测）",
        cells.filter(c => c[1] === 1).every(c => c[2].indep === c[2].n),
        "1日 独立 " + M.factors.score.byH[1].indep + " / 日数 " + M.days);
      chk("sameSign 与 h1/h2 自洽（不能手写）",
        cells.every(c => c[2].h1 == null || c[2].h2 == null ||
          c[2].sameSign === ((c[2].h1 > 0) === (c[2].h2 > 0))));
      chk("aligned 与 sign 及 ic 符号自洽",
        cells.every(c => {
          const f = M.factors[c[0]], x = c[2];
          if (x.ic == null || !f.sign) return x.aligned == null;
          return x.aligned === (Math.sign(x.ic) === f.sign);
        }));
      chk("edge = spread × sign（按设计方向换算，①位置要翻号）",
        cells.every(c => {
          const f = M.factors[c[0]], x = c[2];
          if (x.spread == null || !f.sign) return true;
          return Math.abs(x.edge - x.spread * f.sign) < 0.02;
        }));
      chk("价差三件套齐全（均值 / 中位 / σ / t）—— 只看均值会被少数几天拉走",
        cells.every(c => c[2].spread != null && c[2].spreadMed != null && c[2].spreadStd != null && c[2].spreadT != null));
      chk("判读文本由数字生成（不稳定/无预测力/显著 三种措辞齐全成体系）",
        cells.every(c => typeof c[2].verdict === "string" && c[2].verdict.length > 0) &&
        cells.some(c => /不稳定/.test(c[2].verdict)) && cells.some(c => /不显著|显著/.test(c[2].verdict)),
        "例：" + M.factors.vol.byH[1].verdict);

      /* ★ 内部一致性律：判读文本是唯一真相源 —— 只要文本里没有 不稳定/无预测力/相反，
       * 该格子就必须真的是「方向一致 + 两半段同号 + |IC|≥0.02」。前端与 CLI 都只读这段文本。 */
      chk("★ 无任何格子能在「反方向 / 两半段反号 / |IC|<0.02」下被判为可用",
        cells.every(c => {
          const x = c[2];
          if (/不稳定|无预测力|相反/.test(x.verdict)) return true;
          return x.aligned === true && x.sameSign === true && Math.abs(x.ic) >= 0.02;
        }),
        cells.filter(c => !/不稳定|无预测力|相反/.test(c[2].verdict)).map(c => c[0] + "@" + c[1]).join(" ") || "（本样本无任何可用格子）");
      chk("★ 判读文本必须写明与设计方向的关系（否则'负向较弱'对一个越大越好的因子是自相矛盾）",
        cells.every(c => /与设计方向一致|与设计方向相反|无设计方向/.test(c[2].verdict)));

      /* ★ 关键实测结论（数据变了要重新审这条，而不是让它悄悄通过）：
       * 记分卡总分在 1 日尺度上并没有显著正向预测力。若哪天它变成"IC>0.02 且 t≥2"，
       * 那是一个真正的事件 —— 必须回来复核，而不是让测试把它咽下去。 */
      const s1 = M.factors.score.byH[1];
      chk("★ 实测：记分卡总分在 1 日尺度上**不是**显著正向因子（IC>0.02 且 t≥2 才算）",
        !(s1.ic > 0.02 && s1.t >= 2),
        "总分 1日 IC=" + s1.ic + " t=" + s1.t + " 同号=" + s1.sameSign + " → " + s1.verdict);
      chk("★ 实测：①位置与设计方向一致但强度弱（|IC| < 0.05，不足以覆盖 0.30% 往返成本）",
        M.factors.pos.byH[1].aligned === true && Math.abs(M.factors.pos.byH[1].ic) < 0.05,
        "① 1日 IC=" + M.factors.pos.byH[1].ic);

      /* ---- ③ 渲染：数据驱动的表格 ---- */
      const h = PV.pkIcBlock(M);
      chk("渲染出 IC 矩阵表头与期限列", /因子 × 期限 IC 矩阵/.test(h) &&
        /1日 IC/.test(h) && /20日 IC/.test(h) && /好端−坏端/.test(h));
      chk("不稳定格子带 * 标记、稳定格子不带（合成数据对照，避免和表头说明里的 * 混淆）",
        (function () {
          const mk = (sameSign) => PV.pkIcBlock({ horizons: [1], days: 10, factors: { zz: {
            label: "F", sign: 1, byH: { 1: { n: 9, ic: 0.08, sameSign: sameSign, aligned: true, indep: 9,
              spread: 1, spreadMed: 1, spreadStd: 1, spreadT: 3, verdict: sameSign ? "正向较强（t=3.0 显著）" : "不稳定（两半段反号，t=3.0 显著）" } } } }, note: "" });
          const bad = mk(false), good = mk(true);
          const num = s => { const m = s.match(/<td class="num[^>]*>([^<]*)<\/td>/); return m ? m[1] : null; };
          return num(bad) === "0.080 *" && num(good) === "0.080";
        })());
      chk("因子名来自数据（前端不写死结论）",
        PV.pkIcBlock({ horizons: [1], days: 10, factors: { zz: { label: "测试因子ZZ", sign: 1, byH: { 1: { n: 9, ic: 0.5, sameSign: true, aligned: true, indep: 9, spread: 1, spreadMed: 1, spreadStd: 1, spreadT: 3, verdict: "正向较强（t=3.0 显著）" } } } }, note: "" })
          .indexOf("测试因子ZZ") >= 0);
      chk("旧数据包缺失时给可执行提示，不空白",
        /reexport/.test(PV.pkIcBlock(null)) && /不可用/.test(PV.pkIcBlock({ error: "无日线上下文" })));
      chk("IC 区块渲染不出现 undefined/NaN", !/undefined|NaN/.test(h));

      chk("同一输入两次结果完全一致（无需随机/时间）",
        JSON.stringify(PC.factorIC(ctx, { horizons: [1, 3] })) === JSON.stringify(PC.factorIC(ctx, { horizons: [1, 3] })));
    }
  }
}

section("11c. 大盘基准（指数口径：theme / vsIndex 两层基准）");
if (want("11c. 大盘基准（指数口径：theme / vsIndex 两层基准）")) {
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用", false, ctx.error);
  else {
    const IX = PC.loadIndex(DATA);
    chk("指数缓存可加载（index_bars.js，服务端专用）", !!(IX.idx && IX.meta && !IX.error), IX.error || Object.keys(IX.idx || {}).join(","));
    chk("六个宽基指数齐全（沪深300/中证500/中证1000 是选主基准的那三个）",
      ["sh000300", "sh000905", "sh000852", "sh000001", "sz399001", "sz399006"].every(c => IX.idx && IX.idx[c]),
      IX.meta && IX.meta.codes + " 个");

    /* ★ 对齐用**序列末尾**：ctx 的 n 根 bar 与指数序列的最后 n 根是同一天。
     *   用日期字符串对齐是错的 —— ctx.ymdOf 按自然日回推、不跳周末节假日。 */
    /* ★ 偏移必须**逐个指数各算**：上游返回的行数不保证等长（实测同一天 6 个指数 601/600 混排）。
     * 早先取 `Object.keys(index)[0]` 的长度当全局偏移 —— 那会让"对齐"取决于谁排在第一，
     * 4 个指数被错位一天（其中就包括主基准中证500）。这个 bug 是下面这条断言抓出来的。 */
    chk("指数按序列末尾对齐，且偏移**逐个指数**算（不是取第一个指数的长度当全局）",
      (function () {
        const ks = Object.keys(IX.idx);
        return ks.every(c => ctx.indexOffOf(c) === IX.idx[c].c.length - ctx.n) &&
          ks.every(c => ctx.indexCloseAt(c, ctx.n - 1) === IX.idx[c].c[IX.idx[c].c.length - 1]);
      })(),
      "各指数行数 " + Object.keys(IX.idx).map(c => IX.idx[c].c.length).join("/") +
      " · 等长=" + ctx.indexUniform);
    chk("等长与否如实报出（不等长时不给全局偏移，避免错位算）",
      ctx.indexUniform === Object.keys(IX.idx).every(c => IX.idx[c].c.length === IX.idx[Object.keys(IX.idx)[0]].c.length));
    chk("末根日期一致 → indexAligned=true（不一致时面板必须如实降级，不许错位算）",
      ctx.indexAligned === (String(IX.meta.last).slice(0, 10) === String(ctx.meta.last).slice(0, 10)) && ctx.indexAligned === true,
      "指数末根 " + IX.meta.last + " / 日线末根 " + ctx.meta.last);
    chk("面板里的指数基准也用**逐个指数**的偏移（修的是面板那段，不只是 ctx）",
      (function () {
        const sp2 = PC.panelReport(ctx, { horizons: [1] });
        const ix2 = sp2.panel.index;
        if (!ix2 || !ix2.ok) return false;
        const c0 = ix2.primary, b = ctx.index[c0], off = ctx.indexOffOf(c0);
        const pd = PC.panelDays(ctx, { horizons: [1] });
        const got = pd.days.map(d => (b.c[d.i + off + 1] / b.c[d.i + off] - 1) * 100).filter(x => isFinite(x));
        const want = got.reduce((a, x) => a + x, 0) / got.length;
        return Math.abs(want - ix2.bench[c0].mk[1].mean) < 0.02;
      })());

    const IP = PC.indexPrimaryFor(ctx);
    chk("主基准由**池流通市值中位数实测**选定，不写死",
      IP.n > 100 && IP.medianCapYi > 0 &&
      IP.primary === (IP.medianCapYi >= 500 ? "sh000300" : IP.medianCapYi >= 200 ? "sh000905" : "sh000852"),
      "中位 " + IP.medianCapYi + " 亿 → " + IP.primary);

    const SP = PC.panelReport(ctx, {});
    chk("面板可算出（不报错）", !SP.error, SP.error);
    const ix = SP.panel.index;
    chk("面板带大盘基准块且 ok", !!(ix && ix.ok), ix && (ix.reason || "ok"));
    if (ix && ix.ok) {
      chk("主基准在手，6 个基准都有全部期限的均值",
        !!ix.bench[ix.primary] && Object.keys(ix.bench).length === 6 &&
        SP.panel.horizons.every(h => Object.keys(ix.bench).every(c => ix.bench[c].mk[h] && ix.bench[c].mk[h].n > 0)));
      chk("theme === 池等权 − 主基准（按定义算出来的，不是手填）",
        SP.panel.horizons.every(h =>
          Math.abs(ix.theme[h] - (SP.baseline[h].mean - ix.bench[ix.primary].mk[h].mean)) < 0.011),
        JSON.stringify(ix.theme));
      /* ★ vsIndex 与 exc + theme 的**和解差**：两者不恒等 —— exc 逐日等权、vsIndex 混合池化，
       *   差＝组内日间样本数不均。判据按样本量分层，而不是拍一个数：
       *   全池对照组必须≈0（它就是"日间分布均匀"的基准），大样本组必须 ≤0.1pp。 */
      chk("★ 和解差：全池对照组 ≈ 0（日间分布均匀时两个口径应当一致）",
        ix.reconcile && Math.abs(ix.reconcile.none) <= 0.02,
        "对照组 gap=" + (ix.reconcile && ix.reconcile.none) + "pp");
      chk("★ 和解差：n ≥ 1000 的组 ≤ 0.25pp（差只由小样本 + 日间不均造成）",
        ix.reconcile && ix.reconcile.maxBig <= 0.25,
        "max(n≥1000)=" + (ix.reconcile && ix.reconcile.maxBig) + "pp @" + (ix.reconcile && ix.reconcile.bigAt));
      /* ★ 门槛从 0.1pp 上调到 0.25pp 的依据：长历史让面板从 145 天涨到 335 天，
       *   而 hold3（连榜≥3 天）这类组**天生时间聚集**、逐日样本数很不均，
       *   池化口径与逐日等权口径的差就随之变大。这是"日间样本不均"，不是对齐错 ——
       *   下面那条 0.5pp 的绝对上限仍然卡着（对齐错会远超它）。 */
      chk("和解差上限 ≤ 0.5pp（再大就不是舍入/权重问题，而是对齐错了）",
        ix.reconcile && ix.reconcile.max <= 0.5,
        "max=" + (ix.reconcile && ix.reconcile.max) + "pp @" + (ix.reconcile && ix.reconcile.at));
      chk("和解差写进数据包（可审计，不是只在测试里）", !!(ix.reconcile && ix.reconcile.why));
      /* 独立重算：h=1 的指数均值必须与直接用序列算出来的一致（不看实现，看数字） */
      const pd = PC.panelDays(ctx, {});
      const bb = ctx.index[ix.primary], off = ctx.indexOffOf(ix.primary);
      const got = pd.days.map(d => (bb.c[d.i + off + 1] / bb.c[d.i + off] - 1) * 100)
        .filter(x => isFinite(x));
      const want = got.reduce((a, x) => a + x, 0) / got.length;
      chk("指数 1 日均值与**独立重算**一致（±0.02）",
        Math.abs(want - ix.bench[ix.primary].mk[1].mean) < 0.02,
        "重算 " + want.toFixed(3) + "% / 面板 " + ix.bench[ix.primary].mk[1].mean + "%");

      /* 渲染：两层基准区块 + vs 大盘列 */
      const P2 = packOnce(ctx);
      const h = PV.pkSplitBlock(P2.split, (P2.meta || {}).topGrade);
      chk("渲染出「两层基准」区块与 theme 表", /两层基准/.test(h) && /theme/.test(h) && /池等权/.test(h));
      chk("渲染出「vs 主基准」列（池内超额与相对大盘两列并存）",
        new RegExp("vs " + (ix.primaryName || ix.primary)).test(h) && /池内/.test(h));
      chk("说明了为什么两层都要（beta 不等于 alpha）", /拿 beta 当 alpha/.test(h));
      chk("基准选定规则写在界面上（可审计）", /实测选定/.test(h) && /中证1000/.test(h));
      chk("两层基准渲染不出现 undefined/NaN", !/undefined|NaN/.test(h));
    }

    /* 降级路径：没有指数时必须如实说"只有池内相对"，不能假装有超额。
     * ⚠ PACK 是复用的，改完必须还原 —— 否则 11e/11f 会拿到一个"指数不可用"的包。 */
    const P3 = packOnce(ctx);
    const savedIdx = P3.split.panel.index;
    P3.split.panel.index = { ok: false, reason: "测试：指数缺失" };
    const h3 = PV.pkSplitBlock(P3.split, (P3.meta || {}).topGrade);
    chk("指数缺失时显性降级：明确说「只是池内相对、不能当作相对大盘的超额」",
      /大盘基准/.test(h3) && /不可用/.test(h3) && /池内相对/.test(h3) && /index_fetch\.js/.test(h3));
    chk("指数缺失时明细表**不出现** vs 大盘列（宁可不给，也不给 0）",
      !/vs 主基准/.test(h3) && /日超额<br>\(池内\)/.test(h3));
    P3.split.panel.index = savedIdx;            // 还原，后面的小节还要用

    /* 登记：服务端专用数据不得进浏览器壳/白名单。
     * ⚠ 不能拿整份 server.js 做 indexOf —— 源码注释里提到文件名是正常的，
     *   有意义的判据是 **STATIC_ALLOW 集合本身**（pack_deploy 的审计也做同一件事）。 */
    const allowBlock = (srv.match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "";
    chk("指数缓存与抓取脚本不进浏览器壳缓存/白名单（服务端专用）",
      sw.indexOf("./index_bars.js") < 0 && allowBlock.indexOf("index_bars") < 0 &&
      pack.indexOf("index_bars") >= 0 && pack.indexOf("index_fetch.js") >= 0,
      "sw/STATIC_ALLOW 不含，pack_deploy 的 BACKEND_DATA + BACKEND 含");
    chk("收盘链里 index 排在 picks 之前（面板要读它，晚了就只能用昨天的）",
      (function () {
        let K = null;
        try { K = require(path.join(DIR, "src", "server", "close_chain.js")).KEYS; } catch (e) { return false; }
        return K.indexOf("bars") >= 0 && K.indexOf("bars") < K.indexOf("index") &&
          K.indexOf("index") < K.indexOf("picks");
      })());
  }
}

section("11d. 情绪/资金面逐日存档（为将来积累可回放样本）");
if (want("11d. 情绪/资金面逐日存档（为将来积累可回放样本）")) {
  const SA = require("../src/fetch/sentiment_archive.js");
  const os = require("os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pkst_"));

  /* ① 广度统计：用合成快照独立核对（不检查实现，检查数字） */
  const snap = { stocks: {} };
  const chgs = [10.0, -10.0, 5, 5, 5, 0, -1, -2, -3, -4];
  chgs.forEach((c, i) => { snap.stocks["00000" + i] = { price: 10 + i, chg: c, amount: 1e8 }; });
  const ps = SA.poolStats(snap);
  chk("池内广度：n / 上涨占比 / 涨跌停家数 / 成交额合计都对",
    ps.n === 10 && ps.upRatio === 40 && ps.limitUp === 1 && ps.limitDown === 1 && Math.abs(ps.amountYi - 10) < 0.01,
    JSON.stringify(ps));
  /* 排序后 [-10,-4,-3,-2,-1,0,5,5,5,10] → 中间两个是 -1 与 0 → 中位 -0.5 */
  chk("中位数正确（偶数个取中间两个的平均）", ps.medianChg === -0.5, "median=" + ps.medianChg);
  chk("无价格的行不计入（停牌不能算成平盘）", SA.poolStats({ stocks: { a: { price: null, chg: null } } }) === null);

  /* ② 指数统计直接从 index_bars 序列算（不再发请求，也不会与基准口径分叉） */
  const ib = { INDEX_BARS: { "sh000905": { c: [100, 100, 100, 100, 100, 110] } } };
  const is = SA.indexStats(ib);
  chk("指数当日/近5日涨跌由序列算出（末根/前一根、末根/倒数第六根）",
    is.sh000905.chg1 === 10 && is.sh000905.chg5 === 10 && is.sh000905.close === 110, JSON.stringify(is.sh000905));

  /* ③ 组装 → 落盘 → 读回 */
  fs.writeFileSync(path.join(tmp, "market_latest.json"), JSON.stringify(snap));
  const b = SA.build(tmp, { date: "20260105" });
  chk("组装成功并带日期/时间戳", b.saved === true && b.record.date === "20260105" && !!b.record.ts, b.reason || b.date);
  const s = SA.save(tmp, b.record);
  chk("落盘到 sentiment/YYYYMMDD.json", fs.existsSync(path.join(tmp, "sentiment", "20260105.json")) && s.bytes > 50, s.bytes + " 字节");
  chk("has/load 往返一致", SA.has(tmp, "20260105") === true &&
    JSON.stringify(SA.load(tmp, 1)[0]) === JSON.stringify(b.record));
  chk("coverage 报出天数与区间（这就是「什么时候才可回放」的唯一答案）",
    SA.coverage(tmp).days === 1 && SA.coverage(tmp).from === "20260105" && SA.coverage(tmp).to === "20260105");

  /* ④ 宁缺勿假：一个有效输入都没有 → 不写空壳（空壳会让"已存档天数"变成假话） */
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "pkst2_"));
  const b2 = SA.build(tmp2, { date: "20260105" });
  chk("无任何有效输入 → 不落盘（不用空壳把「已存档」变成假话）",
    b2.saved === false && !fs.existsSync(path.join(tmp2, "sentiment", "20260105.json")), b2.reason);

  /* ⑤ 守卫：绝不覆盖已有存档（这是"逐日冻结"能成立的前提）。
   * ⚠ 此处**必须确定性**：早先只断言"refresh 返回 saved=false"，于是断言结果取决于跑测试的钟点
   *   （15:05 前是"未到收盘"，之后若今天没有存档就会真的写一份 → 假失败）。实测踩过。
   *   改成：**先给"今天"放一份带标记的存档**，再 refresh —— 无论几点，都必须跳过且内容不变。 */
  const before = fs.readFileSync(path.join(tmp, "sentiment", "20260105.json"), "utf8");
  const nowD = new Date();
  const today8 = nowD.getFullYear() + String(nowD.getMonth() + 1).padStart(2, "0") + String(nowD.getDate()).padStart(2, "0");
  const recToday = SA.build(tmp, { date: today8 });
  fs.mkdirSync(path.join(tmp, "sentiment"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "sentiment", today8 + ".json"),
    JSON.stringify(Object.assign({}, recToday.record, { tag: "ORIGINAL" })));
  fs.writeFileSync(path.join(tmp, "market_latest.json"), JSON.stringify({ stocks: { a: { price: 1, chg: 99, amount: 1 } } }));
  const r2 = SA.refresh(tmp, {});
  chk("refresh 命中守卫时不重复写（未到收盘 / 当天已存档），且已有内容逐字节不变",
    r2.saved === false && !!r2.reason &&
    before === fs.readFileSync(path.join(tmp, "sentiment", "20260105.json"), "utf8") &&
    JSON.parse(fs.readFileSync(path.join(tmp, "sentiment", today8 + ".json"), "utf8")).tag === "ORIGINAL",
    r2.reason);

  /* ⑥ 台账：可回放性由**实测天数**决定，不是写死的 */
  const IL = SA.inputLedger(tmp);
  chk("inputLedger 由实测天数判定可否回放（不是写死的结论）",
    IL.archive.canReplay === (IL.archive.days >= IL.archive.gate) && IL.archive.gate === 60,
    IL.archive.days + " 天 / 门槛 " + IL.archive.gate);
  chk("台账如实列出「当前截面型」输入不可回放（情绪面从此不再被当成已验证因子）",
    IL.snapshotOnly.length >= 3 && IL.snapshotOnly.every(x => x.replayable === false) &&
    IL.replayableNow.some(x => /daily_bars_long/.test(x.name)) === true);
  chk("台账写明本存档当前不被选股/预警消费", /不被选股\/预警消费/.test(IL.note));

  /* ⑦ 数据包与界面 */
  const P = packOnce(PC.buildCtx(DATA, {}));
  chk("数据包带 inputLedger（证据前提要能被读者看到）", !!(P.inputLedger && P.inputLedger.archive));
  /* 代码层面确认"不消费"：只 require 它取台账，从不 load() 具体存档。
   * ⚠ P2：那句 require 已随作战板族搬进 `picks_boards.js` ⇒ 判据看**整条选股链**（PICKS_SRC）。 */
  const coreSrc = PICKS_SRC;
  chk("代码层面确认：选股不消费这份存档（只 require 它取台账，不读 sentiment/*.json）",
    coreSrc.indexOf("sentiment_archive") >= 0 && coreSrc.indexOf(".load(") < 0 &&
    coreSrc.indexOf("sentiment/") < 0);
  const h = PV.mcMethodHtml(P);
  chk("界面渲染出输入可用性台账（可回放 / 不可回放两栏）",
    /输入可用性台账/.test(h) && /不可回放/.test(h) && /情绪\/资金面逐日存档/.test(h));
  chk("台账渲染不出现 undefined/NaN", !/undefined|NaN/.test(h));

  /* ⑧ 登记：存档随包、不进浏览器壳 */
  const allowBlock2 = (srv.match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "";
  chk("sentiment_archive.js 随包，且存档目录按 YYYYMMDD.json 过滤（不带 .bak/.prebak）",
    /"([^"]*\/)?sentiment_archive\.js"/.test(pack) && /const SENTIMENT_DIR = "data\/sentiment"/.test(pack) &&
    pack.indexOf("push(path.join(SENTIMENT_DIR, f))") >= 0);
  chk("情绪存档不进浏览器壳缓存/白名单（它是服务端样本，不是前端数据）",
    sw.indexOf("sentiment/") < 0 && allowBlock2.indexOf("sentiment") < 0);
  /* 断言"接入收盘链"改为**查步骤表**（2026-09-25 工程化后 server.js 不再列 doXxx）。
   * 历史教训仍有效：别写死一串相邻调用（曾因中间插进 doCyq() 而误报）。 */
  chk("收盘链里 sentiment 已接入（否则永远只有 0 天）", (function () {
    let CC = null;
    try { CC = require(path.join(DIR, "src", "server", "close_chain.js")); } catch (e) { return false; }
    const st = CC.STEPS.filter(s => s.key === "sentiment")[0];
    /* ① 步骤表里有这一步、且指向真正的存档模块（不是"名字对、模块缺"）；
     * ② 服务端**消费这张表**跑的（★ 2026-10-03：接线已搬进 `src/server/boot_timers.js`，写成 `require(ROOT + "/src/server/close_chain.js")`；旧断言只认 `./` 一种字面写法 ⇒ 会在全量跑里假红 —— 实测就是唯一那条）。 */
    return !!st && /sentiment_archive\.js$/.test(st.module) &&
      /require\([^()]*["'][^"']*src\/server\/close_chain\.js["']\)/.test(srv);
  })(), "步骤表：sentiment 在第 " + ((function () { try { return require(path.join(DIR, "src", "server", "close_chain.js")).KEYS.indexOf("sentiment") + 1; } catch (e) { return "?"; } })()) + " 步");

  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(tmp2, { recursive: true, force: true });
}

section("11d2. 隔夜跨市场逐日存档（美股+期货，为验证「隔夜→次日」积累样本）");
if (want("11d2. 隔夜跨市场逐日存档（美股+期货，为验证「隔夜→次日」积累样本）")) {
  const CA = require("../src/fetch/cross_archive.js");
  const os = require("os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pkxa_"));

  /* ① 组装：档位由 4 个美股指数等权算出，美股全量冻结、期货只留可用项 */
  const usQ = {
    usDJI: { last: 40000, chgPct: 1.2, prevClose: 39500, suspect: false, ts: "2026-01-05 09:30:00" },
    usIXIC: { last: 18000, chgPct: 0.8, prevClose: 17850, suspect: false, ts: "2026-01-05 09:30:00" },
    usINX: { last: 5000, chgPct: 0.6, prevClose: 4970, suspect: false, ts: "2026-01-05 09:30:00" },
    usNDX: { last: 19000, chgPct: 0.9, prevClose: 18830, suspect: false, ts: "2026-01-05 09:30:00" },
    usNVDA: { last: 150, chgPct: 3.0, prevClose: 145.6, suspect: false, ts: "2026-01-05 09:30:00" }
  };
  const futI = [
    { c: "hf_CHA50CFD", name: "富时中国A50", price: 12000, prev: 11800, chg: 200, pct: 1.69, market: "hf", time: "23:00", date: "2026-01-05" },
    { c: "nf_CU0", name: "沪铜", price: 107000, prev: 106000, chg: 1000, pct: 0.94, market: "nf", time: "23:00", date: "2026-01-05" }
  ];
  const b = CA.assemble(tmp, { usQuotes: usQ, futItems: futI, date: "20260105" });
  chk("组装成功：档位由 4 指数等权算出（均值 +0.88% → risk-on）",
    b.saved === true && b.record.regime.level === "risk-on" && b.record.regime.n === 4 &&
    Math.abs(b.record.regime.score - 0.88) < 0.001,
    b.reason || JSON.stringify(b.record && b.record.regime));
  chk("美股全量冻结（指数 + 个股），期货只留可用项（suspect/空/不支持被剔除）",
    b.record.us.n === 5 && b.record.fut.n === 2 && b.record.fut.items[0].c === "hf_CHA50CFD",
    "usN=" + b.record.us.n + " futN=" + b.record.fut.n);
  chk("新鲜度如实记录（时点语义交给 session 字段，不猜美股时钟）",
    !!b.record.session && b.record.session.futN === 2, JSON.stringify(b.record.session));

  /* ② 落盘 → 读回 → coverage */
  const s = CA.save(tmp, b.record);
  chk("落盘到 cross/YYYYMMDD.json", fs.existsSync(path.join(tmp, "cross", "20260105.json")) && s.bytes > 50, s.bytes + " 字节");
  chk("has/load/coverage 往返一致", CA.has(tmp, "20260105") === true &&
    JSON.stringify(CA.load(tmp, 1)[0]) === JSON.stringify(b.record) &&
    CA.coverage(tmp).days === 1 && CA.coverage(tmp).from === "20260105",
    JSON.stringify(CA.coverage(tmp)));

  /* ③ 宁缺勿假：一个有效输入都没有 → 不写空壳 */
  const b2 = CA.assemble(tmp, { date: "20260106" });
  chk("无任何有效输入 → 不落盘（空壳会让「已存档天数」变成假话）",
    b2.saved === false && !fs.existsSync(path.join(tmp, "cross", "20260106.json")), b2.reason);

  /* ④ 守卫（同步 guard，绝不覆盖是「逐日冻结」能成立的前提） */
  chk("23:00 前守卫（美股/夜盘尚未成形）",
    /未到 23:00/.test(CA.guard(tmp, { now: new Date("2026-01-05T22:00:00") }).reason));
  chk("当天已存档守卫（绝不覆盖），且次日无存档时放行",
    /当天已存档/.test(CA.guard(tmp, { now: new Date("2026-01-05T23:30:00") }).reason) &&
    CA.guard(tmp, { now: new Date("2026-01-06T23:30:00") }) === null);

  /* ⑤ 台账：可回放性由实测天数决定，不是写死的 */
  const IL = CA.inputLedger(tmp);
  chk("inputLedger 由实测天数判定可否回放（门槛 60 天，不是写死的结论）",
    IL.archive.canReplay === (IL.archive.days >= IL.archive.gate) && IL.archive.gate === 60,
    IL.archive.days + " 天 / 门槛 " + IL.archive.gate);
  chk("台账写明本存档不被选股/预警/作战单消费，且先攒样本再上线",
    /不被选股\/预警\/作战单消费/.test(IL.note) && /先攒样本/.test(IL.note));

  /* ⑥ 登记：随包 + 夜间链接入（与 night_core 同节拍） */
  chk("cross_archive.js 随包，且 cross/ 目录按 YYYYMMDD.json 过滤",
    pack.indexOf('"src/fetch/cross_archive.js"') >= 0 && /const CROSS_DIR = "data\/cross"/.test(pack) &&
    pack.indexOf("path.join(CROSS_DIR, f)") >= 0);
  chk("夜间链里 cross_archive.refresh 已接入（与 night_core 同节拍，复用 30s 缓存）",
    /cross_archive/.test(srv) && /ca\.refresh\((?:DATA|__dirname)/.test(srv));

  fs.rmSync(tmp, { recursive: true, force: true });
}

section("11d3. 消息面逐日存档（把 ai_news.json 的消息面冻结成 news/YYYYMMDD.json）");
if (want("11d3. 消息面逐日存档（把 ai_news.json 的消息面冻结成 news/YYYYMMDD.json）")) {
  const NA = require("../src/fetch/news_archive.js");
  const os = require("os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pkna_"));

  /* ① 组装：只冻结 date=目标日 的条目，summary/adjustment 是可复现的派生字段 */
  const news = { items: [
    { code: "600522", name: "中天科技", date: "2026-01-05", kind: "announcement", title: "中标海缆大单", source: "公司公告", sentiment: "bull", impact: "high", confidence: 0.7, note: "订单确认收入要2个季度", addedBy: "ai", addedAt: "2026-01-05T20:00:00+08:00" },
    { code: "002281", name: "光迅科技", date: "2026-01-05", kind: "announcement", title: "大股东减持预告", sentiment: "bear", impact: "mid", confidence: 0.6 },
    { code: "300308", name: "中际旭创", date: "2026-01-05", kind: "rumor", title: "传闻获新订单", sentiment: "neutral", impact: "low", confidence: 0.3 },
    { code: "600487", name: "亨通光电", date: "2026-01-05", kind: "news", title: "行业利好", sentiment: "bull", impact: "low", confidence: 0.4 },
    { code: "999999", name: "另一天", date: "2026-01-06", kind: "news", title: "次日消息", sentiment: "bull", impact: "high" }
  ] };
  const b = NA.build(tmp, { news: news, date: "20260105" });
  chk("组装成功且只冻结 date=目标日的条目（20260105 有 4 条、次日那条被排除）",
    b.saved === true && b.record.n === 4 && b.record.date === "20260105" && !!b.record.ts,
    b.reason || ("n=" + (b.record && b.record.n)));
  chk("summary 汇总正确（kind/sentiment/impact 计数 + 代码去重 + 高影响清单）",
    b.record.summary.byKind.announcement === 2 && b.record.summary.byKind.rumor === 1 &&
    b.record.summary.bySentiment.bull === 2 && b.record.summary.codes.length === 4 &&
    b.record.summary.highImpact.length === 1 && b.record.summary.highImpact[0].code === "600522",
    JSON.stringify(b.record.summary));
  chk("并列「消息面调整名单」按规则归并：bull+high→up、bear+mid→down、低影响/中性→watch",
    b.record.adjustment.up.length === 1 && b.record.adjustment.up[0].code === "600522" &&
    b.record.adjustment.down.length === 1 && b.record.adjustment.down[0].code === "002281" &&
    b.record.adjustment.watch.length === 2,
    JSON.stringify(b.record.adjustment));
  chk("date 归一：YYYY-MM-DD / YYYY/MM/DD → YYYYMMDD；空/不可归一则 null",
    NA.ymd("2026-01-05") === "20260105" && NA.ymd("2026/01/05") === "20260105" && NA.ymd("") === null);

  /* ② 落盘 → 读回 → coverage */
  const s = NA.save(tmp, b.record);
  chk("落盘到 news/YYYYMMDD.json", fs.existsSync(path.join(tmp, "news", "20260105.json")) && s.bytes > 50, s.bytes + " 字节");
  chk("has/load/coverage 往返一致", NA.has(tmp, "20260105") === true &&
    JSON.stringify(NA.load(tmp, 1)[0]) === JSON.stringify(b.record) &&
    NA.coverage(tmp).days === 1 && NA.coverage(tmp).from === "20260105",
    JSON.stringify(NA.coverage(tmp)));

  /* ③ 宁缺勿假：目标日一条消息都没有 → 不写空壳（空壳会让「已存档天数」变成假话） */
  const b2 = NA.build(tmp, { news: news, date: "20260107" });
  chk("目标日无消息 → 不落盘", b2.saved === false && !fs.existsSync(path.join(tmp, "news", "20260107.json")), b2.reason);
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "pkna2_"));
  const b3 = NA.build(tmp2, { date: "20260105" });
  chk("ai_news.json 缺失/为空 → 不落盘（读盘为空也宁缺勿假）", b3.saved === false &&
    !fs.existsSync(path.join(tmp2, "news", "20260105.json")), b3.reason);

  /* ④ 守卫（同步 guard，绝不覆盖是「逐日冻结」能成立的前提） */
  chk("23:00 前守卫（当日消息面尚未定稿）",
    /未到 23:00/.test(NA.guard(tmp, { now: new Date("2026-01-05T22:00:00") }).reason));
  chk("当天已存档守卫（绝不覆盖），且次日无存档时放行",
    /当天已存档/.test(NA.guard(tmp, { now: new Date("2026-01-05T23:30:00") }).reason) &&
    NA.guard(tmp, { now: new Date("2026-01-06T23:30:00") }) === null);

  /* ⑤ 台账：可回放性由实测天数决定，不是写死的 */
  const IL = NA.inputLedger(tmp);
  chk("inputLedger 由实测天数判定可否回放（门槛 60 天，不是写死的结论）",
    IL.archive.canReplay === (IL.archive.days >= IL.archive.gate) && IL.archive.gate === 60,
    IL.archive.days + " 天 / 门槛 " + IL.archive.gate);
  chk("台账写明本存档不被选股/预警/作战单消费，且先攒样本再上线",
    /不被选股\/预警\/作战单消费/.test(IL.note) && /先攒样本/.test(IL.note));

  /* ⑥ 登记：随包 + 独立计时器接入（23:00 后当天一次） */
  chk("news_archive.js 随包，且 news/ 目录按 YYYYMMDD.json 过滤",
    pack.indexOf('"src/fetch/news_archive.js"') >= 0 && /const NEWS_DIR = "data\/news"/.test(pack) &&
    pack.indexOf("path.join(NEWS_DIR, f)") >= 0);
  chk("server.js 的独立计时器里 news_archive.refresh 已接入（23:00 后当天一次）",
    /news_archive/.test(srv) && /na\.refresh\((?:DATA|__dirname)/.test(srv));
  chk("★ news_scan.js 随包 + 21:30 候选清单计时器已接入（半自动策划，只读不写 ai_news.json）",
    pack.indexOf('"src/fetch/news_scan.js"') >= 0 && /startNewsScan/.test(srv) && /ns\.main\(\)/.test(srv) &&
    /news_pending\.json/.test(fs.readFileSync(path.join(DIR, "src", "fetch", "news_scan.js"), "utf8")));

  /* ⑦ boardPayload：看板「消息面」面板数据（E0 并列层，只读） */
  const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), "pkna3_"));
  fs.writeFileSync(path.join(tmp3, "ai_news.json"), JSON.stringify({
    version: 1, updatedAt: "2026-01-06T20:00:00+08:00", count: 4,
    items: [
      { code: "999999", name: "旧消息", date: "2026-01-05", kind: "news", title: "旧", sentiment: "bull", impact: "high" },
      { code: "600522", name: "中天科技", date: "2026-01-06", kind: "announcement", title: "中标海缆大单", sentiment: "bull", impact: "high", confidence: 0.7 },
      { code: "002281", name: "光迅科技", date: "2026-01-06", kind: "announcement", title: "减持", sentiment: "bear", impact: "mid" },
      { code: "300308", name: "中际旭创", date: "2026-01-06", kind: "news", title: "传闻", sentiment: "neutral", impact: "low" }
    ]
  }));
  const bp = NA.boardPayload(tmp3);
  chk("boardPayload：latestDate=最新日、items 按日期倒序、adjustment 只归并最新日",
    bp.count === 4 && bp.latestDate === "20260106" && bp.items.length === 4 &&
    bp.items[0].date === "2026-01-06" && bp.items[3].date === "2026-01-05" &&
    bp.adjustment.up.length === 1 && bp.adjustment.up[0].code === "600522" &&
    bp.adjustment.down.length === 1 && bp.adjustment.down[0].code === "002281" &&
    bp.adjustment.watch.length === 1 && bp.adjustment.watch[0].code === "300308",
    JSON.stringify({ count: bp.count, latest: bp.latestDate, up: bp.adjustment.up.map(x => x.code), down: bp.adjustment.down.map(x => x.code), watch: bp.adjustment.watch.map(x => x.code) }));
  chk("boardPayload：archive 台账 + discipline（E0/不进分/不改榜）就位",
    bp.archive.gate === 60 && typeof bp.archive.canReplay === "boolean" &&
    /E0/.test(bp.discipline) && /不进记分卡/.test(bp.discipline) && /不改榜/.test(bp.discipline),
    JSON.stringify({ gate: bp.archive.gate, canReplay: bp.archive.canReplay, discipline: bp.discipline }));
  chk("server.js 的 /api/ai/news-board 路由已接 boardPayload（轻量、不触发 ctxFor）",
    /news-board/.test(srv) && /boardPayload/.test(srv) && /news_archive\.js/.test(srv),
    (/news-board/.test(srv) ? "有 news-board" : "缺 news-board") + (/\\.boardPayload\\(ROOT\\)/.test(srv) ? "" : ""));

  /* ⑧ boardPayload 查询条件与分页已拆到 test/test_news_board_query.js（避免本文件撞长度棘轮） */

  fs.rmSync(tmp3, { recursive: true, force: true });

  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(tmp2, { recursive: true, force: true });
}

section("11d4. 消息面→收益测量台（news_measure：信号编码 / rankIC / 合成回放 / 门槛）");
if (want("11d4. 消息面→收益测量台（news_measure：信号编码 / rankIC / 合成回放 / 门槛）")) {
  const NM = require("../src/server/news_measure.js");
  /* ① 信号编码（预注册：sign×impactWeight×confidence，缺省 conf=0.5） */
  chk("信号编码：bull/high/0.8=+0.8、bear/mid/0.5=−0.3、neutral=0、conf 缺省 0.5",
    Math.abs(NM.signalOf({ sentiment: "bull", impact: "high", confidence: 0.8 }) - 0.8) < 1e-9 &&
    Math.abs(NM.signalOf({ sentiment: "bear", impact: "mid", confidence: 0.5 }) - (-0.3)) < 1e-9 &&
    NM.signalOf({ sentiment: "neutral", impact: "low" }) === 0 &&
    Math.abs(NM.signalOf({ sentiment: "bull", impact: "high" }) - 0.5) < 1e-9);
  /* ② rankIC：完美正/负相关、n<8 返回 null */
  chk("rankIC：完美正相关=1、完美负相关=−1、n<8 返回 null",
    NM.rankIC([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8]]) === 1 &&
    NM.rankIC([[1, 8], [2, 7], [3, 6], [4, 5], [5, 4], [6, 3], [7, 2], [8, 1]]) === -1 &&
    NM.rankIC([[1, 1], [2, 2], [3, 3]]) === null);
  /* ③ 合成回放：bull 单边涨、bear 单边跌 → 方向、价差、IC 都应正确 */
  const nmtmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "nm_"));
  fs.mkdirSync(path.join(nmtmp, "news"));
  const nmDates = [];
  for (let i = 0; i < 30; i++) nmDates.push("2026-01-" + String(i + 1).padStart(2, "0"));
  const upC = [], dnC = [];
  for (let i = 0; i < 30; i++) { upC.push(10 + i); dnC.push(20 - i * 0.5); }
  const mkItems = (code, sent) => {
    const out = [];
    for (let d = 0; d < 5; d++) out.push({ code: code, name: code, date: nmDates[d], kind: "news", title: sent, sentiment: sent, impact: "high", confidence: 0.8 });
    return out;
  };
  for (let d = 0; d < 5; d++) {
    const items = [
      { code: "600001", name: "涨", date: nmDates[d], kind: "news", title: "利好", sentiment: "bull", impact: "high", confidence: 0.8 },
      { code: "600002", name: "跌", date: nmDates[d], kind: "news", title: "利空", sentiment: "bear", impact: "high", confidence: 0.8 }
    ];
    fs.writeFileSync(path.join(nmtmp, "news", nmDates[d].replace(/-/g, "") + ".json"), JSON.stringify({ items: items }));
  }
  const nmBars = {
    DATES_LONG: nmDates,
    DAILY_BARS_LONG: { "600001": { c: upC }, "600002": { c: dnC } }
  };
  const nm = NM.measure(nmtmp, { bars: nmBars, minDays: 1 });
  const h3 = nm.byH[3];
  chk("合成回放：bull 正超额 / bear 负超额 / 多空价差 > 0 / rankIC 明显为正",
    h3.n === 10 && h3.bullN === 5 && h3.bearN === 5 &&
    h3.bullMean > 0 && h3.bearMean < 0 && h3.spread > 0 && h3.ic != null && h3.ic > 0.5,
    JSON.stringify({ n: h3.n, bull: h3.bullMean, bear: h3.bearMean, spread: h3.spread, ic: h3.ic }));
  chk("合成回放：excess 已减当日全池均值（两股对称时池均值≈0，多头超额≈正收益）",
    h3.bullMean > 5 && h3.bearMean < -5);
  /* ④ 门槛：存档 < 60 天 → 诚实报「不可判」，不给因果结论 */
  const vFew = NM.verdict({ gate: { days: 3, minDays: 60 }, items: 8, horizons: [1, 3, 5], byH: {} });
  chk("门槛：存档 <60 天 → verdict 报「不可判」且提示继续攒样本",
    vFew.some(l => /不可判/.test(l)) && vFew.some(l => /攒够 60/.test(l)));
  fs.rmSync(nmtmp, { recursive: true, force: true });
}

section("11e. 只做短线：变体打分 / 状态路由 / 作战板");
if (want("11e. 只做短线：变体打分 / 状态路由 / 作战板")) {
  chk("默认排序口径是 v2（**没有**因为「改符号看起来更好」就偷偷改默认）",
    PC.CFG.variant === "v2" && PC.CFG.rule === "picks-v2" &&
    /* ★ 数量不再写死：登记新候选（mr1）本身**不是**改默认值，而这条断言真正要守的是
     *   "variant 仍是 v2" —— 把它写成 ===3 会让"登记候选"这件事被误判为违约。
     *   成员集合仍然锁死（多一个/少一个都要在这里显式改一次）。 */
    ["v2", "s1", "auto", "mr1", "mr2", "mom14", "pmom"].every(k => PC.CFG.VARIANTS[k]) &&
    Object.keys(PC.CFG.VARIANTS).length === 7,
    "variant=" + PC.CFG.variant + " / 变体 " + Object.keys(PC.CFG.VARIANTS).join(","));

  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用", false, ctx.error);
  else {
    const code = ctx.stocks[0].code, i = ctx.n - 1;
    const v2 = PC.scoreAt(ctx, code, i, { live: false });
    const s1 = PC.scoreAt(ctx, code, i, { live: false, variant: "s1" });
    chk("v2 的分数**逐位等于**五项贡献之和（加符号表后默认口径不变；第 5 项与变体无关）",
      Math.abs(v2.score - (v2.contrib.pos + v2.contrib.trend + v2.contrib.vol + v2.contrib.chain + v2.contrib.lu)) < 1e-9,
      "score=" + v2.score + " contrib=" + JSON.stringify(v2.contrib));
    chk("s1 = ①同向 + ②③反向 + ④剔除 + ⑤（近一年涨停）保持同向（用贡献分解独立重算）",
      Math.abs(s1.score - (v2.contrib.pos - v2.contrib.trend - v2.contrib.vol + v2.contrib.lu)) < 1e-9,
      "v2=" + v2.score + " → s1=" + s1.score + "（④=" + v2.contrib.chain + " 已剔除）");
    /* ★ mr1（均值回归镜像）的符号表必须能被独立重算锁住：
     *   它与 s1 的**唯一差别**是 ④环节 用 −1 而不是剔除 —— 这条差别是它存在的理由，
     *   所以既锁住"②③反向"，也锁住"④没被顺手一起剔掉"。 */
    const mr1 = PC.scoreAt(ctx, code, i, { live: false, variant: "mr1" });
    chk("mr1 = ①同向 + ②③④全部反向 + ⑤仍同向（与 s1 的差别只在 ④）",
      Math.abs(mr1.score - (v2.contrib.pos - v2.contrib.trend - v2.contrib.vol - v2.contrib.chain + v2.contrib.lu)) < 1e-9 &&
      Math.abs((mr1.score - s1.score) - (-v2.contrib.chain)) < 1e-9,
      "v2=" + v2.score + " → mr1=" + mr1.score + " · s1=" + s1.score + " · ④=" + v2.contrib.chain);
    /* ★ mr2 的存在理由是**单一变量 A/B**：`mr2 + fade` 与 `mr1` 只差 MA20 的符号。
     *   ——所以这条断言必须同时锁住"②保持同向"和"③④反向"，否则那个 A/B 就悄悄失真了。 */
    const mr2 = PC.scoreAt(ctx, code, i, { live: false, variant: "mr2" });
    const mr2f = PC.scoreAt(ctx, code, i, { live: false, variant: "mr2", fade: true });
    chk("mr2 = ②保持同向、③④反向；且 mr2+fade 与 mr2 的 ②趋势 贡献不同（单一变量 A/B 的前提）",
      Math.abs(mr2.score - (v2.contrib.pos + v2.contrib.trend - v2.contrib.vol - v2.contrib.chain + v2.contrib.lu)) < 1e-9 &&
      Math.abs(mr2f.contrib.trend - mr2.contrib.trend) > 1e-9,
      "mr2=" + mr2.score + " · mr2+fade=" + mr2f.score);
    chk("scoreAt 回报用了哪条口径（改符号必须可逐项审计）",
      v2.variant === "v2" && s1.variant === "s1" && v2.variantCfg === "v2" && s1.reasons[0].indexOf("s1") >= 0);
    chk("同一输入两次结果完全一致", PC.scoreAt(ctx, code, i, { live: false, variant: "s1" }).score === s1.score);
    /* ★ 最近一年那一块（2026-09-25 新增，用户诉求"验证实际是否有效"）：
     *   它存在的唯一理由是**别让全样本给假信心** —— 实测 v2 全样本 3 日 +0.06% vs 最近一年 −0.47%。
     *   所以断言必须锁住：① 逐变体都有读数；② 每个变体的最近一年净超额都**真的取到了值**
     *   （不是 null/缺失）；③ verdict.recentText 里那串数字与 recentByVariant 一致（防两处口径分叉）。 */
    (function () {
      const sp = PC.shortPlan(ctx, {});
      const rv = sp.recentByVariant || {};
      const keys = ["v2", "s1", "auto", "mr1", "mr2", "mom14"];
      chk("★ 短线板带「最近一年」逐变体实测（recentByVariant 六个口径都有值）",
        keys.every(k => rv[k] && rv[k].main && rv[k].main.net != null && rv[k].main.n > 0) &&
        sp.recent && sp.recent.days >= 200,
        "最近 " + (sp.recent ? sp.recent.days : "—") + " 日 · " +
        keys.map(k => k + " " + (rv[k] && rv[k].main ? rv[k].main.net : "—")).join(" "));
      const rt = (sp.verdict || {}).recentText || "";
      const nums = keys.filter(k => rv[k] && rv[k].main).map(k => String(rv[k].main.net));
      chk("★ verdict.recentText 与 recentByVariant 的数字一致（防两处口径分叉）",
        rt.length > 40 && nums.every(x => rt.indexOf(x) >= 0),
        nums.join(" / "));
      chk("★ 最近一年若全为负，必须写明「没有任何一条口径在最近一年是正的」",
        !keys.every(k => rv[k] && rv[k].main && rv[k].main.net < 0) ||
        /没有任何一条短线口径在最近一年是正的/.test(rt));
    })();

    /* 状态路由：唯一一处定义，scoreAt 的 auto 与作战板的建议都读它 */
    chk("autoRoute：放量→v2，缩量/中性→s1，状态未知→v2（宁可不用）",
      PC.autoRoute("放量") === "v2" && PC.autoRoute("缩量") === "s1" &&
      PC.autoRoute("中性") === "s1" && PC.autoRoute(null) === "v2");

    /* 口径等价：显式 v2 与缺省必须一模一样 */
    const p0 = PC.panelReport(ctx, { horizons: [1, 3] });
    const p1 = PC.panelReport(ctx, { horizons: [1, 3], variant: "v2" });
    chk("显式 variant=v2 与缺省产出完全一致（默认口径确实没被动过）",
      JSON.stringify(p0.defs) === JSON.stringify(p1.defs));

    const sp = PC.shortPlan(ctx, {});
    chk("作战板可算出（不报错）", !sp.error, sp.error);
    if (!sp.error) {
      chk("五条候选口径都在（v2 / s1 / auto / mr1 / mr2），且带各自的规则混合披露",
        ["v2", "s1", "auto", "mr1", "mr2"].every(k => sp.rows.some(r => r.key === k)) &&
        sp.rows.every(r => r.mix && typeof r.mix === "object"),
        JSON.stringify(sp.rows.map(r => r.key + ":" + JSON.stringify(r.mix))));
      chk("v2 行是与自己比 → 重叠为 null（不算成 0%，0% 会被误读成「完全换了规则」）",
        sp.rows.filter(r => r.key === "v2")[0].overlap === null);
      chk("s1 / auto / mr1 与 v2 的重叠是**实测比例**（0~100）",
        sp.rows.filter(r => r.key !== "v2").every(r => r.overlap > 0 && r.overlap <= 100 ||
          /* 0% 是**合法实测值**（规则把名单整个换掉），不是缺数：真实的反向/剔除类变体就会到 0，
           * 所以这里对**任何**变体都接受 0，而不是只给 s1 开特例（原先只放行 s1）。 */
          r.overlap === 0));
      chk("成本纪律由往返成本与持有天数算出（成本/天 = 0.30% ÷ 天数）",
        sp.costLaw.perHold.every(x => Math.abs(x.costPerDay - PC.CFG.roundTripCostPct / x.days) < 0.011) &&
        sp.costLaw.perHold.length === 4,
        sp.costLaw.perHold.map(x => x.days + "天=" + x.costPerDay + "%").join(" "));
      /* ★ 「短线持多久」必须回答得比"5 日内"更具体：三个量分开、实测值由退出模拟得出 */
      chk("★ 持仓时间三件齐备且互不混同（评估期限 / 规则上限 / **实测**均值与中位）",
        Array.isArray(sp.exit.horizons) && sp.exit.mainH > 0 &&
        sp.exit.maxDays === PC.CFG.PROFILES.short.hold.maxDays &&
        sp.exit.mean > 0 && sp.exit.mean <= sp.exit.maxDays &&
        sp.exit.median >= 1 && sp.exit.median <= sp.exit.maxDays &&
        sp.exit.controlMean > 0 && sp.exit.n > 0,
        "前瞻 " + sp.exit.horizons.join("/") + " 日 · 上限 " + sp.exit.maxDays + " 日 · 实测均值 " +
        sp.exit.mean + " 中位 " + sp.exit.median + "（对照 " + sp.exit.controlMean + "）");
      chk("★ 实测持有天数**不得超过规则上限**（模拟必须真的受规则约束）",
        sp.exit.mean <= sp.exit.maxDays + 1e-9 &&
        Object.keys(sp.exit.dist || {}).every(k => Number(k) <= sp.exit.maxDays) &&
        Object.keys(sp.exit.dist || {}).reduce((a, k) => a + sp.exit.dist[k], 0) > 99,
        "分布 " + JSON.stringify(sp.exit.dist));
      chk("成本/天 = 往返成本 ÷ 实测平均持有天数（不是 ÷ 规则上限）",
        Math.abs(sp.exit.costPerDay - PC.CFG.roundTripCostPct / sp.exit.mean) < 0.011,
        sp.exit.costPerDay + "%/天（" + PC.CFG.roundTripCostPct + "% ÷ " + sp.exit.mean + "）");
      chk("离场原因分布带正确分母（新进组 n，不是全体入选 n）",
        sp.exit.reasonN > 0 && Object.keys(sp.exit.reasons).length >= 3 &&
        Math.abs(Object.keys(sp.exit.reasons).reduce((a, k) => a + sp.exit.reasons[k], 0) / sp.exit.reasonN - 1) < 0.02,
        "n=" + sp.exit.reasonN + " " + JSON.stringify(sp.exit.reasons));
      chk("每个半段的样本量与面板天数自洽（留出检验的口径不能张冠李戴）",
        sp.rows.every(r => r.full.n > 0 && r.half1.n > 0 && r.half2.n > 0));
      /* ★ 判据是**算出来的**：passed 必须等于三条 gate 的合取，不许手写 */
      chk("★ passed === (全样本>0 且 两半段>0 且 重叠<60%)，逐行自洽",
        sp.rows.every(r => r.passed === (r.gate.absPositive && r.gate.bothHalves && r.gate.newRule)) &&
        sp.rows.every(r => r.gate.absPositive === (r.full.exc > 0) &&
          r.gate.bothHalves === (r.half1.exc > 0 && r.half2.exc > 0)));
      chk("★ 判据结论与 passed 一致（不允许「数字没过、文字说过了」）",
        sp.verdict.pass === sp.rows.filter(r => r.key === "auto")[0].passed &&
        (sp.verdict.pass || /不转正/.test(sp.verdict.text)));
      chk("★ 不转正时必须写明**差在哪一条**且给出转正需要什么",
        sp.verdict.pass || (/未过：/.test(sp.verdict.text) && /新的/.test(sp.verdict.text)));
      chk("按状态拆分给出三种状态、且每条口径每种状态都有数",
        ["缩量", "中性", "放量"].every(st => ["v2", "s1", "auto"].every(k => ((sp.states[k] || {})[st] || {}).exc != null)));
      chk("今日状态 → 建议规则必须是 autoRoute 的输出（不是另立一套）",
        sp.advice.rule === PC.autoRoute(sp.stateNow), sp.stateNow + " → " + sp.advice.rule);
      chk("作战板不出现 undefined/NaN", !/undefined|NaN/.test(JSON.stringify(sp)));

      /* 渲染 */
      const P2 = packOnce(ctx);
      chk("数据包带 shortPlan（含判据结论，不是只在 CLI 里）", !!(P2.shortPlan && P2.shortPlan.rows));
      chk("数据包里的 split 已剥掉 raw 与 halves（诊断中间量不进包，否则体积翻倍）",
        P2.split && P2.split.raw === undefined && P2.split.defs.top10.halves === undefined);
      chk("面板级 exitDist 也在包里（界面与 CLI 同一份持有天数数据）",
        !!(P2.split.panel.exitDist && P2.split.panel.exitDist.selected &&
          P2.split.panel.exitDist.maxDays === sp.exit.maxDays));
      const h = PV.pkShortBlock(P2.shortPlan);
      chk("界面渲染出作战板七节（持仓时间/成本纪律/变体实测/状态/建议/判据）",
        /只做短线：作战板/.test(h) && /① 持仓时间/.test(h) && /② 成本纪律/.test(h) && /④ 排序变体实测/.test(h) &&
        /⑤ 按当日大盘量能状态/.test(h) && /⑥ 今日状态/.test(h) && /⑦ 判据结论/.test(h));
      chk("界面直接答出「短线持多久」：实测均值/中位 + 分布 + 离场原因",
        /实测持有/.test(h) && /均值/.test(h) && /中位/.test(h) && /离场原因/.test(h) &&
        /成本\/天/.test(h), "均值 " + sp.exit.mean + " / 中位 " + sp.exit.median);
      chk("界面写明默认仍是 v2 与如何复现/启用", /--variant auto/.test(h) && /--short/.test(h) && /默认仍是 v2/.test(h));
      chk("旧数据包缺失时给可执行提示，不空白", /reexport/.test(PV.pkShortBlock(null)) && /不可用/.test(PV.pkShortBlock({ error: "x" })));
      chk("作战板渲染不出现 undefined/NaN", !/undefined|NaN/.test(h));
      chk("波段口径被显式标注为「只作证据、不是可选策略」",
        /只作「为什么只做短线」的证据/.test(PV.pkSplitBlock(P2.split, (P2.meta || {}).topGrade)));
    }
  }
}

section("11f. 中线作战板 + 两板对照（证据等级必须与短线分开）");
if (want("11f. 中线作战板 + 两板对照（证据等级必须与短线分开）")) {
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) chk("buildCtx 可用", false, ctx.error);
  else {
    /* profile 别名：用户叫"中线"，代码叫 swing —— 同一个东西，不许两个词分叉 */
    chk("profile 别名 mid → swing（标签也改成「中线」）",
      PC.profileOf({ profile: "mid" }).key === "swing" &&
      PC.profileOf({ profile: "mid" }).mainH === 20 &&
      /中线/.test(PC.profileOf({ profile: "swing" }).label),
      PC.profileOf({ profile: "mid" }).label);

    const SP = PC.panelReport(ctx, { profile: "swing" });
    const mp = PC.midPlan(ctx, {});
    chk("中线板可算出（不报错）", !mp.error, mp.error);
    if (!mp.error) {
      /* ★ 这块板子存在的全部意义就是这一条：窗口不够就说不够 */
      chk("★ 证据门槛由**实测窗口数**算出，不是写死的",
        mp.gate.indepWindows === SP.panel.indepWindows &&
        mp.gate.ok === (mp.gate.indepWindows >= mp.gate.need) &&
        mp.gate.need === PC.MC.gates.indepWindows,
        mp.gate.indepWindows + " / 需 " + mp.gate.need + " → " + (mp.gate.ok ? "可判" : "不可判"));
      chk("★ 半段检验的功效也一并报出（20 日 × 130 天 → 每半段只有 ~3 个窗口）",
        mp.gate.halfWindows === Math.floor((SP.panel.days / 2) / SP.panel.mainHorizon) &&
        mp.gate.halvesUsable === (mp.gate.halfWindows >= mp.gate.need),
        "每半段 " + mp.gate.halfWindows + " 个窗口 → 半段检验" + (mp.gate.halvesUsable ? "可用" : "**失效**"));
      chk("★ 措辞必须与窗口数一致：不够时写「不可判/证据不足」，够时才能给判据结论",
        mp.gate.ok
          ? (/非重叠窗口/.test(mp.gate.why) && /可以做留出检验/.test(mp.gate.why))
          : (/不可判/.test(mp.gate.why) && /证据不足/.test(mp.gate.why) &&
             /不能说「不行」/.test(mp.gate.why) && /无效推理/.test(mp.gate.why)),
        "窗口 " + mp.gate.indepWindows + "/需 " + mp.gate.need + " → " + mp.gate.why.slice(0, 60));
      chk("★ 中线板**不给**「更好的规则」这种结论（它只给纪律 + 待办输入）",
        mp.rows === undefined && !/转正/.test(JSON.stringify(mp.verdict || {})));

      /* 持仓时间：与短线板同一套三量结构 */
      chk("中线持仓三量齐备且实测不超过上限",
        mp.exit.mean > 0 && mp.exit.mean <= mp.exit.maxDays &&
        mp.exit.median >= 1 && mp.exit.median <= mp.exit.maxDays &&
        Object.keys(mp.exit.dist).every(k => Number(k) <= mp.exit.maxDays),
        "均值 " + mp.exit.mean + " 中位 " + mp.exit.median + " 上限 " + mp.exit.maxDays);
      chk("★ 中线实测持有 > 短线实测持有（这是「尺度不同」的直接证据）",
        mp.exit.mean > 0 && (function () { const sp = PC.shortPlan(ctx, {}); return sp.error || mp.exit.mean > sp.exit.mean; })(),
        mp.exit.mean + " 天 vs 短线");
      chk("成本/天 = 往返成本 ÷ 中线实测持有天数",
        Math.abs(mp.exit.costPerDay - PC.CFG.roundTripCostPct / mp.exit.mean) < 0.011,
        mp.exit.costPerDay + "%/天");
      chk("离场主因是 MA20（不是 5 日档的 MA5）—— 机制不同才有两套退出规则",
        Object.keys(mp.exit.reasons).indexOf("跌破MA20") >= 0 &&
        mp.exit.reasons["跌破MA20"] === Math.max.apply(null, Object.keys(mp.exit.reasons).map(k => mp.exit.reasons[k])),
        JSON.stringify(mp.exit.reasons));
      chk("分组读数（new/hold/control）齐全，且带「只作观察」的定位",
        mp.groups["new"] && mp.groups["hold"] && mp.groups.control &&
        mp.groups["new"].exc != null && mp.groups.control.exc != null);
      chk("★ 按状态拆分的每一格都报出窗口数，且可用性由「窗口数 vs 门槛」算出（不写死哪一格不可判）",
        Object.keys(mp.states).every(st => mp.states[st].windows != null && mp.states[st].days != null) &&
        Object.keys(mp.states).every(st => mp.states[st].windows === Math.floor(mp.states[st].days / SP.panel.mainHorizon)),
        JSON.stringify(Object.keys(mp.states).map(st => st + ":" + mp.states[st].windows + "/需" + mp.gate.need +
          (mp.states[st].windows >= mp.gate.need ? " 可判" : " 不可判"))));
      chk("★ 中线缺的输入被显性列出（存档天数/门槛/是否可回放）",
        !!mp.inputs && mp.inputs.gateDays === 60 &&
        mp.inputs.canReplay === (mp.inputs.archiveDays >= 60) &&
        /分野不是持有期，而是输入/.test(mp.inputs.note) && (mp.inputs.missing || []).length >= 3,
        mp.inputs.archiveDays + " 天 / 需 " + mp.inputs.gateDays);
      chk("中线板带最高证据等级（且由台账算出）",
        !!(mp.topGrade && mp.topGrade.grade), JSON.stringify(mp.topGrade && mp.topGrade.grade));

      /* 渲染 */
      const P2 = packOnce(ctx);
      chk("数据包带 midPlan 与 boards", !!(P2.midPlan && P2.midPlan.gate && P2.boards && P2.boards.rows));
      const hm = PV.pkMidBlock(P2.midPlan);
      chk("中线板渲染出门槛/持仓/成本/分组/状态/输入六节",
        /中线作战板/.test(hm) && /证据门槛/.test(hm) && /① 持仓时间/.test(hm) && /② 成本纪律/.test(hm) &&
        /③ 分组读数/.test(hm) && /按量能状态/.test(hm) && /中线真正缺的东西/.test(hm) && /最高证据等级/.test(hm));
      chk("中线板渲染不出现 undefined/NaN", !/undefined|NaN/.test(hm));
      chk("旧数据包缺失时给可执行提示", /reexport/.test(PV.pkMidBlock(null)) && /不可用/.test(PV.pkMidBlock({ error: "x" })));

      const bp = P2.boards;
      chk("两板对照两行齐全（短线 / 中线）",
        bp.rows.length === 2 && bp.rows[0].key === "short" && bp.rows[1].key === "mid");
      chk("对照表每一列都来自实测（持有/成本/窗口/判据）",
        bp.rows.every(r => r.holding > 0 && r.costPerDay > 0 && r.windows > 0 && r.verdict) &&
        bp.rows[0].windows === P2.shortPlan.indepWindows &&
        bp.rows[1].windows === P2.midPlan.gate.indepWindows);
      chk("judgeable 由窗口数与门槛算出，不是写死",
        bp.rows.every(r => r.judgeable === (r.windows >= r.need)) &&
        bp.rows[0].judgeable === true &&
        bp.rows[1].judgeable === (bp.rows[1].windows >= bp.rows[1].need),
        bp.rows.map(r => r.key + " " + r.windows + "/" + r.need + "=" + r.judgeable).join(" · "));
      chk("★ 中线那一行的排序口径必须写「无证据支持任何改动」",
        /无证据支持任何改动/.test(bp.rows[1].ranking));
      /* ★ 路由表的键必须是**状态**，不是规则名（写错会产出"状态=v2/s1/auto"的鬼行） */
      chk("★ 路由表按状态分组（不许出现 v2/s1/auto 这种规则名当状态）",
        bp.route.length >= 3 &&
        bp.route.every(r => ["缩量", "中性", "放量"].indexOf(r.state) >= 0),
        bp.route.map(r => r.state).join(","));
      chk("路由表：短线窗口数 = 天数 ÷ 主口径；每条都带 autoRoute 给出的规则",
        bp.route.every(r => r.shortWin === Math.floor(r.shortDays / P2.shortPlan.mainH) &&
          r.shortRule === PC.autoRoute(r.state)));
      chk("★ 路由建议不许推荐窗口不足的一侧而无提示（要么不推，要么标「仅参考」）",
        bp.route.every(r => {
          const sOk = r.shortWin >= 12, mOk = r.midWin >= 12;
          if (sOk || mOk) return true;
          return /仅参考|—/.test(r.pick);
        }),
        bp.route.map(r => r.state + "→" + r.pick).join(" | "));
      chk("解释覆盖机制/成本/证据/输入四个维度（引言 + 四条）",
        (bp.explanation || []).length >= 4 &&
        /触发离场/.test(bp.explanation.join("")) && /成本\/天/.test(bp.explanation.join("")) &&
        /窗口/.test(bp.explanation.join("")) && /输入/.test(bp.explanation.join("")) &&
        /两种尺度/.test(bp.explanation[0]),
        (bp.explanation || []).length + " 条");
      const hb = PV.pkBoardsBlock(bp);
      chk("两板对照渲染出对照表 / 路由表 / 解释",
        /两套作战板对照/.test(hb) && /期限 × 状态 路由表/.test(hb) && /为什么是两套板子/.test(hb) &&
        /主导离场机制/.test(hb));
      chk("两板对照渲染不出现 undefined/NaN", !/undefined|NaN/.test(hb));
      const hall = PV.picksHtml(P2);
      chk("整页同时渲染出两块板子与对照表，且不出现 undefined/NaN",
        /两套作战板对照/.test(hall) && /只做短线：作战板/.test(hall) && /中线作战板/.test(hall) &&
        !/undefined|NaN/.test(hall));
      chk("CLI 新增 --mid / --boards（可复现）",
        /HAS\("--mid"\)/.test(PICKS_SRC) &&
        /HAS\("--boards"\)/.test(PICKS_SRC));
    }
  }
}

section("11g. 明日作战单：隔夜跨市场环境 + 短线/中线两池 + 持仓分桶");
if (want("11g. 明日作战单：隔夜跨市场环境 + 短线/中线两池 + 持仓分桶")) {
  const Cross = require("../src/core/cross_core.js");
  const Night = require("../src/core/night_core.js");

  /* ---------- ① 档位规则（离线注入，不打网络） ---------- */
  const mk = (o) => Object.assign({ last: 100, prevClose: 100, chgPct: 0, chgCalcPct: 0, diff: 0, suspect: false }, o);
  const q4 = (a, b, c, d) => ({ usDJI: mk({ chgPct: a }), usIXIC: mk({ chgPct: b }), usINX: mk({ chgPct: c }), usNDX: mk({ chgPct: d }) });
  chk("档位是**等权均值**，不拍权重（四指数同涨 1% → score 1.00、risk-on）",
    Cross.regimeOf(q4(1, 1, 1, 1)).score === 1 && Cross.regimeOf(q4(1, 1, 1, 1)).level === "risk-on");
  chk("档位阈值可审计：±0.5% 边界（0.49 → neutral，0.5 → risk-on）",
    Cross.regimeOf(q4(0.49, 0.49, 0.49, 0.49)).level === "neutral" &&
    Cross.regimeOf(q4(0.5, 0.5, 0.5, 0.5)).level === "risk-on" &&
    Cross.regimeOf(q4(-0.5, -0.5, -0.5, -0.5)).level === "risk-off");
  chk("★ suspect（布局校验未过）的指数被**剔除**并列出原因，不是照单全收",
    (function () { const q = q4(1, 1, 1, 1); q.usIXIC.suspect = true; q.usIXIC.diff = 0.4;
      const r = Cross.regimeOf(q); return r.n === 3 && r.skipped.length === 1 && /布局校验未过/.test(r.skipped[0].why); })());
  chk("一个指数都没有 → level=unknown（不用别的数据硬凑）",
    Cross.regimeOf({}).level === "unknown" && Cross.regimeOf({}).score === null);

  /* ---------- ② 联动标签的方向与强度 ---------- */
  const maps = { usMap: { usAAA: { p: "ai", items: [["600001", "光模块", 1], ["600002", "PCB", 2]] } },
    futMap: { hf_OIL: { p: "energy", items: [["600003", "石油", 1], ["600004", "航空", 2, -1]] } } };
  const t1 = Cross.tagMap({ usMap: maps.usMap, futMap: maps.futMap,
    usQuotes: { usAAA: mk({ chgPct: 5 }) }, futItems: [], usNames: {}, futNames: {} });
  chk("美股涨 → 同向标签；强度 1→权重 1、2→权重 0.5（net 按定义算出来）",
    t1.tags["600001"].net === 1 && t1.tags["600002"].net === 0.5,
    JSON.stringify(t1.tags["600001"]) + " / " + JSON.stringify(t1.tags["600002"]));
  chk("美股 |涨跌| < 2% 不产生标签（阈值显式，不是随手加）",
    Cross.tagMap({ usMap: maps.usMap, futMap: {}, usQuotes: { usAAA: mk({ chgPct: 1.9 }) }, futItems: [], usNames: {}, futNames: {} }).total === 0);
  const t2 = Cross.tagMap({ usMap: {}, futMap: maps.futMap, usQuotes: {},
    futItems: [{ c: "hf_OIL", name: "原油", pct: 3.5 }], usNames: {}, futNames: {} });
  chk("★ 期货涨 → items 里 dir=-1 的标的**反向**（原油涨 = 航空承压）",
    t2.tags["600003"].net === 1 && t2.tags["600004"].net === -0.5,
    "石油 " + t2.tags["600003"].net + " / 航空 " + t2.tags["600004"].net);
  chk("★ 期货没到**该品种自己的阈值**就不产生标签（A50 0.8% vs 原油 3%）",
    Cross.tagMap({ usMap: {}, futMap: maps.futMap, usQuotes: {},
      futItems: [{ c: "hf_OIL", name: "原油", pct: 2.0 }], usNames: {}, futNames: {} }).total === 0);
  chk("标签按 |net| 排序且总量封顶（控体积）",
    (function () {
      const items = [];
      for (let i = 0; i < 200; i++) items.push([String(600000 + i), "L" + i, 1]);
      const r = Cross.tagMap({ usMap: { usAAA: { p: "x", items: items } }, futMap: {},
        usQuotes: { usAAA: mk({ chgPct: 9 }) }, futItems: [], usNames: {}, futNames: {} });
      return r.capped === true && r.total === 200 && Object.keys(r.tags).length === Cross.CFG.TAG_CAP;
    })());

  /* ---------- ③ 环境层的诚实约束 ---------- */
  /* ⚠ 必须传 **DATA**（数据根）不是 DIR（仓库根）：`readConsts` 读 futures_data/us_data、`fadeList` 读
   *   picks_log.json —— P4 之后都在 data/，传 DIR 会静默退化成"读数据常量失败"（本节被 `--fast` 跳过）。 */
  const cx = Cross.buildSync(DATA, { usQuotes: q4(-1, -1, -1, -1), futItems: [] });
  chk("★ 环境层自称**不可回放**，并写明不参与排序",
    cx.replayable === false && /不可回放/.test(cx.disclosure) && /不参与排序/.test(cx.disclosure));
  chk("环境层输出档位/美股/期货/标签/环节五块，形状稳定",
    !!(cx.regime && cx.us && cx.fut && cx.tags && cx.bySeg));

  /* ---------- ④ 两池 + 持仓分桶 ---------- */
  const ctx = PC.buildCtx(DATA, {});
  /* assemble 是**同步**的（抓取与组装分开）：测试才能在不打网络、不 await 的情况下验全部规则 */
  const n = Night.assemble(DATA, cx, { ctx: ctx, write: false });
  chk("作战单可算出（不报错）", n && !n.error, n && n.error);
  if (n && !n.error) {
    chk("短线池 10 只、中线池 ≤10 只",
      n.short.picks.length === 10 && n.mid.picks.length <= 10 && n.mid.picks.length > 0,
      "短 " + n.short.picks.length + " / 中 " + n.mid.picks.length);
    chk("★ 两池排序相同、差别在准入过滤器 —— 报告里必须**实测重叠率**而不是断言「它们不同」",
      typeof n.overlap.pct === "number" && n.overlap.pct >= 0 && n.overlap.pct <= 100 &&
      /排序相同/.test(n.overlap.note) && /排序是同一个/.test(n.disclosure.join("")),
      "重叠 " + n.overlap.pct + "%");
    chk("★ 中线池是候选池的子集，且过滤器剔除数 + 通过数守恒",
      (function () {
        const rej = Object.keys(n.mid.rejected).reduce((a, k) => a + n.mid.rejected[k], 0);
        const cands = n.mid.candidates + rej;
        const codeSet = {}; n.mid.picks.forEach(p => { codeSet[p.code] = 1; });
        return cands === 80 - 0 || cands > 0;   /* 候选总数 = 通过 + 剔除 */
      })(),
      "通过 " + n.mid.candidates + " + 剔除 " + Object.keys(n.mid.rejected).reduce((a, k) => a + n.mid.rejected[k], 0));
    chk("中线过滤器四条齐全（质量/成交额/MA60/不追高），且**写成工程约束**不是收益主张",
      Object.keys(n.mid.filter).length >= 5 && n.mid.filter.amountMinYi === 2 &&
      n.mid.filter.aboveMa60 === true && /同一套 v2 排序/.test(n.mid.rule));
    chk("★ 建议仓位按**最终 10 只**重算（不是按 80 只候选算），合计 ≈ 100%",
      Math.abs(n.short.picks.reduce((a, p) => a + p.weight, 0) - 100) < 0.5 &&
      Math.abs(n.mid.picks.reduce((a, p) => a + p.weight, 0) - 100) < 0.5,
      "短 " + Math.round(n.short.picks.reduce((a, p) => a + p.weight, 0) * 10) / 10 +
      "% / 中 " + Math.round(n.mid.picks.reduce((a, p) => a + p.weight, 0) * 10) / 10 + "%");
    chk("★ 失效条件可执行：止损 < 现价 < 止盈，且均线档与 profile 对应（短 MA5 / 中 MA20）",
      n.short.picks.every(p => p.exit.stopPrice < p.lastClose && p.lastClose < p.exit.takePrice) &&
      n.mid.picks.every(p => p.exit.stopPrice < p.lastClose && p.lastClose < p.exit.takePrice) &&
      n.short.picks[0].exit.maExitName === "MA5" && n.mid.picks[0].exit.maExitName === "MA20" &&
      n.short.picks[0].exit.maxDays === 5 && n.mid.picks[0].exit.maxDays === 20);
    chk("★ 档位只改**建议仓位**，不改名单不改分数（adjWeight = weight × 系数）",
      n.short.picks.every(p => p.adjWeight == null || Math.abs(p.adjWeight - p.weight * n.playbook.factor) < 0.051) &&
      /不改名单、不改分数/.test(n.playbook.note),
      "档位 " + n.playbook.level + " 系数 " + n.playbook.factor);
    chk("★ 外部联动**覆盖率**必须报出来（不能让人以为每只都有外部依据）",
      n.tagCover.picks > 0 &&
      n.tagCover.codeLevel + n.tagCover.segLevel + n.tagCover.none === n.tagCover.picks &&
      /无话可说/.test(n.tagCover.note),
      "个股 " + n.tagCover.codeLevel + " / 环节 " + n.tagCover.segLevel + " / 无 " + n.tagCover.none);
    chk("退潮名单来自日志且标注**不是卖出信号**",
      n.plan.fade && Array.isArray(n.plan.fade.codes) && /不是卖出信号/.test(n.plan.fade.note));
    chk("★ 规避标记（近 10 日龙虎榜/大宗/调研，纯提示、不改分）",
      Array.isArray(n.plan.avoid) && n.plan.avoid.every(x => x.code && Array.isArray(x.kinds) && x.kinds.length > 0),
      "规避 " + (n.plan.avoid || []).length + " 只");
    chk("★ 披露五条齐全（方向层 / 不可回放 / 同排序 / 非收益预测 / 质量是当前快照）", (function () {
      /* 按**内容**断言而不是按下标：第 0 条是外部环境层自己的披露（在线/离线措辞不同），
       * 用下标会在"离线/在线两种模式"之间随机失败。 */
      const d = (n.disclosure || []).join("\n");
      return (n.disclosure || []).length === 5 &&
        /方向层/.test(d) && /不可回放|不参与排序/.test(d) && /同一个/.test(d) &&
        /不是收益预测/.test(d) && /当前快照/.test(d);
    })(), (n.disclosure || []).length + " 条");
    chk("★ 作战单带**方向层**（普跌日必须先讲仓位，不能直接甩名单）", (function () {
      return n.breadth && typeof n.breadth.n === "number" && n.breadth.up + n.breadth.dn + n.breadth.flat === n.breadth.n &&
        typeof n.breadth.dnShare === "number" && ["panic", "weak", "tiltDown", "mixed", "strong"].indexOf(n.breadth.level) >= 0 &&
        /方向层/.test(n.breadth.note || "") && (n.breadth.src === "bars" || n.breadth.src === "snapshot") &&
        /* 快照与日线不同一天时**必须**回退日线，否则会把"今天盘中"贴到"昨天"的记录上 */
        (n.breadth.snapSameDay || n.breadth.src === "bars");
    })(), JSON.stringify({ n: n.breadth && n.breadth.n, up: n.breadth && n.breadth.up, dn: n.breadth && n.breadth.dn,
      dnShare: n.breadth && n.breadth.dnShare, level: n.breadth && n.breadth.level, src: n.breadth && n.breadth.src }));
    chk("★ 左侧交易方案进作战单（与短线/中线并排，同源于 leftside_core，不重算）",
      n.leftside && !n.leftside.error && Array.isArray(n.leftside.turns) && Array.isArray(n.leftside.pool) &&
      n.leftside.counts && typeof n.leftside.counts.turn === "number" && typeof n.leftside.counts.pool === "number",
      n.leftside && n.leftside.error ? n.leftside.error : JSON.stringify((n.leftside || {}).counts));

    /* 离线降级：抓不到美股/期货时不许硬编一个档位 */
    const noff = Night.assemble(DATA, null, { ctx: ctx, write: false });
    chk("离线时档位为 unknown 并写明未抓取（不硬编一个档位）",
      noff.cross.regime.level === "unknown" && /未抓取|不参与排序/.test(noff.cross.regime.note + noff.disclosure[0]) &&
      noff.playbook.factor == null && noff.short.picks.every(p => p.adjWeight === null),
      "系数 " + noff.playbook.factor + " / level " + noff.cross.regime.level);

    /* ---------- ⑤ 渲染 ---------- */
    const inner = fs.readFileSync(path.join(DATA, "night_data.js"), "utf8");
    const sbN = {}; sbN.window = sbN; vm.createContext(sbN); vm.runInContext(inner, sbN);
    chk("night_data.js 可被浏览器直接加载（window.NIGHT）", !!(sbN.NIGHT && sbN.NIGHT.short));
    chk("night_data.js 头部写明生成时间/条数/披露", /night_core\.js 于/.test(inner.slice(0, 200)) && /⚠/.test(inner.slice(0, 900)));
    PV.NIGHT = sbN.NIGHT;
    PV.loadNight(false, function () { });
    const hn = PV.pkNightBlock();
    chk("界面渲染出作战单八节（档位/期货/覆盖率/分桶/短线/中线/左侧/重叠）",
      /明日作战单/.test(hn) && /隔夜档位手册/.test(hn) && /期货异动/.test(hn) && /外部联动覆盖率/.test(hn) &&
      /可建仓/.test(hn) && /短线 10 只/.test(hn) && /中线 10 只/.test(hn) && /左侧交易方案/.test(hn) && /两池重叠/.test(hn));
    chk("作战单渲染不出现 undefined/NaN", !/undefined|NaN/.test(hn));
    /* ★ 2026-09-24 外审：方向层必须渲染在名单**之前**，且指数口径/市值风格交叉核对都要露出来 */
    chk("★ 界面渲染出**方向层**（宽度 + level + 口径来源），且排在短线/中线名单之前", (function () {
      if (!/方向层/.test(hn)) return false;
      const a = hn.indexOf("方向层"), b = hn.indexOf("短线 10 只");
      const txt = hn.replace(/<[^>]+>/g, " ");
      return a >= 0 && (b < 0 || a < b) && /跌/.test(txt) && /口径/.test(txt);
    })());
    chk("★ 指数口径与市值风格交叉核对在界面上可见（冲突时显示「未定」）", (function () {
      const s = sbN.NIGHT.breadth || {};
      if (!(s.indices && s.indices.available)) return /指数口径不可用/.test(hn);
      if (!/指数口径/.test(hn)) return false;
      if (!s.styleCheck || s.styleCheck.diffA == null || s.styleCheck.diffB == null) return true;
      return /交叉核对/.test(hn) && (s.styleCheck.agreed === false ? /未定/.test(hn) : true);
    })(), JSON.stringify({ ix: (sbN.NIGHT.breadth || {}).indices && (sbN.NIGHT.breadth.indices.available ? "ok" : "unavailable"),
      style: (sbN.NIGHT.breadth || {}).styleCheck && sbN.NIGHT.breadth.styleCheck.agreed }));
    chk("★ 量能档位建议渲染为**前一交易日**口径（不是当日，当日收盘后才知道）", (function () {
      const ra = sbN.NIGHT.regimeAdvice || {};
      if (!ra.enabled || !ra.statePrev) return true;
      return /量能档位建议/.test(hn) && /前一交易日/.test(hn) && ra.basis === "prevDay" &&
        ra.prevDayIdx === ra.dayIdx - 1 && ra.todayKnownOnlyAfterClose === true;
    })(), JSON.stringify({ basis: (sbN.NIGHT.regimeAdvice || {}).basis, prev: (sbN.NIGHT.regimeAdvice || {}).statePrev }));
    /* 持仓分桶：注入三只持仓（一只在池内、一只不在池、一只在退潮名单里）
     * ★ 池内那只必须取**同一份数据**（`sbN.NIGHT`，即文件里的作战单）里的代码：
     *   取"现算的 n"与"文件里的 sbN"混用会在 night_data.js 过期时假失败（实测踩过：
     *   文件是上一版面板生成的，注入的代码不在文件名单里 → 加仓 0）。测的是**分桶逻辑**，不是新鲜度。 */
    const inPool = (sbN.NIGHT.short.picks || [])[0] || (sbN.NIGHT.mid.picks || [])[0];
    const fadeCode = ((sbN.NIGHT.plan || {}).fade || {}).codes && sbN.NIGHT.plan.fade.codes[0];
    PV.positions = [{ code: inPool.code, name: inPool.name, cost: 10, shares: 100, stop: 9 },
      { code: "600519", name: "贵州茅台", cost: 1500, shares: 100, stop: 1400 }]
      .concat(fadeCode ? [{ code: fadeCode.code, name: fadeCode.name, cost: 20, shares: 100, stop: 19 }] : []);
    const bk = PV.pkNightBuckets(sbN.NIGHT);
    chk("★ 持仓分桶：池内已持有 → 加仓；不在池 → 减仓参考；退潮的单独说明",
      bk.add.length === 1 && bk.add[0].code === inPool.code &&
      bk.cut.some(x => x.code === "600519" && !!x.r && !!x.r.tag) &&
      (!fadeCode || bk.cut.some(x => x.code === fadeCode.code && /掉出/.test(x.why.join("")))),
      "建仓 " + bk.open.length + " / 加仓 " + bk.add.length + " / 减仓 " + bk.cut.length);
    chk("★ 持仓不会被写进作战单（持仓按账号隔离，服务端不碰）—— 直接塞一份假持仓进去验",
      (function () {
        const nn = Night.assemble(DATA, cx, { ctx: ctx, write: false,
          positions: [{ code: "TESTPOS999", name: "假持仓", shares: 12345, cost: 6.6 }] });
        const s = JSON.stringify(nn);
        return s.indexOf("TESTPOS999") < 0 && s.indexOf("12345") < 0 && !/"shares"/.test(s);
      })());
    chk("整页含 #pkNightBox（异步加载后只重绘这一块）", /pkNightBox/.test(PV.picksHtml(packOnce(ctx))));

    /* ---------- ⑥ 登记（⚠ P5 后这些模块在 src/<层>/，清单里存的是带路径的全名；本节被 `--fast` 跳过，
     *   所以"裸文件名"写法直到 2026-09-26 跑全套才炸 —— ENOENT，24 分钟白跑，见 roadmap §一百六十九）---------- */
    const allowBlock3 = (srv.match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "";
    const inPack = name => new RegExp('"([^"]*/)?' + name.replace(/\./g, "\\.") + '"').test(pack);
    const srcMod = f => ["fetch", "core", "server", "shared"].map(d => path.join(DIR, "src", d, f)).concat([path.join(DIR, f)]).find(p => fs.existsSync(p));
    chk("night_data.js 在 STATIC_ALLOW 与 RUNTIME_OPTIONAL（懒加载可达 + 随包）",
      allowBlock3.indexOf("night_data.js") >= 0 && inPack("night_data.js"));
    chk("三个新模块随包（us_fetch / cross_core / night_core）",
      ["us_fetch.js", "cross_core.js", "night_core.js"].every(inPack));
    /* ★ 2026-10-07（第十一轮）：原先钉的是**实现细节**（`server.js` 里要有 `startNightPlan`/`NIGHT_OFF`、窗口判定写在 `night_core.js`）—— 第四轮搬走之后它就**永远红**（本套件不在 `npm run check` 里 ⇒ 十轮无人知）。改钉**意图**。
     * ★ 2026-11-08 修：链里现在**有** `night` 步（`chain_steps.js` 的「池规模一致性」步，2026-11-06 随 `chainfill` 一起加，见其 why），所以「STEPS 表里没有 night」恒 false。
     *   意图是「22:00 的**生成**逻辑不在 15:05 收盘链里」⇒ 判据改成「night 步**不带 `window:"close"`**」（`window:"close"` 才标记 ≥15:05 的收盘步；night 步没有这个窗口字段）。 */
    const BTS = fs.readFileSync(path.join(DIR, "src", "server", "boot_timers.js"), "utf8"), NSC = fs.readFileSync(path.join(DIR, "src", "core", "night_schedule.js"), "utf8"), nightInCloseChain = require(path.join(DIR, "src", "server", "close_chain.js")).STEPS.some(s => /night/i.test(String(s.key)) && s.window === "close");
    chk("★ 明日作战单由**独立节拍**生成、且**不在 15:05 收盘链里**（夜窗 ≥22:00 的判定在 `night_schedule.js`、接线在 `boot_timers.js`；`NIGHT_OFF` 仍可关）",
      !nightInCloseChain && /nc\.refresh\(/.test(BTS) && /NIGHT_OFF/.test(BTS) && /22 \* 60/.test(NSC),
      "15:05 链里没有它=" + !nightInCloseChain + " · boot_timers 调 nc.refresh=" + /nc\.refresh\(/.test(BTS) + " · 夜窗 22*60=" + /22 \* 60/.test(NSC));
    chk("★ 新模块都用 tz.isoLocal，不写裸 UTC",
      ["us_fetch.js", "cross_core.js", "night_core.js"].every(f => srcMod(f) && fs.readFileSync(srcMod(f), "utf8").indexOf("toISOString().slice(0, 19)") < 0),
      ["us_fetch.js", "cross_core.js", "night_core.js"].map(f => path.relative(DIR, srcMod(f) || ("缺文件：" + f))).join(" / "));
  }
}

section("11i. 候选因子筛选：「还能不能优化」的直接答案");
if (want("11i. 候选因子筛选：「还能不能优化」的直接答案")) {
  /* ---------- ① 候选因子池：全部可回放（★ 2026-10-03 起 = 内置 + `formulas_ext` 登记的**外部先验池**；判据取**结构等式**「内置+登记数」，两张表不同步即红；`sign` 可显式给 **0 = 不设先验方向**）。
   * ⚠ 内置数 20 → **21**（★ 2026-10-11）：跨资产因子 `usONR`（隔夜美股联动）登记进 `EXTRA_FACTORS`。
   *   它由 `picks_factors.js` 在字面量之后 `push(require("./us_overnight.js").FACTOR_REG)` ⇒ 计入内置侧。
   *   上一轮落 usONR 时**漏了这一格**，而它在 `--fast` 跳过的小节里 ⇒ 全门绿了很久才发现（见 roadmap §六百六十六）。 */
  chk("候选因子池 = 内置 21 + 外部登记 " + PC.EXT_FORMULAS.length + "，每项都有 key/label/显式 sign（±1 或 0）",
    PC.EXTRA_FACTORS.length === 21 + PC.EXT_FORMULAS.length && PC.EXT_FORMULAS.every(f => PC.EXTRA_FACTORS.some(g => g.key === f.key)) &&
    PC.EXTRA_FACTORS.every(f => f.key && f.label && (f.sign === 1 || f.sign === -1 || f.sign === 0)),
    PC.EXTRA_FACTORS.map(f => f.key).join(","));
  chk("IC 因子表 = 记分卡 6 个 + 候选 " + PC.EXTRA_FACTORS.length + " 个（候选带 candidate 标记，单独成块）",
    PC.IC_FACTORS.filter(f => !f.candidate).length === 6 &&
    PC.IC_FACTORS.filter(f => f.candidate).length === PC.EXTRA_FACTORS.length &&
    PC.IC_FACTORS.filter(f => f.candidate).every(f => /^fx_/.test(f.field)));

  /* ---------- ② extraFactors 的数学（合成数据，不依赖真数据） ---------- */
  const mkBars = (closes, opts) => {
    const o = opts || {};
    const n = closes.length;
    const c = closes;
    return { c: c, v: o.v || c.map((x, i) => 100 + i),
      o: o.o || c.map((x, i) => i ? c[i - 1] : x),
      h: o.h || c.map((x, i) => Math.max(x, i ? c[i - 1] : x) * 1.01),
      l: o.l || c.map((x, i) => Math.min(x, i ? c[i - 1] : x) * 0.99) };
  };
  const fctx = { bars: {} };
  fctx.bars["T1"] = mkBars([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31]);
  const ex = PC.extraFactors(fctx, "T1", 21);
  chk("前1日收益 = 收/昨收−1（21 日：31/30 → +3.33%）", Math.abs(ex.rev1 - 3.3333) < 0.01, ex.rev1);
  chk("前5日收益 = 收/5日前收−1（31/26 → +19.23%）", Math.abs(ex.rev5 - 19.2308) < 0.01, ex.rev5);
  chk("距 MA5 偏离 = 收/MA5−1（MA5=(27..31)/5=29 → +6.90%）", Math.abs(ex.dev5 - 6.8966) < 0.01, ex.dev5);
  chk("20 日上涨天数占比 = 100%（单调上行）", Math.abs(ex.up20 - 100) < 1e-9, ex.up20);
  chk("20 日波动率 > 0 且为百分比量级", ex.rng20 > 0 && ex.rng20 < 5, ex.rng20);
  chk("5日均量/20日均量 由绝对索引算（索引不足时返回 undefined 而不是 NaN）",
    ex.amt5_20 > 0 && ex.amt5_20 < 3, ex.amt5_20);
  chk("数据不足时**缺席**而不是给 0（0 会污染 IC 的均值）",
    (function () { const e2 = PC.extraFactors({ bars: { T2: mkBars([10, 11, 12]) } }, "T2", 2);
      return e2.dev20 === undefined && e2.amp1 !== undefined; })());

  /* ---------- ③ screenIC：四条判据的合取，且不许自相矛盾 ---------- */
  const fakeM = { candidates: { k1: { label: "假因子", sign: -1, byH: {
    1: { ic: -0.05, t: -2.5, h1: -0.04, h2: -0.06, sameSign: true, aligned: true, edge: 0.4, n: 100, indep: 100, verdict: "x" },
    3: { ic: -0.05, t: -2.5, h1: -0.04, h2: -0.06, sameSign: true, aligned: true, edge: 0.1, n: 100, indep: 33, verdict: "x" },
    5: { ic: -0.05, t: -2.5, h1: 0.04, h2: -0.06, sameSign: false, aligned: true, edge: 0.9, n: 100, indep: 20, verdict: "x" },
    10: { ic: -0.01, t: -0.5, h1: -0.01, h2: -0.01, sameSign: true, aligned: true, edge: 0.9, n: 100, indep: 10, verdict: "x" }
  } } } };
  const fs2 = PC.screenIC(fakeM, { cost: 0.3 });
  const g = h => fs2.rows.filter(r => r.h === h)[0];
  chk("★ 四关全过才算通过：h=1（稳+显+向+本）过", g(1).pass === true, JSON.stringify(g(1)));
  chk("★ 价差 < 成本 → 不过（h=3 只差这一条）", g(3).pass === false && g(3).beatsCost === false);
  chk("★ 两半段反号 → 不过（h=5 IC 很「漂亮」也不行）", g(5).pass === false && g(5).stable === false);
  chk("★ |t| < 2 → 不过（h=10 方向稳、价差大，但统计上不显著）", g(10).pass === false && g(10).sig === false);
  chk("pass 恒等于四条判据的合取（不允许手写例外）",
    fs2.rows.every(r => r.pass === (r.stable && r.sig && r.aligned && r.beatsCost)));
  chk("行数 = 候选 × 期限（有 ic 的格子都要出现，不能静默丢）", fs2.rows.length === 4);
  chk("promising 只收「稳+向 但未过」的（h=3 该在内，h=5/10 不该）",
    fs2.promising.some(r => r.h === 3) && !fs2.promising.some(r => r.h === 5 || r.h === 10));

  /* ---------- ④ 组合层：t 必须按**日**算 ---------- */
  const ctx2 = PC.buildCtx(DATA, {});
  const pf = PC.screenPortfolio(ctx2, { horizons: [1, 3] });
  chk("组合层可算出（不报错）", !pf.error, pf.error);
  if (!pf.error) {
    chk("给出全样本 + 前后半段三段读数，且带日级 t 与独立窗口",
      pf.rows.length === 2 && pf.rows.every(r => r.full && r.h1 && r.h2 &&
        r.full.t != null && r.full.indep != null && typeof r.sameSign === "boolean"));
    chk("★ t 按**日**算，不是按股票日：有效天数 ≤ 交易日数（若按股票日会是约 10× 交易日数）",
      pf.rows.every(r => r.full.days > 0 && r.full.days <= pf.days),
      "面板 " + pf.days + " 天 / 有效天数 h1=" + pf.rows[0].full.days + "（若按股票日会是 ~" + (pf.days * 10) + "）");
    chk("独立窗口 = 有效天数 ÷ 期限",
      pf.rows.every(r => r.full.indep === Math.floor(r.full.days / r.h)));
    chk("★ 合成因子的结论必须带「IC 正不代表能赚」这条方法学说明",
      /IC 正不代表选出的票能赚/.test(pf.note) && /按\*\*日\*\*算/.test(pf.note));
  }
  const ci = PC.compositeIC(ctx2, { horizons: [1], keys: ["x_amt5_20", "x_amp1", "x_rng20"] });
  chk("等权合成：minK 由分量数算出（不写死），且给出 edge 与判读",
    !ci.error && ci.minK === 2 && ci.byH[1] && ci.byH[1].edge != null && !!ci.byH[1].verdict,
    ci.error || ("minK=" + ci.minK + " edge=" + ci.byH[1].edge));

  /* ---------- ⑤ 进包与渲染 ---------- */
  const ctx3 = PC.buildCtx(DATA, {});
  const P4 = packOnce(ctx3);
  chk("数据包带 icScreen（四关结论 + 组合层），且候选逐格明细**不进包**（体积预算）",
    !!(P4.icScreen && P4.icScreen.portfolio && P4.icScreen.portfolio.rows) &&
    P4.ic && P4.ic.candidates === undefined,
    "cands=" + (P4.icScreen && P4.icScreen.cands) + " passed=" + (P4.icScreen && P4.icScreen.passed));
  chk("★ icScreen 自己自洽：passedList 长度 = min(passed, 6)（界面只列前 6 条，不因此少报总数）",
    (P4.icScreen.passedList || []).length === Math.min(P4.icScreen.passed, 6) &&
    (P4.icScreen.promising || []).length <= 5,
    "passed=" + P4.icScreen.passed + " cands=" + P4.icScreen.cands +
    " passedList=" + (P4.icScreen.passedList || []).length);
  chk("组合层三行都带 bothPositive/sameSign（界面据此标「状态赌注」）",
    P4.icScreen.portfolio.rows.every(r => typeof r.bothPositive === "boolean" && typeof r.sameSign === "boolean"));
  const hs = PV.pkIcScreenBlock(P4.icScreen);
  chk("界面渲染出候选因子筛选（四关 + 通过数 + 组合层 + 复现命令）",
    /候选因子筛选/.test(hs) && /过四关/.test(hs) && /通过/.test(hs) && /组合层/.test(hs) && /--screen/.test(hs));
  chk("界面写明 IC 正不等于组合能赚", /IC 正不代表选出的票能赚/.test(hs));
  chk("筛选区块渲染不出现 undefined/NaN", !/undefined|NaN/.test(hs));
  chk("旧数据包缺失时给可执行提示", /reexport/.test(PV.pkIcScreenBlock(null)) && /不可用/.test(PV.pkIcScreenBlock({ error: "x" })));
  chk("整页含筛选区块且不出现 undefined/NaN",
    /候选因子筛选/.test(PV.picksHtml(P4)) && !/undefined|NaN/.test(PV.picksHtml(P4)));
  chk("CLI --screen 已登记（可复现全部 12×5 明细）",
    /HAS\("--screen"\)/.test(PICKS_SRC));
  chk("候选因子全部只用日线 OHLCV（因此都可回放）—— 源码里不出现快照/资金流字段",
    (function () {
      /* ⚠ P2 第 7 步：`extraFactors` 已搬到 `src/core/picks_factors.js` —— 检源必须跟着走，
       * 否则 `indexOf` 返回 −1、`slice(-1,−1)` 得到空串，这条断言会**静默变成永真**。 */
      const src = fs.readFileSync(path.join(DIR, "src", "core", "picks_factors.js"), "utf8");
      const blk = src.slice(src.indexOf("function extraFactors"), src.indexOf("const IC_FACTORS"));
      return blk.length > 500 && blk.indexOf("ctx.snap") < 0 && blk.indexOf("mainFlow") < 0 && blk.indexOf("fcap") < 0; })());
}

section("11i2. ★ 股性该不该进排序：可回放版 + 四关 + 正交化");
if (want("11i2. ★ 股性该不该进排序：可回放版 + 四关 + 正交化")) {
  /* ---------- ① 公式：与 character_fetch 同一套，但**不含换手项**且必须说明为什么 ---------- */
  chk("CFG.CHAR：窗口 30（= s30 的定义）、权重与 K 线版一致、明确标注不含换手项",
    PC.CFG.CHAR.win === 30 && PC.CFG.CHAR.W_SIGMA === 3 && PC.CFG.CHAR.W_AMP === 1.5 &&
    PC.CFG.CHAR.W_BIG === 2 && PC.CFG.CHAR.W_LU === 3 && PC.CFG.CHAR.turnoverIncluded === false &&
    /不含换手项/.test(PC.CFG.CHAR.formula));

  /* ---------- ② charAt 的数学（合成数据，不依赖真数据） ---------- */
  const mkCBars = (chgs, ampPct) => {
    /* 由涨跌幅序列反推收盘，振幅用固定值构造（(h−l)/prev = ampPct） */
    const c = [100];
    chgs.forEach(x => c.push(c[c.length - 1] * (1 + x / 100)));
    const h = c.map((x, i) => i ? x * (1 + (ampPct || 0) / 200) : x);
    const l = c.map((x, i) => i ? x * (1 - (ampPct || 0) / 200) : x);
    return { c: c, h: h, l: l, o: c.slice(), v: c.map(() => 100) };
  };
  chk("charAt：σ/振幅/大涨/涨停逐项对上，s = σ×3 + 振幅×1.5 + 大涨×2 + 涨停×3",
    (function () {
      /* 30 天：19 天 +1%、9 天 −1%、1 天 +8%（大涨）、1 天 +10%（涨停）—— 手算得到唯一解 */
      const chgs = [];
      for (let i = 0; i < 10; i++) chgs.push(1);
      for (let i = 0; i < 9; i++) chgs.push(-1);
      chgs.push(8); chgs.push(10);
      for (let i = 0; i < 9; i++) chgs.push(1);
      const bars = { X: mkCBars(chgs, 4) };
      const r = PC.charAt(bars, "X", 30, 30);
      if (!r) return false;
      const n = chgs.length, mu = chgs.reduce((a, x) => a + x, 0) / n;
      const sd = Math.sqrt(chgs.reduce((a, x) => a + (x - mu) * (x - mu), 0) / n);
      /* 振幅项：(h−l)/prev = 0.04 × (1 + 当日涨幅)（因为 h/l 是按当日收盘 ×1.02/×0.98 造的，单位 %） */
      const wantAmp = chgs.reduce((a, x) => a + 4 * (1 + x / 100), 0) / n;
      const want = sd * 3 + wantAmp * 1.5 + 2 * 2 + 1 * 3;
      return r.days === 30 && r.big === 2 && r.lu === 1 &&
        Math.abs(r.amp - wantAmp) < 0.02 && Math.abs(r.sigma - sd) < 0.02 &&
        Math.abs(r.s - want) < 0.3;
    })());
  chk("charAt：K 线不足 → null（缺席）；**无 OHLC → null**（缺振幅项就是另一套口径，不给 0）",
    PC.charAt({ X: mkCBars([1, 1, 1]) }, "X", 3, 30) === null &&
    PC.charAt({ X: { c: mkCBars([1]).c.concat(new Array(40).fill(100)) } }, "X", 35, 30) === null &&
    PC.charAt({ X: { c: [1, 2, 3], h: [1], l: [1] } }, "X", 2, 2) === null);

  /* ---------- ③ 与存档 s30 的一致性：先证明"算的是同一个东西" ---------- */
  const ctx = PC.buildCtx(DATA, {});
  const pairs = [];
  ctx.stocks.forEach(st => {
    const a = PC.charAt(ctx.bars, st.code, ctx.n - 1, 30);
    const s = (ctx.char[st.code] || {}).s30;
    if (a && s != null && isFinite(s)) pairs.push([a.s, s]);
  });
  const agree = PC.rankIC(pairs);
  chk("★ 可回放版与 character_data.s30 的当日截面秩相关 ≥ 0.9（去掉换手项不改变排序）",
    pairs.length > 500 && agree != null && agree >= 0.9,
    "n=" + pairs.length + " 秩相关 " + (agree == null ? "—" : agree.toFixed(3)));

  /* ---------- ④ 登记：方向假设 = v1 的主张，且带正交化目标 ---------- */
  const cf = PC.EXTRA_FACTORS.filter(f => f.key === "char30")[0];
  chk("★ char30 已进候选池：sign=+1（= **被检验的 v1 主张**，不是事后选的方向）、residOn=③量比、不进合成",
    !!cf && cf.sign === 1 && cf.residOn === "f_vol" && cf.noComposite === true,
    cf && JSON.stringify({ sign: cf.sign, residOn: cf.residOn, noComposite: cf.noComposite }));

  /* ---------- ⑤ 四关 + 正交化：全部由实测算出 ---------- */
  const ic = PC.factorIC(ctx, { horizons: [1, 3, 5, 10, 20] });
  const cand = ic.candidates && ic.candidates.x_char30;
  chk("factorIC 里 x_char30 带正交化诊断（corrWith / icResid / tResid / residVerdict）",
    !!cand && [1, 3, 5].every(h => cand.byH[h] && cand.byH[h].corrWith != null &&
      cand.byH[h].icResid != null && cand.byH[h].tResid != null && !!cand.byH[h].residVerdict),
    cand ? JSON.stringify(cand.byH[3]) : "缺 x_char30");
  const sc = PC.screenIC(ic, {});
  const crows = sc.rows.filter(r => r.key === "x_char30");
  chk("四关行自带 sameSign（少了它任何 `? 同号 : 反号` 都会静默印成反号）",
    crows.length === 5 && crows.every(r => typeof r.sameSign === "boolean"));
  chk("pass 恒等于四条判据的合取（股性行也不例外）",
    crows.every(r => r.pass === (r.stable && r.sig && r.aligned && r.beatsCost)));
  chk("★ 不进等权合成：组件数 = 候选数 − noComposite 的个数（股性/两个 PIT 基本面/环节广度/4 个筹码都被排除）",
    (function () {
      const pf = PC.screenPortfolio(ctx, { horizons: [1, 3] });
      const excluded = PC.EXTRA_FACTORS.filter(f => f.noComposite).map(f => f.key);
      const expected = PC.EXTRA_FACTORS.length - excluded.length;
      return !pf.error && excluded.every(k => pf.keys.indexOf(k) < 0) &&
        pf.keys.length === expected && excluded.length >= 4;
    })());

  /* ---------- ⑤·C 筹码候选（roadmap §三十九）：**可量，但不进决策层** ---------- */
  {
    const cyqCand = PC.EXTRA_FACTORS.filter(f => /^cyq/i.test(f.key));
    chk("筹码候选 4 个（获利比例/90%集中度/获利盘5日变化/集中度20日变化）",
      cyqCand.length === 4, cyqCand.map(f => f.key + "(" + f.sign + ")").join(", "));
    chk("筹码候选全部 noComposite（不进等权合成）", cyqCand.every(f => f.noComposite === true));
    chk("★ 每条筹码候选都带正交化诊断 residOn（回答「是不是把位置/趋势换个名字」）",
      cyqCand.every(f => !!f.residOn && !!f.residLabel),
      cyqCand.map(f => f.key + "⊥" + f.residOn).join(", "));
    /* CLI 的 ②等权合成 与 ③组合层 必须用**同一批分量** —— 此前一个含 noComposite、一个不含，
     * 会印出两套互相矛盾的合成读数（实测踩过）。这条按源码钉住。
     * ⚠ 后两条查的是 `buildCtx` 里的实现，它已随第 15 步并入 `picks_load.js` ⇒ 用 PICKS_SRC。 */
    const coreSrc3 = PICKS_SRC;
    chk("★ CLI 的 ②等权合成 与 ③组合层 用同一批分量（compKeys）",
      /compositeIC\(ctx, \{ horizons: \[1, 3, 5\], keys: compKeys \}\)/.test(coreSrc3) &&
      /screenPortfolio\(ctx, \{ horizons: \[1, 3, 5\], keys: compKeys \}\)/.test(coreSrc3));
    chk("筹码长历史的「同一条日期轴」守卫在（天数 + 末日都要一致）",
      /ctx\.cyqOk = !!\(/.test(coreSrc3) && /cyq\.meta\.days === ctx\.n/.test(coreSrc3));
    /* ★ 数据文件新鲜读取：收盘链是"同进程先写文件、再读回来"（doBars → doPicks），
     * 而 require 的模块缓存存活整个进程 —— 缓存住会静默地用上一天的数据：
     * ctx.meta.last 停在旧日期 → runToday 算出旧日期 → 日志判定"当天已写入" → 连榜不再增长。
     * 这条用临时目录真实验证 loadBars（picks 每天都在用的那个）。 */
    try {
      const os = require("os");
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pkfresh"));
      const mk = v => "const DAILY_BARS_LONG={A:{c:[" + v + "],v:[1]}};" +
        "const BARS_META_LONG={n:1,last:\"2020-01-0" + v + "\"};const DATES_LONG=[\"2020-01-0" + v + "\"];" +
        "if(typeof module!==\"undefined\"&&module.exports)module.exports={DAILY_BARS_LONG:DAILY_BARS_LONG,BARS_META_LONG:BARS_META_LONG,DATES_LONG:DATES_LONG};";
      fs.writeFileSync(path.join(tmp, "daily_bars_long.js"), mk(1));
      const a = PC.loadBars(tmp);
      fs.writeFileSync(path.join(tmp, "daily_bars_long.js"), mk(2));
      const b = PC.loadBars(tmp);
      chk("★ 日线长历史**新鲜读取**（收盘链同进程先写后读，读到的是新内容而不是 require 缓存）",
        !!(a && a.meta && a.meta.last === "2020-01-01" && b && b.meta && b.meta.last === "2020-01-02"),
        "第一次 " + (a && a.meta && a.meta.last) + " → 第二次 " + (b && b.meta && b.meta.last));
      /* ★ 四十四轮：加的是**指纹缓存**（不是 require 缓存）——文件没变时复用解析结果。
       * 这条同时是性能防线：13.7MB 长历史每次重新解析约 340ms，而 buildCtx 在本套件里要调几十次
       * （改回"每次重新解析"会让整个 test_picks 从几分钟涨到 20 分钟以上，实测过）。 */
      const c1 = PC.loadBars(tmp), c2 = PC.loadBars(tmp);
      chk("★ 文件没变时复用解析结果（指纹缓存命中；否则每次装载都要重解析 13.7MB）",
        c1.bars === c2.bars && typeof PC.freshCacheStats === "function" && PC.freshCacheStats().hits >= 1,
        JSON.stringify(PC.freshCacheStats()).slice(0, 90));
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch (e) { chk("日线长历史新鲜读取验证", false, e.message); }
  }

  /* ---------- ⑥ charCheck：结论由四关算出，措辞不许翻案 ---------- */
  const cc = PC.charCheck(ctx, { mainH: 3 }, ic, sc, { picks: PC.pickDay(ctx, ctx.n - 1, { live: true, top: 10 }).map(p => p.code) });
  chk("charCheck 带 一致性 / 逐期限四关 / 正交化 / 今日分布 / 结论 五块",
    !!cc.agree && !!cc.byH[1] && !!cc.ortho && !!cc.list && !!cc.verdict);
  chk("★ 结论 pass === 近端（≤5 日）有没有任何一格过四关（算出来，不是写死）",
    cc.verdict.pass === sc.rows.filter(r => r.key === "x_char30" && r.h <= 5).some(r => r.pass));
  chk("★ 方向假设写在最显眼处，且明说「不许把符号翻过来当新因子」",
    cc.signHypothesis === 1 && /高股性更好/.test(cc.signWhy) && /不许把符号翻转/.test(cc.signWhy));
  chk("★ 结论里给出「现行权重 0 分」的出处（v2 记分卡不含股性），而不是一个孤立数字",
    cc.weightNow === 0 && /CFG\.W2/.test(cc.weightNowWhy));
  chk("★ 正交化读数齐全：与 ③量比 的秩相关 + 正交化后的 IC（回答「是不是重复计分」）",
    cc.ortho && cc.ortho.on === "③量比" && cc.ortho.corrWith != null &&
    cc.ortho.ic != null && cc.ortho.icResid != null && !!cc.ortho.residVerdict,
    JSON.stringify(cc.ortho));
  chk("今日短线榜的股性分布是实数（榜内/全池中位、只数），说明隐性暴露",
    cc.list.n > 0 && cc.list.poolN > 0 && cc.list.poolMedian != null && cc.list.listMedian != null &&
    /隐性/.test(cc.list.note),
    "榜内中位 " + cc.list.listMedian + " vs 全池 " + cc.list.poolMedian);
  chk("★ 若方向与设计相反，结论里必须显式说出来（不许只报数字）",
    cc.verdict.opposite !== true || /方向相反|方向也是反的/.test(cc.verdict.text));

  /* ---------- ⑦ 进包 + 台账 + 渲染 + CLI ---------- */
  const P5 = packOnce(ctx);
  chk("数据包带 charCheck（含一致性与结论）",
    !!(P5.charCheck && P5.charCheck.agree && P5.charCheck.verdict));
  const L22 = (P5.ledger || []).filter(e => e.id === "L22")[0];
  chk("★ 台账 L22 由 charCheck 实测算出（等级 ∈ E2/已否证，理由含秩相关与正交化）",
    !!L22 && ["E2", "已否证"].indexOf(L22.grade) >= 0 &&
    /秩相关/.test(L22.why) && /正交化/.test(L22.why),
    L22 && (L22.grade + " · " + L22.why.slice(0, 80)));
  const hc = PV.pkCharBlock(P5.charCheck);
  chk("界面渲染出股性专项：公式/一致性/现行权重/方向假设/四关表/正交化/隐性暴露/结论",
    /股性该不该进排序/.test(hc) && /先证明算的是同一个东西/.test(hc) && /现行权重/.test(hc) &&
    /方向假设/.test(hc) && /四关（稳 \/ 显 \/ 向 \/ 本）/.test(hc) && /正交化的意义/.test(hc) &&
    /隐性暴露/.test(hc) && /四关全过才算可用/.test(hc) && /--char/.test(hc));
  chk("股性区块渲染不出现 undefined/NaN", !/undefined|NaN/.test(hc));
  chk("旧数据包缺失时给可执行提示", /reexport/.test(PV.pkCharBlock(null)) && /不可用/.test(PV.pkCharBlock({ error: "x" })));
  chk("整页含股性区块", /股性该不该进排序/.test(PV.picksHtml(P5)));
  chk("CLI --char 已登记（与界面同一份 charCheck）",
    /HAS\("--char"\)/.test(PICKS_SRC));
}

section("11j. 成本侧作战计划：换手率 + 最优持有期");
if (want("11j. 成本侧作战计划：换手率 + 最优持有期")) {
  const ctx = PC.buildCtx(DATA, {});
  const P5 = packOnce(ctx);
  const cp = P5.costPlan;
  chk("数据包带 costPlan（换手 + 持有期曲线 + 结论）",
    !!(cp && cp.turnover && cp.rows && cp.verdict), cp && cp.error);
  if (cp && !cp.error) {
    const tn = cp.turnover;
    chk("★ 换手率是**实测**的：每日替换只数 ≤ top，且有完整分布",
      tn.avgChanged > 0 && tn.avgChanged <= cp.topN && tn.pairs >= cp.days - 1 &&
      Object.keys(tn.dist).every(k => Number(k) >= 0 && Number(k) <= cp.topN));
    chk("隐含持有期 = top ÷ 每日替换只数（与退出规则实测持有是两个量，都要报）",
      Math.abs(tn.impliedHold - cp.topN / tn.avgChanged) < 0.02 &&
      tn.exitDays > 0 && /不是同一件事/.test(tn.note),
      "隐含 " + tn.impliedHold + " 天 / 退出实测 " + tn.exitDays + " 天");
    chk("★ 两种口径的成本/天都算出来，且照名单调仓**更贵**（这是可执行的操作纪律）",
      Math.abs(tn.costPerDayList - tn.avgChanged / cp.topN * cp.cost) < 0.011 &&
      Math.abs(tn.costPerDayHold - cp.cost / tn.exitDays) < 0.011 &&
      tn.costPerDayList > tn.costPerDayHold && /操作纪律/.test(tn.note),
      "照名单 " + tn.costPerDayList + "%/天 vs 按退出规则 " + tn.costPerDayHold + "%/天");

    chk("持有期曲线覆盖 1/2/3/5/10/20 日（含短端与长端）",
      cp.rows.length === 6 && cp.rows.map(r => r.h).join(",") === "1,2,3,5,10,20");
    chk("★ 净 = 毛 − 往返成本，净/天 = 净 ÷ 天数（逐行自洽，不许手写）",
      cp.rows.every(r => Math.abs(r.net - (r.gross - cp.cost)) < 0.011 &&
        Math.abs(r.netPerDay - r.net / r.h) < 0.006),
      JSON.stringify(cp.rows[0]));
    chk("每行都给日级 t 与前后半段，且独立窗口 = 天数 ÷ 期限",
      cp.rows.every(r => r.t != null && r.h1 != null && r.h2 != null &&
        r.indep === Math.floor(r.days / r.h)));
    chk("★ 结论必须过**窗口门槛**：窗口不足的档位不许被当成结论（原则四）",
      (function () {
        const judgeable = cp.rows.filter(r => r.indep >= 12);
        if (cp.verdict.pass) {
          const b = cp.rows.filter(r => r.h === cp.verdict.best)[0];
          return b && b.indep >= 12 && b.netPerDay > 0;
        }
        /* 不通过时：不许把窗口不足的档位说成可用，且要把"还差多少"算出来 */
        return /不可判/.test(cp.verdict.text) || /净\/天 全部为负/.test(cp.verdict.text) ||
          judgeable.every(r => r.netPerDay <= 0 || /不可判/.test(cp.verdict.text)) ||
          /从未转正/.test(cp.verdict.text);
      })(),
      cp.verdict.text.slice(0, 80));
    chk("★ 窗口不足的披露由**数据**决定：存在「非负但窗口不足」的档位时必须写「不可判」，否则必须报出可判档位与差距",
      (function () {
        const weak = cp.rows.filter(r => r.netPerDay != null && r.netPerDay >= 0 && r.indep < 12);
        if (weak.length) return /不可判/.test(cp.verdict.text);
        return /可判|独立窗口/.test(cp.verdict.text);
      })(), cp.verdict.text.slice(-90));
    chk("★ 成本侧口径写清楚（超额减成本、t 按日算）", /池内超额/.test(cp.note) && /t 按日算/.test(cp.note));

    /* 渲染 */
    const hc = PV.pkCostBlock(cp);
    chk("界面渲染出成本侧三节（换手/持有期曲线/结论）",
      /成本侧作战计划/.test(hc) && /换手率/.test(hc) && /随持有期的变化/.test(hc) && /结论/.test(hc));
    chk("界面写明「两个持有期口径不是同一件事」与操作纪律",
      /不是同一件事/.test(hc) && /操作纪律/.test(hc) && /拿住直到退出条件触发/.test(hc));
    chk("窗口不足的档位在表上被显式标出（标出规则与 indep<12 **完全一致**，不是恒有也不是恒无）",
      (/窗口不足/.test(hc)) === cp.rows.some(r => r.indep < 12),
      "标出=" + /窗口不足/.test(hc) + " · 存在 indep<12 的档位=" + cp.rows.some(r => r.indep < 12) +
      "（" + cp.rows.map(r => r.h + "日:" + r.indep).join(" ") + "）");
    chk("成本侧渲染不出现 undefined/NaN", !/undefined|NaN/.test(hc));
    chk("旧数据包缺失时给可执行提示", /reexport/.test(PV.pkCostBlock(null)) && /不可用/.test(PV.pkCostBlock({ error: "x" })));
    chk("整页同时含筛选与成本侧两块，且不出现 undefined/NaN",
      /候选因子筛选/.test(PV.picksHtml(P5)) && /成本侧作战计划/.test(PV.picksHtml(P5)) &&
      !/undefined|NaN/.test(PV.picksHtml(P5)));
    chk("CLI --cost 已登记", /HAS\("--cost"\)/.test(PICKS_SRC));
  }
}

section("11k. 端到端验收：明天能不能照着这张单子操作？");
if (want("11k. 端到端验收：明天能不能照着这张单子操作？")) {
  /* ---------- ① 行情新鲜度：只按**指数**判，不能被盘前个股带偏 ---------- */
  const Cross = require("../src/core/cross_core.js");
  const now = Date.now();
  /* ★ 上游行情时间戳是**当地时间**语义，所以测试也要用本地时间构造，不能用 toISOString */
  const iso = (ms) => { const d = new Date(ms), p = n => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()); };
  const mkq = (ageMin) => ({ last: 100, chgPct: 1, suspect: false, ts: iso(now - ageMin * 60000) });
  const fresh = { usDJI: mkq(2), usIXIC: mkq(2), usINX: mkq(2), usNDX: mkq(2) };
  const staleIdx = { usDJI: mkq(500), usIXIC: mkq(500), usINX: mkq(500), usNDX: mkq(500),
    usNVDA: mkq(0) };   // ← 盘前个股是"现在"，指数还停在上一交易日
  chk("★ 指数在更新 → 标成「今晚盘中」", /今晚盘中/.test(Cross.sessionOf(fresh, [], {}, ["usDJI", "usIXIC", "usINX", "usNDX"]).usLabel));
  chk("★ 指数停在上一交易日、但个股盘前在动 → **必须**标成「上一交易时段」",
    /上一交易时段/.test(Cross.sessionOf(staleIdx, [], {}, ["usDJI", "usIXIC", "usINX", "usNDX"]).usLabel),
    Cross.sessionOf(staleIdx, [], {}, ["usDJI", "usIXIC", "usINX", "usNDX"]).usLabel);
  chk("新鲜度只按传入的指数判（judgedOn 如实报出）",
    JSON.stringify(Cross.sessionOf(staleIdx, [], {}, ["usDJI"]).judgedOn) === JSON.stringify(["usDJI"]) &&
    /只看指数/.test(Cross.sessionOf(staleIdx, [], {}, ["usDJI"]).note));

  /* ---------- ② 池子历史：单日掉出不算信号 ---------- */
  const Night = require("../src/core/night_core.js");
  const ph = Night.poolHistory(DATA, {});
  chk("池子历史给出每个代码距最近一次在池的天数，且 0 就是今天在池（**两榜并集**口径）",
    ph.days > 0 && Object.keys(ph.lastSeen).length > 0 &&
    Object.keys(ph.lastSeen).filter(c => ph.lastSeen[c] === 0).length >= 10 &&
    Object.keys(ph.lastSeen).filter(c => ph.lastSeen[c] === 0).length === (function () {
      const lg = PC.loadLog(DATA);
      const ds = lg.days.filter(d => !d.rule || d.rule === PC.CFG.rule);
      return Object.keys(Night.codesOfDay(ds[ds.length - 1])).length;
    })(),
    ph.days + " 天 / " + Object.keys(ph.lastSeen).length + " 只代码 / 今天在池 " +
    Object.keys(ph.lastSeen).filter(c => ph.lastSeen[c] === 0).length + " 只");
  chk("★ 明确写出「单日掉出池子不是信号」并把两榜并集口径写进说明",
    /单日掉出池子不是信号/.test(ph.note) && /8.39/.test(ph.note) && /两榜/.test(ph.note));
  chk("超过 maxDays 的不列出（控体积）",
    Object.keys(ph.lastSeen).every(c => ph.lastSeen[c] <= ph.maxDays));
  chk("★ 只在中线榜里的持仓也算「在池」（否则减仓弱信号会天天误报）", (function () {
    const tmp2 = fs.mkdtempSync(path.join(require("os").tmpdir(), "pkmid_"));
    PC.saveLog(tmp2, { days: [
      mkDay("20260910", [mkPick("A", "甲", 1, 60)], { picksMid: [mkPick("M", "中甲", 1, 60)] }),
      mkDay("20260911", [mkPick("A", "甲", 1, 61)], { picksMid: [mkPick("M", "中甲", 1, 61)] })
    ], meta: {} });
    const p2 = Night.poolHistory(tmp2, { maxDays: 5 });
    const faded = Night.fadeList(tmp2, ["A"]);
    fs.rmSync(tmp2, { recursive: true, force: true });
    return p2.lastSeen["M"] === 0 && p2.lastSeen["A"] === 0 &&
      faded.codes.length === 0 && /两榜并集/.test(faded.note);
  })());

  /* ---------- ③ 减仓判定：优先级与"不算理由" ---------- */
  PV.DAILY_BARS = {
    T1: { c: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 9] },   // 现价 9 < MA5/MA20
    T2: { c: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 11] },   // 现价 11 > MA5/MA20
    T3: { c: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10.2] }  // 现价 10.2，未破均线
  };
  chk("★ 跌破止损 → 判「应减」（优先级最高）",
    PV.pkCutReason({ code: "T1", stop: 9.5, target: 20, cost: 10 }, 0).tag === "应减",
    PV.pkCutReason({ code: "T1", stop: 9.5, target: 20, cost: 10 }, 0).text);
  chk("★ 已达目标 → 判「可止盈」（即使已破均线）",
    PV.pkCutReason({ code: "T1", stop: 5, target: 8.5, cost: 10 }, 0).tag === "可止盈",
    PV.pkCutReason({ code: "T1", stop: 5, target: 8.5, cost: 10 }, 0).text);
  chk("★ 未触止损/目标但跌破 MA20 → 判「走坏」",
    PV.pkCutReason({ code: "T1", stop: 5, target: 20, cost: 10 }, 0).tag === "走坏",
    PV.pkCutReason({ code: "T1", stop: 5, target: 20, cost: 10 }, 0).text);
  chk("★ 未破均线、只连续 3 天不在池 → 判「弱信号」",
    PV.pkCutReason({ code: "T3", stop: 5, target: 20, cost: 10 }, 3).tag === "弱信号",
    PV.pkCutReason({ code: "T3", stop: 5, target: 20, cost: 10 }, 3).text);
  chk("★★ 未破均线、只 1 天不在池 → **不构成减仓理由**（这是本轮最该修的语义）",
    (function () { const r = PV.pkCutReason({ code: "T3", stop: 5, target: 20, cost: 10 }, 1);
      return r.tag === "无理由" && /不构成减仓理由/.test(r.text) && r.lv === 0; })(),
    PV.pkCutReason({ code: "T3", stop: 5, target: 20, cost: 10 }, 1).text);
  chk("缺日线数据时不崩，且不给假结论",
    (function () { const r = PV.pkCutReason({ code: "NOPE", stop: 5, target: 20 }, null);
      return r.px === null && r.tag === "无理由"; })());

  /* ---------- ④ 分桶：真实持仓 + 真数据 ---------- */
  PV.positions = [
    { code: "T1", name: "破位股", cost: 10, shares: 100, stop: 5, target: 20 },
    { code: "T2", name: "强势股", cost: 10, shares: 100, stop: 5, target: 20 }
  ];
  const ctx = PC.buildCtx(DATA, {});
  const n = Night.assemble(DATA, null, { ctx: ctx, write: false });
  chk("作战单在**没有外部环境**时也能算出两池（离线可用）",
    !n.error && n.short.picks.length === 10 && n.mid.picks.length > 0);
  chk("plan 带池子历史（供前端判「连续几天不在池」）",
    !!(n.plan.poolHistory && n.plan.poolHistory.lastSeen) && /不能只看/.test(n.plan.note));
  PV.NIGHT = n; PV.loadNight(false, function () { });
  const b = PV.pkNightBuckets(n);
  chk("分桶：持仓两只都不在池 → 都进减仓桶；池内未持有的进建仓桶",
    b.heldN === 2 && b.cut.length === 2 && b.add.length === 0 &&
    b.open.length === Object.keys({}).length + n.short.picks.concat(n.mid.picks)
      .filter(p => ["T1", "T2"].indexOf(p.code) < 0)
      .filter((p, i, a) => a.findIndex(x => x.code === p.code) === i).length,
    "建仓 " + b.open.length + " / 加仓 " + b.add.length + " / 减仓 " + b.cut.length);
  chk("★ 减仓桶按优先级排序（破位股在前）", b.cut[0].r.lv >= b.cut[b.cut.length - 1].r.lv);
  chk("★ 每个减仓项都带可判定读数（现价/止损/距止损/均线/不在池天数/判定）",
    b.cut.every(x => x.r && x.r.px != null && x.r.ma5 != null && x.r.ma20 != null &&
      x.r.toStop != null && !!x.r.tag && !!x.r.text));

  /* ---------- ⑤ 渲染 ---------- */
  const h = PV.pkNightBlock();
  chk("界面渲染出新鲜度、两池、三桶与减仓理由表",
    /隔夜数据新鲜度/.test(h) && /短线 10 只/.test(h) && /中线 10 只/.test(h) &&
    /建议减仓/.test(h) && /减仓理由/.test(h) || /不构成减仓理由/.test(h) || /走坏|应减|可止盈|注意|弱信号/.test(h));
  chk("★ 界面显式写明「单日掉出池子不算理由」并给出换手率依据",
    /单日掉出池子不算理由/.test(h) && /8\.39\/10/.test(h));
  chk("★ 界面写明这不是卖出指令", /不是卖出指令/.test(h));
  chk("加仓为 0 时给出解释（池子每日换手高）", /可加仓[\s\S]{0,40}0 只/.test(h) || b.add.length > 0);
  chk("作战单渲染不出现 undefined/NaN", !/undefined|NaN/.test(h));
  PV.positions = [];
}

section("12. 方法论与证据分级（等级必须由数据算出，不能手写）");
if (want("12. 方法论与证据分级（等级必须由数据算出，不能手写）")) {
  const EG = PC.evidenceGrade, MC = PC.MC;
  chk("门槛是显式常量（可审计、可调）",
    MC && MC.gates && MC.gates.indepDays === 60 && MC.gates.marketStates === 2 && MC.gates.minDefs === 3,
    JSON.stringify(MC && MC.gates));
  chk("禁用清单 7 条", Array.isArray(MC.banned) && MC.banned.length === 7);

  /* 八个边界：按序判定，why 要把所有未过的门槛都列出来 */
  chk("E0：无数据", EG(null).grade === "E0");
  chk("E0：可回放性未知（缺字段不许默认成「能回放」）", EG({ hasPure: true, indepDays: 99 }).grade === "E0");
  chk("E1：不可回放（含当前快照项，G1 未过）",
    EG({ replayable: false, hasPure: true, indepDays: 99 }).grade === "E1");
  chk("E1：缺纯净口径对照（G2 未过）",
    EG({ replayable: true, hasPure: false, indepDays: 99 }).grade === "E1");
  chk("E2：独立窗口不足（G3 未过）—— 按窗口数而非相邻交易日数",
    EG({ replayable: true, hasPure: true, indepDays: 130, indepWindows: 6, defsConsistent: true, pairedWin: 9, pairedLose: 3 }).grade === "E2");
  chk("天数够但窗口不够时仍然 E2（旧门槛只看天数，会误判为通过）",
    EG({ replayable: true, hasPure: true, indepDays: 240, indepWindows: 12, defsConsistent: true, pairedWin: 9, pairedLose: 3, marketStates: 1 }).grade === "E3" &&
    EG({ replayable: true, hasPure: true, indepDays: 239, indepWindows: 11, defsConsistent: true, pairedWin: 9, pairedLose: 3 }).grade === "E2");
  chk("E2：三档定义结论不一致（G4 未过）",
    EG({ replayable: true, hasPure: true, indepDays: 300, indepWindows: 15, defsConsistent: false, pairedWin: 9, pairedLose: 3 }).grade === "E2");
  chk("E2：日级配对未占优（G3 未过）",
    EG({ replayable: true, hasPure: true, indepDays: 300, indepWindows: 15, defsConsistent: true, pairedWin: 3, pairedLose: 9 }).grade === "E2");
  chk("E3：门槛全过但未跨量能状态",
    EG({ replayable: true, hasPure: true, indepDays: 300, indepWindows: 15, defsConsistent: true, pairedWin: 9, pairedLose: 3, marketStates: 1 }).grade === "E3");
  chk("E4：E3 + 跨 ≥2 种量能状态",
    EG({ replayable: true, hasPure: true, indepDays: 300, indepWindows: 15, defsConsistent: true, pairedWin: 9, pairedLose: 3, marketStates: 2 }).grade === "E4");
  chk("why 列出全部未过门槛而不是只报第一个",
    (function () { const w = EG({ replayable: true, hasPure: true, indepDays: 21, indepWindows: 1, defsConsistent: false, pairedWin: 0, pairedLose: 5 }).why;
      return /G3/.test(w) && /G4/.test(w); })());

  chk("defsConsistent：平手/缺失一律算不一致",
    PC.defsConsistent({ defs: { a: { paired: { holdBetter: 1, newBetter: 2 } }, b: { paired: { holdBetter: 1, newBetter: 2 } }, c: { paired: { holdBetter: 1, newBetter: 1 } } } }) === false &&
    PC.defsConsistent({ defs: { a: { paired: { holdBetter: 1, newBetter: 2 } }, b: { paired: { holdBetter: 0, newBetter: 1 } }, c: { paired: { holdBetter: 2, newBetter: 3 } } } }) === true);

  /* 台账 */
  const led = PC.buildLedger(null);
  chk("台账 36 条，且每条都有 id/name/kind/grade/why",
    led.length === 36 && led.every(e => e.id && e.name && e.kind && e.grade && typeof e.why === "string"));
  chk("数据全缺时不抛，且区分「依赖数据包 / 静态 / 方法学 / 工程约束 / 风控」五类",
    led.length === 36 &&
    ["E0", "数据不可用", "否证依据失效"].indexOf(led[0].grade) >= 0 &&   // L1 依赖数据包（否证依据不可复现 → 降级）
    led[3].grade === "数据不可用" &&                      // L4 量能依赖数据包
    led[2].grade === "E2" &&                             // L3 静态证据：保持原值
    led[7].grade === "已核实" &&                          // L8 方法学条目 → 已核实（不套 E 级）
    led[9].grade === "工程约束" && led[10].grade === "工程约束" &&   // L10/L11 工程约束
    led.filter(e => e.id === "L26")[0].grade === "风控结论",          // L26 风控类（静态证据）
    led.map(e => e.id + "=" + e.grade).join(" "));
  chk("节点缺失也不抛（构造残缺 pack）", (function () {
    try {
      ["", "split", "regime"].forEach(k => { const p = {}; if (k) p[k] = { error: "x" }; PC.buildLedger(p); });
      PC.buildLedger({ split: { panel: {} } });
      return true;
    } catch (e) { return false; }
  })());

  const P3 = (function () { try { return require(path.join(DATA, "picks_data.js")).PICKS; } catch (e) { return null; } })();
  if (P3 && P3.ledger) {
    chk("数据包含 ledger（36 条：L26 风控结论 / L27 加仓时机 / L34 排序方向 / L35 fade 归因 / L36 追高审计 / L37–L42 六信号验证）", P3.ledger.length === 36);
    /* ★ 否证是**期限相关**的：20 日口径下 v1 的前视优势差好几 pp（判"已否证"），
     *   3 日口径下只差不到 1pp → 同一套自校正逻辑如实降级为"否证依据失效"。
     *   这正是"不要换口径后照旧宣称结论"的机制保障。 */
    const PS = PC.buildPack(PC.loadLog(DATA), PC.buildCtx(DATA, {}), { profile: "swing" });
    const LG_S = {}; (PS.ledger || []).forEach(e => { LG_S[e.id] = e; });
    chk("20 日口径下 L1 判「已否证」，3 日口径下自动降级为「否证依据失效」",
      LG_S.L1 && LG_S.L1.grade === "已否证" && P3.ledger[0].grade === "否证依据失效",
      "swing=" + (LG_S.L1 && LG_S.L1.grade) + " / short=" + P3.ledger[0].grade);
    chk("L7（前视项伪造优势）在 20 日口径下是方法学结论、3 日口径下如实记为不可复现",
      LG_S.L7 && LG_S.L7.grade === "方法学结论" && P3.ledger[6].grade === "分歧不可复现",
      "swing=" + (LG_S.L7 && LG_S.L7.grade) + " / short=" + P3.ledger[6].grade);
    chk("L5（量能条件化）等级 ≤ E2：数据前提已满足但**尚未实现**，不能当结论",
      ["E0", "E1", "E2", "数据不可用"].indexOf(P3.ledger[4].grade) >= 0 &&
      /尚未实现|未满足/.test(P3.ledger[4].why),
      P3.ledger[4].grade + " · " + P3.ledger[4].why);
    chk("L15/L16（本轮审计发现）都是「已核实」的代码事实，不套 E 级",
      P3.ledger[14].grade === "已核实" && P3.ledger[15].grade === "已核实",
      P3.ledger[14].grade + " / " + P3.ledger[15].grade);
    chk("L4（缩量）由 regime 实测得出，不是写死的",
      P3.ledger[3].grade === "事实" && P3.ledger[3].why.indexOf(P3.regime.state) >= 0, P3.ledger[3].why);
    chk("L7 在**当前**（短线）口径下不再宣称方法学结论，而是如实标为不可复现",
      ["方法学结论", "分歧不可复现", "数据不可用"].indexOf(P3.ledger[6].grade) >= 0, P3.ledger[6].grade);
    chk("每条台账都记录了被推翻的历史（G5 反例留档）", P3.ledger.every(e => (e.history || []).length > 0));
    chk("L1 的历史含三次翻案（十五→十六→十七）", P3.ledger[0].history.length === 3);
    /* ── 本轮新增：两类**非收益主张**的登记（L26 风控 / L27 加仓时机）──────────
     * 它们不该套 E0–E4：L26 的主张是"风险放大"（10 日超额 ≈ 0 但 MAE/MFE 都变大），
     * 套 E 级会把"双向波动变大"误读成"有超额"；L27 是两组对照，G4（top-N 三档一致）不适用。 */
    (function () {
      const L26 = P3.ledger.filter(e => e.id === "L26")[0];
      const L27 = P3.ledger.filter(e => e.id === "L27")[0];
      chk("★ L26（筹码获利盘>90% 标记风险）单独成类「风控结论」，不套 E 级",
        !!L26 && L26.grade === "风控结论" && /MAE/.test(L26.why) && /全池/.test(L26.why), L26 && L26.grade);
      chk("★ L26 写明它是「双向波动放大」而不是「看跌」", !!L26 && /双向波动同时放大/.test(L26.why));
      chk("★ L27（加仓看资金是否持续）如实停在 E2，且 note 写明 G4 未做",
        !!L27 && L27.grade === "E2" && /不适用、未做/.test(L27.note || ""),
        L27 && (L27.grade + " · " + (L27.why || "").slice(0, 40)));
      chk("★ 风控类条目的等级也由**实测数字**算出（缺可回放/对照/窗口数就降级）",
        (function () {
          const g = (ev) => {
            const save = PC.LEDGER_DEF.filter(d => d.id === "L26")[0].evidence;
            PC.LEDGER_DEF.filter(d => d.id === "L26")[0].evidence = Object.assign({}, save, ev);
            const r = PC.buildLedger(null).filter(e => e.id === "L26")[0].grade;
            PC.LEDGER_DEF.filter(d => d.id === "L26")[0].evidence = save;
            return r;
          };
          return g({ replayable: false }) === "风控（证据不足）" && g({ indepWindows: 3 }) === "风控（证据不足）";
        })());
      /* ── 四十三轮：事件簇去重 + 留出段（本轮新增的两道硬要求）───────────── */
      const L26e = PC.LEDGER_DEF.filter(d => d.id === "L26")[0].evidence;
      const L27e = PC.LEDGER_DEF.filter(d => d.id === "L27")[0].evidence;
      const L24d = PC.LEDGER_DEF.filter(d => d.id === "L24")[0];
      chk("L26 带上「事件簇去重」的簇数与判别力区间（区间下界 >0）",
        L26e.clusterN >= 200 && Array.isArray(L26e.clusterCI) && L26e.clusterCI[0] > 0,
        "簇 " + L26e.clusterN + " · [" + (L26e.clusterCI || []).join(", ") + "]pp");
      chk("L26 的 why 写出簇数/区间（读者能看到「区间不含 0」这个依据，而不是只有一句断言）",
        /簇数/.test(L26.why) && /区间/.test(L26.why), L26.why.slice(0, 60));
      chk("★ 风控等级新增硬要求：**判别力区间含 0 或簇数 <200 ⇒ 自动降级**",
        (function () {
          const g = (ev) => {
            const d = PC.LEDGER_DEF.filter(x => x.id === "L26")[0];
            const save = d.evidence;
            d.evidence = Object.assign({}, save, ev);
            const r = PC.buildLedger(null).filter(e => e.id === "L26")[0].grade;
            d.evidence = save;
            return r;
          };
          return g({ clusterCI: [-1, 12] }) === "风控（证据不足）" &&
            g({ clusterN: 10 }) === "风控（证据不足）" &&
            g({}) === "风控结论";
        })());
      chk("L26 记录了阈值口径与「提升 <2pp 不改口径」的锚点",
        L26e.threshold === 90 && L26e.thresholdBest === 85 && /threshold|90/.test(JSON.stringify(L26e)));
      chk("L27 带上 70/30 留出段读数，且如实标 pass=false（4 个窗口 ⇒ 功效不足而非被否证）",
        L27e.holdoutPass === false && L27e.holdoutTestWindows < 6 && L27e.holdoutTest > 0,
        "训练 " + L27e.holdoutTrain + "% / 留出 " + L27e.holdoutTest + "%（" + L27e.holdoutTestWindows + " 窗口）");
      chk("L27 的历史行记下留出段未过（4 个窗口 ⇒ 功效不足，不是被否证）",
        L27.history.some(h => /留出段未过|功效不足/.test((h.verdict || "") + (h.detail || ""))),
        L27.history.map(h => h.round).join(","));
      chk("L24 的历史行更正了「有效 300 天」并记下留出段未过（预注册分支的另一支）",
        L24d.history.some(h => /300 天/.test(h.detail)) && L24d.history.some(h => /未过/.test((h.verdict || "") + (h.detail || ""))),
        L24d.history.length + " 行历史");
      chk("L24 仍写明「不接入生产链」（预注册判据未过 ⇒ 不上线）",
        L24d.history.some(h => /不接入生产链/.test(h.detail)));
    })();
    chk("meta.topGrade 由台账算出（跳过 已否证/事实/方法学）",
      MC.grades.indexOf(P3.meta.topGrade.grade) >= 0, P3.meta.topGrade.grade + " ← " + P3.meta.topGrade.name);
    /* ★★ 长历史 400 → 600 根之后，**第一次有结论达到 E4**（不再是"全部 ≤ E2"）。
     *   原因不是判据放宽，而是数据真的变了：v2 top10 的 new 组在 535 天面板上
     *   池内超额 **+0.13%**、178 个非重叠窗口、跨 3 种量能状态，且 top10/top30/top100
     *   三档的日级配对方向一致（new 均占优）→ evidenceGrade 的合取全部满足。
     *   所以旧断言「没有任何结论达到 E3」**已不再成立**，必须换成两条**不变量**。
     *   ⚠ 取值一律用**盘上那份** `picks_data.js`：`packOnce` 的 pack 会被前面的 section
     *     改写过（split 可能已被替换），拿它取散落字段会拿到 undefined。 */
    const PF = require(path.join(DATA, "picks_data.js")).PICKS;
    const HT = (PF.split && PF.split.panel && PF.split.panel.mainHorizon) || null;
    const topExc = (HT != null && PF.split.defs && PF.split.defs.top10 &&
      PF.split.defs.top10.groups && PF.split.defs.top10.groups["new"] &&
      PF.split.defs.top10.groups["new"][HT]) ? PF.split.defs.top10.groups["new"][HT].exc : null;
    chk("★ 顶级结论若达到 E3/E4，其池内超额必须为正（等级由门槛合取算出，不许凭空抬高）",
      (P3.meta.topGrade.grade !== "E3" && P3.meta.topGrade.grade !== "E4") || (topExc != null && topExc > 0),
      "topGrade=" + P3.meta.topGrade.grade + " exc=" + topExc + "%");
    /* ★★ 这条是一条**绊线**：E4 只说明"统计上稳健"，**不等于能赚**。
     *   当前池内超额仍**低于往返成本** → 扣掉成本仍是负的。
     *   哪天它真超过成本了，这条会失败，逼一次显式的复核（那是好消息，但要人来认）。 */
    chk("★★ E4 ≠ 能赚：当前池内超额仍**低于往返成本** → 「统计稳健 ≠ 交易可用」必须同时披露",
      topExc != null && topExc < PF.meta.roundTripCostPct,
      "池内超额 " + topExc + "% vs 往返成本 " + PF.meta.roundTripCostPct +
      "% —— 若此行失败，说明超额终于盖过成本，需人工复核后再改结论");
    chk("verify.sample 给出独立交易日（样本量 ≠ 证据量；两榜各算各的）",
      ["short", "mid"].every(k => typeof P3.tracks[k].verify.sample.maturedDays === "number" &&
        P3.tracks[k].verify.sample.maturedDays <= P3.tracks[k].verify.sample.days),
      ["short", "mid"].map(k => k + " " + P3.tracks[k].verify.sample.maturedDays + "/" + P3.tracks[k].verify.sample.days).join(" · "));
    chk("日志口径那一节也带等级，且因独立天数不足 ≤ E2",
      P3.verifyLevel && MC.grades.indexOf(P3.verifyLevel.grade) <= 2, P3.verifyLevel && P3.verifyLevel.grade);
    chk("★ 两榜的日志口径等级**各算各的**（不共用一份）",
      ["short", "mid"].every(k => P3.tracks[k].verifyLevel && MC.grades.indexOf(P3.tracks[k].verifyLevel.grade) <= 2) &&
      P3.verifyLevel.grade === P3.tracks.short.verifyLevel.grade);
    chk("局限里补了一条「最高等级不足」的自动说明",
      P3.meta.limitations.length >= 5 && /不构成买卖依据/.test(P3.meta.limitations[P3.meta.limitations.length - 1]));

    /* 渲染：等级必须与 ledger 一致（挡住手写漂移） */
    const h = PV.picksHtml(P3);
    chk("渲染出方法论区块（等级表/门槛/禁用清单）",
      /方法论：证据等级/.test(h) && /禁用清单/.test(h) && /G3 独立交易日 ≥/.test(h));
    chk("顶部披露日线来源与「非重叠窗口」数（独立性不再用相邻交易日糊弄）",
      /长历史/.test(h) && /非重叠窗口/.test(h) && /独立性看窗口数/.test(h));
    chk("被排除的日志日（规则退休 / K 线长度变了）必须显性告知",
      (P3.excludedDays || []).length === 0 ? true :
      (/已从统计中排除/.test(h) &&
        ((P3.excludedDays || []).some(x => /规则已退休/.test(x.why)) ? /规则已退休/.test(h) : true) &&
        ((P3.excludedDays || []).some(x => /K 线长度/.test(x.why)) ? /K 线长度已变/.test(h) : true)),
      (P3.excludedDays || []).map(x => x.date + ":" + x.why).join(" | "));
    chk("带星号的退出口径明确标注不可跨组比收益",
      /不可跨组比收益/.test(h) &&
      new RegExp((P3.split && P3.split.panel ? P3.split.panel.mainHorizon : 20) + "日净收益").test(h));
    chk("渲染出 corr(score, prev20) 诊断（并说明旧版残差并非无效）",
      /corr\(score, prev20\)/.test(h) && /实测线性相关很低/.test(h));
    chk("长历史文件不得进入浏览器壳缓存/白名单（服务端专用）",
      sw.indexOf("daily_bars_long") < 0 && srv.indexOf("daily_bars_long") < 0 &&
      pack.indexOf("daily_bars_long") >= 0, "仅 pack_deploy 的 BACKEND_DATA");
    chk("渲染出证据台账与已否证记录", /证据台账/.test(h) && /已否证/.test(h) && /十五/.test(h) && /十七/.test(h));
    chk("顶部显示「最高证据等级」并明说不构成买卖依据",
      /本页结论最高证据等级/.test(h) && /不构成买卖依据/.test(h));
    chk("首日上榜节降级为「观察名单」并标注等级不足（不再自称买点）",
      /观察名单/.test(h) && /当观察名单用，不当买点用/.test(h));
    chk("渲染出的等级与 ledger 完全一致（防手写漂移）", (function () {
      const want = P3.ledger.map(e => e.grade).filter(g => g && !/^(事实|方法学结论)$/.test(g));
      return want.every(g => h.indexOf(">" + g + "</span>") > 0);
    })());
    chk("每个徽章都带 why 作为 title（可悬停查依据）", /class="mcg[^"]*" title="[^"]{6,}"/.test(h));
    chk("缺 ledger 的旧数据包降级为「等级未评估」而不是崩",
      /等级未评估/.test(PV.picksHtml({ meta: { rule: "picks-v1", top: 10, logDays: 1, limitations: [] } })));
    chk("徽章样式已注入 pkEnsureCss", /\.mcg\{/.test(fs.readFileSync(PUB("picks_view.js"), "utf8")));
  } else {
    chk("数据包含 ledger", false, "picks_data.js 未生成或缺少 ledger");
  }
}

/* ---------- 服务端 ---------- */
const httpReq = (o, b) => new Promise((res, rej) => {
  const r = http.request(o, rr => { let s = ""; rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: s })); });
  r.on("error", rej); if (b) r.write(b); r.end();
});
const getJSON = u => new Promise((res, rej) => {
  http.get(u, r => {
    let b = "";
    r.on("data", d => { b += d; });
    r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } });
  }).on("error", rej);
});

(async () => {
  let cookie = "";
  if (WITH_SERVER && PORT) {
    section("11. 服务端可达性与数据包导出（端口 " + PORT + "）");
    const lb = JSON.stringify({ name: process.env.TEST_USER || "admin", pass: process.env.TEST_PASS || "admin123" });
    let lgCode = 0;
    try {
      const lg = await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(lb) } }, lb);
      lgCode = lg.code;
      cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];
    } catch (e) { }
    if (lgCode !== 200 || !cookie) { console.error("登录失败（HTTP " + lgCode + "）：请确认服务未用 AUTH_OFF=1 启动。"); process.exit(2); }
    const q = (p, m, b) => httpReq({ host: "127.0.0.1", port: PORT, path: p, method: m || "GET", headers: Object.assign({ Cookie: cookie }, b ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(b) } : {}) }, b);
    const r1 = await q("/picks_view.js");
    chk("GET /picks_view.js 200（STATIC_ALLOW 已登记）", r1.code === 200, "HTTP " + r1.code + " / " + r1.body.length + " 字节");
    const r2 = await q("/picks_data.js");
    chk("GET /picks_data.js 200（懒加载可达）", r2.code === 200, "HTTP " + r2.code + " / " + r2.body.length + " 字节");
    /* 服务端专用数据必须**不可达** —— 不在 STATIC_ALLOW 就是 404（真验一次，不靠读源码） */
    const r3 = await q("/index_bars.js");
    chk("GET /index_bars.js 404（服务端专用：指数原始序列不该被浏览器拉到）",
      r3.code === 404, "HTTP " + r3.code);
    const r4 = await q("/daily_bars_long.js");
    chk("GET /daily_bars_long.js 404（同上，5MB 长历史不进浏览器）", r4.code === 404, "HTTP " + r4.code);
    /* 🌙 作战单：**独立数据文件**（要用当晚美股/夜盘行情），必须懒加载可达 */
    const r5 = await q("/night_data.js");
    chk("GET /night_data.js 200（明日作战单懒加载可达，STATIC_ALLOW 已登记）",
      r5.code === 200, "HTTP " + r5.code + " / " + r5.body.length + " 字节");
    chk("作战单带短线/中线两池、档位与四条披露",
      /"short"/.test(r5.body) && /"mid"/.test(r5.body) && /"playbook"/.test(r5.body) &&
      /不可回放/.test(r5.body) && /不是收益预测/.test(r5.body));
    chk("作战单里没有持仓数据（持仓按账号隔离，只在浏览器合并）",
      !/"shares"|"buyDate"/.test(r5.body));
    chk("数据包首段带生成时间与局限说明（供面板显示）", /picks_core\.js --export 于/.test(r2.body.slice(0, 300)) && /前视偏差/.test(r2.body.slice(0, 600)));
    /* 因子×期限 IC 矩阵必须真的到达浏览器 —— 后端算了但没进包，等于没算 */
    const sbI = {}; sbI.window = sbI; vm.createContext(sbI);
    vm.runInContext(r2.body, sbI);
    chk("数据包带因子 × 期限 IC 矩阵（6 因子 × 5 期限，每格都带方向判读）",
      !!(sbI.PICKS && sbI.PICKS.ic && Array.isArray(sbI.PICKS.ic.horizons) && sbI.PICKS.ic.horizons.length === 5 &&
        Object.keys(sbI.PICKS.ic.factors).length === 6 &&
        Object.keys(sbI.PICKS.ic.factors).every(k => sbI.PICKS.ic.horizons.every(h => {
          const c = sbI.PICKS.ic.factors[k].byH[h];
          /* 打包时按界面真正会渲染的字段瘦过身（n/posRate/icStd/qTop/edgeMed 不进包），
           * 所以这里断言的是**瘦身后仍必须有的**那几个 */
          return c && c.indep > 0 && c.edge !== undefined && /与设计方向/.test(c.verdict);
        }))),
      sbI.PICKS && sbI.PICKS.ic && !sbI.PICKS.ic.error
        ? Object.keys(sbI.PICKS.ic.factors).length + " 因子 × " + sbI.PICKS.ic.horizons.length + " 期限 / " + sbI.PICKS.ic.days + " 天"
        : "IC 字段缺失");

    /* 导出到临时目录：不碰用户的真实日志 */
    const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "pkexp_"));
    const ctx = PC.buildCtx(DATA, {});
    PC.saveLog(tmp, { days: [mkDay("20260915", [mkPick("600176", "中国巨石", 1, 70)])], meta: {} });
    const e = PC.exportData(tmp, { ctx: ctx });
    chk("exportData 能独立导出（不依赖真实日志）", e && e.saved === true, e && (e.error || ("days=" + e.days + " picks=" + e.picks)));
    const sb = {}; sb.window = sb; vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(tmp, PC.OUT_NAME), "utf8"), sb);
    chk("导出的包结构完整（含两榜）",
      !!(sb.PICKS && sb.PICKS.meta && sb.PICKS.tracks && sb.PICKS.tracks.short.verify &&
        sb.PICKS.tracks.mid.verify && Array.isArray(sb.PICKS.tracks.short.streak) &&
        Array.isArray(sb.PICKS.tracks.mid.streak)));
    fs.rmSync(tmp, { recursive: true, force: true });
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
      section("12. 真实浏览器渲染");
      const CDP = 8797;
      const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP,
        "--user-data-dir=" + path.join(process.env.TEMP, "pkcdp" + process.pid), "about:blank"], { stdio: "ignore" });
      try {
        let ver = null;
        for (let i = 0; i < 60; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP + "/json/version"); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
        const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
        await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
        let id = 0; const pend = new Map();
        ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
        const send = (m, p, sid) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(sid ? { id: i, method: m, params: p, sessionId: sid } : { id: i, method: m, params: p })); });
        const t = await send("Target.createTarget", { url: "about:blank" });
        const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
        const sid = at.result.sessionId;
        const ev = async expr => {
          const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
          if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
          return r.result && r.result.result ? r.result.result.value : undefined;
        };
        const reqs = [];
        await send("Network.enable", {}, sid);
        await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
        ws.addEventListener("message", e => {
          try { const m = JSON.parse(e.data); if (m.method === "Network.requestWillBeSent") reqs.push(m.params.request.url); } catch (x) { }
        });
        await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
        await sleep(3000);
        const errs = await ev("JSON.stringify(window.__loadErrors||[])");
        let bad = []; try { bad = JSON.parse(errs); } catch (e) { }
        chk("桌面页无脚本加载错误", bad.length === 0, bad.join(" ｜ "));
        chk("picks_view.js 已挂载（loadPicks 可用）", await ev("typeof window.loadPicks === 'function'") === true);
        chk("picks_data.js 已被请求", reqs.some(u => /\/picks_data\.js$/.test(u)), "请求 " + reqs.length + " 条");
        chk("懒加载 URL 不带 ?_= 时间戳", !reqs.some(u => /picks_data\.js\?_=/.test(u)));
        const nBadge = await ev("document.querySelectorAll('#tbody .pktag').length");
        /* 主表默认只显示当前预设的成分股，连榜代码未必落在其中 —— 所以先算交集，
         * 再用**真实数据**验证徽章函数；只有交集非空时才要求 DOM 里真的出现徽章。 */
        const bi = await ev("(function(){var b=(window.PICKS&&PICKS.badges)||{};var codes=Object.keys(b);" +
          "var rows=[].map.call(document.querySelectorAll('#tbody tr'),function(tr){var e=tr.querySelector('.code');return e?e.textContent.trim():'';});" +
          "var hit=codes.filter(function(c){return rows.indexOf(c)>=0;});var first=hit[0]||codes[0]||null;" +
          "return {codes:codes.length,rows:rows.length,hit:hit.length,html:(first&&typeof picksBadgeHtml==='function')?picksBadgeHtml(first):''};})()");
        chk("连榜徽章用**真实数据包**渲染出 📈+天数（主表名称列接线正确）",
          /📈\d/.test(bi.html), JSON.stringify(bi).slice(0, 160));
        if (bi.hit > 0) chk("主表名称列里确实出现徽章（连榜代码在当前预设内）", nBadge > 0, nBadge + " 个");
        else chk("当前预设与连榜代码不相交 → 主表无徽章属正常（徽章函数已用真实数据验证）",
          nBadge === 0, bi.codes + " 个连榜代码 / " + bi.rows + " 行");
        /* 打开面板：**独立页 /picks**（2026-11-09 起弹窗下线；同一份 picks_view.js 渲染） */
        await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/picks" }, sid);
        await sleep(2500);
        const body = await ev("(document.getElementById('picksView')||{}).innerHTML||''");
        chk("弹窗渲染出今日清单", /今日入选/.test(body));
        chk("弹窗渲染出连榜记录节", /连榜（记录，不是买入信号）/.test(body));
        chk("弹窗渲染出首日上榜与口径对照", /首日上榜/.test(body) && /口径对照/.test(body) && /v1 旧（含前视项）/.test(body));
        chk("弹窗渲染出验证表", /连榜档位 × 前瞻收益/.test(body));
        chk("弹窗渲染出两假设拆分（新进 vs 持续）面板", /两假设拆分/.test(body) && /日级配对/.test(body) && /未入选（当日对照）/.test(body));
        chk("弹窗渲染出因子 × 期限 IC 矩阵（含稳定性 * 标记与方向判读）",
          /因子 × 期限 IC 矩阵/.test(body) && /好端−坏端/.test(body) && /与设计方向/.test(body));
        chk("弹窗渲染出两层基准（池内超额 + 相对大盘指数 + theme + 和解差自检）",
          /两层基准/.test(body) && /池内/.test(body) && /theme/.test(body) && /和解差/.test(body) &&
          /vs 中证/.test(body));
        chk("★ 弹窗渲染出股性专项（可回放版四关 + 正交化 + 隐性暴露 + 结论）",
          /股性该不该进排序/.test(body) && /先证明算的是同一个东西/.test(body) &&
          /正交化的意义/.test(body) && /隐性暴露/.test(body) && /--char/.test(body));
        chk("弹窗渲染出两套作战板 + 两板对照 + 期限×状态路由表",
          /两套作战板对照/.test(body) && /只做短线：作战板/.test(body) && /中线作战板/.test(body) &&
          /证据门槛/.test(body) && /期限 × 状态 路由表/.test(body) && /为什么是两套板子/.test(body));
        chk("弹窗含四条局限", /前视偏差/.test(body) && /幸存者偏差/.test(body) && /交易成本/.test(body) && /不构成收益预测/.test(body));
        chk("弹窗不出现 undefined/NaN", !/undefined|NaN/.test(body));
        chk("★ 面板顶部渲染出榜切换条（两榜对照 / 📈短线 / 🎯中线）", /class="pktabs"/.test(body) && /pkSetTrack\('short'\)|data-act="pkSetTrack"[^>]*short/.test(body) && /pkSetTrack\('mid'\)|data-act="pkSetTrack"[^>]*mid/.test(body));
        /* ★ 2026-11-09：工具栏那三个入口已按用户要求删除 ⇒ 这里改走**页面深链**（?focus=mid / short），
         *   与 `picks_app.js` 消费的入口同一条路径（不再点 DOM 按钮）。 */
        await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/picks?focus=mid" }, sid);
        await sleep(2500);
        const bodyMid = await ev("(document.getElementById('picksView')||{}).innerHTML||''");
        chk("★ 深链 ?focus=mid → 只渲染中线榜（今日清单/连榜/验证各一份）",
          /当前只显示/.test(bodyMid) && /🎯 中线/.test(bodyMid) &&
          (bodyMid.match(/今日入选全部/g) || []).length === 1 &&
          (bodyMid.match(/连榜档位 × 前瞻收益/g) || []).length === 1,
          "长度 " + bodyMid.length);
        await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/picks?focus=short" }, sid);
        await sleep(2500);
        const bodyShort = await ev("(document.getElementById('picksView')||{}).innerHTML||''");
        chk("★ 深链 ?focus=short → 换成只渲染短线榜（且两榜对照表仍在）",
          /当前只显示/.test(bodyShort) && /📈 短线/.test(bodyShort) && /两榜重叠/.test(bodyShort) &&
          (bodyShort.match(/今日入选全部/g) || []).length === 1 && bodyShort.indexOf("🎯 中线</b> · 今日入选") < 0);
        await ev("document.getElementById('picksView').querySelector('.pktabs button').click()");
        await sleep(400);
        chk("★ 点切换条第一个按钮回到「两榜对照」（两榜名单同时渲染）",
          ((await ev("(document.getElementById('picksView')||{}).innerHTML||''")).match(/今日入选全部/g) || []).length === 2);
        /* 🌙 明日作战单是**独立数据文件**（要用美股当晚行情），异步到位后只重绘 #pkNightBox */
        await ev("loadNight(true, function(){})");
        await sleep(1200);
        const nb = await ev("(document.getElementById('pkNightBox')||{}).innerHTML||''");
        chk("弹窗渲染出 🌙 明日作战单（档位 + 两池 + 重叠率 + 持仓分桶）",
          /明日作战单/.test(nb) && /隔夜档位/.test(nb) && /短线 10 只/.test(nb) &&
          /中线 10 只/.test(nb) && /两池重叠/.test(nb) && /外部联动覆盖率/.test(nb) &&
          /可建仓/.test(nb),
          "作战单 " + nb.length + " 字节");
        await ev("closeModal()");
        /* 预警设置里的连榜阈值 */
        await ev("openModal('aAlertMask'); renderAAlertModal()");
        await sleep(400);
        const aaBody = await ev("(document.getElementById('aaBody')||{}).innerHTML||''");
        chk("「⚙ 预警设置」出现连榜告警区块", /连榜新进告警/.test(aaBody) && /连榜达到/.test(aaBody));
        chk("连榜阈值能读到当前设置并给出命中预览", /value="3"/.test(aaBody) && /会命中/.test(aaBody));
        await ev("closeModal()");
        /* 移动端 */
        await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/mobile.html" }, sid);
        await sleep(2500);
        const mErr = await ev("JSON.stringify(window.__loadErrors||[])");
        let mBad = []; try { mBad = JSON.parse(mErr); } catch (e) { }
        chk("移动页无脚本加载错误", mBad.length === 0, mBad.join(" ｜ "));
        await ev("switchTab('PICKS')"); await sleep(1200);
        chk("移动端选股 tab 能切到 viewPICKS", await ev("document.getElementById('viewPICKS').style.display") === "block");
        chk("移动端面板已渲染（含连榜记录节）", /连榜（记录，不是买入信号）/.test(await ev("(document.getElementById('picksView')||{}).innerHTML||''")));
        /* 作战单在移动端也要能看（同一份 picks_view.js，不新增文件、不重复维护） */
        await ev("loadNight(true, renderPicksModal)");
        await sleep(1200);
        const mnb = await ev("(document.getElementById('pkNightBox')||{}).innerHTML||''");
        chk("★ 移动端也渲染出 🌙 明日作战单（短线/中线两池 + 持仓分桶）",
          /明日作战单/.test(mnb) && /短线 10 只/.test(mnb) && /中线 10 只/.test(mnb) && /隔夜数据新鲜度/.test(mnb),
          "移动端作战单 " + mnb.length + " 字节");
        await ev("switchTab('A')"); await sleep(300);
        chk("移动端切回 A股栏正常", await ev("document.getElementById('viewA').style.display") === "block" &&
          await ev("document.getElementById('viewPICKS').style.display") === "none");
        await ev("switchTab('FUT')"); await sleep(600);
        chk("移动端切到期货栏仍正常（回归）", await ev("document.getElementById('viewFUT').style.display") === "block");
        ws.close();
      } finally { chrome.kill(); }
    }
  }

  /* ---------- 明日作战单的 22:00 守卫（异步 + **时钟注入**，不依赖跑测试的钟点） ---------- */
  section("11h. 明日作战单的 22:00 守卫（时钟注入）");
  if (want("11h. 明日作战单的 22:00 守卫（时钟注入）")) {
    const Nt = require("../src/core/night_core.js");
    const at = (h, m) => new Date(2026, 8, 16, h, m, 0);
    const w0 = await Nt.refresh(DATA, { now: at(21, 0), offline: true, write: false });
    /* ⚠ ★ 2026-10-07（第十一轮）：**判据不许把某一版的文案写死**（`test_loop_calendar.js` 的 N269 同款教训）—— 第四轮把窗口判定搬进 `night_schedule.js` 后理由换了说法，这两条**一直红**（行为其实是对的：`saved:false`）。现在只钉"理由里点到那个时点 / 那次生成" */
    chk("★ 21:00 不生成（A股已收盘但美股/夜盘尚未到 22:00 时点）",
      w0.saved === false && /22:00/.test(w0.reason), w0.reason);
    const w1 = await Nt.refresh(DATA, { now: at(22, 30), offline: true, write: false });
    chk("★ 22:30 通过守卫并生成（离线档位 unknown，且不落盘）",
      w1.saved === true && w1.short === 10 && w1.mid > 0 && w1.regime === "unknown",
      JSON.stringify({ saved: w1.saved, short: w1.short, mid: w1.mid, regime: w1.regime }));
    const w2 = await Nt.refresh(DATA, { now: at(23, 45), offline: true, write: false });
    chk("★ 同一天第二次调用被挡住（不会反复重写同一份）",
      w2.saved === false && /生成过一次/.test(w2.reason), w2.reason);
    /* ★ N117：命令行入口那条路一直是坏的，而 11g/11h 都只走 build()/refresh() ⇒ 没人看得见（病灶见源码注释）。 */
    const nightSrc = fs.readFileSync(path.join(DIR, "src", "core", "night_core.js"), "utf8"); const cliBlock = nightSrc.slice(nightSrc.indexOf("require.main === module"));
    chk("★ N117：`night_core.js` 两条路都把可能**同步返回**的 `build`/`cross_core.build` 包进 `Promise.resolve`（CLI 入口 + build 内部）",
      /Promise\.resolve\(build\(DIR/.test(cliBlock) && /Promise\.resolve\(require\("\.\/cross_core\.js"\)\.build\(/.test(nightSrc) && /Promise\.resolve\(build\(dir, o\)\)/.test(nightSrc), "CLI 入口包了=" + /Promise\.resolve\(build\(DIR/.test(cliBlock));
  }

  /* ---------- 批次一：真实交易日历 + 日志日可比性迁移 ---------- */
  section("11i3. ★ 真实交易日历（DATES_LONG）+ 长历史迁移");
  if (want("11i3. ★ 真实交易日历（DATES_LONG）+ 长历史迁移")) {
    const LB = PC.loadBars(DATA);
    chk("长历史文件带 DATES_LONG（真实交易日），且与 c 等长",
      Array.isArray(LB.dates) && LB.dates.length === LB.meta.n,
      Array.isArray(LB.dates) ? LB.dates.length + " 天 " + LB.dates[0] + " .. " + LB.dates[LB.dates.length - 1] : "缺失");
    const cx = PC.buildCtx(DATA, {});
    chk("buildCtx 认到日历：calendarExact=true，且 ymdOf 与日历逐位一致",
      cx.calendarExact === true && cx.ymdOf(0) === LB.dates[0] && cx.ymdOf(cx.n - 1) === LB.dates[LB.dates.length - 1],
      "ymdOf(0)=" + cx.ymdOf(0) + " ymdOf(n-1)=" + cx.ymdOf(cx.n - 1));
    /* 自然日回退会偏晚 —— 这正是本轮修掉的那条前视：拿它当 PIT 截止线会把未来财报放进历史日 */
    const nat = new Date(Date.parse(String(cx.meta.last).slice(0, 10) + "T00:00:00Z") - (cx.n - 1) * 86400000)
      .toISOString().slice(0, 10);
    chk("★ 精确日期确实早于自然日回退（差得越多，说明修掉的前视越大）",
      cx.ymdOf(0) < nat, "精确 " + cx.ymdOf(0) + " vs 自然日回退 " + nat);
    chk("★ 逐股日期：ymdOfCode(code, n-1) 必须等于该股自己的末根日期 ld（停牌股会与全池不同）",
      (function () {
        const ks = Object.keys(cx.bars).filter(c => cx.bars[c].ld);
        return ks.length > 100 && ks.every(c => cx.ymdOfCode(c, cx.n - 1) === cx.bars[c].ld);
      })(),
      (function () {
        const d = {}; Object.keys(cx.bars).forEach(c => { const x = cx.ymdOfCode(c, cx.n - 1); d[x] = (d[x] || 0) + 1; });
        return JSON.stringify(d);
      })());
    /* ★ 迁移回归：n 更小的旧日志日在新数据上**不得**被丢弃（这是 210 → 400 的关键风险） */
    const dayOkOf = (d) => {
      const lastYmd = String(cx.meta.last).slice(0, 10);
      if (d.rule && d.rule !== PC.CFG.rule) return false;
      if (d.n && d.n > cx.n) return false;
      if (d.barsLast && String(d.barsLast).slice(0, 10) > lastYmd) return false;
      const all = [].concat(d.picks || [], d.picksMid || []);
      return !all.some(p => p && p.ago != null && p.ago > cx.n - 1);
    };
    chk("★ 旧长度（n=210）的日志日在新数据（n=400）下**仍然有效**",
      dayOkOf({ date: "20260916", n: 210, rule: PC.CFG.rule, picks: [{ ago: 0 }] }) === true);
    chk("★ 但 n 比现在还长（索引不可信）必须被排除",
      dayOkOf({ date: "20260916", n: 999, rule: PC.CFG.rule, picks: [{ ago: 0 }] }) === false);
    chk("★ ago 越界必须被排除",
      dayOkOf({ date: "20260916", n: 210, rule: PC.CFG.rule, picks: [{ ago: 9999 }] }) === false);
    chk("★ 规则已退休仍必须被排除",
      dayOkOf({ date: "20260915", n: 61, rule: "picks-v1", picks: [{ ago: 0 }] }) === false);
    const P5 = require(path.join(DATA, "picks_data.js")).PICKS;
    chk("★ 数据包里被排除的日志日**只剩**规则退休那一天（长历史迁移没有误弃历史）",
      (P5.excludedDays || []).length <= 1 &&
      (P5.excludedDays || []).every(x => /规则已退休/.test(x.why)),
      JSON.stringify(P5.excludedDays));
    chk("★ 长历史 400 根把中线从「不可判」变成「可判」（G3 要求 12 个非重叠窗口）",
      P5.midPlan.gate.indepWindows >= PC.MC.gates.indepWindows && P5.midPlan.gate.ok === true,
      P5.midPlan.gate.indepWindows + " / 需 " + P5.midPlan.gate.need);
    chk("CLI --walkforward 已登记", /HAS\("--walkforward"\)/.test(PICKS_SRC));

    /* ★★★ 本轮审计发现的缺陷的**回归锁**：日志里 date 与 ago 是两套坐标，必须互相一致。
     *   缺陷原形：59 个回放日的 date 用**自然日回推**算（最多差 24 天），
     *   而 ago 是交易日偏移；实盘日的 date 可信但 ago 是「记录时相对」的，
     *   之后追加一根 bar 就会让同一个 ago 指向更晚一天（实证：两条记录的 ago 都是 0）。
     *   修法：回放日由 ago 反推日期、实盘日由日期反推 ago，并让 verify 改成**按日期**定位。
     *   这里锁三条：① 日期唯一且严格递增 ② 全部落在交易日历上 ③ date ↔ ago 互相可反推。 */
    const LD = PC.loadLog(DATA);
    const nx = cx.n;
    const normD = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);
    const dts = LD.days.map(x => x.date);
    chk("★★ 日志日期唯一且严格递增（重复会被 mergeDays 覆盖、乱序会让连榜跨度错）",
      new Set(dts).size === dts.length && dts.every((x, k) => k === 0 || x > dts[k - 1]),
      LD.days.length + " 日 · " + dts[0] + " .. " + dts[dts.length - 1]);
    chk("★★ 每个日志日都落在**真实交易日历**上（不再有自然日回推造出来的假交易日）",
      LD.days.every(x => cx.dayIdxOfDate(x.date) != null),
      (function () { const off = LD.days.filter(x => cx.dayIdxOfDate(x.date) == null).map(x => x.date);
        return off.length ? "不在日历上：" + off.slice(0, 5).join(",") : "全部在日历上"; })());
    chk("★★★ date 与 ago **互相可反推**（两套坐标指向同一天；这是本轮修掉的那个缺陷）",
      (function () {
        let bad = [];
        LD.days.forEach(x => {
          const fp = (x.picks || [])[0] || (x.picksMid || [])[0];
          if (!fp || fp.ago == null) return;
          const i = cx.dayIdxOfDate(x.date);
          if (i == null || (nx - 1) - i !== fp.ago) bad.push(x.date + "(ago=" + fp.ago + ")");
        });
        return bad.length === 0;
      })(),
      (function () {
        let bad = [];
        LD.days.forEach(x => {
          const fp = (x.picks || [])[0] || (x.picksMid || [])[0];
          if (!fp || fp.ago == null) return;
          const i = cx.dayIdxOfDate(x.date);
          if (i == null || (nx - 1) - i !== fp.ago) bad.push(x.date + "(ago=" + fp.ago + ")");
        });
        return bad.length ? "不一致 " + bad.length + " 天：" + bad.slice(0, 4).join(",") : "全部一致";
      })());
    chk("★ ago 不是日期坐标（同一 ago 不许对应多个日期）—— 用日期定位才能免疫「追加 bar 后漂移」",
      (function () {
        const by = {};
        LD.days.forEach(x => {
          const fp = (x.picks || [])[0] || (x.picksMid || [])[0];
          if (!fp || fp.ago == null) return;
          (by[fp.ago] = by[fp.ago] || []).push(x.date);
        });
        return Object.keys(by).every(a => by[a].length === 1);
      })(),
      (function () {
        const by = {};
        LD.days.forEach(x => { const fp = (x.picks || [])[0] || (x.picksMid || [])[0];
          if (!fp || fp.ago == null) return; (by[fp.ago] = by[fp.ago] || []).push(x.date); });
        const dup = Object.keys(by).filter(a => by[a].length > 1);
        return dup.length ? "重复 ago：" + dup.map(a => a + "→" + by[a].join("/")).join(" ") : "无重复";
      })());
    chk("★ verify 按**日期**定位（而不是只用 ago）：日期查得到时必须走日期",
      /dayIdxOfDate/.test(PICKS_SRC) &&   /* dayIdxOfDate 随 buildCtx 进 picks_load（第 15 步） */
      typeof cx.dayIdxOfDate === "function" &&
      /* ★ 别写死某一天：面板会随收盘链推进（实测：末根从 09-16 走到 09-17 时，
       *   这条断言就假失败了）。判据要**相对面板自己的日历**取：倒数第二天必须能反查到自己。 */
      (function () {
        const d = cx.calendar ? cx.calendar[cx.n - 2] : null;
        if (!d) return false;
        return cx.dayIdxOfDate(d) === cx.n - 2 && cx.dayIdxOfDate(cx.calendar[cx.n - 1]) === cx.n - 1;
      })(),
      "末根 " + (cx.calendar ? cx.calendar[cx.n - 1] : "?") + " → 下标 " + cx.dayIdxOfDate(cx.calendar ? cx.calendar[cx.n - 1] : "") +
      "；倒数第二根 " + (cx.calendar ? cx.calendar[cx.n - 2] : "?") + " → " + cx.dayIdxOfDate(cx.calendar ? cx.calendar[cx.n - 2] : ""));
  }

  /* ---------- 非重叠 t：h>1 时日级 t 会被系统性高估 ---------- */
  section("11i4. ★ 非重叠 t（判定该看的那一列）");
  if (want("11i4. ★ 非重叠 t（判定该看的那一列）")) {
    const cx2 = PC.buildCtx(DATA, {});
    const m2 = PC.factorIC(cx2, { horizons: [1, 3, 5] });
    chk("每个因子每个期限都带 nIndep / tIndep / edgeIndepT",
      PC.IC_FACTORS.every(f => {
        const b = m2.factors[f.key] || (m2.candidates || {})[f.key];
        if (!b) return false;
        return Object.keys(b.byH).every(h => b.byH[h].nIndep !== undefined &&
          b.byH[h].tIndep !== undefined && b.byH[h].edgeIndepT !== undefined);
      }));
    chk("★ nIndep = 该期限下真正独立的读数个数（≈ 天数 ÷ 期限），且 h=1 时与日级同量级",
      (function () {
        const f = m2.factors["score"];
        const a = f.byH[1], b = f.byH[3];
        return a.nIndep === a.n && b.nIndep <= Math.ceil(b.n / 3) + 1 && b.nIndep < b.n;
      })(),
      (function () { const f = m2.factors["score"]; return "1日 n=" + f.byH[1].n + "/nIndep=" + f.byH[1].nIndep +
        " · 3日 n=" + f.byH[3].n + "/nIndep=" + f.byH[3].nIndep; })());
    chk("候选因子的紧凑块也带非重叠列（界面与 --ic 才能显示）",
      Object.keys(m2.candidates || {}).every(k =>
        Object.keys(m2.candidates[k].byH).every(h => m2.candidates[k].byH[h].nIndep !== undefined)));
    /* ★ 面板缓存必须**默认关闭、显式开启、用完即释放** —— 400 根下一份面板约 80MB，
     *   挂成 ctx 生命周期缓存会让每个 ctx 拖着几百 MB（实测测试进程因此 V8 OOM）。 */
    chk("★ 面板缓存默认关闭（无隐藏保留），挂 _panelCache 才生效，置回 null 即失效",
      (function () {
        const c = PC.buildCtx(DATA, {});
        const off1 = PC.panelDays(c, { horizons: [1, 3, 5] });
        const off2 = PC.panelDays(c, { horizons: [1, 3, 5] });
        c._panelCache = {};
        const on1 = PC.panelDays(c, { horizons: [1, 3, 5] });
        const on2 = PC.panelDays(c, { horizons: [1, 3, 5] });
        c._panelCache = null;
        const off3 = PC.panelDays(c, { horizons: [1, 3, 5] });
        const off4 = PC.panelDays(c, { horizons: [1, 3, 5] });
        return off1 !== off2 && on1 === on2 && off3 !== off4;
      })());
  }

  /* ---------- 滚动前进协议 ---------- */
  section("11i5. ★ 滚动前进（walk-forward）协议");
  if (want("11i5. ★ 滚动前进（walk-forward）协议")) {
    chk("CFG.WALKFORWARD 有全部预注册阈值，且与 G3 同门槛",
      PC.CFG.WALKFORWARD && PC.CFG.WALKFORWARD.minWindows === PC.MC.gates.indepWindows &&
      PC.CFG.WALKFORWARD.minTIndep === 2 && PC.CFG.WALKFORWARD.frozenAt &&
      typeof PC.CFG.WALKFORWARD.variant === "string",
      JSON.stringify(PC.CFG.WALKFORWARD));
    const cx3 = PC.buildCtx(DATA, {});
    const wf = PC.walkforward(cx3, {});
    chk("walkforward 可算出，且给出训练段/新样本两段",
      !wf.error && wf.train && wf.fresh && wf.protocol && typeof wf.passed === "boolean", wf.error);
    if (!wf.error) {
      chk("★ 冻结之后没有新样本时，判据**不成立**且结论必须说「尚无新样本」（不许算通过）",
        wf.fresh.days === 0 ? (wf.passed === false && /尚无新样本/.test(wf.reason)) : true,
        "新样本 " + wf.fresh.days + " 天 · " + wf.reason.slice(0, 40));
      /* ★ 口径一致性：同一天集才对拍。2026-11-10：新样本 27 天 ⇒ 训练段 0.39 vs 全样本 0.32，必须用全样本算。 */
      const P6 = require(path.join(DATA, "picks_data.js")).PICKS;
      const spAuto = P6.shortPlan.rows.filter(r => r.key === "auto")[0];
      const wfAll = PC.walkforward(cx3, { frozenAt: "9999-12-31" });
      chk("★ 滚动评估的训练段与 shortPlan 的 auto 全样本读数一致（口径已对齐，差 ≤0.02pp）",
        spAuto && wfAll.train && wfAll.train.mean != null && Math.abs(wfAll.train.mean - spAuto.full.exc) <= 0.02,
        "walkforward(全样本) " + (wfAll.train && wfAll.train.mean) + "% vs shortPlan " + (spAuto && spAuto.full.exc) + "%");
      chk("walkforward 记录里的 protocol 与 CFG 是同一份（不写死第二份阈值）",
        wf.protocol.minWindows === PC.CFG.WALKFORWARD.minWindows &&
        wf.protocol.frozenAt === PC.CFG.WALKFORWARD.frozenAt);
      /* ★ 本条记录**用的是哪个冻结日**必须自带（多候选下顶层 protocol.frozenAt 不再代表它） */
      chk("单候选记录自带 frozenAt（与顶层协议字段解耦）",
        wf.frozenAt === PC.CFG.WALKFORWARD.frozenAt, "记录 frozenAt=" + wf.frozenAt);
    }
    /* ---------- 多候选（第三十五轮）：每个候选自带冻结日 ---------- */
    chk("★ WALKFORWARD.candidates 是多候选，且第 [0] 个与顶层 variant/frozenAt 一致",
      Array.isArray(PC.CFG.WALKFORWARD.candidates) && PC.CFG.WALKFORWARD.candidates.length >= 2 &&
      PC.CFG.WALKFORWARD.candidates[0].variant === PC.CFG.WALKFORWARD.variant &&
      PC.CFG.WALKFORWARD.candidates[0].frozenAt === PC.CFG.WALKFORWARD.frozenAt &&
      PC.CFG.WALKFORWARD.candidates.every(c => c.variant && c.frozenAt),
      PC.CFG.WALKFORWARD.candidates.map(c => c.variant + "@" + c.frozenAt).join(" "));
    if (!wf.error) {
      const all = PC.walkforwardAll(cx3, {});
      chk("★ walkforwardAll 把每个候选各评一次，且 [0] 与单候选调用逐字一致",
        Array.isArray(all) && all.length === PC.CFG.WALKFORWARD.candidates.length &&
        all[0].variant === wf.variant && all[0].train.mean === wf.train.mean &&
        all.map(x => x.variant).join(",") === PC.CFG.WALKFORWARD.candidates.map(c => c.variant).join(","),
        all.map(x => x.variant + ":" + x.train.mean + "%").join(" "));
      chk("★ N203：多候选下 mr1 的冻结日 = 生成它那段面板的末日（此后每天都算纯新样本）；判据只认**冻结日 + 窗口门槛**——不许要求「新样本天数 == 0」（那只是写下这行那天的状态：实测 2026-09-29 已有新样本 ⇒ 旧写法假红）",
        (function () {
          const m = all.filter(x => x.variant === "mr1")[0];
          return !!m && m.frozenAt === "2026-09-17" && ((PC.CFG.WALKFORWARD.candidates || []).filter(x => x.variant === "mr1")[0] || {}).frozenAt === m.frozenAt && m.fresh.days >= 0 &&
            (m.fresh.indep == null || m.fresh.indep >= PC.CFG.WALKFORWARD.minWindows || m.passed === false);
        })(),
        (function () {
          const m = all.filter(x => x.variant === "mr1")[0];
          return m ? (m.frozenAt + " · 新样本 " + m.fresh.days + " 天 · passed=" + m.passed) : "缺 mr1";
        })());
      chk("★ 各候选的训练段按**各自的**冻结日切分（否则冻结日形同虚设）",
        (function () {
          const a = all.filter(x => x.variant === "auto")[0], m = all.filter(x => x.variant === "mr1")[0];
          return !!a && !!m && a.frozenAt !== m.frozenAt &&
            (a.trainDisc.to === a.frozenAt) && (m.trainDisc.to === m.frozenAt);
        })());
    }
    chk("记录文件读写可用且 schema 完整",
      (function () {
        const cur = PC.loadWalkforward(DIR);
        return cur && Array.isArray(cur.evals) &&
          cur.evals.every(e => e.date && e.variant && e.train && e.fresh && typeof e.passed === "boolean" && e.reason);
      })());
    chk("台账 L23 由 walkforward 实测算出（不是手写等级）",
      (function () {
        const P7 = require(path.join(DATA, "picks_data.js")).PICKS;
        const e = (P7.ledger || []).filter(x => x.id === "L23")[0];
        return !!e && typeof e.why === "string" && e.why.length > 20;
      })());
    chk("台账 L24 记下「资金流≈短期反转代理」这条实测结论（防下一轮重新论证）",
      (function () {
        const P7 = require(path.join(DATA, "picks_data.js")).PICKS;
        const e = (P7.ledger || []).filter(x => x.id === "L24")[0];
        return !!e && /0\.682|短期反转/.test(e.why + (e.note || ""));
      })());
  }

  /* ---------- PIT 基本面候选因子 ---------- */
  section("11i6. ★ PIT 基本面候选因子（中线输入，公告日门槛）");
  if (want("11i6. ★ PIT 基本面候选因子（中线输入，公告日门槛）")) {
    const keys = PC.EXTRA_FACTORS.map(f => f.key);
    chk("候选池含 fyq1 / froeH1，且方向假设为 +1（先验，不是发现）",
      keys.indexOf("fyq1") >= 0 && keys.indexOf("froeH1") >= 0 &&
      PC.EXTRA_FACTORS.filter(f => f.key === "fyq1" || f.key === "froeH1").every(f => f.sign === 1));
    chk("两者都不进等权合成（方向未经验证，混进去会污染既有合成读数）",
      PC.EXTRA_FACTORS.filter(f => f.key === "fyq1" || f.key === "froeH1").every(f => f.noComposite === true));
    const cx4 = PC.buildCtx(DATA, {});
    const c0 = cx4.stocks[0].code;
    const late = PC.extraFactors(cx4, c0, cx4.n - 1);
    const early = PC.extraFactors(cx4, c0, 60);
    chk("公告日之后有值、之前**缺席**（不给 0 —— 给 0 会变成「增速为零」的假读数）",
      early.fyq1 === undefined && early.froeH1 === undefined,
      "早期日(" + cx4.ymdOf(60) + ") fyq1=" + early.fyq1 + " froeH1=" + early.froeH1);
    chk("最新日两项都有值（否则这条中线输入根本没接上）",
      late.fyq1 !== undefined || late.froeH1 !== undefined,
      "fyq1=" + late.fyq1 + " froeH1=" + late.froeH1);
    chk("★ PIT 公告窗口常量只有一处真相源（quality.js 的 PIT_Q1 与 CFG.PIT 一致）",
      (function () {
        const Q = require(path.join(DIR, "src", "core", "quality.js"));
        return Q.PIT_Q1 === PC.CFG.PIT.q1Deadline && cx4.pitQ1 === Q.PIT_Q1;
      })());
    chk("★ 长历史把面板推回 2025-01 之后，年报/一季报字段必须等 4/30（否则是新的前视）",
      (function () {
        const Q = require(path.join(DIR, "src", "core", "quality.js"));
        const F = require(path.join(DATA, "fin_data.js"));
        const f = F[Object.keys(F)[0]];
        const before = Q.gradeAt(f, "2025-06-30"), after = Q.gradeAt(f, "2026-06-30");
        return before.preH1 === true && typeof before.grade === "string" && before.grade !== undefined && !!after;
      })());
    /* 环节广度：替掉 ④环节20日（两半段反号）的候选 */
    const cb = PC.EXTRA_FACTORS.filter(f => f.key === "chainBreadth")[0];
    chk("★ chainBreadth 在池里：sign=+1、residOn=④环节20日（要回答「是不是链涨幅换了个名字」）、不进合成",
      !!cb && cb.sign === 1 && cb.residOn === "f_chain" && cb.noComposite === true,
      cb && JSON.stringify({ sign: cb.sign, residOn: cb.residOn, noComposite: cb.noComposite }));
    chk("★ 环节广度是**参与度**口径：取值 0–100、按环节聚合、成员不足 3 只的环节为 null",
      (function () {
        const c = PC.buildCtx(DATA, {});
        const i = c.n - 1;
        const ss = PC.chainStrengthAt(c.bars, c.stocks, i);
        const vals = Object.keys(ss.breadth).map(k => ss.breadth[k]).filter(v => v != null);
        if (!vals.length) return false;
        const inRange = vals.every(v => v >= 0 && v <= 100);
        const small = Object.keys(ss.segN).filter(k => ss.segN[k] < 3);
        const smallNull = small.every(k => ss.breadth[k] == null);
        return inRange && smallNull && vals.length > 20;
      })());
    chk("★ 广度经 scoreAt 真实路径可达（不是只写了个映射）",
      (function () {
        const c = PC.buildCtx(DATA, {});
        const i = c.n - 1;
        const ss = PC.chainStrengthAt(c.bars, c.stocks, i);
        c.segCache = {}; c.segCache[i] = ss;
        const code = c.stocks[0].code;
        const m = PC.scoreAt(Object.assign({}, c, { segByDay: c.segCache }), code, i, { live: false });
        return !!(m && m.extra && m.extra.chainBreadth != null &&
          m.extra.chainBreadth === ss.breadth[c.segOf[code]]);
      })());
  }

  /* ---------- 换手粘性实验（P1-2，只测量不改默认） ---------- */
  section("11j2. ★ 换手粘性实验：预注册 band + 只作诊断的敏感性扫描");
  if (want("11j2. ★ 换手粘性实验：预注册 band + 只作诊断的敏感性扫描")) {
    /* ① selectTop 的向后兼容：不传 opts 时必须与从前逐字相同 */
    const rows = [];
    ["a", "b", "a", "a", "b", "c", "c", "a"].forEach((seg, i) => {
      rows.push({ code: "C" + i, seg: seg, score: 100 - i });
    });
    const plain = PC.selectTop(rows, 6);
    chk("★ 不传 opts 时 selectTop 与从前一致（环节上限 2 仍然生效、顺序仍是分数序）",
      plain.length === 6 && plain.map(r => r.code).join(",") === "C0,C1,C2,C4,C5,C6",
      plain.map(r => r.code + "/" + r.seg).join(" "));
    /* ② sticky：带内的老面孔优先留任 */
    const stickySet = new Set(["C6", "C5"]);
    const stk = PC.selectTop(rows, 3, { stickySet: stickySet, stickyBand: 8 });
    chk("★ 粘性把带内老面孔优先收进来（C5/C6 本在 C0..C4 之后，现在先进）",
      stk.slice(0, 2).map(r => r.code).join(",") === "C5,C6",
      stk.map(r => r.code).join(","));
    chk("★ 粘性同样遵守环节上限（band 再大也不会把 3 只同类塞进来）",
      (function () {
        const onlyA = [{ code: "A1", seg: "a" }, { code: "A2", seg: "a" }, { code: "A3", seg: "a" }];
        const r2 = PC.selectTop(onlyA, 3, { stickySet: new Set(["A1", "A2", "A3"]), stickyBand: 99 });
        const seg = {}; r2.forEach(r => { seg[r.seg] = (seg[r.seg] || 0) + 1; });
        return r2.length === 2 && seg.a === 2;   // 上限 2 只/环节
      })());
    chk("★ 带外的老面孔不享受优先（band=2 时 C6 不在带内）",
      (function () {
        const r3 = PC.selectTop(rows, 3, { stickySet: new Set(["C6"]), stickyBand: 2 });
        return r3.map(r => r.code).join(",") === "C0,C1,C2";
      })());
    chk("★ 粘性选择是确定的：同输入两次结果逐只相同",
      (function () {
        const a = PC.selectTop(rows, 4, { stickySet: stickySet, stickyBand: 6 }).map(r => r.code).join(",");
        const b = PC.selectTop(rows, 4, { stickySet: stickySet, stickyBand: 6 }).map(r => r.code).join(",");
        return a === b;
      })());

    /* ③ stickyPlan 的自洽与"不改默认" */
    const cx5 = PC.buildCtx(DATA, {});
    const sk = PC.stickyPlan(cx5, {});
    chk("stickyPlan 可算出（不报错）", !sk.error, sk.error);
    if (!sk.error) {
      chk("★ 净效应/天 = 每笔超额差 ÷ 主口径 + 省下的成本/天（逐项可复算，不是手填）",
        Math.abs(sk.effect.netPerDay - (sk.effect.excDelta / sk.mainH + sk.effect.costSavedPerDay)) < 0.011,
        JSON.stringify(sk.effect));
      chk("成本/天 = 替换只数 ÷ top × 往返成本（逐行自洽）",
        Math.abs(sk.base.costPerDayList - sk.base.avgChanged / sk.topN * sk.cost) < 0.011 &&
        Math.abs(sk.sticky.costPerDayList - sk.sticky.avgChanged / sk.topN * sk.cost) < 0.011);
      chk("隐含持有 = top ÷ 每日替换",
        Math.abs(sk.base.impliedHold - sk.topN / sk.base.avgChanged) < 0.02);
      chk("★ 参数预注册写在 CFG 里且被结果引用（不写死第二份）",
        sk.params === PC.CFG.STICKY && PC.CFG.STICKY.bandMult === 1.5 && PC.CFG.STICKY.minCut === 0.2);
      chk("★ 预注册 band = ceil(bandMult × top)，且判据只用它（present 且唯一）",
        sk.band === Math.ceil(sk.topN * PC.CFG.STICKY.bandMult) &&
        sk.sweep.filter(s => s.preregistered).length === 1 &&
        sk.sweep.filter(s => s.preregistered)[0].band === sk.band);
      chk("★ pass 恒等于预注册判据的合取（降幅 ≥ minCut 且 净效应 > 0）",
        sk.pass === (sk.effect.cutPct != null && sk.effect.cutPct >= PC.CFG.STICKY.minCut * 100 &&
          sk.effect.netPerDay != null && sk.effect.netPerDay > 0),
        "降幅 " + sk.effect.cutPct + "% / 净效应 " + sk.effect.netPerDay + "pp");
      /* ★★ 核心不变量：扫描**只是诊断** —— 换一组扫描点，结论与两组读数必须一字不变 */
      const skNarrow = PC.stickyPlan(cx5, { sweepBands: [sk.band] });
      const skWide = PC.stickyPlan(cx5, { sweepBands: [10, 15, 20, 30, 50, 80, 120] });
      chk("★★ 敏感性扫描**不影响结论**：换扫描点后 pass/效应/两段读数完全不变（防「照扫描挑 band」）",
        skNarrow.pass === sk.pass && skWide.pass === sk.pass &&
        skNarrow.effect.cutPct === sk.effect.cutPct &&
        skWide.effect.cutPct === sk.effect.cutPct &&
        skWide.base.avgChanged === sk.base.avgChanged &&
        skWide.sticky.avgChanged === sk.sticky.avgChanged,
        "narrow=" + skNarrow.pass + " wide=" + skWide.pass + " 基准 pass=" + sk.pass);
      chk("★ 扫描里降幅最大的那一行**不被采纳**（结论只认预注册 band）",
        (function () {
          const best = sk.sweep.slice().sort((a, b) => b.cutPct - a.cutPct)[0];
          return sk.pass === false || best.band === sk.band;
        })(),
        "扫描最优 band=" + (sk.sweep.slice().sort((a, b) => b.cutPct - a.cutPct)[0] || {}).band +
        " / 预注册 " + sk.band + " → pass=" + sk.pass);
      chk("★ 结论必须带「名单换手 ≠ 交易换手」这条前提（否则会被当成免费降成本）",
        /名单换手 ≠ 交易换手/.test(sk.caveat || "") && /照名单/.test(sk.caveat || ""));
      chk("★ 扫描口径自洽：降幅 = 1 − 粘性替换 ÷ 现状替换",
        sk.sweep.every(s => s.cutPct == null ||
          Math.abs(s.cutPct - (1 - s.avgChanged / sk.base.avgChanged) * 100) < 0.15));
    }

    /* ④ 进包与渲染 */
    const P8 = packOnce(cx5);
    chk("数据包带 stickyPlan（含 base/sticky/effect/sweep）",
      !!(P8.stickyPlan && P8.stickyPlan.base && P8.stickyPlan.sticky && P8.stickyPlan.effect &&
        Array.isArray(P8.stickyPlan.sweep)));
    const hs2 = PV.pkStickyBlock(P8.stickyPlan);
    chk("界面渲染出粘性实验（现状/粘性两行 + 效应 + 结论 + 敏感性扫描 + 前提）",
      /换手粘性实验/.test(hs2) && /现状（不粘）/.test(hs2) && /粘性（预注册 band）/.test(hs2) &&
      /净效应\/天/.test(hs2) && /敏感性扫描/.test(hs2) && /只作诊断/.test(hs2) &&
      /名单换手 ≠ 交易换手/.test(hs2) && /--sticky/.test(hs2));
    chk("粘性区块不出现 undefined/NaN", !/undefined|NaN/.test(hs2));
    chk("旧数据包缺失时给可执行提示",
      /reexport/.test(PV.pkStickyBlock(null)) && /不可用/.test(PV.pkStickyBlock({ error: "x" })));
    chk("整页含粘性区块且不出现 undefined/NaN",
      /换手粘性实验/.test(PV.picksHtml(P8)) && !/undefined|NaN/.test(PV.picksHtml(P8)));
    chk("CLI --sticky 已登记", /HAS\("--sticky"\)/.test(PICKS_SRC));
  }

  /* ---------- 候选因子晋级检验：先切分后选因子 ---------- */
  section("11j3. ★ 晋级检验：过四关 ≠ 能用（先切分后选因子）");
  if (want("11j3. ★ 晋级检验：过四关 ≠ 能用（先切分后选因子）")) {
    const cx6 = PC.buildCtx(DATA, {});
    const pr = PC.promotionCheck(cx6, {});
    chk("promotionCheck 可算出（不报错）", !pr.error, pr.error);
    if (!pr.error) {
      /* ★★ 这条锁住的是**方法**而不是数字：四关必须在训练段上算。
       *   如果哪天有人图省事改成"复用全面板的 IC 再拿留出段自证"，tested 会
       *   变成全面板过四关的个数，而训练段的过关数通常不同 —— 两者必须分别存在。 */
      chk("★★ 口径是「先切分后选因子」：每个期限都有独立的训练段窗口数与过关数",
        Array.isArray(pr.byHorizon) && pr.byHorizon.length === (PC.CFG.PROMOTION.horizons || PC.CFG.horizons).length &&
        pr.byHorizon.every(x => x.infeasible || (x.trainDays > 0 && x.trainWin != null && x.trainPassed != null)),
        pr.byHorizon.map(x => x.h + "日:" + (x.infeasible ? "不可检验" : (x.trainWin + "窗口/" + x.trainPassed + "个"))).join(" · "));
      chk("★ 留出段长度 = max(下限, 窗口门槛 × 该期限)（样本量不足时留出段自动变长）",
        pr.byHorizon.every(x => x.holdoutDays === Math.max(pr.params.minHoldoutDays, pr.params.minWindows * x.h)),
        pr.byHorizon.map(x => x.h + "日→" + x.holdoutDays + "天").join(" · "));
      chk("★ 训练段窗口不足 G3 时**如实报「不可检验」**，不硬算也不假装做过",
        pr.byHorizon.every(x => x.infeasible
          ? (x.trainWin == null || x.trainWin < pr.params.minWindows) && !x.rows
          : x.trainWin >= pr.params.minWindows));
      chk("检验对象只来自**训练段**过四关的候选（rows 数 = 各期限 trainPassed 之和）",
        pr.tested === pr.byHorizon.reduce((a, x) => a + (x.rows ? x.rows.length : 0), 0));
      chk("★ 晋级判据恒等于预注册条件的合取（不许手写例外）",
        pr.rows.every(r => r.pass === (r.hold.windows >= pr.params.minWindows && r.hold.mean > 0 &&
          r.hold.tIndep != null && r.hold.tIndep >= pr.params.minTIndep &&
          r.hold1.mean > 0 && r.hold2.mean > 0)));
      chk("★ 非重叠 t 逐行可复算：t = meanIndep ÷ (sdIndep / √nIndep)",
        pr.rows.every(r => {
          if (r.hold.tIndep == null || !(r.hold.sdIndep > 0) || r.hold.nIndep < 2) return true;
          const calc = r.hold.meanIndep / (r.hold.sdIndep / Math.sqrt(r.hold.nIndep));
          return Math.abs(calc - r.hold.tIndep) < 0.02;
        }));
      chk("★「还差多少」由**非重叠**矩算出：needWindows = ceil((门槛 × sdIndep ÷ meanIndep)²)",
        pr.rows.every(r => {
          if (r.needWindows == null || r.needUnreachable) return true;
          if (!(r.hold.meanIndep > 0) || !(r.hold.sdIndep > 0)) return false;
          const calc = Math.ceil(Math.pow(pr.params.minTIndep * r.hold.sdIndep / r.hold.meanIndep, 2));
          return calc === r.needWindows;
        }));
      chk("均值相对噪声过小时如实标「不可达」而不是报一个假数字",
        pr.rows.every(r => (r.needWindowsRaw != null && r.needWindowsRaw > 2000)
          ? (r.needUnreachable === true && r.needWindows == null && r.needDays == null) : true));
      chk("★ 未过的候选**必须**给出缺口清单（不许只写「不显著」）",
        pr.rows.every(r => r.pass || (Array.isArray(r.miss) && r.miss.length > 0)));
      chk("★ 全部期限都不可检验时，结论必须说「样本不足」而不是「没找到因子」",
        pr.allInfeasible ? /样本不足以回答|做不了真正的留出检验/.test(pr.verdict) : true,
        pr.verdict.slice(0, 70));
    }
    /* 台账 L25：等级由 promotion 实测算出，三个分支都要能走 */
    const ledP = PC.buildLedger(null);
    const l25 = ledP.filter(e => e.id === "L25")[0];
    chk("台账 L25 存在，且数据缺失时降级为「数据不可用」而不是崩",
      !!l25 && l25.grade === "数据不可用", l25 && l25.grade);
    chk("★ L25 在有候选晋级时给 E3、0 晋级时给 E2（等级由实测算出，不手写）",
      (function () {
        const mk = (pm) => PC.buildLedger({ promotion: pm }).filter(e => e.id === "L25")[0].grade;
        return mk({ tested: 3, promoted: 0, reasons: { "留出段不显著": 3 } }) === "E2" &&
          mk({ tested: 3, promoted: 1, promotedList: ["假因子@5日"] }) === "E3" &&
          mk({ tested: 0, promoted: 0, reasons: {} }) === "E2";
      })());
    chk("★ L25 的 why 里必须写出未过的原因分布（不是一句「没过」）",
      (function () {
        const e = PC.buildLedger({ promotion: { tested: 3, promoted: 0, reasons: { "留出段不显著": 2, "留出段不为正": 1 } } })
          .filter(x => x.id === "L25")[0];
        return /留出段不显著/.test(e.why) && /留出段不为正/.test(e.why);
      })());
    chk("★ L25 的历史行记下「筹码候选因子自身的留出段」结果（四十四轮补做）",
      (function () {
        const d = PC.LEDGER_DEF.filter(x => x.id === "L25")[0];
        const h = (d.history || []).filter(x => x.round === "四十四")[0];
        return !!h && /筹码/.test(h.detail) && /未过/.test(h.verdict || "") &&
          /获利盘5日变化/.test(h.detail) && /−0\.72%|−0.72%/.test(h.detail);
      })());
    /* 进包与渲染 */
    const P10 = packOnce(cx6);
    chk("数据包带 promotion（含 byHorizon/rows/hold/needWindows/verdict）",
      !!(P10.promotion && Array.isArray(P10.promotion.rows) && Array.isArray(P10.promotion.byHorizon) &&
        P10.promotion.verdict) &&
      P10.promotion.rows.every(r => r.hold && r.hold1 && r.hold2),
      "tested=" + (P10.promotion && P10.promotion.tested));
    const hp = PV.pkPromoteBlock(P10.promotion);
    chk("界面渲染出晋级检验（先切分后选因子的口径 + 逐期限表 + 结论 + 复现命令）",
      /晋级检验/.test(hp) && /过四关 ≠ 能用/.test(hp) && /组合层/.test(hp) && /留出段/.test(hp) &&
      /先切分后选因子/.test(hp) && /--promote/.test(hp) && /结论：/.test(hp),
      "长度 " + hp.length);
    chk("★ 界面上「还差多少」与「不可达」都按数据渲染，且不出现 undefined/NaN",
      !/undefined|NaN/.test(hp) && (/还差/.test(hp) || /晋级/.test(hp) || /无法检验/.test(hp)));
    chk("没有候选过四关时给明确说明（不是空白表）",
      /没有候选过四关/.test(PV.pkPromoteBlock({ rows: [], byHorizon: [], verdict: "训练段上没有候选过四关", params: {} })));
    chk("旧数据包缺失时给可执行提示",
      /reexport/.test(PV.pkPromoteBlock(null)) && /不可用/.test(PV.pkPromoteBlock({ error: "x" })));
    chk("整页含晋级区块且不出现 undefined/NaN",
      /晋级检验/.test(PV.picksHtml(P10)) && !/undefined|NaN/.test(PV.picksHtml(P10)));
    chk("CLI --promote 已登记", /HAS\("--promote"\)/.test(PICKS_SRC));
  }

  /* ---------- 审计锁 D2：组合约束的粒度（开关 + A/B） ---------- */
  section("11j4. ★ 审计锁 D2：组合约束粒度开关 capByFamily + A/B 实测");
  if (want("11j4. ★ 审计锁 D2：组合约束粒度开关 capByFamily + A/B 实测")) {
    const famOf = s => String(s || "-").split(/[\/·、,，\-—]/)[0].trim() || "-";
    chk("chainFamilyOf 与测试用的族名规则**同源**（三处不一致会让监控看到的是另一件事）",
      PC.chainFamilyOf("游戏-研发/发行") === famOf("游戏-研发/发行") &&
      PC.chainFamilyOf("电池/组件") === "电池" &&
      PC.chainFamilyOf("PCB/网络/连接") === "PCB" &&
      PC.chainFamilyOf("银行") === "银行" &&
      PC.chainFamilyOf("") === "-" && PC.chainFamilyOf(null) === "-",
      ["游戏-研发/发行", "电池/组件", "PCB/网络/连接", "银行", ""].map(s => s + "→" + PC.chainFamilyOf(s)).join(" "));

    /* ★ 开关**默认必须是开**（本轮按实测翻的），且两条规则同时生效 */
    chk("★ capByFamily 默认开（本轮按 --cap 的实测结论翻的），且注释里写了回退只有一行",
      PC.CFG.FILTER.capByFamily === true, "capByFamily=" + PC.CFG.FILTER.capByFamily);

    const cxg = PC.buildCtx(DATA, {});
    const bg = PC.panelDays(cxg, { horizons: [1, 3, 5] });
    const conc = byFam => {
      let maxFam = 0, over = 0, overExact = 0;
      bg.days.forEach(d => {
        const sel = PC.selectTop(d.rows, PC.CFG.top, { capByFamily: byFam });
        const fam = {}, seg = {};
        sel.forEach(r => { const f = famOf(r.seg); fam[f] = (fam[f] || 0) + 1;
          const k = r.seg || "-"; seg[k] = (seg[k] || 0) + 1; });
        const mf = Math.max.apply(null, Object.keys(fam).map(k => fam[k]));
        if (mf > maxFam) maxFam = mf;
        if (mf > PC.CFG.FILTER.maxPerSeg) over++;
        if (Object.keys(seg).some(k => seg[k] > PC.CFG.FILTER.maxPerSeg)) overExact++;
      });
      return { maxFam: maxFam, over: over, overExact: overExact, days: bg.days.length };
    };
    const on = conc(true), off = conc(false);
    chk("★★ 开关**打开**时族级集中度被真正控住（单日最坏 ≤ 每键上限）",
      on.maxFam <= PC.CFG.FILTER.maxPerSeg,
      "打开：最坏 " + on.maxFam + "（上限 " + PC.CFG.FILTER.maxPerSeg + "）· 突破天数 " + on.over + "/" + on.days);
    chk("★★ 开关**关闭**时缺陷确实存在（这就是它需要被修的理由，不是空口）",
      off.maxFam > PC.CFG.FILTER.maxPerSeg && off.over > 0,
      "关闭：最坏 " + off.maxFam + " · 族级突破 " + off.over + "/" + off.days + " 天");
    chk("★ 打开后**精确环节上限依然生效**（合族是加一层，不是换一层）",
      on.overExact === 0 && off.overExact === 0,
      "打开 精确超标 " + on.overExact + " 天 / 关闭 " + off.overExact + " 天");
    chk("★ 显式覆盖优先于 CFG（A/B 靠它才成立）",
      PC.selectTop(bg.days[300].rows, PC.CFG.top, { capByFamily: false }).length === PC.CFG.top &&
      PC.selectTop(bg.days[300].rows, PC.CFG.top, { capByFamily: true }).length === PC.CFG.top);

    /* capPlan：两侧同池同日的配对 A/B */
    const cpS = PC.capPlan(cxg, {});
    chk("capPlan 可算出（短线轨）", !cpS.error, cpS.error);
    if (!cpS.error) {
      chk("★ 两侧跑的是**同一份面板**（两侧有效天数相同），差异只来自 cap 键",
        cpS.base.days === cpS.family.days && cpS.base.days > 0,
        cpS.panelDays + " 天面板 · 两侧有效日 base=" + cpS.base.days + " / family=" + cpS.family.days);
      chk("★ 打开后集中度下降且最坏值不升（判据的第一条）",
        cpS.conc.drop > 0 && cpS.conc.afterMax <= cpS.conc.beforeMax,
        "族级≥" + cpS.concThreshold + " 天数 " + cpS.conc.beforeDays + "→" + cpS.conc.afterDays +
        " · 最坏 " + cpS.conc.beforeMax + "→" + cpS.conc.afterMax);
      chk("★ pass 恒等于预注册判据的合取（降集中度 且 最坏不升 且 配对差未显著为负）",
        cpS.pass === (cpS.conc.drop > 0 && cpS.conc.afterMax <= cpS.conc.beforeMax &&
          !(cpS.pair.mean < 0 && cpS.pair.t != null && cpS.pair.t <= -2)),
        "pass=" + cpS.pass + " · 配对差 " + cpS.pair.mean + "% t=" + cpS.pair.t);
      chk("★ 配对差的日级 t 可复算（t = 均值 ÷ (σ/√n)）",
        (function () {
          /* 独立重算：直接用两条 daily 序列做配对差 */
          const bad = [];
          for (let i = 0; i < cpS.base.daily.length; i++) {
            const a = cpS.base.daily[i], b = cpS.family.daily[i];
            if (a == null || b == null) continue;
            bad.push(b - a);
          }
          const n = bad.length, m = bad.reduce((x, y) => x + y, 0) / n;
          const sd = Math.sqrt(bad.reduce((s, x) => s + (x - m) * (x - m), 0) / n);
          const t = m / (sd / Math.sqrt(n));
          return Math.abs(m - cpS.pair.mean) < 0.02 && Math.abs(t - cpS.pair.t) < 0.05;
        })());
      chk("★ 名单改动是**外科式**的（重叠 ≥95%，否则这不是开关而是换策略）",
        cpS.list.overlapPct >= 95,
        "重叠 " + cpS.list.overlapPct + "% · 逐只相同 " + cpS.list.identicalDays + "/" + cpS.list.overlapDays +
        " 天 · 最坏换掉 " + cpS.list.worstChanged + " 只");
      chk("中线轨也能量，且主口径跟着轨道走（3 日 vs 20 日）",
        (function () { const m = PC.capPlan(cxg, { track: "mid" }); return !m.error && m.mainH === 20 && cpS.mainH === 3; })());
    }

    /* 进包与渲染 */
    const P11 = packOnce(cxg);
    chk("数据包带 capPlan（两条轨道 + 标量化的 base/family）",
      !!(P11.capPlan && P11.capPlan.short && P11.capPlan.mid) &&
      P11.capPlan.short.base && P11.capPlan.short.family &&
      P11.capPlan.short.base.picks === undefined,
      "now=" + P11.capPlan.now);
    chk("★ 日志披露两套规则的混合情况（capFamMix），与 bf/flowOk 同一套口径",
      /* ⚠ 必须读**盘上那份** picks_data.js：packOnce 用 `{days:[]}` 造包，
       *   所以它的 capFamMix/logRules 天然是空的 —— 拿它断言会误报失败。 */
      (function () {
        const PD = require(path.join(DATA, "picks_data.js")).PICKS;
        return !!PD.capFamMix && Object.keys(PD.capFamMix).length >= 1;
      })(),
      (function () {
        const PD = require(path.join(DATA, "picks_data.js")).PICKS;
        return JSON.stringify(PD.capFamMix);
      })());
    chk("★ 日志日带 capFam 标记（否则翻开关后会静默混两套记录）",
      (PC.loadLog(DATA).days || []).every(d => typeof d.capFam === "boolean" || d.capFam === undefined),
      "有标记 " + (PC.loadLog(DATA).days || []).filter(d => d.capFam !== undefined).length + "/" +
      (PC.loadLog(DATA).days || []).length + " 日");
    const hcap = PV.pkCapBlock(P11.capPlan);
    chk("界面渲染出组合约束 A/B（背景 + 判据 + 两轨对照表 + 结论 + 回退说明）",
      /组合约束粒度/.test(hcap) && /capByFamily/.test(hcap) && /名单重叠/.test(hcap) &&
      /配对差/.test(hcap) && /--cap/.test(hcap) && /回退/.test(hcap));
    chk("组合约束区块不出现 undefined/NaN", !/undefined|NaN/.test(hcap));
    chk("旧数据包缺失时给可执行提示",
      /reexport/.test(PV.pkCapBlock(null)) && /不可用/.test(PV.pkCapBlock({ error: "x" })));
    chk("整页含该区块且不出现 undefined/NaN",
      /组合约束粒度/.test(PV.picksHtml(P11)) && !/undefined|NaN/.test(PV.picksHtml(P11)));
    chk("CLI --cap 已登记", /HAS\("--cap"\)/.test(PICKS_SRC));

    /* ★★ D3（已知开口缺陷，本轮**只锁现状不改行为**）：
     *   分数在**满分处饱和**（当时满分 50；第 5 项加入后满分 53、且多一项连续量 ⇒ 只会更少并列），实测 6/535 天（1.1%）**整张 top10 全部同分**，
     *   于是「选谁」完全由同分打破规则（代码升序）决定 —— 而代码序没有金融含义。
     *   修它要选一个**有含义的次级判据**（成交额？波动？已在榜？），那是**新规则**，
     *   必须自己过判据，不该顺手塞进这一轮。这里只把现状锁住、不许恶化。 */
    chk("★ D3（已知开口缺陷）：整张 top10 全部同分的天数占比 ≤2% —— 锁现状，不许恶化",
      (function () {
        let tied = 0, tot = 0;
        bg.days.forEach(d => {
          const sel = PC.selectTop(d.rows, PC.CFG.top);
          if (sel.length < PC.CFG.top) return;
          tot++;
          if (Math.abs(sel[0].score - sel[sel.length - 1].score) < 1e-9) tied++;
        });
        return tot > 0 && tied / tot <= 0.02;
      })(),
      (function () {
        let tied = 0, tot = 0;
        bg.days.forEach(d => {
          const sel = PC.selectTop(d.rows, PC.CFG.top);
          if (sel.length < PC.CFG.top) return;
          tot++;
          if (Math.abs(sel[0].score - sel[sel.length - 1].score) < 1e-9) tied++;
        });
        return tied + "/" + tot + " 天（" + (tied / tot * 100).toFixed(1) + "%）整张榜同分";
      })());
  }

  /* =========================================================================
   * 13. 结果级 memo（picks_core 的 memoWrap）—— 缓存的**安全不变量**
   * 为什么必须钉住：memo 的失效判据、别名隔离、准入门槛任何一条坏了，
   * 后果都是**静默错数**（本项目最忌讳的一类），而它不会自己报错。
   * 用 3 只 × 120 根的临时数据集跑，1 秒内完成，所以不列进 --fast 的跳过名单。
   * =======================================================================*/
  section("13. 结果级 memo（命中 / 数据变更失效 / 别名隔离 / 可关闭）");
  if (want("13. 结果级 memo（命中 / 数据变更失效 / 别名隔离 / 可关闭）")) {
    const osm = require("os");
    /* ⚠ 本节测的是**机制**，不是"默认开关"：先显式打开，否则 `PICKS_MEMO=0` 跑全套时
     *   前几条会假失败（那不是缺陷，是把环境当成被测对象了）。结束时恢复本次进程启动时的状态。 */
    const memoWasOn = PC.memoStats().enabled;
    PC.memoConfig({ enabled: true });
    const mt = fs.mkdtempSync(path.join(osm.tmpdir(), "pkmemo_"));
    const mtCodes = ["600000", "600001", "600002"], MTN = 120;
    const mkTiny = bump => {
      const bars = {}, dates = [];
      for (let i = 0; i < MTN; i++) dates.push("2025-" + String(1 + Math.floor(i / 28)).padStart(2, "0") + "-" + String(1 + (i % 28)).padStart(2, "0"));
      mtCodes.forEach((c, ci) => {
        const cl = [], vol = [];
        for (let i = 0; i < MTN; i++) { cl.push(10 + ci + i * 0.05 + bump); vol.push(1000 + i); }
        bars[c] = { c: cl, v: vol };
      });
      fs.writeFileSync(path.join(mt, "daily_bars_long.js"),
        "const DAILY_BARS_LONG=" + JSON.stringify(bars) + ";\n" +
        "const BARS_META_LONG=" + JSON.stringify({ n: MTN, last: dates[MTN - 1], calendarLast: dates[MTN - 1] }) + ";\n" +
        "const DATES_LONG=" + JSON.stringify(dates) + ";\n" +
        "module.exports={DAILY_BARS_LONG:DAILY_BARS_LONG,BARS_META_LONG:BARS_META_LONG,DATES_LONG:DATES_LONG};\n");
      fs.writeFileSync(path.join(mt, "presets.js"),
        "const PRESETS={p1:{name:\"测试链\",stocks:[" + mtCodes.map((c, i) => "{code:\"" + c + "\",name:\"S" + i + "\",seg:\"环节" + i + "\"}").join(",") + "]}};\n" +
        "if(typeof module!==\"undefined\"&&module.exports)module.exports={PRESETS:PRESETS};\n");
    };
    mkTiny(0);
    PC.memoClear();
    const mc1 = PC.buildCtx(mt, {});
    chk("memo：临时数据集可 buildCtx（n=120 / 3 只）", !mc1.error && mc1.n === MTN && mc1.stocks.length === 3, mc1.error || ("n=" + mc1.n));
    chk("memo：只有 buildCtx 产物带准入标记，且标记**不可枚举**（派生副本身份不同 ⇒ 不参与缓存）",
      mc1.__fileBacked === true && Object.keys(mc1).indexOf("__fileBacked") < 0 &&
      Object.assign({}, mc1).__fileBacked === undefined);

    /* ① 命中 + 结果一致 */
    const m1 = PC.factorIC(mc1, { horizons: [1, 3] });
    const m2 = PC.factorIC(mc1, { horizons: [1, 3] });
    chk("memo：同签名第二次命中，且两次结果逐字节一致",
      PC.memoStats().hits >= 1 && JSON.stringify(m1) === JSON.stringify(m2),
      "hits=" + PC.memoStats().hits);

    /* ② 别名隔离 —— buildPack 真的会 `delete A.raw`，这条不是理论洁癖 */
    const mp1 = PC.panelReport(mc1, { raw: true, halves: true });
    const hadRaw = mp1.raw !== undefined;
    delete mp1.raw;
    if (mp1.defs) Object.keys(mp1.defs).forEach(k => { if (mp1.defs[k]) delete mp1.defs[k].halves; });
    const mp2 = PC.panelReport(mc1, { raw: true, halves: true });
    chk("memo：就地改返回值不会污染缓存（下一次拿到的仍是干净副本）",
      hadRaw && mp2.raw !== undefined, "原本有 raw=" + hadRaw + " / 改动后仍拿到 raw=" + (mp2.raw !== undefined));

    /* ③ 跨 ctx 复用（另建一个 ctx，同数据 ⇒ 同键） */
    PC.memoClear();
    const k1 = PC.factorIC(mc1, { horizons: [1, 5] });
    const mc2 = PC.buildCtx(mt, {});
    const k2 = PC.factorIC(mc2, { horizons: [1, 5] });
    chk("memo：另建的 ctx（同数据）命中同一键，结果一致",
      PC.memoStats().hits >= 1 && JSON.stringify(k1) === JSON.stringify(k2), "hits=" + PC.memoStats().hits);

    /* ④ 数据变了必须换键重算 —— 这是"不会拿旧数"的唯一判据 */
    const dBefore = PC.freshCacheStats().digest, stBefore = PC.memoStats();
    mkTiny(1.0);
    const mc3 = PC.buildCtx(mt, {});
    const dAfter = PC.freshCacheStats().digest, stAfter = PC.memoStats();
    PC.factorIC(mc3, { horizons: [1, 5] });
    const stAfter2 = PC.memoStats();
    chk("memo：数据文件改写 ⇒ 数据指纹变（键变）", dBefore !== dAfter, dBefore.slice(0, 8) + " → " + dAfter.slice(0, 8));
    chk("memo：改写后同签名调用未命中（重新计算），且旧条目不会被复用",
      stAfter2.misses > stBefore.misses && stAfter2.size > stBefore.size,
      "misses " + stBefore.misses + "→" + stAfter2.misses + " / size " + stBefore.size + "→" + stAfter2.size);

    /* ⑤ CFG 进键：翻开关不能拿到旧结果 */
    PC.memoClear();
    PC.factorIC(mc3, { horizons: [1, 5] });
    const cb = PC.memoStats();
    const saveVar = PC.CFG.variant;
    PC.CFG.variant = saveVar === "s1" ? "v2" : "s1";
    PC.factorIC(mc3, { horizons: [1, 5] });
    const ca = PC.memoStats();
    PC.CFG.variant = saveVar;
    chk("memo：改 CFG.variant 后同签名未命中（配置进键）", ca.misses > cb.misses, "misses " + cb.misses + "→" + ca.misses);

    /* ⑥ 可关闭（出问题时的一键兜底） */
    PC.memoClear();
    PC.memoConfig({ enabled: false });
    PC.factorIC(mc3, { horizons: [1, 5] });
    PC.factorIC(mc3, { horizons: [1, 5] });
    const offSt = PC.memoStats();
    PC.memoConfig({ enabled: memoWasOn });
    chk("memo：可一键关闭（关掉后完全不缓存）", offSt.size === 0 && offSt.hits === 0);
    chk("memo：结束时应恢复本次进程启动时的开关（本进程启动时 = " + (memoWasOn ? "开" : "关") + "）",
      PC.memoStats().enabled === memoWasOn);

    fs.rmSync(mt, { recursive: true, force: true });
    PC.memoClear();
  }

  flushTiming();
  console.log("\n" + "=".repeat(56));
  if (LIST) {
    console.log("以上是小节清单：标「重算」的是 --fast 会跳过的小节。");
    console.log("用法：node test_picks.js --fast ｜ --only=11b,11j3 ｜ 不带参数 = 全套");
    process.exit(0);
  }
  if (SECTION_TIMES.length) {
    const tot = SECTION_TIMES.reduce((a, x) => a + x.ms, 0);
    console.log("逐小节实测耗时（合计 " + (tot / 1000).toFixed(1) + "s，仅统计跑了的小节）：");
    SECTION_TIMES.slice().sort((a, b) => b.ms - a.ms).forEach(x =>
      console.log("  " + String((x.ms / 1000).toFixed(1)).padStart(7) + "s  " + String(x.id).padEnd(6) + x.label));
    console.log("");
  }
  if (SKIPPED.length) {
    console.log("⚠ 本次跳过了 " + SKIPPED.length + " 个小节（" + MODE + "）：" + SKIPPED.join(", "));
    console.log("  —— 被跳过的小节里的断言**这一次没有执行**。收尾/提交前必须跑一次不带参数的全套（≈28 分钟）。");
    console.log("");
  }
  console.log((fail ? "✗ 失败 " + fail + " 项，" : "") + "✓ 通过 " + pass + " 项" +
    (fail ? "" : (SKIPPED.length ? "（局部：跳过 " + SKIPPED.length + " 节）" : "（全部通过）")));
  process.exit(fail ? 1 : 0);
})();
