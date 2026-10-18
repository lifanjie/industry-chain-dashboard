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
  const FALSE_DOC = { "loop-rules": "**表里就是这 99 条**", "loop-phases": "清单共 9 个", "loop-chain-steps": "（12 步收盘链）", "loop-ledger-cap": "保留最近 999 轮", "loop-recent-days": "`--recent-days`（默认 8）", "loop-guards-plan": "守卫在**九套**里", "loop-guards-agents": "守卫在**九套**", "ws-size": "工作树（**不含** `.git` / `node_modules`）实测 **9999** 个文件 / **999** MB，其中 **3**%", "ws-code-mb": "真正的源码/配置/测试/文档只有 **999** MB" };
  Object.keys(FALSE_DOC).forEach(id => { const c = C.DOC_CLAIMS.filter(x => x.id === id)[0]; const r = c ? C.checkDocClaims({ [c.file]: FALSE_DOC[id] }, [c])[0] : { ok: false }; chk("★ 文档 claim `" + id + "` 抓到假数字", c != null && r.ok === false); });
  /* ★ N210：claim 解析器此前有个**静默通过**的洞 —— `parseInt` 给 `NaN` 时 `Math.abs(NaN - w) > tol` 恒为 false。
   *   加 `loop-guards-*`（这两句文档写的是**中文数字**：十二套）时正好踩到：正则认了、值解不出来。
   *   现在"解析不出来"必须**报错**（门禁自身的故障不许当通过），中文数字也必须真的能解。 */
  const numClaim = C.DOC_CLAIMS.filter(x => x.id === "loop-guards-agents")[0];
  const nanRes = C.checkDocClaims({ "AGENTS.md": "守卫在**十十套**" }, [numClaim])[0];
  chk("★ N210：claim 捕获到**解析不出**的数字 ⇒ 报错并点明「别让它静默通过」（NaN 不许当通过）",
    nanRes.ok === false && /解析不出来/.test(nanRes.detail), nanRes.detail);
  chk("★ N210：中文数字解析正确（十二=12 · 八=8 · ASCII 20 照收 · 十十=NaN 由上面那条兜）",
    numClaim.parse("十二") === 12 && numClaim.parse("八") === 8 && numClaim.parse("20") === 20 && Number.isNaN(numClaim.parse("十十")));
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
  /* ★ N179：`DSH_DATA_DIR` 必须**真能**重定向 `static_paths` —— 否则 `PUB = SP.resolveStatic(rel) || path.join(DIR, rel)`
   *   与 `data_root.DATA` 会**各读一个根**（同一批套件里两台真相），AGENTS.md 那句"`DSH_DATA_DIR` 可整体重定向"
   *   在这条路上也不成立（实测：`data_root.DATA` 跟着走、`resolveStatic` 照旧回仓库 `data/`）。
   *   ⚠ 子进程真跑（同进程 `require` 缓存看不到新 env）；顺带钉**越界**：从 data 根写 `../server.js` 必须拒绝
   *   （旧实现只判"在不在仓库里" ⇒ 从 `data/` 能逃到仓库根，实测旧行为返回 `D:\dsh\server.js`）。 */
  chk("★ N179：`DSH_DATA_DIR` 对 `SP.resolveStatic` 生效，且 `../` 越出**它自己那个根**一律拒绝",
    (() => { const tmpRoot = fs.mkdtempSync(path.join(require("os").tmpdir(), "sp179-")); try {
      fs.writeFileSync(path.join(tmpRoot, "probe179.json"), "{}", "utf8");
      const out = String(require("child_process").execFileSync(process.execPath, ["-e", "const S=require(" + JSON.stringify(path.join(DIR, "static_paths.js")) + ");process.stdout.write([S.resolveStatic('probe179.json')||'-',String(S.resolveStatic('../server.js'))].join('|'))"], { encoding: "utf8", env: Object.assign({}, process.env, { DSH_DATA_DIR: tmpRoot }) }));
      return out.indexOf(tmpRoot) === 0 && /\|null$/.test(out) && SP.resolveStatic("../server.js") === null &&
        /* ★ N188：这条**自己不许在设了 `DSH_DATA_DIR` 时判红**（实测：夹具 harness 里它会红 —— 是我的守卫写死了"默认根"）
         *   ⇒ 跟着 env 走：设了就比它，没设才比 `<仓库>/data`。 */
        SP.DATA_ROOT === path.resolve(process.env.DSH_DATA_DIR || path.join(DIR, "data"));
    } finally { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { } } })(),
    "重定向命中临时根 ｜ 越界 null ｜ `DATA_ROOT` 默认就是 `<仓库>/data`");
  /* ★ SW 禁用态（fetch handler 无 respondWith）：SHELL 内容变但 CACHE 不变 ⇒ 不报违例，只记 note。
   *   防止对已有意禁用的架构变更反复要求 bump 版本号（SW 禁用后 CACHE 失去意义）。 */
  const swDisabled = C.compareShell({ cache: "v1", digest: "bbb", unresolved: ["m"], count: 3, disabled: true }, base());
  chk("★ SW 禁用时：内容变了但没升 CACHE ⇒ 无违例，只记 note",
    swDisabled.violations.length === 0 && swDisabled.notes.some(n => /禁用/.test(n)),
    "violations=" + swDisabled.violations.join(";") + " notes=" + swDisabled.notes.join(";"));
  /* ★ SW 禁用态负向：disabled=false 时同输入必须仍报违例（守卫不许空转） */
  const swEnabled = C.compareShell({ cache: "v1", digest: "bbb", unresolved: ["m"], count: 3, disabled: false }, base());
  chk("★ SW 启用时：内容变了但没升 CACHE ⇒ 仍报违例（disabled=false 走老路径）",
    swEnabled.violations.length === 1 && /CACHE 仍是 v1/.test(swEnabled.violations[0]),
    swEnabled.violations[0] || "");
}

