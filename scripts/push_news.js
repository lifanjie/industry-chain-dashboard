#!/usr/bin/env node
/* =============================================================================
 * push_news.js — 把**本机分析出来的消息面**推送到生产看板（lifanjie.cn）
 *
 * ---------- 它在整条链路里的位置 ----------
 *   本机 DSH Agent 分析（`tools/news_agent.js --queue/--push`、夜间队列、金十/财联社自动抓取）
 *     → 本机 `data/ai_news.json`（唯一写入实现仍是 `ai_api.addNews`）
 *     → **本文件**（HTTPS）→ 生产 `POST /api/ai/news`（同一份 `ai_api.addNews`，幂等 upsert）
 *     → 生产看板「📰 消息面」；生产 23:00 的 `news_archive` 会把它们冻结成逐日存档。
 *   为什么走 HTTP 而不是 scp：生产只开 443（nginx 反代到 127.0.0.1:8008），22 端口本机没有可用凭据；
 *   而写入口本来就有一个（`POST /api/ai/news`，全仓唯一允许的写操作）。
 *
 * ---------- 四条纪律（这个入口会**真写生产**，所以每条都要能被复核）----------
 *   ① **数据根只有一个来源**：本机条目读 `data_root.DATA + /ai_news.json`。
 *      ⚠ 这里曾经写死 `path.join(__dirname, "..", "ai_news.json")`（P4 之前的老位置）⇒ P4 把数据搬进
 *      `data/` 之后它**永远读不到**，于是打印「本地 ai_news.json 无消息面，跳过」并 **exit 0** ——
 *      一个静默的假成功（实测 2026-10-03 复现）。现在读不到文件是**错误**（exit 1），不是"没有消息"。
 *   ② **幂等**：去重键与 `ai_api.addNews` **逐字同源**（`code|date|title 前 80 字`）⇒ 同一批推 N 次结果相同；
 *      单次请求 ≤200 条（服务端硬限，413），所以本文件分批。
 *   ③ **复核才算成功**：推完**再 GET 一次** `/api/ai/news`，逐条确认生产端能读回我们的指纹；
 *      缺任何一条 ⇒ exit 1（"退出码 0"从来不是判据）。读数写进台账。
 *   ④ **留证**：每轮追加 `data/news_push_log.json`（推了什么、生产前后各多少条、复核缺了几条、错误），
 *      与 `picks_log.json` / `news_feed.json` 同一处置（都在数据根、不入版本、有轮数上限）。
 *
 * ---------- 凭证（都不进日志）----------
 *   优先级：`--name/--base` 覆盖 > `DSH_PUSH_PASS`（只覆盖密码）> 凭证文件
 *   （`DSH_PUSH_CRED` 或 `<仓库>/archive/dev-out/dev-json/_push_cred.json`，兼容老的根目录位置）。
 *   文件形状：`{"base":"https://lifanjie.cn","name":"admin","pass":"…"}`。**绝不打印密码与会话 cookie**。
 *
 * ---------- 用法 ----------
 *   node scripts/push_news.js --dry                 # 只看本机有什么（不登录、不推送）
 *   node scripts/push_news.js                       # 推送全部本地条目（幂等）
 *   node scripts/push_news.js --since=2026-10-01    # 只推某天起的条目
 *   node scripts/push_news.js --base https://lifanjie.cn --name admin
 *   node scripts/push_news.js --json                # 机器可读的一行汇总
 *   退出码：0 = 推送完成 / 已全部在生产；1 = 失败（读不到数据 / 登录失败 / 写入失败 / **复核不一致**）；2 = 入参错
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { ROOT, DATA } = require("../data_root.js");

const CRED_PATH = process.env.DSH_PUSH_CRED
  ? path.resolve(process.env.DSH_PUSH_CRED)
  : path.join(ROOT, "archive", "dev-out", "dev-json", "_push_cred.json");
/* ⚠ **不再回退读"项目根下的那份凭证"**（P1 之前的旧位置）：读它要拿 ROOT 去拼文件名，而 lint 规则①
 *   （数据根纪律）**当场就抓到了那一行** —— 2026-10-03 实测：`✗ scripts/push_news.js:46 通过 ROOT 访问项目根
 *   的数据文件`。旧位置的文件在 P1 搬迁时已经挪进 archive（实测根目录已无此文件）⇒ 那条回退本来就是死代码。
 *   要换位置请用 `DSH_PUSH_CRED`（显式、可测）。 */
