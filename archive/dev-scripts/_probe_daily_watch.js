/* 一次性：用真源码验证"每日批次链跨天重置自选"（零网络、零浏览器）
 * 手法：从 dashboard_app.js 抽出 loadWatch，配 mock LS / PRESETS / state 跑三组场景。
 */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const DASH = fs.readFileSync(path.join(ROOT, "public", "js", "dashboard_app.js"), "utf8");
const m = /function loadWatch\(\)\{[\s\S]*?\n\}/.exec(DASH);
if (!m) { console.error("没抽到 loadWatch（判据要跟着改）"); process.exit(2); }
console.log("抽出 loadWatch：" + m[0].length + " 字符");

/* 真 presets：把 monitor 链改成"昨天构建"来模拟跨天 */
const sb0 = {}; vm.createContext(sb0);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8") + "; this.P = PRESETS;", sb0);
const P = sb0.P;
const today = (() => { const d = new Date(); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0"); })();
const monCodes = P.monitor.stocks.map(s => s.code);

function run(cfg) {
  const store = Object.assign({}, cfg.ls || {});
  const box = {
    PRESETS: P, state: { preset: cfg.preset },
    curPreset: () => P[cfg.preset],
    LS: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    Date: Date
  };
  vm.createContext(box);
  vm.runInContext(m[0] + "; this.__w = loadWatch;", box);
  return box.__w();
}
/* 场景①：monitor 链**今天**构建 + 自选是"昨天那批"（只与今天交集很小） */
const oldSel = JSON.stringify(monCodes.slice(0, 5).concat(["600000", "000001"]));
const a = run({ preset: "monitor", ls: { "dsh_watch_monitor": oldSel } });
console.log("① monitor 今天构建 + 昨天自选 ⇒ 返回 " + a.length + " 只（当天应尊重用户自选：5 只 + 2 只不在池里的被剔 ⇒ 5）");
/* 场景②：monitor 链**昨天**构建（builtAt 改成昨天）+ 昨天自选 ⇒ 应重置为当日默认 */
P.monitor.builtAt = "20261008";
const b = run({ preset: "monitor", ls: { "dsh_watch_monitor": oldSel } });
console.log("② monitor 昨天构建 + 昨天自选 ⇒ 返回 " + b.length + " 只（应重置为默认 " + monCodes.length + "）");
P.monitor.builtAt = today;
/* 场景③：普通链（无 builtAt）不受影响：自选原样保留 */
const c = run({ preset: "storage", ls: { "dsh_watch_storage": JSON.stringify(P.storage.stocks.slice(0, 7).map(s => s.code)) } });
console.log("③ 普通链 storage 自选 7 只 ⇒ 返回 " + c.length + " 只（应仍是 7，不受影响）");
/* 场景④：monitor 今天构建 + 自选就是今天默认 ⇒ 原样返回 */
const d = run({ preset: "monitor", ls: { "dsh_watch_monitor": JSON.stringify(monCodes.slice(0, 9)) } });
console.log("④ monitor 今天构建 + 自选 9 只 ⇒ 返回 " + d.length + " 只（应仍是 9：当天尊重用户自选）");
console.log("\n判据：" + ((a.length === 5) && (b.length === monCodes.length) && (c.length === 7) && (d.length === 9) ? "✓ 全对" : "✗ 有不对的"));
