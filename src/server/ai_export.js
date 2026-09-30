#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* ai_export.js —— 把「给 AI 用的数据与公式」导出成**离线文件**（不需要起服务、不需要登录）
 *
 * 三种产物：
 *   node ai_export.js                    → ai_bundle.json（/api/ai/* 的全部内容，单文件）
 *   node ai_export.js --digest [链路]     → 直接打印一段 Markdown 摘要（贴进 AI 上下文用）
 *   node ai_export.js --news <json|文件>  → 把消息面**写入 ai_news.json**（离线，不需起服务）
 * 选项：--out <file>（默认 ai_bundle.json）、--no-bulk（不带 792 只的全池表，体积小很多）、
 *       --compact（不缩进，体积更小）、--top N（摘要里列几只，默认 20）、--by <来源>（--news 的 addedBy）
 *
 * 为什么要有离线产物：AI 助手既能走 HTTP（带登录 Cookie），也能**直接读文件** ——
 * 后者在"工具还没接上 HTTP"或"服务器不在这台机器上"时最省事；两条路走的是**同一份实现**
 * （`ai_api.js`），所以内容与口径必然一致。
 */
const fs = require("fs");
const path = require("path");
const AI = require("./ai_api.js");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const has = n => args.indexOf(n) >= 0;
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const OUT = val("--out", "ai_bundle.json");
const TOP = Math.max(1, Math.min(100, parseInt(val("--top", "20"), 10) || 20));
/* ★ N291：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**写盘之前**停住。旧实现在这里不分档：任何没被认出的参数（含 `--help`）都会掉进文件末尾的默认分支，**真写一份 `ai_bundle.json`**。 */
const KNOWN = ["--out", "--top", "--digest", "--news", "--track", "--by", "--compact", "--no-bulk", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/ai_export.js [--out F] [--top N] [--track short|mid] [--by id] [--compact] [--no-bulk] [--digest [链]] [--news]"); if (_g.exit !== null) process.exit(_g.exit);

if (has("--digest")) {
  /* Markdown 摘要：给"直接贴进对话"的场景。刻意**不**包含 792 只明细（那是 bulk 的活）。 */
  const chain = val("--digest", "");
  const ctx = AI.ctxFor(DATA, {});
  const f = AI.formulaPayload();
  const picks = AI.picksPayload(DIR, { track: val("--track", "short"), top: TOP });
  const fac = AI.factorsPayload(DIR);
  const bulk = AI.bulkPayload(DIR, { chain: chain || null });
  const news = AI.newsPayload(DIR);
  const L = [];
  L.push("# A 股产业链看板 · AI 决策摘要");
  L.push("");
  L.push("- 数据日期：**" + (picks.asOf || bulk.dataAsOf || "?") + "**（口径：" + bulk.mode + "）");
  L.push("- 记分卡：**" + f.scorecard.rule + "**，满分 " + f.scorecard.max + "；组件 " +
    f.scorecard.components.map(c => c.key + "(" + c.weight + ")").join(" + "));
  L.push("- 回放口径：次日开盘入场、往返成本 " + f.cost.roundTripPct + "% 已扣");
  L.push("- **不进记分卡**：" + f.scorecard.notScored.map(x => x.name).join("、"));
  /* ★ 陈旧快照告警：picks 的资金流/成交额/质量标签取自 market_latest.json，而标签不带时间戳。
   *   产物若在快照被重写前生成，标签就会与快照对不上（实测踩过，见 资金流口径核查.md §一）。 */
  if (picks.snapshot && picks.snapshot.stale) {
    L.push("- ⚠ **陈旧快照**：榜单标签取自 " + picks.snapshot.usedSnapTs + "，磁盘上现在是 " +
      picks.snapshot.latestSnapTs + " → 资金流/成交额**与看板页面对不上是预期的**，不是数据错误");
  }
  L.push("");
  L.push("## 今日入选（" + picks.trackLabel + "，共 " + (picks.items || []).length + " 条）");
  (picks.items || []).forEach(x => {
    L.push("- **" + x.code + " " + x.name + "**（" + x.score + "/" + (x.max || 50) + "，" + (x.seg || "") + "）");
    L.push("  - 理由：" + (x.reasons || []).join("；"));
    if (x.chip && x.chip.wPct != null) L.push("  - 筹码：获利盘 " + x.chip.wPct + "%、集中度 " + x.chip.k90 + "%" + (x.chip.lowTurn ? "（低换手，不可信）" : ""));
    if (x.chip && x.chip.riskHint && x.chip.riskHint.applies) L.push("  - ⚠ " + x.chip.riskHint.text);
  });
  L.push("");
  L.push("## " + (chain ? "链路 " + chain + "：按分数排序" : "全池分数前 " + Math.min(TOP, bulk.count) + "（供你自己筛选）"));
  (bulk.rows || []).slice(0, TOP).forEach(r => L.push("- " + r.code + " " + r.name + "｜分 " + r.score +
    "｜位置 " + (r.posPct == null ? "—" : r.posPct.toFixed(0) + "%") + "｜量比 " + (r.volRatio == null ? "—" : r.volRatio.toFixed(2)) +
    "｜环节 " + (r.seg20Pct == null ? "—" : r.seg20Pct.toFixed(1) + "%") + "｜获利盘 " + (r.wPct == null ? "—" : r.wPct + "%") +
    "｜主力 " + (r.mainFlowYi == null ? "—" : r.mainFlowYi + "亿")));
  L.push("");
  L.push("## 因子证据（要主张「某因子有超额」之前先看这里）");
  const led = (fac.ledger || []).filter(x => /factor|risk|promotion|method/.test(x.kind || ""));
  led.slice(0, 12).forEach(x => L.push("- " + x.id + "｜" + x.grade + "｜" + x.name));
  if (fac.promotion) L.push("- 晋级检验：训练段过四关 " + fac.promotion.tested + " 个 → 留出段通过 " + fac.promotion.promoted + " 个");
  L.push("");
  L.push("## 消息面（并列层，**不进分**）");
  if (!news.count) L.push("- （空）把你的新闻/公告/政策判断按 `POST /api/ai/news` 写入，或用 `ai_news.json` 手工维护");
  else news.items.slice(-Math.min(30, news.count)).forEach(x => L.push("- " + (x.date || "") + " " + x.code + " [" + x.kind + "/" + x.sentiment + "] " + x.title + (x.note ? " —— " + x.note : "")));
  L.push("");
  L.push("## 纪律（别越过）");
  L.push("- 分数只来自记分卡（" + f.scorecard.components.map(c => c.key).join("/") + "）；**消息面是 E0，不许折算成分数改榜**");
  L.push("- 筹码/资金流是标签；「风控结论」讲的是回撤而不是收益");
  L.push("- 提「某因子有超额」前请看 promotion（留出段）与 ledger.grade：**过四关 ≠ 能用**");
  console.log(L.join("\n"));
  process.exit(0);
}

/* ---------- 消息面写入（离线，不需起服务） ----------
 * 给「AI 就在这台机器上」的场景：不用 HTTP/POST/登录，直接把结构化消息写进 ai_news.json。
 * 走的是 ai_api.addNews（同一份实现），所以幂等/kind 归一/纪律都与 HTTP 完全一致。
 * 输入：JSON 字符串或 JSON 文件路径；形如 {"items":[{code,date,kind,title,sentiment,impact,confidence,note}]}，
 *       也接受裸数组 [...items]。 */
if (has("--news")) {
  const src = val("--news", "");
  if (!src) { console.error("[news] --news 需要一个 JSON 字符串或 JSON 文件路径（如 node ai_export.js --news news_today.json）"); process.exit(1); }
  let parsed;
  try {
    const raw = (src.trim()[0] === "[" || src.trim()[0] === "{") ? src : fs.readFileSync(path.resolve(DIR, src), "utf8");
    parsed = JSON.parse(raw);
  } catch (e) { console.error("[news] 解析失败：" + e.message); process.exit(1); }
  const items = Array.isArray(parsed) ? parsed : parsed.items;
  const r = AI.addNews(DATA, items, { by: val("--by", "ai") });
  if (r.error) { console.error("[news] 写入失败：" + r.error); process.exit(1); }
  console.log("[news] 写入 ai_news.json：新增 " + r.added + " 条、跳过(重复/非法) " + r.skipped + " 条、当前共 " + r.total + " 条");
  console.log("[news] " + r.warning);
  process.exit(0);
}

const t0 = Date.now();
const bundle = AI.bundlePayload(DIR, { noBulk: has("--no-bulk") });
const txt = has("--compact") ? JSON.stringify(bundle) : JSON.stringify(bundle, null, 1);
const out = path.join(DIR, OUT);
fs.writeFileSync(out, txt);
const kb = Math.round(Buffer.byteLength(txt) / 1024);
console.log("[ai] → " + out + "（" + kb + " KB，" + Math.round((Date.now() - t0) / 1000) + "s）");
console.log("[ai] 内容：公式 " + bundle.formula.scorecard.components.length + " 组件 | 榜单 短线 " +
  (bundle.picks.short.items || []).length + " / 中线 " + (bundle.picks.mid.items || []).length +
  " 条 | 台账 " + ((bundle.factors.ledger || []).length) + " 条" +
  (bundle.bulk ? " | 全池 " + bundle.bulk.count + " 只 × " + bundle.bulk.columns.length + " 列" : " | （--no-bulk）") +
  " | 消息面 " + bundle.news.count + " 条");
console.log("[ai] 数据日期 " + (bundle.index.data.bars.barsLast || "?") + "，口径 " +
  (bundle.bulk ? bundle.bulk.mode : "—") + "；AI 用法见 ai_api.md");
/* ★ 陈旧快照告警（JSON 路径）：让"产物比快照旧"这件事在生成时就喊出来，
 *   而不是等使用者拿两个文件对照才发现（那次误报就是这么来的）。 */
(function () {
  const sn = bundle.picks && bundle.picks.short && bundle.picks.short.snapshot;
  if (sn && sn.stale) {
    console.log("[ai] ⚠⚠ 陈旧快照：" + sn.note);
    console.log("[ai]     → 若要标签与 market_latest.json 一致，请重跑本脚本（快照已更新）。");
  } else if (sn) {
    console.log("[ai] 快照新鲜度：" + sn.note);
  }
})();
