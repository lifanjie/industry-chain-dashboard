/* =============================================================================
 * test_loop_ledger_facts.js — 环路**台账事实**的对外契约：`--status` / `--status --json` 从盘上读到的
 *   每一件事实（留证在不在 / 坏字段 / 证据包 / 写失败 / 隔离 / 陈旧 / 根不一致 / 并发留证 / 聚合面）
 *   都必须说得准，并且与人看的那一面、与**磁盘**对得上。
 *
 * 为什么单列一套（2026-09-28，N99）：这些小节原本住在 `test/test_loop_cli.js` 里，而那一套涨到
 *   **794 行**、离 lint 对新文件的 800 硬上限只剩 **6 行** ⇒ 任何新的 CLI 判据都**无处可放**。
 *   lint 的指引是"热点文件只许拆分、不许加长"（本仓已按这条拆过三次套件、两次模块），于是照办。
 *   切法按**同一类机制**：这一套管"从盘上读到的事实"，CLI 那套管"命令面本身"（参数 / 退出码 / JSON 面 /
 *   视图同源 / `--quiet` / `--dry` 红线）。
 *   ⚠ **只搬不移除**：那些断言逐字节照搬（只重编号节标题），站点与运行期项数不许掉。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · 台账事实契约（留证 / 坏字段 / 证据包 / 并发 / 聚合面）");
const chk = H.chk, sec = H.sec;

const run = (args) => spawnSync(process.execPath, [P("scripts", "loop.js")].concat(args), { encoding: "utf8", timeout: 120000 });
const txt = (r) => String((r.stdout || "") + (r.stderr || ""));
const parseJson = (s) => { try { return JSON.parse(String(s || "").trim()); } catch (e) { return null; } };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopledger-"));
/* ⚠ 与 `test_loop_cli.js` §7 里那个**同名同实现**（那里测"`--dry` 不写文件"，这里测"读命令不写文件"）：
 *   它是"把一棵目录树的快照逐字记下来"的通用工具，不是"同一条规则的第二个实现"——判据不同、口径相同。 */
const snapTree = (dir) => { const out = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); out.push(path.relative(dir, p) + (e.isDirectory() ? "/" : ":" + fs.statSync(p).size)); if (e.isDirectory()) walk(p); } })(dir); return out.sort(); };


/* ---------------- 1. 留证事实：机器面必须指得到文件，并与「人看的那面」「磁盘」对上 ---------------- */
sec("1. `--status --json` 的留证字段要能**指到文件**（回滚 patch 在不在 / 形状不对的原件路径 / 没写成的轮号）");
const dEv = path.join(tmp, "data-ev"), EV = []; fs.mkdirSync(path.join(dEv, "loop_botched"), { recursive: true });
for (let n = 1; n <= 12; n++) {
  const r = { n, at: "2026-09-28T0" + (n % 10) + ":00:00Z", phase: n === 11 ? "failed" : (n === 12 ? "unsafe" : "nochange"), issues: [{ id: "flow.carried", level: "info" }], executed: [], verify: { applicable: false } };
  if (n >= 4) r.issueDetail = [{ id: "flow.carried", level: "info" }];            /* ⇒ detailFrom=4 */
  if (n === 5) r.ledger = { ok: false, error: "ENOSPC" };                          /* ⇒ 台账未写成（最近 10 轮内） */
  if (n === 6) { r.botched = { ok: true, patch: path.join(dEv, "loop_botched", "round-6.patch"), bytes: 1234 }; r.git = { sha: "aaaabbbb", reverted: true }; }
  if (n === 7) { r.botched = { ok: true, patch: path.join(dEv, "loop_botched", "round-7.patch"), bytes: 99, untracked: 2 }; r.git = { sha: "ccccdddd", reverted: true }; }
  if (n === 8) { r.botched = { ok: false, error: "磁盘满" }; r.git = { sha: "eeeeffff", reverted: true }; }
  if (n === 9) r.git = { sha: "11223344", reverted: true };                        /* 回滚了但没留证 */
  if (n >= 11) r.executed = [{ action: "agent.dossier", status: n === 11 ? "pending" : "deferred", detail: "未配置 --agent-cmd" }];
  EV.push(r);
}
fs.writeFileSync(path.join(dEv, "loop_log.json"), JSON.stringify({ version: 1, detailFrom: 4, firstRound: 1, rounds: EV }, null, 1), "utf8");
fs.writeFileSync(path.join(dEv, "loop_botched", "round-6.patch"), "diff --git a/x b/x\n", "utf8");   /* 第 6 轮：在 */
fs.writeFileSync(path.join(dEv, "loop_log.json.conflict-20260928T010000.json"), "{}", "utf8");        /* 并发留证 1 份 */
const evH = txt(run(["--status", "--dir=" + dEv])), evJ = parseJson(run(["--status", "--json", "--dir=" + dEv]).stdout);
const evRb = (evJ && evJ.rollback) || [], evTag = evRb.map(f => f.n + ":" + (f.ok ? (f.exists ? "在" : "丢") : "失败"));
chk("★ N63：`rollback` 逐条与**磁盘**对上（在 / 丢 / 留证失败三类各一），且人看的那面说同样的话 —— 此前机器面**一个字段都没有**（agent 只好猜那几份 patch 还在不在）",
  !!evJ && JSON.stringify(evTag) === JSON.stringify(["6:在", "7:丢", "8:失败"]) && evRb.filter(f => f.exists).length === 1 &&
  (evH.match(/文件\*\*还在\*\*：/g) || []).length === 1 && (evH.match(/⚠ \*\*文件已不在\*\*（台账记的路径：/g) || []).length === 1 &&
  evRb.find(f => !f.ok).patch === null && /git apply/.test(evH),
  "JSON=" + JSON.stringify(evTag) + " / 人看 还在=" + (evH.match(/文件\*\*还在\*\*：/g) || []).length + " 已不在=" + (evH.match(/⚠ \*\*文件已不在\*\*（台账记的路径：/g) || []).length);
chk("★ N63：`ledgerNotWritten` / `revertedNoEvidence` / `conflicts` / `waits` / `detailFrom` 与**同一份台账的人看视图**同数同值（两个视图不许各说各话）",
  !!evJ && JSON.stringify(evJ.ledgerNotWritten) === JSON.stringify([5]) && evJ.revertedNoEvidence === 1 && evJ.conflicts.length === 1 &&
  evJ.waits.length === 2 && evJ.detailFrom === 4 &&
  /台账未写成/.test(evH) && /另有 1 轮/.test(evH) && /有 1 份\*\*并发留证/.test(evH) && /`issueDetail` 自第 4 轮起/.test(evH) &&
  /* ★ N172：这一条从"对字面量"改成**对数字**（人看那行的条目数 == `--json` 的 `waits.length`）——
   *   文案一改（旧写法「一直没跑**（2 个」）它就红，而它本来要守的是"两个视图同数"这件事。 */
  (() => { const m = /有动作\*\*一直没跑\*\*：(\d+) 轮 \/ (\d+) 个\*\*动作·轮次\*\*条目/.exec(evH); return !!m && Number(m[2]) === evJ.waits.length; })(),
  "JSON=" + JSON.stringify({ nw: evJ && evJ.ledgerNotWritten, rev: evJ && evJ.revertedNoEvidence, cf: evJ && evJ.conflicts.length, w: evJ && evJ.waits.length, df: evJ && evJ.detailFrom }) +
    " / 人看那行=" + ((/有动作\*\*一直没跑\*\*[^\n]*/.exec(evH) || [""])[0]).slice(0, 80));
const dBad = path.join(tmp, "data-shape"); fs.mkdirSync(dBad, { recursive: true });
const badLedText = JSON.stringify({ version: 1, rounds: [{ n: 1, at: "2026-09-28T01:00:00Z", phase: "nochange", issues: "坏掉了", executed: [] }] });
fs.writeFileSync(path.join(dBad, "loop_log.json"), badLedText, "utf8");
/* ★ N81 之后 `--status` 是只读的、不会自己去写副本 ⇒ 这里**预置**一份内容相同的副本（= "那份就是这一份台账"）。 */
fs.writeFileSync(path.join(dBad, "loop_log.json.shapes-bad"), badLedText, "utf8");
const badH = txt(run(["--status", "--dir=" + dBad])), badJ = parseJson(run(["--status", "--json", "--dir=" + dBad]).stdout);
chk("★ N63：形状不对的台账 ⇒ 机器面给出 `shapeEvidence` 路径，且**那个文件真的在磁盘上**（人看的那面报同一个文件名）",
  !!badJ && badJ.badRounds === 1 && typeof badJ.shapeEvidence === "string" && fs.existsSync(badJ.shapeEvidence) &&
  /形状不对/.test(badH) && badH.indexOf(path.basename(badJ.shapeEvidence)) >= 0,
  "badRounds=" + (badJ && badJ.badRounds) + " / shapeEvidence=" + (badJ && badJ.shapeEvidence));


/* ---------------- 2. 坏字段不许被印成一句看着像话的话（N31 只修了 issues/executed 两个字段） ---------------- */
sec("2. **可解析但字段坏掉**的台账：轮号坏 / `at` 在未来 / `action` 缺失 ⇒ 不许印 `undefined`/`null`/负数年龄");
let seq9 = 0;
const mkLed = (rounds) => { const d = path.join(tmp, "d9-" + (++seq9)); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, rounds }), "utf8"); return d; };
const PAST9 = new Date(Date.now() - 3600000).toISOString();   /* ⚠ 别写死日期：写死的"过去"会随时间变成未来（本轮守卫自己先踩了一次） */
const BAD9 = [
  ["缺 n", [{ at: PAST9, phase: "noop", issues: [], executed: [] }]],
  ["n 是 null", [{ n: null, at: PAST9, phase: "noop", issues: [], executed: [] }]],
  ["n 是字符串 3", [{ n: "3", at: PAST9, phase: "noop", issues: [], executed: [] }]],
  ["at 在未来", [{ n: 1, at: "2099-01-01T00:00:00Z", phase: "noop", issues: [], executed: [] }]],
  ["executed 缺 action", [{ n: 1, at: PAST9, phase: "noop", issues: [], executed: [{ status: "pending" }] }]],
  ["verify 是字符串", [{ n: 1, at: PAST9, phase: "noop", issues: [], executed: [], verify: "ok" }]],
  ["phase 是对象", [{ n: 1, at: PAST9, phase: { x: 1 }, issues: [], executed: [] }]]
];
const bad9 = BAD9.map(([t, rounds]) => { const d = mkLed(rounds), h = run(["--status", "--dir=" + d]); return { t, st: h.status, s: txt(h), j: parseJson(run(["--status", "--json", "--dir=" + d]).stdout) }; });
const DIRTY = /undefined|null|NaN|\[object Object\]|-[\d.]+ ?(小时|天)前/;
chk("★ N64：七种坏字段下 `--status` 都 exit 0，且**不许**出现 `undefined`/`null`/`NaN`/`[object Object]`、**不许**出现负数年龄（旧实现实测印「第 undefined 轮」「最近一轮：第 undefined 轮，-2284.9 小时前」）",
  bad9.every(x => x.st === 0) && bad9.every(x => !DIRTY.test(x.s)),
  bad9.filter(x => DIRTY.test(x.s)).map(x => x.t).join(" / ") || (bad9.length + " 组干净：exit " + bad9.map(x => x.st).join(",")));
const phRow9 = (bad9[6].s.split("\n").find(l => /^\s{2}第\s+1 轮/.test(l)) || "");
chk("★ N64：坏轮号印成 `?`、未来时间戳**明说**「时间在未来」、坏 `verify`/`phase` 印 `?` —— 断言的是「坏字段被如实标出」，不是「把话说没了」",
  bad9.filter(x => /第\s+\? 轮/.test(x.s)).length === 2 && bad9.filter(x => /时间在未来/.test(x.s)).length === 1 && bad9.filter(x => /验证=\?/.test(x.s)).length === 1 &&
  /\?\s+issues=0/.test(phRow9),
  "? 轮 " + bad9.filter(x => /第\s+\? 轮/.test(x.s)).map(x => x.t).join("+") + " / 未来 " + bad9.filter(x => /时间在未来/.test(x.s)).map(x => x.t).join("+") + " / 验证=? " + bad9.filter(x => /验证=\?/.test(x.s)).map(x => x.t).join("+") + " / phase 格=" + JSON.stringify(phRow9.trim().slice(0, 80)));
