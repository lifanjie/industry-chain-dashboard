#!/usr/bin/env node
"use strict";
/* =============================================================================
 * scripts/archive_roadmap.js — 逐轮日志按季归档（P3）
 *
 * 问题：`docs/roadmap.md` 已经 514 KB / 6700+ 行，而 AGENTS §6 明确写着"不要整体读"。
 * 一份"只能靠 grep 定位"的日志虽然还能用，但每次改动都要在 500KB 里翻 —— 检索成本本身就是负担。
 *
 * 做法（保守版，不重排、不重写）：
 *   · 只把**已经过去的季度**的整节搬进 `docs/roadmap/<年>-Q<季>.md`，节内文字逐字节照搬；
 *   · `roadmap.md` 顶部自动生成"归档索引"（哪一份归档收了哪些节、多大），当前季度仍留在原处、继续只追加；
 *   · **幂等**：再跑一次只会搬"新过期"的节，不会重复搬。
 *
 * 为什么按"文件里出现的最晚日期"判当前季度，而不是系统时钟：本仓的历史是外部给定的
 * （文档里最新一轮 = 2026-09-25），用系统时钟会在换机器/补跑时把"当前季度"判错、把还在用的内容搬走。
 *
 * 用法：
 *   node scripts/archive_roadmap.js              # dry-run：打印将搬哪些节
 *   node scripts/archive_roadmap.js --apply      # 执行
 *   node scripts/archive_roadmap.js --keep=15 [--apply]         # 只留最近 15 节（"季度都挤在一个文件里"时的实际开关）
 *   node scripts/archive_roadmap.js --quarter=2026-Q3           # 指定"当前季度"（默认取最晚日期所在季度）
 *   node scripts/archive_roadmap.js --max-lines=2500 …          # 单个归档文件的行数上限（默认 2500；0=不限），超了另起分片
 *   node scripts/archive_roadmap.js --rebalance [--apply]       # 把**已超限**的分片按整节重新分配（节内逐字节照搬）
 *   node scripts/archive_roadmap.js --keep-quarters=4 [--apply] # 保留期：只留最近 4 季，更早的**移出** → backups/roadmap-archive/（只移不删）
 *   node scripts/archive_roadmap.js --no-park-gzip              # 停车区保留原始 .md（默认会把停车区的 .md 压成 .md.gz：内容一字不丢、实测 2.30x）
 * ==========================================================================*/
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { execFileSync } = require("child_process");
/** ★ N224：切节/`keepAlways` 的**唯一实现**在 `scripts/roadmap_sections.js`（纯模块，`constraints` 的门也用它算
 *   "该留几节"）—— 此前主流程自己内联抄了一份 `^## ` 切法、`splitSections()` 又有一份。
 *   ⚠ 必须**在第一次用到之前** require（本文件是线性顶层代码，`const` 解构晚一行就是 TDZ：实测踩过）。 */
const { splitSections, markKeepAlways, sectionsByKeep } = require("./roadmap_sections.js");
const ROOT = path.resolve(__dirname, "..");
/* ★ N246：**入参闸门（共享唯一实现）** —— 放在**任何搬动之前**（`--apply` 是"真搬"）：`--help` 退 0、未知标志退 2。
 *   白名单**宁松勿严**：本文件里出现过的标志全认（漏一个真标志 = 一条归档工作流被闸门挡死）。 */
