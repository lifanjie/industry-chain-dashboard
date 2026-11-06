/* 隔夜美股独立页 → 主看板的深链（2026-11-06）
 * 独立页的 A 股链接是 `/storage_dashboard.html?preset=<链>&q=<代码>`；
 * 这里在 load 后切链并把代码填进搜索框。单独一份，避免 dashboard_app.js 继续变长（长度棘轮）。
 * 只用全局 `PRESETS` / `setPreset` / `#search`；任一不存在都静默跳过（不阻塞主看板）。
 */
(function () {
  "use strict";
  function apply() {
    try {
      var q = new URLSearchParams(location.search);
      var p = q.get("preset");
      if (p && typeof PRESETS !== "undefined" && PRESETS[p] && typeof setPreset === "function") setPreset(p);
      var code = q.get("q");
      if (!code) return;
      var si = document.getElementById("search");
      if (!si) return;
      si.value = code;
      si.dispatchEvent(new Event("input", { bubbles: true }));
    } catch (e) { }
  }
  if (document.readyState === "complete") setTimeout(apply, 0);
  else window.addEventListener("load", apply);
})();
