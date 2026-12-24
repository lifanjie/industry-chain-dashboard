#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * events_fetch.js — 事件与催化数据抓取（events_data.js）
 *
 * 抓取 7 类事件（按报告期/日期批量抓全市场 → 按股票池筛选，避免逐只请求）：
 *   ① 解禁       RPT_LIFT_STAGE                 未来 120 天内的限售解禁
 *   ② 龙虎榜     RPT_DAILYBILLBOARD_DETAILSNEW  近 30 天上榜记录
 *   ③ 大宗交易   RPT_DATA_BLOCKTRADE            近 30 天大宗成交（含溢价率）
 *   ④ 机构调研   RPT_ORG_SURVEYNEW              近 30 天接待调研
 *   ⑤ 业绩预告   RPT_PUBLIC_OP_NEWPREDICT       近 120 天预告（含预增幅度区间）
 *   ⑥ 融资融券   RPTA_WEB_RZRQ_GGMX             最新交易日融资余额/买入额/占比
 *   ⑦ 财报披露   RPT_PUBLIC_BS_APPOIN           下一份定期报告预约披露日
 *
 * 用法：
 *    node events_fetch.js             # 抓取并写 events_data.js
 *    node events_fetch.js --days 60   # 近期事件窗口改为 60 天
 *    node events_fetch.js --dry       # 只统计不写文件
 *
 * 输出：events_data.js（约 100~300KB）+ events_meta 统计；失败明细写 events_fail.txt
 * 保护：0 条有效数据时不覆盖已有文件
 * ==========================================================================*/
"use strict";
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));

const TZ = require("../shared/tz.js");
const fs = require("fs");
const https = require("https");
const vm = require("vm");
const path = require("path");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const DAYS = gi("--days", 30);          // 近期事件回溯窗口
const LIFT_AHEAD = gi("--ahead", 120);  // 未来解禁前瞻窗口
const DRY = args.indexOf("--dry") >= 0;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = "https://datacenter-web.eastmoney.com/api/data/v1/get";

/* ---------- 股票池 ---------- */
/* ★ 2026-11-11：股票池每次 run() 重读（常驻进程里 chainfill 每天改池，旧实现用启动快照 → 实测 21:00 用 2182 池覆盖 2207 池） */
let nameMap = {}, POOL = new Set();
function refreshPool() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") +
    `; this.__list = []; for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name }));`, sb);
  nameMap = {}; (sb.__list || []).forEach(x => { if (!nameMap[x.code]) nameMap[x.code] = x.name; }); POOL = new Set(Object.keys(nameMap));
}
refreshPool();


/* ---------- 日期工具 ---------- */
const pad = n => String(n).padStart(2, "0");
const fmtD = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const day = s => (s ? String(s).slice(0, 10) : "");
/* 每次运行重新计算窗口（server.js 长驻调用时不能冻结在启动日） */
function dateWindow() {
  const T = new Date();
  return {
    TODAY: T,
    D_FROM: fmtD(new Date(T.getTime() - DAYS * 86400000)),
    D_TO: fmtD(T),
    D_AHEAD: fmtD(new Date(T.getTime() + LIFT_AHEAD * 86400000))
  };
}

/* ---------- HTTP ---------- */
function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://data.eastmoney.com/", Accept: "application/json" }, timeout: 20000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => (d += c));
      r.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("JSON 解析失败")); } });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}
