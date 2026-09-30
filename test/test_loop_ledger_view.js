#!/usr/bin/env node
/* =============================================================================
 * test_loop_ledger_view.js — Loop Engineering 的**台账视图与运行闸门**（2026-09-28 新开，N109）
 *
 * 为什么另起一套：N47–N58 这一族断言原本住在 `test_loop_report.js`，而那一套又涨到了 `lint.js`
 *   对新文件的 **800 行硬上限**（实测 800/800 —— N108 那轮为了塞进一句注释，得先压掉两行注释才过门）
 *   ⇒ 按关注点把这一段**逐字节**搬出来（本仓已按这条拆过 safety → regressions → report … 共四次）。
 *   题材：**人看面读出来的台账事实**（`--status` 的回滚留证 / 在等谁 / 时钟 / 轮号 / 裁剪 / 并发留证 / 聚合条）
 *   ＋ 两个运行闸门（`--budget` 的墙钟、L4 `--deep`）。共享件仍是 `_loop_fixtures.js`。
 *   ⚠ **只搬不移除**：节内逐字节照搬、只重编号；两套的**项数合计不变**（实测 126 = 84 + 42）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const CO = require(P("src", "core", "loop_core.js"));
const lad = F.lad;   /* ★ N109：与 `test_loop_report.js` 共用（住在 `_loop_fixtures.js`，不许各抄一份） */
const H = F.makeHarness("Loop Engineering · 台账视图与运行闸门");
const chk = H.chk, sec = H.sec;

(async () => {
  H.begin();

sec("N47 · `--status`：**回滚了但活留下了**要说清（只印「已回滚」会让人以为那一轮白干了）");
const tmp47 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep47-"));
const d47 = path.join(tmp47, "data"), botDir47 = path.join(d47, "loop_botched");
fs.mkdirSync(botDir47, { recursive: true });
const patch47 = path.join(botDir47, "round-1.patch"); fs.writeFileSync(patch47, "--- a/x\n+++ b/x\n", "utf8");
const gone47 = path.join(botDir47, "round-2.patch");                 /* 台账说有、磁盘上**故意**没有 */
const st47 = (dir) => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir], { encoding: "utf8" }); return String((r.stdout || "") + (r.stderr || "")); };
const R47 = (over) => Object.assign({ at: "2026-09-27T00:00:00.000Z", phase: "failed", issues: [], executed: [],
  counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true, error: null }, git: { reverted: true } }, over || {});
CO.saveLedger(d47, { version: 1, rounds: [
  R47({ n: 1, botched: { ok: true, dir: botDir47, patch: patch47, bytes: 185, untracked: 1 } }), R47({ n: 2, botched: { ok: true, dir: botDir47, patch: gone47, bytes: 0, untracked: 0 } }),
  R47({ n: 3, botched: { ok: false, error: "EACCES: 拒绝访问" } }), R47({ n: 4 })      /* 第 4 轮=老轮次：回滚了，但台账里没有留证记录 */
] }, {});
const out47 = st47(d47);
chk("★ N47（端到端）：留证成功的轮次报出 patch 名/字节/未跟踪数，并**真去磁盘看**它还在（打印可直接 `git apply` 的路径）",
  /有 3 轮在回滚前\*\*留了证\*\*（成功 2、失败 1）/.test(out47) &&
  /round-1\.patch（185 字节，另有 1 个未跟踪文件只列了名字）—— 文件\*\*还在\*\*/.test(out47) && out47.indexOf(patch47) >= 0,
  (out47.split("\n").filter(l => /round-1\.patch/.test(l))[0] || "（没有 round-1 那行）").trim().slice(0, 150));
chk("★ N47：台账说有、磁盘上**没有** ⇒ 必须说「文件已不在」（否则是替一个不存在的副本背书）",
  /round-2\.patch（0 字节）—— ⚠ \*\*文件已不在\*\*/.test(out47), (out47.split("\n").filter(l => /round-2/.test(l))[0] || "").trim().slice(0, 130));
chk("★ N47：留证**失败**的轮次单独点名（那一轮真的**没有副本**）",
  /留证\*\*失败\*\*：EACCES/.test(out47) && /没有副本\*\*，别当它还在/.test(out47),
  (out47.split("\n").filter(l => /留证\*\*失败\*\*/.test(l))[0] || "（没有失败那行）").trim().slice(0, 140));
chk("★ N47：表格那两行也要能一眼扫出来（`已回滚·有留证` / `回滚·留证失败`），而不是只印「已回滚」",
  /\*\*已回滚·有留证\*\*/.test(out47) && /\*\*回滚·留证失败\*\*/.test(out47));
chk("★ N47：老轮次（回滚了但没留证记录）单独说明 ⇒ 别让人去 `loop_botched/` 里找一个不存在的副本",
  /另有 1 轮 `已回滚`但\*\*没有留证记录\*\*/.test(out47), (out47.split("\n").filter(l => /另有/.test(l))[0] || "").trim().slice(0, 130));
const d47b = path.join(tmp47, "data-b"); fs.mkdirSync(d47b, { recursive: true });
CO.saveLedger(d47b, { version: 1, rounds: [R47({ n: 1, phase: "verified", git: { reverted: false, committed: true, sha: "0".repeat(40) } })] }, {});
const out47b = st47(d47b);
chk("★ N47 负向：没有任何留证记录 ⇒ 那三句都不出现（守卫不许空转：同一段代码在上面的台账里**全都出现过**）",
  !/留了证/.test(out47b) && !/没有留证记录/.test(out47b) && !/文件\*\*还在\*\*/.test(out47b), "out=" + JSON.stringify(out47b.split("\n").slice(-3).join(" | ").slice(0, 120)));
