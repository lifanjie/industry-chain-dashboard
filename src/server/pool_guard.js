#!/usr/bin/env node
/* =============================================================================
 * pool_guard.js — 「池子变了 ⇒ 按池生成、却**不在本链**的那两个产物要跟上」的守卫型步骤（2026-11-06）
 *
 * 为什么需要它：`test_dashboard` §2 对「character / daily_bars / events / **fin** / 快照」都有同一条判据
 *   —— **池内每只都要有数据（缺 ≤2）**。其中三个由收盘链自己产出（character=快照版 / bars / events），
 *   快照是定时器 5 分钟一次；剩下两个**此前完全靠人记得跑**：
 *     · `fin_data.js` / `h1_data.js` —— `fetch_fin.js`（抓全市场再筛池；实测 18s，历史停在 2026-10-15）；
 *     · `character_data.js` 的 **K 线股性**（s30/s60/s120/w）—— `character_fetch.js`（实测 1604 只 33s）；
 *       链里的 `character` 步只补 `hs/hd`（历史快照版），**不会给新代码加行**。
 *   ⇒ 本轮起池子**每天**都可能被 `chainfill` 改动 ⇒ 这两个必须能自己跟上，否则补链的第二天判据就红。
 *
 * 判据（**只在真的缺**的时候才跑，平时一次上游请求都不打）：
 *   · 池内唯一代码 − `fin_data` 的键 ⇒ 缺 0 只 = 跳过；缺 ≥1 只 = 跑 `fetch_fin.js --apply`
 *   · 池内唯一代码 − `character_data` 的键 ⇒ 缺 0 只 = 跳过；缺 ≥1 只 = 跑 `character_fetch.js --conc 8`
 *   ⚠ 判不了（对应产物不在 / 解析不到）⇒ **什么都不做**（不拿"文件不在"当成"缺全池"）。
 *
 * 为什么 spawn 子进程而不是 require：两个都是**脚本**（顶层 IIFE + 自己的 CLI 闸门），没有 `refresh()`。
 *   为它们长 export 要改主流程；spawn 用的就是"人手敲的同一条命令"，口径不会分叉。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), { spawn } = require("child_process");
const ROOT = path.join(__dirname, "../..");
const PLAN = require("./chain_fill_plan.js");   /* ★ 2026-11-11：待日线名单的唯一校验/读取实现 */

function poolCodes(dir) {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(dir, "presets.js"), "utf8") + "\n; this.__P = PRESETS;", sb);
  const s = {};
  Object.keys(sb.__P || {}).forEach(k => (sb.__P[k].stocks || []).forEach(x => { s[x.code] = 1; }));
  return Object.keys(s);
}
/** 读一个「`const X = {code: …}`」式产物的键集合；读不到/形状不对 ⇒ null（判不了，不许当成"缺全池"） */
function objKeys(dir, file, expr) {
  let text;
  try { text = fs.readFileSync(path.join(dir, file), "utf8"); } catch (e) { return null; }
  const sb = {}; vm.createContext(sb);
  try { vm.runInContext(text + "\n; this.__K = (" + expr + ");", sb); } catch (e) { return null; }
  if (!sb.__K || typeof sb.__K !== "object") return null;
  return Object.keys(sb.__K);
}
const finKeys = dir => objKeys(dir, "fin_data.js", "typeof FIN !== 'undefined' ? FIN : null");
const charKeys = dir => objKeys(dir, "character_data.js", "typeof CHARACTER !== 'undefined' ? CHARACTER : null");

/** 跑一条生成器命令（与人在命令行敲的**同一条**），返回 {code, out, err} */
function runScript(rel, args, dir) {
  return new Promise(res => {
    const env = Object.assign({}, process.env, { DSH_DATA_DIR: dir });
    let out = "", err = "";
    const p = spawn(process.execPath, [path.join(ROOT, rel)].concat(args || []),
      { cwd: ROOT, env: env, stdio: ["ignore", "pipe", "pipe"] });
    p.stdout.on("data", c => out += c);
    p.stderr.on("data", c => err += c);
    p.on("error", e => res({ code: -1, out: out, err: e.message }));
    p.on("close", code => res({ code: code, out: out, err: err }));
  });
}
const tailOf = r => String(r.err || r.out).split("\n").filter(Boolean).slice(-2).join(" / ").slice(0, 160);

