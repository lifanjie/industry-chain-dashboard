/* =============================================================================
 * pool_monitor.js — 「龙虎榜 / 涨停板」纳入监控池（用户点名：B 口径）
 *
 * 用户指令（2026-10-09）：「更新龙虎榜和涨停板，添加到股票池」+ 口径拍板 **B**
 *   （要的是"把这两类异动票纳入监控"，而不是"符合 20 日涨幅≥35% 才能进池"）。
 *
 * 设计（三条纪律都来自本仓既有约定）：
 *   ① **只读默认**：不加 `--apply` 只打印将要写入的内容（与 pool_scan 同一风格）。
 *   ② **可复跑 + 幂等**：只替换 `monitor` 这一条链，其余链逐字节不动；同日重跑结果相同。
 *   ③ **不编行业**：龙虎榜/涨停票的"该挂哪条产业链"工具**不判**（`pool_scan` 的既定纪律），
 *      所以本工具只写**有据可查的字段**：`note` = 当日实测数据（连板/封单/净买额/涨跌幅），
 *      `seg` 只有两档（涨停连板 / 龙虎榜机构）。⚠ 产业归类仍需人工补。
 *
 * 取数（2026-10-09 实测，全部记在这里，别再照抄别的写法）：
 *   · 涨停池：东财 `push2ex.eastmoney.com/getTopicZTPool`（**通**，实测 28 只/126ms）。
 *   · 龙虎榜：东财 `datacenter-web.eastmoney.com/api/data/v1/get` 的
 *     `RPT_ORGANIZATION_TRADE_DETAILS`（**通**）。⚠ 两条实测教训：
 *       ⓐ 排序参数写 `NET_BUY_AMT` 会回 `NET_BUY_AMT排序列不存在`（**不是没数据**，换个键就行）⇒ 本工具不排序。
 *       ⓑ **龙虎榜要收盘后 18:00 左右才发布**：`filter=(TRADE_DATE='今天')` 盘中一律回
 *         `返回数据为空 code:9201`（实测 10-09 空 / 10-08 有 46 条）。⇒ 工具会**回退到最近有数据的交易日**，
 *         并在输出里**点名用的是哪一天**（绝不把上一交易日的榜单当今天的）。
 *
 * 用法：
 *   node tools/pool_monitor.js                  # dry-run：只打印
 *   node tools/pool_monitor.js --apply          # 真写 data/presets.js（只动 monitor 链）
 *   node tools/pool_monitor.js --day=20261009   # 指定交易日（默认今天）
 *   node tools/pool_monitor.js --json           # 机器面
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), https = require("https"), os = require("os");
const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, "data");
const PRESETS = path.join(DATA, "presets.js");
const CHAIN = "monitor";
const LABEL = "🐲 龙虎榜 · 涨停板（监控池）";
const SEG_UP = "涨停连板", SEG_LHB = "龙虎榜机构";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";

const args = process.argv.slice(2);
/* ★ N293 入口闸门（唯一实现 `src/shared/cli_flags.js`）：`--help` 退 0、未知标志退 2，都在**取数之前**。
 *   ⚠ 判据要求源码里出现字面量 `require("../src/shared/cli_flags.js")`（写成 `path.join` 会被判"无闸门"）。 */
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(args, ["--apply", "--json", "--day", "--keep-tmp", "--debug-guard"],
  "用法：node tools/pool_monitor.js [--apply] [--json] [--day=YYYYMMDD]");
if (_g.exit !== null) process.exit(_g.exit);
/* ★ 2026-11-06 停用：用户点名删除 `monitor` 链（内容搬到独立页面 `/lhb`，取数在 `src/fetch/lhb_live.js`）。
 *   保留 `--help`（闸门判据要它），但**任何写盘路径都不再走** —— 否则跑一次就把已删的链原样塞回 `presets.js`。 */
if (args.indexOf("--help") < 0 && args.indexOf("-h") < 0) {
  console.error("⚠ 本工具已停用（2026-11-06）：`monitor` 链已删除，龙虎榜/涨停板改由独立页面 /lhb 提供" +
    "（GET /api/lhb，60s 缓存；取数与晋级率聚合在 src/fetch/lhb_live.js）。本工具不再写 data/presets.js。");
  process.exit(2);
}
const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
const APPLY = args.indexOf("--apply") >= 0, JSONOUT = args.indexOf("--json") >= 0;

