/* =============================================================================
 * boot_timers.js — **启动装配**：把 `server.js` 里那几条「独立计时器」整块搬到这里
 *                  （★ 2026-10-02 纯搬家，逐字节可验证）
 *
 * 为什么搬：`server.js` 已经贴死文件长度棘轮（1473 基线 + 容差 5 = 1478，**0 行余量**）——
 *   加一个 `--host` 开关都得靠压缩注释才塞得进去，而 §五百七十九 刚证明**它还会继续长**。
 *   本仓对热点文件的规矩是「只许拆分、不许加长」（`scripts/lint.js` 规则②）⇒ 这里做**搬家**：
 *   把 8 条计时器/收盘链接线整块移出来，**一行逻辑都不改**。
 *
 * ★ 怎么自己验证是"纯搬家"（判据在 `test/test_boot_timers.js`，也可手跑）：
 *   搬迁前的原文冻结在提交里（见 `docs/roadmap.md` §五百八十 的说明与判据）；
 *   把本文件正文里的 `require(ROOT + "` 还原成 `require("` 后，应与那段冻结原文**逐字节一致**。
 *   脚本化判据（本仓做法）：`node test/test_boot_timers.js` 会复核"8 条计时器都在 + server.js 只剩一行接线"。
 *
 * 块里包含的 8 件事（顺序与原文件一致，**顺序本身是语义**：收盘链接线要先于它的定时器）：
 *   ① 行情快照定时器（`snapshot_core.startServerSnapshot`）＋收盘链两种触发（快照后 / 启动补算 8s）
 *   ② `startNight()`      夜窗 ≥22:00 生成明日作战单 + 隔夜存档，**06:00–09:15 早窗再重算一次**（窗口判定在 `src/core/night_schedule.js`，入口 `night_core.refresh`；`NIGHT_OFF=1` 关）
 *   ③ `startNewsScan()`    21:30 后消息面候选清单（`NEWS_SCAN_OFF=1` 关）
 *   ④ `startNewsArchive()` 23:00 后把 `ai_news.json` 冻结成逐日存档
 *   ⑤ `startNewsFeed()`    全天每 10 分钟抓金十/财联社（`NEWS_FEED_OFF=1` 关）
 *   ⑥ `startFuturesAlerts()` 每 15 分钟外盘/夜盘异动（`ALERT_FUT=0` 关）
 *   ⑦ 夜间消息面分析队列（`news_agent_night.js` 的 `.start(DATA)`）
 * ⚠ 这些 `require` 都带 `ROOT` 前缀（**动态 require**）：为了正文一字不改。两个机器门盯着它们：
 *   `scripts/check_requires.js` 看不见它们 ⇒ 由 `tools/pack_deploy.js` 的 `DYNAMIC_REQUIRES`
 *   **逐处登记**兜住（漏登记 = 打包时静默漏模块）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const DATA = require(ROOT + "/data_root.js").DATA;

/* ================================ 以下为纯搬家的正文（不改一行） ================================ */

/* ---------- 行情快照定时器（与看板刷新结合：服务运行期间，交易时段自动落盘） ----------
 * 默认：每 5 分钟写一次 <数据根>/market_latest.json（本机 = D:\dsh\data\market_latest.json，见 data_root.js）
 * 环境变量可调：SNAPSHOT_INTERVAL（分钟，默认 5）/ SNAPSHOT_DIR（默认数据根 data/，可用 DSH_DATA_DIR 整体重定向）/ SNAPSHOT_OFF=1 关闭
 */
