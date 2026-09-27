/* ========== 按用户隔离的配置命名空间 + 交易权限（科创板/北证） ==========
 * 1) 用户名在页面加载时**同步**读取 /api/auth/me（本页已被服务端鉴权守卫，未登录会 302 到 /login）。
 * 2) 配置键按用户名加前缀（dsh:<user>:<key>），同一浏览器切换账号后各有各的配置；
 *    设备级偏好（主题/高对比/字号）不隔离，仍走原始键。
 * 3) 交易权限 perm = {star:科创板, bj:北证}，默认科创板可见、北证不可见；不同用户各自开通。 */
"use strict";
let CUR_USER = null;
function setUser(n) { CUR_USER = (n || null); }
const DEVICE_KEYS = { "dsh_theme": 1, "dsh_hc": 1, "dsh_fs": 1 };
function ukey(k) { return (CUR_USER && !DEVICE_KEYS[k]) ? ("dsh:" + CUR_USER + ":" + k) : k; }
const RAW_LS = window.localStorage;
const LS = {
  getItem: function (k) { try { return RAW_LS.getItem(ukey(k)); } catch (e) { return null; } },
  setItem: function (k, v) { try { RAW_LS.setItem(ukey(k), v); } catch (e) {} },
  removeItem: function (k) { try { RAW_LS.removeItem(ukey(k)); } catch (e) {} }
};
try {
  const __x = new XMLHttpRequest();
  __x.open("GET", "/api/auth/me", false);
  __x.send();
  if (__x.status === 200) { try { const __j = JSON.parse(__x.responseText); if (__j && __j.user && __j.user.name) setUser(__j.user.name); } catch (e) {} }
} catch (e) { setUser(null); }

const PERM_DEFAULT = { star: true, bj: false };
let PERM = (function () {
  try {
    const v = JSON.parse(LS.getItem("dsh_perm") || "null");
    if (v && typeof v === "object") return { star: v.star !== false, bj: v.bj === true };
  } catch (e) {}
  return Object.assign({}, PERM_DEFAULT);
})();
function permAllows(board) { return (board === "star") ? !!PERM.star : (board === "bj") ? !!PERM.bj : true; }
const PRESETS_FULL = (function () { const o = {}; Object.keys(PRESETS).forEach(k => { o[k] = PRESETS[k].stocks.slice(); }); return o; })();
function applyPermFilter() {
  Object.keys(PRESETS).forEach(k => {
    PRESETS[k].stocks = (PRESETS_FULL[k] || PRESETS[k].stocks).filter(s => permAllows(s.board == null ? (typeof boardOf === "function" ? boardOf(s.code) : "main") : s.board));
  });
}
applyPermFilter();
