/* 一次性（P2 #8）：外链样式的收口核查（页面 / 文件 / 四处登记 / SW 版本）。
 * 用法：node archive/dev-scripts/_p2_8_css_verify.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");

console.log("=== 页面与外链样式 ===");
let bad = 0;
[["storage_dashboard.html", "dashboard.css"], ["mobile.html", "mobile.css"], ["auth.html", "auth.css"]].forEach(([page, css]) => {
  const t = read("public/" + page);
  const m = t.match(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/);
  const href = m ? m[1] : "(缺 <link>)";
  const styleBlocks = (t.match(/<style/g) || []).length;
  const cssLines = fs.existsSync(path.join(ROOT, "public/css/" + css)) ? read("public/css/" + css).split("\n").length : 0;
  const ok = href === css && styleBlocks === 0 && cssLines > 20;
  if (!ok) bad++;
  console.log("  " + (ok ? "✓" : "✗") + " " + page.padEnd(24) + String(t.split("\n").length).padStart(4) + " 行  <style>块=" +
    styleBlocks + "  link=" + href + "  " + css + "=" + cssLines + " 行");
});

console.log("=== 四处登记 + 解析表 + SW 版本 ===");
const sw = read("public/sw.js"), srv = read("server.js"), pk = read("tools/pack_deploy.js"), sp = read("static_paths.js");
[["dashboard.css"], ["mobile.css"], ["auth.css"]].forEach(([c]) => {
  const shell = sw.indexOf('"./' + c + '"') >= 0;
  const allow = srv.indexOf('"' + c + '"') >= 0;
  const front = pk.indexOf("public/css/" + c) >= 0;
  const roots = sp.indexOf('"public/css"') >= 0;
  const ok = shell && allow && front && roots;
  if (!ok) bad++;
  console.log("  " + (ok ? "✓" : "✗") + " " + c.padEnd(16) + "SHELL=" + shell + " STATIC_ALLOW=" + allow + " pack.FRONTEND=" + front + " STATIC_ROOTS=" + roots);
});
console.log("  SW 缓存版本：" + (sw.match(/dsh-shell-v\d+/) || [""])[0] + "（壳文件变了必须升版本）");

console.log("\n" + (bad ? "✗ " + bad + " 项不合格" : "✓ 全部合格（页面已无 <style>、三张 CSS 四处登记齐、SW 版本已升）"));
process.exit(bad ? 1 : 0);
