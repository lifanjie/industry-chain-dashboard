#!/usr/bin/env node
/* =============================================================================
 * test_loop_agent_run.js — 交接工具 `tools/loop_agent_run.js` **增强面**的契约：
 *   ① 任务文本的必读指针 / 记账要求 / 选股链预注册（WS2，2026-11-16）；
 *   ② 每日次数上限护栏（WS1，见 §2）。
 *
 * 为什么单列一套：`test_loop_agent_cmd.js` 已 166/167 行（长度棘轮只容 1 行）⇒ 新断言放新文件，
 *   **不抬基线**（红线：门禁只许变强；constraints 的命令集合棘轮只拦删除、放行新增）。
 *   ⚠ 新增套件必须**同时**登记进 `npm run check` 与 `deploy/ci.sh`（`test_constraints.js` §5b2 盯着这件事）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · 交接工具增强（任务文本 + 每日上限）");
const chk = H.chk, sec = H.sec;
const LA = require(P("tools", "loop_agent_run.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopagentrun-"));
const brief = path.join(tmp, "round-77.md");
fs.writeFileSync(brief, "# 证据包 · 第 77 轮\n", "utf8");
const prompt = LA.promptFor(brief);
/* 负向用例的靶子：**旧版任务文本**（没有增强面那些句子）—— 守卫不许空转 */
const OLD = "你是「产业链每日监控看板」的运维 Agent。第一步：完整读它。宁可不改。红线：不提交、不推送。自验：npm run check 全绿。";

/* ============================ 1. 任务文本增强（WS2） ============================ */
sec("1. 任务文本：必读指针 / 记账 / 预注册（旧红线一条不许丢）");
const hasPointers = s => /LoopEngineering红线\.md/.test(s) && /运维Agent手册\.md/.test(s) && /必读/.test(s);
const hasLedger = s => /追加一节/.test(s) && /archive_roadmap\.js --keep=N --apply/.test(s);
const hasPrereg = s => /预注册/.test(s) && /test\/test_picks\.js --fast/.test(s);
chk("★ WS2：任务文本点名**两份必读文档**（红线表 + 运维手册），要求改之前先读（任务文本只是摘要）",
  hasPointers(prompt), "两份指针都在=" + hasPointers(prompt));
chk("★ WS2（负向）：旧版任务文本喂同一判据必须判失败（守卫不许空转）",
  !hasPointers(OLD) && !hasLedger(OLD) && !hasPrereg(OLD), "旧文本三条判据全红");
chk("★ WS2：记账要求 —— 改了代码要在 roadmap **追加一节**（实测数字+判据命令）；bloat 门红照它打印的归档命令跑",
  hasLedger(prompt), "追加一节=" + /追加一节/.test(prompt) + " ｜ 归档命令=" + /archive_roadmap\.js --keep=N --apply/.test(prompt));
chk("★ WS2：选股链改动要**先预注册**（假设+通过线、只用冻结日之后的新样本）、一次只改一处、加跑 test_picks --fast",
  hasPrereg(prompt) && /一次只改一处/.test(prompt) && /冻结日之后/.test(prompt), "预注册=" + /预注册/.test(prompt) + " ｜ fast=" + /test\/test_picks\.js --fast/.test(prompt));
chk("★ WS2（回归）：旧红线与唯一判据**不因增补而丢** —— 不提交/不推送、不动 data/、三个 --update 点名、npm run check 全绿、宁可不改、先完整读证据包",
  /不提交、不推送/.test(prompt) && /git push/.test(prompt) && /reset --hard/.test(prompt) && /data\//.test(prompt) &&
  /constraints --update/.test(prompt) && /lint --update-baseline/.test(prompt) && /assert-counts --update/.test(prompt) &&
  /npm run check/.test(prompt) && /全绿/.test(prompt) && /宁可不改/.test(prompt) && /完整读它/.test(prompt) && /别留半成品/.test(prompt),
  "旧红线逐条仍在");
chk("★ WS2：两份必读文档**真的在盘上**（指针不许指到空文件；手册是新增的持久知识库）",
  fs.existsSync(P("docs", "LoopEngineering红线.md")) && fs.existsSync(P("docs", "运维Agent手册.md")),
  "红线.md=" + fs.existsSync(P("docs", "LoopEngineering红线.md")) + " ｜ 手册=" + fs.existsSync(P("docs", "运维Agent手册.md")));

/* ============================ 2. 每日次数上限（WS1） ============================ */
sec("2. 每日上限：本地日 / 只数真跑 / spawn 之前拒绝 / 坏值 exit 2");
const { spawnSync } = require("child_process");
const NOW = new Date("2026-11-16T12:00:00+08:00");
const mk = (at, mode) => ({ at: at, mode: mode || "headless", ok: true });
chk("★ WS1：countToday 按**本地日**且只数 mode:headless（00:30+08:00 那笔属本地 16 日而非 UTC 15 日；昨天的不算；cap-refused 不占配额）",
  LA.countToday([mk("2026-11-16T00:30:00+08:00"), mk("2026-11-16T09:00:00+08:00"), mk("2026-11-15T23:00:00+08:00"), mk("2026-11-16T10:00:00+08:00", "cap-refused")], NOW) === 2,
  "count=" + LA.countToday([mk("2026-11-16T00:30:00+08:00"), mk("2026-11-16T09:00:00+08:00"), mk("2026-11-15T23:00:00+08:00"), mk("2026-11-16T10:00:00+08:00", "cap-refused")], NOW));
