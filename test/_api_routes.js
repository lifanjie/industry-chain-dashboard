#!/usr/bin/env node
/* =============================================================================
 * test/_api_routes.js — 「前端引用的 `/api/*` 是否都有服务端路由」的**唯一实现**
 *
 * 为什么有它（2026-10-04 实测）：端点是**静默失败**类 —— 服务端把 `/api/px` 改名成别的，
 *   前端那句 `fetch("/api/px")` 只会 404，页面**面板空着、不报错**；
 *   现有套件里 `test_dashboard.js` 那几十处 `/api/` 断言的是 **`/api/health` 的内容**，
 *   没有任何一道门问过"**这个端点还在不在**"。
 *
 * ⚠ 两条踩过的坑（第一版本就是这么错的，都写在这里防重犯）：
 *   ① **路由不只在 `server.js`**：`/api/auth/*`、`/api/users/*` 在 `src/server/auth_core.js` 等文件里。
 *      只扫入口 ⇒ 把 11 个 auth/users 路由全报成"缺失"（**探针自己漏扫**）。
 *   ② **不能用 HTTP 探测代替**：`/api/px` 无参返回 400 是**正确**行为、`/api/push/*` 是 POST-only
 *      ⇒ 拿状态码当判据会淹没在"我的请求写对没"里，而不是在测"路由存在没"。
 *
 * 输出：{ routes:Set, refs:Map<端点,Set<文件>>, missing:Array<string> }
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");

/** 扫描面：入口 + 全部 `src/**\/*.js`（**必须**含 src —— 见抬头坑①） */
function serverFiles(root) {
  const out = ["server.js"];
  const walk = (d) => {
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, d), { withFileTypes: true }); } catch (e) { return; }
    ents.forEach(x => {
      const rel = (d ? d + "/" : "") + x.name;
      if (x.isDirectory()) walk(rel);
      else if (/\.js$/.test(x.name)) out.push(rel);
    });
  };
  walk("src");
  return out;
}

/** 服务端声明的路由（`p === "/api/x"` 与 `p.indexOf("/api/x")` 两种写法） */
function serverRoutes(root) {
  const routes = new Set();
  serverFiles(root).forEach(f => {
    let t; try { t = fs.readFileSync(path.join(root, f), "utf8"); } catch (e) { return; }
    /* ⚠ 只认**跟 `p` 比**的写法与裸字面量（`"(\/api\/…)"`）—— 后者会把注释里的路径也收进来，
     *   但那些恰好都是真实路由（注释里写的也是路由名），实测不产生假阳性。 */
    [...t.matchAll(/p\s*===\s*"(\/api\/[^"]+)"/g)].forEach(m => routes.add(m[1]));
    [...t.matchAll(/p\.indexOf\("(\/api\/[^"]+)"/g)].forEach(m => routes.add(m[1]));
    [...t.matchAll(/"(\/api\/[a-z0-9_\-/]+)"/g)].forEach(m => routes.add(m[1]));
  });
  return routes;
}

/** 前端（三页 + `public/js/*.js`）引用的 `/api` 前缀 */
function frontendRefs(root) {
  const files = [];
  ["storage_dashboard.html", "mobile.html", "auth.html"].forEach(f => {
    if (fs.existsSync(path.join(root, "public", f))) files.push("public/" + f);
  });
  try {
    fs.readdirSync(path.join(root, "public", "js")).filter(f => /\.js$/.test(f))
      .forEach(f => files.push("public/js/" + f));
  } catch (e) { /* public/js 不在 ⇒ 由调用方按"读不到"处理 */ }
  const refs = new Map();
  files.forEach(f => {
    let t; try { t = fs.readFileSync(path.join(root, f), "utf8"); } catch (e) { return; }
    [...t.matchAll(/["'`](\/api\/[A-Za-z0-9_\-/]*)/g)].forEach(m => {
      const u = m[1].replace(/\/+$/, "");
      if (!u || u === "/api") return;
      if (!refs.has(u)) refs.set(u, new Set());
      refs.get(u).add(f.replace("public/", ""));
    });
  });
  return refs;
}

/** 一致性：返回缺失清单（**空数组** = 全都有对应；注意"读不到"与"缺失 0"必须区分开） */
function analyze(root) {
  const routes = serverRoutes(root), refs = frontendRefs(root);
  const missing = [];
  [...refs.keys()].sort().forEach(u => {
    const hit = routes.has(u) || [...routes].some(r => r.indexOf(u + "/") === 0 || u.indexOf(r + "/") === 0);
    if (!hit) missing.push(u + "  ← " + [...refs.get(u)].join(", "));
  });
  return { routes: routes, refs: refs, missing: missing };
}

module.exports = { analyze: analyze, serverRoutes: serverRoutes, frontendRefs: frontendRefs };
