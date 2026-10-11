#!/usr/bin/env node
/* =============================================================================
 * constraints.js — 「AI 工程化约束门」：把四类**最容易绕过**的规矩变成机器门
 *
 * 为什么还需要这一层（lint 已有 5 条规则，为什么不够）：
 *   lint 管的是"**代码写成什么样**"（数据根 / 行长 / 分层 / npm scripts / 内联）。
 *   但 AI 改代码时真正危险的是**另外四类**，它们都不在 lint 里，且**失败时全是静默的**：
 *
 *   ① **文档数字漂移** —— `AGENTS.md` 是被 DSH **注入每一轮上下文**的说明书。
 *      里面的可核数字（模块数 / require 处数 / 根目录文件数 …）**没有任何东西核对**。
 *      实测 2026-09-26：它在同一时刻写着"68 个运行模块"（真实 70）、"149 个文件 / 204 处"
 *      （真实 170 / 289）。**AI 会照着假数字做判断** —— 这比代码错更贵。
 *      （文档里的 `node xxx.js` 命令早就有测试守着了，`test_dashboard` 抽出来查文件是否存在；
 *       数字是这条纪律缺的另一半。）
 *   ② **"把门禁改松"以变绿** —— AI 最危险的失败模式：测试红了删断言、棘轮红了抬基线、
 *      门禁烦了从 `check` 里摘掉。**lint 自己不会发现自己的规则被删**。
 *   ③ **壳文件改了不升 `sw.js` 的 CACHE** —— 规矩写在 AGENTS.md 里，但测试只断言
 *      "版本号 ≥ 基线"，于是**任何**版本号都过 ⇒ 改壳不 bump 无人拦（老客户端静默用旧壳）。
 *   ④ **新套件忘了登记进 CI** —— `deploy/ci.sh` 里那份套件清单是手写的
 *      （实测 2026-09-26：`test_sectors_verify.js` 就漏在里面，本机绿、CI 假绿）。
 *
 * 设计原则（与 lint 的棘轮一致）：
 *   · **数据驱动**：能推导的一律推导（数字从实测来、CI 清单从 `check` 来），
 *     存进基线的只有"必须冻结的事实"（壳指纹、门禁清单、断言数）。
 *   · **`--update` 不能用来绕过规则**：它只负责"记录既成事实"，
 *     壳内容变了却没升 CACHE 时，`--update` 会**拒绝执行**（"抬基线"那条路走不通）。
 *   · **句子/条目消失也算失败**：claim 的正则匹配不到、约束项不在本次运行里 —— 一律判违规，
 *     否则"删掉那句话"就成了最省事的过门方式。
 *
 * 用法：
 *   node scripts/constraints.js --check                     # 门禁模式（默认；违例 exit 1）
 *   node scripts/constraints.js --list                      # 只打印现状（不改、不判）
 *   node scripts/constraints.js --update --reason="…"        # 重设基线（壳指纹 / 门禁清单 / 断言数）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { execFileSync } = require("child_process");
const WS = require("./ws_size.js");   /* 工作树构成的**唯一实现**（AGENTS.md 开头那组数从它取） */

/** ★ N106：`--reason=` 取**最后一个**（后来者覆盖）。`npm run constraints:update -- --reason="…"` 会把用户的参数
 *  接在 npm script **自带**的那个 `--reason=` **之后** ⇒ 取第一个会让"照抄就能用"变成"照抄记下的是模板原因"
 *  （2026-09-28 实测：临时副本里跑 `npm run … -- --reason=PROBE-LAST-WINS`，落盘的是模板原因）。 */
const reasonOf = (args) => { const h = (args || []).filter(a => String(a).indexOf("--reason=") === 0); return (h.length ? h[h.length - 1] : "--reason=（未写原因）").slice(9); };

const ROOT = path.resolve(__dirname, "..");
const BASE_FILE = path.join(__dirname, "constraints_baseline.json");
const rel = p => path.relative(ROOT, p).split(path.sep).join("/");
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");
const exists = p => fs.existsSync(path.join(ROOT, p));
const readBase = () => (exists("scripts/constraints_baseline.json") ? JSON.parse(read("scripts/constraints_baseline.json")) : {});

/* ---------------- 通用小工具（纯函数，便于离线单测） ---------------- */
function walkJs(dir) {
  const out = [];
  (function rec(d) {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) rec(p);
      else if (e.name.endsWith(".js")) out.push(p);
    }
  })(path.join(ROOT, dir));
  return out;
}
function lineCount(relPath) { return read(relPath).split("\n").length; }
/** `data/presets.js` 的「链数 / 条目数 / 唯一标的数」——deploy.md 里那段可核数字的真相源 */
function presetsCounts() {
  const vm = require("vm");
  const sb = {}; vm.createContext(sb);
  vm.runInContext(read("data/presets.js") +
    "\n;this.__c={n:Object.keys(PRESETS).length,e:0,u:{}};" +
    "for(const k of Object.keys(PRESETS)){PRESETS[k].stocks.forEach(s=>{this.__c.e++;this.__c.u[s.code]=1})}", sb);
  return [sb.__c.n, sb.__c.e, Object.keys(sb.__c.u).length];
}
/** `data/futures_data.js` 的「分组数 / 默认品种数 / 联动条目数」——deploy.md 那段的真相源 */
function futuresCounts() {
  const vm = require("vm");
  const sb = {}; vm.createContext(sb);
  vm.runInContext(read("data/futures_data.js") +
    "\n;this.__f={g:FUT_GROUPS.length,d:(FUT_DEFAULT||[]).length," +
    "t:Object.keys(FUT_MAP||{}).reduce((a,k)=>a+((((FUT_MAP[k]||{}).items)||[]).length),0)};", sb);
  return [sb.__f.g, sb.__f.d, sb.__f.t];
}
/** 从 `check_requires.js` 的真实输出里取「多少个文件 / 多少处」——文档数字的**唯一真相源** */
function requireCounts() {
  const out = execFileSync(process.execPath, [path.join(ROOT, "scripts", "check_requires.js")], { cwd: ROOT, encoding: "utf8" });
  const m = out.match(/扫描\s*(\d+)\s*个\s*\.js\s*文件[，,]\s*检查\s*(\d+)\s*处/);
  if (!m) return null;
  return { files: parseInt(m[1], 10), refs: parseInt(m[2], 10) };
}
/** `check` / `test:all` 这类复合命令拆成单条（按 && 切） */
function splitCmds(s) { return String(s || "").split("&&").map(x => x.trim()).filter(Boolean); }

/* ---------- 环路方案（`docs/LoopEngineering方案.md`）的可核数字 ----------
 * 每一处都**从唯一真相源取**（require 真模块 / 读真源码），不另抄一份数字。
 * ⚠ 这些 expect() 一律 try/catch 返回 `null`：`checkDocClaims` 对 null 的判语是
 *   "这是门禁自身的故障，不是文档的问题" —— 取不到真值时**不许静默通过**。
 * 只收"结构性数字"（规则数 / phase 数 / 链步数 / 台账上限 / 缺口窗口）：
 * 行数这类**每改必变**的不进 claim（要盯行数的是 lint 的文件长度棘轮）。 */
function loopRules() {
  try { return require(path.join(ROOT, "src", "core", "loop_diag.js")).RULES.length; } catch (e) { return null; }
}
function loopChainSteps() {
  try { return require(path.join(ROOT, "src", "server", "close_chain.js")).STEPS.length; } catch (e) { return null; }
}
function loopLedgerCap() {
  try { return require(path.join(ROOT, "src", "core", "loop_core.js")).LEDGER_CAP; } catch (e) { return null; }
}
function loopRecentDays() {
  try { return require(path.join(ROOT, "src", "core", "loop_observe.js")).DEFAULT_RECENT; } catch (e) { return null; }
}
/** ★ N210：环路**守卫套件数** = `test/test_loop*.js` 的个数（唯一真相源 = 目录里真有的文件）。
 *  为什么它值得一条 claim：这个数在两份文档里都出现过，而**此前没有任何机器门**核它 ——
 *  实测已经漂了：`docs/LoopEngineering方案.md` §九 写着「十套」而仓库里是 **12 套**（漏的是 N103 的
 *  `test_loop_round.js` 与 N113 的 `test_loop_manual_cli.js`，两份文档的枚举都没跟上）。
 *  文档是给人 / 给 AI 的上下文：数错了，"守卫都在这儿"这句话就变成了没人核的假话。 */
