#!/usr/bin/env node
"use strict";
/* =============================================================================
 * scripts/lint.js — 自研 lint 规则集（P3）：把"人记着"的规矩变成"机器拦得住"的门禁
 *
 * 为什么自己写而不是装 ESLint：本仓**零 npm 依赖**（部署/服务器/离线都能跑是硬约束），
 * 而这里要查的四件事都不是语法/风格问题，是**本仓特有的结构性纪律**：
 *
 *   ① check_data_paths —— 写数据必须走数据根（`DATA`/`dir`），不许写 `ROOT`。
 *      （实测这条规则上线当天就抓到一个真缺陷：server.js 的快照定时器 `|| ROOT`，
 *        默认路径下会把 market_latest.json 写进项目根，而所有读取方都在 `data/` 找。）
 *   ② 文件长度棘轮 —— 热点文件不许再长：超过基线一行就报错，缩短了提示刷新基线。
 *      （不是"一刀切 800 行"：那样只能得到一个永远红的门禁。棘轮才能拦住"慢慢变胖"。）
 *   ③ 层依赖门禁 —— 复用 `scripts/structure_audit.js --check`：反向依赖 / 环 / 根目录残留。
 *   ④ npm scripts 的路径必须存在 —— 实测 P7 之后 `package.json` 里一批脚本指向搬迁前的旧路径，
 *      "命令能不能跑"没人守；这条规则让 `npm run x` 不许指向不存在的文件。
 *   （附赠报告：前端内联 `on*` 的数量 —— CSP 从 Report-Only 收紧前的进度尺。）
 *
 * 用法：
 *   node scripts/lint.js                    # 跑全部规则
 *   node scripts/lint.js --update-baseline  # 把当前文件行数写成新基线（缩短后才该用）
 *   node scripts/lint.js --quiet            # 只打印结论与违例
 * 退出码：0 = 全部通过；1 = 有违例。
 * ==========================================================================*/
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
/* ★ N246：入参白名单（**宁松勿严**：漏一个真标志 = 一条工作流被闸门挡死；多认一个注释里提过的字 = 无害） */
const KNOWN = ["--quiet", "--reason", "--update-baseline", "--check", "--list", "--help", "-h"];
const args = process.argv.slice(2);
/* ★ N246：**入参闸门（共享唯一实现）** —— 放在**任何检查/写基线之前**：`--help` 退 0、未知标志退 2。
 *   实测教训：`history_backfill.js --help` 被静默忽略 ⇒ 直接跑了整套上游回填（N245）；这一条与 N232 同族。 */
{ const g = require("../src/shared/cli_flags.js").apply(args, KNOWN, "用法：node scripts/lint.js [--quiet] [--update-baseline --reason=…]（默认跑全部 6 条规则）"); if (g.exit !== null) process.exit(g.exit); }
/** ★ N106：`--reason=` 取**最后一个**（后来者覆盖）。`npm run lint:baseline -- --reason="…"` 会把用户的参数接在
 *  npm script **自带**的那个 `--reason=` **之后** ⇒ 取第一个会让"照抄就能用"变成"照抄记下的是模板原因"。 */
const reasonOf = (a) => { const h = (a || []).filter(x => String(x).indexOf("--reason=") === 0); return (h.length ? h[h.length - 1] : "--reason=（未写原因）").slice(9); };
const QUIET = args.indexOf("--quiet") >= 0;
const UPDATE_BASE = args.indexOf("--update-baseline") >= 0;
const BASE_FILE = path.join(__dirname, "lint_baseline.json");

const violations = [];
const notes = [];
const log = s => { if (!QUIET) console.log(s); };
const bad = (rule, msg) => { violations.push("[" + rule + "] " + msg); console.log("  ✗ " + msg); };
const ok = (rule, msg) => console.log("  ✓ " + msg);

/* ---------- 工具：列出要检查的源码文件 ---------- */
function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".git") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.name.endsWith(".js")) acc.push(p);
  }
  return acc;
}
const rel = p => path.relative(ROOT, p).replace(/\\/g, "/");
/* 内联 `on*` 要数**页面 + 前端脚本**（外链化之后，剩下的 handler 大多写在 JS 拼的 HTML 串里，
 * 它们在 DOM 里同样是内联属性、同样被 CSP 拦）。复用测试侧那份"合并检索源"，避免两处算法漂移。
 * ⚠ 必须在**基线写入块之前**就绪 —— 那个块要用它算 `inlineOn`（早期版本在这里踩了 TDZ）。 */
