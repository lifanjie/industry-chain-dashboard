#!/usr/bin/env node
/* tools/dev/_data_archives_refs.js — 四个逐日存档目录（history/cross/news/sentiment）进 data/ 后的引用同步
 *
 * 只改"按**项目根**找这四个目录"的写法（`path.join(ROOT, "history")`，以及测试里的 `path.join(DIR, …)`）。
 * 数据专用模块里的 `DIR` 已经等于 `DATA`，那些**不动**（改了反而多此一举）。
 *
 * 用法：node tools/dev/_data_archives_refs.js [--apply]
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

const DIRS = ["history", "cross", "news", "sentiment"];
const FILES = ["character.js", "history_compare.js", "history_backfill.js", "server.js",
  "test/test_picks.js", "test/test_dashboard.js", "test/test_cyq.js", "tools/pack_deploy.js",
  "scripts/history_tidy.js", "scripts/screen_upside.js"];

let n = 0;
FILES.forEach(rel => {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return;
  const before = fs.readFileSync(p, "utf8");
  let out = before;
  /* ① 变量是 ROOT（= 项目根）：四个目录都在 data/ 下了 ⇒ 改成 DATA */
  DIRS.forEach(d => {
    out = out.split('path.join(ROOT, "' + d + '"').join('path.join(DATA, "' + d + '"');
  });
  /* ② 测试里的 DIR 也是项目根（模块里的 DIR 已等于 DATA，但那种写法在这几个文件里不存在） */
  if (/^test\//.test(rel)) {
    DIRS.forEach(d => {
      out = out.split('path.join(DIR, "' + d + '"').join('path.join(DATA, "' + d + '"');
    });
  }
  if (out !== before) {
    const hits = before.split("\n").filter((l, i) => l !== out.split("\n")[i]).length;
    n += hits;
    console.log("  · " + rel + "：" + hits + " 行");
    if (APPLY) fs.writeFileSync(p, out, "utf8");
  }
});
console.log("=== 存档目录引用：" + n + " 行" + (APPLY ? "（已写回）" : "（试运行）"));
