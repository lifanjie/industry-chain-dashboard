#!/usr/bin/env node
/* =============================================================================
 * test_dsh_env.js — ★ B（2026-10-19）：`dsh headless` 子进程的**凭据环境**契约。
 *
 * 守的是那次真实故障：桌面 profile 走 `deepseek-account` 账号登录，headless profile 走
 *   `deepseek-official` + API key，两边不通用 ⇒ 环路/夜间消息面 agent 每次 1.8 秒
 *   `MISSING_CREDENTIAL` 退出，两份台账一次成功记录都没有。
 * 修法 = 把 `<DSH_HOME>/.credentials.yaml` 里已有的 `refs.DEEPSEEK_API_KEY` 交给子进程 env。
 *
 * 这条纪律比"能跑"更重要（所以逐条钉住）：
 *   ① 环境里已有 ⇒ **以环境为准**（不覆盖）；
 *   ② 读不出来（没文件 / 没这一项 / 值是 `${env:…}` 引用）⇒ `from:"none"` + `why`，**不假装有**；
 *   ③ **密钥值不进诊断字段、不进日志** —— 返回值可以整体打印/写台账；
 *   ④ 端到端：`spawnHeadless` 真的把 key 交给了子进程（假 exe=node + 假 cli 只打印 env）。
 *
 * ⚠ 新增套件必须**同时**登记进 `npm run check` 与 `deploy/ci.sh`（`test_constraints.js` §5b2 盯着）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("B · headless 凭据环境（dsh_env）");
const chk = H.chk, sec = H.sec;
const DE = require(P("src", "shared", "dsh_env.js"));
const NA = require(P("tools", "news_agent_run.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dshenv-"));

H.begin();
const EF = require(P("src", "shared", "env_file.js"));
const efDir = path.join(tmp, "ef"); fs.mkdirSync(efDir); fs.writeFileSync(path.join(efDir, ".env"), "# c\nFTSHARE_API_KEY=k1\nASHAREAPI_KEY = k2\n");
const efEnv = { FTSHARE_API_KEY: "keep" }; const efR = EF.load(path.join(efDir, ".env"), efEnv);
chk("★ 2026-11-27：`.env` 加载器（唯一实现）—— 注释/空格/裸值可解析、已有环境变量**不覆盖**、返回值不含任何值",
  efR.loaded && efR.keys === 2 && efR.added === 1 && efEnv.FTSHARE_API_KEY === "keep" && efEnv.ASHAREAPI_KEY === "k2" && JSON.stringify(efR).indexOf("k1") < 0);

/* ============================ 1. 三档来源 ============================ */
sec("1. 三档来源：环境变量 > 凭据文件 > 都没有（不塞空值、不假装有）");
const home1 = path.join(tmp, "home1");
fs.mkdirSync(home1, { recursive: true });
fs.writeFileSync(path.join(home1, DE.CRED_FILE), "version: 1\nrefs:\n  DEEPSEEK_API_KEY: sk-from-file\n  DASHSCOPE_API_KEY: other-key\n");
const fromFile = DE.headlessEnv({}, { home: home1 });
const fromEnv = DE.headlessEnv({ DEEPSEEK_API_KEY: "sk-from-env" }, { home: home1 });
const fromNone = DE.headlessEnv({}, { home: path.join(tmp, "no-such-home") });
chk("★ B：凭据文件里的 `refs.DEEPSEEK_API_KEY` 被取出来塞进 env；`from` 如实说来源（只记来源、不记值）",
  fromFile.env.DEEPSEEK_API_KEY === "sk-from-file" && fromFile.from === "credentials" && /\.credentials\.yaml$/.test(fromFile.path),
  "from=" + fromFile.from);
chk("★ B：环境里已有 ⇒ **以环境为准**（不覆盖）；`from:\"env\"`",
  fromEnv.env.DEEPSEEK_API_KEY === "sk-from-env" && fromEnv.from === "env");
chk("★ B 负向：读不到凭据 ⇒ `from:\"none\"`、env 里**没有**这个键（绝不塞空串冒充「有 key」），且 `why` 说得清是哪一步",
  fromNone.from === "none" && !("DEEPSEEK_API_KEY" in fromNone.env) && /没有凭据文件/.test(fromNone.why), fromNone.why);
chk("★ B：`headlessEnv` **不就地改**调用方传进来的环境对象（返回副本）",
  (() => { const base = {}; DE.headlessEnv(base, { home: home1 }); return !("DEEPSEEK_API_KEY" in base); })());

/* ============================ 2. 解析细节 ============================ */
sec("2. 凭据文件解析：只认 `refs:` 段里的那一项，别把别的键当它");
chk("★ B：带引号的值去引号；**别的键不串**（`DASHSCOPE_API_KEY` 不会被当成 DEEPSEEK 的）",
  DE.refValue("refs:\n  DASHSCOPE_API_KEY: sk-wrong\n  DEEPSEEK_API_KEY: \"sk-quoted\"\n", "DEEPSEEK_API_KEY").value === "sk-quoted");
chk("★ B：`refs:` 段**之外**的同名键不算（顶格 `DEEPSEEK_API_KEY:` 属别的段）",
  DE.refValue("DEEPSEEK_API_KEY: sk-outside\nrefs:\n  OTHER: x\n", "DEEPSEEK_API_KEY").value === null);
