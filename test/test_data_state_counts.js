#!/usr/bin/env node
/* =============================================================================
 * test_data_state_counts.js — 「数据少一份 ⇒ 项数静默下降」的**常驻守卫**（N196 + N197）
 *
 * 为什么需要它：`scripts/assert_counts.js` 只把套件真跑**一遍**（本机数据**齐全**的那一次）取项数，
 *   而 N190（`test_cyq` 四个整段跳过 ⇒ 少跑 62 条）、N191（`loop_calendar`/`loop_ledger_facts` 崩）、
 *   N194（`test_futures` 缺产物整段跳过 ⇒ 112→110）这一整类**没有任何常驻守卫**：
 *   谁再写一次 `if (!fs.existsSync(<数据包>)) { skipCheck(...) }`，本机全绿、数据一缺就少跑几条，
 *   而运行期棘轮把"少跑"判成"断言被掏空" ⇒ 环路 R3 会**回滚真代码**。
 *
 * 判据：三个代表套件各跑 **3 遍**（子进程，项数由**套件自己**打印），三态必须**逐个相等**且都 exit 0 ——
 *   ① 本机数据根（现状）
 *   ② **未生成口径**：只放 3 个**跟踪**数据文件（`git ls-files data` = presets/us/futures）+ 空目录
 *   ③ **部署/slim 口径**：只放 `pack_deploy.DATA` 里 `data/` 下的那些文件（＝部署包口径、缺 RUNTIME_OPTIONAL/
 *      BACKEND_DATA）—— 这正是 N190 实测到的那个状态（`test_cyq` 197→159）
 * 三套故意覆盖三种成因：`cyq`=整段跳过闸门 · `loop_calendar`=运行期产物/交易日历 · `futures`=`if/else` 闸门。
 * 第四套 `dashboard`（★ N205 加入，此前"要先拆文件/分档"才敢收）：它是**最大的**那套（554 个断言站点 /
 *   519 项），原来在三态下分别表现为 ① 未生成＝**崩**（`ENOENT … fin_data.js`）② 部署口径＝514 项（`history/` 那 5 条整段消失）。
 *   分档 + 「判不了也登记站点」改完之后三态都是 **519 项 / exit 0**（本脚本就是它的常驻守卫）。
 * 第五套 `ai`（★ N207 加入）：原来未生成＝**崩**、部署口径＝82 项（`ctx.calendar` / `flows_long` 两段 `skipCheck`）
 *   ⇒ 现在三态都是 **87 项 / exit 0**（`g(cond, CTX_NF)` 闸门 + 逐条登记）。
 * 代价实测 ≈4s → **≈18s**（五套都很快；仍不追求全量 —— 剩下的套件要么本来就与数据无关，要么先得分档）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const parseCount = require(path.join(ROOT, "scripts", "assert_counts.js")).parseCount;   /* 解析器只有一份 */
const SUITES = ["test/test_cyq.js", "test/test_loop_calendar.js", "test/test_futures.js", "test/test_dashboard.js", "test/test_ai.js"];
let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };
function runSuite(rel, env) {
  try { return { code: 0, out: execFileSync(process.execPath, [rel], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26, env: env || process.env }) }; }
  catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
}
/** 造一个"数据不全"的数据根：`files` 从本仓 `data/` 拷贝（缺的就空着），外加几个空目录 */
function fixture(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dschk-"));
  files.forEach(f => { try { fs.copyFileSync(path.join(ROOT, "data", f), path.join(d, f)); } catch (e) { } });
  ["history", "cross", "news", "sentiment"].forEach(x => fs.mkdirSync(path.join(d, x), { recursive: true }));
  return d;
}
const bare = fixture(["presets.js", "us_data.js", "futures_data.js"]);
/* ★ N197：部署包口径 —— 清单的唯一真相源是 `pack_deploy` 的 DATA（别再手抄一份） */
const slimFiles = (require(path.join(ROOT, "tools", "pack_deploy.js")).DATA || [])
  .filter(f => f.indexOf("data/") === 0).map(f => f.slice(5));
