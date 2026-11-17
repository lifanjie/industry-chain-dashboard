#!/usr/bin/env node
/* backfill_lhb_mainflow_fflow.js — P0.1 Step B：用东财 fflow 接口回溯 lhb 存档的 mainFlow
 * 
 * 对每个 lhb 存档日，逐只查东财 fflow 日级资金流，注入 mainFlow 字段。
 * 东财 fflow 可回溯约 110 个交易日。
 * 
 * 用法：node tools/backfill_lhb_mainflow_fflow.js [--dry] [--pace MS] [--conc N]
 *   --dry    只打印计划
 *   --pace   请求间隔(ms)，默认 400
 *   --conc   并发数，默认 2（东财有频率限制）
 */
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");
const { DATA } = require("../data_root.js");
const MO = require("../src/shared/market_of.js");   /* ★ C2：secid 唯一实现 */
const EM = require("../src/shared/em_urls.js");   /* ★ C3：东财 URL/参数唯一实现 */

const DRY = process.argv.includes("--dry");
const PACE = parseInt((process.argv.find(a => a.startsWith("--pace=")) || "=400").split("=")[1], 10);
const CONC = parseInt((process.argv.find(a => a.startsWith("--conc=")) || "=2").split("=")[1], 10);

const EM_H = { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function fetchJson(url, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: 15000 }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", c => body += c);
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error("HTTP " + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

/** 获取单只股票的日级资金流（最近110天），返回 { "YYYY-MM-DD": mainFlow(元) } */
async function fetchFlowMap(code) {
  const secid = MO.secidOf(code);   /* ★ C2：secid 唯一实现 */
  const qs = EM.fflowKlineQs(secid, { lmt: 110 });   /* ★ C3：URL/参数唯一实现 */
  const hosts = EM.EM_FFLOW_HOSTS;
  for (const h of hosts) {
    try {
      const j = await fetchJson("https://" + h + EM.FFLOW_KLINE_PATH + "?" + qs, EM_H);
      const kl = j && j.data && j.data.klines;
      if (!Array.isArray(kl) || !kl.length) continue;
      const out = {};
      kl.forEach(line => {
        const f = String(line).split(",");
        if (f.length < 6) return;
        const main = parseFloat(f[1]);
        if (!isNaN(main)) out[f[0].replace(/-/g, "")] = Math.round(main);
      });
      return out;
    } catch (e) { await sleep(200); }
  }
  return null;
}

async function main() {
  const lhbDir = path.join(DATA, "lhb");
  const lhbFiles = fs.readdirSync(lhbDir).filter(f => /^\d{8}\.json$/.test(f)).sort();
  console.log("lhb 存档:", lhbFiles.length, "个");

  // Collect all unique codes across all archives
  const codeDays = {};  // { code: [d8, d8, ...] }
  lhbFiles.forEach(file => {
    const d8 = file.replace(".json", "");
    const data = JSON.parse(fs.readFileSync(path.join(lhbDir, file), "utf8"));
    const rows = [...(data.zt && data.zt.rows || []), ...(data.zb && data.zb.rows || [])];
    rows.forEach(r => {
      if (r.code && r.mainFlow == null) {
        if (!codeDays[r.code]) codeDays[r.code] = [];
        codeDays[r.code].push(d8);
      }
    });
  });

  const codes = Object.keys(codeDays);
  console.log("需要回填 mainFlow 的唯一代码:", codes.length, "只");
  if (!codes.length) { console.log("✓ 无需回填"); return; }

  // Show date range
  const allDays = new Set();
  codes.forEach(c => codeDays[c].forEach(d => allDays.add(d)));
  const sortedDays = [...allDays].sort();
  console.log("日期范围:", sortedDays[0], "~", sortedDays[sortedDays.length - 1], "(" + sortedDays.length + "天)");

  if (DRY) { console.log("(dry-run)"); return; }

  let okCodes = 0, failCodes = 0, injected = 0;
  const start = Date.now();

  // Process codes with concurrency limit
  for (let i = 0; i < codes.length; i += CONC) {
    const batch = codes.slice(i, i + CONC);
    const results = await Promise.all(batch.map(async code => {
      const flowMap = await fetchFlowMap(code);
      return { code, flowMap };
    }));

    for (const { code, flowMap } of results) {
      if (!flowMap || !Object.keys(flowMap).length) { failCodes++; continue; }
      okCodes++;

      // Inject into each day's archive
      const days = codeDays[code];
      for (const d8 of days) {
        const mf = flowMap[d8];
        if (mf == null) continue;

        const filePath = path.join(lhbDir, d8 + ".json");
        if (!fs.existsSync(filePath)) continue;

        const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
        let changed = false;
        ["zt", "zb"].forEach(pool => {
          const rows = data[pool] && data[pool].rows;
          if (!rows) return;
          rows.forEach(r => {
            if (r.code === code && r.mainFlow == null) {
              r.mainFlow = mf;
              changed = true;
            }
          });
        });

        if (changed) {
          const tmp = filePath + ".tmp";
          fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
          fs.renameSync(tmp, filePath);
          injected++;
        }
      }
    }

    if ((i + batch.length) % 20 < CONC) {
      const elapsed = ((Date.now() - start) / 1000).toFixed(0);
      console.log("  进度:", Math.min(i + CONC, codes.length), "/", codes.length,
        "(" + elapsed + "s) ok=" + okCodes, "fail=" + failCodes, "injected=" + injected);
    }
    if (PACE > 0 && i + CONC < codes.length) await sleep(PACE);
  }

  const total = ((Date.now() - start) / 1000).toFixed(1);
  console.log("\n✓ 完成:", okCodes, "只成功 /", failCodes, "只失败 / 注入", injected, "条 (" + total + "s)");
}

main().catch(e => { console.error("FATAL:", e); process.exit(1); });
