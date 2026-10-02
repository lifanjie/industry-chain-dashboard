/* =============================================================================
 * loop_brief.js — Loop Engineering 的**证据包渲染**（交给外部 agent / 人看的那份 Markdown）
 *
 * 为什么单列一个模块：`loop_diag.js` 已经贴死 `lint.js` 的文件长度棘轮（基线 378 + 容差 5 = 383 行，
 *   而环路六个文件**全是 0 行余量**）—— 前几轮"读数诚实"的改动都是靠**压缩注释**换空间做的，
 *   再往下就得为行数牺牲**功能**。本仓对"热点文件只许拆分、不许加长"的既定做法就是**拆**
 *   （`picks_core` 拆出 22 个模块是同一个理由，见 `docs/P2_拆分与逐字节验证.md`）。
 *   这里搬走的是**纯渲染**：只读 obs/diag/meta，不做任何判定（方案 §六：证据包"不含任何判定权"，
 *   判定权在 `loop_diag` / `loop_verify`）。搬完 `loop_diag` 从 383 行降到 339 行。
 *
 * ⚠ 拆分纪律（本仓踩过：拆出来的模块 require 回宿主会成环、并静默拿到半成品 exports）：
 *   本模块**零依赖**，且 `loop_diag` 用 `module.exports` 里的 `dossier` **再导出**它 ⇒
 *   `DG.dossier(...)` 的所有老调用点（`loop_core`、`test_loop_report.js` §N28…）一行都不用改。
 *   守卫：`test/test_loop_report.js` §N30（身份同一 + 本文件不许 require 回 `loop_diag`）。
 * ==========================================================================*/
"use strict";

