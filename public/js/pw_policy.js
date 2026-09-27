/* =============================================================================
 * pw_policy.js — 口令策略的**唯一前端实现**（判定方仍是服务端 auth_core.weakReason）
 *
 * 为什么单独一个文件：规则清单（COMMON_PASS）与判定逻辑原先只写在登录页 `auth_app.js` 里，
 * 于是"看板 → 改密"没有任何即时提示（只能等服务端回 400）。要给它加提示，最省事的做法是
 * **再抄一份**规则 —— 那就成了第三个漂移点（历史上 `NUM`/`SORT_KEY` 就是这么抄出 5 份并漂移的）。
 * 所以抽成这份共用文件：登录页 / 注册页 / 看板改密**共用同一个实现**。
 *
 * 分工：
 *   · 前端（本文件）：即时提示（边打字边告诉用户哪里不合格）；
 *   · 服务端（`src/server/auth_core.js` 的 `weakReason`）：**判定权** —— 注册/改密/管理员重置都再判一次，
 *     前端被绕过也不影响策略。
 *   `test/test_auth.js` 第 11 节用同一批口令向量对拍两处结论，任何一边改了没同步，套件当场红。
 *
 * ⚠ 这是**经典脚本**（非 module）：`PASS_MIN`/`PASS_MAX`/`COMMON_PASS` 是全局词法绑定，
 *   同一页面**不许**再声明同名标识符（会 SyntaxError 把整页脚本带崩）。
 * ==========================================================================*/
"use strict";
const PASS_MIN = 8;
const PASS_MAX = 64;
/* 与 src/server/auth_core.js 的 COMMON_PASS **逐字一致**（test/test_auth.js 会比对本行） */
const COMMON_PASS = ["12345678", "123456789", "1234567890", "123456789a", "password",
  "passw0rd", "password1", "admin123", "admin888", "administrator", "qwertyui", "qwerty123",
  "abc12345", "a1234567", "1qaz2wsx", "iloveyou", "woaini1314", "5201314520", "88888888", "66666666"];
/* 返回 null = 合格；否则返回给用户看的原因（与服务端同一套文案） */
function weakReason(pass, name) {
  const p = String(pass == null ? "" : pass);
  if (p.length < PASS_MIN) return "密码至少 " + PASS_MIN + " 位";
  if (p.length > PASS_MAX) return "密码最多 " + PASS_MAX + " 位";
  if (COMMON_PASS.indexOf(p.toLowerCase()) >= 0) return "这个密码太常见（易被撞库），请换一个";
  if (name && p.toLowerCase() === String(name).trim().toLowerCase()) return "密码不能与用户名相同";
  if (/^(.)\1+$/.test(p)) return "密码不能是同一个字符重复（如 aaaaaaaa）";
  if (/^\d+$/.test(p)) return "密码不能是纯数字，请混合字母或符号";
  return null;
}
