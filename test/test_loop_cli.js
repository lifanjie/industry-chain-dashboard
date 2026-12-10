/* =============================================================================
 * test_loop_cli.js — 环路 CLI 的**对外契约**：人看的视图 / 机器读的 JSON / 退出码 / 退化输入
 *
 * 为什么单列一套（2026-09-27，N61）：`test_loop_report.js` 已经**顶死 800 行**（「新文件」硬上限），
 *   而它的**断言站点数只许增不许减**（`constraints` 的棘轮，防「删断言让门变绿」）⇒ 既不能长大、
 *   也不能拆出去（拆出去会让它的站点数下降）—— 于是新判据只能「寄」在旧断言上（§N59 / §N60 各寄了一次，
 *   可读性与可追溯性都在下降）。这一套是**新文件**（上限 800、零站点基线）⇒ 把「CLI 面」这一类判据
 *   集中到这里，report 那套就冻结在「读数诚实性」上，不再被迫加料。
 *
 * 判据风格：**全部真 spawn**。CLI 的行为只有真跑才算数 —— §N59 就是这么抓到的：
 *   `node --check` 是绿的、`npm run check` 20 条也全绿，而 `--status --dir=<空目录>` 其实在崩（退出码 3）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · CLI 对外契约（视图 / JSON / 退出码 / 退化输入）");
const chk = H.chk, sec = H.sec;

const run = (args) => spawnSync(process.execPath, [P("scripts", "loop.js")].concat(args), { encoding: "utf8", timeout: 120000 });
const txt = (r) => String((r.stdout || "") + (r.stderr || ""));
const parseJson = (s) => { try { return JSON.parse(String(s || "").trim()); } catch (e) { return null; } };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopcli-"));
const dEmpty = path.join(tmp, "data"); fs.mkdirSync(dEmpty, { recursive: true });
const aFile = path.join(tmp, "afile.txt"); fs.writeFileSync(aFile, "x", "utf8");
const withDir = (c) => c.some(x => x.indexOf("--dir=") === 0) ? c : c.concat(["--dir=" + dEmpty]);

/* ---------------- 1. 退化输入：绝不许 exit 3（3 = 内部错 = 我们的 bug） ---------------- */
sec("1. 退化输入：一组都不许 exit 3（该 0 的 0、该 2 的 2 —— 内部错只说明代码里有 bug）");
const CASES = [
  ["--status", "--json"], ["--list-actions", "--json"], ["--status", "--quiet"],
  ["--once", "--dry", "--health-url=not-a-url"], ["--once", "--dry", "--agent-cmd="],
  ["--once", "--dry", "--focus="], ["--once", "--dry", "--skip="], ["--once", "--dry", "--dir=" + aFile],
  ["--status", "--dir=" + aFile], ["--once", "--dry", "--every=0"], ["--once", "--dry", "--json", "--quiet"],
  ["--status", "--json", "--dir=" + dEmpty]
].map(c => ({ args: withDir(c), r: run(withDir(c)) }));
chk("★ N61：退化输入**一律 exit ≠ 3**（内部错），且至少扫到 10 组（守卫不许空转）",
  CASES.length >= 10 && CASES.every(x => x.r.status !== 3),
  CASES.filter(x => x.r.status === 3).map(x => x.args.join(" ")).join(" / ") || (CASES.length + " 组退出码：" + CASES.map(x => x.r.status).join(",")));

/* ---------------- 2. 纯读命令一律 exit 0 ---------------- */
sec("2. 三个纯读命令（`--help` / `--list-actions` / `--status`）一律 exit 0");
const rHelp = run(["--help"]), rList = run(["--list-actions"]), rStat = run(["--status", "--dir=" + dEmpty]);
chk("★ N61：`--help` / `--list-actions` / `--status`（空台账）⇒ 都 exit 0，且 stdout 有内容",
  rHelp.status === 0 && rList.status === 0 && rStat.status === 0 && txt(rHelp).length > 200 && txt(rList).length > 100 && txt(rStat).length > 50,
  "exit " + [rHelp.status, rList.status, rStat.status].join("/"));

/* ---------------- 3. JSON 面：必须**纯 JSON**（脚本直接 parse），且必需键齐全 ---------------- */
sec("3. `--json` 的两个面必须是**干净的 JSON**（stdout 里不许混进进度/横幅），必需键一个不少");
const rDj = run(["--once", "--dry", "--json", "--dir=" + dEmpty]), jDj = parseJson(rDj.stdout);
chk("★ N61：`--dry --json` ⇒ stdout **整体**可解析成 JSON（不是「JSON 夹在横幅里」），且带 `rounds`/`blocked`/`failed`",
  rDj.status === 0 && !!jDj && Array.isArray(jDj.rounds) && typeof jDj.blocked === "number" && typeof jDj.failed === "number",
  "exit " + rDj.status + " / 顶层键 " + (jDj ? Object.keys(jDj).join(",") : "（解析失败）"));
const rSj = run(["--status", "--json", "--dir=" + dEmpty]), jSj = parseJson(rSj.stdout);
const NEED = ["ledger", "rounds", "firstRound", "detailFrom", "quarantined", "badRounds", "conflicts", "lastRound", "waits", "attention", "needsHuman", "note",
  "shapeEvidence", "ledgerError", "rollback", "revertedNoEvidence", "revertedNoEvidenceRounds", "ledgerNotWritten", "quarantineError", "shapeEvidenceFresh", "shapeEvidenceError", "rootMismatch", "parkedRounds", "unreadableConflicts", "parkedNumbers", "collisionNumbers", "fieldFrom", "failedRounds", "lock",
  "repeats", "chainRun"];   /* ★ N63 + ★ N71 + ★ N72 + ★ N74 + ★ N77/N79 并发留证 + ★ N84 fieldFrom + ★ N94 repeats（连续未消的明细）+ ★ N124 `revertedNoEvidenceRounds`（那几轮的**轮号**，全台账口径）+ ★ N125 `failedRounds`（未过验证的轮次**为什么没过**）+ ★ N271 `chainRun`（**最近一次链跑**：覆盖几步 / 跳过与失败的是哪些） */
chk("★ N61：`--status --json` ⇒ 整体可解析，且**必需键一个不少**（下游脚本就按这些键读）",
  rSj.status === 0 && !!jSj && NEED.every(k => Object.prototype.hasOwnProperty.call(jSj, k)),
  "缺：" + (jSj ? (NEED.filter(k => !Object.prototype.hasOwnProperty.call(jSj, k)).join(",") || "无") : "（解析失败）"));

/* ---------------- 3b. ★ N256：台账**读不到**（路径是个目录）≠ 还没有台账 ---------------- */
sec("3b. ★ N256：`loop_log.json` **读不到**（EISDIR）必须说「读不到」，不许说成「循环从没跑过」");
const dBad = path.join(tmp, "badledger");
fs.mkdirSync(path.join(dBad, "loop_log.json"), { recursive: true });   /* 路径是目录 ⇒ readFileSync 必失败（EISDIR） */
const rBad = run(["--status", "--dir=" + dBad]), tBad = txt(rBad);
const rBadJ = run(["--status", "--json", "--dir=" + dBad]), jBad = parseJson(rBadJ.stdout);
chk("★ N256：台账读不到 ⇒ 人看面点名「读不到」并明说「**不代表循环没跑过**」；机器面 `ledgerError` 非空 + `needsHuman:true`，且理由里是「读不到」不是「从没跑过」（旧实现两面都与空台账**逐字相同**）",
  rBad.status === 0 && /台账\*\*读不到\*\*/.test(tBad) && /不代表循环没跑过/.test(tBad) && !/还没跑过任何一轮/.test(tBad) &&
  !!jBad && /台账读不到/.test(String(jBad.ledgerError)) && jBad.needsHuman === true && (jBad.attention || []).some(x => /读不到/.test(x) && /不代表循环没跑过/.test(x)),
  "人看：" + ((tBad.split("\n").filter(l => /读不到/.test(l))[0] || "（没有那句）").trim().slice(0, 70)) + " ｜ 机器：" + JSON.stringify(jBad && jBad.ledgerError));
chk("★ N256 负向（不许把常态报成故障）：**没有台账**（新数据根）⇒ 仍是「一轮都没有 / 从没跑过」、`ledgerError` 为 **null**，且**不许**出现「读不到」",
  !/读不到/.test(txt(rStat)) && jSj.ledgerError === null && (jSj.attention || []).some(x => /一轮都没有/.test(x)) && !(jSj.attention || []).some(x => /读不到/.test(x)),
  "空根 attention=" + JSON.stringify(jSj.attention) + " ｜ ledgerError=" + JSON.stringify(jSj.ledgerError));

/* ---------------- 3c. ★ N258：并发锁**读不到** ≠ 没有锁（形状读完就结束） ---------------- */
sec("3c. ★ N258：`loop.lock` **读不到**（EISDIR）不许说成「没有锁」，且真跑必须被**拒**（不许「没有互斥」照样跑）");
const LK258 = require(P("src", "core", "loop_lock.js"));
const dLock = path.join(tmp, "badlock"); fs.mkdirSync(path.join(dLock, "loop.lock"), { recursive: true });   /* 锁路径是目录 ⇒ readFileSync 必失败 */
const rLk = LK258.readLock(dLock, {}), aLk = LK258.acquire(dLock, {}), aAbsent = LK258.acquire(dEmpty, { pid: 999999 });
const rLkS = run(["--status", "--dir=" + dLock]), tLk = txt(rLkS);
const jLk = parseJson(run(["--status", "--json", "--dir=" + dLock]).stdout);
chk("★ N258：`readLock` 把「读不到」与「没有锁」分开（`exists:null / ok:false`，旧实现是 `exists:false / ok:true`），且 `acquire` 因此**拒绝**在坏锁上开跑（`held:true, unreadable:true`）—— 旧实现落到 N127 的「取不到锁 ≠ 有人在跑」**照样跑**（该数据根上没有互斥）",
  rLk.exists === null && rLk.ok === false && /读不到/.test(String(rLk.error)) &&
  aLk.ok === false && aLk.held === true && aLk.unreadable === true && !aLk.writeFailed &&
  aAbsent.ok === true,
  "readLock=" + JSON.stringify({ exists: rLk.exists, ok: rLk.ok }) + " ｜ acquire(坏锁)=" + JSON.stringify({ ok: aLk.ok, held: aLk.held, unreadable: aLk.unreadable, writeFailed: !!aLk.writeFailed }) +
  " ｜ acquire(空根)=" + JSON.stringify({ ok: aAbsent.ok }));
chk("★ N258：两个面都不许说「没有锁」——人看面印「锁文件**读不到**（…）（**判不了**谁在用 ⇒ 真跑会拒绝开跑…）」；机器面 `lock.unreadable:true` + `attention` 里点名「每一次真跑都会被拒（退出码 4）」（旧实现：`needsHuman:false`、两面都是「没有」）",
  !/并发锁：\*\*没有\*\*/.test(tLk) && /并发锁：锁文件\*\*读不到\*\*/.test(tLk) &&
  !!jLk && jLk.lock && jLk.lock.unreadable === true && jLk.needsHuman === true && (jLk.attention || []).some(x => /并发锁\*\*读不到\*\*/.test(x) && /退出码 4/.test(x)),
  "人看：" + ((tLk.split("\n").filter(l => /并发锁/.test(l))[0] || "（没有这一行）").trim().slice(0, 60)) + " ｜ 机器 needsHuman=" + (jLk && jLk.needsHuman) + " attention=" + JSON.stringify((jLk && jLk.attention) || []).slice(0, 90));
const rAj = run(["--list-actions", "--json"]), jAj = parseJson(rAj.stdout);
chk("★ N61：`--list-actions --json` ⇒ 整体可解析，每个动作都带 `id/kind/risk/writesBaseline/mayHaveSideEffects`",
  rAj.status === 0 && !!jAj && jAj.actions.length >= 6 && jAj.actions.every(a => a.id && a.kind && a.risk && typeof a.writesBaseline === "boolean" && typeof a.mayHaveSideEffects === "boolean"),
  "动作 " + (jAj ? jAj.actions.length : 0) + " 个");

/* ---------------- 4. 两个视图**不许各说各话**（同源判据） ---------------- */
sec("4. 人看的视图与机器读的 JSON 必须同源：`needsHuman` ↔ `attention`；白名单两份视图同一集合");
chk("★ N61：`--status --json` 的 `needsHuman === (attention.length > 0)`（同一份 `attentionItems()` 的两种呈现）",
  !!jSj && jSj.needsHuman === (jSj.attention.length > 0), jSj ? "needsHuman=" + jSj.needsHuman + " / attention=" + jSj.attention.length : "（解析失败）");
const idsText = (txt(rList).match(/^ {2}([a-z][\w.-]+) {2,}kind=/gm) || []).map(s => s.trim().split(/\s+/)[0]).sort();
const idsJson = jAj ? jAj.actions.map(a => a.id).sort() : [];
chk("★ N61：`--status --json` 的 `rounds` 与同一数据根上 `--status` 的表头轮数一致（同一个台账、两个视图）",
  !!jSj && jSj.rounds === 0 && /共 0 轮/.test(txt(rStat)), jSj ? "json.rounds=" + jSj.rounds : "（解析失败）");

/* ★ N97：`--once --json` 的**顶层汇总必须能解释退出码** —— "台账没写成"此前没有任何字段，
 *   实测退出码 1 而四个计数全 0 ⇒ 只看 JSON 的 cron/agent 找不到"为什么非 0"。
 *   造法：把 `loop_log.json` 做成**同名目录** ⇒ `saveLedger` 的 rename 必失败（EPERM）。 */
