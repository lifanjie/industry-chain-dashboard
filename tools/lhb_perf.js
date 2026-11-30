#!/usr/bin/env node
/* =============================================================================
 * tools/lhb_perf.js — 龙虎榜/涨停板取数与传输的**只读**基准（2026-11-30 新增）
 *
 * 为什么有它：本轮的效率改动都需要"改前/改后"的同一把尺子 ——
 *   ① `/api/lhb` 的原始字节 vs gzip 字节（实测 488 KB → 98 KB）；
 *   ② 冷启一次 `Live.build()` 的耗时（并行化前后）；
 *   ③ 席位：逐股 2 请求/只 vs 按日批量 2 请求/天（实测一天 85 只 / 1008 行）。
 *
 * 纪律：只读。`Live.build({noCache:true,noSave:true})` 不落任何数据文件；
 *   席位那一段会读/写 `<数据根>/lhb/seats/` 的**缓存**（它就是被基准的对象，不是产物）。
 *
 * 用法：node tools/lhb_perf.js [--day=YYYY-MM-DD] [--stocks=3] [--json]
 * ==========================================================================*/
"use strict";
const zlib = require("zlib");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const Live = require(path.join(ROOT, "src", "fetch", "lhb_live.js"));
const SeatsDay = require(path.join(ROOT, "src", "fetch", "lhb_seats_day.js"));
const Seats = require(path.join(ROOT, "src", "fetch", "lhb_seats.js"));
/* N293：研发面入口统一过闸门（`--help` 退 0、未知标志退 2，都在**取数之前**）。 */
const KNOWN = ["--day", "--stocks", "--json", "--help", "-h"];
const _g = require(path.join(ROOT, "src", "shared", "cli_flags.js")).apply(process.argv.slice(2), KNOWN,
  "用法：node tools/lhb_perf.js [--day=YYYY-MM-DD] [--stocks=3] [--json]");
if (_g.exit !== null) process.exit(_g.exit);

const args = process.argv.slice(2);
const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
const JSONOUT = args.indexOf("--json") >= 0;
const DAY = opt("day", "");
const NSTOCK = Math.max(1, Math.min(10, parseInt(opt("stocks", "3"), 10) || 3));
const kb = n => (n / 1024).toFixed(0) + " KB";

(async () => {
  const out = { at: new Date().toISOString() };
  const t0 = Date.now();
  const j = await Live.build({ noCache: true, noSave: true, day: DAY || undefined });
  out.buildMs = Date.now() - t0;
  if (!j || !j.ok) { console.error("取数失败：" + (j && j.error || "未知")); process.exit(1); }
  out.day = j.day;
  out.zt = j.zt.rows.length; out.zb = j.zb.rows.length; out.lhb = j.lhb.rows.length;
  out.mainFlowRows = j.zt.rows.filter(r => r.mainFlow != null).length;
  const body = Buffer.from(JSON.stringify(j), "utf8");
  const tg = Date.now();
  const gz = zlib.gzipSync(body, { level: 6 });
  out.rawBytes = body.length; out.gzipBytes = gz.length; out.gzipMs = Date.now() - tg;
  out.ratio = +(gz.length / body.length).toFixed(3);

  /* 席位：按日批量一次 vs 逐股 N 只（同一份榜单日） */
  const day = j.lhb.day;
  out.seatsDay = day;
  if (day) {
    let t = Date.now();
    const sum = await SeatsDay.summary(day).catch(e => ({ ok: false, error: e.message }));
    out.bulkMs = Date.now() - t;
    out.bulkOk = !!sum.ok; out.bulkStocks = sum.stocks || 0; out.bulkRows = sum.rows || 0;
    const codes = (j.lhb.rows || []).slice(0, NSTOCK).map(r => r.code);
    t = Date.now();
    for (const c of codes) { try { await Seats.fetchSeats(day, c); } catch (e) { /* 单只失败不影响基准 */ } }
    out.perStockMs = Date.now() - t;
    out.perStockN = codes.length;
    out.perStockReq = codes.length * 2;
  }

  if (JSONOUT) { console.log(JSON.stringify(out, null, 1)); return; }
  console.log("数据日 " + out.day + " · 涨停 " + out.zt + " / 炸板 " + out.zb + " / 龙虎榜 " + out.lhb);
  console.log("冷启 build：" + out.buildMs + " ms（noSave，未落盘）· mainFlow 行 " + out.mainFlowRows + "/" + out.zt);
  console.log("payload：" + kb(out.rawBytes) + " → gzip " + kb(out.gzipBytes) + "（" + (out.ratio * 100).toFixed(0) + "%，压缩 " + out.gzipMs + " ms）");
  if (day) {
    console.log("席位批量：" + (out.bulkOk ? out.bulkStocks + " 只 / " + out.bulkRows + " 行" : "✗ 不可用") + " · " + out.bulkMs + " ms（2 个请求/天）");
    console.log("席位逐股：" + out.perStockN + " 只 / " + out.perStockReq + " 个请求 · " + out.perStockMs + " ms（按此推算 85 只需 " + (85 * 2) + " 个请求）");
  }
})().catch(e => { console.error("基准失败：" + (e && e.message || e)); process.exit(1); });
