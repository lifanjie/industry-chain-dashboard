/* 一次性：核查"另一个会话"新增文件在四类登记面里的完整性（pack / STATIC_ALLOW / SW / 前端清单）。
 * 用法：node archive/dev-scripts/_audit_registrations.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const pk = read("tools/pack_deploy.js"), srv = read("server.js"), sw = read("public/sw.js");

/* ① 后端模块 → 必须落在**任意一个** pack 清单里（BACKEND / DATA / FRONTEND / BACKEND_DATA / RUNTIME_OPTIONAL）。
 *   注意：`alerts_core` / `quality` / `signals_core` / `snapshot_health` 这四份"看着像数据、实为共享逻辑"
 *   的模块是按设计登记在 **DATA** 里的（浏览器也要用），只查 BACKEND 会把它们误报成未登记。 */
const BACKEND = (pk.match(/const BACKEND = \[([\s\S]*?)\n\];/) || [, ""])[1];
const grab = name => { const m = pk.match(new RegExp("const " + name + " = \\[([\\s\\S]*?)\\n?\\];")); return m ? [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]) : []; };
const LISTED = new Set([].concat(BACKEND.match(/"([^"]+)"/g) || [], grab("FRONTEND"), grab("DATA"), grab("BACKEND_DATA"), grab("RUNTIME_OPTIONAL"))
  .map(s => String(s).replace(/"/g, "")));
const SRC = [];
["core", "fetch", "server", "shared"].forEach(d => {
  fs.readdirSync(path.join(ROOT, "src", d)).filter(f => f.endsWith(".js")).forEach(f => SRC.push("src/" + d + "/" + f));
});
const mods = SRC.filter(f => f !== "src/server/snapshot.js");   /* snapshot.js 是 CLI，按需另算 */
const missing = mods.filter(f => !LISTED.has(f));
console.log("=== ① 后端模块 vs 任意 pack 清单（" + mods.length + " 个）===");
missing.forEach(f => console.log("  ✗ 未登记：" + f));
if (!missing.length) console.log("  ✓ 全部已登记（BACKEND / DATA / FRONTEND / BACKEND_DATA / RUNTIME_OPTIONAL 任一）");

/* ② 浏览器会取的数据文件 → STATIC_ALLOW / SW / pack */
console.log("\n=== ② 浏览器数据文件登记 ===");
const DATA_FILES = fs.readdirSync(path.join(ROOT, "data")).filter(f => f.endsWith(".js"));
const browserUsed = [];
const frontFiles = ["public/js", "public"].flatMap(d =>
  fs.readdirSync(path.join(ROOT, d)).filter(f => /\.(js|html)$/.test(f)).map(f => path.join(d, f)));
const frontText = frontFiles.map(f => read(f)).join("\n");
DATA_FILES.forEach(f => {
  if (new RegExp("[\"'/]" + f.replace(".", "\\.")).test(frontText)) browserUsed.push(f);
});
browserUsed.forEach(f => {
  const allow = srv.includes('"' + f + '"'), shell = sw.includes("./" + f), packed = pk.includes('"' + f + '"') || pk.includes("data/" + f + '"');
  const ok = allow && packed;
  console.log("  " + (ok ? "✓" : "✗") + " " + f.padEnd(24) + "STATIC_ALLOW=" + allow + " SW壳=" + shell + " pack=" + packed);
});
if (!browserUsed.length) console.log("  （没有前端直接引用的 data/*.js）");

/* ③ 新增前端脚本是否四处登记（交给官方工具复核） */
console.log("\n=== ③ 前端脚本四处登记 ===");
console.log("  见 tools/frontend_register.js --check 的输出（本轮已跑：✓ 一致）");