const dLed97 = path.join(tmp, "d97ledger"); fs.mkdirSync(path.join(dLed97, "loop_log.json"), { recursive: true });
const a97 = ["--once", "--focus=data", "--skip=data.chain-step", "--dir=" + dLed97];
const r97j = run(a97.concat(["--json"])), j97 = parseJson(r97j.stdout), h97 = txt(run(a97));
chk("★ N97：台账写不成那一轮 ⇒ `--json` 顶层有 `ledgerNotWritten:1`（与 `rounds[0].ledger.ok===false` **同一件事两个粒度**），且**退出码与它一致**；对照：空数据根上这一格必须是 0（别把常态也报成写失败）",
  !!j97 && j97.ledgerNotWritten === 1 && j97.rounds[0].ledger.ok === false && r97j.status === 1 &&
  (() => { const r = run(["--once", "--dry", "--json", "--dir=" + dEmpty]); const j = parseJson(r.stdout); return !!j && j.ledgerNotWritten === 0; })(),
  j97 ? "ledgerNotWritten=" + j97.ledgerNotWritten + " / ledger.ok=" + j97.rounds[0].ledger.ok + " / exit=" + r97j.status + " / 对照=0" : "（解析失败）");
chk("★ N97：同一件事在**人看面**也要点名**轮号**与**条数**（旧句只有 `EPERM: … rename …` 那串散文 ⇒ 机器面要核轮号得先解析它），且两面的条数一致",
  !!j97 && new RegExp("✗ " + j97.ledgerNotWritten + " 轮的台账没写成（第 " + j97.rounds[0].n + " 轮）").test(h97) && /EPERM|operation not permitted/.test(h97),
  "人看含「" + (h97.match(/✗ \d+ 轮的台账没写成[^\n]{0,40}/) || ["（没有那一行）"])[0] + "」");
chk("★ N97：这条退出码路径在**聚合面**也要说得清 —— `--status --json` 的 `ledgerNotWritten`（窗口内轮号）必须与 `--once --json` 的**同一个词**指同一件事；⚠ 两者**口径不同**（前者 = 最近 10 轮的轮号、后者 = 本轮的条数）⇒ 这里钉的是「词义一致 + 数据根上确实没有那一轮」",
  (() => {
    const s = parseJson(run(["--status", "--json", "--dir=" + dLed97]).stdout);
    /* 台账写不成 ⇒ 那一条记录**只在内存里**、`--status` 读不到它 ⇒ 窗口里应当是空的；这正是"数据根上没有那一轮"的事实。 */
    return !!s && Array.isArray(s.ledgerNotWritten) && s.ledgerNotWritten.length === 0 && s.rounds === 0;
  })(),
  (() => { const s = parseJson(run(["--status", "--json", "--dir=" + dLed97]).stdout); return s ? "--status 读到的台账轮数=" + s.rounds + " / 窗口内 ledgerNotWritten=" + JSON.stringify(s.ledgerNotWritten) : "（解析失败）"; })());

/* ---------------- 5. `--quiet` 的边界：压**进度**，不压**你要的输出** ---------------- */
sec("5. `--quiet` 只压「进度」：`--status`/`--json` 是**要的输出**（照打）；`--dry` 的进度该消失");
const qStat = txt(run(["--status", "--quiet", "--dir=" + dEmpty])), qDry = txt(run(["--once", "--dry", "--quiet", "--dir=" + dEmpty]));
chk("★ N61：`--status --quiet` 仍打印摘要（quiet 不是「什么都不给」）；`--once --dry --quiet` 的 stdout **为空**（进度被压）",
  qStat.length > 50 && qDry.trim() === "", "status --quiet 长度 " + qStat.trim().length + " / dry --quiet 长度 " + qDry.trim().length);
chk("★ N61：`--dry --json --quiet` ⇒ JSON **仍然打出来**（`--json` 的那一面不算进度）",
  (() => { const j = parseJson(run(["--once", "--dry", "--json", "--quiet", "--dir=" + dEmpty]).stdout); return !!j && Array.isArray(j.rounds); })(),
  "（`--quiet` 不该把 JSON 一起吞掉）");
/* ★ N98（原 §4 的第三条，**就地合并**进来：套件 774/800 只剩 26 行，想加判据就得先腾出空间）：
 *   `--list-actions` 人看的表 与 JSON 的动作集合必须一致（§N61 的同源纪律在这里的第二次引用）。 */
chk("★ N61：`--list-actions` 人看的表与 `--list-actions --json` **动作集合完全一致**（两份视图不许漂）",
  idsText.length >= 6 && JSON.stringify(idsText) === JSON.stringify(idsJson), "人看 " + idsText.length + " 个 / JSON " + idsJson.length + " 个");
/* ★ N98：**"这份台账是不是当前数据根跑的"的覆盖率** —— `rootMismatch` 只在**发现不一致**时说话，
 *   于是 `null` 同时代表"都核过、对得上"与"**一轮都没记 dir，根本判不了**"（实测 12 轮全无 dir 的合成台账：
 *   两面上都与"就是这份跑的"**一模一样**）。载荷补一格 `rootDirs`（分子/分母 + allUncheckable），
 *   聚合面只在**全判不了**时按"判不了"如实说一句（**不升级成 needsHuman**：老台账确实可能没这字段，
 *   报成"要人看"会变成永久报警，§N58 的窗口教训）。 */
const dRd98 = path.join(tmp, "d98nodir"); fs.mkdirSync(path.join(dRd98, "loop_briefs"), { recursive: true });
(() => { const rr = [], now = Date.now(); for (let i = 1; i <= 12; i++) rr.push({ n: i, at: new Date(now - (12 - i) * 60000).toISOString(), phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: {} });
  rr.forEach(r => fs.writeFileSync(path.join(dRd98, "loop_briefs", "round-" + r.n + ".md"), "# x\n", "utf8"));
  fs.writeFileSync(path.join(dRd98, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: rr }, null, 1), "utf8"); })();
const jRd98 = parseJson(run(["--status", "--json", "--dir=" + dRd98]).stdout), hRd98 = txt(run(["--status", "--dir=" + dRd98]));
chk("★ N98：12 轮**全都没记 `dir`** ⇒ 机器面 `rootDirs.allUncheckable === true` 且 `unchecked === total`（**判不了**要能读数，不能只靠 `rootMismatch === null` 去猜），人看面按「判不了」如实说一句；⚠ `needsHuman` 仍为 false（老台账没这字段是**正常历史**，不许变成永久报警）",
  !!jRd98 && !!jRd98.rootDirs && jRd98.rootDirs.allUncheckable === true && jRd98.rootDirs.unchecked === jRd98.rootDirs.total && jRd98.rootDirs.total === 12 &&
  jRd98.needsHuman === false && /都没记 `dir`[\s\S]{0,120}判不了/.test(hRd98) && !/另一个数据根/.test(hRd98),
  jRd98 ? "rootDirs=" + JSON.stringify(jRd98.rootDirs) + " / needsHuman=" + jRd98.needsHuman + " / 人看有点名=" + /判不了/.test(hRd98) : "（解析失败）");
/* ★ N169：对照那条的**负向判据不许写成裸 `/判不了/`** —— 人看面上任何一句诚实的"判不了"（例如 N161 那句
 *   「N157 之前两列一起推 ⇒ **判不了**是哪种」）都会把它误判成"把常态报成判不了"（本轮实测就是这么红的）。
 *   ⇒ 负向判据要**盯住它自己那一句**（`都没记 \`dir\`` 是那句的特征串），这既不放宽、也不再自伤。 */
/* ★ N191：真台账是**运行期产物**（不入版本）⇒ 全新 clone / 没跑过环路的机器上没有它，`rootDirs.total` 会是 0
 *   ⇒ 这一格**判不了**（对照的靶子不存在），不许判红（红 = 门禁在那台机器上跑不起来）。 */
const realLedPath = path.join(ROOT, "data", "loop_log.json");
chk("★ N98 对照（守卫不许空转）：真台账（30 轮**都记了 `dir`**）⇒ `allUncheckable === false`、`checked === total`，且人看面**不许**出现「这份台账是不是当前数据根跑的…判不了」那句（别把常态也报成判不了）",
  (() => { if (!fs.existsSync(realLedPath)) return true;
    const j = parseJson(run(["--status", "--json", "--dir=" + path.join(ROOT, "data")]).stdout); const h = txt(run(["--status", "--dir=" + path.join(ROOT, "data")]));
    return !!j && !!j.rootDirs && j.rootDirs.allUncheckable === false && j.rootDirs.checked === j.rootDirs.total && j.rootDirs.total >= 1 && !/都没记 `dir`/.test(h); })(),
  (() => { if (!fs.existsSync(realLedPath)) return "判不了：本机没有 `data/loop_log.json`（运行期产物、不入版本 ⇒ 对照的靶子不存在）";
    const j = parseJson(run(["--status", "--json", "--dir=" + path.join(ROOT, "data")]).stdout); return j ? "真台账 rootDirs=" + JSON.stringify(j.rootDirs) : "（解析失败）"; })());

/* ---------------- 6. 视图的诚实性：老台账也不许印 `undefined` / `NaN` ---------------- */
sec("6. 老台账（缺 `verify`/`git`/`botched`，`at` 还是坏值）也不许把 `undefined` / `NaN` 印出来");
const dOld = path.join(tmp, "data-old"); fs.mkdirSync(dOld, { recursive: true });
fs.writeFileSync(path.join(dOld, "loop_log.json"), JSON.stringify({ version: 1, rounds: [{ n: 1 }, { n: 2, at: "not-a-time", phase: "failed" }] }), "utf8");
const rOld = run(["--status", "--dir=" + dOld]), rOldJ = parseJson(run(["--status", "--json", "--dir=" + dOld]).stdout);
chk("★ N61：极简老台账上 `--status`/`--status --json` 都 exit 0，输出里**没有** `undefined`/`NaN`（坏 `at` 退化成原样或 `—`）",
  rOld.status === 0 && !/undefined|NaN/.test(txt(rOld)) && !!rOldJ && rOldJ.rounds === 2 && !/undefined|NaN/.test(JSON.stringify(rOldJ)),
  (txt(rOld).split("\n").filter(l => /第\s+[12] 轮/.test(l))[0] || "").trim().slice(0, 110));

/* ---------------- 7. `--dry` 的红线：**不写任何文件、不执行任何动作** ---------------- */
sec("7. `--dry` 只出不写：数据根里一个文件都不许多出来，`executed` 必须是空的（对照：非 dry 会记账）");
const snapTree = (dir) => { const out = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); out.push(path.relative(dir, p) + (e.isDirectory() ? "/" : ":" + fs.statSync(p).size)); if (e.isDirectory()) walk(p); } })(dir); return out.sort(); };
const dDry = path.join(tmp, "data-dry"); fs.mkdirSync(dDry, { recursive: true });
const before7 = snapTree(dDry);
const rDry7 = run(["--once", "--dry", "--focus=data", "--skip=data.chain-step", "--dir=" + dDry]);
const after7 = snapTree(dDry);
const jDry7 = parseJson(run(["--once", "--dry", "--json", "--focus=data", "--skip=data.chain-step", "--dir=" + dDry]).stdout);
chk("★ N62：`--dry` 之后数据根里**一个写入物都没有**（前后快照逐字一样），且 `--dry --json` 的 `executed` 是**空数组**（承诺是「不写任何文件、不执行」；此前四套守卫一条都没查过）—— ⚠ 退出码是 **4**（空根上有 blocker ⇒ blocked，见 §N46），**不是 0**",
  rDry7.status === 4 && JSON.stringify(before7) === JSON.stringify(after7) && after7.length === 0 && !!jDry7 && Array.isArray(jDry7.rounds) && jDry7.rounds.every(r => (r.executed || []).length === 0) && jDry7.blocked === 1,
  "exit " + rDry7.status + " / dry 前 " + JSON.stringify(before7) + " → 后 " + JSON.stringify(after7) + " / executed=" + (jDry7 ? JSON.stringify(jDry7.rounds.map(r => (r.executed || []).length)) : "（解析失败）"));
