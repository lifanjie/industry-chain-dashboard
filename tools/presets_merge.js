#!/usr/bin/env node
/* =============================================================================
 * presets_merge.js — 把「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」两个
 *   **非产业链池**拆掉，按东财行业把里面的标的并入其余 37 条产业链（2026-11-06 用户点名）。
 *
 * 用户口径（原话）：「删除（一年涨停≥10 次）和（龙虎榜 · 涨停板（监控池）），把里面的股票
 *   分散到其他产业链分类」+ 追问后选 **全部并入**（627 条一只不丢 ⇒ 全池唯一标的仍 1544 只，
 *   这样所有按池规模生成的产物都不需要重算；见下方 ③）。
 *
 * 三条纪律：
 *   ① **只读默认**：不加 `--apply` 只打印映射表与将写入的内容（与 pool_monitor / pool_scan 同风格）。
 *   ② **幂等可复跑**：目标链里已有的代码一律跳过；两个源池已不在时直接报「无事可做」退 0。
 *   ③ **不编环节的边界写清**：行业 → (链, 环节) 的映射表是**这份文件里的显式数据**（`IND_MAP`），
 *      每条都写理由等级（hi = 行业名与链/环节同名或近义；mid = 同行业既有标的的多数落点；
 *      low = 无对应链，按最接近的宽口径归入）。**不做隐式猜测**，dry-run 会把整张表逐行印出来。
 *
 * 为什么「全部并入」对数据产物最省：`data/presets.js` 是**全仓唯一标的池的真相源**
 *   （bars/cyq/picks/snapshot/alerts/sectors 都遍历它）。两个源池去重后 484 只代码只存在于这两条链，
 *   而全池唯一数是 1544 —— 把 484 只**全部**并进其余链之后，唯一数仍是 1544 ⇒ 逐日产物（日线/筹码/
 *   快照/picks）的池规模判据不变，只需要重算「按链聚合」的那一份（cyq 的 CYQ_CHAINS）。
 *
 * 用法：
 *   node tools/presets_merge.js                    # dry-run：打印行业→链/环节映射表 + 逐链增量
 *   node tools/presets_merge.js --verbose          # 再逐只打印落点
 *   node tools/presets_merge.js --apply            # 真写 data/presets.js（先备份到 backups/）
 *   node tools/presets_merge.js --json             # 机器面（dry-run 与 --apply 都可用）
 *   node tools/presets_merge.js --ind=<file.json>  # 用给定的 {code:{ind,name}} 映射（离线复跑）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), https = require("https"), vm = require("vm");
const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, "data");
const PRESETS = path.join(DATA, "presets.js");
const SRC_KEYS = ["limitup", "monitor"];

const CF = require("../src/shared/cli_flags.js");
const EM = require("../src/shared/em_urls.js");   /* ★ C3：东财 URL/参数唯一实现 */
const _g = CF.apply(process.argv.slice(2), ["--apply", "--json", "--verbose", "--ind", "--remap", "--map"],
  "用法：node tools/presets_merge.js [--apply] [--json] [--verbose] [--ind=<file>] | [--remap [--map=<file>] [--apply]]");
if (_g.exit !== null) process.exit(_g.exit);
const args = process.argv.slice(2);
const APPLY = args.indexOf("--apply") >= 0;
const JSONOUT = args.indexOf("--json") >= 0;
const VERBOSE = args.indexOf("--verbose") >= 0;
const REMAP = args.indexOf("--remap") >= 0;
const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };

/* IND_MAP 已搬到 `src/core/ind_map.js`（唯一实现）—— 2026-11-06 起 `src/server/chain_fill.js`
 * 每天也要用它，两份副本必然漂移（本仓的「唯一实现」纪律）。本工具只 require，不再自带一张表。 */
const IND_MAP = require("../src/core/ind_map.js").IND_MAP;

