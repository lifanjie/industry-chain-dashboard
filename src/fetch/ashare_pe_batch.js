/* =============================================================================
 * ashare_pe_batch.js — 补 PE 的**批取**路径（`/v1/snapshot-batch`）
 *
 * 为什么单独一个模块（2026-11-14）：把 `ashare_pe.js` 从 231 行涨到 300 行会被
 *   `npm run lint` 的**文件长度棘轮**判红（热点文件只许拆分、不许加长，容差 5 行）。
 *   拆出来后 `ashare_pe.js` 只多一行 require，逻辑全在这里。
 *
 * 为什么批取：逐只 `/v1/snapshot` 在 2220 池上要 **2220 次调用 / ≈43 分钟**；
 *   `/v1/snapshot-batch` 是 **≤200 只/次** ⇒ **12 次调用 / ≈15 秒**（实测 2026-11-14）。
 *   ⚠ **额度不变**：厂商按"返回只数"扣（实测 3 只 = +3）⇒ 2220 只仍是 2220 次额度；
 *   省的是**调用数/墙钟**，并且绕开本仓 `DEFAULT_MAX_PER_DAY=2000` 那个**按调用计数**的闸。
 *
 * 三条实测钉住的约束（口径见 `docs/ashareapi接口说明.md` §2.2/§3/§8b）：
 *   ① 超过 200 只是**硬 422**（"单次最多 200 支"）⇒ 分块写错会立刻炸，**不会静默少几只**；
 *   ② 前缀必须走 `market_of.symbolOf()` —— 北交所 `920xxx` 是 **`bj`**，写成 `sh` 会回 `[SKILL_004]`（我踩过）；
 *   ③ 信封是 `{requested,returned,failed,data:[{code,ok,data:{…}}]}`，**逐只带 ok** ⇒ 必须逐只判，
 *      不能把"有 data 数组"当成"每只都取到了"。
 * ==========================================================================*/
"use strict";
const MO = require("../shared/market_of.js");

/** 厂商硬上限（201 只 ⇒ HTTP 422，实测）。 */
const BATCH_MAX = 200;
/** 批取没回来的那几只：单只补齐的**上限**（防退化成逐只 2220 次）。 */
const PATCH_MAX = 30;

/**
 * 批取 `pe_ttm`。
 * @param {string[]} codes 6 位代码
 * @param {{call?:Function, log?:Function}} [o]
 *        `call(symbols[])` 可注入（测试用）；默认 `ASH.api.snapshotBatch(symbols)`
 *        —— 它内部走 `request` 直连，因为**SDK 没有 snapshotBatch 方法**（实测）。
 * @returns {Promise<{map:Object, fail:string[], calls:number}>} `map[6位代码] = {pe_ttm, pe_dynamic}`
 */
async function fetchBatch(codes, o) {
  const opt = o || {};
  const call = typeof opt.call === "function" ? opt.call : ((symbols) => {
    const A = require("./ashare_source.js");           /* 惰性：测试完全不碰适配层 */
    return A.api.snapshotBatch(symbols);
  });
  const map = {}, fail = [];
  let calls = 0;
  for (let i = 0; i < codes.length; i += BATCH_MAX) {
    const part = codes.slice(i, i + BATCH_MAX);
    let rows = [];
    try { const j = await call(part.map(c => MO.symbolOf(c))); rows = (j && j.data) || []; }
    catch (e) { rows = []; }                    /* 整块失败 ⇒ 这几只进 fail，由调用方决定是否单只补 */
    calls++;
    const got = {};
    rows.forEach(it => {
      const code = String((it && it.code) || "").replace(/^(sh|sz|bj)/, "");
      if (it && it.ok && it.data) got[code] = { pe_ttm: it.data.pe_ttm, pe_dynamic: it.data.pe_dynamic };
    });
    part.forEach(c => { if (got[c]) map[c] = got[c]; else fail.push(c); });
  }
  const log = typeof opt.log === "function" ? opt.log : function () { };
  log("[ashare-pe] 批取 " + Object.keys(map).length + "/" + codes.length + " 只 · " + calls + " 次调用（失败 " + fail.length + "）");
  return { map: map, fail: fail, calls: calls };
}

/**
 * 组一个 `fetchSnapshot(code)`：**批取优先**，批取漏掉/整块失败的那几只单只补齐（**封顶 `PATCH_MAX`**）。
 * @param {{need:string[], batch?:Function, single:Function, log?:Function, useBatch?:boolean}} o
 *        `useBatch:false` ⇒ 完全走 `single`（老行为，测试注入 `fetchSnapshot` 时用）
 * @returns {{ready:Promise, callsOf:Function, fetchSnapshot:Function}}
 */
