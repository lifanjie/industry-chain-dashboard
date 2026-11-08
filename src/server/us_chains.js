/* =============================================================================
 * us_chains.js — 把「美股锚」聚合到 **A 股产业链**（/us 默认视图的数据层）
 *
 * 为什么是链而不是行业：用户要的是「以评估 A 股为目的」。行业分组（AI硬件/医药…）
 * 回答"美股哪块在动"；链聚合回答"隔夜这条 A 股链有没有外盘信号、A 股覆盖多少"。
 * 两条轴并存，但链视图是主视图。
 *
 * 口径（与 US_MAP 同一份真相源，不在前端重算）：
 *   · 一条美股属于哪条链 = 该条 A 股代码的**有效 preset**（item[3] > node.p）；
 *   · 一只美股可属于多条链（跨链条目）；同一链内按代码去重；
 *   · `aMapped` = 该链里**被至少一条美股映射到**的 A 股代码数（不是条目数）；
 *   · `aTotal` = 该链股票池规模（presets.js 末尾 IIFE 合并后的口径）；
 *   · 0 锚的链**不给 0.00% 均值**，给 `gap` 原因（diamond/fusion 无纯美股对标）。
 * ==========================================================================*/
"use strict";

/** 没有纯美股对标的链（与 data/us_data.js 的 US_CHAIN_GAPS 同源；调用方可覆盖）。 */
const GAPS = {
  diamond: "美股无纯培育钻石/超硬材料上市标的（行业主要在非上市与港股）；不编个股映射。",
  fusion: "美股无纯可控核聚变上市标的；CEG/VST 是核电运营，只能作邻近代用，未编映射。"
};

function iconOf(label) {
  const s = String(label || "");
  const first = s.split(" ")[0];
  return first && first.length <= 4 ? first : "•";
}

/** chain → {us:{code:1}, a:{code:1}, a1:{code:1}}；只统计"有效 preset 且该代码真在这条链里"的条目。 */
function membership(usMap, presetsData) {
  const P = (presetsData && presetsData.presets) || {};
  const out = {};
  const ensure = k => (out[k] = out[k] || { us: {}, a: {}, a1: {} });
  Object.keys(usMap || {}).forEach(us => {
    const node = usMap[us] || {};
    (node.items || []).forEach(it => {
      if (!Array.isArray(it) || !it[0]) return;
      const code = String(it[0]);
      const preset = (typeof it[3] === "string" && it[3] && P[it[3]]) ? it[3] : node.p;
      if (!preset || !P[preset]) return;
      if (!(P[preset].stocks || []).some(s => s && s.code === code)) return;
      const e = ensure(preset);
      e.us[us] = 1;
      e.a[code] = 1;
      if (it[2] === 1) e.a1[code] = 1;
    });
  });
  return out;
}

/**
 * @param {object} members membership() 的输出
 * @param {object} presetsData presets_map.readPresets() 的输出
 * @param {object} quotes us_quotes 的报价 {usCode: {price,pct,mcap,suspect}}
 * @param {function} statsFn us_build.stats（注入，避免两处各写一份均值口径）
 * @param {object} gaps 覆盖 GAPS
 */
function rows(members, presetsData, quotes, statsFn, gaps) {
  const P = (presetsData && presetsData.presets) || {};
  const order = (presetsData && presetsData.order) || Object.keys(P);
  const G = gaps || GAPS;
  const q = quotes || {};
  return order.map(k => {
    const chain = P[k] || {};
    const m = (members && members[k]) || { us: {}, a: {}, a1: {} };
    const codes = Object.keys(m.us);
    const viewItems = codes.map(c => {
      const x = q[c];
      return x ? { c: c, pct: x.pct, mcap: x.mcap, suspect: x.suspect, price: x.price } : { c: c };
    });
    const st = statsFn(viewItems);
    const ok = codes.filter(c => q[c] && q[c].price != null).length;
    return {
      key: k,
      l: chain.label || k,
      icon: iconOf(chain.label),
      n: codes.length,
      ok: ok,
      avg: st.avg,
      weight: st.weight,
      weightedN: st.weightedN,
      exNoMcap: st.exNoMcap,
      up: st.up,
      dn: st.dn,
      mcapSum: st.mcapSum,
      aTotal: (chain.stocks || []).length,
      aMapped: Object.keys(m.a).length,
      aStrength1: Object.keys(m.a1).length,
      items: codes,
      gap: codes.length ? null : (G[k] || "暂无美股锚（未编映射）")
    };
  });
}

module.exports = { GAPS, membership, rows, iconOf };
