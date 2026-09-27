/* =============================================================================
 * loop_act.js — Loop Engineering 的**动作白名单**（唯一执行入口）
 *
 * 为什么必须是"白名单"而不是"循环自己拼命令"：
 *   一套能自己改代码、自己提交的循环，最容易出的不是 bug，而是**权限膨胀** ——
 *   今天为修 A 加一条 `git reset --hard`，明天为修 B 加一条 `--force`，没人看得住。
 *   所以这里把"循环会执行的每一类动作"写成一张**可以一眼看完**的表：
 *     · 表里没有的动作 id ⇒ **拒绝执行**（不是"尽力而为"）；
 *     · 每个动作声明 `kind`（data / code / agent）与 `risk`（normal / baseline）；
 *     · `risk:"baseline"` 的动作**默认不执行**（方案 §2 R4）——门禁基线只许人手动；
 *     · 每个动作声明 `touched`（改动哪些文件），代码动作的改动面**必须是可枚举的**，
 *       这样 VERIFY 才知道该 `node --check` 哪些文件、该提交哪些路径。
 *
 * 红线（由 test/test_loop.js 逐条断言）：
 *   · 全模块不含 `push` / `remote` / `--force` / `reset --hard` 这类字面量；
 *   · `data.*` 只调用本仓**已有的**生成器/回填器，不自己写第二条数据路径；
 *   · 动作缺 `run` 实现 ⇒ 判"未登记"，绝不退化成 shell 拼串。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync, execSync } = require("child_process");

const NODE = process.execPath;

/* =============================================================================
 * 默认执行器：**永不抛**（统一成 {code, out, ms}），带超时。
 * 注入点：测试传自己的 run，一行命令都不真跑。
 * ⚠ `opts.shell` 只在"给了外部 agent 命令行"时用（那条命令的形态由用户决定，
 *   循环无法也不该替它拆 argv）；本仓自己的动作一律走 execFileSync + argv 数组。
 * ==========================================================================*/
function defaultRunner(cmd, args, opts) {
  const o = opts || {};
  const t0 = Date.now();
  try {
    const out = o.shell
      ? execSync(cmd, { cwd: o.cwd, encoding: "utf8", timeout: o.timeoutMs || 10 * 60 * 1000,
          maxBuffer: o.maxBuffer || (1 << 26), env: Object.assign({}, process.env, o.env || {}), stdio: ["ignore", "pipe", "pipe"] })
      : execFileSync(cmd, args, {
          cwd: o.cwd, encoding: "utf8", timeout: o.timeoutMs || 10 * 60 * 1000,
          maxBuffer: o.maxBuffer || (1 << 26), env: Object.assign({}, process.env, o.env || {}),
          stdio: ["ignore", "pipe", "pipe"]
        });
    return { code: 0, out: String(out), ms: Date.now() - t0 };
  } catch (e) {
    return {
      code: e.status == null ? 1 : e.status,
      out: String((e && e.stdout) || "") + String((e && e.stderr) || ""),
      error: String((e && e.message) || e), ms: Date.now() - t0
    };
  }
}

/* =============================================================================
 * 动作表
 *   run(a, ctx) ⇒ { ok, detail, touched?:[路径], cmds?:[命令串] }
 *   ctx = { root, dir, run, log, allowBaselineUpdate, agentCmd, round, budget, brief }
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
      const args = ["--max-old-space-size=4096", "src/server/history_backfill.js", "--flow-gap", "--days=" + days, "--conc=2", "--pace=400"];
      const r = ctx.run(NODE, args, { cwd: ctx.root, timeoutMs: 20 * 60 * 1000 });
      return { ok: r.code === 0, detail: "exit " + r.code + "；" + tail(r.out, 3), cmds: ["node " + args.slice(1).join(" ")] };
    }
  },

  "data.chain-step": {
    kind: "data", risk: "normal",
    title: (a) => "重跑收盘链步骤 `" + ((a.args && a.args.step) || "?") + "`",
    /* 复用收盘链的**顺序、守卫、重试与串行锁**（不新增第二条执行路径）。
     * `--only` 仍按 STEPS 表内顺序执行；未到收盘/当天已生成会被如实记为 skipped —— 这是幂等，不是失败。 */
    run: (a, ctx) => {
      const step = (a.args && a.args.step) || "";
      if (!step) return { ok: false, detail: "缺少 args.step" };
      const args = ["--expose-gc", "--max-old-space-size=4096", "src/server/close_chain.js", "--only=" + step];
      const r = ctx.run(NODE, args, { cwd: ctx.root, timeoutMs: (a.args && a.args.timeoutMs) || 30 * 60 * 1000 });
      const skipped = /skipped/.test(r.out);
      return {
        ok: r.code === 0, detail: "exit " + r.code + (skipped ? "（含 skipped：守卫命中属正常幂等）" : "") + "；" + tail(r.out, 4),
        cmds: ["node " + args.slice(1).join(" ")]
      };
    }
  },

  /* ---------------- 代码动作：改动面可枚举，必须过 VERIFY ---------------- */
  "fixer.shell-cache-bump": {
    kind: "code", risk: "normal",
    title: () => "壳缓存指纹对齐：SHELL 内容变了 ⇒ 升 public/sw.js 的 CACHE 版本",
    /* 这条正是 `constraints.js` 要求的动作（它自己会拒绝"内容变了但 CACHE 没升"的 --update）。
     * 所以本动作的顺序必须是：**先升版本，再 --update**，反过来会被门禁挡住。 */
    run: (a, ctx) => {
      const sw = path.join(ctx.root, "public", "sw.js");
      let text = "";
      try { text = fs.readFileSync(sw, "utf8"); }
      catch (e) { return { ok: false, detail: "读不到 public/sw.js：" + e.message }; }
      const m = text.match(/const CACHE = "([^"]*?)(\d+)";/);
      if (!m) return { ok: false, detail: "public/sw.js 里找不到 `const CACHE = \"…<数字>\";`，拒绝瞎改" };
      const from = parseInt(m[2], 10), to = from + 1;
      const next = text.replace(m[0], 'const CACHE = "' + m[1] + to + '";');
      fs.writeFileSync(sw, next, "utf8");
      const r = ctx.run(NODE, ["scripts/constraints.js", "--update", "--reason=loop: SHELL 内容变化 ⇒ CACHE " + from + " → " + to],
        { cwd: ctx.root, timeoutMs: 120000 });
      return {
        ok: r.code === 0, touched: ["public/sw.js", "scripts/constraints_baseline.json"],
        detail: "CACHE " + from + " → " + to + "；constraints --update exit " + r.code + "；" + tail(r.out, 2),
        cmds: ["node scripts/constraints.js --update --reason=\"loop: CACHE " + from + " → " + to + "\""]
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
    kind: "code", risk: "baseline",            /* ★ 默认不执行（方案 §2 R4） */
    title: (a) => "记录门禁基线的既成事实（" + ((a.args && a.args.which) || "constraints") + "）—— 需 --allow-baseline-update",
    run: (a, ctx) => {
      if (!ctx.allowBaselineUpdate) return { ok: false, deferred: true, detail: "risk=baseline：默认不自动执行（怕把门禁改松）。确需记录请人工跑，或加 --allow-baseline-update" };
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
      if (!ctx.agentCmd) return { ok: true, pending: true, detail: "未配置 --agent-cmd ⇒ 只产出证据包 " + brief + "，代码零改动" };
      const cmdline = ctx.agentCmd.indexOf("{brief}") >= 0 ? ctx.agentCmd.split("{brief}").join(brief) : ctx.agentCmd + " " + brief;
      const r = ctx.run(cmdline, [], { cwd: ctx.root, shell: true, timeoutMs: 60 * 60 * 1000 });
      return { ok: r.code === 0, detail: "agent exit " + r.code + "；" + tail(r.out, 3), cmds: [cmdline] };
    }
  }
};

