/* =============================================================================
 * test_loop_cleanup.js — 环路**唯一会真删东西的入口**（`scripts/cleanup.js`）的对外契约
 *
 * 为什么单列一套（2026-09-27，N92）：这三节的判据原先寄在 `test_loop_cli.js` 里，而那一套
 *   **越过了 lint 对新文件定的 800 行硬上限**（实测 834 行）⇒ `npm run check` 的 lint 直接红。
 *   与 §N61 同一个理由：**新文件零站点基线**，把"清理器这一类"的判据集中过来，CLI 那套回到职责上。
 *
 * 为什么这一类值得单独一套：`cleanup.js` 是全仓**唯一会真删文件**的入口（证据包、部署包、停车区），
 *   而它的每一档"删"都必须**显式点名**才允许（默认只报不做）。这里钉的是"**判不了就不许动**"
 *   与"**坏参数不许静默变松**"两件事 —— 都是**不可逆**的。
 *
 * 判据风格：**全部真 spawn `cleanup.js`**，且一律**先重定向数据根 / 部署包目录**（`DSH_DATA_DIR` /
 *   `DSH_DIST_DIR`）—— 绝不在真 `data/`、真 `dist/` 上做删除用例。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync, execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · 清理器契约（判不了不许动 / 坏参数不许变松）");
const chk = H.chk, sec = H.sec;

const txt = (r) => String((r.stdout || "") + (r.stderr || ""));
const CLEANUP = P("scripts", "cleanup.js");
/** 真 spawn 清理器；`env` 用来重定向数据根 / 部署包目录（**唯一**允许它碰的目录） */
const clean = (args, env) => spawnSync(process.execPath, [CLEANUP].concat(args), { encoding: "utf8", timeout: 120000, env: Object.assign({}, process.env, env || {}) });
const cleanTxt = (args, env) => txt(clean(args, env));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopclean-"));
/* ⚠ 真靶子的**起点**必须在**任何**子进程之前拍（§4 的 N92 判据要的是"跑完逐字未变"，
 *   在末尾才拍前后两张快照等于把自己和自己比 —— 那种守卫**必然绿**，等于没有）。 */
const REAL_BRIEFS = path.join(ROOT, "data", "loop_briefs");
const REAL_DIST = path.join(ROOT, "dist");
const snapDir = (p) => fs.existsSync(p) ? fs.readdirSync(p).sort().join(",") : "(不存在)";
const realBefore = { briefs: snapDir(REAL_BRIEFS), dist: snapDir(REAL_DIST) };
/* ⚠ `backups/` 与 `archive/dev-out/` 两档**此前没有重定向开关**（`ROOT` 写死，见 `cleanup.js`）⇒
 *   本节第 2 组只能跑 `cleanup.js` 的**默认（只报不做）**与 `--only=dist-zips`。用"真 `backups/` 的
 *   文件名集合逐字未变"把这件事钉住：谁哪天给那两档加了 `--apply`，这里会红。
 *   ★ N164 起扫描根可重定向（`DSH_CLEAN_ROOT`）⇒ 那三档（`backups`/`devout`/`cutbak`）在 §10 有了**真靶子**；
 *   本节这条"真 `backups/` 逐字未变"照旧留着（它守的是"做删除用例必须重定向"这条纪律）。 */
const REAL_BACKUPS = path.join(ROOT, "backups");
const backupsBefore = snapDir(REAL_BACKUPS);

/* ---------------- 1. 清理器删证据包：**判不了就不许动**（坏轮号曾让"每一份都是孤儿" ⇒ 全删） ---------------- */
sec("1. `cleanup.js --only=briefs --apply` 的孤儿判定：轮号坏掉时必须**拒判**（此前会把全部证据包当孤儿删光）");
const OLD13 = new Date(Date.now() - 10 * 86400000);
const mkBriefRoot = (tag, rounds, nums) => {
  const d = path.join(tmp, "d1-" + tag), bd = path.join(d, "loop_briefs");
  fs.mkdirSync(bd, { recursive: true });
  nums.forEach(n => { const p = path.join(bd, "round-" + n + ".md"); fs.writeFileSync(p, "# 第 " + n + " 轮\n", "utf8"); fs.utimesSync(p, OLD13, OLD13); });
  fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: rounds }, null, 1), "utf8");
  return d;
};
const R13 = (n) => ({ n: n, at: "T" + n, phase: "noop", issues: [], executed: [] });
const left13 = (d) => fs.readdirSync(path.join(d, "loop_briefs")).sort();
const dBadN = mkBriefRoot("badn", [{ at: "T1", phase: "noop", issues: [], executed: [] }, { at: "T2", phase: "noop", issues: [], executed: [] }], [1, 2]);
const bad13 = cleanTxt(["--only=briefs", "--days=1", "--apply"], { DSH_DATA_DIR: dBadN });
chk("★ N69：台账轮号坏掉（缺 `n`）⇒ 清理器**拒判孤儿**、一份都不删（实测旧实现报「孤儿 2 个」并**真的删光**、退出码 0 —— 证据包不可重生成）",
  /轮号坏掉\/缺失/.test(bad13) && /判不了孤儿/.test(bad13) && /判不了 ⇒ 本次一个都不动/.test(bad13) &&
  JSON.stringify(left13(dBadN)) === JSON.stringify(["round-1.md", "round-2.md"]),
  "剩 " + JSON.stringify(left13(dBadN)) + " / 报告含拒判=" + /判不了孤儿/.test(bad13));
chk("★ N69 对照（守卫不许空转）：轮号正常 + 一份**真孤儿**（第 9 轮，10 天前）⇒ 照旧只删那一份（修复不许把正常的删除档位一起关掉）",
  (() => {
    const d = mkBriefRoot("ok", [R13(1), R13(2), R13(3)], [1, 2, 3, 9]);
    const dry = cleanTxt(["--only=briefs", "--days=1"], { DSH_DATA_DIR: d });
    const app = cleanTxt(["--only=briefs", "--days=1", "--apply"], { DSH_DATA_DIR: d });
    return /孤儿 1 个/.test(dry) && /本次在计划里/.test(dry) && /已删除 1 个/.test(app) && JSON.stringify(left13(d)) === JSON.stringify(["round-1.md", "round-2.md", "round-3.md"]);
  })(),
  "（正常台账上孤儿仍按计划删掉，且只删那一份）");
chk("★ N69：台账**合法但一轮都没有**（`{rounds:[]}`，例如刚被重置/搬走/隔离过）⇒ 同样**拒判**、一份都不删（实测旧实现报「孤儿 2 个（…台账还剩 0 轮）」并**全删**）",
  (() => {
    const d = mkBriefRoot("empty", [], [1, 2]);
    const out = cleanTxt(["--only=briefs", "--days=1", "--apply"], { DSH_DATA_DIR: d });
    return /一轮都没有/.test(out) && /判不了孤儿/.test(out) && JSON.stringify(left13(d)) === JSON.stringify(["round-1.md", "round-2.md"]);
  })(),
  "（空台账 ⇒ 报告说「判不了孤儿」，两份证据包都还在）");
chk("★ N69：轮号正常且**没有**孤儿 ⇒ 报告里必须有「孤儿 0 个」与「只报不做」（不能因为加了拒判就把这句常态报告吞掉）",
  (() => {
    const d = mkBriefRoot("none", [R13(1), R13(2)], [1, 2]);
    const out = cleanTxt([], { DSH_DATA_DIR: d });
    return /孤儿 0 个/.test(out) && /只报不做/.test(out) && JSON.stringify(left13(d)) === JSON.stringify(["round-1.md", "round-2.md"]);
  })(),
  "（常态报告仍在，且一份都没动）");

/* ---------------- 2. 清理器的**删档参数**不许静默变松（唯一会真删东西的入口） ---------------- */
sec("2. `cleanup.js` 的 `--days` / `--only`：坏取值必须 exit 2 且**不进任何计划**（旧实现空串当 0 天 = 全都到期）");
const PLANMARK = /\[(dist-zips|backups|cutbak|devout|park|briefs)\]/;
const BAD14 = [
  ["--days=", /必须是 ≥1 的整数/], ["--days=abc", /必须是 ≥1 的整数/],
  ["--days=-5", /必须是 ≥1 的整数|必须 ≥1/], ["--days=0", /必须 ≥1/],
  ["--days=1.5", /必须是 ≥1 的整数/], ["--only=nonsense", /不认识的类别/], ["--day=30", /不认识的参数/]
];
const bad14 = BAD14.map(([a, re]) => { const r = clean([a]), s = txt(r); return { a: a, code: r.status, said: re.test(s), planned: PLANMARK.test(s) }; });
chk("★ N70：七种坏取值一律 exit 2、说清为什么、且**一份都不进计划**（实测旧实现：`--days=` 与 `--days=-5` 把 0.41MB 的 `backups/daily_bars.js.pre400` 当场列进计划、退出码 0；`--days=abc` 则是静默什么都不清）",
  bad14.every(x => x.code === 2 && x.said && !x.planned),
  bad14.filter(x => !(x.code === 2 && x.said && !x.planned)).map(x => x.a + "→exit" + x.code + (x.said ? "" : "/没说原因") + (x.planned ? "/**还进了计划**" : "")).join(" / ") || (bad14.length + " 组全部 exit 2 且无计划"));
chk("★ N70 对照（守卫不许空转）：合法参数照旧 exit 0（默认 / `--days=30` / `--only=dist-zips`），报告段仍在（不能因为加了校验把常态路径一起挡掉）",
  clean([]).status === 0 && clean(["--days=30"]).status === 0 && clean(["--only=dist-zips"]).status === 0 &&
  /报告（默认不进删除计划）/.test(cleanTxt([])) && /证据包/.test(cleanTxt([])),
  "exit " + [clean([]).status, clean(["--days=30"]).status, clean(["--only=dist-zips"]).status].join("/"));

