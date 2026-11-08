/* =============================================================================
 * lhb_events.js — 「次日概率 v2」的事件表（2026-11-08 新增）
 *
 * 预注册：docs/lhb_prob_v2_prereg.md。本文件只做两件事：
 *   ① 把 `data/lhb/hist/*.json`（246 天，同花顺口径）变成带标签的事件（hit = 次日仍在涨停池）；
 *   ② 用 `data/lhb/seal_cache/<D>_limit.json`（FTShare，640 天）**修 openNum 的 null**。
 *
 * ⚠ 为什么必须修：实测 16,822 行里 `openNum` 有 8,833（52.5%）为 null，而同日 FTShare `breakCount=0`
 *   占其中 8,167（92.4%）⇒ null 的主因是「没开板」，不是「没数据」。旧口径把 null 打成 `unknown` 格，
 *   等于把「最强的一组」和「数据缺失」混在一起。修复规则 = **同花顺有值就用同花顺，为 null 才用 FTShare**
 *   （有值的 7,989 条里两者一致 7,607 = 95.2%，不覆盖已有值以免口径混用）。
 *
 * ⚠ 只读：不改 `data/lhb/hist/`（历史池冻结），派生全部在读取时算。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");
const A = require("./lhb_analysis.js");
const SealMin = require("../fetch/seal_minute.js");

const SEAL_DIR = path.join(DATA, "lhb", "seal_cache");
/* 主力净流入联接表（tools/backfill_lhb_mainflow_ft.js 生成）：{code: net_inflow_main} */
const FLOW_DIR = path.join(DATA, "lhb", "flow_hist");

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return null; } }
function d8(day) { return String(day || "").replace(/\D/g, "").slice(0, 8); }

/** 一天的 FTShare 封板缓存 → { code: row }；读不到返回 null（不是空对象，调用方要能区分） */
function sealCacheOf(day, cache) {
  const k = d8(day);
  if (!k) return null;
  const ck = k + "|seal";
  if (cache && Object.prototype.hasOwnProperty.call(cache, ck)) return cache[ck];
  const j = readJson(path.join(SEAL_DIR, k + "_limit.json"));
  let m = null;
  if (j && Array.isArray(j.rows)) {
    m = {};
    (j.rows || []).forEach(x => {
      const c = String(x.symbol || "").replace(/[^0-9]/g, "").slice(0, 6);
      if (c) m[c] = x;
    });
  }
  if (cache) cache[ck] = m;
  return m;
}

/** 一天的主力净流入 → {code: 元}；没有档案返回 null（缺失 = null，不拿 0 冒充） */
function flowCacheOf(day, cache) {
  const k = d8(day);
  if (!k) return null;
  const ck = k + "|flow";
  if (cache && Object.prototype.hasOwnProperty.call(cache, ck)) return cache[ck];
  const j = readJson(path.join(FLOW_DIR, k + ".json"));
  const m = j && j.rows ? j.rows : null;
  if (cache) cache[ck] = m;
  return m;
}

/** 开板次数：同花顺优先，null 时用 FTShare breakCount（0 = 没开板） */
function openNumOf(row, ft) {
  if (row && row.openNum != null && isFinite(row.openNum)) return +row.openNum;
  if (ft && ft.breakCount != null && isFinite(ft.breakCount)) return +ft.breakCount;
  return null;
}

/** "09:25" / "09:25:03" → 距 09:30 的分钟数（09:25 → 0，向 0 夹） */
function minuteOf(s) {
  const m = String(s || "").match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Math.max(0, Math.min(240, (+m[1] * 60 + +m[2]) - (9 * 60 + 30)));
}

function oneWordOf(r) {
  if (!r) return false;
  const t = r.type || r.sealType || r.qType || r.limitUpType;
  if (t) return t === "一字板";
  return !!A.oneWord(r);
}

