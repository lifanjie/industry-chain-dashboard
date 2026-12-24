/* test_academic_fx.js — 离线契约测试：academic-research fxSpot 主源适配器（零网络，注入 http） */
"use strict";

const path = require("path");
const AF = require(path.join(__dirname, "..", "src", "server", "academic_fx.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) { if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); } }
const ROWS = [
  { pair: "cnh", name: "美元/离岸人民币 USD/CNH", time: "05:59:57", price: 6.7109, prev: 6.7109, chg: -0.0013, pct: -0.01937147029459536 },
  { pair: "cny", name: "美元/在岸人民币 USD/CNY", time: "03:00:01", price: 6.703, prev: 6.703, chg: 0, pct: 0 },
];
function makeHttp(seen, opts) {
  const o = opts || {};
  return { get(urlStr, options, cb) {
    if (seen) seen.push({ url: urlStr, headers: Object.keys((options && options.headers) || {}).map((x) => x.toLowerCase()) });
    if (o.fail) { const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; }
    const body = o.raw !== undefined ? o.raw : JSON.stringify({ ok: true, data: { rows: o.rows !== undefined ? o.rows : ROWS } });
    const resp = { statusCode: o.status || 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(body)); else if (ev === "end") fn(); return resp; } };
    process.nextTick(() => cb(resp));
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
}
const envWith = (over) => Object.assign({ ACADEMIC_FX_PRIMARY: "1", ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_BASE: "http://127.0.0.1:8787" }, over || {});

(async () => {
  console.log("\n=== 1. 开关/配置 ===");
  chk("默认关（ACADEMIC_FX_PRIMARY=1 才启用）", AF.enabled({}) === false && AF.enabled({ ACADEMIC_FX_PRIMARY: "0" }) === false && AF.enabled({ ACADEMIC_FX_PRIMARY: "1" }) === true);
  chk("baseOf 去尾斜杠；timeout 默认 15000", AF.baseOf({ ACADEMIC_API_BASE: "http://127.0.0.1:8787/" }) === "http://127.0.0.1:8787" && AF.timeoutOf({}) === 15000);

  console.log("\n=== 2. fetchFx：academic fxSpot → D:\\dsh /api/fx 形状 ===");
  const seen = []; AF.resetMemory();
  const out = await AF.fetchFx(false, { env: envWith(), http: makeHttp(seen) });
  chk("cnh/cny 两行 → {time,price,chg,pct}", out.cnh && out.cny && out.cnh.time === "05:59:57" && out.cnh.price === 6.7109 && Math.abs(out.cnh.chg + 0.0013) < 1e-12 && Math.abs(out.cnh.pct + 0.01937147029459536) < 1e-12 && out.cny.time === "03:00:01" && out.cny.price === 6.703 && out.cny.chg === 0 && out.cny.pct === 0);
  chk("仅保留 time/price/chg/pct 四键", Object.keys(out.cnh).join(",") === "time,price,chg,pct" && Object.keys(out.cny).join(",") === "time,price,chg,pct");
  chk("请求 /api/v1/realtime/fxSpot 且带 x-api-key", seen.length === 1 && seen[0].url === "http://127.0.0.1:8787/api/v1/realtime/fxSpot" && seen[0].headers.indexOf("x-api-key") >= 0);
  chk("stat calls=1 served=1 fallbacks=0", AF.stat().calls === 1 && AF.stat().served === 1 && AF.stat().fallbacks === 0);
  const seen2 = []; await AF.fetchFx(true, { env: envWith(), http: makeHttp(seen2) });
  chk("fresh=true → ?fresh=1", seen2[0].url === "http://127.0.0.1:8787/api/v1/realtime/fxSpot?fresh=1");

  console.log("\n=== 3. 容错：只认 cnh/cny，异常/空/坏 JSON 抛错（调用方回退原链路） ===");
  let o2 = await AF.fetchFx(false, { env: envWith(), http: makeHttp([], { rows: [ROWS[0], { pair: "jpy", time: "x", price: 1, chg: 0, pct: 0 }] }) });
  chk("单对 cnh 可用、未知 pair 忽略", !!o2.cnh && !o2.cny);
  for (const [label, opt] of [["网络错误", { fail: true }], ["HTTP 502", { status: 502 }], ["空 rows", { rows: [] }], ["非 JSON", { raw: "not json" }], ["ok:false", { raw: JSON.stringify({ ok: false }) }]]) {
    let threw = false; try { await AF.fetchFx(false, { env: envWith(), http: makeHttp([], opt) }); } catch (e) { threw = true; }
    chk(label + " → 抛错（由 serveFx 回退原链路）", threw);
  }
  chk("失败也计入 stat.fallbacks", AF.stat().fallbacks >= 5);

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项（通过 " + pass + " 项）" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL " + (e && e.stack ? e.stack : e)); process.exit(1); });
