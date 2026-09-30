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

module.exports = { NAME, filePath, write, read, stepOf };
