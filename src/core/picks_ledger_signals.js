/* =============================================================================
 * picks_ledger_signals.js —— 6 个「零验证信号」的业绩验证条目（LEDGER_DEF 的追加段）
 *
 * 为什么独立成文件：`picks_ledger.js` 贴死长度棘轮（571/571），加 6 条新台账会超容差。
 * 这里只放「信号本身有没有池内超额」的 6 条 —— 与 stateGates.left/right 的「什么量能状态下可用」
 * 是两回事（那两条回答的是状态适用性，这里回答的是信号自己的留出表现）。
 *
 * 口径（与 tools/dev/_rsp_study.js 完全同一套，不另写实现）：
 *   次日开盘成交 · 事件冷却 10 日 · 池内超额（减当日全池等权）· 扣 0.30% · 主口径 5 日。
 * 两段面板：生产 499 天（data/，末日 2026-10-09）与冻结长历史 859 天（backups/longhist/data，另一条复权序列）。
 * 预注册判据（沿用 L24/L25/L27 的表述）：留出净 > 0 且 非重叠 t ≥ 2 且 ≥2 状态同号。
 *   「留出」= 冻结 859 天那段（更长、独立复权序列）。
 *
 * ⚠ 口径陷阱（台账 L24 同款）：qsUp/qsDiv/qMom 的主力流用 flows_long（新浪口径、只用符号）；
 *   flows_long 的 532 个交易日是**并集**、仅 300 天覆盖 ≥700 只 ⇒ 有效样本是事件天数（~290），
 *   不是面板全长（499/859）。qMom 的「质量 A/B」取自**当前快照**（point-in-time 不可得）⇒ 数字含前视、偏乐观。
 * ==========================================================================*/
"use strict";

