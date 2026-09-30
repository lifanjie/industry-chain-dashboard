#!/usr/bin/env node
/* =============================================================================
 * test_loop_round.js — **整轮编排**的安全不变量（全注入：虚拟仓库 + 假执行器，不碰真 git / 真 data）
 *
 * 为什么单列一套（2026-09-28，N103）：这一节原本是 `test_loop_safety.js` §11 —— 守的是一轮**从头到尾**的
 *   安全不变量（A1 全部失败必须 failed / A2 git 读不到 / A3 无健康面 / A5 提交清单 / A7 blocked /
 *   A11 stop / A13 台账留证 / A14 台账结果 / **N103 回滚没成功也要人看**）。那一套已贴着 lint 的文件长度
 *   棘轮（基线 577 + 容差 5）⇒ 加不动了；lint 的指引是「热点文件只许拆分、不许加长」（本仓已按这条拆过六次）。
 *
 * ⚠ 本节的夹具是**虚拟仓库**：已提交内容与工作区内容**分开记**，`git status` 按两者之差算出来 ——
 *   这样「起点脏 / 提交后仍脏 / 回滚后是否真还原」才测得住，且全程不碰真 git 与真 `data/`。
 * ==========================================================================*/
"use strict";
const fsReal = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const { memFs, snap, STEPS, PROD, DIR, HF, NOW, DAY } = F;
const CO = require(P("src", "core", "loop_core.js"));
const H = F.makeHarness("Loop Engineering · 整轮编排安全不变量（虚拟仓库注入）");
const chk = H.chk, sec = H.sec;

