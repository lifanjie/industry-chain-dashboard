"use strict";
/* test_ai_vol_weight.js — ai_vol_weight.js 的专项测试（volWeight 逆波动率权重） */
let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => { if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); } else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };

const VW = require("../src/server/ai_vol_weight.js");

chk("invVolOf 导出且为函数", typeof VW.invVolOf === "function");
chk("enrichBulkRows 导出且为函数", typeof VW.enrichBulkRows === "function");
chk("enrichSignalsList 导出且为函数", typeof VW.enrichSignalsList === "function");
chk("MARKER_COLUMN 键为 volWeight", VW.MARKER_COLUMN && VW.MARKER_COLUMN.key === "volWeight");

const synthBars = { "TEST": { c: Array.from({length:30}, (_,i) => 100 + i*0.5) } };
const w = VW.invVolOf(synthBars, "TEST");
chk("invVolOf 对合成数据返回正数", w != null && w > 0, String(w));
chk("invVolOf 对缺失代码返回 null", VW.invVolOf(synthBars, "MISSING") === null);

const rows = [{code:"TEST"},{code:"MISSING"}];
VW.enrichBulkRows(rows, {bars:synthBars});
chk("enrichBulkRows 给有效代码补 volWeight", rows[0].volWeight === w);
chk("enrichBulkRows 给无效代码补 null", rows[1].volWeight === null);

const list = [{code:"TEST"},{code:"MISSING"}];
const enriched = VW.enrichSignalsList(list, {bars:synthBars});
chk("enrichSignalsList 不改原数组", list[0].volWeight === undefined);
chk("enrichSignalsList 给有效代码补 volWeight", enriched[0].volWeight === w);

/* crowdAdj */
chk("crowdAdjOf 导出且为函数", typeof VW.crowdAdjOf === "function");
chk("crowdAdjOf w=95 → 0.7", VW.crowdAdjOf({C:{w:95}}, "C") === 0.7);
chk("crowdAdjOf w=80 → 1.0", VW.crowdAdjOf({C:{w:80}}, "C") === 1.0);
chk("crowdAdjOf null per → 1.0", VW.crowdAdjOf(null, "C") === 1.0);
chk("CROWD_COLUMN 键为 crowdAdj", VW.CROWD_COLUMN && VW.CROWD_COLUMN.key === "crowdAdj");

console.log("\n" + "=".repeat(40));
if (fail === 0) console.log("✓ 通过 " + pass + " 项（全部通过）");
else { console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项"); failures.forEach(f => console.log("   · " + f)); }
process.exit(fail === 0 ? 0 : 1);
