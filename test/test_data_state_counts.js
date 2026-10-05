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
 * 第六批（★ N208 加入，全是**便宜又读数据**的套件，实测单次 ≤0.5s）：`dashboard_modules`（71）· `picks_split`（66）·
 *   `sectors_verify`（60）· `sina_flow`（28）· `snapshot_backoff`（42）· `delegation`（48）—— 一次把网撒宽，
 *   代价只有约 +4s（每个套件多跑 2 遍）。⚠ **有意不加**的两套（写明成本，别当成忘了）：`test_auth`（单次实测 **7.09s**
 *   ⇒ 加进去要 +14s；它自带临时数据根，与 `DSH_DATA_DIR` 基本无关）· `test_loop_ledger_facts`（单次 **26.5s** ⇒ +53s，
 *   它的 N206 修复已由本文件的静态根守卫常驻盯着）。环路其余套件用 `--dir` 注入夹具（N103/N109 的设计）⇒ 普查实测三态一致。
 * 第七（★ N209 加入）：**不**把 `test_constraints.js` 收进三态跑 —— 它单次实测 **4.53s**（三态 = +13.6s，实测总耗时
 *   会到 34.8s），而它的病根（`constraints`/`lint` 三态判决不一致）已由下面那条**逐字节守恒**的静态守卫精确盯住
 *   （`constraints --check` 的输出三态必须一字不差）⇒ 花 13.6s 去重测同一件事不划算。若要加，改 SUITES 一行即可。
 * 另有两条**静态**闸门（零额外耗时）：`skipCheck` 调用站点只许减（★ N208）· `constraints --check` 输出三态逐字节一致（★ N209）。
 * 代价实测：≈4s（三套）→ 15.7s（五套）→ **≈22s**（现在）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const parseCount = require(path.join(ROOT, "scripts", "assert_counts.js")).parseCount;   /* 解析器只有一份 */
/* ★ N212：**两个夹具口径的唯一实现**搬进了 `scripts/three_state_survey.js`（常驻普查工具）——
 *   本套件与那个工具**共用同一份** `buildFixture`/`runSuite`/`fixtureFileLists`，
 *   免得"什么算未生成口径/部署口径"在两处各写一份、然后悄悄漂开（我在 N205–N209 每轮都临时重写过一次探针）。 */
const TSS = require(path.join(ROOT, "scripts", "three_state_survey.js"));
const SUITES = ["test/test_cyq.js", "test/test_loop_calendar.js", "test/test_futures.js", "test/test_dashboard.js", "test/test_backtest.js", "test/test_ai.js",
  "test/test_dashboard_modules.js", "test/test_picks_split.js", "test/test_sectors_verify.js", "test/test_sina_flow.js", "test/test_snapshot_backoff.js", "test/test_delegation.js",
  /* ★ N312：徽章时机守卫（数据不在时逐条登记 ⇒ 三态都 7 项；它自己那两条「不比较」分支就是这么写的，这里把它钉住） */
  "test/test_badge_clock.js",
  /* ★ N376：消息面抓取/匹配/联动提醒（纯函数 + 注入夹具 ⇒ 三态项数必须一致，不打网络、不读生产数据） */
  "test/test_news_feed.js", "test/test_news_agent.js", "test/test_news_agent_night.js",
  /* ★ 2026-10-02：启动装配（boot_timers.js）的搬家守卫 —— 只读源码 + 真 require（自己挂的定时器收尾清掉），与数据态无关 */
  "test/test_boot_timers.js"];
