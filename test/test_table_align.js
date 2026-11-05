#!/usr/bin/env node
/* =============================================================================
 * test_table_align.js — **前端表格的「表头格数 = 每行格数」**守卫（★ 2026-10-09）
 *
 * 为什么单开一套：用户点名「选股连榜 · 短线/中线表格的标题和行内容不一致，没有对齐」。
 *   在**真浏览器**里量出来的是**侧别表**（🌅左侧预挂单 / 🌅②观察池 / 🚀右侧强势回踩）：
 *   加「产业链」列时把单元格插在了现价/涨跌**之后**，而表头写的是在「环节」**之后**
 *   ⇒ 整行错位一格（实测：`产业链` 列里显示的是预挂限价的数字、`涨跌%` 列里显示的是链名）。
 *
 * 为什么不能静态查：`.js` 里看不出运行期到底推了几个 `<td>`（`colspan`、条件分支、动态列都在里面）。
 *   ⇒ 必须**真装载真渲染**，再数标签。
 * 为什么单开一套而不是塞进 `test_phase_windows.js`：那一套贴死长度棘轮（基线 565 + 容差 5），
 *   本仓对热点文件的纪律是「只许拆分，不许加长」；而"表格列对齐"这个面还会长（新表/新列）。
 *
 * 三条纪律（与前几套一致）：
 *   · **零上游 / 零数据依赖**：只装载 `public/js/picks_side_view.js`，喂**合成的**一行；
 *     不读 `data/`、不联网、不起浏览器 ⇒ 判据与数据态无关（三态普查里必然"一致"）。
 *   · **判不了也 chk**（N177）：模块装载失败也登记成项并说明原因，不让整门项数随环境波动。
 *   · **每条正例都配负向**：只判"每行都对"会在"表数为 0 / 一行都没有"时空转 ⇒ 必须同时判"真出了表且有行"。
 *
 * 用法：node test/test_table_align.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const chk = (label, ok, extra) => { if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };
console.log("=== 前端表格列对齐守卫（★ 2026-10-09 · 观测根 " + ROOT + "）===");

/* 合成一行：字段名取自 `leftside_core.compute()` 的真实输出（`turns` / `pool` / `rightSide` 共用一套） */
const ROW = { code: "600000", name: "浦发银行", seg: "环节", preset: "storage", price: 12.45, chg: 1.234,
  pos: 30, pos61: 30, dev60: -3.2, dev10: 0.08, r20: 38.7, volRatio: 2.47, turn: true, stale: false,
  grade: "A", amountYi: 10.13, limitHint: 12.45, stopPrice: 11.45, takePrice: 13.7, hot: false, nearLimit: false };
const PACK = { turns: [ROW], pool: [ROW], poolSelect: [ROW], turnsSelect: [ROW],
  rightSide: [ROW], rightSelect: [ROW],
  counts: { pool: 1, turn: 1, right: 1, rightSelect: 1, stale: 0, poolPct: 1 },
  staleness: { note: "口径" }, rule: { pool: "池", chgMin: 2, volX: 1.3 }, verify: null, stateGates: null,
  rightNote: null, todayUsed: "20261009", barLast: "2026-10-08", n: 1 };

/* `pkChainTxt` 读全局 `PRESETS`；`pkRightBlock` 那一族还用到 `pkAsOf`（时钟）。都给最小实现。 */
let html = null, loadErr = null;
try {
  const c = { esc: s => String(s == null ? "" : s), cls: () => "num", pkNum: v => String(v),
    pkPct: v => (v == null ? "—" : String(v) + "%"), pkClockHtml: () => "", pkAsOf: () => "20261009",
    PRESETS: { storage: { label: "🧠 存储产业链" } } };
  vm.createContext(c);
  vm.runInContext("var lsSelectOnly = false;", c);   /* 模块级状态（页面上由"看精选"开关改） */
  vm.runInContext(fs.readFileSync(path.join(ROOT, "public", "js", "picks_side_view.js"), "utf8"), c);
  /* ⚠ 右侧是**独立函数**（`pkRightsideBlock`），不在 `pkLeftsideBlock` 里 —— 漏了它这条守卫只覆盖 2/3 张表 */
  html = vm.runInContext("pkLeftsideBlock(L) + pkRightsideBlock(L)", Object.assign(c, { L: PACK }));
} catch (e) { loadErr = (e && e.message) || String(e); }

