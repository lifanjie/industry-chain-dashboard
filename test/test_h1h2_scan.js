#!/usr/bin/env node
/* =============================================================================
 * test_h1h2_scan.js — H1/H2 购买提示扫描纯函数测试
 *
 * 为什么必须测：
 *   h1Check / h2Check 是定时触发的判定逻辑，不参与选股主链，
 *   但直接影响用户看到的"购买提示"质量。参数漂移会静默改变命中集合。
 *   这里用合成数据钉死判定边界，防止后续改动悄悄放宽/收紧条件。
 *
 * 用法：node test/test_h1h2_scan.js
 * ==========================================================================*/
"use strict";

const { h1Check, h2Check } = require("../src/server/h1h2_scan.js");

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
};
const section = t => console.log("\n=== " + t + " ===");

/* ---------- 合成数据工厂 ---------- */
function makePoolRow(overrides) {
  return Object.assign({
    code: "600000", name: "浦发银行", grade: "A", amountYi: 2.5,
    volRatio: 1.5, pos: 20, limitHint: 12.00, stopPrice: 10.50, stale: false,
  }, overrides);
}

function makeMarket(overrides) {
  return Object.assign({
    name: "浦发银行", price: 10.0, open: 9.8, high: 10.2, low: 9.7,
    prevClose: 9.9, chg: 1.01, mainFlow: 5e7, mcap: 5e10,
  }, overrides);
}

function makeBars(n, base, trend) {
  /* 生成 n 根收盘价序列，base 起步，trend 每根增量 */
  const bars = [];
  for (let i = 0; i < n; i++) bars.push(base + i * trend);
  return bars;
}

function makeKlines(n, base, volBase) {
  /* 生成 n 根 OHLCV，用于 H2 */
  const klines = [];
  for (let i = 0; i < n; i++) {
    const c = base + i * 0.1;
    klines.push({
      open: c - 0.05, high: c + 0.1, low: c - 0.1, close: c,
      volume: volBase * (0.5 + Math.random() * 0.3),
    });
  }
  return klines;
}

/* ========== H1 判定测试 ========== */
section("H1 基础命中");
{
  /* H1 要求：站上MA20 + r20<0（近期下跌）+ 上影线短 + 价格<MA60 */
  const r = makePoolRow({ pos: 20, volRatio: 1.5, grade: "A", amountYi: 2.0 });
  /* 前20根从10跌到9.5，后5根反弹到9.74（站上MA20但r20仍为负） */
  const bars = [];
  for (let i = 0; i < 20; i++) bars.push(10 - i * 0.025);
  for (let i = 0; i < 5; i++) bars.push(9.5 + i * 0.06);
  const last = bars[bars.length - 1];
  const m = makeMarket({ mainFlow: 5e7, mcap: 5e10, prevClose: last - 0.02, high: last + 0.02, open: last - 0.05, price: last });
  const ma60 = null;
  const result = h1Check(r, m, bars, ma60);
  chk("H1 基础命中返回非空", result !== null);
  if (result) {
    chk("H1 model=H1", result.model === "H1");
    chk("H1 code=600000", result.code === "600000");
    chk("H1 dev60=null（ma60 未给）", result.dev60 === null);
    chk("H1 shadowNote=空（vr≥1.3 非试盘）", result.shadowNote === "");
    const r2 = h1Check(makePoolRow({ volRatio: 1.2 }), makeMarket({ prevClose: last - 0.02, high: last + 0.06, open: last - 0.05, price: last }), bars, 11.0);
    chk("H1 dev60 为负（price<ma60）", !!r2 && r2.dev60 < 0);
    chk("H1 shadowNote=试盘（vr<1.3 且上影>0）", !!r2 && r2.shadowNote === "试盘");
  }
}