let withScripts = null;
try { withScripts = require("../test/_frontend_source.js"); } catch (e) { /* 缺了就退化成只数页面标记 */ }
/* 内联 `on*` 的两个口径（规则⑤与基线写入块共用 —— 定义在这里避免 TDZ）：
 *   页面口径 = 三个页面的标记；合并源口径 = 页面 + 前端脚本（外链化之后，剩下的 handler 大多写在 JS 拼的
 *   HTML 串里，只数页面标记会漏掉九成，而 CSP 拦的是 DOM 里最终出现的属性）。
 * ⚠ 数脚本时必须**先剥注释**：`event_delegate.js` 的文档注释里就写着 `onclick="…"` 的对照示例，
 *   不剥会把它当真内联属性（实测合并源报 6 处、真实 0 处），于是"CSP 能不能收紧"的结论就是假的。
 *   页面标记不剥（属性引号与正文撇号会把剥注释的状态机带偏），它本来就是 0。 */
const INLINE_PAGES = ["public/storage_dashboard.html", "public/mobile.html", "public/auth.html"];
const countInlineOn = t => (t.match(/\son[a-z]+\s*=\s*["']/g) || []).length;
function mergedInlineOn() {
  let n = 0;
  INLINE_PAGES.forEach(r => {
    const p = path.join(ROOT, r);
    if (fs.existsSync(p)) n += countInlineOn(fs.readFileSync(p, "utf8"));
  });
  if (withScripts) {
    /* 脚本里可能残留的内联段（以后又有人写回内联块时）也要算进合并源。 */
    INLINE_PAGES.forEach(r => {
      const p = path.join(ROOT, r);
      if (!fs.existsSync(p)) return;
      const blocks = (fs.readFileSync(p, "utf8").match(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/g) || []).join("\n");
      n += countInlineOn(withScripts.stripComments(blocks));
    });
    /* ⚠ **逐文件**剥注释再累加，不要把各文件拼起来剥一次：某个文件若以"引号奇偶不平衡"收尾
     * （正则字面量、模板串里的撇号等），剥注释的状态机会带着"仍在字符串里"跨进下一个文件，
     * 于是后面文件的注释不再被识别 —— 实测把 event_delegate.js 的文档示例
     * （`onclick="closeModal()"` 那三行）数成了真内联属性（合并报 3、逐文件为 0）。 */
    [withScripts.DESKTOP_JS, withScripts.MOBILE_JS, withScripts.AUTH_JS].forEach(list => {
      list.forEach(f => {
        const p = withScripts.PUB(f);
        if (fs.existsSync(p)) n += countInlineOn(withScripts.stripComments(fs.readFileSync(p, "utf8")));
      });
    });
  }
  return n;
}
const srcFiles = [];
["src", "test", "scripts", "tools", "public/js"].forEach(d => {
  const p = path.join(ROOT, d);
  if (fs.existsSync(p)) walk(p, srcFiles);
});
srcFiles.push(path.join(ROOT, "server.js"), path.join(ROOT, "data_root.js"), path.join(ROOT, "static_paths.js"));

/* =============================================================================
 * ① check_data_paths：数据根纪律（三条子规则，都是"机器一眼能判"的）
 *   ①a 写/读到**项目根**的数据文件：`path.join(ROOT, "market_latest.json")` —— P4 之后数据都在 data/
 *   ①b 声明了 `ROOT` 却从未使用的**死导入** —— 死导入会让"这个模块往哪个根写"变得含糊，
 *       下一个人很容易顺手用 ROOT 拼路径，正好踩红线（实测 P4 之后有 9 个）
 *   ①c 把 ROOT 当**目录**交出去（`|| ROOT` / `= ROOT` / `(ROOT)`）—— 只提示不判违例：
 *       这类要人判断，但实测它抓到过真缺陷（server.js 快照定时器 `SNAPSHOT_DIR || ROOT`
 *       会把 market_latest.json 写进项目根，而所有读取方都在 data/）
 * 白名单：`static_paths.js`（URL 根就是项目目录，合法）、`data_root.js`（定义 ROOT 的地方）。
 * ==========================================================================*/
log("① check_data_paths —— 数据根纪律（写根目录 / 死导入 / 交出 ROOT）");
const WRITE_CALL = /writeFileSync|appendFileSync|createWriteStream|mkdirSync|rmSync|unlinkSync|renameSync|copyFileSync/;
const ROOT_ALLOW = ["static_paths.js", "data_root.js", "scripts/lint.js"];
const ROOT_DECL = /^\s*const ROOT = require\(["'][^"']*data_root\.js["']\)\.ROOT;/;
const advisory = [];
let rootUses = 0, rule1a = 0, rule1b = 0;
for (const f of srcFiles) {
  if (ROOT_ALLOW.indexOf(path.basename(f)) >= 0) continue;
  const lines = fs.readFileSync(f, "utf8").split("\n");
  let rootMentions = 0, declLine = null;
  lines.forEach((l, i) => {
    if (/^\s*(?:\*|\/\/)/.test(l)) return;                      /* 注释里提到 ROOT 不算 */
    const n = (l.match(/\bROOT\b/g) || []).length;
    if (!n) return;
    if (ROOT_DECL.test(l)) { declLine = i + 1; return; }
    rootMentions += n;
    rootUses++;
    /* ①a：通过 ROOT 访问**看起来是数据文件**的东西。
     *   ⚠ 形态不止 `path.join(ROOT, "x.json")`：实测还有 `path.join(process.env.SNAPSHOT_DIR || ROOT, "memo.json")`
     *   ——「有覆盖变量就写对地方、没覆盖就写到项目根」这种"半修"最危险（本地开发永远不会发现），
     *   所以把 `path.join(<任意含 ROOT 的表达式>, "<单段文件名>")` 一并纳入。 */
    const single = l.match(/path\.join\(\s*[^,]*?\bROOT\b[^,]*?,\s*["'`]([^"'`/\\]+)["'`]/);
    const isDataFile = single && (/\.(json|txt|log|csv)$/.test(single[1]) || /(_data|_bars|_bars_long|_hist|_trend|_long)\.js$/.test(single[1]));
    const isConfig = single && /^(package\.json|package-lock\.json|tsconfig\.json)$/.test(single[1]);
    if (isDataFile && !isConfig) {
      rule1a++;
      bad("data-paths", rel(f) + ":" + (i + 1) + " 通过 ROOT 访问项目根的数据文件 `" + single[1] + "`（P4 之后应走 DATA）：" + l.trim().slice(0, 90));
      return;
    }
    /* ①c：把 ROOT 当目录交出去 —— 提示，人工判断 */
    if (/\|\|\s*ROOT\b|=\s*ROOT\s*[;,]|\(\s*ROOT\s*\)/.test(l)) advisory.push(rel(f) + ":" + (i + 1) + "  " + l.trim().slice(0, 90));
  });
  /* ①b：声明了却没用（只有声明那一行出现 ROOT） */
  if (declLine && rootMentions === 0) {
    rule1b++;
    bad("data-paths", rel(f) + ":" + declLine + " 声明了 ROOT 但全文件未使用（死导入：不该让「往哪个根写」含糊）");
  }
}
if (!rule1a && !rule1b) ok("data-paths", "扫描 " + srcFiles.length + " 个文件、" + rootUses + " 处有效 ROOT 使用：无写根目录数据、无死导入");
if (advisory.length) {
  console.log("  提示：把 ROOT 当目录交出去的 " + advisory.length + " 处（仓库级扫描器走 ROOT 属正常；数据读写不是）：");
  advisory.slice(0, 6).forEach(a => console.log("    · " + a));
}

/* ② 文件长度棘轮（只盯"运行链 + 前端 + 测试"这些热点；`scripts/`、`tools/` 是自己的工具，
 *   改工具不该触发"热点文件变胖"的告警） */
log("② 文件长度棘轮 —— 热点文件不许再变长");
const HARD_CAP = 800;                       /* 新文件的硬上限；已在基线里的老文件按基线判 */
/* 容差：允许每个文件比基线**多 5 行**而不报错（记为提示）。为什么给容差：这条规则的本意是拦"慢慢变胖"，
 * 而不是拦"给测试加三条断言" —— 每加一批断言就要重设一次基线，棘轮就退化成流程噪音了。
 * 超过容差才失败；想收紧就 `npm run lint:baseline`（并写清原因）。 */
const TOLERANCE = 5;
const LENGTH_SCOPE = srcFiles.filter(f => {
  const r = rel(f);
  return /^src\//.test(r) || /^public\/js\//.test(r) || /^test\//.test(r) || r === "server.js";
});
const sizes = {};
for (const f of LENGTH_SCOPE) sizes[rel(f)] = fs.readFileSync(f, "utf8").split("\n").length;
if (UPDATE_BASE) {
  const reason = reasonOf(args);
  /* 内联 on* 棘轮（⑤b 用）也在这里落盘：只许变少。
   * 基线键 = **页面路径**（早期版本写成 desktop/mobile/auth，与检查侧的键对不上 ⇒ 棘轮从来没真正生效过，
   * 每次都报"新页面…尚未入棘轮基线"）；另外单存合并源口径 `inlineOnMerged`（CSP 拦的是它）。 */
  const onNow = {};
  INLINE_PAGES.forEach(r => {
    const p = path.join(ROOT, r);
    if (fs.existsSync(p)) onNow[r] = countInlineOn(fs.readFileSync(p, "utf8"));
  });
  const mergedNow = mergedInlineOn();
  /* ★ 2026-09-26：`--update-baseline` **不许把棘轮抬高** —— 那等于把门关上。
   *   实测过这条漏洞：把一个热点文件从 620 加长到 633（lint 报 ✗）→ 跑一次 `npm run lint:baseline`
   *   → 再跑 lint 就**全绿**了，于是"热点文件只许拆分、不许加长"整条规矩可以被一次命令抹掉。
   *   棘轮本来就是单向的（容差 5 已经给了"给测试加三条断言"的余量）；真需要更长就**拆分**。
   *   确实要松绑（如修 bug 后行数变化）必须显式带 `LINT_BASELINE_ALLOW_GROWTH=1`，让这次松绑留痕。 */
  const oldBase = fs.existsSync(BASE_FILE) ? JSON.parse(fs.readFileSync(BASE_FILE, "utf8")) : {};
  const oldSizes = oldBase.sizes || {}, oldOn = oldBase.inlineOn || {}, oldMerged = oldBase.inlineOnMerged;
  const growth = [];
  Object.keys(sizes).forEach(f => { if (oldSizes[f] != null && sizes[f] > oldSizes[f]) growth.push(f + " " + oldSizes[f] + " → " + sizes[f] + " 行"); });
  INLINE_PAGES.forEach(r => { if (oldOn[r] != null && (onNow[r] || 0) > oldOn[r]) growth.push(r + " 内联 on* " + oldOn[r] + " → " + onNow[r] + " 处"); });
  if (oldMerged != null && mergedNow > oldMerged) growth.push("合并源内联 on* " + oldMerged + " → " + mergedNow + " 处");
  if (growth.length && process.env.LINT_BASELINE_ALLOW_GROWTH !== "1") {
    console.log("\n✗ 拒绝更新基线：" + growth.length + " 处会让棘轮**变松**（棘轮只许变短）：");
    growth.slice(0, 10).forEach(g => console.log("    · " + g));
    if (growth.length > 10) console.log("    …… 另有 " + (growth.length - 10) + " 处");
    console.log("  先拆分/精简再重设；确实需要更长的用：LINT_BASELINE_ALLOW_GROWTH=1 npm run lint:baseline --reason=\"…\"");
    process.exit(1);
  }
  fs.writeFileSync(BASE_FILE, JSON.stringify({
    note: "scripts/lint.js 的基线（文件行数棘轮 + 前端内联 on* 棘轮；两者都只许变短）",
    updatedAt: new Date().toISOString().slice(0, 19),
    reason: reason,
    sizes: sizes,
    inlineOn: onNow,
    inlineOnMerged: mergedNow
  }, null, 2) + "\n", "utf8");
  console.log("\n→ 已更新 " + rel(BASE_FILE) + "（" + Object.keys(sizes).length + " 个文件；内联 on* " +
    JSON.stringify(onNow) + "，合并源 " + mergedNow + "；原因：" + reason + "）");
  process.exit(0);
}
const base = fs.existsSync(BASE_FILE) ? JSON.parse(fs.readFileSync(BASE_FILE, "utf8")).sizes : {};
let grew = 0, shrank = 0;
for (const [f, n] of Object.entries(sizes)) {
  const b = base[f];
  if (b == null) {
    if (n > HARD_CAP) { bad("file-length", f + " 是新文件但已 " + n + " 行（上限 " + HARD_CAP + "）：请拆分后再进来"); }
    else notes.push("新文件 " + f + " = " + n + " 行（未入基线，未超上限）");
    continue;
  }
  if (n > b + TOLERANCE) { grew++; bad("file-length", f + " 从 " + b + " 行涨到 " + n + " 行（+ " + (n - b) + " > 容差 " + TOLERANCE + "）：热点文件只许拆分、不许加长"); }
  else if (n > b) { notes.push("略增 " + f + " " + b + " → " + n + " 行（在容差内）"); }
  else if (n < b) { shrank++; notes.push("已变短 " + f + " " + b + " → " + n + " 行（可跑 --update-baseline 收紧棘轮）"); }
}
if (!grew) ok("file-length", "无文件超过基线（基线 " + Object.keys(base).length + " 个文件" + (shrank ? "，" + shrank + " 个已变短" : "") + "）");

/* =============================================================================
 * ③ 层依赖门禁（复用 structure_audit --check：反向依赖 / 环 / 根目录残留）
 * ==========================================================================*/
log("③ 层依赖门禁 —— server → fetch → core → shared，无环、根目录无残留");
try {
  const out = execFileSync(process.execPath, [path.join(__dirname, "structure_audit.js"), "--check"], { cwd: ROOT, encoding: "utf8" });
  const last = out.trim().split("\n").filter(l => /结构门禁/.test(l)).pop() || "结构门禁通过";
  ok("layers", last.replace(/^[✓✗]\s*/, ""));
} catch (e) {
  const tail = ((e.stdout || "") + (e.stderr || "")).trim().split("\n").filter(l => /⚠|✗/.test(l));
  bad("layers", "结构门禁未过：" + (tail.slice(0, 4).join(" ｜ ") || e.message));
}

/* =============================================================================
 * ④ npm scripts 里引用的文件必须存在
 * ==========================================================================*/
log("④ npm scripts 路径存在性");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
let scriptRefs = 0, scriptBad = 0;
for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
  const m = String(cmd).match(/[\w./\\-]+\.js\b/g) || [];
  m.forEach(f => {
    scriptRefs++;
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) { scriptBad++; bad("npm-scripts", "scripts." + name + " 指向不存在的 " + f); }
  });
}
if (!scriptBad) ok("npm-scripts", (pkg.scripts ? Object.keys(pkg.scripts).length : 0) + " 条 script、" + scriptRefs + " 处 .js 引用全部存在");

/* =============================================================================
 * ⑤ 前端内联（CSP 收紧的两条前置条件，现在都是**门禁**）
 *   ⑤a 内联 `<script>` 块必须为 0 —— 硬门禁（CSP 强制时它会**静默失效**：整段脚本不执行）
 *   ⑤b 内联 `on*` 属性走**棘轮**（不得高于基线，只许变少）—— 存量 19 处要提取具名函数才能清掉，
 *       在那之前不许**新增**；基线存 `scripts/lint_baseline.json` 的 `inlineOn`。
 * 为什么把"报告"升成门禁：`unsafe-inline` 只服务这两件事。前者已经搬完（3568 行 → 外链文件），
 * 一旦有人又写回内联块，CSP 收紧的那一刻页面就会整段失灵 —— 这种回归必须由机器拦，不能靠记性。
 * ==========================================================================*/
log("⑤ 前端内联门禁（CSP 收紧的两条前置：内联 <script> = 0、内联 on* 只减不增）");
const baseFile = fs.existsSync(BASE_FILE) ? JSON.parse(fs.readFileSync(BASE_FILE, "utf8")) : {};
const baseOn = baseFile.inlineOn || {};
const baseMerged = (baseFile.inlineOnMerged == null) ? null : baseFile.inlineOnMerged;
const curOn = {};
let scriptBlocks = 0, inlineTotal = 0;
INLINE_PAGES.forEach(rel => {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return;
  const markup = fs.readFileSync(p, "utf8");
  const blocks = (markup.match(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/g) || []).length;
  const on = countInlineOn(markup);
  scriptBlocks += blocks;
  inlineTotal += on;
  curOn[rel] = on;
  if (blocks) bad("inline-script", rel + " 里还有 " + blocks + " 个内联 <script> 块（CSP 强制时会整段失效）：" +
    "用 node tools/extract_inline_script.js --page=" + rel + " --list 看编号，再 --index=N --name=X.js --apply");
  if (baseOn[rel] == null) notes.push("新页面 " + rel + "：内联 on* " + on + " 处（尚未入棘轮基线）");
  else if (on > baseOn[rel]) bad("inline-on*", rel + " 的内联 on* 从 " + baseOn[rel] + " 涨到 " + on + " 处（CSP 收紧方向反了：只许改事件委托）");
  else if (on < baseOn[rel]) notes.push("内联 on* 已减少 " + rel + " " + baseOn[rel] + " → " + on + " 处（可跑 lint 的 --update-baseline 收紧棘轮）");
});
/* 合并源口径（页面 + 前端脚本，脚本侧剥注释）—— 这才是 CSP 真正会拦的数量，且是"能否收紧"的判据。 */
if (withScripts) {
  const all = mergedInlineOn();
  console.log("  合并源口径（页面 + 前端脚本，脚本已剥注释）：内联 on* 共 " + all +
    " 处 —— 这才是 CSP 会拦的数量（只数页面标记是 " + inlineTotal + " 处）");
  if (baseMerged == null) notes.push("合并源内联 on* = " + all + " 处（尚未入棘轮基线，跑 --update-baseline 落盘）");
  else if (all > baseMerged) bad("inline-on*", "合并源内联 on* 从 " + baseMerged + " 涨到 " + all + " 处（CSP 收紧方向反了：只许改事件委托）");
  inlineTotal = all;
}
if (!scriptBlocks) ok("inline-script", "三个页面内联 <script> 块 = 0（3568 行已全部外链化）");
if (inlineTotal === 0 && Object.keys(baseOn).length) ok("inline-on*", "内联 on* = 0（页面与合并源都是）—— CSP 可以收紧为强制了");
else console.log("  内联 on* 共 " + inlineTotal + " 处（页面标记 " + INLINE_PAGES.map(p => path.basename(p) + ":" + (curOn[p] || 0)).join(" · ") +
  "）—— 清零后才能把 CSP 从 Report-Only 收紧为强制");

/* =============================================================================
 * ⑥ AI 工程化约束门（复用 scripts/constraints.js --check）
 *   管的是 lint 自己管不到的四类**静默漂移**：
 *     ① 文档数字（AGENTS.md 是被注入每轮 AI 上下文的说明书，写错了没人发现的代价最大）
 *     ② "把门禁改松"以变绿（删断言 / 抬基线 / 从 check 里摘命令）—— lint 发现自己被删是不可能的，所以交给基线
 *     ③ 壳文件改了不升 sw.js 的 CACHE（老客户端静默用旧壳）
 *     ④ 新套件忘了登记进 deploy/ci.sh（CI 与本机门禁不一致 ⇒ 假绿）
 *   放在 lint 里（而不是只进 `npm run check`）：`lint` 是"规矩由机器守"的单一入口，
 *   只放 check 的话单跑 `npm run lint` 就漏了这一层。
 * ==========================================================================*/
log("⑥ AI 工程化约束门 —— 文档数字 / 壳缓存指纹 / 门禁只许变强 / CI 一致性");
try {
  const out = execFileSync(process.execPath, [path.join(__dirname, "constraints.js"), "--check"], { cwd: ROOT, encoding: "utf8" });
  const last = out.trim().split("\n").filter(l => /约束门通过/.test(l)).pop() || "约束门通过";
  ok("constraints", last.replace(/^[✓✗]\s*/, ""));
} catch (e) {
  const tail = ((e.stdout || "") + (e.stderr || "")).trim().split("\n").filter(l => /^\s+- \[/.test(l));
  bad("constraints", "约束门未过：" + (tail.slice(0, 4).map(s => s.trim()).join(" ｜ ") || e.message));
}

/* ---------- 结论 ---------- */
if (notes.length) { console.log("\n提示："); notes.slice(0, 8).forEach(n => console.log("  · " + n)); }
console.log("");
if (violations.length) {
  console.log("✗ lint 未过：" + violations.length + " 处违例");
  violations.slice(0, 20).forEach(v => console.log("  - " + v));
  process.exit(1);
}
console.log("✓ lint 全部通过（6 条规则：" + "data-paths / file-length / layers / npm-scripts / inline / constraints）");
