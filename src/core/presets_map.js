/* =============================================================================
 * presets_map.js — 从 `data/presets.js` 读 `PRESETS` 的**唯一实现**（叶子模块）
 *
 * 为什么单独一份：
 *   ① `data/presets.js` 是**脚本**（顶层 const + 末尾 IIFE 把 semi 的「设备/材料/晶圆制造」
 *      并入 ai/storage，并给每只票补 board）—— `require` 拿不到 PRESETS，必须 vm 求值；
 *      末尾 IIFE 必须一起跑，否则链成员会比看板少几十只（"读出来的链"≠"看板上的链"）。
 *   ② `/api/us` 要按 A 股链聚合、并把 A 股**名称**发给前端。名称/链成员只能来自这一份真相源，
 *      不许在各处再抄一份 code→name。
 *   ③ 叶子模块（只 require fs/path/vm）⇒ 不会与 core 其它模块成环，server 层可安全引用。
 *
 * 判据：`node test/test_us_pool.js`（名称解析 / 链成员 / 缓存指纹 / 坏文件不抛）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let cache = { key: "", data: null };

/**
 * @param {string} dir 数据根（DATA）
 * @returns {{presets:object|null, order:string[], codeMap:object, error?:string}}
 *   codeMap[code] = { code, name, chains:[链键…], segs:{链键:环节名} }
 */
function readPresets(dir) {
  try {
    const d = path.resolve(dir || ".");
    const file = path.join(d, "presets.js");
    const st = fs.statSync(file);
    const key = file + "|" + st.size + "|" + st.mtimeMs;
    if (cache.data && cache.key === key) return cache.data;
    const sb = {};
    vm.createContext(sb);
    vm.runInContext(fs.readFileSync(file, "utf8") + "\n; this.__P = PRESETS;", sb);
    const P = sb.__P || null;
    if (!P || typeof P !== "object") {
      return { presets: null, order: [], codeMap: {}, error: "presets.js 里没有 PRESETS" };
    }
    const order = Object.keys(P);
    const codeMap = {};
    order.forEach(k => {
      (P[k].stocks || []).forEach(s => {
        if (!s || !s.code) return;
        const cur = codeMap[s.code] || (codeMap[s.code] = { code: s.code, name: s.name || s.code, chains: [], segs: {} });
        if (cur.chains.indexOf(k) < 0) cur.chains.push(k);
        cur.segs[k] = s.seg || "";
        /* 同名冲突实测为 0（test_us_pool 会盯）；万一出现，保留第一个非代码名，不静默改写 */
        if ((!cur.name || cur.name === cur.code) && s.name) cur.name = s.name;
      });
    });
    const data = { presets: P, order: order, codeMap: codeMap };
    cache = { key: key, data: data };
    return data;
  } catch (e) {
    return { presets: null, order: [], codeMap: {}, error: e.message };
  }
}

module.exports = { readPresets };
