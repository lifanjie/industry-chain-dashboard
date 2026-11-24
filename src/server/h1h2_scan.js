/* h1h2_scan.js — H1/H2 购买提示扫描（定时触发，不受闸门约束）
 * ★ 2026-11-18 新增 · 参照 docs/启动前导段预注册.md + docs/底部蓄势突破预注册.md
 * 输出：data/h1h2_alerts.json + alerts_delivery webhook
 * 触发：boot_timers.js 注册 14:50（盘中）+ 16:00（盘后）
 * ⚠ 纯观察提示，非买入信号；H1/H2 均无已验证超额
 */
"use strict";

const fs = require("fs");
const path = require("path");
const DATA = require("../../data_root.js").DATA;
const FR = require("../shared/fresh_require.js");

// ── H1 参数（docs/启动前导段预注册.md §1）────────────────────────────
const H1 = {
  posMax: 35, r20Max: 0, vrMin: 1.01, shadowPct: 1.5,
  shadowVrThreshold: 1.3, flowMin: 0, gradeOk: ["A", "B"], amtMin: 0.8,
};

// ── H2 参数（docs/底部蓄势突破预注册.md §1）──────────────────────────
const H2 = {
  accumN: 5, accumVrMax: 0.8, accumMinDays: 4, accumAmpMax: 8, accumChgMax: 7,
  breakVrMin: 1.5, breakShadowMax: 2, flowMin: 0, gradeOk: ["A", "B"], amtMin: 0.8,
};

// ── 蓝筹名单（简化版：市值≥2000亿视为蓝筹）──────────────────────────
const BLUE_CAP_YI = 2000;

/** H1 单只判定 */
function h1Check(r, m, bars, ma60) {
  if (!m || !bars || bars.length < 21) return null;
  const n = bars.length;
  const ma20 = bars.slice(n - 20).reduce((a, x) => a + x, 0) / 20;
  if (!(bars[n - 1] > ma20)) return null; // 站上MA20
  const pos = r.pos;
  if (pos == null || pos > H1.posMax) return null;
  if (ma60 != null && m.price >= ma60) return null;
  const r20 = (bars[n - 1] / bars[n - 21] - 1) * 100;
  if (r20 >= H1.r20Max) return null;
  if (r.volRatio == null || r.volRatio <= H1.vrMin) return null;
  const sh = m.prevClose > 0 ? ((m.high - Math.max(m.open, m.price)) / m.prevClose) * 100 : 0;
  if (sh > H1.shadowPct) return null;
  if (sh > 2.0 && r.volRatio >= H1.shadowVrThreshold) return null; // 放量长上影剔除
  if (m.mainFlow == null || m.mainFlow <= H1.flowMin) return null;
  if (!H1.gradeOk.includes(r.grade)) return null;
  if (r.amountYi < H1.amtMin) return null;
  if (m.mcap / 1e8 >= BLUE_CAP_YI) return null;
  const dev60 = ma60 > 0 ? ((m.price / ma60) - 1) * 100 : null;
  const shadowNote = (sh > 0 && r.volRatio < H1.shadowVrThreshold) ? "试盘" : "";
  return { model: "H1", code: r.code, name: m.name, chg: m.chg, vr: +r.volRatio.toFixed(2), sh: +sh.toFixed(2), flow: +(m.mainFlow / 1e8).toFixed(2), grade: r.grade, amt: r.amountYi, pos: +pos.toFixed(1), r20: +r20.toFixed(1), dev60: dev60 == null ? null : +dev60.toFixed(1), shadowNote: shadowNote, limit: r.limitHint, stop: r.stopPrice };
}