const LEDGER_NAME = "news_push_log.json";
const LEDGER_CAP = 200;        /* 台账最多留多少轮（与 news_feed 的 cap 同一处置：只留事实） */
const BATCH = 200;             /* 服务端硬限：单次最多 200 条（server.js 对 >200 直接 413） */

const args = process.argv.slice(2);
const has = n => args.indexOf(n) >= 0;
/* `--x V` 与 `--x=V` **两种写法都认**（只有一种时用户会以为自己传了参数） */
const val = (n, d) => {
  const i = args.indexOf(n);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  const eq = args.filter(a => a.indexOf(n + "=") === 0)[0];
  return eq ? eq.slice(n.length + 1) : d;
};
/* 入参闸门（唯一实现 `src/shared/cli_flags.js`）：`--help` 退 0、未知标志退 2，都在**任何网络动作之前**。
 * 这是全仓唯一会真写到生产的研发入口，而它默认就是"推"（要 `--dry` 才只看）。
 * ⚠ **只在作为主模块时判**（`gateCli()` 由 `require.main` 那一支调用）：被 `require` 时 `process.argv`
 *   是**调用方**的参数 —— 实测踩过：`test/test_push_news.js --e2e` 在加载本模块时被这个闸门拦下并 exit 2
 *   （测试自己的旗标被当成本脚本的未知参数）。仓里其它 CLI 也都是把这个闸门放在 `require.main === module` 里。 */
const KNOWN = ["--dry", "--status", "--base", "--name", "--since", "--json", "--help", "-h"];
const USAGE = "用法：node scripts/push_news.js [--dry|--status] [--base URL] [--name 账号] [--since=YYYY-MM-DD] [--json]";
function gateCli() {
  const g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
}

