#!/usr/bin/env node
/* =============================================================================
 * test_backtest.js — 「🧪 信号体检（历史回放）」专项套件
 *
 * 为什么从 `test_dashboard.js` 拆出来（2026-10-02）：
 *   ① 长度棘轮：`test_dashboard.js` 是 **3145 行**的热点文件（只许拆分、不许加长）——
 *      本轮给信号体检补 10 条断言（回放口径 / 前视结论 / CLI 参数闸门 / 终端排版）一加就 +61 行。
 *   ② 归属：信号体检是 `backtest_core.js` + `backtest_report.js` + `text_width.js` + 看板面板
 *      四件东西的联合契约，跟"看板静态一致性"不是一件事 —— 它该有自己的家。
 *
 * 判据分四节（都在 `npm run check` 里）：
 *   §1 统计与结论的逻辑（`statsOf`/`maeOf`/`verdict`，已知输入→已知输出）
 *   §2 回放口径：可回放日 · 基线与信号**逐档对账** · 短序列票 · 真跑结构
 *   §3 数据包与面板：`buildText`/`backtestHtml` 口径一致（含"前视 ⇒ 口径不可信"）
 *   §4 CLI 契约：`--min`/`--window` 非正整数一律退 2（真 spawn）
 *
 * ⚠ 数据不到就**登记站点**（`chk(label, true, 理由)`），不用 `skipCheck` —— 判不了也占位，
 *   否则运行期项数会随数据浮动，`scripts/assert_counts.js` 会把"数据少一份"当成"断言被掏空"。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const DIR = path.resolve(__dirname, "..");
const DATA = require(path.join(DIR, "data_root.js")).DATA;
const FS = require(path.join(__dirname, "_frontend_source.js"));   /* 前端"合并检索源"的唯一实现 */

let pass = 0, fail = 0;
const failures = [];
function chk(label, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? "  ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? "  ｜ " + extra : "")); }
}
function section(t) { console.log("\n=== " + t + " ==="); }
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const BT = require(path.join(DIR, "src", "core", "backtest_core.js"));
const BP = require(path.join(DIR, "public", "js", "backtest_panel.js"));   /* ★ 2026-11-12：体检面板（桌面/手机同源） */
const BST = require(path.join(DIR, "src", "core", "backtest_stats.js"));   /* 统计原语叶子（唯一实现） */
const AGG = require(path.join(DIR, "src", "core", "stat_stream.js"));      /* panelReport 聚合的流式累加器 */
const BR = require(path.join(DIR, "src", "core", "backtest_report.js"));
const TW = require(path.join(DIR, "src", "core", "text_width.js"));
const SG = require(path.join(DIR, "src", "core", "signals_core.js"));
const CHAIN = (() => { try { return require(path.join(DIR, "src", "server", "close_chain.js")); } catch (e) { return null; } })();
const chainHas = k => !!(CHAIN && CHAIN.KEYS.indexOf(k) >= 0);

