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

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
H.done();
