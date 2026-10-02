#!/usr/bin/env node
/* =============================================================================
 * test_boot_timers.js — **启动装配**（`src/server/boot_timers.js`）的搬家守卫（★ 2026-10-02）
 *
 * 这块代码是从 `server.js` **整块搬出来**的（8 条独立计时器 + 收盘链接线）。搬家的风险很特别：
 *   ① **少搬一段**：某条节拍不再启动 —— 服务照旧能起、界面照旧能开，**只是那条节拍永远不跑了**
 *      （夜里 22:00 的作战单、21:30 的候选清单、23:00 的存档、每 10 分钟的消息面抓取……
 *       全都是"不跑也看不出来"的东西）；
 *   ② **server.js 里没真的摘掉**（留着一份副本）：两份都启动 ⇒ 每条节拍跑两遍（消息面抓取翻倍、
 *      收盘链被触发两次）；或者摘多了 ⇒ 连 `require` 都没了；
 *   ③ 搬走的 require 变成**动态 require** ⇒ 打包闭包看不见（由 `tools/pack_deploy.js` 的
 *      `DYNAMIC_REQUIRES` 逐处登记兜住，这条在打包门禁里，不在这里重复）。
 * 所以这里钉三件事：**8 条节拍都在**（静态点名）· **模块真能加载且不抛**（真 require）· **server.js 只剩一行接线**。
 *
 * ⚠ 本套件会**真 require** 那个模块 ⇒ 进程里会挂上几条真 `setInterval`（5/10/15 分钟）。所以：
 *   · 全程 `silent` 收集真实输出（不打印），结束时把收集到的 timer 句柄清掉；
 *   · **不碰**任何网络/数据：模块自己只在"到点/启动补算"时才动作，而这些 tick 最早也要 8 秒后才跑，
 *     本套件在那之前就结束（`process.exit` 前 clear，进程不会活到第一次 tick）。
 *
 * 用法：node test/test_boot_timers.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? "  ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");

const MOD = path.join(ROOT, "src", "server", "boot_timers.js");
const SRC = fs.readFileSync(MOD, "utf8");
const SRV = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");

/* 接住模块里的 setInterval/setTimeout（并把真实输出收进数组，不污染 stdout） */
const timers = [], logs = [];
const realSetInterval = global.setInterval, realSetTimeout = global.setTimeout;
const realLog = console.log;
global.setInterval = function (fn, ms) { const id = realSetInterval(fn, ms); timers.push(id); return id; };
global.setTimeout = function (fn, ms) { const id = realSetTimeout(fn, ms); timers.push(id); return id; };
console.log = function () { logs.push(Array.prototype.join.call(arguments, " ")); };

let loadErr = null;
try { require(MOD); } catch (e) { loadErr = e; }

console.log = realLog;                       /* 之后只由 chk 打印 */
global.setInterval = realSetInterval;
global.setTimeout = realSetTimeout;
const cleanup = () => { timers.forEach(id => { clearInterval(id); clearTimeout(id); }); };