/* ---------- 纯函数（可离线测） ---------- */
/** 去重键：**必须与 `ai_api.addNews` 的 key 逐字相同**（同 code+date+标题前 80 字 = 同一条）。 */
function keyOf(x) {
  return [x && x.code, (x && x.date) || "", String((x && x.title) || "").slice(0, 80)].join("|");
}
/** 读本机消息面。⚠ 文件不存在 / 坏掉 = **错误**（不是"没有消息"）—— 见抬头纪律①。 */
function loadLocal(dir) {
  const p = path.join(dir || DATA, "ai_news.json");
  if (!fs.existsSync(p)) return { ok: false, file: p, items: [], error: "本机消息面文件不存在：" + p };
  let j = null;
  try { j = JSON.parse(fs.readFileSync(p, "utf8")); }
  catch (e) { return { ok: false, file: p, items: [], error: "本机消息面文件读不出来：" + e.message }; }
  const items = (j && Array.isArray(j.items)) ? j.items : [];
  return { ok: true, file: p, items: items, updatedAt: (j && j.updatedAt) || null };
}
/** 只留 `--since` 之后的条目（按 date 字符串比较，取前 10 位归一）。 */
function filterSince(items, since) {
  if (!since) return (items || []).slice();
  const s = String(since).replace(/\//g, "-").slice(0, 10);
  return (items || []).filter(x => String((x && x.date) || "").replace(/\//g, "-").slice(0, 10) >= s);
}
/** 本地指纹 vs 生产指纹 → 缺哪些。返回 {missing:[key…], have:n}。 */
function missingIn(localItems, remoteItems) {
  const have = {};
  (remoteItems || []).forEach(x => { have[keyOf(x)] = 1; });
  const missing = [];
  const seen = {};
  (localItems || []).forEach(x => { const k = keyOf(x); if (seen[k]) return; seen[k] = 1; if (!have[k]) missing.push(k); });
  return { missing: missing, have: Object.keys(have).length };
}

/** ★ 2026-11-10：推送后服务端**应当仍持有**哪些条目（纯函数）。
 *  `ai_api.addNews` 的真实语义：已存在的键就地更新（不改变顺序）、新键追加到末尾、最后只保留末 `cap` 条；
 *  `GET /api/ai/news` 回的正是这末 cap 条 ⇒ 被上限挤掉的**最旧**条目不可能读回，
 *  拿它们判「缺」就是假失败（实测台账：added=84/114 而 verifiedMissing=49/94，每次全量推送 exit 1）。
 *  `cap` 取自服务端 GET 的 `cap` 字段（唯一实现 `ai_api.NEWS_CAP`）；**拿不到就返回 null**，
 *  调用方退回「校验全部」—— 判不了时只许更严，不许放宽。 */
function expectedRetained(beforeItems, pushedItems, cap) {
  const n = Number(cap);
  if (!(n > 0)) return null;
  const seen = {};
  const merged = (beforeItems || []).slice();
  merged.forEach(x => { seen[keyOf(x)] = 1; });
  (pushedItems || []).forEach(x => { const k = keyOf(x); if (seen[k]) return; seen[k] = 1; merged.push(x); });
  return merged.slice(-n);
}
function readLedger(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir || DATA, LEDGER_NAME), "utf8"));
    return { updatedAt: j.updatedAt || null, rounds: Array.isArray(j.rounds) ? j.rounds : [] };
  } catch (e) { return { updatedAt: null, rounds: [] }; }
}
function writeLedger(dir, round) {
  const old = readLedger(dir);
  const rec = { updatedAt: new Date().toISOString(), note: "消息面推送台账：每轮一条（本地→生产）。", rounds: old.rounds.concat([round]).slice(-LEDGER_CAP) };
  const p = path.join(dir || DATA, LEDGER_NAME), tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(rec));
  fs.renameSync(tmp, p);                     /* 原子换名：读到半份台账比读不到更糟 */
  return { path: p, rounds: rec.rounds.length, capped: old.rounds.length + 1 > LEDGER_CAP };
}
/** 凭证：文件 + 环境变量 + 命令行覆盖（只回显来源，**不回显内容**）。 */
function resolveCred(o) {
  const opt = o || {};
  let cred = { base: "https://lifanjie.cn", name: "admin", pass: "" }, src = "默认值";
  const cp = fs.existsSync(CRED_PATH) ? CRED_PATH : null;
  if (cp) {
    try { const c = JSON.parse(fs.readFileSync(cp, "utf8")); if (c && typeof c === "object") { cred = Object.assign(cred, c); src = "文件 " + cp; } }
    catch (e) { src = "文件读不出来（用默认值）：" + cp; }
  }
  if (process.env.DSH_PUSH_PASS) { cred.pass = process.env.DSH_PUSH_PASS; src += " + 环境变量密码"; }
  /* ★ 也可以**直接用现成会话**（`DSH_PUSH_COOKIE`：只放 `dsh_sid` 的值，不带前缀）：
   *   来历 —— 生产 admin 口令本机没有，而"口令"与"会话"是**同一个鉴权体系**的两条路；
   *   本仓早有先例：环路的 `--health-session=auto` / `DSH_HEALTH_COOKIE` 就是读未过期会话去读 `/api/health`。
   *   cookie **不进日志**（只报来源）；拿它做的事与"登录后推送"完全一样。 */
  if (process.env.DSH_PUSH_COOKIE) { cred.cookie = process.env.DSH_PUSH_COOKIE; src += " + 环境变量会话"; }
  if (opt.base) cred.base = opt.base;
  if (opt.name) cred.name = opt.name;
  cred.base = String(cred.base).replace(/\/+$/, "");
  return { cred: cred, src: src, hasPass: !!cred.pass, hasAuth: !!(cred.pass || cred.cookie) };
}
/* ---------- 网络（可注入 fetch，离线可测） ---------- */
function makeHttp(f) {
  const fetchFn = f || (typeof fetch === "function" ? fetch : null);
  if (!fetchFn) throw new Error("没有可用的 fetch（Node ≥18 自带；测试时注入 opts.fetch）");
  return async function req(method, url, opt) {
    const o = opt || {};
    try {
      const r = await fetchFn(url, { method: method, headers: o.headers || {}, body: o.body, redirect: "manual" });
      let json = null, text = "";
      try { text = await r.text(); } catch (e) { }
      try { json = text ? JSON.parse(text) : null; } catch (e) { }
      return { status: r.status, json: json, text: text, setCookie: (r.headers && r.headers.get) ? (r.headers.get("set-cookie") || "") : "" };
    } catch (e) { return { status: 0, json: null, text: "", setCookie: "", error: e.message }; }
  };
}
/** 登录一次。⚠ **失败不重试**：服务端按 IP 计失败次数（5 次锁 5 分钟），重试只会把自己锁死。 */
async function login(req, cred) {
  const r = await req("POST", cred.base + "/api/auth/login",
    { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: cred.name, pass: cred.pass }) });
  if (r.error) return { ok: false, error: "登录请求失败（网络）：" + r.error };
  const token = (String(r.setCookie).match(/dsh_sid=([^;]+)/) || [])[1];
  if (!token) return { ok: false, error: "登录失败（HTTP " + r.status + "）：" + String(r.text || "").slice(0, 200) };
  return { ok: true, token: token };
}
/** 推送主流程（纯编排，网络全走注入的 req ⇒ 离线可测）。 */
async function push(o) {
  const opt = o || {};
  const req = opt.req || makeHttp(opt.fetch);
  const dir = opt.dir || DATA;
  const local = opt.local || loadLocal(dir);
  const out = { ok: false, stage: "load", local: (local.items || []).length, file: local.file,
    added: 0, updated: 0, skipped: 0, prodBefore: null, prodAfter: null, verifiedMissing: null,
    verifiedScope: null, evictedByCap: null, batches: 0, error: "" };
  if (!local.ok) { out.error = local.error; return out; }

  const items = filterSince(local.items, opt.since);
  out.picked = items.length;
  if (!items.length) { out.ok = true; out.stage = "nothing"; out.error = ""; return out; }   /* 没有新条目 ⇒ 成功 */

  /* 鉴权：给了现成会话就直接用（`DSH_PUSH_COOKIE`），否则用账号密码登录一次。
   * 两条路走的是**同一个**鉴权体系与**同一个**写入口（`POST /api/ai/news`），不是第二套通道。 */
  let token = opt.cookie || null;
  if (token) { out.authSrc = "cookie"; }
  else {
    out.stage = "login";
    const lg = await login(req, opt.cred);
    if (!lg.ok) { out.error = lg.error; return out; }
    token = lg.token; out.authSrc = "password";
  }
  const H = { "Content-Type": "application/json", "Cookie": "dsh_sid=" + token };

  /* 推送前先读一次生产（既是基线读数，也算一次"生产端现在有什么"的证据） */
  out.stage = "read-before";
  const before = await req("GET", opt.cred.base + "/api/ai/news", { headers: { "Cookie": "dsh_sid=" + token } });
  if (before.error || before.status !== 200 || !before.json) {
    out.error = "推送前读生产失败（HTTP " + before.status + "）：" + String(before.error || before.text || "").slice(0, 160);
    return out;
  }
  out.prodBefore = before.json.count;

  out.stage = "push";
  for (let i = 0; i < items.length; i += BATCH) {
    const chunk = items.slice(i, i + BATCH);
    const r = await req("POST", opt.cred.base + "/api/ai/news", { headers: H, body: JSON.stringify({ items: chunk }) });
    out.batches++;
    if (r.error || r.status !== 200 || !r.json || r.json.ok !== true) {
      out.error = "第 " + out.batches + " 批写入失败（HTTP " + r.status + "）：" + String(r.error || r.text || "").slice(0, 200);
      return out;
    }
    out.added += r.json.added || 0; out.skipped += r.json.skipped || 0; out.updated += r.json.updated || 0;
  }

  /* ★ 复核：读回来逐条对指纹（"问题消失"才算成功，退出码不算） */
  out.stage = "verify";
  const after = await req("GET", opt.cred.base + "/api/ai/news", { headers: { "Cookie": "dsh_sid=" + token } });
  if (after.error || after.status !== 200 || !after.json || !Array.isArray(after.json.items)) {
    out.error = "推送后复核读生产失败（HTTP " + after.status + "）：" + String(after.error || after.text || "").slice(0, 160);
    return out;
  }
  out.prodAfter = after.json.count;
  /* 只校验"服务端还能持有"的那部分：cap 由服务端公开；拿不到 ⇒ scope=null ⇒ 退回校验全部 */
  const scope = expectedRetained(before.json.items, items, after.json.cap);
  out.verifiedScope = scope ? scope.length : items.length;
  const scopeKeys = {};
  (scope || items).forEach(x => { scopeKeys[keyOf(x)] = 1; });
  out.evictedByCap = items.filter(x => !scopeKeys[keyOf(x)]).length;
  const m = missingIn(scope || items, after.json.items);
  out.verifiedMissing = m.missing.length;
  if (m.missing.length) { out.error = "复核不一致：生产端读不回 " + m.missing.length + " 条（例：" + m.missing[0] + "）"; return out; }
  out.ok = true; out.stage = "done";
  return out;
}

