#!/usr/bin/env node
/* =============================================================================
 * history_code_fill.js — `history_backfill.js --code=…` 的实现层（**只补指定标的**）
 *
 * 为什么单开一个文件（2026-12-11）：`history_backfill.js` 贴死长度棘轮（基线 608 + 容差 5），
 *   而"补指定代码"要 ~90 行（计划 / 每只只抓一次 / 逐日复用 / `_codefill` 留证 / 原子写）。
 *   按本仓纪律**拆出来，不抬棘轮**（与 `chain_fill.js → chain_fill_cli.js` 同一处置）。
 *
 * 来历：新入池的标的（如 300795 米奥会展）在 `history/` 里**一行都没有** —— 快照只能当天抓，
 *   于是「多日对比 / 连续资金流 / 股性 hs」都看不见它。全量回填顶不上：实测 2026-10-19 一天就缺
 *   1147 只（池 2691 对当天存档 1544 行）⇒ 上万次上游请求。
 *
 * 语义（三条，缺一条就会出事）：
 *   ① **每个代码只抓一次**（腾讯日K + 资金流各 1 次请求），逐日复用同一份 —— 不是每天抓一遍；
 *   ② **不动** `coverage` / `partial` / `pool`：那是"抓取当时"的覆盖记录。拿**今天的池**去重判历史那天，
 *      会把本来能参与对比的日子标成 `partial`（多日对比据此跳过该日）⇒ 这是回归，不是修复；
 *      本模块只做"加行 + `count` 随行数走 + `_codefill` 留证"。
 *   ③ **幂等**：某日已有该代码就跳过；重复执行不改变结果。
 *
 * 依赖注入（避免与 history_backfill 成环）：`run({fetchOne, buildRow, sleep, …})`。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

/** 解析 `--code` 的值。返回 `{codes:null}`（没给）/ `{codes:[…]}`（合法）/ `{error:"…"}`（给了但不可用）。
 *  ⚠ 给了但解析不出**必须报错**（退 2）：静默当成"没给"就会掉进全量回填那条重路。 */
function parse(raw) {
  if (raw == null) return { codes: null };
  const arr = String(raw).split(/[,，\s]+/).map(s => s.replace(/\D/g, "")).filter(s => /^\d{6}$/.test(s));
  if (!arr.length) return { error: "--code 需要 6 位代码（收到 " + (String(raw).trim() === "" ? "(空)" : raw) + "）：`--code=300795` 或 `--code 300795`" };
  return { codes: Array.from(new Set(arr)) };
}

/** 原子落盘（逐日存档正本的唯一写入实现）：先写同目录 `.tmp` 再 rename。
 *  非原子写 + 中途被杀 = 半截 JSON ⇒ 该日解析失败（看起来像修好了，存档其实是坏的）；
 *  同目录 rename 是原子的，残留 `.tmp` 不会被 `listDates()` 的 `^\d{8}\.json$` 当成存档日。 */
function writeAtomic(fp, snap) {
  const tmp = fp + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(snap), "utf8");
  fs.renameSync(tmp, fp);
}

/**
 * @param {object} o
 * @param {string[]} o.codes    目标代码（6 位）
 * @param {string}   o.hist     存档目录
 * @param {string[]} o.files    存档文件名（YYYYMMDD.json，已按需筛过）
 * @param {object[]} o.pool     股票池 [{code,name,seg,preset}]
 * @param {boolean}  o.dry
 * @param {boolean}  o.noFlow   跳过资金流（只用腾讯日K）
 * @param {number}   o.pace     每只代码之间的步频（ms）
 * @param {function} o.fetchOne / o.buildRow / o.sleep  注入（唯一实现仍在 history_backfill）
 */
