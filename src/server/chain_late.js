/* =============================================================================
 * chain_late.js — 「**盘后晚窗补跑**」的唯一实现（交易日 21:00–21:40，一天一次；★ 2026-10-06）
 *
 * 为什么需要它（实测，不是推测）：收盘链的 9 个窗口步守卫都是「≥15:05 且当天未生成就跳过」
 *   （`events_fetch.js:313-316` 的 afterClose → doneDay → existingFresh；`fetch_sectors.js:621-623` 同款），
 *   而其中两个输入是**晚发布**的：
 *     · 两融（交易所 T 日数据 T 日傍晚才齐）：用 `sentiment/` 逐日存档反证 —— 12 份存档里 `margin.date`
 *       **全部早于归档日**（20260930 那份是 09-29；次日 20261001 就变成 09-30 ⇒ 数据存在，只是 15:05 那刻还没有）。
 *     · 龙虎榜 / 大宗 / 公告 / 北向：同一天更晚才发（⚠ 这一条**没有**逐项实测，按同一窗口处理，验收按字段核对）。
 *   ⇒ 15:05 那一次拿到的**就是这一天的最终值**，看板上的两融/北向在收盘当天就是过期的。
 *
 * 它做什么：在晚窗里只跑 **events → sectors → sentiment** 这三步（顺序即依赖：sentiment 读 sectors 冻的截面），
 *   用 `forceSteps` 按掉这三步各自的"当天已生成"守卫（**不是** `o.force` —— 那会连串行锁一起按掉，见 close_chain.js:187）。
 *
 * ★ 三条纪律：
 *   ① **只 enrich 存档面，绝不改当天的名单**：`picks` / `leftside` / `cyq` / `bars` **不在**这三步里 ——
 *      重算它们会改当日留痕（`picks_log.json` 是逐日实盘台账），让"当天看到的名单"与"事后复盘的名单"不一致。
 *      晚补的成果供**次日** 22:00 的作战单（它读 `events_data.js` 做规避提示）与**次日**的分析使用。
 *   ② **窗口必须早于 22:00 的作战单**（`boot_timers.js` 的 startNightPlan）：晚补晚于它，这一晚就白补了。
 *   ③ **一天一次 + 串行**：`dueLate` 是纯函数（日历/时段/去重全部注入，判不了就不做）；`run` 自己上 busy 锁。
 *
 * ⚠ 已知交互（有意接受，写在这里而不是让它变成"以后才发现"）：`close_chain.run` 会把**这一次**的结果写进
 *   `chain_last_run.json`（只记最近一次）⇒ 21:00 之后那份记录里只有这 3 步，环路对其它步骤的
 *   「是 SKIP 还是 error」会退回"看不到"，直到下一天 15:05 的整链再写一次。`label` 会写成「盘后晚补」，
 *   看记录的人分得清这不是整链。（环路自己做单步链动作时本来就有同样的形态，不是新类别。）
 *
 * 开关：`CHAIN_LATE_OFF=1` 关掉。
 * ==========================================================================*/
"use strict";

const LATE_START = 21 * 60;          /* 21:00 */
const LATE_END = 21 * 60 + 40;       /* 21:40（右开区间）—— 早于 22:00 的作战单 */
const KEYS = ["events", "sectors", "sentiment"];
const dayKey = (d) => d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();

/**
 * 该不该在这一刻做一次盘后晚补（纯函数）。
 * @param {Date} now
 * @param {{closedDay?:Function, lastDay?:string|null}} o `closedDay(d)`：true=休市 / false=开市 / null=判不了
 * @returns {{kind:"late", day:string}|null}
 */
function dueLate(now, o) {
  const c = o || {}, d = now || new Date();
  if (typeof c.closedDay !== "function") return null;          /* 没注入休市判据 ⇒ 不做 */
  const closed = c.closedDay(d);
  if (closed === null || closed === undefined) return null;     /* 日历判不了 ⇒ 不做（不猜） */
  if (closed === true) return null;                             /* 休市（晚补没有意义：没有新数据） */
  const mins = d.getHours() * 60 + d.getMinutes();
  if (mins < LATE_START || mins >= LATE_END) return null;
  const day = dayKey(d);
  return day === (c.lastDay || null) ? null : { kind: "late", day: day };
}

