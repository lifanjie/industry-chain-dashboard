#!/usr/bin/env node
/* =============================================================================
 * test_sectors_verify.js — 两融"独立第二源"复核的专项测试（全离线，零网络）
 *
 * 为什么单独测：`sectors_verify.js` 的产物是一条**结论**（"与东财口径一致/不一致"），
 * 结论错的方向有两个，而且都不报错：
 *   ① 把**休市日 0 行**当成"不一致" ⇒ 节假日误报数据出错；
 *   ② 拿**已四舍五入到"亿"**的 bal 去比（分辨率 100 万元）⇒ 真差异被抹平成"一致"。
 * 所以这里把三件事钉死：**能不能比（样本/0 行/异常）**、**用什么值比（原始元值）**、**接没接线**。
 *
 * 用法：node test/test_sectors_verify.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");

const SV = require(path.join(DIR, "src", "fetch", "sectors_verify.js"));
const SH = require(path.join(DIR, "src", "core", "snapshot_health.js"));

/* ---------- 固定样本 ---------- */
const rowNamed = (code, bal, abbr) => ({ ROWNUM_: null, opDate: "20260924", rqchl: 0, rqmcl: 0, rqyl: 0, rqylje: null,
  rw: null, rzche: 0, rzmre: 0, rzrqjyzl: null, rzye: bal, securityAbbr: abbr || "", stockCode: code });
/* 位置版（上游若把键名换掉，仍能按 akshare 那套下标读出来） */
const rowPos = (code, bal) => [null, "20260924", 0, 0, 0, null, null, 0, 0, null, bal, "", code];
/* 池：23 只 SSE + 2 只深市（深市必须被 isSSE 过滤掉 —— 官方端点只有上交所） */
const POOL = [];
for (let i = 0; i < 23; i++) POOL.push({ code: "6000" + String(10 + i) });
POOL.push({ code: "000001" }, { code: "300750" });
const SSE_CODES = POOL.map(p => p.code).filter(SV.isSSE);

section("1. 官方明细 URL 构造");
{
  const u = SV.sseDetailUrl("2026-09-24");
  chk("日期去掉横杠（官方要 YYYYMMDD）", /detailsDate=20260924/.test(u));
  chk("tabType=mxtype（明细而非汇总）", /tabType=mxtype/.test(u));
  chk("命中官方主机与路径", u.indexOf("https://" + SV.HOST + "/marketdata/tradedata/queryMargin.do") === 0);
  chk("单页取 2000（实测服务端硬顶，pageNo 无效）", new RegExp("pageHelp.pageSize=" + SV.PAGE_SIZE).test(u) && /pageHelp.pageNo=1/.test(u));
  chk("已带日期的横杠形式也能规范化", /detailsDate=20260924/.test(SV.sseDetailUrl("2026-09-24", 500)));
}

section("2. 官方行解析（具名键优先 + 位置兜底 + 跳过空值）");
{
  const p = SV.parseSSERows([rowNamed("600000", 3623771056, "浦发银行"), rowPos("600004", 329488051),
    { stockCode: "600001", rzye: null }, { stockCode: "", rzye: 5 }, null]);
  chk("具名键读到代码与融资余额", p.map["600000"] === 3623771056);
  chk("位置兜底同样可用", p.map["600004"] === 329488051);
  chk("融资余额为空的标的不入库（不当成 0）", p.map["600001"] === undefined && !("" in p.map));
  chk("计数正确：2 只可用 / 3 行被跳过", p.n === 2 && p.skipped === 3, "n=" + p.n + " skipped=" + p.skipped);
  chk("空输入不抛错", SV.parseSSERows(null).n === 0 && SV.parseSSERows(undefined).n === 0);
}

