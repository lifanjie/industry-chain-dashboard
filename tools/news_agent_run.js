#!/usr/bin/env node
/* =============================================================================
 * news_agent_run.js — **让 DSH 的看板运维 Agent 在夜里自己分析消息面并推回看板**
 *
 * 用户口径（2026-10-02）：「我希望使用当前 DeepSeek Harness 的看板运维 Agent 来分析消息面，并推送消息」。
 * 实测可行的那条路（`docs/roadmap.md` §五百七十八）：
 *   DSH 安装目录里**有** CLI 包装器 `resources\runtime\cli\bin\dsh.cmd`（用户 PATH 上没有它，所以此前没发现），
 *   而它支持 **`dsh headless "<任务>"`** ——「answer one task, print the result, and exit」，退出码直接反映成败。
 *   ⇒ 22:00 那条定时器（`src/server/news_agent_night.js`）配 `NEWS_AGENT_CMD` 指向本工具即可全自动。
 *
 * **分工（这是设计要点，不是实现细节）**：
 *   · 谁需要大模型 → 交给 `dsh headless`（它就是"当前 DSH 的 agent"：同一套 profile / 凭据 / 工具）；
 *   · 读什么、写回哪、拒收什么 → **仍然全在本仓既有工具里**（`news_agent.js --queue` / `--push`），
 *     所以 agent 只需**执行两条命令**，不许自己拼 `ai_news.json`、不许自己算日期或去重。
 *   ⇒ 提示词里把"两条命令 + 五段式 note + E0 不改分 + 不许编"写死，agent 的自由度只剩**语义判断**这一件。
 *
 * 本工具做三件事：
 *   ① `--prompt`   打印要交给 agent 的任务（`--prompt -` 走 stdin 即：`dsh.cmd headless - < prompt.txt`）；
 *   ② `--run`      真调 `dsh headless`（默认带 30 分钟超时），stdout 原样透出；
 *   ③ **留证**     把这一跑的提示词 / 退出码 / 输出尾部 / 前后条数写进 `<数据根>/news_agent_runs.json`。
 *      —— 无人值守的夜里，这是唯一能事后回答"它到底跑没跑、分析了几条"的东西。
 *
 * ⚠ 纪律：本工具**不自己判断消息**（那是 agent 的事），也**不代推**（推送是 agent 调 `--push` 做的，
 *   走 `ai_export → ai_api.addNews` 唯一实现）；它只负责"把活交出去 + 留下证据"。
 * ⚠ 没配 `dsh` 路径 ⇒ `--run` 立刻如实报错退出（**绝不假装分析过**）。
 *
 * 用法：
 *   node tools/news_agent_run.js --prompt                 # 看/存 任务文本
 *   node tools/news_agent_run.js --prompt=-               # 写到 stdout，供管道喂给 dsh.cmd headless -
 *   node tools/news_agent_run.js --run                    # 真跑一次（默认用内置探测到的 dsh 路径）
 *   node tools/news_agent_run.js --run --timeout-min=30                      # 真跑一次（内置路径已实测可用）
 *   node tools/news_agent_run.js --run --dsh-exe="<DeepSeek Harness.exe>" --dsh-cli="<…/dsh-desktop-host/lib/cli.js>"
 *   node tools/news_agent_run.js --state                  # 看历史跑次（何时跑、跑了几轮、推了几条）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const NF = require(path.join(ROOT, "src", "fetch", "news_feed.js"));
const NA = require(path.join(ROOT, "tools", "news_agent.js"));
const AI = require(path.join(ROOT, "src", "server", "ai_api.js"));
/* ★ B（2026-10-19）：headless 子进程的凭据环境 —— 唯一实现是 `src/shared/dsh_env.js`。
 * 桌面 profile 用账号登录（`deepseek-account`），headless profile 走 `deepseek-official` + API key，
 * 两边不通用 ⇒ 不注入就是每次 1.8 秒 `MISSING_CREDENTIAL`（无人值守那条链一次都没跑成）。 */