const dReal7 = path.join(tmp, "data-real"); fs.mkdirSync(dReal7, { recursive: true });
const rReal7 = run(["--once", "--focus=data", "--skip=data.chain-step", "--dir=" + dReal7]);
const real7 = snapTree(dReal7);
chk("★ N62 对照（守卫不许空转）：同参数**去掉 `--dry`** ⇒ 真的写出 `loop_log.json` 与 `loop_briefs/round-1.md`（证明上面那套快照法确实看得见写入）",
  real7.some(p => /^loop_log\.json:/.test(p)) && real7.some(p => /loop_briefs\//.test(p)), "非 dry 写入：" + JSON.stringify(real7));

/* ---------------- 8. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 9. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 10. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 11. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 12. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 13. 清理器的两类删档判据已搬到 `test/test_loop_cleanup.js` §1/§2（N92：CLI 套件曾 834 行越过 800 上限） ---------------- */

/* ---------------- 15. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 16. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 17. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 18. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 19. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 20. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 21. 跑完一轮就说「这份台账不完整」（`--once` 是第一条命令，别等谁想起去跑 --status） ---------------- */
sec("21. `--once` 的汇总与 `--json` 也要报「并发留证里停着几轮」（§N77 只在 `--status` 那一面说了）");
const d21 = path.join(tmp, "d21"), at21 = new Date(Date.now() - 3600000).toISOString();
fs.mkdirSync(d21, { recursive: true });
const R21 = (n) => ({ n: n, at: at21, dir: d21, phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: { sha: "a" } });
fs.writeFileSync(path.join(d21, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R21(1)] }), "utf8");
fs.writeFileSync(path.join(d21, "loop_log.json.conflict-2026-09-27T10-00-00-000Z"), JSON.stringify({ version: 1, rounds: [R21(1), R21(2)] }), "utf8");
const h21 = txt(run(["--once", "--dry", "--focus=data", "--skip=data.chain-step", "--dir=" + d21]));
const j21 = parseJson(run(["--once", "--dry", "--json", "--focus=data", "--skip=data.chain-step", "--dir=" + d21]).stdout);
chk("★ N78：`--once` 的汇总要写「停着 2 轮 ⇒ 台账**不完整**」并指路 `npm run loop:status`；`--dry --json` 的顶层带 `parkedRounds:2` 与 `conflicts:1`（机器读那一面同样看得见）",
  /停着 2 轮/.test(h21) && /不完整/.test(h21) && /loop:status/.test(h21) &&
  !!j21 && j21.parkedRounds === 2 && j21.conflicts === 1 && Array.isArray(j21.rounds),
  "人看含那句=" + /停着 2 轮/.test(h21) + " / JSON=" + JSON.stringify({ parked: j21 && j21.parkedRounds, conflicts: j21 && j21.conflicts }));
const d21b = path.join(tmp, "d21b"); fs.mkdirSync(d21b, { recursive: true });
fs.writeFileSync(path.join(d21b, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R21(1)] }), "utf8");
const h21b = txt(run(["--once", "--dry", "--focus=data", "--skip=data.chain-step", "--dir=" + d21b]));
const j21b = parseJson(run(["--once", "--dry", "--json", "--focus=data", "--skip=data.chain-step", "--dir=" + d21b]).stdout);
chk("★ N78 对照（守卫不许空转）：没有侧文件 ⇒ 汇总里**不许**出现这句、`parkedRounds:0`、`conflicts:0`（不吓人）",
  !/并发留证/.test(h21b) && !!j21b && j21b.parkedRounds === 0 && j21b.conflicts === 0,
  "人看提到=" + /并发留证/.test(h21b) + " / JSON=" + JSON.stringify({ parked: j21b && j21b.parkedRounds }));

/* ---------------- 22. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 23. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 24. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 25. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 26. `note` = 载荷内的口径索引（N86：只提了 10/29 个键，agent 只读载荷时口径靠猜） ---------------- */
sec("26. `--status --json` 的 `note` 必须把**每个顶层键**都点过名（加键不更新口径索引 = 违例）");
const d26 = path.join(tmp, "d26"); fs.mkdirSync(d26, { recursive: true });
const j26 = parseJson(run(["--status", "--json", "--dir=" + d26]).stdout);
const keys26 = j26 ? Object.keys(j26).filter(k => k !== "note") : [];
const un26 = j26 ? keys26.filter(k => String(j26.note).indexOf(k) < 0) : ["（解析失败）"];
chk("★ N86：30 个键**一个不漏**地在 `note` 里点过名（实测旧 note 只提了 **10/29** ⇒ 只读载荷的 agent 得靠猜窗口口径；★ N94 加 `repeats` 后是 30 个），且窗口口径真的写清了（「最近 10 轮」「只看台账」都在）",
  !!j26 && keys26.length >= 26 && un26.length === 0 && /最近 10 轮/.test(j26.note) && /只看台账/.test(j26.note),
  "键 " + keys26.length + " 个 / note 未提到：" + (un26.join(",") || "无") + " / note 长度 " + (j26 ? String(j26.note).length : 0));
chk("★ N86 自测（守卫不许空转）：拿一份**只提一两个键**的合成 note 去比 ⇒ 必须判出 ≥26 个键没被点名（这条规则确实有牙齿）",
  (() => { const fake = "口径索引：只提了 ledger 与 attention 两个键"; return keys26.filter(k => fake.indexOf(k) < 0).length >= 26; })(),
  "（合成 note 下「漏掉」的键数 ≥26 ⇒ 上面那条不是恒真）");

/* ---------------- 27. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 28. `dist-zips` 档的判据已搬到 `test/test_loop_cleanup.js` §3（N92：同上） ---------------- */

