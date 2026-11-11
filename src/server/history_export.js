#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * history_export.js — 多日对比数据包生成器（history_recent.js）
 *
 * 为什么单独拆一个模块：
 *   看板「多日对比」要读最近 N 日快照，但 history/ 是每日一个文件（8 个文件 ≈ 8 次请求）。
 *   这里把它们压成一个按需加载的静态包（每行数组，字段顺序固定），前端只请求 1 个文件。
 *   server.js 在**收盘后**自动调用 refresh()，保证看板拿到的不是几天前的手工导出。
 *
 * 输出：history_recent.js
 *   var HISTORY_RECENT = [          ← ⚠ 必须是 var：`const` 会让「↻ 重载数据」再注入一次时抛
 *                                     `Identifier 'HISTORY_RECENT' has already been declared`
 *                                     （onload 仍触发 ⇒ 静默沿用旧值，deploy.md L188 记过同族缺陷）
 *     {date:"20260915",count:792,invalid:0,partial:false,backfilled:false,rows:{"300058":[name,price,chg,mainFlow,mainPct,amount,bf]}},
 *     ...按日期升序
 *   ];
 *
 * 用法：
 *   node history_export.js                 # 生成/刷新（默认最近 20 日）
 *   node history_export.js --days 30         # 保留天数（与 history_core.MIN_SAMPLE 无关）
 *   node history_export.js --dry             # 只报告不写文件
 *
 * 被 server.js 调用：historyExport.refresh(dir)（收盘后每天一次）
 * 保护：没有任何可用存档时**不写文件**（避免把已有包冲成空文件）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const H = require("../core/history_core.js");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const OUT_NAME = "history_recent.js";
const DEFAULT_DAYS = 20;

/* 读 history/ 下所有存档 → history_core 索引。
 * 工程化 P8：实现已提到 `src/core/history_index.js`（core 不能反向依赖 server），这里 re-export 保持兼容。 */
const { loadIndex } = require("../core/history_index.js");
/* 最新存档的签名（文件名@大小:mtime）；拿不到返回 "" ⇒ isFreshToday 退回"只看日期"（判不了不误判）。 */
const srcSig = dir => { try { const d = path.join(dir || DIR, "history"), f = fs.readdirSync(d).filter(x => /^\d{8}\.json$/.test(x)).sort().pop(), st = f && fs.statSync(path.join(d, f)); return st ? f + "@" + st.size + ":" + Math.round(st.mtimeMs) : ""; } catch (e) { return ""; } };
/* 把索引压成包文本（rows 用数组而非对象，省 60% 体积） */
function buildText(index, days, dir) {
  const recent = H.recent(index, days || DEFAULT_DAYS);
  const lines = recent.map(d => {
    const rows = Object.keys(d.byCode).map(c => {
      const r = d.byCode[c];
      return `"${c}":[${JSON.stringify(r.name)},${r.price == null ? "null" : r.price},${r.chg == null ? "null" : r.chg},` +
        `${r.mainFlow == null ? "null" : r.mainFlow},${r.mainPct == null ? "null" : r.mainPct},` +
        `${r.amount == null ? "null" : Math.round(r.amount)},${r.bf}]`;
    });
    /* ★ N365：**必须把 `nonTrade` 一起导出** —— `flowStreak` 现在只跳"休市快照"（N363），而浏览器那侧的索引
     *   就是拿这个包建的：少了它，浏览器会把休市日当交易日数进去（同一天被数两遍）⇒ 同一规则两边**不同解**。
     *   `partial` 仍导出（"多日对比"的覆盖守卫还在用）。 */
    return `  {date:"${d.date}",count:${d.count},invalid:${d.invalid},partial:${d.partial},nonTrade:${d.nonTrade === true},backfilled:${d.backfilled},rows:{` + rows.join(",") + "}}";
  });
  return "/* history_recent.js — 最近 " + recent.length + " 日快照（由 history_export.js 于 " +
    require("../shared/tz.js").isoLocal() + " 生成）\n" +
    " * 每行数组字段顺序：[name, price, chg, mainFlow(元), mainPct(%), amount(元), bf(=1 表示历史回填行，无 turnover/pe/mcap)]\n" +
    " * 消费方：看板「多日对比」（懒加载）；判定口径在 history_core.js（partial / nonTrade / 无效行 / 覆盖守卫）\n" +
    " * 源:" + srcSig(dir) + "\n" +
    " * 不要放进 sw.js 壳缓存：它每天变，走 network-first 的 DATA_FILES 名单 */\n" +
    "var HISTORY_RECENT = [\n" + lines.join(",\n") + "\n];\n" +
    "if (typeof window !== \"undefined\") window.HISTORY_RECENT = HISTORY_RECENT;\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { HISTORY_RECENT: HISTORY_RECENT };\n";
}

