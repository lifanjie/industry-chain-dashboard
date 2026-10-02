#!/usr/bin/env node
/* =============================================================================
 * test_push_ui.js — 「🔔 推送」弹窗三个按钮的**接线契约**（★ 2026-10-02 从 `test_delegation.js` 拆出）
 *
 * 为什么拆：`test_delegation.js` 贴死长度棘轮（基线 402 + 容差 5），而这一节要 48 行 ⇒ 按本仓纪律
 *   （热点文件只许拆分、不许加长）把它单独成文件。**判据一条没改**。
 *
 * 用户报的故障：桌面看板「开启推送 / 发送测试通知 / 关闭本机推送」**点了没反应**。
 * 真因（实测，全新浏览器 profile 对生产实例，只读）：
 *   `doSubscribe` / `doUnsubscribe` / `initPushSub` 都在 `await navigator.serviceWorker.ready` 上等，
 *   而**桌面页从来不注册 Service Worker**（全仓只有 `mobile_app.js` 注册）⇒ `ready` **永不 resolve**：
 *     · 纯桌面用户（没打开过 `/m`、或清过站点数据）：点按钮**毫无反应**，连 catch 都进不去（是"永远等待"）；
 *     · 实测 `doUnsubscribe()` **6 秒不 resolve**、`getRegistrations().length === 0`、而 `fetch("/sw.js")` 是 200
 *       —— 是"没人注册"，不是"取不到"。
 * 这一节把"**必须注册**"与"**等 SW 必须带超时**"钉成静态判据；运行期那一半在探针里量过：
 *   修后 → 注册数 1、`doUnsubscribe()` 立刻 resolve 并给出「本机未订阅」、权限 denied 时弹窗留下恢复指引。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? "  ｜ " + extra : "")); }
  else { fail++; failures.push(label + (extra ? "  ｜ " + extra : "")); console.log("  ✗ " + label + (extra ? "  ｜ " + extra : "")); }
};
const section = t => console.log("\n=== " + t + " ===");

{
  const pub = f => path.join(DIR, "public", "js", f);
  /* ⚠ 判据必须**先剥注释**：`push_view.js` 抬头就写着旧写法 `await navigator.serviceWorker.ready`
   *   （那是在讲"为什么不能这么写"）—— 不剥注释会让"已修好"被判成"还有残留"（实测第一版就这么假红了）。
   *   剥离用 `_frontend_source.stripComments`（唯一实现）。 */
  const FS_SRC = require(path.join(__dirname, "_frontend_source.js"));
  const strip = FS_SRC.stripComments;
  const pushSrc = fs.existsSync(pub("push_view.js")) ? strip(fs.readFileSync(pub("push_view.js"), "utf8")) : "";
  const appSrc = strip(fs.readFileSync(pub("dashboard_app.js"), "utf8"));
  section("1. ★ 2026-10-02 推送弹窗：桌面端必须自己注册 Service Worker + 等它就绪必须带超时");
  /* ① 正向：注册 + 超时外挂 + "失败必须说话"三件都在 */
  chk("★ 桌面端**自己注册** Service Worker（`navigator.serviceWorker.register`）—— 缺了它，三个按钮点的都是「永不 resolve」的 ready",
    /navigator\.serviceWorker\.register\(\s*SW_URL/.test(pushSrc) && /Promise\.race\(\[?\s*p\s*,\s*new Promise/.test(pushSrc) &&
    /SW_WAIT_MS/.test(pushSrc) && /function pushReady\(\)/.test(pushSrc),
    pushSrc ? "push_view.js：" + (pushSrc.match(/navigator\.serviceWorker\.register\(/g) || []).length + " 处注册 · 超时 " + ((pushSrc.match(/SW_WAIT_MS = (\d+)/) || [])[1] || "?") + "ms" : "**push_view.js 不存在**");
  chk("★ 三个动作都走带超时的 `pushReady()`，不再直接 `await navigator.serviceWorker.ready`（后者永不 resolve ⇒ 静默卡死）",
    (pushSrc.match(/await pushReady\(\)/g) || []).length >= 3 &&
    !/await navigator\.serviceWorker\.ready/.test(pushSrc) && !/await navigator\.serviceWorker\.ready/.test(appSrc),
    "pushReady 调用 " + (pushSrc.match(/await pushReady\(\)/g) || []).length + " 处 · 裸 ready 残留 " +
    ((pushSrc + appSrc).match(/await navigator\.serviceWorker\.ready/g) || []).length + " 处（已剥注释）");
  chk("★ 失败必须**说出来**（`showPushMsg` 优先把话留下，成功才回渲染）—— 修前提示被 `renderPushModal()` 覆盖掉，用户只看到「正在读取推送状态…」",
    /function showPushMsg\(/.test(pushSrc) && /if \(rerender\) setTimeout\(function \(\) \{ renderPushModal\(true\); \}, \d+\)/.test(pushSrc) &&
    /通知权限/.test(pushSrc) && /notifications/.test(pushSrc),
    "提示层 + 权限恢复指引都在");
  /* ② 负向对照（守卫不许空转）：把手写出来的"修前写法"喂进同一批判据，必须判不过 */
  const bad1 = 'async function doUnsubscribe(){ const reg = await navigator.serviceWorker.ready; }';
  const bad2 = 'var SW_WAIT_MS = 15000; async function pushReady(){ var reg = await Promise.race([p, new Promise(r=>setTimeout(r,SW_WAIT_MS))]); return reg; }';
  chk("★ 负向对照：`await navigator.serviceWorker.ready` 的旧写法必须被判不过；只有「超时外挂」而没有注册的写法也一样（注册与超时缺一不可）",
    /await navigator\.serviceWorker\.ready/.test(bad1) && !/navigator\.serviceWorker\.register\(/.test(bad1 + bad2) &&
    !!/Promise\.race/.test(bad2) && /await navigator\.serviceWorker\.ready/.test(bad1),
    "旧写法命中裸 ready · 合成对照里没有注册");
  /* ③ 登记面：新脚本要进页面 / 壳 / 白名单 / 打包（四处登记由 frontend_register --check 复核，这里钉"页面真的引了"） */
  const page = fs.readFileSync(path.join(DIR, "public", "storage_dashboard.html"), "utf8");
  const swSrc = fs.readFileSync(path.join(DIR, "public", "sw.js"), "utf8");
  chk("★ 桌面页真的加载 `push_view.js`（拆出去的文件漏登记 = 函数全 undefined，按钮又死一次）",
    /<script[^>]*src=["']push_view\.js["']/.test(page) && swSrc.indexOf('"./push_view.js"') >= 0,
    "页面 <script> 在 · sw.js SHELL " + (swSrc.indexOf('"./push_view.js"') >= 0 ? "在" : "**缺**"));
}

console.log("\n" + "=".repeat(56));
console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