/** 只读体检（`--status`）：登录 → 读生产 → 报"本机有、生产缺"的差集 + 最近一次推送台账。
 *  不改任何东西（连台账都不写）—— 推之前想知道"还欠多少条"就用它。退出码：0 = 读到了；1 = 读不到/登录失败。 */
async function status(o) {
  const opt = o || {};
  const req = opt.req || makeHttp(opt.fetch);
  const local = opt.local || loadLocal(opt.dir || DATA);
  if (!local.ok) return { ok: false, stage: "load", error: local.error };
  let token = opt.cookie || null;
  if (!token) {
    const lg = await login(req, opt.cred);
    if (!lg.ok) return { ok: false, stage: "login", error: lg.error };
    token = lg.token;
  }
  const r = await req("GET", opt.cred.base + "/api/ai/news", { headers: { "Cookie": "dsh_sid=" + token } });
  if (r.error || r.status !== 200 || !r.json || !Array.isArray(r.json.items)) {
    return { ok: false, stage: "read", error: "读生产失败（HTTP " + r.status + "）：" + String(r.error || r.text || "").slice(0, 160) };
  }
  const picked = filterSince(local.items, opt.since);
  /* 与 push 同一口径：只问"服务端还能持有"的那部分；被上限挤掉的条数单独报，不混进 missing */
  const scope = expectedRetained(r.json.items, picked, r.json.cap) || picked;
  const m = missingIn(scope, r.json.items);
  const scopeKeys = {};
  scope.forEach(x => { scopeKeys[keyOf(x)] = 1; });
  const last = (opt.ledger && opt.ledger.rounds && opt.ledger.rounds.length) ? opt.ledger.rounds[opt.ledger.rounds.length - 1] : null;
  return { ok: true, stage: "status", local: local.items.length, picked: picked.length, remote: r.json.count,
    cap: Number(r.json.cap) || null, verifiedScope: scope.length, evictedByCap: picked.filter(x => !scopeKeys[keyOf(x)]).length,
    missing: m.missing.length, samples: m.missing.slice(0, 3), last: last };
}