/* ---------- §1 统计与结论（纯函数，不读数据） ---------- */
section("1. 统计与结论判定（纯函数）");
{
  const st = BT.statsOf([1, -1, 2, -2, 0]);
  chk("统计：均值/中位/胜率口径可算", Math.abs(st.mean - 0) < 1e-9 && st.median === 0 && Math.abs(st.win - 40) < 1e-9,
    JSON.stringify({ mean: st.mean, median: st.median, win: st.win }));
  chk("统计：空数组返回 n=0（不抛错）", BT.statsOf([]).n === 0 && BT.statsOf([null, undefined, NaN]).n === 0);
  chk("胜率口径：>0.5% 才算有效上涨", Math.abs(BT.statsOf([0.4, 0.6]).win - 50) < 1e-9, BT.statsOf([0.4, 0.6]).win + "%");
  chk("流式聚合 = statsOf（n/mean/win；含 null/NaN/Infinity）", (() => {
    const xs = [0.4, 0.6, -1, 2, null, NaN, Infinity, 3], a = AGG.acc(), o = { win: BST.getWinThreshold(), rtc: 0.3, net: 0 };
    xs.forEach(v => AGG.push(a, v, o)); const s = BST.statsOf(xs), t = AGG.stats(a, o);
    return a.n === s.n && Math.abs(AGG.mean(a) - s.mean) < 1e-12 && Math.abs(t.mean - s.mean) < 1e-12 && Math.abs(t.win - s.win) < 1e-9 && Math.abs(AGG.stats(xs, o).mean - s.mean) < 1e-12;
  })());
  const mae = BT.maeOf([10, 11, 9, 12, 10], 0, 4);
  chk("最大不利偏移(MAE)：取区间最深浮亏", Math.abs(mae - (-10)) < 1e-9, mae + "%");
  chk("结论判定：样本不足优先于收益", BT.verdict({ n: 5, mean: 99, win: 99 }, 20) === "样本不足");
  chk("结论判定：均值>0 且胜率≥55 → 有效", BT.verdict({ n: 100, mean: 2, win: 60 }, 20) === "有效");
  chk("结论判定：均值<0 → 未见优势", BT.verdict({ n: 100, mean: -1, win: 40 }, 20) === "未见优势");
  /* ★ 2026-10-02：前视口径的行不许出"有效" —— 以前只有面板写"口径不可信"，
   *   `--json` / 控制台 / 导出包那格照样写"有效"（同一个信号两个结论）。 */
  chk("★ 结论判定：口径不可信（前视）优先于所有数字结论", BT.verdict({ n: 100, mean: 9, win: 99 }, 20, true) === "口径不可信");
  chk("★ 结论判定：bias=false/缺省时与旧行为逐字一致", BT.verdict({ n: 100, mean: 2, win: 60 }, 20, false) === "有效" &&
    BT.verdict({ n: 100, mean: 2, win: 60 }, 20) === "有效");
  /* ★ 统计原语是**零依赖叶子**（`backtest_stats.js`）：`backtest_core` 与 8 个 `picks_*.js` 都从这里取，
   *   口径只有一份；它在模块顶层被 picks 子模块取用 ⇒ **不能**反过来 require `backtest_core`
   *   （那会成加载期环：`backtest_core --long` 实测会打出十几条 circular dependency 警告）。 */
  chk("★ 统计原语三处同源（BT / 叶子 / picks 侧）且叶子零反向依赖",
    BT.statsOf === BST.statsOf && BT.maeOf === BST.maeOf && BT.verdict === BST.verdict &&
    !/require\(["'][^"']*backtest_core\.js["']\)/.test(fs.readFileSync(path.join(DIR, "src", "core", "backtest_stats.js"), "utf8")) &&
    BST.getWinThreshold() > 0,
    "statsOf 同源 · 胜率门槛=" + BST.getWinThreshold());
}