try {
  if (process.env.SNAPSHOT_OFF !== "1") {
    const snap = require(ROOT + "/src/server/snapshot_core.js");
    const interval = parseInt(process.env.SNAPSHOT_INTERVAL || "5", 10);
    /* ★ P3 lint 抓出的**潜伏缺陷**（2026-09-25）：这里原来是 `|| ROOT`。
     *   工程化 P4 之后数据根是 `data/`，而 SNAPSHOT_DIR **默认就是缺省的** —— 于是默认路径下
     *   这个定时器会把 `market_latest.json` 写进**项目根**，而所有读取方（static_paths 的 data 根、
     *   fresh_require、health 判定）都在 `data/` 找 ⇒ 典型的"写入方与读取方各在一处、还不报错"。
     *   `DSH_DATA_DIR` 可整体重定向（见 data_root.js），这里只补上正确的默认值。 */
    const dir = process.env.SNAPSHOT_DIR || DATA;
    /* ★ 收盘链现在**只有一份顺序定义**（2026-09-25 工程化）。
     *   原来 12 个 doXxx() 闭包 + 顺序列表长在这里，close_chain.js 的 CLI 又有一份，
     *   两处靠测试比对来防漂移。现在 server 直接消费 close_chain 的 `STEPS` 表：
     *   顺序、依赖、产物、以及"哪几步要重试"（bars/index/events/sectors/cyq 的 retry 标记）全在表里。
     * ★ 顺带修掉一个真 bug：原来是 12 个闭包**同时 fire-and-forget**，只有相邻的同步步骤之间才有顺序，
     *   异步步骤（bars/index/events/sectors/cyq）会和同步的 picks 抢跑 ——
     *   注释写着"index 必须早于 picks"，实际是"index 刚启动，picks 就开跑"。
     *   现在由 close_chain 统一**串行 await**，上一轮没跑完就跳过本次触发。 */
    const chain = require(ROOT + "/src/server/close_chain.js");
    /* 就绪日志：守卫命中时是静默跳过的，没有这行就分不清
     * "模块没挂上" 和 "还没到收盘"（实测排查时踩过这个歧义）。 */
    console.log("[chain] 收盘链已接入：" + chain.KEYS.length + " 步（" + chain.KEYS.slice(0, 3).join(" → ") +
      " → … → " + chain.KEYS[chain.KEYS.length - 1] + "）；顺序定义在 close_chain.js 的 STEPS 表");
    console.log("[picks] 每日选股已接入收盘链：收盘后选 top" + require(ROOT + "/src/core/picks_core.js").CFG.top +
      " 写入 picks_log.json 并导出 picks_data.js");
    console.log("[leftside] 左侧清单已接入收盘链：收盘后重写 leftside_watch.json（次日开盘前预挂限价的输入）");

    /* 两种触发（快照后 / 启动补算）都走这里；串行与重入锁由 close_chain 负责。
     * 不 await：这是收尾工作，不该挡住快照回路。 */
    const runChain = function (why) {
      const t0 = Date.now();
      return chain.run(dir, { log: console.log, label: why })
        .then(r => {
          if (r.locked) return r;
          console.log("[chain] " + why + " 结束：成功 " + r.counts.ok + " / 跳过 " + r.counts.skipped +
            " / 失败 " + r.counts.error + "（" + ((Date.now() - t0) / 1000).toFixed(1) + "s）");
          return r;
        })
        .catch(e => { console.log("[chain] 异常：" + e.message); });
    };

    /* （原 doCharacter / doBars / doSentiment / doIndex / doEvents / doHistory 六个闭包已移入
     *   close_chain.js 的 STEPS 表 —— 每条的顺序约束写在表里的 why 字段，此处不再重复。） */

    /* （原 doPicks / doLeftside / doBacktest / doSectors / doCyq / doAlerts 六个闭包同样已移入
     *   close_chain.js 的 STEPS 表。顺序约束读表里的 why：picks 必须晚于 bars/index/history，
     *   leftside 必须晚于 picks，sectors 必须早于 sentiment。） */

    snap.startServerSnapshot({
      intervalMin: interval, dir, keep: true, silent: false,
      /* 每次快照成功后跑一遍收盘链。各步自带的守卫会让"未到收盘/当天已生成"的步骤秒过，
       * 所以盘中每 5 分钟触发一次几乎无开销；收盘后的第一次触发才真正干活。
       * 整条链要跑几分钟，串行锁保证不会被下一次快照触发重入。 */
      onAfterSave: function () { runChain("快照后"); }
    });

    // 服务启动补算：若当天已过收盘但尚未算收盘版（如盘中未运行），这里补齐
    if (process.env.DSH_SKIP_STARTUP_CHAIN !== "1") setTimeout(function () { runChain("启动补算"); }, 8000);
  } else {
    console.log("[snapshot] SNAPSHOT_OFF=1，行情快照已关闭");
  }
} catch (e) {
  console.log("[snapshot] 未启用（缺少 snapshot_core.js 或加载失败）：", e.message);
}

