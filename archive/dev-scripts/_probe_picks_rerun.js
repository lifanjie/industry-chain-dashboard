/* 一次性：跑一次 picks refresh，验证"当日只有回填行时必须重跑"（会真写日志与数据包） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const PB = require(path.join(ROOT, "src", "core", "picks_build.js"));
require(path.join(ROOT, "src", "core", "picks_core.js"));   /* 走装配根，让它把 CFG 注入 picks_build */
const logPath = path.join(DATA, "picks_log.json");
const before = JSON.parse(fs.readFileSync(logPath, "utf8")).days.slice(-1)[0];
console.log("跑前末行：date=" + before.date + " bf=" + before.bf + " snapTs=" + JSON.stringify(before.snapTs));
const r = PB.refresh(DATA, {});
console.log("refresh ⇒ " + JSON.stringify({ saved: r.saved, reason: r.reason, date: r.date, picks: r.picks, error: r.error }));
const after = JSON.parse(fs.readFileSync(logPath, "utf8")).days.slice(-1)[0];
console.log("跑后末行：date=" + after.date + " bf=" + after.bf + " snapTs=" + JSON.stringify(after.snapTs) + " picks=" + (after.picks || []).length);
console.log("picks_data.js " + fs.statSync(path.join(DATA, "picks_data.js")).size + " B");
/* 幂等：实盘行已存在 ⇒ 必须跳过（不许每次重跑都重写） */
const r2 = PB.refresh(DATA, {});
console.log("再跑一次 ⇒ " + JSON.stringify({ saved: r2.saved, reason: r2.reason }));
const after2 = JSON.parse(fs.readFileSync(logPath, "utf8")).days.slice(-1)[0];
console.log("末行仍是实盘？ bf=" + after2.bf + " snapTs=" + JSON.stringify(after2.snapTs));
const st = require(path.join(ROOT, "src", "server", "ai_api.js")).picksPayload(DATA, { track: "short" });
console.log("payload.snapshot = " + JSON.stringify(st.snapshot));