const slim = fixture(slimFiles);
console.log("=== 数据状态与运行期项数（N196/N197）===");
console.log("② 未生成口径：" + bare + "（" + fs.readdirSync(bare).filter(f => /\.js$/.test(f)).length + " 个数据文件）");
console.log("③ 部署/slim 口径：" + slim + "（" + fs.readdirSync(slim).filter(f => /\.js$/.test(f)).length + " 个数据文件）");
SUITES.forEach(s => {
  const full = runSuite(s, null);
  const nf = parseCount(full.out);
  const rows = [["②未生成", bare], ["③部署口径", slim]].map(([name, dir]) => {
    const r = runSuite(s, Object.assign({}, process.env, { DSH_DATA_DIR: dir }));
    return { name, code: r.code, n: parseCount(r.out) };
  });
  chk("★ N196/N197：" + s + " 在两种「数据不全」下**项数都不变**且三态都 exit 0（" + nf + " 项）",
    full.code === 0 && rows.every(r => r.code === 0 && r.n != null && r.n === nf),
    "本机 " + nf + " 项/exit " + full.code + " · " + rows.map(r => r.name + " " + (r.n == null ? "解析不出" : r.n + " 项") + "/exit " + r.code).join(" · "));
});
/* ★ N206 常驻守卫（静态，零额外耗时）：**读"真数据"的套件只许有一个数据根**。
 *   崩过的那一版 `test_loop_ledger_facts.js` 是：台账读 `path.join(ROOT,"data")`，日历却 `TD.dates()` 不带根
 *   （`trading_days` 的默认根跟着 `DSH_DATA_DIR` 走）⇒ 夹具口径下"台账在、日历不在" ⇒ 先索引后判空 ⇒ 整套件崩。
 *   判据扫**目标文件源码**（剥注释 + 剥字符串字面量 ⇒ 只看真代码），负向对照喂崩过的写法必须命中。 */
const rootScan = src => {
  const s = String(src).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''").replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
  /* ⚠ 判据里**不许出现字符串字面量**：上面把 `"data"` 剥成了 `""`，写 `path.join(ROOT, "data")` 永远匹配不上
   *   （实测第一版就是这么假红的）⇒ 只认「有没有参数 / 前缀对不对」这种形状判据。 */
  return { 无根dates: (s.match(/TD\.dates\(\s*\)/g) || []).length, 带根dates: (s.match(/TD\.dates\([^)]/g) || []).length, 带根load: (s.match(/TD\.load\(false,\s*path\.join\(ROOT,/g) || []).length, 台账带根: /readFileSync\(path\.join\(ROOT,/.test(s) };
};
const lfScan = rootScan(fs.readFileSync(path.join(ROOT, "test", "test_loop_ledger_facts.js"), "utf8"));
chk("★ N206：`test_loop_ledger_facts.js` 读真数据只用**一个根**（台账与日历都带 `ROOT/data` 这个根；不带根参数的 `dates()` 一处都不许有）",
  lfScan.无根dates === 0 && lfScan.带根dates >= 2 && lfScan.带根load >= 2 && lfScan.台账带根, JSON.stringify(lfScan));
const badScan = rootScan('const a = TD.dates();\nconst b = TD.load(false, path.join(ROOT, "data"));\n/* 注释里的 TD.dates(path.join(ROOT, "data")) 不该被计数 */');
chk("★ N206 负向对照：同一个判据对「崩过的写法」确实报警（无根 `dates()` 1 处、带根 0 处，且注释不计数）",
  badScan.无根dates === 1 && badScan.带根dates === 0 && badScan.带根load === 1, JSON.stringify(badScan));
const absent = f => ["cyq_trend.js", "cyq_hist.js", "cyq_bars_long.js", "daily_bars_long.js", "picks_data.js"].filter(x => !fs.existsSync(path.join(f, x)));
const aBare = absent(bare), aSlim = absent(slim);
chk("★ N196 负向（夹具不许空转）：两个夹具都确实缺**运行时生成物**（未生成口径缺 ≥2、部署口径缺 ≥2）",
  aBare.length >= 2 && aSlim.length >= 2, "②缺 " + aBare.length + " 个[" + aBare.join("、") + "] · ③缺 " + aSlim.length + " 个[" + aSlim.join("、") + "]");
chk("★ N197（口径真的不同）：部署口径比未生成口径**多**文件（否则这一格与 ② 重复、等于没测）",
  slimFiles.length > 3, "③ 拷贝 " + slimFiles.length + " 个 / ② 3 个");
fs.rmSync(bare, { recursive: true, force: true }); fs.rmSync(slim, { recursive: true, force: true });
console.log("\n========================================================");
if (fail) { console.log("✗ 失败 " + fail + " 项（通过 " + pass + " 项）"); process.exit(1); }
console.log("✓ 通过 " + pass + " 项（全部通过）");
