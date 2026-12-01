/* =============================================================================
 * snapshot_first.js — 切产业链时先出「快照首帧」，实时价随后覆盖
 *   ★ 2026-12-01（用户点名「切换产业链分类，涨跌幅数据刷新很慢」）实测：
 *     切链到新行渲染完 **3,555 ms**（付费取价 1.7–4.5 s + 资金流尾巴），这期间表里还是上一条链的行。
 *   ⇒ 先用服务端 `market_latest.json` 的**最近快照**（`/api/snapshot?codes=`，mtime 缓存 + 只回这几只 ≈10KB）
 *     把新链的行画出来（实测 ≤200ms），再让 `refresh()` 用实时价覆盖。
 *
 * 纪律：
 *   ① **快照价必须标出来**（`state.source = "snapshot"` + 徽章写「快照 HH:MM · 实时更新中」）—— 不许冒充实时；
 *   ② 快照缺失 / 该链在快照里一只都没有 ⇒ **静默跳过**（不阻塞、不空表、不伪造）；
 *   ③ 只写 `state.map` 与 `state.source`，其它状态一律不碰（搜索/筛选/排序都照旧生效）；
 *   ④ 后发先至：用 `seq` 号丢弃过期响应（连续快切两次链，第一次的响应不许盖第二次）。
 * ==========================================================================*/
"use strict";
(function () {
  let seq = 0;

  const num = v => (typeof v === "number" && isFinite(v)) ? v : null;

  /* `/api/snapshot` 行 = [price,chg,vol,mainFlow,prevClose,high,low,turnover,amount,pe,mcap,fcap] */
  function toMap(rows) {
    const out = {};
    Object.keys(rows || {}).forEach(code => {
      const r = rows[code];
      if (!r || !(num(r[0]) > 0)) return;              /* 停牌/无价：不发明报价 */
      out[code] = { f2: num(r[0]), f3: num(r[1]), f5: num(r[2]), f6: num(r[8]), f8: num(r[7]),
        f9: num(r[9]), f12: code, f15: num(r[5]), f16: num(r[6]), f18: num(r[4]),
        f20: num(r[10]), f21: num(r[11]), f62: num(r[3]), flowSrc: null };
    });
    return out;
  }

  const hhmm = ts => {
    const d = ts ? new Date(ts) : null;
    if (!d || !isFinite(d.getTime())) return "";
    const p = n => (n < 10 ? "0" : "") + n;
    return p(d.getHours()) + ":" + p(d.getMinutes());
  };

  /**
   * 用最近快照立刻画出当前链（**不返回 Promise**：调用方不 await，实时那条路照常走）。
   * @param {Function} [after] 渲染完的回调（默认 `render`）
   */
  function paint(after) {
    if (typeof state === "undefined" || !state) return;
    if (typeof visibleStocks !== "function") return;
    const codes = visibleStocks().map(s => s.code).filter(c => /^\d{6}$/.test(String(c)));
    if (!codes.length) return;
    const my = ++seq;
    fetch("/api/snapshot?codes=" + codes.join(","), { credentials: "same-origin" })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (my !== seq || !j || !j.rows) return;        /* 过期响应：丢弃 */
        const map = toMap(j.rows);
        if (!Object.keys(map).length) return;            /* 快照里没有这只链的票：跳过 */
        state.map = map;
        state.source = "snapshot";
        state.snapAt = j.ts || null;
        state.snapDate = j.date || null;
        state.snapLabel = "快照 " + (hhmm(j.ts) || "—");
        const fn = typeof after === "function" ? after : (typeof render === "function" ? render : null);
        if (fn) fn();
      })
      .catch(() => { });                                 /* 取不到就当没这回事（老路径继续） */
  }

  window.SnapshotFirst = { paint: paint, toMap: toMap };
})();
