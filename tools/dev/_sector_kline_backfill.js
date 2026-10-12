#!/usr/bin/env node
/* =============================================================================
 * _sector_kline_backfill.js — ashareapi 板块指数日K历史回填（★ 2026-10-11）
 *
 * 从 ashareapi /v1/kline 拉取 31 个行业板块指数的 640 天日K，
 * 存入 data/sector_klines/YYYYMMDD.json。
 *
 * 用途：构造"板块动量因子"——某板块近期涨幅是否预测该板块内个股未来收益。
 *
 * ⚠ 开发期一次性脚本（_前缀），不进部署包。
 * ==========================================================================*/
"use strict";
var fs = require("fs");
var path = require("path");
var DATA = require("../../data_root.js").DATA;
/* ★ 2026-10-12 修：`ashareapi` 的**主机名只许住在适配层**（`src/fetch/ashare_source.js`，判据见
 *   `test_ashare_source.js` §12b —— 它按字面量扫全仓，**连注释里的也算**）。本文件原先自己拼了一份
 *   `v1/kline` 的绝对 URL + 自己的 Authorization 头 ⇒ 那条断言红
 *   （`ashareapi 主机名只住在适配层 ｜ tools/dev/_sector_kline_backfill.js`）。
 *   现在改走适配层的 `restGet()`（同一份 base / 同一份取 Key 逻辑 / 同一份错误形态），
 *   所以本文件里**一个主机名字面量都不该再有**。 */
var AS = require(path.resolve(__dirname, "..", "..", "src", "fetch", "ashare_source.js"));

var KEY = process.env.ASHAREAPI_KEY || "";
if (!KEY) { console.error("需要 ASHAREAPI_KEY 环境变量"); process.exit(1); }

var SUB = "sector_klines";
var COUNT = 640;
var PACE = 300; /* ms between requests */

function subDir() { return path.join(DATA, SUB); }

/* 31 个行业板块 */
var SECTORS = [
  { code: "pt01801120", name: "食品饮料" }, { code: "pt01801110", name: "家用电器" },
  { code: "pt01801730", name: "电力设备" }, { code: "pt01801150", name: "医药生物" },
  { code: "pt01801080", name: "电子" },     { code: "pt01801050", name: "有色金属" },
  { code: "pt01801210", name: "社会服务" }, { code: "pt01801770", name: "通信" },
  { code: "pt01801880", name: "汽车" },     { code: "pt01801710", name: "建筑材料" },
  { code: "pt01801750", name: "计算机" },   { code: "pt01801780", name: "银行" },
  { code: "pt01801030", name: "基础化工" }, { code: "pt01801230", name: "综合" },
  { code: "pt01801980", name: "美容护理" }, { code: "pt01801950", name: "煤炭" },
  { code: "pt01801960", name: "石油石化" }, { code: "pt01801010", name: "农林牧渔" },
  { code: "pt01801160", name: "公用事业" }, { code: "pt01801040", name: "钢铁" },
  { code: "pt01801170", name: "交通运输" }, { code: "pt01801140", name: "轻工制造" },
  { code: "pt01801890", name: "机械设备" }, { code: "pt01801180", name: "房地产" },
  { code: "pt01801720", name: "建筑装饰" }, { code: "pt01801970", name: "环保" },
  { code: "pt01801200", name: "商贸零售" }, { code: "pt01801790", name: "非银金融" },
  { code: "pt01801740", name: "国防军工" }, { code: "pt01801130", name: "纺织服饰" },
  { code: "pt01801760", name: "传媒" }
];

function fetchKline(code, count) {
  /* 唯一取数口：适配层的 `restGet`（自己不再拼主机名/不再自己造 Authorization 头） */
  return AS.restGet("/v1/kline", { code: code, period: "day", count: count })
    .then(function (r) { return r.body; })
    .catch(function (e) { return { error: e.message }; });
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function main() {
  var dir = subDir();
  fs.mkdirSync(dir, { recursive: true });
  console.log("[sector-kline] 开始回填 " + SECTORS.length + " 个行业 × " + COUNT + " 天");

  /* 拉全部板块 */
  var allBars = {}; /* { ptCode: [{date,open,high,low,close,volume},...] } */
  var failed = [];
  for (var i = 0; i < SECTORS.length; i++) {
    var s = SECTORS[i];
    var r = await fetchKline(s.code, COUNT);
    if (r.data && Array.isArray(r.data) && r.data.length > 0) {
      allBars[s.code] = r.data;
      process.stderr.write("[sector-kline] " + (i + 1) + "/" + SECTORS.length + " " + s.name + " (" + s.code + ") " + r.data.length + " bars\n");
    } else {
      failed.push(s.code + "(" + s.name + "): " + (r.error || "no data"));
      process.stderr.write("[sector-kline] " + (i + 1) + "/" + SECTORS.length + " " + s.name + " FAILED\n");
    }
    if (PACE > 0 && i < SECTORS.length - 1) await sleep(PACE);
  }

  console.log("[sector-kline] 抓取完成：成功 " + Object.keys(allBars).length + " / " + SECTORS.length);
  if (failed.length) {
    console.log("[sector-kline] 失败：");
    failed.forEach(function (f) { console.log("  " + f); });
  }

  /* 按日期重组 */
  var byDate = {};
  Object.keys(allBars).forEach(function (ptCode) {
    allBars[ptCode].forEach(function (bar) {
      var d = String(bar.date || "").replace(/-/g, "");
      if (d.length !== 8) return;
      if (!byDate[d]) byDate[d] = {};
      byDate[d][ptCode] = {
        o: parseFloat(bar.open), h: parseFloat(bar.high),
        l: parseFloat(bar.low), c: parseFloat(bar.last),
        v: parseFloat(bar.volume), a: parseFloat(bar.amount)
      };
    });
  });

  var dates = Object.keys(byDate).sort();
  console.log("[sector-kline] 日期范围：" + dates[0] + " ~ " + dates[dates.length - 1] + "（" + dates.length + " 天）");

  /* 写入 */
  var written = 0, totalBytes = 0;
  dates.forEach(function (date) {
    var rec = { date: date, sectors: byDate[date], n: Object.keys(byDate[date]).length };
    var p = path.join(dir, date + ".json");
    var content = JSON.stringify(rec) + "\n";
    fs.writeFileSync(p, content);
    written++;
    totalBytes += content.length;
  });

  console.log("[sector-kline] 完成：写入 " + written + " 天 | " + Math.round(totalBytes / 1024) + " KB → " + dir);
}

main().catch(function (e) { console.error("[sector-kline] 异常：" + e.message); process.exit(1); });
