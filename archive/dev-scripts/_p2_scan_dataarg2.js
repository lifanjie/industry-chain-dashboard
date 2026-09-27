/* 一次性核查：data-arg 的**运行期**取值是否退化（P2 #9 迁移质量）。
 *
 * 背景：委托层用 `JSON.parse(el.getAttribute("data-arg"))` 取参数；解析失败时
 * `argsOf` 会把整串当成「一个原始字符串参数」（catch → list=[raw]），于是
 *   data-arg="['600000']"  →  处理函数收到的是字面量 "['600000']"（不是 "600000"）
 * —— 静默错参（点股票名打开空图表）。这种写法与合法写法的区别：
 *   合法（JS 拼接）写成  data-arg="[&quot;' + x.code + '&quot;]"（单引号紧邻 ` +`/`+ `）
 *   非法（字面量）写成  data-arg="['${code}']"（单引号紧邻 `[`/`]`/`,`）
 * 所以判据：data-arg 值里出现 `['`、`']`、`','` 即命中。
 *
 * 用法：node archive/dev-scripts/_p2_scan_dataarg2.js [--fix]
 *   （--fix 会把命中处的字面单引号改成 &quot;，仅限上面三种紧邻形态）
 */
const fs = require("fs");
const path = require("path");

const files = [];
for (const f of fs.readdirSync("public/js")) files.push(path.join("public/js", f));
for (const f of fs.readdirSync("public")) if (/\.(html)$/.test(f)) files.push(path.join("public", f));

const ATTR = /data-arg="([^"]*)"/g;
const BAD = /\['|'\]|','/;
const fix = process.argv.includes("--fix");
let hits = 0;

for (const f of files) {
  let s = fs.readFileSync(f, "utf8");
  const lines = s.split("\n");
  let out = [];
  let changed = false;
  /* 逐行处理：命中行整行打印（截断到属性附近），便于人工核对 */
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m, bad = false;
    ATTR.lastIndex = 0;
    while ((m = ATTR.exec(line))) {
      if (BAD.test(m[1])) {
        bad = true;
        hits++;
        const st = Math.max(0, m.index - 60);
        console.log(f + ":" + (i + 1) + "  " + line.slice(st, m.index + m[0].length + 20));
      }
    }
    if (bad && fix) {
      const nx = line.replace(ATTR, (all, v) => (BAD.test(v) ? 'data-arg="' + v.replace(/'/g, "&quot;") + '"' : all));
      if (nx !== line) { changed = true; out.push(nx); continue; }
    }
    out.push(line);
  }
  if (changed) { fs.writeFileSync(f, out.join("\n")); console.log("  ↑ 已修正 " + f); }
}
console.log("\n命中行数：" + hits + (fix ? "（--fix 已执行）" : "（dry-run，加 --fix 落盘）"));