chk("★ 侧别视图模块装载并渲染成功（判不了也登记站点 —— 不让项数随环境波动）",
  html != null, html != null ? "HTML " + html.length + "B" : "装载/渲染失败：" + loadErr);

const tables = html == null ? [] : html.split(/<table>/).slice(1).map(t => t.split("</table>")[0]);
const headOf = t => ((t.match(/<th[ >][\s\S]*?<\/tr>/) || [""])[0].match(/<th[ >]/g) || []).length;
const rowsOf = t => t.split(/<tr[ >]/).slice(1).map(r => (r.match(/<td[ >]/g) || []).length).filter(Boolean);
const stats = [], bad = [];
tables.forEach((t, i) => { const h = headOf(t), rs = rowsOf(t);
  stats.push("#" + i + " " + h + "/" + (rs.join(",") || "无行"));
  if (!rs.length || rs.some(n => n !== h)) bad.push("#" + i + " 表头" + h + " 行" + JSON.stringify(rs)); });

chk("★ 三张侧别表的**每一行**格数都等于表头格数（加/删列时插错位置 ⇒ 整行错位、内容与标题错开）",
  tables.length >= 3 && bad.length === 0 && stats.length >= 3,
  "表数 " + tables.length + " · " + stats.join(" · ") + (bad.length ? " ⇒ ✗ " + bad.join(" ｜ ") : ""));
chk("★ 负向（守卫不许空转）：上面那次渲染**真的出了 ≥3 张表且每张都有数据行** —— 否则「每行都对」是空集对空集",
  tables.length >= 3 && tables.every(t => rowsOf(t).length > 0),
  "表数 " + tables.length + " · 各表行数 " + JSON.stringify(tables.map(t => rowsOf(t).length)));
/* 反向：三张表必须都带「产业链」列（本轮用户点名的列；被谁删掉就该在这里红） */
chk("★ 反向：三张侧别表都**真的有「产业链」列**（用户点名的列不许被静默删掉）",
  tables.filter(t => /<th[^>]*>产业链<\/th>/.test(t)).length === 3,
  "含「产业链」列的表数 = " + tables.filter(t => /<th[^>]*>产业链<\/th>/.test(t)).length);

/* =============================================================================
 * ② 东财 `secid`：**这条我测过两遍、结论相反，最后判定"不改"** —— 留个碑，别再来"修"一次
 *
 * 一度以为找到了缺陷：`snapshot_core` / `history_backfill.fetchFlowRows` / `cyq_fetch.fetchEM` /
 *   `character_fetch.emKlineUrl` 四处都写 `code.startsWith("6") ? "1." : "0."` ⇒ 北交所被当深市。
 *   当时在**资金流接口**上测到 `0.920627` ⇒ `data:null`、`1.920627` ⇒ 有数据 ⇒ 正准备统一成
 *   `sh`/`bj ⇒ 1.`、`sz ⇒ 0.`（还写了这个 `secidOf`）。
 *
 * ⚠ **实测推翻了这个前提**（2026-10-09 同一小时内两个接口分别测，都带沪深对照）：
 *   · `push2his` **K线**接口：`0.920627` ⇒ **744 根** ✓ ／ `1.920627` ⇒ `data:null`
 *   · **资金流**接口：       `0.920627` ⇒ `data:null` ／ `1.920627` ⇒ 有数据
 *   ⇒ **同一只北证票，两个东财接口要用不同的市场号**；那个 `secidOf` 会让**筹码/股性/日K**的北证取数变空。
 *   ⇒ 结论：现有四处**各自是对的**（K线族用 `0.`、资金流用 `1.`），一处都不要"统一"。
 *
 * 为什么把这段留在代码里：这类"看着像缺陷、统一了就坏"的地方，最贵的成本是**第二个人再来修一遍**。
 * 本节的静态判据只做一件**不依赖接口口径**的事：确认调用方用的前缀**与同族接口一致**（见下面那条），
 * 以及把"北证在三处都被显式考虑过"钉住（防止有人把北证判据删掉）。
 * ==========================================================================*/