chk("★ N64：机器面类型也安全 —— `lastRound.n` 只许数字或 `null`、`waits[].action` 必须是**存在的字符串**（`undefined` 会被 JSON 丢掉 ⇒ agent 读到一个没有名字的等待），字符串 `n` 要归一成数字",
  bad9.every(x => !!x.j && x.j.lastRound && (x.j.lastRound.n === null || typeof x.j.lastRound.n === "number")) &&
  bad9.every(x => x.j.waits.every(w => "action" in w && typeof w.action === "string")) &&
  bad9.filter(x => x.t === "n 是字符串 3").every(x => x.j.lastRound.n === 3),
  bad9.map(x => x.t + "→n=" + JSON.stringify(x.j && x.j.lastRound && x.j.lastRound.n)).join(" | ") + " / waits.action=" + JSON.stringify(bad9[4].j && bad9[4].j.waits));
const ok9 = mkLed([{ n: 7, at: new Date(Date.now() - 3600000).toISOString(), phase: "noop", issues: [], executed: [], verify: { applicable: true, ok: true } }]);
const ok9s = txt(run(["--status", "--dir=" + ok9]));
chk("★ N64 对照（守卫不许空转）：**好台账**上不许出现 `?` 轮号 / 「时间在未来」/ `验证=?`（否则上面三条会被「少印字」骗过）",
  !/第\s+\? 轮/.test(ok9s) && !/时间在未来/.test(ok9s) && !/验证=\?/.test(ok9s) && /第   7 轮/.test(ok9s) && /验证=通过/.test(ok9s),
  (ok9s.split("\n").find(l => /第\s+7 轮/.test(l)) || "").trim().slice(0, 90));


/* ---------------- 3. 证据包（每轮唯一、不可重生成的诊断证据）**两个方向**都要说清 ---------------- */
sec("3. 台账里每一轮的证据包在不在：`--status` / `--status --json` / `cleanup.js` 三面都要说（此前只数「孤儿」= 反方向没人看）");
const PAST10 = new Date(Date.now() - 3600000).toISOString();
const dBr = path.join(tmp, "d10"), bdir = path.join(dBr, "loop_briefs");
fs.mkdirSync(bdir, { recursive: true });
const mkR10 = (n) => ({ n: n, at: PAST10, phase: "noop", issues: [], executed: [], brief: path.join(bdir, "round-" + n + ".md") });
fs.writeFileSync(path.join(dBr, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [mkR10(1), mkR10(2), mkR10(3)] }), "utf8");
[1, 3].forEach(n => fs.writeFileSync(path.join(bdir, "round-" + n + ".md"), "# 第 " + n + " 轮\n", "utf8"));   /* 第 2 轮**故意缺** */
const bH = txt(run(["--status", "--dir=" + dBr])), bJ = parseJson(run(["--status", "--json", "--dir=" + dBr]).stdout);
chk("★ N65：证据包缺失时人看的那面**点名到轮**、并说清它不可重生成；机器面给 `briefs.missing`（实测 3 轮台账 / 磁盘只剩 2 个时，两面此前一个字都不说）",
  /找不到证据包/.test(bH) && /第 2 轮/.test(bH) && /不可重生成/.test(bH) && /round-2\.md/.test(bH) &&
  !!bJ && bJ.briefs.checked === 3 && JSON.stringify(bJ.briefs.missing.map(f => f.n)) === "[2]" && bJ.briefs.missing[0].recorded === true,
  "JSON=" + JSON.stringify(bJ && bJ.briefs) + " / 人看含点名=" + /第 2 轮/.test(bH));
const dBrOk = path.join(tmp, "d10ok"), bdirOk = path.join(dBrOk, "loop_briefs");
fs.mkdirSync(bdirOk, { recursive: true });
const mkR10b = (n) => ({ n: n, at: PAST10, phase: "noop", issues: [], executed: [], brief: path.join(bdirOk, "round-" + n + ".md") });
fs.writeFileSync(path.join(dBrOk, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [mkR10b(1), mkR10b(2)] }), "utf8");
[1, 2].forEach(n => fs.writeFileSync(path.join(bdirOk, "round-" + n + ".md"), "# 第 " + n + " 轮\n", "utf8"));
const ok10 = txt(run(["--status", "--dir=" + dBrOk])), ok10J = parseJson(run(["--status", "--json", "--dir=" + dBrOk]).stdout);
chk("★ N65 对照（守卫不许空转）：都在时也要**明说「逐轮都在」**（沉默读起来是「没查」而不是「都在」），且 `missing` 为空、不许同时报缺失",
  ok10J && ok10J.briefs.checked === 2 && ok10J.briefs.missing.length === 0 && /逐轮都在/.test(ok10) && !/找不到证据包/.test(ok10) &&
  /找不到证据包/.test(bH) && !/逐轮都在/.test(bH),
  "JSON=" + JSON.stringify(ok10J && ok10J.briefs) + " / 正向行=" + /逐轮都在/.test(ok10) + " / 缺的那份未印正向行=" + !/逐轮都在/.test(bH));
const cEnv = (dir) => spawnSync(process.execPath, [P("scripts", "cleanup.js")], { encoding: "utf8", timeout: 120000, env: Object.assign({}, process.env, { DSH_DATA_DIR: dir }) });
const cBad = txt(cEnv(dBr)), cOk = txt(cEnv(dBrOk));
chk("★ N65：清理报告也看**反方向**（它此前只报「孤儿 0 个」—— 数的是台账里没有的那些，于是「某一轮唯一的证据没了」在任何面都看不出来）；都在时不许误报",
  /反过来看/.test(cBad) && /第 2 轮/.test(cBad) && !/反过来看/.test(cOk),
  "缺证据包时含「反过来看」=" + /反过来看/.test(cBad) + " / 都在时含=" + /反过来看/.test(cOk));


/* ---------------- 4. 写失败在**无人值守那一面**也必须看得见（A14 的形状落在主证据上） ---------------- */
sec("4. 证据包写失败：`--once --json` 的本轮记录里要有它、`--status` 要点名、`--quiet` 的 stderr 也要说（此前只有 `log()` ⇒ 全看不见）");
const dBrief = path.join(tmp, "d11"); fs.mkdirSync(dBrief, { recursive: true });
fs.writeFileSync(path.join(dBrief, "loop_briefs"), "我是文件，不是目录", "utf8");   /* ⇒ mkdir/writeFileSync 必失败 */
const rwJ = run(["--once", "--focus=data", "--skip=data.chain-step", "--json", "--dir=" + dBrief]);
const wJ = parseJson(rwJ.stdout);
const rwQ = run(["--once", "--focus=data", "--skip=data.chain-step", "--quiet", "--dir=" + dBrief]);
chk("★ N66：`--once --json` 的本轮记录里 `briefWrite.ok === false` 且带 `error`（实测修前 stdout 长度**和不失败时一模一样**= 2711 ⇒ 写失败在机器面上完全不可见），且 stdout 仍是**纯 JSON**",
  rwJ.status !== 3 && !!wJ && wJ.rounds.length === 1 && wJ.rounds[0].briefWrite && wJ.rounds[0].briefWrite.ok === false &&
  typeof wJ.rounds[0].briefWrite.error === "string" && wJ.rounds[0].briefWrite.error.length > 0,
  "exit " + rwJ.status + " / briefWrite=" + JSON.stringify(wJ && wJ.rounds[0].briefWrite && { ok: wJ.rounds[0].briefWrite.ok, error: String(wJ.rounds[0].briefWrite.error).slice(0, 60) }));
chk("★ N66：`--quiet` 下 stdout 仍是空（进度照压），但**同一件事要能在 stderr 上看到**（写失败不是进度）—— 否则无人值守那轮只剩一个可能为 0 的退出码",
  rwQ.stdout.trim() === "" && /证据包写入失败/.test(rwQ.stderr),
  "stdout=" + rwQ.stdout.trim().length + " 字符 / stderr 提到证据包=" + /证据包写入失败/.test(rwQ.stderr));
const wH = txt(run(["--status", "--dir=" + dBrief])), wS = parseJson(run(["--status", "--json", "--dir=" + dBrief]).stdout);
chk("★ N66：事后 `--status` 把这一轮标记为**证据包未写成**并进「需要人工确认」；机器面 `briefNotWritten` 点名轮号（与台账写失败同窗同权）",
  /证据包未写成/.test(wH) && /证据包没写成/.test(wH) && !!wS && JSON.stringify(wS.briefNotWritten) === JSON.stringify(wS.rounds ? wS.briefNotWritten : []) &&
  wS.briefNotWritten.length === wS.rounds && wS.attention.some(x => /证据包没写成/.test(x)),
  "briefNotWritten=" + JSON.stringify(wS && wS.briefNotWritten) + " / rounds=" + (wS && wS.rounds) + " / attention=" + JSON.stringify(wS && wS.attention));
const dOk11 = path.join(tmp, "d11ok"); fs.mkdirSync(dOk11, { recursive: true });
const rOk11 = run(["--once", "--focus=data", "--skip=data.chain-step", "--json", "--dir=" + dOk11]), jOk11 = parseJson(rOk11.stdout);
chk("★ N66 对照（守卫不许空转）：正常数据根上 `briefWrite.ok === true`、`error` 为空、事后 `briefNotWritten` 为空且**不报**「证据包没写成」",
  !!jOk11 && jOk11.rounds[0].briefWrite.ok === true && jOk11.rounds[0].briefWrite.error === null &&
  !/证据包写入失败/.test(txt(run(["--once", "--focus=data", "--skip=data.chain-step", "--quiet", "--dir=" + dOk11]))) &&
  parseJson(run(["--status", "--json", "--dir=" + dOk11]).stdout).briefNotWritten.length === 0,
  "briefWrite=" + JSON.stringify(jOk11 && jOk11.rounds[0].briefWrite));


/* ---------------- 5. 回滚留证的**聚合那句**不许替不存在的副本背书（N47 只管明细，聚合一直是假的） ---------------- */
sec("5. 回滚留证要分三类说：在 / 文件已不在 / 当时就写失败（旧聚合把三件事都说成「留了证（活还在，可自己删）」）");
const dRb = path.join(tmp, "d12"), rbDir = path.join(dRb, "loop_botched");
fs.mkdirSync(rbDir, { recursive: true });
const PAST12 = (i) => new Date(Date.now() - i * 3600000).toISOString();
const mkR12 = (n, botched) => ({ n: n, at: PAST12(4 - n), phase: "failed", issues: [], executed: [], git: { sha: "abc" + n, reverted: true }, botched: botched });
fs.writeFileSync(path.join(dRb, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [
  mkR12(1, { ok: true, patch: path.join(rbDir, "round-1.patch"), bytes: 100 }),   /* 在磁盘上 */
  mkR12(2, { ok: true, patch: path.join(rbDir, "round-2.patch"), bytes: 200 }),   /* 文件已不在 */
  mkR12(3, { ok: false, error: "磁盘满" })                                        /* 当时就写失败 */
] }, null, 1), "utf8");
fs.writeFileSync(path.join(rbDir, "round-1.patch"), "diff --git a/x b/x\n", "utf8");
const rbH = txt(run(["--status", "--dir=" + dRb])), rbJ = parseJson(run(["--status", "--json", "--dir=" + dRb]).stdout);
const rbAtt = (rbJ && rbJ.attention) || [];
chk("★ N67：聚合那句**分三类**说清（1 轮都在 / 1 轮文件已不在 / 1 轮当时就写失败）—— 实测旧聚合是「3 轮**回滚前留了证**（活还在 `loop_botched/`，核对后可自己删）」，**2/3 是假的**，且给的建议与事实相反",
  /1 轮\*\*回滚前留了证\*\*/.test(rbH) && /2 轮\*\*回滚留证不可用\*\*/.test(rbH) && /1 轮当时就写失败/.test(rbH) && /1 轮文件已不在/.test(rbH) &&
  !/3 轮\*\*回滚前留了证\*\*/.test(rbH) && !/活还在/.test(rbH) && rbAtt.some(x => /不可用/.test(x)) && rbAtt.some(x => /留了证/.test(x)),
  "聚合句=" + JSON.stringify(rbAtt));
chk("★ N67：机器面的 `rollback` 三类事实与聚合句**同一份来源**（`ok`/`exists` 逐条对上），detail 段仍照 §N47 说真话",
  !!rbJ && JSON.stringify(rbJ.rollback.map(f => [f.n, f.ok, f.exists])) === JSON.stringify([[1, true, true], [2, true, false], [3, false, false]]) &&
  rbJ.rollback.every(f => f.ok === (f.n !== 3)) && /文件\*\*还在\*\*/.test(rbH) && /文件已不在/.test(rbH),
  "rollback=" + JSON.stringify(rbJ && rbJ.rollback.map(f => f.n + ":" + f.ok + "/" + f.exists)));