/* =============================================================================
 * 明日作战单（短线/中线/左侧三策略）：22:00 后的独立计时器
 *
 * 为什么不挂在收盘链里：收盘链跑在 15:05 —— 那时美股还没开盘、夜盘还没成形，
 * 「根据美股与期货预测次日」这件事在那时候**根本没有输入**。所以它有自己的节拍：
 * 每 10 分钟看一眼，过了 22:00 当天只生成一次（night_core.refresh 内部守卫）。
 * 22:00 是"A股已收盘 + 期货夜盘已开 + 美股盘前/刚开盘"的最早时点 —— 美股层本就不可回放、
 * 不参与排序，早一小时只影响档位/联动标签的成熟度，不影响名单本身。
 * 与期货告警同一个理由：只靠交易时段的钩子，会把最该用的时段整个漏掉。
 * 依赖：us_fetch.js（美股）+ futures_fetch.js（期货，与面板/告警共用同一份缓存）+ picks_core.js + leftside_core.js
 * ==========================================================================*/
(function startNightPlan() {
  if (process.env.NIGHT_OFF === "1") { console.log("[night] NIGHT_OFF=1，明日作战单关闭"); return; }
  let nc = null;
  try { nc = require(ROOT + "/src/core/night_core.js"); } catch (e) { console.log("[night] 模块未找到：" + e.message); return; }
  /* 隔夜跨市场逐日存档：与作战单同节拍（23:00 后当天一次，cross_archive 自己还有 23:00 守卫）。
   * 它只是把美股/期货快照**冻结**，为将来积累可回放样本；不参与名单/分数/权重。
   * 少它只是不积累样本，不影响作战单本身。 */
  let ca = null;
  try { ca = require(ROOT + "/src/fetch/cross_archive.js"); } catch (e) { console.log("[cross-archive] 模块未找到：" + e.message); }
  let busy = false;
  const tick = function () {
    if (busy) return;
    busy = true;
    /* 工程化 P8：夜间作战单需要"隔夜跨市场"数据 —— 抓取器在这里（server 层）注入，
     * 于是 core（night_core / cross_core）不再直接依赖 fetch 层。 */
    Promise.resolve(nc.refresh(DATA, {
      usFetch: require(ROOT + "/src/fetch/us_fetch.js"),
      futFetch: require(ROOT + "/src/fetch/futures_fetch.js")
    })).then(r => {
      busy = false;
      if (!r || !r.saved) {
        /* "未到 22:00 / 当天已生成"是正常跳过，只在真出错时吭声 */
        if (r && r.error) console.log("[night] 生成失败：" + r.error);
      } else {
        console.log("[night] 明日作战单已生成：短线 " + r.short + " 只 / 中线 " + r.mid +
          " 只 / 左侧预告 " + (r.left == null ? "—" : r.left) + " 只（两池重叠 " +
          r.overlap + "%）· 隔夜档位 " + r.regime + " → night_data.js（" + Math.round((r.bytes || 0) / 1024) + " KB）");
      }
      /* 复用刚抓过的那份 30s 缓存，把隔夜环境冻成 cross/YYYYMMDD.json */
      if (ca) {
        ca.refresh(DATA, {}).then(ar => {
          if (ar && ar.saved) console.log("[cross-archive] 隔夜环境已存档 " + ar.date + "（档位 " + ar.regime +
            "，" + Math.round((ar.bytes || 0) / 1024) + " KB）| 累计 " + ar.days + " 天（" + ar.from + " ~ " + ar.to + "）→ cross/");
          else if (ar && ar.error) console.log("[cross-archive] 存档失败：" + ar.error);
        }).catch(e => console.log("[cross-archive] 异常：" + e.message));
      }
    }).catch(e => { busy = false; console.log("[night] 异常：" + e.message); });
  };
  setInterval(tick, 10 * 60000);
  setTimeout(tick, 15000);        // 启动后补一次：22 点后重启服务器正好补齐
  console.log("[night] 已启用：每天 22:00 后生成明日作战单（短线/中线/左侧）→ night_data.js；★ 06:00–09:15 早窗**再重算一次**（美股整场+夜盘整场已收，外部层更完整；NIGHT_OFF=1 可关）");
})();

/* =============================================================================
 * 消息面候选清单扫描：21:30 后的独立计时器（半自动策划的第一步）
 *
 * 为什么不直接写 ai_news.json：消息面是 **E0 并列层**，sentiment/impact/confidence/note
 * 都要 AI 判断，机器只能把「今天该看什么」收敛成候选清单。它 21:30 后当天扫一次
 * （news_scan.main 内部幂等，读快照+events 现成数据、不打网络），产出 news_pending.json，
 * 供 AI 按 ai_news_agent.md 结构化写入 ai_news.json；本步骤不改分、不改榜、不写 ai_news.json。
 * ==========================================================================*/
