/* 每日监控看板 · Service Worker（壳缓存 + 实时 API 不缓存） */
/* 注意：改动 storage_dashboard.html / character_data.js 等壳文件后，务必提升版本号，
 *       否则老客户端会继续命中旧缓存（activate 时才会清掉 v2） */
const CACHE = "dsh-shell-v99";   /* ★ 2026-10-04（v99）：`mobile.css` 补 **`.card .mi b.warnc{color:var(--warn)}`** —— `.up`/`.down` 都有按 `.mi` 收紧的规则、只有 `.warnc` 漏了，于是个股详情的「获利盘」落回 `.card .mi b{color:#dbe4ee}` ⇒ 警示色**一直是正文色**（实测 `rgb(219,228,238)`，修后 `rgb(210,153,34)` = `--warn`）。⚠ 裸 `.warnc{}` **不生效**（0,1,0 < `.card .mi b` 的 0,1,2 —— 已实测一次）；⚠ 并列的 v98 删掉了 `cyq_view.js` 里那条**全局** `.warnc` 注入（全仓唯一"注入覆盖样式表"的陷阱）。⚠ 顺序：CACHE 先升，再跑 `node scripts/constraints.js --update` 同步壳指纹基线。v88–v98 的说明见 git 历史 */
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
  "./market_data.js",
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
