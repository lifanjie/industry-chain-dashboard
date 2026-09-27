/* 一次性：定位 lint ⑤ 合并源口径里那 3 处 `on*="` 到底在哪个文件、什么上下文（P2 #9 收尾核查）。
 * 用法：node archive/dev-scripts/_p2_inline_where.js
 */
const path = require("path");
const fs = require("fs");
const ROOT = path.resolve(__dirname, "..", "..");
const F = require(path.join(ROOT, "test", "_frontend_source.js"));
const HITS = /\son[a-z]+\s*=\s*["']/g;

let joined = "";
F.DESKTOP_JS.forEach(f => {
  const p = F.PUB(f);
  if (!fs.existsSync(p)) return;
  const before = (F.stripComments(joined).match(HITS) || []).length;
  joined += "\n;\n" + fs.readFileSync(p, "utf8");
  const after = (F.stripComments(joined).match(HITS) || []).length;
  if (after !== before) {
    console.log(f + "：+" + (after - before) + " 处");
    /* 抹注释后在整段里回看该文件区域 */
    const st = F.stripComments(joined);
    let m;
    HITS.lastIndex = 0;
    while ((m = HITS.exec(st))) {
      const line = st.slice(0, m.index).split("\n").length;
      console.log("    行 " + line + "：" + st.slice(Math.max(0, m.index - 120), m.index + 80).replace(/\n/g, "⏎"));
    }
  }
});
