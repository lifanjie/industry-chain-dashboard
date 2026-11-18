/* =============================================================================
 * api_ledgers.js — 「状态台账」两个路由的**唯一实现**：`/api/sync`（memo.json）与 `/api/push/*`（push_subs.json）
 *
 * 为什么单独一个文件：
 *   ① 2026-09-30（N302）实测这两条路都有"读失败 ⇒ 当空 ⇒ 整份覆盖"的丢数据缺陷；
 *   ② `server.js` 与会话/告警相关的行数已贴死长度棘轮（`lint` 的 file-length 规则：热点文件只许拆、不许加长）
 *      ⇒ 修法只能落在新文件里，而不是把判据继续堆在入口文件。
 *
 * 依赖由 `init(ctx)` 注入（与 `close_chain` / `auth_core` 同一手法）：`DATA` · `reqBody` · `readJsonBody` ·
 * `auth` · `SNAPSHOT_DIR`。**不 require `server.js`**（避免成环）。
 *
 * 对外只有一个方法：`handle(req, res, p)` → `true`（已处理）| `false`（不是我的路由）。
 * 路由：
 *   GET  /api/sync          → 只回**当前账号**的配置（按账号隔离）
 *   POST /api/sync          → 白名单键 + 可序列化值；单账号 ≤64KB
 *   GET  /api/push/key      → VAPID 公钥 + 已订阅数
 *   POST /api/push/subscribe|unsubscribe|test · GET /api/alerts
 * ==========================================================================*/
"use strict";
const path = require("path");
const fs = require("fs");

let CTX = null;
function init(ctx) { CTX = ctx; return module.exports; }

/* `/api/sync` 的存储：字节层走唯一实现 `ledger_file.js`（读判据 / 损坏留证 / 原子写 / 拒写） */
let memoStore = null;
function memoOf() {
  if (!memoStore) memoStore = require("./ledger_file.js").create(CTX.SNAPSHOT_DIR || CTX.DATA, "memo.json");
  return memoStore;
}
const SKEY = new Set(["watch", "auctionWatch", "usalerts", "aacfg", "cols", "ui", "fs", "density", "posonly", "showfin", "riskonly", "trendonly", "qsonly", "sort", "preset", "perm"]);
const jhead = { "Content-Type": "application/json; charset=utf-8" };

/* 复用 server.js 的请求体闸门（413/415/400/408 与上限都由它给）——回调风格，原样转发 */
function readBody(req, res, cb) { CTX.readJsonBody(req, res, cb); }

function readMemo() {
  const r = memoOf().read();
  if (!r.ok) return { ok: false, error: r.error, hint: r.quarantineError };
  if (r.corrupt) console.log("[sync] memo.json 损坏，已留证改名：" + path.basename(r.corrupt) + " ⇒ 从空配置继续");
  const j = r.json;
  return { ok: true, store: (j && j.accounts && typeof j.accounts === "object") ? j : { accounts: {} } };
}

/* 回调风格（不用 async/await）：`server.js` 的 `handleRequest` 是**同步**函数（外层 try/catch 靠它兜底），
 * 在这里返回 Promise 会让那条兜底失效、异常变成 unhandled rejection。所以本模块**只负责把请求读完并回响应**。 */
