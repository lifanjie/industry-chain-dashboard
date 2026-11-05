/* =============================================================================
 * test_archive_park.js — **归档器与清理器**的端到端契约（全程在临时目录里跑真脚本，零副作用）
 *
 * 为什么单列一套（2026-09-28，N102）：这两节原本住在 `test/test_constraints.js` 里，而那一套贴着
 *   lint 的文件长度棘轮（基线 577 + 容差 5）⇒ 任何新判据都无处可放。lint 的指引是
 *   「热点文件只许拆分、不许加长」（本仓已按这条拆过五次套件），于是照办。
 *
 * 这一套守的都是**不可逆**的事：
 *   · 归档区**分片**：装不下就另起一片、**既有分片一律不改写**、`--rebalance` 逐字节重分（可回滚）；
 *   · 保留期：移出的季度进停车区（**只移不删**），逐个分片验「内容能否从 git 逐字节取回」；
 *   · 清理器：默认路径（含全量 `--apply`）**永远不碰**停车区；显式 `--only=park --apply` 也只删
 *     「与 `HEAD:docs/roadmap/<同名>` 逐字节相同」的，取不回来的要额外 `--force`；
 *     年龄按**季度结束日**算（当季永不删）。
 *   ⚠ 真 `backups/` 与真 `docs/roadmap/` 一个都不碰 —— 全在 `mkdtempSync` 的临时目录里。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const zlib = require("zlib");
const os = require("os"), { execFileSync } = require("child_process");
const DIR = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");
/* ★ N224：把要跑的工具**连同它在 `scripts/` 里的同目录依赖**一起拷进沙箱（递归跟 `require("./x.js")`，带去重）。
 *   来历：沙箱以前只拷一只 `archive_roadmap.js` ⇒ 它一旦 `require("./roadmap_sections.js")`（本轮拆出），
 *   沙箱里立刻 `MODULE_NOT_FOUND` ⇒ 整套红（实测 2026-09-30）。定义在**模块作用域**：三个 section 都要用。
 *   ⚠ 箭头函数里**没有自己的 `arguments`**（模块作用域下那是 CJS 包装器的 `module`）⇒ 去重表必须显式传参。 */
const copyTool = (tmp, file, seen) => {
  const s = seen || {};
  if (s[file]) return; s[file] = 1;
  fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
  fs.copyFileSync(path.join(DIR, "scripts", file), path.join(tmp, "scripts", file));
  const src = fs.readFileSync(path.join(DIR, "scripts", file), "utf8");
  /* ★ N246：**跨目录**的 require 也要跟（`require("../src/shared/x.js")`）—— 归档器接了共享入参闸门之后，
   *   沙箱里少那一只就 `MODULE_NOT_FOUND`（实测 2026-09-30：整套红在「把真脚本复制到临时目录」这一层）。
   *   ⚠ 目标路径要**相对 `scripts/`** 算（`<tmp>/scripts/../src/…` = `<tmp>/src/…`），不是相对 `<tmp>`。 */
  [...src.matchAll(/require\("(\.\.\/[\w./-]+\.js)"\)/g)].forEach(m => {
    const p = path.join(tmp, "scripts", m[1]);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.copyFileSync(path.join(DIR, "scripts", m[1]), p);
  });
  [...src.matchAll(/require\("\.\/([\w.-]+\.js)"\)/g)].forEach(m => copyTool(tmp, m[1], s));
};

