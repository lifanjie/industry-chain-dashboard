/* =============================================================================
 * youzi_seats_live.js — 游资名单的**运行时覆盖档**读取器（★ 2026-12-03）
 *
 * 为什么需要它：`src/shared/youzi_seats.js` 是进程启动时 `require` 的模块，定时器改它不重启不生效；
 *   而让定时器改仓库文件会把工作区弄脏（环路"起点必须干净"直接失效）。所以定时同步只写
 *   `data/youzi/seats.json`（覆盖档），本模块在**每次打标时**按 mtime 缓存读它 ⇒ 新名单即时生效、不重启。
 *
 * 口径（三条硬规则）：
 *   ① **模块优先**：调用方只在 `tagOf(模块)` 未命中时才来问这里 ⇒ 覆盖档只**补新面孔**、不改旧标签；
 *   ② **版本门槛**：覆盖档 `version >= 模块 version` 才生效（覆盖档写的是上游提交日期）；
 *      否则回落模块 —— 防止旧覆盖档压住新部署的模块；
 *   ③ **坏档不装死**：缺失/坏 JSON/版本旧 ⇒ 返回 null（等于没有覆盖档），不抛、不补标签。
 *
 * 判据：node test/test_lhb_youzi.js（§9 覆盖档向量）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const LHB = require("./lhb_seats.js");
const YS = require("../shared/youzi_seats.js");

const REL = path.join("youzi", "seats.json");
const TTL = 60 * 1000;          /* 文件 mtime+size 变了立即重读；不变则 60s 内复用 */
let _cache = null, _at = 0, _sig = null;

const fileOf = dir => path.join(dir, REL);

/** 读覆盖档并建索引：返回 {version, source, map} 或 null（缺/坏/版本旧）。 */
function load(dir) {
  const p = fileOf(dir);
  let st = null;
  try { st = fs.statSync(p); } catch (e) { _cache = null; return null; }
  const sig = st.mtimeMs + ":" + st.size;
  if (_cache && _sig === sig && (Date.now() - _at) < TTL) return _cache;
  let j = null;
  try { j = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { _cache = null; _sig = sig; _at = Date.now(); return null; }
  const ver = String((j && j.version) || "");
  if (!ver || ver < String(YS.version || "")) { _cache = null; _sig = sig; _at = Date.now(); return null; }  /* ② 版本门槛 */
  const map = {}, seats = (j && j.seats) || {};
  Object.keys(seats).forEach(k => {
    const v = seats[k] || {};
    const cats = Array.isArray(v.cats) ? v.cats.slice() : [];
    if (!cats.length || cats.some(c => c !== "youzi" && c !== "quant")) return;   /* 坏条目跳过，不补 */
    map[LHB._pure.normName(k)] = { cats: cats, alias: v.alias || null, conf: v.conf || "B", tag: v.tag || null, version: ver };
  });
  _cache = { version: ver, source: (j && j.source) || "", map: map };
  _sig = sig; _at = Date.now();
  return _cache;
}

/** 覆盖档打标：命中才返回（形状与 `youzi_seats.tagOf` 一致，多一个 `from:"live"` 便于排障）。 */
function tagOf(name, dir) {
  const c = load(dir || require("../../data_root.js").DATA);
  if (!c) return null;
  const hit = c.map[LHB._pure.normName(name)];
  return hit ? { cats: hit.cats.slice(), alias: hit.alias, conf: hit.conf, tag: hit.tag, version: hit.version, from: "live" } : null;
}

/** 测试用：清缓存。 */
function _reset() { _cache = null; _at = 0; _sig = null; }

module.exports = { load, tagOf, fileOf, REL: REL, TTL, _reset };
