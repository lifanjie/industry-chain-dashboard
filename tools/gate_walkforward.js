/* =============================================================================
 * gate_walkforward.js — 「闸门待裁决项」的**按 frozenAt 切片的复核**（只读）
 *
 * 为什么需要它：`gate_candidates.js` 的 `SIDE_GATES` 冻结了判据与冻结日，但**没有复核器** ——
 *   直接重跑 `_rsp_study.js` 会把**训练段**混进来，"新样本"就名不副实（那正是 `verifyGap` 点名的缺口）。
 *   本脚本把两件事接起来：给**同一个**事件研究加 `--from=<frozenAt>` 切片（N334），
 *   再在这儿套上**冻结的判据** ⇒ 待裁决项终于有了可执行的解冻路径。
 *
 * ⚠ 口径：**不重写事件研究**。统计（净超额 / 非重叠 t / 两半段 / 窗口）全部来自
 *   `_rsp_study.js`（同一份实现、同一套冷却与池内超额口径），本脚本只做两件事：
 *   ① 传 `--from`；② 套判据。切片只切**样本**，特征窗口仍用完整历史 ⇒ 与全窗口跑的每一天逐位相同。
 *
 * 判据（= `SIDE_GATES[].criteria`，冻结于 `frozenAt`，**不许事后调**）：
 *   净超额 > 0 ∧ 非重叠窗口 ≥ 12 ∧ 两半段同为正 ∧ 非重叠 |t| ≥ 2
 *   （右侧那条另加：**两段面板方向一致**）
 *
 * 面板：生产（本机数据根）＋**冻结长历史**（`backups/longhist/data`，缺失则跳过并点名）。
 *
 * 用法：
 *   node --max-old-space-size=4096 tools/gate_walkforward.js
 *   node --max-old-space-size=4096 tools/gate_walkforward.js --json
 * ==========================================================================*/
"use strict";
const KNOWN = ["--json", "--frozen-at", "--help", "-h"];
const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node --max-old-space-size=4096 tools/gate_walkforward.js [--json] [--frozen-at=YYYY-MM-DD]");
if (_g.exit !== null) process.exit(_g.exit);

const fs = require("fs"), path = require("path"), os = require("os");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const AS_JSON = process.argv.indexOf("--json") >= 0;
const GC = require(path.join(ROOT, "src", "core", "gate_candidates.js"));
const PRO = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG.PROMOTION;
/* ★ `--frozen-at=` **只给自检用**（证明本脚本不是"永远待样本"的空转）：正式复核一律用登记里的冻结日。
 *   覆盖时会**大声打印**用的是哪天，免得有人拿它挑一个好看的切分点。 */
const OVERRIDE = (function () {
  const i = process.argv.indexOf("--frozen-at");
  if (i >= 0 && process.argv[i + 1]) return String(process.argv[i + 1]).slice(0, 10);
  const eq = process.argv.filter(a => a.indexOf("--frozen-at=") === 0)[0];
  return eq ? eq.slice(12, 22) : null;
})();
const FROZEN = OVERRIDE || GC.FROZEN_AT;
const STUDY = path.join(ROOT, "tools", "dev", "_rsp_study.js");
const LONG = path.join(ROOT, "backups", "longhist", "data");

/* 待裁决项 → 事件研究里的规则 key（`_rsp_study.js` 的 RULES） */
const RULE_OF = { left: "lsTurn", right: "rsp10" };
/* 每一项要看的"允许集合"：现状档 + 候选新增档（右项目前没有可执行候选 ⇒ 只看现状档） */
const WATCH = {
  lsGateShortVolume: { keep: "放量", add: "缩量" },
  rsGateLongOverridesVolume: { keep: "放量", add: null }
};

function runStudy(env, from) {
  const outFile = path.join(os.tmpdir(), "_gate_wf_study.txt");
  const out = execFileSync(process.execPath, ["--max-old-space-size=4096", STUDY, "--from=" + from, "--json", "--code=000001"], {
    cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26, env: Object.assign({}, process.env, env, { SEL_OUT: outFile })
  });
  const line = out.split("\n").filter(l => l.indexOf("__RSP_JSON__") === 0)[0];
  if (!line) throw new Error("事件研究没有吐出 __RSP_JSON__（是不是 `_rsp_study.js` 的 --json 面被改掉了？）");
  return JSON.parse(line.slice("__RSP_JSON__".length));
}

const panels = [{ key: "生产", env: {}, note: "本机数据根" }];
if (fs.existsSync(LONG)) panels.push({ key: "冻结长历史", env: { DSH_DATA_DIR: LONG }, note: LONG });
else panels.push({ key: "冻结长历史", env: null, note: "**缺失**（" + LONG + "）⇒ 该项的「两段方向一致」判不了" });

const rows = {};            /* rows[side][panel] = { state: cell } */
const meta = { frozenAt: FROZEN, override: OVERRIDE || null, panels: panels.map(p => p.key), rule: {}, skipped: [] };

for (const g of GC.SIDE_GATES) {
  const rule = RULE_OF[g.side];
  rows[g.key] = {};
  meta.rule[g.key] = rule;
  for (const p of panels) {
    if (!p.env) { rows[g.key][p.key] = null; meta.skipped.push(g.key + " / " + p.key); continue; }
    const data = runStudy(p.env, FROZEN);
    const r = (data.rules || []).filter(x => x.rule === rule)[0];
    /* 新样本天数 = 研究里"事件窗口"覆盖的交易日数（切片后的样本规模） */
    rows[g.key][p.key] = { sampleDays: r ? r.sampleDays : null, daysByState: r ? r.daysByState : {},
      byState: r ? r.byState : {} };
  }
}