const DSH_ENV = require(path.join(ROOT, "src", "shared", "dsh_env.js"));

const RUNS_NAME = "news_agent_runs.json";
const CMD_FILE = "news_agent_cmd.txt";   /* ★ 夜间自动分析的开关文件（`news_agent_night.js` 读它；环境变量优先） */
/* DSH 的三样东西（实测：`dsh.cmd` 包装器里的就是这三样）：
 *   · `dsh.exe`  —— Electron 主程序，带 `ELECTRON_RUN_AS_NODE=1` 时它就是个 Node；
 *   · `cli.js`   —— `@deepseek-ai/dsh-desktop-host` 的 CLI 入口，**在 app.asar 里**（`app.asar\dsh\…`，
 *                  Electron 读得到，但 `fs.existsSync` 判不了 ⇒ 校验只校验 exe，别拿 asar 里的路径去 Test-Path）；
 *   · `--expose-internals` —— 缺了它起不来（实测）。
 * ⚠ **不要**去 spawn `dsh.cmd` 本身：实测无论 `cmd.exe /d /c`、`/s /c` 都报
 *   「The filename, directory name, or volume label syntax is incorrect.」（status 1、0 秒返回）
 *   —— 而**直接起 exe + cli.js**（stdin 喂任务）实测 status 0、3 秒拿到答案。 */
const DSH_DIR = "D:\\Program Files (x86)\\deepseek-harness";
/* ★ 权限覆盖（**必须**）：`headless` profile 默认 `sandbox: read-only` + `approval: ask` ⇒ 无人值守的夜里
 * 没人点批准 ⇒ agent 拿不到任何工具（实测它只能回一句"请给我权限/批准"，exit 0 但什么都没干）。
 * 本仓自带一份 patch（`deploy/dsh_headless_patch.yml`，把它抬到 danger-full-access + approval never），
 * 在**调用命令行上**用 `--patch` 临时套上 —— profile 自身不改，撤销 = 不传这个参数。 */
const DEFAULT_PATCH = path.resolve(__dirname, "../deploy/dsh_headless_patch.yml");
const DEFAULT_EXE = DSH_DIR + "\\DeepSeek Harness.exe";
const DEFAULT_CLI = DSH_DIR + "\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js";