async function run(o) {
  const byCode = {};
  (o.pool || []).forEach(x => { byCode[x.code] = x; });
  const targets = (o.codes || []).filter(c => byCode[c]);
  const unknown = (o.codes || []).filter(c => !byCode[c]);
  if (unknown.length) console.log("[backfill] ⚠ 不在股票池里（跳过）：" + unknown.join(","));
  if (!targets.length) { console.log("[backfill] ✗ --code 指定的代码一个都不在池里，未做任何事"); return { files: 0, filled: 0, fail: 0 }; }
  const files = o.files || [];
  if (!files.length) { console.log("[backfill] history/ 下没有 YYYYMMDD.json 存档"); return { files: 0, filled: 0, fail: 0 }; }
  console.log("[backfill] --code 模式：目标 " + targets.join(",") + " | 待检查存档 " + files.length + " 个" +
    (o.noFlow ? " | 跳过资金流" : "") + (o.dry ? " | DRY-RUN（不抓取、不写入）" : ""));

  const plan = files.map(f => {
    const fp = path.join(o.hist, f);
    const snap = JSON.parse(fs.readFileSync(fp, "utf8"));
    const stocks = snap.stocks || {};
    const date = f.replace(/\.json$/, "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    return { f: f, fp: fp, snap: snap, stocks: stocks, date: date, missing: targets.filter(c => !stocks[c]) };
  });
  const dayN = plan.filter(x => x.missing.length).length;
  const rowN = plan.reduce((s, x) => s + x.missing.length, 0);
  console.log("[backfill] 需要补的存档日 " + dayN + " / " + files.length + "（合计 " + rowN + " 行）");
  if (o.dry) {
    plan.filter(x => x.missing.length).forEach(x => console.log("  " + x.f + "（" + x.date + "）缺 " + x.missing.join(",")));
    return { files: files.length, filled: 0, fail: 0, dry: true, days: dayN, rows: rowN };
  }

  /* ① 每只抓一次（日K 与资金流都覆盖上百个交易日 ⇒ 逐日复用同一份） */
  const gotByCode = {};
  for (const code of targets) {
    const got = await o.fetchOne(code, !o.noFlow);
    if (!got) { console.log("  ✗ " + code + " " + byCode[code].name + " 日K 抓取失败（重试都空）"); continue; }
    gotByCode[code] = got;
    await o.sleep(o.pace + Math.floor(Math.random() * o.pace));
  }
  const gotCodes = Object.keys(gotByCode);
  if (!gotCodes.length) { console.log("[backfill] ✗ 目标代码全部抓取失败，未写任何存档"); return { files: files.length, filled: 0, fail: targets.length }; }

  /* ② 逐日补齐（纯本地构造，不再打上游） */
  let filledN = 0;
  const noData = [];
  plan.forEach(x => {
    if (!x.missing.length) return;
    const filled = {};
    x.missing.forEach(code => {
      const got = gotByCode[code];
      if (!got) return;
      const row = o.buildRow(code, byCode[code], got.rows, got.flow, x.date);
      if (row && row.price != null) filled[code] = row; else noData.push(x.date + " " + code);
    });
    const n = Object.keys(filled).length;
    if (!n) return;
    Object.keys(filled).forEach(c => { x.stocks[c] = filled[c]; });
    x.snap.stocks = x.stocks;
    x.snap.count = Object.keys(x.stocks).length;
    x.snap._codefill = {
      at: new Date().toISOString().slice(0, 19), codes: gotCodes, filled: n,
      src: o.noFlow ? "tencent" : "tencent+eastmoney",
      note: "只补指定代码（bf:1，无 turnover/pe/mcap）；coverage/partial 未重判"
    };
    writeAtomic(x.fp, x.snap);
    filledN += n;
    console.log("  ✓ " + x.f + "（" + x.date + "）补 " + Object.keys(filled).join(",") + " → 行 " + x.snap.count);
  });
  console.log("\n[backfill] --code 完成：共补 " + filledN + " 行（" + gotCodes.join(",") + "）" +
    (noData.length ? "；当日无K线（停牌/未上市）" + noData.length + " 处：" + noData.slice(0, 6).join(" · ") : ""));
  return { files: files.length, filled: filledN, fail: targets.length - gotCodes.length, noData: noData.length };
}

module.exports = { parse: parse, writeAtomic: writeAtomic, run: run };
