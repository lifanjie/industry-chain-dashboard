#!/usr/bin/env node
const DROOT = require("../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（与下面的 DATA 清单区分开） */
/* =============================================================================
 * pack_deploy.js — 生成阿里云/腾讯云部署包（dashboard-deploy.zip）
 *
 * 为什么需要它（而不是手敲 Compress-Archive）：
 *   这个看板的部署面很大 —— 后端有 11 个模块、前端有 2 个页面 + 13 个脚本标签
 *   + 3 个懒加载数据包 + 1 个静态白名单。**漏一个文件不会报错，只会静默降级**
 *   （服务起得来，但某个功能悄悄不工作）。所以打包前先做完整性校验：
 *     ① server.js 的 STATIC_ALLOW 与前端 <script src> 双向核对
 *     ② 后端 require("../x") 的模块清单必须都在包里
 *     ③ 报告"哪些文件在服务器上运行时生成"，避免把本机数据当必需文件
 *
 * 用法：
 *   node tools/pack_deploy.js                 # 校验 + 打包 + 打印清单
 *   node tools/pack_deploy.js --check         # 只校验，不打包
 *   node tools/pack_deploy.js --out D:\x.zip  # 指定输出
 *   node tools/pack_deploy.js --slim          # **瘦身包**：不带服务端长历史（daily_bars_long / cyq_bars_long /
 *                                       #   index_bars），体积 ≈1/3；服务器首次跑 `close_chain.js` 补上
 *   node tools/pack_deploy.js --with-test     # 额外带上 3 个审计工具
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const DIR = path.resolve(__dirname, "..");
const SP = require("../static_paths.js");   /* 工程化 P3：URL 名 → 真实文件（public/ | public/js/ | 根） */
const args = process.argv.slice(2);
/* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**校验/打包之前**。
 *   ⚠ 这条闸门是 §44 的"全仓入口都有闸门"守卫**抓出来的**：本文件里出现了 `cli_flags` 字样（它登记在 BACKEND 清单里）
 *   曾把子串判据骗过 ⇒ 收紧判据后它落进待办，于是补上。 */
if (require.main === module) { const KNOWN = ["--check", "--slim", "--with-test", "--out", "--with-data", "--code-only", "--restore-user-state", "--help", "-h"]; const _g = require("../src/shared/cli_flags.js").apply(args, KNOWN, "用法：node tools/pack_deploy.js [--check] [--slim] [--with-test] [--with-data|--code-only] [--restore-user-state] [--out F]"); if (_g.exit !== null) process.exit(_g.exit); }
const HAS = n => args.indexOf(n) >= 0;
const OUT = (() => { const i = args.indexOf("--out"); return i >= 0 ? args[i + 1] : path.join(DIR, "dist", "dashboard-deploy.zip"); })();
const CHECK_ONLY = HAS("--check");
const WITH_TEST = HAS("--with-test");
const SLIM = HAS("--slim");
/* ★ 2026-11-10：默认把**本地业务数据**一起打进包（用户要求：本地数据才是最新的）。
 *   `--code-only` 保留旧行为（只带代码 + 3 个入版本 data/ 文件）。数据清单的唯一真相源是
 *   `tools/deploy_data.js`；本文件只负责把它并进 zip 和校验。 */
const WITH_DATA = !HAS("--code-only");
const RESTORE_USER_STATE = HAS("--restore-user-state");
const DT = require("./deploy_data.js");

/* ---------- 包内容分类（改代码时同步改这里） ---------- */
/* ① 后端运行必需 */
const BACKEND = [
  "server.js", "src/server/auth_core.js", "src/server/auth_sessions.js", "src/server/alerts_server.js", "src/server/push_core.js", "src/server/upstream_patrol.js", "src/server/upstream_status.js", "src/server/quote_meta.js", "src/fetch/us_daily_backfill.js", "src/fetch/sectors_archive.js",
  "src/server/snapshot_core.js", "src/server/snapshot_api.js", "src/server/snapshot_prev_read.js", "src/server/snapshot_schedule.js", "src/server/snapshot.js", "src/fetch/prev_data_read.js", "src/fetch/character.js", "src/fetch/character_fetch.js",
  "src/fetch/chain_ind.js",    /* ★ chainfill 的东财行业取数（唯一实现，带上游止损） */
  "src/fetch/bars_append.js",   /* ★ P4 只追加当日一根（bars_fetch 顶层 require；BARS_APPEND=1 才走） */
  "src/fetch/bars_fetch.js", "src/fetch/bars_align.js", "src/fetch/academic_data.js", "src/fetch/academic_feeds.js", "src/fetch/academic_long_bars_fetch.js", "tools/academic_long_bars_build.js", "src/fetch/bars_len.js", "src/fetch/events_fetch.js", "src/fetch/fetch_fin.js",   /* ★ 2026-12-20：acadlong 步骤（academic 8787 日K 重写 daily_bars_long.js）及其子进程工具（随包，否则部署环境 spawn 不到） */
  /* 指数日线抓取：选股面板的**大盘基准**（此前全项目一个指数都没有，只有"池内相对"超额） */
  "src/fetch/index_fetch.js",
  /* 情绪/资金面**逐日存档**：把这些"只有当前截面"的输入冻结下来，为将来积累可回放样本。
   * 它现在不被选股/预警消费（没有历史就没有验证）。 */
  "src/fetch/sentiment_archive.js",
  /* 隔夜跨市场（美股+期货）与「明日作战单」：22:00 后的独立计时器调用 */
  "src/fetch/us_fetch.js", "src/core/cross_core.js", "src/core/night_core.js", "src/core/night_schedule.js",
  /* 隔夜跨市场**逐日存档**：把美股/期货快照冻结成 cross/YYYYMMDD.json，为验证
   * 「隔夜美股涨跌 → 次日 A 股」积累可回放样本。与 night_core 同节拍，不参与名单/分数。
   * ★ 2026-10-09 起两个槽（夜槽当晚预览 + 早槽合并完整美股收盘），判据在 core/cross_slots.js，
   *   记录整形/合并搬到 fetch/cross_record.js（cross_archive.js 贴死长度棘轮 ⇒ 按纪律拆分）。 */
  "src/fetch/cross_archive.js", "src/fetch/cross_record.js", "src/core/cross_slots.js",
  /* 消息面**候选清单扫描**：半自动策划第一步，21:30 后读快照+events 产出 news_pending.json，
   * 供 AI 按 ai_news_agent.md 结构化写入 ai_news.json；只读不写业务数据、不改分不改榜。 */
  "src/fetch/news_scan.js",
  /* 消息面**逐日存档**：把 ai_news.json（AI 写的并列层）冻结成 news/YYYYMMDD.json，为验证
   * 「消息面 → 收益」积累可回放样本。由 server.js 的独立计时器 23:00 后调用，不参与名单/分数。 */
  "src/fetch/news_archive.js",
  /* 消息面板的筛选/分页/回吐（从 news_archive.boardPayload 拆出，2026-10-11）。纯函数、零 IO；
   * 只被 news_archive.js 消费。拆分是为了让 news_archive.js 不因查询条件增长而撞文件长度棘轮。 */
  "src/fetch/news_board_query.js",
  /* 消息面**自动抓取**（★ N376）：把用户手机上刷的财联社/金十快讯取回来、归一化成 ai_news.json
   * 的条目（只写"命中了池内标的"的那些），台账落 news_feed.json。由 server.js 的独立计时器调用
   * （默认每 10 分钟），不参与名单/分数。 */
  "src/fetch/news_feed.js",
  /* ★ 目标 2：agent 侧的消息面工作流工具（`--pending` 把原文端给大模型 / `--push` 把判断推回看板，
   * 走 `ai_export`→`ai_api.addNews` 同一条写入路径）。随包是为了让**服务器上的 agent** 也能直接用。 */
  "tools/news_agent.js",
  /* ★ 用户点名「用当前 DSH 的看板运维 Agent 分析消息面并推送」：这条工具把「那一批」交给
   * `dsh headless`（DSH 安装目录里的 CLI，实测可用），并把每次跑的提示词/退出码/前后条数留证。
   * 随包是为了让服务器上也能手跑一次（夜里那条定时器由 `<数据根>/news_agent_cmd.txt` 决定是否调它）。 */
  "tools/news_agent_run.js",
  /* ★ 用户点名「夜里 22:00 后执行」：夜间消息面分析队列（22:00 后当天一次 —— 冻待分析清单 +
   * 按需叫 `NEWS_AGENT_CMD`；**不做语义分析**）。单独成模块是因为 server.js / alerts_server.js
   * 都贴着长度棘轮。 */
  "src/server/news_agent_night.js",
  /* ★ 用户点名 2026-10-05「交易日盘中 11:30–13:00 更新四块标记」+ 2026-10-06「盘中也都要更新」：
   * 盘中口径标记（短线/中线/左侧/右侧四块名单在**八槽**各重算一次，另写 intraday_marks.json；
   *   窗口判据在 intraday_schedule.js，本模块只编排 —— 它自己贴长度棘轮的说法是「不碰收盘链的两份产物」）。 */
  "src/server/intraday_marks.js",
  /* ★ 2026-11-17 竞价链：候选轨迹编排 + pro /v1/auction 消费 + 竞价快照单独存档。
   *   auction_history/ 是永久样本存档，**默认不进 zip**（deploy_data 未分类目录默认不带，与 market_latest 同类）。 */
  "src/server/auction_marks.js", "src/server/auction_marks_sched.js", "src/server/auction_vol_ratio.js", "src/server/h1h2_scan.js", "src/fetch/auction_fetch.js", "src/server/auction_archive.js",
  /* ★ 2026-11-06：龙虎榜/涨停板晋级看板的取数（src/fetch/lhb_live.js，60s 缓存 + 晋级率聚合）与
   *   `/api/lhb` 路由（src/server/lhb_api.js）。页面是 public/lhb.html（FRONTEND 三件套之一）。 */
  "src/fetch/lhb_live.js", "src/fetch/lhb_seats.js", "src/shared/http_json.js", "src/fetch/lhb_seats_day.js", "src/fetch/lhb_rank.js", "src/fetch/youzi_seats_live.js",
  "src/server/lhb_api.js", "src/server/lhb_youzi.js", "src/server/youzi_rank.js", "src/server/youzi_active.js", "src/server/youzi_sync.js",
  /* ★ 2026-11-06：每日池落盘（shared/lhb_store 是本日快照的唯一读写；server/lhb_archive 是回填/回放 CLI）
   *   与涨停原因取数（fetch/zt_reason，同花顺）。三者都被 lhb_live / lhb_api 消费，漏登记 = 部署后 502。 */
  "src/fetch/zt_reason.js", "src/shared/lhb_store.js", "src/server/lhb_archive.js", "src/shared/youzi_seats.js", "src/shared/youzi_seats_c.js",
  /* ★ 2026-11-06：打板预测的分析层（纯函数）与 246 天历史池（取数/派生/stats）。页面只读 stats，
   *   两者都必须进包；漏登记 = 部署后 analysis:null / 历史池生成命令不可用。 */
  "src/server/lhb_analysis.js", "src/server/lhb_history.js", "src/server/lhb_lu244.js",
  /* ★ 2026-11-07：FTShare免费版数据增强（封单+龙虎榜明细+资金流向） */
  "src/server/lhb_backfill.js", "src/fetch/seal_minute.js", "src/fetch/ftshare_enrich.js",
  /* ★ 2026-11-12：FTShare 补数据源（客户端/整市场资金流/板块资金流 + 快照编排）。漏登记 = 部署后
   *   资金流补缺与板块降级整段不生效（require 失败），且**不会报错**（只在日志里一条 e.message）。 */
  "src/fetch/ftshare_source.js", "src/fetch/ftshare_flow.js", "src/fetch/ftshare_final.js", "src/fetch/ftshare_boards.js", "src/server/snapshot_ftflow.js",
  /* ★ 2026-11-27：`history_backfill --flow-gap` 把当天存档的资金流同步回 market_latest（看板/信号读的是它）。 */
  "src/server/history_latest_sync.js",
  /* ★ H7b 前瞻复核（lhb_archive 21:00 懒加载；漏登记 = 部署后不记前瞻） */
  "src/server/lhb_prob_monitor.js",
  /* ★ 2026-11-08：次日概率 v2 —— 事件表（hist+seal_cache，只读）+ L2 逻辑回归模型（buildStats 每日重拟合、
   *   lhb_api 每行 annotate）。两者都是**动态 require**（写在函数体里）⇒ 漏登记 = 部署后 stats 没有 probV2、
   *   页面静默退回旧的两年前冻表。 */
  "src/server/lhb_events.js", "src/server/lhb_prob_model.js", "src/server/paid_quote_src.js", "src/server/lhb_prob_calib.js", "src/server/lhb_prob_eval.js", "src/server/lhb_enrich.js", "src/server/lhb_hist.js",
  /* ★ 2026-10-06：「现在该不该做一次盘中标记」的**唯一实现**（纯判定，不 require 任何东西 ⇒ 不成环），
   * 八槽表 + 防假新鲜判据；与 snapshot_schedule.js 同一种东西。 */
  "src/server/intraday_schedule.js",
  /* ★ 2026-10-06（用户拍板：代码档）：盘后晚窗补跑 —— 交易日 21:00–21:40 用 forceSteps 重跑
   * events/sectors/sentiment 三步（两融/北向/龙虎榜是晚发布的，15:05 那一次拿到的是 T−1）。
   * 必须早于 22:00 的作战单；**不重算** picks/leftside（会改当日留痕）。 */
  "src/server/chain_late.js",
  /* ★ 用户点名 2026-10-05「多加一次白天的推送」：11:35 / 15:10 把已分析的消息面推到生产
   * （幂等搬运，不改内容；没有凭据就不启动 ⇒ 生产上不会跑）。 */
  "src/server/news_push_day.js",
  /* ★ 2026-10-02：从 server.js **纯搬家**出来的启动装配（8 条独立计时器 + 收盘链接线，§580）。
   * 它的 require 全是 `ROOT + "/…"` 的动态形式（正文一字不改）⇒ 形态上闭包看不见它，
   * 必须由 server.js 的静态 `require("./src/server/boot_timers.js")` 拉进来，所以这里也要登记。 */
  "src/server/boot_timers.js",
  /* 「消息面 → 池内标的」匹配的**唯一实现**（纯函数叶子）：股票名 + 链关键词，字面匹配。
   * news_feed 用它决定一条快讯归哪只票，不给任何"看多/看空"结论。 */
  "src/core/news_hits.js",
  /* 消息面**联动提醒**（★ N376）：读 news_feed.json 的命中明细 → 走既有告警链路推送。
   * **默认关**（`ALERT_NEWS=1` 才推）：它有外部副作用，且环路对这类动作要 `--allow-push`。 */
  "src/server/alerts_news.js",
  /* 消息面 → 收益 **测量台**（E0 因子，先测量、再上线）：读 news/ 逐日存档 + daily_bars_long，
   * 量信号（sentiment/impact/confidence）与后续收益的 rankIC / 方向 / 显著性。攒够 60 天后一条命令出结论；
   * 它**只测量**，不改任何分数/名单。随包是为让服务器上也能直接跑 `node news_measure.js`。 */
  "src/server/news_measure.js",
  "src/fetch/fetch_sectors.js", "src/fetch/sectors_verify.js", "src/core/backtest_core.js", "src/core/backtest_load.js", "src/server/history_export.js",
  /* 市场温度计（**唯一实现**，纯函数）：2026-10-02 从 `fetch_sectors.js` 拆出（那边贴着长度棘轮），
   *   顺手修掉恒等于 100 的 `volPctile` ⇒ 改成真实的"池内成交额（量×收盘价近似）近 N 日分位"。
   *   少它 ⇒ `fetch_sectors.js` 直接 MODULE_NOT_FOUND（收盘链的 sectors 步骤起不来）。 */
  "src/fetch/sectors_heat.js",
  /* 终端报表的**按宽度排版**（全角算 2 列）：`backtest_core.js` 的 `--json` 之外的报表用它；
   *   抽成独立模块是为了让"表头与数据行逐行列宽一致"有个**唯一实现**可被测试直接钉住
   *   （原来用 `padEnd` 按 UTF-16 长度补 ⇒ 中文列全错位，实测 `… / 206-1.96% / …`）。 */
  "src/core/text_width.js",
  /* 「信号体检」的**控制台报表 + CLI 数值参数闸门**（`runReport`/`cliArg`）：2026-10-02 从
   *   `backtest_core.js` 拆出（那边是长度棘轮热点 389 行；报表口径也只许有一份实现，
   *   测试直接 require 它的 `runReport` 逐行比显示宽度）。 */
  "src/core/backtest_report.js",
  /* 统计原语（`statsOf`/`maeOf`/`verdict`）的**唯一实现**：8 个 `picks_*.js` 在模块顶层取用它，
   *   放在 `backtest_core` 里会让 `--long` 出现加载期环（实测 14 条 Node 警告）。 */
  "src/core/backtest_stats.js",
  "src/core/history_core.js", "src/server/history_compare.js", "src/server/history_backfill.js", "src/server/history_code_fill.js", "src/shared/tz.js", "src/shared/day_key.js",
  /* 盘中快照 → 收盘口径的**修复器**（`history_backfill.js` **顶层** require 它）：
   * 少它 ⇒ 存档回填这一步直接 MODULE_NOT_FOUND（`node history_backfill.js --flow-gap` 在服务器上跑不起来）。
   * ⚠ 它自己顶层 require `../shared/trading_days.js` ⇒ 两者必须**同进同出**（2026-09-27 抓到的真漏包）。 */
  "src/server/intraday_repair.js",
  /* ★ 隔夜美股联动因子（usONR）：取 `data/cross_us/` + `data/us_data.js` 的映射预计算因子表。
   *   us_map.js 是"读 US_MAP"的**唯一实现**（us_data.js 的 US_MAP 是顶层 const、不走 module.exports，
   *   只能 vm 取）—— cross_core 与 us_overnight 共用它（★ 2026-10-11 补登记）。 */
  "src/core/us_map.js",
  "src/core/us_overnight.js",
  /* ★ 2026-11-09：/api/us v2 的纯函数与数据读取——链/名称来自 presets.js（唯一真相源），
   *   统计/链聚合在 us_build/us_chains；漏登记 = 部署后 /api/us 502 或链视图空白。 */
  "src/core/presets_map.js",
  /* ★ 2026-11-06：隔夜美股独立页（/api/us）—— 腾讯批量 + 东财兜底的报价器 + payload 组装。
   *   页面是 public/us.html（FRONTEND 三件套之一）；漏登记 = 部署后 /api/us 502。 */
  "src/fetch/us_quotes.js", "src/server/us_api.js",
  "src/server/us_links.js", "src/server/us_build.js", "src/server/us_chains.js",
  /* 期货解析：server.js 的 /api/futures 直接 require 它（同 history_core.js 的双用模式） */
  "src/core/futures_core.js",
  /* 期货抓取：server.js 与 alerts_server.js 共用同一份行情与缓存（面板/告警不能各抓一份） */
  "src/fetch/futures_fetch.js", "src/fetch/academic_futures.js",
  /* 期货**日线归档**（收盘链第 12 步 `futuresBars` 的产物 = data/futures_bars.js 的生成器）：
   * server.js 的期货日线上下文读它，`close_chain.js` 的步骤表也调它。
   * 少它 ⇒ 收盘链第 12 步直接 error（期货异动只剩当日涨跌、没有日线上下文）。 */
  "src/fetch/futures_bars_fetch.js",
  /* 每日选股 + 连榜：server.js 的 doPicks 在收盘链里 require 它 */
  "src/core/picks_core.js",
  /* 2026-11-15：panelDays 的按日行存储（v8 blob + 单日懒解码，L5） */
  "src/core/rowstore.js",
  /* 2026-11-14：panelReport 的流式统计适配器（none 组聚合数组 → O(1) 累加） */
  "src/core/stat_stream.js",
  /* ★ P1/P2 从大模块里**拆出来**的 core 小模块（登记在此只为让 `--check` 不再提示；
   *   打包器本来就会按 require 闭包自动并入 —— 但"自动带上"不等于"有人知道它为什么在包里"）：
   *   `history_index`（读 history/ 存档 → 索引，原在 server/history_export，core 不该反向依赖 server）
   *   `sentiment_ledger`（情绪存档台账，原在 fetch/sentiment_archive）
   *   `picks_regime`（宽度档位/风格裁决/量能建议的措辞口径，从 picks_core 拆出，CFG 由宿主注入）
   *   `picks_stats`（统计与均线叶子：fitOLS/rankIC/avgRanks/volumeStates/lerpScore/maAt/chgNAt，从 picks_core 拆出）
   *   `picks_ledger`（方法论：门槛表 MC / 证据台账 LEDGER_DEF / evidenceGrade / defsConsistent，零依赖叶子）
   *   `picks_screen`（候选筛选与正交化：SCREEN / chainStrengthAt / residualize / screenIC / OPEN_GATE / shortOpenGate，CFG 由宿主注入）
   *   `picks_log`（日志台账工具：mergeDays / trimLegacy，纯数据变换）
   *   `picks_factors`（候选因子与 IC：charAt/EXTRA_FACTORS/extraFactors/IC_FACTORS/verdictIC/factorIC/
   *                   charCheck/compositeIC，从 picks_core 拆出；CFG/panelDays/hasOHLC 由宿主注入）
   *   `picks_plans`（仓位/成本/粘性方案族：costPlan/shortHoldGate/stickyPlan/capPlan，从 picks_core 拆出；
   *                 注入 11 项＝CFG/panelDays/panelReport/scoreAt/lockedAt/gatesOf/selectTop/profileOf/
   *                 midAdmission/chainFamilyOf/round2/fmtPctAny 里的 12 项，其中 panelReport 在 memo 接线后补注一次）
   *   `picks_tools`（运行时/文案工具：GC_STAT/gcPoint/gcStats/gateReasonText/restampAgo/wfStats/verifyOut/buildText，
   *                  从 picks_core 拆出；只有 CFG 一个注入项）
   *   `picks_admit`（环节识别/准入/路由：indexPrimaryFor/flowInSet/limitOf/midAdmission/segFor/chainFamilyOf/
   *                  suggestWeights/autoRoute，从 picks_core 拆出；只有 CFG 一个注入项）
   *   `picks_load`（数据/台账装载族：loadBars/loadStocks/loadGrades/loadFin/loadChar/loadCyq/loadIndex/
   *                  loadSnap/loadFlowHist，从 picks_core 拆出；DIR=数据根，注入 flowInSet 一项）
   *   `picks_gates`（门槛层：hasOHLC/lockedAt/entryOpenAt/gatesOf/passes，从 picks_core 拆出；
   *                  注入 CFG + limitOf 两项）
   *   `picks_env`（环境层：marketRegime 大盘量能 / breadthAt 当日宽度方向 / sizeBandsOf + diffSmallBig +
   *                INDEX_NAME + indexContextAt 指数口径交叉核对，从 picks_core 拆出；注入 5 项）
   *   `picks_track`（轨道读数族：trackOf/listFieldOf 轨道解析 / listDays 可测量日志日 / streaks 连榜 /
   *                  verify 前瞻验证 / trackMetaOf 元信息 / trackPack 单轨完整读数；注入 2 项）
   *   `picks_boards`（作战板方案族：shortPlan 短线板 / midPlan 中线板 / boardsPlan 两板对照 + 路由表 /
   *                   fmtPctAny / REAL_MID_SORT；注入 2 项，panelReport 与 shortPlan 在 memo 接线后**补注**）
   *   `picks_engine`（打分与面板引擎族：scoreAt 单票记分卡 / varKey+varOf 口径 / selectTop 选择逻辑 /
   *                   pickDay 某日选股 / profileOf 档位表 / exitOutcome 离场归因 / panelDays 逐日面板；
   *                   注入 1 项 CFG，其余依赖全部来自兄弟拆分模块）
   *   `picks_panel`（面板与检验族：SPLIT_H/SPLIT_DEFS/SPLIT_GROUPS 面板口径 + winNetOf + panelReport
   *                  两假设拆分面板 + screenPortfolio 组合筛查 + promotionCheck 晋级检验；
   *                  注入 CFG + factorIC（后者在 memo 接线后**补注**））
   *   `picks_load` 同时承载 `buildCtx`（ctx 装配：它调用的就是那 9 个 loader））
   *   `picks_run`（运行入口 + 台账落盘：pickBothTracks 一日两榜的唯一入口 / runToday / backfill /
   *               logPath + loadLog + saveLog + LOG_NAME；注入 1 项 CFG）
   *   `picks_wf`（滚动前进协议：WF_NAME / wfPath / loadWalkforward / saveWalkforward / wfSeries /
   *              walkforward / walkforwardAll；注入 1 项 CFG）
   *   `picks_memo`（结果级 memo + 内存探针：MEMO / memoCfgDigest / memoCtxSig / memoWrap /
   *                memoStats + memoClear + memoConfig / _MT + _mt；注入 1 项 CFG。宿主仍在 memo
   *                接线处重新赋值 panelReport/factorIC/screenPortfolio/shortPlan）
   *   `picks_cfg`（**配置表 CFG**（344 行纯数据）+ 两条派生常量；②/③/③b 全为 0，不 require 任何东西，
   *               由 picks_core require 并用同名别名转发；19 个模块拿的都是这个对象本身）
   *   `picks_build`（**总装层**：buildPack 数据包装配 + exportData 写盘 + doneDay/refresh 收盘后自动跑，
   *                  418 行；③b 词法判据后 36 个符号 / 17 个模块全部自己 require；
   *                  **注入 5 项** = CFG + 四个被 memoWrap 重新赋值的函数（接线后**补注**））
   *   `picks_cli`（**命令行入口**：812 行正文（所有 `--xxx` 子命令的解析与打印）——
   *                与其它模块相反，它由 picks_core **把宿主交出去**（`main(module.exports)`），
   *                所以它**不 require picks_core**（否则层门禁判环）；33 个符号解构自宿主，
   *                `DATA`/`DIR`/`round1` 自己 require） */
  "src/core/history_index.js", "src/core/sentiment_ledger.js", "src/core/picks_regime.js", "src/core/picks_stats.js",
  "src/core/picks_ledger.js", "src/core/picks_ledger_signals.js", "src/core/picks_screen.js", "src/core/picks_log.js", "src/core/picks_factors.js",
  "src/core/picks_plans.js", "src/core/picks_tools.js", "src/core/picks_admit.js",
  "src/core/picks_load.js", "src/core/picks_gates.js", "src/core/picks_env.js", "src/core/picks_track.js",
  "src/core/picks_boards.js", "src/core/picks_engine.js", "src/core/picks_panel.js",
  "src/core/picks_run.js", "src/core/picks_wf.js", "src/core/picks_memo.js", "src/core/picks_cfg.js",
  "src/core/picks_build.js", "src/core/picks_cli.js",
  /* ★ 2026-10-08：`lu_year.js`（近一年涨停次数的唯一实现）—— `picks_engine`（第 5 项打分）与
   *   `picks_factors`（候选因子 `x_lu1y` 进 IC 面）都**顶层 require** 它 ⇒ 少了它，收盘链的
   *   picks 步骤直接 MODULE_NOT_FOUND（不是静默降级）。它自己只 require `picks_admit.limitOf`。 */
  "src/core/lu_year.js",
  /* ★ 2026-10-03「借入量化公式」阶段 B：**外部先验公式池**（`EXT_FORMULAS` 12 条 + `compute` + `rowOf`）。
   * 为什么必须随包：`picks_factors.js` **顶层** require 它，且 `picks_engine` 的候选因子行映射改成走它的
   *   `rowOf` ⇒ 少了它，收盘链的 picks 步骤直接 MODULE_NOT_FOUND（不是静默降级）。
   * ⚠ 阶段 A/C 的 `cost_formulas.js` / `combo_formulas.js` **有意不随包**：后端闭包里没有任何生产路径
   *   require 它们，与 `gate_candidates.js` / `exec_eval.js` 同一处置 —— 由 `tools/formulas_eval.js` 调用
   *   （`tools/` 不进部署包）。判据：`node tools/pack_deploy.js --check` 不再提示"未登记进 BACKEND"。 */
  "src/core/formulas_ext.js",
  /* ★ 2026-10-03：`picks_toprows.js`（按合成分取当日 top-N 的唯一实现）与 `picks_promote.js`
   *   （晋级检验，原在 `picks_panel` 里）—— 两个都是**生产路径**上的（`picks_panel` 顶层 require
   *   前者、并转发后者的 `promotionCheck`），少了它收盘链的 picks 步骤就 MODULE_NOT_FOUND。 */
  "src/core/picks_toprows.js", "src/core/picks_promote.js",
  /* 收盘链**一键 CLI**：顺序、依赖、产物的唯一来源（server.js 的 doXxx 调用列表由测试与它比对）。
   * 随包的理由：服务器上补跑一次收盘链（换机/重启/漏了一天）过去只能凭记忆按顺序敲十条命令，
   * 顺序错了不报错、只静默产出错数据。 */
  "src/server/close_chain.js",
  /* 2026-11-06：收盘链的**步骤表**搬到 `chain_steps.js`（`close_chain.js` 贴死长度棘轮，本轮加两步 ⇒
   * 按纪律原样搬出去）。它随包的**唯一理由**：`close_chain.js` 顶层 require 它 —— 少了它整条链起不来。 */
  "src/server/chain_steps.js",
  /* ★ 2026-11-14：链的**并发执行器**（`close_chain.js` 顶层 require）——
   *   events/sectors/cyq 三步并发跑，实测把 446.6s 的链压到理论 322.5s。少了它整条链起不来。 */
  "src/server/chain_parallel.js",
  /* 2026-11-06：`chainfill`（每日补链）与 `poolguard`（池产物守卫）两个新步骤的模块本体，
   * 以及它们共享的行业表/文本手术原语。四条都在**生产路径**上（链每 5 分钟跑一次）⇒ 少一条即链报错。 */
  "src/server/chain_fill.js", "src/server/pool_guard.js",
  /* ★ 2026-11-11：补链的纯函数层 / T-1 补漏读存档 / CLI（从 chain_fill.js 拆出）与「链的增删补段」文本手术。
   *   漏登记 = 部署后补链起不来（`chain_fill_cli` 是 `require.main` 入口，不在 require 闭包里）。 */
  "src/server/chain_fill_plan.js", "src/server/chain_fill_catchup.js", "src/server/chain_fill_cli.js",
  "src/core/ind_map.js", "src/shared/presets_edit.js", "src/shared/presets_chain.js",
  /* 2026-10-04：链的「跳过哪几步」由环境变量 `CHAIN_SKIP` 控制（把最重的 `picks` 挪给独立 timer）。
   * 为什么必须随包：`close_chain.js` 顶层 require 它 ⇒ 少了它，服务器上一跑就 MODULE_NOT_FOUND（整条链起不来）。 */
  "src/server/chain_skip.js",
  /* 左侧「低位观察池 + 预告 + 预挂限价」：算法唯一实现。
   * 为什么必须随包：① server.js 的 doLeftside 在收盘链里调它（少它则清单永不刷新、只会过期）；
   * ② picks_core.js 的 buildPack 调它填 pack.leftside（少它则看板那一栏显示"不可用"）；
   * ③ 它是 CLI `node leftside_watch.js` 的计算核心。三处任一缺了都会静默降级。 */
  "src/core/leftside_core.js", "src/server/leftside_watch.js",
  /* ★ N311：徽章数据日的读取与判定（`picks_data.js` / `leftside_watch.json` → `/api/health`）。
   * 为什么必须随包：server.js 的 `/api/health` 用它报出「📈短线 / 🎯中线 / 🚀强势回踩 是哪天的」；
   * 缺了它那段是 `try{}catch{}` ⇒ **静默少两行健康项**（页面上又是"看不出数据停在哪天"的老问题）。 */
  "src/core/badge_clock.js",
  /* ★ N342：侧别通道「近 N 日留痕」的唯一实现（`picks_build` 算完左侧面板时记一笔，`/api/side-history` 读它）。
   * 缺了它：收盘链那处是 try{}catch{} ⇒ **静默不留痕**，弹窗「🕒 近 N 日留痕」永远空着。 */
  "src/core/side_recent.js",
  /* ★ N343：侧别信号告警的采集（`alerts_server.run()` 调它 → Webhook / Web Push）。
   * 缺了它：那一段会整体抛 ⇒ 收盘链的 alerts 步骤直接失败（不是"静默少一条"，是整步红）。 */
  "src/server/alerts_side.js",
  /* ★ 2026-10-02：告警**上下文**的读盘面（从 `alerts_server` 拆出，它是长度棘轮热点）。
   * 缺了它：`alerts_server` 的 require 直接抛 ⇒ 收盘链的 alerts 步骤整步红（一条告警都发不出）。 */
  "src/server/alerts_context.js",
  /* ★ N343：webhook 投递（从 `alerts_server` 拆出的那一半，它是长度棘轮热点）。
   * 缺了它：`alerts_server` 的 require 直接抛 ⇒ 收盘链的 alerts 步骤整步红（不只是少一条推送）。 */
  "src/server/alerts_delivery.js",
  /* 筹码分布（CYQ）：cyq_core.js 是纯算法内核（浏览器/服务端/测试三用），
   * cyq_fetch.js 抓腾讯前复权日K（含换手率）并本地递推 → cyq_data.js + cyq_trend.js。
   * 为什么必须随包：筹码分布**没有公开查询接口**，不随包则新部署的看板永远没有这一维度。 */
  "src/core/cyq_core.js", "src/core/cyq_analysis.js", "src/fetch/cyq_fetch.js",
  /* 数据文件的"新鲜读取"（指纹缓存）：picks_core / backtest_core / fetch_sectors / cyq_fetch 共用。
   * 为什么必须随包：收盘链是**同进程先写后读**，裸 require 会静默拿到前一天的数据
   * （实测过一次：连榜从此不再增长）。少了它这四个模块都会直接抛"模块未找到"。 */
  "src/shared/fresh_require.js",
  /* **真实交易日历**的唯一实现（只读 `daily_bars_long.js` 的文件头取 `DATES_LONG`）。
   * 消费方：`history_backfill.js` / `intraday_repair.js`（都是**顶层** require）/ `src/core/loop_observe.js`。
   * ⚠ 它曾经**一直在包外**：`--check` 的 require 闭包只认 `./`、看不见跨目录的 `../shared/…`，
   * 而打包器"自动并入闭包"用的是同一个闭包 ⇒ 连提示都不会出。**修正则的那一轮才看见它**（2026-09-27）。 */
  "src/shared/trading_days.js",
  /* ★ 2026-11-29：按日缓存「还能不能用」的**唯一判据**（seal_minute / ftshare_enrich 共用；见 src/shared/day_cache.js 抬头）。
   * 少它 ⇒ 那两个 fetch 顶层 `require` 直接 MODULE_NOT_FOUND ⇒ /api/lhb 502、涨停板页整页取数失败。 */
  "src/shared/day_cache.js",
  /* ★ 2026-11-14（P2）：抓取并发度的唯一解析实现 —— bars_fetch/cyq_fetch 顶层 require 它。 */
  "src/shared/fetch_conc.js",
  /* 请求体 JSON 读取的**唯一实现**（server.js 与 auth_core.js 共用；415/413/400/408 与上限都由 opts 给）。
   * 少它 ⇒ 登录/注册/所有 POST 一律 `MODULE_NOT_FOUND`（服务起不来）。 */
  "src/shared/req_body.js",
  /* 新浪日级资金流的**唯一实现**（URL 参数 / 取数 / 5 分钟缓存）。
   * 少它 ⇒ server.js 与 snapshot_core 都 `MODULE_NOT_FOUND`（服务起不来）；
   * ⚠ 该接口会**忽略 `num`**，参数组合必须走它的 `url()`（见模块头部与 test/test_sina_flow.js）。 */
  "src/shared/sina_flow.js",
  /* 上游限流「止损 + 指数退避」的**唯一实现**（server.js 的 /api/ulist 与 snapshot_core 共用）。
   * 少它 ⇒ 服务起不来；且"连接层失败不重试 / 冷却期零请求"这条纪律会失效 ⇒ 又一次把 IP 喂进封禁。 */
  "src/shared/upstream_backoff.js",
  /* ★ N246：CLI 入参闸门的**唯一实现**（`--help` 退 0、未知标志退 2，都在"做任何事之前"）。
   * 为什么必须随包：`src/server/history_backfill.js`（部署面上要能补跑回填）**顶层** require 它 ⇒
   * 少它这条命令直接 `MODULE_NOT_FOUND`（`close_chain` 的同类闸门是内联的，不在此列）。 */
  "src/shared/cli_flags.js",
  /* ★ B（2026-10-19）：headless 子进程的**凭据环境**唯一实现（从 `<DSH_HOME>/.credentials.yaml` 取
   * `DEEPSEEK_API_KEY`）。必须随包：`tools/news_agent_run.js` 顶层 require 它 ⇒ 少它消息面 agent
   * 在服务器上一跑就 `MODULE_NOT_FOUND`（而它是**无人值守**那条链，没人会当场看见）。 */
  "src/shared/dsh_env.js",
  /* ★ 2026-11-27：仓库根 `.env` 的唯一加载实现。`server.js` / `close_chain.js` / `history_backfill.js` 都 require 它
   *   ⇒ 漏登记 = 服务器上服务起不来（`server.js` 顶层 require 失败）。 */
  "src/shared/env_file.js",
  /* 板块资金流的**第二源**（腾讯板块排行；东财 push2 被限流时兜底）。
   * 少它 ⇒ fetch_sectors 直接 MODULE_NOT_FOUND（收盘链的 sectors 步骤起不来）。 */
  "src/fetch/boards_fallback.js",
  /* ★ A股数据 API（ashareapi，官方 Node SDK）的**唯一对接实现** + 板块**第三源**的解析层。
   *   必须随包：`fetch_sectors.js` **顶层** require 它们 ⇒ 少一个收盘链的 sectors 步骤直接 MODULE_NOT_FOUND。
   *   ⚠ 它们只 require 官方 SDK（**可选依赖**）：生产包里**没有** node_modules ⇒ `available()` 返回 false、
   *     板块链自动只用前两个源（**明确降级**，不是报错）。要让生产真用上第三源，必须让部署面带上
   *     node_modules（或后续按 REST 契约自行取数）—— 这件事**不改这两个文件**。 */
  "src/fetch/ashare_source.js", "src/fetch/boards_ashare.js",
  /* ★ 2026-10-08：`/api/ulist` 降级路径里资金流的**付费第二兜底源**（只补缺口）。
   *   必须随包：`server.js` 会顶层 require 它。 */
  "src/shared/ashare_flow.js",
  /* ★ 2026-10-08：`mktOf`（代码→市场前缀）的**唯一实现**（原 6 处拷贝已漂移，见该文件抬头）。 */
  "src/shared/market_of.js",
  "src/shared/em_urls.js",   /* ★ C3：东财 URL/参数唯一实现 */
  /* ★ 2026-10-08：`/api/ulist` 一行的**唯一**组装实现（腾讯那条路与付费那条路共用）。 */
  "src/shared/ulist_row.js",
  /* ★ 2026-10-08：日线成交量**单位**（股↔手）判定与换算的唯一实现 —— `bars_fetch.js` 顶层 require 它。 */
  "src/shared/vol_unit.js",
  /* ★ 2026-10-08（P1）：付费 `/v1/quote` 批量取数（分块 + 到齐断言 + 单位换算）。 */
  "src/fetch/ashare_quote.js",
  /* ★ 2026-10-08（P5）：付费**补 PE（TTM）**的日频任务（`node src/fetch/ashare_pe.js`）。
   *  ★ 2026-11-14：批取路径拆到 ashare_pe_batch.js（ashare_pe 的文长棘轮），**两件都要进包**。 */
  "src/fetch/ashare_pe.js", "src/fetch/ashare_pe_batch.js",
  /* ★ 2026-10-08（P2）：`/api/ulist` 的付费行情主源（付费打底 + 东财补资金流，默认关）。 */
  "src/server/ulist_paid.js",
  /* ★ 2026-12-20：`/api/ulist` 的 academic-research 统一数据服务主源（ACADEMIC_QUOTE_PRIMARY=1 才开；失败退回既有链路）。 */
  "src/server/academic_quote.js", "src/server/academic_quote_flow.js", "src/server/job_guard.js",
  /* ★ 2026-12-20（第 2 阶段）：`/api/txmin` 的分时主源（academic-research `minute` → 腾讯分时形状；ACADEMIC_MINUTE_PRIMARY=1 才开）。 */
  "src/server/academic_minute.js",
  /* ★ 2026-12-20（第 3 阶段）：`/api/px` 的单股价格K线主源（分钟→minute、日K→quote；ACADEMIC_PX_PRIMARY=1 才开）。 */
  "src/server/academic_px.js",
  /* ★ 2026-12-20（第 4 阶段）：日级资金流 `/api/fflow?klt=101` 与 `/api/sflow` 的 academic-research 主源（ACADEMIC_FLOW_PRIMARY=1 才开）。 */
  "src/server/academic_flow.js", "src/server/academic_flow_minute.js",
  /* ★ 2026-12-20（第 5 阶段）：`/api/kline` 的 academic 主源（日K先落盘本地缓存再计算首收/近30收/close60；ACADEMIC_KLINE_PRIMARY=1 才开）。 */
  "src/server/academic_kline.js",
    "src/server/academic_uskline.js",
    "src/server/academic_futures.js",
    "src/server/academic_fx.js", "src/server/academic_us.js",
  /* ★ 2026-10-08（P3b）：付费行情 → **快照行**（快照那条路仍建在东财上，这是它的付费主源）。 */
  "src/server/snapshot_paid.js",
  /* ★ 2026-10-08：`/api/ulist` 降级实现整块从 `server.js` 搬出（那边卡行数棘轮）。 */
  "src/server/ulist_fallback.js",
  /* ★ 2026-10-08（用户拍板"优先用付费 API"的**前置条件**）：把 A股数据 API 的官方 SDK **随包带上**。
   *   为什么不这么做就是空话：`pack()` 只按清单拷贝、**不含 `node_modules`** ⇒ 部署包里没有 `ashareapi`
   *   ⇒ `ashare_source.available()` 返回 false、第三源/付费端点在生产**永远不生效**（而且不报错）。
   *   ⚠ 只登记**运行时真要的三件**（`main` 指向 `dist/index.cjs`，Node 解析包要看 `package.json`）：
   *     实测三件合计 **32.6KB**、**`dependencies:{}` 零传递依赖** ⇒ 不引入第二层依赖树。
   *   ⚠ 这三条走 BACKEND 而不是 DIRS：`DIRS` 有"缺目录即 problem"的判据（见 audit 第 3 条），
   *     那样**没装 SDK 的机器就再也打不出包**；走 BACKEND 则是"缺文件进 missing 列表"，
   *     语义正确（本包**就该**带它）且 `push()` 会按 `/` 自动建目录。 */
  "node_modules/ashareapi/package.json", "node_modules/ashareapi/dist/index.cjs", "node_modules/ashareapi/dist/index.mjs",
  /* ★ 静态资源的 URL→文件 映射（工程化 P3）：server.js require 它，测试与打包器也用同一份 ——
   *   少它 server.js 起不来，且"白名单条目都有文件"的断言会退化成各自 glob 一遍。 */
  "static_paths.js", "data_root.js",
  /* 给 AI 助手的数据与公式接口（ai_api.js 是唯一实现；ai_export.js 是它的离线导出 CLI）。
   * 为什么必须随包：AI 助手（DeepSeek Harness 等）要在**服务器上**读这份口径与截面，
   * 少一个文件 /api/ai/* 全部 501。ai_signals.js 是今日标记的独立实现（ai_api 长度棘轮贴死 ⇒ 拆出）；
   * ai_picks_layer.js 是短线榜连榜分层的独立实现（2026-10-10，同一条理由从 ai_api 拆出）。 */
  "src/server/ai_api.js", "src/server/ai_export.js", "src/server/ai_signals.js", "src/server/ai_picks_layer.js",
  /* ★ N269：收盘链的**链跑记录**（`close_chain.run()` 写 `<数据根>/chain_last_run.json`，环路读它）——
   * `close_chain.js` 用**内联 require** 引它，闭包扫得到但清单里点名为宜（少它 ⇒ 服务器上链照跑、记录不落盘 ⇒ 环路又只能说"看不到"）。 */
  "src/core/chain_run_log.js",
  /* ★ N298：持仓台账（positions.json）的**唯一实现** —— `server.js` 顶层 require 它。
   * 少它 ⇒ 服务起不来（`/api/positions` 全线 500）；它同时是"读不出来 ≠ 空 + 判不了拒写"这条
   * 止血纪律的落点（损坏先留证 `.corrupt-<ts>`），不能只靠"自动并入闭包"。 */
  "src/server/positions_store.js",
  /* ★ N302：「按账号/整份存的一次性 JSON 台账」的**字节层唯一实现**（读判据 / 损坏留证 /
   *   形状留证 / 原子写 / 写前 .bak / 串行队列 / 拒写）—— `positions_store` 与 `alerts_server`
   *   都 require 它（`server.js` 的 /api/sync 也用它）。少它 ⇒ 服务起不来，且五个台账各自
   *   再抄一遍"读失败当空"的老写法。 */
  "src/server/ledger_file.js",
  /* ★ N302：`/api/sync` 与 `/api/push/*` 两个路由的唯一实现（`server.js` 委派给它）。 */
  "src/server/api_ledgers.js",
  /* ★ N302：告警侧两个台账（`push_subs.json` / `alerts_log.json`）的读写唯一实现。 */
  "src/server/alerts_stores.js",
  "deploy/setup.sh", "deploy/dashboard.service", "deploy/backup.sh",
  /* nginx 部署配置与自检：服务器上直接可用，不用回开发机取 */
  "deploy/nginx-dashboard.conf", "deploy/nginx-dashboard-subpath.conf"
];
/* ② 前端页面与壳 */
const FRONTEND = [
  "public/storage_dashboard.html", "public/mobile.html", "public/auth.html", "public/lhb.html", "public/limitup.html", "public/us.html", "public/news.html", "public/picks.html", "public/auction.html",
  "public/manifest.webmanifest", "public/sw.js",
  /* P2 前端拆分：页面 <style> 外链成的样式表（URL 扁平：/dashboard.css 等，磁盘在 public/css/） */
  "public/css/dashboard.css", "public/css/mobile.css", "public/css/auth.css", "public/css/lhb.css", "public/css/us.css", "public/css/nav.css", "public/css/workbench.css", "public/css/auction.css",
  /* C 阶段拆出的前端脚本（顺序与 HTML 里的 <script src> 一致） */
  "public/js/ui_core.js", "public/js/sectors_panel.js", "public/js/chain_panel.js", "public/js/compare_panel.js", "public/js/backtest_panel.js", "public/js/news_feed_view.js", "public/js/news_filter_parts.js", "public/js/news_filter_view.js", "public/js/news_view.js", "public/js/news_app.js", "public/js/picks_app.js", "public/js/sectors_view.js", "public/js/picks_side_view.js", "public/js/picks_intra_view.js", "public/js/auction_view.js", "public/js/auction_app.js", "public/js/auction_colview.js", "public/js/auction_daban.js", "public/js/auction_watch_api.js", "public/js/auth_app.js", "public/js/mobile_app.js", "public/js/mobile_boot.js", "public/js/dashboard_app.js", "public/js/push_view.js", "public/js/focus_trap.js", "public/js/dashboard_boot.js", "public/js/event_delegate.js", "public/js/auction_spark.js", "public/js/auction_h1h2.js", "public/js/pw_policy.js", "public/js/sort_registry.js", "public/js/market_data.js", "public/js/quote_source.js", "public/js/snapshot_first.js", "public/js/chart_view.js", "public/js/positions_panel.js", "public/js/positions.js", "public/js/signals_data.js", "public/js/signals_panel.js", "public/js/signals_view.js", "public/js/render_table.js", "public/js/lhb_app.js", "public/js/lhb_detail.js", "public/js/limitup_ui.js", "public/js/lhb_spark.js", "public/js/lhb_cross.js", "public/js/lhb_ops.js", "public/js/lhb_youzi.js", "public/js/table_export.js",
  /* 期货看板渲染（自包含：自带挂载/弹窗/刷新） */
  "public/js/futures_view.js",
  /* 选股连榜面板渲染（同上；并给主表名称列提供连榜徽章） */
  "public/js/picks_view.js",
  /* 筹码分布视图（同上：自带样式与懒加载；提供主表「获利盘%」列、个股详情筹码块、链级筹码面板） */
  "public/js/cyq_view.js",
  /* 隔夜美股独立页（自包含：只消费 /api/us + /api/fx + /api/uskline）
   * ★ 2026-11-09 v2：us_core（排序/格式化）、us_chains（A股链评估表 + 行业卡）必须在 us_app 之前加载。 */
  "public/js/us_core.js", "public/js/us_chains.js", "public/js/us_app.js", "public/js/theme_core.js", "public/js/market_clock.js", "public/js/src_panel.js",
  /* 主看板 → 独立页的深链（?preset=&q=）；单独一份，避免主脚本继续变长 */
  "public/js/us_link.js",
  /* 顶部工作台切换器（四页共用；2026-11-07 替代常驻 tabs） */
  "public/js/site_nav.js"
];
/* ③ 说明文档（随包一份，服务器上可直接查）
 * ai_api.md 是**给 AI 助手看的使用说明**（端点、curl 示例、口径与纪律）：AI 在服务器上读它就能上手。 */
const DOCS = ["docs/deploy.md", "docs/ai_api.md",
  /* ★ 2026-11-10：发布清单必须随包 —— `pack_deploy --check` 在服务器上要读它判"解压命令对不对"。
   *   此前它不在 DOCS 里 ⇒ 在 /opt/dashboard 跑 --check 会报"读不到 docs/上线发布清单.md"（判据失效）。 */
  "docs/上线发布清单.md",
  /* 消息面的写入约定 + agent 每日工作流（读周末/盘中新闻 → 结构化写入 → 并列调整名单） */
  "docs/ai_news_agent.md",
  /* 四条选股逻辑的结构审计（2026-09-25）：记分卡 52% 的分压在负 IC 因子上、短线与中线最优口径相反、
   * 短线的真实对手是成本 —— 它是 `_sel_audit.js` 的结论版，随包一份便于在服务器上直接查。 */
  "docs/选股逻辑审计_四条_20260925.md"];
/* ③·B 自检工具：deploy.md 与包内说明都让你在服务器上跑它，所以**必须随包**
 *      （500 行离线套件，零依赖；漏掉它会让"部署后自检"这一步直接失败 —— 实测踩过） */
const TOOLS = ["test/test_dashboard.js", "tools/nginx_lint.js", "tools/nginx_guard_test.js", "tools/nginx_sim_test.js", "tools/nginx_vercheck.js",
  /* ★ 2026-11-10：数据清单的唯一真相源。`pack_deploy --check` 在服务器上会 require 它 ⇒ 必须随包。 */
  "tools/deploy_data.js",
  /* 渲染相关的诊断/基准（B 阶段）。它们需要本机有 Chrome/Edge 并设置 CHROME_PATH，
   * 服务器上没有浏览器时会自动跳过，不影响其它检查。 */
  "test/test_render_diff.js", "tools/perf_render.js", "tools/perf_write.js", "test/test_split_modules.js",
  /* test_dashboard 的拆出用例（2026-11-10）：`test_dashboard` 会 require 它；随包一份，服务器上跑自检不 MODULE_NOT_FOUND。 */
  "test/_deploy_data_cases.js",
  /* 期货看板专项测试（离线 / --server / --browser 三层；解析布局错位是静默错误，必须有回归） */
  "test/test_futures.js",
  /* 选股连榜专项测试（同上三层；连榜语义与前瞻收益验证必须有回归） */
  "test/test_picks.js",
  /* P2 拆分模块的**接线自检**（9 个 core 模块的导出面 / 别名同源 / init 守卫；< 1s，不重算） */
  "test/test_picks_split.js",
  /* 筹码分布专项测试（离线 + --server；算法基准/无前视/数据包/不越界四条主线） */
  "test/test_cyq.js",
  /* AI 接口专项测试（离线 + --server；公式与代码同源 / 端点之间分数一致 / 消息面不许改分） */
  "test/test_ai.js",
  /* 前端拆分辅助工具（拆前体检 + 安全提取）。**留仓工具**，删过两次每次重写，
   * 它承担的边界校验正是"内容丢失"事故的防线，随包一份便于在服务器上继续拆。 */
  "tools/frontend_split.js",
  /* ★ 打包器**自己**也随包：这样服务器解压后能跑 `node tools/pack_deploy.js --check`
   * 复核"该有的文件是不是都到了、上传/解压有没有丢文件"—— 这是"避免打包到服务器丢文件"
   * 的最后一环（此前服务器上没有任何办法做这份完整性校验，只能靠 ls 人工数）。 */
  "tools/pack_deploy.js"];
/* ③ 股票池与静态数据（部署后即可用，不必等抓取）。
 * 工程化 P4：**生成数据在 `data/`**；四个"看着像数据、实为共享逻辑模块"的
 * （quality / alerts_core / signals_core / snapshot_health）仍在项目根，P5 再进 `src/`。 */
const DATA = [
  "data/presets.js", "data/us_data.js", "data/futures_data.js", "src/core/quality.js",
  "data/fin_data.js", "data/h1_data.js", "data/character_data.js",
  "data/daily_bars.js", "data/events_data.js", "src/core/alerts_core.js", "src/core/signals_core.js",
  "src/core/snapshot_health.js", "data/sectors_data.js",
  /* ★ 板块来源文案（腾讯降级源 / ashareapi 第三源的点名）：`snapshot_health.js` 双端加载时要用它，
   *   浏览器侧也 `<script src="boards_src_note.js">` ⇒ 与 snapshot_health 同类，归 DATA（共享逻辑不归 FRONTEND）。 */
  "src/core/boards_src_note.js",
  /* 筹码快照（首屏按需加载的「获利盘%」列数据源）。cyq_trend.js 体积更大且只在
   * 打开筹码面板/个股详情时才用 → 归入 RUNTIME_OPTIONAL，不随包也能在收盘后自动生成。 */
  "data/cyq_data.js"
];
/* ④ 运行时可再生成的包（有则带，缺则服务器首次收盘自动生成 / 手动跑脚本） */
const RUNTIME_OPTIONAL = ["data/history_recent.js", "data/backtest_data.js", "data/picks_data.js", "data/night_data.js", "data/picks_log.json",
  /* 筹码趋势序列（近 21 日获利比例/集中度）与筹码峰直方图（50 桶 × 792 只）：
   * 与 cyq_data.js 同一次运行生成，缺了只是详情里少了走势线与直方图 */
  "data/cyq_trend.js", "data/cyq_hist.js",
  /* 滚动前进协议记录：小文件，缺了界面会提示重跑 --walkforward，不影响其它链路 */
  "data/walkforward.json",
  /* ★ 左侧「低位观察池 + 预挂限价」清单（收盘链 `leftside` 步骤的产物，约 300KB）：
   *   `leftside_core` 读它出面板、`night_core` 的「🌅 左侧预挂单」也同源，缺了界面显示"不可用"
   *   （服务端首次收盘会自动重生成 ⇒ 属"有则带、缺则补"这一类，与 picks_log.json 同性质）。
   *   ⚠ 2026-09-26 系统性审计（`archive/dev-scripts/_audit_data_pack_coverage.js`）抓到它当时
   *   **不在任何清单里** —— 与 `data/futures_bars.js` 同一类静默缺口（数据文件不在 require 闭包里，
   *   漏登记就是包里没有、功能少一块且不报错）。
   * ⚠⚠ **这一数组里的路径必须带 `data/` 前缀**：`picks_log.json` / `walkforward.json` 三条原来是
   *   裸文件名（P4 数据搬进 `data/` 之前的写法）⇒ `push()` 去仓库根找、找不到就**静默跳过**，
   *   于是这三个文件从来没进过部署包（而注释和文档都以为"有则带"）。同批已改成 `data/…`，
   *   并在 audit() 里加了一条 note（见下）专门盯"清单里写了但磁盘上没有"的路径。 */
  "data/leftside_watch.json",
  /* ★ 2026-11-11：补链的「待日线」名单（次新股 <21 根、已入池但数据未就绪的证据）。
   *   有则带、缺则下次收盘自动生成；`test_dashboard` 的覆盖判据与 `pool_guard` 共用这一份。 */
  "data/pool_pending.json",
  /* ★ N350：侧别信号「近 N 日留痕」（`picks` 步产物，约 22KB）—— 它同时是**侧别推送的唯一输入**
   *   （`alerts_side.collect` 读它的最新一行）与 `/api/side-history`（界面「🕒 近 10 日留痕」）的数据源。
   *   缺了不影响其它链路：服务端首次收盘会重生成。 */
  "data/side_recent.json",
  /* ⚠ `data/market_latest.json` **故意不在这里**（它是 h1h2_scan.js 的运行期依赖，服务端自己生成）：
   *   它在 NEVER 里 = 永不带。★ 2026-11-25 修正 01608aa 的误加 —— 那条注释写着"不需进部署包"，
   *   却真把路径加进了 DATA ⇒ 每次真打包都被「包内混入隐私文件」拦下（`--check` 不建包，故一直没暴露）。 */
];
/* ④·B 服务端专用日线长历史（picks/backtest 的回放基础，长度见 bars_fetch.js 的 LONG_C/LONG_V，当前 600+600）。
 * **故意不进 STATIC_ALLOW**：它不该被浏览器拉到 —— 浏览器只用 61/21 的 daily_bars.js。
 * cyq_bars_long.js 同理：筹码逐日长历史（600 天、与 DATES_LONG 按位对齐），只给 picks/backtest 回放用；
 * 浏览器要的筹码数据是 cyq_data.js（快照）与 cyq_trend.js（近 21 日），它们在 DATA / RUNTIME_OPTIONAL 里。 */
const BACKEND_DATA = ["data/daily_bars_long.js", "data/index_bars.js", "data/cyq_bars_long.js",
  /* ★ 期货日线归档（收盘链第 12 步的产物；server.js 读它算期货日线上下文）：
   *   **服务端专用** —— 文件头与 close_chain 的步骤说明都写着"不进 sw.js 壳缓存、不进 STATIC_ALLOW"。
   *   不登记进任何清单时**打包会静默漏掉它**（它不是 require 闭包的一部分：只是一份被 readFileSync 的数据），
   *   部署后期货那一栏少日线上下文且不报错 —— 这正是本文件里"清单驱动"要防的那类静默降级。
   *   与上面三份一样属于"服务器可自行重抓/重生成"，所以 `--slim` 包里同样不带（首次启动跑
   *   `node close_chain.js --only=futuresBars` 或整链即可补齐）。 */
  /* ★ 北向**日频归档**（`sectors` 步骤的产物之二，与 sectors_data.js 同一次运行写出，约 104KB / 2760 天）：
   *   把"只能看 20 天"变成"可回放序列"。⚠ 2026-09-27 实测它**不在任何清单里** —— 与 `leftside_watch.json`
   *   同一类静默缺口（漏登记 = 包里没有它、北向序列在部署机上从零开始且不报错）。
   *   ⚠ 归这里（**服务端专用**）而不是 `DATA`：不该被浏览器拉到（`test_dashboard` 有"北向归档是服务端专用"的断言），
   *   且服务器可自行重生成 ⇒ `--slim` 不带。audit() 另有一条通用门盯"**每个步骤的产物都要在某个清单里**"（见 2c）。 */
  "data/futures_bars.js", "data/north_long.js"];
  /* ★ leftside_watch.json 已移至 RUNTIME_OPTIONAL（第495行）：它需要被浏览器 fetch（auction_app.js），
   *   放在 BACKEND_DATA 会触发"服务端专用数据泄露到 STATIC_ALLOW"的误报。 */
/* ④·C **动态** require（`require(path.join(…))`）—— 静态闭包**看不见**参数不是字符串字面量的调用，
 * 所以"看不见 ⇒ 没人管 ⇒ 静默漏包"。规矩（2026-09-27 起机器守）：每一处都要登记在这里 ——
 *   · `expr` 必须**逐字**出现在该文件里（登记过期 ⇒ 报错，防"文件改了、这里没改"）；
 *   · `target` 必须真的在磁盘上、且**已登记进 BACKEND / FRONTEND / DATA / BACKEND_DATA 之一**；
 *   · 文件里的动态 require 处数与登记条数必须相等 ⇒ **新增一处不登记就直接是 problem**。
 * ⚠ 实测来历：`src/server/leftside_watch.js` 的两处动态 require 在 P5 搬迁时漏改（`__dirname` 指向
 *   `src/server/`），静态检查与打包闭包都看不见 ⇒ 那个 CLI 自搬迁起一直是 `MODULE_NOT_FOUND`。
 *   已改成静态相对路径（两道门都看得见），所以这里现在只剩下面两条。 */
const DYNAMIC_REQUIRES = [
  /* 一、生成数据文件的**动态装载**（路径由数据根拼出；目标文件都在 DATA / BACKEND_DATA 清单里）。
   * ★ 2026-10-02：告警那条日线装载（原两行 `require(P("daily_bars.js"))`）随上下文拆分搬到了
   *   `alerts_context.js`，并改成 `FR.freshRequire(barsFile)` —— 路径由变量拼出，静态闭包与
   *   "裸 require" 守卫都看不见它 ⇒ 这里按动态装载登记（目标仍是 `data/daily_bars.js`）。 */
  { file: "src/server/alerts_context.js", expr: 'FR.freshRequire(barsFile)', target: "data/daily_bars.js", why: "告警读当日短日线（DAILY_BARS）与 BARS_META.last —— 必须新鲜读取，见该文件抬头" },
  { file: "src/fetch/character_fetch.js", expr: "require(outPath)", target: "data/character_data.js", why: "写完自己读回来做增量" },
  { file: "src/fetch/index_fetch.js", expr: "require(outPath)", target: "data/index_bars.js", why: "同上（指数日线）" },
  { file: "src/fetch/sentiment_archive.js", expr: 'require(path.join(path.resolve(dir || DIR), "index_bars.js"))', target: "data/index_bars.js", why: "存档时算大盘基准" },
  { file: "src/fetch/sectors_archive.js", expr: 'FR.freshRequire(path.join(DATA, "sectors_data.js"))', target: "data/sectors_data.js", why: "板块逐日存档：把收盘链刚生成的板块快照读回来定快照（★ 2026-10-11 补登记；★ 2026-10-12 改走 FR.freshRequire —— 它是收盘链产物，裸 require 会被 test_freshness_guard 判红）" },
  { file: "src/server/lhb_history.js", expr: 'require(path.join(DATA, "news", d8 + ".json"))', target: null, why: "读 data/news/YYYYMMDD.json 逐日消息面存档（NEWS_DIR 目录整体打包、无单文件 target）—— sentCells 情绪格聚合用" },
  /* 二、`target: null` = 无固定目标模块，另有兜底：
   *   · `close_chain.js` 的目标由 `STEPS[].module` 决定 ⇒ 由下面的 **STEPS 覆盖检查**逐个核对（13 步）；
   *   · `fresh_require.js` 是"新鲜读取器"的**本体**（`p` 由调用方给，见 AGENTS §5）；
   *   · 三处 `require(path.resolve(process.env.…))` 是**离线测试注入钩子**，只在显式设 env 时生效。 */
  { file: "src/server/close_chain.js", expr: "require(resolveStepModule(st.module))", target: null, why: "收盘链 13 步的模块表" },
  { file: "src/shared/fresh_require.js", expr: "const mod = require(p)", target: null, why: "freshRequire 本体" },
  { file: "src/core/cross_core.js", expr: "require(path.resolve(process.env.CROSS_US_FETCH))", target: null, why: "离线测试注入" },
  { file: "src/core/cross_core.js", expr: "require(path.resolve(process.env.CROSS_FUT_FETCH))", target: null, why: "离线测试注入" },
  /* ★ A股数据 API 官方 SDK 的**可选**装载：`require.resolve(name, {paths:[仓库根]})` 解析的是
   *   `node_modules/ashareapi`（**第三方包，不是本仓文件**）⇒ 这里**必然**没有固定 target。
   *   `try/catch` 兜住"没装"这一正常态（见 `ashare_source.js` 抬头：装了就用、没装就明确降级）。
   *   ⚠ 部署包**不含** node_modules ⇒ 生产上这条通道默认关闭、板块链照走前两个源；要让生产真启用，
   *     必须让部署面带上 node_modules（改的是部署，不是这个文件）。 */
  { file: "src/fetch/ashare_source.js", expr: 'require.resolve(SDK_NAME, { paths: [path.join(__dirname, "..", "..")] })', target: null, why: "可选依赖：官方 SDK 只在装了 node_modules 的机器上生效（无固定仓库内目标）" },
  /* 三、`tools/news_agent.js`（★ 目标 2 的 agent 交接带）：它用 `path.join(ROOT, …)` 拼路径，
   *   静态闭包同样看不见 —— 四处逐个登记，免得"服务器上 agent 一跑就 MODULE_NOT_FOUND"。 */
  { file: "tools/news_agent.js", expr: 'require(path.join(ROOT, "data_root.js"))', target: "data_root.js", why: "数据根（`DATA`）—— 与 server.js 同一份真相源" },
  { file: "tools/news_agent.js", expr: 'require(path.join(ROOT, "src", "fetch", "news_feed.js"))', target: "src/fetch/news_feed.js", why: "读当日全量快照（待分析清单的原文来源，唯一实现）" },
  { file: "tools/news_agent.js", expr: 'require(path.join(ROOT, "src", "server", "ai_api.js"))', target: "src/server/ai_api.js", why: "读消息面 + 写入的唯一实现（`loadNews`）" },
  /* 四、`tools/news_agent_run.js`（把"那一批"交给 `dsh headless`，并留证）：同样用 `path.join(ROOT, …)` 拼路径 */
  { file: "tools/news_agent_run.js", expr: 'require(path.join(ROOT, "data_root.js"))', target: "data_root.js", why: "数据根（`DATA`）—— 与 server.js 同一份真相源" },
  { file: "tools/news_agent_run.js", expr: 'require(path.join(ROOT, "src", "fetch", "news_feed.js"))', target: "src/fetch/news_feed.js", why: "取队列/快照的条数（留证要用）" },
  { file: "tools/news_agent_run.js", expr: 'require(path.join(ROOT, "tools", "news_agent.js"))', target: "tools/news_agent.js", why: "生成任务文本 + 读队列（唯一实现）" },
  { file: "tools/news_agent_run.js", expr: 'require(path.join(ROOT, "src", "server", "ai_api.js"))', target: "src/server/ai_api.js", why: "数「消息面推回了几条」（留证）" },
  { file: "tools/news_agent_run.js", expr: 'require(path.join(ROOT, "src", "shared", "dsh_env.js"))', target: "src/shared/dsh_env.js", why: "★ B：headless 子进程的凭据环境（从 `<DSH_HOME>/.credentials.yaml` 取 DEEPSEEK_API_KEY；漏登记 = 服务器上 agent 一跑就 MODULE_NOT_FOUND）" },
  /* 五、`src/server/boot_timers.js`（★ 2026-10-02 从 server.js **纯搬家**出来的启动装配：8 条独立计时器 +
   *   收盘链接线）：正文一字不改 ⇒ 它的 require 全是 `ROOT + "/…"` 形式的**动态 require**，逐个登记
   *   （漏一个 = 部署包静默少模块，服务起得来但那条节拍永远不跑）。 */
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/data_root.js")', target: "data_root.js", why: "数据根（`DATA`）—— 与 server.js 同一份真相源" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/snapshot_core.js")', target: "src/server/snapshot_core.js", why: "行情快照定时器" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/close_chain.js")', target: "src/server/close_chain.js", why: "收盘链（快照后 / 启动补算两种触发）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/core/picks_core.js")', target: "src/core/picks_core.js", why: "就绪日志里的 `CFG.top`" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/core/night_core.js")', target: "src/core/night_core.js", why: "22:00 后生成 + 06:00–09:15 早窗重算明日作战单" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/fetch/cross_archive.js")', target: "src/fetch/cross_archive.js", why: "隔夜跨市场逐日存档" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/fetch/us_fetch.js")', target: "src/fetch/us_fetch.js", why: "夜间的美股抓取器（注入进 night_core）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/fetch/futures_fetch.js")', target: "src/fetch/futures_fetch.js", why: "夜间的期货抓取器（注入进 night_core）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/fetch/news_scan.js")', target: "src/fetch/news_scan.js", why: "21:30 后消息面候选清单" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/fetch/news_archive.js")', target: "src/fetch/news_archive.js", why: "23:00 后冻结当天消息面" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/alerts_server.js")', target: "src/server/alerts_server.js", why: "消息面抓取节拍（startNewsFeed）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/alerts_server.js")', target: "src/server/alerts_server.js", why: "期货/夜盘告警节拍（startFuturesAlerts）—— 与上一条**逐字相同**，但文件里确实是两处，按处数登记" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/news_agent_night.js")', target: "src/server/news_agent_night.js", why: "22:00 后的消息面待分析队列" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/intraday_marks.js")', target: "src/server/intraday_marks.js", why: "交易日盘中八槽的口径标记（四块：短线/中线/左侧/右侧）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/auction_marks.js")', target: "src/server/auction_marks.js", why: "候选级竞价轨迹（交易日 ≥09:26 一次，pro /v1/auction；★ 2026-11-17）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/chain_late.js")', target: "src/server/chain_late.js", why: "交易日 21:00–21:40 的盘后晚窗补跑（events/sectors/sentiment）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/news_push_day.js")', target: "src/server/news_push_day.js", why: "白天 11:35 / 15:10 把已分析的消息面推到生产" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/h1h2_scan.js")', target: "src/server/h1h2_scan.js", why: "H1/H2 购买提示定时扫描（14:50+16:00；★ aa7ff21 新增，漏登记）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/server/youzi_sync.js")', target: "src/server/youzi_sync.js", why: "游资名单定时同步（GitHub API → data/youzi/seats.json 覆盖档；★ 2026-12-03）" },
  { file: "src/server/boot_timers.js", expr: 'require(ROOT + "/src/shared/trading_days.js")', target: "src/shared/trading_days.js", why: "H1/H2 定时扫描的交易日闸（★ 2026-11-28：休市日不扫，避免用上一交易日快照重写 gen / 重复推 webhook）" },
  /* ★ h1h2_scan.js 内部的 5 处数据装载（2026-11-25 起**全部**走 FR.freshRequire）：打包器正则 /require\(/
   *   不匹配 freshRequire（大小写不同），下面两条只为**留痕**（target 必须仍进包：见 DATA / RUNTIME_OPTIONAL）。 */
  { file: "src/server/h1h2_scan.js", expr: 'FR.freshRequire(path.join(DATA, "leftside_watch.json"))', target: "data/leftside_watch.json", why: "左侧观察池（候选集来源）" },
  { file: "src/server/h1h2_scan.js", expr: 'FR.freshRequire(path.join(DATA, "market_latest.json"))', target: null, why: "实时行情快照 —— ⚠ **永不进包**（它在 NEVER/隐私名单里，服务端每次快照自己生成）⇒ target 故意为 null，与 data/news/ 那条同理" },
  /* ★ h1h2_scan.js 的 daily_bars / daily_bars_long 已改走 FR.freshRequire（防长驻服务缓存旧数据），
   *   打包器正则 /require\(/ 不匹配 freshRequire（大小写不同），不需在 DYNAMIC_REQUIRES 登记。
   *   fresh_require.js 本体已在 BACKEND（第310行）；目标数据文件在 DATA/BACKEND_DATA/RUNTIME_OPTIONAL。 */
  /* alerts_delivery.js 是静态 require("./…")，已被闭包扫描自动捕获，不需在 DYNAMIC_REQUIRES 登记 */
];
/* ⑤ 目录 */
const DIRS = ["public/icons"];
/* ⑥ 历史存档（股性/多日对比/回测的基础；带上是建议）。工程化 P4：四个存档目录都进了 data/ */
const HISTORY_DIR = "data/history";
/* ⑥·B 情绪面逐日存档（积累可回放样本用；同样只带 YYYYMMDD.json，不带 .bak） */
const SENTIMENT_DIR = "data/sentiment";
/* ⑥·C 隔夜跨市场逐日存档（美股+期货，积累可回放样本用；只带 YYYYMMDD.json） */
const CROSS_DIR = "data/cross";
/* ⑥·D 消息面逐日存档（ai_news.json 的消息面，积累可回放样本用；只带 YYYYMMDD.json） */
const NEWS_DIR = "data/news";
/* ⑦ 明确不带（含隐私或与部署无关）
 * ⚠ 这里的另一层作用：`pack()` 末尾会**回读 zip 再核一遍**"包内不得出现 NEVER 里的任何名字" ——
 *   所以凡是"机器相关/研究产物/运行期失败标记"，即使当下没被任何清单收录，也应当登记进来：
 *   它既是文档（写清"为什么这东西不进包"），也是防"以后有人误加进 DATA/BACKEND"的安全网。 */
