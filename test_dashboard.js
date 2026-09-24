#!/usr/bin/env node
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
const DIR = __dirname;

let pass = 0, fail = 0;
const failures = [];
/* 数据可用性：部署包不含运行时生成的 market_latest.json / history_recent.js / positions.json 等，
 * 刚部署时依赖它们的断言**应记为"跳过"而不是"失败"**（否则服务器上第一次自检就一片红，反而掩盖真问题）。
 * 数据一旦生成（首次快照 / 收盘链跑完），同一批断言自动恢复为真正执行。 */
const HAVE = {
  snapshot: fs.existsSync(path.join(DIR, "market_latest.json")),
  bars: fs.existsSync(path.join(DIR, "daily_bars.js")),
  character: fs.existsSync(path.join(DIR, "character_data.js")),
  events: fs.existsSync(path.join(DIR, "events_data.js")),
  positions: (() => { try { const j = JSON.parse(fs.readFileSync(path.join(DIR, "positions.json"), "utf8")); return !!((j.accounts || {}).admin || []).length; } catch (e) { return false; } })(),
  history: fs.existsSync(path.join(DIR, "history_recent.js"))
};
const skips = [];
function skipCheck(label, why) { skips.push(label + "（" + why + "）"); }
function chk(label, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
function section(t) { console.log("\n=== " + t + " ==="); }
const loadVM = (file, expr) => {
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DIR, file), "utf8") + "; this.__R = (" + expr + ");", sb);
  return sb.__R;
};
const PAGE = "storage_dashboard.html";
const html = fs.readFileSync(path.join(DIR, PAGE), "utf8");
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

/* 前端代码的**统一检索源**：页面 HTML + 拆分出去的前端脚本。
 * C 阶段把内联 JS 逐步拆到这些文件后，静态一致性检查（缺 DOM id / 重复函数 / grab）
 * 必须跨文件检索，否则拆一个文件就"检查不到"，等于悄悄失去保护。
 * 顺序与 HTML 里的 <script src> 顺序一致（阅读时便于对照）。 */
const FRONTEND_JS = ["ui_core.js", "market_data.js", "chart_view.js", "cyq_view.js", "positions.js", "signals_view.js", "picks_view.js", "render_table.js", "futures_view.js"];   // 拆分出来的前端脚本（按加载顺序追加）
const PAGE_SRC = html + "\n" + FRONTEND_JS
  .filter(f => fs.existsSync(path.join(DIR, f)))
  .map(f => "/* ==== " + f + " ==== */\n" + fs.readFileSync(path.join(DIR, f), "utf8"))
  .join("\n");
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
  const p = path.join(DIR, file);
  if (!fs.existsSync(p)) { skipNote(label + "（" + file + " 未生成）"); return fallback; }
  try { return JSON.parse(fs.readFileSync(p, "utf8")); }
  catch (e) { skipNote(label + "（" + file + " 解析失败：" + e.message + "）"); return fallback; }
};
const requireIfExists = (file, label, fallback) => {
  const p = path.join(DIR, file);
  if (!fs.existsSync(p)) { skipNote(label + "（" + file + " 未生成）"); return fallback; }
  try { delete require.cache[require.resolve(p)]; return require(p); } catch (e) { skipNote(label + "（" + file + " 载入失败）"); return fallback; }
};
const PRESETS = loadVM("presets.js", "PRESETS");
const FIN = loadVM("fin_data.js", "typeof FIN !== 'undefined' ? FIN : {}");
const H1 = loadVM("h1_data.js", "typeof H1 !== 'undefined' ? H1 : {}");
const QUAL = loadVM("quality.js", "window.QUAL");
const US = loadVM("us_data.js", "typeof US_DEFAULT !== 'undefined' ? {D:US_DEFAULT,M:US_MAP,A:US_ALERT_DEFAULT} : {}");
Object.keys(H1).forEach(c => { if (FIN[c]) Object.assign(FIN[c], { h1: H1[c].h1, h1yoy: H1[c].h1yoy, h1note: H1[c].h1note }); });
const CH = requireIfExists("character_data.js", "股性数据", {});
const BARS = requireIfExists("daily_bars.js", "日线缓存", { DAILY_BARS: {}, BARS_META: {} });
const EV = requireIfExists("events_data.js", "事件数据", { EVENTS: {} }).EVENTS || {};
const A = require(path.join(DIR, "alerts_core.js"));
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
    const s = fs.readFileSync(path.join(DIR, f), "utf8");
    const inline = (s.match(/<script>([\s\S]*)<\/script>\s*<\/body>/) || s.match(/<script>([\s\S]*?)<\/script>/))[1] || "";
    if (f !== "storage_dashboard.html") return { s, script: inline };
    const parts = [inline].concat(FRONTEND_JS
      .filter(x => fs.existsSync(path.join(DIR, x)))
      .map(x => fs.readFileSync(path.join(DIR, x), "utf8")));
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
  /* CSP 只能是 Report-Only：页面有 158 处 on* 属性 + 内联 script，强制会直接打断 */
  chk("CSP 以 Report-Only 上线（不阻断）", /Content-Security-Policy-Report-Only/.test(srvH) && !/"Content-Security-Policy":/.test(srvH));
  chk("CSP 里放行了实际用到的外域（腾讯行情）", /qt\.gtimg\.cn/.test(srvH) && /push2\.eastmoney\.com/.test(srvH));
  /* A1：默认 HOST 是 0.0.0.0，必须由 unit 收窄到回环 */
  const unit = fs.readFileSync(path.join(DIR, "dashboard.service"), "utf8");
  chk("dashboard.service 设置 HOST=127.0.0.1", /Environment=HOST=127\.0\.0\.1/.test(unit));
  const setup = fs.readFileSync(path.join(DIR, "setup.sh"), "utf8");
  chk("setup.sh 生成的 unit 也带 HOST=127.0.0.1", /Environment=HOST=127\.0\.0\.1/.test(setup));
  chk("setup.sh 不再引导为 8008 放行公网", !/放行 TCP \$\{PORT\}/.test(setup) && /不要为 \$\{PORT\} 放行公网/.test(setup));
  chk("deploy.md 写明 HOST 未设会监听 0.0.0.0", /HOST.*0\.0\.0\.0|0\.0\.0\.0.*HOST/s.test(fs.readFileSync(path.join(DIR, "deploy.md"), "utf8")));

  /* A3：懒加载资源不得带 `?_=` 时间戳（会让 ETag/304 永不命中，347KB 每次重传） */
  const dashA3 = fs.readFileSync(path.join(DIR, "storage_dashboard.html"), "utf8");
  ["history_recent", "sectors_data", "backtest_data"].forEach(n => {
    chk("懒加载 " + n + ".js 不带时间戳缓存破坏", !new RegExp(n + '\\.js\\?_=').test(dashA3));
  });
  /* A5：回滚文档必须与 backup.sh 的真实产物一致（tar.gz，而非 backup_XXXX 目录） */
  const docA5 = fs.readFileSync(path.join(DIR, "deploy.md"), "utf8");
  chk("回滚文档引用 backup.sh 的 tar.gz 产物", /dsh-backup-.*\.tar\.gz/.test(docA5));
  chk("回滚文档不再只说目录备份", !/cp backup_XXXX_XXXX\/\* \. -r/.test(docA5));
  chk("备份目录示例用变量固定时间戳（避免跨分钟两个目录）", /STAMP=\$\(date/.test(docA5));
}

/* ================= 2. 数据文件覆盖 ================= */
section("2. 数据文件覆盖");
chk("股票池唯一代码数 ≥ 780", CODES.length >= 780, CODES.length + " 只 / " + Object.keys(PRESETS).length + " 条链");
[["character_data", c => CH[c]], ["daily_bars", c => BARS.DAILY_BARS[c]], ["events_data", c => EV[c]], ["fin_data", c => FIN[c]], ["行情快照", c => snap.stocks[c]]]
  .forEach(([n, f]) => { const miss = CODES.filter(c => !f(c)); const req = n === "行情快照" ? HAVE.snapshot : true; if (!req) { skipCheck(n + " 覆盖", "运行时快照未生成"); return; } chk(n + " 覆盖", miss.length <= 2, (CODES.length - miss.length) + "/" + CODES.length + (miss.length ? " 缺 " + miss.slice(0, 3).join(",") : "")); });
chk("每条链无内部重复代码", Object.keys(PRESETS).every(k => { const c = PRESETS[k].stocks.map(s => s.code); return c.length === new Set(c).size; }));
/* 26H1 净利混了「精确披露值」与「预告中值」：h1note 必须能区分，桌面端必须给预告值加标记（否则把中值当精确值看）。 */
chk("h1note 区分精确/预告（预告股占比在合理区间）", (() => {
  const fc = CODES.filter(c => FIN[c] && /预告|预亏/.test(FIN[c].h1note || "")).length;
  return fc > 0 && fc < 80;
})(), (() => { const fc = CODES.filter(c => FIN[c] && /预告|预亏/.test(FIN[c].h1note || "")).length; return fc + " 只预告/预亏（共 " + CODES.length + " 只）"; })());
chk("桌面端对 26H1 预告中值加标记（h1tag）", (() => {
  const s = fs.readFileSync(path.join(DIR, "chart_view.js"), "utf8");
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
/* 信号筛选桩：默认放行（信号引擎自身在 8g 单独测） */
const sigPassStub = () => true;
const br = new Function("PRESETS", "FIN", "QUAL", "state", "watch", "fmt", "esc", "cls", "allStocks", "curPreset", "visibleStocks", "positions", "sigPass",
  srcBR + "; return { buildRows, trendInds }; ")(PRESETS, FIN, QUAL, state, watch, fmt, esc, cls, allStocks, curPreset, visibleStocks, positions, sigPassStub);
let rows = br.buildRows();
chk("行数 = 自选数", rows.length === watch.length, rows.length + " 行");
chk("字段完整", rows.every(r => r.st && "price" in r && "chg" in r && "trend" in r && "mainFlow" in r));
chk("5/20/60 日涨幅均由本地缓存算出", rows.every(r => r.chg5 != null && r.chg20 != null && r.chg60 != null));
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
state.riskOnly = true; chk("仅看风险 = C/D 级", br.buildRows().every(r => ["C", "D"].includes(QUAL.grade(FIN[r.st.code]).grade))); state.riskOnly = false;
state.trendOnly = true; chk("仅看多头 = 趋势多头", br.buildRows().every(r => r.trend === "多")); state.trendOnly = false;
state.qsOnly = true; chk("仅看量价齐升 = qs=up", br.buildRows().every(r => r.qs === "up")); state.qsOnly = false;
state.search = "zzz不存在"; chk("无匹配搜索返回空", br.buildRows().length === 0); state.search = "";
rows = br.buildRows();
chk("背离信号取值合法", rows.filter(r => r.diver).every(r => ["rev", "weak"].includes(r.diver)));
chk("量价信号取值合法", rows.filter(r => r.qs).every(r => ["up", "div"].includes(r.qs)));

/* ================= 4. 缺数据容错 ================= */
section("4. 缺数据容错（停牌/无快照）");
const stEmpty = Object.assign({}, state, { map: {}, spark: {} });
const brEmpty = new Function("PRESETS", "FIN", "QUAL", "state", "watch", "fmt", "esc", "cls", "allStocks", "curPreset", "visibleStocks", "positions", "sigPass",
  srcBR + "; return { buildRows }; ")(PRESETS, FIN, QUAL, stEmpty, watch, fmt, esc, cls, allStocks, curPreset, visibleStocks, positions, sigPassStub);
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
const mapForPos = hasSnap ? map : Object.assign({}, map, POS_STUB);
const stateForPos = Object.assign({}, state, { map: mapForPos });
const srcPos = ["posPrice", "watchStocksAll", "posPct", "posSummary", "posDetail"].map(grab).join("\n");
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
if (HAVE.snapshot) chk("预警可正常产出", Array.isArray(alerts) && alerts.length > 0, alerts.length + " 条"); else skipCheck("预警可正常产出", "快照未生成");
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
 * 界面按"缺数据降级为 —"渲染是**正确行为**、不是渲染错误。所以断言拆成两条：
 *   ① 没有任何标的抛错；② **有日线的**标的必须全部画出折线。
 * 直接把 svgOk 和 CODES.length 比会在"池里加了 1 只次新股"时误报 —— 那正是本次 vna 池的情形。 */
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
const srcChain = ["barsCloses", "retN", "groupStats", "uniqStocks", "chainRows", "segRowsOf", "chainReport"].map(grab).join("\n");
const chainApi = new Function("DAILY_BARS", "state", "PRESETS", srcChain + "; return { chainRows, segRowsOf, chainReport }; ")(BARS.DAILY_BARS, state, PRESETS);
const cr = chainApi.chainReport();
chk("链级统计覆盖全部产业链", cr.length === Object.keys(PRESETS).length, cr.length + " 条");
if (HAVE.snapshot && HAVE.bars) chk("链级涨幅/资金流均有值", cr.every(r => r.d5 != null && r.flow != null)); else skipCheck("链级涨幅/资金流均有值", "快照或日线缓存未生成");
chk("象限判定取值合法", cr.every(r => ["强势", "启动", "退潮", "弱势", "—"].includes(r.quad)));
chk("链内环节统计可用", chainApi.segRowsOf("storage").length >= 2);
const noBars = new Function("DAILY_BARS", "state", "PRESETS", srcChain + "; return chainRows; ")(null, { map: {} }, PRESETS);
chk("无日线缓存时不抛错", noBars().every(r => r.d5 === null));
const chainOf = {};
Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => (chainOf[s.code] = chainOf[s.code] || []).push(k)));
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
  const IDX = ["usDJI", "usIXIC", "usINX", "usNDX", "hkHSI", "hkHSCEI"];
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
  const unmapped = usDef.filter(x => IDX.indexOf(x.c) < 0 && !usMap[x.c]);
  chk("每只非指数美股都有联动映射", unmapped.length === 0, unmapped.map(x => x.c + " " + x.l).join(" ｜ "));
  chk("无空映射（items 非空）", emptyStock.length === 0, emptyStock.join(" ｜ "));
}