/* ---------------- 29. 健康面的**等级词表**：看板能报的每一档，环路的诊断都必须接得住（N89） ---------------- */
sec("29. `snapshot_health` 能报出的每一档 `level`，`loop_diag` 都要有规则接住（跨模块词表对齐；新加一档不许静默漏过）");
const DG29 = require(P("src", "core", "loop_diag.js"));
const SH_SRC29 = fs.readFileSync(P("src", "core", "snapshot_health.js"), "utf8");
/* 词表从**看板自己的源码**里取（`push("x", …)` 与 `level === "x"` 两处），不另抄一份 */
const LEVELS29 = [...new Set([].concat(
  [...SH_SRC29.matchAll(/push\("([a-z]+)"/g)].map(m => m[1]),
  [...SH_SRC29.matchAll(/x\.level === "([a-z]+)"/g)].map(m => m[1]),
  [...SH_SRC29.matchAll(/level = "([a-z]+)"/g)].map(m => m[1])
))].filter(x => /^[a-z]+$/.test(x)).sort();
const healthIssues29 = (lvl) => {
  const d = DG29.diagnose(F.dayObs({ health: { level: lvl, headline: "合成健康面", items: [] } }), F.CTX_OK);
  return d.issues.map(i => i.id);
};
const covered29 = {};
LEVELS29.forEach(l => { covered29[l] = healthIssues29(l); });
chk("★ N89：词表来自 `snapshot_health` 源码（实测 `[" + LEVELS29.join(",") + "]`，≥3 档 ⇒ 不许空转）；每一档都有对应的诊断结论 —— `error` ⇒ **blocker**、`warn` ⇒ warn、`ok` ⇒ 一条健康问题都不报（级别语义不许漂）",
  LEVELS29.length >= 3 && LEVELS29.indexOf("error") >= 0 && LEVELS29.indexOf("warn") >= 0 && LEVELS29.indexOf("ok") >= 0 &&
  covered29.error.indexOf("health.error") >= 0 && covered29.warn.indexOf("health.warn") >= 0 &&
  covered29.ok.every(id => !/^health\.(error|warn)$/.test(id)) &&
  (() => { const lv = {}; DG29.RULES.forEach(r => { if (r.id === "health.error") lv.error = r.level; if (r.id === "health.warn") lv.warn = r.level; }); return lv.error === "blocker" && lv.warn === "warn"; })(),
  "词表=" + JSON.stringify(LEVELS29) + " / 各自结论=" + JSON.stringify(covered29));
chk("★ N89：看板报 `error` 时该规则必须带 `freshRequired`（A3：判据只在健康面里 ⇒ 取不到重取的健康面时记「无法复验」，不许据此回滚代码）",
  (() => { const r = DG29.RULES.filter(x => x.id === "health.error")[0]; return !!r && r.freshRequired === true && typeof r.actions === "function"; })(),
  "health.error 的 freshRequired=" + (DG29.RULES.filter(x => x.id === "health.error")[0] || {}).freshRequired);

/* ---------------- 32. ★ N106：环路**印给人**的门禁命令必须真能照抄跑（脚本名实有 + 松绑开关是真那个） ----------------
 * 来历（实测，2026-09-28；临时副本里跑真命令，真基线一个字节没动）：
 *   ① `npm run constraints:update -- --reason=X` ⇒ 落盘的 `reason` 是 **npm script 自带的那句模板**，
 *      因为三个工具都用 `args.find(a => a.indexOf("--reason=") === 0)` 取**第一个**，而 npm 把用户参数**接在后面**；
 *   ② 环路印的松绑开关是**别的工具的变量**（constraints 那行印的是 `LINT_BASELINE_ALLOW_GROWTH=0`，对它是空操作），
 *      而 `lint` 那行又漏了工具明说必须加的 `LINT_BASELINE_ALLOW_GROWTH=1` ⇒ 那道命令会被自己的门禁拒掉。
 *   ⇒ 判据分两半：**跑得起来**（脚本名在 `package.json` 里真存在）与**记对了**（`--reason` 取最后一个）。 */
sec("32. ★ N106 · 印给人照抄的门禁命令：脚本名实有、松绑开关是真那个、`--reason` 取最后一个");

const AC106 = require(P("src", "core", "loop_act.js"));
const pkg106 = JSON.parse(fs.readFileSync(P("package.json"), "utf8"));
const WHICH106 = ["constraints", "lint", "assert"];
const cmds106 = WHICH106.map(w => AC106.manualCommands([{ action: "fixer.baseline-record", args: { which: w } }])[0].cmd);
const scriptOf = c => ((/npm run ([\w:-]+)/.exec(c) || [])[1] || "");
chk("★ N106：三种门禁动作印出的命令都指向 `package.json` 里**真有其名**的 npm script（" + cmds106.length + " 条）—— 印一条敲下去报 Missing script 的命令等于没有命令",
  cmds106.every(c => Object.prototype.hasOwnProperty.call(pkg106.scripts, scriptOf(c))),
  cmds106.map(scriptOf).join(" / "));
chk("★ N106：松绑开关 = `GATE_LOOSENING_ENV` 里**对应那一个**（旧实现把 constraints 印成 lint 的变量 ⇒ 空操作；lint 那条又漏了工具明说要加的开关 ⇒ 命令被自己拒掉）",
  cmds106.every((c, i) => c.indexOf(AC106.GATE_LOOSENING_ENV[i]) >= 0) &&
  cmds106.every((c, i) => AC106.GATE_LOOSENING_ENV.filter((_, j) => j !== i).every(o => c.indexOf(o) < 0)),
  cmds106.map((c, i) => WHICH106[i] + "→" + AC106.GATE_LOOSENING_ENV[i] + (c.indexOf(AC106.GATE_LOOSENING_ENV[i]) >= 0 ? "✓" : "✗")).join(" · "));
chk("★ N106：三个 npm 脚本**自己就带 `--reason=`**（正因如此，取第一个必然吃掉用户写的原因）",
  ["constraints:update", "assert-counts:update", "lint:baseline"].every(k => /--reason=/.test(pkg106.scripts[k] || "")),
  ["constraints:update", "assert-counts:update", "lint:baseline"].map(k => k + (/--reason=/.test(pkg106.scripts[k] || "") ? "✓" : "✗")).join(" · "));
const C106 = require(P("scripts", "constraints.js")), T106 = require(P("scripts", "assert_counts.js"));
const ARGS106 = ["--update", "--reason=模板原因", "--reason=人工确认：N106"];
chk("★ N106：`reasonOf()` 取**最后一个** `--reason=`（用户后加的覆盖模板那一个）；一个都没有时明确记「（未写原因）」",
  C106.reasonOf(ARGS106) === "人工确认：N106" && T106.reasonOf(ARGS106) === "人工确认：N106" &&
  C106.reasonOf(["--update"]) === "（未写原因）" && T106.reasonOf([]) === "（未写原因）" && C106.reasonOf(["x", "--reason=单个"]) === "单个",
  JSON.stringify(["两个:" + C106.reasonOf(ARGS106), "空:" + C106.reasonOf(["--update"]), "单个:" + C106.reasonOf(["x", "--reason=单个"])]));
chk("★ N106：三个工具**都**用上了它（含 `lint.js` —— 它没有导出面，只能静态核；旧的取第一个写法一律不许再出现）",
  ["scripts/constraints.js", "scripts/assert_counts.js", "scripts/lint.js"].every(f => {
    const s = fs.readFileSync(P(f), "utf8");
    return /reasonOf\(args\)/.test(s) && /h\[h\.length - 1\]/.test(s) && s.indexOf('args.find(a => a.indexOf("--reason=")') < 0;
  }), "（三个文件都是 reasonOf(args) + 取末个）");

/* ---------------- 33. ★ N219：退出码 —— 唯一实现 + 日志里印出来（来历见下） ----------------
 * 为什么加这一节（2026-09-29 本轮实测）：退出码是 cron/systemd/监控**唯一**读的东西，而
 *   ① 它的合成规则在 `scripts/loop.js` 里**写了两遍**（`--json` 分支 + 汇总分支，逐字相同）；
 *   ② **日志里一个字都不提它** ⇒ 同一状态我四种方法读它得到两种结果（管道读数被 `Select-Object -First` 吃掉、
 *      重定向读数），当时**没记 blocker 数** ⇒ 事后**无法归因**（上一轮据此写进文档的那个「4」至今解释不了）。
 *   ⇒ 判据分三层：纯函数分档 / 单一实现静态锁 / **日志里的码必须等于进程真实退出码**（两个夹具，不依赖生产数据）。 */
sec("33. ★ N219 · 退出码：分档的唯一实现 + 汇总里印出来，且印的数必须等于真退出码");
const PH219 = require(P("src", "core", "loop_phase.js"));
const CASES219 = [[{}, 0], [{ blocked: 1 }, 4], [{ failed: 1 }, 1], [{ ledgerBad: 1 }, 1], [{ unsafe: 1 }, 1], [{ hardData: 1 }, 1],
  [{ blocked: 3, failed: 0, ledgerBad: 0, unsafe: 0, hardData: 0 }, 4], [{ blocked: 2, failed: 1 }, 1]];
chk("★ N219：`exitCodeOf()` 的分档逐档对得上（失败类 ⇒ 1 优先 · 只有 blocked ⇒ 4 · 都没有 ⇒ 0；" + CASES219.length + " 档）",
  CASES219.every(x => PH219.exitCodeOf(x[0]) === x[1]),
  CASES219.map(x => JSON.stringify(x[0]) + "→" + PH219.exitCodeOf(x[0])).join(" "));
chk("★ N219 负向（不许把**常态**报成 4）：只有「计划注定做不成」（`agent-pending` / `start-state`）而**没有 blocker** ⇒ 仍是 0，但理由里必须点名它（N200 的有意设计：未配 `--agent-cmd` / 起点脏都是常态）",
  PH219.exitCodeOf({ blocked: 0, failed: 0, ledgerBad: 0, unsafe: 0, hardData: 0 }) === 0 &&
  /注定 pending/.test(PH219.exitReasonOf(0, {}, ["agent-pending"])) && /起点状态/.test(PH219.exitReasonOf(0, {}, ["start-state"])) &&
  !/注定 pending|起点状态/.test(PH219.exitReasonOf(0, {}, [])) && PH219.exitReasonOf(0, {}, { stuck: "不是数组" }).length > 0,
  PH219.exitReasonOf(0, {}, ["agent-pending"]).slice(0, 130));
const LOOP219 = fs.readFileSync(P("scripts", "loop.js"), "utf8");
const dup219 = (src) => (String(src).match(/\? EXIT\.BLOCKED : EXIT\.OK/g) || []).length;
chk("★ N219：退出码的合成只有**一份实现** —— `scripts/loop.js` 里不许再有手写的 `? EXIT.BLOCKED : EXIT.OK`（改前实测 **2 处**），且两面都走 `phaseMod.exitCodeOf()`",
  dup219(LOOP219) === 0 && (LOOP219.match(/phaseMod\.exitCodeOf\(/g) || []).length >= 2,
  "手写三元 " + dup219(LOOP219) + " 处 / exitCodeOf 调用 " + (LOOP219.match(/phaseMod\.exitCodeOf\(/g) || []).length + " 处" +
  "；负向对照（把旧写法喂进同一条判断）：" + dup219("if (a) return EXIT.FAILED;\n  return blocked.length ? EXIT.BLOCKED : EXIT.OK;") + " 处");
const exitLine219 = (s) => { const m = String(s).match(/→ 退出码 (\d+)：(.+)/); return m ? { code: Number(m[1]), why: m[2] } : null; };
const rZ219 = run(["--once", "--dry", "--dir=" + dEmpty]);
const rB219 = run(["--once", "--dry", "--dir=" + dEmpty, "--skip=data.chain-step"]);
chk("★ N219（端到端，不依赖生产数据）：日志里印的退出码必须**等于进程真实退出码**，且给人话理由 —— 空数据根 ⇒ 0；同一个根用 `--skip=data.chain-step` 把计划挡空而 blocker 还在 ⇒ 4（N46 那条路）",
  rZ219.status === 0 && rB219.status === 4 && exitLine219(rZ219.stdout) && exitLine219(rZ219.stdout).code === 0 &&
  exitLine219(rB219.stdout) && exitLine219(rB219.stdout).code === 4 && /不是收敛/.test(exitLine219(rB219.stdout).why),
  "真退出码 " + rZ219.status + "/" + rB219.status + " · 日志里 " + JSON.stringify(exitLine219(rZ219.stdout) && exitLine219(rZ219.stdout).code) + "/" +
  JSON.stringify(exitLine219(rB219.stdout) && exitLine219(rB219.stdout).code) + " · " + String(exitLine219(rB219.stdout) && exitLine219(rB219.stdout).why).slice(0, 70));
chk("★ N219 负向（判据不许空转）：`exitLine219()` 对**没有那行**的输出必须判「取不到」（不许把任意输出都读成一个 0）",
  exitLine219("（这份日志里没有那一行）") === null && exitLine219("") === null && !!exitLine219("  → 退出码 4：x"),
  "无行→" + JSON.stringify(exitLine219("没有这行")) + " / 合成行→" + JSON.stringify(exitLine219("  → 退出码 4：x")));
/* ★ N220：`--json` 那一面也要给出**码本身**（文档管这块叫「退出码的解释」，可它此前不含那个码 ⇒ 消费者得按散文
 *   自己重算一遍）。这里只核"与真退出码一致"，键集对拍在 `test_loop_docs.js` §8。 */
const jZ220 = parseJson(run(["--once", "--dry", "--json", "--dir=" + dEmpty]).stdout);
const rB220 = run(["--once", "--dry", "--json", "--dir=" + dEmpty, "--skip=data.chain-step"]), jB220 = parseJson(rB220.stdout);
chk("★ N220：`--once --json` 顶层必须带 `exitCode` 且**等于进程真实退出码**（两个夹具：0 与 4；写死 0 的实现会被 4 那一档当场抓住），4 那一档还要 `blocked:1`",
  !!jZ220 && !!jB220 && jZ220.exitCode === 0 && rB220.status === 4 && jB220.exitCode === 4 && jB220.blocked === 1,
  "真码 0/" + rB220.status + " · 载荷 " + JSON.stringify(jZ220 && jZ220.exitCode) + "/" + JSON.stringify(jB220 && jB220.exitCode) + " · blocked=" + (jB220 && jB220.blocked));

/* ---------------- 34. ★ N221：环路**自己的标志面**三方对拍（--help ↔ KNOWN ↔ 拒绝信息 ↔ 解析字面量） ----------------
 * 为什么加：N216 给"环路印出来的**别人的**命令"（`node x.js` / `npm run x` / 它们的标志）加了门，
 *   可**它自己的标志**此前没有任何门 —— 而 `--help` 是运维 agent 的第一眼（照抄一个印着却不接受的标志
 *   只会得到 exit 2，很容易被读成"我参数写错了"）。N60 那类"静默忽略"是它的近邻。
 *   实测（2026-09-29，真扫）：三方今天**完全一致**（KNOWN 30 · help 30 · 拒绝信息 30 · 解析字面量 29 + `-h` 别名），
 *   即本轮**没有既存缺陷** —— 这道门防的是下一次（加标志忘了改 help / 改了 help 忘了进 KNOWN）。 */
sec("34. ★ N221 · 环路自己的标志面：`--help` 的选项列 / KNOWN / 拒绝信息 / 解析字面量 必须同一套");
const LOOPSRC221 = fs.readFileSync(P("scripts", "loop.js"), "utf8");
const KNOWN221 = JSON.parse("[" + LOOPSRC221.match(/const (?:KNOWN\w*)\s*=\s*\[([\s\S]*?)\]/)[1].replace(/\s+/g, " ") + "]");
/** 唯一实现：从 `--help` 里取**选项列**的标志 —— 只认缩进 2+ 空格的行的**开头连续**标志 token，遇到第一个
 *  不像标志的 token 就停。这一步是必需的：散文里的 `test_picks --fast` 与 `dry-run` 都会被
 *  "整行扫 `--flag`"的写法误抓（实测第一版就抓出 `--fast`、`-run` 两个**假标志**）。 */
function helpFlags221(helpText) {
  const out = [];
  String(helpText).split(/\r?\n/).forEach(L => {
    if (!/^\s{2,}\S/.test(L)) return;
    for (const raw of L.trim().split(/\s+/)) {
      const t = raw.replace(/,$/, "");
      if (/^--[a-z][a-z0-9-]*(=.*)?$/.test(t) || t === "-h") out.push(t.replace(/=.*$/, ""));
      else break;                                          /* 选项列结束（后面是说明文字） */
    }
  });
  return Array.from(new Set(out));
}
const helpTxt221 = txt(run(["--help"]));
const helpF221 = helpFlags221(helpTxt221);
const badRej221 = run(["--no-such-flag"]);
const errF221 = (() => { const m = txt(badRej221).match(/可用：([\s\S]*)/); return m ? Array.from(new Set(m[1].match(/--[a-z][a-z0-9-]*|-h/g) || [])) : []; })();
const lits221 = Array.from(new Set([...LOOPSRC221.matchAll(/["'](--[a-z][a-z0-9-]*)["']/g)].map(m => m[1])));
const miss221 = KNOWN221.filter(x => helpF221.indexOf(x) < 0), extra221 = helpF221.filter(x => KNOWN221.indexOf(x) < 0);
chk("★ N221：`--help` 的选项列与 KNOWN **集合完全一致**（印了不接受 ⇒ 照抄的人撞 exit 2；接受了却不印 ⇒ 功能隐形），两侧都 ≥25 个（守卫不许空转）",
  KNOWN221.length >= 25 && helpF221.length >= 25 && miss221.length === 0 && extra221.length === 0,
  "KNOWN " + KNOWN221.length + " / help " + helpF221.length + (miss221.length ? " / **help 缺**：" + miss221.join(",") : "") + (extra221.length ? " / **help 多**：" + extra221.join(",") : ""));
chk("★ N221：拒绝未知标志时印的「可用：」列表 == KNOWN，且**解析处用到的字面量**都在 KNOWN 里（没有「解析了但会被拒」的死标志；`-h` 是别名，只该出现在 KNOWN 与 help 两侧、不出现在解析字面量里）",
  errF221.length === KNOWN221.length && KNOWN221.every(x => errF221.indexOf(x) >= 0) && badRej221.status === 2 &&
  lits221.length >= 25 && lits221.every(x => KNOWN221.indexOf(x) >= 0) && lits221.indexOf("-h") < 0,
  "拒绝信息 " + errF221.length + " 个 / 字面量 " + lits221.length + " 个 / 死标志：" + (lits221.filter(x => KNOWN221.indexOf(x) < 0).join(",") || "无") + " / 退出码 " + badRej221.status);
chk("★ N221 自测（守卫不许空转）：①「印了一个 KNOWN 里没有的标志」必须被解析出来（否则第①条恒真）；② **真 help 文本**里的散文标志（`test_picks --fast`、`dry-run`）**不许**被当成选项 —— 否则判据会被噪音喂红",
  (() => {
    const fake = helpFlags221("  --bogus-flag   说明文字\n  --once          跑一轮");
    return fake.indexOf("--bogus-flag") >= 0 && fake.indexOf("--once") >= 0 && fake.filter(x => KNOWN221.indexOf(x) < 0).length === 1 &&
      helpF221.indexOf("--fast") < 0 && helpF221.indexOf("-run") < 0 &&
      helpFlags221("  --deep                  改动落到选股链时加跑 test_picks --fast").join(",") === "--deep";
  })(),
  "合成 ⇒ " + JSON.stringify(helpFlags221("  --bogus-flag   说明\n  --once          跑一轮")) + " / 真 help 里 --fast=" + (helpF221.indexOf("--fast") >= 0) + " -run=" + (helpF221.indexOf("-run") >= 0));

/* ---------------- 35. ★ N222：人看面的每轮头部必须自带**身份**（时间 + 观测根） ----------------
 * 为什么加：记录里有 `at`/`dir`、证据包有「生成于…（观测根…）」，只有**人看面**两样都没有 —— 而 `--dry`
 *   **什么文件都不写** ⇒ 终端那段输出是**唯一留证**：事后既看不出什么时候跑的、也看不出看的是哪个数据根
 *   （`--dir` 一给，同一台机器可以有好几份根，本轮就有 3 种口径在跑）。实测改前头部只有「──── 第 N 轮 ────」。 */
sec("35. ★ N222 · 人看面的每轮头部自带身份（`at` + 观测根），且观测根必须**逐字等于**这次 `--dir`");
const headOf222 = (out) => { const m = String(out).match(/──── 第 (\d+) 轮 ────（(.+?) · 观测根 (.+?)）/); return m ? { n: Number(m[1]), at: m[2].trim(), root: m[3] } : null; };
const headOk222 = (out, root, refMs) => { const h = headOf222(out); if (!h) return false; const t = Date.parse(h.at); return h.root === root && isFinite(t) && Math.abs(t - refMs) < 10 * 60 * 1000; };
const dN222 = path.join(tmp, "d222"); fs.mkdirSync(dN222, { recursive: true });
const rH222 = run(["--once", "--dry", "--dir=" + dN222]), hH222 = headOf222(rH222.stdout);
const rJ222 = run(["--once", "--dry", "--json", "--dir=" + dN222]), jJ222 = parseJson(rJ222.stdout);
chk("★ N222：`--once --dry` 的人看头部必须同时给出 **ISO 时间**与**观测根**（根逐字等于这次 `--dir`、时间与本次时钟相差 <10 分钟）—— `--dry` 不写任何文件，这段输出就是唯一留证",
  rH222.status === 0 && headOk222(rH222.stdout, dN222, Date.now()) && !!hH222 && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(hH222.at),
  hH222 ? "头部=" + JSON.stringify(hH222) + " / 传入 --dir=" + dN222 : "（头部里没有「时间 + 观测根」）");
chk("★ N222：机器面同一件事 —— `--once --dry --json` 的 `rounds[0].at`/`dir` 与头部必须指同一个值（同一个 `now`、同一个根；两个面不许各说一个）",
  !!jJ222 && jJ222.rounds[0].dir === dN222 && /^\d{4}-\d\d-\d\dT/.test(String(jJ222.rounds[0].at)) && !!hH222 &&
  Math.abs(Date.parse(jJ222.rounds[0].at) - Date.parse(hH222.at)) < 300000,
  "JSON at/dir=" + (jJ222 && jJ222.rounds[0].at) + " / " + (jJ222 && jJ222.rounds[0].dir) + " · 与人看头部相差 " + (hH222 && jJ222 ? Math.abs(Date.parse(jJ222.rounds[0].at) - Date.parse(hH222.at)) : "?") + "ms");
chk("★ N222 负向（守卫不许空转）：同一个判据必须**拒绝**「没有观测根/时间的旧头部」与「根对不上」两种形态（否则它只验了「有那行字」）",
  headOf222("──── 第 3 轮 ────") === null && !headOk222("──── 第 3 轮 ────（2026-09-30T00:00:00.000Z · 观测根 X）", "Y", Date.parse("2026-09-30T00:00:00.000Z")) &&
  headOk222("──── 第 3 轮 ────（2026-09-30T00:00:00.000Z · 观测根 X）", "X", Date.parse("2026-09-30T00:00:00.000Z")),
  "旧头部→" + JSON.stringify(headOf222("──── 第 3 轮 ────")) + " / 错根→" + headOk222("──── 第 3 轮 ────（2026-09-30T00:00:00.000Z · 观测根 X）", "Y", 0) +
  " / 对根→" + headOk222("──── 第 3 轮 ────（2026-09-30T00:00:00.000Z · 观测根 X）", "X", Date.parse("2026-09-30T00:00:00.000Z")));

/* ---------------- 36. ★ N237：「在等时钟」不是免检 —— 等不出来必须说出来 ----------------
 * 为什么加（实测，2026-09-30）：真台账第 35/36/49 轮的 `data.chain-step:picks` **每一轮**都被自己的守卫挡下
 *   （跨 **37** 小时）、**一次都没跑成**，而 `--status` 两面对它都写着「会自己好、**不用你管**」——
 *   同期 `data/picks_data.js` 已经 **3.06 天**没更新（看板的作战单/面板数据就是它）。
 *   根因不是"步骤坏了"，是**环路不是定时器**：那几轮的运行时刻全在它的窗口外 ⇒ "会自己好"只是**假设**。
 * 判据风格同本节：同件 = `action` + **结构性的** `args.step`（**不解析 prose**）。 */
sec("36. ★ N237 · 「会自己好」要有证据：同一件（动作 + 步骤）≥2 轮 / ≥12 小时没跑成、且最近一轮仍在等 ⇒ 必须说「等不出来」");
const L237 = require(P("src", "core", "loop_ledger.js"));
const ex237 = (step, o) => Object.assign({ action: "data.chain-step", args: { step: step }, status: "pending", wait: "clock",
  detail: "exit 0（自报 SKIPPED：未到收盘时间 ⇒ 产物没动，在等收盘，记 pending 不计成功）；[1/1] " + step + " SKIPPED 0.0s 未到收盘时间" }, o || {});
const AGENT237 = { action: "agent.dossier", status: "pending", wait: "agent", detail: "未配置 --agent-cmd ⇒ 只产出证据包" };
/* 时间基准**以运行时刻为锚**（★ 2026-10-03 实测：写死 `Date.UTC(2026,8,28,3)` 时，过了 5 天就会被 `--status` 的
 * 「最近一轮在 > 5 天前 ⇒ 定时那一环可能已经停了」规则命中 ⇒ 同一条端到端断言**按钟点红绿**；纯函数那几条只比**小时差**，锚在哪都一样）。 */
const BASE237 = Date.now() - 37 * 3600000;
const at237 = (h) => new Date(BASE237 + h * 3600000).toISOString();
const led237 = (rows, dir) => ({ version: 1, rounds: rows.map(r => ({ n: r.n, at: at237(r.h), dir: dir || "D", phase: r.phase || "blocked", issues: [], executed: r.ex, ledger: { ok: true } })) });
const ROWS237 = [{ n: 35, h: 0, ex: [ex237("picks"), ex237("index"), AGENT237] }, { n: 36, h: 1, ex: [ex237("picks"), AGENT237] }, { n: 49, h: 37, ex: [ex237("picks"), AGENT237] }];
const stuck237 = L237.clockStuckFacts(led237(ROWS237), {});
chk("★ N237：`clockStuckFacts()` 只认**同一「动作 + 步骤」**（`args.step` 是结构性字段）—— 第 35/36/49 轮的 `picks` 跨 37 小时 ⇒ **1** 条；只在第 35 轮出现过的 `index` 不算（**1 轮 < 2 轮**的下界就是防「一出现就报警」）",
  stuck237.length === 1 && stuck237[0].kind === "data.chain-step:picks" && stuck237[0].action === "data.chain-step" &&
  stuck237[0].step === "picks" && stuck237[0].rounds.join(",") === "35,36,49" && stuck237[0].hours === 37 &&
  stuck237[0].firstAt === at237(0) && stuck237[0].lastAt === at237(37) && /picks/.test(stuck237[0].detail),
  JSON.stringify(stuck237));
chk("★ N237 负向（四种形态都必须**判不出**，否则这一条只在「有那行字」上成立）：① 窗内跑成过（有 `ok`）；② 跨 <12 小时；③ 只有 1 轮；④ **最近一轮不再等它**（防永久报警 —— §N58）",
  (() => {
    const F237 = L237.clockStuckFacts;
    const nOk = F237(led237([{ n: 35, h: 0, ex: [ex237("picks")] }, { n: 36, h: 1, ex: [ex237("picks")] }, { n: 49, h: 37, ex: [ex237("picks", { status: "ok", wait: null })] }]), {}).length;
    const nShort = F237(led237([{ n: 35, h: 0, ex: [ex237("picks")] }, { n: 36, h: 1, ex: [ex237("picks")] }]), {}).length;
    const nOne = F237(led237([{ n: 49, h: 37, ex: [ex237("picks")] }]), {}).length;
    const nStale = F237(led237([{ n: 35, h: 0, ex: [ex237("picks")] }, { n: 49, h: 37, ex: [AGENT237] }]), {}).length;
    return nOk === 0 && nShort === 0 && nOne === 0 && nStale === 0;
  })(),
  "跑成过/跨太短/只有 1 轮/最近不等的条数见上（都必须是 0）");
chk("★ N237：聚合句**不许**再说「会自己好、不用你管」—— 同一份台账必须点名 `动作:步骤`、跨了多少小时、并指路「去它自己的窗口内真跑一轮」；非 stuck 时那句仍然照旧说",
  (() => {
    const s = L237.attentionItems(led237(ROWS237), {}).join(" ｜ ");
    const soft = L237.attentionItems(led237([{ n: 48, h: 0, ex: [AGENT237, ex237("picks")] }, { n: 49, h: 1, ex: [AGENT237, ex237("picks")] }]), {}).join(" ｜ ");
    return /等不出来/.test(s) && /data\.chain-step:picks/.test(s) && /37 小时/.test(s) && /真跑一轮/.test(s) && !/会自己好/.test(s) &&
      /会自己好/.test(soft);
  })(),
  "stuck ⇒ " + L237.attentionItems(led237(ROWS237), {}).join(" ｜ ").slice(0, 160));
const dN237 = path.join(tmp, "d237"); fs.mkdirSync(dN237, { recursive: true });
/* ⚠ 端到端这一格必须**自己造数据根**并把 `dir` 写对（否则 `rootDirFacts` 会加一条**别的** attention，见 §N105 同一课）。 */
const mkLed237 = (dir, rows) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "loop_log.json"), JSON.stringify(led237(rows, dir)), "utf8"); return dir; };
const rowsA237 = [{ n: 35, h: 0, ex: [ex237("picks"), AGENT237] }, { n: 36, h: 1, ex: [ex237("picks"), AGENT237] }, { n: 49, h: 37, ex: [ex237("picks"), AGENT237] }];
mkLed237(dN237, rowsA237);
const jN237 = parseJson(run(["--status", "--json", "--dir=" + dN237]).stdout), hN237 = txt(run(["--status", "--dir=" + dN237]));
chk("★ N237（端到端，真 spawn）：机器面 `waitsClockStuck[{kind,action,step,rounds,hours}]` 与逐条标记 `waitsClock[i].stuck` 都在，且**进 `attention`/`needsHuman`**（「不报警」与「看不到」是两回事；而这一条**本来就要人看**：它不会自己好）",
  !!jN237 && (jN237.waitsClockStuck || []).length === 1 && jN237.waitsClockStuck[0].kind === "data.chain-step:picks" &&
  jN237.waitsClockStuck[0].step === "picks" && jN237.waitsClockStuck[0].hours === 37 && jN237.waitsClockStuck[0].rounds.join(",") === "35,36,49" &&
  (jN237.waitsClock || []).length === 3 && jN237.waitsClock.every(x => x.step === "picks" && x.stuck === true) &&
  jN237.needsHuman === true && (jN237.attention || []).some(s => /等不出来/.test(s)) && /waitsClockStuck/.test(jN237.note || "") &&
  /等不出来/.test(hN237) && /37 小时/.test(hN237) && !/会自己好/.test(hN237),
  "stuck=" + JSON.stringify(jN237 && jN237.waitsClockStuck) + " / clock 条数=" + (jN237 && (jN237.waitsClock || []).length) + " / needsHuman=" + (jN237 && jN237.needsHuman));
const dN237b = path.join(tmp, "d237b");
mkLed237(dN237b, [{ n: 48, h: 0, ex: [AGENT237, ex237("picks")] }, { n: 49, h: 1, ex: [AGENT237, ex237("picks")] }]);
const jN237b = parseJson(run(["--status", "--json", "--dir=" + dN237b]).stdout), hN237b = txt(run(["--status", "--dir=" + dN237b]));
chk("★ N237（端到端，负向）：等得不久（2 轮 / 1 小时）⇒ `waitsClockStuck` **空**、`stuck:false`，人看面照旧说「会自己好、不用你管」——不许把「盘前跑了几轮」变成每天一条假警报（N105 的初衷不能被这条推翻）",
  !!jN237b && (jN237b.waitsClockStuck || []).length === 0 && (jN237b.waitsClock || []).length === 2 &&
  jN237b.waitsClock.every(x => x.step === "picks" && x.stuck === false) &&
  /不用你管/.test(hN237b) && /会自己好/.test(hN237b) && !/等不出来/.test(hN237b),
  "stuck=" + JSON.stringify(jN237b && jN237b.waitsClockStuck) + " / 人看说「不用你管」=" + /不用你管/.test(hN237b));
const dN237c = path.join(tmp, "d237c");
mkLed237(dN237c, [{ n: 48, h: 0, ex: [ex237("picks")], phase: "deferred" }, { n: 49, h: 1, ex: [ex237("picks")], phase: "deferred" }]);
const jN237c = parseJson(run(["--status", "--json", "--dir=" + dN237c]).stdout);
chk("★ N237（端到端，N105 不变量）：**只有**等得不久的时钟等待 ⇒ `needsHuman:false`、`attention:[]`（「不报警」照旧），而 `waitsClock` 仍然非空 —— N237 只否证**等不出来**的那一类，不许把 N105 的结论推翻",
  !!jN237c && jN237c.needsHuman === false && (jN237c.attention || []).length === 0 &&
  (jN237c.waitsClock || []).length === 2 && (jN237c.waits || []).length === 0 && (jN237c.waitsClockStuck || []).length === 0,
  "needsHuman=" + (jN237c && jN237c.needsHuman) + " / attention=" + JSON.stringify(jN237c && jN237c.attention) + " / clock=" + (jN237c && (jN237c.waitsClock || []).length));

/* ---------------- 37. ★ N239：「自动修复无效」也要有证据（N171 的下一格：有候选动作但一次都没跑） ----------------
 * 为什么加（实测，2026-09-30 第 47–49 轮）：`flow.carried` 连续 3 轮挂在「连续 ≥3 轮未消（自动修复已证明无效）」，
 *   而它的候选动作**只有** `agent.dossier`（要人/agent 动手），窗口里执行记录**全是 `pending`**（没配 `--agent-cmd`）
 *   ⇒ **一次都没跑过**。"无效"与"没跑"是两件事，给运维的下一步也不同（前者"别重打"、后者"配 `--agent-cmd` 或自己动手"）。
 * 判据只用记录里已有的字段：`issueDetail[].actionIds`（候选）+ `executed[]`（`action`/`status`/`from`）。 */
sec("37. ★ N239 · 「自动修复无效」必须有证据：有候选动作但窗口里一次都没执行 ⇒ 改口说「从来没跑过自动修复」");
const DGR239 = require(P("src", "core", "loop_diag.js")), LL239 = require(P("src", "core", "loop_ledger.js"));
const pend239 = (from) => ({ action: "agent.dossier", status: "pending", wait: "agent", from: from, detail: "未配置 --agent-cmd" });
const round239 = (n, o) => ({ n: n, at: new Date(Date.UTC(2026, 8, 30, 0, n, 0)).toISOString(), dir: "D", phase: "blocked", issues: ["flow.carried"],
  issueDetail: [{ id: "flow.carried", focus: "data", level: "warn", actions: 1, actionIds: o.ids }], executed: o.exec || [] });
const rp239 = (rounds) => DGR239.repeats({}, { ledger: { rounds: rounds } });
const PEND3 = [round239(47, { ids: ["agent.dossier"], exec: [pend239("flow.carried")] }), round239(48, { ids: ["agent.dossier"] }), round239(49, { ids: ["agent.dossier"], exec: [pend239("flow.carried")] })];
chk("★ N239：候选动作在窗口里**一次都没执行**（全是 `pending`）⇒ `attempted:false`（真台账第 47–49 轮的 `flow.carried` 就是这个形态；旧文案却写「自动修复已证明无效」）",
  (() => { const o = rp239(PEND3); return o.length === 1 && o[0].id === "flow.carried" && o[0].rounds === 3 && o[0].attempted === false && o[0].actionIds.join(",") === "agent.dossier"; })(),
  JSON.stringify(rp239(PEND3)));
chk("★ N239 三桶对照（守卫不许空转）：① 真跑过（`ok`）⇒ `attempted:true`；② `ok` 但 `from` 是**别的** issue ⇒ **不算**跑过（同一个动作替别人跑过不当证据）；③ 老记录没有 `actionIds` ⇒ `null`（判不了，照旧说老话、不猜）",
  (() => {
    const ran = rp239([round239(47, { ids: ["agent.dossier"], exec: [pend239("flow.carried")] }), round239(48, { ids: ["agent.dossier"] }),
      round239(49, { ids: ["agent.dossier"], exec: [{ action: "agent.dossier", status: "ok", from: "flow.carried", detail: "跑过" }] })]);
    const other = rp239([round239(47, { ids: ["agent.dossier"] }), round239(48, { ids: ["agent.dossier"] }),
      round239(49, { ids: ["agent.dossier"], exec: [{ action: "agent.dossier", status: "ok", from: "chain.step-lag" }] })]);
    const old = rp239([round239(47, {}), round239(48, {}), round239(49, {})]);
    return ran.length === 1 && ran[0].attempted === true && other.length === 1 && other[0].attempted === false &&
      old.length === 1 && old[0].attempted === null;
  })(),
  "跑过/别人的/老记录 = " + [rp239([round239(47, { ids: ["agent.dossier"] }), round239(48, { ids: ["agent.dossier"] }), round239(49, { ids: ["agent.dossier"], exec: [{ action: "agent.dossier", status: "ok", from: "flow.carried" }] })])[0].attempted,
    rp239([round239(47, { ids: ["x"] }), round239(48, { ids: ["x"] }), round239(49, { ids: ["x"], exec: [{ action: "x", status: "ok", from: "y" }] })])[0].attempted,
    rp239([round239(47, {}), round239(48, {}), round239(49, {})])[0].attempted].join("/"));
const led239 = (o) => ({ version: 1, rounds: [round239(49, o)] });
const agg239 = (attempted) => LL239.attentionItems(led239({ ids: ["agent.dossier"] }), { repeats: [{ id: "flow.carried", rounds: 3, attempted: attempted }] }).join(" ｜ ");
chk("★ N239：聚合句**分两组说** —— `attempted:false` ⇒ 说「从来没跑过自动修复」（不许出现「自动修复已证明无效」）；`true` / `null`（判不了）⇒ 照旧说「已证明无效」（不许拿「没记」当「没跑」）",
  /从来没跑过自动修复/.test(agg239(false)) && !/自动修复已证明无效/.test(agg239(false)) &&
  /自动修复已证明无效/.test(agg239(true)) && !/从来没跑过自动修复/.test(agg239(true)) &&
  /自动修复已证明无效/.test(agg239(null)) && !/从来没跑过自动修复/.test(agg239(null)),
  "false ⇒ " + agg239(false).slice(0, 90));
const dN239 = path.join(tmp, "d239"); fs.mkdirSync(dN239, { recursive: true });
const mkLed239 = (dir, exec) => { fs.writeFileSync(path.join(dir, "loop_log.json"), JSON.stringify({ version: 1,
  rounds: [47, 48, 49].map((n, i) => Object.assign({}, round239(n, { ids: ["agent.dossier"] }), { dir: dir, executed: (i === 2 || n === 47) ? exec : [] })) }), "utf8"); return dir; };
mkLed239(dN239, [pend239("flow.carried")]);
const jN239 = parseJson(run(["--status", "--json", "--dir=" + dN239]).stdout), hN239 = txt(run(["--status", "--dir=" + dN239]));
chk("★ N239（端到端，真 spawn）：机器面 `repeats[{id,rounds,attempted,actionIds}]` 带出 `attempted:false`，人看面用**新的那一组标题**（「从来没跑过自动修复」）且不再出现「自动修复已证明无效」",
  !!jN239 && (jN239.repeats || []).length === 1 && jN239.repeats[0].attempted === false && jN239.repeats[0].actionIds.join(",") === "agent.dossier" &&
  /从来没跑过自动修复/.test(hN239) && /候选动作只有 agent\.dossier/.test(hN239) && !/自动修复已被证明无效/.test(hN239),
  "attempted=" + (jN239 && jN239.repeats && jN239.repeats[0] && jN239.repeats[0].attempted) + " / 人看含新标题=" + /从来没跑过自动修复/.test(hN239));
const dN239b = path.join(tmp, "d239b"); fs.mkdirSync(dN239b, { recursive: true });
mkLed239(dN239b, [pend239("flow.carried"), { action: "agent.dossier", status: "ok", from: "flow.carried", detail: "agent 跑过一轮" }]);
const jN239b = parseJson(run(["--status", "--json", "--dir=" + dN239b]).stdout), hN239b = txt(run(["--status", "--dir=" + dN239b]));
chk("★ N239（端到端，负向）：窗口里**真跑过** ⇒ 照旧 `attempted:true`、人看面照旧说「自动修复已被证明无效」——不许把「跑过但没用」也说成「没跑」",
  !!jN239b && (jN239b.repeats || []).length === 1 && jN239b.repeats[0].attempted === true &&
  /自动修复已被证明无效/.test(hN239b) && !/从来没跑过自动修复/.test(hN239b),
  "attempted=" + (jN239b && jN239b.repeats && jN239b.repeats[0] && jN239b.repeats[0].attempted));

/* ---------------- 38. ★ N240：计划行要说「等不出来」（`--dry` 才是运维的第一步） ----------------
 * 为什么加（实测，2026-09-30 03:0x，真数据根）：`--status` 早就会说「等不出来」（N237），而运维的第一步是
 *   `--once --dry` 看诊断与计划 —— 那一面只印「产物超期 = 该步被守卫跳过或失败」⇒ 读的人以为"现在真跑就能补上"，
 *   真跑一轮还是 SKIP（白费一轮）。判据仍走 `clockStuckFacts()`（**唯一实现**），只往 `actions[].why` 追加一句。 */
sec("38. ★ N240 · N237 那条「等不出来」必须出现在**诊断/计划面**（`--dry` 的计划行 + 证据包的候选动作行）");
const DG240 = require(P("src", "core", "loop_diag.js"));
const stuckLed240 = { rounds: [
  { n: 35, at: "2026-09-28T03:00:00.000Z", executed: [{ action: "data.chain-step", args: { step: "picks" }, status: "pending", wait: "clock", detail: "未到收盘时间" }] },
  { n: 36, at: "2026-09-28T04:00:00.000Z", executed: [{ action: "data.chain-step", args: { step: "picks" }, status: "pending", wait: "clock", detail: "未到收盘时间" }] },
  { n: 49, at: "2026-09-29T16:00:00.000Z", executed: [{ action: "data.chain-step", args: { step: "picks" }, status: "pending", wait: "clock", detail: "未到收盘时间" }] }] };
const mkIss240 = () => [{ id: "chain.product-stale", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "picks" }, why: "产物超期 = 该步被守卫跳过或失败" }] }];
chk("★ N240：`clockStuckNotes()` 只贴给**同一件（动作 + 步骤）**并**返回贴上几条**（守卫数得清、不许空转）：别的 step ⇒ 0 条且原文一字不改；没有台账 ⇒ 0 条；贴上时要说清轮次与跨了多少小时",
  (() => {
    const a = mkIss240(), b = [{ id: "x", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "cyq" }, why: "原件" }] }], c = mkIss240();
    const n1 = DG240.clockStuckNotes(a, stuckLed240), n2 = DG240.clockStuckNotes(b, stuckLed240), n3 = DG240.clockStuckNotes(c, undefined);
    return n1 === 1 && /等不出来/.test(a[0].actions[0].why) && /37 小时/.test(a[0].actions[0].why) && /第 35、36、49 轮/.test(a[0].actions[0].why) &&
      n2 === 0 && b[0].actions[0].why === "原件" && n3 === 0 && c[0].actions[0].why === "产物超期 = 该步被守卫跳过或失败";
  })(),
  "贴上 " + DG240.clockStuckNotes(mkIss240(), stuckLed240) + " 条 / 别的 step " + DG240.clockStuckNotes([{ actions: [{ action: "data.chain-step", args: { step: "cyq" }, why: "原件" }] }], stuckLed240) + " 条");