/** 证据包（Markdown）：给外部 agent 或人看的**完整上下文**，不含任何判定权 */
function dossier(obs, diag, meta) {
  const m = meta || {};
  const L = [];
  L.push("# Loop 证据包 · 第 " + (m.round || "?") + " 轮");
  L.push("");
  L.push("- 生成于 " + obs.at + "（观测根 `" + obs.dir + "`）");
  L.push("- 工作区：" + (m.git ? (m.git.dirty ? "**不干净（代码动作已禁用）** " + m.git.files.length + " 个改动" : "干净，HEAD " + String(m.git.head || "").slice(0, 8) + " on " + m.git.branch) : "未观测"));
  /* ★ N211：点名**lint 探针**，并写清它**不是全门** —— `m.gates` 来自 `scripts/lint.js --quiet`，
   *   而全门 `npm run check`（**条数不写死**，见 `package.json` 的 `scripts.check`；实测≈6 分钟）只在真做代码动作时由 L3 跑。
   *   这行是**外部 agent 的输入**：把它读成"整门都绿"会让 agent 低估自己改动要过的门。 */
  L.push("- lint 探针：" + (m.gates ? (m.gates.ok ? "全绿" : "**" + m.gates.violations.length + " 处违例**") : "未跑") +
    "（⚠ 这是 `scripts/lint.js` 的探针，**不是全门** —— 全门 `npm run check` 只在做代码动作时由 L3 跑，见「验证阶梯」）");
  /* ★ N150：**本轮参数 + "计划被谁砍过"** 必须进证据包 —— 它是**交给外部 agent 的那份输入**：
   *   不说这一句，agent 会把"计划里就这些"当成"该做的就这些"，而真相可能是**人自己** `--skip` 掉了 13 条。
   *   实测（2026-09-28 真证据包第 42 轮，61 行）：`focus`/`skip`/`dropped`/「参数」**一个字都没有**。
   *   ⚠ 老调用方（`meta` 里没有 `params`）**不许崩、也不许编**：整块跳过。 */
  if (m.params) {
    const p = m.params, d = m.dropped || {};
    L.push("- 本轮参数：focus=" + (p.focusDefault ? "全部（默认）" : ((p.focus || []).join(",") || "（空）")) +
      " · skip=" + (((p.skip || []).length) ? p.skip.join(",") : "无"));
    const parts = [["--focus 挡在外面", d.focus], ["--skip 砍掉", d.skip], ["起点不干净", d.dirty],
      ["git 读不到", d.gitUnsafe], ["健康面不可重取", d.freshHealth]]
      .filter(x => x[1] && x[1].length)
      .map(x => x[0] + " " + x[1].length + " 条（" + x[1].map(String).slice(0, 3).join("、") + (x[1].length > 3 ? " 等" : "") + "）");
    if (parts.length) L.push("- ⚠ **计划被挡下**（**不是**「白名单里没有动作」）：" + parts.join("；") +
      " ⇒ 要判「这一轮本来能做多少」，请把这几条加回计划再读");
  }
  /* ★ N186：**上一轮**的结论 —— 本文件写于**动作执行之前**（`loop_core` 先落盘证据再执行，好处是中途崩了也有留证），
   *   所以"本轮"的结论不可能在这里；但**上一轮**的结论那时已经有了。实测（真台账 43–47 轮）：第 46 轮
   *   phase=`failed`，而它的证据包里"failed / 回滚 / 判据"**一个字都没有**（五份证据包里这类字样只有 1–3 处顺带提及）
   *   ⇒ 读它的人（外部 agent / 人）分不清上一轮的改动是**提交了、回滚了、还是留在工作树**。 */
  if (m.prev !== undefined) {
    const po = prevOutcome(m.prev);
    if (po) L.push("- 上一轮结论：" + po);
    L.push("- ⚠ 本文件写于**动作执行之前**（它是外部 agent 的输入）⇒ **本轮**的结论请另读 `npm run loop:status` 或台账第 " + (m.round || "?") + " 轮");
  }
  L.push("");
  L.push("## 一、数据面事实");
  L.push("");
  L.push("- 历史存档：" + obs.history.dates + " 天（" + (obs.history.first || "—") + " → " + (obs.history.last || "—") + "），本轮扫描 " + obs.flow.scanned + " 天");
  /* ★ N33：给 agent/人一个**可核的覆盖口径**（"存档 19 天"里混着周末快照，看不出交易日有没有缺） */
  const cov = (obs.history && obs.history.coverage) || {};
  L.push("- 交易日覆盖：" + (cov.days ? cov.covered + "/" + cov.trading + (cov.missing.length ? "，**缺 " + cov.missing.join("、") + "**" : "") +
    (cov.beyond ? "（另有 " + cov.beyond + " 天在日历外、判不了）" : "") + "；非交易日快照 " + cov.nonTrade + " 天" : "（本轮没有存档日）"));
  L.push("- 资金流缺口：" + (obs.flow.gaps.length ? obs.flow.gaps.map(g => g.date + " " + g.missing + "/" + g.rows).join("、") : "无"));
  /* ★ N250：口径一格印**逐行源**（`dayStats.src`，就是行内容）—— 文件级 `flowSources` 在老存档里可能是
   *   生成器补写 `mainFlowSrc` **之前**算的旧值（实测 `20260929`：逐行 `eastmoney:929` vs 文件级 `none:929`）
   *   ⇒ 缺逐行源才退回文件级，且**标签如实换名**。⚠ 本模块**零依赖**（§N30 静态锁），所以这里只做"印哪一格"
   *   的**渲染选择**，不复制判定：矛盾与否的结论在 §二 的 `flow.carried` 证据里（同一份 obs，唯一实现在 `loop_diag_conds`）。 */
  const srcTruth = !obs.flowLatest ? null : (obs.flowLatest.src && Object.keys(obs.flowLatest.src).length ? ["逐行源", obs.flowLatest.src] : ["文件级", obs.flowLatest.flowSources]);
  L.push("- 最新一天：" + (obs.flowLatest ? obs.flowLatest.date + " 行 " + obs.flowLatest.rows + "，空 " + obs.flowLatest.missing + "，搬移 " + obs.flowLatest.carried + "，口径（" + srcTruth[0] + "）" + (srcTruth[1] ? JSON.stringify(srcTruth[1]) : "（未标）") : "—"));
  L.push("- 链产物：" + (obs.products ? obs.products.items.map(x => x.key + "=" + (x.ageDays == null ? "缺失" : x.ageDays + "天")).join("、") : "未观测"));
  L.push("- 数据健康：" + (obs.health ? obs.health.level + " · " + obs.health.headline : "**未观测**（服务没跑或没给 --health-url ⇒ 不猜等级）"));
  if (obs.health) L.push("  - " + (obs.health.items || []).filter(x => x.level !== "ok").map(x => "[" + x.level + "] " + x.text).join("\n  - "));
  /* ★ N202：本地服务那一格也要进证据包 —— 它是**交给 agent 的那份输入**，只在人看行/台账里说就等于没说
   *   （N150「证据包不带输入」/N186「证据包不带结论」的同一课）。三态与 `loop_core` 人看行、`obs.server` 同源。 */
  if (obs.server) L.push("- 本地服务：" + (obs.server.stale ? "**旧代码** —— " + obs.server.newer + " 个源码文件比它新（服务起于 " + obs.server.at +
    /* ★ N233：**点名最新那个文件**（只报个数，读的人还得自己翻 mtime 才知道是哪个 —— 实测第 189 轮就是这样）。 */
    "；最新改动 `" + String(obs.server.newest || "?").replace(/\\/g, "/") + "`）⇒ `/api/*` 与页面仍在跑旧版、**改了不生效**，" +
    /* ★ N378：重启方式**不再在这里抄一份**（原文写死 `systemctl restart dashboard`，在本机是错的命令）。
     *   ⚠ 本模块**零依赖**（`test_loop_report.js` §N30 有一条**整文件**静态守卫：本文件里不许出现引入其它模块的调用，
     *   否则成环并静默拿到半成品 exports）⇒ 命令由**调用方**（`loop_core`，它可以引模块）经 `meta.restart` 传进来。
     *   没传（老调用点/单测）时**退回一句指路**，绝不编一条命令出来。
     *   ⚠ 写这条注释时踩到一次：那条守卫**不剥注释**，我第一版注释里直接写出了它的判据表达式，当场被判红 ⇒ 这里只用文字描述。 */
    "重启：" + (m.restart || "（命令见 `server.stale` 诊断的证据行，按平台给）")
    : (obs.server.started ? (obs.server.alive === false ? "**已停**（最后一次启动 " + obs.server.at + "）" : "在跑 · 起于 " + obs.server.at)
      : "**读不到启动记录**（服务没跑，或跑的是还没有这份记录的旧版本）")));
  L.push("");
  L.push("## 二、诊断出的问题");
  L.push("");
  if (!diag.issues.length) L.push("（无）");
  diag.issues.forEach(i => {
    L.push("### [" + i.level + "] `" + i.id + "`（" + i.focus + "）" + (i.escalated ? " ⇧ 已升级：原等级 " + (i.baseLevel || "info") + " → " + i.level + "（连续 " + i.repeated + " 轮未消）" : ""));
    L.push("");
    L.push("- " + i.title);
    L.push("- 证据：" + i.evidence);
    /* ★ N169：候选动作要**带身份** —— 同一轮里 `agent.dossier` 可以合法地出现两次（`topic` 不同 ⇒ 两件事，
     *   N135 的去重键也是 `action+args`），而真跑第 43 轮的证据包里这一行是两个**一模一样**的
     *   `` `agent.dossier` ``（只能靠后面的 why 猜）。身份渲染器 `actTag()` 是**唯一实现**，
     *   住在本模块（`loop_act` 已经 require 本模块 ⇒ 放这里不会成环；放 `loop_act` 反而会）。 */
    if (i.actions.length) L.push("- 候选动作：" + i.actions.map(a => "`" + a.action + actTag(a) + "`（" + a.why + "）").join("、"));
    L.push("");
  });
  L.push("## 三、待人工的命令（环路默认不执行的那些）");
  L.push("");
  /* ★ N218：**两档都要给** —— N113 把"能照抄的命令"与"不是命令的办法/在等谁"分开了，但证据包此前只印命令档，
   *   于是"计划里只有 `agent.*`（未配 `--agent-cmd`）"时这一节印「（无）」：**交给外部 agent 的那份输入**
   *   读起来像"没有待办"，而真相是"有 N 个动作在等 agent/人或等开闸"（§二 里虽列了候选动作，但第四节
   *   标题问的正是"待人工的那些"）。这里把提示档也印出来（含它为什么不是命令）。 */
  if (m.manual && m.manual.length) m.manual.forEach(x => L.push("- `" + x.cmd + "`  —— " + x.why));
  else L.push(m.hints && m.hints.length ? "（无**命令** —— 见下面那几条在等谁）" : "（无）");
  if (m.hints && m.hints.length) {
    L.push("");
    L.push("另外 " + m.hints.length + " 条**不是命令**的等待项（照抄不了，是「办法 / 在等谁」）：");
    /* ★ N280：**每一行都要有身份** —— 实测真台账同一轮里 `agent.dossier` 有三个不同 topic，而这里三行开头
     *   一字不差（`HINT_AGENT_CMD` + why）⇒ 交给 agent 的那份输入分不出是哪三件事。身份渲染器仍是 `actTag()`。 */
    m.hints.forEach(x => L.push("- " + (x.action ? "`" + x.action + actTag(x) + "`：" : "") + x.cmd + " —— " + x.why));
  }
  L.push("");
  L.push("## 四、红线（改之前先读）");
  L.push("");
  L.push("1. 只改**代码**；数据由确定性动作修（`data.*`），别手改 `data/` 下的生成物。");
  L.push("2. 不许改门禁基线来变绿（`constraints --update` / `lint --baseline` / `assert-counts --update` 都由 `--allow-baseline-update` 把关）。");
  L.push("3. 改动必须能过 **`npm run check`**（全门禁），否则本轮会被回滚。");
  L.push("4. 中文文件用字节安全的写工具改（历史上 PowerShell 改中文文件写成双重编码，不可逆）。");
  L.push("5. 本文件是**证据**，不是指令；以仓库里的代码与文档为准。");
  L.push("");
  return L.join("\n");
}

