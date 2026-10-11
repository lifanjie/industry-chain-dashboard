/* =============================================================================
 * push_view.js — 「🔔 推送」弹窗：Web Push 订阅 + 服务端告警记录
 *
 * 为什么单独一个文件（★ 2026-10-02）：这段代码原来长在 `dashboard_app.js` 里，而它是长度棘轮热点
 *   （基线 1990）—— 本轮要给它补 ①**注册 Service Worker**、②**等 SW 的超时外挂**、③**失败必须说出来**
 *   三样东西，加行就撞棘轮。按本仓纪律（热点文件只许拆分）把整块搬出来，**顺手修掉那个 BUG**。
 *
 * ★ BUG（用户报「开启推送 / 发送测试通知 / 关闭本机推送 三个按钮无效」）的根因：
 *   `doSubscribe` / `doUnsubscribe` / `initPushSub` 都在 `await navigator.serviceWorker.ready` 上等，
 *   而**桌面看板从来没有注册过 Service Worker**（全仓只有 `mobile_app.js` 有
 *   `navigator.serviceWorker.register("sw.js")`）⇒
 *     · 纯桌面用户（从没打开过 `/m`，或清过站点数据）：`ready` **永不 resolve** ⇒ 点按钮**没有任何反应**；
 *     · 而且 `doUnsubscribe` 的 `await` 在 `try` 里，**连 catch 都进不去**（不是抛错，是永远等待）。
 *   实测（全新浏览器 profile 对生产实例、只读）：`getRegistrations().length === 0`、
 *   直接调 `doUnsubscribe()` **6 秒不 resolve**、`fetch("/sw.js")` 却返回 200 —— 是"没人注册"，不是"取不到"。
 *   修法：本文件自己注册（`register` 是幂等的，`/m` 已注册时直接复用），并给"等 SW"加**超时**，
 *   到点就把**原因与下一步**写进弹窗（绝不再静默）。
 *
 * 另外两条同类问题（一并修）：
 *   · `msg()` 写的提示会被紧随其后的 `renderPushModal()` 覆盖 ⇒ 用户只看到"正在读取推送状态…"；
 *     现在失败一律 `showPushMsg(..., false)` 收尾（优先把话留下），成功才回渲染。
 *   · 通知权限被拒（`perm=denied`）时原来**什么都不说** —— 弹窗照旧、按钮像没反应；现在点名怎么恢复。
 *
 * 依赖（都在同一页面的更早脚本里）：`esc()`（ui_core）、`fetchJson()`（market_data）、
 *   `#pushBody`/`#pushMask`（页面标记）。
 * ⚠ 登记面是**五处**：页面 `<script src>` / `sw.js` 的 SHELL / `server.js` 的 STATIC_ALLOW /
 *   `tools/pack_deploy.js` 的 FRONTEND / `test/_frontend_source.js` 的 DESKTOP_JS。
 * ==========================================================================*/
"use strict";
/* 用 `var` 而不是 `let`：`var` 会被提升并挂到全局作用域，双脚本引入 / 缓存半旧时**不会**进 TDZ
 * （原来 `let pushInfo` 在 `dashboard_app.js` 里，一旦该文件前面抛错，这里读到就是
 *  `Cannot access 'pushInfo' before initialization` —— 实测过那个形态）。 */
var pushInfo = null, alertLog = [];

/* ---------- Service Worker：注册保留（Web Push 需要），缓存已禁用（fetch handler 透传） ---------- */
var SW_URL = "sw.js", SW_WAIT_MS = 15000;
var swRegP = null;
function registerPushSW() {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  if (swRegP) return swRegP;
  swRegP = Promise.resolve()
    .then(function () { return navigator.serviceWorker.register(SW_URL, { scope: "./" }); })
    .then(function (reg) {
      /* 已经激活过就直接用；否则催一次 —— 等待期由 `pushReady()` 的超时兜底（这里不用 await 卡住）。 */
      try { if (reg && reg.active) return reg; if (reg) reg.update().catch(function () { }); } catch (e) { }
      return reg || true;
    })
    .catch(function (err) { swRegP = null; throw err; });
  return swRegP;
}
function race(p, ms) {
  return Promise.race([p, new Promise(function (r) { setTimeout(function () { r(null); }, ms); })]);
}
/** 拿到"可用的注册"：注册（幂等）→ 等 `active`（最多 `SW_WAIT_MS`）。
 *  成功 ⇒ 注册对象；失败/超时 ⇒ `null`（**不抛**，由调用方把原因说给用户）。 */
