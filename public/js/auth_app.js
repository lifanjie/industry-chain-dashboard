/* =============================================================================
 * auth_app.js — 登录 / 注册页逻辑（原 auth.html 的内联 <script>，P2 外链化）
 *
 * 页面接线（本轮重做）：
 *   · 登录与注册是**两个独立 <form>**，提交走原生 `submit` 事件 ——
 *     Enter 与点按钮是同一条路。原先靠 `document` 级 keydown 兜底，
 *     在"按钮已获焦点时按 Enter"这类场景会走到 click + keydown 两条路（双提交风险），
 *     而且密码管理器认不出"这是注册表单"。
 *   · 标签页（switchTab）与「显示密码」（togglePw）走事件委托（data-act），
 *     所以 auth.html 必须加载 event_delegate.js —— 这一条由 test_delegation.js 门禁守着
 *     （pages 里有 data-act 却没加载委托层 = 点了完全没反应；CSP 收紧后内联 on* 已不可用）。
 *   · 口令规则的**唯一前端实现**在 `public/js/pw_policy.js`（本页在它之后加载）：
 *     这里只做即时提示，判定权在服务端 `auth_core.weakReason`
 *     （test/test_auth.js 第 11 节用同一批口令向量对拍，防两边漂移）。
 *   · `?next=` 只接受**同源相对路径**：`//evil.com` 是协议相对 URL，浏览器会跳到外站
 *     （开放重定向）；服务端 `safeNext()` 用同一套白名单。
 * ==========================================================================*/
"use strict";
const $ = id => document.getElementById(id);
const NAME_RE = /^[A-Za-z0-9_\u4e00-\u9fa5-]{2,20}$/;
/* 口令规则（PASS_MIN/PASS_MAX/COMMON_PASS/weakReason）来自先加载的 pw_policy.js —— 不在这里副本化 */

let mode = "login";
/* 提交中闸门：`setBusy` 只是禁用控件，但**成功后的跳转有 200ms 延迟**，
 * 这段时间里用户再点一次就会发出第二个请求（登录=多建一条会话、注册=撞 409 报错）。
 * 所以成功路径**不解除**闸门，一直保持到页面跳走。 */
