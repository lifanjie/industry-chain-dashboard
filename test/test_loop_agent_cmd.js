#!/usr/bin/env node
/* =============================================================================
 * test_loop_agent_cmd.js — ★ G5：环路的**外部 agent 开关**（`<数据根>/loop_agent_cmd.txt`）与交接工具
 *   （`tools/loop_agent_run.js`）的契约。
 *
 * 为什么单列一套（2026-10-03）：`test_loop_manual_cli.js` 已到 **794/800**、`test_loop_cli.js` 795/800、
 *   `test_loop.js` 与 `test_loop_safety.js` 贴死长度棘轮 —— 三处都放不下这一节（同一纪律已拆过 12 次）。
 *   ⚠ 新增套件必须**同时**登记进 `npm run check` 与 `deploy/ci.sh`（`test_constraints.js` §5b2 盯着这件事）。
 *
 * 守的是"用户拍板那句话"本身（默认关 + 判不了不许当没配 + 不假装跑过 + DSH 调用只有一份实现）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · 外部 agent 开关（G5）");
const chk = H.chk, sec = H.sec;
const AC = require(P("src", "core", "loop_agent_cmd.js"));
const LA = require(P("tools", "loop_agent_run.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopagent-"));

/* ============================ 1. 开关：默认关 + 判不了不许当"没配" ============================ */
sec("1. 开关（唯一实现 `loop_agent_cmd.js`）：**默认关**、优先级 CLI > env > 文件、判不了要说判不了");
chk("★ G5：没有开关文件 ⇒ `on:false`（**默认关**，环路回到「只产出证据包、代码零改动」）；`--enable` 写入的命令**带 `{brief}` 占位**（环路按它替换成证据包路径）",
  (() => {
    const d = path.join(tmp, "d1"); fs.mkdirSync(d, { recursive: true });
    const off = AC.readSwitch(d);
    const on = AC.setSwitch(d, {});
    const wrote = fs.readFileSync(on.path, "utf8").trim();
    return off.on === false && off.cmd === null && on.on === true && /\{brief\}/.test(wrote) &&
      /loop_agent_run\.js --run/.test(wrote) && AC.readSwitch(d).cmd === wrote;
  })(), (() => { const d = path.join(tmp, "d1"); return "默认=" + JSON.stringify(AC.readSwitch(d).on) + " ｜ 开启后=" + fs.readFileSync(path.join(d, AC.CMD_FILE), "utf8").trim(); })());
chk("★ G5：`--disable` 删文件（幂等：删两次都成功）；**文件在但内容是空的** ⇒ 按关处理并说清原因（空命令不是命令，写进去等于把环路丢给一个必然失败的 shell）",
  (() => {
    const d = path.join(tmp, "d2"); fs.mkdirSync(d, { recursive: true });
    AC.setSwitch(d, {});
    const off = AC.setSwitch(d, { off: true });
    const again = AC.setSwitch(d, { off: true });
    const gone = !fs.existsSync(off.path);        /* ⚠ 必须在写"空文件"**之前**取（否则自己把文件又造出来了） */
    fs.writeFileSync(path.join(d, AC.CMD_FILE), "   \n");
    const empty = AC.readSwitch(d);
    return off.on === false && again.on === false && gone && empty.on === false && /空的/.test(empty.why);
  })(), "空文件 ⇒ " + JSON.stringify(AC.readSwitch(path.join(tmp, "d2")).why));
chk("★ G5 负向（**判不了 ≠ 没配**）：开关文件**读不出来**（权限/目录坏）⇒ `on:null` + `why` 说清是哪一步，**绝不当成「关」**；`ENOENT` 才是「关」（那才是「没配」）",
  (() => {
    const eacces = { readFileSync: () => { const e = new Error("EACCES: permission denied"); e.code = "EACCES"; throw e; } };
    const enoent = { readFileSync: () => { const e = new Error("ENOENT"); e.code = "ENOENT"; throw e; } };
    const bad = AC.readSwitch(".", { fs: eacces }), none = AC.readSwitch(".", { fs: enoent });
    return bad.on === null && /读不出来/.test(bad.why) && /判不了/.test(bad.why) && none.on === false && none.why === "" &&
      AC.resolveAgentCmd({}, ".", { fs: eacces }).cmd === null && AC.resolveAgentCmd({}, ".", { fs: eacces }).why !== "";
  })(), "读不出来 ⇒ on=" + JSON.stringify(AC.readSwitch(".", { fs: { readFileSync: () => { const e = new Error("x"); e.code = "EACCES"; throw e; } } }).on));
