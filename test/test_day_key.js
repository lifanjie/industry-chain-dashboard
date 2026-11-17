#!/usr/bin/env node
/* =============================================================================
 * test_day_key.js — 「日期键」唯一实现：与旧内联实现**逐字对拍** + 边界 + 本地口径
 *
 * 为什么有这条（2026-10-04 实测）：三个逐日存档（`news/` `cross/` `sentiment/`）各自内联写了一遍
 *   日期算术，`news_archive` 还多一份"去横线/去斜杠/取前 8 位"的归一化；而全仓另有 24 处在做同一件事，
 *   **四态各不相同**（其中 `toISOString()` 那几处是 **UTC**，跨日本地/UTC 差一天）。
 *   现在统一到 `day_key.js`。本套件钉住"换实现没有改口径"。
 * 判据：① 旧 `dstr`（Date 版）与 `tz.ymdCompact` 逐字一致（跨年/个位月日/闰日/年末年末）；
 *   ② 旧 `ymd`（字符串版）与 `day_key.compactOf` 逐字一致（含 `2026/10/04`、`2026-1-4`、非法串）；
 *   ③ **本地口径**：结果等于本机本地日期，而不是 UTC 日期；
 *   ④ 失败不抛（旧 `dstr` 喂字符串会抛）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const fs = require("fs");   /* ★ C5 守卫节要扫源码 */