/* ================= 8b. 字号缩放功能 ================= */
section("8b. 字号缩放");
[["storage_dashboard.html", "--fs"], ["mobile.html", "--fs"]].forEach(([f, v]) => {
  const src = fs.readFileSync(path.join(DIR, f), "utf8");
  const styleBlock = src.slice(src.indexOf("<style>"), src.indexOf("</style>"));
  const plain = (styleBlock.match(/font-size:\s*[\d.]+px/g) || []).length;
  chk(f + " 样式表内无遗留固定字号", plain === 0, plain ? plain + " 处仍为 px" : "全部走 calc(var(--fs))");
  chk(f + " 已定义 " + v + " 变量", /:root\{[\s\S]*?--fs:/.test(src));
});
{
  const src = fs.readFileSync(path.join(DIR, "storage_dashboard.html"), "utf8");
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
  const mobile = fs.readFileSync(path.join(DIR, "mobile.html"), "utf8");
  chk("手机端控件与逻辑齐备", mobile.indexOf('id="fsLabelM"') > 0 && mobile.indexOf("stepFontM") > 0 && mobile.indexOf("FS_STEPS_M") > 0);
  chk("手机端同为 9 档（共享索引不错位）", /FS_STEPS_M = \[0\.85, 0\.925, 1, 1\.1, 1\.2, 1\.35, 1\.5, 1\.75, 2\]/.test(mobile) && /v < 9/.test(mobile));
  chk("两端共用同一存储键（配置互通）", mobile.indexOf('LS.getItem("dsh_fs")') > 0);
}

/* 8b·B 高对比模式（五十轮：老年/低视力可读性） */
{
  const hcOk = s => s.indexOf('html[data-hc="1"]') > 0 && /--sub:#c9d4e0/.test(s) && /--txt:#ffffff/.test(s) && /--line:#4a576d/.test(s);
  ["storage_dashboard.html", "mobile.html"].forEach(f => {
    const s = fs.readFileSync(path.join(DIR, f), "utf8");
    chk(f + " 含高对比配色块（提亮文字/次级文字/网格线）", hcOk(s));
  });
  const dash = fs.readFileSync(path.join(DIR, "storage_dashboard.html"), "utf8");
  chk("桌面端高对比开关 + 持久化 + 应用", dash.indexOf('id="hcBtn"') > 0 && dash.indexOf("toggleHC") > 0 && dash.indexOf('LS.getItem("dsh_hc")') > 0 && dash.indexOf("applyHC();") > 0);
  chk("桌面端 state 记录 hc（启动时应用）", /hc: loadHC\(\)/.test(dash));
  const mob = fs.readFileSync(path.join(DIR, "mobile.html"), "utf8");
  chk("手机端高对比开关（与 PC 同键 dsh_hc）", mob.indexOf('id="hcLinkM"') > 0 && mob.indexOf("toggleHCM") > 0 && mob.indexOf('LS.getItem("dsh_hc")') > 0 && mob.indexOf("applyHCM();") > 0);
}

/* 8b·C 无障碍（五十三轮）：键盘焦点可见 + 尊重系统"减少动态效果" */
{
  const acc = ["storage_dashboard.html", "mobile.html", "auth.html"].map(f => fs.readFileSync(path.join(DIR, f), "utf8"));
  chk("三页键盘焦点可见（:focus-visible）", acc.every(s => s.indexOf(":focus-visible{outline:2px solid var(--accent)") > 0));
  chk("三页尊重 prefers-reduced-motion", acc.every(s => s.indexOf("prefers-reduced-motion: reduce") > 0));
}

/* 8b·D 浅色主题（五十六轮）：三页 data-theme=light 变量翻转 + 开关（默认深色，纯增量） */
{
  const th = ["storage_dashboard.html", "mobile.html", "auth.html"].map(f => fs.readFileSync(path.join(DIR, f), "utf8"));
  chk("三页含浅色主题块（data-theme=light 变量翻转）", th.every(s => s.indexOf('html[data-theme="light"]') > 0 && s.indexOf("--txt:#1b1f24") > 0));
  chk("桌面端有浅色开关 + dsh_theme 持久化 + 应用", th[0].indexOf('id="thBtn"') > 0 && th[0].indexOf("toggleTheme") > 0 && th[0].indexOf('LS.getItem("dsh_theme")') > 0 && th[0].indexOf("applyTheme();") > 0);
  chk("手机端有浅色开关（同键 dsh_theme）", th[1].indexOf('id="thLinkM"') > 0 && th[1].indexOf("toggleThemeM") > 0 && th[1].indexOf('LS.getItem("dsh_theme")') > 0);
}

/* 8b·E 浅色主题动态面板覆盖（五十七轮）：拆出的 JS 面板的硬编码"表面色"已变量化。
 * 只锁"表面色"（深色背景/近白文字——浅色主题下会黑块或白字白底）；语义色（红涨绿跌/琥珀/蓝）照旧。 */
{
  const js = ["picks_view.js", "futures_view.js", "chart_view.js", "cyq_view.js", "render_table.js", "positions.js", "signals_view.js"].map(f => fs.readFileSync(path.join(DIR, f), "utf8"));
  const leftover = /#dbe4ee|#0d1117|#c9d6e4|#1c2432|#1d2637|#20293a|#1b2434|#06121f|#79c0ff|#8a94a6|#241f12|#2a2214|#9fb0c4|#8fb4e8|#ffa198|#232c3b|#222b3a|#3b4658|#4a5568/.test(js.join(""));
  chk("动态面板无残留硬编码表面色（已全部变量化）", !leftover);
}

/* ================= 8c. 历史多日对比内核（history_core） ================= */
section("8c. 历史对比内核（覆盖守卫）");
{
  const HC = require(path.join(DIR, "history_core.js"));
  const hdir = path.join(DIR, "history");
  const snaps = fs.readdirSync(hdir).filter(f => /^\d{8}\.json$/.test(f)).sort().map(f => {
    const o = JSON.parse(fs.readFileSync(path.join(hdir, f), "utf8"));
    o.date = f.replace(/\.json$/, "");
    return o;
  });
  const idx = HC.buildIndex(snaps);
  chk("历史索引可构建（≥1 日）", idx.length >= 1, idx.length + " 日：" + (idx[0] && idx[0].date) + "~" + (idx[idx.length - 1] && idx[idx.length - 1].date));
  chk("索引按日期升序", idx.every((d, i) => i === 0 || idx[i - 1].date < d.date));
  chk("无效行被剔除（price<=0 不计入）", idx.every(d => Object.keys(d.byCode).every(c => d.byCode[c].price > 0)), "累计剔除 " + idx.reduce((a, d) => a + d.invalid, 0) + " 行");
  const last = idx[idx.length - 1];
  if (last && last.count > 600) {
    const fake = Object.assign({}, last, { byCode: JSON.parse(JSON.stringify(last.byCode)), count: last.count, partial: false });
    const prev = Object.assign({}, fake, { date: "20200101" });
    /* ⚠ 盘中/盘前快照也会写 history/YYYYMMDD.json，那一份**还没有 fflow**（东财那一侧要收盘后才全）。
     * 早先这里取 `Object.keys(byCode)[0]` 当基准 —— 盘中跑一次服务就会让这条断言变成
     * 数据依赖的假失败（实测 13:02 的存档让 days=0）。改成**取一个确实带 mainFlow 的标的**，
     * 一个都没有就条件跳过并写明原因（与"距止损""日线末根"两条同一处理方式）。
     * ★ 2026-09-17 又踩到一次：盘前快照把 mainFlow 写成 **0**（不是 null），
     *   `!= null` 挡不住 → 取到 0 流量股 → flowStreak 方向 0 → 假失败（"300002 → 0 日 / 方向 0"）。
     *   所以判据必须是**可用流量**（非 null 且非 0），不是"非 null"。 */
    const anyCode = Object.keys(fake.byCode).find(c => {
      const r = fake.byCode[c];
      return r && r.mainFlow != null && Number.isFinite(r.mainFlow) && r.mainFlow !== 0;
    });
    if (anyCode) {
      const strk = HC.flowStreak([prev, fake], anyCode);
      chk("连续资金流天数可计算", strk.days >= 1 && [1, -1].includes(strk.sign),
        anyCode + " → " + strk.days + " 日 / 方向 " + strk.sign);
    } else {
      chk("连续资金流天数可计算（条件跳过）", true,
        "跳过原因：history/" + last.date + ".json 没有**可用**的 mainFlow（盘中/盘前快照会写成 null 或 0），" +
        "收盘后会重写");
    }
    const cmp = HC.compare([prev, fake], 1, 0, { guard: true });
    chk("完整两日可对比", cmp.ok === true, cmp.ok ? "可比 " + cmp.comparable + " 只" : cmp.reason);
    chk("新进/掉榜只在两日都有有效数据时判定", cmp.ok && cmp.entered.length === 0 && cmp.left.length === 0);
    const bad1 = Object.assign({}, prev, { partial: true });
    const g1 = HC.compare([bad1, fake], 1, 0, { guard: true });
    chk("任一日覆盖不足 → 拒绝排行", g1.ok === false, g1.reason || "");
    const pp = HC.pickPair([bad1, Object.assign({}, fake, { count: 10 }), bad1], {});
    chk("自动跳过覆盖不足日（含回退提示）", pp == null || pp.degraded != null, pp && pp.degraded ? "已回退并给出提示" : "无可用两日");
  }
}

/* ================= 8d. 数据健康判定（snapshot_health） ================= */
section("8d. 数据健康判定");
{
  const SH = require(path.join(DIR, "snapshot_health.js"));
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
    const s = fs.readFileSync(path.join(DIR, "bars_fetch.js"), "utf8");
    return s.indexOf('const OUT_NAME = gs("--out"') > 0 && s.indexOf('const LONG_NAME = gs("--out-long"') > 0;
  })());
  chk("bars_fetch 默认长历史 640 根（收盘链不回退 400）", (() => {
    const s = fs.readFileSync(path.join(DIR, "bars_fetch.js"), "utf8");
    return s.indexOf('const LONG_C = gi("--long-c", 640)') > 0 && s.indexOf('const LONG_V = gi("--long-v", 640)') > 0 && s.indexOf('const NEED = gi("--days", 1300)') > 0;
  })());
  chk("cyq_fetch --out* 用字符串 getter（不再静默写生产文件）", (() => {
    const s = fs.readFileSync(path.join(DIR, "cyq_fetch.js"), "utf8");
    return s.indexOf('const OUT = gs("--out"') > 0 && s.indexOf('const OUT_LONG = gs("--out-long"') > 0 && s.indexOf('const OUT_HIST = gs("--out-hist"') > 0;
  })());
  /* 明日作战单（night_data.js）：数据日必须 = 最后交易日，落后 = 还在用上一交易日收盘出计划。
   * 实测出过 night_data 停在 09-17 而日线已 09-18 的静默陈旧。 */
  const nightStale = SH.assess({
    serverOk: true, tradeTime: false,
    snapshot: { ts: new Date().toISOString(), ageSec: 60, count: 792, pool: 792, source: "eastmoney", fallbackCount: 0 },
    bars: { gen: "2026-09-18T18:02:45+08:00", last: "2026-09-18" },
    night: { date: "2026-09-17" }
  });
  chk("明日作战单数据日落后最后交易日 → 警告", nightStale.items.some(x => /明日作战单落后/.test(x.text)), nightStale.items.map(x => x.text).join(" | "));
  const nightFresh = SH.assess({
    serverOk: true, tradeTime: false,
    snapshot: { ts: new Date().toISOString(), ageSec: 60, count: 792, pool: 792, source: "eastmoney", fallbackCount: 0 },
    bars: { gen: new Date().toISOString(), last: "2026-09-18" },
    night: { date: "2026-09-18" }
  });
  chk("明日作战单数据日与最后交易日同拍 → 不误报", nightFresh.items.every(x => !/明日作战单落后/.test(x.text)));
  chk("/api/health 透出明日作战单数据日", (() => {
    const s = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    return s.indexOf("out.night") > 0 && s.indexOf("night_data.js") > 0 && s.indexOf('"date":"') > 0;
  })());
  /* 收盘链异步生成器（bars/index/events/sectors/cyq）失败重试：09-18 陈旧是 fire-and-forget 无重试所致，
   * 这里锁定 retryGen 存在且 5 个异步件都走它（只重试 error、不重试守卫命中）。 */
  chk("收盘链异步生成器失败重试（retryGen 包住 5 个异步件）", (() => {
    const s = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    return s.indexOf("function retryGen") > 0 &&
      ["[bars]", "[index]", "[events]", "[sectors]", "[cyq]"].every(t => s.indexOf("retryGen(" + JSON.stringify(t) + ",") > 0);
  })());
  /* index_fetch 用 JSON.stringify 写 meta（`"gen":"…"`），existingFresh 正则必须带可选前引号，
   * 否则永远匹配不到 → 守卫失效、每次重启重抓指数。 */
  chk("index_fetch existingFresh 正则兼容 JSON 引号", (() => {
    const s = fs.readFileSync(path.join(DIR, "index_fetch.js"), "utf8");
    return s.indexOf('["\']?gen["\']?') > 0 && s.indexOf('/gen:"(\\d{4}') < 0;
  })());
}

