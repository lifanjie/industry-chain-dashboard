/* =============================================================================
 * badge_clock.js — 「界面徽章的数据日」读取与判定（★ N311）
 *
 * 为什么要有它：界面上的 📈短线 / 🎯中线 / 🚀强势回踩 三枚徽章分别来自 `picks_data.js` 与
 *   `leftside_watch.json`，而 `/api/health` 此前**完全不报这两份产物** —— 页面上没有任何字段
 *   能回答「这枚徽章是哪天的」（起因与全部读数见 `docs/生成规则与时机优化方案.md` §2.6 / §3-A）。
 *   本模块把它们的**数据日**读出来交给 `/api/health`，判定文案也写在这里。
 *
 * 判据（为什么这两份**不需要**钟点守卫，而 `night_data.js` 需要）：
 *   · 这两份产物与日线是**同一次收盘链**写出的（`close_chain.js` 的 STEPS 顺序 bars → picks → leftside），
 *     所以「数据日 < 日线末根」只对应一种真实故障：**日线已更新、清单没跟上**（链里那一步失败了）。
 *     盘中/盘前：日线还停在上一交易日，两份清单也停在上一交易日 ⇒ 天然相等，不会假报。
 *   · `night_data.js` 由**服务端 22:00 定时器**生成，"收盘后 ~ 22:00 落后"是**正常**的 ⇒
 *     它必须带 22:00 钟点守卫（★ N296，在 `snapshot_health.js`），不属本模块。
 *
 * 只读文件头（不解析整份数据包）：`picks_data.js` 头部注释 ≈920 字节，meta 紧随其后；够用来取 gen/barsLast。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const TZ = require("../shared/tz.js");   /* ★ N315：把链跑的 UTC 时间戳按**本地 + 显式偏移**印出来（时间戳口径的唯一实现） */

/* 「**为什么**落后」：把 `chain_last_run.json`（★ N269 的链跑记录，服务端读进 `h.chain`）里**这一步**的状态接在文案后面。
 * 为什么值得：只说"徽章是上一交易日的"分不清三种完全不同的成因 —— 链**根本没跑** / 这一步 **error** /
 *   这一步 **skipped**（正常跳过）。三种对读的人是完全不同的下一步。
 * ⚠ 纯函数：只读入参。`h.chain` 没给（旧载荷 / 手搭对象）⇒ 不加尾巴；最近一次链跑若是 `--only=…` 的**局部**跑
 *   （`results` 里没有这一步）⇒ 同样不加尾巴（**缺就不猜**，与其它字段同一条纪律）。 */
function whyOf(h, step) {
  const c = (h && h.chain) || null, s = (c && c.steps) ? c.steps[step] : null;
  if (!s || !s.status) return "";
  return "；最近一次链跑（" + (c.at ? TZ.isoLocal(new Date(c.at)).slice(0, 16).replace("T", " ") : "时间未知") +
    (c.label ? " " + String(c.label).trim() : "") + "）里这一步是 **" + s.status + "**" +
    (s.detail ? "（" + s.detail + "）" : "");
}

/* 读两份产物的元信息。任一份读不到 **或形状不像**（旧版数据包）⇒ `{missing:true}` —— 如实说缺，不猜。
 * 返回 { picks: {gen, barsLast}, leftside: {gen, asOf, barLast} } */
function read(dir) {
  const out = {};
  try {
    const head = fs.readFileSync(path.join(dir, "picks_data.js"), "utf8").slice(0, 1200);
    const g = head.match(/"gen":"([^"]+)"/), b = head.match(/"barsLast":"([^"]+)"/);
    out.picks = (g || b) ? { gen: g ? g[1] : null, barsLast: b ? b[1] : null } : { missing: true };
  } catch (e) { out.picks = { missing: true }; }
  try {
    const head = fs.readFileSync(path.join(dir, "leftside_watch.json"), "utf8").slice(0, 400);
    const g = head.match(/"gen":\s*"([^"]+)"/), a = head.match(/"asOf":\s*"([^"]+)"/), b = head.match(/"barLast":\s*"([^"]+)"/);
    out.leftside = (g || a || b) ? { gen: g ? g[1] : null, asOf: a ? a[1] : null, barLast: b ? b[1] : null } : { missing: true };
  } catch (e) { out.leftside = { missing: true }; }
  return out;
}

