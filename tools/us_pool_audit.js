#!/usr/bin/env node
/* =============================================================================
 * us_pool_audit.js — 隔夜美股池「代表性」只读审计（2026-11-09）
 *
 * 回答用户点名的问题：**美股股票池的代表性是否合理**。本工具只量、不改：
 *   · 池子：行数 / 唯一数 / 分组规模 / 重复 / 无归属；
 *   · 链覆盖：全部 A 股产业链里多少条有美股锚、每条 A 股覆盖多少、缺哪几条（+原因）；
 *   · 映射：US_MAP 条数 / strength 1·2 / A 股唯一代码 / 名称缺失 / 错链回退；
 *   · 市值（--live）：有市值只数 / 池内总市值 / 组集中度 / **美股 top50 命中数与覆盖市值**；
 *   · `--write`：把同一份数字写成 `docs/us_pool_audit.md`（结论文档，不是门禁）。
 *
 * 用法：
 *   node tools/us_pool_audit.js                 # 离线（只读 us_data/presets，不联网）
 *   node tools/us_pool_audit.js --live          # 额外拉 mcap/top50（腾讯批量，一次性）
 *   node tools/us_pool_audit.js --json          # 机器面
 *   node tools/us_pool_audit.js --write         # 写 docs/us_pool_audit.md（可配 --live）
 *
 * 纪律：只读；不写 data/；不装依赖；--live 失败如实退出 1，不拿 0 冒充。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const DATA = require("../data_root.js").DATA;
const PM = require("../src/core/presets_map.js");
const USM = require("../src/core/us_map.js");
const USCH = require("../src/server/us_chains.js");
const USB = require("../src/server/us_build.js");

const KNOWN = ["--json", "--live", "--write", "--help", "-h"];
const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node tools/us_pool_audit.js [--live] [--json] [--write]");
if (_g.exit !== null) process.exit(_g.exit);
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
/* 美股 top50 参考名单（按 2026-11 市值；只作"覆盖了多少大票"的固定参照，不随行情重排）。
 * GOOGL 与池内 usGOOG 是同一公司（双股权），用别名算命中，不重复计入。 */
const TOP50 = ["AAPL", "NVDA", "MSFT", "GOOGL", "AMZN", "META", "AVGO", "TSLA", "BRK.B", "LLY",
  "WMT", "JPM", "V", "ORCL", "MA", "NFLX", "XOM", "COST", "JNJ", "PG", "HD", "ABBV", "BAC", "KO",
  "CRM", "CVX", "MRK", "AMD", "PEP", "TMO", "ADBE", "CSCO", "LIN", "MCD", "ACN", "ABT", "QCOM",
  "INTU", "TXN", "IBM", "CAT", "GE", "VZ", "DIS", "NOW", "AMGN", "PM", "ISRG", "RTX", "SPGI"];
const ALIAS = { GOOGL: "usGOOG" };

function pct(n, d) { return d ? Math.round(n / d * 1000) / 10 : null; }
function round(v, n) { return v == null ? null : Math.round(v * Math.pow(10, n)) / Math.pow(10, n); }

function offline() {
  const U = { D: [], G: [], M: {}, SA: {}, GAPS: {} };
  const sb = {}; const vm = require("vm"); vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "us_data.js"), "utf8") +
    "; this.__U={D:US_DEFAULT,G:US_GROUPS,M:US_MAP,SA:US_SELF_ANCHOR,GAPS:US_CHAIN_GAPS};", sb);
  Object.assign(U, sb.__U);
  const P = PM.readPresets(DATA);
  const members = USCH.membership(U.M, P);
  const chains = USCH.rows(members, P, {}, USB.stats, U.GAPS);
  const codes = U.D.map(x => x.c);
  const uniq = Object.keys(codes.reduce((m, c) => (m[c] = 1, m), {}));
  const groups = (U.G || []).filter(g => g.g !== "idx").map(g => ({
    g: g.g, l: g.l, n: U.D.filter(x => x.g === g.g || (x.also || []).indexOf(g.g) >= 0).length
  })).filter(g => g.n > 0);
  const link = { items: 0, s1: 0, s2: 0, a: {} };
  Object.keys(U.M).forEach(us => (U.M[us].items || []).forEach(it => {
    link.items++; if (it[2] === 1) link.s1++; else link.s2++; link.a[it[0]] = 1;
  }));
  return {
    def: { rows: U.D.length, unique: uniq.length, codes: uniq },
    groups: groups.sort((a, b) => b.n - a.n),
    chains: chains.map(c => ({ key: c.key, l: c.l, n: c.n, aTotal: c.aTotal, aMapped: c.aMapped, aS1: c.aStrength1, gap: c.gap })),
    links: { us: Object.keys(U.M).length, items: link.items, s1: link.s1, s2: link.s2, aCodes: Object.keys(link.a).length },
    anchors: Object.keys(U.SA || {}).length,
    noMap: U.D.filter(x => x.g !== "idx" && !U.M[x.c] && !U.SA[x.c]).map(x => x.c),
    dupRows: codes.filter((c, i, a) => a.indexOf(c) !== i)
  };
}