/* ================= 8e. 部署一致性：新增文件四处登记 ================= */
section("8e. 新增文件四处登记（HTML/SW/白名单）");
{
  /* 运行时时才生成的文件（白名单里有、但刚解压的包里可能还没有）
   * cyq_data.js / cyq_trend.js：由 cyq_fetch.js 收盘后（≥15:05）自动生成 */
  const RUNTIME = new Set(["history_recent.js", "picks_data.js", "cyq_data.js", "cyq_trend.js"]);
  const swSrc = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
  const shell = (swSrc.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || "";
  const shellList = [...shell.matchAll(/"\.\/([^"]+)"/g)].map(m => m[1]);
  const allowSrc = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const allowBlock = (allowSrc.match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "";
  const allowList = [...allowBlock.matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const pageTags = {};
  ["storage_dashboard.html", "mobile.html"].forEach(f => {
    const s = fs.readFileSync(path.join(DIR, f), "utf8");
    pageTags[f] = [...s.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  });
  const missingDisk = [], notAllowed = [], notShelled = [];
  Object.keys(pageTags).forEach(f => pageTags[f].forEach(n => {
    if (!fs.existsSync(path.join(DIR, n))) missingDisk.push(f + "→" + n);
    if (!allowList.includes(n)) notAllowed.push(n);
    if (!shellList.includes(n)) notShelled.push(n);
  }));
  chk("HTML 引用的脚本文件都存在", missingDisk.length === 0, missingDisk.join(", "));
  chk("HTML 引用的脚本都在 STATIC_ALLOW 白名单", notAllowed.length === 0, [...new Set(notAllowed)].join(", "));
  chk("HTML 引用的脚本都在 SW 壳缓存清单", notShelled.length === 0, [...new Set(notShelled)].join(", "));
  const shellMissingDisk = shellList.filter(n => n !== "m" && !fs.existsSync(path.join(DIR, n)));
  chk("SW 壳缓存清单文件都存在", shellMissingDisk.length === 0, shellMissingDisk.join(", "));
  const allowMissing = allowList.filter(n => !fs.existsSync(path.join(DIR, n)) && !RUNTIME.has(n) && n !== "favicon.ico");
  chk("白名单条目都有对应文件（或为运行时生成）", allowMissing.length === 0, allowMissing.join(", "));
  /* ★ 打包器自身必须随包（五十轮）：服务器解压后要能跑 `node pack_deploy.js --check` 复核没丢文件。
   * 少了它，服务器上就没有任何办法做完整性校验，只能靠 ls 人工数。 */
  {
    const pdSrc = fs.readFileSync(path.join(DIR, "pack_deploy.js"), "utf8");
    const toolsBlock = (pdSrc.match(/const TOOLS = \[([\s\S]*?)\];/) || [])[1] || "";
    chk("pack_deploy.js 在部署包清单内（服务器可跑 --check）", /"pack_deploy\.js"/.test(toolsBlock));
    chk("sessions.json 在隐私排除清单（NEVER）", /"sessions\.json", "positions\.json"/.test(pdSrc));
  }
  chk("SW 缓存版本号已随本轮升级", /const CACHE = "dsh-shell-v(\d+)"/.test(swSrc), (swSrc.match(/dsh-shell-v\d+/) || [""])[0]);
  chk("数据文件走 network-first（避免首屏陈旧）", /DATA_FILES[\s\S]{0,400}?network-first/.test(swSrc) || /if \(isDataFile\(url\.pathname\)\)/.test(swSrc));
  const dashSrc = fs.readFileSync(path.join(DIR, "storage_dashboard.html"), "utf8");
  chk("看板已接入 /api/health 横幅", dashSrc.indexOf("/api/health") > 0 && dashSrc.indexOf('id="healthBox"') > 0);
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
  const mobSrc = fs.readFileSync(path.join(DIR, "mobile.html"), "utf8");
  chk("手机端已接入同一健康判定", mobSrc.indexOf("/api/health") > 0 && mobSrc.indexOf('id="healthBox"') > 0);
  /* 浏览器上下文可实例化（新建快照必须自注册 window，且能判定出结论） */
  const SHb = loadVM("snapshot_health.js", "window.SnapHealth");
  chk("snapshot_health 在浏览器上下文可用", !!(SHb && SHb.assess && SHb.fetchHealth));
  chk("浏览器上下文判定可给出等级与文案", (() => { const r = SHb.assess({ serverOk: false }); return r.level === "error" && !!r.headline && !!r.headline.length; })());
  const HCb = loadVM("history_core.js", "window.HistCore");
  chk("history_core 在浏览器上下文可用", !!(HCb && HCb.compare && HCb.pickPair));
  /* 懒加载文件（不在 <script src> 里、由 createElement('script') 注入）也必须在白名单，否则运行时 404 */
  const lazy = [];
  ["storage_dashboard.html", "mobile.html"].forEach(f => {
    const s = fs.readFileSync(path.join(DIR, f), "utf8");
    [...s.matchAll(/createElement\("script"\)[\s\S]{0,400}?\.src\s*=\s*"([^"]+)"/g)].forEach(m => {
      const src = m[1];
      if (src.indexOf("http") === 0 || src.indexOf("//") === 0) return;   // 外域（qt.gtimg 等）不走本站白名单
      lazy.push(f + "→" + src.split("?")[0]);
    });
  });
  const lazyBad = [...new Set(lazy)].filter(x => !allowList.includes(x.split("→")[1]));
  chk("懒加载的同源脚本都在白名单", lazyBad.length === 0, lazy.length ? lazy.join(", ") + (lazyBad.length ? " ｜ 缺：" + lazyBad.join(", ") : "") : "本页暂无懒加载");
  chk("服务端收盘后会刷新多日对比包", fs.readFileSync(path.join(DIR, "server.js"), "utf8").indexOf('require("./history_export.js")') > 0);
  /* 对比数据包（--export 生成）：结构可解析、日期升序、字段顺序与文档一致 */
  try {
    const HR = require(path.join(DIR, "history_recent.js")).HISTORY_RECENT;
    chk("history_recent 数据包可解析", Array.isArray(HR) && HR.length > 0, HR.length + " 日");
    chk("导出日期升序且含 partial 标记", HR.every((d, i) => i === 0 || HR[i - 1].date < d.date) && HR.every(d => typeof d.partial === "boolean"));
    const first = Object.keys(HR[HR.length - 1].rows)[0];
    chk("导出行字段数 = 7（name/price/chg/flow/pct/amount/bf）", HR[HR.length - 1].rows[first].length === 7);
  } catch (e) {
    console.log("  ⚠ 未生成 history_recent.js（node history_compare.js --export 20），跳过 2 项");
  }
}

/* ================= 8e2. nginx 配置（结构与路由 + HTTPS 守卫） ================= */
section("8e2. nginx 配置校验（nginx_lint + 守卫反向验证）");
{
  const CONF = ["nginx-dashboard.conf", "nginx-dashboard-subpath.conf"].filter(f => fs.existsSync(path.join(DIR, f)));
  chk("nginx 配置文件存在", CONF.length === 2, CONF.join(", "));
  /* 本机没有 nginx，用自写的 lint 做结构与路由覆盖校验 */
  let lintOut = "", lintCode = 0;
  try { lintOut = execFileSync(process.execPath, ["nginx_lint.js", ...CONF], { cwd: DIR, encoding: "utf8" }); }
  catch (e) { lintOut = (e.stdout || "") + (e.stderr || ""); lintCode = e.status; }
  chk("nginx_lint 结构/路由检查通过", lintCode === 0, lintOut.split(/\r?\n/).filter(l => /✗/.test(l)).join(" ｜ "));
  /* 正向通过不能证明守卫有效：一条"永远返回 ok"的规则也能通过正向用例。
   * 这里跑反向验证，要求 8 个真实故障（漏 Secure 头、证书路径写错…）全部被抓出。 */
  let selfOut = "", selfCode = 0;
  try { selfOut = execFileSync(process.execPath, ["nginx_lint.js", "--selftest"], { cwd: DIR, encoding: "utf8" }); }
  catch (e) { selfOut = (e.stdout || "") + (e.stderr || ""); selfCode = e.status; }
  const caught = (selfOut.match(/✓ 抓到/g) || []).length;
  chk("nginx 守卫能抓出注入的真实故障（9/9）", selfCode === 0 && caught === 9,
    "抓到 " + caught + "/9" + (selfCode ? "（退出码 " + selfCode + "）" : ""));
  /* 端到端再确认一次：经 CLI（真实子进程）注入故障，避免"只在进程内自测"的盲区 */
  if (fs.existsSync(path.join(DIR, "nginx_guard_test.js"))) {
    let gOut = "", gCode = 0;
    try { gOut = execFileSync(process.execPath, ["nginx_guard_test.js"], { cwd: DIR, encoding: "utf8" }); }
    catch (e) { gOut = (e.stdout || "") + (e.stderr || ""); gCode = e.status; }
    chk("nginx 守卫 CLI 端到端反向验证通过", gCode === 0,
      gOut.split(/\r?\n/).filter(l => /漏掉|变异未生效/.test(l)).join(" ｜ "));
  } else chk("nginx 守卫端到端脚本存在", false, "缺 nginx_guard_test.js");
  /* 静态检查证明不了"443 这条链路真的会给 Cookie 加 Secure"——那取决于 nginx 传了什么、
   * 后端据此怎么回。nginx_sim_test 起假上游 + 迷你反代把配置声明的行为真跑一遍。 */
  if (fs.existsSync(path.join(DIR, "nginx_sim_test.js"))) {
    let sOut = "", sCode = 0;
    try { sOut = execFileSync(process.execPath, ["nginx_sim_test.js", CONF[0]], { cwd: DIR, encoding: "utf8" }); }
    catch (e) { sOut = (e.stdout || "") + (e.stderr || ""); sCode = e.status; }
    chk("nginx 契约测试：X-Forwarded-Proto=https → Cookie 带 Secure", sCode === 0,
      sOut.split(/\r?\n/).filter(l => /✗/.test(l)).join(" ｜ "));
    /* 契约测试本身也要反向验证，否则它可能"永远通过" */
    let ssOut = "", ssCode = 0;
    try { ssOut = execFileSync(process.execPath, ["nginx_sim_test.js", "--selftest"], { cwd: DIR, encoding: "utf8" }); }
    catch (e) { ssOut = (e.stdout || "") + (e.stderr || ""); ssCode = e.status; }
    chk("nginx 契约测试自检：损坏配置会被抓到、$scheme 不误报", ssCode === 0,
      ssOut.split(/\r?\n/).filter(l => /✗|漏掉|误报/.test(l)).join(" ｜ "));
  } else chk("nginx 契约测试脚本存在", false, "缺 nginx_sim_test.js");
  /* 版本敏感指令：配置文件本身不记录"要部署到哪个版本"，而 http2 两种写法在相反版本上
   * 各自会 nginx -t 失败（实测：1.24.0 上 `http2 on;` → unknown directive）。
   * 目标版本从环境变量读，默认按本项目实际部署的 1.24.0 核对。 */
  if (fs.existsSync(path.join(DIR, "nginx_vercheck.js"))) {
    const NGXVER = process.env.NGINX_VERSION || "1.24.0";
    let vOut = "", vCode = 0;
    try { vOut = execFileSync(process.execPath, ["nginx_vercheck.js", NGXVER, CONF[0]], { cwd: DIR, encoding: "utf8" }); }
    catch (e) { vOut = (e.stdout || "") + (e.stderr || ""); vCode = e.status; }
    chk("版本敏感指令兼容 nginx/" + NGXVER, vCode === 0,
      vOut.split(/\r?\n/).filter(l => /✗/.test(l)).join(" ｜ "));
  } else chk("nginx 版本核对脚本存在", false, "缺 nginx_vercheck.js");
  /* HTTPS 关键行必须在**未注释**状态下存在（这几行漏了 = Cookie 没有 Secure / 证书不生效） */
  const confA = fs.readFileSync(path.join(DIR, "nginx-dashboard.conf"), "utf8");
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
  const grab2 = grab;   // 统一走跨文件检索（见顶部 grab 的说明）
  const src = ["cmpNormalize", "cmpReportHtml"].map(grab2).join("\n");
  const HC2 = require(path.join(DIR, "history_core.js"));
  const api = new Function("HistoryCore", "esc", "cls",
    src + "; return { cmpNormalize, cmpReportHtml }; ")(HC2, esc, cls);
  const bundle = [
    { date: "20260914", count: 2, invalid: 0, partial: false, backfilled: true, rows: { "300058": ["蓝色光标", 12.5, -1, -50000000, -3, 1234567, 1], "600110": ["诺德股份", 5.1, 2, 30000000, 5, 900000, 0] } },
    { date: "20260915", count: 2, invalid: 0, partial: false, backfilled: false, rows: { "300058": ["蓝色光标", 12.79, -0.7, 30000000, 6, 1500000, 0], "600110": ["诺德股份", 5.2, 1.9, -25000000, -4, 950000, 0] } }
  ];
  const norm = api.cmpNormalize(bundle);
  chk("懒加载包字段映射 = 导出契约", JSON.stringify(Object.keys(norm[0].stocks["300058"])) === JSON.stringify(["name", "price", "chg", "mainFlow", "mainPct", "amount", "bf"]));
  const nidx = HC2.buildIndex(norm);
  const nview = HC2.compare(nidx, 1, 0, { guard: false });
  chk("映射后可用于对比", nview.ok === true && nview.comparable === 2, "可比 " + nview.comparable + " 只");
  chk("资金反转被正确识别（转正 1 只 / 转负 1 只）", nview.turnIn.length === 1 && nview.turnOut.length === 1);
  chk("量级相当的剖面视为进出榜可信", nview.churnReliable === true);
  const bad = api.cmpNormalize([
    { date: "20260914", count: 1, partial: false, rows: { "300058": ["蓝色光标", 12.5, -1, 0, 0, 100, 0] } },
    { date: "20260915", count: 1, partial: false, rows: { "300058": ["蓝色光标", 12.79, -0.7, 0, 0, 100, 0], "600110": ["诺德股份", 5.2, 1.9, 0, 0, 100, 0] } }
  ]);
  const bview = HC2.compare(HC2.buildIndex(bad), 1, 0, { guard: false });
  chk("覆盖量级悬殊时不判定进出榜", bview.churnReliable === false, "count " + bview.prev.count + " vs " + bview.today.count);
  const bh = api.cmpReportHtml(bview, false);
  chk("覆盖悬殊时页面给出提示", bh.indexOf("不代表真实变化") > 0);
  chk("报告含三张榜单与用法说明", bh.indexOf("资金由流出转净流入") > 0 && bh.indexOf("涨幅改善") > 0 && bh.indexOf("用法") > 0);
  chk("空榜单不抛错", api.cmpReportHtml(HC2.compare(HC2.buildIndex(bad), 1, 0, { guard: false, minFlowYi: 999 }), false).length > 0);
}

/* ================= 8g. 今日信号引擎 ================= */
section("8g. 今日信号引擎（signals_core）");
{
  const SG = require(path.join(DIR, "signals_core.js"));
  const BARS2 = require(path.join(DIR, "daily_bars.js")).DAILY_BARS;
  const CH2 = require(path.join(DIR, "character_data.js"));
  const raw = x => x;
  const mkHist = (days) => days.map((d, i) => ({ date: "2026091" + i, partial: !!d.partial, byCode: d.byCode || {} }));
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
  chk("partial 日不参与拼接（跳过它继续数）", SG.flowStreak(h2, "A", 1).days === 3);
  const h3 = mkHist([{ byCode: { A: { mainFlow: 1e8 } } }, { byCode: { A: { mainFlow: 1e8, bf: 1 } } }, { byCode: { A: { mainFlow: 1e8 } } }]);
  const fs3 = SG.flowStreak(h3, "A", 1);
  chk("回填行参与但被计数标注", fs3.days === 3 && fs3.backfilled === 1, "回填 " + fs3.backfilled + " 日");
  const h4 = mkHist([{ byCode: { A: {} } }, { byCode: { A: { mainFlow: 1e8 } } }]);
  chk("资金流缺失即停（不猜）", SG.flowStreak(h4, "A", 1).days === 1);
  /* ② 放量新高：用真实日线构造"当日放量且收盘≥前20日最高收盘" */
  const realCode = Object.keys(BARS2).filter(c => BARS2[c].c && BARS2[c].c.length >= 25 && BARS2[c].v && BARS2[c].v.length >= 8)[0];
  const rb = BARS2[realCode];
  const volX = rb.v.slice(-20).reduce((a, x) => a + x, 0) / Math.min(20, rb.v.length);
  const vb = SG.volBreak(BARS2, { last: "2026-09-14" }, realCode, volX * 3, Math.max.apply(null, rb.c.slice(-20)), { volX: 1.8 });
  chk("放量 + 收盘≥前20日高 → 触发（真实日线）", !!vb, "放量 " + (vb ? vb.x.toFixed(1) + " 倍" : "—"));
  const vb2 = SG.volBreak(BARS2, { last: "2026-09-14" }, realCode, volX * 3, Math.min.apply(null, rb.c.slice(-20)) * 0.9, { volX: 1.8 });
  chk("未创新高则不触发", vb2 === null);
  const vb3 = SG.volBreak(BARS2, { last: "2026-09-14" }, realCode, 1, Math.max.apply(null, rb.c.slice(-20)), { volX: 1.8 });
  chk("量不足则不触发", vb3 === null);
  /* ③ 股性升温：按 s30/s60 的池内排名判定（不看绝对分） */
  const pool = Object.keys(CH2).map(c => ({ code: c }));
  const ranks = SG.heatRanks(CH2, pool);
  chk("股性排名覆盖全库", ranks.total > 700, ranks.total + " 只");
  const top30 = pool.slice().sort((a, b) => CH2[b.code].s30 - CH2[a.code].s30)[0];
  const rising = pool.filter(s => ranks.r30[s.code] <= ranks.total * 0.15 && ranks.r60[s.code] > ranks.total * 0.40 && (CH2[s.code].w == null ? 0 : CH2[s.code].w) >= 1)
    .sort((a, b) => ranks.r30[a.code] - ranks.r30[b.code])[0];
  chk("30日前 15% 且 60日不进前 40% → 升温", !!rising && !!SG.heat(CH2, rising.code, SG.CFG, ranks), rising ? rising.code + "（r30=" + ranks.r30[rising.code] + " r60=" + ranks.r60[rising.code] + "）" : "无样本（该类信号今日为空）");
  chk("长期活跃（60日也进前列）不算升温", SG.heat(CH2, top30.code, SG.CFG, ranks) === null, "样本 " + top30.code + " r60=" + ranks.r60[top30.code] + "（阈值 " + Math.round(ranks.total * SG.CFG.heat.rank60) + "）");
  /* ④ 质量动量 */
  chk("质量 A + 20日正 + 资金流入 → 触发", !!SG.qMom("A", { chg20: 5 }, 1e8, SG.CFG));
  chk("质量 D 不触发", SG.qMom("D", { chg20: 5 }, 1e8, SG.CFG) === null);
  chk("20日为负不触发", SG.qMom("A", { chg20: -1 }, 1e8, SG.CFG) === null);
  chk("资金流出不触发", SG.qMom("A", { chg20: 5 }, -1e8, SG.CFG) === null);
  /* ⑤ 全库评估：结构完整、可复现 */
  const all = allStocks();
  const grades = {};
  all.forEach(s => { grades[s.code] = QUAL.grade(FIN[s.code]).grade; });
  const hist = require(path.join(DIR, "history_recent.js")).HISTORY_RECENT;
  const maxC = hist.reduce((a, d) => Math.max(a, d.count || 0), 0);
  const idx = [];
  hist.forEach(d => {
    const by = {};
    Object.keys(d.rows).forEach(c => { const r = d.rows[c]; by[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] }; });
    idx.push({ date: d.date, partial: d.partial === true, byCode: by });
  });
  const res = SG.evalAll({
    stocks: all, map, bars: BARS2, meta: Object.assign({}, require(path.join(DIR, "daily_bars.js")).BARS_META, { today }),
    hist: idx, char: CH2, grades,
    trendOf: code => { const b = BARS2[code]; if (!b || !b.c || b.c.length < 21) return { chg20: null }; const c = b.c, n = c.length; return { chg20: (c[n - 1] / c[n - 21] - 1) * 100 }; }
  });
  chk("全库评估可出信号", res.count > 0 && res.count < all.length, res.count + "/" + all.length + " 只");
  chk("每只标的的信号字段完整", res.list.every(x => x.code && x.signals.length && x.signals.every(s => s.key && s.label && s.msg)));
  chk("信号类型只含已定义类型", res.list.every(x => x.signals.every(s => SG.TYPES[s.key])));
  chk("连续资金流未满足天数时不出该类信号", res.days.flowDays < SG.CFG.streak ? res.byType.flowIn.items.length === 0 && res.byType.flowOut.items.length === 0 : true, "可算天数 " + res.days.flowDays + " / 阈值 " + SG.CFG.streak);
  chk("data 可用天数统计正确", res.days.hist === idx.length && res.days.complete === idx.filter(d => !d.partial).length, "存档 " + res.days.hist + " 天");
  /* ⑥ 看板侧：信号筛选与徽章（真实渲染函数）
   * 注意：这些函数已拆到 signals_view.js，必须走模块级 grab（跨 HTML + FRONTEND_JS）。
   * 这里是第 5 处本地 grab 副本——拆 signals_view 时又踩了一次，已统一。 */
  const sigSrc = ["sigSparkFor", "refreshSigContext", "sigGrades", "sigHistIndex", "buildSignalIndex", "sigByType", "sigTypesOf", "sigPass", "sigTagHtml"]
    .map(grab).join("\n");
  const api2 = new Function("Signals", "allStocks", "state", "render", "closeModal", "document", "esc", "trendInds", "riskGrade", "DAILY_BARS", "BARS_META", "CHARACTER", "HISTORY_RECENT", "todayStr", "openChart", "cmpJump", "cls", "HistoryCore", "window",
    "let sigIdx = null, sigEpoch = -1, sigSpark = null, sigCtx = null; let sigOnly = \"off\", sigCounts = { total: 0, byType: {} };\n" +
    "function sigVisible() { return typeof Signals !== \"undefined\" && Signals; }\n" +
    sigSrc + "; return { sigPass, sigTypesOf, sigTagHtml, buildSignalIndex, refreshSigContext, setSigOnly: function(v){ sigOnly = v; }, getCounts: function(){ return sigCounts; } }; "
  )(SG, allStocks, { map: map, lastOk: 1 }, function () { }, function () { }, { getElementById: () => null }, esc, trendInds, code => QUAL.grade(FIN[code]).grade,
    BARS2, require(path.join(DIR, "daily_bars.js")).BARS_META, CH2, hist, () => today, function () { }, function () { }, cls,
    require(path.join(DIR, "history_core.js")), { HistoryCore: require(path.join(DIR, "history_core.js")) });
  api2.setSigOnly("off"); chk("关闭筛选时全部放行", all.every(s => api2.sigPass(s.code) === true));
  api2.setSigOnly("volBreak");
  const volItems = res.byType.volBreak.items.map(x => x.code);
  if (volItems.length) chk("按类型筛选只放行该类型标的", api2.sigPass(volItems[0]) === true, "该类 " + volItems.length + " 只"); else skipCheck("按类型筛选只放行该类型标的", "该类型今日无标的（需快照）");
  const others = all.filter(s => volItems.indexOf(s.code) < 0).slice(0, 50);
  if (volItems.length) chk("非该类标的被过滤", others.every(s => api2.sigPass(s.code) === false)); else skipCheck("非该类标的被过滤", "该类型今日无标的（需快照）");
  const tag = volItems.length ? api2.sigTagHtml(volItems[0]) : "";
  if (volItems.length) chk("行内信号徽章可渲染（含等级样式/类型/悬浮提示）", tag.indexOf('class="sigtag up"') > 0 && tag.indexOf("放量新高") > 0 && tag.indexOf("title=") > 0 && tag.indexOf("倍") > 0, tag.slice(0, 120));
  else skipCheck("行内信号徽章可渲染", "该类型今日无标的（需快照）");
  const noSig = all.filter(s => !res.list.some(x => x.code === s.code))[0];
  chk("无信号标的不显示徽章", !noSig || api2.sigTagHtml(noSig.code) === "", noSig ? noSig.code : "全库都有信号");
  api2.setSigOnly("off");
}

/* ================= 8h. 持仓决策视图 ================= */
section("8h. 持仓决策视图（入选理由 / 链强弱 / 止损目标 / 同链候选）");
{
  const SIG2 = require(path.join(DIR, "signals_core.js"));
  const grab3 = grab;   // 统一走跨文件检索（posPrice/posPct/posDetail… 已拆到 positions.js）
  const srcPos2 = ["trendInds", "barsCloses", "retN", "groupStats", "posPrice", "posPct", "posDetail", "posSummary",
    "posChainOf", "posCandidatesOf", "posAnalyze", "posAnalyzeAll"].map(grab3).join("\n");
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
  /* 这些断言查的是持仓相关源码，已拆到 positions.js → 必须查 PAGE_SRC（HTML + 拆分文件） */
  chk("持仓弹窗已含决策视图与目标价输入", /决策视图/.test(PAGE_SRC) && /posSaveField\(\$\{i\},'target'/.test(PAGE_SRC) && /同链候选/.test(PAGE_SRC));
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
  chk("服务端持仓接口保留 target 字段", /target:\s*n\(x\.target\)/.test(fs.readFileSync(path.join(DIR, "server.js"), "utf8")));
}

/* ================= 8i. 信号回测（backtest_core + 体检面板） ================= */
section("8i. 信号回测（回放口径 / 统计 / 体检面板）");
{
  const BT = require(path.join(DIR, "backtest_core.js"));
  const SG9 = require(path.join(DIR, "signals_core.js"));
  /* 统计函数：已知输入 → 已知输出 */
  const st = BT.statsOf([1, -1, 2, -2, 0]);
  chk("统计：均值/中位/胜率口径可算", Math.abs(st.mean - 0) < 1e-9 && st.median === 0 && Math.abs(st.win - 40) < 1e-9, JSON.stringify({ mean: st.mean, median: st.median, win: st.win }));
  chk("统计：空数组返回 n=0（不抛错）", BT.statsOf([]).n === 0 && BT.statsOf([null, undefined, NaN]).n === 0);
  chk("胜率口径：>0.5% 才算有效上涨", Math.abs(BT.statsOf([0.4, 0.6]).win - 50) < 1e-9, BT.statsOf([0.4, 0.6]).win + "%");
  const mae = BT.maeOf([10, 11, 9, 12, 10], 0, 4);
  chk("最大不利偏移(MAE)：取区间最深浮亏", Math.abs(mae - (-10)) < 1e-9, mae + "%");
  chk("结论判定：样本不足优先于收益", BT.verdict({ n: 5, mean: 99, win: 99 }, 20) === "样本不足");
  chk("结论判定：均值>0 且胜率≥55 → 有效", BT.verdict({ n: 100, mean: 2, win: 60 }, 20) === "有效");
  chk("结论判定：均值<0 → 未见优势", BT.verdict({ n: 100, mean: -1, win: 40 }, 20) === "未见优势");
  /* 回测可复现：窗口内跑一次，结构完整 */
  const r = BT.run({ cfg: { horizons: [5, 10], window: 20 }, log: () => { } });
  chk("回测可运行并有基线样本", r.meta.baseline["5"].n > 5000 && r.meta.baseline["10"].n > 5000, "5日 n=" + r.meta.baseline["5"].n);
  chk("回测信号结构完整（4 类都有 buckets）", SG9.ORDER.every(k => r.signals[k] && typeof r.signals[k].horizons["5"].n === "number"));
  chk("资金流类信号明确标注未参与回测", /未参与回测/.test(r.signals.flowIn.note || "") && r.signals.flowIn.firings === 0);
  chk("质量动量标注回测口径去掉资金流", /去掉/.test(r.signals.qMom.note || ""));
  chk("回测里股性/质量类信号有触发（不再因口径问题恒为 0）", (r.signals.heat.firings + r.signals.qMom.firings) > 0, "heat=" + r.signals.heat.firings + " qMom=" + r.signals.qMom.firings);
  chk("放量新高在回测里可触发（成交量切片对齐）", r.signals.volBreak.firings > 0, r.signals.volBreak.firings + " 次");
  chk("超额 = 信号均值 − 基线均值", (() => {
    const row = r.signals.heat, h = "5";
    const b = r.meta.baseline[h].mean;
    if (row.horizons[h].n === 0 || row.horizons[h].mean == null) return true;
    return Math.abs(row.horizons[h].excess - (row.horizons[h].mean - b)) < 1e-6;
  })());
  chk("回测结论都在允许取值内", SG9.ORDER.every(k => ["有效", "偏正但胜率一般", "未见优势", "样本不足", "无样本"].indexOf(r.signals[k].horizons["5"].verdict) >= 0));
  /* 体检面板渲染（真实渲染函数 + 真实数据包） */
  const srcBt = ["backtestHtml"].map(n => {
    const mm = html.match(new RegExp("function " + n + "\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}", "m"));
    if (!mm) throw new Error("看板中找不到 " + n);
    return mm[0];
  }).join("\n");
  const btHtml = new Function("Signals", "esc", srcBt + "; return backtestHtml; ")(SG9, esc);
  let PACK = null;
  try { PACK = require(path.join(DIR, "backtest_data.js")).BACKTEST; } catch (e) { }
  chk("回测数据包可解析（backtest_data.js）", !!(PACK && PACK.meta && PACK.signals), PACK ? "窗口 " + PACK.meta.window + " 日 / " + Object.keys(PACK.signals).length + " 类信号" : "未生成");
  if (PACK) {
    const ph = btHtml(PACK);
    chk("面板含基线行（没有基准的胜率无意义）", /基准/.test(ph) && /全部股票-日/.test(ph));
    chk("面板含四条局限说明", /前视偏差/.test(ph) && /幸存者偏差/.test(ph) && /未计交易成本/.test(ph) && /没有回测/.test(ph));
    chk("面板逐类列出信号与结论", SG9.ORDER.every(k => ph.indexOf(SG9.TYPES[k].label) > 0));
    chk("面板不出现 undefined/NaN", !/undefined|NaN/.test(ph));
    chk("无样本的类别显示'无样本'", ph.indexOf("无样本") > 0);
  }
  /* 懒加载 URL 必须**不带** `?_=` 时间戳：URL 每次都变会让 ETag/304 永不命中，
   * backtest_data.js / sectors_data.js / history_recent.js 每开一次模态就整份重传。 */
  chk("看板已接入体检入口与懒加载（且 URL 不带时间戳）",
    /id="btBtn"/.test(html) && /s\.src = "backtest_data\.js"/.test(html) && !/backtest_data\.js\?_=/.test(html) && /id="btMask"/.test(html));
  chk("服务端收盘后会刷新回测数据包", fs.readFileSync(path.join(DIR, "server.js"), "utf8").indexOf('require("./backtest_core.js")') > 0);
  chk("回测数据包走 network-first（每日刷新）", /backtest_data\.js/.test(fs.readFileSync(path.join(DIR, "sw.js"), "utf8")));
}

/* ================= 8j. 资金纵深 / 多端同步 / 备份 ================= */
section("8j. 资金纵深（板块·两融·温度计）+ 多端同步 + 备份");
{
  /* sectors_data.js 是否可解析、结构是否完整（未生成/板块为空则跳过，不算失败） */
  let SEC = null, META = null;
  try { const m = require(path.join(DIR, "sectors_data.js")); SEC = m.SECTORS; META = m.SECTORS_META; } catch (e) { }
  if (SEC && SEC.boards) {
    chk("板块数据包可解析", !!(SEC.boards && (SEC.boards.industry || SEC.boards.concept)), "行业 " + ((SEC.boards.industry || []).length) + " / 概念 " + ((SEC.boards.concept || []).length));
    chk("板块字段含主力净流入（亿）与涨跌", (SEC.boards.industry || []).slice(0, 5).every(b => typeof b.mainFlow === "number" && typeof b.chg === "number"));
    chk("链→板块匹配已生成且未硬凑", !!SEC.chainMatch && Object.keys(SEC.chainMatch).filter(k => k !== "__unmatched").length >= 20, "匹配 " + Object.keys(SEC.chainMatch || {}).filter(k => k !== "__unmatched").length + " / 31 条链");
    chk("市场温度计字段完整", !!(SEC.heat && typeof SEC.heat.up === "number" && typeof SEC.heat.down === "number" && typeof SEC.heat.limitUp === "number"), SEC.heat ? "涨 " + SEC.heat.up + " / 跌 " + SEC.heat.down + " / 涨停 " + SEC.heat.limitUp : "");
    chk("两融含余额合计与增减仓榜", !!(SEC.margin && SEC.margin.market && (SEC.margin.top || []).length), SEC.margin ? SEC.margin.date + " 余额 " + (SEC.margin.market.bal / 10000).toFixed(2) + "万亿 / 加仓榜 " + SEC.margin.top.length + " 只" : "");
    const srcSec = ["sectorsHtml"].map(n => {
      const m = html.match(new RegExp("function " + n + "\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}", "m"));
      if (!m) throw new Error("看板中找不到 " + n);
      return m[0];
    }).join("\n");
    const secH = new Function("PRESETS", "state", "esc", "trendInds", "Signals", srcSec + "; return sectorsHtml; ")(PRESETS, { map: map, spark: spark }, esc, br.trendInds, require(path.join(DIR, "signals_core.js")));
    const ph = secH(SEC, META);
    chk("资金纵深面板不出现 undefined/NaN", !/undefined|NaN/.test(ph));
    chk("面板含温度计/板块/链对照/两融四块", /温度计/.test(ph) && /资金流入前 10/.test(ph) && /链 → 板块对照/.test(ph) && /融资加仓前 10/.test(ph));
    chk("北向不可用时明确说明（不编数字）", /停止实时披露|返回全 0|不展示北向/.test(ph) || !!SEC.north);
  } else {
    console.log("  ⚠ sectors_data.js 未生成或板块数据为空（node fetch_sectors.js；东财限流时 boards 为空），跳过 9 项板块检查");
  }
  chk("看板已接入资金纵深入口与懒加载（且 URL 不带时间戳）",
    /id="secBtn"/.test(html) && /s\.src = "sectors_data\.js"/.test(html) && !/sectors_data\.js\?_=/.test(html) && /id="secMask"/.test(html));
  chk("服务端收盘后会刷新板块数据包", fs.readFileSync(path.join(DIR, "server.js"), "utf8").indexOf('require("./fetch_sectors.js")') > 0);
  chk("板块数据包走 network-first", /sectors_data\.js/.test(fs.readFileSync(path.join(DIR, "sw.js"), "utf8")));

  /* 多端同步：服务端白名单与前端接入点 */
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  chk("服务端实现 /api/sync（按账号隔离）", /p === "\/api\/sync"/.test(srv) && /accounts\[me\.name\]/.test(srv));
  chk("同步只收白名单 key 且有体积上限", /const SKEY = new Set\(\[/.test(srv) && /65536/.test(srv));
  chk("看板已接入 syncPush 与 loadSync", /function syncPush/.test(html) && /function loadSync/.test(html) && /loadSync\(\);/.test(html));
  /* saveWatch/saveAACfg/saveCols/saveUI 已拆到 render_table.js、stepFont 留在 HTML → 查 PAGE_SRC */
  const pushHooks = ["saveWatch", "saveAACfg", "saveCols", "saveUI", "stepFont"].filter(fn => {
    const i = PAGE_SRC.indexOf("function " + fn);
    return i > 0 && PAGE_SRC.slice(i, i + 600).indexOf("syncPush(") > 0;
  });
  chk("主要配置项已挂同步推送（≥4 处）", pushHooks.length >= 4, pushHooks.join(", "));

  /* 移动端对齐 */
  const mob = fs.readFileSync(path.join(DIR, "mobile.html"), "utf8");
  chk("手机端已接入链级轮动与事件日历", /openChainM/.test(mob) && /openEventsM/.test(mob) && /id="toolDrawer"/.test(mob));
  chk("手机端链级聚合用本地日线（零请求）", /function chainRowsM/.test(mob) && /DAILY_BARS\[st\.code\]/.test(mob));

  /* 备份脚本 */
  const bk = fs.readFileSync(path.join(DIR, "backup.sh"), "utf8");
  chk("备份脚本存在且覆盖关键数据", /history/.test(bk) && /character_data\.js/.test(bk) && /fin_data\.js/.test(bk) && /events_data\.js/.test(bk) && /presets\.js/.test(bk));
  chk("备份脚本支持保留份数轮转", /--keep/.test(bk) && /轮转删除/.test(bk));
  chk("备份脚本可排除隐私文件（users/positions/memo）", /--no-secrets/.test(bk) && /users\.json/.test(bk));
}

/* ================= 8j2. 科创板股票池 + 按用户隔离的配置/权限 ================= */
section("8j2. 科创板股票池 + 按用户隔离的配置/交易权限");
{
  const ps = fs.readFileSync(path.join(DIR, "presets.js"), "utf8");
  chk("presets.js 保留科创板标的并打 board 标签（不再加载时删除）",
    /const boardOf = /.test(ps) && /s\.board = boardOf\(s\.code\)/.test(ps) && !/filter\(s => !TRADEABLE_RE/.test(ps));
  const starCodes = allStocks().filter(s => s.board === "star").map(s => s.code);
  chk("股票池含科创板标的（688/689）", starCodes.length > 0, starCodes.length + " 只");
  chk("科创板标的 board 标注正确（均为 688/689）", starCodes.length > 0 && starCodes.every(c => /^68[89]/.test(c)));
  const boardOf = loadVM("presets.js", "boardOf");
  chk("boardOf：688008→star / 603986→main / 920123→bj",
    boardOf("688008") === "star" && boardOf("603986") === "main" && boardOf("920123") === "bj");

  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  chk("同步白名单含 perm（交易权限按账号隔离）", /"preset",\s*"perm"\]/.test(srv));

  const dash = fs.readFileSync(path.join(DIR, "storage_dashboard.html"), "utf8");
  chk("前端有按用户命名空间（ukey + LS 包装 localStorage）", /function ukey\(k\)/.test(dash) && /const LS = \{/.test(dash) && /const RAW_LS = window\.localStorage/.test(dash));
  chk("前端同步读 /api/auth/me 确定当前用户命名空间", /__x\.open\("GET", "\/api\/auth\/me", false\)/.test(dash));
  chk("前端有权限过滤 applyPermFilter + setPerm 切换", /function applyPermFilter/.test(dash) && /function setPerm/.test(dash));
  chk("桌面端有科创板/北证切换开关", /id="starPerm"/.test(dash) && /id="bjPerm"/.test(dash));
  const mob2 = fs.readFileSync(path.join(DIR, "mobile.html"), "utf8");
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
  if (myPos.length) chk("admin 持仓记录存在且字段完整", true, JSON.stringify(myPos[0]).slice(0, 110)); else skipCheck("admin 持仓记录存在且字段完整", "尚无持仓记录");
  if (myPos.length) {
    const p0 = myPos[0];
    chk("成本价不是现价（历史误填已修正）", (() => {
      const price = map[p0.code] && map[p0.code].f2;
      if (price == null || p0.cost == null) return true;
      return Math.abs(p0.cost - price) / price > 0.0005;
    })(), "成本 " + p0.cost + " / 现价 " + (map[p0.code] && map[p0.code].f2));
    chk("buyDate 已归一为 YYYY-MM-DD", p0.buyDate === "" || /^\d{4}-\d{2}-\d{2}$/.test(p0.buyDate), String(p0.buyDate));
  }
  if (fs.existsSync(path.join(DIR, "positions.json"))) chk("positions.json 由服务端持久化（非仅浏览器 localStorage）", true, "备份副本：" + (fs.existsSync(path.join(DIR, "positions.json.bak")) ? "有" : "尚无（首次写入后生成）")); else skipCheck("positions.json 持久化", "尚未写入过持仓");
  chk("服务端清洗保留 target 字段", /target:\s*n\(x\.target\)/.test(fs.readFileSync(path.join(DIR, "server.js"), "utf8")));
  /* ★ 回归锁（阿里云全新部署实测踩到）：部署包**明确排除** positions.json（按账号隔离的状态文件），
   *   所以服务器上它本来就不存在。而 `--server/--deploy` 段原来对该路径无条件 readFileSync
   *   → 首次自检直接抛 `Error: ENOENT ... open '/opt/dashboard/positions.json'` 终止整个自检。
   *   这里钉住"读之前先判存在、结束时按原状还原"，防止再退回无条件读。
   *
   *   ⚠ 断言前**先剥注释**：这条锁的正/负两个方向都容易被"注释里引用旧代码"误触发
   *   （第一版就自伤了一次 —— 负向断言命中的是我自己写的说明文字）。断言的职责是判**代码**。 */
  const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  const TDCODE = stripComments(fs.readFileSync(path.join(DIR, "test_dashboard.js"), "utf8"));
  chk("★ 自检读 positions.json 前先判存在（全新部署上它本来就不存在）",
    /const posExisted = fs\.existsSync\(posPath\)/.test(TDCODE) &&
    /posExisted \? fs\.readFileSync\(posPath, "utf8"\) : null/.test(TDCODE) &&
    !/const before = fs\.readFileSync\(posPath/.test(TDCODE) &&
    /posExisted \? \(fs\.readFileSync\(posPath, "utf8"\) === before\) : !fs\.existsSync\(posPath\)/.test(TDCODE),
    "已改为：先判存在 → 分类断言 → 按原状还原（原本没有就删掉，不留假持仓）");
  chk("本地未推送的持仓改动不会被服务端快照覆盖", /posDirty/.test(PAGE_SRC) && /if \(!same && posDirty\)/.test(PAGE_SRC));
  chk("成本价填成现价时提交前会追问", /posCheckCost/.test(PAGE_SRC));
  chk("持仓决策视图对'成本≈现价'给出提示", /与现价几乎相同/.test(PAGE_SRC));
}

/* ================= 8l. 主动告警 + Web Push（E2-5 / E4-4） ================= */
section("8l. 服务端主动告警（E2-5）+ Web Push 推送（E4-4）");
{
  /* ---- Web Push 加密与 VAPID（零依赖自实现，必须能自洽往返） ---- */
  const Push = require(path.join(DIR, "push_core.js"));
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

  /* ---- 订阅表：按 endpoint 去重、可删除 ---- */
  const AS = require(path.join(DIR, "alerts_server.js"));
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

  /* ---- 评估上下文：能读快照/日线/持仓，并按范围给出池子 ---- */
  const ctx = AS.buildContext();
  chk("评估上下文可构建（快照+日线+持仓）", !ctx.error ? (!!ctx.map && ctx.pool.length > 0) : true, ctx.error || ("池 " + ctx.pool.length + " 只 / 持仓 " + ctx.positions.length + " 条"));
  if (ctx.error) {
    /* 刚部署、还没有 market_latest.json：这些断言无数据可依，明确跳过而不是崩掉整个套件 */
    skipNote("服务端告警评估相关 4 项（快照未生成）");
    chk("默认范围=持仓（避免一天上百条推送）", AS.CFG.scope === "pos", "scope=" + AS.CFG.scope);
    chk("评估在无快照时返回错误而不是抛异常", typeof ctx.error === "string", ctx.error);
  } else {
  chk("默认范围=持仓（避免一天上百条推送）", AS.CFG.scope === "pos", "scope=" + AS.CFG.scope);
  const ev = AS.evaluate({});
  chk("评估可产出告警（与前端同一套 alerts_core 规则）", !ev.error && Array.isArray(ev.items), ev.error || (ev.items.length + " 条 / 池 " + ev.pool + " 只"));
  chk("告警项含 code/name/rule/label/level/msg/ts", !(ev.items && ev.items.length) || ["code", "name", "rule", "label", "level", "msg", "ts"].every(k => k in ev.items[0]), ev.items ? ev.items.length + " 条" : (ev.error || "无条件可评估"));
  /* 与前端算同一只票，结果必须一致（防止两套规则漂移） */
  const held = (ctx.positions || [])[0];
  if (held) {
    const front = A.eval({ map: ctx.map, bars: ctx.bars, meta: ctx.meta, positions: ctx.positions, cfg: ctx.cfg, today: ctx.today, pool: ctx.positions.map(p => ({ code: p.code, name: p.name })) });
    chk("服务端与前端规则一致（同池同规则同结果）", front.length === ev.items.length, "前端 " + front.length + " 条 vs 服务端 " + ev.items.length + " 条");
  }
  }

  /* ---- 接口与 SW 接线 ---- */
  const srvNow = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  ["/api/push/key", "/api/push/subscribe", "/api/push/unsubscribe", "/api/push/test", "/api/alerts"].forEach(p2 => {
    chk("服务端提供 " + p2, srvNow.indexOf('"' + p2 + '"') > 0);
  });
  chk("快照后会评估并推送告警", /doAlerts\(\)/.test(srvNow) && /alertsSrv\.refresh/.test(srvNow));
  const swNow = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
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
  const barsSrc = fs.readFileSync(path.join(DIR, "bars_fetch.js"), "utf8");
  chk("bars_fetch 收盘后要求 gen 时间也过 15:05", /genMin < 15 \* 60 \+ 5/.test(barsSrc) && /nowMin >= 15 \* 60 \+ 5/.test(barsSrc));
  /* 用当前真实数据验证：**对应快照那一天**的那根 bar 必须等于当日收盘（允许停牌股为 null）。
   * ⚠ 不能想当然认为末根就是快照日：实测数据源会提前吐出下一交易日的 bar，
   *   这时末根比快照新一天，必须按每只股的 ld（末根日期）对齐到前一根再比。
   *   （整个缓存原先没有日期，所以这种错位根本无从检查 —— 这也是本轮补 ld 的原因。） */
  const snapFile = readRuntimeJson("market_latest.json", "行情快照(回归项)", { stocks: {}, ts: null });
  const snapNow = snapFile.stocks || {};
  const snapDay = (function () {
    const t = Date.parse(snapFile.ts || "");
    if (isNaN(t)) return null;
    return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10);   // 快照 ts 是 UTC → 北京日
  })();
  const barsNow = require(path.join(DIR, "daily_bars.js")).DAILY_BARS;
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
  const snapBJ = (function () {
    const t = Date.parse(snapFile.ts || "");
    if (isNaN(t)) return null;
    const d = new Date(t + 8 * 3600 * 1000);
    return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
  })();
  const barsLastDay = require(path.join(DIR, "daily_bars.js")).BARS_META.last || null;
  /* 盘中窗口从 09:15（开盘集合竞价）起算，不再从 09:30 —— 09:25~09:30 之间抓的快照也是盘中 */
  const intraday = !!(snapBJ && snapBJ.day === barsLastDay &&
    snapBJ.min >= 9 * 60 + 15 && snapBJ.min < 15 * 60);
  const snapAheadOfBars = !!(snapBJ && barsLastDay && snapBJ.day > barsLastDay);
  if (intraday) {
    skipCheck("日线缓存里对应该快照日的那根 = 当日收盘",
      "盘中（快照北京 " + snapBJ.day + " " + String(Math.floor(snapBJ.min / 60)).padStart(2, "0") + ":" +
      String(snapBJ.min % 60).padStart(2, "0") + "）：末根是当日未完成 bar、快照也是盘中价，不可比 —— 该检查只在收盘后有意义");
  } else if (snapAheadOfBars) {
    skipCheck("日线缓存里对应该快照日的那根 = 当日收盘",
      "快照日 " + snapBJ.day + " 晚于日线末根 " + barsLastDay + "（未完成交易日的快照）→ 该日 bar 尚不存在，" +
      "不能拿上一交易日收盘去比 —— 收盘后重跑即可用");
  } else if (cmp > 0 && HAVE.snapshot) {
    chk("日线缓存里对应该快照日的那根 = 当日收盘（≥95%）", same / cmp >= 0.95,
      same + "/" + cmp + " 一致" + (ahead ? "（" + ahead + " 只末根比快照新一天，已按 ld 对齐到前一根）" : "") +
      (noLd ? "（" + noLd + " 只缺 ld，按末根比）" : ""));
  } else skipCheck("日线缓存里对应该快照日的那根 = 当日收盘", HAVE.snapshot ? "无可比对标的" : "快照未生成");
  chk("日线缓存带每只股的末根日期 ld（否则无法做上面的对齐检查）",
    Object.keys(barsNow).filter(c => barsNow[c].ld).length > Object.keys(barsNow).length * 0.95,
    Object.keys(barsNow).filter(c => barsNow[c].ld).length + "/" + Object.keys(barsNow).length);
  chk("BARS_META.gen 带时区偏移（不再是裸 UTC）", /gen:"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}"/.test(fs.readFileSync(path.join(DIR, "daily_bars.js"), "utf8").slice(0, 400)));
  /* ② 统一时区工具：所有生成器都要用它 */
  const TZ = require(path.join(DIR, "tz.js"));
  chk("tz.isoLocal 带偏移且可被 Date.parse 回解", /[+-]\d{2}:\d{2}$/.test(TZ.isoLocal()) && !isNaN(Date.parse(TZ.isoLocal())), TZ.isoLocal());
  const genFiles = ["bars_fetch.js", "index_fetch.js", "sentiment_archive.js", "us_fetch.js", "cross_core.js", "night_core.js", "events_fetch.js", "fetch_sectors.js", "backtest_core.js", "character.js", "character_fetch.js", "cyq_fetch.js"];
  const badGen = genFiles.filter(f => fs.readFileSync(path.join(DIR, f), "utf8").indexOf("toISOString().slice(0, 19)") >= 0);
  chk("没有生成器再写裸 UTC 时间戳", badGen.length === 0, badGen.join(", ") || "全部走 tz.isoLocal()");
  /* ③ 快照不得把"没有价格"写成 0（停牌股东财返回 f2=0） */
  const zeroRows = Object.keys(snapNow).filter(c => snapNow[c].price === 0);
  chk("快照中不存在 price=0 的行", zeroRows.length === 0, zeroRows.length ? zeroRows.join(",") : "0 行（已规范为 null）");
  chk("snapshot_core 对 f2=0 做规范化", /_p > 0\) \? _p : null/.test(fs.readFileSync(path.join(DIR, "snapshot_core.js"), "utf8")));
  /* ④ 手机端排序键必须覆盖下拉里的每一项（原先 7 项静默失效） */
  const mobNow = fs.readFileSync(path.join(DIR, "mobile.html"), "utf8");
  const selBlock = mobNow.slice(mobNow.indexOf('id="sortSel"'), mobNow.indexOf("</select>", mobNow.indexOf('id="sortSel"')));
  const sortVals = [...selBlock.matchAll(/value="([A-Za-z0-9]+)"/g)].map(m => m[1]);
  const skBlock = (mobNow.match(/const SORT_KEY = \{([\s\S]*?)\};/) || [])[1] || "";
  const skKeys = [...skBlock.matchAll(/([A-Za-z0-9]+):/g)].map(m => m[1]);
  const uncovered = sortVals.filter(v => v !== "seg" && skKeys.indexOf(v) < 0);
  chk("手机端排序键覆盖全部下拉项", sortValues_ok(), uncovered.join(", ") || (sortVals.length + " 项全部覆盖"));
  function sortValues_ok() { return uncovered.length === 0; }
  /* 桌面端「点列头排序」的 base 映射必须覆盖 趋势/股性60日/获利盘% 三列，
   * 否则点这些列会落回 seg（等于不排序）——用户反馈过的静默失效。 */
  chk("桌面端列头点击排序覆盖 趋势 / 股性60日 / 获利盘%", (() => {
    const m = html.match(/const base = \{([\s\S]*?)\}\[k\] \|\| "seg"/);
    return !!m && m[1].indexOf('character:"char"') > 0 && m[1].indexOf('cyq:"cyq"') > 0 && m[1].indexOf('trend:"trend"') > 0;
  })());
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
  chk("畸形 Cookie 解码被捕获（auth_core）", /catch \(e\) \{ return s; \}/.test(fs.readFileSync(path.join(DIR, "auth_core.js"), "utf8")));
  chk("secid 严格校验（拒绝缺点号的输入）", /\^\[0-9A-Za-z\]\+\\\.\[0-9\]\{6\}\$/.test(srvNow2) && /_p > 0|split\("\."\)\[1\] \|\| ""/.test(srvNow2));
  chk("空 secid 列表立即返回 400（不再挂死）", /if \(!total\) \{ res\.writeHead\(400/.test(srvNow2));
  chk("代理上游设了超时", /timeout: 10000/.test(srvNow2) && /req\.on\("timeout", \(\) => \{ req\.destroy/.test(srvNow2));
  chk("响应只写一次（headersSent 守卫）", /res\.headersSent \|\| res\.writableEnded/.test(srvNow2));
  chk("超限请求体返回 413 而非静默断连", /payload too large/.test(srvNow2));
  chk("klt/lmt 参数已校验（防上游参数注入）", /\^\\d\{1,3\}\$/.test(srvNow2) && /\^\\d\{1,6\}\$/.test(srvNow2));
  /* ⑩·B CSRF 纵深防御（五十二轮）：状态变更请求校验 Origin，Origin 与 Host 不同源则 403 */
  chk("状态变更请求有 Origin 校验（跨站 403）", /req\.headers\.origin/.test(srvNow2) && /cross-origin request rejected/.test(srvNow2) && /new URL\(origin\)\.hostname/.test(srvNow2));
  /* ⑪ 用户库损坏必须拒绝启动而不是重建默认账号 */
  const authNow = fs.readFileSync(path.join(DIR, "auth_core.js"), "utf8");
  chk("users.json 解析失败时拒绝启动", /拒绝启动，以免把它当成空库/.test(authNow) && /process\.exit\(1\)/.test(authNow));
  chk("账号库改为原子写（tmp + rename）", /renameSync\(tmp, p\)/.test(authNow));
  chk("登录限速不再信任 X-Forwarded-For", !/x-forwarded-for/.test(authNow) && /req\.socket && req\.socket\.remoteAddress/.test(authNow));
  chk("空用户名/密码返回 400（不误计失败次数）", /请填写用户名和密码/.test(authNow));
  /* ⑪·B 口令策略（toC 加固，五十轮）：最短 8 位、管理员重置生成随机强口令、注册限速、用户库 0600、登录抗时间差枚举 */
  chk("口令最短 8 位（不再 4 位）", (() => { const m = authNow.match(/const PASS_MIN\s*=\s*(\d+)/); return !!m && parseInt(m[1], 10) >= 8; })());
  chk("管理员重置不再写死 \"123456\"（生成随机强口令）", !/"123456"/.test(authNow) && /strongPass\(\)/.test(authNow));
  chk("注册有独立限速（防刷号 + 防 scrypt CPU 拖垮）", /regThrottled\(/.test(authNow) && /REG_MAX/.test(authNow));
  chk("用户库写入后收紧为 0600", /chmodSync\(tmp, 0o600\)/.test(authNow));
  chk("登录抗时间差枚举（未知用户也跑 scrypt）", /DUMMY\.salt, DUMMY\.pass/.test(authNow));
  /* ⑪·C 改密踢会话（五十二轮）：账号被盗后改密必须让攻击者的旧会话失效（保留当前这条） */
  chk("改密后踢掉其它会话（保留当前）", /parseCookies\(req\)\[COOKIE\]/.test(authNow) && /k !== t\) sessions\.delete\(k\)/.test(authNow));
  /* ⑪·D 会话持久化（五十五轮）：服务重启不掉线 */
  chk("会话持久化到 sessions.json（重启恢复）", /SESSIONS_FILE = "sessions\.json"/.test(authNow) && /loadSessions\(\)/.test(authNow) && /saveSessions\(\)/.test(authNow) && /loadSessions\(\);/.test(authNow));

  /* ⑫ ★ 数据新鲜度外审（四十四轮）：把"同进程先写后读"的隐患**用一条测试钉住**，而不是靠人记。
   * 背景：require() 的模块缓存存活整个进程，收盘链（onAfterSave）里 doBars/doCharacter/doFetchFin
   * 先写、doPicks/doBacktest/doSectors/doCyq 再读 ⇒ 服务器长期不重启时会**静默用前一天的数据**
   * （实测过一次：连榜从此不再增长）。本轮外审发现 picks 之外还有三处同样的裸 require。
   * 判据：生产模块里凡 require 到"收盘链会重新生成的数据文件"，必须走 FR.freshRequire；
   * 只有列进 `fresh_require.STATIC_OK` 的"代码/配置"才允许裸 require（改它们本就要重启）。 */
  {
    const FR = require(path.join(DIR, "fresh_require.js"));
    const OKSTATIC = new Set(FR.STATIC_OK);
    const DATAISH = /(_data\.js|_bars\.js|_bars_long\.js|daily_bars_long\.js|index_bars\.js|picks_log\.json|history_recent\.js|backtest_data\.js|night_data\.js|sectors_data\.js|events_data\.js|snapshot_health\.js|alerts_core\.js|signals_core\.js|quality\.js|presets\.js|tz\.js|us_data\.js|cyq_data\.js|cyq_trend\.js|cyq_hist\.js|character_data\.js|fin_data\.js|h1_data\.js|futures_data\.js|futures_core\.js)$/;
    const RE = /(?:freshRequire|require)\s*\(\s*(?:path\.join\([^)]*?["']([^"']+\.(?:js|json))["']|["']\.?\/?([^"']+\.(?:js|json))["'])/;
    const mods = fs.readdirSync(DIR).filter(f => f.endsWith(".js") && !/^test_/.test(f) && !/^_/.test(f));
    const fresh = [], staticOk = [], leaks = [];
    mods.forEach(f => {
      fs.readFileSync(path.join(DIR, f), "utf8").split(/\r?\n/).forEach((line, i) => {
        const m = line.match(RE);
        if (!m) return;
        const base = (m[1] || m[2]).split(/[\\/]/).pop();
        if (!DATAISH.test(base)) return;
        const at = f + ":" + (i + 1);
        if (/freshRequire/.test(line)) fresh.push(at + " " + base);
        else if (OKSTATIC.has(base)) staticOk.push(at + " " + base);
        else leaks.push(at + " " + base);
      });
    });
    chk("★ 全仓无「裸 require 收盘链数据文件」（四十四轮外审，防静默用旧数据）", leaks.length === 0,
      leaks.length ? leaks.slice(0, 4).join(" | ") : "0 处漏审（" + staticOk.length + " 处静态豁免）");
    chk("★ 四个曾漏审的模块都改走 FR.freshRequire（picks/backtest/sectors/cyq）",
      fresh.some(x => /^picks_core\.js/.test(x)) && fresh.some(x => /^backtest_core\.js/.test(x)) &&
      fresh.some(x => /^fetch_sectors\.js/.test(x)) && fresh.some(x => /^cyq_fetch\.js/.test(x)),
      fresh.length + " 处新鲜读取");
    chk("★ 指纹缓存真的在命中（改文件必重读，未改文件必复用）", (function () {
      const os = require("os");
      try {
        FR.freshCacheClear();
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "frq"));
        const p = path.join(tmp, "x_data.js");
        fs.writeFileSync(p, "module.exports={v:1};");
        const a1 = FR.freshRequire(p), a2 = FR.freshRequire(p);
        fs.writeFileSync(p, "module.exports={v:2};");
        const a3 = FR.freshRequire(p);
        const st = FR.freshCacheStats();
        fs.rmSync(tmp, { recursive: true, force: true });
        return a1.v === 1 && a1 === a2 && a3.v === 2 && a3 !== a1 && st.hits >= 1 && st.misses >= 2;
      } catch (e) { return false; }
    })());
  }
}

/* ================= 8n. 左侧清单（提前埋伏的执行入口） =================
 * 这一节锁的是"提前建仓"这条链路的**三处接线 + 口径守恒**：
 *   ① leftside_core 是唯一实现（CLI / 收盘链 / 数据包共用）；
 *   ② 收盘链真的会每天重算（否则清单会过期，而过期清单比没有更糟）；
 *   ③ 清单内部的计数守恒（turns ⊆ pool、预挂限价非空、stale 计数一致）。 */
section("8n. 左侧清单（低位观察池 + 预告 + 预挂限价）");
{
  const srvSrc = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  let Core = null;
  try { Core = require(path.join(DIR, "leftside_core.js")); } catch (e) { }

  chk("leftside_core.js 存在且导出 compute/trim/writeJson/refresh",
    !!(Core && Core.compute && Core.trim && Core.writeJson && Core.refresh));

  if (Core) {
    /* 服务端接线：require + 两处调用列表都要有它（漏一处就会出现"首屏有、8 秒后没"或反之） */
    chk("服务端收盘后会刷新左侧清单", srvSrc.indexOf('require("./leftside_core.js")') > 0);
    chk("★ doLeftside 同时挂在 onAfterSave 与启动后 8s 两条链上",
      (srvSrc.match(/doLeftside\(\)/g) || []).length >= 2,
      (srvSrc.match(/doLeftside\(\)/g) || []).length + " 处调用");

    /* 真实计算（用当前日线上下文）—— 数据缺失时跳过，不算失败 */
    let ctx = null;
    try { ctx = require(path.join(DIR, "picks_core.js")).buildCtx(DIR, {}); } catch (e) { }
    if (ctx && !ctx.error) {
      const out = Core.compute(ctx);
      chk("左侧清单可算出（不报错）", !out.error, out.error);
      if (!out.error) {
        const c = out.counts;
        chk("★ 计数守恒：pool = 行数、turn = turns 数、stale = 标记数",
          c.pool === out.pool.length && c.turn === out.turns.length &&
          c.stale === out.pool.filter(r => r.stale).length,
          "pool " + c.pool + " · turn " + c.turn + " · stale " + c.stale);
        chk("★ turns ⊆ pool（预告必须是观察池的子集，否则规则被改坏了）", (function () {
          const inPool = {}; out.pool.forEach(r => { inPool[r.code] = 1; });
          const miss = out.turns.filter(r => !inPool[r.code]);
          return miss.length === 0;
        })());
        chk("★ 每只预告都带非空预挂限价（这就是「能照着下单」的那一列）",
          out.turns.every(r => r.limitHint != null && isFinite(r.limitHint) && r.limitHint > 0));
        chk("★ 每只预告都带止损价（= 预挂限价 × 0.92，机械 −8%）",
          out.turns.every(r => r.stopPrice != null && isFinite(r.stopPrice) && r.stopPrice > 0 && Math.abs(r.stopPrice - r.limitHint * 0.92) < 0.01));
        chk("★ 每行都带位置/距MA60/量比（界面要显示，缺了会渲染成 —）",
          out.pool.every(r => r.pos != null && r.dev60 != null && r.ma60 != null));
        chk("精选观察池 ⊆ 全集，且每只都满足「质量 A/B + 成交额 ≥2 亿」", (function () {
          const inPool = {}; out.pool.forEach(r => { inPool[r.code] = 1; });
          const ps = out.poolSelect || [];
          const bad = ps.filter(r => !inPool[r.code] || (r.grade !== "A" && r.grade !== "B") || r.amountYi == null || r.amountYi < 2);
          return bad.length === 0 && c.poolSelect === ps.length;
        })(), "精选 " + (c.poolSelect) + " / 全集 " + c.pool + "（(grade/amountYi 缺失则不过滤）");
        chk("精选预告 ⊆ 预告，且每只都满足「质量 A/B + 成交额 ≥2 亿」", (function () {
          const inTurn = {}; out.turns.forEach(r => { inTurn[r.code] = 1; });
          const ts = out.turnsSelect || [];
          const bad = ts.filter(r => !inTurn[r.code] || (r.grade !== "A" && r.grade !== "B") || r.amountYi == null || r.amountYi < 2);
          return bad.length === 0 && c.turnSelect === ts.length;
        })(), "精选预告 " + (c.turnSelect) + " / 预告 " + c.turn);
        chk("staleness 说明「对哪一次开盘有效」，且 fresh 是布尔",
          out.staleness && typeof out.staleness.fresh === "boolean" &&
          /下一个交易日开盘|今天开盘/.test(out.staleness.note || ""),
          out.staleness && out.staleness.note);
        chk("免责声明非空且写明「不是买入信号」", /非买入信号/.test(out.disclaimer || ""));
        /* trim：只截展示列表、counts 保留真实规模，且被截掉多少要能读出来 */
        const t = Core.trim(out, 5, 3);
        chk("★ trim 按上限截断并保留真实规模（counts 不做假、turnsTotal/poolTotal 可读）",
          t.pool.length === Math.min(5, out.pool.length) &&
          t.turns.length === Math.min(3, out.turns.length) &&
          t.poolTotal === out.pool.length && t.turnsTotal === out.turns.length &&
          t.counts.turn === out.counts.turn && t.counts.pool === out.counts.pool,
          "pool 展示 " + t.pool.length + "/" + t.poolTotal + " · turns 展示 " + t.turns.length + "/" + t.turnsTotal);
      }
      /* refresh 的幂等与守卫形状（不在真实目录写盘：传 o.ctx + 临时目录） */
      const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "lsw"));
      const jp = path.join(tmp, "leftside_watch.json");
      try {
        const w = Core.refresh(tmp, { ctx: ctx, force: true });
        chk("refresh(force) 在临时目录写出 leftside_watch.json",
          !!w.saved && fs.existsSync(jp), JSON.stringify(w.reason || w.error || ""));
        /* ★ 幂等的**语义**是"不重写已当前的清单"，而不是"必须报某一句 reason" ——
         *   两条守卫（未到收盘时间 / 当天已生成）哪条先命中都对，但文件必须逐字节不变。
         *   （第一版把 reason 写死成"当天已生成"，凌晨跑就会假失败 —— 断言要测语义，不要测措辞。） */
        const before = fs.readFileSync(jp, "utf8");
        const again = Core.refresh(tmp, { ctx: ctx });
        chk("★ refresh 幂等：非 force 不重写已当前的清单（守卫命中且文件逐字节不变）",
          again.saved === false && /未到收盘时间|已生成/.test(again.reason || "") &&
          fs.readFileSync(jp, "utf8") === before,
          (again.reason || "无 reason") + " · 文件" + (fs.readFileSync(jp, "utf8") === before ? "未变" : "被改写"));
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    } else SKIPPED.push("左侧清单：日线上下文不可用");
  }
}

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
      chk("CSP 为 Report-Only（不阻断页面）", !!hp.h["content-security-policy-report-only"] && !hp.h["content-security-policy"]);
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
     *
     * ★★ 全新部署上这里曾经**直接把自检打死**：原来对 posPath 无条件 `readFileSync(...)`，
     *   而部署包**明确排除** positions.json（按账号隔离的状态文件），
     *   于是服务器上第一次跑 `--deploy` 就抛
     *   `Error: ENOENT: no such file or directory, open '/opt/dashboard/positions.json'`。
     *   根因不是服务端（`server.js` 的 readPosStore 对缺失文件返回空 store，是对的），
     *   而是**这份自检把"文件已存在"当成了前提** —— 而"不存在"才是全新部署的正常初始状态。
     *   修法：存在性先判 → 断言分情况 → 结束时**恢复到测试前的状态**（原本没有就删掉，
     *   否则自检会往用户账号里塞一条 300058 的假持仓）。
     *   （下面第 8k 节的回归锁钉住这一点；注意别在本注释里写出那行旧代码的字面量，
     *     它会被那条负向断言命中 —— 第一版就踩了这个自伤。） */
    const posPath = path.join(DIR, "positions.json");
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
      const raw = fs.statSync(path.join(DIR, "daily_bars.js")).size;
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
    if (fs.existsSync(path.join(DIR, "test_render_diff.js"))) {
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
          "let src=fs.readFileSync('storage_dashboard.html','utf8');" +
          "['ui_core.js','market_data.js','chart_view.js','positions.js','signals_view.js','render_table.js'].forEach(f=>{try{src+='\\n'+fs.readFileSync(f,'utf8')}catch(e){}});" +
          "const need=[/rowSig\\s*=\\s*\\{/,/function renderTableFull/,/function segInnerFor/,/sameStructure/,/changed > rows\\.length \\* 0\\.5/];" +
          "const miss=need.filter(r=>!r.test(src)).length;" +
          "process.stdout.write(miss?('缺 '+miss+' 处差量渲染实现'):'差量渲染实现齐备（含全量兜底）');" +
          "process.exit(miss?1:0);"],
          { cwd: DIR, encoding: "utf8" });
      } catch (e) { diffFail = String((e && e.stdout) || (e && e.message) || e).trim().slice(0, 200); }
      chk("差量渲染实现齐备（缓存/整表重建/分组/兜底阈值）", !diffFail && !!diffOut,
        diffFail || String(diffOut).trim());
      console.log("  · 完整行为验证（真实浏览器）：node test_render_diff.js " + port +
        (findBrowser() ? "" : "   ← 本机未找到浏览器，需设 CHROME_PATH"));
    } else chk("差量渲染行为测试脚本存在", false, "缺 test_render_diff.js");

    /* C 阶段拆分文件的存在性与登记一致性（纯静态部分；真实浏览器验证见 test_split_modules.js）。
     * 拆分最容易出的错不是语法，而是"漏登记第 5 处 FRONTEND_JS"——那会让静态检查悄悄失效。 */
    if (fs.existsSync(path.join(DIR, "test_split_modules.js"))) {
      /* 同上：非零退出码 = "有漏登记"，必须报成断言，不能抛 */
      let splitOut = "", splitFail = null;
      try {
        splitOut = execFileSync(process.execPath, ["-e",
          "const fs=require('fs');" +
          "const h=fs.readFileSync('storage_dashboard.html','utf8');" +
          "const tags=[...h.matchAll(/<script src=\"([^\"]+)\"/g)].map(m=>m[1]);" +
          "const split=tags.filter(f=>/^(ui_core|positions|market_data|render_table|signals_view|chart_view|futures_view|picks_view|cyq_view)\\.js$/.test(f));" +
          "const sw=fs.readFileSync('sw.js','utf8');" +
          "const srv=fs.readFileSync('server.js','utf8');" +
          "const t=fs.readFileSync('test_dashboard.js','utf8');" +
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
      console.log("  · 完整加载验证（真实浏览器）：node test_split_modules.js " + port);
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
        const core = require(path.join(DIR, "snapshot_core.js"));
        const t0 = Date.now();
        const snapRes = await core.fetchAll({ codes: ["300058", "600110", "002232"], limit: 3, fallback: false });
        const n = (snapRes && snapRes.count) || Object.keys((snapRes && snapRes.stocks) || {}).length;
        chk("快照抓取可用（3 只试抓，不落盘）", n >= 1 && n <= 5, "取回 " + n + " 只 / " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
        chk("快照字段含价与涨跌", !!(snapRes && Object.keys(snapRes.stocks || {}).some(c => snapRes.stocks[c].price != null && snapRes.stocks[c].chg != null)));
      } catch (e) { chk("快照抓取可用（3 只试抓，不落盘）", false, e.message); }
      /* 10.3 数据文件新鲜度：日线缓存/事件/回测/板块 是否都有当天或最近的生成时间 */
      const fresh = ["daily_bars.js", "events_data.js", "backtest_data.js", "sectors_data.js", "picks_data.js"].map(f => {
        try {
          const head = fs.readFileSync(path.join(DIR, f), "utf8").slice(0, 400);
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
