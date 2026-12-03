#!/usr/bin/env node
/* =============================================================================
 * test_lhb_youzi.js — `/api/lhb` 同日游资聚合的离线守卫（2026-11-30 新增）
 *
 * 覆盖：
 *   ① `build(summary)`：A/B 进 seats、C-低进 lowConf、byCode 只保留有标签的票；
 *   ② `attach`：滞后/未发布 ⇒ ok:false + 原因（不抛）；同日 ⇒ 写进 payload.lhb.youzi；
 *   ③ 超时 ⇒ ok:false「统计中」，**不抛**（底层 Promise 继续跑，下一次命中缓存）；
 *   ④ 失败 ⇒ ok:false 带原因；
 *   ⑤ 体积：60 只票 + 40 个席位级别下序列化 < 40 KB（gzip 后约 1/8）。
 *
 * 零网络（summary 注入）。判据：node test/test_lhb_youzi.js
 * ==========================================================================*/
"use strict";
const path = require("path");
const Y = require(path.resolve(__dirname, "..", "src", "server", "lhb_youzi.js"));
const LR = require(path.resolve(__dirname, "..", "src", "fetch", "lhb_rank.js"));
const YS = require(path.resolve(__dirname, "..", "src", "server", "youzi_rank.js"));
const YA = require(path.resolve(__dirname, "..", "src", "server", "youzi_active.js"));
const YL = require(path.resolve(__dirname, "..", "src", "fetch", "youzi_seats_live.js"));
const YSY = require(path.resolve(__dirname, "..", "src", "server", "youzi_sync.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

const TAG_AB = { cats: ["youzi"], alias: "章盟主", conf: "A", tag: "章盟主" };
const TAG_C = { cats: ["quant"], alias: null, conf: "C", tag: "量化基金" };
const row = (name, buy, tag) => ({ name: name, buy: buy, sell: 0, youzi: tag });
function summaryFixture(nStocks) {
  const byCode = {};
  for (let i = 0; i < nStocks; i++) {
    const code = String(600000 + i);
    /* 只有第一只票有 A/B 席位；其余只有未标注席位 ⇒ byCode 里不该出现 */
    const buy = i === 0 ? [row("国泰海通证券股份有限公司上海长宁区江苏路证券营业部", 1e8, TAG_AB), row("某某证券股份有限公司某路证券营业部", 2e7, null)]
      : [row("某某证券股份有限公司某路证券营业部", 2e7, null)];
    byCode[code] = { groups: [{ buy: buy, sell: [] }] };
  }
  if (byCode["600001"]) byCode["600001"].groups.push({ buy: [row("低置信席位", 3e7, TAG_C)], sell: [] });
  return { ok: true, day: "2026-11-30", cached: false, partial: false, stocks: nStocks, rows: nStocks * 4,
    ab: [{ name: "国泰海通证券股份有限公司上海长宁区江苏路证券营业部", alias: "章盟主", cats: ["youzi"], conf: null,
      buy: 1e8, sell: 0, net: 1e8, n: 1, codes: ["600000"] }],
    low: [{ name: "低置信席位", alias: null, cats: ["quant"], conf: "C", buy: 3e7, sell: 0, net: 3e7, n: 1, codes: ["600001"] }],
    byCode: byCode };
}

(async () => {
  console.log("=== 1. build 形状 ===");
  {
    const b = Y.build(summaryFixture(3));
    chk("① A/B 进 seats（aN=1）、C-低进 lowConf（cN=1）、字段齐全",
      b.ok && b.aN === 1 && b.cN === 1 && b.seats[0].alias === "章盟主" && b.lowConf[0].conf === "C" &&
      b.seats[0].codes[0] === "600000" && b.lowConf[0].buy === 3e7, JSON.stringify({ aN: b.aN, cN: b.cN }));
    chk("② byCode 只保留**有标签**的票（600000 有章盟主；其余票只有未标注席位 ⇒ 不进）",
      !!b.byCode["600000"] && b.byCode["600000"].aN === 1 && b.byCode["600000"].topAlias === "章盟主" &&
      !b.byCode["600002"], Object.keys(b.byCode).join(","));
    chk("③ 未标注席位不产生 aN/cN（600001 只有 C，故 aN=0/cN=1）",
      b.byCode["600001"] && b.byCode["600001"].aN === 0 && b.byCode["600001"].cN === 1);
    chk("④ 体积：60 只票时序列化 < 40 KB（gzip 后约 1/8）",
      Buffer.byteLength(JSON.stringify(Y.build(summaryFixture(60)))) < 40 * 1024,
      (Buffer.byteLength(JSON.stringify(Y.build(summaryFixture(60)))) / 1024).toFixed(1) + " KB");
  }

  console.log("\n=== 2. attach：状态分支 ===");
  {
    const p0 = { lhb: { day: "2026-11-27", sameDay: false, rows: [] } };
    const r0 = await Y.attach(p0, { summary: () => Promise.reject(new Error("不该被调用")) });
    chk("① 榜单滞后 ⇒ ok:false + 原因，且**不调** summary（不拿昨天的榜单算今天的游资）",
      r0 && r0.ok === false && /滞后/.test(r0.why) && p0.lhb.youzi === r0);
    const p1 = { lhb: { day: null, sameDay: false, rows: [] } };
    const r1 = await Y.attach(p1, { summary: () => Promise.reject(new Error("不该被调用")) });
    chk("② 未发布 ⇒ ok:false + 原因", r1 && r1.ok === false && /未发布/.test(r1.why));

    const p2 = { lhb: { day: "2026-11-30", sameDay: true, count: 3, rows: [] } };
    const r2 = await Y.attach(p2, { summary: () => Promise.resolve(summaryFixture(2)) });
    chk("③ 同日 ⇒ 写进 payload.lhb.youzi（ok/aN/seats/byCode 都在）",
      r2 && r2.ok === true && p2.lhb.youzi === r2 && r2.aN === 1 && !!r2.byCode["600000"]);

    const p3 = { lhb: { day: "2026-11-30", sameDay: true, rows: [] } };
    const r3 = await Y.attach(p3, { summary: () => Promise.resolve({ ok: false, error: "批量取数失败" }) });
    chk("④ 失败 ⇒ ok:false 带原因（页面显示原因，不空白）",
      r3 && r3.ok === false && /批量取数失败/.test(r3.why));

    const p4 = { lhb: { day: "2026-11-30", sameDay: true, rows: [] } };
    const r4 = await Y.attach(p4, { timeoutMs: 30, summary: () => new Promise(() => { }) });
    chk("⑤ 超时 ⇒ ok:false「统计中」且**不抛**（底层还在跑，下一次刷新可见）",
      r4 && r4.ok === false && /统计中/.test(r4.why));
    chk("⑥ 没有 lhb 字段 ⇒ 返回 null（不抛）", (await Y.attach({}, {})) === null && (await Y.attach(null, {})) === null);
  }

  /* ==================== 7. 胜率/活跃席位（2026-12-03）：归一化 + join + 截断 + 存档 ==================== */
  console.log("\n=== 7. rank 归一化 / join / 截断 / 存档 ===");
  {
    const name = "某某证券股份有限公司上海长宁区江苏路证券营业部";
    const a = LR.normActive({ id: "1", name: name, code: "sz000158;sh600410", stockName: "常山北明;华胜天成", buyAmt: "305545223" });
    chk("⑦a activeseat 归一：金额转数字、代码去市场前缀、名字归一键", a.buy === 305545223 && a.codes.join(",") === "000158,600410" && a.key === LR.seatKey(name), JSON.stringify(a));
    const w = LR.normWinSeat({ id: "2", name: name, netAmt: "-30401", winRate: "0.5833", stockList: "[{\"code\":\"sz002872\",\"name\":\"天圣制药\"}]" });
    chk("⑦b winseat 归一：胜率 0–1、净额可为负、stockList 解析", w.winRate === 0.5833 && w.net === -30401 && w.stocks[0].code === "002872");
    const b = LR.normWinBuy({ code: "sz000034", name: "神州数码", netAmt: "87508743.1", upRate: "8.25", bAmt: "1", sAmt: "0", winNum: "1", branchList: "[{\"id\":\"X\",\"name\":\"某营业部\",\"netAmt\":1,\"winRate\":0.625}]" });
    chk("⑦c winbuy 归一：branchList 带胜率、代码去前缀", b.code === "000034" && b.branches[0].winRate === 0.625 && b.upPct === 8.25);
    chk("⑦d 空/坏行返回 null（不造行）", LR.normActive({}) === null && LR.normWinSeat(null) === null && LR.normWinBuy({ name: "x" }) === null);
    const idx = LR.winRateIndex({ winSeats: [ { key: LR.seatKey(name), winRate: 0.5, name: name }, { key: LR.seatKey(name), winRate: 0.8, name: name } ] });
    chk("⑦e 胜率索引：同名取更高那条（不求和）", idx[LR.seatKey(name)].winRate === 0.8);
    const seats = [{ name: name, buy: 1, sell: 0, net: 1 }, { name: "未命中营业部", buy: 1, sell: 0, net: 1 }];
    Y.joinWinRate(seats, idx);
    chk("⑦f join：命中的席位带 winRate，未命中的不加字段（也不补 0）", seats[0].winRate === 0.8 && seats[1].winRate === undefined);
    const many = { ok: true, day: "2026-12-03", fetchedAt: 1, active: Array.from({ length: 30 }, (_, i) => ({ name: "S" + i })), winSeats: Array.from({ length: 40 }, (_, i) => ({ name: "W" + i, winRate: 0.5 })), winBuys: Array.from({ length: 30 }, (_, i) => ({ code: String(i) })), errors: [] };
    const rk = Y.rankOf(many);
    chk("⑦g rankOf 截断：active ≤15 / winSeats ≤20 / winBuys ≤15", rk.active.length === 15 && rk.winSeats.length === 20 && rk.winBuys.length === 15);
    const p5 = { lhb: { day: "2026-12-03", sameDay: true, rows: [], count: 1 } };
    const y5 = await Y.attach(p5, { summary: () => Promise.resolve(summaryFixture(3)), rank: many, save: false });
    chk("⑦h attach 带 rank 后体积仍 < 40 KB（三块都截断）", y5.ok === true && JSON.stringify(y5).length < 40 * 1024, JSON.stringify(y5).length + " B");
    const tmp2 = require("fs").mkdtempSync(require("os").tmpdir() + "/yz-");
    const w1 = YS.saveIfMissing(tmp2, "2026-12-03", many);
    const w2 = YS.saveIfMissing(tmp2, "2026-12-03", many);
    const back = YS.read(tmp2, "2026-12-03");
    chk("⑦i 存档：首次写、第二次跳过（幂等）、读回 day 一致", w1.saved === true && w2.saved === false && back.day === "2026-12-03" && (back.active || []).length === 30);
    chk("⑦j 存档：失败不抛（rank 不可用 ⇒ saved:false）", YS.saveIfMissing(tmp2, "2026-12-03", { ok: false }).saved === false);
    require("fs").rmSync(tmp2, { recursive: true, force: true });
  }

  /* ==================== 8. 高频活跃席位（2026-12-03，免费挖掘）：过滤/阈值/标签/落盘 ==================== */
  console.log("\n=== 8. 高频活跃席位（免费挖掘） ===");
  {
    const fs2 = require("fs"), os2 = require("os"), path2 = require("path");
    const tmp3 = fs2.mkdtempSync(path2.join(os2.tmpdir(), "yzact-"));
    const sdir = path2.join(tmp3, "lhb", "seats"); fs2.mkdirSync(sdir, { recursive: true });
    const knownName = Object.keys(require(path2.resolve(__dirname, "..", "src", "shared", "youzi_seats.js")).seats)[0];
    const mk = (day, rows) => fs2.writeFileSync(path2.join(sdir, day + ".json"), JSON.stringify({ day: day, buy: rows, sell: [] }));
    const A = { name: "某某证券股份有限公司测试路证券营业部", code: "1", stock: "600000", buy: 2e8, sell: 0 };
    const B = { name: "中小投资者", code: "2", stock: "600000", buy: 9e8, sell: 0 };
    const C = { name: "深股通专用", code: "3", stock: "600000", buy: 9e8, sell: 0 };
    const D = { name: "机构专用", code: "4", stock: "600000", buy: 9e8, sell: 0 };
    const E = { name: knownName, code: "5", stock: "600000", buy: 9e8, sell: 0 };
    const F = { name: "少上榜营业部", code: "6", stock: "600000", buy: 5e8, sell: 0 };
    for (let i = 1; i <= 5; i++) mk("2026120" + i, [A, B, C, D, E].concat(i <= 2 ? [F] : []));
    const m = YA.mine(tmp3, {});
    chk("⑧a 挖掘：只剩「新面孔且达标」的 1 席（股通/机构/中小投资者/名单已覆盖全部剔除）", m.ok && m.n === 1 && Object.keys(m.seats).length === 1, JSON.stringify(Object.keys(m.seats)));
    const only = Object.values(m.seats)[0];
    chk("⑧b 达标条件：days=5 / net=10 亿（5 天各 2 亿）", only.days === 5 && Math.round(only.net / 1e8) === 10);
    chk("⑧c 阈值可调：minDays=6 时 0 条（5 天不够）", YA.mine(tmp3, { minDays: 6 }).n === 0);
    chk("⑧d 阈值可调：minNet=20 亿时 0 条", YA.mine(tmp3, { minNet: 2e9 }).n === 0);
    const emptyDir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "yzact0-"));
    chk("⑧e 无席位档/不足 3 天 ⇒ ok:false + 原因（不挖、不猜）", (() => { const r = YA.mine(emptyDir, {}); return r.ok === false && /席位档/.test(String(r.why || "")); })());
    const w = YA.write(tmp3, m); YA._reset();
    chk("⑧f 落盘：data/youzi/active_YYYYMMDD.json 写成功，load 读回同一条", fs2.existsSync(w) && Object.keys(YA.load(tmp3)).length === 1);
    const tag = YA.tagOf(only.name, tmp3);
    chk("⑧g 标签诚实：cats=[active] / conf=C / tag=高频活跃（**不叫游资**）", tag && tag.cats[0] === "active" && tag.conf === "C" && tag.tag === "高频活跃" && tag.days === 5);
    chk("⑧h 未命中的席位 ⇒ null（不补标）", YA.tagOf("不存在的营业部", tmp3) === null);
    const f1 = YA.ensureFresh(tmp3, {}), f2 = YA.ensureFresh(tmp3, {});
    chk("⑧i ensureFresh 幂等：第一次写/命中、第二次 cached", (f1.ok && f1.cached) || (f1.ok && f1.wrote) ? f2.ok === true && f2.cached === true : false);
    fs2.rmSync(tmp3, { recursive: true, force: true }); fs2.rmSync(emptyDir, { recursive: true, force: true });
  }

  /* ==================== 9. 定时同步：覆盖档读取 + 版本门槛 + sync 注入 ==================== */
  console.log("\n=== 9. 定时同步（覆盖档 / 版本门槛 / GitHub API 注入） ===");
  {
    const fs3 = require("fs"), os3 = require("os"), path3 = require("path");
    const t9 = fs3.mkdtempSync(path3.join(os3.tmpdir(), "yzsync-"));
    const ov = path3.join(t9, "youzi", "seats.json");
    const put = (ver, seats) => { fs3.mkdirSync(path3.dirname(ov), { recursive: true }); fs3.writeFileSync(ov, JSON.stringify({ version: ver, source: "t", seats: seats })); YL._reset(); };
    put("2026-06-24", { "测试营业部A": { cats: ["youzi"], alias: "X", conf: "A" } });
    chk("⑨a 覆盖档版本旧于模块 ⇒ 不生效（返回 null，不抛）", YL.tagOf("测试营业部A", t9) === null);
    put("2099-01-01", { "测试营业部A": { cats: ["youzi"], alias: "X", conf: "A" } });
    const hit = YL.tagOf("测试营业部A", t9);
    chk("⑨b 覆盖档版本新 ⇒ 生效，形状与模块一致（cats/alias/conf + from=live）", !!hit && hit.cats[0] === "youzi" && hit.alias === "X" && hit.conf === "A" && hit.from === "live");
    chk("⑨c 未命中 ⇒ null（不补标）", YL.tagOf("不存在的营业部", t9) === null);
    fs3.writeFileSync(ov, "{坏 JSON"); YL._reset();
    chk("⑨d 坏 JSON ⇒ null（不抛、不装死）", YL.tagOf("测试营业部A", t9) === null);
    /* --- syncOnce：注入 fetch/run，零网络 --- */
    const shaA = "a".repeat(40), shaB = "b".repeat(40);
    const commits = (sha) => Promise.resolve([{ sha: sha, commit: { committer: { date: "2026-12-04T00:00:00Z" } } }]);
    const contents = (csv) => Promise.resolve({ content: Buffer.from(csv).toString("base64") });
    const stub = (sha, csv) => (url) => (url.indexOf("/commits") >= 0 ? commits(sha) : contents(csv));   /* 按 URL 分派：提交 vs 内容 */
    const csv0 = "营业部全称,游资标签,标签类型,置信度\n某营业部,某游资,游资,A-高\n";
    const mk = (f, runImpl) => YSY.syncOnce({ dir: t9, fetch: f, run: runImpl, dry: false });
    const r1 = await mk(stub(shaA, csv0), () => "");
    chk("⑨e 首次（无记录）⇒ 下载 + 调更新器 + 写 upstream.json", r1.ok === true && !!YSY.readMeta(t9).sha && fs3.existsSync(YSY.incomingOf(t9, shaA)));
    const r2 = await mk(stub(shaA, csv0), () => { throw new Error("不该再跑更新器"); });
    chk("⑨f 提交未变 ⇒ noop，且**不再调更新器**", r2.ok === true && r2.noop === true);
    const r3 = await mk(stub(shaB, csv0), (args) => { const out = args.find(x => x.indexOf("--out=") === 0).slice(6); fs3.mkdirSync(path3.dirname(out), { recursive: true }); fs3.writeFileSync(out, JSON.stringify({ version: "2026-12-04", seats: { "新面孔营业部": { cats: ["youzi"], alias: null, conf: "C" } } })); return "ok"; });
    chk("⑨g 提交变化 ⇒ 写覆盖档 + upstream.sha 前进", r3.ok === true && YSY.readMeta(t9).sha === shaB && JSON.parse(fs3.readFileSync(ov, "utf8")).seats["新面孔营业部"].conf === "C");
    const before = fs3.readFileSync(ov, "utf8");
    const r4 = await mk(() => Promise.reject(new Error("GitHub 403")), () => "");
    chk("⑨h 取提交失败 ⇒ ok:false + 旧覆盖档一个字节不动", r4.ok === false && /403/.test(r4.why) && fs3.readFileSync(ov, "utf8") === before);
    const r5 = await mk(stub("c".repeat(40), csv0), () => { throw new Error("更新器炸了"); });
    chk("⑨i 更新器失败 ⇒ ok:false + lastError 记录，覆盖档不动", r5.ok === false && /更新器/.test(r5.why) && /更新器炸了/.test(String(YSY.readMeta(t9).lastError || "")));
    fs3.rmSync(t9, { recursive: true, force: true });
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("✗ 套件异常：" + (e && e.message || e)); process.exit(1); });
