#!/usr/bin/env node
/* =============================================================================
 * tools/youzi_seats_update.js — 更新「营业部游资/量化名单」的唯一入口（2026-11-07）
 *
 * 名单是**冻结的公开复盘快照**（src/shared/youzi_seats.js），不是接口字段。更新流程：
 *   ① 从公开名单导出 CSV（表头至少含：营业部全称 / 游资标签 / 标签类型 / 置信度）；
 *   ② 先 dry-run 看 diff：node tools/youzi_seats_update.js --from=名单.csv
 *   ③ 确认后写入：      node tools/youzi_seats_update.js --from=名单.csv --version=2026-11-07 --apply
 *   ④ 复核：            node tools/youzi_seats_update.js --check
 *
 * 口径（与页面一致）：
 *   · 只收置信度 A-高 / B-中；「策略/量化集群」→ quant，其余 → youzi；
 *   · `alias` 只取**游资类**标签里置信度最高的一条（如「章盟主」），量化类不取别名；
 *   · 名称去空白；同名的多条记录合并 cats；不臆造、不补全未命中的席位。
 *   · 写入是原子的（.tmp + rename）；不写 data/、不联网。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "src", "shared", "youzi_seats.js");

/** 最简 CSV 解析（支持引号、引号内逗号/换行、BOM）；不是通用 CSV 库。 */
function parseCsv(text) {
  const s = String(text || "").replace(/^\uFEFF/, "");
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ""));
}
const pick = (row, idx) => idx >= 0 ? String(row[idx] == null ? "" : row[idx]).trim() : "";

/** CSV 行 → 名单。只收 A/B 置信度；返回 {seats, ignored}。 */
function rowsToSeats(rows) {
  const head = (rows[0] || []).map(x => String(x).trim());
  const idx = {
    name: head.indexOf("营业部全称"),
    tag: head.indexOf("游资标签"),
    type: head.indexOf("标签类型"),
    conf: head.indexOf("置信度")
  };
  if (idx.name < 0) throw new Error("CSV 缺少「营业部全称」列");
  const seats = {}, ignored = { low: 0, empty: 0 };
  rows.slice(1).forEach(r => {
    const name = pick(r, idx.name);
    if (!name) { ignored.empty++; return; }
    const conf = pick(r, idx.conf);
    if (conf !== "A-高" && conf !== "B-中") { ignored.low++; return; }
    const tag = pick(r, idx.tag), type = pick(r, idx.type);
    const cat = /策略|量化/.test(type) ? "quant" : "youzi";
    const rank = conf === "A-高" ? 2 : 1;
    const e = seats[name] || (seats[name] = { cats: [], alias: null, _rank: 0 });
    if (e.cats.indexOf(cat) < 0) e.cats.push(cat);
    if (cat === "youzi" && tag && rank > e._rank) { e.alias = tag; e._rank = rank; }
  });
  Object.keys(seats).forEach(k => { delete seats[k]._rank; seats[k].cats.sort(); });
  return { seats, ignored };
}

/** 生成与现有 src/shared/youzi_seats.js 同形的模块文本。 */
function buildModuleText(seats, version, source) {
  const src = source || "公开复盘名单快照";
  const body = Object.keys(seats).sort()
    .map(k => "  " + JSON.stringify(k) + ": " + JSON.stringify(seats[k]))
    .join(",\n");
  return `/* =============================================================================
 * youzi_seats.js — 营业部「游资 / 量化」标签的**公开复盘名单快照**（${version}）
 *
 * 本文件由 tools/youzi_seats_update.js 生成，**不要逐条手改**。
 * 来源：${src}
 * 口径：只收 A-高 / B-中；量化类不取别名；游资类别名取置信度最高的一条；未命中不标。
 * ⚠ 公开复盘名单，仅标签、不指认；名单会随时间变动，更新时整份替换并同步 version。
 * ==========================================================================*/
"use strict";
module.exports = {
  version: ${JSON.stringify(version)},
  source: ${JSON.stringify(src)},
  note: "公开复盘名单，仅标签、不指认；未命中不标",
  seats: {
${body}
  }
};
`;
}