async function live(base) {
  const Q = require("../src/fetch/us_quotes.js");
  const meta = USM.readUsMap(DATA);
  const pool = (meta.usDef || []).map(x => ({ c: x.c, src: x.src, secid: x.secid }));
  const extra = TOP50.filter(t => !pool.some(x => x.c === ("us" + t)) && !(ALIAS[t] && pool.some(x => x.c === ALIAS[t])))
    .map(t => ({ c: "us" + t }));
  const r = await Q.fetchQuotes(pool.concat(extra), { fresh: true });
  const q = r.quotes || {};
  const mc = c => (q[c] && q[c].mcap > 0 ? q[c].mcap : 0);
  const poolCap = base.def.codes.reduce((s, c) => s + mc(c), 0);
  const poolMc = base.def.codes.filter(c => mc(c) > 0).length;
  const top = TOP50.map(t => {
    const c = ALIAS[t] || ("us" + t);
    const inPool = base.def.codes.indexOf(c) >= 0;
    return { t: t, c: c, inPool: inPool, cap: mc(c) };
  });
  const topCap = top.reduce((s, x) => s + x.cap, 0);
  const hit = top.filter(x => x.inPool);
  const byGroup = base.groups.map(g => {
    const items = (meta.usDef || []).filter(x => x.g === g.g || (x.also || []).indexOf(g.g) >= 0);
    const caps = items.map(x => mc(x.c)).filter(v => v > 0).sort((a, b) => b - a);
    const sum = caps.reduce((a, b) => a + b, 0);
    return { g: g.g, l: g.l, n: g.n, cap: sum, top3: pct(caps.slice(0, 3).reduce((a, b) => a + b, 0), sum) };
  });
  return {
    quotes: Object.keys(q).length, errors: r.errors || [],
    poolMc: poolMc, poolCap: round(poolCap / 10000, 2),
    top: { n: TOP50.length, hit: hit.length, hitPct: pct(hit.length, TOP50.length),
      capPct: pct(hit.reduce((s, x) => s + x.cap, 0), topCap), missing: top.filter(x => !x.inPool).map(x => x.t) },
    byGroup: byGroup
  };
}

