#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * cyq_fetch.js — 筹码分布数据生成器（cyq_data.js / cyq_trend.js）
 *
 * 要解决的问题：看板此前**完全没有筹码维度的数据** —— 792 只标的只有价格/资金流/股性/业绩，
 * 而"这只票的筹码是获利盘占优还是套牢盘压顶、成本是集中在窄区间还是散在各处、
 * 近 20 天筹码在收敛还是发散"，一个字段都没有。
 *
 * 筹码分布没有公开查询接口（所有行情软件都是本地从日K + 换手率递推），所以本脚本：
 *   ① 抓腾讯前复权日K（newfqkline，第 8 字段=换手率%；东财 push2his 日K 兜底，f61=换手率）；
 *   ② 用 cyq_core.js 按东财 CYQ 同构算法逐日递推（150 桶、三角分布、换手衰减，严格因果）；
 *   ③ 输出三份文件：
 *        cyq_data.js      —— **首屏按需**：最新一日的筹码快照 + 链级聚合（约 176KB）
 *        cyq_trend.js     —— **按需加载**：近 21 日获利比例/集中度序列（约 158KB）
 *        cyq_bars_long.js —— **服务端专用**（不进 STATIC_ALLOW / 不进壳）：逐日筹码长历史，
 *                            与 daily_bars_long.js 的 DATES_LONG **按位对齐**，供 picks/backtest 回放
 *
 * 用法：
 *   node cyq_fetch.js                 # 全库抓取并写三份文件
 *   node cyq_fetch.js --limit 30      # 调试
 *   node cyq_fetch.js --conc 6        # 并发（默认 5）
 *   node cyq_fetch.js --tail 21       # 趋势天数（默认 21）
 *   node cyq_fetch.js --range 480     # 覆盖累积窗口（默认 0 = 全历史累积，见 cyq_core.js）
 *   node cyq_fetch.js --no-long       # 不写服务端长历史
 *   node cyq_fetch.js --dry           # 只打印样本，不写盘
 *
 * 被 server.js 调用：cyq.refresh(dir)（收盘后每天自动生成一次）
 * 保护：0 只成功 → 不覆盖已有文件；部分成功 → 与已有缓存合并（失败的那几只沿用旧值）
 * ==========================================================================*/
"use strict";
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));

const TZ = require("../shared/tz.js");
const PrevRead = require("./prev_data_read.js");   /* ★ 读上一份生成数据的唯一实现（受限沙箱，不用 eval） */
const fs = require("fs");
const https = require("https");
const vm = require("vm");
const path = require("path");
const Cyq = require("../core/cyq_core.js");
/* ★ 日历来源 daily_bars_long.js 走新鲜读取：收盘链里 doBars 先写、doCyq 再读，
 *   同进程裸 require 会拿到**前一天的交易日历**（后果是筹码长历史与日线轴错位 →
 *   picks 的 cyqOk 轴守卫直接判否 → 筹码因子整体缺席，且不会报错）。 */
const FR = require("../shared/fresh_require.js");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
/* 字符串参数（--out*）不能用 gi：gi 会对文件名做 parseInt → NaN → 静默落回默认名。 */
const gs = (n, d) => { const i = args.indexOf(n); const v = i >= 0 ? args[i + 1] : null; return (v && !String(v).startsWith("--")) ? String(v) : d; };
const has = n => args.indexOf(n) >= 0;
const LIMIT = gi("--limit", 0);
const CONC = gi("--conc", 5);
const FC = require("../shared/fetch_conc.js");   /* ★ P2：并发度可配（链里传 o.conc / 环境变量 CYQ_CONC），默认仍是 5 */
/* 抓取行数：源端对多数标的**硬顶在 641 根**（2024-01-25 起，实测请求 900/1100/1300 都只回 641），
 * 个别标的能给更多。所以这里就按 1300 要，拿到多少算多少。 */
const NEED = gi("--days", 1300);
const RANGE = gi("--range", Cyq.DEFAULT_RANGE);   /* 筹码累积窗口（0=从抓到的第一根起，默认） */
const TAIL = gi("--tail", Cyq.DEFAULT_TAIL);      /* 输出的趋势天数（21 = 含 20 日变化基准日） */
const DRY = has("--dry");
const OUT = gs("--out", "cyq_data.js");
const OUT_TREND = gs("--out-trend", "cyq_trend.js");
const OUT_LONG = gs("--out-long", "cyq_bars_long.js");
const OUT_HIST = gs("--out-hist", "cyq_hist.js");
const NO_TREND = has("--no-trend");
const NO_LONG = has("--no-long");
const NO_HIST = has("--no-hist");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r1 = v => (v == null || !isFinite(v)) ? null : Math.round(v * 10) / 10;
const r2 = v => (v == null || !isFinite(v)) ? null : Math.round(v * 100) / 100;

/* ---------- 标的（与 bars_fetch 同一份来源：presets.js 的全部产业链） ---------- */
function loadCodes() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
    ; this.__list = [];
    for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name }));
  `, sb);
  const seen = {}, out = [];
  (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; out.push(x); } });
  return out;
}
/* 链 → 成员代码（链级筹码聚合用；同一只票属于多条链是正常的） */
function loadChains() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
    ; this.__chains = {};
    for (const k of Object.keys(PRESETS)) this.__chains[k] = PRESETS[k].stocks.map(s => s.code);
  `, sb);
  return sb.__chains || {};
}

/* ---------- HTTP ---------- */
function fetchJson(url, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: headers, timeout: 20000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => d += c);
      r.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("JSON 解析失败 len=" + d.length)); } });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}
