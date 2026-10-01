/* =============================================================================
 * gate_candidates.js — 「开仓闸门」的**预注册待裁决项**（只登记，不改动作）
 *
 * 闸门是什么：`leftside_core.stateGateOf()` 的 `allow` —— 左右两侧**各自**的市场量能状态闸门。
 *   现状（两条都是）：`allow ≡ (t−1 状态 === "放量")`，且判据**只读生产面板** `ev.byState`
 *   （`ev.byStateLong` 只作披露 —— 这就是"改话不改名单"）。
 *
 * 为什么必须单列一份登记：闸门改的是**"要不要动手"**，不是改名单。没有登记就按读数随手改，
 *   等于拿**同一段数据**做第二次筛选（多重比较）—— 那正是本项目一贯拒绝的做法。
 *   所以走**预注册走查**：先把判据与冻结日写死，此后只在新样本上复核；**通过前不许改默认**。
 *   这与 `signals_core.LS_TIGHT_CANDIDATE` 是同一套约定（登记 + 复核 + 静态守卫 + 人工提交）。
 *
 * ⚠ 本模块**没有任何生产路径读它**（与 LS_TIGHT_CANDIDATE 的 note 同款，那里也是这么写的）：
 *   它只作**登记与复核靶子**。静态守卫在 `test/test_badge_clock.js` §3，其中一条正向断言
 *   "实现里不许出现 `缩量`"—— 谁把候选直接实现进闸门、又没走完走查，那条会立刻红。
 *
 * 训练段读数（**为什么不现在就改**，全部可复算）：
 *   左侧 · 低位转折 · 5 日 · 次日开盘 · 池内净超额 · 扣 0.30%（口径 = `_rsp_study.js`）
 *     生产面板 499 天：放量 +0.93%（非重叠 t 0.8）· 缩量 +0.17%（−0.6）· 中性 −0.28%（−1.2）
 *     冻结长历史 859 天：放量 +0.97%（0.8）· **缩量 +0.19%（2.0）** · 中性 −0.26%（0.0）
 *     ⇒ 两段面板一致支持"中性不动手"；但**长样本里唯一够到 |t|≥2 的是缩量档**，
 *       而现行闸门把缩量也拦住了 ⇒ 这才是待裁决点（不是"放量不好"）。
 *   右侧 · 强势回踩（`leftside_core.RS_EV`）
 *     生产 499 天：放量 +0.37%（t 0.4）· 缩量 +0.23%（1.6）· 中性 −0.09%（−2.8）
 *     冻结长历史 859 天：中性 +0.34%（0.3）· 缩量 −0.25%（−1.1）· **放量 −0.04%（−2.2）**
 *     ⇒ **两段面板方向相反** ⇒ 互相矛盾时不构成可执行候选，只能登记"口径冲突待裁决"。
 *
 * 复算入口（两条命令，2026-10-01 实测均退 0）：
 *   node --max-old-space-size=4096 tools/dev/_rsp_study.js
 *   $env:DSH_DATA_DIR="<仓库>/backups/longhist/data"; node --max-old-space-size=4096 tools/dev/_rsp_study.js
 * ==========================================================================*/
"use strict";

const FROZEN_AT = "2026-10-01";
/* 判据（预注册、不许事后调）：与 `CFG.WALKFORWARD` / `LS_TIGHT_CANDIDATE` 的"冻结日之后的新样本"同一套。 */
const MIN_WINDOWS = 12, MIN_TINDEP = 2;
const CRITERIA = "冻结日之后的**纯新样本**（不含 " + FROZEN_AT + " 及更早）：净超额 > 0 ∧ 非重叠窗口 ≥ " +
  MIN_WINDOWS + " ∧ 两半段同号 ∧ 非重叠 |t| ≥ " + MIN_TINDEP;

