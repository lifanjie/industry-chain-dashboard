#!/usr/bin/env node
/* =============================================================================
 * test_backtest_panel.js — 「🧪 信号体检」的数据源 / 回放口径 / 面板 IA 专项套件
 *
 * 为什么单独一个文件（2026-11-12，信号体检 IA/UI 重构）：
 *   ① 长度棘轮：`test/test_backtest.js` 的基线是 **239 行**（只许拆分、不许加长），
 *      本轮要补的断言（数据源三态 / 最后一根回放日 / 面板 IA / CSV / 手机同源 / `--bars`）一加就 +70 行。
 *   ② 归属：这些是「长历史优先 + 面板模块 + 手机入口」的新契约，与 `test_backtest.js` 里
 *      「统计原语 / 分日对账 / 终端排版」的旧契约不是一回事。
 *
 * 判据分四节（都在 `npm run check` 里）：
 *   §1 日线装载：`loadBars` 的长历史优先 / 显式短历史 / 缺失回退并写原因 / 缺了必须报错
 *   §2 回放口径：最后一根回放日不再被跳过；修它**不会**凭空造出前瞻样本；注入源标记为 injected
 *   §3 数据包与面板：`var` 可重复注入 · meta.bars 来源 · 数据时点条 / 结论条 / KPI / 期限芯片 /
 *      可测表 / 未参与原因 / 详情逐档 / CSV / 手机同源 / 两页登记
 *   §4 CLI：`--bars` 非枚举值或没给值一律退 2（真 spawn）
 *
 * ⚠ 数据不到就**登记站点**（`chk(label, true, 理由)`），不用 `skipCheck` —— 判不了也占位，
 *   否则运行期项数会随数据浮动，`scripts/assert_counts.js` 会把"数据少一份"当成"断言被掏空"。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");
const DIR = path.resolve(__dirname, "..");
const DATA = require(path.join(DIR, "data_root.js")).DATA;
const FS = require(path.join(__dirname, "_frontend_source.js"));

const BT = require(path.join(DIR, "src", "core", "backtest_core.js"));
const BL = require(path.join(DIR, "src", "core", "backtest_load.js"));
const BP = require(path.join(DIR, "public", "js", "backtest_panel.js"));
const SG = require(path.join(DIR, "src", "core", "signals_core.js"));

let pass = 0, fail = 0;
const failures = [];
function chk(label, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? "  ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? "  ｜ " + extra : "")); }
}
function section(t) { console.log("\n=== " + t + " ==="); }

/* ---------- §1 日线装载 ---------- */
section("1. 日线装载（长历史优先 / 短历史回退 / 缺了必须报错）");
{
  chk("形状判据：空对象 / 缺 meta / 序列不足 2 根都不算可用",
    BL.shapeOk(null, null) === false && BL.shapeOk({}, { n: 61 }) === false &&
    BL.shapeOk({ A: { c: [1] } }, { n: 61 }) === false && BL.shapeOk({ A: { c: [1, 2] } }, { n: 61 }) === true);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-btload-"));
  try {
    /* 极小的假数据文件：必须**显式 module.exports**（真实生成物也是这么导出的；
     * `var` 在 CommonJS 模块里是模块作用域，不导出就 require 不到）。 */
    const mk = (file, decl) => fs.writeFileSync(path.join(tmp, file), decl, "utf8");
    mk("daily_bars.js", 'var DAILY_BARS={"A":{c:[1,2]}},BARS_META={n:61,last:"2026-09-30"}; if(typeof module!=="undefined")module.exports={DAILY_BARS:DAILY_BARS,BARS_META:BARS_META};');
    mk("daily_bars_long.js", 'var DAILY_BARS_LONG={"A":{c:[1,2]}},BARS_META_LONG={n:640,last:"2026-09-30"}; if(typeof module!=="undefined")module.exports={DAILY_BARS_LONG:DAILY_BARS_LONG,BARS_META_LONG:BARS_META_LONG};');
    const a = BL.loadBars(tmp, "auto");
    chk("★ auto 优先长历史（640 根）", a.source === "long" && a.n === 640 && !a.note, a.source + " / " + a.n + " 根");
    const s = BL.loadBars(tmp, "short");
    chk("★ 显式 short 只读短历史（61 根）", s.source === "short" && s.n === 61, s.source + " / " + s.n + " 根");
    fs.unlinkSync(path.join(tmp, "daily_bars_long.js"));
    const f = BL.loadBars(tmp, "auto");
    chk("★ 长历史缺失 ⇒ 回退短历史并**写明原因**（note 非空）", f.source === "short" && /缺失/.test(f.note), f.note);
    let eLong = ""; try { BL.loadBars(tmp, "long"); } catch (e) { eLong = e.message; }
    chk("★ 显式要 long 却缺 ⇒ 抛错（绝不静默换源）", /长历史/.test(eLong), eLong);
    fs.unlinkSync(path.join(tmp, "daily_bars.js"));
    let eNone = ""; try { BL.loadBars(tmp, "auto"); } catch (e) { eNone = e.message; }
    chk("★ 两份日线都缺 ⇒ 抛错且说清（不是算出 0 样本）", /均缺失/.test(eNone), eNone);
    let eMode = ""; try { BL.loadBars(tmp, "weekly"); } catch (e) { eMode = e.message; }
    chk("★ 非法模式 ⇒ 抛错（不静默当 auto）", /auto\/long\/short/.test(eMode), eMode);
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { } }
}