const dRbOk = path.join(tmp, "d12ok"), rbDirOk = path.join(dRbOk, "loop_botched");
fs.mkdirSync(rbDirOk, { recursive: true });
fs.writeFileSync(path.join(dRbOk, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [
  (() => { const r = mkR12(1, { ok: true, patch: path.join(rbDirOk, "round-1.patch"), bytes: 10 }); r.phase = "failed"; return r; })()
] }, null, 1), "utf8");
fs.writeFileSync(path.join(rbDirOk, "round-1.patch"), "diff --git a/x b/x\n", "utf8");
const okH12 = txt(run(["--status", "--dir=" + dRbOk]));
chk("★ N67 对照（守卫不许空转）：只有一份**确实在磁盘上**的留证 ⇒ 说「都在、核对后可自己删」，且**不许**出现「不可用」；盘上没读到时也不许替它背书",
  /1 轮\*\*回滚前留了证\*\*/.test(okH12) && /都在/.test(okH12) && !/不可用/.test(okH12) && !/活还在/.test(okH12) &&
  (() => { const A = require(P("src", "core", "loop_ledger.js")).attentionItems;
    const noDisk = A({ rounds: [{ n: 1, phase: "failed", issues: [], executed: [], botched: { ok: true, patch: "p" } }] }, {});
    return noDisk.some(x => /没读盘核对/.test(x)) && !noDisk.some(x => /都在|活还在/.test(x)); })(),
  "正向=" + /都在/.test(okH12) + " / 不谎报不可用=" + !/不可用/.test(okH12));


/* ---------------- 6. 台账隔离：**声称"已留证改名"之前必须先核实它发生了**（N71） ---------------- */
sec("6. 台账损坏的隔离（A13）：改名成功才许说「已留证改名」；改名失败必须说「留证失败、原件还在」");
const LL15 = require(P("src", "core", "loop_ledger.js"));
const badJson15 = "{ 这不是 JSON";
const mem15 = (renameFails) => {
  const files = { "V\\data\\loop_log.json": badJson15 };
  return {
    _files: files,
    readFileSync: (p) => { if (files[p] == null) { const e = new Error("ENOENT " + p); e.code = "ENOENT"; throw e; } return files[p]; },
    renameSync: (a, b) => { if (renameFails) { const e = new Error("EPERM: operation not permitted, rename"); e.code = "EPERM"; throw e; } files[b] = files[a]; delete files[a]; },
    existsSync: (p) => files[p] != null, writeFileSync: () => { }, mkdirSync: () => { }
  };
};
const fail15 = LL15.loadLedger("V\\data", { fs: mem15(true) });
const ok15 = LL15.loadLedger("V\\data", { fs: mem15(false) });
chk("★ N71：改名**失败** ⇒ `quarantined` 必须是 **null**（不是一份不存在的路径），且 `error` 要说清「留证失败 + 原件仍在」（实测旧实现无条件返回那个路径 ⇒ 两个视图照念「已留证改名：<不存在>」）",
  fail15.quarantined === null && /留证失败/.test(fail15.error) && /原件仍在/.test(fail15.error) && typeof fail15.quarantineError === "string" && fail15.rounds.length === 0,
  "quarantined=" + JSON.stringify(fail15.quarantined) + " / error=" + String(fail15.error).slice(-60));
chk("★ N71 对照（守卫不许空转）：改名**成功** ⇒ `quarantined` 指向真留下的那份、`quarantineError` 为 null（正常路径不许被这条修复挡掉）",
  !!ok15.quarantined && /\.corrupt-/.test(ok15.quarantined) && ok15.quarantineError === null && ok15.rounds.length === 0,
  "quarantined=" + JSON.stringify(ok15.quarantined));
const corrupt15 = () => { const d = path.join(tmp, "d15-" + Math.random().toString(36).slice(2, 8)); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "loop_log.json"), badJson15, "utf8"); return d; };
const d15h = corrupt15(), d15j = corrupt15();
const h15 = txt(run(["--status", "--dir=" + d15h])), j15 = parseJson(run(["--status", "--json", "--dir=" + d15j]).stdout);
chk("★ N71（端到端；★N81 起 `--status` 是**只读**的）：损坏台账上人看说「**只读命令没动文件**」并给出真跑会用的改名；机器面 `quarantined:null` + `quarantinePending` 指向 `*.corrupt-*`；**原件仍在原地**（`--status` 不再替人搬文件）",
  /只读命令没动文件/.test(h15) && /真跑会把它改名为 loop_log\.json\.corrupt-/.test(h15) && !!j15 &&
  j15.quarantined === null && typeof j15.quarantinePending === "string" && /\.corrupt-/.test(j15.quarantinePending) &&
  fs.existsSync(path.join(d15h, "loop_log.json")) && j15.rounds === 0 && j15.attention.some(x => /损坏/.test(x) && /不代表循环没跑过/.test(x)),   /* ★ N91：损坏台账的聚合口径改成「损坏」而不是「一轮都没有/数据根指错了」 */
  "JSON.quarantined=" + (j15 && path.basename(j15.quarantined || "")) + " / pending=" + (j15 && path.basename(j15.quarantinePending || "")) + " / attention=" + JSON.stringify(j15 && j15.attention));


/* ---------------- 7. §N31 的"另存"要说准：本轮新存 / 早先那份（不是这一份）/ 另存失败 ---------------- */
sec("7. `loop_log.json.shapes-bad` 的三种情形必须分辨得出来（旧实现在失败时**一个字都不说**、在命中早先那份时**谎称是这一份**）");
const badLed16 = JSON.stringify({ version: 1, rounds: [{ n: 1, at: "T1", phase: "noop", issues: "坏掉了", executed: [] }] });
const mkSb = (tag, pre) => {
  const d = path.join(tmp, "d16-" + tag); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "loop_log.json"), badLed16, "utf8");
  if (pre === "dir") fs.mkdirSync(path.join(d, "loop_log.json.shapes-bad"), { recursive: true });
  if (pre === "stale") fs.writeFileSync(path.join(d, "loop_log.json.shapes-bad"), "{ 上一份台账 }\n", "utf8");
  if (pre === "same") fs.writeFileSync(path.join(d, "loop_log.json.shapes-bad"), badLed16, "utf8");
  return d;
};
const sb16 = (tag, pre) => { const d = mkSb(tag, pre); return { d: d, h: txt(run(["--status", "--dir=" + d])), j: parseJson(run(["--status", "--json", "--dir=" + d]).stdout) }; };
/* ⚠ §N81 之后判据改成**内容比对**（"那份副本是不是这一份"），不再看"谁写的"：
 *   只读命令（`--status`/`--dry`）不写文件，所以"本轮新存"要先由**真跑**把副本写出来，再读。 */
const freshD16 = mkSb("freshSame", "same");   /* ★ N81：副本预置成**与台账逐字节相同**（只读命令不写文件，靠内容比对判"就是这一份"） */
const freshH = txt(run(["--status", "--dir=" + freshD16]));
const freshJ = parseJson(run(["--status", "--json", "--dir=" + freshD16]).stdout);
const stale16 = sb16("stale", "stale"), fail16 = sb16("fail", "dir");
chk("★ N72：副本**与当前台账逐字节相同** ⇒ 人看说「就是这一份」、机器面 `shapeEvidenceFresh:true`（判据是**内容比对**：只读命令不写文件，仍能判断「这份副本是不是这一份」）",
  /与当前台账逐字节相同/.test(freshH) && freshJ && freshJ.shapeEvidenceFresh === true && freshJ.shapeEvidenceError === null &&
  fs.readFileSync(freshJ.shapeEvidence, "utf8") === badLed16,
  "fresh=" + JSON.stringify(freshJ && freshJ.shapeEvidenceFresh));
chk("★ N72：命中**早先**留下的那份 ⇒ 人看必须说「**不是这一份**」（实测那份内容与当前台账**不相等**），机器面 `shapeEvidenceFresh:false` —— 旧实现直接印「原件另存 X」，替一份旧快照背书",
  /不是这一份/.test(stale16.h) && stale16.j && stale16.j.shapeEvidenceFresh === false &&
  fs.readFileSync(stale16.j.shapeEvidence, "utf8") !== badLed16 && !/逐字节相同/.test(stale16.h),
  "stale fresh=" + JSON.stringify(stale16.j && stale16.j.shapeEvidenceFresh) + " / 内容不等=" + (fs.readFileSync(stale16.j.shapeEvidence, "utf8") !== badLed16));
chk("★ N72：另存**失败**（同名目录占位）⇒ 人看必须说「**另存也没成功**」且**不许**出现「原件另存」，机器面 `shapeEvidence:null` + `shapeEvidenceError` 非空（旧实现这条信息整个消失，读者以为原件已留）",
  /另存也没成功/.test(fail16.h) && !/原件另存/.test(fail16.h) && fail16.j && fail16.j.shapeEvidence === null &&
  typeof fail16.j.shapeEvidenceError === "string" && fail16.j.shapeEvidenceError.length > 0 && fail16.j.badRounds === 1,
  "fail=" + JSON.stringify(fail16.j && String(fail16.j.shapeEvidenceError).slice(0, 40)));


/* ---------------- 8. 「还有没有人在看」：台账多久没动了（N73；时钟由调用方给，防时间炸弹） ---------------- */
sec("8. 最后一轮有多久没跑：超过阈值要成条「需要人看」（实测 30 天没跑的台账此前 `needsHuman=false`、`attention=[]`）");
const ATT17 = require(P("src", "core", "loop_ledger.js")).attentionItems;
const led17 = (days, at) => ({ rounds: [{ n: 2, at: at != null ? at : new Date(Date.now() - days * 86400000).toISOString(), phase: "noop", issues: [], executed: [], ledger: { ok: true } }] });
const NOW17 = Date.now();
const stale17 = (days, opts) => ATT17(led17(days), Object.assign({ now: NOW17 }, opts || {}));
chk("★ N73：30 天没跑 ⇒ 成条，且**说清年龄 + 阈值 + 依据**（timer 是 `Mon..Fri 15:40`、正常最长空档 3 天）；1 小时前 ⇒ **不许**有这条（不许假报）",
  stale17(30).length === 1 && /30\.0 天前/.test(stale17(30)[0]) && /5 天没跑/.test(stale17(30)[0]) && /Mon\.\.Fri 15:40/.test(stale17(30)[0]) &&
  stale17(1 / 24).length === 0,
  "30 天=" + JSON.stringify(stale17(30).length) + " / 1 小时=" + JSON.stringify(stale17(1 / 24).length));
chk("★ N73：阈值两侧都要对（4.9 天不算、5.1 天算），且阈值可由 `opts.staleDays` 覆盖（**不是** CLI 旗标）；`at` 读不出来 ⇒ **不判**（不许凭空编一个年龄）",
  stale17(4.9).length === 0 && stale17(5.1).length === 1 && stale17(30, { staleDays: 60 }).length === 0 &&
  ATT17(led17(0, "not-a-time"), { now: NOW17 }).length === 0,
  "4.9=" + stale17(4.9).length + " / 5.1=" + stale17(5.1).length + " / staleDays=60=" + stale17(30, { staleDays: 60 }).length);
chk("★ N73：**不给时钟就不判**（`opts.now` 缺省 ⇒ 不出这条）—— 这是给固定 `at` 夹具留的活路：否则那些夹具会随真实日期推移莫名其妙多出一条报警（§N72 见过的「时间炸弹」）",
  ATT17(led17(30), {}).length === 0 && ATT17(led17(30), { conflictCount: 0, repeats: [] }).length === 0,
  "不给时钟=" + JSON.stringify(ATT17(led17(30), {}).length));

/* ★ N100：**"该跑的那天没跑"** —— 上面那条量的是**墙钟天数**（阈值 5 天，要给周末留余量）⇒ 实测盲区：
 *   周日晚跑过一轮之后，**整个交易日**（周一 07:00→15:40）都没跑，那行**一个字都不说**（4.2 天 < 5 天）。
 *   这一条用**交易日历**数"自本轮之后已经完整走完的交易日"。用**合成日历**测边界（真日历要到那天才有）；
 *   ⚠ 三个坑都是探针实测踩出来的，别把它们「简化」掉：① 日历只覆盖到它生成那天 ⇒ 需要**知识边界**，
 *   否则把"根本没跑过"的过去几天算成漏（假警报）；② 按**日期**排掉"本轮那天"，否则周五自己会被算成没跑；
 *   ③ `trading_days.dates()` 返回的是 **`YYYY-MM-DD`**（带横线），只认 `^\d{8}$` 会把日历**静默过滤空**。 */