chk("★ G5：优先级 **CLI > 环境变量 > 文件开关**（文件是持久档，前两者给一次性覆盖）；三样都没有 ⇒ `cmd:null`",
  (() => {
    const d = path.join(tmp, "d3"); fs.mkdirSync(d, { recursive: true });
    AC.setSwitch(d, { cmd: "node from-file.js --run {brief}" });
    const cli = AC.resolveAgentCmd({ cli: "node from-cli.js" }, d);
    const env = AC.resolveAgentCmd({ env: "node from-env.js" }, d);
    const file = AC.resolveAgentCmd({}, d);
    const none = AC.resolveAgentCmd({}, path.join(tmp, "empty-x"));
    return cli.from === "cli" && /from-cli/.test(cli.cmd) && env.from === "env" && /from-env/.test(env.cmd) &&
      file.from === "file" && /from-file/.test(file.cmd) && none.cmd === null && none.from === "none";
  })(), "三档来源：" + ["cli", "env", "file"].join("/"));

/* ============================ 2. 任务文本（纯函数） ============================ */
sec("2. 交给 agent 的任务文本：把**红线**与**唯一判据**写死（agent 的自由度只剩「读证据包 + 改代码」）");
const brief99 = path.join(tmp, "round-99.md");
fs.writeFileSync(brief99, "# 证据包 · 第 99 轮\n", "utf8");
const prompt99 = LA.promptFor(brief99);
chk("★ G5：任务文本点名**证据包路径**与轮号（不让 agent 自己去猜/去找），并要求**先完整读它**再决定改不改",
  prompt99.indexOf(brief99) >= 0 && /第 99 轮/.test(prompt99) && /完整读它/.test(prompt99) && /不改也行/.test(prompt99) && /宁可不改/.test(prompt99));
chk("★ G5：红线逐条写进文本 —— **不提交/不推送/不 reset --hard**（提交是环路的事）、**不动 data/**、**不放松门禁**（三个 `--update` 点名）、**不删断言/抬棘轮**",
  /不提交、不推送/.test(prompt99) && /git commit/.test(prompt99) && /git push/.test(prompt99) && /reset --hard/.test(prompt99) &&
  /data\//.test(prompt99) && /constraints --update/.test(prompt99) && /lint --update-baseline/.test(prompt99) && /assert-counts --update/.test(prompt99) &&
  /删断言/.test(prompt99) && /棘轮/.test(prompt99));
chk("★ G5：自验判据是 **`npm run check` 全绿**（唯一判据），并要求「跑不绿就还原自己的改动、别留半成品」",
  /npm run check/.test(prompt99) && /全绿/.test(prompt99) && /git checkout -- /.test(prompt99) && /别留半成品/.test(prompt99));

/* ============================ 3. 工具：不假装跑过 + 留证 ============================ */
sec("3. 交接工具 `loop_agent_run.js`：**不假装跑过**、每跑留证（含「改了没有」）");
chk("★ G5：证据包读不到 ⇒ `ok:false` + 点名路径，且**没改任何东西是确定的**（`changed:0`，不是「判不了」）",
  (() => {
    const d = path.join(tmp, "led1"); fs.mkdirSync(d, { recursive: true });
    const r = LA.run(d, { brief: path.join(tmp, "__no_such_brief.md"), gitRun: () => ({ status: 0, stdout: "" }) });
    return r.ok === false && /读不到证据包/.test(r.err) && r.code === null && r.changed === 0 && r.dirtyAfter === 0;
  })(), (() => { const d = path.join(tmp, "led1"); const r = LA.readRuns(d).runs.slice(-1)[0] || {}; return "err=" + String(r.err).slice(0, 40) + " code=" + r.code + " changed=" + r.changed; })());
chk("★ G5：`dsh` 不在 ⇒ **如实报错退出**（`找不到 DSH 主程序`），**绝不**记成成功；那一跑仍然进台账（无人值守里这是唯一能事后回答「它到底跑没跑」的东西）",
  (() => {
    const d = path.join(tmp, "led2"); fs.mkdirSync(d, { recursive: true });
    const r = LA.run(d, { brief: brief99, exe: path.join(tmp, "没有这个.exe"), gitRun: () => ({ status: 0, stdout: "" }) });
    const led = LA.readRuns(d);
    const last = led.runs[led.runs.length - 1] || {};
    return r.ok === false && r.code === null && /找不到 DSH 主程序/.test(r.err) && /不假装/.test(r.err) &&
      led.runs.length === 1 && last.brief === brief99 && last.round === 99 && last.ok === false;
  })(), (() => { const d = path.join(tmp, "led2"); const l = LA.readRuns(d).runs.slice(-1)[0] || {}; return "台账 1 条：round=" + l.round + " ok=" + l.ok + " err=" + String(l.err).slice(0, 34); })());