function handle(req, res, p) {
  if (!CTX) { res.writeHead(500, jhead); res.end('{"error":"api_ledgers 未初始化"}'); return true; }

  /* ---------------- /api/sync：多端同步（自选 / 预警阈值 / 列配置 / 字号 / 密度） ---------------- */
  if (p === "/api/sync") {
    const me = CTX.auth.currentUser(req) || { name: "admin" };
    if (req.method === "GET") {
      const rr = readMemo();
      if (!rr.ok) { res.writeHead(500, jhead); res.end(JSON.stringify({ error: "配置读不出来（不等于没有配置）：" + rr.error, hint: rr.hint })); return true; }
      const mine = rr.store.accounts[me.name] || {};
      res.writeHead(200, Object.assign({ "Cache-Control": "no-store" }, jhead));
      res.end(JSON.stringify({ user: me.name, data: mine, count: Object.keys(mine).length }));
      return true;
    }
    if (req.method === "POST") {
      /* ★ N302 写闸门：读判据不通过时**一个字都不写**（否则一次保存会把别的账号的配置整份抹掉） */
      const rr0 = readMemo();
      if (!rr0.ok) {
        res.writeHead(500, jhead);
        res.end(JSON.stringify({ error: "拒绝保存：盘上的配置读不出来，保存会把已有配置覆盖掉", detail: rr0.error, hint: rr0.hint }));
        return true;
      }
      readBody(req, res, j => {
        if (j == null) return;                                  // 模块已回 400/413/408
        const patch = j && j.data ? j.data : j;
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
          res.writeHead(400, jhead); res.end('{"error":"bad json"}'); return;
        }
        /* 异步读体之后再读一次：这中间的窗口里别人可能刚存过（与 `/api/positions` 同一条理由） */
        const rr = readMemo();
        if (!rr.ok) { res.writeHead(500, jhead); res.end(JSON.stringify({ error: "拒绝保存：读不回当前配置", detail: rr.error })); return; }
        const store = rr.store, mine = store.accounts[me.name] || {};
        let n = 0;
        Object.keys(patch).forEach(k => {
          if (!SKEY.has(k)) return;
          try { JSON.stringify(patch[k]); } catch (e) { return; }     // 只收可序列化的值
          mine[k] = patch[k]; n++;
        });
        const size = JSON.stringify({ [me.name]: mine }).length;
        if (size > 65536) { res.writeHead(413, jhead); res.end(JSON.stringify({ error: "too large", size: size })); return; }
        store.accounts[me.name] = mine;
        store.updated = new Date().toISOString();
        memoOf().write(JSON.stringify({ updated: store.updated, accounts: store.accounts }, null, 1)).then(w => {
          if (!w.ok) { res.writeHead(500, jhead); res.end(JSON.stringify({ error: w.error })); return; }
          res.writeHead(200, jhead);
          res.end(JSON.stringify({ ok: true, saved: n, user: me.name }));
        });
      });
      return true;
    }
    res.writeHead(405); res.end("405"); return true;
  }

  /* ---------------- /api/push/*、/api/alerts：订阅管理 + 服务端告警查询 ---------------- */
  if (p === "/api/push/key" || p === "/api/push/subscribe" || p === "/api/push/unsubscribe" || p === "/api/push/test" || p === "/api/alerts") {
    const me = CTX.auth.currentUser(req) || { name: "admin" };
    let alertsApi = null;
    try { alertsApi = require("./alerts_server.js"); } catch (e) { }
    if (!alertsApi) { res.writeHead(500, jhead); res.end('{"error":"alerts_server.js 未加载"}'); return true; }

    if (p === "/api/push/key" && req.method === "GET") {
      let pub = null;
      try { const pc = require("./push_core.js"); pc.init(CTX.DATA); pub = pc.publicKey(); } catch (e) { }
      res.writeHead(200, Object.assign({ "Cache-Control": "no-store" }, jhead));
      res.end(JSON.stringify({ publicKey: pub, supported: !!pub, subs: alertsApi.readSubs().subs.length }));
      return true;
    }
    /* ★ N302：`addSub/removeSub` 的 `error` 有两种 —— 参数错（400）与**台账读不出来/写入被拒**（500）。
     *   后者必须回 500：静默回 200 会让前端以为"订阅成功了"，而服务器其实一条都没存下。 */
    const codeOf = r => (!r.error ? 200 : (/读不出来|写入被拒/.test(String(r.error)) ? 500 : 400));
    if (p === "/api/push/subscribe" && req.method === "POST") {
      readBody(req, res, j => {
        if (j == null) return;
        const r = alertsApi.addSub(j.subscription || j, me.name);
        res.writeHead(codeOf(r), jhead); res.end(JSON.stringify(r));
        if (!r.error) console.log("[push] 新增/更新订阅：" + me.name + "（当前 " + r.total + " 个）");
      });
      return true;
    }
    if (p === "/api/push/unsubscribe" && req.method === "POST") {
      readBody(req, res, j => {
        if (j == null) return;
        const ep = j.endpoint || (j.subscription && j.subscription.endpoint);
        const r = alertsApi.removeSub(ep);
        res.writeHead(codeOf(r), jhead); res.end(JSON.stringify(r));
      });
      return true;
    }
    if (p === "/api/push/test" && req.method === "POST") {
      alertsApi.pushToAll([{ code: "TEST", name: "测试通知", rule: "test", level: "down", label: "推送测试", msg: "如果你看到这条，服务端 → 浏览器 推送链路是通的" }])
        .then(r => { res.writeHead(200, jhead); res.end(JSON.stringify(r)); })
        .catch(e => { res.writeHead(500, jhead); res.end(JSON.stringify({ error: e.message })); });
      return true;
    }
    if (p === "/api/alerts" && req.method === "GET") {
      const store = alertsApi.readLog();
      const since = new URL(req.url, "http://x").searchParams.get("since") || "";
      const items = since ? store.items.filter(x => String(x.ts || "") > since) : store.items.slice(-50);
      res.writeHead(200, Object.assign({ "Cache-Control": "no-store" }, jhead));
      res.end(JSON.stringify({ updated: store.updated, total: store.items.length, items: items }));
      return true;
    }
    res.writeHead(405); res.end("405"); return true;
  }
  return false;
}

module.exports = { init: init, handle: handle, SKEY: SKEY };
