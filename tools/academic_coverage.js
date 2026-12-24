#!/usr/bin/env node
// 只读验收，使用 DSH 自己的字段转换。输出汇总，不写入任何业务数据。
"use strict";
const path = require("node:path");
const root = path.resolve(__dirname, "..");
require("../src/shared/env_file").load(path.join(root, ".env"));
const quote = require("../src/server/academic_quote");
const snapshot = require("../src/server/snapshot_core");
const feed = require("../src/fetch/academic_data");

async function main() {
  const ACADEMIC_FLOW = require("../src/server/academic_quote_flow.js");
const result = { missing: [], excluded: [], incomplete: [], pending: [] };
  const policy = await feed.request("kline", {code:"sh600519",period:"day",count:640,prefer:"akshare_sina"});
  result.kline = {source:policy.source, count:policy.data.rows.length, last:policy.data.rows.at(-1).date};
  if (!feed.validBars(policy.data.rows) || policy.data.units?.volume !== "手(100股)" ||
      policy.data.adj !== "qfq" || policy.data.code !== "sh600519" || result.kline.count < 640)
    result.incomplete.push("kline");
  const h = await quote.getMarket();
  if (!h || h.market.meta.authorization !== "open-licensed" || h.market.meta.stale) throw new Error("无可信现货快照");
  const codes = snapshot.loadCodes().map(s=>s.code);
  const {diff, found} = quote.buildDiff(codes.join(","),h.market);
  result.source = h.market.source;
  result.tradeDate = h.market.tradeDate || null;
  result.pool = codes.length;
  result.found = found;
  const absent = codes.filter(c=>!h.market.byCode[c]);
  result.missing = absent.slice();
  result.listing = {};
  // 只复核少量缺码，防止全市场源故障时向单股接口放大请求量。
  for (const code of absent.slice(0, 5)) {
    const symbol = require("../src/shared/market_of").symbolOf(code);
    try {
      const j = await feed.request("companyProfile", {code:symbol, prefer:"baostock"});
      const r = j.data.rows.find(row=>row.code===symbol);
      result.listing[code] = {source:j.source, status:r?.listing_status ?? null, outDate:r?.delisted_date ?? null};
    } catch { result.listing[code] = {status:null}; }
  }
  result.excluded = absent.filter(code=>result.listing[code]?.status==="delisted");
  result.missing = absent.filter(code=>!result.excluded.includes(code));
  if (!result.tradeDate) result.incomplete.push("tradeDate");
  else if (result.kline.last < result.tradeDate) result.pending.push("tradeDate");

  // /api/ulist 的 f66 不在基础快照里：必须走真实补齐路径后再判字段，不能只数 buildDiff。
  await ACADEMIC_FLOW.enrichDiff(diff, h.market.byCode, { log: () => {} });
  result.enriched = diff.filter(row=>h.market.byCode[row.f12] && (row.flowSrc==="eastmoney" || row.flowSrc==="tencent")).length;
  result.fields = {};
  result.empty = {};
  const TRADE_REQUIRED = new Set(["f2","f62","f66","f184","f124"]);
  for (const key of snapshot.FIELDS.split(",")) {
    const rows = diff.filter(row=>h.market.byCode[row.f12] && row[key]!=null &&
      (typeof row[key] !== "number" || Number.isFinite(row[key])));
    result.fields[key] = rows.length;
    const missing = diff.filter(row=>{
      const raw=h.market.byCode[row.f12];
      if (!raw || row[key]!=null) return false;
      if (TRADE_REQUIRED.has(key) && !(Number(raw.volume)>0)) return false;
      if (key==="f124" && !raw.ticktime) return false;
      return true;
    });
    if (missing.length) result.empty[key]=missing.map(row=>row.f12);
    if (missing.length) result.incomplete.push(key);
  }
  result.scope = "当前股票池行情与资金流补齐 + 单只日线；事件/分钟/期货/外汇等另见 reports 与 test_academic_*";
  console.log(JSON.stringify(result, null, 2));
  if (result.missing.length || result.incomplete.length || result.pending.length) process.exitCode=2;
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
