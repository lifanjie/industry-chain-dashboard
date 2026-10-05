/* 每日监控看板 · Service Worker（壳缓存 + 实时 API 不缓存） */
/* 注意：改动 storage_dashboard.html / character_data.js 等壳文件后，务必提升版本号，
 *       否则老客户端会继续命中旧缓存（activate 时才会清掉 v2） */
const CACHE = "dsh-shell-v108";   /* ★ 2026-10-05（v108）：**压力位 / 支撑位**（用户点名「还欠缺压力位和支撑位的计算和展示效果」）——
  * 新增 `cyq_core.chipLevels()`（唯一判据：现价下方/上方离得最近的筹码峰 = 第一道，含 ±1% 合并与
  * 一侧无峰时退回 90% 成本区间那条边）+ `cyq_analysis.levelsTexts()`（两条措辞）；
  * `cyq_view.js` 四处展示（详情「🛡 压力位 / 支撑位」块 + 直方图上两条虚线 + 当前链个股榜两列 + 读法），
  * `cyq_analysis.js` 加 levelsTexts。都在 SHELL 里 ⇒ 按门禁必须升版本。v107 见下一行 */
/* ★ 2026-10-05（v107）：筹码**分析描述**（用户点名「丰富筹码分析的描述」）——
  * 新增 `cyq_core.analyze()`（逐股九类判读 + 触发条件）与 `cyq_core.chainNarrative()`（链级结构），
  * `cyq_view.js` 新增「🔎 筹码分析」块与链级描述行、`mobile_app.js` 卡片加一句摘要、
  * `mobile.css` 加 `.card .cyqsum`。这四个文件都在 SHELL 里 ⇒ 按门禁必须升版本。v106 见下一行 */
/* ★ 2026-10-05（v106）：个股详情页签重排 —— **默认业绩**、**筹码单独一页**、
  * **分时/日线排最后且按需请求**（分时走东财分钟接口经常限流，原先打开弹窗就 loadChart）。
  * 改了页面标记（`storage_dashboard.html` / `mobile.html` 都加了 `tabCyq` 与 `#cyqStats`）、
  * `chart_view.js`（桌面三件套 → 四件套 + renderCyqBlock）、`mobile_app.js`（抽屉同一条）、
  * `cyq_view.js`（cyqRepaint 改为重画 `#cyqStats`）—— 全在 SHELL 里 ⇒ 按门禁必须升版本。v105 见下一行 */
/* ★ 2026-10-05（v105）：形态**进快照包 + 主表/手机卡片一列** ——
  * `cyq_view.js`（新列渲染 + 形态芯片 + 链级榜形态列）、`render_table.js`（cyqShape 分支 + 行字段）、
  * `dashboard_app.js`（BASE_COLS 加「筹码形态」）、`signals_view.js`（形态芯片 + 条件下拉的一组 +
  * 幂等填充）、`mobile_app.js`（卡片形态项 + 排序字段）、`sort_registry.js`（cyqshape 排序项）
  * 全在 SHELL 里 ⇒ 按门禁必须升版本，否则老客户端看不到形态列。v104 的说明见下一行 */
/* ★ 2026-10-05（v104）：`cyq_view.js` 内容变了 —— 筹码详情块新增
  * **形态判读**（单峰/双峰/多峰 × 密集/发散、各峰价格、图上逐峰虚线）与「筹码形态」一行。
  * 该文件在 SHELL 里 ⇒ 按门禁必须升版本，否则老客户端会一直用旧壳（看不到形态）。v103 见下一行 */
/* ★ 2026-10-05（v103）：`futures_core.js` 内容变了 —— 修「国内商品期货日涨跌幅
  * 恒 ≈0」的根因：商品布局的昨结算在 **[10]**（旧代码取 [7]，那是**当日**结算 ⇒ 32 个 nf_ 映射键永不触发）。
  * 该文件在 SHELL 里 ⇒ 按门禁必须升版本，否则老客户端会一直用旧壳。
  * （v102 也改过同一文件、但指纹基线最终以 v103 为第一个**与实现一致**的版本。）v101 的说明见下一行 */
/* ★ 2026-10-05（v101）：四个方案块加「午间口径」标注 —— 交易日 11:30–13:00
  * 服务端会把四块名单重算一次（`src/server/intraday_marks.js`，走 `GET /api/intraday-marks`），
  * 前端只在**午间那份比收盘包更新**时标「午间 H:MM 口径（早盘快照重算，非收盘口径）」，收盘链跑完自动回「收 X 口径」。
  * 改了 `picks_view.js` + `picks_side_view.js`（两处都在 SHELL 里）⇒ 按门禁必须升版本。
  * v100 的说明见 git 历史 */
/* 壳文件：首屏秒开 + 弱网可用（均为同源静态资源）
 *
 * 为什么 presets.js / daily_bars.js 等数据文件仍留在壳里（曾计划移出，评估后否决）：
 * 它们虽然体积大（daily_bars.js 406KB、presets.js 127KB），但在两个页面里都是
 * **首屏同步 <script src> 引用**（storage_dashboard.html 的 `<script src>` 段、mobile.html 的同一段；
 * P2 把 `<style>` 外链成 dashboard.css/mobile.css/auth.css 之后，样式也在 SHELL 里），
 * 不是懒加载。因此：
 *   · 被移出 SHELL ⇒ 首次访问变成「页面请求 + SW 再发一次请求」两趟，反而更慢；
 *   · 留在 SHELL 且它同时也在 DATA_FILES 里 ⇒ addAll 与 fetch 被浏览器合并为同一
 *     在途请求，并顺带写进缓存供离线用。
 * 结论：真实收益只在于"体积本身"，而那条路要改的是 data/ 分包（见 roadmap 待办），
 * 不该靠动 SW 列表来凑 —— 那种改法会牺牲离线可用却省不下首屏字节。 */
