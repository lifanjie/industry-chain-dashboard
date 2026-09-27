/* =============================================================================
 * static_paths.js — 静态资源的"URL → 磁盘文件"映射（工程化 P3）
 *
 * 为什么要有这张表：
 *   浏览器端资源已经分层（页面 / SW / manifest 在 `public/`，脚本在 `public/js/`，图标在 `public/icons/`），
 *   但 **URL 空间保持不变**（`/storage_dashboard.html`、`/ui_core.js`、`/icons/icon-192.png`）：
 *   PWA 壳缓存、书签、nginx 缓存键、以及两个页面里 40 个 `<script src>` 全部以 URL 为准 ——
 *   让 URL 跟着文件走会把它们一次性全改，且**老客户端 SW 缓存里的旧 URL 会 404**。
 *   所以：分层只发生在磁盘上，URL 由这张映射表解析。
 *
 * 解析顺序（先具体后笼统）：
 *   `public/js/`  浏览器端脚本（ui_core.js / picks_view.js …）
 *   `public/css/` 页面样式（dashboard.css / mobile.css / auth.css，P2 从页面 <style> 外链化）
 *   `public/`     三个页面、sw.js、manifest.webmanifest、icons/
 *   `data/`       收盘链生成的、浏览器要用的数据（presets.js / daily_bars.js / cyq_data.js …，P4 起）
 *   `src/core/`   浏览器也要的共享逻辑（alerts_core.js / signals_core.js / snapshot_health.js / quality.js …）
 *   `src/<其它>/` 服务端/抓取侧模块（一般不会被浏览器直接取，列在这里只为"按 URL 名解析"的一致性）
 *   项目根        入口与两个根常量（server.js / data_root.js / static_paths.js）
 *
 * 白名单仍然是 server.js 里的 `STATIC_ALLOW`（**URL 名**，扁平）；本模块只回答"这个 URL 落到哪个文件"。
 * 三个使用者共用同一份定义：server.js（发文件）、test_dashboard.js（"白名单条目都有文件"断言）、
 * tools/pack_deploy.js（打包清单核对）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const STATIC_ROOTS = ["public/js", "public/css", "public", "data", "src/core", "src/server", "src/fetch", "src/shared", "."];

/* 返回绝对路径；找不到返回 null。任何越出项目根的结果一律拒绝（防 `../` 穿越）。 */
function resolveStatic(rel) {
  if (!rel) return null;
  for (const base of STATIC_ROOTS) {
    const p = path.normalize(path.join(ROOT, base, rel));
    if (!p.startsWith(ROOT)) continue;
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch (e) { /* 换下一个根 */ }
  }
  return null;
}

module.exports = { ROOT: ROOT, STATIC_ROOTS: STATIC_ROOTS, resolveStatic: resolveStatic };
