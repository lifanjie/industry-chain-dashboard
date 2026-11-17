#!/usr/bin/env node
/* =============================================================================
 * test_sina_flow.js — 新浪「日级资金流」接口的契约与**防再犯**守卫
 *
 * 为什么要单列一套（`test_dashboard` / `test_ai` 都满了，且这条是**跨模块**的）：
 *   2026-09-27 实测发现同一个坑在三处漏掉：`server.js` 的 `/api/ulist` 降级与 `/api/sflow`、
 *   `snapshot_core.fillFlowFromSina`。这个接口**会忽略 `num`**：只写 `&num=1` 它照样回
 *   4020 天 / **1067.4 KB**（实测 518ms），而调用方只要最新一天；
 *   必须同时带 `page=1&sort=opendate&asc=0` 才真的按 num 截断（**0.3 KB / 159ms**，首行数值逐字段相同）。
 *   后果是**静默**的：接口照常 200、数值也对，只是手机页每 15 秒轮询一次、每只票白下 1MB
 *   （49 只 ≈ 52MB / 5 秒；87 只 ≈ 93MB）。没有守卫就一定会再漏。
 *
 * 它守四件事：
 *   ① `url()` 的参数组合齐全（page/sort/asc/num/daima）；
 *   ② `rows()` 的缓存语义：同 key 命中不发网络、不同 num/daima 不串味、TTL 生效；
 *   ③ 失败回退：有旧值就用旧值（降级路径要的是"尽量有数"），完全没取过才 reject；
 *   ④ **静态守卫**：全仓（维护面）只有 `src/shared/sina_flow.js` 允许出现该接口的字面 URL，
 *      且三个消费方都必须走 `sinaFlow.rows(` —— 靶子数 < 3 就判失败（防空转）。
 *
 * 用法：node test/test_sina_flow.js     （纯离线：网络调用一律注入，不碰外网、不读生成数据，< 1s）
 * ==========================================================================*/
"use strict";
const path = require("path"), fs = require("fs");
const DIR = path.resolve(__dirname, "..");
const SF = require(path.join(DIR, "src", "shared", "sina_flow.js"));
const ROW = require(path.join(DIR, "src", "shared", "ulist_row.js"));   /* ★ C1：解析唯一实现 */
const STRIP = require(path.join(DIR, "test", "_frontend_source.js")).stripComments;   /* 剥注释唯一实现 */

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) pass++; else fail++; console.log((c ? "  ✓ " : "  ✗ ") + l + (x ? " ｜ " + x : "")); };
const sec = t => console.log("\n" + t);

/* 冻结样本：**真实**响应首行的数值（2026-09-27 实测 sh600000），
 * 用来钉住"取到的是同一行"—— 参数一改，这里必须跟着改，改不动就是行为变了。 */
const SAMPLE = [
  { opendate: "2026-09-24", netamount: "19537646.3300", ratioamount: "0.0410485", r0_net: "49780460.4100" },
  { opendate: "2026-09-23", netamount: "-8456332.1900", ratioamount: "-0.0190000", r0_net: "-12345678.9000" },
  { opendate: "2026-09-22", netamount: "3312005.0000", ratioamount: "0.0077000", r0_net: "998877.6600" },
];
/* 注入式取数：记录每次请求的 URL，可切换成失败 */
function injector(plan) {
  const calls = [];
  const fetch = u => {
    calls.push(u);
    const step = plan[calls.length - 1];
    if (step instanceof Error) return Promise.reject(step);
    return Promise.resolve(step === undefined ? SAMPLE : step);
  };
  return { calls, fetch };
}

