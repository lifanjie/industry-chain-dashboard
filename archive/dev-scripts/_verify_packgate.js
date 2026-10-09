/* 一次性：负向验证「两条命令」新门（三个情形）
 * 判据形状：清单里所有非注释的 `unzip …dashboard-deploy…` 行构成命令集
 *   ① 删掉「单独解入版本文件」那些行 ⇒ 必须报「缺少…」
 *   ② 把 3 个文件塞进通用那条（与 -x 同命令）⇒ 必须报「-x 优先于 list」
 *   ③ 还原 ⇒ 必须通过、且清单逐字节还原
 */
"use strict";
const fs = require("fs"), path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const DOC = path.join(ROOT, "docs", "上线发布清单.md");
const BK = path.join(ROOT, "backups", "_cl_before_break.md");
const INCL = " 'data/presets.js' 'data/us_data.js' 'data/futures_data.js'";
const check = () => {
  try { execFileSync(process.execPath, ["tools/pack_deploy.js", "--check"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); return { code: 0, out: "" }; }
  catch (e) { return { code: e.status || 1, out: (e.stdout || "") + (e.stderr || "") }; }
};
const firstBad = r => (r.out.split("\n").filter(l => /✗/.test(l))[0] || "").trim().slice(0, 110);
const before = fs.readFileSync(DOC, "utf8");
fs.mkdirSync(path.dirname(BK), { recursive: true });
fs.writeFileSync(BK, before, "utf8");
try {
  /* 先看清门眼里的命令集 */
  const realLines = before.split("\n").map((l, i) => [i, l]).filter(([i, l]) => /unzip\b/.test(l) && /dashboard-deploy/.test(l) && l.trim().indexOf("#") !== 0);
  console.log("门眼里的命令行：" + JSON.stringify(realLines.map(([i]) => i + 1)));
  /* ① 删掉"含那 3 个文件"的真命令行 */
  const kill = realLines.filter(([i, l]) => l.indexOf(INCL) >= 0).map(([i]) => i);
  const l1 = before.split("\n").filter((l, k) => kill.indexOf(k) < 0).join("\n");
  fs.writeFileSync(DOC, l1, "utf8");
  const r1 = check();
  console.log("① 删掉第 2 条真命令（行 " + JSON.stringify(kill.map(x => x + 1)) + "）⇒ exit=" + r1.code + " · " + firstBad(r1));
  /* ② 塞回通用那条（与 -x 同命令） */
  const merged = before.split("\n").map(l => {
    if (/unzip\b/.test(l) && /dashboard-deploy/.test(l) && l.trim().indexOf("#") !== 0 && l.indexOf(INCL) < 0) return l.replace(/-x 'data\/\*'/, "-x 'data/*'" + INCL);
    if (/unzip\b/.test(l) && /dashboard-deploy/.test(l) && l.trim().indexOf("#") !== 0 && l.indexOf(INCL) >= 0) return "：REMOVED：";
    return l;
  }).filter(l => l !== "：REMOVED：").join("\n");
  fs.writeFileSync(DOC, merged, "utf8");
  const r2 = check();
  console.log("② 塞回同一条命令 ⇒ exit=" + r2.code + " · " + firstBad(r2));
  /* ③ 还原 */
  fs.writeFileSync(DOC, before, "utf8");
  const r3 = check();
  console.log("③ 还原 ⇒ exit=" + r3.code + " · 逐字节还原 = " + (fs.readFileSync(DOC, "utf8") === before));
  console.log("判据：" + ((r1.code === 1 && /缺少/.test(r1.out) && r2.code === 1 && /优先于/.test(r2.out) && r3.code === 0) ? "✓ 三种情形都对" : "✗ 有不对的"));
} finally { fs.writeFileSync(DOC, before, "utf8"); }