const get = url => new Promise((res, rej) => {
  const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://data.eastmoney.com/" }, timeout: 20000 }, r => {
    let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => res(d));
  });
  req.on("error", rej); req.on("timeout", () => { req.destroy(); rej(new Error("timeout")); });
});
const pad = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
const dash = s => s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
const yi = v => (v == null || isNaN(v)) ? "?" : (v / 1e8).toFixed(2) + "亿";
/* 板别：前端与 picks 都用这个口径（main / gem 创业板 / star 科创 / bj 北证） */
function boardOf(code) {
  if (/^68/.test(code)) return "star";
  if (/^30/.test(code)) return "gem";
  if (/^(4|8|9)/.test(code)) return "bj";
  return "main";
}
/* 涨停池（实时）*/
async function fetchLimitUp(day) {
  const b = await get("https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=" + day);
  const j = JSON.parse(b || "{}");
  const pool = ((j.data || {}).pool) || [];
  return pool.map(x => ({ code: String(x.c), name: String(x.n), chg: x.zdp, lbc: x.lbc || 1, fund: x.fund, fbt: x.fbt, amount: x.amount }));
}
/* 龙虎榜机构明细；返回 {day, rows}；盘中今天必空 ⇒ 回退到最近有数据的交易日 */
async function fetchLHB(day) {
  let d = day;
  for (let back = 0; back < 10; back++) {
    const b = await get("https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ORGANIZATION_TRADE_DETAILS&columns=ALL&pageSize=500&pageNumber=1&filter=(TRADE_DATE='" + dash(d) + "')");
    const j = JSON.parse(b || "{}");
    const rows = ((j.result || {}).data) || [];
    if (rows.length) {
      /* 同一天同一只票会按营业部/机构多条 ⇒ 按代码聚合：净买额求和、上榜次数计数 */
      const agg = {};
      rows.forEach(x => {
        const c = String(x.SECURITY_CODE);
        const a = agg[c] = agg[c] || { code: c, name: String(x.SECURITY_NAME_ABBR), net: 0, buy: 0, sell: 0, seats: 0, chg: x.CHANGE_RATE, freecap: x.FREECAP };
        a.net += Number(x.NET_BUY_AMT) || 0; a.buy += Number(x.BUY_AMT) || 0; a.sell += Number(x.SELL_AMT) || 0; a.seats += 1;
      });
      return { day: d, rows: Object.keys(agg).map(k => agg[k]) };
    }
    const p = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)));
    p.setUTCDate(p.getUTCDate() - 1);
    d = ymd(new Date(p.getTime()));
  }
  return { day: null, rows: [] };
}
/* 读现有 presets（只要 monitor 链的现状，用于对拍） */
function readChain() {
  const raw = fs.readFileSync(PRESETS, "utf8");
  const at = raw.indexOf("\nconst " + CHAIN.toUpperCase() + " =") >= 0 ? raw.indexOf("\nconst " + CHAIN.toUpperCase() + " =") : raw.indexOf("\n" + CHAIN + ":");
  return { raw, at };
}
(async () => {
  const day = opt("day", ymd(new Date()));
  const [up, lhb] = [await fetchLimitUp(day).catch(() => []), await fetchLHB(day).catch(() => ({ day: null, rows: [] }))];
  if (!up.length && !lhb.rows.length) { console.error("取数全失败（涨停池与龙虎榜都空）⇒ 不写任何东西"); process.exit(2); }
  const rows = [];
  up.forEach(x => rows.push({ code: x.code, name: x.name, seg: SEG_UP, board: boardOf(x.code), def: true,
    note: (x.lbc > 1 ? x.lbc + "连板" : "涨停") + " · 封单 " + yi(x.fund) + " · 成交 " + yi(x.amount) + " · " + (x.chg > 0 ? "+" : "") + Number(x.chg).toFixed(2) + "%（" + dash(day) + "）" }));
  lhb.rows.forEach(x => rows.push({ code: x.code, name: x.name, seg: SEG_LHB, board: boardOf(x.code), def: true,
    note: "机构" + x.seats + "席 · 净买 " + yi(x.net) + "（买 " + yi(x.buy) + " / 卖 " + yi(x.sell) + "）· 当日 " + (x.chg > 0 ? "+" : "") + Number(x.chg).toFixed(2) + "%（" + dash(lhb.day || day) + "）" }));
  /* 去重：同一只票两类都上榜 ⇒ 取涨停那一条（更强的异动信号），并在 note 里注明它也上了龙虎榜 */
  const seen = {}, final = [];
  rows.forEach(r => { if (!seen[r.code]) { seen[r.code] = r; final.push(r); return; } if (r.seg === SEG_UP) { seen[r.code] = r; final[final.indexOf(final.find(x => x.code === r.code))] = r; } });
  const lhbSet = new Set(lhb.rows.map(x => x.code));
  final.forEach(r => { if (r.seg === SEG_UP && lhbSet.has(r.code)) r.note += " · 同日亦上龙虎榜"; });
  final.sort((a, b) => (a.seg === b.seg ? (a.code < b.code ? -1 : 1) : (a.seg === SEG_UP ? -1 : 1)));

  /* ★ 过滤：**没有日线（或日线不足 60 根）的不进池** —— 链的因子/股性都建立在日线上，
   *   新上市标的进池只会让 `daily_bars` 覆盖判据（`test_dashboard` §2，缺 >2 只即红）与因子一起失真。
   *   实测（2026-10-09）：当日涨停里的 `301686/301699` 与龙虎榜里的 `920025/920201` 都是这种"无历史"新上市。
   *   ⚠★ 2026-10-12 修（用户点名）：`data/daily_bars.js` **只覆盖池内代码**（实测 1034 只、`codes not in pool = 0`）
   *     ⇒ 池外代码 `barLen[code] === undefined` ⇒ `!(undefined >= 60)` ⇒ **一律被当成"0 根"剔掉**
   *     ⇒ 这个工具**永远新增不了池外标的**，与它抬头写的"把这两类异动票纳入监控"正好相反
   *     （修前当天实测：85 条候选里 **45 条池外被静默剔掉**）。现在池外代码**实取**日线根数。
   *   ⚠ 判不了（两个源都取不到）**不剔**：与下面那个 catch 同一条纪律「判不了不许静默删人」。 */
  const barLen = {};
  try {
    const sb2 = {}; require("vm").createContext(sb2);
    require("vm").runInContext(fs.readFileSync(path.join(DATA, "daily_bars.js"), "utf8") + "; this.B = DAILY_BARS;", sb2);
    Object.keys(sb2.B || {}).forEach(c => { barLen[c] = (sb2.B[c].c || []).length; });
  } catch (e) { /* 日线不在 ⇒ 不过滤（判不了不许静默删人） */ }
  /* 池外代码实取：腾讯 `newfqkline`（与 `bars_fetch.js` **同一端点/同一取值**）→ 失败退新浪日K */
  const NEED = 200;   /* 判据只到 60 根 ⇒ 200 足够，且不必去碰源端 ~641 的硬顶 */
  async function remoteBars(code) {
    const sym = require("../src/shared/market_of.js").symbolOf(code);
    try {
      const j = JSON.parse(await get("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" + sym + ",day,,," + NEED + ",qfq"));
      const d = ((j.data || {})[sym]) || {};
      const rows = d.qfqday || d.day || [];
      if (rows.length) return rows.length;
    } catch (e) { /* 换下一源 */ }
    try {
      const j2 = JSON.parse(await get("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=" + sym + "&scale=240&ma=no&datalen=" + NEED));
      if (Array.isArray(j2) && j2.length) return j2.length;
    } catch (e) { /* 取不到 */ }
    return null;
  }
  const unjudged = [];
  if (Object.keys(barLen).length) {                     /* 只在本地日线读到了的时候才去补池外（否则整体不过滤） */
    for (const r of final) {
      if (barLen[r.code] !== undefined) continue;
      const n = await remoteBars(r.code);
      if (n == null) unjudged.push(r.code);             /* 判不了 ⇒ 不写进 barLen，下面按"保留"处理 */
      else barLen[r.code] = n;
    }
  }
  const kept = [], dropped = [];
  final.forEach(r => {
    if (unjudged.indexOf(r.code) >= 0) { kept.push(r); return; }
    if (Object.keys(barLen).length && !(barLen[r.code] >= 60)) dropped.push(r.code + "(" + (barLen[r.code] || 0) + "根)");
    else kept.push(r);
  });

  const out = { day: day, lhbDay: lhb.day, chain: CHAIN, up: kept.filter(r => r.seg === SEG_UP).length, lhb: kept.filter(r => r.seg === SEG_LHB).length, dropped: dropped, unjudged: unjudged, rows: kept };
  if (JSONOUT) { console.log(JSON.stringify(out, null, 1)); if (!APPLY) return; }
  else {
    console.log("交易日 " + dash(day) + " · 涨停池 " + up.length + " 只 · 龙虎榜 " + (lhb.day ? dash(lhb.day) + "（**收盘后 18:00 才发布 ⇒ 盘中用的是上一交易日**）" : "**取不到**") + " " + lhb.rows.length + " 只");
    console.log("写入 monitor 链：" + out.up + " 条涨停连板 + " + out.lhb + " 条龙虎榜 = **" + kept.length + " 条**" +
      (dropped.length ? " · 剔掉无历史 " + dropped.length + " 只：" + dropped.join(",") : "") +
      (unjudged.length ? " · ⚠ 日线根数**判不了**（两个源都取不到）⇒ **未剔** " + unjudged.length + " 只：" + unjudged.join(",") : ""));
    kept.slice(0, 8).forEach(r => console.log("  " + r.code + " " + r.name.padEnd(8) + " [" + r.seg + "] " + r.note.slice(0, 60)));
    if (kept.length > 8) console.log("  … 其余 " + (kept.length - 8) + " 条见 --json");
    if (!APPLY) { console.log("\n（dry-run：没写盘。加 --apply 执行）"); return; }
  }
  /* ---- 组装：把新链作为 **`PRESETS` 的一个键**注入 ----
   * ⚠ 走过的弯路（都记着，别再犯）：① 插在**文件开头**不行 —— 那一段是注释，插进去会被当成注释的一部分；
   *   ② 块尾不能带逗号（下一条是独立的 `const PRESETS = {`）⇒ `const a = {...}, const PRESETS = …` 语法错。
   *   ⇒ 正解：在 `const PRESETS = {` 里找到**它自己的收尾 `};`**（花括号配平），把 `, monitor: {...}` 塞在 `}` 前。 */
  const raw = fs.readFileSync(PRESETS, "utf8");
  const start = raw.search(/^const PRESETS = \{/m);
  if (start < 0) { console.error("找不到 `const PRESETS = {`⇒ 拒绝写"); process.exit(2); }
  let depth = 0, end = -1;
  for (let i = start + "const PRESETS = {".length - 1; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"' || ch === "'" || ch === "`") { const q = ch; i++; while (i < raw.length && raw[i] !== q) { if (raw[i] === "\\") i++; i++; } continue; }
    if (ch === "/" && raw[i + 1] === "*") { i = raw.indexOf("*/", i) + 1; continue; }
    if (ch === "/" && raw[i + 1] === "/") { i = raw.indexOf("\n", i); continue; }
    if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0 || raw.slice(end, end + 2) !== "};") { console.error("`PRESETS` 的收尾不是 `};`（形状变了）⇒ 拒绝写"); process.exit(2); }
  const inner = CHAIN + ": {\n    label: " + JSON.stringify(LABEL) + ",\n    segOrder: [" + JSON.stringify(SEG_UP) + ", " + JSON.stringify(SEG_LHB) + "],\n    builtAt: " + JSON.stringify(day) + ",\n    stocks: [\n" +
    kept.map(r => "      " + JSON.stringify(r)).join(",\n") + "\n    ]\n  }";
  /* 已有这条链 ⇒ 把它**连同紧挨着的前后分隔符**一起切掉；否则追加。两种情况都插在 `PRESETS` 的 `}` 之前。
   * ⚠ 这条更新路径前后错了两次（先是切错方向留下 `,,`、再是漏掉前导逗号）——都是被自己的闸门当场拦下的。 */
  let next, mode = "已新增";
  const key = CHAIN + ": {";
  const at = raw.lastIndexOf("\n  " + key, end);
  if (at >= 0) {
    let d2 = 0, ce = -1;
    for (let i = at + ("\n  " + key).length - 1; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '"' || ch === "'" || ch === "`") { const q = ch; i++; while (i < raw.length && raw[i] !== q) { if (raw[i] === "\\") i++; i++; } continue; }
      if (ch === "{") d2++; else if (ch === "}") { d2--; if (d2 === 0) { ce = i; break; } }
    }
    /* 归一化：`head` 去掉尾逗号、`tail` 去掉首逗号，分隔符**由本工具统一补**（避免 `,,` 或漏逗号）。 */
    const head = raw.slice(0, at).replace(/,\s*$/, "");
    const tail = raw.slice(ce + 1).replace(/^\s*,/, "");
    next = head + ",\n  " + inner + tail;
    mode = "已更新";
  } else {
    next = raw.slice(0, end) + ",\n  " + inner + raw.slice(end);
  }
  /* ---- 写盘前闸门（**静态**）：解析得回来 + seg/代码/name/note/def + def 规模 ----
   * ⚠ 为什么不起子进程用真 loader 验：那需要"写临时根 → 起子进程 → 读回"三段配合，而实测这段在
   *   Windows 上**读回半截文件**（同一次里 `stat.size=116435` 而后续读只有部分）⇒ 校验会误报
   *   "loader 没读到新代码"，把好文件也拒掉。改成静态校验 + 让**生产 loader 与整套门禁**当终检：
   *   载荷本来就带 `vm.runInContext`（与 loader 同一手法），解析不过就写不出去。 */
  const guard = (cand) => {
    if (args.indexOf("--debug-guard") >= 0) {
      console.error("[g] cand 长度=" + cand.length + " · 含 `const monitor = {`？=" + (cand.indexOf("const monitor = {") >= 0) +
        " · 含 `const PRESETS = {`？=" + (cand.indexOf("const PRESETS = {") >= 0) +
        " · 块首 60 字=" + JSON.stringify(cand.slice(cand.indexOf("const monitor"), cand.indexOf("const monitor") + 60)));
    }
    const sb = {}; require("vm").createContext(sb);
    try { require("vm").runInContext(cand + "\n; this.__P = PRESETS;", sb); }
    catch (e) {
      const m = /evalmachine[^:]*:(\d+)/.exec(String(e.stack || "")); const n = m ? +m[1] : 0;
      const L = cand.split("\n");
      return "解析失败：" + e.message + (n ? " · 第 " + n + " 行=" + JSON.stringify((L[n - 1] || "").slice(0, 70)) + " · 上一行=" + JSON.stringify((L[n - 2] || "").slice(0, 50)) : "");
    }
    const P = sb.__P;
    if (!P || !P[CHAIN]) return "新链 " + CHAIN + " 读不回来";
    const bad = [], so = P[CHAIN].segOrder || [];
    if (!so.length) bad.push("segOrder 空");
    if (!String(P[CHAIN].label || "")) bad.push("label 空");
    const seen = {};
    (P[CHAIN].stocks || []).forEach(s => {
      if (so.indexOf(s.seg) < 0) bad.push(s.code + " seg 不在 segOrder");
      if (!/^\d{6}$/.test(s.code)) bad.push(s.code + " 非 6 位");
      if (!s.name || !s.note) bad.push(s.code + " name/note 空");
      if (typeof s.def !== "boolean") bad.push(s.code + " def 非布尔");
      if (seen[s.code]) bad.push("代码重复 " + s.code); seen[s.code] = 1;
    });
    let n = 0; Object.keys(P).forEach(k => (P[k].stocks || []).forEach(s => { if (s.def) n++; }));
    if (n < 400 || n > 1000) bad.push("def:true " + n + " 越界（400–1000）");
    return bad.length ? bad.slice(0, 4).join(" / ") : null;
  };
  const guardErr = guard(next);
  if (guardErr) { console.error("**闸门拒绝写盘**：" + guardErr + "（原文件未改）"); process.exit(2); }
  /* 只有 monitor 链该变：把两边的 monitor 块都挖掉再比（挖块用花括号配平，
   * ⚠ 键名是 `monitor: {`（缩进两格），不是早前那版的 `const monitor = {` —— 这个安全校验当时没跟着改，
   *   一度误报"除 monitor 外还有变化"。） */
  /* ★★ 2026-10-12 修（用户点名）：`lastIndexOf` **不限范围** ⇒ 命中的是文件**更靠后**的
   *   `SEG_TIER` 里那条 `monitor: {…}` 登记（实测两个位置：**109688** = PRESETS 里的链、
   *   **124100** = SEG_TIER 的登记）⇒ 挖掉的是「登记」、不是「链」 ⇒
   *   `stripMonitor(raw) !== stripMonitor(next)` **恒成立** ⇒ 报「除 monitor 链之外还有别的变化」并 **exit 2**，
   *   `data/presets.js` 一字未改 —— 这条闸门从"守卫"退化成了**永久假阳性**、`--apply` 在现网**永远写不出去**。
   *   （时间线：2026-10-09 那天 `SEG_TIER` 还没有 `monitor` 键，`lastIndexOf` 只能命中 PRESETS 那条；
   *     键一加上——为了过 `test_us_data.js` §4——同一行就成了恒假阳性。）
   *   修法：把范围**限定在 `const PRESETS = {…}` 内部**（按同一套花括号配平算它的收尾）。
   *   判据：`node tools/pool_monitor.js --apply`（修前 exit 2 / 修后真写盘）。 */
  const presetsEnd = s => {
    const st = s.search(/^const PRESETS = \{/m);
    if (st < 0) return -1;
    let d = 0;
    for (let i = st + "const PRESETS = {".length - 1; i < s.length; i++) {
      const ch = s[i];
      if (ch === '"' || ch === "'" || ch === "`") { const q = ch; i++; while (i < s.length && s[i] !== q) { if (s[i] === "\\") i++; i++; } continue; }
      if (ch === "/" && s[i + 1] === "*") { i = s.indexOf("*/", i) + 1; continue; }
      if (ch === "/" && s[i + 1] === "/") { i = s.indexOf("\n", i); continue; }
      if (ch === "{") d++; else if (ch === "}") { d--; if (d === 0) return i; }
    }
    return -1;
  };
  const stripMonitor = s => {
    const k = s.lastIndexOf("\n  " + CHAIN + ": {", presetsEnd(s));
    if (k < 0) return s;
    let d = 0, j = -1;
    for (let i = k + ("\n  " + CHAIN + ": {").length - 1; i < s.length; i++) {
      const ch = s[i];
      if (ch === '"' || ch === "'" || ch === "`") { const q = ch; i++; while (i < s.length && s[i] !== q) { if (s[i] === "\\") i++; i++; } continue; }
      if (ch === "{") d++; else if (ch === "}") { d--; if (d === 0) { j = i; break; } }
    }
    if (j < 0) return s;
    /* 两边都把"这一项的逗号"归一化掉，避免因逗号位置差异误报 */
    return s.slice(0, k).replace(/,\s*$/, "") + "\n  MONITOR" + s.slice(j + 1).replace(/^\s*,/, "");
  };
  if (stripMonitor(raw) !== stripMonitor(next)) { console.error("**闸门拒绝写盘**：除 monitor 链之外还有别的变化（不该发生）"); process.exit(2); }
  /* ★ 2026-10-09：`SEG_TIER` 也要有 `monitor` —— 它**不是产业链**（按当日异动抓进来的名单，两个段无工序含义）
   *   ⇒ 显式记 `null`=有意不分层（`test_presets_integrity` §② 会判"整链未登记"）。
   *   ⚠ 原先本工具只写 `PRESETS` ⇒ **每次重跑都把那条登记抹掉**，实测就是这么缺的。
   *   ⚠★ 2026-10-12 修：判断条件原先写成 `next.indexOf("  monitor: {") < 0` —— 它查的是**整份文件**，
   *     而 PRESETS 里那条链本身就叫 `  monitor: {` ⇒ **条件永远为假** ⇒ 这段"补登记"的代码**从来没执行过**
   *     （登记是当年手工补的）。现在改成"在 `SEG_TIER` 块**内部**找"。 */
  {
    const ti = next.search(/^const SEG_TIER = \{/m);
    if (ti < 0) { console.error("找不到 `const SEG_TIER = {` ⇒ 拒绝写"); process.exit(2); }
    let td = 0, te = -1;
    for (let i = ti + "const SEG_TIER = {".length - 1; i < next.length; i++) {
      const ch = next[i];
      if (ch === '"' || ch === "'" || ch === "`") { const q = ch; i++; while (i < next.length && next[i] !== q) { if (next[i] === "\\") i++; i++; } continue; }
      if (ch === "{") td++; else if (ch === "}") { td--; if (td === 0) { te = i; break; } }
    }
    if (te < 0) { console.error("`SEG_TIER` 的收尾不是 `}`（形状变了）⇒ 拒绝写"); process.exit(2); }
    if (next.slice(ti, te).indexOf("\n  " + CHAIN + ": {") < 0) {
      next = next.slice(0, te).replace(/,\s*$/, "") + ',\n  ' + CHAIN + ': { "涨停连板": null, "龙虎榜机构": null }\n' + next.slice(te);
    }
  }
  fs.writeFileSync(PRESETS, next, "utf8");
  console.log(mode + " monitor 链 → " + PRESETS + "（" + kept.length + " 条，SEG_TIER 已登记 null=有意不分层）");
})();
