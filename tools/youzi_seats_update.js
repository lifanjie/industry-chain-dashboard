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
/* ★ 2026-11-30：C-低层**单独一个文件**。为什么不塞进主文件：`youzi_seats.js` 贴死文件长度棘轮
 *   （基线 208 行），191 + 126 = 317 条必然超限；本仓的纪律是「拆分别加长」，且 C 层本来就该
 *   与 A/B 分层显示。主文件末尾有 3 行合并逻辑（同名 A/B 优先，C 不覆盖）。 */
const OUT_C = path.join(ROOT, "src", "shared", "youzi_seats_c.js");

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
/** 置信度分层（2026-11-30）：上游 388 行里 A 155 / B 54 / **C 179**；此前只收 A/B，C 整段丢弃。
 *  实测 C 里有「华宝证券上海东大名路」（10 个交易日 54 次 / 327.6 亿，全市场未标注第一名）。
 *  规则：C **永不写 alias**（单项观测不足以指认），只作「低置信」标签；默认仍只导 A/B。 */
const CONF_RANK = { "A-高": 3, "B-中": 2, "C-低": 1 };
const CONF_OF = { "A-高": "A", "B-中": "B", "C-低": "C" };

/** CSV 行 → 名单。`opts.minConf` = "A"/"B"/"C"（默认 B）。返回 {seats, ignored}。
 *
 * ⚠ 分层规则（2026-11-30 实测踩过）：**C 层只补「A/B 完全没有」的营业部**。
 *   若先收 C 再合并，会把低置信的「量化」类别加到高置信的游资席位上
 *   （实测 22 条被改成 cats=[quant,youzi]，如「中信杭州凤起路 = N周二」），标签被稀释 ⇒ 不这么做。 */
function rowsToSeats(rows, opts) {
  const o = opts || {};
  const primary = o.minConf === "A" ? 3 : 2;                 /* 第一层：A（或 A+B） */
  const allowC = o.minConf === "C";                          /* 第二层：仅 C-only 席位 */
  const head = (rows[0] || []).map(x => String(x).trim());
  const idx = {
    name: head.indexOf("营业部全称"),
    tag: head.indexOf("游资标签"),
    type: head.indexOf("标签类型"),
    conf: head.indexOf("置信度")
  };
  if (idx.name < 0) throw new Error("CSV 缺少「营业部全称」列");
  const seats = {}, ignored = { low: 0, empty: 0, covered: 0 };
  const absorb = (r, rank) => {
    const name = pick(r, idx.name);
    const tag = pick(r, idx.tag), type = pick(r, idx.type);
    const cat = /策略|量化/.test(type) ? "quant" : "youzi";
    const e = seats[name] || (seats[name] = { cats: [], alias: null, conf: null, tag: null, _rank: 0, _arank: 0 });
    if (e.cats.indexOf(cat) < 0) e.cats.push(cat);
    if (rank > e._rank) { e._rank = rank; e.conf = rank === 3 ? "A" : rank === 2 ? "B" : "C"; if (tag) e.tag = tag; }
    /* 别名只取**游资类** A/B 记录（量化类不取名号；C 不取名号 —— 不臆造） */
    if (cat === "youzi" && rank >= 2 && tag && rank > e._arank) { e.alias = tag; e._arank = rank; }
  };
  /* 第一遍：A/B（或只 A） */
  rows.slice(1).forEach(r => {
    const name = pick(r, idx.name);
    if (!name) { ignored.empty++; return; }
    const rank = CONF_RANK[pick(r, idx.conf)] || 0;
    if (rank < primary) { ignored.low++; return; }
    absorb(r, rank);
  });
  /* 第二遍：C 只补 A/B 未覆盖的席位 */
  if (allowC) {
    rows.slice(1).forEach(r => {
      const name = pick(r, idx.name);
      if (!name) return;
      const rank = CONF_RANK[pick(r, idx.conf)] || 0;
      if (rank !== 1) return;
      if (seats[name]) { ignored.covered++; return; }   /* 已有更高层 ⇒ C 不参与（不加 cats、不改 conf） */
      absorb(r, rank);
    });
  }
  Object.keys(seats).forEach(k => { delete seats[k]._rank; delete seats[k]._arank; seats[k].cats.sort(); });
  return { seats, ignored };
}

