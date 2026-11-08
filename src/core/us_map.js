/* =============================================================================
 * us_map.js — 从 `data/us_data.js` 读 `US_MAP` / `US_DEFAULT` 的**唯一实现**（★ 2026-10-11）
 *
 * 为什么必须单独一份、且必须是**叶子模块**（不 require 任何 core 模块）：
 *   ① `data/us_data.js` 里的 `US_MAP` 是**顶层 const、不走 module.exports**
 *      ⇒ `require("us_data.js").US_MAP` 恒为 `undefined`（`freshRequire` 同理）。
 *      必须用 vm 在沙箱里取顶层 const —— 这个手法**只许写在这里一处**。
 *      2026-10-11 实测踩过：`picks_load` 里自己 `freshRequire("us_data.js")` 取 US_MAP
 *      ⇒ 映射恒空 ⇒ `ctx.usONR` 恒 null ⇒ **因子静默缺席**而测试全绿。
 *   ② 消费方 `cross_core.js` 有一条**惰性** `require("./picks_core.js")`（CLI 用）
 *      ⇒ 任何「被 picks_load 引用、又 require cross_core」的模块都会成环
 *      （实测环：cross_core → picks_core → picks_factors → us_overnight → cross_core）。
 *      所以两家都改成 require 这个叶子模块 ⇒ 单向、无环。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

/** @returns {{usMap:object|null, usDef:array|null, groups?:array, sub?:object, alerts?:array, selfAnchor?:object, error?:string}} */
function readUsMap(dir) {
  try {
    const d = path.resolve(dir);
    const sb = {};
    vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(d, "us_data.js"), "utf8") +
      "; this.__U = { map: (typeof US_MAP!=='undefined'?US_MAP:null), def: (typeof US_DEFAULT!=='undefined'?US_DEFAULT:null)," +
      " groups: (typeof US_GROUPS!=='undefined'?US_GROUPS:null), sub: (typeof US_SUB!=='undefined'?US_SUB:null)," +
      " alerts: (typeof US_ALERT_DEFAULT!=='undefined'?US_ALERT_DEFAULT:null)," +
      " selfAnchor: (typeof US_SELF_ANCHOR!=='undefined'?US_SELF_ANCHOR:null)," +
      " chainGaps: (typeof US_CHAIN_GAPS!=='undefined'?US_CHAIN_GAPS:null) };", sb);
    const u = sb.__U || {};
    return { usMap: u.map || null, usDef: u.def || null, groups: u.groups || null,
      sub: u.sub || null, alerts: u.alerts || null, selfAnchor: u.selfAnchor || null,
      chainGaps: u.chainGaps || null };
  } catch (e) { return { usMap: null, usDef: null, groups: null, sub: null, alerts: null, selfAnchor: null, chainGaps: null, error: e.message }; }
}

module.exports = { readUsMap };
