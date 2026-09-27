/* 一次性（P2 前端拆分）：把三个页面里的 <style> 块**逐字节**外链成 public/css/<page>.css，
 * 并在原位置留一个 <link rel="stylesheet">（保持层叠顺序与"页面自带样式"的位置语义）。
 *
 * 用法：node archive/dev-scripts/_p2_8_extract_css.js [--apply]
 *   dry-run 打印每个页面：块的行数、将写入的 CSS 路径、link 标签、校验（首末行是否对得上）。
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const APPLY = process.argv.includes("--apply");

const PAGES = [
  ["public/storage_dashboard.html", "public/css/dashboard.css"],
  ["public/mobile.html", "public/css/mobile.css"],
  ["public/auth.html", "public/css/auth.css"],
];

let changed = 0;
for (const [pageRel, cssRel] of PAGES) {
  const p = path.join(ROOT, pageRel);
  const text = fs.readFileSync(p, "utf8");
  const m = text.match(/<style>\r?\n([\s\S]*?)\r?\n<\/style>/);
  if (!m) { console.log("· " + pageRel + "：没有 <style> 块（跳过）"); continue; }
  const cssBody = m[1];
  const lines = cssBody.split("\n").length;
  const link = '<link rel="stylesheet" href="' + path.basename(cssRel) + '">';
  const header = "/* " + path.basename(cssRel) + " — 从 " + pageRel + " 的 <style> 块外链化（P2 前端拆分，内容逐字节照搬）\n" +
    " * 为什么外链：页面标记与样式分离；CSP 的 style-src 只服务行内 style 属性（'unsafe-inline' 仍需要），\n" +
    " * 但\"页面里嵌一大段 CSS\"从此不再和标记混在一起。改样式只动这个文件，页面 diff 干净。 */\n";
  const out = header + cssBody + "\n";
  const next = text.replace(m[0], link);
  console.log("=== " + pageRel + " → " + cssRel);
  console.log("    <style> 块 " + lines + " 行；首行 " + JSON.stringify(cssBody.split("\n")[0].slice(0, 60)));
  console.log("    末行 " + JSON.stringify(cssBody.split("\n").pop().slice(0, 60)));
  console.log("    替换为 " + link + "（页面 " + (text.split("\n").length) + " → " + (next.split("\n").length) + " 行）");
  console.log("    CSS 文件 " + out.split("\n").length + " 行（含 3 行头注释）");
  if (APPLY) {
    fs.mkdirSync(path.dirname(path.join(ROOT, cssRel)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, cssRel), out, "utf8");
    fs.writeFileSync(p, next, "utf8");
    changed++;
  }
}
console.log("\n" + (APPLY ? "✓ 已写入 " + changed + " 个页面 + CSS（原始页面在 git 暂存区可 diff）" : "（dry-run：加 --apply 执行）"));
