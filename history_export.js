#!/usr/bin/env node
/* =============================================================================
 * history_export.js — 多日对比数据包生成器（history_recent.js）
 *
 * 为什么单独拆一个模块：
 *   看板「多日对比」要读最近 N 日快照，但 history/ 是每日一个文件（8 个文件 ≈ 8 次请求）。
 *   这里把它们压成一个按需加载的静态包（每行数组，字段顺序固定），前端只请求 1 个文件。
 *   server.js 在**收盘后**自动调用 refresh()，保证看板拿到的不是几天前的手工导出。
 *
 * 输出：history_recent.js
 *   const HISTORY_RECENT = [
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
const H = require("./history_core.js");

const DIR = __dirname;
const OUT_NAME = "history_recent.js";
const DEFAULT_DAYS = 20;

/* 读 history/ 下所有存档 → history_core 索引 */
function loadIndex(dir) {
  const hist = path.join(dir || DIR, "history");
  if (!fs.existsSync(hist)) return [];
  const files = fs.readdirSync(hist).filter(f => /^\d{8}\.json$/.test(f)).sort();
  const snaps = files.map(f => {
    const o = JSON.parse(fs.readFileSync(path.join(hist, f), "utf8"));
    if (!o.date) o.date = f.replace(/\.json$/, "");
    return o;
  });
  return H.buildIndex(snaps);
}

/* 把索引压成包文本（rows 用数组而非对象，省 60% 体积） */
function buildText(index, days) {
  const recent = H.recent(index, days || DEFAULT_DAYS);
  const lines = recent.map(d => {
    const rows = Object.keys(d.byCode).map(c => {
      const r = d.byCode[c];
      return `"${c}":[${JSON.stringify(r.name)},${r.price == null ? "null" : r.price},${r.chg == null ? "null" : r.chg},` +
        `${r.mainFlow == null ? "null" : r.mainFlow},${r.mainPct == null ? "null" : r.mainPct},` +
        `${r.amount == null ? "null" : Math.round(r.amount)},${r.bf}]`;
    });
    return `  {date:"${d.date}",count:${d.count},invalid:${d.invalid},partial:${d.partial},backfilled:${d.backfilled},rows:{` + rows.join(",") + "}}";
  });
  return "/* history_recent.js — 最近 " + recent.length + " 日快照（由 history_export.js 于 " + new Date().toISOString().slice(0, 19) + " 生成）\n" +
    " * 每行数组字段顺序：[name, price, chg, mainFlow(元), mainPct(%), amount(元), bf(=1 表示历史回填行，无 turnover/pe/mcap)]\n" +
    " * 消费方：看板「多日对比」（懒加载）；判定口径在 history_core.js（partial / 无效行 / 覆盖守卫）\n" +
    " * 不要放进 sw.js 壳缓存：它每天变，走 network-first 的 DATA_FILES 名单 */\n" +
    "const HISTORY_RECENT = [\n" + lines.join(",\n") + "\n];\n" +
    "if (typeof window !== \"undefined\") window.HISTORY_RECENT = HISTORY_RECENT;\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { HISTORY_RECENT: HISTORY_RECENT };\n";
}

/* 写出（返回 { saved, path, days, bytes, dates } ） */
function write(index, days, dir) {
  const recent = H.recent(index, days || DEFAULT_DAYS);
  if (!recent.length) return { saved: false, reason: "no-history" };
  const outPath = path.join(dir || DIR, OUT_NAME);
  fs.writeFileSync(outPath, buildText(index, days), "utf8");
  return { saved: true, path: outPath, days: recent.length, bytes: fs.statSync(outPath).size, dates: recent.map(d => d.date) };
}

/* 当天是否已生成（读文件头 gen，避免服务重启后重复生成） */
function isFreshToday(dir, outName) {
  try {
    const head = fs.readFileSync(path.join(dir || DIR, outName || OUT_NAME), "utf8").slice(0, 400);
    const m = head.match(/于\s*(\d{4}-\d{2}-\d{2})/);
    return !!m && m[1] === new Date().toISOString().slice(0, 10);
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
  const args = process.argv.slice(2);
  const HAS = n => args.indexOf(n) >= 0;
  const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
  try {
    const index = loadIndex(DIR);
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
