/* =============================================================================
 * chain_parallel.js — 收盘链的**并发执行器**（2026-11-14）
 *
 * 为什么要有它（实测 2026-11-13 全链 446.6s）：
 *   `events` 90.1s · `sectors` 33.9s · `cyq` 160.9s 三步**互不依赖**（都被 bars/index 之后就绪），
 *   串行要 285s，并行只要 ≈161s（cyq 最慢那步的时长）⇒ 整链预计 447s → ≈320s。
 *   ⚠ 付费批量不是这里的答案：`kline-batch` 640 根/90 只实测 31.5s ⇒ 全池 ≈13 分钟，
 *     比现有 `bars`（83.2s）更慢（见 docs/roadmap.md §七百四十一）。
 *
 * 四条纪律：
 *   ① **只并发显式标了同一个 `par` 的连续步**（步骤表 `chain_steps.js` 里标）；没标的一律串行
 *      —— 顺序即依赖，不靠"我以为它们没关系"。
 *   ② 并发上限默认 **2**（`CHAIN_MAX_PARALLEL` 或 `o.maxParallel` 可调，最多 4）。
 *   ③ 可用内存 < 1GB ⇒ **自动降为串行**（picks 峰值 5.4GB 的教训：宁可慢，不要 OOM；
 *      OOM 会让整条链半途死掉，比慢几十秒严重得多）。
 *   ④ 结果按**步骤表顺序**返回（`chain_last_run.json` 的 `results` 与日志编号都不乱）；
 *      并发步的"完成行"仍按完成先后打印 —— 那正是观察并发是否生效的地方。
 * ==========================================================================*/
"use strict";
const os = require("os");

/** 低于这个可用内存就不并发跑（留给 V8 与下游步骤）。 */
const MIN_FREE_BYTES = 1024 * 1024 * 1024;

/** 并发上限：`o.maxParallel` → `CHAIN_MAX_PARALLEL` → 2（夹在 1..4）。 */
function capOf(o) {
  const raw = o && o.maxParallel != null ? o.maxParallel : process.env.CHAIN_MAX_PARALLEL;
  const n = parseInt(raw, 10);
  return isFinite(n) && n > 0 ? Math.min(n, 4) : 2;
}

/** 内存不够 ⇒ 1（串行）。`freeBytes` 可注入（测试用，免得断言随机器内存漂）。 */
function effectiveCap(cap, freeBytes) {
  const free = freeBytes != null ? freeBytes : os.freemem();
  return free >= MIN_FREE_BYTES ? cap : 1;
}

/**
 * 把步骤表切成执行组：**连续**且 `par` 相同的步骤成一组；没有 `par` 的各自成单步组。
 * @param {Array} steps
 * @returns {Array<Array<{st:object, idx:number}>>}
 */
function plan(steps) {
  const arr = steps || [];
  const out = [];
  for (let i = 0; i < arr.length;) {
    const g = arr[i].par;
    let j = i + 1;
    if (g) while (j < arr.length && arr[j].par === g) j++;
    const grp = [];
    for (let k = i; k < j; k++) grp.push({ st: arr[k], idx: k });
    out.push(grp);
    i = j;
  }
  return out;
}

/**
 * 按计划执行。组间串行、组内并发（上限 cap）。
 * @param {Array} steps 步骤表
 * @param {(st:object, idx:number)=>Promise<object>} runOne 单步执行器（返回该步的 record）
 * @param {{cap?:number, maxParallel?:number, log?:Function, label?:string, freeBytes?:number}} [o]
 * @returns {Promise<Array>} 按 `idx`（= 步骤表顺序）排好的 records
 */
async function run(steps, runOne, o) {
  const opt = o || {};
  const log = typeof opt.log === "function" ? opt.log : function () { };
  const label = opt.label || "";
  const cap = effectiveCap(opt.cap != null ? opt.cap : capOf(opt), opt.freeBytes);
  const groups = plan(steps);
  const recs = new Array((steps || []).length);
  for (const g of groups) {
    if (g.length > 1) {
      log(label + "[并发] " + g.map(x => x.st.key).join(" ‖ ") + "（上限 " + cap +
        (cap === 1 ? "；⚠ 可用内存不足 1GB，已降为串行" : "") + "）");
    }
    const queue = g.slice();
    const running = new Set();
    while (queue.length || running.size) {
      while (queue.length && running.size < cap) {
        const item = queue.shift();
        const p = Promise.resolve()
          .then(() => runOne(item.st, item.idx))
          .then(rec => { if (rec) recs[item.idx] = rec; })
          .catch(e => {
            /* 单步抛错**不许**把整组打断：记成该步 error，其余步照跑（与原串行版的语义一致） */
            recs[item.idx] = { key: item.st.key, label: item.st.label, status: "error", ms: 0, detail: e && e.message, changed: [] };
          })
          .finally(() => running.delete(p));
        running.add(p);
      }
      if (running.size) await Promise.race(running);
    }
  }
  return recs.filter(Boolean);
}

module.exports = { MIN_FREE_BYTES, capOf, effectiveCap, plan, run };