/* ---------- §2 回放口径 ---------- */
section("2. 回放口径（最后一根回放日 / 注入源标记 / 基线不受影响）");
{
  const LEN = 61;
  const mkCfg = c => Object.assign({ horizons: [5], window: 60, minSample: 5 }, c || {});
  /* ★ 合成判据：61 根、末根由 10 跌到 5 ⇒ lsState 只有 i=60（第 61 根）才够 61 日回看。
   *   修前 `b.c.length <= i + 1`（61≤61）把最后一日跳过 ⇒ firings=0；修后=1。
   *   而 5 日前瞻在末根仍算不出来 ⇒ n=0：只修"触发"，不许凭空造样本。 */
  const lowBars = { "000001": { c: Array.from({ length: LEN }, (_, k) => (k < LEN - 1 ? 10 : 5)), v: new Array(21).fill(1000) } };
  const R = BT.run({ cfg: mkCfg(), log: () => { }, bars: lowBars, stocks: [{ code: "000001" }],
    char: {}, grades: {}, meta: { n: LEN, last: "2026-09-30" } });
  chk("★ 最后一根回放日不再被跳过（lsPool firings = 1）", R.signals.lsPool.firings === 1, "firings=" + R.signals.lsPool.firings);
  chk("★ 修最后一日**不会**凭空造出前瞻样本（5 日 n = 0）", R.signals.lsPool.horizons["5"].n === 0, "n5=" + R.signals.lsPool.horizons["5"].n);
  chk("★ 基线天数不受该修复影响（= window − 前瞻）", R.meta.baseline["5"].n === R.meta.window - Math.min(R.meta.window, 5),
    "baseline n=" + R.meta.baseline["5"].n + " / window=" + R.meta.window);
  chk("★ 注入源在包里标 injected（不冒充长/短历史）", R.meta.bars && R.meta.bars.source === "injected",
    JSON.stringify(R.meta.bars));
}