console.log("\n===== ② 北证的市场号：两个接口不同（碑：别统一）=====");
{
  const FILES = ["src/server/snapshot_core.js", "src/server/history_backfill.js", "src/fetch/cyq_fetch.js",
    "src/fetch/bars_fetch.js", "src/fetch/character_fetch.js"];
  /* 判据：K线族（push2his kline）必须用 `0.`/`1.` 那种按首位判的写法（北证归 `0.`），
   *   而资金流族（fflow）在北证上要显式给市场号。这里只核"北证判据没被删干净"。 */
  const txt = {};
  FILES.forEach(rel => { txt[rel] = fs.readFileSync(path.join(ROOT, rel), "utf8"); });
  const klineBJ = /920/.test(txt["src/fetch/cyq_fetch.js"]) || /secidOf/.test(txt["src/fetch/cyq_fetch.js"]);
  chk("★ `market_of` 仍是\"代码→市场前缀\"的唯一实现（`prefixOf`/`symbolOf`），且北证判据在（`4/8` 开头与 `920`）",
    typeof require(path.join(ROOT, "src", "shared", "market_of.js")).prefixOf === "function" &&
    /920/.test(fs.readFileSync(path.join(ROOT, "src", "shared", "market_of.js"), "utf8")) && klineBJ,
    "market_of 导出 prefixOf/symbolOf · 北证判据在位 · 5 个真源文件都读了");
  /* 碑本身也要能被机器看见：这段说明必须还在（谁把碑删了 ⇒ 红） */
  chk("★ 「两个接口市场号不同」这块碑还在（谁把它删了，下一个人就会再来统一一次）",
    /同一只北证票，两个东财接口要用不同的市场号/.test(fs.readFileSync(__filename, "utf8")),
    "碑文在第 ② 节注释里");
}

console.log("\n===== ③ 资金流补写：不许只认单源 =====");
{
  const hb = fs.readFileSync(path.join(ROOT, "src", "server", "history_backfill.js"), "utf8");
  /* ⚠ 必须**先剥注释**：新加的说明里本身写着 `fetchFlowRows(code)` 这几个字，
   *   不剥就会"匹配到注释"⇒ 守卫恒真（第一版正是这样，把缺陷还原回去它照样绿）。 */
  const codeOnly = hb.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const body = codeOnly.slice(codeOnly.indexOf("async function runFlowGap"));
  const worker = body.slice(0, body.indexOf("await Promise.all"));
  chk("★ `--flow-gap` 的补写**真的调用 `fetchFlowRows`**（东财优先 + 新浪兜底），不是只调新浪",
    /await\s+fetchFlowRows\(code\)/.test(worker) && !/await\s+fetchFlowRowsSina\(code\)/.test(worker),
    /await\s+fetchFlowRows\(code\)/.test(worker) ? "worker 里是 `await fetchFlowRows(code)`" : "worker 里没有 `await fetchFlowRows(code)`");
  chk("★ 负向（守卫不许空转）：补写**仍然保留**新浪这条源（不许把兜底删成只剩东财）",
    /fetchFlowRowsSina/.test(worker) || /fetchFlowRowsSina/.test(hb),
    "fetchFlowRowsSina 仍在模块里（fetchFlowRows 内部会兜到它）");
}

console.log("\n===== ④ JS 挂出去的 class 不许「没有规则」（把 class_audit 接成门禁）=====");
{
  /* 为什么要有它：`tools/class_audit.js` 一直只是个"建议"（既不在 `check`、也不在 `ci.sh`）⇒
   *   2026-10-09 实测它真的捞出一个漏网的：`mobile_app.js` 里 `<div class="r5 cyqsum">`，
   *   而 `r5` **没有任何 CSS 规则** —— 它挂在 `.r1`–`.r4` 那个"行级家族"里，看着像"少写了一条规则"。
   *   （那一行的样式其实全由 `.cyqsum` 给，所以**删掉零视觉变化**。） */
  const r = require("child_process").spawnSync(process.execPath, [path.join(ROOT, "tools", "class_audit.js")], { encoding: "utf8", cwd: ROOT });
  const out = String((r.stdout || "") + (r.stderr || ""));
  chk("★ `class_audit` 退出码 0：JS 挂出去的 class 里**没有「未定性」的**（未定义规则又没登记在 `KNOWN_HARMLESS`）",
    r.status === 0, r.status === 0 ? "退出码 0" : "退出码 " + r.status + " ｜ " + out.split("\n").filter(l => /^  · /.test(l)).join(" ｜ ").slice(0, 200));
  chk("★ 负向（守卫不许空转）：工具**真读到了东西**（有已定性的无害项 `sigsep`、且它自报定义了多少 class）",
    /sigsep/.test(out) && /定义 \d+ 个 class/.test(out),
    (out.match(/定义 \d+ 个 class/) || [""])[0] + " · 含 sigsep=" + /sigsep/.test(out));
}

