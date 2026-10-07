/* =============================================================================
 * chain_run_log.js — 收盘链「**这一次真跑了什么**」的唯一落盘点（★ N269）
 *
 * 为什么需要它：链的每一步都会自报 `ok / skipped（未到收盘时间 / 当天已生成）/ error`，`close_chain.run()` 也把这些
 *   **返回**给调用方 —— 但**没有任何一处落盘**：服务端（每 5 分钟触发一次）只打到 stdout，而环路是**另一个进程**
 *   ⇒ 环路看不到。于是链的三条规则只能写「⚠ 是「被守卫 SKIP」还是「跑了但没落盘」循环**看不到**（观测面只有产物 mtime）」。
 *   实测 2026-09-30：`picks_data.js` 已 **3.35 天**没更新、而 `picks_log.json` 1.75 天前还更新过（"这一步跑了一半"），
 *   **谁也说不清**那天的 picks 是 SKIP 了还是 error 了 —— 而这正是"看板运维 agent"最需要的那一格事实。
 *
 * 纪律：
 *   · **原子写**（先 `.tmp<pid>` 再 `rename`）：服务每 5 分钟写、环路随时读，读到半截会被判成"损坏"。
 *   · **读不出来 ≠ 没有跑过**：解析失败 ⇒ 返回 `{exists:true, error:"解析失败…"}`，**不许**退回 `exists:false`。
 *   · 只记**最近一次**（不追加、不轮转）：它回答的是"这一步现在怎么了"，不是审计账（审计账在台账与证据包里）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const NAME = "chain_last_run.json";
const filePath = (dir) => path.join(dir, NAME);

/** 记下「这一次链跑」的结果（`results` = `close_chain.run()` 的 `results`，原样存）。 */
function write(dir, rec) {
  const p = filePath(dir), tmp = p + ".tmp" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(rec), "utf8");
  fs.renameSync(tmp, p);
  return { path: p, bytes: fs.statSync(p).size };
}

/** 读最近一次链跑：`{exists, path, error, at, label, counts, results, ms}`。
 *  `exists:false` = **确实没有**（没跑过 / 被清理过）；`error` 非空 = **判不了**（读不到 / 解析失败）—— 两者不许混。 */
function read(dir) {
  const p = filePath(dir);
  let txt = "";
  try { txt = fs.readFileSync(p, "utf8"); }
  catch (e) {
    return (e && e.code === "ENOENT") ? { exists: false, path: p, error: null, at: null, label: null, counts: null, results: [], ms: null }
      : { exists: null, path: p, error: "读不到（" + String((e && e.message) || e) + "）", at: null, label: null, counts: null, results: [], ms: null };
  }
  try {
    const j = JSON.parse(txt);
    return { exists: true, path: p, error: null, at: j.at || null, label: j.label || null,
      counts: j.counts || null, results: Array.isArray(j.results) ? j.results : [], ms: j.ms == null ? null : j.ms };
  } catch (e) { return { exists: true, path: p, error: "解析失败（" + String((e && e.message) || e) + "）", at: null, label: null, counts: null, results: [], ms: null }; }
}

/** 某一步在最近一次链跑里的结果；`null` = **记不到那一步**（没跑过 / 判不了 / 那一步不在这次结果里）。 */
function stepOf(rl, key) {
  const r = (rl && Array.isArray(rl.results)) ? rl.results.filter(x => x && x.key === key)[0] : null;
  return r ? { status: r.status || null, detail: r.detail || "", changed: r.changed || [], ms: r.ms == null ? null : r.ms } : null;
}

/** ★ N272：动作面的**一次性探针** —— "**这一次**跑写出来的结果里，某一步是什么"。
 *  ⚠ 只认 `at` **不早于 `sinceMs`** 的那份记录（`sinceMs` = 起子进程前取的时刻）：拿**上一轮的旧记录**给这一次下结论，
 *  会把"这次真失败"洗成"在等收盘"（比不读记录更糟）。`fresh:false` 时 `st` 恒为 `null` ⇒ 调用方退回 stdout 那套判据。 */
function probeStep(dir, key, sinceMs) {
  const r = read(dir);
  const fresh = !r.error && r.exists && !!r.at && Date.parse(r.at) >= (sinceMs || 0) - 2000;
  return { rec: r, fresh: fresh, st: fresh ? stepOf(r, key) : null };
}
/** 探针的**一句话读数**（`loop_act` 的 detail 用）：说清是"记录说的"还是"退回 stdout 判的"，以及为什么退。 */
function probeNote(p, key) {
  if (p.st) return "链跑记录：" + key + "=" + p.st.status + (p.st.detail ? "（" + p.st.detail + "）" : "");
  return "链跑记录" + (p.rec.error ? "**读不到**（" + p.rec.error + "）"
    : (!p.rec.exists ? "**不存在**" : (!p.fresh ? "**是旧的**（at=" + (p.rec.at || "?") + "，这一次没写进来）" : "里**没有这一步**"))) + " ⇒ 按 stdout 判";
}

/* ★ 2026-10-07：某步在**最近一次链跑**里是不是「够到了、但按自己的守卫没做」（`skipped`）⇒ 重跑不可能让它变新（同一守卫会再跳，而环路会记成"数据侧复验未过"，第 65 轮就是这样 failed 的）；⚠ 只看结构化 `status`（`detail` 那点散文留给证据去印，N272）；读不到 / 没有这一步 ⇒ `false`（**不许**当成"跳过"） */
function skippedLast(dir, key) {
  const r = read(dir), s = (r.error || !r.exists) ? null : stepOf(r, key);
  return !!(s && s.status === "skipped");
}
module.exports = { NAME, filePath, write, read, stepOf, probeStep, probeNote, skippedLast };
