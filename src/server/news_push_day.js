/* =============================================================================
 * news_push_day.js — 白天把「**已经分析好的**消息面」推到生产：08:35 / 11:35 / 15:10 各一次（★ 2026-10-05；★ 2026-10-06 加 08:35）
 *
 * 为什么要它（用户点名）：语义分析（`news_agent_night.js` → `tools/news_agent_run.js`）只在
 *   **22:00 后当天一次**跑（理由见那份模块抬头：A股已收盘 + 夜盘已开 + 公告基本发完 ⇒ 当天快讯最全）
 *   ⇒ 那批分析要到**第二天 22:00 之后**才会被推到生产。白天再推两次，生产在**交易时段**就能看到它。
 *
 * 它做的事**只有一件**：在到点时把 `scripts/push_news.js` 跑一次。那个工具是**幂等 upsert**
 *   （去重键与 `ai_api.addNews` 逐字同源），推的是"本机已分析的全部条目" ⇒ 本模块**不产生任何新判断、
 *   不改任何内容**，只决定"什么时候把已有事实送到生产"。重复跑 = 重复跳过，不会写花。
 *
 * ⚠ 三条纪律：
 *   ① **推送工具不在就不启动**（生产上 `scripts/` 不进部署包 ⇒ 天然不启动；那条链只在**有仓库的本机**成立）。
 *      ⚠ 这里**故意不 `require` 那个工具**（只按路径 `execFileSync` 它）：`scripts/` 不在打包清单里，
 *      静态/动态 `require` 会被打包门禁判「未登记依赖」；而"凭据够不够"由**工具自己**判定并报出来
 *      （它是凭据解析的唯一实现，本模块不另抄一份路径 —— 抄了必漂）。
 *   ② 槽位判据是**纯函数**（`dueSlot`）：每个槽位只在它那 5 分钟窗口内命中一次，当天同槽位不重打。
 *      没到点/已做过 ⇒ **什么都不打印**（每 5 分钟刷一行会把 journal 淹掉，真正的失败就看不见了）。
 *   ③ 失败**如实报**（退出码/输出尾部各一行），绝不把"没推"说成"推过了"（凭据缺失也走这条，人看得见、可修）。
 *   开关：`NEWS_PUSH_DAY_OFF=1` 整条关。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "../..");

/* 槽位：**本机时区的钟点**（08:35 开盘前 + 11:35 早盘收盘后 + 15:10 收盘链之后各一次）。
 * 为什么是这三个点：★ 2026-10-06 用户拍板 ②「开盘前就要看到」⇒ 08:35 让**前一夜（≥09:00 分析完）的那批**
 * 在**开盘前**进生产（原先最早 11:35，等于开盘后两小时才看到）；11:35 让上午那批在午休前到生产；
 * 15:10 让当天收盘后的阅读窗口里有最新一批。**不按交易日过滤**是有意的：推送幂等且内容中性，周末/节假日推一次
 * 只是"把已有的送过去"（那天本机也会在夜里分析），多一次 POST 远比"忘了推"便宜。 */
const SLOTS = [[8 * 60 + 35, "08:35"], [11 * 60 + 35, "11:35"], [15 * 60 + 10, "15:10"]];
const WINDOW = 5;                 /* 判据窗口（分钟）= tick 间隔：一槽恰有一次 tick 落进来 */
const TICK_MS = 5 * 60000;
const dayKey = (d) => d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");

/** 现在该不该推、推哪个槽位（纯函数）。
 *  @param {Date} now @param {{lastKey?:string|null}} o
 *  @returns {{slot:string, key:string}|null} */
function dueSlot(now, o) {
  const c = o || {}, d = now || new Date();
  const mins = d.getHours() * 60 + d.getMinutes();
  for (let i = 0; i < SLOTS.length; i++) {
    if (mins < SLOTS[i][0] || mins >= SLOTS[i][0] + WINDOW) continue;
    const key = dayKey(d) + "|" + SLOTS[i][1];
    return key === (c.lastKey || null) ? null : { slot: SLOTS[i][1], key: key };
  }
  return null;
}

/** 推送工具在不在。`p` 只是给测试注入（生产上它天然不在 ⇒ 不启动）。
 *  ⚠ **不 `require` 它**：`scripts/` 不在打包清单里，require 会被打包门禁判「未登记依赖」；
 *   而本模块真正需要的只是"那个文件在执行时存在"（`execFileSync` 按路径调它）。 */
const TOOL = path.join(ROOT, "scripts", "push_news.js");
function hasTool(p) { return fs.existsSync(p || TOOL); }

/** 跑一次推送（供定时器与测试/人工用）。`opts.tool` 可注入工具路径（测试）。 */
function refresh(dir, opts) {
  const o = opts || {};
  if (!hasTool(o.tool)) return { saved: false, reason: "推送工具不在（" + (o.tool || TOOL) + "）⇒ 不推（这条链只在有仓库的本机成立）" };
  const script = o.tool || TOOL;
  const args = [script].concat(o.args || []);
  let out = "";
  try { out = execFileSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: (o.timeoutMin || 5) * 60000 }); }
  catch (e) {
    const tail = String((e && (e.stdout || e.message)) || "").trim().split("\n").filter(Boolean).slice(-2).join(" ｜ ");
    return { saved: false, error: "推送退出码 " + (e && e.status != null ? e.status : "?") + "：" + tail.slice(0, 300) };
  }
  const lines = String(out || "").trim().split("\n").filter(Boolean);
  return { saved: true, tail: lines.slice(-3).join(" ｜ ").slice(0, 400), lines: lines.length };
}

/** server.js / boot_timers.js 的挂钩：每 5 分钟看一眼，命中槽位当天各做一次。 */
function start(dir, log) {
  const lg = log || console.log;
  if (process.env.NEWS_PUSH_DAY_OFF === "1") { lg("[news-push] NEWS_PUSH_DAY_OFF=1，白天推送关闭"); return null; }
  if (!hasTool()) {
    lg("[news-push] 推送工具不在（" + TOOL + "）⇒ 白天推送**不启动**" +
      "（这条链只在**本机**成立：分析在本机，拉取在生产；生产上 scripts/ 不进包）");
    return null;
  }
  let lastKey = null;
  const tick = function () {
    const due = dueSlot(new Date(), { lastKey: lastKey });
    if (!due) return;                          /* 没到点/已做过：**不打印**（不然会淹掉真正的失败） */
    lastKey = due.key;                         /* ⚠ 先占位：失败也不在同一天重打（失败会留一行日志，人看得见） */
    const r = refresh(dir, {});
    if (r.saved) lg("[news-push] " + due.slot + " 已推：" + r.tail);
    else if (r.reason) lg("[news-push] " + due.slot + " 跳过：" + r.reason);
    else lg("[news-push] " + due.slot + " " + r.error);
  };
  const iv = setInterval(tick, TICK_MS);
  setTimeout(tick, 30000);                     /* 启动后补一次：正好在槽位窗口内重启也能命中 */
  lg("[news-push] 已启用：每天 " + SLOTS.map(x => x[1]).join(" / ") + " 各把「已分析的消息面」推到生产一次（幂等；NEWS_PUSH_DAY_OFF=1 可关）");
  return iv;
}

module.exports = { dueSlot, hasTool, refresh, start, TOOL, SLOTS, WINDOW, TICK_MS };