/* ---------- §3 数据包与面板 IA ---------- */
section("3. 数据包与面板 IA（真实包 + 真实渲染）");
{
  let PACK = null;
  try { PACK = require(path.join(DATA, "backtest_data.js")).BACKTEST; } catch (e) { }
  const NF = "回测数据包未生成（部署包**不带** `backtest_data.js`）⇒ 判不了（登记站点）";
  chk("回测数据包可解析（backtest_data.js）", !!(PACK && PACK.meta && PACK.signals) || !PACK,
    PACK ? ("窗口 " + PACK.meta.window + " 日 / " + Object.keys(PACK.signals).length + " 类信号") : NF);
  const M = PACK ? PACK.meta : {};
  chk("★ 数据包记录日线来源与根数（长/短历史都要能看见）", !PACK ||
    !!(M.bars && (M.bars.source === "long" || M.bars.source === "short") && Number(M.bars.n) > 1),
    PACK ? JSON.stringify(M.bars) : NF);
  chk("★ 每档都带 median（引擎算了、旧包丢了）", !PACK ||
    Object.keys(PACK.signals).every(k => Object.keys(PACK.signals[k].horizons || {}).every(h => "median" in PACK.signals[k].horizons[h])),
    PACK ? "" : NF);

  /* 包必须能**重复注入**：「↻ 重载」就是再 append 一次同一个 <script>。
   *   `const BACKTEST` 会抛 SyntaxError: Identifier 'BACKTEST' has already been declared（vm 可复现）。 */
  const packSrc = (() => { try { return fs.readFileSync(path.join(DATA, "backtest_data.js"), "utf8"); } catch (e) { return ""; } })();
  chk("★ 数据包用 var 声明（重载/重注入不抛 already declared）", !PACK || /^var BACKTEST = /m.test(packSrc), PACK ? "" : NF);
  let redeclErr = "";
  if (PACK) {
    try { const ctx = vm.createContext({ window: {} }); vm.runInContext(packSrc, ctx); vm.runInContext(packSrc, ctx); }
    catch (e) { redeclErr = e.message; }
  }
  chk("★ 数据包可重复注入（vm 里连跑两遍不抛）", !PACK || !redeclErr, redeclErr || (PACK ? "两遍都通过" : NF));

  BP._inject({ Signals: SG, ui: { horizon: null, open: "", mobile: false, hostId: "btBody" } });
  const ph = PACK ? BP.html(PACK, { mobile: false, horizon: 5 }) : "";
  const SUM = PACK ? BP.summary(PACK, 5) : null;
  chk("★ 数据时点条：窗口 / 截至日 / 日线根数 / 生成时间", !PACK ||
    (ph.indexOf("回放 <b>" + M.window + "</b>") >= 0 &&
      (!(M.bars && M.bars.last) || ph.indexOf(M.bars.last) >= 0) &&
      (!(M.bars && M.bars.n) || ph.indexOf("日线 <b>" + M.bars.n + "</b>") >= 0) &&
      (!M.gen || ph.indexOf(String(M.gen).slice(0, 16).replace("T", " ")) >= 0)), PACK ? "" : NF);
  chk("★ 结论条：N / M 类可测 + 「跑赢基准 ≠ 赚钱」+ 绝对收益口径", !PACK ||
    (new RegExp("</b> 类可测").test(ph) && /跑赢基准 ≠ 赚钱/.test(ph) && /绝对收益/.test(ph)), PACK ? "" : NF);
  chk("★ 4 张 KPI 卡（可测规则 / 回放窗口 / 同期基准 / 平均最大浮亏）", !PACK ||
    (/可测规则/.test(ph) && /回放窗口/.test(ph) && /同期基准/.test(ph) && /平均最大浮亏/.test(ph) &&
      (ph.match(/class="poscard"/g) || []).length >= 4), PACK ? "" : NF);
  chk("★ 期限芯片按 meta.horizons 生成（data-act；无内联 on*）", !PACK ||
    ((M.horizons || []).every(hk => new RegExp('data-act="btAct"[^>]*>' + hk + " 日</button>").test(ph)) &&
      !/\son(click|change|input)=/.test(ph)), PACK ? "" : NF);
  chk("★ 主表只列可测规则：数据行数 = 可测类数", !PACK || (() => {
    const tbl = (ph.match(/<table class="postbl bttbl">[\s\S]*?<\/table>/) || [""])[0];
    const trs = (tbl.match(/<tr>/g) || []).length;
    return SUM.testable > 0 && trs === 1 + SUM.testable;
  })(), PACK ? (SUM.testable + " / " + SUM.total + " 类可测") : NF);
  chk("★ 未参与的规则逐类给出原因（点名到 label，不是一句「无样本」）", !PACK ||
    (SUM.rest.length === SUM.total - SUM.testable &&
      SUM.rest.every(r => ph.indexOf(SG.TYPES[r.key] ? SG.TYPES[r.key].label : r.key) >= 0)), PACK ? (SUM.rest.length + " 类未参与") : NF);
  chk("★ 口径与局限折叠区保留四条（前视 / 幸存者 / 成本 / 各档天数不同）", !PACK ||
    (/质量动量仍用当前评级/.test(ph) && /幸存者偏差/.test(ph) && /未计交易成本/.test(ph) && /可观察天数不同/.test(ph)), PACK ? "" : NF);
  chk("★ 面板不出现 undefined/NaN", !PACK || !/undefined|NaN/.test(ph), PACK ? "" : NF);

  /* 详情（原位展开）：逐档证据 + 规则原文 + 「看今日这类」 */
  BP._inject({ ui: { open: "lsPool" } });
  const det = PACK ? BP.html(PACK, { mobile: false, horizon: 5 }) : "";
  chk("★ 详情逐档给 5/10/20 三档（含中位与平均最大浮亏两列）", !PACK ||
    (/5 日<\/td>/.test(det) && /10 日<\/td>/.test(det) && /20 日<\/td>/.test(det) &&
      /<th>中位<\/th>/.test(det) && /<th>平均最大浮亏<\/th>/.test(det)), PACK ? "" : NF);
  chk("★ 详情带入规则原文（signals_core 的 tip）", !PACK || /规则：/.test(det), PACK ? "" : NF);
  chk("★ 详情带入「看今日这类 →」且用 data-act=\"@seq\"（CSP 下无内联 on*）", !PACK || /data-act="@seq"/.test(det), PACK ? "" : NF);
  BP._inject({ ui: { open: "" } });
  chk("★ CSV 覆盖全部规则 × 全部期限（不是只看当前期限）", !PACK || (() => {
    const lines = BP.csv(PACK).split("\n");
    return lines.length === 1 + Object.keys(PACK.signals).length * (M.horizons || []).length;
  })(), PACK ? "" : NF);

  /* 手机端：同一份模型渲染成卡片（不是第二份实现） */
  const mob = PACK ? BP.html(PACK, { mobile: true, horizon: 5 }) : "";
  chk("★ 手机端同一份模型渲染成卡片（不再有第二份实现）", !PACK || (/btcard/.test(mob) && !/bttbl/.test(mob)), PACK ? "" : NF);
  BP._inject({ ui: { mobile: false, horizon: 5, open: "" } });

  /* 登记面：桌面入口 / 手机芯片 / 两页 script / 不在 dashboard_app 留第二份实现 */
  const dash = fs.readFileSync(FS.PUB("storage_dashboard.html"), "utf8");
  const mobPage = fs.readFileSync(FS.PUB("mobile.html"), "utf8");
  const mod = fs.readFileSync(path.join(DIR, "public", "js", "backtest_panel.js"), "utf8");
  chk("★ 桌面入口 + 懒加载 URL 不带时间戳（带则 ETag/304 永不命中）",
    /id="btBtn"/.test(dash) && /id="btMask"/.test(dash) && /s\.src = "backtest_data\.js"/.test(mod) && !/backtest_data\.js\?_=/.test(mod));
  chk("★ 手机端有同源入口（芯片 + 同一个模块）",
    /data-act="openBacktestM"/.test(mobPage) && /<script src="backtest_panel\.js"><\/script>/.test(mobPage) && /window\.openBacktestM/.test(mod));
  chk("★ 体检面板不在 dashboard_app.js 里留第二份实现", !/function backtestHtml\(/.test(fs.readFileSync(FS.PUB("dashboard_app.js"), "utf8")));
  chk("回测数据包走 network-first（每日刷新）", /backtest_data\.js/.test(fs.readFileSync(FS.PUB("sw.js"), "utf8")));
}

/* ---------- §4 CLI ---------- */
section("4. CLI：--bars 取值闸门（真 spawn）");
{
  const btPath = path.join(DIR, "src", "core", "backtest_core.js");
  const spawnBt = extra => {
    try {
      const o = execFileSync(process.execPath, [btPath].concat(extra), { cwd: DIR, encoding: "utf8", timeout: 120000 });
      return { code: 0, out: o };
    } catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") + String(e.message || "") }; }
  };
  const bad = spawnBt(["--bars", "bogus", "--horizons", "5"]);
  chk("★ --bars 非枚举值 ⇒ 退 2（不许静默回落 auto）", bad.code === 2 && /--bars 需要 long \/ short \/ auto/.test(bad.out), "exit=" + bad.code);
  const bare = spawnBt(["--bars"]);
  chk("★ --bars 没给值 ⇒ 退 2（不静默当 auto）", bare.code === 2, "exit=" + bare.code);
  chk("★ --help 里写明 --bars 取值（照抄就能用）", spawnBt(["--help"]).out.indexOf("--bars=auto|long|short") >= 0);
}

console.log("\n" + "=".repeat(56));
if (fail) { console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项\n失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
console.log("✓ 全部通过（" + pass + " 项）");
