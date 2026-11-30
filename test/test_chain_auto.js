#!/usr/bin/env node
/* =============================================================================
 * test_chain_auto.js — 「涨停/龙虎榜 → 产业链池」三条新能力的**纯夹具**守卫（2026-11-11）
 *
 * 为什么单开（而不是往 `test_lhb.js` 里加）：后者贴死长度棘轮（843 基线 + 容差 5，实测 848 已满），
 *   而这三块（未映射行业自动建链 / T-1 补漏 / 次新待日线名单）需要一批**固定向量**：
 *   - `test_lhb` §7 测的是「补链器本身」的准入/合并/文本手术/接线；
 *   - 本套件测的是本轮新增的四件事：转债/ETF 必须被拒、链的增/删/补段、落点三级、待日线名单的判定与豁免。
 *
 * 零数据依赖、零联网：所有输入都是夹具字符串/临时目录。
 * 判据：`node test/test_chain_auto.js`
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const PCDIR = path.join(ROOT, "src", "shared", "presets_chain.js");
const PFDIR = path.join(ROOT, "src", "server", "chain_fill_plan.js");
const CATCHDIR = path.join(ROOT, "src", "server", "chain_fill_catchup.js");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const read = rel => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch (e) { return ""; } };
const PE = require(path.join(ROOT, "src", "shared", "presets_edit.js"));
const PC = require(PCDIR);
const PLAN = require(PFDIR);
const CATCH = require(CATCHDIR); const IND = require(path.join(ROOT, "src", "core", "ind_map.js")); const CIND = require(path.join(ROOT, "src", "fetch", "chain_ind.js"));

console.log("=== 补链新能力（自动建链 / T-1 补漏 / 次新待日线）· 纯夹具 ===\n");

/* ---------------- 1. 准入：转债/ETF 必须挡 ---------------- */
console.log("1. 准入码判定");
{
  const ok = c => PLAN.codeVerdict(c, "普通股").ok;
  chk("① 普通股票/科创板/北交所/ST 放行",
    ok("600519") && ok("688001") && ok("920007") && ok("300750") && PLAN.codeVerdict("600721", "*ST百花").ok);
  chk("①b **可转债 / 基金 / ETF 一律拒**（它们会出现在榜单原始行里；实测 17 个交易日 15 只转债）",
    !PLAN.codeVerdict("110043", "转债").ok && !PLAN.codeVerdict("123270", "盛德转债").ok &&
    !PLAN.codeVerdict("159915", "创业板ETF").ok && !PLAN.codeVerdict("510300", "沪深300ETF").ok,
    PLAN.codeVerdict("123270", "盛德转债").why);
  chk("①c B 股 / 退市 / 非 6 位仍拒（原有口径不回退）",
    !PLAN.codeVerdict("900939", "汇丽B").ok && !PLAN.codeVerdict("200011", "深物业B").ok &&
    !PLAN.codeVerdict("002731", "萃华退").ok && !PLAN.codeVerdict("60051", "短码").ok);
}