const stT = require(P("src", "core", "loop_ledger.js")).staleTradingItem;
const CAL100 = ["20260921", "20260922", "20260923", "20260924", "20260925", "20260928", "20260929"];
const BOUND100 = "20260929";
const iso100 = (s) => s.replace(" ", "T") + ":00+08:00";
const ms100 = (s) => Date.parse(iso100(s));
chk("★ N100：**该跑的那天没跑**要能报 —— 周五 15:40 跑过：周六/周日/周一 10:00（那天还没走完）⇒ **都不报**；周一 17:00（走完了）⇒ **报**；⚠ 报的句子里要有「交易日」与「定时器 `Mon..Fri 15:40`」（判据 + 依据）",
  stT(CAL100, BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-26 10:00")) === null &&
  stT(CAL100, BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-27 20:00")) === null &&
  stT(CAL100, BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-28 10:00")) === null &&
  (() => { const g = stT(CAL100, BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-28 17:00")); return !!g && /交易日/.test(g) && /Mon\.\.Fri 15:40/.test(g); })(),
  "周六=" + JSON.stringify(stT(CAL100, BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-26 10:00"))) +
  " / 周一10:00=" + JSON.stringify(stT(CAL100, BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-28 10:00"))) +
  " / 周一17:00=" + JSON.stringify(String(stT(CAL100, BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-28 17:00"))).slice(0, 46)));
chk("★ N100 对照（守卫不许空转）：**昨天跑过**（周一 15:40）⇒ 周二 10:00 **不报**、周二 17:00（周二没跑）**报** —— 即「一天不落」的正常节奏不会被误报",
  stT(CAL100, BOUND100, iso100("2026-09-28 15:40"), ms100("2026-09-29 10:00")) === null &&
  stT(CAL100, BOUND100, iso100("2026-09-28 15:40"), ms100("2026-09-29 17:00")) !== null,
  "周二10:00=" + JSON.stringify(stT(CAL100, BOUND100, iso100("2026-09-28 15:40"), ms100("2026-09-29 10:00"))) +
  " / 周二17:00 报=" + (stT(CAL100, BOUND100, iso100("2026-09-28 15:40"), ms100("2026-09-29 17:00")) !== null));
chk("★ N100：**判不了就不判**（N12/N73 的老纪律）—— 日历缺 / 日历空 / **拿不到知识边界** / `at` 坏 / 时钟坏 ⇒ 五种情形**一条都不报**",
  [stT(null, BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-29 17:00")),
  stT([], BOUND100, iso100("2026-09-25 15:40"), ms100("2026-09-29 17:00")),
  stT(CAL100, "", iso100("2026-09-25 15:40"), ms100("2026-09-29 17:00")),
  stT(CAL100, BOUND100, "not-a-time", ms100("2026-09-29 17:00")),
  stT(CAL100, BOUND100, iso100("2026-09-25 15:40"), NaN)].every(x => x === null),
  "五种情形全部不判 ✓");
chk("★ N100：**知识边界的算法只有一份**（`loop_ledger.calBoundary()`）且取的是 max(日历最后一天, `gen` 那天)—— ⚠ 只取「日历最后一天」会在**周五+周末**时把它停在上一周（实测：日历末日 `09-24`、`gen` `09-27`）⇒ 把**已经判得了**的那几天当成「判不了」，判据在该报的时候不报；六种输入（含「没有 gen」/「日历空但有 gen」/「两者都没有」/ISO 带横线）逐个对",
  (() => {
    const CB = require(P("src", "core", "loop_ledger.js")).calBoundary;
    return CB({ dates: ["2026-09-22", "2026-09-24"], gen: "2026-09-27T21:49:13+08:00" }) === "20260927" &&   /* ← 取 gen */
      CB({ dates: ["2026-09-24", "2026-09-27"], gen: "2026-09-24T10:00:00+08:00" }) === "20260927" &&    /* ← 取日历末日 */
      CB({ dates: ["2026-09-24"], gen: null }) === "20260924" &&
      CB({ dates: [], gen: "2026-09-27T00:00:00+08:00" }) === "20260927" &&
      CB({ dates: null, gen: null }) === "" &&                                                          /* ← 拿不到 ⇒ 空串（调用方据此不判） */
      CB({ dates: ["2026-09-24"], gen: undefined }) === "20260924";
  })(),
  (() => { const CB = require(P("src", "core", "loop_ledger.js")).calBoundary;
    return "周末用例=" + CB({ dates: ["2026-09-24"], gen: "2026-09-27T21:49:13+08:00" }) + " / 两空=" + JSON.stringify(CB({ dates: null, gen: null })); })());
/* ★ N191：真台账是**运行期产物** ⇒ 全新 clone 上它不存在，原来直接 readFileSync ⇒ 整套件崩；判不了就登记判不了 */
/* ★ N206：台账与日历必须用**同一个数据根** —— 原来日历走 `TD.dates()` 的默认根（跟 `DSH_DATA_DIR` 走、台账却写死 `ROOT/data`）⇒ 数据根被重定向时"台账在、日历不在"、下面先索引后判空 ⇒ TypeError 崩；常驻守卫在 `test_data_state_counts.js`。 */
const realLed = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "data", "loop_log.json"), "utf8")); } catch (e) { return null; } })();
chk("★ N100：**真数据上不许假报** —— 判据走**注入时钟**（真钟那一路只判形态）：① 边界确实取 `max(日历末日, gen)`；② 边界日 23:59 那一刻：日历里凡 > 本轮那天 的交易日都已走完 ⇒ **有则必报、没有则必不报**；③ 真钟若真报了，句子里必须带「交易日」与定时器口径（★ N294：旧写法写死 `=== null` ⇒ 本机 09-30 16:40 之后**必然红** —— 那天 15:40 的确没跑，报警是真的、不是假报，而红门会让环路 R3 回滚真代码）",
  (() => { const TD = require(P("src", "shared", "trading_days.js")), L = require(P("src", "core", "loop_ledger.js"));
    if (!realLed) return true;                              /* 判不了：本机没有真台账（下面那格说明原因） */
    const real = TD.dates(path.join(ROOT, "data")), c = TD.load(false, path.join(ROOT, "data"));
    if (!real || !real.length) return true;                 /* ★ N206：日历取不到也判不了 —— 守卫必须在**索引之前** */
    const bound = L.calBoundary({ dates: real, gen: c && c.gen });
    const lastAt = (realLed.rounds[realLed.rounds.length - 1] || {}).at, lastDay = String(real[real.length - 1]).replace(/\D/g, "");
    /* ⚠ 2026-11-10：`runDay` 必须与产品 `staleTradingItem` **同一个日键实现**（`day_key.ymdCompact`，本地日）。
     *   旧写法用 `toISOString()`（UTC）：台账里 01:59 CST 那轮存的是前一天 17:59Z ⇒ 被算成"前一天跑的"，
     *   于是把今天（日历 gen 已到 11-10）当成"本轮之后还有一个交易日" ⇒ 假报（真数据上 16:21 实测必红）。 */
    const runDay = require(P("src", "shared", "day_key.js")).ymdCompact(Date.parse(String(lastAt))), horizon = (c && c.gen ? String(c.gen).slice(0, 10).replace(/\D/g, "") : ""), late = L.staleTradingItem(real, bound, lastAt, Date.parse(bound.slice(0, 4) + "-" + bound.slice(4, 6) + "-" + bound.slice(6, 8) + "T23:59:00+08:00")), anyLater = real.some(d => { const s = String(d).replace(/\D/g, "").slice(0, 8); return s.length === 8 && s > runDay && s <= bound; }), res = L.staleTradingItem(real, bound, lastAt, Date.now());
    return /^\d{8}$/.test(bound) && bound === (lastDay > horizon ? lastDay : horizon) &&
      (anyLater ? late !== null : late === null) &&                 /* 边界日结束时：更晚的交易日有则必报、没有则必不报 */
      (res === null || (/交易日/.test(res) && /Mon\.\.Fri 15:40/.test(res)));   /* 真钟只判形态（真报警不许被当成假报） */
  })(),
  (() => { const TD = require(P("src", "shared", "trading_days.js")), L = require(P("src", "core", "loop_ledger.js"));
    const real = TD.dates(path.join(ROOT, "data")) || [], c = TD.load(false, path.join(ROOT, "data"));   /* ★ N191：日历也可能没有（新机器）· ★ N206：与台账**同一个根** */
    return "真日历末日=" + (real.length ? real[real.length - 1] : "（本机没有日历）") + " / gen=" + (c && c.gen) + " ⇒ 边界=" + L.calBoundary({ dates: real, gen: c && c.gen }) +
      (realLed ? "（不报 ✓）" : "（判不了：本机没有 `data/loop_log.json` —— 运行期产物、不入版本）"); })());
const oldRoot17 = path.join(tmp, "d17-old"), freshRoot17 = path.join(tmp, "d17-fresh");
const mkRoot17 = (d, days) => {
  fs.mkdirSync(d, { recursive: true });
  const at = new Date(Date.now() - days * 86400000).toISOString();
  fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [
    { n: 1, at: at, phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: { sha: "a" } }] }), "utf8");
};
mkRoot17(oldRoot17, 30); mkRoot17(freshRoot17, 1 / 24);
const oh17 = txt(run(["--status", "--dir=" + oldRoot17])), oj17 = parseJson(run(["--status", "--json", "--dir=" + oldRoot17]).stdout);
const fh17 = txt(run(["--status", "--dir=" + freshRoot17])), fj17 = parseJson(run(["--status", "--json", "--dir=" + freshRoot17]).stdout);
chk("★ N73（端到端）：老台账两个视图都说「定时那一环可能已经停了」且 `needsHuman:true`；新台账两个视图都**不报**（`needsHuman:false`、`attention` 为空）",
  /定时那一环可能已经停了/.test(oh17) && !!oj17 && oj17.needsHuman === true && oj17.attention.some(x => /没跑/.test(x)) &&
  !/定时那一环可能已经停了/.test(fh17) && !!fj17 && fj17.needsHuman === false && fj17.attention.length === 0,
  "老 needsHuman=" + (oj17 && oj17.needsHuman) + " / 新 needsHuman=" + (fj17 && fj17.needsHuman));


/* ---------------- 9. 「我看的是不是这一份台账」：轮次记的 dir 与当前数据根不一致（N74） ---------------- */
sec("9. 台账轮次来自**另一个数据根** ⇒ 必须明说（陈旧/搬家副本此前一路静默通过：needsHuman=false、一个字不提）");
const LL18 = require(P("src", "core", "loop_ledger.js"));
const ATT18 = LL18.attentionItems;
const R18 = (n, dir) => { const r = { n: n, at: new Date().toISOString(), phase: "noop", issues: [], executed: [], ledger: { ok: true } }; if (dir) r.dir = dir; return r; };
const other18 = LL18.rootMismatch([R18(1, "D:\\other\\data"), R18(2, "D:\\other\\data"), R18(3)], "D:\\dsh\\data");
chk("★ N74：有轮次记着别的数据根 ⇒ 事实里有 `recorded`/`count`，且**没记 `dir` 的老轮次算「未核」而不是「不一致」**（判不了 ≠ 搬家）",
  !!other18 && other18.recorded === "D:\\other\\data" && other18.count === 2 && other18.checked === 2 && other18.unchecked === 1 &&
  LL18.rootMismatch([R18(1)], "D:\\dsh\\data") === null &&
  LL18.rootMismatch([R18(1, "D:\\dsh\\data"), R18(2, "d:/DSH/data")], "D:\\dsh\\data") === null,
  "other=" + JSON.stringify(other18) + " / 全未核=" + JSON.stringify(LL18.rootMismatch([R18(1)], "D:\\dsh\\data")) + " / 大小写+分隔符=" + JSON.stringify(LL18.rootMismatch([R18(2, "d:/DSH/data")], "D:\\dsh\\data")));
chk("★ N74：成条时**两个路径都要出现**（读者要能一眼看出「我在看哪一份」），且提示可能的成因（备份/搬家/`--dir`/`DSH_DATA_DIR`）",
  (() => {
    const need = ATT18({ rounds: [R18(1, "D:\\other\\data")] }, { rootMismatch: LL18.rootMismatch([R18(1, "D:\\other\\data")], "D:\\dsh\\data"), dir: "D:\\dsh\\data" });
    return need.length === 1 && /D:\\other\\data/.test(need[0]) && /D:\\dsh\\data/.test(need[0]) && /备份/.test(need[0]) && /DSH_DATA_DIR/.test(need[0]);
  })(),
  "（两个路径 + 成因都在同一条里）");
const root18 = (tag, dir) => {
  const d = path.join(tmp, "d18-" + tag); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R18(1, dir)] }), "utf8");
  return d;
};
const sameDir18 = path.join(tmp, "d18-same"); fs.mkdirSync(sameDir18, { recursive: true });
fs.writeFileSync(path.join(sameDir18, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R18(1, sameDir18)] }), "utf8");
const badRoot18 = root18("other", "D:\\somewhere\\else");
const hSame18 = txt(run(["--status", "--dir=" + sameDir18])), jSame18 = parseJson(run(["--status", "--json", "--dir=" + sameDir18]).stdout);
const hBad18 = txt(run(["--status", "--dir=" + badRoot18])), jBad18 = parseJson(run(["--status", "--json", "--dir=" + badRoot18]).stdout);
chk("★ N74（端到端）：轮次记的 dir 与当前数据根一致 ⇒ 两面都**不报**（`rootMismatch:null`）；不一致 ⇒ 人看明说「另一个数据根」+ 机器面 `rootMismatch.recorded` 非空 + `needsHuman:true`",
  !/另一个数据根/.test(hSame18) && !!jSame18 && jSame18.rootMismatch === null && jSame18.needsHuman === false &&
  /另一个数据根/.test(hBad18) && !!jBad18 && !!jBad18.rootMismatch && jBad18.rootMismatch.recorded === "D:\\somewhere\\else" && jBad18.needsHuman === true,
  "同根=" + JSON.stringify(jSame18 && jSame18.rootMismatch) + " / 异根=" + JSON.stringify(jBad18 && jBad18.rootMismatch && jBad18.rootMismatch.recorded));


