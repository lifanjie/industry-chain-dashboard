#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */
/* =============================================================================
 * cross_core.js — 隔夜跨市场环境（美股 + 期货）→ 风险档位 + A股联动标签
 *
 * 定位（这一条决定了它能不能被信任）：
 *   ★ 美股与期货在本项目里**没有历史存档**（futures_fetch 是当前值缓存，
 *     us_fetch 每次现抓）→ 这一层 **不可回放**，因此**绝不参与排序**。
 *   它只做两件事：①给一张单子的**整体风险档位**；②给个股**联动标签**（期货涨→谁受益/承压）。
 *   排序仍只用可回放项（v2 记分卡）。把不可回放的输入塞进打分，就是本项目翻过两次的那个坑。
 *
 * 档位规则（**等权，不拍权重**）：
 *   usScore = 四个美股指数（道指/纳指/标普/纳指100）当日涨跌幅的**等权均值**
 *   ≥ +0.5% → risk-on ｜ ≤ −0.5% → risk-off ｜ 其余 → neutral
 *   参与计算的指数个数与各自数值全部输出，可审计；suspect（布局校验不通过）的指数被剔除并列出。
 *   期货**不参与档位**，只做联动 —— 因为"原油涨对A股整体是利好还是利空"没有单一定论，
 *   把这种模糊关系拍成一个权重，就是本项目明令禁止的"看起来像的量级"。
 *
 * 用法：node cross_core.js [--json]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const TZ = require("../shared/tz.js");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;

const CFG = {
  US_IDX: ["usDJI", "usIXIC", "usINX", "usNDX"],
  IDX_NAMES: { usDJI: "道指", usIXIC: "纳指", usINX: "标普500", usNDX: "纳指100" },
  ON: 0.5,             // 等权指数均值 ≥ +0.5% → risk-on
  OFF: -0.5,           // ≤ −0.5% → risk-off
  US_TAG_TH: 2.0,      // 美股个股 |涨跌| ≥ 2% 才产生联动标签
  TAG_CAP: 60,         // 最多输出多少个 A 股标签（控体积）
  STRENGTH_W: { 1: 1, 2: 0.5 }   // 关联强度 → 权重
};

/* ---------- 读前端数据常量（与 alerts_server.readFuturesData 同一手法） ----------
 * ⚠ `us_data.js` 那一半走 `./us_map.js`（**唯一实现**，叶子模块）：原因见该文件头
 *   —— 顶层 const 不走 module.exports，且这里有一条惰性 require picks_core，直接依赖会成环。 */
function readConsts(dir) {
  const d = path.resolve(dir || DIR);
  const sb = {}; vm.createContext(sb);
  const um = require("./us_map.js").readUsMap(d);
  if (um.error) return { error: um.error };
  try {
    vm.runInContext(fs.readFileSync(path.join(d, "futures_data.js"), "utf8") +
      "; this.__F = { map: (typeof FUT_MAP!=='undefined'?FUT_MAP:null), def: (typeof FUT_DEFAULT!=='undefined'?FUT_DEFAULT:null) };", sb);
    return { futMap: sb.__F.map, futDef: sb.__F.def, usMap: um.usMap, usDef: um.usDef };
  } catch (e) { return { error: e.message }; }
}
/* 代码 → 中文名（US_DEFAULT / FUT_DEFAULT 里都有 l 字段） */
function namesOf(defs) {
  const m = {};
  (defs || []).forEach(x => { if (x && x.c) m[x.c] = x.l || x.c; });
  return m;
}

/* ---------- 档位 ---------- */
function regimeOf(usQuotes, cfg) {
  const C = Object.assign({}, CFG, cfg || {});
  const used = [], skipped = [];
  C.US_IDX.forEach(c => {
    const q = usQuotes ? usQuotes[c] : null;
    if (!q || q.chgPct == null || !isFinite(q.chgPct)) { skipped.push({ code: c, why: "无数据" }); return; }
    if (q.suspect) { skipped.push({ code: c, why: "布局校验未过（反算差 " + q.diff + "pp）" }); return; }
    used.push({ code: c, name: C.IDX_NAMES[c] || c, chgPct: q.chgPct });
  });
  if (!used.length) return { level: "unknown", score: null, n: 0, used: [], skipped: skipped,
    note: "没有可用的美股指数 → 档位未知（不用其它数据硬凑）" };
  const score = used.reduce((a, x) => a + x.chgPct, 0) / used.length;
  const level = score >= C.ON ? "risk-on" : (score <= C.OFF ? "risk-off" : "neutral");
  return { level: level, score: Math.round(score * 100) / 100, n: used.length, used: used, skipped: skipped,
    thresholds: { on: C.ON, off: C.OFF },
    note: "等权均值 " + (score > 0 ? "+" : "") + (Math.round(score * 100) / 100) + "%（" +
      used.map(x => x.name + " " + (x.chgPct > 0 ? "+" : "") + x.chgPct + "%").join(" / ") + "）" };
}