chk("★ G5：`changed` 只在**两头都读得到**脏文件数时才给结论（少一头 ⇒ `null` = 判不了）—— 绝不拿 0 冒充「没改」",
  (() => {
    const d = path.join(tmp, "led3"); fs.mkdirSync(d, { recursive: true });
    const r = LA.run(d, { brief: brief99, exe: path.join(tmp, "没有这个.exe"), gitRun: () => ({ status: 128, stdout: "" }) });
    return r.changed === null && r.dirtyBefore === null && r.dirtyAfter === null;
  })(), "git 读不到 ⇒ changed=" + JSON.stringify(LA.run(path.join(tmp, "led3"), { brief: brief99, exe: path.join(tmp, "x.exe"), gitRun: () => ({ status: 128, stdout: "" }) }).changed));

/* ============================ 4. 唯一实现（静态） ============================ */
sec("4. 静态守卫：**DSH 调用契约只有一份**、开关只有一份、环路真的接上了它");
const toolSrc = fs.readFileSync(P("tools", "loop_agent_run.js"), "utf8");
const loopSrc = fs.readFileSync(P("scripts", "loop.js"), "utf8");
/* ⚠ 剥注释走**唯一实现** `test/_frontend_source.js` 的 `stripComments`（状态机：注释抹成空格、字符串原样保留）。
 *   不剥就会把"注释里点名这些字面量"当成违例 —— 而注释里正该点名它们（说清"为什么只有一份"）。
 *   （上一轮我在 §N378 里用**正则**剥注释踩过：源码里 `/api/*` 含块注释起始符 ⇒ 真的重复实现被一起抹掉 ⇒ 假绿。） */