/* ---------- §2 回放口径 ---------- */
section("2. 回放口径（可回放日 / 基线与信号逐档对账 / 短序列）");
{
  /* 数据不到就登记站点：`run()` 默认从数据根读 daily_bars/character_data/fin/h1。
   * ⚠ 不用 try/catch 兜底 —— 数据齐全时真跑出错仍必须是红。 */
  const need = ["daily_bars.js", "character_data.js", "fin_data.js", "h1_data.js"].filter(f => !fs.existsSync(path.join(DATA, f)));
  const NF = need.length ? ("缺 " + need.join(" / ") + "（本机未生成）⇒ 判不了（登记站点）") : "";
  const real = need.length ? null : BT.run({ cfg: { horizons: [5, 10], window: 20 }, log: () => { } });
  const ifR = fn => !real || fn();

  chk("回测可运行并有基线样本", ifR(() => real.meta.baseline["5"].n > 5000 && real.meta.baseline["10"].n > 5000), real ? ("5日 n=" + real.meta.baseline["5"].n) : NF);
  chk("回测信号结构完整（每类都有 buckets）", ifR(() => SG.ORDER.every(k => real.signals[k] && typeof real.signals[k].horizons["5"].n === "number")), NF);
  chk("资金流类信号明确标注未参与回测", ifR(() => /未参与回测/.test(real.signals.flowIn.note || "") && real.signals.flowIn.firings === 0), NF);
  chk("质量动量标注回测口径去掉资金流", ifR(() => /去掉/.test(real.signals.qMom.note || "")), NF);
  chk("质量动量在回测里可触发（不再因口径问题恒为 0；heat 已下架）", ifR(() => real.signals.qMom.firings > 0),
    real ? ("qMom=" + real.signals.qMom.firings) : NF);
  chk("放量新高在回测里可触发（成交量切片对齐）", ifR(() => real.signals.volBreak.firings > 0), real ? (real.signals.volBreak.firings + " 次") : NF);
  chk("超额 = 信号均值 − 基线均值", ifR(() => {
    const row = real.signals.qMom, h = "5";
    const b = real.meta.baseline[h].mean;
    if (row.horizons[h].n === 0 || row.horizons[h].mean == null) return true;
    return Math.abs(row.horizons[h].excess - (row.horizons[h].mean - b)) < 1e-6;
  }), NF);
  chk("回测结论都在允许取值内", ifR(() => SG.ORDER.every(k => ["有效", "偏正但胜率一般", "未见优势", "样本不足", "无样本", "口径不可信"].indexOf(real.signals[k].horizons["5"].verdict) >= 0)), NF);
  chk("★ heat 已下架：回测信号表无 heat 行（不再产生「前视」那一格）", ifR(() => !real.signals.heat && SG.ORDER.indexOf("heat") < 0), NF);
  chk("★ 导出包与信号表口径一致：heat 已不在导出里", ifR(() => {
    const bn = BT.buildText(BT.run({ cfg: { horizons: [5], window: 20, minSample: 5 }, log: () => { } }));
    return !/"heat"/.test(bn);
  }), NF);

  /* ★ 用**注入的迷你 ctx**（61 根序列 / 1 只标的 / 无 char）钉口径，不依赖本机数据、不受它逐日增长影响。
   *   ⚠ 2026-10-02 实测的两个缺陷就在这里：
   *     ① `usable` 一度被我改成"用最短前瞻夹" ⇒ 5 日那格凭空多 15 天（同列数字随前瞻档位变）——已回退，
   *        并留一条判据钉住"可回放日 = min(window, 序列长 − **最长**前瞻 − 1)"；
   *     ② **基线与信号的分日判据不是同一句**（基线 `i+h < len`、信号 `i+h >= len → return`）⇒
   *        短序列票上"基线没样本、信号有样本"，超额不是同一天里算的差。现在两支用同一个上界。 */
  const LEN = 61, BTFS = { horizons: [5, 10, 20], window: 60, minSample: 5 };
  const mkCfg = c => Object.assign({}, BTFS, c || {});
  const mkBars = lens => { const o = {}; (lens || [LEN]).forEach((L, i) => { o["00000" + (i + 1)] = { c: Array.from({ length: L }, (_, k) => 10 + k * 0.1) }; }); return o; };
  const mkStocks = lens => (lens || [LEN]).map((L, i) => ({ code: "00000" + (i + 1) }));
  const runMini = (c, lens) => BT.run({ cfg: mkCfg(c), log: () => { }, bars: mkBars(lens), stocks: mkStocks(lens),
    char: {}, grades: {}, meta: { n: LEN, last: "2026-09-30" } });
  const chkMini = (label, fn, extra) => chk(label, fn(runMini), typeof extra === "function" ? extra(runMini) : String(extra || ""));
  chkMini("可回放日 = min(window, 序列长 − **最长**前瞻 − 1)：每一档前瞻都留得出",
    R => R({ window: 60 }).meta.window === LEN - 20 - 1 && R({ horizons: [5], window: 999 }).meta.window === LEN - 5 - 1,
    R => "要 60 ⇒ " + R({ window: 60 }).meta.window + " 日 · 前瞻只留 5 日 ⇒ " + R({ horizons: [5], window: 999 }).meta.window + " 日");
  chkMini("★ --window 要得比数据大时：按数据夹住，且基线样本不越界",
    R => { const a = R({ horizons: [5], window: 999 }); return a.meta.window === LEN - 5 - 1 && a.meta.baseline["5"].n === (LEN - 5 - 1 - 5) * a.meta.stocks; },
    R => { const a = R({ horizons: [5], window: 999 }); return "window=" + a.meta.window + " 基线 n=" + a.meta.baseline["5"].n; });
  chkMini("★ 窗口被夹住时回报（不静默）：说清要的是多少、给了多少", () => {
    const ms = [];
    BT.run({ cfg: mkCfg({ horizons: [5], window: 999 }), log: m => ms.push(m), bars: mkBars(), stocks: mkStocks(),
      char: {}, grades: {}, meta: { n: LEN, last: "2026-09-30" } });
    return ms.some(m => /夹到 55 日/.test(m) && /要的是 999 日/.test(m));
  }, "（看 log 里那行 ⚠）");
  chkMini("★ 基线与信号逐档对账：同一档里「信号样本 ⊂ 基线样本」+ 日数 = 该档能算出的天数",
    R => {
      const a = R({ window: 60 });   /* 61 根序列 / 最长前瞻 20 日 ⇒ 可回放 40 日 */
      return a.meta.window === 40 && a.meta.horizons.every(h => {
        let sigSum = 0;
        for (const k of SG.ORDER) { const x = a.signals[k] && a.signals[k].horizons[h]; if (x) sigSum += x.n; }
        return a.meta.baseline[h].n === a.meta.window - Math.min(a.meta.window, h) && Number.isInteger(a.meta.baseline[h].n) && a.meta.baseline[h].n >= sigSum;
      });
    },
    R => {
      const a = R({ window: 60 });
      return a.meta.horizons.map(h => {
        let sigSum = 0; for (const k of SG.ORDER) { const x = a.signals[k] && a.signals[k].horizons[h]; if (x) sigSum += x.n; }
        return h + "日 基线 n=" + a.meta.baseline[h].n + "/应" + (a.meta.window - Math.min(a.meta.window, h)) + " · 信号合计 " + sigSum;
      }).join(" | ");
    });
  /* ★ 短序列票（次新/停牌久）上的**直接**判据：序列只到第 46 根的那只，第 46 根之后整只缺席 ⇒
   *   两档口径都不得再收它的样本。旧实现两支判据不同句 ⇒ 这里会分叉。 */
  chk("★ 短序列标的（次新/停牌）上基线与信号仍然对账（旧实现两支判据不是同一句）", (() => {
    const lens = [LEN, 46];
    const a = BT.run({ cfg: mkCfg({ horizons: [5], window: 60 }), log: () => { }, bars: mkBars(lens), stocks: mkStocks(lens),
      char: {}, grades: {}, meta: { n: LEN, last: "2026-09-30" } });
    const n5 = a.meta.baseline["5"].n, floor = a.meta.window * 1, cap = a.meta.window * 2;   /* 下界：至少在跑的那只；上界：两只都在时 */
    return n5 > floor && n5 <= cap;
  })(), "（截短的那只不进样本：上界扣得下来、下界托得住）");
}