/** 当前名单（读不到时返回空）。 */
function loadCurrent() {
  try {
    const j = require(OUT);
    const seats = {};
    Object.keys(j.seats || {}).forEach(k => {
      const v = j.seats[k];
      seats[k] = Array.isArray(v)
        ? { cats: v.slice(), alias: null }
        : { cats: (v.cats || []).slice(), alias: v.alias || null };
    });
    return { version: j.version, source: j.source, seats };
  } catch (e) { return { version: null, source: null, seats: {} }; }
}
function diffSeats(a, b) {
  const added = [], removed = [], changed = [];
  Object.keys(b).forEach(k => {
    if (!a[k]) added.push(k);
    else if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) changed.push(k);
  });
  Object.keys(a).forEach(k => { if (!b[k]) removed.push(k); });
  return { added, removed, changed };
}

function main() {
  const KNOWN = ["--from", "--version", "--source", "--apply", "--check", "--help", "-h"];
  const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
    "用法：node tools/youzi_seats_update.js --from=<csv|json> [--version=YYYY-MM-DD] [--source=…] [--apply] | --check");
  if (_g.exit !== null) process.exit(_g.exit);
  const args = process.argv.slice(2);
  const opt = n => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : ""; };
  const APPLY = args.indexOf("--apply") >= 0, CHECK = args.indexOf("--check") >= 0;
  const FROM = opt("from"), VERSION = opt("version"), SOURCE = opt("source");

  if (CHECK) {
    const cur = loadCurrent();
    const names = Object.keys(cur.seats);
    const bad = names.filter(k => !cur.seats[k].cats.length || cur.seats[k].cats.some(c => c !== "youzi" && c !== "quant"));
    console.log("当前名单：v" + cur.version + " · " + names.length + " 个营业部 · 异常 " + bad.length);
    console.log("来源：" + (cur.source || "—"));
    if (!names.length || bad.length) process.exit(1);
    process.exit(0);
  }

  if (!FROM) { console.error("缺少 --from=<csv|json>（或 --check）"); process.exit(2); }
  let next;
  try {
    const text = fs.readFileSync(path.resolve(ROOT, FROM), "utf8");
    if (/\.json$/i.test(FROM)) {
      const j = JSON.parse(text);
      next = { seats: {}, ignored: { low: 0, empty: 0 } };
      Object.keys(j.seats || j || {}).forEach(k => {
        const v = j.seats ? j.seats[k] : j[k];
        const cats = Array.isArray(v) ? v : (v.cats || []);
        if (!Array.isArray(cats) || !cats.length || cats.some(c => c !== "youzi" && c !== "quant")) {
          throw new Error("条目「" + k + "」的 cats 必须是 youzi/quant 数组");
        }
        next.seats[k] = { cats: cats.slice(), alias: (v.alias || null) };
      });
    } else {
      next = rowsToSeats(parseCsv(text));
    }
  } catch (e) { console.error("读取名单失败：" + e.message); process.exit(2); }

  const version = VERSION || new Date().toISOString().slice(0, 10);
  const source = SOURCE || ("导入 " + path.basename(FROM));
  const cur = loadCurrent();
  const d = diffSeats(cur.seats, next.seats);
  const names = Object.keys(next.seats).length;
  console.log("名单：" + names + " 个营业部（忽略低置信 " + next.ignored.low + " 行 / 空名 " + next.ignored.empty + " 行）");
  console.log("差异：新增 " + d.added.length + " · 删除 " + d.removed.length + " · 变更 " + d.changed.length);
  [d.added, d.removed, d.changed].forEach((arr, i) => {
    if (arr.length) console.log((["  新增：", "  删除：", "  变更："][i]) + arr.slice(0, 8).join("、") + (arr.length > 8 ? " …" : ""));
  });
  if (!APPLY) { console.log("（dry-run）确认后加 --apply 写入 " + path.relative(ROOT, OUT)); process.exit(0); }
  const text = buildModuleText(next.seats, version, source);
  const tmp = OUT + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, OUT);
  console.log("✓ 已写入 " + path.relative(ROOT, OUT) + "（v" + version + "，" + names + " 个营业部）");
}

if (require.main === module) main();
module.exports = { OUT: OUT, parseCsv: parseCsv, rowsToSeats: rowsToSeats, buildModuleText: buildModuleText,
  loadCurrent: loadCurrent, diffSeats: diffSeats };