/* ---------------- 2. 链的增 / 删 / 补段（文本手术） ---------------- */
console.log("\n2. 链的增 / 删 / 补段");
{
  const HEAD = 'const PRESETS = {\n  a: {\n    label: "A",\n    segOrder: ["甲"],\n    stocks: [\n      {name:"旧", code:"600001", seg:"甲", note:"x", def:true}\n    ]\n  }\n};\nconst SEG_TIER = {\n  a: { "甲": "mid" }\n};\n';
  const key = PC.autoKey("测试行业");
  const line = PE.entryLine({ name: "新", code: "600002", seg: "测试行业", note: "n", def: false, board: "main", auto: "chainfill", added: "2026-11-11" });
  const a = PC.appendChain(HEAD, key, { label: PC.autoLabel("测试行业"), seg: "测试行业", lines: [line] });
  let P = null; try { P = PE.readPresets(a).P; } catch (e) { P = null; }
  chk("② 新建链：key 确定性（同行业同 key）/ ASCII / label 带 🧩",
    /^auto_[0-9a-f]{8}$/.test(key) && PC.autoKey("测试行业") === key && PC.autoLabel("测试行业").indexOf("🧩") === 0, key);
  chk("②b 新文本能 parse、新链落位、旧链逐字节未动",
    !!P && !!P[key] && P[key].stocks.length === 1 && P[key].segOrder[0] === "测试行业" &&
    a.indexOf('{name:"旧", code:"600001", seg:"甲", note:"x", def:true}') >= 0);
  chk("②c SEG_TIER 登记为 null（有意不分层），且**不多不少**正好这一段",
    (() => { const T = PE.readPresets(a).T; return T[key] && Object.keys(T[key]).length === 1 && T[key]["测试行业"] === null; })());
  let dup = false; try { PC.appendChain(a, key, { label: "x", seg: "y", lines: [line] }); } catch (e) { dup = true; }
  chk("②d 同一 key 再建一次 ⇒ **抛错**（幂等靠调用方先查，不静默重复）", dup);
  const b = PC.appendSeg(a, "a", "乙");
  const Pb = PE.readPresets(b);
  chk("②e 给已有链补段：segOrder + SEG_TIER 同步增加，旧段不动",
    Pb.P.a.segOrder.indexOf("乙") >= 0 && Pb.T.a["乙"] === null && Pb.P.a.segOrder.indexOf("甲") >= 0);
  const d = PC.dropChain(b, key);
  const Pd = PE.readPresets(d.text);
  chk("②f 删链：PRESETS 与 SEG_TIER 一起消失，其他链不受影响",
    d.dropped && !Pd.P[key] && !Pd.T[key] && Pd.P.a.stocks.length === 1 && Pd.P.a.segOrder.indexOf("乙") >= 0);
  chk("②g 删不存在的链 ⇒ `dropped:false`（不抛、不猜）", PC.dropChain(d.text, key).dropped === false);
  /* 回归：上一版在「最后一条链后还有悬空注释」的模板上多插了一个逗号 ⇒ 整份文件语法错（本轮实测） */
  const HEAD2 = 'const PRESETS = {\n  a: { label: "A", segOrder: ["甲"], stocks: [{name:"旧", code:"600001", seg:"甲", note:"x", def:true}] }\n  /* 悬空注释：vna 链删除后的残留 */\n};\nconst SEG_TIER = {\n  a: { "甲": "mid" }\n};\n';
  let ok2 = true;
  try { PE.readPresets(PC.appendChain(HEAD2, PC.autoKey("另一行业"), { label: "x", seg: "另一行业", lines: [line] })); } catch (e) { ok2 = false; }
  chk("②h ★ 回归：末尾有悬空注释时也不多插逗号（否则 `*,` ⇒ Unexpected token ','）", ok2);
  /* 空自动链清理：全部条目都过期才删；Set/对象两种"已过期集合"口径都要认（写错过一次 ⇒ 永不删 ⇒ segOrder 空段红） */
  const Pauto = {}; Pauto[PC.autoKey("甲行业")] = { label: "x", segOrder: ["甲行业"], stocks: [{ code: "600001", seg: "甲行业", auto: "chainfill" }] };
  Pauto.a = { label: "A", segOrder: ["甲"], stocks: [{ code: "600002", seg: "甲" }] };
  const e1 = PLAN.emptyAutoChains(Pauto, new Set(["600001"]), {});
  const e2 = PLAN.emptyAutoChains(Pauto, { "600001": 1 }, { "600001": 1 });
  chk("②i 空自动链清理：全部条目过期 ⇒ 可删（Set/对象都认）；今天又上榜 ⇒ 不删；手工链永不在名单",
    e1.length === 1 && e1[0] === PC.autoKey("甲行业") && e2.length === 0, JSON.stringify(e1));
}

