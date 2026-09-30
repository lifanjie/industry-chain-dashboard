/* =============================================================================
 * alerts_stores.js — 服务端**告警侧台账**（`push_subs.json` / `alerts_log.json`）的读写唯一实现
 *
 * 为什么单独一个文件：
 *   ① 这一层原来长在 `alerts_server.js` 里，写法是 `try { readFileSync + JSON.parse } catch { 回默认值 }`
 *      —— 与持仓台账同款缺陷。2026-09-30 实测：`push_subs.json` 损坏后**一次订阅请求**把所有人
 *      的订阅抹成 1 条；`alerts_log.json` 同理（500 条历史被覆盖成空，实测 9 项探针）。
 *   ② 修法与判据没地方塞：`alerts_server.js` 行数贴死长度棘轮（热点文件只许拆、不许加长）。
 *
 * 字节层复用唯一实现 `ledger_file.js`：读判据（`ok`）/ 损坏留证（`.corrupt-<ts>`）/ 原子写 / 写前 `.bak` /
 * 串行队列 / **读判据不通过 ⇒ 拒写**。这里只做"文件名 → 实例"的登记与"把 `ok` 判据翻译成返回值"。
 *
 * 返回约定（调用方据此回 HTTP 码）：
 *   `read(f)`        → `{ ok, store, error?, detail? }`（`ok:false` ⇒ 调用方**不许写**）
 *   `write(f, obj)`  → 布尔（`ok:false` 时返回 false，调用方应报 500 而不是假装成功）
 *   `writeForced(f, obj)` → 布尔（只给「我就是要清空」的入口，如 `--clear-log`）
 * ==========================================================================*/
"use strict";
const path = require("path");
const Ledger = require("./ledger_file.js");

let DIR = null;
const FILES = {};
function init(dir) {
  DIR = dir;
  for (const f of ["push_subs.json", "alerts_log.json", "memo.json", "market_latest.json"]) FILES[f] = Ledger.create(DIR, f);
  return module.exports;
}
function of(f) { return FILES[f] || (FILES[f] = Ledger.create(DIR, f)); }

/* 读并翻译判据；损坏留证的路径记进日志（人看得见"发生了什么"） */
function read(f, fallback) {
  const r = of(f).read();
  if (!r.ok) return { ok: false, store: fallback, error: r.error, detail: r.quarantineError };
  if (r.missing) return { ok: true, missing: true, store: fallback };
  if (r.corrupt) {
    console.log("[alerts] " + f + " 损坏，已留证改名：" + path.basename(r.corrupt) + "（" + r.error + "）⇒ 从空台账继续");
    return { ok: true, corrupt: r.corrupt, store: fallback };
  }
  return { ok: true, store: r.json == null ? fallback : r.json };
}

/* 写：`ok:false` 的读判据 ⇒ 拒写（宁可这一轮存不进去，也绝不把已有内容覆盖成空） */
function write(f, obj, force) {
  const L = of(f), b = L.blocked();
  if (b.blocked && !force) return false;
  let txt; try { txt = JSON.stringify(obj, null, 1); } catch (e) { return false; }
  L.write(txt);
  return true;
}

module.exports = { init: init, read: read, write: write, path: f => of(f).path,

  /* ---------- 订阅表（`push_subs.json`） ---------- */
  subs: {
    path: () => "push_subs.json",
    /* 读：`ok:false` ⇒ 调用方**不许**写，并如实带 error（路由据此回 500 而不是假装成功） */
    read: function () { const r = read("push_subs.json", null); return (r.store && Array.isArray(r.store.subs)) ? r.store : { updated: null, subs: [] }; },
    readState: function () { return read("push_subs.json", { updated: null, subs: [] }); },
    write: function (store) { store.updated = new Date().toISOString(); return write("push_subs.json", store); },
    /* 订阅按 endpoint 去重；重复只更新（返回 {added:false,total}） */
    add: function (sub, user) {
      if (!sub || !sub.endpoint || !sub.keys) return { added: false, error: "缺少 endpoint/keys" };
      const r = read("push_subs.json", { updated: null, subs: [] });
      if (!r.ok) return { added: false, error: "订阅表读不出来，拒绝覆盖：", detail: r.error };
      const store = (r.store && Array.isArray(r.store.subs)) ? r.store : { updated: null, subs: [] };
      const row = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
        user: user || "unknown", ua: String(sub.ua || "").slice(0, 80), at: new Date().toISOString() };
      const i = store.subs.findIndex(s => s.endpoint === sub.endpoint);
      if (i >= 0) store.subs[i] = Object.assign(store.subs[i], row); else store.subs.push(row);
      if (!write("push_subs.json", store)) return { added: false, error: "订阅表写入被拒（读判据不通过）" };
      return { added: i < 0, total: store.subs.length };
    },
    remove: function (endpoint) {
      const r = read("push_subs.json", { updated: null, subs: [] });
      if (!r.ok) return { removed: 0, error: "订阅表读不出来，拒绝覆盖：", detail: r.error };
      const store = (r.store && Array.isArray(r.store.subs)) ? r.store : { updated: null, subs: [] };
      const before = store.subs.length;
      store.subs = store.subs.filter(s => s.endpoint !== endpoint);
      if (!write("push_subs.json", store)) return { removed: 0, error: "订阅表写入被拒（读判据不通过）" };
      return { removed: before - store.subs.length, total: store.subs.length };
    }
  },

  /* ---------- 告警历史（`alerts_log.json`） ---------- */
  log: {
    path: () => "alerts_log.json",
    read: function () { const r = read("alerts_log.json", null); return (r.store && Array.isArray(r.store.items)) ? r.store : { updated: null, items: [] }; },
    /* `force` 只给「我就是要清空」的入口（`--clear-log`）；其余在读判据不通过时**拒写** */
    write: function (store, force) {
      store.items = store.items.slice(-500);           // 只留最近 500 条
      store.updated = new Date().toISOString();
      return write("alerts_log.json", store, force);
    }
  }
};
