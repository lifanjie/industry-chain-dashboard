#!/usr/bin/env node
/* =============================================================================
 * chain_backfill.js — 用**每日最终存档**一次性回填「历史上没进过池」的涨停/龙虎榜股票（2026-11-11）
 *
 * 背景（实测）：`chainfill` 是 2026-11-06 才上线的，此前每天的榜单没有任何人补进池；
 *   近 17 个交易日（1019→1110）里**不在池的老股 442 只**。本轮用户拍板「补最近 17 个交易日」。
 *
 * 做法：**只调既有生成器**（`src/server/chain_fill.js` 的 `refresh({archives})`），本工具不写任何文件。
 *   · 源数据 = `<数据根>/lhb/YYYYMMDD.json`（21:00 晚窗写的终稿），**不联网取榜单**；
 *   · 每批 ≤ `--batch`（默认 120，低于生成器单次上限 150，避免撞闸门）；
 *   · 默认 dry-run：逐日/逐批打印「不在链 / 其中可准入」的两组数；`--apply` 才真跑；
 *   · 任一批失败 ⇒ 立即停（后面的批次不跑），并把生成器的 error 原样打出来。
 *
 * 用法：
 *   node tools/chain_backfill.js                       # 计划（只读）
 *   node tools/chain_backfill.js --apply               # 真跑（逐批调 chainfill）
 *   node tools/chain_backfill.js --from=2026-10-19 --to=2026-11-10 --batch=120
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const { DATA } = require("../data_root.js");
const PE = require("../src/shared/presets_edit.js");
const PLAN = require("../src/server/chain_fill_plan.js");
const CATCH = require("../src/server/chain_fill_catchup.js");

function daysInArchive(dir) {
  try {
    return fs.readdirSync(path.join(dir, "lhb")).filter(f => /^\d{8}\.json$/.test(f))
      .map(f => f.slice(0, 4) + "-" + f.slice(4, 6) + "-" + f.slice(6, 8)).sort();
  } catch (e) { return []; }
}
function inChainOf(P) {
  const m = {};
  Object.keys(P || {}).forEach(k => (P[k].stocks || []).forEach(s => { (m[s.code] = m[s.code] || []).push(k); }));
  return m;
}

function main() {
  const CF = require("../src/shared/cli_flags.js");
  const KNOWN = ["--apply", "--from", "--to", "--batch", "--json"];
  const g = CF.apply(process.argv.slice(2), KNOWN,
    "用法：node tools/chain_backfill.js [--apply] [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] [--batch=120] [--json]");
  if (g.exit !== null) process.exit(g.exit);
  const args = process.argv.slice(2);
  const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };

  let P;
  try { P = PE.readPresets(fs.readFileSync(path.join(DATA, "presets.js"), "utf8")).P; }
  catch (e) { console.error("读不到 data/presets.js：" + e.message); process.exit(2); }
  const inChain = inChainOf(P);
  const from = opt("from", ""), to = opt("to", ""), batchMax = Math.max(1, parseInt(opt("batch", "120"), 10) || 120);

  const all = daysInArchive(DATA).filter(d => (!from || d >= from) && (!to || d <= to));
  if (!all.length) { console.error("没有可用的逐日存档（" + path.join(DATA, "lhb") + "）"); process.exit(2); }

  const rows = all.map(d => {
    const a = CATCH.readArchive(DATA, d);
    if (!a) return { day: d, missing: true, codes: [], ok: 0 };
    const codes = PLAN.mergeCandidates(a.zt && a.zt.rows, a.lhb && a.lhb.rows, a.zb && a.zb.rows).map(c => c.code);
    const out = codes.filter(c => !(inChain[c] && inChain[c].length));
    const ok = out.filter(c => PLAN.codeVerdict(c, "").ok);
    return { day: d, missing: false, codes: out, ok: ok.length };
  });
  const batches = [];
  let cur = [], n = 0;
  rows.forEach(r => {
    if (!r.codes.length) return;
    if (cur.length && n + r.codes.length > batchMax) { batches.push({ days: cur, n: n }); cur = []; n = 0; }
    cur.push(r.day); n += r.codes.length;
  });
  if (cur.length) batches.push({ days: cur, n: n });

  const totalCodes = rows.reduce((s, r) => s + r.codes.length, 0);
  const totalOk = rows.reduce((s, r) => s + r.ok, 0);
  const APPLY = args.indexOf("--apply") >= 0, JSONOUT = args.indexOf("--json") >= 0;
  const plan = { window: [all[0], all[all.length - 1]], days: rows.map(r => ({ day: r.day, missing: r.missing, notInChain: r.codes.length, addable: r.ok })),
    batches: batches.map(b => ({ days: b.days, upper: b.n })), totalNotInChain: totalCodes, upperAddable: totalOk, apply: APPLY };
  if (JSONOUT) console.log(JSON.stringify(plan, null, 1));
  else {
    console.log("=== 补链回填（" + (APPLY ? "APPLY" : "dry-run") + "）· " + plan.window[0] + " → " + plan.window[1] + " · " + rows.length + " 天 ===");
    rows.forEach(r => console.log("  " + r.day + (r.missing ? "  缺档" : "  不在链 " + String(r.codes.length).padStart(3) + " / 可准入 " + String(r.ok).padStart(3))));
    console.log("合计：不在链 " + totalCodes + "（其中 codeVerdict 可准入 " + totalOk + "；转债/退市/B股会被生成器再挡一次）");
    console.log("分批 " + batches.length + " 批（每批上限 " + batchMax + "）：");
    batches.forEach((b, i) => console.log("  #" + (i + 1) + " " + b.days[0] + " → " + b.days[b.days.length - 1] + "（" + b.days.length + " 天 / 上界 " + b.n + " 只）"));
    if (!APPLY) console.log("\n（dry-run：没写盘。加 --apply 逐批调用 chainfill）");
  }
  if (!APPLY) return;

  const CFILL = require("../src/server/chain_fill.js");
  let done = 0, added = 0;
  (async () => {
    for (let i = 0; i < batches.length; i++) {
      const b = batches[i];
      console.log("\n[chain-backfill] 批次 " + (i + 1) + "/" + batches.length + "：" + b.days.join(",") + "（上界 " + b.n + "）");
      const r = await CFILL.refresh(DATA, { archives: b.days, apply: true, force: true });
      if (r.ok === false) { console.error("[chain-backfill] ✗ 停止：" + (r.error || "未知错误")); process.exit(1); }
      const nAdd = (r.added || []).length;
      added += nAdd; done++;
      console.log("[chain-backfill] " + (r.skipped ? "跳过（" + r.reason + "）" : "补进 " + nAdd + " 条 · " + (r.reason || "")) +
        " · 池 " + (r.after ? r.after.unique + " 只" : "—"));
    }
    console.log("\n[chain-backfill] 完成 " + done + "/" + batches.length + " 批，补进 " + added + " 条；备份在 backups/");
  })().catch(e => { console.error("[chain-backfill] 异常：" + (e && e.message || e)); process.exit(1); });
}

if (require.main === module) main();
module.exports = { main: main, daysInArchive: daysInArchive, inChainOf: inChainOf };
