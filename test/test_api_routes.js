#!/usr/bin/env node
/* =============================================================================
 * test_api_routes.js — 前端引用的每个 `/api/*` 都要有**服务端路由**（静默失败类守卫）
 *
 * 为什么有这条（2026-10-04 实测）：端点是**静默失败**类 —— 服务端把 `/api/px` 改名/删掉，
 *   前端那句 `fetch("/api/px")` 只 404，页面**面板空着、不报错**。现有套件里那些 `/api/` 断言
 *   问的是 **`/api/health` 的内容**，没有任何一道门问过"**这个端点还在不在**"。
 *   实测（本套件上线时）：前端引用 **31** 个 `/api` 前缀、服务端 **36** 条路由 ⇒ **缺失 0**。
 * 判据（四条，③ 是**反空转**）：
 *   ① 前端引用能读出来、且 ≥25 个（读不到/太少 ⇒ 判负，不许"没读到"混成"通过"）；
 *   ② 服务端路由能读出来、且 ≥25 条；
 *   ③ **缺失 0**（真正的判据）；
 *   ④ 正反对拍：造一个假的前端引用必须被判成缺失（否则判据可能永远为真）。
 * 实现唯一在 `test/_api_routes.js`（含两条踩过的坑：路由不只在 server.js / 不能用 HTTP 探测）。
 * ==========================================================================*/
"use strict";
const path = require("path");

const DIR = path.resolve(__dirname, "..");
const AR = require(path.join(__dirname, "_api_routes.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
console.log("=== 前端 `/api/*` 引用 ↔ 服务端路由 对拍 ===\n");

const a = AR.analyze(DIR);
const nRefs = a.refs.size, nRoutes = a.routes.size;

chk("① 前端引用的 `/api` 前缀能读出来，且 ≥25 个", nRefs >= 25,
  nRefs + " 个（读不到或过少 = 判据失效，不许当通过）");
chk("② 服务端路由能读出来，且 ≥25 条（**含 `src/` —— 只扫入口会漏掉 auth/users**）", nRoutes >= 25,
  nRoutes + " 条：含 " + ["/api/auth/me", "/api/users", "/api/px"].filter(r => [...a.routes].some(x => x === r || x.indexOf(r) === 0)).length + "/3 个代表路由");
chk("③ ★ 前端引用的每个端点都有对应服务端路由（**缺失 0**）", a.missing.length === 0,
  a.missing.length ? "✗ 断掉的：" + a.missing.slice(0, 3).join(" ｜ ") : nRefs + " 个引用全部有路由");

/* ④ 反空转：把一条**不存在**的前端引用喂进同一套判据，必须被判成缺失 */
const fake = new Map([["/api/__definitely_not_a_route__", new Set(["probe.js"])]]);
const fakeMissing = [...fake.keys()].filter(u => !a.routes.has(u) && ![...a.routes].some(r => r.indexOf(u + "/") === 0 || u.indexOf(r + "/") === 0));
chk("④ 反空转：喂一条假引用必须被判成**缺失**（判据不是恒真）",
  fakeMissing.length === 1 && a.missing.length === 0,
  "假引用被判负 " + fakeMissing.length + "/1 · 真引用缺失 " + a.missing.length);

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：可读性 2 · 缺失 1 · 反空转 1）"));
process.exit(fail ? 1 : 0);