section("3. 逐只对拍（纯函数）—— 四类结论都要能给出");
{
  const sse = {}; SSE_CODES.forEach(c => { sse[c] = 1000; });
  const em = {}; SSE_CODES.forEach(c => { em[c] = { raw: 1000, bal: 0.00001 }; });   // bal 是"亿"且被四舍五入
  const all = SV.compareMargin("2026-09-24", em, sse, SSE_CODES);
  chk("★ 全部一致 ⇒ ok:true（且用原始元值比，不看四舍五入后的 bal）", all.ok === true && all.n === SSE_CODES.length, "n=" + all.n);
  chk("一致时 maxAbs=0 且无 samples", all.maxAbs === 0 && all.samples.length === 0);

  /* ★ 反向哨兵：只改 bal（亿）而 raw 相同 ⇒ 必须仍然判"一致"。
   *   若实现误用 bal，这一条会红 —— 这正是"拿 100 万元分辨率去比"的防复发断言。 */
  const emBalOnly = {}; SSE_CODES.forEach(c => { emBalOnly[c] = { raw: 1000, bal: 99.99 }; });
  chk("★ 哨兵：bal 被改坏但 raw 正确 ⇒ 仍判一致（证明比的是原始元值）", SV.compareMargin("x", emBalOnly, sse, SSE_CODES).ok === true);

  const bad = Object.assign({}, em); bad[SSE_CODES[0]] = { raw: 1000 - 7 };
  const mm = SV.compareMargin("2026-09-24", bad, sse, SSE_CODES);
  chk("有 1 只不一致 ⇒ ok:false，并点名最差标的", mm.ok === false && mm.mismatch === 1 && mm.worst === SSE_CODES[0] && mm.maxAbs === 7);
  chk("不一致时给出样例（含 em/sse/diff 三个数）", mm.samples.length === 1 && mm.samples[0].diff === 7 && mm.samples[0].em === 993);

  const tiny = SV.compareMargin("d", { "600010": { raw: 1 } }, { "600010": 1 }, ["600010", "000001"]);
  chk("样本不足 ⇒ ok:null（不下结论，既不报 ok 也不报不一致）", tiny.ok === null && /样本仅/.test(tiny.why), tiny.why);
  const none = SV.compareMargin("d", {}, {}, ["000001"]);
  chk("无可比标的 ⇒ ok:null 且说明原因", none.ok === null && none.n === 0, none.why);
  const holiday = SV.compareMargin("d", { "600010": { raw: 1 } }, {}, ["600010"]);
  chk("★ 官方 0 行（休市日）⇒ ok:null，不得判成不一致", holiday.ok === null && holiday.n === 0);
}