/* ---------------- 3. 行业落点三级 ---------------- */
console.log("\n3. 行业落点（已映射 / 段缺失 / 自动建链）");
{
  const P = { a: { label: "A", segOrder: ["甲"], stocks: [] } };
  const r1 = PLAN.resolvePlacement("测试行业", P);
  chk("③ 未映射 ⇒ newChain，key/label 确定", r1.kind === "newChain" && r1.key === PC.autoKey("测试行业"));
  const P2 = Object.assign({}, P); P2[PC.autoKey("测试行业")] = { label: "x", segOrder: ["测试行业"], stocks: [] };
  chk("③b 已有同名自动链 ⇒ 复用（kind=chain，不再新建）", PLAN.resolvePlacement("测试行业", P2).kind === "chain");
  const plan = PLAN.planPlacements([{ code: "600001", name: "甲", srcDay: "2026-11-10" }], { "600001": { ind: "测试行业" } }, P);
  chk("③c 一批候选都落到**同一条**新链（不重复建）且 entries 都指向它",
    !plan.error && Object.keys(plan.newChains).length === 1 && plan.items.length === 1 && plan.items[0].kind === "newChain");
  const unm = PLAN.planPlacements([{ code: "600002", name: "乙" }], {}, P);
  chk("③d 取不到行业 ⇒ unmapped（不猜、不建「未知」链）", unm.unmapped.length === 1 && unm.items.length === 0);
  /* ★ 2026-11-29：hybk 是 f100 的 **8 字节截断** ⇒ 唯一前缀归一；f100 被掐时用榜单行业（不发请求）——事故：push2 全族 ECONNRESET ⇒ 补链器整轮中止、11-26/27 一条没补（`chain_fill.json` 停在 11-25） */
  chk("③g 行业归一：唯一前缀视为同一行业；对不齐/不存在 ⇒ null（不猜）", IND.resolve("光学光电").chain === "consumer" && IND.resolve("汽车零部").chain === "auto" && IND.resolve("ZZ不存在行业") === null);
  let calls = 0, urls = []; const gi = u => { calls++; urls.push(u); return new Promise(() => {}); };
  CIND.fetchInd(["600001"], gi, { "600001": "半导体" }); const callsKnown = calls; CIND.fetchInd(["600001", "600002"], gi, { "600001": "半导体" });
  chk("③h 已知行业**一个请求都不发**；混合时只对未知代码发 1 次，URL 里不含已知代码", callsKnown === 0 && calls === 1 && urls[0].indexOf("600002") >= 0 && urls[0].indexOf("600001") < 0);
  const many = []; for (let i = 0; i < PLAN.MAX_NEW_CHAINS + 1; i++) many.push({ code: "6000" + String(10 + i).padStart(2, "0"), name: "x" });
  const inds = {}; many.forEach((c, i) => { inds[c.code] = { ind: "行业" + i }; });
  chk("③e 新链 > 上限 ⇒ 返回 error（拒绝写盘，不静默灌池）", !!PLAN.planPlacements(many, inds, P).error);
}

/* ---------------- 4. 次新待日线名单 ---------------- */
console.log("\n4. 次新待日线（入池但不伪装有数据）");
{
  const now = new Date("2026-11-11T15:05:00+08:00");
  const dates = ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10"];
  const pd1 = PLAN.pendingDecide({ list: "2026-11-06" }, now, { dates: dates, nextOpen: () => "2026-11-12" });
  chk("④ 上市 5 天 + 日线不足 21 根 ⇒ 收进待日线，并给到日期",
    pd1.pending === true && /^\d{4}-\d{2}-\d{2}$/.test(pd1.until || "") && pd1.days >= 4, JSON.stringify(pd1));
  chk("④b 上市 >60 天仍取不到 ⇒ **不收**（按现状拒收，不把停牌/数据源缺口算成次新）",
    PLAN.pendingDecide({ list: "2026-08-01" }, now, { dates: dates }).pending === false);
  chk("④c 上市日缺失 ⇒ 不收（判不了不许猜）", PLAN.pendingDecide({ list: null }, now, { dates: dates }).pending === false);
  const miss = ["600001", "600002", "600003"], map = { "600001": { list: "2026-11-06", days: 5, until: "2026-12-04" } };
  const ex = PLAN.pendingExempt(["600001", "600002", "600003"], miss, map, new Date("2026-11-11T12:00:00+08:00"));
  chk("④d 豁免计数：名单内 1 只抵掉 1 只 ⇒ n=2，且名单本身无违例", ex.n === 2 && ex.pending === 1 && ex.bad.length === 0, JSON.stringify(ex));
  const badMap = { "600001": { list: "2026-11-06", days: 99, until: "2026-10-01" }, "999999": { list: "2026-11-01", days: 1, until: "2026-12-01" } };
  const ex2 = PLAN.pendingExempt(["600001"], ["600001"], badMap, new Date("2026-11-11T12:00:00+08:00"));
  chk("④e 名单违例要判负：days>60 / until 过期 / 不在池，三类都点名",
    ex2.bad.length >= 3, ex2.bad.slice(0, 3).join(" / "));
  const many = {}; for (let i = 0; i < PLAN.PENDING_CAP + 1; i++) many["6000" + String(i).padStart(2, "0")] = { list: "2026-11-01", days: 1, until: "2026-12-01" };
  chk("④f 名单超过上限 ⇒ 判负（提醒人看 IPO/取数异常）",
    PLAN.pendingExempt(Object.keys(many), [], many, now).bad.some(x => /上限/.test(x)));
}

