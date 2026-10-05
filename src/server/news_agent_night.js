/* =============================================================================
 * news_agent_night.js — **夜间消息面分析队列**（★ 2026-10-02 用户点名：「我希望夜里 22:00 后执行」）
 *
 * 为什么是 22:00（与 `night_core` 那条计时器同一个节拍选择）：A股已收盘 + 期货夜盘已开 + 公告/发布会基本发完，
 * 此时**当天快讯最全**（财联社的当日滚动缓存也最全），写进 E0 并列层还有人看；再晚就撞上 23:00 的
 * `news_archive.js` 冻结当天存档。
 *
 * ⚠ **它不做语义分析**（看板没有大模型这项能力 —— 这是用户自己点明的前提）。它只做两件**可复现**的事：
 *   ① 把"待分析清单"冻成 `<数据根>/news_pending_agent.json`（含原文 id，供 agent `--push` 时对得上）；
 *   ② 若配了 `NEWS_AGENT_CMD`，把它**叫一次**（那才轮到外部大模型；本模块不代它推）。
 * 没配就只留队列并在返回值里**说清"要谁来做"** —— 绝不假装分析过了；**也绝不代推**
 * （它连 `ai_news.json` 都不写，只写那个队列文件 —— 不代推，推送始终在 agent 那一侧）。
 *
 * 为什么单独一个模块（不是塞进 `alerts_server` / `server.js`）：那两个文件都**贴着长度棘轮**
 * （只许拆分、不许加长）—— 这条新定时器 + 校验 + 队列至少 30 行，塞进去必然红。本模块可独立测试。
 *
 * 开关：`NEWS_AGENT_OFF=1` 关整条 · `NEWS_AGENT_HOUR`（默认 22，改早/改晚）· `NEWS_AGENT_CMD`（外部 agent 命令）。
 * 幂等：**当天只做一次**（`lastDay`）；判不了（缺模块）如实报 error，不静默跳过。
 * ==========================================================================*/
"use strict";
const NA = require("../../tools/news_agent.js");
const NF = require("../fetch/news_feed.js");

let lastDay = "";        /* "22:00 后当天只做一次"的唯一实现 */

/* 配置的**唯一真相源**：先环境变量、再 `<数据根>/news_agent_cmd.txt`。
 * 为什么要一个文件：服务（systemd / 手动 `npm start`）**不会**带着我们临时 export 的环境变量重启，
 * 而"夜里自动分析"这个开关必须能**持久**、能被用户一条命令打开/关掉。文件内容就是一条命令（可空）。 */