/* ---------------- 10. 证据包撞名不许覆盖（并发时 8 轮曾只留 1 份、7 份侧记录全指向别人的那份） ---------------- */
sec("10. `loop_briefs/round-N.md` 已存在时：写**不覆盖**（改成 `round-N.conflict-<ts>.md` 并记进本轮）");
const d19 = path.join(tmp, "d19"); fs.mkdirSync(path.join(d19, "loop_briefs"), { recursive: true });
const pre19 = "# 早先那一轮的证据包（必须逐字节保住）\n";
fs.writeFileSync(path.join(d19, "loop_briefs", "round-1.md"), pre19, "utf8");
const r19 = run(["--once", "--focus=data", "--skip=data.chain-step", "--json", "--dir=" + d19]);
const j19 = parseJson(r19.stdout);
const rec19 = j19 && j19.rounds && j19.rounds[0];
const files19 = fs.readdirSync(path.join(d19, "loop_briefs")).sort();
chk("★ N76：撞名时**旧的那份逐字节不动**、新的另存 `round-1.conflict-<ts>.md`，且本轮记录里的 `brief` 指向**新那份**（实测并发 8 轮时旧实现只留 1 份、7 份 `.conflict-` 侧记录全指向它）",
  fs.readFileSync(path.join(d19, "loop_briefs", "round-1.md"), "utf8") === pre19 &&
  files19.filter(f => /^round-1\.conflict-.*\.md$/.test(f)).length === 1 &&
  !!rec19 && /round-1\.conflict-.*\.md$/.test(String(rec19.brief).replace(/\\/g, "/")) && rec19.briefWrite && rec19.briefWrite.ok === true,
  "目录=" + JSON.stringify(files19) + " / 本轮 brief=" + (rec19 && path.basename(String(rec19.brief))));
const d19ok = path.join(tmp, "d19ok"); fs.mkdirSync(d19ok, { recursive: true });
const r19ok = parseJson(run(["--once", "--focus=data", "--skip=data.chain-step", "--json", "--dir=" + d19ok]).stdout);
chk("★ N76 对照（守卫不许空转）：没有同名文件时**照旧写 `round-1.md`**、不产生 `.conflict-` 名字（不许把正常路径也改名）",
  !!r19ok && /[\\/]round-1\.md$/.test(String(r19ok.rounds[0].brief)) &&
  fs.readdirSync(path.join(d19ok, "loop_briefs")).sort().join(",") === "round-1.md",
  "目录=" + JSON.stringify(fs.readdirSync(path.join(d19ok, "loop_briefs"))));
chk("★ N76：清理器的证据包清单**认**这种撞名文件（把它们算进「N 个」并按轮号判孤儿）—— 否则它们成了「判据看不见的字节」",
  (() => {
    const c = spawnSync(process.execPath, [P("scripts", "cleanup.js")], { encoding: "utf8", timeout: 120000, env: Object.assign({}, process.env, { DSH_DATA_DIR: d19 }) });
    const out = txt(c);
    return /证据包 data\/loop_briefs\/：2 个/.test(out) && /孤儿 0 个/.test(out);
  })(),
  "（清单认 2 个：round-1.md + round-1.conflict-…）");


/* ---------------- 11. 并发留证的**规模**：几份、停着几轮（= 台账缺几轮）、有没有坏 JSON ---------------- */
sec("11. `.conflict-*` 侧文件要说清「台账因此缺了几轮」（此前只有文件个数 ⇒ 读不出历史完不完整）");
const d20 = path.join(tmp, "d20"), at20 = new Date(Date.now() - 3600000).toISOString();
fs.mkdirSync(d20, { recursive: true });
const R20 = (n) => ({ n: n, at: at20, dir: d20, phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: { sha: "a" } });
fs.writeFileSync(path.join(d20, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R20(1)] }), "utf8");
fs.writeFileSync(path.join(d20, "loop_log.json.conflict-2026-09-27T10-00-00-000Z"), JSON.stringify({ version: 1, rounds: [R20(1), R20(2)] }), "utf8");
fs.writeFileSync(path.join(d20, "loop_log.json.conflict-2026-09-27T11-00-00-000Z"), "{ 这不是 JSON", "utf8");
const h20 = txt(run(["--status", "--dir=" + d20])), j20 = parseJson(run(["--status", "--json", "--dir=" + d20]).stdout);
chk("★ N77：人看说「**停着 2 轮** ⇒ 台账**不完整**」并点名**读不出来**的那份；机器面 `parkedRounds:2` + `unreadableConflicts` 恰好一份（`conflicts` 仍是文件清单，不改语义）",
  /停着 2 轮/.test(h20) && /台账\*\*不完整\*\*/.test(h20) && /1 份\*\*读不出来\*\*/.test(h20) && /conflict-2026-09-27T11-00-00-000Z/.test(h20) &&
  !!j20 && j20.conflicts.length === 2 && j20.parkedRounds === 2 && j20.unreadableConflicts.length === 1 &&
  j20.attention.some(x => /不完整/.test(x)) && j20.needsHuman === true,
  "JSON=" + JSON.stringify({ c: j20 && j20.conflicts.length, parked: j20 && j20.parkedRounds, bad: j20 && j20.unreadableConflicts.length }));
const d20b = path.join(tmp, "d20b"); fs.mkdirSync(d20b, { recursive: true });
fs.writeFileSync(path.join(d20b, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R20(1)] }), "utf8");
fs.writeFileSync(path.join(d20b, "loop_log.json.conflict-2026-09-27T10-00-00-000Z"), "{}", "utf8");
const h20b = txt(run(["--status", "--dir=" + d20b])), j20b = parseJson(run(["--status", "--json", "--dir=" + d20b]).stdout);
chk("★ N77 对照（守卫不许空转）：侧文件里**没有可读轮次**（`{}`）⇒ 仍报「有 1 份并发留证」，但**不许**说「不完整」（`parkedRounds:0`）—— 只有真停着轮次才谈得上缺",
  /1 份\*\*并发留证\*\*/.test(h20b) && /里面没有可读的轮次/.test(h20b) && !/不完整/.test(h20b) &&
  !!j20b && j20b.parkedRounds === 0 && j20b.unreadableConflicts.length === 0 && !j20b.attention.some(x => /不完整/.test(x)),
  "parked=" + (j20b && j20b.parkedRounds) + " / 提到不完整=" + /不完整/.test(h20b));
const d20c = path.join(tmp, "d20c"); fs.mkdirSync(d20c, { recursive: true });
fs.writeFileSync(path.join(d20c, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R20(1)] }), "utf8");
const h20c = txt(run(["--status", "--dir=" + d20c])), j20c = parseJson(run(["--status", "--json", "--dir=" + d20c]).stdout);
chk("★ N77 负向：**没有**侧文件 ⇒ 这句一个字都不出现、`parkedRounds:0`、`unreadableConflicts` 为空（不吓人）",
  !/并发留证/.test(h20c) && !!j20c && j20c.conflicts.length === 0 && j20c.parkedRounds === 0 && j20c.unreadableConflicts.length === 0 &&
  !j20c.attention.some(x => /并发留证/.test(x)),
  "conflicts=" + (j20c && j20c.conflicts.length));


/* ---------------- 12. 并回前要能判断"安全追加还是必须重新编号"（撞号信息 + 并回要点） ---------------- */
sec("12. 停着的轮次**轮号**与**撞号**必须报出来（8 个并发进程的轮号都是 1 ⇒ 直接追加会造出重复轮号，§N50 的毒）");
const d22 = path.join(tmp, "d22"), at22 = new Date(Date.now() - 3600000).toISOString();
fs.mkdirSync(d22, { recursive: true });
const R22 = (n) => ({ n: n, at: at22, dir: d22, phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: { sha: "a" } });
fs.writeFileSync(path.join(d22, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R22(1), R22(2), R22(3)] }), "utf8");
fs.writeFileSync(path.join(d22, "loop_log.json.conflict-2026-09-27T10-00-00-000Z"), JSON.stringify({ version: 1, rounds: [R22(1), R22(2)] }), "utf8");
fs.writeFileSync(path.join(d22, "loop_log.json.conflict-2026-09-27T11-00-00-000Z"), JSON.stringify({ version: 1, rounds: [R22(4)] }), "utf8");
const h22 = txt(run(["--status", "--dir=" + d22])), j22 = parseJson(run(["--status", "--json", "--dir=" + d22]).stdout);
chk("★ N79：轮号 `[1,2,4]` 与撞号 `[1,2]` 都要报出（机器面两个数组、人看写明「2 个与台账撞号 ⇒ 并回前必须先重新编号」），并给出**并回要点**（先备份、别把 data/ 当代码提、改完再 `--status` 复核）",
  /轮号 1、2、4/.test(h22) && /2 个与台账撞号/.test(h22) && /必须先重新编号/.test(h22) && /先备份数据根/.test(h22) && /复核在册轮数/.test(h22) &&
  !!j22 && JSON.stringify(j22.parkedNumbers) === "[1,2,4]" && JSON.stringify(j22.collisionNumbers) === "[1,2]" && j22.parkedRounds === 3,
  "JSON=" + JSON.stringify({ nums: j22 && j22.parkedNumbers, col: j22 && j22.collisionNumbers }) + " / 人看含要点=" + /先备份数据根/.test(h22));
const d22b = path.join(tmp, "d22b"); fs.mkdirSync(d22b, { recursive: true });
fs.writeFileSync(path.join(d22b, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R22(1), R22(2), R22(3)] }), "utf8");
fs.writeFileSync(path.join(d22b, "loop_log.json.conflict-2026-09-27T11-00-00-000Z"), JSON.stringify({ version: 1, rounds: [R22(4), R22(5)] }), "utf8");
const h22b = txt(run(["--status", "--dir=" + d22b])), j22b = parseJson(run(["--status", "--json", "--dir=" + d22b]).stdout);
chk("★ N79 对照（守卫不许空转）：**不撞号**的那份（轮号 4、5；台账 1..3）⇒ 人看说「与台账**不撞号**，可安全追加」、`collisionNumbers` 为空（别把安全的说成危险）",
  /不撞号/.test(h22b) && /可安全追加/.test(h22b) && !/与台账撞号/.test(h22b) && !/必须先重新编号/.test(h22b) && !!j22b && j22b.collisionNumbers.length === 0 &&
  JSON.stringify(j22b.parkedNumbers) === "[4,5]",
  "JSON=" + JSON.stringify({ nums: j22b && j22b.parkedNumbers, col: j22b && j22b.collisionNumbers }) + " / 人看=" + /可安全追加/.test(h22b));
const d22c = path.join(tmp, "d22c"); fs.mkdirSync(d22c, { recursive: true });
fs.writeFileSync(path.join(d22c, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R22(1)] }), "utf8");
const j22c = parseJson(run(["--status", "--json", "--dir=" + d22c]).stdout);
chk("★ N79 负向：没有侧文件 ⇒ 两个数组都为空、`parkedRounds:0`（不吓人）",
  !!j22c && j22c.parkedNumbers.length === 0 && j22c.collisionNumbers.length === 0 && j22c.parkedRounds === 0,
  "JSON=" + JSON.stringify({ nums: j22c && j22c.parkedNumbers, col: j22c && j22c.collisionNumbers }));


