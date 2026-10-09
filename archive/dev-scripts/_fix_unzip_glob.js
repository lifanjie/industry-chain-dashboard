/* 一次性：把清单的解压命令改成「两条命令」形式（一条排除 data/、一条只解 3 个入版本文件）
 * 依据（2026-10-09 生产机实测 unzip 6.00）：
 *   -x 'data/*'  → ./data/ 下解出 0（**它本来就连子目录一起排除**）
 *   单列那 3 个   → 解出 3
 *   把两者写进同一条命令（-x 'data/**' 后面再列文件）→ 解出 0（`-x` **优先于** list，例外无效）
 */
"use strict";
const fs = require("fs"), path = require("path");
const DOC = path.join(__dirname, "..", "..", "docs", "上线发布清单.md");
let s = fs.readFileSync(DOC, "utf8");
const OLD_A = "-x 'data/**' 'data/presets.js' 'data/us_data.js' 'data/futures_data.js'";
const OLD_B = "-x 'data/*' 'data/presets.js' 'data/us_data.js' 'data/futures_data.js'";
const NEW = "-x 'data/*'";
const nA = s.split(OLD_A).length - 1, nB = s.split(OLD_B).length - 1;
s = s.split(OLD_A).join(NEW).split(OLD_B).join(NEW);
fs.writeFileSync(DOC, s, "utf8");
console.log("两种旧写法分别命中 " + nA + " / " + nB + " 处 ⇒ 已回退成 `-x 'data/*'`");
const L = fs.readFileSync(DOC, "utf8").split("\n");
L.forEach((l, i) => { if (/unzip\b/.test(l) && /dashboard-deploy/.test(l)) console.log("  " + (i + 1) + ": " + l.trim().slice(0, 150)); });
