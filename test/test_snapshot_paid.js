/* =============================================================================
 * test_snapshot_paid.js — 付费行情 → **快照行** 的离线契约（P3b）
 *
 * 钉死四件事（都是会静默错数的地方）：
 *   ① **单位**：`volume` 股 ⇒ `vol` 手（/100）；`amount` 元；`mcap/fcap` **亿** ⇒ ×1e8 得元（P3 起 fcap 也从日频静态列来）
 *   ② **默认关**（`ASHARE_QUOTE_PRIMARY=1` 才开）—— 与 `/api/ulist` 的付费主源**同一个开关**，
 *      不许出现两个真相（否则"关了一个还有一个在跑"）
 *   ③ **没有价的行不留**（宁可判"没抓到"，也不写一行 price=null 的假数据）
 *   ④ 不补 PE、不碰资金流（quote 无 PE；`mainFlow` 由调用方填）· 全程注入假 `fetchQuote`，零网络。
 * ==========================================================================*/
"use strict";

const path = require("path");
const DIR = path.join(__dirname, "..");
const P = (...a) => path.join(DIR, ...a);

const SP = require(P("src", "server", "snapshot_paid.js"));
const fs = require("fs");

let pass = 0, fail = 0;
function section(t) { console.log("\n=== " + t + " ==="); }
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
/** 假付费上游：`/v1/quote` 形状（每只 2 行，首行最新） */
const fakeQuote = (spec) => (csv) => {
  const rows = [];
  csv.split(",").forEach(sym => {
    const o = spec[sym] || {};
    for (let i = 0; i < 2; i++) {
      rows.push({ symbol: sym, date: i === 0 ? "2026-10-08" : "2026-09-30",
        open: String(o.open == null ? 10 : o.open), last: i === 0 ? String(o.last == null ? 10 : o.last) : "9",
        high: "10", low: "9", volume: "1060200", amount: "1793610494", turnover: "5.07" });
    }
  });
  return Promise.resolve({ ok: true, state: "ok", data: rows });
};