/* ---------------- 13. 并发留证的**写入成败**都要说准，且侧文件路径要进本轮记录（N80） ---------------- */
sec("13. `saveLedger` 并发分支：写成功⇒给出真路径 / 写失败⇒明说「另存也失败了」；`runRound` 的记录要带 `conflict` 路径");
const LL23 = require(P("src", "core", "loop_ledger.js"));
const stale23 = { version: 1, rounds: [{ n: 1, at: "T1" }] };
const ours23 = { version: 1, rounds: stale23.rounds.concat([{ n: 2, at: "T2-ours" }]) };
const disk23 = JSON.stringify({ version: 1, rounds: [{ n: 1, at: "T1" }, { n: 2, at: "T2-theirs" }] });
const fsFail23 = { readFileSync: () => disk23, writeFileSync: () => { const e = new Error("ENOSPC: no space left on device"); e.code = "ENOSPC"; throw e; }, renameSync: () => { }, existsSync: () => false, mkdirSync: () => { } };
const wFail23 = LL23.saveLedger("V\\data", ours23, { fs: fsFail23 });
const d23 = path.join(tmp, "d23"); fs.mkdirSync(d23, { recursive: true });
LL23.saveLedger(d23, stale23, {});
LL23.saveLedger(d23, { version: 1, rounds: stale23.rounds.concat([{ n: 2, at: "T2-theirs" }]) }, {});
const wOk23 = LL23.saveLedger(d23, ours23, {});
chk("★ N80：侧文件**写不成**时 `conflict` 必须是 null、`error` 要写明「没有覆盖它 + **另存也失败了**（原因）」（这一分支此前**没有任何守卫**在钉；实测它本身是对的，钉住它免得被「简化」掉）",
  wFail23.ok === false && wFail23.conflict === null && JSON.stringify(wFail23.alien) === "[2]" &&
  /没有覆盖/.test(wFail23.error) && /另存也失败了/.test(wFail23.error) && /ENOSPC/.test(wFail23.error),
  "conflict=" + JSON.stringify(wFail23.conflict) + " / error=" + String(wFail23.error).slice(-50));
chk("★ N80/N112：撞车时**先并回** ⇒ `ok:true` + `merged`（`alien` 点名对方那轮、`added`/`renumbered` 说明我们改号到几）；**不再产生侧文件**（并回成功就没有「我们的活取不回」这回事了）",
  wOk23.ok === true && !!wOk23.merged && JSON.stringify(wOk23.merged.alien) === "[2]" && wOk23.merged.added === 1 &&
  JSON.stringify(wOk23.merged.renumbered) === '[{"from":2,"to":3}]' &&
  fs.readdirSync(d23).filter(f => /conflict/.test(f)).length === 0,
  "merged=" + JSON.stringify(wOk23.merged) + " / 目录=" + fs.readdirSync(d23).join("|"));


/* ---------------- 14. `--dry`/`--status` 在**坏台账**上也不许动文件（N81；§N62 只测了空根） ---------------- */
sec("14. `--dry` / `--status` 是读命令：坏台账/形状不对的台账上**一个文件都不许动**（此前会改名 / 另存）；真跑照旧留证");
const mkBad24 = (tag, kind) => {
  const d = path.join(tmp, "d24-" + tag); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "loop_log.json"), kind === "corrupt" ? "{ 这不是 JSON" :
    JSON.stringify({ version: 1, rounds: [{ n: 1, at: "T1", phase: "noop", issues: "坏掉了", executed: [] }] }), "utf8");
  return d;
};
const RUN24 = "--focus=data --skip=data.chain-step";
const c24h = mkBad24("ch", "corrupt"), before24ch = snapTree(c24h);
const h24c = txt(run(["--status", "--dir=" + c24h])), c24hAfter = snapTree(c24h);
const c24j = parseJson(run(["--status", "--json", "--dir=" + mkBad24("cj", "corrupt")]).stdout);
const c24d = mkBad24("cd", "corrupt"), before24cd = snapTree(c24d);
run(["--once", "--dry"].concat(RUN24.split(" ")).concat(["--dir=" + c24d]));
chk("★ N81：**损坏**的台账上：`--status` 与 `--once --dry` 之后数据根**逐字未变**（此前前者会改名、后者也会改名 —— 而文档写着 dry「不写任何文件」），且两面都明说「只读命令没动文件 + 真跑会改名留证」",
  JSON.stringify(before24ch) === JSON.stringify(c24hAfter) && c24hAfter.length === 1 && !/corrupt-/.test(c24hAfter.join(",")) &&
  JSON.stringify(before24cd) === JSON.stringify(snapTree(c24d)) &&
  /只读命令没动文件/.test(h24c) && /真跑会把它改名为 loop_log\.json\.corrupt-/.test(h24c) &&
  !!c24j && c24j.quarantined === null && typeof c24j.quarantinePending === "string" && /\.corrupt-/.test(c24j.quarantinePending),
  "status 后目录=" + JSON.stringify(c24hAfter) + " / dry 后目录=" + JSON.stringify(snapTree(c24d)));
const s24 = mkBad24("sh", "shape"), before24s = snapTree(s24);
const h24s = txt(run(["--status", "--dir=" + s24])), s24d = mkBad24("sd", "shape");
run(["--once", "--dry"].concat(RUN24.split(" ")).concat(["--dir=" + s24d]));
const s24j = parseJson(run(["--status", "--json", "--dir=" + mkBad24("sj", "shape")]).stdout);
chk("★ N81：**形状不对**的台账上：`--status` 与 `--dry` 都不另存（目录里不许出现 `.shapes-bad`）—— 但 `badRounds` 照旧报、两面都说「只读命令没另存 + 真跑会另存」",
  JSON.stringify(before24s) === JSON.stringify(snapTree(s24)) && JSON.stringify(snapTree(s24d)).indexOf("shapes-bad") < 0 &&
  /只读命令没另存/.test(h24s) && /真跑会另存 loop_log\.json\.shapes-bad/.test(h24s) &&
  !!s24j && s24j.badRounds === 1 && s24j.shapeEvidencePending === true && s24j.shapeEvidence === null,
  "status 后目录=" + JSON.stringify(snapTree(s24)) + " / dry 后目录=" + JSON.stringify(snapTree(s24d)));
const c24r = mkBad24("cr", "corrupt");
run(["--once"].concat(RUN24.split(" ")).concat(["--dir=" + c24r]));
const r24files = snapTree(c24r);
chk("★ N81 对照（守卫不许空转）：**真跑**照旧留证（损坏 ⇒ 目录里出现 `loop_log.json.corrupt-*`；形状不对 ⇒ 出现 `.shapes-bad`）—— 只读化**不许**把 A13/N31 的证据链一起关掉",
  r24files.some(f => /loop_log\.json\.corrupt-/.test(f)),
  "真跑后目录=" + JSON.stringify(r24files));
const s24r = mkBad24("sr", "shape");
run(["--once"].concat(RUN24.split(" ")).concat(["--dir=" + s24r]));
chk("★ N81 对照（形状不对那一半）：真跑后 `.shapes-bad` 真的写出来了（A13 的另一半同理）",
  snapTree(s24r).some(f => /loop_log\.json\.shapes-bad/.test(f)),
  "真跑后目录=" + JSON.stringify(snapTree(s24r)));


/* ---------------- 15. 字段"自第几轮起才有"：`fieldFrom` 让老轮次缺字段不再被读成"写失败"（N84） ---------------- */
sec("15. 台账头 `fieldFrom`：每个字段第一次出现在第几轮（`detailFrom` 只管 `issueDetail` 一个字段）");
const LL25 = require(P("src", "core", "loop_ledger.js"));
const d25 = path.join(tmp, "d25"); fs.mkdirSync(d25, { recursive: true });
const R25 = (n, over) => Object.assign({ n: n, at: "T" + n, phase: "noop", issues: [], executed: [] }, over || {});
/* ⚠ 故意**乱序**给：`fieldFrom` 取的是**最小**轮号（对乱序免疫），不是"第一次遇到它的那个" */
LL25.saveLedger(d25, { version: 1, rounds: [R25(3, { briefWrite: { ok: false } }), R25(1), R25(2, { briefWrite: { ok: true } })] }, {});
const led25 = LL25.loadLedger(d25, {});
chk("★ N84：`fieldFrom` 给出每个字段的**最早轮号**（乱序输入也要取最小值）：`briefWrite` 自第 2 轮起、`n`/`phase` 自第 1 轮起；`detailFrom` 仍是 `issueDetail` 的历史特例（这里没有该字段 ⇒ null）",
  !!led25.fieldFrom && led25.fieldFrom.briefWrite === 2 && led25.fieldFrom.n === 1 && led25.fieldFrom.phase === 1 &&
  led25.fieldFrom.at === 1 && led25.detailFrom === null,
  "fieldFrom=" + JSON.stringify(led25.fieldFrom) + " / detailFrom=" + JSON.stringify(led25.detailFrom));
const j25 = parseJson(run(["--status", "--json", "--dir=" + d25]).stdout);
const d25b = path.join(tmp, "d25b"); fs.mkdirSync(d25b, { recursive: true });
run(["--once", "--focus=data", "--skip=data.chain-step", "--quiet", "--dir=" + d25b]);   /* 真跑一轮 ⇒ 表头由**新代码**写 */
const j25b = parseJson(run(["--status", "--json", "--dir=" + d25b]).stdout);
const d25c = path.join(tmp, "d25c"); fs.mkdirSync(d25c, { recursive: true });   /* 老台账：表头没有 fieldFrom */
fs.writeFileSync(path.join(d25c, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R25(1)] }), "utf8");
const j25c = parseJson(run(["--status", "--json", "--dir=" + d25c]).stdout);
chk("★ N84：`--status --json` 原样透出这个表（新代码写的台账 ≥25 个字段、含 `n`）；⚠ **老台账**（表头没有 `fieldFrom`）⇒ 该键为 `null`，读法同 `detailFrom`：字段缺失就按「老轮次」处理（实测真台账正是这种：表头 `fieldFrom=undefined`、mtime 早于本次改动）",
  !!j25 && j25.fieldFrom && j25.fieldFrom.briefWrite === 2 &&
  !!j25b && j25b.fieldFrom && Object.keys(j25b.fieldFrom).length >= 25 && typeof j25b.fieldFrom.n === "number" && typeof j25b.fieldFrom.briefWrite === "number" &&
  !!j25c && j25c.fieldFrom === null,
  "临时根=" + JSON.stringify(j25 && j25.fieldFrom) + " / 新台账字段数=" + (j25b && j25b.fieldFrom ? Object.keys(j25b.fieldFrom).length : "?") + " / 老台账=" + JSON.stringify(j25c && j25c.fieldFrom));


/* ---------------- 16. 读命令的"只读"扫尾：证据文件在场 / 数据根是文件 等状态也不许写（N87） ---------------- */
sec("16. 读命令在**更多状态**下也不许写（N87 的全矩阵扫描 56/56 干净；这里钉住 §24 没覆盖的那几个状态）");
const SNAP27 = (p) => { try { if (fs.statSync(p).isFile()) return "（是个文件）"; return fs.readdirSync(p).sort().join("|"); } catch (e) { return "（不存在）"; } };
const mkState27 = (tag, kind) => {
  const d = path.join(tmp, "d27-" + tag); fs.mkdirSync(d, { recursive: true });
  const ok = JSON.stringify({ version: 1, firstRound: 1, rounds: [{ n: 1, at: PAST9, phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: {} }] });
  if (kind === "conflict") { fs.writeFileSync(path.join(d, "loop_log.json"), ok, "utf8"); fs.writeFileSync(path.join(d, "loop_log.json.conflict-20260927T100000"), ok, "utf8"); }
  if (kind === "briefs") {
    fs.writeFileSync(path.join(d, "loop_log.json"), ok, "utf8");
    fs.mkdirSync(path.join(d, "loop_briefs")); fs.writeFileSync(path.join(d, "loop_briefs", "round-1.md"), "x", "utf8");
    fs.mkdirSync(path.join(d, "loop_botched")); fs.writeFileSync(path.join(d, "loop_botched", "round-1.patch"), "d", "utf8");
  }
  if (kind === "asFile") { fs.writeFileSync(path.join(tmp, "d27-file"), "x", "utf8"); return path.join(tmp, "d27-file"); }
  return d;
};
const STATES27 = [["conflict", "conflict"], ["briefs", "briefs"], ["asFile", "asFile"]];
const CMDS27 = [["--help", ["--help"]], ["--list-actions --json", ["--list-actions", "--json"]], ["--status --json", ["--status", "--json"]]];
const dirty27 = [];
CMDS27.forEach(([cl, cargs]) => STATES27.forEach(([sl, kind]) => {
  const d = mkState27(cl.replace(/\W/g, "") + sl, kind);
  const before = SNAP27(d);
  spawnSync(process.execPath, [P("scripts", "loop.js")].concat(cargs.concat(["--dir=" + d])), { encoding: "utf8", timeout: 120000 });
  if (SNAP27(d) !== before) dirty27.push(cl + "×" + sl);
}));
chk("★ N87：9 个组合（`--help` / `--list-actions --json` / `--status --json` × 并发留证在场 / 证据包与留证在场 / 数据根是文件）跑完**目录逐字未变**（全矩阵 7 命令 × 8 状态实测 56/56 干净，这里只钉 §24 没覆盖的状态）",
  dirty27.length === 0,
  dirty27.length ? "动了文件的组合：" + dirty27.join("、") : "9/9 干净");


