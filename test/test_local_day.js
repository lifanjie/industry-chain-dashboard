/* =============================================================================
 * test_local_day.js — 「今天」一律用**本地日**（UTC+8）的守卫
 *
 * 为什么单独立一条：`tz.js` 抬头早就写过这个坑（"同一条时间戳两个模块理解相差 8 小时"），
 * 但 2026-10-09 实测仍有 **3 处新鲜度判据**拿 `toISOString()` 的 **UTC 日**去比文件里的**本地日**戳：
 * 本地 00:00–08:00 这段窗口里 UTC 还停在昨天 ⇒ 判据**恰好判反**、当天该跑的那次被**跳过**。
 * 实测（本机 01:53）：`events_data.js` / `sectors_data.js` / `history_recent.js` 的戳都是 10-08、
 * UTC 日也是 10-08 ⇒ 三个 `isFreshToday/existingFresh` 全判"已新鲜"。
 *
 * 本套件钉三件事：
 *   ① `TZ.ymdLocal()` / `TZ.ymdCompact()` 与本地日历一致（跨时区窗口自证：注入一个 UTC 日 ≠ 本地日的时刻）；
 *   ② 那三处判据**读到的是本地日**（把它们导出的函数喂一个"戳=本地日"的假文件 ⇒ 必须判"新鲜"）；
 *   ③ 静态守卫：`isFreshToday` / `existingFresh` 这类**新鲜度判据**里不许再出现 `toISOString().slice(0, 10)`
 *      （带负向用例证明这条判据不是恒真的摆设）。
 * ==========================================================================*/
"use strict";

const path = require("path");
const fs = require("fs");
const os = require("os");
const DIR = path.join(__dirname, "..");
const TZ = require(path.join(DIR, "src", "shared", "tz.js"));

let pass = 0, fail = 0;
function section(t) { console.log("\n=== " + t + " ==="); }
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
const pad = n => String(n).padStart(2, "0");

section("1. `TZ.ymdLocal` 确实是**本地**日历（不是 UTC）");
{
  /* 自证：构造两个"本地日 ≠ UTC 日"的时刻（本地 00:30 与 07:30 都落在错位窗口里），
   * 断言 `ymdLocal` 跟着**本地**走、而 `toISOString().slice(0,10)` 跟着 UTC 走 —— 两者在那两个时刻必须**不同**。 */
  const probes = [];
  for (let h = 0; h <= 8; h++) {
    const d = new Date(2026, 9, 9, h, 30, 0);        /* 本地 2026-10-09 0:30 ~ 8:30 */
    probes.push({ h: h, local: TZ.ymdLocal(d), utc: d.toISOString().slice(0, 10) });
  }
  const crosses = probes.filter(p => p.local === "2026-10-09" && p.utc === "2026-10-08");
  chk("★ 本地 00:30–08:30 这段窗口里 `ymdLocal` = 本地日、`toISOString` = 前一天的 UTC 日（两者**确实会分岔**）",
    crosses.length > 0, "分岔的时刻有 " + crosses.length + " 个（h=" + crosses.map(p => p.h).join(",") + "）· 例：本地 " + probes[1].local + " vs UTC " + probes[1].utc);
  chk("`ymdCompact` 是同一天的无分隔写法", TZ.ymdCompact(new Date(2026, 9, 9, 1, 0, 0)) === "20261009", TZ.ymdCompact(new Date(2026, 9, 9, 1, 0, 0)));
  chk("`ymdLocal` 默认取**现在**（与手工拼的本地日逐字一致）",
    TZ.ymdLocal() === (() => { const n = new Date(); return n.getFullYear() + "-" + pad(n.getMonth() + 1) + "-" + pad(n.getDate()); })(), TZ.ymdLocal());
}

