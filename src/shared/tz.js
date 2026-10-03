/* =============================================================================
 * tz.js — 统一的时间戳工具（带时区偏移，避免"本地时间被当成 UTC"）
 *
 * 为什么需要：
 *   各个生成器原先用 `new Date().toISOString().slice(0,19)` 写 `gen` 字段 —— 那是 **UTC 时间，
 *   却不带 Z 后缀**。读取端（snapshot_health.parseTs）只能按"无后缀 = 本地时间"解释，
 *   于是同一条时间戳两个模块理解相差 8 小时（实测：被判成"480 分钟前"，
 *   "日线缓存 N 天未更新"可能整体差一天）。
 *
 * 约定：本项目所有时间戳一律写成带偏移的 ISO（`2026-09-15T19:46:51+08:00`）。
 *   它既能被 Date.parse 正确解析，也保留了"这是本地时间"的信息。
 * ==========================================================================*/
"use strict";

/* 带时区偏移的 ISO 时间戳（秒级）：2026-09-15T19:46:51+08:00 */
function isoLocal(d) {
  const t = d ? new Date(d) : new Date();
  const pad = n => String(n).padStart(2, "0");
  const off = -t.getTimezoneOffset();                 // 东八区为 +480
  const sign = off >= 0 ? "+" : "-";
  const oh = pad(Math.floor(Math.abs(off) / 60));
  const om = pad(Math.abs(off) % 60);
  return t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate()) +
    "T" + pad(t.getHours()) + ":" + pad(t.getMinutes()) + ":" + pad(t.getSeconds()) + sign + oh + ":" + om;
}
/* 日期部分：2026-09-15（本地）—— 归一到"日期键"的实现住在 `day_key.js`（唯一实现，见其文件头） */
function ymdLocal(d) {
  return require("./day_key.js").ymdLocal(d);
}
function ymdCompact(d) {
  return require("./day_key.js").ymdCompact(d);
}

module.exports = { isoLocal, ymdLocal, ymdCompact };

if (require.main === module) {
  console.log("isoLocal():", isoLocal());
  console.log("ymdLocal():", ymdLocal());
  console.log("Date.parse 回解:", new Date(isoLocal()).toISOString());
}
