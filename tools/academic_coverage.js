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
  const result = { missing: [], incomplete: [] };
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
  result.missing = codes.filter(c=>!h.market.byCode[c]);
  result.listing = {};
  // 只复核少量缺码，防止全市场源故障时向单股接口放大请求量。
  for (const code of result.missing.slice(0, 5)) {
    const symbol = require("../src/shared/market_of").symbolOf(code);
    try {
      const j = await feed.request("companyProfile", {code:symbol, prefer:"baostock"});
      const r = j.data.rows.find(row=>row.code===symbol);
      result.listing[code] = {source:j.source, status:r?.listing_status ?? null, outDate:r?.delisted_date ?? null};
    } catch { result.listing[code] = {status:null}; }
  }
  if (!result.tradeDate || result.kline.last < result.tradeDate) result.incomplete.push("tradeDate");
  result.fields = {};
  for (const key of snapshot.FIELDS.split(",")) {
    result.fields[key] = diff.filter(row=>h.market.byCode[row.f12] && row[key]!=null &&
      (typeof row[key] !== "number" || Number.isFinite(row[key]))).length;
    if (result.fields[key] < codes.length) result.incomplete.push(key);
  }
  result.scope = "行情股票池和单只日线抽样，不含事件或分钟资金流";
  console.log(JSON.stringify(result, null, 2));
  if (result.missing.length || result.incomplete.length) process.exitCode=2;
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
