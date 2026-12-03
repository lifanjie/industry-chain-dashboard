/* =============================================================================
 * market_clock.js — 轮询节拍 / 相位 / 页头时间文案的**唯一实现**（★ 2026-11-28）
 *
 * 为什么单列一份（实测）：竞价页早就有「时间感知刷新」，而 /limitup 与 /lhb 共用的
 *   `lhb_app.js` 只有一句 `setInterval(…, 60000)` ⇒ **周六 19:12 仍每 60 秒拉一次 `/api/lhb`**
 *   （单次响应 475–530KB，服务端 60s 缓存几乎每次都要重建），页头还写着「更新 19:13:08 · 60s 自动刷新」，
 *   看起来像实时数据（数据日其实是 11-27）。这里把相位判定收成一份纯函数，三页共用。
 *
 * 口径（**本机钟点**，不猜节假日）：
 *   · 周末：0（不轮询；页面首屏仍会取一次）
 *   · auction：09:15–09:25 快 15s；09:25–11:30 / 13:00–15:00 慢 60s；盘前 / 午休 / 收盘后 0
 *   · limitup / lhb：09:15–15:05 每 60s；15:05–18:30 每 5 分钟（**等 18:00 龙虎榜发布**）；其余 0
 *   ⚠ 法定节假日按工作日处理（客户端没有权威日历）：届时服务端走 `data/lhb/` 存档，成本小，
 *     且页头显示「数据日 YYYY-MM-DD」以免误读 —— 这条已知边界写进 roadmap。
 *
 * 本文件不发请求、不写存储、不产生任何买卖信号。
 * ==========================================================================*/
"use strict";

function mc2(n) { return n < 10 ? "0" + n : String(n); }
function mcHM(d) { return d.getHours() * 60 + d.getMinutes(); }
function mcWeekend(d) { return d.getDay() === 0 || d.getDay() === 6; }

/** 轮询间隔（毫秒；0 = 不该自己轮询，只在首屏 / 手动刷新 / 切回标签页时取）。纯函数，now 可注入。
 *  ★ 2026-12-01 新增 `dashboard` 档（第三个参数 = 用户在工具栏选的节拍）：产业链看板此前是裸
 *  `setInterval(refresh, freq)`，**休市也不停**（实测 04:35 仍每 15 秒打一次 `/api/ulist`）⇒ 上线前
 *  一个自开标签页一天就打 5,760 次上游请求，正是东财限流要止损的那类。盘中仍用用户选的节拍。 */
function mcPollMs(kind, now, freqMs) {
  var d = now || new Date();
  if (mcWeekend(d)) return 0;
  var hm = mcHM(d);
  if (kind === "dashboard") {
    if (hm < 9 * 60 + 15 || (hm >= 11 * 60 + 30 && hm < 13 * 60) || hm >= 18 * 60 + 30) return 0;
    if (hm < 15 * 60 + 5) return (freqMs > 0 ? freqMs : 15000);
    return 300000;   /* 收盘后 15:05–18:30：5 分钟慢刷（收盘链产物陆续落地） */
  }
  if (kind === "auction") {
    if (hm < 9 * 60 + 15 || hm >= 15 * 60) return 0;
    if (hm <= 10 * 60) return 15000;   /* ★ 2026-12-03：09:15–10:00 全程 15s（定盘 + 开盘半小时的打板/接力窗口）；10:01 起回 60s */
    if (hm >= 14 * 60 + 30) return 15000;   /* ★ 2026-12-03：尾盘 14:30–15:00 也是打板/炸板决策窗口，60s 太慢 */
    if (hm >= 11 * 60 + 30 && hm < 13 * 60) return 0;
    return 60000;
  }
  if (hm >= 9 * 60 + 15 && hm < 15 * 60 + 5) return 60000;
  if (hm >= 15 * 60 + 5 && hm < 18 * 60) return 300000;
  if (hm >= 18 * 60 && hm < 19 * 60 + 30) return 60000;   /* ★ 2026-12-03：龙虎榜 18:05 定版 —— 18:00–19:30 每 60s，让游资/胜率榜尽快落地 */
  return 0;
}

/** 相位：session（盘中/竞价）/ after（已收盘、等龙虎榜）/ pre（未开盘）/ closed（休市或深夜）。 */
function mcPhase(kind, now) {
  var d = now || new Date();
  if (mcWeekend(d)) return "closed";
  var hm = mcHM(d);
  if (kind === "auction") {
    if (hm < 9 * 60 + 15) return "pre";
    return hm < 15 * 60 ? "session" : "after";
  }
  if (hm < 9 * 60 + 15) return "pre";
  if (hm < 15 * 60 + 5) return "session";
  return hm < 18 * 60 + 30 ? "after" : "closed";
}

/** 页头时间文案：会话内写「更新」，其余写「上次刷新」+ 当前节拍（不把休市写成"实时"）。 */
function mcStatusText(now, day, cached) {
  var d = now || new Date(), p = mcPhase("limitup", d);
  var t = mc2(d.getHours()) + ":" + mc2(d.getMinutes()) + ":" + mc2(d.getSeconds());
  var head = "数据日 " + (day || "—");
  if (p === "session") return head + " · 更新 " + t + " · 60s 自动刷新" + (cached ? "（缓存）" : "");
  if (p === "after") return head + " · 上次刷新 " + t + " · 已收盘，5 分钟慢刷（等龙虎榜发布）" + (cached ? "（缓存）" : "");
  if (p === "pre") return head + " · 上次刷新 " + t + " · 未开盘（手动刷新）";
  return head + " · 上次刷新 " + t + " · 休市（手动刷新）";
}

/** 自调度：按 mcPollMs 决定是否调用 fn；间隔为 0 时每 60s 只复查相位（不发请求）。返回 stop()。
 *  ★ 2026-12-01：页面隐藏时**不调用 fn**（但保持相位复查）；回到前台**立刻补一次**，不必等下一个节拍。 */
function mcStart(kind, fn, freqMs) {
  var t = null, stopped = false, hidden = function () { return !!(typeof document !== "undefined" && document.hidden); };
  function tick() {
    t = null;
    if (stopped) return;
    var iv = mcPollMs(kind, new Date(), freqMs);
    if (iv > 0 && !hidden()) { try { fn(); } catch (e) { /* 单次失败不打断节拍 */ } }
    t = setTimeout(tick, iv > 0 ? iv : 60000);
  }
  function onVis() { if (stopped || hidden()) return; if (t) { clearTimeout(t); t = null; } tick(); }
  if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", onVis);
  var first = mcPollMs(kind, new Date(), freqMs);
  t = setTimeout(tick, first > 0 ? first : 60000);
  return function stop() { stopped = true; if (t) clearTimeout(t); if (typeof document !== "undefined" && document.removeEventListener) document.removeEventListener("visibilitychange", onVis); };
}

window.MarketClock = { pollMs: mcPollMs, phase: mcPhase, statusText: mcStatusText, start: mcStart, ttlParam: mcTtlParam };
/** 缓存 TTL 查询串（唯一实现）：与 pollMs **同源** —— 节拍 15s 就带 ttl=15000、60s 就带 60000；0（休市）不带。
 *  为什么要有它：2026-12-03 前页面只在 09:15–10:00 带 ttl，10:00 后 60s 轮询却吃 5 分钟缓存 ⇒ 界面"N 秒前"是假的。 */
function mcTtlParam(kind, now) { var iv = mcPollMs(kind, now); return iv > 0 ? ("&ttl=" + iv) : ""; }
