#!/usr/bin/env node
/* =============================================================================
 * test_snapshot_prev_read.js — 「读上一份快照」的三态 + 损坏留证（纯函数 + 临时目录，零网络）
 *
 * 为什么有这条：`snapshot_core.saveResult` 的「保护2」原来把「**上一份存在但读不出来**」（半写/截断）
 *   与「本来就没有上一份」**一视同仁** ⇒ 合并保护失效、**备份也不写**。实测（800 只的上一份 + 本次只抓到 5 只）：
 *     · 完好 ⇒ 合并成 804 只、`merged:799`、写了 `market_prev.json`
 *     · 截断 ⇒ **只剩 5 只**、`merged:0`、**备份也没写**、无痕迹
 *   现在读盘收口到 `snapshot_prev_read.js`（三态），损坏时把原文**改名存证**。
 * 判据：三态判定正确 · 存证真的落盘且**原文内容逐字节保留** · `why()` 三种模式措辞不同且都非空（unreadable/ missing）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const DIR = path.resolve(__dirname, "..");
const M = require(path.join(DIR, "src", "server", "snapshot_prev_read.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dsh-pr-"));

console.log("=== 「读上一份快照」三态 + 损坏留证 ===\n");

/* ① 没有文件 ⇒ missing（**不是** unreadable —— 首次快照是合法的） */
const d1 = tmp();
const r1 = M.read(path.join(d1, "market_latest.json"));
chk("① 文件不存在 ⇒ `missing`（首次快照是合法状态，不该报「读不出来」）",
  r1.mode === "missing" && r1.prev === null, "mode=" + r1.mode);

/* ② 正常 JSON ⇒ ok 且给回对象 */
const d2 = tmp(), p2 = path.join(d2, "market_latest.json");
fs.writeFileSync(p2, JSON.stringify({ ts: "2026-10-01T00:00:00Z", count: 800, stocks: { "600000": { price: 10 } } }));
const r2 = M.read(p2);
chk("② 完好 JSON ⇒ `ok` 且对象可用（调用方据此合并）",
  r2.mode === "ok" && r2.prev && r2.prev.count === 800, "mode=" + r2.mode + " count=" + (r2.prev && r2.prev.count));

/* ③ 截断的 JSON（半写形态）⇒ unreadable，且**原文原样带回** */
const d3 = tmp(), p3 = path.join(d3, "market_latest.json");
const whole = JSON.stringify({ ts: "2026-10-01T00:00:00Z", count: 800, stocks: {} });
const partial = whole.slice(0, Math.floor(whole.length * 0.6));
fs.writeFileSync(p3, partial);
const r3 = M.read(p3);
chk("③ 截断 JSON ⇒ `unreadable`（**与 missing 区分开** —— 这正是那个静默缺口）",
  r3.mode === "unreadable" && r3.prev === null && r3.raw === partial, "mode=" + r3.mode);

/* ④ 损坏时**留证**：改名存一份，内容逐字节一致，且**不删原文** */
const saved = M.preserve(p3, r3.raw, 12345);
const savedTxt = saved ? fs.readFileSync(saved, "utf8") : null;
chk("④ 损坏时留证（`.corrupt-<stamp>`）：内容**逐字节**保留、原文也不动",
  !!saved && savedTxt === partial && /\.corrupt-12345$/.test(saved) && fs.existsSync(p3),
  saved ? path.basename(saved) + "（" + savedTxt.length + " 字节）+ 原文仍在" : "**没写存证**");

/* ⑤ `why()` 三种模式：unreadable 与 missing **措辞必须不同**且都非空；ok 为空串（没有异常就别打扰） */
const wBad = M.why("unreadable", 5), wMiss = M.why("missing", 5), wOk = M.why("ok", 5);
chk("⑤ `why()`：unreadable / missing 措辞不同且都非空 · ok 为空串（正常态不打扰）",
  wBad.length > 0 && wMiss.length > 0 && wBad !== wMiss && wOk === "",
  "unreadable「" + wBad.slice(0, 26) + "…」/ missing「" + wMiss.slice(0, 18) + "…」/ ok「" + wOk + "」");

/* ⑥ 反空转：`preserve` 对"没有原文"（missing / ok）**不许**凭空造文件 */
const d6 = tmp(), p6 = path.join(d6, "market_latest.json");
const noop = M.preserve(p6, null, 1);
chk("⑥ ★ 反空转：`preserve(null)` 不造假文件（missing/ok 不该留下 `.corrupt-`）",
  noop === null && fs.readdirSync(d6).length === 0, "返回 " + JSON.stringify(noop) + " · 目录 " + fs.readdirSync(d6).length + " 项");

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：三态 3 · 留证 2 · 反空转 1）"));
process.exit(fail ? 1 : 0);