try { fs.rmSync(tmp47, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N48 · 清理报告要认识 `loop_botched/`（N47 让 `--status` 看得见它，清理报告这边一直是隐形的）");
const tmp48 = fs.mkdtempSync(path.join(os.tmpdir(), "loopbotched-"));
/* 夹具照 N17 的做法：把**真** `cleanup.js` 复制进临时目录（它的 `ROOT` 就是临时目录 ⇒ 绝不碰真仓库的 data/） */
fs.mkdirSync(path.join(tmp48, "scripts"), { recursive: true });
fs.copyFileSync(P("scripts", "cleanup.js"), path.join(tmp48, "scripts", "cleanup.js")); fs.mkdirSync(path.join(tmp48, "src", "shared"), { recursive: true }); fs.copyFileSync(P("src", "shared", "cli_flags.js"), path.join(tmp48, "src", "shared", "cli_flags.js"));   /* ★ N293：闸门的 require **不可吞** ⇒ 夹具树里必须有它 */
const bd48 = path.join(tmp48, "data", "loop_botched");
fs.mkdirSync(bd48, { recursive: true });
fs.writeFileSync(path.join(bd48, "round-1.patch"), "--- a/x\n+++ b/x\n+" + "y".repeat(4000) + "\n", "utf8");
fs.writeFileSync(path.join(bd48, "round-1.json"), "{}", "utf8");
fs.writeFileSync(path.join(bd48, "round-9.patch"), "--- a/x\n", "utf8");   /* 故意**没有** .json ⇒ 数量不一致要报 */
const clean48 = (a, cwd) => {
  try { return { code: 0, out: execFileSync(process.execPath, ["scripts/cleanup.js"].concat(a || []), { cwd: cwd || tmp48, encoding: "utf8" }) }; }
  catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
};
const out48 = clean48([]);
const line48 = (out) => (out.split("\n").filter(l => /loop_botched\//.test(l))[0] || "").trim();
chk("★ N48（端到端）：报告点名 `loop_botched/` 的 patch 数 / meta 数 / 体积 / 最新轮次，并说清「只报不删」",
  /2 个 patch \/ 1 个 meta \/ \d+\.\d\d MB（最新 round-9，0 天前）/.test(out48.out) && /只报不删（本项\*\*没有\*\*删除档位）/.test(out48.out),
  line48(out48.out).slice(0, 150) || "（报告里没有这一行）");
chk("★ N48：patch 与 meta **数量不一致**（写了一半）要报出来（不然读者以为两份都完整）",
  /patch 与 meta \*\*数量不一致\*\*/.test(out48.out));
chk("★ N48：说明「取回用 `git apply` + `--status` 也列它」，并点明它是**回滚前唯一的副本**",
  /回滚前唯一的一份副本/.test(out48.out) && /git apply/.test(out48.out) && /loop:status/.test(out48.out));
const ap48 = clean48(["--apply"]);
chk("★ N48（负向）：**`--apply` 也不许删它**（进了删除计划就是丢唯一副本）—— 报告照印、文件仍在、也不该出现在删除清单里",
  fs.existsSync(path.join(bd48, "round-1.patch")) && fs.existsSync(path.join(bd48, "round-9.patch")) && /loop_botched\//.test(ap48.out) &&
  !/^\s*·\s*\[.*loop_botched/m.test(ap48.out), "exit " + ap48.code + " / 删除清单里出现 loop_botched=" + /^\s*·\s*\[.*loop_botched/m.test(ap48.out));
const tmp48b = fs.mkdtempSync(path.join(os.tmpdir(), "loopbotched-b-")); fs.mkdirSync(path.join(tmp48b, "scripts"), { recursive: true });
fs.copyFileSync(P("scripts", "cleanup.js"), path.join(tmp48b, "scripts", "cleanup.js")); fs.mkdirSync(path.join(tmp48b, "src", "shared"), { recursive: true }); fs.copyFileSync(P("src", "shared", "cli_flags.js"), path.join(tmp48b, "src", "shared", "cli_flags.js"));   /* ★ N293：同上 */
fs.mkdirSync(path.join(tmp48b, "data"), { recursive: true });
const out48b = clean48([], tmp48b).out;
chk("★ N48：目录不存在时**明说**（还没红过门），而不是印「0 个」让人以为是空的",
  /\*\*不存在\*\*（还没有轮次因门红回滚过）/.test(out48b), line48(out48b).slice(0, 120));
try { fs.rmSync(tmp48, { recursive: true, force: true }); fs.rmSync(tmp48b, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N49 · 台账视图的时钟：`at` 存的是 UTC ISO，旧输出连 `Z` 都切掉 ⇒ 看着就是本地时间（实测差 8 小时）");
const tmp49 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep49-")), d49 = path.join(tmp49, "data"); fs.mkdirSync(d49, { recursive: true });
const R49 = (over) => Object.assign({ phase: "deferred", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, ledger: { ok: true, error: null }, git: {} }, over || {});
CO.saveLedger(d49, { version: 1, rounds: [
  R49({ n: 1, at: "2026-09-27T00:00:00.000Z" }),      /* 一个**确定的瞬间**：本地是几点由跑测试的机器决定 */
  R49({ n: 2, at: "not-a-time" }), R49({ n: 3 })      /* 坏值 / 缺字段：都不许印成 NaN-NaN-NaN */
] }, {});
const out49 = (() => {
  const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + d49], { encoding: "utf8" });
  return String((r.stdout || "") + (r.stderr || ""));
})();
const row49 = (out, n) => (out.split("\n").filter(l => new RegExp("第\\s*" + n + " 轮").test(l))[0] || "").trim();
const stamp49 = (row) => (/(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d[+-]\d\d:\d\d)/.exec(row) || [, ""])[1];
chk("★ N49（端到端）：`--status` 每行都带**显式 UTC 偏移**（旧输出是 `2026-09-27 00:00:00` 这种**没有钟**的写法）",
  /[+-]\d\d:\d\d$/.test(stamp49(row49(out49, 1))) && !/2026-09-27 00:00:00\s/.test(row49(out49, 1)),
  "第 1 轮行=" + JSON.stringify(row49(out49, 1).slice(0, 70)));
chk("★ N49：印出来的是**同一个瞬间**（`Date.parse(打印值) === Date.parse(台账的 at)`）—— 不是把 UTC 数字当本地、也不是凭空加 8 小时",
  Date.parse(stamp49(row49(out49, 1))) === Date.parse("2026-09-27T00:00:00.000Z"),
  "打印 " + stamp49(row49(out49, 1)) + " ⇒ " + Date.parse(stamp49(row49(out49, 1))) + " vs " + Date.parse("2026-09-27T00:00:00.000Z"));
chk("★ N49：标题里说明这是**哪个钟**（本地时间 + 台账存的是 UTC）",
  /下表的时间是\*\*本地时间\*\*、带 UTC 偏移/.test(out49) && /台账里存的是 UTC 的 ISO/.test(out49),
  (out49.split("\n").filter(l => /下表的时间是/.test(l))[0] || "").trim().slice(0, 120));
chk("★ N49（负向）：`at` 是坏值 / 缺字段 ⇒ **不许**印出 `NaN`（退化成 `—` 或原样），也不许因为一行坏就崩掉整个视图",
  !/NaN/.test(out49) && /第\s*2 轮/.test(out49) && /第\s*3 轮/.test(out49),
  "第 2 轮行=" + JSON.stringify(row49(out49, 2).slice(0, 60)) + " / 第 3 轮行=" + JSON.stringify(row49(out49, 3).slice(0, 60)));
try { fs.rmSync(tmp49, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N50 · 台账上限之后：轮号要**靠最大轮号**推进（旧实现 `rounds.length + 1` ⇒ 到顶后每轮都叫 201）");
const LL50 = require(P("src", "core", "loop_ledger.js"));
const cap50 = Array.from({ length: 200 }, (_, i) => ({ n: i + 2 }));       /* 到顶的台账：n = 2..201（最早的 1 已被裁掉） */
chk("★ N50：下一轮轮号 = **最大轮号 + 1**（不是 `length + 1`）—— 守卫不许空转：这个夹具上两者**必须不同**",
  LL50.nextRound([]) === 1 && LL50.nextRound([{ n: 1 }, { n: 7 }]) === 8 &&
  cap50.length + 1 !== LL50.nextRound(cap50) && LL50.nextRound(cap50) === 202,
  "nextRound(到顶夹具)=" + LL50.nextRound(cap50) + " vs 旧的 length+1=" + (cap50.length + 1));
chk("★ N50：坏 `n`（`normalizeRound` 不管它）不许把轮号毒成 `NaN` —— 非有限数忽略掉继续数",
  LL50.nextRound([{ n: "x" }, { n: 3 }, null, {}]) === 4 && isFinite(LL50.nextRound([{ n: null }])),
  "nextRound([{n:'x'},{n:3}])=" + LL50.nextRound([{ n: "x" }, { n: 3 }]));
const tmp50 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep50-"));
const d50 = path.join(tmp50, "data"); fs.mkdirSync(d50, { recursive: true });
CO.saveLedger(d50, { version: 1, rounds: cap50.map(x => Object.assign({ at: "2026-09-01T00:00:00.000Z", phase: "noop",
  issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true, error: null }, git: {} }, x)) }, {});
const nums50 = [];
for (let i = 0; i < 2; i++) {
  const r50 = await CO.runRound({ root: ROOT, dir: d50, probe: false, focus: ["data"], skip: ["data.chain-step"], ledger: CO.loadLedger(d50, {}), log: () => { } });
  nums50.push(r50.n);
}
const n50 = CO.loadLedger(d50, {}).rounds.map(r => r.n);
const dup50 = n50.filter((n, i) => n50.indexOf(n) !== i);
chk("★ N50（端到端，到顶台账上真跑两轮）：轮号 202/203、台账仍是 200 轮、**零重复**（旧实现是 201/201、201 出现 3 次）",
  JSON.stringify(nums50) === "[202,203]" && n50.length === 200 && Math.max.apply(null, n50) === 203 && dup50.length === 0,
  "轮号 " + JSON.stringify(nums50) + " / 台账 " + n50.length + " 轮 / 末尾 " + JSON.stringify(n50.slice(-4)) + " / 重复 " + JSON.stringify(dup50));
try { fs.rmSync(tmp50, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N51 · 台账裁剪不许静默：`firstRound` 记进文件、`--status` 说明「最早的 1..N 轮已被裁掉」");
const LL51 = require(P("src", "core", "loop_ledger.js"));const tmp51 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep51-"));
const d51 = path.join(tmp51, "data");
const mk51 = (n) => ({ n: n, at: "2026-09-01T00:00:00.000Z", phase: "noop", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true, error: null }, git: {} });
const w51a = LL51.saveLedger(d51, { version: 1, rounds: [1, 2, 3, 4, 5].map(mk51) }, { cap: 3 });
const led51a = LL51.loadLedger(d51, {});
chk("★ N51：裁剪后 `firstRound` = **文件里现存最早的轮号**（写 5 轮/上限 3 ⇒ 3），且 `loadLedger` 原样读回",
  w51a.firstRound === 3 && led51a.firstRound === 3 && led51a.rounds.map(r => r.n).join(",") === "3,4,5",
  "write.firstRound=" + w51a.firstRound + " / load.firstRound=" + led51a.firstRound + " / 现存 " + led51a.rounds.map(r => r.n).join(","));
const w51b = LL51.saveLedger(d51, { version: 1, rounds: led51a.rounds.concat([mk51(6)]) }, { cap: 3 });
chk("★ N51：反复裁剪 ⇒ `firstRound` 单调且不重复计数（4）—— 故意**不记「裁掉多少轮」的累计数**，多轮循环里它必然数重",
  w51b.firstRound === 4 && LL51.loadLedger(d51, {}).firstRound === 4, "第二次 firstRound=" + w51b.firstRound);
chk("★ N51 负向：没到上限 ⇒ `firstRound` 就是第 1 轮（不许谎报「被裁过」）", (() => {
  const d = path.join(tmp51, "data-ok"); fs.mkdirSync(d, { recursive: true });
  const w = LL51.saveLedger(d, { version: 1, rounds: [mk51(1), mk51(2)] }, { cap: 3 });
  return w.firstRound === 1 && LL51.loadLedger(d, {}).firstRound === 1;
})());
const d51s = path.join(tmp51, "data-status"); fs.mkdirSync(d51s, { recursive: true });
fs.writeFileSync(path.join(d51s, "loop_log.json"), JSON.stringify({ version: 1, detailFrom: 6, rounds: [6, 7, 8, 9].map(mk51) }), "utf8");
const st51 = (dir) => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir], { encoding: "utf8" }); return { code: r.status, out: String((r.stdout || "") + (r.stderr || "")) }; };
const out51 = st51(d51s);
chk("★ N51（端到端）：`--status` 说明「最早的 1..5 轮已被裁掉」并指出证据只剩 `loop_briefs/`（老台账没这字段也能看出来）",
  /共 4 轮，现存第 6 轮起（上限裁过）/.test(out51.out) && /最早的 1\.\.5 轮已被裁掉/.test(out51.out) && /loop_briefs\/round-N\.md/.test(out51.out) &&
  /--only=briefs/.test(out51.out), (out51.out.split("\n").filter(l => /上限裁过|已被裁掉/.test(l))[0] || "").trim().slice(0, 140));
const d51n = path.join(tmp51, "data-noTrim"); fs.mkdirSync(d51n, { recursive: true });
fs.writeFileSync(path.join(d51n, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [mk51(1)] }), "utf8");
chk("★ N51 负向：没被裁过的台账**一句都不许出现**（不空转、不吓人）", !/已被裁掉/.test(st51(d51n).out) && st51(d51n).code === 0);
const d51r = path.join(tmp51, "data-run"); fs.mkdirSync(d51r, { recursive: true });
LL51.saveLedger(d51r, { version: 1, rounds: [1, 2, 3].map(mk51) }, {});
const logs51 = [];
for (let i = 0; i < 2; i++) {
  await CO.runRound({ root: ROOT, dir: d51r, probe: false, focus: ["data"], skip: ["data.chain-step"], ledgerCap: 2, ledger: CO.loadLedger(d51r, {}), log: s => logs51.push(s) });
}
const trimmed51 = logs51.filter(s => /已被裁掉/.test(s));
chk("★ N51（端到端，进程内真跑两轮 / 上限注入 2）：轮次日志里要点名裁剪（**带上真实生效的上限**）、台账 `firstRound` 随之推进（4）",
  trimmed51.length === 2 && /已达上限 2 轮/.test(trimmed51[0]) && /最早的 1\.\.2 轮已被裁掉/.test(trimmed51[0]) &&
  /最早的 1\.\.3 轮已被裁掉/.test(trimmed51[1]) && CO.loadLedger(d51r, {}).firstRound === 4 && CO.loadLedger(d51r, {}).rounds.length === 2,
  "裁剪日志 " + JSON.stringify(trimmed51.map(s => s.trim().slice(0, 40))) + " / firstRound=" + CO.loadLedger(d51r, {}).firstRound);
try { fs.rmSync(tmp51, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N52 · 并发写台账：开工之后别人写过 ⇒ **不覆盖** + 本轮另存 `.conflict-<ts>` + `ledger.ok=false`");
const tmp52 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep52-")), d52 = path.join(tmp52, "data");
const mk52 = (n, at) => ({ n: n, at: at, phase: "noop", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true, error: null }, git: {} });
const LL52 = require(P("src", "core", "loop_ledger.js"));
const conf52 = (dir) => { try { return fs.readdirSync(dir).filter(f => /^loop_log\.json\.conflict-/.test(f)); } catch (e) { return []; } };
/* ① 同一实例接着写下一轮 ⇒ 照旧 ok（内存那份 rounds 是我们自己 concat 出来的，不许误报并发） */
const d52x = path.join(tmp52, "data-same"); fs.mkdirSync(d52x, { recursive: true });
LL52.saveLedger(d52x, { version: 1, rounds: [mk52(1, "T1")] }, {});
const stale52 = LL52.loadLedger(d52x, {});                     /* 我们开工时读到的视图：只有第 1 轮 */
const w52a = LL52.saveLedger(d52x, { version: 1, rounds: stale52.rounds.concat([mk52(2, "T2-ours")]) }, {});
chk("★ N52 负向（不许误报）：同一实例接着写下一轮 ⇒ 照旧 ok（内存那份 rounds 是我们自己 concat 出来的）", w52a.ok === true && conf52(d52x).length === 0, "ok=" + w52a.ok + " / conflict " + JSON.stringify(conf52(d52x)));
/* ② 并发：**另一个实例**在我们之后写了它的第 2 轮 —— 轮号**必然相同**（都基于同一份旧台账），只比轮号会漏 */
LL52.saveLedger(d52, { version: 1, rounds: [mk52(1, "T1")] }, {});
const stale52b = LL52.loadLedger(d52, {});                     /* 我们开工时读到的视图 */
LL52.saveLedger(d52, { version: 1, rounds: [mk52(1, "T1"), mk52(2, "T2-theirs")] }, {});      /* 另一个实例（它的视图 + 它那一轮）*/
const w52b = LL52.saveLedger(d52, { version: 1, rounds: stale52b.rounds.concat([mk52(2, "T2-ours")]) }, {});
const rd52 = (p) => JSON.parse(fs.readFileSync(p, "utf8")).rounds.map(r => r.n + "@" + r.at);
const disk52 = rd52(path.join(d52, "loop_log.json"));
chk("★ N52/N112：并发 ⇒ **并回**（两条记录都在，不再是「丢我们这一轮」）：盘上仍是 `2@T2-theirs`、我们那轮**改号**成 3 并记 `renumberedFrom:2`；**不写侧文件**",
  w52b.ok === true && JSON.stringify(w52b.merged && w52b.merged.alien) === "[2]" && conf52(d52).length === 0 &&
  disk52.indexOf("2@T2-theirs") >= 0 && disk52.indexOf("3@T2-ours") >= 0,
  "merged=" + JSON.stringify(w52b.merged) + " / 盘上 " + JSON.stringify(disk52) + " / 侧文件 " + conf52(d52).length);
chk("★ N52：判据是**轮次身份（轮号 + `at`）**不是轮号 —— 这个夹具两边轮号都是 2，只比轮号会漏（并回后那两条不同的记录都还在）",
  disk52.length === 3 && disk52.filter(x => /@T2-/.test(x)).length === 2 &&
  JSON.parse(fs.readFileSync(path.join(d52, "loop_log.json"), "utf8")).rounds.filter(r => r.at === "T2-ours")[0].renumberedFrom === 2,
  JSON.stringify(disk52));
const d52b = path.join(tmp52, "data-multi"); fs.mkdirSync(d52b, { recursive: true });   /* 最像 `runLoop` 的路径：内存 rounds 增长 + 文件被裁剪 ⇒ 尤其不许误报 */
LL52.saveLedger(d52b, { version: 1, rounds: [1, 2, 3].map(n => mk52(n, "T" + n)) }, {});
const oks52 = [];
for (let i = 0; i < 2; i++) oks52.push((await CO.runRound({ root: ROOT, dir: d52b, probe: false, focus: ["data"], skip: ["data.chain-step"], ledgerCap: 3, ledger: CO.loadLedger(d52b, {}), log: () => { } })).ledger.ok);
chk("★ N52 负向（裁剪 + 多轮）：到顶后连跑两轮**都 ok:true**、不生成 conflict 文件（内存那份比盘上多的是我们自己写的）", JSON.stringify(oks52) === "[true,true]" && conf52(d52b).length === 0, "两轮 ledger.ok=" + JSON.stringify(oks52) + " / conflict " + JSON.stringify(conf52(d52b)));
const st52 = (dir) => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir], { encoding: "utf8" }); return String((r.stdout || "") + (r.stderr || "")); };
/* ★ N112：`--status` 那一支要的是"**停着**的留证"（并回成功时本来就不该有）⇒ 显式造一份停车文件来测那一面。 */
const d52p = path.join(tmp52, "data-parked"); fs.mkdirSync(d52p, { recursive: true });
LL52.saveLedger(d52p, { version: 1, rounds: [mk52(1, "T1")] }, {});
fs.writeFileSync(path.join(d52p, "loop_log.json.conflict-2026-09-28T00-00-00-000Z"), JSON.stringify({ version: 1, rounds: [mk52(2, "T2-parked")] }, null, 1), "utf8");
chk("★ N52（端到端）：`--status` 报出并发留证（否则那份记录等于不存在）", /并发留证/.test(st52(d52p)) && /conflict-/.test(st52(d52p)), (st52(d52p).split("\n").filter(l => /并发留证/.test(l))[0] || "").trim().slice(0, 90));
chk("★ N52 负向：没有并发留证 ⇒ 这句不出现（不吓人）", !/并发留证/.test(st52(d52b)));
try { fs.rmSync(tmp52, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N53 · `--status` 要看出在等谁：动作名 + **台账记的原因** + 解除办法（取自 `manualHints()` 唯一实现）");
const tmp53 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep53-")), d53 = path.join(tmp53, "data"); fs.mkdirSync(d53, { recursive: true });
const mkR53 = (over) => Object.assign({ at: "2026-09-01T00:00:00.000Z", phase: "deferred", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true }, git: {} }, over || {});
CO.saveLedger(d53, { version: 1, rounds: [mkR53({ n: 1, executed: [{ action: "agent.dossier", status: "pending", detail: "未配置 --agent-cmd ⇒ 只产出证据包 round-1.md，代码零改动" }] })] }, {});
/* ★ N113：`agent.dossier` 的"解除办法"**不是命令** ⇒ 它由 `manualHints()` 给（此前两面共用
 *   `manualCommands()`，于是 `--dry` 的「待人工的**命令**」段把这段文本当命令印，照抄必失败）。 */
const how53 = require(P("src", "core", "loop_act.js")).manualHints([{ action: "agent.dossier" }])[0].cmd;
const st53 = (dir) => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir], { encoding: "utf8" }); return String((r.stdout || "") + (r.stderr || "")); };
const o53 = st53(d53);
chk("★ N53（端到端）：`--status` 点名「一直没跑」的动作 + 台账记的原因 + 解除办法（与 `manualHints()` **逐字一致**，CLI 不另抄一份）",
  /一直没跑/.test(o53) && o53.indexOf("agent.dossier") >= 0 && o53.indexOf(how53) >= 0 && /未配置 --agent-cmd ⇒ 只产出证据包/.test(o53), (o53.split("\n").filter(l => /一直没跑|台账记的原因/.test(l)).join(" ｜ ") || "").slice(0, 110));
