#!/usr/bin/env node
/* =============================================================================
 * pool_add_midcap.js — 中小盘补池（流通市值 30–150 亿、池外、非 ST/退 → def:true）
 *
 * 用户指令（2026-11-19）：「为股票池补充更多小盘股」⇒ 口径定为
 *   流通市值 30–150 亿 · 池外 · 非 ST/退 · **def:true 默认自选** · ≤210 只（def:true 上限 1000）。
 *
 * 输入：`tools/pool_scan.js --min-mv=30 --max-mv=150 --no-gain --json` 的候选清单（文件路径）。
 * 流程：读候选 → 剔池内 → 按流通市值**升序（先小后大）**取前 N → 取东财行业（`chain_ind.js`，
 *   与 chainfill 同源）→ `ind_map.js` 映射链/环节 → 复用 `presets_edit`/`presets_chain` 做文本手术。
 *
 * 三条纪律（照 chain_fill）：
 *   ① **不编行业**：行业取东财 f100、链/环节取 `ind_map` 显式表；取不到/映射不到 ⇒ 跳过并点名。
 *   ② **可逆**：写前备份到 `backups/`；**只在 dry-run 打印映射表**，`--apply` 才真写。
 *   ③ **写完自证**：重新 parse 一遍，逐条验「条目/唯一/def:true 恰好 +N、seg 都在 segOrder」——不过 ⇒ 不写盘。
 *
 * 用法：
 *   node tools/pool_add_midcap.js <候选.json> [--limit=210]         # dry-run：打映射表
 *   node tools/pool_add_midcap.js <候选.json> [--limit=210] --apply # 真写 data/presets.js（先备份）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), https = require("https");
const ROOT = path.join(__dirname, "..");
const { DATA } = require(path.join(ROOT, "data_root.js"));
const PE = require(path.join(ROOT, "src", "shared", "presets_edit.js"));
/* 写盘日期取**本地日**：`toISOString()` 是 UTC —— 本地 01:02 写盘会记成前一天（与 §八百一十三 修的"假日期"同族）。
 * `tz.ymdLocal` 是本仓唯一实现，别再自己拼年月日。 */
const TZ = require("../src/shared/tz.js");
const IM = require(path.join(ROOT, "src", "core", "ind_map.js"));
const PLAN = require(path.join(ROOT, "src", "server", "chain_fill_plan.js"));
const MO = require("../src/shared/market_of.js");
/* N293：必须用字面量 require("../src/shared/cli_flags.js")（path.join 会被判成"无闸门"） */
const CF = require("../src/shared/cli_flags.js");

const args = process.argv.slice(2);
const USAGE = "用法：node tools/pool_add_midcap.js <候选.json> [--limit=210] [--apply] [--map=<file>]\n" +
  "  候选.json = tools/pool_scan.js --min-mv=30 --max-mv=150 --no-gain --json 的输出\n" +
  "  --limit  取前 N 只（默认 210，按流通市值升序=先小后大）\n" +
  "  --map=<file>  用预映射表（code\\tchain\\tseg\\tnote，chain=? 跳过）代替东财行业+ind_map\n" +
  "  --def=0   写 def:false（备选池，默认不自选）；默认 def:true。⚠ def:true 有上限（test_presets_integrity ④），\n" +
  "            顶到上限时只能用 --def=0 或由用户批准抬上限（本仓纪律：抬基线先问人）\n" +
  "  --apply  真写 data/presets.js（写前备份到 backups/）；默认 dry-run 只打映射表";
