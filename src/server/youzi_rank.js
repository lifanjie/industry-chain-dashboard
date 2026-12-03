/* =============================================================================
 * youzi_rank.js — 游资日榜的**存档生成器**（★ 2026-12-03）
 *
 * 为什么要有它：`lhb_rank.fetchDay` 只在内存里热 10 分钟；复盘/跨机/远程要的是一份**落盘**的日档。
 *   `data/youzi/YYYYMMDD.json` 就是那份档：活跃席位 / 高胜率席位 / 高胜率买入 三块 + 取数时刻 + 错误。
 *
 * 两条写入口径（都走 `data_root.DATA`，原子写）：
 *   ① `refresh(dir)`   —— CLI / 手动补档：取数 → 写文件（已存在则跳过，`--force` 才覆盖）；
 *   ② `saveIfMissing(dir, day, rank)` —— 服务端 `/api/lhb` 命中当日定版数据时**顺手**落档（已存在直接返回）；
 *      ⚠ 不放在收盘链里：链在 15:05 跑，而龙虎榜 18:05 才定版（`day_cache.LHB_FINAL_MIN`）——
 *        放链里永远只能抓到半成品。
 *
 * 用法：
 *   node src/server/youzi_rank.js --day=YYYY-MM-DD [--write] [--force] [--json]
 * 判据：node test/test_lhb_youzi.js（注入假 call / 临时目录）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const LhbRank = require("../fetch/lhb_rank.js");

const DIR = "youzi";
const fileOf = (dir, day) => path.join(dir, DIR, String(day).replace(/-/g, "") + ".json");

/** 原子写：先写 .tmp 再 rename（与仓里其它产物同纪律）。 */
function writeAtomic(p, obj) {
  const tmp = p + ".tmp";
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, p);
}

/** 读某天存档：缺失/坏 ⇒ {missing:true, why}（「还没有」不是错误）。 */
function read(dir, day) {
  try { return JSON.parse(fs.readFileSync(fileOf(dir, day), "utf8")); }
  catch (e) { return { missing: true, why: e.message }; }
}

/** 已有一份**同一天**的档 ⇒ 不再写（幂等；坏档视为缺）。 */
function has(dir, day) {
  const j = read(dir, day);
  return !!(j && !j.missing && j.day === day);
}

/** 只落盘、不取数（服务端 attach 顺手调用；失败不抛）。 */
function saveIfMissing(dir, day, rank) {
  try {
    if (!rank || !rank.ok || !day) return { saved: false, reason: "无可存的榜单" };
    if (has(dir, day)) return { saved: false, reason: "当天已有存档" };
    writeAtomic(fileOf(dir, day), { day: day, fetchedAt: rank.fetchedAt || Date.now(), active: rank.active || [], winSeats: rank.winSeats || [], winBuys: rank.winBuys || [], errors: rank.errors || [] });
    return { saved: true, path: fileOf(dir, day) };
  } catch (e) { return { saved: false, reason: String((e && e.message) || e) }; }
}

/** 取数 + 落盘（CLI 主路径）。`o.force` 覆盖已有档。 */
async function refresh(dir, o) {
  const opts = o || {};
  const day = opts.day || new Date().toISOString().slice(0, 10);
  if (!opts.force && has(dir, day)) return { saved: false, reason: "当天已有存档（--force 才覆盖）", day: day };
  const rank = await LhbRank.fetchDay(day, { call: opts.call, callOpts: opts.callOpts, force: true });
  if (!rank.ok) return { saved: false, reason: "取数未成功：" + (rank.errors || []).map(e => e.type + ":" + e.reason).join("；"), day: day };
  writeAtomic(fileOf(dir, day), { day: day, fetchedAt: rank.fetchedAt, active: rank.active, winSeats: rank.winSeats, winBuys: rank.winBuys, errors: rank.errors });
  return { saved: true, path: fileOf(dir, day), day: day, active: rank.active.length, winSeats: rank.winSeats.length, winBuys: rank.winBuys.length };
}

/* ---------- CLI ---------- */
if (require.main === module) {
  const KNOWN = ["--day", "--write", "--force", "--json", "--help", "-h"];
  const g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/youzi_rank.js --day=YYYY-MM-DD [--write] [--force] [--json]（不带 --write 只打印）");
  if (g.exit !== null) process.exit(g.exit);
  const args = process.argv.slice(2);
  const dayArg = (args.find(a => a.indexOf("--day=") === 0) || "").slice(6) || new Date().toISOString().slice(0, 10);
  const DATA = require("../../data_root.js").DATA;
  (async () => {
    const r = await LhbRank.fetchDay(dayArg, { force: true });
    const summary = { day: dayArg, ok: r.ok, active: r.active.length, winSeats: r.winSeats.length, winBuys: r.winBuys.length, errors: r.errors, fetchedAt: new Date(r.fetchedAt).toISOString() };
    if (args.indexOf("--write") >= 0) {
      const w = r.ok ? (() => { const x = saveIfMissing(DATA, dayArg, r); return x.saved ? x : (args.indexOf("--force") >= 0 ? (writeAtomic(fileOf(DATA, dayArg), { day: dayArg, fetchedAt: r.fetchedAt, active: r.active, winSeats: r.winSeats, winBuys: r.winBuys, errors: r.errors }), { saved: true, path: fileOf(DATA, dayArg) }) : x); })() : { saved: false, reason: "取数未成功" };
      summary.write = w;
    }
    console.log(JSON.stringify(summary, null, args.indexOf("--json") >= 0 ? 1 : 0));
    process.exit(r.ok ? 0 : 1);
  })().catch(e => { console.error("✗ " + ((e && e.stack) || e)); process.exit(1); });
}

module.exports = { refresh, read, has, saveIfMissing, writeAtomic, fileOf, DIR };