/* ---------------- 3. `dist-zips` 档（此前无任何守卫：它会去动真 dist/，只能靠 DSH_DIST_DIR 重定向来测） ---------------- */
sec("3. 部署包只留最新一个 zip + 它自己的 `.sha256`（N88：旧判据是**前缀**匹配 ⇒ `-slim.zip.sha256` 永远清不掉）");
const mkDist28 = (tag, spec) => {
  const d = path.join(tmp, "dist3-" + tag); fs.mkdirSync(d, { recursive: true });
  spec.forEach(([name, bytes, ageMs]) => { const p = path.join(d, name); fs.writeFileSync(p, "x".repeat(bytes)); const t = new Date(Date.now() - ageMs); fs.utimesSync(p, t, t); });
  return d;
};
const clean28 = (d, args) => cleanTxt(args, { DSH_DIST_DIR: d });
/* 真 dist/ 里就是这组名字：`dashboard-deploy` 是 `dashboard-deploy-slim` 的**前缀** ⇒ 旧判据放它一马 */
const d28 = mkDist28("pre", [
  ["dashboard-deploy.zip", 100, 0], ["dashboard-deploy-slim.zip", 50, 86400000],
  ["dashboard-deploy.zip.sha256", 10, 3600000], ["dashboard-deploy-slim.zip.sha256", 10, 86400000]
]);
const dry28 = clean28(d28, ["--only=dist-zips"]);
chk("★ N88：计划只动**非最新**的那对（`-slim.zip` + **它自己的** `-slim.zip.sha256`），最新那份与它的 `.sha256` 一个字都不许提；`--apply` 后目录里只剩最新那一对",
  /\[dist-zips\][^\n]*dashboard-deploy-slim\.zip（/.test(dry28) && /\[dist-zips\][^\n]*dashboard-deploy-slim\.zip\.sha256（/.test(dry28) &&
  !/\[dist-zips\][^\n]*dashboard-deploy\.zip（/.test(dry28) &&
  (clean28(d28, ["--only=dist-zips", "--apply"]), JSON.stringify(fs.readdirSync(d28).sort()) === JSON.stringify(["dashboard-deploy.zip", "dashboard-deploy.zip.sha256"])),
  "计划含 slim 两份=" + /dashboard-deploy-slim\.zip\.sha256（/.test(dry28) + " / 剩=" + JSON.stringify(fs.readdirSync(d28).sort()));
const d28b = mkDist28("tie", [["a-old.zip", 10, 3600000], ["b-old.zip", 10, 3600000]]);   /* mtime **完全相同** */
clean28(d28b, ["--only=dist-zips", "--apply"]);
chk("★ N88 边界：两个 zip 的 mtime **一模一样**时也要**留下恰好一个**（≥1 条不变量：绝不许把部署包清空 —— `zips.slice(1)` 的语义）",
  fs.readdirSync(d28b).filter(f => /\.zip$/.test(f)).length === 1,
  "剩 " + JSON.stringify(fs.readdirSync(d28b).sort()));

/* ---------------- 4. 载荷 ↔ 聚合面：**同一个事实两处都要说**（N93；真 spawn CLI 铺一张事实表） ---------------- */
sec("4. `--status --json` 的载荷里有的事实，`attention`/`needsHuman` 必须有对应的条（N90/N91 两次是手铺出来的，这里把它变成常驻判据）");
const statJson = (d) => { const r = spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--json", "--dir=" + d], { encoding: "utf8", timeout: 120000 }); try { return JSON.parse(String(r.stdout || "").trim()); } catch (e) { return null; } };
const A = (d, n, over, NOW) => Object.assign({ n: n, at: new Date(NOW - n * 60000).toISOString(), dir: d, phase: "noop", issues: [], executed: [], ledger: { ok: true }, git: { sha: "a" } }, over || {});
const mkAuditRoot = (tag, build) => {
  const d = path.join(tmp, "audit-" + tag), NOW = Date.now(), rows = [];
  const mkBrief = (n) => { const p = path.join(d, "loop_briefs", "round-" + n + ".md"); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, "# 证据包 " + n + "\n", "utf8"); return p; };
  fs.mkdirSync(d, { recursive: true });
  const withBrief = (n, over) => Object.assign(A(d, n, over, NOW), { brief: mkBrief(n) });
  const many = (k) => { for (let i = 1; i <= k; i++) rows.push(withBrief(i)); };
  if (build(rows, d, withBrief, mkBrief, many, NOW) !== null) fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: rows }, null, 1), "utf8");
  return d;
};
const FACTS = {
  stale: { re: /天前/, build: (rows, d, w, m, many, NOW) => { rows.push(Object.assign(A(d, 1, { at: new Date(NOW - 30 * 86400000).toISOString() }, NOW), { brief: m(1) })); } },
  failed: { re: /`failed`\/`unsafe`/, build: (rows, d, w, m, many) => { many(11); rows.push(w(12, { phase: "failed" })); } },
  unsafe: { re: /`failed`\/`unsafe`/, build: (rows, d, w, m, many) => { many(11); rows.push(w(12, { phase: "unsafe" })); } },
  ledgerNotWritten: { re: /台账没写成/, build: (rows, d, w, m, many) => { many(11); rows.push(w(12, { ledger: { ok: false, error: "ENOSPC" } })); } },
  briefNotWritten: { re: /证据包没写成/, build: (rows, d, w, m, many) => { many(11); rows.push(w(12, { briefWrite: { ok: false, error: "EACCES" } })); } },
  briefMissing: { re: /证据包已不在/, build: (rows, d, w, m, many) => { many(11); rows.push(Object.assign(A(d, 12, { brief: path.join("__NOPE__", "round-12.md") }, Date.now()))); } },
  revertedNoEvidence: { re: /没有留证记录/, build: (rows, d, w, m, many) => { many(11); rows.push(w(12, { git: { sha: "a", reverted: true } })); } },
  rollbackGone: { re: /回滚留证不可用/, build: (rows, d, w, m, many) => { many(11); rows.push(w(12, { botched: { ok: true, patch: path.join("__NOPE__", "round-12.patch") } })); } },
  rollbackWriteFail: { re: /回滚留证不可用/, build: (rows, d, w, m, many) => { many(11); rows.push(w(12, { botched: { ok: false, error: "ENOSPC" } })); } },
  conflicts: { re: /并发留证/, build: (rows, d, w, m, many, NOW) => { many(12); fs.writeFileSync(path.join(d, "loop_log.json.conflict-2026-09-27T00-00-00-000Z"), JSON.stringify({ version: 1, rounds: [A("D", 13, {}, NOW)] }), "utf8"); } },
  shapesBad: { re: /形状不对/, build: (rows, d, w, m, many) => { rows.push(w(1, { issues: "坏掉了" })); } },
  rootMismatch: { re: /另一个数据根/, build: (rows, d, w, m, many, NOW) => { rows.push(Object.assign(A(path.join("__OTHER__", "data"), 1, {}, NOW), { brief: m(1) })); } },
  waits: { re: /一直没跑/, build: (rows, d, w, m, many) => { many(11); rows.push(w(12, { executed: [{ action: "agent.dossier", status: "pending", detail: "未配置 --agent-cmd" }] })); } },
  repeats: { re: /连续 ≥3 轮未消/, build: (rows, d, w, m, many) => { many(8); for (let i = 9; i <= 12; i++) rows.push(w(i, { issues: ["flow.missing-old"] })); } },
  corrupt: { re: /损坏/, build: (rows, d) => { fs.writeFileSync(path.join(d, "loop_log.json"), "{ 这不是 JSON", "utf8"); return null; } }
};
const dEmptyAudit = path.join(tmp, "audit-empty");
const auditRows = Object.keys(FACTS).map(id => { const j = statJson(mkAuditRoot(id, FACTS[id].build)); return { id: id, re: FACTS[id].re, j: j, hit: !!(j && (j.attention || []).some(x => FACTS[id].re.test(x))) }; });
const jEmpty = statJson(dEmptyAudit);
auditRows.push({ id: "empty", re: /一轮都没有/, j: jEmpty, hit: !!(jEmpty && (jEmpty.attention || []).some(x => /一轮都没有/.test(x))) });
const kindsOf = () => { const k = new Set(); auditRows.forEach(x => ((x.j && x.j.attention) || []).forEach(s => k.add(s.replace(/[0-9]+/g, "#").slice(0, 24)))); return k; };
const miss93 = auditRows.filter(x => !x.j || !x.hit);
chk("★ N93：**每一个单一事实**都能在聚合面找到对应的条（" + auditRows.length + " 个事实；N90/N91 的两个缺口正是这样被抓到的）—— 且每个夹具的 `attention` 真的非空（守卫不许空转）",
  auditRows.length >= 15 && !miss93.length && auditRows.every(x => (x.j && x.j.attention || []).length > 0),
  miss93.length ? miss93.map(x => x.id + "（attention=" + JSON.stringify(x.j && x.j.attention) + "）").join(" / ")
    : auditRows.length + " 个事实全部命中，各自聚合条数 " + auditRows.map(x => x.j.attention.length).join("/"));
const jClean93 = statJson(mkAuditRoot("clean", (rows, d, w, m, many) => many(12)));
chk("★ N93 反向（守卫不许空转）：**干净台账**（12 轮全 noop、证据包都在）⇒ 聚合面必须**零条**、`needsHuman:false`、证据包 0 缺失（不能因为「覆盖率」就把正常台账也报成要人看）",
  !!jClean93 && jClean93.rounds === 12 && (jClean93.attention || []).length === 0 && jClean93.needsHuman === false && jClean93.briefs.missing.length === 0,
  "（12 轮干净台账：attention 空、needsHuman=false、证据包 0 缺失）");
chk("★ N93：聚合条的**口径种数**下限 —— 这把事实至少要挤出 **12 种不同**的条（防「每个事实都命中同一句万能话」把覆盖率刷绿；口径由 `attentionItems()` 唯一实现产生）",
  kindsOf().size >= 12, "不同口径 " + kindsOf().size + " 种");
