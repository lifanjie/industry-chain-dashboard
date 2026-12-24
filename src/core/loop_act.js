/* =============================================================================
 * loop_act.js — Loop Engineering 的**动作白名单**（唯一执行入口）
 *
 * 为什么必须是"白名单"而不是"循环自己拼命令"：
 *   一套能自己改代码、自己提交的循环，最容易出的不是 bug，而是**权限膨胀** ——
 *   今天为修 A 加一条 `git reset --hard`，明天为修 B 加一条 `--force`，没人看得住。
 *   所以这里把"循环会执行的每一类动作"写成一张**可以一眼看完**的表：
 *     · 表里没有的动作 id ⇒ **拒绝执行**（不是"尽力而为"）；
 *     · 每个动作声明 `kind`（data / code / agent）与风险档；
 *     · **写门禁基线的动作默认不执行**（`risk:"baseline"` 或 `writesBaseline`）—— 门禁基线只许人手动；
 *     · 有**外部副作用**的动作（如收盘链的 alerts 会真推送）默认不执行，要显式开闸；
 *     · 每个动作声明 `touched`（改动哪些文件），代码动作的改动面**必须是可枚举的**，
 *       这样 VERIFY 才知道该 `node --check` 哪些文件、该提交哪些路径。
 *
 * ⚠ 2026-09-27 对抗审计修掉的四条：
 *   **A6** `fixer.shell-cache-bump` 旧实现顺手跑了 `constraints --update`（R4 明令禁止的基线写入）——
 *        现在**只升 CACHE、不写基线**，记基线走另一个默认不执行的动作；`defaultRunner` 同时**剔掉三个
 *        `*_ALLOW_*` 环境变量**（否则启动环境里残留一个就成了"把门禁改松"的洗白通道）。详见方案 §2 R4。
 *   **A10** `risk:"baseline"` 的拦截原来放在**动作自己的 run 首行** ⇒ 以后新增一个基线动作、
 *        忘写那行就会被执行。现在拦截在 `executeOne` **调用 run 之前**。
 *   **A11** agent 没配 `--agent-cmd` 时旧实现返回 `ok:true, pending:true` ⇒ 被记成"执行成功"。
 *        现在 `pending` 是独立状态，不计入成功。
 *   **A16** `data.chain-step: alerts` 会经 `alerts_server` **真推送告警**，方案里却当它是纯数据动作。
 *        现在带外部副作用的动作要 `--allow-push` 才执行。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync, execSync } = require("child_process");
/* ★ N169：动作身份的**唯一实现**在 `loop_brief`（零依赖；`loop_act` 已经 require 它 ⇒ 不会成环）。 */
const actTag = require("./loop_brief.js").actTag;

const NODE = process.execPath;

/* 循环派生的子进程**一律不许**继承这三个"把门禁改松"的开关：循环没有资格替人确认松绑（审计 A6）。 */
const GATE_LOOSENING_ENV = ["CONSTRAINTS_ALLOW_GATE_WEAKEN", "LINT_BASELINE_ALLOW_GROWTH", "ASSERT_COUNTS_ALLOW_WEAKEN"];
/* ★ **凭据类**环境变量：`DSH_HEALTH_*` 循环自己要用，但**子进程一律不需要**（npm / git / 收盘链 / 外部 agent）
 * ⇒ 不能随 `process.env` 漏进构建工具、日志与 agent 进程树；代价（有意）是子进程里再起 loop 要自己再给凭据。 */
const SECRET_ENV = ["DSH_HEALTH_USER", "DSH_HEALTH_PASS", "DSH_HEALTH_COOKIE"];

function childEnv(extra) {
  const env = Object.assign({}, process.env, extra || {});
  GATE_LOOSENING_ENV.concat(SECRET_ENV).forEach(k => { delete env[k]; });
  return env;
}

/* =============================================================================
 * 默认执行器：**永不抛**（统一成 {code, out, ms}），带超时、剔掉洗白开关。
 * 注入点：测试传自己的 run，一行命令都不真跑。
 * ⚠ `opts.shell` 只在"给了外部 agent 命令行"时用（那条命令的形态由用户决定，
 *   循环无法也不该替它拆 argv）；本仓自己的动作一律走 execFileSync + argv 数组。
 * ==========================================================================*/
