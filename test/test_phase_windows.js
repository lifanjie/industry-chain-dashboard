#!/usr/bin/env node
/* =============================================================================
 * test_phase_windows.js — 两条**新窗口**的判据守卫（★ 2026-10-06，用户拍板的三项里的 ⑤ 与 ⑥）
 *
 *   ⑤ 盘中八槽口径标记：窗口判据（`intraday_schedule.js`）+ 防假新鲜（`staleSnap`）+ 接线/口径文案
 *   ⑥ 盘后晚窗补跑：窗口判据（`chain_late.js`）+ **只补哪三步**（不许重算 picks/leftside）+
 *      `forceSteps` 与 `force` 的区别（前者**不许**按掉串行锁）+ sentiment 覆盖的**单调性守卫**
 *
 * 为什么单开一套而不是塞进 `test_boot_timers.js`：那一套贴死长度棘轮（基线 206 + 容差 5），
 *   而本轮的判据要覆盖**两个纯函数模块 + 一个编排模块 + 一个既有模块的新守卫**（正反例合计 30 项上下）。
 *   本仓对热点文件的纪律是「只许拆分」⇒ 新覆盖放新文件；`test_boot_timers.js` 只保留"这条节拍接线在不在"。
 *
 * 三条纪律（与前几套一致）：
 *   · **零上游**：`chain_late.run` 注入假 chain；`close_chain.run` 只跑一个临时塞进去的假步骤；
 *     `sentiment_archive` 用临时数据目录 + 手写的最小 fixture。全程不碰网络、不碰真实 `data/`。
 *   · **判不了也 chk**（N177）：数据态导致的跳过登记成项，不让整门的项数随数据波动。
 *   · 每个"该是 null"的反例都**成对**给出一个"该命中"的正例 —— 否则"全返回 null"也能让套件全绿。
 *
 * 用法：node test/test_phase_windows.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? "  ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");
const at = (h, m) => new Date(2026, 9, 7, h, m, 0);      /* 2026-10-07 是一个交易日（日历实证） */

const SCH = require(path.join(ROOT, "src", "server", "intraday_schedule.js"));
const IM = require(path.join(ROOT, "src", "server", "intraday_marks.js"));
const CL = require(path.join(ROOT, "src", "server", "chain_late.js"));
const CC = require(path.join(ROOT, "src", "server", "close_chain.js"));
const SA = require(path.join(ROOT, "src", "fetch", "sentiment_archive.js"));
const TZ = require(path.join(ROOT, "src", "shared", "tz.js"));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-phase-"));
const rm = p => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { } };

