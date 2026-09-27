#!/usr/bin/env node
/* tools/dev/_src_split_asserts2.js — P7：把"按裸名/扁平 src 路径查清单与文件"的断言改成按子目录解析
 * 用法：node tools/dev/_src_split_asserts2.js [--apply] */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* 每个模块现在在哪个子目录（供断言里"任一子目录"的解析） */
const DIRS = ["core", "server", "fetch", "shared"];
const log = [];
function edit(rel, fn) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return;
  const before = fs.readFileSync(p, "utf8");
  const out = fn(before);
  if (out === before) { log.push("  · " + rel + "：无变化"); return; }
  log.push("  · " + rel + "：" + before.split("\n").filter((l, i) => l !== out.split("\n")[i]).length + " 行");
  if (APPLY) fs.writeFileSync(p, out, "utf8");
}

edit("test/test_cyq.js", t => t
  /* 后端清单：允许任意 src 子目录 */
  .replace(`pack.indexOf('"' + f + '"') >= 0 || pack.indexOf('"data/' + f + '"') >= 0 || pack.indexOf('"src/' + f + '"') >= 0`,
    `pack.indexOf('"' + f + '"') >= 0 || pack.indexOf('"data/' + f + '"') >= 0 || ${JSON.stringify(DIRS)}.some(d => pack.indexOf('"src/' + d + '/' + f + '"') >= 0)`)
  .replace('chk("后端文件存在 " + f, fs.existsSync(path.join(DIR, "src", f)));',
    'chk("后端文件存在 " + f, ' + JSON.stringify(DIRS) + '.some(d => fs.existsSync(path.join(DIR, "src", d, f))));'));

edit("test/test_ai.js", t => t
  .replace('"src/ai_api.js"', '"src/server/ai_api.js"')
  .replace('"src/ai_export.js"', '"src/server/ai_export.js"'));

edit("test/test_futures.js", t => t
  .replace(`|| pack.indexOf('"src/' + f + '"') >= 0`,
    `|| ${JSON.stringify(DIRS)}.some(d => pack.indexOf('"src/' + d + '/' + f + '"') >= 0)`));

edit("test/test_picks.js", t => t
  .replace(`pack.indexOf('"src/cross_archive.js"') >= 0`, `pack.indexOf('"src/fetch/cross_archive.js"') >= 0`)
  .replace(`pack.indexOf('"src/news_archive.js"') >= 0`, `pack.indexOf('"src/fetch/news_archive.js"') >= 0`)
  .replace(`pack.indexOf('"src/news_scan.js"') >= 0`, `pack.indexOf('"src/fetch/news_scan.js"') >= 0`)
  .replace('/"src\\/picks_core\\.js"/', '/"src\\/core\\/picks_core\\.js"/')
  .replace('/"src\\/close_chain\\.js"/', '/"src\\/server\\/close_chain\\.js"/'));

console.log("=== P7 断言补丁" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log(log.join("\n"));
if (!APPLY) console.log("加 --apply 才会写回。");