function tail(s, n) {
  const lines = String(s || "").trim().split("\n").filter(Boolean);
  return lines.slice(-(n || 2)).map(x => x.trim().slice(0, 160)).join(" ｜ ") || "（无输出）";
}

/** 动作是否已登记（未登记 ⇒ 调用方必须拒执行，而不是尽力而为） */
function isRegistered(id) { return Object.prototype.hasOwnProperty.call(ACTIONS, id); }

/** 计划的"风险档"汇总：给 --dry 打印用，也是"这轮会不会动基线"的唯一判据 */
function planRisk(plan) {
  const out = { data: 0, code: 0, agent: 0, baseline: 0, unknown: [] };
  (plan || []).forEach(p => {
    const a = ACTIONS[p.action];
    if (!a) { out.unknown.push(p.action); return; }
    out[a.kind]++;
    if (a.risk === "baseline") out.baseline++;
  });
  return out;
}

/**
 * 执行一条计划。
 * ⚠ 未登记 / risk=baseline 未授权 / 超过预算 ⇒ **不执行**，如实记 skipped（绝不退化成"试试看"）。
 */
function executeOne(item, ctx) {
  const a = ACTIONS[item.action];
  if (!a) return Object.assign({}, item, { status: "skipped", detail: "未登记的动作 id —— 白名单里没有就绝不执行" });
  if (a.risk === "baseline" && !ctx.allowBaselineUpdate) {
    const manual = a.run(item, Object.assign({}, ctx, { allowBaselineUpdate: false }));
    return Object.assign({}, item, { status: "deferred", detail: manual.detail, cmds: manual.cmds || [] });
  }
  if (ctx.budget && ctx.budget.leftMs() <= 60000) {
    return Object.assign({}, item, { status: "skipped", detail: "本轮预算不足 1 分钟 ⇒ 不启动新动作" });
  }
  let r;
  try { r = a.run(item, ctx); }
  catch (e) { r = { ok: false, detail: "动作抛错：" + String((e && e.message) || e) }; }
  const status = r.ok ? "ok" : (r.deferred ? "deferred" : "error");
  ctx.log("    · [" + a.kind + "] " + item.action + " → " + status + "：" + String(r.detail || "").slice(0, 200));
  return Object.assign({}, item, { status: status, detail: r.detail, touched: r.touched || [], cmds: r.cmds || [], pending: !!r.pending });
}

/** 顺序执行一份计划（数据动作在前：先让数据可读，再谈改代码） */
function executePlan(plan, ctx) {
  const order = { data: 0, agent: 1, code: 2 };
  const sorted = (plan || []).slice().sort((x, y) => {
    const a = ACTIONS[x.action], b = ACTIONS[y.action];
    return (order[a ? a.kind : "code"] || 0) - (order[b ? b.kind : "code"] || 0);
  });
  const out = [];
  for (const it of sorted) out.push(executeOne(it, ctx));
  return out;
}

/** 待人工的命令清单（`--dry` 与"默认不动基线"时都靠它把话说明白） */
function manualCommands(plan) {
  const out = [];
  (plan || []).forEach(p => {
    const a = ACTIONS[p.action];
    if (!a) { out.push({ action: p.action, cmd: "（未登记，无命令）", why: "白名单里没有" }); return; }
    if (a.risk === "baseline") out.push({ action: p.action, cmd: "（risk=baseline）见方案 §5.2", why: p.why });
  });
  return out;
}

module.exports = { ACTIONS, NODE, defaultRunner, isRegistered, planRisk, executeOne, executePlan, manualCommands, tail };