const SHELL = [
  "./m",
  "./mobile.html",
  "./storage_dashboard.html",
  "./dashboard.css", "./mobile.css", "./auth.css",
  "./ui_core.js", "./news_feed_view.js", "./sectors_view.js", "./picks_side_view.js", "./auth_app.js", "./mobile_app.js", "./mobile_boot.js", "./dashboard_app.js", "./push_view.js", "./dashboard_boot.js", "./event_delegate.js", "./pw_policy.js", "./sort_registry.js",
  "./market_data.js", "./cyq_core.js", "./cyq_analysis.js",
  "./chart_view.js",
  "./cyq_view.js",
  "./positions.js",
  "./signals_view.js",
  "./render_table.js",
  "./picks_view.js",
  "./presets.js",
  "./us_data.js",
  "./futures_core.js",
  "./futures_data.js",
  "./futures_view.js",
  "./quality.js",
  "./fin_data.js",
  "./h1_data.js",
  "./character_data.js",
  "./daily_bars.js",
  "./alerts_core.js",
  "./signals_core.js",
  "./events_data.js",
  "./snapshot_health.js",
  "./history_core.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];
/* 每日数据文件：内容每天变，首屏若命中昨天的缓存会显示陈旧数据 → 用 network-first
 * （history_recent.js 为按需加载的对比数据，不进壳缓存，保持默认策略）
 * cyq_data.js / cyq_trend.js 同为**按需加载**（表格「获利盘%」列首次渲染时拉 cyq_data.js，
 * 打开筹码面板/个股详情时拉 cyq_trend.js），所以只进这里、不进 SHELL。 */
const DATA_FILES = [
  "presets.js", "fin_data.js", "h1_data.js", "character_data.js", "daily_bars.js",
  "events_data.js", "quality.js", "us_data.js", "alerts_core.js", "history_recent.js", "backtest_data.js", "sectors_data.js", "picks_data.js", "night_data.js",
  "cyq_data.js", "cyq_trend.js", "cyq_hist.js"
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => {})   // 个别文件失败不阻塞安装
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* 策略：
 * - /api/* 与外域请求：一律走网络（行情必须实时，绝不缓存陈旧数据）
 * - 每日数据文件（DATA_FILES）：**network-first** —— 收盘/部署更新后首屏即新数据，断网才回退缓存
 * - 其余同源静态壳（HTML/CSS/图标/核心模块）：stale-while-revalidate（先缓存秒开，后台更新）
 * - 网络失败时兜底返回缓存（离线时壳仍可用，API 显示加载失败提示）
 */
function isDataFile(pathname) {
  const name = String(pathname || "").split("/").pop();
  return DATA_FILES.indexOf(name) >= 0;
}
self.addEventListener("fetch", e => {
  const req = e.request;
  // 登录页与鉴权接口：始终走网络，不缓存
  try {
    const u0 = new URL(req.url);
    if (u0.origin === self.location.origin && (u0.pathname === "/login" || u0.pathname === "/register" || u0.pathname === "/auth.html" || u0.pathname.indexOf("/api/auth/") === 0)) return;
  } catch (err) {}
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // 外域（qt.gtimg/push2 等）不干预
  if (url.pathname.startsWith("/api/")) return;             // API 不缓存

  /* 每日数据文件：network-first */
  if (isDataFile(url.pathname)) {
    e.respondWith(
      fetch(req).then(r => {
        if (r && r.ok) { const clone = r.clone(); caches.open(CACHE).then(c => c.put(req, clone)).catch(() => {}); }
        return r;
      }).catch(() => caches.match(req))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(r => {
        if (r && r.ok) {
          const clone = r.clone();
          caches.open(CACHE).then(c => c.put(req, clone)).catch(() => {});
        }
        return r;
      }).catch(() => hit);
      return hit || net;
    })
  );
});

/* =============================================================================
 * Web Push（E4-4）：服务端用 RFC 8291 加密推送，这里解密后的 payload 直接可用
 *   payload 形状（alerts_server.pushToAll 发送）：
 *   { title, body, tag, url, ts, items:[{code,name,label,msg}] }
 * 行为：
 *   - 显示系统通知（tag 相同会合并，避免同一天堆一屏）
 *   - 点击通知 → 打开/聚焦看板；带 items 时把第一条带过去（?code=）
 *   - 通知已被关闭/被替换时静默失败，不影响 SW
 * ==========================================================================*/
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { try { d = { title: "看板通知", body: e.data && e.data.text() }; } catch (e2) { d = {}; } }
  const title = d.title || "📉 看板告警";
  const body = d.body || "";
  const first = (d.items && d.items[0]) || null;
  const opts = {
    body: body,
    tag: d.tag || "dsh-alerts",
    renotify: true,
    data: { url: d.url || "/storage_dashboard.html", code: first ? first.code : "", ts: d.ts || Date.now() },
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    requireInteraction: false
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const data = e.notification.data || {};
  let url = data.url || "/storage_dashboard.html";
  if (data.code) url += (url.indexOf("?") >= 0 ? "&" : "?") + "code=" + encodeURIComponent(data.code);
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (c.url && c.url.indexOf("/storage_dashboard.html") >= 0) { try { await c.focus(); return; } catch (err) { } }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