/* 通用分页查询 */
async function query(reportName, columns, filter, opts) {
  const o = opts || {};
  const out = [];
  const ps = o.pageSize || 500;
  const maxPages = o.maxPages || 20;
  for (let page = 1; page <= maxPages; page++) {
    const url = API + "?reportName=" + reportName + "&columns=" + encodeURIComponent(columns) +
      (filter ? "&filter=" + encodeURIComponent(filter) : "") +
      (o.sort ? "&sortColumns=" + o.sort + "&sortTypes=" + (o.desc === false ? 1 : -1) : "") +
      "&pageNumber=" + page + "&pageSize=" + ps + "&source=WEB&client=WEB";
    let j = null;
    for (let t = 0; t < 3 && !j; t++) {
      try { j = await fetchJson(url); } catch (e) { await sleep(700); }
    }
    if (!j || !j.result || !Array.isArray(j.result.data)) {
      if (page === 1) console.log("    ⚠ " + reportName + " 第1页失败" + (j && j.message ? "：" + j.message : ""));
      break;
    }
    out.push(...j.result.data);
    if (page >= (j.result.pages || 1) || j.result.data.length < ps) break;
    await sleep(180);
  }
  return out;
}

const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };
const r2 = v => v == null ? null : Math.round(v * 100) / 100;

