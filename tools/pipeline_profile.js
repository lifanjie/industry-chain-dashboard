#!/usr/bin/env node
/* =============================================================================
 * pipeline_profile.js — 收盘链**单步耗时**画像（只读；2026-11-14）
 *
 * 为什么要有它：要回答"这条链到底慢在哪、并行化能省多少"，不能靠印象。
 *   本工具读两个**已有**真相源（不自己计时、不重跑任何步骤）：
 *     ① `data/chain_last_run.json` —— 最近一次链跑（`chain_run_log` 落盘；⚠ 可能是 `--only=` 的单步跑）；
 *     ② 最新 `data/logs/dashboard-*.log` 里的 `[快照后] [i/n] key STATUS 12.3s` 行 —— 取**最完整**那一次。
 *   然后算"并发化后的理论下限"：把 `STEPS` 里**连续且 par 相同**的步按 `max(ms)` 计（与
 *   `chain_parallel.js` 的实际调度一致：组间串行、组内并发）。
 *
 * 用法：
 *   node tools/pipeline_profile.js                # 人读表（默认取日志里最完整的一次）
 *   node tools/pipeline_profile.js --last         # 只看 chain_last_run.json
 *   node tools/pipeline_profile.js --json         # 机器面
 *   node tools/pipeline_profile.js --log=<file>   # 指定日志（默认最新的 dashboard-*.log）
 *
 * 纪律：**只读**。不改数据、不跑链、不联网。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const { STEPS } = require(path.join(ROOT, "src", "server", "chain_steps.js"));
const CF = require("../src/shared/cli_flags.js");   /* 字面量 require：研发面入口闸门（N293）按它判定 */
const _g = CF.apply(process.argv.slice(2), ["--json", "--last", "--log", "--help", "-h"],
  "用法：node tools/pipeline_profile.js [--json] [--last] [--log=<file>]");
if (_g.exit !== null) process.exit(_g.exit);
const argv = process.argv.slice(2);
const has = n => argv.indexOf(n) >= 0;
const argOf = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !String(argv[i + 1]).startsWith("--") ? argv[i + 1] : d; };

/** 最近一次链跑（可能不完整）。 */
function fromRunLog() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(DATA, "chain_last_run.json"), "utf8"));
    return { src: "chain_last_run.json", at: j.at || null, label: j.label || "", total: j.ms || 0, steps: (j.results || []).map(r => ({ key: r.key, status: r.status, ms: r.ms || 0 })) };
  } catch (e) { return null; }
}

/** 最新日志里**最完整**的那一次链跑（按步骤数最多，其次总时长最大）。 */
function fromLog(file) {
  const f = file || (function () {
    const d = path.join(DATA, "logs");
    const all = fs.existsSync(d) ? fs.readdirSync(d).filter(x => /^dashboard-\d{8}\.log$/.test(x)).sort() : [];
    return all.length ? path.join(d, all[all.length - 1]) : null;
  })();
  if (!f || !fs.existsSync(f)) return null;
  const runs = [];
  let cur = null;
  fs.readFileSync(f, "utf8").split("\n").forEach(line => {
    const m = line.match(/^\[(快照后|启动补算|盘后晚补)\]\s+\[(\d+)\/(\d+)\]\s+(\S+)\s+(OK|SKIPPED|ERROR)\s+([0-9.]+)s/);
    if (m) {
      /* 新一次跑：label 变了，或步号回到 1（同一 label 连续两次跑必须切开，否则步骤会被叠在一起） */
      if (!cur || cur.label !== m[1] || parseInt(m[2], 10) === 1) { cur = { src: path.basename(f), label: m[1], steps: [], total: 0 }; runs.push(cur); }
      cur.steps.push({ key: m[4], status: m[5], ms: Math.round(parseFloat(m[6]) * 1000) });
      return;
    }
    const t = line.match(/\[(快照后|启动补算|盘后晚补)\]\s+收盘链完成：.*共\s+([0-9.]+)s/);
    if (t && cur && cur.label === t[1]) cur.total = Math.round(parseFloat(t[2]) * 1000);
  });
  if (!runs.length) return null;
  /* 取"真正干了活"的那一次：非 skipped 的耗时之和最大（启动补算/周末跑大多 skip，会误导画像） */
  const worked = r => r.steps.filter(x => x.status !== "SKIPPED").reduce((a, x) => a + x.ms, 0);
  runs.sort((a, b) => (worked(b) - worked(a)) || (b.total - a.total));
  return runs[0];
}

