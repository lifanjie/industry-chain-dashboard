/* 一次性：**系统性**找"生成数据文件漏登记打包清单"这一类静默缺口（futures_bars.js 就是被它抓到的）。
 *
 * 判据：`data/` 下的每个文件，必须落在下面某一类里，否则 deploy 后会静默少一块：
 *   ① pack 清单（BACKEND / FRONTEND / DATA / BACKEND_DATA / RUNTIME_OPTIONAL / DIRS 下的目录）
 *   ② NEVER（隐私/机器相关，明确不带）
 *   ③ 逐日存档目录（data/history|sentiment|cross|news 里的 YYYYMMDD.json）
 *   ④ 明确"本机运行期产物"（market_latest/market_prev/ai_news/ai_bundle/news_pending/snapshot_fail…）
 *
 * 用法：node archive/dev-scripts/_audit_data_pack_coverage.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const pk = fs.readFileSync(path.join(ROOT, "tools", "pack_deploy.js"), "utf8");

const grab = name => {
  const m = pk.match(new RegExp("const " + name + " = \\[([\\s\\S]*?)\\n?\\];"));
  if (!m) return [];
  return [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]);
};
const BACKEND = grab("BACKEND"), FRONTEND = grab("FRONTEND"), DATA = grab("DATA");
const BACKEND_DATA = grab("BACKEND_DATA"), RUNTIME_OPTIONAL = grab("RUNTIME_OPTIONAL"), NEVER = grab("NEVER");
const LISTED = new Set([].concat(BACKEND, FRONTEND, DATA, BACKEND_DATA, RUNTIME_OPTIONAL).map(f => path.basename(f)));
const NEVER_SET = new Set(NEVER);

const DIRS = ["history", "sentiment", "cross", "news"];
const files = [];
const walk = d => fs.readdirSync(path.join(ROOT, "data", d), { withFileTypes: true }).forEach(e => {
  const rel = d ? d + "/" + e.name : e.name;
  if (e.isDirectory()) walk(rel); else files.push(rel);
});
walk("");

const unaccounted = [];
files.forEach(rel => {
  const base = path.basename(rel);
  if (DIRS.some(d => rel.startsWith(d + "/"))) return;             /* ③ 逐日存档：按目录带 */
  if (NEVER_SET.has(base)) return;                                  /* ② 明确不带 */
  if (LISTED.has(base)) return;                                     /* ① 已登记 */
  if (/\.bak$|\.prebak$|\.tmp$/.test(base)) return;                 /* 临时副本 */
  unaccounted.push(rel);
});

console.log("data/ 下文件 " + files.length + " 个；已登记 " + LISTED.size + " 个名字（清单口径）");
console.log("\n=== 既不在打包清单、也不在 NEVER 的文件（可能静默漏发）===");
if (!unaccounted.length) console.log("  ✓ 无");
unaccounted.forEach(f => {
  const st = fs.statSync(path.join(ROOT, "data", f));
  console.log("  ✗ " + f.padEnd(28) + (st.size / 1024).toFixed(0).padStart(6) + "KB  mtime " + st.mtime.toISOString().slice(0, 19));
});
process.exit(unaccounted.length ? 1 : 0);
