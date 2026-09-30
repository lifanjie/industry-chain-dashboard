#!/usr/bin/env node
"use strict";
/* =============================================================================
 * scripts/cleanup.js — 数据与产物清理（P3）：把"可以重生成的东西"从仓库里清出去
 *
 * 原则（先说清楚不删什么）：
 *   ✗ 不删 `data/` 下任何**台账/存档**：那是运行期事实（`picks_log.json`、`history/`、
 *     `sentiment/`、`cross/`、`news/`），删了就是丢历史，且不可重生成。
 *   ✓ 只删**可重生成**的产物：部署包、旧备份副本、开发期中间文件、拆分手术留下的 .bak-cutblock。
 *
 * ⚠ **停车区（`backups/roadmap-archive/`）默认永不删**：里面是被保留期移出的季度，**不可重生成**
 *   （可能连 git 里都没有 ⇒ 删了就是永久丢失）。它**不进默认删除计划**；只有**显式** `--only=park`
 *   才会把它当作可删类别，而且**每个文件都先验「内容在 git 里能逐字节取回」**（比的是内容、不是路径）——
 *   验不过的要额外 `--force` 才删。年龄按**季度结束日**算（不按 mtime：压缩会把 mtime 刷成今天）。
 *   压缩走 `node scripts/archive_roadmap.js --apply`（默认压，内容一字不丢）。
 *   本脚本另外报告「**判据碰不到的字节**」：实测 `backups/` 里 85.61MB 落在 4 个目录里，
 *   而下面的规则只按 `*.bak / *.pre400 / *.tar.gz` 文件名匹配 ⇒ 那些目录**一直是隐形的**
 *   （逐目录退役判据见 `docs/停车区清理方案.md` §3）。
 *
 * 每类的判据都写死在这里（不猜）：
 *   dist-zips   `dist/*.zip` / `*.sha256` 中**除最新一个之外**的（最新那个可能正是要给服务器用的）；
 *               ⚠ 目录可用 `DSH_DIST_DIR` 重定向（默认 `<仓库>/dist`）—— 给测试与"清外部产物"用（§N88）
 *   backups     `backups/**` 里 `*.bak`、`*.bak-*`、`*.pre400`、`*.tar.gz`（30 天前）—— 迁移前副本
 *   cutbak      仓库里的 `*.bak-cutblock`（tools/cut_block.js 的手术留档，**> --days 天**才进计划：
 *               `cut_block.js` 的**回滚副本**，"验证通过"没有机器判据 ⇒ 刚切完的那一份绝不能被一条 `--apply` 带走）
 *   devout      `archive/dev-out/**` 里 30 天前的 `*.log`（历史输出，AGENTS §1 已列为"可重生成"）
 *   park        停车区里**季度已结束 > `--days` 天**的文件（**只在 `--only=park` 时进计划**；先验 git）
 *
 * 用法：
 *   node scripts/cleanup.js                    # dry-run：只报告"能清多少 MB"（**不碰停车区**）
 *   node scripts/cleanup.js --apply            # 真删（**仍不碰停车区**）
 *   node scripts/cleanup.js --days=90          # 改"多久算旧"（默认 30；park 按季度结束日算）
 *   node scripts/cleanup.js --only=dist-zips   # 只清某一类（逗号分隔）
 *   node scripts/cleanup.js --only=park --apply          # 真删停车区（默认只看；只删 git 里取的回的）
 *   node scripts/cleanup.js --only=park --apply --force  # 连「git 里取不回」的也删（不可逆，慎用）
 *
 * ⚠ 参数契约（§N70）：`--days` 必须是 **≥1 的整数**（空串 / 负数 / 非数字 ⇒ 退出码 **2**，**不进任何计划**）；
 *   `--only` 只认上面那几类（写错的类别 ⇒ 退出码 2，不许静默变空计划）；不认识的参数同样退出码 2。
 *   理由：这是唯一会真删东西的入口，"往宽里猜"（空串当 0 天）与"悄悄不干活"（拼错当成默认）都是事故形态。
 * ==========================================================================*/
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--apply","--force","--days","--only","--list-park","--merge-conflicts","--break-lock","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/cleanup.js [--apply] [--force] [--days] [--only] [--list-park] [--merge-conflicts] [--break-lock]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
/* ★ N164：**扫描根可重定向**（`DSH_CLEAN_ROOT`）—— 与 `DSH_DIST_DIR`（N88）同一个理由：`backups/`、
 *   `archive/dev-out/` 与 `*.bak-cutblock` 三档此前**根本没法测**（扫描根写死 `ROOT`），而它们**会真删东西**。
 *   ⚠ 只改"扫哪棵树"，不改任何删除判据；覆盖时会在报告里**打出扫描根**（免得人不知道它扫的是哪个目录）。
 *   `HERE` = 代码所在（脚本/工具仍按它找），`ROOT` = 扫描根。 */