function loopGuardSuites() {
  try { return fs.readdirSync(path.join(ROOT, "test")).filter(f => /^test_loop.*\.js$/.test(f)).length; } catch (e) { return null; }
}
/** `loop_core` 里出现过的 phase 名（`result.phase = …` 那些行）去掉只在 CLI 侧的 `dry`。
 *  ⚠ 词法扫描：`result.phase` 的赋值**改了写法**（例如常量表）会让这个数字掉下来 ——
 *  那是**响亮地报错**（文档写 8、实测 N），不是静默放过；改写法时同步改这里。 */
function loopPhases() {
  try {
    const names = new Set();
    /* ★ N118：phase 派生搬进了 `loop_phase.js` ⇒ **两处都要读**（口径不变，仍是"`result.phase` 被赋值的那几个
     *   取值"）。⚠ 那天它当场抓出真漂移：只读 `loop_core.js` 会从 8 掉到 5 —— 判据盯的是**取值集合**，
     *   不是"写在哪个文件里"。 */
    ["loop_core.js", "loop_phase.js"].forEach(f =>
      read(path.join("src", "core", f)).split("\n").filter(l => /result\.phase\s*=/.test(l))
        .forEach(l => (l.match(/"([a-z]+)"/g) || []).forEach(q => names.add(q.slice(1, -1)))));
    names.delete("dry");
    return names.size;
  } catch (e) { return null; }
}
/** 每个测试文件里的断言站点数（`chk(` 调用）—— 防"删断言让门变绿" */
function assertSites() {
  const dir = path.join(ROOT, "test");
  const out = {};
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith(".js")).sort()) {
    out[f] = (fs.readFileSync(path.join(dir, f), "utf8").match(/\bchk\s*\(/g) || []).length;
  }
  return out;
}

/* =============================================================================
 * ① 文档数字自检 —— 三份"说明书"里的可核数字必须等于实测：
 *   `AGENTS.md`（每轮注入 AI 的上下文）· `docs/deploy.md`（照它部署的人）·
 *   `docs/LoopEngineering方案.md`（环路自己的契约）。三份都只收**结构性数字**，
 *   高波动的给 `tol` 带宽，历史快照位写 `null`（不核）。
 *   `expect` 返回数组，与正则捕获组**位置对应**；某一位写 `null` = 该数字是历史快照，不核。
 * ==========================================================================*/
const DOC_CLAIMS = [
  { id: "src-modules", file: "AGENTS.md", re: /\*\*(\d+)\*\* 个运行模块在 `src\/`/g,
    what: "src/ 下的运行模块数", expect: () => [walkJs("src").length] },
  { id: "requires", file: "AGENTS.md", re: /当前\s*(\d+)\s*个文件\s*\/\s*(\d+)\s*处/g,
    what: "check_requires 的「文件数 / 处数」（**高波动** ⇒ 带宽 ±4 / ±8 ≈ 3 个工作日）",
    /* 2026-09-27 收窄（用户点名：原 ±10 / ±25 太松，能静默漂很久）。实测依据：
     *   可测 git 历史只有 3 天（改造高峰）⇒ **+2.5 处/天**、文件数**方向不定**（本轮拆分/归档后 −14）；
     *   ±8 处 ⇒ 约 3 个工作日、±4 文件 ⇒ 约 4 个工作日。⚠ 代价：AGENTS.md 那两处要**约每周**刷一次
     *   （不刷就红，这正是要的性质 —— 别让假数字活着）。 */
    tol: [4, 8],
    expect: () => { const c = requireCounts(); return c ? [c.files, c.refs] : null; } },
  { id: "root-files", file: "AGENTS.md", re: /根目录\s*(\d+)\s*→\s*(\d+)\s*个文件/g,
    what: "根目录文件数（第 1 位是历史快照，不核）",
    expect: () => [null, fs.readdirSync(ROOT).filter(f => fs.statSync(path.join(ROOT, f)).isFile()).length] },
  { id: "tools-dev", file: "AGENTS.md", re: /`tools\/dev`\s*(\d+)\s*→\s*(\d+)/g,
    what: "tools/dev 的脚本数（第 1 位是历史快照，不核）", expect: () => [null, walkJs("tools/dev").length] },
  { id: "picks-core-lines", file: "AGENTS.md", re: /`picks_core\.js`\s*(\d+)\s*→\s*\*\*(\d+)\*\*\s*行/g,
    what: "picks_core.js 行数（第 1 位是历史快照，不核）", expect: () => [null, lineCount("src/core/picks_core.js")] },
  { id: "picks-split-modules", file: "AGENTS.md", re: /拆出\s*\*\*(\d+)\*\*\s*个模块/g,
    what: "从 picks_core 拆出的模块数",
    expect: () => [fs.readdirSync(path.join(ROOT, "src", "core"))
      .filter(f => /^picks_.*\.js$/.test(f) && f !== "picks_core.js").length] },
  /* ★ deploy.md 也纳入"文档数字"（2026-09-26 用户点名）：这两处是部署说明书里最容易悄悄过期、
   *   又最容易被照着信的（链数变了/条目变了，部署的人不会知道） */
  { id: "deploy-presets", file: "docs/deploy.md", re: /(\d+)\s*套\s*\/\s*(\d+)\s*条记录\s*\/\s*(\d+)\s*只唯一标的/g,
    what: "presets.js 的「链数 / 条目数 / 唯一标的数」", expect: () => presetsCounts() },
  { id: "deploy-node", file: "docs/deploy.md", re: /Node\.js（≥(\d+)）/g,
    what: "package.json 的 engines.node 下限",
    expect: () => [parseInt(String(JSON.parse(read("package.json")).engines.node).replace(/\D/g, ""), 10)] },
  /* ★ 这条是"加了 claim 才发现的漂移"：上线时文档写 7 分组 / 37 品种 / 179 条，
   *   实测 **8 / 45 / 190**（期货扩到三族后没人回来改部署文档）—— 已按实测更正并锁住。 */
  { id: "deploy-futures", file: "docs/deploy.md", re: /（(\d+)\s*分组\s*\/\s*(\d+)\s*个默认品种\s*\/\s*期货→A股联动\s*(\d+)\s*条/g,
    what: "futures_data.js 的「分组数 / 默认品种数 / 联动条目数」", expect: () => futuresCounts() },
  /* ★ 2026-09-27（用户点名）：`docs/LoopEngineering方案.md` 也纳入文档数字门。
   *   为什么它值得：这份方案是环路自己的**契约**，读它的人（与人喂给 AI 的上下文）会照着它的数字做判断；
   *   而 §九 自己那一节讲的就是"别再让文档说假话"。**纳入当天就抓到一处真漂移**：
   *   它写着 `test_loop_safety（71 项）`，而 `scripts/assert_counts.json` 的基线里记的是 **73**（reason 就写着「71→73」）。 */
  { id: "loop-rules", file: "docs/LoopEngineering方案.md", re: /\*\*表里就是这\s*(\d+)\s*条\*\*/g,
    what: "loop_diag.RULES 的条数（加规则必须同时加覆盖用例）",
    expect: () => { const n = loopRules(); return n == null ? null : [n]; } },
  { id: "loop-phases", file: "docs/LoopEngineering红线.md", re: /清单共\s*(\d+)\s*个/g,
    what: "loop_core 的 phase 个数（R10 那 8 个；CLI 侧的 dry 不算）",
    expect: () => { const n = loopPhases(); return n == null ? null : [n]; } },
  { id: "loop-chain-steps", file: "docs/LoopEngineering方案.md", re: /（(\d+)\s*步收盘链）/g,
    what: "close_chain.STEPS 的步数",
    expect: () => { const n = loopChainSteps(); return n == null ? null : [n]; } },
  { id: "loop-ledger-cap", file: "docs/LoopEngineering方案.md", re: /保留最近\s*(\d+)\s*轮/g,
    what: "loop_core.LEDGER_CAP（台账保留轮数）",
    expect: () => { const n = loopLedgerCap(); return n == null ? null : [n]; } },
  { id: "loop-recent-days", file: "docs/LoopEngineering红线.md", re: /`--recent-days`（默认\s*(\d+)\s*）/g,
    what: "loop_observe.DEFAULT_RECENT（R6 的缺口窗口）",
    expect: () => { const n = loopRecentDays(); return n == null ? null : [n]; } },
  /* ★ N210：守卫**套件数**（两份文档各一条）。加它的当天就抓到一处真漂移：本文件 §九 写着「十套」而实测 **12**
   *   （漏 N103 的 round / N113 的 manual_cli）。⚠ 正则必须**锚到那句主张**：本文档里还有一处历史 N 条目
   *   写着「**八套** + 站点下限」（那是当时的事实，属历史记录、**不该**被拉平）⇒ 只认 `守卫在**N 套**（里）`。 */
  { id: "loop-guards-plan", file: "docs/LoopEngineering方案.md", re: /守卫在\*\*([一二三四五六七八九十]+|\d+)\s*套\*\*里/g, parse: cn2num,
    what: "环路守卫套件数（`test/test_loop*.js` 的个数）",
    expect: () => { const n = loopGuardSuites(); return n == null ? null : [n]; } },
  { id: "loop-guards-agents", file: "AGENTS.md", re: /守卫在\*\*([一二三四五六七八九十]+|\d+)\s*套\*\*/g, parse: cn2num,
    what: "环路守卫套件数（同一个实测值；AGENTS.md 是每轮注入 AI 的说明书）",
    expect: () => { const n = loopGuardSuites(); return n == null ? null : [n]; } },
  /* ★ 2026-09-27（用户点名）：**高波动数字**也要进 claim —— 用**带宽**，不是写死。
   *   口径的唯一实现是 `scripts/ws_size.js`（正文那句"工作树（不含 .git / node_modules）"就是它）。
   *   带宽：文件 ±12 / MB ±2 / 占比 ±1 点 / 源码 MB ±1（**2026-09-27 由 ±25/±10/±3 收窄**，
   *   用户点名"原带宽太松 ⇒ 能静默漂到带宽边缘"）。实测依据（`data/` 生成物自身口径）：
   *   `daily_bars_long` 27.0 + `flows_long` 12.3 + `cyq_bars_long` 6.9 + `history/` 285.2 KB/天
   *   ⇒ **0.324 MB/天**（±2MB ≈ 6 天）；逐日存档 4 个目录各 +1 文件 ⇒ **≈4 文件/工作日**
   *   （±12 ≈ 3 个工作日）；占比实测**每月动 <0.1 点** ⇒ ±1 足以抓住"口径被换掉"
   *   （把 `backups/` 排除出去会让占比从 96% 掉到 3%）。
   *   ⚠ 代价：AGENTS.md 头条要**约每周**刷一次（不刷就红）——这正是要的性质。
   *   它抓的是**量级跑偏或口径被悄悄换掉**，不抓"今天比昨天多了两个存档"。 */
  { id: "ws-size", file: "AGENTS.md",
    re: /工作树（\*\*不含\*\* `\.git` \/ `node_modules`）实测 \*\*(\d+)\*\* 个文件 \/ \*\*(\d+)\*\* MB，其中 \*\*(\d+)\*\*%/g,
    what: "工作树的「文件数 / 体积 MB / 非源码体积占比」（**高波动** ⇒ 带宽 ±12 / ±2 / ±1）",
    tol: [12, 2, 1],
    expect: () => { const c = WS.compose(ROOT); return [c.files, Math.round(c.mb), c.noisePct]; } },
  { id: "ws-code-mb", file: "AGENTS.md", re: /真正的源码\/配置\/测试\/文档只有 \*\*(\d+)\*\* MB/g,
    what: "非体积目录的体积 MB（同一口径；**高波动** ⇒ 带宽 ±1）", tol: [1],
    expect: () => { const c = WS.compose(ROOT); return [Math.round(c.codeMb)]; } }
];

