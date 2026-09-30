#!/usr/bin/env node
"use strict";
/* =============================================================================
 * name_audit.js — 用**行情源**逐只核对 `data/presets.js` 里的公司名称（只读）
 *
 * 为什么需要它：上市公司的**证券简称会变**（改名/重组/被收购），而 `presets.js` 的 `name`
 *   字段是**手工维护**的（没有任何生成器写它）⇒ 时间一长必然与行情源漂移。
 *   实测 2026-09-30：`600641` 的简称 **2025-11-12 起已变更为「先导基电」**
 *   （上交所公告 `600641_20251107_Z8MB.pdf`），而池子里两条都还写着「万业企业」。
 *   要"更新类似的名称"就不能靠人一只只看 —— 用行情源对拍，一次给出**全部**漂移。
 *
 * 源（按可用性实测选定，见文件末"源的选择"）：
 *   ① 腾讯 `qt.gtimg.cn/q=…`：批量（实测 200 只/次仍正常）、**GBK** 编码、`v_sh600641="1~先导基电~600641~…"`
 *      名称在第 2 段（下标 1）。与 `scripts/screen_today.js`、`src/server/snapshot_core.js` 同一份源。
 *   ② 新浪 `hq.sinajs.cn/list=…`：兜底（逐只，名称在第 1 段）。用于腾讯答不到的（如北交所 920/8xx/4xx）。
 *   ③ 东财 `push2`：**本机实测直连被掐（socket hang up）**，因此不作为主源。
 *
 * ⚠ 完整性纪律（本工具最要紧的一条）：**答不全就明说答不全**，不许把"没答"混进"没这只"。
 *   存在没答到的代码时，退出码 1 且摘要里点名（不打印"行情源查不到"那种会被误读成退市的名单）。
 *
 * 用法：
 *   node tools/name_audit.js                      # 全池对拍（人看）
 *   node tools/name_audit.js --json               # 机器面
 *   node tools/name_audit.js --codes=600641,300058
 *   node tools/name_audit.js --limit=60           # 只查前 N 只（试跑/省时间）
 * ==========================================================================*/
const fs = require("fs");
const path = require("path");
const https = require("https");
const vm = require("vm");

const DIR = path.resolve(__dirname, "..");
const { DATA } = require(path.join(DIR, "data_root.js"));
const { apply } = require(path.join(DIR, "src", "shared", "cli_flags.js"));
const args = process.argv.slice(2);
const KNOWN = ["--json", "--codes", "--limit", "--help", "-h"];
const g = apply(args, KNOWN, "用法：node tools/name_audit.js [--json] [--codes=600641,300058] [--limit=N]");
if (g.exit !== null) process.exit(g.exit);
const JSONOUT = args.indexOf("--json") >= 0;
const valOf = k => { const a = args.find(x => x.indexOf("--" + k + "=") === 0); return a ? a.slice(k.length + 3) : null; };
const CODES = (() => { const c = valOf("codes"); return c ? c.split(",").map(s => s.trim()).filter(Boolean) : null; })();
const LIMIT = (() => { const l = valOf("limit"); return l ? Math.max(1, parseInt(l, 10) || 0) : 0; })();

/* ---------- 0. 池子（与 picks_load / 各 fetch 同一手法：vm 里跑 presets.js） ---------- */
function loadPool() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + "; this.__R = { PRESETS };", sb);
  const out = new Map();                       // code → [{preset, seg, name, def}]
  Object.keys(sb.__R.PRESETS).forEach(k => {
    (sb.__R.PRESETS[k].stocks || []).forEach(s => {
      if (!out.has(s.code)) out.set(s.code, []);
      out.get(s.code).push({ preset: k, seg: s.seg, name: s.name, def: !!s.def });
    });
  });
  return out;
}

