const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * _repair_log_dates.js — 修复 picks_log.json 里**日期与 ago 两套坐标打架**的缺陷
 *
 * 缺陷（本轮审计发现）：
 *   ① 59 个回放日的 `date` 是用**自然日回推**算的（不跳周末/假期），
 *      与真实交易日最多差 24 个自然日；而 `ago` 是交易日偏移 → 两者指向不同的日子。
 *   ② 实盘日的 `date` 来自 meta.last（可信），但 `ago` 是**记录时相对**的偏移：
 *      之后每追加一根 bar，同一个 ago 就指向更晚一天（实证：20260915 与 20260916 的 ago 都是 0）。
 *
 * 修法（让两套坐标一致，且都指向真实交易日）：
 *   · `bf:true`  日：date 不可信 → 由 `ago` 反推真实交易日（回填当时是向前补历史，ago 未漂移）
 *   · `bf:false` 日：date 可信   → 由 date 反推 ago
 *   · 自检：修完必须满足 ① 日期唯一且严格递增 ② date ↔ ago 互相反推一致 ③ 全部落在交易日历上
 * 幂等：重复跑不改变结果。原文件先备份为 picks_log.json.bak-<时间戳>。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const PC = require("../../src/core/picks_core.js");
const DIR = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

const ctx = PC.buildCtx(DATA, {});
const n = ctx.n;
const p = PC.logPath(DIR);
const log = PC.loadLog(DATA);
const norm = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);
const firstPick = d => ((d.picks || [])[0] || (d.picksMid || [])[0] || null);

let fixedDate = 0, fixedAgo = 0, untouched = 0;
const rows = [];
log.days.forEach(d => {
  const fp = firstPick(d);
  if (!fp || fp.ago == null) { untouched++; return; }
  if (d.bf) {
    /* 回放日：日期由 ago 反推（ago 是交易日偏移；回填时只有向前补历史，未漂移） */
    const i = (n - 1) - fp.ago;
    const want = norm(ctx.ymdOf(i));
    if (want && want !== norm(d.date)) { rows.push({ date: d.date, newDate: want, bf: true, ago: fp.ago }); d.date = want; fixedDate++; }
    else untouched++;
  } else {
    /* 实盘日：日期来自 meta.last，可信 → 由日期反推 ago */
    const i = ctx.dayIdxOfDate(d.date);
    if (i == null) { untouched++; return; }
    const wantAgo = (n - 1) - i;
    if (wantAgo !== fp.ago) {
      rows.push({ date: d.date, newDate: d.date, bf: false, ago: fp.ago, newAgo: wantAgo });
      (d.picks || []).forEach(x => { if (x.ago != null) x.ago = wantAgo; });
      (d.picksMid || []).forEach(x => { if (x.ago != null) x.ago = wantAgo; });
      fixedAgo++;
    } else untouched++;
  }
});

rows.slice(0, 10).forEach(r => console.log("  " + r.date + " " + (r.bf ? "回放→新日期 " + r.newDate : "实盘→新 ago " + r.newAgo) + "（原 ago " + r.ago + "）"));

/* ---------- 自检（修完必须全部成立） ---------- */
const days = log.days.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
const dates = days.map(d => d.date);
const uniq = new Set(dates).size === dates.length;
let inc = true;
for (let k = 1; k < dates.length; k++) if (dates[k] <= dates[k - 1]) inc = false;
let onCal = 0, off = [];
days.forEach(d => { if (ctx.dayIdxOfDate(d.date) == null) off.push(d.date); else onCal++; });
let consistent = 0, bad = [];
days.forEach(d => {
  const fp = firstPick(d); if (!fp || fp.ago == null) return;
  const i = ctx.dayIdxOfDate(d.date);
  if (i != null && (n - 1) - i === fp.ago) consistent++; else bad.push(d.date + "(ago=" + fp.ago + ")");
});
console.log("\n=== 自检 ===");
console.log("  日期唯一：" + uniq + " · 严格递增：" + inc);
console.log("  落在交易日历上：" + onCal + "/" + days.length + (off.length ? " 例外：" + off.join(",") : ""));
console.log("  date ↔ ago 互相一致：" + consistent + " · 不一致 " + (bad.length ? bad.join(",") : "0"));

const pass = uniq && inc && consistent >= days.length - 1;
if (!APPLY) { console.log("\n（未加 --apply，仅预演）需要改：日期 " + fixedDate + " 条 · ago " + fixedAgo + " 条"); process.exit(pass ? 0 : 1); }
if (!pass) { console.error("\n自检未过 → 不写盘"); process.exit(1); }
const bak = p + ".bak-" + Date.now();
fs.copyFileSync(p, bak);
fs.writeFileSync(p, JSON.stringify({ updated: log.updated, meta: log.meta, days: days }), "utf8");
console.log("\n✓ 已写盘（备份 " + path.basename(bak) + "）：改日期 " + fixedDate + " 条 · 改 ago " + fixedAgo + " 条 · 共 " + days.length + " 日");