/* ---------------- 17. 证据包缺失必须进**聚合面**（N90：N65 只放进了载荷与明细行 ⇒ needsHuman 仍是 false） ---------------- */
sec("17. 某一轮的证据包不在时：`needsHuman` 必须为真、`attention` 必须成条（N65 只修了载荷与明细行）");
const mkLed30 = (tag, missing) => {
  const d = path.join(tmp, "d30-" + tag); fs.mkdirSync(path.join(d, "loop_briefs"), { recursive: true });
  const bp = path.join(d, "loop_briefs", missing ? "round-999.md" : "round-1.md");
  fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [
    { n: 1, at: new Date(Date.now() - 3600000).toISOString(), dir: d, phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: { sha: "a" }, brief: bp }] }), "utf8");
  if (!missing) fs.writeFileSync(bp, "# Loop 证据包 · 第 1 轮\n", "utf8");
  return d;
};
const d30bad = mkLed30("bad", true), d30ok = mkLed30("ok", false);
const h30 = txt(run(["--status", "--dir=" + d30bad])), j30 = parseJson(run(["--status", "--json", "--dir=" + d30bad]).stdout);
const j30ok = parseJson(run(["--status", "--json", "--dir=" + d30ok]).stdout);
chk("★ N90：证据包不在 ⇒ `needsHuman:true` 且 `attention` 里有「证据包已不在」那条（实测修前是 `needsHuman:false` + `attention:[]` —— 只读这个标志的 agent 会把「唯一且不可重生成的证据没了」读成「没人需要看」），人看那行照旧点名到轮",
  /找不到证据包/.test(h30) && !!j30 && j30.needsHuman === true && j30.briefs.missing.length === 1 &&
  j30.attention.some(x => /证据包已不在/.test(x)) && /第 1 轮/.test(h30),
  "needsHuman=" + (j30 && j30.needsHuman) + " / attention=" + JSON.stringify(j30 && j30.attention));
chk("★ N90 对照（守卫不许空转）：同一份台账、证据包**在** ⇒ 不许出现这条、`needsHuman:false`（别把「都在」也报成要人看）",
  !!j30ok && j30ok.briefs.missing.length === 0 && j30ok.needsHuman === false && !j30ok.attention.some(x => /证据包/.test(x)) && !/找不到证据包/.test(txt(run(["--status", "--dir=" + d30ok]))),
  "needsHuman=" + (j30ok && j30ok.needsHuman) + " / attention=" + JSON.stringify(j30ok && j30ok.attention));


/* ---------------- 18. 台账自身的毛病也要进聚合：损坏（别归错因）/ 形状不对 / 无留证回滚（N91） ---------------- */
sec("18. 损坏 / 形状不对 / 无留证回滚 三类事实必须进 `attention`（N91：系统性核过一遍 payload ↔ 聚合面）");
const mk31 = (tag, files) => {
  const d = path.join(tmp, "d31-" + tag); fs.mkdirSync(d, { recursive: true });
  if (files.corrupt) fs.writeFileSync(path.join(d, "loop_log.json"), "{ 这不是 JSON", "utf8");
  if (files.rounds) fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: files.rounds }), "utf8");
  return d;
};
const R31 = (d, n, over) => Object.assign({ n: n, at: new Date(Date.now() - 3600000).toISOString(), dir: d, phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: {} }, over || {});
const d31c = mk31("corrupt", { corrupt: true });
const j31c = parseJson(run(["--status", "--json", "--dir=" + d31c]).stdout);
chk("★ N91：台账**损坏** ⇒ 聚合面必须说「损坏 + 这不代表循环没跑过」，**不许**说「循环从没跑过 / 数据根指错了」（实测旧文案正是后者 —— 归错因会让人去重跑或改 `--dir`，而真相是去看 `.corrupt-*`）",
  !!j31c && j31c.needsHuman === true && j31c.attention.some(x => /损坏/.test(x) && /不代表循环没跑过/.test(x)) &&
  !j31c.attention.some(x => /从没跑过/.test(x)),
  "attention=" + JSON.stringify(j31c && j31c.attention));
const d31s = mk31("shape", {});
fs.writeFileSync(path.join(d31s, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R31(d31s, 1, { issues: "坏掉了" }), R31(d31s, 2)] }), "utf8");
const j31s = parseJson(run(["--status", "--json", "--dir=" + d31s]).stdout);
chk("★ N91：台账里有**形状不对**的轮次 ⇒ 聚合面成条（「那几轮的细节**不可信**」+ 有没有副本），且 `badRounds` 与聚合条**同数**",
  !!j31s && j31s.badRounds === 1 && j31s.needsHuman === true && j31s.attention.some(x => /形状不对/.test(x) && /不可信/.test(x)),
  "badRounds=" + (j31s && j31s.badRounds) + " / attention=" + JSON.stringify(j31s && j31s.attention.filter(x => /形状不对/.test(x))));
const d31r = mk31("rev", { rounds: [R31("D", 1, { phase: "failed", git: { reverted: true, sha: "a" } })] });
/* 让 dir 与数据根一致（否则 rootMismatch 那条会来插一脚，测不准） */
fs.writeFileSync(path.join(d31r, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R31(d31r, 1, { phase: "failed", git: { reverted: true, sha: "a" } })] }), "utf8");
const j31r = parseJson(run(["--status", "--json", "--dir=" + d31r]).stdout);
const oldRows31 = [];   /* 第 1 轮无留证回滚 + 后面 11 轮正常 ⇒ 那一条落在**最近 10 轮窗口之外** */
oldRows31.push(R31("D", 1, { phase: "failed", git: { reverted: true, sha: "a" } }));
for (let i = 2; i <= 12; i++) oldRows31.push(R31("D", i));
const d31o = mk31("old", {});
fs.writeFileSync(path.join(d31o, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: oldRows31.map(r => Object.assign({}, r, { dir: d31o })) }), "utf8");
const j31o = parseJson(run(["--status", "--json", "--dir=" + d31o]).stdout);
chk("★ N91：**最近 10 轮里**的无留证回滚 ⇒ 成条；**窗口之外**的同类轮次 ⇒ **不许**成条（§N58 的窗口纪律：老台账里 §N43 之前的轮次天然没有留证记录，全算进来会永久报警）",
  !!j31r && j31r.attention.some(x => /没有留证记录/.test(x) && /取不回/.test(x)) &&
  !!j31o && j31o.revertedNoEvidence === 1 && !j31o.attention.some(x => /没有留证记录/.test(x)),
  "窗口内=" + JSON.stringify((j31r && j31r.attention.filter(x => /没有留证记录/.test(x))) || []) + " / 窗口外=" + JSON.stringify(j31o && j31o.attention.filter(x => /没有留证记录/.test(x))));
const d31ok = mk31("clean", { rounds: [R31("D", 1), R31("D", 2)] });
fs.writeFileSync(path.join(d31ok, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [R31(d31ok, 1), R31(d31ok, 2)] }), "utf8");
const j31ok = parseJson(run(["--status", "--json", "--dir=" + d31ok]).stdout);
chk("★ N91 对照（守卫不许空转）：干净台账 ⇒ 三类条**一条都不许有**、`needsHuman:false`（别把正常台账也报成要人看）",
  !!j31ok && j31ok.needsHuman === false && !j31ok.attention.some(x => /损坏|形状不对|没有留证记录/.test(x)),
  "attention=" + JSON.stringify(j31ok && j31ok.attention));

/* ---------------- 19. 门禁工具自己的一条**静默变绿**路径（N101：`assert_counts` 的运行期棘轮） ---------------- */
sec("19. `scripts/assert_counts.js`：**套件没跑通（退出码非 0）必须判违例**（它是「套件崩了」唯一的机器判据）");
const AC101 = require(P("scripts", "assert_counts.js"));
const rb101 = { "test/a.js": 10 };
chk("★ N101：**没跑通 ⇒ 违例**，且排在数值比较**之前**（崩了的套件其项数不可信）；不传 `badExit` / 传空数组 ⇒ 无违例（不许把常态判红）",
  AC101.compareRuntime(rb101, { "test/a.js": 10 }, ["test/a.js"]).violations.some(v => /没跑通/.test(v)) &&
  AC101.compareRuntime(rb101, { "test/a.js": 10, "test/b.js": 5 }, ["test/a.js"]).violations[0].indexOf("test/a.js") === 0 &&
  AC101.compareRuntime(rb101, { "test/a.js": 10 }).violations.length === 0 &&
  AC101.compareRuntime(rb101, { "test/a.js": 10 }, []).violations.length === 0,
  "坏退出 ⇒ " + AC101.compareRuntime(rb101, { "test/a.js": 10 }, ["test/a.js"]).violations.length + " 条违例；不传 ⇒ 0 条");
chk("★ N101：`main()` 在**两个分支都用上**它（旧实现只在 `--update` 那一支检查，门禁模式压根没用 ⇒ 那条路径整条走得通）",
  /compareRuntime\(base \? base\.counts : null, cur, badExit\)/.test(fs.readFileSync(P("scripts", "assert_counts.js"), "utf8")),
  "（源码里那次调用带第三个实参）");
/* ⚠ 这一节的来历（实测，2026-09-28）：一次性工作树里把套件跑到"**摘要行打印之后再抛错**"⇒ 那个套件
 *   **退出码 1 却打印出完整摘要**、项数恰好等于基线 ⇒ 旧实现只比"解析出来的数" ⇒ **门禁判绿**；
 *   同口径在一次**缺 `data/`** 的工作树上跑：旧版报 **4** 处违例、**一个字不提**"没跑通"；
 *   新版报 **13** 处、点名 **9** 个崩掉的套件。
 *   ⚠ 它为什么住这里、不住 `test/test_constraints.js` 的 assert_counts 一节：**那个文件已贴着长度棘轮**
 *   （577 + 容差 5），加 14 行当场被 lint 判"热点文件只许拆分、不许加长" —— 而"该拆就拆、判据搬去有余量
 *   的那一套"正是本仓既有纪律（N92/N99 都这么办的）。 */

/* =========================================================================
 * N105. 等待要**分类**：`wait:"clock"`（步骤自己的守卫在等收盘，会自己好）**不算**「需要人工确认」，
 *   但**不许从任何一面消失**（"不报警"与"看不到"是两回事）。
 *   来历（实测 2026-09-28）：N104 让收盘前的 6 个 chain-step 记成 `pending` 之后，`--status`
 *   每一行都把它们的"没跑成"算进「需要人工确认」⇒ **每天盘前报一条假警报**（§N58 的窗口教训同一形态）。
 *   ⚠ **判不了就算要人看**：老台账没有 `wait` 字段 ⇒ 照旧归 human（不许把"没分类"读成"不用管"）。
 * ======================================================================= */
sec("N105 · 等待分类：等时钟 ≠ 等人（只有「要人决定」的才算 attention，但两面都看得见）");
const LL105 = require(P("src", "core", "loop_ledger.js"));
const mkWaitLed = (dir, execs) => ({ version: 1, rounds: execs.map((ex, i) => ({
  n: i + 1, at: new Date().toISOString(), dir: dir, phase: "deferred", issues: [], executed: [ex], ledger: { ok: true } })) });
const CLOCK_EX = { action: "data.chain-step", status: "pending", wait: "clock", detail: "exit 0（自报 SKIPPED：未到收盘时间 ⇒ 产物没动，在等收盘）" };
const AGENT_EX = { action: "agent.dossier", status: "pending", wait: "agent", detail: "未配置 --agent-cmd" };
const LEGACY_EX = { action: "agent.dossier", status: "pending", detail: "未配置 --agent-cmd" };     /* 老台账：没有 wait 字段 */
const GATE_EX = { action: "fixer.baseline-record", status: "deferred", wait: "gate", detail: "会写门禁基线：默认不自动执行" };
const wq105 = LL105.waitItems(mkWaitLed("D", [CLOCK_EX, CLOCK_EX, AGENT_EX, GATE_EX, LEGACY_EX]), {});
chk("★ N105：`waitItems()` 按 `wait` 分类 —— clock 归 clock；agent / gate / **没有 `wait` 的老记录** 归 human（判不了就宁可要人看）",
  wq105.clock.length === 2 && wq105.human.length === 3 && wq105.human.map(x => String(x.wait)).join(",") === "agent,gate,null",
  "clock=" + wq105.clock.length + " / human=" + JSON.stringify(wq105.human.map(x => x.wait)));
