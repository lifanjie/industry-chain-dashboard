#!/usr/bin/env node
/* =============================================================================
 * tools/dev/_data_dir_flip.js — 把"数据专用模块"的 DIR 默认值指向 data/（P4）
 *
 * 为什么还要这一步：`_data_move_refs.js` 只能改**字面量**（`path.join(DIR, "cyq_data.js")`）。
 * 但数据写入方大量用**变量名**：`path.join(DIR, OUT)`、`path.join(DIR, LONG_NAME)`、
 * `const d = path.resolve(dir || DIR)`。这类改不了（名字是运行时才知道的），
 * 于是"文件搬了、写盘路径没搬"→ 收盘链会把数据写回根目录，而读取方去 data/ 找 ⇒ **静默错位**。
 *
 * 做法：把这些模块的 `const DIR = __dirname;` 换成 `const DIR = DATA;`（DATA 由 data_root.js 给）。
 * 前提（白名单的由来）：这些模块的 DIR **只用来指数据/台账**；用 DIR 指代码的模块（server.js 用 ROOT、
 * pack_deploy 用项目根、leftside_watch 用它 require 代码）**不在名单里**。
 *
 * 用法：
 *   node tools/dev/_data_dir_flip.js          # 试运行
 *   node tools/dev/_data_dir_flip.js --apply  # 执行
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* 数据/台账专用模块（DIR 只指数据）。判据：拿 DIR 拼的全是数据/台账名，
 * 代码一律走 `require("./x.js")` 这种静态相对路径（不受 DIR 影响）。 */
const TARGETS = [
  "ai_api.js", "ai_export.js", "alerts_server.js", "auth_core.js", "backtest_core.js",
  "bars_fetch.js", "character.js", "character_fetch.js", "close_chain.js", "cross_archive.js",
  "cross_core.js", "cyq_fetch.js", "events_fetch.js", "fetch_fin.js", "fetch_sectors.js",
  "futures_fetch.js", "history_backfill.js", "history_compare.js", "history_export.js",
  "index_fetch.js", "news_archive.js", "news_scan.js", "night_core.js", "picks_core.js",
  "push_core.js", "sentiment_archive.js", "snapshot.js", "snapshot_core.js", "us_fetch.js"
];

const FROM = "const DIR = __dirname;";
const FROM2 = "let DIR = __dirname;";
const TO = "const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */";
const TO2 = "let DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」（init(dir) 可覆盖） */";
const DIRECTIVE = 'const DATA = require("./data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */';

/* 在 "use strict" 之后注入 DATA（缺了就先补，再翻转 DIR） */
function ensureData(text) {
  if (text.indexOf("data_root.js") >= 0) return text;
  const lines = text.split("\n");
  let at = /^#!/.test(lines[0]) ? 1 : 0;
  for (let i = at; i < Math.min(lines.length, at + 6); i++) {
    if (/^\s*["']use strict["'];?\s*$/.test(lines[i])) { at = i + 1; break; }
  }
  lines.splice(at, 0, DIRECTIVE);
  return lines.join("\n");
}

let changed = 0, skipped = [], manual = [];
const log = [];
TARGETS.forEach(rel => {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) { skipped.push(rel + "（不存在）"); return; }
  let text = fs.readFileSync(p, "utf8");
  const hasDir = text.indexOf(FROM) >= 0 || text.indexOf(FROM2) >= 0;
  const hasFallback = /\|\|\s*__dirname/.test(text);           // 形如 `dir || __dirname`
  if (!hasDir) {
    if (hasFallback) {
      /* 没有 DIR 变量，但有 `dir || __dirname` 兜底 —— 兜底值就是"数据根" */
      const before = text;
      text = ensureData(text).replace(/\|\|\s*__dirname/g, "|| DATA");
      if (text !== before) { log.push("  · " + rel + "（`dir || __dirname` → `dir || DATA`）"); changed++; if (APPLY) fs.writeFileSync(p, text, "utf8"); }
      return;
    }
    if (/const DIR = DATA|let DIR = DATA/.test(text)) { skipped.push(rel + "（已应用）"); return; }
    manual.push(rel);
    return;
  }
  const before = text;
  text = ensureData(text);
  text = text.split(FROM).join(TO).split(FROM2).join(TO2);
  if (text !== before) { log.push("  · " + rel); changed++; if (APPLY) fs.writeFileSync(p, text, "utf8"); }
});

console.log("=== DIR → DATA 翻转" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log("白名单 " + TARGETS.length + " 个，改写 " + changed + " 个");
console.log(log.join("\n"));
if (skipped.length) { console.log("\n跳过："); skipped.forEach(s => console.log("   " + s)); }
if (manual.length) {
  console.log("\n⚠ 需要人工看一眼（没有 DIR 变量、也没有 `dir || __dirname` 兜底）：");
  manual.forEach(s => console.log("   " + s));
}

/* ---------- 修复阶段：DIR→DATA 之后，**没搬走的**名字不能跟着走 ----------
 * 实测踩到：`backtest_core.js` 把 DIR 改成 DATA 后，`path.join(DIR, "src", "core", "quality.js")` 也变成了
 * data/quality.js —— 而 quality.js 是"被静态 require 的共享逻辑模块"，P4 没搬它 ⇒ 直接崩。
 * 判据（可自证）：`path.join(DATA, "X")` 里 X 在项目根存在、在 data/ 下不存在 ⇒ 它不是数据，改回 ROOT。 */
const REPAIR = [];
TARGETS.forEach(rel => {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return;
  const text = fs.readFileSync(p, "utf8");
  let out = text, n = 0;
  /* ⚠ 关键：`DIR` 现在等于 `DATA`，所以 `path.join(DIR, "src", "core", "quality.js")` 同样会指错。
   *   两种写法一起看，判据不变：名字在项目根存在、在 data/ 下不存在 ⇒ 它不是数据，改回 ROOT。 */
  out = out.replace(/path\.join\((?:DATA|DIR)\s*,\s*"([^"]+)"/g, (m, name) => {
    const inRoot = fs.existsSync(path.join(ROOT, name));
    const inData = fs.existsSync(path.join(ROOT, "data", name));
    if (inRoot && !inData) { n++; return 'path.join(ROOT, "' + name + '"'; }
    return m;
  });
  if (!n) return;
  /* 改回 ROOT 就需要 ROOT 这个常量（原本只有 DATA）。只在确实用得上且尚不存在时才注入。 */
  if (!/const\s+ROOT\s*=/.test(out) && !/let\s+ROOT\s*=/.test(out)) {
    const lines = out.split("\n");
    const di = lines.findIndex(l => /require\("\.\/data_root\.js"\)/.test(l));
    const at = di >= 0 ? di + 1 : 1;
    lines.splice(at, 0, 'const ROOT = require("./data_root.js").ROOT;   /* 工程化 P4：没搬走的代码/配置仍在项目根 */');
    out = lines.join("\n");
  }
  REPAIR.push("  · " + rel + "：" + n + " 处改回 ROOT");
  if (APPLY) fs.writeFileSync(p, out, "utf8");
});
if (REPAIR.length) {
  console.log("\n=== 修复：没搬走的名字改回 ROOT" + (APPLY ? "（已执行）" : "（试运行）") + " ===");
  console.log(REPAIR.join("\n"));
}
if (!APPLY) console.log("\n加 --apply 才会写回。");
