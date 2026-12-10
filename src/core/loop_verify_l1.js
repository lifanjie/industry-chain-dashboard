/* =============================================================================
 * loop_verify_l1.js — **L1 数据复验**（`loop_verify.js` 的第一级阶梯）整块搬出（2026-09-30，N253）
 *
 * 为什么搬：`loop_verify.js` 贴死 `lint.js` 的文件长度棘轮（基线 207 + 容差 5 = **212**，实测就是 212 ⇒ **零余量**）：
 *   N252 那轮为了让"产物前进"能逐产物点名，被逼着在文件内**折了 4 行**才塞进去，而 `test_loop_safety.js`
 *   （576+5）当时也是零余量 ⇒ 新增守卫只能落到别的套件。按本仓纪律（热点文件只许拆分、不许加长）把
 *   **最大的一块**（L1 复验，约占原文件一半）搬出来 ⇒ 两个文件都重新有了余量。
 *   ⚠ 名字**故意不带 `_data`**：`test_dashboard.js` 有一条"全仓无裸 require 收盘链数据文件"的守卫用**后缀**
 *   判据（`_data\.js$` 之类）⇒ 源码模块叫 `loop_verify_data.js` 会被它当成数据文件**假红**（本轮实测撞上，
 *   记成 N254 候选：那条后缀判据 + 它**没有正向对照**）。
 *
 * ⚠ 拆分纪律：**只搬不改** —— `check` / `idsOf` / `blockersOf` / `verifyData` 四段**逐字节照搬**。
 *   判据：拆分前后在**同一组夹具**（17 个 `verifyData` 情景 + 4 档 `ladder`）上取输出的 sha1
 *   ⇒ 两边都是 `932307929e04bd5f`（见本轮台账/roadmap §四百四十八）。
 *   `loop_verify.js` 用 `require` 回来**再导出** ⇒ `VF.verifyData(...)` 的所有调用点
 *   （`loop_core` 的阶梯、`test_loop_safety.js` §10、`test_loop_calendar.js` §N252…）一行都不用改。
 *
 * 判据的**为什么**（A3/A9/A15/N125/N130/N2/N252）都留在下面各段的注释里 —— 那才是这份代码的价值。
 * ==========================================================================*/
"use strict";

/* ★ N265：`detail` 的上限**必须自己说出来** —— 实测（2026-09-30）：L3 红门那种"4 条长 ✗ 行"的详情明文 **989 字**，
 *   落台账时被**静默**切在 400（尾部断在半个词上 —— 实测尾串 `"xit 1 · ③部"`），N261 刚加进去的
 *   「另有 M 行未列出」与「输出末 2 行」**一句都没留下** ⇒ 读的人以为"就这么多"，而这正是**唯一**该看清门红的时刻。
 *   ⇒ 超限时留 360 字 + 明说**原文多少字 / 后多少字没记**（上限是 `CHECK_CAP`，不是"原文就这么短"）。 */
const CHECK_CAP = 400;
const clipDetail = (s) => (s.length <= CHECK_CAP ? s : s.slice(0, 360) + " …（⚠ **详情被截断**：原文 " + s.length + " 字，这一格上限 " + CHECK_CAP + " 字 ⇒ 后 " + (s.length - 360) + " 字**没记在任何地方**）");
const check = (name, ok, detail, hard) => ({ name: name, ok: !!ok, hard: !!hard, detail: clipDetail(String(detail == null ? "" : detail)) });
const idsOf = (diag) => ((diag && diag.issues) || []).map(i => i.id);
const blockersOf = (diag) => ((diag && diag.issues) || []).filter(i => i.level === "blocker");

/* ---------- L1 数据复验：问题消失，而不是命令成功 ----------
 * @param ctx { diagBefore, diagAfter, obsBefore, obsAfter, executed, healthRefreshed } */