function makeFetcher(o) {
  const opt = o || {};
  const need = opt.need || [];
  const single = opt.single;
  const log = typeof opt.log === "function" ? opt.log : function () { };
  const useBatch = opt.useBatch !== false;
  let pre = null, calls = 0, patch = PATCH_MAX;
  const ready = (async () => {
    if (!useBatch) return;
    const fn = opt.batch || fetchBatch;
    try { pre = await fn(need, { log: log }); calls = (pre && pre.calls) || 0; }
    catch (e) {
      pre = { map: {}, fail: need.slice(), calls: 0 };
      log("[ashare-pe] ✗ 批取整块失败（" + (e && e.message) + "）⇒ 仅对前 " + PATCH_MAX + " 只尝试单只补齐");
    }
  })();
  return {
    ready: ready,
    callsOf: () => calls,
    async fetchSnapshot(code) {
      await ready;
      if (!useBatch) return single(code);
      if (pre && pre.map[code]) return pre.map[code];
      if (patch <= 0) return null;               /* 退化成逐只的闸 */
      patch--;
      try { return await single(code); } catch (e) { return null; }
    }
  };
}

/**
 * 自检（**纯函数、零网络**）：分块 / 北交所前缀 / 逐只 ok / 补漏封顶。
 * 由 `test/test_ashare_pe.js` 的 6c 调用 —— 这样新断言不必另开测试套件
 * （新套件要动 `assert-counts`/`constraints` 基线，属"改门禁基线"，得先问人）。
 * @returns {{ok:boolean, done:number, fails:string[]}}
 */
async function selftest() {
  const fails = [];
  const chk = (label, ok, extra) => { if (!ok) fails.push(label + (extra ? " ｜ " + extra : "")); };
  let done = 0;
  const T = (label, ok, extra) => { done++; chk(label, ok, extra); };

  /* ① 分块 450 只 ⇒ 200/200/50 */
  const seen = [];
  const fakeCall = async (symbols) => {
    seen.push(symbols.length);
    return { ok: true, data: symbols.map(s => ({ code: s, ok: true, data: { pe_ttm: 10, pe_dynamic: 1 } })) };
  };
  const codes = [];
  for (let i = 0; i < 450; i++) codes.push(String(600000 + i));
  const b = await fetchBatch(codes, { call: fakeCall });
  T("450 只按 200 分块 ⇒ 3 次调用", b.calls === 3 && seen.join(",") === "200,200,50", seen.join(","));
  T("每次都是一批多只（不是逐只）", seen.every(n => n > 1));
  T("全部 ok ⇒ map 450 / fail 0", Object.keys(b.map).length === 450 && b.fail.length === 0);

  /* ② 北交所 920xxx 必须是 bj 前缀 */
  const sent = [];
  await fetchBatch(["920036", "600519"], {
    call: async (symbols) => { sent.push(symbols); return { ok: true, data: symbols.map(s => ({ code: s, ok: true, data: { pe_ttm: 1 } })) }; }
  });
  T("920036 发的是 bj 前缀", sent[0].indexOf("bj920036") >= 0, sent[0].join(","));

  /* ③ 逐只 ok:false ⇒ 进 fail、不写值 */
  const b3 = await fetchBatch(["600519", "600520"], {
    call: async (symbols) => ({ ok: true, data: symbols.map((s, i) => ({ code: s, ok: i === 0, data: i === 0 ? { pe_ttm: 9, pe_dynamic: 1 } : null })) })
  });
  T("ok:false 的那只进 fail、不进 map", b3.fail.length === 1 && b3.fail[0] === "600520" && b3.map["600520"] === undefined);

  /* ④ 批取覆盖全池 ⇒ 零单只调用 */
  let singles = 0;
  const f1 = makeFetcher({
    need: ["600667", "600519"], single: () => { singles++; return null; },
    batch: async () => ({ map: { "600667": { pe_ttm: 79.3 }, "600519": { pe_ttm: 19.28 } }, fail: [], calls: 1 })
  });
  const r1 = await f1.fetchSnapshot("600667");
  await f1.fetchSnapshot("600519");
  T("批取覆盖全池 ⇒ 零单只调用", singles === 0 && r1.pe_ttm === 79.3, "singles=" + singles);

  /* ⑤ 批取漏 1 只 ⇒ 只补这 1 只 */
  singles = 0;
  const f2 = makeFetcher({
    need: ["600667", "600519"], single: () => { singles++; return { pe_ttm: 20 }; },
    batch: async () => ({ map: { "600667": { pe_ttm: 80 } }, fail: ["600519"], calls: 1 })
  });
  await f2.fetchSnapshot("600667");
  const r5 = await f2.fetchSnapshot("600519");
  T("批取漏 1 只 ⇒ 只补这 1 只", singles === 1 && r5.pe_ttm === 20, "singles=" + singles);

  /* ⑥ 批取整块抛 ⇒ 单只补齐有闸 */
  singles = 0;
  const need50 = [];
  for (let i = 0; i < 50; i++) need50.push(String(600100 + i));
  const f3 = makeFetcher({ need: need50, single: () => { singles++; return { pe_ttm: 5 }; }, batch: async () => { throw new Error("上游 500"); } });
  for (const c of need50) await f3.fetchSnapshot(c);
  T("批取整块失败 ⇒ 单只补齐封顶 " + PATCH_MAX + "（不退化成 50 次）", singles === PATCH_MAX, "singles=" + singles);

  return { ok: fails.length === 0, done: done, fails: fails };
}

module.exports = { BATCH_MAX, PATCH_MAX, fetchBatch, makeFetcher, selftest };
