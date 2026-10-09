/* 一次性：负向验证新门（去掉显式放行 ⇒ 必须报缺陷；还原 ⇒ 必须通过）
 * 用法：node archive/dev-scripts/_verify_packgate.js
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
const before = fs.readFileSync(DOC, "utf8");
fs.mkdirSync(path.dirname(BK), { recursive: true });
fs.writeFileSync(BK, before, "utf8");
try {
  /* ① 复现原缺陷：去掉显式放行 */
  const n = before.split(INCL).length - 1;
  fs.writeFileSync(DOC, before.split(INCL).join(""), "utf8");
  const r1 = check();
  const hit = (r1.out.split("\n").filter(l => /✗/.test(l))[0] || "").trim().slice(0, 120);
  console.log("去掉显式放行（命中 " + n + " 处）⇒ --check exit=" + r1.code + " · 首条 ✗：" + hit);
  /* ② 还原 */
  fs.writeFileSync(DOC, before, "utf8");
  const r2 = check();
  console.log("还原 ⇒ --check exit=" + r2.code);
  console.log("判据：" + ((r1.code === 1 && /没有显式放行/.test(r1.out) && r2.code === 0) ? "✓ 门能抓住这个缺陷、且还原后通过" : "✗ 门不成立"));
  console.log("清单字节是否还原干净：" + (fs.readFileSync(DOC, "utf8") === before));
} finally {
  fs.writeFileSync(DOC, before, "utf8");
}