/** 「为什么没做」——说清是**没到窗口**、**已做过**还是**休市**，别让人以为是失败。 */
function dueReason(now, closedDay) {
  const d = now || new Date();
  const closed = (typeof closedDay === "function") ? closedDay(d) : undefined;
  if (closed === true) return "休市日不补跑（没有新数据）";
  if (closed === null || closed === undefined) return "日历判不了这一天（不猜）⇒ 不补跑";
  const mins = d.getHours() * 60 + d.getMinutes();
  if (mins < LATE_START) return "未到 21:00（两融/龙虎榜/公告还没发完）";
  if (mins >= LATE_END) return "已过 21:40（晚窗结束，且要早于 22:00 的作战单）";
  return "本日已经补跑过一次";
}

/**
 * 跑一次晚补。`opts.chain` 可注入（测试用；省掉真跑那三步）。
 * @returns {Promise<object>} `close_chain.run` 的返回值，另加 `{late:true, keys}`。
 */
function run(dir, opts) {
  const o = opts || {};
  const chain = o.chain || require("./close_chain.js");
  const log = o.log || console.log;
  /* ⚠ 传 `forceSteps`（步骤级）而不是 `force`：后者在 close_chain.run 里**同时按掉串行锁** */
  return Promise.resolve(chain.run(dir, { only: KEYS.join(","), forceSteps: true, label: "盘后晚补", log: log }))
    .then(r => {
      const c = (r && r.counts) || {};
      log("[chain-late] 盘后晚补结束：成功 " + (c.ok || 0) + " / 跳过 " + (c.skipped || 0) + " / 失败 " + (c.error || 0) +
        "（" + KEYS.join(" → ") + "）");
      return Object.assign({}, r, { late: true, keys: KEYS.slice() });
    });
}

/** server.js / boot_timers.js 的挂钩：每 5 分钟看一眼，命中窗口当天只做一次（`CHAIN_LATE_OFF=1` 可关）。 */
const guard = require("./job_guard.js");
const completedLateDay = record => guard.completedLateDay(record, KEYS, LATE_START, dayKey);

function start(dir, log) {
  const lg = log || console.log;
  if (process.env.CHAIN_LATE_OFF === "1") { lg("[chain-late] CHAIN_LATE_OFF=1，盘后晚补关闭"); return null; }
  const TD = require("../shared/trading_days.js");
  const closedDay = (d) => {
    const st = TD.dayStateOf(d, dir).state;
    return st === "holiday" || st === "weekend" ? true : (st === "trading" ? false : null);
  };
  let lastDay = guard.lastCompleted(dir, completedLateDay), busy = false;
  const tick = function () {
    if (busy) return;
    const due = dueLate(new Date(), { closedDay: closedDay, lastDay: lastDay });
    if (!due) return;                       /* 常态（没到窗口/已做过/休市）：**不打印**，否则每 5 分钟刷一行 */
    busy = true;
    lastDay = due.day;                      /* ⚠ 先占位：失败也当天不重打（重跑只会再打一遍上游） */
    run(dir, { log: lg }).then(r => {
      /* 晚窗落盘当天池/龙虎榜/原因（21:00 后 LHB 已发布）；失败只留一行日志，不影响晚补结果 */
      const d = new Date(), day = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      return require("./lhb_archive.js").captureDay(day, { log: lg, syncHistory: true }).catch(e => lg("[lhb-archive] " + (e && e.message || e))).then(() => require("./lhb_backfill.js").cacheSeal(day, lg)).then(() => r);
    }).catch(e => lg("[chain-late] 异常：" + e.message)).then(() => { busy = false; });
  };
  const iv = setInterval(tick, 5 * 60000);
  setTimeout(tick, 25000);                  /* 启动后补一次：21:00~21:40 之间重启服务正好补上 */
  lg("[chain-late] 已启用：交易日 21:00–21:40 补跑一次 " + KEYS.join("/") + "（晚发布的两融/北向/龙虎榜；CHAIN_LATE_OFF=1 可关）");
  setTimeout(() => { require("./lhb_backfill.js").backfill(lg).catch(e => lg("[lhb-backfill] " + e.message)); }, 60000); /* ★ 启动1min后回填龙虎榜缺口 */
  return iv;
}
module.exports = { completedLateDay, dueLate, dueReason, run, start, KEYS, LATE_START, LATE_END };