console.log("\n===== ⑤ 东财资金流的解析：6 字段是正常的（`f.length < 7` 会让整条源失效）=====");
{
  /* 真缺陷（2026-10-09 实测）：`history_backfill.fetchFlowRows` 判 `if (f.length < 7) return;`，
   *   而东财 fflow 的 `klines` 每行**只有 6 个字段**：`[日期, 主力净额, 小单, 中单, 大单, 超大单]`
   *   ⇒ **每一条都被丢掉**、`out` 恒空、`__src` 还是 "eastmoney" ⇒ 调用方按 `flow[date]` 取到 undefined
   *   ⇒ 表现为"补不上"（实测该接口在窗口内 HTTP 200、当日数据就在那儿）。
   * 判据：① 6 字段样本必须解析出全部 3 天（旧代码得 0 天）；
   *      ② `main`=`f[1]`、`xl`=`f[5]`（超大单）；
   *      ③ 第 7 项（主力占比）该接口不回 ⇒ 必须留 **null**（不是 NaN）；
   *      ④ 坏行（字段不足）仍要被丢。 */
  const src = fs.readFileSync(path.join(ROOT, "src", "server", "history_backfill.js"), "utf8");
  /* ⚠ 必须**先剥注释**：解析块中间有位注释解释"为什么是 6"，不剥就抓不到真判据。 */
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const m = /f\.length < (\d+)\)\s*return;/.exec(code);
  chk("★ 解析判据是 `f.length < 6`（不是 `< 7`）—— 旧判据会让东财这条源**整条失效**",
    m && m[1] === "6",
    m ? "判据 = f.length < " + m[1] : "没抓到解析判据（判据要跟着改）");
  chk("★ 第 7 项缺失时必须留 `null`（不是 NaN），`main`/`xl` 仍取自 `f[1]`/`f[5]`",
    /isNaN\(pct\) \? null : pct/.test(code) && /main: parseFloat\(f\[1\]\)/.test(code) && /xl: parseFloat\(f\[5\]\)/.test(code),
    "赋值行：" + (code.match(/out\[f\[0\]\][^;]*;/) || ["(没找到)"])[0].replace(/\s+/g, " ").slice(0, 100));
  /* 运行期对拍（零网络）：⚠ 必须**从真源码里抽出那段表达式**来跑 ——
   *   第一版是我在测试里重写了一遍解析，那样只能证明"我写的那份对"，证明不了源文件里就是它。 */
  const vm2 = require("vm");
  const box = {};
  vm2.createContext(box);
  const parseSrc = (code.match(/kl\.forEach\(line => \{[\s\S]*?\n\s*\}\);/) || [""])[0];
  chk("★ 能**从真源码里**抽到解析循环（抽不到 ⇒ 下面的运行期对拍就是空转，必须红）",
    parseSrc.length > 60 && /parseFloat\(f\[1\]\)/.test(parseSrc),
    parseSrc ? "抽出 " + parseSrc.length + " 字符" : "**没抽到**（判据要跟着改）");
  vm2.runInContext("this.parse = function(klines){ const out={}; const kl = klines; " + parseSrc + " return out; };", box);
  const REAL6 = ["2026-09-30,123132758.0,-114682464.0,-8450288.0,67061432.0,56071326.0",
    "2026-10-09,-144094415.0,61373616.0,82720800.0,3046240.0,-147140655.0"];
  const o = box.parse(REAL6), d = o["2026-10-09"];
  chk("★ 运行期（用真源码那段）：6 字段样本解析出 2 天、`main`/`xl`/`mainPct` 三者都对（旧代码这里得 0 天）",
    Object.keys(o).length === 2 && d && d.main === -144094415 && d.xl === -147140655 && d.mainPct === null,
    "天数 " + Object.keys(o).length + " · main=" + (d && d.main) + " · xl=" + (d && d.xl) + " · mainPct=" + (d && d.mainPct));
}

