/* 一次性：用当前 ctx 跑 LS.compute，看全量 turns 与 trim(…,20) 后各是多少（只读，不写盘） */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const LC = require(path.join(ROOT, "src", "core", "leftside_core.js"));
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const ctx = PC.buildCtx(DATA, {});
const out = LC.compute(ctx);
console.log("全量：turns=" + (out.turns || []).length + " turnsSelect=" + (out.turnsSelect || []).length +
  " pool=" + (out.pool || []).length + " rightSide=" + (out.rightSide || []).length);
const t = LC.trim(out, 20);
console.log("trim(…,20)：turns=" + (t.turns || []).length + "（turnsShown=" + t.turnsShown + " / turnsTotal=" + t.turnsTotal + "）" +
  " · turnsSelect=" + (t.turnsSelect || []).length + "（shown=" + t.turnsSelectShown + " / total=" + t.turnsSelectTotal + "）");
console.log("⇒ 包内 turns 被截到 " + (t.turns || []).length + "；leftside_watch.json 写的是全量 " + (out.turns || []).length);
