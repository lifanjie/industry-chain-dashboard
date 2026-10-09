/* 一次性：把 secid 那轮改动**逐处回退**（前提被实测推翻：两个东财接口对北证用的市场号不同） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const edits = [
  ["src/server/history_backfill.js", `const secidOf = require("../shared/market_of.js").secidOf;\n`, ""],
  ["src/server/history_backfill.js", `/* ⚠ 同日补：原来的 **第 2 处**漏改 —— \`fetchFlowRows\` 里写死 \`code.startsWith("6") ? "1." : "0."\`，\n *   北交所（\`4/8\` 开头与 \`920\`）被当深市 ⇒ 东财回 \`data:null\` ⇒ 北交所标的**静默没资金流**\n *   （实测 \`0.920627\` ⇒ \`data:null\`、\`1.920627\` ⇒ 有当日 klines；见 \`market_of.secidOf\` 的注释）。 */\n`, ""],
  ["src/server/history_backfill.js", `  const secid = secidOf(code);`, `  const secid = (code.startsWith("6") ? "1." : "0.") + code;`],
  ["src/fetch/cyq_fetch.js", `const secidOf = require("../shared/market_of.js").secidOf;\n`, ""],
  ["src/fetch/cyq_fetch.js", `/* ⚠ 2026-10-09：\`fetchEM\` 里原来也写死 \`startsWith("6") ? "1." : "0."\` ⇒ 北交所被当深市取空\n *   （同一形态在 \`snapshot_core\` / \`history_backfill\` 也有，已一并收敛到 \`secidOf\`）。 */\n`, ""],
  ["src/fetch/cyq_fetch.js", `  const secid = secidOf(code);`, `  const secid = (code.startsWith("6") ? "1." : "0.") + code;`],
  ["src/fetch/character_fetch.js", `const secidOf = require("../shared/market_of.js").secidOf;\n`, ""],
  ["src/fetch/character_fetch.js", `/* ⚠ 2026-10-09：\`emKlineUrl\` 里原来也写死 \`startsWith("6") ? "1." : "0."\` ⇒ 北交所被当深市取空\n *   （与 \`snapshot_core\` / \`history_backfill\` / \`cyq_fetch\` 同一形态，已一并收敛到 \`secidOf\`）。 */\n`, ""],
  ["src/fetch/character_fetch.js", `  const secid = secidOf(code);`, `  const secid = (code.startsWith("6") ? "1." : "0.") + code;`],
  ["src/server/snapshot_core.js", `const market = require("../shared/market_of.js").secidOf;`, `const market = code => (code.startsWith("6") ? "1" : "0") + "." + code; // 沪1/深0`],
  ["src/server/snapshot_core.js", `/* ⚠ 2026-10-09：原来写死 \`code.startsWith("6") ? "1" : "0"\` ⇒ **北交所被当深市**（\`0.920627\`）——\n *   与 \`history_backfill\` / \`cyq_fetch\` 同一种漂移。统一走唯一实现 \`market_of.secidOf\`\n *   （实测资金流接口：\`0.920627\` ⇒ \`data:null\`、\`1.920627\` ⇒ 有数据；北交所走沪市那个号）。 */\n`, ""]
];
let done = 0, miss = [];
edits.forEach(([rel, from, to]) => {
  const f = path.join(ROOT, rel);
  let s = fs.readFileSync(f, "utf8");
  if (s.indexOf(from) < 0) { miss.push(rel + " :: " + from.slice(0, 40)); return; }
  fs.writeFileSync(f, s.split(from).join(to), "utf8");
  done++;
});
console.log("回退 " + done + " 处" + (miss.length ? " · **没匹配上** " + miss.length + " 处：\n  " + miss.join("\n  ") : ""));