(function startNewsScan() {
  if (process.env.NEWS_SCAN_OFF === "1") { console.log("[news-scan] NEWS_SCAN_OFF=1，候选清单扫描关闭"); return; }
  let ns = null;
  try { ns = require(ROOT + "/src/fetch/news_scan.js"); } catch (e) { console.log("[news-scan] 模块未找到：" + e.message); return; }
  let doneDay = null;
  const tick = function () {
    const now = new Date();
    const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
    if (now.getHours() * 60 + now.getMinutes() < 21 * 60 + 30) return;   // 21:30 前不扫
    if (doneDay === day) return;
    try { ns.main(); doneDay = day; }
    catch (e) { console.log("[news-scan] 异常：" + e.message); }
  };
  setInterval(tick, 10 * 60000);
  setTimeout(tick, 15000);        // 启动后补一次：21:30 后重启服务器正好补齐
  console.log("[news-scan] 已启用：每天 21:30 后扫描消息面候选清单 → news_pending.json（NEWS_SCAN_OFF=1 可关）");
})();

/* =============================================================================
 * 消息面逐日存档：23:00 后的独立计时器
 *
 * 为什么独立成一个计时器（不挂在收盘链/夜间作战单里）：消息面（ai_news.json）是 AI
 * 异步写入的并列层 —— 盘后公告、晚间新闻都可能 23:00 前才写进去。它只在 23:00 后当天
 * 冻结一次（news_archive.refresh 内部守卫，与 cross_archive 同款），把消息面攒成
 * news/YYYYMMDD.json，为将来验证「消息面 → 收益」积累可回放样本；不参与名单/分数/权重。
 * ==========================================================================*/
(function startNewsArchive() {
  let na = null;
  try { na = require(ROOT + "/src/fetch/news_archive.js"); } catch (e) { console.log("[news-archive] 模块未找到：" + e.message); return; }
  let busy = false;
  const tick = function () {
    if (busy) return;
    busy = true;
    try {
      const r = na.refresh(DATA, {});
      if (r && r.saved) console.log("[news-archive] 消息面已存档 " + r.date + "（" + r.n + " 条，" +
        Math.round((r.bytes || 0) / 1024) + " KB）| 累计 " + r.days + " 天（" + r.from + " ~ " + r.to + "）→ news/");
      else if (r && r.error) console.log("[news-archive] 存档失败：" + r.error);
    } catch (e) { console.log("[news-archive] 异常：" + e.message); }
    busy = false;
  };
  setInterval(tick, 10 * 60000);
  setTimeout(tick, 15000);        // 启动后补一次：23 点后重启服务器正好补齐
  console.log("[news-archive] 已启用：每天 23:00 后把 ai_news.json 的消息面冻结成 news/YYYYMMDD.json");
})();

/* ===== 消息面自动抓取（★ N376）：全天独立计时器 —— 抓取与联动提醒都在 alerts_server.refreshNews（ALERT_NEWS=1 才推）===== */
(function startNewsFeed() {
  if (process.env.NEWS_FEED_OFF === "1") { console.log("[news-feed] NEWS_FEED_OFF=1，消息面自动抓取关闭"); return; }
  let srv = null;
  try { srv = require(ROOT + "/src/server/alerts_server.js"); } catch (e) { console.log("[news-feed] 模块未找到：" + e.message); return; }
  srv.setNewsWriter();
  let busy = false;
  const min = Math.max(2, parseInt(process.env.NEWS_FEED_MIN || "10", 10));
  const tick = function () {
    if (busy) return;                                     // 上游慢时不要叠加请求
    busy = true;
    srv.refreshNews(DATA, { force: true }).then(a => {
      busy = false;
      if (!a) return;
      const f = a.fetch || {};
      if (f.error) console.log("[news-feed] 上游报错：" + f.error);
      const w = f.written || {};
      console.log("[news-feed] 取回 " + (f.fetched || 0) + " 条 · 命中标的 " + (f.matched || 0) + " 条 / " +
        (f.matchedStocks || 0) + " 只 · 写入新增 " + (w.added || 0) + (w.error ? " · 写失败：" + w.error : ""));
      if (a.skipped) { console.log("[news-feed] 提醒跳过：" + a.skipped); return; }
      console.log("[news-feed] 联动提醒：命中 " + ((a.news && a.news.fresh) || 0) + " 条 → 推送 " +
        (a.push || "-") + " / webhook " + (a.webhook || "-"));
    }).catch(e => { busy = false; console.log("[news-feed] 异常：" + e.message); });
  };
  setInterval(tick, min * 60000);
  setTimeout(tick, 8000);                 // 启动后补一次：刚重启也能立刻接上最新快讯
  console.log("[news-feed] 已启用：每 " + min + " 分钟抓一次消息面（金十快讯 → ai_news.json；NEWS_FEED_OFF=1 可关，联动提醒需 ALERT_NEWS=1）");
})();

