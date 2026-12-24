#!/usr/bin/env node
"use strict";

/* academic_kline_sync.js — 把一批 A 股日K（最近 320 个交易日，含年初首日）预先下载保存到本地缓存（实现“历史数据先下载再高并发读”）。
 *
 * 用法：
 *   node tools/academic_kline_sync.js --codes 600519,000001 [--force] [--json]
 *   node tools/academic_kline_sync.js --codes-file codes.txt [--force] [--limit 100] [--json]
 *   node tools/academic_kline_sync.js --pool [--only-missing | --only-stale] [--force] [--limit N] [--json]
 *   node tools/academic_kline_sync.js --pool --only-stale --list [--json]     # 只列出“会被选中”的代码，不取数
 *   （codes.txt 可每行一个 6 位代码，或以逗号/空白分隔；支持带 sh/sz/bj 前缀）
 * 说明：数据来自 academic-research 8787 的 /api/v1/realtime/kline（ACADEMIC_KLINE_PRIMARY=1 对应的数据源）；
 *       缓存目录默认 <DSH_DATA_DIR|data>/academic_kline，可用 ACADEMIC_KLINE_CACHE_DIR 覆盖；
 *       缓存 TTL 默认 6 小时（ACADEMIC_KLINE_CACHE_TTL_MS）；相同缓存期内重复运行会跳过（--force 强制重取）。
 *       --pool：从 <DATA>/daily_bars.js 读取全池代码（2628 只，正则取 "6位代码":{ 的键，不 eval 数据文件）；
 *       --only-missing：只保留本地无有效缓存的代码（缓存缺失/损坏/空 rows）；
 *       --only-stale：只保留“本地无有效缓存 或 已超过 TTL”的代码（日常刷新用；TTL 由 ACADEMIC_KLINE_CACHE_TTL_MS 决定）；
 *       --list：只输出选中的代码（纯文本每行一个；--json 输出 {total, codes}），不取数、不写缓存。
 *       API Key 取 ACADEMIC_API_KEY 或 ACADEMIC_API_KEY_FILE（不打印、不落盘）；不写 data/ 除缓存外的其它文件。 */

const fs = require("fs");
const path = require("path");
const AK = require("../src/server/academic_kline.js");

const BOOL_FLAGS = ["force", "json", "help", "pool", "only-missing", "only-stale", "list"];
const KNOWN = ["codes", "codes-file", "force", "limit", "json", "help", "-h", "pool", "only-missing", "only-stale", "list"];
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") { out.h = true; continue; }
    if (a.startsWith("--")) {
      const k = a.slice(2);
      if (KNOWN.indexOf(k) < 0) { const e = new Error("未知参数：--" + k); e.exitCode = 2; throw e; }   /* ★ R63：未知参数按全仓 CLI 闸门约定退 2（test_loop_cli N248 查到）；此前退 1 */
      if (BOOL_FLAGS.indexOf(k) >= 0) { out[k] = true; continue; }
      out[k] = argv[++i];
    } else out._.push(a);
  }
  return out;
}
function help() {
  console.log("用法：node tools/academic_kline_sync.js --codes 600519,000001 | --codes-file <file> | --pool [--only-missing|--only-stale] [--list] [--force] [--limit N] [--json]");
  console.log("      预下载最近 320 个交易日日K到本地缓存（默认 <DATA>/academic_kline；ACADEMIC_KLINE_CACHE_DIR 可覆盖）；需 ACADEMIC_API_KEY 或 ACADEMIC_API_KEY_FILE。");
  console.log("      --pool 读 <DATA>/daily_bars.js 全池代码；--only-missing 只取无有效缓存的；--only-stale 只取无缓存或已过 TTL 的；--list 只列出选中代码不取数。");
}
/* 读 <DATA>/daily_bars.js 的顶层 6 位代码键（与 DAILY_BARS 键顺序一致；不 eval、不执行数据文件）。 */
function loadPoolCodes() {
  const dataRoot = require("../data_root.js").DATA;
  const file = path.join(dataRoot, "daily_bars.js");
  const src = fs.readFileSync(file, "utf8");
  const re = /"(\d{6})"\s*:\s*\{/g;
  const seen = {}; const list = []; let m;
  while ((m = re.exec(src))) { if (!seen[m[1]]) { seen[m[1]] = 1; list.push(m[1]); } }
  if (!list.length) throw new Error("未从 " + file + " 解析到任何 6 位代码键");
  return list;
}
function normalizeCodes(codes) {
  const seen = {}; const list = [];
  (codes || []).forEach((c) => {
    const s = String(c || "").trim().toLowerCase().replace(/^(sh|sz|bj)/, "");
    if (/^\d{6}$/.test(s) && !seen[s]) { seen[s] = 1; list.push(s); }
  });
  return list;
}
/* needsFetch：无有效磁盘缓存，或按 TTL 已过期（readDisk 对缺失/损坏/空 rows 返回 null → 视为需要取数）。 */
function needsFetch(code6, env, nowMs) {
  const d = AK.readDisk(AK.cacheDirOf(env), code6);
  if (!d) return true;
  const ttl = AK.ttlOf(env);
  return nowMs - d.fetchedAt >= ttl;
}
async function main(argv) {
  const args = parseArgs(argv || []);
  if (args.help || args.h) { help(); return 0; }
  let codes = [];
  if (args.codes) codes = String(args.codes).split(/[,\s]+/).filter(Boolean);
  if (args["codes-file"]) {
    const txt = fs.readFileSync(String(args["codes-file"]), "utf8");
    codes = codes.concat(txt.split(/[,\s]+/).filter(Boolean));
  }
  if (args.pool) codes = codes.concat(loadPoolCodes());
  if (!codes.length) { console.error("未提供代码（--codes / --codes-file / --pool）"); help(); return 1; }
  codes = normalizeCodes(codes);
  if (args["only-missing"]) {
    const nowMs = Date.now();
    codes = codes.filter((c) => !AK.readDisk(AK.cacheDirOf(process.env), c));
  } else if (args["only-stale"]) {
    const nowMs = Date.now();
    codes = codes.filter((c) => needsFetch(c, process.env, nowMs));
  }
  if (args.limit) { const n = parseInt(args.limit, 10); if (isFinite(n) && n > 0) codes = codes.slice(0, n); }
  if (args.list) {
    if (args.json) console.log(JSON.stringify({ total: codes.length, codes: codes }, null, 2));
    else console.log(codes.join("\n"));
    return 0;
  }
  const summary = await AK.syncCodes(codes, {
    force: Boolean(args.force), env: process.env,
    onProgress: args.json ? undefined : (p) => { if (p.done % 10 === 0 || p.done === p.total) console.log("  progress " + p.done + "/" + p.total + " synced=" + p.synced + " skipped=" + p.skipped + " failed=" + p.failed); },
  });
  if (args.json) console.log(JSON.stringify(summary, null, 2));
  else console.log("日K本地缓存同步：total=" + summary.total + " synced=" + summary.synced + " skipped=" + summary.skipped + " failed=" + summary.failed + " rows=" + summary.rows + " dir=" + summary.dir);
  return summary.failed > 0 && summary.synced === 0 && summary.skipped === 0 ? 1 : 0;
}
if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }).catch((e) => { console.error(e && e.message ? e.message : String(e)); process.exitCode = (e && e.exitCode) || 1; });   /* 未知参数 → 2；其它错误仍 1 */
module.exports = { main, parseArgs, normalizeCodes, needsFetch, loadPoolCodes };