/* ---------- 联动标签 ---------- */
function tagMap(o) {
  const C = Object.assign({}, CFG, o.cfg || {});
  const usMap = o.usMap || {}, futMap = o.futMap || {};
  const usQuotes = o.usQuotes || {}, futItems = o.futItems || [];
  const usNames = o.usNames || {}, futNames = o.futNames || {};
  const tags = {};
  const add = (code, dir, strength, src, label) => {
    const w = C.STRENGTH_W[strength] == null ? 0.5 : C.STRENGTH_W[strength];
    const t = (tags[code] = tags[code] || { code: code, net: 0, us: [], fut: [] });
    t.net += dir * w;
    (src === "us" ? t.us : t.fut).push({ sym: label.sym, symName: label.symName, chg: label.chg,
      label: label.label, strength: strength, dir: dir });
  };
  /* ① 美股个股 → A股（US_MAP: [code, label, strength]） */
  const usHot = [];
  Object.keys(usQuotes).forEach(c => {
    if (C.US_IDX.indexOf(c) >= 0) return;                 // 指数不产生个股标签
    const q = usQuotes[c];
    if (!q || q.suspect || q.chgPct == null || !isFinite(q.chgPct)) return;
    if (Math.abs(q.chgPct) < C.US_TAG_TH) return;
    const node = usMap[c];
    if (!node || !node.items) return;
    const dir = q.chgPct > 0 ? 1 : -1;
    usHot.push({ code: c, name: usNames[c] || c, chgPct: q.chgPct, n: node.items.length });
    node.items.forEach(it => add(it[0], dir, it[2], "us",
      { sym: c, symName: usNames[c] || c, chg: q.chgPct, label: it[1] }));
  });
  /* ② 期货 → A股（FUT_MAP: [code, label, strength, dir?]，dir 省略=+1：期货涨→利好） */
  let futThreshold = null;
  try { futThreshold = require("./alerts_core.js").futThreshold; } catch (e) { futThreshold = null; }
  const futHot = [];
  (futItems || []).forEach(q => {
    if (!q || q.empty || q.unsupported || q.suspect) return;
    if (q.pct == null || !isFinite(q.pct)) return;
    const thr = futThreshold ? futThreshold({}, q.c) : 2.5;
    if (Math.abs(q.pct) < thr) return;
    const node = futMap[q.c];
    if (!node || !node.items) return;
    const dir = q.pct > 0 ? 1 : -1;
    futHot.push({ code: q.c, name: q.name || futNames[q.c] || q.c, pct: q.pct, thr: thr, n: node.items.length });
    node.items.forEach(it => {
      const own = (it.length >= 4 && it[3] === -1) ? -1 : 1;   // 期货涨对该股是利空
      add(it[0], dir * own, it[2], "fut",
        { sym: q.c, symName: q.name || futNames[q.c] || q.c, chg: q.pct, label: it[1] });
    });
  });
  /* 排序 + 截断：|net| 大的在前，同分按被引用次数 */
  const list = Object.keys(tags).map(c => {
    const t = tags[c];
    t.net = Math.round(t.net * 100) / 100;
    t.hits = t.us.length + t.fut.length;
    delete t.code;
    return Object.assign({ code: c }, t);
  }).sort((a, b) => (Math.abs(b.net) - Math.abs(a.net)) || (b.hits - a.hits));
  const out = {};
  list.slice(0, C.TAG_CAP).forEach(t => { out[t.code] = t; });
  return { tags: out, usHot: usHot.sort((a, b) => Math.abs(b.chgPct) - Math.abs(a.chgPct)),
    futHot: futHot.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)),
    total: list.length, capped: list.length > C.TAG_CAP };
}

/* ---------- 行情新鲜度 ----------
 * 用户要问的是"次日的判断"，所以**必须知道这一层到底是今晚的、还是上一交易时段的**。
 * 18:12 跑一次时，美股那份数据其实是上一交易日收盘 —— 不标出来就会被当成"今晚美股"。
 * 判断方式不猜美股时钟（夏令时/节假日都会错），只做一件事：**把行情时间戳和现在比**。 */