section("4. 整条链路（注入 fetchJson，零网络）");
(async () => {
  const mk = codes => { const o = {}; codes.forEach(c => { o[c] = { raw: 5000 }; }); return o; };
  const names = {}; SSE_CODES.forEach(c => { names[c] = 5000; });
  const okRes = await SV.verifyMarginWithSSE("2026-09-24", mk(SSE_CODES),
    { fetchJson: async () => ({ result: SSE_CODES.map(c => rowNamed(c, 5000)), pageHelp: { total: SSE_CODES.length } }), pool: POOL });
  chk("注入官方明细 ⇒ 判定一致，且只统计池内 SSE 标的", okRes.ok === true && okRes.n === SSE_CODES.length && okRes.poolSSE === SSE_CODES.length,
    "n=" + okRes.n + " poolSSE=" + okRes.poolSSE);
  chk("深市标的被排除（官方只有上交所）", okRes.poolSSE === SSE_CODES.length && SSE_CODES.length < POOL.length);

  const empty = await SV.verifyMarginWithSSE("2026-09-25", mk(SSE_CODES), { fetchJson: async () => ({ result: [], pageHelp: { total: 0 } }), pool: POOL });
  chk("★ 官方该日 0 行 ⇒ ok:null 且文案点明休市/未发布", empty.ok === null && /0 行/.test(empty.why), empty.why);

  const boom = await SV.verifyMarginWithSSE("2026-09-24", mk(SSE_CODES), { fetchJson: async () => { throw new Error("socket hang up"); }, pool: POOL });
  chk("★ 官方取数失败 ⇒ ok:null（复核失败绝不拖垮主链路）", boom.ok === null && /取数失败/.test(boom.why), boom.why);

  const noFetch = await SV.verifyMarginWithSSE("2026-09-24", mk(SSE_CODES), { pool: POOL });
  chk("未注入 fetchJson ⇒ ok:null（离线可用，不抛错）", noFetch.ok === null);
  const noDate = await SV.verifyMarginWithSSE(null, mk(SSE_CODES), { fetchJson: async () => ({ result: [] }), pool: POOL });
  chk("无日期（主源未取到）⇒ ok:null", noDate.ok === null);

  const tr = await SV.verifyMarginWithSSE("2026-09-24", mk(SSE_CODES),
    { fetchJson: async () => ({ result: SSE_CODES.map(c => rowNamed(c, 5000)), pageHelp: { total: SSE_CODES.length + 2 } }), pool: POOL });
  chk("官方单页硬顶导致缺行 ⇒ 如实记 truncated（不假装完整）", tr.truncated === 2, "truncated=" + tr.truncated);

  chk("摘要文案区分三态（一致 / 不一致 / 无法判定）",
    /一致/.test(SV.describe(okRes)) && /无法判定/.test(SV.describe(empty)) && /不一致/.test(SV.describe({ ok: false, n: 30, exact: 29, mismatch: 1, maxAbs: 5, worst: "600000" })));
  chk("describe(null) 不抛错", SV.describe(null) === "无结果");

  section("5. 健康横幅接线：板块「沿用旧份」必须变成可见告警");
  {
    const fresh = { serverOk: true, tradeTime: false, snapshot: { ts: new Date().toISOString(), ageSec: 60, count: 792, pool: 792, source: "eastmoney" },
      sectors: { gen: new Date().toISOString(), boardsStale: true, boardsFrom: "2026-09-25T04:56:48+08:00" } };
    const r = SH.assess(fresh);
    chk("★ boardsStale ⇒ 出现「本次未取到」告警（文件新鲜 ≠ 数字是今天抓的）",
      r.items.some(x => x.level === "warn" && /板块资金流本次未取到/.test(x.text)), r.items.map(x => x.text).join(" | "));
    chk("告警里点名沿用的来源日期（读的人能判断新鲜度）", r.items.some(x => /2026-09-25/.test(x.text)));
    chk("告警使整体等级升为 warn（不再报「正常」）", r.level === "warn", r.level);
    const okOne = SH.assess(Object.assign({}, fresh, { sectors: { gen: new Date().toISOString() } }));
    chk("未标 stale（本次真抓到）⇒ 不出现该告警", !okOne.items.some(x => /本次未取到/.test(x.text)));
    /* 两融官方复核结论：一致记 ok（安静）、不一致必须响亮、无法判定不打扰 */
    const mvBad = SH.assess(Object.assign({}, fresh, { sectors: { gen: new Date().toISOString(), marginVerify: false } }));
    chk("★ marginVerify=false ⇒ error 级告警（东财口径可能已变更）", mvBad.level === "error" && mvBad.items.some(x => /与上交所官方明细不一致/.test(x.text)), mvBad.headline);
    const mvOk = SH.assess(Object.assign({}, fresh, { sectors: { gen: new Date().toISOString(), marginVerify: true } }));
    chk("marginVerify=true ⇒ 只记一条 ok，不升级等级", mvOk.items.some(x => x.level === "ok" && /逐只复核一致/.test(x.text)) && !mvOk.items.some(x => /不一致/.test(x.text)));
    const mvNull = SH.assess(Object.assign({}, fresh, { sectors: { gen: new Date().toISOString(), marginVerify: null } }));
    chk("marginVerify=null（休市/接口不通）⇒ 不产生任何两融复核告警", !mvNull.items.some(x => /复核|不一致/.test(x.text)));
    /* ★ 板块**第二源**（腾讯）落地的轮次：数据是新的，但口径与覆盖都不同 ⇒ 必须点名 */
    const tx = SH.assess(Object.assign({}, fresh, { sectors: { gen: new Date().toISOString(), boardsSrc: "tencent" } }));
    chk("★ boardsSrc=tencent ⇒ 横幅点名「腾讯降级源 + 别与平时直接比」",
      tx.items.some(x => x.level === "warn" && /腾讯降级源/.test(x.text) && /别与平时直接比/.test(x.text)), tx.items.map(x => x.text).join(" | "));
    const txMix = SH.assess(Object.assign({}, fresh, { sectors: { gen: new Date().toISOString(), boardsSrc: "eastmoney+tencent" } }));
    chk("半东财半腾讯（eastmoney+tencent）同样要点名", txMix.items.some(x => /腾讯降级源/.test(x.text)));
    const emOnly = SH.assess(Object.assign({}, fresh, { sectors: { gen: new Date().toISOString(), boardsSrc: "eastmoney" } }));
    chk("boardsSrc=eastmoney ⇒ 不产生该告警（不误报）", !emOnly.items.some(x => /腾讯降级源/.test(x.text)));
  }

  section("6. 接线静态守卫（防止只加模块、不接线）");
  {
    const src = fs.readFileSync(path.join(DIR, "src", "fetch", "fetch_sectors.js"), "utf8");
    chk("fetch_sectors 真的调用了复核并落入数据包", /SV\.verifyMarginWithSSE\(/.test(src) && /verify: verify/.test(src));
    chk("复核结果同时进 meta（供 /api/health 读）", /marginVerify:/.test(src));
    const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    chk("server.js 把 boardsStale 透出给前端", /boardsStale/.test(srv) && /boardsFrom/.test(srv));
    /* ★ 2026-10-02：面板渲染（表旁的 stale / 降级源说明）已搬进**两页共用**的 `sectors_view.js`
     *   （用户点名「手机端添加资金纵深入口」，不抽就得写第二份渲染）⇒ 判据跟着代码走，别再读 dashboard_app.js。
     * ★ 2026-11-11：IA/UI 重构把渲染与交互**再搬一层**到 `sectors_panel.js`（`sectors_view.js` 只剩入口适配），
     *   ⇒ 判据继续跟着代码走：读实现文件，断言本身一个字没放宽（仍是"表旁必须有 stale / 降级源说明"）。 */
    const dash = fs.readFileSync(path.join(DIR, "public", "js", "sectors_panel.js"), "utf8");
    chk("★ 面板表旁边有 stale 说明（不只依赖横幅）", /meta\.boardsStale === true/.test(dash) && /本次未取到/.test(dash));
    const mob = fs.readFileSync(path.join(DIR, "public", "js", "mobile_app.js"), "utf8");
    chk("手机端复用同一健康判定（故 inherit 该告警）", /SnapHealth/.test(mob));
    /* ★ 板块第二源（腾讯）：接线 + 表旁标注，防止"只加了个函数没人调" */
    chk("fetch_sectors 真的接了第二源（调 fetchBoardsTencent + 用 mergeBoards）", /fetchBoardsTencent\(/.test(src) && /mergeBoards\(/.test(src));
    chk("第二源的来源写进 SECTORS_META（供 /api/health 读）", /boardsSrc:/.test(src));
    chk("server.js 把 boardsSrc 透出给前端", /boardsSrc/.test(srv));
    chk("★ 面板表旁边也标注了腾讯降级源（不只依赖横幅）", /腾讯降级源/.test(dash));
  }

  section("7. 板块第二源（腾讯）：URL / 映射 / 逐列表合并（纯函数 + 注入抓取，零网络）");
  {
    const FS = require(path.join(DIR, "src", "fetch", "fetch_sectors.js"));
    /* 纯函数住在 boards_fallback.js（fetch_sectors 只做注入与接线）—— 两边都直接测 */
    const BFB = require(path.join(DIR, "src", "fetch", "boards_fallback.js"));
    chk("fetch_sectors 转出的纯函数与 boards_fallback 同源（不是第二份实现）",
      FS.txBoardRow === BFB.txBoardRow && FS.mergeBoards === BFB.mergeBoards && FS.tencentBoardUrl === BFB.tencentBoardUrl);
    const u = BFB.tencentBoardUrl("hy", 100);
    chk("URL 带 board_type / offset / count", /board_type=hy/.test(u) && /offset=100/.test(u) && /count=100/.test(u), u);
    chk("行业与概念用不同的 board_type", /board_type=hy/.test(FS.tencentBoardUrl("hy", 0)) && /board_type=gn/.test(FS.tencentBoardUrl("gn", 0)));
    const row = FS.txBoardRow({ name: "食品饮料", code: "pt01801120", zdf: "-1.30", zljlr: "-134968.14", turnover: "2383069", lzg: { name: "泉阳泉" } });
    chk("★ 主力净额 万元 → 亿元（-134968.14 → -13.5 亿）", row.mainFlow === -13.5, String(row.mainFlow));
    chk("净占比按与东财同一定义自算（净额 ÷ 成交额）", Math.abs(row.mainPct - (-5.66)) < 0.01, String(row.mainPct));
    chk("逐条标 flowSrc=tencent（口径可辨，不静默混列）", row.flowSrc === "tencent", row.flowSrc);
    chk("领涨股取自 lzg.name", row.leader === "泉阳泉", String(row.leader));
    chk("涨跌幅取自 zdf", row.chg === -1.3, String(row.chg));
    chk("没有 zljlr 的行丢弃（不写 null 占位）", FS.txBoardRow({ name: "x" }) === null && FS.txBoardRow(null) === null);
    chk("没有成交额时净占比留空（不写 0 冒充 0%）", FS.txBoardRow({ name: "x", zljlr: "100" }).mainPct === undefined);
    const mix = FS.mergeBoards({ industry: [], concept: [{ name: "b" }] }, { industry: [{ name: "c" }], concept: [] });
    chk("逐列表合并：只有空的那半边才用腾讯", mix.industry[0].name === "c" && mix.concept[0].name === "b" && mix.src === "eastmoney+tencent", mix.src);
    chk("全东财 ⇒ eastmoney；全腾讯 ⇒ tencent；全空 ⇒ null",
      FS.mergeBoards({ industry: [{ name: "a" }], concept: [{ name: "b" }] }, {}).src === "eastmoney" &&
      FS.mergeBoards({}, { industry: [{ name: "c" }], concept: [{ name: "d" }] }).src === "tencent" &&
      FS.mergeBoards({}, {}).src === null);
    /* 注入式端到端：满页继续翻、不足 100 条即停 */
    const mk = (n, off) => Array.from({ length: n }, (_, i) => ({ name: "B" + (off + i), zljlr: "10000", turnover: "1000000" }));
    const calls = [];
    const stub = url => {
      calls.push(url);
      const bt = /board_type=(\w+)/.exec(url)[1], off = Number(/offset=(\d+)/.exec(url)[1]);
      return Promise.resolve({ data: { rank_list: off === 0 ? mk(100, 0) : mk(1, off) } });
    };
    const got = await FS.fetchBoardsTencent({ getJson: stub, sleepMs: 0 });
    chk("★ 注入式抓取：翻页正确（每档 100 + 1 = 101 条）", got.industry.length === 101 && got.concept.length === 101, JSON.stringify({ i: got.industry.length, c: got.concept.length }));
    chk("不足 100 条即停（每档 2 次请求，不会空转到 800）", calls.length === 4, "calls=" + calls.length);
  }

  console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
  process.exit(fail ? 1 : 0);
})();