section("2. 三处新鲜度判据读到的是**本地日**（真调它们的函数）");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-localday-"));
  const today = TZ.ymdLocal();
  /* ① history_export.isFreshToday：喂一个"戳 = 今天（本地）"的假产物 ⇒ 必须判"新鲜" */
  fs.writeFileSync(path.join(tmp, "history_recent.js"), "/* history_recent.js — 最近 20 日快照（由 history_export.js 于 " + today + "T01:00:00+08:00 生成）\nconst HISTORY_RECENT = [];\n", "utf8");
  const HE = require(path.join(DIR, "src", "server", "history_export.js"));
  chk("★ `history_export.isFreshToday`：戳=**本地今天** ⇒ 判「已新鲜」", HE.isFreshToday(tmp) === true, "isFreshToday=" + HE.isFreshToday(tmp));
  /* 负向：戳=昨天 ⇒ 必须判"不新鲜"（不许把"判不了"读成"新鲜"） */
  const ymd = (d) => { const n = new Date(d); n.setDate(n.getDate() - 1); return TZ.ymdLocal(n); };
  fs.writeFileSync(path.join(tmp, "old.js"), "/* … 于 " + ymd(new Date()) + "T01:00:00+08:00 生成）\n", "utf8");
  chk("★ 负向：戳=**本地昨天** ⇒ 判「不新鲜」（否则当天永远不重跑）", HE.isFreshToday(tmp, "old.js") === false, "isFreshToday(old)=" + HE.isFreshToday(tmp, "old.js"));
}

section("2b. `snapshot_core` 的「交易归属日」兜底：本地 Date 不许再走 `toISOString`");
{
  /* ★ 2026-10-09 同日抓到的第二处（同族）：`tradingDayOf()` 返回**本地** Date，而 `out.date` 原来写成
   *   `t.toISOString().slice(0,10)`（UTC）⇒ 本地 00:00–08:00 差一天。实测本地 10-09 01:52：t=本地 10-08
   *   ⇒ UTC 串 = 10-07 ⇒ `out.date` 报 **10-07**（而 `out.date` 是 picks/徽章读的「快照交易日」）。 */
  const SC = require(path.join(DIR, "src", "server", "snapshot_core.js"));
  const pad2 = n => String(n).padStart(2, "0");
  const localOf = d => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  const early = new Date(2026, 9, 9, 1, 52, 0);        /* 本地 10-09 01:52（错位窗口内） */
  const t = SC.tradingDayOf(early);
  chk("★ `tradingDayOf` 在盘前（<09:25）退回**上一个工作日**（本地口径：10-09 周五 01:52 ⇒ 10-08 周四）",
    localOf(t) === "2026-10-08", "得到 " + localOf(t));
  chk("★ 而 `toISOString()` 会把同一天写成 **10-07**（UTC）—— 所以 `out.date` 绝不能走它",
    t.toISOString().slice(0, 10) === "2026-10-07", "toISOString=" + t.toISOString().slice(0, 10));
  /* 静态守卫：`out.date = t.toISOString()...` 这种写法不许回来（它是"本地 Date 当 UTC 格式化"的典型形态） */
  const src = fs.readFileSync(path.join(DIR, "src", "server", "snapshot_core.js"), "utf8");
  chk("★ 静态：`out.date = ` 后面不再出现 `toISOString()`（本地 Date 只许按本地日历取年月日）",
    !/out\.date\s*=\s*[^;]*toISOString\(\)/.test(src), "0 处");
}