(async function main() {
  const OPEN = () => false, CLOSED = () => true, UNKNOWN = () => null;

  /* ==================== 1. ⑤ 八槽：每一槽命中恰一次，且只在它自己的 5 分钟窗口里 ==================== */
  section("1. ⑤ 盘中八槽：八槽各命中一次（反例 = 槽与槽之间 / 窗口外 / 休市 / 判不了 / 未注入）");
  {
    const slots = SCH.SLOTS;
    chk("★ 槽位表就是**八槽**，且第一槽 09:35、末槽 14:35（用户拍板：30 分钟一槽）",
      slots.length === 8 && SCH.hhmm(slots[0]) === "09:35" && SCH.hhmm(slots[7]) === "14:35",
      slots.map(SCH.hhmm).join(" / "));
    const hits = slots.map(s => SCH.dueSlot(at(Math.floor(s / 60), s % 60), { closedDay: OPEN }));
    chk("★ 八槽各命中一次（没有一槽是死代码，也没有一槽被别的槽抢走）",
      hits.every((h, i) => h && h.slot === slots[i] && h.at === SCH.hhmm(slots[i])),
      hits.map(h => h && h.at).join(","));
    chk("★ 11:30 那一槽 kind=lunch（旧「午间口径」保留下来的那一个），其余 kind=intraday",
      hits[3].kind === "lunch" && hits.filter(h => h.kind === "intraday").length === 7,
      hits.map(h => h.kind).join(","));
    const again = slots.map((s, i) => SCH.dueSlot(at(Math.floor(s / 60), s % 60), { closedDay: OPEN, lastKey: hits[i].key }));
    chk("★ 同一槽第二次（lastKey 已置位）⇒ 一律 null（一天一槽只做一次）", again.every(x => x === null));
    /* 反例：每槽窗口外的两侧（槽+5 是右开边界；槽-1 是窗口前） */
    const outside = [];
    slots.forEach(s => { outside.push(at(Math.floor((s - 1) / 60), (s - 1) % 60)); outside.push(at(Math.floor((s + 5) / 60), (s + 5) % 60)); });
    chk("★ 八槽各自的窗口两侧（槽−1 / 槽+5）一律 null（16 个反例）",
      outside.every(x => SCH.dueSlot(x, { closedDay: OPEN }) === null), "16 个反例");
    chk("★ 12:00（午休，不在任何槽里）/ 15:10 / 21:00 一律 null",
      SCH.dueSlot(at(12, 0), { closedDay: OPEN }) === null && SCH.dueSlot(at(15, 10), { closedDay: OPEN }) === null &&
      SCH.dueSlot(at(21, 0), { closedDay: OPEN }) === null);
    chk("★ 休市 / 日历判不了 / **没注入判据** ⇒ 一律 null（判不了就不做，绝不猜）",
      SCH.dueSlot(at(9, 35), { closedDay: CLOSED }) === null && SCH.dueSlot(at(9, 35), { closedDay: UNKNOWN }) === null &&
      SCH.dueSlot(at(9, 35), {}) === null);
    chk("★ 「为什么没做」说清是休市 / 未到首槽 / 已过末槽（不是失败）",
      /休市/.test(SCH.dueReason(at(9, 40), CLOSED)) && /未到 09:20/.test(SCH.dueReason(at(9, 10), OPEN)) &&
      /已过 14:40/.test(SCH.dueReason(at(14, 45), OPEN)));
    /* ★ 2026-10-06（第五轮）：**在窗口里但已经做过**必须自成一档 —— 旧实现掉进最后那句
     *   「不在任何槽位的 5 分钟窗口内」，而那是**假话**（实测：10-08 彩排 14:35 第二次调用就报它）。
     *   与 `night_schedule.dueReason(now, lastKey)` 同款（它早就有这一档）。 */
    chk("★ 「为什么没做」区分「本槽已做过」（旧实现会说成「不在任何槽位的窗口内」——那是假话）",
      /本槽（14:35）当天已经生成过一次/.test(SCH.dueReason(at(14, 35), OPEN, "2026-10-7|875")) &&
      /在本槽（14:35）的窗口内/.test(SCH.dueReason(at(14, 35), OPEN, "2026-10-7|845")) &&
      /不在任何槽位的 5 分钟窗口内/.test(SCH.dueReason(at(9, 25), OPEN, "2026-10-7|875")));
  }

  /* ============ 1b. ④ 竞价一槽（09:20）：开盘前那一份「盘前口径」名单 ============ */
  section("1b. ④ 竞价一槽（09:20）：命中一次、与八槽互不干扰、休市不跑");
  {
    chk("★ 竞价槽 = 09:20（集合竞价 09:15–09:25 内），且它在 `PRE_SLOTS` 里与八槽分开登记",
      SCH.PRE_SLOTS.length === 1 && SCH.hhmm(SCH.PRE_SLOTS[0]) === "09:20" && SCH.ALL_SLOTS.length === 9,
      "PRE=" + SCH.PRE_SLOTS.map(SCH.hhmm) + " · ALL=" + SCH.ALL_SLOTS.length);
    const h = SCH.dueSlot(at(9, 20), { closedDay: OPEN });
    chk("★ 09:20 命中且 kind=preopen（不是 intraday —— 界面/口径要说得出这是**开盘前**那一份）",
      h && h.kind === "preopen" && h.at === "09:20", JSON.stringify(h));
    chk("★ 竞价槽第二次 ⇒ null（与八槽同一套去重键）",
      SCH.dueSlot(at(9, 20), { closedDay: OPEN, lastKey: h.key }) === null);
    chk("★ 反例：09:15（竞价刚开始）/ 09:25（开盘那一分钟）⇒ null（窗口是 [09:20, 09:25) 右开）",
      SCH.dueSlot(at(9, 15), { closedDay: OPEN }) === null && SCH.dueSlot(at(9, 25), { closedDay: OPEN }) === null);
    chk("★ 休市 / 判不了 ⇒ 竞价槽也不跑（与八槽同一条纪律）",
      SCH.dueSlot(at(9, 20), { closedDay: CLOSED }) === null && SCH.dueSlot(at(9, 20), { closedDay: UNKNOWN }) === null);
  }

  /* ==================== 2. ⑤ 防假新鲜：快照 ts 没变 ⇒ 不重写产物 ==================== */
  section("2. ⑤ 防假新鲜（staleSnap）：「换了个 gen 时间戳、数据一个字没变」必须被拦");
  {
    chk("★ 同一个 ts ⇒ true（跳过）", SCH.staleSnap("2026-10-07T10:05:00+08:00", "2026-10-07T10:05:00+08:00") === true);
    chk("★ ts 变了 ⇒ false（照常重算）", SCH.staleSnap("2026-10-07T10:05:00+08:00", "2026-10-07T10:35:00+08:00") === false);
    chk("★ 任一侧取不到 ⇒ false（**不拦**：没有证据就不许拦）",
      SCH.staleSnap(null, "x") === false && SCH.staleSnap("x", null) === false && SCH.staleSnap(null, null) === false);
    chk("★ `intraday_marks` 把判据**转发**自唯一实现（不是自己抄一份）",
      IM.staleSnap === SCH.staleSnap);
  }

  /* ============ 2b. ⑤ **相位随产物下发**（09:20 那一槽是盘前，不是盘中；★ 2026-10-06 第二轮）============
   * 为什么值得单钉一节：`kindOf()` 从第一天就在判 preopen/lunch/intraday，但**产物里没有它** ⇒
   * 界面只能一律印「★ 盘中 H:MM 口径」。判据层的意图（§1b 那句「界面/口径要说得出这是开盘前那一份」）
   * 必须在**产物层**也有守卫，否则改回去没人拦。 */
  section("2b. ⑤ 相位（盘前/午休/盘中）随产物下发：三标签齐全、槽位 kind 个个有标签、口径说明分相");
  {
    const P = IM.PHASE || {};
    const labs = [P.preopen, P.lunch, P.intraday];
    chk("★ PHASE 三个标签齐全、非空、互不相同（盘前 / 午休 / 盘中）",
      labs.every(x => typeof x === "string" && x.length > 0) && new Set(labs).size === 3 &&
      P.preopen === "盘前" && P.lunch === "午休" && P.intraday === "盘中", JSON.stringify(P));
    const kinds = Array.from(new Set(SCH.ALL_SLOTS.map(s => SCH.kindOf(s))));
    chk("★ 槽位表里**每一个** kind 都有相位标签（以后加槽位忘了登记相位 ⇒ 红，不是静默印空）",
      kinds.length >= 3 && kinds.every(k => typeof P[k] === "string" && P[k]), kinds.join(","));
    chk("★ `NOTE` 的键与 `PHASE` 一一对应（口径说明漏一相 ⇒ 红）",
      Object.keys(IM.NOTE).sort().join(",") === Object.keys(P).sort().join(","),
      Object.keys(IM.NOTE).join(",") + " vs " + Object.keys(P).join(","));
    chk("★ 盘前那一槽的说明**不许自称盘中**（它用的是 09:15–09:25 刚落的那份竞价快照）",
      /盘前/.test(IM.NOTE.preopen) && !/盘中/.test(IM.NOTE.preopen));
    const IMSRC3 = fs.readFileSync(path.join(ROOT, "src", "server", "intraday_marks.js"), "utf8");
    chk("★ 相位随产物下发：`build` 返回 kind/slot/phase（读的人不必各猜一次）",
      /kind: kind,/.test(IMSRC3) && /slot: o\.slot \|\| null,/.test(IMSRC3) && /phase: kind \?/.test(IMSRC3));
    chk("★ 相位**不是本模块自己判的**：`refresh` 把唯一判据（dueSlot）给的 kind/slot 传进 build",
      /kind: due \? due\.kind : null, slot: due \? due\.at : null/.test(IMSRC3));
    chk("★ 日志说得出这一次是哪一相（否则排查时分不清盘前那份到底生成了没有）",
      /\(r\.phase \|\| "口径"\)/.test(IMSRC3));
    chk("★ `fresh` 的两重成因如实并报 —— 不再写死「（收盘后触发）」（拿不到当日新报价时那句是编的因果）",
      !/收盘后触发/.test(IMSRC3.replace(/\/\*[\s\S]*?\*\//g, "")) &&
      /\*\*也可能\*\*是快照里没有当日新报价/.test(IMSRC3));
  }

  /* ==================== 3. ⑤ 接线 + 口径文案（服务端 + 前端）==================== */
  section("3. ⑤ 接线与口径：八槽接上了、文案改口了、窗口判据只有一份");
  {
    const BT = fs.readFileSync(path.join(ROOT, "src", "server", "boot_timers.js"), "utf8");
    chk("★ 这条节拍仍在接线（`intraday_marks.js` 的 `.start(DATA)`）", /intraday_marks\.js"\)\.start\(DATA\)/.test(BT));
    const IMSRC = fs.readFileSync(path.join(ROOT, "src", "server", "intraday_marks.js"), "utf8");
    const noComments = s => s.replace(/\/\*[\s\S]*?\*\//g, "");
    chk("★ 槽位表**只有一份**：编排模块里不许再写钟点常量（`9 * 60 + 35` 之类）",
      !/\d+ \* 60 \+ \d+/.test(noComments(IMSRC)) && /require\("\.\/intraday_schedule\.js"\)/.test(IMSRC));
    chk("★ 产物口径已改口：服务端不许再自称「午间口径」（那是 11:30 一槽时代的说法）",
      !/午间口径/.test(noComments(IMSRC)) && /盘中口径/.test(IMSRC));
    const PV = fs.readFileSync(path.join(ROOT, "public", "js", "picks_view.js"), "utf8");
    const PSV = fs.readFileSync(path.join(ROOT, "public", "js", "picks_side_view.js"), "utf8");
    /* ★ 2026-10-06（第三轮）：盘中那一套（取数 / 生效判据 / 相位 / 清单）整块搬进 `picks_intra_view.js`。
     *   为什么搬：抽出来的同时**让四块名单真的有消费者** —— 见本文件 §12 那节（§5b 的缺口守卫）。 */
    const IV = fs.readFileSync(path.join(ROOT, "public", "js", "picks_intra_view.js"), "utf8");
    chk("★ 前端两处块标题都改口了：不再出现 `★ 午间`（那是 11:30 单槽时代的说法）",
      !/★ 午间/.test(PV) && !/★ 午间/.test(PSV) && !/★ 午间/.test(IV));
    chk("★ 相位文案有**唯一实现** `pkPhaseTag`（在 `picks_intra_view.js`），且判据/映射都在那里",
      /function pkPhaseTag\(\)/.test(IV) && /function pkIntraActive\(\)/.test(IV) &&
      /function pkIntraListHtml\(\)/.test(IV) && !/function pkPhaseTag\(\)/.test(PV));
    chk("★ 相位三分支齐全（盘前 / 午休 / 盘中）—— 缺一个就会静默退回「盘中」而看不出来",
      /"★ 盘前 "/.test(IV) && /"★ 午休 "/.test(IV) && /"★ 盘中 "/.test(IV));
    /* ★ 两侧各写一份**必然漂移**：前端判的就是服务端 `PHASE` 的值 ⇒ 逐字相同（改一侧不改另一侧 = 永远走 fallback）。
     * ⚠ 「盘中」是**兜底分支**（`else`），按设计不参与比较 ⇒ 断言它**不**出现在判定字面量里；
     *   写成"三值都要出现"会把兜底当成比较，判失败（本轮实测踩过：`"盘中"` 根本不在源码里，源码只有 `"★ 盘中 "`）。 */
    chk("★ 前端**判定用的字面量**与服务端 `PHASE` 值逐字相同，且「盘中」只做兜底（不参与比较）",
      IV.indexOf('"' + IM.PHASE.preopen + '"') >= 0 && IV.indexOf('"' + IM.PHASE.lunch + '"') >= 0 &&
      IV.indexOf('"' + IM.PHASE.intraday + '"') < 0,
      "比较：" + IM.PHASE.preopen + "/" + IM.PHASE.lunch + "；兜底：" + IM.PHASE.intraday);
    /* ★ 第三条实话：🚀 右侧那行**渲染的是收盘包**（`L.rightSide`），盘中不会变 ⇒ 它**不许**自称盘中重算。
     *   改之前它在盘中会印「★ 盘中 H:MM 口径（当日快照价重算）」而名单一个字都没换（§5b 的缺口，本轮修）。 */
    chk("★ 🚀 右侧「今日名单」那行只说本块真实口径（收 X 口径 / 盘中不刷）—— 不许自称盘中重算",
      /形态层只读日线，盘中不刷/.test(PSV.replace(/\/\*[\s\S]*?\*\//g, "")) &&
      !/当日快照价重算/.test(PSV.replace(/\/\*[\s\S]*?\*\//g, "")) && !/pkPhaseTag\(\)/.test(PSV));
    /* ★ 2026-10-06（第七轮）：**③ 的判据必须活在日志里** —— 竞价段源给不给当日数据，事后读日志就能判，
     *   不必有人在 09:18/09:24 守着（`docs/定时执行方案.md` §6 第 1 条要的正是这件事）。
     *   ⚠ 这条只能**静态**钉：日志只在**真命中槽位**时才打，而假日一个槽都不会命中（运行期无从触发）。 */
    chk("★ 生成日志带「快照日 / 采用日 / 快照 N/M 只」（③ 竞价快照有没有拿到当日数据、以及那一份**是不是薄的** ⇒ 事后读日志即可判）",
      /snapDay: out\.session\.snapDay/.test(IMSRC) && /todayUsed: out\.session\.todayUsed/.test(IMSRC) &&
      /snapCount: out\.session\.snapCount/.test(IMSRC) && /snapPool: out\.session\.snapPool/.test(IMSRC) &&
      /快照日 " \+ \(r\.snapDay/.test(IMSRC) && /采用日 " \+ \(r\.todayUsed/.test(IMSRC) && /快照 " \+ \(r\.snapCount/.test(IMSRC));
    const SW = fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
    chk("★ 壳文件改了 ⇒ `sw.js` 的 CACHE 已升版本（否则老客户端看不到新脚本/新措辞）—— 下限写 117",
      /const CACHE = "dsh-shell-v(\d+)"/.test(SW) &&
      Number((SW.match(/const CACHE = "dsh-shell-v(\d+)"/) || [])[1]) >= 117);
  }

  /* ==================== 4. ⑥ 晚窗：21:00–21:40，一天一次，休市不补 ==================== */
  section("4. ⑥ 盘后晚窗（dueLate）：窗口 / 休市 / 判不了 / 已做过");
  {
    chk("★ 21:00 与 21:39 命中（窗口是 [21:00, 21:40) 右开）",
      (CL.dueLate(at(21, 0), { closedDay: OPEN }) || {}).kind === "late" && (CL.dueLate(at(21, 39), { closedDay: OPEN }) || {}).day === "2026-10-7");
    const neg = [CL.dueLate(at(20, 59), { closedDay: OPEN }), CL.dueLate(at(21, 40), { closedDay: OPEN }),
      CL.dueLate(at(12, 0), { closedDay: OPEN }), CL.dueLate(at(21, 10), { closedDay: CLOSED }),
      CL.dueLate(at(21, 10), { closedDay: UNKNOWN }), CL.dueLate(at(21, 10), {}),
      CL.dueLate(at(21, 10), { closedDay: OPEN, lastDay: "2026-10-7" })];
    chk("★ 反例：20:59 / 21:40 / 12:00 / 休市 / 判不了 / 未注入 / 今天已补过 ⇒ 一律 null（7 个）",
      neg.every(x => x === null), "全 null=" + neg.every(x => x === null));
    chk("★ 窗口必须**早于 22:00**（晚补晚于作战单就白补了）", CL.LATE_END <= 22 * 60);
    chk("★ 只补三步，且**不含** picks / leftside / cyq / bars（那一步会改当日留痕）",
      CL.KEYS.join(",") === "events,sectors,sentiment" && !/picks|leftside|cyq|bars/.test(CL.KEYS.join(",")), CL.KEYS.join(","));
    chk("★ 「为什么没做」说清是休市 / 未到窗 / 已过窗 / 已做过",
      /休市/.test(CL.dueReason(at(21, 10), CLOSED)) && /未到 21:00/.test(CL.dueReason(at(20, 0), OPEN)) &&
      /已过 21:40/.test(CL.dueReason(at(21, 50), OPEN)) && /已经补跑过一次/.test(CL.dueReason(at(21, 10), OPEN)));
  }

  /* ==================== 5. ⑥ run 的参数形态：forceSteps（**不是** force）==================== */
  section("5. ⑥ `run()` 的参数形态：只传 forceSteps —— 传 force 会连串行锁一起按掉");
  {
    let seen = null;
    const fake = { run: (dir, opts) => { seen = opts; return Promise.resolve({ ok: true, counts: { ok: 3, skipped: 0, error: 0 }, results: [] }); } };
    const r = await CL.run(tmpRoot, { chain: fake, log: () => { } });
    chk("★ 注入假 chain ⇒ 真的把三步与 forceSteps 传下去了（零上游）",
      seen && seen.only === "events,sectors,sentiment" && seen.forceSteps === true && seen.label === "盘后晚补",
      JSON.stringify(seen));
    chk("★ **不许**传 `force`（它会按掉 `close_chain.run` 的串行锁，见 close_chain.js:187）",
      seen && !("force" in seen));
    chk("★ 返回值如实带 `late:true` 与跑的那三步", r.late === true && r.keys.join(",") === "events,sectors,sentiment");
  }

  /* ==================== 6. ⑥ forceSteps 的**行为**：步骤收得到 force，默认收不到 ==================== */
  section("6. ⑥ `forceSteps` 行为判据（临时塞一个假步骤进 STEPS/KEYS ⇒ 不需要真跑那三步）");
  {
    delete process.env.CHAIN_SKIP;
    const KEY = "testfake";
    /* ⚠ `module` 必须是**真存在**的模块：`runSteps` 会先 `require` 它，解析不到就把这一步记成 error 并
     *   `continue`（那时 `run` 根本不会被调用 ⇒ 判据会变成"永远收不到 o"而假绿）。这里借 close_chain 自己。 */
    const mk = () => { let got = null; const step = { key: KEY, label: "假步骤（测试）", module: "./close_chain.js", async: false, retry: false,
      run: (m, dir, o) => { got = o; return { saved: false, reason: "假步骤（测试）" }; } }; return { step: step, got: () => got }; };
    const a = mk();
    CC.STEPS.push(a.step); CC.KEYS.push(KEY);
    const r1 = await CC.run(tmpRoot, { only: KEY, label: "假跑1", log: () => { } });
    CC.STEPS.pop(); CC.KEYS.pop();
    chk("★ 不传 forceSteps ⇒ 步骤收到的是原样的 o（`force` 不是 true）",
      a.got() && a.got().force !== true && r1.results.length === 1 && r1.results[0].status !== "error",
      "force=" + (a.got() && a.got().force) + " · status=" + r1.results[0].status);
    const b = mk();
    CC.STEPS.push(b.step); CC.KEYS.push(KEY);
    const r2 = await CC.run(tmpRoot, { only: KEY, forceSteps: true, label: "假跑2", log: () => { } });
    CC.STEPS.pop(); CC.KEYS.pop();
    chk("★ 传 forceSteps ⇒ 该步骤收到的 `o.force === true`（按掉它自己的当日幂等守卫）",
      b.got() && b.got().force === true && r2.results[0].key === KEY, "force=" + (b.got() && b.got().force));
    chk("★ forceSteps **不动**链层判据：`selectKeys` 仍按 `only` 选步（没有变成「跑全链」）",
      r2.results.length === 1 && r2.results[0].key === KEY,
      "选到 " + r2.results.map(x => x.key).join(","));
  }

  /* ==================== 7. ⑥ sentiment 覆盖的单调性守卫（行为判据）==================== */
  section("7. ⑥ 晚窗不许把当天的情绪存档写差：数据日不变旧才允许覆盖");
  {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-sent-"));
    const day = TZ.ymdCompact();
    const fixture = (marginDate) => {
      fs.writeFileSync(path.join(d, "sectors_data.js"), 'const SECTORS = {"margin":{"date":"' + marginDate + '","market":{"n":10}}};\n');
      fs.writeFileSync(path.join(d, "market_latest.json"), JSON.stringify({ ts: "T", stocks: { "600000": { price: 1, chg: 0.1, amount: 100 } } }));
    };
    /* A：盘上更新（09-30），源退回旧的（09-29）⇒ 必须拒绝覆盖 */
    fixture("2026-09-29");
    SA.save(d, { date: day, margin: { date: "2026-09-30", market: { n: 10 } } });
    const a = SA.refresh(d, { force: true });
    chk("★ A 源的数据日**变旧** ⇒ saved:false + 理由点名（否则会把一份更好的截面写差）",
      a.saved === false && /不覆盖更新的那份/.test(a.reason || ""), JSON.stringify(a).slice(0, 130));
    chk("★ A 盘上那份**原样还在**（拒绝覆盖 = 真的没写）",
      JSON.parse(fs.readFileSync(SA.fileOf(d, day), "utf8")).margin.date === "2026-09-30");
    /* B：盘上旧（09-29），源变新（09-30）⇒ 必须覆盖 —— 这正是晚窗的正常路径 */
    fixture("2026-09-30");
    const b = SA.refresh(d, { force: true });
    chk("★ B 源的数据日**变新** ⇒ saved:true（晚窗的正常路径：把 T−1 提成 T）", b.saved === true, JSON.stringify(b).slice(0, 130));
    chk("★ B 覆盖后盘上是新的数据日", JSON.parse(fs.readFileSync(SA.fileOf(d, day), "utf8")).margin.date === "2026-09-30");
    /* C：没有旧文件 ⇒ 不拦（全新的一天） */
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-sent2-"));
    fs.writeFileSync(path.join(d2, "sectors_data.js"), 'const SECTORS = {"margin":{"date":"2026-09-29","market":{"n":10}}};\n');
    fs.writeFileSync(path.join(d2, "market_latest.json"), JSON.stringify({ ts: "T", stocks: { "600000": { price: 1, chg: 0.1, amount: 100 } } }));
    const c = SA.refresh(d2, { force: true });
    chk("★ C 当天还没有存档 ⇒ 照常写（守卫不许把「第一次」也拦掉）", c.saved === true);
    rm(d); rm(d2);
  }

  /* ==================== 8. ⑥ 接线：这条节拍真的挂上了 ==================== */
  section("8. ⑥ 接线：`boot_timers.js` 里 `.start(DATA)` 在，动态 require 已登记进打包器");
  {
    const BT = fs.readFileSync(path.join(ROOT, "src", "server", "boot_timers.js"), "utf8");
    chk("★ 这条节拍已接线（`chain_late.js` 的 `.start(DATA)`）", /chain_late\.js"\)\.start\(DATA\)/.test(BT));
    const pack = fs.readFileSync(path.join(ROOT, "tools", "pack_deploy.js"), "utf8");
    chk("★ 两个新模块都登记进打包清单（否则部署包里静默缺文件）",
      pack.indexOf('"src/server/chain_late.js"') >= 0 && pack.indexOf('"src/server/intraday_schedule.js"') >= 0);
    chk("★ 动态 require 逐处登记（boot_timers 的 require 形态闭包看不见）",
      (pack.match(/file: "src\/server\/boot_timers\.js"/g) || []).length >= 14,
      (pack.match(/file: "src\/server\/boot_timers\.js"/g) || []).length + " 处");
    chk("★ 开关在：`CHAIN_LATE_OFF=1` 能关掉它（无人值守时留一条退路）", /CHAIN_LATE_OFF/.test(fs.readFileSync(path.join(ROOT, "src", "server", "chain_late.js"), "utf8")));
  }

  /* ============ 9. ① 作战单早窗重算（06:00–09:15）+ ⑩ 文档里那两个窗口 ============ */
  section("9. ① 明日作战单：夜窗（≥22:00）+ 早窗（06:00–09:15 重算）");
  {
    const NS = require(path.join(ROOT, "src", "core", "night_schedule.js"));
    chk("★ 两个窗口：夜窗 ≥22:00（原行为）、早窗 06:00–09:15（★ 本轮新增）",
      NS.SLOTS.length === 2 && NS.SLOTS[0].key === "am" && NS.SLOTS[0].from === 6 * 60 && NS.SLOTS[0].to === 9 * 60 + 15 &&
      NS.SLOTS[1].key === "pm" && NS.SLOTS[1].from === 22 * 60, JSON.stringify(NS.SLOTS));
    const am = NS.dueSlot(at(8, 20), {}), pm = NS.dueSlot(at(22, 30), {});
    chk("★ 早窗 08:20 与夜窗 22:30 各命中一次，且**不是同一个去重键**（否则早窗会把夜窗顶掉）",
      am && am.kind === "am" && pm && pm.kind === "pm" && am.key !== pm.key, am.key + " / " + pm.key);
    chk("★ 反例：05:59（早窗之前）/ 09:15（早窗右开边界）/ 12:00（两个窗口之间）⇒ 一律 null",
      NS.dueSlot(at(5, 59), {}) === null && NS.dueSlot(at(9, 15), {}) === null && NS.dueSlot(at(12, 0), {}) === null);
    chk("★ 各槽第二次 ⇒ null；但**早窗做过之后夜窗仍可用**（同一天两槽互不吞）",
      NS.dueSlot(at(8, 20), { lastKey: am.key }) === null && !!NS.dueSlot(at(22, 30), { lastKey: am.key }));
    chk("★ 「为什么没做」说清是没到早窗 / 已过早窗（不是失败）",
      /未到 06:00/.test(NS.dueReason(at(5, 0), null)) && /已过早窗/.test(NS.dueReason(at(12, 0), null)));
    /* 接线与「非交易日早窗不重算」：真调 refresh（clock 注入 + 离线，零上游） */
    const BT = fs.readFileSync(path.join(ROOT, "src", "server", "boot_timers.js"), "utf8");
    chk("★ 节拍的接线一行没动（还是那 10 分钟 tick 调 `nc.refresh` —— 早窗就是在它里面生效的）",
      /setInterval\(tick, 10 \* 60000\)/.test(BT) && /nc\.refresh\(DATA/.test(BT));
    const NC = require(path.join(ROOT, "src", "core", "night_core.js"));
    const r1 = await NC.refresh(tmpRoot, { now: at(8, 20), offline: true, write: false });
    chk("★ 非交易日（临时数据目录里没有日线日历）⇒ 早窗**不重算**并说明原因（不许每天早上一律打上游）",
      r1.saved === false && /非交易日/.test(r1.reason || ""), JSON.stringify(r1).slice(0, 120));
    const r2 = await NC.refresh(tmpRoot, { now: at(4, 0), offline: true, write: false });
    chk("★ 反例：04:00 不在任何窗口 ⇒ saved:false + 理由点名两个窗口（不是「未到 22:00」那种旧文案）",
      r2.saved === false && /未到 06:00/.test(r2.reason || ""), JSON.stringify(r2).slice(0, 120));
  }

  /* ============ 10. ② 消息面早班车（08:35）：三个槽位 + 幂等搬运没变 ============ */
  section("10. ② 消息面推生产：08:35 / 11:35 / 15:10 三个槽位");
  {
    const NPD = require(path.join(ROOT, "src", "server", "news_push_day.js"));
    chk("★ 槽位表是三个（08:35 开盘前 + 11:35 + 15:10），**08:35 排在最前**",
      NPD.SLOTS.length === 3 && NPD.SLOTS[0][0] === 8 * 60 + 35 && NPD.SLOTS[0][1] === "08:35",
      JSON.stringify(NPD.SLOTS));
    const h = NPD.dueSlot(at(8, 35), {});
    chk("★ 08:35 命中；08:34 / 08:40（窗口两侧）⇒ null",
      h && h.slot === "08:35" && NPD.dueSlot(at(8, 34), {}) === null && NPD.dueSlot(at(8, 40), {}) === null);
    const slots3 = [NPD.dueSlot(at(8, 35), {}), NPD.dueSlot(at(11, 35), {}), NPD.dueSlot(at(15, 10), {})];
    chk("★ 三个槽位各自只在自己那 5 分钟里命中，且**互不吞**（同一个 tick 不会同时命中两槽）",
      slots3.every(x => x && x.slot) && NPD.dueSlot(at(11, 35), { lastKey: slots3[1].key }) === null &&
      NPD.dueSlot(at(11, 35), { lastKey: slots3[0].key }) !== null,
      slots3.map(x => x && x.slot).join(" / "));
    chk("★ 幂等搬运的语义没变：它仍然只是「跑一次 scripts/push_news.js」，不产生新判断",
      !/_push_cred\.json/.test(fs.readFileSync(path.join(ROOT, "src", "server", "news_push_day.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")) &&
      /push_news/.test(fs.readFileSync(path.join(ROOT, "src", "server", "news_push_day.js"), "utf8")));
  }

  /* ============ 11. ③ 竞价快照（09:15–09:25 补一次，只写 market_latest.json）============ */
  section("11. ③ 竞价快照：窗口 / 一天一次 / 不写历史存档（否则会覆盖上一交易日那份更好的）");
  {
    const SS = require(path.join(ROOT, "src", "server", "snapshot_schedule.js"));
    const O = { inWindow: () => false, closedDay: () => false };
    chk("★ 窗口常量：09:15–09:25（集合竞价），右开 ⇒ 09:25 那一分钟已属交易时段",
      SS.AUCTION_FROM === 9 * 60 + 15 && SS.AUCTION_TO === 9 * 60 + 25);
    const h = SS.dueSnapshot(at(9, 20), O);
    chk("★ 09:20 命中且 kind=auction（09:15 也命中；★ 2026-11-17 起 09:24 属晚竞价 auction-late；09:14 / 09:25 一律 null）",
      h && h.kind === "auction" && h.day === "2026-10-7" &&
      (SS.dueSnapshot(at(9, 15), O) || {}).kind === "auction" && (SS.dueSnapshot(at(9, 24), O) || {}).kind === "auction-late" &&
      SS.dueSnapshot(at(9, 14), O) === null && SS.dueSnapshot(at(9, 25), O) === null, JSON.stringify(h));
    chk("★ 竞价一天一次（lastAuctionDay 已置位 ⇒ null），但**收盘后补一次仍可用**（两槽互不吞）",
      SS.dueSnapshot(at(9, 20), Object.assign({}, O, { lastAuctionDay: h.day })) === null &&
      (SS.dueSnapshot(at(15, 30), Object.assign({}, O, { lastAuctionDay: h.day })) || {}).kind === "post-close");
    chk("★ 休市日不补（closedDay 注入）；交易时段内优先返回 in-session（窗口不重叠，只作优先级钉子）",
      SS.dueSnapshot(at(9, 20), { inWindow: () => false, closedDay: () => true }) === null &&
      (SS.dueSnapshot(at(9, 20), { inWindow: () => true, closedDay: () => false }) || {}).kind === "in-session");
    /* ★ 它为什么不能写历史存档：`saveResult` 的 preOpen 守卫 —— 静态锁（那段用的是 `new Date()`，不可注钟） */
    const SCSRC = fs.readFileSync(path.join(ROOT, "src", "server", "snapshot_core.js"), "utf8");
    const preOpen = /const preOpen = \(_now\.getHours\(\) \* 60 \+ _now\.getMinutes\(\)\) < 9 \* 60 \+ 25;/.test(SCSRC);
    chk("★ 写入侧的 `preOpen` 守卫在（<09:25 只写 market_latest.json、不写 history/）—— 「9 个收盘步骤的产物被一次竞价快照覆盖」这类事故的前提就是它没了",
      preOpen && /store\.count >= MIN_HIST && !preOpen/.test(SCSRC));
    chk("★ 宿主接线：把 `lastAuctionDay`/`lastAuctionLateDay` 传下去、早晚各有可认的 reason（`竞价窗口(早)`/`竞价窗口(晚)`）",
      /lastAuctionDay: lastAuctionDay/.test(SCSRC) && /lastAuctionLateDay: lastAuctionLateDay/.test(SCSRC) &&
      /"竞价窗口\(早\)"/.test(SCSRC) && /"竞价窗口\(晚\)"/.test(SCSRC) &&
      /due\.kind === "auction" \?/.test(SCSRC));
    const BT = fs.readFileSync(path.join(ROOT, "src", "server", "boot_timers.js"), "utf8");
    chk("★ 就绪日志说得出这条节拍（没有它，排查时分不清「没挂上」和「还没到 09:15」）",
      /竞价窗口 09:15–09:25 补一次/.test(fs.readFileSync(path.join(ROOT, "src", "server", "snapshot_core.js"), "utf8")));
    /* ★ 相位顺序：两条 tick 都是 5 分钟、相位由**启动补一次**的偏移决定（+3s / +20s）⇒
     *   同一个 5 分钟窗口内，快照先落盘、标记后读 —— 这是 ③ 与 ④ 能串起来的**前提**。
     *   反过来（标记先跑）会让 09:20 那一槽读到**上一交易日**的截面，还把它当"做过了"吃掉槽位。 */
    const IMSRC2 = fs.readFileSync(path.join(ROOT, "src", "server", "intraday_marks.js"), "utf8");
    /* ★ 2026-10-09：启动补一次必须**被交易时段闸门包住**（休市那次不抓上游；相位仍是 +3s）。 */
    const bootSnap = /setTimeout\(\(\) => \{[\s\S]{0,220}?doSnapshot\("服务启动"\)[\s\S]{0,120}?\}, 3000\)/.exec(SCSRC);
    chk("★ 相位顺序（题眼）：启动补一次 +3s < 盘中标记 +20s ⇒ 标记总是读到刚落盘的快照；且启动那次**被交易时段闸门包住**",
      !!bootSnap && /inTradingWindow\(new Date\(\)\)/.test(bootSnap[0]) && /setTimeout\(tick, 20000\)/.test(IMSRC2),
      bootSnap ? "命中启动补一次块（含闸门）" : "**正则没命中启动快照那一块**");
    /* ★ 2026-10-09：闸门**本身**的判据（不只是"代码里有 inTradingWindow"）—— 拿真实钟点走一遍。
     *   `inTradingWindow(now)` 是 `TD.sessionOf(now, DIR).open` 的一行转发（源码里那一行由上面那条正则钉着），
     *   这里直接问**同一个唯一判定**（免得为了一个布尔去 require 整个 snapshot_core）。 */
    const TDC = require(path.join(ROOT, "src", "shared", "trading_days.js"));
    const DDIR = require(path.join(ROOT, "data_root.js")).DATA;
    const gate = (iso) => TDC.sessionOf(new Date(iso), DDIR).open;
    chk("★ 闸门判据：休市的三个钟点（本地 01:52 / 20:00 / 国庆 10-03 10:30）⇒ **不抓上游**；盘中（10-09 10:30）⇒ 抓",
      gate("2026-10-09T01:52:00") === false && gate("2026-10-09T20:00:00") === false &&
      gate("2026-10-03T10:30:00") === false && gate("2026-10-09T10:30:00") === true,
      "01:52=" + gate("2026-10-09T01:52:00") + " · 20:00=" + gate("2026-10-09T20:00:00") +
      " · 10-03=" + gate("2026-10-03T10:30:00") + " · 10-09 10:30=" + gate("2026-10-09T10:30:00"));
    /* ★ 2026-10-09 真缺陷：**午休不算盘中**（原来 `open` 是一整段 09:25–15:05 ⇒ 11:35–12:55 共 17 个槽位
     *   被排成 `in-session`，午休每 5 分钟白打一遍 975 只上游）。 */
    const sess = (iso) => TDC.sessionOf(new Date(iso), DDIR);
    chk("★ 午休 ⇒ `open=false`+`midday=true`；边界（09:25 / 11:30 / 13:00 / 15:05）都算盘中",
      sess("2026-10-09T11:31:00").open === false && sess("2026-10-09T11:31:00").midday === true &&
      sess("2026-10-09T12:59:00").open === false && sess("2026-10-09T09:25:00").open === true &&
      sess("2026-10-09T11:30:00").open === true && sess("2026-10-09T13:00:00").open === true && sess("2026-10-09T15:05:00").open === true,
      "11:31=" + sess("2026-10-09T11:31:00").open + " · 11:30=" + sess("2026-10-09T11:30:00").open);
    const SCH2 = require(path.join(ROOT, "src", "server", "snapshot_schedule.js"));
    let lunchSlots = 0;
    for (let m = 11 * 60 + 35; m < 13 * 60; m += 5) {
      const now = new Date("2026-10-09T" + String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0") + ":30");
      if (SCH2.dueSnapshot(now, { inWindow: gate, closedDay: () => false, lastPostCloseDay: null, lastAuctionDay: null })) lunchSlots++;
    }
    chk("★ 端到端：午休的 17 个槽位里 `dueSnapshot` **一个都不排**（修前 17/17 都排）", lunchSlots === 0, "排了 " + lunchSlots + " 个");
    /* ★ 2026-10-09：`page_probe` 不许每次探针都新登录一条（实测把 sessions.json 顶到每账号上限 20、踢掉真人）；
     *   环路既定做法是 `--health-session=auto`（观测不重新登录），探针要同口径。 */
    const PS = fs.readFileSync(path.join(ROOT, "test", "page_probe.js"), "utf8");
    chk("★ `page_probe` 复用已有会话 + 留 `DSH_PROBE_LOGIN=1` 退回登录的开关",
      /sessions\.json/.test(PS) && /DSH_PROBE_LOGIN/.test(PS) && /复用已有会话/.test(PS), "接线在");
  }

  /* ========== 12. ★ §5b 那个缺口的守卫：盘中重算出来的名单**必须有消费者**（2026-10-06 第三轮）==========
   * 为什么单钉一节：这个缺口活了整整两天没人发现，因为**每一层看起来都对** ——
   *   服务端在算（有日志）、产物在发（有 API）、界面也在印（有标签），只有"印标签用的那份名单不是它算的"没人查。
   *   ⇒ 守卫要盯的是**接线**而不是措辞：产物必须带可显示的行，界面必须真的把它贴出去。 */
  section("12. ★ 盘中重算清单：名单必须真的有消费者（服务端带 rows · 前端贴出来 · 四处登记）");
  {
    const IMSRC4 = fs.readFileSync(path.join(ROOT, "src", "server", "intraday_marks.js"), "utf8");
    chk("★ 产物带**可显示的行**（`rows`，生成器原样给的）—— 只有 codes 时界面拿不到名称/现价",
      /codes: codes\(list\), rows: list/.test(IMSRC4));
    const IV2 = fs.readFileSync(path.join(ROOT, "public", "js", "picks_intra_view.js"), "utf8");
    const PV2 = fs.readFileSync(path.join(ROOT, "public", "js", "picks_view.js"), "utf8");
    chk("★ 界面**真的把四块名单贴出来**（`pkIntraListHtml` 有实现、且被 `picksHtml` 调用）",
      /function pkIntraListHtml\(\)/.test(IV2) && /typeof pkIntraListHtml === "function" \? pkIntraListHtml\(\)/.test(PV2));
    chk("★ 四块的键与产物一一对应（产物改名而界面没跟上 ⇒ 静默少一块，这一节会空掉）",
      ["short", "mid", "left", "right"].every(k => /"rows"|rows/.test(IV2) && IV2.indexOf('["' + k + '"') >= 0));
    chk("★ 旧版产物（只有 codes、没有 rows）⇒ 如实说「未带名称」，**不拿代码冒充名单**也不抛",
      /Array\.isArray\(p\.rows\) \? p\.rows : null/.test(IV2) && /这份产物未带名称/.test(IV2));
    /* 新脚本的四处登记：页面 / sw.js SHELL / STATIC_ALLOW / pack_deploy（漏一处 = 静默降级） */
    const PAGE = fs.readFileSync(path.join(ROOT, "public", "storage_dashboard.html"), "utf8");
    const SW2 = fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
    const SRV = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
    const PACK = fs.readFileSync(path.join(ROOT, "tools", "pack_deploy.js"), "utf8");
    chk("★ 新脚本四处登记齐全（页面 `<script src>` / sw.js SHELL / STATIC_ALLOW / pack_deploy）",
      /picks_intra_view\.js/.test(PAGE) && /picks_intra_view\.js/.test(SW2) &&
      /picks_intra_view\.js/.test(SRV) && /picks_intra_view\.js/.test(PACK));
    /* 反向：**不许**再出现"只印标签、不贴名单"的写法 —— 上一轮那句自称盘中重算的文案必须消失 */
    chk("★ 反向锁：四块标题不许再自称「当日快照价重算」（那正是 §5b 的假话）",
      !/当日快照价重算，非收盘口径\)<\/span>/.test(PV2.replace(/\/\*[\s\S]*?\*\//g, "")) &&
      /本块名单仍是收盘口径（盘中不刷）/.test(IV2));
    /* ★ 运行期（不是静态）：把 `picks_intra_view.js` 真的装进 vm 跑一遍 —— 这一节必须**贴得出名单**，
     *   而且四种输入（生效 / 同日不生效 / 产物缺失 / 旧版只有 codes）都要给对答案。
     *   为什么非要运行期：本轮的缺口恰恰是"静态看每一层都对" —— 静态判据查不出"渲染函数返回了空"，
     *   `scripts/assert_counts.js` 的立论也是这一条（见 AGENTS.md ⑦）。 */
    const vm = require("vm");
    const ivRun = (pk, asOf) => {
      const c = { esc: s => String(s), cls: () => "flat", pkAsOf: () => asOf };
      vm.createContext(c);
      vm.runInContext(IV2, c);          /* ⚠ 必须先装载：模块顶部的 `var pkIntra = null` 会覆盖外部注入 */
      c.pkIntra = pk;
      return vm.runInContext("pkIntraListHtml()", c);
    };
    const plansOf = (o) => Object.assign({ mid: { n: 0, codes: [], rows: [] }, left: { n: 0, codes: [], rows: [] },
      right: { n: 0, codes: [], rows: [] } }, o);
    const LIVE = { phase: "盘中", gen: "2026-10-08T14:35:07+08:00", session: { todayUsed: "20261008" },
      plans: plansOf({ short: { n: 2, codes: ["600000", "000001"], rows: [{ code: "600000", name: "浦发银行", chg: 1.234 },
        { code: "000001", name: "平安银行", chg: -0.5 }] } }) };
    const out1 = ivRun(LIVE, "20260930");
    chk("★ 运行期：生效时那一节真的把名单**贴出来**（名称 / 代码 / 涨跌 / 相位标签都在）",
      /浦发银行/.test(out1) && /600000/.test(out1) && /平安银行/.test(out1) &&
      /\+1\.23%/.test(out1) && /-0\.50%/.test(out1) && /★ 盘中 14:35/.test(out1) && /盘中重算清单/.test(out1),
      "len=" + out1.length);
    chk("★ 运行期：不生效（产物数据日与收盘包**同日**）⇒ **空串** —— 页面照旧，不占位、不报错",
      ivRun(Object.assign({}, LIVE, { session: { todayUsed: "20260930" } }), "20260930") === "");
    chk("★ 运行期：产物缺失 / 判据取不到 ⇒ 空串（不猜、也不抛）",
      ivRun(null, "20260930") === "" && ivRun(LIVE, "") === "");
    /* ★ 2026-10-07（第十轮）：那一节声称"用的是当日快照价"，但**基础样本多大原先一个字都不说** ——
     *   拿到一份 302/975 的快照，四份名单照样各有条数（静默）。这儿故意喂 302/975 当靶子。 */
    const outSz = ivRun(Object.assign({}, LIVE, { session: { todayUsed: "20261008", snapCount: 302, snapPool: 975 } }), "20260930");
    const outNoSz = ivRun(Object.assign({}, LIVE, { session: { todayUsed: "20261008" } }), "20260930");
    chk("★ 运行期：口径句带上**基础样本覆盖**（302/975 是故意喂的薄样本）；旧产物没有这两格 ⇒ **不印、也不许出现 undefined**",
      /这一次读到的快照覆盖 302\/975 只/.test(outSz) && !/undefined/.test(outSz) &&
      !/快照覆盖/.test(outNoSz) && !/undefined/.test(outNoSz));
    /* ★ 2026-10-07（第十一轮）：**离线 vm 装载表必须与页面同源同序**。
     *   实测事故：`test_picks.js` 的 `loadPicksView()` 漏了 `picks_intra_view.js`，而 `picksHtml` 里有一句
     *   **无条件**的 `pkClockHtml()`（第四轮把那三个函数搬走了）⇒ 那一节**从第四轮起一直抛 ReferenceError**，
     *   整卷在 §8 中断（§9–§13 从未执行）。十轮没被发现的原因：`test_picks.js` 是 **≈28 分钟**的收尾套件、
     *   **不在 `npm run check` 里**（AGENTS.md §4 明写"只在收尾/提交前跑"），而 `--fast` 会跳过这一节。
     *   这条守卫把"页面加载了哪些 picks_*.js、按什么顺序"变成**机器判据**（页面是权威）。 */
    const PKSRC = fs.readFileSync(path.join(ROOT, "test", "test_picks.js"), "utf8");
    const pagePicks = (fs.readFileSync(path.join(ROOT, "public", "storage_dashboard.html"), "utf8")
      .match(/<script src="(picks_[^"]+\.js)"><\/script>/g) || []).map(s => s.replace(/.*src="([^"]+)".*/, "$1"));
    const loadLine = (PKSRC.split("\n").filter(l => /\.forEach\(f => vm\.runInContext/.test(l))[0] || "");
    const needle = "[" + pagePicks.map(f => '"' + f + '"').join(", ") + "]";
    const staleHarness = '["picks_side_view.js", "picks_view.js"].forEach(f => vm.runInContext(x, sb));';   /* 事故当时的装载表（漏 intra） */
    chk("★ 收尾套件 `test_picks.js` 的 vm 装载表**必须与页面同源同序**（漏一个 ⇒ 那一节静默抛错，而它不在 `npm run check` 里 ⇒ 门禁永远绿）",
      pagePicks.length >= 3 && loadLine.indexOf(needle) >= 0 && staleHarness.indexOf(needle) < 0,
      "页面顺序 = " + pagePicks.join(" → ") + " ｜ 装载表 = " + loadLine.trim().slice(0, 96));
    const out2 = ivRun({ phase: "盘前", gen: "2026-10-08T09:20:11+08:00", session: { todayUsed: "20261008" },
      plans: plansOf({ short: { n: 1, codes: ["600519"] } }) }, "20260930");
    chk("★ 运行期：**旧版产物**（只有 codes、没有 rows）⇒ 如实说「未带名称」并列出代码，**不抛**",
      /未带名称/.test(out2) && /600519/.test(out2) && /★ 盘前 09:20/.test(out2), "len=" + out2.length);
    /* ★ 2026-10-06（第四轮）：**同一块里不许有三种说法** —— 标题、相位标签、正文都跟着 `phase` 走。
     *   改之前实测：`{kind:"preopen",phase:"盘前"}` 的产物渲染出「★ 盘中重算清单　★ 盘前 09:20 口径
     *   （服务端在**盘中**各槽…）」—— 标题说盘中、标签说盘前、正文又说盘中。 */
    const mk = (ph, t) => ({ phase: ph, gen: "2026-10-08T" + t + ":00+08:00", session: { todayUsed: "20261008" },
      plans: plansOf({ short: { n: 1, codes: ["600519"], rows: [{ code: "600519", name: "贵州茅台", chg: 0.1 }] } }) });
    const tPre = ivRun(mk("盘前", "09:20"), "20260930"), tLun = ivRun(mk("午休", "11:30"), "20260930"), tDay = ivRun(mk("盘中", "14:35"), "20260930");
    chk("★ 运行期：那一节的**标题也随相位**（盘前 / 午休 / 盘中），且正文不再写死「盘中各槽」",
      /★ 盘前重算清单/.test(tPre) && /★ 午休重算清单/.test(tLun) && /★ 盘中重算清单/.test(tDay) &&
      !/盘中各槽/.test(tPre) && /各槽/.test(tPre), "标题：" + [tPre, tLun, tDay].map(x => (x.match(/★ .{2}重算清单/) || ["?"])[0]).join(" / "));
    chk("★ 反空转：标题若写死「盘中」（改回旧写法）上面那条必须判负",
      !/★ 盘前重算清单/.test(tDay) && /★ 盘前重算清单/.test(tPre));
    /* 产物自述：`slots`/`window` 必须**含产生它的那一槽**（竞价 + 八槽 = 9），否则同一个对象自相矛盾 */
    chk("★ 产物自述含**产生它的那一槽**（`ALL_SLOTS`，不是只有八槽的 `SLOTS`）",
      /slots: Sched\.ALL_SLOTS\.slice\(\)/.test(IMSRC4) && /window: \[Sched\.ALL_SLOTS\[0\]/.test(IMSRC4) &&
      SCH.ALL_SLOTS.length === 9 && SCH.ALL_SLOTS[0] === 9 * 60 + 20);
  }

  /* ========== 13. 收盘步的**跳过守卫必须真能命中**（★ 2026-10-06 第四轮）==========
   * 为什么放这一套：这里本来就是"窗口 / 守卫"的判据集（八槽 · 竞价 · 晚窗 · forceSteps · sentiment 单调性），
   *   而本轮抓到的是**一条从不命中的跳过守卫**：`bars_fetch.existingFresh` 只读文件前 400 字节，
   *   而 `daily_bars_long.js` 的 `gen:"…"` 排在 `DATES_LONG`（640 个日期）**之后**（实测位置 8822）
   *   ⇒ 那个文件**恒判"不新鲜"** ⇒ `refresh` 的 `existingFresh(OUT) && existingFresh(LONG)` 恒为假
   *   ⇒ 每次收盘后重启都重抓 975 只 × 1300 行（实测本机 15:11 / 15:59 两次重启各跑了一遍）。
   * 判据用**真实形状**的长文件（抬头 + 撑过 400B 的 DATES_LONG + 其后的 BARS_META_LONG），零网络、零真实数据根。 */
  section("13. ★ 收盘步的跳过守卫真能命中：`existingFresh` 必须认识长历史文件的 gen");
  {
    const BF = require(path.join(ROOT, "src", "fetch", "bars_fetch.js"));
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-barsfresh-"));
    const nw = new Date();
    const isoD = nw.getFullYear() + "-" + String(nw.getMonth() + 1).padStart(2, "0") + "-" + String(nw.getDate()).padStart(2, "0");
    const mkLong = (date) => "/* daily_bars_long.js — 日线缓存（由 bars_fetch.js 于 " + date + "T15:14:00+08:00 生成）\n" +
      " * c=最近 640 个交易日收盘价(升序)\nconst DATES_LONG = [" + new Array(700).fill("\"2026-01-01\"").join(",") + "];\n" +
      "const BARS_META_LONG = {gen:\"" + date + "T15:14:00+08:00\"};\n";
    fs.writeFileSync(path.join(d, "daily_bars_long.js"), mkLong(isoD), "utf8");
    chk("★ 长历史形态（`gen:` 在 400B 之后）⇒ 判「新鲜」—— 旧实现恒 false，等于**守卫不存在**",
      BF.existingFresh("daily_bars_long.js", d) === true, "gen 的实际位置=" + mkLong(isoD).indexOf('gen:"'));
    fs.writeFileSync(path.join(d, "daily_bars_long.js"), mkLong("2000-01-01"), "utf8");
    chk("★ 反向：日期不是今天 ⇒ 判「不新鲜」（守卫不许恒真）",
      BF.existingFresh("daily_bars_long.js", d) === false);
    fs.writeFileSync(path.join(d, "daily_bars.js"), "const BARS_META = {gen:\"" + isoD + "T15:14:00+08:00\"};\n", "utf8");
    chk("★ 短历史那份（`gen:` 在前 400B 内）照旧判「新鲜」—— 没把原来能用的路径弄坏",
      BF.existingFresh("daily_bars.js", d) === true);
    rm(d);
  }

  /* ========== 14. ★ 盘中口径标记的**新鲜度**必须被观测到（★ 2026-10-06 第六轮）==========
   * 为什么单钉一节：这是整条交付链上**最后一个观测盲区** —— 九个槽若静默停摆（代码回归 / 日历判不了 /
   *   tick 抛异常），页面顶着旧名单而**没人报**：环路看不到 `intraday_marks.json`（它不是链的产物），
   *   健康面此前也不看它。现在 `/api/health` 会带一行读数，健康面据此判停摆。 */
  section("14. ★ 盘中口径标记的新鲜度进了健康面（停摆必须报出来）");
  {
    const SH = require(path.join(ROOT, "src", "core", "snapshot_health.js"));
    chk("★ `SESSION_GAP` 由槽位表算出（= 55，来自 10:35→11:30），且**午休那一跳（95min）不算**",
      SCH.SESSION_GAP === 55 && SCH.WINDOW === 5 && (SCH.SESSION_GAP + SCH.WINDOW) === 60 &&
      ((13 * 60 + 5) - (11 * 60 + 30)) > SCH.SESSION_GAP,
      "SESSION_GAP=" + SCH.SESSION_GAP + " · 预算=" + (SCH.SESSION_GAP + SCH.WINDOW) + "min · 午休跳=" + ((13 * 60 + 5) - (11 * 60 + 30)) + "min");
    const line = (o) => (SH.assess(Object.assign({ serverOk: true }, o), "2026-10-08T10:30:00+08:00").lines || []).filter(x => /盘中口径标记/.test(x)).join(" | ");
    chk("★ 交易时段内超过预算 ⇒ **报出来**（含实际分钟数与阈值）",
      /盘中口径标记 75 分钟没更新/.test(line({ tradeTime: true, intraday: { staleMin: 75, maxGap: 60 } })) &&
      /阈值 60min/.test(line({ tradeTime: true, intraday: { staleMin: 75, maxGap: 60 } })),
      line({ tradeTime: true, intraday: { staleMin: 75, maxGap: 60 } }) || "(无输出)");
    chk("★ 反例：没超预算 / 非交易时段（午休·收盘后）/ 没有读数 ⇒ **一律不报**（不误报）",
      line({ tradeTime: true, intraday: { staleMin: 30, maxGap: 60 } }) === "" &&
      line({ tradeTime: false, intraday: { staleMin: 999, maxGap: 60 } }) === "" &&
      line({ tradeTime: true, intraday: null }) === "" && line({ tradeTime: true }) === "");
  }

  rm(tmpRoot);
  console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("✗ 套件自身异常：" + ((e && e.stack) || e)); process.exit(1); });