/** H2 单只判定（需要多日K线，由调用方传入） */
function h2Check(r, m, klines, mainFlow) {
  if (!m || !klines || klines.length < H2.accumN + 2) return null;
  const n = klines.length;
  const today = klines[n - 1];
  // 突破日条件
  const prevClose = klines[n - 2].close;
  const chg = prevClose > 0 ? ((today.close / prevClose) - 1) * 100 : 0;
  if (chg <= 0) return null;
  const prev5Vol = klines.slice(n - 6, n - 1).map(k => k.volume);
  const avgPrev5 = prev5Vol.reduce((a, x) => a + x, 0) / prev5Vol.length;
  const vr = avgPrev5 > 0 ? today.volume / avgPrev5 : null;
  if (vr == null || vr < H2.breakVrMin) return null;
  const sh = prevClose > 0 ? ((today.high - Math.max(today.open, today.close)) / prevClose) * 100 : 0;
  if (sh > H2.breakShadowMax) return null;
  const prevHigh = Math.max(...klines.slice(n - H2.accumN - 1, n - 1).map(k => k.high));
  if (today.close <= prevHigh) return null;
  if (mainFlow == null || mainFlow <= H2.flowMin) return null;
  if (!H2.gradeOk.includes(r.grade)) return null;
  if (r.amountYi < H2.amtMin) return null;
  if (m.mcap / 1e8 >= BLUE_CAP_YI) return null;
  // 蓄势期条件
  const accSlice = klines.slice(n - H2.accumN - 1, n - 1);
  const accVols = accSlice.map(k => k.volume);
  let lowVrCount = 0;
  for (let i = 0; i < accVols.length; i++) {
    const pStart = Math.max(0, i - 5);
    const pVols = accVols.slice(pStart, i);
    if (pVols.length === 0) continue;
    const avg = pVols.reduce((a, x) => a + x, 0) / pVols.length;
    const avr = avg > 0 ? accVols[i] / avg : null;
    if (avr != null && avr < H2.accumVrMax) lowVrCount++;
  }
  if (lowVrCount < H2.accumMinDays) return null;
  const accHighs = accSlice.map(k => k.high);
  const accLows = accSlice.map(k => k.low);
  const baseClose = klines[n - H2.accumN - 2] ? klines[n - H2.accumN - 2].close : accSlice[0].open;
  const amp = baseClose > 0 ? ((Math.max(...accHighs) - Math.min(...accLows)) / baseClose) * 100 : 999;
  if (amp > H2.accumAmpMax) return null;
  let maxAbsChg = 0;
  for (let i = 1; i < accSlice.length; i++) {
    const pc = accSlice[i - 1].close;
    if (pc > 0) maxAbsChg = Math.max(maxAbsChg, Math.abs((accSlice[i].close / pc - 1) * 100));
  }
  if (maxAbsChg >= H2.accumChgMax) return null;
  return { model: "H2", code: r.code, name: m.name, chg: +chg.toFixed(1), vr: +vr.toFixed(2), sh: +sh.toFixed(2), flow: +(mainFlow / 1e8).toFixed(2), grade: r.grade, amt: r.amountYi, accLowVr: lowVrCount, accAmp: +amp.toFixed(1), limit: r.limitHint, stop: r.stopPrice };
}

