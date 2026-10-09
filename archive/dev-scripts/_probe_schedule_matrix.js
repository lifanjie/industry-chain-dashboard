/* 一次性：把"该不该自动快照"的判定在**一整天**的钟点上跑一遍，打印计划（只读）
 * 口径：`snapshot_schedule.dueSnapshot(now, {inWindow, closedDay, lastPostCloseDay, lastAuctionDay})` = 唯一实现
 * 用法：node archive/dev-scripts/_probe_schedule_matrix.js
 */
"use strict";
const path = require("path"), fs = require("fs"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const SCH = require(path.join(ROOT, "src", "server", "snapshot_schedule.js"));
const TD = require(path.join(ROOT, "src", "shared", "trading_days.js"));
const DATA = path.join(ROOT, "data");

const inWindow = (now) => TD.sessionOf(now, DATA).open;
const closedDay = (d) => ["holiday", "weekend"].indexOf(TD.dayStateOf(d, DATA).state) >= 0;

/* 一整天逐 5 分钟（覆盖 09:10–09:30 与 14:55–15:20 两个关键段），模拟"服务从 00:00 一直跑着" */
function runDay(ymd, label) {
  console.log("\n=== " + label + "（" + ymd + "）===");
  let lastPostCloseDay = null, lastAuctionDay = null;
  const fires = [];
  for (let m = 0; m < 24 * 60; m += 5) {
    const hh = String(Math.floor(m / 60)).padStart(2, "0"), mm = String(m % 60).padStart(2, "0");
    const now = new Date(ymd + "T" + hh + ":" + mm + ":30");
    const due = SCH.dueSnapshot(now, { inWindow: inWindow, closedDay: closedDay, lastPostCloseDay: lastPostCloseDay, lastAuctionDay: lastAuctionDay });
    if (due) {
      fires.push(hh + ":" + mm + " → " + due.kind + (due.day ? " (" + due.day + ")" : ""));
      if (due.kind === "auction") lastAuctionDay = due.day; else if (due.day) lastPostCloseDay = due.day;
    }
  }
  console.log("  触发的槽位：" + (fires.length ? fires.join(" · ") : "**一个都没有**"));
}
runDay("2026-10-09", "交易日（周五）");
runDay("2026-10-03", "国庆假期里的周六");
runDay("2026-10-12", "下一个周一（交易日）");

/* 关键钟点的开市态与闸门 */
console.log("\n=== 关键钟点的 sessionOf ===");
["2026-10-09T09:14:30", "2026-10-09T09:15:30", "2026-10-09T09:24:30", "2026-10-09T09:25:30",
  "2026-10-09T11:31:00", "2026-10-09T13:00:30", "2026-10-09T15:04:30", "2026-10-09T15:05:30", "2026-10-09T15:59:30", "2026-10-09T16:00:30"]
  .forEach(iso => { const s = TD.sessionOf(new Date(iso), DATA); console.log("  " + iso.slice(11, 16) + "  open=" + s.open + "  " + s.state + (s.why && s.why !== "交易日" ? "（" + s.why + "）" : "")); });