const TX_H = { "User-Agent": UA, Referer: "https://gu.qq.com/" };
const EM_H = { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" };
/* 纯文本源（腾讯快照 qt.gtimg.cn 返回的是 `v_sh600000="..."` 这种非 JSON 串） */
function fetchText(url, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: headers, timeout: 20000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      const chunks = [];
      r.on("data", c => chunks.push(c));
      r.on("end", () => resolve(Buffer.concat(chunks).toString("latin1")));   /* GBK 里的数字/ASCII 部分够用 */
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}

/* 市场前缀（含北证）的唯一实现：`src/shared/market_of.js`（原 6 处拷贝已漂移，2026-10-08 收敛）。
 * 北证实测：920961 用 sz 前缀空、bj 前缀 640 根（腾讯与新浪两个源均如此）。 */
const MO = require("../shared/market_of.js"); const mktOf = MO.prefixOf;   /* ★ C2：secid 也走唯一实现 */

/* 源①：腾讯前复权日K（行 = [日期, 开, 收, 高, 低, 量(手), {}, 换手率(%), 成交额(万), ...]）
 * 换手率字段位置是本脚本的关键前提，实测校验：sh600519 2026-09-16 量 26235 手 ÷ 换手 0.21%
 * ⇒ 流通股本 12.49 亿股（茅台流通盘 12.56 亿）⇒ 第 8 字段确为换手率(%)。 */
async function fetchTX(code, need) {
  const sym = mktOf(code) + code;
  const j = await fetchJson("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" +
    sym + ",day,,," + need + ",qfq", TX_H);
  const node = j && j.data && j.data[sym];
  const kl = node && (node.qfqday || node.day);
  if (!Array.isArray(kl) || kl.length < 60) return null;
  const bars = kl.map(x => {
    const f = Array.isArray(x) ? x : String(x).split(",");
    return { d: String(f[0]).slice(0, 10), o: parseFloat(f[1]), c: parseFloat(f[2]),
      h: parseFloat(f[3]), l: parseFloat(f[4]), v: parseFloat(f[5]), tr: parseFloat(f[7]) };
  }).filter(x => x.d && isFinite(x.c) && isFinite(x.h) && isFinite(x.l));
  if (bars.length < 60) return null;
  return { src: "tencent", bars: bars };
}

/* 源②：东财日K（fields2 第 11 项 f61 = 换手率；fqt=1 前复权，与腾讯口径一致） */
async function fetchEM(code, need) {
  const secid = MO.secidOf(code);
  const url = "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=" + secid +
    "&klt=101&fqt=1&beg=0&end=20500101&lmt=" + need +
    "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61";
  const j = await fetchJson(url, EM_H);
  const kl = j && j.data && j.data.klines;
  if (!Array.isArray(kl) || kl.length < 60) return null;
  const bars = kl.map(line => {
    const f = String(line).split(",");
    return { d: String(f[0]).slice(0, 10), o: parseFloat(f[1]), c: parseFloat(f[2]),
      h: parseFloat(f[3]), l: parseFloat(f[4]), v: parseFloat(f[5]), tr: parseFloat(f[10]) };
  }).filter(x => x.d && isFinite(x.c) && isFinite(x.h) && isFinite(x.l));
  if (bars.length < 60) return null;
  return { src: "em", bars: bars };
}

/* 源①-b：腾讯快照（**当根**换手率的第二来源，四十四轮新增）
 * 为什么需要它：筹码分布完全建立在"日K + 换手率"上，换手率错一点整条分布就偏。
 *   而日K 第 8 字段偶发缺失/为 0（源端问题），此时当日筹码增量会算成 0 ⇒ 分布当天不更新，
 *   且**不会报错**。历史上留的兜底是东财 push2his 日K 的 f61 —— 实测开发机上 `socket hang up`，
 *   等于没有兜底（本轮把可达的备选源逐个量过，见 `--verify-turnover`）。
 * 这个源能给什么：换手率字段（%）**与流通市值**（÷价 = 流通股本）——所以当换手率字段也缺时，
 *   还能用"当日成交量(手)×100 ÷ 流通股本"独立算一遍。
 * 边界：**只能补最后一根**（快照没有历史），所以它替换不了主源，只在主源缺字段时兜住当天。 */
async function fetchTXSnap(code) {
  const sym = mktOf(code) + code;
  const txt = await fetchText("https://qt.gtimg.cn/q=" + sym, TX_H);
  const p = String(txt).split("~");
  if (p.length < 45) return null;
  const dt = String(p[30] || "");                       /* YYYYMMDDHHMMSS */
  const day = dt.length >= 8 ? dt.slice(0, 4) + "-" + dt.slice(4, 6) + "-" + dt.slice(6, 8) : null;
  const price = parseFloat(p[3]);
  const mcap = parseFloat(p[44]);                       /* 流通市值（亿元） */
  return { day: day, tr: parseFloat(p[38]), price: price,
    floatShares: mcap > 0 && price > 0 ? mcap * 1e8 / price : null };
}

async function fetchOne(code) {
  const bars = await require("./academic_data.js").bars(code, 60, true);
  if (bars) return { src: "academic", bars };
  for (let t = 0; t < 2; t++) {
    try { const a = await fetchTX(code, NEED); if (a) return a; } catch (e) { /* 降级 */ }
    await sleep(250);
  }
  try { const b = await fetchEM(code, NEED); if (b) return b; } catch (e) { /* 放弃 */ }
  return null;
}

/* 末根换手率缺失/为 0 ⇒ 用腾讯快照补（只有**日期一致**时才补，绝不拿今天的数据去填昨天的根）。
 * 返回 "snap-field" / "snap-calc" / null，供 run() 计数（计数会写进 meta，异常能被看见）。
 * `snapFn` 可注入 —— 测试里用一个假快照离线验证三条分支（补字段 / 量÷股本 / 日期不符则拒绝）。 */
/* 补值的**判定逻辑**（纯函数，便于离线测试）：给定末根 bar 与快照，决定补不补、怎么补。
 * 返回 { how, tr } 或 null。三条规则：本来有值 → 不补；日期不一致 → 不补；
 * 字段可用 → 用字段；字段也没有但量/股本可用 → 用量 ÷ 流通股本算。 */
function patchDecision(last, s) {
  if (!last || !isFinite(last.tr) || last.tr <= 0) {
    if (s && s.day && s.day === last.d) {
      if (isFinite(s.tr) && s.tr > 0) return { how: "snap-field", tr: s.tr };
      if (s.floatShares > 0 && isFinite(last.v) && last.v > 0) return { how: "snap-calc", tr: last.v * 100 / s.floatShares };
    }
  }
  return null;
}
async function patchLastTurnover(res, code, snapFn) {
  if (!res || !Array.isArray(res.bars) || !res.bars.length) return null;
  const last = res.bars[res.bars.length - 1];
  if (isFinite(last.tr) && last.tr > 0) return null;
  let s = null;
  try { s = await (snapFn || fetchTXSnap)(code); } catch (e) { return null; }
  const d = patchDecision(last, s);
  if (!d) return null;
  last.tr = d.tr;
  return d.how;
}

/* --verify-turnover N：把"第二来源到底同不同口径"做成**可复现的测量**（而不是只在研究脚本里量一次）。
 * 判据（预注册）：当日换手率与主源绝对差 ≤0.02pp 视为同口径；不一致的要把日期打出来（停牌会差很多）。 */
async function verifyTurnover(n) {
  const codes = loadCodes().map(x => x.code);
  const step = Math.max(1, Math.floor(codes.length / Math.max(1, n)));
  const sample = codes.filter((_, i) => i % step === 0).slice(0, n);
  console.log("[verify] 抽样 " + sample.length + " 只（池 " + codes.length + " 只）比较两个来源的**当日换手率**");
  const diffs = [], rows = [];
  for (const code of sample) {
    let a = null, b = null, err = "";
    /* 注意：fetchTX 有 `bars.length < 60` 的守卫 ⇒ 这里必须按 NEED 要，传 10 会被判成"取不到" */
    try { a = await fetchTX(code, NEED); } catch (e) { err = e.message; }
    await sleep(60);
    try { b = await fetchTXSnap(code); } catch (e) { err = err || e.message; }
    const ab = a && a.bars[a.bars.length - 1];
    if (ab && b && b.day === ab.d && isFinite(ab.tr) && isFinite(b.tr)) {
      const d = Math.abs(ab.tr - b.tr);
      diffs.push(d);
      rows.push({ code: code, day: ab.d, main: ab.tr, snap: b.tr, diff: d });
    } else {
      rows.push({ code: code, day: ab ? ab.d : null, main: ab ? ab.tr : null, snap: b ? b.tr : null,
        diff: null, note: err || (!ab ? "主源取不到" : (b && b.day !== ab.d ? "日期不一致（停牌/源端滞后）" : "缺数据")) });
    }
    await sleep(60);
  }
  const ok = diffs.slice().sort((x, y) => x - y);
  const within = k => (diffs.filter(v => v <= k).length / (diffs.length || 1) * 100).toFixed(0) + "%";
  console.log("[verify] 可比 " + diffs.length + " 只 | 中位差 " + (ok.length ? ok[Math.floor(ok.length / 2)].toFixed(3) : "—") +
    "pp | 最大 " + (ok.length ? ok[ok.length - 1].toFixed(3) : "—") + "pp | ≤0.02pp " + within(0.02) + " | ≤0.05pp " + within(0.05));
  rows.filter(r => r.diff == null || r.diff > 0.02).forEach(r => console.log("   ⚠ " + r.code + " 主源 " + r.main + " 快照 " + r.snap + " 日期 " + r.day + " " + (r.note || "")));
  return { n: sample.length, comparable: diffs.length, median: ok.length ? ok[Math.floor(ok.length / 2)] : null,
    max: ok.length ? ok[ok.length - 1] : null, within002: diffs.length ? diffs.filter(v => v <= 0.02).length / diffs.length : null, rows: rows };
}

/* ---------- 单只打包 ----------
 * 严格因果：t 日的筹码分布只用 bars[0..t]（窗口尾部是 t），不含任何未来数据。
 * ★ 一次算**全序列**（0..N-1），再切尾巴给快照/趋势 —— 因为逐日递推的成本很低
 *   （实测 641 根全序列 ~48ms/只，792 只约 40 秒），而服务端长历史需要每一天的值。 */
function packStock(bars, opts) {
  const o = opts || {};
  const range = o.range == null ? RANGE : o.range;
  const tail = o.tail == null ? TAIL : o.tail;
  const full = Cyq.calcSeries(bars, { range: range, tail: bars.length });
  if (!full.length) return null;
  const series = full.slice(-tail);
  const win = range ? bars.slice(-range) : bars;
  let cum = 0, n = 0;
  for (const b of win) { if (isFinite(b.tr)) { cum += b.tr; n++; } }
  const snap = Cyq.summarize(series, bars[bars.length - 1].c, { lag5: 5, lag20: 20 });
  if (!snap) return null;
  snap.turn = r2(bars[bars.length - 1].tr);
  snap.tcum = r2(cum);
  /* 窗口累计换手不足 100% ⇒ 窗口外的老筹码被硬截断，分布不可信（如实标出，前端不显示）
   * 停牌/次新股常见：这类标的的筹码不是"没有"，而是**这只算法在这只票上不成立**。 */
  snap.lowTurn = cum > 0 && cum < 100;
  snap.bars = bars.length;
  const tw = [], tk = [], td = [];
  series.forEach(r => {
    tw.push(r.w == null ? null : r1(r.w * 100));
    tk.push(r.k90 == null ? null : Math.round(r.k90 * 1000));
    td.push(r.d);
  });
  /* 长历史序列（服务端专用）：获利比例 ×10 的整数（136 = 13.6%）、90% 集中度 ×1000 的整数（111 = 11.1%） */
  const fw = [], fk = [], fp = [], fd = [];
  full.forEach(r => {
    fw.push(r.w == null ? null : Math.round(r.w * 1000));   /* 千分之一精度，够用且省字节 */
    fk.push(r.k90 == null ? null : Math.round(r.k90 * 1000));
    /* ★ P0（2026-10-04）：筹码峰**逐日**序列。此前长历史只留 w/k 两个数，
     *   峰位（筹码最密集的价位）被丢掉 ⇒ 做不了"筹码搬家/峰位迁移"这类形态分析。
     *   峰位是绝对价格，按分保存（2 位小数）与快照 pk 同精度。 */
    fp.push(r.pk == null ? null : Math.round(r.pk * 100));
    fd.push(r.d);
  });
  /* 筹码峰直方图（展示用）：末根K线的 150 桶 → **合并成 50 桶并按该股自身峰值量化到 0~99**。
   * 为什么只留形状：150 桶 × 792 只的原始占比是 400KB+ 级别，而人眼在详情里看的是"峰在哪、
   * 离现价多远、上下方各有多少筹码"—— 归一化后这些信息全在，跨股比**绝对量**则本来就没有意义
   * （每只票流通盘不同），这一点写在数据文件头里，避免被误读。
   * ★ P1（2026-10-04）：同时给出**形态判读**（`p` = analyzePeaks 的输出）。判据在内核里，
   *   前端只显示不判定 —— 与 RISK_HINT / wBand / kBand 同一处置（"唯一实现"不下放到界面）。 */
  let hist = null;
  try {
    const H = Cyq.calcAt(bars, bars.length - 1, range, 3, true);
    if (H && H.hist && Array.isArray(H.hist.ratios)) {
      const R = H.hist.ratios, SHOW = 50, per = Cyq.BUCKETS / SHOW;
      const merged = [];
      for (let j = 0; j < SHOW; j++) {
        let s = 0;
        for (let k = Math.floor(j * per); k < Math.floor((j + 1) * per) && k < R.length; k++) s += R[k] || 0;
        merged.push(s);
      }
      const mx = Math.max.apply(null, merged) || 1;
      const q = merged.map(v => Math.round(v / mx * 99));
      hist = { lo: H.hist.lo, hi: H.hist.hi, r: q, p: Cyq.analyzePeaks(q) };
      /* ⚠ 这里的 `p` 用的是内核默认阈值（`Cyq.DENSE_MAX`）；`run()` 会在全库量完
       *   spread 中位数之后**重算一遍**、把标定值写进 `p` 与数据头。
       *   保留这一行是为了让 `packStock` 单独调用时也自洽（测试/研究脚本不看 run()）。 */
    }
  } catch (e) { hist = null; }
  /* 快照带形态摘要（用**内核默认阈值** —— `run()` 标定完全库后会用标定值覆盖一次；
   * 保留这一手是为了让 `packStock` 单独调用时也自洽：测试与研究脚本只看它）。 */
  const sum0 = shapeSummary(hist);
  if (sum0) { snap.shape = sum0.shape; snap.dense = sum0.dense; snap.pks = sum0.pks; }
  return { snap: snap, tw: tw, tk: tk, td: td, fw: fw, fk: fk, fp: fp, fd: fd, hist: hist, bars: bars.length, src: o.src || "tencent" };
}

/* 形态摘要（快照三个短字段）的**唯一实现**：直方图判读 + 显示桶号 → 价格。
 * 为什么单独抽出来：主路径（标定那趟）与兜底路径都要写这三个字段，抄两份迟早漂开。 */
function shapeSummary(h) {
  if (!h || !h.p || !h.p.shape) return null;
  const top = (h.p.peaks || []).slice().sort((a, b) => (b.rel || 0) - (a.rel || 0)).slice(0, 3)
    .map(q => h.lo + (h.hi - h.lo) / 149 * (3 * q.i + 1));
  return { shape: h.p.shape, dense: h.p.dense ? 1 : 0, pks: top.length ? top.map(v => r2(v)).join(",") : null };
}

/* ---------- 交易日历（趋势数组按位对齐的唯一依据） ----------
 * 各股交易日取并集、只留覆盖 ≥50% 标的的日期（滤掉个别脏日期），再取最后 tail 天。
 * 停牌股在对齐时补 null —— 与 bars_fetch 的做法一致，避免"下标 ↔ 日期"错位。 */
function buildCalendar(dates, pool, tail) {
  const cnt = {};
  dates.forEach(list => { (list || []).forEach(d => { cnt[d] = (cnt[d] || 0) + 1; }); });
  const min = Math.max(1, Math.floor(pool * 0.5));
  const all = Object.keys(cnt).filter(d => cnt[d] >= min).sort();
  return all.slice(-tail);
}

/* 把某股的序列按日历对齐（缺失位置补 null） */
function alignTo(cal, td, arr) {
  const map = {};
  (td || []).forEach((d, i) => { map[d] = arr[i]; });
  return cal.map(d => (d in map ? map[d] : null));
}

/* ---------- 与日线长历史共用的交易日历 ----------
 * 回放要能把筹码序列与 picks 的 `bars[code].c[dayIdx]` **按同一个下标**对上，
 * 所以长历史的日期不能再自己造一份：直接复用 daily_bars_long.js 的 DATES_LONG
 * （那是 bars_fetch 从真实交易日并集里生成、并已按位对齐到 c/o/h/l 的日历）。
 * 拿不到就退回"自建日历"并**在 meta 里写明**（alignedTo），绝不假装对齐过。 */
function loadDailyCalendar() {
  try {
    const m = FR.freshRequire(path.join(DATA, "daily_bars_long.js"));
    const cal = m && m.DATES_LONG;
    if (Array.isArray(cal) && cal.length > 60) return { cal: cal.slice(), source: "DATES_LONG" };
    return { cal: null, source: null, error: "daily_bars_long.js 没有 DATES_LONG" };
  } catch (e) { return { cal: null, source: null, error: "daily_bars_long.js 未生成：" + e.message }; }
}

/* ---------- 服务端长历史（cyq_bars_long.js） ----------
 * 为什么必须有它：筹码算法是**因果**的（t 日只用 ≤t 的数据），所以只要有"日K+换手率"历史，
 * 任何一天的筹码分布都能重算 —— 但看板那份只留近 21 天，不足以做回放（20 日口径要 ≥12 个非重叠窗口）。
 * 这份文件把**每一天**的获利比例与 90% 集中度留档，并与 DATES_LONG 按位对齐，
 * 供 picks/backtest 直接按下标取用。
 * ⚠ 与 daily_bars_long.js / index_bars.js 同规矩：**不进 STATIC_ALLOW、不进 sw 壳缓存**
 *   （它不该被浏览器拉到，pack_deploy 的审计会硬校验这一点）。 */
function renderLong(result, cal, meta) {
  const codes = Object.keys(result).sort();
  const rows = codes.map(c => {
    const r = result[c];
    const w = alignTo(cal, r.fd, r.fw).map(v => v == null ? "null" : String(v));
    const k = alignTo(cal, r.fd, r.fk).map(v => v == null ? "null" : String(v));
    const p = alignTo(cal, r.fd, r.fp).map(v => v == null ? "null" : String(v));
    return '"' + c + '":{"w":[' + w.join(",") + '],"k":[' + k.join(",") + '],"pk":[' + p.join(",") + "]}";
  });
  return "/* " + OUT_LONG + " — 筹码逐日长历史（由 cyq_fetch.js 于 " + TZ.isoLocal() + " 生成）\n" +
    " * **服务端专用**（picks/backtest 的筹码回放基础）：故意不进 STATIC_ALLOW、不进 sw 壳缓存 ——\n" +
    " * 浏览器只用 cyq_data.js（最新快照）与 cyq_trend.js（近 21 日），这两份都在白名单里。\n" +
    " * 日期轴：" + (meta.alignedTo === "DATES_LONG" ? "与 daily_bars_long.js 的 DATES_LONG **按位对齐**（可直接用同一个 dayIdx 取价格与筹码）"
      : "**自建日历**（daily_bars_long.js 不可用：" + meta.alignedToError + "）") + "\n" +
    " * CYQ_BARS_LONG[code].w = 各日获利比例 ×1000 的整数（136 = 13.6%）；.k = 各日 90% 集中度 ×1000（111 = 11.1%）；\n" +
    " *   .pk = 各日**筹码峰价格** ×100 的整数（817 = 8.17 元，与快照 cyq_data.js 的 pk 同精度）；\n" +
    " *   三者都按 DATES_LONG 逐位对齐，停牌/未上市日补 null。窗口 " + meta.range + " 根（0=从抓到的第一根累积，akshare 口径）、桶数 " + meta.buckets + "、算法 " + meta.algo + "。\n" +
    " *   ⚠ .pk 是**绝对价格**（其余两个是比例）⇒ 做峰位迁移分析时，涨跌本身就会带动它，\n" +
    " *   必须与同期价格/收益率一起读（tools/cyq_peak_migrate.js 的做法），不能单独当信号。\n" +
    " * 严格因果：第 t 天的值只用 ≤t 的日K与换手率（见 test_cyq.js 的「追加未来K线后历史值不变」断言）。\n" +
    " * ⚠ 到 " + meta.calendarLast + " 为止共 " + meta.days + " 天；源端日K上限约 641 根（2024-01-25 起），更早的日期**没有**筹码值（null）。\n" +
    " * 用途：`node picks_core.js --screen`（把 4 个筹码候选因子放上 IC / 四关 / 成本门槛检验台）\n" +
    " *       与将来任何需要「那一天筹码是多少」的回放。**不是**选股依据 —— 本轮测出来的方向多数与先验相反。\n" +
    " */\n" +
    "const CYQ_BARS_META_LONG = " + JSON.stringify(meta) + ";\n" +
    "const CYQ_BARS_LONG = {\n" + rows.join(",\n") + "\n};\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { CYQ_BARS_LONG: CYQ_BARS_LONG, CYQ_BARS_META_LONG: CYQ_BARS_META_LONG };\n";
}

/* ---------- 写文件 ---------- */
function jsonNum(v) { return v == null || !isFinite(v) ? "null" : String(v); }

function renderData(result, chainsAgg, meta) {
  const codes = Object.keys(result).sort();
  const rows = codes.map(c => {
    const r = result[c], s = r.snap;
    const f = ['"d":"' + (s.d || "") + '"',
      '"w":' + jsonNum(s.w), '"ac":' + jsonNum(s.ac), '"dev":' + jsonNum(s.dev),
      '"l90":' + jsonNum(s.l90), '"h90":' + jsonNum(s.h90), '"k90":' + jsonNum(s.k90),
      '"l70":' + jsonNum(s.l70), '"h70":' + jsonNum(s.h70), '"k70":' + jsonNum(s.k70),
      '"pk":' + jsonNum(s.pk),
      '"tw5":' + jsonNum(s.tw5), '"tw20":' + jsonNum(s.tw20), '"tk20":' + jsonNum(s.tk20),
      '"pos":' + jsonNum(s.pos), '"turn":' + jsonNum(s.turn), '"tcum":' + jsonNum(s.tcum),
      '"n":' + (s.n == null ? "null" : s.n)];
    /* ★ 形态三个短字段（2026-10-05）：只在真有判读时写 ⇒ 老快照/无直方图的标的不会多出 null 键 */
    if (s.shape) {
      f.push('"shape":"' + s.shape + '"');
      f.push('"dense":' + (s.dense ? 1 : 0));
      if (s.pks) f.push('"pks":"' + s.pks + '"');
    }
    if (s.lowTurn) f.push('"lowTurn":1');
    if (r.stale) f.push('"stale":1');
    return '"' + c + '":{' + f.join(",") + "}";
  });
  const chains = Object.keys(chainsAgg || {}).sort().map(k => {
    const g = chainsAgg[k], sc = g.shapeCnt || {};
    return '"' + k + '":{"n":' + g.n + ',"pool":' + g.pool + ',"w":' + jsonNum(g.w) + ',"k90":' + jsonNum(g.k90) +
      ',"tw5":' + jsonNum(g.tw5) + ',"conv":' + g.conv + ',"div":' + g.div + ',"deep":' + g.deep +
      ',"shape":{"single":' + (sc.single || 0) + ',"double":' + (sc.double || 0) + ',"multi":' + (sc.multi || 0) + ',"dense":' + (sc.denseN || 0) + "}" +
      ',"band":"' + g.band + '","kBand":"' + g.kBand + '","enough":' + (g.enough ? 1 : 0) + "}";
  });
  const M = Object.keys(meta).map(k => {
    const v = meta[k];
    return '"' + k + '":' + (v === null || v === undefined ? "null" : JSON.stringify(v));
  });
  return "/* " + OUT + " — 筹码分布快照（由 cyq_fetch.js 于 " + TZ.isoLocal() + " 生成）\n" +
    " * 数据源：academic " + (meta.src.academic || 0) + " 只 / 腾讯前复权日K(含换手率) " + meta.src.tencent + " 只 / 东财兜底 " + meta.src.em + " 只 | 股票数 " + codes.length + "\n" +
    " * 算法：" + meta.algo + "；累积窗口 " + meta.range + " 根日K（0=从抓到的第一根起）；桶数 " + meta.buckets + "\n" +
    " * 字段：d=末根K线日期 w=获利比例(%) ac=平均成本 dev=现价对平均成本乖离(%) \n" +
    " *      l90/h90/k90=90%成本区间与集中度(%) pk=筹码峰价格 l70/h70/k70=70%区间与集中度(%)\n" +
    " *      tw5/tw20=获利盘5/20日变化(pp) tk20=集中度20日变化(pp,负=收敛) pos=现价在90%区间中的位置(0下沿~1上沿)\n" +
    " *      turn=当日换手率(%) tcum=窗口累计换手率(%) n=参与计算的天数 lowTurn=窗口累计换手<100%(分布不可信)\n" +
    " *      stale=末根K线早于最新交易日(停牌)\n" +
    " *      ★ shape=峰形(single|double|multi) dense=1/0(最窄峰半高宽≤denseMax) pks=前3个峰的价格(逗号分隔，按峰高降序)\n" +
    " *        —— 这三个是**形态判读的摘要**（完整判读 p 在 cyq_hist.js）：主表/链级榜/手机卡片读它们，\n" +
    " *        判据仍只有一份（cyq_core.analyzePeaks），前端不判定。缺 shape 的标的=本次没算出直方图。\n" +
    " * risk=风控提示（来源=证据台账 L26，阈值/数值都不在前端写死）：获利盘 ≥ wHigh 时提示" +
    "「双向波动同时放大」——持仓页与个股筹码块共用；它只是提示，未进预警规则与排序\n" +
    " * CYQ_CHAINS：链级中位筹码画像（w=链内中位获利比例 k90=中位集中度 conv/div=20日收敛/发散只数 deep=获利盘<15%只数\n" +
    " *              shape={single,double,multi,dense}=链内各形态只数（★ 2026-10-05 新增）\n" +
    " *              enough=样本≥3 才可读；n=有数据的只数 pool=链内总只数）\n" +
    " * 口径与局限（务必随数据一起读）：\n" +
    " *   ① 筹码分布是**本地递推**出来的（没有公开接口），本文件与任何软件的数字都可能因窗口/复权口径不同而不同；\n" +
    " *   ② 前复权口径 ⇒ 历史价位被折算到今天的价格基准，与当前价可比；\n" +
    " *   ③ 窗口截断：窗口外残留老筹码被丢弃（窗口累计换手越低越严重，已用 lowTurn 标出）；\n" +
    " *   ④ 本文件是**描述性统计**，不含任何「筹码集中=要涨」式的因果主张，也**尚未进入选股排序/信号/预警**。\n" +
    " * 用途：看板主表「获利盘%」列 / 个股详情「🧱 筹码分布」块 / 工具栏「🧱 筹码」链级面板。\n" +
    " */\n" +
    "var CYQ_META = " + "{" + M.join(",") + "};\n" +
    "var CYQ = {\n" + rows.join(",\n") + "\n};\n" +
    "var CYQ_CHAINS = {\n" + chains.join(",\n") + "\n};\n" +
    "if (typeof window !== \"undefined\") { window.CYQ_META = CYQ_META; window.CYQ = CYQ; window.CYQ_CHAINS = CYQ_CHAINS; }\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { CYQ: CYQ, CYQ_META: CYQ_META, CYQ_CHAINS: CYQ_CHAINS };\n";
}

function renderTrend(result, cal, meta) {
  /* 只有拿到趋势序列的标的才写进去（沿用旧快照的标的没有序列，写一排 null 只是白占体积） */
  const codes = Object.keys(result).filter(c => result[c].tw && result[c].tw.length).sort();
  const rows = codes.map(c => {
    const r = result[c];
    const w = alignTo(cal, r.td, r.tw).map(v => v == null ? "null" : String(v));
    const k = alignTo(cal, r.td, r.tk).map(v => v == null ? "null" : String(v));
    return '"' + c + '":{"w":[' + w.join(",") + '],"k":[' + k.join(",") + "]}";
  });
  return "/* " + OUT_TREND + " — 筹码趋势序列（由 cyq_fetch.js 于 " + TZ.isoLocal() + " 生成）\n" +
    " * **按需加载**（打开工具栏「🧱 筹码」面板或个股详情筹码块时才拉），首屏不加载。\n" +
    " * CYQ_TDATES = 最近 " + cal.length + " 个交易日（升序，覆盖≥50%标的的日期）；\n" +
    " * CYQ_TREND[code].w = 各日获利比例(%)；.k = 各日 90% 集中度(×1000 的整数，131 = 13.1%)；停牌日补 null。\n" +
    " * 与 cyq_data.js 同一次运行生成，字段口径一致（窗口 " + meta.range + " 根 / 桶数 " + meta.buckets + "）。\n" +
    " */\n" +
    "var CYQ_TDATES = " + JSON.stringify(cal) + ";\n" +
    "var CYQ_TREND = {\n" + rows.join(",\n") + "\n};\n" +
    "if (typeof window !== \"undefined\") { window.CYQ_TDATES = CYQ_TDATES; window.CYQ_TREND = CYQ_TREND; }\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { CYQ_TDATES: CYQ_TDATES, CYQ_TREND: CYQ_TREND };\n";
}

/* ---------- 筹码峰直方图（按需加载） ----------
 * 只留**形状**：50 个桶、按该股自身峰值量化到 0~99（峰值恒为 99）。
 * 所以：可以看"峰在哪、离现价多远、上下方各堆了多少"，**不能跨股比绝对量**（流通盘不同）。
 * 客户端把桶号还原成价格：step = (hi − lo) / 149，第 j 个显示桶的中心价 = lo + step × (3j + 1)。 */
function renderHist(result, meta, denseMax) {
  const codes = Object.keys(result).filter(c => result[c].hist && result[c].hist.r).sort();
  const rows = codes.map(c => {
    const h = result[c].hist;
    /* ★ P1：形态判读（analyzePeaks 的输出）随直方图一起下发 ⇒ 前端只显示不判定。
     *   `p` 的判据全部在内核里，同一份数据在 test_cyq.js 与看板上读到的是同一个结论。 */
    return '"' + c + '":{"lo":' + h.lo + ',"hi":' + h.hi + ',"r":"' + h.r.join(",") + '"' +
      ',"p":' + (h.p ? JSON.stringify(h.p) : "null") + "}";
  });
  return "/* " + OUT_HIST + " — 筹码峰直方图（由 cyq_fetch.js 于 " + TZ.isoLocal() + " 生成）\n" +
    " * **按需加载**（打开个股详情的「🧱 筹码分布」块才拉），首屏不加载。\n" +
    " * CYQ_HIST[code] = { lo, hi, r, p }：lo/hi = 150 桶价格域的上下沿；r = **50 个桶**的占比（逗号分隔的整数）。\n" +
    " * ⚠ r 已按**该股自身峰值**量化到 0~99（峰值恒为 99）⇒ 只能看形状（峰位/上下方筹码厚度），\n" +
    " *   **不能跨股比绝对量**；也不能把 r 当成比例相加（那是量化后的相对高度）。\n" +
    " * 还原价格：step = (hi − lo) / 149；第 j 桶（j=0..49）覆盖原 3 桶，中心价 = lo + step × (3j + 1)。\n" +
    " * p = **形态判读**（P1，判据在 cyq_core.analyzePeaks，前端只显示不判定）：\n" +
    " *   { shape:single|double|multi, nPeaks, peaks:[{i,rel}], rawPeaks, maxPeak:{i}, valley, spread, dense }\n" +
    " *   —— i 是显示桶号（同“还原价格”的公式）、rel 是该峰相对最高峰的占比（判据要求 ≥0.5 才算一个\n" +
    " *   独立的峰，否则筹码尾巴上的小起伏会把几乎每只票都判成“多峰”）、rawPeaks 是未过滤的检出峰数、\n" +
    " *   maxPeak 是已检出峰里最高的那个（按高度降序选 ⇒ 它就是直方图的最大桶，含平台取中点）、\n" +
    " *   valley 是双峰之间的谷相对较低峰的高度（越小越“掏空”）、\n" +
    " *   spread = 最窄峰的半高全宽/全宽，dense = (spread ≤ CYQ_HIST_META.denseMax)。\n" +
    " *   ⚠ denseMax = " + denseMax + " 是**实测标定**的（全库 spread 的中位数，不是抄来的经验值）；\n" +
    " *   meta 里原样带着它，读的人不必猜阈值是哪来的。\n" +
    " *   ⚠ 只是**形状描述**（峰有几个、在哪、宽窄），不含任何“双峰必涨”式主张，也未进排序。\n" +
    " * 口径与 cyq_data.js 完全一致（同一次运行、同一窗口与桶数）：窗口 " + meta.range + " 根 / 桶数 " + meta.buckets + "。\n" +
    " */\n" +
    "var CYQ_HIST_META = " + JSON.stringify({ gen: meta.gen, last: meta.last, n: codes.length, pool: meta.pool, buckets: meta.buckets, show: 50, range: meta.range, algo: meta.algo, denseMax: denseMax }) + ";\n" +
    "var CYQ_HIST = {\n" + rows.join(",\n") + "\n};\n" +
    "if (typeof window !== \"undefined\") { window.CYQ_HIST_META = CYQ_HIST_META; window.CYQ_HIST = CYQ_HIST; }\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { CYQ_HIST: CYQ_HIST, CYQ_HIST_META: CYQ_HIST_META };\n";
}

/* ---------- 读已有缓存（合并用） ---------- */
function readExisting(outPath, constName) {
  /* ★ 解析走 `prev_data_read.js` 的受限沙箱 —— 原来这里用 `eval`，与"别处一律 vm"的自身口径冲突。 */
  return PrevRead.readConst(outPath, constName);
}
function readExistingArr(outPath, constName) {
  try {
    const txt = fs.readFileSync(outPath, "utf8");
    const re = new RegExp("const " + constName + "\\s*=\\s*(\\[[^\\]]*\\])");
    const m = txt.match(re);
    return m ? JSON.parse(m[1].replace(/;/g, "")) : null;
  } catch (e) { return null; }
}

function nowMinutes() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }

/* ---------- 主流程 ---------- */
async function run(opts) {
  const o = opts || {};
  const range = o.range == null ? RANGE : o.range;
  const tail = o.tail == null ? TAIL : o.tail;
  const targets = loadCodes();
  const list = LIMIT ? targets.slice(0, LIMIT) : targets;
  const started = Date.now();
  const C = FC.resolve({ conc: o.conc, envName: "CYQ_CONC", cli: CONC });   /* ★ P2：链可调并发，默认 5 */
  console.log("[cyq] 标的 " + list.length + " 只 | 每只抓 " + NEED + " 行 | 筹码窗口 " + range + " 根 | 趋势 " + tail + " 天 | 并发 " + C);
  const raw = {}, srcStat = { academic: 0, tencent: 0, em: 0 }, patchStat = { "snap-field": 0, "snap-calc": 0 };
  const fail = [];
  let idx = 0, ok = 0;
  async function worker() {
    while (idx < list.length) {
      const t = list[idx++];
      const got = await fetchOne(t.code);
      await sleep(70 + Math.floor(Math.random() * 60));
      if (!got) { fail.push(t.code + " " + t.name); continue; }
      /* ★ 末根换手率缺失/为 0 ⇒ 用腾讯快照补当根（只有日期一致才补；补不动就照原样走，
       *   由 lowTurn/低换手审计把它标出来，绝不编数）。计数进 meta，异常能被看见。 */
      try {
        const how = await patchLastTurnover(got, t.code);
        if (how) patchStat[how] = (patchStat[how] || 0) + 1;
      } catch (e) { /* 补不上不影响主流程 */ }
      raw[t.code] = got;
      srcStat[got.src]++;
      ok++;
      if (idx % 100 === 0 || idx === list.length) console.log("  进度 " + idx + "/" + list.length + " 成功 " + ok + " 失败 " + fail.length);
    }
  }
  await Promise.all(Array.from({ length: C }, worker));

  if (!Object.keys(raw).length) {
    console.log("[cyq] ⚠️ 无数据，未覆盖 " + OUT + "（保护已有文件）");
    return { count: 0, saved: false, reason: "zero-success-protected" };
  }
  /* 打包（严格因果：逐日只用当日及之前的数据） */
  const result = {};
  Object.keys(raw).forEach(c => {
    const p = packStock(raw[c].bars, { range: range, tail: tail, src: raw[c].src });
    if (p) { p.src = raw[c].src; result[c] = p; }
    else fail.push(c + " 筹码计算失败");
  });
  /* ★ P1（2026-10-04）：形态判读**两遍走** —— 第一遍只看宽度 `spread`（与阈值无关），
   *   用它标定全库中位做 `denseMax`；第二遍带着这个阈值把形态写进每只的 `hist.p`。
   *   为什么要标定：`spread` 是"最窄峰的半高全宽/价格域"，凭空定一个阈值会把九成标的
   *   都叫"密集"（实测取 0.15 时 924/974 = 95%，这一层等于没做）。阈值同时写进数据包
   *   （`CYQ_HIST_META.denseMax`），前端与测试拿到的都是同一个数。 */
  let denseMax = Cyq.DENSE_MAX;
  {
    const spreads = [];
    Object.keys(result).forEach(c => {
      const h = result[c].hist;
      if (!h || !h.r) return;
      const p = Cyq.analyzePeaks(h.r, { denseMax: 1 });     /* 阈值设 1 ⇒ dense 恒真，只取 spread */
      if (p && p.spread != null) { h.spread = p.spread; spreads.push(p.spread); }
    });
    denseMax = Cyq.medianSpread(spreads);
    Object.keys(result).forEach(c => {
      const h = result[c].hist;
      if (!h || !h.r) return;
      h.p = Cyq.analyzePeaks(h.r, { denseMax: denseMax });
      /* ★ 形态摘要写进快照**就在这里**（而不是另起一趟）：沿用旧缓存的标的没有 hist ⇒ 天然拿不到
       *   shape（旧份里若有就照原样留着）—— 与"沿用旧快照"的语义一致，不编中间态。 */
      const s = result[c].snap;
      const sum = shapeSummary(h);
      if (s && sum) { s.shape = sum.shape; s.dense = sum.dense; s.pks = sum.pks; }
    });
    console.log("[cyq] 形态阈值 denseMax = " + denseMax + "（实测 " + spreads.length + " 只 spread 的中位数；" +
      "密集 " + Object.keys(result).filter(c => result[c].hist && result[c].hist.p && result[c].hist.p.dense).length + " 只）");
  }
  /* ★ 形态**进快照**（2026-10-05，用户点名"形态进快照包 + 链级榜/主表加一列"）：
   *   此前形态只在懒加载的 `cyq_hist.js` 里 ⇒ 主表/链级榜/手机卡片都看不到（要逐只点进详情）。
   *   这里把**判读结论**压成三个短字段写进 `snap`：
   *     `shape` = single|double|multi（峰形）、`dense` = 1/0（最窄峰半高宽 ≤ denseMax）、
   *     `pks` = 前 3 个峰的**价格**（按峰高降序，逗号分隔）。
   *   ⚠ 主路径已在上面"标定那趟"里写好了（带着**标定过的** denseMax）；这里只兜住**没有 hist** 的标的
   *   （不该发生，但写了更稳），且用内核默认阈值。⚠ `p`（完整判读）不进快照 —— 详情块画图才用它。 */
  Object.keys(result).forEach(c => {
    const s = result[c].snap;
    if (!s || s.shape) return;
    const sum = shapeSummary(result[c].hist);
    if (sum) { s.shape = sum.shape; s.dense = sum.dense; s.pks = sum.pks; }
  });
  /* 合并旧缓存：本次抓失败的标的沿用旧值（**不删数据**）。★ N311：**只沿用当前池子里的代码** ——
   * 旧实现复活上一份文件里的每个代码，已移出池子的（实测 `301223`，presets 已换成 `300984`）就永久留在包里：
   * 池外代码 + 长历史整列 null + `coverage.have` 把真正抓失败的 `301689` 盖住。池内失败仍沿用旧值。 */
  const inPool = {}; targets.forEach(t => { inPool[t.code] = 1; });
  const prev = readExisting(path.join(DIR, OUT), "CYQ");
  const prevTrend = readExistingArr(path.join(DIR, OUT_TREND), "CYQ_TDATES");
  let kept = 0;
  Object.keys(prev).forEach(c => {
    if (result[c] || !inPool[c]) return;
    const s = prev[c];
    result[c] = {
      snap: s, src: "cache",
      tw: null, tk: null, td: null,
      stale: true
    };
    kept++;
  });
  /* 趋势：旧缓存里的序列按旧日历取回 */
  if (prevTrend && prevTrend.length) {
    const prevTr = readExisting(path.join(DIR, OUT_TREND), "CYQ_TREND");
    Object.keys(result).forEach(c => {
      if (result[c].tw) return;
      const old = prevTr[c];
      if (!old) return;
      /* 用旧日历的末尾 TAIL 天接到旧快照之后（保持"该股自己的尾部"语义） */
      const cut = d => d.slice(-tail);
      result[c].tw = cut(old.w || []); result[c].tk = cut(old.k || []); result[c].td = cut(prevTrend);
    });
  }
  const codes = Object.keys(result).sort();

  /* 日历与对齐 */
  const cal = buildCalendar(codes.map(c => result[c].td).filter(Boolean), codes.length, tail);
  let lastDate = "";
  codes.forEach(c => { const d = result[c].snap && result[c].snap.d; if (d && d > lastDate) lastDate = d; });
  /* 逐股标 stale：末根K线早于最新交易日 ⇒ 停牌，数据不是"当天"的 */
  codes.forEach(c => {
    const d = result[c].snap && result[c].snap.d;
    if (d && lastDate && d < lastDate) result[c].snap.stale = 1;
  });

  /* 链级聚合 */
  const chains = loadChains();
  const per = {};
  codes.forEach(c => { per[c] = result[c].snap; });
  const agg = Cyq.chainAgg(chains, per, { minN: 3 });
  /* ★ 链级：六种形态各几只（主表/链级榜那列要能一眼看出"这条链里双峰多不多"）。
   *   只数**有形态的**标的（没抓到/没直方图的不算），并沿用 chainAgg 的 minN 纪律：样本不足由 `enough` 把关。 */
  Object.keys(agg).forEach(key => {
    const cnt = { single: 0, double: 0, multi: 0, denseN: 0 };
    (chains[key] || []).forEach(c => {
      const s = result[c] && result[c].snap;
      if (!s || !s.shape) return;
      if (cnt[s.shape] != null) cnt[s.shape]++;
      if (s.dense) cnt.denseN++;
    });
    agg[key].shapeCnt = cnt;
  });

  /* 自检 */
  const audit = Cyq.audit(per, targets.length);
  const intraday = nowMinutes() < 15 * 60;
  const meta = {
    gen: TZ.isoLocal(), last: lastDate, n: codes.length, pool: targets.length,
    range: range, tail: tail, buckets: Cyq.BUCKETS, algo: Cyq.VERSION,
    src: srcStat, kept: kept, intraday: intraday,
    /* ★ 末根换手率被"第二来源"补过的只数（四十四轮）：正常应为 0；非 0 说明主源当天缺字段，
     *   异常要能被看见 —— 前端不读它，但数据文件头与 console 都会报。 */
    turnoverPatched: patchStat,
    coverage: { have: codes.length, pool: targets.length, withTrend: codes.filter(c => result[c].tw).length },
    lowTurnover: audit.lowTurnover, badRange: audit.badRange, lowTurnoverCodes: audit.lowTurnoverCodes,
    /* ★ 风控提示（来源=台账 L26，单一真相源在 cyq_core.RISK_HINT）：
     * 持仓页与个股筹码块直接读它，前端不写死阈值与数字；改口径只改 cyq_core 一处。 */
    risk: Cyq.RISK_HINT,
    elapsedMs: Date.now() - started,
    files: NO_TREND ? { data: OUT } : { data: OUT, trend: OUT_TREND }
  };

  if (DRY) {
    console.log("[cyq] --dry：只打印样本，不写盘");
    codes.slice(0, 8).forEach(c => console.log("  " + c + " " + JSON.stringify(result[c].snap)));
    Object.keys(agg).slice(0, 5).forEach(k => console.log("  链 " + k + " " + JSON.stringify(agg[k])));
    return { count: codes.length, saved: false, dry: true, meta: meta };
  }

  /* ★ 调试用 --limit 不许覆盖正式产物（四十四轮补的守卫）：抓 30 只却写进 cyq_data.js，
   *   会让看板**静默**只剩 30 只的筹码（其余判成缺数据）。要写就显式给 --out/--out-trend。 */
  if (LIMIT && !o.allowPartial && OUT === "cyq_data.js") {
    console.log("[cyq] ⚠ --limit " + LIMIT + " 是调试模式：**不写正式产物**（要写请显式给 --out/--out-trend）");
    return { count: codes.length, saved: false, reason: "limit-no-save", meta: meta };
  }

  const dataTxt = renderData(result, agg, meta);
  fs.writeFileSync(path.join(DIR, OUT), dataTxt);
  let trendPath = null;
  if (!NO_TREND) {
    trendPath = path.join(DIR, OUT_TREND);
    fs.writeFileSync(trendPath, renderTrend(result, cal, meta));
  }
  /* ②·B 筹码峰直方图（按需加载，约 150KB） */
  let histPath = null;
  if (!NO_HIST) {
    histPath = path.join(DIR, OUT_HIST);
    fs.writeFileSync(histPath, renderHist(result, meta, denseMax));
  }
  /* ③ 服务端长历史（与 DATES_LONG 按位对齐；浏览器够不到，见 renderLong 的注释） */
  let longPath = null, longInfo = null;
  if (!NO_LONG) {
    const dc = loadDailyCalendar();
    let longCal = dc.cal;
    let alignedTo = dc.source;
    if (!longCal) {
      /* 退路：自己按"覆盖 ≥50% 标的的日期"建日历，并如实标 alignedToError */
      longCal = buildCalendar(codes.map(c => result[c].fd).filter(Boolean), codes.length, 600);
      alignedTo = "own";
    }
    const longMeta = {
      gen: TZ.isoLocal(), last: lastDate, n: codes.length, pool: targets.length,
      days: longCal.length, calendarFirst: longCal[0], calendarLast: longCal[longCal.length - 1],
      range: range, buckets: Cyq.BUCKETS, algo: Cyq.VERSION, src: srcStat,
      alignedTo: alignedTo, alignedToError: dc.error || null, intraday: intraday,
      coverage: { have: codes.length, pool: targets.length, withLong: codes.filter(c => result[c].fw && result[c].fw.length).length },
      lowTurnover: audit.lowTurnover, lowTurnoverCodes: audit.lowTurnoverCodes,
      units: "w = 获利比例 ×1000（136 = 13.6%）；k = 90% 集中度 ×1000（111 = 11.1%）；pk = 筹码峰价格 ×100（817 = 8.17 元）",
      elapsedMs: Date.now() - started
    };
    longPath = path.join(DIR, OUT_LONG);
    fs.writeFileSync(longPath, renderLong(result, longCal, longMeta));
    longInfo = { days: longCal.length, alignedTo: alignedTo, first: longCal[0], last: longCal[longCal.length - 1] };
  }
  const failPath = path.join(DATA, "cyq_fail.txt");
  if (fail.length) fs.writeFileSync(failPath, fail.join("\n"));
  else if (fs.existsSync(failPath)) fs.unlinkSync(failPath);

  console.log("\n[cyq] 完成：成功 " + ok + " 只（academic " + srcStat.academic + " / 腾讯 " + srcStat.tencent + " / 东财 " + srcStat.em + "）/ 失败 " + fail.length +
    (kept ? "，沿用旧快照 " + kept + " 只" : "") + " | 耗时 " + Math.round((Date.now() - started) / 1000) + "s");
  const patched = patchStat["snap-field"] + patchStat["snap-calc"];
  if (patched) console.log("[cyq] ⚠ 末根换手率由第二来源（腾讯快照）补过 " + patched + " 只" +
    "（直接字段 " + patchStat["snap-field"] + " / 量÷流通股本 " + patchStat["snap-calc"] + "）—— 正常应为 0，非 0 说明主源当天缺字段");
  console.log("[cyq] 覆盖 " + codes.length + "/" + targets.length + " | 窗口累计换手不足 " + audit.lowTurnover + " 只 | 区间异常 " + audit.badRange + " 只");
  console.log("[cyq] → " + path.join(DIR, OUT) + "（" + Math.round(fs.statSync(path.join(DIR, OUT)).size / 1024) + " KB）");
  if (trendPath) console.log("[cyq] → " + trendPath + "（" + Math.round(fs.statSync(trendPath).size / 1024) + " KB）");
  if (histPath) console.log("[cyq] → " + histPath + "（筹码峰 50 桶 × " + codes.filter(c => result[c].hist).length + " 只，约 " + Math.round(fs.statSync(histPath).size / 1024) + " KB）");
  if (longPath) console.log("[cyq] → " + longPath + "（长历史 " + longInfo.days + " 天 " + longInfo.first + "~" + longInfo.last +
    "，日历 " + longInfo.alignedTo + "，约 " + Math.round(fs.statSync(longPath).size / 1024) + " KB，服务端专用）");
  Object.keys(agg).slice(0, 6).forEach(k => {
    const g = agg[k];
    console.log("   链 " + k.padEnd(10) + " n=" + g.n + "/" + g.pool + " 获利中位 " + g.w + "% 集中中位 " + g.k90 + "% 收敛 " + g.conv + " 发散 " + g.div + " 深套 " + g.deep);
  });
  return { count: codes.length, saved: true, path: OUT, trendPath: trendPath, histPath: histPath, longPath: longPath, meta: meta };
}

