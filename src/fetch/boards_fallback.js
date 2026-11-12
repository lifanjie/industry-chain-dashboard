/* =============================================================================
 * boards_fallback.js — 板块资金流**第二源**（腾讯板块排行）
 *
 * 为什么需要它：东财 push2 被按连接限流的那 8 天里，板块排行一直沿用旧份
 *   （`SECTORS_META.boardsStale` + `boardsFrom` 如实标出来，但**数字确实是旧的**）。
 *
 * 为什么是腾讯、不是 datacenter-web（用户点名评估过）：
 *   `datacenter-web.eastmoney.com/api/data/v1/get` 实测**没有板块资金流报表** ——
 *   6 个候选 reportName 全部返回 `9501 报表配置不存在`（与故意写错的假名同形），
 *   而同批的已知报表 `RPTA_WEB_RZRQ_GGMX`（两融个股明细）正常返回。
 *   该主机在本项目里仍只用于两融/北向。详见 docs/roadmap.md §二百。
 *
 * 腾讯 `proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank` 的板块行**自带资金流字段**：
 *   `zljlr` 主力净流入（**万元**）、`zllr`/`zllc` 流入/流出、`zdf` 涨跌幅、`lzg` 领涨股。
 *
 * ⚠ 它与东财**不是同一口径、覆盖也不同**（实测 2026-09-27：行业 31 个一级 vs 东财约 300 个含二级；
 *   概念 800 vs 504）⇒ 所以：① 逐条标 `flowSrc:"tencent"`；② 整份标 `SECTORS_META.boardsSrc`；
 *   ③ 横幅与表旁都必须说明（`snapshot_health` + `dashboard_app.sectorsHtml`）。
 *   绝不允许"数据来自腾讯、却按东财的列直接比较"。
 * ==========================================================================*/
"use strict";

const TX_BOARD_API = "https://proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank";
const TX_H = { Referer: "https://gu.qq.com/", Origin: "https://gu.qq.com" };

/* 本模块自带两个数值小工具（与 fetch_sectors 里同名同义）：不反向 require 调用方，避免成环 */
const r2 = v => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };

/** 板块排行 URL（`opts.getJson` 由调用方注入，本模块不自己发请求 ⇒ 离线可测） */
function tencentBoardUrl(boardType, offset, count) {
  return TX_BOARD_API + "?board_type=" + boardType + "&sort_type=price&direct=down&offset=" + (offset || 0) + "&count=" + (count || 100);
}

/** 腾讯板块行 → 本项目板块结构（纯函数）
 *  单位：腾讯 zljlr 是**万元** ⇒ ÷1e4 = 亿元（与东财 f62/1e8 同为亿元）。
 *  净占比按与东财 f184 **同一定义**（净额 ÷ 成交额）自算；拿不到成交额就**留空**（宁可不给，不写 0）。 */
function txBoardRow(x) {
  if (!x || !x.name) return null;
  const flow = num(x.zljlr);
  if (flow == null) return null;
  const b = { name: String(x.name), code: String(x.code || ""), chg: r2(x.zdf), mainFlow: r2(flow / 1e4), flowSrc: "tencent" };
  const turn = num(x.turnover);
  if (turn) b.mainPct = r2(flow / turn * 100);
  if (x.lzg && x.lzg.name) b.leader = String(x.lzg.name);
  return b;
}

/** 板块列表**逐列表**合并（纯函数）：按 `SRC_ORDER` 依次补空的那一半；返回每半边的实际来源。
 *  ★ 第二源是 **FTShare（东财同口径代理）**：板块代码/名称/资金流与东财同源，所以排在腾讯**之前**；
 *    腾讯仍保留（它给 chg/leader，但分类体系不同）。
 *  ★ 第三源（`ash`）只参与**行业**：ashareapi `/v1/sector` 只有行业榜、没有概念表
 *    ⇒ 概念那半**永远**不会因它改变（否则就是拿行业冒充概念）。
 *  ⚠ 混合来源标签按 `SRC_ORDER` 拼，不按"哪一半先取到"（否则同一来源会出现两种串，
 *    界面文案与既有断言都认不过来 —— 实测改三源时正是这么红的）。 */
const SRC_ORDER = ["eastmoney", "ftshare", "tencent", "ashareapi"];
function mergeBoards(em, tx, ash, ft) {
  const e = em || {}, t = tx || {}, a = ash || {}, f = ft || {};
  const pick = (e1, f1, t1, a1) => (e1 && e1.length) ? { list: e1, src: "eastmoney" }
    : ((f1 && f1.length) ? { list: f1, src: "ftshare" }
      : ((t1 && t1.length) ? { list: t1, src: "tencent" }
        : ((a1 && a1.length) ? { list: a1, src: "ashareapi" } : { list: [], src: null })));
  const ind = pick(e.industry, f.industry, t.industry, a.industry), con = pick(e.concept, f.concept, t.concept, null);
  const srcs = [ind.src, con.src].filter(Boolean);
  const src = !srcs.length ? null : (srcs.every(s => s === srcs[0]) ? srcs[0] : SRC_ORDER.filter(s => srcs.indexOf(s) >= 0).join("+"));
  return { industry: ind.list, concept: con.list, src: src, srcs: { industry: ind.src, concept: con.src } };
}

async function fetchBoardsFtshare(o) { const r = await require("./ftshare_boards.js").fetchBoardFlows(o); return { industry: r.industry || [], concept: r.concept || [], day: r.day || null, ok: !!r.ok, error: r.error || null }; }

/**
 * 抓腾讯板块排行（行业 hy 31 个 / 概念 gn 800 个，满页 100 继续翻）
 * @param {{getJson:Function, sleepMs:number}} [opts] `getJson(url)` 必传（生产由 fetch_sectors 注入带 UA 的实现）；
 *        `sleepMs=0` 供离线测试（不必真等限速间隔）
 */
async function fetchBoardsTencent(opts) {
  const o = opts || {};
  const getJson = o.getJson;
  if (typeof getJson !== "function") throw new Error("fetchBoardsTencent 需要注入 getJson（唯一发请求的地方在 fetch_sectors）");
  const sleepMs = o.sleepMs == null ? 250 : o.sleepMs;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const out = { industry: [], concept: [] };
  for (const sp of [{ type: "industry", bt: "hy" }, { type: "concept", bt: "gn" }]) {
    for (const off of [0, 100, 200, 300, 400, 500, 600, 700]) {
      let j = null;
      try { j = await getJson(tencentBoardUrl(sp.bt, off)); } catch (e) { j = null; }
      const d = j && j.data && (j.data.rank_list || j.data.list);
      if (!Array.isArray(d) || !d.length) break;
      d.forEach(x => { const b = txBoardRow(x); if (b) out[sp.type].push(b); });
      if (d.length < 100) break;
      if (sleepMs) await sleep(sleepMs);
    }
    if (sleepMs) await sleep(sleepMs);
  }
  return out;
}

module.exports = { TX_H, TX_BOARD_API, tencentBoardUrl, txBoardRow, mergeBoards, fetchBoardsTencent, fetchBoardsFtshare };
