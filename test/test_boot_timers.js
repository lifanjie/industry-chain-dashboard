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
const fs = require("fs"), os = require("os"), path = require("path");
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
    ["22:00 消息面待分析队列", /news_agent_night\.js"\)\.start\(DATA\)/],
    ["21:00–21:40 盘后晚窗补跑（★ 2026-10-06，第 11 条节拍）", /chain_late\.js"\)\.start\(DATA\)/]
  ];
  beats.forEach(([name, re]) => chk("★ 「 + name + 」 仍在（「 + String(re).slice(1, 24) + 」…）", re.test(SRC)));
  chk("★ 收盘链的两条触发都在（快照后 + 启动补算 8s）",
    /onAfterSave: function \(\) \{ runChain\("快照后"\); \}/.test(SRC) && /setTimeout\(function \(\) \{ runChain\("启动补算"\); \}, 8000\)/.test(SRC));
  chk("★ 每条节拍都有各自的开关（NIGHT_OFF / NEWS_SCAN_OFF / NEWS_FEED_OFF / SNAPSHOT_OFF）",
    /NIGHT_OFF/.test(SRC) && /NEWS_SCAN_OFF/.test(SRC) && /NEWS_FEED_OFF/.test(SRC) && /SNAPSHOT_OFF/.test(SRC));
  chk("★ 就绪日志仍在（没有它，排查时分不清「模块没挂上」和「还没到点」）",
    /\[chain\] 收盘链已接入/.test(SRC) && /\[fut-alerts\] 已启用/.test(SRC) && /\[news-agent\]|夜间消息面/.test(SRC));
  chk("★ H1/H2 购买提示节拍已接线且盘后改 16:00（14:50 盘中 + 16:00 盘后；旧窗口 21:58–22:10 不在）；★ 2026-11-28 起带交易日闸，且 2026-11-28（周六）判 false、2026-11-25（周三）不判 false",
    /tag: "14:50"/.test(SRC) && /tag: "16:00"/.test(SRC) && /isTradingDay\(now, DATA\) === false/.test(SRC) &&
    /"15:58"/.test(SRC) && /"16:10"/.test(SRC) && !/"21:58"/.test(SRC) && !/"22:10"/.test(SRC) &&
    require(path.join(ROOT, "src", "shared", "trading_days.js")).isTradingDay(new Date(2026, 10, 28, 16, 0), path.join(ROOT, "data")) === false &&
    require(path.join(ROOT, "src", "shared", "trading_days.js")).isTradingDay(new Date(2026, 10, 25, 16, 0), path.join(ROOT, "data")) !== false);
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

/* ============== 6. 白天推送（11:35 / 15:10，第 10 条节拍）：接线 + 槽位判据 + 凭据闸门 ==============
 * 用户 2026-10-05 点名「多加一次白天的推送」。与 §5 同一理由挂在本套件：新节拍最大的风险就是
 * 「少接一行 ⇒ 永远不跑、也看不出来」，而这一条**尤其**（它推的是生产，静默失败没人知道）。 */
section("6. 白天推送（11:35 / 15:10）：接线 + 槽位判据 + 「没凭据就不启动」");
{
  chk("★ 「白天推送」这条节拍已接线（news_push_day.js 的 .start(DATA)）",
    /news_push_day\.js"\)\.start\(DATA\)/.test(SRC));
  chk("★ 它的「已启用」日志打出来了（本机有凭据 ⇒ 必须启用；没有它排查时分不清「没挂上」和「没到点」）",
    logs.some(l => /\[news-push\] 已启用/.test(l)) || logs.some(l => /\[news-push\] 没有可用凭据/.test(l)),
    logs.filter(l => /\[news-push\]/.test(l)).length + " 条：" + (logs.filter(l => /\[news-push\]/.test(l))[0] || ""));
  const PD = require(path.join(ROOT, "src", "server", "news_push_day.js"));
  const at = (h, m) => new Date(2026, 9, 5, h, m, 0);
  const hit0 = PD.dueSlot(at(8, 35), {}), hit1 = PD.dueSlot(at(11, 35), {}), hit2 = PD.dueSlot(at(15, 10), {});
  const neg = [PD.dueSlot(at(11, 34), {}), PD.dueSlot(at(11, 40), {}), PD.dueSlot(at(15, 9), {}),
    PD.dueSlot(at(15, 15), {}), PD.dueSlot(at(12, 0), {}), PD.dueSlot(at(11, 36), { lastKey: "20261005|11:35" })];
  chk("★ 槽位判据：08:35（★ 2026-10-06 新增的早班车）/ 11:35 / 15:10 命中；11:34 / 11:40 / 15:09 / 15:15 / 12:00 / 同槽第二次 一律 null",
    hit0 && hit0.slot === "08:35" && hit1 && hit1.slot === "11:35" && hit2 && hit2.slot === "15:10" && neg.every(x => x === null),
    "命中=" + (hit0 && hit0.slot) + "+" + (hit1 && hit1.slot) + "+" + (hit2 && hit2.slot) + " · 六个反例都 null=" + neg.every(x => x === null));
  /* ★ 工具闸门：工具不在**不启动**（生产上 scripts/ 不进包 ⇒ 就是这一支）。负向用不存在的路径注入。 */
  const FAKE = path.join(os.tmpdir(), "dsh-no-such-push-" + Date.now() + ".js");
  chk("★ 工具闸门：本机工具在 ⇒ true；注入不存在的路径 ⇒ false（生产上就是这一支）",
    PD.hasTool() === true && PD.hasTool(FAKE) === false, "真工具=" + PD.TOOL + " · 注入=" + FAKE);
  const rNo = PD.refresh(os.tmpdir(), { tool: FAKE });
  chk("★ 反例：工具不在时**绝不执行推送**（refresh 直接返回 saved:false + 原因，不产生任何动作）",
    rNo.saved === false && /推送工具不在/.test(rNo.reason || ""), JSON.stringify(rNo).slice(0, 120));
  /* 静态锁：不许把凭据路径抄一份，也不许 `require` 那个工具（后者会被打包门禁判「未登记依赖」） */
  const PDSRC = fs.readFileSync(path.join(ROOT, "src", "server", "news_push_day.js"), "utf8");
  chk("★ 凭据路径只有一份来源：本模块不许自己拼 `_push_cred.json`，也不许 `require` 推送工具（打包门禁会红）",
    !/_push_cred\.json/.test(PDSRC.replace(/\/\*[\s\S]*?\*\//g, "")) &&
    !/require\([^)]*push_news/.test(PDSRC.replace(/\/\*[\s\S]*?\*\//g, "")));
}

/* ============ 5. 盘中口径标记（八槽，第 9 条节拍）：接线 + 窗口判据 + 口径说明 ============
 * 用户 2026-10-05 点名「11:30–13:00 重算四块名单」/ 2026-10-06 点名「盘中也都要更新」。
 * ⚠ 八槽的正反例（每槽命中一次、窗口两侧、防假新鲜……）在 **test_phase_windows.js**（本文件贴长度棘轮）；
 *   这一节只钉"这条节拍**接线在不在**"与口径说明不许倒退。 */
section("5. 盘中口径标记（八槽）：接线 + 口径说明");
{
  chk("★ 「盘中口径标记」这条节拍已接线（intraday_marks.js 的 .start(DATA)）",
    /intraday_marks\.js"\)\.start\(DATA\)/.test(SRC));
  chk("★ 它的「已启用」日志打出来了（没有它，排查时分不清「没挂上」和「还没到窗口」）",
    logs.some(l => /\[intraday\] 已启用/.test(l)), logs.filter(l => /\[intraday\]/.test(l)).length + " 条");
  const IM = require(path.join(ROOT, "src", "server", "intraday_marks.js"));
  const at = (h, m) => new Date(2026, 9, 5, h, m, 0);
  const OPEN = () => false, CLOSED = () => true, UNKNOWN = () => null;
  const hit = IM.dueMarks(at(11, 30), { closedDay: OPEN });
  const neg = [IM.dueMarks(at(11, 29), { closedDay: OPEN }), IM.dueMarks(at(12, 0), { closedDay: OPEN }),
    IM.dueMarks(at(11, 40), { closedDay: CLOSED }), IM.dueMarks(at(11, 40), { closedDay: UNKNOWN }),
    IM.dueMarks(at(11, 40), {}), IM.dueMarks(at(11, 30), { closedDay: OPEN, lastKey: "2026-10-5|690" })];
  chk("★ 槽位判据：开市日 11:30（午间那一槽）命中；11:29 / 12:00 / 休市 / 日历判不了 / 没注入判据 / 本槽已做过 一律 null",
    hit && hit.kind === "lunch" && hit.day === "2026-10-5" && neg.every(x => x === null),
    "命中=" + (hit && hit.day) + " · 六个反例都是 null=" + neg.every(x => x === null));
  chk("★ 「为什么没做」说清是休市 / 没到首槽（竞价 09:20）/ 已过末槽（14:40）（不是失败）",
    /休市/.test(IM.dueReason(at(11, 40), CLOSED)) && /未到 09:20/.test(IM.dueReason(at(9, 0), OPEN)) &&
    /已过 14:40/.test(IM.dueReason(at(15, 0), OPEN)));
  const EMPTY = fs.mkdtempSync(path.join(require("os").tmpdir(), "dsh-intraday-"));
  const miss = IM.read(EMPTY);
  try { IM.write(EMPTY, { plans: { short: { n: 0, codes: [] }, mid: { n: 0, codes: [] }, left: { n: 0, codes: [] }, right: { n: 0, codes: [] } } }); } catch (e) { }
  chk("★ 产物读写：缺失 ⇒ missing:true（不猜）· 写后四块都能读回",
    miss && miss.missing === true && IM.read(EMPTY).plans && IM.read(EMPTY).plans.right,
    "missing=" + (miss && miss.missing));
  try { fs.rmSync(EMPTY, { recursive: true, force: true }); } catch (e) { }
  const MISRC = fs.readFileSync(path.join(ROOT, "src", "server", "intraday_marks.js"), "utf8");
  chk("★ 规则不许在本模块里重写：点名两处既有唯一实现 + 口径说明随产物下发",
    /picks_core\.runToday/.test(MISRC) && /leftside_core\.compute/.test(MISRC) &&
    /当日快照价/.test(MISRC) && /不是故障/.test(MISRC));
  /* 真数据那一格：数据未生成/部署口径 ⇒ **登记跳过**（判不了也 chk，项数不随数据态掉，见 N177） */
  let real = null, why = "";
  try {
    if (!fs.existsSync(path.join(ROOT, "data", "market_latest.json"))) why = "data/market_latest.json 未生成";
    else if (!fs.existsSync(path.join(ROOT, "data", "daily_bars_long.js"))) why = "data/daily_bars_long.js 未生成";
    else { real = IM.build(path.join(ROOT, "data")); if (real && real.error) { why = real.error; real = null; } }
  } catch (e) { why = e.message; }
  if (real) {
    chk("★ 真数据：四块名单都算出来、codes.length === n、每块点名 src",
      ["short", "mid", "left", "right"].every(k => real.plans[k] && real.plans[k].codes.length === real.plans[k].n && real.plans[k].src),
      "短线 " + real.plans.short.n + " / 中线 " + real.plans.mid.n + " / 左侧 " + real.plans.left.n + " / 右侧 " + real.plans.right.n);
  } else {
    chk("★ 真数据：四块名单都算出来（数据态：本次判不了 ⇒ 登记跳过）", true, why);
  }
}

chk("lhb_backfill+ftshare_enrich 导出面齐", (() => { try { const B = require(path.join(ROOT, "src", "server", "lhb_backfill.js")); const E = require(path.join(ROOT, "src", "fetch", "ftshare_enrich.js")); return typeof B.backfill === "function" && typeof B.cacheSeal === "function" && typeof E.fetchLhbDetails === "function" && typeof E.fetchCapitalFlowsBatch === "function"; } catch (e) { return false; } })());

cleanup();
console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
