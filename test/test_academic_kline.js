/* test_academic_kline.js — 离线契约测试：/api/kline 的 academic 主源（日K本地缓存 + 首收/近30收/close60 计算） */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const AK = require(path.join(__dirname, "..", "src", "server", "academic_kline.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}
function addDays(startYmd, n) { const d = new Date(startYmd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
/* 70 行：前 10 行在 2025-12，后 60 行在 2026-01 起；close = 1000+i（升序） */
const rows70 = Array.from({ length: 70 }, (_, i) => {
  const date = i < 10 ? addDays("2025-12-01", i) : addDays("2026-01-05", i - 10);
  return { date, open: 1000 + i, high: 1001 + i, low: 999 + i, close: 1000 + i, volume: 100 + i, amount: 10000 + i, turnover: 0.1 };
});
const payloadRows = rows70.slice().reverse(); // 上游可能降序；cleanRows 应排成升序

(async () => {
  console.log("\n=== 1. 开关与配置 ===");
  chk("默认关（只有 ACADEMIC_KLINE_PRIMARY=1 才启用）", AK.enabled({}) === false && AK.enabled({ ACADEMIC_KLINE_PRIMARY: "0" }) === false && AK.enabled({ ACADEMIC_KLINE_PRIMARY: "1" }) === true);
  chk("默认 base/ttl(6h)/timeout/count(320，下限 61)", AK.baseOf({}) === "http://127.0.0.1:8787" && AK.ttlOf({}) === 21600000 && AK.timeoutOf({}) === 30000 && AK.countOf({}) === 320 && AK.countOf({ ACADEMIC_KLINE_COUNT: "10" }) === 61);
  chk("缓存目录可覆盖（默认在 DATA/academic_kline 下）", AK.cacheDirOf({ ACADEMIC_KLINE_CACHE_DIR: "x/y" }).endsWith(path.join("x", "y")) && /academic_kline$/.test(AK.cacheDirOf({})));
  chk("key 环境变量优先", AK.keyOf({ ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_KEY_FILE: "no-such-file" }) === "afk_unit_test_placeholder");

  console.log("\n=== 2. 纯函数：cleanRows / computeKline / parseSecids ===");
  chk("cleanRows 过滤坏日期并按日期升序", AK.cleanRows(payloadRows)[0].date === rows70[0].date && AK.cleanRows(payloadRows)[69].date === rows70[69].date && AK.cleanRows([{ date: "bad", close: 1 }]).length === 0);
  const c = AK.computeKline("600519", payloadRows, new Date("2026-12-20T00:00:00Z").getTime());
  chk("computeKline：src/code/字段", c.code === "600519" && c.src === "academic-research" && Array.isArray(c.closes));
  chk("closes = 最近 30 个交易日收盘（升序）", c.closes.length === 30 && c.closes[0] === 1040 && c.closes[29] === 1069);
  chk("firstClose = 当前自然年（2026）第一条 close（1000+i，i=10 → 1010）", c.firstClose === 1010, "firstClose=" + c.firstClose);
  chk("close60 = 升序倒数第 61 条 close（i=9 → 1009）", c.close60 === 1009, "close60=" + c.close60);
  const short = AK.computeKline("000001", rows70.slice(10, 40), new Date("2026-12-20T00:00:00Z").getTime());
  chk("不足 61 条：close60=null；firstClose 仍取当年首条", short.close60 === null && short.firstClose === 1010 && short.closes.length === 30);
  chk("parseSecids 只接受 0./1.+6位，去重保序", JSON.stringify(AK.parseSecids(["1.600519", "0.000001", "1.600519", "bad", "100.AAPL"])) === '["600519","000001"]');

  console.log("\n=== 3. fetchKline：URL / 鉴权头 / 升序 ===");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-akline-"));
  const envBase = { ACADEMIC_KLINE_PRIMARY: "1", ACADEMIC_KLINE_CACHE_DIR: tmp, ACADEMIC_KLINE_CACHE_TTL_MS: "600000", ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_BASE: "http://127.0.0.1:8787" };
  let calls = 0; const seen = []; const seenHeaders = [];
  const payload = { ok: true, source: "akshare", data: { rows: payloadRows }, meta: { fetched_at: "2026-12-19T17:30:00Z" } };
  const fakeHttp = { get(urlStr, options, cb) {
    calls++; seen.push(urlStr);
    for (const k of Object.keys((options && options.headers) || {})) seenHeaders.push(k.toLowerCase());
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    process.nextTick(() => cb(resp));
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  function fakeRes() { return { headersSent: false, writableEnded: false, status: 0, body: null, writeHead(s, h) { this.status = s; this.headers = h; this.headersSent = true; }, end(t) { this.body = t; this.writableEnded = true; } }; }
  const fetched = await AK.fetchKline("600519", { env: envBase, http: fakeHttp });
  chk("请求 /api/v1/realtime/kline?code=sh600519&period=day&count=320 且带 x-api-key", calls === 1 && seen[0] === "http://127.0.0.1:8787/api/v1/realtime/kline?code=sh600519&period=day&count=320" && seenHeaders.indexOf("x-api-key") >= 0, seen[0]);
  chk("fetchKline 返回按日期升序的 70 行", fetched.length === 70 && fetched[0].date === rows70[0].date && fetched[69].date === rows70[69].date);

  console.log("\n=== 4. serve：落盘 → 本地命中（零上游）→ stale 兜底 ===");
  AK.resetMemory(); calls = 0;
  let res = fakeRes();
  let served = await AK.serve(res, ["1.600519"], { env: envBase, http: fakeHttp });
  let body = JSON.parse(res.body);
  chk("首次请求回源并写缓存：200 {list,src}，项含 code/firstClose/closes/close60", served === true && res.status === 200 && body.src === "academic-research" && body.list.length === 1 && body.list[0].code === "600519" && body.list[0].firstClose === 1010 && body.list[0].closes.length === 30 && body.list[0].close60 === 1009, JSON.stringify(body.list[0] && { firstClose: body.list[0].firstClose, close60: body.list[0].close60 }));
  chk("缓存文件 <dir>/600519.json 已保存（含 70 行 rows）", fs.existsSync(path.join(tmp, "600519.json")) && JSON.parse(fs.readFileSync(path.join(tmp, "600519.json"), "utf8")).rows.length === 70);
  AK.resetMemory(); res = fakeRes();
  served = await AK.serve(res, ["1.600519"], { env: envBase, http: fakeHttp });
  chk("清空内存后再次请求命中磁盘缓存（不再发 HTTP，calls 仍为 1）", served === true && calls === 1 && AK.stat().diskHits >= 1, "calls=" + calls + " diskHits=" + AK.stat().diskHits);

  // TTL=0 → 回源失败时使用磁盘旧数据（stale），不丢历史
  AK.resetMemory();
  const failHttp = { get() { const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; } };
  res = fakeRes();
  served = await AK.serve(res, ["1.600519"], { env: Object.assign({}, envBase, { ACADEMIC_KLINE_CACHE_TTL_MS: "0" }), http: failHttp, log: () => { } });
  body = JSON.parse(res.body);
  chk("回源失败但有旧磁盘缓存 → 用旧数据（stale，不伪造），list 仍正确", served === true && body.list[0].firstClose === 1010 && AK.stat().staleHits >= 1);

  // 空缓存 + 回源失败 → serve=false 不写响应
  const tmpEmpty = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-akline-empty-"));
  const envEmpty = Object.assign({}, envBase, { ACADEMIC_KLINE_CACHE_DIR: tmpEmpty });
  res = fakeRes();
  served = await AK.serve(res, ["1.600519"], { env: envEmpty, http: failHttp, log: () => { } });
  chk("空缓存 + 回源失败 → serve=false 且未写响应（回退原链路）", served === false && res.headersSent === false);

  console.log("\n=== 5. serve 批量 / 缓存复用 / singleflight ===");
  AK.resetMemory(); calls = 0;
  res = fakeRes();
  served = await AK.serve(res, ["1.600519", "0.000001"], { env: envBase, http: fakeHttp });
  body = JSON.parse(res.body);
  chk("批量 2 只：600519 命中已有磁盘缓存、000001 回源 1 次（calls=1）并落盘，list=2", served === true && calls === 1 && body.list.length === 2 && fs.existsSync(path.join(tmp, "000001.json")) && body.list[0].code === "600519" && body.list[1].code === "000001", "calls=" + calls);
  AK.resetMemory(); const before = calls;
  res = fakeRes();
  served = await AK.serve(res, ["1.600519", "0.000001"], { env: envBase, http: fakeHttp });
  chk("再次批量：两只都命中磁盘缓存（calls 不变）", served === true && calls === before && JSON.parse(res.body).list.length === 2);
  AK.resetMemory(); calls = 0;
  const tmpS = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-akline-sf-"));
  const slowHttp = { get(urlStr, options, cb) {
    calls++;
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    setTimeout(() => cb(resp), 30);
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  const envS = Object.assign({}, envBase, { ACADEMIC_KLINE_CACHE_DIR: tmpS });
  const rs = await Promise.all([AK.getRows("600519", { env: envS, http: slowHttp }), AK.getRows("600519", { env: envS, http: slowHttp }), AK.getRows("600519", { env: envS, http: slowHttp })]);
  chk("并发 getRows 合并为 1 次 HTTP（singleflight）", calls === 1 && rs.every((r) => r && r.rows.length === 70));

  console.log("\n=== 6. tryServe 三态 + syncCodes 预下载 ===");
  let fb = 0; res = fakeRes();
  const r0 = AK.tryServe(res, ["1.600519"], () => { fb++; }, { env: { ACADEMIC_KLINE_PRIMARY: "0" }, http: fakeHttp });
  chk("tryServe 未启用：同步调用回退（原 serveKlines）并返回 false", r0 === false && fb === 1);
  fb = 0; res = fakeRes();
  const r1 = AK.tryServe(res, ["1.600519"], () => { fb++; }, { env: envEmpty, http: failHttp, log: () => { } });
  await new Promise((r) => setTimeout(r, 80));
  chk("tryServe 启用但取数失败/无缓存：异步回退且未写响应", r1 === true && fb === 1 && res.headersSent === false);
  fb = 0; res = fakeRes();
  const r2 = AK.tryServe(res, ["1.600519"], () => { fb++; }, { env: envBase, http: fakeHttp });
  await new Promise((r) => setTimeout(r, 80));
  chk("tryServe 启用且成功：写响应、不回调回退", r2 === true && fb === 0 && res.headersSent === true && JSON.parse(res.body).list.length === 1);

  const tmpSync = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-akline-sync-"));
  const envSync = Object.assign({}, envBase, { ACADEMIC_KLINE_CACHE_DIR: tmpSync });
  calls = 0;
  const s1 = await AK.syncCodes(["600519", "000001"], { env: envSync, http: fakeHttp });
  chk("syncCodes 首次：synced=2 / rows=140 / calls=2", s1.total === 2 && s1.synced === 2 && s1.skipped === 0 && s1.failed === 0 && s1.rows === 140 && calls === 2, JSON.stringify(s1));
  const s2 = await AK.syncCodes(["600519", "000001"], { env: envSync, http: fakeHttp });
  chk("syncCodes 再次（TTL 内）：skipped=2，不再发 HTTP", s2.skipped === 2 && s2.synced === 0 && calls === 2);
  const s3 = await AK.syncCodes(["600519"], { env: envSync, http: fakeHttp, force: true });
  chk("syncCodes --force：强制重取（synced=1）", s3.synced === 1 && calls === 3);
  const syncFail = await AK.syncCodes(["600519"], { env: Object.assign({}, envSync, { ACADEMIC_KLINE_CACHE_DIR: tmpEmpty }), http: failHttp, log: () => { } });
  chk("syncCodes 失败计数（failed=1 不静默当成功）", syncFail.failed === 1 && syncFail.synced === 0 && syncFail.errors.length === 1);

  // CLI --help smoke（不联网）
  const cli = path.join(__dirname, "..", "tools", "academic_kline_sync.js");
  const helpOut = execFileSync(process.execPath, [cli, "--help"], { encoding: "utf8" });
  chk("CLI --help 可运行并打印用法", /academic_kline_sync\.js/.test(helpOut) && /--codes/.test(helpOut));
  chk("CLI --help 说明 --pool / --only-stale / --list", /--pool/.test(helpOut) && /--only-stale/.test(helpOut) && /--list/.test(helpOut));

  console.log("\n=== 7. CLI 选码：--pool / --only-missing / --only-stale / --list（离线，不取数） ===");
  const runCli2 = (argv, extraEnv) => execFileSync(process.execPath, [cli].concat(argv), {
    encoding: "utf8",
    env: Object.assign({}, process.env, { ACADEMIC_KLINE_CACHE_DIR: tmpSync, ACADEMIC_API_KEY: "afk_unit_test_placeholder" }, extraEnv || {}),
  });
  const jSyncEmpty = JSON.parse(runCli2(["--codes", "600519,000001", "--only-missing", "--list", "--json"]));
  const jEmptyMissing = JSON.parse(runCli2(["--codes", "600519,000001", "--only-missing", "--list", "--json"], { ACADEMIC_KLINE_CACHE_DIR: tmpEmpty }));
  chk("--only-missing：有缓存的 tmpSync 选出 0 个；空 tmpEmpty 选出 2 个（600519,000001）", jSyncEmpty.total === 0 && jEmptyMissing.total === 2 && jEmptyMissing.codes[0] === "600519" && jEmptyMissing.codes[1] === "000001", JSON.stringify(jEmptyMissing));
  const jFresh = JSON.parse(runCli2(["--codes", "600519,000001", "--only-stale", "--list", "--json"]));
  const jStaleAll = JSON.parse(runCli2(["--codes", "600519,000001", "--only-stale", "--list", "--json"], { ACADEMIC_KLINE_CACHE_TTL_MS: "0" }));
  chk("--only-stale：TTL 内（刚落盘）选出 0 个；TTL=0 时两只都过期被选中", jFresh.total === 0 && jStaleAll.total === 2, "fresh=" + jFresh.total + " stale=" + jStaleAll.total);
  // 造假数据根：仅写一个最小 daily_bars.js（正则只取顶层 6 位键），验证 --pool 与 --only-* 组合、--limit、文本 --list
  const fakeData = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-akline-data-"));
  fs.writeFileSync(path.join(fakeData, "daily_bars.js"), 'const DAILY_BARS = {"600001": {"close": [1, 2]}, "000002": {"close": [3]}, "300003": {"close": []}};\nmodule.exports = { DAILY_BARS };\n', "utf8");
  const envPool = { DSH_DATA_DIR: fakeData, ACADEMIC_KLINE_CACHE_DIR: tmpEmpty };
  const jPool = JSON.parse(runCli2(["--pool", "--list", "--json"], envPool));
  const jPoolMissing = JSON.parse(runCli2(["--pool", "--only-missing", "--list", "--json"], envPool));
  const jPoolLimit2 = JSON.parse(runCli2(["--pool", "--only-missing", "--limit", "2", "--list", "--json"], envPool));
  chk("--pool 从 <DATA>/daily_bars.js 取顶层代码并保序去重（3 只）", jPool.total === 3 && JSON.stringify(jPool.codes) === '["600001","000002","300003"]', JSON.stringify(jPool.codes));
  chk("--pool --only-missing：tmpEmpty 无缓存 → 3 只全选中；--limit 2 截断为前 2 只", jPoolMissing.total === 3 && jPoolLimit2.total === 2 && jPoolLimit2.codes[1] === "000002");
  const txtList = runCli2(["--codes", "sh600519, 000001,600519", "--list"], envPool);
  chk("--list 纯文本：标准化（去前缀/去重）后每行一个代码", txtList.trim().split(/\r?\n/).join(",") === "600519,000001", JSON.stringify(txtList.trim()));

  console.log("\n=== 8. SWR（ACADEMIC_KLINE_SWR=1，opt-in）：过期缓存立即返回旧数据 + 后台单飞刷新 + 失败冷却 ===");
  chk("SWR 默认关（swrOf）；仅 =1 启用；失败冷却默认 60000ms", AK.swrOf({}) === false && AK.swrOf({ ACADEMIC_KLINE_SWR: "0" }) === false && AK.swrOf({ ACADEMIC_KLINE_SWR: "1" }) === true && AK.swrRetryOf({}) === 60000);
  const tmpSwr = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-akline-swr-"));
  const envPrep = Object.assign({}, envBase, { ACADEMIC_KLINE_CACHE_DIR: tmpSwr });
  const swrPrep = await AK.syncCodes(["600519"], { env: envPrep, http: fakeHttp }); // 旧快照：close=1000+i（1069）
  const rows70New = rows70.map((r, i) => Object.assign({}, r, { close: 2000 + i })); // 后台刷新的“新快照”：close=2000+i（2069）
  const payloadNew = { ok: true, source: "akshare", data: { rows: rows70New.slice().reverse() }, meta: { fetched_at: "2026-12-19T18:30:00Z" } };
  let bgCalls = 0; let bgCb = null;
  const holdHttp = { get(urlStr, options, cb) { bgCalls++; const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payloadNew))); else if (ev === "end") fn(); return resp; } }; bgCb = () => cb(resp); return { on() { return this; }, setTimeout() { }, destroy() { } }; } };
  AK.resetMemory();
  const envSwrStale = Object.assign({}, envBase, { ACADEMIC_KLINE_CACHE_DIR: tmpSwr, ACADEMIC_KLINE_SWR: "1", ACADEMIC_KLINE_CACHE_TTL_MS: "0" });
  const oldFetchedAt = JSON.parse(fs.readFileSync(path.join(tmpSwr, "600519.json"), "utf8")).fetchedAt;
  const tSwr0 = Date.now();
  const swrPair = await Promise.all([AK.getRows("600519", { env: envSwrStale, http: holdHttp }), AK.getRows("600519", { env: envSwrStale, http: holdHttp })]);
  const swrElapsed = Date.now() - tSwr0;
  chk("TTL 过期 + SWR：两并发读取立即返回旧数据（cached/stale/from=disk-swr，旧 close=1069），不等待后台刷新", swrPrep.synced === 1 && swrPair.every((r) => r && r.cached === true && r.stale === true && r.from === "disk-swr" && r.rows.length === 70 && r.rows[69].close === 1069) && swrElapsed < 1000 && typeof bgCb === "function", "elapsed=" + swrElapsed + "ms");
  chk("后台刷新同 key 单飞：两次读取只触发 1 次上游（bgCalls=1, fetches=1）且刷新仍在途未写盘", bgCalls === 1 && AK.stat().fetches === 1 && AK.stat().staleHits === 2 && JSON.parse(fs.readFileSync(path.join(tmpSwr, "600519.json"), "utf8")).rows[69].close === 1069, "bgCalls=" + bgCalls + " fetches=" + AK.stat().fetches);
  bgCb(); await new Promise((r) => setTimeout(r, 80));
  const afterBg = JSON.parse(fs.readFileSync(path.join(tmpSwr, "600519.json"), "utf8"));
  const rMem = await AK.getRows("600519", { env: Object.assign({}, envSwrStale, { ACADEMIC_KLINE_CACHE_TTL_MS: "600000" }), http: holdHttp });
  chk("后台刷新成功 → 原子写盘为新快照（close=2069, fetchedAt 更新）并更新内存；TTL 内再读命中内存新数据", afterBg.rows[69].close === 2069 && afterBg.fetchedAt >= oldFetchedAt && rMem && rMem.from === "memory" && rMem.rows[69].close === 2069 && bgCalls === 1, "fetchedAt " + oldFetchedAt + "→" + afterBg.fetchedAt + " mem.from=" + (rMem && rMem.from));
  AK.resetMemory(); let failCalls = 0;
  const failHttp2 = { get() { failCalls++; const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; } };
  const f1 = await AK.getRows("600519", { env: envSwrStale, http: failHttp2 });
  await new Promise((r) => setTimeout(r, 60));
  const f2 = await AK.getRows("600519", { env: envSwrStale, http: failHttp2 });
  await new Promise((r) => setTimeout(r, 60));
  chk("后台刷新失败：仍返回旧数据（disk-swr, close=2069）且不抛错；冷却期内（默认 60s）第二次读取不再回源（failCalls=1）", f1 && f1.from === "disk-swr" && f1.rows[69].close === 2069 && f2 && f2.from === "disk-swr" && f2.rows[69].close === 2069 && failCalls === 1 && AK.stat().fetchFail === 1, "failCalls=" + failCalls + " fetchFail=" + AK.stat().fetchFail);
  AK.resetMemory();
  const rForce = await AK.getRows("600519", { env: envSwrStale, http: fakeHttp, force: true });
  chk("force:true 仍走阻塞回源（from=upstream，上游旧 payload close=1069），不被 SWR 短路", rForce && rForce.from === "upstream" && rForce.rows[69].close === 1069, rForce && rForce.from);

  for (const d of [tmp, tmpEmpty, tmpS, tmpSync, fakeData, tmpSwr]) fs.rmSync(d, { recursive: true, force: true });
  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