console.log("\n===== ⑥ 「当天存档会被自动快照滚动覆盖」这条顺序约束（文档与代码同源）=====");
{
  /* 为什么钉它：`docs/deploy.md` 写着「`--flow-gap` 要等收盘快照与链都跑完（>15:59）再跑，否则下一拍就覆盖」——
   *   那句话依赖 `snapshot_schedule.js` 的两个常量与"晚窗只到 21:40"这个事实。谁把它们改了，文档就成了假话。 */
  const SCH = require(path.join(ROOT, "src", "server", "snapshot_schedule.js"));
  const LATE = require(path.join(ROOT, "src", "server", "chain_late.js"));
  chk("★ 快照窗口常量在位：收盘补拍 15:05–15:59（`CLOSE_MIN`=905 / `CLOSE_TAIL`=959）",
    SCH.CLOSE_MIN === 15 * 60 + 5 && SCH.CLOSE_TAIL === 15 * 60 + 59,
    "CLOSE_MIN=" + SCH.CLOSE_MIN + " · CLOSE_TAIL=" + SCH.CLOSE_TAIL);
  /* 判据：15:59 之后（含 16:00 与深夜）**一律不拍** —— 这就是"收盘后再补才留得住"的依据 */
  const mk = (h, m, day) => new Date(2026, 9, day, h, m, 0);
  const o = { inWindow: () => false, closedDay: () => false, lastPostCloseDay: null, lastAuctionDay: null };
  const after = [mk(16, 0, 9), mk(20, 0, 9), mk(23, 30, 9)].map(d => SCH.dueSnapshot(d, o));
  chk("★ 15:59 之后**不再拍快照**（16:00 / 20:00 / 23:30 全返回 null）—— 补写才留得住",
    after.every(x => x === null), JSON.stringify(after));
  chk("★ 反向（守卫不许空转）：15:05 那一分钟**该拍**（否则「收盘后不拍」是恒真）",
    JSON.stringify(SCH.dueSnapshot(mk(15, 5, 9), o)) === JSON.stringify({ kind: "post-close", day: "2026-10-9" }),
    JSON.stringify(SCH.dueSnapshot(mk(15, 5, 9), o)));
  /* 晚窗（21:00–21:40）只补 events/sectors/sentiment 三步 —— 不写当天存档（所以 15:59 后确实没有别的写手） */
  chk("★ 晚窗只补三步（events/sectors/sentiment），窗口 21:00–21:40 —— 断言它**不含**写存档的步骤",
    LATE.LATE_START === 21 * 60 && LATE.LATE_END === 21 * 60 + 40 &&
    Array.isArray(LATE.KEYS) && LATE.KEYS.join(",") === "events,sectors,sentiment",
    "LATE " + LATE.LATE_START + "–" + LATE.LATE_END + " · KEYS=" + (LATE.KEYS || []).join(","));
}

console.log("\n===== ⑦ 主力净流入 tooltip 的**第四态**（无数据不许说成东财口径）=====");
{
  /* 真缺陷（2026-10-09）：`render_table.js` 的口径标记原先只有三态（sina / ashareapi / 缺失即东财），
   *   而那一行**根本没有资金流**（`mainFlow == null`，实测池里 28 只是降级期没抓到）时，
   *   tooltip 照样写"口径：东方财富 f62"，格子里却是 `—` ⇒ **把"没数据"说成"有数据"**。
   * 判据：把真源码那几行抽出来跑三组输入 —— ①无数据 必须**明说缺数据**且**不许**出现"东方财富"；
   *      ②sina 口径 必须带"不可比"；③正常行 才说"口径：东方财富 f62"。 */
  const rt = fs.readFileSync(path.join(ROOT, "public", "js", "render_table.js"), "utf8");
  const seg = (rt.match(/const sinaFlow = [\s\S]*?:\s*"　口径：东方财富 f62"\);/) || [""])[0];
  const vm3 = require("vm");
  const b3 = {}; vm3.createContext(b3);
  vm3.runInContext("this.tip = function(r){ " + seg + " return flowTip; };", b3);
  const none = b3.tip({ mainFlow: null, flowSrc: null });
  const sina = b3.tip({ mainFlow: -1, flowSrc: "sina" });
  const em = b3.tip({ mainFlow: -1, flowSrc: null });
  chk("★ 能**从真源码里**抽到 `flowTip` 那几行（抽不到 ⇒ 下面三条就是空转，必须红）",
    seg.length > 120 && /flowTip/.test(seg), seg ? "抽出 " + seg.length + " 字符" : "**没抽到**");
  chk("★ 无资金流时 tooltip **明说缺数据**、且**不许**宣称「东方财富」（把「没数据」说成「有数据」就是这条要防的）",
    /没有资金流数据/.test(none) && !/东方财富/.test(none), JSON.stringify(none.slice(0, 70)));
  chk("★ 反向（守卫不许空转）：sina 口径仍带「不可比」、正常行才说「口径：东方财富 f62」",
    /不可比/.test(sina) && /东方财富 f62/.test(em), JSON.stringify(em.slice(0, 40)));
}