function defaultRunner(cmd, args, opts) {
  const o = opts || {};
  const t0 = Date.now();
  const env = childEnv(o.env);
  try {
    const out = o.shell
      ? execSync(cmd, { cwd: o.cwd, encoding: "utf8", timeout: o.timeoutMs || 10 * 60 * 1000,
          maxBuffer: o.maxBuffer || (1 << 26), env: env, stdio: ["ignore", "pipe", "pipe"] })
      : execFileSync(cmd, args, {
          cwd: o.cwd, encoding: "utf8", timeout: o.timeoutMs || 10 * 60 * 1000,
          maxBuffer: o.maxBuffer || (1 << 26), env: env, stdio: ["ignore", "pipe", "pipe"]
        });
    return { code: 0, out: String(out), ms: Date.now() - t0 };
  } catch (e) {
    const out = String((e && e.stdout) || "") + String((e && e.stderr) || "");
    const msg = String((e && e.message) || e);
    /* ★ N136：**为什么非 0** 不能只留在 `error` 里 —— 动作的 detail 只印 `out`（`tail(r.out, 3)`），
     *   于是"超时被杀 / 没权限 / 输出超上限"这些**只出现在 `error`** 的成因在证据里一个字都没有
     *   （实测：挂住的 agent 超时 ⇒ detail = `agent exit 1；（无输出）`，而 `error` 里明明有 `ETIMEDOUT`）。
     *   这里把成因并进 `out`（已经在 `out` 里就不重复），`error` 字段照旧原样保留。 */
    return {
      code: e.status == null ? 1 : e.status,
      out: out + (msg && out.indexOf(msg) < 0 ? (out ? "\n" : "") + msg : ""),
      error: msg, ms: Date.now() - t0
    };
  }
}

/* =============================================================================
 * 动作表
 *   run(a, ctx) ⇒ { ok, detail, touched?:[路径], cmds?:[命令串], pending?:bool }
 *   ctx = { root, dir, run, log, allowBaselineUpdate, allowPush, agentCmd, round, budget, brief }
 * ==========================================================================*/