chk("★ N240（接在 `diagnose` 上 —— 这就是 `--dry` 计划行读的那条链）：产物超期触发 `chain.product-stale` ⇒ 计划里那条的 `why` 带「等不出来」；换一份**没有**等不出来的台账 ⇒ `why` 就是规则原文（守卫不空转：先确认这条规则真被触发）",
  (() => {
    const obs = F.dayObs({ products: { newest: F.NOW - 3600000, newestKey: "picks",
      items: [{ key: "picks", label: "选股连榜", products: ["picks_data.js"], missing: [], newest: F.NOW - 3 * F.DAY, oldestKey: "picks_data.js", ageDays: 3.2, lagDays: 0 }],
      missing: [], stale: ["picks"], lagging: [] } });
    const p1 = DG240.plan(DG240.diagnose(obs, Object.assign({}, F.CTX_OK, { ledger: stuckLed240 })).issues, {});
    const p2 = DG240.plan(DG240.diagnose(obs, Object.assign({}, F.CTX_OK, { ledger: { rounds: [] } })).issues, {});
    const e1 = p1.filter(x => x.action === "data.chain-step" && x.args.step === "picks")[0] || {};
    const e2 = p2.filter(x => x.action === "data.chain-step" && x.args.step === "picks")[0] || {};
    const hit = DG240.diagnose(obs, Object.assign({}, F.CTX_OK, { ledger: { rounds: [] } })).issues.filter(i => i.id === "chain.product-stale").length;
    return hit === 1 && /等不出来/.test(e1.why) && !/等不出来/.test(e2.why) && /产物超期/.test(e2.why);
  })(),
  "（夹具确实触发了 chain.product-stale；有台账 ⇒ 带「等不出来」，无台账 ⇒ 只有规则原文）");

