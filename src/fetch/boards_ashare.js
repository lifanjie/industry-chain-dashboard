/* =============================================================================
 * boards_ashare.js — 板块资金流**第三源**（ashareapi `/v1/sector`）
 *
 * 为什么要有第三个源（2026-10-08 实测）：
 *   本仓板块列表的主源是东财 push2、第二源是腾讯。实测 `data/sectors_data.js` 尾部
 *   `SECTORS_META` 当前是 **`boardsSrc:"tencent"`** —— 也就是说**已经在用第二源了**，
 *   而腾讯的行业板块只有 **31** 个（东财约 300），且它的口径与东财**不可直接比**。
 *   腾讯再挂掉时，`fetch_sectors` 只能「沿用上一份」（`boardsStale`），板块数字就是旧的。
 *   ashareapi 把这些上游封成「70 个源互为备份」，正是补这一层。
 *
 * 与本模块配套的两条纪律（与 boards_fallback.js 完全一致）：
 *   ① **本模块不发请求**：`opts.sector` 由 `fetch_sectors.js` 注入（生产走 `ashare_source.api.sector`）
 *      ⇒ 离线可测、且"发请求的地方"仍然只有一处；
 *   ② **逐条标 `flowSrc:"ashareapi"`**、整份标 `boardsSrc` —— 三个源的口径不同，
 *      **绝不允许"数据来自 A、却按 B 的列直接比较"**（boards_fallback 的头注释已记过这条教训）。
 *
 * ⚠ 口径：`mainNetInflow` 的单位以**运行时探测**为准（见 `pickFlowField`）——
 *   实测拿到的字段名是 `mainNetInflow`，但**元 / 万元 / 亿元**在文档里没有明确写死，
 *   所以这里**不猜**：按量级分档（≥1e6 视作元、≥1e4 视作万元、否则视作亿元）并**回写单位**，
 *   调用方与测试都能看见"这次按哪个档解释的"。宁可标注，也不要静默差 1e8。
 * ==========================================================================*/
"use strict";

/** 本模块只认这几个字段名（换名时改这里，不要在每个调用方各写一份） */
const NAME_KEYS = ["name", "boardName", "板块名称", "f14"];
const CODE_KEYS = ["code", "boardCode", "板块代码", "f12"];
const CHG_KEYS = ["changePct", "chg", "涨跌幅", "f3"];
const FLOW_KEYS = ["mainNetInflow", "mainFlow", "主力净流入", "netInflow", "f62"];
const PCT_KEYS = ["mainNetInflowRate", "mainPct", "主力净占比", "f184"];
const UP_KEYS = ["upCount", "上涨家数"];
const LEADER_KEYS = ["leader", "领涨股", "f128"];

const r2 = v => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;
const num = v => { const n = parseFloat(String(v == null ? "" : v).replace(/[,%\s]/g, "")); return isNaN(n) ? null : n; };

/** 按候选键名取第一个有值的（纯函数）。 */
function pick(row, keys) {
  if (!row || typeof row !== "object") return null;
  for (const k of keys) {
    const v = row[k];
    if (v != null && v !== "") return v;
  }
  return null;
}

/**
 * Markdown 表 → 行对象数组（纯函数）。**为什么必须有它**（2026-10-08 实测）：
 *   官方 SDK 调 `/v1/sector` 时把信封里的 `structured`/`tables` **丢掉**，只回 `data` = **一段 Markdown 正文**
 *   （服务端其实两样都发了）。⇒ 只认 array/structured/tables 的解析器**永远取不到行**，
 *   整条付费源静默返回空、退回免费源 —— 这正是"接了付费 API 却看不出效果"的根因。
 * 认不出表（没有表头行或没有数据行）⇒ 空数组 + `ok:false`，**不猜**。
 * @returns {{rows:Array, ok:boolean, why:string}}
 */
function parseMarkdownTable(md) {
  const lines = String(md == null ? "" : md).split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith("|"));
  if (lines.length < 3) return { rows: [], ok: false, why: "Markdown 里没有表（<3 行带 | 的行）" };
  const cells = l => l.replace(/^\|/, "").replace(/\|$/, "").split("|").map(s => s.trim());
  const head = cells(lines[0]);
  if (!head.length) return { rows: [], ok: false, why: "表头为空" };
  /* 跳过分隔行（|---|---| 这种） */
  const body = lines.slice(1).filter(l => !/^\|[\s|:\-]+\|$/.test(l));
  const rows = body.map(l => { const c = cells(l); const o = {}; head.forEach((h, i) => { o[h] = c[i]; }); return o; });
  return { rows: rows, ok: rows.length > 0, why: rows.length ? "" : "只有表头没有数据行" };
}

