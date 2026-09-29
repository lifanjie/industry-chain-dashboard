#!/usr/bin/env node
/* =============================================================================
 * test_data_state_counts.js — 「数据少一份 ⇒ 项数静默下降」的**常驻守卫**（N196）
 *
 * 为什么需要它：`scripts/assert_counts.js` 只把套件真跑**一遍**（本机数据**齐全**的那一次）取项数，
 *   而 N190（`test_cyq` 四个整段跳过 ⇒ 少跑 62 条）、N191（`loop_calendar`/`loop_ledger_facts` 崩）、
 *   N194（`test_futures` 缺产物整段跳过 ⇒ 112→110）这一整类**没有任何常驻守卫**：
 *   谁再写一次 `if (!fs.existsSync(<数据包>)) { skipCheck(...) }`，本机全绿、数据一缺就少跑几条，
 *   而运行期棘轮把"少跑"判成"断言被掏空" ⇒ 环路 R3 会**回滚真代码**。
 *
 * 判据：三个代表套件各跑两遍（子进程，项数由**套件自己**打印）——
 *   ① 本机数据根（现状） ② 只放 3 个**跟踪**数据文件的夹具根（`git ls-files data` = presets/us/futures）
 *   ⇒ 两态项数必须**逐个相等**、且都 exit 0。三套故意覆盖三种成因：`cyq`=整段跳过闸门、
 *   `loop_calendar`=运行期产物/交易日历、`futures`=`if/else` 闸门。代价实测 ≈1–2s（三套都很快）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const parseCount = require(path.join(ROOT, "scripts", "assert_counts.js")).parseCount;   /* 解析器只有一份 */
const SUITES = ["test/test_cyq.js", "test/test_loop_calendar.js", "test/test_futures.js"];
let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };
function runSuite(rel, env) {
  try { return { code: 0, out: execFileSync(process.execPath, [rel], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26, env: env || process.env }) }; }
  catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
}
/* 夹具根：「数据未生成」的最小可信状态 —— 只有随版本走的 3 个数据文件 + 空目录 */
const bare = fs.mkdtempSync(path.join(os.tmpdir(), "dschk-"));
["presets.js", "us_data.js", "futures_data.js"].forEach(f => { try { fs.copyFileSync(path.join(ROOT, "data", f), path.join(bare, f)); } catch (e) { } });
["history", "cross", "news", "sentiment"].forEach(d => fs.mkdirSync(path.join(bare, d), { recursive: true }));
console.log("=== 数据状态与运行期项数（N196）===");
console.log("夹具根（数据未生成）：" + bare);
SUITES.forEach(s => {
  const full = runSuite(s, null), b = runSuite(s, Object.assign({}, process.env, { DSH_DATA_DIR: bare }));
  const nf = parseCount(full.out), nb = parseCount(b.out);
  chk("★ N196：" + s + " 在「数据未生成」下**项数不变**且两态都 exit 0（" + nf + " 项）",
    full.code === 0 && b.code === 0 && nf != null && nf === nb,
    "齐全 exit " + full.code + " / " + (nf == null ? "解析不出" : nf + " 项") + " · 夹具 exit " + b.code + " / " + (nb == null ? "解析不出" : nb + " 项"));
});
const absent = ["daily_bars.js", "daily_bars_long.js", "cyq_data.js", "futures_bars.js", "picks_data.js"].filter(f => !fs.existsSync(path.join(bare, f)));
chk("★ N196 负向（夹具不许空转）：夹具根里至少 **2 个**当天生成物确实不在", absent.length >= 2, "缺 " + absent.length + " 个：" + absent.join("、"));
fs.rmSync(bare, { recursive: true, force: true });
console.log("\n========================================================");
if (fail) { console.log("✗ 失败 " + fail + " 项（通过 " + pass + " 项）"); process.exit(1); }
console.log("✓ 通过 " + pass + " 项（全部通过）");
