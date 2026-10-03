/* =============================================================================
 * loop_agent_cmd.js — 「让环路把证据包交给外部 agent」这件事的**唯一开关实现**。
 *
 * 用户口径（2026-10-03）：G5「做开关但**默认关**」—— 照 `tools/news_agent_run.js` 的形状给环路做一个
 *   `<数据根>/loop_agent_cmd.txt` 文件开关，用 `--enable` / `--disable` 控制。
 *
 * 为什么必须是**文件**而不是环境变量：跑环路的是计划任务（`dsh-loop`）与手工命令，两者都不带
 *   "我们刚 export 过什么"；只有落在数据根里的文件才能让开关**跨进程、跨重启**成立
 *   （与 `news_agent_cmd.txt` 同一条理由，见 `tools/news_agent_run.js` 抬头）。
 *
 * 为什么默认关（三条，都是代价不是洁癖）：
 *   ① 它**花 token**：一次 `agent.dossier` 会起一个完整的 DSH headless 会话（实测一次 4s 到几十分钟）；
 *   ② 那个 agent 拿的是 `deploy/dsh_headless_patch.yml` 抬出来的 **danger-full-access + approval never**
 *      （`headless` profile 默认 read-only + ask ⇒ 无人值守没人点批准，它一个工具都拿不到，实测只会回一句
 *      "请给我权限"、**exit 0 却什么都没干**）；
 *   ③ 它会**改本仓的代码**（改动交给环路门禁：`npm run check` 绿了才提交、红了按 R3 回滚）——
 *      "谁授权在这台机器上自动改代码"是人的决定，不是默认值。
 *
 * ⚠ 判不了就说判不了：文件**读不出来**（权限/目录不存在）时返回 `on:null` + `why`，
 *   **不许**把它当成"关"（那是"没配"）—— 两者对运维的含义不同（与 `sessionFromFile` 同一纪律）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");

const CMD_FILE = "loop_agent_cmd.txt";
/** 默认命令：环路会把 `{brief}` 替换成本轮证据包路径（`loop_brief.agentBriefArg`，唯一实现）。
 *  ⚠ 默认超时 45 分钟 **小于** 环路给动作的 60 分钟上限（`loop_act` 里 `agent.dossier` 的 `timeoutMs`）——
 *  让工具**自己**先超时并如实报，比被环路杀掉更能说清"跑没跑完"。 */
const DEFAULT_CMD = "node tools/loop_agent_run.js --run {brief} --timeout-min=45";

/**
 * 读开关。`deps.fs` 可注入（测试用假 fs）。
 * @returns {{on:boolean|null, cmd:string|null, path:string, why:string}} `on:null` = **判不了**（读不出来）
 */
function readSwitch(dir, deps) {
  const fsx = (deps && deps.fs) || fs;
  const p = path.join(String(dir || ""), CMD_FILE);
  let txt = null;
  try { txt = fsx.readFileSync(p, "utf8"); }
  catch (e) {
    const enoent = !!(e && e.code === "ENOENT");
    return { on: enoent ? false : null, cmd: null, path: p,
      why: enoent ? "" : ("开关文件**读不出来**：" + p + "（" + String((e && e.message) || e) + "）—— 判不了，别当成「没配」") };
  }
  const cmd = String(txt == null ? "" : txt).trim();
  /* 文件在但内容是空的 ⇒ 按**关**处理：空命令不是命令（写进去就等于把环路丢给一个必然失败的 shell）。 */
  if (!cmd) return { on: false, cmd: null, path: p, why: "开关文件在、但**内容是空的** ⇒ 按关处理（空命令不是命令）" };
  return { on: true, cmd: cmd, path: p, why: "" };
}

/** 写/删开关（`--enable` / `--disable` 的唯一实现）。`off:true` ⇒ 删文件；否则写命令（空则用默认）。 */
function setSwitch(dir, opts) {
  const o = opts || {};
  const p = path.join(String(dir || ""), CMD_FILE);
  if (o.off) { try { fs.unlinkSync(p); } catch (e) { /* 本来就没有 ⇒ 幂等 */ } return { path: p, on: false }; }
  const cmd = String(o.cmd == null ? "" : o.cmd).trim() || DEFAULT_CMD;
  fs.writeFileSync(p, cmd + "\n");
  return { path: p, on: true, cmd: cmd };
}

/**
 * 这一轮到底用哪个 agent 命令。优先级：**CLI > 环境变量 > 文件开关**（后者是持久档，前两者是一次性覆盖）。
 * @returns {{cmd:string|null, from:"cli"|"env"|"file"|"none", why:string}}
 */
function resolveAgentCmd(opts, dir, deps) {
  const o = opts || {};
  const cli = String(o.cli == null ? "" : o.cli).trim();
  if (cli) return { cmd: cli, from: "cli", why: "" };
  const envRaw = o.env == null ? (process.env.DSH_LOOP_AGENT_CMD || "") : o.env;
  const env = String(envRaw).trim();
  if (env) return { cmd: env, from: "env", why: "" };
  const s = readSwitch(dir, deps);
  if (s.on === true) return { cmd: s.cmd, from: "file", why: "" };
  return { cmd: null, from: "none", why: s.why };
}

module.exports = { CMD_FILE, DEFAULT_CMD, readSwitch, setSwitch, resolveAgentCmd };