/** 按 STEPS 的 `par` 分组，算"全跑完"的并发下限（组内取 max）。 */
function bound(byKey) {
  const groups = [];
  for (let i = 0; i < STEPS.length;) {
    const g = STEPS[i].par;
    let j = i + 1;
    if (g) while (j < STEPS.length && STEPS[j].par === g) j++;
    groups.push(STEPS.slice(i, j));
    i = j;
  }
  let seq = 0, par = 0;
  const rows = [];
  groups.forEach(grp => {
    const ms = grp.map(s => (byKey[s.key] == null ? null : byKey[s.key]));
    const known = ms.filter(x => x != null);
    const sum = known.reduce((a, b) => a + b, 0);
    const max = known.length ? Math.max.apply(null, known) : 0;
    seq += sum; par += max;
    if (grp.length > 1) rows.push({ keys: grp.map(s => s.key), sumMs: sum, maxMs: max, savedMs: sum - max });
  });
  return { seqMs: seq, parMs: par, savedMs: seq - par, groups: rows };
}

const eqArg = (function () { const a = argv.filter(x => String(x).indexOf("--log=") === 0)[0]; return a ? a.slice("--log=".length) : null; })();
const rep = has("--last") ? fromRunLog() : (fromLog(eqArg || argOf("--log", null)) || fromRunLog());
if (!rep) { console.log("✗ 没有可读的链跑记录（data/chain_last_run.json 与日志都没有）"); process.exit(1); }
const byKey = {};
rep.steps.forEach(s => { byKey[s.key] = s.ms; });

if (has("--json")) {
  const b = bound(byKey);
  console.log(JSON.stringify({ src: rep.src, label: rep.label, totalMs: rep.total || b.seqMs, steps: rep.steps.slice().sort((a, b2) => b2.ms - a.ms), bound: b }, null, 2));
  process.exit(0);
}

const rows = rep.steps.slice().sort((a, b2) => b2.ms - a.ms);
const sum = rows.reduce((a, r) => a + r.ms, 0);
const b = bound(byKey);
console.log("=== 收盘链单步耗时画像（源：" + rep.src + (rep.label ? " · " + rep.label.trim() : "") + "）===");
console.log("步骤 " + rows.length + " 个 · 记录总时长 " + ((rep.total || sum) / 1000).toFixed(1) + "s · 单步求和 " + (sum / 1000).toFixed(1) + "s\n");
rows.forEach(r => {
  const share = sum ? (r.ms / sum * 100) : 0;
  console.log("  " + r.key.padEnd(12) + r.status.padEnd(9) + (r.ms / 1000).toFixed(1).padStart(8) + "s  " + share.toFixed(1).padStart(5) + "%");
});
console.log("\n并发组（STEPS 里连续且 par 相同）：" + (b.groups.length ? "" : "无"));
b.groups.forEach(g => console.log("  " + g.keys.join(" ‖ ") + "：串行 " + (g.sumMs / 1000).toFixed(1) + "s → 并发 " + (g.maxMs / 1000).toFixed(1) + "s（省 " + (g.savedMs / 1000).toFixed(1) + "s）"));
console.log("\n理论下限：串行 " + (b.seqMs / 1000).toFixed(1) + "s → 并发 " + (b.parMs / 1000).toFixed(1) + "s（预计省 " + (b.savedMs / 1000).toFixed(1) + "s）");
if (rep.total && Math.abs(rep.total - b.seqMs) > 5000) console.log("⚠ 记录总时长与单步求和不一致（差 " + ((rep.total - b.seqMs) / 1000).toFixed(1) + "s）—— 可能是 `--only=` 的部分跑，或日志被截断；别拿它当基准。");