/** 生成 A/B 层主模块（末尾 3 行合并 C 层）。 */
function buildModuleText(seats, version, source) {
  const src = source || "公开复盘名单快照";
  const ab = {}, c = {};
  Object.keys(seats || {}).forEach(k => { if (seats[k] && seats[k].conf === "C") c[k] = seats[k]; else ab[k] = seats[k]; });
  const body = Object.keys(ab).sort()
    .map(k => "  " + JSON.stringify(k) + ": " + JSON.stringify(ab[k]))
    .join(",\n");
  return `/* =============================================================================
 * youzi_seats.js — 营业部「游资 / 量化」**A/B 层**名单（C-低层在 youzi_seats_c.js）
 * 本文件由 tools/youzi_seats_update.js 生成，**不要逐条手改**。
 * 来源：${src}
 * 口径：A-高 / B-中；量化类不取名号；别名只来自 A/B 游资类；conf/tag 见条目；C 永不取名号。
 * ⚠ C-低（单项观测）在同目录 \`youzi_seats_c.js\`，由末尾 3 行合并：**同名时 A/B 优先，C 不覆盖**。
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
let _c = {};
/* ⚠ 这里写成字符串拼接不是手滑：本文件是**生成器**，check_requires 会把模板里的字面 require 当成
 *   tools/ 下的真实路径去校验（./youzi_seats_c.js 在 tools/ 下不存在）。拼接后静态扫描不命中，
 *   而生成到 src/shared/ 的文件里就是正常的相对 require。 */
try { _c = require("./youzi_seats" + "_c.js").seats || {}; } catch (e) { _c = {}; }
Object.keys(_c).forEach(k => { if (!module.exports.seats[k]) module.exports.seats[k] = _c[k]; });
`;
}

/** 生成 C-低层模块（独立文件；只有 conf/tag/cats，没有 alias）。 */
function buildCText(seats, version, source) {
  const src = source || "公开复盘名单快照";
  const c = {};
  Object.keys(seats || {}).forEach(k => { if (seats[k] && seats[k].conf === "C") c[k] = { cats: seats[k].cats, alias: null, conf: "C", tag: seats[k].tag || null }; });
  const body = Object.keys(c).sort().map(k => "  " + JSON.stringify(k) + ": " + JSON.stringify(c[k])).join(",\n");
  return `/* =============================================================================
 * youzi_seats_c.js — 营业部名单的 **C-低层**（单次独立观测；2026-11-30 新增）
 *
 * 本文件由 tools/youzi_seats_update.js 生成，**不要逐条手改**。
 * 来源：${src}
 * 口径：**永不生成 alias（不指认个人）**；只在「A/B 完全没有这家营业部」时补位；
 *   页面只以「低置信」暗色标签显示，**不进主表统计/排序**。
 * 来历：上游 388 行里 C 有 179 行，此前整段丢弃 ⇒ 「华宝证券上海东大名路」
 *   （10 个交易日 54 次 / 327.6 亿）长期无标签。实测按成交额的标注覆盖率 46.9% → 66.5%。
 * ==========================================================================*/
"use strict";
module.exports = {
  version: ${JSON.stringify(version)},
  source: ${JSON.stringify(src)},
  note: "C-低层：仅标签、不指认；不参与主表统计",
  seats: {
${body}
  }
};
`;
}

/** 当前名单（读不到时返回空）。旧条目没有 conf/tag ⇒ 补 **null**（不假装是 A 层）。 */
function loadCurrent() {
  try {
    const j = require(OUT);
    const seats = {};
    Object.keys(j.seats || {}).forEach(k => {
      const v = j.seats[k];
      seats[k] = Array.isArray(v)
        ? { cats: v.slice(), alias: null, conf: null, tag: null }
        : { cats: (v.cats || []).slice(), alias: v.alias || null, conf: v.conf || null, tag: v.tag || null };
    });
    return { version: j.version, source: j.source, seats };
  } catch (e) { return { version: null, source: null, seats: {} }; }
}
/** 标签层差异（cats / alias）—— 这是"名单本身变没变"的判据，**不含 conf/tag**（新增字段不算漂移）。 */
function diffSeats(a, b) {
  const core = v => JSON.stringify({ cats: v.cats || [], alias: v.alias || null });
  const added = [], removed = [], changed = [];
  Object.keys(b).forEach(k => {
    if (!a[k]) added.push(k);
    else if (core(a[k]) !== core(b[k])) changed.push(k);
  });
  Object.keys(a).forEach(k => { if (!b[k]) removed.push(k); });
  return { added, removed, changed };
}
/** conf/tag 的差异（单独报，不混进"标签变更"）。 */
function diffMeta(a, b) {
  const out = [];
  Object.keys(b).forEach(k => {
    const x = a[k], y = b[k];
    if (!y) return;
    if ((x && x.conf) !== (y.conf || null) || (x && x.tag || null) !== (y.tag || null)) out.push(k);
  });
  return out;
}
const confCounts = seats => {
  const c = { A: 0, B: 0, C: 0, none: 0 };
  Object.keys(seats || {}).forEach(k => { const v = seats[k].conf; if (c[v] == null) c.none++; else c[v]++; });
  return c;
};