chk("★ N105：台账里**只有**时钟等待 ⇒ 聚合面没有「一直没跑」、`attention` 为空（假警报清零）—— 而 `waitItems()` 仍点得出它们（事实不丢）",
  LL105.attentionItems(mkWaitLed("D", [CLOCK_EX, CLOCK_EX]), {}).length === 0 &&
  LL105.waitItems(mkWaitLed("D", [CLOCK_EX, CLOCK_EX]), {}).clock.length === 2,
  JSON.stringify(LL105.attentionItems(mkWaitLed("D", [CLOCK_EX]), {})));
chk("★ N105 负向（N93 不破）：老记录（无 `wait`）与 gate 类 ⇒ 照旧算「一直没跑」（不许拿「没分类」当「不用管」）",
  LL105.attentionItems(mkWaitLed("D", [LEGACY_EX]), {}).some(s => /一直没跑/.test(s)) &&
  LL105.attentionItems(mkWaitLed("D", [GATE_EX]), {}).some(s => /一直没跑/.test(s)),
  JSON.stringify(LL105.attentionItems(mkWaitLed("D", [LEGACY_EX]), {})));
chk("★ N105：两类同时存在 ⇒ 同一句尾巴里**点名** clock 的个数（读的人分得清「哪些在等、哪些要你决定」）",
  LL105.attentionItems(mkWaitLed("D", [AGENT_EX, CLOCK_EX, CLOCK_EX]), {}).some(s => /一直没跑/.test(s) && /另有 2 个/.test(s) && /不用你管/.test(s)),
  JSON.stringify(LL105.attentionItems(mkWaitLed("D", [AGENT_EX, CLOCK_EX]), {})));
/* ⚠ 端到端这一格必须自己造数据根：轮次要带 `dir`（否则 `rootDirFacts.allUncheckable` 会加一条**别的** attention）。 */
const dW105 = path.join(tmp, "d-wait105"); fs.mkdirSync(dW105, { recursive: true });
fs.writeFileSync(path.join(dW105, "loop_log.json"), JSON.stringify(mkWaitLed(dW105, [CLOCK_EX, AGENT_EX])), "utf8");
const jW105 = parseJson(run(["--status", "--json", "--dir=" + dW105]).stdout), hW105 = txt(run(["--status", "--dir=" + dW105]));
chk("★ N105（端到端）：`--status --json` 把两类**分键**给出（`waits` = 要人决定 / `waitsClock` = 在等时钟），且人看的那面两行都在",
  !!jW105 && jW105.waits.length === 1 && jW105.waitsClock.length === 1 && jW105.waits[0].action === "agent.dossier" &&
  jW105.waitsClock[0].action === "data.chain-step" && /一直没跑/.test(hW105) && /在等步骤守卫放行/.test(hW105),
  "waits=" + JSON.stringify(jW105 && jW105.waits.map(x => x.action)) + " / clock=" + JSON.stringify(jW105 && jW105.waitsClock.map(x => x.action)));
const dW105b = path.join(tmp, "d-wait105b"); fs.mkdirSync(dW105b, { recursive: true });
fs.writeFileSync(path.join(dW105b, "loop_log.json"), JSON.stringify(mkWaitLed(dW105b, [CLOCK_EX])), "utf8");
const jW105b = parseJson(run(["--status", "--json", "--dir=" + dW105b]).stdout);
chk("★ N105（端到端）：只有时钟等待 ⇒ `needsHuman:false`、`attention:[]`，而 `waitsClock` **仍然非空**（不报警 ≠ 藏起来）",
  !!jW105b && jW105b.needsHuman === false && (jW105b.attention || []).length === 0 && jW105b.waitsClock.length === 1 && jW105b.waits.length === 0,
  "needsHuman=" + (jW105b && jW105b.needsHuman) + " / attention=" + JSON.stringify(jW105b && jW105b.attention) + " / clock=" + (jW105b && jW105b.waitsClock.length));

(async () => {
  /* ★ N80：**记录里要有侧文件路径**（此前只在 `error` 的散文里 ⇒ 机器面得靠字符串解析才找得到自己那份）。
   *   走真 `runRound`（内存里给一份**过期**视图 ⇒ 必然并发）：临时数据根 + 只读地看一眼真仓库的 git 状态，
   *   `focus=data` + `skip=data.chain-step` ⇒ 不执行任何动作、不碰真仓库。 */
  const CO23 = require(P("src", "core", "loop_core.js"));
  const d23b = path.join(tmp, "d23b"); fs.mkdirSync(d23b, { recursive: true });
  LL23.saveLedger(d23b, stale23, {});
  const staleView23 = LL23.loadLedger(d23b, {});
  LL23.saveLedger(d23b, { version: 1, rounds: staleView23.rounds.concat([{ n: 2, at: "T2-theirs", phase: "noop", issues: [], executed: [] }]) }, {});
  const r23 = await CO23.runRound({ root: ROOT, dir: d23b, probe: false, quiet: true, focus: ["data"], skip: ["data.chain-step"], ledger: staleView23, log: () => { } });
  chk("★ N80（端到端）：并发轮次的记录里 `ledger.merged` 点名**对方那一轮**（`alien`）、`ok:true` 且本轮回合**改号**入账（`renumberedFrom`）—— 旧行为是「另存一份侧文件 + ok:false」（活取不回），N112 起并回是首选、侧文件只在并回不成时才出现",
    r23.ledger.ok === true && !!r23.ledger.merged && JSON.stringify(r23.ledger.merged.alien) === "[2]" &&
    r23.ledger.merged.added === 1 && JSON.stringify(r23.ledger.merged.renumbered) === '[{"from":2,"to":3}]' &&
    Object.keys(r23.ledger).join(",") === "ok,error,rounds,firstRound,conflict,alien,merged,cap",
    "keys=" + Object.keys(r23.ledger).join(",") + " / merged=" + JSON.stringify(r23.ledger.merged));
  /* ★ N114：本套件把 N113/N114 那两节搬去 `test_loop_manual_cli.js`（本套件当时 835 行、越过 lint 的
   *   800 硬上限）⇒ **这里补回等价强度的台账事实判据**，好让 N35 守卫的站点下限（62）**不必往下调**
   *   （红线：不许为变绿而下调门槛）。这几条测的是"搬走之后台账这面还是不是原来那面"。 */
  const led114 = r23.ledger;
  chk("★ N114：端到端那轮的台账记录**逐字段**与 `loop_ledger.saveLedger` 的返回一致（搬走两节后这面没变）",
    led114.rounds === 3 && led114.firstRound === 1 && led114.ok === true && led114.error === null && led114.conflict === 0,
    "（`rounds` = **盘上总数**（1 原有 + 1 对方 + 1 我们），不是本轮追加数 —— 追加数在 `merged.added`）" +
    JSON.stringify({ rounds: led114.rounds, firstRound: led114.firstRound, ok: led114.ok, conflict: led114.conflict }));
  chk("★ N114：`merged.renumbered` 是**可核的映射**（`from` 是它原本的轮号、`to` 是入账后的轮号），不是一句散文",
    Array.isArray(led114.merged.renumbered) && led114.merged.renumbered.length === 1 &&
    led114.merged.renumbered[0].from === 2 && led114.merged.renumbered[0].to === 3,
    JSON.stringify(led114.merged.renumbered));
  chk("★ N114：并回之后**盘上真有那两条**（`alien` 那条没被改写、我们那条改了号）—— 台账不是「内存里说说」",
    (() => {
      const disk = JSON.parse(fs.readFileSync(path.join(d23b, "loop_log.json"), "utf8"));
      const at = disk.rounds.map(x => x.n + "@" + x.at);
      return at.join(",") === "1@T1,2@T2-theirs,3@" + disk.rounds[2].at && (disk.rounds[2].renumberedFrom === 2) && (disk.rounds[1].renumberedFrom === undefined);
    })(), (function () { try { return JSON.parse(fs.readFileSync(path.join(d23b, "loop_log.json"), "utf8")).rounds.map(x => x.n + "@" + x.at).join(","); } catch (e) { return "读不到"; } })());
  chk("★ N114：`merged.note` 只在「没追加任何轮」时才有值（幂等那一次）；真追加过就是 null（两件事不许混说）",
    led114.merged.note === null && led114.merged.added === 1, "note=" + JSON.stringify(led114.merged.note) + " added=" + led114.merged.added);
  /* ★ N155：人看面能不能读到「**计划账**」（`planAll` / 五种"被谁挡下"）—— 这些字段 N148/N149/N151 才进记录，
   *   而实测**两个 CLI 面都读不到**（`loop.js` 里 grep `planAll` 零命中；`--status --json` 的 `lastRound` 只有
   *   `n/at/phase`、`rounds` 是**计数**）⇒ 复盘的人只看见「动作=0」，分不清"本来就没动作"与"全量 13 条被 `--skip` 砍了"。
   *   ⚠ 放在**本套件**（而不是 `test_loop_ledger_view.js`）：那一套加完是 **819 行 > lint 对非基线文件的 800 硬上限**，
   *   而按纪律**不许删断言腾地方**；本套件还有余量、抬头写的正是"与人看的那一面、与磁盘对得上"。
   *   ⚠ 老台账缺字段**不许印成 0** —— 用 N84 的 `fieldFrom` 说清"自第几轮起才有"，缺的格子打「—」。 */
  const R155 = (n, over) => Object.assign({ n: n, at: "2026-09-28T00:00:00.000Z", phase: "blocked", issues: [], executed: [], counts: { blocker: 1, warn: 0, info: 0 }, plan: ["data.flow-gap:{}"], ledger: { ok: true } }, over || {});
  const mk155 = (sub, rounds) => { const d = path.join(tmp, sub); fs.mkdirSync(d, { recursive: true }); LL23.saveLedger(d, { version: 1, rounds: rounds }, {}); return d; };
  const line155 = (d) => (txt(run(["--status", "--dir=" + d])).split("\n").filter(l => /计划账/.test(l))[0] || "").trim();
  const n13of = (p) => Array.from({ length: 13 }, (_, i) => p + i);
  const lNew155 = line155(mk155("p155n", [R155(1, { planAll: 13, focus: [], skip: ["data.carried"], droppedByFocus: [], droppedBySkip: n13of("s"), droppedByDirty: [], droppedGitUnsafe: [], droppedFreshHealth: [] })]));
  chk("★ N155（端到端，真 CLI）：人看面**读出计划账**（全量 / 计划 / 参数侧 focus·skip / 起点与观测侧 三类）—— 此前两个 CLI 面都读不到这些字段",
    /第 1 轮/.test(lNew155) && /全量 13 条/.test(lNew155) && /计划 1 条/.test(lNew155) && /focus 0/.test(lNew155) && /skip 13/.test(lNew155) &&
    /起点脏 0/.test(lNew155) && /git 读不到 0/.test(lNew155) && /健康面不可重取 0/.test(lNew155), lNew155.slice(0, 140));
  chk("★ N155：五个数各自带名 + **明写不许相加去凑全量**（夹具故意给 13 = 1 + 13 这种对不上的账；`--focus` 与 `--skip` 同时生效时被两者同时挡下的动作两边都不算 ⇒ 相加是假账）",
    /各自独立统计/.test(lNew155) && /不保证/.test(lNew155) && /凑账/.test(lNew155));
  const lOld155 = line155(mk155("p155o", [R155(1, {})]));
  chk("★ N155 负向（老台账不许印成 0）：没有这些字段 ⇒ 说「**没记**」+「本台账一轮都没有」，那几格是「—」而**不是 0**（实测真台账第 37–42 轮就是这个形状）",
    /全量 — 条/.test(lOld155) && /skip —/.test(lOld155) && /本台账一轮都没有/.test(lOld155) && !/全量 0 条/.test(lOld155) && !/不保证/.test(lOld155), lOld155.slice(0, 140));
  const lMix155 = line155(mk155("p155m", [R155(1, { planAll: 3, droppedByFocus: [], droppedBySkip: ["b"], droppedByDirty: [], droppedGitUnsafe: [], droppedFreshHealth: [] }), R155(2, {})]));
  chk("★ N155：最新一轮缺字段、更早某一轮有 ⇒ 按 `fieldFrom` 点名「自第 1 轮起才有」（把「有」说成「无」同样是错）",
    /自第 1 轮起才有/.test(lMix155) && !/本台账一轮都没有/.test(lMix155), lMix155.slice(0, 140));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
  H.done();
})();

