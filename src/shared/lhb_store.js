/* =============================================================================
 * lhb_store.js — 「龙虎榜 / 涨停板」每日快照的**唯一落盘实现**（2026-11-06 新增）
 *
 * 为什么需要它：上游 `push2ex` / `datacenter` 对**同一个历史交易日**会给出不同答案（实测 11-04
 *   `118→112`、11-05 `84→79→84`、11-05 把 002088 回 6 次、17:27 的 11-05 只回 79/84 行、
 *   11-06 龙虎榜 17:27 空、17:31 又回 63 行）。页面每 60 秒重取一次 ⇒ 同一交易日的复盘读数会漂。
 *   落盘后：**已冻结的交易日只读存档**，当天盘中仍用实时。
 *
 * 文件：`<数据根>/lhb/YYYYMMDD.json`（与 `data/history/` 同一命名习惯）。一份 = 一天：
 *   { schema, day, savedAt, source, zt, zb, lhb, stats, reasons }
 *   · zt/zb    ：{ count, rows, dups }（rows 含 reason / limitUpType，见 lhb_live）
 *   · lhb      ：只有**同日**榜单才存；未发布/滞后一律 null（不把昨天的榜单存成今天的）
 *   · stats    ：保存时的统计（P2 可回放用；池冻结后不再改）
 *   · reasons  ：{ ok, count, matched, error }（涨停原因取数元信息）
 *
 * 合并规则（`save` 的语义，避免"后一次写入把更完整的前一次冲掉"）：
 *   · 池一旦有效落盘就**不再覆盖**（除非 `{force:true}`，只给人工重跑用）；
 *   · 新数据带的 `reason` 只**填空**，不改已有文字、不改行数；
 *   · 龙虎榜只在 `lhb.day === day` 时才存；已有同日榜单 keep，滞后榜单绝不入库；
 *   · 内容（去掉 savedAt）没变 ⇒ **不写盘**（幂等，P5）。
 *
 * 原子写：同目录 `.tmp` + rename；失败清理 tmp，不破坏旧档。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");

const SCHEMA = 1;
const ROOT_DIR = path.join(DATA, "lhb");

const d8 = day => String(day == null ? "" : day).replace(/\D/g, "").slice(0, 8);
const dashed = day => { const s = d8(day); return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : ""; };
const dirOf = dir => dir || ROOT_DIR;
const fileOf = (day, dir) => path.join(dirOf(dir), d8(day) + ".json");

const poolOk = p => !!(p && Array.isArray(p.rows) && p.rows.length && !p.missing && !p.partial);
const copy = o => JSON.parse(JSON.stringify(o));

/** 填原因：只补 null，不改已有文字、不改行数。返回补了几条。 */
function fillReasons(rows, patchRows) {
  const map = {};
  (patchRows || []).forEach(r => { if (r && r.code && r.reason) map[r.code] = { reason: r.reason, type: r.limitUpType || null }; });
  let n = 0;
  (rows || []).forEach(r => {
    if (r && !r.reason && map[r.code]) { r.reason = map[r.code].reason; if (!r.limitUpType) r.limitUpType = map[r.code].type; n++; }
  });
  return n;
}

function load(day, dir) {
  const d = dashed(day);
  if (!d) return null;
  try {
    const j = JSON.parse(fs.readFileSync(fileOf(d, dir), "utf8"));
    if (!j || j.schema !== SCHEMA || j.day !== d) return null;
    return j;
  } catch (e) { return null; }
}