const HERE = path.resolve(__dirname, "..");
const ROOT = process.env.DSH_CLEAN_ROOT ? path.resolve(process.env.DSH_CLEAN_ROOT) : HERE;
const args = process.argv.slice(2);
/* ★ N70：**删档参数不许静默变松**。旧实现 `Number(("--days=").slice(7))` ⇒
 *   ① `--days=`（空串）被 `Number("")` 变成 **0** ⇒ "保留 30 天"变成"全都到期"（实测 0.41MB 的
 *      `backups/daily_bars.js.pre400` 当场进了删除计划）；② `--days=-5` 同理（连新文件都算到期）；
 *   ③ `--days=abc` 变 `NaN` ⇒ 一律不算到期（**静默地什么都不清**，读的人以为"没什么可清的"）；
 *   ④ `--only=<没这类>` 变成空计划、退出 0（以为清了 X，其实一个都没碰）；⑤ `--day=30` 这种拼错**静默用默认 30**。
 *   这与环路 CLI 的同一条纪律（R12 / §N55：**参数取值不许静默回落默认值**，`--days=` 空串必须 exit 2）一致 ——
 *   清理器是唯一会**真删东西**的入口，参数坏了必须**当场报错**，不许"往宽里猜"也不许"悄悄不干活"。 */
const CATS = ["dist-zips", "backups", "cutbak", "devout", "park", "briefs"];
const KNOWN_FLAGS = ["--apply", "--force"];
function badArg(msg) {
  console.log("✗ " + msg);
  console.log("  用法：node scripts/cleanup.js [--apply] [--days=N（≥1 的整数，默认 30）] [--only=" + CATS.join("|") + "] [--force]");
  process.exit(2);
}
args.forEach(a => {
  if (KNOWN_FLAGS.indexOf(a) >= 0) return;
  if (a.indexOf("--days=") === 0) {
    const raw = a.slice(7);
    if (!/^\d+$/.test(raw)) badArg("`--days` 必须是 ≥1 的整数，收到 " + JSON.stringify(raw) + "（空串/负数/非数字一律拒绝：旧实现把空串当 0 = 全都到期）");
    if (Number(raw) < 1) badArg("`--days` 必须 ≥1，收到 " + JSON.stringify(raw) + "（0 等于「什么都算旧」）");
    return;
  }
  if (a.indexOf("--only=") === 0) {
    const list = a.slice(7).split(",").filter(Boolean);
    if (!list.length) badArg("`--only=` 后面没有类别");
    const unknown = list.filter(x => CATS.indexOf(x) < 0);
    if (unknown.length) badArg("`--only` 里有不认识的类别：" + unknown.join("、") + "（认得的只有 " + CATS.join("、") + "）");
    return;
  }
  badArg("不认识的参数：" + JSON.stringify(a));
});
const APPLY = args.indexOf("--apply") >= 0;
const DAYS = Number((args.find(a => a.indexOf("--days=") === 0) || "--days=30").slice(7));
const ONLY = (args.find(a => a.indexOf("--only=") === 0) || "").slice(7).split(",").filter(Boolean);
const FORCE = args.indexOf("--force") >= 0;      /* 只有 `--only=park` 用得上：删"git 里取不回"的停车区文件 */
const mb = n => (n / 1048576).toFixed(2) + " MB";
const ageDays = p => (Date.now() - fs.statSync(p).mtimeMs) / 86400000;

function listFiles(dir, out) {
  out = out || [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, out);
    else out.push(p);
  }
  return out;
}

const plan = [];
const add = (cat, p, why) => plan.push({ cat: cat, p: p, why: why, bytes: fs.statSync(p).size });