const DIR = path.resolve(__dirname, "..");
const TZ = require(path.join(DIR, "src", "shared", "tz.js"));
const DK = require(path.join(DIR, "src", "shared", "day_key.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
console.log("=== 「日期键」唯一实现：与旧实现逐字对拍 + 边界 ===\n");

/* 旧实现（**照抄**换掉之前那三处的代码） */
const oldDstr = d => { const x = d || new Date(); return x.getFullYear() + String(x.getMonth() + 1).padStart(2, "0") + String(x.getDate()).padStart(2, "0"); };
const oldYmd = s => { const t = String(s == null ? "" : s).replace(/-/g, "").replace(/\//g, "").slice(0, 8); return /^\d{8}$/.test(t) ? t : null; };

/* ① Date 版对拍（边界：个位月日 / 年末 / 年初 / 闰日 / 跨年午夜） */
const ds = [
  ["今天", undefined], ["2026-10-04T23:59:59", new Date("2026-10-04T23:59:59")],
  ["个位月日 2026-03-07", new Date("2026-03-07T12:00:00")], ["年初 2026-01-01T00:30", new Date("2026-01-01T00:30:00")],
  ["年末 2026-12-31T23:30", new Date("2026-12-31T23:30:00")], ["闰日 2028-02-29", new Date("2028-02-29T10:00:00")],
];
const badD = ds.filter(([, d]) => oldDstr(d) !== TZ.ymdCompact(d));
chk("① 旧 `dstr` 与 `tz.ymdCompact` **逐字一致**（" + ds.length + " 个边界用例）",
  badD.length === 0, badD.map(([n]) => n).join("；") || ds.map(([, d]) => oldDstr(d)).join(" "));

/* ② 字符串版对拍（含斜杠写法、非补零、非法串） */
const ss = [["undefined", undefined], ["null", null], ["空串", ""], ["ISO 日", "2026-10-04"], ["紧凑", "20261004"],
  ["斜杠", "2026/10/04"], ["带时间", "2026-10-04T12:00:00"], ["非补零", "2026-1-4"], ["非法", "abc"]];
const badS = ss.filter(([, s]) => oldYmd(s) !== DK.compactOf(s));
chk("② 旧 `ymd` 与 `day_key.compactOf` **逐字一致**（" + ss.length + " 个用例，含斜杠/非补零/非法）",
  badS.length === 0, badS.map(([n]) => n).join("；") || "全等");

/* ③ 本地口径：结果 = **本机本地**日期（不是 UTC）。用一个"本地与 UTC 必然不同"的构造来钉：
 *    取当前时刻，若本地日与 UTC 日不同，则断言取的是本地那个；相同则断言"至少等于本地日"。 */
const now = new Date();
const localYmd = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
const utcYmd = now.toISOString().slice(0, 10).replace(/-/g, "");
const got = TZ.ymdCompact(now);
chk("③ **本地口径**（不是 UTC）：取的是本地日期" + (localYmd !== utcYmd ? "，且此刻它确实与 UTC 日不同" : "（此刻本地与 UTC 同日，只能验相等）"),
  got === localYmd, "本地 " + localYmd + " · UTC " + utcYmd + " · 实得 " + got);

/* ④ 失败不抛：旧 `dstr` 喂字符串会抛 `getFullYear is not a function`，新实现必须安全 */
let threw = null, safe = null;
try { oldDstr("2026-10-04"); } catch (e) { threw = e.message.slice(0, 40); }
try { safe = TZ.ymdCompact("2026-10-04"); } catch (e) { safe = "抛了：" + e.message; }
chk("④ ★ 旧 `dstr` 喂字符串**会抛**、新实现**不抛**（并把字符串当日期解析）",
  !!threw && safe === "20261004", "旧：" + (threw || "没抛？") + " · 新：" + safe);

/* ⑤ 非法输入返回空串/null 而不是抛（调用方能自己走"没有这一天"的分支） */
chk("⑤ 非法/空输入不抛：`ymdCompact('abc') === \"\"`、`compactOf('abc') === null`",
  TZ.ymdCompact("abc") === "" && DK.compactOf("abc") === null && DK.ymdCompact(undefined).length === 8,
  "ymdCompact('abc')=" + JSON.stringify(TZ.ymdCompact("abc")) + " · compactOf('abc')=" + JSON.stringify(DK.compactOf("abc")));

/* ⑥ ★ C5（2026-11-17）：addDays 日历平移（UTC 锚）向量 + 垄断/接线守卫 */
chk("⑥ addDays 跨月/跨年/闰年逐值", DK.addDays("20261117", -17) === "20261031" && DK.addDays("20260101", -1) === "20251231" &&
  DK.addDays("20240228", 1) === "20240229" && DK.addDays("20260228", 1) === "20260301",
  [DK.addDays("20261117", -17), DK.addDays("20260101", -1), DK.addDays("20240228", 1), DK.addDays("20260228", 1)].join(" "));
chk("⑥ addDays 坏输入返回空串不抛", DK.addDays("abc", 1) === "" && DK.addDays("20261117", "x") === "" && DK.addDays(null, 1) === "");
{
  const STRIP6 = require(path.join(__dirname, "_frontend_source.js")).stripComments;
  const files6 = [];
  const walk6 = d => fs.readdirSync(path.join(DIR, d), { withFileTypes: true }).forEach(e => {
    if (e.isDirectory()) walk6(path.join(d, e.name)); else if (/\.js$/.test(e.name)) files6.push(path.join(d, e.name));
  });
  ["src", "scripts", "tools"].forEach(walk6);
  files6.push("server.js");
  /* 按行判（`Date.UTC(…slice(0,4)…)` 内层括号会截断 [^)]* 那种写法 ⇒ 恒空=空转守卫） */
  const h6 = files6.filter(f => STRIP6(fs.readFileSync(path.join(DIR, f), "utf8")).split("\n").some(l => /Date\.UTC\(.*\*\s*86400000/.test(l)))
    .map(f => f.split(path.sep).join("/"));
  chk("⑥ ★ UTC 锚日历平移只许住在 day_key.js（news_scan 旧拷贝已除）", h6.length === 1 && h6[0] === "src/shared/day_key.js", h6.join(",") || "（无？）");
  const cons6 = ["src/fetch/news_scan.js", "src/core/backtest_core.js", "src/core/picks_load.js"];
  const n6 = cons6.map(f => (STRIP6(fs.readFileSync(path.join(DIR, f), "utf8")).match(/addDays\(/g) || []).length);
  chk("⑥ ★ 三个消费方都走 addDays（靶子数守卫）", n6.every(n => n >= 1), cons6.map((f, i) => f.split("/").pop() + "×" + n6[i]).join(" "));
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：对拍 2 · 本地口径 1 · 失败分支 2 · C5 平移 4）"));
process.exit(fail ? 1 : 0);
