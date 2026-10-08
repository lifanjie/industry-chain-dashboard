/* 一次性校验：US_MAP 的 `p` 必须是**真实存在的产业链预设键**（点美股→A股映射时用 setPreset(p)）：
 * 写错不会报错，只会让"→ 查看"跳到一条不存在的链。用法：node archive/dev-scripts/_check_us_preset.js
 */
"use strict";
const fs = require("fs");
const vm = require("vm");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync("data/us_data.js", "utf8") + "\n; this.__U=US_MAP;", sb);
vm.runInContext(fs.readFileSync("data/presets.js", "utf8") + "\n; this.__P=Object.keys(PRESETS);", sb);
const M = sb.__U, keys = new Set(sb.__P);
const bad = Object.keys(M).filter(k => !keys.has(M[k].p));
console.log("US_MAP 条数", Object.keys(M).length, "· 预设键", keys.size);
console.log("p 不是真实预设键的:", bad.length ? bad.map(k => k + "→" + M[k].p).join(", ") : "无 ✓");
const used = [...new Set(Object.keys(M).map(k => M[k].p))].sort();
console.log("用到的 p:", used.join(","));
console.log("每条 items 都是 [代码, 理由, 强度] 三元组:",
  Object.keys(M).every(k => (M[k].items || []).every(it => Array.isArray(it) && it.length === 3 && /^\d{6}$/.test(it[0]) && (it[2] === 1 || it[2] === 2))) ? "是 ✓" : "**有坏形状**");