/* 把"数据日落后"翻成健康项（与 `snapshot_health.assess` 的 items 同构：{level, text}）。
 * ⚠ **纯函数**：只读入参 `h`（= `/api/health` 载荷），**不取本机时间** —— 理由见文件头。 */
function lagItems(h) {
  const out = [], barsLast = (h && h.bars && h.bars.last) || null;
  const pk = (h && h.picks) || null, lf = (h && h.leftside) || null;
  if (pk && pk.missing) out.push({ level: "warn", text: "选股连榜缺失（picks_data.js 未生成或不可读）——📈短线 / 🎯中线 徽章无数据" + whyOf(h, "picks") });
  else if (pk && pk.barsLast && barsLast && pk.barsLast < barsLast)
    out.push({ level: "warn", text: "选股连榜落后（数据日 " + pk.barsLast + " < 最后交易日 " + barsLast + "）——📈短线 / 🎯中线 徽章仍是上一交易日的" + whyOf(h, "picks") });
  if (lf && lf.missing) out.push({ level: "warn", text: "左侧清单缺失（leftside_watch.json 未生成或不可读）——🚀强势回踩 无数据" + whyOf(h, "leftside") });
  else if (lf && lf.barLast && barsLast && lf.barLast < barsLast)
    out.push({ level: "warn", text: "左侧清单落后（数据日 " + lf.barLast + " < 最后交易日 " + barsLast + "）——🚀强势回踩 仍是上一交易日的" + whyOf(h, "leftside") });
  return out;
}

/* ── ★ N346：侧别信号推送的体检（「该推的，推出去了没有」）────────────────────────
 * 为什么要有它：§537 给用户接上了推送（webhook 实测能到微信），但**没有任何地方看着它有没有真的发出去** ——
 *   「此后能不能收到」此前只被人工验证过一次。这里把它变成 `/api/health` 的一项，每轮观测都能看见。
 * 两半分写：`pushState()` 读盘 + 看钟（**不纯**，只由服务端调）；`pushItems()` 纯函数（判据与文案，测试可直接喂）。 */
