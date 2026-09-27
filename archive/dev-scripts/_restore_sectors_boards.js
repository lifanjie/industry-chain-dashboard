const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* 一次性修复：把**上一份部署包**里的 sectors_data.js 的 `boards`（东财行业/概念板块列表）
 * 灌回工作副本，以便 fetch_sectors.js 的字段级保护能把它们继承下去。
 *
 * 为什么需要这一步：板块列表接口限流时 fetch_sectors 会把 boards 写成 null，而旧的保护是
 * 文件级的（0 成功才不覆盖），字段级没有 → 好数据被一次限流抹掉。
 * 本次先手工把 boards 放回去，随后 **由 fetch_sectors.js 自己重写整份文件**（不是我手写产物）。
 *
 * 用法：node _restore_sectors_boards.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "../..");
const ZIPCOPY = path.join(DIR, "_zipcheck", "sectors_data.js");
const CUR = path.join(DATA, "sectors_data.js");

function loadJs(f) {
  const vm = require("vm"), sb = {};
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(f, "utf8") +
    ";this.S=(typeof SECTORS!=='undefined'?SECTORS:null);this.M=(typeof SECTORS_META!=='undefined'?SECTORS_META:null);", sb);
  return { S: sb.S, M: sb.M };
}

const src = loadJs(ZIPCOPY);
const cur = loadJs(CUR);
if (!src.S || !src.S.boards) { console.error("上一份部署包里没有 boards，无法恢复"); process.exit(1); }
const curB = (cur.S && cur.S.boards) || { industry: [], concept: [] };
/* 逐列表补：**空的或明显缩水的**（不足备份一半）都用备份里更全的那份。
 * 缩水也要补，是因为接口分页被限流时会"非空但少很多"（实测行业 496→300）。 */
const need = ["industry", "concept"].filter(k => {
  const c = (curB[k] || []).length, s = (src.S.boards[k] || []).length;
  return s > c && (c === 0 || c < s * 0.5);
});
if (!need.length) { console.log("当前文件两个列表都不缺，无需恢复"); process.exit(0); }

const boardsFrom = (src.M && src.M.gen) || null;
const out = Object.assign({}, cur.S);
out.boards = {
  industry: need.indexOf("industry") >= 0 ? src.S.boards.industry : curB.industry,
  concept: need.indexOf("concept") >= 0 ? src.S.boards.concept : curB.concept
};
out.boardsStale = true;
out.boardsFrom = boardsFrom;
const meta = Object.assign({}, cur.M, {
  boards: { industry: out.boards.industry.length, concept: out.boards.concept.length },
  boardsStale: true,
  boardsFrom: boardsFrom
});
meta.chainMatched = cur.S.chainMatch ? Object.keys(cur.S.chainMatch).length : 0;

fs.writeFileSync(CUR,
  "/* sectors_data.js — 板块资金流 / 两融趋势 / 北向总额 / 市场温度计（fetch_sectors.js 生成）\n" +
  " * boards: 东财行业+概念板块主力净流入排行（mainFlow 单位：亿）\n" +
  " * chainMatch: 产业链 → 同名板块映射（关键词自动匹配，未匹配到的链不出现）\n" +
  " * margin: 池内两融余额逐日变化 + 增减仓榜（历史不足 2 日时 top 为空）\n" +
  " * north: 沪深港通每日净买入（个股级数据自 2024-08 起停止披露，只有总额）\n" +
  " * heat: 市场温度计（涨跌家数/涨跌停/量能分位），本地日线算出，零请求\n" +
  " * ⚠ 本文件由 _restore_sectors_boards.js 临时恢复过 boards（来源 gen=" + boardsFrom + "）；\n" +
  " *   随后 fetch_sectors.js 会带字段级保护重写它。 */\n" +
  "const SECTORS = " + JSON.stringify(out) + ";\n" +
  "const SECTORS_META = " + JSON.stringify(meta) + ";\n" +
  "if (typeof window !== \"undefined\") { window.SECTORS = SECTORS; window.SECTORS_META = SECTORS_META; }\n" +
  "if (typeof module !== \"undefined\" && module.exports) module.exports = { SECTORS: SECTORS, SECTORS_META: SECTORS_META };\n");
console.log("已恢复缺失的板块列表（" + need.join("/") + "）：" + out.boards.industry.length + " 行业 / " +
  out.boards.concept.length + " 概念（来源 " + boardsFrom + "）→ " + CUR);