/* =============================================================================
 * ② 文档**清单**自检 —— `docs/deploy.md` 的「部署文件清单」每一行都必须能解析到真实文件
 *   为什么值得一条门禁：P1–P7 把文件全搬进了 `src/*`、`public/*`、`data/`，而 deploy.md 的清单写的是
 *   **扁平 URL 名**（`picks_core.js` / `presets.js`…）—— 那种"文档列着、文件早改名/搬走"的漂移
 *   不会让任何测试变红，只会让照文档部署的人在服务器上撞墙（与 AGENTS.md 的 `node xxx.js` 门禁同一类）。
 *   ⚠ 解析规则：URL 名走 `static_paths.resolveStatic`（与 server.js/打包器同一份真相源），
 *     再退到"仓库根 / data/ / public/js/ / src 各子目录"，最后才判失败。
 * ==========================================================================*/
const PATH_CLAIMS = [
  { id: "deploy-filelist", file: "docs/deploy.md", heading: /^##\s*一、部署文件清单/,
    what: "deploy.md「部署文件清单」的每一行" }
];

/** 从某标题下的**表格**里抽第一列的反引号名字（纯函数）。
 *  ★ 跳过最后一列含「运行时生成」的行：这些文件是运行期按需创建的，部署包里不一定有，
 *    不应纳入「部署文件清单」的存在性校验（否则未生成过的文件会误报违例）。 */