const STRIP = require(P("test", "_frontend_source.js")).stripComments;
const ownsDshArgv = (s) => /ELECTRON_RUN_AS_NODE|expose-internals|--profile headless|--patch/.test(s);
chk("★ G5：交接工具**调** `news_agent_run.spawnHeadless`，自己**不拼** DSH 的 argv（那几个字面量一个都不许出现在**代码**里 —— 它们与 `--patch` 的顺序都是实测出来的契约，抄一份就是将来两处一起漂）",
  /spawnHeadless\s*\(/.test(STRIP(toolSrc)) && !ownsDshArgv(STRIP(toolSrc)),
  "调共用=" + /spawnHeadless\s*\(/.test(STRIP(toolSrc)) + " ｜ 自己拼 argv=" + ownsDshArgv(STRIP(toolSrc)));
chk("★ G5 负向（守卫不许空转）：把**旧写法**（工具自己拼 `--expose-internals` + `ELECTRON_RUN_AS_NODE` 的一段源码）喂进同一判据必须判失败",
  ownsDshArgv("const argv = ['--expose-internals', cli]; argv.push('--profile','headless','-'); spawnSync(exe, argv, {env:{ELECTRON_RUN_AS_NODE:'1'}})") &&
  !ownsDshArgv("const sp = NA.spawnHeadless(prompt, {timeoutMs: n});"));
chk("★ G5：开关的**写入**只有 `loop_agent_cmd.setSwitch` 一处（工具只转调，不许自己写那个文件）；环路侧**读**它走 `resolveAgentCmd`（三档优先级的唯一实现）",
  /AC\.setSwitch\(/.test(STRIP(toolSrc)) && !/writeFileSync\([^)]*CMD_FILE/.test(STRIP(toolSrc)) &&
  /acMod\.resolveAgentCmd\(/.test(STRIP(loopSrc)) && /acMod\.CMD_FILE/.test(STRIP(loopSrc)));

/* ============================ 5. 端到端（真 spawn 环路） ============================ */
sec("5. 端到端：开关打开 ⇒ 环路自己就会说「这一轮把证据包交出去」；关掉 ⇒ 又回到「只产出证据包」");
const runLoop = (args) => spawnSync(process.execPath, [P("scripts", "loop.js")].concat(args), { encoding: "utf8", timeout: 120000 });
const d5 = path.join(tmp, "d5"); fs.mkdirSync(d5, { recursive: true });
const on5 = String(runLoop(["--once", "--dry", "--dir=" + d5]).stdout || "");
AC.setSwitch(d5, { cmd: "node tools/loop_agent_run.js --run {brief}" });
const on6 = String(runLoop(["--once", "--dry", "--dir=" + d5]).stdout || "");
AC.setSwitch(d5, { off: true });
const off7 = String(runLoop(["--once", "--dry", "--dir=" + d5]).stdout || "");
chk("★ G5（端到端，只读 `--dry`）：开关**关**时环路不提 agent 文件、且计划里是「未配置 --agent-cmd ⇒ 只产出证据包」；`--enable` 之后同一命令多出「由**文件开关**启用」那句，**而且诊断证据变成「本轮将用 --agent-cmd 交给外部 agent」**（⚠ 判据看的是**真的用上了**，不是那句提示）；`--disable` 之后两者都回退",
  !/文件开关/.test(on5) && /未配置 --agent-cmd/.test(on5) && !/本轮将用 --agent-cmd/.test(on5) &&
  /由\*\*文件开关\*\*启用/.test(on6) && /loop_agent_cmd\.txt/.test(on6) &&
  /本轮将用 --agent-cmd/.test(on6) && !/未配置 --agent-cmd/.test(on6) &&
  !/文件开关/.test(off7) && /未配置 --agent-cmd/.test(off7) && !/本轮将用 --agent-cmd/.test(off7),
  "关=" + /文件开关/.test(on5) + "/用上=" + /本轮将用 --agent-cmd/.test(on5) + " ｜ 开=" + /文件开关/.test(on6) + "/用上=" + /本轮将用 --agent-cmd/.test(on6) + " ｜ 再关=" + /文件开关/.test(off7) + "/用上=" + /本轮将用 --agent-cmd/.test(off7));

/* ============================ 6. ★ N381 取值两种写法（回归） ============================ */
sec("6. ★ N381：标志取值**两种写法**（`--x=v` 与 `--x v`）—— 自己抄的那份 `val()` 曾把 `=` 形式**静默忽略**");
const CF381 = require(P("src", "shared", "cli_flags.js"));
chk("★ N381：共用取值器两种写法都认、`--x --y` **不许**把 `--y` 吃成值、`--x=`（显式空）能被点名（R12/N232 同一课）",
  CF381.value(["--dsh-exe=A B\\c.exe"], "--dsh-exe", "") === "A B\\c.exe" &&
  CF381.value(["--dsh-exe", "P"], "--dsh-exe", "") === "P" &&
  CF381.value(["--x", "--y"], "--x", "DEF") === "DEF" && CF381.value([], "--x", "DEF") === "DEF" &&
  CF381.has(["--x=1"], "--x") === true && CF381.has(["--x", "1"], "--x") === true && CF381.has(["--y"], "--x") === false &&
  CF381.emptyValued(["--dsh-exe=", "--limit=3"], ["--dsh-exe", "--limit"]).join() === "--dsh-exe",
  "`=`形=" + JSON.stringify(CF381.value(["--a=1"], "--a", "-")) + " · 空格形=" + JSON.stringify(CF381.value(["--a", "1"], "--a", "-")) +
  " · `--x --y`=" + JSON.stringify(CF381.value(["--x", "--y"], "--x", "DEF")) + " · 空值=" + JSON.stringify(CF381.emptyValued(["--dsh-exe="], ["--dsh-exe"])));
chk("★ N381（端到端，**真 spawn**）：`--dsh-exe=<假 exe>` 必须**真的被用上**（留证里 `exe` 就是它、`timeoutMin` 也是 `--timeout-min=1`），**绝不回落**到环境变量里的那个 —— 这一条正是「静默回落默认 exe ⇒ **真起了一个 DSH 会话**」的回归判据",
  (() => {
    const d6 = path.join(tmp, "d6"); fs.mkdirSync(d6, { recursive: true });
    const fakeA = path.join(d6, "a.js"), fakeB = path.join(d6, "b.js");
    fs.writeFileSync(fakeA, 'let b="";process.stdin.on("data",d=>b+=d).on("end",()=>{console.log("FAKE-A 收到字节="+Buffer.byteLength(b,"utf8"));process.exit(0);});', "utf8");
    fs.writeFileSync(fakeB, 'console.log("FAKE-B（env 回落，绝不该出现）");process.exit(0);', "utf8");
    /* ⚠ `DSH_DATA_DIR` 指向临时根 ⇒ 留证/开关都落在那儿，**不碰真数据根**（套件不许往生产台账里写东西）。 */
    const r = spawnSync(process.execPath, [P("tools", "loop_agent_run.js"), "--run", brief99, "--dsh-exe=" + process.execPath, "--dsh-cli=" + fakeA, "--timeout-min=1", "--json"],
      { encoding: "utf8", timeout: 90000, cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: d6, NEWS_AGENT_DSH_EXE: process.execPath, NEWS_AGENT_DSH_CLI: fakeB }) });
    const j = (() => { try { return JSON.parse(String(r.stdout)); } catch (e) { return {}; } })();
    return r.status === 0 && j.ok === true && j.exe === process.execPath && j.timeoutMin === 1 &&
      /FAKE-A/.test(String(j.answer)) && !/FAKE-B/.test(String(r.stdout)) &&
      fs.existsSync(path.join(d6, LA.RUNS_NAME));
  })(), "本格自证：留证写在临时根、exe = 真 node 路径、输出里没有 FAKE-B");

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
H.done();