const ACTIONS = {

  /* ---------------- 数据动作：只调用已有的生成器 ---------------- */
  "data.flow-gap": {
    kind: "data", risk: "normal",
    title: () => "补历史存档的资金流缺口（mainFlow/xlFlow/mainPct）",
    /* 为什么带 --conc 2 --pace 400：`history_backfill.js` 自己的注释写着这是"实测不易触发 456 的稳健档"。
     * 循环是无人值守的，宁可慢，也不要为了快把上游封得更久（同一教训在 upstream_backoff.js 里）。 */
    run: (a, ctx) => {
      const days = Math.max(1, (a.args && a.args.days) || 7);
      const args = ["--max-old-space-size=4096", "src/server/history_backfill.js", "--flow-gap", "--flow-final", "--days=" + days, "--conc=2", "--pace=400"];
      const r = ctx.run(NODE, args, { cwd: ctx.root, timeoutMs: 20 * 60 * 1000 });
      return { ok: r.code === 0, detail: "exit " + r.code + "；" + tail(r.out, 3), cmds: ["node " + args.slice(1).join(" ")] };
    }
  },

  "data.chain-step": {
    kind: "data", risk: "normal",
    title: (a) => "重跑收盘链步骤 `" + ((a.args && a.args.step) || "?") + "`",
    /* `alerts` 一步会经 `alerts_server` **真推送**告警（审计 A16）——
     * 这不是"读数据"，是有外部后果的动作，所以它要 `--allow-push` 才执行。 */
    sideEffects: (a) => ((a.args && a.args.step) === "alerts" ? ["push"] : []),
    /* 复用收盘链的**顺序、守卫、重试与串行锁**（不新增第二条执行路径）：`--only` 按 STEPS 表内顺序执行，未到收盘/
     * 当天已生成如实记 skipped（幂等，不是失败）。★ `args.force` ⇒ 追加 `--refetch` 把当日守卫按下去重取（板块降级那类
     * 问题当天唯一的修法，见 §二百二十八）。⚠ 旗标**故意不叫** git 里那个同义字 —— `test_loop.js` 有红线断言盯着源码。
     * ★ N104：**一步都没跑成**（汇总 `成功 0 / 跳过 >0 / 失败 0`、原因「未到收盘时间」）不许记成执行成功（与 A11 同族）；只报「当天已生成」这类非等待原因时照旧算 ok（产物本该是新的 ⇒ 复验该红就红）。 */
    run: (a, ctx) => {
      const step = (a.args && a.args.step) || "";
      if (!step) return { ok: false, detail: "缺少 args.step" };
      const heavy = /^(picks|leftside)$/.test(step), args = ["--expose-gc", "--max-old-space-size=" + (heavy ? "8192" : "4096"), "src/server/close_chain.js", "--only=" + step].concat(a.args && a.args.force ? ["--refetch"] : []);
      const t0 = Date.now(), r = ctx.run(NODE, args, { cwd: ctx.root, timeoutMs: (a.args && a.args.timeoutMs) || (heavy ? 120 : step === "acadlong" ? 200 : 30) * 60 * 1000 });   /* ★ 2026-12-20 R62：acadlong（academic 长历史重写 daily_bars_long.js）全量 2628 只 / 网关并发 4 实测约 145 分钟 ⇒ 单独给 200 分钟；沿用 30 分钟会在跑到一半时被杀并误记失败（它不在 heavy=8192 堆名单里：4096 堆够用） */
      /* ★ N272：先问链自己的**结构化记录**（`probeStep`：只认这一次跑写出来的那份），stdout 只当兜底 —— 旧实现全靠中文散文判定，措辞一改 SKIP 就会被记成"执行成功"（细节见 chain_run_log.js）。 */
      const CR = require("./chain_run_log.js"), PR = CR.probeStep(ctx.dir || "", step, t0), st = PR.st;
      const skipped = st ? st.status === "skipped" : /skipped/.test(r.out), waiting = r.code === 0 && (st ? (st.status === "skipped" && /未到收盘/.test(st.detail)) : (/成功 0 \/ 跳过 [1-9]/.test(r.out) && !/失败 [1-9]/.test(r.out) && /未到收盘时间/.test(r.out)));
      return { ok: r.code === 0, pending: waiting, wait: waiting ? "clock" : null, cmds: ["node " + args.slice(1).join(" ")],
        detail: "exit " + r.code + (waiting ? "（自报 SKIPPED：未到收盘时间 ⇒ 产物没动，在等收盘，记 pending 不计成功）" : (skipped ? "（含 skipped：守卫命中属正常幂等）" : "")) + "；" + CR.probeNote(PR, step) + "；" + tail(r.out, 4) };
    }
  },

  /* ---------------- 代码动作：改动面可枚举，必须过 VERIFY ---------------- */
  "fixer.shell-cache-bump": {
    kind: "code", risk: "normal", writesBaseline: false,
    title: () => "壳缓存指纹对齐：SHELL 内容变了 ⇒ 升 public/sw.js 的 CACHE 版本",
    /* ★ A6 修法：**只升版本，不碰基线**。
     * `constraints.js` 的违例判据是"内容变了但 CACHE 没升"，所以升完版本违例就消失了，
     * 不需要（也绝不允许自动）写基线。基线里那个 digest 由人工跑 `npm run constraints:update` 记录 ——
     * 本动作把这条命令打印出来，而不是替人执行。 */
    run: (a, ctx) => {
      const fsx = ctx.fs || fs;                          /* 可注入：测试要断言"它只改 sw.js、不起子进程" */
      const sw = path.join(ctx.root, "public", "sw.js");
      let text = "";
      try { text = fsx.readFileSync(sw, "utf8"); }
      catch (e) { return { ok: false, detail: "读不到 public/sw.js：" + e.message }; }
      const m = text.match(/const CACHE = "([^"]*?)(\d+)";/);
      if (!m) return { ok: false, detail: "public/sw.js 里找不到 `const CACHE = \"…<数字>\";`，拒绝瞎改" };
      const from = parseInt(m[2], 10), to = from + 1;
      fsx.writeFileSync(sw, text.replace(m[0], 'const CACHE = "' + m[1] + to + '";'), "utf8");
      return {
        ok: true, touched: ["public/sw.js"],
        detail: "CACHE " + from + " → " + to + "（未动基线）",
        cmds: ["npm run constraints:update   # ← 由人确认后记录新指纹"]
      };
    }
  },

  "fixer.roadmap-archive": {
    kind: "code", risk: "normal",
    title: () => "roadmap 按季归档（幂等；节内文字逐字节照搬）",
    run: (a, ctx) => {
      const keep = (a.args && a.args.keep) || 15;
      const args = ["scripts/archive_roadmap.js", "--keep=" + keep, "--apply"];
      const r = ctx.run(NODE, args, { cwd: ctx.root, timeoutMs: 180000 });
      return { ok: r.code === 0, detail: "exit " + r.code + "；" + tail(r.out, 3), cmds: ["node " + args.join(" ")] };
    }
  },

  "fixer.baseline-record": {
    kind: "code", risk: "baseline", writesBaseline: true,   /* ★ 默认不执行 */
    title: (a) => "记录门禁基线的既成事实（" + ((a.args && a.args.which) || "constraints") + "）—— 需 --allow-baseline-update",
    run: (a, ctx) => {
      const which = (a.args && a.args.which) || "constraints";
      const reason = (a.args && a.args.reason) || "loop: 记录既成事实";
      const map = {
        constraints: ["scripts/constraints.js", "--update", "--reason=" + reason],
        lint: ["scripts/lint.js", "--update-baseline", "--reason=" + reason],
        assert: ["scripts/assert_counts.js", "--update", "--reason=" + reason]
      };
      if (!map[which]) return { ok: false, detail: "未知的基线档位：" + which };
      const r = ctx.run(NODE, map[which], { cwd: ctx.root, timeoutMs: 180000 });
      return { ok: r.code === 0, detail: "exit " + r.code + "；" + tail(r.out, 2), cmds: ["node " + map[which].join(" ")] };
    }
  },

  /* ---------------- 证据动作：循环不自称能发明改进 ---------------- */
  "agent.dossier": {
    kind: "agent", risk: "normal",
    title: () => "产出证据包并（可选）交给外部 agent",
    /* 循环把"上下文 + 红线 + 验证方式"交出去，再把对方改出来的东西**原样送进门禁**。
     * 改动面由 loop_core 事后从 `git status` 反推（这里不猜）。 */
    run: (a, ctx) => {
      const brief = ctx.brief;
      if (!brief) return { ok: false, detail: "没有证据包可写（缺 brief）" };
      if (!ctx.agentCmd) return { ok: true, pending: true, wait: "agent", detail: "未配置 --agent-cmd ⇒ 只产出证据包 " + brief + "，代码零改动" };
      /* ★ N135：**同一轮里 agent 命令只跑一次** —— `topic` 只是**我们**用来分辨"是哪件事"的，
       *   agent 拿到的是**同一份证据包**（实测：计划里 3 个 `agent.dossier` ⇒ 命令行**逐字相同**地起了 3 次，
       *   第 2/3 次还落在第 1 次刚改过的树上；一次最多 60 分钟）。
       *   ⚠ **opt-in**：只有 `executePlan` 会装 `agentRuns` 这个"本轮"计数 ⇒ **直接**调 `executeOne` 的调用方
       *   （套件/单动作路径）永远照跑，不会被一个自己都不知道的旗标静默跳过。 */
      if (typeof ctx.agentRuns === "number") {
        if (ctx.agentRuns > 0) return { ok: true, detail: "本轮**已跑过一次** agent 命令（同一份证据包 " + brief + "）⇒ 不重复起进程（N135：`topic` 只用于分辨是哪件事，agent 看的是整份证据包）" };
        ctx.agentRuns = 1;
      }
      /* ★ N36：路径必须**加引号**再拼 shell 行（否则含空格时 agent 收到被切开的 argv，而退出码仍是 0）。
       *   helper 放 `loop_brief.js`（本文件贴着长度棘轮 0 余量）；这里**内联 require** 同样是为了不多占一行。 */
      const built = require("./loop_brief.js").agentBriefArg(ctx.agentCmd, brief);
      if (built.error) return { ok: false, detail: "拒绝把证据包路径交给 agent：" + built.error };
      const cmdline = built.cmd;
      const r = ctx.run(cmdline, [], { cwd: ctx.root, shell: true, timeoutMs: 60 * 60 * 1000 });
      return { ok: r.code === 0, detail: "agent exit " + r.code + "；" + tail(r.out, 3), cmds: [cmdline] };
    }
  }
}; Object.assign(ACTIONS, require("./loop_act_ops.js").ACTIONS);   /* ★ N379：运维类动作（重启本机服务）整块在 `loop_act_ops.js` —— 本文件行数顶死棘轮（316=311+5）零余量，只能挂进来、不能长一行 */

