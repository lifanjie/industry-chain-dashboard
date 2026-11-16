/* =============================================================================
 * rowstore.js — `panelDays` 的**按日列式行存储**（L5，2026-11-15）
 *
 * 为什么：面板 575 天 × 约 1227 行 × 77 字段的行对象常驻约 1.3–1.4GB；消费方全部是
 * **逐日顺序**读取（panelReport / factorIC / screenPortfolio / picks_wf / picks_plans /
 * picks_promote / leftside_core.verify）。把每天的行数组按字段存成 typed array，只保留最近
 * 一天解码出来的行对象，常驻从 ~1.4GB 降到 ~0.45GB。
 *
 * 为什么不是 v8 blob（2026-11-15 实测否掉）：`v8.serialize(rows)` 按天做会丢掉跨日的字符串/
 * 结构去重 —— 单面板 blob 合计 **1.4GB**（对比整份 panel 序列化 734MB），峰值反而到 5.3GB。
 *
 * 编码协议（按首日行自动推断，无手写 77 字段清单）：
 *   · number  → Float64Array + Uint8Array 状态（0 有值 / 1 null / 2 undefined）
 *   · string  → Int32Array 字典下标（>=0 有值 / -1 null / -2 undefined）+ 当日字典
 *   · boolean → Uint8Array（0 false / 1 true / 2 null / 3 undefined）
 *   · 全 null/undefined 的列（f2/f10/... 未配置期限）按 number 存，解码回 null
 *   · 已知字符串/布尔列用白名单（code/name/seg/grade/xw、entryBlocked）；其余列按首个非空值推断
 *
 * 契约：
 *   · `day.rows` 是**非枚举 getter**（`v8.serialize(panel)`/JSON 不会物化全部行）；
 *   · 解码副本**只读**：生产路径没有"改行并期望写回"的用法（residualize/scoreRank 都在 attach 前）；
 *   · 单日缓存：只留最近一天；新消费方若把多天 rows 都留住，内存会回到改造前（不是算错）；
 *   · schema 按面板重置：每个 `panelDays` 开头调 `reset()`；跨面板的旧 day 自带 fields/template，解码不受影响。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), v8 = require("v8");

const NUM = 0, STR = 1, BOOL = 2;
const STR_KEYS = { code: 1, name: 1, seg: 1, grade: 1, xw: 1 };
const BOOL_KEYS = { entryBlocked: 1 };
const DISK = process.env.PICKS_ROWSTORE_DISK === "1";

let SCHEMA = null;                 /* 当前面板的 { keys, fields, template, rowsig } */
let lastDay = null, lastRows = null, lastColDay = null, lastCols = null;
let DIR = null, SEQ = 0;
const FACTORY = new Map();

function ensureDir() {
  if (!DIR) {
    DIR = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-rowstore-"));
    process.once("exit", cleanup);
  }
  return DIR;
}
/* 清掉本进程所有落盘列（buildPack 结束/进程退出）；release 只删自己那批。 */
function cleanup() {
  if (!DIR) return;
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch (e) { /* 忽略退出清理失败 */ }
  DIR = null;
}

function reset() { SCHEMA = null; lastDay = null; lastRows = null; lastColDay = null; lastCols = null; }
function clearCache() { lastDay = null; lastRows = null; lastColDay = null; lastCols = null; }

/** 消费方用完面板后**确定释放**列存（typed array 是 external，V8 的堆压力看不到它）。 */
function release(days, ctx) {
  if (!Array.isArray(days)) return;
  /* 缓存开着时面板可能被后续调用命中；释放权归缓存所有者（生产 `PICKS_PANEL_CACHE=0`，
   * 这里 size 恒为 0 ⇒ 照常释放；缓存开启的测试/研究路径不做确定性释放，避免释放后又被命中）。 */
  if (ctx && ctx._panelCache && typeof ctx._panelCache.size === "number" && ctx._panelCache.size > 0) return;
  if (ctx && ctx._panelCache && typeof ctx._panelCache.forEach === "function") {
    let cached = false;
    ctx._panelCache.forEach(v => { if (v === days) cached = true; });
    if (cached) return;                         /* 缓存着的面板由缓存所有者释放 */
  }
  for (let i = 0; i < days.length; i++) if (days[i]) {
    const d = days[i];
    if (d._storeFile) { try { fs.unlinkSync(d._storeFile); } catch (e) { /* 已删/清理失败不致命 */ } }
    d._storeFile = null; d._cols = null; d._rowBlob = null;
  }
  clearCache();
}
function sigOf(o) { return Object.keys(o).join("\u0001"); }
function factoryOf(fields) {
  const sig = fields.map(f => f.k + ":" + f.kind).join("|");
  if (!FACTORY.has(sig)) FACTORY.set(sig, makeFactory(fields));
  return FACTORY.get(sig);
}
function loadDisk(day) {
  const o = v8.deserialize(fs.readFileSync(day._storeFile));
  return { n: day._rowN, fields: o.fields, template: o.template, factory: factoryOf(o.fields), data: o.data };
}

