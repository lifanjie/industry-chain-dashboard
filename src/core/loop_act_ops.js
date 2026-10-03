/* =============================================================================
 * loop_act_ops.js — **运维类动作**：把「跑着的服务是旧代码」这件事**真的修掉**（重启本机服务）。
 *
 * 为什么单列（2026-10-03，★ N379）：`loop_act.js` 的行数**恰好顶死**长度棘轮
 *   （基线 311 + 容差 5 = **316** = 实测 316 ⇒ **零余量**）。按本仓纪律（热点文件只许拆分、不许加长）
 *   把这一节搬出来；`loop_act` 只在 `ACTIONS` 表末尾 `Object.assign` 一次，**不新增行**。
 *
 * 用户 2026-10-03 拍板：加一个与 `--allow-push` **同级、同样默认关**的开关 `--allow-restart`。
 * 为什么必须有闸（三条实测理由，不是"保险起见"）：
 *   ① 重启**有外部副作用**：`/api/*` 与页面会短暂中断（`server.stale` 这条规则原文就写着"重启有外部副作用 ⇒ 只给人工命令"）；
 *   ② 最坏情形是**旧进程被杀了、新的没起来** —— 看板静默下线，而环路只验代码、验不了端口；
 *   ③ 别的"开闸"动作（`alerts` 推送）就是这么处理的，这里沿用**同一套**拦截点（`executeOne` 里、`a.run` 之前）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const cp = require("child_process");
/* ★ N379：**「怎么重启」的唯一实现在 `loop_diag_conds.restartPlan()`** —— 它也给人看的那份文案（`prose`），
 *  这里只要它的 `argv`/`exists`。执行器**不另抄一份命令字面量**（那样两处会漂移，而且本文件在 `src/`，
 *  会撞上 `test_loop_manual_cli.js` §N378「全仓只许一处」的静态守卫）。 */
const { restartPlan } = require("./loop_diag_conds.js");

/* 等新进程写启动记录的上限/间隔。为什么是这个量级：服务启动要装载 17MB 日线 + 恢复快照，
 * 实测本机冷启动到 `server.listen` 回调约 3–8 秒；90 秒是"慢机器 + 杀毒扫描"的余地，不是平均耗时。 */
const WAIT_MS = 90000, POLL_MS = 2000;

/** 平台方案 = `restartPlan`（唯一实现）。留着这个名字只为**注入点读起来清楚**：测试注入 `platform` 就能走两条分支。 */
function platformPlan(platform, root, fsx) { return restartPlan(platform, root, fsx); }

/** 读服务自报的启动记录（`server.js` 在 `server.listen` 的**回调里**写 ⇒ 它出现即代表**端口已绑上**）。 */
function readState(dir, fsx) {
  try { const j = JSON.parse(fsx.readFileSync(path.join(String(dir || ""), "server_started.json"), "utf8")); return (j && j.pid) ? j : null; } catch (e) { return null; }
}

/** 同步小睡（`Atomics.wait` 在 Node 主线程上是允许的；动作层是**同步**契约 ⇒ 不能 await）。
 *  退路是忙等：`Atomics` 用不了时也不能死循环，所以带一个时间上限。 */
function sleepSync(ms) {
  const n = Math.max(0, Number(ms) || 0);
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, n); return; } catch (e) { /* 退化为忙等 */ }
  const t = Date.now() + n; while (Date.now() < t) { /* 忙等 */ }
}

/**
 * 重启本机看板服务，并**用证据确认它真的起来了**。
 * 判据（与"命令退出码 0"是两回事）：`<数据根>/server_started.json` 里出现一个**新的 pid** ——
 * 那份记录写在 `server.listen` 回调里 ⇒ 新记录 = 端口绑上了 = 服务在答话。拿不到就**如实报失败**。
 * @param {object} ctx 宿主 ctx（`root`/`dir`/`run`/`fs`/`platform`/`spawn`/`now`/`waitMs`/`pollMs` 均可注入）
 */
