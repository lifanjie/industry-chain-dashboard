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
/* ★ N179：每个根的**绝对**位置。除 `data` 外都钉在仓库里；`data` 跟着 `data_root.js` 的 `DATA` 走
 *   （即 `DSH_DATA_DIR` 生效）—— 以前这里写死 `<仓库>/data`，于是 AGENTS.md 那句"`DSH_DATA_DIR` 可整体
 *   重定向"**在这条路上不成立**：实测 `DSH_DATA_DIR=<空临时目录>` 时 `data_root.DATA` 跟着走、而
 *   `resolveStatic("market_latest.json")` 照旧回 `<仓库>/data/…` ⇒ 所有用 `SP.resolveStatic` 找运行期
 *   文件的套件（`test_dashboard` 的 `HAVE.*` / `readRuntimeJson`）**永远只能打真 data/**，没法喂夹具。
 *   ⚠ 越界判据也逐根算（原来只判"在不在仓库里"，于是从 `data` 根写 `../server.js` 能解析到仓库根的文件）。 */
const ABS_ROOTS = STATIC_ROOTS.map(b => b === "data" ? require("./data_root.js").DATA : path.join(ROOT, b));

/* 返回绝对路径；找不到返回 null。任何越出**它自己那个根**的结果一律拒绝（防 `../` 穿越）。 */
function resolveStatic(rel) {
  if (!rel) return null;
  for (let i = 0; i < STATIC_ROOTS.length; i++) {
    const base = path.resolve(ABS_ROOTS[i]), p = path.normalize(path.join(base, rel));
    if (p !== base && !p.startsWith(base + path.sep)) continue;
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch (e) { /* 换下一个根 */ }
  }
  return null;
}

module.exports = { ROOT: ROOT, STATIC_ROOTS: STATIC_ROOTS, DATA_ROOT: ABS_ROOTS[3], resolveStatic: resolveStatic };