const adapters = require("./academic_feeds.js");
async function run() {
  refreshPool();          /* 池每天会被 chainfill 改 —— 常驻进程里必须每次重读，不能用启动快照 */
  const { TODAY, D_FROM, D_TO, D_AHEAD } = dateWindow();
  console.log("[events] 股票池 " + POOL.size + " 只 | 近期窗口 " + DAYS + " 天 | 解禁前瞻 " + LIFT_AHEAD + " 天 | " + D_FROM + " ~ " + D_TO);
  const E = {};   // code → 事件对象
  const ensure = c => (E[c] = E[c] || {});
  const stat = {};

  /* ---------- ① 解禁（历史 + 未来，双向窗口） ----------
   * ★ 历史段（D_FROM ~ D_TO）供「解禁 → 收益」回测；未来段（D_TO ~ D_AHEAD）供前瞻规避。
   * 此前只抓未来（D_TO ~ D_AHEAD），历史解禁样本缺失 → 解禁永远无法回测。 */
  console.log("[1/7] 解禁（" + D_FROM + " ~ " + D_AHEAD + "）…");
  const lift = await adapters.eventRows("RELEASE", "releases", D_FROM, D_AHEAD) || await query("RPT_LIFT_STAGE",
    "SECURITY_CODE,SECURITY_NAME_ABBR,FREE_DATE,CURRENT_FREE_SHARES,LIFT_MARKET_CAP,FREE_RATIO,FREE_SHARES_TYPE",
    `(FREE_DATE>='${D_FROM}')(FREE_DATE<='${D_AHEAD}')`, { sort: "FREE_DATE", desc: false });
  stat.lift = 0;
  lift.forEach(r => {
    const c = String(r.SECURITY_CODE);
    if (!POOL.has(c)) return;
    ensure(c).jj = ensure(c).jj || [];
    ensure(c).jj.push({ d: day(r.FREE_DATE), sh: r2(r.CURRENT_FREE_SHARES), mv: r2(r.LIFT_MARKET_CAP), rt: r2(r.FREE_RATIO != null ? r.FREE_RATIO * 100 : null), t: r.FREE_SHARES_TYPE || "" });
    stat.lift++;
  });
  console.log("    全市场 " + lift.length + " 条 → 池内 " + stat.lift + " 条");

  /* ---------- ② 龙虎榜（近期） ---------- */
  console.log("[2/7] 龙虎榜（" + D_FROM + " ~ " + D_TO + "）…");
  const lhb = await adapters.eventRows("LHB", "eventLhb", D_FROM, D_TO) || await query("RPT_DAILYBILLBOARD_DETAILSNEW",
    "TRADE_DATE,SECURITY_CODE,SECURITY_NAME_ABBR,EXPLAIN,CHANGE_RATE,BILLBOARD_DEAL_AMT,ACCUM_AMOUNT,TURNOVERRATE",
    `(TRADE_DATE>='${D_FROM}')(TRADE_DATE<='${D_TO}')`, { sort: "TRADE_DATE" });
  stat.lhb = 0;
  lhb.forEach(r => {
    const c = String(r.SECURITY_CODE);
    if (!POOL.has(c)) return;
    const o = ensure(c);
    o.lh = o.lh || [];
    if (o.lh.length < 3) o.lh.push({ d: day(r.TRADE_DATE), chg: r2(r.CHANGE_RATE), amt: r2(r.BILLBOARD_DEAL_AMT), exp: String(r.EXPLAIN || "").slice(0, 32) });
    stat.lhb++;
  });
  console.log("    全市场 " + lhb.length + " 条 → 池内 " + stat.lhb + " 条");

  /* ---------- ③ 大宗交易（近期） ---------- */
  console.log("[3/7] 大宗交易…");
  const dz = await adapters.eventRows("BLOCK", "blockTrades", D_FROM, D_TO) || await query("RPT_DATA_BLOCKTRADE",
    "TRADE_DATE,SECURITY_CODE,SECURITY_NAME_ABBR,DEAL_PRICE,PREMIUM_RATIO,DEAL_VOLUME,DEAL_AMT",
    `(TRADE_DATE>='${D_FROM}')(TRADE_DATE<='${D_TO}')`, { sort: "TRADE_DATE" });
  stat.dz = 0;
  dz.forEach(r => {
    const c = String(r.SECURITY_CODE);
    if (!POOL.has(c)) return;
    const o = ensure(c);
    o.dz = o.dz || [];
    if (o.dz.length < 3) o.dz.push({ d: day(r.TRADE_DATE), p: r2(r.DEAL_PRICE), pm: r2(r.PREMIUM_RATIO), amt: r2(num(r.DEAL_AMT) != null ? num(r.DEAL_AMT) / 1e8 : null) });
    stat.dz++;
  });
  console.log("    全市场 " + dz.length + " 条 → 池内 " + stat.dz + " 条");

  /* ---------- ④ 机构调研（近期，按公告日期回溯） ----------
   * ★ 之前按 RECEIVE_START_DATE（接待开始日）过滤，东财该接口只回近 ~21 天；
   * 改按 NOTICE_DATE（公告日）回溯，公告日通常有更长历史，且「市场何时得知调研」也更适合回测。 */
  console.log("[4/7] 机构调研…");
  const dy = await adapters.surveyRows(D_FROM, D_TO) || await query("RPT_ORG_SURVEYNEW",
    "SECURITY_CODE,SECURITY_NAME_ABBR,NOTICE_DATE,RECEIVE_START_DATE,RECEIVE_OBJECT,RECEIVE_PLACE",
    `(NOTICE_DATE>='${D_FROM}')(NOTICE_DATE<='${D_TO}')`, { sort: "NOTICE_DATE", maxPages: 600 });
  stat.dy = 0;
  dy.forEach(r => {
    const c = String(r.SECURITY_CODE);
    if (!POOL.has(c)) return;
    const o = ensure(c);
    o.dy = o.dy || [];
    const dd = day(r.NOTICE_DATE);
    if (o.dy.length < 3 && !o.dy.some(x => x.d === dd)) o.dy.push({ d: dd, obj: String(r.RECEIVE_OBJECT || "").slice(0, 36), place: String(r.RECEIVE_PLACE || "").slice(0, 18) });
    stat.dy++;
  });
  console.log("    全市场 " + dy.length + " 条 → 池内 " + stat.dy + " 条");

  /* ---------- ⑤ 业绩预告（近 120 天） ---------- */
  console.log("[5/7] 业绩预告…");
  const D_YG = fmtD(new Date(TODAY.getTime() - 120 * 86400000));
  const yg = await query("RPT_PUBLIC_OP_NEWPREDICT",
    "SECURITY_CODE,SECURITY_NAME_ABBR,NOTICE_DATE,REPORT_DATE,PREDICT_TYPE,PREDICT_AMT_LOWER,PREDICT_AMT_UPPER,ADD_AMP_LOWER,ADD_AMP_UPPER,CHANGE_REASON_EXPLAIN",
    `(NOTICE_DATE>='${D_YG}')`, { sort: "NOTICE_DATE" });
  stat.yg = 0;
  yg.forEach(r => {
    const c = String(r.SECURITY_CODE);
    if (!POOL.has(c)) return;
    const o = ensure(c);
    o.yg = o.yg || [];
    const _rd = day(r.REPORT_DATE);
    if (o.yg.length < 2 && !o.yg.some(x => x.rd === _rd)) o.yg.push({
      d: day(r.NOTICE_DATE), rd: day(r.REPORT_DATE), t: String(r.PREDICT_TYPE || ""),
      lo: num(r.ADD_AMP_LOWER), hi: num(r.ADD_AMP_UPPER),
      amt: r2(num(r.PREDICT_AMT_LOWER) != null ? num(r.PREDICT_AMT_LOWER) / 1e8 : null),
      why: String(r.CHANGE_REASON_EXPLAIN || "").slice(0, 50)
    });
    stat.yg++;
  });
  console.log("    全市场 " + yg.length + " 条 → 池内 " + stat.yg + " 条");

  /* ---------- ⑥ 融资融券（最新交易日） ---------- */
  console.log("[6/7] 融资融券…");
  const rzLatest = await query("RPTA_WEB_RZRQ_GGMX", "DATE", "", { sort: "DATE", pageSize: 1 });
  const lastRzDate = rzLatest.length ? day(rzLatest[0].DATE) : D_TO;
  const rz = await query("RPTA_WEB_RZRQ_GGMX",
    "DATE,SCODE,SECNAME,RZYE,RZMRE,RZYEZB,RQYE,RZRQYE,RZMRE3D",
    `(DATE='${lastRzDate}')`, { sort: "SCODE", pageSize: 500, maxPages: 12 });
  stat.rz = 0;
  rz.forEach(r => {
    const c = String(r.SCODE);
    if (!POOL.has(c)) return;
    ensure(c).rz = {
      d: day(r.DATE), ye: r2(num(r.RZYE) != null ? num(r.RZYE) / 1e8 : null),
      mre: r2(num(r.RZMRE) != null ? num(r.RZMRE) / 1e8 : null),
      zb: r2(r.RZYEZB), mre3d: r2(num(r.RZMRE3D) != null ? num(r.RZMRE3D) / 1e8 : null)
    };
    stat.rz++;
  });
  console.log("    " + lastRzDate + " 全市场 " + rz.length + " 条 → 池内 " + stat.rz + " 条");

  /* ---------- ⑦ 财报预约披露 ---------- */
  console.log("[7/7] 财报预约披露…");
  const codes = [...POOL];
  const {cbRows, missingFrom} = await adapters.appointments(codes, TODAY);
  if (!cbRows.length || missingFrom) for (let i = 0; i < codes.length; i += 100) {
    const chunk = codes.slice(i, i + 100);
    const f = `(REPORT_DATE>='${missingFrom || '2025-12-31'}')(SECURITY_CODE in ("${chunk.join('","')}"))`;
    const rows = await query("RPT_PUBLIC_BS_APPOIN",
      "SECURITY_CODE,SECURITY_NAME_ABBR,REPORT_TYPE,REPORT_YEAR,REPORT_DATE,FIRST_APPOINT_DATE,ACTUAL_PUBLISH_DATE", f,
      { pageSize: 500, maxPages: 3, sort: "REPORT_DATE" });
    cbRows.push(...rows);
    await sleep(150);
  }
  stat.cb = 0;
  cbRows.forEach(r => {
    const c = String(r.SECURITY_CODE);
    if (!POOL.has(c)) return;
    const rd = day(r.REPORT_DATE), appt = day(r.FIRST_APPOINT_DATE), done = day(r.ACTUAL_PUBLISH_DATE);
    if (!rd) return;
    const o = ensure(c);
    o.cb = o.cb || [];
    if (o.cb.some(x => x.rd === rd)) return;                 // 同报告期只留一条
    if (done) o.cb.push({ rd: rd, d: done, done: true });
    else if (appt && appt >= D_TO) o.cb.push({ rd: rd, d: appt, done: false });
    // 只保留：最近一次已披露 + 下一次待披露（最多 2 条）
    o.cb.sort((a, b) => (a.d < b.d ? -1 : 1));
    const pend = o.cb.filter(x => !x.done), hist = o.cb.filter(x => x.done);
    o.cb = hist.slice(-1).concat(pend.slice(0, 1));
    stat.cb++;
  });
  console.log("    池内 " + stat.cb + " 条（含已披露/待披露）");

  /* ---------- 输出 ---------- */
  const hitCodes = Object.keys(E).filter(c => Object.keys(E[c]).length);
  const cnt = {};
  hitCodes.forEach(c => Object.keys(E[c]).forEach(k => cnt[k] = (cnt[k] || 0) + 1));
  console.log("\n[events] 覆盖股票 " + hitCodes.length + "/" + POOL.size + " 只");
  console.log("[events] 各类事件覆盖只数: " + JSON.stringify(cnt));
  if (DRY) { console.log("[events] --dry：未写文件"); return; }

  if (!hitCodes.length) {
    console.log("[events] ⚠️ 无数据，未覆盖 events_data.js（保护已有文件）");
    return;
  }
  const outPath = path.join(DATA, "events_data.js");
  const numS = v => (v == null ? "null" : v);
  const strS = v => JSON.stringify(String(v == null ? "" : v));
  const lines = hitCodes.sort().map(c => {
    const o = E[c], parts = [];
    if (o.jj) parts.push("jj:[" + o.jj.map(x => `{d:${strS(x.d)},sh:${numS(x.sh)},mv:${numS(x.mv)},rt:${numS(x.rt)},t:${strS(x.t)}}`).join(",") + "]");
    if (o.lh) parts.push("lh:[" + o.lh.map(x => `{d:${strS(x.d)},chg:${numS(x.chg)},amt:${numS(x.amt)},exp:${strS(x.exp)}}`).join(",") + "]");
    if (o.dz) parts.push("dz:[" + o.dz.map(x => `{d:${strS(x.d)},p:${numS(x.p)},pm:${numS(x.pm)},amt:${numS(x.amt)}}`).join(",") + "]");
    if (o.dy) parts.push("dy:[" + o.dy.map(x => `{d:${strS(x.d)},obj:${strS(x.obj)},place:${strS(x.place)}}`).join(",") + "]");
    if (o.yg) parts.push("yg:[" + o.yg.map(x => `{d:${strS(x.d)},rd:${strS(x.rd)},t:${strS(x.t)},lo:${numS(x.lo)},hi:${numS(x.hi)},amt:${numS(x.amt)},why:${strS(x.why)}}`).join(",") + "]");
    if (o.rz) parts.push("rz:{d:" + strS(o.rz.d) + ",ye:" + numS(o.rz.ye) + ",mre:" + numS(o.rz.mre) + ",zb:" + numS(o.rz.zb) + ",mre3d:" + numS(o.rz.mre3d) + "}");
    if (o.cb) parts.push("cb:[" + o.cb.map(x => `{rd:${strS(x.rd)},d:${strS(x.d)},done:${x.done ? "true" : "false"}}`).join(",") + "]");
    return `  "${c}":{${parts.join(",")}}`;
  });
  const header = "/* events_data.js — 事件与催化数据（由 events_fetch.js 于 " + TZ.isoLocal() + " 生成）\n" +
    " * 窗口：近期事件 " + D_FROM + "~" + D_TO + "；解禁前瞻至 " + D_AHEAD + "；融资融券截至 " + lastRzDate + "\n" +
    " * 字段：jj=解禁[{d 解禁日,sh 股数(万股),mv 市值(万元),rt 占比%,t 类型}]  lh=龙虎榜[{d,chg 当日涨跌%,amt 成交额(万),exp 上榜原因}]\n" +
    " *       dz=大宗[{d,p 成交价,pm 溢价率%,amt 成交额(亿)}]  dy=机构调研[{d,obj 接待对象,place 地点}]\n" +
    " *       yg=业绩预告[{d 公告日,rd 报告期,t 类型,lo/hi 预告幅度%下限/上限,amt 预告净利下限(亿),why 原因}]\n" +
    " *       rz=融资融券{d 日期,ye 融资余额(亿),mre 融资买入额(亿),zb 占流通市值%,mre3d 3日买入(亿)}  cb=定期报告[{rd 报告期,d 披露日,done 是否已披露}]\n" +
    " * 覆盖 " + hitCodes.length + " 只：" + JSON.stringify(cnt) + " */\n";
  fs.writeFileSync(outPath, header + "const EVENTS = {\n" + lines.join(",\n") + "\n};\n" +
    "const EVENTS_META = {gen:\"" + TZ.isoLocal() + "\",from:\"" + D_FROM + "\",to:\"" + D_TO +
    "\",ahead:\"" + D_AHEAD + "\",rzDate:\"" + lastRzDate + "\",codes:" + hitCodes.length + ",counts:" + JSON.stringify(cnt) + "};\n" +
    "if (typeof window !== \"undefined\") { window.EVENTS = EVENTS; window.EVENTS_META = EVENTS_META; }\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { EVENTS: EVENTS, EVENTS_META: EVENTS_META };\n");
  console.log("[events] → " + outPath + "（" + Math.round(fs.statSync(outPath).size / 1024) + " KB）");
}