/* ---------------- 39. ★ N241：同一步的产物**两端**都要说（不然分不清「整步没跑」与「跑了一半」） ----------------
 * 为什么加（实测，2026-09-30 真数据根）：`picks` 的 `picks_data.js` **3.1** 天、`picks_log.json` **1.5** 天
 *   ⇒ 上一次跑是"**日志写了、包没落盘**"（差 1.6 天），而证据里只有 N234 那句「最旧：picks_data.js」
 *   ⇒ 读的人（我上一轮）把它读成"整步没跑"。两端一起报 + `spread ≥ 1 天` 才说「跑了一半」。 */
sec("39. ★ N241 · `chain.product-stale` / `-ancient` 的证据报**两端**（最旧 + 最新 + 各多少天），`spread ≥ 1 天` 才说「跑了一半」");
const endsObs = (o) => F.dayObs(Object.assign({ now: F.NOW, products: { newest: F.NOW - 3600000, newestKey: "picks",
  items: [{ key: "picks", label: "选股连榜", products: o.products, missing: [], newest: o.products.length ? Math.max.apply(null, o.products.map(x => x.mtime)) : null,
    oldestKey: "picks_data.js", ageDays: o.ageDays, lagDays: o.lagDays }], missing: [], stale: o.stale || [], lagging: [] } }, o.over || {}));
const evOf241 = (obs, id) => ((DG240.diagnose(obs, F.CTX_OK).issues.filter(i => i.id === id)[0] || {}).evidence || "");
const FAR241 = [{ name: "picks_data.js", mtime: F.NOW - 3.1 * F.DAY }, { name: "picks_log.json", mtime: F.NOW - 1.5 * F.DAY }];
const NEAR241 = [{ name: "picks_data.js", mtime: F.NOW - 0.2 * F.DAY }, { name: "picks_log.json", mtime: F.NOW - 0.1 * F.DAY }];
chk("★ N241：两个产物差 1.6 天 ⇒ 证据里**两端都点名**（最旧 `picks_data.js` 3.1 天 · 最新 `picks_log.json` 1.5 天）并说出「跑了一半」；`≥ staleErrDays` 那条（blocker）也报两端",
  (() => {
    const ev = evOf241(endsObs({ products: FAR241, ageDays: 3.1, lagDays: 1.5, stale: ["picks"] }), "chain.product-stale");
    const evA = evOf241(endsObs({ products: FAR241, ageDays: 8.5, lagDays: 1.5, stale: [] }), "chain.product-ancient");
    return /最旧：picks_data\.js 3\.1 天/.test(ev) && /最新：picks_log\.json 1\.5 天/.test(ev) && /跑了一半/.test(ev) &&
      /3\.1 天/.test(evA) && /最新：picks_log\.json/.test(evA) && /跑了一半/.test(evA);
  })(),
  "stale ⇒ " + evOf241(endsObs({ products: FAR241, ageDays: 3.1, lagDays: 1.5, stale: ["picks"] }), "chain.product-stale").slice(0, 130));
