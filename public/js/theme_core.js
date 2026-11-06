/* theme_core.js — **主题（浅色/深色）的唯一实现**（2026-11-07）
 *
 * 为什么单独一份：此前 5 个页面各自写了一遍 read/apply/toggle（dashboard / mobile / auth /
 * lhb / us），键名、默认值、按钮文案各写各的 —— lhb 曾经用的是 `dsh_lhb_theme`，于是
 * "在龙虎榜切浅色不会带到看板"。现在键只有一个 `dsh_theme`（设备级），旧键只做一次性迁移。
 *
 * 约定（消费方只需要这三条）：
 *   ① 页面在**自己的脚本之前**加载本文件 —— 它会立即 `apply(read())`，首屏就是正确主题；
 *   ② 切换用 `Theme.toggle()`（写回 localStorage，返回新值）；
 *   ③ 页面只负责**自己的按钮文案/图标**，不要再读写 localStorage、也不要再拼 data-theme。
 *
 * 不碰 data/、不依赖任何别的模块；隐私模式下 localStorage 抛错时一律按深色处理。
 */
(function (g) {
  "use strict";
  var KEY = "dsh_theme", LEGACY = "dsh_lhb_theme";
  /** 读当前主题；旧键存在时**迁移并删除**（不留两份状态），返回 "light" | "dark"。 */
  function read() {
    try {
      var t = localStorage.getItem(KEY);
      if (!t) {
        var old = localStorage.getItem(LEGACY);
        if (old) { t = old; localStorage.setItem(KEY, old); localStorage.removeItem(LEGACY); }
      }
      return t === "light" ? "light" : "dark";
    } catch (e) { return "dark"; }
  }
  /** 只改 DOM 属性（深色 = 去掉属性，与既有页面一致）；不写存储。 */
  function apply(t) {
    if (t === "light") document.documentElement.setAttribute("data-theme", "light");
    else document.documentElement.removeAttribute("data-theme");
  }
  /** 应用 + 写回；返回规范化后的值。 */
  function set(t) {
    t = t === "light" ? "light" : "dark";
    apply(t);
    try { localStorage.setItem(KEY, t); } catch (e) { /* 隐私模式 */ }
    return t;
  }
  /** 在"当前 DOM 状态"上翻转（不看存储：存储可能被别的标签页改过）。 */
  function toggle() {
    return set(document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light");
  }
  g.Theme = { KEY: KEY, LEGACY: LEGACY, read: read, apply: apply, set: set, toggle: toggle };
  apply(read());
})(typeof window !== "undefined" ? window : this);
