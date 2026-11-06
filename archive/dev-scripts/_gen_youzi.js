"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const csv = fs.readFileSync(path.join(ROOT, "archive/dev-out/_youzi_seats.csv"), "utf8").replace(/^\uFEFF/, "");
const rows = csv.split(/\r?\n/).filter(Boolean).slice(1).map(l => l.split(","));
const by = {};
rows.filter(r => r[19] === "A-高" || r[19] === "B-中").forEach(r => {
  const name = String(r[6] || "").trim();
  if (!name) return;
  (by[name] = by[name] || []).push(/策略|量化/.test(r[1]) ? "quant" : "youzi");
});
const seats = {};
Object.keys(by).sort().forEach(k => {
  const a = [];
  if (by[k].includes("youzi")) a.push("youzi");
  if (by[k].includes("quant")) a.push("quant");
  seats[k] = a;
});
const src = "https://github.com/quantskills/skill-b7-lhb-monitor (seat-label-collection-2026-06-24)";
const header = `/* =============================================================================
 * youzi_seats.js — 营业部「游资 / 量化」标签的**公开复盘名单快照**（2026-06-24）
 *
 * 为什么需要它：东财席位接口只有 OPERATEDEPT_NAME/CODE，**没有游资标签**。
 * 本文件是一份**冻结的公开名单**（社区复盘整理，GPL-3.0-only），只做**精确全名匹配**，
 * 未命中一律不标；只展示「游资 / 量化」类别，不展示个人别名、不做指认。
 *
 * 口径：
 *   · 来源：${src}
 *   · 只收置信度 A-高 / B-中 的记录；同名多标签 ⇒ cats 里并列；
 *   · 名称做空白归一化后**全等**才命中（不做子串/模糊匹配，避免误标同城其他营业部）。
 * ⚠ 名单会随时间变动；更新时整份替换并同步 version，不要逐条手改。
 * ==========================================================================*/
"use strict";
module.exports = {
  version: "2026-06-24",
  source: ${JSON.stringify(src)},
  note: "公开复盘名单，仅标签、不指认；未命中不标",
  seats: ${JSON.stringify(seats, null, 2)}
};
`;
const out = path.join(ROOT, "src/shared/youzi_seats.js");
fs.writeFileSync(out, header, "utf8");
console.log("names", Object.keys(seats).length, "bytes", Buffer.byteLength(header));