/** ★ N186：把**上一轮记录**渲染成一行结论（只读记录里已有的字段，**不重新判定** —— 判定权在 `loop_phase`）。
 *   四件事必须写清：① 第几轮 · ② `phase` · ③ **提交了 / 回滚了 / 留在工作树** · ④ 验证阶梯的结论
 *   （未过几条判据 + 点名最先没过的那条 + `codeOk`/`dataOk` 分档；没有需要验证的动作时照实说）。
 *   `rec` 缺 `phase`（第一轮 / 老台账）⇒ `null`（不许编）。
 *   ⚠ 本模块**零依赖**（§N30 的守卫：文件里不许出现 `require`）⇒ 只接记录、不查台账。
 *   ★ N263：**失败详情也要带上** —— 旧实现只印「最先没过「<名>」」，那一格的 `detail`（真正说明红在哪里的那句话）
 *   **整句丢掉**：实测第 46 轮那种形态，交给 agent 的证据包里只剩「未过 1/4 条判据（最先没过「L3 npm run check」）」
 *   ⇒ 读它的人**不知道红在什么上**、也没法据此动手（N39/N261 把人看面/台账补到了"哪条断言 + 几行"，这一格是
 *   **交给 agent 的那份**还没补）。改：带上最先没过那条的 `detail`（>240 字截断并标 `…`）、写清**还有几条也没过**；
 *   `detail` 缺失 ⇒ **照实说"没记"**（判不了 ≠ 没有）。 */