const d53b = path.join(tmp53, "data-ok"); fs.mkdirSync(d53b, { recursive: true });
CO.saveLedger(d53b, { version: 1, rounds: [mkR53({ n: 1, phase: "verified", executed: [{ action: "data.flow-gap", status: "ok" }] })] }, {});
chk("★ N53 负向：动作都跑完的台账 ⇒ 这句不出现（不空转、不吓人）", !/一直没跑/.test(st53(d53b)));
try { fs.rmSync(tmp53, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
sec("N54 · `--budget` 要数上「等 `--every`」的时间（旧实现只累加每轮 `ms`，等待从不计入 ⇒ 总时长可远超预算）");
const GP = require(P("src", "core", "loop_core.js")).gapPlan;
chk("★ N54：剩余预算不够一个间隔 ⇒ **不睡、直接停**；够 ⇒ 睡满间隔；没给预算（null）⇒ 一直睡；间隔 ≤0 ⇒ 不睡", GP(500, 1500).stop === true && GP(500, 1500).sleep === 0 && GP(5000, 1500).sleep === 1500 && GP(null, 1500).sleep === 1500 && GP(500, 0).sleep === 0 && GP(500, 0).stop === false, JSON.stringify([GP(null, 1500), GP(500, 1500), GP(5000, 1500), GP(500, 0)]));

chk("★ N55：数值参数的**无意义取值**一律 exit 2（`0`/负数是**合法数字**，旧实现静默换回默认或悄悄关闸门：`--days=0`→30、`--recent-days=0`→7、`--budget=0`=关闸门、`--rounds=0`→1）",
  ["--days=0", "--days=-1", "--recent-days=0", "--rounds=0", "--budget=0"].every(a => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", a, "--dir=" + os.tmpdir()], { encoding: "utf8" }); return r.status === 2 && /必须 ≥/.test(String(r.stdout || "") + (r.stderr || "")); }) && ["--every=0", "--days=7"].every(a => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", a, "--dir=" + os.tmpdir()], { encoding: "utf8" }); return r.status !== 2; }),
  "5 个非法值必须 exit 2 + 说明下界；`--every=0` / `--days=7` 必须仍合法（合法数值照旧放行见 §N6）");

/* ★ N126：与 `test_loop.js` §8 同一纪律 —— 扫描面必须是**每个** `loop_git*.js`（本轮拆出
 *   `loop_git_parse.js` 之后，只扫主文件会让拆走的字节脱离扫描）。覆盖面由 `gitFiles56.length >= 2` 保证。 */
