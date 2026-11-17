/* =============================================================================
 * ulist_row.js — `/api/ulist` 一行的**唯一**组装实现（`{f2…f66, flowSrc}`）
 *
 * 为什么要有这个文件（2026-10-08）：这个形状原先只在 `server.js` 的 `makeDiffEntry` 里组装，
 *   而"把行情主源换成付费 A股数据 API"要**再产生同一种行**（付费 `/v1/quote`）⇒ 两处各写一份
 *   必然漂移（本仓最忌讳：`f5` 是手、`f6` 是元、`f18` 是昨收…任一处写错就是静默错数）。
 *   ⇒ 收归一处，两条取数路都调它。
 *
 * ⚠ 单位与字段口径（都是实测确认的，别改）：
 *   · `f5` 成交量 = **手**（付费 `/v1/quote` 的 `volume` 是**股** ⇒ 调用方必须先 /100）
 *   · `f6` 成交额 = **元**（付费 `/v1/quote` 的 `amount` 是元 ✓；`/v1/snapshot` 的是**万元** ⇒ 差 1e4）
 *   · `f20`/`f21` 市值 = 元（`/v1/snapshot` 的 `total_market_cap` **已是亿元** ⇒ 要先 ×1e8）
 *   · `f18` = 昨收、`f17` = 今开（这两个在本仓历史上被写反过一次，见 资金流口径核查.md）
 * ==========================================================================*/
"use strict";

/**
 * 一行行情 + 资金流 → `/api/ulist` 的 diff 条目。
 * @param {string} code 6 位代码
 * @param {string[]|null} f 腾讯报价字段数组（`v_sh600000="…"` 按 `~` 切开）；为 null 时只回 `{f12}`
 * @param {number|null} f62 主力净额（**元**）：新浪 `netamount` 或付费 `main_net`
 * @param {number|null} f184 净占比
 * @param {number|null} f66 超大单净额
 * @param {string} [src] 资金流来源（默认"有值即 sina"）；付费补的那几只必须显式传 `"ashareapi"`
 */
function makeDiffEntry(code, f, f62, f184, f66, src) {
  if (!f) return { f12: code };
  return {
    f2: parseFloat(f[3]) || null, f3: parseFloat(f[32]) || null, f4: parseFloat(f[31]) || null,
    f5: parseFloat(f[36]) || null, f6: (parseFloat(f[37]) || 0) * 10000 || null,
    f8: parseFloat(f[38]) || null, f9: parseFloat(f[39]) || null,
    f12: code, f15: parseFloat(f[33]) || null, f16: parseFloat(f[34]) || null,
    f17: parseFloat(f[5]) || null, f18: parseFloat(f[4]) || null,
    f20: (parseFloat(f[45]) || 0) * 1e8 || null, f21: (parseFloat(f[44]) || 0) * 1e8 || null,
    f62: f62, f184: f184, f66: f66,
    flowSrc: f62 != null ? (src || "sina") : null
  };
}

/**
 * 直接用**已解析的数值**组装同一形状（付费 `/v1/quote` 那条路走这里 —— 它没有腾讯那种字段数组）。
 * 缺的项**留 null，不写 0**（0 是"真的是 0"，null 是"不知道"，本仓靠这个区分）。
 * @param {object} o `{code, price, chg, chgAmt, volumeHand, amountYuan, turnover, pe, mcapYi, prevClose, open, high, low, flowSrc, f62, f184, f66}`
 */
function rowOf(o) {
  const s = o || {};
  const n = v => (v == null || v === "" || !isFinite(parseFloat(v))) ? null : parseFloat(v);
  return {
    f2: n(s.price), f3: n(s.chg), f4: n(s.chgAmt),
    f5: n(s.volumeHand), f6: n(s.amountYuan),
    f8: n(s.turnover), f9: n(s.pe),
    f12: String(s.code || ""),
    f15: n(s.high), f16: n(s.low), f17: n(s.open), f18: n(s.prevClose),
    f20: s.mcapYi == null ? null : n(s.mcapYi) * 1e8, f21: null,
    f62: n(s.f62), f184: n(s.f184), f66: n(s.f66),
    flowSrc: s.flowSrc || null
  };
}

/**
 * 新浪日级资金流那一行 → 本仓的三个字段（**唯一实现**）。
 * ⚠ `ratioamount` 是**比率**（0.051）⇒ ×100 成百分数后才能与东财 `f184` 比；
 *   实测这条口径在"东财 fflow → 新浪兜底"与"付费主源 → 新浪兜底"两条路上必须一致，故收归一处。
 * ⚠ **0 与 NaN 口径（2026-11-17 C1）**：0 保留（"真的是 0"）、NaN/缺字段才 null；旧 `||null` 折叠 0
 *   与保 0 的两处不一致。统一后 ulist 路零流行标 sina 且不算缺口。消费方五处见 test_sina_flow §6 守卫。
 * @param {object|null} r 新浪返回的首行
 * @returns {{f62:number|null, f184:number|null, f66:number|null}}
 */
function parseSinaFlow(r) {
  if (!r) return { f62: null, f184: null, f66: null };
  const n = v => { const x = parseFloat(v); return isNaN(x) ? null : x; };
  const ra = n(r.ratioamount);
  return {
    f62: n(r.netamount),
    f184: ra == null ? null : ra * 100,
    f66: n(r.r0_net)
  };
}

/**
 * 把资金流**盖上**一行（行情字段不动）。三条取数路共用：腾讯路（无 base）、
 * 付费路（有 base，行情来自付费）、新浪兜底（补缺口）。
 * @param {object|null} row 现成的行（可为 null ⇒ 现场按 `f12` 造一个最小行）
 * @param {string} code 6 位代码
 * @param {{f62:number|null,f184:number|null,f66:number|null}} f
 * @param {string|null} flowSrc 资金流来源（`"sina"` / `"ashareapi"` / null=东财或不知道）
 */
function overlayFlow(row, code, f, flowSrc) {
  const out = row ? Object.assign({}, row) : { f12: code };
  out.f62 = f && f.f62 != null ? f.f62 : null;
  out.f184 = f && f.f184 != null ? f.f184 : null;
  out.f66 = f && f.f66 != null ? f.f66 : null;
  /* 有值就必须说清来源；没有值一律 null（"不知道"不许冒充成某个来源） */
  out.flowSrc = out.f62 != null ? (flowSrc || "sina") : null;
  return out;
}

module.exports = { makeDiffEntry, rowOf, parseSinaFlow, overlayFlow };