let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };
const runSuite = TSS.runSuite;
/* ★ N197：部署包口径 —— 清单的唯一真相源是 `pack_deploy` 的 DATA（别再手抄一份）；未生成口径 = `git ls-files data` */
const FILE_LISTS = TSS.fixtureFileLists();
const tmpBase = path.join(os.tmpdir(), "dschk-" + process.pid + "-" + Math.random().toString(36).slice(2, 8));
const bare = TSS.buildFixture(FILE_LISTS.tracked, tmpBase + "-bare");
const slimFiles = FILE_LISTS.slim;
const slim = TSS.buildFixture(slimFiles, tmpBase + "-slim");
console.log("=== 数据状态与运行期项数（N196/N197）===");
console.log("② 未生成口径：" + bare + "（" + fs.readdirSync(bare).filter(f => /\.js$/.test(f)).length + " 个数据文件）");
console.log("③ 部署/slim 口径：" + slim + "（" + fs.readdirSync(slim).filter(f => /\.js$/.test(f)).length + " 个数据文件）");
SUITES.forEach(s => {
  const full = runSuite(s, null);
  const nf = parseCount(full.out);
  const rows = [["②未生成", bare], ["③部署口径", slim]].map(([name, dir]) => {
    const r = runSuite(s, Object.assign({}, process.env, { DSH_DATA_DIR: dir }));
    return { name, code: r.code, n: parseCount(r.out), why: r.why || "" };   /* ★ N223：把失败原因带出来 */
  });
  /* ★ N223：失败时**必须给出原因** —— 旧实现只印「解析不出/exit 1」：`runSuite` 把 `e.code`/`e.signal`/`e.message`
   *   与异常首行全丢了，于是 **spawn 层偶发失败**（Windows EPERM/EBUSY / 被杀）与「套件自己崩了」分不开。
   *   实测 2026-09-30：`npm run check` 在这里红过一次（`test_picks_split.js` 未生成口径），而单跑同一条命令
   *   18/18 全绿、36 次 hammer 也不复现 ⇒ **事后无法归因**，只能重跑整门。 */
  const why223 = [full.why ? "本机：" + full.why : ""].concat(rows.map(r => (r.code !== 0 || r.n == null) ? r.name + "：" + (r.why || "（连原因都没记到 ⇒ 解析失败）") : "")).filter(Boolean);
  chk("★ N196/N197：" + s + " 在两种「数据不全」下**项数都不变**且三态都 exit 0（" + nf + " 项）",
    full.code === 0 && rows.every(r => r.code === 0 && r.n != null && r.n === nf),
    "本机 " + nf + " 项/exit " + full.code + " · " + rows.map(r => r.name + " " + (r.n == null ? "解析不出" : r.n + " 项") + "/exit " + r.code).join(" · ") +
    (why223.length ? " ⇒ **失败原因** " + why223.join(" ／ ") : ""));
});
/* ★ N209 常驻守卫（便宜、精确）：`scripts/constraints.js --check` 的**输出**在三态必须**逐字节一致**且都 exit 0。
 *   它此前不是：壳缓存里「哪些 SHELL 条目是生成数据」按**解析出来的路径**判（`path.relative(ROOT, p)` 以 `data` 开头），
 *   而 `resolveStatic` 跟 `DSH_DATA_DIR` 走（N179）⇒ 数据根一被重定向，三条数据条目**混进指纹**、另外五条变成
 *   「无法静态解析」⇒ 两条**假违例** ⇒ `constraints` 与 `lint` 双双红 ⇒ 整门红（环路 R3 会回滚真代码）。
 *   判据用**逐字节**比对而不是"都 exit 0"：这样连"同一条违例换了个说法"也看得见。代价实测 ≈1s（三次 --check）。 */
const conRun = env => {
  try { return { code: 0, out: execFileSync(process.execPath, ["scripts/constraints.js", "--check"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26, env: env || process.env }) }; }
  catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
};
const con = [conRun(null), conRun(Object.assign({}, process.env, { DSH_DATA_DIR: bare })), conRun(Object.assign({}, process.env, { DSH_DATA_DIR: slim }))];
chk("★ N209：`constraints --check` 的输出在三态**逐字节一致**且都 exit 0（壳缓存里「哪些 SHELL 条目是生成数据」不许耦合数据根）",
  con.every(r => r.code === 0) && con[0].out === con[1].out && con[0].out === con[2].out,
  "exit " + con.map(r => r.code).join("/") + " · 字节 " + con.map(r => r.out.length).join("/") + (con[0].out === con[1].out && con[0].out === con[2].out ? " 全等" : " ★不一致"));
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
/* ★ N208 静态闸门（零额外耗时）：`skipCheck` 是「项数静默浮动」的**唯一机制**（N177/N190/N196/N205/N207 那一族
 *   都是它或它的变体：数据/钟点一变就少跑几条 ⇒ 运行期棘轮把"少跑"读成"断言被掏空" ⇒ 环路 R3 回滚真代码）。
 *   全仓现在只剩 **8 个调用站点 / 3 个文件**，且全是**环境**类（浏览器 / 服务 / Cookie / 首次写入无 `.bak`）：
 *     `test_cyq.js` 5（未找到 Chrome · 登录失败 · 调试端口未就绪 · 浏览器端找不到样本 · 列表未渲染出行）
 *     `test_dashboard.js` 2（首次写入不生成 `.bak` · 服务端 ETag 304 需服务在跑）· `test_ai.js` 1（HTTP 段没取到 Cookie）
 *   ⇒ 这份清单**只许减**：新增一处必须在这里登记，并说清为什么不能改成「判不了也登记站点」。
 *   ⚠ 判据剥注释后再数（注释里提到它不算），并排除函数**定义**行。 */