function extractTableNames(text, headingRe) {
  const lines = String(text || "").split("\n");
  let i = lines.findIndex(l => headingRe.test(l));
  if (i < 0) return null;                       /* 标题都没了 ⇒ 由调用方判失败 */
  const names = [];
  for (i++; i < lines.length; i++) {
    const l = lines[i];
    const m = l.match(/^\|\s*`([^`]+)`\s*\|/);
    if (m) {
      /* 跳过「运行时生成」标记的行（最后一列含该字样） */
      if (/运行时生成/.test(l)) continue;
      names.push(m[1]);
      continue;
    }
    if (names.length && !/^\s*\|/.test(l)) break;   /* 表格结束 */
  }
  return names;
}

/** 逐行核对"能否解析到真实文件" → [{id, ok, detail}]（resolver 由调用方注入，故可离线单测） */
function checkDocPaths(docs, specs, resolve) {
  const out = [];
  for (const s of specs) {
    const text = docs[s.file];
    if (text == null) { out.push({ id: s.id, ok: false, detail: s.file + " 不存在" }); continue; }
    const names = extractTableNames(text, s.heading);
    if (names == null) { out.push({ id: s.id, ok: false, detail: s.file + " 里找不到标题 " + s.heading.source + "（标题被删也算违例）" }); continue; }
    if (!names.length) { out.push({ id: s.id, ok: false, detail: s.file + " 的「" + s.what + "」一行都没抽到（表格被删/改格式？）" }); continue; }
    const miss = names.filter(n => !resolve(n));
    out.push({ id: s.id, ok: !miss.length, detail: miss.length
      ? s.what + "：**" + miss.length + "/" + names.length + " 行指向的文件不存在** —— " + miss.join("、")
      : s.what + " " + names.length + " 行全部指向真实文件" });
  }
  return out;
}

/** 生产用的解析器：URL 名 → 真实文件（与 server.js / 打包器共用 static_paths） */
function makeDocPathResolver(SP) {
  const DIRS = ["", "data", "public", "public/js", "public/css", "src/core", "src/fetch", "src/server", "src/shared"];
  return name => {
    if (DIRS.some(d => fs.existsSync(path.join(ROOT, d, name)))) return true;
    try { return !!SP.resolveStatic(name); } catch (e) { return false; }
  };
}

/* =============================================================================
 * ②b AGENTS.md 的**字节预算**（2026-09-27 用户点名）
 *   与前一条同源：AGENTS.md 是**每轮注入 AI 上下文的说明书**，而 DSH 的指令预算 **65536 字节** ——
 *   超了**注入副本会被静默截断**（实测当天连续四次：65412/65443/65516/65641 都被截到 **65244**，
 *   日志写 `truncated AGENTS.md from X to 65244`，**§6 之后 AI 直接看不到**）。
 *   ⇒ 有效上限 = **65536 − DSH 自身注入开销 ≈292 字节 ≈ 65244**，所以本门按 **65200** 卡（留 44 字节余量）。
 *   ⇒ 往这一页加字**必须先减字**；真需要更长就**搬去 `docs/`**（本页只留结论与入口）。
 *   ⚠ 预算是**外部事实**（DSH 给的），不由本仓调 ⇒ 硬编码常量，**不进基线**（没有"调高"这条路）。
 * ==========================================================================*/
const AGENTS_BUDGET = 65200;
function agentsBudget(bytes) {
  if (bytes == null || !(bytes >= 0)) return { ok: false, detail: "读不到 AGENTS.md 的字节数（**不许当通过**）" };
  if (bytes > AGENTS_BUDGET) return { ok: false, detail: "AGENTS.md 已 " + bytes + " 字节 > 预算 " + AGENTS_BUDGET +
    "：超了 DSH 会把**注入 AI 的副本**静默截断（§6 之后读不到）⇒ 要么**精简**（加字必须先减字），" +
    "要么把大段内容**搬去 `docs/`**（本页只留结论与入口）" };
  return { ok: true, detail: bytes + " / " + AGENTS_BUDGET + " 字节（余 " + (AGENTS_BUDGET - bytes) + "）" };
}
function agentsState() {
  try { return fs.statSync(path.join(ROOT, "AGENTS.md")).size; } catch (e) { return null; }
}

/* =============================================================================
 * ③ roadmap 体量门禁 —— 逐轮日志是**只追加**的，所以它天然会无限膨胀
 *   实测 2026-09-26：`roadmap.md` **4036 行 / 307KB / 61 节**，归档区 `2026-Q3.md` **7069 行 / 556KB**
 *   （归档区比主文件还大）。而 AGENTS.md §6 早写着"主文件只留最近 40 节（约 185KB）"——
 *   **规则失效了**，因为归档是**手动**的（`archive_roadmap.js` 没人跑）。
 *   这一条就是补上那个"没人跑"：给主文件一个**硬上限**，超了必须先归档再追加。
 *   ⚠ 上限只许**调低**（与其它棘轮同一个道理），调高要显式带环境变量。
 * ==========================================================================*/
const DEFAULT_ROADMAP_CAP = 4500;
const DEFAULT_SHARD_CAP = 2500;      /* 单个归档分片的上限，与 archive_roadmap.js 的 --max-lines 默认值一致 */
const DEFAULT_MAX_QUARTERS = 4;      /* 归档区保留期（季），与 archive_roadmap.js 的 --keep-quarters 默认值一致 */
function roadmapState() {
  const main = read("docs/roadmap.md");
  const ml = main.split("\n");
  const arch = [];
  let archLines = 0;
  const dir = path.join(ROOT, "docs", "roadmap");
  try {
    for (const f of fs.readdirSync(dir).filter(n => n.endsWith(".md")).sort()) {
      const t = read("docs/roadmap/" + f);
      const n = t.split("\n").length;
      archLines += n;
      arch.push({ f: f, lines: n, sections: (t.match(/^##\s/gm) || []).length });
    }
  } catch (e) { /* 归档区不存在也合法（还没归档过） */ }
  return { lines: ml.length, sections: ml.filter(l => /^##\s/.test(l)).length,
    kb: Math.round(main.length / 1024), archLines: archLines, arch: arch,
    quarters: [...new Set(arch.map(x => x.f.replace(/-\d+\.md$/, "").replace(/\.md$/, "")))].sort() };
}
function compareRoadmap(cur, base) {
  const v = [], n = [];
  const cap = (base && base.maxLines) || DEFAULT_ROADMAP_CAP;
  const shardCap = (base && base.maxShardLines) || DEFAULT_SHARD_CAP;
  const maxQ = (base && base.maxQuarters != null) ? base.maxQuarters : DEFAULT_MAX_QUARTERS;
  const realQ = (cur.quarters || []).filter(q => /^\d{4}-Q\d$/.test(q));   /* `unknown` 不算季度、不参与保留期 */
  n.push("roadmap.md " + cur.lines + " 行 / " + cur.sections + " 节 / " + cur.kb + "KB（上限 " + cap + "）" +
    " ｜ 归档区 " + cur.archLines + " 行 / " + cur.arch.length + " 片 / " + realQ.length + " 季（单片上限 " + shardCap +
    "、保留期 " + maxQ + " 季）" + (cur.arch.length ? "：" + cur.arch.map(x => x.f + " " + x.lines).join("、") : ""));
  if (cur.lines > cap) {
    /* ★ N224：命令里的 keep **必须算出来** —— 写死的值可能一节都搬不动（`keep` 按**全部节**数，
     *   而文件开头那些无日期的"结论先行/摘要"节 `keepAlways` 搬不走**也占名额**）：实测 2026-09-30
     *   主文件 1522 行 / 40 节，`--keep=40` 与 `--keep=39` 都印「没有需要归档的节」，`--keep=38` 才真搬 1 节 / 47 行。 */
    const keep224 = require("./roadmap_sections.js").adviseKeep(read("docs/roadmap.md").split("\n"), cap);
    v.push("roadmap.md 已 " + cur.lines + " 行 > 上限 " + cap + "：**先归档再追加** —— " +
      (keep224 ? "`node scripts/archive_roadmap.js --keep=" + keep224 + "`" : "`node scripts/archive_roadmap.js --keep=<N>`") +
      "（这个 `keep` 是按**当前节数与体量**算出来的：小到真能把主文件压到 " + cap + " 行以下；先不加 `--apply` 看将搬哪些节）" +
      "，确认后加 `--apply` 执行（节内文字逐字节照搬）；做法与取舍见 `docs/roadmap瘦身方案.md`");
  }
  /* 归档区自己也会长成胖子：单片超限就要分片（否则"主文件瘦了、归档区胖了"只是搬家） */
  const over = cur.arch.filter(x => x.lines > shardCap);
  if (over.length) {
    v.push("归档区有 " + over.length + " 片超过 " + shardCap + " 行（" + over.map(x => x.f + " " + x.lines + " 行").join("、") +
      "）：跑 `node scripts/archive_roadmap.js --rebalance --apply --max-lines=" + shardCap + "` 按整节重新分片（节内逐字节照搬）");
  }
  /* 保留期：归档区只留最近 N 季，更早的**移出**到 backups/roadmap-archive/（只移不删，永不删审计链） */
  if (realQ.length > maxQ) {
    v.push("归档区有 " + realQ.length + " 个季度 > 保留期 " + maxQ + " 季（" + realQ.join("、") +
      "）：跑 `node scripts/archive_roadmap.js --keep-quarters=" + maxQ + " --apply` —— 更早的季度会**移出**到 " +
      "`backups/roadmap-archive/`（`backups/` 在 .gitignore 里 ⇒ 离开版控但**仍在磁盘上**，脚本从不删除）");
  }
  return { violations: v, notes: n };
}

/** 中文数字 → 整数（只支持文档里真用到的写法：一~九十九，例如「十」「十二」「二十」「八」）。
 *  ★ N210：两份文档的**套件数**写的是中文数字（「守卫在**十二套**里」），而 claim 的解析器只认 ASCII 数字 ——
 *  这正是加 `loop-guards-*` 时当场踩到的：正则只认 `\d+` ⇒ 报"找不到那句话"（假红）。
 *  ⚠ 而如果只是把正则放宽、不解析，`parseInt("十二")` = NaN ⇒ `Math.abs(NaN - 12) > tol` 是 **false**
 *  ⇒ **静默通过**（门禁自己的故障当成了通过）。所以下面加了 `Number.isFinite` 守卫。 */
function cn2num(s) {
  const t = String(s).trim();
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  const D = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const m = /^([一二三四五六七八九])?十([一二三四五六七八九])?$/.exec(t);
  if (m) return (m[1] ? D[m[1]] : 1) * 10 + (m[2] ? D[m[2]] : 0);
  return D[t] || NaN;
}
/** 逐条 claim 求值 → [{id, ok, detail}]（纯逻辑：doc 文本由调用方给，故可离线喂假数据单测） */
function checkDocClaims(docs, claims) {
  const out = [];
  for (const c of claims) {
    const text = docs[c.file];
    if (text == null) { out.push({ id: c.id, ok: false, detail: c.file + " 不存在（无法核对「" + c.what + "」）" }); continue; }
    const want = c.expect();
    if (want == null) { out.push({ id: c.id, ok: false, detail: "无法取得实测值（" + c.what + "）——这是门禁自身的故障，不是文档的问题" }); continue; }
    const re = new RegExp(c.re.source, c.re.flags);
    const hits = [];
    let m;
    while ((m = re.exec(text))) { hits.push(m); if (m.index === re.lastIndex) re.lastIndex++; /* 防零宽匹配死循环 */ }
    if (!hits.length) {
      out.push({ id: c.id, ok: false, detail: "在 " + c.file + " 里找不到「" + c.what + "」那句话（正则 " + c.re.source + " 不匹配）——删掉句子不算过门" });
      continue;
    }
    const bads = [];
    hits.forEach(mm => want.forEach((w, i) => {
      if (w == null) return;
      const raw = mm[i + 1];
      const got = typeof c.parse === "function" ? c.parse(raw) : parseInt(raw, 10);
      /* ★ N210：解析不出来**必须报错**（默认 `parseInt` 给 NaN，而 `NaN > tol` 恒 false ⇒ 会让整条 claim 静默通过）。
       *   这是门禁自身的故障，不能当通过 —— 与上面"取不到实测值"同一条纪律。 */
      if (!Number.isFinite(got)) { bads.push(c.file + " 里那个数字解析不出来（捕获到「" + raw + "」）——别让它静默通过"); return; }
      /* ★ 容差：**高波动**的数字（如 require 处数——每加一个 .js 就变）必须给带宽，
       *   否则"每加一个文件就要改一次文档"⇒ 规矩退化成流程噪音（与 lint 的 TOLERANCE=5 同一个道理）。
       *   带宽只放宽"轻微滞后"，**真正的陈旧照样抓得住**：原缺陷是文档写 149、实测 168（差 19 > 10）。 */
      const tol = Array.isArray(c.tol) ? (c.tol[i] || 0) : (c.tol || 0);
      if (Math.abs(got - w) > tol) bads.push(c.file + " 写 " + got + "，实测 " + w + (tol ? "（超出容差 ±" + tol + "）" : ""));
    }));
    out.push({ id: c.id, ok: !bads.length, detail: bads.length ? bads.join("；") : (c.what + " 一致（" + want.filter(x => x != null).join(" / ") + "）") });
  }
  return out;
}

/* =============================================================================
 * ② 壳缓存指纹 —— `sw.js` 的 SHELL 文件内容变了，CACHE 版本就必须变
 *   为什么用指纹而不是"版本号变大"：`CACHE = "dsh-shell-v999"` 也能过"≥基线"的断言，
 *   而**忘记 bump** 与"bump 了但没改文件"在版本号上完全一样 —— 指纹才分得清。
 *   ⚠ 已知不可解析的 SHELL 条目要**入基线**：`./m` 是服务端的移动端短链
 *     （`server.js` 里 `/m` → `/mobile.html`），静态解析当然解析不到，不是坏条目。
 *     集合与基线不一致（新增/删除）就报错，避免"真正的拼错"藏在 note 里没人看。
 * ==========================================================================*/
/** 壳指纹规则版本 —— 规则本身变了（例如把生成数据排除出去）时，旧基线**不可比**，
 *  必须显式重建而不是当成"内容变了"。没有这个标记，一次静默的规则修正会把自己误报成 CACHE 没升。 */
const SHELL_RULE = "code-only-v2";
function readShell() {
  const sw = read("public/sw.js");
  const cache = (sw.match(/const CACHE = "([^"]+)"/) || [])[1] || null;
  const block = (sw.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || "";
  const entries = [...block.matchAll(/"\.\/([^"]*)"/g)].map(m => m[1]);
  /* ★ SW 缓存禁用态检测：fetch handler 里没有 `e.respondWith` ⇒ SW 不接管网络请求，
   *   CACHE 版本号失去意义（老客户端不会命中旧壳）。此时跳过"内容变了但 CACHE 没升"的违例，
   *   避免对已有意禁用的架构变更反复要求 bump 版本号。判据稳定：只看代码结构，不看注释。 */
  const fetchHandler = (sw.match(/self\.addEventListener\(\s*["']fetch["'][\s\S]*?\)\s*;/) || [])[0] || "";
  const disabled = !!fetchHandler && !/respondWith/.test(fetchHandler);
  return { cache, entries, disabled };
}
/** ★ N209：「SHELL 里哪些条目是**生成数据**」按**仓库自己的 `data/`** 判（`fs.existsSync(<ROOT>/data/<名>)`），
 *  **不许**再按"`resolveStatic` 解析出来的路径在不在 `data/` 下"判 —— 那个判法把"数据根"耦合进了壳指纹：
 *  数据根被重定向时（`DSH_DATA_DIR`，`test_data_state_counts` 就是这种口径；全新 clone 也是）解析出来的路径
 *  在 ROOT **之外** ⇒ `presets/us_data/futures_data` 三条**混进指纹**、另外 5 条变成"不可静态解析"
 *  ⇒ 与基线一比就是**两条假违例**（实测：未生成口径下 `constraints --check` exit 1、`lint` 连带红 ⇒ 整门红
 *  ⇒ 环路 R3 会回滚真代码）。⚠ 也别用 `sw.js` 的 `DATA_FILES` 名单代替：那份名单里还有 `quality.js`（在
 *  `src/core/`，**属于壳指纹**）与 4 个不在 SHELL 里的包 ⇒ 直接用会改变指纹（实测：本体口径当场红）。
 *  `data/` 是**发布布局**（P4），与数据根是否被重定向无关 ⇒ 判据稳定。 */
const isRepoDataFile = name => fs.existsSync(path.join(ROOT, "data", name));
function shellState(SP) {
  const { cache, entries, disabled } = readShell();
  const files = {}, unresolved = [], dataEntries = [];
  for (const e of entries) {
    /* ★ 排除**生成数据**（SHELL 里有 8 个：presets / daily_bars / character_data / events / fin / h1 /
     *   us / futures_data）。它们每天由收盘链重写，而且**同时**登记在 `sw.js` 的 `DATA_FILES` 里
     *   （network-first，本就不靠 CACHE 失效）⇒ 把它们算进指纹，数据一刷新就会误报"壳文件变了但 CACHE 没升"。
     *   实测 2026-09-26 误报过一次：character_data / daily_bars / events_data 当天 12:02–12:04 被收盘链重写，
     *   指纹就变了。CACHE 该管的是**壳代码**（AGENTS.md 的原话也是"页面 / render_table.js / mobile_app.js 这些壳文件"）。 */
    if (isRepoDataFile(e)) { dataEntries.push(e); continue; }
    const p = SP.resolveStatic(e);
    if (!p || !fs.existsSync(p)) { unresolved.push(e); continue; }
    files[e] = crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex").slice(0, 12);
  }
  const digest = crypto.createHash("sha1")
    .update(Object.keys(files).sort().map(k => k + ":" + files[k]).join("\n")).digest("hex").slice(0, 12);
  return { cache, count: entries.length, digest, files, unresolved: unresolved.slice().sort(), dataEntries: dataEntries.sort(), disabled: !!disabled };
}
/** 纯比较逻辑（可离线单测）：返回 {violations:[], notes:[]} */
function compareShell(cur, base) {
  const v = [], n = [];
  if (!base) return { violations: ["尚未建立壳指纹基线：跑 node scripts/constraints.js --update --reason=\"首次建立\""], notes: [] };
  if (base.rule !== SHELL_RULE) {
    return { violations: ["壳指纹规则已升级到 " + SHELL_RULE + "（旧基线把 SHELL 里 " + (cur.dataEntries || []).length +
      " 个**生成数据**条目也算进了指纹 ⇒ 数据一刷新就误报）：跑 node scripts/constraints.js --update --reason=\"壳指纹规则升级\" 重建基线"], notes: [] };
  }
  if (JSON.stringify(cur.unresolved) !== JSON.stringify(base.unresolved || [])) {
    v.push("SHELL 里**无法静态解析**的条目变了（基线 [" + (base.unresolved || []).join(", ") + "] ⇒ 现在 [" + cur.unresolved.join(", ") + "]）：" +
      "新增的多半是拼错的路径；若确实是服务端路由别名，跑 --update 记进基线并写清原因");
  }
  const contentChanged = cur.digest !== base.digest;
  const cacheChanged = cur.cache !== base.cache;
  if (cur.disabled) {
    /* ★ SW 缓存已禁用（fetch handler 无 respondWith）：CACHE 版本号不参与校验。
     *   仍检查 unresolved（拼错路径与 SW 是否禁用无关）；内容/版本变化只记 note 不报违例。 */
    if (contentChanged || cacheChanged) {
      n.push("SW 缓存已禁用（fetch handler 无 respondWith），CACHE " + cur.cache + " 与指纹 " + cur.digest +
        " 不参与校验（另 " + (cur.dataEntries || []).length + " 个生成数据条目也不参与）");
    } else {
      n.push("SW 缓存已禁用，壳代码 " + Object.keys(cur.files || {}).length + " 个条目 / 指纹 " + cur.digest + " 稳定");
    }
  } else if (contentChanged && !cacheChanged) {
    v.push("壳文件内容变了但 public/sw.js 的 CACHE 仍是 " + cur.cache + "（老客户端会一直命中旧壳）：先升 CACHE，再跑 --update");
  } else if (cacheChanged) {
    v.push("CACHE 已从 " + base.cache + " 变为 " + cur.cache + "，但基线指纹还是旧的 —— " +
      "跑 node scripts/constraints.js --update --reason=\"…\" 让它同步（不同步这条门禁就失效了）");
  } else {
    n.push("壳代码 " + Object.keys(cur.files || {}).length + " 个条目 / 指纹 " + cur.digest + " 与 CACHE " + cur.cache + " 同步" +
      "（另 " + (cur.dataEntries || []).length + " 个生成数据条目不参与指纹）");
  }
  return { violations: v, notes: n };
}

/* =============================================================================
 * ③ 门禁只许变强 —— 命令集合 / lint 规则数 / 断言站点数 / **棘轮自己的常量**
 * ==========================================================================*/
/** ★ N167：**棘轮的实现常量也要能被盯住** —— N165 保住了"基线文件被改"，但改**实现**同样能把门禁改松：
 *   实测（2026-09-29）`grep HARD_CAP|TOLERANCE test/` = **0 处** ⇒ 把 `lint.js` 的容差从 5 调到 999，
 *   文件长度规则就**一条都不报**（而门面上还写着"热点文件只许拆分"）；把 `DOC_CLAIMS[].tol` 的带宽放宽，
 *   文档里的假数字也不会再红。这里把两者抽成可单测的纯函数，`compareGates` 只许它们**收紧**。 */
function lintKnobs(src) {
  const num = (n) => { const m = new RegExp("const\\s+" + n + "\\s*=\\s*(\\d+)").exec(String(src || "")); return m ? Number(m[1]) : null; };
  return { tolerance: num("TOLERANCE"), hardCap: num("HARD_CAP") };
}
/** claim 的容差带宽（按 `id` 记成数组）；没写 `tol` 的 claim 不进表（= 不核，不参与"只许收窄"）。 */
function claimTols(claims) {
  const out = {};
  (claims || DOC_CLAIMS).forEach(c => { const t = Array.isArray(c.tol) ? c.tol : (c.tol == null ? [] : [c.tol]); if (t.length) out[c.id] = t.map(Number); });
  return out;
}
function gateState() {
  const pkg = JSON.parse(read("package.json"));
  const lint = read("scripts/lint.js");
  const checkCmds = splitCmds(pkg.scripts && pkg.scripts.check);
  return {
    checkCmds,
    testAllCmds: splitCmds(pkg.scripts && pkg.scripts["test:all"]),
    lintRules: (lint.match(/log\("[①-⑩]/g) || []).length,
    lintKnobs: lintKnobs(lint),                  /* ★ N167 */
    claimTols: claimTols(),                      /* ★ N167 */
    asserts: assertSites(),
    suites: checkCmds.filter(c => /test\/[\w.]+\.js$/.test(c)).map(c => (c.match(/test\/[\w.]+\.js/) || [])[0])
  };
}
/** 纯比较逻辑（可离线单测） */
function compareGates(cur, base) {
  const v = [], n = [];
  if (!base) return { violations: ["尚未建立门禁基线：跑 node scripts/constraints.js --update --reason=\"首次建立\""], notes: [] };
  const miss = (arr, baseArr, label) => {
    const set = new Set(arr);
    (baseArr || []).forEach(c => { if (!set.has(c)) v.push(label + " 里的 `" + c + "` 被移除了（门禁只许变强：要摘必须改基线并写清原因）"); });
  };
  miss(cur.checkCmds, base.checkCmds, "scripts.check");
  miss(cur.testAllCmds, base.testAllCmds, "scripts.test:all");
  if (cur.lintRules < (base.lintRules || 0)) v.push("lint 规则数从 " + base.lintRules + " 降到 " + cur.lintRules + "（不许删规则）");
  else n.push("lint 规则 " + cur.lintRules + " 条（基线 " + base.lintRules + "）");
  let dropped = 0;
  Object.keys(base.asserts || {}).forEach(f => {
    const now = cur.asserts[f];
    if (now == null) { dropped++; v.push("测试文件 test/" + f + " 不见了（基线里有 " + base.asserts[f] + " 个断言站点）"); return; }
    if (now < base.asserts[f]) { dropped++; v.push("test/" + f + " 的断言站点从 " + base.asserts[f] + " 降到 " + now + "（删断言让门变绿是最危险的改法）"); }
  });
  /* ★ N391：**新套件必须先入断言站点基线**。
   *   上面那个循环只遍历 `base.asserts` 的键 ⇒ 新加的 `test_*.js` **一律无人看守**：
   *   它在 `checkCmds` 里跑、在 `assert_counts` 里出项数，但**删光它内部的 `chk(` 也不会红**。
   *   实测（2026-10-03）：47 个 test/*.js 里 45 个有基线，缺的正是刚建的两套固定向量 ⇒ 这条洞
   *   是"新文件悄悄绕开棘轮"，不是偶发。清单取 `cur.suites`（`gateState()` 从 `package.json` 的
   *   `check` 解析，**单一真相源**）—— 不另抄一份清单，也不看 `assert_counts`。 */
  const suiteList = Array.isArray(cur.suites) ? cur.suites : null;
  if (!suiteList) v.push("断言站点棘轮：取不到 CHECK 里的套件清单（`gateState().suites`）—— 新文件入基线这道闸门失效，不许静默放行");
  else {
    /* ⚠ 键形：`cur.suites` 是**全路径**（`test/x.js`，来自 package.json 的 check 命令），
     *   而 `base.asserts` 是**裸文件名**（`x.js`）—— 比较必须用全路径那一侧做查找，
     *   只把裸名用于**显示**。写反了会把全部套件都报成"未覆盖"（本轮实测踩过）。 */
    const uncovered = suiteList.filter(f => !(f.replace(/^test\//, "") in (base.asserts || {})));
    if (uncovered.length) v.push("断言站点棘轮**没有覆盖**这些 CHECK 里的套件（新测试文件必须入基线，否则它内部的断言被删光也不会红）：" +
      uncovered.map(f => f.replace(/^test\//, "")).join("、") + " —— 跑 `npm run constraints:update -- --reason=\"…\"` 登记");
    /* ★ 反空转：清单或被核集合**空掉** ⇒ 判失败（否则"没有未覆盖项"可能只是因为清单是空的）。
     *   ⚠ 阈值只能是 **≥1**：本函数是**纯比较**，`test/test_constraints.js` §4 喂的是**合成**夹具
     *     （1 个套件 / 1 个文件）—— 写成 `≥8` 会把合成用例一起判红（本轮实测踩过）。
     *     真实仓库的"靶子够不够"由 §1 的 `nonzero ≥ 8` 与 `--list` 打印的 47/42 盯着。 */
    if (suiteList.length < 1 || Object.keys(base.asserts || {}).length < 1) {
      v.push("断言站点棘轮的靶子为空（CHECK 套件 " + suiteList.length + " 个 / 基线 " +
        Object.keys(base.asserts || {}).length + " 个）—— 守卫不许空转");
    }
  }
  n.push("断言站点棘轮覆盖 " + Object.keys(base.asserts || {}).length + " 个测试文件（CHECK 里 " +
    (suiteList ? suiteList.length : "?") + " 个套件）" + (!dropped && suiteList &&
    !suiteList.some(f => !(f.replace(/^test\//, "") in (base.asserts || {}))) ? "，全部未减少且无遗漏" : ""));
  /* ★ N167：**棘轮自己的常量**只许收紧（硬上限写在代码里，不依赖基线 ⇒ 立刻生效；
   *   基线里还没有这两格时只给提示，留给下一次 `--update` 记录）。 */
  const kc = cur.lintKnobs || {}, kb = base.lintKnobs || null;
  if (!cur.lintKnobs) n.push("（这份门禁状态没带 `lintKnobs` ⇒ 跳过棘轮常量检查 —— 真跑由 `gateState()` 提供）");
  else [["tolerance", "lint 文件长度容差（TOLERANCE）", 5], ["hardCap", "lint 新文件硬上限（HARD_CAP）", 800]].forEach(p => {
    const key = p[0], label = p[1], cap = p[2], now = kc[key];
    if (now == null) { v.push(label + " **解析不出来**（实现被改过？棘轮读不到数就判违例）"); return; }
    if (now > cap) v.push(label + " = " + now + " 已超过写死的上限 " + cap + "（棘轮只许收紧）");
    else if (kb && kb[key] != null && now > kb[key]) v.push(label + " 从 " + kb[key] + " **升到** " + now + "（棘轮只许收紧）");
    else n.push(label + " " + now + (cap !== now ? "（上限 " + cap + "）" : "") + (kb && kb[key] != null ? "（基线 " + kb[key] + "）" : "（基线里还没记过 ⇒ 下次 --update 记上）"));
  });
  const tc = cur.claimTols || {}, tb = base.claimTols || null;
  if (!tb) n.push("文档数字的容差带宽 " + Object.keys(tc).length + " 条（基线里还没记过 ⇒ 下次 --update 记上；此前没人盯过它们）");
  else {
    Object.keys(tb).forEach(id => {
      const now = tc[id];
      if (!now) { v.push("claim `" + id + "` 的容差带宽不见了（基线里有 " + JSON.stringify(tb[id]) + "）"); return; }
      tb[id].forEach((t, i) => { if (now[i] != null && now[i] > t) v.push("claim `" + id + "` 第 " + (i + 1) + " 个容差从 " + t + " **升到** " + now[i] + "（带宽只许收窄）"); });
    });
  }
  return { violations: v, notes: n };
}
/** CI 一致性：`check` 跑的**每一个**测试套件都必须在 deploy/ci.sh 里也跑（新套件忘登记 = CI 假绿；
 *  实测上线当天就抓到 `test_sectors_verify.js` 漏在 ci.sh 里 —— 本机绿、CI 假绿） */
function compareCi(cur, ciText) {
  const v = [], n = [];
  const missing = (cur.suites || []).filter(s => String(ciText).indexOf(s) < 0);
  if (missing.length) v.push("deploy/ci.sh 没有跑 " + missing.join("、") + "（它们在 npm run check 里跑 ⇒ CI 与本机门禁不一致，新套件必须同步登记）");
  else n.push("deploy/ci.sh 覆盖 check 的全部 " + (cur.suites || []).length + " 个套件");
  return { violations: v, notes: n };
}
/** ★ `--update` 会让门禁**变松**的地方（纯逻辑，可离线单测）。
 *  与 `compareGates` 的区别：那个是**门禁模式**（判"当前是否弱于基线"），
 *  这个是**更新模式**（判"把当前记成新基线"会不会把门关小）。
 *  只有前者拦不住"删完再 --update 洗白"—— 实测过：删掉一个断言 → `--check` 报 ✗
 *  → 跑 `constraints --update` → 再 `--check` 就**全绿**了（漏洞已由这条守卫关掉）。 */
function gateWeakening(base, cur) {
  const out = [];
  if (!base) return out;
  const miss = (arr, baseArr, label) => {
    const set = new Set(arr || []);
    (baseArr || []).forEach(c => { if (!set.has(c)) out.push(label + " 少了 `" + c + "`"); });
  };
  miss(cur.checkCmds, base.checkCmds, "scripts.check");
  miss(cur.testAllCmds, base.testAllCmds, "scripts.test:all");
  if ((base.lintRules || 0) > (cur.lintRules || 0)) out.push("lint 规则数 " + base.lintRules + " → " + cur.lintRules);
  /* ★ N167：棘轮常量与 claim 带宽的"变松"也要能被 `--update` 拒（与上面几条同一处置）。 */
  [["tolerance", "lint 容差"], ["hardCap", "lint 硬上限"]].forEach(p => {
    const a = (base.lintKnobs || {})[p[0]], b = (cur.lintKnobs || {})[p[0]];
    if (a != null && b != null && b > a) out.push(p[1] + " " + a + " → " + b);
  });
  const tc = cur.claimTols || {};
  Object.keys(base.claimTols || {}).forEach(id => (base.claimTols[id] || []).forEach((t, i) => {
    const now = (tc[id] || [])[i];
    if (now != null && now > t) out.push("claim " + id + " 容差#" + (i + 1) + " " + t + " → " + now);
  }));
  Object.keys(base.asserts || {}).forEach(f => {
    const now = cur.asserts[f];
    if (now == null) out.push("test/" + f + " 消失（原 " + base.asserts[f] + " 个断言站点）");
    else if (now < base.asserts[f]) out.push("test/" + f + " 断言站点 " + base.asserts[f] + " → " + now);
  });
  return out;
}
/** 基线里记过的约束项，本次**没有运行**的（改名/删除都落在这里） */
function checksWeakening(base, evaluated) {
  return (base || []).filter(id => (evaluated || []).indexOf(id) < 0).map(id => "约束项 `" + id + "` 不再运行");
}

/* =============================================================================
 * 主流程（**只在直接运行时执行** —— 被 require 时只导出纯函数，否则测试没法单测）
 *   ⚠ 检查**永远全跑**（`--update` 也跑），这样基线里的 `checks` 清单记的是"真的还在运行"的项，
 *     而不是一份手抄的名字表 —— 删掉一项检查会在下次 `--check` 时被点名。
 * ==========================================================================*/
/* ★ N246：白名单（本文件里出现过的全部标志 —— 见校准注释：宁松勿严） */
const KNOWN246 = ["--check", "--list", "--update", "--reason", "--recent-days", "--max-lines", "--keep-quarters", "--keep",
  "--apply", "--rebalance", "--roadmap-max-quarters", "--roadmap-cap", "--roadmap-shard-cap", "--help", "-h"];

function main() {
  const args = process.argv.slice(2);
  /* ★ N246：**入参闸门（共享唯一实现）** —— 在跑任何检查/写基线之前：`--help` 退 0、未知标志退 2
   *   （白名单**宁松勿严**：漏一个真标志 = 一条工作流被挡死）。 */
  { const g = require("../src/shared/cli_flags.js").apply(args, KNOWN246, "用法：node scripts/constraints.js [--check|--list|--update --reason=…]（默认 = --check）"); if (g.exit !== null) return g.exit; }
  const UPDATE = args.indexOf("--update") >= 0;
  const LIST = args.indexOf("--list") >= 0;
  const REASON = reasonOf(args);
  const SP = require("../static_paths.js");
  const violations = [], notes = [], evaluated = [];
  const baseOld = readBase();

  /* ① 文档数字 */
  const docs = {};
  [...new Set(DOC_CLAIMS.map(c => c.file))].forEach(f => { if (exists(f)) docs[f] = read(f); });
  const docRes = checkDocClaims(docs, DOC_CLAIMS);
  let docBad = 0;
  docRes.forEach(r => {
    evaluated.push("doc:" + r.id);
    if (r.ok) notes.push("文档数字 " + r.id + " ✓ " + r.detail);
    else { docBad++; violations.push("[文档数字/" + r.id + "] " + r.detail); }
  });
  if (!docBad) notes.push("文档数字自检 " + docRes.length + " 条全部与实测一致");

  /* ①b 文档清单（deploy.md 的部署文件清单：每一行都要能解析到真实文件） */
  const pathRes = checkDocPaths(docs, PATH_CLAIMS, makeDocPathResolver(SP));
  pathRes.forEach(r => {
    evaluated.push("docpath:" + r.id);
    if (r.ok) notes.push("文档清单 " + r.id + " ✓ " + r.detail);
    else violations.push("[文档清单/" + r.id + "] " + r.detail);
  });

  /* ①c roadmap 体量（只追加的日志必须有人按上限回收） */
  evaluated.push("roadmap-bloat");
  const roadRes = compareRoadmap(roadmapState(), baseOld.roadmap);
  roadRes.notes.forEach(x => notes.push(x));
  roadRes.violations.forEach(x => violations.push("[roadmap 体量] " + x));

  /* ①d AGENTS.md 字节预算（超了**注入 AI 的副本**会被静默截断 ⇒ 加字必须先减字） */
  evaluated.push("agents-budget");
  const agRes = agentsBudget(agentsState());
  if (agRes.ok) notes.push("AGENTS.md 字节预算 ✓ " + agRes.detail);
  else violations.push("[说明书预算] " + agRes.detail);

  /* ② 壳缓存指纹（`--update` 时先执行"拒绝绕过"守卫，再照常比较以便打印） */
  evaluated.push("shell-cache");
  const shellCur = shellState(SP);
  if (UPDATE && baseOld.shell && baseOld.shell.rule === SHELL_RULE && !shellCur.disabled && shellCur.digest !== baseOld.shell.digest && shellCur.cache === baseOld.shell.cache) {
    console.log("✗ 拒绝更新基线：SHELL 文件内容已变，但 public/sw.js 的 CACHE 仍是 " + shellCur.cache + "。");
    console.log("  先把 CACHE 升一个版本（否则老客户端一直命中旧壳），再跑 --update。");
    process.exit(1);
  }
  const shellRes = compareShell(shellCur, baseOld.shell);
  shellRes.violations.forEach(x => violations.push("[壳缓存] " + x));
  shellRes.notes.forEach(x => notes.push(x));

  /* ③ 门禁棘轮 + CI 一致性 + 约束项清单自检 */
  evaluated.push("gate-ratchet", "ci-parity");
  const gateCur = gateState();
  const gateRes = compareGates(gateCur, baseOld.gates);
  gateRes.violations.forEach(x => violations.push("[门禁棘轮] " + x));
  gateRes.notes.forEach(x => notes.push(x));
  const ciRes = compareCi(gateCur, read("deploy/ci.sh"));
  ciRes.violations.forEach(x => violations.push("[CI 一致性] " + x));
  ciRes.notes.forEach(x => notes.push(x));
  (baseOld.checks || []).filter(id => evaluated.indexOf(id) < 0).forEach(id =>
    violations.push("[约束项] 基线里记过的约束 `" + id + "` 这次没有运行（被删掉了？）"));

  /* ---------- 输出 / 落盘 ---------- */
  if (UPDATE) {
    /* ★★ `--update` 只许"记录既成事实"，**不许把门禁改松**（与前面壳缓存的守卫同一个道理）。
     *   没有这条，前面所有棘轮都形同虚设：删完断言再 `--update` 一次就洗白了（实测过）。
     *   确需松绑（例如真的有测试被合并）必须显式带环境变量，让这次松绑在命令历史里留痕。 */
    const weak = gateWeakening(baseOld.gates, gateCur).concat(checksWeakening(baseOld.checks, evaluated));
    /* roadmap 上限：只许调低。调高 = 把"日志无限膨胀"的门再打开 ⇒ 与其它棘轮同一条纪律。 */
    /* ⚠ **不要手写 `slice` 下标**：实测踩过 —— `--roadmap-max-quarters=` 是 23 字符，写成 `slice(22)`
     *   得到 `"=4"` ⇒ `NaN` ⇒ 基线写下 `null`，**而且因为 NaN 比较恒为 false，"调高保留期"的守卫被绕过**。 */
    const argOf = name => { const a = args.find(x => x.indexOf(name + "=") === 0); return a == null ? null : a.slice(name.length + 1); };
    const numOf = (name, dflt) => {
      const s = argOf(name);
      if (s == null) return dflt;
      if (!/^\d+$/.test(s)) { console.log("✗ " + name + " 的值必须是 ≥0 的整数，收到 " + JSON.stringify(s)); return null; }
      return Number(s);
    };
    const oldCap = (baseOld.roadmap && baseOld.roadmap.maxLines) || DEFAULT_ROADMAP_CAP;
    const oldShard = (baseOld.roadmap && baseOld.roadmap.maxShardLines) || DEFAULT_SHARD_CAP;
    const oldQ = (baseOld.roadmap && baseOld.roadmap.maxQuarters != null) ? baseOld.roadmap.maxQuarters : DEFAULT_MAX_QUARTERS;
    const newCap = numOf("--roadmap-cap", oldCap), newShard = numOf("--roadmap-shard-cap", oldShard), newQ = numOf("--roadmap-max-quarters", oldQ);
    if (newCap == null || newShard == null || newQ == null) return 1;
    if (newCap > oldCap) weak.push("roadmap 行数上限 " + oldCap + " → " + newCap + "（调高＝放任日志膨胀）");
    if (newShard > oldShard) weak.push("归档单片上限 " + oldShard + " → " + newShard + "（调高＝放任归档区膨胀）");
    if (newQ > oldQ) weak.push("归档保留期 " + oldQ + " → " + newQ + " 季（调高＝旧季度越留越多）");
    if (weak.length && process.env.CONSTRAINTS_ALLOW_GATE_WEAKEN !== "1") {
      console.log("✗ 拒绝更新基线：" + weak.length + " 处会把门禁**改松**（门禁只许变强）：");
      weak.slice(0, 10).forEach(w => console.log("    · " + w));
      if (weak.length > 10) console.log("    …… 另有 " + (weak.length - 10) + " 处");
      console.log("  确需松绑：CONSTRAINTS_ALLOW_GATE_WEAKEN=1 npm run constraints:update -- --reason=\"…\"");
      return 1;
    }
    const next = {
      note: "scripts/constraints.js 的基线（壳指纹 + 门禁清单 + 断言站点数 + roadmap 上限；解释见该文件头部）",
      updatedAt: new Date().toISOString().slice(0, 19),
      reason: REASON,
      roadmap: { maxLines: newCap, maxShardLines: newShard, maxQuarters: newQ },
      shell: { rule: SHELL_RULE, cache: shellCur.cache, digest: shellCur.digest, count: shellCur.count,
        unresolved: shellCur.unresolved, dataEntries: shellCur.dataEntries, files: shellCur.files },
      /* ★ N391：`lintKnobs` / `claimTols` 必须**落盘** —— 门禁的提示与 `compareGates` 都以为
       *   基线里会有这两格，但旧写法没把它们写进 `gates` ⇒ 提示"下次 --update 记上"是**永远不兑现**的
       *   （实测 2026-10-03：两组值都算得出来，基线里 `in` 判定双双为 false）。
       *   N167 立这两格棘轮就是为了防"把 TOLERANCE 调到 999 / 把 claim 带宽放宽"。 */
      gates: { checkCmds: gateCur.checkCmds, testAllCmds: gateCur.testAllCmds, lintRules: gateCur.lintRules, asserts: gateCur.asserts,
        lintKnobs: gateCur.lintKnobs, claimTols: gateCur.claimTols },
      checks: evaluated.slice().sort()
    };
    fs.writeFileSync(BASE_FILE, JSON.stringify(next, null, 2) + "\n", "utf8");
    console.log("→ 已更新 " + rel(BASE_FILE) + "（壳 " + shellCur.cache + " 指纹 " + shellCur.digest +
      "；check 命令 " + gateCur.checkCmds.length + " 条；断言站点 " + Object.keys(gateCur.asserts).length + " 个文件；原因：" + REASON + "）");
    if (violations.length) console.log("⚠ 顺带记下本次仍有 " + violations.length + " 处违例（基线只冻结事实，不会替你修）：\n  - " + violations.join("\n  - "));
    return 0;
  }

  console.log("=== " + (LIST ? "约束门现状" : "AI 工程化约束门") + " ===");
  notes.forEach(x => console.log("  · " + x));
  if (LIST) return 0;
  if (violations.length) {
    console.log("\n✗ 约束门未过：" + violations.length + " 处违例");
    violations.forEach(v => console.log("  - " + v));
    return 1;
  }
  console.log("✓ 约束门通过（文档数字 " + docRes.length + " 条 / 壳缓存指纹 / 门禁棘轮 / CI 一致性）");
  return 0;
}

module.exports = { walkJs, requireCounts, splitCmds, assertSites, checkDocClaims, checkDocPaths, extractTableNames,
  reasonOf,
  loopRules, loopPhases, loopChainSteps, loopLedgerCap, loopRecentDays,
  makeDocPathResolver, presetsCounts, PATH_CLAIMS, roadmapState, compareRoadmap, DEFAULT_ROADMAP_CAP, SHELL_RULE,
  compareShell, compareGates, compareCi,
  lintKnobs, claimTols,
  gateWeakening, checksWeakening, readShell, shellState, gateState, readBase, DOC_CLAIMS,
  agentsBudget, agentsState, AGENTS_BUDGET };

if (require.main === module) process.exit(main());
