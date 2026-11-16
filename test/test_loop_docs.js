/* =============================================================================
 * test_loop_docs.js — 方案文档的**可核主张**：红线表点名的东西是不是真的（§N68）
 *
 * 为什么值得单列一套：`docs/LoopEngineering方案.md` §二 那张红线表是**改环路代码前必读**的一页，
 *   它的抬头自己写着"表里的符号都是真的，且每条都点名守它的那条断言"——并交代了**上一版有三个
 *   不存在的标识符**（`gitDirty` / `loop_core.revertRound` / `loop_core.commitRound`）：
 *   "一张用来追责的红线表却指不到代码"。可是**没有任何机器门在守这句话** —— 改名/删断言之后，
 *   表会继续指着一个不复存在的东西，而读它的人（运维 agent / 人）会照着它做判断。
 *   （本仓同类主张都有机器守：`deploy.md` 的部署清单每行必须解析到真实文件、AGENTS.md 的数字必须等于实测。）
 *
 * 为什么新开文件：`test_loop_safety.js`（581/582）与 `test_constraints.js`（582/582）都贴死行数棘轮，
 *   塞不进去 —— 按 §N61 的办法：新文件（上限 800、零站点基线），判据归类为"文档契约"。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · 方案文档的可核主张（红线表 ↔ 真符号 / 真断言）");
const chk = H.chk, sec = H.sec;

const DOC_REDLINE = "docs/LoopEngineering红线.md";
const DOC_PLAN = "docs/LoopEngineering方案.md";
/* ⚠ 这份清单要**跟着套件面走**（N92 拆出 `test_loop_cleanup.js` 时就漏登记过一次：新套件里的守卫编号
 *   会"找不到"却没人知道是清单旧了）。判据 ② 的闭合面 = **十二个不读本文档的环路套件**（`test_loop_docs.js`
 *   自己不列 —— 它在读的就是本文档，列进来等于自证）。
 *   ★ N210：上面这句"要跟着套件面走"此前**只是注释、没有机器门** ⇒ 本节确实又漂了一次（方案 §九 写着"十套"
 *   而仓库里是 12 套，漏的正是 N103 的 `test_loop_round.js` 与 N113 的 `test_loop_manual_cli.js`）。
 *   现在下面那条 `chk` 把"清单 = 全部 `test_loop*.js` 减去本文档"钉死。
 *   ★ G5：`test_loop_agent_cmd.js`（外部 agent 开关）是第 13 套 ⇒ 加进来后清单 12 个（它同样**不读**本文档，
 *   按上面那条闭合判据必须列）。
 *   ★ 2026-10-08：`test_loop_cal_fresh.js`（产物新鲜度的交易日历口径）是第 15 套 ⇒ 清单补成 14 个。★ 2026-11-16：`test_loop_agent_run.js`（交接工具增强面）是第 16 套 ⇒ 清单 15 个。★ 2026-11-17：`test_loop_chainfill.js`（WS3 盘后抑制）是第 17 套 ⇒ 清单 16 个（N210 闭合判据）。 */
const SUITES = ["test_loop.js", "test_loop_safety.js", "test_loop_round.js", "test_loop_regressions.js", "test_loop_calendar.js", "test_loop_cal_fresh.js", "test_loop_report.js", "test_loop_ledger_view.js", "test_loop_cli.js", "test_loop_ledger_facts.js", "test_loop_manual_cli.js", "test_loop_cleanup.js", "test_loop_agent_cmd.js", "test_loop_ledger_daykey.js", "test_loop_agent_run.js", "test_loop_chainfill.js"];
{
  const ALL_LOOP = fs.readdirSync(P("test")).filter(f => /^test_loop.*\.js$/.test(f));
  const missLoop = ALL_LOOP.filter(f => f !== "test_loop_docs.js" && SUITES.indexOf(f) < 0);
  const extraLoop = SUITES.filter(f => ALL_LOOP.indexOf(f) < 0);
  chk("★ N210：核对面覆盖**全部**不读本文档的环路套件（清单漏登记过一次 ⇒ 那次新套件里的守卫编号成了「找不到」）",
    ALL_LOOP.length >= 10 && missLoop.length === 0 && extraLoop.length === 0 && SUITES.length === ALL_LOOP.length - 1,
    "套件面 " + ALL_LOOP.length + " 个 · 清单 " + SUITES.length + " 个" + (missLoop.length ? " · 漏：" + missLoop.join(",") : "") + (extraLoop.length ? " · 多：" + extraLoop.join(",") : ""));
}

/** **唯一实现**：从 §二 红线表抽出「守卫编号」与「实现符号」，逐个回套件 / 源码里核。
 *   纯函数（读盘与"文件在不在"都从参数注入）⇒ **负向用例可以喂合成的表**，不必改真文档。 */