const NEVER = ["users.json", "sessions.json", "positions.json", "memo.json", "alerts_log.json", "push_subs.json",
  "vapid_keys.json", "market_latest.json", "market_prev.json", "market_snapshot_error.json",
  "snapshot_fail.txt", "fetch_fail.txt", "bars_fail.txt", "history_backfill_fail.txt",
  /* 抓取/回填的**失败标记**（与上面四个同性质：机器状态，服务器自己会重写） */
  "cyq_fail.txt", "history_flowgap_fail.txt",
  /* nginx 自检状态（`tools/nginx_status.js` 输出的机器状态；2026-09-26 起写到
   * `archive/dev-out/nginx_status.json` —— 归档区本来就不进包，这两条是防御性登记：
   * 防"哪天有人把它写回根目录/被别的清单误收"）。 */
  ".nginx_conf_status.json", "nginx_status.json",
  /* 研究/开发期产物：它们**不是**生产链路的输入（逐条核过引用点）——
   *   flows_long.js      7.9MB 资金流长历史：生产模块里只在台账**说明文字**里被提到，真正的读取方是
   *                      `tools/dev/_lead_timing.js`（研究脚本）与 `test/test_ai.js`（注释口径断言）；
   *   character_60/120.js  `character_fetch.js --days N --out` 的多窗口对比产物（对比完即可删）；
   *   fin_data_add.js    `fetch_fin.js` 的**预览**输出（0 字节时表示还没跑过 / 已合并）；
   *   lead_timing.json   `_lead_timing.js` 的研究结论快照（docs/deploy.md 明写"删掉不影响看板任何功能"）。
   * 注意：登记进 NEVER **只影响打包**，本机文件一个都不删（`test_ai.js` 仍会就地读 flows_long.js）。 */
  "flows_long.js", "character_60.js", "character_120.js", "fin_data_add.js", "lead_timing.json",
  /* AI 那一层：消息面叠加层与离线单文件包都是**本机运行时产物**（各自环境里现生成），
   * 不进部署包 —— ai_news.json 还含使用者自己写的判断，属于机器相关数据。
   * news_pending.json 是 news_scan.js 的候选清单（机器产物，运行时现生成），同样不进包。
   * ★ news_pending_agent.json 是**夜间 22:00 那一轮的待分析队列**（`news_agent_night.js` 写，
   *   给 agent 读）—— 也是运行期产物：按当天快照现生成，不同机器的池子不同 ⇒ 不进包。 */
  "ai_news.json", "ai_bundle.json", "news_pending.json", "news_pending_agent.json",
  /* ★ 夜间队列还要有**台账**：`news_agent_state.json` 记 agent push 过几次（`tools/news_agent.js` 写），
   * `news_agent_runs.json` 记"自动跑"每次的提示词/退出码/前后条数（`news_agent_run.js` 写），
   * `news_agent_cmd.txt` 是那台机器自己的开关命令（都可能带机器相关路径 ⇒ 都不进包）。 */
  "news_agent_state.json", "news_agent_runs.json", "news_agent_cmd.txt"];