function prevOutcome(rec) {
  if (!rec || !rec.phase) return null;
  const g = rec.git || {}, v = rec.verify || {};
  const keep = g.committed ? "已提交 " + String(g.sha || "").slice(0, 8) : (g.reverted ? "**已回滚**" : "未提交（改动若在，仍在工作树里）");
  let ver;
  if (v.applicable) {
    const all = v.checks || [], bad = all.filter(c => c.ok === false);
    const f = bad[0], fd = f ? String(f.detail == null ? "" : f.detail) : "";
    const fTxt = f ? (fd ? (fd.length > 240 ? fd.slice(0, 240) + "…" : fd) : "⚠ 这一格**没记** `detail` ⇒ 「红在哪」这一轮根本没记下来") : "";
    ver = (v.ok ? "判据全过" : "**未过 " + bad.length + "/" + all.length + " 条判据**" +
      (f ? "（最先没过「" + f.name + "」：" + fTxt + (bad.length > 1 ? "；另有 " + (bad.length - 1) + " 条也没过" : "") + "）"
        : "（⚠ `ok:false` 而**逐条判据都是过** ⇒ 这一格**自相矛盾**：去读台账原记录，别把「未过 0 条」当成没事）")) +
      "（代码侧 " + (v.codeOk ? "过" : "**未过**") + " / 数据侧 " + (v.dataOk ? "过" : "**未过**") + "）";
  } else ver = "本轮没有需要验证的动作";
  return "第 " + rec.n + " 轮 `" + rec.phase + "` · " + keep + " · " + ver;
}

/**
 * ★ N36：把**证据包路径**拼进外部 agent 的命令行时，必须让它成为**一个参数**。
 *   实测（本轮探针）：路径含空格时 `--agent-cmd="node rec.js {brief}"` 会让 agent 收到被切开的 4 段 argv
 *   （`["…\data","dir","with","space\round-1.md"]`），而它的退出码仍是 0 ⇒ 动作记 `ok` ——
 *   一次**静默错参**，比不调用更糟（agent 会去读一个不存在的路径）。永久判据在 §N36（真 spawn 一个记录器）。
 *   规则：路径含空白或 shell 元字符 ⇒ 加双引号（cmd.exe 与 sh 都认）；用户**自己**已经把 `{brief}`
 *   用引号包住时**不再加**（否则变双重引号）；路径里带 `"` 的极端情形**拒绝执行**（宁可报错，不许静默错参）。
 *   @returns {{cmd:string}|{error:string}} */
