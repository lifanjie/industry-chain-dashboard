"use strict";
// 定时任务重入保护。只复用同一数据目录中已完成的结果。
const path = require("node:path");
const fs = require("node:fs");

const activeFinals = new Set();
function guardFinal(refreshOnce) {
  return async function refresh(dir, opts) {
    if (opts && (opts.force || opts.partial)) return refreshOnce(dir, opts);
    const key = path.resolve(dir);
    if (activeFinals.has(key)) return {saved:false, reason:"本轮竞价终稿正在取数"};
    activeFinals.add(key);
    try { return await refreshOnce(dir, opts); }
    finally { activeFinals.delete(key); }
  };
}

function completedLateDay(record, KEYS, LATE_START, dayKey) {
  if (record?.label?.trim() !== "[盘后晚补]" || !Array.isArray(record.results) ||
      !KEYS.every(k => record.results.some(r=>r.key===k && r.status==="ok"))) return null;
  const finished = new Date(record.at);
  return Number.isFinite(finished.getTime()) && finished.getHours()*60+finished.getMinutes() >= LATE_START
    ? dayKey(finished) : null;
}

function lastCompleted(dir, check) {
  try { return check(JSON.parse(fs.readFileSync(path.join(dir, "chain_last_run.json"), "utf8"))); }
  catch { return null; }
}

module.exports = {guardFinal, completedLateDay, lastCompleted};