function tail(s, n) {
  const lines = String(s || "").trim().split("\n").filter(Boolean);
  return lines.slice(-(n || 2)).map(x => x.trim().slice(0, 160)).join(" ｜ ") || "（无输出）";
}

/** 动作是否已登记（未登记 ⇒ 调用方必须拒执行，而不是尽力而为） */
function isRegistered(id) { return Object.prototype.hasOwnProperty.call(ACTIONS, id); }

/** 某条计划的外部副作用清单（决定要不要开闸；空数组 = 纯本地） */
function sideEffectsOf(item) {
  const a = ACTIONS[item && item.action];
  if (!a || typeof a.sideEffects !== "function") return [];
  try { return a.sideEffects(item) || []; } catch (e) { return ["unknown"]; }
}

/** 某条计划会不会写门禁基线（`--dry` 的"这轮会不会动基线"的**唯一**判据） */
function writesBaseline(item) {
  const a = ACTIONS[item && item.action];
  return !!(a && (a.risk === "baseline" || a.writesBaseline === true));
}

/** 计划的"风险档"汇总：给 --dry 打印用 */
function planRisk(plan) {
  const out = { data: 0, code: 0, agent: 0, baseline: 0, sideEffects: [], unknown: [] };
  (plan || []).forEach(p => {
    const a = ACTIONS[p.action];
    if (!a) { out.unknown.push(p.action); return; }
    out[a.kind]++;
    if (writesBaseline(p)) out.baseline++;
    sideEffectsOf(p).forEach(s => { if (out.sideEffects.indexOf(s) < 0) out.sideEffects.push(s + (a.gateTxt ? "（需 " + a.gateTxt + "）" : "")); });
  });
  return out;
}