/* ---------- 收盘后自动刷新（供 server.js 调用，每天一次） ---------- */
let doneDay = null;
function existingFresh() {
  try {
    const head = fs.readFileSync(path.join(DATA, "events_data.js"), "utf8").slice(0, 700);
    const m = head.match(/gen:"(\d{4}-\d{2}-\d{2})/);
    /* ★ 2026-10-09：必须是**本地日**（`TZ.ymdLocal`）—— 原来拿 `toISOString()` 的 UTC 日去比文件里的本地日戳，
     *   在本地 00:00–08:00 这段窗口里 UTC 还停在昨天 ⇒ 判据**恰好判反**（实测本机 01:53：events_data 的戳是
     *   10-08、本地日也是 10-08 之前…而判据说"已新鲜"⇒ 当天该跑的那次**被跳过**）。口径见 `tz.js` 抬头。 */
    return m ? m[1] === TZ.ymdLocal() : false;
  } catch (e) { return false; }
}
async function refresh(dir, opts) {
  const o = opts || {};
  const now = new Date();
  const dayKey = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate());
  const afterClose = (now.getHours() * 60 + now.getMinutes()) >= 15 * 60 + 5;
  if (!o.force) {
    if (!afterClose) return { skipped: true, reason: "未到收盘时间" };
    if (doneDay === dayKey) return { skipped: true, reason: "当天已生成" };
    if (existingFresh()) { doneDay = dayKey; return { skipped: true, reason: "当天文件已是最新" }; }
  }
  try {
    const r = await run();
    if (r && r.saved) doneDay = dayKey;
    return r || { saved: false };
  } catch (e) { return { saved: false, error: e.message }; }
}

module.exports = { run, refresh, dateWindow, query };   /* ★ 2026-10-12：`query` 也导出 —— `fetch_fin.js` 的业绩预告兜底要复用同一个端点实现（不许在别处再拼一份 datacenter-web 查询） */

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--ahead", "--days", "--dry", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/events_fetch.js [--days N] [--ahead N] [--dry]"); if (_g.exit !== null) process.exit(_g.exit);
  run().then(r => { if (r && r.saved) console.log("[events] 完成"); })
    .catch(e => { console.error("[events] 异常:", e); process.exit(1); });
}