section("1. 归档器分片（端到端，临时目录，零副作用）");
{
  /* 为什么必须测：上一轮修归档器时，两个 bug 都是"**跑第二次**才暴露"的
   *   （索引过期 / 索引叠份），而本轮修 `quarterOf` 又踩了第三个：
   *   `/-?\d*\.md$/` 会把 `2026-Q3.md` 的 3 也吃掉 ⇒ 得到 `2026-Q` ⇒ `existingShards()` 找不到文件
   *   ⇒ **分片逻辑静默失效、一个文件都不拆**（dry-run 只字不提超限）。
   *   这类"静默不做事"只有端到端跑一遍才看得见，所以这里把**真脚本**复制到临时目录里跑。 */
  const os = require("os"), { execFileSync } = require("child_process");
  const mkSec = (id, lines, date) => "## " + id + "、合成节（" + date + "）\n" +
    Array.from({ length: lines }, (_, k) => "第 " + k + " 行内容").join("\n");
  const secsOf = t => (t.match(/^## /gm) || []).length;
  const bodyHash = t => t.split(/^(?=## )/m).filter(s => /^## /.test(s)).map(s => sha1(s.replace(/\s+$/, ""))).sort();
  const runArch = (dir, args) => execFileSync(process.execPath, ["scripts/archive_roadmap.js"].concat(args), { cwd: dir, encoding: "utf8" });

  function sandbox(mainSecs, mainLines, archText) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh_arch_"));
    fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "docs", "roadmap"), { recursive: true });
    copyTool(tmp, "archive_roadmap.js");
    fs.writeFileSync(path.join(tmp, "docs", "roadmap.md"),
      "# 合成 roadmap\n\n> 仅测试用\n\n" + Array.from({ length: mainSecs }, (_, i) => mkSec("§" + i, mainLines, "2026-09-26")).join("\n\n") + "\n");
    if (archText != null) fs.writeFileSync(path.join(tmp, "docs", "roadmap", "2026-Q3.md"), archText);
    return tmp;
  }
  const filesIn = tmp => { const d = path.join(tmp, "docs", "roadmap"); return fs.readdirSync(d).filter(f => f.endsWith(".md")).sort(); };
  const readIn = (tmp, f) => fs.readFileSync(path.join(tmp, "docs", "roadmap", f), "utf8");
  function sha1(s) { return require("crypto").createHash("sha1").update(s).digest("hex").slice(0, 12); }

  /* ① rebalance：超限片必须被拆开（这正是 quarterOf 那个 bug 的回归守卫 —— 它坏掉时这里拆不开） */
  const t1 = sandbox(12, 40, "# 归档\n\n" + Array.from({ length: 8 }, (_, i) => mkSec("A" + i, 80, "2026-08-01")).join("\n\n") + "\n");
  try {
    const before = bodyHash(readIn(t1, "2026-Q3.md"));
    /* ★ N251：**先看 dry-run 报的行数**，再由 `--apply` 兑现 —— 旧实现报的是"各节行数之和"（不含文件头、
     *   也不去每节被 trim 的尾空行）⇒ 与磁盘上的行数系统性对不上。 */
    const dryReb = runArch(t1, ["--rebalance", "--max-lines=300"]);
    const planReb = (dryReb.match(/(2026-Q3(?:-\d+)?\.md)\((\d+) 行\)/g) || []).map(s => {
      const m = s.match(/(2026-Q3(?:-\d+)?\.md)\((\d+) 行\)/); return { name: m[1], lines: Number(m[2]) };
    });
    const out = runArch(t1, ["--rebalance", "--apply", "--max-lines=300"]);
    const fs1 = filesIn(t1);
    const lens = fs1.map(f => readIn(t1, f).split("\n").length);
    chk("★ rebalance 把超限片拆成多片（quarterOf 坏掉时会静默不拆）", fs1.length >= 3, fs1.length + " 个文件：" + fs1.join(","));
    chk("★ N251：重排报告里每片报的行数 == 磁盘上的真行数（且每一片都被点名）—— 旧实现报的是「各节行数之和」，系统性偏小",
      planReb.length === fs1.length && fs1.every(f => {
        const p = planReb.filter(x => x.name === f)[0];
        return p && p.lines === readIn(t1, f).split("\n").length;
      }),
      "计划 " + planReb.map(x => x.name + ":" + x.lines).join(",") + " ｜ 磁盘 " + fs1.map((f, i) => f + ":" + lens[i]).join(","));
    chk("★ 每片 ≤ max+10 行", lens.every(n => n <= 310), lens.join("/"));
    const after = fs1.flatMap(f => bodyHash(readIn(t1, f)));
    chk("★ 节内逐字节、零丢失", JSON.stringify(before) === JSON.stringify(after.filter(h => before.indexOf(h) >= 0).sort()) && after.length === before.length,
      before.length + " 节 → " + after.length + " 节");
    chk("主文件索引列出全部分片", fs1.every(f => fs.readFileSync(path.join(t1, "docs", "roadmap.md"), "utf8").indexOf(f) > 0));
    const sig = filesIn(t1).map(f => readIn(t1, f)).join("\u0000");
    runArch(t1, ["--rebalance", "--apply", "--max-lines=300"]);
    chk("★ 幂等（再跑一次字节不变）", filesIn(t1).map(f => readIn(t1, f)).join("\u0000") === sig);
    /* --max-lines=0 = 不限 ⇒ 不应再分片 */
    const t0 = sandbox(4, 30, "# 归档\n\n" + Array.from({ length: 20 }, (_, i) => mkSec("B" + i, 60, "2026-08-01")).join("\n\n") + "\n");
    try {
      runArch(t0, ["--rebalance", "--apply", "--max-lines=0"]);
      chk("--max-lines=0 = 不限（不分片）", filesIn(t0).length === 1, filesIn(t0).join(","));
    } finally { fs.rmSync(t0, { recursive: true, force: true }); }
  } finally { fs.rmSync(t1, { recursive: true, force: true }); }

  /* ② 追加：分片分配 + **既有片绝不改写**（两种情形分开断言，别混为一谈） */
  /* ②a 既有片"满但未超限"：新节必须去新片，且所有片都 ≤ max */
  const t2 = sandbox(12, 40, "# 归档\n\n" + Array.from({ length: 2 }, (_, i) => mkSec("C" + i, 45, "2026-08-01")).join("\n\n") + "\n");
  try {
    const fullBefore = readIn(t2, "2026-Q3.md");
    chk("②a 前置：既有片满但未超限", fullBefore.split("\n").length <= 100, fullBefore.split("\n").length + " 行 ≤ 100");
    runArch(t2, ["--keep=6", "--apply", "--max-lines=100"]);
    const fs2 = filesIn(t2);
    chk("★ 追加时另起分片、并把新节**分散**到多片（不一次塞满一片）", fs2.length >= 3, fs2.join(","));
    chk("★ 既有片**未被改写**（逐字节相同）", readIn(t2, "2026-Q3.md") === fullBefore);
    chk("★ 所有片 ≤ max+10 行", fs2.every(f => readIn(t2, f).split("\n").length <= 110),
      fs2.map(f => readIn(t2, f).split("\n").length).join("/"));
    chk("搬走的节还在（节数守恒）", secsOf(fs2.map(f => readIn(t2, f)).join("\n")) === 2 + 6,
      "归档区 " + secsOf(fs2.map(f => readIn(t2, f)).join("\n")) + " 节（原 2 + 搬入 6）");
  } finally { fs.rmSync(t2, { recursive: true, force: true }); }

  /* ②b 既有片"已经超限"：不许往里追加（那会让它更胖），只能另起；重排是 --rebalance 的活 */
  const t3 = sandbox(12, 40, "# 归档\n\n" + Array.from({ length: 2 }, (_, i) => mkSec("D" + i, 90, "2026-08-01")).join("\n\n") + "\n");
  try {
    const overBefore = readIn(t3, "2026-Q3.md");
    chk("②b 前置：既有片已超限", overBefore.split("\n").length > 100, overBefore.split("\n").length + " 行 > 100");
    runArch(t3, ["--keep=6", "--apply", "--max-lines=100"]);
    chk("★ 已超限的旧片**一个字节都不动**", readIn(t3, "2026-Q3.md") === overBefore);
    chk("★ 新节全部写到新片（新片 ≤ max+10）", filesIn(t3).filter(f => f !== "2026-Q3.md")
      .every(f => readIn(t3, f).split("\n").length <= 110), filesIn(t3).join(","));
  } finally { fs.rmSync(t3, { recursive: true, force: true }); }

  /* ③ 多季度并存：各季度分片**各自从 1 编号**、不串季、当前季度不动、索引按 (季度,片号) 排序 */
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh_mq_"));
    fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "docs", "roadmap"), { recursive: true });
    copyTool(tmp, "archive_roadmap.js");
    const d2 = ["2026-05-10", "2026-05-11", "2026-05-12", "2026-05-13"];
    const d3 = ["2026-08-10", "2026-08-11", "2026-08-12", "2026-08-13"];
    const d4 = ["2026-11-10", "2026-11-11"];
    fs.writeFileSync(path.join(tmp, "docs", "roadmap.md"), ["# 合成", ""].concat(
      d2.map((d, i) => mkSec("Q2-" + i, 60, d)), d3.map((d, i) => mkSec("Q3-" + i, 60, d)),
      d4.map((d, i) => mkSec("Q4-" + i, 30, d))).join("\n\n") + "\n");
    fs.writeFileSync(path.join(tmp, "docs", "roadmap", "2026-Q2.md"), "# Q2\n\n" + mkSec("OLD2", 40, "2026-04-01") + "\n");
    fs.writeFileSync(path.join(tmp, "docs", "roadmap", "2026-Q3.md"), "# Q3\n\n" +
      ["2026-07-01", "2026-07-02", "2026-07-03", "2026-07-04", "2026-07-05", "2026-07-06"].map((d, i) => mkSec("OLD3-" + i, 90, d)).join("\n\n") + "\n");
    fs.writeFileSync(path.join(tmp, "docs", "roadmap", "2026-Q3-2.md"), "# Q3 续\n\n" + mkSec("OLD3b", 90, "2026-08-01") + "\n");
    const quartersIn = f => [...new Set((readIn(tmp, f).match(/（(\d{4})-(\d{2})-\d{2}）/g) || [])
      .map(s => { const m = s.match(/(\d{4})-(\d{2})/); return m[1] + "-Q" + Math.ceil(Number(m[2]) / 3); }))];
    const orderKey = f => [f.replace(/-\d+\.md$/, "").replace(/\.md$/, ""), Number((f.match(/-(\d+)\.md$/) || [])[1] || 1)];
    try {
      runArch(tmp, ["--apply", "--max-lines=500"]);
      const fs3 = filesIn(tmp);
      const seqOf = q => fs3.filter(f => f.indexOf(q) === 0).map(f => Number((f.match(/-(\d+)\.md$/) || [])[1] || 1)).sort((a, b) => a - b);
      chk("③ 每个季度**各自从 1 编号**且连续", ["2026-Q2", "2026-Q3"].every(q => {
        const s = seqOf(q); return s.length > 0 && s[0] === 1 && s.every((n, i) => n === i + 1);
      }), "Q2=" + JSON.stringify(seqOf("2026-Q2")) + " Q3=" + JSON.stringify(seqOf("2026-Q3")));
      chk("③ 当前季度（Q4）不被归档、仍留在主文件",
        !fs3.some(f => f.indexOf("2026-Q4") === 0) &&
        (fs.readFileSync(path.join(tmp, "docs", "roadmap.md"), "utf8").match(/## Q4-/g) || []).length === 2,
        "归档区无 Q4 文件，主文件仍有 2 节");
      chk("③ 不串季（同一文件只含一个季度的节）", fs3.every(f => quartersIn(f).length === 1),
        fs3.map(f => f + ":" + quartersIn(f).join("/")).join(" "));
      const idxOrder = (fs.readFileSync(path.join(tmp, "docs", "roadmap.md"), "utf8").match(/> · \[docs\/roadmap\/([^\]]+)\]/g) || [])
        .map(s => s.replace(/> · \[docs\/roadmap\//, "").replace(/\]/, ""));
      const expect = fs3.slice().sort((a, b) => {
        const ka = orderKey(a), kb = orderKey(b);
        return ka[0] === kb[0] ? ka[1] - kb[1] : (ka[0] < kb[0] ? -1 : 1);
      });
      chk("★ 索引按 (季度, 片号) 排序 —— 片 1 在片 2 之前（**不是**字典序）",
        JSON.stringify(idxOrder) === JSON.stringify(expect) &&
        idxOrder.indexOf("2026-Q3.md") < idxOrder.indexOf("2026-Q3-2.md"),
        "索引 " + idxOrder.join(",") + " ｜ 期望 " + expect.join(","));
      /* 快照取在**归档之后、重排之前** —— 重排只该搬运，不该增删节 */
      const before3 = fs3.flatMap(f => bodyHash(readIn(tmp, f)));
      runArch(tmp, ["--rebalance", "--apply", "--max-lines=500"]);
      const fs4 = filesIn(tmp);
      const after3 = fs4.flatMap(f => bodyHash(readIn(tmp, f)));
      chk("③ 重排后所有片 ≤ max+10（每季独立重排）", fs4.every(f => readIn(tmp, f).split("\n").length <= 510),
        fs4.map(f => readIn(tmp, f).split("\n").length).join("/"));
      chk("★ ③ 多季度一起重排：节内逐字节、零丢失",
        after3.length === before3.length && before3.every(h => after3.indexOf(h) >= 0),
        before3.length + " 节 → " + after3.length + " 节");
      chk("③ 重排不串季（仍每文件单季度）", fs4.every(f => quartersIn(f).length === 1));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  /* ④ 保留期 `--keep-quarters=N`：`docs/roadmap/` 只留最近 N 季，更早的**移出仓库**（不是删）
   *   —— 停车区是 `backups/`（`.gitignore` 忽略）⇒ 离开版控但仍在本机。
   *   为什么必须端到端测：这条路径**只在"磁盘上真有 >N 个季度"时才做事**，
   *   而本仓当前只有 1 个季度 ⇒ 真仓里跑它永远是 no-op，"移错了/删了"永远看不出来。 */
  const QSET = [["2025-Q1", "2025-02-10"], ["2025-Q2", "2025-05-10"], ["2025-Q3", "2025-08-10"],
    ["2025-Q4", "2025-11-10"], ["2026-Q1", "2026-02-10"], ["2026-Q2", "2026-05-10"]];
  function quarterSandbox() {
    const tmp = sandbox(2, 30, null);            /* 主文件 2 节都落在 2026-Q3 ⇒ 本次无节可搬，单看保留期 */
    QSET.forEach(([q, d]) => fs.writeFileSync(path.join(tmp, "docs", "roadmap", q + ".md"),
      "# 归档 " + q + "\n\n" + mkSec("K" + q, 40, d) + "\n"));
    return tmp;
  }
  const parkOf = tmp => {
    const d = path.join(tmp, "backups", "roadmap-archive");
    return fs.existsSync(d) ? fs.readdirSync(d).sort() : [];
  };
  const KEEP4 = ["2025-Q3.md", "2025-Q4.md", "2026-Q1.md", "2026-Q2.md"];   /* 最近 4 季 */
  const DROP4 = ["2025-Q1.md", "2025-Q2.md"];                              /* 更早的 2 季 */
  const t6 = quarterSandbox();
  try {
    runArch(t6, ["--keep-quarters=4"]);          /* dry-run：只报不做 */
    chk("④ dry-run 不搬（保留期同样先看不做）", filesIn(t6).length === 6 && parkOf(t6).length === 0,
      filesIn(t6).length + " 季 / 停车区 " + parkOf(t6).length);
    const before6 = {}; filesIn(t6).forEach(f => before6[f] = readIn(t6, f));
    runArch(t6, ["--keep-quarters=4", "--apply"]);
    const kept6 = filesIn(t6), park6 = parkOf(t6);
    const parkDir6 = path.join(t6, "backups", "roadmap-archive");
    const unzip = f => zlib.gunzipSync(fs.readFileSync(path.join(parkDir6, f))).toString("utf8");
    chk("★ ④ 保留期 4 季 ⇒ docs/roadmap/ 只剩最近 4 季、更早的被移出",
      JSON.stringify(kept6) === JSON.stringify(KEEP4), kept6.join(","));
    chk("★ ④ 被移出的季度落到 backups/roadmap-archive/ 且**默认压成 .md.gz**（保留期只移不删）",
      JSON.stringify(park6) === JSON.stringify(DROP4.map(f => f + ".gz")), park6.join(","));
    chk("★ ④ 压缩后仍**逐字节**等于搬运前（gunzip 后比对，不是「看着像」）",
      park6.every(f => unzip(f) === before6[f.replace(/\.gz$/, "")]),
      park6.length + " 个文件：" + park6.join(","));
    chk("★ ④ 零丢失：6 季的内容全在（4 留 + 2 压在停车区）",
      kept6.concat(park6).length === 6 && kept6.every(f => readIn(t6, f) === before6[f]),
      "留 " + kept6.length + " / 移 " + park6.length);
    const idx6 = fs.readFileSync(path.join(t6, "docs", "roadmap.md"), "utf8");
    chk("④ 索引只列保留的 4 季（被移出的不再列）",
      kept6.every(f => idx6.indexOf(f) > 0) && park6.every(f => idx6.indexOf(f) < 0),
      "索引里 park 命中 " + park6.filter(f => idx6.indexOf(f) >= 0).join(","));
    chk("★ ④ 索引写明保留期与去处（读者知道去哪找旧节）",
      /保留期 4 季/.test(idx6) && /backups\/roadmap-archive/.test(idx6));
    const sig6 = kept6.join(",") + "|" + park6.join(",");
    runArch(t6, ["--keep-quarters=4", "--apply"]);      /* 幂等：不许把停车区搬回来，也不许二次移出 */
    chk("★ ④ 幂等（再跑一次既不搬回、也不二次移出）", filesIn(t6).join(",") + "|" + parkOf(t6).join(",") === sig6,
      filesIn(t6).join(",") + " | " + parkOf(t6).join(","));
  } finally { fs.rmSync(t6, { recursive: true, force: true }); }

  const t7 = quarterSandbox();                   /* `--keep-quarters=0` = 关闭清理 */
  try {
    runArch(t7, ["--keep-quarters=0", "--apply"]);
    chk("★ ④ --keep-quarters=0 ⇒ 一季都不移（仍 6 季、停车区为空）",
      filesIn(t7).length === 6 && parkOf(t7).length === 0, filesIn(t7).length + " 季");
    chk("④ 关闭清理时索引写的是「不限」",
      /保留期：\*\*不限\*\*/.test(fs.readFileSync(path.join(t7, "docs", "roadmap.md"), "utf8")));
  } finally { fs.rmSync(t7, { recursive: true, force: true }); }

  const t8 = quarterSandbox();                   /* 非法的 N 必须**报错**，不能静默当成 0/NaN */
  try {
    let code = 0, msg = "";
    try { runArch(t8, ["--keep-quarters=abc", "--apply"]); } catch (e) { code = e.status; msg = String(e.stdout || "") + String(e.stderr || ""); }
    chk("★ ④ --keep-quarters 非整数 ⇒ 退出码 1（NaN 静默降级会绕过保留期）", code === 1 && /keep-quarters/.test(msg),
      "exit=" + code + " " + msg.trim().split("\n").pop());
    chk("④ 报错时**没动**任何文件", filesIn(t8).length === 6 && parkOf(t8).length === 0);
  } finally { fs.rmSync(t8, { recursive: true, force: true }); }

  /* ⑤ 停车区的压缩与"不碰杂项"：默认压（内容一字不丢）+ `--no-park-gzip` 保留原文 + 只认季度名 */
  const t9 = quarterSandbox();
  try {
    const parkDir9 = path.join(t9, "backups", "roadmap-archive");
    fs.mkdirSync(parkDir9, { recursive: true });
    const stray1 = "不是季度文件（谁放这儿的）\n", stray2 = "# notes\n\n普通 markdown，不以 年-季 开头\n";
    fs.writeFileSync(path.join(parkDir9, "读我.txt"), stray1);
    fs.writeFileSync(path.join(parkDir9, "notes.md"), stray2);
    const before9 = {}; filesIn(t9).forEach(f => before9[f] = readIn(t9, f));
    runArch(t9, ["--keep-quarters=4", "--apply", "--no-park-gzip"]);
    chk("★ ⑤ --no-park-gzip ⇒ 停车区保留原始 .md（可直接 grep / 编辑器读）",
      JSON.stringify(parkOf(t9)) === JSON.stringify(DROP4.concat(["notes.md", "读我.txt"]).sort()), parkOf(t9).join(","));
    chk("⑤ 保留原文时内容与搬运前逐字节相同",
      DROP4.every(f => fs.readFileSync(path.join(parkDir9, f), "utf8") === before9[f]));
    runArch(t9, ["--keep-quarters=4", "--apply"]);          /* 默认压：只压季度 .md，杂项一动不动 */
    chk("★ ⑤ 默认压缩只压季度文件，停车区里的杂项**一个都不碰**",
      JSON.stringify(parkOf(t9)) === JSON.stringify(["2025-Q1.md.gz", "2025-Q2.md.gz", "notes.md", "读我.txt"]),
      parkOf(t9).join(","));
    chk("★ ⑤ 杂项内容原样（没被压、没被移、没被删）",
      fs.readFileSync(path.join(parkDir9, "读我.txt"), "utf8") === stray1 &&
      fs.readFileSync(path.join(parkDir9, "notes.md"), "utf8") === stray2);
    chk("★ ⑤ 压缩后可原样取回（gunzip 逐字节等于搬运前）",
      ["2025-Q1.md", "2025-Q2.md"].every(f =>
        zlib.gunzipSync(fs.readFileSync(path.join(parkDir9, f + ".gz"))).toString("utf8") === before9[f]));
    const mtBefore = fs.statSync(path.join(parkDir9, "读我.txt")).mtimeMs;
    runArch(t9, ["--keep-quarters=4", "--apply"]);          /* 幂等：已压过的不再压 */
    chk("★ ⑤ 二次运行不重复压、也不报错（幂等）",
      JSON.stringify(parkOf(t9)) === JSON.stringify(["2025-Q1.md.gz", "2025-Q2.md.gz", "notes.md", "读我.txt"]) &&
      fs.statSync(path.join(parkDir9, "读我.txt")).mtimeMs === mtBefore);
  } finally { fs.rmSync(t9, { recursive: true, force: true }); }

  /* ⑥ M1 的守卫：**移出前**必须打印「这一季在 git 里能不能逐字节取回」——
   *   移进停车区之后再被删就真没了，所以这句警告是"删得放心"的唯一依据，不能静默。 */
  const { execFileSync: exec6 } = require("child_process");
  const t10 = quarterSandbox();                       /* 不在 git 仓库里 ⇒ 按「唯一副本」对待 */
  try {
    const out = runArch(t10, ["--keep-quarters=4"]);
    chk("★ ⑥ 不在 git 仓库里 ⇒ 移出前警告「无法判断能否取回、按唯一副本对待」",
      /保留期 4 季/.test(out) && /不在 git 仓库里/.test(out) && /唯一副本/.test(out),
      (out.split("\n").filter(l => /·\s*2025-Q1/.test(l))[0] || "").trim().slice(0, 100));
  } finally { fs.rmSync(t10, { recursive: true, force: true }); }

  const t11 = quarterSandbox();                       /* 真 git 仓库 + 已提交 ⇒ 报「✓ 都能取回」 */
  try {
    const g = a => exec6("git", a, { cwd: t11, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    g(["init", "-q"]); g(["config", "user.email", "t@t"]); g(["config", "user.name", "t"]);
    g(["add", "docs/roadmap"]); g(["commit", "-q", "-m", "arch"]);
    const out = runArch(t11, ["--keep-quarters=4"]);
    chk("★ ⑥ 归档分片在 git 里且内容一致 ⇒ 报「✓ N 个分片都能从 git 逐字节取回（之后删得放心）」",
      /✓ 1 个分片都能从 git 逐字节取回/.test(out), (out.split("\n").filter(l => /·\s*2025-Q1/.test(l))[0] || "").trim().slice(0, 100));
    fs.writeFileSync(path.join(t11, "docs", "roadmap", "2025-Q2.md"), "# 改过了没提交\n\n## 丁、改后（2025-05-10）\n新内容\n");
    const out2 = runArch(t11, ["--keep-quarters=4"]);
    chk("★ ⑥ 改过没提交的那一季 ⇒ 单独点名「1/1 个分片不在 git 里」（不因为同批别人在 git 就放过）",
      /⚠ 1\/1 个分片\*\*不在 git 里\*\*/.test(out2), (out2.split("\n").filter(l => /·\s*2025-Q2/.test(l))[0] || "").trim().slice(0, 100));
  } finally { fs.rmSync(t11, { recursive: true, force: true }); }

  /* ⑦ ★ N251：dry-run 的**计划行**必须与 `--apply` 真写下的东西**逐个对得上**（文件名 + 行数）
   *   来历（实测 2026-09-30）：计划行印的是「季度**基名** + 各节行数之和」——真写的是 `2026-Q3-9.md`、
   *   且因每节尾部空行被 trim 而少写 3 行（印 97 行、实插 94 行）⇒ 照 dry-run 去核对的人扑空、数字也对不上。
   *   另一条（同一族）：`docs/roadmap/` 不存在时 dry-run 抛 `ENOENT: scandir`（退出码 1 + 栈）——
   *   而它**刚刚**才印过「将归档 N 节 → docs/roadmap/…」。dry-run 的承诺是"未写盘"，所以是**读目录容错**，不是建目录。 */
  const t12 = sandbox(10, 30, null);
  try {
    /* 造"目标**不是**基名"的情形：Q3 的片 1 与片 2 都在 ⇒ 本次该往**片 2**追加（旧实现会印片 1） */
    fs.writeFileSync(path.join(t12, "docs", "roadmap", "2026-Q3.md"), "# Q3\n\n" + mkSec("OLD1", 20, "2026-07-01") + "\n");
    fs.writeFileSync(path.join(t12, "docs", "roadmap", "2026-Q3-2.md"), "# Q3 续\n\n" + mkSec("OLD2", 20, "2026-08-01") + "\n");
    const base12 = readIn(t12, "2026-Q3.md"), filesBefore12 = filesIn(t12).join(",");
    const parsePlan = out => (out.match(/([\w-]+\.md)（(\d+) 行，(?:新增|既有 \d+ \+ (\d+))/g) || []).map(s => {
      const m = s.match(/([\w-]+\.md)（(\d+) 行，(?:新增|既有 \d+ \+ (\d+))/);
      return { name: m[1], after: Number(m[2]), inserted: m[3] ? Number(m[3]) : Number(m[2]) };
    });
    const dry12 = runArch(t12, ["--keep=4", "--max-lines=2500"]);
    const plan12 = parsePlan(dry12);
    chk("★ N251：dry-run 不许写盘（文件清单与基片内容都要一模一样）",
      filesIn(t12).join(",") === filesBefore12 && readIn(t12, "2026-Q3.md") === base12, filesIn(t12).join(","));
    chk("★ N251：计划行点名的是**真正要写的分片**（此处是 `2026-Q3-2.md`），**不是**季度基名 —— 旧实现印的是 `docs/roadmap/2026-Q3.md`（片 1 根本不会被写）",
      plan12.length === 1 && plan12[0].name === "2026-Q3-2.md" && !/docs\/roadmap\/2026-Q3\.md/.test(dry12),
      "计划行：" + (dry12.split("\n").filter(l => /←/.test(l))[0] || "").trim());
    const shard12Before = readIn(t12, "2026-Q3-2.md").split("\n").length;
    runArch(t12, ["--keep=4", "--apply", "--max-lines=2500"]);
    const after12 = readIn(t12, "2026-Q3-2.md").split("\n").length;
    const p12 = plan12[0] || { after: -1, inserted: -1 };   /* ⚠ 解析不到就**判失败**（别让守卫自己抛错） */
    chk("★ N251：`--apply` 之后 —— 计划行报的**文件名与行数逐字兑现**（`after` == 磁盘上的真行数、`inserted` == 真增量），且基片一个字节没动",
      filesIn(t12).join(",") === filesBefore12 && after12 === p12.after && (after12 - shard12Before) === p12.inserted && readIn(t12, "2026-Q3.md") === base12,
      "计划 " + JSON.stringify(p12) + " ｜ 磁盘 " + shard12Before + " → " + after12);
    /* 跨多片：计划行必须把**每一片**都点名，数量与真写完后的文件数一致 */
    const t14 = sandbox(8, 30, null);
    try {
      fs.writeFileSync(path.join(t14, "docs", "roadmap", "2026-Q3.md"), "# Q3\n\n" + mkSec("OLD1", 20, "2026-07-01") + "\n");
      const dry14 = runArch(t14, ["--keep=2", "--max-lines=60"]);
      const plan14 = parsePlan(dry14);
      const names14 = new Set(plan14.map(x => x.name));
      runArch(t14, ["--keep=2", "--apply", "--max-lines=60"]);
      const lens14 = filesIn(t14).map(n => ({ n: n, disk: readIn(t14, n).split("\n").length, plan: (plan14.filter(x => x.name === n)[0] || {}).after }));
      chk("★ N251：跨多片时计划行**逐片点名**（片数 ≥2，含被追加的那个旧片），且每片报的行数 == 磁盘真行数",
        plan14.length >= 2 && names14.size === plan14.length && filesIn(t14).length === plan14.length && lens14.length > 0 && lens14.every(x => x.disk === x.plan),
        "计划 " + plan14.map(x => x.name + ":" + x.after).join(",") + " ｜ 磁盘 " + lens14.map(x => x.n + ":" + x.disk).join(","));
    } finally { fs.rmSync(t14, { recursive: true, force: true }); }
    /* 目录不存在：dry-run 不崩、也不建目录（旧实现 ENOENT + exit 1；建目录同样是"写盘"） */
    const t13 = sandbox(3, 30, null);
    try {
      fs.rmSync(path.join(t13, "docs", "roadmap"), { recursive: true, force: true });
      let dry13 = "", err13 = "";
      try { dry13 = runArch(t13, ["--keep=1"]); } catch (e) { err13 = String(e.stdout || "") + String(e.stderr || ""); }
      chk("★ N251：`docs/roadmap/` 不存在时 **dry-run 不崩**、仍印计划行，且**不建目录**（实测旧实现：ENOENT scandir、退出码 1 + 栈，而它上面刚印过「将归档 1 节」）",
        !!dry13 && /将归档 \d+ 节/.test(dry13) && /写入 1 个分片/.test(dry13) && !fs.existsSync(path.join(t13, "docs", "roadmap")),
        err13 ? "（真抛了）" + err13.trim().split("\n").pop() : (dry13.split("\n").filter(l => /←/.test(l))[0] || "").trim());
    } finally { fs.rmSync(t13, { recursive: true, force: true }); }
  } finally { fs.rmSync(t12, { recursive: true, force: true }); }
}


section("2. 清理器：停车区**默认不删**、显式点名也只删「git 里取的回」的（端到端，临时目录）");
{
  /* 为什么必须测：`cleanup.js` 是**破坏性**脚本（默认 dry-run、`--apply` 真删），而停车区里的季度
   *   **不可重生成**（可能连 git 里都没有）⇒ 两条不变量必须由机器守，不能只靠注释：
   *     ① 默认路径（含全量 `--apply`）**永远不碰**停车区；
   *     ② 显式 `--only=park --apply` 也只删「内容与 `HEAD:docs/roadmap/<同名>` 逐字节相同」的，
   *        取不回来的要额外 `--force`（且年龄按**季度结束日**算，当季永不删）。 */
  const os = require("os"), { execFileSync } = require("child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh_cl_"));
  const park = path.join(tmp, "backups", "roadmap-archive");
  fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
  fs.mkdirSync(park, { recursive: true });
  copyTool(tmp, "cleanup.js");
  copyTool(tmp, "archive_roadmap.js");           /* ⚠ 清理器是**spawn** 归档器的（`path.join(HERE,"scripts",…)`）⇒ 跟不了 require，得显式拷 */
  const md1 = "# 旧\n\n## 甲、旧节（2025-02-10）\n" + Array.from({ length: 30 }, (_, k) => "行 " + k).join("\n") + "\n";
  fs.writeFileSync(path.join(park, "2025-Q1.md"), md1);
  fs.writeFileSync(path.join(park, "2025-Q2.md.gz"), zlib.gzipSync(Buffer.from("# 旧 2\n\n## 乙、旧节（2025-05-10）\n内容\n")));
  /* ★ 2026-11-06：原写死 `2026-Q3` 当「当季」—— 过了 10-01 它就变成**已结束**的季度、会被 `--force` 删掉
   *   ⇒ 跨季度必红的时间炸弹。改成按本机日期算当前季度（当季按定义「未结束」⇒ 永不删）。 */
  const curQ = (() => { const d = new Date(); return d.getFullYear() + "-Q" + (Math.floor(d.getMonth() / 3) + 1); })();
  fs.writeFileSync(path.join(park, curQ + ".md"), "# 当季\n\n## 丙、当季（2026-09-10）\n当季不该被删\n");   /* 未结束 ⇒ 永不删 */
  /* 两类"报告要区分开"的东西：判据**永远碰不到**的目录 / 判据匹配到但**还没到期**的文件 */
  fs.mkdirSync(path.join(tmp, "backups", "dump"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "backups", "dump", "big.bin"), Buffer.alloc(4096, 7));
  fs.writeFileSync(path.join(tmp, "backups", "fresh.pre400"), "刚生成的副本，还没到 30 天\n");
  const runClean = args => execFileSync(process.execPath, ["scripts/cleanup.js"].concat(args), { cwd: tmp, encoding: "utf8" });
  const parkNow = () => fs.readdirSync(park).sort().join(",");
  try {
    /* ---- ① 不在 git 仓库里：怎么点都不许删，要 --force ---- */
    const out1 = runClean(["--apply", "--only=park", "--days=30"]);   /* 最危险的一条：APPLY + 点名 park */
    chk("★ 9 没有 git 佐证时，`--apply --only=park` 后停车区**一个都没少**",
      parkNow() === "2025-Q1.md,2025-Q2.md.gz," + curQ + ".md", parkNow());
    chk("★ 9 并且明说「git 里取不回来 ⇒ 本次不删、要 --force」（不让人以为清过了）",
      /取不回来/.test(out1) && /--force/.test(out1) && /本次\*\*不删\*\*|不删/.test(out1));
    chk("★ 9 未压缩的 .md 内容也没被动", fs.readFileSync(path.join(park, "2025-Q1.md"), "utf8") === md1);
    const out2 = runClean(["--apply"]);                       /* 全量 apply：停车区同样必须原地不动 */
    chk("★ 9 默认全量 `--apply` 也不动停车区（park 不进默认计划）", parkNow() === "2025-Q1.md,2025-Q2.md.gz," + curQ + ".md");
    chk("★ 9 报告点出停车区体量与「压缩后实测」预估（数字来自归档器的 --list-park）",
      /停车区 backups\/roadmap-archive\//.test(out2) && /压缩后实测/.test(out2),
      (out2.split("\n").filter(l => /停车区 backups/.test(l))[0] || "").trim().slice(0, 120));
    chk("★ 9 报告区分「判据碰不到」（dump/）与「匹配到但没到期」（fresh.pre400）—— 不混为一谈",
      /判据碰不到/.test(out2) && /还没到 30 天/.test(out2) && /backups[\\/]dump/.test(out2) && /fresh\.pre400/.test(out2));
    chk("★ 9 没到期的匹配文件**没被 --apply 删掉**（年龄判据真的生效）",
      fs.existsSync(path.join(tmp, "backups", "fresh.pre400")) && fs.existsSync(path.join(tmp, "backups", "dump", "big.bin")));
    const out3 = runClean(["--apply", "--only=park", "--days=30", "--force"]);
    chk("★ 9 `--force` 才删 —— 删掉**两个已结束**的季度，当季 `" + curQ + "`（未结束）仍在",
      parkNow() === curQ + ".md" && /已删除 2 个（其中停车区 2 个）/.test(out3), parkNow());
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  /* ---- ② 真 git 仓库：已提交的季度可安全删；**提交后又改过**的不许删（比的是内容不是路径） ---- */
  const tg = fs.mkdtempSync(path.join(os.tmpdir(), "dsh_clg_"));
  const parkG = path.join(tg, "backups", "roadmap-archive");
  fs.mkdirSync(path.join(tg, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(tg, "docs", "roadmap"), { recursive: true });
  fs.mkdirSync(parkG, { recursive: true });
  copyTool(tg, "cleanup.js");
  copyTool(tg, "archive_roadmap.js");            /* 同上：spawn 的那只必须显式拷 */
  const git = a => execFileSync("git", a, { cwd: tg, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git(["init", "-q"]);
    git(["config", "user.email", "t@t"]); git(["config", "user.name", "t"]);
    fs.writeFileSync(path.join(tg, "docs", "roadmap", "2024-Q1.md"), "# 2024-Q1\n\n## 甲（2024-02-10）\n原样提交\n");
    fs.writeFileSync(path.join(tg, "docs", "roadmap", "2024-Q2.md"), "# 2024-Q2\n\n## 乙（2024-05-10）\n提交时的版本\n");
    git(["add", "docs/roadmap"]); git(["commit", "-q", "-m", "archive"]);
    fs.writeFileSync(path.join(tg, "docs", "roadmap", "2024-Q2.md"), "# 2024-Q2\n\n## 乙（2024-05-10）\n后来又改了、没提交\n");
    fs.renameSync(path.join(tg, "docs", "roadmap", "2024-Q1.md"), path.join(parkG, "2024-Q1.md"));
    fs.renameSync(path.join(tg, "docs", "roadmap", "2024-Q2.md"), path.join(parkG, "2024-Q2.md"));
    const lp = JSON.parse(execFileSync(process.execPath, ["scripts/archive_roadmap.js", "--list-park"], { cwd: tg, encoding: "utf8" }));
    const g1 = lp.items.filter(x => x.f === "2024-Q1.md")[0], g2 = lp.items.filter(x => x.f === "2024-Q2.md")[0];
    chk("★ 9 `--list-park` 给出「季度结束多少天」与「能否从 git 逐字节取回」两栏（消费方不再自己算）",
      lp.gitAvailable === true && lp.gitRev === "HEAD" && g1.endedDaysAgo > 365 && g2.endedDaysAgo > 365,
      "gitAvailable=" + lp.gitAvailable + " 2024-Q1=" + g1.endedDaysAgo + "天 inGit=" + g1.inGit + " / 2024-Q2 inGit=" + g2.inGit);
    chk("★ 9 内容与 git blob 相同 ⇒ inGit=true；**提交后又改过** ⇒ inGit=false（比内容、不比路径）",
      g1.inGit === true && g2.inGit === false);
    const outf = execFileSync(process.execPath, ["scripts/cleanup.js", "--apply", "--only=park", "--days=30"], { cwd: tg, encoding: "utf8" });
    chk("★ 9 已提交的季度被真删、改过没提交的**留在原地**并点名要 --force",
      fs.readdirSync(parkG).join(",") === "2024-Q2.md" && /取不回来/.test(outf) && /2024-Q2\.md/.test(outf),
      fs.readdirSync(parkG).join(","));
    chk("9 删掉的那个确实进过 git（内容可从 HEAD 取回，不是真丢）",
      git(["cat-file", "blob", "HEAD:docs/roadmap/2024-Q1.md"]) === "# 2024-Q1\n\n## 甲（2024-02-10）\n原样提交\n");
  } finally { fs.rmSync(tg, { recursive: true, force: true }); }
}

console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);


console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