/* ---------- 入参闸门（唯一实现）：--help 退 0、未知标志退 2 ---------- */
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(process.argv.slice(2),
  ["--prompt", "--run", "--enable", "--disable", "--dsh-exe", "--dsh-cli", "--timeout-min", "--limit", "--state", "--json", "--help", "-h"],
  "用法：node tools/news_agent_run.js [--prompt[=FILE|-] | --state | --run [--dsh-exe=路径] [--dsh-cli=路径] [--timeout-min=N] [--limit=N]] [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const args = process.argv.slice(2);
const HAS = n => CF.has(args, n);
/* ★ N381：取值走**共用实现** —— 原来自己那份只认 `--x v`，把本文件抬头与用法里写的
 *   `--dsh-exe="<…>"` / `--prompt=-` 静默忽略（前者回落成默认 exe、后者直接打印用法退出 0）。 */
const val = (n, d) => CF.value(args, n, d);
/* ★ N381：**显式空值不是"没给"** —— `--dsh-exe=` 回落默认 exe 会真起 DSH 会话（与 R12/N232 同一课）。 */
const _empty = CF.emptyValued(args, ["--dsh-exe", "--dsh-cli", "--timeout-min", "--limit"]);
if (_empty.length) { console.error("[news-agent-run] 这些标志给了**空值**：" + _empty.join("、") + "（显式空值不是「没给」：要么给值、要么去掉这个标志）"); process.exit(2); }

/* 取本轮要分析的条目：**优先** 22:00 冻下的队列（不漏、不重复），没有就回退实时快照 */
function batch(dir, limit) {
  const d = NA.fromQueue(dir, { limit: limit || 0 }) || NA.pending(dir, { limit: limit || 0 });
  return d;
}
/** 该给 agent 的任务文本。纯字符串构造 ⇒ 可单测；**不含任何需要 agent 自己推的东西**（路径都写死）。 */
function promptFor(dir, opts) {
  const o = opts || {};
  const d = batch(dir, o.limit);
  const root = o.root || ROOT;
  const q = (d.fromQueue ? "22:00 的队列冻结（" + NF.QUEUE_NAME + "，写于 " + d.queuedAt + "）" : "实时快照");
  const L = [];
  L.push("你是「产业链每日监控看板」的运维 Agent。现在有 " + d.pendingN + " 条**待分析消息面**（来源：" + q + "），请分析并推回看板。");
  L.push("");
  L.push("严格按下面三步做，**不要自己发明别的写法**：");
  L.push("");
  L.push("1. 在工作目录 `" + root + "` 下运行（拿原文与输出模板，markdown 里有全部条目）：");
  L.push("   node tools/news_agent.js --queue --markdown --limit=" + (d.pendingN || 1));
  L.push("   （若该命令输出为空或报错，再退回 `--pending --markdown`。）");
  L.push("");
  L.push("2. 逐条用你的语义能力判断，**只推够得着本池的**：这条消息说的是哪门生意 / 利好利空**池内**哪只票或哪个环节 /");
  L.push("   是情绪催化还是基本面变化 / 拿什么信号能验伪。把判断写成 JSON 文件（先写文件再推，便于复核）：");
  L.push("   **写到数据根里**（不要写到仓库根，那会被结构门禁判「不在预期清单里」）：`" + path.join(dir || DATA, "news_analysis_<日期>.json") + "`");
  L.push('   {"items":[{"ref":"<清单里的 id，必填>","code":"<6位，必须真在池内>","name":"<名字>",');
  L.push('     "kind":"news|announcement|policy|research|rumor|industry","sentiment":"bull|bear|neutral",');
  L.push('     "impact":"high|mid|low","confidence":0.0~1.0,"note":"摘要：…｜传导：…｜性质：…｜验证：…｜量化：E0 不改分"}]}');
  L.push("   注意：`items` 必须是数组，可以只有 1 条，也可以为空数组（**没有够得着的就推空数组**）。");
  L.push("");
  L.push("3. 推回看板：");
  L.push("   node tools/news_agent.js --push <你写的那个 JSON 文件>");
  L.push("   （`ref` 对不上任何抓到过的条目会被**拒收**，回执里逐条给 `why`；幂等：同 code+date+title 会就地更新。）");
  L.push("");
  L.push("纪律（这些是这个项目的硬规则，违反等于污染数据）：");
  L.push("- **不许编**：`ref` 只能是第 1 步清单里出现过的 id；`code` 必须是池内真实代码；不确定就推空数组。");
  L.push("- **E0 并列层**：推回去**不进分、不改榜、不改阈值**；`note` 五段式，末段以「量化：E0 不改分」开头。");
  L.push("- **宁可少推**：只推能点名池内标的或环节的消息；纯宏观/外盘/与本池无关的一律不推。");
  L.push("- **不碰代码、不跑 `npm run check`、不 git 提交**：这一轮你只做消息面分析。");
  L.push("- 判断里**带上反证**：同源消息方向矛盾、或只是情绪而无基本面的，写进 `note` 并把 `confidence` 压到 0.3~0.4。");
  L.push("");
  L.push("最后用一行中文回报：分析了几条、推回几条（若 0 条，说明为什么）。");
  return L.join("\n");
}

/* 子进程输出可能是 UTF-8（我们让 cmd 切了 65001）也可能被系统代码页写成别的 —— 别猜：
 * 有 UTF-16 BOM 就按 UTF-16 解，否则按 UTF-8；解不出来（含替换字符）就当二进制丢失，只留长度。 */
function decode(buf) {
  if (!buf) return "";
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf));
  if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) return b.slice(2).toString("utf16le");
  const s = b.toString("utf8");
  return s.indexOf("\uFFFD") >= 0 ? "[非 UTF-8 输出 " + b.length + " 字节，已丢弃]" : s;
}