function save(day, patch, opts) {
  const d = dashed(day);
  if (!d) return { ok: false, error: "day 非法：" + day };
  const o = opts || {}, dir = dirOf(o.dir);
  const old = load(d, dir);
  const src = patch || {};
  const out = {
    schema: SCHEMA, day: d, savedAt: new Date().toISOString(),
    source: src.source || (old && old.source) || "eastmoney",
    zt: null, zb: null, lhb: null, stats: null,
    reasons: src.reasons || (old && old.reasons) || null
  };
  let changed = false;

  /* —— 池：有效旧档优先；新档只在旧档无效/为空或 force 时替换 —— */
  ["zt", "zb"].forEach(k => {
    const ov = old && old[k], nv = src[k];
    if (poolOk(ov) && !o.force) {
      out[k] = copy(ov);
      if (nv && nv.rows) fillReasons(out[k].rows, nv.rows);
    } else if (poolOk(nv)) {
      out[k] = copy(nv);
      changed = true;
    } else if (poolOk(ov)) {
      out[k] = copy(ov);
    }
    /* 文件里的 count 一律 = **去重后的行数**（上游 tc 可能含重复/多计，见 lhb_live 的 dups 说明）。
     * 旧档如果 count 与行数不一致，这里顺手归一（不删行、不改内容）。 */
    if (out[k] && Array.isArray(out[k].rows)) out[k].count = out[k].rows.length;
  });
  /* 池没变也要接受新统计：stats 是**派生量**（依赖前一日池），前一日后来才落盘时它要跟着更新；
   * 池本身仍然冻结（上面那条规则没动）。 */
  if (src.stats) out.stats = copy(src.stats);
  else if (old && old.stats) out.stats = copy(old.stats);

  /* —— 龙虎榜：只存同日；已有的同日榜单不被滞后数据覆盖 —— */
  const oldLhb = old && old.lhb, newLhb = src.lhb;
  if (oldLhb && oldLhb.day === d) out.lhb = copy(oldLhb);
  else if (newLhb && newLhb.day === d) { out.lhb = copy(newLhb); changed = true; }

  /* —— 原因元信息：新的 ok 覆盖旧的 failed，旧 ok 不被空结果冲掉 —— */
  if (src.reasons && (!old || !old.reasons || src.reasons.ok || !old.reasons.ok)) out.reasons = copy(src.reasons);
  /* 元信息必须与**存下来的池**同源：抓取时是 47 只、旧档冻结 46 只的情况下，matched 不能报 47/46 */
  if (out.reasons && out.zt && Array.isArray(out.zt.rows)) {
    const total = out.zt.rows.length;
    const matched = out.zt.rows.filter(r => r && r.reason).length;
    out.reasons = Object.assign({}, out.reasons, { matched: matched, withReason: matched, total: total });
  }

  const canon = j => JSON.stringify(Object.assign({}, j, { savedAt: "" }));
  if (old && canon(out) === canon(old)) return { ok: true, file: fileOf(d, dir), changed: false, skipped: true };

  let tmp = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    tmp = path.join(dir, d8(d) + "." + process.pid + "." + Math.random().toString(16).slice(2, 8) + ".tmp");
    fs.writeFileSync(tmp, JSON.stringify(out), "utf8");
    fs.renameSync(tmp, fileOf(d, dir));
  } catch (e) {
    try { if (tmp) fs.unlinkSync(tmp); } catch (x) { /* 清不掉就留着给人看，但不要把异常盖住 */ }
    return { ok: false, file: fileOf(d, dir), error: e.message };
  }
  return { ok: true, file: fileOf(d, dir), changed: true };
}

function list(dir) {
  const d = dirOf(dir);
  let names = [];
  try { names = fs.readdirSync(d).filter(n => /^\d{8}\.json$/.test(n)); } catch (e) { return []; }
  return names.map(n => load(n.slice(0, 8), d)).filter(Boolean)
    .map(j => ({ day: j.day, zt: j.zt ? ((j.zt.rows || []).length || j.zt.count || 0) : 0,
      zb: j.zb ? ((j.zb.rows || []).length || j.zb.count || 0) : 0,
      lhbDay: j.lhb ? j.lhb.day : null, lhb: j.lhb ? (j.lhb.count != null ? j.lhb.count : ((j.lhb.rows || []).length)) : 0,
      reasons: j.reasons ? j.reasons.matched : null, savedAt: j.savedAt, source: j.source }))
    .sort((a, b) => (a.day < b.day ? 1 : -1));
}

module.exports = { SCHEMA: SCHEMA, ROOT_DIR: ROOT_DIR, fileOf: fileOf, load: load, save: save, list: list,
  _pure: { d8: d8, dashed: dashed, poolOk: poolOk, fillReasons: fillReasons } };