chk("★ N241 负向（守卫不许空转）：① 同一天写的两件（差 0.1 天）⇒ 两端照报、但**不许**说「跑了一半」（不许把「一起写的」说成「跑一半」）；② 拿不到 `products`（空清单）⇒ 退回 N234 那句「（最旧：X）」、不报错也不编",
  (() => {
    const near = evOf241(endsObs({ products: NEAR241, ageDays: 3.1, lagDays: 1.5, stale: ["picks"] }), "chain.product-stale");
    const none = evOf241(endsObs({ products: [], ageDays: 3.1, lagDays: 1.5, stale: ["picks"] }), "chain.product-stale");
    return /最新：picks_log\.json 0\.1 天/.test(near) && !/跑了一半/.test(near) && /（最旧：picks_data\.js）/.test(none) && !/最新：/.test(none);
  })(),
  "近端 = " + evOf241(endsObs({ products: NEAR241, ageDays: 3.1, lagDays: 1.5, stale: ["picks"] }), "chain.product-stale").slice(0, 110));

/* ---------------- 40. ★ N242：`server.stale` 的证据要点名**全部**比服务新的源文件 ----------------
 * 为什么加（实测，真数据根）：观测行与标题都写着「**2** 个源码文件比它新」，而两边都只点名**一个**
 *   （`newest`）⇒ 另一个是谁读不到（真实两个：`src/server/push_core.js` + `src/server/close_chain.js`）。
 *   这是 N233 的**下一格**（N233 只做到"点名最新那个"）。 */
sec("40. ★ N242 · `server.stale` 的证据点名**全部**比服务新的源文件（新→旧；清单被截断时报「另有 N 个未列出」）");
const ev242 = (srv) => ((DG240.diagnose(F.dayObs({ server: srv }), F.CTX_OK).issues.filter(i => i.id === "server.stale")[0] || {}).evidence || "");
const mk242 = (list, extra) => Object.assign({ started: true, at: "2026-09-29T07:04:29.308Z", pid: 15140, port: 8008, alive: true,
  codeFiles: 200, newestMs: F.NOW, newest: (list || [])[0] || null, newerList: list || [], newer: (list || []).length, stale: true }, extra || {});
chk("★ N242：清单 2 个 ⇒ 证据里**两个都点名**（新→旧）；清单比计数少（计数 3、清单 2）⇒ 明写「另有 1 个未列出」（截断了就**不许**假装点全了）",
  (() => {
    const e2 = ev242(mk242(["/r/src/server/a.js", "/r/src/server/b.js"]));
    const e3 = ev242(mk242(["/r/src/server/a.js", "/r/src/server/b.js"], { newer: 3 }));
    return /比它新的源文件（新→旧）：`\/r\/src\/server\/a\.js`、`\/r\/src\/server\/b\.js`/.test(e2) && !/未列出/.test(e2) && /另有 1 个未列出/.test(e3);
  })(),
  "2 个 ⇒ " + ev242(mk242(["/r/src/server/a.js", "/r/src/server/b.js"])).slice(0, 90));
chk("★ N242 负向（守卫不许空转）：拿不到清单（旧观测没有 `newerList`，计数却是 2）⇒ **退回 mtime 口径**、且**不**声称点过名（判不了就宁可说「最新源码 mtime…」）",
  (() => {
    const e = ev242(mk242([], { newest: "/r/src/server/only.js", newer: 2 }));
    return /最新源码 mtime/.test(e) && !/比它新的源文件/.test(e);
  })(),
  "空清单 ⇒ " + ev242(mk242([], { newest: "/r/src/server/only.js", newer: 2 })).slice(0, 70));

/* ---------------- 41. ★ N242 的一半：动作的 `why` 必须与**证据的结论句**同框（`flow.carried`） ----------------
 * 为什么加：证据的两种 warn 分档都写「当天确实没取到真资金流（与是否交易日无关）」，而动作 `why` 写的是
 *   「**口径问题**需要判断」——那是"判不了"时代的说法 ⇒ 读计划的人会去查口径，而不是查上游/降级链。 */
sec("41. ★ N242 · `flow.carried` 的动作 `why` 与证据结论同框（数据问题、不是口径问题），非交易日仍**不发**动作");
const flowCarriedObs = (o) => F.dayObs({ now: Date.parse("2026-09-29T17:30:00+08:00"), flow: { dates: ["20260929"], first: "20260929", last: "20260929", scanned: 1, maxRows: 929, days: [], gaps: [], errors: [],
  latest: Object.assign({ date: "20260929", rows: 929, missing: 0, carried: 929, src: {}, flowSources: { eastmoney: 0, sina: 0, none: 929 }, calSrc: "日历不可用 ⇒ 无标记" }, o || {}) } });   /* ⚠ 必须改 `flow.latest`（`dayObs` 末尾会用 `flow.latest` **覆盖** `flowLatest` —— 那份夹具的注释点过这个坑） */
const why242 = (obs) => (((DG240.diagnose(obs, F.CTX_OK).issues.filter(i => i.id === "flow.carried")[0] || {}).actions || [])[0] || {}).why || "";
chk("★ N242 + 2026-12-10：`flow.carried`（收盘后 warn 分档）的动作 `why` 与证据结论同框 —— 说「盘中累计值 / 继承 ⇒ 用 FTShare 终稿覆盖」，且**不许**再说「口径问题」",
  (() => { const w = why242(flowCarriedObs()); return /盘中累计值|继承/.test(w) && /FTShare/.test(w) && !/口径问题/.test(w); })(),
  "why = " + why242(flowCarriedObs()).slice(0, 120));
chk("★ N242 负向：**非交易日**快照（`nonTrade:true`）⇒ `flow.carried` 照旧**一个动作都不发**（N11 不变：周末不该请人）",
  (((DG240.diagnose(flowCarriedObs({ nonTrade: true, calSrc: "日历：非交易日" }), F.CTX_OK).issues.filter(i => i.id === "flow.carried")[0] || {}).actions || []).length === 0),
  "非交易日 actions = " + (((DG240.diagnose(flowCarriedObs({ nonTrade: true, calSrc: "日历：非交易日" }), F.CTX_OK).issues.filter(i => i.id === "flow.carried")[0] || {}).actions || []).length));

/* ---------------- 42. ★ N243：链的三条规则要说清「能判什么、不能判什么」（观测面只有产物 mtime） ----------------
 * 为什么加：旧文案把**观测不到的成因**写成了结论 —— `chain.product-missing` 写「这些步骤本轮**大概率报过 error**」、
 *   `chain.step-lag` 写「专抓『链跑过了但某步**被静默跳过**』」（另一头是"跑了但没落盘"），而循环**没有**
 *   链的运行结果（只有产物 mtime）⇒ 读的人会去追一场不存在的 error。同族的 `why` 也要同口径（旧 `step-lag` 的 why 只有「掉队」两个字）。 */
sec("42. ★ N243 · 链的三条规则说清观测边界（不猜成因），`why` 与证据同口径");
const obsN243 = (products) => F.dayObs({ products: Object.assign({ newest: F.NOW - 3600000, newestKey: "picks", items: [], missing: [], stale: [], lagging: [] }, products) });
const iss243 = (obs, id) => (DG240.diagnose(obs, F.CTX_OK).issues.filter(i => i.id === id)[0] || {});
const act243 = (obs, id, k) => ((iss243(obs, id).actions || []).filter(a => !k || a.args.step === k)[0] || {}).why || "";
const ITEM243 = (o) => Object.assign({ key: "picks", label: "选股连榜", products: [], missing: [], newest: F.NOW - 3600000, oldestKey: "picks_data.js", ageDays: 0.1, lagDays: 0 }, o || {});
chk("★ N243：`chain.product-missing` 的证据**不许**再说「大概率报过 error」（那是猜的）—— 要说「从没有过产物」并把观测边界讲明（循环看不到链的运行结果）",
  (() => {
    const obs = obsN243({ items: [], missing: ["cyq"] });
    const e = String(iss243(obs, "chain.product-missing").evidence || "");
    return !!iss243(obs, "chain.product-missing").id && /从来没有过产物/.test(e) && /看不到/.test(e) && !/大概率报过 error/.test(e) &&
      /从没成功过/.test(act243(obs, "chain.product-missing", "cyq"));
  })(),
  "证据 = " + String(iss243(obsN243({ items: [], missing: ["cyq"] }), "chain.product-missing").evidence || "").slice(0, 110));
chk("★ N243：`chain.step-lag` 的证据不许把两种成因里的**一种**写成结论（旧文案：「被静默跳过」）—— 要写「这一步没跟上」+ **循环看不到**是 SKIP 还是跑了没落盘；`why` 要带上落后天数与同一句边界（旧 `why` 只有「掉队」两个字）",
  (() => {
    const obs = obsN243({ items: [ITEM243({ lagDays: 1.8 })], lagging: ["picks"] });
    const e = String(iss243(obs, "chain.step-lag").evidence || ""), w = act243(obs, "chain.step-lag", "picks");
    return /1\.8 天/.test(e) && /这一步没跟上/.test(e) && /看不到/.test(e) && !/被静默跳过/.test(e) &&
      /掉队/.test(w) && /1\.8 天/.test(w) && /看不到/.test(w);
  })(),
  "why = " + act243(obsN243({ items: [ITEM243({ lagDays: 1.8 })], lagging: ["picks"] }), "chain.step-lag", "picks").slice(0, 110));
chk("★ N243：`chain.product-ancient`（blocker）的 `why` 与另两条同口径 —— 说清超期天数与阈值，不许只写「严重超期」四个字（`--dry` 的计划行直接印它）",
  (() => {
    const w = act243(obsN243({ items: [ITEM243({ ageDays: 8.5 })] }), "chain.product-ancient", "picks");
    return /严重超期 8\.5 天/.test(w) && /阈值 7/.test(w) && /重跑该步/.test(w);
  })(),
  "why = " + act243(obsN243({ items: [ITEM243({ ageDays: 8.5 })] }), "chain.product-ancient", "picks").slice(0, 110));

/* ---------------- 43. ★ N246：环路能自己发的每条命令，目标脚本都要有**入参闸门** ----------------
 * 为什么加（同一族两起实测）：`close_chain --only=`（显式空值）被当成"不过滤" ⇒ 静默跑整条链（N232）；
 *   `history_backfill --help` 被静默忽略 ⇒ 跑了整套上游回填（N245，3 个存档日 / ~270 次请求）。
 *   环路是无人值守的：它自己拼的 argv 一旦被目标脚本"尽力而为"地错解，就是**一件别的事**被当成成功。
 *   共享闸门 = `src/shared/cli_flags.js`（唯一实现）；这一节把「闸门算法」「环路×目标的白名单对拍」「真 spawn」三层钉住。 */
sec("43. ★ N246 · 入参闸门：`--help` 退 0、未知标志退 2（共享唯一实现）；环路发的每条命令都过目标脚本的白名单");
const CF246 = require(P("src", "shared", "cli_flags.js"));
chk("★ N246：闸门是纯函数 —— `--help`/`-h` 退 0（**先于**其它任何判定）；未知标志退 2 并把它们**原样**列出（含 `--x=v` 形态）；认识的两种写法都放行；单个 `-` 与空 argv 不算标志",
  (() => {
    const k = ["--keep", "--apply"], h = CF246.checkFlags(["--help"], k, ""), h2 = CF246.checkFlags(["-h"], k, "");
    const ok1 = CF246.checkFlags(["--keep=15", "--apply"], k, ""), ok2 = CF246.checkFlags(["--keep", "15"], k, "");
    const bad = CF246.checkFlags(["--nope=1", "--also"], k, "");
    return h.exit === 0 && h2.exit === 0 && ok1.exit === null && ok2.exit === null && bad.exit === 2 &&
      bad.bad.join(",") === "--nope=1,--also" && CF246.checkFlags(["-"], k, "").exit === null && CF246.checkFlags([], k, "").exit === null &&
      CF246.checkFlags(["--help", "--nope"], k, "").exit === 0;
  })(),
  "（`--help` 必须最先被认出来 —— 它是最不该触发任何工作流的那一个）");
/* 契约表：环路能自己发的**每一条**命令（`loop_act.js` 里的 CLI 路径）× 它用到的标志。
 *   ⚠ 表外的 CLI 路径 ⇒ 下面那条红 —— 环路**新增**一条命令必须同时更新这张表（契约不是自动的）。 */
