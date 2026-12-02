/* =============================================================================
 * auction_marks_sched.js — 竞价轨迹产物的**调度器**（★ 2026-12-03）
 *
 * 为什么单独一个文件：`auction_marks.js` 已到行数棘轮（190/190），而调度逻辑要同时做两件事：
 *   ① **09:15–09:25 的「进行中」快照**：09:16/18/20/22/24 各一次，让竞价窗口内就有当日轨迹；
 *   ② **≥09:26 的最终快照**：竞价结束后的完整轨迹（照旧归档、照旧一天一次）。
 *   `auction_marks.refresh` 仍是**唯一**取数与写盘实现（这里只注入调用，不复制口径）。
 *
 * 纪律：
 *   · 交易日必须**明确**（closedDay === false）才做；判不了/休市 ⇒ 不做。
 *   · 每次进行中快照前查**付费预算余量**（ashare 每日闸），余量不足就跳过并记日志（不静默超支）；
 *     最终快照不因余量不足被跳过之后的重试逻辑影响 —— 它照旧按 1 分钟粒度重试。
 *   · `AUCTION_INTRADAY_OFF=1` 一键退回「只在 09:26 取一次」；`AUCTION_INTRADAY_MINUTES="9:16,9:20"` 覆盖时点。
 * ==========================================================================*/
"use strict";
const DK = require("../shared/day_key.js");
const TD = require("../shared/trading_days.js");
const AS = require("../fetch/ashare_source.js");

const DEFAULT_MINUTES = [9 * 60 + 16, 9 * 60 + 18, 9 * 60 + 20, 9 * 60 + 22, 9 * 60 + 24];

/** 解析时点列表（纯函数）：只接受 09:15–09:24 之间的合法 "H:MM"，其余丢弃。 */
function minutesOf(env) {
  const raw = (env || process.env).AUCTION_INTRADAY_MINUTES;
  if (raw == null || raw === "") return DEFAULT_MINUTES.slice();
  return String(raw).split(",").map(function (x) {
    const p = String(x).trim().split(":");
    const h = parseInt(p[0], 10), m = parseInt(p[1], 10);
    if (!isFinite(h) || !isFinite(m) || m < 0 || m > 59) return null;
    const hm = h * 60 + m;
    return (hm >= 9 * 60 + 15 && hm < 9 * 60 + 25) ? hm : null;
  }).filter(function (x) { return x != null; });
}

/** 「进行中」该不该抓（纯函数）：交易日 + 到点 + 这一分钟没抓过。 */
function dueIntraday(now, o) {
  const c = o || {}, d = now || new Date();
  if (typeof c.closedDay !== "function" || c.closedDay(d) !== false) return null;
  const hm = d.getHours() * 60 + d.getMinutes();
  const list = c.minutes || DEFAULT_MINUTES;
  if (list.indexOf(hm) < 0) return null;
  if (c.done && c.done[hm]) return null;
  const hh = String(Math.floor(hm / 60)).padStart(2, "0"), mm = String(hm % 60).padStart(2, "0");
  return { minute: hm, captureAt: hh + ":" + mm };
}

/** 预算余量够不够抓 n 只（纯函数 + 读台账；闸关 max<=0 ⇒ 放行）。 */
function headroomOk(n, env) {
  const max = AS.maxPerDayOf(env);
  if (!(max > 0)) return { ok: true, left: null };
  const u = AS.readUsage(AS.usageFile(env));
  if (u === null) return { ok: false, reason: "预算台账读不出来 ⇒ 跳过进行中快照（fail-closed）" };
  const left = max - u.used;
  return left >= n ? { ok: true, left: left } : { ok: false, reason: "余量 " + left + " < 候选 " + n + "（闸 " + max + "/日，已用 " + u.used + "）" };
}

/** 交易日判定（与 auction_marks.refresh 同一纪律：判不了返回 null ⇒ 不做）。 */
function closedDayOf(dir) {
  return function (d) {
    const st = TD.dayStateOf(d, dir).state;
    return st === "holiday" || st === "weekend" ? true : (st === "trading" ? false : null);
  };
}

/** 启动调度：返回 interval（server.js 只存引用，不关心内部）。 */
function start(dir, log, deps) {
  const lg = log || console.log, D = deps || {};
  if (process.env.AUCTION_MARKS_OFF === "1") { lg("[auction-marks] AUCTION_MARKS_OFF=1，候选竞价轨迹关闭"); return null; }
  if (process.env.AUCTION_INTRADAY_OFF === "1") {
    lg("[auction-marks] AUCTION_INTRADAY_OFF=1：竞价窗口内不抓「进行中」快照（只在 ≥09:26 取完整轨迹）");
  }
  const minutes = process.env.AUCTION_INTRADAY_OFF === "1" ? [] : minutesOf(process.env);
  const done = {};                       /* { "576": true } 当天已抓过的分钟 */
  let day = null;
  const tick = async function () {
    const now = new Date();
    const today = DK.ymdLocal(now);
    if (day !== today) { day = today; for (const k of Object.keys(done)) delete done[k]; }
    const closedDay = closedDayOf(dir);
    const di = dueIntraday(now, { closedDay: closedDay, minutes: minutes, done: done });
    try {
      if (di) {
        done[di.minute] = true;          /* 先占位：抓失败也不在同一分钟重复花钱 */
        let n = 0;
        try { n = (D.candidates ? D.candidates(dir).codes.length : 0); } catch (e) { n = 0; }
        const hm = headroomOk(n, process.env);
        if (!hm.ok) { lg("[auction-marks] 跳过 " + di.captureAt + " 进行中快照：" + hm.reason); return; }
        const r = await D.refresh(dir, { partial: true, captureAt: di.captureAt });
        lg("[auction-marks] 进行中快照 " + di.captureAt + "：" + (r && r.saved ? ("已写入 partial（" + r.n + "/" + r.requested + " 只）") : ("未写入（" + (r && r.reason || "?") + "）")));
      } else {
        const r = await D.refresh(dir, {});
        if (r && r.saved) lg("[auction-marks] 竞价轨迹已生成：" + r.path + "（候选 " + r.n + "/" + r.requested + " 只，失败 " + r.failed + "）· " + r.date);
      }
    } catch (e) { lg("[auction-marks] 调度异常：" + (e && e.message || e)); }
  };
  const iv = setInterval(tick, 60000);
  setTimeout(tick, 20000);
  lg("[auction-marks] 已启用：1 分钟 tick；交易日 09:16–09:24 抓进行中快照（" + (minutes.length ? minutes.map(function (m) { return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); }).join("/") : "关闭") + "）+ ≥09:26 取完整轨迹一次");
  return iv;
}

module.exports = { start, dueIntraday, minutesOf, headroomOk, DEFAULT_MINUTES };
