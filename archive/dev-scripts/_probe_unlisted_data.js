/* 一次性：上面那 9 个"未登记文件"到底谁在用（决定：补进清单 / 补进 NEVER / 归档清理）。
 * 用法：node archive/dev-scripts/_probe_unlisted_data.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const TARGETS = ["flows_long.js", "character_60.js", "character_120.js", "fin_data_add.js",
  "lead_timing.json", "leftside_watch.json", "cyq_fail.txt", "history_flowgap_fail.txt", ".nginx_conf_status.json"];

/* 只在代码里找（排除 archive/ 与 data/ 自身、排除测试快照） */
const files = [];
const walk = d => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach(e => {
  const rel = d + "/" + e.name;
  if (e.isDirectory()) { if (!/archive|node_modules|backups|dist|data/.test(e.name)) walk(rel); return; }
  if (/\.(js|html|sh|json|md)$/.test(e.name) && !/^data\//.test(rel)) files.push(rel);
});
["src", "public", "test", "tools", "scripts", "deploy", "docs"].forEach(d => { if (!fs.existsSync(path.join(ROOT, d))) return; walk(d); });

TARGETS.forEach(t => {
  const hits = [];
  files.forEach(f => {
    const txt = fs.readFileSync(path.join(ROOT, f), "utf8");
    if (txt.indexOf(t) >= 0) {
      const lines = txt.split("\n").map((l, i) => [i + 1, l]).filter(([i, l]) => l.indexOf(t) >= 0).slice(0, 3);
      hits.push(f + " → " + lines.map(([i, l]) => i + ":" + l.trim().slice(0, 80)).join(" ｜ "));
    }
  });
  console.log("=== " + t + "（" + hits.length + " 处引用）");
  hits.slice(0, 4).forEach(h => console.log("   " + h));
  if (!hits.length) console.log("   （代码里没有任何引用）");
});