function pushState(dir, now) {
  const t = now || new Date();
  const out = { panelDate: null, sentForPanel: 0, sentTotal: 0, sentAt: null, failedForPanel: 0, unrecordedForPanel: 0, whForPanel: "", dayState: null, afterClose: null, today: null, deadline: false, error: null };
  try {
    const row = (require("./side_recent.js").read(dir).days || []).slice(-1)[0];
    if (row) out.panelDate = String(row.date);
  } catch (e) { out.error = "side_recent 读不出来：" + e.message; }
  try {
    const log = JSON.parse(fs.readFileSync(path.join(dir, "alerts_log.json"), "utf8"));
    const side = ((log && log.items) || []).filter(x => x && /^side/.test(String(x.rule || "")));
    out.sentTotal = side.length;
    if (side.length) out.sentAt = String(side[side.length - 1].ts || side[side.length - 1].at || "") || null;
    const day = out.panelDate ? side.filter(x => String(x.code) === out.panelDate) : [];
    out.sentForPanel = day.length;
    /* ★ N347：这一天的**投递结果**（`wh` 由 `alerts_server.run` 在投递之后写进台账）。
     *   ⚠ 老记录没有 `wh` ⇒ 算「不知道」，**不猜**：照旧按"已推"报，不许凭空报失败（缺就不猜，与其它字段同一条纪律）。 */
    /* ★ N363：判"失败"要认**前缀** —— 有界重试成功后 `wh` 是 `"ok（重试 2 次）"`（成功！），
     *   拿 `!== "ok"` 去比会把它算成失败 ⇒ 面板反过来误报「投递失败」。失败只认不以 ok 开头的。 */
    const bad = day.filter(x => x.wh && !/^ok/.test(x.wh));
    out.failedForPanel = bad.length;
    out.whForPanel = bad.length ? String(bad[0].wh) : "";
    /* ★ N372：**「结果没记」既不是成功也不是失败**，但也不能被读成「已推」。本轮实测（2026-10-02）：
     *   生产台账里 2026-09-30 那 3 条侧别行是**旧格式行**（`msg` 还是「光洋股份(002708)」—— 没有挂价、
     *   没有锚），`wh` 键**根本不存在**，而健康面照旧报「已推 3 条，最近 10-01T11:47Z」 ⇒ 读的人会以为
     *   **带挂价的那一套已经发出去过了**（实际那次投递的内容是旧格式，发没发成功也无从确认）。
     *   这里把「没记」单独数出来，**仍不判失败**（缺就不猜，与其它字段同一条纪律），但健康面不再说「已推」。 */
    out.unrecordedForPanel = day.filter(x => x.wh == null).length;
  } catch (e) { /* 日志读不到/不存在 ⇒ 一条都没推过（下面按「没推」判，不假装成功） */ }
  try {
    const TD = require("../shared/trading_days.js");
    out.dayState = TD.dayStateOf(t, dir).state;
    /* `afterClose`：本机现在是否已过当日 15:00（= `isBeforeClose` 的反面）。时钟判不了就按「还没到收盘」算（宁可少报） */
    out.afterClose = TD.isBeforeClose(TD.ymd(t), t.toISOString()) === true ? false : true;
    /* ★ N352：**「今天该有的那份」的参照点** —— 不能用 `bars.last`：日线自己停住时
     *   `panelDate == bars.last`，两个"落后"判据会**一起静默**（`snapshot_health` 对日线只按**日历天数**
     *   ≥3 天才 warn ⇒ 单个交易日抓取失败时整页仍全绿，而那晚用户一条都收不到）。
     *   `deadline` = 「今天该有数据的钟点已过」：过 16:00（收盘链 15:05–15:59 的窗口之后再等一刻），
     *   且今天**算交易日**。⚠「算交易日」不只是"在日线日历里"：`dayStateOf` 对**已穷举休市日的年份**里的
     *   工作日一律判 `trading`（`src` 会写明"该年休市日已穷举"）—— 漏抓那天要用的正是这一支；
     *   只有**未公告的年份**才 `unknown`，那时按星期退回（与 `sessionOf()` 同一条口径："绝不把没公告当成休市"）。 */
    const mins = t.getHours() * 60 + t.getMinutes(), wd = t.getDay();
    out.today = TD.iso(t);
    out.deadline = mins >= 16 * 60 && (out.dayState === "trading" || (out.dayState === "unknown" && wd >= 1 && wd <= 5));
  } catch (e) { /* 日历不可用 ⇒ dayState=null、deadline 不置位（下面走「交易日且已收盘」这条更严的路） */ }
  return out;
}
/* 纯函数：把上面那份状态翻成健康项。⚠ `s` 缺失（旧载荷 / 手搭对象）⇒ **空数组**（缺就不猜，也不扰既有项数与 headline）。
 *  `barsLast` = 最后交易日（`/api/health` 的 `bars.last`，与 `lagItems` 同一个参照点）：留痕比它旧 ⇒ 判「没生成」。 */