/**
 * 把 `mainNetInflow` 之类的**裸数**换算成"亿元"（本项目板块统一口径）。
 *
 * ⚠ 2026-10-08 实测纠正：**不要按"单行量级"分档** —— 同一次 `/v1/sector` 的 124 行里，
 *   原写法把 41 行判成"亿元"、82 行判成"万元"（差 1e4 ⇒ 同一个表内口径自相矛盾）。
 *   实测真实量级（124 行）：`mainNetInflow` **最小 431.75 / 中位 19310 / 最大 1566178**，
 *   而 `turnover` 是 **1318446** —— 若 `mainNetInflow` 是"元"，那中位 1.9 万元对一整个行业板块
 *   荒谬；若 `turnover` 是"元"，131 万元 = 一个行业板块一天成交额也荒谬。**同表两列必须同单位**，
 *   取"万元"则 turnover=131.8 亿（合理）、mainNetInflow 中位 1.93 亿（合理）⇒ **整表 = 万元**。
 *   ⇒ 现在按**整表**统一判一次（`pickFlowUnit(all)`），而不是逐行各判各的；判不了就如实标 `mixed`。
 * @returns {{yi:number|null, unit:string}}
 */
function flowToYi(raw, unit) {
  const n = num(raw);
  if (n == null) return { yi: null, unit: "none" };
  const u = unit || "wan";
  if (u === "yuan") return { yi: r2(n / 1e8), unit: "yuan" };
  if (u === "yi") return { yi: r2(n), unit: "yi" };
  return { yi: r2(n / 1e4), unit: "wan" };                    /* 默认万元（实测口径） */
}

/**
 * 由**整表**的原始值推断资金流单位（纯函数）。判据是"同表两列必须自洽"：
 *   `mainNetInflow` 与 `turnover` 同单位 ⇒ 用 turnover 的量级做锚（板块成交额按万元计约 1e5~1e7）。
 * 判不了（样本太小 / 两列都没有）⇒ 返回 `"wan"` 并把 `mixed` 标出来（**宁可标，不要静默差 1e4**）。
 * @returns {{unit:string, mixed:boolean, why:string}}
 */
function pickFlowUnit(rows) {
  const flows = (rows || []).map(r => num(pick(r, FLOW_KEYS))).filter(v => v != null && v !== 0).map(Math.abs);
  const turns = (rows || []).map(r => num(pick(r, ["turnover", "成交额", "成交金额"]))).filter(v => v != null && v !== 0).map(Math.abs);
  if (!flows.length) return { unit: "wan", mixed: true, why: "没有资金流样本" };
  const med = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const mf = med(flows), mt = turns.length ? med(turns) : null;
  /* 板块成交额：万元口径实测约 1e5~1e7；亿元口径约 1e1~1e3；元口径约 1e9~1e11 */
  if (mt != null) {
    if (mt >= 1e8) return { unit: "yuan", mixed: false, why: "成交额中位 " + mt + " ⇒ 元" };
    if (mt >= 1e4) return { unit: "wan", mixed: false, why: "成交额中位 " + mt + " ⇒ 万元" };
    return { unit: "yi", mixed: false, why: "成交额中位 " + mt + " ⇒ 亿元" };
  }
  if (mf >= 1e8) return { unit: "yuan", mixed: false, why: "资金流中位 " + mf + " ⇒ 元" };
  if (mf >= 1e4) return { unit: "wan", mixed: false, why: "资金流中位 " + mf + " ⇒ 万元" };
  return { unit: "yi", mixed: false, why: "资金流中位 " + mf + " ⇒ 亿元" };
}

/**
 * 从分档结果里取出**行数组**。`/v1/sector` 实测是"Markdown 正文 + structured + tables"三形态，
 * 而 SDK 剥掉信封后给哪一个**不保证**：实测 **SDK 只回 Markdown 字符串**（structured/tables 被丢掉），
 * 所以 Markdown 那条支路**必须有**，否则整条付费源静默返回空。
 * @returns {{rows:Array, shape:string}}
 */