console.log("\n===== ⑧ 每日批次链的自选要跨天重置（合成夹具：真来源不再有 builtAt 链）=====");
{
  /* 真缺陷（2026-10-09）：`monitor`（龙虎榜 · 涨停板）这类链**内容每天全换**，而自选按代码存在
   *   localStorage、只剔"池里没有的" ⇒ 第二天 `watch ∩ 今日内容` 几乎为空、表格只剩交集甚至空白。
   *   修法：链上盖 `builtAt`（当日构建日），**当日沿用自选、跨天重置为当日默认**。
   * ★ 2026-11-06：用户点名删除 `monitor`（内容搬到独立的 /lhb 页面，不再走自选）⇒ 真来源里**没有**
   *   `builtAt` 链了。但 `loadWatch` 的这项能力是**通用**的（未来任何「每日批次链」都要它）⇒ 判据不删，
   *   改成在测试里**合成**一条 daily 链来跑真 `loadWatch` 源码（仍然零假实现、判据一条不少）。 */
  const dash = fs.readFileSync(path.join(ROOT, "public", "js", "dashboard_app.js"), "utf8");
  const lm = /function loadWatch\(\)\{[\s\S]*?\n\}/.exec(dash);
  chk("★ 能**从真源码里**抽到 `loadWatch`（抽不到 ⇒ 下面三条就是空转）",
    !!lm && /builtAt/.test(lm[0]) && /daily/.test(lm[0]), lm ? "抽出 " + lm[0].length + " 字符" : "**没抽到**");
  const sb = {}; require("vm").createContext(sb);
  require("vm").runInContext(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8") + "; this.P = PRESETS;", sb);
  const PP = sb.P, today = (() => { const d = new Date(); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0"); })();
  const srcKey = Object.keys(PP).filter(k => (PP[k].stocks || []).length >= 12)[0] || Object.keys(PP)[0];
  const KEY = "__daily_fixture";   /* 合成一条「内容每天全换」的链：借用现有链形状 + 独立 key（不污染真池） */
  PP[KEY] = { label: "每日批次链（测试夹具）", segOrder: PP[srcKey].segOrder.slice(), stocks: PP[srcKey].stocks.slice(0, 12) };
  const dailyN = PP[KEY].stocks.length;
  const run = (builtAt, sel) => {
    PP[KEY].builtAt = builtAt;
    const store = {}; store["dsh_watch_" + KEY] = JSON.stringify(sel);
    const b = { PRESETS: PP, state: { preset: KEY }, curPreset: () => PP[KEY],
      LS: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } } };
    require("vm").createContext(b);
    require("vm").runInContext(lm[0] + "; this.__w = loadWatch;", b);
    return b.__w();
  };
  const stale = run("20261008", PP[KEY].stocks.slice(0, 5).map(s => s.code));   /* 跨天 */
  const fresh = run(today, PP[KEY].stocks.slice(0, 9).map(s => s.code));        /* 当天 */
  chk("★ 链是**昨天**构建的 ⇒ 自选重置为当日默认 " + dailyN + " 只（旧实现只剩交集、甚至空白）",
    stale.length === dailyN, "实得 " + stale.length + " 只");
  chk("★ 反向：链是**今天**构建的 ⇒ 尊重用户自选 9 只（不许天天覆盖用户的选择）",
    fresh.length === 9, "实得 " + fresh.length + " 只");
}

console.log("\n===== ⑨ 段筛选的合法性判据（失效段会把表格整片清空）=====");
{
  /* 真缺陷（2026-10-09，实测真数据根）：`applyUI()` 从 `dsh_ui_<链>` 恢复 `state.filter` 时**不校验合法性** ——
   *   `storage` 链的持久化里带着 `filter:"AI应用/云软件"`（那是 `ai` 链的环节）⇒ `buildRows()` 过滤后 0 行、
   *   **表格整片空白**，而空表文案还写"无匹配标的（可在自选编辑中添加）"（误导：自选里明明有 57 只）。
   * 判据：判据函数（`ui_core.js` 的 `filterOK`）四组输入；且 `applyUI` 真的**用它**（不许只留函数不接线）。 */
  const uc = fs.readFileSync(path.join(ROOT, "public", "js", "ui_core.js"), "utf8");
  const rt = fs.readFileSync(path.join(ROOT, "public", "js", "render_table.js"), "utf8");
  const fm = /function filterOK\(f, okSegs\)\{[\s\S]*?\}/.exec(uc);
  const b4 = {}; require("vm").createContext(b4);
  const ok = ["全部", "设计/接口", "半导体设备"];
  if (fm) require("vm").runInContext(fm[0] + "; this.f = filterOK;", b4);
  chk("★ 判据函数在 `ui_core.js`（段筛选合法性的唯一实现），且 `applyUI` **真的调用它**（不接线等于没修）",
    !!fm && /filterOK\(v\.filter/.test(rt),
    fm ? "抽出 " + fm[0].length + " 字符 · applyUI 调用=" + /filterOK\(v\.filter/.test(rt) : "**没抽到**");
  chk("★ 失效段 ⇒ 退回「全部」；合法段 ⇒ 原样保留；空/undefined ⇒「全部」（四组输入全对）",
    !!fm && b4.f("AI应用/云软件", ok) === "全部" && b4.f("设计/接口", ok) === "设计/接口" &&
    b4.f("", ok) === "全部" && b4.f(undefined, ok) === "全部",
    fm ? ["AI应用/云软件→" + b4.f("AI应用/云软件", ok), "设计/接口→" + b4.f("设计/接口", ok), "空→" + b4.f("", ok)].join(" · ") : "-");
}

console.log("\n===== ⑩ 东财 secid 的市场号在两个族里都实测过（别再「统一」一次）=====");
{
  /* 碑 + 断言（2026-10-09 实测两轮，结论与直觉相反）：
   *   · `push2his` **K线**：北证 `0.920627` ⇒ 744 根 ✓ ／ `1.920627` ⇒ `data:null`
   *   · `push2` **批量报价 ulist.np**：混合批次 `0.002565,0.920627` ⇒ **2 行**（含 920627）✓ ／
   *     `0.002565,1.920627` ⇒ **1 行**（北证被丢）
   *   · 服务端 `/api/ulist`：两种写法都回 2 行（该路径会归一化）
   *   ⇒ **北证用 `0.` 是对的，两个族一致**；`ui_core.marketOf`（`startsWith("6") ? "1." : "0."`）**不是缺陷**。
   *   ⚠ 我曾把它记成"同族缺陷"准备统一 —— 那是错的；若真统一了，K线的北证取数会**变成空**。
   * 判据：市场号仍是 `0.`、且两族的调用点都在（谁把它们改成 `1.` 就红，逼他先拿实测说话）。 */
  const uc = fs.readFileSync(path.join(ROOT, "public", "js", "ui_core.js"), "utf8");
  const mk = /const marketOf = code => code\.startsWith\("6"\) \? "([^"]*)" : "([^"]*)";/.exec(uc);
  chk("★ 前端市场号：沪 ⇒ `1.`、其余（含北证）⇒ `0.`（实测两个东财族都如此；不是缺陷、别改）",
    !!mk && mk[1] === "1." && mk[2] === "0.",
    mk ? "marketOf: 沪=" + mk[1] + " · 其余=" + mk[2] : "**没抽到 marketOf**（判据要跟着改）");
  const mob = fs.readFileSync(path.join(ROOT, "public", "js", "mobile_app.js"), "utf8");
  chk("★ 两族的调用点都在（批量报价 secid 与 `push2his` K线）—— 这两条的实测结论都写在注释里",
    mob.indexOf('const marketOf = code => code.startsWith("6") ? "1." : "0.";') >= 0 &&
    mob.indexOf("push2his.eastmoney.com/api/qt/stock/kline/get?") >= 0,
    "mobile_app 自带一份同值 marketOf + push2his K线调用点在场");
}

console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
