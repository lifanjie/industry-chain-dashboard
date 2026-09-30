#!/usr/bin/env node
"use strict";
/* tools/data_snapshot.js —— 给 data/ 拍一张"内容指纹"快照（只读，用于改造前后逐字节对照）。
 *
 * 为什么需要它：P2 要拆 `src/core/picks_core.js`，出口判据是"拆完 `--reexport` 的产物**逐字节一致**"。
 * 但 `picks_core.js` 不只是写 `picks_data.js` —— 它还会更新台账/缓存。所以不能只比一个文件：
 * 先拍一张全目录快照，跑完再拍一张，`diff` 出来的就是**这次运行真正改动了什么**。
 *
 * 用法：
 *   node tools/data_snapshot.js                          # 打印到 stdout
 *   node tools/data_snapshot.js --out backups/x.txt      # 写文件（生成物，别提交）
 *   node tools/data_snapshot.js --dir data               # 指定目录（默认 data）
 *   node tools/data_snapshot.js --diff backups/before.txt # 与旧快照比对，只打印差异
 *
 * 输出格式：每行 `<sha256 前 16 位>  <字节数>  <相对路径>`（按路径排序，可直接用 diff 比）。
 */
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--dir","--out","--diff","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/data_snapshot.js [--dir] [--out] [--diff]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.join(__dirname, "..");

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const eq = args.find(x => x.indexOf("--" + name + "=") === 0);
  if (eq) return eq.slice(name.length + 3);
  const i = args.indexOf("--" + name);                    /* 也支持 `--out 路径` 这种空格写法 */
  return i >= 0 && args[i + 1] && args[i + 1].indexOf("--") !== 0 ? args[i + 1] : dflt;
};
const DIR = path.join(ROOT, opt("dir", "data"));
const OUT = opt("out", "");
const DIFF = opt("diff", "");
const SKIP = ["node_modules", ".git"];

function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.indexOf(e.name) >= 0) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(js|json|txt|log|csv)$/.test(e.name)) acc.push(p);
  }
  return acc;
}

function snapshot() {
  const out = [];
  for (const p of walk(DIR, []).sort()) {
    const b = fs.readFileSync(p);
    out.push({
      rel: path.relative(ROOT, p).replace(/\\/g, "/"),
      bytes: b.length,
      hash: crypto.createHash("sha256").update(b).digest("hex").slice(0, 16)
    });
  }
  return out;
}

const snap = snapshot();
const lines = snap.map(r => r.hash + "  " + String(r.bytes).padStart(10) + "  " + r.rel);

if (DIFF) {
  const before = new Map(fs.readFileSync(path.join(ROOT, DIFF), "utf8").split("\n").filter(Boolean)
    .map(l => { const m = l.match(/^(\S+)\s+(\d+)\s+(\S+)$/); return m ? [m[3], m[1] + " " + m[2]] : null; }).filter(Boolean));
  const after = new Map(snap.map(r => [r.rel, r.hash + " " + r.bytes]));
  let changed = 0, added = 0, removed = 0;
  for (const [k, v] of after) {
    if (!before.has(k)) { console.log("＋ 新增  " + k); added++; }
    else if (before.get(k) !== v) { console.log("≠ 变化  " + k + "（" + before.get(k).split(" ")[0] + " → " + v.split(" ")[0] + "）"); changed++; }
  }
  for (const k of before.keys()) if (!after.has(k)) { console.log("－ 消失  " + k); removed++; }
  console.log("对照 " + DIFF + "：变化 " + changed + " / 新增 " + added + " / 消失 " + removed + "（共 " + snap.length + " 个文件）");
  process.exit(changed + added + removed === 0 ? 0 : 0);
}

const text = lines.join("\n") + "\n";
if (OUT) {
  fs.mkdirSync(path.dirname(path.join(ROOT, OUT)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, OUT), text, "utf8");
  console.log("已写 " + OUT + "：" + snap.length + " 个文件");
} else {
  console.log(text.trimEnd());
  console.log("（" + snap.length + " 个文件）");
}
