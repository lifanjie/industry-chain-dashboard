/* =============================================================================
 * src/core/sentiment_ledger.js — 情绪面逐日存档的「读取 / 覆盖统计 / 可回放台账」
 *
 * 为什么在 core（工程化 P8）：
 *   这段逻辑原来住在 `src/fetch/sentiment_archive.js`（抓取层）。但选股核心 `picks_core`
 *   要读"情绪台账"来判断哪些输入可回放 —— 于是 core 反向 require 了 fetch 层。
 *   它本身是**纯读取 + 纯统计**（读 data/sentiment/*.json），没有任何抓取动作 ⇒ 提到 core。
 *   `sentiment_archive.js` 继续 re-export（`coverage` / `inputLedger`），调用方不用改。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = require("../../data_root.js").DATA;

const DIR = DATA;
const SUB = "sentiment";
const G1 = 60;      // methodology.md 的门槛：独立交易日 ≥ 60 才算"可评级"的量级

function subDir(dir) { return path.join(dir || DIR, SUB); }
function fileOf(dir, date) { return path.join(subDir(dir), date + ".json"); }

/* 已存档天数与覆盖区间 —— 这就是"中线输入什么时候才可回放"的唯一答案 */
function coverage(dir) {
  const d = subDir(dir);
  let files = [];
  try { files = fs.readdirSync(d).filter(f => /^\d{8}\.json$/.test(f)).sort(); }
  catch (e) { return { days: 0, from: null, to: null, files: [] }; }
  const days = files.map(f => f.slice(0, 8));
  return { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, files: days };
}

/* 供数据包/界面引用的"输入可用性台账"：
 * 回答的是"哪些输入现在**可回放**、哪些完全不可回放"，而不是"情绪面该怎么用"。 */
function inputLedger(dir) {
  const cov = coverage(dir);
  return {
    archive: { days: cov.days, from: cov.from, to: cov.to, gate: G1,
      canReplay: cov.days >= G1,
      why: cov.days >= G1 ? "存档已够 " + G1 + " 天，可以开始做可回放检验"
        : "存档仅 " + cov.days + " 天（需 ≥ " + G1 + " 天）→ 情绪面**不可回放**，任何「情绪面导致」的结论都只能是 E0/E1" },
    /* 这些是"当前截面"型输入，没有逐日存档就永远不可回放 */
    snapshotOnly: [
      { name: "market_latest.json（当日快照）", replayable: false, archivedSince: cov.from },
      { name: "sectors_data.js 板块资金流/两融/北向/温度计", replayable: false, archivedSince: cov.from },
      { name: "events_data.js 事件与催化", replayable: false, archivedSince: null },
      { name: "quality/character（当前快照项）", replayable: false, archivedSince: null }
    ],
    replayableNow: [
      { name: "daily_bars_long.js（210 日 OHLC）", replayable: true },
      { name: "index_bars.js（6 指数 601 日）", replayable: true },
      { name: "picks_log.json（规则逐日留档）", replayable: true }
    ],
    note: "本存档**当前不被选股/预警消费** —— 没有历史就没有验证，拿它打分即是前视。" +
      "它现在的唯一用途是为将来积累可回放样本。"
  };
}

module.exports = { SUB, subDir, fileOf, coverage, inputLedger };
