/* =============================================================================
 * us_links.js — 美股 → A 股链接的**富化**（名称 / 有效链 / 强度统计）
 *
 * 解决什么（用户点名「A股股票名称缺失」）：
 *   `US_MAP` 的条目是 `[6位代码, 理由, 强度]` —— 理由不是名称。页面只画代码+理由，
 *   读者根本不知道 601138 是工业富联。名称只能从 `presets.js` 解析（唯一真相源），
 *   不许在 `us_data.js` 里再抄一份 code→name。
 *
 * 另一条纪律（错链 BUG）：
 *   `US_MAP.p` 是一个节点的主链，但一个节点里常有**跨链**条目（TSLA 既有机器人也有智驾）。
 *   条目可选第 4 位 = 该条代码所属链 `[code, why, strength, preset]`。
 *   本模块把「有效 preset」算出来，并校验它**真的包含该代码**；不通过时回退到
 *   "包含该代码的第一条链"并标 `fallback:true`（运行时防御），测试则要求 fallback=0。
 * ==========================================================================*/
"use strict";

/** 有效链：item[3]（若合法）> node.p；未通过"该代码真在这条链里"校验时回退。 */
function resolvePreset(node, item, codeMap) {
  const meta = codeMap[String(item[0] || "")] || null;
  const chains = meta ? meta.chains.slice() : [];
  const declared = (typeof item[3] === "string" && item[3]) ? item[3] : ((node && node.p) || null);
  const ok = !!(declared && chains.indexOf(declared) >= 0);
  const preset = ok ? declared : (chains[0] || declared || null);
  return { meta: meta, chains: chains, declared: declared, preset: preset, fallback: !ok && !!preset };
}

/** 把 US_MAP 富化成 {links, nameMissing, fallback}；links[us] = {p, items:[{…}]}。 */
function enrich(usMap, presetsData) {
  const codeMap = (presetsData && presetsData.codeMap) || {};
  const links = {};
  let nameMissing = 0, fallback = 0, items = 0;
  Object.keys(usMap || {}).forEach(us => {
    const node = usMap[us] || {};
    const out = [];
    (node.items || []).forEach(it => {
      if (!Array.isArray(it) || !it[0]) return;
      items++;
      const r = resolvePreset(node, it, codeMap);
      if (!r.meta) nameMissing++;
      if (r.fallback) fallback++;
      out.push({
        code: String(it[0]),
        name: r.meta ? r.meta.name : null,
        why: String(it[1] || ""),
        strength: it[2] === 1 ? 1 : 2,
        preset: r.preset,
        declared: r.declared,
        fallback: r.fallback,
        chains: r.chains,
        nameMissing: !r.meta
      });
    });
    links[us] = { p: node.p || null, items: out };
  });
  return { links: links, nameMissing: nameMissing, fallback: fallback, items: items };
}

module.exports = { enrich, resolvePreset };