const g = CF.apply(args, ["--limit", "--apply", "--map", "--def"], USAGE);
if (g.exit !== null) process.exit(g.exit);
const numArg = (k, d) => { const a = args.find(x => x.indexOf("--" + k + "=") === 0); return a ? Number(a.slice(k.length + 3)) : d; };
const LIMIT = numArg("limit", 210), APPLY = args.includes("--apply");
/* --def=0 ⇒ 写 def:false（备选池）。默认 true 保持既有行为不变；自证就按实际写入的那个值算增量。 */
const DEF = (() => { const a = args.find(x => x.indexOf("--def=") === 0); return a ? !/^(0|false|no)$/i.test(a.slice(6)) : true; })();
const MAPFILE = (() => { const a = args.find(x => x.indexOf("--map=") === 0); return a ? a.slice(6) : null; })();
const INPUT = args.find(a => !a.startsWith("--") && /\.json$/i.test(a));
if (!INPUT) { console.log("✗ 缺候选.json 参数\n" + USAGE); process.exit(2); }

/* 交易权限标注（与 presets.js 的 boardOf 同一口径：star=科创 688/689 · bj=北交所 · 其余 main）
 * ⚠ 2026-12-11 实测：`data/presets.js` 末尾有一段**载入时归一化**
 *   `for (…) PRESETS[k].stocks.forEach(s => { s.board = boardOf(s.code); })`，而那里的 `BOARD_RE` 只认
 *   star/bj ⇒ 条目里的 `board:"gem"`（`chain_fill`/`lhb_live` 对 300/301 会写这个值，池内现有 38 条）
 *   **一载入就被改回 main**。所以这里写 gem 是"写了个会被立刻抹掉的字面量"，只会让源码与运行期说法不一；
 *   两处 boardOf 的口径差异属既有元数据问题（权限判定只看 star/bj，无行为影响），不在本工具里单方面改。 */