function checkRedline(docText, read, exists) {  const a = docText.indexOf("## 二、");
  /* §二 之后可能是 §三（原文件）或 §六（拆出的红线文件）—— 找下一个 `## ` 标题即可。 */
  const nextSec = a >= 0 ? docText.indexOf("\n## ", a + 4) : -1;
  const body = (a < 0) ? "" : docText.slice(a, nextSec < 0 ? undefined : nextSec);
  const rows = body.split("\n").filter(l => /^\| R\d/.test(l));
  /* ⚠ 表格里 `\|\|` 是**转义的字面量竖线**（R2 那行写的是 `if (!gitUsable \|\| git.dirty)`）——
   *   裸 `split("|")` 会把它当成列分隔符 ⇒ 那一行数出 **6** 格。只按**未转义**的竖线切。 */
  const cells = rows.map(l => l.split(/(?<!\\)\|/).slice(1, -1).map(s => s.trim()));
  const refs = [...new Set(rows.join("\n").match(/§[NA]\d+(?:\.\d+)?/g) || [])];
  const suites = SUITES.map(s => read(P("test", s))).join("\n");
  const danglingRefs = refs.filter(r => !new RegExp("\\b" + r.slice(1).replace(/\./g, "\\.") + "\\b").test(suites));
  const syms = [];
  cells.forEach(c => { const impl = c[2] || ""; [...impl.matchAll(/(?:`)?((?:loop_[a-z]+|scripts\/loop\.js|close_chain)\.[A-Za-z_][A-Za-z0-9_]*)/g)].forEach(m => syms.push(m[1])); });
  const symbols = [...new Set(syms)].filter(s => !/\.js$/.test(s));
  const badSymbols = symbols.filter(sy => {
    const base = sy.split(".")[0], fn = sy.split(".")[1];
    const cand = base === "scripts/loop.js" ? [P("scripts", "loop.js")] : [P("src", "core", base + ".js"), P("src", "server", base + ".js")];
    const f = cand.find(p => exists(p));
    if (!f) return true;
    return !new RegExp("\\b" + fn + "\\b").test(read(f));
  });
  /* ★ N166：**判据列**此前是自由散文 —— 写「有守卫」也能过（行数棘轮只看条数、`§` 引用只查了整张表有没有空号）。
   *   本表的抬头自己写着"表里的符号都是真的，**且每条都点名守它的那条断言**"⇒ 把"点名"变成机器判据：
   *   每行的判据列至少要有一个**引号片段**（「…」或 `` `…` ``，≥6 字）在 11 套环路套件里能**逐字**找到
   *   （两侧都剥 `**`、把空白压成一个空格后再比）。实测 2026-09-29：18 行里 16 行本来就命中，
   *   R9/R11 两行是**转述**（写的是自己的话、不是那句断言）⇒ 把它们的引文换成套件里的原文。 */
  const norm = (s) => String(s).replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  const suitesNorm = norm(suites);
  const fragsOf = (crit) => {
    const out = [];
    (String(crit).match(/「[^」]+」/g) || []).forEach(s => out.push(s.slice(1, -1)));
    (String(crit).match(/`[^`]+`/g) || []).forEach(s => out.push(s.slice(1, -1)));
    return out.map(norm).filter(f => f.length >= 6);
  };
  const critHit = (crit) => fragsOf(crit).filter(f => suitesNorm.indexOf(f) >= 0);
  const weakCriteria = cells.filter(c => critHit(c[3] || "").length === 0).map(c => c[0]);
  return { rows: rows.length, cells: cells, refs: refs, danglingRefs: danglingRefs, symbols: symbols, badSymbols: badSymbols, weakCriteria: weakCriteria };
}
const read = (p) => fs.readFileSync(p, "utf8");
const redlineText = read(P(DOC_REDLINE));
const planText = read(P(DOC_PLAN));
const R = checkRedline(redlineText, read, fs.existsSync);

/* ---------------- 1. 表本身的结构：行数只许增、每行四格、判据列不许空 ---------------- */
sec("1. §二 红线表的结构（18 行是**棘轮下限**：删红线等于把约束悄悄放宽）");
chk("★ N68：红线表 ≥18 行、每行四格、且「判据」列不为空（空着的红线 = 没人守它）",
  R.rows >= 18 && R.cells.length === R.rows && R.cells.every(c => c.length === 4 && c[3].length > 0),
  "行数 " + R.rows + " / 每行格数 " + JSON.stringify([...new Set(R.cells.map(c => c.length))]) + " / 判据列为空的行 " + JSON.stringify(R.cells.filter(c => !c[3]).map(c => c[0])));

/* ---------------- 2. 点名的断言必须真的存在（五套环路套件里能找到那个 §N/§A 编号） ---------------- */
sec("2. 表里点名的守卫编号（§N…/§A…）必须在**六个不读本文档的环路套件**里找得到（改号/删断言后不许继续指着一个空号）");
chk("★ N68：红线表点名的每一个守卫编号都能在六套里找到，且至少点名 3 个（守卫不许空转）",
  R.danglingRefs.length === 0 && R.refs.length >= 3,
  "点名 " + R.refs.length + " 个：" + R.refs.join(" ") + (R.danglingRefs.length ? " / 找不到：" + R.danglingRefs.join(" ") : ""));

/* ---------------- 3. 点名的实现符号必须真的存在（文件在 + 里面真有这个符号） ---------------- */
sec("3. 「实现处（真符号）」列的每个 `模块.符号` 都要能解析到真代码（上一版有 3 个不存在的标识符）");
chk("★ N68：全部实现符号都能解析（文件存在且符号在源码里），且至少 8 个（守卫不许空转）",
  R.badSymbols.length === 0 && R.symbols.length >= 8,
  "符号 " + R.symbols.length + " 个：" + R.symbols.join(" ") + (R.badSymbols.length ? " / 对不上：" + R.badSymbols.join(" ") : ""));

/* ---------------- 4. 检查器自己不许空转（喂合成的表：坏的必须被抓、好的必须干净） ---------------- */
sec("4. 检查器自测：合成一条**带空号 + 带假符号**的表必须被抓；合成一条好表必须干净");
const fake = (rowsText) => "## 二、x\n" + rowsText + "\n## 三、y";
const BAD = fake("| R1 | 坏引用 | `loop_git.commit` | 见 `§N999` 那条 |\n| R2 | 假符号 | `loop_git.noSuchFn` | 见 `§N15` 那条 |");
const GOOD = fake("| R1 | 好引用 | `loop_git.commit` | 见 `§N15` 那条 |\n| R2 | 好引用2 | `loop_verify.ladder` | 见 `§N56` 那条 |");
const b = checkRedline(BAD, read, fs.existsSync), g = checkRedline(GOOD, read, fs.existsSync);
chk("★ N68 自测：`§N999` 必须进 dangling、`loop_git.noSuchFn` 必须进 badSymbols；而只含真引用/真符号的合成表必须**两个都为空**",
  b.danglingRefs.length === 1 && b.danglingRefs[0] === "§N999" && b.badSymbols.length === 1 && /noSuchFn/.test(b.badSymbols[0]) &&
  g.danglingRefs.length === 0 && g.badSymbols.length === 0 && g.rows === 2,
  "坏表：" + JSON.stringify({ d: b.danglingRefs, s: b.badSymbols }) + " / 好表：" + JSON.stringify({ d: g.danglingRefs, s: g.badSymbols }));

/* ---------------- 4b. ★N166：判据列必须**点名**真断言（引文能在套件里逐字找到） ----------------
 * ⚠ 放在 §4 之后：自测要借 `fake()` 造合成表（`const` 在定义前用会 TDZ 报错 —— 第一版就踩了）。 */
sec("4b. 「判据」列的引文片段（「…」/`…`，≥6 字）必须在 11 套环路套件里**逐字**找得到（把「点名」变成机器判据）");
chk("★ N166：红线表**每一行**的判据列都至少有**一个**逐字命中套件的引文片段，且检查面 ≥18 行（守卫不许空转）",
  R.rows >= 18 && R.weakCriteria.length === 0,
  "行数 " + R.rows + (R.weakCriteria.length ? " / **没点名真断言**的行：" + R.weakCriteria.join("、") : " / 每行都点名了"));
chk("★ N166 自测（守卫不许空转）：判据写成「有守卫」这种**转述**必须被抓；逐字引用真断言文本必须干净",
  (() => {
    const WEAK = fake("| R1 | 坏 | `loop_git.commit` | 「有守卫」 |\n| R2 | 坏2 | `loop_git.commit` | 「见测试」 |");
    const STRONG = fake("| R1 | 好 | `loop_git.commit` | 「清理未跟踪文件必须带 -e data/dist/backups 且**绝不用 -x**」 |");
    return checkRedline(WEAK, read, fs.existsSync).weakCriteria.length === 2 && checkRedline(STRONG, read, fs.existsSync).weakCriteria.length === 0;
  })(),
  "（合成「有守卫」⇒ 记 2 行；合成逐字引文 ⇒ 0 行）");

/* ---------------- 5. `--status --json` 的键：文档那份契约必须与**实际输出**完全一致（N82） ---------------- */
sec("5. §七 的「机器面契约」块必须与 `--status --json` 的**真实键**逐个一致（N63/N71/N72/N74/N77/N79 加了一堆键，此前没有任何门核过）");
/** 唯一实现：从文档里取契约块（以「机器面契约」为锚，花括号里就是键清单），与真实输出比集合。 */
function docJsonKeys(docText) {
  const at = docText.indexOf("机器面契约");
  if (at < 0) return null;
  /* ★ N237：**窗口不许写死 1200** —— 实测（2026-09-30）：N237 往锚点与契约块之间加了一段说明、又给清单加了
   *   `waitsClockStuck` 一个键 ⇒ 块尾落在锚点后 **1215** 字符，旧实现一刀切在 1200 ⇒ 正则配不到**完整**的
   *   `{…}` ⇒ 返回 **0 个键**，判据红在一句「文档缺 40 个键」上（**真因是窗口截断**，不是文档缺键）。
   *   改成"读到第一个**完整**的 `{…}` 为止"（上界 4000 只为兜底）—— 判据本身（键集完全一致 + 两侧 ≥20）
   *   一个字没改；补了一条把它推远也必须读到的负向自测（见下一条）。 */
  const seg = docText.slice(at, at + 4000);
  const m = seg.match(/\{([^{}]*)\}/);
  if (!m) return null;
  return m[1].split(",").map(s => s.trim()).filter(s => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
}
const docKeys = docJsonKeys(planText) || [];
const tmpDir82 = fs.mkdtempSync(path.join(os.tmpdir(), "loopdocs82-"));
let liveKeys = [];
try {
  const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--json", "--dir=" + tmpDir82], { encoding: "utf8" });
  liveKeys = Object.keys(JSON.parse(r.stdout));
} catch (e) { liveKeys = []; }
try { fs.rmSync(tmpDir82, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
const missing82 = liveKeys.filter(k => docKeys.indexOf(k) < 0), extra82 = docKeys.filter(k => liveKeys.indexOf(k) < 0);
chk("★ N82：文档契约块里的键与 `--status --json` 的实际键**集合完全一致**（少写 ⇒ 照它读的人静默读不到新字段；多写 ⇒ 承诺了一个不存在的键）；且两侧都 ≥20 个（守卫不许空转）",
  docKeys.length >= 20 && liveKeys.length >= 20 && missing82.length === 0 && extra82.length === 0,
  "文档 " + docKeys.length + " 个 / 实际 " + liveKeys.length + " 个" + (missing82.length ? " / 文档缺：" + missing82.join(",") : "") + (extra82.length ? " / 文档多：" + extra82.join(",") : ""));
chk("★ N82 自测：解析器不许空转（合成一份**缺键**的文档必须被抓出来）",
  (() => { const fake = "机器面契约\n{ledger, rounds, note}"; const k = docJsonKeys(fake); return JSON.stringify(k) === JSON.stringify(["ledger", "rounds", "note"]) && ["quarantined"].some(x => k.indexOf(x) < 0); })(),
  "（解析器确实读出了合成那份的三个键 ⇒ 上面那条不是恒真）");
chk("★ N237 自测（窗口截断那个坑）：锚点与契约块之间塞 **1500** 字符说明后仍必须读到键（旧实现写死 1200 ⇒ 返回空、判据红成「文档缺 40 个键」这种**指错方向**的话）",
  (() => {
    const k = docJsonKeys("机器面契约" + "说明".repeat(750) + "\n{ledger, rounds, waitsClockStuck, note}");
    return JSON.stringify(k) === JSON.stringify(["ledger", "rounds", "waitsClockStuck", "note"]);
  })(),
  "塞 1500 字符后读出 = " + JSON.stringify((docJsonKeys("机器面契约" + "说明".repeat(750) + "\n{ledger, rounds, waitsClockStuck, note}") || []).length) + " 个键");

/* ---------------- 6. 一轮记录的字段：契约块不许漏（真跑一轮的记录里出现的字段必须都写进文档） ---------------- */
sec("6. §七 的「一轮记录的字段 = 契约」块必须覆盖真跑一轮的**全部字段**（加字段不更新文档 = 违例）");
/** 唯一实现：从文档里取"一轮记录的字段"契约块；带 `?` 的字段是按情形可选的。 */
function docRoundKeys(docText) {
  const at = docText.indexOf("一轮记录的字段");
  if (at < 0) return null;
  const m = docText.slice(at, at + 1200).match(/\{([^{}]*)\}/);
  if (!m) return null;
  return m[1].split(",").map(s => s.trim().replace(/\?$/, "")).filter(s => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
}
const docRk = docRoundKeys(planText) || [];
const d83 = fs.mkdtempSync(path.join(os.tmpdir(), "loopdocs83-"));
let liveRk = [];
try {
  require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--focus=data", "--skip=data.chain-step", "--quiet", "--dir=" + d83], { encoding: "utf8" });
  const led = JSON.parse(fs.readFileSync(path.join(d83, "loop_log.json"), "utf8"));
  liveRk = Object.keys((led.rounds || [])[0] || {});
} catch (e) { liveRk = []; }
try { fs.rmSync(d83, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
const undocumented83 = liveRk.filter(k => docRk.indexOf(k) < 0);
chk("★ N83：真跑一轮的记录里**每一个字段**都写在契约块里（契约 ≥25 个、记录 ≥25 个 ⇒ 守卫不许空转）——「加了字段没人更新文档」正是这一块要防的",
  docRk.length >= 25 && liveRk.length >= 25 && undocumented83.length === 0,
  "契约 " + docRk.length + " 个 / 真跑记录 " + liveRk.length + " 个" + (undocumented83.length ? " / **没写进文档**：" + undocumented83.join(",") : "（无遗漏）"));
chk("★ N83：契约里**不带 `?`** 的字段必须都在真跑记录里（带 `?` 的按情形可选，如只在回滚轮次出现的 `botched`）；反过来 `botched` 在这轮**不许**出现（没回滚就不该有它）",
  (() => {
    const at = planText.indexOf("一轮记录的字段");
    const seg = planText.slice(at, at + 1200);
    const m = seg.match(/\{([^{}]*)\}/);
    const mustHave = m[1].split(",").map(s => s.trim()).filter(s => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
    return mustHave.every(k => liveRk.indexOf(k) >= 0) && liveRk.indexOf("botched") < 0 && /botched\?/.test(seg);
  })(),
  "必在字段 " + docRk.filter(k => k !== "botched").length + " 个（契约 31 含 1 个可选）全部命中 / 本轮有 botched=" + (liveRk.indexOf("botched") >= 0));

/* ---------------- 7. 嵌套形状也是一份契约：`obs` / `issueDetail[]`（N139） ----------------
 * 为什么：§七 那两块**嵌套**形状是 N96/N107 才写进文档的（读 `--json` 的 agent 就照它读数），
 *   而**没有任何门核过它** —— 已有的三条只盯**顶层**：§5 盯 `--status --json` 的顶层键（N82）、
 *   §6 盯一轮记录的顶层字段（N83）、§N138 盯 `ledger`。加字段/改名之后文档会静默变旧，
 *   而照着它读的人会去读一个不存在的键 —— 与 N82/N83 同一条纪律，只是下一层。
 *   ⚠ 加这一节时**当场抓到一处不完整**：`thresholds` 在文档里只是个光名字（实测它有三个键）。 */
sec("7. §七 的**嵌套形状**（`obs` / `issueDetail[]`）必须与真跑输出的**逐层键集**一致（此前只核顶层）");
/** 唯一实现：从 `anchor` 起取**配平**的花括号块（嵌套层数不限；那段散文里不许有别的花括号）。 */
function balancedBlock(text, anchor) {
  const at = text.indexOf(anchor);
  if (at < 0) return null;
  const s = text.indexOf("{", at);
  if (s < 0) return null;
  let d = 0;
  for (let i = s; i < text.length; i++) {
    if (text[i] === "{") d++;
    else if (text[i] === "}") { d--; if (!d) return text.slice(s, i + 1); }
  }
  return null;
}
/** 唯一实现：把 `{a, b{c, d}, e[{f}], g|null}` 解析成 spec 树。
 *   `kind:"leaf"` = 文档没展开（只核它在不在，不核形状）/ `"obj"` = 比键集 / `"arr"` = 比**元素 0** 的键集。 */
function parseShape(block) {
  const inner = String(block || "").replace(/^\{/, "").replace(/\}$/, "");
  const parts = []; let depth = 0, cur = "";
  for (const ch of inner) {
    if (ch === "{" || ch === "[") depth++;
    if (ch === "}" || ch === "]") depth--;
    if (ch === "," && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  parts.push(cur);
  const spec = {};
  parts.map(s => s.trim()).filter(Boolean).forEach(p => {
    const m = p.match(/^([A-Za-z_][A-Za-z0-9_]*)/);
    if (!m) return;
    const key = m[1], rest = p.slice(key.length).trim(), objAt = rest.indexOf("{");
    if (objAt < 0) { spec[key] = { kind: "leaf" }; return; }
    /* ⚠ `[...]` 判据必须看**紧跟在名字后面的那一个字符**：`flow{daysWithGaps[{…}]}` 里也有 `[`，
     *   早期写成 `rest.indexOf("[") >= 0` 会把 `flow`/`products` 误判成数组（本轮自测当场抓到）。 */
    const sub = parseShape(rest.slice(objAt));
    spec[key] = rest[0] === "[" ? { kind: "arr", spec: sub } : { kind: "obj", spec: sub };
  });
  return spec;
}
/** 唯一实现：spec × 真值 ⇒ **少键 / 多键 / 形状不对**（逐层、两面都查）。可空键（文档写 `|null`）允许 null。 */
function cmpShape(spec, live, at, acc) {
  const p = at || "obs", out = acc || { missing: [], extra: [], wrong: [] };
  if (live == null) { out.wrong.push(p + " = null"); return out; }
  if (typeof live !== "object" || Array.isArray(live)) { out.wrong.push(p + " 不是对象"); return out; }
  Object.keys(spec).forEach(k => {
    const s = spec[k];
    if (!(k in live)) { out.missing.push(p + "." + k); return; }
    const v = live[k];
    if (s.kind === "obj") { if (v != null) cmpShape(s.spec, v, p + "." + k, out); }
    else if (s.kind === "arr") {
      if (!Array.isArray(v)) { out.wrong.push(p + "." + k + " 不是数组"); return; }
      if (v.length) cmpShape(s.spec, v[0], p + "." + k + "[]", out);
    }
  });
  Object.keys(live).forEach(k => { if (!(k in spec)) out.extra.push(p + "." + k); });
  return out;
}
const clean139 = (o) => o.missing.length === 0 && o.extra.length === 0 && o.wrong.length === 0;
const brief139 = (o) => (o.missing.length ? " 少：" + o.missing.join(",") : "") + (o.extra.length ? " 多：" + o.extra.join(",") : "") + (o.wrong.length ? " 形状：" + o.wrong.join(",") : "");
const obsSpec139 = parseShape(balancedBlock(planText, "嵌套的 `obs` = 诊断的输入"));
const idsSpec139 = parseShape(balancedBlock(planText, "嵌套的 `issueDetail[]`"));
const tmp139 = fs.mkdtempSync(path.join(os.tmpdir(), "loopdocs139-"));
let rec139 = null;
try {
  const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--json", "--focus=data", "--skip=data.chain-step", "--dir=" + tmp139], { encoding: "utf8", timeout: 200000 });
  rec139 = (JSON.parse(String(r.stdout || "").trim()).rounds || [])[0] || null;
} catch (e) { rec139 = null; }
try { fs.rmSync(tmp139, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
const obsLive139 = rec139 && rec139.obs ? cmpShape(obsSpec139, rec139.obs) : null;
const idsLive139 = rec139 && (rec139.issueDetail || []).map((x, i) => cmpShape(idsSpec139, x, "issueDetail[" + i + "]", { missing: [], extra: [], wrong: [] }));
chk("★ N139：文档里 `obs` 的形状与**真跑一轮**的 `obs` **逐层两面相等**（对象层比键集、`[...]` 比元素 0）—— 文档解析出 ≥8 个顶层键（守卫不许空转）",
  !!obsLive139 && Object.keys(obsSpec139).length >= 8 && Object.keys(obsSpec139).indexOf("thresholds") >= 0 && clean139(obsLive139),
  "文档顶层 " + Object.keys(obsSpec139).length + " 个 / 实测：" + (obsLive139 ? (clean139(obsLive139) ? "逐层一致" : brief139(obsLive139)) : "（没跑成）"));
chk("★ N139：`issueDetail[]` 的**每一条**都逐层两面相等（不是只看第一条）——至少 1 条（守卫不许空转）",
  !!idsLive139 && idsLive139.length >= 1 && idsLive139.every(clean139),
  "实测 " + (idsLive139 || []).length + " 条" + ((idsLive139 || []).map(brief139).join("") || "（没有条目）"));
const obsReal139 = (() => {
  /* ⚠ 拿**投射后**的 obs（`loop_obs_facts.obsFacts` 是唯一实现）——不是 `observe()` 的原始输出：
   *   文档写的是**进记录的那一份**，原始观测另有一堆字段（`dir`/`now`/`flowLatest`/`marketLatest.mtime`…），
   *   拿原始输出去比会得到一屏假"多键"（本轮第一版就是这么错的，当场被这套自测抓住）。 */
  try {
    const ob = require(P("src", "core", "loop_observe.js")), of = require(P("src", "core", "loop_obs_facts.js"));
    const steps = require(P("src", "server", "close_chain.js")).STEPS;
    return of.obsFacts(ob.observe({ dir: require(P("data_root.js")).DATA, steps: steps }, {}), steps);
  } catch (e) { return null; }
})();
const cmpReal139 = obsReal139 ? cmpShape(obsSpec139, obsReal139) : null;
chk("★ N139：**真数据根**（`data/` 在不在都跑）再核一次 —— 文档形状与**投射后**的 obs 逐层两面相等；这一条覆盖临时根上取不到的深层（`flow.daysWithGaps[]` 的元素、`latest`）",
  !!cmpReal139 && clean139(cmpReal139),
  "真根：daysWithGaps " + ((obsReal139 && obsReal139.flow && obsReal139.flow.daysWithGaps) || []).length + " 条 / latest " + (obsReal139 && obsReal139.latest ? "有" : "null") + (cmpReal139 ? (clean139(cmpReal139) ? " / 逐层一致" : brief139(cmpReal139)) : "（取不到 obs）"));
const base139 = { at: 1, recentDays: 7,
  history: { dates: [], first: null, last: null, scanned: 0, coverage: { days: 0, trading: 0, covered: 0, nonTrade: 0, beyond: 0, missing: 0 } },
  flow: { dates: [], scanned: 0, maxRows: 0, gaps: 0, errors: 0, daysWithGaps: [], gapDates: [], errorDates: [] },
  latest: null, products: { steps: 13, items: [{ key: "a", label: "b", ageDays: 1, tradingAgeDays: 1, freshHoliday: false, lagDays: 0, newest: "x", oldestKey: "a.js", live: false }], missing: [], notFile: [], stale: [], lagging: [], newestKey: "a", laggingPending: [], live: [] },
  live: { marketLatest: { ageSec: 1, size: 2, notFile: false }, snapshotFail: { count: 0 } }, health: null,
  server: { started: true, at: "2026-09-29T06:41:38.000Z", pid: 1, port: 8008, alive: true, codeFiles: 200, newer: 0, newestMs: 1, newest: "src/server/close_chain.js", newerList: [], dirsUnreadable: 0, filesUnreadable: 0, stale: false },   /* ★ N199/N201/N233/N242/N257 */
  thresholds: { staleWarnDays: 3, staleErrDays: 5, lagWarnDays: 2 } };
const clone139 = (o) => JSON.parse(JSON.stringify(o));
const drop139 = clone139(base139); delete drop139.flow.maxRows;
const extra139 = clone139(base139); extra139.products.whatever = 1;
const deep139 = clone139(base139);
deep139.flow.daysWithGaps = [{ date: "d", rows: 1, missing: 0, carried: 0, nonTrade: false, calSrc: "x", oops: 1 }];
chk("★ N139 自测（守卫不许空转）：合成一份**完全合形状**的 obs 必须干净，而「少一个键 / 多一个键 / **深层数组元素里多一个键**」三种都必须分别被报出来",
  clean139(cmpShape(obsSpec139, base139)) && cmpShape(obsSpec139, drop139).missing.length === 1 && cmpShape(obsSpec139, extra139).extra.length === 1 &&
  cmpShape(obsSpec139, deep139).extra.length === 1 && /daysWithGaps\[\]\.oops/.test(cmpShape(obsSpec139, deep139).extra[0]),
  "合成基准：" + brief139(cmpShape(obsSpec139, base139)) + " / 少键：" + JSON.stringify(cmpShape(obsSpec139, drop139).missing) + " / 多键：" + JSON.stringify(cmpShape(obsSpec139, extra139).extra) + " / 深层多键：" + JSON.stringify(cmpShape(obsSpec139, deep139).extra));

/* ---------------- 8. `--once --json` 顶层 = 「退出码的解释」：文档那份清单也必须有门（N220） ----------------
 * 为什么加：§5 只盯 `--status --json`（N82），而**这一块**（文档里那句「一轮运行的 `--json` 顶层 = 退出码的解释」）
 *   此前**没有任何门** —— 实测全仓 `grep hardDataFail test/` **0 处**：那四个计数只活在这段文档与 `scripts/loop.js`
 *   那行 `console.log` 里，改键名 / 加键都能**静默漂移**（文档自己写着"改这一块要同时改 §4 的 N97 三连"，
 *   可 N97 只核 `ledgerNotWritten` 一个键）。N220 顺手把 `exitCode` 加进这一块：人看面 N219 已经印了那个码，
 *   机器面此前还得让消费者按散文自己重算一遍（= 第三份实现）。 */
sec("8. §七 的「一轮运行的 `--json` 顶层 = 退出码的解释」块必须与**实际键集**逐个一致（N220 —— §5 只核了 `--status --json`）");
/** 唯一实现：从文档里取那一块（以「退出码的解释」为锚，花括号里就是键清单），与真实输出比集合。 */
function docEnvelopeKeys(docText) {
  const at = docText.indexOf("退出码的解释");
  if (at < 0) return null;
  const m = docText.slice(at, at + 1500).match(/\{([^{}]*)\}/);
  if (!m) return null;
  return m[1].split(",").map(s => s.trim()).filter(s => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
}
const docEnv220 = docEnvelopeKeys(planText) || [];
const tmpDir220 = fs.mkdtempSync(path.join(os.tmpdir(), "loopdocs220-"));
let liveEnv220 = [];
try {
  const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--json", "--dir=" + tmpDir220], { encoding: "utf8" });
  liveEnv220 = Object.keys(JSON.parse(r.stdout));
} catch (e) { liveEnv220 = []; }
try { fs.rmSync(tmpDir220, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
const miss220 = liveEnv220.filter(k => docEnv220.indexOf(k) < 0), extra220 = docEnv220.filter(k => liveEnv220.indexOf(k) < 0);
chk("★ N220：文档那一块的键与实际 `--once --json` 顶层键**集合完全一致**（少写 ⇒ 照它读的人静默读不到新字段；多写 ⇒ 承诺一个不存在的键），两侧都 ≥8 个（守卫不许空转）",
  docEnv220.length >= 8 && liveEnv220.length >= 8 && miss220.length === 0 && extra220.length === 0,
  "文档 " + docEnv220.length + " 个 / 实际 " + liveEnv220.length + " 个" + (miss220.length ? " / **文档缺**：" + miss220.join(",") : "") + (extra220.length ? " / **文档多**：" + extra220.join(",") : ""));
chk("★ N220 自测（守卫不许空转）：解析器读**合成**那份缺 `exitCode` 的文档必须判出缺键；且 `exitCode` 真的在**实际**载荷里（否则上面那条只是「两边都少」）",
  (() => {
    const k = docEnvelopeKeys("退出码的解释\n{rounds, blocked, unsafe}");
    return !!k && JSON.stringify(k) === JSON.stringify(["rounds", "blocked", "unsafe"]) && k.indexOf("exitCode") < 0 && liveEnv220.indexOf("exitCode") >= 0;
  })(),
  "合成文档解析出 " + JSON.stringify(docEnvelopeKeys("退出码的解释\n{rounds, blocked, unsafe}")) + " / 实际载荷含 exitCode=" + (liveEnv220.indexOf("exitCode") >= 0));

/* ---------------- 9. `--dry` 的退出码：**五个面**（N187） ---------------- */
sec("9. `--dry` 退出码的说法：五个面都必须写全**两类**可判定情形（N187）");
/* 来历（2026-09-29）：那句话写在五处 —— CLI `--help` / 方案 §五 / 方案 §九 N46 叙事 / `AGENTS.md` / **`docs/deploy.md` 的 systemd unit 注释**。
 *   N185 改了其中三处，**漏了两处最要紧的**：`--help`（运维看的第一眼）与 `docs/deploy.md`（照它配 timer 的那一页），
 *   两处都还写着「计划非空（还能自动修）时仍退 0」。
 *   判据（**句级**，不是"文件里有没有"）：这段话说两类时，两类必须落在**同一句**里（相距 ≤300 字符）——
 *   `计划为空 … --agent-cmd` 或反过来。这样"文件别处提过 `--agent-cmd`"**不会**把守卫喂绿。 */
const help187 = (() => { try { return String(require("child_process").execFileSync(process.execPath, [P("scripts", "loop.js"), "--help"], { encoding: "utf8", timeout: 60000 })); } catch (e) { return ""; } })();
/* ⚠ 四个面（**不是**五个）：`--help` 的**输出**就是"CLI 帮助文本"那一面；再把 `scripts/loop.js` 源码当第五面是**空转** ——
 *   N185 的**代码注释**里就写着两类，源码面因此永远为真（负向对照实测：把帮助文本改回旧口径，源码面照样绿）。 */
const faces187 = [["`--help`", help187], ["AGENTS.md", read(P("AGENTS.md"))], ["方案", planText], ["deploy.md", read(P("docs", "deploy.md"))]];
const both187 = (t) => /(计划为空|plan 为空)[\s\S]{0,300}?--agent-cmd|--agent-cmd[\s\S]{0,300}?(计划为空|plan 为空)/.test(t);
const talks187 = faces187.filter(x => /--dry|loop:dry/.test(x[1]) && /退出/.test(x[1]));
const bad187 = talks187.filter(x => !both187(x[1]));
chk("★ N187：凡把 `--dry` 与「退出」写在一起的面（实测 " + talks187.length + " 个），都必须**在同一句里**说全两类（① 计划为空 + 有 blocker；② 计划非空但全是未配 `--agent-cmd` 的 `agent.*`）—— 免得再出现「写五处、改三处」",
  talks187.length >= 4 && bad187.length === 0,
  bad187.length ? "缺第二类：" + bad187.map(x => x[0]).join("、") : talks187.map(x => x[0]).join("、") + " 四个面都写全了");
chk("★ N187 自测（守卫不许空转）：旧口径（只有「计划为空 + 有 blocker」）必须被判出来；而「文件**别处**（>300 字符）提过 `--agent-cmd`」不许把守卫喂绿",
  !both187("  --dry   只诊断（⚠ 退出码按同一份判断：`plan 为空 + 有 blocker` 也退出 4）") &&
  !both187("--dry 只诊断（退出码同判：plan 为空 + 有 blocker 退 4）" + "。".repeat(400) + "另见 --agent-cmd 的说明") &&
  both187("--dry 只诊断（两类都退 4：① plan 为空 + 有 blocker；② 计划非空但全是未配 --agent-cmd 的 agent.*）"));

/* ---------------- 10. ★ N226：环路自己的注释里**不许复述 `npm run check` 的条数** ----------------
 * 为什么：`loop_verify.js` 自己就写着「条数见 `package.json` 的 `scripts.check` —— 这里**不写死数字**：
 *   它已经漂过三次（15 → 17 → 18），每次都是"加了套件没人回来改"」。可 `loop_brief.js` 与 `loop_core.js`
 *   的注释里各写了一份「31 条命令、实测 ≈354s」—— 下一轮加/减一个门内命令，两处立刻变假话，而**没有任何门**
 *   会发现（N216 命令存在性 / N220 键集 / N221 标志面 都是"抄了会漂的东西却没有门"同一族）。
 *   ⇒ 判据：`src/core/loop_*.js` 里 `\d+\s*条命令` **0 处**（要写就写"见 scripts.check"）。 */
sec("10. ★ N226 · 环路源码注释不许复述 `npm run check` 的条数（会漂的数只有一处真相源）");
const countTalk226 = (txt) => (String(txt).match(/\d+\s*条命令/g) || []);
const loopSrcs226 = fs.readdirSync(P("src", "core")).filter(f => /^loop_.*\.js$/.test(f));
const talk226 = loopSrcs226.map(f => ({ f: f, hits: countTalk226(fs.readFileSync(P("src", "core", f), "utf8")) })).filter(x => x.hits.length);
chk("★ N226：`src/core/loop_*.js`（扫到 " + loopSrcs226.length + " 个）里**没有一处**复述 `npm run check` 的条数（要写就写「见 `package.json` 的 `scripts.check`」）",
  loopSrcs226.length >= 15 && talk226.length === 0,
  talk226.length ? "还在写：" + talk226.map(x => x.f + "×" + x.hits.length + "（" + x.hits.join("/") + "）").join("、") : loopSrcs226.length + " 个文件 · 0 处");
chk("★ N226 负向（守卫不许空转）：把改前那两句（`31 条命令、实测 ≈354s` / `31 条命令 / 实测 ≈354s`）喂进同一判据必须各命中 1 处，而「见 scripts.check」那种写法 0 处",
  countTalk226("而全门 `npm run check`（31 条命令、实测 ≈354s）只在真做代码动作时由 L3 跑。").length === 1 &&
  countTalk226("那条现在 **31 条命令 / 实测 ≈354s**（≈6 分钟）").length === 1 &&
  countTalk226("条数见 `package.json` 的 `scripts.check`").length === 0,
  "合成 " + JSON.stringify(countTalk226("31 条命令、实测 ≈354s")) + " / " + JSON.stringify(countTalk226("31 条命令 / 实测 ≈354s")));

/* ★ N201：§三 的诊断规则表**逐行**都要与 `loop_diag.RULES` 对得上 —— 只改计数不改表，读表的人就会漏看一条
 *   （实测 N199 加 `server.stale` 时正是这样：claim 的数字对上了、表里却没那一行）。`loop.repeat` 是运行时合成的，不进表。 */
{
  const ids201 = [...fs.readFileSync(P(DOC_PLAN), "utf8").matchAll(/^\|\s*\d+[a-z]?\s*\|\s*`([a-z][\w.:-]+)`\s*\|/gm)].map(m => m[1]);
  const rules201 = require(P("src", "core", "loop_diag.js")).RULES.map(r => r.id);
  chk("★ N201：方案 §三 规则表与 `RULES` **互为子集**（表里每行都是真规则、每条真规则都在表里）",
    ids201.length === rules201.length && rules201.every(id => ids201.indexOf(id) >= 0),
    "表 " + ids201.length + " 行 / RULES " + rules201.length + " 条；缺：" + rules201.filter(id => ids201.indexOf(id) < 0).join("、") +
    "；多余：" + ids201.filter(id => rules201.indexOf(id) < 0).join("、"));
}

/* ★ N211：「lint 探针」不许被说成「全门」。`repo.clean` 的 `ctx.gates` 只跑 `scripts/lint.js --quiet`
 *   （R1 的便宜探针，见 `loop_core.js` 顶部），而**全门** `npm run check`（31 条命令 / 实测 ≈354s）
 *   只在真做代码动作时由 L3 跑。旧文案「门禁探针全绿」会让读它的人（运维 agent / 人）以为整门都绿 ——
 *   而这条读数**每轮 dry 都会印出来**（也是证据包里外部 agent 的输入）。三处必须一致点名 lint。 */
const cleanWording = (diag, brief, row) => {
  const r = String(row).replace(/\*\*/g, "");               /* 表里点名词常带 markdown 加粗 ⇒ 先剥掉再判 */
  return /title:\s*\(\)\s*=>\s*"lint 探针全绿、工作区干净"/.test(diag) &&
    /- lint 探针：/.test(brief) && /不是全门/.test(brief) &&
    !/门禁探针全绿/.test(diag) && !/- 门禁探针：/.test(brief) &&
    /repo\.clean/.test(r) && /lint 探针/.test(r) && /不是全门/.test(r);
};
{
  /* ★ N236：规则表已搬进 `loop_diag_rules.js`（`loop_diag.js` 只剩装配面）⇒ 判据的**靶子**改成"两份都读"，
   *   这样以后再拆一次也不会假红（断言本身一字未放宽：仍要求那两条字面写法）。 */
  const diag211 = ["loop_diag.js", "loop_diag_rules.js"].map(f => fs.readFileSync(P("src", "core", f), "utf8")).join("\n");
  const brief211 = fs.readFileSync(P("src", "core", "loop_brief.js"), "utf8");
  const row211 = (planText.match(/^\|\s*15\s*\|[^\n]*$/m) || [""])[0];
  chk("★ N211：`repo.clean` 的读数三处都点名「lint 探针」并写明**不是全门**（diag 标题 / 证据包 / 方案 §三 表第 15 行）",
    cleanWording(diag211, brief211, row211),
    "diag 点名=" + /title:\s*\(\)\s*=>\s*"lint 探针/.test(diag211) + " · brief 点名=" + /- lint 探针：/.test(brief211) +
    " · 表行=" + (row211.trim().slice(0, 56) || "缺"));
  chk("★ N211 负向（守卫不许空转）：把**旧写法**（「门禁探针全绿」）喂给同一个判据必须报错",
    cleanWording('title: () => "门禁探针全绿、工作区干净"', "- 门禁探针：全绿", "| 15 | `repo.clean` | gate | info | 门禁探针全绿且工作区干净 | 无 |") === false);
}

/* =========================================================================
 * 11. ★ N260 · 套件的**最后一句必须是 `H.done()`**（`done()` 里是 `process.exit`）
 *   本轮实测踩过：N260 那三条新守卫被写在 `H.done()` **后面** ⇒ 一条都没跑，
 *   而输出照样是「✓ 全部通过（58 项）」+ 退出码 0 —— 与"真跑了且全过"**逐字相同**。
 *   判据只认"真跑过"：最后一个 `H.done()` 之后不许再出现 `chk(` / `sec(`。
 * ======================================================================= */
const scanDone = (src) => {
  const m = [...String(src).matchAll(/^[ \t]*H\.done\(\);$/gm)];
  if (!m.length) return { ok: false, why: "没有 H.done()" };
  const tail = String(src).slice(m[m.length - 1].index);
  const after = (tail.match(/\b(?:chk|sec)\(/g) || []).length;
  return { ok: after === 0, why: after + " 处断言/分节在 H.done() 之后" };
};
{
  const names = SUITES.concat(["test_loop_docs.js"]);
  const pairs = names.map(n => [n, fs.readFileSync(P("test", n), "utf8")]);
  const dead = pairs.filter(x => !scanDone(x[1]).ok);
  chk("★ N260：**12 套**环路套件一个都不许把断言写在 `H.done()` 之后（那些断言是**死代码**，而输出与「全过」逐字相同）；每套都必须真带 `H.done()`（防「扫了个空文件也算过」）",
    names.length >= 12 && dead.length === 0,
    "套件 " + pairs.length + " 个 · 有问题：" + (dead.length ? dead.map(x => x[0] + "（" + scanDone(x[1]).why + "）").join(" ") : "0 个"));
  chk("★ N260 负向（守卫不许空转）：把 `H.done();` 挪到断言**之前**（正是本轮真实踩到的形态）⇒ 同一个扫描器必须判失败；挪回最后一句 ⇒ 判通过；整份没有 `done()` ⇒ 也是失败",
    scanDone("H.done();\nchk(1);").ok === false && scanDone("sec(1);\nchk(1);\nH.done();").ok === true && scanDone("chk(1);").ok === false,
    "done 在前=" + scanDone("H.done();\nchk(1);").why + " · done 在最后=" + scanDone("sec(1);\nchk(1);\nH.done();").ok + " · 没有 done=" + scanDone("chk(1);").why);
}

/* =========================================================================
 * 12. ★ N276 · 「**语义变过**的字段」清单：读老记录的下游靠它（否则拿旧口径的值当新口径比 ⇒ 得出错的结论）
 *   三件事必须同时成立：① 清单非空（守卫不许空转）；② 每一行点名的**字段**都能在**真跑输出**里解析到
 *   （`rounds[].converged` / `verify.checks[].detail` 走台账记录夹具；`failedRounds[].checks` 走 `--status --json`）；
 *   ③ 每一行点名的 `★ N…` 记账在环路套件里**真的存在**（与 §2 同一条纪律：不许指着一个不存在的编号）。
 *   ★ N278：这张清单**也**管「某一轮之后**才出现**」的字段（实测台账 19/19 轮的 `obs.latest` 没有 `carriedCrossDay`/
 *   `carriedFrom`/`src` ⇒ 那 19 轮**分不出**「同日继承」还是「跨日搬移」）。于是顺手修掉一个守卫弱点：
 *   `obs.*` 那几行此前只能拿**手写夹具**"解析到" —— 加一行 obs 就得再手写一个 obs 块，等于"自己写的夹具认自己写的键"，
 *   把 `loop_obs_facts.js` 里那格删了守卫照样绿。现在 `obs.*` 一律对 `loop_obs_facts.obsFacts()` 的**真投影输出**解析。
 * ======================================================================= */
sec("12. ★ N276 · §七 的「语义**变过**的字段」清单必须真的解析得到（字段在真输出里 / 记账编号在套件里；★ N278 补「后来才加的」4 行 + `obs.*` 改对真投影解析）");
/** 唯一实现：`a[].b.c` 形状的路径取值（`[]` 取元素 0；取不到返回 `undefined`）。 */
function pickPath(obj, pathTxt) {
  let cur = obj;
  for (const seg of String(pathTxt).split(".")) {
    if (cur == null) return undefined;
    const m = seg.match(/^([A-Za-z_][A-Za-z0-9_]*)\[\]$/);
    cur = m ? (Array.isArray(cur[m[1]]) ? cur[m[1]][0] : undefined) : cur[seg];
  }
  return cur;
}
const semRows = (() => {
  const at = planText.indexOf("语义**变过**的字段");
  if (at < 0) return [];
  const rows = [];
  planText.slice(at, at + 4000).split("\n").forEach(l => {
    const m = l.match(/^\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|/);
    if (m) rows.push({ path: m[1].trim(), from: m[2].trim() });
  });
  return rows;
})();
const suites276 = SUITES.map(s => read(P("test", s))).join("\n");
const dry276 = (() => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "loopdocs276-"));
  try { return JSON.parse(String(require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--dry", "--once", "--json", "--dir=" + d], { encoding: "utf8" }).stdout)); } catch (e) { return null; } })();
const fx276 = [{ n: 1, at: "2026-09-30T00:00:00.000Z", phase: "failed", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, converged: false,
  verify: { applicable: true, ok: false, codeOk: false, dataOk: true, checks: [{ name: "L3 npm run check", ok: false, detail: "exit 1" }] }, ledger: { ok: true } }];
const status276 = (() => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "loopdocs276b-"));
  fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, rounds: fx276 }), "utf8");
  try { return JSON.parse(String(require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--json", "--dir=" + d], { encoding: "utf8" }).stdout)); } catch (e) { return null; } })();
/* 四道解析源：`--dry --json` 的**当轮记录** / `--status --json` 的载荷 / **台账里那条记录**（`--status --json` 只发 `rounds` 的**计数**、
 *  不发全量记录 ⇒ `verify.checks[].detail` 这类只能拿台账记录当实例；台账字段契约本身由 §6 用真跑输出把着）/
 *  ★ N278 新增：**`obs` 的真投影输出**（`loop_obs_facts.obsFacts()` 是唯一实现 —— 手写一个 obs 块只证明"夹具里有这个键"）。 */
const CC278 = require(P("src", "server", "close_chain.js"));
const FX278 = {   /* 喂给真投影的**输入观测**（形状取自 `loop_observe.observe()`；本轮不关心取值是否像真数据，只关心投影会不会原样发出去） */
  at: "2026-09-30T00:00:00.000Z", recentDays: 7,
  history: { dates: 22, first: "20260906", last: "20260930", scanned: 22, coverage: { days: 22, trading: 15, covered: 15, nonTrade: 0, missing: [] } },
  flow: { dates: [], scanned: 0, maxRows: 0, gaps: [], errors: [], days: [] },
  flowLatest: { date: "20260930", rows: 929, missing: 0, carried: 929, carriedCrossDay: 0, carriedFrom: { "20260930": 929 }, src: { eastmoney: 929 }, nonTrade: false, calSrc: "x" },
  products: { items: [{ key: "bars", label: "日线", ageDays: 1, lagDays: 1, newest: "/x/daily_bars.js", oldestKey: "daily_bars_long.js" }], missing: [], notFile: [], stale: [], lagging: ["bars"], newestKey: "bars", laggingPending: [] },
  live: { marketLatest: { ageSec: 60, size: 10, notFile: false }, snapshotFail: { count: 3 } }, health: null,
  server: { started: true, at: "x", pid: 1, port: 8008, alive: true, codeFiles: 99, newer: 2, newestMs: 1, newest: "/x/a.js", newerList: ["/x/a.js", "/x/b.js"], dirsUnreadable: 1, filesUnreadable: 2, stale: true },
  thresholds: { staleWarnDays: 3 } };
const projRoot278 = { obs: require(P("src", "core", "loop_obs_facts.js")).obsFacts(FX278, CC278.STEPS) };
const roots276 = [
  Object.assign({ rounds: dry276 && dry276.rounds, failedRounds: status276 && status276.failedRounds }, (dry276 && dry276.rounds && dry276.rounds[0]) || {}),
  Object.assign({ rounds: status276 && status276.rounds, failedRounds: status276 && status276.failedRounds }, (fx276 && fx276[0]) || {}),
  projRoot278];
const resolves276 = (p) => roots276.some(r => pickPath(r, p) !== undefined);
const bad276 = semRows.filter(r => !resolves276(r.path));
const badRef276 = semRows.filter(r => { const m = r.from.match(/★\s*(N\d+|A\d+)/); return m && !new RegExp("\\b" + m[1] + "\\b").test(suites276); });
chk("★ N276：清单**非空**（≥5 行）且每一行都过两道门 —— 字段能在真跑输出里解析到（`--dry --json` / `--status --json` / `obs` 真投影任一）、`★ N…` 记账在环路套件里真的存在",
  semRows.length >= 5 && bad276.length === 0 && badRef276.length === 0,
  "清单 " + semRows.length + " 行" + (bad276.length ? " · 字段取不到：" + bad276.map(r => r.path).join(",") : "") + (badRef276.length ? " · 记账不存在：" + badRef276.map(r => r.from).join(",") : ""));
chk("★ N276 自测（守卫不许空转）：把**不存在的字段**（`rounds[].nope`）与**不存在的记账**（`★ N99999`）分别喂进两道门 ⇒ 都必须被抓出来",
  !resolves276("rounds[].nope") && resolves276("rounds[].converged") && !/\bN99999\b/.test(suites276) && /\bN234\b/.test(suites276),
  "坏字段 ⇒ 取不到；N99999 不在套件里=" + !/\bN99999\b/.test(suites276));
/* ★ N278：清单必须**真的覆盖**那 4 个「后来才加的」字段（删掉一行就红），且它们能在**真投影**里解析到；
 *   负向：投影里没有的路径必须取不到（否则这道门会退化成"什么都解析得到"）。 */
const NEED278 = ["obs.latest.carried", "obs.products.newestKey", "obs.server.newerList", "obs.server.dirsUnreadable"];
const lack278 = NEED278.filter(p => !semRows.some(r => r.path === p));
chk("★ N278：清单里必须有这 4 个「**后来才加的**」字段（删一行即红）—— 老记录（实测第 31–49 轮 / 19 轮）里它们**整格不存在**；且它们都能在 `obsFacts()` 的**真投影输出**里解析到，同批的 `carriedCrossDay`/`laggingPending`/`filesUnreadable` 也发得出来",
  lack278.length === 0 && NEED278.every(p => resolves276(p)) &&
  resolves276("obs.latest.carriedCrossDay") && resolves276("obs.products.laggingPending") && resolves276("obs.server.filesUnreadable"),
  "缺行：" + (lack278.join(",") || "无") + " ｜ 投影里不存在的路径被误判为取得到：" + (["obs.latest.nope", "obs.server.nope"].filter(p => resolves276(p)).join(",") || "无"));
chk("★ N278 自测（守卫不许空转）：`obs` 那道根换成**真投影**之后，投影里不存在的路径（`obs.latest.nope`）必须取不到 —— 手写夹具那版**做不到**这一点（想把键写进夹具就能过）",
  !resolves276("obs.latest.nope") && !resolves276("obs.server.nope") && !resolves276("obs.products.nope"),
  "坏路径 ⇒ 取不到：" + !resolves276("obs.latest.nope"));

H.done();