/** 「载荷事实 ↔ 聚合条」这一段的**唯一实现**：喂一份 `--status --json` 载荷，数"亮着的事实有几个 / 有几个没在
 *  `attention` 里露面"。★ N174 抽成函数是为了让**同一段判据**能同时喂真台账与**干净夹具**（见下一格对照）。 */
const n93Of = (j) => { if (!j) return { miss: 99, on: 0, clean: false };
  const att = (j.attention || []).join(" ");
  const badRb = (j.rollback || []).filter(f => !f.ok || f.exists === false).length;
  const facts = [["badRounds", j.badRounds > 0, /形状不对/], ["conflicts", j.conflicts.length > 0, /并发留证|台账不完整/],
    ["briefs.missing(recorded)", (j.briefs.missing || []).filter(x => x.recorded).length > 0, /证据包已不在/],
    ["ledgerNotWritten", j.ledgerNotWritten.length > 0, /台账没写成/], ["briefNotWritten", j.briefNotWritten.length > 0, /证据包没写成/],
    ["waits", (j.waits || []).length > 0, /一直没跑/], ["rollback坏", badRb > 0, /回滚留证不可用/],
    ["rootMismatch", !!j.rootMismatch, /另一个数据根/], ["corrupt", !!(j.quarantined || j.quarantinePending || j.quarantineError), /损坏/],
    ["needsHuman", j.needsHuman === true, /./]];
  return { miss: facts.filter(([k, o, re]) => o && !re.test(att)).length, on: facts.filter(([, o]) => o).length,
    clean: (j.attention || []).length === 0 && j.needsHuman === false }; };
/* ★ N174：**"至少亮着一个事实"不许当硬前提** —— 真台账真的干净时（`attention` 空、`needsHuman=false`）旧写法
 *   `on >= 1` 照样判红，而那正是"问题都消了"的**好消息**（夹具那一面 —— 上一格的 15 个事实 —— 恒不空转）。 */
const realJ93 = statJson(path.dirname(REAL_BRIEFS)), r93 = n93Of(realJ93);
chk("★ N93：**真台账**上同一个事实两处一致：载荷侧每个非空计数/数组字段（`badRounds`/`conflicts`/`briefs.missing(recorded)`/`ledgerNotWritten`/`briefNotWritten`/`waits`/`rollback` 不可用/`rootMismatch`/损坏）都必须有聚合条；⚠ `revertedNoEvidence` 是**全台账**计数而聚合条走 10 轮窗口（§N58）⇒ 它**允许**「数 > 0 而窗口内为 0」，所以不在这张表里",
  !!realJ93 && r93.miss === 0 && (r93.on >= 1 || r93.clean),
  realJ93 ? "真台账 " + realJ93.rounds + " 轮 / attention " + realJ93.attention.length + " 条 / needsHuman=" + realJ93.needsHuman +
    " / 亮着的真事实 " + r93.on + " 个" + (r93.on < 1 ? "（台账**真干净** ⇒ 这一面空转，夹具覆盖在上一格，N174）" : "")
    : "（真台账读不出来）");
chk("★ N174 对照（不许空转 + 好消息不许判红）：同一段判据喂**干净夹具**（12 轮 noop）⇒ 新写法必须绿，且实测 `on=0` —— 也就是说**旧写法的硬前提 `on>=1` 在这一格上必然为假**（真台账哪天干净了就会红）",
  (() => { const c = n93Of(jClean93); return c.clean === true && c.on === 0 && c.miss === 0; })(),
  (() => { const c = n93Of(jClean93); return "干净夹具 on=" + c.on + " / miss=" + c.miss + " / clean=" + c.clean + "（旧写法在这一格判红）"; })());

/* ---------------- 5. 两面**同一份事实**：连续未消的**明细**不许只给人看（N94） ---------------- */
sec("5. 「连续 ≥3 轮未消」到底是哪几项：人看面列了 id+轮数，机器面也必须点得出名字（此前只有一句不点名的汇总）");
/** 真跑 `loop.js --status`（人看面）：只读命令，不动文件。 */
const statusText = (d) => txt(spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + d], { encoding: "utf8", timeout: 120000 }));
const REAL_DATA = path.dirname(REAL_BRIEFS);
const hRepeatsOf = (human) => [...String(human).matchAll(/·\s*([a-z][\w.-]+)\s*——\s*连续\s*(\d+)\s*轮/g)].map(m => m[1] + "@" + m[2]).sort();
const jRepeatsOf = (j) => ((j && j.repeats) || []).map(x => x.id + "@" + x.rounds).sort();
/* ★ N174：**本节三条判据的靶子此前是"真台账"**，而真台账逐轮在变 —— 2026-09-29 第 46 轮 `health.error`
 *   好转成 `health.warn`（**好消息**：健康面从 error 回到 warn），那条连续 7 轮的记录**当场断了** ⇒
 *   `repeats=[]` ⇒ 三条判据（都写死了"至少 1 项"才算不空转）**全红**，而代码一行都没错。
 *   拿"**生产数据此刻恰好长这样**"当门禁前提 = **假红源**：`npm run check` 会卡住任何一次提交，
 *   而挡住它的恰恰是"问题被修好了"。现在靶子换成**夹具**（与 §4 同一个 `mkAuditRoot`）——
 *   要几轮连续就有几轮，判据**恒不空转**；真台账那一条只对照两面**是否同源**，**不要求非空**。 */
const d94 = mkAuditRoot("n94", (rows, d, w, m, many) => { many(8); for (let i = 9; i <= 12; i++) rows.push(w(i, { issues: ["health.error"] })); });
const f94Human = statusText(d94), f94Json = statJson(d94);
const hRepeats = hRepeatsOf(f94Human), jRepeats = jRepeatsOf(f94Json);
chk("★ N94：人看面逐项列的「id —— 连续 N 轮」与机器面 `repeats[]` 的 `{id, rounds}` **逐项相同**（同源口径：都由 `loop_diag.repeats()` 产出，两面不许各算一份）",
  hRepeats.length >= 1 && JSON.stringify(hRepeats) === JSON.stringify(jRepeats),
  "夹具连续 4 轮 ⇒ 人看 " + JSON.stringify(hRepeats) + " / 机器 " + JSON.stringify(jRepeats));
chk("★ N94：`--status --json` 的每个 `repeats[]` 条目都必须 **真能在同一份台账里数出来**（拿 `rounds` 反查：从末轮往回，同一 id 连续出现 `rounds` 次）—— 防「把条数抄成项数 / 把 id 抄错」这类只有真查才看得出的漂移",
  (() => {
    const led = JSON.parse(fs.readFileSync(path.join(d94, "loop_log.json"), "utf8")), rows = led.rounds;
    const cnt = (id) => { let n = 0; for (let i = rows.length - 1; i >= 0; i--) { if ((rows[i].issues || []).indexOf(id) < 0) break; n++; } return n; };
    return jRepeats.length >= 1 && jRepeats.every(x => { const id = x.split("@")[0]; return Number(x.split("@")[1]) === cnt(id) && cnt(id) >= 3; });
  })(),
  "逐项反查通过：" + jRepeats.join("、"));
chk("★ N94：**明细**在机器面可读（不只是「有条数」）：`attention` 里那句汇总点出条数，`repeats[]` 点出 id —— 只读 JSON 的 agent 由这两项就能回答「该不该重打同一轮」（N8 那句警告的全部用意）",
  !!f94Json && (f94Json.attention || []).some(x => /连续 ≥3 轮未消/.test(x)) &&
  (f94Json.repeats || []).length > 0 && (f94Json.repeats || []).every(x => typeof x.id === "string" && typeof x.rounds === "number"),
  "attention 含汇总=" + (f94Json ? (f94Json.attention || []).some(x => /连续 ≥3 轮未消/.test(x)) : "?") + " / repeats 条数=" + jRepeats.length);
const r94h = statusText(REAL_DATA), r94j = statJson(REAL_DATA);
chk("★ N174：**真台账**上两面照旧同源 —— 且**不要求非空**（连续断掉 = 问题消失，是**好消息**；上一版正是在这里把好消息判成红门）",
  !!r94j && JSON.stringify(hRepeatsOf(r94h)) === JSON.stringify(jRepeatsOf(r94j)),
  "真台账 人看 " + JSON.stringify(hRepeatsOf(r94h)) + " / 机器 " + JSON.stringify(jRepeatsOf(r94j)));

