#!/usr/bin/env node
/* =============================================================================
 * test/test_push_news.js — 消息面推送（本机 → 生产 lifanjie.cn）的专项测试，**全离线、零网络**
 *
 * 为什么必须单独测（这一层「错了也不报错」的三个方向）：
 *   ① **静默假成功**：本文件修掉的那个真缺陷 —— 推送脚本读老路径（`<仓库>/ai_news.json`）而数据 P4 之后
 *      在 `data/` ⇒ 它永远读到 0 条、打印「无消息面，跳过」并 **exit 0**。「今天没推送」与「推送没坏」分不开。
 *   ② **重复写生产**：去重键必须与 `ai_api.addNews` **逐字同源**，否则同一批消息会重复入库。
 *   ③ **退出码冒充成功**：推送成功与否的判据是**生产端能读回我们的指纹**（推完再 GET 复核），不是 HTTP 200。
 * 覆盖：数据根读取（含负向）/ 去重键与 ai_api 同源 / --since 过滤 / 指纹差集 / 登录失败不重试 /
 *       分批（≤200）/ 复核不一致必须失败 / 台账（原子写 + 轮数上限）/ CLI 退出码（--help=0、未知=2、读不到=1、dry=0）。
 * ⚠ **不测真推送**：那会真写生产（`POST https://lifanjie.cn/api/ai/news`）—— 与本仓「不拿生产做测试」一致。
 * 用法：node test/test_push_news.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) pass++; else { fail++; failures.push(label); }
  console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : ""));
};
const section = t => console.log("\n=== " + t + " ===");

const PN = require(path.join(ROOT, "scripts", "push_news.js"));
const AI = require(path.join(ROOT, "src", "server", "ai_api.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dshpush-"));
process.on("exit", () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { } });
const mkItem = (code, date, title) => ({ code: code, date: date, title: title, name: "测试票", kind: "news",
  sentiment: "bull", impact: "mid", note: "n" });

/* ---------- 1. 数据根：唯一来源 + 老路径不许复活 ---------- */
section("1. 数据根（本文件修掉的那个「静默假成功」）");
{
  const src = fs.readFileSync(path.join(ROOT, "scripts", "push_news.js"), "utf8");
  /* 静态钉子要**剥掉注释**再查：抬头那段"曾经写死老路径"的说明本身就含那个形状（不剥会自己撞自己）。 */
  const code = require(path.join(ROOT, "test", "_frontend_source.js")).stripComments(src);
  chk("★ 推送脚本从 `data_root.js` 取数据根（而不是自己拼路径）",
    /require\("\.\.\/data_root\.js"\)/.test(code) && /\bDATA\b/.test(code));
  chk("★ 负向钉子：不再出现 `path.join(__dirname, .., ai_news.json)` 那类老写法（P4 之前的老位置）",
    !/path\.join\(\s*__dirname\s*,\s*"\.\."\s*,\s*"ai_news\.json"/.test(code) &&
    !/path\.join\(\s*DIR\s*,\s*"ai_news\.json"\s*\)/.test(code));
  const miss = PN.loadLocal(path.join(tmp, "nodir"));
  chk("★ 文件不存在 ⇒ `ok:false` + 说清路径（**不是**「没有消息」）", miss.ok === false && /不存在/.test(miss.error) && /ai_news\.json/.test(miss.error), miss.error);
  const bad = path.join(tmp, "bad"); fs.mkdirSync(bad, { recursive: true });
  fs.writeFileSync(path.join(bad, "ai_news.json"), "{ 坏 JSON");
  chk("文件坏了 ⇒ 也是 `ok:false`（不许当成 0 条）", PN.loadLocal(bad).ok === false && /读不出来/.test(PN.loadLocal(bad).error));
  const good = path.join(tmp, "good"); fs.mkdirSync(good, { recursive: true });
  fs.writeFileSync(path.join(good, "ai_news.json"), JSON.stringify({ updatedAt: "2026-10-03T00:00:00Z", items: [mkItem("600000", "2026-10-03", "甲"), mkItem("600001", "2026-10-02", "乙")] }));
  const g = PN.loadLocal(good);
  chk("正常文件 ⇒ 条目数 / updatedAt 都对", g.ok === true && g.items.length === 2 && g.updatedAt === "2026-10-03T00:00:00Z");
}

/* ---------- 2. 去重键必须与 ai_api.addNews 同源 ---------- */
section("2. 幂等：去重键与 `ai_api.addNews` 逐字同源");
{
  const it = mkItem("300750", "2026-10-02", "宁德时代：某公告");
  chk("键形状 = code|date|标题前 80 字", PN.keyOf(it) === "300750|2026-10-02|宁德时代：某公告");
  const long = mkItem("300750", "2026-10-02", "x".repeat(120));
  chk("标题超过 80 字只取前 80（与 ai_api 的 `slice(0,80)` 一致）", PN.keyOf(long).length === "300750|2026-10-02|".length + 80);
  /* 与真实现对拍：同一批推两次，第二次必须全是「跳过」（键对得上才会跳过） */
  const d = path.join(tmp, "idem"); fs.mkdirSync(d, { recursive: true });
  const a1 = AI.addNews(d, [it]);
  const a2 = AI.addNews(d, [it]);
  chk("★ 与 ai_api 对拍：同一条推两次 ⇒ 第二次 `added:0 / skipped:1`（键同源）",
    a1.added === 1 && a2.added === 0 && a2.skipped === 1 && a2.total === 1, JSON.stringify({ a1: a1.added, a2: a2.added + "/" + a2.skipped, total: a2.total }));
}

/* ---------- 3. --since 过滤与指纹差集 ---------- */
section("3. --since 过滤 · 指纹差集");
{
  const items = [mkItem("600000", "2026-09-30", "a"), mkItem("600001", "2026-10-01", "b"), mkItem("600002", "2026-10-03", "c")];
  chk("--since 按日期字符串过滤（>= 给定日）", PN.filterSince(items, "2026-10-01").length === 2 && PN.filterSince(items, null).length === 3);
  const remote = [mkItem("600000", "2026-09-30", "a")];
  const m = PN.missingIn(items, remote);
  chk("★ 差集：生产缺 2 条（按同一键算）", m.missing.length === 2 && m.have === 1, JSON.stringify(m));
  chk("本地重复条目只算一次（不会因为重复就报「缺」）", PN.missingIn([items[0], items[0]], remote).missing.length === 0);
  chk("生产为空 ⇒ 全缺", PN.missingIn(items, []).missing.length === 3);
}

/* ---------- 4. push() 编排：登录 / 分批 / 复核（注入 fetch，零网络） ---------- */
section("4. push() 编排（注入 fetch）");
const mkFetch = plan => {
  const calls = [];
  const f = async (url, opt) => {
    const u = String(url), method = (opt && opt.method) || "GET";
    calls.push(method + " " + u.replace(/^https?:\/\/[^/]+/, ""));
    const h = { get: n => (n.toLowerCase() === "set-cookie" ? (plan.cookie || "") : "") };
    const body = r => ({ status: 200, headers: h, text: async () => JSON.stringify(r) });
    if (u.indexOf("/api/auth/login") >= 0) {
      if (plan.loginFail) return { status: 401, headers: h, text: async () => '{"error":"用户名或密码不对"}' };
      return { status: 200, headers: h, text: async () => '{"ok":true}' };
    }
    if (u.indexOf("/api/ai/news") >= 0 && method === "GET") return body({ count: plan.remote ? plan.remote.length : 0, items: plan.remote || [] });
    if (u.indexOf("/api/ai/news") >= 0 && method === "POST") {
      if (plan.postFail) return { status: 413, headers: h, text: async () => '{"error":"单次最多 200 条"}' };
      const sent = JSON.parse(opt.body).items;
      plan.remote = (plan.remote || []).concat(sent);
      if (!plan.verifyDrop) return body({ ok: true, added: sent.length, updated: 0, skipped: 0, total: (plan.remote || []).length });
      return body({ ok: true, added: sent.length, updated: 0, skipped: 0, total: (plan.remote || []).length });
    }
    return { status: 404, headers: h, text: async () => "{}" };
  };
  return { f: f, calls: calls, plan: plan };
};
const cred = { base: "https://lifanjie.cn", name: "admin", pass: "x" };
(async () => {
  {
    const t = mkFetch({ cookie: "dsh_sid=abc; Path=/", remote: [] });
    const r = await PN.push({ dir: tmp, cred: cred, fetch: t.f, local: { ok: true, file: "x", items: [mkItem("600000", "2026-10-03", "甲")] } });
    chk("★ 成功路径：登录 → 读前 → 写入 → 读后复核 ⇒ ok:true", r.ok === true && r.stage === "done" && r.added === 1 && r.verifiedMissing === 0, JSON.stringify(r));
    chk("★ 复核是**真的一次 GET**（不是拿 POST 的回执当复核）",
      t.calls.filter(c => c === "GET /api/ai/news").length === 2, t.calls.join(" → "));
    chk("生产条数前后都记下来了（0 → 1）", r.prodBefore === 0 && r.prodAfter === 1);
  }
  {
    const t = mkFetch({ loginFail: true, remote: [] });
    const r = await PN.push({ dir: tmp, cred: cred, fetch: t.f, local: { ok: true, file: "x", items: [mkItem("600000", "2026-10-03", "甲")] } });
    chk("★ 登录失败 ⇒ ok:false + stage:login + 不往下走", r.ok === false && r.stage === "login" && r.error.indexOf("登录失败") >= 0, r.error);
    chk("★ 登录**只试一次**（失败重试会把自己按 IP 锁死：5 次锁 5 分钟）",
      t.calls.filter(c => c.indexOf("POST /api/auth/login") >= 0).length === 1, t.calls.join(" → "));
  }
  {
    const many = Array.from({ length: 450 }, (_, i) => mkItem("6000" + String(i).padStart(2, "0"), "2026-10-03", "t" + i));
    const t = mkFetch({ cookie: "dsh_sid=abc", remote: [] });
    const r = await PN.push({ dir: tmp, cred: cred, fetch: t.f, local: { ok: true, file: "x", items: many } });
    chk("★ 分批：450 条 ⇒ 3 批（服务端单次硬限 200，>200 直接 413）", r.batches === 3 && r.added === 450, "batches=" + r.batches);
  }
  {
    const t = mkFetch({ cookie: "dsh_sid=abc", remote: [], postFail: true });
    const r = await PN.push({ dir: tmp, cred: cred, fetch: t.f, local: { ok: true, file: "x", items: [mkItem("600000", "2026-10-03", "甲")] } });
    chk("★ 写入失败（413）⇒ ok:false + 说清是哪一批 + 原因", r.ok === false && r.stage === "push" && /413/.test(r.error), r.error);
  }
  {
    /* 复核不一致：POST 说成功，但读回来少一条（模拟"写进去了但读不到"——生产磁盘满/被回滚） */
    const one = mkItem("600000", "2026-10-03", "甲");
    const t = mkFetch({ cookie: "dsh_sid=abc", remote: [] });
    const f2 = async (url, opt) => {
      const u = String(url), method = (opt && opt.method) || "GET";
      const h = { get: () => "dsh_sid=abc; Path=/" };
      if (u.indexOf("/api/auth/login") >= 0) return { status: 200, headers: h, text: async () => '{"ok":true}' };
      if (u.indexOf("/api/ai/news") >= 0 && method === "GET") return { status: 200, headers: h, text: async () => JSON.stringify({ count: 0, items: [] }) };
      return { status: 200, headers: h, text: async () => JSON.stringify({ ok: true, added: 1, updated: 0, skipped: 0, total: 1 }) };
    };
    const r = await PN.push({ dir: tmp, cred: cred, fetch: f2, local: { ok: true, file: "x", items: [one] } });
    chk("★★ 复核不一致（生产读不回）⇒ 必须 ok:false（HTTP 200 不算成功）",
      r.ok === false && r.stage === "verify" && r.verifiedMissing === 1, JSON.stringify({ ok: r.ok, stage: r.stage, miss: r.verifiedMissing }));
    void t;
  }
  {
    const t = mkFetch({ cookie: "dsh_sid=abc", remote: [] });
    const r = await PN.push({ dir: tmp, cred: cred, fetch: t.f, local: { ok: true, file: "x", items: [] } });
    chk("本地 0 条 ⇒ ok:true / stage:nothing，且**一次网络都不发**", r.ok === true && r.stage === "nothing" && t.calls.length === 0, t.calls.join(","));
  }
  {
    const t = mkFetch({ cookie: "dsh_sid=abc", remote: [] });
    const r = await PN.push({ dir: tmp, cred: cred, fetch: t.f, local: { ok: false, file: "/nope/ai_news.json", items: [], error: "本机消息面文件不存在：/nope/ai_news.json" } });
    chk("读不到本地文件 ⇒ 立刻 ok:false（不登录、不推送）", r.ok === false && r.stage === "load" && t.calls.length === 0);
  }

  /* ---------- 5. 台账 ---------- */
  section("5. 台账（原子写 + 轮数上限）");
  {
    const d = path.join(tmp, "led"); fs.mkdirSync(d, { recursive: true });
    const w = PN.writeLedger(d, { at: "t1", ok: true });
    chk("台账落盘且不留 .tmp（原子换名）", fs.existsSync(w.path) && !fs.existsSync(w.path + ".tmp"));
    chk("读回来能拿到那一轮", PN.readLedger(d).rounds.length === 1 && PN.readLedger(d).rounds[0].at === "t1");
    for (let i = 0; i < PN.LEDGER_CAP + 5; i++) PN.writeLedger(d, { at: "x" + i });
    const led = PN.readLedger(d);
    chk("★ 台账有上限（" + PN.LEDGER_CAP + " 轮），且砍的是**最早**的",
      led.rounds.length === PN.LEDGER_CAP && led.rounds[led.rounds.length - 1].at === "x" + (PN.LEDGER_CAP + 4), "轮数=" + led.rounds.length);
    chk("坏台账 ⇒ 读成空（不抛）", (function () { const b = path.join(tmp, "ledbad"); fs.mkdirSync(b, { recursive: true }); fs.writeFileSync(path.join(b, PN.LEDGER_NAME), "{坏"); return PN.readLedger(b).rounds.length === 0; })());
  }

  /* ---------- 6. CLI 契约（真 spawn，零网络） ---------- */
  section("6. CLI 契约（真 spawn：退出码 / --dry / --json）");
  const run = (args, dataDir, extraEnv) => {
    try {
      const out = execFileSync(process.execPath, [path.join(ROOT, "scripts", "push_news.js")].concat(args),
        { encoding: "utf8", env: Object.assign({}, process.env, { DSH_DATA_DIR: dataDir }, extraEnv || {}), stdio: ["ignore", "pipe", "pipe"] });
      return { code: 0, out: out };
    } catch (e) { return { code: e.status == null ? -1 : e.status, out: String((e.stdout || "") + (e.stderr || "")) }; }
  };
  {
    const empty = path.join(tmp, "clidata-empty"); fs.mkdirSync(empty, { recursive: true });
    chk("`--help` ⇒ 退出码 0（且**不**碰网络）", run(["--help"], empty).code === 0);
    chk("未知标志 ⇒ 退出码 2（入参闸门；不许静默当成「推送」）", run(["--bogus"], empty).code === 2);
    const r1 = run(["--dry"], empty);
    chk("★★ 读不到数据文件 ⇒ **退出码 1**（这正是本轮修掉的「静默假成功」：改前它退 0 并说「无消息面，跳过」）",
      r1.code === 1 && /不存在/.test(r1.out), "code=" + r1.code + " out=" + r1.out.trim().slice(0, 80));
    const have = path.join(tmp, "clidata-have"); fs.mkdirSync(have, { recursive: true });
    fs.writeFileSync(path.join(have, "ai_news.json"), JSON.stringify({ items: [mkItem("600000", "2026-10-03", "甲"), mkItem("600001", "2026-10-02", "乙")] }));
    const r2 = run(["--dry"], have);
    chk("有数据 + `--dry` ⇒ 退出码 0，并报出条数/日期范围/目标地址",
      r2.code === 0 && /条目：2/.test(r2.out) && /2026-10-02 ~ 2026-10-03/.test(r2.out) && /lifanjie\.cn/.test(r2.out), "code=" + r2.code);
    chk("`--dry` 绝不打印密码（凭证只回显**来源**）", !/pass/i.test(r2.out.replace(/凭证来源[^\n]*/g, "")));
    const r3 = run(["--dry", "--json"], have);
    let j = null; try { j = JSON.parse(r3.out.trim().split("\n").pop()); } catch (e) { }
    chk("`--json` ⇒ 最后一行是可解析的汇总（stage=dry / items=2 / hasPass 字段在）",
      r3.code === 0 && !!j && j.stage === "dry" && j.items === 2 && typeof j.hasPass === "boolean", JSON.stringify(j));
    const r4 = run(["--dry", "--since=2026-10-03"], have);
    chk("`--since` 在 CLI 上也生效（2 → 1 条）", r4.code === 0 && /条目：1/.test(r4.out));
  }

  console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
  if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
})();