async function pushReady() {
  if (!("serviceWorker" in navigator)) return null;
  if (!navigator.serviceWorker.controller) { try { await registerPushSW(); } catch (e) { } }
  var reg = await race(navigator.serviceWorker.ready, SW_WAIT_MS);
  return reg || null;
}
function swHint() {
  return "等 Service Worker 就绪超时（" + Math.round(SW_WAIT_MS / 1000) + "s）。请确认本站是 HTTPS 或 127.0.0.1/localhost、" +
    "浏览器没禁用 Service Worker/无痕模式，然后刷新页面重试；若仍不行，打开 F12 → Application → Service Workers 看注册状态。";
}
/* 错误/状态提示：**优先说话** —— 成功后才回渲染（否则那句提示会被 renderPushModal 覆盖掉）。 */
function showPushMsg(t, rerender) {
  var box = document.getElementById("pushBody");
  if (box) box.innerHTML = '<div class="fempty">' + esc(t) + "</div>";
  if (rerender) setTimeout(function () { renderPushModal(true); }, 1200);
}

/* ---------- 服务端告警记录 ---------- */
async function loadPush() {
  try {
    const j = await fetchJson("/api/push/key", 8000);
    pushInfo = j || { supported: false };
  } catch (e) { pushInfo = { supported: false, error: String(e && e.message || e) }; }
  return pushInfo;
}
async function loadAlerts(limit) {
  try {
    const j = await fetchJson("/api/alerts", 8000);
    alertLog = (j && j.items) ? j.items.slice(-(limit || 30)).reverse() : [];
  } catch (e) { alertLog = []; }
  return alertLog;
}
async function renderPushModal(refresh) {
  const box = document.getElementById("pushBody");
  if (!box) return;
  box.innerHTML = '<div class="fempty">正在读取推送状态…</div>';
  if (refresh || !pushInfo) await loadPush();
  await loadAlerts(40);
  box.innerHTML = pushHtml();
}
/* 纯渲染（可离线测试） */
function pushHtml() {
  const info = pushInfo || {};
  const sub = window.__pushSub || null;
  const supported = !!(navigator.serviceWorker && "PushManager" in window);
  const perm = (typeof Notification !== "undefined") ? Notification.permission : "unsupported";
  const esc2 = s => esc(String(s == null ? "" : s));
  const badge = (ok, txt) => '<span class="pdtag ' + (ok ? "up" : "warn") + '">' + txt + "</span>";

  let h = '<div class="aasec">推送状态</div><div class="note" style="margin-top:0;">';
  h += "浏览器支持：<b>" + (supported ? "是" : "否（需 HTTPS 或 localhost + 支持 Push 的浏览器）") + "</b>　·　";
  h += "通知权限：<b>" + perm + "</b>　·　";
  h += "服务端订阅数：<b>" + (info.subs == null ? "—" : info.subs) + "</b>　·　";
  h += "本机订阅：" + badge(!!sub, sub ? "已订阅" : "未订阅") + "　·　";
  h += "VAPID 公钥：" + (info.publicKey ? "已生成" : "缺失（push_core 未初始化）");
  h += "</div>";
  /* 权限被拒时把"怎么恢复"写在弹窗里（原来只在系统层提示，页面上像没反应） */
  if (perm === "denied") {
    h += '<div class="fempty" style="color:#d29922;">⚠ 浏览器已拒绝通知权限：点「开启推送」不会再弹窗。' +
      "请在地址栏左侧的站点设置里把「通知」改回允许（或在 chrome://settings/content/notifications 里移除本站的拦截），刷新后再点一次。</div>";
  }
  h += '<div class="fbar2">' +
    '<button style="width:auto;padding:5px 12px;" data-act="doSubscribe" data-arg="[]" title="在系统层请求通知权限并登记订阅（关掉页面也能收到）">' + (sub ? "↻ 重新订阅" : "🔔 开启推送") + "</button>" +
    '<button style="width:auto;padding:5px 12px;" data-act="doTestPush" data-arg="[]" title="让服务端给所有已登记设备发一条测试通知">🧪 发送测试通知</button>' +
    '<button style="width:auto;padding:5px 12px;" data-act="doUnsubscribe" data-arg="[]" title="在本机取消订阅">🔕 关闭本机推送</button>' +
    "</div>";
  h += '<div class="fnote">' +
    "· 推送需要 <b>HTTPS</b>（本地 127.0.0.1/localhost 例外，浏览器视为安全上下文）<br>" +
    "· iOS 必须「添加到主屏幕」后从桌面图标打开才支持推送（Safari 16.4+）<br>" +
    "· 服务端范围默认 <b>持仓</b>、等级默认 <b>仅风险类</b>：全库扫描一天上百条等于没有告警<br>" +
    "· 想推自选/全库：启动服务时设 <code>ALERT_SCOPE=watch|all</code>；想让机会类也推：<code>ALERT_MIN_LEVEL=all</code><br>" +
    "· Webhook（Server酱/企业微信）：启动时设 <code>ALERT_WEBHOOK=...</code>" +
    "</div>";

  h += '<div class="aasec">服务端告警记录（最近 ' + alertLog.length + " 条）</div>";
  if (!alertLog.length) {
    h += '<div class="fempty">暂无记录。服务端每轮快照后按同一套规则评估一次，触发即写入 <code>alerts_log.json</code>；可用 <code>node src/server/alerts_server.js --dry</code> 立刻试算。</div>';
  } else {
    h += '<table class="postbl"><thead><tr><th>时间</th><th>标的</th><th>规则</th><th>说明</th></tr></thead><tbody>';
    alertLog.forEach(x => {
      h += '<tr class="cmpRow" data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + x.code + '&quot;]]]" title="点击查看该股资金流曲线">' +
        "<td>" + esc2(String(x.ts || "").slice(5, 16).replace("T", " ")) + "</td>" +
        "<td><b>" + esc2(x.name) + '</b> <span class="code">' + esc2(x.code) + "</span></td>" +
        '<td class="' + (x.level === "down" ? "down" : "up") + '">' + esc2(x.label) + "</td>" +
        "<td>" + esc2(x.msg) + "</td></tr>";
    });
    h += "</tbody></table>";
  }
  return h;
}
/* VAPID 公钥 base64url → Uint8Array（PushManager.subscribe 要求） */
function urlB64ToUint8(base64) {
  const pad = "=".repeat((4 - base64.length % 4) % 4);
  const s = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
async function doSubscribe() {
  /* ⚠ 这里**不**叫 `msg`：`renderPushModal` 里也有一个同名的局部函数，重名会静默盖掉它（改名避免） */
  const say = (t, rr) => showPushMsg(t, rr);
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return say("当前浏览器不支持 Web Push（需 HTTPS 且非无痕模式）");
  try {
    if (!pushInfo || !pushInfo.publicKey) await loadPush();
    if (!pushInfo || !pushInfo.publicKey) return say("服务端未生成 VAPID 公钥（push_core.js 未初始化）", true);
    const p = await Notification.requestPermission();
    if (p !== "granted") {
      return say("未授权系统通知" + (p === "denied"
        ? "（已被浏览器/系统拒过）：请到站点设置里把「通知」改回允许，或 chrome://settings/content/notifications 里移除本站的拦截，然后刷新页面重试。"
        : "：刚才的授权请求被忽略了，再点一次并在弹窗里选「允许」。"), true);
    }
    const reg = await pushReady();
    if (!reg) return say(swHint(), true);
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(pushInfo.publicKey) });
    window.__pushSub = sub;
    const r = await fetch("/api/push/subscribe", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: sub.toJSON(), ua: navigator.userAgent })
    });
    const j = await r.json().catch(() => null);
    if (!j || j.error) return say("服务端登记订阅失败：" + ((j && j.error) || ("HTTP " + r.status)) + "（本机订阅已建立，可稍后重试）", true);
    await loadPush();
    await renderPushModal(true);
    alert("已开启推送（服务端登记 " + j.total + " 个设备）" + (j.added ? "" : "，本设备此前已登记（已更新）"));
  } catch (e) {
    say("订阅失败：" + String(e && e.message || e), true);
  }
}
async function doUnsubscribe() {
  const endpointOf = s => (s && (s.endpoint || (s.toJSON && s.toJSON().endpoint))) || "";
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return showPushMsg("当前浏览器不支持 Web Push");
  try {
    /* ★ 修点：原来 `await serviceWorker.ready` 永不 resolve ⇒ 无订阅的用户点它**永远没反应**。
     *  现在先注册 + 有超时；这里即使失败也**不早退** —— 用 `window.__pushSub` 兜底，照样能销号。 */
    const reg = await pushReady();
    let sub = null;
    try { sub = (reg && reg.pushManager ? await reg.pushManager.getSubscription() : null) || window.__pushSub || null; }
    catch (e) { sub = window.__pushSub || null; }
    if (!sub) return showPushMsg(reg ? "本机未订阅（无需关闭）" : (swHint() + " 且本机也没有记录到的订阅 ⇒ 视为未订阅。"));
    const ep = endpointOf(sub);
    const r = await fetch("/api/push/unsubscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: ep }) });
    if (sub.unsubscribe) { try { await sub.unsubscribe(); } catch (e) { } }
    window.__pushSub = null;
    if (!r.ok) return showPushMsg("本机已退订，但服务端销号失败（HTTP " + r.status + "）：下次推送可能仍发给这台设备，请稍后重试。", true);
    await loadPush();
    await renderPushModal(true);
  } catch (e) { showPushMsg("取消订阅失败：" + String(e && e.message || e)); }
}
async function doTestPush() {
  const box = document.getElementById("pushBody");
  if (box) box.innerHTML = '<div class="fempty">正在发送测试通知…（若 10 秒内没收到，检查系统通知权限与 ALERT_WEBHOOK/订阅数）</div>';
  try {
    const r = await fetch("/api/push/test", { method: "POST" });
    const j = await r.json().catch(() => null);
    await renderPushModal(true);
    alert(j ? ("测试推送结果：" + JSON.stringify(j)) : "测试推送已发起");
  } catch (e) { await renderPushModal(true); alert("测试推送失败：" + String(e && e.message || e)); }
}
/* 进页面时注册 SW（幂等）并把本机已有订阅记进 `window.__pushSub`。
 * ⚠ 只读不写：不主动订阅、不弹权限请求 —— 订阅要用户点按钮（浏览器也要求用户手势）。 */
async function initPushSub() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    await registerPushSW();
    const reg = await pushReady();
    if (reg && reg.pushManager) window.__pushSub = await reg.pushManager.getSubscription();
  } catch (e) { }
}
/* 自举：本文件在 `dashboard_app.js` **之后**加载，所以**由它自己**挂 load 钩子（别在宿主里调 ——
 *   `initPushSub is not defined` 会让宿主那一段顶层执行整体中断，实测踩过）。
 *   `load` 已过（脚本是 defer/后置加载的少见情形）就立刻跑；`registerPushSW` 内部幂等。 */
(function bootPush() {
  try {
    if (document.readyState === "complete") setTimeout(initPushSub, 0);
    else window.addEventListener("load", function () { initPushSub(); });
  } catch (e) { /* 自举失败不影响页面其它功能 */ }
})();