/**
 * 执行一条计划。
 * ⚠ 未登记 / 需写基线而未授权 / 有外部副作用而未开闸 / 超预算 ⇒ **不执行**，
 *   如实记 skipped|deferred（绝不退化成"试试看"）。
 *   ★ A10：拦截**全部在 `a.run` 之前**，不依赖动作自己的首行自觉。
 */
function executeOne(item, ctx) {
  const a = ACTIONS[item.action];
  if (!a) return Object.assign({}, item, { status: "skipped", detail: "未登记的动作 id —— 白名单里没有就绝不执行" });

  if (writesBaseline(item) && !ctx.allowBaselineUpdate) {
    return Object.assign({}, item, {
      status: "deferred", wait: "gate",
      detail: "会写门禁基线（" + (a.risk === "baseline" ? "risk=baseline" : "writesBaseline") +
        "）：默认不自动执行。要记录请人工跑，或加 --allow-baseline-update",
      cmds: manualCommands([item]).map(x => x.cmd)
    });
  }

  const fx = sideEffectsOf(item), gateFlag = fx.length ? (a.gateFlag || "allowPush") : null;
  if (fx.length && !ctx[gateFlag]) {
    return Object.assign({}, item, {
      status: "deferred", wait: "gate",
      detail: "有外部副作用 [" + fx.join("、") + "]（例如 alerts 会真的推送告警 / 重启会短暂中断服务）：默认不自动执行。确需执行加 " + (a.gateTxt || "--allow-push"),
      cmds: manualCommands([item]).map(x => x.cmd)
    });
  }

  if (ctx.budget && ctx.budget.leftMs() <= 60000) {
    return Object.assign({}, item, { status: "skipped", wait: "clock", detail: "本轮预算不足 1 分钟 ⇒ 不启动新动作（**下一轮有全新预算 ⇒ 会自己好**，不用人管）" });   /* ★ N152：`wait:"clock"`（会自己好那类）—— 旧实现没记 `wait`，于是它被算进「要人决定」 */
  }

  let r;   /* ★ N283：`data.*` 动作的子进程必须拿到 `DSH_DATA_DIR=ctx.dir`（旧实现只传 `cwd` ⇒ `--dir=<临时根>` 只重定向观测/台账/证据包，而 `close_chain.js`/`history_backfill.js` 认真数据根 ⇒ 用临时根跑真轮会写进真 `data/`，2026-09-30 实测、见 roadmap §四百七十七）；`path.resolve` 在**父进程**解析；只给 `data` 类：`code` 验的是**仓库**、`agent` 是外部进程，都不替它们决定数据根。详细判据见 `test_loop_cleanup.js` §N283。 */
  try { r = a.run(item, a.kind === "data" && ctx.dir ? Object.assign({}, ctx, { run: (c, ar, op) => ctx.run(c, ar, Object.assign({}, op, { env: Object.assign({}, (op || {}).env || {}, { DSH_DATA_DIR: path.resolve(ctx.dir) }) })) }) : ctx); }
  catch (e) { r = { ok: false, detail: "动作抛错：" + String((e && e.message) || e) }; }
  /* ★ A11：`pending` 是独立状态，**不计入成功**（旧实现返回 ok:true 会把"什么都没做"记成"做成了"）。
   * ★ N105：`wait` 是**等的类别**（`clock`＝等收盘、会自己好；`gate`/`agent`＝要人决定）—— 动作层如实记，下游不猜 prose。 */
  const status = r.pending ? "pending" : (r.ok ? "ok" : (r.deferred ? "deferred" : "error"));
  /* ★ N169：**带身份** —— 同一轮里同一个动作可以合法地出现多次（`args.topic`/`step`/`which` 不同），
   *   而旧日志只印动作名：真跑第 43 轮里两条 `agent.dossier` 的**整行逐字相同**（一条是 `snapshot`、
   *   一条是 `repeat-force:health.error`）⇒ 读日志的人分不清这一行是哪件事。 */
  ctx.log("    · [" + a.kind + "] " + item.action + actTag(item) + " → " + status + "：" + String(r.detail || "").slice(0, 200));
  return Object.assign({}, item, {
    status: status, detail: r.detail, touched: r.touched || [], cmds: r.cmds || [], pending: !!r.pending, wait: r.wait || null
  });
}