/* ---------- CLI ---------- */
async function main() {
  gateCli();                     /* ★ 闸门在这里：任何读盘/网络动作之前（且只在作为主模块时） */
  const dry = has("--dry"), asJson = has("--json");
  const { cred, src, hasPass, hasAuth } = resolveCred({ base: val("--base", null), name: val("--name", null) });

  const local = loadLocal(DATA);
  if (!local.ok) {                                   /* ★ 读不到就是错误，绝不退 0（那个假成功是本轮修掉的东西） */
    if (asJson) console.log(JSON.stringify({ ok: false, stage: "load", error: local.error, file: local.file }));
    else console.error("[push] " + local.error + "\n        数据根由 data_root.DATA 决定（当前 " + DATA + "，可用 DSH_DATA_DIR 重定向）");
    return 1;
  }
  const items = filterSince(local.items, val("--since", null));
  const dates = items.map(x => String(x.date || "")).filter(Boolean).sort();
  const kinds = {};
  items.forEach(x => { const k = x.kind || "news"; kinds[k] = (kinds[k] || 0) + 1; });

  if (dry) {
    const sum = { ok: true, stage: "dry", base: cred.base, file: local.file, items: items.length,
      all: local.items.length, from: dates[0] || null, to: dates[dates.length - 1] || null, kinds: kinds, credSrc: src, hasPass: hasPass };
    if (asJson) console.log(JSON.stringify(sum));
    else console.log("[push] --dry（不登录、不推送）\n" +
      "  本机文件：" + local.file + "\n" +
      "  条目：" + items.length + (items.length !== local.items.length ? "（全量 " + local.items.length + "，按 --since 过滤后）" : "") +
      "　日期：" + (dates[0] || "—") + " ~ " + (dates[dates.length - 1] || "—") + "\n" +
      "  类型：" + (Object.keys(kinds).map(k => k + " " + kinds[k]).join(" · ") || "—") + "\n" +
      "  目标：" + cred.base + "（账号 " + cred.name + "，凭证来源 " + src + "）");
    return 0;
  }
  /* `--status`（只读体检）：登录 → 读生产 → 报差集 + 最近一次推送；**不写台账、不改任何东西** */
  if (has("--status")) {
    if (!hasAuth) {
      if (asJson) console.log(JSON.stringify({ ok: false, stage: "cred", error: "缺少密码" }));
      else console.error("[push] 缺少密码：请建 " + CRED_PATH + "（{\"base\",\"name\",\"pass\"}）或设环境变量 DSH_PUSH_PASS");
      return 1;
    }
    const st = await status({ cred: cred, cookie: cred.cookie || null, dir: DATA, since: val("--since", null), ledger: readLedger(DATA) });
    if (asJson) console.log(JSON.stringify(st));
    else if (!st.ok) console.error("[push] --status 失败（" + st.stage + "）：" + st.error);
    else console.log("[push] --status → " + cred.base + "\n" +
      "  本机 " + st.local + " 条（按 --since 过滤后 " + st.picked + " 条）· 生产 " + st.remote + " 条\n" +
      "  生产还缺 " + st.missing + " 条" + (st.missing ? "（例：" + st.samples.join(" · ") + "）" : " ✓ 已同步") + "\n" +
      "  最近一次推送：" + (st.last ? (st.last.at + " · 新增 " + st.last.added + " / 跳过 " + st.last.skipped + " · " + (st.last.ok ? "成功" : "失败：" + st.last.error)) : "（台账里还没有记录）"));
    return st.ok ? 0 : 1;
  }
  if (!items.length) {
    if (asJson) console.log(JSON.stringify({ ok: true, stage: "nothing", file: local.file, items: 0, all: local.items.length }));
    else console.log("[push] 没有可推的条目（文件里 " + local.items.length + " 条，按 --since 过滤后 0 条）—— 无需推送");
    return 0;
  }
  if (!hasAuth) {
    if (asJson) console.log(JSON.stringify({ ok: false, stage: "cred", error: "缺少凭据（密码或会话）" }));
    else console.error("[push] 缺少凭据：请建 " + CRED_PATH + "（{\"base\",\"name\",\"pass\"}）或设环境变量\n" +
      "        DSH_PUSH_PASS（密码）· DSH_PUSH_COOKIE（现成会话的 dsh_sid，不含前缀）");
    return 1;
  }

  const r = await push({ cred: cred, cookie: cred.cookie || null, dir: DATA, since: val("--since", null) });
  const round = { at: new Date().toISOString(), base: cred.base, by: cred.name, auth: r.authSrc || null,
    file: path.basename(local.file),
    localAll: local.items.length, picked: r.picked, added: r.added, updated: r.updated, skipped: r.skipped,
    prodBefore: r.prodBefore, prodAfter: r.prodAfter, verifiedMissing: r.verifiedMissing,
    verifiedScope: r.verifiedScope, evictedByCap: r.evictedByCap, batches: r.batches,
    ok: r.ok, stage: r.stage, error: r.error || "" };
  let led = null;
  try { led = writeLedger(DATA, round); } catch (e) { round.error = (round.error ? round.error + "；" : "") + "台账写入失败：" + e.message; }

  if (asJson) {
    console.log(JSON.stringify({ ok: r.ok, stage: r.stage, picked: r.picked, added: r.added, updated: r.updated, skipped: r.skipped,
      prodBefore: r.prodBefore, prodAfter: r.prodAfter, verifiedMissing: r.verifiedMissing,
      verifiedScope: r.verifiedScope, evictedByCap: r.evictedByCap, batches: r.batches,
      error: r.error || null, ledger: led ? led.path : null }));
  } else if (r.ok) {
    console.log("[push] 完成 → " + cred.base + "\n" +
      "  本机 " + local.items.length + " 条（本轮推 " + r.picked + " 条，分 " + r.batches + " 批）\n" +
      "  生产：新增 " + r.added + " · 更新 " + r.updated + " · 幂等跳过 " + r.skipped + "\n" +
      "  生产条数：" + r.prodBefore + " → " + r.prodAfter + "　复核：可持有的 " + r.verifiedScope + " 条全部指纹都能读回 ✓" +
      (r.evictedByCap ? "（被 2000 条上限挤掉 " + r.evictedByCap + " 条最旧条目，不算漏推）" : "") + "\n" +
      "  台账：" + (led ? led.path + "（" + led.rounds + " 轮）" : "未写成"));
  } else {
    console.error("[push] 失败（" + r.stage + "）：" + r.error);
    if (led) console.error("        台账已记这一轮：" + led.path);
  }
  return r.ok ? 0 : 1;
}

module.exports = { keyOf, loadLocal, filterSince, missingIn, expectedRetained, readLedger, writeLedger, resolveCred, makeHttp, login, push, status,
  LEDGER_NAME, LEDGER_CAP, BATCH, CRED_PATH };

/* ★ 用 `process.exitCode` 而不是 `process.exit()`：Node 25 + undici 在**还有 keep-alive 句柄时**硬退会撞
 * libuv 的 `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`（实测 2026-10-03：登录失败那一轮
 * 退出码成了 -1073740791 而不是 1）—— 退出码必须确定，所以让它自然退出、只设码。 */
if (require.main === module) main().then(code => { process.exitCode = typeof code === "number" ? code : 0; })
  .catch(e => { console.error("[push] 异常：" + (e && e.message)); process.exitCode = 1; });