/** 主扫描入口 */
function scan(opts) {
  const log = (opts && opts.log) || console.log;
  const tag = (opts && opts.tag) || "manual";
  log("[h1h2] 开始扫描 tag=" + tag);

  let pool, market, charData, dailyBars;
  /* ★ 2026-11-25：这两件都是**会被重写的产物**（leftside_watch 每次收盘链重算、market_latest 每次快照刷新），
   *   必须走 `FR.freshRequire` —— 裸 require 会被进程缓存住（实测：16:00 那次扫描读的是 11-23 的缓存池子，
   *   恒「扫描 2082 只 / 命中 0」，而按当日数据复算有 1 只 H1）。 */
  try { pool = FR.freshRequire(path.join(DATA, "leftside_watch.json")).pool; } catch (e) { log("[h1h2] leftside_watch.json 不可读：" + e.message); return { ok: false, error: e.message }; }
  try { market = FR.freshRequire(path.join(DATA, "market_latest.json")).stocks; } catch (e) { log("[h1h2] market_latest.json 不可读：" + e.message); return { ok: false, error: e.message }; }
  try { charData = FR.freshRequire(path.join(DATA, "character_data.js")); } catch (e) { /* 可选 */ }
  try { dailyBars = FR.freshRequire(path.join(DATA, "daily_bars.js")).DAILY_BARS; } catch (e) { log("[h1h2] daily_bars.js 不可读：" + e.message); return { ok: false, error: e.message }; }
  // ★ H2 需要 OHLC：从 daily_bars_long.js 读取（640根含 o/h/l）
  let dailyBarsLong = null;
  try { dailyBarsLong = FR.freshRequire(path.join(DATA, "daily_bars_long.js")).DAILY_BARS_LONG; } catch (e) { log("[h1h2] daily_bars_long.js 不可读（H2 将跳过）：" + e.message); }

  const results = [];
  let scanned = 0, h2Skipped = 0;
  for (const r of pool) {
    if (r.stale || /ST|退/.test(r.name)) continue;
    scanned++;
    const m = market[r.code];
    if (!m) continue;
    const bars = dailyBars[r.code] && dailyBars[r.code].c;
    // MA60
    let ma60 = null;
    if (bars && bars.length >= 60) { ma60 = bars.slice(-60).reduce((a, x) => a + x, 0) / 60; }
    // H1
    const h1 = h1Check(r, m, bars, ma60);
    if (h1) results.push(h1);
    // H2：需要 OHLC 序列
    if (dailyBarsLong) {
      const lb = dailyBarsLong[r.code];
      if (lb && lb.o && lb.h && lb.l && lb.c && lb.v && lb.c.length >= H2.accumN + 2) {
        const n = lb.c.length;
        // 构造 klines 数组供 h2Check 使用
        const klines = [];
        for (let i = Math.max(0, n - 30); i < n; i++) {
          klines.push({ open: lb.o[i], high: lb.h[i], low: lb.l[i], close: lb.c[i], volume: lb.v[i] });
        }
        const h2 = h2Check(r, m, klines, m.mainFlow);
        if (h2) results.push(h2);
      } else { h2Skipped++; }
    }
  }
  if (dailyBarsLong) log("[h1h2] H2 扫描完成（" + h2Skipped + " 只缺OHLC跳过）");
  else log("[h1h2] H2 跳过（daily_bars_long.js 不可用）");

  // 按 model + s30 降序
  results.sort((a, b) => {
    if (a.model !== b.model) return a.model < b.model ? -1 : 1;
    const sa = (charData && charData[a.code]) ? charData[a.code].s30 || 0 : 0;
    const sb = (charData && charData[b.code]) ? charData[b.code].s30 || 0 : 0;
    return sb - sa;
  });

  const ts = new Date().toISOString();
  const output = { gen: ts, tag: tag, scanned: scanned, count: results.length, results: results };

  // 写文件
  const outFile = path.join(DATA, "h1h2_alerts.json");
  try { fs.writeFileSync(outFile, JSON.stringify(output, null, 2), "utf8"); log("[h1h2] 写入 " + outFile + " (" + results.length + " 条)"); } catch (e) { log("[h1h2] 写入失败：" + e.message); }

  // Webhook
  if (results.length > 0) {
    try {
      const delivery = require("./alerts_delivery.js");
      const items = results.map(r => ({
        code: r.code, name: r.name,
        label: r.model + " " + (r.model === "H1" ? "启动前导段" : "蓄势突破"),
        msg: r.model === "H1"
          ? "涨" + r.chg + "% · 区间位" + r.pos + "% · 距MA60" + (r.dev60 == null ? "—" : r.dev60 + "%") + " · 量比" + r.vr + " · 主力+" + r.flow + "亿 · 上影" + r.sh + "%" + (r.shadowNote ? "(" + r.shadowNote + ")" : "") + " · " + r.grade + " " + r.amt + "亿"
          : "涨" + r.chg + "% · 量比" + r.vr + " · 主力+" + r.flow + "亿 · 蓄势" + r.accLowVr + "天缩量 · 振幅" + r.accAmp + "% · " + r.grade + " " + r.amt + "亿",
      }));
      delivery.postWebhook(items, DATA).then(res => {
        log("[h1h2] webhook " + (res.ok ? "✓" : "✗ " + (res.error || res.skipped || JSON.stringify(res))));
      }).catch(e => log("[h1h2] webhook 异常：" + e.message));
    } catch (e) { log("[h1h2] alerts_delivery 不可用：" + e.message); }
  } else {
    log("[h1h2] 无命中，不推送 webhook");
  }

  log("[h1h2] 完成：扫描 " + scanned + " 只，命中 " + results.length + " 只");
  return { ok: true, ...output };
}

module.exports = { scan: scan, h1Check: h1Check, h2Check: h2Check };

// CLI 入口
if (require.main === module) {
  const tag = process.argv.find(a => a.startsWith("--tag="));
  scan({ log: console.log, tag: tag ? tag.split("=")[1] : "cli" });
}
