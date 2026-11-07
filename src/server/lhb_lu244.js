"use strict";
/* =============================================================================
 * lhb_lu244.js — 「近一年涨停次数」的只读注入（P2.3，2026-11-08 从 lhb_api.js 拆出）
 *
 * 为什么单开：lhb_api.js 贴死长度棘轮（只许拆分、不许加长）。本模块只做一件事：
 * 从 `data/character_data.js`（股性数据，`const CHARACTER = {...}`）读出每只的 `lu244`
 * （近一年涨停次数），给 `/api/lhb` 的涨停池/炸板池行注入展示用。
 *
 * ⚠ 股性数据按需/手工生成（非收盘链）、可能滞后；读不到/缺字段返回空 map，调用方跳过。
 * ==========================================================================*/
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { DATA } = require("../../data_root.js");

let _map = null, _mtime = 0;

function map() {
  try {
    const p = path.join(DATA, "character_data.js");
    const st = fs.statSync(p);
    if (_map && _mtime === st.mtimeMs) return _map;
    const sb = { CHARACTER: null }; vm.createContext(sb);
    vm.runInContext(fs.readFileSync(p, "utf8") + "; this.CHARACTER = CHARACTER;", sb);
    const m = {};
    Object.keys(sb.CHARACTER || {}).forEach(c => { const v = sb.CHARACTER[c]; if (v && v.lu244 != null) m[c] = v.lu244; });
    _map = m; _mtime = st.mtimeMs;
    return m;
  } catch (e) { return _map || {}; }
}

module.exports = { map: map };
