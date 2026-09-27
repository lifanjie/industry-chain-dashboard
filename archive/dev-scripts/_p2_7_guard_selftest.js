/* 一次性（P2 #7 第 7 步）：证明"自由标识符守卫"**不是空转** ——
 * 把 picks_factors.js 里那行 `round = Stats.round` 的绑定抹掉，守卫必须报 picks_factors.js:round。
 * 用法：node archive/dev-scripts/_p2_7_guard_selftest.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const F = path.join(ROOT, "src", "core", "picks_factors.js");

const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/[^\n]*/gm, " ");
const strip = t => stripComments(t)
  .replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''").replace(/`(?:\\.|[^`\\])*`/g, "``");
const usedAsValue = (text, n) => new RegExp("(^|[^\\w$.])" + n + "(?![\\w$])(?!\\s*:)", "m").test(text);

const coreRaw = stripComments(fs.readFileSync(path.join(ROOT, "src", "core", "picks_core.js"), "utf8"));
const modVars = new Set();
[...coreRaw.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*require\(["']\.\/([\w.]+)["']\)/g)].forEach(m => modVars.add(m[1]));
const aliasNames = new Set();
[...coreRaw.matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/g)].forEach(m => {
  if (modVars.has(m[2]) && m[1] === m[3]) aliasNames.add(m[1]);
});

const scan = text => {
  const out = [];
  aliasNames.forEach(n => {
    if (!usedAsValue(text, n)) return;
    const bound = new RegExp("(?:const|let|var)\\s+[^=;\\n]*\\b" + n + "\\b").test(text) ||
      new RegExp("(?:const|let|var)\\s+[^;\\n]*\\b" + n + "\\b\\s*=").test(text) ||
      new RegExp("function\\s+" + n + "\\b").test(text) ||
      new RegExp("\\b" + n + "\\s*=\\s*[A-Za-z_$][\\w$]*\\." + n + "\\b").test(text);
    if (!bound) out.push(n);
  });
  return out;
};

const good = strip(fs.readFileSync(F, "utf8"));
const broken = good.replace(/const fitOLS = Stats\.fitOLS, round = Stats\.round,/, "const fitOLS = Stats.fitOLS,");
console.log("靶子数：" + aliasNames.size);
console.log("现状（已修）→ " + (scan(good).join(", ") || "无自由标识符 ✓"));
console.log("抹掉 round 绑定后 → " + (scan(broken).join(", ") || "（仍然没报 —— 守卫是空转的！）"));
const ok = scan(good).length === 0 && scan(broken).indexOf("round") >= 0;
console.log(ok ? "\n✓ 守卫自证通过：该报的报了、该过的过了" : "\n✗ 守卫自证失败");
process.exit(ok ? 0 : 1);