/* ---------- §3 数据包与面板渲染 ---------- */
section("3. 数据包与体检面板（真实渲染函数 + 真实数据包）");
{
  let PACK = null;
  try { PACK = require(path.join(DATA, "backtest_data.js")).BACKTEST; } catch (e) { }
  chk("回测数据包可解析（backtest_data.js）", !!(PACK && PACK.meta && PACK.signals) || !PACK,
    PACK ? ("窗口 " + PACK.meta.window + " 日 / " + Object.keys(PACK.signals).length + " 类信号") :
      "未生成（部署包**不带**它 ⇒ 服务器首次跑回测后才有；登记站点，不是失败）");
  const NF = "回测数据包未生成（部署包**不带** `backtest_data.js`）⇒ 判不了（登记站点）";
  /* ★ 2026-11-12：面板整块搬到 `public/js/backtest_panel.js`（桌面/手机同源）⇒ 直接 require 调纯函数。
   *   旧写法是从合并源里抠 `backtestHtml`，只能证明"某个全局函数还在"，测不到模块契约。 */
  BP._inject({ Signals: SG, ui: { horizon: 5, open: "", mobile: false } });
  const ph = PACK ? BP.html(PACK, { mobile: false, horizon: 5 }) : "";
  chk("面板含基线行（没有基准的胜率无意义）", !PACK || (/基准/.test(ph) && /全部股票-日/.test(ph)), PACK ? "" : NF);
  chk("面板含三条局限说明（质量前视 / 幸存者偏差 / 未计成本），且不再有股性口径/heatPit",
    !PACK || (/质量动量仍用当前评级/.test(ph) && /幸存者偏差/.test(ph) && /未计交易成本/.test(ph) && /没有回测/.test(ph) &&
      !/股性口径/.test(ph) && !/heatPit/.test(ph)),
    PACK ? "三条局限渲染正常、无 heatPit" : NF);
  chk("面板逐类列出信号与结论", !PACK || SG.ORDER.every(k => ph.indexOf(SG.TYPES[k].label) > 0), PACK ? "" : NF);
  chk("面板不出现 undefined/NaN", !PACK || !/undefined|NaN/.test(ph), PACK ? "" : NF);
  chk("无样本的类别显示'无样本'", !PACK || ph.indexOf("无样本") > 0, PACK ? "" : NF);
  /* 入口与懒加载：URL 必须**不带** `?_=` 时间戳（带则 ETag/304 永不命中，每开一次弹窗整份重传） */
  const dash = fs.readFileSync(FS.PUB("storage_dashboard.html"), "utf8");
  const mod = fs.readFileSync(path.join(DIR, "public", "js", "backtest_panel.js"), "utf8");
  chk("看板已接入体检入口与懒加载（且 URL 不带时间戳）",
    /id="btBtn"/.test(dash) && /id="btMask"/.test(dash) && /s\.src = "backtest_data\.js"/.test(mod) && !/backtest_data\.js\?_=/.test(mod));
  chk("服务端收盘后会刷新回测数据包", chainHas("backtest"));
  chk("回测数据包走 network-first（每日刷新）", /backtest_data\.js/.test(fs.readFileSync(FS.PUB("sw.js"), "utf8")));
}