const gitFiles56 = fs.readdirSync(P("src", "core")).filter(f => /^loop_git.*\.js$/.test(f)).sort();
const gitSrc56 = gitFiles56.map(f => require(P("test", "_frontend_source.js")).stripComments(fs.readFileSync(P("src", "core", f), "utf8"))).join("\n");
const BAD56 = /["']\s*(?:push|remote|fetch|-x|--force|--hard|--no-verify)\s*["']/, gitCalls56 = (gitSrc56.match(/run\("git"/g) || []).length;
chk("★ N56：`loop_git` 源码里**没有**任何越界 git 动词/开关（`push`/`remote`/`fetch`/`-x`/`--force`/`--hard`/`--no-verify`，**注释先剥掉**）—— R1（绝不 push/force）与 R5（绝不用 -x）的**入口级**守卫，且扫到足够多调用点、覆盖面 ≥2 个文件（守卫不许空转）",
  gitFiles56.length >= 2 && !BAD56.test(gitSrc56) && gitCalls56 >= 6,
  "扫了 " + gitFiles56.join("、") + " / git 调用点 " + gitCalls56 + " 个 / 越界开关 " + (BAD56.test(gitSrc56) ? "有 ✗" : "无 ✓"));

sec("N57 · L4 深验（`--deep`）：只有**动到选股链**才跑 `test_picks --fast`，且它红了算**代码侧**红（不许提交）");
const VV57 = require(P("src", "core", "loop_verify.js"));
const stub57 = (codePicks) => { const calls = []; return { calls: calls, run: (cmd, args) => { const line = [cmd].concat(args || []).join(" "); calls.push(line); return { code: /test_picks/.test(line) ? codePicks : 0, out: "" }; } }; };
const sOff57 = stub57(0), dOff57 = VV57.verifyDeep({ deep: false, touched: ["src/core/picks_core.js"], run: sOff57.run });
const sNo57 = stub57(0), dNo57 = VV57.verifyDeep({ deep: true, touched: ["public/js/x.js"], run: sNo57.run });
const sHit57 = stub57(0), dHit57 = VV57.verifyDeep({ deep: true, touched: ["src/core/picks_core.js"], run: sHit57.run });
chk("★ N57：`--deep` 没开 ⇒ 跳过且 `applicable:false`、**一次都不跑**（关了就不该花钱）；开了但没碰选股链 ⇒ 也不跑，并点名碰了哪些文件",
  dOff57.applicable === false && sOff57.calls.length === 0 && /跳过/.test(JSON.stringify(dOff57.checks)) &&
  dNo57.applicable === false && sNo57.calls.length === 0 && /public\/js\/x\.js/.test(JSON.stringify(dNo57.checks)), "off.calls=" + sOff57.calls.length + " / noHit.calls=" + sNo57.calls.length);
chk("★ N57：开了且碰到 `src/core/picks_*.js` ⇒ 跑**恰好一次** `test_picks.js --fast`、`applicable:true`",
  dHit57.applicable === true && sHit57.calls.length === 1 && /test_picks\.js --fast/.test(sHit57.calls[0]), JSON.stringify(sHit57.calls));
chk("★ N57：它红了 ⇒ 记为 `L4 test_picks --fast` 那条**代码侧**检查失败（`ladder().codeOk=false`）—— 选股链改动绕不过选股套件（假 run：只有 test_picks 返回 1）",
  (() => { const b = stub57(1), l = lad({ need: "code", deep: true, touched: ["src/core/picks_core.js"], run: b.run, runGate: false, root: ROOT });
    return l.codeOk === false && l.ok === false && l.checks.some(c => /L4 test_picks --fast/.test(c.name) && c.ok === false); })(),
  "同样的阶梯里 test_picks 返回 1 ⇒ codeOk=false");
chk("★ N57 负向（不许误伤）：同一份阶梯里 `test_picks` 返回 0 ⇒ `codeOk=true`（红的只有它时才拦）",
  (() => { const g = stub57(0), l = lad({ need: "code", deep: true, touched: ["src/core/picks_core.js"], run: g.run, runGate: false, root: ROOT });
    return l.codeOk === true && l.ok === true; })(), "test_picks 返回 0 ⇒ codeOk=true");

sec("N140 · L4 的**命中面**必须是 `picks_core` 的静态 require 闭包（旧判据漏掉 9 个闭包成员 ⇒ 「改动不涉及选股链」会是假话）");
const PD140 = require(P("src", "core", "loop_picks_deps.js"));
const clo140 = PD140.closure({ root: ROOT });
const cloSrc140 = clo140.files.filter(f => /^src\//.test(f));
const hitAll140 = PD140.hits(cloSrc140, { root: ROOT }).hit;
const NINE140 = ["src/shared/fresh_require.js", "src/shared/tz.js", "src/core/quality.js", "src/core/signals_core.js", "src/core/history_core.js",
  "src/core/history_index.js", "src/core/leftside_core.js", "src/core/backtest_core.js", "src/core/sentiment_ledger.js"];
chk("★ N140：闭包里的**每一个** src 文件都算「动了选股链」（旧判据只认 `picks_` 前缀 ⇒ 漏 9 个），且闭包 ≥30 个 src 文件（守卫不许空转）",
  !clo140.error && cloSrc140.length >= 30 && hitAll140.length === cloSrc140.length,
  "闭包 " + cloSrc140.length + " 个 src 文件 / 命中 " + hitAll140.length + " 个" +
    (hitAll140.length === cloSrc140.length ? "（无遗漏）" : " / **漏掉**：" + cloSrc140.filter(f => hitAll140.indexOf(f) < 0).join("、")));
chk("★ N140：旧判据漏掉的那 9 个（`fresh_require`/`tz`/`quality`/`signals_core`/`history_core`/`history_index`/`leftside_core`/`backtest_core`/`sentiment_ledger`）**逐个命中**；而**闭包外**的文件（`auth_core` / 前端脚本）**一个都不许命中**（两个方向都不许恒真）",
  PD140.hits(NINE140, { root: ROOT }).hit.length === 9 && PD140.hits(["src/core/auth_core.js", "public/js/x.js"], { root: ROOT }).hit.length === 0,
  "9 个成员命中 " + PD140.hits(NINE140, { root: ROOT }).hit.length + " / 闭包外命中 " + PD140.hits(["src/core/auth_core.js", "public/js/x.js"], { root: ROOT }).hit.length);
chk("★ N140（真函数端到端）：`--deep` + touched = **闭包成员**（不是 `picks_` 前缀）⇒ `verifyDeep` **真跑一次** `test_picks.js --fast` 并点名命中文件；touched 在闭包外 ⇒ 一次都不跑",
  (() => {
    const s = stub57(0), d = VV57.verifyDeep({ deep: true, touched: ["src/shared/fresh_require.js"], run: s.run, root: ROOT });
    const s2 = stub57(0), d2 = VV57.verifyDeep({ deep: true, touched: ["src/core/auth_core.js"], run: s2.run, root: ROOT });
    return d.applicable === true && s.calls.length === 1 && /test_picks\.js --fast/.test(s.calls[0]) && /fresh_require/.test(JSON.stringify(d.checks)) &&
      d2.applicable === false && s2.calls.length === 0;
  })(),
  "闭包成员 ⇒ 起 " + (() => { const s = stub57(0); VV57.verifyDeep({ deep: true, touched: ["src/shared/fresh_require.js"], run: s.run, root: ROOT }); return s.calls.length; })() + " 次进程");
chk("★ N140（判不了就保守）：闭包扫不出来（注入一个不存在的 root）⇒ **全部** touched 都算命中且 `unknown:true` —— 宁可多跑 20 秒，也绝不静默跳过选股套件",
  (() => { const h = PD140.hits(["src/core/whatever.js"], { root: path.join(os.tmpdir(), "no-such-root-140") });
    return h.unknown === true && h.hit.length === 1 && /判不了/.test(String(h.error)); })(),
  "unknown=" + PD140.hits(["src/core/whatever.js"], { root: path.join(os.tmpdir(), "no-such-root-140") }).unknown);

const A58 = require(P("src", "core", "loop_ledger.js")).attentionItems, mk58 = (n, over) => Object.assign({ n: n, at: "T" + n, phase: "noop", issues: [], executed: [], ledger: { ok: true } }, over || {});
const oldF58 = { rounds: Array.from({ length: 12 }, (_, i) => mk58(i + 1, i === 0 ? { phase: "failed" } : {})) }, recF58 = { rounds: [mk58(1, { phase: "failed" }), mk58(2, { executed: [{ action: "agent.dossier", status: "pending" }] })] };
chk("★ N58：`attentionItems()` 把台账事实聚合成「需要人看」的项（最近 10 轮里的 failed/写失败 · 回滚留证 · 并发留证 · 一直没跑 · 连续未消 各自成条）", A58(recF58, {}).length === 2 && /最近第 1 轮/.test(A58(recF58, {})[0]) && A58(recF58, { conflictCount: 1, repeats: [{}] }).length === 4, JSON.stringify(A58(recF58, { conflictCount: 1, repeats: [{}] })));
chk("★ N58 负向：**窗口语义** —— 第 1 轮的 `failed` 落在最近 10 轮之外 ⇒ 一条都不报（否则这一行永远在报警，人就学会忽略它了）；**空台账**则相反，必须报「一轮都没有」（给脚本的 `needsHuman` 不许把「从没跑过」读成「一切正常」）", A58(oldF58, {}).length === 0 && A58(oldF58, { conflictCount: 0, repeats: [] }).length === 0 && A58({ rounds: [] }, {}).length === 1, JSON.stringify(A58({ rounds: [] }, {})));
chk("★ N58/N59/N60：CLI 真把它接到 `--status` 上（静态锁）+ **空台账 / 不存在的数据根都不许崩**（N58 那轮曾在这条路上 `TypeError: … reading 'at'` ⇒ 退出码 3，而 `node --check` 是绿的、20 条门禁也全绿 ⇒ 只有真跑一次才看得见）+ **`--status --json` 要真给机器可读的那一面**（`needsHuman:true`、`rounds:0`）",
  /attentionItems\(/.test(fs.readFileSync(P("scripts", "loop.js"), "utf8")) && (() => { const dd = fs.mkdtempSync(path.join(os.tmpdir(), "looprep59-")); try { const run = (dir, extra) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir].concat(extra || []), { encoding: "utf8" }); const a = run(path.join(dd, "data")), b = run(path.join(dd, "nope")), c = run(path.join(dd, "data"), ["--json"]); let j = null; try { j = JSON.parse(String(c.stdout || "")); } catch (e) { j = null; } return a.status === 0 && /还没跑过任何一轮/.test(String(a.stdout || "")) && b.status === 0 && c.status === 0 && !!j && j.rounds === 0 && j.needsHuman === true; } finally { try { fs.rmSync(dd, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } } })(), "空台账、不存在的目录 ⇒ 都必须 exit 0；`--status --json` ⇒ 可解析且 `needsHuman:true`");

/* ---------------- N110. 同一轮的两个面不许各说各话：`--once` 摘要的「在等谁」也要按类分 ----------------
 * 来历（实测 2026-09-28 第 33/35 轮）：N105 把「在等步骤守卫放行（如未到收盘）」从 `--status` 的
 *   「需要人工确认」里分了出来，但 `--once` 的**汇总那一行**还在按老口径把 clock 类动作印成
 *   「待开闸/待 agent」⇒ 运维读到的意思是"有个闸门等你开"，而真相是"等 15:05 自己就好"。
 *   ⚠ 这一格的**端到端**只能在盘前复现（链步骤的守卫过了 15:05 就会真跑）⇒ 判据落在
 *   "分组口径"（`waitItems`，与 `--status` 同一实现）与"CLI 真用了它"（静态锁）两处；
 *   盘前真跑的实测数字记在 `docs/roadmap.md` §三百一十五。 */
sec("N110 · `--once` 摘要的等待行：clock（在等收盘）不许再被印成「待开闸/待 agent」");
const LL110 = require(P("src", "core", "loop_ledger.js"));
const r110 = (execs) => ({ n: 1, at: "T", phase: "deferred", issues: [], executed: execs });
const wq110 = LL110.waitItems({ rounds: [r110([
  { action: "data.chain-step", status: "pending", wait: "clock", detail: "自报 SKIPPED：未到收盘时间" },
  { action: "agent.dossier", status: "pending", wait: "agent", detail: "未配置 --agent-cmd" },
  { action: "fixer.baseline-record", status: "deferred", wait: "gate", detail: "会写门禁基线" },
  { action: "agent.dossier", status: "pending", detail: "老轮次：没有 wait 字段" }        /* 判不了 ⇒ 算要人看 */
])] }, { windowSize: 1 });
chk("★ N110：摘要那份分组（`waitItems` 对**本轮 `results`** 取窗）—— clock 单列；agent / gate / **无 `wait` 字段的老记录**进 human",
  wq110.clock.length === 1 && wq110.clock[0].action === "data.chain-step" &&
  wq110.human.length === 3 && wq110.human.every(x => x.action !== "data.chain-step"),
  "clock=" + JSON.stringify(wq110.clock.map(x => x.action)) + " / human=" + JSON.stringify(wq110.human.map(x => x.action)));
chk("★ N110：`--once` 汇总**真的用了它**，且旧口径（自己 filter `deferred||pending` 后一律印「待开闸/待 agent」）不许回潮 —— 静态锁",
  (() => { const s = fs.readFileSync(P("scripts", "loop.js"), "utf8");
    return /waitItems\(\{ rounds: results \}/.test(s) && /在等步骤守卫放行（如未到收盘）/.test(s) &&
      !/待开闸\/待 agent："\s*\+ Array\.from\(new Set\(deferred\)\)/.test(s); })(),
  "（源码里是 `waitItems({rounds: results})` + 两个分组各印一行）");
/* ★ N121：⚠ N110 那一格**只用了 1 轮** ⇒ 漏掉一种真实形态：**同一个动作跨轮**既有老记录（没有 `wait`）
 *   又有新记录（`wait:"clock"`）—— 实测真台账就是这样（第 27–35 轮的 `data.chain-step` 没记 `wait`、
 *   第 36 轮记了 `clock`）⇒ 它**同时**落进 human 与 clock，于是 `attentionItems` 既说「10 个动作**一直没跑**」
 *   又说「20 个只是**在等步骤守卫放行**……不用你管」—— 同一件事两个相反说法，而前者是**吓人**的那一个。 */
const wq121 = LL110.waitItems({ rounds: [
  { n: 9, executed: [{ action: "data.chain-step", status: "pending", detail: "老轮次：没有 wait 字段" }] },
  { n: 10, executed: [{ action: "data.chain-step", status: "pending", wait: "clock", detail: "未到收盘时间" },
    { action: "agent.dossier", status: "pending", wait: "agent", detail: "未配置 --agent-cmd" }] }
] }, { windowSize: 10 });
chk("★ N121：同一个动作跨轮（老记录没 `wait` + 新记录 `clock`）⇒ **只落 clock**，不许同时落进 human 与 clock",
  wq121.clock.length === 1 && wq121.clock[0].action === "data.chain-step" &&
  wq121.human.length === 1 && wq121.human[0].action === "agent.dossier",
  "clock=" + JSON.stringify(wq121.clock.map(x => x.action)) + " / human=" + JSON.stringify(wq121.human.map(x => x.action)));
chk("★ N121（不许放宽）：两桶的 `action` 集合**不相交**，且 clock 只由明确写过 `wait:\"clock\"` 的记录产生",
  (() => {
    const hs = new Set(wq121.human.map(x => x.action)), cs = new Set(wq121.clock.map(x => x.action));
    return Array.from(cs).every(a => !hs.has(a)) && wq121.clock.every(x => x.wait === "clock");
  })(), "human=" + JSON.stringify(Array.from(new Set(wq121.human.map(x => x.action)))));
chk("★ N121：端到端（真台账）—— `--status --json` 的 `waits` / `waitsClock` 两桶动作**不相交**",
  (() => {
    const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--json", "--dir=" + require(P("data_root.js")).DATA], { encoding: "utf8" });
    let j = null; try { j = JSON.parse(String(r.stdout || "")); } catch (e) { j = null; }
    if (!j) return false;
    const hs = new Set((j.waits || []).map(x => x.action)), cs = new Set((j.waitsClock || []).map(x => x.action));
    return Array.from(cs).every(a => !hs.has(a));
  })(), "（真台账那 10 轮的 data.chain-step 是这一格的真实来源）");

/* ---------------- N112. 并发写台账（不加锁）：撞车**并回** + `--merge-conflicts` ----------------
 * 为什么：N52 的策略是"撞车时另存、不覆盖" ⇒ 那些轮次停在 `loop_log.json.conflict-*` 里，而"怎么并回去"
 *   此前**没有工具**（`data/` 又不许手改）⇒ 台账会一直"不完整"（`--status` 会点名，但没有下一步）。
 *   本轮把**并回**做成唯一实现（`loop_ledger.mergeRounds`）：写台账撞车时先并回（我们的轮次改号后追加、
 *   记 `renumberedFrom`），并回不成才退回"另存 + ok:false"；另给一条 `--merge-conflicts`（默认 dry-run）
 *   把停车区的轮次人工并回来。**不加锁**（锁残留会把无人值守永久卡住 —— 那是另一个设计决定）。 */
sec("N112 · 并发写台账：撞车不再等于丢一轮 —— `mergeRounds` 并回 + `--merge-conflicts`（默认 dry-run）");
const LL112 = require(P("src", "core", "loop_ledger.js"));
const R112 = (n, at) => ({ n: n, at: at, phase: "noop", issues: [], executed: [], ledger: { ok: true } });
const m112 = LL112.mergeRounds([R112(1, "T1"), R112(2, "THEIRS")], [R112(1, "T1"), R112(2, "OURS"), R112(9, "T9")]);
chk("★ N112：`mergeRounds` —— 身份（`n@at`）相同的**跳过**、撞号的**改到队尾**并记 `renumberedFrom`、其余按轮号**保序**",
  m112.skipped.length === 1 && m112.added.length === 2 && JSON.stringify(m112.renumbered) === '[{"from":2,"to":3}]' &&
  m112.rounds.map(x => x.at + (x.renumberedFrom != null ? "(←" + x.renumberedFrom + ")" : "")).join(",") === "T1,THEIRS,OURS(←2),T9",
  "added=" + m112.added.length + " / renumbered=" + JSON.stringify(m112.renumbered) + " / 顺序=" + m112.rounds.map(x => x.at).join(","));
chk("★ N112 负向：坏输入不许把台账写坏（`null` / 非对象 / 字符串 ⇒ 忽略；**没有轮号的真轮次**改号并入队尾，不丢）",
  (() => { const r = LL112.mergeRounds([R112(5, "A")], [R112(3, "B"), { at: "C" }, null, "x", 42]);
    return r.rounds.map(x => x.n).join(",") === "3,5,6" && JSON.stringify(r.renumbered) === '[{"from":null,"to":6}]'; })(),
  JSON.stringify(LL112.mergeRounds([R112(5, "A")], [R112(3, "B"), { at: "C" }, null, "x", 42]).rounds.map(x => x.n)));
const tmp112 = fs.mkdtempSync(path.join(os.tmpdir(), "loopmerge112-"));
const d112a = path.join(tmp112, "a"); fs.mkdirSync(d112a, { recursive: true });
fs.writeFileSync(path.join(d112a, "loop_log.json"), JSON.stringify({ version: 1, rounds: [R112(1, "T1"), R112(2, "THEIRS")] }, null, 1), "utf8");
const w112a = LL112.saveLedger(d112a, { version: 1, rounds: [R112(1, "T1"), R112(2, "OURS")] }, {});
chk("★ N112：`saveLedger` 撞车时**先并回** —— `ok:true` + `merged{alien,added,renumbered}`；盘上两个人的轮次都在、**不写侧文件**",
  w112a.ok === true && !!w112a.merged && JSON.stringify(w112a.merged.alien) === "[2]" && w112a.merged.added === 1 &&
  JSON.stringify(w112a.merged.renumbered) === '[{"from":2,"to":3}]' &&
  fs.readFileSync(path.join(d112a, "loop_log.json"), "utf8").indexOf('"at": "THEIRS"') >= 0 &&
  fs.readdirSync(d112a).filter(f => /conflict/.test(f)).length === 0,
  "merged=" + JSON.stringify(w112a.merged) + " / 目录=" + fs.readdirSync(d112a).join("|"));
const d112b = path.join(tmp112, "b"); fs.mkdirSync(d112b, { recursive: true });
fs.writeFileSync(path.join(d112b, "loop_log.json"), JSON.stringify({ version: 1, rounds: [R112(1, "T1"), R112(2, "THEIRS")] }, null, 1), "utf8");
let reads112 = 0;
const flaky112 = Object.assign({}, fs, { readFileSync: (p, enc) => { const s = fs.readFileSync(p, enc);
  if (String(p).indexOf("loop_log.json") >= 0 && ++reads112 === 3) { fs.writeFileSync(p, JSON.stringify({ version: 1, rounds: [R112(1, "T1"), R112(2, "THEIRS"), R112(3, "LATE")] }, null, 1), "utf8"); return fs.readFileSync(p, enc); } return s; } });
const w112b = LL112.saveLedger(d112b, { version: 1, rounds: [R112(1, "T1"), R112(2, "OURS")] }, { fs: flaky112 });
chk("★ N112（防覆盖）：并回**前再读一次** —— 盘上若已不是刚读到的那份（又有人写了）⇒ **不赌**：退回「另存 + ok:false」，盘上**一个别人的轮次都没丢**",
  w112b.ok === false && !!w112b.conflict && fs.existsSync(w112b.conflict) &&
  JSON.parse(fs.readFileSync(path.join(d112b, "loop_log.json"), "utf8")).rounds.map(r => r.at).join(",") === "T1,THEIRS,LATE",
  "ok=" + w112b.ok + " / 侧文件=" + (w112b.conflict ? path.basename(w112b.conflict) : "无") + " / 盘上=" + JSON.parse(fs.readFileSync(path.join(d112b, "loop_log.json"), "utf8")).rounds.map(r => r.at).join(","));
const run112 = (args) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js")].concat(args), { encoding: "utf8", timeout: 120000 });
const txt112 = (r) => String((r.stdout || "") + (r.stderr || ""));
const json112 = (r) => { try { return JSON.parse(String(r.stdout || "").trim()); } catch (e) { return null; } };
const d112c = path.join(tmp112, "c"); fs.mkdirSync(d112c, { recursive: true });
fs.writeFileSync(path.join(d112c, "loop_log.json"), JSON.stringify({ version: 1, rounds: [R112(1, "T1"), R112(2, "T2")] }, null, 1), "utf8");
fs.writeFileSync(path.join(d112c, "loop_log.json.conflict-2026-09-28T00-00-00-000Z"), JSON.stringify({ version: 1, rounds: [R112(2, "T2-ours"), R112(3, "T3-ours")] }, null, 1), "utf8");
const snap112 = () => fs.readdirSync(d112c).sort().map(f => f + ":" + fs.statSync(path.join(d112c, f)).size).join("|");
const before112 = snap112();
const dry112 = txt112(run112(["--merge-conflicts", "--dir=" + d112c])), jdry112 = json112(run112(["--merge-conflicts", "--json", "--dir=" + d112c]));
chk("★ N112（端到端）：`--merge-conflicts` **默认 dry-run 不写盘**（目录逐字节未变）并如实报「将追加 N 轮 + 撞号改号表」",
  snap112() === before112 && /dry-run/.test(dry112) && /撞号改号/.test(dry112) && /2→3/.test(dry112) && !!jdry112 && jdry112.ok === true && jdry112.added === 2,
  "目录未变=" + (snap112() === before112) + " / added=" + (jdry112 && jdry112.added) + " / 报告=" + (dry112.split("\n").filter(l => /将追加/.test(l))[0] || "").trim().slice(0, 80));
const app112 = txt112(run112(["--merge-conflicts", "--apply", "--dir=" + d112c]));
const led112c = JSON.parse(fs.readFileSync(path.join(d112c, "loop_log.json"), "utf8"));
chk("★ N112（端到端）：`--apply` 把留证的轮次并回台账（撞号改号并记 `renumberedFrom`）—— 且**留证文件保留**（不可重生成的现场证据，只由人核对后自己清）",
  /已写回台账/.test(app112) && led112c.rounds.map(r => r.n + "@" + r.at).join(",") === "1@T1,2@T2,3@T2-ours,4@T3-ours" &&
  led112c.rounds[2].renumberedFrom === 2 && fs.readdirSync(d112c).some(f => /conflict/.test(f)),
  "台账=" + led112c.rounds.map(r => r.n + (r.renumberedFrom != null ? "(←" + r.renumberedFrom + ")" : "")).join(","));
fs.writeFileSync(path.join(d112c, "loop_log.json.conflict-2026-09-28T00-00-01-000Z"), "{ 坏 JSON", "utf8");
const bad112 = run112(["--merge-conflicts", "--apply", "--dir=" + d112c]), jbad112 = json112(run112(["--merge-conflicts", "--json", "--dir=" + d112c]));
chk("★ N112 负向：有一份留证**读不出来** ⇒ `--apply` **拒绝执行**（exit 1）、台账一个字节没动（「判不了就不动」）",
  bad112.status === 1 && !!jbad112 && jbad112.ok === false && jbad112.unreadable.length === 1 &&
  JSON.parse(fs.readFileSync(path.join(d112c, "loop_log.json"), "utf8")).rounds.length === 4,
  "exit=" + bad112.status + " / unreadable=" + JSON.stringify(jbad112 && jbad112.unreadable) + " / 台账轮数=" + JSON.parse(fs.readFileSync(path.join(d112c, "loop_log.json"), "utf8")).rounds.length);
try { fs.rmSync(tmp112, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* ---------------- N138. `saveLedger` 的返回键**一个都不许**在重建记录时被丢掉（N112 那一类的通用守卫） ----------------
 * 来历（2026-09-28 自查）：`loop_core.record()` 是**逐字段重建** `result.ledger` 的
 *   （`{ok, error, rounds, firstRound, conflict, alien, merged}`）—— N112 就在这里丢过并回的结果 `merged`，
 *   当时的修法是"**再补一个字段**"，靠一条端到端断言盯着。而同一时刻 `saveLedger` 还返回一个 **`cap`**：
 *   N51 特意让它带上「**真实生效的**上限」，`record()` 下面那行日志也一直在用它讲「台账已达上限 N 轮」
 *   ⇒ **人看面有、机器面没有**（只读 `--json` 的 agent 判不了"这份台账被裁到多少轮"）。
 *   所以本轮不做"再补一个字段"，而是把**不变式**做成守卫：三条返回路径（正常 / 并回 / 撞车另存）的键集
 *   与真跑一轮记录里的键集**两面相等** —— 少一个 = 写进去了读不到；多一个 = 承诺了一个它从不返回的字段。 */
sec("N138 · `saveLedger` 的返回键与真跑记录里的 `ledger` 键**两面相等**（少一个 = 写进去了读不到）");
const LL138 = require(P("src", "core", "loop_ledger.js"));
const R138 = (n, at) => ({ n: n, at: at || "T" + n, phase: "noop", issues: [], executed: [], ledger: { ok: true } });
const tmp138 = fs.mkdtempSync(path.join(os.tmpdir(), "loopact138-"));
const d138a = path.join(tmp138, "a"), d138b = path.join(tmp138, "b");
fs.mkdirSync(d138a, { recursive: true }); fs.mkdirSync(d138b, { recursive: true });
const happy138 = LL138.saveLedger(d138a, { version: 1, rounds: [R138(1)] }, {});                     /* ① 正常写（盘上没人） */
fs.writeFileSync(path.join(d138a, "loop_log.json"), JSON.stringify({ version: 1, rounds: [R138(1), R138(2, "THEIRS")] }, null, 1), "utf8");
const merged138 = LL138.saveLedger(d138a, { version: 1, rounds: [R138(1), R138(2, "OURS")] }, {});    /* ② 并回 */
const seq138 = [{ version: 1, rounds: [R138(1), R138(2, "THEIRS")] }, { version: 1, rounds: [R138(1), R138(2, "THEIRS")] }, { version: 1, rounds: [R138(1), R138(2, "THEIRS"), R138(3, "LATE")] }];
let k138 = 0;
const flaky138 = Object.assign({}, fs, { readFileSync: (p, enc) => String(p).indexOf("loop_log.json") >= 0 ? JSON.stringify(seq138[Math.min(k138++, 2)]) : fs.readFileSync(p, enc) });
fs.writeFileSync(path.join(d138b, "loop_log.json"), JSON.stringify(seq138[0], null, 1), "utf8");
const conflict138 = LL138.saveLedger(d138b, { version: 1, rounds: [R138(1), R138(2, "OURS")] }, { fs: flaky138 });   /* ③ 并回不成 ⇒ 另存 + ok:false */
const shapes138 = { happy: happy138, merged: merged138, conflict: conflict138 };
const union138 = Array.from(new Set(Object.keys(happy138).concat(Object.keys(merged138), Object.keys(conflict138))));
const recKeys138 = Object.keys((await CO.runRound({ root: ROOT, dir: path.join(tmp138, "rec"), probe: false, quiet: true, focus: ["data"], skip: ["data.chain-step"], log: () => { } })).ledger);
chk("★ N138：三条返回路径（正常 / 并回 / 撞车另存）**逐个**都是记录键集的子集，且 N51 的 `cap` 真的在记录里 —— 少一个就是「写进去了读不到」（N112 丢 `merged`、本轮丢 `cap` 都是这一条）",
  conflict138.ok === false && !!conflict138.conflict && recKeys138.indexOf("cap") >= 0 && recKeys138.indexOf("cap") === recKeys138.length - 1 &&
  ["happy", "merged", "conflict"].every(s => Object.keys(shapes138[s]).every(k => recKeys138.indexOf(k) >= 0)),
  "记录键=" + recKeys138.join(",") + " / 三路径并集=" + union138.join(","));
chk("★ N138 负向（守卫不许空转）：记录里的键也**不许比 `saveLedger` 能给的更多** —— 多一个 = 承诺了一个它从不返回的字段（否则「把所有键都写死」就能让上面那条恒真）",
  recKeys138.every(k => union138.indexOf(k) >= 0) && recKeys138.length === union138.length && union138.length >= 8,
  "记录 " + recKeys138.length + " 个 / 三路径并集 " + union138.length + " 个：" + union138.join(","));
try { fs.rmSync(tmp138, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* ---------------- N124. 「已回滚但没有留证记录」既要说**是哪几轮**，也要说清**两面的窗口口径** ----------------
 * 来历（实测 2026-09-28 第 96/97 轮）：`--status` 那句写的是
 *   「另有 1 轮 `已回滚`但**没有留证记录**（多为 N43 之前的轮次）⇒ 那些轮次的改动**取不回**，别在 `loop_botched/` 里找」
 *   —— ① **没有轮号**（想知道是哪一轮只能自己去翻 37 轮台账）；② 括号里是对**成因的猜测**；
 *   ③ 聚合面按 §N58 只数**最近 10 轮** ⇒ 它一句都不说，读的人不知道"为什么上面那行不提这件事"。
 *   实测那一轮是**第 3 轮**（全台账 37 轮），而 `--status --json` 只给一个计数（`rounds` 也只是**条数**）
 *   ⇒ 只读 JSON 的 agent 连"这是新出的还是 §N43 之前的老账"都判不了。
 * ⚠ 这一节**不改计数范围**（全台账口径是 §N93 那张表**有意**排除在"载荷有、聚合面必须收"之外的取舍），
 *   只补两件事：**点名轮号** + 把口径差写在脸上；聚合面那一句同样点名（它在窗口内，轮号就在手上）。 */
sec("N124 · 「已回滚但没有留证记录」要点名轮号，并说清「全台账 vs 最近 10 轮」的两面口径");
const tmp124 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep124-"));
const R124 = (n, over) => Object.assign({ n: n, at: "2026-09-28T00:00:00.000Z", phase: "deferred", issues: [], executed: [],
  counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true } }, over || {});
const REV124 = { git: { reverted: true } };                    /* 回滚了、台账里没有 `botched` ⇒ 无留证记录 */
const mk124 = (dir, revAt) => { fs.mkdirSync(dir, { recursive: true });
  CO.saveLedger(dir, { version: 1, rounds: Array.from({ length: 12 }, (_, i) => R124(i + 1, i + 1 === revAt ? REV124 : {})) }, {}); };
const run124 = (dir, extra) => require("child_process").spawnSync(process.execPath,
  [P("scripts", "loop.js"), "--status", "--dir=" + dir].concat(extra || []), { encoding: "utf8" });
const txt124 = (r) => String((r.stdout || "") + (r.stderr || ""));
const json124 = (r) => { try { return JSON.parse(String(r.stdout || "").trim()); } catch (e) { return null; } };
const revLine124 = (out) => (String(out).split("\n").filter(l => /没有留证记录/.test(l))[0] || "");
/* ① 那一轮在窗口**之外**（第 2 轮 / 全 12 轮）⇒ 明细行必须点名；聚合面**一句都不说**（§N58 的窗口纪律） */
const d124a = path.join(tmp124, "a"); mk124(d124a, 2);
const j124a = json124(run124(d124a, ["--json"])), out124a = txt124(run124(d124a));
chk("★ N124：明细行**点名第几轮**（旧文案只说「多为 N43 之前的轮次」—— 对成因的猜测，读者仍不知道是哪一轮）",
  /另有 1 轮 `已回滚`但\*\*没有留证记录\*\*（第 2 轮）/.test(out124a), revLine124(out124a).trim().slice(0, 130));
chk("★ N124：载荷给出**轮号**（`revertedNoEvidenceRounds`）—— 此前只有计数、而 `rounds` 也只是条数 ⇒ 只读 JSON 的 agent 判不出「新出的 vs 老账」",
  !!j124a && j124a.revertedNoEvidence === 1 && JSON.stringify(j124a.revertedNoEvidenceRounds) === "[2]" &&
  String(j124a.note).indexOf("revertedNoEvidenceRounds") >= 0,
  "count=" + (j124a && j124a.revertedNoEvidence) + " / rounds=" + JSON.stringify(j124a && j124a.revertedNoEvidenceRounds));
chk("★ N124：两面口径差**写在脸上**（明细行点明自己是**全台账**、聚合面只数**最近 10 轮**）—— 否则读者会以为聚合面漏了这件事",
  /全台账/.test(revLine124(out124a)) && /最近 10 轮/.test(revLine124(out124a)));
chk("★ N124 负向：窗口**之外**那一轮**不许**进聚合面（§N58/N93 的有意取舍：全台账计数 > 0 而窗口内为 0 是**设计**，不是遗漏）",
  !!j124a && j124a.needsHuman === (j124a.attention.length > 0) && !(j124a.attention || []).some(x => /没有留证记录/.test(x)),
  "attention=" + JSON.stringify((j124a && j124a.attention) || []));
/* ② 反向（守卫不许空转）：同一形状、那一轮落在窗口**之内**（第 12 轮）⇒ 聚合面**必须**报，且也点名轮号 */
const d124b = path.join(tmp124, "b"); mk124(d124b, 12);
const j124b = json124(run124(d124b, ["--json"])), out124b = txt124(run124(d124b));
chk("★ N124 反向：窗口**之内**的同一形状 ⇒ 聚合面必须报（否则上面那条判据就是恒真的），且同样点名第 12 轮",
  !!j124b && j124b.revertedNoEvidence === 1 && JSON.stringify(j124b.revertedNoEvidenceRounds) === "[12]" &&
  (j124b.attention || []).some(x => /没有留证记录/.test(x) && /第 12 轮/.test(x)) &&
  /另有 1 轮 `已回滚`但\*\*没有留证记录\*\*（第 12 轮）/.test(out124b),
  JSON.stringify((j124b && j124b.attention) || []));
/* ③ 空转反例：没有任何这一形状的台账 ⇒ 那一行不出现、轮号数组为空 */
const d124c = path.join(tmp124, "c"); mk124(d124c, 0);
const j124c = json124(run124(d124c, ["--json"])), out124c = txt124(run124(d124c));
chk("★ N124 负向：台账里没有「回滚了但没留证」的轮次 ⇒ 那一行不出现、轮号数组为空（上面三条不许空转）",
  !!j124c && j124c.revertedNoEvidence === 0 && JSON.stringify(j124c.revertedNoEvidenceRounds) === "[]" && !/没有留证记录/.test(out124c));
try { fs.rmSync(tmp124, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* ---------------- N125. 「哪一轮 failed」必须带上**为什么**（两侧分档 · 几条判据 · 是否回滚 · 失败判据点名） ----------------
 * 来历（实测 2026-09-28 第 96 轮）：`--status` 只说「最近 10 轮里 1 轮 `failed`/`unsafe`（最近第 31 轮）」，
 *   想知道**为什么**只能自己去读 `data/loop_log.json` 的原文（我就是这么干的）。
 * ⚠ 那一轮的 12 条失败判据里 **6 条逐字相同**（同一条 issue 被 6 个动作各记一行）⇒ 预览只有 3 个名额时，
 *   不折叠就会把名额全花在同一句话上。源码侧另有一半修法（`loop_verify.verifyData` 现在按 issue 归组），
 *   但**盘上的老记录改不了** ⇒ 预览必须自己折叠（`foldChecks`，见 `scripts/loop.js`）。 */
sec("N125 · 未过验证的轮次要说清**为什么没过**（代码侧/数据侧 · 几条判据 · 是否回滚 · 失败判据点名）");
const tmp125 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep125-"));
const CK125 = (name, ok, extra) => Object.assign({ name: name, ok: ok, hard: false, detail: "细节：" + name }, extra || {});
const V125 = (over) => Object.assign({ ok: false, codeOk: true, dataOk: false, level: "data", applicable: true, checks: [
  CK125("存档可读天数不减少", true, { hard: true }), CK125("issue 消失：chain.step-lag", false), CK125("issue 消失：chain.step-lag", false),
  CK125("issue 消失：chain.step-lag", false), CK125("产物前进：index", false), CK125("产物前进：events", false)] }, over || {});
const R125 = (n, over) => Object.assign({ n: n, at: "2026-09-28T00:00:00.000Z", phase: "deferred", issues: [], executed: [],
  counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true } }, over || {});
const run125 = (dir, extra) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir].concat(extra || []), { encoding: "utf8" });
const txt125 = (r) => String((r.stdout || "") + (r.stderr || ""));
const json125 = (r) => { try { return JSON.parse(String(r.stdout || "").trim()); } catch (e) { return null; } };
const mk125 = (sub, rounds) => { const d = path.join(tmp125, sub); fs.mkdirSync(d, { recursive: true }); CO.saveLedger(d, { version: 1, rounds: rounds }, {}); return d; };
const d125 = mk125("data", [R125(1), R125(2, { phase: "failed", verify: V125() })]);
const j125 = json125(run125(d125, ["--json"])), out125 = txt125(run125(d125));
chk("★ N125：聚合面那句**带上原因**（数据侧 / 几条没过 / 没有回滚 / 最先没过的是哪一条）—— 旧文案只有「最近第 N 轮」，原因只在台账原文里",
  /最近 2 轮里 1 轮 `failed`\/`unsafe`（最近第 2 轮：数据侧复验未过 5\/6 条判据，代码侧过门 ⇒ \*\*没有回滚\*\*；最先没过「issue 消失：chain\.step-lag」）/.test(out125),
  (out125.split("\n").filter(l => /failed`\/`unsafe/.test(l))[0] || "").trim().slice(0, 170));
chk("★ N125：`--status` 多一段**失败判据逐条点名**（轮号 + 几条没过 + 代码侧有没有回滚），且**同名判据折叠成一行报条数**",
  /未过验证的轮次（最近 10 轮里 1 轮）/.test(out125) && /· 第\s+2 轮\s+failed\s+判据 5\/6 条没过；代码侧过门（未回滚）/.test(out125) &&
  /✗ issue 消失：chain\.step-lag（另有 2 条同名判据）/.test(out125) && /✗ 产物前进：index/.test(out125) && /✗ 产物前进：events/.test(out125),
  (out125.split("\n").filter(l => /✗ |判据 5/.test(l)).join(" ｜ ") || "").trim().slice(0, 210));
chk("★ N125：机器面同源（`failedRounds`）—— `n`/`phase`/`codeOk`/`dataOk`/`failedCount` + 折叠后的判据（`same` 报同名条数），`note` 点过名",
  !!j125 && Array.isArray(j125.failedRounds) && j125.failedRounds.length === 1 &&
  j125.failedRounds[0].n === 2 && j125.failedRounds[0].phase === "failed" && j125.failedRounds[0].codeOk === true &&
  j125.failedRounds[0].dataOk === false && j125.failedRounds[0].failedCount === 5 &&
  j125.failedRounds[0].checks.length === 3 && j125.failedRounds[0].checks[0].same === 3 &&
  j125.failedRounds[0].checks[1].name === "产物前进：index" && String(j125.note).indexOf("failedRounds") >= 0,
  JSON.stringify(j125 && j125.failedRounds));
chk("★ N125 负向：**代码侧没过**的轮次必须说「已回滚」（`codeOk:false`）—— 与数据侧的「没有回滚」是两个不同的处置（守卫不许恒真）",
  (() => { const d = mk125("code", [R125(1, { phase: "failed", verify: V125({ codeOk: false, dataOk: true, level: "code", checks: [CK125("L3 npm run check", false)] }) })]);
    const o = txt125(run125(d)), jj = json125(run125(d, ["--json"]));
    return /：代码侧复验未过 1\/1 条判据，\*\*已回滚\*\*/.test(o) && !!jj && jj.failedRounds[0].codeOk === false; })());
chk("★ N125 负向：没有未过验证的轮次 ⇒ 那段不出现、`failedRounds` 为空（上面三条判据不许空转）",
  (() => { const d = mk125("none", [R125(1, { phase: "verified", verify: { ok: true, codeOk: true, dataOk: true, checks: [CK125("x", true)] } })]);
    const o = txt125(run125(d)), jj = json125(run125(d, ["--json"]));
    return !/未过验证的轮次/.test(o) && !!jj && JSON.stringify(jj.failedRounds) === "[]"; })());
chk("★ N125：窗口纪律不变 —— 落在最近 10 轮**之外**的 `failed` 不进聚合面、也不进 `failedRounds`（§N58；明细段同样不列它）",
  (() => { const rounds = []; for (let i = 1; i <= 12; i++) rounds.push(R125(i, i === 1 ? { phase: "failed", verify: V125() } : {}));
    const d = mk125("old", rounds), jj = json125(run125(d, ["--json"])), o = txt125(run125(d));
    return !!jj && jj.failedRounds.length === 0 && jj.needsHuman === (jj.attention.length > 0) &&
      !(jj.attention || []).some(x => /failed`\/`unsafe/.test(x)) && !/未过验证的轮次/.test(o); })());
try { fs.rmSync(tmp125, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* ---------------- N132. `blocked` 轮次必须进**聚合面**（它此前一个字都不提） ----------------
 * 来历（实测 2026-09-28 第 39–42 轮）：连着 **4** 轮 `blocked`（有 blocker 而**没有可用动作** ⇒ 退出码 **4**、
 *   每轮汇总都写着「需要人来判断」），而 `--status` 的「需要人工确认 N 项」条条是**别的事**（等开闸 / 连续未消），
 *   `needsHuman` 也不会因为它们为真 ⇒ 「我修不了」又一次被说成了「没事」。 */
sec("N132 · `blocked`（有 blocker 而没有可用动作）必须进聚合面，并点名最近那轮的 blocker");
const A58b = require(P("src", "core", "loop_ledger.js")).attentionItems;
const mk132 = (n, over) => Object.assign({ n: n, at: "T" + n, phase: "noop", issues: [], executed: [], ledger: { ok: true } }, over || {});
const f132 = { rounds: [mk132(1), mk132(2, { phase: "blocked", unactionableBlockers: 1, issueDetail: [{ id: "health.error", level: "blocker" }] }),
  mk132(3, { phase: "blocked", unactionableBlockers: 2, issueDetail: [{ id: "gate.red", level: "blocker" }, { id: "health.error", level: "blocker" }] })] };
chk("★ N132：窗口里 2/3 轮 `blocked` ⇒ 聚合面点名**条数 + 最近那轮 + 它的 blocker**（旧实现一个字不提 ⇒ 说成「没事」）",
  (() => { const a = A58b(f132, {}); return a.length === 1 && /最近 3 轮里有 2 轮 `blocked`/.test(a[0]) && /最近第 3 轮/.test(a[0]) &&
    /`gate\.red`\/`health\.error`/.test(a[0]) && /不是收敛/.test(a[0]); })(),
  (A58b(f132, {})[0] || "（没有那一条）").slice(0, 150));
chk("★ N132 负向（守卫不许空转）：窗口里**没有** `blocked` ⇒ 那一条不出现（`deferred`/`verified` 都不是它）",
  A58b({ rounds: [mk132(1, { phase: "deferred" }), mk132(2, { phase: "verified" })] }, {}).length === 0);
chk("★ N132：窗口纪律不变 —— 落在最近 10 轮**之外**的 `blocked` 不进聚合面（§N58；老记录没有 `issueDetail` 时退化为报计数）",
  A58b({ rounds: Array.from({ length: 12 }, (_, i) => mk132(i + 1, i === 0 ? { phase: "blocked", unactionableBlockers: 3 } : {})) }, {}).length === 0 &&
  (() => { const a = A58b({ rounds: [mk132(1, { phase: "blocked", unactionableBlockers: 2 })] }, {});
    return a.length === 1 && /blocker 2 条/.test(a[0]); })());
const tmp132 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep132-"));
const d132 = path.join(tmp132, "d132"); fs.mkdirSync(d132, { recursive: true });
CO.saveLedger(d132, { version: 1, rounds: [mk132(1, { phase: "blocked", unactionableBlockers: 1, issueDetail: [{ id: "health.error", level: "blocker" }] })] }, {});
const out132 = String(run125(d132).stdout || ""), j132 = json125(run125(d132, ["--json"]));
chk("★ N132（端到端，真 CLI）：`--status` 与 `--status --json` 两面都收到它，且它**足够让 `needsHuman` 为真**（这份台账里没有别的要人看的事项）",
  /`blocked`/.test(out132) && /blocker `health\.error`/.test(out132) &&
  !!j132 && (j132.attention || []).some(x => /`blocked`/.test(x)) && j132.needsHuman === true,
  "（人看面含那行 = " + /`blocked`/.test(out132) + "；JSON attention " + ((j132 && j132.attention) || []).length + " 条 / needsHuman " + (j132 && j132.needsHuman) + "）");
try { fs.rmSync(tmp132, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* ---------------- N143. `blocked` 的**成因**：不许把「有动作、只是没做成」说成「没有可用动作」 ----------------
 * 来历（实测 2026-09-28 真台账）：4 轮 `blocked` 里有 **3** 轮（第 39/41/42 轮）`plan` 里**有** `agent.dossier`、
 *   `executed` 全是 `pending/agent` —— 而聚合面印「有 blocker 而**没有可用动作**」，同一份 `--status` 上面那行
 *   却印「最近 10 轮里有 **7** 个动作**一直没跑**（等开闸 / 等 agent）」⇒ **一屏两句话互相打脸**。
 *   而且这句会把人/agent 引向"白名单修不了、只能人写代码"，实际是"等一个能开闸 / 能起 agent 的人"。 */
sec("N143 · `blocked` 那一条要按**台账里的证据**说成因：有计划动作 ⇒ 「一个动作都没做成：N 个在等谁」；计划为空 ⇒ 才是「没有可用动作」");
const pend143 = (wait) => ({ action: "agent.dossier", status: "pending", wait: wait });
const agg143 = (over) => (A58b({ rounds: [mk132(1, Object.assign({ phase: "blocked", unactionableBlockers: 1, issueDetail: [{ id: "health.error", level: "blocker" }] }, over))] }, {})
  .filter(x => /`blocked`/.test(x))[0] || "");
const a143 = agg143({ plan: ["agent.dossier"], executed: [pend143("agent")] });
chk("★ N143：有计划动作、执行全是 `pending/agent` ⇒ 说「**它那一轮一个动作都没做成**：1 个（agent/人工×1）」，**不许**说「没有可用动作」（旧文案与同一屏的「一直没跑」那行互相打脸）",
  /一个动作都没做成/.test(a143) && /1 个（agent\/人工×1）/.test(a143) && !/没有可用动作/.test(a143), a143.slice(0, 160));
chk("★ N143：用**真数据根第 42 轮那个形状**（plan 2 条 / executed 2 条 `pending/agent`）喂同一个判据 —— 也要报「2 个（agent/人工×2）」",
  (() => { const a = agg143({ plan: ["agent.dossier", "agent.dossier"], executed: [pend143("agent"), pend143("agent")] });
    return /2 个（agent\/人工×2）/.test(a) && !/没有可用动作/.test(a); })(),
  agg143({ plan: ["agent.dossier", "agent.dossier"], executed: [pend143("agent"), pend143("agent")] }).slice(0, 140));
chk("★ N143 负向（守卫不许空转）：计划里**一条动作都没有** ⇒ 才是「没有可用动作」，且**不许**说「一个动作都没做成」",
  /没有可用动作/.test(agg143({ plan: [], executed: [] })) && !/一个动作都没做成/.test(agg143({ plan: [], executed: [] })),
  agg143({ plan: [], executed: [] }).slice(0, 140));
/* ★ N189：**第三种成因** —— 起点脏/git 读不到时 R2 把动作从 `plan` 里拿掉（`plan=[]` 而 `droppedByDirty` 非空）⇒ 旧文案算进「没有可用动作」，与同屏下行的「**不是「没有可用动作」**」打脸（实测真台账第 40/44/48 轮：`droppedByDirty` = 2/2/3）。 */
const a189 = agg143({ plan: [], executed: [], droppedByDirty: ["agent.dossier", "agent.dossier"], droppedGitUnsafe: [] });
chk("★ N195：`plan=[]` 但 `droppedByDirty` 非空 ⇒ 必须说「**动作被起点状态挡下**（起点脏 2 **条** / git 读不到 0 **条**）」——⚠ 单位必须写出来：同屏下行说的是「起点脏 2 **轮**」，同一段里两个「起点脏 N」不同量纲会让人（和 agent）读串",
  /被起点状态挡下/.test(a189) && /起点脏 2 条 \/ git 读不到 0 条/.test(a189) && /不是「没有可用动作」/.test(a189) && !/而\*\*没有可用动作\*\*/.test(a189), a189.slice(0, 170));
chk("★ N189/N195：只有 `droppedGitUnsafe` 非空（git 中途读不到）⇒ 同样归「被起点挡下」，且两个计数各自如实（0 条 / 2 条）",
  (() => { const a = agg143({ plan: [], executed: [], droppedByDirty: [], droppedGitUnsafe: ["a", "b"] });
    return /被起点状态挡下/.test(a) && /起点脏 0 条 \/ git 读不到 2 条/.test(a) && !/而\*\*没有可用动作\*\*/.test(a); })());
chk("★ N189（真台账不变量，不依赖生产数据长什么样）：**若**最近一轮 blocked 的 `droppedByDirty|droppedGitUnsafe` 非空 ⇒ 聚合面不许出现旧句「而**没有可用动作**」",
  (() => { let led = null; try { led = require(P("src", "core", "loop_core.js")).loadLedger(require(P("data_root.js")).DATA, { readOnly: true }); } catch (e) { return true; }
    const last = ((led || {}).rounds || []).filter(r => r.phase === "blocked").slice(-1)[0];
    if (!last) return true;   /* 没有 blocked 轮 ⇒ 判不了（不许空转成失败） */
    return !((last.droppedByDirty || []).length + (last.droppedGitUnsafe || []).length) || !/而\*\*没有可用动作\*\*/.test(A58b(led, {}).join(" ")); })());
/* ★ N217：`blocked` 的成因分档必须按**窗口内每一轮**统计（旧文案只印最近那轮的成因 ⇒ 9 轮被全归到一个成因上）。 */
{
  const mk217 = (n, over) => mk132(n, Object.assign({ phase: "blocked", unactionableBlockers: 1 }, over || {})),
    w217 = { plan: ["agent.dossier"], executed: [{ action: "agent.dossier", status: "pending", wait: "agent" }] }, s217 = { plan: [], executed: [], droppedByDirty: ["a.js"] };
  const mix217 = A58b({ rounds: [mk217(1, w217), mk217(2, s217), mk217(3, w217), mk217(4, s217)] }, {}).join(" ");
  chk("★ N217：4 轮 blocked、两种成因各 2 ⇒ 先给**成因分档**（各自点名轮号）再讲最近那一轮",
    /最近 4 轮里有 4 轮 `blocked`/.test(mix217) && /成因分档：/.test(mix217) && /起点状态挡下 2 轮（第 2、4）/.test(mix217) && /等待型动作[^；]*2 轮（第 1、3）/.test(mix217), mix217.slice(0, 210));
  const all217 = A58b({ rounds: [1, 2, 3, 4].map(n => mk217(n, s217)) }, {}).join(" ");
  chk("★ N217 负向（守卫不许空转）：4 轮**全**起点挡下 ⇒ 分档里不许再出现「等待型动作」（不是照抄上一句）",
    /起点状态挡下 4 轮（第 1、2、3、4）/.test(all217) && !/等待型动作/.test(all217), all217.slice(0, 170));
}
chk("★ N143：老记录（`executed` 有 `pending` 但**没写 `wait`**）⇒ 只许说「台账没记在等谁」，**不许猜**成某一个闸门（`wait` 是 N105 才如实记的）",  (() => { const a = agg143({ plan: ["agent.dossier"], executed: [{ action: "agent.dossier", status: "pending" }] });
    return /台账没记在等谁×1/.test(a) && !/agent\/人工|开闸|时钟/.test(a); })(),
  agg143({ plan: ["agent.dossier"], executed: [{ action: "agent.dossier", status: "pending" }] }).slice(0, 160));
chk("★ N152：**混着几种成因**时不许把 N 个全说成在等某一种 —— 12 个「预算不足」（`wait:\"clock\"`）+ 1 个「等开闸」要报成「13 个（时钟/自愈类×12 · 开闸×1）」",
  (() => { const a = agg143({ plan: ["x"], executed: Array.from({ length: 12 }, () => ({ action: "x", status: "skipped", wait: "clock" })).concat([{ action: "x", status: "deferred", wait: "gate" }]) });
    return /13 个（时钟\/自愈类×12 · 开闸×1）/.test(a) && !/13 个在等/.test(a); })(),
  agg143({ plan: ["x"], executed: Array.from({ length: 12 }, () => ({ action: "x", status: "skipped", wait: "clock" })).concat([{ action: "x", status: "deferred", wait: "gate" }]) }).slice(0, 170));
chk("★ N152（动作层）：**预算不足**导致的跳过要记 `wait:\"clock\"`（会自己好那类）—— 旧实现不记 `wait` ⇒ 它被算进「要人决定」，无人值守会为一件「下一轮就好」的事被叫起来",
  (() => { const AC = require(P("src", "core", "loop_act.js"));
    const r = AC.executeOne({ action: "data.chain-step", args: { step: "bars" }, why: "x" },
      { root: ".", dir: ".", run: () => ({ code: 0, out: "" }), log: () => { }, budget: { leftMs: () => 1000 } });
    return r.status === "skipped" && r.wait === "clock" && /预算不足 1 分钟/.test(String(r.detail)) && /会自己好/.test(String(r.detail)); })(),
  "（`leftMs()=1000` ⇒ status=skipped / wait=clock）");
const tmp143 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep143-"));
const d143 = path.join(tmp143, "d143"); fs.mkdirSync(d143, { recursive: true });
CO.saveLedger(d143, { version: 1, rounds: [mk132(1, { phase: "blocked", plan: ["agent.dossier"], executed: [pend143("agent")],
  unactionableBlockers: 1, issueDetail: [{ id: "health.error", level: "blocker" }] })] }, {});
const out143 = String(run125(d143).stdout || ""), j143 = json125(run125(d143, ["--json"]));
chk("★ N143（端到端，真 CLI）：人看面与 `--json` 的 `attention[]` **两面同源** —— 都带上「一个动作都没做成：… 等 agent/人工」，且**都不出现**「没有可用动作」",
  /一个动作都没做成/.test(out143) && !/没有可用动作/.test(out143) &&
  !!j143 && (j143.attention || []).some(x => /一个动作都没做成/.test(x)) && !(j143.attention || []).some(x => /没有可用动作/.test(x)),
  "人看面含「都没做成」=" + /一个动作都没做成/.test(out143) + " / 人看面含旧句=" + /没有可用动作/.test(out143) +
    " / JSON attention " + ((j143 && j143.attention) || []).length + " 条");
try { fs.rmSync(tmp143, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
chk("★ N143（单轮汇总那句也改了）：`scripts/loop.js` 的 `blocked` 汇总行不许再印「没有可用动作」（它说的是「这一轮」），且写着「没有做成任何动作」",
  (() => { const line = (fs.readFileSync(P("scripts", "loop.js"), "utf8").split("\n").filter(l => /轮 `blocked`/.test(l))[0] || "");
    return /没有做成任何动作/.test(line) && !/没有可用动作/.test(line); })(),
  "（汇总行改成「没有做成任何动作」 ⇒ 与 --help / 台账口径一致）");

sec("N144 · 数据根里的**环路留证存量**（隔离副本 / 形状留证 / 中间文件 / 并发留证 / 锁）必须看得见");
/* 来历（实测 2026-09-28）：临时根里放一份 `loop_log.json.corrupt-*`、一份 `.tmp`、一份 `.shape-*` ——
 *   `--status`（人看 + JSON）与 `cleanup.js` **一个字都没有**（本仓对 `backups/` 正是用"判据碰不到的字节"
 *   批评这一类），而它们与 `loop_botched/` 同级：都是**不可重生成**的现场。 */
const LL144 = require(P("src", "core", "loop_ledger.js"));
const run144 = (args) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js")].concat(args), { encoding: "utf8", timeout: 180000 });
const txt144 = (r) => String((r.stdout || "") + (r.stderr || ""));
const jsn144 = (r) => { try { return JSON.parse(String(r.stdout || "").trim()); } catch (e) { return null; } };
const tmp144 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep144-"));
const d144 = path.join(tmp144, "d144"), clean144 = path.join(tmp144, "clean"), d144b = path.join(tmp144, "d144b");
fs.mkdirSync(d144, { recursive: true }); fs.mkdirSync(clean144, { recursive: true }); fs.mkdirSync(d144b, { recursive: true });
/* ⚠ 台账要**非空**：`{}`（0 轮）会走 N59 的"空台账先返回"分支 ⇒ 下面那些证据行根本到不了（第一版就是这么红的），
 *   而且"没记 dir 的空台账"本身会进 `attention` ⇒ 负向那条也跟着红。 */
const mkLed144 = (d) => CO.saveLedger(d, { version: 1, rounds: [Object.assign({ dir: d }, mk132(1))] }, {});
mkLed144(d144); mkLed144(d144b); mkLed144(clean144);   /* ⚠ 干净那份也要有台账：没有台账会走"空台账先返回"⇒ 证据行到不了（第二版就是这么红的） */
/* ⚠ 留证文件必须在**写台账之后**造：`saveLedger` 自己会用 `loop_log.json.tmp` 再改名（第一版把 `.tmp` 先造好，
 *   结果被它吃掉 ⇒ 扫描器只数到 4 类）。 */
["loop_log.json.corrupt-2026-09-01T00-00-00-000Z", "loop_log.json.shapes-bad",
  "loop_log.json.tmp", "loop_log.json.conflict-2026-09-01T00-00-00-000Z", "loop.lock"].forEach(f => fs.writeFileSync(path.join(d144, f), "{}", "utf8"));
fs.writeFileSync(path.join(d144, "picks_log.json"), "{}", "utf8");       /* 无关文件：**不许**被算成留证 */
fs.writeFileSync(path.join(d144, "unrelated.txt"), "x", "utf8");
/* ⚠ 负向那份**不带 `.conflict-*`**：并发留证**本来就该**进 `attention`（N112，"台账因此缺了几轮"）——
 *   拿它去验"留证不许喊人"会验错对象（第一版就是）。 */
["loop_log.json.corrupt-2026-09-01T00-00-00-000Z", "loop_log.json.shapes-bad", "loop_log.json.tmp"].forEach(f => fs.writeFileSync(path.join(d144b, f), "{}", "utf8"));
const ev144 = LL144.rootEvidenceFacts(d144);
chk("★ N144（扫描器）：五类都认（各 1 份）而**无关文件一个都不算**；`kinds` 正好这五个键、`bytes` > 0",
  Object.keys(ev144.kinds).sort().join(",") === "conflict,corrupt,lock,shape,tmp" && ev144.files.length === 5 &&
  ev144.bytes > 0 && !ev144.error && !ev144.files.some(f => /picks_log|unrelated/.test(f.name)),
  JSON.stringify(ev144.kinds) + " / files=" + ev144.files.length + " / bytes=" + ev144.bytes);
const st144 = txt144(run144(["--status", "--dir=" + d144])), j144 = jsn144(run144(["--status", "--json", "--dir=" + d144]));
chk("★ N144（端到端，真 CLI）：人看面印出「数据根留证：5 份」并点名五类；`--json` 的 `rootEvidence` 与它**同源**（kinds 五个键、files 5 条）",
  /数据根留证：5 份/.test(st144) && /corrupt 1/.test(st144) && /tmp 1/.test(st144) && /shape 1/.test(st144) && /lock 1/.test(st144) &&
  !!j144 && (j144.rootEvidence.files || []).length === 5 && Object.keys(j144.rootEvidence.kinds).sort().join(",") === "conflict,corrupt,lock,shape,tmp",
  "人看含那行=" + /数据根留证：5 份/.test(st144) + " / JSON files=" + ((j144 && j144.rootEvidence.files) || []).length);
const stC144 = txt144(run144(["--status", "--dir=" + clean144])), jC144 = jsn144(run144(["--status", "--json", "--dir=" + clean144]));
const jB144 = jsn144(run144(["--status", "--json", "--dir=" + d144b])), stB144 = txt144(run144(["--status", "--dir=" + d144b]));
chk("★ N144 负向（不许每轮喊人 + 干净根不许恒真）：只有 `corrupt`/`shape`/`tmp` 时 `attention` **一条都不加**、`needsHuman` 仍为 false；干净根那一行说「0 份（没有）」且 `kinds` 为空",
  !!jB144 && (jB144.attention || []).length === 0 && jB144.needsHuman === false && /数据根留证：3 份/.test(stB144) &&
  /数据根留证：0 份/.test(stC144) && /（没有）/.test(stC144) && !!jC144 && JSON.stringify(jC144.rootEvidence.kinds) === "{}",
  "只有三类留证 ⇒ attention " + ((jB144 && jB144.attention) || []).length + " 条 / needsHuman " + (jB144 && jB144.needsHuman) + "（干净根 ⇒ 0 份 /（没有））");
try { fs.rmSync(tmp144, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N146 · 扫描器认的名字必须**来自真写入器**（N144 那一版认的是我自己编的 `.shape-*` ⇒ 形状留证永远数不到）");
/* 来历（2026-09-28 自查 N144）：`rootEvidenceFacts` 的 shape 那一行写的是 `/^loop_log\.json\.shape-/`，
 *   而真写入器（`loop_ledger.loadLedger`）写的是**固定名** `.shapes-bad` ⇒ 这一类在清单里**永远为 0**；
 *   更糟的是当时的守卫用**自己编的文件名**铺夹具 ⇒ 它绿着，而现实没被覆盖（"守卫被自造夹具喂饱"）。
 *   修法不是改个正则就完 —— 判据改成：**让真写入器先写，再问扫描器认不认它写出来的那个名字**。 */
const tmp146 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep146-"));
const dW146 = path.join(tmp146, "w"); fs.mkdirSync(dW146, { recursive: true });
fs.writeFileSync(path.join(dW146, "loop_log.json"), "{ 这不是 JSON", "utf8");
const ledC146 = LL144.loadLedger(dW146, {});                       /* ① 真坏台账 ⇒ 真改名成 `.corrupt-<ts>` */
fs.writeFileSync(path.join(dW146, "loop_log.json"), JSON.stringify({ version: 1, rounds: [{ n: 1, at: "T1", phase: "noop", issues: "坏掉了", executed: [] }] }), "utf8");
const ledS146 = LL144.loadLedger(dW146, {});                       /* ② 真坏形状 ⇒ 真另存成 `.shapes-bad` */
fs.writeFileSync(path.join(dW146, "loop_log.json.tmp"), "{}", "utf8");   /* ③ 中间文件：成功路径上留不下（这里直接摆一个）
                                                                          *    ⇒ 它没有"真写入器"可喂，判据只核另外两类是**真的**产出的 */
const evW146 = LL144.rootEvidenceFacts(dW146);
chk("★ N146：真写入器产出的三类留证，扫描器**逐个都要认**（用写入器自己返回的路径做靶子 —— 名字对不上就红，不许再拿自造名字喂它）",
  !!ledC146.quarantined && !!ledS146.shapeEvidence &&
  evW146.files.some(f => f.kind === "corrupt" && f.name === path.basename(ledC146.quarantined)) &&
  evW146.files.some(f => f.kind === "shape" && f.name === path.basename(ledS146.shapeEvidence)) &&
  evW146.files.some(f => f.kind === "tmp" && f.name === "loop_log.json.tmp") &&
  Object.keys(evW146.kinds).sort().join(",") === "corrupt,shape,tmp",
  "写入器写出：" + path.basename(ledC146.quarantined) + " / " + path.basename(ledS146.shapeEvidence) + " / loop_log.json.tmp ⇒ 扫描器 " + JSON.stringify(evW146.kinds));
chk("★ N146 负向（名称不许再被编出来）：用编出来的 `.shape-<ts>` 反查必须**不**命中（即「再编一个名字」不会静默通过）—— 真名是 `.shapes-bad`",
  (() => { const ev = LL144.rootEvidenceFacts(dW146);
    const fake = path.join(tmp146, "fake"); fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "loop_log.json.shape-2026-09-01T00-00-00-000Z"), "{}", "utf8");
    return (LL144.rootEvidenceFacts(fake).files || []).length === 0 && ev.files.length === 3; })(),
  "编出来的 `.shape-<ts>` 不算留证（真名是 `.shapes-bad`）");
try { fs.rmSync(tmp146, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* ---------------- N137. `--merge-conflicts --apply` 会写台账 ⇒ 它必须和真跑一样互斥 ----------------
 * 来历（2026-09-28 自查）：三处代码注释/人看提示/文档都写着「`--merge-conflicts` 只看不写 ⇒ 不取锁」，
 *   而它自己的 `--apply` 那一步就是 `saveLedger`（真写盘）。同一句话对**其中一条路径**成立、对另一条不成立，
 *   正是本仓反复抓的那类缺陷（N133 的「只挂在 `npm run loop:a4` 上」同族）。N112 当年"不敢加锁"的理由是
 *   "锁残留会把无人值守永久卡住"，而 N127 已把锁做成 **pid 死了就自愈接手** ⇒ 那个理由不再成立，
 *   留下的是一个真竞态：真跑实例正处在"读台账 → 派生动作 → 写台账"中间时，并回把自己那份快照写回去。 */
sec("N137 · `--merge-conflicts --apply` 会写台账 ⇒ 取并发锁（有人在跑就拒并回）；dry-run 仍不受限");
const LK137 = require(P("src", "core", "loop_lock.js"));
const R137 = (n, at) => ({ n: n, at: at, phase: "noop", issues: [], executed: [], ledger: { ok: true } });
const tmp137 = fs.mkdtempSync(path.join(os.tmpdir(), "loopmc137-"));
const mk137 = (sub, rounds, lock) => {
  const d = path.join(tmp137, sub); fs.mkdirSync(d, { recursive: true });
  CO.saveLedger(d, { version: 1, rounds: rounds }, {});
  fs.writeFileSync(path.join(d, "loop_log.json.conflict-2026-09-28T00-00-00-000Z"),
    JSON.stringify({ version: 1, rounds: [R137(3, "T3-ours")] }), "utf8");
  if (lock) fs.writeFileSync(path.join(d, LK137.LOCK_NAME), lock, "utf8");
  return d;
};
const run137 = (args) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js")].concat(args), { encoding: "utf8", timeout: 120000 });
const jsn137 = (r) => { try { return JSON.parse(String(r.stdout || "").trim()); } catch (e) { return null; } };
const snap137 = (d) => fs.readdirSync(d).sort().map(f => f + ":" + fs.statSync(path.join(d, f)).size).join("|");
const led137 = (d) => { try { return JSON.parse(fs.readFileSync(path.join(d, "loop_log.json"), "utf8")).rounds.map(r => r.n).join(","); } catch (e) { return "读不出来"; } };
const lockAt137 = (d) => path.join(d, LK137.LOCK_NAME);
const LIVE137 = JSON.stringify({ pid: process.pid, host: require("os").hostname(), startedAt: "2026-09-28T10:00:00.000Z", heartbeatAt: "2026-09-28T10:05:00.000Z", round: 7 });
const d137live = mk137("live", [R137(1, "T1"), R137(2, "T2")], LIVE137);
const before137 = snap137(d137live);
const o137live = run137(["--merge-conflicts", "--apply", "--dir=" + d137live]);
const j137live = jsn137(run137(["--merge-conflicts", "--apply", "--json", "--dir=" + d137live]));
chk("★ N137（端到端，真 CLI）：持有者 pid **还活着** ⇒ `--apply` **拒绝并回**（exit 4 = blocked）、台账与目录**一个字节没动**、**那把锁没被删**，并点名持有者",
  o137live.status === 4 && !!j137live && j137live.ok === false && j137live.lockTaken === false && j137live.applied === false &&
  /正在跑/.test(String(j137live.error)) && String(j137live.error).indexOf("pid " + process.pid) >= 0 &&
  led137(d137live) === "1,2" && snap137(d137live) === before137 && fs.existsSync(lockAt137(d137live)),
  "exit=" + o137live.status + " / 台账=" + led137(d137live) + " / 目录未变=" + (snap137(d137live) === before137) + " / 锁还在=" + fs.existsSync(lockAt137(d137live)));
chk("★ N137：同一把活锁下 **dry-run 照跑**（锁只挡「写盘」那一步，用户明确要求 dry 不受限）—— 且它**一个锁文件都不建**",
  (() => { const b = snap137(d137live), r = run137(["--merge-conflicts", "--dir=" + d137live]);
    return r.status === 0 && /将追加 1 轮/.test(String(r.stdout)) && snap137(d137live) === b; })(),
  "（dry-run 报「将追加 1 轮」且目录逐字节未变）");
const d137clean = mk137("clean", [R137(1, "T1"), R137(2, "T2")], null);
const o137clean = run137(["--merge-conflicts", "--apply", "--dir=" + d137clean]);
const d137json = mk137("json", [R137(1, "T1"), R137(2, "T2")], null);
const j137clean = jsn137(run137(["--merge-conflicts", "--apply", "--json", "--dir=" + d137json]));
chk("★ N137 负向（守卫不许空转）：**没有锁**时照旧真并回（1,2 → 1,2,3），`lockTaken:true`、`lockNote:null`，且**跑完不留锁文件**（否则下一轮会被自己的残留挡住）",
  o137clean.status === 0 && led137(d137clean) === "1,2,3" && !fs.existsSync(lockAt137(d137clean)) &&
  fs.readdirSync(d137clean).some(f => /conflict/.test(f)) && !!j137clean && j137clean.applied === true && j137clean.lockTaken === true && j137clean.lockNote === null &&
  led137(d137json) === "1,2,3" && !fs.existsSync(lockAt137(d137json)),
  "exit=" + o137clean.status + " / 台账=" + led137(d137clean) + " / 锁残留=" + fs.existsSync(lockAt137(d137clean)) + " / applied=" + (j137clean && j137clean.applied));
const d137dead = mk137("dead", [R137(1, "T1"), R137(2, "T2")],
  JSON.stringify({ pid: 999999, host: require("os").hostname(), startedAt: "S", heartbeatAt: "H", round: 9 }));
const o137dead = run137(["--merge-conflicts", "--apply", "--dir=" + d137dead]);
chk("★ N137：持有者 pid **已不在** ⇒ **自愈接手**并真并回（「接手了一把陈旧锁」如实印出），跑完锁消失（N127 的自愈语义在这里同样成立）",
  o137dead.status === 0 && led137(d137dead) === "1,2,3" && /陈旧锁/.test(String(o137dead.stdout)) && /自愈接手/.test(String(o137dead.stdout)) && !fs.existsSync(lockAt137(d137dead)),
  "exit=" + o137dead.status + " / 台账=" + led137(d137dead) + " / 锁已放=" + !fs.existsSync(lockAt137(d137dead)));
const d137force = mk137("force", [R137(1, "T1"), R137(2, "T2")], LIVE137);
const o137force = run137(["--merge-conflicts", "--apply", "--break-lock", "--dir=" + d137force]);
chk("★ N137：活锁 + 显式 `--break-lock` ⇒ 真并回（人明确要求接手那条路必须存在，否则一把判不了的锁会永久挡住并回）",
  o137force.status === 0 && led137(d137force) === "1,2,3" && /显式/.test(String(o137force.stdout)) && !fs.existsSync(lockAt137(d137force)),
  "exit=" + o137force.status + " / 台账=" + led137(d137force) + " / 锁已放=" + !fs.existsSync(lockAt137(d137force)));
const d137bad = mk137("bad", [R137(1, "T1"), R137(2, "T2")], "{ 坏 JSON");
const o137bad = run137(["--merge-conflicts", "--apply", "--dir=" + d137bad]), j137bad = jsn137(run137(["--merge-conflicts", "--apply", "--json", "--dir=" + d137bad]));
chk("★ N137：锁文件**读不出来** ⇒ **判不了就不动**（exit 4、台账未动、锁未被删），并指路 `--break-lock`；`--json` 面仍是一个可直接 parse 的文档（N97 的纪律）",
  o137bad.status === 4 && !!j137bad && j137bad.ok === false && String(j137bad.error).indexOf("break-lock") >= 0 &&
  led137(d137bad) === "1,2" && fs.existsSync(lockAt137(d137bad)) && /break-lock/.test(String(o137bad.stdout)),
  "exit=" + o137bad.status + " / 台账=" + led137(d137bad) + " / 锁还在=" + fs.existsSync(lockAt137(d137bad)));
try { fs.rmSync(tmp137, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
