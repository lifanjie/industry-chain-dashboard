#!/usr/bin/env node
/* =============================================================================
 * field_audit.js — 数据源 × 接口字段 × 单位口径的**只读核查工具**（2026-11-17）
 *
 * 为什么要有它：口径知识原先散在各模块头注释里（ulist_row / vol_unit / ashare_quote /
 *   ashare_flow / boards_fallback / history_backfill），"哪个源给什么单位"没有一张能机器复核的表。
 *   本工具把「源清单」与「实证探针」放在一起：**只读、零写盘、零付费调用**
 *   （付费 Key 的单消费方纪律见 ashare_flow.js ②：本工具绝不碰付费 API）。
 *
 * 探针（全部只读）：
 *   P1 日线量单位：`vol_unit.fixAll` 干跑（内存深拷，不写盘）—— bars 末根日 vs **同日存档**快照量。
 *      期望 fixed=0 / odd=0（单位已收口）；skipped>0 属"判不了"（停牌/缺快照量），如实报。
 *   P2 资金流同口径对拍：`market_latest.json` vs `history/<同日>.json` 逐只 mainFlow（元）。
 *      东财 src 行应相等；不等且 src 不同 = 厂商口径差（已标记，不算缺陷）。
 *   P3 单位自证（离线）：快照逐行 `amount ÷ (price × vol × 100)` —— vol 若是**手**、amount 若是**元**，
 *      该比值应≈1（中位数落在 [0.9,1.1]）。`--live` 再加腾讯报价同公式交叉验证（只读 GET）。
 *   P5 新浪长历史去向：`flows_long.js` 是否还在生产数据根（实测 2026-11-17 已退役，仅备份存证）。
 *   P4 付费单位交叉验证：**不在本工具内做**（单消费方纪律）；字典里给 MCP 只读命令与实测记录。
 *
 * 用法：node tools/field_audit.js [--json] [--live] [--selftest]
 *   --selftest 跑固定向量（零数据依赖），失败退 1；未知标志退 2（cli_flags 闸门）。
 * 配套文档：docs/数据源与字段口径字典.md（每行单位/语义的判据命令在那里）。
 * ==========================================================================*/
"use strict";

const fs = require("fs");
const path = require("path");
const https = require("https");
const DR = require("../data_root.js");
const CF = require("../src/shared/cli_flags.js");
const VU = require("../src/shared/vol_unit.js");
const DK = require("../src/shared/day_key.js");

const USAGE = "用法：node tools/field_audit.js [--json] [--live] [--selftest]\n" +
  "  只读核查数据源字段口径：P1 日线量单位 / P2 资金流同口径对拍 / P3 单位自证(离线,--live 加腾讯) / P5 新浪长历史去向\n" +
  "  --selftest 固定向量（零数据依赖）；--json 机器面；不写任何文件、不调付费 API";

