const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* 临时工具：用**外部实现**（stock-sdk 的东财 CYQ 移植，装在 %TEMP%\cyqref）在合成K线上生成
 * 「筹码分布」回归基准值，供 test_cyq.js 固化。基准值必须来自外部实现，不能来自本项目代码 ——
 * 否则只是把本项目可能的移植错误锁进测试。
 * 用法：node _gen_cyq_fixture.js > _cyq_fixture.txt */
"use strict";
const Ref = require(process.env.TEMP + "/cyqref/node_modules/stock-sdk/dist/indicators.cjs");

/* 确定性伪随机（线性同余），不依赖 Math.random */
let seed = 20260917;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

/* 合成 60 根日K：含 ①普通波动 ②一字板（高==低，涨停）③零换手日 ④极低换手日 */
const bars = [];
let px = 20;
for (let i = 0; i < 60; i++) {
  const drift = (i < 25 ? 1 : -1) * 0.012 + (rnd() - 0.5) * 0.05;
  const o = px;
  let c = Math.max(1, +(o * (1 + drift)).toFixed(2));
  let h = +(Math.max(o, c) * (1 + rnd() * 0.02)).toFixed(2);
  let l = +(Math.min(o, c) * (1 - rnd() * 0.02)).toFixed(2);
  let tr = +(0.4 + rnd() * 6).toFixed(2);
  if (i === 41) { c = +(o * 1.1).toFixed(2); h = c; l = c; tr = 0.6; }      /* 一字板（高==低） */
  if (i === 33) tr = 0;                                                     /* 零换手 */
  if (i === 50) tr = 0.03;                                                  /* 极低换手 */
  px = c;
  const dt = new Date(Date.UTC(2026, 5, 1 + i));
  bars.push({ d: dt.toISOString().slice(0, 10), o: o, h: h, l: l, c: c, tr: tr });
}
const klines = bars.map(b => ({ date: b.d, open: b.o, high: b.h, low: b.l, close: b.c, turnoverRate: b.tr }));
const out = {};
for (const range of [0, 20, 60]) {
  out["r" + range] = Ref.calcChipDistribution(klines, { range: range, tail: 3 });
}
console.log(JSON.stringify({ bars: bars, exp: out }));
const fs = require("fs");
fs.writeFileSync(path.resolve(__dirname, "../..") + "/_cyq_fixture.json", JSON.stringify({ bars: bars, exp: out }));
fs.writeFileSync(path.resolve(__dirname, "../..") + "/_cyq_fixture_snippet.js", "const CYQ_FIXTURE = " + JSON.stringify({ bars: bars, exp: out }) + ";\n");
