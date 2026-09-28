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

const DOC = "docs/LoopEngineering方案.md";
/* ⚠ 这份清单要**跟着套件面走**（N92 拆出 `test_loop_cleanup.js` 时就漏登记过一次：新套件里的守卫编号
 *   会"找不到"却没人知道是清单旧了）。判据 ② 的闭合面 = **十个不读本文档的环路套件**（`test_loop_docs.js`
 *   自己不列 —— 它在读的就是本文档，列进来等于自证）。 */
const SUITES = ["test_loop.js", "test_loop_safety.js", "test_loop_round.js", "test_loop_regressions.js", "test_loop_calendar.js", "test_loop_report.js", "test_loop_ledger_view.js", "test_loop_cli.js", "test_loop_ledger_facts.js", "test_loop_manual_cli.js", "test_loop_cleanup.js"];

/** **唯一实现**：从 §二 红线表抽出「守卫编号」与「实现符号」，逐个回套件 / 源码里核。
 *   纯函数（读盘与"文件在不在"都从参数注入）⇒ **负向用例可以喂合成的表**，不必改真文档。 */
function checkRedline(docText, read, exists) {
  const a = docText.indexOf("## 二、"), b = docText.indexOf("## 三、");
  const body = (a < 0 || b < a) ? "" : docText.slice(a, b);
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
  return { rows: rows.length, cells: cells, refs: refs, danglingRefs: danglingRefs, symbols: symbols, badSymbols: badSymbols };
}
const read = (p) => fs.readFileSync(p, "utf8");
const docText = read(P(DOC));
const R = checkRedline(docText, read, fs.existsSync);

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

/* ---------------- 5. `--status --json` 的键：文档那份契约必须与**实际输出**完全一致（N82） ---------------- */
sec("5. §七 的「机器面契约」块必须与 `--status --json` 的**真实键**逐个一致（N63/N71/N72/N74/N77/N79 加了一堆键，此前没有任何门核过）");
/** 唯一实现：从文档里取契约块（以「机器面契约」为锚，花括号里就是键清单），与真实输出比集合。 */
function docJsonKeys(docText) {
  const at = docText.indexOf("机器面契约");
  if (at < 0) return null;
  const seg = docText.slice(at, at + 1200);
  const m = seg.match(/\{([^{}]*)\}/);
  if (!m) return null;
  return m[1].split(",").map(s => s.trim()).filter(s => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
}
const docKeys = docJsonKeys(docText) || [];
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
const docRk = docRoundKeys(docText) || [];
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
    const at = docText.indexOf("一轮记录的字段");
    const seg = docText.slice(at, at + 1200);
    const m = seg.match(/\{([^{}]*)\}/);
    const mustHave = m[1].split(",").map(s => s.trim()).filter(s => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
    return mustHave.every(k => liveRk.indexOf(k) >= 0) && liveRk.indexOf("botched") < 0 && /botched\?/.test(seg);
  })(),
  "必在字段 " + docRk.filter(k => k !== "botched").length + " 个（契约 31 含 1 个可选）全部命中 / 本轮有 botched=" + (liveRk.indexOf("botched") >= 0));

H.done();