/* ---------------- 6. 轮内诊断的**可读结论**（`title`）必须进机器面（N95；人看那一面打的就是它） ---------------- */
sec("6. `--once --dry --json` 的 `issueDetail[]` 必须带 `title`（\"这条诊断到底在说什么\"）—— 此前只有 id，agent 会去修一个不是问题的问题");
const d95 = path.join(tmp, "d95");
const dryHuman95 = txt(spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--dir=" + d95], { encoding: "utf8", timeout: 180000 }));
const dryJson95 = (() => { const r = spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--json", "--dir=" + d95], { encoding: "utf8", timeout: 180000 }); try { return JSON.parse(String(r.stdout || "").trim()); } catch (e) { return null; } })();
const det95 = (dryJson95 && dryJson95.rounds && dryJson95.rounds[0] && dryJson95.rounds[0].issueDetail) || [];
chk("★ N95：机器面 `issueDetail[]` 的每个条目都有**非空 `title`**，且每条 `title` **逐字出现在人看那一面的同一次诊断里**（两面同一份口径；实测修前整份 JSON 连「搬移口径」「停牌」「非交易日快照」这些判读依据都不出现）",
  det95.length >= 1 && det95.every(x => typeof x.title === "string" && x.title.length > 0 && dryHuman95.indexOf(x.title) >= 0),
  det95.length ? "诊断 " + det95.length + " 条，`title` 全部非空且人看面逐字在" : "（这轮一条诊断都没有 ⇒ 判据空转，另见下一条）");
chk("★ N95：`title` 是**判读依据**而不仅是名字（`flow.carried` 那条自报「非交易日快照 ⇒ 正常，不是数据问题」；只发 id 的话 agent 分不清「这是正常态」与「这是故障」）",
  (() => {   /* 用**合成观测**逼出这条规则（临时数据根里没有历史存档 ⇒ 真跑逼不出来），再走真 `issueDetailOf` */
    const DG = require(P("src", "core", "loop_diag.js"));
    const obs = F.dayObs({ flow: Object.assign({}, F.dayObs().flow, { latest: Object.assign({}, F.dayObs().flow.latest, { carried: F.dayObs().flow.latest.rows, nonTrade: true }) }) });
    const diag = DG.diagnose(obs, F.CTX_OK), x = (diag.issues || []).filter(i => i.id === "flow.carried")[0];
    if (!x) return false;   /* 合成观测都逼不出这条规则 ⇒ 判据空转，判失败 */
    const d = DG.issueDetailOf([x])[0];
    return typeof d.title === "string" && /非交易日/.test(d.title);
  })(),
  (() => { const DG = require(P("src", "core", "loop_diag.js"));
    const obs = F.dayObs({ flow: Object.assign({}, F.dayObs().flow, { latest: Object.assign({}, F.dayObs().flow.latest, { carried: F.dayObs().flow.latest.rows, nonTrade: true }) }) });
    const x = (DG.diagnose(obs, F.CTX_OK).issues || []).filter(i => i.id === "flow.carried")[0];
    return x ? "flow.carried.title = " + String(DG.issueDetailOf([x])[0].title).slice(0, 70) : "（合成观测没逼出 flow.carried）；" + JSON.stringify((DG.diagnose(obs, F.CTX_OK).issues || []).map(i => i.id)); })());
chk("★ N95 对照（守卫不许空转）：`title` 不许是**空壳**——同一份诊断里各条 `title` 互不相同（≥2 条时），且长度 ≥6 字（防「塞个 id 冒充 title」）",
  det95.length < 2 || (new Set(det95.map(x => x.title)).size === det95.length && det95.every(x => x.title.length >= 6)),
  "各条 title 长度 " + JSON.stringify(det95.map(x => x.title.length)));

/* ★ N107（2026-09-28）：**判读依据也要进只读路径**。实测（改前）：`evidence`（"哪一步落后几天 / 哪一天缺几行 /
 *   下一步跑什么命令"）**只**存在于**真跑**才写的证据包（`loop_breifs/round-N.md`）里 —— `--dry` 的两个面
 *   （人看 1342 字节、`--once --dry --json` 10397 字节）**一个字都没有**：JSON 里连「落后 1.6 天」「最新产物来自」都不出现。
 *   只读命令恰恰是运维/agent 第一条会跑的命令 ⇒ 看不到依据就只能看个条数。 */
chk("★ N107：`issueDetail[]` 每条都带**非空 `evidence`**，且**逐字出现在人看那一面**（只读路径也能读到依据；改后实测：人看 1342 → 2597 字节、JSON 10397 → 12777 字节）",
  det95.length >= 1 && det95.every(x => typeof x.evidence === "string" && x.evidence.length > 0 && dryHuman95.indexOf(x.evidence) >= 0),
  det95.length ? "诊断 " + det95.length + " 条，`evidence` 长度 " + JSON.stringify(det95.map(x => (x.evidence || "").length)) : "（这轮一条诊断都没有 ⇒ 判据空转）");
chk("★ N107：`evidence` 不许是 `title` 的复读（它是**依据**：带具体日期/文件名/下一步命令）—— 至少一条比 `title` 长，且**可行动性**确实落在里面",
  det95.length >= 1 && det95.every(x => x.evidence !== x.title) && det95.some(x => x.evidence.length > x.title.length) &&
  (() => {   /* 用**合成观测**逼出 `flow.missing-old` 的**规模缺口**档（★ N214 之后只有这一档才带补救命令），再走真 `issueDetailOf` */
    const DG = require(P("src", "core", "loop_diag.js"));
    const base = F.dayObs();
    const obs = F.dayObs({ flow: Object.assign({}, base.flow, { gaps: [{ date: "20260101", missing: 30, rows: 100 }] }) });
    const x = (DG.diagnose(obs, F.CTX_OK).issues || []).filter(i => i.id === "flow.missing-old")[0];
    if (!x) return false;
    const e = String(DG.issueDetailOf([x])[0].evidence || "");
    return /20260101（30\/100/.test(e) && /history_backfill\.js --flow-gap/.test(e);
  })(),
  det95.length ? "最短/最长 evidence = " + Math.min.apply(null, det95.map(x => (x.evidence || "").length)) + "/" + Math.max.apply(null, det95.map(x => (x.evidence || "").length)) : "");

/* ★ N282：**动作身份**也要进 `issueDetail[]` —— `actionIds` 只有动作名，实测真台账 **13/36 轮**里同一个 issue 的
 *   `actionIds` 出现重复值（第 31–36 轮 `chain.step-lag` 是 6–7 个 `data.chain-step`、`health.error` 是 2 个 `agent.dossier`）
 *   ⇒ 读记录的人分不出是**哪几步**、**哪几件事**。`actionTags` 用渲染器的唯一实现（`loop_brief.actTag`）。 */
const DG282 = require(P("src", "core", "loop_diag.js"));
const mk282 = (list) => [{ id: "chain.step-lag", focus: "data", level: "info", title: "t", evidence: "e", actions: list.map(x => ({ action: "data.chain-step", args: { step: x } })) },
  { id: "health.error", focus: "data", level: "blocker", title: "t", evidence: "e", actions: [{ action: "agent.dossier", args: { topic: "snapshot" } }, { action: "agent.dossier", args: { topic: "upstream-forced:health.error" } }] }];
const d282 = DG282.issueDetailOf(mk282(["history", "index", "events", "picks", "leftside", "cyq"]));
const tagsOk282 = (d) => !!d && !!d[0] && !!d[1] && Array.isArray(d[0].actionIds) && d[0].actionIds.length === 6 && new Set(d[0].actionIds).size === 1 &&
  Array.isArray(d[0].actionTags) && new Set(d[0].actionTags).size === 6 && d[0].actionTags.indexOf("data.chain-step[history]") >= 0 &&
  new Set((d[1].actionTags || [])).size === 2 && d[1].actionTags.indexOf("agent.dossier[upstream-forced:health.error]") >= 0 && new Set(d[1].actionIds).size === 1;
chk("★ N282：`issueDetail[].actionTags` = 带**身份**的动作名 —— 6 个不同步骤（id 全是 `data.chain-step`）与 2 个不同主题（id 全是 `agent.dossier`）都必须**逐个分得开**（`actionIds` 保持原样：它是机器逻辑的键）",
  tagsOk282(d282) && d282[0].actions === 6,
  "第 1 条 id 去重 " + new Set(d282[0].actionIds).size + " / tag 去重 " + new Set(d282[0].actionTags).size + " · 第 2 条 tag=" + JSON.stringify(d282[1].actionTags));
chk("★ N282 负向（守卫不许空转）：把**旧形状**（只有 `actionIds`、没有 `actionTags`）喂进同一判据必须判失败；台账写 `plan[]` 的那一处也不许回潮成 `action + \":\" + step`（那条写法直接丢 `topic`）",
  (() => { const old = JSON.parse(JSON.stringify(d282)); old.forEach(x => { delete x.actionTags; }); return !tagsOk282(old); })() &&
  /plan: plan\.map\(p => p\.action \+ actTag\(p\)\)/.test(fs.readFileSync(P("src", "core", "loop_core.js"), "utf8")) &&
  !/p\.args\.step \? ":" \+ p\.args\.step/.test(fs.readFileSync(P("src", "core", "loop_core.js"), "utf8")),
  "旧形状 ⇒ " + (() => { const old = JSON.parse(JSON.stringify(d282)); old.forEach(x => { delete x.actionTags; }); return tagsOk282(old); })());

/* ★ N215：**人看面印出来的数字必须能复算那条判定**。审计 18 条规则时实测：`chain.product-stale` / `chain.step-lag`
 *   的夹具把 `stale`/`lagging` 写死成 `["sectors"]`，而那条 item 的 `ageDays`/`lagDays` 还是 **0**
 *   ⇒ 印出「板块(sectors) 0 天（阈值 3 天）」「板块 落后 0 天」：**判定说"偏旧"、数字自己说"不旧"**。
 *   生产侧不会印出它（`loop_observe` 的 `stale`/`lagging` 就是从 `ageDays >= 3` / `lagDays >= 1.5` 筛出来的），
 *   所以这是**夹具在说谎**：判据对"生产代码永远产不出的输入"成立 ⇒ 分类/阈值改坏了也照样绿。 */
{
  const DG215 = require(P("src", "core", "loop_diag.js"));
  const withProducts = (field, val, arr) => {
    const p = F.dayObs().products;
    p.items = p.items.map(x => x.key === "sectors" ? Object.assign({}, x, { [field]: val }) : x);
    p[arr] = ["sectors"];
    return F.dayObs({ products: p });
  };
  const ev215 = (obs, id) => String((DG215.diagnose(obs, F.CTX_OK).issues.filter(i => i.id === id)[0] || {}).evidence || "");
  const eStale = ev215(withProducts("ageDays", 5, "stale"), "chain.product-stale");
  const eLag = ev215(withProducts("lagDays", 4, "lagging"), "chain.step-lag");
  const mStale = /\)\s*(\d+(?:\.\d+)?) 天/.exec(eStale), mLag = /落后 (\d+(?:\.\d+)?) 天/.exec(eLag);
  chk("★ N215：`chain.product-stale` / `chain.step-lag` 印出来的天数必须 **≥ 各自阈值**（3 / 1.5）—— 否则「判定」与「它自己的数字」自相矛盾",
    !!mStale && Number(mStale[1]) >= 3 && !!mLag && Number(mLag[1]) >= 1.5,
    "偏旧 " + (mStale ? mStale[1] : "解析不出") + " 天（阈值 3） / 落后 " + (mLag ? mLag[1] : "解析不出") + " 天（阈值 1.5）");
  const eBad = ev215(withProducts("ageDays", 0, "stale"), "chain.product-stale");
  const mBad = /\)\s*(\d+(?:\.\d+)?) 天/.exec(eBad);
  chk("★ N215 负向（守卫不许空转）：把 `ageDays` 留成 0 却仍自称 `stale`（= 旧夹具那个自相矛盾的输入）⇒ 上面那条判据必须看得出来",
    !!mBad && Number(mBad[1]) < 3, "0 天那版印出 " + (mBad ? mBad[1] : "解析不出") + " 天");
}

/* ---------------- 7. 观测段必须进机器面（N96：人看那一行的每个数都要能在 JSON 里读到） ---------------- */
sec("7. `--dry --json` 的 `obs`：人看面「观测：存档 N 天（a → b，资金流缺口 k 天）· 产物 M 步 · 健康 …」的**每个数**都要能在机器面读到（此前整份 JSON 里 `dates`/`trading`/`gaps`/`products`/`thresholds` 全 0 命中）");
const d96 = path.join(tmp, "d96");
const dryH96 = txt(spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--dir=" + d96], { encoding: "utf8", timeout: 180000 }));
const dryJ96 = (() => { const r = spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--json", "--dir=" + d96], { encoding: "utf8", timeout: 180000 }); try { return JSON.parse(String(r.stdout).trim()); } catch (e) { return null; } })();
const obs96 = (dryJ96 && dryJ96.rounds && dryJ96.rounds[0] && dryJ96.rounds[0].obs) || null;
chk("★ N96：`--dry --json` 的本轮记录里**有 `obs` 段**，且人看那一行的四个数（存档天数 / 首末日期 / 缺口天数 / 产物步数）逐一对得上（同一份 `loop_observe.observe()`；两面各报一个数 = 迟早漂）",
  (() => {
    if (!obs96) return false;
    const m = dryH96.match(/观测：存档\s*(\d+)\s*天（(\S+)\s*→\s*(\S+)，资金流缺口\s*(\d+)\s*天）·\s*产物\s*(\d+)\s*步/);
    if (!m) return false;
    return Number(m[1]) === obs96.history.dates && m[2] === (obs96.history.first || "—") && m[3] === (obs96.history.last || "—") &&
      Number(m[4]) === obs96.flow.gaps && Number(m[5]) === obs96.products.steps;
  })(),
  (() => { const m = dryH96.match(/观测：([^\n]*)/); return "人看=" + (m ? m[1].slice(0, 70) : "（无）") + " / 机器=" + (obs96 ? JSON.stringify({ dates: obs96.history.dates, first: obs96.history.first, last: obs96.history.last, gaps: obs96.flow.gaps, steps: obs96.products.steps }) : "（没有 obs 段）"); })());
chk("★ N96：`obs` 的**形态**齐全且自洽：`at`/`recentDays`/`history.coverage`/`flow`/`latest`/`products`/`live`/`health`/`thresholds` 都在；`gapDates` 与 `daysWithGaps` **同长**、且后者只装有缺口的天（防「整段 flow.days 灌进台账」——真数据根上那是 19 条 ≈5.1KB）",
  !!obs96 && ["at", "recentDays", "history", "flow", "latest", "products", "live", "health", "thresholds"].every(k => Object.prototype.hasOwnProperty.call(obs96, k)) &&
  Array.isArray(obs96.flow.gapDates) && obs96.flow.gapDates.length === obs96.flow.daysWithGaps.length &&
  obs96.flow.daysWithGaps.every(d => (d.missing || 0) > 0) &&
  obs96.products.items.every(it => it.products === undefined && it.missing === undefined) &&
  !!obs96.history.coverage && typeof obs96.history.coverage.trading === "number",
  obs96 ? "flow 摘要=" + JSON.stringify({ dates: obs96.flow.dates, gaps: obs96.flow.gaps, daysWithGaps: obs96.flow.daysWithGaps.length }) + " / 投影字节 " + JSON.stringify(obs96).length : "（没有 obs 段）");
  /* ★ N281：**规则与证据包正在读、投影却吃掉**的四个诊断输入（同一类第四次：N96 投影 → N275 `products` → N280 `waits` → 这里）。
   *   投影是**只读机器面**唯一的输入面（台账那一轮的 `obs`、`--dry --json` 都吃它）⇒ 少一格就等于那个人**看不到那条判定所依据的原始数**：
   *   ① `coverage.beyond`（日历外、判不了的天数）② `latest.flowSources`（**文件级**口径 —— N250 要的是"两侧都印"）
   *   ③ `products.live`（参照点排除了哪些运行期状态步骤）④ `products.items[].live`（同一件事按步骤）。 */
  const OF281 = require(P("src", "core", "loop_obs_facts.js"));
  const IN281 = { at: "T", recentDays: 7,
    history: { dates: 22, first: "20260906", last: "20260930", scanned: 22, coverage: { days: 22, trading: 15, covered: 15, nonTrade: 5, beyond: 2, missing: ["20260921"] } },
    flow: { dates: [], scanned: 0, maxRows: 0, gaps: [], errors: [], days: [] },
    flowLatest: { date: "20260930", rows: 929, missing: 0, carried: 929, carriedCrossDay: 0, carriedFrom: { "20260930": 929 }, src: { eastmoney: 929 }, flowSources: { eastmoney: 0, sina: 0, none: 929 }, nonTrade: false, calSrc: "不可用" },
    products: { items: [{ key: "alerts", label: "告警台账", ageDays: 0.5, lagDays: 0, newest: "x", oldestKey: "alerts_log.json", live: true },
      { key: "picks", label: "选股连榜", ageDays: 3.5, lagDays: 1.8, newest: "y", oldestKey: "picks_data.js", live: false }],
      missing: [], notFile: [], stale: ["picks"], lagging: ["picks"], newestKey: "alerts", laggingPending: [], live: ["alerts"] },
    live: {}, health: null, server: null, thresholds: { staleWarnDays: 3 } };
  const P281 = OF281.obsFacts(IN281, { length: 13 });
  const has281 = (o) => !!o && !!o.history && !!o.history.coverage && o.history.coverage.beyond === 2 && !!o.latest &&
    JSON.stringify(o.latest.flowSources) === JSON.stringify({ eastmoney: 0, sina: 0, none: 929 }) && JSON.stringify(o.latest.src) === JSON.stringify({ eastmoney: 929 }) &&
    Array.isArray(o.products.live) && o.products.live.length === 1 && o.products.live[0] === "alerts" &&
    !!(o.products.items || []).filter(i => i.key === "alerts")[0] && !!(o.products.items || []).filter(i => i.key === "alerts")[0].live &&
    !(o.products.items || []).filter(i => i.key === "picks")[0].live;
  chk("★ N281：投影必须带 `coverage.beyond` / `latest.flowSources` / `products.live` / `products.items[].live` —— 且**两侧口径都在**（逐行 `src` 与文件级 `flowSources` 同时发：N250 的纪律是「两侧都印、点数以逐行源为准」，只发一侧等于把矛盾藏起来）",
    has281(P281),
    "beyond=" + P281.history.coverage.beyond + " · 逐行=" + JSON.stringify(P281.latest.src) + " · 文件级=" + JSON.stringify(P281.latest.flowSources) +
    " · products.live=" + JSON.stringify(P281.products.live) + " · items[].live=" + JSON.stringify(P281.products.items.map(i => i.key + ":" + i.live)));
  const OLD281 = JSON.parse(JSON.stringify(P281));
  delete OLD281.history.coverage.beyond; delete OLD281.latest.flowSources; delete OLD281.products.live;
  OLD281.products.items.forEach(i => { delete i.live; });
  chk("★ N281 负向（守卫不许空转）：把**旧投影形状**（手写一份缺这四格的）喂进同一判据必须判失败；**只缺一格**（只把 `flowSources` 删掉）也必须红 —— 判据不是「有 `src` 就绿」",
    !has281(OLD281) && (() => { const one = JSON.parse(JSON.stringify(P281)); delete one.latest.flowSources; return !has281(one); })(),
    "缺四格 ⇒ " + has281(OLD281) + " · 只缺 flowSources ⇒ " + (() => { const one = JSON.parse(JSON.stringify(P281)); delete one.latest.flowSources; return has281(one); })());
  chk("★ N281（体积政策不破）：加上这四格后，**真数据根**上投影仍必须 < 全量观测的**一半** —— §N96 那条政策的原话是「别把 `flow.days` 整段灌进台账」",
    (() => {
      const hasHist281 = (() => { try { return fs.readdirSync(path.join(REAL_DATA, "history")).filter(f => /^\d{8}\.json$/.test(f)).length >= 1; } catch (e) { return false; } })();
      if (!hasHist281) return true;                                  /* 全新 clone：靶子不存在 ⇒ 判不了（不许空转成失败） */
      const OB = require(P("src", "core", "loop_observe.js"));
      const full = OB.observe({ dir: REAL_DATA, root: path.dirname(REAL_DATA), recentDays: 7, now: Date.now() }, {});
      const pj = OF281.obsFacts(full, { length: 13 });
      return JSON.stringify(pj).length * 2 < JSON.stringify(full).length;
    })(),
    (() => { try {
      if (!fs.readdirSync(path.join(REAL_DATA, "history")).filter(f => /^\d{8}\.json$/.test(f)).length) return "判不了：真数据根没有逐日存档";
      const OB = require(P("src", "core", "loop_observe.js"));
      const full = OB.observe({ dir: REAL_DATA, root: path.dirname(REAL_DATA), recentDays: 7, now: Date.now() }, {});
      const pj = OF281.obsFacts(full, { length: 13 });
      return "投影 " + JSON.stringify(pj).length + "B / 全量 " + JSON.stringify(full).length + "B = " + Math.round(JSON.stringify(pj).length / JSON.stringify(full).length * 100) + "%";
    } catch (e) { return "（真数据根观测失败：" + e.message + "）"; } })());
chk("★ N96 对照（守卫不许空转）：`obs` 是**从真磁盘观测的**、不是常量模板 —— 换一个**有存档**的数据根，`history.dates` 与首末日期必须跟着变（拿真数据根对照：它 19 天、且末日在 `history/` 里真的有那份文件）",
  (() => {
    /* ★ N191：真数据根里**没有逐日存档**（全新 clone / 没抓过快照）⇒ 这条对照的靶子不存在，判不了 */
    const hasHist96 = (() => { try { return fs.readdirSync(path.join(REAL_DATA, "history")).filter(f => /^\d{8}\.json$/.test(f)).length >= 1; } catch (e) { return false; } })();
    if (!hasHist96) return true;
    const OB = require(P("src", "core", "loop_observe.js")), OF = require(P("src", "core", "loop_obs_facts.js"));   /* ★ N96：投影的**唯一实现**（拆出 loop_diag 的动机见该文件头） */
    const real = OF.obsFacts(OB.observe({ dir: REAL_DATA, root: path.dirname(REAL_DATA), recentDays: 7, now: Date.now() }, {}), { length: 13 });
    const empty = obs96;
    if (!real || !empty) return false;
    const realLast = String(real.history.last || "");
    return real.history.dates >= 1 && real.history.dates !== empty.history.dates && realLast.length === 8 &&
      fs.existsSync(path.join(REAL_DATA, "history", realLast + ".json"));
  })(),
  (() => { try { const hasHist96b = (() => { try { return fs.readdirSync(path.join(REAL_DATA, "history")).filter(f => /^\d{8}\.json$/.test(f)).length >= 1; } catch (e) { return false; } })();
    if (!hasHist96b) return "判不了：本机真数据根 `" + REAL_DATA + "` 里没有逐日存档（全新 clone / 未抓过快照）—— 对照的靶子不存在";
    const OB = require(P("src", "core", "loop_observe.js")), OF = require(P("src", "core", "loop_obs_facts.js"));
    const real = OF.obsFacts(OB.observe({ dir: REAL_DATA, root: path.dirname(REAL_DATA), recentDays: 7, now: Date.now() }, {}), { length: 13 });
    return "真数据根 " + real.history.dates + " 天（" + real.history.first + " → " + real.history.last + "）· 缺口 " + real.flow.gaps + " 天 · 产物 " + real.products.steps + " 步 · 投影 " + JSON.stringify(real).length + "B";
  } catch (e) { return "（真数据根观测失败：" + e.message + "）"; } })());
chk("★ N96：这一格**真的进了台账**（不只是 `--dry` 的内存记录）—— 真跑一轮（`focus=data` + `skip=data.chain-step` ⇒ 不执行任何动作）后，`loop_log.json` 里那一轮带着 `obs`（空数据根上有 blocker ⇒ 退出码 4 属正常，这里只看写下来的记录）",
  (() => {
    const dl = path.join(tmp, "d96l");
    spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--focus=data", "--skip=data.chain-step", "--quiet", "--dir=" + dl], { encoding: "utf8", timeout: 180000 });
    let led = null; try { led = JSON.parse(fs.readFileSync(path.join(dl, "loop_log.json"), "utf8")); } catch (e) { return false; }
    const rd = (led.rounds || [])[0] || {};
    return !!rd.obs && !!rd.obs.history && rd.obs.history.dates === 0 && rd.obs.products.steps >= 10 &&
      Array.isArray(rd.obs.flow.daysWithGaps) && !!(rd.obs.thresholds && rd.obs.thresholds.staleWarnDays > 0);
  })(),
  "（真跑一轮后台账里的 `obs` 存在、`products.steps` ≥10、阈值也带上了）");

/* ---------------- 8. 这三节**只许在重定向过的目录里删东西**（守卫不许把真 data/ 真 dist/ 当靶子） ---------------- */
sec("8. 删除类用例的**靶子**必须是重定向过的临时目录（真 `data/` / 真 `dist/` 一个文件都不许少）");
const realAfter = { briefs: snapDir(REAL_BRIEFS), dist: snapDir(REAL_DIST) };
const realDirsOk92 = realBefore.briefs !== "(不存在)" && realBefore.dist !== "(不存在)";
chk("★ N92：本套件跑完，真 `data/loop_briefs/` 与真 `dist/` 的**文件名集合逐字未变**（所有 `--apply` 都只落在 `DSH_*_DIR` 指向的临时目录里）",
  realBefore.briefs === realAfter.briefs && realBefore.dist === realAfter.dist &&
  (realDirsOk92 || (realAfter.briefs === "(不存在)" && realAfter.dist === "(不存在)")),
  realDirsOk92 ? ("loop_briefs=" + realAfter.briefs.split(",").length + " 项 / dist=" + realAfter.dist.split(",").length + " 项（逐字未变）")
    : ("判不了靶子（本机没有真 data/loop_briefs 或 dist）⇒ 只剩「跑完也没在真数据根里造出东西」：" + realAfter.briefs + " / " + realAfter.dist));
chk("★ N92 对照（守卫不许空转）：临时靶子**确实被删过**（否则上面那条在「什么都没跑」时也能绿）—— 拒判那组一份没少、正常那组只剩 3 份",
  JSON.stringify(left13(dBadN)) === JSON.stringify(["round-1.md", "round-2.md"]) &&
  fs.existsSync(path.join(tmp, "d1-ok", "loop_briefs")) &&
  JSON.stringify(fs.readdirSync(path.join(tmp, "d1-ok", "loop_briefs")).sort()) === JSON.stringify(["round-1.md", "round-2.md", "round-3.md"]),
  "拒判靶子 2 份仍在 / 正常靶子剩 " + JSON.stringify(fs.readdirSync(path.join(tmp, "d1-ok", "loop_briefs")).sort()));
chk("★ N92：第 2 组的两次默认跑（无法重定向，`backups/` 走的是真仓库根）**只报不做** —— 真 `backups/` 的文件名集合逐字未变（那两档没有 `DSH_*_DIR` 开关，这就是「没写 `--apply`」的机器判据）",
  backupsBefore === snapDir(REAL_BACKUPS) && (backupsBefore !== "(不存在)" || snapDir(REAL_BACKUPS) === "(不存在)"),
  "backups=" + snapDir(REAL_BACKUPS).split(",").length + " 项（逐字未变" + (backupsBefore === "(不存在)" ? "；★ N191：本机没有真 `backups/` ⇒ 判据只剩「跑完也没把它造出来」" : "") + "）");

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("9. 数据根里的**环路留证存量**（N144）：清理报告要认识它们，且**一个都不许进删除计划**");
/* 来历（实测 2026-09-28）：临时根里放一份 `.corrupt-*`、一份 `.tmp`、一份 `.shape-*` ——
 *   `cleanup.js` 的报告段**一个字都没有**（本仓对 `backups/` 正是用"判据碰不到的字节"批评这一类），
 *   而它们与 `loop_botched/` 同级：不可重生成的现场。口径与 `--status` 的 `rootEvidence` 同一实现。 */
const evTmp144 = fs.mkdtempSync(path.join(os.tmpdir(), "loopclean144-"));
const evDir144 = path.join(evTmp144, "data"); fs.mkdirSync(evDir144, { recursive: true });
require(P("src", "core", "loop_ledger.js")).saveLedger(evDir144, { version: 1, rounds: [{ n: 1, at: "T1", dir: evDir144, phase: "noop", issues: [], executed: [], ledger: { ok: true } }] }, {});
["loop_log.json.corrupt-2026-09-01T00-00-00-000Z", "loop_log.json.tmp", "loop_log.json.shapes-bad"]
  .forEach(f => fs.writeFileSync(path.join(evDir144, f), "{}", "utf8"));   /* ⚠ 名字必须是**真写入器**写的那个：`.shapes-bad`（N146）—— 编成 `.shape-<ts>` 会让这一类数不到 */
const out144 = cleanTxt([], { DSH_DATA_DIR: evDir144 });   /* 默认（dry-run）：只报不做 */
const plan144 = out144.split("报告")[0] || "";
chk("★ N144：报告段点出「数据根留证：3 份（corrupt 1 · shape 1 · tmp 1）」并说清它们**不可重生成**、本项**没有删除档位**",
  /数据根留证：3 份/.test(out144) && /corrupt 1/.test(out144) && /shape 1/.test(out144) && /tmp 1/.test(out144) &&
  /本项\*\*没有\*\*删除档位/.test(out144) && /不可重生成/.test(out144),
  (out144.split("\n").filter(l => /数据根留证/.test(l))[0] || "（没有那行）").trim().slice(0, 140));
chk("★ N144 负向（不许进删除计划）：那三个文件名**一个都不出现在「清理计划」段**（它们只在报告段里被列出）；`--only=briefs --apply` 也不许碰它们",
  !/corrupt-|\.tmp|shapes-bad/.test(plan144) &&
  (() => { const o = cleanTxt(["--only=briefs", "--days=0", "--apply"], { DSH_DATA_DIR: evDir144 });
    return fs.readdirSync(evDir144).filter(f => /corrupt-|\.tmp$|shapes-bad/.test(f)).length === 3 &&
      !/corrupt-|shapes-bad/.test(String(o).split("报告")[0] || ""); })(),
  "计划段含文件名=" + /corrupt-|\.tmp|shapes-bad/.test(plan144) + " / `--only=briefs --apply` 后盘上留证仍是 3 个");
try { fs.rmSync(evTmp144, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("10. ★N164：`cutbak` / `backups` / `devout` 三档的**年龄闸**（扫描根可重定向 ⇒ 这三档第一次有真靶子）");
/* 来历（实测 2026-09-29）：在真仓里放一个刚创建 1 秒的 `tools/_probe_fresh.bak-cutblock`，`node scripts/cleanup.js --only=cutbak`
 *   立刻把它列进**删除计划** —— 而它是 `cut_block.js` 那一刀的**回滚副本**（"验证通过后应删"里的"验证通过"**没有机器判据**）
 *   ⇒ 一条 `--apply` 就能在手术中途把唯一副本删掉。本仓对其它回滚副本的处置正相反（`loop_botched/*.patch` = 本项没有删除档位）。
 *   ⚠ 这三档此前**没法测**（扫描根写死 `ROOT`，见本文件上面的注释）⇒ N164 顺手加了 `DSH_CLEAN_ROOT`（与 N88 的 `DSH_DIST_DIR` 同形）。 */
const OLD10 = new Date(Date.now() - 60 * 86400000);
const mk10 = (p, txt, old) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt, "utf8"); if (old) fs.utimesSync(p, OLD10, OLD10); };
const R10 = path.join(tmp, "root10");
mk10(path.join(R10, "tools", "fresh.bak-cutblock"), "刚切完、还没验", false);
mk10(path.join(R10, "tools", "old.bak-cutblock"), "早就验过了", true);
mk10(path.join(R10, "backups", "new.bak"), "新备份", false);
mk10(path.join(R10, "backups", "old.pre400"), "旧备份", true);
mk10(path.join(R10, "archive", "dev-out", "new.log"), "新日志", false);
mk10(path.join(R10, "archive", "dev-out", "old.log"), "旧日志", true);
const out10 = cleanTxt(["--days=30"], { DSH_CLEAN_ROOT: R10 }), plan10 = out10.split("报告")[0] || "";
chk("★ N164：旧的进计划、**刚创建的那三份不进**（`cutbak` 旧实现**没有**年龄闸 ⇒ 实测 1 秒前的留档立刻进计划）；且打印出**扫描根**",
  /\[cutbak\] .*old\.bak-cutblock/.test(plan10) && !/\[cutbak\] .*fresh\.bak-cutblock/.test(plan10) &&
  /\[backups\] .*old\.pre400/.test(plan10) && !/\[backups\] .*new\.bak/.test(plan10) &&
  /\[devout\] .*old\.log/.test(plan10) && !/\[devout\] .*new\.log/.test(plan10) && /扫描根被 `DSH_CLEAN_ROOT` 重定向/.test(out10),
  (plan10.split("\n").filter(l => /\[(cutbak|backups|devout)\]/.test(l)).join(" ｜ ") || "（计划段没有这三档）").slice(0, 190));
const app10 = cleanTxt(["--apply", "--days=30"], { DSH_CLEAN_ROOT: R10 });
chk("★ N164：`--apply` **只删旧的**（三份刚创建的原样还在）—— 回滚副本不会被一条 `--apply` 带走",
  !fs.existsSync(path.join(R10, "tools", "old.bak-cutblock")) && fs.existsSync(path.join(R10, "tools", "fresh.bak-cutblock")) &&
  !fs.existsSync(path.join(R10, "backups", "old.pre400")) && fs.existsSync(path.join(R10, "backups", "new.bak")) &&
  !fs.existsSync(path.join(R10, "archive", "dev-out", "old.log")) && fs.existsSync(path.join(R10, "archive", "dev-out", "new.log")) &&
  /扫描根被 `DSH_CLEAN_ROOT` 重定向/.test(app10),
  "旧的三份已删=" + !fs.existsSync(path.join(R10, "tools", "old.bak-cutblock")) + " / 新的三份还在=" +
    (fs.existsSync(path.join(R10, "tools", "fresh.bak-cutblock")) && fs.existsSync(path.join(R10, "backups", "new.bak")) && fs.existsSync(path.join(R10, "archive", "dev-out", "new.log"))));
chk("★ N164 负向（守卫不许空转）：`--days=9999` ⇒ 三档**一个都不进计划**（年龄闸真的按 `--days` 走）",
  !/\[(cutbak|backups|devout)\]/.test((cleanTxt(["--days=9999"], { DSH_CLEAN_ROOT: R10 }).split("报告")[0] || "")), "9999 天的计划里三档都为空");
/* ---------------- 9. ★ N233：`server.stale` 要能**点名**是哪个文件（只报个数 ⇒ 运维得自己翻 mtime） ---------------- */
sec("9. ★ N233 · `obs.server.newest` 必须**点名**最新那个源码文件（人看 / 证据包 / 记录三面同源）");
{
  const OB = require(P("src", "core", "loop_observe.js")), OF = require(P("src", "core", "loop_obs_facts.js"));
  const root = path.join(tmp, "s233"), dir = path.join(root, "data");
  fs.mkdirSync(path.join(root, "src", "server"), { recursive: true }); fs.mkdirSync(dir, { recursive: true });
  const now = Date.now(), old = new Date(now - 10800000), mid = new Date(now - 10000000), fresh = new Date(now - 60000), fresher = new Date(now - 30000);   /* 前两个**都比服务启动早**（服务起于 now-2.5h）⇒ 只有 fresh.js / fresh2.js 算"比它新"（★ N242 要**两个**，才验得了"另外那个是谁"） */
  fs.writeFileSync(path.join(root, "server.js"), "// s\n", "utf8"); fs.writeFileSync(path.join(root, "src", "server", "old.js"), "// o\n", "utf8"); fs.writeFileSync(path.join(root, "src", "server", "fresh.js"), "// f\n", "utf8"); fs.writeFileSync(path.join(root, "src", "server", "fresh2.js"), "// f2\n", "utf8");
  fs.utimesSync(path.join(root, "server.js"), old, old); fs.utimesSync(path.join(root, "src", "server", "old.js"), mid, mid); fs.utimesSync(path.join(root, "src", "server", "fresh.js"), fresh, fresh); fs.utimesSync(path.join(root, "src", "server", "fresh2.js"), fresher, fresher);
  fs.writeFileSync(path.join(dir, "server_started.json"), JSON.stringify({ at: new Date(now - 9000000).toISOString(), pid: process.pid, port: 8008 }), "utf8");
  const ob = OB.observe({ dir: dir, root: root, recentDays: 7, now: now }, {});
  const s = (ob && ob.server) || {}, rec = (OF.obsFacts(ob, { length: 13 }) || {}).server || {};
  const named = (v) => /fresh\.js$/.test(String(v || "").replace(/\\/g, "/"));
  chk("★ N233：`obs.server.newest`（以及**投影后**的记录里同字段）**点名**最新的那个源码文件 —— 只报「N 个文件比它新」的话，读者还得自己翻 mtime（实测第 189 轮我就是这么干的）",
    s.stale === true && s.newer === 2 && /fresh2\.js$/.test(String(s.newest || "").replace(/\\/g, "/")) && s.newest === rec.newest,
    "newer=" + s.newer + " · newest=" + String(s.newest || "?").replace(/\\/g, "/") + " · 投影=" + String(rec.newest || "?").replace(/\\/g, "/"));
  chk("★ N242：`newerList` 把**每一个**比服务新的源文件都点名（**新→旧**，最多 5 个）、**不**混进比服务旧的文件，且投影后与观测一致 —— 旧形状只有「最新那个」⇒ `2 个文件比它新` 时另外那个读不到",
    Array.isArray(s.newerList) && s.newerList.length === 2 && /fresh2\.js$/.test(String(s.newerList[0]).replace(/\\/g, "/")) && named(s.newerList[1]) &&
    s.newerList.every(p => !/(old|server)\.js$/.test(String(p).replace(/\\/g, "/"))) && s.newerList.length <= 5 &&
    JSON.stringify(rec.newerList) === JSON.stringify(s.newerList),
    "newerList=" + JSON.stringify((s.newerList || []).map(p => String(p).replace(/\\/g, "/"))));
  chk("★ N242 负向（守卫不许空转）：旧形状（**没有** `newerList`）里 `newer>0` 也**不许**被读成「已经点名全了」（投影只给空数组 ⇒ 规则退回 mtime 口径），而空清单本身判不出任何文件名",
    !!(OF.obsFacts({ server: { started: true, alive: true, newer: 2, newest: "/x/src/server/only.js", stale: true } }, { length: 13 }) || {}).server &&
    ((OF.obsFacts({ server: { started: true, alive: true, newer: 2, newest: "/x/src/server/only.js", stale: true } }, { length: 13 }) || {}).server || {}).newerList.length === 0 &&
    !named([]) && !named("") && !named(path.join(root, "src", "server", "old.js")) && !named(path.join(root, "server.js")),
    "（旧形状只有计数 ⇒ 这条判据在它上面为假）");
}
/* ---------------- 10. ★ N234：`ageDays` 必须取**最旧**那个产物（同段里有成员在动会掩盖旧的那个） ---------------- */
sec("10. ★ N234 · 一步有多个产物时 `ageDays` 取**最旧**那个（`oldestKey` 点名）—— 只取最新会被「同段另一个文件在动」掩盖");
{
  const OB = require(P("src", "core", "loop_observe.js")), STEPS = require(P("src", "server", "close_chain.js")).STEPS;
  const dir = path.join(tmp, "p234"); fs.mkdirSync(dir, { recursive: true });
  const now = Date.now(), DAY = 86400000;
  /* ★ 2026-10-08：产物"该判超期"的**唯一**判据是交易日历（见 `src/core/loop_cal_fresh.js`）⇒ 用墙上时钟的
   *   "3.4 天前"在长假里会落进假期中段（那时按口径是**新鲜**的）。这里把"偏旧"那一档改成贴着
   *   **最后一个已收盘交易日**往前 4 天造 —— 锚点仍只有一份实现（共用夹具），本文件不自算日历。 */
  const OLDMS = F.FIX_OLD - 4 * DAY;
  const mk = (name, ageDays) => { const p = path.join(dir, name); if (/sentiment$/.test(name)) fs.mkdirSync(p, { recursive: true }); else fs.writeFileSync(p, "// x\n", "utf8"); const t = new Date(ageDays >= 3 ? OLDMS : now - ageDays * DAY); fs.utimesSync(p, t, t); };
  STEPS.forEach(s => (s.products || []).forEach(p => mk(p, 0.1)));   /* 先全部新鲜 */
  mk("picks_data.js", 3.4);                                        /* 只有 `picks` 一步的**其中一个成员**偏旧 */
  const ob = OB.observe({ dir: dir, root: dir, recentDays: 7, now: now, steps: STEPS }, { steps: STEPS });
  const pk = (ob.products.items || []).filter(x => x.key === "picks")[0] || {};
  chk("★ N234：`picks_data.js` 3.4 天、`picks_log.json` 0.1 天 ⇒ 这一步 `ageDays` 必须 **≥3**（取最旧）、`oldestKey` 点名 `picks_data.js`、并进 `stale`（旧实现取 max ⇒ 报 0.1、`stale` 一声不吭）",
    pk.ageDays >= 3 && pk.oldestKey === "picks_data.js" && ob.products.stale.indexOf("picks") >= 0 && pk.newest != null,
    "picks.ageDays=" + pk.ageDays + " · oldesetKey=" + pk.oldestKey + " · stale=" + JSON.stringify(ob.products.stale));
  mk("picks_data.js", 0.1);                                        /* 负向：两个成员都新鲜 */
  const ob2 = OB.observe({ dir: dir, root: dir, recentDays: 7, now: now, steps: STEPS }, { steps: STEPS });
  const pk2 = (ob2.products.items || []).filter(x => x.key === "picks")[0] || {};
  chk("★ N234 负向（守卫不许空转）：两个成员都新鲜 ⇒ `picks` **不进** `stale`（判据盯的是「最旧那个」，不是步骤名）",
    ob2.products.stale.indexOf("picks") < 0 && pk2.ageDays < 3, "stale=" + JSON.stringify(ob2.products.stale) + " · ageDays=" + pk2.ageDays);
}

/* =========================================================================
 * ★ N283 · `--dir` 必须把**数据动作的子进程**也关在那个根里（否则"跑一轮"会改真数据）
 *   事故（2026-09-30，我自己踩的）：为了验收台账新字段，跑了 `--once --quiet --dir=<临时根>`，以为那一轮关在临时根里 ——
 *   计划的 9 步都在等收盘窗口、但 `character`/`backtest`/`futuresBars` **没有窗口守卫 ⇒ 真跑了**，
 *   而 `data.*` 的子进程**只拿到 `cwd`、从不设 `DSH_DATA_DIR`** ⇒ 三个产物写进**真 `data/`**（见 roadmap §四百七十七）。
 *   修法：`loop_act.executeOne` 给 `kind === "data"` 的动作接一层 `run`，把 `DSH_DATA_DIR=<父进程解析后的 ctx.dir>` 塞进子进程 env；
 *   `code`（验的是**仓库**）与 `agent`（外部进程）**有意不注入**。
 * ======================================================================= */
const AC283 = require(P("src", "core", "loop_act.js"));
const cap283 = () => { const seen = []; return { seen, run: (cmd, args, opts) => { seen.push({ cmd, args, opts: opts || {} }); return { code: 0, out: "✓ N283 假跑：不真起进程" }; } }; };
const dir283 = path.join(tmp, "n283 数据根");                     /* 带空格 + 相对仓库根 ⇒ 必须被解析成绝对路径 */
const ctx283 = (o) => Object.assign({ root: P("."), log: () => { } }, o || {});
const capA = cap283(), capB = cap283();
AC283.executeOne({ action: "data.chain-step", args: { step: "sectors" } }, ctx283({ dir: dir283, run: capA.run }));
/* ⚠ 对照组必须挑**真走 `ctx.run`** 的动作：`fixer.shell-cache-bump` 是**进程内**改 `public/sw.js` 的（它根本不调 `ctx.run`）——
 *   本轮第一版就拿它当对照，结果 `seen` 为空、断言崩；顺带在调试里**真把 `public/sw.js` 的 CACHE 从 v62 升到 v67**（已 `git checkout --` 还原）。 */
AC283.executeOne({ action: "fixer.baseline-record", args: { which: "constraints" } }, ctx283({ dir: dir283, run: capB.run, allowBaselineUpdate: true }));
const envA = (capA.seen[0] || {}).opts.env || {}, envB = (capB.seen[0] || {}).opts.env || {};
chk("★ N283：`data.*` 动作的子进程必须拿到 `DSH_DATA_DIR` = **父进程解析后的** `ctx.dir`（`path.resolve`，否则子进程 cwd 是仓库根、相对路径会解析到别处）；`code` 动作**不许**被注入（它验的是仓库）",
  capA.seen.length === 1 && envA.DSH_DATA_DIR === path.resolve(dir283) && path.isAbsolute(envA.DSH_DATA_DIR) &&
  capB.seen.length === 1 && !("DSH_DATA_DIR" in envB),
  "data ⇒ " + JSON.stringify(envA.DSH_DATA_DIR || null) + " / code ⇒ " + JSON.stringify(envB.DSH_DATA_DIR || null));
chk("★ N283 负向（守卫不许空转）：**没有** `ctx.dir`（老调用方 / 别的宿主）时不许凭空注入 `DSH_DATA_DIR`，而 `cwd` 与超时**照旧**传给子进程（注入不许把原有 opts 挤掉）",
  (() => { const c = cap283(); AC283.executeOne({ action: "data.chain-step", args: { step: "sectors" } }, ctx283({ run: c.run }));
    const o = (c.seen[0] || {}).opts || {}; return c.seen.length === 1 && !("DSH_DATA_DIR" in (o.env || {})) && o.cwd === P(".") && typeof o.timeoutMs === "number"; })(),
  (() => { const c = cap283(); AC283.executeOne({ action: "data.chain-step", args: { step: "sectors" } }, ctx283({ run: c.run }));
    const o = (c.seen[0] || {}).opts || {}; return "无 dir ⇒ env=" + JSON.stringify(o.env || null) + " · cwd=" + o.cwd + " · timeoutMs=" + typeof o.timeoutMs; })());
/* =========================================================================
 * ★ N285 · 审计那条高位红线的**组合面**必须有常驻门：中文路径从 git 读出来必须**真能用**
 *   审计 A4：`--porcelain` 默认 `core.quotepath=true` ⇒ 非 ASCII 路径写成八进制字面量，旧实现 strip 引号后直接交给 git
 *   ⇒ `git add -A -- "\346…"` → **exit 128 fatal: Invalid path** ⇒ 含中文路径的提交必然失败、且不回滚 ⇒ **永久脏树**。
 *   现有守卫各自只盖一半：`test_loop_safety.js` §9 用**假 run** 钉 `status()` 的旗标（`-c core.quotepath=false … -z`），
 *   另一半钉解析器（喂**合成字符串**）。**没有一条真的起 git** —— 而当年出事的正是"旗标 × 真实 git 输出"这个组合。
 *   ⚠ 放本套件而不是 `test_loop_safety.js`：后者 581 行 = 基线 576 + 容差 5（**贴顶**，与 N159 同一处境）。
 *   本守卫只在**临时 git 仓库**里造中文名文件（不碰真仓库、不碰 `data/`）。
 * ======================================================================= */
const G285 = require(P("src", "core", "loop_git.js"));
const d285 = path.join(tmp, "n285git"); fs.mkdirSync(d285, { recursive: true });
const run285 = (cmd, args) => {
  try { return { code: 0, out: String(execFileSync(cmd, args, { cwd: d285, encoding: "utf8", timeout: 30000 })) }; }
  catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
};
const CN285 = "方案 A：中文 路径.md";
const raw285 = (quote) => String(run285("git", ["-c", "core.quotepath=" + quote, "status", "--porcelain"]).out).split("\n").filter(Boolean)[0] || "";
run285("git", ["init", "-q"]);
fs.writeFileSync(path.join(d285, CN285), "x\n", "utf8");
run285("git", ["add", "--", CN285]);
run285("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "-m", "init"]);
fs.writeFileSync(path.join(d285, CN285), "y\n", "utf8");                     /* 已跟踪 + 被改动（不是 `??` 那条形态） */
const st285 = G285.status(d285, run285);
chk("★ N285：**真 git + 真中文路径**走一遍 `loop_git.status()` —— 路径必须**原样**（无八进制残渣、无引号）、且**逐条在磁盘上存在**（解析错一个字节，提交就是 `fatal: Invalid path`）",
  st285.ok && st285.dirty && st285.entries.some(e => e.path === CN285) && st285.files.some(f => f.indexOf(CN285) >= 0) &&
  st285.files.every(f => fs.existsSync(path.join(d285, f.replace(/^\?\? /, "")))) && !/\\\d{3}/.test(st285.files.join(" ")),
  "files=" + JSON.stringify(st285.files) + " · entries=" + JSON.stringify(st285.entries));
chk("★ N285 负向（守卫不许空转）：同一条改动、**默认 quotepath=true** 的「人可读」输出必须**不能**直接当路径用 —— 字面量在磁盘上取不到（正是 A4 那条 fatal），而 `unquotePath()` 还原**之后**必须命中磁盘",
  (() => { const line = raw285("true"), bare = line.slice(3); return /\\\d{3}/.test(line) && !fs.existsSync(path.join(d285, bare)) && fs.existsSync(path.join(d285, G285.unquotePath(bare))); })(),
  "原始首行=" + raw285("true").slice(0, 120));
H.done();