function verifyData(ctx) {
  const checks = [], done = (ctx.executed || []).filter(x => x.status === "ok" && /^data\./.test(x.action));
  if (!done.length) return { ok: true, checks: [check("L1 数据复验", true, "本轮无成功的 data 动作 ⇒ 无需复验")], applicable: false };

  /* ★ N125/N130：**同一条 issue 只出一行**（§N119 同一纪律）；`blocked`（无法复验）与主路径**共用**这一份归组。 */
  const groupByFrom = (list) => { const m = {}, ord = [];
    list.forEach(x => { const k = String(x.from == null ? "" : x.from) || ("（无 from：" + x.action + "）");
      if (!m[k]) { m[k] = { raw: x.from, acts: [] }; ord.push(k); } m[k].acts.push(x); });
    return { m: m, ord: ord }; };
  const whoOf = (acts) => acts.length > 1 ? "（" + acts.length + " 个动作：" + acts.map(a => (a.args && a.args.step) || a.action).join("、") + "）" : "";

  /* ★ A3：判据只在健康面里的动作，必须先能重新取到健康面 */
  const fresh = !!ctx.healthRefreshed;
  const blocked = done.filter(x => x.freshRequired && !fresh);
  const blk = groupByFrom(blocked);   /* ★ N130：健康面那一族一次常给好几条（`health.error` ⇒ sectors/bars/index/picks…） */
  blk.ord.forEach(k => checks.push(check("无法复验：" + k + whoOf(blk.m[k].acts), false,
    "该 issue 的判据只在 `/api/health` 的返回值里，而本轮**没有重新取**健康面 ⇒ 记「无法复验」，不算通过（旧实现会因此必然判失败，并回滚同轮已过门的代码改动）")));
  const verifiable = done.filter(x => !(x.freshRequired && !fresh));

  const afterById = {};
  ((ctx.diagAfter && ctx.diagAfter.issues) || []).forEach(i => { afterById[i.id] = i; });
  const beforeById = {};
  ((ctx.diagBefore && ctx.diagBefore.issues) || []).forEach(i => { beforeById[i.id] = i; });

  const RANK = { blocker: 0, warn: 1, info: 2 };
  /* ⚠ 不许写 `RANK[x] || 9`：blocker 的**值就是 0**（falsy），会被兜底成 9 ⇒
   *   "blocker → warn 的改善"被判成"没有改善"。这条 bug 是 test_loop 的夹具抓到的。 */
  const rankOf = (lv) => (RANK[lv] == null ? 9 : RANK[lv]);
  /* ★ N125：主路径同样按 `from` 归组（旧实现按**动作**逐条 push ⇒ "6 个步骤都在修同一条 `chain.step-lag`"会印出
   *   6 行逐字相同的判据，实测第 31 轮 14 条里 6 条是它；`--status` 的失败判据最多列 3 条 ⇒ 名额会被同一句话占满）。 */
  const gv = groupByFrom(verifiable);
  gv.ord.forEach(k => {
    const gr = gv.m[k], before = gr.raw == null ? null : beforeById[gr.raw], after = gr.raw == null ? null : afterById[gr.raw], who = whoOf(gr.acts);
    if (gr.raw == null) { checks.push(check("issue 消失：" + k + who, true, "这些动作没记 `from` ⇒ 判不了它对应哪条 issue（不参与判定；`plan()` 一定带 `from`，走到这里是外部注入的 executed）")); return; }
    if (!before) { checks.push(check("issue 消失：" + k + who, true, "该 issue 触发它的动作已不在本轮诊断里（可能是重复计划）")); return; }
    if (!after) { checks.push(check("issue 消失：" + k + who, true, "✓ 该 issue 已从复验诊断里消失")); return; }
    const improved = rankOf(after.level) > rankOf(before.level);
    checks.push(check("issue 消失：" + k + who, improved || after.level === "info",
      improved ? "等级下降 " + before.level + " → " + after.level : "⚠ 仍在：" + after.level + " · " + after.title));
  });

  /* 资金流缺口是**唯一的硬数字**判据（其余 issue 靠上面的"等级下降"），单独钉一条 */
  const bFlow = ctx.obsBefore && ctx.obsBefore.flow, aFlow = ctx.obsAfter && ctx.obsAfter.flow;
  if (bFlow && aFlow && done.some(x => x.action === "data.flow-gap")) {
    const before = bFlow.gaps.reduce((s, g) => s + g.missing, 0);
    const after = aFlow.gaps.reduce((s, g) => s + g.missing, 0);
    /* ★ 2026-12-10：同日继承**不是终稿**（实测与 FTShare 终稿中位差 44.7%）⇒ 判据与"空 mainFlow"并列：
     *   两个数**必须有一个严格下降**（不是放宽 —— 什么都不动仍然判红）。 */
    const bc = (bFlow.latest && bFlow.latest.carried) || 0, ac = (aFlow.latest && aFlow.latest.carried) || 0;
    checks.push(check("资金流终稿化（空 mainFlow 或同日继承行数下降）", after < before || ac < bc, "空 " + before + "→" + after + " 行 · 同日继承 " + bc + "→" + ac + " 行", true));
  }

  /* ★ A9：存档**读不出来**的天数不许增加。
   *   这条与下面的"新 blocker"互补：读不出来的那一天的缺口会从 gaps 里消失，
   *   于是"issue 已消失"会成立 —— 必须有另一条判据把这件事抓住。 */
  if (bFlow && aFlow) {
    checks.push(check("存档可读天数不减少", aFlow.errors.length <= bFlow.errors.length,
      "不可读 " + bFlow.errors.length + " → " + aFlow.errors.length + " 天" +
      (aFlow.errors.length > bFlow.errors.length ? "：" + aFlow.errors.map(e => e.date).join("、") : ""), true));
  }

  /* ★ A9：**after 不得出现 before 没有的 blocker**（新增的问题从来没参与过判定） */
  const beforeIds = idsOf(ctx.diagBefore);
  const newBlockers = blockersOf(ctx.diagAfter).filter(i => beforeIds.indexOf(i.id) < 0);
  checks.push(check("没有新出现的 blocker", newBlockers.length === 0,
    newBlockers.length ? "新冒出来：" + newBlockers.map(i => i.id + "（" + i.title + "）").join("；")
      : "before " + blockersOf(ctx.diagBefore).length + " 条 → after " + blockersOf(ctx.diagAfter).length + " 条，无新增", true));

  /* 链产物：要求该步的产物 mtime **前进**
   * ★ A15：**不接受**该步自报的 `skipped` 当通过 —— 守卫命中说明这一步根本没动产物，
   *   而复验要回答的是"产物更新了吗"。skipped 会在这里如实记成不通过，并在 detail 里说明原因。
   * ⚠ 这两段判据必须**彼此独立**：早先写成共享一个 `b && a` 前置，于是"没有 flow 观测"
   *   会把产物复验一起跳过 ⇒ 一个本该红的轮次静默变绿。 */
  const bPr = ctx.obsBefore && ctx.obsBefore.products, aPr = ctx.obsAfter && ctx.obsAfter.products;
  if (bPr && aPr) {
    const beforeMt = {}; bPr.items.forEach(i => { beforeMt[i.key] = i.newest; });
    verifiable.filter(x => x.action === "data.chain-step").forEach(x => {
      const step = (x.args && x.args.step) || "";
      const now = (aPr.items.filter(i => i.key === step)[0] || {});
      if (!step) { checks.push(check("产物前进：" + x.action, false, "计划里没有 step 参数")); return; }
      const advanced = !!(now.newest && (!beforeMt[step] || now.newest > beforeMt[step]));
      const said = /skipped/.test(String(x.detail || ""));
      /* ★ N252：`items[].newest` 只是"最新那个" ⇒ 逐产物比一遍，点名**没动**的（"只跑了一半"的正面证据；逐文件 mtime 只在原始观测的 `items[].products[]` 里，投影没有它 ⇒ 拿不到就不说）。 */
      const PM = (pr) => { const m = {}; ((pr.items.filter(i => i.key === step)[0] || {}).products || []).forEach(p => m[p.name] = p.mtime); return m; };
      const am = PM(aPr), bm = PM(bPr), nAll = Object.keys(am).length, stuck = Object.keys(am).filter(n => bm[n] != null && am[n] <= bm[n]);
      const split = (stuck.length && stuck.length < nAll) ? "；⚠ 另有 " + stuck.length + " 个产物**没动**：" + stuck.slice(0, 3).map(n => "`" + n + "`").join("、") + (stuck.length > 3 ? " 等 " + stuck.length + " 个" : "") + " ⇒ 这一步**跑了一半**（有产物写下去了、有产物停在原处）" : "";
      checks.push(check("产物前进：" + step, advanced,
        advanced ? "mtime 前进到 " + new Date(now.newest).toISOString() + (nAll ? "（" + (nAll - stuck.length) + "/" + nAll + " 个产物前进）" : "") + split
          : (said ? "⚠ 该步自报 skipped（守卫命中）⇒ 产物没动，不算通过：连续重跑同一个被守卫挡住的动作是无效循环"
            : "⚠ 产物 mtime 未前进")));
    });
  }

  /* ★ N2：**硬判据**（上面三条标了 `hard:true`）单独出一个 `hardOk` —— 它们失败意味着
   *   "存档可能被改坏了 / 冒出了新问题"，即使代码侧过了全门也必须让退出码非 0。
   *   而"某条 issue 没消失"这种软失败不进硬档，免得到处是噪音。 */
  const hardOk = !checks.some(c => c.hard && !c.ok);
  return { ok: checks.every(c => c.ok), hardOk: hardOk, checks: checks, applicable: true };
}

module.exports = { check, verifyData };
