#!/usr/bin/env node
/* =============================================================================
 * scripts/ws_size.js — 工作树构成（AGENTS.md 开头那组"多大 / 多少是噪音"的**唯一实现**）
 *
 * 口径（AGENTS.md 那句话就是它，别在别处另写一份）：
 *   · 递归扫整个工作树，**不含** `.git`、`node_modules` 与 **`dist/`**
 *     —— VCS/依赖目录不是"要读的噪音"，DSH 的 grep 本来也不进 VCS 目录；
 *   · ⚠ `dist/` **2026-10-09 起也不计**（用户拍板）：它只有几个**可重生成的打包产物**
 *     （`dashboard-deploy.zip` 一重建就变几 MB）⇒ 计进来会让"工作树多大"这条**每次打包都跳**，
 *     实测一天内被这条 claim 逼着改了 3 次 AGENTS.md 数字 —— 那正是"门禁变成噪音"的典型。
 *     它的量级由 `pack_deploy` 自己盯（包体积/清单一致性），不需要这里再数一遍。
 *   · "非源码" = 落在 data/ archive/ backups/ history_quarantine/ 这四个**体积目录**里的文件。
 *
 * 为什么单列一个脚本：这组数字**每天都在变**（`data/` 逐日追加、停车区随归档增删），
 * 抄成第二份必然漂 —— 所以文档只引用它的输出，`scripts/constraints.js` 的文档数字 claim
 * 直接 `require` 它（带宽 `tol` 只用来抓"量级跑偏 / 口径被悄悄换掉"，不抓每天的正常增长）。
 *
 * 用法：node scripts/ws_size.js [--json]
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const NOISE = ["data", "archive", "backups", "history_quarantine"];
/* ★ 2026-10-09：`dist/` 从 NOISE 挪到这里 —— 它**根本不进总量**（不是"算作噪音"，是"不量它"）。 */
const SKIP = [".git", "node_modules", "dist"];
const MB = (b) => Math.round(b / 1048576 * 100) / 100;

function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.indexOf(e.name) >= 0) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc); else { acc.n++; acc.b += fs.statSync(p).size; }
  }
}
/** @returns {{files,mb,noiseFiles,noiseMb,noisePct,codeFiles,codeMb,byDir}} */
function compose(root) {
  const all = { n: 0, b: 0 }, noise = { n: 0, b: 0 }, byDir = {};
  walk(root, all);
  NOISE.forEach(d => {
    const p = path.join(root, d);
    if (!fs.existsSync(p)) return;
    const a = { n: 0, b: 0 };
    walk(p, a);
    byDir[d] = { files: a.n, mb: MB(a.b) };
    noise.n += a.n; noise.b += a.b;
  });
  return {
    files: all.n, mb: MB(all.b),
    noiseFiles: noise.n, noiseMb: MB(noise.b), noisePct: Math.round(100 * noise.b / all.b),
    codeFiles: all.n - noise.n, codeMb: MB(all.b - noise.b),
    byDir: byDir
  };
}

if (require.main === module) {
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**跑扫描之前**。 */
  const KNOWN = ["--json", "--help", "-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/ws_size.js [--json]"); if (_g.exit !== null) process.exit(_g.exit);
  const c = compose(ROOT);
  if (process.argv.indexOf("--json") >= 0) {
    console.log(JSON.stringify(c, null, 2));
  } else {
    console.log("工作树（不含 .git / node_modules）：" + c.files + " 个文件 / " + c.mb + " MB");
    console.log("  非源码（" + NOISE.map(d => d + "/").join(" ") + "）：" +
      c.noiseFiles + " 个 / " + c.noiseMb + " MB（" + c.noisePct + "%）");
    console.log("  其余（src/ public/ test/ scripts/ tools/ deploy/ docs/ 根）：" + c.codeFiles + " 个 / " + c.codeMb + " MB");
    Object.keys(c.byDir).forEach(d => console.log("    · " + d + "/ " + c.byDir[d].files + " 个 / " + c.byDir[d].mb + " MB"));
  }
}

module.exports = { compose: compose, NOISE: NOISE, SKIP: SKIP };