function resolveCmd(dir) {
  const env = String(process.env.NEWS_AGENT_CMD || "").trim();
  if (env) return { cmd: env, from: "env" };
  try {
    const f = String(require("fs").readFileSync(require("path").join(dir, "news_agent_cmd.txt"), "utf8")).trim();
    if (f && !/^#/.test(f)) return { cmd: f, from: "file" };
  } catch (e) { /* 没有这个文件是常态 */ }
  return { cmd: "", from: "" };
}

/** 纯函数：该不该在这一刻做（与"做过没有"分开，便于测试）。 */
function dueAt(now, hour) {
  const t = now || new Date();
  return t.getHours() * 60 + t.getMinutes() >= (hour == null ? 22 : hour) * 60;
}
function dayKey(now) {
  const t = now || new Date();
  return t.getFullYear() + String(t.getMonth() + 1).padStart(2, "0") + String(t.getDate()).padStart(2, "0");
}

/** 一轮：到点 + 当天没做过 ⇒ 冻队列（+ 可选叫外部 agent）。`now`/`dir` 可注入（测试只用这两个）。 */
/* 节拍的**唯一解析点**：默认 22（`NEWS_AGENT_HOUR` 可改早/改晚 —— 用户 2026-10-05 把它改到 09:00，
 * 让"前一夜的队列"在开盘前就分析完，再由 `news_push_day.js` 在 11:35 / 15:10 推到生产）。
 * ⚠ 日志里的钟点必须跟着这个值走：写死 22:00 会在改过之后**说假话**（"每天 22:00"而实际 09:00）。 */
function hourLabel() {
  const h = parseInt(process.env.NEWS_AGENT_HOUR || "22", 10);
  return String(isFinite(h) ? h : 22).padStart(2, "0") + ":00";
}

/** 一轮：到点 + 当天没做过 ⇒ 冻队列（+ 可选叫外部 agent）。`now`/`dir` 可注入（测试只用这两个）。 */
function tick(dir, now, opts) {
  const o = opts || {};
  const d = dir;
  const t = now || new Date();
  const hour = parseInt(process.env.NEWS_AGENT_HOUR || "22", 10);
  const day = dayKey(t);
  if (!dueAt(t, isFinite(hour) ? hour : 22)) return { skipped: "未到 " + (isFinite(hour) ? hour : 22) + ":00（到点后当天只做一次）" };
  if (lastDay === day) return { skipped: "今天（" + day + "）已经做过一次" };
  let dg = null;
  try { dg = NA.pending(d, { limit: 0 }); }
  catch (e) { return { error: "读待分析清单失败：" + e.message }; }
  const q = { at: o.at || t.toISOString(), day: day, total: dg.total, done: dg.done, noText: dg.noText,
    pendingN: dg.pendingN, pending: dg.pending };
  let path = "";
  try { path = NF.writeQueue(d, q).path; } catch (e) { return { error: "队列写入失败：" + e.message, pendingN: dg.pendingN }; }
  lastDay = day;                     /* ⚠ 放在写盘**之后**：写失败不算"做过了"，下一轮还会试 */
  const cfg = resolveCmd(d);
  const cmd = cfg.cmd;
  let agent = "";
  if (cmd) {
    try {
      const { execFileSync } = require("child_process");
      const out = execFileSync(cmd, { cwd: require("path").resolve(__dirname, "../.."), shell: true,
        timeout: 45 * 60 * 1000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      const tail = String(out || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "";
      agent = "外部 agent 已执行（" + cfg.from + "：" + cmd + "）：" + tail.slice(0, 300);
    } catch (e) {
      agent = "外部 agent 执行失败（" + cfg.from + "：" + cmd + "）：" +
        (e.status == null ? e.message : "退出码 " + e.status) + "；队列仍在 " + path0(d) + " —— **不要**把这当成分析过了";
    }
  } else {
    agent = "**未配置 NEWS_AGENT_CMD**（环境变量或 <数据根>/news_agent_cmd.txt）⇒ 只准备了队列；要推回，" +
      "让会话里的 agent 读 " + path0(d) + " 后 `--push`" +
      "（看板**不会**自己去叫 DSH 会话：那条 CLI 不在服务进程的 PATH 上 —— 定时器只把「这一批」冻住，省得它滑走）";
  }
  return { day: day, pendingN: dg.pendingN, noText: dg.noText, queue: path, agentCmd: !!cmd, agentCmdFrom: cfg.from, agent: agent };
}
/** 队列文件全路径（只用于提示文案） */
function path0(dir) { return require("path").join(dir, NF.QUEUE_NAME); }
/** 复位"今天做过了"（测试/手工重跑用；生产不会调）。 */
function reset() { lastDay = ""; }

/** ★ server.js 的挂钩（本文件贴长度棘轮，接线也放这里）：每 10 分钟看一眼，到点当天只做一次。
 *  ⚠ 与 `night` / `news-scan` 那几条计时器**同一形状**（间隔 + 启动后补一次 + 守卫在 `tick` 里）。 */
function start(dir, log) {
  if (process.env.NEWS_AGENT_OFF === "1") { (log || console.log)("[news-agent] NEWS_AGENT_OFF=1，夜间消息面队列关闭"); return null; }
  const tick = function () {
    try {
      const r = tick0(dir);
      if (r.skipped) return;
      if (r.error) { (log || console.log)("[news-agent] 失败：" + r.error); return; }
      (log || console.log)("[news-agent] " + hourLabel() + " 队列已备：待分析 " + r.pendingN + " 条（无字可读 " + r.noText + "）→ " + r.queue + "；" + r.agent);
    } catch (e) { (log || console.log)("[news-agent] 异常：" + e.message); }
  };
  const iv = setInterval(tick, 10 * 60000);
  setTimeout(tick, 25000);                 /* 启动后补一次：改动后的钟点之后重启服务器正好补上 */
  (log || console.log)("[news-agent] 已启用：每天 " + hourLabel() + " 后准备「消息面待分析队列」（语义分析要 agent：配 NEWS_AGENT_CMD 或读队列后 --push；NEWS_AGENT_OFF=1 可关）");
  return iv;
}
const tick0 = tick;

module.exports = { tick: tick, start: start, dueAt: dueAt, dayKey: dayKey, reset: reset };