const boardOf = code => { const c = String(code || ""); return /^(688|689)/.test(c) ? "star" : MO.prefixOf(c) === "bj" ? "bj" : "main"; };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
function getJson(url) {
  return new Promise((res, rej) => {
    const r = https.get(url, { headers: { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" }, timeout: 20000 }, x => {
      let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
      x.on("end", () => {
        if (x.statusCode !== 200) return rej(new Error("HTTP " + x.statusCode));
        try { res(JSON.parse(d)); } catch (e) { rej(new Error("JSON 解析失败（" + d.length + " 字节）")); }
      });
    });
    r.on("error", rej); r.on("timeout", () => { r.destroy(); rej(new Error("timeout")); });
  });
}

(async function main() {
  /* 1. 读候选 */
  let list;
  try { const c = JSON.parse(fs.readFileSync(INPUT, "utf8")); list = Array.isArray(c.candidates) ? c.candidates : (Array.isArray(c) ? c : null); }
  catch (e) { console.log("✗ 读候选失败：" + e.message); process.exit(1); }
  if (!list || !list.length) { console.log("✗ 候选为空"); process.exit(1); }

  /* 2. 读当前池 */
  const raw = fs.readFileSync(path.join(DATA, "presets.js"), "utf8");
  const { P } = PE.readPresets(raw);
  const beforeC = PE.counts(P);
  const inPool = new Set();
  Object.keys(P).forEach(k => (P[k].stocks || []).forEach(s => inPool.add(s.code)));
  console.log("池现状：" + beforeC.chains + " 链 / " + beforeC.entries + " 条目 / " + beforeC.unique + " 唯一 / def:true " + beforeC.defTrue);

  /* 3. 池外 + 流通升序 + 截断 */
  const outside = list.filter(x => x && /^\d{6}$/.test(String(x.code)) && !inPool.has(x.code));
  outside.sort((a, b) => (Number(a.floatMv) || 0) - (Number(b.floatMv) || 0));
  const top = outside.slice(0, LIMIT);
  console.log("候选 " + list.length + " · 池外 " + outside.length + " · 取前 " + top.length + " 只" +
    (top.length ? "（流通 " + top[0].floatMv + " ~ " + top[top.length - 1].floatMv + " 亿）" : ""));
  if (top.length < outside.length) {
    console.log("⚠ 候选 >" + LIMIT + "，按流通市值升序截断：第 " + LIMIT + " 名 " + top[top.length - 1].floatMv +
      " 亿 vs 第 " + (LIMIT + 1) + " 名 " + outside[LIMIT].floatMv + " 亿");
  }

  /* 4-5. 取链/环节：--map 走预映射表；否则 datacenter-web 二级行业 + ind_map */
  const add = {}, skipped = [];
  if (MAPFILE) {
    let rawMap;
    try {
      rawMap = fs.readFileSync(MAPFILE, "utf8").trim().split("\n")
        .map(l => { const p = l.split("\t"); return { code: p[0], chain: p[1], seg: p[2], note: p[3] || "" }; });
    } catch (e) { console.log("✗ 读 --map 失败：" + e.message); process.exit(1); }
    const mByCode = {}; rawMap.forEach(m => { if (m.code) mByCode[m.code] = m; });
    top.forEach(x => {
      const m = mByCode[x.code];
      if (!m || m.chain === "?") { skipped.push(x.code + "（映射表无/待定）"); return; }
      if (!P[m.chain]) { skipped.push(x.code + "（链不存在:" + m.chain + "）"); return; }
      if ((P[m.chain].segOrder || []).indexOf(m.seg) < 0) { skipped.push(x.code + "（段不在 segOrder:" + m.chain + "/" + m.seg + "）"); return; }
      (add[m.chain] = add[m.chain] || []).push({ name: x.name || "", code: x.code, seg: m.seg, ind: m.note, floatMv: x.floatMv, totalMv: x.totalMv });
    });
  } else {
    /* 东财二级行业（datacenter-web F10 的 BOARD_NAME_LEVEL 第二级 = f100；push2 被掐换此源） */
    async function fetchIndDc(codes) {
      const out = {};
      for (const c of codes) {
        try {
          const j = await getJson("https://datacenter-web.eastmoney.com/api/data/v1/get" +
            "?reportName=RPT_F10_BASIC_ORGINFO&columns=SECURITY_CODE,SECURITY_NAME_ABBR,BOARD_NAME_LEVEL" +
            "&filter=(SECURITY_CODE=\"" + c + "\")");
          const d = j && j.result && j.result.data && j.result.data[0];
          if (d && d.BOARD_NAME_LEVEL) {
            const p = String(d.BOARD_NAME_LEVEL).split("-");
            out[c] = { ind: p[1] || p[0] || "", name: d.SECURITY_NAME_ABBR || "" };
          }
        } catch (e) { /* 单只失败跳过 */ }
        await new Promise(r => setTimeout(r, 200));
      }
      return out;
    }
    const indByCode = {};
    try { const r = await fetchIndDc(top.map(x => x.code)); Object.assign(indByCode, r); }
    catch (e) { console.log("✗ 行业取数失败 ⇒ 不写盘：" + e.message); process.exit(1); }
    if (Object.keys(indByCode).length < top.length * 0.5) {
      console.log("✗ 行业覆盖率过低（" + Object.keys(indByCode).length + "/" + top.length + "）⇒ 不写盘"); process.exit(1);
    }
    top.forEach(x => {
      const meta = indByCode[x.code];
      if (!meta || !meta.ind) { skipped.push(x.code + "（无行业）"); return; }
      const m = IM.resolve(meta.ind);
      if (!m) { skipped.push(x.code + "（行业未映射:" + meta.ind + "）"); return; }
      if (!P[m.chain]) { skipped.push(x.code + "（链不存在:" + m.chain + "）"); return; }
      if ((P[m.chain].segOrder || []).indexOf(m.seg) < 0) { skipped.push(x.code + "（段不在 segOrder:" + m.chain + "/" + m.seg + "）"); return; }
      (add[m.chain] = add[m.chain] || []).push({ name: meta.name || x.name || "", code: x.code, seg: m.seg, ind: meta.ind, floatMv: x.floatMv, totalMv: x.totalMv });
    });
  }
  const addN = Object.keys(add).reduce((s, k) => s + add[k].length, 0);

  /* 6. 映射表 */
  console.log("\n=== 映射结果：入池 " + addN + " 只 / 跳过 " + skipped.length + "（写入 def:" + (DEF ? "true" : "false（备选池）") + "）===");
  Object.keys(add).sort().forEach(k => {
    add[k].forEach(e => console.log("  " + k.padEnd(12) + e.seg.padEnd(16) + e.code + " " + String(e.name).padEnd(9) + " 流通 " + e.floatMv + " 亿 · " + e.ind));
  });
  if (skipped.length) console.log("跳过：" + skipped.slice(0, 20).join(" · ") + (skipped.length > 20 ? " …" : ""));

  if (!APPLY) { console.log("\n（dry-run：未写盘。加 --apply 真写）"); return; }
  if (!addN) { console.log("✗ 无可入池条目，不写盘"); process.exit(1); }

  /* 7. 文本手术：def:true 追加到各链 stocks 数组末尾 */
  let next = raw;
  Object.keys(add).sort().forEach(k => {
    const lines = add[k].map(e => PE.entryLine({
      name: e.name, code: e.code, seg: e.seg,
      note: "中小盘补池 · 流通 " + e.floatMv + " 亿 · " + e.ind + "（" + TZ.ymdLocal(new Date()) + "）",
      def: DEF, board: boardOf(e.code)
    }));
    next = PE.appendStocks(next, k, lines);
  });

  /* 8. 写后自证 */
  const { P: NP } = PE.readPresets(next);
  const afterC = PE.counts(NP);
  const problems = [];
  if (afterC.entries !== beforeC.entries + addN) problems.push("条目 " + beforeC.entries + "→" + afterC.entries + " ≠ +" + addN);
  if (afterC.unique !== beforeC.unique + addN) problems.push("唯一 " + beforeC.unique + "→" + afterC.unique + " ≠ +" + addN);
  if (afterC.defTrue !== beforeC.defTrue + (DEF ? addN : 0)) problems.push("def:true " + beforeC.defTrue + "→" + afterC.defTrue + " ≠ +" + (DEF ? addN : 0));
  Object.keys(add).forEach(k => {
    (NP[k].stocks || []).forEach(s => {
      if (add[k].some(e => e.code === s.code) && (NP[k].segOrder || []).indexOf(s.seg) < 0) problems.push("seg 不在 segOrder " + k + "/" + s.code);
    });
  });
  if (problems.length) { console.log("✗ 自证失败 ⇒ 不写盘：" + problems.join("；")); process.exit(1); }

  /* 9. 备份 + 写盘 + deploy.md 同步（只在本行等于实测时回写） */
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const bk = path.join(ROOT, "backups", "presets-" + stamp + "-pre-midcap.js");
  fs.writeFileSync(bk, raw, "utf8");
  fs.writeFileSync(path.join(DATA, "presets.js"), next, "utf8");
  let docText = null;
  try { docText = fs.readFileSync(path.join(ROOT, "docs", "deploy.md"), "utf8"); } catch (e) { /* 无 deploy.md 也不阻断 */ }
  if (docText) {
    const s = PLAN.syncDeploy(docText, beforeC, afterC);
    if (s.ok) fs.writeFileSync(path.join(ROOT, "docs", "deploy.md"), s.text, "utf8");
    else console.log("⚠ deploy.md 未同步：" + s.why);
  }
  console.log("\n✓ 已写 presets.js（+" + addN + " 只 " + (DEF ? "def:true" : "def:false（备选池）") + "）· 备份 " + path.relative(ROOT, bk) +
    " · 唯一 " + afterC.unique + " · def:true " + afterC.defTrue);
  console.log("⚠ 记得跑收盘链级联重算（character/bars/cyq/picks/leftside/night）覆盖新代码，再 npm run check。");
})().catch(e => { console.log("✗ 工具异常：" + e.stack || e.message); process.exit(1); });
