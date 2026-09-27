/* =============================================================================
 * ui_core.js — 看板前端基础工具（从 storage_dashboard.html 内联脚本拆出）
 *
 * 拆分原则（C 阶段）：
 *   · 用**经典 script**（不是 ES module）：HTML 里的 <script src> 顺序即执行顺序，
 *     内联段与拆分文件共享同一个顶层作用域，所以 `const fmt = ...` 在拆分文件里定义、
 *     在内联段里照样能用 —— 不必改动任何调用点。
 *   · 每个文件搬完必须同步 **4 处登记**：桌面 HTML 的 <script src>、sw.js 的 SHELL、
 *     server.js 的 STATIC_ALLOW、以及 test_dashboard.js 的 FRONTEND_JS（静态检查源）。
 *     漏一处的后果分别是：运行 404 / 离线不可用 / 服务器 404 / 检查悄悄失效。
 *   · 本文件只放**纯工具**：不依赖 DOM 结构、不依赖其它页面函数、无副作用。
 *
 * 目前内容：数值/文本格式化、HTML 转义、证券代码转换、统一 fetch 封装。
 * ==========================================================================*/
"use strict";

/* ========== 工具 ========== */
const fmt = (v, d=2, sign=false) => {
  if (v === null || v === undefined || isNaN(v)) return "—";
  const s = v.toFixed(d);
  return sign && v > 0 ? "+" + s : s;
};
const cls = v => v > 0.0001 ? "up" : (v < -0.0001 ? "down" : "flat");
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const marketOf = code => code.startsWith("6") ? "1." : "0.";
const emSecid = code => marketOf(code) + code;
const WATCH_KEY = "dsh_watch";

async function fetchJson(url, timeout=8000){
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}