(async () => {
  console.log("=== 新浪日级资金流：URL/缓存/回退契约（离线）===");

  /* ---------------- 1. URL 参数（唯一真相源） ---------------- */
  sec("1. url(daima, num) 的参数组合");
  const u1 = SF.url("sh600000", 1);
  chk("前缀 = 新浪 MoneyFlow 接口", u1.indexOf(SF.SINA_BASE) === 0, u1.slice(0, 42) + "…");
  chk("带 page=1（不带则 num 被忽略）", /[?&]page=1(&|$)/.test(u1));
  chk("带 sort=opendate", /[?&]sort=opendate(&|$)/.test(u1));
  chk("带 asc=0（取最新在前）", /[?&]asc=0(&|$)/.test(u1));
  chk("num 透传（30 → &num=30）", /[?&]num=30(&|$)/.test(SF.url("sh600000", 30)));
  chk("num 缺省 = 1", /[?&]num=1(&|$)/.test(SF.url("sh600000")));
  chk("daima 透传（沪/深/北三种前缀）", ["sh600000", "sz000001", "bj920961"].every(d => SF.url(d, 1).endsWith("daima=" + d)));
  chk("SINA_BASE 指向 vip.stock.finance.sina.com.cn", /^https:\/\/vip\.stock\.finance\.sina\.com\.cn\//.test(SF.SINA_BASE));

  /* ---------------- 2. rows()：取数 + 缓存 ---------------- */
  sec("2. rows() 的取数与缓存语义");
  SF.clearCache();
  const inj = injector([]);
  const r1 = await SF.rows("sh600000", 1, { fetch: inj.fetch });
  chk("返回原始行数组（长度 3）", Array.isArray(r1) && r1.length === 3, "len=" + r1.length);
  chk("首行字段可读（冻结样本对拍）", r1[0].opendate === "2026-09-24" && r1[0].netamount === "19537646.3300" && r1[0].r0_net === "49780460.4100",
    r1[0].opendate + " net=" + r1[0].netamount);
  chk("请求 URL 走的是 url()（参数齐全）", /page=1/.test(inj.calls[0]) && /sort=opendate/.test(inj.calls[0]) && /asc=0/.test(inj.calls[0]));
  await SF.rows("sh600000", 1, { fetch: inj.fetch });
  chk("同 key 第二次命中缓存（网络只发 1 次）", inj.calls.length === 1, "calls=" + inj.calls.length);

  const inj2 = injector([]);
  SF.clearCache();                                  /* 隔离检查前必须清：否则命中的是上一段留下的 sh600000|1 */
  await SF.rows("sh600000", 1, { fetch: inj2.fetch });
  await SF.rows("sh600000", 30, { fetch: inj2.fetch });
  chk("不同 num 不共享缓存（各抓一次）", inj2.calls.length === 2, "calls=" + inj2.calls.length);
  chk("两次请求的 num 分别为 1 / 30", /num=1&/.test(inj2.calls[0]) && /num=30&/.test(inj2.calls[1]));

  const inj3 = injector([]);
  SF.clearCache();
  await SF.rows("sh600000", 1, { fetch: inj3.fetch });
  await SF.rows("sz000001", 1, { fetch: inj3.fetch });
  chk("不同 daima 不共享缓存（各抓一次）", inj3.calls.length === 2, "calls=" + inj3.calls.length);

  const inj4 = injector([]);
  await SF.rows("sh601398", 1, { ttl: 0, fetch: inj4.fetch });
  await SF.rows("sh601398", 1, { ttl: 0, fetch: inj4.fetch });
  chk("ttl=0 时每次都抓（缓存可关）", inj4.calls.length === 2, "calls=" + inj4.calls.length);

  /* ---------------- 3. 失败回退 ---------------- */
  sec("3. 抓失败时的回退语义");
  const inj5 = injector([SAMPLE, new Error("sina flow timeout")]);
  await SF.rows("sh600519", 1, { fetch: inj5.fetch });
  let stale = null, threw = null;
  try { stale = await SF.rows("sh600519", 1, { ttl: 0, fetch: inj5.fetch }); } catch (e) { threw = e.message; }
  chk("有旧值时失败 → 返回旧值（降级路径要的是'尽量有数'）", stale === SAMPLE && !threw, threw || "返回旧值");
  const inj6 = injector([new Error("sina flow 502")]);
  let threw6 = null;
  try { await SF.rows("sh601857", 1, { fetch: inj6.fetch }); } catch (e) { threw6 = e.message; }
  chk("完全没取过时失败 → reject（不静默给空）", !!threw6 && /502/.test(threw6), (threw6 || "没有抛错").slice(0, 60));

  const inj7 = injector([[], SAMPLE]);
  let threw7 = null, after = null;
  try { await SF.rows("sh600028", 1, { fetch: inj7.fetch }); } catch (e) { threw7 = e.message; }
  chk("空数组响应视为失败（不当成'取到 0 天'）", !!threw7, (threw7 || "没有抛错").slice(0, 40));
  after = await SF.rows("sh600028", 1, { fetch: inj7.fetch });
  chk("空响应不写缓存 ⇒ 下一次成功仍能拿到新值", after === SAMPLE && inj7.calls.length === 2, "calls=" + inj7.calls.length);

  /* ---------------- 4. 缓存上限与清理 ---------------- */
  sec("4. 缓存边界");
  SF.clearCache();
  const inj8 = injector([]);
  for (let i = 0; i < SF.MAX_ENTRIES + 25; i++) await SF.rows("sh" + String(600000 + i), 1, { fetch: inj8.fetch });
  chk("超过 MAX_ENTRIES 后缓存不再无界增长", SF._cache.size <= SF.MAX_ENTRIES, "size=" + SF._cache.size + " ≤ " + SF.MAX_ENTRIES);
  SF.clearCache();
  chk("clearCache() 生效", SF._cache.size === 0);

  /* ---------------- 5. 静态守卫（防同一个坑再犯） ---------------- */
  sec("5. 静态守卫：字面 URL 只许住在 sina_flow.js");
  const NEEDLE = "ssl_" + "qsfx_zjlrqs";                  /* 拼出来 ⇒ 本文件自己不会命中 */
  const scanFiles = [];
  const walk = d => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n), st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (n.endsWith(".js")) scanFiles.push(p);
    }
  };
  ["src", "tools", "scripts"].forEach(d => { const p = path.join(DIR, d); if (fs.existsSync(p)) walk(p); });
  ["server.js", "data_root.js", "static_paths.js"].forEach(f => scanFiles.push(path.join(DIR, f)));
  const holders = scanFiles.filter(f => fs.readFileSync(f, "utf8").indexOf(NEEDLE) >= 0)
    .map(f => path.relative(DIR, f).split(path.sep).join("/"));
  chk("扫描面够大（防空转：≥ 100 个文件）", scanFiles.length >= 100, scanFiles.length + " 个文件");
  chk("该接口的字面 URL 只出现在 src/shared/sina_flow.js", holders.length === 1 && holders[0] === "src/shared/sina_flow.js",
    holders.join(", ") || "（一处都没有？）");

  const readSrc = f => fs.readFileSync(path.join(DIR, f), "utf8");
  const countOf = (f, re) => (readSrc(f).match(re) || []).length;
  const serverRows = countOf("server.js", /sinaFlow\.rows\(/g);
  const snapRows = countOf("src/server/snapshot_core.js", /sinaFlow\.rows\(/g);
  const histUrl = countOf("src/server/history_backfill.js", /sinaFlow\.url\(/g);
  chk("snapshot_core.fillFlowFromSina 走共享实现", snapRows >= 1, "sinaFlow.rows( ×" + snapRows);
  /* ★ 2026-10-08：`/api/ulist` 降级那处整块搬进了 `src/server/ulist_fallback.js`（server.js 卡行数棘轮），
   *   所以"两处"的靶子要**跨两个文件**数 —— 只数 server.js 会因为搬家而假红，而它想守的其实是
   *   "这两条路都走共享实现"（不是"都必须写在 server.js 里"）。 */
  const ulistRows = countOf("src/server/ulist_fallback.js", /sinaRows\(|sinaFlow\.rows\(/g);
  chk("server.js 的 /api/sflow 走共享实现", serverRows >= 1, "server.js sinaFlow.rows( ×" + serverRows);
  chk("★ /api/ulist 降级（现居 ulist_fallback.js）走共享实现", ulistRows >= 1, "ulist_fallback.js sinaRows( ×" + ulistRows);
  chk("history_backfill 的 URL 走共享实现", histUrl >= 1, "sinaFlow.url( ×" + histUrl);
  chk("消费方合计 ≥ 3（靶子数守卫：守卫不许空转）", serverRows + snapRows + histUrl >= 3,
    "合计 " + (serverRows + snapRows + histUrl) + " 处");

  /* ---------------- 6. ★ C1（2026-11-17）：解析垄断 + 保 0 语义 ----------------
   * 来历：parseSinaFlow 自称唯一实现，但 snapshot_core / ulist_fallback / history_backfill
   *   三处仍内联抄解析（且旧 `||null` 把 0 折叠成 null，与保 0 的两处不一致）。收口后守卫钉两件事：
   *   ① 剥注释后 `.netamount/.ratioamount/.r0_net` 的**属性访问**只许住在 ulist_row.js
   *     （用"点访问"做 needle：字典/核查工具里的字段名清单是文档字符串，不带点，不该命中）；
   *   ② 四个消费方都必须真的调 parseSinaFlow（靶子数 < 4 判失败，防空转）。 */
  sec("6. ★ C1：新浪三字段解析垄断 + 保 0 / NaN→null 语义");
  const z = ROW.parseSinaFlow({ netamount: "0", ratioamount: "0", r0_net: "0" });
  chk("0 保留（0 是真的是 0，不折叠成 null）", z.f62 === 0 && z.f184 === 0 && z.f66 === 0, JSON.stringify(z));
  const nn = ROW.parseSinaFlow({ netamount: "abc", r0_net: "" });
  chk("解析不出/缺字段 → null（不写 0、不漏 NaN）", nn.f62 === null && nn.f66 === null && nn.f184 === null, JSON.stringify(nn));
  chk("空行 → 三 null", JSON.stringify(ROW.parseSinaFlow(null)) === JSON.stringify({ f62: null, f184: null, f66: null }));
  const rr = ROW.parseSinaFlow({ ratioamount: "0.051" });
  chk("ratioamount 比率×100 → 百分数", rr.f184 != null && Math.abs(rr.f184 - 5.1) < 1e-9, String(rr.f184));
  const fr = ROW.parseSinaFlow(SAMPLE[1]);
  chk("冻结样本对拍（负值/超大单逐字段）", fr.f62 === -8456332.19 && fr.f66 === -12345678.9 && Math.abs(fr.f184 - -1.9) < 1e-9, JSON.stringify(fr));
  const scan6 = [];
  const walk6 = d => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n), st = fs.statSync(p); if (st.isDirectory()) walk6(p); else if (n.endsWith(".js")) scan6.push(p); } };
  ["src", "tools", "scripts"].forEach(d => { const p = path.join(DIR, d); if (fs.existsSync(p)) walk6(p); });
  ["server.js", "data_root.js", "static_paths.js"].forEach(f => scan6.push(path.join(DIR, f)));
  const NEED6 = /\.\s*(netamount|ratioamount|r0_net)\b/;
  const holders6 = scan6.filter(f => NEED6.test(STRIP(fs.readFileSync(f, "utf8"))))
    .map(f => path.relative(DIR, f).split(path.sep).join("/"));
  chk("扫描面够大（防空转：≥ 100 个文件）", scan6.length >= 100, scan6.length + " 个文件");
  chk("★ 解析字面量只出现在 src/shared/ulist_row.js", holders6.length === 1 && holders6[0] === "src/shared/ulist_row.js", holders6.join(", ") || "（一处都没有？）");
  const consumers6 = ["src/server/snapshot_core.js", "src/server/ulist_fallback.js", "src/server/history_backfill.js", "src/server/ulist_paid.js", "server.js"];
  const hits6 = consumers6.map(f => (STRIP(fs.readFileSync(path.join(DIR, f), "utf8")).match(/parseSinaFlow\(/g) || []).length);
  chk("★ 五个消费方都走 parseSinaFlow（靶子数守卫；server.js /api/sflow 是守卫当天抓出的第 4 处内联）", hits6.every(n => n >= 1), consumers6.map((f, i) => f.split("/").pop() + "×" + hits6[i]).join(" "));

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：URL 8 / 缓存 8 / 回退 4 / 边界 2 / 静态守卫 6 / C1 解析垄断 8）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("套件自身抛错：" + e.stack); process.exit(1); });