/** 顺序执行一份计划（数据动作在前：先让数据可读，再谈改代码） */
function executePlan(plan, ctx) {
  const order = { data: 0, agent: 1, code: 2 };
  const sorted = (plan || []).slice().sort((x, y) => {
    const a = ACTIONS[x.action], b = ACTIONS[y.action];
    return (order[a ? a.kind : "code"] || 0) - (order[b ? b.kind : "code"] || 0);
  });
  const out = [];
  /* ★ N135：状态只放在**本次执行的副本**上（调用方的 ctx 不动 ⇒ `executeOne` 的单测各自独立、可重复调用）。 */
  const c = Object.assign({}, ctx, { agentRuns: 0 });
  for (const it of sorted) out.push(executeOne(it, c));
  return out;
}

/* ★ N113：两档"待人工"清单已拆进 `loop_manual.js`（本文件贴死长度棘轮 311，加行会被判违例）。
 *   注入式接线（**不反向 require**，避免成环拿到半成品 exports）。语义与文本与拆分前逐字一致：
 *   `manualCommands` = 能贴进终端的命令（`--dry` 的命令段、`executeOne.cmds` 用它）；
 *   `manualHints` = 含"解除办法"的放宽档（`--status` 的"一直没跑"那一面用它 —— N53 的断言对着它）。 */
const { manualCommands, manualHints } = require("./loop_manual.js").create({
  is: isRegistered, eff: sideEffectsOf, writesBaseline: writesBaseline, loosen: GATE_LOOSENING_ENV
});

module.exports = {
  ACTIONS, NODE, GATE_LOOSENING_ENV, SECRET_ENV, childEnv, defaultRunner,
  isRegistered, sideEffectsOf, writesBaseline, planRisk, executeOne, executePlan, manualCommands, manualHints, actTag, tail
};
