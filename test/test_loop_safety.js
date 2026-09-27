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

  /* =========================================================================
   * 11. 编排：整轮安全不变量（★ A1 / A2 / A3 / A5 / A7 / A11 / A13 / A14）
   * ======================================================================= */
  sec("11. 编排 · 整轮安全不变量（全注入：假 repo + 假执行器，不碰真 git/data）");
  /* 一个"虚拟仓库"：把已提交内容与工作区内容分开记着，
   * `git status` 按真实语义**从两个内容的差**算出来 —— 这样 A2/A5 才测得住。 */
  function vcs(initial, hook) {
    const committed = Object.assign({}, initial || {});
    const fx = memFs(Object.keys(committed).map(p => ({ p: p, content: committed[p], mtime: NOW })));
    const calls = [];
    /* 模拟本仓的 `.gitignore`：`data/loop_log.json` 与 `data/loop_briefs/` 是运行期产物，
     * **不该出现在 status 里**。不模拟的话，环路自己写的证据包会把夹具的树弄脏，
     * 于是 `need` 被误判成 "code"（真仓库里被 ignore 覆盖，不会这样）。 */
    const IGNORED = /loop_briefs|loop_log\.json/;
    const dirtyNow = () => Object.keys(fx._files).filter(p => !IGNORED.test(p) && fx._files[p] !== committed[p]);
    const run = (cmd, args, opts) => {
      const a = args || [];
      calls.push({ cmd: cmd, args: a, opts: opts || {} });
      const sub = a[0] === "-c" ? a[2] : a[0];
      /* ⚠ 钩子必须拿 **cmd + argv 拼起来的整行** 去匹配：本仓的动作用的是
       * `node <脚本> …`，脚本名在 args 里而不是 cmd 里 —— 只在 cmd 上匹配会让
       * 所有脚本钩子静默失效，于是"被测分支从没被命中"而套件照样全绿。 */
      const line = cmd + " " + a.join(" ");
      const h = hook ? hook(cmd, sub, fx, a, line) : null;
      if (h) return h;
      if (cmd === "git") {
        /* ⚠ 必须按 **`-z` 格式**回答（NUL 分隔）：`status()` 请求的是 `--porcelain -z`，
         *   用文本格式（`\n` 分隔）会让整个输出被解析成**一条**记录，`touched` 变成一个夹杂换行的假路径
         *   —— 这正是 A5 那条断言被弄红的原因。 */
        if (sub === "status") return { code: 0, out: dirtyNow().map(p => " M " + p + "\0").join("") };
        if (sub === "rev-parse") return { code: 0, out: "deadbeef\n" };
        if (sub === "add") return { code: 0, out: "" };
        if (sub === "commit") { Object.keys(fx._files).forEach(p => { committed[p] = fx._files[p]; }); return { code: 0, out: "[master abc1234] loop" }; }
        if (sub === "reset" || sub === "checkout") { Object.keys(committed).forEach(p => { if (fx._files[p] != null) fx._files[p] = committed[p]; }); return { code: 0, out: "" }; }
        return { code: 0, out: "" };
      }
      return { code: 0, out: "" };
    };
    run.calls = calls;
    run.dirtyNow = dirtyNow;
    run.addedPaths = () => {
      const c = calls.filter(x => x.cmd === "git" && (x.args[0] === "-c" ? x.args[2] : x.args[0]) === "add");
      if (!c.length) return null;
      const last = c[c.length - 1].args;
      const i = last.indexOf("--");
      return i < 0 ? "ALL" : last.slice(i + 1);
    };
    return { fx: fx, run: run, committed: committed };
  }
  const LINT_OK = { code: 0, out: "✓ lint 全部通过（6 条规则）\n" };
  const LINT_BAD = { code: 1, out: "✗ lint 未过：1 处违例\n  - [constraints] 约束门未过：[门禁棘轮] 断言站点下降\n" };
  /* 数据面夹具：一天有资金流缺口 + 四个新鲜产物；`mutate` 决定回填是否真改盘 */
  function dataRepo(opts) {
    const o = opts || {};
    const seeds = {};
    seeds[HF("20260924")] = snap(2, 0, 4);
    seeds[HF("20260925")] = snap(0, 0, 4);
    if (o.products !== false) PROD.forEach(x => { seeds[x.p] = x.content; });
    seeds[path.join(DIR, "loop_log.json")] = "";   /* 台账文件也在这棵树里，便于断言写入 */
    return vcs(seeds, (cmd, sub, fx, a, line) => {
      if (line.indexOf("lint.js") >= 0) return o.lintBad ? LINT_BAD : LINT_OK;
      if (line.indexOf("history_backfill.js") >= 0) {
        if (o.mutate) { fx._files[HF("20260924")] = snap(0, 0, 4); }
        return { code: o.flowFail ? 2 : 0, out: o.flowFail ? "抓取失败" : "[flow-gap] 已补齐" };
      }
      if (cmd === "npm run check") {
        if (o.gateWritesReport) fx._files[path.join(DIR, "结构体检报告.md")] = "regenerated";
        return { code: o.gateFail ? 1 : 0, out: o.gateFail ? "✗ lint 未过" : "✓ 全部通过（500 项）" };
      }
      return null;
    });
  }
  const runOpts = (v, over) => Object.assign({
    root: "V", dir: DIR, steps: STEPS, now: NOW, recentDays: 7, round: 1,
    run: v.run, log: () => { }, fs: v.fx, ledger: { version: 1, rounds: [] }, probe: false
  }, over || {});

  /* A1：全部动作失败 ⇒ phase 必须是 failed（旧实现报 ok、退出码 0） */
  const v1 = dataRepo({ flowFail: true });
  const r1 = await CO.runRound(runOpts(v1, { focus: ["data"] }));
  chk("★ A1：全部动作失败 ⇒ phase=\"failed\" 且 stop=true（旧实现留 ok / 退出码 0）",
    r1.phase === "failed" && r1.stop === true &&
    r1.executed.length > 0 && r1.executed.every(x => x.status === "error"),
    r1.phase + " / " + JSON.stringify(r1.executed.map(x => x.status)));
  chk("★ A1：phase 的初值不是 \"ok\"（任何路径都必须显式派生）", !/phase: "ok"/.test(fsReal.readFileSync(P("src", "core", "loop_core.js"), "utf8")));

  /* A2：git 读不到 ⇒ 丢代码动作 + 禁止提交 */
  const v2 = dataRepo({ lintBad: true });
  const r2 = await CO.runRound(runOpts(v2, {
    probe: true,
    run: ((inner) => (cmd, args, opts) => {
      const sub = args && args[0] === "-c" ? args[2] : (args || [])[0];
      if (cmd === "git" && sub === "status") return { code: 128, out: "fatal: detected dubious ownership" };
      return inner(cmd, args, opts);
    })(v2.run),
    autoCommit: true
  }));
  chk("★ A2：git 读不到 ⇒ gitUsable=false、**丢弃全部 code/agent 动作**、不提交",
    r2.gitUsable === false && r2.droppedGitUnsafe.length > 0 && r2.git.committed === false,
    "dropped=" + JSON.stringify(r2.droppedGitUnsafe) + " phase=" + r2.phase);
  chk("★ A2：git 读不到时**一次 `git add` 都没发生**（不会把你的未提交工作卷进提交）",
    !v2.run.addedPaths() && !v2.run.calls.some(c => c.cmd === "git" && (c.args[0] === "-c" ? c.args[2] : c.args[0]) === "add"));

  /* A3：健康驱动动作，没有可重取的 health ⇒ 不执行；有 ⇒ 执行 */
  const healthWarn = { level: "warn", headline: "板块沿用旧份", items: [{ level: "warn", text: "板块资金流本次未取到（东财接口限流/改版）" }] };
  const v3 = dataRepo({});
  const r3 = await CO.runRound(runOpts(v3, { focus: ["data"], health: healthWarn }));
  chk("★ A3：没有 fetchHealth ⇒ 健康驱动动作被剔除、不执行（避免「必然判失败」）",
    r3.droppedFreshHealth.indexOf("data.chain-step") >= 0 &&
    !r3.executed.some(x => x.action === "data.chain-step" && x.status === "ok"),
    JSON.stringify(r3.droppedFreshHealth));
  const v3b = dataRepo({});
  const r3b = await CO.runRound(runOpts(v3b, {
    focus: ["data"], health: healthWarn, fetchHealth: async () => ({ level: "ok", headline: "正常", items: [] })
  }));
  chk("★ A3：给了可重取的 health ⇒ 健康驱动动作被执行，且 healthRefreshed=true",
    r3b.healthRefreshed === true && r3b.executed.some(x => x.action === "data.chain-step" && x.status === "ok"),
    "refreshed=" + r3b.healthRefreshed + " exec=" + JSON.stringify(r3b.executed.map(x => x.action + ":" + x.status)));

  /* A5：提交清单必须在门禁跑完之后再取 */
  const v5 = dataRepo({ gateWritesReport: true, products: true });
  /* 让 agent 动作改一个文件（模拟外部 agent 改代码），再让门禁额外写一个报告 */
  const r5 = await CO.runRound(runOpts(v5, {
    focus: ["data"], autoCommit: true, probe: false,
    run: ((inner) => (cmd, args, opts) => {
      if ((args || []).join(" ").indexOf("history_backfill.js") >= 0) {
        v5.fx._files["src/agent_touched.js"] = "// agent 改的";      /* 制造 code 改动 */
        v5.fx._files[HF("20260924")] = snap(0, 0, 4);
        return { code: 0, out: "[flow-gap] 已补齐" };
      }
      return inner(cmd, args, opts);
    })(v5.run)
  }));
  chk("★ A5：提交清单在**门禁跑完之后**重取 ⇒ 门禁自己写的报告也进了提交",
    r5.git.committed === true && Array.isArray(v5.run.addedPaths()) &&
    v5.run.addedPaths().some(p => /结构体检报告\.md$/.test(p)) &&
    v5.run.addedPaths().some(p => /agent_touched\.js$/.test(p)),
    "added=" + JSON.stringify(v5.run.addedPaths()));
  chk("★ A5：提交后门禁写的报告与 agent 改的文件都已入库，不再残留脏文件", (() => {
    const d = v5.run.dirtyNow();
    /* `data/loop_log.json` 仍会"脏"：台账是在**提交之后**写的（它是运行期状态、
     * 真实仓库里被 .gitignore 覆盖，所以不影响）。这里只看 A5 那两个文件。 */
    return !d.some(p => /结构体检报告/.test(p)) && !d.some(p => /agent_touched/.test(p));
  })(), JSON.stringify(v5.run.dirtyNow()));

  const vA3 = dataRepo({});
  const rA3 = await CO.runRound(runOpts(vA3, {
    health: healthWarn, fetchHealth: async () => null, autoCommit: true,
    run: ((inner) => (cmd, args, opts) => {
      if ((args || []).join(" ").indexOf("history_backfill.js") >= 0) {
        vA3.fx._files["src/agent_touched.js"] = "// agent 改的";
        vA3.fx._files[HF("20260924")] = snap(0, 0, 4);
        return { code: 0, out: "[flow-gap] 已补齐" };
      }
      return inner(cmd, args, opts);
    })(vA3.run)
  }));
  chk("★ A3 残留：健康面重取失败（返回 null）时，代码改动**没有被回滚**",
    rA3.git.reverted === false && rA3.dataUnverified === true &&
    (rA3.phase === "committed" || rA3.phase === "verified"),
    "phase=" + rA3.phase + " reverted=" + rA3.git.reverted + " dataUnverified=" + rA3.dataUnverified);
  chk("★ A3 残留：代码侧要通过全门才会走到这一步（verify 分档字段存在）",
    rA3.verify && rA3.verify.codeOk === true && rA3.verify.dataOk === false,
    "codeOk=" + (rA3.verify && rA3.verify.codeOk) + " dataOk=" + (rA3.verify && rA3.verify.dataOk));

  /* ★ A2 残留：git 轮首正常、动作后读不到 ⇒ 不许静默放过 */
  const vA2b = dataRepo({});
  let statusCalls = 0;
  const runA2b = (cmd, args, opts) => {
    const sub = args && args[0] === "-c" ? args[2] : (args || [])[0];
    if (cmd === "git" && sub === "status") {
      statusCalls++;
      if (statusCalls > 1) return { code: 128, out: "fatal: index.lock 存在" };
    }
    return vA2b.run(cmd, args, opts);
  };
  const rA2b = await CO.runRound(runOpts(vA2b, { focus: ["data"], autoCommit: true, run: runA2b }));
  chk("★ A2 残留：git 中途读不到 ⇒ 记 `unsafe`、needsHuman、**不提交**",
    rA2b.phase === "unsafe" && rA2b.needsHuman === true && rA2b.git.committed === false,
    "phase=" + rA2b.phase + " calls=" + statusCalls);
  chk("★ A2 残留：状态未知时仍然**跑了全门**（否则就是静默放过）",
    vA2b.run.calls.some(c => /npm run check/.test(c.cmd)));
  chk("★ A2 残留：unsafe 轮**一次 git add 都没发生**", !vA2b.run.addedPaths());

  /* ★ 复核者"可疑未确证"第 2 条：数据根在仓库内且**未被 .gitignore 覆盖** ⇒ 台账/证据包每轮都把树弄脏
   *   ⇒ 下一轮 R2 禁用代码动作（自伤，且台账看着"很干净"）。现在轮首把它点出来。
   *   默认夹具的 `check-ignore` 返回 0（= 被忽略，与真仓库的 data/ 一致）⇒ 不该报警。 */
  const vDD = dataRepo({});
  const rDD = await CO.runRound(runOpts(vDD, { focus: ["data"] }));
  chk("数据根被 .gitignore 覆盖时不报警（真仓库的 data/ 就是这种情况）", rDD.dataDirInRepo === false);
  const vDD2 = dataRepo({});
  const rDD2 = await CO.runRound(runOpts(vDD2, {
    focus: ["data"],
    run: ((inner) => (cmd, args, opts) => {
      if (cmd === "git" && (args || [])[0] === "check-ignore") return { code: 1, out: "" };   /* 1 = 没被忽略 */
      return inner(cmd, args, opts);
    })(vDD2.run)
  }));
  chk("★ 数据根在仓库内且未被忽略 ⇒ dataDirInRepo=true（把静默自伤变成看得见的一句）",
    rDD2.dataDirInRepo === true);

  /* A7：计划为空但有 blocker ⇒ blocked（不是收敛），且 stop 仍为真 */
  const v7 = dataRepo({});
  const r7 = await CO.runRound(runOpts(v7, { focus: ["data"], skip: ["data.flow-gap"] }));
  chk("★ A7：有 blocker 但无可用动作 ⇒ phase=\"blocked\"、converged=false、stop=true",
    r7.phase === "blocked" && r7.converged === false && r7.stop === true && r7.counts.blocker > 0,
    r7.phase + " blocker=" + r7.counts.blocker);
  const v7b = vcs({}, null);
  const r7b = await CO.runRound(runOpts(v7b, { steps: [], now: NOW, focus: [] }));
  chk("★ A7：真的没事可做时才叫 noop/converged", r7b.phase === "noop" && r7b.converged === true, r7b.phase);
  chk("★ A7：源码里 converged 必须同时要求无 blocker（不再只是 `plan.length===0`）",
    /converged = plan\.length === 0 && diag\.counts\.blocker === 0/.test(fsReal.readFileSync(P("src", "core", "loop_core.js"), "utf8")));

  /* ★ N1（复核者实跑抓到的高危残留）：计划**非空**但动作全被闸门挡下时，旧逻辑只记 `deferred`
   *   ⇒ 仍有 blocker 也以退出码 0 上报 ⇒ 门禁红了之后每轮都"绿"、永远不修。
   *   ⚠ 我上一版这条测试断言的正是旧的（错的）`deferred` —— 那是在**固化 bug**，已改。 */
  const v11 = dataRepo({ lintBad: true });
  const r11 = await CO.runRound(runOpts(v11, { focus: ["gate"], probe: true }));
  chk("★ N1：动作全被闸门挡下 **且仍有 blocker** ⇒ `blocked`（不是 deferred，cron 才不会永远绿）",
    r11.phase === "blocked" && r11.stop === true && r11.counts.blocker > 0 &&
    r11.executed.some(x => x.status === "deferred") && !r11.executed.some(x => x.status === "ok"),
    r11.phase + " blocker=" + r11.counts.blocker + " / " + JSON.stringify(r11.executed.map(x => x.status)));

  /* N1 的反面：**没有 blocker** 且动作只 pending ⇒ 那才是真正的 `deferred` */
  const seedsDef = {};
  seedsDef[HF("20260925")] = snap(0, 3, 4);          /* 0 缺失、3/4 搬移 ⇒ flow.carried(warn)，无 blocker */
  PROD.forEach(x => { seedsDef[x.p] = x.content; });
  const vDef = vcs(seedsDef, (cmd, sub, fx, a, line) => (line.indexOf("lint.js") >= 0 ? LINT_OK : null));
  const rDef = await CO.runRound(runOpts(vDef, { focus: ["data"] }));
  chk("★ N1 反面：无 blocker 且动作只 pending ⇒ 才是 `deferred`",
    rDef.phase === "deferred" && rDef.counts.blocker === 0 && rDef.stop === true,
    rDef.phase + " blocker=" + rDef.counts.blocker + " / " + JSON.stringify(rDef.executed.map(x => x.status)));

  /* ★ N2：代码侧过门、但数据侧踩了**硬判据** ⇒ dataHardFail=true（CLI 据此给退出码 1） */
  const vHD = dataRepo({});
  const rHD = await CO.runRound(runOpts(vHD, {
    focus: ["data"], autoCommit: true,
    run: ((inner) => (cmd, args, opts) => {
      if ((args || []).join(" ").indexOf("history_backfill.js") >= 0) {
        vHD.fx._files["src/agent_touched.js"] = "// 代码改动";
        vHD.fx._files[HF("20260924")] = snap(0, 0, 4);     /* 缺口补上了 */
        vHD.fx._files[HF("20260925")] = "{ 坏 JSON";        /* 但把另一天写坏了 ⇒ 冒出新的 blocker */
        return { code: 0, out: "[flow-gap] 已补齐" };
      }
      return inner(cmd, args, opts);
    })(vHD.run)
  }));
  chk("★ N2：代码过门但踩了数据硬判据 ⇒ dataHardFail=true、代码仍不回滚、phase=committed",
    rHD.dataHardFail === true && rHD.dataUnverified === true && rHD.git.reverted === false &&
    (rHD.phase === "committed" || rHD.phase === "verified"),
    rHD.phase + " hardFail=" + rHD.dataHardFail + " reverted=" + rHD.git.reverted);

  /* A13：损坏台账必须留证改名，不能静默当空台账被覆盖 */
  const v13 = vcs({});
  v13.fx._files[CO.ledgerPath(DIR)] = "{ 这不是 JSON";
  const led13 = CO.loadLedger(DIR, { fs: v13.fx });
  chk("★ A13：损坏台账被改名为 .corrupt-* 留证（不再静默丢失历史）",
    led13.rounds.length === 0 && !!led13.quarantined && /\.corrupt-/.test(led13.quarantined) &&
    v13.fx._files[CO.ledgerPath(DIR)] == null);
  chk("★ A13：正常台账正常读（回归）", CO.loadLedger(DIR, { fs: memFs([{ p: CO.ledgerPath(DIR), content: JSON.stringify({ version: 1, rounds: [{ n: 1 }] }) }]) }).rounds.length === 1);

  /* A14：台账写失败必须进结果 */
  const v14 = dataRepo({});
  const brokenFs = Object.assign({}, v14.fx, {
    writeFileSync: () => { throw new Error("磁盘满"); },
    renameSync: () => { throw new Error("磁盘满"); }
  });
  const r14 = await CO.runRound(runOpts(v14, { focus: ["data"], fs: brokenFs }));
  chk("★ A14：台账写失败 ⇒ result.ledger.ok=false 且带原因（`--json` 下也看得见）",
    r14.ledger && r14.ledger.ok === false && /磁盘满/.test(r14.ledger.error));
  const v14b = dataRepo({ mutate: true });
  const r14b = await CO.runRound(runOpts(v14b, { focus: ["data"] }));
  chk("A14：台账写成 ⇒ result.ledger.ok=true", r14b.ledger && r14b.ledger.ok === true);

  /* 台账保留上限 + .tmp 改名 */
  const lf = memFs([]);
  CO.saveLedger(DIR, { version: 1, rounds: new Array(CO.LEDGER_CAP + 30).fill(0).map((_, i) => ({ n: i + 1 })) }, { fs: lf });
  chk("★ 台账按上限截断（只留最近 " + CO.LEDGER_CAP + " 轮），先写 .tmp 再改名",
    CO.loadLedger(DIR, { fs: lf }).rounds.length === CO.LEDGER_CAP && lf._files[CO.ledgerPath(DIR) + ".tmp"] == null);

  /* A11：runLoop 命中 stop 即结束 */
  const vLoop = vcs({}, null);
  const outLoop = await CO.runLoop(runOpts(vLoop, { steps: [], now: NOW, focus: [], rounds: 5 }));
  chk("★ A11：runLoop 在 stop 轮提前结束（不做无用的后几轮）", outLoop.length === 1 && outLoop[0].stop === true, String(outLoop.length) + " 轮");

  /* =========================================================================
   * 12. CLI 表面（★ A12：取值也要进白名单；A17.6：人工命令要真的打印）
   * ======================================================================= */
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

  chk("★ N35：**八个**环路套件必须同时登记在 `npm run check` 与 `deploy/ci.sh`，且**几个新套件的断言站点不得低于实测**（**断言站点**：regressions 98 / report 126 / cli 24 / ledger_facts 60 / cleanup 25 —— ⚠ 这是 `chk(` 出现次数，与套件打印的**运行期项数**不是一回事：一个 `chk(` 可以带两个 detail 回调）。⚠ 本守卫**自己还没进棘轮基线**（本文件基线 73、现在 74）⇒ 删掉它不会报；记基线要 `constraints --update` / `assert-counts --update`（按红线先问人）",
    (() => { const PK = require(P("package.json")), CI = fsReal.readFileSync(P("deploy", "ci.sh"), "utf8"), CHK = String(PK.scripts.check), sites = f => (fsReal.readFileSync(P("test", f), "utf8").match(/chk\(/g) || []).length; return ["test_loop.js", "test_loop_safety.js", "test_loop_regressions.js", "test_loop_report.js", "test_loop_cli.js", "test_loop_ledger_facts.js", "test_loop_cleanup.js", "test_loop_docs.js"].every(f => CHK.indexOf(f) >= 0 && CI.indexOf(f) >= 0) && sites("test_loop_regressions.js") >= 98 && sites("test_loop_report.js") >= 126 && sites("test_loop_cli.js") >= 24 && sites("test_loop_ledger_facts.js") >= 60 && sites("test_loop_cleanup.js") >= 25; })());
  H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