section("H1 排除条件");
{
  const baseR = makePoolRow();
  const baseM = makeMarket();
  const baseBars = makeBars(25, 9.5, 0.02);

  /* pos > 35 */
  chk("H1 pos>35 排除", h1Check(makePoolRow({ pos: 40 }), baseM, baseBars, null) === null);
  /* r20 >= 0（20日涨幅非负） */
  const flatBars = makeBars(25, 10, 0); /* 全平，r20=0 */
  chk("H1 r20>=0 排除", h1Check(baseR, baseM, flatBars, null) === null);
  /* volRatio <= 1.01 */
  chk("H1 vr<=1.01 排除", h1Check(makePoolRow({ volRatio: 1.0 }), baseM, baseBars, null) === null);
  /* grade 不在 [A,B] */
  chk("H1 grade=C 排除", h1Check(makePoolRow({ grade: "C" }), baseM, baseBars, null) === null);
  /* amountYi < 0.8 */
  chk("H1 amt<0.8 排除", h1Check(makePoolRow({ amountYi: 0.5 }), baseM, baseBars, null) === null);
  /* 蓝筹（mcap >= 2000亿） */
  chk("H1 蓝筹排除", h1Check(baseR, makeMarket({ mcap: 2e11 }), baseBars, null) === null);
  /* mainFlow <= 0 */
  chk("H1 flow<=0 排除", h1Check(baseR, makeMarket({ mainFlow: 0 }), baseBars, null) === null);
  /* 价格 >= MA60 */
  const ma60 = 9.0;
  chk("H1 price>=ma60 排除", h1Check(baseR, makeMarket({ price: 9.5 }), baseBars, ma60) === null);
  /* bars 不足 21 根 */
  chk("H1 bars<21 排除", h1Check(baseR, baseM, makeBars(20, 9.5, 0.02), null) === null);
}

/* ========== H2 判定测试 ========== */
section("H2 基础命中");
{
  const r = makePoolRow({ grade: "A", amountYi: 2.0 });
  const m = makeMarket({ mainFlow: 5e7, mcap: 5e10 });
  /* H2 需要 ≥7 根：基底 + 5根蓄势（量递减使 lowVrCount≥4）+ 突破日（放量创新高） */
  const klines = [
    { open: 10, high: 10.1, low: 9.95, close: 10.0, volume: 2000 },   /* 基底 */
    { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 2000 }, /* 蓄势1 */
    { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 1500 }, /* 蓄势2 */
    { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 1100 }, /* 蓄势3 */
    { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 800 },  /* 蓄势4 */
    { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 600 },  /* 蓄势5 */
    { open: 10.1, high: 10.8, low: 10.05, close: 10.7, volume: 3000 },/* 突破 */
  ];
  const result = h2Check(r, m, klines, 5e7);
  chk("H2 基础命中返回非空", result !== null);
  if (result) {
    chk("H2 model=H2", result.model === "H2");
    chk("H2 code=600000", result.code === "600000");
  }
}

section("H2 排除条件");
{
  const baseR = makePoolRow();
  const baseM = makeMarket({ mainFlow: 5e7, mcap: 5e10 });
  /* 合格 klines 基准（与基础命中同款） */
  function goodKlines() {
    return [
      { open: 10, high: 10.1, low: 9.95, close: 10.0, volume: 2000 },
      { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 2000 },
      { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 1500 },
      { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 1100 },
      { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 800 },
      { open: 10, high: 10.08, low: 9.96, close: 10.02, volume: 600 },
      { open: 10.1, high: 10.8, low: 10.05, close: 10.7, volume: 3000 },
    ];
  }

  /* klines 不足 */
  chk("H2 klines<7 排除", h2Check(baseR, baseM, goodKlines().slice(0, 6), 5e7) === null);
  /* 突破日涨幅 <= 0 */
  const noBreak = goodKlines();
  noBreak[6].close = 9.9; /* 突破日跌了 */
  chk("H2 突破日跌 排除", h2Check(baseR, baseM, noBreak, 5e7) === null);
  /* 量比 < 1.5 */
  const lowVr = goodKlines();
  lowVr[5].volume = 1200; /* avgPrev5=1000, vr=1.2 < 1.5 */
  chk("H2 vr<1.5 排除", h2Check(baseR, baseM, lowVr, 5e7) === null);
  /* mainFlow <= 0 */
  chk("H2 flow<=0 排除", h2Check(baseR, baseM, goodKlines(), 0) === null);
  /* grade=C */
  chk("H2 grade=C 排除", h2Check(makePoolRow({ grade: "C" }), baseM, goodKlines(), 5e7) === null);
  /* 蓝筹 */
  chk("H2 蓝筹排除", h2Check(baseR, makeMarket({ mcap: 2e11, mainFlow: 5e7 }), goodKlines(), 5e7) === null);
}

/* ========== 导出面守卫 ========== */
section("导出面");
{
  const mod = require("../src/server/h1h2_scan.js");
  chk("导出 scan", typeof mod.scan === "function");
  chk("导出 h1Check", typeof mod.h1Check === "function");
  chk("导出 h2Check", typeof mod.h2Check === "function");
}

/* ========== 汇总 ========== */
console.log("\n========================================================");
if (fail === 0) {
  console.log("✓ 全部通过 " + pass + " 项");
  process.exit(0);
} else {
  console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项");
  failures.forEach(f => console.log("  - " + f));
  process.exit(1);
}