function infer(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error("rowstore: 首日行数组为空，无法推断 schema");
  const keys = Object.keys(rows[0]);
  const fields = keys.map(k => {
    if (STR_KEYS[k]) return { k: k, kind: STR };
    if (BOOL_KEYS[k]) return { k: k, kind: BOOL };
    for (let i = 0; i < rows.length; i++) {
      const v = rows[i][k];
      if (v == null) continue;
      if (typeof v === "number") return { k: k, kind: NUM };
      if (typeof v === "string") return { k: k, kind: STR };
      if (typeof v === "boolean") return { k: k, kind: BOOL };
      throw new Error("rowstore: 字段 " + k + " 的值类型不可存储：" + typeof v);
    }
    return { k: k, kind: NUM };   /* 全 null/undefined 的期限列 */
  });
  const template = {};
  keys.forEach(k => { template[k] = null; });
  return { keys: keys, fields: fields, template: template, rowsig: sigOf(rows[0]), factory: factoryOf(fields) };
}

/* 为 77 字段生成"一次对象字面量"的行工厂。
 * 手写 Object.assign(template)+逐字段赋值要 154 次属性写/行，实测把 30 遍 factorIC 的解码
 * 拖到几十分钟；这里生成 `return { "code": …, "name": … }`，V8 直接建 fast-properties 对象。
 * 字段名来自内部行字面量且经 JSON.stringify 引号化，不拼进可执行位置；无用户输入。 */
function makeFactory(fields) {
  const decl = fields.map((f, i) => "const d" + i + "=D[" + JSON.stringify(f.k) + "];").join("");
  const vals = fields.map((f, i) => {
    const key = JSON.stringify(f.k);
    if (f.kind === NUM) return key + ":(d" + i + ".st[i]===0?d" + i + ".val[i]:(d" + i + ".st[i]===1?null:void 0))";
    if (f.kind === STR) return key + ":(d" + i + ".idx[i]>=0?d" + i + ".dict[d" + i + ".idx[i]]:(d" + i + ".idx[i]===-1?null:void 0))";
    return key + ":(d" + i + ".st[i]===0?false:(d" + i + ".st[i]===1?true:(d" + i + ".st[i]===2?null:void 0)))";
  }).join(",");
  return new Function("D", "i", decl + "return {" + vals + "};");
}