/* 复算入口（上表两段的读数就是它们给的；2026-10-01 实测两条都退 0）。 */
const VERIFY = [
  "node --max-old-space-size=4096 tools/dev/_rsp_study.js",
  "DSH_DATA_DIR=<仓库>/backups/longhist/data node --max-old-space-size=4096 tools/dev/_rsp_study.js"
];
/* ⚠ 缺口（**解冻前必须先补**）：按 frozenAt「只取新样本」的复核器还没有 —— `_rsp_study.js` 只认 `--code`、
 *   没有起始日/区间参数，直接重跑会把**训练段**混进来，"新样本"就名不副实。
 *   补法照 `archive/dev-scripts/_ls_tight_walkforward.js`（那个脚本默认只取常量 frozenAt 之后）。
 *   ★ 不自己重写一份事件研究：那会造出第二套口径（本项目吃过这种亏）⇒ 缺口要点名，不许糊过去。 */
const VERIFY_GAP = "缺「按 frozenAt 只取新样本」的复核器：`_rsp_study.js` 无区间参数 ⇒ 直接重跑会把训练段混进来；" +
  "解冻前须照 `archive/dev-scripts/_ls_tight_walkforward.js` 补一个（默认取本常量 frozenAt 之后）。" +
  "⚠ 不许为它另写一份事件研究（会变成第二套口径）。";

const SIDE_GATES = [
  {
    key: "lsGateShortVolume", side: "left", label: "左侧闸门：**缩量档该不该放行**",
    frozenAt: FROZEN_AT,
    current: 'allow ≡ (t−1 状态 === "放量")',
    candidate: 'allow ≡ (t−1 状态 ∈ {"放量","缩量"}) —— 等价于"只把 中性 列为不动手档"',
    train: {
      prod: { panel: "生产 499 天（20240812~20260901）", 放量: 0.93, 缩量: 0.17, 中性: -0.28, t: { 放量: 0.8, 缩量: -0.6, 中性: -1.2 } },
      long: { panel: "冻结长历史 859 天", 放量: 0.97, 缩量: 0.19, 中性: -0.26, t: { 放量: 0.8, 缩量: 2.0, 中性: 0.0 } }
    },
    criteria: CRITERIA,
    status: "待裁决（0 天新样本）",
    why: "两段面板一致支持的是「中性不动手」；长样本里唯一 |t|≥2 的是**缩量**档，而现行闸门连它也拦。" +
      "⚠ 直接放行 = 在同一段数据上二次筛选（多重比较）⇒ 只许等新样本。",
    verify: VERIFY, verifyGap: VERIFY_GAP,
    note: "默认一行未动；本模块只作登记与复核靶子，没有任何生产路径读它。"
  },
  {
    key: "rsGateLongOverridesVolume", side: "right", label: "右侧闸门：**长样本推翻「放量最强」**",
    frozenAt: FROZEN_AT,
    current: 'allow ≡ (t−1 状态 === "放量")（判据只读生产面板 byState；长样本只作披露）',
    candidate: "**暂无可执行候选** —— 两段面板方向相反（生产 放量最强 · 长样本 放量最差、非重叠 t −2.2），" +
      "互相矛盾时列不出规则；解冻门槛因此多一条：**两段面板方向一致**",
    train: {
      prod: { panel: "生产 499 天", 放量: 0.37, 缩量: 0.23, 中性: -0.09, t: { 放量: 0.4, 缩量: 1.6, 中性: -2.8 } },
      long: { panel: "冻结长历史 859 天", 放量: -0.04, 缩量: -0.25, 中性: 0.34, t: { 放量: -2.2, 缩量: -1.1, 中性: 0.3 } }
    },
    criteria: CRITERIA + " ∧ **两段面板（生产 / 冻结长历史）方向一致**",
    status: "待裁决（口径冲突 · 0 天新样本）",
    why: "现行闸门要求「只在放量档动手」，而长样本上放量是**最差**档（非重叠 t −2.2）。" +
      "本轮只披露冲突、不改动作：口径互相矛盾时，任何方向的改动都能被另一半样本否掉。",
    verify: VERIFY, verifyGap: VERIFY_GAP,
    note: "默认一行未动；`leftside_core.RS_EV.caveat` 仍照原文披露冲突。"
  }
];

module.exports = { SIDE_GATES, FROZEN_AT, CRITERIA, MIN_WINDOWS, MIN_TINDEP, VERIFY, VERIFY_GAP };