/* ---------- 源清单（静态表；单位/语义的实测判据见字典文档） ---------- */
const INVENTORY = [
  { source: "东财 push2 ulist.np", module: "src/server/snapshot_core.js", fields: "f2价 f3% f4额 f5量 f6额 f8换手 f9pe f12码 f15高 f16低 f17开 f18昨收 f20/f21市值 f62主力 f66超大 f124时间戳 f184净占比", units: "f5=手 f6=元 f20/f21=元 f62/f66=元 f184=% f124=unix秒", mark: "src/mainFlowSrc=eastmoney", note: "FIELDS 常量在 snapshot_core；f17/f18 历史上写反过一次" },
  { source: "东财 push2his/push2 fflow kline", module: "src/server/history_backfill.js", fields: "行=[日期,主力,小单,中单,大单,超大]（6 字段，2026-10-09 修过 <7 误判）", units: "元", mark: "__src/存档 src", note: "降级链 push2his→push2→新浪" },
  { source: "东财 clist（板块）", module: "src/fetch/fetch_sectors.js + sectors_flow_backfill.js", fields: "f12码 f14名 f2价 f3% f62主力 f184净占比 f104/f105/f128/f140", units: "f62=元⇒存档/面板 mainFlow=亿(r2) f184=%", mark: "boardsStale/boardsFrom", note: "两副本 URL 参数同、fields 不同（C3 收口）" },
  { source: "东财 datacenter 两融", module: "src/fetch/fetch_sectors.js", fields: "DATE SCODE RZYE RZRQYE …", units: "RZYE=元(raw)；bal=亿(展示)", mark: "SECTORS_META.marginVerify", note: "第二源=上交所 queryMargin（sectors_verify，只覆盖沪 60/68）；prevDate 原为周末启发式（C4 走日历）" },
  { source: "腾讯 qt.gtimg 报价", module: "server.js / src/server/ulist_fallback.js / snapshot_core txRow", fields: "f[3]价 f[32]% f[31]额 f[36]量 f[37]额 f[38]换手 f[39]pe f[44]流通市值 f[45]总市值 f[30]时间戳 f[4]昨收 f[5]今开", units: "f[36]=手 f[37]=万元(×1e4→元) f[44]/[45]=亿(×1e8→元) f[30]=YYYYMMDDHHMMSS 北京", mark: "src=tencent", note: "组装唯一实现=ulist_row.makeDiffEntry" },
  { source: "腾讯 fqkline 日K", module: "src/fetch/bars_fetch.js", fields: "行=[date,open,close,high,low,volume,…] f[8]额", units: "v 按代码段混 手/股（688/689 曾给股）⇒ vol_unit 三态校正；f[8]=万元(×1e4→元)", mark: "BARS_META.src", note: "校正只在末根日==快照日时判" },
  { source: "腾讯 zljlr 板块资金", module: "src/fetch/boards_fallback.js", fields: "zljlr 净额", units: "万元(÷1e4→亿，与东财 f62/1e8 同)", mark: "boards fallback", note: "净占比自算=净额÷成交额；拿不到成交额留空" },
  { source: "新浪 MoneyFlow zjlrqs", module: "src/shared/sina_flow.js（URL 垄断）", fields: "netamount 主力净额 ratioamount 净占比 r0_net 超大单 opendate", units: "netamount/r0_net=元；ratioamount=**比率**(×100→% 才与 f184 同)", mark: "flowSrc/mainFlowSrc=sina", note: "解析唯一实现=ulist_row.parseSinaFlow（C1 收口三处内联）；与东财 f62 口径不同、不缩放" },
  { source: "新浪日K", module: "src/fetch/bars_fetch.js", fields: "volume", units: "按代码段 手/股（同腾讯日K，vol_unit 校正）", mark: "BARS_META.src=sina", note: "" },
  { source: "付费 ashareapi /v1/quote", module: "src/fetch/ashare_quote.js", fields: "last open high low volume amount turnover date symbol", units: "volume=**股**(÷100→手) amount=元 turnover=%", mark: "flowSrc 留空等东财/新浪补", note: "975 只整批静默丢 9 只⇒分块 300+到齐断言；P4 交叉验证见字典（MCP 只读）" },
  { source: "付费 ashareapi /v1/fund", module: "src/shared/ashare_flow.js", fields: "main_net main_rank date", units: "main_net=元（与 f62 同口径，直接取用）", mark: "flowSrc=ashareapi", note: "不给 f184/f66⇒留 null 不冒充；只补缺口≤40/轮；与东财差≈2%（实测 sh600667）" },
  { source: "付费 ashareapi /v1/snapshot", module: "src/server/snapshot_paid.js / ulist_paid.js", fields: "amount total_market_cap …", units: "amount=**万元**(与 /v1/quote 差 1e4) total_market_cap=**亿**(×1e8→元)", mark: "mainFlowSrc 一律 null", note: "单位陷阱写在 ulist_row 头注释" },
  { source: "FTShare 网关", module: "src/fetch/ftshare_source.js / ftshare_flow.js / ftshare_boards.js", fields: "eastmoney-stock-flow / eastmoney-sector-flow（f62/f184/f66 同口径代理 60/60 全等）", units: "元 / %（与东财逐字段相等，实测）", mark: "flowSrc=ftshare", note: "trade_date vs date 参数坑：传错静默回最新一天⇒逐条核对返回记录日期" },
  { source: "上交所 queryMargin", module: "src/fetch/sectors_verify.js", fields: "tabType=mxtype 逐只 RZYE", units: "元(raw)", mark: "marginVerify ok:true/false/null", note: "单页硬顶 2000 且 pageNo 无效；只覆盖沪；ok:null≠ok:false" },
  { source: "同花顺 10jqka 龙虎榜", module: "src/fetch/lhb_live.js / src/server/lhb_history.js", fields: "席位买卖额", units: "元", mark: "source=10jqka", note: "盘后披露" },
  { source: "新浪长历史 flows_long（已退役）", module: "（生成器已归档 archive/dev-scripts/_adv_flowfetch.js）", fields: "mainFlow=netamount super=r0_net", units: "元（新浪口径）", mark: "FLOWS_META.source", note: "2026-11-17 实测生产数据根已无此文件，仅 backups/ 存证；因子族台账 L24 仍引用其历史结论" }
];