chk("★ WS1：capReached 边界（2 笔到上限 2 ⇒ true；1 笔 ⇒ false）且默认上限 = 2（缺省 cap 与显式 2 同判）",
  LA.capReached([mk(NOW.toISOString()), mk(NOW.toISOString())], NOW, 2) === true &&
  LA.capReached([mk(NOW.toISOString())], NOW, 2) === false && LA.DEFAULT_MAX_PER_DAY === 2 &&
  LA.capReached([mk(NOW.toISOString()), mk(NOW.toISOString())], NOW) === true,
  "默认上限=" + LA.DEFAULT_MAX_PER_DAY);
/* 夹具：临时数据根 + 一个"被起就会写标记"的假 cli（判"到底起没起"的唯一可核读数） */
function capFixture(name) {
  const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true });
  const marker = path.join(d, "spawned.txt"), cli = path.join(d, "fake.js");
  fs.writeFileSync(cli, 'require("fs").writeFileSync(' + JSON.stringify(marker) + ',"1");console.log("FAKE-OK");process.exit(0);', "utf8");
  return { d: d, marker: marker, cli: cli };
}
const seedToday = (d, n) => { for (let i = 0; i < n; i++) LA.appendRun(d, { at: new Date().toISOString(), mode: "headless", ok: true }); };
const runFake = (f, extra) => LA.run(f.d, Object.assign({ brief: brief, exe: process.execPath, cli: f.cli, gitRun: () => ({ status: 0, stdout: "" }) }, extra || {}));
chk("★ WS1：到上限 ⇒ **spawn 之前拒绝**（假 exe 没被起）、留 cap-refused 证据（ok:false / code:null / changed:0）、**不占配额**（真跑数仍是 2）",
  (() => {
    const f = capFixture("cap1"); seedToday(f.d, 2);
    const r = runFake(f);
    const led = LA.readRuns(f.d);
    return r.mode === "cap-refused" && r.ok === false && r.code === null && r.changed === 0 && /上限/.test(r.err) &&
      !fs.existsSync(f.marker) && LA.countToday(led.runs, new Date()) === 2 && led.runs[led.runs.length - 1].mode === "cap-refused";
  })(), (() => { const f = capFixture("cap1b"); seedToday(f.d, 2); const r = runFake(f); return "mode=" + r.mode + " ｜ 假exe被起=" + fs.existsSync(f.marker) + " ｜ err=" + String(r.err).slice(0, 30); })());
chk("★ WS1：跨日归零（两笔都在昨天 ⇒ 今天照跑，mode:headless 且假 exe 真被起）",
  (() => {
    const f = capFixture("cap2");
    LA.appendRun(f.d, { at: new Date(Date.now() - 86400000).toISOString(), mode: "headless", ok: true });
    LA.appendRun(f.d, { at: new Date(Date.now() - 86400000).toISOString(), mode: "headless", ok: true });
    const r = runFake(f);
    return r.mode === "headless" && r.ok === true && fs.existsSync(f.marker);
  })(), "昨天 2 笔 ⇒ 今天 mode=" + (() => { const f = capFixture("cap2b"); LA.appendRun(f.d, { at: new Date(Date.now() - 86400000).toISOString(), mode: "headless", ok: true }); return runFake(f).mode; })());
chk("★ WS1：--max-per-day 收紧/放宽都真生效（=1 时今天 1 笔即拒；=3 时今天 2 笔仍放行）",
  (() => {
    const f1 = capFixture("cap3"); seedToday(f1.d, 1);
    const r1 = runFake(f1, { maxPerDay: 1 });
    const f3 = capFixture("cap4"); seedToday(f3.d, 2);
    const r3 = runFake(f3, { maxPerDay: 3 });
    return r1.mode === "cap-refused" && !fs.existsSync(f1.marker) && r3.mode === "headless" && r3.ok === true && fs.existsSync(f3.marker);
  })(), "=1 拒 / =3 放");
chk("★ WS1（CLI 真 spawn）：--max-per-day=0 / abc / 1.5 / 显式空 ⇒ 一律 exit 2（R12：坏值不静默回落）",
  (() => {
    const f = capFixture("capcli");
    const env = Object.assign({}, process.env, { DSH_DATA_DIR: f.d });
    return ["0", "abc", "1.5", ""].every(v => spawnSync(process.execPath, [P("tools", "loop_agent_run.js"), "--run", brief, "--max-per-day=" + v],
      { encoding: "utf8", timeout: 30000, cwd: ROOT, env: env }).status === 2);
  })(), "四档坏值全 exit 2");
chk("★ WS1（CLI 真 spawn）：到上限 ⇒ exit 1 且 --json 可解析出 mode:cap-refused，假 exe 没被起（留证落在 DSH_DATA_DIR 临时根，不碰生产台账）",
  (() => {
    const f = capFixture("capcli2"); seedToday(f.d, 2);
    const r = spawnSync(process.execPath, [P("tools", "loop_agent_run.js"), "--run", brief, "--dsh-exe=" + process.execPath, "--dsh-cli=" + f.cli, "--json"],
      { encoding: "utf8", timeout: 30000, cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: f.d }) });
    const j = (() => { try { return JSON.parse(String(r.stdout)); } catch (e) { return {}; } })();
    return r.status === 1 && j.mode === "cap-refused" && j.ok === false && !fs.existsSync(f.marker) && fs.existsSync(path.join(f.d, LA.RUNS_NAME));
  })(), "exit=1 ｜ mode=cap-refused ｜ 假exe未被起");

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
H.done();
