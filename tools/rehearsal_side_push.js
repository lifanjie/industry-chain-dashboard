#!/usr/bin/env node
/* =============================================================================
 * rehearsal_side_push.js — 「今天这一天的建仓信号，真的会推出去吗」的**全链路演练**（★ N351）
 *
 * 为什么要它：到 N350 为止，这条链的每一环都有判据，但**没有一次是把它们串起来跑的** ——
 *   链在服务进程里跑、投递要真上游、健康面要真装配。本工具用**真服务 + 真收盘链 + 合成的一个
 *   交易日留痕 + 本机回环桩**把这四件事一次跑通，回答一个问题：
 *     「服务起来了 ⇒ 启动补算链跑到 alerts 步 ⇒ 侧别采集 ⇒ 投递出去 ⇒ /api/health 说 '已推 N 条'」
 *   这条**只有真实交易日才会走**的路径，今天是不是通的。
 *
 * ⚠ 边界（诚实说清）：本工具证明到 **webhook 收到 2xx** 为止 —— **到没到微信/手机本地证明不了**。
 *   它也不能替代真实交易日：它用的是**合成留痕**与**本机桩**，真实那天的上游数据、真实 Server酱
 *   与真实到达只能等那天。
 *
 * 隔离（三条都要）：
 *   ① 数据根 = **临时副本**（`fs.cpSync` 一份真 `data/`），所有写入都落在副本里，真 `data/` 只被读；
 *   ② 投递 = **本机回环桩**（`ALERT_WEBHOOK` 指向它，并删掉副本里的 `.alert_webhook`）⇒ 绝不发真消息；
 *   ③ 端口取一个与真服务不同的（默认 8131，`--port=` 可改），不碰正在跑的那一个。
 *
 * 用法：
 *   node tools/rehearsal_side_push.js [--port=8131] [--keep] [--timeout=240]
 *   退出码：0 = 全绿；1 = 有判据没过；2 = 参数错 / 服务起不来。
 *
 * ⚠ 本工具里**故意重复**了一份规则阈值（区间位 ≤35 / 量比 ≥1.3 / 20 日涨幅 ≥20 / …）：那是**判据的 oracle**，
 *   不是第二条生产实现 —— 生产路径仍然只有 `signals_core.lsState` 与 `leftside_core` 的 rightRaw 一份。
 *   重复的用处正是"规则被改了而我没意识到"时当场红（阈值写死在工具里就是它的意义）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http"), cp = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "data");

const args = process.argv.slice(2);
const VAL = (n, d) => { const a = args.filter(x => x.indexOf(n + "=") === 0)[0]; return a == null ? d : a.slice(n.length + 1); };
/* ★ N351：入参闸门走**唯一实现** `src/shared/cli_flags.js`（`--help` 退 0、未知标志退 2，都在"做任何事之前"）——
 *   本工具会起服务并让收盘链真跑一遍，拼错一个字母就变成"跑一件别的事"，闸门必须最先。 */
const KNOWN = ["--port", "--keep", "--timeout", "--producer"];
const _g = require("../src/shared/cli_flags.js").apply(args, KNOWN, "用法：node tools/rehearsal_side_push.js [--port=8131] [--keep] [--timeout=240] [--producer]");
if (_g.exit !== null) process.exit(_g.exit);
const PRODUCER = args.indexOf("--producer") >= 0;
const PORT = parseInt(VAL("--port", "8131"), 10), KEEP = args.indexOf("--keep") >= 0, BUDGET = parseInt(VAL("--timeout", "240"), 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const chk = (label, ok, extra) => { if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };

/* 合成「还没推过的下一个交易日」：真根最新留痕日 + 1 天，且保证台账里没有它 */
const nextDay = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + (n || 1)); return t.toISOString().slice(0, 10); };