/* ---------- 纯函数（selftest 靶子） ---------- */
function flowEq(a, b) {
  if (a == null || b == null) return "null";
  return Math.abs(a - b) < 1 ? "eq" : "ne";
}
/** 单位自证比值：amount(元) ÷ (price × vol(手) × 100)。vol/amount 口径正确时≈1。 */
function unitRatio(row) {
  const p = Number(row && row.price), v = Number(row && row.vol), a = Number(row && row.amount);
  if (!(p > 0) || !(v > 0) || !(a > 0)) return null;
  return a / (p * v * 100);
}
function median(arr) {
  const a = arr.filter(x => x != null && isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  return a[a.length >> 1];
}
function loadJson(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }
function histPath(dayCompact) { return path.join(DR.DATA, "history", dayCompact + ".json"); }

/* ---------- 探针 ---------- */
function probeVolUnit() {
  const barsMod = require(path.join(DR.DATA, "daily_bars.js"));
  const bars = barsMod.DAILY_BARS, meta = barsMod.BARS_META || {};
  const day = DK.compactOf(meta.last);
  if (!day || !fs.existsSync(histPath(day))) return { probe: "P1", verdict: "nodata", why: "无同日存档（bars last=" + (meta.last || "-") + "）⇒ 判不了" };
  const h = loadJson(histPath(day));
  const vol = {};
  Object.keys(h.stocks || {}).forEach(c => { vol[c] = h.stocks[c].vol; });
  const clone = JSON.parse(JSON.stringify(bars));
  const r = VU.fixAll(clone, { date: String(h.date), vol: vol });
  return {
    probe: "P1", day: day, verdict: (r.fixed.length === 0 && r.odd.length === 0) ? "ok" : "drift",
    fixed: r.fixed.length, odd: r.odd.length, same: r.same, skipped: r.skipped,
    oddSample: r.odd.slice(0, 5), fixedSample: r.fixed.slice(0, 5)
  };
}
/** P1b：短/长日线末根量逐只一致（2026-11-17 实测曾漂移：短 5 只股 / 长 194 只股）。 */
function lastVolMismatch(S, L) {
  const out = [];
  Object.keys(S || {}).forEach(c => {
    const a = S[c] && S[c].v, b = L && L[c] && L[c].v;
    if (!a || !a.length || !b || !b.length) return;
    if (a[a.length - 1] !== b[b.length - 1]) out.push(c);
  });
  return out;
}
function probeShortLong() {
  const sp = path.join(DR.DATA, "daily_bars.js"), lp = path.join(DR.DATA, "daily_bars_long.js");
  if (!fs.existsSync(sp) || !fs.existsSync(lp)) return { probe: "P1b", verdict: "nodata", why: "缺短/长日线文件" };
  const S = require(sp).DAILY_BARS;
  const lm = require(lp);
  const L = lm.DAILY_BARS_LONG || lm;
  const bad = lastVolMismatch(S, L);
  return { probe: "P1b", verdict: bad.length === 0 ? "ok" : "drift", mismatch: bad.length, sample: bad.slice(0, 8), why: "短/长末根量应逐只相等（单位或写盘顺序漂移都会在这里现形）" };
}
function probeFlowConsistency() {
  const mp = path.join(DR.DATA, "market_latest.json");
  if (!fs.existsSync(mp)) return { probe: "P2", verdict: "nodata", why: "无 market_latest.json" };
  const mk = loadJson(mp);
  const day = DK.compactOf(mk.date);
  if (!day || !fs.existsSync(histPath(day))) return { probe: "P2", verdict: "nodata", why: "无同日存档 " + day };
  const h = loadJson(histPath(day));
  let eq = 0, ne = 0, nul = 0; const srcMix = {}, diffs = [];
  Object.keys(mk.stocks || {}).forEach(c => {
    const a = mk.stocks[c], b = (h.stocks || {})[c];
    const s = a.mainFlowSrc || "(none)";
    srcMix[s] = (srcMix[s] || 0) + 1;
    const v = flowEq(a.mainFlow, b ? b.mainFlow : null);
    if (v === "eq") eq++; else if (v === "ne") { ne++; if (diffs.length < 5) diffs.push(c + ":" + a.mainFlow + "vs" + (b ? b.mainFlow : null) + "(" + s + ")"); } else nul++;
  });
  return { probe: "P2", day: day, verdict: ne === 0 ? "ok" : "mixed", eq: eq, ne: ne, nulls: nul, srcMix: srcMix, diffSample: diffs };
}
function probeUnitSelf() {
  const mp = path.join(DR.DATA, "market_latest.json");
  if (!fs.existsSync(mp)) return { probe: "P3", verdict: "nodata", why: "无 market_latest.json" };
  const mk = loadJson(mp);
  const ratios = Object.keys(mk.stocks || {}).map(c => unitRatio(mk.stocks[c]));
  const med = median(ratios);
  const n = ratios.filter(x => x != null).length;
  return { probe: "P3", day: mk.date, n: n, median: med == null ? null : Number(med.toFixed(4)), verdict: (med != null && med >= 0.9 && med <= 1.1) ? "ok" : "drift", why: "amount÷(price×vol×100) 中位数应≈1（vol=手、amount=元）" };
}
function probeFlowsLong() {
  const live = fs.existsSync(path.join(DR.DATA, "flows_long.js"));
  const backups = ["backups/longhist/data/flows_long.js", "backups/pre_p2_data/frozen_data/flows_long.js"]
    .filter(p => fs.existsSync(path.join(DR.DATA, "..", p)));
  return { probe: "P5", inDataRoot: live, backups: backups, verdict: "ok", why: live ? "仍在生产数据根（新浪口径，与东财不可互换）" : "已退役：生产数据根无此文件，仅备份存证；src 内仅台账/因子族文字引用" };
}
function probeTencentLive(codes) {
  return new Promise(resolve => {
    const q = codes.map(c => (/^6/.test(c) ? "sh" : /^([48]|920)/.test(c) ? "bj" : "sz") + c).join(",");
    https.get("https://qt.gtimg.cn/q=" + q, res => {
      let b = ""; res.on("data", c => b += c);
      res.on("end", () => {
        const out = [];
        codes.forEach(c => {
          const m = b.match(new RegExp("v_" + (/^6/.test(c) ? "sh" : /^([48]|920)/.test(c) ? "bj" : "sz") + c + "=\"([^\"]*)\""));
          if (!m) { out.push({ code: c, verdict: "nodata" }); return; }
          const f = m[1].split("~");
          const row = { price: parseFloat(f[3]), vol: parseFloat(f[36]), amount: parseFloat(f[37]) * 1e4 };
          const r = unitRatio(row);
          out.push({ code: c, volHand: row.vol, amountYuan: row.amount, ratio: r == null ? null : Number(r.toFixed(4)), verdict: (r != null && r >= 0.9 && r <= 1.1) ? "ok" : "drift" });
        });
        resolve({ probe: "P3-live", rows: out, verdict: out.every(x => x.verdict === "ok") ? "ok" : "drift" });
      });
    }).on("error", e => resolve({ probe: "P3-live", verdict: "nodata", why: e.message }));
  });
}

/* ---------- selftest（固定向量，零数据依赖；**静默返回行**，与 pool_scan.selftest 同形状） ----------
 * 接线：test/test_presets_integrity.js ⑧c/⑧d（require 无副作用 + 全行过）；CLI --selftest 才打印。 */
function selftest() {
  const rows = [];
  const chk = (label, ok, extra) => rows.push([label, ok, extra]);
  const bar = v => ({ v: v.slice(), ld: "2026-11-16" });
  const snap = { date: "2026-11-16", vol: { "600000": 1000 } };
  chk("比值≈1 判已是手", VU.fixOne("600000", bar([1000]), snap).why === "已是手");
  const b100 = bar([100000]);
  const r100 = VU.fixOne("600000", b100, snap);
  chk("比值≈100 判股→手且整条÷100", r100.fixed === true && b100.v[0] === 1000, JSON.stringify(r100));
  chk("比值畸形不猜", /存疑/.test(VU.fixOne("600000", bar([5000]), snap).why));
  chk("日期不同不判", /不判/.test(VU.fixOne("600000", bar([1000]), { date: "2026-11-17", vol: { "600000": 1000 } }).why));
  chk("末根量0不判", /不判/.test(VU.fixOne("600000", bar([0]), snap).why));
  chk("flowEq 双null=null", flowEq(null, null) === "null");
  chk("flowEq 容差1元内=eq", flowEq(100, 100.4) === "eq");
  chk("flowEq 超差=ne", flowEq(100, 200) === "ne");
  chk("unitRatio 手/元自证=1", unitRatio({ price: 10, vol: 100, amount: 100000 }) === 1);
  chk("unitRatio 缺项=null", unitRatio({ price: 10, vol: 0, amount: 1 }) === null);
  chk("compactOf  dashed→8位", DK.compactOf("2026-11-17") === "20261117");
  chk("compactOf 坏串=null", DK.compactOf("bad") === null);
  chk("median 偶数取上中位", median([1, 2, 3, 4]) === 3);
  chk("P1b 短/长末根量漂移能认出", lastVolMismatch({ a: { v: [1, 100] } }, { a: { v: [1, 1] } }).join() === "a" && lastVolMismatch({ a: { v: [1, 1] } }, { a: { v: [1, 1] } }).length === 0);
  return rows;
}
/** CLI 面：打印 selftest 行并给退出码（0 全过 / 1 有失败）。 */
function printSelftest() {
  const rows = selftest();
  let fail = 0;
  rows.forEach(r => { if (r[1]) console.log("  ✓ " + r[0]); else { fail++; console.log("  ✗ " + r[0] + (r[2] ? " ｜ " + r[2] : "")); } });
  console.log(fail ? "✗ selftest 失败 " + fail + " 项" : "✓ selftest 全部通过（" + rows.length + " 项）");
  return fail ? 1 : 0;
}

/* ---------- 入口 ---------- */
async function main() {
  const argv = process.argv.slice(2);
  const g = CF.apply(argv, ["--json", "--live", "--selftest"], USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--selftest")) process.exit(printSelftest());
  const results = [probeVolUnit(), probeShortLong(), probeFlowConsistency(), probeUnitSelf(), probeFlowsLong()];
  if (CF.has(argv, "--live")) results.push(await probeTencentLive(["300002", "600667"]));
  const report = { at: new Date().toISOString(), inventory: INVENTORY, probes: results };
  if (CF.has(argv, "--json")) { console.log(JSON.stringify(report, null, 1)); return; }
  console.log("──── 数据源字段口径核查（只读） ────");
  console.log("源清单 " + INVENTORY.length + " 行（单位/语义判据见 docs/数据源与字段口径字典.md）：");
  INVENTORY.forEach(r => console.log("  · " + r.source + " ｜ " + r.units + " ｜ 标记 " + r.mark));
  console.log("探针：");
  results.forEach(r => {
    const { probe, verdict, ...rest } = r;
    console.log("  " + probe + " [" + verdict + "] " + JSON.stringify(rest));
  });
  console.log("P4 付费单位交叉验证不在本工具内做（单消费方纪律）：见字典 §付费源 的 MCP 只读命令与实测记录。");
}
if (require.main === module) main().catch(e => { console.error("field_audit 抛错：" + (e && e.message ? e.message : e)); process.exit(1); });
module.exports = { flowEq, unitRatio, median, lastVolMismatch, INVENTORY, selftest };