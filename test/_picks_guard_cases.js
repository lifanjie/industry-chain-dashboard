/* =============================================================================
 * test/_picks_guard_cases.js — `deploy/picks_guard.js` 的时区无关性/边界 + `run_*.cmd` 日戳
 *
 * 为什么是 helper：`test/test_loop_manual_cli.js` 已贴 lint ② 的长度棘轮（基线 797、容差 5 行），
 * 十几条断言直接写回去会让"给测试加断言"变成"必须重设基线"。按仓库既有做法抽出来
 * （同 `test/_deploy_data_cases.js`），主套件只加一行 require；helper 不在长度基线里。
 *
 * 来历（2026-11-10 实测）：`picks_guard` 旧实现用 `d.getHours()`（进程本地时间）。同一瞬间
 * `2026-11-10T07:20:00Z`（北京 15:20）：TZ=UTC ⇒ minutes 440 ⇒ SKIP；TZ=Asia/Shanghai ⇒ 920 ⇒ RUN。
 * 台账记录过任务环境出现 TZ=UTC ⇒ 15:20 的 `dsh-picks` 会每天静默不跑。
 * ==========================================================================*/
"use strict";

module.exports = function picksGuardCases(ctx) {
  const chk = ctx.chk, P = ctx.P, spawnSync = ctx.spawnSync, fs = ctx.fs, ROOT = ctx.ROOT;
  const PG = require(P("deploy", "picks_guard.js"));
  const pgRun = (tz) => {
    const r = spawnSync(process.execPath, ["-e",
      "const g=require('./deploy/picks_guard.js');process.stdout.write(JSON.stringify(g.decide(new Date('2026-11-10T07:20:00Z'),()=>true)))"],
      { cwd: ROOT, env: Object.assign({}, process.env, { TZ: tz }), encoding: "utf8" });
    try { return JSON.parse(String(r.stdout || "")); } catch (e) { return { ok: null, minutes: null, parseError: String(r.stderr || e.message).slice(0, 200) }; }
  };
  const pgU = pgRun("UTC"), pgC = pgRun("Asia/Shanghai");
  chk("★ 2026-11-10：picks_guard 的 15:20 判定与进程 TZ 无关 —— 同一瞬间 TZ=UTC 与 TZ=Asia/Shanghai 都必须 RUN 且 minutes=920（旧实现 UTC 下 440 ⇒ SKIP）",
    pgU.ok === true && pgC.ok === true && pgU.minutes === 920 && pgC.minutes === 920,
    "UTC=" + JSON.stringify(pgU) + " ｜ CST=" + JSON.stringify(pgC));
  chk("★ picks_guard 边界：北京 14:59=SKIP / 15:05=RUN / 23:31=SKIP；日历判不了（null/false）一律 SKIP —— 判不了不许当交易日",
    PG.decide(new Date("2026-11-10T06:59:00Z"), () => true).ok === false &&
    PG.decide(new Date("2026-11-10T07:05:00Z"), () => true).ok === true &&
    PG.decide(new Date("2026-11-10T15:31:00Z"), () => true).ok === false &&
    PG.decide(new Date("2026-11-10T07:20:00Z"), () => null).ok === false &&
    PG.decide(new Date("2026-11-10T07:20:00Z"), () => false).ok === false);
  chk("★ 2026-11-10：四个 run_*.cmd 的日志日戳都必须用 epoch+8h（不再依赖进程 TZ）—— run_push 是最后一个还在 spawn PowerShell 的",
    ["run_dashboard.cmd", "run_loop.cmd", "run_picks.cmd", "run_push.cmd"].every(f =>
      /Date\.now\(\)\+8\*3600000/.test(fs.readFileSync(P("deploy", f), "utf8"))));
  /* ★ 2026-11-10（15:20 实测）：`if (...)` 块里的**未转义右括号**会让 cmd 在**解析期**就中止（255），
   *   连条件都不判。`dsh-picks` 那一跑打印了守卫 RUN 行后直接死掉 ⇒ 重链一步都没跑。
   *   判据：if-block 内的 echo 行不许含 `(` `)`。 */
  function parenInBlockIssues(text) {
    const lines = String(text).split(/\r?\n/);
    let depth = 0; const bad = [];
    lines.forEach((l, i) => {
      const t = l.trim();
      if (/^if\b.*\(\s*$/.test(t)) { depth++; return; }
      if (/^\)\s*$/.test(t) && depth > 0) { depth--; return; }
      if (depth > 0 && /^echo\b/i.test(t) && /[()]/.test(t)) bad.push(i + 1);
    });
    return bad;
  }
  const cmdNames = ["run_dashboard.cmd", "run_loop.cmd", "run_picks.cmd", "run_push.cmd"];
  const cmdBad = cmdNames.filter(f => parenInBlockIssues(fs.readFileSync(P("deploy", f), "utf8")).length);
  chk("★ 2026-11-10：四个 run_*.cmd 的 if-block 内 echo 不许含未转义括号（实测让 dsh-picks 在守卫后 255 中止、链一步没跑）",
    cmdBad.length === 0, "违例：" + cmdBad.join("、"));
  chk("★ 负向（守卫不许空转）：把 15:20 那一版 `echo ... (see the line above) ...` 喂进同一判据必须报 1 行",
    parenInBlockIssues("@echo off\r\nif errorlevel 1 (\r\n  echo SKIP (see the line above); nothing was run\r\n  exit /b 0\r\n)\r\n").length === 1);
};