async function refresh(dir, o) {
  const d = path.resolve(dir || require("../../data_root.js").DATA);
  const now = new Date();
  const today = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
  let pool;
  try { pool = poolCodes(d); } catch (e) { return { saved: false, reason: "presets.js 读不到 ⇒ 判不了（不做任何事）" }; }

  /* ① 财务快照 */
  const pend = PLAN.loadPending(d);
  const pendMap = (pend && pend.pending) ? pend.pending : {};
  const fin = finKeys(d);
  if (!fin) return { saved: false, reason: "fin_data.js 不在/解析不到 ⇒ 判不了（不做任何事）" };
  const finHave = new Set(fin);
  const finMiss = pool.filter(c => !finHave.has(c) && !pendMap[c]);

  /* ② K 线股性 */
  const ch = charKeys(d);
  const chHave = ch ? new Set(ch) : null;
  const chMiss = chHave ? pool.filter(c => !chHave.has(c) && !pendMap[c]) : null;

  /* 每天每件最多跑一次：**常驻缺口**（如已退市的 000627）不会因为每 5 分钟重跑而消失，
   *   不加这道闸门就会把整条链变成"每 5 分钟抓一次全市场财报/全池 K 线"。 */
  const stFile = path.join(d, "pool_fill_state.json");
  let st = {};
  try { st = JSON.parse(fs.readFileSync(stFile, "utf8")) || {}; } catch (e) { st = {}; }
  if (st.day !== today) st = { day: today, fin: false, ch: false };
  const save = () => { try { fs.writeFileSync(stFile, JSON.stringify(st), "utf8"); } catch (e) { /* 状态写不成只是明天多跑一次 */ } };
  /* 只判「> 2」：判据本身允许缺 ≤2（多为退市/停牌），否则常驻缺口会让它天天跑 */
  const TOL = 2;

  const did = [], notes = [];
  if (finMiss.length > TOL && !st.fin) {
    const r = await runScript("src/fetch/fetch_fin.js", ["--apply"], d);
    if (r.code !== 0) return { error: "fetch_fin --apply 退出码 " + r.code + "：" + tailOf(r) };
    st.fin = true; save();
    const fin2 = finKeys(d);
    const miss2 = fin2 ? pool.filter(c => !fin2.includes(c)) : finMiss;
    did.push("fin");
    notes.push("fin_data 缺 " + finMiss.length + " 只 ⇒ 已补跑" + (miss2.length ? "，仍缺 " + miss2.length + " 只（" + miss2.slice(0, 6).join(",") + "…，多为退市/停牌/无财报）" : ""));
  }
  if (chMiss && chMiss.length > TOL && !st.ch) {
    const r = await runScript("src/fetch/character_fetch.js", ["--conc", "8"], d);
    if (r.code !== 0) return { error: "character_fetch 退出码 " + r.code + "：" + tailOf(r) };
    st.ch = true; save();
    const ch2 = charKeys(d);
    const miss2 = ch2 ? pool.filter(c => !ch2.includes(c)) : chMiss;
    did.push("character");
    notes.push("character_data 缺 " + chMiss.length + " 只 ⇒ 已补抓" + (miss2.length ? "，仍缺 " + miss2.length + " 只（" + miss2.slice(0, 6).join(",") + "…）" : ""));
  }
  if (!did.length) {
    return { saved: false, reason: "池 " + pool.length + " 只 · fin 缺 " + finMiss.length + " · 股性K线缺 " + (chMiss ? chMiss.length : "判不了") +
      "（阈值 >" + TOL + "；今日已试 fin=" + (st.fin ? "是" : "否") + " / 股性=" + (st.ch ? "是" : "否") + "）" };
  }
  return { saved: true, reason: notes.join(" · ") };
}

if (require.main === module) {
  const CF = require("../shared/cli_flags.js");
  const g = CF.apply(process.argv.slice(2), [], "用法：node src/server/pool_guard.js（守卫型：只在 fin_data / character_data 缺池内代码时才跑生成器）");
  if (g.exit !== null) process.exit(g.exit);
  refresh(require("../../data_root.js").DATA)
    .then(r => { console.log(JSON.stringify(r, null, 1)); process.exit(r.error ? 1 : 0); })
    .catch(e => { console.error("失败：" + e.message); process.exit(1); });
}

module.exports = { refresh: refresh, _pure: { poolCodes: poolCodes, finKeys: finKeys, charKeys: charKeys } };