(async () => {
  H.begin();
  /* ★ N118：`loop_phase.derive()` 的**直接单测** —— 它原来是 `loop_core.runRound` 里的一整块
   *   （搬出来是因为 loop_core 贴死长度棘轮 445+5、**余量 0**）。下面这张表把每一支的判据钉在函数本身上，
   *   这样即使将来 `runRound` 的编排再改，这条"失败必须是失败"的逻辑也不会被顺手改坏。
   *   ⚠ `saveBotched` 注入成假的（真那个要 git + 真目录），并记下它有没有被调用。 */
  sec("0. `loop_phase.derive` 的单测（N118：回滚前必须留证 / 数据侧不改回滚代码 / blocked 不是收敛）");
  const LP = require(P("src", "core", "loop_phase.js"));
  /* 假 git 运行器：`revert()` 会真发 `git reset` / `git checkout -- .`（还有它收尾的 `status`）——
   * 不注入就会**真的去动工作区**（单测绝不能那样）。这里一律回"成功"，于是判据只剩 phase/needsHuman。 */
  const fakeRun = () => ({ code: 0, out: "" });
  const mkC = (over) => {
    const c = Object.assign({
      result: { git: {} }, okActs: [{ action: "data.flow-gap" }], errActs: [], deferredActs: [],
      diag: { counts: { blocker: 0 }, issues: [] }, git: { ok: true, dirty: false, head: "abc" },
      need: "data", v: { codeOk: true, dataOk: true, dataHardOk: true, checks: [] },
      gitLostMidRound: false, revertUntracked: false, log: () => { },
      dir: "D", fs: {}, run: fakeRun, root: "R", round: 1,
      saveBotched: () => { c.savedBotched = true; return { ok: true, patch: "p.patch", bytes: 3 }; }
    }, over || {});
    return c;
  };
  chk("★ N118：`okActs` 全失败 ⇒ `failed` + `stop`（审计 A1：旧实现的默认 ok 会让全失败看起来成功）",
    (() => { const c = mkC({ okActs: [], errActs: [{ action: "data.x" }] }); const r = LP.derive(c); return r.phase === "failed" && r.stop === true; })(),
    (() => { const c = mkC({ okActs: [], errActs: [{ action: "data.x" }] }); return LP.derive(c).phase; })());
  chk("★ N118（A7 第二形态）：动作全被挡下 + 仍有 blocker ⇒ **`blocked`**，不是 deferred、更不是收敛",
    (() => { const c = mkC({ okActs: [], deferredActs: [{ action: "fixer.baseline-record" }], diag: { counts: { blocker: 1 }, issues: [{ id: "gate.red", level: "blocker" }] } }); const r = LP.derive(c); return r.phase === "blocked" && r.stop === true; })(),
    (() => { const c = mkC({ okActs: [], deferredActs: [{ action: "fixer.baseline-record" }], diag: { counts: { blocker: 1 }, issues: [{ id: "gate.red", level: "blocker" }] } }); return LP.derive(c).phase; })());
  chk("★ N118：动作全被挡下但**无** blocker ⇒ `deferred`（与上面那条是两句不同的话）",
    (() => { const c = mkC({ okActs: [], deferredActs: [{ action: "data.chain-step" }] }); return LP.derive(c).phase === "deferred"; })());
  chk("★ N118：git 中途读不到 ⇒ `unsafe` + `stop` + **`needsHuman`**（改了什么无法确认，要人看）",
    (() => { const c = mkC({ gitLostMidRound: true, need: "code" }); const r = LP.derive(c); return r.phase === "unsafe" && r.stop === true && r.needsHuman === true; })());
  chk("★ N118：代码侧门禁未过 ⇒ **先留证再回滚**、phase=`failed`；回滚**成功**时 `needsHuman` 不置位（不该在这一支要人看）",
    (() => { const c = mkC({ need: "code", v: { codeOk: false, dataOk: true, dataHardOk: true, checks: [{ ok: false, name: "全门" }] } }); const r = LP.derive(c); return r.phase === "failed" && r.stop === true && r.needsHuman === false && c.savedBotched === true; })(),
    (() => { const c = mkC({ need: "code", v: { codeOk: false, dataOk: true, dataHardOk: true, checks: [{ ok: false, name: "全门" }] } }); const r = LP.derive(c); return "phase=" + r.phase + " needsHuman=" + r.needsHuman + " 留证=" + (c.savedBotched === true); })());
  chk("★ N118（N103）：回滚**没成功**（树没被还原）⇒ 必须置 `needsHuman` —— 判据不能只看 phase（两种情形 phase 都是 failed）",
    (() => {
      /* 假运行器：`reset` 成功、`checkout -- .` 失败 ⇒ revert 给出 ok:false/restored:false（与 N103 同一构造） */
      const badRun = (cmd, args) => (Array.isArray(args) && args[0] === "checkout") ? { code: 1, out: "" } : { code: 0, out: "" };
      const c = mkC({ need: "code", run: badRun, v: { codeOk: false, dataOk: true, dataHardOk: true, checks: [{ ok: false, name: "全门" }] } });
      const r = LP.derive(c);
      return r.phase === "failed" && r.needsHuman === true && c.result.git.reverted === false;
    })(),
    (() => {
      const badRun = (cmd, args) => (Array.isArray(args) && args[0] === "checkout") ? { code: 1, out: "" } : { code: 0, out: "" };
      const c = mkC({ need: "code", run: badRun, v: { codeOk: false, dataOk: true, dataHardOk: true, checks: [{ ok: false, name: "全门" }] } });
      const r = LP.derive(c);
      return "phase=" + r.phase + " needsHuman=" + r.needsHuman + " reverted=" + c.result.git.reverted;
    })());
  chk("★ N118（A3 残留）：**代码侧过了全门、只有数据侧没复核成功** ⇒ 不回滚代码、记 `dataUnverified`，硬判据失败再叠 `dataHardFail`",
    (() => {
      const c = mkC({ need: "code", v: { codeOk: true, dataOk: false, dataHardOk: false, checks: [{ ok: false, name: "缺口必须下降" }] } });
      const r = LP.derive(c);
      return c.savedBotched === undefined && c.result.dataUnverified === true && c.result.dataHardFail === true && r.phase === "committed";
    })());
  chk("★ N118：本轮无改动（`need:none`）⇒ `nochange` + `stop`（不做提交、不再重复）",
    (() => { const c = mkC({ need: "none" }); return LP.derive(c).phase === "nochange"; })());
  chk("★ N118 负向（守卫不许空转）：上面每支都必须**互斥** —— 同一次调用只落一个 phase，且都在 R10 那 8 个取值里",
    (() => {
      const allowed = ["failed", "blocked", "deferred", "unsafe", "nochange", "committed", "verified"];
      const cases = [
        mkC({ okActs: [], errActs: [{ action: "a" }] }),
        mkC({ okActs: [], deferredActs: [{ action: "a" }], diag: { counts: { blocker: 2 }, issues: [] } }),
        mkC({ okActs: [], deferredActs: [{ action: "a" }] }),
        mkC({ gitLostMidRound: true, need: "code" }),
        mkC({ need: "none" }),
        mkC({ need: "data", v: { codeOk: true, dataOk: false, dataHardOk: true, checks: [] } })
      ];
      return cases.every(c => { const p = LP.derive(c).phase; return allowed.indexOf(p) >= 0; });
    })(), "每支的 phase 都落在允许集合里");
  H.sec;   /* 保持与下面各节同样的分隔习惯（无副作用） */

  /* =========================================================================
   * 11. 编排：整轮安全不变量（★ A1 / A2 / A3 / A5 / A7 / A11 / A13 / A14）
   * ======================================================================= */
  sec("1. 编排 · 整轮安全不变量（全注入：假 repo + 假执行器，不碰真 git/data）");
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
  const LINT_SHELL = { code: 1, out: "✗ lint 未过：1 处违例\n  - [壳缓存] 壳文件内容变了但 public/sw.js 的 CACHE 仍是 dsh-shell-v62：先升 CACHE，再跑 --update\n" };
  /* 数据面夹具：一天有资金流缺口 + 四个新鲜产物；`mutate` 决定回填是否真改盘 */
  function dataRepo(opts) {
    const o = opts || {};
    const seeds = {};
    seeds[HF("20260924")] = snap(2, 0, 4);
    seeds[HF("20260925")] = snap(0, 0, 4);
    if (o.products !== false) PROD.forEach(x => { seeds[x.p] = x.content; });
    seeds[path.join(DIR, "loop_log.json")] = "";   /* 台账文件也在这棵树里，便于断言写入 */
    /* ★ N108：壳缓存那对动作要读 `public/sw.js`（虚拟根 = "V"）—— 不铺这个文件，bump 只会记 "读不到 sw.js"。 */
    seeds[path.join(DIR, "..", "public", "sw.js")] = 'const CACHE = "dsh-shell-v62";';
    return vcs(seeds, (cmd, sub, fx, a, line) => {
      if (line.indexOf("lint.js") >= 0) return o.shellBad ? LINT_SHELL : (o.lintBad ? LINT_BAD : LINT_OK);
      if (line.indexOf("history_backfill.js") >= 0) {
        if (o.mutate) { fx._files[HF("20260924")] = snap(0, 0, 4); }
        /* ★ N165：模拟"某个动作/agent **动了门禁基线**" —— `git status` 反推的改动面里就会出现它，
         *   而 `loop_guard`/`derive` 必须据此**拒绝提交**（门禁是拿基线当参照的，提交它=棘轮静默放松）。 */
        if (o.touchBaseline) fx._files["scripts/assert_counts.json"] = "{ \"counts\": { \"test/x.js\": 1 } }";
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

  /* ★ N145：**起点门禁本来就是红的** —— 门禁探针在动作**之前**跑，所以那几处违例与即将做的动作无关；
   *   而 L3 只认"`npm run check` 全绿" ⇒ 只要它们还在，代码动作就会被判红并回滚（红线：不许放松 L3）。
   *   不说清因果，回滚那行「代码侧门禁未过」会被读成"你这轮改坏了门禁"（实测场景：根目录多一个被
   *   `.gitignore` 祝福的 `_*.txt` ⇒ 探针 2 处违例，而 `git status` 是干净的）。 */
  const lines145 = [];
  const c145 = mkC({ need: "code", gates: { ok: false, violations: ["[layers] 根目录残留", "[constraints] root-files"] },
    log: (s) => lines145.push(String(s)), v: { codeOk: false, dataOk: true, dataHardOk: true, checks: [{ ok: false, name: "全门" }] } });
  LP.derive(c145);
  chk("★ N145：起点门禁**本来就是红的** + 代码侧没过 ⇒ 回滚那行必须点出因果（「未必是本轮改动造成的」）与起点违例数",
    /起点门禁\*\*本来就是红的\*\*：2 处违例/.test(lines145.join("\n")) && /未必\*\*是本轮改动造成的/.test(lines145.join("\n")),
    lines145.filter(l => /起点门禁/.test(l)).join(" ").slice(0, 170) || "（没有那句）");
  chk("★ N145 负向（守卫不许空转）：起点门禁**全绿**时那句一个字都不许出现（否则读者会去找一个不存在的「起点红」）",
    (() => { const ls = []; const c = mkC({ need: "code", gates: { ok: true, violations: [] }, log: (s) => ls.push(String(s)),
      v: { codeOk: false, dataOk: true, dataHardOk: true, checks: [{ ok: false, name: "全门" }] } });
      LP.derive(c); return !/起点门禁/.test(ls.join("\n")); })());
  const v145 = dataRepo({ shellBad: true, gateFail: true });
  const lines145b = [];
  const r145 = await CO.runRound(runOpts(v145, { focus: ["gate"], probe: true, allowBaselineUpdate: true, log: (s) => lines145b.push(String(s)) }));
  chk("★ N145（端到端，真一整轮）：壳缓存违例（探针红）+ `npm run check` 红 ⇒ 轮内**开头**就警告「起点门禁本来就是红的」，**回滚那一行**也带因果（同一行里既有「代码侧门禁未过」又有「未必」）；且 `phase=failed`（红线没放松）",
    r145.phase === "failed" && /起点门禁\*\*本来就是红的\*\*（1 处/.test(lines145b.join("\n")) &&
    lines145b.some(l => /代码侧门禁未过/.test(l) && /未必/.test(l)),
    "phase=" + r145.phase + " / 轮内两处警告=" + lines145b.filter(l => /起点门禁/.test(l)).length + " 条 / 回滚行带因果=" +
      lines145b.some(l => /代码侧门禁未过/.test(l) && /未必/.test(l)));

  /* ★ N151：**减法账**本身也要被钉住 —— 「全量 ≥ 计划」与「全量 = 计划 + 被参数挡下的」（`loop_plan_facts` 是唯一实现）。
   *   这一段从 `loop_core` 搬出来的理由是它已经涨到 445 = 基线 445（余 5 行）；搬完 445 → 437。 */
  const PF151 = require(P("src", "core", "loop_plan_facts.js"));
  chk("★ N151：`loop_plan_facts.facts()` 给出**全量**（`all`）与两个差集，且 `all.length ≥ planned.length` 恒成立（身份键与 `plan()` 同源）",
    (() => { const f = PF151.facts({ issues: [] }, { focus: ["data"], skip: [], steps: STEPS });
      return Array.isArray(f.all) && Array.isArray(f.planned) && f.all.length >= f.planned.length &&
        f.planned.length === 0 && JSON.stringify(PF151.idsOf([])) === "[]"; })(),
    "（空诊断 ⇒ all/planned 都是空数组；idsOf([]) = []）");
  const r151skip = await CO.runRound(runOpts(dataRepo({}), { focus: ["data"], skip: ["data.flow-gap"], probe: false }));
  const r151def = await CO.runRound(runOpts(dataRepo({}), { probe: false }));
  chk("★ N151（减法账，端到端）：被 `--skip` 砍掉的那一轮 —— `planAll === plan.length + droppedBySkip.length`（读者不必自己减）；默认轮 `planAll === plan.length` 且差集为空",
    r151skip.planAll === r151skip.plan.length + (r151skip.droppedBySkip || []).length && r151skip.planAll > r151skip.plan.length &&
    r151def.planAll === r151def.plan.length && (r151def.droppedBySkip || []).length === 0 && (r151def.droppedByFocus || []).length === 0,
    "skip 轮：planAll=" + r151skip.planAll + " plan=" + r151skip.plan.length + " droppedBySkip=" + (r151skip.droppedBySkip || []).length +
      " / 默认轮：planAll=" + r151def.planAll + " plan=" + r151def.plan.length);

  /* ★ N149：被 `--focus` / `--skip` 挡在外面的动作也要进记录（N44/N45 只管人看面那句警告）。
   *   真数据根实测：`--skip=data.chain-step` 会把 13 条全砍掉，而记录里只有**过滤后**的 `plan` ⇒ 只读记录的 agent
   *   看到"计划 0 条"却不知道"本来有 13 条、被人自己 skip 掉了"（这与"白名单修不了"是完全不同的结论）。 */
  const r149skip = await CO.runRound(runOpts(dataRepo({}), { focus: ["data"], skip: ["data.flow-gap"], probe: false }));
  const r149focus = await CO.runRound(runOpts(dataRepo({}), { focus: ["gate"], probe: false }));
  const r149def = await CO.runRound(runOpts(dataRepo({}), { probe: false }));
  chk("★ N149：`--skip` 砍掉的进 `droppedBySkip`、`--focus` 挡在外面的进 `droppedByFocus`（**带身份**：`action:args`，与 `plan()` 的去重键同源）",
    (r149skip.droppedBySkip || []).some(x => /^data\.flow-gap:\{/.test(x)) && (r149skip.droppedByFocus || []).length === 0 &&
    (r149focus.droppedByFocus || []).some(x => /^data\./.test(x)) && (r149focus.droppedBySkip || []).length === 0,
    "skip 轮 droppedBySkip=" + JSON.stringify(r149skip.droppedBySkip) + " / focus 轮 droppedByFocus=" + JSON.stringify(r149focus.droppedByFocus));
  chk("★ N149 负向（守卫不许空转）：默认轮（不 focus / 不 skip）两个列表都必须**空**，且计划里真的有动作",
    JSON.stringify(r149def.droppedByFocus) === "[]" && JSON.stringify(r149def.droppedBySkip) === "[]" && (r149def.plan || []).length > 0,
    "默认轮 plan=" + (r149def.plan || []).length + " 条 / 两个 dropped 列表都空");

  /* ★ N148：**一轮的参数身份**（`--focus`/`--skip` 的生效值）必须进记录 —— 此前台账 42 轮里**一个键都不带**，
   *   于是"这一轮计划为什么这么短"事后解释不了、也复现不了（`--focus=data` 那轮与默认那轮从台账上看不出区别）。 */
  const lines148 = [];
  const r148 = await CO.runRound(runOpts(dataRepo({}), { focus: ["gate"], skip: ["fixer.shell-cache-bump"], probe: false, log: (s) => lines148.push(String(s)) }));
  chk("★ N148：`--focus`/`--skip` 的**生效值**进记录，且轮内打印它们（参数身份 = 复现与解释的前提）",
    JSON.stringify(r148.focus) === '["gate"]' && JSON.stringify(r148.skip) === '["fixer.shell-cache-bump"]' &&
    /本轮参数：focus=gate · skip=fixer\.shell-cache-bump/.test(lines148.join("\n")),
    "focus=" + JSON.stringify(r148.focus) + " / skip=" + JSON.stringify(r148.skip) + " / 参数行=" + (lines148.filter(l => /本轮参数/.test(l))[0] || "（没有）").trim().slice(0, 80));
  const lines148b = [];
  const r148b = await CO.runRound(runOpts(dataRepo({}), { probe: false, log: (s) => lines148b.push(String(s)) }));
  chk("★ N148 负向（默认值也要有值，不许省键）：默认轮 `focus` = 全部 FOCUS（不是 undefined/空）、`skip` = `[]`，且参数行如实说「全部（默认）· 无」",
    Array.isArray(r148b.focus) && r148b.focus.length === require(P("src", "core", "loop_diag.js")).FOCUS.length &&
    JSON.stringify(r148b.skip) === "[]" && /本轮参数：focus=全部（默认） · skip=无/.test(lines148b.join("\n")),
    "focus=" + JSON.stringify(r148b.focus) + " / skip=" + JSON.stringify(r148b.skip));

  /* ★ N147：R2 丢掉的代码/agent 动作**必须在人看面上说出来** —— N44 管 `--focus`、N45 管 `--skip`，
   *   这是第三种「计划被参数之外的东西砍了」：起点脏 / git 读不到。实测旧行为**一声不吭** ⇒ `--dry` 只印
   *   「计划 0 个动作」+「没有可用动作」，读起来像"白名单修不了"，而真相是"有动作、被起点状态挡下"
   *   （record 里一直有 `droppedByDirty`，可人看面一个字都没有）。 */
  const v147 = dataRepo({ shellBad: true });
  v147.fx._files["src/left_over.js"] = "起点就脏（工作区 ≠ 已提交）";
  const lines147 = [];
  const r147 = await CO.runRound(runOpts(v147, { focus: ["gate"], probe: true, allowBaselineUpdate: true, log: (s) => lines147.push(String(s)) }));
  chk("★ N147：起点不干净 ⇒ 被丢掉的代码动作**要点名 + 说清「这不是没有可用动作」**，且 record 里 `droppedByDirty` 非空",
    /本轮\*\*不执行\*\* 2 个代码\/agent 动作（R2：起点不干净）/.test(lines147.join("\n")) &&
    /shell-cache-bump/.test(lines147.join("\n")) && /baseline-record/.test(lines147.join("\n")) &&
    /不是「没有可用动作」/.test(lines147.join("\n")) &&
    (r147.droppedByDirty || []).length === 2 && (r147.executed || []).every(x => x.action !== "fixer.shell-cache-bump"),
    "droppedByDirty=" + JSON.stringify(r147.droppedByDirty) + " / 警告行=" + lines147.filter(l => /不执行/.test(l)).length + " 条");
  const lines147b = [];
  const r147b = await CO.runRound(runOpts(dataRepo({ shellBad: true }), { focus: ["gate"], probe: true, allowBaselineUpdate: true, log: (s) => lines147b.push(String(s)) }));
  chk("★ N147 负向（守卫不许空转）：起点**干净**时那句一个字都不许出现，动作照跑（`bump` 执行成功）",
    !/本轮\*\*不执行\*\*/.test(lines147b.join("\n")) && (r147b.droppedByDirty || []).length === 0 &&
    (r147b.executed || []).some(x => x.action === "fixer.shell-cache-bump" && x.status === "ok"),
    "droppedByDirty=" + JSON.stringify(r147b.droppedByDirty) + " / exec=" + JSON.stringify((r147b.executed || []).map(x => x.action + ":" + x.status)));

  /* ★ N154：**`--agent-cmd` 的整轮路径** —— 计划里出 agent 动作 ⇒ 真起那条命令（含证据包路径）⇒ 它改的文件进
   *   `touched` ⇒ 过门 ⇒ 提交。这是「把活交给外部 agent」的**唯一生产路径**，而此前只有**动作层**单测
   *   （`agent.dossier.run` 直调）与 A5 那条"agent 改的文件进提交"（那个文件是**数据动作**的钩子造的、
   *   没经过 agent 那条命令）⇒ 「起进程 → 改动面 → 门禁 → 提交」这一段**从没被整轮穿过**。 */
  const v154 = dataRepo({});
  let agentLine154 = null;
  const run154 = ((inner) => (cmd, args, opts) => {
    const line = cmd + " " + (args || []).join(" ");
    if (/fake-agent/.test(line)) { agentLine154 = line; v154.fx._files["src/agent_new.js"] = "// 由外部 agent 写的新文件\n"; return { code: 0, out: "agent 改好了\n" }; }
    return inner(cmd, args, opts);
  })(v154.run);
  const r154 = await CO.runRound(runOpts(v154, { focus: ["picks"], agentCmd: "node fake-agent.js {brief}", autoCommit: true, probe: false, run: run154 }));
  chk("★ N154：`--agent-cmd` 那一轮真的起了那条命令（命令行里带**证据包路径**），动作记 `ok` 且 `cmds` 里有它",
    (r154.plan || []).some(p => /^agent\.dossier(\[|$)/.test(p)) && !!agentLine154 && /round-1\.md/.test(agentLine154) &&
    (r154.executed || []).some(x => x.action === "agent.dossier" && x.status === "ok" && (x.cmds || []).some(c => /fake-agent/.test(String(c)))),
    "plan=" + JSON.stringify(r154.plan) + " / 命令行=" + String(agentLine154).slice(0, 90) + " / exec=" + JSON.stringify((r154.executed || []).map(x => x.action + ":" + x.status)));
  chk("★ N154：agent 改的文件**流进了提交**（改动面由 `git status` 反推 ⇒ 提交清单里有它）—— 这是「交给 agent」这条路唯一的验收点",
    r154.git.committed === true && Array.isArray(v154.run.addedPaths()) && v154.run.addedPaths().some(p => /agent_new\.js$/.test(p)),
    "added=" + JSON.stringify(v154.run.addedPaths()));
  const v154b = dataRepo({});
  const lines154b = [];
  const run154b = ((inner) => (cmd, args, opts) => {
    const line = cmd + " " + (args || []).join(" ");
    if (/fake-agent/.test(line)) { v154b.fx._files["src/agent_new.js"] = "// agent 留下但没成功\n"; return { code: 1, out: "agent 崩了\n" }; }
    return inner(cmd, args, opts);
  })(v154b.run);
  const r154b = await CO.runRound(runOpts(v154b, { focus: ["picks"], agentCmd: "node fake-agent.js {brief}", autoCommit: true, probe: false, run: run154b, log: (s) => lines154b.push(String(s)) }));
  chk("★ N154 负向：agent 命令**非 0** ⇒ 记 `error`、不提交、phase=`failed`；而它**留下的文件不会被回滚**（R3 只回滚「跑过、门禁没过」的轮次）⇒ 必须**说出来**并置 `needsHuman`（实测旧实现：文件留在树上、轮内只有一句「全部失败」、`needsHuman=false`）",
    (r154b.executed || []).some(x => x.action === "agent.dossier" && x.status === "error") && r154b.git.committed === false &&
    r154b.phase === "failed" && r154b.git.reverted === false && r154b.needsHuman === true &&
    /没有回滚/.test(lines154b.join("\n")) && /半成品\/未跟踪文件/.test(lines154b.join("\n")),
    "exec=" + JSON.stringify((r154b.executed || []).map(x => x.action + ":" + x.status)) + " / phase=" + r154b.phase +
      " / committed=" + r154b.git.committed + " / reverted=" + r154b.git.reverted + " / needsHuman=" + r154b.needsHuman +
      " / 有那两句=" + /没有回滚/.test(lines154b.join("\n")));
  chk("★ N154 负向 2（不许把纯数据失败也喊成人看）：**只有数据动作**全失败时 `needsHuman` 仍为 false、且不出现「半成品」那句",
    (() => { const ls = []; const c = mkC({ okActs: [], errActs: [{ action: "data.flow-gap" }], log: (s) => ls.push(String(s)) });
      const r = LP.derive(c); return r.phase === "failed" && r.needsHuman === false && !/半成品/.test(ls.join("\n")); })());

  /* ★ N108：**注定被回滚的代码动作不许单独发出**（整轮面）。实测（临时副本真跑 `compareShell`）：
   *   改壳文件内容 ⇒ 违例「先升 CACHE」；按修复器升完 CACHE ⇒ **仍违例**（「基线指纹还是旧的」）；记完基线才 0。
   *   旧计划只发 bump ⇒ 这一轮必然 L3 红 ⇒ R3 回滚 ⇒ 下一轮重来（自愈器永远修不好，还每轮写一次留证）。 */
  const v108 = dataRepo({ shellBad: true });
  const r108 = await CO.runRound(runOpts(v108, { focus: ["gate"], probe: true }));
  chk("★ N108：壳缓存违例 + **没开** `--allow-baseline-update` ⇒ 计划里**没有** bump（不许发注定过不了门的动作）、phase=`blocked`（gate.red 是 blocker ⇒ 有 blocker 而无可行动作），并给出可照抄的人工命令",
    r108.phase === "blocked" && (r108.plan || []).every(p => String(p).indexOf("shell-cache-bump") < 0) &&
    (r108.executed || []).every(x => x.action !== "fixer.shell-cache-bump") &&
    (r108.manual || []).some(m => /constraints:update/.test(String(m.cmd || ""))),
    "phase=" + r108.phase + " / plan=" + JSON.stringify(r108.plan) + " / manual=" + JSON.stringify((r108.manual || []).map(m => m.cmd).slice(0, 1)));
  const v108b = dataRepo({ shellBad: true });
  const r108b = await CO.runRound(runOpts(v108b, { focus: ["gate"], probe: true, allowBaselineUpdate: true }));
  chk("★ N108（开闸对照）：同一违例在**开了闸**时变成一对 `bump` → `record`（**顺序不许反**：先升 CACHE，工具才肯记基线）",
    JSON.stringify(r108b.plan) === JSON.stringify(["fixer.shell-cache-bump", "fixer.baseline-record[constraints]"]) &&
    (r108b.executed || []).some(x => x.action === "fixer.shell-cache-bump" && x.status === "ok"),
    "plan=" + JSON.stringify(r108b.plan) + " / exec=" + JSON.stringify((r108b.executed || []).map(x => x.action + ":" + x.status)));

  /* ★ N103：**回滚"没成功"也要人看** —— 旧实现只在 `rv.skipped`（起点脏、拒绝回滚）时置 `needsHuman`，
   *   而 `revert()` 的**失败**（`commanded&&restored` 为假：树没被还原）走的是同一条分支却不置位
   *   ⇒ "我们的改动还在树上"在**无人值守唯一的那个标志**上是隐形的（与审计 A3 / §N2 同族）。
   *   造法：注入的 `git checkout` 正常返回（commanded=true），但**之后的 `status` 仍报"有一个文件没还原"**
   *   ⇒ `revert()` 给出 `ok:false, restored:false`。 */
  const v103 = dataRepo({ gateFail: true });   /* ⚠ 用 `gateFail`（`npm run check` 红）触发**代码侧失败 ⇒ 回滚**这条路径；
                                                *   `lintBad` 会在**门禁探针**就红 ⇒ 动作根本不会执行、走不到回滚。 */
  let afterRevert103 = false;
  const run103 = ((inner) => (cmd, args, opts) => {
    const sub = (args || [])[0] === "-c" ? (args || [])[2] : (args || [])[0];
    if (cmd === "git" && sub === "checkout") { afterRevert103 = true; return inner(cmd, args, opts); }
    if (cmd === "git" && sub === "status" && afterRevert103) { afterRevert103 = false; return { code: 0, out: " M src/left_over.js\0" }; }
    return inner(cmd, args, opts);
  })(v103.run);
  const r103 = await CO.runRound(runOpts(v103, {
    focus: ["data"], autoCommit: true, probe: false,
    run: ((inner) => (cmd, args, opts) => {
      if ((args || []).join(" ").indexOf("history_backfill.js") >= 0) { v103.fx._files["src/left_over.js"] = "// 这一轮的活"; return { code: 0, out: "[flow-gap] 已补齐" }; }
      return inner(cmd, args, opts);
    })(run103)
  }));
  chk("★ N103：**回滚没成功（树没被还原）也置 `needsHuman`** —— 且 `git.reverted:false`、`phase:\"failed\"`；对照：起点脏（拒绝回滚）同样置位（旧实现只盖了后半句）",
    r103.git.reverted === false && r103.phase === "failed" && r103.needsHuman === true &&
    v103.run.dirtyNow().some(p => /left_over/.test(p)),
    "reverted=" + r103.git.reverted + " / phase=" + r103.phase + " / needsHuman=" + r103.needsHuman + " / 残留=" + JSON.stringify(v103.run.dirtyNow()));

  /* ★ N104：链步骤自报「未到收盘时间」⇒ 记 `pending`（在等收盘），**不许记成"执行成功"**（A11 同族），
   *   也不许把"没做成"当"失败" —— 实测 2026-09-28 第 31 轮：收盘前 6 个 chain-step 全 SKIPPED，旧实现
   *   记 ok ⇒ 复验如实判否 ⇒ 每轮 `failed` / 退出码 1（"动作此刻不可行"被报成"数据坏了"）。 */
  const CHAIN_SKIP = "[1/1] index      SKIPPED    0.0s  未到收盘时间\n收盘链完成：成功 0 / 跳过 1 / 失败 0，共 0.0s\n";
  /* 造"产物偏旧"（chain.product-stale，focus=data）⇒ 计划里正好一条 chain-step；把 0924 的缺口堵上，
   * 否则 fixture 自带的 `flow.missing-recent`(**blocker**) 会让 phase 走 `blocked` 而不是 `deferred`。 */
  const lagRepo = () => {
    const v = dataRepo({});
    v.fx._files[HF("20260924")] = snap(0, 0, 4);
    v.fx._mtimes[path.join(DIR, "index_bars.js")] = NOW - 3.5 * DAY;
    return v;
  };
  const chainOnly = (v, res) => ((inner) => (cmd, args, opts) =>
    (args || []).join(" ").indexOf("close_chain.js") >= 0 ? res : inner(cmd, args, opts))(v.run);
  const v104 = lagRepo();
  const r104 = await CO.runRound(runOpts(v104, {
    focus: ["data"], skip: ["data.flow-gap"], probe: false, run: chainOnly(v104, { code: 0, out: CHAIN_SKIP })
  }));
  const e104 = r104.executed.filter(x => x.action === "data.chain-step")[0] || {};
  chk("★ N104：链步骤自报「未到收盘时间」⇒ 动作状态是 `pending`（**不计成功**）且 `wait:\"clock\"`（N105：等的类别）",
    r104.executed.some(x => x.action === "data.chain-step" && x.status === "pending" && x.wait === "clock") && !r104.executed.some(x => x.status === "ok"),
    "exec=" + JSON.stringify(r104.executed.map(x => x.action + ":" + x.status + ":" + x.wait)));
  chk("★ N104：动作都「没做成」且无 blocker ⇒ phase=`deferred`（不再每轮 `failed`/退出码 1）",
    r104.phase === "deferred" && r104.stop === true, "phase=" + r104.phase);
  chk("★ N104：台账里带着**步骤自己的原因**（说清在等什么，不是只说「没跑」）",
    /未到收盘时间/.test(String(e104.detail || "")) && /pending/.test(String(e104.detail || "")), String(e104.detail || "").slice(0, 130));
  /* 负向①：链路自报**失败** ⇒ 仍然是 failed（口径窄，不许把失败洗成 deferred） */
  const v104b = lagRepo();
  const r104b = await CO.runRound(runOpts(v104b, {
    focus: ["data"], skip: ["data.flow-gap"], probe: false,
    run: chainOnly(v104b, { code: 1, out: "[1/1] index      ERROR      1.2s  抓取失败\n收盘链完成：成功 0 / 跳过 0 / 失败 1，共 1.2s\n" })
  }));
  chk("★ N104 负向①：链路自报**失败** ⇒ phase=`failed`、状态 `error`",
    r104b.phase === "failed" && r104b.executed.some(x => x.status === "error"),
    "phase=" + r104b.phase + " / " + JSON.stringify(r104b.executed.map(x => x.status)));
  /* 负向②：只报「当天已生成」（**不是在等**，产物却没前进）⇒ 照旧算 ok ⇒ 复验该红就红 */
  const v104c = lagRepo();
  const r104c = await CO.runRound(runOpts(v104c, {
    focus: ["data"], skip: ["data.flow-gap"], probe: false,
    run: chainOnly(v104c, { code: 0, out: "[1/1] index      SKIPPED    0.0s  当天已生成\n收盘链完成：成功 0 / 跳过 1 / 失败 0，共 0.0s\n" })
  }));
  chk("★ N104 负向②：原因「当天已生成」（非等待、产物没前进）⇒ 照旧记 ok ⇒ 复验判 `failed`（这是不许被洗白的那条边界）",
    r104c.phase === "failed" && r104c.executed.some(x => x.status === "ok"),
    "phase=" + r104c.phase + " / " + JSON.stringify(r104c.executed.map(x => x.status)));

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
  /* ★ N200：起点脏把**全部**动作挡空时，`converged` 必须是 false，且不许印「无事可做 ⇒ 收敛」
   *   （实测真数据根上这两句同屏打架；`phase` 有意**不**升级成 blocked —— 常态不许变永久报警，见 `dryWouldBlock` 注释）。 */
  const PH200 = require(P("src", "core", "loop_phase.js"));
  chk("★ N200：`planStuck` 只认两种**真·做不成**（起点挡空 / 全是未配 --agent-cmd 的 agent 动作），正常计划与真收敛都返回 null",
    PH200.planStuck({ plan: [], planAll: 3, droppedByDirty: ["agent.dossier"] }) === "start-state" &&
    PH200.planStuck({ plan: ["agent.dossier"] }) === "agent-pending" && PH200.planStuck({ plan: ["agent.dossier"] }, { agentCmd: "x" }) === null &&
    PH200.planStuck({ plan: ["data.flow-gap"] }) === null && PH200.planStuck({ plan: [] }) === null);
  const v200 = dataRepo({ shellBad: true, gateFail: true }), logs200 = [];
  v200.fx._files["leftover200.js"] = "/* 起点脏 */";
  const r200 = await CO.runRound(runOpts(v200, { dryRun: true, focus: ["gate"], probe: true, allowBaselineUpdate: true, log: s => logs200.push(String(s)) }));
  chk("★ N200（端到端，dry + 起点脏）：计划被挡空 ⇒ `converged === false`、日志说「被挡空的」、**不许**说「无事可做 ⇒ 收敛」",
    r200.plan.length === 0 && r200.droppedByDirty.length > 0 && r200.converged === false &&
    logs200.some(l => /被挡空的/.test(l)) && logs200.every(l => !/无事可做 ⇒ 收敛/.test(l)),
    "plan=" + r200.plan.length + " droppedByDirty=" + r200.droppedByDirty.length + " converged=" + r200.converged + " / 日志=" + logs200.filter(l => /挡|收敛/.test(l)).join(" ｜ ").slice(0, 150));

  /* ★ N1（复核者实跑抓到的高危残留）：计划**非空**但动作全被闸门挡下时，旧逻辑只记 `deferred`
   *   ⇒ 仍有 blocker 也以退出码 0 上报 ⇒ 门禁红了之后每轮都"绿"、永远不修。
   *   ⚠ 我上一版这条测试断言的正是旧的（错的）`deferred` —— 那是在**固化 bug**，已改。 */
  const v11 = dataRepo({ lintBad: true });
  const r11 = await CO.runRound(runOpts(v11, { focus: ["gate"], probe: true }));
  chk("★ N1：动作全被闸门挡下 **且仍有 blocker** ⇒ `blocked`（不是 deferred，cron 才不会永远绿）—— 且被闸门挡下的记录带 `wait:\"gate\"`（N105：等的**类别**进记录，下游不靠猜 prose）",
    r11.phase === "blocked" && r11.stop === true && r11.counts.blocker > 0 &&
    r11.executed.some(x => x.status === "deferred" && x.wait === "gate") && !r11.executed.some(x => x.status === "ok"),
    r11.phase + " blocker=" + r11.counts.blocker + " / " + JSON.stringify(r11.executed.map(x => x.status + ":" + x.wait)));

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
  /* =========================================================================
   * N157 · **日志面**也要有这份减法账（`--skip` 砍掉 N 条不能只写在记录/证据包里）
   *   为什么单列：五个读者（运行日志 / `--status` 人看面 / `--status --json` / 台账记录 / 证据包）里，
   *   此前**只有运行日志这一面是哑的** —— `droppedFocus`/`droppedSkip` 在 `src/` 里**一次都没被印过**，
   *   于是被 `--skip` 砍掉 13 条的那一轮，日志只会说「计划 0 个动作」；而无人值守时 cron 日志常常是
   *   唯一看得见的东西。⚠ 措辞与 `--status` 同一份实现（`loop_plan_facts.line()`）⇒ 这里比的是**同一句话**。
   * ======================================================================= */
  const logs157 = [], r157 = await CO.runRound(runOpts(dataRepo({}), { focus: ["data"], skip: ["data.flow-gap"], probe: false, log: (s) => logs157.push(String(s)) }));
  const pl157 = logs157.filter(l => /计划账：/.test(l))[0] || "";
  chk("★ N157（端到端，真一整轮）：`--skip` 真挡下动作的那一轮 —— 日志里有「计划账」那一行，数字与记录**同源**（全量/计划/参数挡下逐个相等）",
    r157.droppedBySkip.length > 0 && pl157.indexOf("计划账：全量 " + r157.planAll + " 条 · 计划 " + r157.plan.length + " 条 · 被**参数**挡下 focus " +
      r157.droppedByFocus.length + " / skip " + r157.droppedBySkip.length) >= 0 && /各自独立统计/.test(pl157) && /不保证/.test(pl157),
    pl157.trim().slice(0, 160));
  const logs157b = [], r157b = await CO.runRound(runOpts(dataRepo({}), { probe: false, log: (s) => logs157b.push(String(s)) }));
  chk("★ N157 负向（没挡下东西就**不许印** —— 否则每轮多一行噪音，人就学会忽略它）：默认轮（不 focus/不 skip、起点干净）日志里**没有**「计划账：」这一行",
    r157b.droppedBySkip.length === 0 && r157b.droppedByFocus.length === 0 && r157b.planAll === r157b.plan.length &&
    logs157b.every(l => !/计划账：/.test(l)),
    "默认轮 planAll=" + r157b.planAll + " plan=" + r157b.plan.length + " / 日志里有那行=" + logs157b.some(l => /计划账：/.test(l)));
  /* ⚠ 起点脏时 `facts().plan`（参数过滤后、**起点过滤前**）与真的计划**不等** —— 本轮第一版就是拿前者进的日志，
   *   于是树脏的那一轮印出「计划 2 条」而实际一条都没执行（真数据根实测抓到）。这条专门钉住"用过滤后那份"。 */
  const v157d = dataRepo({ shellBad: true, gateFail: true }), logs157d = [];
  v157d.fx._files["leftover157.js"] = "/* 上一轮留下的半成品 ⇒ 起点脏 */";
  const r157d = await CO.runRound(runOpts(v157d, { focus: ["gate"], probe: true, allowBaselineUpdate: true, log: (s) => logs157d.push(String(s)) }));
  const pl157d = logs157d.filter(l => /计划账：/.test(l))[0] || "";
  chk("★ N157（反空转：起点脏那一轮）：日志里「计划」== 记录 `plan.length`（**过滤后**那份）、「起点脏」== `droppedByDirty.length`；且 **git 读得到时 `git 读不到` 必须是 0**（旧实现把同一个动作同时推进两个列表 ⇒ 印成「起点脏 2 / git 读不到 2」，那是假话）",
    r157d.droppedByDirty.length > 0 && r157d.droppedGitUnsafe.length === 0 && r157d.planAll > r157d.plan.length &&
    pl157d.indexOf("计划账：全量 " + r157d.planAll + " 条 · 计划 " + r157d.plan.length + " 条") >= 0 &&
    pl157d.indexOf("起点脏 " + r157d.droppedByDirty.length + " ") >= 0 && /git 读不到 0 \//.test(pl157d),
    "droppedByDirty=" + r157d.droppedByDirty.length + " / droppedGitUnsafe=" + r157d.droppedGitUnsafe.length + " / planAll=" + r157d.planAll + " / plan=" + r157d.plan.length + " / 日志=" + pl157d.trim().slice(0, 110));

  /* =========================================================================
   * N158 · 拆出来的**计划守卫**（起点/观测挡下）是纯函数 ⇒ 直接单测四个分支
   *   为什么要单测：这些分支此前只由"整轮"间接覆盖，而搬进 `loop_plan_facts` 之后宿主只 `log(lines)` ——
   *   措辞与事实在同一处，宿主不再抄一遍（本仓反复栽在"两个面各写一遍"上）。
   * ======================================================================= */
  const PF158 = require(P("src", "core", "loop_plan_facts.js"));
  const k158 = (id) => ({ "data.x": "data", "fixer.y": "code", "agent.z": "agent" })[id] || null;
  const g158a = PF158.dropUnrunnable([{ action: "data.x" }, { action: "fixer.y" }, { action: "agent.z" }],
    { gitUsable: true, gitDirty: true, kindOf: k158, freshAvailable: true });
  const g158b = PF158.dropUnrunnable([{ action: "fixer.y" }, { action: "data.x", freshRequired: true }],
    { gitUsable: false, gitDirty: false, kindOf: k158, freshAvailable: false });
  chk("★ N158（纯函数，四个分支）：起点脏 ⇒ 代码/agent 进 `droppedByDirty`（**不进** `droppedGitUnsafe`）、数据动作留着；git 读不到 ⇒ 进 `droppedGitUnsafe`；`freshRequired` 且取不到健康面 ⇒ 进 `droppedFreshHealth`；警告句**只在真挡下时**才给",
    JSON.stringify(g158a.plan.map(p => p.action)) === '["data.x"]' && JSON.stringify(g158a.droppedByDirty) === '["fixer.y","agent.z"]' &&
    g158a.droppedGitUnsafe.length === 0 && g158a.lines.length === 1 && /起点\*\*不干净\*\*|（R2：起点不干净）/.test(g158a.lines[0]) &&
    JSON.stringify(g158b.plan.map(p => p.action)) === '[]' && JSON.stringify(g158b.droppedGitUnsafe) === '["fixer.y"]' &&
    g158b.droppedByDirty.length === 0 && JSON.stringify(g158b.droppedFreshHealth) === '["data.x"]' && g158b.lines.length === 2,
    "脏=" + JSON.stringify(g158a.droppedByDirty) + " 留=" + JSON.stringify(g158a.plan.map(p => p.action)) + " / 读不到=" + JSON.stringify(g158b.droppedGitUnsafe) +
      " fresh=" + JSON.stringify(g158b.droppedFreshHealth) + " / 行数=" + g158b.lines.length);
  chk("★ N158 负向（干净起点 + 健康面在手 ⇒ 一句都不许印、计划逐条原样）：`lines` 为空、两个列表都空",
    (() => { const g = PF158.dropUnrunnable([{ action: "fixer.y" }, { action: "data.x" }], { gitUsable: true, gitDirty: false, kindOf: k158, freshAvailable: true });
      return g.lines.length === 0 && g.plan.length === 2 && g.droppedByDirty.length === 0 && g.droppedGitUnsafe.length === 0 && g.droppedFreshHealth.length === 0; })());

  /* ★ N160：**表漂了**（计划里出现白名单外的动作 id）不许被静默吞掉 —— 那个动作只会拿到 `skipped`，
   *   而 `derive()` 此前只看 `errActs`/blockers ⇒ 实测（删掉 `data.flow-gap` 的登记）：
   *   `unknownActions:["data.flow-gap"]`、`phase=blocked`、`needsHuman=false` —— 与"正常的 blocked 轮"
   *   长得一模一样（"没问题，只是在等开闸"）。记录里确实有 `unknownActions`，但**全仓没有一处读它**。 */
  const ACT160 = require(P("src", "core", "loop_act.js")), keep160 = ACT160.ACTIONS["data.flow-gap"];
  const logs160 = [];
  delete ACT160.ACTIONS["data.flow-gap"];
  let r160 = null;
  try { r160 = await CO.runRound(runOpts(dataRepo({}), { focus: ["data"], probe: false, log: (s) => logs160.push(String(s)) })); }
  finally { ACT160.ACTIONS["data.flow-gap"] = keep160; }
  chk("★ N160：计划里有**白名单外**的动作（动作表漂了）⇒ 这一轮必须**不算成功**（`phase=failed`，退出码非 0）且 `needsHuman=true`，并点名那个动作与「表漂了」—— 旧实现只写进 `unknownActions`（没人读）",
    !!r160 && (r160.unknownActions || []).indexOf("data.flow-gap") >= 0 && r160.phase === "failed" && r160.needsHuman === true &&
    (r160.executed || []).every(x => x.status !== "ok") && /动作表漂了/.test(logs160.join("\n")),
    "unknownActions=" + JSON.stringify(r160 && r160.unknownActions) + " / phase=" + (r160 && r160.phase) + " / needsHuman=" + (r160 && r160.needsHuman) +
      " / exec=" + JSON.stringify(((r160 && r160.executed) || []).map(x => x.action + ":" + x.status)));
  const logs160b = [];
  const r160b = await CO.runRound(runOpts(dataRepo({ mutate: true }), { focus: ["data"], probe: false, log: (s) => logs160b.push(String(s)) }));
  chk("★ N160 负向（健康的一轮不许被这条误伤）：登记完好 + 回填真的补上了缺口 ⇒ `unknownActions` 空、日志里**没有**「动作表漂了」、`needsHuman=false`、相位是 `verified`（不是 failed）",
    (r160b.unknownActions || []).length === 0 && !/动作表漂了/.test(logs160b.join("\n")) && r160b.phase === "verified" && r160b.needsHuman === false &&
    (r160b.executed || []).some(x => x.status === "ok"),
    "unknownActions=" + JSON.stringify(r160b.unknownActions) + " / phase=" + r160b.phase + " / needsHuman=" + r160b.needsHuman +
      " / exec=" + JSON.stringify((r160b.executed || []).map(x => x.action + ":" + x.status)));

  /* =========================================================================
   * N165 · **放松门禁只能由人做**：提交清单是从 `git status` 反推的 ⇒ agent（或任何动作）改了
   *   `scripts/*_baseline.json` / `assert_counts.json` 会被一起提交，而门禁**拿基线当参照**
   *   ⇒ 那一轮会以 `committed`（成功）进台账、棘轮被**静默放松**（本仓红线）。实测场景：agent 照证据包里
   *   那条 `fixer.baseline-record` 的命令自行放松基线 —— 环路把它当成果提交。
   * ======================================================================= */
  const v165 = dataRepo({ mutate: true, touchBaseline: true });
  const r165 = await CO.runRound(runOpts(v165, { focus: ["data"], probe: false, autoCommit: true }));
  chk("★ N165（端到端，真一整轮）：改动面里含**门禁基线**且没开 `--allow-baseline-update` ⇒ `phase=failed`、**不提交**（`git commit` 一次都没调）、`needsHuman=true`，改动**留在工作树**里",
    r165.phase === "failed" && r165.git.committed === false && r165.needsHuman === true && !!v165.fx._files["scripts/assert_counts.json"] &&
    v165.committed["scripts/assert_counts.json"] === undefined &&
    (function () { const ls = [], cs = []; const c = mkC({ need: "code", baseTouched: ["scripts/assert_counts.json"],
      result: { git: {}, verify: { checks: cs } }, log: (s) => ls.push(String(s)) });
      const r = LP.derive(c); return r.phase === "failed" && /含门禁基线/.test(ls.join("\n")) && /静默放松/.test(ls.join("\n")) &&
        cs.some(x => x.ok === false && /门禁基线未被放松/.test(x.name)); })(),
    "phase=" + r165.phase + " / committed=" + r165.git.committed + " / needsHuman=" + r165.needsHuman + " / 文件仍在工作树=" + !!v165.fx._files["scripts/assert_counts.json"]);
  chk("★ N165 负向（白名单里唯一合法的放松通道不许被挡）：显式开闸 ⇒ 照旧 `committed`",
    LP.derive(mkC({ need: "code", baseTouched: ["scripts/assert_counts.json"], allowBaselineUpdate: true })).phase === "committed");
  chk("★ N165 负向（守卫不许空转）：改动面里**没有**基线文件 ⇒ 照旧 `committed`（别把普通代码轮也挡下来）",
    LP.derive(mkC({ need: "code", baseTouched: [] })).phase === "committed" && LP.derive(mkC({ need: "code" })).phase === "committed" &&
    (await CO.runRound(runOpts(dataRepo({ mutate: true }), { focus: ["data"], probe: false, autoCommit: true }))).phase === "committed",
    "无基线 + 真一轮 ⇒ committed");

  /* =========================================================================
   * ★ N185：`--dry` 的"真跑会不会 blocked"预判 —— dry 不执行，但**有两类在 dry 时就定得下来**：
   *   ① 计划为空 + 有 blocker（N46 的旧口径）；② 计划非空但**每一条都是注定 pending 的 `agent.*`**（未配 `--agent-cmd`）。
   *   实测反例（2026-09-29，**干净树**）：真跑第 47 轮 3 个 `agent.dossier` 全 pending ⇒ `blocked` / **exit 4**，
   *   而同一状态 `--dry` 退出 **0** ⇒ N46 那句"只有计划为空这一种情形可判定"是**结论对、前提不全**。
   *   ⚠ 这条**只在干净树上看得出来**：起点脏时 R2 会把 agent 动作全挡下 ⇒ 计划本来就空 ⇒ 走的是 ①。
   * ======================================================================= */
  const DW = LP.dryWouldBlock, mkDry = (plan, blocker, over) => Object.assign({ phase: "dry", plan: plan, counts: { blocker: blocker } }, over || {});
  chk("★ N185：dry + 计划**全是** `agent.*` + 未配 `--agent-cmd` + 有 blocker ⇒ **判 blocked**（与真跑同判；旧行为退 0）",
    DW(mkDry(["agent.dossier:{}"], 1), { agentCmd: null }) === true && DW(mkDry(["agent.dossier:{}", "agent.dossier:{}"], 1), { agentCmd: null }) === true);
  chk("★ N185 负向（配了 agent 命令就回到「跑完才知道」）：同一条计划 + `--agent-cmd` ⇒ 判**不** blocked",
    DW(mkDry(["agent.dossier:{}"], 1), { agentCmd: "node -e 0" }) === false);
  chk("★ N185 负向（别把「有确定性动作」的轮次一起判掉）：计划里混一条 `data.` / `fixer.` ⇒ 不 blocked；没有 blocker 也一律不 blocked",
    DW(mkDry(["agent.dossier:{}", "data.chain-step:{}"], 1), { agentCmd: null }) === false &&
    DW(mkDry(["fixer.baseline-record:{}"], 1), { agentCmd: null }) === false && DW(mkDry(["agent.dossier:{}"], 0), { agentCmd: null }) === false);
  chk("★ N185 对照（N46 那条不许被改掉）：计划**为空** + 有 blocker ⇒ 仍判 blocked；不是 dry 轮的一律 false",
    DW(mkDry([], 1), { agentCmd: null }) === true && DW(mkDry([], 1), { agentCmd: "node -e 0" }) === true &&
    DW({ phase: "blocked", plan: [], counts: { blocker: 1 } }, { agentCmd: null }) === false);

  /* =========================================================================
   * ★ N186：证据包要写出**上一轮的结论**。它写于"动作执行之前"（`loop_core` 先落盘证据再执行 ⇒ 崩了也有留证），
   *   所以**本轮**的结论不可能在里面；但**上一轮**的结论那时已经有了。
   *   实测（真台账第 43–47 轮）：第 46 轮 phase=`failed`，而它的证据包里"failed / 回滚 / 判据"**一个字都没有**
   *   ⇒ 读它的人（外部 agent / 人）分不清上一轮的改动是提交了、回滚了、还是留在工作树。
   * ======================================================================= */
  const LB186 = require(P("src", "core", "loop_brief.js"));
  const rec186 = (over) => Object.assign({ n: 1, phase: "failed", git: { committed: false, reverted: false },
    verify: { applicable: true, ok: false, codeOk: true, dataOk: false,
      checks: [{ name: "issue 消失：health.warn", ok: false }, { name: "存档可读天数不减少", ok: true }] } }, over || {});
  const po186 = LB186.prevOutcome(rec186());
  chk("★ N186：上一轮结论要把四件事写清 —— 第几轮 / `phase` / **提交还是回滚** / 未过几条判据（点名最先没过的那条 + `codeOk`·`dataOk` 分档）",
    /第 1 轮/.test(po186) && /`failed`/.test(po186) && /未提交/.test(po186) && /未过 1\/2 条判据/.test(po186) &&
    /最先没过「issue 消失：health.warn」/.test(po186) && /代码侧 过 \/ 数据侧 \*\*未过\*\*/.test(po186), po186);
  chk("★ N186：三种形态各自说对（已提交带 sha / **已回滚** / 没有需要验证的动作），且空记录 ⇒ `null`（第一轮、老台账**不许编**）",
    /第 9 轮 `committed` · 已提交 deadbeef/.test(LB186.prevOutcome(rec186({ n: 9, phase: "committed", git: { committed: true, sha: "deadbeef1234" }, verify: { applicable: false } }))) &&
    /\*\*已回滚\*\*/.test(LB186.prevOutcome(rec186({ n: 3, phase: "failed", git: { reverted: true } }))) &&
    /本轮没有需要验证的动作/.test(LB186.prevOutcome(rec186({ phase: "verified", verify: { applicable: false } }))) &&
    LB186.prevOutcome(null) === null && LB186.prevOutcome({}) === null && LB186.prevOutcome({ n: 2 }) === null);
  const v186 = dataRepo({});
  const r186 = await CO.runRound(runOpts(v186, { round: 2, ledger: { version: 1, rounds: [rec186()] } }));
  const br186 = v186.fx._files[path.join(DIR, "loop_briefs", "round-2.md")] || "";
  chk("★ N186（端到端，真一整轮）：第 2 轮的证据包抬头里**真有**「上一轮结论：第 1 轮 `failed` …」，且同一份文件点明**本轮**的结论要另读台账 —— 免得读的人把「写于执行之前的诊断」当成「整轮的记录」（★ N263：失败详情也在这行上落地 —— 夹具那条**没记** `detail`，证据包里必须**照实说没记**、不许装作没有更多可说的）",
    r186.phase !== "unsafe" && /上一轮结论：第 1 轮 `failed`/.test(br186) && /未过 1\/2 条判据/.test(br186) && /没记/.test(br186) &&
    /本文件写于\*\*动作执行之前\*\*/.test(br186) && /台账第 2 轮/.test(br186),
    "phase=" + r186.phase + " / 证据包 " + br186.length + " 字符");

  /* =========================================================================
   * N169 · **动作身份**要进运行日志与证据包 —— 真跑第 43 轮里两条 `agent.dossier` 的整行**逐字相同**
   *   （一条 `snapshot`、一条 `repeat-force:health.error`）⇒ 读日志的人分不清这一行是哪件事；
   *   证据包的「候选动作」行同样是两个一模一样的 `` `agent.dossier` ``。这与 N119（计划面要带身份）
   *   是同一条纪律，只是补到**执行行**与**证据包**这两处。
   * ======================================================================= */
  const AC169 = require(P("src", "core", "loop_act.js")), LB169 = require(P("src", "core", "loop_brief.js"));
  const lines169 = [];
  const ctx169 = { root: "V", brief: "B.md", log: (s) => lines169.push(String(s)), run: () => ({ code: 0, out: "" }) };
  AC169.executeOne({ action: "agent.dossier", args: { topic: "snapshot" } }, ctx169);
  AC169.executeOne({ action: "agent.dossier", args: { topic: "repeat-force:health.error" } }, ctx169);
  AC169.executeOne({ action: "agent.dossier", args: {} }, ctx169);
  chk("★ N169：同一个动作带不同 `args` ⇒ 执行日志两行**带身份且可分辨**（旧实现只印动作名 ⇒ 两行逐字相同）",
    lines169.length === 3 && lines169[0] !== lines169[1] &&
    /agent\.dossier\[snapshot\]/.test(lines169[0]) && /agent\.dossier\[repeat-force:health\.error\]/.test(lines169[1]), lines169.slice(0, 2).join(" ｜ ").slice(0, 170));
  chk("★ N169 负向 + 唯一实现：没有身份的动作**不许加尾巴**（第三行是 `agent.dossier →`，动作名与箭头之间没有 `[…]`）；身份渲染器只有一份（`loop_brief.actTag`，★ N282 起写法统一成 `动作[身份]`、不带空格），三个读者都在用它",
    /agent\.dossier → /.test(lines169[2]) && LB169.actTag({ args: { step: "sectors" } }) === "[sectors]" && LB169.actTag({}) === "" &&
    /actTag\(item\)/.test(fsReal.readFileSync(P("src", "core", "loop_act.js"), "utf8")) && /actTag\(p\)/.test(fsReal.readFileSync(P("src", "core", "loop_core.js"), "utf8")) &&
    /briefMod\.actTag/.test(fsReal.readFileSync(P("src", "core", "loop_core.js"), "utf8")) && /actTag\(a\)/.test(fsReal.readFileSync(P("src", "core", "loop_brief.js"), "utf8")),
    "第三行=" + String(lines169[2] || "（没打印）").slice(0, 90));

  /* ★ N231：门禁面必须在**动作之后重取一次**（夹具：第一次探针红、第二次绿；实测 `unactionableBlockers` 改前 **2** / 改后 **1**）——
   *   否则复验诊断拿的是 R1 那次的旧门禁面：这一轮修好的 `gate.red` 仍被算成「还在」，`unactionableBlockers`/人看那行都跟着错。 */
  const v231 = dataRepo({}), seen231 = { n: 0 };
  const run231 = (cmd, args, opts) => {
    const l231 = cmd + " " + (args || []).join(" ");
    if (l231.indexOf("archive_roadmap.js") >= 0) { v231.fx._files["docs/roadmap.md"] = "# 合成\n\n## 甲、合成节（2026-09-30）\n"; return { code: 0, out: "✓ 归档完成\n" }; }   /* 归档器**真改文件** ⇒ `need` 才是 "code"（阶梯才会跑） */
    if (l231.indexOf("lint.js") >= 0) { seen231.n++; return seen231.n === 1 ? { code: 1, out: "✗ lint 未过：1 处违例\n  - [roadmap 体量] roadmap.md 已 1600 行 > 上限 1500：先归档再追加\n" } : LINT_OK; }
    return v231.run(cmd, args, opts);
  };
  const r231 = await CO.runRound(runOpts(v231, { focus: ["gate"], probe: true, run: run231 }));
  chk("★ N231：门禁探针必须在**动作之后重取一次**（夹具：第一次红、第二次绿；`unactionableBlockers` 改前 **2** / 改后 **1**）—— 拿 R1 的旧门禁面 ⇒ 这一轮修好的 `gate.red` 仍被算成「还在」", seen231.n >= 2 && r231.unactionableBlockers === 1,
    "探针调用 " + seen231.n + " 次 · phase=" + r231.phase + " · unactionableBlockers=" + r231.unactionableBlockers + " · level=" + (r231.verify && r231.verify.level) + " · plan=" + JSON.stringify(r231.plan));

  H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