/* ---------- 1. 取文本（二进制 + GBK 解码；腾讯/新浪都是 GBK） ---------- */
function getBuf(url, extraHeaders, timeoutMs) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: Object.assign({ "User-Agent": "Mozilla/5.0" }, extraHeaders || {}) }, r => {
      if (r.statusCode !== 200) { r.resume(); return rej(new Error("HTTP " + r.statusCode)); }
      const parts = []; r.on("data", d => parts.push(d));
      r.on("end", () => res(Buffer.concat(parts)));
    });
    req.on("error", rej);
    req.setTimeout(timeoutMs || 15000, () => req.destroy(new Error("超时")));
  });
}
const decode = (b, enc) => { try { return new TextDecoder(enc).decode(b); } catch (e) { return b.toString("latin1"); } };
const TX_H = { Referer: "https://gu.qq.com/" };
const SINA_H = { Referer: "https://finance.sina.com.cn/" };
/* 交易所前缀：**`920`=北交所（`bj`）必须排在最前** —— 否则 `^(6|9)` 会先把 `920961` 当成沪市。
 * 其余：6 开头=沪市 · 4/8 开头（新三板/北交所老段）=北交所 · 剩下的=深市。
 * ⚠ 实测踩过（两次）：北交所先写成 `sh`、再写成"`920` 但排在 `^(6|9)` 之后" ⇒ 腾讯返回的是
 *   `v_bj920961=…创远信科…`，按 `sh` 取不到、新浪按 `sh`/`sz` 都回空串 ⇒ 工具把一只**正常股票**
 *   报成"没答到"（会被误读成"可能退市"）。口径与本仓既有 `mktOf`（`server.js`/`market_data.js`）一致。 */
const sym = code => (/^920/.test(code) ? "bj" : (/^(6|9)/.test(code) ? "sh" : (/^[48]/.test(code) ? "bj" : "sz"))) + code;

/** 腾讯批量：返回 { code: name }；失败/未答的代码不在结果里（调用方据此判完整性） */
async function fetchTencent(codes, log) {
  const out = {}, unanswered = [];
  const BATCH = 100, GAP = 300, MAX_TRY = 3;
  for (let i = 0; i < codes.length; i += BATCH) {
    const batch = codes.slice(i, i + BATCH);
    const url = "https://qt.gtimg.cn/q=" + batch.map(sym).join(",");
    let txt = null, err = null;
    for (let t = 1; t <= MAX_TRY && txt == null; t++) {
      try { txt = decode(await getBuf(url, TX_H), "gbk"); } catch (e) { err = e; await new Promise(r => setTimeout(r, 250 * t * t)); }
    }
    if (txt == null) { batch.forEach(c => unanswered.push(c)); log("  批 @" + i + "（" + batch.length + " 只）失败：" + ((err && err.message) || "?")); }
    else {
      const got = {};
      txt.split(";").forEach(line => {
        const m = line.match(/v_((?:sh|sz|bj)\d{6})="([^"]*)"/);
        if (!m) return;
        const f = m[2].split("~");
        if (f.length < 4 || !f[1]) return;
        got[m[1].slice(2)] = f[1].trim();
      });
      batch.forEach(c => { if (got[c] != null) out[c] = got[c]; else unanswered.push(c); });
    }
    if (i + BATCH < codes.length) await new Promise(r => setTimeout(r, GAP));
  }
  return { names: out, unanswered };
}

/** 新浪兜底（逐只）：腾讯答不到的代码（主要是北交所）用它再问一遍 */
async function fetchSina(codes, log) {
  const out = {};
  for (const c of codes) {
    const url = "https://hq.sinajs.cn/list=" + sym(c);
    try {
      const txt = decode(await getBuf(url, SINA_H), "gbk");
      const m = txt.match(/hq_str_\w+="([^"]*)"/);
      if (m && m[1]) { const f = m[1].split(","); if (f[0]) out[c] = f[0].trim(); }
    } catch (e) { /* 单只失败就跳过，最后按未答处理 */ }
    await new Promise(r => setTimeout(r, 80));
  }
  if (Object.keys(out).length) log("  新浪兜底答了 " + Object.keys(out).length + " 只");
  return out;
}

