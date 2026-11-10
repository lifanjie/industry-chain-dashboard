/* =============================================================================
 * signals_data.js — 「今日信号」的全库行情源（桌面 / 手机共用）
 *
 * 解决什么问题（2026-11-11 实测）：
 *   `market_data.js` 只按 `visibleStocks()` 拉实时报价（当前链 32 只），而信号扫描
 *   的股票集合是 `allStocks()`（1714 只）⇒ volBreak / qMom / lsTurn 只判当前链，
 *   面板却写「全库扫描」。本模块从 `/api/snapshot` 取服务端已有的全量快照
 *   （只含 price/chg/vol/mainFlow），与实时 `state.map` 合并（实时优先）后交给
 *   **同一个** `signals_core.evalAll` —— 不产生第二条信号管道。
 *
 * 口径：
 *   · TTL 60s：非当前链的报价最多滞后 60s（当前链仍用实时报价覆盖）；
 *   · 失败保留上一份全库快照，5 分钟后才重试（避免每次 render 都打接口）；
 *   · 成功后失效信号缓存：桌面 `sigInvalidate()` + `render()`，手机 `sigEpochM=-1`。
 *
 * 用法：
 *   SignalsData.ensureFull(cb)      // 单飞；cb(err)（err="" = 可用）
 *   SignalsData.mergedMap(liveMap)  // 全库 + 实时（live 覆盖）
 *   SignalsData.coverage()          // {n, meta, err, loading, ageMs}
 * ==========================================================================*/
"use strict";
(function () {
  const URL = "/api/snapshot";
  const TTL = 60000;
  const RETRY = 300000;

  let full = null;          /* { code: { f2, f3, f5, f62 } } */
  let meta = null;          /* { date, ts, count, pool } */
  let err = "";
  let loading = false;
  let at = 0;
  let retryAt = 0;
  let waiters = [];

  const num = v => (typeof v === "number" && isFinite(v)) ? v : null;

  /* 纯函数：接口 rows → 与 state.map 同形的对象（f2/f3/f5/f62） */
  function toMap(rows) {
    const out = {};
    Object.keys(rows || {}).forEach(code => {
      const r = rows[code];
      if (!r || r.length < 1) return;
      const p = num(r[0]);
      if (!(p > 0)) return;
      out[code] = { f2: p, f3: num(r[1]), f5: num(r[2]), f62: num(r[3]) };
    });
    return out;
  }
  /* 字段级合并：实时报价只覆盖它**真的有值**的字段。
   * 为什么不能整对象覆盖：腾讯回退路径的 map 只有 f2/f3、没有 f5/f62（history 见 market_data.js），
   * 整对象覆盖会把全库快照里的量/主力资金清成 undefined ⇒ 放量新高/质量动量又变回 0 只。 */
  function merge(a, b) {
    const out = Object.assign({}, a || {});
    Object.keys(b || {}).forEach(code => {
      const base = out[code] || {}, live = b[code] || {}, m = Object.assign({}, base);
      Object.keys(live).forEach(k => { if (live[k] != null) m[k] = live[k]; });
      out[code] = m;
    });
    return out;
  }

  function fire() {
    const list = waiters.splice(0);
    list.forEach(f => { try { f(err); } catch (e) { } });
  }

  /* 全库行情到位/更新 ⇒ 信号索引必须整包重算（sigIdx 只按 state.lastOk 缓存，
   * 「map 变全」不改 epoch；手机同理）。都用 typeof 守卫：本模块两页都加载。 */
  function invalidate() {
    try { if (typeof sigInvalidate === "function") sigInvalidate(); } catch (e) { }
    try { if (typeof sigEpochM !== "undefined") sigEpochM = -1; } catch (e) { }
    try { if (typeof render === "function") render(); } catch (e) { }
    try { if (typeof renderSigBarM === "function") renderSigBarM(); } catch (e) { }
  }

  function ensureFull(cb) {
    if (typeof cb === "function") waiters.push(cb);
    const now = Date.now();
    if (full && now - at < TTL) { fire(); return; }
    if (loading) return;
    if (retryAt && now < retryAt) { fire(); return; }
    if (typeof fetch !== "function") { err = "当前环境没有 fetch（离线/旧浏览器）"; fire(); return; }

    loading = true;
    const ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) { } }, 8000) : null;
    fetch(URL, { credentials: "same-origin", cache: "no-store", signal: ctrl ? ctrl.signal : undefined })
      .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(j => {
        if (!j || j.ok !== true) throw new Error((j && j.why) || "接口未返回数据");
        full = toMap(j.rows);
        meta = { date: j.date || null, ts: j.ts || null, count: j.count || 0, pool: j.pool || 0 };
        at = Date.now();
        err = "";
        retryAt = 0;
      })
      .catch(e => {
        err = String((e && e.message) || e || "加载失败");
        retryAt = Date.now() + RETRY;
        /* 刷新失败时**保留**上一份全库快照（宁可旧一点，也不要突然掉回当前链）；
         * 首次失败才没有可用的全库 map ⇒ 调用方按降级显示。 */
      })
      .then(() => {
        loading = false;
        if (timer) clearTimeout(timer);
        if (full) invalidate();
        fire();
      });
  }

  function coverage() {
    return {
      n: full ? Object.keys(full).length : 0,
      meta: meta, err: err, loading: loading,
      ageMs: at ? (Date.now() - at) : null, ttl: TTL
    };
  }

  const api = {
    URL: URL, TTL: TTL,
    ensureFull: ensureFull,
    mergedMap: live => merge(full, live),
    coverage: coverage,
    reset: () => { full = null; meta = null; err = ""; at = 0; retryAt = 0; loading = false; },
    _toMap: toMap, _merge: merge
  };
  if (typeof window !== "undefined") window.SignalsData = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