let busy = false;
function showMsg(m, t, ok) {
  const el = $(m === "reg" ? "regMsg" : "loginMsg");
  if (!el) return;
  el.className = "msg" + (t ? (ok ? " ok" : " err") : "");
  el.textContent = t || "";
}
/* 标签页：显示对应的 form、同步 aria-selected、把焦点送进第一个输入框 */
function switchTab(m) {
  mode = m === "reg" ? "reg" : "login";
  const reg = mode === "reg";
  $("tabLogin").className = reg ? "" : "on";
  $("tabLogin").setAttribute("aria-selected", reg ? "false" : "true");
  $("tabReg").className = reg ? "on" : "";
  $("tabReg").setAttribute("aria-selected", reg ? "true" : "false");
  $("loginPane").className = reg ? "body hide" : "body";
  $("regPane").className = reg ? "body" : "body hide";
  showMsg("login", "");
  showMsg("reg", "");
  const first = $(reg ? "regName" : "loginName");
  if (first) { try { first.focus(); } catch (e) { } }
}
/* 显示/隐藏口令（防手机上输错；按钮 aria-pressed 同步，读屏也能知道状态） */
function togglePw(inputId, btnId) {
  const inp = $(inputId), btn = $(btnId);
  if (!inp) return;
  const show = inp.type === "password";
  inp.type = show ? "text" : "password";
  if (btn) {
    btn.textContent = show ? "🙈 隐藏" : "👁 显示";
    btn.setAttribute("aria-pressed", show ? "true" : "false");
    btn.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
  }
}
function setBusy(m, on) {
  const ids = m === "reg" ? ["regName", "regPass", "regPass2", "regBtn", "regPwBtn"]
    : ["loginName", "loginPass", "loginBtn", "remember", "loginPwBtn"];
  ids.forEach(id => { const el = $(id); if (el) el.disabled = !!on; });
}
/* 注册页即时提示：口令强度 + 两次一致（都在本地算，不发请求） */
function pwHint() {
  const el = $("pwhint"), p = $("regPass").value;
  if (!p) { el.className = "pwhint"; el.textContent = ""; return; }
  const why = weakReason(p, $("regName").value.trim());
  el.textContent = why || "强度良好 ✓";
  el.className = "pwhint " + (why ? "warn" : "ok");
}
function matchHint() {
  const el = $("pwhint2"), a = $("regPass").value, b = $("regPass2").value;
  if (!b) { el.className = "pwhint"; el.textContent = ""; return; }
  const same = a === b;
  el.textContent = same ? "两次输入一致 ✓" : "两次输入不一致";
  el.className = "pwhint " + (same ? "ok" : "warn");
}
/* 大写锁定提示（口令输错最常见的原因之一；只在真的开着时显示） */
function capsCheck(e) {
  const el = $("capsHint");
  if (!el) return;
  const on = !!(e.getModifierState && e.getModifierState("CapsLock"));
  el.className = on ? "caps on" : "caps";
}
/* 登录后跳回的目标：只认同源相对路径（拒绝 `//host`、`\`、换行，也拒绝登录页自身防死循环） */
function nextUrl() {
  const n = new URLSearchParams(location.search).get("next") || "";
  const bad = n.charAt(0) !== "/" || n.charAt(1) === "/" || n.indexOf("\\") >= 0 || /[\r\n]/.test(n) ||
    /^\/(login|register|auth\.html)([?#]|$)/.test(n);
  return bad ? "/storage_dashboard.html" : n;
}
async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let j = null;
  try { j = await r.json(); } catch (e) { }
  return { status: r.status, j: j || {} };
}

async function onSubmitLogin(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (busy) return;
  const name = $("loginName").value.trim(), pass = $("loginPass").value;
  if (!name || !pass) return showMsg("login", "请填写用户名和密码");
  busy = true;
  setBusy("login", true);
  showMsg("login", "登录中…", true);
  let done = false;
  try {
    const r = await post("/api/auth/login", { name: name, pass: pass, remember: !!$("remember").checked });
    if (r.status === 200 && r.j.ok) {
      done = true;
      showMsg("login", "成功，正在进入看板…", true);
      const must = r.j.user && r.j.user.mustChange;
      setTimeout(() => { location.href = must ? "/storage_dashboard.html?pw=1" : nextUrl(); }, 200);
      return;
    }
    showMsg("login", r.j.error || ("请求失败（HTTP " + r.status + "）"));
    const pi = $("loginPass");
    try { pi.focus(); pi.select(); } catch (err) { }
  } catch (err) {
    showMsg("login", "网络错误：" + err.message);
  } finally {
    if (!done) { busy = false; setBusy("login", false); }
  }
}

async function onSubmitReg(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (busy) return;
  const name = $("regName").value.trim(), pass = $("regPass").value, pass2 = $("regPass2").value;
  if (!name || !pass) return showMsg("reg", "请填写用户名和密码");
  if (!NAME_RE.test(name)) { showMsg("reg", "用户名需 2~20 位（中文/字母/数字/_/-）"); return $("regName").focus(); }
  const why = weakReason(pass, name);
  if (why) { showMsg("reg", why); return $("regPass").focus(); }
  if (pass !== pass2) { showMsg("reg", "两次输入的密码不一致"); return $("regPass2").focus(); }
  busy = true;
  setBusy("reg", true);
  showMsg("reg", "注册中…", true);
  let done = false;
  try {
    const r = await post("/api/auth/register", { name: name, pass: pass });
    if (r.status === 200 && r.j.ok) {
      done = true;
      showMsg("reg", "注册成功，正在进入看板…", true);
      setTimeout(() => { location.href = nextUrl(); }, 200);
      return;
    }
    showMsg("reg", r.j.error || ("请求失败（HTTP " + r.status + "）"));
  } catch (err) {
    showMsg("reg", "网络错误：" + err.message);
  } finally {
    if (!done) { busy = false; setBusy("reg", false); }
  }
}

/* 浅色/深色主题（与看板同键 dsh_theme） */
function applyTheme() {
  const t = localStorage.getItem("dsh_theme") === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", t);
  const b = $("thBtn");
  if (b) b.textContent = t === "light" ? "🌙 深色" : "☀️ 浅色";
}
function toggleTheme() {
  const cur = localStorage.getItem("dsh_theme") === "light" ? "light" : "dark";
  try { localStorage.setItem("dsh_theme", cur === "light" ? "dark" : "light"); } catch (e) { }
  applyTheme();
}

/* ---------- 接线 ---------- */
$("loginPane").addEventListener("submit", onSubmitLogin);
$("regPane").addEventListener("submit", onSubmitReg);
$("regPass").addEventListener("input", function () { pwHint(); matchHint(); });
$("regName").addEventListener("input", pwHint);
$("regPass2").addEventListener("input", matchHint);
["loginPass", "regPass"].forEach(function (id) { $(id).addEventListener("keyup", capsCheck); });

applyTheme();
/* /register 预选注册页；已登录直接进看板（带 next 就回 next） */
switchTab(location.pathname === "/register" ? "reg" : "login");
(async () => {
  try {
    const r = await fetch("/api/auth/me");
    if (r.ok) {
      const j = await r.json();
      if (j && j.user) location.replace(j.user.mustChange ? "/storage_dashboard.html?pw=1" : nextUrl());
    }
  } catch (e) { }
})();