/* ---------- §4 CLI 契约 ---------- */
section("4. CLI 契约（数值参数闸门 / 终端排版）");
{
  const btPath = path.join(DIR, "src", "core", "backtest_core.js");
  const spawnBt = extra => {
    try { const o = execFileSync(process.execPath, [btPath].concat(extra), { cwd: DIR, encoding: "utf8", timeout: 120000 });
      return { code: 0, out: o }; }
    catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") + String(e.message || "") }; }
  };
  /* ★ 2026-10-02 修：`--min abc` 原来 parseInt 冒泡成 NaN —— 照跑、末尾印「样本 ≥NaN」，
   *   而 `n < NaN` **恒 false** ⇒ 每一格都跳过"样本不足"（小样本被当成有效）。 */
  const badMin = spawnBt(["--min", "abc", "--horizons", "5"]);
  chk("★ --min 非数字 ⇒ 退 2 且说清是哪一条（不许 NaN 照跑）", badMin.code === 2 && /--min 需要一个\*\*正整数\*\*/.test(badMin.out), "exit=" + badMin.code);
  const badWin = spawnBt(["--window", "0", "--horizons", "5"]);
  chk("★ --window 0 ⇒ 退 2（原实现会退化成 1 个回放日）", badWin.code === 2, "exit=" + badWin.code);
  chk("★ --help 退 0、未知标志退 2（CLI 入参闸门仍接在回测之前）", spawnBt(["--help"]).code === 0 && spawnBt(["--bogus"]).code === 2);
  /* ★ 终端排版：宽度算法是唯一实现（text_width.js），判据是**纯函数**的已知输入→已知输出 +
   *   报表源码里不许再出现"按 UTF-16 长度补"的老写法（中文列会整体错位）。 */
  const repSrc = fs.readFileSync(path.join(DIR, "src", "core", "backtest_report.js"), "utf8");
  chk("★ 终端按显示宽度排版：text_width.js 是唯一实现（`padEnd` 按 UTF-16 长度补 ⇒ 中文列全错位）",
    TW.dispWidth("信号") === 4 && TW.dispWidth("abc") === 3 && TW.padWidth("信号", 6) === "信号  " &&
    TW.truncWidth("信号体检", 6) === "信号…" && TW.dispWidth("🚀") === 2 &&
    /TW\.padWidth/.test(repSrc) && !/\.padEnd\(24\)/.test(repSrc) && typeof BR.runReport === "function",
    "dispWidth(信号)=" + TW.dispWidth("信号") + " · padWidth=「" + TW.padWidth("信号", 6) + "」");
  /* 报表真跑一遍（注入极小的 r），**数据列**的显示宽度必须逐行一致 ——
   * 错位正是要抓的东西，不靠肉眼看"数对不对"（结论列是最后一列，不参与对齐）。 */
  chk("★ 报表逐行显示宽度一致（注入极小结果，不打数据）", (() => {
    const rows = {}; [["volBreak", "放量新高", "有效", "口径测试"], ["qMom", "质量动量", "未见优势", ""]].forEach(([k, label, vd, note]) => {
      rows[k] = { key: k, label: label, level: "up", tip: "t", firings: 3, note: note,
        horizons: { "5": { n: 3, mean: 1.5, win: 60, excess: 0.5, mae: -1, verdict: vd } } };
    });
    const r = { meta: { window: 40, horizons: [5], minSample: 5, winThreshold: 0.5, stocks: 2,
      baseline: { "5": { n: 20, mean: 1, win: 50 } } }, signals: rows };
    /* 表体 = 以"信号"开头的那一行（表头）到**后面第一个空行**为止 —— 页脚/口径说明都在空行之后。
     * 这样不必去猜"数据行长什么样"（正是它当初粘在一起看不出来）。 */
    const lines = []; BR.runReport(r, ["volBreak", "qMom"], m => lines.push(m));
    const start = lines.findIndex(l => l.indexOf("5日 均值/胜率/超额/样本") >= 0);
    let end = start + 1; while (end < lines.length && lines[end].trim() !== "") end++;
    const table = start < 0 ? [] : lines.slice(start, end);
    /* 数据区 = 整行去掉**结论列**（最后一列的文本是已知枚举） */
    const vds = ["结论", "口径不可信", "有效", "未见优势", "偏正但胜率一般", "样本不足", "无样本"];
    const dataCols = table.map(l => {
      const vd = vds.filter(v => l.slice(-v.length) === v).sort((a, b) => b.length - a.length)[0];
      return vd ? l.slice(0, l.length - vd.length) : l;
    });
    return dataCols.length === 3 && dataCols.every(l => TW.dispWidth(l) === TW.dispWidth(dataCols[0]));
  })(), "（表头 + 两行数据的数据列宽度必须相等）");
}

console.log("\n" + "=".repeat(56));
if (fail) { console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项\n失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
console.log("✓ 全部通过（" + pass + " 项）");