const KNOWN = ["--apply", "--keep", "--quarter", "--max-lines", "--rebalance", "--keep-quarters", "--no-park-gzip",
  "--list-park", "--git-dir", "--only", "--roadmap-max-quarters", "--help", "-h"];
{ const g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node scripts/archive_roadmap.js [--keep=N] [--apply] | [--rebalance --apply] | [--keep-quarters=4 --apply] | [--list-park]（默认 dry-run）"); if (g.exit !== null) process.exit(g.exit); }
const DOC = path.join(ROOT, "docs", "roadmap.md");
const OUTDIR = path.join(ROOT, "docs", "roadmap");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* 停车区（`backups/roadmap-archive/`）= 保留期的**移出终点**。
 * ⚠ 「停车区在哪」「什么算一个停着的季度文件」的**定义只放这里**：其它脚本（如 `scripts/cleanup.js`）
 *   要用就问 `--list-park`，不要各抄一份正则 —— 抄副本正是本仓反复踩过的漂移源。 */
const ARCHIVE_PARK = path.join(ROOT, "backups", "roadmap-archive");
const QUARTER_FILE = /^\d{4}-Q\d(?:-\d+)?\.md$/;                 /* 2026-Q3.md / 2026-Q3-2.md */
const PARK_GZ = /^\d{4}-Q\d(?:-\d+)?\.md\.gz$/;                  /* 压缩后的同形名 */
/* ---------- git 可回取性（M1：判"移走 / 删掉之后还能不能拿回来"）----------
 * 停车区与归档区**同名**（`2025-Q1.md` 原本就是 `docs/roadmap/2025-Q1.md`），判据 = 
 * 「`HEAD:docs/roadmap/<同名>` 这个 blob 存在，且**逐字节等于**本地这份」。
 * ⚠ 必须比**内容**而不是比"路径存在"：文件改过没提交时路径在、内容却不是这一份 —— 删了照样丢。
 * 压缩过的 `.gz` 要**先解压再比**（git 里存的是压缩前的正文）。 */
function gitAvailable() {
  try { execFileSync("git", ["rev-parse", "--git-dir"], { cwd: ROOT, stdio: "ignore" }); return true; } catch (e) { return false; }
}
function localContent(f) {
  const full = path.join(ARCHIVE_PARK, f);
  const raw = fs.readFileSync(full);
  return /\.gz$/.test(f) ? zlib.gunzipSync(raw) : raw;
}
function inGit(baseName, buf) {
  try {
    return execFileSync("git", ["cat-file", "blob", "HEAD:docs/roadmap/" + baseName], { cwd: ROOT, maxBuffer: 1 << 28 }).equals(buf);
  } catch (e) { return false; }
}
/** 某季度「结束至今多少天」—— 按**季度**算而不是文件 mtime：
 *  mtime 会被"压缩"刷新（压完就成今天了），拿它当年龄会让旧季度永远不到期。 */
function quarterEndedDaysAgo(q) {
  const m = /^(\d{4})-Q(\d)$/.exec(q || "");
  if (!m) return null;
  const end = Date.UTC(Number(m[1]), Number(m[2]) * 3, 0);        /* 该季最后一天 23:59:59Z 之前 */
  return Math.floor((Date.now() - end) / 86400000);
}
function parkEntries() {
  if (!fs.existsSync(ARCHIVE_PARK)) return { all: [], md: [], gz: [], stray: [] };
  const all = fs.readdirSync(ARCHIVE_PARK).sort();
  return { all: all, md: all.filter(f => QUARTER_FILE.test(f)), gz: all.filter(f => PARK_GZ.test(f)),
    stray: all.filter(f => !QUARTER_FILE.test(f) && !PARK_GZ.test(f)) };
}
/* `--list-park`：**只输出停车区清单（JSON）** —— 不读 `roadmap.md`、不落盘、不做任何别的事。
 * 给 `scripts/cleanup.js` 这类消费方用（顺带修掉老的 `parkEntries()` 返回值不一致问题）。 */
if (process.argv.indexOf("--list-park") >= 0) {
  const p = parkEntries(), psz = f => fs.statSync(path.join(ARCHIVE_PARK, f)).size;
  const psum = a => a.reduce((s, f) => s + psz(f), 0);
  const gitOn = fs.existsSync(ARCHIVE_PARK) ? gitAvailable() : false;
  /* 每个文件一条：季度 / 体量 / **结束至今多少天** / **内容能否从 git 逐字节取回** ——
   * 消费方（`cleanup.js` 的 `--only=park`）据此决定能不能真删，不自己再算一遍。 */
  const items = p.md.concat(p.gz).map(f => {
    const base = f.replace(/\.gz$/, "");
    const q = quarterOf(base);
    let ok = false;
    try { ok = gitOn && inGit(base, localContent(f)); } catch (e) { ok = false; }
    return { f: f, quarter: q, gz: /\.gz$/.test(f), bytes: psz(f), endedDaysAgo: quarterEndedDaysAgo(q), inGit: ok };
  });
  console.log(JSON.stringify({
    dir: "backups/roadmap-archive", exists: fs.existsSync(ARCHIVE_PARK),
    all: p.all, md: p.md, gz: p.gz, stray: p.stray, mdBytes: psum(p.md), gzBytes: psum(p.gz),
    mdGzForecast: p.md.reduce((s, f) => s + zlib.gzipSync(fs.readFileSync(path.join(ARCHIVE_PARK, f)), { level: 9 }).length, 0),
    quarters: [...new Set(p.md.concat(p.gz).map(f => quarterOf(f.replace(/\.gz$/, ""))))].sort(),
    oldest: p.all.length ? new Date(Math.min.apply(null, p.all.map(f => fs.statSync(path.join(ARCHIVE_PARK, f)).mtimeMs))).toISOString().slice(0, 10) : null,
    gitAvailable: gitOn, gitRev: gitOn ? "HEAD" : null, items: items
  }, null, 2));
  process.exit(0);
}

const text = fs.readFileSync(DOC, "utf8");
const lines = text.split("\n");

/* ---------- 切节：`## ` 开头的是节边界；第一行之前的内容是前言 ----------
 *   ★ N224：切节与"该留几节"的规则搬进 `scripts/roadmap_sections.js`（纯模块）—— 本文件是线性脚本，
 *   `require` 它就会把整理流程跑起来，而 `scripts/constraints.js` 的门**也要**算同一个数。 */
const HEADS = [];
lines.forEach((l, i) => { if (/^##\s/.test(l)) HEADS.push(i); });
if (!HEADS.length) { console.log("没有找到任何 `## ` 小节，什么都没做"); process.exit(0); }

const sections = splitSections(lines);
/* 没有日期的节：按"从前往后最近的一个日期"归属（**只追加**日志的天然属性 —— 日期单调）；
 * 文件开头那种"结论先行/摘要"节打 `keepAlways`（搬不走）。规则**唯一实现**见 `scripts/roadmap_sections.js`。 */
markKeepAlways(sections);
const preamble = lines.slice(0, HEADS[0]);

const qOf = d => { if (!d) return null; const [y, m] = d.split("-").map(Number); return y + "-Q" + Math.ceil(m / 3); };
const dates = sections.map(s => s.date).filter(Boolean).sort();
const latest = dates[dates.length - 1] || new Date().toISOString().slice(0, 10);
const argQ = (process.argv.find(a => a.indexOf("--quarter=") === 0) || "").slice(10);
const KEEP = Number((process.argv.find(a => a.indexOf("--keep=") === 0) || "--keep=0").slice(7));
const currentQ = argQ || qOf(latest);
console.log("roadmap.md：" + lines.length + " 行 / " + sections.length + " 节；最新日期 " + latest + " ⇒ 当前季度 " + currentQ +
  (KEEP ? "；另保留最近 " + KEEP + " 节" : ""));

/* 归档判据（两条取并集，都是显式规则，不猜）：
 *   ① 日期落在当前季度之前；
 *   ② 给定了 `--keep=N` 时，除最近 N 节之外的全部 —— 用于"整个季度都挤在一个文件里"的情况
 *      （实测：6872 行 / 127 节全在 2026-Q3，光靠季度规则一条都搬不动）。
 *   ⚠ ★ N382：`N` 数的是**搬得动的**节（`sectionsByKeep()`，与门给的 `adviseKeep()` **同一口径**）——
 *     文件开头那些搬不走的"结论先行/摘要"节**不占名额**。旧写法按**全部**节数减 N，
 *     于是门建议的 N 会被那些节吃掉，命令**一节都搬不动**（2026-10-03 实测踩过，见 roadmap_sections.js）。 */
const old = (KEEP
  ? sectionsByKeep(sections, KEEP)
  : sections.filter(s => qOf(s.date) && qOf(s.date) < currentQ)
).filter(s => !s.keepAlways);
const keep = sections.filter(s => old.indexOf(s) < 0);
if (!old.length) console.log("没有需要归档的节（都在 " + currentQ + " 内）—— 仍会**重算归档索引**（索引曾因此停在旧数字，见下）");

const byQ = {};
old.forEach(s => { const q = qOf(s.date) || "unknown"; (byQ[q] = byQ[q] || []).push(s); });
/* ⚠ ★ N251：计划行（「将归档 N 节 → … 」）**不在这里印** —— 它要报**真实的落位目标与行数**，
 *   而那要等分片助手（`shardName`/`planShards`/`describeShards`）定义之后才能算。见下面那一块。 */

/* =============================================================================
 * 分片（`--max-lines`）—— 归档区自己也会长成胖子
 *   实测 2026-09-26：`--keep=15` 之后主文件 1185 行，而归档区 `2026-Q3.md` **9987 行 / 784.6KB**
 *   （主文件的 12 倍）——「把主文件瘦下来」只是把胖搬了个地方。
 *   规则：
 *     · `--max-lines=N`（默认 **2500**，`0` = 不限）：某个归档文件装不下新节时，**另起一个分片**
 *       `2026-Q3-2.md`、`-3`…；**已有的分片一律不改写**（归档区只搬不改）。
 *     · `--rebalance`：把**已经超限**的分片按整节重新分片（节内文字逐字节照搬，只搬不改写）。
 *       先写 `.tmp` 再改名，失败时按内存快照回滚 —— 不把归档写坏。
 * ==========================================================================*/
/* ⚠ **不要手写 `slice` 下标**取参数值 —— 实测踩过两次 off-by-one：
 *   `--keep-quarters=` 写成 `slice(15)` 得 `"=4"`、`--roadmap-max-quarters=` 写成 `slice(22)` 得 `"=4"`，
 *   两次都变成 `NaN`，而 `NaN` 会**静默**降级（或绕过"只许调低"的守卫）。统一用下面这对函数。 */
const argOf = name => { const a = process.argv.find(x => x.indexOf(name + "=") === 0); return a == null ? null : a.slice(name.length + 1); };
const numArg = (name, dflt) => {
  const s = argOf(name);
  if (s == null) return dflt;
  if (!/^\d+$/.test(s)) { console.log("✗ " + name + " 的值必须是 ≥0 的整数，收到 " + JSON.stringify(s)); process.exit(1); }
  return Number(s);
};
const MAXL = numArg("--max-lines", 2500);
const REBALANCE = process.argv.indexOf("--rebalance") >= 0;
/* 归档区**保留期**：`docs/roadmap/` 只留最近 N 个季度，更早的**移出仓库**（不是删）。
 *   放哪儿：`backups/roadmap-archive/` —— `.gitignore` 里 `backups/` 是忽略的，
 *   所以这是"离开版控但仍在本机"的停车区；**永不删除**（删审计链是另一个决定，不该由脚本替你做）。
 *   `--keep-quarters=0` = 不清理。 */
const KEEPQ = numArg("--keep-quarters", 4);
/* 停车区压缩：默认开（`--no-park-gzip` 关）。为什么不是"删"：内容一字不丢，却能挡住"只进不出"的堆积
 *   （实测归档文本 gzip 2.30x）。`--keep-quarters=0` = 完全不管停车区（含不压缩）。 */
const PARKGZ = process.argv.indexOf("--no-park-gzip") < 0;
const shardName = (q, n) => (n === 1 ? q + ".md" : q + "-" + n + ".md");
const shardPath = (q, n) => path.join(OUTDIR, shardName(q, n));
const nLines = t => t.split("\n").length;
/** ★ N251：目录内容（**不存在 ⇒ 空**）—— dry-run 不许因为"归档目录还没建"就崩。
 *  实测 2026-09-30：`docs/roadmap/` 不存在时 `--keep=N` 的 **dry-run** 抛 `ENOENT: scandir`（退出码 1 + 栈），
 *  而它**刚刚**才印过「将归档 N 节 → docs/roadmap/…」⇒ 读它的人以为计划成立、实际什么都没发生。
 *  ⚠ 这里**不建目录**：dry-run 的承诺是"未写盘"（建目录也是一种写）。 */
const readDirSafe = d => (fs.existsSync(d) ? fs.readdirSync(d) : []);
/** 某季度在磁盘上的**全部**分片（容忍编号缺口 / 缺 base），按分片号排序。
 *  它与 `existingShards()` 的差 = "有孤儿分片"（例如 base 被删了但 -2 还在）⇒ 那里会告警。 */
function allShards(q) {
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("^" + esc + "(?:-(\\d+))?\\.md$");
  return readDirSafe(OUTDIR).map(f => { const m = f.match(re); return m ? { f: f, n: m[1] ? Number(m[1]) : 1 } : null; })
    .filter(Boolean).sort((a, b) => a.n - b.n).map(x => path.join(OUTDIR, x.f));
}
/** 已存在的**连续**分片（1,2,3… 遇到第一个缺口即停）—— 写入时用它，保证 `-2` 只在 base 之后出现 */
function existingShards(q) {
  const out = [];
  for (let n = 1; ; n++) { const p = shardPath(q, n); if (!fs.existsSync(p)) break; out.push(p); }
  return out;
}
/** 文件名 → 季度键。⚠ 实测踩过：`/-?\d*\.md$/` 会把 `2026-Q3.md` 里的 **3** 也吃掉 ⇒ 得到 `2026-Q`，
 *  于是 `existingShards()` 找不到文件、分片逻辑**静默失效**。必须是 `-\d+\.md$`（要求那个 `-`）。 */
function quarterOf(f) { return f.replace(/-\d+\.md$/, "").replace(/\.md$/, ""); }

/** 按 ≤max 行切块（**整节为单位**，绝不切进节内）。纯函数，便于离线单测。 */
function planChunks(secs, max) {
  const chunks = [];
  let cur = [], curN = 0;
  secs.forEach(s => {
    const n = s.lines.length + 1;
    if (curN && max > 0 && curN + n > max) { chunks.push(cur); cur = []; curN = 0; }
    cur.push(s); curN += n;
  });
  if (cur.length) chunks.push(cur);
  return chunks;
}
function shardHeader(q, n, baseHead) {
  if (n === 1 && baseHead != null) return baseHead;
  return "# roadmap 归档 · " + q + (n > 1 ? "（续 " + n + "）" : "") + "\n\n" +
    "> 由 `node scripts/archive_roadmap.js` 从 `docs/roadmap.md` 搬出 / 分片而来（**节内文字逐字节照搬**，未重排、未改写）。\n" +
    "> 查阅方式：`grep -n \"^## \" docs/roadmap/" + shardName(q, n) + "`，或直接搜关键字。\n\n";
}

/** ★ N251：**分片落位规划** —— `--apply` 按它写盘、dry-run 的计划行按它报数：**同一份判据**。
 *  旧实现只在 apply 那一支里做落位决策，dry-run 只能印「季度基名 + 各节行数之和」
 *  ⇒ 实测 2026-09-30：计划行印 `docs/roadmap/2026-Q3.md ← 3 节 / 97 行`，而真写的是 `2026-Q3-9.md`
 *  且只插入 **94** 行（每节的尾部空行会被 trim）—— 照 dry-run 去核对的人扑空、数字也对不上。
 *  ⚠ 上限判据用 `nLines(text)`（**真实行数**）而不是累加出来的 `used`：后者每节多算 1 行（被 trim 的尾空行），
 *  于是 apply 那行印的「末片 N 行」与磁盘上的行数**系统性对不上**（同一族的读数不诚实）。
 *  @returns `{q,total,orphan,first,writes:[{no,name,isNew,text,after,before,inserted}]}`（`writes` 只含**本次真要写**的片） */
function planShards(q, secs) {
  const files = existingShards(q);
  const orphan = allShards(q).length - files.length;
  const writes = [];
  let no = files.length || 1, raw = null, text = null, isNew = true, hasContent = false, dirty = false;
  const start = n => {
    no = n; const p = shardPath(q, n);
    isNew = !fs.existsSync(p);
    raw = isNew ? null : fs.readFileSync(p, "utf8");
    text = (isNew ? shardHeader(q, n, null) : raw).replace(/\s+$/, "");
    hasContent = !isNew && splitSections(raw).length > 0;   /* 判据是"这一片**已经装了节**吗"，不是"本次加过吗" */
    dirty = false;
  };
  const close = () => {
    if (!dirty) return;
    const after = nLines(text + "\n"), before = isNew ? 0 : nLines(raw);
    writes.push({ no: no, name: shardName(q, no), isNew: isNew, text: text, after: after, before: before, inserted: after - before });
  };
  start(no);
  if (MAXL > 0 && hasContent && nLines(text) > MAXL) { close(); start(no + 1); }   /* 既有片已超限 ⇒ 一个字节都不动它 */
  secs.forEach(s => {
    const n = s.lines.length + 1;
    if (MAXL > 0 && hasContent && nLines(text) + n > MAXL) { close(); start(no + 1); }
    text += "\n" + s.lines.join("\n").replace(/\s+$/, "");
    hasContent = true; dirty = true;
  });
  close();
  return { q: q, total: secs.length, orphan: orphan,
    first: secs.length ? String(secs[0].head || "").replace(/^##\s*/, "").slice(0, 40) : "", writes: writes };
}
/** 计划行/执行行**同一份渲染**（唯一实现）—— dry-run 与 `--apply` 印的东西必须逐字一样，否则读 dry-run 的人核不上真跑。 */
function describeShards(plan) {
  return "  · " + plan.q + " ← " + plan.total + " 节（首节：" + plan.first + "…），写入 " + plan.writes.length + " 个分片：" +
    plan.writes.map(w => "docs/roadmap/" + w.name + "（" + w.after + " 行，" + (w.isNew ? "新增" : "既有 " + w.before + " + " + w.inserted) +
      (MAXL > 0 ? "，上限 " + MAXL : "") + "）").join("、");
}
/* ★ N251：**计划报告**（dry-run 与 `--apply` **同一实现**）——
 *   `write=false` 只印计划（dry-run）；`write=true` 按同一份计划写盘再印**同一行**字。
 *   ⚠ 两个调用点的**位置**不同（dry-run 在 `--rebalance` 报告之前、apply 在它之后并在写盘那一刻）：
 *   这是有意保留的既有时序（`--rebalance --apply` 一直是"先重排、后追加"），别为了少一处调用点去改它。 */
function reportPlan(write) {
  if (!old.length) return;
  console.log("");
  console.log((write ? "归档 " : "将归档 ") + old.length + " 节 → " + Object.keys(byQ).length + " 个季度文件；" + keep.length + " 节留在 roadmap.md");
  Object.keys(byQ).sort().forEach(q => {
    const plan = planShards(q, byQ[q]);
    /* 编号缺口（例如 base 被误删、只剩 -2）：告警而不是静默新建 base —— 否则同一季度会并存两份"片 1"语义 */
    if (write && plan.orphan > 0) console.log("  ⚠ " + q + "：分片编号有缺口（" + plan.orphan + " 个孤儿分片）—— 本次按连续编号写；建议跑 `--rebalance --apply` 归一");
    if (write) plan.writes.forEach(w => fs.writeFileSync(shardPath(q, w.no), w.text + "\n", "utf8"));
    console.log(describeShards(plan));
  });
}
if (!APPLY) reportPlan(false);

/** ★ N251：重排后某一片的**完整文本** —— 写盘与「将重新分片为 …」的报告**同一实现**
 *  （报告里的行数因此就是磁盘上的行数；旧实现报的是"各节行数之和"，不含文件头、也不去尾空行）。 */
const shardTextOf = (q, no, chunk, baseHead) =>
  shardHeader(q, no, baseHead) + chunk.map(s => s.lines.join("\n")).join("\n").replace(/\s+$/, "") + "\n";
/** 把已超限的分片按节重新分配（`apply=false` 只报告） */
function rebalance(apply) {
  const quarters = [...new Set(readDirSafe(OUTDIR).filter(f => f.endsWith(".md")).map(quarterOf))].sort();
  for (const q of quarters) {
    const files = allShards(q);          /* 用 allShards：base 被误删时也能把剩下的片捞回来重排 */
    if (!files.length) continue;
    const over = files.filter(f => nLines(fs.readFileSync(f, "utf8")) > MAXL);
    if (!over.length) continue;
    console.log("\n↻ " + q + "：有 " + over.length + " 个分片超过 " + MAXL + " 行 → " +
      over.map(f => path.basename(f) + " " + nLines(fs.readFileSync(f, "utf8")) + " 行").join("、"));
    const baseHead = (() => {                                   /* 片 1 的文件头沿用原文件 */
      const t = fs.readFileSync(files[0], "utf8"), i = t.indexOf("## ");
      return i < 0 ? null : t.slice(0, i).replace(/\s+$/, "") + "\n\n";
    })();
    const secs = [];
    files.forEach(f => secs.push(...splitSections(fs.readFileSync(f, "utf8"))));
    /* 按 ≤MAXL 切块（整节为单位，绝不切进节内） */
    const chunks = planChunks(secs, MAXL);
    /* ★ N251：报出来的行数必须**就是写下去的行数** ⇒ 预测文本与写盘文本用**同一个函数**（旧实现报的是
     *   "各节行数之和"：不含文件头、也不去掉每节被 trim 的尾空行 ⇒ 与磁盘上的行数系统性对不上）。 */
    console.log("   将重新分片为 " + chunks.length + " 个文件：" +
      chunks.map((c, i) => shardName(q, i + 1) + "(" + nLines(shardTextOf(q, i + 1, c, baseHead)) + " 行)").join("、"));
    if (!apply) continue;
    const snapshot = files.map(f => ({ f: f, text: fs.readFileSync(f, "utf8") }));
    try {
      const tmps = chunks.map((c, i) => {
        const t = shardPath(q, i + 1) + ".tmp";
        fs.writeFileSync(t, shardTextOf(q, i + 1, c, baseHead), "utf8");
        return t;
      });
      tmps.forEach((t, i) => fs.renameSync(t, shardPath(q, i + 1)));   /* 全部写好后才改名 */
      for (let n = chunks.length + 1; ; n++) { const p = shardPath(q, n); if (!fs.existsSync(p)) break; fs.unlinkSync(p); }
      console.log("   ✓ 已重分片（节内文字未改写）");
    } catch (e) {
      snapshot.forEach(x => fs.writeFileSync(x.f, x.text, "utf8"));    /* 回滚 */
      console.error("   ✗ 重分片失败，已按内存快照回滚：" + e.message);
      throw e;
    }
  }
}
/** 磁盘上的季度，按**时间倒序**（新 → 旧）；`unknown`（无日期的节）永远排最后且不参与保留期计数 */
function quarterList() {
  const qs = [...new Set(readDirSafe(OUTDIR).filter(f => f.endsWith(".md")).map(quarterOf))];
  return qs.sort((a, b) => {
    const pa = a.match(/^(\d{4})-Q(\d)$/), pb = b.match(/^(\d{4})-Q(\d)$/);
    if (!pa || !pb) return (!pa && !pb) ? (a < b ? -1 : 1) : (pa ? -1 : 1);   /* 非季度名排最后 */
    return (Number(pb[1]) - Number(pa[1])) || (Number(pb[2]) - Number(pa[2]));
  });
}
/** 保留期：把最近 KEEPQ 季之外的季度**移出** `docs/roadmap/` → `backups/roadmap-archive/`（只移不删）。 */
function pruneQuarters(apply) {
  if (!(KEEPQ > 0)) return;                                  /* 0 = 不清理 */
  const qs = quarterList();
  const real = qs.filter(q => /^\d{4}-Q\d$/.test(q));         /* 只对"真季度"计时；unknown 永不清理 */
  const drop = real.slice(KEEPQ);
  if (!drop.length) { console.log("（保留期 " + KEEPQ + " 季：磁盘上 " + real.length + " 季，无需移出）"); return; }
  console.log("\n⤴ 保留期 " + KEEPQ + " 季：把 " + drop.length + " 个更早的季度移出 docs/roadmap/ → backups/roadmap-archive/（**只移不删**）");
  /* M1 的守卫：移走前逐个分片验「git 里能不能逐字节取回」。
   * 取不回来 ⇒ 移进停车区后它就是**唯一副本**（再被 --only=park 删掉就真没了）⇒ 必须**打印警告**，不能静默。 */
  const gitOn = gitAvailable();
  drop.forEach(q => {
    const fs2 = allShards(q).map(p => path.basename(p));
    const noGit = gitOn ? allShards(q).filter(p => { try { return !inGit(path.basename(p), fs.readFileSync(p)); } catch (e) { return true; } }) : [];
    console.log("   · " + q + "：" + fs2.join("、") + (gitOn
      ? (noGit.length ? "  ⚠ " + noGit.length + "/" + fs2.length + " 个分片**不在 git 里**（移出后停车区即唯一副本；先 `git add docs/roadmap/ && git commit`）"
        : "  ✓ " + fs2.length + " 个分片都能从 git 逐字节取回（之后删得放心）")
      : "  ⚠ 不在 git 仓库里 ⇒ 无法判断能否取回，按「唯一副本」对待"));
  });
  if (!apply) return;
  fs.mkdirSync(ARCHIVE_PARK, { recursive: true });
  let moved = 0, bytes = 0;
  drop.forEach(q => allShards(q).forEach(p => {
    const dst = path.join(ARCHIVE_PARK, path.basename(p));
    bytes += fs.statSync(p).size;
    try { fs.renameSync(p, dst); } catch (e) { fs.copyFileSync(p, dst); fs.unlinkSync(p); }   /* 跨卷兜底 */
    moved++;
  }));
  console.log("   ✓ 已移出 " + moved + " 个文件 / " + Math.round(bytes / 1024) + "KB（**未删除**，仍在 backups/roadmap-archive/）");
}

/** 停车区压缩（M2）：`backups/roadmap-archive/` 里的季度 `*.md` → `*.md.gz`（**内容一字不丢**）。
 *   为什么压缩而不是删：停车区的季度是"离开版控、仍在本机"的审计链，删了可能就没了（实测 `git cat-file -e`
 *   取不回来）—— 压缩能把"只进不出"的速度压到 44%，且随时可读回。
 *   顺序是**先验证再删原件**：gzip → 内存里 gunzip 回来逐字节比对 → 写 `.tmp` → 改名 → 再读回来验一次 → 才 unlink 原件。
 *   任何一步失败都**保留原件**并报错（宁可留两份，不可丢一份）。
 *   只认 `^\d{4}-Q\d(-\d+)?\.md$`：停车区里若混进别的东西，**一个都不碰**。 */
function compressPark(apply) {
  if (!(KEEPQ > 0)) { console.log("（停车区：--keep-quarters=0 ⇒ 不管停车区，含不压缩）"); return; }
  if (!PARKGZ) { console.log("（停车区：--no-park-gzip ⇒ 保留原始 .md、不压缩）"); return; }
  const { md, stray } = parkEntries();
  if (stray.length) console.log("   ⚠ 停车区有 " + stray.length + " 个**非季度文件**（一个都不碰）：" + stray.slice(0, 5).join("、") + (stray.length > 5 ? " …" : ""));
  if (!md.length) { console.log("\n🗜 停车区：没有待压缩的 .md（已压过或还没移出过）"); return; }
  const usz = md.reduce((s, f) => s + fs.statSync(path.join(ARCHIVE_PARK, f)).size, 0);
  /* 预测量用**真压缩**（不拍脑袋用 2.30x）：只读内存，几 MB 的输入不值得猜 */
  const gsz = md.reduce((s, f) => s + zlib.gzipSync(fs.readFileSync(path.join(ARCHIVE_PARK, f)), { level: 9 }).length, 0);
  const human = n => n >= 1048576 ? (n / 1048576).toFixed(2) + "MB" : (n >= 1024 ? Math.round(n / 1024) + "KB" : n + "B");
  console.log("\n🗜 停车区压缩：" + md.length + " 个 .md， " + human(usz) + " → " + human(gsz) +
    "（实测 " + (usz / gsz).toFixed(2) + "x，内容一字不丢）");
  if (!apply) { console.log("   （dry-run：未压缩；加 --apply 执行，或 --no-park-gzip 保留 .md）"); return; }
  let saved = 0, done = 0, failed = 0;
  md.forEach(f => {
    const src = path.join(ARCHIVE_PARK, f), dst = src + ".gz";
    try {
      const raw = fs.readFileSync(src);
      const gz = zlib.gzipSync(raw, { level: 9 });
      if (!zlib.gunzipSync(gz).equals(raw)) throw new Error("内存回读不一致");
      fs.writeFileSync(dst + ".tmp", gz);
      fs.renameSync(dst + ".tmp", dst);
      if (!zlib.gunzipSync(fs.readFileSync(dst)).equals(raw)) throw new Error("落盘后回读不一致");   /* 第二步验证才允许删原件 */
      fs.unlinkSync(src);
      saved += raw.length - gz.length; done++;
    } catch (e) {
      try { fs.rmSync(dst + ".tmp", { force: true }); } catch (_) {}
      failed++; console.log("   ✗ " + f + " 压缩失败（**原件保留**）：" + e.message);
    }
  });
  console.log("   ✓ 已压缩 " + done + " 个、省 " + human(saved) + (failed ? "；失败 " + failed + " 个（原件都在）" : ""));
}

if (REBALANCE) {
  /* `--max-lines=0` = 不限 ⇒ 没有"分片"可言：**明确说一句 no-op**，而不是报错退出
   * （同一个开关在"归档"路径上就是"不限制大小"，语义要与那边一致）。 */
  if (!(MAXL > 0)) console.log("⚠ --max-lines=0（不限）⇒ 无需分片，--rebalance 为空操作");
  else rebalance(APPLY);
}
if (!APPLY) { pruneQuarters(false); compressPark(false); console.log("\n（dry-run：未写盘。加 --apply 执行）"); process.exit(0); }

/* ---------- 写归档（分片感知）----------
 * 规则（都有测试守着，见 test/test_constraints.js §8）：
 *   · 每个分片 ≤ `--max-lines`（整节为单位，**绝不切进节内**；单节本身超限时只能自占一片，并在日志里说明）；
 *   · **既有分片一律不改写**：已超限的旧片不追加、不重排（要重排用 `--rebalance`）；
 *   · 一个季度本次搬入的节可能横跨多个分片（实测踩过：一次把 6 节全塞进新片 ⇒ 257 行 > 上限 100）。 */
fs.mkdirSync(OUTDIR, { recursive: true });
/* ★ N251：落位决策全在 `planShards` 里（与 dry-run 的计划行**同一实现**）⇒ 这里只负责"按计划写盘 + 报同一行字"。 */
reportPlan(true);

/* 保留期：**写完之后**再清理 —— 本次可能刚建了一个新季度，先写后裁才看得到它；
 * 紧接着压缩停车区（默认开）：刚移出的季度当场压掉，不让它躺着长。 */
pruneQuarters(true);
compressPark(true);

/* ---------- 重写 roadmap.md：前言（剥掉旧索引）+ **按磁盘重算的**归档索引 + 保留的节 ----------
 * ⚠ 两个实测踩过的坑（2026-09-26 修）：
 *   ① **索引必须按磁盘实际内容重算**，不能只统计"本次搬的节" —— 否则不搬的那一次索引永远停在旧数字
 *      （实测：索引写着"86 节（§一 → §八十五），4402 行"，而磁盘上已经是 175 节 / 9987 行）。
 *      所以这里改成 `scanArchive()` 扫 `docs/roadmap/*.md`，**自愈**。
 *   ② **旧索引块就在 preamble 里** ⇒ 直接拼会在主文件里留**两份索引**（实测踩过）。
 *      所以写之前先 `stripIndex()` 把 preamble 里已有的索引块剥掉。 */
const INDEX_MARK = "<!-- 归档索引";
/** 剥掉 preamble 里**所有**已有的索引块（历史每一轮 `--apply` 都往 preamble 里追加过一份，
 *  实测主文件里叠了 **3 份**：86 节/43 节/46 节三个不同时期的数字并存）。 */
function stripIndex(pl) {
  let out = pl.slice();
  for (;;) {
    const i = out.findIndex(l => l.indexOf(INDEX_MARK) === 0);
    if (i < 0) return out;
    let j = i + 1;                       /* ⚠ 从标记行的**下一行**开始找块尾（标记行本身不以 `>` 开头） */
    while (j < out.length && (out[j].trim() === "" || /^>\s/.test(out[j]))) j++;
    out = out.slice(0, i).concat(out.slice(j));
  }
}
function scanArchive() {
  const out = [];
  /* ⚠ **不能按文件名字典序排**：`2026-Q3.md`（= 片 1）字典序在 `2026-Q3-3.md` **之后**，
   *   于是索引会把片 1 列在最后（实测 2026-09-26 多季度探针里就这样）。
   *   排序键 = (季度, 分片号)。 */
  const files = readDirSafe(OUTDIR).filter(n => n.endsWith(".md"))
    .map(f => ({ f: f, q: quarterOf(f), n: Number((f.match(/-(\d+)\.md$/) || [])[1] || 1) }))
    .sort((a, b) => (a.q === b.q ? a.n - b.n : (a.q < b.q ? -1 : 1)));
  for (const x of files) {
    const t = fs.readFileSync(path.join(OUTDIR, x.f), "utf8");
    const hs = t.split("\n").filter(l => /^##\s/.test(l)).map(l => l.replace(/^##\s*/, ""));
    if (!hs.length) continue;
    out.push({ file: "docs/roadmap/" + x.f, n: hs.length, lines: t.split("\n").length,
      from: hs[0].split("、")[0], to: hs[hs.length - 1].split("、")[0] });
  }
  return out;
}
const idx = scanArchive();
const idxBlock = [
  INDEX_MARK + "：以下是本文件自动生成的，不要手改（见 scripts/archive_roadmap.js） -->",
  "> **往期逐轮日志已按季归档**（本文件只保留最近若干节，继续「只追加」）："
].concat(idx.map(x => "> · [" + x.file + "](" + x.file.split("/").pop() + ") —— " + x.n + " 节（§" + x.from + " → §" + x.to + "），" + x.lines + " 行"))
  .concat([KEEPQ > 0
    ? "> **保留期 " + KEEPQ + " 季**：更早的季度已移出仓库 → `backups/roadmap-archive/`（**未删除**；`--keep-quarters=0` 可关闭清理）"
    : "> 保留期：**不限**（`--keep-quarters=0`）",
    "> 查旧结论：`grep -n \"关键字\" docs/roadmap/*.md`（归档文件同样可用 grep 定位）", ""]);

const kept = keep.map(s => s.lines.join("\n")).join("\n");
const before = lines.length;
fs.writeFileSync(DOC, stripIndex(preamble).join("\n").replace(/\s+$/, "") + "\n\n" + idxBlock.join("\n") + "\n" + kept.replace(/^\s+/, "").replace(/\s+$/, "") + "\n", "utf8");
console.log("");
console.log("✓ " + (old.length ? "归档完成" : "无节可搬，索引已重算") + "：roadmap.md " + before + " → " +
  fs.readFileSync(DOC, "utf8").split("\n").length + " 行");
console.log("  归档索引（按磁盘重算）：" + idx.map(x => x.file + " " + x.n + " 节 / " + x.lines + " 行").join("、"));