/** 把 `rows` 按字段编码进 `day`；`day.rows` 换成非枚举 getter。 */
function attach(day, rows) {
  if (!day || typeof day !== "object") throw new Error("rowstore.attach: day 必须是对象");
  if (!Array.isArray(rows)) throw new Error("rowstore.attach: rows 必须是数组");
  if (!rows.length) {                              /* 合成/短样本面板允许空日（旧行为：rows=[]） */
    day._cols = { n: 0, fields: [], template: {}, factory: null, data: {} };
    day._rowN = 0;
    delete day.rows;
    Object.defineProperty(day, "rows", {
      configurable: true, enumerable: false,
      get: function () { return rowsOf(day); }
    });
    return day;
  }
  if (!SCHEMA) SCHEMA = infer(rows);
  if (rows.length && sigOf(rows[0]) !== SCHEMA.rowsig) {
    throw new Error("rowstore.attach: 行字段与首日 schema 不一致（新增/改名/缺字段都要显式迁移，不许静默）");
  }
  const n = rows.length;
  const data = {};  SCHEMA.fields.forEach(f => {
    const k = f.k;
    if (f.kind === NUM) {
      const val = new Float64Array(n), st = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const v = rows[i][k];
        if (v == null) { st[i] = v === undefined ? 2 : 1; continue; }
        if (typeof v !== "number") throw new Error("rowstore: 字段 " + k + " 声明为 number，实际 " + typeof v);
        val[i] = v;
      }
      data[k] = { kind: NUM, val: val, st: st };
    } else if (f.kind === STR) {
      const idx = new Int32Array(n), dict = [], map = new Map();
      for (let i = 0; i < n; i++) {
        const v = rows[i][k];
        if (v == null) { idx[i] = v === undefined ? -2 : -1; continue; }
        if (typeof v !== "string") throw new Error("rowstore: 字段 " + k + " 声明为 string，实际 " + typeof v);
        let j = map.get(v);
        if (j === undefined) { j = dict.length; dict.push(v); map.set(v, j); }
        idx[i] = j;
      }
      data[k] = { kind: STR, idx: idx, dict: dict };
    } else {
      const st = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const v = rows[i][k];
        if (v === undefined) st[i] = 3;
        else if (v === null) st[i] = 2;
        else if (typeof v !== "boolean") throw new Error("rowstore: 字段 " + k + " 声明为 boolean，实际 " + typeof v);
        else st[i] = v ? 1 : 0;
      }
      data[k] = { kind: BOOL, st: st };
    }
  });
  if (DISK) {
    /* 路线 B：列存按日落盘，V8 只留文件路径；行/列解码只保留最近一天。 */
    const file = path.join(ensureDir(), "p" + (++SEQ) + ".bin");
    fs.writeFileSync(file, v8.serialize({ fields: SCHEMA.fields, template: SCHEMA.template, data: data }));
    day._storeFile = file;
  } else {
    day._cols = { n: n, fields: SCHEMA.fields, template: SCHEMA.template, factory: SCHEMA.factory, data: data };
  }
  day._rowN = n;
  delete day.rows;
  rows.length = 0;              /* ★ 防御：若调用方/优化器还握着原数组，也立刻断开对全部行对象的引用 */
  Object.defineProperty(day, "rows", {
    configurable: true,
    enumerable: false,
    get: function () { return rowsOf(day); }
  });
  return day;
}

/** 取某天的行数组；只缓存最近一天。 */
function rowsOf(day) {
  if (lastDay === day && lastRows) return lastRows;
  let c = day && day._cols;
  if (!c && day && day._storeFile) {
    c = (lastColDay === day && lastCols) ? lastCols : loadDisk(day);
    lastCols = c; lastColDay = day;
  }
  if (!c) throw new Error("rowstore.rowsOf: 该 day 没有 _cols/_storeFile（不是 panelDays 产出的行存储）");
  const out = new Array(c.n);
  if (c.factory) {
    for (let i = 0; i < c.n; i++) out[i] = c.factory(c.data, i);
  } else {
    for (let i = 0; i < c.n; i++) {
      const r = Object.assign({}, c.template);
      for (let f = 0; f < c.fields.length; f++) {
        const field = c.fields[f], d = c.data[field.k];
        if (field.kind === NUM) {
          const s = d.st[i];
          r[field.k] = s === 0 ? d.val[i] : (s === 1 ? null : undefined);
        } else if (field.kind === STR) {
          const j = d.idx[i];
          r[field.k] = j >= 0 ? d.dict[j] : (j === -1 ? null : undefined);
        } else {
          const s = d.st[i];
          r[field.k] = s === 0 ? false : (s === 1 ? true : (s === 2 ? null : undefined));
        }
      }
      out[i] = r;
    }
  }
  lastDay = day; lastRows = out;
  return out;
}

function colOf(day, key) {
  if (day && day._storeFile) {
    if (lastColDay !== day) { lastCols = loadDisk(day); lastColDay = day; }
    return lastCols.data[key] || null;
  }
  const c = day && day._cols;
  return c && c.data ? (c.data[key] || null) : null;
}
function numAt(col, i) {
  if (!col) return null;
  return col.st[i] === 0 ? col.val[i] : null;
}

module.exports = { reset, attach, rowsOf, colOf, numAt, clearCache, release, cleanup };