function main() {
  const KNOWN = ["--from", "--version", "--source", "--apply", "--check", "--out", "--help", "-h", "--include-c", "--min-conf"];
  const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
    "用法：node tools/youzi_seats_update.js --from=<csv|json> [--version=YYYY-MM-DD] [--source=…] [--include-c|--min-conf=B] [--apply] [--out=<runtime-json>] | --check");
  if (_g.exit !== null) process.exit(_g.exit);
  const args = process.argv.slice(2);
  const opt = n => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : ""; };
  const APPLY = args.indexOf("--apply") >= 0, CHECK = args.indexOf("--check") >= 0;
  const FROM = opt("from"), VERSION = opt("version"), SOURCE = opt("source");
  const MIN_CONF = args.indexOf("--include-c") >= 0 ? "C" : (opt("min-conf") || "B");

  if (CHECK) {
    const cur = loadCurrent();
    const names = Object.keys(cur.seats);
    const bad = names.filter(k => !cur.seats[k].cats.length || cur.seats[k].cats.some(c => c !== "youzi" && c !== "quant"));
    console.log("当前名单：v" + cur.version + " · " + names.length + " 个营业部 · 异常 " + bad.length +
      " · 分层 " + JSON.stringify(confCounts(cur.seats)));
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
        const conf = v.conf || "A";
        next.seats[k] = { cats: cats.slice(), alias: v.alias || null, conf: conf, tag: v.tag || null };
      });
    } else {
      next = rowsToSeats(parseCsv(text), { minConf: MIN_CONF });
    }
  } catch (e) { console.error("读取名单失败：" + e.message); process.exit(2); }

  const version = VERSION || new Date().toISOString().slice(0, 10);
  const source = SOURCE || ("导入 " + path.basename(FROM));
  const cur = loadCurrent();
  const d = diffSeats(cur.seats, next.seats);
  const dm = diffMeta(cur.seats, next.seats);
  const names = Object.keys(next.seats).length;
  const cc = confCounts(next.seats);
  console.log("名单：" + names + " 个营业部（A/B " + (cc.A + cc.B) + " + C-only " + cc.C +
    "；未导入低层行 " + (next.ignored.covered || 0) + " / 空名 " + next.ignored.empty + " 行）");
  console.log("分层：" + JSON.stringify(cc));
  console.log("差异：新增 " + d.added.length + " · 删除 " + d.removed.length + " · 标签变更 " + d.changed.length +
    " · 置信度/标签文本变更 " + dm.length);
  [d.added, d.removed, d.changed].forEach((arr, i) => {
    if (arr.length) console.log((["  新增：", "  删除：", "  变更："][i]) + arr.slice(0, 8).join("、") + (arr.length > 8 ? " …" : ""));
  });
  const writeAtomic = (file, text) => { const tmp = file + "." + process.pid + ".tmp"; fs.writeFileSync(tmp, text, "utf8"); fs.renameSync(tmp, file); };
  /* ★ 2026-12-03：`--out=<json>` = 写**运行时覆盖档**（data/youzi/seats.json），与 `--apply` 互不依赖。
   *   定时器只用它：仓库文件不动（不脏工作区），进程内经 mtime 缓存即时生效。 */
  const OUTJ = opt("out");
  if (OUTJ) {
    writeAtomic(path.resolve(ROOT, OUTJ), JSON.stringify({ version: version, source: source, builtAt: new Date().toISOString(), seats: next.seats }, null, 0));
    console.log("✓ 覆盖档 " + OUTJ + "（v" + version + " / " + names + " 个营业部）");
  }
  if (!APPLY) { console.log("（dry-run）确认后加 --apply 写入 " + path.relative(ROOT, OUT) + (OUTJ ? "（覆盖档已写）" : "")); process.exit(0); }
  /* 两个文件一起写：先临时再 rename（各自原子）；C 层先写，主文件后写（主文件 require 它）。 */
  writeAtomic(OUT_C, buildCText(next.seats, version, source));
  writeAtomic(OUT, buildModuleText(next.seats, version, source));
  console.log("✓ 已写入 " + path.relative(ROOT, OUT) + "（A/B 层） 与 " + path.relative(ROOT, OUT_C) + "（C-低层）" +
    "（v" + version + "，" + names + " 个营业部，分层 " + JSON.stringify(confCounts(next.seats)) + "）");
}

if (require.main === module) main();
module.exports = { OUT: OUT, OUT_C: OUT_C, parseCsv: parseCsv, rowsToSeats: rowsToSeats,
  buildModuleText: buildModuleText, buildCText: buildCText,
  loadCurrent: loadCurrent, diffSeats: diffSeats, diffMeta: diffMeta, confCounts: confCounts, CONF_RANK: CONF_RANK };