const pass = c => c && c.net != null && c.net > 0 && c.nIndep >= PRO.minWindows &&
  c.h1 != null && c.h2 != null && c.h1 > 0 && c.h2 > 0 && c.tIndep != null && Math.abs(c.tIndep) >= PRO.minTIndep;
const cellTxt = c => !c ? "—" : ["净 " + (c.net == null ? "—" : c.net + "%"), "窗口 " + (c.nIndep == null ? "—" : c.nIndep),
  "两半 " + (c.h1 == null ? "—" : c.h1) + "/" + (c.h2 == null ? "—" : c.h2), "非重叠t " + (c.tIndep == null ? "—" : c.tIndep)].join(" · ");

const verdicts = {};
GC.SIDE_GATES.forEach(g => {
  const W = WATCH[g.key] || { keep: "放量", add: null };
  const per = {};
  Object.keys(rows[g.key]).forEach(pk => {
    const P = rows[g.key][pk];
    per[pk] = !P ? null : {
      sampleDays: P.sampleDays,
      keep: P.byState[W.keep] || null,
      add: W.add ? (P.byState[W.add] || null) : null,
      keepOk: pass(P.byState[W.keep]),
      addOk: W.add ? pass(P.byState[W.add]) : null
    };
  });
  const have = Object.keys(per).filter(k => per[k]);
  const enough = have.length > 0 && have.every(k => per[k].keep && per[k].keep.nIndep >= PRO.minWindows);
  let v;
  if (!enough) v = "**待样本**（" + (have.length ? Math.max.apply(null, have.map(k => per[k].keep ? per[k].keep.nIndep : 0)) : 0) +
    " 个非重叠窗口 < " + PRO.minWindows + " ⇒ 判不了；按 5 日口径还差约 " +
    Math.max(0, PRO.minWindows * 5 - (have.length ? Math.max.apply(null, have.map(k => per[k].keep ? per[k].keep.nIndep : 0)) * 5 : 0)) + " 个交易日）";
  else if (g.key === "lsGateShortVolume") v = (per[have[0]].addOk && per[have[0]].keepOk) ? "**可解冻**（缩量与放量在新样本上都过四关）⇒ 仍需人工提交" : "**不解冻**（新样本上缩量或放量未过四关）";
  else {
    const ok = per["生产"] && per["冻结长历史"] &&
      per["生产"].keep && per["冻结长历史"].keep &&
      Math.sign(per["生产"].keep.net) === Math.sign(per["冻结长历史"].keep.net) &&
      per["生产"].keepOk && per["冻结长历史"].keepOk;
    v = ok ? "**可解冻**（两段面板方向一致且放量档都过四关）⇒ 仍需人工提交" : "**不解冻**（两段面板方向仍不一致，或放量档未过四关）";
  }
  verdicts[g.key] = v;
});

if (AS_JSON) { console.log(JSON.stringify({ meta: meta, rows: rows, verdicts: verdicts, thresholds: { minWindows: PRO.minWindows, minTIndep: PRO.minTIndep } }, null, 1)); process.exit(0); }

console.log("===== 闸门待裁决项的**按 frozenAt 切片复核**（只读）=====");
console.log("冻结日 " + FROZEN + " ⇒ 只取**该日之后**的交易日为新样本（特征窗口仍用完整历史）" +
  (OVERRIDE ? "　⚠ **本次是自检覆盖**（登记里的冻结日是 " + GC.FROZEN_AT + "）—— 覆盖结果不作裁决依据" : ""));
console.log("判据（冻结，不许事后调）：净超额 > 0 ∧ 非重叠窗口 ≥ " + PRO.minWindows + " ∧ 两半段同为正 ∧ 非重叠 |t| ≥ " + PRO.minTIndep +
  (GC.SIDE_GATES.some(g => /两段面板/.test(g.criteria)) ? " ∧（右侧）两段面板方向一致" : ""));
console.log("面板：" + panels.map(p => p.key + "（" + p.note + "）").join(" · ") + "\n");
GC.SIDE_GATES.forEach(g => {
  const W = WATCH[g.key] || { keep: "放量", add: null };
  console.log("── " + g.label + " ──");
  console.log("  现状 " + g.current + " ｜ 候选 " + g.candidate);
  console.log("  规则 key = `" + RULE_OF[g.side] + "` ｜ 关注档：现状「" + W.keep + "」" + (W.add ? " + 候选新增「" + W.add + "」" : ""));
  Object.keys(rows[g.key]).forEach(pk => {
    const P = rows[g.key][pk];
    if (!P) { console.log("   " + pk + "：跳过（该面板不存在）"); return; }
    console.log("   " + pk + "：新样本 " + P.sampleDays + " 个交易日 · 各状态天数 " + JSON.stringify(P.daysByState));
    [W.keep, W.add].filter(Boolean).forEach(st => {
      const c = P.byState[st];
      console.log("     " + st.padEnd(4) + " " + cellTxt(c) + "   ⇒ 四关：" + (c ? (pass(c) ? "过" : "不过") : "无样本"));
    });
  });
  console.log("  ⇒ 裁决：" + verdicts[g.key] + "\n");
});
if (meta.skipped.length) console.log("⚠ 跳过：" + meta.skipped.join(" · "));
console.log("⚠ 本脚本**只复核、不改动作**：解冻仍需一次人工提交（把候选写进 `leftside_core.stateGateOf` 并同步文案）。");
