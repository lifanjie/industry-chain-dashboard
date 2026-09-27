#!/usr/bin/env node
/* =============================================================================
 * test_constraints.js — 「AI 工程化约束门」自身的测试（全离线，零网络）
 *
 * 为什么必须测"门禁的门禁"：`constraints.js` 的产物是一句**结论**（"约束门通过"）。
 * 它失效的方式全都很安静：正则改坏了 → 匹配不到句子 → 若判"跳过"就永远绿；
 * 比较函数写反 → 什么都不报。所以这里**每个检查都要有一条"喂坏数据必须报错"的负向用例**，
 * 再配一条"真实基线非空"的防空转断言（靶子太少即判失败）。
 *
 * 用法：node test/test_constraints.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const zlib = require("zlib");
const DIR = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");

const C = require(path.join(DIR, "scripts", "constraints.js"));
const BASE = path.join(DIR, "scripts", "constraints_baseline.json");

section("1. 命令拆分与断言站点统计");
{
  chk("splitCmds 按 && 切并去空白", JSON.stringify(C.splitCmds("node a.js && node b.js")) .indexOf("node b.js") > 0 && C.splitCmds("node a.js && node b.js").length === 2);
  chk("splitCmds 容忍空串", C.splitCmds("").length === 0 && C.splitCmds(null).length === 0);
  const a = C.assertSites();
  const files = Object.keys(a);
  const nonzero = files.filter(f => a[f] > 0).length;
  chk("★ 断言站点表非空（防 assertSites 静默返回全 0 ⇒ 棘轮空转）", files.length >= 8 && nonzero >= 8,
    files.length + " 个文件 / " + nonzero + " 个有断言");
  chk("★ 靶子数量够（<5 个即判失败：表被瘦身说明棘轮失去意义）", nonzero >= 5, "nonzero=" + nonzero);
  chk("每个测试文件都被统计到（含本文件）", a["test_constraints.js"] != null && a["test_dashboard.js"] > 100);
}

section("2. 文档数字自检 —— 必须能报错，也必须不误报");
{
  const claims = [{ id: "t", file: "AGENTS.md", re: /模块数 = (\d+)/g, what: "模块数", expect: () => [70] }];
  const ok = C.checkDocClaims({ "AGENTS.md": "模块数 = 70" }, claims); chk("数字相符 ⇒ 通过", ok.length === 1 && ok[0].ok === true);
  const bad = C.checkDocClaims({ "AGENTS.md": "模块数 = 68" }, claims); chk("★ 数字不符 ⇒ 报错并写出「写 X，实测 Y」", bad[0].ok === false && /写 68，实测 70/.test(bad[0].detail), bad[0].detail);
  const gone = C.checkDocClaims({ "AGENTS.md": "这句话被删掉了" }, claims); chk("★ 句子被删 ⇒ 判失败（删句子不算过门）", gone[0].ok === false && /找不到/.test(gone[0].detail));
  const noProbe = C.checkDocClaims({ "AGENTS.md": "模块数 = 70" }, [{ id: "t", file: "AGENTS.md", re: /模块数 = (\d+)/g, what: "x", expect: () => null }]); chk("★ 取不到实测值 ⇒ 判失败（门禁自身故障不得静默放行）", noProbe[0].ok === false && /无法取得实测值/.test(noProbe[0].detail));
  const multi = C.checkDocClaims({ "AGENTS.md": "模块数 = 70 和 模块数 = 68" }, claims); chk("★ 同一数字出现多次：任一处写错即失败", multi[0].ok === false && /写 68/.test(multi[0].detail));
  const missFile = C.checkDocClaims({}, claims); chk("被核对的文档不存在 ⇒ 失败", missFile[0].ok === false && /不存在/.test(missFile[0].detail));
  /* ★ 两台"带宽 claim"的带宽**只许收窄**：`constraints_baseline.json` **不记 tol** ⇒ 没有别的机器门看着它（防"数字红了就放宽带宽"） */
  const gTol = id => (C.DOC_CLAIMS.filter(x => x.id === id)[0] || {}).tol || []; const leTol = (a, b) => a.length === b.length && a.every((x, i) => x <= b[i]);
  chk("★ 高波动 claim 的带宽只许收窄：ws-size ≤ [12,2,1] / requires ≤ [4,8] / ws-code-mb ≤ [1]",
    leTol(gTol("ws-size"), [12, 2, 1]) && leTol(gTol("requires"), [4, 8]) && leTol(gTol("ws-code-mb"), [1]));
  /* ★ 带宽：高波动数字（每加一个文件就变的 require 处数）必须容忍轻微滞后，否则规矩变成流程噪音 */
  const tolClaims = [{ id: "t2", file: "AGENTS.md", re: /数字 = (\d+)/g, what: "x", tol: [10], expect: () => [70] }];
  chk("带宽内（70±10）⇒ 通过", C.checkDocClaims({ "AGENTS.md": "数字 = 62" }, tolClaims)[0].ok === true);
  chk("★ 超出带宽（70-11）⇒ 报错并写明容差", (() => { const r = C.checkDocClaims({ "AGENTS.md": "数字 = 59" }, tolClaims)[0]; return r.ok === false && /容差/.test(r.detail); })());
  chk("★ 带宽不掩盖真陈旧（原来写 149、实测 168 = 差 19）", C.checkDocClaims({ "AGENTS.md": "数字 = 149" }, [{ id: "t3", file: "AGENTS.md", re: /数字 = (\d+)/g, what: "x", tol: [10], expect: () => [168] }])[0].ok === false);
  chk("不带 tol ⇒ 仍要求精确相等", C.checkDocClaims({ "AGENTS.md": "数字 = 71" }, [{ id: "t4", file: "AGENTS.md", re: /数字 = (\d+)/g, what: "x", expect: () => [70] }])[0].ok === false);
  /* ★ AGENTS.md **字节预算**（2026-09-27 用户点名）：超了 DSH 会把注入 AI 的副本**静默截断**（实测 65641 ⇒ 65244） */
  chk("★ agents-budget：正好等于预算 ⇒ 通过（按 ≤ 判）", C.agentsBudget(C.AGENTS_BUDGET).ok === true);
  chk("★ agents-budget：超一个字节 ⇒ 报错并提示「精简 / 搬去 docs/」", (() => { const r = C.agentsBudget(C.AGENTS_BUDGET + 1); return r.ok === false && /精简/.test(r.detail) && /docs\//.test(r.detail); })());
  chk("★ agents-budget：**读不到**也不许当通过（门禁自身故障）", C.agentsBudget(null).ok === false);
  /* ★ 2026-09-27：环路方案与 AGENTS.md 的工作树数字都进了 claim 表 ⇒ 逐条喂**假数字**必须报错（`ws-size` 那条是带宽 claim） */
  const FALSE_DOC = { "loop-rules": "**表里就是这 99 条**", "loop-phases": "清单共 9 个", "loop-chain-steps": "（12 步收盘链）", "loop-ledger-cap": "保留最近 999 轮", "loop-recent-days": "`--recent-days`（默认 8）", "ws-size": "工作树（**不含** `.git` / `node_modules`）实测 **9999** 个文件 / **999** MB，其中 **3**%", "ws-code-mb": "真正的源码/配置/测试/文档只有 **999** MB" };
  Object.keys(FALSE_DOC).forEach(id => { const c = C.DOC_CLAIMS.filter(x => x.id === id)[0]; const r = c ? C.checkDocClaims({ [c.file]: FALSE_DOC[id] }, [c])[0] : { ok: false }; chk("★ 文档 claim `" + id + "` 抓到假数字", c != null && r.ok === false); });
}

section("3. 壳缓存指纹 —— 改壳必须升 CACHE（且不能把生成数据算进来）");
{
  const R = C.SHELL_RULE;
  const base = extra => Object.assign({ rule: R, cache: "v1", digest: "aaa", unresolved: ["m"] }, extra || {});
  const same = C.compareShell({ cache: "v1", digest: "aaa", unresolved: ["m"], count: 3 }, base());
  chk("指纹与版本都一致 ⇒ 无违例", same.violations.length === 0, same.notes.join(";"));
  const forgot = C.compareShell({ cache: "v1", digest: "bbb", unresolved: ["m"], count: 3 }, base());
  chk("★ 内容变了但没升 CACHE ⇒ 违例且点名 CACHE", forgot.violations.length === 1 && /CACHE 仍是 v1/.test(forgot.violations[0]), forgot.violations[0] || "");
  const bumped = C.compareShell({ cache: "v2", digest: "bbb", unresolved: ["m"], count: 3 }, base());
  chk("★ 升了版本但基线没同步 ⇒ 违例（提示跑 --update，否则门禁失效）", bumped.violations.length === 1 && /--update/.test(bumped.violations[0]));
  const newUnres = C.compareShell({ cache: "v1", digest: "aaa", unresolved: ["m", "typo"] }, base());
  chk("★ 新增无法解析的 SHELL 条目 ⇒ 违例（拼错的路径不能藏在 note 里）", newUnres.violations.some(v => /无法静态解析/.test(v)));
  const noBase = C.compareShell({ cache: "v1", digest: "aaa", unresolved: [] }, undefined);
  chk("没有基线 ⇒ 违例（不得默认放行）", noBase.violations.length === 1 && /尚未建立/.test(noBase.violations[0]));
  /* ★ 规则版本：旧基线（把生成数据也算进指纹）不可比 ⇒ 必须提示"重建基线"，
   *   而不是把它误报成"内容变了但 CACHE 没升"（那会让人去改一个不该改的版本号）。 */
  const legacy = C.compareShell({ cache: "v1", digest: "zzz", unresolved: ["m"], dataEntries: ["daily_bars.js"] },
    { cache: "v1", digest: "aaa", unresolved: ["m"] });
  chk("★ 旧规则基线 ⇒ 提示重建基线（不误报成 CACHE 没升）", legacy.violations.length === 1 && /规则已升级/.test(legacy.violations[0]) && !/CACHE 仍是/.test(legacy.violations[0]));
  /* ★ 非空转：真实 shellState 必须**真的把生成数据排除在外**（否则这条修正等于没生效） */
  const SP = require(path.join(DIR, "static_paths.js"));
  const st = C.shellState(SP);
  const dataInDigest = Object.keys(st.files).filter(e => {
    const p = SP.resolveStatic(e);
    return p && p.replace(/\\/g, "/").includes("/data/");
  });
  chk("★ 生成数据条目已排除（SHELL 里确有 ≥5 个 data/ 条目，但都不进指纹）",
    st.dataEntries.length >= 5 && dataInDigest.length === 0,
    "data 条目 " + st.dataEntries.length + " 个 ｜ 混进指纹 " + dataInDigest.length + " 个");
  chk("基线记录了同一条规则版本（否则每次都会要求重建）",
    (() => { const b = JSON.parse(fs.readFileSync(path.join(DIR, "scripts", "constraints_baseline.json"), "utf8")); return b.shell && b.shell.rule === R; })());
}

section("4. 门禁只许变强 —— 命令 / 规则数 / 断言数");
{
  const base = { checkCmds: ["node a.js", "node b.js"], testAllCmds: ["node a.js"], lintRules: 6, asserts: { "x.js": 10 } };
  const same = C.compareGates({ checkCmds: ["node a.js", "node b.js"], testAllCmds: ["node a.js"], lintRules: 6, asserts: { "x.js": 10 } }, base);
  chk("完全一致 ⇒ 无违例", same.violations.length === 0, same.violations.join(";"));
  const added = C.compareGates({ checkCmds: ["node a.js", "node b.js", "node c.js"], testAllCmds: ["node a.js"], lintRules: 7, asserts: { "x.js": 12 } }, base);
  chk("变强（加命令/加规则/加断言）⇒ 放行", added.violations.length === 0);
  const dropped = C.compareGates({ checkCmds: ["node a.js"], testAllCmds: ["node a.js"], lintRules: 6, asserts: { "x.js": 10 } }, base);
  chk("★ 从 check 里摘掉一条命令 ⇒ 违例", dropped.violations.some(v => /node b\.js/.test(v) && /被移除/.test(v)), dropped.violations.join(";"));
  const fewerRules = C.compareGates({ checkCmds: base.checkCmds, testAllCmds: base.testAllCmds, lintRules: 5, asserts: { "x.js": 10 } }, base);
  chk("★ lint 规则数下降 ⇒ 违例", fewerRules.violations.some(v => /规则数从 6 降到 5/.test(v)));
  const fewerAsserts = C.compareGates({ checkCmds: base.checkCmds, testAllCmds: base.testAllCmds, lintRules: 6, asserts: { "x.js": 4 } }, base);
  chk("★ 删断言让门变绿 ⇒ 违例", fewerAsserts.violations.some(v => /断言站点从 10 降到 4/.test(v)), fewerAsserts.violations.join(";"));
  const goneTest = C.compareGates({ checkCmds: base.checkCmds, testAllCmds: base.testAllCmds, lintRules: 6, asserts: {} }, base);
  chk("★ 整个测试文件消失 ⇒ 违例", goneTest.violations.some(v => /不见了/.test(v)));
  const noBase = C.compareGates({ checkCmds: [], testAllCmds: [], lintRules: 0, asserts: {} }, undefined);
  chk("没有基线 ⇒ 违例", noBase.violations.length === 1);
}

section("4b. --update 不许把门禁改松（gateWeakening / checksWeakening）");
{
  /* 为什么单独测：`compareGates` 只判"当前是否弱于基线"，拦不住"删完再 --update 洗白"。
   * 实测过这条漏洞：删一个断言 → --check 报 ✗ → 跑 --update → 再 --check 全绿。 */
  const base = { checkCmds: ["node a.js", "node b.js"], testAllCmds: ["node a.js"], lintRules: 6, asserts: { "x.js": 10 } };
  chk("完全一致 ⇒ 不算变松", C.gateWeakening(base, base).length === 0);
  chk("变强（加命令/加断言/加规则）⇒ 不算变松", C.gateWeakening(base,
    { checkCmds: ["node a.js", "node b.js", "node c.js"], testAllCmds: ["node a.js", "node b.js"], lintRules: 7, asserts: { "x.js": 12 } }).length === 0);
  chk("★ 删断言后 --update ⇒ 判为变松（洗白路被堵）",
    C.gateWeakening(base, { checkCmds: base.checkCmds, testAllCmds: base.testAllCmds, lintRules: 6, asserts: { "x.js": 9 } })
      .some(v => /断言站点 10 → 9/.test(v)));
  chk("★ 从 check 摘命令后 --update ⇒ 判为变松",
    C.gateWeakening(base, { checkCmds: ["node a.js"], testAllCmds: base.testAllCmds, lintRules: 6, asserts: { "x.js": 10 } }).some(v => /少了/.test(v)));
  chk("★ 降 lint 规则数后 --update ⇒ 判为变松",
    C.gateWeakening(base, { checkCmds: base.checkCmds, testAllCmds: base.testAllCmds, lintRules: 5, asserts: { "x.js": 10 } }).some(v => /规则数 6 → 5/.test(v)));
  chk("★ 删掉整个测试文件后 --update ⇒ 判为变松",
    C.gateWeakening(base, { checkCmds: base.checkCmds, testAllCmds: base.testAllCmds, lintRules: 6, asserts: {} }).some(v => /消失/.test(v)));
  chk("没有基线（首次建立）⇒ 不判变松", C.gateWeakening(undefined, base).length === 0);
  chk("★ 约束项消失 ⇒ 判为变松", C.checksWeakening(["doc:a", "shell-cache", "ci-parity"], ["shell-cache"]).length === 2);
  chk("约束项齐 ⇒ 不变松", C.checksWeakening(["doc:a"], ["doc:a"]).length === 0);
}

section("5. CI 一致性 —— 新套件必须登记进 deploy/ci.sh");
{
  const cur = { suites: ["test/a.js", "test/b.js"] };
  chk("全部登记 ⇒ 无违例", C.compareCi(cur, "node test/a.js && node test/b.js").violations.length === 0);
  const r = C.compareCi(cur, "node test/a.js");
  chk("★ 漏登记一个套件 ⇒ 违例并点名", r.violations.length === 1 && /test\/b\.js/.test(r.violations[0]), r.violations[0] || "");
}

section("5b. 运行期断言数棘轮（assert_counts）—— 静态棘轮看不见的那一半");
{
  /* 为什么单独测：静态棘轮数 `chk(` 次数，拦不住 `if (false) chk(...)`／提前 return 这类**运行期空转**。
   * 这里把"解析 + 比较 + 防洗白"三件事都钉住，并防空转（基线必须真实存在且已接进 check）。 */
  const AC = require(path.join(DIR, "scripts", "assert_counts.js"));
  chk("解析 `✓ 39 项通过`", AC.parseCount("  ✓ 39 项通过") === 39);
  chk("解析 `✓ 全部通过（578 项）`", AC.parseCount("✓ 全部通过（578 项）") === 578);
  chk("解析 `✓ 通过 197 项（全部通过）`", AC.parseCount("✓ 通过 197 项（全部通过）") === 197);
  chk("★ 取最后一条摘要行（前面的分节行不算）", AC.parseCount("  ✓ 3 项通过\n中间\n  ✓ 9 项通过") === 9);
  chk("无摘要 ⇒ null（调用方须判失败，不许当 0）", AC.parseCount("什么都没打印") === null && AC.parseCount("") === null);
  chk("套件清单从 npm run check 推导（单一真相源，不另抄一份）", (() => {
    const s = AC.suiteListFrom({ scripts: { check: "node test/a.js && node scripts/x.js && node test/b.js" } });
    return s.length === 2 && s[0] === "test/a.js" && s[1] === "test/b.js";
  })());
  const rb = { "test/a.js": 10 };
  chk("未下降 ⇒ 无违例", AC.compareRuntime(rb, { "test/a.js": 10 }).violations.length === 0);
  chk("上升 ⇒ 无违例（只许不降，不设上限）", AC.compareRuntime(rb, { "test/a.js": 12 }).violations.length === 0);
  chk("★ 下降 ⇒ 违例（这条正是静态棘轮抓不到的）", AC.compareRuntime(rb, { "test/a.js": 9 }).violations.some(v => /10 降到 9/.test(v)));
  chk("★ 解析不到 ⇒ 违例（不许静默跳过）", AC.compareRuntime(rb, { "test/a.js": null }).violations.some(v => /没解析出/.test(v)));
  chk("无基线 ⇒ 违例（不得默认放行）", AC.compareRuntime(null, rb).violations.length === 1);
  chk("★ 防洗白：降/丢都算变松，升不算", AC.countWeakening(rb, { "test/a.js": 9 }).length === 1 &&
    AC.countWeakening(rb, {}).length === 1 && AC.countWeakening(rb, { "test/a.js": 11 }).length === 0);
  const abPath = path.join(DIR, "scripts", "assert_counts.json");
  const ab = fs.existsSync(abPath) ? JSON.parse(fs.readFileSync(abPath, "utf8")) : null;
  chk("★ 真实基线存在且 ≥9 个套件（<9 说明这套棘轮被拆过）", !!(ab && ab.counts && Object.keys(ab.counts).length >= 9),
    ab ? Object.keys(ab.counts).length + " 个套件" : "缺");
  const chkCmd = JSON.parse(fs.readFileSync(path.join(DIR, "package.json"), "utf8")).scripts.check;
  chk("★ 已接进 npm run check（否则这条棘轮没人跑）", /scripts\/assert_counts\.js/.test(chkCmd));
  chk("★ 已接进 deploy/ci.sh（否则本机绿、CI 不查）", /scripts\/assert_counts\.js/.test(fs.readFileSync(path.join(DIR, "deploy", "ci.sh"), "utf8")));
}

section("5c. roadmap 体量门（主文件上限 + **归档单片上限**）");
{
  const cur = { lines: 1000, sections: 10, kb: 40, archLines: 4000, arch: [{ f: "2026-Q3.md", lines: 2000, sections: 80 }] };
  const base = { maxLines: 1500, maxShardLines: 2500 };
  chk("都在上限内 ⇒ 无违例", C.compareRoadmap(cur, base).violations.length === 0);
  chk("主文件超限 ⇒ 违例并给出归档命令",
    C.compareRoadmap(Object.assign({}, cur, { lines: 1600 }), base).violations.some(v => /先归档再追加/.test(v)));
  chk("★ 归档单片超限 ⇒ 违例并给出 --rebalance 命令",
    C.compareRoadmap(Object.assign({}, cur, { arch: [{ f: "2026-Q3.md", lines: 3000, sections: 90 }] }), base)
      .violations.some(v => /--rebalance/.test(v)));
  chk("未设上限 ⇒ 用默认（主 4500 / 片 2500）",
    C.compareRoadmap(Object.assign({}, cur, { lines: 4000 }), {}).violations.length === 0 &&
    C.compareRoadmap(Object.assign({}, cur, { lines: 4600 }), {}).violations.length === 1);
  const rb = JSON.parse(fs.readFileSync(path.join(DIR, "scripts", "constraints_baseline.json"), "utf8"));
  chk("★ 基线记了**两个**上限（主文件 + 单片）", !!(rb.roadmap && rb.roadmap.maxLines > 0 && rb.roadmap.maxShardLines > 0),
    JSON.stringify(rb.roadmap));
  const real = C.roadmapState();
  chk("★ 现状：真实归档区每片都 ≤ 基线单片上限", real.arch.length > 0 && real.arch.every(x => x.lines <= rb.roadmap.maxShardLines),
    real.arch.map(x => x.f + " " + x.lines).join("、"));
  chk("★ 现状：主文件 ≤ 基线主文件上限", real.lines <= rb.roadmap.maxLines, real.lines + " ≤ " + rb.roadmap.maxLines);
  /* 保留期：季度数超了也要拦（并告知"只移不删"的去处） */
  const manyQ = { lines: 1000, sections: 10, kb: 40, archLines: 4000, arch: [{ f: "2026-Q4.md", lines: 100, sections: 5 }],
    quarters: ["2026-Q4", "2026-Q3", "2026-Q2", "2026-Q1", "2025-Q4"] };
  const qv = C.compareRoadmap(manyQ, base).violations;
  chk("★ 归档季度数 > 保留期 ⇒ 违例，并给出 --keep-quarters 命令与只移不删的去处",
    qv.some(v => /--keep-quarters=/.test(v)) && qv.some(v => /backups\/roadmap-archive/.test(v)), qv.join(" ｜ "));
  chk("季度数 ≤ 保留期 ⇒ 不报该违例",
    !C.compareRoadmap(Object.assign({}, manyQ, { quarters: ["2026-Q4", "2026-Q3", "2026-Q2", "2026-Q1"] }), base)
      .violations.some(v => /--keep-quarters/.test(v)));
  chk("★ 基线记了保留期（季）", rb.roadmap && rb.roadmap.maxQuarters === 4, JSON.stringify(rb.roadmap));
}

section("6. 真实基线非空（防门禁整体空转）");{
  chk("基线文件存在", fs.existsSync(BASE));
  const b = fs.existsSync(BASE) ? JSON.parse(fs.readFileSync(BASE, "utf8")) : {};
  chk("★ 基线记录了壳指纹与 CACHE 版本", !!(b.shell && b.shell.digest && b.shell.cache), b.shell ? b.shell.cache + " / " + b.shell.digest : "");
  chk("★ 基线记录了 ≥8 个约束项（<8 说明门被拆过）", Array.isArray(b.checks) && b.checks.length >= 8, (b.checks || []).length + " 项");
  chk("★ 基线记录了 check 命令与断言棘轮", (b.gates && b.gates.checkCmds.length >= 10) && Object.keys(b.gates.asserts).length >= 8,
    b.gates ? b.gates.checkCmds.length + " 条命令 / " + Object.keys(b.gates.asserts).length + " 个测试文件" : "");
  chk("基线的 checks 覆盖四类检查（doc/shell/gate/ci）",
    (b.checks || []).some(x => /^doc:/.test(x)) && (b.checks || []).indexOf("shell-cache") >= 0 &&
    (b.checks || []).indexOf("gate-ratchet") >= 0 && (b.checks || []).indexOf("ci-parity") >= 0);
  /* 双向：基线里的每一项都能在源码里找到落点（防"基线记着、代码删了"） */
  const src = fs.readFileSync(path.join(DIR, "scripts", "constraints.js"), "utf8");
  const missing = (b.checks || []).filter(id => id.indexOf("doc:") === 0 &&
    src.indexOf('id: "' + id.slice(4) + '"') < 0);
  chk("★ 基线里的文档 claim 在源码里都有定义", missing.length === 0, missing.join(","));
}

section("7. 真实 claim 全部通过（当前仓库状态）");
{
  const docs = {};
  [...new Set(C.DOC_CLAIMS.map(c => c.file))].forEach(f => {
    const p = path.join(DIR, f);
    if (fs.existsSync(p)) docs[f] = fs.readFileSync(p, "utf8");
  });
  const res = C.checkDocClaims(docs, C.DOC_CLAIMS);
  const bad = res.filter(r => !r.ok);
  chk("★ " + res.length + " 条文档数字 claim 全部与实测一致", bad.length === 0, bad.map(x => x.id + ": " + x.detail).join(" ｜ "));
  chk("claim 条数 ≥6（防 claim 表被删空）", C.DOC_CLAIMS.length >= 6, C.DOC_CLAIMS.length + " 条");
}

section("8. 归档器分片（端到端，临时目录，零副作用）");
{
  /* 为什么必须测：上一轮修归档器时，两个 bug 都是"**跑第二次**才暴露"的
   *   （索引过期 / 索引叠份），而本轮修 `quarterOf` 又踩了第三个：
   *   `/-?\d*\.md$/` 会把 `2026-Q3.md` 的 3 也吃掉 ⇒ 得到 `2026-Q` ⇒ `existingShards()` 找不到文件
   *   ⇒ **分片逻辑静默失效、一个文件都不拆**（dry-run 只字不提超限）。
   *   这类"静默不做事"只有端到端跑一遍才看得见，所以这里把**真脚本**复制到临时目录里跑。 */
  const os = require("os"), { execFileSync } = require("child_process");
  const mkSec = (id, lines, date) => "## " + id + "、合成节（" + date + "）\n" +
    Array.from({ length: lines }, (_, k) => "第 " + k + " 行内容").join("\n");
  const secsOf = t => (t.match(/^## /gm) || []).length;
  const bodyHash = t => t.split(/^(?=## )/m).filter(s => /^## /.test(s)).map(s => sha1(s.replace(/\s+$/, ""))).sort();
  const runArch = (dir, args) => execFileSync(process.execPath, ["scripts/archive_roadmap.js"].concat(args), { cwd: dir, encoding: "utf8" });

  function sandbox(mainSecs, mainLines, archText) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh_arch_"));
    fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "docs", "roadmap"), { recursive: true });
    fs.copyFileSync(path.join(DIR, "scripts", "archive_roadmap.js"), path.join(tmp, "scripts", "archive_roadmap.js"));
    fs.writeFileSync(path.join(tmp, "docs", "roadmap.md"),
      "# 合成 roadmap\n\n> 仅测试用\n\n" + Array.from({ length: mainSecs }, (_, i) => mkSec("§" + i, mainLines, "2026-09-26")).join("\n\n") + "\n");
    if (archText != null) fs.writeFileSync(path.join(tmp, "docs", "roadmap", "2026-Q3.md"), archText);
    return tmp;
  }
  const filesIn = tmp => { const d = path.join(tmp, "docs", "roadmap"); return fs.readdirSync(d).filter(f => f.endsWith(".md")).sort(); };
  const readIn = (tmp, f) => fs.readFileSync(path.join(tmp, "docs", "roadmap", f), "utf8");
  function sha1(s) { return require("crypto").createHash("sha1").update(s).digest("hex").slice(0, 12); }

  /* ① rebalance：超限片必须被拆开（这正是 quarterOf 那个 bug 的回归守卫 —— 它坏掉时这里拆不开） */
  const t1 = sandbox(12, 40, "# 归档\n\n" + Array.from({ length: 8 }, (_, i) => mkSec("A" + i, 80, "2026-08-01")).join("\n\n") + "\n");
  try {
    const before = bodyHash(readIn(t1, "2026-Q3.md"));
    const out = runArch(t1, ["--rebalance", "--apply", "--max-lines=300"]);
    const fs1 = filesIn(t1);
    const lens = fs1.map(f => readIn(t1, f).split("\n").length);
    chk("★ rebalance 把超限片拆成多片（quarterOf 坏掉时会静默不拆）", fs1.length >= 3, fs1.length + " 个文件：" + fs1.join(","));
    chk("★ 每片 ≤ max+10 行", lens.every(n => n <= 310), lens.join("/"));
    const after = fs1.flatMap(f => bodyHash(readIn(t1, f)));
    chk("★ 节内逐字节、零丢失", JSON.stringify(before) === JSON.stringify(after.filter(h => before.indexOf(h) >= 0).sort()) && after.length === before.length,
      before.length + " 节 → " + after.length + " 节");
    chk("主文件索引列出全部分片", fs1.every(f => fs.readFileSync(path.join(t1, "docs", "roadmap.md"), "utf8").indexOf(f) > 0));
    const sig = filesIn(t1).map(f => readIn(t1, f)).join("\u0000");
    runArch(t1, ["--rebalance", "--apply", "--max-lines=300"]);
    chk("★ 幂等（再跑一次字节不变）", filesIn(t1).map(f => readIn(t1, f)).join("\u0000") === sig);
    /* --max-lines=0 = 不限 ⇒ 不应再分片 */
    const t0 = sandbox(4, 30, "# 归档\n\n" + Array.from({ length: 20 }, (_, i) => mkSec("B" + i, 60, "2026-08-01")).join("\n\n") + "\n");
    try {
      runArch(t0, ["--rebalance", "--apply", "--max-lines=0"]);
      chk("--max-lines=0 = 不限（不分片）", filesIn(t0).length === 1, filesIn(t0).join(","));
    } finally { fs.rmSync(t0, { recursive: true, force: true }); }
  } finally { fs.rmSync(t1, { recursive: true, force: true }); }

  /* ② 追加：分片分配 + **既有片绝不改写**（两种情形分开断言，别混为一谈） */
  /* ②a 既有片"满但未超限"：新节必须去新片，且所有片都 ≤ max */
  const t2 = sandbox(12, 40, "# 归档\n\n" + Array.from({ length: 2 }, (_, i) => mkSec("C" + i, 45, "2026-08-01")).join("\n\n") + "\n");
  try {
    const fullBefore = readIn(t2, "2026-Q3.md");
    chk("②a 前置：既有片满但未超限", fullBefore.split("\n").length <= 100, fullBefore.split("\n").length + " 行 ≤ 100");
    runArch(t2, ["--keep=6", "--apply", "--max-lines=100"]);
    const fs2 = filesIn(t2);
    chk("★ 追加时另起分片、并把新节**分散**到多片（不一次塞满一片）", fs2.length >= 3, fs2.join(","));
    chk("★ 既有片**未被改写**（逐字节相同）", readIn(t2, "2026-Q3.md") === fullBefore);
    chk("★ 所有片 ≤ max+10 行", fs2.every(f => readIn(t2, f).split("\n").length <= 110),
      fs2.map(f => readIn(t2, f).split("\n").length).join("/"));
    chk("搬走的节还在（节数守恒）", secsOf(fs2.map(f => readIn(t2, f)).join("\n")) === 2 + 6,
      "归档区 " + secsOf(fs2.map(f => readIn(t2, f)).join("\n")) + " 节（原 2 + 搬入 6）");
  } finally { fs.rmSync(t2, { recursive: true, force: true }); }

  /* ②b 既有片"已经超限"：不许往里追加（那会让它更胖），只能另起；重排是 --rebalance 的活 */
  const t3 = sandbox(12, 40, "# 归档\n\n" + Array.from({ length: 2 }, (_, i) => mkSec("D" + i, 90, "2026-08-01")).join("\n\n") + "\n");
  try {
    const overBefore = readIn(t3, "2026-Q3.md");
    chk("②b 前置：既有片已超限", overBefore.split("\n").length > 100, overBefore.split("\n").length + " 行 > 100");
    runArch(t3, ["--keep=6", "--apply", "--max-lines=100"]);
    chk("★ 已超限的旧片**一个字节都不动**", readIn(t3, "2026-Q3.md") === overBefore);
    chk("★ 新节全部写到新片（新片 ≤ max+10）", filesIn(t3).filter(f => f !== "2026-Q3.md")
      .every(f => readIn(t3, f).split("\n").length <= 110), filesIn(t3).join(","));
  } finally { fs.rmSync(t3, { recursive: true, force: true }); }

  /* ③ 多季度并存：各季度分片**各自从 1 编号**、不串季、当前季度不动、索引按 (季度,片号) 排序 */
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh_mq_"));
    fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "docs", "roadmap"), { recursive: true });
    fs.copyFileSync(path.join(DIR, "scripts", "archive_roadmap.js"), path.join(tmp, "scripts", "archive_roadmap.js"));
    const d2 = ["2026-05-10", "2026-05-11", "2026-05-12", "2026-05-13"];
    const d3 = ["2026-08-10", "2026-08-11", "2026-08-12", "2026-08-13"];
    const d4 = ["2026-11-10", "2026-11-11"];
    fs.writeFileSync(path.join(tmp, "docs", "roadmap.md"), ["# 合成", ""].concat(
      d2.map((d, i) => mkSec("Q2-" + i, 60, d)), d3.map((d, i) => mkSec("Q3-" + i, 60, d)),
      d4.map((d, i) => mkSec("Q4-" + i, 30, d))).join("\n\n") + "\n");
    fs.writeFileSync(path.join(tmp, "docs", "roadmap", "2026-Q2.md"), "# Q2\n\n" + mkSec("OLD2", 40, "2026-04-01") + "\n");
    fs.writeFileSync(path.join(tmp, "docs", "roadmap", "2026-Q3.md"), "# Q3\n\n" +
      ["2026-07-01", "2026-07-02", "2026-07-03", "2026-07-04", "2026-07-05", "2026-07-06"].map((d, i) => mkSec("OLD3-" + i, 90, d)).join("\n\n") + "\n");
    fs.writeFileSync(path.join(tmp, "docs", "roadmap", "2026-Q3-2.md"), "# Q3 续\n\n" + mkSec("OLD3b", 90, "2026-08-01") + "\n");
    const quartersIn = f => [...new Set((readIn(tmp, f).match(/（(\d{4})-(\d{2})-\d{2}）/g) || [])
      .map(s => { const m = s.match(/(\d{4})-(\d{2})/); return m[1] + "-Q" + Math.ceil(Number(m[2]) / 3); }))];
    const orderKey = f => [f.replace(/-\d+\.md$/, "").replace(/\.md$/, ""), Number((f.match(/-(\d+)\.md$/) || [])[1] || 1)];
    try {
      runArch(tmp, ["--apply", "--max-lines=500"]);
      const fs3 = filesIn(tmp);
      const seqOf = q => fs3.filter(f => f.indexOf(q) === 0).map(f => Number((f.match(/-(\d+)\.md$/) || [])[1] || 1)).sort((a, b) => a - b);
      chk("③ 每个季度**各自从 1 编号**且连续", ["2026-Q2", "2026-Q3"].every(q => {
        const s = seqOf(q); return s.length > 0 && s[0] === 1 && s.every((n, i) => n === i + 1);
      }), "Q2=" + JSON.stringify(seqOf("2026-Q2")) + " Q3=" + JSON.stringify(seqOf("2026-Q3")));
      chk("③ 当前季度（Q4）不被归档、仍留在主文件",
        !fs3.some(f => f.indexOf("2026-Q4") === 0) &&
        (fs.readFileSync(path.join(tmp, "docs", "roadmap.md"), "utf8").match(/## Q4-/g) || []).length === 2,
        "归档区无 Q4 文件，主文件仍有 2 节");
      chk("③ 不串季（同一文件只含一个季度的节）", fs3.every(f => quartersIn(f).length === 1),
        fs3.map(f => f + ":" + quartersIn(f).join("/")).join(" "));
      const idxOrder = (fs.readFileSync(path.join(tmp, "docs", "roadmap.md"), "utf8").match(/> · \[docs\/roadmap\/([^\]]+)\]/g) || [])
        .map(s => s.replace(/> · \[docs\/roadmap\//, "").replace(/\]/, ""));
      const expect = fs3.slice().sort((a, b) => {
        const ka = orderKey(a), kb = orderKey(b);
        return ka[0] === kb[0] ? ka[1] - kb[1] : (ka[0] < kb[0] ? -1 : 1);
      });
      chk("★ 索引按 (季度, 片号) 排序 —— 片 1 在片 2 之前（**不是**字典序）",
        JSON.stringify(idxOrder) === JSON.stringify(expect) &&
        idxOrder.indexOf("2026-Q3.md") < idxOrder.indexOf("2026-Q3-2.md"),
        "索引 " + idxOrder.join(",") + " ｜ 期望 " + expect.join(","));
      /* 快照取在**归档之后、重排之前** —— 重排只该搬运，不该增删节 */
      const before3 = fs3.flatMap(f => bodyHash(readIn(tmp, f)));
      runArch(tmp, ["--rebalance", "--apply", "--max-lines=500"]);
      const fs4 = filesIn(tmp);
      const after3 = fs4.flatMap(f => bodyHash(readIn(tmp, f)));
      chk("③ 重排后所有片 ≤ max+10（每季独立重排）", fs4.every(f => readIn(tmp, f).split("\n").length <= 510),
        fs4.map(f => readIn(tmp, f).split("\n").length).join("/"));
      chk("★ ③ 多季度一起重排：节内逐字节、零丢失",
        after3.length === before3.length && before3.every(h => after3.indexOf(h) >= 0),
        before3.length + " 节 → " + after3.length + " 节");
      chk("③ 重排不串季（仍每文件单季度）", fs4.every(f => quartersIn(f).length === 1));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  /* ④ 保留期 `--keep-quarters=N`：`docs/roadmap/` 只留最近 N 季，更早的**移出仓库**（不是删）
   *   —— 停车区是 `backups/`（`.gitignore` 忽略）⇒ 离开版控但仍在本机。
   *   为什么必须端到端测：这条路径**只在"磁盘上真有 >N 个季度"时才做事**，
   *   而本仓当前只有 1 个季度 ⇒ 真仓里跑它永远是 no-op，"移错了/删了"永远看不出来。 */
  const QSET = [["2025-Q1", "2025-02-10"], ["2025-Q2", "2025-05-10"], ["2025-Q3", "2025-08-10"],
    ["2025-Q4", "2025-11-10"], ["2026-Q1", "2026-02-10"], ["2026-Q2", "2026-05-10"]];
  function quarterSandbox() {
    const tmp = sandbox(2, 30, null);            /* 主文件 2 节都落在 2026-Q3 ⇒ 本次无节可搬，单看保留期 */
    QSET.forEach(([q, d]) => fs.writeFileSync(path.join(tmp, "docs", "roadmap", q + ".md"),
      "# 归档 " + q + "\n\n" + mkSec("K" + q, 40, d) + "\n"));
    return tmp;
  }
  const parkOf = tmp => {
    const d = path.join(tmp, "backups", "roadmap-archive");
    return fs.existsSync(d) ? fs.readdirSync(d).sort() : [];
  };
  const KEEP4 = ["2025-Q3.md", "2025-Q4.md", "2026-Q1.md", "2026-Q2.md"];   /* 最近 4 季 */
  const DROP4 = ["2025-Q1.md", "2025-Q2.md"];                              /* 更早的 2 季 */
  const t6 = quarterSandbox();
  try {
    runArch(t6, ["--keep-quarters=4"]);          /* dry-run：只报不做 */
    chk("④ dry-run 不搬（保留期同样先看不做）", filesIn(t6).length === 6 && parkOf(t6).length === 0,
      filesIn(t6).length + " 季 / 停车区 " + parkOf(t6).length);
    const before6 = {}; filesIn(t6).forEach(f => before6[f] = readIn(t6, f));
    runArch(t6, ["--keep-quarters=4", "--apply"]);
    const kept6 = filesIn(t6), park6 = parkOf(t6);
    const parkDir6 = path.join(t6, "backups", "roadmap-archive");
    const unzip = f => zlib.gunzipSync(fs.readFileSync(path.join(parkDir6, f))).toString("utf8");
    chk("★ ④ 保留期 4 季 ⇒ docs/roadmap/ 只剩最近 4 季、更早的被移出",
      JSON.stringify(kept6) === JSON.stringify(KEEP4), kept6.join(","));
    chk("★ ④ 被移出的季度落到 backups/roadmap-archive/ 且**默认压成 .md.gz**（保留期只移不删）",
      JSON.stringify(park6) === JSON.stringify(DROP4.map(f => f + ".gz")), park6.join(","));
    chk("★ ④ 压缩后仍**逐字节**等于搬运前（gunzip 后比对，不是「看着像」）",
      park6.every(f => unzip(f) === before6[f.replace(/\.gz$/, "")]),
      park6.length + " 个文件：" + park6.join(","));
    chk("★ ④ 零丢失：6 季的内容全在（4 留 + 2 压在停车区）",
      kept6.concat(park6).length === 6 && kept6.every(f => readIn(t6, f) === before6[f]),
      "留 " + kept6.length + " / 移 " + park6.length);
    const idx6 = fs.readFileSync(path.join(t6, "docs", "roadmap.md"), "utf8");
    chk("④ 索引只列保留的 4 季（被移出的不再列）",
      kept6.every(f => idx6.indexOf(f) > 0) && park6.every(f => idx6.indexOf(f) < 0),
      "索引里 park 命中 " + park6.filter(f => idx6.indexOf(f) >= 0).join(","));
    chk("★ ④ 索引写明保留期与去处（读者知道去哪找旧节）",
      /保留期 4 季/.test(idx6) && /backups\/roadmap-archive/.test(idx6));
    const sig6 = kept6.join(",") + "|" + park6.join(",");
    runArch(t6, ["--keep-quarters=4", "--apply"]);      /* 幂等：不许把停车区搬回来，也不许二次移出 */
    chk("★ ④ 幂等（再跑一次既不搬回、也不二次移出）", filesIn(t6).join(",") + "|" + parkOf(t6).join(",") === sig6,
      filesIn(t6).join(",") + " | " + parkOf(t6).join(","));
  } finally { fs.rmSync(t6, { recursive: true, force: true }); }

  const t7 = quarterSandbox();                   /* `--keep-quarters=0` = 关闭清理 */
  try {
    runArch(t7, ["--keep-quarters=0", "--apply"]);
    chk("★ ④ --keep-quarters=0 ⇒ 一季都不移（仍 6 季、停车区为空）",
      filesIn(t7).length === 6 && parkOf(t7).length === 0, filesIn(t7).length + " 季");
    chk("④ 关闭清理时索引写的是「不限」",
      /保留期：\*\*不限\*\*/.test(fs.readFileSync(path.join(t7, "docs", "roadmap.md"), "utf8")));
  } finally { fs.rmSync(t7, { recursive: true, force: true }); }

  const t8 = quarterSandbox();                   /* 非法的 N 必须**报错**，不能静默当成 0/NaN */
  try {
    let code = 0, msg = "";
    try { runArch(t8, ["--keep-quarters=abc", "--apply"]); } catch (e) { code = e.status; msg = String(e.stdout || "") + String(e.stderr || ""); }
    chk("★ ④ --keep-quarters 非整数 ⇒ 退出码 1（NaN 静默降级会绕过保留期）", code === 1 && /keep-quarters/.test(msg),
      "exit=" + code + " " + msg.trim().split("\n").pop());
    chk("④ 报错时**没动**任何文件", filesIn(t8).length === 6 && parkOf(t8).length === 0);
  } finally { fs.rmSync(t8, { recursive: true, force: true }); }

  /* ⑤ 停车区的压缩与"不碰杂项"：默认压（内容一字不丢）+ `--no-park-gzip` 保留原文 + 只认季度名 */
  const t9 = quarterSandbox();
  try {
    const parkDir9 = path.join(t9, "backups", "roadmap-archive");
    fs.mkdirSync(parkDir9, { recursive: true });
    const stray1 = "不是季度文件（谁放这儿的）\n", stray2 = "# notes\n\n普通 markdown，不以 年-季 开头\n";
    fs.writeFileSync(path.join(parkDir9, "读我.txt"), stray1);
    fs.writeFileSync(path.join(parkDir9, "notes.md"), stray2);
    const before9 = {}; filesIn(t9).forEach(f => before9[f] = readIn(t9, f));
    runArch(t9, ["--keep-quarters=4", "--apply", "--no-park-gzip"]);
    chk("★ ⑤ --no-park-gzip ⇒ 停车区保留原始 .md（可直接 grep / 编辑器读）",
      JSON.stringify(parkOf(t9)) === JSON.stringify(DROP4.concat(["notes.md", "读我.txt"]).sort()), parkOf(t9).join(","));
    chk("⑤ 保留原文时内容与搬运前逐字节相同",
      DROP4.every(f => fs.readFileSync(path.join(parkDir9, f), "utf8") === before9[f]));
    runArch(t9, ["--keep-quarters=4", "--apply"]);          /* 默认压：只压季度 .md，杂项一动不动 */
    chk("★ ⑤ 默认压缩只压季度文件，停车区里的杂项**一个都不碰**",
      JSON.stringify(parkOf(t9)) === JSON.stringify(["2025-Q1.md.gz", "2025-Q2.md.gz", "notes.md", "读我.txt"]),
      parkOf(t9).join(","));
    chk("★ ⑤ 杂项内容原样（没被压、没被移、没被删）",
      fs.readFileSync(path.join(parkDir9, "读我.txt"), "utf8") === stray1 &&
      fs.readFileSync(path.join(parkDir9, "notes.md"), "utf8") === stray2);
    chk("★ ⑤ 压缩后可原样取回（gunzip 逐字节等于搬运前）",
      ["2025-Q1.md", "2025-Q2.md"].every(f =>
        zlib.gunzipSync(fs.readFileSync(path.join(parkDir9, f + ".gz"))).toString("utf8") === before9[f]));
    const mtBefore = fs.statSync(path.join(parkDir9, "读我.txt")).mtimeMs;
    runArch(t9, ["--keep-quarters=4", "--apply"]);          /* 幂等：已压过的不再压 */
    chk("★ ⑤ 二次运行不重复压、也不报错（幂等）",
      JSON.stringify(parkOf(t9)) === JSON.stringify(["2025-Q1.md.gz", "2025-Q2.md.gz", "notes.md", "读我.txt"]) &&
      fs.statSync(path.join(parkDir9, "读我.txt")).mtimeMs === mtBefore);
  } finally { fs.rmSync(t9, { recursive: true, force: true }); }

  /* ⑥ M1 的守卫：**移出前**必须打印「这一季在 git 里能不能逐字节取回」——
   *   移进停车区之后再被删就真没了，所以这句警告是"删得放心"的唯一依据，不能静默。 */
  const { execFileSync: exec6 } = require("child_process");
  const t10 = quarterSandbox();                       /* 不在 git 仓库里 ⇒ 按「唯一副本」对待 */
  try {
    const out = runArch(t10, ["--keep-quarters=4"]);
    chk("★ ⑥ 不在 git 仓库里 ⇒ 移出前警告「无法判断能否取回、按唯一副本对待」",
      /保留期 4 季/.test(out) && /不在 git 仓库里/.test(out) && /唯一副本/.test(out),
      (out.split("\n").filter(l => /·\s*2025-Q1/.test(l))[0] || "").trim().slice(0, 100));
  } finally { fs.rmSync(t10, { recursive: true, force: true }); }

  const t11 = quarterSandbox();                       /* 真 git 仓库 + 已提交 ⇒ 报「✓ 都能取回」 */
  try {
    const g = a => exec6("git", a, { cwd: t11, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    g(["init", "-q"]); g(["config", "user.email", "t@t"]); g(["config", "user.name", "t"]);
    g(["add", "docs/roadmap"]); g(["commit", "-q", "-m", "arch"]);
    const out = runArch(t11, ["--keep-quarters=4"]);
    chk("★ ⑥ 归档分片在 git 里且内容一致 ⇒ 报「✓ N 个分片都能从 git 逐字节取回（之后删得放心）」",
      /✓ 1 个分片都能从 git 逐字节取回/.test(out), (out.split("\n").filter(l => /·\s*2025-Q1/.test(l))[0] || "").trim().slice(0, 100));
    fs.writeFileSync(path.join(t11, "docs", "roadmap", "2025-Q2.md"), "# 改过了没提交\n\n## 丁、改后（2025-05-10）\n新内容\n");
    const out2 = runArch(t11, ["--keep-quarters=4"]);
    chk("★ ⑥ 改过没提交的那一季 ⇒ 单独点名「1/1 个分片不在 git 里」（不因为同批别人在 git 就放过）",
      /⚠ 1\/1 个分片\*\*不在 git 里\*\*/.test(out2), (out2.split("\n").filter(l => /·\s*2025-Q2/.test(l))[0] || "").trim().slice(0, 100));
  } finally { fs.rmSync(t11, { recursive: true, force: true }); }
}

section("9. 清理器：停车区**默认不删**、显式点名也只删「git 里取的回」的（端到端，临时目录）");
{
  /* 为什么必须测：`cleanup.js` 是**破坏性**脚本（默认 dry-run、`--apply` 真删），而停车区里的季度
   *   **不可重生成**（可能连 git 里都没有）⇒ 两条不变量必须由机器守，不能只靠注释：
   *     ① 默认路径（含全量 `--apply`）**永远不碰**停车区；
   *     ② 显式 `--only=park --apply` 也只删「内容与 `HEAD:docs/roadmap/<同名>` 逐字节相同」的，
   *        取不回来的要额外 `--force`（且年龄按**季度结束日**算，当季永不删）。 */
  const os = require("os"), { execFileSync } = require("child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh_cl_"));
  const park = path.join(tmp, "backups", "roadmap-archive");
  fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
  fs.mkdirSync(park, { recursive: true });
  fs.copyFileSync(path.join(DIR, "scripts", "cleanup.js"), path.join(tmp, "scripts", "cleanup.js"));
  fs.copyFileSync(path.join(DIR, "scripts", "archive_roadmap.js"), path.join(tmp, "scripts", "archive_roadmap.js"));
  const md1 = "# 旧\n\n## 甲、旧节（2025-02-10）\n" + Array.from({ length: 30 }, (_, k) => "行 " + k).join("\n") + "\n";
  fs.writeFileSync(path.join(park, "2025-Q1.md"), md1);
  fs.writeFileSync(path.join(park, "2025-Q2.md.gz"), zlib.gzipSync(Buffer.from("# 旧 2\n\n## 乙、旧节（2025-05-10）\n内容\n")));
  fs.writeFileSync(path.join(park, "2026-Q3.md"), "# 当季\n\n## 丙、当季（2026-09-10）\n当季不该被删\n");   /* 未结束 ⇒ 永不删 */
  /* 两类"报告要区分开"的东西：判据**永远碰不到**的目录 / 判据匹配到但**还没到期**的文件 */
  fs.mkdirSync(path.join(tmp, "backups", "dump"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "backups", "dump", "big.bin"), Buffer.alloc(4096, 7));
  fs.writeFileSync(path.join(tmp, "backups", "fresh.pre400"), "刚生成的副本，还没到 30 天\n");
  const runClean = args => execFileSync(process.execPath, ["scripts/cleanup.js"].concat(args), { cwd: tmp, encoding: "utf8" });
  const parkNow = () => fs.readdirSync(park).sort().join(",");
  try {
    /* ---- ① 不在 git 仓库里：怎么点都不许删，要 --force ---- */
    const out1 = runClean(["--apply", "--only=park", "--days=30"]);   /* 最危险的一条：APPLY + 点名 park */
    chk("★ 9 没有 git 佐证时，`--apply --only=park` 后停车区**一个都没少**",
      parkNow() === "2025-Q1.md,2025-Q2.md.gz,2026-Q3.md", parkNow());
    chk("★ 9 并且明说「git 里取不回来 ⇒ 本次不删、要 --force」（不让人以为清过了）",
      /取不回来/.test(out1) && /--force/.test(out1) && /本次\*\*不删\*\*|不删/.test(out1));
    chk("★ 9 未压缩的 .md 内容也没被动", fs.readFileSync(path.join(park, "2025-Q1.md"), "utf8") === md1);
    const out2 = runClean(["--apply"]);                       /* 全量 apply：停车区同样必须原地不动 */
    chk("★ 9 默认全量 `--apply` 也不动停车区（park 不进默认计划）", parkNow() === "2025-Q1.md,2025-Q2.md.gz,2026-Q3.md");
    chk("★ 9 报告点出停车区体量与「压缩后实测」预估（数字来自归档器的 --list-park）",
      /停车区 backups\/roadmap-archive\//.test(out2) && /压缩后实测/.test(out2),
      (out2.split("\n").filter(l => /停车区 backups/.test(l))[0] || "").trim().slice(0, 120));
    chk("★ 9 报告区分「判据碰不到」（dump/）与「匹配到但没到期」（fresh.pre400）—— 不混为一谈",
      /判据碰不到/.test(out2) && /还没到 30 天/.test(out2) && /backups[\\/]dump/.test(out2) && /fresh\.pre400/.test(out2));
    chk("★ 9 没到期的匹配文件**没被 --apply 删掉**（年龄判据真的生效）",
      fs.existsSync(path.join(tmp, "backups", "fresh.pre400")) && fs.existsSync(path.join(tmp, "backups", "dump", "big.bin")));
    const out3 = runClean(["--apply", "--only=park", "--days=30", "--force"]);
    chk("★ 9 `--force` 才删 —— 删掉**两个已结束**的季度，当季 `2026-Q3`（未结束）仍在",
      parkNow() === "2026-Q3.md" && /已删除 2 个（其中停车区 2 个）/.test(out3), parkNow());
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  /* ---- ② 真 git 仓库：已提交的季度可安全删；**提交后又改过**的不许删（比的是内容不是路径） ---- */
  const tg = fs.mkdtempSync(path.join(os.tmpdir(), "dsh_clg_"));
  const parkG = path.join(tg, "backups", "roadmap-archive");
  fs.mkdirSync(path.join(tg, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(tg, "docs", "roadmap"), { recursive: true });
  fs.mkdirSync(parkG, { recursive: true });
  fs.copyFileSync(path.join(DIR, "scripts", "cleanup.js"), path.join(tg, "scripts", "cleanup.js"));
  fs.copyFileSync(path.join(DIR, "scripts", "archive_roadmap.js"), path.join(tg, "scripts", "archive_roadmap.js"));
  const git = a => execFileSync("git", a, { cwd: tg, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git(["init", "-q"]);
    git(["config", "user.email", "t@t"]); git(["config", "user.name", "t"]);
    fs.writeFileSync(path.join(tg, "docs", "roadmap", "2024-Q1.md"), "# 2024-Q1\n\n## 甲（2024-02-10）\n原样提交\n");
    fs.writeFileSync(path.join(tg, "docs", "roadmap", "2024-Q2.md"), "# 2024-Q2\n\n## 乙（2024-05-10）\n提交时的版本\n");
    git(["add", "docs/roadmap"]); git(["commit", "-q", "-m", "archive"]);
    fs.writeFileSync(path.join(tg, "docs", "roadmap", "2024-Q2.md"), "# 2024-Q2\n\n## 乙（2024-05-10）\n后来又改了、没提交\n");
    fs.renameSync(path.join(tg, "docs", "roadmap", "2024-Q1.md"), path.join(parkG, "2024-Q1.md"));
    fs.renameSync(path.join(tg, "docs", "roadmap", "2024-Q2.md"), path.join(parkG, "2024-Q2.md"));
    const lp = JSON.parse(execFileSync(process.execPath, ["scripts/archive_roadmap.js", "--list-park"], { cwd: tg, encoding: "utf8" }));
    const g1 = lp.items.filter(x => x.f === "2024-Q1.md")[0], g2 = lp.items.filter(x => x.f === "2024-Q2.md")[0];
    chk("★ 9 `--list-park` 给出「季度结束多少天」与「能否从 git 逐字节取回」两栏（消费方不再自己算）",
      lp.gitAvailable === true && lp.gitRev === "HEAD" && g1.endedDaysAgo > 365 && g2.endedDaysAgo > 365,
      "gitAvailable=" + lp.gitAvailable + " 2024-Q1=" + g1.endedDaysAgo + "天 inGit=" + g1.inGit + " / 2024-Q2 inGit=" + g2.inGit);
    chk("★ 9 内容与 git blob 相同 ⇒ inGit=true；**提交后又改过** ⇒ inGit=false（比内容、不比路径）",
      g1.inGit === true && g2.inGit === false);
    const outf = execFileSync(process.execPath, ["scripts/cleanup.js", "--apply", "--only=park", "--days=30"], { cwd: tg, encoding: "utf8" });
    chk("★ 9 已提交的季度被真删、改过没提交的**留在原地**并点名要 --force",
      fs.readdirSync(parkG).join(",") === "2024-Q2.md" && /取不回来/.test(outf) && /2024-Q2\.md/.test(outf),
      fs.readdirSync(parkG).join(","));
    chk("9 删掉的那个确实进过 git（内容可从 HEAD 取回，不是真丢）",
      git(["cat-file", "blob", "HEAD:docs/roadmap/2024-Q1.md"]) === "# 2024-Q1\n\n## 甲（2024-02-10）\n原样提交\n");
  } finally { fs.rmSync(tg, { recursive: true, force: true }); }
}

console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