section("4. 门禁只许变强 —— 命令 / 规则数 / 断言数");
{
  const base = { checkCmds: ["node a.js", "node b.js"], testAllCmds: ["node a.js"], lintRules: 6, asserts: { "x.js": 10 }, suites: ["test/x.js"] };
  /* ★ N391：`suites` 是 checklist 的**全路径**（`test/x.js`），`asserts` 的键是**裸名**（`x.js`）。
   *   helper 一次写对 ⇒ 下面每条用例都带上它（否则"新套件未入基线"那条守卫会把**既有用例**也判成违例）。 */
  const G4 = (o) => Object.assign({ checkCmds: base.checkCmds, testAllCmds: base.testAllCmds, lintRules: 6, asserts: { "x.js": 10 }, suites: ["test/x.js"] }, o || {});
  const same = C.compareGates(G4(), base);
  chk("完全一致 ⇒ 无违例", same.violations.length === 0, same.violations.join(";"));
  const added = C.compareGates(G4({ checkCmds: ["node a.js", "node b.js", "node c.js"], lintRules: 7, asserts: { "x.js": 12 } }), base);
  chk("变强（加命令/加规则/加断言）⇒ 放行", added.violations.length === 0);
  const dropped = C.compareGates(G4({ checkCmds: ["node a.js"] }), base);
  chk("★ 从 check 里摘掉一条命令 ⇒ 违例", dropped.violations.some(v => /node b\.js/.test(v) && /被移除/.test(v)), dropped.violations.join(";"));
  const fewerRules = C.compareGates(G4({ lintRules: 5 }), base);
  chk("★ lint 规则数下降 ⇒ 违例", fewerRules.violations.some(v => /规则数从 6 降到 5/.test(v)));
  const fewerAsserts = C.compareGates(G4({ asserts: { "x.js": 4 } }), base);
  chk("★ 删断言让门变绿 ⇒ 违例", fewerAsserts.violations.some(v => /断言站点从 10 降到 4/.test(v)), fewerAsserts.violations.join(";"));
  const goneTest = C.compareGates(G4({ asserts: {} }), base);
  chk("★ 整个测试文件消失 ⇒ 违例", goneTest.violations.some(v => /不见了/.test(v)));
  /* ★ N391：**新套件必须先入断言站点基线** —— 旧实现只遍历 `base.asserts` 的键，
   *   于是新加的 `test_*.js` 一律无人看守（实测 2026-10-03：47 个文件里 45 个有基线，
   *   缺的正是刚建的两套固定向量）。三条用例：全盖住 ⇒ 放行；漏一个 ⇒ 点名；清单取不到 ⇒ 违例。 */
  const covOk = C.compareGates(G4({ suites: ["test/x.js"] }), base);
  chk("★ N391：CHECK 里的套件都入过基线 ⇒ 放行", !covOk.violations.some(v => /没有覆盖/.test(v)), covOk.violations.join(";"));
  const covGap = C.compareGates(G4({ suites: ["test/x.js", "test/new_one.js"] }), base);
  chk("★ N391：**新套件未入基线 ⇒ 违例并点名**（否则它内部的断言被删光也不会红）",
    covGap.violations.some(v => /没有覆盖/.test(v) && /new_one\.js/.test(v)) && !/没有覆盖[^]*x\.js/.test(covGap.violations.join(";")),
    covGap.violations.join(";"));
  const noSuites = C.compareGates(G4({ suites: undefined }), base);
  chk("★ N391：取不到套件清单 ⇒ 违例（守卫不得静默放行）", noSuites.violations.some(v => /取不到 CHECK 里的套件清单/.test(v)));
  const noSuites2 = C.compareGates(G4({ suites: undefined, asserts: { "x.js": 10 } }), { checkCmds: base.checkCmds, testAllCmds: base.testAllCmds, lintRules: 6, asserts: { "x.js": 10 } });
  chk("★ N391 自测（守卫不许空转）：**旧基线**（无 `suites` 概念）喂进来也判违例，不是「没意见」", noSuites2.violations.some(v => /取不到/.test(v)));
  const noBase = C.compareGates({ checkCmds: [], testAllCmds: [], lintRules: 0, asserts: {}, suites: [] }, undefined);
  chk("没有基线 ⇒ 违例", noBase.violations.length === 1);
  /* ★ N167：**棘轮自己的常量**此前没有任何守卫（实测 `grep HARD_CAP|TOLERANCE test/` = **0 处**）——
   *   把 `lint.js` 的容差从 5 调到 999，文件长度规则就**一条都不报**（门面上还写着"热点文件只许拆分"）；
   *   `DOC_CLAIMS[].tol` 的带宽同理（放宽了，文档里的假数字也不再红）。两处都进棘轮，只许收紧。 */
  const LINT_SRC167 = fs.readFileSync(path.join(DIR, "scripts", "lint.js"), "utf8");
  chk("★ N167：真 `scripts/lint.js` 的两个棘轮常量在写死的上限内（`TOLERANCE ≤ 5`、`HARD_CAP ≤ 800`），且 `gateState()` 真的把它们带出来（否则检查会被静默跳过）",
    (() => { const k = C.lintKnobs(LINT_SRC167), g = C.gateState();
      return k.tolerance != null && k.tolerance <= 5 && k.hardCap != null && k.hardCap <= 800 &&
        !!g.lintKnobs && g.lintKnobs.tolerance === k.tolerance && g.lintKnobs.hardCap === k.hardCap; })(),
    JSON.stringify(C.lintKnobs(LINT_SRC167)) + " / gateState=" + JSON.stringify((C.gateState() || {}).lintKnobs));
  chk("★ N167：合成 `TOLERANCE = 999` / `HARD_CAP = 99999` ⇒ **判违例**（只许收紧）；claim 容差**升**也判违例；而对齐基线时干净（守卫不许空转）",
    (() => {
      const b = Object.assign({}, base, { lintKnobs: { tolerance: 5, hardCap: 800 }, claimTols: { "ws-size": [12, 2, 1] } });
      const bad = C.compareGates(Object.assign({}, b, { lintKnobs: { tolerance: 999, hardCap: 99999 } }), b);
      const tolUp = C.compareGates(Object.assign({}, b, { claimTols: { "ws-size": [120, 2, 1] } }), b);
      return bad.violations.some(v => /只许收紧/.test(v)) && C.compareGates(b, b).violations.length === 0 &&
        tolUp.violations.some(v => /带宽只许收窄/.test(v)) && C.claimTols([{ id: "x", tol: [1, 2] }]).x.join() === "1,2" &&
        C.lintKnobs("const TOLERANCE = 999;").tolerance === 999 && C.lintKnobs("没有这个常量").tolerance === null;
    })(),
    "（合成超上限/带宽放宽都判违例；对齐基线则干净）");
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
  /* ★ N134：**反向也钉一条** —— 上面 `compareCi` 只保证 `check ⊆ ci`（本机跑的都进了 CI），
   *   而「**CI 跑、本机不跑**」那一侧一直没有守卫：实测 2026-09-28，`deploy/ci.sh:61` 的
   *   `loop_a4_selfcheck` 就是**唯一**这种（本地 `npm run check` 全绿也照样漏掉 A4 那一类：中文路径的提交
   *   必然 `fatal` ⇒ 永久脏树）。"本机绿、CI 红"正是本仓点过名的坑，只是方向相反 ⇒ 这里把两侧都钉住。
   *   落点有三种（都算覆盖）：① 在 `check` 的清单里；② 被某条 **lint 规则**跑（`structure_audit --check`
   *   在 ③、`constraints --check` 在 ⑥）；③ 被某个**在册套件真 spawn**（脚本名与 `spawnSync(`/`execFileSync(`
   *   在**同一行** —— N133 给 A4 自检就是这么办的）。 */
  const ciSrc = fs.readFileSync(path.join(DIR, "deploy", "ci.sh"), "utf8");
  const ciCmds = ciSrc.split("\n").filter(l => /^\s*run\s+/.test(l))
    .map(l => l.replace(/^\s*run\s+/, "").replace(/^"[^"]*"\s+/, "").replace(/^'[^']*'\s+/, "").trim()).filter(c => /^node /.test(c));
  const chkCmds = C.splitCmds(require(path.join(DIR, "package.json")).scripts.check);
  const lintSrc = fs.readFileSync(path.join(DIR, "scripts", "lint.js"), "utf8");
  const suiteSrc = chkCmds.filter(c => /^node test\//.test(c)).map(c => fs.readFileSync(path.join(DIR, c.replace(/^node /, "")), "utf8")).join("\n");
  const covered = (c) => chkCmds.indexOf(c) >= 0
    || (/structure_audit\.js/.test(c) && /structure_audit\.js/.test(lintSrc)) || (/constraints\.js/.test(c) && /constraints\.js/.test(lintSrc))
    /* ⚠ 用**文件名**匹配而不是整条路径：套件里写的是 `P("scripts", "loop_a4_selfcheck.js")`（两段字符串），
     *   整条 `scripts/x.js` 反而匹配不到（第一版就是这样自证过严的）。同一条 spawn 行上必须有 spawn/exec 调用。 */
    || suiteSrc.split("\n").some(l => l.indexOf(path.basename(c.replace(/^node /, ""))) >= 0 && /spawnSync\(|execFileSync\(/.test(l));
  const missing = ciCmds.filter(c => !covered(c));
  chk("★ N134：`deploy/ci.sh` 跑的**每一条** `node …` 都必须在 `npm run check` 里有落点（清单里 / 被 lint 规则跑 / 被在册套件真 spawn）—— 否则「本机绿」不等于「CI 绿」",
    ciCmds.length >= 30 && chkCmds.length >= 28 && missing.length === 0,
    "ci " + ciCmds.length + " 条 / check " + chkCmds.length + " 条" + (missing.length ? " / **只 CI 跑**：" + missing.join("、") : " / 无只-CI-跑的"));
  chk("★ N134 自测（守卫不许空转）：拿一条**谁都不跑**的命令喂同一个判据 ⇒ 必须判「没落点」", !covered("node scripts/__nobody_runs_this__.js"),
    "（判据不是恒真：合成命令被判未覆盖）");
}

section("5b. 运行期断言数棘轮（assert_counts）—— 静态棘轮看不见的那一半");
{
  /* 为什么单独测：静态棘轮数 `chk(` 次数，拦不住 `if (false) chk(...)`／提前 return 这类**运行期空转**。
   * 这里把"解析 + 比较 + 防洗白"三件事都钉住，并防空转（基线必须真实存在且已接进 check）。 */
  const AC = require(path.join(DIR, "scripts", "assert_counts.js"));
  const ACSRC = fs.readFileSync(path.join(DIR, "scripts", "assert_counts.js"), "utf8");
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
  /* ★ N163：**基线偏松**（当前远高于基线 ⇒ 掉下去也仍然绿）要提示，但**不许**判违例（否则"基线没跟上"就变红门）。 */
  chk("★ N163：基线偏松 ⇒ 给一条**提示**且不判违例；正常/微升/持平都**不许**提（防噪音）",
    AC.compareRuntime(rb, { "test/a.js": 40 }).violations.length === 0 && AC.compareRuntime(rb, { "test/a.js": 40 }).notes.some(x => /偏松/.test(x)) &&
    !AC.compareRuntime(rb, { "test/a.js": 12 }).notes.some(x => /偏松/.test(x)) &&
    !AC.compareRuntime(rb, { "test/a.js": 10 }).notes.some(x => /偏松/.test(x)) &&
    /\u504f\u677e/.test(fs.readFileSync(path.join(DIR, "scripts", "assert_counts.js"), "utf8")), "偏松提示在、正常/微升不提");
  /* ★ N191：把「本机没生成数据」与「断言被掏空」分开 —— 这是**读表的人**（运维/agent）最容易搞错的一步。 */
  chk("★ N191：数据根缺生成物 ⇒ 说得出**缺哪几个**（凭它把『机器没数据』与『断言被掏空』分开）",
    AC.dataStateProblems("/x", () => true).length === 0 &&
    JSON.stringify(AC.dataStateProblems("/x", f => f !== "picks_data.js")) === JSON.stringify(["picks_data.js"]));
  chk("★ N191：门禁模式判红时**必须**印出那句读法（否则十几次违例会被当成代码缺陷去回滚）",
    /读法（N191）/.test(ACSRC) && /dataStateProblems/.test(ACSRC), "看 assert_counts.js 的门禁分支");
  const abPath = path.join(DIR, "scripts", "assert_counts.json");
  const ab = fs.existsSync(abPath) ? JSON.parse(fs.readFileSync(abPath, "utf8")) : null;
  chk("★ 真实基线存在且 ≥9 个套件（<9 说明这套棘轮被拆过）", !!(ab && ab.counts && Object.keys(ab.counts).length >= 9),
    ab ? Object.keys(ab.counts).length + " 个套件" : "缺");
  const chkCmd = JSON.parse(fs.readFileSync(path.join(DIR, "package.json"), "utf8")).scripts.check;
  chk("★ 已接进 npm run check（否则这条棘轮没人跑）", /scripts\/assert_counts\.js/.test(chkCmd));
  chk("★ 已接进 deploy/ci.sh（否则本机绿、CI 不查）", /scripts\/assert_counts\.js/.test(fs.readFileSync(path.join(DIR, "deploy", "ci.sh"), "utf8")));
}

section("5b2. 门禁成员资格：磁盘上的每个 `test_*.js` 都要么在 `check` 里、要么在**被点名**的「有意离线不跑」名单里");
{
  /* 为什么单列：`npm run check` 是本仓唯一的门，而"新增一个套件、谁都没接"**不会让任何东西变红** ——
   * 一个几百行的守卫就那样躺在 `test/` 里没人跑（本仓把这类叫"唯一守卫靠人记得跑 = 缺口"，见 N93/N102/N133）。
   * 实测 2026-09-28：磁盘上 27 个 `test_*.js`，**24** 个在 `check` 里，**3** 个不在 —— 各有理由，
   * 但"理由"此前只散在 `docs/deploy.md` 的散文里（`deploy/ci.sh` 自己只说了 `test_picks`）。
   * ⇒ 把名单**写进守卫**、并要求每一项都被 `deploy/ci.sh` 或 `AGENTS.md` **点名**：
   * "有意不跑"与"忘了接"从此分得开。 */
  const T = (p) => fs.readFileSync(path.join(DIR, p), "utf8");
  const checkCmd141 = JSON.parse(T("package.json")).scripts.check;
  const onDisk141 = fs.readdirSync(path.join(DIR, "test")).filter(f => /^test_.*\.js$/.test(f)).sort();
  const OFFLINE141 = {
    "test_picks.js": "全套 ≈24 分钟 / 峰值 2.8GB ⇒ 提交前手工跑",
    "test_render_diff.js": "要**跑着的服务** + headless Chrome（发布前手工跑）",
    "test_split_modules.js": "要**跑着的服务** + headless Chrome（发布前手工跑）"
  };
  const spoken141 = T("deploy/ci.sh") + T("AGENTS.md");
  /* 纯函数：给定（盘上清单 / 门里清单 / 白名单）⇒ 谁没归属、名单里谁是僵尸项。自测喂合成数据即可。 */
  const classify141 = (list, gate, offline) => ({
    unregistered: list.filter(f => gate.indexOf("test/" + f) < 0 && !offline[f]),
    stale: Object.keys(offline).filter(f => list.indexOf(f) < 0 || gate.indexOf("test/" + f) >= 0)
  });
  const real141 = classify141(onDisk141, checkCmd141, OFFLINE141);
  chk("★ N141：磁盘上 " + onDisk141.length + " 个 `test_*.js` **全部有归属**（在门里 / 在名单里），且名单里没有僵尸项（盘上已没有、或其实已在门里）——≥25 个（守卫不许空转）",
    onDisk141.length >= 25 && real141.unregistered.length === 0 && real141.stale.length === 0,
    onDisk141.length + " 个在盘上 / 名单 " + Object.keys(OFFLINE141).length + " 个 / 在门里 " + (onDisk141.length - Object.keys(OFFLINE141).length) +
      (real141.unregistered.length ? " / **没接**：" + real141.unregistered.join("、") : "") + (real141.stale.length ? " / **僵尸项**：" + real141.stale.join("、") : ""));
  const unspoken141 = Object.keys(OFFLINE141).filter(f => spoken141.indexOf(f) < 0);
  chk("★ N141：名单里每一项都在 `deploy/ci.sh` 或 `AGENTS.md` 里**被点名**（排除要有据 —— 点名之后「有意不跑」与「忘了接」分得开；只写在这里不算）",
    Object.keys(OFFLINE141).length >= 3 && unspoken141.length === 0,
    "点名 " + Object.keys(OFFLINE141).length + " 个" + (unspoken141.length ? " / **只在守卫里、没有出处**：" + unspoken141.join("、") : "（都有出处）"));
  chk("★ N141 自测（守卫不许空转）：合成「既不在门里也不在名单里」的文件名 ⇒ 必须进 unregistered；而**门里**的文件与**名单里**的文件都不进；名单里「盘上已没有」或「其实已在门里」的 ⇒ 都要进 stale",
    (() => {
      /* ⚠ 合成数据的口径必须与真实调用**一致**：盘上清单是**裸文件名**（`test_loop.js`），门里清单是 `test/<裸名>`。
       *   第一版合成喂了带 `test/` 前缀的名字 ⇒ 判据拼出 `test/test/a.js` ⇒ 自测当场红（这正是自测的用处）。 */
      const s = classify141(["a.js", "b.js", "c.js"], "node test/a.js", { "b.js": "为什么" });
      const t = classify141(["a.js", "c.js"], "node test/a.js && node test/c.js", { "b.js": "盘上已没有", "c.js": "其实在门里" });
      return JSON.stringify(s.unregistered) === '["c.js"]' && s.stale.length === 0 &&
        JSON.stringify(t.unregistered) === "[]" && JSON.stringify(t.stale) === '["b.js","c.js"]';
    })(),
    "合成：没接 " + JSON.stringify(classify141(["a.js", "b.js", "c.js"], "node test/a.js", { "b.js": "x" }).unregistered) +
      " / 僵尸 " + JSON.stringify(classify141(["a.js", "c.js"], "node test/a.js && node test/c.js", { "b.js": "x", "c.js": "y" }).stale));
}

section("5c. roadmap 体量门（主文件上限 + **归档单片上限**）");{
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
  /* ★ N224：超限时给的那条命令里的 `keep` 必须是**算出来的** —— 写死的值可能一节都搬不动
   *   （`keep` 按**全部节**数，而文件开头那些无日期的"结论先行/摘要"节 `keepAlways` 搬不走**也占名额**）。
   *   实测 2026-09-30：主文件 1522 行 / 40 节，门建议的 `--keep=40` 与 `--keep=39` 都印「没有需要归档的节」，
   *   `--keep=38` 才真搬 1 节 / 47 行 ⇒ 照门给的命令跑**没有任何效果**、人卡在那儿。 */
  const RS = require(path.join(DIR, "scripts", "roadmap_sections.js"));
  const synth224 = (sizes) => {                    /* 造一份"主文件"：首节无日期（搬不走），其余带日期 */
    const out = ["# 标题", ""];
    sizes.forEach(s => { out.push("## " + s.h + (s.noDate ? "" : "（2026-09-30）")); for (let k = 0; k < s.n; k++) out.push("x"); });
    return out;
  };
  const L224 = synth224([{ h: "结论先行", n: 10, noDate: true }, { h: "甲", n: 50 }, { h: "乙", n: 50 }, { h: "丙", n: 50 }]);
  const left224 = (k) => {                         /* 按 `--keep=k` 真搬一次后主文件剩多少行 */
    /* ★ 2026-10-05：这里**不再自己复写一遍口径** —— 旧写法内联了 `mv.slice(0, mv.length - k)`，
     *   与实现**同款地切错方向**，于是"模型"跟着 bug 一起"自洽"、把方向错误一起锁进断言（这就是它长期没被发现的原因）。
     *   现在直接调**唯一实现** `sectionsByKeep()`，模型不可能再和实现分家。 */
    return L224.length - RS.sectionsByKeep(RS.markKeepAlways(RS.splitSections(L224)), k)
      .reduce((a, s) => a + s.lines.length, 0);
  };
  const k224 = RS.adviseKeep(L224, 120);
  chk("★ N224：`adviseKeep()` 给的 keep **真的**能把主文件压到上限以下，且是**搬得最少**的那个（" + L224.length + " 行 / 4 节 / 首节无日期）",
    k224 != null && left224(k224) <= 120 && left224(k224 + 1) > 120 && RS.adviseKeep(L224, 9999) === null,
    "keep=" + k224 + " ⇒ 留 " + (k224 == null ? "?" : left224(k224)) + " 行（≤120）· 再多留一节 ⇒ " + left224(k224 + 1) + " 行（>120）· 未超限时=" + RS.adviseKeep(L224, 9999));
  chk("★ N224 负向（门给的命令不许是空转）：把「全部节数」当 keep（旧写死那条的形状）在「首节搬不走」时**压不到上限以下** —— 照它跑没有任何效果",
    left224(3) > 120 && left224(2) <= 120, "keep=3 ⇒ 留 " + left224(3) + " 行（>120，一节都没搬）· keep=2 ⇒ " + left224(2) + " 行");
  chk("★ N224：那条命令里的 keep 来自 `adviseKeep()`（静态锁 + 旧写死的 `--keep=40` 不许再出现）—— 免得下次又印一条「跑完什么都没发生」的命令",
    fs.readFileSync(path.join(DIR, "scripts", "constraints.js"), "utf8").indexOf("adviseKeep(") >= 0 &&
    C.compareRoadmap(Object.assign({}, cur, { lines: 1600 }), base).violations.join(" ").indexOf("--keep=") >= 0 &&
    fs.readFileSync(path.join(DIR, "scripts", "constraints.js"), "utf8").indexOf("archive_roadmap.js --keep=40") < 0);
  /* ★ N382：上面那条 `left224` 是**模型**（movable 口径）—— 2026-10-03 实测它和归档器的真实口径**不一致**：
   *   归档器当时写的是 `sections.slice(0, sections.length - KEEP)`（**全部**节口径）⇒ 首节搬不走时会吃掉名额，
   *   门建议的 `--keep=28/29` **两次都空转**（印「没有需要归档的节」），`--keep=24` 才真搬 6 节（1499 → 1367 行）。
   *   修法：口径收进 `sectionsByKeep()`（归档器与门共用）——下面两格钉住"只有一份口径"这件事。 */
  const archSrc382 = fs.readFileSync(path.join(DIR, "scripts", "archive_roadmap.js"), "utf8");
  const mvL384 = RS.markKeepAlways(RS.splitSections(L224));
  chk("★ N382：`--keep=N` 的**口径只有一份** —— 归档器必须调 `sectionsByKeep(...)`、不许再自己写 `sections.length - KEEP`（那条会**把搬不走的节算进 N**）",
    archSrc382.indexOf("sectionsByKeep(sections, KEEP)") >= 0 && archSrc382.indexOf("sections.length - KEEP") < 0 &&
    RS.sectionsByKeep(mvL384, 3).length === 0 && RS.sectionsByKeep(mvL384, 2).length === 1,
    "sectionsByKeep(k=3)=" + RS.sectionsByKeep(mvL384, 3).length + " 节（留满 3 节可搬的）· k=2=" + RS.sectionsByKeep(mvL384, 2).length +
    " 节 · 旧口径 k=3 会搬 0 节（命中的是搬不走的首节）");
  /* ★ 方向守卫（2026-10-05）：`--keep=N` 必须**保最新、搬最老**。
   *   主文件是"最新在前"（每轮 prepend）⇒ 新节在**头部**。旧实现返回头部、被当成"要搬的"
   *   ⇒ 把**刚写的那一节**搬进归档区、把**最老的**留在主文件（与文档纪律正好相反）。
   *   判据用**与线上同向**的合成件（第 1 个可搬节 = 最新），否则这个 bug 会被夹具顺序掩盖。 */
  const dirFix = synth224([
    { h: "结论先行", n: 10, noDate: true },
    { h: "最新一篇", n: 30 },
    { h: "甲", n: 50 }, { h: "乙", n: 50 }, { h: "丙", n: 50 }, { h: "最老一篇", n: 20 }
  ]);
  const dirAll = RS.markKeepAlways(RS.splitSections(dirFix));
  const dirDrop2 = RS.sectionsByKeep(dirAll, 4);       /* 只留最新 4 节 ⇒ 搬最老的那 1 节 */
  const dirKept2 = dirAll.filter(s => dirDrop2.indexOf(s) < 0);
  const dirDrop0 = RS.sectionsByKeep(dirAll, 0);       /* keep=0 ⇒ 全搬（归档器只在 KEEP 为真时才调它） */
  chk("★ 方向：`--keep=N` 保**最新**、搬**最老** —— 刚写的那一节**绝不**被搬走、最老的**必须**被搬走",
    dirDrop2.length === 1 && /最老一篇/.test(dirDrop2[0].head) &&
    !dirDrop2.some(s => /最新一篇/.test(s.head)) && dirKept2.some(s => /最新一篇/.test(s.head)),
    "搬走 = [" + dirDrop2.map(s => s.head.replace(/^## /, "").slice(0, 8)).join(",") + "] · 留下最新 = " +
    dirKept2.some(s => /最新一篇/.test(s.head)));
  chk("★ 方向负向（守卫不许空转）：把旧实现 `slice(0, len - N)` 喂进同一判据必须**判失败** —— 它会搬走最新那节",
    (() => {
      const mv = dirAll.filter(s => !s.keepAlways);
      const legacy = mv.slice(0, Math.max(0, mv.length - 4));     /* 旧写法 */
      return legacy.some(s => /最新一篇/.test(s.head)) && legacy.length === 1;
    })() && !dirDrop2.some(s => /最新一篇/.test(s.head)));
  /* ★ 2026-10-19：线上主文件混排（头部 10-13、尾部才是 10-19）⇒ 按文件顺序切尾会搬走最新节。 */
  const tailFix = ["# 标题", ""];
  [["结论先行",10,null],["十月十三",30,"2026-10-13"],["十月十日",40,"2026-10-10"],["十月十九",20,"2026-10-19"]].forEach(([h,n,d])=>{tailFix.push("## "+h+(d?"（"+d+"）":""));for(let k=0;k<n;k++)tailFix.push("x");});
  const tailDrop = RS.sectionsByKeep(RS.markKeepAlways(RS.splitSections(tailFix)), 2);
  chk("★ 2026-10-19：最新节在**尾部**（线上混排）时，`--keep` 仍按日期保最新、搬最老（切尾会搬走 10-19）", tailDrop.length === 1 && /十月十日/.test(tailDrop[0].head) && !tailDrop.some(s => /十月十九/.test(s.head)));
  chk("★ 越界与 0：keep=0 ⇒ 全搬；keep ≥ 可搬节数 ⇒ 一节不搬（不许靠 `len - N` 的隐式取整）",
    dirDrop0.length === dirAll.filter(s => !s.keepAlways).length &&
    RS.sectionsByKeep(dirAll, 99).length === 0 && RS.sectionsByKeep(dirAll, 5).length === 0);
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

/* §8（归档器分片）与 §9（清理器停车区）两节的**端到端**判据已搬到 `test/test_archive_park.js`（N102：
 *   本文件贴着 lint 的文件长度棘轮 577 + 容差 5 ⇒ 加不动；两节都是"归档/清理的端到端"，自成一类）。 */

section("7b. ★N168：`scripts/lint.js` 的**规则体**要有真·负向用例（临时种坏文件 ⇒ 必须报、清掉 ⇒ 必须干净）");
{
  /* 为什么：`npm run check` 里只有 `lint` 这一条命令跑它，而**没有任何测试调用过 `scripts/lint.js`**
   *   （实测 grep 全仓测试只命中 `tools/nginx_lint.js`）。于是把某条规则的**身子**改成恒真、只留
   *   `log("②…")` 那行（`lintRules` 仍然数到 6）不会有任何门发现 —— 而 ② 正是"热点文件只许拆分"、
   *   ① 正是"数据只能走数据根（P4 红线）"这两条规矩的机器判据。
   *   ⚠ 靶子是**真仓库**里临时种的两个探针文件（`finally` 里必删）—— 不给 `lint` 加"扫描根重定向"开关：
   *   那会让"把根指到一个干净目录"变成一条绕过门禁的路（`DSH_DIST_DIR`/`DSH_CLEAN_ROOT` 是清产物用的，
   *   不该给**门禁**配这种开关）。 */
  const { execFileSync } = require("child_process");
  const LINT = path.join(DIR, "scripts", "lint.js");
  const runLint = () => { try { return { code: 0, out: execFileSync(process.execPath, [LINT], { cwd: DIR, encoding: "utf8", timeout: 180000 }) }; }
    catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; } };
  const probeLong = path.join(DIR, "test", "_lint_probe_long.js");
  const probePath = path.join(DIR, "src", "core", "_lint_probe_paths.js");
  [probeLong, probePath].forEach(p => { try { fs.unlinkSync(p); } catch (e) { /* 本来就没有 */ } });
  const clean168 = runLint();
  chk("★ N168 对照（守卫不许空转）：**没种坏文件**时 lint 必须全绿 —— 否则下面两条分不清是「种的」还是「本来就红」",
    clean168.code === 0 && /lint 全部通过/.test(clean168.out), "exit=" + clean168.code);
  try {
    fs.writeFileSync(probeLong, "// 探针：故意 803 行（> 新文件硬上限 800）\n" + "x\n".repeat(802), "utf8");
    const o = runLint();
    chk("★ N168：种一个 >800 行的**未入基线**文件 ⇒ 规则②（文件长度棘轮）必须报 `file-length`（把它的身子改恒真就会被这条抓住）",
      o.code === 1 && /file-length/.test(o.out) && /_lint_probe_long\.js/.test(o.out) && /800/.test(o.out),
      (o.out.split("\n").filter(l => /file-length/.test(l))[0] || "（没报）").trim().slice(0, 130));
  } finally { try { fs.unlinkSync(probeLong); } catch (e) { /* 已删 */ } }
  try {
    /* ⚠ 探针源码要**拼**出来：把 `path.join(ROOT, "<数据文件>")` 直接写在本文件里，规则①会扫到**这一行**
     *   （它扫的是文件正文、注释也剥不掉字符串字面量 —— 本仓 §N168 第一版就自伤了一次，与
     *   `test_dashboard` 那条"别在注释里写旧代码字面量"是同一个坑）。 */
    fs.writeFileSync(probePath, 'const ROOT = require("../../data_root.js").ROOT;\nconst fs = require("fs"), path = require("path");\n' +
      "fs.writeFileSync(path." + 'join(ROOT, "market_latest.json"), "x");\n', "utf8");
    const o = runLint();
    chk("★ N168：种一个「把数据文件写进项目根」的模块 ⇒ 规则①（数据根纪律）必须报 `data-paths`",
      o.code === 1 && /data-paths/.test(o.out) && /_lint_probe_paths\.js/.test(o.out),
      (o.out.split("\n").filter(l => /data-paths/.test(l))[0] || "（没报）").trim().slice(0, 130));
  } finally { try { fs.unlinkSync(probePath); } catch (e) { /* 已删 */ } }
  const after168 = runLint();
  chk("★ N168：探针清掉后 lint 回到全绿（判据里包含「把仓库清干净」—— 别把树留在红的局面）",
    after168.code === 0 && [probeLong, probePath].every(p => !fs.existsSync(p)), "exit=" + after168.code);
}

console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