function render(base, lv) {
  const L = [];
  L.push("# 美股股票池代表性审计（隔夜美股 /us v2）");
  L.push("");
  L.push("> 生成：`node tools/us_pool_audit.js" + (lv ? " --live" : "") + "`（只读；不写 data/）。");
  L.push("> 口径：池子 = `US_DEFAULT` 行；唯一 = 按代码去重；链 = `US_MAP` 有效 preset 聚合；");
  L.push("> top50 = 2026-11 固定参照名单（GOOGL 与池内 usGOOG 视同）。");
  L.push("");
  L.push("## 1. 池子");
  L.push("");
  L.push("| 指标 | 值 |");
  L.push("|---|---|");
  L.push("| 行数 / 唯一代码 | " + base.def.rows + " / " + base.def.unique + " |");
  L.push("| 行级重复 | " + (base.dupRows.length ? base.dupRows.join("、") : "0") + " |");
  L.push("| 无归属（非指数且无映射/锚） | " + (base.noMap.length ? base.noMap.join("、") : "0") + " |");
  L.push("| 分组（正文） | " + base.groups.length + " |");
  L.push("");
  L.push("## 2. A 股链覆盖");
  L.push("");
  L.push("| 链路 | 美股锚 | A 股覆盖 | strength1 A 股 | 缺口原因 |");
  L.push("|---|---:|---:|---:|---|");
  base.chains.forEach(c => L.push("| " + c.l + " (`" + c.key + "`) | " + c.n + " | " + c.aMapped + "/" + c.aTotal + " | " + c.aS1 + " | " + (c.gap || "") + " |"));
  const covered = base.chains.filter(c => c.n > 0).length;
  L.push("");
  L.push("- **覆盖 " + covered + "/" + base.chains.length + " 条链**；未覆盖 " + (base.chains.length - covered) + " 条（原因见上）。");
  L.push("");
  L.push("## 3. 映射与名称");
  L.push("");
  L.push("| 指标 | 值 |");
  L.push("|---|---|");
  L.push("| US_MAP 美股 / 条目 | " + base.links.us + " / " + base.links.items + " |");
  L.push("| strength 1 / 2 | " + base.links.s1 + " / " + base.links.s2 + " |");
  L.push("| A 股唯一代码 | " + base.links.aCodes + " |");
  L.push("| 情绪锚（无个股映射） | " + base.anchors + " |");
  if (lv) {
    L.push("");
    L.push("## 4. 市值与 top50（--live）");
    L.push("");
    L.push("| 指标 | 值 |");
    L.push("|---|---|");
    L.push("| 有报价 / 有市值 | " + lv.quotes + " / " + lv.poolMc + " |");
    L.push("| 池内总市值（万亿美元） | " + lv.poolCap + " |");
    L.push("| top50 命中（只数） | " + lv.top.hit + "/" + lv.top.n + "（" + lv.top.hitPct + "%） |");
    L.push("| top50 覆盖市值 | " + lv.top.capPct + "% |");
    L.push("| top50 未命中 | " + (lv.top.missing.join("、") || "0") + " |");
    L.push("");
    L.push("| 组 | 只数 | 组市值（万亿美元） | top3 集中度 |");
    L.push("|---|---:|---:|---:|");
    lv.byGroup.forEach(g => L.push("| " + g.l + " | " + g.n + " | " + round(g.cap / 10000, 2) + " | " + (g.top3 == null ? "—" : g.top3 + "%") + " |"));
    if (lv.errors && lv.errors.length) L.push("", "> ⚠ 上游错误：" + lv.errors.join("；"));
  }
  L.push("");
  L.push("## 结论（判据）");
  L.push("");
  L.push("- 池子**不是美股宽基指数**：它是「A 股产业链信号集」。判断代表性看两件事：");
  L.push("  ① **A 股链覆盖**（当前 " + covered + "/" + base.chains.length + "；diamond/fusion 无纯美股对标，如实留缺口）；");
  L.push("  ② **美股大票命中**（--live 的 top50 命中；只补与 A 股链有关的，不追平 BRK/V/MA/COST/UNH 等非主题巨头）。");
  L.push("- 新增映射一律 strength=2（显示/联动），`usONR` 因子只吃 strength=1 ⇒ 不改选股/排序；");
  L.push("  因子口径的冻结数是 **" + base.links.s1 + " 条**，由 `test/test_us_pool.js` ②c/②d 钉住。");
  L.push("");
  return L.join("\n");
}

(async () => {
  const base = offline();
  let lv = null;
  if (HAS("--live")) {
    try { lv = await live(base); } catch (e) { console.error("[us_pool_audit] --live 失败：" + (e && e.message || e)); process.exit(1); }
  }
  const report = { ok: true, base: base, live: lv };
  if (HAS("--json")) { console.log(JSON.stringify(report, null, 1)); }
  else {
    console.log("=== 美股股票池代表性审计（" + (lv ? "live" : "离线") + "）===");
    console.log("行/唯一：" + base.def.rows + "/" + base.def.unique + " · 分组 " + base.groups.length +
      " · US_MAP " + base.links.us + " 只 / " + base.links.items + " 条（s1 " + base.links.s1 + " / s2 " + base.links.s2 + "）· A 股唯一 " + base.links.aCodes);
    const cov = base.chains.filter(c => c.n > 0).length;
    console.log("链覆盖：" + cov + "/" + base.chains.length + (cov < base.chains.length ? " · 缺口 " + base.chains.filter(c => !c.n).map(c => c.key).join(",") : ""));
    if (lv) {
      console.log("市值：" + lv.poolMc + " 只有市值 · 池内 " + lv.poolCap + " 万亿美元 · top50 命中 " + lv.top.hit + "/" + lv.top.n + "（覆盖市值 " + lv.top.capPct + "%）");
      console.log("top50 未命中：" + (lv.top.missing.join("、") || "0"));
    } else console.log("（加 --live 看市值/top50；加 --write 写 docs/us_pool_audit.md）");
  }
  if (HAS("--write")) {
    const f = path.join(ROOT, "docs", "us_pool_audit.md");
    fs.writeFileSync(f, render(base, lv) + "\n", "utf8");
    console.log("→ " + f);
  }
})().catch(e => { console.error("[us_pool_audit] 异常：" + (e && e.message || e)); process.exit(1); });