/* ---------- 留证 ---------- */
function readRuns(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || DATA, RUNS_NAME), "utf8")) || { runs: [] }; } catch (e) { return { runs: [] }; }
}
function appendRun(dir, rec) {
  const p = path.join(dir || DATA, RUNS_NAME);
  const led = readRuns(dir);
  led.updatedAt = rec.at;
  led.runs = (led.runs || []).concat([rec]).slice(-60);      /* 与其它台账一样有上限，别无限长 */
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(led, null, 1));
  fs.renameSync(tmp, p);
  return { path: p, runs: led.runs.length };
}

/* ---------- 真跑 ---------- */
/* ★ N380：**DSH headless 的调用契约只有这一份** —— 第二个使用者（`tools/loop_agent_run.js`，环路的 agent 交接）
 *   必须调它、**不许再拼一遍 argv**。那段顺序是实测出来的（`--patch/--profile` 必须在 app 名**之前**、
 *   `-` 必须是**唯一**的任务参数、`ELECTRON_RUN_AS_NODE=1` 一个都不能少），抄第二份就是将来两处一起漂。
 *   本函数**只负责起进程**：不判定成败、不打印、不写台账（那些是调用方的事）。
 * @returns {{exe,cli,patch,timeoutMs, code:number|null, stdout, stderr, preErr:string|null}}
 *   `preErr` 非空 = **根本没跑起来**（exe 不在 / spawn 抛错）—— 调用方必须如实报，绝不记成成功。 */
function spawnHeadless(prompt, opts) {
  const o = opts || {};
  const exe = String(o.exe || process.env.NEWS_AGENT_DSH_EXE || DEFAULT_EXE);
  const cli = String(o.cli || process.env.NEWS_AGENT_DSH_CLI || DEFAULT_CLI);
  const patch = String(o.patch || process.env.NEWS_AGENT_DSH_PATCH || DEFAULT_PATCH);
  const timeoutMs = Math.max(1, Number(o.timeoutMs) || 30 * 60000);
  /* ★ B：`keyFrom` 只记**来源**（env/credentials/none），绝不记值 —— 台账与 `--state` 会原样打印它。 */
  const H = DSH_ENV.headlessEnv(process.env);
  const base = { exe: exe, cli: cli, patch: patch, timeoutMs: timeoutMs, keyFrom: H.from, code: null, stdout: null, stderr: null };
  if (!fs.existsSync(exe)) return Object.assign({}, base, { preErr: "找不到 DSH 主程序：" + exe + "（用 --dsh-exe= 指定；**不假装分析过**）" });
  /* 任务走 **stdin**（`-`）：提示词几千字，塞 argv 会撞命令行长度上限。
   * env 必须带 `ELECTRON_RUN_AS_NODE=1`（否则 Electron 去开 GUI 而不是当 Node 跑 cli.js）。
   * ⚠ 参数顺序是实测出来的：`--patch/--profile` 是 **dsh 启动器**的标志，必须**在 app 名之前**、
   *   且 `-` 必须是**唯一的任务参数** —— 写成 `--profile headless headless -` 会把 `-` 当成第二个任务参数，
   *   直接报 `` `-` must be the only task argument ``（实测）。 */
  const argv = ["--expose-internals", cli];
  if (patch && fs.existsSync(patch)) argv.push("--patch", patch);
  argv.push("--profile", "headless", "-");
  try {
    const r = spawnSync(exe, argv, {
      cwd: ROOT, stdio: ["pipe", "pipe", "pipe"], input: Buffer.from(String(prompt == null ? "" : prompt), "utf8"),
      encoding: "buffer", timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024,
      env: Object.assign({}, H.env, { ELECTRON_RUN_AS_NODE: "1" })
    });
    return Object.assign({}, base, { code: r.status, stdout: r.stdout, stderr: r.stderr,
      preErr: (r.status === null && r.error) ? ("调用失败：" + String(r.error.message || r.error)) : null });
  } catch (e) { return Object.assign({}, base, { preErr: "调用失败：" + e.message }); }
}

