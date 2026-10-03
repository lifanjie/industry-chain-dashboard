#!/usr/bin/env node
/* =============================================================================
 * test_loop_safety.js — Loop Engineering 的**跨层安全不变量**（离线注入、< 1s）
 *
 * 姊妹套件 `test_loop.js` 管四层单元（观测 / 诊断 / 计划 / 动作白名单）。
 * 两套共用 `_loop_fixtures.js` 的夹具与脚手架 —— **不是各抄一份**。
 * 为什么单列一套：这里每一条都对应一次**真事故或真审计发现**，而它们错的方式是"看起来每轮都成功"——
 *   §9  git 事务：八进制路径还原 / 重命名方向 / 回滚复验 / 提交失败如实报脏
 *   §10 验证阶梯：判据是"问题消失"不是退出码 0；硬判据与软失败分档
 *   §11 整轮编排：用一个"虚拟仓库"注入（已提交内容与工作区内容分开记，git status 按两者之差算）
 *   §12 CLI：参数**与取值**白名单 + 退出码契约（1 / 2 / 4 端到端）
 * ==========================================================================*/
"use strict";
const fsReal = require("fs");
const path = require("path");
const osReal = require("os");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const { memFs, memRun, snap, STEPS, PROD, dayObs, CTX_OK, DIR, HF, NOW, DAY } = F;
const VF = require(P("src", "core", "loop_verify.js"));
const GT = require(P("src", "core", "loop_git.js"));
const CO = require(P("src", "core", "loop_core.js"));
const AC = require(P("src", "core", "loop_act.js"));
const H = F.makeHarness("Loop Engineering · 跨层安全不变量");
const chk = H.chk, sec = H.sec;

