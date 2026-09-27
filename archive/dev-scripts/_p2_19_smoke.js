/* 一次性（P2 #19 第 19 步）：CLI 搬成 `picks_cli.js` 之后要证的 ——
 *   ① 导出面 / 没有 require 回 picks_core（层门禁的判据）；
 *   ② 宿主末尾那句"把宿主交出去"的 dispatch 还在；
 *   ③ 33 个解构名都能从 `PC` 拿到；
 *   ④ **端到端**：`node src/core/picks_core.js`（无参 = 默认打印今日两榜）必须 exit 0 且三处关键字都在
 *      —— 这条才真正证明"CLI 从新模块里跑通了"，前面几条只是结构；
 *   ⑤ 拿一个空 PC 调用 `main({})` 必须**当场炸**（不是静默降级）。
 *
 * 用法：node archive/dev-scripts/_p2_19_smoke.js
 */
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..", "..");
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Cli = require(path.join(ROOT, "src/core/picks_cli.js"));

let fail = 0;
const ck = (name, fn) => {
  const t0 = Date.now();
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 170) + "  [" + Math.round((Date.now() - t0) / 1000) + "s]"); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

ck("导出面 + 无环（picks_cli 里没有 require('./picks_core.js')）", () => {
  if (typeof Cli.main !== "function") throw new Error("没有 main");
  /* ⚠ 必须先剥注释：本文件**头注释里就写着** `require("./picks_core.js")` 这句（解释为什么不能这么写），
   *   不剥注释的第一版当场把自己判红 —— 与 lint ⑤ / 8p.9 守卫踩的是同一个坑。 */
  const src = fs.readFileSync(path.join(ROOT, "src/core/picks_cli.js"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/[^\n]*/gm, " ");
  if (/require\(["']\.\/picks_core\.js["']\)/.test(src)) throw new Error("require 回了 picks_core ⇒ 层门禁会判环");
  if (Object.keys(Cli).length !== 1) throw new Error("导出面变了：" + Object.keys(Cli).join(","));
  return "module.exports = { main } ｜ 依赖方向单向（宿主 → CLI）";
});
ck("宿主末尾的 dispatch 还在（把宿主交出去，而不是 require 回来）", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/core/picks_core.js"), "utf8");
  if (!/if \(require\.main === module\) \{[\s\S]{0,400}require\("\.\/picks_cli\.js"\)\.main\(module\.exports\);/.test(src)) {
    throw new Error("找不到 CLI dispatch");
  }
  return "if (require.main === module) → picks_cli.main(module.exports) ✓";
});
ck("33 个解构名都能从 PC 拿到（否则 CLI 第一处用到就 ReferenceError）", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/core/picks_cli.js"), "utf8");
  const m = src.match(/const \{ ([^}]+) \} = PC;/);
  if (!m) throw new Error("找不到解构行");
  const names = m[1].split(",").map(s => s.trim()).filter(Boolean);
  const missing = names.filter(n => PC[n] === undefined);
  if (missing.length) throw new Error("PC 里没有：" + missing.join(","));
  return names.length + " 个全部可得：" + names.slice(0, 6).join(", ") + ", …";
});
ck("★★ 端到端：无参 CLI（默认打印今日两榜）exit 0 且关键字齐全", () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, "src/core/picks_core.js")],
    { cwd: ROOT, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
  const need = ["今日选股", "短线榜", "中线榜", "门槛覆盖率"];
  const miss = need.filter(k => out.indexOf(k) < 0);
  if (miss.length) throw new Error("输出里缺：" + miss.join(","));
  return out.split("\n").length + " 行输出 / " + out.length + " 字节，含 " + need.join(" · ");
});
ck("空 PC 调用 main({}) 必须当场炸（不是静默降级）", () => {
  /* 只截前 3 个分支就够：`CFG.rule` 一被读就 TypeError。用子进程跑，免得把本进程的 CLI 状态搅了。 */
  const code = "const C=require(process.argv[1]); try { C.main({}); console.log('NO_THROW'); } catch (e) { console.log('THREW:'+e.constructor.name); }";
  const out = execFileSync(process.execPath, ["-e", code, path.join(ROOT, "src/core/picks_cli.js")],
    { cwd: ROOT, encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  if (out.indexOf("THREW") < 0) throw new Error("空 PC 竟然没炸：" + out.slice(0, 80));
  return out.trim().slice(0, 80);
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（5 项：导出面/无环 · dispatch · 33 名可得 · **端到端无参 CLI** · 空 PC 必炸）");
process.exit(fail ? 1 : 0);