/** 同题材 2+ 板家数（1 板记 0）：与 stats 的 breadth 同一口径（只看 2+ 板成员） */
function breadthOf(rows) {
  /* ★ 2026-11-08 修：线上行只有 `lbc`、没有 `streak` ⇒ 原来这里恒为空，`lbreadth` 特征在推理时永远是 0
   *   （训练有值、线上恒 0 = 模型被喂了个常量）。用 `streak ?? lbc` 统一。 */
  const two = (rows || []).filter(r => !r.isSt && !r.isBse && ((r.streak != null ? r.streak : r.lbc) || 0) >= 2);
  const cnt = {};
  two.forEach(r => { const t = r.primaryTag || A.primaryOf(r.reason); cnt[t] = (cnt[t] || 0) + 1; });
  const m = {};
  two.forEach(r => { const t = r.primaryTag || A.primaryOf(r.reason); m[r.code] = cnt[t] || 0; });
  return m;
}

/** 事件字段（训练与线上预测共用这一份口径，避免"两处各写一遍"） */
function eventOf(r, day, ft, breadth, flow) {
  return {
    day: day, code: r.code, name: r.name,
    streak: +(r.streak != null ? r.streak : r.lbc) || 1,
    oneWord: oneWordOf(r),
    firstSeal: r.firstSeal || r.qFirstSeal || null,
    openNum: openNumOf(r, ft),
    ratio: A.sealRatioOf(r),
    floatCap: r.floatCap != null ? +r.floatCap : (r.qFloatCap != null ? +r.qFloatCap : null),
    turnover: r.turnover != null ? +r.turnover : (r.qTurnover != null ? +r.qTurnover : null),
    amount: r.amountEst != null ? +r.amountEst : (r.amount != null ? +r.amount : null),
    type: r.type || r.sealType || r.qType || r.limitUpType || null,
    breadth: breadth && breadth[r.code] ? breadth[r.code] : 0,
    flow: flow && flow[r.code] != null ? +flow[r.code] : null,
    /* 封板质量（FTShare 时刻序列，0–100）：只给 v4 研究用；缺失 = null，不拿 0 冒充 */
    quality: ft ? (function (q) { const sq = SealMin.sealQuality(q); return sq && sq.score != null ? sq.score : null; })(ft) : null
  };
}

/**
 * 带标签事件表。入参 = `lhb_history.list()` 的日数组（已按日期升序）。
 * 最后一天没有"次日"⇒ 不进训练（这是既有 stats 的同一约定）。
 */
function buildEvents(days, opts) {
  const o = opts || {};
  const cache = o.cache || {};
  const out = [];
  const list = (days || []).filter(d => d && Array.isArray(d.rows));
  for (let i = 0; i < list.length - 1; i++) {
    const d = list[i], nxt = list[i + 1];
    const nset = new Set((nxt.rows || []).map(r => r.code));
    const ft = o.sealCache === false ? null : sealCacheOf(d.day, cache);
    const breadth = breadthOf(d.rows);
    const flow = flowCacheOf(d.day, cache);
    (d.rows || []).forEach(r => {
      if (!r || r.isSt || r.isBse) return;
      if ((r.streak || 0) < 1) return;
      const ev = eventOf(r, d.day, ft ? ft[r.code] : null, breadth, flow);
      ev.hit = nset.has(r.code) ? 1 : 0;
      out.push(ev);
    });
  }
  return out;
}

/** 特征非空率（模型的覆盖率自检：低于 90% 的列要在研究输出里点名） */
function coverageOf(events) {
  const keys = ["firstSeal", "openNum", "ratio", "floatCap", "turnover", "amount", "type", "flow", "quality"];
  const n = (events || []).length;
  const out = {};
  keys.forEach(k => { out[k] = n ? (events || []).filter(e => e[k] != null).length / n : null; });
  return out;
}

module.exports = { buildEvents: buildEvents, flowCacheOf: flowCacheOf, sealCacheOf: sealCacheOf, openNumOf: openNumOf,
  minuteOf: minuteOf, breadthOf: breadthOf, eventOf: eventOf, coverageOf: coverageOf, oneWordOf: oneWordOf };