/* ---------- 2. 对拍 ---------- */
/* 归一化：剥掉**临时标记**再比 —— 否则"带 ST/XD/-U 的名字"只能被算成"漂移"，
 * 而**临时标记 + 真改名**（例如 `*ST旧名` → `*ST新名`）会被标记**藏住** —— 这正是本工具要抓的那类盲区。
 *   `XD`     除息日标记（`XD中国石` 当天的显示）
 *   `ST/*ST` 风险警示（带不带 `*`）
 *   `-U`/`-W`/`-UW` 科创板未盈利 / 表决权差异
 * 归一化只用于**分类与提示**，不用于"自动判定该改成什么"。 */
function stripMarkers(n) {
  return String(n || "")
    .replace(/^\*?ST/, "")
    .replace(/^XD/, "")
    .replace(/-UW$|-U$|-W$/, "")
    .replace(/\s+/g, "")
    /* 全角字母/数字 → 半角：源把 `京东方Ａ` 写成全角、池子写半角，两边都对（实测 3 只）。
     * ⚠ 只在**比较**时归一；池子里的写法**不改**（半角更规范，且改了会牵动字符串判据）。 */
    .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .trim();
}
function markerOf(n) {
  const s = String(n || ""), out = [];
  if (/^\*ST/.test(s)) out.push("*ST"); else if (/^ST/.test(s)) out.push("ST");
  if (/^XD/.test(s)) out.push("XD");
  const m = s.match(/-UW$|-U$|-W$/);
  if (m) out.push(m[0]);
  return out.join("+");
}

