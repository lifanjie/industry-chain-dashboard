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
/* ★ 2026-10-09：段筛选的**合法性判据**（唯一实现）。`render_table.applyUI` 用它校验按链持久化的旧值 ——
 *   实测真数据根：`storage` 链的 `dsh_ui_storage` 里带着 `filter:"AI应用/云软件"`（那是 `ai` 链的环节）
 *   ⇒ `buildRows()` 0 行、**表格整片空白**，空表文案还误导说"可在自选编辑中添加"。不合法一律退回"全部"。 */
function filterOK(f, okSegs){ return (f && okSegs.indexOf(f) >= 0) ? f : "全部"; }

/* 量比（当日量 ÷ 前 5 日均量）的**共享实现**。三个消费方（主表量比列 / 个人习惯复合排序 / 信号上下文）
 * 都要它，各写一份必然漂（`picks_engine` ③量比曾踩过"同一根 K 线被算两遍 ⇒ 量比恒≈1"）。
 * 返回 `{tv, prev, rec}`：tv=当日量（null=判不了）、prev=前 5 个量、rec=实时量是否被采纳。 */
function volUpToDate(bars, meta, code, livePrice, liveVol) {
  const b = bars ? bars[code] : null;
  if (!b || !Array.isArray(b.c) || !b.c.length) return null;
  const n = b.v ? b.v.length : 0;
  const p = parseFloat(livePrice), v = parseFloat(liveVol);
  /* 序列末根是不是"今天"：**不比较日期**（`ld`/`meta.last` 只是辅助）—— 与 `AAlerts.prevAvgVol` 同源，
   * 报价变了且拿到实时量 = 新的一根（此时均量要用**含今天**的那 5 根的前 5 根）。 */
  const liveNew = n > 0 && !isNaN(p) && p > 0 && p !== b.c[b.c.length - 1] && !isNaN(v) && v > 0;
  const tail = liveNew ? b.v : b.v.slice(0, -1);              /* 已有今天 ⇒ 末根就是今天，均量取它前面 5 根 */
  return { tv: liveNew ? v : (n ? b.v[n - 1] : null), prev: tail.slice(-5), rec: !!liveNew };
}
/* 量比 = 上面那两个数的商（前 5 日均量样本 <3 时判不了 ⇒ null，**不猜**） */
function volRatioOf(bars, meta, code, livePrice, liveVol) {
  const r = volUpToDate(bars, meta, code, livePrice, liveVol);
  if (!r || !(r.prev.length >= 3) || !(r.tv > 0)) return null;
  const avg = r.prev.reduce((a, x) => a + x, 0) / r.prev.length;
  return avg > 0 ? r.tv / avg : null;
}

async function fetchJson(url, timeout=8000){
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}