function pushItems(s, barsLast) {
  if (!s) return [];
  if (s.error) return [{ level: "warn", text: "侧别信号推送：状态读不出来（" + s.error + "）——无法确认今天的建仓信号推没推" }];
  if (!s.panelDate) return [];      /* 还没有留痕 ⇒ 收盘链没跑过，与其它「未生成」同处置：不报 */
  const tag = "侧别信号推送（数据日 " + s.panelDate + "）";
  /* ★ N352：**「今天该有的那份」有没有生出来** —— 参照点是 `today`，不是 `bars.last`。留痕停在昨天而日线
   *   也停在昨天（抓取失败）时，`barsLast` 那条判据**照样静默**，面板会报「已推 N 条」（推的是昨天那批）。 */
  if (s.deadline && s.today && s.panelDate < s.today)
    return [{ level: "warn", text: "侧别信号**没有生成**（留痕停在 " + s.panelDate + " < 今天 " + s.today +
      "）：今天这一批建仓信号一条都没有 —— 常见成因是**日线没抓下来**（链的 `bars` 步失败 ⇒ 留痕与日线一起停在昨天，"
      + "而面板两处判据都只看对方）。⚠ 若刚过 16:00，也可能只是收盘链**还在跑**，过几分钟再看" }];
  /* ★ N348：**留痕停在上一个交易日** ⇒ 这一天的建仓信号**根本没生成**（写留痕那一步在 `picks_build` 里、
   *   失败被 `try{}catch{}` 吞掉）。这一态最会骗人：`sentForPanel` 数出来的是 `panelDate` **那天**的条数，
   *   不跟参照点比就会把「今天没有信号」报成「今天推过了」。参照点与 `lagItems` **同源**（日线末根 = 最后交易日），
   *   `barsLast` 没给（旧载荷 / 手搭对象）⇒ 不判（缺就不猜，与其它字段同一条纪律）。 */
  if (barsLast && s.panelDate < barsLast)
    return [{ level: "warn", text: "侧别信号**没有生成**（留痕停在 " + s.panelDate + " < 最后交易日 " + barsLast +
      "）：这一天的建仓信号一条都没有 —— 写留痕在 `picks_build`（`side_recent.update`）里，失败会被静默吞掉" +
      "；已推的 " + s.sentForPanel + " 条是 " + s.panelDate + " 那天的" }];
  /* ★ N347：**先看投递结果**。台账里记着这一天、但 `wh` 说没发出去 —— 这正是最会骗人的那一态：
   *   「已推 3 条」是数日志得出的，而日志先于投递写；不看 `wh` 就会把「用户一条没收到」报成成功。 */
  if (s.failedForPanel > 0)
    return [{ level: "warn", text: tag + "：**投递失败**（" + s.whForPanel + "）—— 台账记了 " + s.sentForPanel +
      " 条，但一条都没发出去：**用户收不到，面板却显示推过了**。查 webhook（`<数据根>/.alert_webhook` 或 `ALERT_WEBHOOK`）后手动补推：" +
      "`node src/server/alerts_server.js --once`" }];
  /* ★ N372：`unrecordedForPanel` 只在**生产载荷**里才有（老的/手搭的载荷没有这个键 ⇒ undefined ⇒
   *   照旧走"已推"那一支：缺就不猜）。有它且 >0 ⇒ 说清"结果没记"，不许说「已推」。 */
  if (s.unrecordedForPanel > 0)
    return [{ level: "ok", text: tag + "：台账记了 " + s.sentForPanel + " 条，其中 **" + s.unrecordedForPanel +
      " 条投递结果未记录**（旧格式行 —— 无法确认发出，也可能不是当前格式；新行都会带 `wh`）" }];
  if (s.sentForPanel > 0) return [{ level: "ok", text: tag + "：已推 " + s.sentForPanel + " 条" + (s.sentAt ? "，最近 " + s.sentAt : "") }];
  if (s.dayState === "holiday" || s.dayState === "weekend")
    return [{ level: "ok", text: tag + "：休市日**不重复推**（正常，不是故障）" }];
  if (s.dayState === "trading" && s.afterClose === false)
    return [{ level: "ok", text: tag + "：等收盘链跑完才推（现在还没到收盘）" }];
  return [{ level: "warn", text: tag + "：**一条都没推出去** ⇒ 查 ALERT_SIDE=0？还是 webhook（`<数据根>/.alert_webhook`）失效 —— 面板有名单而用户收不到，正是「我都没有买到」的那一类故障" }];
}

/* ── ★ N362/N363：资金流「这一格今天能不能算」的体检 ─────────────────────────────
 * ⚠ N362 的第一版**判错了**（当日也写了"搬移口径 = 陈旧"）：`carriedFlow` 的语义是**同一交易日更早那份快照**的
 *   同日累计值继承（`snapshot_core` 的"同日继承"，**跨日继承被明文禁止**）—— 值仍然有效，**不是**陈旧。
 *   实测：09-29 与 09-30 逐只对拍只有 **2/929** 相同（若真是跨日搬移应当几乎全同）⇒ 第一版那条是**假 warn**
 *   （`snapshot_core` 里 N249 的注释早就点过这个坑："环路报了个假 warn"）。
 * 现在只报**真缺口**：最近一个**交易日**的存档里 `mainFlow` 为空的行数占比 —— `flowStreak` 遇 null **就停**
 *   （不跨缺口硬拼），所以缺口大就意味着「连续净流入/净流出」与选股打分里那 +3 分都算不出来；
 *   补法是数据侧 `node src/server/history_backfill.js --flow-gap`（它只补 `mainFlow` 为空的缺口）。
 * ⚠ 休市日的快照不算"最近一个交易日"（它的资金流是同一交易日更早那份 ⇒ 拿来数会把同一天算两遍）。 */