function run(dir, opts) {
  const o = opts || {};
  const d = dir || DATA;
  const at = new Date().toISOString();
  const before = { news: AI.loadNews(d).items.length, pending: batch(d, 0).pendingN };
  const prompt = promptFor(d, { limit: o.limit, root: ROOT });
  const sp = spawnHeadless(prompt, { exe: o.exe, cli: o.cli, patch: o.patch,
    timeoutMs: Math.max(1, parseInt(o.timeoutMin || process.env.NEWS_AGENT_TIMEOUT_MIN || "30", 10)) * 60000 });
  const rec = { at: at, mode: "headless", exe: sp.exe, patch: sp.patch, keyFrom: sp.keyFrom,
    timeoutMin: Math.round(sp.timeoutMs / 60000), pendingIn: before.pending,
    newsBefore: before.news, code: sp.code, ok: !sp.preErr && sp.code === 0, pushed: 0, out: "", err: "" };
  if (sp.stdout) rec.out = decode(sp.stdout).slice(-8000);
  if (sp.stderr) rec.err = decode(sp.stderr).slice(-2000);
  if (sp.preErr) rec.err = (rec.err ? sp.preErr + " ｜ " + rec.err : sp.preErr);
  const after = { news: AI.loadNews(d).items.length };
  rec.newsAfter = after.news;
  rec.pushed = Math.max(0, after.news - before.news);
  /* 尾部留一句人类可读的结论：stdout 的最后一行非空文本（headless 的答案就在那里） */
  rec.answer = (rec.out || "").split("\n").map(s => s.trim()).filter(Boolean).pop() || "";
  appendRun(d, rec);
  return rec;
}
function state(dir) {
  const led = readRuns(dir);
  const runs = led.runs || [];
  const ok = runs.filter(x => x.ok);
  return { updatedAt: led.updatedAt || null, runs: runs.length, ok: ok.length,
    last: runs.length ? Object.assign({}, runs[runs.length - 1], { out: undefined, err: undefined }) : null,
    totalPushed: runs.reduce((s, x) => s + (x.pushed || 0), 0), ledger: path.join(dir || DATA, RUNS_NAME) };
}

/* ---------- 开关（写/删 `<数据根>/news_agent_cmd.txt`）：抽成函数便于单测，CLI 只是包一层 ---------- */
/* ★ 2026-10-05（用户拍板「本机出分析 → 推到生产」）：**默认的夜间命令是两步 —— 分析 + 推送**。
 *   为什么并进默认值、而不是让操作员自己往 `news_agent_cmd.txt` 里加：`--disable`/`--enable` 会把那个文件
 *   **重写成这里的默认值** ⇒ 加在文件里的一次改动会被下一次 enable 循环悄悄抹掉，而"没推"在界面上看不出来
 *   （实测：2026-10-02 之后 7 轮推送一次都没跑，生产比本机少 12 条，没有任何地方报）。
 *   `&&` 是有意的：agent 那一跑失败就**不推**（当天没有新东西），而失败会如实报出来（不掩盖成"推过了"）。
 *   推送本身是幂等 upsert（去重键与 `ai_api.addNews` 逐字同源），重跑安全；判据 `node scripts/push_news.js --status`。 */
const DEFAULT_CMD = "node tools/news_agent_run.js --run --timeout-min=30 && node scripts/push_news.js";
function setCmd(dir, opts) {
  const o = opts || {};
  const p = path.join(dir || DATA, CMD_FILE);
  if (o.off) { try { fs.unlinkSync(p); } catch (e) { } return { path: p, on: false }; }
  const cmd = String(o.cmd || "").trim() || DEFAULT_CMD;
  fs.writeFileSync(p, cmd + "\n");
  return { path: p, on: true, cmd: cmd };
}