module.exports = [
  /* L37 低位转折（lsTurn） */
  { id: "L37", name: "低位转折（lsTurn）自身有池内超额", kind: "factor", source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 162, indepDays: 807, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 3 },
    note: "口径（_rsp_study.js · 次日开盘 · 冷却10日 · 池内超额 · 扣0.30% · 5日）：" +
      "生产 499 天 净 +0.16% · 中位 −0.65% · 胜率 44.2% · 非重叠 t 2.0（93窗）· 触发 7662 次 / 465 事件天；" +
      "冻结 859 天 净 +0.11% · 中位 −0.40% · 胜率 46.1% · 非重叠 t 1.3（162窗）· 触发 12447 次 / 807 事件天。" +
      "冻结分档：中性 −0.26% / 放量 +0.97% / 缩量 +0.19% ⇒ 放量+缩量两档为正。" +
      "★ 判据：留出（冻结）净 +0.11%>0 ✓、非重叠 t 1.3<2 ✗、≥2 状态同号 ✓ ⇒ **未过**（只差 t 一项；放量档两面板都是最强正档）。",
    history: [{ round: "本轮", verdict: "未过（非重叠 t 1.3 < 2）",
      detail: "两面板净都为正（+0.16%/+0.11%）、放量+缩量两档同号，但冻结非重叠 t 1.3<2 ⇒ 按预注册判据未过；仍只作预告，不是买入信号。复现 node tools/dev/_rsp_study.js" }] },

  /* L38 低位观察（lsPool） */
  { id: "L38", name: "低位观察（lsPool）自身有池内超额", kind: "factor", source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 172, indepDays: 857, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 3 },
    note: "口径（同上）：生产 499 天 净 −0.25% · 中位 −0.61% · 胜率 43.9% · 非重叠 t −0.1（100窗）· 触发 24916 次 / 497 事件天；" +
      "冻结 859 天 净 −0.22% · 中位 −0.46% · 胜率 45.0% · 非重叠 t 0.0（172窗）· 触发 41292 次 / 857 事件天。" +
      "冻结分档：中性 −0.28% / 放量 −0.06% / 缩量 −0.19% ⇒ 三状态全负。" +
      "★ 判据：留出净 −0.22% ≤0 ✗ ⇒ **未过**。它是观察全集（约占全池一半），不是可操作短名单；要可操作名单用 markers.poolSelect 精选层。",
    history: [{ round: "本轮", verdict: "未过（净为负）",
      detail: "两面板净均为负（−0.25%/−0.22%）、三状态全负 ⇒ 没有任何已验证超额，仍是「观察全集」不是「选股名单」。复现 node tools/dev/_rsp_study.js" }] },

  /* L39 强势回踩（rightSide） */
  { id: "L39", name: "强势回踩（rightSide）自身有池内超额", kind: "factor", source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 154, indepDays: 767, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 3 },
    note: "口径（同上）：生产 499 天 净 +0.21% · 中位 −1.18% · 胜率 43.7% · 非重叠 t −1.2（96窗）· 触发 4630 次 / 479 事件天；" +
      "冻结 859 天 净 +0.12% · 中位 −1.06% · 胜率 43.6% · 非重叠 t 1.5（154窗）· 触发 5607 次 / 767 事件天。" +
      "冻结分档：中性 +0.34% / 放量 −0.04% / 缩量 −0.25% ⇒ 仅中性一档为正、放量档为负（与生产「放量最强 +0.26%」相反）。" +
      "★ 判据：留出净 +0.12%>0 ✓、非重叠 t 1.5<2 ✗、≥2 状态同号 ✗（只有中性一档为正）⇒ **未过**。右侧「只在放量档可用」已披露为待重估。",
    history: [{ round: "本轮", verdict: "未过（t 1.5<2 且放量档转负）",
      detail: "冻结面板放量档 −0.04%（非重叠 t −2.2）推翻了生产「放量最强」，且只有中性一档为正 ⇒ 未过。复现 node tools/dev/_rsp_study.js" }] },

  /* L40 量价齐升（qsUp） */
  { id: "L40", name: "量价齐升（qsUp）自身有池内超额", kind: "factor", source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 58, indepDays: 290, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 3 },
    note: "口径（同上）：生产 499 天 净 −0.31% · 中位 −1.09% · 胜率 41.7% · 非重叠 t 0.2（60窗）· 触发 11299 次 / 296 事件天；" +
      "冻结 859 天 净 −0.30% · 中位 −1.06% · 胜率 41.9% · 非重叠 t 0.3（58窗）· 触发 11056 次 / 290 事件天。" +
      "冻结分档：中性 −0.17% / 缩量 −0.67% / 放量 −0.29% ⇒ 三状态全负。" +
      "★ 判据：留出净 −0.30% ≤0 ✗ ⇒ **未过**（它是形态标记，不是买入信号）。" +
      "⚠ 主力流用 flows_long（新浪口径、只用符号）；其 532 天是并集、仅 300 天覆盖 ≥700 只 ⇒ 有效样本 ~290 事件天，不是面板全长。",
    history: [{ round: "本轮", verdict: "未过（净为负）",
      detail: "两面板净均为负、三状态全负 ⇒ 无超额。复现 node tools/dev/_rsp_study.js" }] },

  /* L41 资金背离（qsDiv） */
  { id: "L41", name: "资金背离（qsDiv）自身有池内超额", kind: "factor", source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 58, indepDays: 289, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 3 },
    note: "口径（同上）：生产 499 天 净 −0.27% · 中位 −1.17% · 胜率 42.0% · 非重叠 t −0.1（59窗）· 触发 8662 次 / 294 事件天；" +
      "冻结 859 天 净 −0.27% · 中位 −1.15% · 胜率 42.1% · 非重叠 t −0.1（58窗）· 触发 8442 次 / 289 事件天。" +
      "冻结分档：中性 −0.50% / 缩量 −0.26% / 放量 +0.10% ⇒ 仅放量档微正。" +
      "★ 判据：留出净 −0.27% ≤0 ✗ ⇒ **未过**（它是形态标记，不是买入信号）。⚠ 主力流口径同 L40（新浪、只用符号）。",
    history: [{ round: "本轮", verdict: "未过（净为负）",
      detail: "两面板净均为负、仅放量档微正（+0.07~+0.10%）⇒ 无稳健超额。复现 node tools/dev/_rsp_study.js" }] },

  /* L42 质量动量（qMom） */
  { id: "L42", name: "质量动量（qMom）自身有池内超额", kind: "factor", source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 58, indepDays: 286, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 3 },
    note: "口径（同上）：生产 499 天 净 −0.28% · 中位 −0.84% · 胜率 43.0% · 非重叠 t 0.9（59窗）· 触发 10594 次 / 291 事件天；" +
      "冻结 859 天 净 −0.28% · 中位 −0.82% · 胜率 43.0% · 非重叠 t 0.8（58窗）· 触发 10386 次 / 286 事件天。" +
      "冻结分档：中性 −0.22% / 缩量 −0.62% / 放量 −0.15% ⇒ 三状态全负。" +
      "★ 判据：留出净 −0.28% ≤0 ✗ ⇒ **未过**。⚠ 双口径陷阱：「质量A/B」取自当前快照（point-in-time 不可得）⇒ 给历史日打分有前视，数字偏乐观；主力流口径同 L40（新浪、只用符号）。",
    history: [{ round: "本轮", verdict: "未过（净为负 + 前视）",
      detail: "两面板净均为负、三状态全负；且质量 A/B 是当前快照打分（前视），实测数字已偏乐观仍为负 ⇒ 无超额。复现 node tools/dev/_rsp_study.js" }] }
];
