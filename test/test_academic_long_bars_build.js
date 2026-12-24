/* test_academic_long_bars_build.js — 离线测试：academic_long_bars_build.js（640 根位置对齐底座的候选生成器）
 * 零网络：fetchOne 注入假实现；临时目录；校验 pack 口径、渲染结构、候选保护、续传与失败策略。 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const B = require(path.join(__dirname, "..", "tools", "academic_long_bars_build.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) { if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); } }
function ymd(d) { return d.toISOString().slice(0, 10); }
function weekdaysEnding(endYmd, n) { const out = []; let t = Date.parse(endYmd + "T00:00:00Z"); while (out.length < n) { const w = new Date(t).getUTCDay(); if (w !== 0 && w !== 6) out.push(ymd(new Date(t))); t -= 86400000; } return out.reverse(); }
function mkRows(dates, f) { return dates.map((date, i) => Object.assign({ date, open: 10, high: 11, low: 9, close: 10, volume: 1000 }, f ? f(i, date) : {})); }
function loadJs(file) { const sb = {}; sb.window = sb; sb.self = sb; sb.globalThis = sb; vm.createContext(sb); vm.runInContext(fs.readFileSync(file, "utf8"), sb, { timeout: 30000 }); return sb; }

(async () => {
  const today = new Date(); const todayYmd = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-" + String(today.getDate()).padStart(2, "0");
  const dates = weekdaysEnding(todayYmd, 640);
  const year = today.getFullYear();

  console.log("\n=== 1. buildSeries：位置对齐口径（r2 / Math.round / 688·689 ×100 / 前向补 null·0 / y0 / ld） ===");
  const rows = mkRows(dates, (i) => ({ open: 1.006 + i * 0.01, high: 2.345, low: 0.994, close: 1.234 + i * 0.01, volume: 12345.6 }));
  const a = B.buildSeries(rows, dates, "000001").series;
  chk("长度均 640", a.c.length === 640 && a.v.length === 640 && a.o.length === 640 && a.h.length === 640 && a.l.length === 640);
  chk("价格两位小数 r2：close 1.234→1.23；open 1.006→1.01；high 2.345→2.35（与 bars_fetch.r2 同口径）", a.c[0] === 1.23 && a.o[0] === 1.01 && a.h[0] === 2.35, "c0=" + a.c[0] + " o0=" + a.o[0] + " h0=" + a.h[0]);
  chk("volume Math.round：12345.6→12346（非 688/689）", a.v[0] === 12346, "v0=" + a.v[0]);
  const star = B.buildSeries(rows, dates, "688981").series;
  chk("688/689 volume ×100（→1234560 股）", star.v[0] === 1234560, "v0=" + star.v[0]);
  chk("ld = 末行日期", a.ld === dates[639], a.ld);
  chk("y0 = 当年首个交易日 close（r2）", a.y0 === B.r2(rows[dates.findIndex((d) => d >= year + "-01-01")].close), "y0=" + a.y0);
  const few = B.buildSeries(rows.slice(-5), dates, "000001").series;
  chk("不足 640 根：前向补 null(c/o/h/l)/0(v)，末 5 位为原值", few.c.slice(0, 635).every((x) => x === null) && few.c.slice(635).every((x) => x !== null) && few.v.slice(0, 635).every((x) => x === 0) && few.v[639] === 12346, "c634=" + few.c[634] + " c635=" + few.c[635]);
  chk("末行保留（ld 与 close）", few.ld === dates[639] && few.c[639] === a.c[639]);
  /* R74：停牌/缺行仍按日历对齐（下标 i ↔ dates[i]）—— 不再把后面的行前移 */
  const gaps = rows.filter((_, i) => i !== 10 && i !== 11);
  const g = B.buildSeries(gaps, dates, "000001");
  chk("停牌/缺行按日历对齐：缺 dates[10]、dates[11] → c[10]=null、c[11]=null，c[9] 与 c[12] 为原值，v[10]=0，hits=638", g.series.c[10] === null && g.series.c[11] === null && g.series.c[9] === a.c[9] && g.series.c[12] === a.c[12] && g.series.c[9] !== null && g.series.c[12] !== null && g.series.v[10] === 0 && g.hits === 638 && g.series.o[10] === null && g.series.h[11] === null && g.series.l[11] === null);

  console.log("\n=== 2. renderBars：输出结构与 round-trip（DATES_LONG / BARS_META_LONG / DAILY_BARS_LONG + window + module.exports） ===");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "alb-test-"));
  const out0 = path.join(tmp, "cand.js");
  const bars = { "000001": a, "688981": star };
  const meta = { gen: "2026-12-20T15:00:00+08:00", last: dates[639], n: 640, vn: 640, codes: 2, src: { academic: 2, tencent: 0, sina: 0 }, calendarN: 640, calendarFirst: dates[0], calendarLast: dates[639], candidate: true, mode: "positional" };
  const text = B.renderBars(out0, dates, bars, meta);
  fs.writeFileSync(out0, text, "utf8");
  const sb = loadJs(out0);
  chk("DATES_LONG 640 且首尾一致", Array.isArray(sb.DATES_LONG) && sb.DATES_LONG.length === 640 && sb.DATES_LONG[0] === dates[0] && sb.DATES_LONG[639] === dates[639]);
  chk("DAILY_BARS_LONG 两只、数组逐位相等", Object.keys(sb.DAILY_BARS_LONG).length === 2 && JSON.stringify(sb.DAILY_BARS_LONG["000001"].c) === JSON.stringify(a.c) && JSON.stringify(sb.DAILY_BARS_LONG["688981"].v) === JSON.stringify(star.v));
  chk("BARS_META_LONG 含 candidate:true/mode:positional/codes:2", sb.BARS_META_LONG.candidate === true && sb.BARS_META_LONG.mode === "positional" && sb.BARS_META_LONG.codes === 2);
  const reqOut = require(out0);
  chk("module.exports 暴露三变量", reqOut && reqOut.DAILY_BARS_LONG && reqOut.BARS_META_LONG && reqOut.DATES_LONG && reqOut.DATES_LONG.length === 640);
  chk("window.* 已挂载", sb.window.DAILY_BARS_LONG === sb.DAILY_BARS_LONG && sb.window.DATES_LONG === sb.DATES_LONG);
  chk("候选头注明数据源 academic 与 candidate", text.indexOf("academic_long_bars_build.js") >= 0 && text.indexOf("候选文件（meta.candidate=true）") >= 0);

  console.log("\n=== 3. 候选保护：拒绝写生产底座 ===");
  let threw1 = false; try { B.assertSafeOut(path.join(tmp, "data", "daily_bars_long.js"), path.join(tmp, "data")); } catch (e) { threw1 = true; }
  let threw2 = false; try { B.assertSafeOut(path.join(tmp, "data", "daily_bars.js"), path.join(tmp, "data")); } catch (e) { threw2 = true; }
  chk("拒绝 <DATA>/daily_bars_long.js 与 daily_bars.js", threw1 && threw2);
  chk("允许候选路径", B.assertSafeOut(path.join(tmp, "data", "candidate", "daily_bars_long.js"), path.join(tmp, "data")) === path.resolve(path.join(tmp, "data", "candidate", "daily_bars_long.js")));

  console.log("\n=== 4. main()：假 fetchOne、写候选、rows 缓存续传、失败策略 ===");
  const dataDir = path.join(tmp, "data"); fs.mkdirSync(dataDir, { recursive: true });
  const baseFile = path.join(dataDir, "daily_bars_long.js");
  fs.writeFileSync(baseFile, B.renderBars(baseFile, dates, {}, Object.assign({}, meta, { codes: 0 })), "utf8");
  const out = path.join(dataDir, "candidate", "daily_bars_long.candidate.js");
  let calls = [];
  const fakeFetch = async (code) => { calls.push(code); return { rows: mkRows(code === "688981" ? dates.slice(-100) : dates, () => ({ close: 5.555, volume: 1000.4 })) }; };
  const code0 = await B.main(["--codes", "000001,688981", "--out", out, "--json"], { env: { ACADEMIC_API_BASE: "http://127.0.0.1:1", ACADEMIC_API_KEY: "dummy" }, dataDir, baseFile, fetchOne: fakeFetch });
  chk("main 成功返回 0", code0 === 0);
  const sb2 = loadJs(out);
  chk("候选含 2 只；000001 640 根全值；688981 前 540 位 null（新股前向补）", Object.keys(sb2.DAILY_BARS_LONG).length === 2 && sb2.DAILY_BARS_LONG["000001"].c.every((x) => x === 5.56) && sb2.DAILY_BARS_LONG["688981"].c.slice(0, 540).every((x) => x === null) && sb2.DAILY_BARS_LONG["688981"].c[639] === 5.56);
  const rowsDir = path.join(path.dirname(out), "rows");
  chk("rows 缓存文件已写（000001.json / 688981.json）", fs.existsSync(path.join(rowsDir, "000001.json")) && fs.existsSync(path.join(rowsDir, "688981.json")));
  const c1 = calls.length; const out2 = path.join(dataDir, "candidate2", "x.js");
  fs.mkdirSync(rowsDir + "", { recursive: true });
  const rc = await B.main(["--codes", "000001", "--out", out2, "--rows-dir", rowsDir, "--json"], { env: { ACADEMIC_API_BASE: "http://127.0.0.1:1" }, dataDir, baseFile, fetchOne: async (c) => { calls.push(c); return { rows: [] }; } });
  chk("已缓存代码不再回源（cached=1，calls 不增）", rc === 0 && calls.length === c1 && fs.existsSync(out2));
  const out3 = path.join(dataDir, "candidate3", "x.js");
  const r3 = await B.main(["--codes", "000001,600000", "--out", out3, "--rows-dir", path.join(tmp, "rows-empty"), "--json"], { env: { ACADEMIC_API_BASE: "http://127.0.0.1:1" }, dataDir, baseFile, fetchOne: async (c) => { if (c === "600000") throw new Error("boom"); return { rows: mkRows(dates) }; } });
  chk("有失败且无 --allow-partial → 返回 2 且不写候选", r3 === 2 && !fs.existsSync(out3));
  const r4 = await B.main(["--codes", "000001,600000", "--out", out3, "--rows-dir", path.join(tmp, "rows-empty2"), "--allow-partial", "--json"], { env: { ACADEMIC_API_BASE: "http://127.0.0.1:1" }, dataDir, baseFile, fetchOne: async (c) => { if (c === "600000") throw new Error("boom"); return { rows: mkRows(dates) }; } });
  chk("--allow-partial → 返回 0、候选只含成功的 1 只", r4 === 0 && fs.existsSync(out3) && Object.keys(loadJs(out3).DAILY_BARS_LONG).length === 1);
  let threwProd = false; try { await B.main(["--codes", "000001", "--out", baseFile], { env: {}, dataDir, baseFile, fetchOne: fakeFetch }); } catch (e) { threwProd = true; }
  chk("main 拒绝 --out 指向生产底座（抛错）", threwProd);

  console.log("\n=== 5. --dates-from rows：由本次 rows 推导交易日历（同 bars_fetch 规则：并集/覆盖≥50%/最后 640） ===");
  const out5 = path.join(dataDir, "candidate5", "x.js");
  const r5 = await B.main(["--codes", "000001,688981", "--out", out5, "--rows-dir", path.join(tmp, "rows-d5"), "--dates-from", "rows", "--json"], { env: {}, dataDir, baseFile, fetchOne: async (c) => ({ rows: mkRows(c === "688981" ? dates.slice(0, -1) : dates, () => ({ close: 7.77, volume: 1000 })) }) });
  const sb5 = r5 === 0 && fs.existsSync(out5) ? loadJs(out5) : null;
  chk("两只时某只缺最后一天（覆盖 1/2 ≥ 50%）→ 日历仍 640 天且与 dates 一致", !!sb5 && sb5.DATES_LONG.length === 640 && sb5.DATES_LONG[0] === dates[0] && sb5.DATES_LONG[639] === dates[639]);
  chk("meta.datesFrom=rows、meta.last=最晚末根日期", !!sb5 && sb5.BARS_META_LONG.datesFrom === "rows" && sb5.BARS_META_LONG.last === dates[639]);
  chk("缺最后一天的那只按日历对齐：c[0]=7.77、c[638]=7.77、c[639]=null（不再把末根错放到日历末位）；000001 全 640 根 7.77", !!sb5 && sb5.DAILY_BARS_LONG["688981"].c[0] === 7.77 && sb5.DAILY_BARS_LONG["688981"].c[638] === 7.77 && sb5.DAILY_BARS_LONG["688981"].c[639] === null && sb5.DAILY_BARS_LONG["688981"].ld === dates[638] && sb5.DAILY_BARS_LONG["000001"].c[0] === 7.77 && sb5.DAILY_BARS_LONG["000001"].c[639] === 7.77);
  const out6 = path.join(dataDir, "candidate6", "x.js"); let e6 = "";
  try { await B.main(["--codes", "000001", "--out", out6, "--rows-dir", path.join(tmp, "rows-d6"), "--dates-from", "rows", "--json"], { env: {}, dataDir, baseFile, fetchOne: async () => ({ rows: mkRows(dates.slice(-100)) }) }); } catch (e) { e6 = e.message; }
  chk("推导日历不足 640 天 → 报错且不写候选", e6.indexOf("交易日历只有 100 天") >= 0 && !fs.existsSync(out6), e6.slice(0, 50));
  let e7 = ""; try { await B.main(["--codes", "000001", "--out", out6, "--dates-from", "yesterday"], { env: {}, dataDir, baseFile, fetchOne: fakeFetch }); } catch (e) { e7 = e.message; }
  chk("非法 --dates-from 值报错", e7.indexOf("只支持 base | rows") >= 0);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL", e && e.stack ? e.stack : e); process.exit(1); });