/* ---------------- 5. T-1 补漏读存档 ---------------- */
console.log("\n5. T-1 补漏（读最终存档）");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-catch-"));
  fs.mkdirSync(path.join(tmp, "lhb"));
  fs.writeFileSync(path.join(tmp, "lhb", "20261110.json"), JSON.stringify({ day: "2026-11-10",
    zt: { rows: [{ code: "600001", name: "甲" }] }, zb: { rows: [] }, lhb: { day: "2026-11-10", rows: [{ code: "600002", name: "乙" }] } }), "utf8");
  fs.writeFileSync(path.join(tmp, "lhb", "20261109.json"), JSON.stringify({ day: "2026-11-08", zt: { rows: [] } }), "utf8");
  const a = CATCH.readArchive(tmp, "2026-11-10");
  chk("⑤ 读到当日最终存档：zt/lhb 都在，且带 day",
    !!a && a.day === "2026-11-10" && a.zt.rows.length === 1 && a.lhb.rows.length === 1);
  chk("⑤b 文件里的 day 与文件名不符 ⇒ **当缺档**（绝不拿错标数据冒充）", CATCH.readArchive(tmp, "2026-11-09") === null);
  chk("⑤c 缺档 / 非法日期 ⇒ null（调用方走实取兜底，不编数据）",
    CATCH.readArchive(tmp, "2026-11-07") === null && CATCH.readArchive(tmp, "bad") === null);
  chk("⑤d T-1 = 交易日历里严格早于今天的最后一个交易日（注入日历，周末自动回退）",
    CATCH.prevTradingDay(tmp, "2026-11-11", ["2026-11-06", "2026-11-09", "2026-11-10"]) === "2026-11-10" &&
    CATCH.prevTradingDay(tmp, "2026-11-09", ["2026-11-06", "2026-11-09"]) === "2026-11-06");
  const pa = CATCH.prevArchive(tmp, "2026-11-11", ["2026-11-10"]);
  chk("⑤e prevArchive 命中 ⇒ source 可用；指定一个没有存档的日子 ⇒ missing（带原因）",
    !!pa.archive && pa.day === "2026-11-10" &&
    CATCH.prevArchive(tmp, "2026-11-06", ["2026-11-05"]).missing === true);
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ---------------- 6. 接线 ---------------- */
console.log("\n6. 接线（调用方真的用上了这些能力）");
{
  const CF = read("src/server/chain_fill.js"), PG = read("src/server/pool_guard.js"), CLI = read("src/server/chain_fill_cli.js");
  const CC = require(path.join(ROOT, "src", "server", "close_chain.js"));
  chk("⑥ chainfill 仍是收盘链**第一步**（新代码必须被同一条链的 bars/character/cyq 覆盖）", CC.KEYS.indexOf("chainfill") === 0, CC.KEYS.slice(0, 3).join(" → "));
  chk("⑥b 补链器 require 了三个新模块，且没有自己抄一份涨停池接口",
    CF.indexOf('require("./chain_fill_plan.js")') >= 0 && CF.indexOf('require("./chain_fill_catchup.js")') >= 0 &&
    CF.indexOf('require("../shared/presets_chain.js")') >= 0 && CF.indexOf("push2ex.eastmoney.com") < 0);
  chk("⑥c 补漏/存档模式真的接线（archives + noCatchup + 前一日补漏分支）",
    CF.indexOf("o.archives") >= 0 && CF.indexOf("noCatchup") >= 0 && CF.indexOf("prevArchive") >= 0 && CF.indexOf("catchup") >= 0);
  chk("⑥d CLI 已拆出且语义不变（参数闸门**只有一份**在 chain_fill.js 的 require.main 块；CLI 不读 argv/cli_flags）",
    CF.indexOf('"--archive"') >= 0 && CF.indexOf('"--no-catchup"') >= 0 && CF.indexOf('"--drop"') >= 0 &&
    CF.indexOf("chain_fill_cli.js") >= 0 && CLI.indexOf("process.argv.slice(2)") < 0 && CLI.indexOf("require(\"../shared/cli_flags.js\")") < 0,
    "chain_fill.js " + CF.split("\n").length + " 行");
  chk("⑥e `_pure` 仍导出旧断言用到的全部纯函数（test_lhb §7 不用改）",
    typeof PLAN._pure.codeVerdict === "function" && typeof PLAN._pure.mergeCandidates === "function" &&
    typeof PLAN._pure.noteOf === "function" && typeof PLAN._pure.scanAuto === "function" &&
    typeof PLAN._pure.cutoffOf === "function" && typeof PLAN._pure.syncDeploy === "function" &&
    typeof require(path.join(ROOT, "src/server/chain_fill.js"))._pure.codeVerdict === "function");
  chk("⑥f `pool_guard` 排除待日线名单（否则补池后每天白跑 fin/股性生成器）",
    PG.indexOf("chain_fill_plan.js") >= 0 && PG.indexOf("pendMap[c]") >= 0);
  chk("⑥g 待日线文件名唯一（`pool_pending.json`，与 pack/测试读同一份）", PLAN.PENDING_FILE === "pool_pending.json");
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