/* ---- dist：部署包只留最新的一个 zip（+ 它对应的 sha256） ---- */
(function () {
  /* ★ N88：① 目录可重定向（`DSH_DIST_DIR`）—— 否则这一档**永远没法测**（它会去动真 `dist/`：实测 11.8MB 的
   *   发布包就在那儿），这正是它长期没有守卫的原因；② `.sha256` 的配对判据改成**精确同名**
   *   （旧实现 `basename(f).indexOf(keep) < 0` 是**前缀**匹配 ⇒ `dashboard-deploy-slim.zip.sha256` 因为
   *   以 `dashboard-deploy` 开头而**永远不被清**，而它的 zip 早被删了 —— 实测真 `dist/` 里正是这组名字）。 */
  const dir = process.env.DSH_DIST_DIR || path.join(ROOT, "dist");
  const zips = listFiles(dir).filter(f => /\.zip$/.test(f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  zips.slice(1).forEach(z => add("dist-zips", z, "非最新的部署包（最新那个保留给服务器）"));
  const keepZip = zips[0] ? path.basename(zips[0]) : null;      /* 例：dashboard-deploy.zip */
  listFiles(dir).filter(f => /\.sha256$/.test(f)).forEach(f => {
    if (!keepZip || path.basename(f) !== keepZip + ".sha256") add("dist-zips", f, "对应的 zip 已不是最新");
  });
})();

/* ---- backups：旧备份副本 ---- */
/* `backupMatched` 记"**被判据匹配到**的"（与年龄无关）：报告里要区分
 *   「规则永远碰不到」（如那 4 个目录）与「规则会清、只是还没到期」——混为一谈会误导。 */
const backupMatched = new Set();
listFiles(path.join(ROOT, "backups")).forEach(f => {
  if (/(\.bak(-[\w.]+)?|\.pre400|\.tar\.gz)$/.test(f)) {
    backupMatched.add(f);
    if (ageDays(f) > DAYS) add("backups", f, "迁移前副本（> " + DAYS + " 天）");
  }
});

/* ---- 拆分手术的留档（`cut_block.js` 的**回滚副本**）----
 *   ★ N164：**加年龄闸**。实测（2026-09-29）：刚创建 1 秒的 `tools/_probe_fresh.bak-cutblock` **立刻进了删除计划**
 *   —— 而它是那一刀的**回滚副本**（"验证通过后应删"里的"验证通过"**没有任何机器判据**）⇒ 一条
 *   `node scripts/cleanup.js --apply` 就可能在手术中途把唯一副本删掉。这与本仓对**其它**回滚副本的处置相反
 *   （`loop_botched/*.patch` 是「清理器**不删**（本项没有删除档位）」）。现在与 `backups`/`devout` 同一档：
 *   `> --days` 天（默认 30）才进计划。 */
["src", "test", "tools", "scripts", "public"].forEach(d => {
  listFiles(path.join(ROOT, d)).forEach(f => { if (/\.bak-cutblock$/.test(f) && ageDays(f) > DAYS) add("cutbak", f, "cut_block.js 的手术留档（> " + DAYS + " 天，验证通过后才该删）"); });
});

/* ---- archive/dev-out：30 天前的历史日志 ---- */
listFiles(path.join(ROOT, "archive", "dev-out")).forEach(f => {
  if (/\.log$/.test(f) && ageDays(f) > DAYS) add("devout", f, "开发期历史日志（> " + DAYS + " 天，可重生成）");
});

/* =============================================================================
 * 报告（**不进删除计划**）：把"规则看不见的东西"变成打印出来的数字
 *   ① 停车区 `backups/roadmap-archive/` —— 只报不删（不可重生成，见文件头）；
 *   ② `backups/` 下**没有被任何规则覆盖**的目录/文件（旧规则只按文件名匹配 ⇒ 80+MB 的目录一直隐形）。
 * ==========================================================================*/
/* 「停车区在哪、什么算停着的季度文件」的唯一真相源在归档器里 ⇒ 问它，不在这儿抄一份正则 */
const PARK = (function () {
  /* ★ N164：扫描根被重定向时**不碰停车区**（它住在真仓库里）—— 免得"扫描根"与"停车区"各指一棵树。 */
  if (ROOT !== HERE) return { skipped: "扫描根被重定向（`DSH_CLEAN_ROOT`）⇒ 停车区（在真仓库里）本次不参与" };
  const script = path.join(HERE, "scripts", "archive_roadmap.js");
  if (!fs.existsSync(script)) return { error: "找不到 scripts/archive_roadmap.js" };
  try { return JSON.parse(execFileSync(process.execPath, [script, "--list-park"], { encoding: "utf8", maxBuffer: 1 << 22 })); }
  catch (e) { return { error: e.message }; }
})();
/* 「判据碰不到的字节」：目录里混着一个 `.bak` 不等于这个目录被管住了 —— 实测 `longhist/` 44MB 里
 * 只有一个 `positions.json.bak` 匹配 ⇒ 按"目录里有没有匹配文件"算会把 85MB 报成"已覆盖"。 */
const unreached = (function () {
  const bdir = path.join(ROOT, "backups");
  if (!fs.existsSync(bdir)) return [];
  const parkDir = path.join(bdir, "roadmap-archive");
  const sz = x => fs.statSync(x).size;
  return fs.readdirSync(bdir, { withFileTypes: true }).map(e => path.join(bdir, e.name))
    .filter(p => p !== parkDir)
    .map(p => {
      const f = fs.statSync(p).isDirectory() ? listFiles(p) : [p];
      const total = f.reduce((s, x) => s + sz(x), 0);
      const reached = f.filter(x => backupMatched.has(x)).reduce((s, x) => s + sz(x), 0);
      return { p: p, n: f.length, bytes: total, reached: reached, unreached: total - reached };
    })
    .filter(x => x.unreached > 0)
    .sort((a, b) => b.unreached - a.unreached);
})();
/* 「判据匹配到、只是还没到期」的（例如 30 天内的 .pre400）—— 得说清楚它**会**被清，不是没人管 */
const pendingHits = [...backupMatched].filter(f => !plan.some(y => y.p === f));

/* ---- 停车区（park）：**默认永不删**，只有 `--only=park` 才进计划；进计划的还要先验 git ----
 * 年龄按**季度结束日**算（`--list-park` 给的 `endedDaysAgo`），不按 mtime ——
 * 压缩会把 `.md` 换成 `.md.gz`（mtime 变成"今天"），拿 mtime 当年龄旧季度永远不到期。
 * `inGit` 由归档器算（比的是**内容**与 `HEAD:docs/roadmap/<同名>` 的 blob 是否逐字节相同）。 */
const parkDue = (PARK.error || !PARK.exists) ? [] : (PARK.items || []).filter(x => x.endedDaysAgo != null && x.endedDaysAgo > DAYS);
const parkPlan = parkDue.map(x => ({
  cat: "park", p: path.join(ROOT, PARK.dir, x.f), bytes: x.bytes, inGit: x.inGit,
  why: "季度 " + x.quarter + " 已结束 " + x.endedDaysAgo + " 天（> " + DAYS + "）" +
    (x.inGit ? "；内容在 git（" + PARK.gitRev + "）里逐字节可取回" : "；⚠ git 里**取不回来**（要删得加 --force）")
}));
const parkBlocked = parkPlan.filter(x => !x.inGit);

/* ---------- 输出 ---------- */
const cats = {};
plan.forEach(x => { cats[x.cat] = cats[x.cat] || { n: 0, bytes: 0 }; cats[x.cat].n++; cats[x.cat].bytes += x.bytes; });
console.log("清理计划（" + (APPLY ? "APPLY 模式" : "dry-run") + "，" + DAYS + " 天前的算旧）：");
/* ★ N164：扫描根被重定向时**必须打出来**（否则人看不出这份计划扫的是哪棵树）。 */
if (ROOT !== HERE) console.log("  ⚠ 扫描根被 `DSH_CLEAN_ROOT` 重定向到：" + ROOT + "（代码仍在 " + HERE + "；停车区不参与）");
console.log("");
Object.keys(cats).forEach(c => console.log("  " + c.padEnd(11) + cats[c].n.toString().padStart(4) + " 个  " + mb(cats[c].bytes)));
const total = plan.reduce((s, x) => s + x.bytes, 0);
console.log("  " + "合计".padEnd(10) + plan.length.toString().padStart(4) + " 个  " + mb(total));
console.log("");
plan.slice(0, 12).forEach(x => console.log("  · [" + x.cat + "] " + path.relative(ROOT, x.p) + "（" + mb(x.bytes) + "，" + x.why + "）"));
if (plan.length > 12) console.log("  … 其余 " + (plan.length - 12) + " 个同理");

/* ---- 证据包（`data/loop_briefs/round-N.md`）：与台账**同寿命**。孤立 = 轮次已不在台账里。
 *   ⚠ 与停车区同一约定：**默认永不删**（它是那一轮的**唯一**诊断证据，删了不可重生成）；
 *   只有显式 `--only=briefs --days=N` 才进计划，且**台账读不出来时一律不删**（判不了就不许动）。 */
let BRIEFS = { all: [], orphans: [], bytes: 0, note: null };
(function () {
  let DATA = path.join(ROOT, "data");
  try { DATA = require("../data_root.js").DATA; } catch (e) { /* 临时夹具没有 data_root.js ⇒ 退回 ROOT/data */ }
  const dir = path.join(DATA, "loop_briefs");
  if (!fs.existsSync(dir)) { BRIEFS.note = "还没跑过任何一轮（目录不存在）"; return; }
  /* ★ N76：并发撞名时证据包会写成 `round-<n>.conflict-<ts>.md` ⇒ 清单也要认这种名字
   *   （否则它们成了"判据看不见的字节"：既不报、也永远不进显式删除档位）。 */
  const BRIEF_RE = /^round-(\d+)(\.conflict-[\dTZ-]+)?\.md$/;
  BRIEFS.all = fs.readdirSync(dir).filter(f => BRIEF_RE.test(f)).map(f => path.join(dir, f));
  BRIEFS.bytes = BRIEFS.all.reduce((s, p) => s + fs.statSync(p).size, 0);
  const lp = path.join(DATA, "loop_log.json");
  if (!fs.existsSync(lp)) { BRIEFS.note = "⚠ 台账不存在 ⇒ **判不了孤儿**（本次一个都不删）"; return; }
  let kept = null, rounds = null, badN = 0;
  try {
    rounds = (JSON.parse(fs.readFileSync(lp, "utf8")).rounds || []);
    kept = new Set();
    rounds.forEach(r => {
      const v = r && r.n;
      if (typeof v === "number" && isFinite(v)) kept.add(v);
      else if (/^\d+$/.test(String(v == null ? "" : v))) kept.add(Number(v));
      else badN++;                                   /* 缺 `n` / `null` / 非数字 —— 判不了它是哪一轮 */
    });
  }
  catch (e) { BRIEFS.note = "⚠ 台账读不出来（" + String(e.message).slice(0, 60) + "）⇒ **判不了孤儿**（本次一个都不删）"; return; }
  /* ★ N69：**轮号坏掉就不许判孤儿**。`kept` 变成 `{undefined}`/空集时，**每一份**证据包都看起来是孤儿 ⇒
   *   显式删档位（`--only=briefs --days=N --apply`）会把它们**全删掉**，而证据包不可重生成。
   *   实测（2026-09-27 探针，临时数据根）：台账 2 轮的 `n` 缺失 ⇒ 报「孤儿 2 个」并**真的删光**、退出码 0
   *   （同一条台账在 `--status` 里只是"形状不对，按最小骨架读"，没人会想到它会让清理删光证据）。
   *   与"台账读不出来时一律不删"同一条纪律：**判不了就不许动**。 */
  if (badN) { BRIEFS.note = "⚠ 台账里有 " + badN + " 轮**轮号坏掉/缺失**（共 " + rounds.length + " 轮）⇒ **判不了孤儿**（本次一个都不删）"; return; }
  /* ★ N69 第二种形态：**台账里一轮都没有，盘上却还有证据包** —— 这时"每份都是孤儿"同样是**误判**：
   *   台账可能是被重置/搬走/刚隔离过（`rounds:[]` 是合法 JSON，前面的"读不出来才不删"挡不住它）。
   *   实测（2026-09-27 探针）：`{rounds:[]}` + 2 份 10 天前的证据包 ⇒ 报「孤儿 2 个（…台账还剩 0 轮）」
   *   并**全删**、退出码 0。⇒ 判不了就不动（与上一条同一条纪律）。 */
  if (!rounds.length && BRIEFS.all.length) { BRIEFS.note = "⚠ 台账里**一轮都没有**，盘上却有 " + BRIEFS.all.length + " 份证据包 ⇒ **判不了孤儿**（本次一个都不删；先确认台账是否被重置/搬走/刚隔离过）"; return; }
  BRIEFS.orphans = BRIEFS.all.filter(p => !kept.has(Number(BRIEF_RE.exec(path.basename(p))[1])));
  BRIEFS.keptN = kept.size;
  /* ★ N65：**反方向** —— 台账里有、磁盘上没有的那些。此前这里只数「孤儿」（台账里没有的），
   *   于是"某一轮唯一的证据已经没了"在**所有**面上都看不出来（`--status` 也不说）。
   *   同一个事实只算一次：`loop_ledger.briefFacts()` 是唯一实现（`--status` 那一面也用它）。 */
  try { BRIEFS.missing = require("../src/core/loop_ledger.js").briefFacts(DATA, rounds).filter(f => !f.exists); }
  catch (e) { BRIEFS.missing = null; }
})();

/* ---- 第三处留证（`<数据根>/loop_botched/round-N.patch`，N43 起）：**回滚前唯一的一份副本** ⇒ 只报不删。
 *   N47 已经把它摆进 `npm run loop:status`；这里让**清理报告**也认识它 —— 否则它和下面那些
 *   "判据碰不到的字节"一样，永远是隐形的（而它恰恰是"那一轮没白干"的唯一凭据）。 */
const BOTCHED = (function () {
  let DATA = path.join(ROOT, "data");
  try { DATA = require("../data_root.js").DATA; } catch (e) { /* 临时夹具没有 data_root.js ⇒ 退回 ROOT/data */ }
  const dir = path.join(DATA, "loop_botched");
  if (!fs.existsSync(dir)) return { exists: false, dir: dir, patches: [], metas: [], bytes: 0, newest: null, newestAge: null };
  const all = fs.readdirSync(dir).map(f => path.join(dir, f));
  const patches = all.filter(p => /^round-\d+\.patch$/.test(path.basename(p)));
  const metas = all.filter(p => /^round-\d+\.json$/.test(path.basename(p)));
  const nums = patches.map(p => Number(/^round-(\d+)\.patch$/.exec(path.basename(p))[1])).sort((a, b) => a - b);
  return { exists: true, dir: dir, patches: patches, metas: metas, bytes: all.reduce((s, p) => s + fs.statSync(p).size, 0),
    newest: nums.length ? nums[nums.length - 1] : null,
    newestAge: patches.length ? patches.map(ageDays).sort((a, b) => a - b)[0] : null };
})();

/* ---- 报告部分：默认**不进删除计划**（停车区只有显式 --only=park 才可能被删）---- */
console.log("\n报告（默认不进删除计划）：");
console.log("  · 证据包 data/loop_briefs/：" + BRIEFS.all.length + " 个 / " + mb(BRIEFS.bytes) +
  (BRIEFS.note ? "（" + BRIEFS.note + "）" : "；孤儿 " + BRIEFS.orphans.length + " 个（轮次已不在台账里，台账还剩 " + BRIEFS.keptN + " 轮）") +
  " —— " + (BRIEFS.note ? "**判不了 ⇒ 本次一个都不动**" : (ONLY.indexOf("briefs") >= 0 ? "本次**在计划里**" : "只报不做（加 `--only=briefs` 才会删）")));
console.log("      ⚠ 证据包与台账**同寿命**、且是那一轮的**唯一**诊断证据（不可重生成）⇒ 默认**永不删**；" +
  "清孤儿要显式 `--only=briefs --days=N --apply`（按 mtime 年龄，且台账读不出来时一律不删）");
if (BRIEFS.missing && BRIEFS.missing.length) console.log("      ⚠ **反过来看**：台账里有 " + BRIEFS.missing.length + " 轮**找不到证据包**（第 " +
  BRIEFS.missing.map(f => f.label).join("、") + " 轮）—— 那是那些轮唯一的诊断证据，**删了就重生成不了**" +
  "（上面那行只数「孤儿」= 台账里没有的，这个方向 §N65 才补上）");
console.log("  · 回滚留证 data/loop_botched/：" + (BOTCHED.exists
  ? BOTCHED.patches.length + " 个 patch / " + BOTCHED.metas.length + " 个 meta / " + mb(BOTCHED.bytes) +
    (BOTCHED.newest ? "（最新 round-" + BOTCHED.newest + "，" + Math.floor(BOTCHED.newestAge) + " 天前）" : "") +
    (BOTCHED.patches.length === BOTCHED.metas.length ? "" : "；⚠ patch 与 meta **数量不一致**（可能只写了一半）")
  : "**不存在**（还没有轮次因门红回滚过）") + " —— 只报不删（本项**没有**删除档位）");
console.log("      ⚠ 那是**回滚前唯一的一份副本**（N43）：取回用 `git apply <patch>`；`npm run loop:status` 也逐条列它、" +
  "并**真去磁盘看还在不在** ⇒ 要清只能人工确认已取回之后自己删（本脚本不代劳）");
/* ★ N144：**数据根里的环路留证存量**（隔离副本 / 形状留证 / 写台账的中间文件 / 并发留证 / 锁）——
 *   此前这份报告**完全不认识它们**（实测 2026-09-28：临时根里放齐这几类，报告一个字都没有），
 *   而它们和 `loop_botched/` 同级：**不可重生成的现场**。口径与 `--status` 的 `rootEvidence` **同一实现**。 */
const EV_DIR = (() => { try { return require("../data_root.js").DATA; } catch (e) { return path.join(ROOT, "data"); } })();   /* 与上面两处同口径（`DATA` 在那边是 IIFE 内的局部量） */
/* ⚠ 这份脚本会被三个套件**单独复制进临时树**跑（`test_archive_park.js` / `test_loop_ledger_view.js` /
 *   `test_loop_regressions.js`：那些树里没有 `src/core/`）⇒ require 必须**兜住**，否则清理器在夹具里直接起不来
 *   （实测 2026-09-28：`npm run check` 里 `test_archive_park.js` 就是这么红的 —— `MODULE_NOT_FOUND`）。
 *   兜不住就**如实说判不了**，不许静默当成"没有留证"。 */
let ROOT_EV = { files: [], bytes: 0, kinds: {}, error: "读不到 `loop_ledger.js`（这个 `scripts/` 是临时夹具的副本）⇒ **判不了**" };
try { ROOT_EV = require("../src/core/loop_ledger.js").rootEvidenceFacts(EV_DIR); } catch (e) { /* 见上 */ }
const evKinds144 = Object.keys(ROOT_EV.kinds).sort().map(k => k + " " + ROOT_EV.kinds[k]).join(" · ");
console.log("  · 数据根留证：" + (ROOT_EV.error ? ROOT_EV.error : ROOT_EV.files.length + " 份 / " + mb(ROOT_EV.bytes) + (evKinds144 ? "（" + evKinds144 + "）" : "（没有）")) +
  " —— 只报不删（本项**没有**删除档位）");
if (!ROOT_EV.error) console.log("      ⚠ 都是**不可重生成**的现场：`.corrupt-*`/`.shape-*` = 当时那份的**原样副本**、" +
  "`.tmp` = 写台账没做完的痕迹、`.conflict-*` 用 `node scripts/loop.js --merge-conflicts` 并回、`loop.lock` 用 `--break-lock` 处置 " +
  "⇒ `npm run loop:status` 的 `rootEvidence` 与这里**同源**；要清只能人工确认已处理之后自己删");
if (PARK.skipped) console.log("  · 停车区：" + PARK.skipped);
else if (PARK.error) console.log("  · 停车区：读不出来（" + PARK.error + "）");
else if (!PARK.exists) console.log("  · 停车区 backups/roadmap-archive/：**不存在**（保留期还没移出过任何季度）");
else console.log("  · 停车区 backups/roadmap-archive/：" + PARK.quarters.length + " 季 / " + PARK.all.length + " 个文件 / " +
  mb(PARK.mdBytes + PARK.gzBytes) + "（未压缩 .md " + PARK.md.length + " 个 " + mb(PARK.mdBytes) +
  "，压缩后实测 " + mb(PARK.mdGzForecast) + "；已压缩 .gz " + PARK.gz.length + " 个 " + mb(PARK.gzBytes) + "）" +
  (PARK.stray.length ? "；另有 " + PARK.stray.length + " 个非季度文件（不碰）" : "") + (PARK.oldest ? "；最旧 " + PARK.oldest : ""));
console.log("      ⚠ 停车区**默认永不删**：里面的季度不可重生成 → 删除要**显式** `--only=park --apply`，" +
  "且逐文件先验「内容在 git 里能逐字节取回」（验不过要 `--force`）；压缩用 `node scripts/archive_roadmap.js --apply`（默认压）");
if (PARK.exists && !PARK.gitAvailable) console.log("      ⚠ 这里不在 git 仓库里（或 git 不可用）⇒ **任何停车区文件都验不过**，`--only=park` 只会空转（要删得 `--force`）");
if (parkDue.length) {
  console.log("      · 已到期（季度结束 > " + DAYS + " 天）：" + parkDue.length + " 个 / " + mb(parkDue.reduce((s, x) => s + x.bytes, 0)) +
    " —— " + (ONLY.indexOf("park") >= 0 ? "本次**在计划里**" : "只报不做（加 `--only=park` 才会删）"));
  parkDue.slice(0, 6).forEach(x => console.log("        " + x.quarter + "  " + x.f + "  " + mb(x.bytes) + "  " +
    (x.inGit ? "✓ git 里可取回" : "⚠ git 里取不回来")));
  if (parkDue.length > 6) console.log("        … 其余 " + (parkDue.length - 6) + " 个同理");
}
if (unreached.length) {
  console.log("  · backups/ 里**判据碰不到**的字节 —— " + unreached.length + " 项 / 共 " +
    mb(unreached.reduce((s, x) => s + x.unreached, 0)) + "（本脚本只按 `*.bak / *.pre400 / *.tar.gz` 文件名匹配）：");
  unreached.slice(0, 6).forEach(x => console.log("      " + path.relative(ROOT, x.p) + "  " + x.n + " 文件  " +
    "碰不到 " + mb(x.unreached) + (x.reached > 1024 ? " / 共 " + mb(x.bytes) + "（其中 " + mb(x.reached) + " 会被判据清）" : " / 共 " + mb(x.bytes))));
  if (unreached.length > 6) console.log("      … 其余 " + (unreached.length - 6) + " 项同理");
  console.log("      逐目录退役判据见 `docs/停车区清理方案.md` §3（这些不是「可重生成」，别混进批量删除）");
}
if (pendingHits.length) {
  const pb = pendingHits.reduce((s, f) => s + fs.statSync(f).size, 0);
  console.log("  · 判据**匹配到、但还没到 " + DAYS + " 天**的 " + pendingHits.length + " 个 / " + mb(pb) +
    "（到点会自动进计划，不用管）：" + pendingHits.slice(0, 4).map(f => path.relative(ROOT, f)).join("、") + (pendingHits.length > 4 ? " …" : ""));
}
/* 选中集合：`--only` 只筛**默认类别**；停车区**只有显式点名** `--only=park` 才可能进删除计划，
 * 且逐文件要求 `inGit`（或显式 `--force`）。⇒ "忘了加 --only 就顺手删掉审计链"这条路不存在。 */
const selected = ONLY.length ? plan.filter(x => ONLY.indexOf(x.cat) >= 0) : plan;
if (ONLY.indexOf("park") >= 0) {
  if (parkBlocked.length && !FORCE) console.log("\n⚠ 停车区有 " + parkBlocked.length + " 个已到期但**git 里取不回来** ⇒ 本次**不删**（要删加 `--force`，不可逆）：" +
    parkBlocked.slice(0, 4).map(x => path.basename(x.p)).join("、") + (parkBlocked.length > 4 ? " …" : ""));
  parkPlan.filter(x => x.inGit || FORCE).forEach(x => selected.push(x));
}
if (ONLY.indexOf("briefs") >= 0) {
  /* 台账读不出来 ⇒ `note` 非空 ⇒ **一个都不删**（"判不了"不等于"都是孤儿"）。 */
  if (BRIEFS.note) console.log("\n" + BRIEFS.note);
  else {
    const due = BRIEFS.orphans.filter(p => ageDays(p) > DAYS);
    due.forEach(p => selected.push({ cat: "briefs", p: p, bytes: fs.statSync(p).size, why: "孤儿证据包（轮次已不在台账里，> " + DAYS + " 天）" }));
    console.log("\n证据包：孤儿 " + BRIEFS.orphans.length + " 个，其中 > " + DAYS + " 天的 " + due.length + " 个" +
      (due.length ? " ⇒ **本次在计划里**" : "（都还年轻，不动）"));
  }
}
if (!APPLY) {
  console.log("\n（dry-run：什么都没删。确认后加 --apply；只想清一类用 --only=" + Object.keys(cats).concat(["park", "briefs"]).join(",") + "）");
  process.exit(0);
}
let freed = 0, failed = 0;
selected.forEach(x => {
  try { fs.rmSync(x.p, { force: true }); freed += x.bytes; }
  catch (e) { failed++; console.log("  ✗ 删不掉 " + path.relative(ROOT, x.p) + "：" + e.message); }
});
const parkN = selected.filter(x => x.cat === "park").length;
console.log("\n✓ 已删除 " + (selected.length - failed) + " 个（其中停车区 " + parkN + " 个），释放 " + mb(freed) + (failed ? "；失败 " + failed + " 个" : ""));