/* 写出（返回 { saved, path, days, bytes, dates } ） */
function write(index, days, dir) {
  const recent = H.recent(index, days || DEFAULT_DAYS);
  if (!recent.length) return { saved: false, reason: "no-history" };
  const outPath = path.join(dir || DIR, OUT_NAME);
  fs.writeFileSync(outPath, buildText(index, days, dir), "utf8");
  return { saved: true, path: outPath, days: recent.length, bytes: fs.statSync(outPath).size, dates: recent.map(d => d.date) };
}
/* 当天是否已生成（读文件头 gen + 源存档签名，避免服务重启后重复生成 / 盘中包挡住收盘重生成） */
function isFreshToday(dir, outName) {
  try {
    const head = fs.readFileSync(path.join(dir || DIR, outName || OUT_NAME), "utf8").slice(0, 400);
    const m = head.match(/于\s*(\d{4}-\d{2}-\d{2})/);
    /* ★ 2026-10-09：比**本地日** —— 用 UTC 日比会在本地 00:00–08:00 判反（当天该重跑的一次被跳过）。 */
    if (!m || m[1] !== require("../shared/tz.js").ymdLocal()) return false;
    /* ★ 2026-11-12：再比**源存档签名**（只比日期时，盘中包会挡住收盘后的重生成：实测 11-11 1722 vs 2203）。 */
    const sig = (head.match(/源:(\S+)/) || [])[1]; return !(sig && sig !== srcSig(dir));
  } catch (e) { return false; }
}

/* 供 server.js 调用：收盘后每天刷新一次（与 bars_fetch/events_fetch 同款守卫） */
let doneDay = null;
function refresh(dir, opts) {
  const o = opts || {};
  const now = new Date();
  const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  if (!o.force) {
    if (now.getHours() * 60 + now.getMinutes() < 15 * 60 + 5) return { skipped: true, reason: "未到收盘时间" };
    if (doneDay === day) return { skipped: true, reason: "当天已生成" };
    if (isFreshToday(dir)) { doneDay = day; return { skipped: true, reason: "当天文件已是最新" }; }
  }
  try {
    const index = loadIndex(dir);
    if (!index.length) return { saved: false, reason: "history/ 无可用存档" };
    const r = write(index, o.days || DEFAULT_DAYS, dir);
    if (r.saved) doneDay = day;
    return r;
  } catch (e) { return { saved: false, error: e.message }; }
}

module.exports = { loadIndex, buildText, write, refresh, isFreshToday, OUT_NAME, DEFAULT_DAYS };

if (require.main === module) {
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**写盘之前**。 */
  const KNOWN = ["--days", "--dry", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/history_export.js [--days N] [--dry]"); if (_g.exit !== null) process.exit(_g.exit);
  const args = process.argv.slice(2);
  const HAS = n => args.indexOf(n) >= 0;
  const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
  try {
    const index = loadIndex(DATA);
    const days = gi("--days", DEFAULT_DAYS);
    if (!index.length) { console.log("[export] history/ 无可用存档，未写文件"); process.exit(0); }
    if (HAS("--dry")) {
      const recent = H.recent(index, days);
      console.log("[export] DRY：可用 " + index.length + " 日 → 将导出最近 " + recent.length + " 日（" +
        recent[0].date + "~" + recent[recent.length - 1].date + "），约 " + Math.round(buildText(index, days).length / 1024) + " KB");
      process.exit(0);
    }
    const r = write(index, days, DIR);
    console.log("[export] 已写出 " + r.path + "：" + r.days + " 日（" + r.dates[0] + "~" + r.dates[r.dates.length - 1] + "），约 " + Math.round(r.bytes / 1024) + " KB");
  } catch (e) { console.error("[export] 异常:", e.message); process.exit(1); }
}