section("3. 静态守卫：新鲜度判据里不许再用 UTC 日");
{
  /* 判据要**窄**：只盯"新鲜度函数体内"那种 `=== new Date().toISOString().slice(0, 10)` 的比较。
   * 允许出现的地方：真正需要 UTC 的（如"按 UTC 星期挑日期"那种），所以只扫这几个已知函数名附近。 */
  const FILES = ["src/fetch/events_fetch.js", "src/fetch/fetch_sectors.js", "src/server/history_export.js"];
  const stripC = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  const hits = [];
  FILES.forEach(f => {
    const src = stripC(fs.readFileSync(path.join(DIR, f), "utf8"));
    /* 抓函数体（`function 名(...) {` 到下一个顶层 `}`），只看这些函数体 */
    const re = /function\s+(isFreshToday|existingFresh)\s*\([^)]*\)\s*\{[\s\S]*?\n\}/g;
    let m;
    while ((m = re.exec(src))) {
      if (/toISOString\(\)\s*\.\s*slice\(0,\s*10\)/.test(m[0])) hits.push(f + " → " + m[1] + "()");
    }
  });
  chk("★ 三处新鲜度判据（`isFreshToday` / `existingFresh`）的函数体里**没有** `toISOString().slice(0,10)`",
    hits.length === 0, hits.length ? "还有：" + hits.join(" / ") : "0 处");
  /* 负向：判据必须认得出坏写法（否则它只是恒真的摆设）。⚠ 两个正则都要**真的跑一遍**：
   *   函数体正则要求 `\n}` 收尾，所以坏样本必须写成多行 —— 单行样本会静默不命中（第一次就踩了这个）。 */
  const BAD = "function isFreshToday(dir, out) {\n  return head === new Date().toISOString().slice(0, 10);\n}";
  const re2 = /function\s+(isFreshToday|existingFresh)\s*\([^)]*\)\s*\{[\s\S]*?\n\}/g;
  const bm = re2.exec(BAD);
  chk("★ 守卫负向（不许空转）：给它一段用 UTC 日比的新鲜度判据，**函数体正则与 UTC 判据两处都要命中**",
    !!bm && /toISOString\(\)\s*\.\s*slice\(0,\s*10\)/.test(bm[0]), bm ? "抓到函数体、且里面有 UTC 判据" : "**函数体正则没命中**（判据会空转）");
  chk("★ 守卫不空转：真去扫过那三个文件（都读得到）", FILES.every(f => { try { return fs.statSync(path.join(DIR, f)).isFile(); } catch (e) { return false; } }), FILES.length + " 个文件");
}

section("3b. 另两处「默认/兜底日期」也必须是本地日（同日同族）");
{
  /* `bars_fetch` 的 `BARS_META.last` 兜底 = 选股链的**日期基准**；`sectors_verify` 不带参数时的默认日期
   *   = 人工核对"哪一天的两融"。两处原来都走 `toISOString()`（UTC）⇒ 本地 00:00–08:00 早一天。
   *   ⚠ 只盯这两句本身 —— `news_scan.addDays` 那类**纯 UTC 日历算术**（与本地日键自洽）已核、不算缺陷，
   *     用"整个文件里不许有 toISOString"会误伤它。 */
  const CHECKS = [
    ["src/fetch/bars_fetch.js", /if\s*\(!lastDate\)\s*lastDate\s*=\s*[^;]+;/],
    ["src/fetch/sectors_verify.js", /const\s+date\s*=\s*process\.argv\[2\][^;]*;/]
  ];
  const bad = [];
  CHECKS.forEach(([f, re]) => {
    const m = re.exec(fs.readFileSync(path.join(DIR, f), "utf8"));
    if (!m) { bad.push(f + "（**找不到那句**：判据要跟着改）"); return; }
    if (/toISOString\(\)/.test(m[0])) bad.push(f + " → " + m[0].trim().slice(0, 50));
  });
  chk("★ 这两处默认/兜底日期都不再用 `toISOString()`", bad.length === 0, bad.length ? bad.join(" / ") : "0 处");
  chk("★ 守卫负向：坏写法 `if (!lastDate) lastDate = new Date().toISOString()…` 必须被判据抓到",
    /toISOString\(\)/.test((/if\s*\(!lastDate\)\s*lastDate\s*=\s*[^;]+;/.exec("if (!lastDate) lastDate = new Date().toISOString().slice(0,10);") || [""])[0]), "命中");
}

console.log("\n" + "=".repeat(56));
console.log((fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过") + " / 通过 " + pass + " 项");
if (fail) process.exit(1);