/* ---------- CLI ---------- */
if (require.main === module) {
  try {
    if (HAS("--state")) {
      const s = state(DATA);
      console.log(HAS("--json") ? JSON.stringify(s, null, 1) : ("跑过 " + s.runs + " 次（成功 " + s.ok + "）｜累计推回 " + s.totalPushed + " 条｜台账 " + s.ledger +
        (s.last ? "｜最近一次 " + s.last.at + " exit=" + s.last.code + " 推回 " + s.last.pushed + " 条：" + (s.last.answer || "").slice(0, 80) : "")));
      process.exit(0);
    }
    /* ★ 开关的**唯一实现**：写/删 `<数据根>/news_agent_cmd.txt`（`news_agent_night.js` 读它）。
     * 为什么要这条命令：服务不会带着我们临时 export 的环境变量重启，而"夜里自动分析"必须能持久开关。 */
    if (HAS("--enable") || HAS("--disable")) {
      const tm = val("--timeout-min", "") || "30";
      const r = setCmd(DATA, { off: HAS("--disable"), cmd: val("--enable", "") ||
        ("node tools/news_agent_run.js --run --timeout-min=" + tm + " && node scripts/push_news.js") });
      if (!r.on) console.log("[news-agent-run] 已**关**：删除 " + r.path + "（22:00 那条定时器回到「只准备队列」）");
      else {
        console.log("[news-agent-run] 已**开**：22:00 那条定时器会执行 `" + r.cmd + "`（写入 " + r.path + "）");
        console.log("  ⚠ 这条命令走的是 `deploy/dsh_headless_patch.yml`（danger-full-access + approval never）——");
        console.log("     无人值守要它真能动工具，就必须如此；撤销 = `node tools/news_agent_run.js --disable`。");
      }
      process.exit(0);
    }
    if (HAS("--prompt")) {
      const txt = promptFor(DATA, { limit: parseInt(val("--limit", "0"), 10) || 0 });
      const to = val("--prompt", "");
      if (to && to !== "-" && to !== "true") {
        fs.writeFileSync(path.resolve(to), txt);
        console.log("[news-agent-run] 任务文本已写 " + path.resolve(to) + "（" + Buffer.byteLength(txt) + " 字节）");
      } else console.log(txt);
      process.exit(0);
    }
    if (HAS("--run")) {
      const r = run(DATA, { exe: val("--dsh-exe", ""), cli: val("--dsh-cli", ""), timeoutMin: val("--timeout-min", ""), limit: parseInt(val("--limit", "0"), 10) || 0 });
      if (HAS("--json")) console.log(JSON.stringify(r, null, 1));
      else {
        console.log("[news-agent-run] exit=" + r.code + (r.ok ? " ✓" : " ✗") +
          "｜待分析 " + r.pendingIn + " 条｜消息面 " + r.newsBefore + " → " + r.newsAfter + "（新增 " + r.pushed + "）");
        if (r.answer) console.log("[news-agent-run] agent 回报：" + r.answer);
        if (r.err) console.log("[news-agent-run] 诊断尾部：" + String(r.err).slice(-300));
      }
      process.exit(r.ok ? 0 : 1);
    }
    console.log("用法：node tools/news_agent_run.js [--prompt[=FILE|-] | --state | --run [--dsh-exe=路径] [--dsh-cli=路径] [--timeout-min=N] [--limit=N]] [--json]");
    process.exit(0);
  } catch (e) { console.error("[news-agent-run] 异常：" + e.message); process.exit(1); }
}

module.exports = { promptFor: promptFor, run: run, state: state, setCmd: setCmd, batch: batch, readRuns: readRuns,
  appendRun: appendRun, decode: decode, spawnHeadless: spawnHeadless, RUNS_NAME: RUNS_NAME, CMD_FILE: CMD_FILE, DEFAULT_EXE: DEFAULT_EXE, DEFAULT_CLI: DEFAULT_CLI,
  DEFAULT_PATCH: DEFAULT_PATCH };