function sessionOf(usQuotes, futItems, cfg, onlyCodes) {
  const C = Object.assign({}, CFG, cfg || {});
  const parse = (s) => {
    if (!s) return null;
    const t = Date.parse(String(s).replace(" ", "T"));
    return isNaN(t) ? null : t;
  };
  /* ★ 只用**档位实际用到的那几个指数**的时间戳，不看全部标的：
   *   实测踩过 —— 盘前时段个股（如 NVDA）会有盘前成交、时间戳就是"现在"，
   *   而指数（道指/纳指/标普）根本没有盘前，时间戳还停在上一交易日收盘。
   *   拿"全部标的最新的那个"当新鲜度，会把"上一交易日的指数"标成"今晚盘中"。 */
  const codes = (onlyCodes && onlyCodes.length) ? onlyCodes : C.US_IDX;
  let newest = null, who = null;
  codes.forEach(c => {
    const q = usQuotes && usQuotes[c];
    if (!q || q.suspect) return;
    const t = parse(q.ts);
    if (t != null && (newest == null || t > newest)) { newest = t; who = c; }
  });
  const ageMin = newest == null ? null : Math.round((Date.now() - newest) / 60000);
  let label;
  if (ageMin == null) label = "无行情时间戳";
  else if (ageMin <= 30) label = "今晚盘中（指数在更新）";
  else if (ageMin <= 24 * 60) label = "上一交易时段（指数此刻未更新 = 美股未开盘或已收盘）";
  else label = "数据陈旧（超过 24 小时）";
  const futN = (futItems || []).filter(q => q && !q.empty && !q.suspect && q.pct != null).length;
  /* 原样返回上游给的行情时间字符串（它就是当地时间语义），**不自己转 UTC** ——
   * 转 UTC 再显示会让人以为"美股时间"，而且本项目有"不写裸 UTC"的守卫。 */
  const rawTs = (usQuotes && usQuotes[who] && usQuotes[who].ts) || null;
  return { usAgeMin: ageMin, usNewest: rawTs, usNewestCode: who, usLabel: label, futN: futN, judgedOn: codes.slice(),
    note: "★ 判断方式：把**档位用到的指数**的行情时间戳与**现在**比（不猜美股时钟 —— 夏令时/节假日都会猜错）。" +
      "≤30 分钟＝今晚盘中；≤24 小时＝上一交易时段（说明美股此刻未开盘）；更久＝陈旧。" +
      "个股在盘前也会更新，所以新鲜度只看指数。期货同理：18 点前后国内夜盘还没开，那时看到的是 15:00 收盘价。" };
}

/* ---------- 主入口 ----------
 * 真实路径分两步 await（先美股、再期货），每一步都把结果塞回 opts 递归一次；
 * 错误一路带下去，最后如实报出来（抓不到就说抓不到，不用空值凑）。 */
function build(dir, opts) {
  const o = opts || {};
  const C = Object.assign({}, CFG, o.cfg || {});
  const consts = o.consts || readConsts(dir);
  if (consts.error) return { error: "读数据常量失败：" + consts.error };
  const usDef = consts.usDef || [], futDef = consts.futDef || [];
  const usCodes = o.usCodes || usDef.map(x => x.c).filter(c => /^us/.test(c));
  const futCodes = o.futCodes || futDef.map(x => x.c);

  if (!o.usQuotes) {
    /* 工程化 P8：core **不再**直接 require fetch 层 —— 抓取器由调用方注入。
     * 依赖方向因此变成 server/fetch → core（而不是 core → fetch）。 */
    const UF = o.usFetch;
    if (!UF) return build(dir, Object.assign({}, o,
      { usQuotes: {}, usErr: "未注入 usFetch：core 不直接抓取（请由 server/fetch 层注入，或用 src/fetch/cross_archive.js）" }));
    return UF.fetchQuotes(usCodes, {}).then(r => build(dir, Object.assign({}, o,
      { usQuotes: r.quotes || {}, usErr: r.error || null })));
  }
  if (!o.futItems) {
    const FF = o.futFetch;                              /* 同上：注入式 */
    if (!FF) return build(dir, Object.assign({}, o,
      { futItems: [], futErr: "未注入 futFetch：core 不直接抓取（请由 server/fetch 层注入）" }));
    return FF.fetchQuotes(futCodes, {}).then(r => build(dir, Object.assign({}, o,
      { futItems: (r && (r.items || r.quotes)) || [], futErr: (r && r.error) || null })));
  }
  const usQuotes = o.usQuotes, futItems = o.futItems || [];
  const usErr = o.usErr || null, futErr = o.futErr || null;
  const regime = regimeOf(usQuotes, C);
  const tg = tagMap({ usMap: consts.usMap, futMap: consts.futMap, usQuotes: usQuotes,
    futItems: futItems, usNames: namesOf(usDef), futNames: namesOf(futDef), cfg: C });
  /* 环节聚合：需要 code → 环节，用 picks_core.loadStocks（与选股同一份池子定义） */
  const bySeg = {};
  try {
    const PC = require("./picks_core.js");
    const st = o.stocks || PC.loadStocks(dir || DIR);
    const segOf = {}; st.forEach(s => { segOf[s.code] = s.seg; });
    Object.keys(tg.tags).forEach(c => {
      const seg = segOf[c] || "-";
      const s = (bySeg[seg] = bySeg[seg] || { seg: seg, net: 0, n: 0 });
      s.net += tg.tags[c].net; s.n++;
    });
    Object.keys(bySeg).forEach(k => { bySeg[k].net = Math.round(bySeg[k].net * 100) / 100; });
  } catch (e) { /* 环节聚合是附加信息，缺了不影响 */ }
  return {
    ts: TZ.isoLocal(),
    replayable: false,
    regime: regime,
    session: sessionOf(usQuotes, futItems, C, regime.used.map(u => u.code)),
    us: { idx: regime.used, quotes: usQuotes, n: Object.keys(usQuotes).length, error: usErr || null },
    fut: { hot: tg.futHot, n: (futItems || []).length, error: futErr || null },
    tags: tg.tags, tagTotal: tg.total, tagCapped: tg.capped,
    bySeg: bySeg,
    disclosure: "★ 本层**不可回放**、因此**不参与排序**、不改分数，只提供①整体风险档位 ②个股联动标签。" +
      "把不可回放的输入塞进打分，就是本项目已经翻过两次的「用当前快照给历史打分」。" +
      "（2026-09-25 起中金所期货**有日线归档** `futures_bars.js`，但它只给面板补「20 日新低 / 连跌 N 天」这类**事实标注**；" +
      "本层仍不回放、仍不进分数 —— 归档若要进研究，必须另走**预注册 + 四关 + 留出**。）"
  };
}
/* 离线/同步版：只接受注入数据，从不打网络（测试与 CLI --offline 用） */
function buildSync(dir, opts) {
  const o = Object.assign({}, opts || {});
  o.usQuotes = o.usQuotes || {};
  o.futItems = o.futItems || [];
  o.usCodes = o.usCodes || [];
  o.futCodes = o.futCodes || [];
  return build(dir, o);
}
module.exports = { build, buildSync, regimeOf, tagMap, readConsts, namesOf, sessionOf, CFG };

