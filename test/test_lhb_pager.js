#!/usr/bin/env node
/* =============================================================================
 * test_lhb_pager.js — 龙虎榜手机分页的离线守卫（2026-11-07 新增）
 *
 * 覆盖两层：
 *   ① 纯函数 `LhbDetail.pageWindow / sliceRows`（vm 里加载真实前端模块，不复制实现）：
 *     夹页、最后一页余数、空表、手机/桌面两种切片；
 *   ② 页面契约：分页条挂载点、上一页/下一页接线、10 行/页、手机不再用 70vh 嵌套滚动。
 * 判据：`node test/test_lhb_pager.js`（<1s，零网络、零浏览器）。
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

console.log("=== 1. 纯函数：pageWindow / sliceRows（加载真实前端模块）===");
let L = null;
{
  const sb = {
    window: { matchMedia: () => ({ matches: true }) },
    document: { getElementById: () => null, addEventListener: () => {} },
    console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, innerWidth: 390
  };
  try {
    vm.createContext(sb);
    vm.runInContext(read("public/js/lhb_detail.js"), sb, { filename: "lhb_detail.js" });
    L = sb.window.LhbDetail;
  } catch (e) { L = null; }
  chk("① 模块在 vm 里可加载（无 DOM 也不抛；pageWindow/sliceRows 导出）",
    !!L && typeof L.pageWindow === "function" && typeof L.sliceRows === "function");
  if (L) {
    const a = L.pageWindow(63, 1, 10);
    chk("② 63 只 / 10 行一页 ⇒ 7 页；第 1 页取 [0,10)", a.pages === 7 && a.page === 1 && a.from === 0 && a.to === 10,
      JSON.stringify(a));
    const z = L.pageWindow(63, 7, 10);
    chk("③ 最后一页取余数 [60,63)（63 % 10 = 3）", z.page === 7 && z.from === 60 && z.to === 63, JSON.stringify(z));
    chk("④ 页码越界夹取：99 ⇒ 7、-3 ⇒ 1（不返回空页、不返回第 0 页）",
      L.pageWindow(63, 99, 10).page === 7 && L.pageWindow(63, -3, 10).page === 1);
    chk("⑤ 空表也有一页：[0,0)，不是 0 页（否则翻页条会显示 1/0）",
      L.pageWindow(0, 1, 10).pages === 1 && L.pageWindow(0, 1, 10).from === 0 && L.pageWindow(0, 1, 10).to === 0);
    const m = L.sliceRows(Array.from({ length: 63 }, (_, i) => i), 2, 10);
    chk("⑥ 手机切片：第 2 页 10 行（下标 10..19）", m.mobile === true && m.rows.length === 10 && m.rows[0] === 10 && m.rows[9] === 19);
    const d = (() => {
      const sb2 = {
        window: { matchMedia: () => ({ matches: false }) },
        document: { getElementById: () => null, addEventListener: () => {} },
        console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, innerWidth: 1440
      };
      vm.createContext(sb2);
      vm.runInContext(read("public/js/lhb_detail.js"), sb2, { filename: "lhb_detail.js" });
      return sb2.window.LhbDetail.sliceRows(Array.from({ length: 63 }, (_, i) => i), 3, 10);
    })();
    chk("⑦ 桌面（>700px）不分页：一次返回 63 行、page=1（与改前行为一致）",
      d.mobile === false && d.rows.length === 63 && d.page === 1);
  }
}

console.log("\n=== 2. 页面契约：分页条 / 接线 / 不再 70vh ===");
{
  const app = read("public/js/lhb_app.js"), html = read("public/lhb.html"), css = read("public/css/lhb.css");
  chk("① 页面有分页条三件：lhbPager / lhbPrev / lhbNext / lhbPageInfo",
    ["lhbPager", "lhbPrev", "lhbNext", "lhbPageInfo"].every(id => html.indexOf('id="' + id + '"') >= 0));
  chk("② 脚本 10 行/页，且 renderAll 真的把切片交给表格、把总数交给分页条",
    /pageSize:\s*10/.test(app) && app.indexOf("LhbDetail.sliceRows(lhb") >= 0 &&
    app.indexOf("LhbDetail.fillPager(") >= 0 && app.indexOf("lhb.length, S.page, S.pageSize") >= 0);
  chk("③ 上一页/下一页接线 + resize 重画（手机↔桌面切换后夹页）",
    app.indexOf('["lhbPrev", -1]') >= 0 && app.indexOf('["lhbNext", 1]') >= 0 &&
    app.indexOf("LhbDetail.onResize(renderAll)") >= 0);
  chk("④ 搜索/筛选/点表头排序都会回到第 1 页（避免停在旧页看空表）",
    /S\.q = e\.target\.value\.trim\(\); S\.page = 1;/.test(app) &&
    /S\.flt = .*?S\.page = 1;/.test(app) && /S\.page = 1; renderAll\(\);/.test(app));
  chk("⑤ 手机上表不再用 70vh 嵌套滚动（改为自然高度 + 分页条）",
    css.indexOf("70vh") < 0 && /#lhbTblWrap\{max-height:none\}/.test(css) &&
    css.indexOf(".pager") >= 0 && css.indexOf(".pager[hidden]") >= 0);
  chk("⑥ 负向：把 max-height 改回 70vh ⇒ ⑤ 判负（判据有牙）",
    /70vh/.test(css.replace("#lhbTblWrap{max-height:none}", "#lhbTblWrap{max-height:70vh}")));
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
