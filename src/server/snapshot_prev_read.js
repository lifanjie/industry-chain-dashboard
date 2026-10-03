#!/usr/bin/env node
/* =============================================================================
 * snapshot_prev_read.js — 读「上一份行情快照」并**区分三态**（`market_latest.json` 的唯一读实现）
 *
 * 为什么要单独一个模块（2026-10-04 实测的静默缺口）：
 *   `snapshot_core.saveResult` 的「保护2」（用上一份快照补全本轮缺失标的）原来是
 *     `let prev = null; try { prev = JSON.parse(fs.readFileSync(p)) } catch (e) { prev = null; }`
 *   —— 它把「**上一份存在但读不出来**」（半写 / 截断 / 磁盘错误）与「本来就没有上一份」
 *   **一视同仁**。后果实测（构造 800 只的完好上一份 vs 截断的上一份，本次只抓到 5 只）：
 *     · 完好 ⇒ 合并成 **804 只**、`merged:799`、**写了 `market_prev.json` 备份**
 *     · 截断 ⇒ **只剩 5 只**、`merged:0`、**备份也没写**、且没有任何痕迹
 *   ⇒ 这正是 09-23 那次「792 只被盖成 5 只」的形态 —— 当年只修了「文件**完好**但本次不完整」
 *   那条路，**读不出来**这条路没接上。而且读不出来时连「备份上一份」也一起跳过，
 *   于是**唯一可回滚的来源**也丢了。
 *
 * 本模块把"读上一份"收口成三态，并**在损坏时当场留证**（把原文改名存证，内容还在、可人工救回）：
 *   { prev, mode }   mode ∈ "ok"（读到了） · "missing"（本来就没有） · "unreadable"（存在但读不出来）
 * 调用方据此决定：`ok` 才合并；`missing` 安静跳过；`unreadable` **必须留证并说出来**。
 *
 * ⚠ 与 `ledger_file.js` 的同一族纪律（`alerts_log.json` / `sessions.json` 损坏时"按空读 + 留证，
 *   不静默"）：那里的判据是"坏文件必须留下 `.corrupt-<ts>` 副本"。本模块沿用同一形态，
 *   因为'把坏数据当没有'会让整条链的读数变小，而变小看起来跟'本来就是这么少'一模一样。
 *
 * 判据：`node test/test_snapshot_prev_read.js`（纯函数 + 临时目录，零网络）
 * ==========================================================================*/
"use strict";
const fs = require("fs");

/* 读 `latestPath`。返回 { prev, mode, raw }（`raw` 只在 unreadable 时有用，见调用方是否要存证）。 */
function read(latestPath) {
  let raw = null;
  try { raw = fs.readFileSync(latestPath, "utf8"); }
  catch (e) { return { prev: null, mode: "missing", raw: null, err: e.message }; }
  try { return { prev: JSON.parse(raw), mode: "ok", raw: raw }; }
  catch (e) { return { prev: null, mode: "unreadable", raw: raw, err: e.message }; }
}

/* 损坏时把原文改名存证（**不删原文**——`renameSync` 才是"搬走"，失败也不阻断落盘）。
 * 返回存证路径或 null（没损坏 / 存证失败都不抛）。 */
function preserve(latestPath, raw, stamp) {
  if (raw == null) return null;
  const p = latestPath + ".corrupt-" + (stamp == null ? Date.now() : stamp);
  try { fs.writeFileSync(p, raw); return p; } catch (e) { return null; }
}

/* 一句话说明，供调用方直接印（口径只有一处，免得两个调用方各写一版措辞） */
function why(mode, count) {
  if (mode === "unreadable") return "上一份 market_latest.json **读不出来**（原文已改名存证）⇒ 本次无法合并旧数据，写入的 " + count + " 只会更少，不是「本来就这么多」";
  if (mode === "missing") return "上一份 market_latest.json 不存在（首次快照 / 已被清掉）⇒ 无法合并旧数据，写入的 " + count + " 就是本次抓到的";
  return "";
}

module.exports = { read, preserve, why };
