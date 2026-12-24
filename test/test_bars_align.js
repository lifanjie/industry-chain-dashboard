/* test_bars_align.js — 离线单元测试：bars_fetch.alignToCalendar（R75；与 acadlong builder R74 同日历对齐口径） */
"use strict";

const path = require("path");
const BF = require(path.join(__dirname, "..", "src", "fetch", "bars_fetch.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) { if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); } }

const cal = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08"];
/* 按 rows（[{d,c,v,o,h,l}] 升序）构造 pack() 形状：数组长度 n=cal.length，不足前向补 null/0 */
function packed(rows, n) {
  const pad = Math.max(0, n - rows.length);
  const col = (k, dflt) => new Array(pad).fill(dflt).concat(rows.map((r) => r[k] == null ? dflt : r[k]));
  return { c: col("c", null), v: col("v", 0), o: col("o", null), h: col("h", null), l: col("l", null), y0: null, last: rows.length ? rows[rows.length - 1].d : null, _d: rows.map((r) => r.d) };
}
const row = (d, c, v) => ({ d, c, v, o: c - 0.5, h: c + 1, l: c - 1 });

const A = packed(cal.map((d, i) => row(d, 10 + i, 100 + i)), 6);                                  // 全交易日
const B = packed([row(cal[0], 10, 1), row(cal[3], 40, 4), row(cal[4], 50, 5), row(cal[5], 60, 6)], 6); // 停牌 cal[1], cal[2]
const C = packed([row(cal[4], 500, 50), row(cal[5], 600, 60)], 6);                                // 新股（不足 n，前向补）
const D = { c: [1, 2, 3, 4, 5, 6], v: [1, 1, 1, 1, 1, 1], o: [0, 0, 0, 0, 0, 0], h: [0, 0, 0, 0, 0, 0], l: [0, 0, 0, 0, 0, 0], y0: 1, last: cal[5] }; // 旧缓存（无 _d）
const E = packed([row("2026-11-27", 1, 1)].concat(cal.slice(0, 5).map((d, i) => row(d, 20 + i, 200 + i))), 6); // 含窗口外老行（pack 取最后 6 行：老行 + cal[0..4]）
const result = { A, B, C, D, E };
const r = BF.alignToCalendar(result, ["A", "B", "C", "D", "E"], cal);

console.log("\n=== 1. 计数 ===");
chk("aligned=4（A/B/C/E 有 _d），unaligned=1（D 无 _d）", r.aligned === 4 && r.unaligned === 1, JSON.stringify(r));

console.log("\n=== 2. 全交易日股票 A：值不变 ===");
chk("A c=[10..15]，v=[100..105]，o/h/l 同步", JSON.stringify(A.c) === JSON.stringify([10, 11, 12, 13, 14, 15]) && JSON.stringify(A.v) === JSON.stringify([100, 101, 102, 103, 104, 105]) && A.o[2] === 11.5 && A.h[2] === 13 && A.l[2] === 11);

console.log("\n=== 3. 停牌股 B（缺 cal[1]、cal[2]）：日历对齐 → 缺口 null/0，后面的行不再前移 ===");
chk("B c=[10,null,null,40,50,60]", JSON.stringify(B.c) === JSON.stringify([10, null, null, 40, 50, 60]), JSON.stringify(B.c));
chk("B v=[1,0,0,4,5,6]；o/h/l 缺口为 null、非缺口为原值", JSON.stringify(B.v) === JSON.stringify([1, 0, 0, 4, 5, 6]) && B.o[1] === null && B.o[2] === null && B.o[3] === 39.5 && B.h[5] === 61 && B.l[4] === 49);
chk("B 的 last / _d 不变（仍记录原始末行日期）", B.last === cal[5] && B._d.join(",") === [cal[0], cal[3], cal[4], cal[5]].join(","));

console.log("\n=== 4. 新股 C（只有 cal[4], cal[5] 两行，pack 已前向补 4 位）：映射正确，前 4 位仍为 null/0 ===");
chk("C c=[null,null,null,null,500,600]，v=[0,0,0,0,50,60]", JSON.stringify(C.c) === JSON.stringify([null, null, null, null, 500, 600]) && JSON.stringify(C.v) === JSON.stringify([0, 0, 0, 0, 50, 60]), JSON.stringify(C.c));

console.log("\n=== 5. 旧缓存 D（无 _d）：保持原样（不伪造日期） ===");
chk("D 数组不变且对象未被替换", JSON.stringify(D.c) === JSON.stringify([1, 2, 3, 4, 5, 6]) && D._d === undefined && JSON.stringify(D.o) === JSON.stringify([0, 0, 0, 0, 0, 0]));

console.log("\n=== 6. 窗口外老行 E：忽略 11-27，只取窗口内日期落位 ===");
chk("E c=[20,21,22,23,24,null]（cal[0..4] 为 20..24，cal[5]=08 无行）", JSON.stringify(E.c) === JSON.stringify([20, 21, 22, 23, 24, null]), JSON.stringify(E.c));

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项（通过 " + pass + " 项）" : "✓ 全部通过（" + pass + " 项）"));
process.exit(fail ? 1 : 0);