function rowsOf(v) {
  if (Array.isArray(v)) return { rows: v, shape: "array" };
  if (typeof v === "string") { const m = parseMarkdownTable(v); return { rows: m.rows, shape: m.ok ? "markdown" : "markdown-empty" }; }
  if (!v || typeof v !== "object") return { rows: [], shape: typeof v };
  if (Array.isArray(v.structured) && v.structured.length) return { rows: v.structured, shape: "structured" };
  if (Array.isArray(v.tables) && v.tables.length && Array.isArray(v.tables[0])) return { rows: v.tables[0], shape: "tables" };
  if (typeof v.markdown === "string") { const m = parseMarkdownTable(v.markdown); if (m.ok) return { rows: m.rows, shape: "markdown" }; }
  if (Array.isArray(v.data) && v.data.length) return { rows: v.data, shape: "data" };
  return { rows: [], shape: "unknown" };
}

/**
 * 一行 → 本项目的板块结构（纯函数）。
 * @returns {object|null} 拿不到名字或资金流 ⇒ null（**宁可不给，也不写 0**）
 */
function ashareBoardRow(x, unit) {
  const name = pick(x, NAME_KEYS);
  if (!name) return null;
  const raw = pick(x, FLOW_KEYS);
  const f = flowToYi(raw, unit);
  if (f.yi == null) return null;
  const b = {
    name: String(name).trim(),
    code: String(pick(x, CODE_KEYS) || ""),
    chg: r2(num(pick(x, CHG_KEYS))),
    mainFlow: f.yi,
    flowSrc: "ashareapi",
    flowUnit: f.unit                     /* ★ 留证：这次是按哪个量级解释的（整表统一判，见 pickFlowUnit） */
  };
  const pct = num(pick(x, PCT_KEYS));
  if (pct != null) b.mainPct = r2(pct);
  const up = String(pick(x, UP_KEYS) || "");
  if (up) {                          /* 上游形态是 "30/34"：拆成上涨家数 + 总家数 */
    const m = up.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (m) { b.upN = parseInt(m[1], 10); b.total = parseInt(m[2], 10); }
    else { const n = num(up); if (n != null) b.upN = n; }
  }
  const leader = pick(x, LEADER_KEYS);
  if (leader) b.leader = String(leader).replace(/\([^)]*\)\s*$/, "").trim();   /* "中远海能(10.02)" → "中远海能" */
  return b;
}

/**
 * 抓一次 ashareapi 板块全表。
 * @param {{sector:Function}} opts `sector` **必传**（生产注入 `ashare_source.api.sector`；
 *        离线测试注入假实现）—— 本模块自己不发请求。
 * @returns {Promise<{industry:Array, concept:Array, src:string|null, shape:string, reason:string|null, unit:string|null}>}
 *          只填 `industry`：`/v1/sector` 实测**只有行业榜**（124 个），没有概念/地域表，
 *          也没有成分股名单 ⇒ `concept` 恒为空数组，**绝不拿行业去冒充概念**。
 */
async function fetchBoardsAshare(opts) {
  const o = opts || {};
  const sector = o.sector;
  const empty = (reason, shape) => ({ industry: [], concept: [], src: null, shape: shape || "none", reason: reason, unit: null });
  if (typeof sector !== "function") return empty("fetchBoardsAshare 需要注入 sector()（唯一发请求的地方在 fetch_sectors）");

  let v = null;
  try { v = await sector(o.opts || undefined); } catch (e) { return empty("sector() 抛错：" + (e && e.message ? e.message : e)); }
  if (!v || v.ok !== true) return empty("sector() 未成功：" + String((v && v.reason) || "未知"), v && v.state);

  /* SDK 剥了信封给 data；也可能给整信封（raw:true）——两种都认 */
  const body = (v.data && typeof v.data === "object" && !Array.isArray(v.data) && "ok" in v.data) ? v.data.data : v.data;
  const { rows, shape } = rowsOf(body);
  if (!rows.length) return empty("sector() 返回里没有行数组（shape=" + shape + "）", shape);

  const industry = [];
  const u = pickFlowUnit(rows);                       /* ★ 整表统一判一次单位（逐行各判会自相矛盾，实测踩过） */
  rows.forEach(x => { const b = ashareBoardRow(x, u.unit); if (b) industry.push(b); });
  if (!industry.length) return empty("sector() 有 " + rows.length + " 行，但没有一行能解析出板块名+资金流", shape);
  return {
    industry: industry, concept: [],
    src: "ashareapi", shape: shape,
    unit: u.unit, unitWhy: u.why,
    reason: u.mixed ? ("单位判定不可靠：" + u.why) : null
  };
}

module.exports = {
  NAME_KEYS, CODE_KEYS, CHG_KEYS, FLOW_KEYS, PCT_KEYS, UP_KEYS, LEADER_KEYS,
  pick, flowToYi, pickFlowUnit, parseMarkdownTable, rowsOf, ashareBoardRow, fetchBoardsAshare
};