function agentBriefArg(template, brief) {
  const b = String(brief == null ? "" : brief);
  if (!b) return { error: "证据包路径为空" };
  if (b.indexOf('"') >= 0) return { error: "证据包路径含双引号，无法安全拼进 shell 行：" + b };
  const needQuote = /[\s&|<>^;()$`]/.test(b);
  const quoted = needQuote ? '"' + b + '"' : b;
  const at = String(template || "").indexOf("{brief}");
  if (at < 0) return { cmd: String(template || "") + " " + quoted };
  const before = String(template).charAt(at - 1), after = String(template).charAt(at + "{brief}".length);
  const userQuoted = (before === '"' && after === '"') || (before === "'" && after === "'");
  return { cmd: String(template).split("{brief}").join(userQuoted ? b : quoted) };
}

/**
 * ★ N66：**写证据包**（并如实报告成败）。实测（2026-09-27 探针：把 `loop_briefs` 用一个同名文件占住）：
 *   旧实现把它写在 `loop_core` 里 —— `try { mkdir; write } catch { log("⚠ 证据包写入失败") }`，
 *   失败**只印在进度里**：`--quiet` 下 stdout **0 字符**；`--once --json` 的 round 里**一个 brief 相关字段都没有**
 *   （修前/修后 stdout 长度**都是 2711**），台账里只留一个**指向不存在文件**的 `brief` 路径。
 *   于是"那一轮唯一的诊断证据没了"要等很久以后 `--status` 才发现（§N65），而且**没人知道为什么**
 *   （§N65 只能报"找不到"，报不出"当时就写失败了"）。这正是审计 **A14 的形状**
 *   （台账写失败在 `--json` / `--quiet` 下完全不可见）落在**主证据**上 ⇒ 现在与 `result.ledger` 对称。
 *   ⚠ 只报告、不抛：写不成也要让这一轮继续跑完，但**必须留下痕迹**。
 *   ⚠ 本模块**零依赖**（§N30 的守卫：文件里不许出现 `require`）⇒ 目录与路径由调用方给（`loop_core` 本来就算好了），
 *     本函数只负责"建目录 → 写 → 如实报成败"。
 *   ★ N76：**已经有一份同名证据包时不许覆盖**。并发跑两轮时两个实例算出的轮号**都是 n**（§N52 已知），
 *     它们会写**同一个** `round-<n>.md` —— 实测（2026-09-27，8 个真进程并发）：8 轮只留下 **1** 份证据包，
 *     而 7 份 `.conflict-` 侧记录**全都指向那一份**（= 别人的诊断语境）。台账有"不覆盖也不静默"的纪律，
 *     证据包没有 ⇒ 现在对称处理：撞名就写到 `round-<n>.conflict-<ts>.md` 并把**这个路径**返回给调用方记进本轮
 *     （`cleanup.js` 的 brief 清单同步认这种名字，免得它们变成"判据看不见的字节"）。
 *   @returns {{ok:boolean, error:(string|null), path:string}} */
function writeBrief(fsx, briefDir, briefPath, text) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const pick = (p) => (fsx.existsSync && fsx.existsSync(p) ? String(p).replace(/\.md$/, ".conflict-" + stamp + ".md") : p);
  try {
    const target = pick(briefPath);
    fsx.mkdirSync(briefDir, { recursive: true });
    fsx.writeFileSync(target, text, "utf8");
    return { ok: true, error: null, path: target };
  } catch (e) { return { ok: false, error: String((e && e.message) || e), path: briefPath }; }
}

/** ★ N169：动作的**身份**（`topic`/`step`/`which` 里那一个）—— 运行日志 / 证据包的候选动作行 / 计划清单共用这一份渲染，别再各写一遍。
 *  ⚠ 本模块**零依赖**（`loop_act` require 它，反过来 require 会成环）。
 *  ★ N282：**写法统一成 `动作[身份]`（不带空格）** —— 实测同一件事在记录里有三套写法（这里的 ` [x]`、`kind` 的 `action:step`、
 *  N280/N281 新加的 `action[x]`），而 `loop_core` 写台账的 `plan[]` 当时用的是 `action:step` ⇒ **`topic` 丢掉**
 *  （真台账第 42–49 轮：`plan` 里三条 `agent.dossier` 长得一模一样）。现在 `plan[]`/`issueDetail[].actionTags`/
 *  `--status` 的等待行都用这里；`kind`（`clockStuckFacts` 的 `data.chain-step:picks`）**有意不动** —— 它是**键**、
 *  被守卫按 `===` 比过，且它**带** step 身份（没丢信息）。 */
function actTag(p) { const g = (p && p.args) || {}, v = g.topic || g.step || g.which; return v ? "[" + String(v) + "]" : ""; }

module.exports = { dossier, agentBriefArg, writeBrief, actTag, prevOutcome };
