/* =============================================================================
 * cli_flags.js — CLI 入口的**入参闸门**（唯一实现）：`--help` 退 0、**未知标志退 2**，都在"做任何事之前"
 *
 * 为什么必须有它（同一族实测两起，代价一次比一次真实）：
 *   · N232：`close_chain.js --only=`（显式空值）被当成"不过滤" ⇒ **静默跑了整条收盘链**（链尾 `alerts` 会真推送）；
 *   · N245：`history_backfill.js --help` 被静默忽略 ⇒ 直接跑了**整套上游回填**（3 个存档日 / ~270 次请求写盘）。
 *   ⇒ 规矩：**不认识的参数一律拒绝**，绝不"尽力而为"；`--help` 永远是最先被认出来的那个。
 *   ⇒ 运维 agent（无人值守的那位）最需要的正是这条：**拼错一个字母就要立刻停住、报用法**，
 *     而不是照旧跑一件"看起来像我要的、其实是别的事"的活。
 *
 * 用法（调用方把它放在"读 argv 之后、做任何事之前"）：
 *     const CF = require("../shared/cli_flags.js");
 *     const g = CF.apply(process.argv.slice(2), KNOWN, "用法：node x.js [--dry] …");
 *     if (g.exit !== null) process.exit(g.exit);        // 0 = --help / 2 = 未知标志（用法已打印）
 * 兼容两种写法：`--x=v` 与 `--x v`（判定只看 `=` 左边，别名的重复由调用方自理）。
 * ==========================================================================*/
"use strict";

/** 纯函数：只判定、不打印、不退出（便于单测）。
 *  @param {string[]} argv `process.argv.slice(2)`
 *  @param {string[]} known 该脚本认识的全部标志（含 `--help` 也行，这里会额外认 `-h`）
 *  @param {string} usage 用法文本（`apply()` 打印它）
 *  @returns {{exit:(number|null), bad:string[], help:boolean}} `exit` 非 null ⇒ 调用方**立刻退出**（此前不做事） */
function checkFlags(argv, known, usage) {
  const args = (argv || []).map(String), k = known || [];
  const help = args.indexOf("--help") >= 0 || args.indexOf("-h") >= 0;
  if (help) return { exit: 0, bad: [], help: true, usage: usage || "" };
  const bad = args.filter(a => a.length > 1 && a[0] === "-" && k.indexOf(a.split("=")[0]) < 0);
  if (bad.length) return { exit: 2, bad: bad, help: false, usage: usage || "" };
  return { exit: null, bad: [], help: false, usage: usage || "" };
}

/** 判定 + 打印（`--help` 走 stdout，拒绝走 stderr）。**不自己退出** —— 调用方决定怎么退（通常是 `process.exit`）。 */
function apply(argv, known, usage) {
  const r = checkFlags(argv, known, usage);
  if (r.exit === null) return r;
  if (r.exit === 0) console.log(r.usage);
  else console.error(r.usage + "\n  ⚠ 不认识的参数：" + r.bad.join("、") + "（**绝不静默忽略**：静默忽略 = 照跑一件别的事）");
  return r;
}

/* =============================================================================
 * ★ N381：**取值的唯一实现**（`--x=v` 与 `--x v` 都认）。
 *
 * 为什么必须放在这里（2026-10-03 实测，代价是**真起了一个 DSH 会话**）：`checkFlags` 早就写着"兼容两种写法"
 *   （第 28 行按 `a.split("=")[0]` 认标志），但**取值**没有共用实现 ⇒ 两个工具各自抄了一份 `val()`，
 *   而两份都写成"先 `args.indexOf(name)`、`=` 只在**精确命中之后**才当兜底"：
 *       `--dsh-exe=<路径>` ⇒ `indexOf("--dsh-exe")` = **-1** ⇒ 返回默认值 ⇒ **静默回落成默认 exe**
 *   ⇒ 我用 `--dsh-exe=<假的 node.exe>` 想验"交接工具真能跑"，实际每次都起了**真的** DSH headless
 *   （连 `--timeout-min=1` 也一起被忽略、回落到 45 分钟）。表现是"命令挂住不返回"——查了半天才定位到"参数没被认"。
 *   这条与 R12（数值参数不许静默回落默认值）是同一族，只是入口在"参数的**写法**"上。
 *
 * 取值顺序：**`--x=v` 优先**（与 `scripts/loop.js` 既有的 `VAL()` 同口径），否则取紧邻的位置参数；
 *   ⚠ 紧邻参数以 `-` 开头时**不当值**（否则 `--x --y` 会把 `--y` 吃成 x 的值）；都没有 ⇒ `def`。
 * ==========================================================================*/
function value(argv, name, def) {
  const args = (argv || []).map(String);
  const eq = args.filter(a => a.indexOf(name + "=") === 0)[0];
  if (eq != null) return eq.slice(String(name).length + 1);
  const i = args.indexOf(name);
  const nxt = i >= 0 ? args[i + 1] : undefined;
  return nxt != null && nxt[0] !== "-" ? nxt : (def === undefined ? null : def);
}

/** 这个标志**出现过**没有（`--x=v` 与 `--x v` 都算 —— 与 `value()` 同一口径，别在两处各自判断）。 */
function has(argv, name) {
  const args = (argv || []).map(String);
  return args.some(a => a === name || a.indexOf(name + "=") === 0);
}

/** **显式给了空值**的标志（`--x=`），按给定顺序返回标志名。
 *  为什么要单列：`--x=` 与"没给 `--x`"在 `value()` 眼里都得到默认值 ⇒ 又一次**静默回落**
 *  （R12 / N232 的同一课：`close_chain --only=` 曾被当成"不过滤"⇒ 静默跑了整条链）。
 *  调用方应当**拒绝**（exit 2），而不是照跑一件"看起来像我要的、其实是别的事"的活。 */
function emptyValued(argv, names) {
  const args = (argv || []).map(String);
  return (names || []).filter(n => args.indexOf(n + "=") >= 0);
}

module.exports = { checkFlags, apply, value, has, emptyValued };