/* =============================================================================
 * 期货异动告警：独立计时器
 *
 * 为什么不挂在快照钩子里：快照只在 A股交易时段（09:25~15:05）触发，而外盘与
 * 国内夜盘的异动恰恰发生在夜间 —— 只靠快照钩子，等于把最该推的时段整个漏掉。
 * 所以期货有自己的节拍（默认 15 分钟），且不依赖 SNAPSHOT_OFF 是否开启。
 * 去重仍由 alerts_server 负责（同一品种同一规则 30 分钟内只推一次），不会刷屏。
 * 投递复用同一条链路：alerts_log.json + Webhook + Web Push。
 * ==========================================================================*/
(function startFuturesAlerts() {
  if (process.env.ALERT_OFF === "1") { console.log("[fut-alerts] ALERT_OFF=1，期货告警关闭"); return; }
  if (process.env.ALERT_FUT === "0") { console.log("[fut-alerts] ALERT_FUT=0，期货告警关闭"); return; }
  if (process.env.ALERT_FUT_MIN === "0") { console.log("[fut-alerts] ALERT_FUT_MIN=0，期货仅跟随快照评估（夜间时段不覆盖）"); return; }
  let srv = null;
  try { srv = require(ROOT + "/src/server/alerts_server.js"); } catch (e) { console.log("[fut-alerts] 模块未找到：" + e.message); return; }
  const min = Math.max(3, parseInt(process.env.ALERT_FUT_MIN || "15", 10));
  let busy = false;
  const tick = function () {
    if (busy) return;                       // 上游慢时不要叠加请求
    busy = true;
    srv.refreshFutures(DATA, {}).then(r => {
      busy = false;
      if (!r || r.skipped) return;
      if (r.error) { console.log("[fut-alerts] 评估失败：" + r.error); return; }
      if (r.futSkipped) { console.log("[fut-alerts] 跳过：" + r.futSkipped); return; }
      if (r.fresh) {
        console.log("[fut-alerts] 新异动 " + r.fresh + " 条（命中阈值 " + r.futEvaluated + "，去重 " + r.deduped +
          "）→ 推送 " + (r.push || "-") + " / webhook " + (r.webhook || "-"));
      }
    }).catch(e => { busy = false; console.log("[fut-alerts] 异常：" + e.message); });
  };
  setInterval(tick, min * 60000);
  setTimeout(tick, 12000);                  // 启动后补一次：凌晨重启服务器正好抓住隔夜行情
  console.log("[fut-alerts] 已启用：每 " + min + " 分钟评估外盘/夜盘异动（阈值在 alerts_core.FUT_DEFAULT，可用 ALERT_FUT_DIR / ALERT_FUT_PCT 覆盖）");
})();

/* ★ 夜间消息面分析队列（22:00 后当天一次）：逻辑与接线都在 src/server/news_agent_night.js（本文件贴长度棘轮） */
require(ROOT + "/src/server/news_agent_night.js").start(DATA);

/* ★ 交易日**盘中八槽**口径标记（09:35 / 10:05 / … / 14:35 各一次）：逻辑与接线都在 src/server/intraday_marks.js，
 *   窗口判据在 src/server/intraday_schedule.js。用户 2026-10-05 点名"11:30–13:00 要重算四块名单"、
 *   2026-10-06 点名"盘中也都要更新"：四个方案块（📈短线 / 🎯中线 / 🌅左侧交易 / 🚀右侧强势回踩）的标记此前
 *   **只随收盘链（≥15:05）更新** ⇒ 盘中看到的全是上一个交易日的名单（实测重算一次只要 0.7s 且零上游）。
 *   ⚠ 它**不碰**收盘链的两份产物（`picks_data.js` / `leftside_watch.json`）：另写 `intraday_marks.json`，
 *     由 `GET /api/intraday-marks` 下发（与 `/api/side-history` 同一条路：动态小产物走 API）。
 *     收盘链跑完后界面自动回到「收 X 口径」；盘中名单与收盘名单**必然不同**，这不是故障。 */