/* ============================ 1. 8 条节拍都在（静态点名） ============================ */
section("1. 8 条节拍都在（少一条就是「永远不跑、也看不出来」）");
{
  const beats = [
    ["行情快照 + 收盘链接线", /startServerSnapshot\(/],
    ["22:00 明日作战单", /\(function startNightPlan\(\)/],
    ["21:30 消息面候选清单", /\(function startNewsScan\(\)/],
    ["23:00 消息面逐日存档", /\(function startNewsArchive\(\)/],
    ["全天消息面抓取", /\(function startNewsFeed\(\)/],
    ["期货/夜盘告警", /\(function startFuturesAlerts\(\)/],
    ["22:00 消息面待分析队列", /news_agent_night\.js"\)\.start\(DATA\)/]
  ];
  beats.forEach(([name, re]) => chk("★ 「 + name + 」 仍在（「 + String(re).slice(1, 24) + 」…）", re.test(SRC)));
  chk("★ 收盘链的两条触发都在（快照后 + 启动补算 8s）",
    /onAfterSave: function \(\) \{ runChain\("快照后"\); \}/.test(SRC) && /setTimeout\(function \(\) \{ runChain\("启动补算"\); \}, 8000\)/.test(SRC));
  chk("★ 每条节拍都有各自的开关（NIGHT_OFF / NEWS_SCAN_OFF / NEWS_FEED_OFF / SNAPSHOT_OFF）",
    /NIGHT_OFF/.test(SRC) && /NEWS_SCAN_OFF/.test(SRC) && /NEWS_FEED_OFF/.test(SRC) && /SNAPSHOT_OFF/.test(SRC));
  chk("★ 就绪日志仍在（没有它，排查时分不清「模块没挂上」和「还没到点」）",
    /\[chain\] 收盘链已接入/.test(SRC) && /\[fut-alerts\] 已启用/.test(SRC) && /\[news-agent\]|夜间消息面/.test(SRC));
}

/* ============================ 2. 模块真能加载（真 require，不抛） ============================ */
section("2. 模块真能加载、真的挂上了定时器（不是「看着像」）");
{
  chk("★ `require(boot_timers.js)` 不抛异常", loadErr === null, loadErr ? String(loadErr.message) : "");
  chk("★ 加载后**真的挂上了**定时器（每条节拍 1 个 interval + 1 个启动补一次 ⇒ 至少 8 个）",
    timers.length >= 8, "挂上 " + timers.length + " 个");
  chk("★ 各节拍的「已启用」日志都打出来了（节拍没被开关关掉）",
    logs.some(l => /\[chain\] 收盘链已接入/.test(l)) && logs.some(l => /\[night\] 已启用/.test(l)) &&
    logs.some(l => /\[news-scan\] 已启用/.test(l)) && logs.some(l => /\[news-archive\] 已启用/.test(l)) &&
    logs.some(l => /\[news-feed\] 已启用/.test(l)) && logs.some(l => /\[fut-alerts\] 已启用/.test(l)),
    logs.filter(l => /已启用|已接入/.test(l)).length + " 条就绪日志");
  chk("★ 数据根来自唯一真相源（`data_root.js`），不是自己拼一个路径",
    /require\(ROOT \+ "\/data_root\.js"\)\.DATA/.test(SRC));
}

/* ============================ 3. server.js 只剩一行接线 ============================ */
section("3. server.js：摘干净了（没有副本），但接线还在");
{
  chk("★ server.js 里有且只有一处 `require(\"./src/server/boot_timers.js\")`",
    (SRV.match(/require\("\.\/src\/server\/boot_timers\.js"\)/g) || []).length === 1);
  chk("★ server.js 里**不再**有那些节拍（有副本 = 每条跑两遍）",
    !/startNightPlan|startNewsScan|startNewsArchive|startNewsFeed|startFuturesAlerts|startServerSnapshot|runChain\(/.test(SRV));
  /* ⚠ 不能笼统禁 `snapshot_core` / `news_archive` 这两个模块名：**HTTP 侧确实还要它们**
   *   （交易时段判断要用 `snapshot_core`、`/api/ai/news-archive` 要用 `news_archive`）——
   *   搬家搬走的是**定时器与收盘链接线**，不是这两个模块本身。所以判据盯"节拍/链的接线"，
   *   而不是"出现过这个文件名"（盯错前者=每条跑两遍，盯错后者=误伤正当引用）。 */
  chk("★ server.js 里也不再接线那些被搬走的定时器模块（否则白留一份）",
    !/require\("\.\/src\/server\/close_chain\.js"\)|require\("\.\/src\/core\/night_core\.js"\)|require\("\.\/src\/fetch\/cross_archive\.js"\)|require\("\.\/src\/fetch\/news_scan\.js"\)|\.startServerSnapshot\(/.test(SRV));
  chk("★ server.js 的 HTTP 部分没被误伤（`server.listen` 与堆自检都还在）",
    /server\.listen\(PORT, HOST/.test(SRV) && /堆上限/.test(SRV));
  const n = SRV.split("\n").length;
  chk("★ 行数确实降下来了（搬家前 1478；棘轮基线 1473 只许变短）", n < 1478, "server.js 现在 " + n + " 行");
}

/* ============================ 4. 纯搬家的判据（写清楚怎么复核） ============================ */
section("4. 纯搬家：怎么自己复核（判据不是「我读过了」）");
{
  chk("★ 模块抬头写明「纯搬家 + 怎么验证」（含 ROOT 前缀还原这一步）",
    /纯搬家/.test(SRC) && /逐字节/.test(SRC) && /require\(ROOT \+ "` 还原/.test(SRC));
  chk("★ 动态 require 已声明会被打包门禁兜住（`DYNAMIC_REQUIRES`）", /DYNAMIC_REQUIRES/.test(SRC));
  const pack = fs.readFileSync(path.join(ROOT, "tools", "pack_deploy.js"), "utf8");
  chk("★ `tools/pack_deploy.js` 里确实逐处登记了 boot_timers 的动态 require（12+ 处）",
    (pack.match(/file: "src\/server\/boot_timers\.js"/g) || []).length >= 12,
    (pack.match(/file: "src\/server\/boot_timers\.js"/g) || []).length + " 处");
  chk("★ 打包清单里也有这个模块（BACKEND）", pack.indexOf('"src/server/boot_timers.js"') >= 0);
}

cleanup();
console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