if (require.main === module) {
  /* 工程化 P8：抓取归 fetch 层（`node src/fetch/cross_archive.js`）。这个 core CLI 只做"离线/注入"口径：
   * 想要抓取，用环境变量显式指定抓取模块（显式 opt-in，不是偷偷把依赖层 require 回来）。 */
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**跑计算之前**。 */
  const KNOWN = ["--json", "--offline", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/core/cross_core.js [--json] [--offline]"); if (_g.exit !== null) process.exit(_g.exit);
  const usFetch = process.env.CROSS_US_FETCH ? require(path.resolve(process.env.CROSS_US_FETCH)) : null;
  const futFetch = process.env.CROSS_FUT_FETCH ? require(path.resolve(process.env.CROSS_FUT_FETCH)) : null;
  build(DIR, { usFetch: usFetch, futFetch: futFetch }).then(r => {
    if (r.error) { console.error("[cross] " + r.error); process.exit(1); }
    if (HAS("--json")) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
    console.log("\n===== 隔夜跨市场环境 =====");
    console.log("美股：" + (r.us.error ? "抓取失败 " + r.us.error : r.us.n + " 个标的可用"));
    console.log("档位：" + r.regime.level + "  " + r.regime.note);
    r.regime.skipped.forEach(s => console.log("  ⚠ 剔除 " + s.code + "：" + s.why));
    console.log("\n期货异动 " + r.fut.hot.length + " 个：");
    r.fut.hot.slice(0, 10).forEach(x => console.log("  " + (x.pct > 0 ? "▲" : "▼") + " " + x.name +
      " " + x.pct.toFixed(2) + "%（阈值 " + x.thr + "%）→ " + x.n + " 只联动"));
    console.log("\nA股联动标签 " + Object.keys(r.tags).length + " 只（共命中 " + r.tagTotal + "）：");
    Object.keys(r.tags).slice(0, 12).forEach(c => {
      const t = r.tags[c];
      console.log("  " + c + " net " + (t.net > 0 ? "+" : "") + t.net + "  " +
        t.us.concat(t.fut).slice(0, 3).map(x => x.symName + "→" + x.label).join(" / "));
    });
    const segs = Object.keys(r.bySeg).sort((a, b) => Math.abs(r.bySeg[b].net) - Math.abs(r.bySeg[a].net));
    if (segs.length) console.log("\n环节净分：" + segs.slice(0, 8).map(s =>
      s + " " + (r.bySeg[s].net > 0 ? "+" : "") + r.bySeg[s].net).join(" · "));
    console.log("\n" + r.disclosure + "\n");
  }).catch(e => { console.error("[cross] 异常：" + e.message); process.exit(1); });
}