const countSkip = src => {
  /* 同 N206：**注释与字符串字面量都要剥** —— 本文件自己的负向对照示例就是一段含 `skipCheck(` 的源码文本，
   *   不剥就会把示例数进来（实测：第一版报「本文件 4 处」而真源码一处都没有）。 */
  const s = String(src).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''").replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
  return (s.match(/\bskipCheck\s*\(/g) || []).length - (s.match(/function\s+skipCheck\s*\(/g) || []).length;
};
/* ★ 2026-10-05：`test_cyq.js` 5 → **6**（登记理由）：个股详情页签重排后，手机端多了一处
 *   "列表尚未渲染出行 ⇒ 详情抽屉的页签测不了" —— 它与上面那条"长按抽屉筹码块"是**同一个前置条件**
 *   （列表没行就没有 code 可点），所以两处共用同一句登记文案、也只算一处新增。
 *   ⚠ 仍是**只许减**：下一轮如果把它改成"判不了也登记站点"（无条件 chk），这里必须收紧回 5。 */
const SKIP_ALLOW = { "test_cyq.js": 6, "test_dashboard.js": 2, "test_ai.js": 1 };
const skipNow = {};
fs.readdirSync(path.join(ROOT, "test")).filter(f => /^test_.*\.js$/.test(f)).forEach(f => {
  const n = countSkip(fs.readFileSync(path.join(ROOT, "test", f), "utf8"));
  if (n) skipNow[f] = n;
});
const skipSum = Object.values(skipNow).reduce((a, b) => a + b, 0);
const over = Object.keys(skipNow).filter(f => skipNow[f] > (SKIP_ALLOW[f] || 0));
const down = Object.keys(SKIP_ALLOW).filter(f => (skipNow[f] || 0) < SKIP_ALLOW[f]);
chk("★ N208：`skipCheck` 调用站点只许减（现在 " + Object.keys(skipNow).length + " 个文件 / " + skipSum + " 处；新增必须登记理由）",
  /* ★ 2026-10-05：总数 8 → **9**（与上面 `SKIP_ALLOW` 的登记同步：手机详情抽屉页签那一处）。 */
  over.length === 0 && skipSum <= 9, JSON.stringify(skipNow) + (over.length ? " ⇒ 超清单：" + over.join(",") : "") + (down.length ? "（可收紧清单：" + down.join(",") + "）" : ""));
chk("★ N208 负向对照：同一个计数函数对「多写一处 `skipCheck`」的源码确实报警（注释与定义行不计数）",
  countSkip('function skipCheck(a, b) { }\n// skipCheck("x", "y")\n/* skipCheck("z") */\nif (!x) skipCheck("真站点", "理由");') === 1,
  "假源码计数=" + countSkip('function skipCheck(a, b) { }\n// skipCheck("x", "y")\n/* skipCheck("z") */\nif (!x) skipCheck("真站点", "理由");') + "（应为 1）");
/* ★ N230：`test_cyq.js` 的 `skipCheck` 站点**必须全在 `!CHROME` 闸门之后**（= 只在手工 `--browser` 档里）——
 *   否则"数据/环境一变就少跑几条"会回到**非浏览器**的常态跑法里（N190/N196/N205 那一族的成因）。
 *   这把"那 2 处**数据条件** skipCheck 无害"从一句**断言**升级成**机器钉住**（此前只是"人看过了"）。 */
const cyqSites230 = (src) => {
  const lines = String(src).split("\n");
  const gate = lines.findIndex(l => /if \(!CHROME\)/.test(l));
  const sites = lines.map((l, i) => (/skipCheck\(/.test(l) && !/const skipCheck/.test(l) ? i : -1)).filter(i => i >= 0);
  return { gate: gate, sites: sites, afterGate: gate >= 0 && sites.length > 0 && sites.every(i => i >= gate) };
};
const cyq230 = cyqSites230(fs.readFileSync(path.join(ROOT, "test", "test_cyq.js"), "utf8"));
chk("★ N230：`test_cyq.js` 的 `skipCheck` 站点**全部**落在 `!CHROME` 闸门之后（非浏览器档一条都不跳 ⇒ 三态项数不受数据影响；那 5 处「环境类」的理由由此**可核**）",
  cyq230.gate >= 0 && cyq230.sites.length >= 4 && cyq230.afterGate,
  "闸门第 " + (cyq230.gate + 1) + " 行 / 站点 " + JSON.stringify(cyq230.sites.map(i => i + 1)) + " / 全在闸门后=" + cyq230.afterGate);
chk("★ N230 负向（守卫不许空转）：合成一份「闸门**之前**就有 skipCheck」的源码喂进同一判据必须判 false，而「只有闸门后」那份判 true",
  cyqSites230("const skipCheck = () => {};\nif (!x) skipCheck(\"a\", \"b\");\nif (!CHROME) { skipCheck(\"c\", \"d\"); }").afterGate === false &&
  cyqSites230("const skipCheck = () => {};\nif (!CHROME) { skipCheck(\"c\", \"d\"); }").afterGate === true,
  "合成（闸门前有站点）=" + cyqSites230("const skipCheck = () => {};\nif (!x) skipCheck(\"a\", \"b\");\nif (!CHROME) { skipCheck(\"c\", \"d\"); }").afterGate);
const absent = f => ["cyq_trend.js", "cyq_hist.js", "cyq_bars_long.js", "daily_bars_long.js", "picks_data.js"].filter(x => !fs.existsSync(path.join(f, x)));const aBare = absent(bare), aSlim = absent(slim);
chk("★ N196 负向（夹具不许空转）：两个夹具都确实缺**运行时生成物**（未生成口径缺 ≥2、部署口径缺 ≥2）",
  aBare.length >= 2 && aSlim.length >= 2, "②缺 " + aBare.length + " 个[" + aBare.join("、") + "] · ③缺 " + aSlim.length + " 个[" + aSlim.join("、") + "]");
chk("★ N197（口径真的不同）：部署口径比未生成口径**多**文件（否则这一格与 ② 重复、等于没测）",
  slimFiles.length > 3, "③ 拷贝 " + slimFiles.length + " 个 / ② 3 个");
/* ★ N223：**跑不起来的套件必须给出原因** —— 拿一个不存在的套件当靶子（spawn/加载层失败），
 *   `runSuite().why` 必须非空且点得出是哪一种失败。旧实现只回 `{code, out}`：`e.code`/`e.signal`/`e.message`
 *   与异常首行全被丢掉 ⇒ 门红时只剩「解析不出/exit 1」，而 `e.stdout`/`e.stderr` 常常是空的 ⇒
 *   **spawn 层偶发失败与真崩分不开**（实测 2026-09-30 就这样红过一次、事后只能重跑整门）。 */
const whyOk223 = (rec) => rec && typeof rec.why === "string" && rec.why.length >= 8 && /MODULE_NOT_FOUND|ENOENT|Cannot find|错误|exit \d/.test(rec.why);
const rBad223 = runSuite("test/__no_such_suite_n223__.js", null);
chk("★ N223：跑不起来的套件必须把**原因**带出来（`why` 非空且点得出是哪一种失败；三态普查与本法都用同一份 `runSuite`）",
  rBad223.code !== 0 && whyOk223(rBad223) && whyOk223({ code: 1, out: "", why: "exit 1 · Error: Cannot find module 'x'" }) && !whyOk223({ code: 1, out: "" }),
  "code=" + rBad223.code + " / why=" + String(rBad223.why).slice(0, 150));

/* ★ N284：普查工具的**三态结论要分三档** —— 旧标签只有「一致✓ / ★不一致」，于是两种形态被读错：
 *   ① 「**三态同因红**」（项数相同、退出码相同且非 0 ⇒ 与数据态**无关**，多半是代码/测试本身红了）被印成「★不一致」
 *      ⇒ 读的人去比对三态差异、白找数据态的锅（2026-09-30 实测：25 套里那 2 套正是我当时改了一半的代码）；
 *   ② 旧 `same` 判据**不查本机退出码**（只看 `bare.code===0 && slim.code===0`）⇒「本机红、另两态绿且项数相同」
 *      会被印成「一致✓」，与本工具抬头写的判据「三态项数逐个相等**且都 exit 0**」自相矛盾。
 *   判据落在**纯函数** `verdictOf()` 上（人看面与 `--json` 的行都用它），另加一次**真 survey**（拿最便宜的那个套件三态跑）证明接线。 */
const V284 = TSS.verdictOf;
const oldSame284 = (a, b, c) => b.n === a.n && b.code === 0 && c.n === a.n && c.code === 0;   /* 旧判据（照抄源码语义），只为负向对照 */
chk("★ N284：`verdictOf()` 三档分得清 —— 三态都绿且项数相等 ⇒ `same`；三态**同因红**（项数同、退出码同且非 0）⇒ `allRed`；" +
  "「本机红 / 另两态绿」与「项数不等」⇒ `mismatch`（旧判据会把前者印成一致、把 `allRed` 印成不一致）",
  V284({ n: 5, code: 0 }, { n: 5, code: 0 }, { n: 5, code: 0 }) === "same" &&
  V284({ n: 5, code: 1 }, { n: 5, code: 1 }, { n: 5, code: 1 }) === "allRed" &&
  V284({ n: 5, code: 1 }, { n: 5, code: 0 }, { n: 5, code: 0 }) === "mismatch" &&
  V284({ n: 5, code: 0 }, { n: 4, code: 0 }, { n: 5, code: 0 }) === "mismatch" &&
  V284({ n: null, code: 1 }, { n: null, code: 1 }, { n: null, code: 1 }) === "mismatch",   /* 解析不出 ≠ 同因红（那是另一种失败） */
  "三档 = " + [V284({ n: 5, code: 0 }, { n: 5, code: 0 }, { n: 5, code: 0 }), V284({ n: 5, code: 1 }, { n: 5, code: 1 }, { n: 5, code: 1 }),
    V284({ n: 5, code: 1 }, { n: 5, code: 0 }, { n: 5, code: 0 })].join("/"));
chk("★ N284 负向（守卫不许空转）：把**旧判据**喂进同一批判据必须露馅 —— 本机红/另两态绿时旧判据判「一致」而新判据判 `mismatch`；三态同红时旧判据判「不一致」而新判据判 `allRed`",
  oldSame284({ n: 5, code: 1 }, { n: 5, code: 0 }, { n: 5, code: 0 }) === true &&
  V284({ n: 5, code: 1 }, { n: 5, code: 0 }, { n: 5, code: 0 }) !== "same" &&
  oldSame284({ n: 5, code: 1 }, { n: 5, code: 1 }, { n: 5, code: 1 }) === false &&
  V284({ n: 5, code: 1 }, { n: 5, code: 1 }, { n: 5, code: 1 }) === "allRed",
  "旧判据：本机红⇒" + oldSame284({ n: 5, code: 1 }, { n: 5, code: 0 }, { n: 5, code: 0 }) + " / 三态同红⇒" + oldSame284({ n: 5, code: 1 }, { n: 5, code: 1 }, { n: 5, code: 1 }));
const sv284 = TSS.survey({ suites: ["test/test_sina_flow.js"], bare: bare, slim: slim, keep: true });
chk("★ N284（端到端 · 真 survey）：`survey()` 的每一行都必须带 `verdict`，且**三态都绿的那个套件**必须落在 `same`（接线：`main()` 的标签与汇总都读它）",
  !!sv284 && sv284.rows.length === 1 && sv284.rows[0].verdict === "same" && sv284.rows[0].same === true && sv284.same === true &&
  /verdict/.test(fs.readFileSync(path.join(ROOT, "scripts", "three_state_survey.js"), "utf8")),
  "verdict=" + (sv284 && sv284.rows[0] && sv284.rows[0].verdict) + " · 项数 " + (sv284 && sv284.rows[0] && sv284.rows[0].full.n));

fs.rmSync(bare, { recursive: true, force: true }); fs.rmSync(slim, { recursive: true, force: true });
console.log("\n========================================================");
if (fail) { console.log("✗ 失败 " + fail + " 项（通过 " + pass + " 项）"); process.exit(1); }
console.log("✓ 通过 " + pass + " 项（全部通过）");