require(ROOT + "/src/server/intraday_marks.js").start(DATA);
/* ★ 2026-11-17 竞价轨迹（候选级 pro /v1/auction）：交易日 ≥09:26 一次；逻辑在 src/server/auction_marks.js */
require(ROOT + "/src/server/auction_marks.js").start(DATA);

/* ★ 白天把「已分析好的消息面」推到生产（11:35 / 15:10 各一次）：逻辑与接线都在
 *   src/server/news_push_day.js。为什么要有它：语义分析只在 22:00 后当天一次跑 ⇒ 那批要到
 *   第二天 22:00 之后才到生产；白天再推两次，生产在交易时段就能看到（推送本身幂等，只是搬运）。
 *   ⚠ 它**没有可用凭据就不启动** —— 所以生产上那条链不会跑（分析在本机，拉取在生产）。 */
require(ROOT + "/src/server/news_push_day.js").start(DATA);

/* ★ 盘后晚窗补跑（交易日 21:00–21:40）：逻辑与接线都在 src/server/chain_late.js —— 两融/北向/龙虎榜**晚发布**，
 *   而收盘链 15:05 那一次拿到的就是这一天的"最终值"（实测 `sentiment/` 12 份存档的 `margin.date` 全部早于归档日）
 *   ⇒ 只补 events/sectors/sentiment 三步，**不重算** picks/leftside（会改当日留痕）；⚠ 必须早于 22:00 的作战单。 */
require(ROOT + "/src/server/chain_late.js").start(DATA);

/* ★ 2026-11-18 H1/H2 购买提示扫描（14:50 盘中 + 16:00 盘后）
 *   ★ 2026-11-19 盘后从 22:00 提前到 16:00：H1/H2 只依赖收盘链 bars/character/leftside（实测 15:08–15:48 就绪），
 *     不依赖 21:00 晚窗补跑；16:00 留足余量、又早于 22:00 的夜窗作战单。
 *   逻辑在 src/server/h1h2_scan.js；不受闸门约束（纯观察提示）；
 *   输出 data/h1h2_alerts.json + alerts_delivery webhook。
 *   H1H2_OFF=1 关闭。 */
try {
  if (process.env.H1H2_OFF !== "1") {
    const h1h2 = require(ROOT + "/src/server/h1h2_scan.js");
    let lastH1H2Key = "";
    function tickH1H2() {
      const now = new Date();
      /* ★ 2026-11-28：休市日不扫（实测周六 16:01 用周五快照扫出 11 条、并把 gen 写成当日 ⇒ 页面与 webhook 当新数据）；日历判不了（null）仍扫。 */
      if (require(ROOT + "/src/shared/trading_days.js").isTradingDay(now, DATA) === false) return;
      const hhmm = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
      const dayKey = now.toISOString().slice(0, 10);
      // 14:50 盘中扫描（窗口 14:48–14:55）
      if (hhmm >= "14:48" && hhmm <= "14:55" && lastH1H2Key !== dayKey + "_pm") {
        lastH1H2Key = dayKey + "_pm";
        h1h2.scan({ log: console.log, tag: "14:50" });
      }
      // 16:00 盘后扫描（窗口 15:58–16:10）
      if (hhmm >= "15:58" && hhmm <= "16:10" && lastH1H2Key !== dayKey + "_close") {
        lastH1H2Key = dayKey + "_close";
        h1h2.scan({ log: console.log, tag: "16:00" });
      }
    }
    setInterval(tickH1H2, 5 * 60000);
    setTimeout(tickH1H2, 20000);
    console.log("[h1h2] H1/H2 购买提示已启用：14:50 盘中 + 16:00 盘后（H1H2_OFF=1 关）");
  }
} catch (e) { console.error("[h1h2] 启动失败：" + e.message); }
try { require(ROOT + "/src/server/youzi_sync.js").start(); } catch (e) { console.log("[youzi-sync] 启动失败：" + e.message); }   /* ★ 2026-12-03 游资名单定时同步（GitHub API → 覆盖档，不写 src、不重启） */