(async () => {
  const pool = loadPool();
  let codes = [...pool.keys()];
  if (CODES) codes = codes.filter(c => CODES.indexOf(c) >= 0);
  if (LIMIT) codes = codes.slice(0, LIMIT);
  const log = m => { if (!JSONOUT) console.log(m); };
  log("=== presets.js 公司名称对拍（源：腾讯 qt.gtimg.cn 为主，新浪兜底）===");
  log("池子代码 " + codes.length + " 只（全池 " + pool.size + "）");

  const tx = await fetchTencent(codes, log);
  const needFallback = tx.unanswered;
  const sina = needFallback.length ? await fetchSina(needFallback, log) : { names: {}, unanswered: [] };
  const answered = Object.assign({}, tx.names, sina.names);
  const sourceOf = c => (tx.names[c] != null ? "tencent" : (sina.names[c] != null ? "sina" : null));
  const unanswered = codes.filter(c => answered[c] == null);

  const rows = [];
  for (const code of codes) {
    const entries = pool.get(code);
    const live = answered[code] == null ? null : String(answered[code]).trim();
    if (live == null) continue;
    const poolNames = [...new Set(entries.map(e => e.name))];
    const same = poolNames.length === 1 && poolNames[0] === live;
    /* ★ N307：**剥掉临时标记再比** —— 否则"带 ST/XD/-U 的名字"只能被算成漂移，
     *   而「临时标记 + 真改名」（`*ST旧名` → `*ST新名`）会被标记**藏住**（这正是上一条代码错误之外的盲区）。
     *   ⚠ 还要处理**源端截断**：源在名称前加 `XD` 后会把整串压到 N 个字，**尾字被吃掉**
     *   （实测 `正泰电器` → `XD正泰电`）⇒ 仅凭"剥掉后不等"会把 5 处除息误判成改名。
     *   判据：剥掉标记后的源名是池子名的**真前缀**（≥2 字）⇒ 只是截断，不是改名。 */
    const bareLive = stripMarkers(live);
    const barePool = [...new Set(poolNames.map(stripMarkers))];
    const prefixTruncated = barePool.length === 1 && bareLive.length >= 2 && barePool[0] !== bareLive &&
      barePool[0].indexOf(bareLive) === 0;
    const bareSame = barePool.length === 1 && barePool[0] === bareLive;
    if (same) continue;
    rows.push({ code, pool: poolNames, live, source: sourceOf(code), presets: entries.map(e => e.preset + (e.def ? "*" : "")),
      marker: markerOf(live), bareLive, barePool, bareSame, prefixTruncated,
      kind: (bareSame || prefixTruncated) ? "marker" : "real" });
  }
  const changed = rows.filter(r => r.live != null);
  const real = changed.filter(r => r.kind === "real");
  const marked = changed.filter(r => r.kind !== "real");
  const out = { pool: codes.length, poolAll: pool.size, answered: Object.keys(answered).length,
    changed: changed.length, real: real.length, markerOnly: marked.length,
    unanswered: unanswered.length, unansweredCodes: unanswered,
    complete: unanswered.length === 0, rows };
  if (JSONOUT) { console.log(JSON.stringify(out, null, 1)); process.exit(real.length || unanswered.length ? 1 : 0); }

  log("行情源答了 **" + out.answered + "/" + out.pool + "** 只 · 名称不一致 **" + changed.length + "** 只（其中**剥离临时标记/截断后仍不一致 = " + real.length + "** 只）· 没答到 " + unanswered.length + " 只");
  if (!out.complete) {
    log("\n⚠ **本次没答全**：" + unanswered.length + " 只没拿到名字 ⇒ 下面的结论只对已答的那 " + out.answered + " 只有效");
    log("   没答到的（前 20）：" + unanswered.slice(0, 20).join(",") + (unanswered.length > 20 ? " …" : ""));
    log("   ⚠ 这些**不等于退市** —— 只是这个源没给名字（北交所/停牌/接口覆盖），别据此删池子里的条目。");
  }
  if (real.length) {
    log("\n—— ★ 真差异（剥离 `XD/ST/*ST/-U` 与源内空格后仍不等 ⇒ 改名或**代码对不上**）——");
    real.forEach(r => log("  " + r.code + "  「" + r.pool.join(" / ") + "」 → 「" + r.live + "」   [源 " + r.source + " · 出现在 " + r.presets.join(", ") + "]"));
  }
  if (marked.length) {
    log("\n—— 只是**临时标记 / 源端截断**（剥离后一致或互为前缀 ⇒ 池子记公司名、源带当天标记，**不用改**）——");
    marked.forEach(r => log("  " + r.code + "  「" + r.pool.join(" / ") + "」 vs 源「" + r.live + "」   " + (r.prefixTruncated ? "（源截断）" : ("标记=" + r.marker))));
  }
  if (!changed.length) log("\n✓ 已答到的代码里没有名称漂移");
  process.exit(real.length || unanswered.length ? 1 : 0);
})().catch(e => { console.error("对拍自身抛错：" + (e && e.stack)); process.exit(2); });

/* ── 源的选择（实测记录，别再重踩）──────────────────────────────────────────────
 * · 东财 `push2.eastmoney.com/api/qt/ulist.np/get`：单只/多只**全部** `socket hang up`（本机网络掐了），
 *   同一时刻腾讯/新浪正常 ⇒ 不是代码问题。前端走它是因为浏览器在别的网络路径上。
 * · 腾讯 `qt.gtimg.cn/q=`：批量（实测 200 只/次 106KB 正常）、GBK、名称=第 2 段。
 *   北交所（920961/839725/430047）腾讯与新浪**都可能不给**（实测腾讯空、新浪待验）⇒ 如实记未答。
 * · `snapshot_core` 的快照 `name` 字段**不能**当独立源：源码是 `name: r.f14 || meta.name`，
 *   腾讯降级路径下 f14 缺失 ⇒ 名字退回 `presets` 自己（自证），实测快照里 600641 仍写着旧名。
 * ──────────────────────────────────────────────────────────────────────────── */
