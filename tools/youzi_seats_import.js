#!/usr/bin/env node
/* =============================================================================
 * tools/youzi_seats_import.js — 把上游「席位标签库」转成 `youzi_seats_update.js` 要的 CSV（2026-12-03）
 *
 * 为什么要有它：上游项目（quantskills/skill-b7-lhb-monitor，GPL-3.0）给的是 `seat_yyb_map.json`
 *   （营业部全称 → {alias/本尊, conf, cats/帮派…}），而本仓的更新器只吃 CSV。手工整理 300+ 行容易出错，
 *   所以给一个**零依赖、纯离线**的转换器：读 JSON/CSV，写标准 CSV（表头固定）。
 *
 * 用法：
 *   node tools/youzi_seats_import.js --from=seat_yyb_map.json --out=data/youzi/incoming/seats.csv
 *   node tools/youzi_seats_import.js --from=已导出.csv --out=... --json     # 已是 CSV 就只做列名规范化
 *   # 之后（先 dry-run 看 diff，再写）：
 *   node tools/youzi_seats_update.js --from=data/youzi/incoming/seats.csv
 *   node tools/youzi_seats_update.js --from=data/youzi/incoming/seats.csv --version=2026-12-03 --apply
 *   node tools/youzi_seats_update.js --check
 *
 * 口径（与 `youzi_seats_update.js` 完全一致）：
 *   · 置信度只认 A-高 / B-中 / C-低（"A"/"B"/"C" 自动补全）；
 *   · 标签类型含 策略|量化 ⇒ 量化类，其余 ⇒ 游资类；
 *   · 游资标签（alias）只从 A/B 的游资类取；量化类与 C 层不取名号（不臆造）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");

const HEAD = ["营业部全称", "游资标签", "标签类型", "置信度"];
const CONF = { "A": "A-高", "A-高": "A-高", "B": "B-中", "B-中": "B-中", "C": "C-低", "C-低": "C-低" };
const csvCell = v => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? "\"" + s.replace(/"/g, "\"\"") + "\"" : s; };
const confOf = c => CONF[String(c || "").trim()] || "C-低";
const typeOf = t => (/策略|量化|quant/.test(String(t || "")) ? "策略/量化集群" : "游资");

/** 一行 → {name, tag, type, conf}。兼容 `{营业部全称: {alias, conf, cats}}` 与 `[{name, alias, conf}]`。 */
function rowOf(name, v) {
  if (!name) return null;
  if (typeof v === "string") return { name: name, tag: v, type: "游资", conf: "B-中" };
  const o = v || {};
  const conf = confOf(o.conf || o.confidence);
  const cats = Array.isArray(o.cats) ? o.cats.join(",") : String(o.cats || o.type || o.gang || "");
  const isQuant = /策略|量化|quant/.test(cats);
  const tag = (!isQuant && conf !== "C-低") ? (o.alias || o.name_alias || o.tag || "") : "";
  return { name: name, tag: tag, type: typeOf(cats), conf: conf };
}

/** JSON 对象/数组 → 行数组。`{seats:{...}}` 或裸 map 或数组都支持。 */
function toRows(j) {
  if (Array.isArray(j)) return j.map(x => rowOf((x || {}).name || (x || {}).营业部全称, x)).filter(Boolean);
  const src = (j && (j.seats || j.seat_yyb_map || j.data)) || j || {};
  return Object.keys(src).map(k => rowOf(k, src[k])).filter(Boolean);
}

function toCsv(rows) {
  return HEAD.join(",") + "\n" + rows.map(r => [r.name, r.tag, r.type, r.conf].map(csvCell).join(",")).join("\n") + "\n";
}

if (require.main === module) {
  const KNOWN = ["--from", "--out", "--json", "--help", "-h"];
  const g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/youzi_seats_import.js --from=<seat_yyb_map.json|csv> [--out=<csv>] [--json]");
  if (g.exit !== null) process.exit(g.exit);
  const args = process.argv.slice(2), opt = n => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : ""; };
  const from = path.resolve(opt("from") || "");
  if (!from || !fs.existsSync(from)) { console.error("✗ 缺 --from=<存在的文件>"); process.exit(2); }
  const text = fs.readFileSync(from, "utf8");
  let rows;
  if (/\.csv$/i.test(from)) {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
    const head = lines[0].split(",").map(x => x.trim());
    const ix = { name: head.indexOf("营业部全称"), tag: head.indexOf("游资标签"), type: head.indexOf("标签类型"), conf: head.indexOf("置信度") };
    if (ix.name < 0) { console.error("✗ CSV 缺「营业部全称」列"); process.exit(2); }
    rows = lines.slice(1).map(l => { const c = l.split(","); return { name: (c[ix.name] || "").trim(), tag: (c[ix.tag] || "").trim(), type: typeOf(c[ix.type]), conf: confOf(c[ix.conf]) }; }).filter(r => r.name);
  } else {
    rows = toRows(JSON.parse(text));
  }
  const csv = toCsv(rows);
  const out = opt("out");
  if (out) { const p = path.resolve(out); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, csv, "utf8"); }
  if (args.indexOf("--json") >= 0) console.log(JSON.stringify({ from: from, rows: rows.length, out: out || null, head: HEAD }, null, 1));
  else if (out) console.log("✓ " + rows.length + " 行 → " + out + "（下一步：node tools/youzi_seats_update.js --from=" + out + "）");
  else console.log(csv);
}

module.exports = { toRows: toRows, toCsv: toCsv, rowOf: rowOf, confOf: confOf, typeOf: typeOf, HEAD: HEAD };