function restartService(ctx) {
  const d = ctx || {};
  const fsx = d.fs || fs, dir = d.dir || "", root = d.root || process.cwd();
  const plan = platformPlan(d.platform, root, fsx);
  const logHint = plan.win ? path.join(dir || "data", "logs") : "journalctl -u dashboard";
  /* ⚠ 命令文本**从 `plan.argv` 拼**、不在这里另写字面量（`systemctl` 那三个字只许出现在 `loop_diag_conds.restartPlan`）。 */
  const argvText = [plan.argv[0]].concat(plan.argv[1]).join(" ");
  const manual = argvText;
  if (!plan.exists) return { ok: false, detail: "找不到启动器 " + (plan.cmd || "?") + " ⇒ **拒绝杀进程**（杀了没人会把它拉起来）", cmds: [manual] };

  const before = readState(dir, fsx);
  if (!before) return { ok: false, detail: "读不到 " + path.join(dir || "data", "server_started.json") + "（不知道现在跑的是谁）⇒ 不重启；先人工确认服务状态", cmds: [manual] };

  const steps = [];
  let killed = null;
  if (plan.win) {
    const k = d.run("taskkill.exe", ["/PID", String(before.pid), "/F"], { cwd: root, timeoutMs: 30000 });
    killed = k.code;
    steps.push("taskkill /PID " + before.pid + " /F ⇒ exit " + k.code);
  } else {
    const k = d.run(plan.argv[0], plan.argv[1], { cwd: root, timeoutMs: 120000 });
    steps.push(argvText + " ⇒ exit " + k.code);
    if (k.code !== 0) return { ok: false, detail: "重启命令失败（" + argvText + " ⇒ exit " + k.code + "）：服务可能仍是旧的或已停 ⇒ 人工看 " + logHint, cmds: [manual] };
  }

  if (plan.win) {
    /* ⚠ 包装脚本是**长驻**进程：用 `ctx.run`（同步阻塞）会永远不返回 ⇒ 分离起、不接管道、`unref`。 */
    try {
      const sp = (d.spawn || cp.spawn)(plan.argv[0], plan.argv[1], { cwd: root, detached: true, stdio: "ignore", windowsHide: true });
      if (sp && typeof sp.unref === "function") sp.unref();
      steps.push("已分离启动 " + plan.cmd);
    } catch (e) {
      return { ok: false, detail: "起服务失败：" + String((e && e.message) || e) + " ⇒ **服务现在是停的**，立刻人工起：`" + manual + "`", cmds: [manual] };
    }
  }

  /* 等服务自报新 pid（记录写在 listen 回调里 ⇒ 新记录 = 端口绑上了）。 */
  const now = d.now || Date.now, budget = d.waitMs == null ? WAIT_MS : d.waitMs, poll = d.pollMs == null ? POLL_MS : d.pollMs;
  const deadline = now() + Math.max(0, budget);
  let after = null, waited = 0;
  while (now() < deadline) {
    sleepSync(poll); waited += poll;
    const cur = readState(dir, fsx);
    if (cur && String(cur.pid) !== String(before.pid)) { after = cur; break; }
  }
  if (!after) {
    return { ok: false, detail: "已杀旧进程（" + (killed === 0 ? "成功" : "exit " + killed) + "）但 " + Math.round(waited / 1000) +
      " 秒内**没有看到新的启动记录** ⇒ **服务很可能没起来**（新进程只有在 `server.listen` 成功后才写那份记录）：" +
      "先看日志 " + logHint + "；立刻人工起：`" + manual + "`", cmds: [manual] };
  }
  return { ok: true, touched: [], cmds: [manual],
    detail: "服务已换新进程：pid " + before.pid + " → " + after.pid + "（新进程自报启动于 " + (after.at || "?") + "，端口 " + (after.port || "?") +
      "）⇒ 这一轮之后 `/api/*` 与页面走的是新代码；步骤：" + steps.join("；") };
}

/* ---------------- 动作表（挂进 `loop_act.ACTIONS`；`gateFlag` 是**它自己的闸**，不是 `--allow-push`） ---------------- */
const ACTIONS = {
  "ops.restart-service": {
    kind: "data", risk: "normal",
    gateFlag: "allowRestart", gateTxt: "--allow-restart",
    title: () => "重启本机看板服务（按平台取 `restartPlan` 的 argv；Windows 走包装脚本。带「新进程真起来了吗」的复查）",
    /* ⚠ 副作用名字用 `restart`（不是 `push`）—— `loop_act.executeOne` 按 `gateFlag` 找闸，
     *   所以它**不会**被 `--allow-push` 误开，反向也一样。 */
    sideEffects: () => ["restart"],
    run: (a, ctx) => restartService(ctx)
  }
};

module.exports = { ACTIONS, restartService, platformPlan, readState, sleepSync, WAIT_MS, POLL_MS };
