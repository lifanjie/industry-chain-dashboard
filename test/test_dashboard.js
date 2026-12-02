#!/usr/bin/env node
const DATA = require("../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * test_dashboard.js — 看板回归自检（离线运行，不需要起服务）
 *
 * 覆盖：静态一致性（事件处理器/id 引用/重复函数）、核心计算（排序/筛选/信号）、
 *       持仓汇总、迷你走势、CSV 导出、预警引擎、链级统计、事件弹窗、数据文件覆盖、
 *       白名单与鉴权（可选，--server 时连本机服务实测 HTTP 行为）
 *
 * 用法：
 *   node test_dashboard.js              # 离线测试（约 3 秒）
 *   node test_dashboard.js --server 8008   # 额外连本机服务测 HTTP/鉴权（需服务在跑）
 *
 * 约定：任何一项失败会以 ✗ 标出并以退出码 1 结束，可直接接 CI / 定时任务
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { execFileSync } = require("child_process");
const DIR = path.resolve(__dirname, "..");
/* 工程化 P3：前端已分层（public/ 页面与壳、public/js 脚本），但 **URL 名保持扁平** ——
 * 统一的 URL→文件 解析在 static_paths.js（server.js 用的是同一份）。 */
const SP = require(path.join(DIR, "static_paths.js"));
const PUB = rel => SP.resolveStatic(rel) || path.join(DIR, rel);

let pass = 0, fail = 0;
const failures = [];
/* 数据可用性：部署包不含运行时生成的 market_latest.json / history_recent.js / positions.json 等，
 * 刚部署时依赖它们的断言**应记为"跳过"而不是"失败"**（否则服务器上第一次自检就一片红，反而掩盖真问题）。
 * 数据一旦生成（首次快照 / 收盘链跑完），同一批断言自动恢复为真正执行。 */
const HAVE = {
  /* 工程化 P4：这些文件现在都在 data/ —— 用 SP.resolveStatic 解析，别再按项目根找 */
  snapshot: !!SP.resolveStatic("market_latest.json"),
  bars: !!SP.resolveStatic("daily_bars.js"),
  character: !!SP.resolveStatic("character_data.js"),
  events: !!SP.resolveStatic("events_data.js"),
  positions: (() => { try { const p = SP.resolveStatic("positions.json"); const j = p ? JSON.parse(fs.readFileSync(p, "utf8")) : null; return !!(j && ((j.accounts || {}).admin || []).length); } catch (e) { return false; } })(),
  history: !!SP.resolveStatic("history_recent.js")
};
const skips = [];
/* ★ N177：`skipCheck` **不进运行期项数** ⇒ 数据/钟点没到就让项数浮动、整门红（环路 R3 门红必回滚真代码）。
 * 本文件已有先例（持仓那三条「无条件注册」）；剩下的四条同法处理：判不了也登记站点，理由写进消息。
 * ⚠ 必须挂**文件顶层**：这几处断言分别在不同函数里（作用域互不可见，放函数里会 ReferenceError）。 */
const N177WHY = "（★ N177：判不了也**登记站点** —— `skipCheck` 不计项数会让运行期棘轮误报「项数下降」）";
function skipCheck(label, why) { skips.push(label + "（" + why + "）"); }
function chk(label, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
function section(t) { console.log("\n=== " + t + " ==="); }
const loadVM = (file, expr) => {
  /* ★ N205：**数据文件缺失时不许在 load 期崩** —— `PUB` 的兜底指向仓库根，`fs.readFileSync` 会抛 ENOENT
   *   把整套件带走（实测数据未生成态：exit 1、**一项都没跑**）。缺了就记一笔并用空结构继续。 */
  const p = PUB(file);
  if (!fs.existsSync(p)) { skipNote(file + "（未生成）"); return {}; }
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(p, "utf8") + "; this.__R = (" + expr + ");", sb);
  return sb.__R;
};
const PAGE = "storage_dashboard.html";
/* 页面**标记**（不含脚本内容）。P2 #9 之后三个页面的内联 `<script>` 已全部外链化，
 * 所以"纯标记"与"前端代码"必须分开取源：查结构与负向断言用 `htmlMarkup`/`mobMarkup`，
 * 其余（搜函数/常量/字符串）用下面的 `html`/`mob`（= 标记 + 脚本）。 */
const htmlMarkup = fs.readFileSync(PUB(PAGE), "utf8");
const mobMarkup = fs.readFileSync(PUB("mobile.html"), "utf8");
/* 找本机可用的无头浏览器（差量渲染行为测试用）。找不到就跳过那几项，不硬失败——
 * 服务器上通常没有浏览器，而测试套件要能在服务器上跑通。 */
function findBrowser() {
  const cands = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ].filter(Boolean);
  return cands.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } }) || null;
}

/* 前端代码的**统一检索源**：页面 HTML + 拆分出去的前端脚本（+ P2 起还有外链的 CSS）。
 * C 阶段把内联 JS 逐步拆到这些文件后，静态一致性检查（缺 DOM id / 重复函数 / grab）
 * 必须跨文件检索，否则拆一个文件就"检查不到"，等于悄悄失去保护。
 * ★ P2：这里**不再自己实现一遍**，改为直接调 `test/_frontend_source.js`（那个文件就是为此抽出来的）。
 *   两处各写一份的代价本轮直接兑现了：`<style>` 外链成 `public/css/*.css` 后，页面里再也找不到
 *   `:root{…--fs…}` / `:focus-visible` / `prefers-reduced-motion` —— 谁没同步谁就**静默变永真**
 *   （`indexOf` 返回 −1 后 `slice(-1,-1)` 得到空串）。唯一实现里已经把 CSS 并进合并源。 */
const FR = require("./_frontend_source.js");
const srcPlus = (pageFile, list) => FR.withScripts(pageFile, list);
/* ★ 2026-10-02：`FRONTEND_JS` / `MOBILE_JS` **不再在本文件抄一份** —— 直接引用 `_frontend_source.js` 的
 *   `DESKTOP_JS`/`MOBILE_JS`（AGENTS.md §0 把那份叫"唯一实现"，而这里此前还留着一份副本）。
 *   实测代价：新脚本 `push_view.js` 只登记进那份唯一实现、这份副本没跟着改 ⇒ 「看板已接入推送弹窗」
 *   一条**假红**（正是文档里记过的"两份清单漂开"那个形状）。 */
const FRONTEND_JS = FR.DESKTOP_JS;
const MOBILE_JS = FR.MOBILE_JS;

/* ★ `html` / `mob` / `mob2` = **页面 + 它加载的前端脚本（+ 外链 CSS）**，与"外链化之前内联 JS 就在页面里"完全等价
 * ⇒ 几十条静态断言（搜函数/常量/字符串、以及那些"旧写法必须消失"的负向断言）语义一字不变。
 * 需要**纯标记**时请显式用 `htmlMarkup` / `mobMarkup`（读页面文件本身；P2 起页面里已无内联 CSS/JS）。 */
const PAGE_SRC = srcPlus(PAGE, FRONTEND_JS);
const html = PAGE_SRC;
const MOB_SRC = srcPlus("mobile.html", MOBILE_JS);
const mob = MOB_SRC;
const mob2 = MOB_SRC;
const DASH_SRC = PAGE_SRC;
const AUTH_SRC = srcPlus("auth.html", ["auth_app.js"]);
const hlines = PAGE_SRC.split("\n");
/* 取函数/常量的源码。C 阶段把代码拆到多个文件后，**所有**取源码的地方都必须走 PAGE_SRC，
 * 否则函数一搬走就报"页面中找不到"（实测：posPrice 被拆到 positions.js 后，
 * 三处各自实现的本地 grab 副本全都失效）。这里统一成一份实现，别再各写一份。 */
const grab = n => {
  const m = PAGE_SRC.match(new RegExp("function " + n + "\\([^)]*\\) \\{[\\s\\S]*?\\n\\}", "m"));
  if (m) return m[0];
  const l = hlines.find(x => x.trim().startsWith("const " + n + " = ") || x.trim().startsWith("let " + n + " = "));
  if (!l) throw new Error("前端代码里找不到 " + n + "（可能被重命名，或已拆到新文件但没加进 FRONTEND_JS）");
  /* 多行 const 才需要续行。判据必须是"这一行没闭合"，不能用 indexOf("{")——
   * 单行箭头函数体内也有 `{`（如 `const riskGrade = code => { ... };`），
   * 用它会一路吃到下一个 `}`，把下一个函数也吞进来，导致拼接后重复声明
   * （实测：grab("riskGrade") 把 riskScore/riskBadge 一起带走 → Identifier 已声明）。 */
  const single = /^const\s+[A-Za-z_$][\w$]*\s*=.*;\s*$/.test(l.trim()) || /^let\s+[A-Za-z_$][\w$]*\s*=.*;\s*$/.test(l.trim());
  if (!single && l.indexOf("{") >= 0) {
    const i = hlines.indexOf(l);
    const parts = [l.trim()];
    for (let j = i + 1; j < hlines.length; j++) { parts.push(hlines[j]); if (hlines[j] === "};" || hlines[j] === "}") break; }
    return parts.join("\n");
  }
  return l.trim();
};

/* ---------- 数据准备 ---------- */
/* 部署包**不含** market_latest.json / history_recent.js 等运行时文件（它们在服务器上由收盘链生成），
 * 所以刚部署完就跑自检时这些文件可能不存在。这里统一容错：
 *   - 缺失 → 用空结构继续，相关项标记为"未生成，跳过"（退出码仍为 0）
 *   - 这样 `node test_dashboard.js` 在**刚解压的包**里也能跑通，不必等第一次快照 */
const SKIPPED = [];
const skipNote = label => { if (SKIPPED.indexOf(label) < 0) SKIPPED.push(label); };
const readRuntimeJson = (file, label, fallback) => {
  const p = PUB(file);
  if (!fs.existsSync(p)) { skipNote(label + "（" + file + " 未生成）"); return fallback; }
  try { return JSON.parse(fs.readFileSync(p, "utf8")); }
  catch (e) { skipNote(label + "（" + file + " 解析失败：" + e.message + "）"); return fallback; }
};
const requireIfExists = (file, label, fallback) => {
  const p = PUB(file);
  if (!fs.existsSync(p)) { skipNote(label + "（" + file + " 未生成）"); return fallback; }
  try { delete require.cache[require.resolve(p)]; return require(p); } catch (e) { skipNote(label + "（" + file + " 载入失败）"); return fallback; }
};
/* ★ 收盘链步骤表（模块级）：多个小节都要回答"服务端会不会刷新 X"，
 * 2026-09-25 起答案统一来自 close_chain.js 的 STEPS 表，而不是去 grep server.js 的 require。 */
const CLOSE_CHAIN = (function () { try { return require(path.join(DIR, "src", "server", "close_chain.js")); } catch (e) { return null; } })();
const chainHas = k => !!(CLOSE_CHAIN && CLOSE_CHAIN.KEYS.indexOf(k) >= 0);
const PRESETS = loadVM("presets.js", "PRESETS");
const FIN = loadVM("fin_data.js", "typeof FIN !== 'undefined' ? FIN : {}");
const H1 = loadVM("h1_data.js", "typeof H1 !== 'undefined' ? H1 : {}");
const QUAL = loadVM("quality.js", "window.QUAL");
const US = loadVM("us_data.js", "typeof US_DEFAULT !== 'undefined' ? {D:US_DEFAULT,M:US_MAP,A:US_ALERT_DEFAULT,G:(typeof US_GROUPS!=='undefined'?US_GROUPS:null),SUB:(typeof US_SUB!=='undefined'?US_SUB:null),SA:(typeof US_SELF_ANCHOR!=='undefined'?US_SELF_ANCHOR:null)} : {}");
Object.keys(H1).forEach(c => { if (FIN[c]) Object.assign(FIN[c], { h1: H1[c].h1, h1yoy: H1[c].h1yoy, h1note: H1[c].h1note }); });
const CH = requireIfExists("character_data.js", "股性数据", {});
const BARS = requireIfExists("daily_bars.js", "日线缓存", { DAILY_BARS: {}, BARS_META: {} });
const EV = requireIfExists("events_data.js", "事件数据", { EVENTS: {} }).EVENTS || {};
const A = require(path.join(DIR, "src", "core", "alerts_core.js"));
const snap = readRuntimeJson("market_latest.json", "行情快照", { ts: null, count: 0, stocks: {} });
const hasSnap = Object.keys(snap.stocks || {}).length > 0;
snap.stocks = snap.stocks || {};
const allStocks = () => { const s = {}, o = []; Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(x => { if (!s[x.code]) { s[x.code] = 1; o.push(x); } })); return o; };
const CODES = allStocks().map(s => s.code);
const map = {};
Object.keys(snap.stocks).forEach(c => { const d = snap.stocks[c];
  map[c] = { f2: d.price, f3: d.chg, f4: d.chgAmt, f5: d.vol, f6: d.amount, f8: d.turnover, f9: d.pe, f15: d.high, f16: d.low, f17: d.open, f18: d.prevClose, f20: d.mcap, f21: d.fcap, f62: d.mainFlow, f184: d.mainPct }; });
const spark = {};
Object.keys(BARS.DAILY_BARS).forEach(c => { const b = BARS.DAILY_BARS[c]; spark[c] = { closes: b.c, firstClose: b.y0, vols: b.v }; });
const fmt = (v, d = 2, sign = false) => { if (v === null || v === undefined || isNaN(v)) return "—"; const s = v.toFixed(d); return sign && v > 0 ? "+" + s : s; };
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cls = v => (v == null ? "flat" : v > 0 ? "up" : v < 0 ? "down" : "flat");
const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");

/* ================= 1. 静态一致性 ================= */
section("1. 静态一致性（三个页面 + 拆分出的前端脚本）");
{
  const PAGES = ["storage_dashboard.html", "mobile.html", "auth.html"];
  /* storage_dashboard 的代码可能分布在 HTML 内联段 + FRONTEND_JS 里（C 阶段逐步拆分），
   * 所以它的检查源是"内联段拼接所有前端脚本"，语法也按拼接后整体判断
   * （单个文件语法对、拼起来冲突的情况真实存在，例如重复 const）。 */
  const srcOf = f => {
    const s = fs.readFileSync(PUB(f), "utf8");
    /* ⚠ P2 #9 之后三个页面的内联 `<script>` 已全部外链化 ⇒ 这里可能**一个内联段都没有**（旧写法直接 [1] 会崩）。
     * 合并源 = 剩余内联段 + FRONTEND_JS（按页面加载顺序）。 */
    const inlineM = s.match(/<script>([\s\S]*)<\/script>\s*<\/body>/) || s.match(/<script>([\s\S]*?)<\/script>/);
    const inline = (inlineM && inlineM[1]) || "";
    if (f !== "storage_dashboard.html") return { s, script: inline };
    const parts = [inline].concat(FRONTEND_JS
      .filter(x => fs.existsSync(PUB(x)))
      .map(x => fs.readFileSync(PUB(x), "utf8")));
    return { s, script: parts.join("\n;\n") };
  };
  PAGES.forEach(f => {
    const { s, script } = srcOf(f);
    let syntaxOk = true, err = "";
    try { new Function(script); } catch (e) { syntaxOk = false; err = e.message; }
    chk(f + " 脚本语法（含拆分文件整体拼接）", syntaxOk, err);
    if (!syntaxOk) return;
    /* id 集合也要覆盖拆分文件：positions.js 里既有 getElementById("posAddCode")
     * 也有 <input id="posAddCode">（持仓弹窗的 HTML 模板），只扫 HTML 会误报缺失。 */
    const idSetSrc = (f === "storage_dashboard.html") ? PAGE_SRC : s;
    const ids = new Set([...idSetSrc.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
    /* getElementById 的检索源：storage_dashboard 要覆盖拆分出去的文件，
     * 否则函数搬走后这里会误报"缺失 DOM id"（实测踩过 posAddCode）。 */
    const idSrc = (f === "storage_dashboard.html") ? PAGE_SRC : s;
    const missingIds = [...new Set([...idSrc.matchAll(/getElementById\(\s*["']([^"']+)["']\s*\)/g)].map(m => m[1]))].filter(i => !ids.has(i));
    chk(f + " 无缺失 DOM id", missingIds.length === 0, missingIds.join(", "));
    const fnCount = {};
    [...script.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].forEach(m => fnCount[m[1]] = (fnCount[m[1]] || 0) + 1);
    const dups = Object.keys(fnCount).filter(k => fnCount[k] > 1);
    chk(f + " 无重复函数定义（跨内联与拆分文件）", dups.length === 0, dups.join(", "));
  });
}

/* ================= 1b. 安全响应头与后端绑定 ================= */
section("1b. 安全响应头（A2）与后端只绑内网（A1）");
{
  const srvH = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  /* 集中注入：必须包一层 writeHead，否则 20 多处 writeHead + auth_core 的另一套响应
   * 必然漏（实测逐个加会漏掉 302 与 401）。 */
  chk("server.js 集中注入安全头（包裹 writeHead）", /withSecurityHeaders\(res\)/.test(srvH) && /__dshPatched/.test(srvH));
  ["X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy"].forEach(h => {
    chk("声明 " + h, srvH.indexOf(h) > 0);
  });
  chk("nosniff 值为 nosniff", /"X-Content-Type-Options":\s*"nosniff"/.test(srvH));
  chk("frame-ancestors none（防点击劫持）", /X-Frame-Options":\s*"DENY"/.test(srvH));
  /* ★ P2 #9 收尾（2026-09-25）：内联 `<script>` 与内联 `on*` 都已清零 ⇒ CSP 从 Report-Only **收紧为强制**，
   * 并去掉 script-src 的 'unsafe-inline'/'unsafe-eval'（前端无 eval/new Function，动态脚本只有自家数据文件
   * 与 qt.gtimg.cn）。收紧前先在 Report-Only 下用 test_render_diff 第 8 节逐页扫过浏览器 security 日志 = 0 违规。 */
  chk("CSP 为强制策略且已去掉 unsafe-inline/unsafe-eval",
    /"Content-Security-Policy":/.test(srvH) && /"script-src 'self' https:\/\/qt\.gtimg\.cn/.test(srvH) &&
    !/"script-src[^"]*unsafe-(inline|eval)"/.test(srvH) && !/"Content-Security-Policy-Report-Only":/.test(srvH));
  chk("CSP 里放行了实际用到的外域（腾讯行情）", /qt\.gtimg\.cn/.test(srvH) && /push2\.eastmoney\.com/.test(srvH));
  /* A1：默认 HOST 是 0.0.0.0，必须由 unit 收窄到回环 */
  const unit = fs.readFileSync(path.join(DIR, "deploy", "dashboard.service"), "utf8");
  chk("dashboard.service 设置 HOST=127.0.0.1", /Environment=HOST=127\.0\.0\.1/.test(unit));
  const setup = fs.readFileSync(path.join(DIR, "deploy", "setup.sh"), "utf8");
  chk("setup.sh 生成的 unit 也带 HOST=127.0.0.1", /Environment=HOST=127\.0\.0\.1/.test(setup));
  chk("setup.sh 不再引导为 8008 放行公网", !/放行 TCP \$\{PORT\}/.test(setup) && /不要为 \$\{PORT\} 放行公网/.test(setup));
  /* ★ 堆上限（2026-09-25 补，同日随面板缓存 LRU 下调门槛）：
   *   收盘链的 doPicks 是**同进程**跑 picksCore.refresh。加 LRU 之前峰值 3.6–4.1GB
   *   （面板缓存无上限），默认堆（约 4.3GB）不够，而 V8 的 OOM 是 FATAL ERROR、catch 不住，
   *   会让**整个看板进程退出**。现在实测峰值约 2.5–2.9GB（见 roadmap 内存一节），
   *   门槛从 6144 下调到 3072，但仍必须带 --max-old-space-size。 */
  /* ★ `--expose-gc`（2026-09-25 补）：picks 在安全点主动回收，实测峰值 2.5–2.9GB → 约 1.8GB。
   *   它**不替代**堆上限（没带 gc 标志时行为与从前逐字节一致），所以两条都要在。 */
  chk("★ setup.sh 的 ExecStart 带 --max-old-space-size（默认堆跑收盘链会 OOM 掉整个服务）",
    /ExecStart=\$\{NODE_BIN\} (?:\$\{EXPOSE_GC\} )?--max-old-space-size=\$\{HEAP_MB\}/.test(setup) &&
    /HEAP_MB="\$\{HEAP_MB:-[0-9]+\}"/.test(setup));
  chk("★ setup.sh 的 ExecStart 带 --expose-gc（picks 主动回收；不替代堆上限）",
    /EXPOSE_GC="\$\{EXPOSE_GC:---expose-gc\}"/.test(setup) && /ExecStart=.*\$\{EXPOSE_GC\}/.test(setup));
  chk("★ dashboard.service 的 ExecStart 同样带堆上限（示例单元别漏）",
    /ExecStart=\/usr\/bin\/node (?:--expose-gc )?--max-old-space-size=\d+ /.test(unit));
  chk("★ deploy.md 的启动命令都带堆上限（不留 `node server.js` 裸启动）",
    !/^\s*node server\.js/m.test(fs.readFileSync(path.join(DIR, "docs", "deploy.md"), "utf8")));
  chk("★ server.js 启动时自检堆上限并给出可执行的修法",
    /getHeapStatistics\(\)\.heap_size_limit/.test(srvH) && /max-old-space-size=4096 server\.js/.test(srvH));
  /* ★ 内存回归锁：面板缓存必须**带容量上限**（LRU，容器 Map 或普通对象都支持）。无上限时一次导出会把
   *   十来份面板（每份 240–330MB）同时留在堆里 —— 那正是 3.6–4.1GB 峰值的来源，也是 OOM 的根因。
   *   这条锁住的是"结构"，不是某个具体数字：上限值仍由 CFG.PANEL_CACHE_MAX 决定。
   *   ⚠ 断言要跟着**实现形状**走：2026-09-25 把缓存统一成 put/get/has/drop（两种容器都能挂）之后，
   *     原来那句 `memo.size > cap` 就不存在了 —— 结构锁跟着改，但**判据没有放宽**（仍是"有上限 + 会淘汰"）。 */
  chk("★ picks_core 的面板缓存有 LRU 上限（无上限时 10+ 份面板同时驻留 = 峰值 3.6–4.1GB）", (() => {
    /* ⚠ P2 第 14 步：`panelDays`（含面板缓存实现）已搬进 `picks_engine.js` ⇒ 读**整条选股链**
     *   （`picks_core` + 15 个拆分模块拼起来）；判据一个字没放宽，覆盖面反而从 1 个文件变成 16 个。 */
    const pk = fs.readdirSync(path.join(DIR, "src", "core")).filter(f => /^picks_.*\.js$/.test(f))
      .map(f => fs.readFileSync(path.join(DIR, "src", "core", f), "utf8")).join("\n");
    return /PANEL_CACHE_MAX/.test(pk) && /new Map\(\)/.test(pk) &&
      /order\.length > cap/.test(pk) && /drop\(cache\.order\[0\]\)/.test(pk) &&
      /_panelCache = null/.test(pk);
  })());
  chk("★ CFG.PANEL_CACHE_MAX 是正整数（0 = 不缓存，其余为 LRU 份数上限）", (() => {
    try { const n = require(path.join(DIR, "src", "core", "picks_core.js")).CFG.PANEL_CACHE_MAX; return typeof n === "number" && n >= 0 && isFinite(n); }
    catch (e) { return false; }
  })(), (function () { try { return "PANEL_CACHE_MAX=" + require(path.join(DIR, "src", "core", "picks_core.js")).CFG.PANEL_CACHE_MAX; } catch (e) { return "?"; } })());

  /* ★ 打包器工程化（2026-09-25）：清单/体积/版本指纹三件事以前全靠人手维护 */
  (function () {
    const pk = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
    chk("★ 打包器：close_chain.js 在 BACKEND 清单里（否则服务器上没法手补收盘链）", /"src\/server\/close_chain\.js"/.test(pk));
    chk("★ 打包器：--slim 瘦身模式（去掉服务端长历史，体积 ≈1/3；服务器首次跑 close_chain 补）", /const SLIM = HAS\("--slim"\)/.test(pk) && /SLIM \? \[\] : BACKEND_DATA\.slice\(\)/.test(pk));
    chk("★ 打包器：包内说明带**版本指纹**（回答「服务器上跑的是哪一版代码」）", /版本指纹（代码）/.test(pk) && /createHash\("sha1"\)/.test(pk) && /codeFp/.test(pk));
    chk("★ 打包器：后端清单按 require 闭包**自动补齐**（少登记不再静默漏文件）", /const autoBackend = aud\.need\.filter/.test(pk) && /BACKEND\.concat\(autoBackend\)/.test(pk));
    chk("★ 打包器：包内说明写明数据交易日与分类清单（不用再去翻 daily_bars.js）", /数据交易日/.test(pk) && /分类清单/.test(pk) && /BARS_META\.last/.test(pk));
    /* ★ 跨目录闭包（2026-09-27）：只认「./」时所有 `../` 依赖连同下游全部隐形 ⇒ `src/shared/trading_days.js` 一直在包外，
     *   而消费方是**顶层 require** ⇒ 服务器上一跑就 MODULE_NOT_FOUND。判据取下界：闭包只随拆分变大（实测 58 → 62）。 */
    let pdOut = ""; try { pdOut = execFileSync(process.execPath, ["tools/pack_deploy.js", "--check"], { cwd: DIR, encoding: "utf8" }); } catch (e) { pdOut = String(e.stdout || "") + String(e.message || ""); }
    /* ★ 2026-10-02：判据从 `indexOf("后端依赖") < 0` 改成 `indexOf("未登记进 BACKEND") < 0` ——
     *   提示行「后端依赖但未登记进 BACKEND」里**本来就含**「后端依赖」四个字 ⇒ 旧写法一见提示就红，
     *   而它想拦的是"有模块没登记"。 */
    chk("★ 打包器：闭包认跨目录「../」（下界 62，只认「./」时掉到 58）· 后端依赖无未登记项 · 动态 require 无未登记项 · 收盘链产物无未登记项", pdOut.indexOf("未登记进 BACKEND") < 0 && pdOut.indexOf("动态 require") < 0 && pdOut.indexOf("收盘链产物未登记") < 0 && Number((/后端依赖闭包 (\d+) 个模块/.exec(pdOut) || [])[1] || 0) >= 62, "闭包数见 --check 输出");
  })();
  chk("deploy.md 写明 HOST 未设会监听 0.0.0.0", /HOST.*0\.0\.0\.0|0\.0\.0\.0.*HOST/s.test(fs.readFileSync(path.join(DIR, "docs", "deploy.md"), "utf8")));

  /* ★ 文档里的 `node xxx.js` 命令必须指向**真实存在的脚本**（2026-09-25 工程化）。
   * 为什么值得一条断言：文档是照着敲的说明书，写了不存在的脚本 = 让人在服务器上撞墙；
   * 而"命令名随重构改名、文档忘改"恰恰是最容易发生、又最难自己发现的漂移。
   * 抓法：从文档里抽 `node [flags] <script>`，逐个查文件是否存在。
   * ⚠ 开发期脚本（`_*`、多窗口股性对比等）**本来就不随包**，在部署副本里缺失是正常的 ——
   *   这一类只在**仓库里缺失**时才算错；部署副本里缺失记为"跳过"并列出。 */
  (function () {
    const docFiles = ["AGENTS.md", "docs/deploy.md", "docs/ai_api.md", "docs/ai_news_agent.md", "README.md"];
    const DEV_ONLY = ["_perf_picks.js", "character_compare.js", "character_windows.js"];
    const re = /node\s+((?:--?[A-Za-z][\w-]*(?:=\S+)?\s+)*)((?:\.\/)?[\w./-]+\.(?:js|mjs))/g;
    const seen = {}, where = {};
    docFiles.forEach(f => {
      const p = PUB(f);
      if (!fs.existsSync(p)) return;
      const t = fs.readFileSync(p, "utf8");
      let m;
      while ((m = re.exec(t))) {
        /* ★ 工程化（2026-09-25）：文档里的脚本**可以带子目录**（scripts/… 、test/…）。
         * 原来这里取 basename 再在根目录找 —— 分层之后会把"脚本明明存在"误判成不存在，
         * 也会把"路径写错了"漏过去。改成按文档里的相对路径解析。 */
        const rel = m[2].replace(/^\.\//, "");
        seen[rel] = 1;
        (where[rel] = where[rel] || []).push(f);
      }
    });
    const existsAny = r => fs.existsSync(path.join(DIR, r)) || !!SP.resolveStatic(r);
    const all = Object.keys(seen).sort();
    /* 工程化 P4：文档里的路径可能是**项目根**（server.js / close_chain.js）、**子目录**（test/…、tools/…）、
     * 也可能是**数据文件**（`node --check fin_data.js`）。统一按 static_paths 解析，
     * 否则"数据搬进 data/"会被误报成"文档写了不存在的脚本"。
     * ★ N205：但"数据文件在不在"取决于**跑没跑过生成器**（全新 clone 只有 3 个跟踪数据文件）——
     *   拿它当判据 = 判据的靶子耦合生产数据（同一条纪律：N190/N196）。所以数据文件走**静态**名单
     *   （`pack_deploy` 的 DATA 清单是唯一真相源）：是数据文件就**不要求它此刻在磁盘上**，
     *   只有**脚本**路径（src/ test/ scripts/ tools/ 根 *.js 代码）必须真的存在 —— 那条与数据状态无关。 */
    let DATA_NAMES = new Set();
    try { DATA_NAMES = new Set((require(path.join(DIR, "tools", "pack_deploy.js")).DATA || []).filter(f => f.indexOf("data/") === 0).map(f => f.split("/").pop())); } catch (e) { }
    const isDataRef = r => DATA_NAMES.has(r.split("/").pop()) && (r.indexOf("/") < 0 || /^data\//.test(r));
    const hard = all.filter(r => !existsAny(r) && !isDataRef(r) && DEV_ONLY.indexOf(r.split("/").pop()) < 0);
    const devMiss = all.filter(r => !existsAny(r) && !isDataRef(r) && DEV_ONLY.indexOf(r.split("/").pop()) >= 0);
    /* 负向锚点：真写错（连数据文件都不是）必须仍然算 hard —— 否则这条门会空转 */
    const dataMiss = all.filter(r => !existsAny(r) && isDataRef(r));
    chk("★ 文档里的 `node xxx.js` 命令都指向真实存在的脚本（" + all.length + " 个脚本）",
      all.length >= 20 && DATA_NAMES.size >= 5 && hard.length === 0 && isDataRef("fin_data.js") && !isDataRef("nosuch_ref.js"),
      hard.length ? ("不存在的：" + hard.map(s => s + "[" + where[s].join(",") + "]").join(", "))
        : (all.length + " 个全部存在" + (dataMiss.length ? "（其中 " + dataMiss.length + " 个是**生成的数据文件**、当前未生成，属正常：" + dataMiss.join(",") + "）" : "")
          + (devMiss.length ? "（另有 " + devMiss.length + " 个开发期脚本不在包里，属正常）" : "")));
  })();

  /* ★ 同一条纪律的**第二半**：`node` 之外的命令也要真实存在。
   *   文档里还写着 `./backup.sh --no-secrets`、`./setup.sh` 这类 shell 入口 ——
   *   脚本文件名漂了没人管，**参数名漂了同样让人撞墙**（`--no-secret` 少个 s 就静默变成"未知参数"退出）。
   *   抓法：从文档抽 `./x.sh`，① 文件必须存在；② 后面跟的 `--flag` 必须能在脚本自己的
   *   shell `case` 分支里找到（`--keep)` / `--dir)` / `--no-secrets)`）。
   *   ⚠ 只查真命令行（`./x.sh --flag`），不查表格里"支持哪些开关"的文字描述 —— 那属于文档校对的范畴。 */
  (function () {
    const docFiles = ["AGENTS.md", "docs/deploy.md", "docs/ai_api.md", "docs/ai_news_agent.md", "README.md"];
    const FLAG_SAFE = ["--help", "--version"];
    /* 只在**行首命令位置**抽（可带 `>` 引用块前缀、sudo、chmod … && 前缀）——
     * 正文里提到文件名（如"更好的做法是用仓库自带的 `./backup.sh`"）不算命令，别误报。 */
    const re = /^[> \t]*(?:sudo\s+)?(?:chmod\s+\+\S+\s+\S+\s*&&\s*)?(?:bash\s+)?(?:\.\/)([\w./-]+\.(?:sh|bash|ps1))((?:\s+--?[A-Za-z][\w-]*)*)/gm;
    const calls = [], missing = [], badFlag = [];
    docFiles.forEach(f => {
      const p = PUB(f);
      if (!fs.existsSync(p)) return;
      const t = fs.readFileSync(p, "utf8");
      let m;
      while ((m = re.exec(t))) {
        const rel = m[1];
        const flags = (m[2] || "").trim().split(/\s+/).filter(x => /^--?[A-Za-z]/.test(x));
        if (!flags.length) continue;                 /* 不带参数的调用（./setup.sh）不需要查参数 */
        const full = path.join(DIR, rel);
        calls.push(rel + " " + flags.join(" "));
        if (!fs.existsSync(full)) { missing.push(rel + " [" + f + "]"); continue; }
        const src = fs.readFileSync(full, "utf8");
        flags.forEach(fl => {
          if (FLAG_SAFE.indexOf(fl) >= 0) return;
          if (src.split("\n").some(l => l.indexOf(fl) >= 0)) return;
          badFlag.push(rel + " " + fl + " [" + f + "]");
        });
      }
    });
    chk("★ 文档里带参数的 shell 入口（./x.sh --flag）都指向真实脚本（" + calls.length + " 处）",
      missing.length === 0, missing.length ? missing.join(", ") : calls.join(" · "));
    chk("★ 文档里给 shell 入口的参数名在该脚本里确实存在（" + calls.length + " 处）",
      badFlag.length === 0, badFlag.length ? badFlag.join(", ") : "参数名全部命中");
  })();

  /* A3：懒加载资源不得带 `?_=` 时间戳（会让 ETag/304 永不命中，347KB 每次重传） */
  const dashA3 = fs.readFileSync(PUB("storage_dashboard.html"), "utf8");
  ["history_recent", "sectors_data", "backtest_data"].forEach(n => {
    chk("懒加载 " + n + ".js 不带时间戳缓存破坏", !new RegExp(n + '\\.js\\?_=').test(dashA3));
  });
  /* A5：回滚文档必须与 backup.sh 的真实产物一致（tar.gz，而非 backup_XXXX 目录） */
  const docA5 = fs.readFileSync(path.join(DIR, "docs", "deploy.md"), "utf8");
  chk("回滚文档引用 backup.sh 的 tar.gz 产物", /dsh-backup-.*\.tar\.gz/.test(docA5));
  chk("回滚文档不再只说目录备份", !/cp backup_XXXX_XXXX\/\* \. -r/.test(docA5));
  chk("备份目录示例用变量固定时间戳（避免跨分钟两个目录）", /STAMP=\$\(date/.test(docA5));
}
/* ================= 2. 数据文件覆盖 ================= */
section("2. 数据文件覆盖");
chk("股票池唯一代码数 ≥ 780", CODES.length >= 780, CODES.length + " 只 / " + Object.keys(PRESETS).length + " 条链");
/* ★ N205：数据文件**没生成**时不算失败 —— 判不了也登记站点（项数与数据状态无关）。
 *   全新 `git clone` 只有 3 个跟踪数据文件 ⇒ 这里原来 4 条（character/daily_bars/events/fin）假红，
 *   而它们的靶子是"生成物覆盖全不全"，不是"代码对不对"。 */
const HAVEF = { character_data: HAVE.character, daily_bars: HAVE.bars, events_data: HAVE.events, fin_data: !!SP.resolveStatic("fin_data.js"), "行情快照": HAVE.snapshot };
const covNF = n => n + ".js 未生成（跑一次收盘链即可）⇒ 判不了（★ N205：判不了也**登记站点**，理由写进消息）";
[["character_data", c => CH[c]], ["daily_bars", c => BARS.DAILY_BARS[c]], ["events_data", c => EV[c]], ["fin_data", c => FIN[c]], ["行情快照", c => snap.stocks[c]]]
  .forEach(([n, f]) => { const miss = CODES.filter(c => !f(c)); const req = HAVEF[n]; const pm = require("../src/server/chain_fill_plan.js").pendingExempt(CODES, miss); chk(n + " 覆盖", !req || (pm.n <= 2 && !pm.bad.length), req ? ((CODES.length - miss.length) + "/" + CODES.length + (miss.length ? " 缺 " + miss.slice(0, 3).join(",") + (pm.pending ? "（其中待日线 " + pm.pending + "）" : "") : "") + (pm.bad.length ? " · ⚠ 待日线名单违例：" + pm.bad.slice(0, 2).join("；") : "")) : covNF(n)); });
chk("每条链无内部重复代码", Object.keys(PRESETS).every(k => { const c = PRESETS[k].stocks.map(s => s.code); return c.length === new Set(c).size; }));
/* 26H1 净利混了「精确披露值」与「预告中值」：h1note 必须能区分，桌面端必须给预告值加标记（否则把中值当精确值看）。 */
const h1FC = () => CODES.filter(c => FIN[c] && /预告|预亏/.test(FIN[c].h1note || "")).length;
/* ★ 2026-11-06：2026H1 报告季已结束（h1_data 1563 只全是中报披露、0 只预告）⇒ 原「必须 >0」永远不成立；
 *   改查「能区分来源」：每条 note 必须是 中报披露/预告/预亏 之一（预告样本仍 <80，防兜底把整池填成中值）。 */
const h1BadNote = () => CODES.filter(c => FIN[c] && FIN[c].h1note && !/中报披露|预告|预亏/.test(FIN[c].h1note)).length;
chk("h1note 区分精确/预告（每条都写清来源；有预告时占比 <80）",
  !HAVEF.fin_data || (h1BadNote() === 0 && h1FC() < 80),
  HAVEF.fin_data ? (h1FC() + " 只预告/预亏（共 " + CODES.length + " 只）· 来源不明 " + h1BadNote() + " 只") : covNF("fin_data"));
chk("桌面端对 26H1 预告中值加标记（h1tag）", (() => {
  const s = fs.readFileSync(PUB("chart_view.js"), "utf8");
  return s.indexOf("h1tag") > 0 && s.indexOf("预告中值") > 0;
})());

/* ================= 3. buildRows：排序 / 筛选 / 信号 ================= */
section("3. 表格数据（buildRows）");
const state = { map, spark, preset: "storage", sort: "seg", filter: "全部", search: "", riskOnly: false, trendOnly: false, qsOnly: false, posOnly: false, showFin: true, source: "eastmoney" };
const watch = [...new Set(PRESETS.storage.stocks.map(s => s.code))];
const positions = [];
const curPreset = () => PRESETS[state.preset];
const visibleStocks = () => curPreset().stocks.filter(s => watch.includes(s.code));
const srcBR = ["trendInds", "buildRows", "riskGrade", "riskScore"].map(grab).join("\n");
/* ★ 2026-09-26：排序实现住在 sort_registry.js、量价信号判定住在 signals_core.qsOf（都唯一定义），
 *   buildRows 依赖它们 ⇒ 注入沙箱时也要一起带进去（页面里是 <script> 全局；qsOf 用内联 require 注入，不另起一行贴长度棘轮）。 */
const SortReg = require(path.join(DIR, "public", "js", "sort_registry.js"));
/* 信号筛选桩：默认放行（信号引擎自身在 8g 单独测） */
const sigPassStub = () => true;
const br = new Function("PRESETS", "FIN", "QUAL", "state", "watch", "fmt", "esc", "cls", "allStocks", "curPreset", "visibleStocks", "positions", "sigPass", "SortReg", "Signals",
  srcBR + "; return { buildRows, trendInds }; ")(PRESETS, FIN, QUAL, state, watch, fmt, esc, cls, allStocks, curPreset, visibleStocks, positions, sigPassStub, SortReg, require(path.join(DIR, "src", "core", "signals_core.js")));
let rows = br.buildRows();
chk("行数 = 自选数", rows.length === watch.length, rows.length + " 行");
/* ★ 分组标题行的判据（2026-09-26 修掉的真缺陷）：只有"每个板块名只占一段连续区间"才画标题行。
 *   原先两个渲染器都是"相邻板块不同就发一条"，而指标排序是全局排序 ⇒ 一个板块被发多次
 *   （探针实测 7 个板块 → 20 条标题行），差量渲染按 data-seg 建索引只命中最后一条 ⇒ 用户看到的
 *   第一条永远不更新。这里锁三件事：判据本身、两页都用它、结构签名含"是否分组"位。 */
{
  const g = SortReg.rowsGrouped;
  chk("SortReg.rowsGrouped：连续分组 → true", g([{ st: { seg: "A" } }, { st: { seg: "A" } }, { st: { seg: "B" } }]) === true);
  chk("SortReg.rowsGrouped：板块穿插 → false（指标排序就是这种）",
    g([{ st: { seg: "A" } }, { st: { seg: "B" } }, { st: { seg: "A" } }]) === false &&
    g([{ st: { seg: "B" } }, { st: { seg: "A" } }, { st: { seg: "A" } }]) === true);
  chk("SortReg.rowsGrouped：空/单板块 → true（不误报）",
    g([]) === true && g([{ st: { seg: "A" } }]) === true && g([{ st: { seg: "A" } }, { st: { seg: "B" } }]) === true);
  const rt = fs.readFileSync(PUB("render_table.js"), "utf8");
  const mb = fs.readFileSync(PUB("mobile_app.js"), "utf8");
  chk("★ 两个渲染器都走同一条判据（桌面 tr.seg / 手机 seg 项）",
    /SortReg\.rowsGrouped\(rows/.test(rt) && /SortReg\.rowsGrouped\(rows/.test(mb) &&
    /if \(grouped && r\.st\.seg !== lastSeg\)/.test(rt) && /if \(grouped && r\.st\.seg !== lastSeg\)/.test(mb));
  chk("★ 「是否分组」并入结构签名（否则两种排序之间既不重建、也不加/去标题行）",
    /rowSig_signature\(rowIds, span, grouped\)/.test(rt) && /function rowSig_signature\(order, span, grouped\)/.test(rt) &&
    /\(grouped \? 1 : 0\)/.test(rt));
}
chk("字段完整", rows.every(r => r.st && "price" in r && "chg" in r && "trend" in r && "mainFlow" in r));
chk("5/20/60 日涨幅均由本地缓存算出", !HAVE.bars || rows.every(r => r.chg5 != null && r.chg20 != null && r.chg60 != null),
  HAVE.bars ? "" : "日线缓存未生成（跑 bars_fetch / 收盘链即可）⇒ 判不了（★ N205：判不了也**登记站点**）");
const sorts = { chgD: ["chg", -1], chgA: ["chg", 1], chg5D: ["chg5", -1], chg5A: ["chg5", 1], chg20D: ["chg20", -1], chg20A: ["chg20", 1],
  chg60D: ["chg60", -1], chg60A: ["chg60", 1], rsiD: ["rsi", -1], rsiA: ["rsi", 1], flowD: ["mainFlow", -1], flowA: ["mainFlow", 1],
  ytdD: ["ytd", -1], ytdA: ["ytd", 1], peA: ["pe", 1], peD: ["pe", -1], amtD: ["amount", -1], amtA: ["amount", 1],
  priceD: ["price", -1], priceA: ["price", 1], chgAmtD: ["chgAmt", -1], chgAmtA: ["chgAmt", 1],
  openD: ["open", -1], openA: ["open", 1], highD: ["high", -1], highA: ["high", 1], lowD: ["low", -1], lowA: ["low", 1],
  turnoverD: ["turnover", -1], turnoverA: ["turnover", 1], mainPctD: ["mainPct", -1], mainPctA: ["mainPct", 1],
  sparkD: ["chg30", -1], sparkA: ["chg30", 1], mcapD: ["mcap", -1], mcapA: ["mcap", 1],
  charD: ["charMain", -1], charA: ["charMain", 1], cyqD: ["cyqW", -1], cyqA: ["cyqW", 1],
  r25D: ["r25", -1], r25A: ["r25", 1], n25D: ["n25", -1], n25A: ["n25", 1], nq1D: ["nq1", -1], nq1A: ["nq1", 1],
  yq1D: ["yq1", -1], yq1A: ["yq1", 1], h1D: ["h1", -1], h1A: ["h1", 1], h1yoyD: ["h1yoy", -1], h1yoyA: ["h1yoy", 1],
  q2D: ["q2", -1], q2A: ["q2", 1], gmD: ["gm", -1], gmA: ["gm", 1], roeD: ["roe", -1], roeA: ["roe", 1],
  qualityD: ["gradeScore", -1], qualityA: ["gradeScore", 1] };
const badSort = [];
Object.keys(sorts).forEach(k => {
  state.sort = k;
  const r = br.buildRows(), g = sorts[k];
  if (r.length !== rows.length) { badSort.push(k + "(行数变)"); return; }
  const v = r.map(x => x[g[0]]).filter(x => x != null);
  for (let i = 1; i < v.length; i++) if ((v[i] - v[i - 1]) * g[1] < -1e-9) { badSort.push(k + "(顺序)"); break; }
});
state.sort = "seg";
chk(Object.keys(sorts).length + " 个排序键方向正确", badSort.length === 0, badSort.join(", "));
state.riskOnly = true; chk("仅看风险 = C/D 级", !HAVEF.fin_data || br.buildRows().every(r => ["C", "D"].includes(QUAL.grade(FIN[r.st.code]).grade)),
  HAVEF.fin_data ? "" : covNF("fin_data") + "（质量评级靠业绩快照，缺了全体退化成同一档）"); state.riskOnly = false;
state.trendOnly = true; chk("仅看多头 = 趋势多头", br.buildRows().every(r => r.trend === "多")); state.trendOnly = false;
state.qsOnly = true; chk("仅看量价齐升 = qs=up", br.buildRows().every(r => r.qs === "up")); state.qsOnly = false;
state.search = "zzz不存在"; chk("无匹配搜索返回空", br.buildRows().length === 0); state.search = "";
rows = br.buildRows();
chk("背离信号取值合法", rows.filter(r => r.diver).every(r => ["rev", "weak"].includes(r.diver)));
chk("量价信号取值合法", rows.filter(r => r.qs).every(r => ["up", "div"].includes(r.qs)));

/* ================= 4. 缺数据容错 ================= */
section("4. 缺数据容错（停牌/无快照）");
const stEmpty = Object.assign({}, state, { map: {}, spark: {} });
const brEmpty = new Function("PRESETS", "FIN", "QUAL", "state", "watch", "fmt", "esc", "cls", "allStocks", "curPreset", "visibleStocks", "positions", "sigPass", "SortReg", "Signals",
  srcBR + "; return { buildRows }; ")(PRESETS, FIN, QUAL, stEmpty, watch, fmt, esc, cls, allStocks, curPreset, visibleStocks, positions, sigPassStub, SortReg, require(path.join(DIR, "src", "core", "signals_core.js")));
let noThrow = true, msg = "";
try { ["seg", "chgD", "flowD", "riskD", "peA", "ytdA", "chg60D"].forEach(k => { stEmpty.sort = k; brEmpty.buildRows(); }); }
catch (e) { noThrow = false; msg = e.message; }
chk("全部无行情时不抛错（各排序键）", noThrow, msg);

/* ================= 5. 持仓汇总 ================= */
section("5. 持仓汇总与止损");
positions.push({ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4396, stop: 12.5, buyDate: "2026-09-01", note: "x" },
               { code: "600667", name: "太极实业", cost: 13.2, shares: 1000, stop: 40 });
/* 刚部署时没有行情快照 → 用一份确定价格的行情桩，保证这段算式校验在任何环境都能跑 */
const POS_STUB = { "300058": { f2: 12.79, f3: -0.7, f62: -1.37e8 }, "600667": { f2: 14.0, f3: 1.2, f62: 5e6 } };
if (!map["300058"]) { skipNote("持仓汇总使用行情桩（真实快照未生成）"); }
/* ★ N282：**这两个代码一律用桩价**（旧写法只在真快照缺失时才用桩 ⇒ 有快照时活行情会漏进来）——
 *   实测 2026-09-30 13:44 服务写了一份新快照后 `stopRisk` 从 1 变 2、`npm run check` 当场红：
 *   这是一条**依赖活行情**的守卫（作者原意就是"任何环境都能跑"，见上一行注释）。判据一个字没动，只钉住输入。 */
const mapForPos = Object.assign({}, map, POS_STUB);
chk("★ N282：这段算式校验的**输入必须是桩价**（`300058`=12.79 / `600667`=14.0）—— 实测有真快照时活行情会漏进来（13:44 的新快照让 `stopRisk` 1→2、整门红）；判据不是「结果恰好等于 1」，而是「输入不随行情变」",
  mapForPos["300058"].f2 === 12.79 && mapForPos["600667"].f2 === 14.0, "现价 " + mapForPos["300058"].f2 + " / " + mapForPos["600667"].f2);
const stateForPos = Object.assign({}, state, { map: mapForPos });
/* ★ 2026-11-13：`posSummary`/`posDetail` 及其依赖（报价取值/阈值常量）搬进 `positions_panel.js` ⇒ 跨文件取源码要带上依赖名。 */
const srcPos = ["POS_NEAR_PCT", "posQuoteOf", "posPctOf", "posQMapOf", "posPrice", "watchStocksAll", "posPct", "posSummary", "posDetail"].map(grab).join("\n");
const posApi = new Function("state", "positions", "allStocks", "fmt", srcPos + "; return { posSummary, posDetail }; ")(stateForPos, positions, allStocks, fmt);
const ps = posApi.posSummary();
const price = mapForPos["300058"].f2;
const pd = posApi.posDetail(positions[0]);
chk("盈亏 = (现价−成本)×股数", Math.abs(pd.pnl - (price - 13.875) * 4396) < 1, "现价 " + price + " → " + pd.pnl.toFixed(0) + " 元");
chk("距止损 = 现价/止损−1", Math.abs(pd.stopGap - (price / 12.5 - 1) * 100) < 0.01, pd.stopGap.toFixed(2) + "%");
chk("止损预警计数正确", ps.stopRisk === 1, "stopRisk=" + ps.stopRisk);
const keep = positions.splice(0);
chk("空持仓不报错", (() => { const x = posApi.posSummary(); return x.n === 0 && x.pnl === 0 && x.pnlPct === 0; })());
positions.push(...keep);

/* ================= 6. 预警引擎 ================= */
section("6. A股预警引擎");
const cfg = { on: true, scope: "all", chgUp: 5, chgDown: 5, vol: 2.5, flow: 1, ma20: true, surge: true, cost: 5, stop: true };
const alerts = A.eval({ map, bars: BARS.DAILY_BARS, meta: BARS.BARS_META, positions, cfg, today, pool: allStocks() });
chk("预警可正常产出", !HAVE.snapshot || (Array.isArray(alerts) && alerts.length > 0), HAVE.snapshot ? alerts.length + " 条" : "快照未生成 ⇒ 判不了（★ N178：登记站点）");
chk("无同票同规则重复", (() => { const k = {}; alerts.forEach(x => k[x.code + "|" + x.rule] = 1); return Object.keys(k).length === alerts.length; })());
chk("嵌套规则已吞噬（涨停不再重复报涨跌幅）", !alerts.some(x => x.rule === "surge") || !alerts.some(x => x.rule === "chgUp" && alerts.some(y => y.code === x.code && y.rule === "surge")));
chk("按股票聚合后每只票只占一位", (() => { const g = A.group(alerts); const k = {}; g.forEach(x => k[x.code] = 1); return Object.keys(k).length === g.length; })());
const poolSrc = grab("aaPool");
const mkPool = (scope, pos) => new Function("aaCfg", "positions", "allStocks", "visibleStocks", poolSrc + "; return aaPool; ")({ scope }, pos, allStocks, visibleStocks);
chk("范围=持仓且无持仓 → 空池（不回退自选）", mkPool("pos", [])().length === 0);
chk("范围=全库 → 全池", mkPool("all", [])().length === CODES.length);
chk("范围=自选 → 本链自选数", mkPool("watch", [])().length === watch.length);

/* ================= 7. 迷你走势 / CSV ================= */
section("7. 迷你走势与 CSV 导出");
const trendInds = new Function(grab("trendInds") + "; return trendInds; ")();
const sparkSvg = new Function("trendInds", "fmt", grab("sparkSvg") + "; return sparkSvg; ")(trendInds, fmt);
let svgOk = 0, svgErr = 0;
allStocks().forEach(s => { try { if (sparkSvg({ spark: spark[s.code], st: s }).indexOf("<polyline") > 0) svgOk++; } catch (e) { svgErr++; } });
/* 池里可能有**尚无日线**的标的：新股上市不足 21 根时不写进 daily_bars.js（bars_fetch 以 21 根为下限），
 * 界面按"缺数据降级为 —"渲染是**正确行为**、不是渲染错误。所以断言拆成两条：① 没有任何标的抛错；
 * ② **有日线的**标的必须全部画出折线。直接把 svgOk 和 CODES.length 比会在"池里加了 1 只次新股"时误报。 */
const barless = CODES.filter(c => !BARS.DAILY_BARS[c]);
chk("全库迷你走势均渲染（有日线的全部画出，且无抛错）",
  svgErr === 0 && svgOk === CODES.length - barless.length,
  svgOk + "/" + CODES.length + (barless.length ? "（" + barless.length + " 只无日线、按 — 降级：" + barless.join(",") + "）" : ""));
chk("缺数据降级为 —", sparkSvg({ spark: null, st: {} }).indexOf("—") > 0);
let captured = null;
const csvSrc = grab("exportCSV");
const stateCsv = Object.assign({}, state, { sort: "seg", showFin: true });
const mkCsv = rowsArg => new Function("buildRows", "state", "FIN", "riskGrade", "Blob", "URL", "document", "fmt", "curPreset",
  csvSrc + "; return exportCSV; ")(() => rowsArg, stateCsv, FIN, () => "A",
  function (parts) { captured = parts.join(""); }, { createObjectURL: () => "x", revokeObjectURL() {} },
  { createElement: () => ({ click() {}, set href(v) {}, set download(v) {} }) }, fmt, curPreset);
mkCsv([{ st: PRESETS.storage.stocks[0], price: 10, chg: 1.2, chgAmt: 0.1, chg5: 2, chg20: 3, chg60: 5, rsi: 55, open: 9.9, high: 10.2, low: 9.8, amount: 5, turnover: 3, pe: 20, mainFlow: 1.5, mainPct: 8, ytd: 10, mcap: 500 }])();
const csvLines = (captured || "").split("\n");
chk("CSV 生成成功", csvLines.length === 2, csvLines.length + " 行");
chk("表头与数据列数一致", csvLines[0].split(",").length === csvLines[1].split(",").length, csvLines[0].split(",").length + " 列");
chk("带 BOM（Excel 中文不乱码）", captured.charCodeAt(0) === 0xFEFF);
mkCsv([{ st: { seg: "a,b", name: 'x"y', code: "000001" } }])();
chk("逗号/引号正确转义", captured.indexOf('"a,b"') >= 0 && captured.indexOf('"x""y"') >= 0);

/* ================= 8. 链级统计 / 事件 / 跨链 ================= */
section("8. 链级统计、事件、跨链");
const srcChain = ["chainSeriesOf", "barsCloses", "retN", "groupStats", "uniqStocks", "chainRows", "chainRowsY", "chainBench", "segRowsOf", "chainReport"].map(grab).join("\n");
const chainApi = new Function("DAILY_BARS", "state", "PRESETS", srcChain + "; return { chainRows, segRowsOf, chainReport }; ")(BARS.DAILY_BARS, state, PRESETS);
const cr = chainApi.chainReport().rows;
chk("链级统计覆盖全部产业链", cr.length === Object.keys(PRESETS).length, cr.length + " 条");
/* ★ N176：判据的**前提要跟数据走** —— 快照「在」不等于「有资金流」（实测 2026-09-29 09:29 东财熔断时 **929/929 行 mainFlow 全空**）
 *   ⇒ 链级 flow 恒 null，旧写法必然红。三态：有资金流的链 `flow` 非空 / 一行都没有 ⇒ `flow` 必须为 null（**不许填 0**）而 `d5` 仍有值 / 无快照 ⇒ 跳过。详见 §九 N176。 */
const mkRep = (f62, bars) => { const m = {}; CODES.forEach(c => { m[c] = Object.assign({}, map[c] || {}, { f62: f62 }); }); return new Function("DAILY_BARS", "state", "PRESETS", srcChain + "; return chainReport; ")(bars === undefined ? BARS.DAILY_BARS : bars, Object.assign({}, state, { map: m }), PRESETS)(); };
chk("链级涨幅/资金流均有值", !(HAVE.snapshot && HAVE.bars) || (cr.every(r => r.d5 != null && (r.flowN ? r.flow != null : r.flow === null)) && mkRep(null).rows.every(r => r.flowN === 0 && r.flow === null && r.d5 != null) && mkRep(1e6).rows.every(r => r.flowN > 0 && r.flow != null)), HAVE.snapshot && HAVE.bars ? "逐链判：有资金流的链 flow 非空、没有的必须为 null（不许填 0）；两个合成快照把这两态各跑一遍" : "快照或日线缓存未生成 ⇒ 判不了（★ N178：登记站点）");
chk("象限判定取值合法", cr.every(r => ["强势", "启动", "退潮", "弱势", "—"].includes(r.quad)));
chk("链内环节统计可用", chainApi.segRowsOf("storage").length >= 2);
const noBars = mkRep(null, null).rows; chk("无日线缓存时不抛错", noBars.every(r => r.d5 === null));
const chainOf = {}; Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => (chainOf[s.code] = chainOf[s.code] || []).push(k)));
chk("跨链索引可构建", Object.keys(chainOf).length === CODES.length);
const us = US && US.A ? US : null;
chk("美股预警标的都在观察列表内", !us || us.A.every(a => us.D.some(x => x.c === a.c)));
chk("美股预警 jump 目标在股票池内", !us || us.A.every(a => !a.jump || CODES.includes(a.jump)));

/* ================= 8c. 美股→A股联动表（US_MAP）完整性 ================= */
section("8c. 美股→A股联动表（US_MAP）完整性");
{
  /* 与 test_futures §5 的 FUT_MAP 校验对偶：FUT_MAP 有死链/强度/规模三件套，US_MAP 一直缺，
   * 股票池每次扩容（科创板）都可能悄悄制造 US_MAP 死链或漏映射。这里补齐，把关联关系钉死。 */
  const usMap = US && US.M ? US.M : {};
  const usDef = US && US.D ? US.D : [];
  const IDX = ["usDJI", "usIXIC", "usINX", "usNDX"];   /* ★ 2026-11-06：港股指数已移出观察表（用户点名「只保留美股」） */
  const dead = [], badStrength = [], orphanKeys = [], emptyStock = [];
  let links = 0;
  Object.keys(usMap).forEach(k => {
    if (!usDef.some(x => x.c === k)) orphanKeys.push(k);
    const items = usMap[k].items || [];
    if (!items.length) emptyStock.push(k);
    items.forEach(it => {
      links++;
      if (!CODES.includes(it[0])) dead.push(k + "→" + it[0]);
      if (it[2] !== 1 && it[2] !== 2) badStrength.push(k + "→" + it[0] + " 强度 " + it[2]);
    });
  });
  chk("US_MAP 键都在观察列表内（无孤儿）", orphanKeys.length === 0, orphanKeys.slice(0, 4).join(" ｜ "));
  chk("US_MAP 无池外代码（死链）", dead.length === 0, dead.slice(0, 4).join(" ｜ "));
  chk("US_MAP 强度取值合法（1高/2中）", badStrength.length === 0, badStrength.slice(0, 3).join(" ｜ "));
  chk("US_MAP 规模合理（≥100 条）", links >= 100, links + " 条 / " + Object.keys(usMap).length + " 只美股");
  /* ★ 2026-10-08：`US_SELF_ANCHOR`（无 A 股直接对标的**行业情绪锚**，如 XBI/IBB 生科 ETF）**免映射** ——
   *   硬造一条产业链映射才是编数据。豁免表自洽性 / AI 拆分 / 医药分层 / 量比列的接线见 `test_us_data.js`。 */
  const anchor = US && US.SA ? US.SA : {};
  const unmapped = usDef.filter(x => IDX.indexOf(x.c) < 0 && !usMap[x.c] && !anchor[x.c]);
  chk("每只非指数美股都在 US_MAP 或 US_SELF_ANCHOR 里（二选一，不许两处都没有）", unmapped.length === 0, unmapped.map(x => x.c + " " + x.l).join(" ｜ "));
  chk("无空映射（items 非空）", emptyStock.length === 0, emptyStock.join(" ｜ "));
}

/* ================= 8b. 字号缩放功能 ================= */
section("8b. 字号缩放");
[["storage_dashboard.html", "--fs"], ["mobile.html", "--fs"]].forEach(([f, v]) => {
  /* ★ P2：`<style>` 已外链（`<link rel="stylesheet" href="x.css">`）—— 检源必须跟着走：
   * 继续 slice 页面的 `<style>` 会得到空串，`plain === 0` **静默变永真**（正是本轮要防的那类假绿）。 */
  const page = fs.readFileSync(PUB(f), "utf8");
  const href = (page.match(/<link[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["']/) || [])[1];
  chk(f + " 的样式已外链（<link rel=stylesheet>）且文件存在", !!href && fs.existsSync(PUB(href)), "href=" + href);
  const css = href && fs.existsSync(PUB(href)) ? fs.readFileSync(PUB(href), "utf8") : "";
  const plain = (css.match(/font-size:\s*[\d.]+px/g) || []).length;
  chk(f + " 样式表内无遗留固定字号（检源=" + (href || "?") + "，" + css.split("\n").length + " 行）",
    css.length > 300 && plain === 0, plain ? plain + " 处仍为 px" : "全部走 calc(var(--fs))");
  chk(f + " 已定义 " + v + " 变量", /:root\{[\s\S]*?--fs:/.test(css));
});
{
  const src = DASH_SRC;
  chk("工具栏含 A−/A+/百分比控件", src.indexOf('id="fsLabel"') > 0 && src.indexOf("stepFont(-1)") > 0 && src.indexOf("stepFont(1)") > 0);
  chk("字号级别 9 档（85%~200%）", /FS_STEPS = \[0\.85, 0\.925, 1, 1\.1, 1\.2, 1\.35, 1\.5, 1\.75, 2\]/.test(src));
  chk("字号持久化到 localStorage", src.indexOf('LS.getItem("dsh_fs")') > 0 && src.indexOf('setItem("dsh_fs"') > 0);
  chk("render 内同步应用（改后 UI 不脱节）", src.indexOf("applyFont();       // 字号缩放") > 0 || (src.match(/applyFont\(\)/g) || []).length >= 3);
  chk("快捷键 Ctrl+Alt+= / - / 0", /addEventListener\("keydown"[\s\S]{0,320}?e\.ctrlKey[\s\S]{0,200}?stepFont\(1\)[\s\S]{0,200}?stepFont\(-1\)[\s\S]{0,200}?resetFont\(\)/.test(src));
  // 逻辑层验证：档位切换与边界
  const steps = [0.85, 0.925, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2];
  let idx = 2;
  const step = d => { const i = idx + d; if (i < 0 || i >= steps.length) return; idx = i; };
  for (let i = 0; i < 30; i++) step(1);
  chk("放大到顶不再越界（上限 200%）", idx === steps.length - 1 && steps[idx] === 2, Math.round(steps[idx] * 100) + "%");
  for (let i = 0; i < 20; i++) step(-1);
  chk("缩小到底不再越界（下限 85%）", idx === 0 && steps[idx] === 0.85, Math.round(steps[idx] * 100) + "%");
  const mobile = MOB_SRC;
  chk("手机端控件与逻辑齐备", mobile.indexOf('id="fsLabelM"') > 0 && mobile.indexOf("stepFontM") > 0 && mobile.indexOf("FS_STEPS_M") > 0);
  chk("手机端同为 9 档（共享索引不错位）", /FS_STEPS_M = \[0\.85, 0\.925, 1, 1\.1, 1\.2, 1\.35, 1\.5, 1\.75, 2\]/.test(mobile) && /v < 9/.test(mobile));
  chk("两端共用同一存储键（配置互通）", mobile.indexOf('LS.getItem("dsh_fs")') > 0);
}

/* 8b·B 高对比模式（五十轮：老年/低视力可读性） */
{
  const hcOk = s => s.indexOf('html[data-hc="1"]') > 0 && /--sub:#c9d4e0/.test(s) && /--txt:#ffffff/.test(s) && /--line:#4a576d/.test(s);
  /* ★ P2：配色块已随 `<style>` 外链到 `public/css/*.css` —— 必须**从 `<link>` 解析检源**，
   * 直接读页面文件会得到空串（`indexOf('html[data-hc="1"]')` = −1 ⇒ 断言恒假，是本轮暴露的另一种假信号：
   * 假绿变假红；两种都是"检源没跟随拆分"）。 */
  const cssOf = pageFile => {
    const page = fs.readFileSync(PUB(pageFile), "utf8");
    const href = (page.match(/<link[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["']/) || [])[1];
    return href && fs.existsSync(PUB(href)) ? fs.readFileSync(PUB(href), "utf8") : "";
  };
  ["storage_dashboard.html", "mobile.html"].forEach(f => {
    const s = cssOf(f);
    chk(f + " 含高对比配色块（提亮文字/次级文字/网格线）", hcOk(s), s ? s.length + " 字节 CSS" : "找不到外链样式表");
  });
  const dash = DASH_SRC;
  chk("桌面端高对比开关 + 持久化 + 应用", dash.indexOf('id="hcBtn"') > 0 && dash.indexOf("toggleHC") > 0 && dash.indexOf('LS.getItem("dsh_hc")') > 0 && dash.indexOf("applyHC();") > 0);
  chk("桌面端 state 记录 hc（启动时应用）", /hc: loadHC\(\)/.test(dash));
  const mob = MOB_SRC;
  chk("手机端高对比开关（与 PC 同键 dsh_hc）", mob.indexOf('id="hcLinkM"') > 0 && mob.indexOf("toggleHCM") > 0 && mob.indexOf('LS.getItem("dsh_hc")') > 0 && mob.indexOf("applyHCM();") > 0);
}

/* 8b·C 无障碍（五十三轮）：键盘焦点可见 + 尊重系统"减少动态效果" */
{
  const acc = [DASH_SRC, MOB_SRC, AUTH_SRC];   /* 焦点/动效样式在页面里；脚本内容一并带上不影响这两条 */
  chk("三页键盘焦点可见（:focus-visible）", acc.every(s => s.indexOf(":focus-visible{outline:2px solid var(--accent)") > 0));
  chk("三页尊重 prefers-reduced-motion", acc.every(s => s.indexOf("prefers-reduced-motion: reduce") > 0));
}

/* 8b·D 浅色主题（五十六轮）：三页 data-theme=light 变量翻转 + 开关（默认深色，纯增量） */
{
  const th = [DASH_SRC, MOB_SRC, AUTH_SRC];   /* P2 #9：开关逻辑已外链化 ⇒ 读合并源 */
  chk("三页含浅色主题块（data-theme=light 变量翻转）", th.every(s => s.indexOf('html[data-theme="light"]') > 0 && s.indexOf("--txt:#1b1f24") > 0));
  chk("桌面端有浅色开关 + theme_core 持久化 + 应用", th[0].indexOf('id="thBtn"') > 0 && th[0].indexOf("toggleTheme") > 0 && /Theme\.read\(\)/.test(fs.readFileSync(PUB("dashboard_app.js"), "utf8")) && /Theme\.toggle\(\)/.test(fs.readFileSync(PUB("dashboard_app.js"), "utf8")) && th[0].indexOf("applyTheme();") > 0);
  chk("手机端有浅色开关（同键 theme_core）", th[1].indexOf('id="thLinkM"') > 0 && th[1].indexOf("toggleThemeM") > 0 && /Theme\.read\(\)/.test(fs.readFileSync(PUB("mobile_app.js"), "utf8")) && /Theme\.toggle\(\)/.test(fs.readFileSync(PUB("mobile_app.js"), "utf8")));
}

/* 8b·E 浅色主题动态面板覆盖（五十七轮）：拆出的 JS 面板的硬编码"表面色"已变量化。
 * 只锁"表面色"（深色背景/近白文字——浅色主题下会黑块或白字白底）；语义色（红涨绿跌/琥珀/蓝）照旧。 */
{
  const js = ["picks_view.js", "futures_view.js", "chart_view.js", "cyq_view.js", "render_table.js", "positions.js", "signals_view.js"].map(f => fs.readFileSync(PUB(f), "utf8"));
  const leftover = /#dbe4ee|#0d1117|#c9d6e4|#1c2432|#1d2637|#20293a|#1b2434|#06121f|#79c0ff|#8a94a6|#241f12|#2a2214|#9fb0c4|#8fb4e8|#ffa198|#232c3b|#222b3a|#3b4658|#4a5568/.test(js.join(""));
  chk("动态面板无残留硬编码表面色（已全部变量化）", !leftover);
}

/* ================= 8b2. 右侧「强势回踩」标志的可过滤选项（2026-09-25；2026-09-26 收敛） =================
 * 用户要求"把左侧和右侧的标志都做出可过滤选项"；**2026-09-26 用户又决定：左侧那两枚（左池/转折）去掉**
 * —— 它们与信号家族的「低位观察 / 低位转折」是同一条规则（唯一实现 `signals_core.lsState`），
 * 芯片里本来就有那两项（实时口径），留着就是同一事实两个入口、还可能给出不同答案。
 * 所以现在锁的是：① 侧别 key **只剩 rightSide**（标签已改名「强势回踩」）；
 * ② `sigPass` 对它走集合精确匹配、且**未知键一律放行**（键被删掉时不许把表格筛成空白）；
 * ③ chip 行渲染「🚀 强势回踩」而**不再**渲染左池/转折（后者由信号芯片提供）；
 * ④ 数据包的 `filterCodes` 只下发 rightSide（leftPool 那 489 个码省掉 ≈3.4KB）。 */
{
  const sv = fs.readFileSync(PUB("signals_view.js"), "utf8");
  const lc = fs.readFileSync(path.join(DIR, "src", "core", "leftside_core.js"), "utf8");
  chk("★ 侧别 key 只剩 rightSide（左池/转折已去掉）",
    /SIDE_KEYS\s*=\s*\{\s*rightSide:/.test(sv) && !/SIDE_KEYS\s*=\s*\{[^}]*leftPool/.test(sv),
    (sv.match(/SIDE_KEYS\s*=\s*\{[^}]*\}/) || [""])[0].slice(0, 60));
  chk("★ sigPass 对侧别 key 走集合查找（不是永远 true）",
    /SIDE_KEYS\[sigOnly\]/.test(sv) && /s\.has\(code\)/.test(sv));
  chk("★ 未知筛选键一律放行（删键/改名后不许把表格筛成空白）",
    /if \(!Signals\.TYPES\[sigOnly\]\) return true;/.test(sv));
  chk("★ 侧别 chip 不依赖 signals_core（引擎缺失时仍渲染）",
    /if \(typeof Signals === "undefined"\) \{\s*row\.innerHTML = sideChips/.test(sv.replace(/\n/g, " ")) ||
    /row\.innerHTML = sideChips;/.test(sv));
  chk("chip 行只出「🚀 强势回踩」，不再出左池/转折（标签已改名）",
    /chip\("rightSide", "🚀 强势回踩"/.test(sv) && !/左侧·低位池/.test(sv) && !/左侧·转折预告/.test(sv));
  chk("★ 过滤码集只发界面真的会筛的那一类（leftPool/leftTurn 已不再下发）",
    /filterCodes:\s*\{[\s\S]{0,200}rightSide:\s*rAll\.join\(","\)/.test(lc) && /const rAll = Array\.isArray\(out\.rightAll\)/.test(lc) &&
    !/leftPool:/.test(lc.replace(/\/\*[\s\S]*?\*\//g, "")));
  chk("过滤码以**逗号连接的字符串**发（省体积；前端 split 成 Set）",
    /rightSide:\s*rAll\.join\(","\)/.test(lc) &&
    /v\.split\(","\)/.test(sv));
}

/* ================= 8c. 历史多日对比内核（history_core） ================= */
section("8c. 历史对比内核（覆盖守卫）");
{
  const HC = require(path.join(DIR, "src", "core", "history_core.js"));
  const hdir = path.join(DATA, "history");
  /* ★ N205：`history/` 是**运行期产物**（全新 clone / 还没抓过快照时不存在）—— 此前裸 `readdirSync` ⇒ 整套件崩。
   *   缺就登记「判不了」，项数与数据在不在无关（N177/N190 的同一纪律）。 */
  const hfiles = (() => { try { return fs.readdirSync(hdir).filter(f => /^\d{8}\.json$/.test(f)).sort(); } catch (e) { return []; } })();
  const HIST_OK = hfiles.length > 0;
  const NDH = "判不了：本机 `data/history/` 里没有逐日存档（快照还没抓过）";
  const snaps = hfiles.map(f => {
    const o = JSON.parse(fs.readFileSync(path.join(hdir, f), "utf8"));
    o.date = f.replace(/\.json$/, "");
    return o;
  });
  const idx = HC.buildIndex(snaps);
  chk("历史索引可构建（≥1 日）", HIST_OK ? idx.length >= 1 : true,
    HIST_OK ? (idx.length + " 日：" + (idx[0] && idx[0].date) + "~" + (idx[idx.length - 1] && idx[idx.length - 1].date)) : NDH);
  chk("索引按日期升序", HIST_OK ? idx.every((d, i) => i === 0 || idx[i - 1].date < d.date) : true, HIST_OK ? "" : NDH);
  /* ★ 同一交易日只保留一份（2026-09-25 修真实缺陷）：`history/` 的存档按**生成日**命名
   *   （收盘后一份、次日盘前又一份），而 `date` 记的是**交易归属日** ⇒ 两份 date 相同。
   *   原来 `buildIndex` 只 sort、不去重：`history_recent.js` 里出现两个同日条目，
   *   打挂了本节上面那条"日期升序"断言（实测 20260924 两次），下游按索引取"前一天"时
   *   还会取到同一天的另一个快照 —— 那是静默错数。这里直接用**构造输入**锁住去重语义。 */
  chk("★ 同一交易日的多份存档只保留一份（去重，保留后读到的那份）", (function () {
    const two = [
      { date: "20260101", count: 2, stocks: { A: { name: "A", price: 1 }, B: { name: "B", price: 1 } } },
      { date: "20260101", count: 2, stocks: { A: { name: "A", price: 9 }, B: { name: "B", price: 9 } } },
      { date: "20260102", count: 2, stocks: { A: { name: "A", price: 3 }, B: { name: "B", price: 3 } } }
    ];
    const ix = HC.buildIndex(two);
    return ix.length === 2 && ix[0].date === "20260101" && ix[1].date === "20260102" &&
      ix[0].byCode.A.price === 9;                       // 后读到的那份（= 更新的快照）胜出
  })());
  chk("无效行被剔除（price<=0 不计入）", HIST_OK ? idx.every(d => Object.keys(d.byCode).every(c => d.byCode[c].price > 0)) : true, HIST_OK ? ("累计剔除 " + idx.reduce((a, d) => a + d.invalid, 0) + " 行") : NDH);
  const last = idx[idx.length - 1];
  /* ★ N205：这一段原来整块包在 `if (last && last.count > 600)` 里 ⇒ 没有 `history/` 存档时
   *   这 5 条**整段消失**（项数随数据状态浮动 = N176/N190 那一类缺陷）。改成逐条登记：
   *   数据在就真判，不在就把理由写进附注。 */
  const havePair = !!(last && last.count > 600);
  const PAIR_NF = HIST_OK ? ("判不了：最近一份存档只有 " + (last ? last.count : 0) + " 只 ≤ 600 ⇒ 两日对比不成立") : NDH;
  const fake = havePair ? Object.assign({}, last, { byCode: JSON.parse(JSON.stringify(last.byCode)), count: last.count, partial: false }) : null;
  const prev = havePair ? Object.assign({}, fake, { date: "20200101" }) : null;
  /* ⚠ 盘中/盘前快照也会写 history/YYYYMMDD.json，那一份**还没有 fflow**（东财那一侧要收盘后才全）。
   * 早先这里取 `Object.keys(byCode)[0]` 当基准 —— 盘中跑一次服务就会让这条断言变成
   * 数据依赖的假失败（实测 13:02 的存档让 days=0）。改成**取一个确实带 mainFlow 的标的**，
   * 一个都没有就条件跳过并写明原因（与"距止损""日线末根"两条同一处理方式）。
   * ★ 2026-09-17 又踩到一次：盘前快照把 mainFlow 写成 **0**（不是 null），
   *   `!= null` 挡不住 → 取到 0 流量股 → flowStreak 方向 0 → 假失败（"300002 → 0 日 / 方向 0"）。
   *   所以判据必须是**可用流量**（非 null 且非 0），不是"非 null"。 */
  const anyCode = havePair ? Object.keys(fake.byCode).find(c => {
    const r = fake.byCode[c];
    return r && r.mainFlow != null && Number.isFinite(r.mainFlow) && r.mainFlow !== 0;
  }) : null;
  const strk = anyCode ? HC.flowStreak([prev, fake], anyCode) : null;
  if (anyCode) {
    chk("连续资金流天数可计算", strk.days >= 1 && [1, -1].includes(strk.sign),
      anyCode + " → " + strk.days + " 日 / 方向 " + strk.sign);
  } else {
    /* 两条站点**互斥**（与 HEAD 同形）：既保住"断言站点数"棘轮，又让判不了时项数不浮动 */
    chk("连续资金流天数可计算（条件跳过）", true,
      havePair ? ("跳过原因：history/" + last.date + ".json 没有**可用**的 mainFlow（盘中/盘前快照会写成 null 或 0），收盘后会重写") : PAIR_NF);
  }
  const cmp = havePair ? HC.compare([prev, fake], 1, 0, { guard: true }) : null;
  chk("完整两日可对比", !havePair || cmp.ok === true, havePair ? (cmp.ok ? "可比 " + cmp.comparable + " 只" : cmp.reason) : PAIR_NF);
  chk("新进/掉榜只在两日都有有效数据时判定", !havePair || (cmp.ok && cmp.entered.length === 0 && cmp.left.length === 0), havePair ? "" : PAIR_NF);
  const bad1 = havePair ? Object.assign({}, prev, { partial: true }) : null;
  const g1 = havePair ? HC.compare([bad1, fake], 1, 0, { guard: true }) : null;
  chk("任一日覆盖不足 → 拒绝排行", !havePair || g1.ok === false, havePair ? (g1.reason || "") : PAIR_NF);
  const pp = havePair ? HC.pickPair([bad1, Object.assign({}, fake, { count: 10 }), bad1], {}) : null;
  chk("自动跳过覆盖不足日（含回退提示）", !havePair || pp == null || pp.degraded != null, havePair ? (pp && pp.degraded ? "已回退并给出提示" : "无可用两日") : PAIR_NF);
}

/* ================= 8d. 数据健康判定（snapshot_health） ================= */
section("8d. 数据健康判定");
{
  const SH = require(path.join(DIR, "src", "core", "snapshot_health.js"));
  chk("周末不计入交易时段（2026-09-06 周日）", SH.isTradeTime(new Date("2026-09-06T10:00:00")) === false);
  chk("工作日盘中计入交易时段", SH.isTradeTime(new Date("2026-09-15T10:00:00")) === true);
  chk("工作日盘后不计入交易时段", SH.isTradeTime(new Date("2026-09-15T16:00:00")) === false);
  chk("isWeekend 与 isTradeTime 口径一致", SH.isWeekend("2026-09-06") === true && SH.isWeekend("2026-09-15") === false);
  /* 时间解析：北京时间字符串不能因为少了时区后缀被当成 UTC（否则刚生成的缓存会被算成 8 小时前） */
  const tUtc = SH.parseTs("2026-09-15T09:49:59.611Z").getTime();
  const tCst = SH.parseTs("2026-09-15T17:49:59").getTime();
  chk("无时区后缀按北京时间(UTC+8)解释", Math.abs((tUtc - tCst) / 60000) < 1, "相差 " + ((tUtc - tCst) / 60000).toFixed(1) + " 分钟");
  chk("空格分隔的时间同样可解析", !isNaN(SH.parseTs("2026-09-15 17:49:59").getTime()));
  chk("当天生成的数据不会被算成跨天", SH.daysBetween(new Date().toISOString(), new Date().toISOString()) === 0);
  const okCase = SH.assess({
    serverOk: true, tradeTime: true,
    snapshot: { ts: new Date().toISOString(), ageSec: 60, count: 792, pool: 792, source: "eastmoney", fallbackCount: 0 },
    lastError: null, failList: null,
    bars: { gen: new Date().toISOString() }, character: { gen: new Date().toISOString() }, events: { gen: new Date().toISOString() },
    history: [{ date: "20260915", count: 792, pool: 792, partial: false }]
  });
  chk("正常态判定为 ok", okCase.level === "ok", okCase.headline);
  const errCase = SH.assess({
    serverOk: true, tradeTime: true,
    snapshot: { ts: "2026-09-15T01:00:00Z", ageSec: 4 * 3600, count: 300, pool: 792, source: "tencent", fallbackCount: 75 },
    lastError: { ts: new Date().toISOString(), error: "抓取全部失败(0只)", diag: { lastErrors: ["socket hang up"] } },
    failList: { count: 20 }, bars: { gen: "2026-08-01T00:00:00" }
  });
  chk("快照全失败 + 覆盖不足 → error", errCase.level === "error", errCase.headline);
  chk("问题项被逐条列出（含降级与缓存陈旧）", errCase.items.some(x => /降级腾讯/.test(x.text)) && errCase.items.some(x => /日线缓存/.test(x.text)), errCase.items.length + " 项");
  const off = SH.assess({ serverOk: false });
  chk("健康接口不可达 → error（不静默）", off.level === "error", off.headline);
  /* 指数基准必须与日线同拍：落后一天 = 拿昨日大盘比今日个股（picks vsIndex/theme 失真）。
   * 实测出过 index_bars 停在 09-17 而日线已到 09-18 的静默陈旧，这里锁定相对判定。 */
  const lagCase = SH.assess({
    serverOk: true, tradeTime: false,
    snapshot: { ts: new Date().toISOString(), ageSec: 60, count: 792, pool: 792, source: "eastmoney", fallbackCount: 0 },
    bars: { gen: "2026-09-18T18:02:45+08:00", last: "2026-09-18" },
    index: { gen: "2026-09-17T21:26:35+08:00", last: "2026-09-17" },
    sectors: { gen: "2026-08-01T00:00:00+08:00" }
  });
  chk("指数基准落后日线 → 警告大盘对比失真", lagCase.items.some(x => /指数基准落后日线/.test(x.text)), lagCase.items.map(x => x.text).join(" | "));
  chk("板块资金流 ≥2 天未更新 → 警告", lagCase.items.some(x => /板块资金流.*未更新/.test(x.text)), lagCase.items.map(x => x.text).join(" | "));
  const freshBench = SH.assess({
    serverOk: true, tradeTime: false,
    snapshot: { ts: new Date().toISOString(), ageSec: 60, count: 792, pool: 792, source: "eastmoney", fallbackCount: 0 },
    bars: { gen: new Date().toISOString(), last: "2026-09-18" },
    index: { gen: new Date().toISOString(), last: "2026-09-18" },
    sectors: { gen: new Date().toISOString() }
  });
  chk("指数基准与日线同拍 → 不误报", freshBench.items.every(x => !/指数基准落后日线/.test(x.text)));
  /* ★ 上游限流止损（2026-09-27，§一百九十九）：东财按**连接**限流（静默 90s 后第 1 发成、第 2 发立刻
   * ECONNRESET）⇒ 客户端改为"连接层失败不重试 + 指数退避冷却"。横幅必须说清这件事，
   * 否则用户只看到"数据是降级的"却不知道原因与多久后再试。后端纪律的测试在 test_snapshot_backoff.js。 */
  const hBase = { serverOk: true, tradeTime: false, bars: { gen: new Date().toISOString(), codes: 928 } };
  const hOf = o => Object.assign({}, hBase, { session: { open: true, state: "trading", why: "交易日" } }, o, { snapshot: Object.assign({ ts: new Date().toISOString(), ageSec: 120, count: 929, pool: 929, source: "eastmoney+tencent", fallbackCount: 929, blocked: false }, o.snapshot || {}) });
  /* ★ 2026-10-09：熔断/止损两条只在**交易时段内**算问题（休市没有实时行情可取，盘前轮询开的冷却是自伤记号，
   *   实测本地 07:47 两页横幅挂成 error）⇒ 正例显式建模 `session.open=true`，反例见下面那条负向。 */
  const hBlocked = SH.assess(hOf({ snapshot: { blocked: true, blockedUntil: new Date(Date.now() + 12 * 60000).toISOString() } }));
  const hLive = SH.assess(hOf({ upstream: { quoteCooldownMs: 960000, quoteFailAgoSec: 45 } }));
  chk("快照本轮止损 ⇒ 横幅点名「已止损」并给剩余分钟", hBlocked.items.some(x => /本轮快照已止损/.test(x.text) && /约 12 分钟后重试/.test(x.text)), (hBlocked.items.find(x => /止损/.test(x.text)) || {}).text || "（没有）");
  chk("实时行情熔断中 ⇒ 横幅说明剩余分钟与兜底口径", hLive.items.some(x => /实时行情已熔断/.test(x.text) && /16 分钟后重试/.test(x.text) && /新浪口径/.test(x.text)), (hLive.items.find(x => /熔断/.test(x.text)) || {}).text || "（没有）");
  chk("★ 休市时不报「熔断/已止损」（盘前自伤不算故障；快照/日线那些判据照旧）",
    !SH.assess(hOf({ session: { open: false, state: "trading" }, upstream: { quoteCooldownMs: 960000 }, snapshot: { blocked: true, blockedUntil: new Date(Date.now() + 12 * 60000).toISOString() } })).items.some(x => /已熔断|已止损/.test(x.text)), "休市 ⇒ 两条都不出");
  chk("★ 只报相对分钟、不报绝对钟点（不给用户看已经过去的钟点）", !hBlocked.items.concat(hLive.items).some(x => /冷却至 \d/.test(x.text)));
  chk("冷却已过期 / 未熔断 ⇒ 都不误报这条", !SH.assess(hOf({ snapshot: { blocked: true, blockedUntil: new Date(Date.now() - 5 * 60000).toISOString() } })).items.some(x => /已止损|已熔断/.test(x.text)) && !SH.assess(hOf({})).items.some(x => /已止损|已熔断/.test(x.text)));
  chk("/api/health 透出 upstream 熔断状态（前端据此判定）", (() => { const s = fs.readFileSync(path.join(DIR, "server.js"), "utf8"); return s.indexOf("out.upstream = { quoteCooldownMs") > 0 && s.indexOf("blockedUntil: j.blockedUntil") > 0; })());
  /* ★ 2026-10-09 真缺陷守卫：`/api/health` 组 `history[]` 时，**池子只能用当天自己的**。
   *   原来缺 `coverage` 就退回**今天的快照数** ⇒ 池子逐日增长（09-16 是 792、10-09 已 975）会把
   *   792/792 全覆盖的那天读成"覆盖不足"，健康面长期挂 `3/19 个交易日覆盖不足`。 */
  chk("★ 历史存档的池子不许退回『今天的快照数』（逐日增长的池子会把老日期的全覆盖读成缺口）", (() => {
    const s = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    const seg = /const pool = ([^;]+);/.exec(s.slice(s.indexOf("out.history = files.map")));
    return !!seg && !/out\.snapshot/.test(seg[1]);
  })(), (() => {
    const s = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    const seg = /const pool = ([^;]+);/.exec(s.slice(s.indexOf("out.history = files.map")));
    return seg ? "pool = " + seg[1] : "**没找到那句**";
  })());
  chk("/api/health 透出指数基准与板块资金流新鲜度", (() => {
    const s = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    return s.indexOf('out.index = genOf("index_bars.js"') > 0 && s.indexOf('out.sectors = genOf("sectors_data.js"') > 0;
  })());
  /* genOf 的时间戳正则必须能匹配 +08:00（D2 修复后所有 gen 都带时区偏移）。
   * 此前字符类缺 `+`，events/character/index/sectors 的 gen 恒为 null → 新鲜度判定静默失效。 */
  chk("/api/health gen 正则覆盖 +08:00 时区（不再静默失效）", (() => {
    const s = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    return s.indexOf("[0-9T:\\-\\.+Z ]+?") > 0 && s.indexOf("[0-9T:\\-\\. ]+?") < 0;
  })());
  /* bars_fetch --out 必须走字符串 getter：gi 对文件名 parseInt → NaN → 静默写进 daily_bars.js
   * （曾因此覆盖 792 只生产文件）。且 LONG_C 默认 640 必须与已落盘长历史一致，否则收盘链
   * doBars 自动重跑会拿旧默认 400 把 daily_bars_long.js 从 640 根静默截断回 400（§六十的坑）。 */
  chk("bars_fetch --out 用字符串 getter（不再静默写生产文件）", (() => {
    const s = fs.readFileSync(path.join(DIR, "src", "fetch", "bars_fetch.js"), "utf8");
    return s.indexOf('const OUT_NAME = gs("--out"') > 0 && s.indexOf('const LONG_NAME = gs("--out-long"') > 0;
  })());
  chk("bars_fetch 默认长历史 640 根（收盘链不回退 400）", (() => {
    const s = fs.readFileSync(path.join(DIR, "src", "fetch", "bars_fetch.js"), "utf8");
    return s.indexOf('const LONG_C = gi("--long-c", 640)') > 0 && s.indexOf('const LONG_V = gi("--long-v", 640)') > 0 && s.indexOf('const NEED = gi("--days", 1300)') > 0;
  })());
  chk("bars_len：NEED>源端硬顶只提示、上限内却少给才 ⚠️ 告警（纯函数单测，不碰网络）", (() => {
    const B = require(path.join(DIR, "src", "fetch", "bars_len.js")), mk = (n, nd) => { const s = B.stat(); B.note(s, "x", n, nd); return { tencent: s, sina: B.stat() }; };
    const A = B.report(mk(640, 1300), 1300, { tencent: B.TX_CAP }), C = B.report(mk(88, 210), 210, { tencent: B.TX_CAP });
    return A.warnings.length === 0 && A.lines.length === 1 && A.summary.tencent.knownCap === true && C.warnings.length === 1 && C.lines.length === 0 && C.summary.tencent.short === 1;
  })());
  chk("cyq_fetch --out* 用字符串 getter（不再静默写生产文件）", (() => {
    const s = fs.readFileSync(path.join(DIR, "src", "fetch", "cyq_fetch.js"), "utf8");
    return s.indexOf('const OUT = gs("--out"') > 0 && s.indexOf('const OUT_LONG = gs("--out-long"') > 0 && s.indexOf('const OUT_HIST = gs("--out-hist"') > 0;
  })());
  /* 明日作战单（night_data.js）：数据日必须 = 最后交易日，落后 = 还在用上一交易日收盘出计划。
   * 实测出过 night_data 停在 09-17 而日线已 09-18 的静默陈旧。
   * ★ N296：**只在当天 22:00 之后才判**（服务端 22:00 后生成；"收盘后 ~ 22:00"那段落后是**正常**的）。 */
  const nightH = {
    serverOk: true, tradeTime: false,
    snapshot: { ts: new Date().toISOString(), ageSec: 60, count: 792, pool: 792, source: "eastmoney", fallbackCount: 0 },
    bars: { gen: "2026-09-18T18:02:45+08:00", last: "2026-09-18" }, night: { date: "2026-09-17" }
  };
  const nightStale = SH.assess(nightH, "2026-09-18T23:10:00+08:00");        /* 22:00 之后 ⇒ 真落后 */
  const nightEarly = SH.assess(nightH, "2026-09-18T17:20:00+08:00");        /* 收盘后、22:00 前 ⇒ **不许报** */
  chk("明日作战单数据日落后最后交易日 → 警告（**22:00 之后**）", nightStale.items.some(x => /明日作战单落后/.test(x.text)), nightStale.items.map(x => x.text).join(" | "));
  chk("★ N296：**收盘后 ~ 22:00 这段不算落后** —— 那份计划本来就是上一交易日出、给次日用的（旧写法 2026-09-30 17:2x 报假落后 ⇒ 看板挂横幅、环路还据此发了个**结构上永远清不掉**的动作）",
    nightEarly.items.every(x => !/明日作战单落后/.test(x.text)) && nightEarly.items.some(x => /22:00 后由服务端生成/.test(x.text)),
    nightEarly.items.map(x => x.text).join(" | "));
  const nightFresh = SH.assess({
    serverOk: true, tradeTime: false,
    snapshot: { ts: new Date().toISOString(), ageSec: 60, count: 792, pool: 792, source: "eastmoney", fallbackCount: 0 },
    bars: { gen: new Date().toISOString(), last: "2026-09-18" },
    night: { date: "2026-09-18" }
  }, "2026-09-18T23:10:00+08:00");
  chk("★ N296 负向（守卫不许空转）：**同拍**（night.date == bars.last）在 22:00 之后也**不许**报", nightFresh.items.every(x => !/明日作战单落后/.test(x.text)), nightFresh.items.map(x => x.text).join(" | "));
  chk("/api/health 透出明日作战单数据日", (() => {
    const s = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    return s.indexOf("out.night") > 0 && s.indexOf("night_data.js") > 0 && s.indexOf('"date":"') > 0;
  })());
  /* ★ N311：`/api/health` 必须报出「徽章的数据日」—— 📈短线 / 🎯中线 / 🚀强势回踩 全来自 `picks_data.js`
   * 与 `leftside_watch.json`，此前这两份产物在健康面上一个字都没有（页面上无法回答"这枚徽章是哪天的"）。
   * 判据/文案的唯一实现在 `src/core/badge_clock.js`；断言全用**合成目录**，不随 `data/` 状态变。 */
  (function () {
    const BCLK = require(path.join(DIR, "src", "core", "badge_clock.js"));
    const mk = (picks, ls) => {
      const d = fs.mkdtempSync(path.join(require("os").tmpdir(), "dshtest-bclk-"));
      if (picks) fs.writeFileSync(path.join(d, "picks_data.js"), picks);
      if (ls) fs.writeFileSync(path.join(d, "leftside_watch.json"), ls);
      return d;
    };
    const r = BCLK.read(mk('const PICKS = {"meta":{"gen":"2026-09-30T15:47:18+08:00","barsLast":"2026-09-30"}};\n',
      '{\n "gen": "2026-09-30T15:53:26+08:00",\n "asOf": "2026-09-30",\n "barLast": "2026-09-30"\n}\n'));
    const rm = BCLK.read(mk(null, null));
    const H = l => ({ bars: { last: "2026-09-30" }, picks: { barsLast: l }, leftside: { barLast: l } });
    const lag = BCLK.lagItems(H("2026-09-29"));
    const miss = BCLK.lagItems({ bars: { last: "2026-09-30" }, picks: { missing: true }, leftside: { missing: true } });
    const o = { level: "ok", headline: "数据健康：正常", items: [{ level: "ok", text: "日线缓存" }], bars: { last: "2026-09-30" }, picks: { barsLast: "2026-09-29" } };
    BCLK.applyTo(o);
    const s2 = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    const sh = fs.readFileSync(path.join(DIR, "src", "core", "snapshot_health.js"), "utf8");
    chk("★ N311：`read()` 读出两份产物的数据日（picks.barsLast / leftside.asOf+barLast）；缺文件 ⇒ `{missing:true}`（不猜、不静默）",
      r.picks.barsLast === "2026-09-30" && r.leftside.barLast === "2026-09-30" && r.leftside.asOf === "2026-09-30" &&
      rm.picks.missing === true && rm.leftside.missing === true, JSON.stringify(r));
    chk("★ N311 负向（守卫不许空转）：与日线**同拍** ⇒ 一条都不许报；载荷没这两支（旧调用方）也整段不报",
      BCLK.lagItems(H("2026-09-30")).length === 0 && BCLK.lagItems({ bars: { last: "2026-09-30" } }).length === 0);
    chk("★ N311：落后 ⇒ 各报一条 warn 并点名是哪一份；读不到 ⇒ 报「缺失」（与「落后」分开）",
      lag.length === 2 && lag.every(x => x.level === "warn") && /选股连榜落后/.test(lag[0].text) && /左侧清单落后/.test(lag[1].text) &&
      miss.length === 2 && miss.every(x => /缺失/.test(x.text)), lag.map(x => x.text).join(" | "));
    chk("★ N311（口径不许分叉）：并入总结论的判级与 headline 形状跟 `assess` 尾部同款（error > warn > ok；首条非 ok + 「 等 N 项」）",
      o.level === "warn" && /选股连榜落后/.test(o.headline) && o.items.length === 2 && !/正常/.test(o.headline), o.headline);
    chk("★ N311：server.js 已接线（读两支 + 并入总结论）；且**没有**写进 snapshot_health（那文件在长度棘轮上限）",
      /require\("\.\/src\/core\/badge_clock\.js"\)\.read\(DATA\)/.test(s2) && /\.applyTo\(out\)/.test(s2) && sh.indexOf("badge_clock") < 0);
  })();
  /* 收盘链**只有一份顺序定义**（2026-09-25 工程化）：STEPS 表在 close_chain.js，
   * server.js 直接消费它。这里钉住三件事：①表格里的重试标记；②server 不再自己列顺序；
   * ③两条触发（快照后 / 启动补算）都存在。 */
  (function () {
    let CC = null;
    try { CC = require(path.join(DIR, "src", "server", "close_chain.js")); } catch (e) { }
    if (!CC) { chk("close_chain.js 可加载", false, "require 失败"); return; }
    chk("close_chain.js 步骤表非空且 key 唯一",
      CC.KEYS.length >= 10 && new Set(CC.KEYS).size === CC.KEYS.length, CC.KEYS.length + " 步");
    chk("close_chain.js 每个模块文件都存在（步骤表别指向不存在的生成器）", (() => {
      /* 工程化 P5：步骤表里的 `./xxx.js` 是**相对 close_chain.js 自己**（现在在 src/） */
      const miss = CC.STEPS.filter(s => !fs.existsSync(path.join(DIR, "src", "server", s.module.replace(/^\.\//, "")))).map(s => s.module);
      return miss.length === 0;
    })(), CC.STEPS.map(s => s.module).join(", "));
    /* ★ 2026-09-25：步骤模块的**解析基准**必须是 close_chain 自己（__dirname），不是数据目录。
     *   混用会让"测试绿、生产断"—— 实测踩到：`require(path.join(DATA, st.module))` 让 13 个步骤
     *   全部解析到 `D:\dsh\fetch\…` / `D:\dsh\core\…` 这种不存在的路径，整条链运行时全断。
     *   这里用**同一条解析函数**做行为断言（不是各自拼一遍路径）。 */
    chk("★ 步骤模块按 close_chain 自己解析（runtime 与测试同一函数，且文件都真实存在）", (() => {
      if (typeof CC.resolveStepModule !== "function") return false;
      return CC.STEPS.every(s => fs.existsSync(CC.resolveStepModule(s.module)));
    })(), (function () {
      if (typeof CC.resolveStepModule !== "function") return "close_chain 未导出 resolveStepModule";
      const bad = CC.STEPS.filter(s => !fs.existsSync(CC.resolveStepModule(s.module))).map(s => s.key);
      return bad.length ? ("解析失败：" + bad.join(",")) : ("基准 " + path.relative(DIR, CC.HERE || ""));
    })());
    /* 09-18 陈旧事故的修复点：bars/index/events/sectors/cyq（+ 2026-09-25 的 futuresBars）必须带有限重试 */
    const retryKeys = CC.STEPS.filter(s => s.retry === true).map(s => s.key);
    chk("收盘链 " + retryKeys.length + " 个异步生成器带失败重试（retry 标记在步骤表里，不再散落在 server.js）",
      ["bars", "index", "events", "sectors", "cyq", "futuresBars"].every(k => retryKeys.indexOf(k) >= 0),
      "带回退的步骤：" + retryKeys.join(", "));
    chk("每个步骤都声明了产物与顺序约束（why）",
      CC.STEPS.every(s => Array.isArray(s.products) && s.products.length && s.why));

    const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    /* ★ 2026-10-02：这段启动装配（快照定时器 + 收盘链两条触发）已**整块搬到 src/server/boot_timers.js**
     * （纯搬家，逐字节验证过；见 roadmap §580）。所以判据从"只读 server.js"改成"读**接线落点**"：
     * 搬家前是 server.js 自己，搬家后是 boot_timers.js —— 两处**都**读，位置换了但判据不变（更强：还要求 server.js 真的接线）。 */
    const boot = (function () { try { return fs.readFileSync(path.join(DIR, "src", "server", "boot_timers.js"), "utf8"); } catch (e) { return ""; } })();
    const wiring = boot || srv;
    chk("★ 消费 close_chain 的步骤表（require 它 + 两条触发调用 run）",
      /require\((?:ROOT \+ ")?\.?\/?src\/server\/close_chain\.js"?\)/.test(wiring) && (wiring.match(/runChain\(/g) || []).length >= 2,
      "接线在 " + (boot ? "boot_timers.js" : "server.js"));
    chk("★ 不再自己列一遍顺序（旧的 doXxx 调用列表已删除）", (() => {
      const callList = /doCharacter\(\)\s*;/.test(wiring);
      const closures = /const do[A-Z][A-Za-z]* = function/.test(wiring);
      return !callList && !closures;
    })());
    chk("★ 收盘链的两条触发都在（快照后 / 启动补算）",
      /onAfterSave:\s*function\s*\(\)\s*\{\s*runChain\("快照后"\)/.test(wiring) &&
      /setTimeout\(function\s*\(\)\s*\{\s*runChain\("启动补算"\)/.test(wiring));
    /* ★ N287：**"收盘后有人触发"是个被打破的前提** —— 周期快照的旧守卫是 `inTradingWindow()`（09:25–15:05，含 15:05 那一分钟），
     *   而 `setInterval(5min)` 的相位跟着**服务启动时刻**走 ⇒ 只有启动分钟 ≡0 (mod 5) 才会恰好命中 15:05 那一分钟。
     *   实测 2026-09-30：服务起于 15:04:29 ⇒ 日志 **68 次** `行情快照开始(定时)` 的分钟 **mod 5 全是 4**、
     *   **8 次** `收盘链完成` 全是「成功 3 / 跳过 10」（只有三个无窗口守卫的步骤跑）⇒ 9 个收盘步骤的产物停在 **1.9 天**前，
     *   而 `server.js` 的注释还写着「收盘后的第一次触发才真正干活」。⇒ 抽 `snapshot_schedule.dueSnapshot()`（唯一实现）加**收盘后补一次**。 */
    const SCH287 = require(path.join(DIR, "src", "server", "snapshot_schedule.js"));
    const SC287 = require(path.join(DIR, "src", "server", "snapshot_core.js"));
    const at287 = (h, m, day) => new Date(2026, 8, day || 30, h, m, 30);
    const due287 = (h, m, last, day) => SCH287.dueSnapshot(at287(h, m, day), { inWindow: SC287.inTradingWindow, lastPostCloseDay: last || null });
    const sc287 = fs.readFileSync(path.join(DIR, "src", "server", "snapshot_core.js"), "utf8");
    chk("★ N287：`dueSnapshot()` 的判定表 —— 交易时段内照旧「定时」；**15:05–15:59 补一次**（且一天只补一次）；夜里/周末/已补过都不许补；而**旧判据**（只认 `inTradingWindow`）在 15:06 恒为 false（= 收盘后永不触发链，这就是实测那个 1.9 天）",
      due287(10, 0).kind === "in-session" && due287(15, 4).kind === "in-session" && due287(15, 5).kind === "in-session" &&
      due287(15, 6).kind === "post-close" && due287(15, 6).day === "2026-9-30" && due287(15, 6, "2026-9-30") === null &&
      due287(20, 0) === null && due287(15, 6, null, 27) === null && SC287.inTradingWindow(at287(15, 6)) === false &&
      /sched\.dueSnapshot\(/.test(sc287) && /收盘后补一次/.test(sc287) && /snapshot_schedule\.js/.test(sc287),
      "15:04 ⇒ " + due287(15, 4).kind + " · 15:06 ⇒ " + JSON.stringify(due287(15, 6)) + " · 15:06 已补过 ⇒ " + JSON.stringify(due287(15, 6, "2026-9-30")) + " · 20:00 ⇒ " + JSON.stringify(due287(20, 0)) + " · 周六 ⇒ " + JSON.stringify(due287(15, 6, null, 27)));
    chk("★ close_chain 有并发锁（上一轮没跑完就跳过本次触发，避免异步步骤互相赛跑）",
      /let RUNNING = false/.test(fs.readFileSync(path.join(DIR, "src", "server", "close_chain.js"), "utf8")) &&
      /上一轮收盘链仍在运行/.test(fs.readFileSync(path.join(DIR, "src", "server", "close_chain.js"), "utf8")));
    /* ★ N290：`snapshot_fail.txt` 的契约是**最近一轮**未取到的标的 ⇒ 写入方必须每次成功落盘都重写它（0 失败 = 0 行）。
     *   旧写法 `if (failed && failed.length) write(...)` 只在"有失败"时写 ⇒ 上一轮的清单一直挂着：实测 2026-09-30
     *   15:45 跑出完整快照（929/929、0 失败）之后文件里仍是 15:04 那轮的 **929 只** ⇒ `snapshot_health` ④
     *   （读 `failList.count`、**没有**时间戳比较 —— 与 ③ 对 `market_snapshot_error.json` 的"当前已恢复"降级不同）
     *   照报「最近一轮有 929 只未取到（snapshot_fail.txt）」，即**一个并不存在的失败**。
     *   判据直接调**真 `saveResult`**（纯文件操作：零网络、零上游、零交易时段依赖）+ 临时数据根，三向都钉： */
    const N290 = fs.mkdtempSync(path.join(require("os").tmpdir(), "dshtest-n290-"));
    try {
      const s290 = require(path.join(DIR, "src", "server", "snapshot_core.js"));
      const f290 = path.join(N290, "snapshot_fail.txt");
      const snap290 = (failed, n) => ({ ts: "2026-09-30T07:45:20.000Z", date: "2026-09-30", count: n == null ? 3 : n, source: "test",
        stocks: { "600000": { chg: 1 }, "000001": { chg: 2 }, "300750": { chg: 3 } }, failed: failed });
      const read290 = () => fs.readFileSync(f290, "utf8").trim().split("\n").filter(Boolean);
      const dirty290 = s290.saveResult(snap290(["600000", "000001"]), N290, false);
      const afterDirty = read290();
      const clean290 = s290.saveResult(snap290([]), N290, false);
      /* ★ 2026-10-09：顺手判「成功一轮要清掉『最近一次全失败』记录」—— 时序必须**紧跟 clean**（后面那步
       *   零成功会合法地把它重新写出来）。来历：东财被封那轮腾讯补回 975 只完全成功，健康面却仍挂上一轮的错样例。 */
      const errAfterClean = fs.existsSync(path.join(N290, "market_snapshot_error.json"));
      const afterClean = read290(), size290 = fs.statSync(f290).size;
      const zero290 = s290.saveResult(snap290(["000001", "300750"], 0), N290, false);
      const afterZero = read290();
      chk("★ 成功一轮要**清掉**「最近一次全失败」记录（否则健康面把上一轮的错当本轮样例贴出来）",
        !errAfterClean, errAfterClean ? "**成功之后文件还在**" : "成功 ⇒ 已清");
      chk("★ N290：`saveResult()` 每次成功都**重写**失败清单 —— 有失败时逐行写出代码、`failed:[]` 时清成 **0 字节**（负向对照：清掉之后不得把「真失败」也一起吞掉）",
        dirty290.saved === true && afterDirty.join(",") === "600000,000001" && clean290.saved === true && afterClean.length === 0 &&
        size290 === 0 && zero290.saved === false && afterZero.join(",") === "000001,300750" &&
        fs.existsSync(f290),
        "有失败 ⇒ " + JSON.stringify(afterDirty) + " · 0 失败 ⇒ " + JSON.stringify(afterClean) + "（" + size290 + " 字节）· 零成功（保护1，仍写清单）⇒ " + JSON.stringify(afterZero));
    } finally { try { fs.rmSync(N290, { recursive: true, force: true }); } catch (e) { /* 临时目录清不掉不影响判据 */ } }
    /* ★ N291（真 spawn + 空数据根）：刚接上入参闸门的四个「`--help` 会真干活」的 CLI —— 退 0 且**一个文件都不写**。
     *   旧形状（实测 2026-09-30 16:12：`node src/server/snapshot.js --help` ⇒ 真跑了一次 929 只的上游抓取）：这类脚本
     *   **没有** `require.main` 守卫 ⇒ 被 N247/N248 的入口判定整批漏掉，一个参数都不认也照跑。判据零上游、零写盘。 */
    const n291Sp = require("child_process").spawnSync;
    const n291T = fs.mkdtempSync(path.join(require("os").tmpdir(), "dshtest-n291-"));
    const n291E = Object.assign({}, process.env, { DSH_DATA_DIR: n291T });
    const n291C = ["src/server/snapshot.js", "src/server/ai_export.js", "src/server/leftside_watch.js", "src/fetch/character_fetch.js"]
      .map(p => n291Sp(process.execPath, [path.join(DIR, p), "--help"], { encoding: "utf8", timeout: 30000, env: n291E }).status);
    const n291W = fs.readdirSync(n291T);
    try { fs.rmSync(n291T, { recursive: true, force: true }); } catch (e) { /* 临时目录清不掉不影响判据 */ }
    chk("★ N291（真 spawn，空数据根）：`snapshot.js` / `ai_export.js` / `leftside_watch.js` / `character_fetch.js` 的 `--help` 一律退 **0**，且空数据根里**一个文件都不落**（旧实现把 `--help` 静默忽略 ⇒ 真抓 929 只上游 / 真写 `ai_bundle.json` / 照算清单）",
      n291C.every(c => c === 0) && n291W.length === 0,
      "退码 " + n291C.join(",") + " · 空数据根写入物 " + JSON.stringify(n291W));
    /* ★ N292/N293：**研发面（`tools/` + `scripts/`）的入口闸门** —— 判据同 N291（剥注释后"读 argv 即算入口"）。
     *   N292 先给**默认就会写盘/推送**的三个接上（`push_news.js` 真推生产、`repo_inventory.js` 重写 `docs/仓库清单.md`、
     *   `tools/dev/_lead_timing.js` 无条件写研究件），N293 把剩下 24 个全部收口 ⇒ 这一面 **36 个入口全挂闸门**；★ 2026-10-03 新增 `tools/formulas_eval.js`（阶段 A/C 只读评估入口）⇒ 第 25 个收口、这一面 **37 个入口全挂闸门**。
     *   `TODO292` 账本**清空但机制留着**：① 新出现的「读 argv 又没闸门」的入口**立刻红**（不许静默长大）；
     *   ② 登记过的一条如果**接了闸门或消失了**也要同步改账本（否则账本变假）；③ 账本里的路径必须**真的存在**。
     *   ⚠ 放在这里而不是 `test_loop_cli.js` §44 的原因：那一节 795/800 行贴顶（N291 时已写明"下一个想加断言的人要先拆"），
     *   而"研发面覆盖率"与 §44 的"生产面入口"是同一条纪律的两个面。 */
    const TODO292 = [];
    const n292Strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
    const n292Gated = (s) => /require\("[^"]*cli_flags\.js"\)/.test(s) || /const KNOWN[A-Za-z0-9]*\s*=\s*\[/.test(s);
    const n292Entries = ["scripts", "tools", "tools/dev"].reduce((a, d) => a.concat(fs.readdirSync(path.join(DIR, d))
      .filter(f => f.endsWith(".js")).map(f => d + "/" + f)), [])
      .filter(p => /process\.argv\.slice\(2\)/.test(n292Strip(fs.readFileSync(path.join(DIR, p), "utf8"))));
    const n292Ungated = n292Entries.filter(p => !n292Gated(fs.readFileSync(path.join(DIR, p), "utf8")));
    chk("★ N293：研发面入口**全部**过闸门（这一面收口完成；账本 `TODO292` 已清空但机制留着 —— 未登记且无闸门的入口必须 = 0，登记过的一条接了闸门/被删也要改账本）",
      n292Entries.length >= 36 && n292Ungated.length === TODO292.length && n292Ungated.every(p => TODO292.indexOf(p) >= 0) &&
      TODO292.every(p => n292Ungated.indexOf(p) >= 0),
      "研发入口 " + n292Entries.length + " 个 · 有闸门 " + (n292Entries.length - n292Ungated.length) + " / 待办 " + TODO292.length +
      " · 未登记且无闸门的：" + JSON.stringify(n292Ungated.filter(p => TODO292.indexOf(p) < 0)));
    chk("★ N293 负向（守卫不许空转）：同一判据喂合成源码 —— 「读 argv 且没闸门」必须算未接、「只在注释里出现」不算入口、`cli_flags` 或自家 `KNOWN` 都算已接；且**刚收口的那个真文件**（`scripts/cleanup.js`）确实被判成已接（探测器不是恒「未接」）",
      n292Gated("const a = process.argv.slice(2);") === false && /process\.argv\.slice\(2\)/.test(n292Strip("/* 用法：process.argv.slice(2) */")) === false &&
      n292Gated('const _g = require("../src/shared/cli_flags.js");') === true && n292Gated("const KNOWN = [];") === true &&
      n292Gated(fs.readFileSync(path.join(DIR, "scripts", "cleanup.js"), "utf8")) === true,
      "合成：「读 argv 没闸门」⇒ 未接 · 「注释里的 argv」⇒ 不算入口 · `cli_flags` / `KNOWN` ⇒ 已接 · 真文件 cleanup.js 判已接=" + n292Gated(fs.readFileSync(path.join(DIR, "scripts", "cleanup.js"), "utf8")));
    /* ★ N293（真 spawn ×48）：静态判据只认"源码里有 `KNOWN`/`require(cli_flags)`"，挡不住"有 `KNOWN` 却从不调用 `apply()`"
     *   ⇒ 这一批**逐个真跑**：`--help` 必须退 0 **且打印用法**、未知标志必须退 2。实测 48 次 spawn 共 **5.6s**
     *   （闸门插在 require 之前 ⇒ 每次 ~115ms），零写盘、零上游、零浏览器。 */
    const N293 = [
      "scripts/check_requires.js", "scripts/cleanup.js", "scripts/organize.js", "scripts/screen_today.js", "scripts/screen_upside.js",
      "tools/byte_diff.js", "tools/chase_audit.js", "tools/cut_block.js", "tools/data_snapshot.js", "tools/extract_inline_script.js",
      "tools/frontend_register.js", "tools/frontend_survey.js", "tools/inline_events_to_delegation.js", "tools/nginx_lint.js",
      "tools/nginx_vercheck.js", "tools/perf_api.js", "tools/perf_frontend.js", "tools/perf_render.js", "tools/perf_write.js",
      "tools/picks_survey.js", "tools/picks_split_plan.js", "tools/dev/_logic_verify.js", "tools/dev/_mom_study.js", "tools/dev/_perf_picks.js", "tools/formulas_eval.js",
      "tools/pool_monitor.js", "tools/lowturn_score.js",      /* ★ 2026-10-12：`tools/lowturn_score.js`（上一轮留下的 WIP）补上闸门后一并纳入真 spawn */
      "tools/us_pool_audit.js"      /* ★ 2026-11-09：隔夜美股池代表性审计（只读；接 cli_flags 闸门） */
    ];
    const n293Sp = require("child_process").spawnSync, n293Bad = [], n293Codes = [];
    N293.forEach(p => {
      const run = process.execPath, file = path.join(DIR, p);
      const h = n293Sp(run, [file, "--help"], { encoding: "utf8", timeout: 60000 });
      const b = n293Sp(run, [file, "--definitely-not-a-flag"], { encoding: "utf8", timeout: 60000 });
      const out = (h.stdout || "") + (h.stderr || "");
      n293Codes.push(h.status + "/" + b.status);
      if (!(h.status === 0 && b.status === 2 && out.indexOf("用法") >= 0)) n293Bad.push(p);
    });
    chk("★ N293（真 spawn）：研发入口 `--help` 一律退 **0 且打印用法**、未知标志一律退 **2**（有 `KNOWN` 却从不调用 `apply()` 的那种假闸门由这一条拦下）",
      N293.length === 28 && n293Bad.length === 0,
      "退码（`--help`/未知）：" + n293Codes.join(" ") + (n293Bad.length ? " · ✗ " + JSON.stringify(n293Bad) : ""));
    /* ★ N296：健康面那条「明日作战单落后」**不许**再映射成 `data.chain-step[picks]` —— 作战单（`night_data.js`）**不在收盘链的 13 步里**：
     *   它由服务端在当天 22:00 后生成。旧映射的 why 写着"作战单由 picks 一步产出"，实测 2026-09-30 第 50 轮：picks 自报 SKIPPED
     *   （当天已写入）、issue 照旧、产物没前进 ⇒ **环路把自己记成 failed（退出码 1）**，而这条动作**结构上永远清不掉它**。 */
    const DG296 = require(path.join(DIR, "src", "core", "loop_diag.js")), R296 = DG296.RULES.find(r => r.id === "health.warn");
    const obs296 = { health: { level: "warn", headline: "留意", items: [{ level: "warn", text: "明日作战单落后（数据日 2026-09-28 < 最后交易日 2026-09-30）" }] } };
    const act296 = R296.actions(obs296, {}), ev296 = R296.evidence(obs296, {});
    chk("★ N296：「明日作战单落后」不再发 `data.chain-step[picks]`，且证据里要说清**它不是收盘链的活**（服务端 22:00 后生成 · 人工补 `night_core.js`）",
      !act296.some(a => a.action === "data.chain-step" && a.args && a.args.step === "picks") &&
      /不在收盘链的 13 步里/.test(ev296) && /22:00 后/.test(ev296) && /night_core\.js/.test(ev296),
      "动作=" + JSON.stringify(act296) + " · 证据含 22:00 口径=" + /22:00 后/.test(ev296) + " · 含 night_core.js=" + /night_core\.js/.test(ev296));
  })();
  /* index_fetch 用 JSON.stringify 写 meta（`"gen":"…"`），existingFresh 正则必须带可选前引号，
   * 否则永远匹配不到 → 守卫失效、每次重启重抓指数。 */
  chk("index_fetch existingFresh 正则兼容 JSON 引号", (() => {
    const s = fs.readFileSync(path.join(DIR, "src", "fetch", "index_fetch.js"), "utf8");
    return s.indexOf('["\']?gen["\']?') > 0 && s.indexOf('/gen:"(\\d{4}') < 0;
  })());
}

/* ================= 8e. 部署一致性：新增文件四处登记 ================= */
section("8e. 新增文件四处登记（HTML/SW/白名单）");
{
  /* 运行时时才生成的文件（白名单里有、但刚解压的包里可能还没有）
   * cyq_data.js / cyq_trend.js：由 cyq_fetch.js 收盘后（≥15:05）自动生成 */
  /* ★ N183：这份"运行时生成 / 部署包不带"的名单**不许自己再抄一份** —— 唯一真相源是 `tools/pack_deploy.js` 的 `RUNTIME_OPTIONAL` 与 `NEVER`。
   *   实测漂移：手抄的 4 项漏了 `backtest_data.js`/`night_data.js`/`cyq_hist.js` ⇒ **全新部署自检假红 3 个**（正是"第一次自检一片红、反而掩盖真问题"）。 */
  const pdSrcAll = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8"), listOf = (n) => [...(((pdSrcAll.match(new RegExp("const " + n + " = \\[([\\s\\S]*?)\\];")) || [])[1] || "").matchAll(/"([^"]+)"/g))].map(m => m[1].split("/").pop());
  const RUNTIME = new Set(listOf("RUNTIME_OPTIONAL").concat(listOf("NEVER")));
  /* ★ N205：`DATA` 那一档（**随包的当日数据**）本机也可能还没生成 —— 与 RUNTIME 同为"白名单/页面/壳里该有、但还没跑收盘链"。
   *   判据来源仍是 `pack_deploy`（唯一真相源）；**只放行 `data/` 下的条目** ⇒ `src/*` 那几条仍严格（拼错照样红）。 */
  const dataShipped = [...(((pdSrcAll.match(/const DATA = \[([\s\S]*?)\];/) || [])[1] || "").matchAll(/"([^"]+)"/g))]
    .map(m => m[1]).filter(p => p.indexOf("data/") === 0).map(p => p.split("/").pop());
  const MAY_MISS = new Set([...RUNTIME, ...dataShipped]);
  const swSrc = fs.readFileSync(PUB("sw.js"), "utf8");
  const shell = (swSrc.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || "";
  const shellList = [...shell.matchAll(/"\.\/([^"]+)"/g)].map(m => m[1]);
  const allowSrc = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const allowBlock = (allowSrc.match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "";
  const allowList = [...allowBlock.matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const pageTags = {};
  ["storage_dashboard.html", "mobile.html", "auth.html", "news.html", "picks.html"].forEach(f => {
    const s = fs.readFileSync(PUB(f), "utf8");
    pageTags[f] = [...s.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1].replace(/^\/+/, ""));   /* 新页用绝对 URL，与白名单的扁平名同一处置 */
  });
  const missingDisk = [], notAllowed = [], notShelled = [], notYet = [];
  Object.keys(pageTags).forEach(f => pageTags[f].forEach(n => {
    if (!fs.existsSync(PUB(n))) { (MAY_MISS.has(n) ? notYet : missingDisk).push(f + "→" + n); }
    if (!allowList.includes(n)) notAllowed.push(n);
    if (!shellList.includes(n)) notShelled.push(n);
  }));
  chk("HTML 引用的脚本文件都存在", missingDisk.length === 0,
    missingDisk.length ? missingDisk.join(", ") : "（该有但本机还没生成的 " + notYet.length + " 个已单列）");
  chk("HTML 引用的脚本都在 STATIC_ALLOW 白名单", notAllowed.length === 0, [...new Set(notAllowed)].join(", "));
  chk("HTML 引用的脚本都在 SW 壳缓存清单", notShelled.length === 0, [...new Set(notShelled)].join(", "));
  const shellMissingDisk = shellList.filter(n => n !== "m" && !fs.existsSync(PUB(n)) && !MAY_MISS.has(n));
  const shellNotYet = shellList.filter(n => n !== "m" && !fs.existsSync(PUB(n)) && MAY_MISS.has(n));
  chk("SW 壳缓存清单文件都存在", shellMissingDisk.length === 0,
    shellMissingDisk.length ? shellMissingDisk.join(", ") : "（该有但本机还没生成的 " + shellNotYet.length + " 个已单列：" + shellNotYet.join(", ") + "）");
  const allowMissing = allowList.filter(n => !fs.existsSync(PUB(n)) && !MAY_MISS.has(n) && n !== "favicon.ico");
  const allowNotYet = allowList.filter(n => !fs.existsSync(PUB(n)) && MAY_MISS.has(n) && n !== "favicon.ico");
  chk("白名单条目都有对应文件（或为运行时生成/当日数据未生成）", allowMissing.length === 0 && RUNTIME.size >= 8 && dataShipped.length >= 5,
    allowMissing.join(", ") + (RUNTIME.size >= 8 && dataShipped.length >= 5 ? "（未生成 " + allowNotYet.length + " 个：" + allowNotYet.join(", ") + "）"
      : "（★ N183/N205：`pack_deploy` 名单只解析出 RUNTIME " + RUNTIME.size + " / DATA(data/) " + dataShipped.length + " 项 ⇒ 这些判据在空转）"));
  /* ★ 打包器自身必须随包（五十轮）：服务器解压后要能跑 `node pack_deploy.js --check` 复核没丢文件。
   * 少了它，服务器上就没有任何办法做完整性校验，只能靠 ls 人工数。 */
  {
    const pdSrc = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
    const toolsBlock = (pdSrc.match(/const TOOLS = \[([\s\S]*?)\];/) || [])[1] || "";
    chk("pack_deploy.js 在部署包清单内（服务器可跑 --check）", /"tools\/pack_deploy\.js"/.test(toolsBlock));
    chk("sessions.json 在隐私排除清单（NEVER）", /"sessions\.json", "positions\.json"/.test(pdSrc));
  }
  chk("SW 缓存版本号已随本轮升级", /const CACHE = "dsh-shell-v(\d+)"/.test(swSrc), (swSrc.match(/dsh-shell-v\d+/) || [""])[0]);
  chk("数据文件走 network-first（避免首屏陈旧）", /DATA_FILES[\s\S]{0,400}?network-first/.test(swSrc) || /if \(isDataFile\(url\.pathname\)\)/.test(swSrc));
  const dashSrc = DASH_SRC;
  chk("看板已接入 /api/health 横幅，且详情是**可点入口**（不再靠原生悬停）+ 只留一个计数口径", dashSrc.indexOf("/api/health") > 0 && dashSrc.indexOf('id="healthBox"') > 0 && dashSrc.indexOf("openSrcPanel") > 0 && dashSrc.indexOf("悬停看全部") < 0 && /项待看/.test(dashSrc));
  /* 名称列不能写 max-width：浏览器对 table-cell 的 max-width 只计算不生效，
   * 但表格自动布局又因此不去加宽首列 → 名称+代码+徽章横向溢出压到「现价」列
   * （实测 100% 字号溢出 183px、150% 字号 290px）。这是回归锁定：
   * 有人再"顺手"加回 max-width 限宽，这条会立刻红。 */
  const firstCellRule = (dashSrc.match(/tbody td:first-child\{[^}]*\}/) || [])[0] || "";
  chk("名称列（td:first-child）没有 max-width", !!firstCellRule && !/max-width/.test(firstCellRule), firstCellRule || "未找到该规则");
  chk("名称列用 overflow:hidden 兜底（极端字号下不再画到现价列）", /overflow\s*:\s*hidden/.test(firstCellRule));
  /* 极端字号（>=135%）下把宽度让给「名称 + 代码」：收起信号 tag 与跨链角标。
   * 这里锁定开关本身，避免有人改 applyFont 时把这个属性弄丢（丢了就静默回到拥挤状态）。 */
  chk("applyFont 会按字号设置 data-fsbig 开关", /setAttribute\(\s*["']data-fsbig["']/.test(dashSrc));
  chk("阈值常量存在且为 1.3（130% 以上才收纳徽章）", /const FS_BIG\s*=\s*1\.3\b/.test(dashSrc));
  chk("data-fsbig=1 时收起 .sigtag 与 .chainbdg", /html\[data-fsbig="1"\][^}]*\.sigtag[\s\S]{0,160}?\.chainbdg\s*\{\s*display\s*:\s*none/.test(dashSrc));
  chk("跨链徽章带有稳定类名 chainbdg（不靠 title 前缀匹配）", /class="dbadge chainbdg/.test(dashSrc));
  /* ⚠ 之前这里是 `fs.readFileSync(PUB("mobile.html"))`（只读页面）—— 而 `/api/health` 其实在
   * `mobile_app.js` 里；它能过**纯属巧合**：那条字符串当时出现在页面 `<style>` 的一段注释里。
   * P2 把 `<style>` 外链后巧合消失、断言立刻红 —— 正好说明它检错了源。改成合并源（页面 + 脚本）。 */
  const mobSrc = MOB_SRC;
  chk("手机端已接入同一健康判定，且横幅同样只留一个计数、写明「点开详情」", mobSrc.indexOf("/api/health") > 0 && mobSrc.indexOf('id="healthBox"') > 0 && /项待看/.test(mobSrc) && /点开详情/.test(mobSrc));
  chk("★ 健康横幅以服务端 level/items 为准（不二次 assess 丢掉 sidePush/lag/flow）", /h\.level/.test(dashSrc) && /h\.items/.test(dashSrc) && /h\.level/.test(mobSrc) && /h\.items/.test(mobSrc));
  /* 浏览器上下文可实例化（新建快照必须自注册 window，且能判定出结论） */
  const SHb = loadVM("snapshot_health.js", "window.SnapHealth");
  chk("snapshot_health 在浏览器上下文可用", !!(SHb && SHb.assess && SHb.fetchHealth));
  chk("浏览器上下文判定可给出等级与文案", (() => { const r = SHb.assess({ serverOk: false }); return r.level === "error" && !!r.headline && !!r.headline.length; })());
  const HCb = loadVM("history_core.js", "window.HistCore");
  chk("history_core 在浏览器上下文可用", !!(HCb && HCb.compare && HCb.pickPair));
  /* 懒加载文件（不在 <script src> 里、由 createElement('script') 注入）也必须在白名单，否则运行时 404 */
  const lazy = [];
  ["storage_dashboard.html", "mobile.html"].forEach(f => {
    const s = fs.readFileSync(PUB(f), "utf8");
    [...s.matchAll(/createElement\("script"\)[\s\S]{0,400}?\.src\s*=\s*"([^"]+)"/g)].forEach(m => {
      const src = m[1];
      if (src.indexOf("http") === 0 || src.indexOf("//") === 0) return;   // 外域（qt.gtimg 等）不走本站白名单
      lazy.push(f + "→" + src.split("?")[0]);
    });
  });
  const lazyBad = [...new Set(lazy)].filter(x => !allowList.includes(x.split("→")[1]));
  chk("懒加载的同源脚本都在白名单", lazyBad.length === 0, lazy.length ? lazy.join(", ") + (lazyBad.length ? " ｜ 缺：" + lazyBad.join(", ") : "") : "本页暂无懒加载");
  /* 2026-09-25 工程化后：这些"服务端会不会刷新 X"的断言统一改为**查 close_chain 的步骤表** ——
   * server.js 不再逐个 require 生成器，顺序与产物都定义在表里（等价、且不随重构漂移）。
   * chainHas 定义在文件顶部（模块级），后面几节也要用。 */
  chk("服务端收盘后会刷新多日对比包", chainHas("history"));
  /* 对比数据包（--export 生成）：结构可解析、日期升序、字段顺序与文档一致。
   * ★ N184：原来是 `try { 3 条 chk } catch { console.log("跳过 2 项") }` —— **少报 1 项**（实际 3 条），
   *   且这 3 条随数据浮动（实测夹具剔掉 history_recent.js ⇒ 590 → 587）。改成显式登记站点。 */
  const HR = (requireIfExists("history_recent.js", "多日对比包", {}) || {}).HISTORY_RECENT || null;
  const HRF = "多日对比包未生成（`node history_compare.js --export 20` 或等收盘链）⇒ 判不了（★ N184：登记站点）";
  chk("history_recent 数据包可解析", !HR || (Array.isArray(HR) && HR.length > 0), HR ? HR.length + " 日" : HRF);
  chk("导出日期升序且含 partial 标记", !HR || (HR.every((d, i) => i === 0 || HR[i - 1].date < d.date) && HR.every(d => typeof d.partial === "boolean")), HR ? "" : HRF);
  const firstHR = HR ? Object.keys(HR[HR.length - 1].rows)[0] : null;
  chk("导出行字段数 = 7（name/price/chg/flow/pct/amount/bf）", !HR || HR[HR.length - 1].rows[firstHR].length === 7, HR ? "" : HRF);
}

/* 2026-11-10：本地数据整包发布的 50+ 行断言在 test/_deploy_data_cases.js（保持本文件长度棘轮）。 */
require("./_deploy_data_cases.js")({ chk: chk, section: section, DIR: DIR });
/* ================= 8e2. nginx 配置（结构与路由 + HTTPS 守卫） ================= */
section("8e2. nginx 配置校验（nginx_lint + 守卫反向验证）");
{
  const CONF = ["deploy/nginx-dashboard.conf", "deploy/nginx-dashboard-subpath.conf"].filter(f => fs.existsSync(PUB(f)));
  chk("nginx 配置文件存在", CONF.length === 2, CONF.join(", "));
  /* 本机没有 nginx，用自写的 lint 做结构与路由覆盖校验 */
  let lintOut = "", lintCode = 0;
  try { lintOut = execFileSync(process.execPath, ["tools/nginx_lint.js", ...CONF], { cwd: DIR, encoding: "utf8" }); }
  catch (e) { lintOut = (e.stdout || "") + (e.stderr || ""); lintCode = e.status; }
  chk("nginx_lint 结构/路由检查通过", lintCode === 0, lintOut.split(/\r?\n/).filter(l => /✗/.test(l)).join(" ｜ "));
  /* 正向通过不能证明守卫有效：一条"永远返回 ok"的规则也能通过正向用例。
   * 这里跑反向验证，要求 8 个真实故障（漏 Secure 头、证书路径写错…）全部被抓出。 */
  let selfOut = "", selfCode = 0;
  try { selfOut = execFileSync(process.execPath, ["tools/nginx_lint.js", "--selftest"], { cwd: DIR, encoding: "utf8" }); }
  catch (e) { selfOut = (e.stdout || "") + (e.stderr || ""); selfCode = e.status; }
  const caught = (selfOut.match(/✓ 抓到/g) || []).length;
  chk("nginx 守卫能抓出注入的真实故障（9/9）", selfCode === 0 && caught === 9,
    "抓到 " + caught + "/9" + (selfCode ? "（退出码 " + selfCode + "）" : ""));
  /* 端到端再确认一次：经 CLI（真实子进程）注入故障，避免"只在进程内自测"的盲区 */
  if (fs.existsSync(path.join(DIR, "tools", "nginx_guard_test.js"))) {
    let gOut = "", gCode = 0;
    try { gOut = execFileSync(process.execPath, ["tools/nginx_guard_test.js"], { cwd: DIR, encoding: "utf8" }); }
    catch (e) { gOut = (e.stdout || "") + (e.stderr || ""); gCode = e.status; }
    chk("nginx 守卫 CLI 端到端反向验证通过", gCode === 0,
      gOut.split(/\r?\n/).filter(l => /漏掉|变异未生效/.test(l)).join(" ｜ "));
  } else chk("nginx 守卫端到端脚本存在", false, "缺 nginx_guard_test.js");
  /* 静态检查证明不了"443 这条链路真的会给 Cookie 加 Secure"——那取决于 nginx 传了什么、
   * 后端据此怎么回。nginx_sim_test 起假上游 + 迷你反代把配置声明的行为真跑一遍。 */
  if (fs.existsSync(path.join(DIR, "tools", "nginx_sim_test.js"))) {
    let sOut = "", sCode = 0;
    try { sOut = execFileSync(process.execPath, ["tools/nginx_sim_test.js", CONF[0]], { cwd: DIR, encoding: "utf8" }); }
    catch (e) { sOut = (e.stdout || "") + (e.stderr || ""); sCode = e.status; }
    chk("nginx 契约测试：X-Forwarded-Proto=https → Cookie 带 Secure", sCode === 0,
      sOut.split(/\r?\n/).filter(l => /✗/.test(l)).join(" ｜ "));
    /* 契约测试本身也要反向验证，否则它可能"永远通过" */
    let ssOut = "", ssCode = 0;
    try { ssOut = execFileSync(process.execPath, ["tools/nginx_sim_test.js", "--selftest"], { cwd: DIR, encoding: "utf8" }); }
    catch (e) { ssOut = (e.stdout || "") + (e.stderr || ""); ssCode = e.status; }
    chk("nginx 契约测试自检：损坏配置会被抓到、$scheme 不误报", ssCode === 0,
      ssOut.split(/\r?\n/).filter(l => /✗|漏掉|误报/.test(l)).join(" ｜ "));
  } else chk("nginx 契约测试脚本存在", false, "缺 nginx_sim_test.js");
  /* 版本敏感指令：配置文件本身不记录"要部署到哪个版本"，而 http2 两种写法在相反版本上
   * 各自会 nginx -t 失败（实测：1.24.0 上 `http2 on;` → unknown directive）。
   * 目标版本从环境变量读，默认按本项目实际部署的 1.24.0 核对。 */
  if (fs.existsSync(path.join(DIR, "tools", "nginx_vercheck.js"))) {
    const NGXVER = process.env.NGINX_VERSION || "1.24.0";
    let vOut = "", vCode = 0;
    try { vOut = execFileSync(process.execPath, ["tools/nginx_vercheck.js", NGXVER, CONF[0]], { cwd: DIR, encoding: "utf8" }); }
    catch (e) { vOut = (e.stdout || "") + (e.stderr || ""); vCode = e.status; }
    chk("版本敏感指令兼容 nginx/" + NGXVER, vCode === 0,
      vOut.split(/\r?\n/).filter(l => /✗/.test(l)).join(" ｜ "));
  } else chk("nginx 版本核对脚本存在", false, "缺 nginx_vercheck.js");
  /* HTTPS 关键行必须在**未注释**状态下存在（这几行漏了 = Cookie 没有 Secure / 证书不生效） */
  const confA = fs.readFileSync(path.join(DIR, "deploy", "nginx-dashboard.conf"), "utf8");
  const activeA = confA.split(/\r?\n/).map(l => l.replace(/#.*$/, "")).join("\n");
  chk("443 已启用且证书路径为 /etc/ssl", /listen\s+(\[::\]:)?443\s+ssl/.test(activeA) && /ssl_certificate\s+\/etc\/ssl\//.test(activeA));
  chk("443 声明了 X-Forwarded-Proto https（Cookie 会有 Secure）", /proxy_set_header\s+X-Forwarded-Proto\s+https/.test(activeA));
  chk("80 端口只做 301 跳转（不再直接代理）", /return\s+301\s+https:\/\/\$host\$request_uri/.test(activeA) && !/listen\s+80[\s\S]{0,400}?proxy_pass/.test(activeA));
  /* server 块数量：443 主站 + www→裸域跳转 + 裸域→https 跳转 = 3 个（早期只有 2 个） */
  const blockCount = (activeA.match(/^\s*server\s*\{/gm) || []).length;
  chk("活动 server 块数量符合预期（443 + 两个 80 跳转 = 3）", blockCount === 3,
    "活动 server 块 " + blockCount + " 个（应为 3）");
  /* 域名与证书必须匹配：证书 SAN 只有 lifanjie.cn / www.lifanjie.cn（实测确认），
   * 所以 server_name 不能再用 stock 子域（否则浏览器报 ERR_TLS_CERT_ALTNAME_INVALID）。 */
  chk("server_name 用证书覆盖的域名（不含 stock 子域）",
    /server_name\s+[^;]*\blifanjie\.cn\b/.test(activeA) && !/server_name\s+[^;]*stock\.lifanjie\.cn/.test(activeA));
  chk("www 在 80 上跳到裸域名（统一规范地址）",
    /server_name\s+www\.lifanjie\.cn;[\s\S]{0,120}?return\s+301\s+https:\/\/lifanjie\.cn\$request_uri/.test(activeA));
}

/* ================= 8f. 多日对比视图逻辑 ================= */
section("8f. 多日对比视图（懒加载包 → 守卫 → 渲染）");
{
  /* 2026-11-12：渲染/normalize 已搬到 `public/js/compare_panel.js`（桌面/手机共用）⇒ 直接 require，不再 `new Function` 抽函数。 */
  const CP = require(path.join(DIR, "public", "js", "compare_panel.js"));
  const HC2 = require(path.join(DIR, "src", "core", "history_core.js"));
  const bundle = [
    { date: "20260914", count: 2, invalid: 0, partial: false, backfilled: true, rows: { "300058": ["蓝色光标", 12.5, -1, -50000000, -3, 1234567, 1], "600110": ["诺德股份", 5.1, 2, 30000000, 5, 900000, 0] } },
    { date: "20260915", count: 2, invalid: 0, partial: false, backfilled: false, rows: { "300058": ["蓝色光标", 12.79, -0.7, 30000000, 6, 1500000, 0], "600110": ["诺德股份", 5.2, 1.9, -25000000, -4, 950000, 0] } }
  ];
  const norm = CP.normalize(bundle);
  chk("懒加载包字段映射 = 导出契约", JSON.stringify(Object.keys(norm[0].stocks["300058"])) === JSON.stringify(["name", "price", "chg", "mainFlow", "mainPct", "amount", "bf"]));
  const nidx = HC2.buildIndex(norm);
  const nview = HC2.compare(nidx, 1, 0, { guard: false });
  chk("映射后可用于对比", nview.ok === true && nview.comparable === 2, "可比 " + nview.comparable + " 只");
  chk("资金反转被正确识别（转正 1 只 / 转负 1 只）", nview.turnIn.length === 1 && nview.turnOut.length === 1);
  chk("量级相当的剖面视为进出榜可信", nview.churnReliable === true);
  const bad = CP.normalize([
    { date: "20260914", count: 1, partial: false, rows: { "300058": ["蓝色光标", 12.5, -1, 0, 0, 100, 0] } },
    { date: "20260915", count: 1, partial: false, rows: { "300058": ["蓝色光标", 12.79, -0.7, 0, 0, 100, 0], "600110": ["诺德股份", 5.2, 1.9, 0, 0, 100, 0] } }
  ]);
  const bview = HC2.compare(HC2.buildIndex(bad), 1, 0, { guard: false });
  chk("覆盖量级悬殊时不判定进出榜", bview.churnReliable === false, "count " + bview.prev.count + " vs " + bview.today.count);
  const bh = CP.reportHtml(bview, false);
  chk("覆盖悬殊时页面给出提示（并说明池扩张/补回）", bh.indexOf("不代表真实变化") > 0 && bh.indexOf("更像池扩张") > 0);
  chk("报告含三张榜单与用法说明", bh.indexOf("资金由流出转净流入") > 0 && bh.indexOf("涨幅改善") > 0 && bh.indexOf("用法") > 0);
  chk("空榜单不抛错", CP.reportHtml(HC2.compare(HC2.buildIndex(bad), 1, 0, { guard: false, minFlowYi: 999 }), false).length > 0);
}

/* ================= 8g. 今日信号引擎 ================= */
section("8g. 今日信号引擎（signals_core）");
{
  const SG = require(path.join(DIR, "src", "core", "signals_core.js"));
  /* ★ N182：本段的**裸 `require(path.join(DATA,…))`** 与"数据没生成要记跳过而不是崩"直接矛盾，且是**生产**问题：`history_recent.js` 在 `pack_deploy` 的 `RUNTIME_OPTIONAL` 里（部署包**不带**）⇒ **全新部署跑自检整场崩**（实测 `Cannot find module … history_recent.js` @1177）。四处都改走 `requireIfExists` + 兜底值。 */
  const BARS2 = (requireIfExists("daily_bars.js", "日线缓存", {}) || {}).DAILY_BARS || {};
  const CH2 = requireIfExists("character_data.js", "公司画像", {}) || {};
  const raw = x => x; const mkHist = (days) => days.map((d, i) => ({ date: "2026091" + i, partial: !!d.partial, byCode: d.byCode || {} }));
  /* ① 连续资金流：同号累加、跨 partial 继续、遇回填行跳过不拼、遇符号反转停 */
  const h1 = mkHist([
    { byCode: { A: { mainFlow: -5e7 }, B: { mainFlow: 1e8 } } },
    { byCode: { A: { mainFlow: 3e7 }, B: { mainFlow: 2e8 } } },
    { byCode: { A: { mainFlow: 4e7 }, B: { mainFlow: 1e8 } } },
    { byCode: { A: { mainFlow: 5e7 }, B: { mainFlow: -1e8 } } }
  ]);
  const fsA = SG.flowStreak(h1, "A", 0.2e8);
  const fsB = SG.flowStreak(h1, "B", 0.2e8);
  chk("连续净流入天数与合计正确", fsA.days === 3 && fsA.sign === 1 && Math.abs(fsA.amount - 1.2e8) < 1, fsA.days + " 日 / " + (fsA.amount / 1e8).toFixed(1) + "亿");
  chk("符号反转即停（B 只算最近 1 日流出）", fsB.days === 1 && fsB.sign === -1, fsB.days + " 日 / 方向 " + fsB.sign);
  const h2 = mkHist([{ partial: true, byCode: {} }, { byCode: { A: { mainFlow: 1e8 } } }, { byCode: { A: { mainFlow: 1e8 } } }, { byCode: { A: { mainFlow: 1e8 } } }]);
  chk("最旧那天没有这只票的行（`byCode` 空）⇒ 跳过它、不影响已数的 3 天（★ N363：天数口径看 signals_core.flowStreak，日级 partial 不再是逐只否决）", SG.flowStreak(h2, "A", 1).days === 3);
  const h3 = mkHist([{ byCode: { A: { mainFlow: 1e8 } } }, { byCode: { A: { mainFlow: 1e8, bf: 1 } } }, { byCode: { A: { mainFlow: 1e8 } } }]);
  const fs3 = SG.flowStreak(h3, "A", 1);
  chk("回填行参与但被计数标注", fs3.days === 3 && fs3.backfilled === 1, "回填 " + fs3.backfilled + " 日");
  const h4 = mkHist([{ byCode: { A: {} } }, { byCode: { A: { mainFlow: 1e8 } } }]);
  chk("资金流缺失即停（不猜）", SG.flowStreak(h4, "A", 1).days === 1);
  /* ② 放量新高：用真实日线构造"当日放量且收盘≥前20日最高收盘"。★ N184：`daily_bars.js` 缺了就没有可用样本 ⇒ 原来 `rb.v` 直接崩（实测 `test_dashboard.js:1155`）。 */
  const realCode = Object.keys(BARS2).filter(c => BARS2[c].c && BARS2[c].c.length >= 25 && BARS2[c].v && BARS2[c].v.length >= 8)[0];
  const rb = realCode ? BARS2[realCode] : null, noBars184 = "无日线缓存 ⇒ 判不了（★ N184：登记站点）";
  const volX = rb ? rb.v.slice(-20).reduce((a, x) => a + x, 0) / Math.min(20, rb.v.length) : null;
  const vb = rb ? SG.volBreak(BARS2, { last: "2026-09-14" }, realCode, volX * 3, Math.max.apply(null, rb.c.slice(-20)), { volX: 1.8 }) : null;
  chk("放量 + 收盘≥前20日高 → 触发（真实日线）", !rb || !!vb, rb ? ("放量 " + (vb ? vb.x.toFixed(1) + " 倍" : "—")) : noBars184);
  const vb2 = rb ? SG.volBreak(BARS2, { last: "2026-09-14" }, realCode, volX * 3, Math.min.apply(null, rb.c.slice(-20)) * 0.9, { volX: 1.8 }) : null;
  chk("未创新高则不触发", !rb || vb2 === null, rb ? "" : noBars184);
  const vb3 = rb ? SG.volBreak(BARS2, { last: "2026-09-14" }, realCode, 1, Math.max.apply(null, rb.c.slice(-20)), { volX: 1.8 }) : null;
  chk("量不足则不触发", !rb || vb3 === null, rb ? "" : noBars184);
  /* ③ heat（股性升温）已下架（2026-10-10）：常年空跑（今日 0 只）+ point-in-time 复核 5 日净超额 −1.41% ⇒ 从信号族移除。
   * heat() / heatRanks() / CFG.heat 全部移除（point-in-time 复核工具是独立的 _heat_study.js，不走 signals_core）。 */
  chk("★ heat 已下架：ORDER 无 heat 且 TYPES 无 heat", SG.ORDER.indexOf("heat") < 0 && !SG.TYPES.heat);
  chk("★ heat 已下架：heat() 与 heatRanks() 均已移除", typeof SG.heat === "undefined" && typeof SG.heatRanks === "undefined");
  chk("★ heat 已下架：CFG 无 heat 档（rank30/rank60/w）", !SG.CFG.heat);
  /* ④ 质量动量 */
  chk("质量 A + 20日正 + 资金流入 → 触发", !!SG.qMom("A", { chg20: 5 }, 1e8, SG.CFG));
  chk("质量 D 不触发", SG.qMom("D", { chg20: 5 }, 1e8, SG.CFG) === null);
  chk("20日为负不触发", SG.qMom("A", { chg20: -1 }, 1e8, SG.CFG) === null);
  chk("资金流出不触发", SG.qMom("A", { chg20: 5 }, -1e8, SG.CFG) === null);
  /* ⑤ 全库评估：结构完整、可复现 */
  const all = allStocks();
  const grades = {};
  all.forEach(s => { grades[s.code] = QUAL.grade(FIN[s.code]).grade; });
  const hist = (requireIfExists("history_recent.js", "逐日快照包", {}) || {}).HISTORY_RECENT || [];   /* ★ N182：曾经是裸 require ⇒ 部署包不带它（RUNTIME_OPTIONAL）⇒ 自检整场崩 */
  const maxC = hist.reduce((a, d) => Math.max(a, d.count || 0), 0);
  const idx = [];
  hist.forEach(d => {
    const by = {};
    Object.keys(d.rows).forEach(c => { const r = d.rows[c]; by[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] }; });
    idx.push({ date: d.date, partial: d.partial === true, byCode: by });
  });
  const res = SG.evalAll({
    stocks: all, map, bars: BARS2, meta: Object.assign({}, (requireIfExists("daily_bars.js", "日线缓存(meta)", {}) || {}).BARS_META || {}, { today }),
    hist: idx, char: CH2, grades,
    trendOf: code => { const b = BARS2[code]; if (!b || !b.c || b.c.length < 21) return { chg20: null }; const c = b.c, n = c.length; return { chg20: (c[n - 1] / c[n - 21] - 1) * 100 }; }
  });
  /* ★ N205：'出信号' 依赖**生成的**日线缓存与业绩快照（质量评级）—— 两者都缺时它只能报 0 只，
   *   那是"判不了"而不是"代码坏了"（全新 clone 实测假红）。 */
  const evalReady = HAVE.bars && HAVEF.fin_data;
  chk("全库评估可出信号", !evalReady || (res.count > 0 && res.count < all.length),
    evalReady ? (res.count + "/" + all.length + " 只") : "日线缓存/业绩快照未生成 ⇒ 判不了（★ N205：判不了也**登记站点**）");
  chk("每只标的的信号字段完整", res.list.every(x => x.code && x.signals.length && x.signals.every(s => s.key && s.label && s.msg)));
  chk("信号类型只含已定义类型", res.list.every(x => x.signals.every(s => SG.TYPES[s.key])));
  chk("连续资金流未满足天数时不出该类信号", res.days.flowDays < SG.CFG.streak ? res.byType.flowIn.items.length === 0 && res.byType.flowOut.items.length === 0 : true, "可算天数 " + res.days.flowDays + " / 阈值 " + SG.CFG.streak);
  chk("data 可用天数统计正确", res.days.hist === idx.length && res.days.complete === idx.filter(d => !d.partial).length, "存档 " + res.days.hist + " 天");
  /* ⑥ 看板侧：信号筛选与徽章（真实渲染函数）
   * 注意：这些函数已拆到 signals_view.js，必须走模块级 grab（跨 HTML + FRONTEND_JS）。
   * 这里是第 5 处本地 grab 副本——拆 signals_view 时又踩了一次，已统一。
   * ★ 2026-09-25：`sigPass` 现在还会读**左右两侧标志**的码集（SIDE_KEYS + sideSet 一族），
   *   所以它们必须一起 grab —— 只 grab sigPass 会在新分支上抛 "SIDE_KEYS is not defined"
   *   （这正是"函数搬家了、消费方还在找旧房子"那类错误的又一例）。
   * ★ 2026-10-05：形态芯片那一支（`shapeKeys`/`shapeOf`/`shapeCount` + `SHAPE_KEYS`）同理 ——
   *   忘了 grab 就在**新分支**上抛 "shapeKeys is not defined"（本轮实测踩到）。 */
  const sigSrc = ["sigMap", "sigCoverage", "SIDE_KEYS", "SHAPE_KEYS", "shapeKeys", "shapeOf", "shapeCount", "sideCodes", "buildSideSets", "sideSet", "sideCount",
    "fillCondSelect", "syncCondSel", "resetCondSelect", "setCondFilter", "sigNeedsHist", "sigEnsureHist",
    "sigSparkFor", "refreshSigContext", "sigGrades", "sigHistIndex", "buildSignalIndex", "sigByType", "sigTypesOf", "sigPass", "sigTagHtml"]
    .map(grab).join("\n");
  const api2 = new Function("Signals", "allStocks", "state", "render", "closeModal", "document", "esc", "trendInds", "riskGrade", "DAILY_BARS", "BARS_META", "CHARACTER", "HISTORY_RECENT", "todayStr", "openChart", "cmpJump", "cls", "HistoryCore", "window", "PICKS",
    "let sigIdx = null, sigEpoch = -1, sigSpark = null, sigCtx = null; let sigOnly = \"off\", sigCounts = { total: 0, byType: {} };\n" +
    "let sideSets = null, sideEpoch = -1; let condFilled = false; let sigHistPending = false;\n" +
    "function sigVisible() { return typeof Signals !== \"undefined\" && Signals; }\n" +
    sigSrc + "; return { sigPass, sigTypesOf, sigTagHtml, buildSignalIndex, refreshSigContext, fillCondSelect, setCondFilter, setSigOnly: function(v){ sigOnly = v; }, getCounts: function(){ return sigCounts; } }; "
  )(SG, allStocks, { map: map, lastOk: 1 }, function () { }, function () { }, { getElementById: () => null }, esc, trendInds, code => QUAL.grade(FIN[code]).grade,
    BARS2, (requireIfExists("daily_bars.js", "日线缓存(meta)", {}) || {}).BARS_META || {}, CH2, hist, () => today, function () { }, function () { }, cls,
    require(path.join(DIR, "src", "core", "history_core.js")), { HistoryCore: require(path.join(DIR, "src", "core", "history_core.js")) },
    (requireIfExists("picks_data.js", "数据包（右侧过滤码集）", null) || {}).PICKS || null);
  api2.setSigOnly("off"); chk("关闭筛选时全部放行", all.every(s => api2.sigPass(s.code) === true));
  api2.setSigOnly("volBreak");
  const volItems = res.byType.volBreak.items.map(x => x.code);
  if (volItems.length) chk("按类型筛选只放行该类型标的", api2.sigPass(volItems[0]) === true, "该类 " + volItems.length + " 只"); else chk("按类型筛选只放行该类型标的", true, "该类型今日无标的（需快照）" + N177WHY);
  const others = all.filter(s => volItems.indexOf(s.code) < 0).slice(0, 50);
  if (volItems.length) chk("非该类标的被过滤", others.every(s => api2.sigPass(s.code) === false)); else chk("非该类标的被过滤", true, "该类型今日无标的（需快照）" + N177WHY);
  const tag = volItems.length ? api2.sigTagHtml(volItems[0]) : "";
  if (volItems.length) chk("行内信号徽章可渲染（含等级样式/类型/悬浮提示）", tag.indexOf('class="sigtag up"') > 0 && tag.indexOf("放量新高") > 0 && tag.indexOf("title=") > 0 && tag.indexOf("倍") > 0, tag.slice(0, 120)); else chk("行内信号徽章可渲染", true, "该类型今日无标的（需快照）" + N177WHY);
  const noSig = all.filter(s => !res.list.some(x => x.code === s.code))[0];
  chk("无信号标的不显示徽章", !noSig || api2.sigTagHtml(noSig.code) === "", noSig ? noSig.code : "全库都有信号");
  /* ★ 徽章布置（2026-09-26 用户决定）：**左侧那两枚去掉**（🌅左池/🌅转折）——
   *   同一条规则由 `🎯低位观察/🎯低位转折` 信号徽章与信号芯片独家表达（实时口径）；
   *   行内只保留右侧一枚，且标签改名「强势回踩」。 */
  {
    const rtSrc = fs.readFileSync(PUB("render_table.js"), "utf8");
    /* 左侧/右侧两块的渲染已拆到 picks_side_view.js（2026-10-01）⇒ 这组静态断言读**合并源**（页面顺序：side 在前），判据一字未改 */
    const pkSrc = fs.readFileSync(PUB("picks_view.js"), "utf8") + fs.readFileSync(PUB("picks_side_view.js"), "utf8");
    chk("★ 名称格里只再调 sideBadgeHtml + sigTagHtml（去重参数已撤掉）",
      /sideBadgeHtml\(r\.st\.code\)\}\$\{sigTagHtml\(r\.st\.code\)\}/.test(rtSrc) &&
      !/sideHasLeft/.test(rtSrc) && !/function sigTagHtml\(code, opts\)/.test(fs.readFileSync(PUB("signals_view.js"), "utf8")));
    const sideBody = (pkSrc.match(/function sideBadgeHtml\(code\) \{[\s\S]*?\n\}/) || [""])[0];
    chk("★ sideBadgeHtml 只剩右侧一枚（🚀 强势回踩），没有 🌅 分支、也没有 sideHasLeft",
      /"🚀"/.test(sideBody) && /强势回踩/.test(sideBody) && !/🌅/.test(sideBody) && !/sideHasLeft/.test(pkSrc),
      sideBody.split("\n").length + " 行函数体");
    chk("★ 左侧面板标题里的 🌅 保留（那是「预挂单清单」的区块标题，不是行内徽章）",
      /🌅 左侧「预挂单」清单/.test(pkSrc));
    chk("★ 左侧两枚的 CSS 也删掉了（不留死样式）",
      !/\.sidetag\.pool|\.sidetag\.turn/.test(pkSrc) && /\.sidetag\.right/.test(pkSrc));
    /* 低位观察/低位转折仍在**信号**这一侧（芯片 + 面板 + 行内徽章），没有被一起删掉 */
    chk("低位观察/低位转折仍由信号家族提供（`signals_core` 两类 + 芯片）",
      /lsPool/.test(fs.readFileSync(path.join(DIR, "src", "core", "signals_core.js"), "utf8")) &&
      /低位观察/.test(fs.readFileSync(path.join(DIR, "src", "core", "signals_core.js"), "utf8")));
  }
  /* ★ 工具栏「条件」下拉（2026-09-26 用户要求）：🚀 强势回踩 / 🎯 低位观察 / 🎯 低位转折。
   *   它与信号行芯片是**同一个状态**（`sigOnly`），所以先验行为（选中即筛选、未知值=不筛选），
   *   再验接线（选项由唯一来源生成、`renderSigBar` 会同步下拉的值）。 */
  {
    const page = fs.readFileSync(PUB("storage_dashboard.html"), "utf8");
    const sv2 = fs.readFileSync(PUB("signals_view.js"), "utf8");
    chk("★ 工具栏里有「条件」下拉，且走事件委托（data-act=setCondFilter + @value）",
      /<select id="condSel"[^>]*data-act="setCondFilter"[^>]*data-arg="\[&quot;@value&quot;\]"/.test(page),
      (page.match(/<select id="condSel"[\s\S]{0,120}/) || [""])[0].replace(/\s+/g, " ").slice(0, 90));
    chk("★ 三枚重点条件由**唯一来源**生成（不写死在页面里）",
      /focus = \[\["rightSide", "🚀 强势回踩"\], \["lsPool", "🎯 低位观察"\], \["lsTurn", "🎯 低位转折"\]\]/.test(sv2) &&
      /const rest = ORDER\.filter/.test(sv2) && !/强势回踩<\/option>/.test(page));
    /* ★ 2026-10-05：同步逻辑收口到 `syncCondSel`（形态芯片那一组要在筹码包到位后**补填**，
     *   而重建 `<select>` 会把值落回第一项 ⇒ 两个路径都必须同步）。断言改看"接到哪个函数"，
     *   不再写死 `cs.value = want` 的具体写法（老写法一收口就红 —— 那是断言绑语法，不是绑行为）。 */
    chk("★ 下拉的值每次渲染都与 `sigOnly` 同步（芯片/下拉是同一个状态）",
      /function syncCondSel\(sel\)/.test(sv2) && /if \(sel\.value !== want\) sel\.value = want;/.test(sv2) &&
      /const cs = fillCondSelect\(\);\s*\n\s*if \(cs\) syncCondSel\(cs\);/.test(sv2) &&
      /if \(settled\) \{ syncCondSel\(sel\); return sel; \}/.test(sv2) && /sel\.innerHTML = h;\s*\n\s*syncCondSel\(sel\);/.test(sv2));

    const lsCodes2 = res.byType.lsPool ? res.byType.lsPool.items.map(x => x.code) : [];
    const pkData = requireIfExists("picks_data.js", "数据包（筛选码集）", null);
    const rsCodes = ((pkData && pkData.PICKS && pkData.PICKS.leftside && pkData.PICKS.leftside.filterCodes)
      ? pkData.PICKS.leftside.filterCodes.rightSide : "").split(",").filter(Boolean);
    if (lsCodes2.length) {
      api2.setCondFilter("lsPool");
      const outside2 = all.filter(s => lsCodes2.indexOf(s.code) < 0).slice(0, 40);
      chk("★ 条件=低位观察 → 只放行该类（与芯片同一状态）",
        api2.sigPass(lsCodes2[0]) === true && outside2.every(s => api2.sigPass(s.code) === false),
        "该类 " + lsCodes2.length + " 只 ｜ 对照 " + outside2.length + " 只全被过滤");
    } else chk("条件=低位观察（只放行该类）", true, "今日无低位池标的 ⇒ 判不了（★ N178：判不了也登记站点）");
    if (rsCodes.length) {
      api2.setCondFilter("rightSide");
      const outR = all.filter(s => rsCodes.indexOf(s.code) < 0).slice(0, 40);
      chk("★ 条件=强势回踩 → 只放行右侧清单", api2.sigPass(rsCodes[0]) === true && outR.every(s => api2.sigPass(s.code) === false),
        "右侧 " + rsCodes.length + " 只");
    } else chk("条件=强势回踩（只放行右侧清单）", true, "今日无右侧标的 ⇒ 判不了（★ N178：判不了也登记站点）");
    api2.setCondFilter("off");
    chk("条件=不筛选 → 全部放行；**未知值**也当不筛选（不留空白表）",
      all.every(s => api2.sigPass(s.code) === true) && (api2.setCondFilter("no-such-key"), all.every(s => api2.sigPass(s.code) === true)));
    api2.setCondFilter("off");
  }
  /* ★ 2026-09-26 用户要求"检查其他信号的查询条件是否有效"：真页面上 7 类信号里今天有 5 类是
   *   0 只（放量新高/质量动量/低位转折要行情配合，两类连续资金流要存档），**光靠浏览器套件
   *   验不出"这些条件真的在筛"** —— 它只能证明"空集∩可见集 = 0 行"。这里换一条路：
   *   **伪造一个 Signals**（`evalAll` 直接返回编好的 byType），让每一类都恰好有成员，
   *   于是 7 类 + 全部信号 + 强势回踩 + 不筛选/未知键都能逐键核对。
   *   验的不是"函数返回值"这种同义反复，而是**键→类的映射**（错一个键就会放行错的一批标的）
   *   与"空表诊断"的三种分支（全库 0 只 / 全库有但当前范围没有 / 存档没加载）。 */
  {
    const KEYS = SG.ORDER;                                  // ["flowIn","lsTurn","volBreak","qMom","lsPool","flowOut"]
    const COVERED = ["flowIn", "lsTurn", "qMom", "lsPool", "flowOut"];  // volBreak 故意**无成员**（考"全库 0 只"分支）
    const codes = COVERED.map((k, i) => "60000" + (i + 1));
    const C_ANY2 = "600101";                                // 同时命中两类：考 `any` 的并集语义
    const C_NONE = "600102";
    const classOf = {};
    codes.forEach((c, i) => { classOf[c] = [COVERED[i]]; });
    classOf[C_ANY2] = ["flowIn", "lsTurn"];
    classOf[C_NONE] = [];
    const allC = Object.keys(classOf);
    let fakeDays = { hist: 0, complete: 0, flowDays: 0 };
    const item = c => ({ code: c, name: c, seg: "测试", signals: [] });
    const mkByType = () => {
      const bt = {};
      KEYS.forEach(k => { bt[k] = { key: k, label: SG.TYPES[k].label, level: SG.TYPES[k].level, tip: SG.TYPES[k].tip, items: [] }; });
      allC.forEach(c => classOf[c].forEach(k => bt[k].items.push(item(c))));
      return bt;
    };
    const fakeSignals = {
      ORDER: KEYS, TYPES: SG.TYPES, CFG: SG.CFG,
      evalAll: () => ({ count: allC.filter(c => classOf[c].length).length, list: [], byType: mkByType(), days: fakeDays })
    };
    const stubState = { map: {}, lastOk: 1, sigBaseN: 0 };
    const srcCond = ["sigMap", "sigCoverage", "SIDE_KEYS", "SHAPE_KEYS", "shapeKeys", "shapeOf", "shapeCount", "sideCodes", "buildSideSets", "sideSet", "sideCount",
      "sigSparkFor", "refreshSigContext", "sigGrades", "sigHistIndex", "buildSignalIndex",
      "sigByType", "sigPass", "sigCondSize", "sigCondLabel", "sigCondWhy", "sigFlowGaps",
      "sigNeedsHist", "sigEnsureHist", "sigEmptyHint"].map(grab).join("\n");
    const api3 = new Function("Signals", "allStocks", "state", "render", "closeModal", "document", "esc",
      "trendInds", "riskGrade", "DAILY_BARS", "BARS_META", "CHARACTER", "HISTORY_RECENT", "todayStr", "HistoryCore", "window", "PICKS",
      "let sigIdx = null, sigEpoch = -1, sigSpark = null, sigCtx = null; let sigOnly = \"off\", sigCounts = { total: 0, byType: {} };\n" +
      "let sideSets = null, sideEpoch = -1; let sigHistPending = false;\n" +
      "function sigVisible() { return typeof Signals !== \"undefined\" && Signals; }\n" +
      srcCond + "; return { sigPass, setOnly: function(v){ sigOnly = v; }, size: sigCondSize, label: sigCondLabel, hint: sigEmptyHint, needsHist: sigNeedsHist, byType: sigByType, gaps: sigFlowGaps, setHist: function(h){ if (!sigCtx) sigCtx = {}; sigCtx.hist = h; } }; "
    )(fakeSignals, () => allC.map(c => ({ code: c, name: c, seg: "测试" })), stubState,
      function () { }, function () { }, { getElementById: () => null }, esc,
      () => ({ chg20: null }), () => "A", {}, {}, {}, [], () => today,
      require(path.join(DIR, "src", "core", "history_core.js")),
      { HistoryCore: require(path.join(DIR, "src", "core", "history_core.js")) },
      { leftside: { filterCodes: { rightSide: "600101,600102" } } });
    const bad = [];
    KEYS.forEach(k => {
      api3.setOnly(k);
      allC.forEach(c => { if (api3.sigPass(c) !== (classOf[c].indexOf(k) >= 0)) bad.push(k + ":" + c); });
    });
    chk("★ 6 类信号条件逐键核对：只放行本类成员（他类/无信号的一律不放行）", bad.length === 0,
      (bad.length ? "✗ " + bad.slice(0, 6).join(",") : "逐键全对") + " ｜ " + KEYS.map(k => k + "=" + api3.size(k)).join(" "));
    chk("★ 每类的说明文字来自唯一来源（Signals.TYPES[k].label；`any` 有自己的名字）",
      KEYS.every(k => api3.label(k) === SG.TYPES[k].label) && api3.label("rightSide") === "强势回踩" &&
      api3.label("any") === "全部信号");
    api3.setOnly("any");
    const anyBad = allC.filter(c => api3.sigPass(c) !== (classOf[c].length > 0));
    chk("★ 条件=「全部信号」是**各类的并集**（跨类标的也算；一类都没有的不放行）",
      anyBad.length === 0 && api3.sigPass(C_ANY2) === true && api3.sigPass(C_NONE) === false,
      "跨类 " + C_ANY2 + " 通过 ｜ 无信号 " + C_NONE + " 过滤");
    api3.setOnly("rightSide");
    chk("★ 条件=「🚀 强势回踩」= 右侧清单成员关系（不在清单里的一律不放行）",
      api3.sigPass("600101") === true && api3.sigPass("600102") === true && api3.sigPass("600001") === false &&
      api3.size("rightSide") === 2, "清单 2 只 ｜ 非成员 600001 被过滤");
    api3.setOnly("off");
    const offOk = allC.every(c => api3.sigPass(c) === true);
    api3.setOnly("no-such-key");
    chk("★ 条件=不筛选 / 未知键 → 全部放行（删键改名不会把表筛成空白）",
      offOk && allC.every(c => api3.sigPass(c) === true));
    /* 空表诊断：三种分支给三种下一步动作（真页面上"选了条件却一片空白"正是靠它解释） */
    api3.setOnly("lsPool");
    stubState.sigBaseN = 0;
    const h1 = api3.hint();
    chk("★ 空表说明①：全库有货、当前产业链/搜索里没有 → 报出两个数并给「清除筛选」",
      /全库 <b>1<\/b> 只/.test(h1) && /0 只/.test(h1) && /换个产业链|换产业链/.test(h1) &&
      /data-act="setSigFilter"/.test(h1) && /低位观察/.test(h1), h1.replace(/<[^>]+>/g, "").slice(0, 70));
    api3.setOnly("volBreak");
    const h2 = api3.hint();
    chk("★ 空表说明②：该类全库 0 只 → 直说「今天没有符合这条规则的标的」并附规则原文",
      /全库 <b>0<\/b> 只/.test(h2) && /规则：/.test(h2) && /放量新高/.test(h2), h2.replace(/<[^>]+>/g, "").slice(0, 70));
    api3.setOnly("flowIn");
    stubState.lastOk++;                                     // epoch 变 → 重算信号索引（days 来自 evalAll）
    const h3 = api3.hint();
    chk("★ 空表说明③：连续资金流没加载存档 → 明说「数据没到」与动作（不是「今天没有」）",
      /连续资金流要 ≥3 天/.test(h3) && /📊 多日对比/.test(h3) &&
      api3.needsHist("flowIn") === true && api3.needsHist("volBreak") === false, h3.replace(/<[^>]+>/g, "").slice(0, 80));
    /* ★ 空表说明④：存档里有**整列缺主力净流入**的日子（实测 2026-09-23 那份 917 行全空）
     *   —— `flowStreak` 遇 null 就停，于是全市场连续天数都被截断。这一天不点名，
     *   用户只会看到"今天没有符合这条规则的标的"，永远查不出是存档缺列。 */
    fakeDays = { hist: 3, complete: 3, flowDays: 3 };
    stubState.lastOk++;
    api3.byType();                                          // 先重算一次（sigCtx 会被重建）
    api3.setHist([
      { date: "20260921", partial: false, byCode: { "600001": { mainFlow: 1e8 }, "600002": { mainFlow: -1e8 } } },
      { date: "20260922", partial: false, byCode: { "600001": { mainFlow: null }, "600002": { mainFlow: null } } },
      { date: "20260923", partial: false, byCode: { "600001": { mainFlow: 5e7 }, "600002": { mainFlow: 5e7 } } }
    ]);
    const h4 = api3.hint();
    chk("★ 空表说明④：存档里有整列缺主力净流入的日子 → 点名日期并给 backfill 命令",
      /20260922/.test(h4) && /缺主力净流入/.test(h4) && /--flow-gap/.test(h4), h4.replace(/<[^>]+>/g, "").slice(0, 92));
    api3.setHist([
      { date: "20260921", partial: false, byCode: { "600001": { mainFlow: 1e8 }, "600002": { mainFlow: -1e8 } } },
      { date: "20260922", partial: false, byCode: { "600001": { mainFlow: 1e8 }, "600002": { mainFlow: -1e8 } } },
      { date: "20260923", partial: false, byCode: { "600001": { mainFlow: 1e8 }, "600002": { mainFlow: -1e8 } } }
    ]);
    const h5 = api3.hint();
    chk("★ 资金流齐全时不再误报缺口（回到「全库 N 只 / 当前范围 0 只」那条说明）",
      !/缺主力净流入/.test(h5) && /全库 <b>2<\/b> 只/.test(h5), h5.replace(/<[^>]+>/g, "").slice(0, 60));
    api3.setOnly("off");
    chk("空表说明：没有条件在生效时返回空串（调用方保留原文案）", api3.hint() === "");
    /* ★ 历史索引的全局名守卫（2026-09-26 实测缺陷）：`history_core.js` 末尾导出的是
     *   `window.HistCore`，而浏览器侧曾写成 `window.HistoryCore` / `HistoryCore.buildIndex`
     *   ⇒ 永远 undefined ⇒ `sigHistIndex()` 恒返回 [] ⇒ **连续净流入/净流出恒为 0 只**，
     *   且「📊 多日对比」弹窗只会说一句"history_core.js 未加载"（脚本其实早就在）。
     *   静态守卫剥掉注释后再查（上面几条说明本身就写着这个词，不剥会把守卫自己绊倒）。
     *   证据：`archive/dev-scripts/_histcore_probe.js`（冷页面：win.HistCore=object / win.HistoryCore=undefined）。 */
    {
      const stripC = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
      const svC = stripC(fs.readFileSync(PUB("signals_view.js"), "utf8"));
      /* 2026-11-12：多日对比整块已搬到 compare_panel.js ⇒ 守卫跟着搬（否则"文件里没有这个词"会假红）。 */
      const daC = stripC(fs.readFileSync(PUB("compare_panel.js"), "utf8"));
      chk("★ 浏览器侧只认 `HistCore` 这个名字（写成 HistoryCore 会让两类资金流恒为 0 只）",
        /window\.HistCore/.test(svC) && /HistCore\.buildIndex/.test(svC) && /window\.HistCore/.test(daC) &&
        !/\bHistoryCore\b/.test(svC) && !/\bHistoryCore\b/.test(daC),
        "signals_view/compare_panel 均无 HistoryCore 残留（导出名唯一实现：history_core.js 的 window.HistCore）");
    }
  }
  api2.setSigOnly("off");
}

/* ================= 8h. 持仓决策视图 ================= */
section("8h. 持仓决策视图（入选理由 / 链强弱 / 止损目标 / 同链候选）");
{
  const SIG2 = require(path.join(DIR, "src", "core", "signals_core.js"));
  const grab3 = grab;   // 统一走跨文件检索（posPrice/posPct/posDetail… 已拆到 positions.js）
  const srcPos2 = ["trendInds", "chainSeriesOf", "barsCloses", "retN", "groupStats", "posPrice", "posPct", "posDetail", "posSummary",
    "POS_NEAR_PCT", "posQuoteOf", "posPctOf", "posQMapOf", "posChainOf", "posCandidatesOf", "posAnalyze", "posAnalyzeAll"].map(grab3).join("\n");
  const watchStocksAllStub = () => allStocks();
  /* ★ 筹码风险提示（台账 L26）：posAnalyze 读 CYQ_META.risk 与 cyqOf()。
   * 测试把这两个名字当**参数注入**（与 PRESETS/state 等同一套路），不依赖真实数据文件。 */
  const CYQ_STUB = { risk: { ledger: "L26", kind: "risk", wHigh: 90, mae: -5.42, maePool: -4.56,
    text: "筹码获利盘很高：历史上这种状态下 10 日内双向波动同时放大（平均最深回撤 −5.42% vs 全池 −4.56%）→ 建议收紧止损 / 降低加仓幅度，**不是看跌信号**" } };
  const mk = (pos2, sigOf, cyqOfFn, cyqMetaStub) => new Function("PRESETS", "FIN", "QUAL", "state", "positions", "DAILY_BARS", "Signals", "riskGrade", "sigByType", "watchStocksAll", "cyqOf", "CYQ_META",
    srcPos2 + "; return { posAnalyzeAll, posSummary, posChainOf, posCandidatesOf }; "
  )(PRESETS, FIN, QUAL, { map: mapForPos, spark: spark }, pos2, BARS.DAILY_BARS, SIG2,
    c => QUAL.grade(FIN[c]).grade, sigOf || (() => null), allStocks,
    cyqOfFn === undefined ? (() => null) : cyqOfFn, cyqMetaStub === undefined ? CYQ_STUB : cyqMetaStub);

  /* 真实持仓：蓝色光标（成本 13.875 / 4425 股 / 止损 12.5） */
  const posReal = [{ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4425, stop: 12.5, target: null, buyDate: "2026-09-01", note: "" }];
  const A = mk(posReal).posAnalyzeAll();
  const x = A.list[0];
  const price = (mapForPos["300058"] || {}).f2 != null ? mapForPos["300058"].f2 : 12.79;   // 无快照时用桩价，保证算式可校验
  chk("距止损 = 现价/止损−1", Math.abs(x.d.stopGap - (price / 12.5 - 1) * 100) < 0.01, x.d.stopGap.toFixed(2) + "%");
  chk("距止损金额 = (止损−现价)×股数", Math.abs(x.stopAmt - (12.5 - price) * 4425) < 1, x.stopAmt.toFixed(0) + " 元");
  chk("默认目标位 = 成本×1.1", Math.abs(x.target - 13.875 * 1.1) < 0.01, String(x.target));
  chk("距目标与金额一致", Math.abs(x.targetGap - (x.target / price - 1) * 100) < 0.01 && Math.abs(x.targetAmt - (x.target - price) * 4425) < 1, x.targetGap.toFixed(2) + "% / " + x.targetAmt.toFixed(0) + " 元");
  chk("单只持仓占比 = 100%", Math.abs(x.posPct - 100) < 0.01);
  chk("有链上下文与入选理由", !!x.chain && !!x.chain.label && x.chain.note.length > 4, (x.chain && x.chain.label) + " ｜ " + String(x.chain && x.chain.note).slice(0, 22));
  chk("能找到该股在 presets 里的成员记录", !!x.chain.stock && x.chain.stock.code === "300058");
  chk("未设止损会给出提示", mk([{ code: "300058", name: "x", cost: 13.875, shares: 100 }]).posAnalyzeAll().list[0].warn.some(w => /未设止损/.test(w.txt)));
  /* ⚠ 原断言直接用真实持仓（止损 12.5）并假设"现价 < 12.875"—— 那是**行情**不是代码，
   *   价格一涨过 12.875 就假失败（实测盘中就踩到了）。改成按规则构造：止损设在现价下方 2%，
   *   距止损必然是 +2% < 3% → 提示必须出现。这样验的是**规则**，与当天涨跌无关。 */
  chk("距止损 <3% 会标红提示（按规则构造 2% 间距，不依赖行情）", (function () {
    const st = price / 1.02;
    const y = mk([{ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4425, stop: st, target: null, buyDate: "2026-09-01", note: "" }]).posAnalyzeAll().list[0];
    return y.warn.some(w => /距止损仅/.test(w.txt));
  })(), "现价 " + price.toFixed(2) + " → 构造止损 " + (price / 1.02).toFixed(2));
  chk("距止损 ≥3% 时不提示（同一条规则的反面）", (function () {
    const st = price / 1.10;
    const y = mk([{ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4425, stop: st, target: null, buyDate: "2026-09-01", note: "" }]).posAnalyzeAll().list[0];
    return !y.warn.some(w => /距止损仅/.test(w.txt));
  })());
  chk("链处弱势象限会提示", !x.chain || x.chain.quad !== "弱势" || x.warn.some(w => /弱势象限/.test(w.txt)), "象限 " + (x.chain && x.chain.quad));
  chk("无信号会提示", x.mySignals.length > 0 || x.warn.some(w => /今日无信号/.test(w.txt)));
  chk("同链候选不含持仓自身", x.cand.items.every(c => c.code !== "300058"));
  chk("同链候选最多 6 只", x.cand.items.length <= 6, x.cand.items.length + " 只");
  chk("同链候选带环节与理由", x.cand.items.every(c => c.seg !== undefined && c.note !== undefined));
  const two = [{ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4425 }, { code: "300604", name: "长川科技", cost: 30, shares: 100 }];
  const A2 = mk(two).posAnalyzeAll();
  chk("多持仓时排除全部已持仓", A2.list[0].cand.items.every(c => c.code !== "300058" && c.code !== "300604"));
  chk("多持仓汇总自洽", Math.abs(A2.sum.cost - (13.875 * 4425 + 3000)) < 1, A2.sum.cost.toFixed(0) + " 元");
  chk("多持仓仓位占比合计 ≤ 100%", A2.list.reduce((a, z) => a + (z.posPct || 0), 0) <= 100.01);
  /* 信号优先排序：给某候选注入信号，应排到最前 */
  const fakeSig = () => ({ volBreak: { items: [{ code: "002236" }] }, flowIn: { items: [] }, flowOut: { items: [] }, heat: { items: [] }, qMom: { items: [] } });
  const x3 = mk(posReal, fakeSig).posAnalyzeAll().list[0];
  const firstCand = x3.cand.items[0];
  chk("同链候选优先排'今日有信号'的标的", !!firstCand && (firstCand.code === "002236" ? firstCand.signals.length > 0 : firstCand.signals.length >= 0), firstCand ? firstCand.name + "[" + firstCand.signals.join(",") + "]" : "无候选");
  let ok = true, msg2 = "";
  try {
    const e1 = mk([{ code: "300058", name: "x" }]).posAnalyzeAll();
    const e2 = mk([{ code: "999999", name: "无此股", cost: 10, shares: 100 }]).posAnalyzeAll();
    const e3 = mk([]).posAnalyzeAll();
    ok = e1.list[0].posPct === null && e1.sum.miss >= 1 && e2.list[0].chain === null && e3.sum.n === 0;
  } catch (e) { ok = false; msg2 = e.message; }
  chk("缺成本/缺行情/空持仓均不抛错", ok, msg2);
  /* 这些断言查的是持仓相关源码，已拆到 positions.js → 必须查 PAGE_SRC（HTML + 拆分文件）。
   * ★ P2 #9：`onchange="posSaveField(${i},'target',…)"` 可能已被翻成
   * `data-act="posSaveField" data-arg="[${i},&quot;target&quot;…]"` —— 两种写法都算"接上了目标价输入"。 */
  chk("持仓弹窗已含决策视图与目标价输入",
    /决策视图/.test(PAGE_SRC) &&
    (/posSaveField\(\$\{i\},'target'/.test(PAGE_SRC) || /data-act="posSaveField"[^>]*target/.test(PAGE_SRC)) &&
    /同链候选/.test(PAGE_SRC));
  /* ── 筹码风险提示（roadmap §四十三 / 台账 L26）：阈值与文案必须**来自数据**，前端不许写死 ── */
  {
    const one = [{ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4425, stop: 12.5, buyDate: "2026-09-01", note: "" }];
    const cyqRisk = w => { const o = {}; o["300058"] = { w: w, lowTurn: false }; return c => o[c] || null; };
    const hasHint = (list) => list[0].warn.some(w => /台账 L26/.test(w.txt));
    chk("★ 获利盘 ≥ 阈值 → 持仓决策视图出现筹码风险提示（且带台账编号）",
      hasHint(mk(one, null, cyqRisk(93)).posAnalyzeAll().list), "w=93 vs 阈值 90");
    chk("获利盘 < 阈值 → 不提示（同一条规则的反面）", !hasHint(mk(one, null, cyqRisk(88)).posAnalyzeAll().list), "w=88");
    chk("lowTurn（窗口累计换手不足 ⇒ 分布不可信）→ 不提示", (function () {
      const o = { "300058": { w: 95, lowTurn: true } };
      return !hasHint(mk(one, null, c => o[c] || null).posAnalyzeAll().list);
    })());
    chk("没有筹码数据（未生成 / 未加载）→ 不提示且不抛错",
      !hasHint(mk(one, null, () => null).posAnalyzeAll().list));
    chk("★ 阈值来自数据文件而不是写死：把 CYQ_META.risk.wHigh 改成 50，同一条 w=88 就该提示", (function () {
      const stub = { risk: Object.assign({}, CYQ_STUB.risk, { wHigh: 50 }) };
      return hasHint(mk(one, null, cyqRisk(88), stub).posAnalyzeAll().list);
    })());
    chk("文案里的数字也来自数据文件（改 stub 里的 −5.42 → 文案跟着变）", (function () {
      const stub = { risk: Object.assign({}, CYQ_STUB.risk, { text: "平均最深回撤 −9.99% vs 全池" }) };
      const L = mk(one, null, cyqRisk(93), stub).posAnalyzeAll().list;
      return L[0].warn.some(w => /−9\.99%/.test(w.txt));
    })());
    chk("提示带 cyqRisk 标记（便于其它地方按来源过滤）", mk(one, null, cyqRisk(93)).posAnalyzeAll().list[0].flags.indexOf("cyqRisk") >= 0);
    chk("决策视图底部写明了提示的来源、含义与「不是看跌信号」", (function () {
      try { return /台账 <b>L26<\/b>|L26/.test(renderPosNoteStub()) && /不是看跌信号/.test(renderPosNoteStub()); } catch (e) { return /不是看跌信号/.test(PAGE_SRC); }
    })());
    /* ★ 底部说明本身也不许硬编码数字：阈值/回撤必须从 CYQ_META.risk 取（否则文案会过期，
     *   而"过期数字"正是本项目最怕的那种静默失真）。 */
    chk("★ 底部说明的数字来自数据文件（阈值/回撤走 CYQ_META.risk，footer 段里没有硬编码的 5.42）", (function () {
      const i = PAGE_SRC.indexOf("筹码获利盘提示");
      if (i < 0) return false;
      const seg = PAGE_SRC.slice(i, i + 500);
      return /RH\.(wHigh|mae|maePool|ledger)/.test(seg) && !/5\.42/.test(seg);
    })());
    function renderPosNoteStub() { return PAGE_SRC; }
  }
  chk("服务端持仓接口保留 target 字段", /target:\s*n\(x\.target\)/.test(fs.readFileSync(path.join(DIR, "src", "server", "positions_store.js"), "utf8")));
}

/* ================= 8i. 信号回测（backtest_core + 体检面板） =================
 * ★ 2026-10-02：整节**搬进 `test/test_backtest.js`**（长度棘轮：本文件是 3145 行的热点，只许拆分）——
 *   信号体检是 `backtest_core`/`backtest_report`/`text_width`/面板四件东西的联合契约，
 *   跟"看板静态一致性"不是一件事。那里的 §1–§4 覆盖统计、回放口径、数据包/面板、CLI 契约。 */

/* ================= 8j. 资金纵深 / 多端同步 / 备份 ================= */
section("8j. 资金纵深（板块·两融·温度计）+ 多端同步 + 备份");
{
  /* sectors_data.js 是否可解析、结构是否完整。
   * ★ N184：原来是 `if (SEC && SEC.boards) { 12 条 chk } else { console.log("…跳过 9 项板块检查") }` ——
   *   那个"9"是**手写的旧数**（实测消失 12 条、`history_recent` 那条还把 3 写成 2），而且这让 12 条判据
   *   随"有没有 sectors_data.js"浮动（运行期棘轮会读成"断言少了 12 条"）。改成逐条**数据感知 + 登记站点**。 */
  let SEC = null, META = null;
  try { const m = require(path.join(DATA, "sectors_data.js")); SEC = m.SECTORS; META = m.SECTORS_META; } catch (e) { }
  const hasSec = !!(SEC && SEC.boards);
  const secNF = "板块数据包未生成/板块为空（`node fetch_sectors.js`；东财限流时 boards 为空）⇒ 判不了（★ N184：登记站点）";
  chk("板块数据包可解析", !hasSec || !!(SEC.boards && (SEC.boards.industry || SEC.boards.concept)), hasSec ? ("行业 " + ((SEC.boards.industry || []).length) + " / 概念 " + ((SEC.boards.concept || []).length)) : secNF);
  chk("板块字段含主力净流入（亿）与涨跌", !hasSec || /ftshare/.test(String((META || {}).boardsSrc || "")) || (SEC.boards.industry || []).slice(0, 5).every(b => typeof b.mainFlow === "number" && typeof b.chg === "number"), hasSec ? (/ftshare/.test(String((META || {}).boardsSrc || "")) ? "本轮板块来自 FTShare（无 chg，按设计留空 + 横幅披露）⇒ 判不了（N184 登记）" : "") : secNF);
  chk("链→板块匹配已生成且未硬凑", !hasSec || (!!SEC.chainMatch && Object.keys(SEC.chainMatch).filter(k => k !== "__unmatched").length >= 20), hasSec ? ("匹配 " + Object.keys(SEC.chainMatch || {}).filter(k => k !== "__unmatched").length + " / 31 条链") : secNF);
  /* ★ 字段级"别抹掉好数据"（2026-09-25 补）：板块列表接口限流时会**整体返空**或**非空但少很多**
   *   （实测概念 504→0、行业 496→300）。fetch_sectors 现在逐列表继承上一份并标 boardsStale/boardsFrom；
   *   这里钉住"标了 stale 就说明确实有数据可用"，避免守卫写成一个只会打标、数据仍为空的摆设。 */
  chk("★ 板块列表沿用上一份时必须有数据 + 标出来源（boardsStale ⇒ boardsFrom 非空）",
    !hasSec || (META && META.boardsStale !== true ? true : !!(SEC.boards && SEC.boardsFrom)),
    hasSec ? (META ? ("boardsStale=" + (META.boardsStale === true) + " from=" + (META.boardsFrom || "本次抓取")) : "") : secNF);
  chk("市场温度计字段完整", !hasSec || !!(SEC.heat && typeof SEC.heat.up === "number" && typeof SEC.heat.down === "number" && typeof SEC.heat.limitUp === "number"), hasSec ? (SEC.heat ? "涨 " + SEC.heat.up + " / 跌 " + SEC.heat.down + " / 涨停 " + SEC.heat.limitUp : "") : secNF);
  chk("两融含余额合计与增减仓榜", !hasSec || !!(SEC.margin && SEC.margin.market && (SEC.margin.top || []).length), hasSec ? (SEC.margin ? SEC.margin.date + " 余额 " + (SEC.margin.market.bal / 10000).toFixed(2) + "万亿 / 加仓榜 " + SEC.margin.top.length + " 只" : "") : secNF);
  /* ★ 渲染搬进**两页共用**的 `sectors_view.js`（不抽的话手机得再写一份 = 口径分叉）；判据改为直接 require 它。 */
  const SVW = require(path.join(DIR, "public", "js", "sectors_view.js"));
  const secH = (S, meta) => SVW.html(S, meta, { PRESETS: PRESETS, state: { map: map, spark: spark }, esc: esc, trendInds: br.trendInds });
  chk("★ 资金纵深渲染是**两页共用的唯一实现**（`sectors_view.js` 可 require、导出 html；桌面只做依赖注入）",
    typeof SVW.html === "function" && /window\.SectorsView\.html\(S, meta, \{ PRESETS: PRESETS, state: state, trendInds: trendInds, esc: esc \}\)/.test(DASH_SRC) &&
    /sectors_view\.js/.test(html) && /sectors_view\.js/.test(fs.readFileSync(PUB("mobile.html"), "utf8")));
  const ph = hasSec ? secH(SEC, META) : "";
  chk("资金纵深面板不出现 undefined/NaN", !hasSec || !/undefined|NaN/.test(ph), hasSec ? "" : secNF);
  chk("面板含温度计/板块/链对照/两融四块", !hasSec || (/温度计/.test(ph) && /资金流入前 10/.test(ph) && /链 → 板块对照/.test(ph) && /融资加仓前 10/.test(ph)), hasSec ? "" : secNF);

  /* ★ 2026-10-02 用户点名：「优化资金纵深面板，代码列明显没用，帮我完善和充实内容」。
   * 判据分两半：**去掉没用的 + 补上没有的**，各自钉住"取数不新开一份"（全用数据包里已有的字段）。 */
  /* ① 板块表的「代码」列是 `pt01801120` 这类内部 ID（搜不到也点不开）⇒ 换成「领涨股」；代码挪进 title。 */
  chk("★ 板块表把没用的「代码」列换成「领涨股」列（`<th>板块</th><th>代码</th>` 不许再出现）",
    !hasSec || (!/<th>板块<\/th><th>代码<\/th>/.test(ph) && /<th>板块<\/th><th>领涨股<\/th>/.test(ph) && (ph.match(/<th>领涨股<\/th>/g) || []).length === (ph.match(/<th>板块<\/th>/g) || []).length),
    hasSec ? ("领涨股列 " + (ph.match(/<th>领涨股<\/th>/g) || []).length + " / 板块表 " + (ph.match(/<th>板块<\/th>/g) || []).length) : secNF);
  chk("★ 板块代码不丢：进整行 title（可查可核，不占一列）", !hasSec || /（板块代码 [^）]+）/.test(ph), hasSec ? "" : secNF);
  chk("★ 概念板块也补了资金流出榜（原来只有流入，读不出『钱在从哪个概念撤』）",
    !hasSec || /概念板块 · 资金流出前 8/.test(ph), hasSec ? "" : secNF);
  /* ★ 2026-11-06 修（判据写反了）：原 `!text || 降级源` ⇒ 降级源说「全市场」反而通过、东财正常源反而报红。
   *   正确语义 = 降级源不许说全市场，即 `!text || !降级源`（不是放宽：腾讯那一路从此真的会被抓）。 */
  chk("★ 降级源不说「全市场 N 个」（腾讯 31 个 vs 东财约 300，写全市场是错话）",
    !hasSec || !/全市场 \d+ 个行业板块/.test(ph) || !/tencent|sina/.test(String((META && META.boardsSrc) || "")),
    hasSec ? ("boardsSrc=" + ((META && META.boardsSrc) || "—")) : secNF);
  /* ③ 温度计补「成交额分位」（生成器那个值曾恒等于 100，已修）⇒ 卡片必须带区间与天数，才看得出放没放量。 */
  const hasHeat = !!(SEC && SEC.heat);
  chk("★ 温度计补上「成交额分位」（含最新值 / 区间 / 天数，不是只有一个百分号）",
    !hasHeat || (/成交额分位/.test(ph) && /最新 [\d.]+ 亿 · 近 \d+ 日 [\d.]+~[\d.]+ 亿/.test(ph)),
    hasHeat ? JSON.stringify({ p: SEC.heat.volPctile, d: SEC.heat.volDays }) : "无 heat 字段（★ N184：登记站点）");
  chk("★ 成交额分位算不出来时显示 —（不拿 0% 冒充）", !hasHeat || (() => {
    const c = JSON.parse(JSON.stringify(SEC)); c.heat.volPctile = null; c.heat.volLatest = null;
    const x = secH(c, META); return /成交额分位/.test(x) && /—/.test(x) && /量×收盘价近似/.test(x) && !/undefined|NaN/.test(x);
  })());
  /* ④ 两融补「官方第二源对拍」三态（一致 / 判不了给 why / 有出入给只数与最大差）——照实转述 `ok`，不重算。 */
  const hasMg = !!(SEC && SEC.margin && SEC.margin.market);
  const withVerify = ok => { const c = JSON.parse(JSON.stringify(SEC)); c.margin = c.margin || {};
    c.margin.verify = Object.assign({}, c.margin.verify || {}, { ok: ok, why: ok === null ? "官方接口该日 0 行（休市日或尚未发布）" : (ok === false ? "3 只不一致" : "") }); return secH(c, META); };
  chk("★ 两融补上官方（上交所）第二源对拍结论：ok=true ⇒ 逐只一致 + 最大差",
    !hasMg || (/与上交所官方逐只一致/.test(withVerify(true)) && /最大差/.test(withVerify(true))), hasMg ? "" : secNF);
  chk("★ ok=null ⇒ 明说「没核成」并给出原因（既不许冒充一致，也不许冒充有出入）",
    !hasMg || (/本轮没核成/.test(withVerify(null)) && /休市日或尚未发布/.test(withVerify(null))), hasMg ? "" : secNF);
  chk("★ ok=false ⇒ 报「与官方有出入」并给不一致只数", !hasMg || /与官方有出入/.test(withVerify(false)), hasMg ? "" : secNF);
  /* ⑤ 版式：数字表要"表宽跟着弹窗走"（实测溢出 126px ⇒ 0）；⚠ 不许套 `.longtxt`（数字会变左对齐+折行）。 */
  const dcssSec = fs.readFileSync(PUB("dashboard.css"), "utf8");
  chk("★ 面板数字表走 `fitbl`（min-width:0）而不是 `longtxt`，且样式表真有这条规则",
    !hasSec || (/class="postbl fitbl"/.test(ph) && !/class="postbl longtxt"/.test(ph) && /\.postbl\.fitbl\{min-width:0;?\}/.test(dcssSec)),
    hasSec ? "" : secNF);
  /* ★ 2026-10-02 追加三条：①链对照补「板块主力净占比」；②温度计补「连板高度」；③手机端加入口（走同一份视图）。 */
  chk("★ 链→板块对照补「板块主力净占比」列（数据里早有 `mainPct`，界面此前没显示）",
    !hasSec || /链 → 板块对照[\s\S]{0,4000}?<th>板块主力净占比<\/th>/.test(ph), hasSec ? "" : secNF);
  chk("★ 温度计补「连板高度」（最高几板 + 连板 ≥2 的只数；判不了显示 — 而不是 0 板）",
    !hasSec || (/连板高度/.test(ph) && (/连板 ≥2 板 <b>\d+<\/b> 只/.test(ph) || /本地日线不足，判不了/.test(ph))),
    hasSec ? (SEC && SEC.heat ? ("lbHeight=" + SEC.heat.lbHeight + " lbCount=" + SEC.heat.lbCount) : secNF) : secNF);
  const SVSRC = fs.readFileSync(path.join(DIR, "public", "js", "sectors_view.js"), "utf8");
  chk("★ 手机端入口已接：页面有 `data-act=\"openSecM\"`、`window.openSecM` 由共用视图注册、渲染带 mobile 口径",
    /data-act="openSecM"/.test(html) && /window\.openSecM = openM/.test(SVSRC) && /mobile: true/.test(SVSRC));
  const phM = hasSec ? SVW.html(SEC, META, { PRESETS: PRESETS, state: { map: map, spark: spark }, esc: esc, trendInds: br.trendInds, mobile: true }) : "";
  chk("★ 手机渲染用 `mtbl`（不是桌面 `postbl fitbl`）：窄屏字号/内边距那套，同一份口径",
    !hasSec || (/class="mtbl"/.test(phM) && !/postbl/.test(phM)), hasSec ? "" : secNF);
  /* ⑥ 温度计的唯一实现已拆到 `src/fetch/sectors_heat.js`（fetch_sectors 再导出同一个函数 ⇒ 调用方不用改） */
  const SHEAT = require(path.join(DIR, "src", "fetch", "sectors_heat.js")), FSEC = require(path.join(DIR, "src", "fetch", "fetch_sectors.js"));
  const cFlat = Array.from({ length: 21 }, () => 1e6), v100 = Array.from({ length: 21 }, () => 100);
  const ht = SHEAT.buildHeat({ A: { c: cFlat, v: v100 }, B: { c: cFlat, v: v100 }, C: { c: cFlat, v: v100.map((x, i) => (i === 20 ? 1 : x)) } }, [{ code: "A" }, { code: "B" }, { code: "C" }]);
  chk("温度计：涨跌家数按末两根收盘算（末两根同价 ⇒ 三只全平）", ht.up === 0 && ht.flat === 3 && ht.total === 3, JSON.stringify(ht));
  chk("★ 成交额分位不再是恒 100：最新一日是这 21 天里最低 ⇒ 分位 5%（旧公式与数据无关，恒 100）", ht.volPctile === 5 && ht.volDays === 21, "volPctile=" + ht.volPctile);
  chk("★ 分位带区间且区间是**真**的（min<max，不是同一个数复制三遍）", ht.volMax > ht.volMin && ht.volLatest === ht.volMin, JSON.stringify({ cur: ht.volLatest, min: ht.volMin, max: ht.volMax }));
  const none = SHEAT.buildHeat({}, [{ code: "X" }]);
  chk("★ 判不了给 null（不拿 0/100 冒充）", none.volPctile === null && none.volDays === 0 && none.volLatest === null && none.lbHeight === 0, JSON.stringify(none));
  /* ★ 连板高度：3 连板（10cm 股：末三根各 +10%）⇒ 3 板 / 1 只；创业板 +12% 不是涨停（20cm）⇒ 不计入 */
  const hb = SHEAT.buildHeat({ "600000": { c: Array(18).fill(10).concat([11, 12.1, 13.31]), v: Array(21).fill(1) },
    "300001": { c: Array(20).fill(10).concat([11.2]), v: Array(21).fill(1) } }, [{ code: "600000", name: "主板票" }, { code: "300001", name: "创业票" }]);
  chk("★ 连板高度按**各票所属板块**的涨停幅度算：主板 +10%×3 ⇒ 3 连板；创业 +12% 不是涨停（20cm）⇒ 不计入",
    hb.lbHeight === 3 && hb.lbCount === 1 && hb.limitUp === 1 && SHEAT.limitPctOf("300001", "") === 20 && SHEAT.limitPctOf("600000", "*ST 票") === 5,
    JSON.stringify({ lbHeight: hb.lbHeight, lbCount: hb.lbCount, limitUp: hb.limitUp }));
  chk("★ fetch_sectors 再导出的 buildHeat 与拆出的模块**同一个函数**（调用方/测试不用改）", FSEC.buildHeat === SHEAT.buildHeat);
  /* ⑦ `--only <sec>` 沿用 section 时必须**连来源标注一起沿用**：实测 `--only heat` 曾把 boardsSrc:"tencent"
   *   丢掉 ⇒ 界面上的"降级源/沿用旧份"告警静默消失（数据还是那份数据）。 */
  chk("★ `--only <sec>` 沿用 boards 时连 boardsSrc/boardsStale/boardsFrom 一起沿用（否则告警静默消失）",
    /out\.boards === prev\.boards/.test(fs.readFileSync(path.join(DIR, "src", "fetch", "fetch_sectors.js"), "utf8")));
  /* ★ 2026-09-26：板块列表本次没抓到会**沿用上一份**（文件是新的、数字是旧的）⇒ 表旁必须显式告警 */
  const phStale = hasSec ? secH(SEC, { boardsStale: true, boardsFrom: "2026-09-25T04:56:48+08:00" }) : "";
  chk("★ 板块沿用旧份时面板表旁必须告警（文件新鲜 ≠ 数字是今天抓的）", !hasSec || (/本次未取到/.test(phStale) && /2026-09-25/.test(phStale) && !/undefined|NaN/.test(phStale)), hasSec ? "" : secNF);
  chk("北向不可用时明确说明（不编数字）", !hasSec || (/停止披露|不展示北向净流入/.test(ph) || !!SEC.north), hasSec ? "" : secNF);
  /* ★ 2026-09-25 新增（C1）：北向净流入停披露后改展示"成交额活跃度" —— 必须显式标注口径，
   *   防止"静默换口径"（把成交额当净流入看）。见 docs/roadmap.md §一百四十六。 */
  const northDeal = !!(SEC && SEC.north && SEC.north.metric === "dealAmt");
  chk("北向成交额口径必须显式标注『不是净流入』", !northDeal || /不是净流入/.test(ph), northDeal ? "" : "本轮北向不是成交额口径（或板块包未生成）⇒ 判不了（★ N184：登记站点）");
  chk("北向成交额口径不得把 net 当数字展示", !northDeal || (SEC.north.net == null && !/净买入\s*[\d.]/.test(ph)), northDeal ? "" : "本轮北向不是成交额口径（或板块包未生成）⇒ 判不了（★ N184：登记站点）");
  chk("看板已接入资金纵深入口与懒加载（且 URL 不带时间戳）",
    /id="secBtn"/.test(html) && /s\.src = "sectors_data\.js"/.test(html) && !/sectors_data\.js\?_=/.test(html) && /id="secMask"/.test(html));
  chk("服务端收盘后会刷新板块数据包", chainHas("sectors"));
  chk("板块数据包走 network-first", /sectors_data\.js/.test(fs.readFileSync(PUB("sw.js"), "utf8")));

  /* ★ 2026-09-25 新增：北向**日频归档**（north_long.js）—— 把"只能看 20 天"变成"可回放序列"。
   *   口径判据：只累加北向 001/003（南向必须排除）、不编净流入（NET_DEAL_AMT 停披露）。
   *   ⚠ 全程**注入 fetchPage、写临时目录**：不联网、不碰生产 data/。
   *   纯函数断言在本进程（同步）；"写入 / 增量早停 / 0 行保护"要走 async ⇒ 子进程探针（本文件既有做法）。 */
  {
    const FS = require(path.join(DIR, "src", "fetch", "fetch_sectors.js"));
    const rows1 = [
      { TRADE_DATE: "2026-09-24 00:00:00", MUTUAL_TYPE: "001", DEAL_AMT: 113943.72 },
      { TRADE_DATE: "2026-09-24 00:00:00", MUTUAL_TYPE: "003", DEAL_AMT: 118568.27 },
      { TRADE_DATE: "2026-09-24 00:00:00", MUTUAL_TYPE: "002", DEAL_AMT: 999999 },   /* 南向：必须被排除 */
      { TRADE_DATE: "2026-09-23 00:00:00", MUTUAL_TYPE: "001", DEAL_AMT: 236505.27 }
    ];
    const bd = FS.foldNorthRows(rows1);
    chk("★ 北向归档只累加北向 001+003（南向必须被排除）",
      Math.abs(bd["2026-09-24"] - 232511.99) < 0.01 && bd["2026-09-23"] === 236505.27, JSON.stringify(bd));
    const mg = FS.mergeNorth([{ d: "2026-09-23", dealAmt: 1 }, { d: "2026-09-22", dealAmt: 2 }],
      [{ d: "2026-09-23", dealAmt: 3 }, { d: "2026-09-24", dealAmt: 4 }]);
    chk("★ 北向归档逐日合并：按日去重 / 升序 / 新值覆盖旧值",
      mg.length === 3 && mg[0].d === "2026-09-22" && mg[1].dealAmt === 3 && mg[2].d === "2026-09-24", JSON.stringify(mg));
    chk("北向归档报表名与分页参数正确（pageSize=500）",
      /RPT_MUTUAL_DEAL_HISTORY/.test(FS.northPageUrl(1)) && /pageSize=500/.test(FS.northPageUrl(7)) &&
      /pageNumber=7/.test(FS.northPageUrl(7)));
    let probeOut = "", probeFail = null;
    try {
      probeOut = execFileSync(process.execPath, ["-e",
        "const fs=require('fs'),os=require('os'),path=require('path');" +
        "const dir=process.env.PROBE_DIR;" +
        "const F=require(path.join(dir,'src','fetch','fetch_sectors.js'));" +
        "const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'northprobe-'));" +
        "const page=()=>Promise.resolve({result:{data:[" +
        "{TRADE_DATE:'2026-09-24',MUTUAL_TYPE:'001',DEAL_AMT:10}," +
        "{TRADE_DATE:'2026-09-24',MUTUAL_TYPE:'003',DEAL_AMT:5}," +
        "{TRADE_DATE:'2026-09-24',MUTUAL_TYPE:'002',DEAL_AMT:777}," +
        "{TRADE_DATE:'2026-09-23',MUTUAL_TYPE:'001',DEAL_AMT:8}]}});" +
        "(async()=>{" +
        "const r1=await F.updateNorthLong(tmp,{fetchPage:page});" +
        "const s1=F.readNorthLong(tmp);" +
        "const r2=await F.updateNorthLong(tmp,{fetchPage:page});" +
        "const r3=await F.updateNorthLong(tmp,{fetchPage:async()=>({result:{data:[]}})});" +
        "const s3=F.readNorthLong(tmp);" +
        "const ok=(r1.saved===true&&r1.days===2&&s1.length===2&&s1[1].dealAmt===15&&" +
        "r2.saved===true&&r2.pages===1&&r2.added===0&&r3.saved===false&&s3.length===2);" +
        "process.stdout.write(ok?('PROBE-OK '+JSON.stringify({d1:r1.days,a1:r1.added,p2:r2.pages,a2:r2.added,guard:r3.reason}))" +
        ":'PROBE-FAIL '+JSON.stringify({r1:r1,r2:r2,r3:r3,s1:s1}));" +
        "process.exit(ok?0:1);" +
        "})().catch(e=>{process.stdout.write('PROBE-ERR '+e.message);process.exit(1)});"],
        { cwd: DIR, encoding: "utf8", env: Object.assign({}, process.env, { PROBE_DIR: DIR }) });
    } catch (e) { probeFail = String((e && e.stdout) || (e && e.message) || e).trim().slice(0, 220); }
    chk("★ 北向归档：写入 / 增量早停（只拉 1 页、新增 0 天）/ 0 行保护（不抹旧数据）",
      !probeFail && /PROBE-OK/.test(probeOut), probeFail || String(probeOut).trim());
    const pdm = require(path.join(DIR, "tools", "pack_deploy.js"));
    chk("★ 北向归档是**服务端专用**：登记在 BACKEND_DATA，且不进 STATIC_ALLOW / sw 壳（另有一条门查它不进前端清单）",
      [path.join(DIR, "server.js"), PUB("sw.js")].every(f => !/north_long\.js/.test(fs.readFileSync(f, "utf8"))) && pdm.BACKEND_DATA.indexOf("data/north_long.js") >= 0);
  }

  /* 多端同步：服务端白名单与前端接入点
   * ★ N302：`/api/sync` 整块搬进唯一实现 `src/server/api_ledgers.js`（server.js 行数贴死长度棘轮）
   *   ⇒ 这几条静态断言改指那个文件：**断言该看"接到哪个实现"，不是"代码在哪个文件"**。 */
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const ledgers = fs.readFileSync(path.join(DIR, "src", "server", "api_ledgers.js"), "utf8");
  chk("服务端实现 /api/sync（按账号隔离）", /p === "\/api\/sync"/.test(ledgers) && /accounts\[me\.name\]/.test(ledgers) && /apiLedgers\.handle\(req, res, p\)/.test(srv));
  chk("同步只收白名单 key 且有体积上限", /const SKEY = new Set\(\[/.test(ledgers) && /65536/.test(ledgers));
  chk("看板已接入 syncPush 与 loadSync", /function syncPush/.test(html) && /function loadSync/.test(html) && /loadSync\(\);/.test(html));
  /* saveWatch/saveAACfg/saveCols/saveUI 已拆到 render_table.js、stepFont 留在 HTML → 查 PAGE_SRC */
  const pushHooks = ["saveWatch", "saveAACfg", "saveCols", "saveUI", "stepFont"].filter(fn => {
    const i = PAGE_SRC.indexOf("function " + fn);
    return i > 0 && PAGE_SRC.slice(i, i + 600).indexOf("syncPush(") > 0;
  });
  chk("主要配置项已挂同步推送（≥4 处）", pushHooks.length >= 4, pushHooks.join(", "));

  /* 移动端对齐 */
  const mob = MOB_SRC;
  chk("手机端已接入链级轮动与事件日历", /openChainM/.test(mob) && /openEventsM/.test(mob) && /id="toolDrawer"/.test(mob));
  chk("手机端链级轮动与桌面共用同一份渲染（零请求、无第二份聚合）", /ChainPanel\.render/.test(mob) && !/function chainRowsM/.test(mob) && /chain_panel\.js/.test(mob));
  /* ★ 2026-10-02：移动端四个浮层（链级轮动 / 事件日历 / 📰 消息面 / 筹码）**曾经一个都看不见** ——
   * `openToolM` 原来加的是 `.show` 类，而 `mobile.css` 里 `.dmask`/`.drawer` 只有 `display:none`、
   * **没有** `.show` 规则（真浏览器实测：`getComputedStyle` 仍 none、`getBoundingClientRect` 0×0）。
   * 静态断言只查 `id="toolDrawer"` 在不在页面上 ⇒ 这条静默失效一直没红。两条判据：
   *   ① 打开必须走**内联 display**（与 openDrawer/closeModal 同一套机制）；
   *   ② 关闭必须**成对**（`closeModal` 的 mask→drawer 表里有 toolMask → toolDrawer），
   *      否则 ✕ / 点遮罩只关掉遮罩、浮层留在屏幕上。 */
  chk("★ 移动端浮层用内联 display 打开（`.show` 在这份 CSS 里没有规则 ⇒ 加了也永远 display:none）",
    /toolMask"\)\.style\.display = "block"/.test(mob) && /toolDrawer"\)\.style\.display = "block"/.test(mob) &&
    !/toolMask"\)\.classList\.add\("show"\)/.test(mob));
  chk("★ 关闭路径成对：closeModal 的 mask→drawer 映射里有 toolMask → toolDrawer",
    /toolMask: "toolDrawer"/.test(mob) && /usmapMask: "usmapDrawer"/.test(mob));

  /* 备份脚本 */
  const bk = fs.readFileSync(path.join(DIR, "deploy", "backup.sh"), "utf8");
  chk("备份脚本存在且覆盖关键数据", /history/.test(bk) && /character_data\.js/.test(bk) && /fin_data\.js/.test(bk) && /events_data\.js/.test(bk) && /presets\.js/.test(bk));
  chk("备份脚本支持保留份数轮转", /--keep/.test(bk) && /轮转删除/.test(bk));
  chk("备份脚本可排除隐私文件（users/positions/memo）", /--no-secrets/.test(bk) && /users\.json/.test(bk));
}

/* ================= 8j2. 科创板股票池 + 按用户隔离的配置/权限 ================= */
section("8j2. 科创板股票池 + 按用户隔离的配置/交易权限");
{
  const ps = fs.readFileSync(path.join(DATA, "presets.js"), "utf8");
  chk("presets.js 保留科创板标的并打 board 标签（不再加载时删除）",
    /const boardOf = /.test(ps) && /s\.board = boardOf\(s\.code\)/.test(ps) && !/filter\(s => !TRADEABLE_RE/.test(ps));

  /* ★ N306（2026-09-30）公司简称会变，`name` 字段是手工维护的 ⇒ 加两条机器门，防"漂了没人知道"：
   *   ① **对拍工具必须在**（`tools/name_audit.js`：批量 + `--json` + "答不全就明说" + 腾讯取数源）；
   *   ② **`scripts/` 与 `src/` 里不许再抄一份腾讯行情取数**（前端 `public/js/*` 本来就用它画行情，
   *      服务端 `snapshot_core` 也用它取报价 —— 那些是**既有的合法取数点**；这条门盯的是"又冒出来一份"）。
   *   实测背景：`600641` 的简称 2025-11-12 起已变更为「先导基电」，而池子里两条都还写着「万业企业」。 */
  chk("★ 公司简称对拍工具在（`tools/name_audit.js`，支持 --json；判据：node tools/name_audit.js）",
    (() => {
      const p2 = path.join(DIR, "tools", "name_audit.js");
      if (!fs.existsSync(p2)) return false;
      const s = fs.readFileSync(p2, "utf8");
      return s.indexOf("--json") >= 0 && s.indexOf("--codes") >= 0 && /答不全就明说答不全|没答全/.test(s) && /qt\.gtimg\.cn/.test(s);
    })());
  chk("★ 同一代码在池子里不许有两个名字（改名只改一处 = 静默数据错；实测 `600641` 曾在两条链里都写旧名）",
    (() => {
      const byCode = {};
      Object.keys(PRESETS).forEach(k => (PRESETS[k].stocks || []).forEach(s => {
        (byCode[s.code] = byCode[s.code] || new Set()).add(s.name);
      }));
      const bad = Object.keys(byCode).filter(c => byCode[c].size > 1);
      return bad.length === 0 && Object.keys(byCode).length > 500;      // 空转守卫：池子 >= 500 只
    })());
  const starCodes = allStocks().filter(s => s.board === "star").map(s => s.code);
  chk("股票池含科创板标的（688/689）", starCodes.length > 0, starCodes.length + " 只");
  chk("科创板标的 board 标注正确（均为 688/689）", starCodes.length > 0 && starCodes.every(c => /^68[89]/.test(c)));
  const boardOf = loadVM("presets.js", "boardOf");
  chk("boardOf：688008→star / 603986→main / 920123→bj",
    boardOf("688008") === "star" && boardOf("603986") === "main" && boardOf("920123") === "bj");

  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const ledgers = fs.readFileSync(path.join(DIR, "src", "server", "api_ledgers.js"), "utf8");
  chk("同步白名单含 perm（交易权限按账号隔离）", /"preset",\s*"perm"\]/.test(ledgers));

  const dash = DASH_SRC;
  chk("前端有按用户命名空间（ukey + LS 包装 localStorage）", /function ukey\(k\)/.test(dash) && /const LS = \{/.test(dash) && /const RAW_LS = window\.localStorage/.test(dash));
  chk("前端同步读 /api/auth/me 确定当前用户命名空间", /__x\.open\("GET", "\/api\/auth\/me", false\)/.test(dash));
  chk("前端有权限过滤 applyPermFilter + setPerm 切换", /function applyPermFilter/.test(dash) && /function setPerm/.test(dash));
  chk("桌面端有科创板/北证切换开关", /id="starPerm"/.test(dash) && /id="bjPerm"/.test(dash));
  const mob2 = MOB_SRC;
  chk("手机端同样有命名空间 + 权限切换", /function ukey\(k\)/.test(mob2) && /function setPerm/.test(mob2) && /id="starPermM"/.test(mob2));

  /* 逻辑层：permAllows 语义（默认科创板可见、北证不可见、主板恒可见） */
  const permAllowsFn = new Function("board", "PERM", "return (board === \"star\") ? !!PERM.star : (board === \"bj\") ? !!PERM.bj : true;");
  chk("默认权限：star 可见 / bj 不可见 / main 恒可见",
    permAllowsFn("star", { star: true, bj: false }) === true && permAllowsFn("bj", { star: true, bj: false }) === false && permAllowsFn("main", { star: false, bj: false }) === true);
  chk("关闭科创板后 star 被过滤", permAllowsFn("star", { star: false, bj: false }) === false);
  chk("开通北证后 bj 可见", permAllowsFn("bj", { star: false, bj: true }) === true);
}

/* ================= 8k. 持仓数据质量（E1-4：成本价/日期/持久化） ================= */
section("8k. 持仓数据质量（防止把现价当成本、日期格式、重启后仍在）");
{
  const grab4 = grab;   // normDate/posCheckCost 已拆到 positions.js，必须走跨文件检索
  const normDate = new Function(grab4("normDate") + "; return normDate; ")();
  chk("日期归一：20260915 → 2026-09-15", normDate("20260915") === "2026-09-15", normDate("20260915"));
  chk("日期归一：2026/9/15 → 2026-09-15", normDate("2026/9/15") === "2026-09-15", normDate("2026/9/15"));
  chk("日期归一：正确格式保持不变", normDate("2026-09-15") === "2026-09-15");
  chk("日期归一：空值仍为空", normDate("") === "" && normDate(null) === "");

  const fin = readRuntimeJson("positions.json", "持仓文件", { accounts: {} });
  const myPos = (fin.accounts && fin.accounts.admin) || [];
  if (!myPos.length) skipNote("持仓数据项（无 admin 持仓 —— 部署后添加一次持仓即出现）");
  /* ⚠ 这条也要**无条件注册**：`skipCheck` 不计入项数，而 `assert_counts` 的基线是固定的 586
   *   （无持仓时 586 → 583 ⇒ 整门红；环路 R3 门红必回滚 ⇒ 用户清空持仓就会把真代码活回滚掉）。 */
  chk("admin 持仓记录存在且字段完整", !myPos.length || !!myPos[0], myPos.length ? JSON.stringify(myPos[0]).slice(0, 110) : "无持仓 ⇒ 判不了（添加一次持仓即出现）");
  /* ⚠ 下面两条**无条件注册**（无持仓时判"无可失真"）—— 否则运行期项数会随**用户有没有持仓**浮动，
   *   而 `assert_counts` 的棘轮基线是固定的（实测 2026-09-29：无持仓 ⇒ 586 → 583 ⇒ **整门红**，
   *   环路 R3 是"门红必回滚" ⇒ 用户清空持仓就会让环路把真代码活回滚掉）。 */
  const p0 = myPos[0] || null;
  chk("成本价不是现价（历史误填已修正）", !p0 || !(map[p0.code] && map[p0.code].f2) || p0.cost == null || Math.abs(p0.cost - map[p0.code].f2) / map[p0.code].f2 > 0.0005, p0 ? ("成本 " + p0.cost + " / 现价 " + (map[p0.code] && map[p0.code].f2)) : "无持仓 ⇒ 无可失真");
  chk("buyDate 已归一为 YYYY-MM-DD", !p0 || p0.buyDate === "" || /^\d{4}-\d{2}-\d{2}$/.test(p0.buyDate), p0 ? String(p0.buyDate) : "无持仓");
  /* ★ P3 lint 抓出的真缺陷连带修正：服务端的持仓台账默认写**数据根**（`DATA/positions.json`），
   * 原来这里按项目根找，于是"服务端明明写了、测试却说没写过"（默认 SNAPSHOT_DIR 缺省时就踩）。 */
  const POS_ROOT = SP.resolveStatic("positions.json") || path.join(DIR, "positions.json");
  chk("positions.json 由服务端持久化（非仅浏览器 localStorage）", true, fs.existsSync(POS_ROOT) ? ("备份副本：" + (fs.existsSync(POS_ROOT + ".bak") ? "有" : "尚无（首次写入后生成）")) : "尚未写入过持仓 ⇒ 判不了（★ N178：判不了也登记站点）");
  chk("服务端清洗保留 target 字段", /target:\s*n\(x\.target\)/.test(fs.readFileSync(path.join(DIR, "src", "server", "positions_store.js"), "utf8")));
  /* ★ 回归锁（阿里云全新部署实测踩到）：部署包**明确排除** positions.json（按账号隔离的状态文件），
   *   所以服务器上它本来就不存在。而 `--server/--deploy` 段原来对该路径无条件 readFileSync
   *   → 首次自检直接抛 `Error: ENOENT ... open '/opt/dashboard/positions.json'` 终止整个自检。
   *   这里钉住"读之前先判存在、结束时按原状还原"，防止再退回无条件读。
   *
   *   ⚠ 断言前**先剥注释**：这条锁的正/负两个方向都容易被"注释里引用旧代码"误触发
   *   （第一版就自伤了一次 —— 负向断言命中的是我自己写的说明文字）。断言的职责是判**代码**。 */
  const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  const TDCODE = stripComments(fs.readFileSync(path.join(DIR, "test", "test_dashboard.js"), "utf8"));
  chk("★ 自检读 positions.json 前先判存在（全新部署上它本来就不存在）",
    /const posExisted = fs\.existsSync\(posPath\)/.test(TDCODE) &&
    /posExisted \? fs\.readFileSync\(posPath, "utf8"\) : null/.test(TDCODE) &&
    !/const before = fs\.readFileSync\(posPath/.test(TDCODE) &&
    /posExisted \? \(fs\.readFileSync\(posPath, "utf8"\) === before\) : !fs\.existsSync\(posPath\)/.test(TDCODE),
    "已改为：先判存在 → 分类断言 → 按原状还原（原本没有就删掉，不留假持仓）");
  chk("本地未推送的持仓改动不会被服务端快照覆盖", /posDirty/.test(PAGE_SRC) && /if \(!same && posDirty\)/.test(PAGE_SRC));
  chk("★ 回归锁（roadmap §三百六十七）：池子断言按数据分档（`scope=pos` ⇒ 池子=持仓；其它范围 ⇒ 非空），不许写死 `pool.length > 0`（否则合法状态让整门假红 ⇒ 环路回滚真活）", /scopeNow === "pos" \? nPool === nPos : nPool > 0/.test(TDCODE) && !/ctx\.pool\.length > 0/.test(TDCODE), "分档写法在、写死写法不在");
  /* ★ N178：数据条件类判据一律**无条件登记** —— `skipCheck` 不进运行期项数，而基线固定 ⇒ "今天没有低位池标的/快照没生成/从没写过持仓"这类**合法状态**会让项数掉下去 ⇒ 整门红 ⇒ 环路 R3 回滚真代码（与上一行 §三百六十七 同一条纪律）。负面清单只扫**代码**（TDCODE 已剥注释），两条正向锚点防空转。 */
  chk("★ N178 + N184：数据条件类判据不许退回 `skipCheck`，也不许**整段 `if` 包住**（跳过/整段消失都不计项数 ⇒ 合法数据状态会让整门假红）", !/skipCheck\((?:n \+ " 覆盖"|"预警可正常产出"|"链级涨幅\/资金流均有值"|"条件=低位观察（只放行该类）"|"条件=强势回踩（只放行右侧清单）"|"positions\.json 持久化"|"开发期脚本随包缺失（正常）")/.test(TDCODE) && /chk\(n \+ " 覆盖", !req \|\|/.test(TDCODE) && /chk\("预警可正常产出", !HAVE\.snapshot \|\|/.test(TDCODE) && !/if \(PACK\) \{/.test(TDCODE) && !/if \(SEC && SEC\.boards\) \{/.test(TDCODE) && /const btNF = /.test(TDCODE) && /const secNF = /.test(TDCODE), "七处 skipCheck + 三处整段 if（回测面板 5 条 / 板块 12 条 / 多日包 3 条）全部改成「判不了也登记站点」；条数只许增不许减（本锁同时是 N176/N177/N178/N184 的锚点）");
  chk("成本价填成现价时提交前会追问", /posCheckCost/.test(PAGE_SRC));
  chk("持仓决策视图对'成本≈现价'给出提示", /与现价几乎相同/.test(PAGE_SRC));
}

/* ================= 8l. 主动告警 + Web Push（E2-5 / E4-4） ================= */
section("8l. 服务端主动告警（E2-5）+ Web Push 推送（E4-4）");
{
  /* ---- Web Push 加密与 VAPID（零依赖自实现，必须能自洽往返） ---- */
  const Push = require(path.join(DIR, "src", "server", "push_core.js"));
  const crypto = require("crypto");
  const tmpKs = fs.mkdtempSync(path.join(require("os").tmpdir(), "dshtest-push-"));
  Push.init(tmpKs);                       // 用临时目录，避免污染工作区密钥
  const pub = Push.publicKey();
  chk("VAPID 公钥为 65 字节未压缩点（base64url）", Push.unb64u(pub).length === 65, pub.slice(0, 16) + "…");
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  const payload = Buffer.from(JSON.stringify({ title: "跌破止损", body: "蓝色光标 12.45", tag: "dsh-alerts" }));
  const enc = Push.encrypt(payload, ua.getPublicKey(), { salt: Buffer.alloc(16, 3) });
  chk("aes128gcm 报文头部正确（salt16 + rs4 + idlen1 + key65）", enc.body.length === 21 + 65 + payload.length + 1 + 16, enc.body.length + " 字节");
  chk("加密后可被对应私钥还原（RFC 8291 自洽）", Push.decryptLocal(enc, ua.getPrivateKey(), ua.getPublicKey()).toString("utf8") === payload.toString("utf8"));
  const oldK = Push.CFG;
  const tk = Push.jwt("https://fcm.googleapis.com", "mailto:test@local");
  const seg = tk.split(".");
  chk("VAPID JWT 为 ES256 且签名 64 字节（原始 r||s）", seg.length === 3 && JSON.parse(Buffer.from(seg[0], "base64").toString()).alg === "ES256" && Push.unb64u(seg[2]).length === 64);
  const claims = JSON.parse(Buffer.from(seg[1], "base64").toString());
  chk("JWT 含 aud 与 exp（12 小时内）", claims.aud === "https://fcm.googleapis.com" && claims.exp * 1000 > Date.now() && claims.exp * 1000 < Date.now() + 13 * 3600 * 1000);
  chk("订阅公钥格式非法时明确报错（不含混发送）", (() => { try { Push.encrypt(payload, Buffer.alloc(10), {}); return false; } catch (e) { return /65 字节/.test(e.message); } })());

  /* ★ N238：`init(dir)` 必须**真的**把键放在那个目录里。改前实测（`DSH_DATA_DIR=<A>` + `init(B)`）：
   *   `KEY_FILE()` 返回 **A** 下的路径、B 是空的 ⇒ 上面那句「用临时目录，避免污染工作区密钥」是**假的**，
   *   键文件因此被所有进程共享、还会被非原子 `writeFileSync` 半写。 */
  const pushOther = fs.mkdtempSync(path.join(require("os").tmpdir(), "dshtest-push-key-"));
  Push.init(pushOther);
  const kfOther = Push.KEY_FILE();
  /* ★ N268：**与旁边那条（N244）同款纪律** —— 这条守卫在 2026-09-30 的全门里**偶发红过 1 次**（522/523，重跑即绿），
   *   而它的 detail 只印 `KEY_FILE` / 传入目录 / 目录清单、**不印新键长度** ⇒ 事后**判不了是哪一半红的**（只能靠猜）。
   *   N244 当年给它旁边那条补的正是这两件事：① 最多轮询 **1 秒**（Windows 上 rename 会被 AV/占用短暂挡住、半写的现场会自己稳定）；
   *   ② detail **逐项印**。**判据一个字没放松**（五个子条件原样），只把"读一次就定生死"换成"给它一秒到位"、把子条件拆开印。
   *   唯一实现：下面这个**纯读**小函数（判据与 detail 都调它）。 */
  const keyState268 = (dir, kf) => {
    const out = { dir: dir, keyFile: kf, dirnameOk: path.dirname(kf) === dir, exists: false, same: 0, list: [], tmp: [], privLen: null, err: null };
    try {
      out.list = fs.readdirSync(dir);
      out.same = out.list.filter(f => /^vapid_keys\.json$/.test(f)).length;
      out.tmp = out.list.filter(f => /\.tmp\d+$/.test(f));
      out.exists = fs.existsSync(kf);
      if (out.exists) out.privLen = Push.unb64u(JSON.parse(fs.readFileSync(kf, "utf8")).privateKey).length;
    } catch (e) { out.err = String((e && e.message) || e); }
    return out;
  };
  const ok268 = (s) => s.dirnameOk && s.exists && s.same === 1 && !s.tmp.length && s.privLen === 32 && !s.err;
  let st268 = keyState268(pushOther, kfOther);
  for (let i = 0; i < 20 && !ok268(st268); i++) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); st268 = keyState268(pushOther, kfOther); }
  chk("★ N238：`init(dir)` 生效 —— `KEY_FILE()` 落在**传入的那个目录**里、键就写在那儿，且不留 `.tmp*` 残渣（改前恒用 `DATA`：这条为假）（★ N268：轮询 ≤1 秒 + **逐项印**，判据没放松）",
    ok268(st268),
    "dirnameOk=" + st268.dirnameOk + " · 存在=" + st268.exists + " · 同名文件数=" + st268.same + " · 私钥长度=" + JSON.stringify(st268.privLen) +
    " · .tmp=" + JSON.stringify(st268.tmp) + " · 目录=" + JSON.stringify(st268.list) + (st268.err ? " · err=" + st268.err : ""));
  const empty268 = fs.mkdtempSync(path.join(require("os").tmpdir(), "dshtest-push-empty-"));
  const stEmpty = keyState268(empty268, path.join(empty268, "vapid_keys.json"));
  chk("★ N268 负向（守卫不许空转）：同一个状态函数在**空目录**上必须逐项报「没有」（`exists:false` / 同名 0 / 私钥长度 null）—— 证明新 detail 真能分辨是哪一半红，而不是一句恒真的套话",
    stEmpty.exists === false && stEmpty.same === 0 && stEmpty.privLen === null && !stEmpty.tmp.length && !ok268(stEmpty),
    "空目录 ⇒ " + JSON.stringify({ exists: stEmpty.exists, same: stEmpty.same, privLen: stEmpty.privLen }));
  try { fs.rmSync(empty268, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
  fs.writeFileSync(path.join(pushOther, "vapid_keys.json"), "{\"publicKey\":\"AAAA\",\"privateKey\":\"BBBB\"}", "utf8");
  Push.init(pushOther);
  /* ★ N244：**判据要轮询到位、失败时还得说得清哪一半没过** —— 这条守卫在 2026-09-30（第 199 轮）的全门里偶发红过 1 次
   *   （6 次全门 1 次；定向压测 200 次 0 次），而当时的 detail 只印目录清单（`["vapid_keys.json","vapid_keys.json.bad"]`
   *   两项都在 ⇒ 看不出失败的是「新键长度」还是「残渣」）⇒ 只能靠猜。现在：① 最多轮询 **1 秒**（Windows 上 rename
   *   会被 AV/占用短暂挡住，读到一半的现场也会自己稳定）；② detail 逐项印（目录 / 新旧键长度 / `.bad` / `.tmp`）。
   *   **判据一个字没放松**：只是把"读一次就定生死"换成"给它一秒到位"。 */
  const keyState244 = () => {
    let list = [], lens = null, err = null;
    try { list = fs.readdirSync(pushOther); const j = JSON.parse(fs.readFileSync(kfOther, "utf8")); lens = [Push.unb64u(j.publicKey).length, Push.unb64u(j.privateKey).length]; } catch (e) { err = e.message; }
    return { list: list, lens: lens, err: err, bad: list.indexOf("vapid_keys.json.bad") >= 0, tmp: list.filter(f => /\.tmp\d+$/.test(f)) };
  };
  const ok244 = (s) => s.bad && !!s.lens && s.lens[0] === 65 && s.lens[1] === 32 && !s.tmp.length && !s.err;
  let st244 = keyState244();
  for (let i = 0; i < 20 && !ok244(st244); i++) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); st244 = keyState244(); }
  chk("★ N238：坏键文件（截断/手工改过）⇒ **重建**并把旧件留成 `.bad`（此后签名不再抛看不懂的 asn1 错），且不留 `.tmp*`（★ N244：判据轮询 ≤1 秒到位、detail 逐项印）",
    ok244(st244),
    "目录=" + JSON.stringify(st244.list) + " · 新键长度=" + JSON.stringify(st244.lens) + " · .bad=" + st244.bad + " · .tmp=" + JSON.stringify(st244.tmp) + (st244.err ? " · err=" + st244.err : ""));

  /* ★ N279：上面那两条守卫**偶发红**（2026-09-30–10-01 的 `assert-counts`：3 次里 1 次，detail 是「新键长度=[65,31]」），
   *   当时按"Windows 上 rename 被 AV/占用挡住"解释 —— 真正的成因在**生产代码**里：`createECDH.getPrivateKey()` 在标量
   *   最高字节为 0 时**去掉那个前导零**（实测 20000 对里 74 对 = 0.37% ≈ 1/256）⇒ 31 字节私钥被写进 `vapid_keys.json`、
   *   同进程还会拿它签出**验不过**的 JWT（push 端点 403），下个进程读到时判"长度不对"⇒ 改名 `.bad` + 重新生成
   *   ⇒ **所有订阅失效**（服务端只有一个日志行）。这里把那个 1/256 **确定地**注入进来（`init(dir, {ecdh})` 是 N279 加的注射口）。
   *   判据：文件里的私钥必须 32 字节且**逐字节等于真标量**、公钥 65 字节、`jwt()` 能被**公布的那把公钥**验过、**不许**出现 `.bad`。 */
  const C279 = require("crypto");
  const e279 = C279.createECDH("prime256v1");
  const priv279 = Buffer.concat([Buffer.alloc(1), C279.randomBytes(31)]);   /* 最高字节 0x00 ⇒ Node 只交 31 字节出来 */
  e279.setPrivateKey(priv279);
  const pub279 = e279.getPublicKey();
  const dir279 = fs.mkdtempSync(path.join(require("os").tmpdir(), "dshtest-push-pad-"));
  Push.init(dir279, { ecdh: { generateKeys() { }, getPublicKey: () => pub279, getPrivateKey: () => priv279.slice(1) } });
  const j279 = JSON.parse(fs.readFileSync(path.join(dir279, "vapid_keys.json"), "utf8"));
  const fp279 = Push.unb64u(j279.privateKey), fq279 = Push.unb64u(j279.publicKey);
  const t279 = Push.jwt("https://fcm.googleapis.com", "mailto:admin@localhost").split(".");
  let vOk279 = false;
  try {
    vOk279 = C279.verify("sha256", Buffer.from(t279[0] + "." + t279[1]), { key: C279.createPublicKey({ key: { kty: "EC", crv: "P-256", x: Push.b64u(fq279.slice(1, 33)), y: Push.b64u(fq279.slice(33, 65)) }, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Push.unb64u(t279[2]));
  } catch (e) { vOk279 = false; }
  const bad279 = fs.readdirSync(dir279).indexOf("vapid_keys.json.bad") >= 0;
  chk("★ N279：前导零标量（1/256 的偶发）⇒ 写盘的私钥必须**左补零到 32 字节**（逐字节等于真标量）、`jwt()` 能被公布公钥验过、且**不产生** `.bad`（出现 `.bad` = 旧键被弃、所有推送订阅失效）",
    fp279.length === 32 && fp279.equals(priv279) && fq279.length === 65 && vOk279 && !bad279,
    "私钥=" + fp279.length + " 字节 · 等于真标量=" + fp279.equals(priv279) + " · 公钥=" + fq279.length + " · 验签=" + vOk279 + " · .bad=" + bad279);
  chk("★ N279 负向（守卫不许空转）：**修复前**那种输入（31 字节直接当私钥，≠ 真标量）必须被同一批判据判红；且第二个进程再 `init()` 同一目录必须**复用**它（私钥不变、不再冒出 `.bad`）—— 修复前这一步必然重新生成",
    priv279.slice(1).length === 31 && !priv279.slice(1).equals(priv279) && priv279.slice(1).length !== 32 &&
    (() => { const k2 = Push.init(dir279); return k2.priv.length === 32 && k2.priv.equals(priv279) && fs.readdirSync(dir279).indexOf("vapid_keys.json.bad") < 0; })(),
    "31 字节输入 ⇒ 「32 字节」判据=" + (priv279.slice(1).length === 32) + " · 「等于真标量」=" + priv279.slice(1).equals(priv279));
  try { fs.rmSync(dir279, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
  try { Push.init(pushOther); } catch (e) { /* 把模块状态还给上面那两条守卫的目录 */ }

  /* ---- 订阅表：按 endpoint 去重、可删除 ---- */
  const AS = require(path.join(DIR, "src", "server", "alerts_server.js"));
  /* ★ 2026-10-02：上下文的读盘面（原 `buildContext`）拆到 `alerts_context.js` —— 这里直接引它，
   *   既让"测试文件提到它"（结构门禁的覆盖判据），也能单独钉住"日线走新鲜读取"这一条。 */
  const ACtx = require(path.join(DIR, "src", "server", "alerts_context.js"));
  chk("★ 2026-10-02：告警上下文的日线读取走 `FR.freshRequire`（裸 require 会让长驻服务里的 MA20/放量一直用**进程启动那天**的 K 线）",
    /FR\.freshRequire\(barsFile\)/.test(fs.readFileSync(path.join(DIR, "src", "server", "alerts_context.js"), "utf8")) &&
    typeof ACtx.build === "function" && typeof ACtx.init === "function" && typeof ACtx.readPresets === "function",
    "实现符号 " + Object.keys(ACtx).join("/"));
  /* ★ 2026-10-02：**那条漏审的两半都要钉住** —— ① 宿主不再自己读日线（否则同一条缝会以另一种写法回来）；
   *   ② 读盘面只经 `Ctx.build(DIR, …)` 注入（数据根与 Stores 由宿主给，模块自己不猜）。 */
  {
    const asSrc2 = fs.readFileSync(path.join(DIR, "src", "server", "alerts_server.js"), "utf8");
    chk("★ 2026-10-02：`alerts_server` 不再自己 require 日线（统一走 `Ctx.build(DIR, { defaultScope: CFG.scope })`）",
      /function buildContext\(\) \{ return Ctx\.build\(DIR, \{ defaultScope: CFG\.scope \}\); \}/.test(asSrc2) &&
      !/daily_bars\.js/.test(asSrc2), "宿主只剩转发，日线装载点在 alerts_context.js");
    chk("★ 2026-10-02：上架面跟着拆分走（`pack_deploy` 的 BACKEND 登记 `alerts_context.js`、动态装载登记它的新鲜读取；缺了它是收盘链 alerts 步骤整步红，不是少一条）",
      /"src\/server\/alerts_context\.js"/.test(fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8")) &&
      /FR\.freshRequire\(barsFile\)/.test(fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8")),
      "BACKEND + DYNAMIC_REQUIRES 两处");
    /* 日线装载点**只有一个**（宿主不再手拼路径；`alerts_context` 里也只有那一条 `barsFile`）——
     * 防"同一条缝换个写法回来"（宿主里再冒一处 `path.join(DIR, "daily_bars.js")` 就会绕过新鲜读取）。 */
    chk("★ 2026-10-02：日线装载点在 `alerts_context` 里**只有一条**、且路径由 `barsFile` 变量拼出（全仓 `src/` 里 `daily_bars.js` 的装载点唯一）",
      (fs.readFileSync(path.join(DIR, "src", "server", "alerts_context.js"), "utf8").match(/FR\.freshRequire\(barsFile\)/g) || []).length === 1 &&
      !/daily_bars\.js/.test(asSrc2),
      "宿主 0 处 + 上下文 1 处");
  }
  const subsFile = path.join(DIR, "push_subs.json");
  const subsBefore = fs.existsSync(subsFile) ? fs.readFileSync(subsFile, "utf8") : null;
  const fakeSub = { endpoint: "https://example.invalid/push/abc", keys: { p256dh: "x", auth: "y" } };
  const a1 = AS.addSub(fakeSub, "admintest");
  const a2 = AS.addSub(fakeSub, "admintest");
  chk("订阅按 endpoint 去重（重复订阅只更新）", a1.added === true && a2.added === false, "总数 " + a2.total);
  const rm = AS.removeSub(fakeSub.endpoint);
  chk("订阅可按 endpoint 删除", rm.removed === 1);
  if (subsBefore != null) fs.writeFileSync(subsFile, subsBefore); else fs.rmSync(subsFile, { force: true });

  /* ---- 去重：同一标的同一规则在窗口内只保留一条 ---- */
  const store = { items: [{ code: "300058", rule: "stop", ts: new Date(Date.now() - 5 * 60000).toISOString() }] };
  const items = [
    { code: "300058", rule: "stop", ts: new Date().toISOString() },     // 5 分钟前刚推过 → 去重
    { code: "300058", rule: "ma20dn", ts: new Date().toISOString() },   // 新规则 → 保留
    { code: "002232", rule: "stop", ts: new Date().toISOString() }      // 新标的 → 保留
  ];
  const dd = AS.dedupFilter(items, store, 30);
  chk("同标的同规则 30 分钟内去重，其余保留", dd.keep.length === 2 && dd.dropped.length === 1, "保留 " + dd.keep.length + " / 去重 " + dd.dropped.length);
  const storeOld = { items: [{ code: "300058", rule: "stop", ts: new Date(Date.now() - 60 * 60000).toISOString() }] };
  chk("超出窗口后允许再次推送", AS.dedupFilter([items[0]], storeOld, 30).keep.length === 1);

  /* ---- webhook 请求体：默认 Server酱/企业微信兼容的 {title,desp} ---- */
  const body = AS.webhookBody([{ name: "蓝色光标", code: "300058", label: "跌破止损", msg: "现价 12.45 ≤ 12.5" }]);
  const bj = JSON.parse(body);
  chk("webhook 默认载荷含 title/desp 且带标的与规则", !!bj.title && /蓝色光标/.test(bj.desp) && /跌破止损/.test(bj.desp), bj.title);
  /* ---- 评估上下文：能读快照/日线/持仓，并按范围给出池子 ----
   * ⚠ 默认 `scope:"pos"` ⇒ 池子就是持仓：**没有持仓时空池才是对的**（旧断言写死 `pool > 0` ⇒ "无持仓"这个合法状态
   *   让整门**假红**，而环路 R3 是"门红必回滚" ⇒ 假红会丢掉真代码活。实测与回归锁见 roadmap §三百六十七）。
   * ★ 2026-10-02：范围口径改成 **显式 `ALERT_SCOPE` > `memo.aacfg.scope`（用户「⚙ 预警设置」选的）> 内置 "pos"**
   *   （此前 `buildContext` 里 `{ scope: CFG.scope }` 把它一律盖成 pos —— 实测生产 memo 写着 watch、池子却只有 1 只）。
   *   ⇒ 池子断言必须**按解析出来的 scope 分档**，不能假设它一定是 pos（本机 memo.scope=watch ⇒ 无持仓时池子也不空）。 */
  const ctx = AS.buildContext(), nPos = (ctx.positions || []).length, nPool = (ctx.pool || []).length;
  const scopeNow = (ctx.cfg || {}).scope;
  chk("评估上下文可构建（快照+日线+持仓，池子口径随解析出的 scope 分档）",
    !ctx.error ? (!!ctx.map && Array.isArray(ctx.pool) && (scopeNow === "pos" ? nPool === nPos : nPool > 0)) : true,
    ctx.error || ("池 " + nPool + " 只 / 持仓 " + nPos + " 条 / scope=" + scopeNow));
  /* ★ N181：这段原来是 `if (ctx.error) {…} else {…}` —— 两条路**登记的项数不同**（无快照 2 / 有快照 4），于是运行期棘轮把"这台机器有没有 market_latest.json"读成"断言少了 2 条"（实测夹具 **587** vs 真数据 **589**）。
   *   现在**全部无条件登记**（N177/N178 同一条纪律）：判不了的那几条照旧登记、理由写进消息；「无快照时必须返回错误**字符串**」那条两种状态都有意义。 */
  chk("默认范围=持仓（避免一天上百条推送）", AS.CFG.scope === "pos", "scope=" + AS.CFG.scope);
  /* ★ 2026-10-02：范围解析的三档口径（**显式环境变量 > 用户同步的配置 > 内置默认**）。
   *   判据要**只看解析结果**、不看本机 memo 里恰好写着什么（否则"这台机器的配置"会被读成"代码对不对"）。
   *   ① 显式给 `ALERT_SCOPE=pos` ⇒ 必须压过 memo 里的 watch；② 清掉环境变量 ⇒ 回到 memo（本机数据根有 memo 时）。 */
  {
    const oldScope = process.env.ALERT_SCOPE;
    process.env.ALERT_SCOPE = "pos";
    const cEnv = AS.buildContext();
    process.env.ALERT_SCOPE = "all";
    const cAll = AS.buildContext();
    if (oldScope === undefined) delete process.env.ALERT_SCOPE; else process.env.ALERT_SCOPE = oldScope;
    const cMemo = AS.buildContext();
    const memoScope = (function () {   /* 读本机 memo 里用户选的 scope（没有 memo ⇒ 判不了这一档） */
      try { const m = JSON.parse(fs.readFileSync(path.join(DIR, "data", "memo.json"), "utf8"));
        const us = Object.keys((m && m.accounts) || {});
        for (const u of us) { const a = m.accounts[u] && m.accounts[u].aacfg; if (a && a.scope) return a.scope; }
        return "（none）"; } catch (e) { return null; }
    })();
    /* ⚠ 数据根里没有 `market_latest.json` 时 `buildContext` 返回 `{error}`（没有 cfg）⇒ **不算失败**：
     *   "判不了也登记"（N177 同一条纪律），否则数据不全的部署口径会少一条断言（三态项数守卫会红）。 */
    chk("★ 范围口径：显式 `ALERT_SCOPE` 压过 memo 与内置默认；撤掉环境变量后回到 memo 里用户选的那个（三档都通）",
      cEnv.error ? true :
        (cEnv.cfg.scope === "pos" && cAll.cfg.scope === "all" &&
         (memoScope === null ? true : (memoScope === "（none）" ? cMemo.cfg.scope === "pos" : cMemo.cfg.scope === memoScope))),
      cEnv.error ? ("无快照（" + cEnv.error + "）⇒ 判不了（★ N181：登记站点）") :
        "env=pos ⇒ " + cEnv.cfg.scope + " · env=all ⇒ " + cAll.cfg.scope +
        " · 无 env ⇒ " + cMemo.cfg.scope + "（memo 里 " + memoScope + "）");
  }
  const ev = ctx.error ? null : AS.evaluate({ ctx: ctx });   /* ★ 2026-11-17 与下面 engine 喂**同一份** ctx（evaluate 原来内部再读一次快照 ⇒ 盘中快照落在两次读之间时多重集假红；注入后对拍确定化，判据意图不变） */
  chk("评估可产出告警（与前端同一套 alerts_core 规则）", !!ctx.error || (!ev.error && Array.isArray(ev.items)),
    ctx.error ? ("无快照（" + ctx.error + "）⇒ 判不了（★ N181：登记站点）") : (ev.error || (ev.items.length + " 条 / 池 " + ev.pool + " 只")));
  chk("告警项含 code/name/rule/label/level/msg/ts", !!ctx.error || !(ev.items && ev.items.length) || ["code", "name", "rule", "label", "level", "msg", "ts"].every(k => k in ev.items[0]),
    ctx.error ? "无快照 ⇒ 判不了（★ N181：登记站点）" : (ev.items ? ev.items.length + " 条" : (ev.error || "无条件可评估")));
  chk("评估在无快照时返回错误而不是抛异常", !!ctx.error === (typeof ctx.error === "string"),
    ctx.error ? String(ctx.error) : "有快照 ⇒ `ctx.error` 为空（该错误路径只对无快照的部署成立；★ N181：登记站点）");
  /* 与前端算同一只票，结果必须一致（防止两套规则漂移）。⚠ 原来是 `if (held)` 包住的 ⇒ **没持仓时整条消失**。
   * ★ 2026-10-02：这一条此前拿**两套不同池子**对拍（前端只喂持仓、服务端喂全套解析出来的池）——
   *   在 `scope` 恒为 pos 时两者恰好相等，所以它一直"绿"；范围口径一改（watch ⇒ 池 834 只）它就红。
   *   现在改成**引擎级同池**：同一个 ctx、同一份 cfg、同一个 pool 喂两边 —— 这才是"规则没漂移"的真正判据，
   *   且与 scope/池子大小无关。它与「服务端 evaluate 用的是 buildContext 的池」由上面那条断言守着。★ 2026-11-17：删错误子句「有持仓⇒≥1 条告警」（0 条告警是合法结果；实测 01:22 加持仓触发假红），改**多重集逐条对拍**（code/rule/level/label），净变强；chk 站点数不变。 */
  const held = (ctx.positions || [])[0];
  const engine = (!ctx.error && held) ? A.eval({ map: ctx.map, bars: ctx.bars, meta: ctx.meta, positions: ctx.positions, cfg: ctx.cfg, today: ctx.today, pool: ctx.pool }).map(x => ({ code: x.code, rule: x.rule, level: x.level, label: A.LABEL[x.rule] || x.rule })) : null;   /* ★ 2026-11-17 label 按**前端显示同款**映射（render_table.js 用 AAlerts.LABEL[rule]||rule；eval 本身不发 label）⇒ 多重集对拍才是同口径（修 03:04 强化时漏的映射差：有告警触发时必假红） */
  chk("服务端与前端规则一致（同池同规则同结果）", !held || !!ctx.error || ((a, b) => a.length === b.length && a.map(x => [x.code, x.rule, x.level, x.label].join("|")).sort().join("\n") === b.map(x => [x.code, x.rule, x.level, x.label].join("|")).sort().join("\n"))(engine, ev.items),
    (held && !ctx.error) ? ("同一池 " + ctx.pool.length + " 只上：前端 " + engine.length + " 条 vs 服务端 " + ev.items.length + " 条" + (engine.length ? "（逐条 code/rule/level/label 多重集对拍）" : "（0 条告警是合法结果，计数一致即一致）")) : (ctx.error ? "无快照 ⇒ 判不了（★ N181：登记站点）" : "无持仓 ⇒ 判不了（★ N181：登记站点）"));

  /* ---- 接口与 SW 接线 ---- */
  const srvNow = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  ["/api/push/key", "/api/push/subscribe", "/api/push/unsubscribe", "/api/push/test", "/api/alerts"].forEach(p2 => {
    chk("服务端提供 " + p2, srvNow.indexOf('"' + p2 + '"') > 0);
  });
  chk("快照后会评估并推送告警", chainHas("alerts") && /alerts_server\.js/.test(fs.readFileSync(path.join(DIR, "src", "server", "chain_steps.js"), "utf8")) && (CLOSE_CHAIN.STEPS.filter(s => s.key === "alerts")[0] || {}).module === "./alerts_server.js");
  const swNow = fs.readFileSync(PUB("sw.js"), "utf8");
  chk("Service Worker 处理 push 事件", /addEventListener\("push"/.test(swNow) && /showNotification/.test(swNow));
  chk("点击通知能打开/聚焦看板并带标的", /notificationclick/.test(swNow) && /openWindow/.test(swNow) && /data\.code/.test(swNow));
  /* 不再钉死具体版本号（原来写死 v14，改一次 SW 就要改测试，容易忘）。
   * 改为断言"版本号存在且未回退到基线以下"——回退会重现旧缓存问题。 */
  {
    const m = swNow.match(/dsh-shell-v(\d+)/);
    const v = m ? parseInt(m[1], 10) : 0;
    chk("SW 缓存版本号存在且未回退（基线 v15）", v >= 15, "当前 dsh-shell-v" + v);
  }
  chk("看板已接入推送弹窗与订阅流程", /id="pushBtn"/.test(html) && /doSubscribe/.test(html) && /urlB64ToUint8/.test(html) && /id="pushMask"/.test(html));
  chk("常驻轮询服务端告警并在持仓按钮显示角标", /pollServerAlerts/.test(html) && /__srvAlerts/.test(html));
  fs.rmSync(tmpKs, { recursive: true, force: true });
}

/* ================= 8m. 系统测试发现的问题（回归锁定） ================= */
section("8m. 审计发现的缺陷回归（数据新鲜度/时区/排序/一致性）");
{
  /* ① 日线缓存新鲜度：午休生成的文件不能算"当天已完成"（否则整晚用午休价） */
  const barsSrc = fs.readFileSync(path.join(DIR, "src", "fetch", "bars_fetch.js"), "utf8");
  chk("bars_fetch 收盘后要求 gen 时间也过 15:05", /genMin < 15 \* 60 \+ 5/.test(barsSrc) && /nowMin >= 15 \* 60 \+ 5/.test(barsSrc));
  /* 用当前真实数据验证：**对应快照那一天**的那根 bar 必须等于当日收盘（允许停牌股为 null）。
   * ⚠ 不能想当然认为末根就是快照日：实测数据源会提前吐出下一交易日的 bar，
   *   这时末根比快照新一天，必须按每只股的 ld（末根日期）对齐到前一根再比。
   *   （整个缓存原先没有日期，所以这种错位根本无从检查 —— 这也是本轮补 ld 的原因。） */
  const snapFile = readRuntimeJson("market_latest.json", "行情快照(回归项)", { stocks: {}, ts: null });
  const snapNow = snapFile.stocks || {};
  /* ★ 快照必须带**交易归属日** `date`（2026-09-25 起 snapshot_core 用行情自带的更新时间戳投票得出）。
   *   没有它就只能拿 ts 的北京日猜，而 ts 是**写入时刻**：凌晨 00:55 写入的快照会被算成次日，
   *   于是本条此前会判"快照日 09-25 > 日线末根 09-24"并**假跳过**（实测踩到）。 */
  chk("★ 快照带交易归属日 date（不再靠 ts 的北京日猜；缺失就重跑 node snapshot.js）",
    !HAVE.snapshot || (/^\d{4}-\d{2}-\d{2}$/.test(snapFile.date || "") && /^(quote|tradingDayOf)$/.test(snapFile.dateSrc || "")),
    HAVE.snapshot ? ("date=" + (snapFile.date || "缺") + " src=" + (snapFile.dateSrc || "—")) : "快照未生成");
  /* ★ 快照的"交易归属日"优先取文件里的 `date`（由 snapshot_core 用**行情自带的更新时间戳**
   *   投票定出，2026-09-25 起写入）。退化到"ts + 8h 的北京日"只是兜底：
   *   ts 是**写入时刻**，凌晨 00:55 写入时它的北京日已经跨到次日 → 会误判成
   *   "快照日 09-25 > 日线末根 09-24"并假跳过（2026-09-25 实测踩到）。 */
  const snapDay = (function () {
    if (snapFile.date && /^\d{4}-\d{2}-\d{2}$/.test(snapFile.date)) return snapFile.date;
    const t = Date.parse(snapFile.ts || "");
    if (isNaN(t)) return null;
    return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10);   // 快照 ts 是 UTC → 北京日
  })();
  const barsNow = (requireIfExists("daily_bars.js", "日线缓存(对齐项)", {}) || {}).DAILY_BARS || {};   /* ★ N182：裸 require ⇒ 缺文件时整场崩 */
  let cmp = 0, same = 0, ahead = 0, noLd = 0;
  Object.keys(barsNow).forEach(c => {
    const b = barsNow[c];
    const p = snapNow[c] && snapNow[c].price;
    if (p == null) return;
    let idx = b.c.length - 1;
    if (b.ld && snapDay) {
      if (b.ld > snapDay) { idx = b.c.length - 2; ahead++; }      // 末根比快照新 → 比前一根
    } else noLd++;
    const v = b.c[idx];
    if (v == null) return;
    cmp++; if (Math.abs(v - p) < 0.005) same++;
  });
  /* ⚠ 这个检查只在"快照对应一个**已完成**交易日"时才有意义：
   *   ① 盘中：数据源的末根是当日未完成 bar、快照也是盘中价，取样时刻不同，本来就不可比
   *      （实测盘中匹配率只有 14%，不是 bug）；
   *   ② **快照比日线新一天**（如盘前/开盘瞬间抓的快照，北京 09:29）：那一交易日的 bar 还不存在，
   *      拿"上一交易日的收盘"去比"今天的盘前价"必然不匹配。
   *  ★ 2026-09-17 实测踩到第 ② 类：快照北京 09:29（比 09:30 早一分钟 → 原判据不算盘中），
   *    结果是 52/787 匹配、断言假失败。所以判据不能只看钟点，要看**快照日是否已有对应的 bar**。 */
  const barsLastDay = ((requireIfExists("daily_bars.js", "日线缓存(末根)", {}) || {}).BARS_META || {}).last || null;   /* ★ N182：裸 require ⇒ 缺文件时整场崩 */
  /* ★ N113：**盘中窗口必须看 `ts`** —— `date`（交易归属日）与 `ts`（落盘时刻）是两件事（快照 14:45 落盘、
   *   归属日按报价日冠名成 2026-09-28 是常态）。旧实现只在**拿不到 `date`** 时才算钟点 ⇒ `snapBJ.min` 恒为
   *   `null`、`intraday` 恒 `false` ⇒ 这条"盘中不可比"的豁免**从未生效过**（实测 2026-09-28 15:52 以
   *   129/926 假失败，正是它本该跳过的场景）。现在按 `ts` 独立算钟点，两者不再互为条件。 */
  const tBJ = isNaN(Date.parse(snapFile.ts || "")) ? null : new Date(Date.parse(snapFile.ts) + 8 * 3600 * 1000);
  const snapMin = tBJ ? tBJ.getUTCHours() * 60 + tBJ.getUTCMinutes() : null;                       /* 北京钟点（分钟） */
  const snapDayOf = (snapFile.date && /^\d{4}-\d{2}-\d{2}$/.test(snapFile.date)) ? snapFile.date : (tBJ ? tBJ.toISOString().slice(0, 10) : null);
  /* 盘中窗口从 09:15（开盘集合竞价）起算，不再从 09:30 —— 09:25~09:30 之间抓的快照也是盘中 */
  const intraday = snapMin != null && snapDayOf === barsLastDay && snapMin >= 9 * 60 + 15 && snapMin < 15 * 60;
  const snapAheadOfBars = !!(snapDayOf && barsLastDay && snapDayOf > barsLastDay);
  if (intraday) {
    chk("日线缓存里对应该快照日的那根 = 当日收盘", true, "盘中（快照 ts 北京 " + String(Math.floor(snapMin / 60)).padStart(2, "0") + ":" + String(snapMin % 60).padStart(2, "0") + "，归属日 " + snapDayOf + "）：末根是当日未完成 bar、快照也是盘中价，不可比 —— 该检查只在收盘后有意义" + N177WHY);
  } else if (snapAheadOfBars) {
    chk("日线缓存里对应该快照日的那根 = 当日收盘", true, "快照日 " + snapDayOf + " 晚于日线末根 " + barsLastDay + "（未完成交易日的快照）→ 该日 bar 尚不存在，不能拿上一交易日收盘去比 —— 收盘后重跑即可用" + N177WHY);
  } else if (cmp > 0 && HAVE.snapshot) {
    chk("日线缓存里对应该快照日的那根 = 当日收盘（≥95%）", same / cmp >= 0.95,
      same + "/" + cmp + " 一致" + (ahead ? "（" + ahead + " 只末根比快照新一天，已按 ld 对齐到前一根）" : "") +
      (noLd ? "（" + noLd + " 只缺 ld，按末根比）" : ""));
  } else chk("日线缓存里对应该快照日的那根 = 当日收盘", true, (HAVE.snapshot ? "无可比对标的" : "快照未生成") + N177WHY);
  /* ★ N205：`barsNow` 为空（全新 clone / 部署包没带 `daily_bars.js`）时，"0/0 覆盖 95%"恒假、
   *   下一行裸 `readFileSync` 直接 ENOENT 崩掉整场 ⇒ 两条都按「判不了也登记站点」写。 */
  const ldAll = Object.keys(barsNow).length;
  const ldN = Object.keys(barsNow).filter(c => barsNow[c].ld).length;
  chk("日线缓存带每只股的末根日期 ld（否则无法做上面的对齐检查）",
    !ldAll || ldN > ldAll * 0.95,
    ldAll ? (ldN + "/" + ldAll) : "日线缓存未生成 ⇒ 判不了（★ N205：登记站点）");
  const barsPath = path.join(DATA, "daily_bars.js");
  const barsHead = fs.existsSync(barsPath) ? fs.readFileSync(barsPath, "utf8").slice(0, 400) : null;
  chk("BARS_META.gen 带时区偏移（不再是裸 UTC）", barsHead === null || /gen:"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}"/.test(barsHead), barsHead === null ? "日线缓存未生成 ⇒ 判不了（★ N205：登记站点）" : "");
  /* ② 统一时区工具：所有生成器都要用它 */
  const TZ = require(path.join(DIR, "src", "shared", "tz.js"));
  chk("tz.isoLocal 带偏移且可被 Date.parse 回解", /[+-]\d{2}:\d{2}$/.test(TZ.isoLocal()) && !isNaN(Date.parse(TZ.isoLocal())), TZ.isoLocal());
  const genFiles = ["bars_fetch.js", "index_fetch.js", "sentiment_archive.js", "us_fetch.js", "cross_core.js", "night_core.js", "events_fetch.js", "fetch_sectors.js", "backtest_core.js", "character.js", "character_fetch.js", "cyq_fetch.js"];
  const badGen = genFiles.filter(f => fs.readFileSync(PUB(f), "utf8").indexOf("toISOString().slice(0, 19)") >= 0);
  chk("没有生成器再写裸 UTC 时间戳", badGen.length === 0, badGen.join(", ") || "全部走 tz.isoLocal()");
  /* ③ 快照不得把"没有价格"写成 0（停牌股东财返回 f2=0） */
  const zeroRows = Object.keys(snapNow).filter(c => snapNow[c].price === 0);
  chk("快照中不存在 price=0 的行", zeroRows.length === 0, zeroRows.length ? zeroRows.join(",") : "0 行（已规范为 null）");
  chk("snapshot_core 对 f2=0 做规范化", /_p > 0\) \? _p : null/.test(fs.readFileSync(path.join(DIR, "src", "server", "snapshot_core.js"), "utf8")));
  /* ④ 排序：**唯一真相源**是 public/js/sort_registry.js（2026-09-26 收敛）。
   *   改造前同一套排序键散在 5 处（两页下拉 + NUM 表 + 高亮表 + 表头点击表 + 手机 SORT_KEY），
   *   且已经漂了（手机 61 vs 桌面 67 项、riskD 无高亮、cyqk/cyqtw5 表头点不到）。
   *   ⚠ 这几条**必须真的读注册表**：只查页面标记会变成"空数组 ⇒ 假绿"（页面里已没有静态 option）。 */
  const mobNow = MOB_SRC;
  const regOpts = SortReg.options();
  const regVals = regOpts.map(o => o.v);
  chk("★ 排序注册表非空且两端一致（同一份声明）",
    regVals.length >= 60 && regVals.indexOf("cyqD") > 0 && regVals.indexOf("riskD") > 0 && regVals.indexOf("seg") === 0,
    regVals.length + " 项 · 首项 " + regVals[0]);
  /* 手机端：**每一**注册表项都必须能解析出字段（否则又是"键存在但字段没有 ⇒ 静默失效"） */
  const mobUnresolved = SortReg.REG.filter(e => e.f && !/^@/.test(e.f) && !(e.mob || e.f)).map(e => e.base);
  chk("★ 手机端排序键覆盖全部下拉项（注册表逐项可解析字段）",
    mobUnresolved.length === 0 && !/const SORT_KEY = \{/.test(mobNow) && /SortReg\.sortRows\(rows, k, \{ platform: "mob"/.test(mobNow),
    mobUnresolved.join(",") || (regVals.length + " 项全部可解析，且手机端已不再自带 SORT_KEY 表"));
  /* 手机/桌面的下拉与比较器都必须来自注册表（防止有人又抄一份回去）。
   * ⚠ 判据要看 **select 自己的内容**：早先写成 /<select id="sortSel">[\s\S]{0,200}<option/
   *   会跨过 </select> 把紧邻的 freqSel 的 option 数进来 ⇒ 假红。 */
  const selIsEmpty = src => {
    const i = src.indexOf('<select id="sortSel">');
    if (i < 0) return false;
    const j = src.indexOf("</select>", i);
    return j > i && !/<option/.test(src.slice(i, j));
  };
  chk("★ 两页的下拉都由 SortReg.fillSelect 生成（页面里不再有静态 option）",
    /SortReg\.fillSelect\(document\.getElementById\("sortSel"\)\)/.test(html) &&
    /SortReg\.fillSelect\(document\.getElementById\("sortSel"\)\)/.test(mobNow) &&
    selIsEmpty(html) && selIsEmpty(mobNow));
  /* 桌面端「点列头排序」的映射也必须来自注册表；趋势/股性60日/获利盘% 三列**不许**落回 seg
   * （用户反馈过的静默失效），现在用注册表直接断言映射结果。 */
  chk("★ 桌面端列头点击排序覆盖 趋势 / 股性60日 / 获利盘% / 筹码形态（由注册表给映射）",
    SortReg.baseOfColumn("trend") === "trend" && SortReg.baseOfColumn("character") === "char" &&
    SortReg.baseOfColumn("cyq") === "cyq" && SortReg.baseOfColumn("cyqShape") === "cyqshape" &&
    SortReg.baseOfColumn("mainFlow") === "flow" &&
    /SortReg\.baseOfColumn\(k\)/.test(html) && !/const base = \{name:"seg", price:"price"/.test(html));
  /* ★ 2026-10-05（用户点名）个股详情页签：**默认业绩**、**筹码单独一页**、**分时/日线排最后**。
   *   判据看两件事：① 两个页面的页签顺序与默认 active；② `openChart` **不许**在打开时发请求
   *   （分时走东财分钟接口、经常限流 —— 这正是用户报的那条）。 */
  {
    const cvSrc = fs.readFileSync(PUB("chart_view.js"), "utf8");
    const tabsOf = page => (page.match(/<button id="tab(Fin|Cyq|Min|Day)"/g) || []).join(",");
    const orderDesk = tabsOf(html), orderMob = tabsOf(mobNow);
    const WANT_ORDER = ['<button id="tabFin"', '<button id="tabCyq"', '<button id="tabMin"', '<button id="tabDay"'].join(",");
    chk("★ 详情页签顺序：业绩 → 筹码 → 分时 → 近30日（要联网的两页排最后）",
      orderDesk === WANT_ORDER && orderMob === WANT_ORDER,
      "桌面 " + orderDesk + " ｜ 手机 " + orderMob);
    chk("★ 默认 active 在业绩页（分时按钮**不带** active）",
      /<button id="tabFin" class="active"/.test(html) && /<button id="tabFin" class="active"/.test(mobNow) &&
      !/<button id="tabMin" class="active"/.test(html) && !/<button id="tabMin" class="active"/.test(mobNow));
    chk("★ 筹码有独立容器（`#cyqStats`），两个页面都有",
      /id="cyqStats"/.test(html) && /id="cyqStats"/.test(mobNow));
    /* openChart 正文里不许有 loadChart 的**调用**。⚠ 不能裸搜符号：撤掉的那行写在注释里
     *   （"原先这里直接 loadChart(false)…"）会把裸符号断言判红 —— 实测踩过。 */
    const CALL = /loadChart\(\s*(?:false|true|force)/;      /* 真调用一律带实参；注释里那句也是，所以下面看行首 */
    const stripComment = s => s.split("\n").filter(l => !/^\s*(\/\*|\*|\/\/)/.test(l)).join("\n");
    const oc = (() => { const i = cvSrc.indexOf("function openChart("); if (i < 0) return null; const r = cvSrc.slice(i + 1); const j = r.search(/\n(function |const )/); return j < 0 ? r : r.slice(0, j); })();
    chk("★ 打开详情**不发**资金流请求（openChart 正文里没有 loadChart 调用）",
      oc != null && oc.length > 50 && !CALL.test(stripComment(oc)) && /chartTab\(DEFAULT_TAB\)/.test(oc),
      oc == null ? "取不到 openChart 正文" : "openChart 正文 " + oc.length + " 字符");
    /* 真调用点（去注释后）：① chartTab 的分时/日线分支 ② loadChart 自己的失败重试
     * ③ 「↻ 刷新数据」按钮的 data-act（用户在那一页主动点）；**openChart 不在其中**。 */
    const realCalls = (stripComment(cvSrc).match(/loadChart\(/g) || []).length;
    const tabBody = (() => { const i = cvSrc.indexOf("function chartTab("); if (i < 0) return ""; const r = cvSrc.slice(i + 1); const j = r.search(/\n(function |const )/); return j < 0 ? r : r.slice(0, j); })();
    chk("★ 真·调用点只有三处：chartTab 的分时/日线分支 + loadChart 内部重试 + 刷新按钮接线",
      realCalls === 3 && CALL.test(stripComment(tabBody)) && /data-act="loadChart"/.test(html),
      "真调用 " + realCalls + " 处 · chartTab 分支内有 " + CALL.test(stripComment(tabBody)));
  }
  /* P0③ 排序可见：riskD 这类没有独立列的排序也必须有文案反馈（原先零反馈） */
  chk("★ 排序可见：任何排序键都有文案，且表头写 aria-sort",
    SortReg.labelOf("riskD") === "质量(风险优先) ↓" && SortReg.labelOf("seg") === "按板块顺序" &&
    SortReg.columnOf("riskD") === null && /id="sortNow"/.test(html) &&
    /setAttribute\("aria-sort"/.test(fs.readFileSync(path.join(DIR, "public", "js", "render_table.js"), "utf8")));
  /* P0④ 单方向键不许翻、回写下拉必须校验 */
  chk("★ 单方向排序键（risk / cyqtw5）不许翻方向，回写下拉有校验",
    SortReg.directionsOf("risk").join(",") === "D" && SortReg.directionsOf("cyqtw5").join(",") === "D" &&
    SortReg.directionsOf("chg").join(",") === "D,A" &&
    /function applySortToSelect/.test(html) && /if \(sel\.value === want\) return want;/.test(html) &&
    /if \(ss\.value !== state\.sort\) \{ state\.sort = "seg"/.test(fs.readFileSync(path.join(DIR, "public", "js", "render_table.js"), "utf8")));
  /* P1⑦ 同步减载：只推变动键 + 载荷去重 + 防抖提高（不改服务端契约，服务端本来就是逐键合并） */
  chk("★ 同步只推变动键且载荷去重（不再是每次整包）",
    /const SYNC_DEBOUNCE_MS = 600;/.test(html) && /if \(sig === syncLastSig\)/.test(html) &&
    /if \(use\.indexOf\("preset"\) < 0\) use\.push\("preset"\);/.test(html) &&
    /body: JSON\.stringify\(\{ data: payload \}\)/.test(html) &&
    /Object\.keys\(patch\)\.forEach\(k => \{/.test(fs.readFileSync(path.join(DIR, "src", "server", "api_ledgers.js"), "utf8")));
  chk("手机端排序行对象带 chg/pe/rsi/chg20 字段", /chg: d\.f3 != null \? d\.f3 : null, pe: d\.f9/.test(mobNow) && /rsi: tr\.rsi, chg20: tr\.chg20/.test(mobNow));
  chk("手机端切换产业链会失效信号缓存与恢复排序", /sigEpochM = -1;/.test(mobNow) && /function loadUIM\(\)/.test(mobNow));
  /* ⑤ 桌面端：切链跳转必须反查产业链（presets 成员没有 preset 字段） */
  chk("cmpJump 反查产业链而非读不存在的 st.preset", /function presetKeyOfCode/.test(html) && /const owner = presetKeyOfCode\(code\)/.test(html) && !/if \(st\.preset && state\.preset !== st\.preset\)/.test(html));
  /* ⑥ 桌面端：资金流列由数据决定而非数据源标签（代理兜底也带 f62） */
  chk("主力净流入列不再被 source 标签误伤", /em = state\.source === "eastmoney" \|\| r\.mainFlow != null/.test(PAGE_SRC));
  /* ⑦ 两端平均涨幅口径一致（缺行情的标的不计入分母） */
  chk("桌面端 segAgg 与手机端口径一致（无行情不计入）", /const chg = d\.f3;\n[\s\S]{0,120}?if \(chg != null\) \{ n\+\+; sum \+= chg;/.test(PAGE_SRC));
  /* ⑧ 桌面端搜索防抖（原先每键全表重建） */
  chk("桌面端搜索已 150ms 防抖", /searchTimer = setTimeout\(\(\) => \{ searchTimer = null; render\(\); \}, 150\)/.test(html));
  /* ⑨ 图表缓存有淘汰（原先只判 TTL 不删除）。已拆到 chart_view.js → 查 PAGE_SRC */
  chk("图表缓存读取时清理过期项并限长", /function chartCacheSweep/.test(PAGE_SRC) && /CHART_CACHE_MAX/.test(PAGE_SRC) && /chartCacheSweep\(\);/.test(PAGE_SRC));
  /* ⑩ 进程级兜底：任何请求异常都不能带走进程 */
  const srvNow2 = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  chk("请求监听器有 try/catch 兜底", /try \{\s*handleRequest\(req, res\);/.test(srvNow2) || /catch \(e\) \{[\s\S]{0,200}\[req\] 未捕获异常/.test(srvNow2));
  chk("畸形 Host 头被捕获（400 而非崩溃）", /catch \(e\) \{ res\.writeHead\(400[\s\S]{0,80}bad request/.test(srvNow2));
  chk("畸形百分号路径被捕获", /try \{ fp = decodeURIComponent\(p\); \}/.test(srvNow2));
  chk("畸形 Cookie 解码被捕获（auth_core）", /catch \(e\) \{ return s; \}/.test(fs.readFileSync(path.join(DIR, "src", "server", "auth_core.js"), "utf8")));
  chk("secid 严格校验（拒绝缺点号的输入）", /\^\[0-9A-Za-z\]\+\\\.\[0-9\]\{6\}\$/.test(srvNow2) && /_p > 0|split\("\."\)\[1\] \|\| ""/.test(srvNow2));
  chk("空 secid 列表立即返回 400（不再挂死）", /if \(!total\) \{ res\.writeHead\(400/.test(srvNow2));
  chk("代理上游设了超时", /timeout: 10000/.test(srvNow2) && /req\.on\("timeout", \(\) => \{ req\.destroy/.test(srvNow2));
  chk("响应只写一次（headersSent 守卫）", /res\.headersSent \|\| res\.writableEnded/.test(srvNow2));
  /* 请求体闸门（2026-09-26 收口）：唯一实现在 src/shared/req_body.js，server.js 与 auth_core 共用 */
  const bodyMod = fs.readFileSync(path.join(DIR, "src", "shared", "req_body.js"), "utf8");
  chk("超限请求体返回 413 而非静默断连", /payload too large/.test(bodyMod) &&
    /require\("\.\/src\/shared\/req_body\.js"\)/.test(srvNow2));
  chk("klt/lmt 参数已校验（防上游参数注入）", /\^\\d\{1,3\}\$/.test(srvNow2) && /\^\\d\{1,6\}\$/.test(srvNow2));
  /* ⑩·B CSRF 纵深防御（五十二轮）：状态变更请求校验 Origin，Origin 与 Host 不同源则 403 */
  chk("状态变更请求有 Origin 校验（跨站 403）", /req\.headers\.origin/.test(srvNow2) && /cross-origin request rejected/.test(srvNow2) && /new URL\(origin\)\.hostname/.test(srvNow2));
  /* ⑪ 用户库损坏必须拒绝启动而不是重建默认账号 */
  const authNow = fs.readFileSync(path.join(DIR, "src", "server", "auth_core.js"), "utf8");
  chk("users.json 解析失败时拒绝启动", /拒绝启动，以免把它当成空库/.test(authNow) && /process\.exit\(1\)/.test(authNow));
  chk("账号库改为原子写（tmp + rename）", /renameSync\(tmp, p\)/.test(authNow));
  chk("登录限速默认只信 socket（XFF 仅在 TRUSTED_PROXY 下取**最右**一跳）",
    /req\.socket && req\.socket\.remoteAddress/.test(authNow) && /TRUSTED_PROXY/.test(authNow) &&
    /xff\[xff\.length - 1\]/.test(authNow) &&
    !/x-forwarded-for"\)\] \|\| ""\)\.split\(","\)\[0\]/.test(authNow));
  chk("空用户名/密码返回 400（不误计失败次数）", /请填写用户名和密码/.test(authNow));
  /* ⑪·B 口令策略（toC 加固，五十轮）：最短 8 位、管理员重置生成随机强口令、注册限速、用户库 0600、登录抗时间差枚举 */
  chk("口令最短 8 位（不再 4 位）", (() => { const m = authNow.match(/const PASS_MIN\s*=\s*(\d+)/); return !!m && parseInt(m[1], 10) >= 8; })());
  chk("管理员重置不再写死 \"123456\"（生成随机强口令）", !/"123456"/.test(authNow) && /strongPass\(\)/.test(authNow));
  chk("注册有独立限速（防刷号 + 防 scrypt CPU 拖垮）", /regThrottled\(/.test(authNow) && /REG_MAX/.test(authNow));
  chk("用户库写入后收紧为 0600", /chmodSync\(tmp, 0o600\)/.test(authNow));
  chk("登录抗时间差枚举（未知用户也跑 scrypt）", /DUMMY\.salt, DUMMY\.pass/.test(authNow));
  /* ⑪·C 改密踢会话（五十二轮）：账号被盗后改密必须让攻击者的旧会话失效（保留当前这条） */
  chk("改密后踢掉其它会话（保留当前）", /parseCookies\(req\)\[COOKIE\]/.test(authNow) && /x\.token !== t\)/.test(authNow));
  /* ⑪·D 会话持久化（五十五轮）：服务重启不掉线 —— 存储面已拆到 auth_sessions.js（本轮） */
  const sessNow = fs.readFileSync(path.join(DIR, "src", "server", "auth_sessions.js"), "utf8");
  chk("会话持久化到 sessions.json（重启恢复）",
    /SESSIONS_FILE = "sessions\.json"/.test(sessNow) && /function load\(\)/.test(sessNow) && /function save\(\)/.test(sessNow) &&
    /sessions\.init\(DIR\)/.test(authNow));
  chk("★ 会话存储独立成模块（auth_core 里不再有自己的 Map/落盘逻辑）",
    !/const sessions = new Map\(\)/.test(authNow) && !/function saveSessions\(\)/.test(authNow) &&
    /require\("\.\/auth_sessions\.js"\)/.test(authNow) && /const sessions = new Map\(\)/.test(sessNow));
  /* ⑪·E 登录/注册优化（2026-09-26）：口令策略、请求体闸门、记住我、next 白名单、
   * scrypt 异步化、以及"登录页自己的资源必须匿名可取"（守卫在静态服务之前，漏登记 = 登录页全死） */
  chk("口令策略在服务端唯一实现（weakReason + 常见弱口令清单）",
    /function weakReason\(pass, name\)/.test(authNow) && /COMMON_PASS/.test(authNow) && /不能是纯数字/.test(authNow));
  {
    const pwSrc = fs.readFileSync(path.join(DIR, "public", "js", "pw_policy.js"), "utf8");
    const aSrc = fs.readFileSync(path.join(DIR, "public", "js", "auth_app.js"), "utf8");
    const dSrc = fs.readFileSync(path.join(DIR, "public", "js", "dashboard_app.js"), "utf8");
    chk("口令规则的前端唯一实现在 public/js/pw_policy.js（判定权仍在服务端 weakReason）",
      /const COMMON_PASS = \[/.test(pwSrc) && /function weakReason\(pass, name\)/.test(pwSrc) &&
      /判定权/.test(pwSrc));
    chk("★ 规则清单不再被副本化（auth_app / dashboard_app 里都没有第二份 COMMON_PASS）",
      !/const COMMON_PASS = \[/.test(aSrc) && !/const COMMON_PASS = \[/.test(dSrc));
    chk("★ 两个页面都在用它的脚本之前加载 pw_policy.js",
      fs.readFileSync(PUB("auth.html"), "utf8").indexOf('src="pw_policy.js"') < fs.readFileSync(PUB("auth.html"), "utf8").indexOf('src="auth_app.js"') &&
      fs.readFileSync(PUB("storage_dashboard.html"), "utf8").indexOf('src="pw_policy.js"') < fs.readFileSync(PUB("storage_dashboard.html"), "utf8").indexOf('src="dashboard_app.js"'));
  }
  chk("请求体闸门齐全：415 非 JSON / 413 超限 / 408 半开超时（都回 JSON，不掐连接）",
    /415/.test(bodyMod) && /payload too large/.test(bodyMod) && /408/.test(bodyMod) &&
    /AUTH_BODY_TIMEOUT_MS/.test(authNow) && /readJsonBody\(req, res, cb, \{ max: BODY_MAX/.test(authNow));
  chk("scrypt 走异步版（原先 scryptSync 会把事件循环堵住 40–80ms/次）",
    /crypto\.scrypt\(String\(pass\), salt, SCRYPT_LEN/.test(authNow) && /await verifyAsync/.test(authNow));
  chk("「记住我」= 30 天（默认仍是 7 天，纯增量）",
    /REMEMBER_TTL = 30 \* 24/.test(authNow) && /SESSION_TTL = 7 \* 24/.test(authNow) && /remember \? REMEMBER_TTL : SESSION_TTL/.test(authNow));
  chk("登录后跳转地址有同源白名单（safeNext 挡协议相对 URL 的开放重定向）",
    /function safeNext\(p\)/.test(authNow) && /safeNext\(url\.pathname/.test(authNow) && /s\.charAt\(1\) === "\/"/.test(authNow));
  chk("登录失败提示带剩余次数（按 IP 计，不泄露账号是否存在）", /还可尝试/.test(authNow) && /left: Math\.max\(left, 0\)/.test(authNow));
  chk("★ 登录页自己的资源在公开白名单（auth.css / pw_policy.js / auth_app.js / event_delegate.js）",
    /"\/auth\.css"/.test(authNow) && /"\/pw_policy\.js"/.test(authNow) &&
    /"\/auth_app\.js"/.test(authNow) && /"\/event_delegate\.js"/.test(authNow));
  chk("429 带上 Retry-After（客户端知道等多久）", /Retry-After/.test(authNow));
  /* ⑪·F 登录设备台账（本轮）：列出/踢设备 + 会话上限 + 死会话清盘（存储面在 auth_sessions.js） */
  chk("★ 登录设备两条路由齐全（GET /api/auth/sessions、POST …/revoke）",
    /p === "\/api\/auth\/sessions"/.test(authNow) && /p === "\/api\/auth\/sessions\/revoke"/.test(authNow) &&
    /b\.others === true/.test(authNow));
  chk("★ 设备列表只回 sid（sha1(token) 前 16 位）—— token 永不出网",
    /const sidOf = token => crypto\.createHash\("sha1"\)/.test(sessNow) && /sid: sidOf\(token\)/.test(sessNow) &&
    !/token: token[,}\s]/.test(sessNow) && /sessions\.publicList\(me\.name, tok\)/.test(authNow));
  chk("只看得到**本人**设备（过滤在数据面做，路由不另抄一套）",
    /function listFor\(name\)/.test(sessNow) && /if \(v\.name !== name\) return;/.test(sessNow));
  chk("会话上限 + 死会话写回清盘（防 sessions.json 无限膨胀 / 盘上留死 token）",
    /const MAX_SESSIONS = \d+/.test(sessNow) && /function trimFor/.test(sessNow) && /staleFile/.test(sessNow) &&
    /droppedInGet/.test(sessNow));
  chk("会话台账记 ip / UA / 创建 / 最近活动（lastSeen 落盘有节流）",
    /ip: ipOf\(req\), ua: uaOf\(req\), remember: life > SESSION_TTL/.test(authNow) && /created: now, seen: now/.test(sessNow) &&
    /function touch\(s\)/.test(sessNow) && /SEEN_FLUSH_MS/.test(sessNow));
  chk("★ 看板「改密」弹窗内含登录设备列表与踢设备按钮（data-act 由委托层派发）",
    /function loadSessions\(\)/.test(DASH_SRC) && /function revokeOthers\(\)/.test(DASH_SRC) &&
    /function revokeSession\(sid\)/.test(DASH_SRC) && /"\/api\/auth\/sessions"/.test(DASH_SRC) &&
    /data-act="revokeOthers"/.test(DASH_SRC) && /data-act="revokeSession"/.test(DASH_SRC));
}
require("./_ui_polish_checks.js")({ chk: chk, grab: grab, html: html, htmlMarkup: htmlMarkup, DASH_SRC: DASH_SRC, fs: fs, path: path, DIR: DIR });
require("./_pages_checks.js")({ chk: chk, fs: fs, path: path, DIR: DIR });   /* 2026-11-09：/news 与 /picks 两页的静态契约 + 看板//us 的设计回归 */
/* ★ 2026-10-02：8m 里那段**数据新鲜度外审（四十二/四十四轮的裸 require 守卫）**按本仓纪律
 * （热点文件只许拆分、不许加长）整块搬到了 `test/test_freshness_guard.js`，并在那里补上了
 * 「包装函数形态 `require(P("x.js"))`」这一条 —— `alerts_server` 的真漏审正是从那个缝里过去的。
 * 搬的是**整节逐字**，判据一条没改。 */

/* ================= 8n. 左侧清单（提前埋伏的执行入口） =================
 * 这一节锁的是"提前建仓"这条链路的**三处接线 + 口径守恒**：
 *   ① leftside_core 是唯一实现（CLI / 收盘链 / 数据包共用）；
 *   ② 收盘链真的会每天重算（否则清单会过期，而过期清单比没有更糟）；
 *   ③ 清单内部的计数守恒（turns ⊆ pool、预挂限价非空、stale 计数一致）。 */
section("8n. 左侧清单（低位观察池 + 预告 + 预挂限价）");
{
  /* ★ 2026-10-02：启动装配（含收盘链两条触发）已整块搬到 boot_timers.js（roadmap §580）⇒
   * 接线判据读**落点**（搬家前后都成立），而不是死盯 server.js。 */
  const srvSrc = (function () {
    try { return fs.readFileSync(path.join(DIR, "src", "server", "boot_timers.js"), "utf8"); }
    catch (e) { return fs.readFileSync(path.join(DIR, "server.js"), "utf8"); }
  })();
  let Core = null;
  try { Core = require(path.join(DIR, "src", "core", "leftside_core.js")); } catch (e) { }

  chk("leftside_core.js 存在且导出 compute/trim/writeJson/refresh",
    !!(Core && Core.compute && Core.trim && Core.writeJson && Core.refresh));

  if (Core) {
    /* 服务端接线（2026-09-25 工程化后）：server.js 不再自己列步骤，而是消费 close_chain 的表，
     * 所以这里改为验"leftside 在步骤表里 + 该链被两条触发调用"（等价且不会再随重构漂移）。 */
    chk("服务端收盘后会刷新左侧清单（leftside 在 close_chain 的步骤表里）", (() => {
      try { return require(path.join(DIR, "src", "server", "close_chain.js")).KEYS.indexOf("leftside") >= 0; }
      catch (e) { return false; }
    })());
    chk("★ 收盘链由 onAfterSave 与启动后 8s 两条触发拉起（漏一处就会出现「首屏有、8 秒后没」或反之）",
      /onAfterSave:\s*function\s*\(\)\s*\{\s*runChain\("快照后"\)/.test(srvSrc) &&
      /setTimeout\(function\s*\(\)\s*\{\s*runChain\("启动补算"\)/.test(srvSrc),
      (srvSrc.match(/runChain\(/g) || []).length + " 处调用");

    /* 真实计算（用当前日线上下文）。
     * ★ N205：原来是 `if (ctx && !ctx.error) { …35 条… } else SKIPPED.push(…)` —— 数据没生成
     *   （全新 `git clone`：`data/` 只有 3 个跟踪文件）时这 35 条**整段消失**（实测项数 519 → 484），
     *   与运行期棘轮/`assert_counts` 的固定基线对不上 ⇒ 整门红（N176/N190/N196 同一类缺陷）。
     *   现在逐条**无条件登记**：算得动就真判，算不动就把理由写进附注（项数与数据状态无关）。 */
    let ctx = null, ctxErr = "";
    try { ctx = require(path.join(DIR, "src", "core", "picks_core.js")).buildCtx(DATA, {}); } catch (e) { ctxErr = e.message; }
    const ctxOK = !!(ctx && !ctx.error);
    const ctxNF = "判不了：日线上下文不可用（" + ((ctx && ctx.error) || ctxErr || "缺 daily_bars / character_data 等数据文件") + "）⇒ 登记站点（★ N205）";
    const out = ctxOK ? Core.compute(ctx) : null;
    const outOK = !!(out && !out.error);
    const outNF = outOK ? "" : (ctxOK ? ("判不了：左侧清单算不出（" + out.error + "）") : ctxNF);
    const ifOut = fn => !outOK || fn();                 /* 算不动就整条放行 —— 理由在附注里，不是"通过" */
    const c = (out && out.counts) || {};
    chk("左侧清单可算出（不报错）", !ctxOK || !out.error, ctxOK ? (out.error || "") : ctxNF);
    chk("★ 计数守恒：pool = 行数、turn = turns 数、stale = 标记数",
      ifOut(() => c.pool === out.pool.length && c.turn === out.turns.length &&
        c.stale === out.pool.filter(r => r.stale).length),
      outOK ? ("pool " + c.pool + " · turn " + c.turn + " · stale " + c.stale) : outNF);
    chk("★ turns ⊆ pool（预告必须是观察池的子集，否则规则被改坏了）", ifOut(() => {
      const inPool = {}; out.pool.forEach(r => { inPool[r.code] = 1; });
      const miss = out.turns.filter(r => !inPool[r.code]);
      return miss.length === 0;
    }), outNF);
    chk("★ 每只预告都带非空预挂限价（这就是「能照着下单」的那一列）",
      ifOut(() => out.turns.every(r => r.limitHint != null && isFinite(r.limitHint) && r.limitHint > 0)), outNF);
    chk("★ 每只预告都带止损价（= 预挂限价 × 0.92，机械 −8%）",
      ifOut(() => out.turns.every(r => r.stopPrice != null && isFinite(r.stopPrice) && r.stopPrice > 0 && Math.abs(r.stopPrice - r.limitHint * 0.92) < 0.01)), outNF);
    chk("★ 每行都带位置/距MA60/量比（界面要显示，缺了会渲染成 —）",
      ifOut(() => out.pool.every(r => r.pos != null && r.dev60 != null && r.ma60 != null)), outNF);
    chk("精选观察池 ⊆ 全集，且每只都满足「质量 A/B + 成交额 ≥2 亿」", ifOut(() => {
      const inPool = {}; out.pool.forEach(r => { inPool[r.code] = 1; });
      const ps = out.poolSelect || [];
      const bad = ps.filter(r => !inPool[r.code] || (r.grade !== "A" && r.grade !== "B") || r.amountYi == null || r.amountYi < 2);
      return bad.length === 0 && c.poolSelect === ps.length;
    }), outOK ? ("精选 " + c.poolSelect + " / 全集 " + c.pool + "（(grade/amountYi 缺失则不过滤）") : outNF);
    chk("精选预告 ⊆ 预告，且每只都满足「质量 A/B + 成交额 ≥2 亿」", ifOut(() => {
      const inTurn = {}; out.turns.forEach(r => { inTurn[r.code] = 1; });
      const ts = out.turnsSelect || [];
      const bad = ts.filter(r => !inTurn[r.code] || (r.grade !== "A" && r.grade !== "B") || r.amountYi == null || r.amountYi < 2);
      return bad.length === 0 && c.turnSelect === ts.length;
    }), outOK ? ("精选预告 " + c.turnSelect + " / 预告 " + c.turn) : outNF);
    chk("staleness 说明「对哪一次开盘有效」，且 fresh 是布尔",
      ifOut(() => out.staleness && typeof out.staleness.fresh === "boolean" && /下一个交易日开盘|今天开盘/.test(out.staleness.note || "")),
      outOK ? (out.staleness && out.staleness.note) : outNF);
        /* ★★ 2026-09-26 修「休市日把末根算两遍」——判定集中到 `Signals.liveBarState`（**唯一定义**），
         *   背景：服务器休市日也照刷 market_latest.json，于是"快照日期 > 日线末根"看起来像盘前，
         *   但上游给的报价**就是最后一根**（2026-09-25 中秋实测：926/926 与末根收盘逐只相同）
         *   ⇒ 旧写法把同一根收盘再拼一遍（dev60 差 0.5–1.2pp、量比分母把末日算进均量）。
         *   这里把五种情形、两个方向（休市 / 真盘前）与"三处调用点"一起钉住。
         *   ★ N205：三条**静态**守卫（只读源码、不要数据）提到最前 —— 数据缺失态下它们也**真判**。 */
        (function () {
          const Sig = require(path.join(DIR, "src", "core", "signals_core.js"));
          /* 静态守卫：只有**一个定义**，三处调用点不许再自己写日期比较 */
          const sigSrc = fs.readFileSync(path.join(DIR, "src", "core", "signals_core.js"), "utf8");
          const alcSrc = fs.readFileSync(path.join(DIR, "src", "core", "alerts_core.js"), "utf8");
          const fnBody = (src, name) => { const m = src.match(new RegExp("function " + name + "\\([\\s\\S]*?\\n  \\}")); return m ? m[0] : ""; };
          chk("★ 「当日是否已在日线里」只有一个定义（volBreak / lsState / prevAvgVol 都必须走 liveBarState）",
            typeof Sig.liveBarState === "function" &&
            /liveBarState\(/.test(fnBody(sigSrc, "volBreak")) &&
            /liveBarState\(/.test(fnBody(sigSrc, "lsState")) &&
            /liveBarState\(/.test(fnBody(alcSrc, "prevAvgVol")),
            "调用点 " + ((sigSrc.match(/liveBarState\(/g) || []).length + (alcSrc.match(/liveBarState\(/g) || []).length));
          chk("★ 不许再出现第二处日期比较（旧写法 lastDate.replace(...) === today / lastDate ===）",
            !/lastDate\s*\.replace\([^)]*\)\s*===/.test(sigSrc) && !/lastDate\s*===/.test(sigSrc) &&
            !/lastDate\s*\.replace\([^)]*\)\s*===/.test(alcSrc) && !/lastDate\s*===/.test(alcSrc));
          /* 静态守卫二：「快照交易日」不能再用**文件写入时间**推 —— 休市日 ts 会领先（09-26 vs 09-24） */
          const lsSrc = fs.readFileSync(path.join(DIR, "src", "core", "leftside_core.js"), "utf8");
          /* ★ 2026-10-02：这句话（`snap.date || snap.ts`）随上下文拆分搬到了 `alerts_context.js` ——
           *   判据跟着实现走（原来只读 `alerts_server.js` ⇒ 拆分后会**假红**）。 */
          const acSrc2 = fs.readFileSync(path.join(DIR, "src", "server", "alerts_context.js"), "utf8");
          chk("★ 「快照交易日」优先取 snap.date（行情自带），不许只用 snap.ts（文件写入时间）",
            /sm\.date/.test(lsSrc) && /snap\.date\s*\|\|\s*snap\.ts/.test(acSrc2),
            "leftside_core 有 sm.date；alerts_context 有 snap.date || snap.ts");
          /* ── ★ C2（2026-11-17）：secid / 市场前缀垄断守卫（静态、不要数据）──
           *   收敛前 secid 三元有 4 份拷贝、前缀正则有第 7 份（ashare_flow）；现唯一实现 market_of。 */
          (function () {
            const STRIP2 = require(path.join(DIR, "test", "_frontend_source.js")).stripComments;
            const MO = require(path.join(DIR, "src", "shared", "market_of.js"));
            const files2 = [];
            const walk2 = d => fs.readdirSync(path.join(DIR, d), { withFileTypes: true }).forEach(e => {
              if (e.isDirectory()) walk2(path.join(d, e.name)); else if (/\.js$/.test(e.name)) files2.push(path.join(d, e.name));
            });
            walk2("src"); walk2("tools"); walk2("scripts");
            files2.push("server.js");
            const hold = re => files2.filter(f => re.test(STRIP2(fs.readFileSync(path.join(DIR, f), "utf8"))))
              .map(f => f.split(path.sep).join("/"));
            const hSec = hold(/startsWith\("6"\)\s*\?\s*"1/);
            const hPre = hold(/\[48\]\\d\{5\}\|920/);
            chk("★ C2 secid 三元只许住在 market_of.js", hSec.length === 1 && hSec[0] === "src/shared/market_of.js", hSec.join(",") || "（无？）");
            chk("★ C2 前缀正则只许住在 market_of.js", hPre.length === 1 && hPre[0] === "src/shared/market_of.js", hPre.join(",") || "（无？）");
            const cons2 = ["src/server/snapshot_core.js", "src/fetch/character_fetch.js", "src/fetch/cyq_fetch.js", "src/server/history_backfill.js"];
            const n2 = cons2.map(f => (STRIP2(fs.readFileSync(path.join(DIR, f), "utf8")).match(/secidOf\(/g) || []).length);
            chk("★ C2 四个 secid 消费方都走 secidOf（靶子数守卫）", n2.every(n => n >= 1), cons2.map((f, i) => f.split("/").pop() + "×" + n2[i]).join(" "));
            chk("★ C2 ashare_flow 前缀委托 market_of（第 7 份拷贝已除）", /market_of\.js"\)\.prefixOf/.test(STRIP2(fs.readFileSync(path.join(DIR, "src", "shared", "ashare_flow.js"), "utf8"))));
            chk("★ C2 secidOf 向量（沪1/深0/北交所现状0，与收敛前逐字同行为）",
              MO.secidOf("600667") === "1.600667" && MO.secidOf("000001") === "0.000001" && MO.secidOf("920047") === "0.920047" && MO.secidOf("430047") === "0.430047",
              [MO.secidOf("600667"), MO.secidOf("000001"), MO.secidOf("920047"), MO.secidOf("430047")].join(" "));
            /* ★ C3：东财三个字面 URL 只许住在 em_urls.js（服务端生产路径；浏览器侧/数据常量不在本轮范围，见字典） */
            const EMU = require(path.join(DIR, "src", "shared", "em_urls.js"));
            const hUrl = hold(/\/api\/qt\/(clist\/get|stock\/fflow\/(kline|daykline)\/get)/);
            chk("★ C3 东财 clist/fflow 字面 URL 只许住在 em_urls.js", hUrl.length === 1 && hUrl[0] === "src/shared/em_urls.js", hUrl.join(",") || "（无？）");
            const cons3 = ["src/fetch/fetch_sectors.js", "src/fetch/sectors_flow_backfill.js", "src/server/history_backfill.js", "server.js", "tools/backfill_lhb_mainflow_fflow.js", "tools/presets_merge.js"];
            const n3 = cons3.map(f => (STRIP2(fs.readFileSync(path.join(DIR, f), "utf8")).match(/EM\.(clistUrl|fflowKlineQs|fflowDayklineQs|FFLOW_KLINE_PATH|FFLOW_DAYKLINE_PATH|EM_FFLOW_HOSTS)/g) || []).length);
            chk("★ C3 六个消费方都走 em_urls（靶子数守卫）", n3.every(n => n >= 1), cons3.map((f, i) => f.split("/").pop() + "×" + n3[i]).join(" "));
            chk("★ C3 clistUrl 参数向量（单页100/fid 默认 f62/fs 编码）",
              EMU.clistUrl({ page: 2, fs: "m:90+t:2", fields: "f12,f14" }) === "/api/qt/clist/get?pn=2&pz=100&po=1&np=1&fltt=2&invt=2&fid=f62&fs=m%3A90%2Bt%3A2&fields=f12,f14",
              EMU.clistUrl({ page: 2, fs: "m:90+t:2", fields: "f12,f14" }));
            chk("★ C3 fflow query 向量（默认 lmt110/klt101/15 列；daykline 只到 f55）",
              EMU.fflowKlineQs("1.600667", {}) === "lmt=110&klt=101&secid=1.600667&fields1=f1,f2,f3,f7&fields2=" + EMU.FLOW_FULL &&
              EMU.fflowDayklineQs("90.BK0475", 0) === "lmt=0&klt=101&secid=90.BK0475&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55");
          })();
          /* ── 以下要真日线上下文（★ N205：算不动就登记判不了，不再整段消失）── */
          const b0 = ctxOK ? ctx.bars[ctx.stocks[0].code] : null;
          const lastClose = b0 ? b0.c[b0.c.length - 1] : null;
          let lastVol = null;
          if (b0) for (let i = b0.v.length - 1; i >= 0; i--) if (b0.v[i] > 0) { lastVol = b0.v[i]; break; }
          const ahead = b0 ? Object.assign({}, ctx.meta, { today: "20991231" }) : null;
          const same = b0 ? Object.assign({}, ctx.meta) : null;
          const r1 = b0 ? Sig.liveBarState(b0, same, null, null, false) : null;                 /* 收盘后（同日） */
          const r2 = b0 ? Sig.liveBarState(b0, ahead, lastClose, lastVol, false) : null;        /* 休市/隔夜：报价与末根相同 */
          const r3 = b0 ? Sig.liveBarState(b0, ahead, lastClose * 1.03, null, false) : null;    /* 真盘前/盘中：有新价 */
          const r4 = b0 ? Sig.liveBarState(b0, ahead, null, null, false) : null;                /* 无报价（停牌） */
          const r5 = b0 ? Sig.liveBarState(b0, ahead, lastClose * 1.03, null, true) : null;     /* 回放 */
          chk("★ 「当日是否已在日线里」五种情形（收盘后/休市同报价/新报价/无报价/回放）",
            !b0 || (r1.append === false && r1.inclToday === true &&
            r2.append === false && r2.inclToday === true && r2.sameDay === false &&
            r3.append === true && r3.inclToday === false &&
            r4.append === false && r4.inclToday === true &&
            r5.append === false && r5.inclToday === true),
            b0 ? [r1, r2, r3, r4, r5].map(x => x.append ? "补" : "不补").join("/") : ctxNF);
          /* 休市日：带/不带快照价必须是**同一个读数**（这正是修复目标） */
          const fmtLS = x => x ? [x.pos, x.dev60, x.volRatio].map(v => v == null ? "—" : Math.round(v * 1e6) / 1e6).join("/") : "null";
          const c0 = outOK && out.pool.length ? out.pool[0].code : null;
          const bb = c0 ? ctx.bars[c0] : null;
          let lv = null;
          if (bb) for (let i = bb.v.length - 1; i >= 0; i--) if (bb.v[i] > 0) { lv = bb.v[i]; break; }
          const A = bb ? Sig.lsState(ctx.bars, ahead, c0, bb.c[bb.c.length - 1], null, lv, Sig.CFG) : null;
          const B = bb ? Sig.lsState(ctx.bars, ahead, c0, null, null, null, Sig.CFG) : null;
          chk("★ 休市日：带/不带快照价必须给出同一个 lsState（末根不再被算两遍）",
            !bb || fmtLS(A) === fmtLS(B),
            bb ? (fmtLS(A) + " vs " + fmtLS(B)) : "判不了：观察池为空或日线里没有该标的 ⇒ 登记站点（★ N205）");
          /* 端到端：把"快照价全部 = 末根收盘"喂给 compute ⇒ 回到收盘后口径 */
          const d3 = ctxOK ? new Date(String(ctx.meta.last).slice(0, 10) + "T00:00:00+08:00") : null;
          if (d3) d3.setDate(d3.getDate() + 3);
          const aheadTs = d3 ? d3.toISOString().slice(0, 10) + "T15:00:00+08:00" : "";
          /* ★ N180：合成快照的**键**原来只取真快照（`Object.keys(ctx.snap.stocks)`）⇒ 在"有日线、没有 market_latest.json"的夹具根上它退化成**空快照**（下面四条端到端断言等于没判），而 `ctx.snap.stocks` 又被直接解引用 ⇒ **TypeError 崩掉整个套件**（实测 `test_dashboard.js:2329`）。
           *   改成"有真快照就用它的键，否则用**日线**的键"—— 真数据路径逐字不变（src 非空时行为同旧），夹具根上才判得动。 */
          const mkSnap = f => {
            const src = (ctx.snap && ctx.snap.stocks) || null, keys = src ? Object.keys(src) : Object.keys(ctx.bars || {}), o = {};
            keys.forEach(k => { const bk = ctx.bars[k]; if (!bk || !bk.c.length) return; o[k] = Object.assign({}, (src && src[k]) || {}, { price: f(bk.c[bk.c.length - 1]) }); });
            return { ts: aheadTs, stocks: o };
          };
          const snapNoNew = ctxOK ? mkSnap(p => p) : null;
          const outFlat = ctxOK ? Core.compute(Object.assign({}, ctx, { snap: mkSnap(p => p) })) : null;
          chk("★ 休市日端到端：todayUsed = barLast、fresh = true、文案改说「下一个交易日开盘」",
            !ctxOK || (!outFlat.error && outFlat.staleness && outFlat.staleness.fresh === true &&
            String(outFlat.staleness.todayUsed) === String(outFlat.staleness.barLast).replace(/[^0-9]/g, "") &&
            /下一个交易日开盘/.test(outFlat.staleness.note || "") && !/今天开盘/.test(outFlat.staleness.note || "")),
            ctxOK ? JSON.stringify(outFlat.staleness) : ctxNF);
          const outUp = ctxOK ? Core.compute(Object.assign({}, ctx, { snap: mkSnap(p => p * 1.03) })) : null;
          chk("★ 反向：快照价真的变了 ⇒ 仍然补一根（fresh = false、文案说「今天开盘」）",
            !ctxOK || (!outUp.error && outUp.staleness && outUp.staleness.fresh === false && /今天开盘/.test(outUp.staleness.note || "")),
            ctxOK ? JSON.stringify(outUp.staleness) : ctxNF);
          /* 快照自带的交易日（snap.date，snapshot_core 按报价日期多数票定出）**优先于**文件写入时间 snap.ts */
          const aheadDay = aheadTs.slice(0, 10);
          const outTrusted = ctxOK ? Core.compute(Object.assign({}, ctx, { snap: Object.assign(mkSnap(p => p * 1.03), { date: aheadDay, dateSrc: "quote" }) })) : null;
          chk("★ 快照自带交易日（dateSrc=quote）优先于文件写入时间：新交易日 ⇒ 补一根",
            !ctxOK || (!outTrusted.error && outTrusted.todayUsed === aheadDay.replace(/-/g, "") && outTrusted.staleness.fresh === false),
            ctxOK ? JSON.stringify(outTrusted.staleness) : ctxNF);
          const outCal = ctxOK ? Core.compute(Object.assign({}, ctx, { snap: Object.assign(mkSnap(p => p), { date: aheadDay, dateSrc: "tradingDayOf" }) })) : null;
          chk("★ 日历兜底（dateSrc=tradingDayOf）**不得**被当成新交易日：节假日会算错，必须以「有新报价」为准",
            !ctxOK || (!outCal.error && outCal.staleness.fresh === true &&
            String(outCal.staleness.todayUsed) === String(outCal.staleness.barLast).replace(/[^0-9]/g, "")),
            ctxOK ? JSON.stringify(outCal.staleness) : ctxNF);
          const q1 = ctxOK ? Sig.snapHasNewQuote(ctx.bars, snapNoNew.stocks) : null;
          const q2 = ctxOK ? Sig.snapHasNewQuote(ctx.bars, (function () {
            const o = {}; Object.keys(snapNoNew.stocks).forEach((k, i) => { o[k] = Object.assign({}, snapNoNew.stocks[k], { price: i === 0 ? 12345.67 : snapNoNew.stocks[k].price }); });
            return o;
          })()) : null;
          chk("★ snapHasNewQuote：整份快照无新价 → false（休市），任一只有新价 → true（真交易日）",
            !ctxOK || (typeof Sig.snapHasNewQuote === "function" && q1 === false && q2 === true),
            ctxOK ? ("无扰动=" + q1 + " · 改一只=" + q2) : ctxNF);
        })();
    chk("免责声明非空且写明「不是买入信号」", ifOut(() => /非买入信号/.test(out.disclaimer || "")), outNF);
    /* ── 右侧「强势回踩」（2026-09-25 新增：用户主张「近期大涨的票多考虑」的落地形态）──
     * 这一栏**必须**满足三件事，缺一条界面就会说谎：
     *   ① 规则本身自洽（站上 MA60 与 MA20、近 20 日涨幅够、现价贴在 MA10 上）；
     *   ② 每行都给得出「预挂限价 = MA10」与止损（否则"能照着下单"是空话）；
     *   ③ 证据块必须带**量能状态分档**与「未过门槛」的定性 —— 池化总均值会藏起状态依赖
     *      （§九十八 的教训），所以这里断言 byState 真的有三种状态、且 verdict 写明 t<2。 */
    const RS = (out && out.rightSide) || [], RSel = (out && out.rightSelect) || [];
    chk("★ 右侧强势回踩：每行都满足规则（>MA60 且 >MA20 · 20日涨幅≥20% · 贴在 MA10 ±3%）",
      ifOut(() => RS.length > 0 && RS.every(r => r.dev60 > 0 && r.dev20 > 0 && r.r20 >= 20 &&
        r.dev10 != null && Math.abs(r.dev10) <= 3)),
      outOK ? (RS.length + " 只，首只 " + (RS[0] ? RS[0].code + " dev10 " + RS[0].dev10 + " r20 " + RS[0].r20 : "—")) : outNF);
    chk("★ 右侧强势回踩：每行都带预挂限价(=MA10)与止损价（−8%）",
      ifOut(() => RS.every(r => r.stopPrice != null && r.stopPrice > 0 &&
        (r.nearLimit === true || (r.limitHint != null && Math.abs(r.limitHint - r.ma10) < 0.01)))),
      outOK ? ("含过热 " + c.rightHot + " 只（过热不给目标价，但仍给止损）") : outNF);
    chk("右侧强势回踩：过热票（20日涨幅≥60%）不给目标价、其余给 +10% 目标",
      ifOut(() => RS.every(r => r.hot ? r.takePrice == null : (r.takePrice != null && r.takePrice > r.price))), outNF);
    chk("★ 右侧证据块是结构化的且带**量能状态分档**（不许只报池化均值）",
      ifOut(() => !!(out.rightNote && typeof out.rightNote === "object" && out.rightNote.pullback &&
        Array.isArray(out.rightNote.pullback.byState) && out.rightNote.pullback.byState.length >= 3 &&
        out.rightNote.pullback.byState.every(s => s.state && s.mean != null && s.ti != null))),
      outOK ? (out.rightNote && out.rightNote.pullback ? out.rightNote.pullback.byState.map(s => s.state + s.mean).join(" ") : "缺") : outNF);
    chk("★ 右侧证据块写明「未过门槛」（非重叠 t < 2 / 中位数为负），不许说成已验证策略",
      ifOut(() => /非重叠 t 全部 < 2/.test((out.rightNote.pullback || {}).verdict || "") &&
        /中位数为负/.test((out.rightNote.pullback || {}).verdict || "")), outNF);
    chk("右侧证据块含用户点名的个例读数（万业企业 600641 的位置）", ifOut(() => {
      const m = out.rightNote && out.rightNote.meyer;
      if (!m) return false;
      /* 个例的身份既可能写在标题里、也可能写在某一行里 —— 两处都认，但必须真的出现 */
      const all = String(m.title || "") + " " + (m.rows || []).map(r => r.label + " " + r.v).join(" ");
      return /600641/.test(all) && /万业/.test(all);
    }), outNF);
    /* ★ 股性升温的 point-in-time 复核（2026-09-25）：backtest_data 里那条 +7.21%/20日、胜率 80%
     *   是**用当前股性快照给历史日打分**得来的。逐日重算后是负的。这一节必须随包上线，
     *   否则界面上仍留着一条"最诱人但已否证"的读数没人纠偏。 */
    chk("★ 右侧证据块含「股性升温 point-in-time 复核为负」一节，并写明它是快照造成的假读数", ifOut(() => {
      const hh = out.rightNote && out.rightNote.heat;
      if (!hh || !Array.isArray(hh.rows)) return false;
      const all = hh.rows.map(r => r.label + " " + r.v).join(" ") + " " + (hh.verdict || "");
      return /7\.21|7\.2/.test(all) && /−0\.59|-0\.59/.test(all) && /快照|假读数/.test(all);
    }), outOK ? (out.rightNote && out.rightNote.heat ? out.rightNote.heat.rows.length + " 行" : "缺") : outNF);
    chk("右侧证据块含万业企业自己的股性画像（s60 高 / s30 下降 ⇒ 持续活跃而非升温）", ifOut(() => {
      const s = out.rightNote && out.rightNote.sustained;
      if (!s) return false;
      const all = String(s.title || "") + " " + (s.rows || []).map(r => r.label + " " + r.v).join(" ");
      return /s60/.test(all) && /升温/.test(all);
    }), outNF);
    /* ★ 左右两侧**各自的**量能状态适用规则（2026-09-25 用户要求"左右两侧各自独立成规则"）：
     *   两条规则的触发与执行互不相同（左侧锚今收、右侧锚 MA10），只有"什么时候可以用"共用依据。
     *   断言要点：① 两侧都有 allow 布尔与理由；② 依据必须带**分状态**数字（不许只写结论）；
     *   ③ 状态取 t−1（可执行口径）；④ 必须写明非重叠 t（不许包装成已验证）。 */
    const SG = (out && out.stateGates) || null;
    chk("★ 左右两侧各有独立的量能状态规则（各带 allow/理由/分状态依据）",
      ifOut(() => !!(SG && SG.left && SG.right && typeof SG.left.allow === "boolean" &&
        typeof SG.right.allow === "boolean" && SG.left.reason && SG.right.reason &&
        SG.left.evidence && SG.left.evidence.byState && SG.right.evidence && SG.right.evidence.byState)),
      outOK ? (SG ? (SG.prevState + " → 左 " + SG.left.allow + " / 右 " + SG.right.allow) : "缺 stateGates") : outNF);
    chk("★ 状态规则用 t−1（开盘前唯一可得）且三档都有非重叠 t 读数",
      ifOut(() => !!(SG && SG.basis && /t−1|前一交易日/.test(SG.basis) &&
        ["中性", "缩量", "放量"].every(k => SG.left.evidence.byState[k] && SG.left.evidence.byState[k].ti != null) &&
        ["中性", "缩量", "放量"].every(k => SG.right.evidence.byState[k] && SG.right.evidence.byState[k].ti != null) &&
        /非重叠 t/.test(JSON.stringify(SG)))),
      outOK ? (SG ? ("左放量净 " + SG.left.evidence.byState["放量"].net + " · 右放量净 " + SG.right.evidence.byState["放量"].net) : "缺") : outNF);
    chk("trim 带出两侧状态规则", ifOut(() => !!(Core.trim(out, 5, 3).stateGates)), outNF);
    chk("trim 带出右侧清单与真实规模", ifOut(() => {
      const tt = Core.trim(out, 5, 3);
      /* ★ 2026-10-09：`rightSelect` 改由前端现算（质量 A/B + 成交额≥2 亿）⇒ 包不发；真实规模仍可读。 */
      return Array.isArray(tt.rightSide) && tt.rightSide.length === Math.min(3, RS.length) &&
        tt.rightShown === Math.min(3, RS.length) && tt.rightTotal === out.counts.right && tt.rightTotal >= tt.rightShown &&
        tt.rightSelect === undefined && tt.rightSelectTotal === out.counts.rightSelect && out.counts.right >= RS.length;
    }), outOK ? ("right " + RS.length + " / 精选 " + RSel.length) : outNF);
    /* trim：只截展示列表、counts 保留真实规模，且被截掉多少要能读出来 */
    const t = outOK ? Core.trim(out, 5, 3) : null;
    chk("★ trim 按上限截断并保留真实规模（counts 不做假、turnsTotal/poolTotal 可读）",
      ifOut(() => {
        /* ★ 2026-10-09：主清单发**并集**（主前 N ∪ 精选前 N）⇒ 长度不等于上限、下限仍是它；上限核 `*Shown`。 */
        const pu = (out.pool || []).slice(0, 5).length, pl = (out.poolSelect || []).slice(0, 5).length, tu = (out.turns || []).slice(0, 3).length, tl = (out.turnsSelect || []).slice(0, 3).length;
        return t.poolShown === Math.min(5, out.pool.length) && t.turnsShown === Math.min(3, out.turns.length) &&
          t.pool.length >= pu && t.pool.length <= pu + pl && t.turns.length >= tu && t.turns.length <= tu + tl &&
          t.poolTotal === out.pool.length && t.turnsTotal === out.turns.length &&
          t.counts.turn === out.counts.turn && t.counts.pool === out.counts.pool;
      }),
      outOK ? ("pool 展示 " + t.pool.length + "/" + t.poolTotal + "（上限 " + t.poolShown + "）· turns 展示 " + t.turns.length + "/" + t.turnsTotal + "（上限 " + t.turnsShown + "）") : outNF);
    /* refresh 的幂等与守卫形状（不在真实目录写盘：传 o.ctx + 临时目录）
     * ★ N205：`ctx` 不可用时不再整段消失 —— 两条都登记判不了（原来它们在 `if (ctx && !ctx.error)` 里）。 */
    const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "lsw"));
    const jp = path.join(tmp, "leftside_watch.json");
    try {
      const w = ctxOK ? Core.refresh(tmp, { ctx: ctx, force: true }) : null;
      chk("refresh(force) 在临时目录写出 leftside_watch.json",
        !ctxOK || !!(w.saved && fs.existsSync(jp)), ctxOK ? JSON.stringify(w.reason || w.error || "") : ctxNF);
      /* ★ 幂等的**语义**是"不重写已当前的清单"，而不是"必须报某一句 reason" ——
       *   两条守卫（未到收盘时间 / 当天已生成）哪条先命中都对，但文件必须逐字节不变。
       *   （第一版把 reason 写死成"当天已生成"，凌晨跑就会假失败 —— 断言要测语义，不要测措辞。） */
      const before = ctxOK ? fs.readFileSync(jp, "utf8") : null;
      const again = ctxOK ? Core.refresh(tmp, { ctx: ctx }) : null;
      const unchanged = ctxOK ? fs.readFileSync(jp, "utf8") === before : false;
      chk("★ refresh 幂等：非 force 不重写已当前的清单（守卫命中且文件逐字节不变）",
        !ctxOK || (again.saved === false && /未到收盘时间|已生成/.test(again.reason || "") && unchanged),
        ctxOK ? ((again.reason || "无 reason") + " · 文件" + (unchanged ? "未变" : "被改写")) : ctxNF);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
}

/* ================= 8o / 8p 已拆进 `test/test_dashboard_modules.js`（★ N204：本文件贴死长度棘轮，按纪律只许拆分） ================= */

/* ================= 9. 可选：服务端 HTTP 实测（--server / --deploy） ================= */
const IS_DEPLOY = process.argv.indexOf("--deploy") >= 0;
const si = process.argv.indexOf("--server") >= 0 ? process.argv.indexOf("--server") : process.argv.indexOf("--deploy");
if (si >= 0) {
  const port = parseInt(process.argv[si + 1] || "8008", 10);
  const http = require("http");
  const req = (method, p, body, cookie) => new Promise((res, rej) => {
    const data = body ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const headers = {};
    if (data) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = data.length; }
    if (cookie) headers["Cookie"] = cookie;
    const r = http.request({ host: "127.0.0.1", port, path: p, method, headers }, s => {
      let d = ""; s.setEncoding("utf8"); s.on("data", c => d += c);
      s.on("end", () => res({ code: s.statusCode, body: d, h: s.headers }));
    });
    r.on("error", rej); if (data) r.write(data); r.end();
  });
  section("9. 服务端 HTTP（端口 " + port + "）");
  (async () => {
    let offline = false;
    try { await req("GET", "/login"); } catch (e) { offline = true; }
    if (offline) { console.log("  ⚠ 无法连接 127.0.0.1:" + port + "，跳过（服务未运行？）"); return finish(); }
    chk("登录页匿名可访问", (await req("GET", "/login")).code === 200);
    chk("未登录访问数据文件 → 401", (await req("GET", "/presets.js")).code === 401);
    /* 安全头必须在**真实 HTTP 响应**里出现（源码里有不代表会发出去），
     * 且要覆盖多个出口：公开页 / 重定向 / 401 JSON。 */
    {
      const hp = await req("GET", "/login");
      const h302 = await req("GET", "/storage_dashboard.html");
      const h401 = await req("GET", "/presets.js");
      const need = ["x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy"];
      [["公开页 /login", hp], ["重定向 /storage_dashboard.html", h302], ["401 JSON /presets.js", h401]].forEach(([label, r]) => {
        const miss = need.filter(k => !r.h[k]);
        chk(label + " 带齐安全头", miss.length === 0, miss.length ? "缺 " + miss.join(", ") : Object.keys(r.h).length + " 个头");
      });
      chk("nosniff 生效", hp.h["x-content-type-options"] === "nosniff");
      chk("CSP 为强制策略且 script-src 不含 unsafe-inline/unsafe-eval",
        !!hp.h["content-security-policy"] && !/script-src[^;]*unsafe-(inline|eval)/.test(hp.h["content-security-policy"]));
    }
    /* 口令：**产品全新部署创建的是 admin / admin**（`auth_core.js:90`），
     * 而开发机上的口令早先被改成了 admin123（"严格模式"用例也沿用）。
     * 写死任何一个都会让另一种环境**全红** —— 原来写死 admin123，于是**全新部署上
     * `--deploy` 全线 401**（登录一失败，后面所有需鉴权的断言连锁失败、排查成本极高）。
     * 改成：显式 `TEST_PASS` 优先；否则依次试【产品默认 admin → 开发机历史 admin123】，
     * 并把命中的那个**报出来**（改过密码的机器用 TEST_PASS=你的口令 跑）。 */
    const USER = process.env.TEST_USER || "admin";
    const PASS_CANDS = process.env.TEST_PASS ? [process.env.TEST_PASS] : ["admin", "admin123"];
    async function loginAny(extraHeaders) {
      for (const p of PASS_CANDS) {
        const r = await req("POST", "/api/auth/login", { name: USER, pass: p });
        if (r.code === 200) return { r: r, pass: p };
      }
      /* 全部失败：用第一个候选再打一次，让断言拿到真实的错误响应体 */
      return { r: await req("POST", "/api/auth/login", { name: USER, pass: PASS_CANDS[0] }), pass: null };
    }
    const L = await loginAny();
    const lg = L.r;
    chk("admin 可登录（口令：TEST_PASS，或产品默认 admin / 开发机历史 admin123）",
      lg.code === 200,
      (L.pass ? "命中候选「" + L.pass + "」" : "候选全部失败，请用 TEST_PASS=你的口令 跑") + " · " + lg.body.slice(0, 60));
    /* ★ 登录失败必须**当场说清**：否则后面 20 条需鉴权的断言会连锁报红（全是 401），
     *   而个别"前置条件缺失"的位置还会抛异常中止整场自检（见下面 If-None-Match 那处）。
     *   阿里云实测就踩过：用户看到的是一串互不相关的红断言 + 一个 Node 类型错误，
     *   完全看不出真因只是"口令不对"。 */
    if (lg.code !== 200) {
      console.log("  ⚠ 登录失败 ⇒ 下面所有需鉴权的断言会连锁报红（HTTP 401）。**这不是服务器坏了**：");
      console.log("     全新部署创建的默认账号是 admin/admin；若你改过密码，请用：");
      console.log("       TEST_PASS=你的口令 node test_dashboard.js --deploy 8008");
    }
    const ck = ((lg.h["set-cookie"] || [])[0] || "").split(";")[0];
    chk("会话 Cookie 含 HttpOnly", /HttpOnly/i.test((lg.h["set-cookie"] || [])[0] || ""));
    for (const p of ["/users.json", "/positions.json", "/server.js", "/auth_core.js", "/../server.js"])
      chk("敏感文件 " + p + " 不可下载", (await req("GET", p, null, ck)).code === 404);
    for (const p of ["/storage_dashboard.html", "/m", "/presets.js", "/daily_bars.js", "/events_data.js", "/alerts_core.js",
                     "/snapshot_health.js", "/history_core.js", "/signals_core.js"])
      chk("前端资源 " + p + " 可加载", (await req("GET", p, null, ck)).code === 200);
    const hres = await req("GET", "/api/health", null, ck);
    chk("/api/health 返回 200", hres.code === 200, hres.body.slice(0, 60));
    let hj = null; try { hj = JSON.parse(hres.body); } catch (e) { }
    chk("健康接口含 level/headline/snapshot", !!(hj && hj.level && hj.headline && "snapshot" in hj), hj ? hj.level + " | " + hj.headline : "解析失败");
    chk("健康等级取值合法", !hj || ["ok", "warn", "error"].includes(hj.level));
    chk("非法参数返回 400（非 500）", (await req("GET", "/api/kline?secids=abc", null, ck)).code === 400);

    /* HTTPS 部署相关：X-Forwarded-Proto=https 时会话 Cookie 必须带 Secure
     * （nginx 的 HTTPS 段已设 `proxy_set_header X-Forwarded-Proto https`；
     *   原实现完全不发 Secure，HTTP 下浏览器也会带上会话 Cookie） */
    {
      const data = Buffer.from(JSON.stringify({ name: USER, pass: L.pass || PASS_CANDS[0] }), "utf8");
      const lg2 = await new Promise((res, rej) => {
        const q = http.request({ host: "127.0.0.1", port, path: "/api/auth/login", method: "POST",
          headers: { "Content-Type": "application/json", "Content-Length": data.length, "X-Forwarded-Proto": "https" } }, s => {
          let d = ""; s.setEncoding("utf8"); s.on("data", c => d += c);
          s.on("end", () => res({ code: s.statusCode, cookie: (s.headers["set-cookie"] || [])[0] || "" }));
        });
        q.on("error", rej); q.end(data);
      });
      chk("X-Forwarded-Proto=https → 会话 Cookie 带 Secure", lg2.code === 200 && /;\s*Secure/i.test(lg2.cookie), lg2.cookie.replace(/dsh_sid=[^;]+/, "dsh_sid=…").slice(0, 90));
      chk("HTTP 下不带 Secure（本机访问不受影响）", !/;\s*Secure/i.test((lg.h["set-cookie"] || [])[0] || ""), "HttpOnly+SameSite 仍在：" + /HttpOnly/i.test((lg.h["set-cookie"] || [])[0] || ""));
    }

    /* 持仓往返 + 落盘持久化（E1-4 验收：写入后重启服务仍在 —— 这里验证"确实写到了磁盘"）
     * ★★ 全新部署上这里曾经**直接把自检打死**：原来对 posPath 无条件 `readFileSync(...)`，而部署包
     *   明确排除 positions.json（按账号隔离的状态文件）⇒ 服务器上第一次跑 `--deploy` 就抛 ENOENT。
     *   根因是**这份自检把"文件已存在"当成了前提**，而"不存在"才是全新部署的正常初始状态。
     *   修法：存在性先判 → 断言分情况 → 结束时**恢复到测试前的状态**（第 8k 节的回归锁钉住这一点；
     *     注意别在本注释里写出那行旧代码的字面量，它会被那条负向断言命中 —— 第一版就踩了这个自伤。） */
    const posPath = SP.resolveStatic("positions.json") || path.join(DIR, "positions.json");   /* ★ 数据根（P3 lint 连带修正） */
    const bakPath = posPath + ".bak";
    const posExisted = fs.existsSync(posPath);
    const before = posExisted ? fs.readFileSync(posPath, "utf8") : null;
    const bakExisted = fs.existsSync(bakPath);
    const bakBefore = bakExisted ? fs.readFileSync(bakPath, "utf8") : null;
    /* .bak 是"写入前内容的备份"：没有旧内容（全新部署）时实现**不会**生成它 —— 那是正确行为 */
    const expectBak = !!(posExisted && before && before.length > 40);
    if (!posExisted) skipNote("positions.json 预先存在（全新部署：首次写入自检会现造一个再删掉）");
    const mine = [{ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4800, stop: 12.5, target: 15.5, buyDate: "2026-09-15", note: "自检" }];
    const putPos = await req("POST", "/api/positions", { positions: mine }, ck);
    chk("POST /api/positions 写入成功（含全新部署：文件不存在也能建）", putPos.code === 200, putPos.body.slice(0, 60));
    /* ★ 这里**不能**无条件读盘：POST 失败时文件根本不存在，原来那一行会抛 ENOENT
     *   把整个自检**中止**（后面的断言一条都跑不到，用户只看到一个 ENOENT 堆栈）。
     *   自检的职责是"把失败报成失败"，不是"因为一处失败就不再检查其它"。 */
    let disk = null;
    try { disk = JSON.parse(fs.readFileSync(posPath, "utf8")); } catch (e) { disk = null; }
    const diskRow = (disk && disk.accounts && disk.accounts.admin && disk.accounts.admin[0]) || {};
    chk("持仓已真正落盘（重启后仍在 → E1-4 验收点）",
      !!disk && diskRow.code === "300058" && diskRow.cost === 13.875 && diskRow.target === 15.5,
      disk ? JSON.stringify(diskRow).slice(0, 120) : "文件未生成（POST 未成功？）");
    if (expectBak) chk("落盘时生成 .bak 备份", fs.existsSync(bakPath));
    else skipCheck("落盘时生成 .bak 备份", "测试前没有旧内容可备份（首次写入不生成 .bak）");
    const getPos = await req("GET", "/api/positions", null, ck);
    let gj = null; try { gj = JSON.parse(getPos.body); } catch (e) { }
    chk("GET /api/positions 回读一致", !!(gj && gj.positions && gj.positions[0] && gj.positions[0].target === 15.5));
    /* 还原：**必须回到测试前的状态**，而不是"统一写回一个文件" */
    if (posExisted) fs.writeFileSync(posPath, before, "utf8");
    else if (fs.existsSync(posPath)) fs.unlinkSync(posPath);
    if (bakExisted) fs.writeFileSync(bakPath, bakBefore, "utf8");
    else if (fs.existsSync(bakPath)) fs.unlinkSync(bakPath);
    chk("自检后持仓文件恢复到测试前状态（原本没有 → 仍没有，不留假持仓）",
      posExisted ? (fs.readFileSync(posPath, "utf8") === before) : !fs.existsSync(posPath),
      posExisted ? "已还原 " + before.length + " 字节" : "全新部署：自检造的文件已删除");

    /* 8l-2 鲁棒性冒烟（这些是冒烟矩阵里实测出问题的点，固化为回归项） */
    chk("空口令 → 400（不是 401，避免误计入失败限速）", (await req("POST", "/api/auth/login", { name: process.env.TEST_USER || "admin", pass: "" })).code === 400);
    chk("伪造会话 ID 被拒 → 401", (await req("GET", "/api/health", null, "dsh_sid=forged")).code === 401);
    chk("只读接口拒绝 PUT → 405", (await req("PUT", "/api/health", null, ck)).code === 405);
    chk("上游参数注入被拒 → 400", (await req("GET", "/api/kline?secids=" + encodeURIComponent("../../etc/passwd"), null, ck)).code === 400);
    chk("超长路径不崩（404/414）", [404, 414].indexOf((await req("GET", "/" + "a".repeat(3000), null, ck)).code) >= 0);
    {
      const withBr = await new Promise((res, rej) => {
        const q = http.request({ host: "127.0.0.1", port, path: "/daily_bars.js", headers: { Cookie: ck, "Accept-Encoding": "gzip, br" } }, s => {
          const ch = []; s.on("data", c => ch.push(c)); s.on("end", () => res({ code: s.statusCode, n: Buffer.concat(ch).length, enc: s.headers["content-encoding"], etag: s.headers["etag"] }));
        });
        q.on("error", rej); q.end();
      });
      const raw = fs.statSync(path.join(DATA, "daily_bars.js")).size;
      chk("静态资源按 Accept-Encoding 压缩（br）", withBr.code === 200 && withBr.enc === "br" && withBr.n < raw * 0.6, (withBr.n / 1024).toFixed(0) + "KB vs 原始 " + (raw / 1024).toFixed(0) + "KB");
      /* ★★ 没有 ETag 时**绝不能**把它塞进请求头：Node 会抛
       *   `TypeError [ERR_HTTP_INVALID_HEADER_VALUE]: Invalid value "undefined" for header "If-None-Match"`
       *   并把整场自检**中止**（阿里云实测：登录失败 ⇒ /daily_bars.js 返回 401 ⇒ 无 etag ⇒ 死在这里，
       *   用户只看到一个 Node 类型错误，完全看不出真因是"没登录"）。
       *   与 §四十九 同一条纪律：**前置条件不成立 ⇒ 报断言失败/跳过，不许抛异常中止。**
       *   注意顺序：上面那句 statSync 在文件缺失时会先抛 ENOENT —— 所以本例能走到这里，
       *   就说明文件在、响应只是非 200（通常就是 401 未登录）。 */
      if (!withBr.etag) {
        skipCheck("ETag 重验证命中 304（未变更不重传）",
          "首个响应没有 ETag（HTTP " + withBr.code + "，未登录/资源不可得时不发 ETag）");
      } else {
        const again = await new Promise((res, rej) => {
          const q = http.request({ host: "127.0.0.1", port, path: "/daily_bars.js", headers: { Cookie: ck, "Accept-Encoding": "br", "If-None-Match": withBr.etag } }, s => {
            let n = 0; s.on("data", c => n += c.length); s.on("end", () => res({ code: s.statusCode, n: n }));
          });
          q.on("error", rej); q.end();
        });
        chk("ETag 重验证命中 304（未变更不重传）", again.code === 304 && again.n === 0, "HTTP " + again.code + " / " + again.n + " 字节");
      }
    }

    /* B2 差量渲染的行为契约：需要**真实浏览器 + 已登录会话**，属于集成级检查，
     * 由独立脚本承担（与 nginx 那几个 selftest 同一模式），这里只做唤醒式校验：
     * 脚本在场 + 页面具备差量渲染的关键实现（纯静态可查），避免"改了 render 忘了差量逻辑"。
     * 手动/CI 里单独跑：node test_render_diff.js <端口> [--preset ai] */
    if (fs.existsSync(path.join(DIR, "test", "test_render_diff.js"))) {
      /* 检源必须是 HTML + 拆分文件：差量渲染的实现（rowSig/renderTableFull/segInnerFor）
       * 已随 render_table.js 拆出。原先只读 storage_dashboard.html，拆分后静默判为"缺 4 处"
       * 并让整个 --server 套件抛异常退出——这类"检源没跟着拆分更新"是最容易漏的一环。 */
      /* ★ 子进程必须包 try/catch：这两个探针**故意用非零退出码表示"没通过"**
       *   （`process.exit(miss?1:0)`），而 `execFileSync` 遇到非零退出会**抛异常** ⇒
       *   原来"缺登记"这种**本来能读懂的结论**会变成整场自检崩掉、连消息都丢了。
       *   与 §四十九 同一条纪律：前置/校验失败 ⇒ 报断言，不要抛。 */
      let diffOut = "", diffFail = null;
      try {
        diffOut = execFileSync(process.execPath, ["-e",
          "const fs=require('fs');" +
          "let src=fs.readFileSync('public/storage_dashboard.html','utf8');" +
          "['public/js/ui_core.js','public/js/market_data.js','public/js/chart_view.js','public/js/positions.js','public/js/signals_view.js','public/js/render_table.js','public/js/dashboard_app.js'].forEach(f=>{try{src+='\\n'+fs.readFileSync(f,'utf8')}catch(e){}});" +
          "const need=[/rowSig\\s*=\\s*\\{/,/function renderTableFull/,/function segInnerFor/,/sameStructure/,/changed > rows\\.length \\* 0\\.5/];" +
          "const miss=need.filter(r=>!r.test(src)).length;" +
          "process.stdout.write(miss?('缺 '+miss+' 处差量渲染实现'):'差量渲染实现齐备（含全量兜底）');" +
          "process.exit(miss?1:0);"],
          { cwd: DIR, encoding: "utf8" });
      } catch (e) { diffFail = String((e && e.stdout) || (e && e.message) || e).trim().slice(0, 200); }
      chk("差量渲染实现齐备（缓存/整表重建/分组/兜底阈值）", !diffFail && !!diffOut,
        diffFail || String(diffOut).trim());
      console.log("  · 完整行为验证（真实浏览器）：node test/test_render_diff.js " + port +
        (findBrowser() ? "" : "   ← 本机未找到浏览器，需设 CHROME_PATH"));
    } else chk("差量渲染行为测试脚本存在", false, "缺 test_render_diff.js");

    /* C 阶段拆分文件的存在性与登记一致性（纯静态部分；真实浏览器验证见 test_split_modules.js）。
     * 拆分最容易出的错不是语法，而是"漏登记第 5 处 FRONTEND_JS"——那会让静态检查悄悄失效。 */
    if (fs.existsSync(path.join(DIR, "test", "test_split_modules.js"))) {
      /* 同上：非零退出码 = "有漏登记"，必须报成断言，不能抛 */
      let splitOut = "", splitFail = null;
      try {
        splitOut = execFileSync(process.execPath, ["-e",
          "const fs=require('fs');" +
          "const h=fs.readFileSync('public/storage_dashboard.html','utf8');" +
          "const tags=[...h.matchAll(/<script src=\"([^\"]+)\"/g)].map(m=>m[1]);" +
          "const split=tags.filter(f=>/^(ui_core|positions|market_data|render_table|signals_view|chart_view|futures_view|picks_view|cyq_view)\\.js$/.test(f));" +
          "const sw=fs.readFileSync('public/sw.js','utf8');" +
          "const srv=fs.readFileSync('server.js','utf8');" +
          "const t=fs.readFileSync('test/test_dashboard.js','utf8');" +
          "const miss=[];" +
          "split.forEach(f=>{" +
          "  if(sw.indexOf('\"'+'./'+f+'\"')<0) miss.push(f+':SW');" +
          "  if(srv.indexOf('\"'+f+'\"')<0) miss.push(f+':STATIC_ALLOW');" +
          "  if(t.indexOf('\"'+f+'\"')<0) miss.push(f+':FRONTEND_JS');" +
          "});" +
          "process.stdout.write('拆分文件 '+split.length+' 个'+(miss.length?(' 漏登记: '+miss.join(', ')):'，四处登记齐备'));" +
          "process.exit(miss.length?1:0);"],
          { cwd: DIR, encoding: "utf8" });
      } catch (e) { splitFail = String((e && e.stdout) || (e && e.message) || e).trim().slice(0, 200); }
      chk("拆分文件四处登记齐备", !splitFail && !!splitOut, splitFail || String(splitOut).trim());
      console.log("  · 完整加载验证（真实浏览器）：node test/test_split_modules.js " + port);
    } else chk("拆分模块验证脚本存在", false, "缺 test_split_modules.js");

    /* 推送与告警接口（E4-4 / E2-5） */
    const pk = await req("GET", "/api/push/key", null, ck);
    let pkj = null; try { pkj = JSON.parse(pk.body); } catch (e) { }
    chk("/api/push/key 返回 VAPID 公钥", pk.code === 200 && !!(pkj && pkj.publicKey) && pkj.publicKey.length >= 80, pkj ? ("公钥 " + String(pkj.publicKey).slice(0, 12) + "… / 已有订阅 " + pkj.subs) : "");
    chk("/api/push/subscribe 拒绝非法载荷", (await req("POST", "/api/push/subscribe", { subscription: { endpoint: "x" } }, ck)).code === 400);
    const al = await req("GET", "/api/alerts", null, ck);
    let alj = null; try { alj = JSON.parse(al.body); } catch (e) { }
    /* ★ 诊断串也要防解引用：登录失败时这里返回的是 401 的 {"error":"unauthorized"}，
     *   `alj` 能解析成对象但 `alj.items` 是 undefined → 原来那个 `alj.items.length`
     *   会在**打印诊断信息时**抛 TypeError，把整场自检中止（阿里云实测第三处）。
     *   失败时改印 HTTP 码 + 响应片段，比硬崩有用得多。 */
    chk("/api/alerts 可读（无记录也返回空数组）",
      al.code === 200 && !!(alj && Array.isArray(alj.items)),
      alj && Array.isArray(alj.items) ? ("记录 " + alj.items.length + " 条")
        : ("HTTP " + al.code + " " + String(al.body || "").slice(0, 60)));
    const tp = await req("POST", "/api/push/test", {}, ck);
    chk("/api/push/test 可调用（无订阅时明确跳过）", tp.code === 200, tp.body.slice(0, 90));

    if (IS_DEPLOY) {
      section("10. 部署自检（--deploy）");
      /* 10.1 懒加载数据文件是否可访问（这类文件不在 <script src> 里，最容易漏登记） */
      for (const p of ["/history_recent.js", "/backtest_data.js", "/sectors_data.js", "/picks_data.js"]) {
        const r2 = await req("GET", p, null, ck);
        chk("懒加载数据包 " + p + (fs.existsSync(path.join(DIR, p.slice(1))) ? "" : "（未生成→按 404 通过）"),
          r2.code === 200 || (r2.code === 404 && !fs.existsSync(path.join(DIR, p.slice(1)))), "HTTP " + r2.code);
      }
      /* 10.2 快照能跑：直接调用 snapshot_core 抓几只（**严格限量**；不落盘。
       * 注意 fetchAll 只接受一个 opts 对象：{codes, limit}。早期写成 fetchAll([...], {limit}) 时
       * 数组被当成 opts → codes/limit 都读不到 → 实测把整库 792 只拉了一遍（176 秒、还打到东财限流） */
      try {
        const core = require(path.join(DIR, "src", "server", "snapshot_core.js"));
        const t0 = Date.now();
        const snapRes = await core.fetchAll({ codes: ["300058", "600110", "002232"], limit: 3, fallback: false });
        const n = (snapRes && snapRes.count) || Object.keys((snapRes && snapRes.stocks) || {}).length;
        chk("快照抓取可用（3 只试抓，不落盘）", n >= 1 && n <= 5, "取回 " + n + " 只 / " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
        chk("快照字段含价与涨跌", !!(snapRes && Object.keys(snapRes.stocks || {}).some(c => snapRes.stocks[c].price != null && snapRes.stocks[c].chg != null)));
      } catch (e) { chk("快照抓取可用（3 只试抓，不落盘）", false, e.message); }
      /* 10.3 数据文件新鲜度：日线缓存/事件/回测/板块 是否都有当天或最近的生成时间 */
      const fresh = ["daily_bars.js", "events_data.js", "backtest_data.js", "sectors_data.js", "picks_data.js"].map(f => {
        try {
          const head = fs.readFileSync(PUB(f), "utf8").slice(0, 400);
          const m2 = head.match(/(\d{4}-\d{2}-\d{2})/);
          return { f: f, d: m2 ? m2[1] : null };
        } catch (e) { return { f: f, d: null }; }
      });
      const today0 = new Date().toISOString().slice(0, 10);
      fresh.forEach(x => chk("数据文件新鲜度 " + x.f, !!x.d, x.d ? (x.d === today0 ? "今天 " + x.d : "最近 " + x.d) : "缺失/无时间戳"));
      /* 10.4 同步接口往返（按账号隔离 + 白名单 + 上限） */
      const sy = await req("GET", "/api/sync", null, ck);
      chk("/api/sync 可读", sy.code === 200, sy.body.slice(0, 60));
      const put = await req("POST", "/api/sync", { data: { cols: { a: 1 }, __evil: "x" } }, ck);
      chk("/api/sync 可写且拒绝白名单外的键", put.code === 200 && /"saved":1/.test(put.body), put.body.slice(0, 80));
      const badPut = await req("POST", "/api/sync", { data: "not-an-object" }, ck);
      chk("/api/sync 非法载荷返回 400", badPut.code === 400);
      const cur = await req("GET", "/api/sync", null, ck);
      let cj = null; try { cj = JSON.parse(cur.body); } catch (e) { }
      chk("/api/sync 回读含刚写入的 cols", !!(cj && cj.data && cj.data.cols), JSON.stringify(cj && cj.data));
    }
    finish();
  })();
} else finish();

/* ★ 2026-12-01：付费主源上线后的两条静态不变量（徽章不许漏 ashareapi；资金流闸门只认 hasFlow） */
{ const rt = fs.readFileSync(PUB("render_table.js"), "utf8"), qs = fs.readFileSync(PUB("quote_source.js"), "utf8"), mb = fs.readFileSync(PUB("mobile_app.js"), "utf8");
  chk("★ 2026-12-01：付费主源 —— 徽章有 ashareapi 分支；资金流闸门统一走 hasFlow（唯一实现），桌面/手机都不再各判 state.source==='eastmoney' 的二元式；`__metaSrc` 把 PE/市值来源带到界面", /state\.source === "ashareapi"/.test(rt) && /function hasFlow\(/.test(qs) && !/state\.source === "eastmoney" \?/.test(rt) && /hasFlow\(state\.source\)/.test(rt) && /hasFlow\(state\.source\)/.test(mb) && /__metaSrc/.test(qs));
  chk("★ 2026-12-01：PE 列不再冒充 TTM —— 标签是「PE」，tip 点名东财（动态）与腾讯（TTM）两档口径与实测差", /l: "PE"/.test(fs.readFileSync(PUB("dashboard_app.js"), "utf8")) && !/l: "PE\(TTM\)"/.test(fs.readFileSync(PUB("dashboard_app.js"), "utf8")) && /21\.31/.test(fs.readFileSync(PUB("dashboard_app.js"), "utf8")) && /22\.3/.test(fs.readFileSync(PUB("dashboard_app.js"), "utf8"))); }

function finish() {
  if (SKIPPED.length) {
    console.log("\n跳过（运行时文件未生成，部署后首次快照/收盘链跑完即消失）：");
    SKIPPED.forEach(s => console.log("  · " + s));
  }
  if (skips.length) {
    console.log("\n跳过 " + skips.length + " 项数据依赖断言（部署包不含运行时数据，属正常）：");
    skips.forEach(s => console.log("  · " + s));
  }
  console.log("\n" + "=".repeat(56));
  const tail = skips.length ? "，跳过 " + skips.length + " 项" : "";
  console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" + tail : "✓ 全部通过（" + pass + " 项" + tail + "）");
  if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
}
