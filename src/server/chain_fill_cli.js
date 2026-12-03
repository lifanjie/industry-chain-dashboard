#!/usr/bin/env node
/* =============================================================================
 * chain_fill_cli.js — `chain_fill.js` 的 CLI 入口（2026-11-11 从 chain_fill.js **原样搬出**）
 *
 * 为什么搬：`chain_fill.js` 贴死长度棘轮（478 基线 + 容差 5），本轮新增「补漏 / 自动建链 / 待日线」
 *   三块逻辑后必须腾地方。CLI 的 `--help/参数校验/打印/退出码` 与主流程无关 ⇒ 整块搬出来，
 *   主流程里只留一行 `require("./chain_fill_cli.js")`（入口语义不变：`node src/server/chain_fill.js …`）。
 *
 * 打印与退出码（沿用搬迁前的行为）：
 *   · `--json` 只印机器面；否则人看面（小结 / 补进 / 续期 / 过期 / 新建链 / 待日线 / 未映射 / 拒收 / 警告）；
 *   · `ok === false`（取数失败 / 超上限 / 自证失败）⇒ 退出码 1，**不写盘**。
 * ==========================================================================*/
"use strict";
const { DATA } = require("../../data_root.js");

const USAGE = "用法：node src/server/chain_fill.js [--apply] [--json] [--day=YYYY-MM-DD] [--archive=d1,d2] [--force] [--no-catchup] [--drop=CODE[,CODE]] [--drop-only]";

function printHuman(r, APPLY) {
  console.log("=== 补链（" + (APPLY ? "APPLY" : "dry-run") + "）· 数据日 " + (r.day || "—") + " ===");
  console.log("涨停池日 " + (r.ztDay || "—") + "（" + (r.ztCount || 0) + " 只）· 龙虎榜日 " + (r.lhbDay || "—") + "（" + (r.lhbCount || 0) + " 只）");
  (r.archives || []).forEach(a => console.log("  存档 " + a.day + "：涨停 " + a.zt + " / 炸板 " + a.zb + " / 龙虎榜 " + a.lhb));
  if (r.catchup) console.log("前一日补漏 " + (r.catchup.day || "—") + "：" + (r.catchup.rows || 0) + " 行（" + (r.catchup.source || "—") + "）");
  if (r.error) console.log("✗ " + r.error);
  if (r.skipped) console.log("跳过：" + r.reason);
  if (r.reason && !r.skipped) console.log("小结：" + r.reason);
  if (r.added && r.added.length) { console.log("补进 " + r.added.length + " 条："); r.added.slice(0, 25).forEach(x => console.log("  + " + x)); if (r.added.length > 25) console.log("  … 其余 " + (r.added.length - 25) + " 条见 --json"); }
  if (r.touched && r.touched.length) console.log("续期（今天又上榜）" + r.touched.length + " 条：" + r.touched.slice(0, 10).map(x => x.code).join(","));
  if (r.expired && r.expired.length) console.log("过期移出 " + r.expired.length + " 条：" + r.expired.slice(0, 10).map(x => x.code + "(" + x.added + ")").join(","));
  if (r.newChains && r.newChains.length) console.log("新建产业链 " + r.newChains.length + " 条：" + r.newChains.join(" / "));
  if (r.droppedChains && r.droppedChains.length) console.log("删空自动链 " + r.droppedChains.length + " 条：" + r.droppedChains.join(","));
  if (r.segAdded && r.segAdded.length) console.log("补段 " + r.segAdded.length + " 处：" + r.segAdded.join(" / "));
  if (r.pending && r.pending.length) console.log("待日线（已入池、等 21 根）" + r.pending.length + " 只：" + r.pending.slice(0, 10).join(" / "));
  if (r.unmapped && r.unmapped.length) console.log("⚠ 未映射（**没写进去**，要人看）" + r.unmapped.length + " 只：\n  " + r.unmapped.slice(0, 15).join("\n  "));
  if (r.rejected && r.rejected.length) console.log("⚠ 拒收 " + r.rejected.length + " 只：\n  " + r.rejected.slice(0, 15).join("\n  "));
  if (r.before) console.log("池：" + r.before.chains + " 链 / " + r.before.entries + " 条 / " + r.before.unique + " 只 → " + r.after.chains + " 链 / " + r.after.entries + " 条 / " + r.after.unique + " 只");
  (r.warnings || []).forEach(w => console.log("⚠ " + w));
  if (!APPLY && !r.skipped && !r.error) console.log("\n（dry-run：没写盘。加 --apply 执行）");
  if (r.backup) console.log("已写盘（备份 → " + r.backup + "）");
}

/** `refresh` 与 `argv` 都由 `chain_fill.js` 注入 —— **本模块不许 require 回去**（那会成环，结构门禁当场红），
 *  也**不读 `process.argv`**（N291 的入口判定按"读 argv"识别；参数闸门只有一份，在 `chain_fill.js` 的 `require.main` 块里）。 */
function run(refresh, argv) {
  if (typeof refresh !== "function") { console.error("chain_fill_cli.run(refresh, argv)：必须传入 chain_fill.refresh"); process.exit(2); }
  const args = (argv || []).slice();
  if (args.indexOf("--repair") >= 0) {   /* ★ 2026-12-03：折掉 presets.js 孤立逗号行（相邻两条一起删留下空数组元素），走同一序列化器并自证 */
    const PE = require("../shared/presets_edit.js"), fs2 = require("fs"), pf = require("path").join(DATA, "presets.js"), raw = fs2.readFileSync(pf, "utf8"), out = PE.collapseOrphanCommas(raw);
    if (out !== raw) { const b = PE.counts(PE.readPresets(raw).P), a = PE.counts(PE.readPresets(out).P); fs2.writeFileSync(pf + ".tmp", out, "utf8"); fs2.renameSync(pf + ".tmp", pf); console.log("✓ 已修复：条目 " + b.entries + " → " + a.entries + " · 唯一标的 " + b.unique + " → " + a.unique); } else console.log("✓ 没有孤立逗号（未改动）");
    process.exit(0);
  }
  const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
  const APPLY = args.indexOf("--apply") >= 0, JSONOUT = args.indexOf("--json") >= 0;
  refresh(DATA, { apply: APPLY, force: args.indexOf("--force") >= 0, day: opt("day", ""),
    archives: String(opt("archive", "")).split(",").map(x => x.trim()).filter(Boolean),
    noCatchup: args.indexOf("--no-catchup") >= 0,
    dropOnly: args.indexOf("--drop-only") >= 0,
    drop: String(opt("drop", "")).split(",").map(x => x.trim()).filter(Boolean) }).then(r => {
    if (JSONOUT) console.log(JSON.stringify(r, null, 1));
    else printHuman(r, APPLY);
    process.exit(r.ok === false ? 1 : 0);
  }).catch(e => { console.error("失败：" + (e && e.message || e)); process.exit(1); });
}

module.exports = { run: run, printHuman: printHuman, USAGE: USAGE };
