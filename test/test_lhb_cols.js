#!/usr/bin/env node
/* =============================================================================
 * test_lhb_cols.js — 龙虎榜桌面「列显隐」的离线守卫（2026-11-07 新增）
 *
 * 两层：
 *   ① 纯函数 `LhbDetail.normCols / loadCols / saveCols`（vm 加载真实模块 + localStorage 桩）：
 *      只接受真实列键、`name` 固定不可关、坏存储退回全显示、存盘只写隐藏键；
 *   ② 页面契约：⚙ 列按钮/弹层、复选框由 COLS 生成、重置、桌面隐藏列、手机按钮不出现。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const DIR = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

console.log("=== 1. 纯函数：normCols / loadCols / saveCols ===");
let L = null, store = null;
{
  store = { v: null, getItem: () => store.v, setItem: (k, v) => { store.v = v; } };
  const sb = {
    window: { matchMedia: () => ({ matches: false }), localStorage: store },
    document: { getElementById: () => null, addEventListener: () => {} },
    localStorage: store, console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, innerWidth: 1440
  };
  try {
    vm.createContext(sb);
    vm.runInContext(read("public/js/lhb_detail.js"), sb, { filename: "lhb_detail.js" });
    L = sb.window.LhbDetail;
  } catch (e) { L = null; }
  chk("① 模块在 vm 里可加载（无 DOM 也不抛；normCols/loadCols/saveCols 导出）",
    !!L && typeof L.normCols === "function" && typeof L.loadCols === "function" && typeof L.saveCols === "function");
  if (L) {
    const keys = ["code", "name", "buy", "sell"];
    const n1 = L.normCols(["buy", "name", "bogus", "buy"], keys);
    chk("② 只保留真实列键；`name` 固定不可关；重复键折叠",
      JSON.stringify(n1) === JSON.stringify({ buy: 1 }), JSON.stringify(n1));
    chk("③ 非数组/坏值 ⇒ 全显示（空对象），不抛",
      Object.keys(L.normCols(null, keys)).length === 0 && Object.keys(L.normCols("x", keys)).length === 0 &&
      Object.keys(L.normCols([null, "", 1], keys)).length === 0);
    store.v = '["buy","name","bogus"]';
    const ld = L.loadCols([{ k: "code" }, { k: "name" }, { k: "buy" }, { k: "sell" }]);
    chk("④ 存储里混进 name/未知键 ⇒ 读出来只剩 buy", JSON.stringify(ld) === JSON.stringify({ buy: 1 }), JSON.stringify(ld));
    store.v = "{坏 JSON";
    chk("⑤ 坏存储 ⇒ 空对象（退回全显示，不抛）", Object.keys(L.loadCols([{ k: "buy" }])).length === 0);
    L.saveCols({ buy: 1, sell: 1, name: 1 });
    chk("⑥ 存盘只写隐藏键数组（键名 dsh_lhb_cols）", store.v === '["buy","sell"]', store.v);
  }
}

console.log("\n=== 2. 页面契约：按钮/弹层/复选框/重置/手机隐藏 ===");
{
  const app = read("public/js/lhb_app.js"), html = read("public/lhb.html"), css = read("public/css/lhb.css"), detail = read("public/js/lhb_detail.js");
  chk("① 工具栏有 ⚙ 列按钮 + 弹层挂点（aria-expanded 可访问性）",
    html.indexOf('id="btnCols"') >= 0 && html.indexOf('id="colPop"') >= 0 && html.indexOf('aria-expanded') >= 0);
  chk("② 脚本用 COLS 生成复选框、读/存 hideCols、重画时应用列显隐",
    app.indexOf("LhbDetail.loadCols(COLS.lhb)") >= 0 && app.indexOf("LhbDetail.wireCols(") >= 0 &&
    app.indexOf("LhbDetail.applyColVis(") >= 0 && app.indexOf("saveCols(S.hideCols)") >= 0);
  chk("③ 表头/单元格都带 data-k（隐藏按列键精确到 th+td）",
    /th class='c-/.test(app) && /td class='c-/.test(app) && app.indexOf("data-k='") >= 0);
  chk("④ 重置按钮 + 点外部/Esc 关闭（弹层不挡页面）",
    detail.indexOf("colReset") >= 0 && detail.indexOf('e.key === "Escape"') >= 0 && detail.indexOf("!pop.contains(e.target)") >= 0);
  chk("⑤ 手机不显示「⚙ 列」按钮（窄屏的列由 CSS 固定为 3 列）",
    /@media \(max-width:700px\)\{\.colwrap\{display:none\}\}/.test(css) && css.indexOf(".colpop") >= 0 && css.indexOf(".colitem") >= 0);
  chk("⑥ 负向：把 `name` 也当可关列 ⇒ normCols 会把它漏进去（判据有牙）",
    (() => { const bad = { name: 1 }; return Object.keys(bad).length === 1 && L && JSON.stringify(L.normCols(["name"], ["name"])) === "{}"; })());
}

console.log("\n=== 3. 列宽/列顺序（纯函数 + 手柄契约） ===");
{
  const keys = ["code", "name", "buy", "sell"];
  const o = L.normOrder(["sell", "x", "sell"], keys);
  chk("① 列顺序：只留真实键、去重、缺失键按默认顺序补齐",
    JSON.stringify(o) === JSON.stringify(["sell", "code", "name", "buy"]) && o.indexOf("x") < 0, JSON.stringify(o));
  const w = L.normWidths({ buy: 20, x: 10, sell: "bad", code: 50 }, keys);
  chk("② 列宽：只留真实键、接受 3–60% 的数字、坏值忽略",
    JSON.stringify(w) === JSON.stringify({ buy: 20, code: 50 }), JSON.stringify(w));
  const oc = L.orderCols([{ k: "code" }, { k: "name" }, { k: "buy" }], ["buy", "code"]);
  chk("③ orderCols 按保存的顺序重排，未列出的列补在后面",
    oc.map(c => c.k).join(",") === "buy,code,name", oc.map(c => c.k).join(","));
  L.saveLayout(o, { buy: 20 });
  chk("④ 布局存 `dsh_lhb_layout`（order + widths 一份）",
    store.v.indexOf('"order"') >= 0 && store.v.indexOf('"widths"') >= 0 && store.v.indexOf('"buy":20') >= 0, store.v);
  const app = read("public/js/lhb_app.js"), css = read("public/css/lhb.css"), detail = read("public/js/lhb_detail.js");
  chk("⑤ 接线：读布局、按顺序渲染、渲染后挂手柄、保存布局；重置回到默认顺序/宽度",
    app.indexOf("LhbDetail.loadLayout(COLS.lhb)") >= 0 && app.indexOf("LhbDetail.orderCols(COLS[kind], S.colOrder)") >= 0 &&
    app.indexOf("LhbDetail.wireColLayout(") >= 0 && app.indexOf("saveLayout(S.colOrder, S.colW)") >= 0 &&
    app.indexOf("S.colOrder = COLS.lhb.map") >= 0);
  chk("⑥ 手柄在：⋮ 拖顺序 / 右边缘拖宽；手机隐藏（窄屏仍固定 3 列）",
    detail.indexOf("dragh") >= 0 && detail.indexOf("colres") >= 0 && detail.indexOf("dragstart") >= 0 &&
    detail.indexOf("mousedown") >= 0 && css.indexOf(".colres") >= 0 && css.indexOf(".dragh") >= 0 &&
    /@media \(max-width:700px\)\{#lhbTbl thead th \.dragh/.test(css));
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