(async function () {
  if (!fs.existsSync(SRC)) { console.log("✗ 找不到真数据根：" + SRC); process.exit(2); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-rehearse-"));
  console.log("① 拷一份真数据根（只读真根）→ " + tmp);
  fs.cpSync(SRC, tmp, { recursive: true });
  [".alert_webhook", "sessions.json"].forEach(f => { try { fs.rmSync(path.join(tmp, f)); } catch (e) { } });

  let base = "2026-01-01", baseRow = null;
  try { const r = JSON.parse(fs.readFileSync(path.join(tmp, "side_recent.json"), "utf8")); const d = (r.days || []).slice(-1)[0]; if (d) { base = String(d.date); baseRow = d; } } catch (e) { }
  let logged = [];
  try { const l = JSON.parse(fs.readFileSync(path.join(tmp, "alerts_log.json"), "utf8")); logged = ((l.items || []).filter(x => /^side/.test(String(x.rule || "")))).map(x => String(x.code)); } catch (e) { }
  let DAY = nextDay(base);
  /* ★ N371：合成的应当是**下一个交易日**，不是"下一个日历日" —— 真根最新是 09-30 时，`nextDay` 给的是
   *   **10-01（国庆休市）**，于是整个演练跑在一根"休市日"的留痕上：健康面那条会走 `dayState=holiday`
   *   的分支、`⏰ 对 … 开盘有效` 也永远等于"下一个自然日"那一类的巧合值。改成跳过休市日后，
   *   现在演练的就是 **10-08**（节后首个交易日）—— 与用户真正会经历的那一天同形。 */
  const TDC = require(path.join(ROOT, "src", "shared", "trading_days.js"));
  for (let i = 0; i < 20 && (logged.indexOf(DAY) >= 0 || TDC.dayStateOf(DAY, SRC).state !== "trading"); i++) DAY = nextDay(DAY);
  /* ★ N353：合成留痕的价**由真日线独立算出来**（🎯 锚今收；⭐/🚀 锚 MA10）—— 这样下面那条断言才有意义：
   *   「消息里挂的价 == 我按日线算出来的锚」，锚点写错或算法跑偏都会当场红。
   *   代码/名称取自真留痕的最后一行（保证票在真池子里、名字是真的）。 */
  const D = require(path.join(tmp, "daily_bars.js")), B = D.DAILY_BARS;
  const SNAP = (function () { try { return (JSON.parse(fs.readFileSync(path.join(tmp, "market_latest.json"), "utf8")).stocks) || {}; } catch (e) { return {}; } })();
  const snapOf = c => SNAP[String(c)] || null;
  const r2 = x => +Number(x).toFixed(2);
  const closeOf = c => (B[c] && B[c].c && B[c].c.length) ? r2(B[c].c[B[c].c.length - 1]) : null;
  const ma10Of = c => (B[c] && B[c].c && B[c].c.length >= 10) ? r2(B[c].c.slice(-10).reduce((a, x) => a + x, 0) / 10) : null;
  const mk = (arr, fn) => (arr || []).slice(0, 2).map(x => ({ c: String(x.c), n: x.n || String(x.c), p: fn(String(x.c)) })).filter(x => x.p != null);
  /* ★ N355：**规则对拍**（oracle，故意把阈值写成字面量）：真留痕里的票必须满足它所属通道声明的规则 ——
   *   🎯低位转折 = 区间位 ≤35% · 距MA60 <0 · 量比 ≥1.3 · 当日涨幅 ≥2%（`signals_core.lsState`）；
   *   🚀/⭐ = 距MA60 >0 · 距MA20 >0 · 20 日涨幅 ∈[20,100] · |距MA10| ≤3%（`leftside_core` 的 rightRaw）。
   *   谓词**全部由日线独立重算**（不复用 compute 的输出）；阈值刻意写死，规则一改就会在这里现形。 */
  const RULE = { posMax: 35, volX: 1.3, chgMin: 2, r20Min: 20, r20Max: 100, band: 3, amtMinYi: 2 };
  const calc1 = (code) => {
    const b = B[code]; if (!b || !b.c || b.c.length < 61) return null;
    const c = b.c, v = b.v || [], n = c.length, p = c[n - 1];
    const win = c.slice(-61), hi = Math.max.apply(null, win), lo = Math.min.apply(null, win);
    const ma10 = c.slice(-10).reduce((a, x) => a + x, 0) / 10, ma20 = c.slice(-20).reduce((a, x) => a + x, 0) / 20, ma60 = c.slice(-60).reduce((a, x) => a + x, 0) / 60;
    const prev5 = v.slice(-6, -1).filter(x => x != null && x > 0);              /* ⚠ 量序列比收盘短、与末日对齐 */
    const tv = (snapOf(code) && snapOf(code).vol > 0) ? snapOf(code).vol : (v.length ? v[v.length - 1] : null);
    return { close: p, ma10: ma10, pos: hi > lo ? (p - lo) / (hi - lo) * 100 : null,
      dev60: (p / ma60 - 1) * 100, dev20: (p / ma20 - 1) * 100, dev10: (p / ma10 - 1) * 100,
      r20: c[n - 21] > 0 ? (p / c[n - 21] - 1) * 100 : null,
      volRatio: (prev5.length >= 3 && tv > 0) ? tv / (prev5.reduce((a, x) => a + x, 0) / prev5.length) : null,
      chg: (p / c[n - 2] - 1) * 100 };
  };
  function ruleBad(kind, x, k) {
    const out = [];
    if (!k) return ["日线不足 61 根"];
    if (kind === "turn") {
      if (!(k.pos != null && k.pos <= RULE.posMax)) out.push("区间位 " + (k.pos == null ? "—" : k.pos.toFixed(1)) + " > " + RULE.posMax);
      if (!(k.dev60 < 0)) out.push("距MA60 " + k.dev60.toFixed(1) + " 不 < 0");
      if (!(k.volRatio != null && k.volRatio >= RULE.volX)) out.push("量比 " + (k.volRatio == null ? "—" : k.volRatio.toFixed(2)) + " < " + RULE.volX);
      if (!(k.chg >= RULE.chgMin)) out.push("当日涨幅 " + k.chg.toFixed(1) + " < " + RULE.chgMin);
      if (Math.abs(x.p - k.close) > 0.005) out.push("挂价 " + x.p + " ≠ 今收 " + k.close.toFixed(2));
    } else {
      if (!(k.dev60 > 0)) out.push("距MA60 " + k.dev60.toFixed(1) + " 不 > 0");
      if (!(k.dev20 > 0)) out.push("距MA20 " + k.dev20.toFixed(1) + " 不 > 0");
      if (!(k.r20 != null && k.r20 >= RULE.r20Min && k.r20 <= RULE.r20Max)) out.push("20日涨幅 " + (k.r20 == null ? "—" : k.r20.toFixed(1)) + " 不在 [" + RULE.r20Min + "," + RULE.r20Max + "]");
      if (!(Math.abs(k.dev10) <= RULE.band)) out.push("距MA10 " + k.dev10.toFixed(1) + "% 超 ±" + RULE.band);
      if (Math.abs(x.p - k.ma10) > 0.005) out.push("挂价 " + x.p + " ≠ MA10 " + k.ma10.toFixed(2));
      if (kind === "select") { const a = snapOf(x.c) && snapOf(x.c).amount != null ? snapOf(x.c).amount / 1e8 : null;
        if (!(a != null && a >= RULE.amtMinYi)) out.push("成交额 " + (a == null ? "—" : a.toFixed(1)) + " 亿 < " + RULE.amtMinYi); }
    }
    return out;
  }
  const auditRow = (kind, arr) => { const bad = []; (arr || []).forEach(x => { const o = ruleBad(kind, x, calc1(String(x.c))); if (o.length) bad.push(x.n + "(" + x.c + ")：" + o.join(" / ")); }); return { n: (arr || []).length, bad: bad }; };
  const ROW = { date: DAY, select: mk(baseRow && baseRow.select, ma10Of), right: mk(baseRow && baseRow.right, ma10Of), turn: mk(baseRow && baseRow.turn, closeOf) };
  /* ★ N356（`--producer`，**默认关**）：把留痕**删掉**再跑真链的 `picks` 步 —— 证的是"**链能自己把推送的内容生产出来**"。
   *   为什么值得单独跑：`picks_build → side_recent.update` 这条路**在真根上一次都没被观察到过**（现有 10 行留痕全是
   *   §540 那轮用 `tools/side_history.js --write` 补的），而它是推送内容的**生产者**。⚠ 重算整块面板：实测 **~6 分钟 / 约 2.5GB**。 */
  if (PRODUCER) {
    console.log("①b 生产者验证：删掉副本里的 side_recent.json，跑真链 `--only=picks --force`（实测 ~6 分钟 / ~2.5GB）…");
    try { fs.rmSync(path.join(tmp, "side_recent.json")); } catch (e) { }
    const pt0 = Date.now();
    const pr = cp.spawnSync(process.execPath, ["--expose-gc", "--max-old-space-size=4096", path.join("src", "server", "close_chain.js"), "--only=picks", "--force"],
      { cwd: ROOT, encoding: "utf8", timeout: 1500000, env: Object.assign({}, process.env, { DSH_DATA_DIR: tmp }) });
    const psec = Math.round((Date.now() - pt0) / 1000);
    let pj = null; try { pj = JSON.parse(fs.readFileSync(path.join(tmp, "side_recent.json"), "utf8")); } catch (e) { }
    const prow = pj && (pj.days || []).slice(-1)[0];
    const pc = (prow && prow.turn || []).length + "/" + (prow && prow.right || []).length + "/" + (prow && prow.select || []).length;
    chk("★ N356：链自己能把留痕**从零写出来**（删掉文件后跑 `picks` 步 ⇒ 文件被创建、行 = 面板日、三通道都有内容）",
      pr.status === 0 && !!prow && prow.date === base && (prow.turn || []).length > 0 && (prow.right || []).length > 0,
      "退出码=" + pr.status + " · " + psec + "s · 行日=" + ((prow || {}).date || "—") + " · turn/right/select=" + pc);
    const PO = ["turn", "right", "select"].map(k2 => auditRow(k2, prow && prow[k2]));
    chk("★ N356：链写出来的那一行**也满足规则**（谓词独立重算 ⇒ 生产者与规则同源，不是只有我手搓的行才对）",
      PO[0].n > 0 && PO.reduce((a, z) => a + z.bad.length, 0) === 0,
      PO.map((z, i) => ["🎯", "🚀", "⭐"][i] + " " + z.n + " 条违规 " + z.bad.length).join(" · "));
    console.log("   （生产者那一行稍后被合成行覆盖，继续做投递演练）");
  }
  fs.writeFileSync(path.join(tmp, "side_recent.json"), JSON.stringify({ gen: "rehearsal", keep: 10, days: [ROW] }));
  const line = (arr, anchor) => arr.map(x => x.n + "(" + x.c + ") 挂" + x.p.toFixed(2)).join("、") + anchor;
  const EXP = { select: line(ROW.select, "（锚 MA10）"), right: line(ROW.right, "（锚 MA10）"), turn: line(ROW.turn, "（锚今收）") };
  console.log("② 合成留痕：数据日 " + DAY + "（真根最新是 " + base + "，台账里没推过这一天）");
  console.log("   价由真日线独立算：🎯 锚今收 / ⭐🚀 锚 MA10 ⇒ " + JSON.stringify({ select: ROW.select.length, right: ROW.right.length, turn: ROW.turn.length }) + " 只");
  /* ★ N354：内容对拍之二三 —— ①**名字与代码必须对得上**（对不上 = 用户会买错票）；
   *   ②**没有停牌 / 长期无报价的票被挂价**（`leftside_core` 会给这类票标 `stale` 并说明"价格是最后成交那天的"，
   *   但 `side_recent.pick()` 只存 `{c,n,p}`、`stale` 丢了 ⇒ 推送会照旧报一个挂价）。两条都对**真留痕**的票做。 */
  let NM = {};
  try {
    const vm = require("vm"), vb = {}; vm.createContext(vb);
    vm.runInContext(fs.readFileSync(path.join(tmp, "presets.js"), "utf8") + "; this.__R=PRESETS;", vb);
    Object.keys((vb.__R) || {}).forEach(k2 => ((vb.__R[k2] || {}).stocks || []).forEach(s => { if (s && s.code) NM[String(s.code)] = s.name; }));
  } catch (e) { }
  const FLAT = [].concat(ROW.select, ROW.right, ROW.turn);
  const badName = FLAT.filter(x => NM[x.c] && String(NM[x.c]) !== String(x.n));
  const staleRow = FLAT.filter(x => { const b = B[x.c]; return !b || !b.c || !b.ld || String(b.ld) !== String(D.BARS_META.last); });
  chk("★ N354：每条的名称与 `presets.js` 里该代码的名称一致（对不上 = 用户照着买会买错票）",
    FLAT.length > 0 && Object.keys(NM).length > 0 && badName.length === 0,
    "查了 " + FLAT.length + " 条 · 名字表 " + Object.keys(NM).length + " 只 · 不一致 " + badName.length + (badName.length ? "：" + badName.map(x => x.c + " 留痕名 " + x.n + " vs presets " + NM[x.c]).join("、") : ""));
  chk("★ N354：合成行里没有**停牌 / 长期无报价**的票被挂价（日线末根落后全池末根 ⇒ 那个价是「最后成交那天」的）",
    staleRow.length === 0, "末根落后 " + staleRow.length + " 条" + (staleRow.length ? "：" + staleRow.map(x => x.n + "(" + x.c + ")").join("、") : ""));
  /* ★ N355：**名单 vs 规则**（真留痕那一行，全部条目；谓词由日线独立重算，阈值是工具里的字面量） */
  const A1 = auditRow("turn", baseRow && baseRow.turn), A2 = auditRow("right", baseRow && baseRow.right), A3 = auditRow("select", baseRow && baseRow.select);
  chk("★ N355：🎯低位转折 的每一条都满足它声明的规则（区间位 ≤35% · 距MA60 <0 · 量比 ≥1.3 · 当日涨幅 ≥2% · 挂价=今收）",
    A1.n > 0 && A1.bad.length === 0, "查了 " + A1.n + " 条 · 违规 " + A1.bad.length + (A1.bad.length ? "：" + A1.bad.slice(0, 3).join("、") : ""));
  chk("★ N355：🚀强势回踩 / ⭐精选 的每一条都满足它声明的规则（距MA60 >0 · 距MA20 >0 · 20 日涨幅 ≥20% · |距MA10| ≤3% · 挂价=MA10 · 精选另需成交额 ≥2 亿）",
    A2.n > 0 && A2.bad.length === 0 && A3.n > 0 && A3.bad.length === 0,
    "🚀 " + A2.n + " 条违规 " + A2.bad.length + " · ⭐ " + A3.n + " 条违规 " + A3.bad.length + ((A2.bad.concat(A3.bad)).length ? "：" + A2.bad.concat(A3.bad).slice(0, 3).join("、") : ""));

  const got = [];
  const srv = http.createServer((rq, rs) => {
    let b = ""; rq.setEncoding("utf8"); rq.on("data", c => b += c);
    rq.on("end", () => { got.push(b); rs.writeHead(200, { "Content-Type": "application/json" }); rs.end('{"errno":0}'); });
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const hook = "http://127.0.0.1:" + srv.address().port + "/send";
  console.log("③ 回环桩 " + hook + "（真消息一条都不会发）");

  const outf = path.join(tmp, "server.out.txt"), fd = fs.openSync(outf, "w");
  const ch = cp.spawn(process.execPath, ["--expose-gc", "--max-old-space-size=4096", "server.js", String(PORT)], {
    cwd: ROOT, stdio: ["ignore", fd, fd],
    env: Object.assign({}, process.env, { DSH_DATA_DIR: tmp, ALERT_WEBHOOK: hook, ALERT_FUT: "0", AUTH_OFF: "1", PORT: String(PORT) })
  });
  const get = p => new Promise(res => { http.get({ host: "127.0.0.1", port: PORT, path: p }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, body: b })); }).on("error", e => res({ code: 0, body: String(e.message) })); });
  const done = (code) => { try { ch.kill(); } catch (e) { } try { srv.close(); } catch (e) { } console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）")); if (KEEP) console.log("临时数据根保留（--keep）：" + tmp); else { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { } } process.exit(code); };

  let up = 0;
  for (let i = 0; i < 40; i++) { const h = await get("/api/health"); if (h.code === 200) { up = i + 1; break; } await sleep(1500); }
  if (!up) { console.log("✗ 服务没起来（40 次探测都没拿到 /api/health 200）—— 看 " + outf); return done(2); }
  console.log("④ 服务就绪（第 " + up + " 次探测 HTTP 200，端口 " + PORT + "）");
  console.log("⑤ 等启动补算链跑到 alerts 步（真根实测 ~2 分钟，上限 " + BUDGET + "s）…");
  for (let i = 0; i < Math.ceil(BUDGET / 2) && !got.length; i++) await sleep(2000);

  const body = got.length ? JSON.parse(got[0]) : {};
  const desp = String(body.desp || "");
  chk("启动补算链真的把这一天的侧别信号**投递出去了**（桩收到 POST，标题是机会类）",
    got.length === 1 && /^📈 看板机会 3 条/.test(body.title || ""), "POST " + got.length + " 次 · 标题=" + (body.title || "(无)"));
  chk("三条通道都在消息里、且**挂的价 == 按真日线独立算出来的锚**（🎯 今收；⭐🚀 MA10）—— 锚点写错或算法跑偏都当场红",
    EXP.select.length > 0 && EXP.right.length > 0 && EXP.turn.length > 0 &&
    desp.indexOf(EXP.select) >= 0 && desp.indexOf(EXP.right) >= 0 && desp.indexOf(EXP.turn) >= 0,
    "期望 ⭐=" + EXP.select + " ｜ 实际首行 " + desp.split("\n")[0]);
  /* ★ N371：`⏰ 对 X 开盘有效` 不能只是"印了一句话" —— X 必须**独立推得出来**：从数据日 +1 起逐个问交易日历，
   *   第一个 `trading` 就是它（比"再调一次 nextOpen 对答案"结实：nextOpen 差一天会被这条抓住）。 */
  const vd = (desp.match(/⏰ 对 (\d{4}-\d{2}-\d{2}) 开盘有效/g) || []).map(s => s.slice(4, 14));
  const uniq = Array.from(new Set(vd));
  let firstTrade = null;
  for (let dd = nextDay(DAY), i = 0; i < 40 && !firstTrade; i++, dd = nextDay(dd)) if (TDC.dayStateOf(dd, SRC).state === "trading") firstTrade = dd;
  chk("★ N371：每条汇总都带「⏰ 对 <下一个交易日> 开盘有效」，且那个日期**独立推出来**对得上（数据日 " + DAY + " ⇒ 有效期 " + firstTrade + "）",
    vd.length === 3 && uniq.length === 1 && uniq[0] === firstTrade && firstTrade > DAY,
    "消息里 " + vd.length + " 处：" + uniq.join("、") + " · 独立推 " + firstTrade);
  let log3 = [];
  try { const l = JSON.parse(fs.readFileSync(path.join(tmp, "alerts_log.json"), "utf8")); log3 = (l.items || []).filter(x => String(x.code) === DAY); } catch (e) { }
  chk("台账按交易日记下这一天，且投递结果 `wh` 全是 ok（" + DAY + "）",
    log3.length === 3 && log3.every(x => x.wh === "ok"), "条数 " + log3.length + " · wh=" + JSON.stringify(log3.map(x => x.wh)));
  let hj = {};
  try { hj = JSON.parse((await get("/api/health")).body); } catch (e) { }
  const side = (hj.items || []).filter(x => /侧别/.test(x.text))[0] || {};
  chk("真服务装配出来的 `/api/health` 说「已推 N 条」而不是 warn（这是用户/运维看的那一格）",
    side.level === "ok" && /已推 3 条/.test(side.text || "") && (hj.sidePush || {}).sentForPanel === 3 && (hj.sidePush || {}).failedForPanel === 0,
    "[" + (side.level || "?") + "] " + String(side.text || "").slice(0, 70) + " · sidePush=" + JSON.stringify(hj.sidePush || null));
  const sh = await get("/api/side-history");
  chk("`/api/side-history`（界面「🕒 近 10 日留痕」的数据源）拿得到这一天的行",
    sh.code === 200 && sh.body.indexOf(DAY) >= 0, "HTTP " + sh.code + " · 含 " + DAY + "=" + (sh.body.indexOf(DAY) >= 0));
  let cj = {};
  try { cj = JSON.parse(fs.readFileSync(path.join(tmp, "chain_last_run.json"), "utf8")); } catch (e) { }
  const ast = ((cj.results || []).filter(r => r.key === "alerts")[0] || {}).status;
  chk("链自己的记录里 `alerts` 步是 `ok`（换机/重启后也能从这份读出来）",
    ast === "ok" && (cj.counts || {}).error === 0, "alerts=" + ast + " · counts=" + JSON.stringify(cj.counts || null));
  /* 诊断面：链的这一步到底做了什么（`alerts` 的 detail 会写"这一天的留痕已经推过"之类的原因） */
  const al = (cj.results || []).filter(r => r.key === "alerts")[0] || {};
  console.log("\n诊断：alerts 步 detail=" + JSON.stringify(al.detail || "") +
    " · 临时根留痕最新日=" + (JSON.parse(fs.readFileSync(path.join(tmp, "side_recent.json"), "utf8")).days || []).slice(-1).map(d => d.date).join(""));
  console.log("服务进程输出尾（最后 8 行）：\n" + (fs.existsSync(outf) ? fs.readFileSync(outf, "utf8").trim().split("\n").slice(-8).join("\n") : "（无输出文件）"));
  console.log("\n⚠ 边界：本工具证明到 **webhook 2xx** 为止；到没到微信/手机本地证明不了，真实交易日仍需那天实测。");
  return done(fail ? 1 : 0);
})().catch(e => { console.log("✗ 演练自身异常：" + e.message); process.exit(2); });
