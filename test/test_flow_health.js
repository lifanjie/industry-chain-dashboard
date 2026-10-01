/* =============================================================================
 * test_flow_health.js — 资金流「搬移口径」的体检（★ N362）
 *
 * 为什么单独一个套件：`test_badge_clock.js` 已到**新文件硬上限**（800 行 —— 它不在长度棘轮基线里
 *   ⇒ 归"新文件"那一档），而本节的判据属于**另一个主题**：不是"数据日 / 徽章"，而是
 *   **资金流的来源是否还是活水**。拆出来两边都清爽，也守住那条 800 行的硬门。
 *
 * 守什么：`snapshot_core` 早就写下 `carriedFlow`（逐日存档里 N 行资金流是**搬移**来的）与逐只的
 *   `mainFlowCarriedFrom`，但**没有任何消费者读它** —— 与当年 `boardsStale` 一模一样的
 *   「光打标没人读 = 没有」。代价实测 2026-10-02：资金流自 **09-24** 起被搬移（09-29 / 09-30 是
 *   **929/929 行**），`flowStreak` 按规矩**不跨 partial 日拼连涨** ⇒ 「连续净流入/净流出」两类信号
 *   **全市场为空**（`picks_data` 里 0 处、`picks_log` 74 天里最后一次出现是 **2026-09-23**），
 *   选股打分里那 **+3 分（满分 50）** 也一直没发出去。
 *   ⚠ `history_backfill --flow-gap` **补不了**：它只认「`mainFlow` 为空」的缺口，而搬移行是**非空**的。
 * ==========================================================================*/
"use strict";
const path = require("path"), fs = require("fs"), os = require("os");
const ROOT = path.resolve(__dirname, "..");
const BCLK = require(path.join(ROOT, "src", "core", "badge_clock.js"));

let pass = 0, fail = 0;
const failures = [];
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? "  ｜ " + extra : "")); }
  else { fail++; failures.push(label + (extra ? "  ｜ " + extra : "")); console.log("  ✗ " + label + (extra ? "  ｜ " + extra : "")); }
}

const ST = o => Object.assign({ date: "2026-09-30", carried: 0, count: 929, src: "eastmoney 929 / sina 0 / none 0", error: null }, o);
const F = s => BCLK.flowItems(s);

console.log("\n1. ★ N362：有搬移行 ⇒ 判 warn，且说清是哪一天 / 多少行 / 后果");
const w = F(ST({ carried: 929 }));
chk("★ N362：判 warn 并点名日期 + 行数 + 后果（两类信号全市场为空 + 选股那 +3 分）+ 「--flow-gap 补不了」",
  w.length === 1 && w[0].level === "warn" && /2026-09-30/.test(w[0].text) && /929\/929/.test(w[0].text) &&
  /搬移口径/.test(w[0].text) && /全市场为空/.test(w[0].text) && /\+3 分/.test(w[0].text) && /--flow-gap/.test(w[0].text),
  w[0].text.slice(0, 66));

console.log("\n2. 负向：不许扰既有项数");
chk("★ N362 负向（不许扰既有项数）：没有搬移行 / 读不出来 / 日期缺 / 连 count 都没有 ⇒ **一条都不出**",
  F(ST({ carried: 0 })).length + F(null).length + F({ error: "boom" }).length + F(ST({ date: null })).length + F(ST({ carried: 0, count: null })).length === 0,
  "五态都为空");

console.log("\n3. ★ N362：休市日的搬移是**正常**的，必须越过它再找最近一个交易日");
const t7 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-flow-")), h7 = path.join(t7, "history");
fs.mkdirSync(h7);
fs.writeFileSync(path.join(h7, "20261001.json"), JSON.stringify({ date: "2026-10-01", nonTrade: true, count: 941, carriedFlow: 928 }));
fs.writeFileSync(path.join(h7, "20260930.json"), JSON.stringify({ date: "2026-09-30", count: 929, carriedFlow: 5, flowSources: { eastmoney: 929 } }));
const s7 = BCLK.flowState(t7);
chk("★ N362：越过 `nonTrade` 的那一份，取到最近一个交易日（实测取到 09-30 而不是 10-01 —— 否则节假日天天误报）",
  s7.date === "2026-09-30" && s7.carried === 5 && s7.count === 929, JSON.stringify(s7));

console.log("\n4. ★ N362：它要真的进得了 `/api/health`");
const out7 = { level: "ok", headline: "数据健康：正常（快照 941 只 · 覆盖 100%）", items: [{ level: "ok", text: "日线缓存" }], flowState: ST({ carried: 5 }) };
BCLK.applyTo(out7);
chk("★ N362：`applyTo` 把它并进健康面（level 抬 warn、headline 换成它）—— 与侧别推送那条同款",
  out7.items.length === 2 && out7.level === "warn" && /搬移口径/.test(out7.headline), out7.headline.slice(0, 56));
const sv = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
chk("★ N362 静态：服务端在 `applyTo` 之前填 `out.flowState`（没填 = 这项永远不出、静默失效）",
  /out\.flowState = require\("\.\/src\/core\/badge_clock\.js"\)\.flowState\(DATA\)/.test(sv) && sv.indexOf("out.flowState =") < sv.indexOf(".applyTo(out)"), "接线顺序正确");

fs.rmSync(t7, { recursive: true, force: true });
console.log("\n" + "=".repeat(56));
console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