const LOOP_CLI246 = {
  "src/server/history_backfill.js": ["--flow-gap", "--days", "--conc", "--pace"],
  "src/server/close_chain.js": ["--only", "--refetch"],
  "scripts/archive_roadmap.js": ["--keep", "--apply"],
  "scripts/constraints.js": ["--update", "--reason"],
  "scripts/lint.js": ["--update-baseline", "--reason"],
  "scripts/assert_counts.js": ["--update", "--reason"]
};
const actSrc246 = fs.readFileSync(P("src", "core", "loop_act.js"), "utf8");
const paths246 = [...new Set((actSrc246.match(/["'](src|scripts)\/[\w./-]+\.js["']/g) || []).map(x => x.slice(1, -1)))];
const knownOf246 = (rel) => { const m = fs.readFileSync(P(rel), "utf8").match(/const KNOWN[A-Za-z0-9]*\s*=\s*\[([\s\S]*?)\];/); return m ? (m[1].match(/--[A-Za-z][A-Za-z-]*/g) || []) : null; };
const missing246 = paths246.filter(p => !LOOP_CLI246[p] || !(knownOf246(p) || []).length || LOOP_CLI246[p].some(f => (knownOf246(p) || []).indexOf(f) < 0));
chk("★ N246：**环路能自己发的每条命令**的标志都在目标脚本的 `KNOWN` 白名单里；且环路不该有**表外**的 CLI 命令（表外 ⇒ 这条红：新增命令必须同时把它登记进契约表）",
  paths246.length >= 6 && missing246.length === 0 && Object.keys(LOOP_CLI246).every(p => actSrc246.indexOf(p) >= 0),
  "环路里的 CLI=" + JSON.stringify(paths246) + " · 缺白名单/对不上的：" + JSON.stringify(missing246));
chk("★ N246（真 spawn，正负各一）：六个目标脚本 `--help` 一律退 **0**（= 闸门真接上了，不只是源码里有 KNOWN）；未知标志一律退 **2**；且 `archive_roadmap --bogus` 前后 `docs/roadmap.md` **逐字节不变**（不许「先干一点再报错」）",
  (() => {
    const sp = (rel, extra) => spawnSync(process.execPath, [P(rel)].concat(extra), { encoding: "utf8", timeout: 60000 });
    const keys = Object.keys(LOOP_CLI246);
    const helps = keys.map(p => sp(p, ["--help"]).status), bads = keys.map(p => sp(p, ["--definitely-not-a-flag"]).status);
    const rm = P("docs", "roadmap.md"), before = fs.readFileSync(rm, "utf8");
    sp("scripts/archive_roadmap.js", ["--definitely-not-a-flag"]);
    return helps.every(c => c === 0) && bads.every(c => c === 2) && fs.readFileSync(rm, "utf8") === before;
  })(),
  "（`--help` 退码 " + Object.keys(LOOP_CLI246).map(p => spawnSync(process.execPath, [P(p), "--help"], { encoding: "utf8", timeout: 60000 }).status).join(",") +
  " · 未知标志退码 " + Object.keys(LOOP_CLI246).map(p => spawnSync(process.execPath, [P(p), "--definitely-not-a-flag"], { encoding: "utf8", timeout: 60000 }).status).join(",") + "）");

/* ---------------- 44. ★ N247：CLI 入口的闸门覆盖（`src/fetch/**` 全接上；其余按**登记在案的待办**管理） ----------------
 * 为什么加：N246 只接了"环路自己会发命令"的 6 个入口；全仓还有 25 个没闸门，其中最危险的是 **13 个 `src/fetch/*`**（一律真打上游）。
 *   这一节把 fetch 层**全量**钉住（覆盖率 + 真 spawn），并把"还欠哪些"写成**唯一账本** —— 新入口不登记就红。 */
sec("44. ★ N247 · `src/fetch/*` 每个 CLI 入口都有入参闸门；其余入口按登记在案的**待办账本**管理");
const CLI_DIRS247 = ["src/core", "src/fetch", "src/server", "scripts", "tools"];
/* ★ N248：**先剥注释**再判"是不是 CLI 入口" —— 与 `lint` ⑤ 的同一课：`picks_cli.js` 只在**抬头注释**里
 *   写着 `require.main === module`（那是解释拆分历史的散文），按字面扫会把它当成一个"永远接不上闸门的入口"。 */
const stripC247 = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
/* ★ N291：入口判定把「**没有 `require.main` 守卫**、直接调 `main()`／直接往下跑」的 CLI 整批漏掉 —— 实测
 *   2026-09-30 16:12：`node src/server/snapshot.js --help` 被静默忽略、**真跑了一次 929 只的上游抓取**；
 *   同形态还有 `character_fetch`（抓上游）/ `ai_export`（真写 ai_bundle.json）/ `leftside_watch`（照算清单）。
 *   新口径：`src/**` 里**只要读 `process.argv.slice(2)`** 就算入口；`tools/`、`scripts/` 是研发工具、不进部署包 ⇒
 *   仍按 `require.main` 判（那批未收口的清单见 `docs/roadmap.md` §四百八十七的"还剩什么"）。 */
const cliEntry247 = (dir, src) => /^src\//.test(dir) ? /process\.argv\.slice\(2\)/.test(stripC247(src)) : /require\.main\s*===\s*module/.test(stripC247(src));
const cliEntries247 = CLI_DIRS247.reduce((a, d) => a.concat(fs.readdirSync(P(d)).filter(f => f.endsWith(".js") &&
  cliEntry247(d, fs.readFileSync(P(d, f), "utf8"))).map(f => d + "/" + f)), []);
/* ⚠ 判据**不许**拿 `cli_flags` 的子串当"接了闸门"：实测 `tools/pack_deploy.js` 只在 **BACKEND 清单**里写着
 *   `src/shared/cli_flags.js`（那是"这个文件要进包"），子串判据当场被骗过 ⇒ 收紧成"真的 require 了它"。 */
const gated247 = (rel) => { const s = fs.readFileSync(P(rel), "utf8"); return /require\("[^"]*cli_flags\.js"\)/.test(s) || /const KNOWN[A-Za-z0-9]*\s*=\s*\[/.test(s); };
const KNOWN_OF247 = (rel) => { const m = fs.readFileSync(P(rel), "utf8").match(/const KNOWN[A-Za-z0-9]*\s*=\s*\[([\s\S]*?)\];/); return m ? (m[1].match(/--[A-Za-z][A-Za-z-]*/g) || []) : null; };
/* ★ 待办账本（口径 = 既不用共享闸门、也没有自家 `KNOWN`）：**N248 起已清空**（全仓 CLI 入口都有闸门）；
 *   机制留着 —— 将来新增一条入口时，要么接闸门、要么**登记在这里**并写明为什么暂时不接。
 *   ★ N291 起只剩一条：`picks_cli.js` **不是独立入口** —— 它只是 `picks_core.js` 的 `main()` 分派出来的正文
 *   （argv 在 `main(PC)` 里读，而 `picks_core` 的白名单闸门在**调用它之前**已经过了一遍；再放一个闸门 = 两份白名单会漂）。 */
const TODO247 = ["src/core/picks_cli.js"];
const fetch247 = cliEntries247.filter(p => /^src\/fetch\//.test(p));
chk("★ N247：`src/fetch/*` 的**每个** CLI 入口都接了闸门（这批「真打上游」、最危险）、都有可提取的 `KNOWN` 白名单，且闸门在 `require.main` 块内（**不在模块顶层** —— 这些文件被收盘链 require，别拿父进程的 argv 判）",
  fetch247.length >= 13 && fetch247.every(p => gated247(p) && (KNOWN_OF247(p) || []).length > 0 &&
    /require\.main\s*===\s*module[\s\S]{0,500}cli_flags/.test(fs.readFileSync(P(p), "utf8"))),
  "fetch 入口 " + fetch247.length + " 个 · 未接闸门的：" + JSON.stringify(fetch247.filter(p => !gated247(p))));
chk("★ N247（真 spawn，13 个全量）：`--help` 一律退 **0**、未知标志一律退 **2**（闸门在抓取之前 ⇒ 这几条 spawn **零上游请求**）",
  (() => { const sp = (p, a) => spawnSync(process.execPath, [P(p)].concat(a), { encoding: "utf8", timeout: 30000 }).status;
    const h = fetch247.map(p => sp(p, ["--help"])), b = fetch247.map(p => sp(p, ["--definitely-not-a-flag"]));
    return h.length >= 13 && h.every(c => c === 0) && b.every(c => c === 2); })(),
  "（" + fetch247.length + " 个入口；`--help` 退码 " + fetch247.map(p => spawnSync(process.execPath, [P(p), "--help"], { encoding: "utf8", timeout: 30000 }).status).join(",") + "）");
chk("★ N248 + N291：**每个 CLI 入口都有闸门**（★ N291 起判据按面分档：`src/**` 只要读 `process.argv.slice(2)` 就算入口 —— 旧判据只认 `require.main` 守卫，整批直接跑 `main()` 的 CLI 因此**隐形**；`tools/`、`scripts/` 不进部署包，仍按 `require.main` 判）—— 源码里「既没闸门又不在账本里」的入口 **= 0**，账本里每条也必须**确实还没接**（**新入口不登记就红**）",
  (() => { const un = cliEntries247.filter(p => !gated247(p));
    return cliEntries247.length >= 30 && un.length === TODO247.length && un.every(p => TODO247.indexOf(p) >= 0) && TODO247.every(p => !gated247(p)); })(),
  "入口 " + cliEntries247.length + " 个 · 有闸门 " + (cliEntries247.length - cliEntries247.filter(p => !gated247(p)).length) + " / 待办 " + TODO247.length +
  " · 未登记且无闸门的：" + JSON.stringify(cliEntries247.filter(p => !gated247(p) && TODO247.indexOf(p) < 0)));
chk("★ N248（真 spawn，全量）：**每一个** CLI 入口 `--help` 退 **0**、未知标志退 **2** —— 覆盖 `fetch` 之外的 17 个（`picks_core`/`night_core`/`alerts_server`（真推送）/`push_core`/`backtest_core`/`history_*`/`structure_audit`/…），逐条都是「错一个字母就停住」（`TODO247` 账本里那几条不是独立入口 ⇒ 不 spawn）",
  (() => { const sp = (p, a) => spawnSync(process.execPath, [P(p)].concat(a), { encoding: "utf8", timeout: 60000 }).status;
    const others = cliEntries247.filter(p => !/^src\/fetch\//.test(p) && TODO247.indexOf(p) < 0);
    const h = others.map(p => sp(p, ["--help"])), b = others.map(p => sp(p, ["--definitely-not-a-flag"]));
    return others.length >= 17 && h.every(c => c === 0) && b.every(c => c === 2); })(),
  "（非 fetch 入口 " + cliEntries247.filter(p => !/^src\/fetch\//.test(p) && TODO247.indexOf(p) < 0).length + " 个；`--help` 退码 " +
  cliEntries247.filter(p => !/^src\/fetch\//.test(p) && TODO247.indexOf(p) < 0).map(p => spawnSync(process.execPath, [P(p), "--help"], { encoding: "utf8", timeout: 60000 }).status).join(",") + "）");

/* =========================================================================
 * 45. ★ N261 · L3 门禁（`npm run check`）红时的读数：**说得出有几行**、一行都不匹配时不许印一句空的
 *   实测（2026-09-30，探针喂进假门输出）：13 行带失败字样的输出被印成 **4 行**、**一个字都不提**另外 9 行
 *   —— 读的人分不清「4 条」与「40 条」，而门红正是**唯一**该看清的时刻；exit 非 0 而一行都匹配不上时
 *   （装不起来 / 崩了）旧写法印的是**一句空的**「exit 1：」，比不印还糟（看着像"没有失败"）。
 * ======================================================================= */
sec("45. ★ N261 · L3 门禁红时的读数：点名**匹配行数**并写出还有几行没列；一行都匹配不上时必须说「不是没有失败」");
const VF261 = require(P("src", "core", "loop_verify.js"));
const gate261 = (code, out) => VF261.verifyGate({ root: ".", gateCmd: "npm run check", run: () => ({ code: code, out: out.join("\n") }) }).checks[0].detail;
const pred261 = (s) => /共\s*\d+\s*行/.test(s) && /匹配行数/.test(s) && /台账与证据包都不存/.test(s);
const red261 = ["✓ 全部通过（1 项）"].concat(Array.from({ length: 12 }, (_, i) => "  ✗ 断言 " + (i + 1) + " 红了")).concat(["✗ 失败 3 项（通过 9 项）"]);
const d13 = gate261(1, red261), d2 = gate261(1, ["  ✗ 甲红了", "✗ 失败 1 项", "  ✓ 其余通过"]);
const dNo = gate261(1, ["npm ERR! code ENOENT", "npm ERR! path package.json"]);
chk("★ N261：13 行带失败字样的输出 ⇒ 详情必须**点名行数**（并说清那是**匹配行数**、不是失败条数）且**写出还有 9 行未列**；只有 2 行时不许印「另有 0 行」这种噪声 —— 两档都还要给出这段输出的**末 2 行**（收尾，不是失败清单）",
  pred261(d13) && /共 13 行/.test(d13) && /另有 9 行未列出/.test(d13) && /输出\*\*末 2 行\*\*/.test(d13) && /✗ 失败 3 项/.test(d13) &&
  pred261(d2) && /共 2 行/.test(d2) && !/另有/.test(d2),
  "13 行 ⇒ " + d13.slice(0, 96) + " … ｜ 2 行 ⇒ " + d2.slice(0, 66));
chk("★ N261：exit 非 0 而**一行都匹配不上**失败字样（装不起来 / 崩了）⇒ 必须说「一行都匹配不上 ≠ 没有失败」并给原文末几行，**不许**只印一句空的「exit 1：」（旧写法正是这样）",
  !/^exit 1：$/.test(dNo.trim()) && /一行都匹配不上/.test(dNo) && /不是\*\*「没有失败」/.test(dNo) && /ENOENT/.test(dNo),
  "无匹配行 ⇒ " + dNo.slice(0, 104));
chk("★ N261 负向（守卫不许空转）：把**旧写法**（只印前 4 行、不说总数）喂进同一个判据必须判失败；绿门那一档不许被这次改动动到（仍是 `exit 0；…`）",
  !pred261("exit 1：  ✗ 断言 1 红了 ｜   ✗ 断言 2 红了 ｜   ✗ 断言 3 红了 ｜   ✗ 断言 4 红了") &&
  /^exit 0；/.test(gate261(0, ["✓ 全部通过（1 项）", "✓ lint 全部通过"])),
  "旧写法 pred=" + pred261("exit 1：  ✗ 断言 1 红了") + " · 绿门=" + gate261(0, ["✓ 全部通过（1 项）"]));

/* ---------------- 30. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
/* ---------------- 31. 本节已搬到 `test/test_loop_ledger_facts.js`（N99：那一类判据数的是"从盘上读到的事实"，与命令面分开） ---------------- */
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
H.done();