/* ---------- 收盘后自动刷新（供 server.js 调用） ----------
 * 与 bars_fetch 同一套新鲜度判据：当天生成、且收盘（15:05）之后生成才算"已是最新"。
 * 盘中生成的文件拿到的是**未走完的当日换手率**，筹码分布的当日增量会偏小 ⇒ 必须重跑。 */
function existingFresh(outName) {
  try {
    const head = fs.readFileSync(path.join(DIR, outName || OUT), "utf8").slice(0, 400);
    const m = head.match(/(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    if (!m) return false;
    const now = new Date();
    const today = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    if (m[1] !== today) return false;
    const genMin = parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
    if (nowMinutes() >= 15 * 60 + 5 && genMin < 15 * 60 + 5) return false;
    return true;
  } catch (e) { return false; }
}
let doneDay = null;
async function refresh(dir, opts) {
  const o = opts || {};
  const now = new Date();
  const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  if (!o.force) {
    if (nowMinutes() < 15 * 60 + 5) return { skipped: true, reason: "未到收盘时间" };
    if (doneDay === day) return { skipped: true, reason: "当天已生成" };
    if (existingFresh(OUT) && (NO_TREND || existingFresh(OUT_TREND))) { doneDay = day; return { skipped: true, reason: "当天文件已是最新" }; }
  }
  try {
    const r = await run(o);
    if (r.saved) doneDay = day;
    return r;
  } catch (e) { return { saved: false, error: e.message }; }
}

module.exports = { run, refresh, loadCodes, loadChains, packStock, shapeSummary, buildCalendar, alignTo, renderData, renderTrend, renderHist, renderLong, loadDailyCalendar, fetchTXSnap, patchDecision, patchLastTurnover, verifyTurnover, OUT, OUT_TREND, OUT_HIST, OUT_LONG };

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取/写盘之前**。 */
  const KNOWN = ["--conc", "--days", "--dry", "--limit", "--no-hist", "--no-long", "--no-trend", "--out", "--out-hist", "--out-long", "--out-trend", "--range", "--screen", "--tail", "--verify-turnover", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/cyq_fetch.js [--days N] [--dry] [--limit N] [--range …] [--tail N] [--screen] [--conc N] [--no-hist|--no-long|--no-trend] [--out F] [--out-long F] [--out-hist F] [--out-trend F] [--verify-turnover N]"); if (_g.exit !== null) process.exit(_g.exit);
  if (has("--verify-turnover")) {
    verifyTurnover(gi("--verify-turnover", 24)).catch(e => { console.error("[verify] 异常:", e); process.exit(1); });
  } else {
    run().catch(e => { console.error("[cyq] 异常:", e); process.exit(1); });
  }
}