(async () => {
  H.begin();

  /* =========================================================================
   * 9. git 事务（★ A4：中文路径 / 回滚复验）
   * ======================================================================= */
  sec("9. git 事务 · ★ A4 八进制转义还原 + 回滚复验（旧实现必然 fatal 且不回滚）");
  const pp = GT.parsePorcelain(' M "\\346\\226\\271\\346\\241\\210.md"\n?? "src/a b.js"\nR  old.js -> new.js\n');
  chk("★ A4：porcelain 的八进制字节序列被还原成真中文路径", pp[0].path === "方案.md", pp[0].path);
  chk("★ A4：只含空格、被引号包起来的路径也正确去引号", pp[1].path === "src/a b.js" && pp[1].untracked === true);
  chk("A4：重命名取新名", pp[2].path === "new.js" && pp.length === 3);
  chk("unquotePath 对普通路径是恒等（不动 ASCII）", GT.unquotePath("src/a.js") === "src/a.js" && GT.unquotePath("docs/仓库清单.md") === "docs/仓库清单.md");
  /* ★ N3（复核者抓到）：上一版用 `indexOf(" -> ")` 取重命名的新名，而**箭头可能落在引号内**
   *   （git 对含空格的路径一定加引号）⇒ `?? "a -> b.md"` 会被切成 `b.md"`。现在切分是引号感知的。 */
  const n3 = GT.parsePorcelain('?? "a -> b.md"\nR  "a -> b.md" -> "c -> d.md"\n M "b -> c d.md"\n');
  chk("★ N3：引号内的 ` -> ` 不再被误切（4 个样本族）",
    n3[0].path === "a -> b.md" && n3[1].path === "c -> d.md" && n3[2].path === "b -> c d.md",
    n3.map(x => x.path).join(" / "));
  chk("★ N3：重命名标记也认出来了", n3[1].renamed === true && n3[0].renamed === false);
  chk("splitRename 只认引号外的分隔符", GT.splitRename('"x -> y" -> "z"')[0] === '"x -> y"' && GT.splitRename('"x -> y" -> "z"')[1] === '"z"');
  /* ★ N3 的根治：status() 走 `--porcelain -z`（NUL 分隔、git **从不引用**路径） */
  const pz = GT.parsePorcelainZ("M  src/方案.md\0?? a b.md\0R  new.md\0old.md\0");
  chk("★ N3 根治：`-z` 解析（NUL 分隔、不引用、重命名取新名并跳过源段）",
    pz.length === 3 && pz[0].path === "src/方案.md" && pz[1].path === "a b.md" && pz[2].path === "new.md" && pz[2].renamed === true,
    pz.map(x => x.path).join(" / "));
  chk("★ N3 根治：`-z` 下**不做 trim**（带首尾空格的名字是字面量）", GT.parsePorcelainZ("??  lead.md \0")[0].path === " lead.md ");
  /* ★ N126：纯解析已整块搬进 `loop_git_parse.js`（主文件 `loop_git.js` 贴死棘轮 232+5 = 237、**0 行余量**）。
   *   机械提取的判据 = **同一引用**（`test_loop_safety` §9 与 `scripts/loop_a4_selfcheck.js` 一直直接调 `GT.*`）。 */
  chk("★ N126：四个解析函数在主模块上是**同一个函数引用**（搬走 ≠ 换实现；调用点与 `GT.*` 对外面一字不改）",
    (() => { const LP = require(P("src", "core", "loop_git_parse.js"));
      return ["unquotePath", "splitRename", "parsePorcelain", "parsePorcelainZ"].every(k => typeof GT[k] === "function" && GT[k] === LP[k]); })(),
    "（`loop_git.js` 135 行 / `loop_git_parse.js` 126 行）");
  chk("★ N3 根治：status() 带 -z", (() => {
    const run = memRun([]);
    GT.status(".", run);
    return run.calls[0].args.join(" ") === "-c core.quotepath=false status --porcelain -z";
  })());
  chk("★ N3：提交失败时如实报「工作区仍是脏的」并给人工指引（旧实现只记 failed）", (() => {
    const run = memRun([{ has: "git commit", res: { code: 1, out: "nothing to commit" } }]);
    const c = GT.commit(".", run, { round: 1, paths: ["a.js"] });
    return c.ok === false && c.dirty === true && /工作区仍是脏的/.test(c.detail) && /checkout -- \./.test(c.detail);
  })());
  chk("★ A4：git 调用带 `-c core.quotepath=false`（第一层修法）", GT.CFG.join(" ") === "-c core.quotepath=false" && (() => {
    const run = memRun([]);
    GT.status(".", run);
    return run.calls[0].args.slice(0, 3).join(" ") === "-c core.quotepath=false status";
  })());
  chk("★ 红线：任何 git 调用都不含 push/remote/--force/reset --hard（行为断言）", (() => {
    const run = memRun([]);
    GT.status(".", run); GT.commit(".", run, { round: 1 }); GT.revert(".", run, { untracked: true });
    const gitCalls = run.calls.filter(c => c.cmd === "git");
    return gitCalls.length >= 6 && !gitCalls.some(c => /\bpush\b|\bremote\b|--force|reset\s+--hard/.test(c.args.join(" ")));
  })());
  chk("★ 清理未跟踪文件必须带 -e data/dist/backups 且**绝不用 -x**", (() => {
    const run = memRun([]);
    GT.revert(".", run, { untracked: true });
    const cl = run.calls.filter(c => c.args[0] === "clean")[0];
    const s = cl.args.join(" ");
    return s.indexOf("-x") < 0 && /-e data/.test(s) && /-e dist/.test(s) && /-e backups/.test(s) && s.indexOf("-fd") >= 0;
  })());
  chk("★ 回滚默认只还原已跟踪文件（reset + checkout -- .）", (() => {
    const run = memRun([]);
    GT.revert(".", run, {});
    const g = run.calls.filter(c => c.cmd === "git" && c.args[0] !== "-c");
    return g.length === 2 && g[0].args.join(" ") === "reset" && g[1].args.join(" ") === "checkout -- .";
  })());
  chk("★ R3(b)：回滚后**复验**工作区已回到起点（旧实现只看退出码）", (() => {
    /* revert 自己不先读状态：它 reset → checkout → **再**读一次状态并据此判 restored。
     * 所以这里的假 run 让 status 一律回"干净"，检查的就是那条复验路径真的被执行了。 */
    let statusCalls = 0;
    const run = (cmd, args) => {
      const sub = args && args[0] === "-c" ? args[2] : (args || [])[0];
      if (cmd === "git" && sub === "status") { statusCalls++; return { code: 0, out: "" }; }
      return { code: 0, out: "" };
    };
    const rv = GT.revert(".", run, {});
    return rv.ok === true && rv.restored === true && statusCalls === 1;
  })());
  chk("★ R3(b) 负向：checkout 没真还原时 restored:false 且如实报剩余文件", (() => {
    const run = (cmd, args) => {
      const sub = args && args[0] === "-c" ? args[2] : (args || [])[0];
      if (cmd === "git" && sub === "status") return { code: 0, out: " M a.js\0" };   /* `-z` 格式 */
      return { code: 0, out: "" };
    };
    const rv = GT.revert(".", run, {});
    return rv.ok === false && rv.restored === false && rv.remaining.join() === "a.js";
  })());
  chk("提交信息带轮次前缀与回滚命令；只 add 明确给出的路径", (() => {
    const run = memRun([]);
    GT.commit(".", run, { round: 7, message: "修 X", why: ["a=1"], head: "deadbeefcafe", paths: ["src/a.js"] });
    const msg = run.calls.filter(c => c.args[0] === "commit")[0].args[2];
    const add = run.calls.filter(c => c.args[0] === "add")[0].args.join(" ");
    return /^loop\(round-7\): /.test(msg) && /git revert deadbeef/.test(msg) && add === "add -A -- src/a.js";
  })());
  chk("git status 非 0 退出 ⇒ ok:false（不把「读不到」当成「干净」）", (() => {
    const run = memRun([{ has: "status --porcelain", res: { code: 128, out: "fatal: detected dubious ownership" } }]);
    const st = GT.status(".", run);
    return st.ok === false && st.dirty === null && /dubious/.test(st.error);
  })());

  /* =========================================================================
   * 10. 验证阶梯（★ A3 / A9 / A15）
   * ======================================================================= */
  sec("10. 验证阶梯 · 不许用退出码冒充「修好了」（A3/A9/A15 三条负向）");
  chk("★ 负向：data 动作退出 0 但 issue 仍在 ⇒ 验证**不通过**", VF.verifyData({
    executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
    diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker" }] },
    diagAfter: { issues: [{ id: "flow.missing-recent", level: "blocker" }] },
    obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } }, obsAfter: { flow: { gaps: [{ missing: 5 }], errors: [] } }
  }).ok === false);
  chk("issue 消失 + 缺口行数下降 ⇒ 通过", VF.verifyData({
    executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
    diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker" }] }, diagAfter: { issues: [] },
    obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } }, obsAfter: { flow: { gaps: [], errors: [] } }
  }).ok === true);
  chk("等级下降也算改善（blocker → warn）", VF.verifyData({
    executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "chain.product-stale" }],
    diagBefore: { issues: [{ id: "chain.product-stale", level: "blocker" }] },
    diagAfter: { issues: [{ id: "chain.product-stale", level: "warn" }] }, obsBefore: {}, obsAfter: {}
  }).ok === true);
  chk("★ A15：动作自报 skipped（产物没动）**不算通过**", (() => {
    const base = {
      executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "chain.product-stale", detail: "exit 0（含 skipped：守卫命中属正常幂等）" }],
      diagBefore: { issues: [{ id: "chain.product-stale", level: "warn" }] }, diagAfter: { issues: [{ id: "chain.product-stale", level: "warn" }] },
      obsBefore: { products: { items: [{ key: "sectors", newest: 1000 }] } }, obsAfter: { products: { items: [{ key: "sectors", newest: 1000 }] } }
    };
    const v = VF.verifyData(base);
    return v.ok === false && v.checks.some(c => /skipped/.test(c.detail));
  })());
  /* ★ N125：旧实现按**动作**逐条 push ⇒ 6 个步骤都在修同一条 issue 时印 6 行**逐字相同**的判据
   *   （实测第 31 轮：14 条里 6 条是 `issue 消失：chain.step-lag`）。现在按 `from` 归组、动作点名。 */
  chk("★ N125：同一条 issue 的多个动作**只出一行**（并把动作点名：有 `step` 报 step），不同 issue 各自成行", (() => {
    const mk = (step, from) => ({ action: "data.chain-step", args: { step: step }, status: "ok", from: from });
    const v = VF.verifyData({ executed: [mk("index", "chain.step-lag"), mk("events", "chain.step-lag"), mk("cyq", "chain.step-lag"),
      { action: "data.flow-gap", args: {}, status: "ok", from: "flow.missing-old" }],
      diagBefore: { issues: [{ id: "chain.step-lag", level: "warn", title: "T1" }, { id: "flow.missing-old", level: "warn", title: "T2" }] },
      diagAfter: { issues: [{ id: "chain.step-lag", level: "warn", title: "T1" }, { id: "flow.missing-old", level: "warn", title: "T2" }] },
      obsBefore: { flow: { gaps: [], errors: [] } }, obsAfter: { flow: { gaps: [], errors: [] } } });
    const rows = v.checks.filter(c => /^issue 消失：/.test(c.name));
    return rows.length === 2 && rows[0].name === "issue 消失：chain.step-lag（3 个动作：index、events、cyq）" &&
      rows[1].name === "issue 消失：flow.missing-old" && v.ok === false;
  })(), "（4 个动作 / 2 条 issue ⇒ 2 行；旧实现 4 行，其中 3 行逐字相同）");
  /* ★ N130：**「无法复验」那一族同样要归组** —— 健康面一次常给好几条动作（`health.error` ⇒ sectors/bars/index…），
   *   逐动作 push 会印出 N 行逐字相同的「无法复验：health.error」（N125 只归组了主路径）。 */
  chk("★ N130：健康面派生的多个动作（`freshRequired`）而本轮**没重取**健康面 ⇒ 「无法复验」**只出一行**并点名动作；不同 issue 各自成行",
    (() => { const mk = (step, from) => ({ action: "data.chain-step", args: { step: step }, status: "ok", from: from, freshRequired: true });
      const v = VF.verifyData({ executed: [mk("sectors", "health.error"), mk("bars", "health.error"), mk("index", "health.error"),
        { action: "data.flow-gap", args: {}, status: "ok", from: "flow.missing-old" }],
        diagBefore: { issues: [] }, diagAfter: { issues: [] }, obsBefore: { flow: { gaps: [], errors: [] } }, obsAfter: { flow: { gaps: [], errors: [] } } });
      const rows = v.checks.filter(c => /^无法复验：/.test(c.name));
      return rows.length === 1 && rows[0].name === "无法复验：health.error（3 个动作：sectors、bars、index）" && rows[0].ok === false &&
        v.checks.some(c => c.name === "issue 消失：flow.missing-old");
    })(), "（3 个同一 issue 的动作 ⇒ 1 行；旧实现 3 行逐字相同。⚠ 不动 `ok`：这一族**不算通过**照旧）");
  chk("★ A9：after 冒出**新的 blocker** ⇒ 不通过（旧实现完全不看新增问题）", (() => {
    const v = VF.verifyData({
      executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
      diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker" }] },
      diagAfter: { issues: [{ id: "flow.unreadable", level: "blocker" }] },
      obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } }, obsAfter: { flow: { gaps: [], errors: [] } }
    });
    return v.ok === false && v.checks.some(c => /没有新出现的 blocker/.test(c.name) && !c.ok);
  })());
  chk("★ A9：存档**可读天数减少**（写坏了）⇒ 不通过，哪怕缺口数字变好看", (() => {
    const v = VF.verifyData({
      executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
      diagBefore: { issues: [] }, diagAfter: { issues: [] },
      obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } },
      obsAfter: { flow: { gaps: [], errors: [{ date: "20260924", error: "Unexpected end of JSON" }] } }
    });
    return v.ok === false && v.checks.some(c => /存档可读天数不减少/.test(c.name) && !c.ok);
  })());
  chk("★ A3：判据只在健康面里的动作，没重取健康面 ⇒ 记「无法复验」，不算通过", (() => {
    const v = VF.verifyData({
      executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "health.warn", freshRequired: true }],
      diagBefore: { issues: [{ id: "health.warn", level: "warn" }] }, diagAfter: { issues: [{ id: "health.warn", level: "warn" }] },
      obsBefore: {}, obsAfter: {}, healthRefreshed: false
    });
    return v.ok === false && v.checks.some(c => /无法复验/.test(c.name));
  })());
  chk("★ A3：重取过健康面且 issue 消失 ⇒ 正常通过", VF.verifyData({
    executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "health.warn", freshRequired: true }],
    diagBefore: { issues: [{ id: "health.warn", level: "warn" }] }, diagAfter: { issues: [] },
    obsBefore: {}, obsAfter: {}, healthRefreshed: true
  }).ok === true);
  chk("★ 验证阶梯分档：need=code 且门禁绿 ⇒ codeOk=true", (() => {
    const v = VF.ladder({ need: "code", root: ".", touched: [], run: memRun([{ has: "npm run check", res: { code: 0, out: "✓" } }]) });
    return v.codeOk === true && v.dataOk === true;
  })());
  chk("★ 验证阶梯分档：门禁红 ⇒ codeOk=false（编排层据此才回滚）", (() => {
    const v = VF.ladder({ need: "code", root: ".", touched: [], run: memRun([{ has: "npm run check", res: { code: 1, out: "✗" } }]) });
    return v.codeOk === false && v.ok === false;
  })());
  chk("★ 验证阶梯分档：数据侧不过但代码侧过 ⇒ dataOk=false 而 codeOk=true（两件事分开）", (() => {
    const v = VF.ladder({
      need: "code", root: ".", touched: [], run: memRun([{ has: "npm run check", res: { code: 0, out: "✓" } }]),
      executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "health.warn", freshRequired: true }],
      diagBefore: { issues: [{ id: "health.warn", level: "warn" }] }, diagAfter: { issues: [{ id: "health.warn", level: "warn" }] },
      obsBefore: {}, obsAfter: {}, healthRefreshed: false
    });
    return v.dataOk === false && v.codeOk === true && v.ok === false;
  })());
  chk("无 data 动作 ⇒ 复验标 applicable:false（不是假通过）", VF.verifyData({ executed: [] }).applicable === false);
  /* ★ N2（复核者抓到）：硬判据与软失败必须分开 —— 硬失败要进退出码，软失败不进（免得噪音）。 */
  chk("★ N2：硬判据失败 ⇒ dataHardOk=false（会进退出码）", (() => {
    const hard = VF.verifyData({
      executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
      diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker" }] },
      diagAfter: { issues: [{ id: "flow.unreadable", level: "blocker" }] },      /* 冒出新的 blocker */
      obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } }, obsAfter: { flow: { gaps: [], errors: [] } }
    });
    return hard.hardOk === false;
  })());
  chk("★ N2：软失败（某条 issue 没消失）⇒ ok=false 但 dataHardOk=true（不进退出码）", (() => {
    const soft = VF.verifyData({
      executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "chain.product-stale" }],
      diagBefore: { issues: [{ id: "chain.product-stale", level: "warn" }] },
      diagAfter: { issues: [{ id: "chain.product-stale", level: "warn" }] },
      obsBefore: {}, obsAfter: {}
    });
    return soft.ok === false && soft.hardOk === true;
  })());
  chk("★ N2：阶梯把硬档透出来（ladder 的 dataHardOk）", (() => {
    const v = VF.ladder({
      need: "code", root: ".", touched: [], run: memRun([{ has: "npm run check", res: { code: 0, out: "✓" } }]),
      executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
      diagBefore: { issues: [] }, diagAfter: { issues: [{ id: "flow.unreadable", level: "blocker" }] },
      obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } }, obsAfter: { flow: { gaps: [], errors: [] } }
    });
    return v.dataHardOk === false && v.codeOk === true;
  })());
  chk("L2 只对改动过的 .js 跑 node --check；文件不存在时**不当成语法错**", (() => {
    const run = memRun([{ has: "--check", res: { code: 1, out: "Error: Cannot find module 'x'" } }]);
    const v = VF.verifySyntax({ root: ".", run: run, touched: ["a.js", "docs/x.md"] });
    return v.ok === false && run.calls.length === 1 && /路径问题/.test(v.checks[0].detail);
  })());
  chk("★ need=none 时**不跑门禁**（不给「没改动也绿」的错觉）", (() => {
    const run = memRun([]);
    return VF.ladder({ need: "none", run: run, root: "." }).ok === true && run.calls.length === 0;
  })());
  chk("need=code 时跑 `npm run check`；门禁红 ⇒ 整轮不通过", (() => {
    const bad = memRun([{ has: "npm run check", res: { code: 1, out: "✗ lint 未过" } }]);
    const good = memRun([{ has: "npm run check", res: { code: 0, out: "✓ 全部通过（100 项）" } }]);
    return VF.ladder({ need: "code", run: good, root: ".", touched: ["a.js"] }).ok === true &&
      VF.ladder({ need: "code", run: bad, root: ".", touched: ["a.js"] }).ok === false;
  })());

  /* §11（整轮编排安全不变量）已搬到 `test/test_loop_round.js`（N103：本文件贴着长度棘轮） */

  sec("12. CLI · 参数与取值的白名单，退出码说实话");
  const ex = (a) => {
    try { return { code: 0, out: execFileSync(process.execPath, [P("scripts", "loop.js")].concat(a), { cwd: ROOT, encoding: "utf8" }) }; }
    catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
  };
  const badFlag = ex(["--autocommit"]);
  chk("★ 拼错的**参数**被拒绝（退出码 2）", badFlag.code === 2 && /不认识的参数/.test(badFlag.out));
  const badFocus = ex(["--once", "--dry", "--focus=dat"]);
  chk("★ A12：拼错的 `--focus` **取值**也被拒绝（旧实现会静默变成「收敛、退出 0」）",
    badFocus.code === 2 && /--focus 取值不认识/.test(badFocus.out), "exit " + badFocus.code);
  const badSkip = ex(["--once", "--dry", "--skip=nope.nothing"]);
  chk("★ A12：`--skip` 取值必须是已登记的动作 id", badSkip.code === 2 && /--skip 取值/.test(badSkip.out));
  const la = ex(["--list-actions"]);
  chk("`--list-actions` 列出全部动作 id，并标出「写基线 / 外部副作用」两道闸门",
    la.code === 0 && Object.keys(AC.ACTIONS).every(id => la.out.indexOf(id) >= 0) &&
    /--allow-baseline-update/.test(la.out) && /--allow-push/.test(la.out));
  const st = ex(["--status", "--dir=" + path.join(ROOT, "data")]);
  chk("`--status` 读台账（空也照跑，不崩）", st.code === 0 && /台账/.test(st.out));
  const hp = ex(["--help"]);
  chk("`--help` 写明退出码语义（含 4 blocked —— 不是收敛）", hp.code === 0 && /4 blocked/.test(hp.out));

  /* ★ N5（复核者抓到）：退出码 1 / 4 之前**零覆盖** —— 而那正是 cron 唯一读的维度，
   *   也是 N1/N2 藏身的地方。这里用真 CLI + 临时数据根端到端验。 */
  const tmpRoot = fsReal.mkdtempSync(path.join(osReal.tmpdir(), "loopcli-"));
  try {
    const emptyDir = path.join(tmpRoot, "empty");
    fsReal.mkdirSync(emptyDir, { recursive: true });
    /* 空数据根 ⇒ 全部产物缺失（blocker），但 focus=gate 把它们的动作挡在计划外 ⇒ 计划为空 + blocker */
    /* ⚠ 复核者指出的**脆性**：这两条的结论依赖"跑的时候 lint 恰好不是壳缓存/roadmap 体量类违例"——
     * 若命中，`fixer.shell-cache-bump` / `fixer.roadmap-archive`（都是 risk=normal）会**真执行**
     * ⇒ 计划非空且动作成功 ⇒ phase 不再是 blocked ⇒ 本条变红。显式 skip 掉它们，
     * 让判据只取决于"计划里还剩什么"（剩下的全是 deferred/pending ⇒ 有 blocker 就 blocked）。 */
    const r4 = ex(["--once", "--focus=gate", "--skip=fixer.shell-cache-bump,fixer.roadmap-archive", "--dir=" + emptyDir, "--quiet"]);
    chk("★ N5：计划为空 + 有 blocker ⇒ 退出码 **4**", r4.code === 4, "exit " + r4.code);
    /* 把数据根指到"中间一层是文件"的路径 ⇒ 台账写不成 ⇒ 1 */
    fsReal.writeFileSync(path.join(tmpRoot, "blocker"), "x", "utf8");
    const r1 = ex(["--once", "--focus=gate", "--skip=fixer.shell-cache-bump,fixer.roadmap-archive", "--dir=" + path.join(tmpRoot, "blocker", "child"), "--quiet"]);
    chk("★ N5：台账写不成 ⇒ 退出码 **1**", r1.code === 1, "exit " + r1.code);
    chk("★ N5：退出码 2（参数错）与 0（--list-actions）仍然各自成立",
      badFlag.code === 2 && la.code === 0);
  } finally {
    try { fsReal.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
  }

  /* ★ N108：**注定被回滚的代码动作不许单独发出** —— 壳缓存违例的实测生命周期（临时副本里跑真 `compareShell`）：
   *   改壳文件内容 ⇒ 1 处违例（「先升 CACHE，再跑 --update」）⇒ 按修复器升完 CACHE ⇒ **仍是 1 处违例**
   *   （「CACHE 已从 … 变为 …，但基线指纹还是旧的 ⇒ 跑 --update 让它同步」）⇒ 记完基线才是 0。
   *   而 `gateActions` 当时**只发 `fixer.shell-cache-bump`** ⇒ 跑完 L3 必红 ⇒ 按 R3 回滚 ⇒ 下一轮再来一遍（自愈器永远修不好）。
   *   ⇒ 纪律：**能过门的动作才许发**；要写门禁基线的动作默认只出人工命令，发不发由闸门状态定。 */
  sec("N108 · 计划里的代码动作必须**能过门**：壳缓存违例不许只发 bump（升完 CACHE 门禁仍红 ⇒ 注定被回滚）");
  const DGa = require(P("src", "core", "loop_diag.js"));
  const shellA = [{ rule: "壳缓存", msg: "壳文件内容变了但 public/sw.js 的 CACHE 仍是 dsh-shell-v62（老客户端会一直命中旧壳）：先升 CACHE，再跑 --update" }];
  const shellB = [{ rule: "壳缓存", msg: "CACHE 已从 dsh-shell-v62 变为 dsh-shell-v63，但基线指纹还是旧的 —— 跑 node scripts/constraints.js --update --reason=… 让它同步" }];
  const actsOf = (v, ctx) => DGa.gateActions(v, ctx || {}).map(a => a.action);
  chk("★ N108：**没开 `--allow-baseline-update`** 时，壳缓存违例不许发 bump（它单独跑必被 L3 打回）—— 只发「记录基线」那条（默认 deferred ⇒ 给人一条命令）",
    JSON.stringify(actsOf(shellA)) === JSON.stringify(["fixer.baseline-record"]) &&
    JSON.stringify(actsOf(shellB)) === JSON.stringify(["fixer.baseline-record"]),
    "先升CACHE ⇒ " + JSON.stringify(actsOf(shellA)) + " ／ 已改CACHE ⇒ " + JSON.stringify(actsOf(shellB)));
  chk("★ N108：**开了闸**才发 bump，且它**必须与 record 成对**（先 bump 后 record —— 顺序由 `plan()` 保序保证）",
    JSON.stringify(actsOf(shellA, { allowBaselineUpdate: true })) === JSON.stringify(["fixer.shell-cache-bump", "fixer.baseline-record"]),
    JSON.stringify(actsOf(shellA, { allowBaselineUpdate: true })));
  chk("★ N108 负向：**已经升过 CACHE** 那条违例，连开了闸也不发 bump（再升一版是无操作，只会让版本号空涨、还让这一轮必红）",
    actsOf(shellB, { allowBaselineUpdate: true }).indexOf("fixer.shell-cache-bump") < 0 &&
    actsOf(shellB, { allowBaselineUpdate: true })[0] === "fixer.baseline-record",
    JSON.stringify(actsOf(shellB, { allowBaselineUpdate: true })));
  chk("★ N108 通用不变量：计划里出现 `fixer.shell-cache-bump` ⇒ **必须同时有** `fixer.baseline-record`；且诊断侧真的收到了闸门状态（源码静态核两处传参）",
    (() => {
      const both = DGa.gateActions(shellA, { allowBaselineUpdate: true }).map(a => a.action);
      const solo = DGa.gateActions(shellA, {}).map(a => a.action);
      /* ★ N236：规则表整块搬进 `loop_diag_rules.js` ⇒ 静态扫描面必须是**每个** `loop_diag*.js`
         （只读主文件 ⇒ 搬走的字节**脱离这条守卫**却不报错，正是本仓点过名的空转形态）。 */
      const diagFiles = fsReal.readdirSync(P("src", "core")).filter(f => /^loop_diag.*\.js$/.test(f));
      const diagSrc = diagFiles.map(f => fsReal.readFileSync(P("src", "core", f), "utf8")).join("\n");
      return both.indexOf("fixer.shell-cache-bump") >= 0 && both.indexOf("fixer.baseline-record") >= 0 &&
        solo.indexOf("fixer.shell-cache-bump") < 0 && diagFiles.length >= 2 &&
        /gateActions\(ctx\.gates\.violations, ctx\)/.test(diagSrc) &&
        /allowBaselineUpdate: !!o\.allowBaselineUpdate/.test(fsReal.readFileSync(P("src", "core", "loop_core.js"), "utf8"));
    })(), "（bump 必与 record 成对；`dctx` 里带上了闸门状态）");

  /* =========================================================================
   * 13. ★ N127 并发锁：一个数据根同时只许一个实例**真跑**
   * ======================================================================= */
  sec("13. ★ N127 并发锁 · pid + 心跳（pid 已不在 ⇒ 自愈接手；判不了 ⇒ 拒绝，要人看）");
  const LK = require(P("src", "core", "loop_lock.js"));
  const tmpLK = fsReal.mkdtempSync(path.join(require("os").tmpdir(), "looplk127-"));
  const lkF = (p, o) => { const x = fsReal.mkdirSync ? (fsReal.mkdirSync(path.join(tmpLK, p), { recursive: true }), path.join(tmpLK, p)) : null; if (o) fsReal.writeFileSync(path.join(x, "loop.lock"), o, "utf8"); return x; };
  const dA = lkF("a"), dB = lkF("b", JSON.stringify({ pid: 4242, host: "H1", startedAt: "S", heartbeatAt: "H", round: 3 }));
  chk("★ N127：空数据根取锁 ⇒ ok，锁文件写出 pid/主机/起于/心跳；`release` 只删自己的（删完就没了）",
    (() => { const g = LK.acquire(dA, { pid: 111, host: "H1", now: 1000 });
      const raw = JSON.parse(fsReal.readFileSync(path.join(dA, "loop.lock"), "utf8"));
      const r = LK.release(dA, { pid: 111, host: "H1" });
      return g.ok === true && raw.pid === 111 && raw.host === "H1" && !!raw.startedAt && !!raw.heartbeatAt && r.ok === true && r.removed === true && !fsReal.existsSync(path.join(dA, "loop.lock")); })());
  chk("★ N127：持有者 pid **还活着** ⇒ 拒绝开跑（`held:true`），而且**一个字节都不动**那把锁（那正是别人在用的现场）；★ N227 起这句按**心跳年龄**分档（这把锁的心跳是 `\"H\"` ⇒ 读不出来 ⇒ 说「判不了」而不是断言「正在跑」）",
    (() => { const before = fsReal.readFileSync(path.join(dB, "loop.lock"), "utf8");
      const g = LK.acquire(dB, { pid: 222, host: "H1", alive: () => true });
      return g.ok === false && g.held === true && /判不了/.test(g.why) && /break-lock/.test(g.why) &&
        fsReal.readFileSync(path.join(dB, "loop.lock"), "utf8") === before && g.holder.pid === 4242; })(),
    (() => { const g = LK.acquire(dB, { pid: 222, host: "H1", alive: () => true }); return g.why; })());
  chk("★ N127：持有者 pid **已不在** ⇒ **自愈接手**（`broke` 带旧 pid/心跳，锁换成我们的）—— 无人值守不会因为一次崩溃就永久停摆",
    (() => { const g = LK.acquire(dB, { pid: 333, host: "H1", alive: () => false, now: 2000 });
      const raw = JSON.parse(fsReal.readFileSync(path.join(dB, "loop.lock"), "utf8"));
      return g.ok === true && !!g.broke && g.broke.pid === 4242 && g.broke.round === 3 && /自愈/.test(g.brokeWhy) && raw.pid === 333; })(),
    (() => { const g = LK.acquire(dB, { pid: 333, host: "H1", alive: () => false }); return JSON.stringify(g.broke); })());
  chk("★ N127 负向：锁文件**读不出来** / 是**别的机器**写的 / **判不了** pid 死活 ⇒ 三种一律**拒绝**（判不了就宁可要人看），且不删锁；只有显式 `--break-lock` 才接管",
    (() => { const d = lkF("c", "{ 坏 JSON");
      const r1 = LK.acquire(d, { pid: 444, host: "H1" });
      const kept = fsReal.readFileSync(path.join(d, "loop.lock"), "utf8") === "{ 坏 JSON";
      const r2 = LK.acquire(d, { pid: 444, host: "H1", breakLock: true });
      const d2 = lkF("d", JSON.stringify({ pid: 7, host: "OTHER" }));
      const r3 = LK.acquire(d2, { pid: 555, host: "H1" });
      const d3 = lkF("e", JSON.stringify({ pid: 8, host: "H1" }));
      const r4 = LK.acquire(d3, { pid: 556, host: "H1", alive: () => null });
      return r1.ok === false && r1.unreadable === true && kept && r2.ok === true && r2.broke.unreadable === true &&
        r3.ok === false && /另一台机器/.test(r3.why) && r4.ok === false && /判不了/.test(r4.why); })(),
    "（读不出来 / 别的机器 / 判不了 ⇒ 三种都拒绝；`--break-lock` 才接管）");
  chk("★ N127：`touch` 只刷**自己的**心跳（别人的返回 ok:false 且锁文件未变）；刷完心跳前进、本轮轮号写进去",
    (() => { const d = lkF("f"); LK.acquire(d, { pid: 666, host: "H1", now: 1000 });
      const before = fsReal.readFileSync(path.join(d, "loop.lock"), "utf8");
      const bad = LK.touch(d, { pid: 667, host: "H1", now: 5000 });
      const mid = fsReal.readFileSync(path.join(d, "loop.lock"), "utf8") === before;
      const ok = LK.touch(d, { pid: 666, host: "H1", now: 5000, round: 7 });
      const raw = JSON.parse(fsReal.readFileSync(path.join(d, "loop.lock"), "utf8"));
      return bad.ok === false && mid && ok.ok === true && raw.round === 7 && raw.heartbeatAt > raw.startedAt; })());
  /* ★ N227：**心跳年龄**（"真在跑" vs "pid 被复用/卡死"唯一的证据）。旧文案在这两种情形下**都**断言
   *   「另一个实例正在跑」，而它只是"那个 pid 上有个进程" —— 运维据此决定"等它"还是"`--break-lock`"。 */
  const NOW227 = Date.parse("2026-09-30T01:00:00Z");
  const mk227 = (hb) => ({ pid: 4242, host: "H1", heartbeatAt: hb, round: 3 });
  chk("★ N227：`livenessOf()` 三档分得清（12 秒前 / 20 分钟前 ⇒ `fresh`；2.5 小时前 ⇒ `stale`；心跳 `\"H\"`/缺失 ⇒ `unknown`），且 `heartAge()` 对读不出来的心跳返回 `null`（**判不了，绝不猜 0**）",
    (() => { const f = LK.livenessOf(mk227("2026-09-30T00:59:48Z"), NOW227), m = LK.livenessOf(mk227("2026-09-30T00:40:00Z"), NOW227),
      s = LK.livenessOf(mk227("2026-09-29T22:30:00Z"), NOW227), u = LK.livenessOf(mk227("H"), NOW227), n = LK.livenessOf({}, NOW227);
      return f.bucket === "fresh" && m.bucket === "fresh" && s.bucket === "stale" && u.bucket === "unknown" && n.bucket === "unknown" &&
        LK.heartAge(mk227("H"), NOW227) === null && LK.heartAge({}, NOW227) === null && /2\.5 小时前/.test(s.text) && /分钟前/.test(m.text); })(),
    (() => { const s = LK.livenessOf(mk227("2026-09-29T22:30:00Z"), NOW227); return s.bucket + " / " + s.text; })());
  chk("★ N227：心跳分档**只改说法、不改决定** —— pid 活着时「心跳已停」照样拒绝开跑（`held:true`）且**不动锁**；`why` 必须把「判不了」与 `--break-lock` 说出来；`liveness.bucket` 也带回来",
    (() => { const d = lkF("i", JSON.stringify(mk227("2026-09-29T22:30:00Z")));
      const before = fsReal.readFileSync(path.join(d, "loop.lock"), "utf8");
      const g = LK.acquire(d, { pid: 777, host: "H1", alive: () => true, now: NOW227 });
      return g.ok === false && g.held === true && g.liveness && g.liveness.bucket === "stale" &&
        /判不了/.test(g.why) && /break-lock/.test(g.why) && /2\.5 小时前/.test(g.why) &&
        fsReal.readFileSync(path.join(d, "loop.lock"), "utf8") === before; })(),
    (() => { const d = lkF("i2", JSON.stringify(mk227("2026-09-29T22:30:00Z"))); return LK.acquire(d, { pid: 778, host: "H1", alive: () => true, now: NOW227 }).why; })());
  chk("★ N227 负向（守卫不许空转）：**旧文案**（只写「另一个实例正在跑」、不带年龄也不带「判不了」）喂进同一条判据必须**判不出**心跳分档；新文案（fresh/stale）必须各带年龄",
    (() => { const pred = (why) => /判不了|心跳 /.test(why) && /(秒前|分钟前|小时前)/.test(why);
      const dFresh = lkF("j", JSON.stringify({ pid: 4242, host: "H1", heartbeatAt: new Date(NOW227 - 12000).toISOString(), round: 3 }));
      const dStale = lkF("k", JSON.stringify({ pid: 4242, host: "H1", heartbeatAt: new Date(NOW227 - 9000000).toISOString(), round: 3 }));
      const fresh = LK.acquire(dFresh, { pid: 779, host: "H1", alive: () => true, now: NOW227 }).why;
      const stale = LK.acquire(dStale, { pid: 780, host: "H1", alive: () => true, now: NOW227 }).why;
      return pred("另一个实例**正在跑**") === false && /正在跑/.test(fresh) && pred(fresh) && pred(stale) && /判不了/.test(stale); })(),
    (() => { const d = lkF("j2", JSON.stringify({ pid: 4242, host: "H1", heartbeatAt: new Date(NOW227 - 12000).toISOString() }));
      return LK.acquire(d, { pid: 781, host: "H1", alive: () => true, now: NOW227 }).why; })());
  chk("★ N227（端到端，真 spawn）：心跳停在 2.5 小时前的锁 ⇒ 人看面必须说「判不了」并指路 `--break-lock`（不再断言「正在跑」），仍然 exit 4",
    (() => { const d = lkF("l", JSON.stringify({ pid: process.pid, host: require("os").hostname(), startedAt: "S", heartbeatAt: new Date(Date.now() - 9000000).toISOString(), round: 3 }));
      const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--focus=gate", "--dir=" + d], { encoding: "utf8" });
      const out = String(r.stdout || "") + String(r.stderr || "");
      return r.status === 4 && /判不了/.test(out) && /break-lock/.test(out) && /小时前/.test(out) && !/另一个实例\*\*正在跑\*\*/.test(out); })(),
    "（心跳 2.5 小时前的锁：exit 4 + 说判不了 + 指路 --break-lock）");
  chk("★ N127（端到端，真 spawn）：活锁 ⇒ 真跑 **exit 4 且不写台账**（那一轮属于持有者）、锁原样；同一把锁下 `--dry` **照跑**（用户明确要求 dry 不受限）",
    (() => { const d = lkF("g", JSON.stringify({ pid: process.pid, host: require("os").hostname(), startedAt: "S", heartbeatAt: "H" }));
      const run = (args) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js")].concat(args), { encoding: "utf8" });
      const lockBefore = fsReal.readFileSync(path.join(d, "loop.lock"), "utf8");
      const a = run(["--once", "--focus=gate", "--dir=" + d]);
      const noLed = !fsReal.existsSync(path.join(d, "loop_log.json"));
      const kept = fsReal.readFileSync(path.join(d, "loop.lock"), "utf8") === lockBefore;
      const b = run(["--once", "--dry", "--dir=" + d]);
      return a.status === 4 && /不开跑/.test(String(a.stdout || "")) && noLed && kept && b.status === 0; })(),
    "（拒跑＝exit 4 + 不写台账 + 锁不动；dry 仍 exit 0）");
  chk("★ N127（端到端，真 spawn）：**陈旧锁**（pid 已不在）⇒ 真跑接手、把旧持有者记进本轮 `lockStale`、跑完**放锁**",
    (() => { const d = lkF("h", JSON.stringify({ pid: 999999, host: require("os").hostname(), startedAt: "S", heartbeatAt: "H", round: 9 }));
      const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--focus=gate", "--dir=" + d], { encoding: "utf8" });
      const led = JSON.parse(fsReal.readFileSync(path.join(d, "loop_log.json"), "utf8"));
      const st = led.rounds[0].lockStale || {};
      return st.pid === 999999 && st.round === 9 && st.unreadable === false && !fsReal.existsSync(path.join(d, "loop.lock")); })(),
    "（台账第 1 轮的 `lockStale` = 被接手的锁；跑完锁文件已删）");
  chk("★ N127（端到端，真 spawn）：`--json` 下 stdout 只许有**一个 JSON 文档** —— 接手陈旧锁的告警与「已放锁」那行都**不许**跑到 JSON 前面（实测本轮就踩了：`say()` 不压 `--json`、告警直写 stdout ⇒ 整份解析失败）",
    (() => { const d = lkF("i", JSON.stringify({ pid: 999999, host: require("os").hostname(), startedAt: "S", heartbeatAt: "H" }));
      const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--focus=gate", "--json", "--dir=" + d], { encoding: "utf8" });
      let j = null; try { j = JSON.parse(String(r.stdout || "")); } catch (e) { j = null; }
      const led = JSON.parse(fsReal.readFileSync(path.join(d, "loop_log.json"), "utf8"));
      /* 非空转：这一轮**真的走过**接手分支（告警确实发生过），而 stdout 仍然只有一个 JSON 文档。 */
      return !!j && Array.isArray(j.rounds) && (led.rounds[0].lockStale || {}).pid === 999999; })(),
    "（接手告警确实发生（台账 `lockStale` 在）+ stdout 可解析 ⇒ 告警没污染机器面）");
  chk("★ N127：`--status` 两面都看得见这把锁（人看面一行 + 机器面 `lock` 键，`note` 里点过名）；★ N228：**心跳 30 小时前** ⇒ 两个面都必须说「判不了它还在不在跑」而不是断言「有人正在跑」，机器面还要带 `liveness.bucket`/`ageMs`",
    (() => {
      const d = lkF("j", JSON.stringify({ pid: process.pid, host: require("os").hostname(), startedAt: "2026-09-28T10:00:00.000Z", heartbeatAt: "2026-09-28T10:05:00.000Z", round: 4 }));
      const run = (a) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js")].concat(a), { encoding: "utf8" });
      const t = String(run(["--status", "--dir=" + d]).stdout || "");
      let j = null; try { j = JSON.parse(String(run(["--status", "--json", "--dir=" + d]).stdout || "")); } catch (e) { j = null; }
      return /并发锁：\*\*判不了它还在不在跑\*\*/.test(t) && /心跳已停/.test(t) && t.indexOf("pid " + process.pid) >= 0 && !!j && !!j.lock &&
        j.lock.exists === true && j.lock.alive === true && j.lock.holder.pid === process.pid && String(j.note).indexOf("`lock`") >= 0 &&
        !!j.lock.liveness && j.lock.liveness.bucket === "stale" && j.lock.liveness.ageMs > 2 * 3600 * 1000;
    })(),
    "（30 小时前的心跳：人看「判不了」+ 机器面 `lock.liveness.bucket=stale`）");
  chk("★ N228：心跳**新鲜**时两面都说「有人正在跑（心跳 <年龄>）」；锁文件**读不出来**时机器面**不带** `liveness`（判不了就别编一档）—— 负向：一个没有 `liveness` 的载荷必须判不出分档",
    (() => {
      const run = (a) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js")].concat(a), { encoding: "utf8" });
      const dF = lkF("m", JSON.stringify({ pid: process.pid, host: require("os").hostname(), startedAt: "S", heartbeatAt: new Date(Date.now() - 12000).toISOString(), round: 5 }));
      const hF = String(run(["--status", "--dir=" + dF]).stdout || "");
      const jF = JSON.parse(String(run(["--status", "--json", "--dir=" + dF]).stdout || ""));
      const dB = lkF("n", "{ 坏 JSON");
      const jB = JSON.parse(String(run(["--status", "--json", "--dir=" + dB]).stdout || ""));
      const pred = (j) => !!(j && j.lock && j.lock.liveness && j.lock.liveness.bucket);
      return /并发锁：\*\*有人正在跑\*\*/.test(hF) && /秒前/.test(hF) && jF.lock.liveness.bucket === "fresh" &&
        jB.lock.unreadable === true && jB.lock.liveness === undefined && pred({ lock: { exists: true, alive: true } }) === false; })(),
    "（新鲜 ⇒ fresh + 人看「有人正在跑」；读不出来 ⇒ 无 liveness；无 liveness 的载荷判不出分档）");
  try { fsReal.rmSync(tmpLK, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

  chk("★ N127：**「取不到锁」≠「有人在跑」** —— 数据根坏到写不下锁文件时（路径中间一层是文件）返回 `writeFailed:true` 且 `held:false`（调用方据此**继续跑**，让真实失败自己报退出码 1；实测 N5 的夹具正是这种根）",
    (() => { const own = fsReal.mkdtempSync(path.join(require("os").tmpdir(), "looplkwf-"));
      try { const mid = path.join(own, "notdir"); fsReal.writeFileSync(mid, "x", "utf8");
        const g = LK.acquire(path.join(mid, "child"));
        return g.ok === false && g.writeFailed === true && g.held === false && g.holder === null; }
      finally { try { fsReal.rmSync(own, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } } })(),
    "（`held:false` ⇒ 那句「另一个实例正在跑」不会替磁盘故障背锅）");

  /* =========================================================================
   * 14. ★ N133：**真 git 往返**必须进 `npm run check`（此前它只挂在 `npm run loop:a4` 上）
   * ======================================================================= */
  sec("14. ★ N133 · `scripts/loop_a4_selfcheck.js`（唯一跑真 git 的守卫）必须**在门里**跑");
  /* 来历（2026-09-28，N133）：这个脚本是**唯一**覆盖"git 真吐出的字节 → 我的还原 → 再交给 git"这条**往返**的守卫
   *   （套件里全是注入/夹具），却只挂在 `npm run loop:a4` 上 ⇒ 正是本仓点过名的"唯一守卫靠人记得跑 = 缺口"
   *   （`acceptance` 那次也是这个形状）。它只在**真 git** 上有意义 ⇒ 不把它塞进离线套件，而是**在套件里真 spawn 它**：
   *   既进了门，又保留"跑真 git"的性质（实测 1.2s / 8 项）。 */
  const A4r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop_a4_selfcheck.js")], { encoding: "utf8", timeout: 120000 });
  const a4out = String(A4r.stdout || "") + String(A4r.stderr || "");
  const a4n = Number((a4out.match(/✓ A4 真 git 自检通过（(\d+) 项）/) || [])[1] || 0);
  chk("★ N133：真 git 的 A4/N3 **往返**自检在门里真跑，且**自己打印的断言数 ≥18**（不许拿「退出码 0」冒充：脚本遇到「环境没有 git」时根本没有那句汇总；★ N225 把「真 git 事务」那一段也收了进来 ⇒ 下限从 8 提到 18）",
    (A4r.status === 0 && a4n >= 18) || (A4r.status === 2 && /没有可用的 git/.test(a4out)),
    "exit " + A4r.status + " / 断言 " + a4n + " 项" + (A4r.status === 2 ? "（环境没有 git ⇒ 如实记判不了）" : ""));
  chk("★ N133：那次跑里**反向对照**在（把旧实现交的字面量喂给真 git，确认它真 fatal）且**两种重命名格式**的方向都验过 —— 否则「新路径能用」可能只是碰巧；`npm run loop:a4` 也仍指着它",
    /反向对照：旧实现交的字面量\*\*确实\*\*让 git 失败/.test(a4out) && /重命名：文本格式取\*\*箭头之后\*\*的新名/.test(a4out) &&
    /`-z` 格式取\*\*第一段\*\*的新名/.test(a4out) && /loop_a4_selfcheck\.js/.test(String(require(P("package.json")).scripts["loop:a4"] || "")),
    "（脚本头写着「唯一跑真 git 的守卫」—— 现在每次门禁都会替人跑一遍）");
  /* ★ N225：**"真 git 事务"那一段必须还在**（点名两条，防它被悄悄删掉而"退出码 0"照样成立）——
   *   `commit()` / `revert()` 此前只被夹具的假 run 覆盖，它们才是"自动提交 + 回滚"真正的危险动作。 */
  chk("★ N225：那次跑里**真 git 事务**那一段在（`commit()` 的 sha/主题 + `revert()` 的「起点脏 ⇒ 一个命令都不发」）—— 删掉这一段，退出码 0 与「断言 ≥18」都不会红",
    /commit\(\)：返回 sha/.test(a4out) && /revert\(\)：起点脏/.test(a4out) && /排除项真的生效/.test(a4out),
    "（commit/revert/排除项三条都出现在自检输出里）");

  /* =========================================================================
   * 15. ★ N135：agent 命令**一轮只起一次**（plan 里几个 agent.dossier 都对着同一份证据包）
   * ======================================================================= */
  sec("15. ★ N135 · 同一轮的 agent 命令只跑一次（`topic` 只用来分辨是哪件事，agent 看的是整份证据包）");
  /* 实测（本轮探针）：计划里 3 个 `agent.dossier` ⇒ 命令行**逐字相同**地起了 **3 次**，
   *   第 2/3 次还落在第 1 次刚改过的树上；一次最多 60 分钟 ⇒ 白烧两遍还把"改前的证据包"喂给改后的树。 */
  const run135 = (items, ctxExtra) => {
    const calls = [];
    const ctx = Object.assign({ root: ".", dir: ".", run: (cmd) => { calls.push(cmd); return { code: 0, out: "agent ok" }; },
      log: () => { }, brief: "X:/briefs/round-9.md", agentCmd: "node fake-agent.js {brief}" }, ctxExtra || {});
    return { calls: calls, out: AC.executePlan(items, ctx) };
  };
  const three135 = run135([{ action: "agent.dossier", args: { topic: "snapshot" }, why: "A" },
    { action: "agent.dossier", args: { topic: "repeat-force:health.error" }, why: "B" },
    { action: "agent.dossier", args: { topic: "picks" }, why: "C" }]);
  chk("★ N135：计划里 3 个 `agent.dossier`（同一份证据包）⇒ agent 命令**只起 1 次**，另外两条记 `ok` 并说清「已跑过一次 · 不重复起进程」（`cmds` 为空 ⇒ 读者一眼看出没再起进程）",
    three135.calls.length === 1 && three135.out.length === 3 && three135.out.every(r => r.status === "ok") &&
    /已跑过一次/.test(three135.out[1].detail) && /证据包 X:\/briefs\/round-9\.md/.test(three135.out[1].detail) &&
    (three135.out[1].cmds || []).length === 0 && (three135.out[0].cmds || []).length === 1,
    "起进程 " + three135.calls.length + " 次 / 3 条动作状态 " + JSON.stringify(three135.out.map(r => r.status)));
  chk("★ N135：**没有** `--agent-cmd` ⇒ 每一条都照旧 `pending`（去重**不许**把待办静默吞掉：那是 3 件不同的事，都要人/agent 看）",
    (() => { const r = run135([{ action: "agent.dossier", args: { topic: "a" } }, { action: "agent.dossier", args: { topic: "b" } }, { action: "agent.dossier", args: { topic: "c" } }], { agentCmd: null });
      return r.calls.length === 0 && r.out.length === 3 && r.out.every(x => x.status === "pending" && x.pending === true); })());
  chk("★ N135 负向：**只一条** agent 动作 ⇒ 照旧起 1 次（去重不是「第一条也跳过」）；且 `executeOne` 单动作路径**永远照跑**（去重是 `executePlan` **opt-in** 的「本轮」计数 ⇒ 直接调 `executeOne` 的调用方不会被一个自己都不知道的旗标静默跳过）",
    (() => { const one = run135([{ action: "agent.dossier", args: { topic: "only" } }]);
      let n = 0; const counting = { root: ".", dir: ".", run: () => { n++; return { code: 0, out: "" }; }, log: () => { }, brief: "b.md", agentCmd: "node x.js {brief}" };
      AC.executeOne({ action: "agent.dossier", args: {} }, counting); AC.executeOne({ action: "agent.dossier", args: {} }, counting);
      return one.calls.length === 1 && one.out[0].status === "ok" && n === 2 && (counting.agentRuns === undefined); })());

  /* =========================================================================
   * 16. ★ N136：**为什么非 0** 必须能从 `out` 读到（动作的 detail 只印 `out`，而"超时/没权限"只在 `error` 里）
   * ======================================================================= */
  sec("16. ★ N136 · 执行器的失败成因必须并进 `out`（否则证据里只剩「exit 1；（无输出）」）");
  const hang136 = "node -e \"setTimeout(function(){},60000)\"";
  const rHang136 = AC.defaultRunner(hang136, [], { shell: true, timeoutMs: 400 });
  chk("★ N136：**超时被杀** ⇒ `out` 里能读到成因（`ETIMEDOUT`），`code` 仍是 1，`error` 原样保留 —— 旧实现只把它放在 `error` 里，而**没有任何动作会印 `error`**",
    rHang136.code === 1 && /ETIMEDOUT/.test(String(rHang136.out)) && /ETIMEDOUT/.test(String(rHang136.error)),
    "code=" + rHang136.code + " / out=" + JSON.stringify(String(rHang136.out).slice(0, 70)));
  chk("★ N136（端到端到动作层）：同一个执行器让 `agent.dossier` 超时 ⇒ 它的 detail 说到成因，**不是**「agent exit 1；（无输出）」",
    (() => { const a = AC.ACTIONS["agent.dossier"].run({ args: {} }, { root: ".", dir: ".", brief: "b.md", agentCmd: hang136, log: () => { },
        run: (cmd, args, o) => AC.defaultRunner(cmd, args, Object.assign({}, o, { timeoutMs: 400 })) });
      return /ETIMEDOUT/.test(String(a.detail)) && !/（无输出）/.test(String(a.detail)); })(),
    "（细节里带着 ETIMEDOUT ⇒ 运维/agent 一眼看出是超时，而不是「脚本自己退出 1」）");
  chk("★ N136 负向（不许凭空加字）：**成功**的命令 ⇒ `out` 就是进程原样输出（没有多出一行成因）",
    (() => { const ok = AC.defaultRunner("node -e \"process.stdout.write('hello')\"", [], { shell: true, timeoutMs: 10000 });
      return ok.code === 0 && ok.out === "hello" && ok.error === undefined; })());

  /* ★ N229：**L3 的 `npm run check` 必须开着 shell** —— Windows 上 `npm` 是 `npm.cmd`，
   *   而 `execFileSync("npm", …)` 不开 shell ⇒ `spawnSync npm ENOENT`（本机实测）；CI 跑在 Linux（`npm` 可执行）
   *   ⇒ **只有本机断、CI 照绿**。用假 run 把这条契约钉住（顺带钉"原样跑 npm script、不自己拼命令清单"）。 */
  const VR229 = require(P("src", "core", "loop_verify.js"));
  const seen229 = [];
  const g229 = VR229.verifyGate({ root: ".", gateCmd: "npm run check", run: (cmd, args, opts) => { seen229.push({ cmd: cmd, args: args, opts: opts }); return { code: 0, out: "✓ 全部通过（1 项）" }; } });
  chk("★ N229：L3 必须**原样**跑 `npm run check` 且带 `shell:true`（Windows 上 npm 是 npm.cmd：不开 shell ⇒ `spawnSync npm ENOENT`，CI 在 Linux ⇒ 只有本机断、CI 照绿）",
    g229.ok === true && seen229.length === 1 && seen229[0].cmd === "npm run check" && Array.isArray(seen229[0].args) && seen229[0].args.length === 0 &&
    !!(seen229[0].opts && seen229[0].opts.shell === true),
    "cmd=" + seen229[0].cmd + " args=" + JSON.stringify(seen229[0].args) + " shell=" + (seen229[0].opts && seen229[0].opts.shell));
  chk("★ N229 前置（实测，不是猜的）：本机 `execFileSync(\"npm\", …)` **不开 shell 确实 ENOENT**、开 shell 能跑（非 Windows 上 `npm` 可执行 ⇒ 这条前置不适用，记判不了）",
    process.platform !== "win32" ? true : (() => { try { require("child_process").execFileSync("npm", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); return false; } catch (e) { return String(e && e.code) === "ENOENT"; } })(),
    process.platform !== "win32" ? "非 Windows ⇒ 前置不适用（记判不了）" +
      " ｜ " + (() => { try { return "shell 下 npm " + String(require("child_process").execFileSync("npm", ["--version"], { encoding: "utf8", shell: true, stdio: ["ignore", "pipe", "pipe"] })).trim(); } catch (e) { return "shell 下也失败"; } })()
      : "（无 shell ⇒ ENOENT；有 shell ⇒ npm " + String(require("child_process").execFileSync("npm", ["--version"], { encoding: "utf8", shell: true, stdio: ["ignore", "pipe", "pipe"] })).trim() + "）");
  chk("★ N35：**十三个**环路套件必须同时登记在 `npm run check` 与 `deploy/ci.sh`，且**几个新套件的断言站点不得低于实测**（**断言站点**：regressions **66**（N111 拆出 calendar 后）/ calendar 32 / report 84 / ledger_view 42 / cli 24 / round 28 / ledger_facts 62（N114 把 N113/N114 两节搬进 manual_cli 后**补回等价判据**，仍 ≥62 —— 不许为变绿下调门槛）/ cleanup 25 / manual_cli 20（N116 加整套取数流程的判据后从 14 涨上来 —— 下限只许涨，不许为变绿下调）—— ⚠ 这是 `chk(` 出现次数，与套件打印的**运行期项数**不是一回事：一个 `chk(` 可以带两个 detail 回调）。⚠ 本守卫**自己还没进棘轮基线**（本文件基线 73、现在 74）⇒ 删掉它不会报；记基线要 `constraints --update` / `assert-counts --update`（按红线先问人）",
    (() => { const PK = require(P("package.json")), CI = fsReal.readFileSync(P("deploy", "ci.sh"), "utf8"), CHK = String(PK.scripts.check), sites = f => (fsReal.readFileSync(P("test", f), "utf8").match(/chk\(/g) || []).length; return ["test_loop.js", "test_loop_safety.js", "test_loop_round.js", "test_loop_regressions.js", "test_loop_calendar.js", "test_loop_report.js", "test_loop_ledger_view.js", "test_loop_cli.js", "test_loop_ledger_facts.js", "test_loop_manual_cli.js", "test_loop_cleanup.js", "test_loop_agent_cmd.js", "test_loop_docs.js"].every(f => CHK.indexOf(f) >= 0 && CI.indexOf(f) >= 0) && sites("test_loop_regressions.js") >= 66 && sites("test_loop_calendar.js") >= 32 && sites("test_loop_report.js") >= 84 && sites("test_loop_ledger_view.js") >= 42 && sites("test_loop_cli.js") >= 24 && sites("test_loop_round.js") >= 28 && sites("test_loop_ledger_facts.js") >= 62 && sites("test_loop_manual_cli.js") >= 20 && sites("test_loop_cleanup.js") >= 25 && sites("test_loop_agent_cmd.js") >= 14; })());
  H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