/* ---------------- 行业映射取数（东财 push2 f100，分页） ---------------- */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const get = u => new Promise((res, rej) => {
  const r = https.get(u, { headers: { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" }, timeout: 20000 }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res(d));
  });
  r.on("error", rej); r.on("timeout", () => { r.destroy(); rej(new Error("timeout")); });
});
const ymd = d => d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
async function fetchInd() {
  const cache = path.join(os.tmpdir(), "dsh_ind_map_" + ymd(new Date()) + ".json");
  try { const j = JSON.parse(fs.readFileSync(cache, "utf8")); if (Object.keys(j).length > 5000) return j; } catch (e) { /* 重新抓 */ }
  const map = {}; let total = null, pn = 1;
  while (true) {
    const u = "https://push2.eastmoney.com" + EM.clistUrl({ page: pn, fid: "f12", fs: "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048", fields: "f12,f14,f100,f20" });   /* ★ C3 */
    const j = JSON.parse(await get(u));
    const arr = (j.data && j.data.diff) || []; total = (j.data && j.data.total) || total;
    arr.forEach(x => { map[String(x.f12)] = { ind: x.f100, name: x.f14, mc: x.f20 }; });
    if (pn * 100 >= total || !arr.length) break;
    pn++;
  }
  if (Object.keys(map).length < 3000) throw new Error("行业映射不完整（" + Object.keys(map).length + " 只 < 3000）⇒ 不据此改池");
  fs.writeFileSync(cache, JSON.stringify(map));
  return map;
}

/* ---------------- presets.js 文本手术（保留原有注释/排版） ---------------- */
/* 文本手术的五个原语已搬到 `src/shared/presets_edit.js`（唯一实现，`src/server/chain_fill.js` 每天也用它们）。
 * ⚠ 语义一字未改：原样搬运 —— 括号配平要认字符串/注释，写第二份必定在某处漏一种状态。 */
const PE = require("../src/shared/presets_edit.js");
const matchBrace = PE.matchBrace, container = PE.container, keyBlock = PE.keyBlock;
const stripPrecedingComments = PE.stripPrecedingComments, jsonStr = PE.jsonStr;

/* ---------------- 重映射（--remap）：源池已删掉之后仍能按新表移动已并入的条目 ----------------
 * 为什么需要它：并入是**一次性文本手术**，源池（limitup/monitor）删掉后就没法再"重跑一次并入"；
 *   而 `IND_MAP` 里 low 置信度的行业日后可能要改。每条并入条目的 note 里都写着
 *   `原「…」池 · 行业 <东财行业> · …` ⇒ 以**盘上文本**为准（不含 IIFE 复制到 ai/storage 的副本），
 *   按当前表把条目从旧链搬到新链（只改 `seg` 与所在链，note 原样保留）。
 * 幂等：已在目标链/环节的条目不动（dry-run 会印「0 处需要移动」）。
 * ==========================================================================*/
function mapOf() {
  const f = opt("map", "");
  if (!f) return IND_MAP;
  const j = JSON.parse(fs.readFileSync(path.resolve(f), "utf8"));
  const out = Object.assign({}, IND_MAP);
  Object.keys(j).forEach(ind => {
    const v = j[ind];
    const arr = Array.isArray(v) ? v : [v.chain, v.seg];
    if (!arr[0] || !arr[1]) throw new Error("--map 里 " + ind + " 缺 chain/seg");
    out[ind] = [arr[0], arr[1], "override"];
  });
  return out;
}
/** 扫盘上文本：只认「并入条目」那一行（note 前缀带原池与行业），返回 {chain, code, ind, line, start, end} */
function scanMerged(text) {
  const range = container(text, "PRESETS");
  const out = [];
  Object.keys((function () { const sb = {}; vm.createContext(sb); vm.runInContext(text + "; this.P=PRESETS;", sb); return sb.P; })()).forEach(k => {
    let kb; try { kb = keyBlock(text, range, k); } catch (e) { return; }
    const seg = text.slice(kb.objS, kb.objE);
    const re = /\{name:"(?:[^"\\]|\\.)*", code:"(\d{6})", seg:"([^"]*)", note:"原「[^"\\]*」池 · 行业 ([^ ·"]+) · /g;
    let m;
    while ((m = re.exec(seg))) {
      const at = kb.objS + m.index;
      const lineStart = text.lastIndexOf("\n", at) + 1;
      let lineEnd = text.indexOf("\n", at);
      if (lineEnd < 0) lineEnd = text.length;
      out.push({ chain: k, code: m[1], seg: m[2], ind: m[3], line: text.slice(lineStart, lineEnd), start: lineStart, end: lineEnd });
    }
  });
  return out;
}
function remapMain(raw, P) {
  const MAP = mapOf();
  const entries = scanMerged(raw);
  if (!entries.length) {
    if (JSONOUT) console.log(JSON.stringify({ ok: true, noop: true, why: "盘上没有「并入条目」（未并入过或已全部移走）" }));
    else console.log("无事可做：盘上没有带「原…池 · 行业」标记的并入条目");
    return;
  }
  const bad = [];
  const moves = [];
  entries.forEach(e => {
    const t = MAP[e.ind];
    if (!t) { bad.push(e.code + " 行业「" + e.ind + "」不在表里"); return; }
    const [ck, sg] = t;
    if (!P[ck]) { bad.push(e.ind + " → 链 " + ck + " 不存在"); return; }
    if ((P[ck].segOrder || []).indexOf(sg) < 0) { bad.push(e.ind + " → " + ck + "/" + sg + " 不在 segOrder"); return; }
    if (ck !== e.chain || sg !== e.seg) moves.push(Object.assign({ to: ck, toSeg: sg }, e));
  });
  if (bad.length) { console.error("重映射表有 " + bad.length + " 条非法：" + bad.join("；")); process.exit(2); }

  /* 按「行业 + 去向」汇总，便于人复核 */
  const groups = {};
  moves.forEach(m => { const k = m.ind + " → " + m.to + "/" + m.toSeg; (groups[k] = groups[k] || []).push(m); });
  if (!JSONOUT) {
    console.log("=== 重映射（" + (APPLY ? "APPLY" : "dry-run") + "）===");
    console.log("盘上并入条目 " + entries.length + " 条；需要移动 **" + moves.length + "** 条（其余已在目标链/环节）");
    const byChain = {};
    entries.forEach(e => { byChain[e.chain] = (byChain[e.chain] || 0) + 1; });
    console.log("当前落点（按链）：" + Object.keys(byChain).sort((a, b) => byChain[b] - byChain[a]).map(k => k + " " + byChain[k]).join(" · "));
    const lowInd = {};
    entries.forEach(e => { const t = MAP[e.ind]; if (t && t[2] === "low") { const o = lowInd[e.ind] = lowInd[e.ind] || { to: e.chain + "/" + e.seg, n: 0 }; o.n++; } });
    console.log("low 置信度（要改就改 IND_MAP / --map，再跑 --remap --apply）：");
    Object.keys(lowInd).sort((a, b) => lowInd[b].n - lowInd[a].n).forEach(i => console.log("  " + String(lowInd[i].n).padStart(3) + "  " + i.padEnd(12) + " → " + lowInd[i].to));
    Object.keys(groups).sort().forEach(k => {
      const g = groups[k];
      console.log("  ↪ " + String(g.length).padStart(3) + "  " + k.padEnd(44) + " 例如 " + g.slice(0, 4).map(x => x.code).join(","));
    });
    if (VERBOSE) moves.forEach(m => console.log("  " + m.code + "  " + m.chain + " → " + m.to));
    if (!APPLY) console.log("\n（dry-run：没写盘。加 --apply 执行；写前会备份到 backups/）");
  }
  if (JSONOUT) console.log(JSON.stringify({ ok: true, apply: APPLY, entries: entries.length, moves: moves.length,
    groups: Object.keys(groups).reduce((a, k) => (a[k] = groups[k].length, a), {}) }, null, 1));
  if (!APPLY) return;

  /* ---- 写盘：先删源行（自下而上），再插入目标链（每次都重算容器） ---- */
  let text = raw;
  moves.slice().sort((a, b) => b.start - a.start).forEach(m => {
    const line = text.slice(m.start, m.end);
    if (line !== m.line) throw new Error("行位置漂了，拒绝写：" + m.code);
    text = text.slice(0, m.start) + text.slice(m.end + 1);   /* +1 吃掉换行 */
  });
  moves.forEach(m => {
    const range = container(text, "PRESETS");
    const kb = keyBlock(text, range, m.to);
    const sk = /\n[ \t]*stocks\s*:\s*\[/.exec(text.slice(kb.objS, kb.objE));
    if (!sk) throw new Error(m.to + " 没找到 stocks 数组");
    const arrS = text.indexOf("[", kb.objS + sk.index);
    const arrE = (function () { let d = 0, i = arrS, st = "n"; while (i < text.length) { const c = text[i], n = text[i + 1];
      if (st === "n") { if (c === "/" && n === "/") { st = "lc"; i += 2; continue; } if (c === "/" && n === "*") { st = "bc"; i += 2; continue; }
        if (c === '"' || c === "'" || c === "`") { st = c; i++; continue; } if (c === "[") d++; else if (c === "]") { d--; if (d === 0) return i; } }
      else if (st === "lc") { if (c === "\n") st = "n"; } else if (st === "bc") { if (c === "*" && n === "/") { st = "n"; i += 2; continue; } }
      else { if (c === "\\") { i += 2; continue; } if (c === st) st = "n"; } i++; } return -1; })();
    if (arrE < 0) throw new Error(m.to + " 的 stocks 数组括号不配平");
    const newLine = m.line.replace(/seg:"[^"]*"/, 'seg:"' + m.toSeg + '"');
    let j = arrE - 1; while (j > arrS && /\s/.test(text[j])) j--;
    text = text.slice(0, arrE) + (text[j] === "[" ? "" : ",") + "\n" + newLine + "\n    " + text.slice(arrE);
  });

  /* ---- 校验 ---- */
  const before = scanMerged(raw);
  const origUnique = (function () { const s2 = {}; vm.createContext(s2); vm.runInContext(raw + "; this.P=PRESETS;", s2);
    const u2 = {}; Object.keys(s2.P).forEach(k => s2.P[k].stocks.forEach(x => u2[x.code] = 1)); return Object.keys(u2).length; })();
  const chk = {}; vm.createContext(chk); vm.runInContext(text + "; this.P=PRESETS;", chk);
  const NP = chk.__P, problems = [];
  const u = new Set(); let dup = 0, orphan = 0;
  Object.keys(NP).forEach(k => { const seen = new Set();
    NP[k].stocks.forEach(s => { u.add(s.code); if (seen.has(s.code)) dup++; seen.add(s.code);
      if ((NP[k].segOrder || []).indexOf(s.seg) < 0) orphan++; }); });
  if (dup) problems.push("链内重复 " + dup);
  if (orphan) problems.push("seg 不在 segOrder " + orphan);
  if (u.size !== origUnique) problems.push("唯一标的 " + u.size + " ≠ " + origUnique);
  moves.forEach(m => {
    if (!NP[m.to] || !NP[m.to].stocks.some(s => s.code === m.code)) problems.push(m.code + " 未出现在 " + m.to);
    if (NP[m.chain] && m.chain !== m.to && NP[m.chain].stocks.some(s => s.code === m.code)) problems.push(m.code + " 仍在 " + m.chain);
  });
  if (problems.length) { console.error("校验失败：" + problems.join("；") + " ⇒ 不写盘"); process.exit(2); }
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const bk = path.join(ROOT, "backups", "presets-" + stamp + "-pre-remap.js");
  fs.mkdirSync(path.dirname(bk), { recursive: true });
  fs.writeFileSync(bk, raw, "utf8");
  fs.writeFileSync(PRESETS, text, "utf8");
  console.log("\n已写盘：" + path.relative(ROOT, PRESETS) + "（备份 → " + path.relative(ROOT, bk) + "）；移动 " + moves.length + " 条 · 唯一标的 " + u.size + "（盘上并入条目 " + before.length + "）");
}

/* ---------------- 主流程 ---------------- */
(async () => {
  const raw = fs.readFileSync(PRESETS, "utf8");
  const sb = {}; vm.createContext(sb);
  vm.runInContext(raw + "; this.__P = PRESETS; this.__T = SEG_TIER;", sb);
  const P = sb.__P, T = sb.__T;
  const before = {
    chains: Object.keys(P).length,
    entries: Object.keys(P).reduce((a, k) => a + P[k].stocks.length, 0),
    unique: Object.keys(P).reduce((a, k) => { P[k].stocks.forEach(s => a[s.code] = 1); return a; }, {})
  };
  const beforeUnique = Object.keys(before.unique).length;
  if (REMAP) return remapMain(raw, P);
  const present = SRC_KEYS.filter(k => P[k]);
  if (!present.length) {
    const out = { ok: true, noop: true, why: "两个源池都已不在 presets 里（可能已并入过）", chains: before.chains, entries: before.entries, unique: beforeUnique };
    if (JSONOUT) console.log(JSON.stringify(out, null, 1)); else console.log("无事可做：" + out.why);
    return;
  }

  const indFile = opt("ind", "");
  const IND = indFile ? JSON.parse(fs.readFileSync(path.resolve(indFile), "utf8")) : await fetchInd();

  /* 收集去重后的待并入标的（同一代码两池都有 ⇒ 优先用 limitup 那条，年度股性更耐久） */
  const picked = {};   /* code -> {entry, srcKey, ind} */
  const noInd = [];
  SRC_KEYS.slice().reverse().forEach(k => {           /* reverse ⇒ limitup 最后写入、优先保留 */
    (P[k] ? P[k].stocks : []).forEach(s => {
      const meta = IND[s.code];
      if (!meta || !meta.ind) { noInd.push(s.code + "/" + s.name); return; }
      picked[s.code] = { entry: s, srcKey: k, ind: meta.ind };
    });
  });

  /* 映射校验 + 落点 */
  const badMap = [];
  Object.keys(IND_MAP).forEach(ind => {
    const [ck, seg] = IND_MAP[ind];
    if (!P[ck]) badMap.push(ind + " → 链 " + ck + " 不存在");
    else if ((P[ck].segOrder || []).indexOf(seg) < 0) badMap.push(ind + " → " + ck + "/" + seg + " 不在 segOrder");
  });
  if (badMap.length) { console.error("IND_MAP 有 " + badMap.length + " 条非法：" + badMap.join("；")); process.exit(2); }
  if (noInd.length) { console.error("有 " + noInd.length + " 只取不到行业：" + noInd.slice(0, 10).join(",") + " ⇒ 不写盘"); process.exit(2); }

  const unmappedInd = [...new Set(Object.keys(picked).map(c => picked[c].ind).filter(i => !IND_MAP[i]))].sort();
  if (unmappedInd.length) { console.error("IND_MAP 缺行业：" + unmappedInd.join("、")); process.exit(2); }

  /* 已在**任何**产业链里的代码一律跳过（幂等 + 不制造跨链重复：
   * 它们本来就已被看板覆盖，再塞进第二条链只会让同一条 note 出现两次） */
  const anyChain = {};
  Object.keys(P).forEach(k => {
    if (SRC_KEYS.indexOf(k) >= 0) return;
    P[k].stocks.forEach(s => { (anyChain[s.code] = anyChain[s.code] || []).push(k); });
  });
  const add = {};   /* chain -> rows */
  const skipped = [], perInd = {};
  Object.keys(picked).sort().forEach(code => {
    const { entry, srcKey, ind } = picked[code];
    if (anyChain[code] && anyChain[code].length) { skipped.push(code); return; }
    const [ck, seg] = IND_MAP[ind];
    const srcLabel = srcKey === "limitup" ? "一年涨停≥10次" : "龙虎榜·涨停板（监控池）";
    perInd[ind] = perInd[ind] || { chain: ck, seg: seg, n: 0, src: srcKey };
    perInd[ind].n++;
    const note = "原「" + srcLabel + "」池 · 行业 " + ind + " · " + String(entry.note || "");
    (add[ck] = add[ck] || []).push({
      name: entry.name, code: code, seg: seg, note: note, def: false, board: entry.board
    });
  });

  const addN = Object.keys(add).reduce((a, k) => a + add[k].length, 0);
  /* 唯一数判据：并入后必须与并入前**相等**（一只不丢、也不凭空多） */
  const afterUnique = (() => {
    const u = {}; before.unique && Object.keys(before.unique).forEach(c => u[c] = 1);
    Object.keys(add).forEach(k => add[k].forEach(s => u[s.code] = 1));
    return Object.keys(u).length;
  })();

  /* ---- 打印 ---- */
  if (!JSONOUT) {
    console.log("=== 池子并入（" + (APPLY ? "APPLY" : "dry-run") + "）===");
    console.log("源池：" + present.map(k => k + "(" + P[k].stocks.length + " 条)").join(" + "));
    console.log("去重后待并入 " + Object.keys(picked).length + " 只 · 已在产业链内（跳过） " + skipped.length + " 只 · 实际新增 " + addN + " 条");
    console.log("全池唯一标的：" + beforeUnique + " → " + afterUnique + (afterUnique === beforeUnique ? "（不变 ✓）" : "（**变了，停下确认**）"));
    console.log("\n行业 → 链/环节（按待并入只数降序；置信度 low 的条目请复核）：");
    Object.keys(perInd).sort((a, b) => perInd[b].n - perInd[a].n).forEach(ind => {
      const r = perInd[ind];
      console.log("  " + String(r.n).padStart(3) + "  " + ind.padEnd(12) + " → " + (r.chain + " / " + r.seg).padEnd(28) +
        " [" + (IND_MAP[ind][2] || "?") + "]");
    });
    console.log("\n逐链增量：");
    Object.keys(add).sort((a, b) => add[b].length - add[a].length).forEach(k => {
      console.log("  " + k.padEnd(10) + " +" + String(add[k].length).padStart(3) + "  → " + (P[k].stocks.length + add[k].length) + " 条（" + P[k].label + "）");
    });
    if (VERBOSE) {
      console.log("\n逐只落点：");
      Object.keys(add).forEach(k => add[k].forEach(s => console.log("  " + s.code + " " + s.name + " → " + k + "/" + s.seg)));
    }
    console.log("\n删除的链：" + present.map(k => k + "（" + P[k].label + "）").join(" / ") + "；SEG_TIER 对应条目一并删除");
    if (!APPLY) console.log("\n（dry-run：没写盘。加 --apply 执行；写前会备份到 backups/）");
  }
  if (afterUnique !== beforeUnique) { console.error("唯一标的数变了 ⇒ 拒绝写盘（并入口径应保持唯一数不变）"); process.exit(2); }
  if (JSONOUT) {
    console.log(JSON.stringify({
      ok: true, apply: APPLY, source: present, picked: Object.keys(picked).length, skipped: skipped.length, added: addN,
      beforeUnique: beforeUnique, afterUnique: afterUnique, chainsBefore: before.chains, chainsAfter: before.chains - present.length,
      perIndustry: perInd, perChain: Object.keys(add).reduce((a, k) => (a[k] = add[k].length, a), {})
    }, null, 1));
    if (!APPLY) return;
  }
  if (!APPLY) return;

  /* ---------------- 写盘：文本手术 ---------------- */
  let text = raw;
  const insComment = "      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——";
  /* 1) 逐个目标链插入（从后往前插，避免下标位移） */
  const jobs = [];
  Object.keys(add).forEach(k => {
    const range = container(text, "PRESETS");
    const kb = keyBlock(text, range, k);
    const stockKey = /\n[ \t]*stocks\s*:\s*\[/.exec(text.slice(kb.objS, kb.objE));
    if (!stockKey) throw new Error(k + " 没找到 stocks 数组");
    const arrS = text.indexOf("[", kb.objS + stockKey.index);
    let d = 0, i = arrS, st = "n", arrE = -1;
    while (i < text.length) {
      const c = text[i], n = text[i + 1];
      if (st === "n") {
        if (c === "/" && n === "/") { st = "lc"; i += 2; continue; }
        if (c === "/" && n === "*") { st = "bc"; i += 2; continue; }
        if (c === '"' || c === "'" || c === "`") { st = c; i++; continue; }
        if (c === "[") d++;
        else if (c === "]") { d--; if (d === 0) { arrE = i; break; } }
      } else if (st === "lc") { if (c === "\n") st = "n"; }
      else if (st === "bc") { if (c === "*" && n === "/") { st = "n"; i += 2; continue; } }
      else { if (c === "\\") { i += 2; continue; } if (c === st) st = "n"; }
      i++;
    }
    if (arrE < 0) throw new Error(k + " 的 stocks 数组括号不配平");
    /* 数组末尾是否已有逗号 */
    let j = arrE - 1; while (j > arrS && /\s/.test(text[j])) j--;
    const needComma = text[j] !== "[" && text[j] !== ",";
    const lines = add[k].sort((a, b) => a.code < b.code ? -1 : 1).map(s => {
      const parts = ["name:" + jsonStr(s.name), "code:" + jsonStr(s.code), "seg:" + jsonStr(s.seg),
        "note:" + jsonStr(s.note), "def:false"];
      if (s.board) parts.push("board:" + jsonStr(s.board));
      return "      {" + parts.join(", ") + "}";
    });
    const block = (needComma ? "," : "") + "\n" + insComment + "\n" + lines.join(",\n");
    jobs.push({ at: arrE, block: block });
  });
  jobs.sort((a, b) => b.at - a.at).forEach(j => { text = text.slice(0, j.at) + j.block + "\n    " + text.slice(j.at); });

  /* 2) 删掉两个源池（连同紧邻的说明注释） */
  SRC_KEYS.forEach(k => {
    if (!P[k]) return;
    const range = container(text, "PRESETS");
    const kb = keyBlock(text, range, k);
    const s = stripPrecedingComments(text, kb.s);
    text = text.slice(0, s) + text.slice(kb.e);
  });

  /* 3) SEG_TIER 里删掉两个键（连同紧邻的说明注释） */
  SRC_KEYS.forEach(k => {
    const range = container(text, "SEG_TIER");
    let kb;
    try { kb = keyBlock(text, range, k); } catch (e) { return; }
    const s = stripPrecedingComments(text, kb.s);
    let out = text.slice(0, s) + text.slice(kb.e);
    out = out.replace(/,(\s*)\n(\s*)\}/, "$1\n$2}");
    text = out;
  });

  /* 4) 校验：真跑一遍新文本 */
  const chk = {}; vm.createContext(chk);
  vm.runInContext(text + "; this.__P = PRESETS; this.__T = SEG_TIER;", chk);
  const NP = chk.__P, NT = chk.__T;
  const problems = [];
  SRC_KEYS.forEach(k => { if (NP[k]) problems.push("源池 " + k + " 还在"); });
  const nUnique = Object.keys(Object.keys(NP).reduce((a, k) => { NP[k].stocks.forEach(s => a[s.code] = 1); return a; }, {})).length;
  if (nUnique !== beforeUnique) problems.push("唯一标的 " + nUnique + " ≠ " + beforeUnique);
  let dup = 0, orphan = 0, tierMiss = 0;
  Object.keys(NP).forEach(k => {
    const seen = new Set();
    NP[k].stocks.forEach(s => {
      if (seen.has(s.code)) dup++;
      seen.add(s.code);
      if ((NP[k].segOrder || []).indexOf(s.seg) < 0) orphan++;
      if (!NT[k] || !(s.seg in NT[k])) tierMiss++;
    });
  });
  if (dup) problems.push("链内重复 " + dup + " 条");
  if (orphan) problems.push("seg 不在 segOrder " + orphan + " 条");
  if (tierMiss) problems.push("SEG_TIER 缺段 " + tierMiss + " 条");
  if (problems.length) { console.error("校验失败：" + problems.join("；") + " ⇒ 不写盘"); process.exit(2); }

  /* 5) 备份 + 写盘 */
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const bk = path.join(ROOT, "backups", "presets-" + stamp + "-pre-merge.js");
  try { fs.mkdirSync(path.dirname(bk), { recursive: true }); } catch (e) {}
  fs.writeFileSync(bk, raw, "utf8");
  fs.writeFileSync(PRESETS, text, "utf8");
  console.log("\n已写盘：" + path.relative(ROOT, PRESETS) + "（原文件备份 → " + path.relative(ROOT, bk) + "）");
  console.log("链 " + before.chains + " → " + Object.keys(NP).length + " · 条目 " + before.entries + " → " + Object.keys(NP).reduce((a, k) => a + NP[k].stocks.length, 0) + " · 唯一 " + beforeUnique + " → " + nUnique);
})().catch(e => { console.error("失败：" + (e && e.message || e)); process.exit(1); });
