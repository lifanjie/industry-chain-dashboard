"use strict";
/* ai_vol_weight.js — 逆波动率权重（volWeight）+ 拥挤乘数（crowdAdj）的计算与注入
 * 从 ai_signals.js 拆出以遵守文件长度棘轮（ai_signals.js 贴死 197 行基线）。
 * 唯一职责：给 bulk 行与 signals list 条目补 volWeight / crowdAdj 字段。 */
const path = require("path");
const DR = require("../../data_root.js");
const FR = require("../shared/fresh_require.js");

/* invVolOf: 21日 1/σ（suggestWeights 同口径），原始值未归一化，跨方案风险预算可比 */
function invVolOf(bars, code) {
  const b = bars[code]; if (!b || !Array.isArray(b.c) || b.c.length < 21) return null;
  const c = b.c.slice(-21), rets = [];
  for (let k = 1; k < c.length; k++) if (c[k - 1] > 0) rets.push(c[k] / c[k - 1] - 1);
  if (rets.length < 10) return null;
  const mu = rets.reduce((a, x) => a + x, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, x) => a + (x - mu) * (x - mu), 0) / rets.length);
  return sd > 1e-6 ? +(1 / sd).toFixed(4) : null;
}

/* 给 bulk 行就地补 volWeight + crowdAdj */
function enrichBulkRows(rows, ctx) {
  let cyqPer = null;
  try { cyqPer = FR.freshRequire(path.join(DR.DATA, "cyq_data.js")).CYQ; } catch (e) { cyqPer = null; }
  rows.forEach(r => {
    r.volWeight = invVolOf(ctx.bars, r.code);
    r.crowdAdj = crowdAdjOf(cyqPer, r.code);
  });
  return rows;
}

/* 给 signals list 每条 item 补 volWeight（返回新数组，不改原值） */
function enrichSignalsList(list, ctx) {
  return (list || []).map(x => Object.assign({}, x, { volWeight: invVolOf(ctx.bars, x.code) }));
}

/* crowdAdjOf: 拥挤乘数（获利盘 w>90% → 0.7，否则 1.0）
 * 依据：台账 L26「获利盘>90% 双向波动放大，不是看跌」⇒ 收紧仓位而非排除。
 * α=0.7 是初始值（方案文档 §7 待确认事项 2），用户确认后可能调整。 */
function crowdAdjOf(cyqPer, code) {
  if (!cyqPer) return 1.0;
  const e = cyqPer[code];
  return (e && e.w != null && e.w > 90) ? 0.7 : 1.0;
}

const MARKER_COLUMN = { key: "volWeight", desc: "📉逆波动率(21日1/σ,suggestWeights同口径,原始值未归一化,跨方案风险预算可比,非仓位建议)" };
const CROWD_COLUMN = { key: "crowdAdj", desc: "⚠️拥挤乘数(获利盘>90%→0.7,否则1.0;L26风控主张,用于调整风险预算,非排除信号)" };

module.exports = { invVolOf, crowdAdjOf, enrichBulkRows, enrichSignalsList, MARKER_COLUMN, CROWD_COLUMN };
