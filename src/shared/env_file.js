/* =============================================================================
 * env_file.js — 仓库根 `.env` 的**唯一加载实现**（零依赖，不引 dotenv）
 *
 * 为什么单独一个模块（2026-11-27 实测）：
 *   `server.js` 顶部曾经自己内联了一份解析；而**定时链**（`close_chain.js`，生产由
 *   `dsh-picks.service` 拉起）与**环路的数据动作**（`history_backfill.js --flow-gap`，
 *   由 `scripts/loop.js` 子进程拉起）**都没有加载 `.env`** ⇒ 它们的进程里没有
 *   `FTSHARE_API_KEY` / `ASHAREAPI_KEY`：
 *     · `history_backfill --flow-gap` 用不了 FTShare 整市场（12.5s），退回逐只新浪（约 15 分钟，
 *       且口径是新浪）；实测 2026-11-26 17:45 那轮 2572 只全是新浪；
 *     · 生产 `/opt/dashboard/.env` 根本不存在 ⇒ 生产的板块源是腾讯（31 行业，本地是 FTShare 496+554）。
 *   ⇒ 把解析收成一处，由**取数进程的入口**显式调用；只给真正需要凭据的进程，
 *   **不**在 `scripts/loop.js` 里加载（否则 key 会随 `process.env` 进 `--agent-cmd` 的外部 agent 进程树）。
 *
 * 纪律：
 *   ① 解析规则与 `server.js` 历史内联版**逐字一致**：`KEY=VALUE`、已有环境变量**不覆盖**、
 *      注释/空行忽略、值不做引号或变量展开（本仓 `.env` 里就是裸 key）；
 *   ② 文件不存在 / 读不出来 ⇒ `{loaded:false, keys:0, reason}`，**不抛、不塞空值**；
 *   ③ 返回值里**不含任何值**（只有键个数），可以安全打印/进日志。
 * ==========================================================================*/
"use strict";
const fs = require("fs");

/** 解析 `.env` 文本 → `{key: value}`（纯函数；后出现的同名键覆盖先出现的）。 */
function parse(text) {
  const out = {};
  String(text == null ? "" : text).split(/\r?\n/).forEach(l => {
    const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2];
  });
  return out;
}

/**
 * 把 `.env` 载入环境变量（已有的变量**不覆盖**）。
 * @param {string} file  `.env` 绝对路径
 * @param {object} [env] 目标环境（默认 `process.env`；测试可传普通对象，不污染进程）
 * @returns {{loaded:boolean, keys:number, added:number, reason:string|null}}
 */
function load(file, env) {
  const e = env || process.env;
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); }
  catch (err) { return { loaded: false, keys: 0, added: 0, reason: (err && err.code) || "read-failed" }; }
  const kv = parse(text), names = Object.keys(kv);
  let added = 0;
  names.forEach(k => { if (!e[k]) { e[k] = kv[k]; added++; } });
  return { loaded: true, keys: names.length, added: added, reason: null };
}

module.exports = { parse, load };