chk("★ B 负向：值是 `${env:…}` 这样的**引用** ⇒ 不当成可用密钥，`why` 点名「是引用」",
  (() => { const r = DE.refValue("refs:\n  DEEPSEEK_API_KEY: ${env:DEEPSEEK_API_KEY}\n", "DEEPSEEK_API_KEY");
    return r.value === null && /引用/.test(r.why); })());
chk("★ B 负向：`refs` 里这一项存在但**值是空的** ⇒ 不当成可用密钥，且说清是空值",
  (() => { const r = DE.refValue("refs:\n  DEEPSEEK_API_KEY: \"\"\n", "DEEPSEEK_API_KEY");
    return r.value === null && /是空的/.test(r.why); })());

/* ============================ 3. 判不了就说判不了（不抛） ============================ */
sec("3. 判不了不许抛、也不许静默：坏文件 / 读不出来 都要有 `why`");
chk("★ B：凭据文件**读不出来**（EACCES）⇒ 不抛异常，`from:\"none\"` + `why` 点名路径与原因",
  (() => {
    const bad = { readFileSync: () => { const e = new Error("EACCES: permission denied"); e.code = "EACCES"; throw e; } };
    const r = DE.headlessEnv({}, { home: home1, deps: { fs: bad } });
    return r.from === "none" && /读不出来/.test(r.why) && r.why.indexOf(home1) >= 0;
  })());
chk("★ B：文件里没有 `refs:` 段 ⇒ 不崩，`why` 说「没有 refs 段」",
  DE.refValue("version: 1\nrecords:\n  a: b\n", "DEEPSEEK_API_KEY").value === null &&
  /没有 `refs:` 段/.test(DE.refValue("version: 1\n", "DEEPSEEK_API_KEY").why));

/* ============================ 4. 密钥不进日志 / 不进诊断字段 ============================ */
sec("4. 纪律：密钥值**不进日志、不进诊断字段**（返回值可以整体打印、整体写台账）");
const secret = "sk-do-not-log-9f3c";
const home4 = path.join(tmp, "home4");
fs.mkdirSync(home4, { recursive: true });
fs.writeFileSync(path.join(home4, DE.CRED_FILE), "refs:\n  DEEPSEEK_API_KEY: " + secret + "\n");
chk("★ B：整个调用过程中 `console.log/warn/error` 一次都没出现密钥；返回值的 JSON（去掉 env）里也没有",
  (() => {
    const seen = [];
    const save = { log: console.log, warn: console.warn, error: console.error };
    console.log = console.warn = console.error = (...a) => seen.push(a.join(" "));
    let r;
    try { r = DE.headlessEnv({}, { home: home4 }); } finally { console.log = save.log; console.warn = save.warn; console.error = save.error; }
    const diag = JSON.stringify({ from: r.from, why: r.why, path: r.path });
    return seen.join("\n").indexOf(secret) < 0 && diag.indexOf(secret) < 0 && r.env.DEEPSEEK_API_KEY === secret;
  })());

/* ============================ 5. 端到端：真的交到子进程手里 ============================ */
sec("5. 端到端（**真 spawn**）：`spawnHeadless` 把 key 放进子进程 env；环境已有则不覆盖");
const fakeCli = path.join(tmp, "fake-cli.js");
fs.writeFileSync(fakeCli, "process.stdout.write(String(process.env.DEEPSEEK_API_KEY || \"<none>\"));\n", "utf8");
const home5 = path.join(tmp, "home5");
fs.mkdirSync(home5, { recursive: true });
fs.writeFileSync(path.join(home5, DE.CRED_FILE), "refs:\n  DEEPSEEK_API_KEY: sk-e2e-42\n");
const savedEnv = { key: process.env.DEEPSEEK_API_KEY, home: process.env.DSH_HOME };
let e2e;
try {
  delete process.env.DEEPSEEK_API_KEY;
  process.env.DSH_HOME = home5;
  const a = NA.spawnHeadless("x", { exe: process.execPath, cli: fakeCli, patch: "", timeoutMs: 20000 });
  process.env.DEEPSEEK_API_KEY = "sk-env-7";
  const b = NA.spawnHeadless("x", { exe: process.execPath, cli: fakeCli, patch: "", timeoutMs: 20000 });
  e2e = { a: NA.decode(a.stdout || "").trim(), aFrom: a.keyFrom, b: NA.decode(b.stdout || "").trim(), bFrom: b.keyFrom, aErr: a.preErr };
} finally {
  if (savedEnv.key == null) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = savedEnv.key;
  if (savedEnv.home == null) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedEnv.home;
}
chk("★ B（端到端）：凭据文件里的 key **真的**进了子进程（假 cli 打印出来就是它），`keyFrom:\"credentials\"`",
  e2e.a === "sk-e2e-42" && e2e.aFrom === "credentials" && !e2e.aErr, "子进程读到=" + e2e.a + " ｜ 来源=" + e2e.aFrom);
chk("★ B（端到端）：父进程环境里已有 key ⇒ 子进程拿到的是它（**不**被凭据文件盖掉），`keyFrom:\"env\"`",
  e2e.b === "sk-env-7" && e2e.bFrom === "env", "子进程读到=" + e2e.b + " ｜ 来源=" + e2e.bFrom);

H.done();