/* ★ 2026-10-08：这句原先写"零 npm 依赖"—— **本包已带上 `node_modules/ashareapi`**（付费 A股数据 API 的
 *   官方 SDK，可选但随包）⇒ 那句话失实。改成说清"**其余代码**零依赖"，免得读的人以为包里没有 `node_modules`。 */
const NODE_MODULES_HINT = "依赖：本仓代码零 npm 依赖（只用 Node 内置 http/https/crypto/zlib/fs/vm/path）；**另随包带 `node_modules/ashareapi`**（三件 32.6KB，零传递依赖，可选数据源 SDK，缺了只降级不报错）";

/* ---------- 完整性校验 ---------- */
function audit() {
  const problems = [], notes = [];
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");

  /* 1. STATIC_ALLOW ↔ 前端脚本/样式标签 双向核对
   *   ★ P2：页面 `<style>` 已外链成 `public/css/*.css`（`<link rel="stylesheet" href="x.css">`）——
   *   只扫 `<script src>` 会把这些 CSS 判成"白名单里存在但前端未引用"（假提示）；
   *   样式漏登记却会**静默无样式**（页面能开、布局全乱），所以两个方向都要扫。 */
  const allowBlock = (srv.match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "";
  const allow = [...allowBlock.matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const tags = [];
  ["storage_dashboard.html", "mobile.html", "auth.html", "news.html", "picks.html"].forEach(h => {
    const t = fs.readFileSync(SP.resolveStatic(h), "utf8");
    /* ★ 2026-11-09：新页把脚本写成绝对 URL（`/news_view.js`，与 /us /lhb 同风格），而白名单/壳清单
     *   登记的是 **扁平 URL 名**（`news_view.js`）⇒ 扫描时先去掉前导 `/`，否则会误报"会 404"。 */
    const norm = u => String(u || "").replace(/^\/+/, "");
    [...t.matchAll(/<script src="([^"]+)"/g)].forEach(m => { const u = norm(m[1]); if (tags.indexOf(u) < 0) tags.push(u); });
    [...t.matchAll(/\.src\s*=\s*"([A-Za-z0-9_.-]+\.js)/g)].forEach(m => { if (tags.indexOf(m[1]) < 0) tags.push(m[1]); });
    [...t.matchAll(/<link[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["']/g)].forEach(m => { const u = norm(m[1]); if (tags.indexOf(u) < 0) tags.push(u); });
  });
  const notAllowed = tags.filter(t => allow.indexOf(t) < 0);
  if (notAllowed.length) problems.push("前端引用了但不在 STATIC_ALLOW（会 404）：" + notAllowed.join(", "));
  /* ★ 工程化 P4：清单里现在是**磁盘路径**（`data/xxx.js`），而 STATIC_ALLOW / 标签是 **URL 名**（扁平）。
   *   两边必须按 basename 比，否则这两条安全校验会"看起来通过、实际失效"。 */
  const base = f => f.split("/").pop();
  const runtimeNames = RUNTIME_OPTIONAL.map(base);
  /* ★ 2026-10-04：去掉了 `a !== "favicon.ico"` 这条例外 —— 那个条目是**遗留的**（磁盘上根本没这个文件，
   *   也没有页面引用它），而浏览器每次加载都会请求 `/favicon.ico` ⇒ 白 404。现在三个页面都挂了
   *   `<link rel="icon" href="…/icon-192.png">`，`STATIC_ALLOW` 里那条也删了（见 roadmap §六百二十八）。 */
  const notUsed = allow.filter(a => a.indexOf(".html") < 0 && tags.indexOf(a) < 0 && runtimeNames.indexOf(a) < 0);
  if (notUsed.length) notes.push("STATIC_ALLOW 里存在但前端未引用（可能是懒加载或历史遗留）：" + notUsed.join(", "));

  /* 1b. 服务端专用数据**不得**进入 STATIC_ALLOW —— 进了就等于把长历史/指数原始序列
   *     暴露给浏览器（daily_bars_long.js 5MB、index_bars.js 64KB）。
   *     这条以前靠人记，现在是清单驱动的硬校验。 */
  const leaked = BACKEND_DATA.map(base).filter(f => allow.indexOf(f) >= 0);
  if (leaked.length) problems.push("服务端专用数据出现在 STATIC_ALLOW（会被浏览器拉到）：" + leaked.join(", "));
  /* ★ 同一条纪律的另一半（2026-09-27）：**前端清单**里也不许有服务端专用数据 ——
   *   以前只查 STATIC_ALLOW，于是"登记进 BACKEND_DATA 却同时被写进 FRONTEND"这条能溜过去。 */
  const leakedFe = BACKEND_DATA.filter(f => FRONTEND.indexOf(f) >= 0);
  if (leakedFe.length) problems.push("服务端专用数据出现在 FRONTEND 清单（会被前端拉取）：" + leakedFe.join(", "));

  /* 2. 后端 require("../x") 依赖闭包 */
  const need = new Set();
  const scan = f => {
    let t; try { t = fs.readFileSync(path.join(DIR, f), "utf8"); } catch (e) { return; }
    /* ⚠ 必须同时认 `./` 与 `../`（2026-09-27 修）：**这条正则曾经只认 `./`** ——
     * 于是所有**跨目录**依赖（`require("../shared/x.js")`）连同它们的下游全部隐形：
     * 闭环数字（"后端依赖闭包 N 个模块"）偏小、自动并入也带不上它们 ⇒ 部署包里**静默缺文件**。
     * 实测后果：`src/shared/trading_days.js` 一直在包外，而它的消费方 `intraday_repair.js`
     * 是顶层 `require` ⇒ 服务器上 `node src/server/history_backfill.js --flow-gap` 直接 MODULE_NOT_FOUND。
     * 负向用例：把这一行改回 `\.\/` ⇒ `test/test_dashboard.js` 的跨目录闭包断言变红。 */
    [...t.matchAll(/require\("(\.{1,2}\/[A-Za-z0-9_./-]+)"\)/g)].forEach(m => {
      /* ★ 工程化 P5：模块进了 src/ —— 相对 require 要**相对本文件**解析，不能再当成根目录文件名 */
      const dep = path.posix.join(path.posix.dirname(f), m[1]);
      if (!need.has(dep)) { need.add(dep); scan(dep); }
    });
  };
  BACKEND.forEach(scan);
  const missDep = [...need].filter(f => !fs.existsSync(path.join(DIR, f)));
  if (missDep.length) problems.push("后端 require 的模块在磁盘上不存在：" + missDep.join(", "));
  /* ★ 漏登记不再是"打包会漏文件"，而是**提示**：pack() 会把闭包里未登记的模块自动并进来。
   *   原来这条是 problem（拦住打包）—— 拦是拦住了，但每次都要人手改数组；
   *   现在改成"机器保证不漏 + 提示去登记"，维护成本从"记得改"变成"看到提示再补"。 */
  const notPacked = [...need].filter(f => BACKEND.indexOf(f) < 0 && FRONTEND.indexOf(f) < 0 && DATA.indexOf(f) < 0);
  if (notPacked.length) notes.push("后端依赖但未登记进 BACKEND（**已自动并入本次打包**，建议补登记）：" + notPacked.join(", "));

  /* 2b. ★ 静态闭包只认**字符串字面量**的 `require("./x")` / `require("../x")`，两类东西它看不见：
   *   ① 后端之外的文件（FRONTEND / DATA）—— 一并扫，代价为零；
   *   ② **动态** `require(path.join(…))` —— 解析不了，所以必须逐个登记（见 DYNAMIC_REQUIRES）。 */
  [...FRONTEND, ...DATA].filter(f => /\.js$/.test(f)).forEach(scan);
  const runtime = [...new Set([...BACKEND, ...need, ...FRONTEND, ...DATA])].filter(f => /\.js$/.test(f));
  const dynReg = {};
  DYNAMIC_REQUIRES.forEach(d => { dynReg[d.file] = (dynReg[d.file] || 0) + 1; });
  const dynFound = {}, dynBad = [], textOf = {};
  const srcOf = f => { if (textOf[f] == null) { try { textOf[f] = fs.readFileSync(path.join(DIR, f), "utf8"); } catch (e) { textOf[f] = ""; } } return textOf[f]; };
  runtime.forEach(f => {
    srcOf(f).split("\n").forEach(line => {
      const s = line.trim();
      /* 整行注释不算：本仓注释里大量出现动态 require 的写法说明（`close_chain.js` 就有一处）。
       * ⚠ 首字符排除**反斜杠**：错误文案里的 `require(\"./x.js\")` 转义引号不是真的 require（实测 3 处）。 */
      if (s.indexOf("*") === 0 || s.indexOf("//") === 0 || s.indexOf("/*") === 0) return;
      if (/require\(\s*[^"'\s\\]/.test(line)) dynFound[f] = (dynFound[f] || 0) + 1;
    });
  });
  Object.keys(dynFound).forEach(f => { if (dynFound[f] !== (dynReg[f] || 0)) dynBad.push(f + " 里有 " + dynFound[f] + " 处动态 require，登记了 " + (dynReg[f] || 0) + " 处"); });
  DYNAMIC_REQUIRES.forEach(d => {
    if (srcOf(d.file).indexOf(d.expr) < 0) dynBad.push(d.file + " 的登记已过期（文件里找不到 " + d.expr.slice(0, 48) + "）");
    else if (d.target && !fs.existsSync(path.join(DIR, d.target))) dynBad.push(d.file + " → " + d.target + " 在磁盘上不存在");
    else if (d.target && BACKEND.concat(FRONTEND, DATA, BACKEND_DATA, RUNTIME_OPTIONAL).indexOf(d.target) < 0) dynBad.push(d.file + " → " + d.target + " 未登记进 BACKEND/FRONTEND/DATA/RUNTIME_OPTIONAL");
  });
  /* close_chain 的步骤模块是**动态** require 的（`STEPS[].module` 相对 src/server/）⇒ 逐个核对在包里 */
  try {
    require(path.join(DIR, "src", "server", "close_chain.js")).STEPS.forEach(st => {
      const p = path.posix.join("src/server", st.module);
      if (BACKEND.indexOf(p) < 0) dynBad.push("close_chain 步骤 " + st.key + " 的模块未登记进 BACKEND：" + p);
    });
  } catch (e) { dynBad.push("读不到 close_chain.STEPS：" + e.message); }
  if (dynBad.length) problems.push("动态 require 不在静态闭包里（自 2026-09-27 起必须登记，否则静默漏包）：" + dynBad.join("；"));

  /* 2c. ★ 收盘链**每一步的产物**都必须在某个清单里（2026-09-27）：产物不在清单里 = 部署包里没有它，
   *   而它既不在 require 闭包里、也没人读 notes ⇒ **静默少一块**（北向序列、左侧清单都栽过）。
   *   三类放行：① 文件类清单（BACKEND/FRONTEND/DATA/BACKEND_DATA/RUNTIME_OPTIONAL）；
   *   ② 目录型产物（sentiment/ 这类由 *_DIR 常量整体打包）；③ 显式豁免，且必须写清理由。 */
  const PRODUCT_EXEMPT = { "data/alerts_log.json": "告警台账含推送记录，属 NEVER（隐私/运行期），故意不上传" };
  const PROD_DIRS = DIRS.concat([HISTORY_DIR, SENTIMENT_DIR, CROSS_DIR, NEWS_DIR],
    DT.SHIP_DIRS.map(d => "data/" + d.dir));
  const prodList = BACKEND.concat(FRONTEND, DATA, BACKEND_DATA, RUNTIME_OPTIONAL,
    DT.SHIP_FILES.map(f => "data/" + f));
  const prodBad = [];
  try {
    require(path.join(DIR, "src", "server", "close_chain.js")).STEPS.forEach(st => {
      (st.products || []).forEach(pr => {
        const rel = "data/" + pr;
        if (prodList.indexOf(rel) >= 0 || PROD_DIRS.indexOf(rel) >= 0 || PRODUCT_EXEMPT[rel]) return;
        prodBad.push(st.key + " → " + rel);
      });
    });
  } catch (e) { prodBad.push("读不到 close_chain.STEPS：" + e.message); }
  if (prodBad.length) problems.push("收盘链产物未登记进任何打包清单（部署包里会缺这块且不报错）⇒ 登记进 RUNTIME_OPTIONAL，或写进 PRODUCT_EXEMPT 并说明理由：" + prodBad.join("；"));

  /* 2d. ★ 数据清单自检（唯一真相源 tools/deploy_data.js）：数据缺失只出 note（三态夹具稳定），
   *     清单冲突（同一个名字既带又不带）才是 problem。严格的新鲜度门在 scripts/deploy.js。 */
  const da = DT.audit(DROOT);
  da.problems.forEach(p => problems.push(p));
  da.notes.forEach(n => notes.push(n));
  notes.push("本地数据清单：" + (WITH_DATA ? "随包 " + da.files + " 个 / " + (da.bytes / 1048576).toFixed(1) + " MB" : "**未带**（--code-only）") +
    "；HOLD " + da.held + " 项（账号/用户态/运行期/研究，不进 zip）");

  /* 3. 清单里的文件是否都在 */
  const missing = [...BACKEND, ...FRONTEND, ...DATA, ...BACKEND_DATA, ...DOCS, ...TOOLS].filter(f => !fs.existsSync(path.join(DIR, f)));
  if (missing.length) problems.push("打包清单里缺失的文件：" + missing.join(", "));
  DIRS.forEach(d => { if (!fs.existsSync(path.join(DIR, d))) problems.push("缺少目录：" + d); });
  if (!fs.existsSync(path.join(DIR, HISTORY_DIR))) notes.push("没有 " + HISTORY_DIR + "/（部署后股性/多日对比要等几天积累）");
  /* 3b. ★ RUNTIME_OPTIONAL 不能按上面那样当 problem 判（它本来就是"有则带、缺则服务器重生成"），
   *     但**路径写错**和"还没生成"在现象上一样（都进不了包）—— 2026-09-26 实测踩过：
   *     其中三条是 P4 之前的裸文件名（`picks_log.json` / `walkforward.json` / 新加的 `leftside_watch.json`），
   *     `push()` 去仓库根找不到就静默跳过 ⇒ **这三个文件从来没进过部署包**，而注释写着"有则带"。
   *     所以这里对"清单里写了、磁盘上（按写下的相对路径）没有"的条目出 note，并把数据根的真实位置点出来。 */
  const roMissing = RUNTIME_OPTIONAL.filter(f => !fs.existsSync(path.join(DIR, f)));
  if (roMissing.length) notes.push("RUNTIME_OPTIONAL 里这些路径当前不存在（本机还没生成属正常；" +
    "但若**数据在 data/ 而写成了裸文件名**，它会永远静默不进包）：" + roMissing.join(", "));

  /* 4. 隐私文件必须在 NEVER 里 */
  const risky = ["users.json", "sessions.json", "positions.json", "memo.json", "vapid_keys.json"].filter(f => NEVER.indexOf(f) < 0);
  if (risky.length) problems.push("隐私文件未被排除：" + risky.join(", "));

  /* 5. ★★ 解压命令（2026-11-10 改为**标记驱动**）
   *    政策变了：默认 `--with-data` 把**本地业务数据**打进包，解压时**必须整包解**（不要 `-x 'data/*'`），
   *    因为它带的正是本地最新数据。`--code-only` 保留旧行为（排除 data/ + 单独解 3 个入版本文件）。
   *    两种命令在 docs/上线发布清单.md 里各带一个标记：`# [with-data]` / `# [code-only]`。
   *    ⚠ 2026-10-04 的事故仍然要记：当时的包带 data/ 却用不带 -x 的 unzip ⇒ 生产账本被开发机副本覆盖。
   *      现在的防线不是"永远排除 data"，而是**发布前置的数据新鲜度门**（scripts/deploy.js）——
   *      本地 picks/日线/快照不同日就直接拒绝打包。
   *    ⚠ 用标记而不是"看第一行 unzip"：清单里同时保留回退命令时，不能靠出现顺序猜哪条是主命令。 */
  let docTxt = "";
  try { docTxt = fs.readFileSync(path.join(DIR, "docs", "上线发布清单.md"), "utf8"); }
  catch (e) { problems.push("读不到 docs/上线发布清单.md：" + e.message + "（解压命令的判据失效，不许静默放行）"); }
  if (docTxt) {
    const lines = docTxt.split(/\r?\n/).filter(l => l.trim().indexOf("#") !== 0);
    const pick = (mark) => lines.filter(l => l.indexOf(mark) >= 0 && /unzip\b/.test(l) && /dashboard-deploy/.test(l));
    if (WITH_DATA) {
      const w = pick("[with-data]");
      if (!w.length) problems.push("docs/上线发布清单.md 缺少 `# [with-data]` 的整包解压命令（--with-data 是默认模式，主命令必须标出来）");
      w.forEach(l => {
        if (/-x\s+['"]?data\/\*/.test(l)) problems.push("[with-data] 解压命令带 `-x 'data/*'` ⇒ 本地数据到不了生产（这条命令是 --code-only 才用的）：\n      " + l.trim());
        const incl = (l.match(/['"]data\/[^'"]+['"]/g) || []).map(x => x.replace(/['"]/g, ""));
        if (incl.length) problems.push("[with-data] 解压命令里列了 data/ 文件（整包解不需要、也容易漏）：" + incl.join(", "));
      });
      if (w.length) notes.push("解压命令 [with-data]：整包解压（本地业务数据权威；不含 users/memo/ai_news 等用户态数据）");
    } else {
      const c = pick("[code-only]");
      const excl = c.filter(l => /-x\s+['"]?data\/\*/.test(l));
      const incl = c.filter(l => !/-x\s+['"]?data\/\*/.test(l) && /['"]data\/[^'"]+['"]/.test(l));
      if (!excl.length) problems.push("docs/上线发布清单.md 缺少 `[code-only]` 的 `-x 'data/*'` 命令（排除 data/）");
      if (!incl.length) problems.push("docs/上线发布清单.md 缺少 `[code-only]` 的「单独解入版本 data/ 文件」命令");
      ["data/presets.js", "data/us_data.js", "data/futures_data.js"].forEach(f => {
        if (!incl.some(l => l.indexOf(f) >= 0)) problems.push("[code-only] 单独解包命令缺少入版本文件 " + f);
      });
      if (excl.length && incl.length) notes.push("解压命令 [code-only]：先 `-x 'data/*'` 解其余、再单独解 3 个入版本 data/ 文件");
    }
  }

  return { problems, notes, tags, allow, need: [...need] };
}
/* ---------- 极简 ZIP 写入器（store/deflate 均可读，UTF-8 文件名） ----------
 * 为什么不用 tar/Compress-Archive：实测 Windows 自带 bsdtar 打出的这个包
 * 用 tar -tf 回读会报 "ZIP decompression failed (-5)"（包是坏的，解压可能失败）。
 * 这里直接按 ZIP 规范写，能自己回读校验，也就能在打包阶段发现问题。 */
const zlib = require("zlib");
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0 ^ (-1);
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ crcTable[(c ^ buf[i]) & 0xFF];
  return (c ^ (-1)) >>> 0;
}
function zipWrite(outPath, entries) {
  const chunks = [], central = [];
  let offset = 0;
  const dosTime = (() => { const d = new Date(); return { t: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), d: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; })();
  entries.forEach(e => {
    const name = Buffer.from(e.name, "utf8");
    const raw = fs.readFileSync(e.file);
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length < raw.length;
    const data = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);          // version needed
    lh.writeUInt16LE(0x0800, 6);      // flags: UTF-8 文件名
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime.t, 10);
    lh.writeUInt16LE(dosTime.d, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    chunks.push(lh, name, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(dosTime.t, 12);
    ch.writeUInt16LE(dosTime.d, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + data.length;
  });
  const cdStart = offset;
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdStart, 16);
  fs.writeFileSync(outPath, Buffer.concat([Buffer.concat(chunks), cd, eocd]));
  return { count: entries.length, bytes: fs.statSync(outPath).size };
}
/* 回读校验：解析中央目录，逐条核对大小与 CRC（打包阶段就把坏包挡掉） */
function zipVerify(p) {
  const b = fs.readFileSync(p);
  let eocd = -1;
  for (let i = b.length - 22; i >= 0 && i > b.length - 66000; i--) { if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) return { ok: false, error: "找不到中央目录（EOCD）" };
  const count = b.readUInt16LE(eocd + 10), cdSize = b.readUInt32LE(eocd + 12), cdOff = b.readUInt32LE(eocd + 16);
  let p2 = cdOff, bad = [], n = 0;
  for (let k = 0; k < count; k++) {
    if (b.readUInt32LE(p2) !== 0x02014b50) return { ok: false, error: "第 " + k + " 条中央目录签名错误" };
    const method = b.readUInt16LE(p2 + 10), crc = b.readUInt32LE(p2 + 16);
    const csize = b.readUInt32LE(p2 + 20), usize = b.readUInt32LE(p2 + 24);
    const nlen = b.readUInt16LE(p2 + 28), elen = b.readUInt16LE(p2 + 30), clen = b.readUInt16LE(p2 + 32);
    const name = b.slice(p2 + 46, p2 + 46 + nlen).toString("utf8");
    const lo = b.readUInt32LE(p2 + 42);
    if (b.readUInt32LE(lo) === 0x04034b50) {
      const lnlen = b.readUInt16LE(lo + 26), lelen = b.readUInt16LE(lo + 28);
      const start = lo + 30 + lnlen + lelen;
      const data = b.slice(start, start + csize);
      const raw = method === 8 ? zlib.inflateRawSync(data) : data;
      if (raw.length !== usize) bad.push(name + "(大小 " + raw.length + "≠" + usize + ")");
      else if (crc32(raw) !== crc) bad.push(name + "(CRC 不符)");
      n++;
    } else bad.push(name + "(本地头签名错误)");
    p2 += 46 + nlen + elen + clen;
  }
  return { ok: bad.length === 0 && n === count, count: n, bad: bad, cdSize: cdSize };
}
function pack() {
  const aud = audit();
  /* ★（工程化 2026-09-25）后端清单**自动补齐**：少登记一个模块原来只靠 audit() 拦，
   *   现在直接把 require 闭包里未登记的模块并进来 —— "记得改数组"变成"机器保证不漏"。 */
  const autoBackend = aud.need.filter(f => BACKEND.indexOf(f) < 0 && FRONTEND.indexOf(f) < 0 && DATA.indexOf(f) < 0);
  const backendAll = BACKEND.concat(autoBackend);
  /* ★ --slim：服务端长历史可由服务器自己抓（close_chain 的 bars/cyq/index 三步），
   *   它们占了包体积的 ~2/3（daily_bars_long 16.9MB + cyq_bars_long 约 7.6MB ——
   *   P0 给筹码长历史补了峰位序列 pk 之后从 4.3MB 涨上来的）。 */
  const backendData = SLIM ? [] : BACKEND_DATA.slice();
  const shipData = WITH_DATA ? DT.list(DROOT, { slim: SLIM }) : [];
  const list = [];
  const entriesForZip = [];
  const zipNames = new Set();
  const addEntry = (name, file) => {
    const n = String(name).replace(/\\/g, "/");      // zip 内统一用正斜杠，否则 Linux 解压会得到怪名字
    if (zipNames.has(n)) return;                     // 清单之间允许重叠（DATA / RUNTIME_OPTIONAL / deploy_data），只写一次
    zipNames.add(n);
    list.push(n);
    entriesForZip.push({ name: n, file: file });
  };
  const push = rel => {
    const p = path.join(DIR, rel);
    if (!fs.existsSync(p)) return;
    const st = fs.statSync(p);
    if (st.isDirectory()) fs.readdirSync(p).forEach(f => push(path.join(rel, f)));
    else addEntry(rel, p);
  };
  backendAll.forEach(f => push(f));
  FRONTEND.forEach(f => push(f));
  /* ★ WITH_DATA 时 `data/` 由 deploy_data 从**数据根 DROOT** 统一推入（DSH_DATA_DIR 也生效）；
   *   code-only 时仍走旧清单（保持回退路径一字不变）。 */
  DATA.forEach(f => { if (WITH_DATA && /^data\//.test(f)) return; push(f); });
  if (!WITH_DATA) backendData.forEach(f => push(f));
  if (!WITH_DATA) RUNTIME_OPTIONAL.forEach(f => push(f));
  DOCS.forEach(f => push(f));
  TOOLS.forEach(f => push(f));
  DIRS.forEach(d => push(d));
  /* 四个逐日存档目录：WITH_DATA 时由 deploy_data（含 sectors/lhb/cross_us）统一处理；
   * code-only 时保留旧的四段（只带 YYYYMMDD.json，不带 .bak/.prebak）。 */
  if (!WITH_DATA) {
    if (fs.existsSync(path.join(DIR, HISTORY_DIR))) {
      fs.readdirSync(path.join(DIR, HISTORY_DIR))
        .filter(f => /^\d{8}\.json$/.test(f))
        .sort()
        .forEach(f => push(path.join(HISTORY_DIR, f)));
    }
    if (fs.existsSync(path.join(DIR, SENTIMENT_DIR))) {
      fs.readdirSync(path.join(DIR, SENTIMENT_DIR))
        .filter(f => /^\d{8}\.json$/.test(f))
        .sort()
        .forEach(f => push(path.join(SENTIMENT_DIR, f)));
    }
    if (fs.existsSync(path.join(DIR, CROSS_DIR))) {
      fs.readdirSync(path.join(DIR, CROSS_DIR))
        .filter(f => /^\d{8}\.json$/.test(f))
        .sort()
        .forEach(f => push(path.join(CROSS_DIR, f)));
    }
    if (fs.existsSync(path.join(DIR, NEWS_DIR))) {
      fs.readdirSync(path.join(DIR, NEWS_DIR))
        .filter(f => /^\d{8}\.json$/.test(f))
        .sort()
        .forEach(f => push(path.join(NEWS_DIR, f)));
    }
  }
  if (WITH_DATA) {
    shipData.forEach(x => addEntry(x.name, x.file));
  }
  if (WITH_TEST) ["tools/dev/_audit_smoke.js", "tools/dev/_audit_crash.js", "tools/dev/_perf_audit.js"].forEach(f => push(f));

  /* 包内生成一份说明，部署后能直接对照（含**版本指纹**、数据交易日、分类清单）
   * 注意：清单里要**先算上 .pack_info.txt 自己**，否则文件数会少 1（实测踩过） */
  const infoName = ".pack_info.txt";
  const total = list.length + 1;
  /* ★ 版本指纹（工程化 2026-09-25）：原来包里只有"生成时间"，无法回答
   *   "服务器上跑的是哪一版代码 / 两次打包差在哪"。指纹 = 代码类文件的 (相对路径+字节数+内容 sha1) 排序后 sha1。
   *   只算代码不算是数据（数据每天变，否则指纹天天不一样，就失去"标识某一版代码"的意义）。 */
  const codeFp = (function () {
    const h = crypto.createHash("sha1");
    const codeCat = ["BACKEND", "FRONTEND", "DOCS", "TOOLS"];
    const set = {};
    backendAll.forEach(f => set[f] = 1); FRONTEND.forEach(f => set[f] = 1);
    DOCS.forEach(f => set[f] = 1); TOOLS.forEach(f => set[f] = 1);
    Object.keys(set).sort().forEach(f => {
      const p = path.join(DIR, f);
      if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) return;
      const b = fs.readFileSync(p);
      h.update(f + ":" + b.length + ":" + crypto.createHash("sha1").update(b).digest("hex") + "\n");
    });
    return h.digest("hex").slice(0, 12);
  })();
  /* 数据交易日与票池：让"这个包的数据到哪天"一眼可见（过去只能去翻 daily_bars.js） */
  const dataInfo = (function () {
    let barsLast = null, codes = null, chains = null;
    /* daily_bars.js 是**收盘链会重写的文件** → 必须走 FR.freshRequire（§四十四外审的硬约束：
     * 裸 require 会让同进程"先写后读"静默拿到旧数据；这里只读 meta，但规矩一样适用）。 */
    try { const m = require("../src/shared/fresh_require.js").freshRequire(path.join(DROOT, "daily_bars.js")); barsLast = m.BARS_META.last; codes = m.BARS_META.codes; } catch (e) { }
    try {
      const vm = require("vm"); const sb = {}; vm.createContext(sb);
      vm.runInContext(fs.readFileSync(path.join(DROOT, "presets.js"), "utf8") + ";this.P=PRESETS;", sb);
      chains = Object.keys(sb.P || {}).length;
    } catch (e) { }
    const md5cat = f => { try { return fs.statSync(path.join(DROOT, f)).mtime.toISOString().slice(0, 10); } catch (e) { return "—"; } };
    return { barsLast: barsLast, codes: codes, chains: chains,
      charDate: md5cat("character_data.js"), evDate: md5cat("events_data.js"), pickDate: md5cat("picks_data.js") };
  })();
  const cat = (label, arr) => "    " + label.padEnd(12) + arr.length + " 个";
  const info = [
    "产业链每日监控看板 · 部署包",
    "",
    "★ 版本指纹（代码）：" + codeFp,
    "  数据交易日：" + (dataInfo.barsLast || "—") + "　日线覆盖 " + (dataInfo.codes || "—") + " 只 / " + (dataInfo.chains || "—") + " 条链",
    "  数据文件日期：股性 " + dataInfo.charDate + " · 事件 " + dataInfo.evDate + " · 连榜 " + dataInfo.pickDate,
    "  生成时间：" + require("../src/shared/tz.js").isoLocal() + (SLIM ? "　【瘦身包 --slim】" : ""),
    "  文件数：" + total + "（存档 history/ " + list.filter(f => /(^|\/)history\//.test(f)).length + " 份" +
      "、sentiment/ " + list.filter(f => /(^|\/)sentiment\//.test(f)).length + " 份" +
      "、cross/ " + list.filter(f => /(^|\/)cross\//.test(f)).length + " 份" +
      "、news/ " + list.filter(f => /(^|\/)news\//.test(f)).length + " 份" +
      "、lhb/ " + list.filter(f => /(^|\/)lhb\//.test(f)).length + " 份）",
    (WITH_DATA
      ? "  本地数据：含 " + shipData.length + " 个业务数据文件 / " + (shipData.reduce((s, x) => s + x.bytes, 0) / 1048576).toFixed(1) + " MB" +
        "（来源 " + DROOT + (SLIM ? "；--slim 已排除三份服务端长历史" : "") + "）"
      : "  本地数据：**不含**（--code-only；只带代码与 3 个入版本 data/ 文件）"),
    "  不含：users.json sessions.json positions.json memo.json vapid_keys.json push_subs.json alerts_log.json ai_news.json market_latest.json market_prev.json",
    "        （memo/ai_news/market_latest/market_prev 可在 --restore-user-state 时由 scripts/deploy.js 单独 scp，不改变『包内无用户态数据』）",
    "",
    "  分类清单：" + cat("后端模块", backendAll) + "，" + cat("前端", FRONTEND) + "，" +
      cat("静态数据", DATA) + "，" + cat("服务端数据", backendData) + "，" + cat("文档", DOCS) + "，" + cat("自检工具", TOOLS),
    (autoBackend.length ? "  ⚠ 自动并入的后端模块（未登记进 BACKEND 数组，建议补登记）：" + autoBackend.join(", ") : ""),
    "",
    "Node：>= 18（开发与验证用 v25）；零 npm 依赖，只用内置模块",
    "",
    "部署：见 docs/deploy.md（附录 C 是阿里云 ECS 逐步清单）",
    "启动：node --expose-gc --max-old-space-size=4096 server.js 8008   或   ./deploy/setup.sh（systemd 常驻，已带这两个参数）",
    "      ⚠ 服务默认应带 CHAIN_SKIP=picks,leftside（生产 drop-in 已有）：picks 峰值约 5–7GB，",
    "        必须放独立进程/定时器跑；同进程跑会把整个看板 OOM 掉（2026-11-09 15:19 实测 exit 134 @4.07GB）。",
    "自检：node test/test_dashboard.js（离线） / --server 8008 / --deploy 8008",
    "完整性：node tools/pack_deploy.js --check（解压后复核有没有丢文件）",
    "收盘链：node --expose-gc --max-old-space-size=4096 src/server/close_chain.js [--list|--only=|--skip=|--from=]",
    "picks 单独跑：node --expose-gc --max-old-space-size=8192 src/server/close_chain.js --only=picks,leftside --refetch",
    (SLIM ? "      ★ 本包为瘦身包：不含 daily_bars_long.js / cyq_bars_long.js / index_bars.js。" +
      "首次启动请先跑 `node close_chain.js --only=index,bars,cyq` 补齐（否则选股/回放/大盘基准不可用）。" : ""),
    "备份：./deploy/backup.sh（cron 示例见脚本头部）",
    "",
    "本包不含（隐私/机器相关）：users.json sessions.json positions.json memo.json vapid_keys.json push_subs.json alerts_log.json",
    "首次启动会重建 admin/admin，登录后请立即改密。"
  ].filter(x => x !== "").join("\n");
  fs.writeFileSync(path.join(DIR, infoName), info, "utf8");
  list.push(infoName);
  entriesForZip.push({ name: infoName, file: path.join(DIR, infoName) });
  if (fs.existsSync(OUT)) fs.unlinkSync(OUT);
  const res = zipWrite(OUT, entriesForZip);
  const ver = zipVerify(OUT);
  try { fs.unlinkSync(path.join(DIR, infoName)); } catch (e) { }
  if (!ver.ok) throw new Error("生成的 zip 自检失败：" + (ver.error || (ver.bad || []).join(", ")));
  console.log("  zip 回读校验：✓ " + ver.count + " 条中央目录记录，CRC 全部匹配");
  return list;
}

/* ---------- 主流程 ---------- */
/* ★ `require.main` 守卫（2026-09-27）：让本文件可以被**测试/探针 require 进来拿 `audit()` 与各清单**，
 *   而 `require()` 它**不会**顺手打印一遍校验报告、也不会真的开始打包（此前 require 会跑主流程）。 */
if (require.main === module) {
const a = audit();
console.log("=== 部署包完整性校验 ===");
console.log("前端脚本标签 " + a.tags.length + " 个：" + a.tags.join(", "));
console.log("后端依赖闭包 " + a.need.length + " 个模块");
console.log(NODE_MODULES_HINT);
if (a.notes.length) { console.log("\n提示："); a.notes.forEach(n => console.log("  · " + n)); }
if (a.problems.length) {
  console.log("\n✗ 发现 " + a.problems.length + " 个问题（打包中止）：");
  a.problems.forEach(p => console.log("  ✗ " + p));
  process.exit(1);
}
console.log("\n✓ 完整性校验通过（前端引用/白名单/后端依赖/隐私排除 四项一致）");
if (CHECK_ONLY) process.exit(0);

console.log("\n=== 打包 ===");
const files = pack();
/* ★ 打包后硬校验：逐条核对最终 zip 的**文件名**，任何隐私/用户数据文件混进包都直接中止。
 * 这是「覆盖部署不冲掉用户数据」的最后一道闸：NEVER 是"打包时排除"的清单，这里再回读一次，
 * 防的是以后有人把 users.json/positions.json/memo.json 误加进 DATA/BACKEND 或某个目录遍历里，
 * 而 unzip -o 覆盖部署时不会问 —— 进包即被覆盖。 */
const NEVER_SET = new Set(NEVER);
const leaked = files.filter(f => NEVER_SET.has(path.basename(f)));
if (leaked.length) {
  console.error("\n✗ 打包中止：包内混入了隐私/用户数据文件（覆盖部署会冲掉服务器上的账号/持仓/自选/配置）：");
  leaked.forEach(f => console.error("    ✗ " + f));
  try { fs.unlinkSync(OUT); } catch (e) { }
  process.exit(1);
}
console.log("  ✓ 隐私/用户数据校验：包内不含 " + NEVER_SET.size + " 类排除项中的任何一个");
const st = fs.statSync(OUT);
console.log("→ " + OUT);
console.log("  " + files.length + " 个文件（含 " + files.filter(f => /(^|\/)history\//.test(f)).length + " 份历史存档" +
  (WITH_DATA ? "；本地业务数据 " + files.filter(f => f.startsWith("data/") && !/(^|\/)(history|sentiment|cross|news|lhb|sectors|cross_us)\//.test(f)).length + " 个" : "；--code-only") + "），" + (st.size / 1024 / 1024).toFixed(2) + " MB");
console.log("\n包内文件：");
files.filter(f => !/(^|\/)(history|sentiment|cross|news|lhb|sectors|cross_us)\//.test(f)).forEach(f => console.log("  " + f));
["history", "sentiment", "cross", "news", "lhb", "sectors", "cross_us"].forEach(k => {
  const n = files.filter(f => new RegExp("(^|/)" + k + "/").test(f)).length;
  if (n) console.log("  " + k + "/*.json（" + n + " 份）");
});
console.log("\n明确排除（含隐私，勿上传）：" + NEVER.join(", "));
}

module.exports = { audit, BACKEND, FRONTEND, DATA, BACKEND_DATA, RUNTIME_OPTIONAL, DYNAMIC_REQUIRES, DT, WITH_DATA, RESTORE_USER_STATE };