function flowState(dir) {
  const out = { date: null, count: null, nulls: null, carried: null, src: null, error: null };
  try {
    const hd = path.join(dir, "history");
    const files = fs.readdirSync(hd).filter(f => /^\d{8}\.json$/.test(f)).sort().reverse();
    for (const f of files.slice(0, 8)) {
      const j = JSON.parse(fs.readFileSync(path.join(hd, f), "utf8"));
      if (j.nonTrade === true || String(j.partialReason || "").indexOf("非交易日") >= 0) continue;
      const rows = Object.keys(j.stocks || {});
      out.date = String(j.date || f.replace(/\.json$/, ""));
      out.count = rows.length;
      out.nulls = rows.filter(c => !j.stocks[c] || j.stocks[c].mainFlow == null).length;
      out.carried = j.carriedFlow != null ? j.carriedFlow : 0;
      const s = j.flowSources || {};
      out.src = "eastmoney " + (s.eastmoney || 0) + " / sina " + (s.sina || 0) + " / ftshare " + (s.ftshare || 0) + " / none " + (s.none || 0);
      break;
    }
  } catch (e) { out.error = e.message; }
  return out;
}
/* 纯函数：缺口不大就**一条都不出**（缺就不猜、也不扰既有项数）。真实缺口（≥20%）才判 warn。 */
function flowItems(s) {
  if (!s || s.error || !s.date || !(s.count > 0) || !(s.nulls > 0)) return [];
  const pct = s.nulls / s.count;
  if (pct < 0.2) return [];
  return [{ level: "warn", text: "最近一个交易日（" + s.date + "）的资金流缺 **" + s.nulls + "/" + s.count + "** 行（" +
    Math.round(pct * 100) + "%）：`flowStreak` 遇 `mainFlow=null` **就停**（不跨缺口硬拼）⇒「连续净流入/净流出」会在这些票上断掉，" +
    "（v1 时代那 +3 分属旧口径；v2 已把资金降为标签、不进排序）补法是**数据侧**：`node src/server/history_backfill.js --flow-gap`（它只补 `mainFlow` 为空的缺口）。" +
    "⚠ 同日继承的 " + (s.carried == null ? 0 : s.carried) + " 行**不是**缺口（同一交易日更早那份的累计值，仍有效）" }];
}

/* 把上面那两条并进 `/api/health` 的总结论。**判级顺序与 headline 形状与 `snapshot_health.assess`
 * 的尾部同款**（error > warn > ok；headline = 首条非 ok + 「 等 N 项」）。
 *
 * ⚠ 为什么没直接写进 `assess`：它已在**文件长度棘轮上限**（基线 202 行 / 现值 207 = 容差 5 已用尽），
 *   并进它要么先拆文件，要么放宽棘轮（= 改门禁基线，须人点头）；而且本模块一旦被 `assess` require，
 *   就必须也能在浏览器侧加载（改前端注册面 ⇒ `sw.js` CACHE 升版 ⇒ `constraints --update`，同一类决定）。
 *   在那之前由服务端在这一层合并 —— 浏览器看到的就是服务端判好的 items（`fetchHealth` 原样返回，不二次判定）。
 *   `test_dashboard` 有一条断言钉住"两边的判级规则一致"，别偷偷分叉。 */
function applyTo(out) {
  if (!out) return out;
  /* ★ N346：侧别推送那条也并进来。`out.sidePush` 由服务端填（`pushState(DATA, new Date())`）——
   *   本函数保持**纯**（只读入参），所以测试拿手搭对象调它时不会被真实数据干扰。
   *   ★ N348：参照点（最后交易日）**取 `out.bars.last`** —— 与 `lagItems` 同一个数，不再自己算一份。 */
  const extra = lagItems(out).concat(pushItems(out.sidePush, (out.bars && out.bars.last) || null)).concat(flowItems(out.flowState));
  if (!extra.length) return out;
  out.items = (out.items || []).concat(extra);
  const bad = out.items.filter(function (x) { return x.level !== "ok"; });
  if (extra.some(function (x) { return x.level === "error"; })) out.level = "error";
  else if (out.level === "ok" && bad.length) out.level = "warn";
  /* ⚠ 只在**真有非 ok 项**时改写 headline：否则"全是 ok"的附加项（如"侧别推送已发"）会把
   *   `assess` 那句更具体的「数据健康：正常（…）」冲成泛泛的兜底话。 */
  if (bad.length) out.headline = bad[0].text + (bad.length > 1 ? " 等 " + bad.length + " 项" : "");
  return out;
}

module.exports = { read, lagItems, applyTo, pushState, pushItems, flowState, flowItems };
