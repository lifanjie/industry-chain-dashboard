#!/usr/bin/env node
/* tools/dev/_src_fix_manifests.js — P5 收尾：打包清单 / 包内说明 / 运维脚本里的磁盘路径改 `src/`
 * 用法：node tools/dev/_src_fix_manifests.js [--apply] */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;
const MOVED = new Set(fs.readdirSync(path.join(ROOT, "src")).filter(f => /\.js$/.test(f)));

const log = [];
function edit(rel, fn) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) { log.push("  ✗ 缺文件 " + rel); return; }
  const before = fs.readFileSync(p, "utf8");
  const out = fn(before);
  if (out === before) { log.push("  · " + rel + "：无变化"); return; }
  const n = before.split("\n").filter((l, i) => l !== out.split("\n")[i]).length;
  log.push("  · " + rel + "：" + n + " 行");
  if (APPLY) fs.writeFileSync(p, out, "utf8");
}

/* ① 打包器：所有清单里的模块名 → src/ 前缀（BACKEND/DATA/… 都可能是运行模块） */
edit("tools/pack_deploy.js", text => {
  let out = text;
  MOVED.forEach(name => {
    out = out.split('"' + name + '"').join('"src/' + name + '"');
  });
  out = out.replace('require("../src/shared/fresh_require.js")', 'require("../src/shared/fresh_require.js")');
  out = out.replace(/node --expose-gc --max-old-space-size=4096 close_chain\.js/g,
    "node --expose-gc --max-old-space-size=4096 src/server/close_chain.js");
  return out;
});

/* ①b 打包器：require 闭包必须**相对被扫描文件所在目录**解析（src/x.js 里的 "./y.js" 是 src/y.js） */
edit("tools/pack_deploy.js", text => {
  const from = `  const scan = f => {
    let t; try { t = fs.readFileSync(path.join(DIR, f), "utf8"); } catch (e) { return; }
    [...t.matchAll(/require\\("\\.\\/([A-Za-z0-9_./-]+)"\\)/g)].forEach(m => {
      if (!need.has(m[1])) { need.add(m[1]); scan(m[1]); }
    });
  };`;
  const to = `  const scan = f => {
    let t; try { t = fs.readFileSync(path.join(DIR, f), "utf8"); } catch (e) { return; }
    [...t.matchAll(/require\\("\\.\\/([A-Za-z0-9_./-]+)"\\)/g)].forEach(m => {
      /* ★ 工程化 P5：模块进了 src/ —— 相对 require 要**相对本文件**解析，不能再当成根目录文件名 */
      const dep = path.posix.join(path.posix.dirname(f), m[1]);
      if (!need.has(dep)) { need.add(dep); scan(dep); }
    });
  };`;
  return text.indexOf(from) >= 0 ? text.replace(from, to) : text;
});

/* ② 运维脚本：拷贝清单指向新位置（server.js 仍留根；数据在 data/、共享模块在 src/） */
edit("deploy/setup.sh", text => text
  .replace("for f in server.js storage_dashboard.html fin_data.js h1_data.js quality.js; do",
    "for f in server.js public/storage_dashboard.html data/fin_data.js data/h1_data.js src/core/quality.js; do"));

/* ③ 部署包自检脚本（ASCII only） */
edit("scripts/_verify_zip.ps1", text => {
  let out = text;
  MOVED.forEach(name => { out = out.split('"' + name + '"').join('"src/' + name + '"'); });
  out = out.split('"src/data_root.js"').join('"data_root.js"');
  out = out.split('"src/static_paths.js"').join('"static_paths.js"');
  out = out.split('"src/server.js"').join('"server.js"');
  return out;
});

console.log("=== P5 清单/运维脚本路径同步" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log(log.join("\n"));
if (!APPLY) console.log("加 --apply 才会写回。");