(async () => {

  section("1. 开关（与 /api/ulist 付费主源同一个）");
  {
    chk("★ 未设环境变量 ⇒ 默认关", SP.enabled({}) === false && SP.enabled({ ASHARE_QUOTE_PRIMARY: "" }) === false);
    chk("★ 显式 =1 才开", SP.enabled({ ASHARE_QUOTE_PRIMARY: "1" }) === true);
    chk("别的值不算开", SP.enabled({ ASHARE_QUOTE_PRIMARY: "true" }) === false);
  }

  section("2. 单行换算（单位错了就是静默错数）");
  {
    const row = SP.toSnapRow("600667", { f2: 16.55, f3: -4.28, f4: -0.74, f5: 10602, f6: 1793610494, f8: 5.07, f15: 17.5, f16: 16.41, f17: 17.28, f18: 17.29 },
      { name: "太极实业", preset: "storage", seg: "封测", mcapYi: 346.15 });
    chk("★ 价/涨跌/开高低昨收 就位", row.price === 16.55 && row.chg === -4.28 && row.chgAmt === -0.74 && row.open === 17.28 && row.high === 17.5 && row.low === 16.41 && row.prevClose === 17.29);
    chk("★ vol 是**手**（付费已在 quote 层 /100）", row.vol === 10602, "vol=" + row.vol);
    chk("★ amount 是**元**（直接用）", row.amount === 1793610494, "amount=" + row.amount);
    chk("★ mcap = 亿元 ×1e8（与快照同口径）", row.mcap === 346.15e8, "mcap=" + row.mcap);
    chk("★ src 标 ashareapi、meta 带上了 plate/seg", row.src === "ashareapi" && row.preset === "storage" && row.seg === "封测");
    chk("★ **不补 PE**（付费 quote 没有）", row.pe === null);
    chk("★ **不碰资金流**（留给调用方）", row.mainFlow === null && row.mainFlowSrc === null);
    chk("没有价的行情 ⇒ toSnapRow 里 price 仍如实为 null（由 fetchSnapRows 丢弃）", SP.toSnapRow("600667", { f8: 1 }, {}).price === null);
  }

  section("2b. ★ PE 口径：不补 PE，且**钉死**将来补的时候只能取 pe_ttm");
  {
    /* 付费 /v1/quote 实测只有 9 个字段、**没有** PE ⇒ 一律 null（不许把别的字段冒充 PE） */
    const row = SP.toSnapRow("600667", { symbol: "sh600667", date: "2026-10-08", open: "17.28", last: "16.55", high: "17.5", low: "16.41", volume: "1060200", amount: "1793610494", turnover: "5.07", pe_dynamic: 54.85, pe_ttm: 79.3 }, {});
    chk("★ 付费 quote 即使带了别的 pe_* 字段也**不许**写进 `pe`（口径未钉死前宁缺勿错）", row.pe === null);
    /* 3/3 对拍结论固化：本机生产 pe（腾讯 f[39]）== 付费 pe_ttm，而 pe_dynamic 最高差 44% */
    chk("★ 补 PE 的**唯一**合法字段被固化成 pe_ttm（拿 pe_dynamic 会静默换指标）", SP.PE_SEMANTICS === "pe_ttm");
    chk("★ 负向：pe_dynamic / pe_static **都不**是合法替换", SP.PE_SEMANTICS !== "pe_dynamic" && SP.PE_SEMANTICS !== "pe_static");
    const spsrc = fs.readFileSync(P("src", "server", "snapshot_paid.js"), "utf8");
    chk("★ 对拍实测表留在源码里（否则后来者照样会映射 pe_dynamic）", /600667/.test(spsrc) && /54\.85/.test(spsrc) && /79\.30|79\.3/.test(spsrc));
    chk("★ **符号颠倒**那个反例留着（601212：本机 −90 而 dynamic +257）—— 这是最劝退人的一条证据", /601212/.test(spsrc) && /257/.test(spsrc));
    chk("★ 样本量如实写（13/13，不是 3/3 的孤证）", /13\/13/.test(spsrc));
  }

  section("3. 批量取数 + 应用（快照主源入口）");
  {
    const codes = [
      { code: "600667", name: "太极实业", preset: "storage", seg: "封测" },
      { code: "600519", name: "贵州茅台", preset: "consumer", seg: "白酒" }
    ];
    const r = await SP.fetchSnapRows(codes, { fetchQuote: fakeQuote({ sh600667: { last: 16.55 }, sh600519: { last: 1255.79 } }), log: () => { } });
    chk("★ 两只都到了", r.ok === true && Object.keys(r.rows).length === 2, "got=" + Object.keys(r.rows).length);
    chk("价对上号（不是张冠李戴）", r.rows["600667"].price === 16.55 && r.rows["600519"].price === 1255.79);
    chk("名字用调用方给的元数据", r.rows["600667"].name === "太极实业" && r.rows["600519"].name === "贵州茅台");
    const r3 = await SP.fetchSnapRows([{ code: "600667" }], { fetchQuote: fakeQuote({ sh600667: { last: 16.55 } }), staticMap: { "600667": { m: 18000, f: 17000 } }, peMap: {}, log: () => { } });
    chk("★ P3 静态列：mcap/fcap 由缓存填（亿→元），缓存缺失则如实 null", r3.rows["600667"].mcap === 18000 * 1e8 && r3.rows["600667"].fcap === 17000 * 1e8 && SP.toSnapRow("x", { f2: 1 }, {}).fcap === null);

    /* 应用到一个快照对象上 */
    const out = { source: "eastmoney", stocks: {} };
    const n = SP.applyRows(out, r);
    chk("★ applyRows 盖章：source=ashareapi + paidRows + 行数", n === 2 && out.source === "ashareapi" && out.paidRows === 2, JSON.stringify({ n: n, src: out.source }));
    chk("★ 行落进 out.stocks（键是 6 位代码）", !!out.stocks["600667"] && !!out.stocks["600519"]);
    const oa = { source: "eastmoney+tencent", stocks: {} }; chk("★ append:true ⇒ 来源叠加（不掩盖前面两个）", SP.applyRows(oa, r, { append: true }) === 2 && oa.source === "eastmoney+tencent+ashareapi");
    chk("空结果不盖章（不许把 source 谎报成付费）", (() => { const o = { source: "eastmoney", stocks: {} }; return SP.applyRows(o, { rows: {} }) === 0 && o.source === "eastmoney"; })());
  }

  section("4. ★ 兜底入口 tryFallback（关着就绝不去取；盖在已有来源后面）");
  {
    /* 关着且没注入 ⇒ 一次都不取 */
    const out = { source: "eastmoney", stocks: {} };
    let calls = 0;
    const n = await SP.tryFallback(out, [{ code: "600667" }], { fetchQuote: () => { calls++; return Promise.resolve({ ok: true, data: [] }); }, env: {} });
    chk("★ 未开付费 ⇒ 返回 0 且**不取数**", n === 0 && calls === 0, "calls=" + calls);
    chk("source 保持 eastmoney（不许谎报）", out.source === "eastmoney");

    /* 注入 fetchSnapRows（测试/生产接线）⇒ 走注入的那个 */
    const out2 = { source: "eastmoney", stocks: {} };
    const n2 = await SP.tryFallback(out2, [{ code: "600667", name: "太极实业" }], {
      fetchSnapRows: (cs, cc) => SP.fetchSnapRows(cs, { fetchQuote: fakeQuote({ sh600667: { last: 16.55 } }), log: () => { } })
    });
    chk("★ 注入了 fetchSnapRows ⇒ 走它并盖章", n2 === 1 && out2.source === "eastmoney+ashareapi" && out2.stocks["600667"].price === 16.55);

    /* 付费失败（上游 ok:false）⇒ 不盖章，交给老路径 */
    const out3 = { source: "eastmoney", stocks: {} };
    const n3 = await SP.tryFallback(out3, [{ code: "600667" }], { fetchSnapRows: () => Promise.resolve({ rows: {} }) });
    chk("★ 付费没拿到 ⇒ 返回 0、不盖章（老路径继续）", n3 === 0 && out3.source === "eastmoney");
    const out4 = { source: "eastmoney", stocks: {} }, n4 = await SP.tryFallback(out4, [{ code: "600667" }], { get: () => ({}), env: { ASHAREAPI_KEY: "ct-x" } });
    chk("★ 注入 get（测试面）⇒ 不联网、返回 0（开发机 .env 有 Key 也不打假代码）", n4 === 0 && out4.source === "eastmoney");
  }

  section("4b. ★ 判据是「有没有 Key」而不是「有没有设环境变量」（P4 第 5 轮改的）；无 Key 必须 0ms 且零请求");
  {
    const save = { a: process.env.ASHAREAPI_KEY, b: process.env.ASHARE_API_KEY };
    const restore = () => { if (save.a === undefined) delete process.env.ASHAREAPI_KEY; else process.env.ASHAREAPI_KEY = save.a; if (save.b === undefined) delete process.env.ASHARE_API_KEY; else process.env.ASHARE_API_KEY = save.b; };
    delete process.env.ASHAREAPI_KEY; delete process.env.ASHARE_API_KEY;
    chk("★ 没 Key ⇒ hasKey() 为假", SP.hasKey() === false);
    /* 无 Key 且不注入 ⇒ 必须**一个网络请求都不发**（否则本仓所有离线套件都会变联网 + 慢 4 秒） */
    const out = { source: "eastmoney", stocks: {} };
    const t0 = Date.now();
    const n = await SP.tryFallback(out, Array.from({ length: 200 }, (_, i) => ({ code: String(600000 + i) })), {});
    chk("★ 无 Key ⇒ 返回 0 且 **0ms 级**返回（不联网）", n === 0 && (Date.now() - t0) < 500, "耗时 " + (Date.now() - t0) + "ms");
    chk("★ 无 Key ⇒ 不盖章（source 不许谎报成付费）", out.source === "eastmoney" && Object.keys(out.stocks).length === 0);
    /* 有 Key ⇒ 自动启用（无需再设 ASHARE_QUOTE_PRIMARY）——这里仍注入假取数 ⇒ 零网络 */
    process.env.ASHAREAPI_KEY = "ct-test-key-not-real";
    chk("★ 配了 Key ⇒ hasKey() 为真（部署不用再设第二个变量）", SP.hasKey() === true);
    const out2 = { source: "eastmoney", stocks: {} };
    const n2 = await SP.tryFallback(out2, [{ code: "600667", name: "太极实业" }], {
      fetchSnapRows: (cs) => SP.fetchSnapRows(cs, { fetchQuote: fakeQuote({ sh600667: { last: 16.55 } }), log: () => { } })
    });
    chk("★ 有 Key + 注入 ⇒ 走付费并盖章（来源叠在已有源后面）", n2 === 1 && out2.source === "eastmoney+ashareapi");
    /* 老开关仍然有效（顶层 `enabled()` 没被删，别的调用方还在用） */
    chk("★ 老开关 `enabled()` 保留（只认 '1'）", SP.enabled({}) === false && SP.enabled({ ASHARE_QUOTE_PRIMARY: "1" }) === true);
    restore();
  }

  section("5. 接线：snapshot_core 真的挂了这一层");
  {
    const sc = fs.readFileSync(P("src", "server", "snapshot_core.js"), "utf8");
    chk("★ snapshot_core require 了 snapshot_paid", /require\("\.\/snapshot_paid\.js"\)/.test(sc));
    chk("★ 在 fetchAll 里调 tryFallback，且**在东财/腾讯降级之后**（付费只补两边都没抓到的行）",
      /SP\.tryFallback\(out, failed\.map/.test(sc) && sc.indexOf("SP.tryFallback") > sc.indexOf("fetchWithTencentFallback"));
    chk("★ fetchSnapRows 的 fetchQuote 有生产缺省（否则配了 Key 也静默 0 只）", /opts\.fetchQuote \|\| \(csv => ASH\.api\.quote\(csv\)\)/.test(fs.readFileSync(P("src", "server", "snapshot_paid.js"), "utf8")));
    chk("★ 老路径仍在（东财 → 腾讯降级没被删）", /fetchWithFallback\(codes, out/.test(sc) && /fetchWithTencentFallback/.test(sc));
    const pd = fs.readFileSync(P("tools", "pack_deploy.js"), "utf8");
    chk("★ 打包清单已登记（否则线上少文件、功能静默不生效）", /"src\/server\/snapshot_paid\.js"/.test(pd));
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
