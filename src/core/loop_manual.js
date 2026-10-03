/* =============================================================================
 * loop_manual.js — 「待人工」入口的**两档清单**：能照抄的**命令** vs **不是命令**的"办法/提示"。
 *
 * 为什么单列（2026-09-28，N113）：这些逻辑原本住在 `loop_act.js`，而那个文件贴死**代码层**长度棘轮
 *   （基线 311）⇒ 任何新增都会被判"热点文件只许拆分、不许加长"。按同一纪律拆出来（本仓已按这条拆过
 *   N96 的 `loop_obs_facts.js`），**只搬不改**：`manualCommands()` 的对外形状与文本一字未动。
 *
 * 起因是一个**观测面的诚实性**缺陷（不是命令写错了）：
 *   agent 动作（`agent.dossier`）在没配 `--agent-cmd` 时，循环给出的"解除办法"是
 *   「配置 --agent-cmd 后由环路自动执行」——**它不是一个能贴进终端的命令**。而它此前与真命令混在
 *   `manualCommands()` 的同一个数组里，于是被 `--dry` 的「待人工的**命令**」段、`--once` 汇总与
 *   `--status` 的「一直没跑」段**原样印在"命令"的标题下**。实测（第 37 轮、真数据根）：
 *
 *       待人工的命令（环路默认不执行这些）：
 *         · （配置 --agent-cmd 后由环路自动执行）   —— 自动修复已被证明无效 ⇒ 交出去…
 *
 *   照抄必失败；而同段里 `data.chain-step` 印的**确实是**真命令 ⇒ 读的人没有理由怀疑其中一条是假货。
 *
 * 判据只有一条、且**不靠人手维护白名单**：`manualCommands()` 里**每一条**必须以 `node ` / `npm run `
 *   开头（本文件所有真命令都是这两族），其余的走 `manualHints()`。新增动作若发出第三个占位符，
 *   它自动落进提示档 —— 守卫在 `test/test_loop_ledger_facts.js` §N113 逐条钉着。
 *
 * ⚠ 两档的**文本同源**（`HINT_UNREGISTERED` / `HINT_AGENT_CMD` 只此一份）：`--status` 那一面要的是
 *   "**解除办法**"（N53 的断言按 `cmd` 逐字对），`--dry` 的命令段要的是能贴进终端的东西 ——
 *   同一句真话换了个标题就该换一趟，而不是删掉。
 * ==========================================================================*/
"use strict";

/* 两个**不是命令**的入口的**唯一文本源**（文本一字未改 —— N53 的断言与 N37 的守卫都对着它）。 */
const HINT_UNREGISTERED = "（未登记，无命令）";
const HINT_AGENT_CMD = "（配置 --agent-cmd 后由环路自动执行）";

/** ★ N113：**判"这条能不能贴进终端"只按形态，不按白名单** —— 新增动作发出第三个占位符时自动落进提示档。 */
const isCmdText = (s) => /^(node |npm run )/.test(String(s == null ? "" : s).trim());

/* ★ N106：松绑开关由 `GATE_LOOSENING_ENV` 拼（旧实现给 constraints 印的是 **lint 的**变量＝空操作）；
 * 脚本名取 `package.json` 实有的那三个。`loosen` 由宿主注入（= `loop_act.GATE_LOOSENING_ENV`）。 */
function baselineCmd(p, loosen) {
  const which = (p.args && p.args.which) || "constraints";
  const map = {
    constraints: "npm run constraints:update -- --reason=\"人工确认：…\"   # 若被拒（会改松）⇒ 行首加 " + loosen[0] + "=1",
    lint: "npm run lint:baseline -- --reason=\"人工确认：…\"   # 若被拒（变长）⇒ 行首加 " + loosen[1] + "=1",
    assert: "npm run assert-counts:update -- --reason=\"人工确认：…\"   # 若被拒（记低）⇒ 行首加 " + loosen[2] + "=1"
  };
  return map[which] || map.constraints;
}

/** 按档产出。`withCmd` 为真取"能照抄的命令"档，为假取"不是命令"档。**分流规则只在此一处**。 */
function pool(plan, deps, withCmd) {
  const out = [];
  (plan || []).forEach(p => {
    /* ★ N280：`args` 也带上 —— 渲染层要**身份**（`agent.dossier[topic]` / `fixer.*[which]`）。
     *   实测缺口：同一轮里 `agent.dossier` 有三个不同 topic（`flow-carried` / `snapshot` / `upstream-forced:health.warn`），
     *   而证据包 §三 那三行**开头一字不差**（都只有 `HINT_AGENT_CMD` + why）⇒ 读的人分不出是哪三件事。
     *   `cmd`/`why`/`action` 三个字段**一个字没改**（N53 的断言与 N37/N113 的守卫都对着它们）。 */
    const put = (cmd) => { if (isCmdText(cmd) === withCmd) out.push({ action: p.action, args: p.args || null, cmd: cmd, why: p.why || "" }); };
    /* ① 白名单外的 id 与 ② agent 的"配置办法"：**从来不是命令**，但两档都要说得出它（说清"为什么不给命令"/"在等谁"）。 */
    if (!deps.is(p.action)) { put(HINT_UNREGISTERED); return; }
    if (p.action === "agent.dossier") { put(HINT_AGENT_CMD); return; }
    if (deps.writesBaseline(p)) { if (withCmd) put(baselineCmd(p, deps.loosen)); return; }
    const fx = deps.eff(p);
    /* ★ N379：**重启本机服务**也是一种"有外部副作用"的动作，但它**不是一条 `node` 命令** ——
     *   走 `restartHint()`（唯一实现）说清按平台怎么重启；`isCmdText` 会把它自动归进**提示档**（"不是命令"那一档），
     *   这正是对的：`schtasks /End …` 与 `deploy\run_dashboard.cmd` 不是能盲贴进本项目终端的 node 命令。 */
    if (fx.length) put(/restart/.test(fx.join(" ")) ? ("「重启本机服务」不是一条 node 命令 —— " + require("./loop_diag_conds.js").restartHint() +
      "   # ← 有外部副作用 [" + fx.join("、") + "] ⇒ 要开闸 `--allow-restart` 才由环路自己执行") : ("node src/server/close_chain.js --only=" + ((p.args && p.args.step) || "?") + (p.args && p.args.force ? " --refetch" : "") +
      "   # ← 有外部副作用 [" + fx.join("、") + "]，人工看着跑"));
  });
  return out;
}

/**
 * 建两档清单。返回 `{manualCommands, manualHints}` —— 形状与拆分前**逐个字段一致**（★ N280 起多一个 `args`：只增，
 *   给渲染层算**身份**用；`action`/`cmd`/`why` 一个字没动）。
 * ⚠ `is`/`eff`/`writesBaseline` 由宿主注入（`loop_act.js` 传 `ACTIONS` / `sideEffectsOf` / `writesBaseline`）
 *   —— 本模块**不认识动作白名单**，也**不 require 回 `loop_act.js`**（那会成环并静默拿到半成品 exports，
 *   本仓在本轮之外的 P2 拆分里踩过这个坑）。
 * @param {{is:Function, eff:Function, writesBaseline:Function, loosen:Array<string>}} deps
 */
function create(deps) {
  return {
    manualCommands: (plan) => pool(plan, deps, true),
    manualHints: (plan) => pool(plan, deps, false)
  };
}

module.exports = { create, isCmdText, pool, baselineCmd, HINT_UNREGISTERED, HINT_AGENT_CMD };
