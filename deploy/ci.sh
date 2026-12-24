#!/usr/bin/env bash
# =============================================================================
# deploy/ci.sh — 极简离线 CI（工程化 P1）
#
# 为什么是 shell + node 而不是 GitHub Actions 专属写法：
#   本仓零 npm 依赖、全部检查都是"跑几个 node 脚本"，所以同一份脚本可以
#   ① 在 GitHub/Gitee CI 里跑；② 在服务器上手工跑（部署后自检）；③ 在开发机 pre-push 跑。
#   换 CI 平台不用改一行检查逻辑。
#
# 跑什么（全部离线。⚠ **前提：`data/` 里已有当日生成物** —— 实测 2026-09-29：
#   `git clone` 出来的树**只有 3 个**跟踪数据文件（`git ls-files data` = futures_data.js / presets.js / us_data.js）；
#   本仓的项数棘轮只在**开发机**（数据齐全）跑，所以 CI 要在数据已生成的地方跑（服务器 / 开发机）。
#   ★ N205–N209 实测（`npm run check` 里的 25 个套件 × 三态各跑一次：本机 / 未生成口径(3 个数据文件) / 部署口径(`pack_deploy.DATA` 的 10 个)）：
#     **25/25 个套件三态项数完全一致且 exit 0**（`test_cyq`/`test_futures`/`test_dashboard`/`test_ai`/`test_loop_ledger_facts`/`test_constraints` 都在其中）；
#     ⚠ 此前四套的病灶（都已修、都有常驻守卫）：`test_dashboard.js`（N205）未生成口径**整场崩**、部署口径 514 项 ⇒ 三态 **519/exit 0**；
#       `test_ai.js`（N207）未生成口径**崩**、部署口径 82 项 ⇒ 三态 **87/exit 0**；`test_loop_ledger_facts.js`（N206）夹具口径**崩**
#       （同一个守卫里两个数据根）⇒ 三态 **76/exit 0**；`test_constraints.js`（N209）克隆态 97/exit 1（壳缓存指纹把「数据根」耦合进来
#       ⇒ 两条假违例、连带 `lint` 也红）⇒ 三态 **100/exit 0**。
#     常驻守卫 = `test/test_data_state_counts.js`（收编 **12** 套三态跑 + `skipCheck` 只许减 + `constraints --check` 输出三态逐字节一致）。
#     ✅ **这条数不用手测**：`npm run survey:3state`（N212 常驻普查工具，≈10 分钟；`--suites=` 只看几套 ·
#       `--slim=<真部署目录>` 把线上数据根当第三态 · 退出码 1 = 有不一致）。它与上面那个套件**共用同一份口径实现**。）：
#   test_dashboard  静态一致性 + 前端/数据健康 + 打包链
#   test_dashboard_modules  从 test_dashboard 拆出的**模块级离线断言**（history_export / history_backfill / picks_regime / sentiment_ledger）
#   test_freshness_guard    从 test_dashboard 拆出的**数据新鲜度外审**（裸 require 收盘链数据文件；含「包装函数形态」`require(P("x.js"))` 的负向对照）
#   test_push_ui            从 test_delegation 拆出的**推送弹窗接线契约**（桌面端必须自己注册 Service Worker + 等它就绪必须带超时）
#   test_positions_store    持仓台账「读不出来 ≠ 空」与写闸门（N298：损坏先留证 .corrupt-<ts> / 原子写 / 判不了就拒写；临时目录，< 1s）
#   test_positions_http     持仓接口的**进程级**往返（N303：真 server.js + 临时数据根；重启后仍认账 / 保存一个账号不抹掉另一个账号 / 读不出来回 500；约 4s）
#   test_auth       鉴权/会话（自带临时数据目录与 HTTP 服务，**不需要服务在跑**）
#   test_delegation 事件委托层语义（内联 on* 清零后的接线契约）
#   test_cyq/ai/futures   三条专项链（+ `test_chip_shape` 筹码形态：P0 峰位载荷 / P1 判读可复算 / P3 预注册复核）
#   test_picks_split  P2 拆出的 9 个 core 模块的接线自检（导出面 / 别名同源 / init 守卫，< 1s）
#   test_presets_integrity **股票池结构不变量**（只读 presets.js，零联网）：seg ⊆ segOrder（防"某档永远不出芯片"）
#                     / 无空段 / 字段形状 / def:true 规模 / 链内无重复 / **包不变量** / 直接渲染 pkWfBlock / 接 pool_scan 自证
#   test_us_data      **美股雷达分类 / 供应链分层 / 量比接线 / 消息面源**（零联网、零生成数据依赖）：
#                     AI 拆硬件(aihw)+软件(aisw，含网络安全 10 只) / 医药四层子分组 / 观察表每只非指数标的
#                     必须在 US_MAP 或 US_SELF_ANCHOR 二选一 / 每条链**每个 segOrder 段**都要在 SEG_TIER 里
#                     （null=有意不分层） / 量比唯一实现（ui_core.volRatioOf）+ 复合排序「量比+股性+近一年涨停」
#                     / 消息面三源（金十/财联社/东财7×24）+ 跨源交叉与相关性打分；含 4 条负向用例
#   test_us_pool      隔夜美股 v2：**池子唯一 / 链归属（有效 preset 必须包含该代码）/ A股名称 /
#                     strength=1 冻结（171 条/83 代码）/ 35/37 链覆盖 / 市值加权口径 / 排序格式化 /
#                     五处登记 + CACHE v201**；含 4 条负向用例（名称缺失、错链回退、因子漂移、行级重复）
#   test_selftest_wiring **模块自证必须真的有人跑**（静态接线）：每个导出 `selftest` 的 src 模块都要找得到调用点，
#                     否则自证是死代码；反向查接线表里的 `selftest` 是否真存在；自带两条**负向用例**（不空转）
#   test_snapshot_prev_read 「读上一份快照」的三态（ok/missing/**unreadable**）+ 损坏留证：实测过
#                     "上一份损坏 + 本次部分成功 ⇒ 800 只静默盖成 5 只"，现在损坏必须留证并说出来
#   test_prev_data_read  「读上一份**生成数据**」的唯一实现：与旧 `eval` 实现**逐键对拍**（三个真实产物）
#                     + 沙箱隔离语义（宿主同名变量影响不到解析结果）+ 失败一律 `{}`
#   test_day_key        「日期键」唯一实现：与旧内联 `dstr`/`ymd` **逐字对拍** + 本地口径（不是 UTC）
#                     + 旧 `dstr` 喂字符串会抛、新实现不抛
#   test_loop_ledger_daykey `staleTradingItem` 的日键必须按**本地日**：凌晨跑（本地 00:00~07:59）的 UTC 日
#                     少一天 ⇒ 当天 16:40 后查会把自己那天算成「漏跑」⇒ 假警报（实测格子已钉）
#   test_picks_frozen **固定向量**：合成面板（5 日 × 20 行）→ 已知逐日序列与整段统计（零生成数据依赖，< 1s）
#                     补的是"出处对拍对不出『两处一起漂』"那条缺口（2026-10-03）
#   test_picks_promote_frozen **固定向量**：合成面板 + 受控四关 → 冻结 promotionCheck 输出（同上，< 1s）
#                     补的是"picks_promote 拆出时只验过逐数一致、没有合成输入→冻结输出向量"那条缺口
#   test_picks_gates_frozen **端到端固定向量**：合成面板 → **真实** factorIC → **真实** screenIC
#                     → 四关通过名单 → **真实** promotionCheck（不注入任何 IC 读数，< 1s）
#   test_loop        Loop Engineering 的观测/诊断/计划/白名单（离线、< 1s）
#   test_loop_round 环路**整轮编排**安全不变量：虚拟仓库注入（A1/A2/A3/A5/A7/A11/A13/A14 + N103 回滚没成功也置 needsHuman）（< 1s）
#   test_loop_safety 环路**跨层安全不变量**：git 事务 / 验证阶梯 / 整轮编排 / 退出码契约（< 1s）
#   test_loop_regressions 环路**实跑回归**：数值参数必须 exit 2 / 数据根"被忽略"的判据是写入物（< 1s）
#   test_loop_calendar 环路**交易日历与逐日存档口径**：缺口分级 / 非交易日搬移正常 / 日历是唯一真相源 / 盘中抓取与本地 K 线修复（< 1s）
#   test_loop_cal_fresh 环路**产物新鲜度的交易日历口径**：写完之后没跨过交易日就不算超期（长假不白报，含负向用例）（< 1s）
#   test_loop_report 环路**读数诚实性**：`验证=` 的第三格（无动作 ≠ 通过）/ 自省的合成分支必须给动作（< 1s）
#   test_loop_ledger_view 环路**台账视图与运行闸门**：`--status` 的回滚留证 / 在等谁 / 时钟 / 轮号 / 裁剪 / 并发留证 / 聚合条 ＋ `--budget` 墙钟 ＋ L4 `--deep`（< 1s）
#   test_loop_cli 环路**CLI 对外契约**：退化输入不许 exit 3 / JSON 面必须能直接 parse / --quiet 只压进度（真 spawn，~3s）
#   test_loop_ledger_facts 环路**台账事实契约**：留证 / 坏字段 / 证据包 / 并发留证 / 聚合面 —— 与人看面和磁盘对得上（真 spawn，~4s）
#   test_loop_manual_cli 环路**待人工清单形态 + 健康观测归因**：命令 vs 不是命令（N113）/ 取不到健康时说得出哪一步没成（N114，真 HTTP 回环，~1s）
#   test_loop_cleanup 环路**清理器契约**：唯一会真删东西的入口 —— 判不了不许动 / 坏参数不许静默变松（真 spawn cleanup.js，~1s）
#   test_loop_agent_cmd ★ G5：环路**外部 agent 开关**（`<数据根>/loop_agent_cmd.txt` 默认关 / 判不了不许当没配 / DSH 调用只有一份实现）（< 1s）
#   test_loop_agent_run 交接工具**增强面**：任务文本必读指针/记账/预注册（WS2）＋ 每日次数上限护栏（WS1）（< 1s）
#   test_loop_chainfill ★ WS3：chainfill **盘后抑制**（快照补抓窗口 15:05–15:59 一天一次 ⇒ 窗口外单跑注定 L3 红⇒回滚数据产物；第 23 轮实测的修法，N296 同款纪律）（< 1s）
#   test_archive_park 归档器与清理器的**端到端**契约（N102：从 test_constraints.js 拆出）：分片不改写 / 停车区默认不删 / 只删能从 git 逐字节取回的（临时目录，~1s）
#   loop_a4_selfcheck  ★ A4 的**真 git**往返（离线套件不跑真 git；这条补上"git 的字节能不能还原"）
#   check_requires  全仓静态 require 路径完整性
#   pack_deploy --check   前端标签 ↔ 白名单 ↔ 后端依赖闭包 ↔ 隐私排除
#   lint（P3）       自研规则集：数据根纪律 / 文件长度棘轮 / 层依赖门禁 / npm scripts 路径
#   structure_audit       结构体检报告（人看的；门禁判据已并入 lint 的 layers 规则）
#
# ⚠ 不含 `test/test_picks.js`（全套约 24 分钟、峰值 2.8GB）—— 那条留在提交前手工跑：
#     node --max-old-space-size=8192 test/test_picks.js
# ⚠ 也不含两个**要跑着的服务 + headless Chrome** 的浏览器套件（发布前手工跑，见 `docs/deploy.md` 的验证一段）：
#     node test/test_render_diff.js <端口>      ·  node test/test_split_modules.js <端口>
#     node test/test_cyq.js <端口> --browser    ·  node test/test_auth.js --browser（自带服务，不要端口）
#   ⚠ ★ 2026-10-07（第十六轮）：**`test_cyq.js` 的端口是位置参数、缺省是 `0`** —— 写成 `node test/test_cyq.js --browser`
#     会去访问 `127.0.0.1:0` ⇒ 一片 `/xxx.js 404 0B` 的假象（实测白查了两轮）。`AGENTS.md` 里那行示例同样是错的。
#   另有**页面探针**（同上要服务；一次体检任一页面的"落点 / 控制台 error / 破图 / 关键 DOM / 视口溢出"）：
#     node test/page_probe.js --page=mobile        # 手机页（2026-10-04 前**从未**在浏览器里被验过）
#     node test/page_probe.js --page=auth --anon   # 登录页（必须匿名取，否则被重定向到看板）
#     node test/page_probe.js --page=desk --json   # 桌面页 + 机器面
#     node test/page_probe.js --page=mobile --mobile          # ★ 手机视口 390×844 DPR3 移动 UA
#     node test/page_probe.js --page=desk --width=320         # ★ 任意视口宽（窄视口查横向溢出）
#   ⚠ 视口这件事的必要性：两个浏览器套件**都写死 1920×1080** ⇒ 手机视口从未被验过，
#     而 `mobile.css` 的媒体查询、以及"桌面页在窄屏上会不会横向溢出"只有在这里才看得见。
#   ⇒ 离线门**跑不到**的套件在这里**逐条点名**（「有意不跑」必须与「忘了接」分得开）；
#     守卫：`test/test_constraints.js` §5b2（每个 `test_*.js` 要么在 `npm run check` 里、要么在本文件的这段话里）。
#
# 用法：bash deploy/ci.sh            # 全跑，任一失败即非零退出
#       bash deploy/ci.sh --fast     # 只跑最便宜的三条（约 3 秒）
# =============================================================================
set -u
cd "$(dirname "$0")/.." || exit 1

FAST=0
[ "${1:-}" = "--fast" ] && FAST=1

pass=0
fail=0
run() {
  local label="$1"; shift
  printf '=== %s ===\n' "$label"
  if "$@"; then
    printf '  ✓ %s\n' "$label"
    pass=$((pass + 1))
  else
    printf '  ✗ %s（退出码 %s）\n' "$label" "$?"
    fail=$((fail + 1))
  fi
}

run "require 路径完整性" node scripts/check_requires.js
run "A4 真 git 往返"     node scripts/loop_a4_selfcheck.js
run "部署包完整性"      node tools/pack_deploy.js --check
run "lint 规则集"        node scripts/lint.js
run "约束门"            node scripts/constraints.js --check
run "结构不变量"        node scripts/acceptance.js
run "结构体检"          node scripts/structure_audit.js --check
run "信号可靠体检（自检）" node tools/signal_reliability.js --selftest
run "academic test_academic_data.js" node test/test_academic_data.js
run "academic test_academic_flow.js" node test/test_academic_flow.js
run "academic test_academic_futures.js" node test/test_academic_futures.js
run "academic test_academic_fx.js" node test/test_academic_fx.js
run "academic test_academic_kline.js" node test/test_academic_kline.js
run "academic test_academic_long_bars_build.js" node test/test_academic_long_bars_build.js
run "academic test_academic_long_bars_fetch.js" node test/test_academic_long_bars_fetch.js
run "academic test_academic_minute.js" node test/test_academic_minute.js
run "academic test_academic_px.js" node test/test_academic_px.js
run "academic test_academic_quote.js" node test/test_academic_quote.js
run "academic test_academic_quote_flow.js" node test/test_academic_quote_flow.js
run "academic test_academic_uskline.js" node test/test_academic_uskline.js
run "academic test_auth_off_me.js" node test/test_auth_off_me.js
run "academic test_bars_align.js" node test/test_bars_align.js
run "academic test_flow_order_academic.js" node test/test_flow_order_academic.js
run "academic test_px_order_academic.js" node test/test_px_order_academic.js
run "academic test_quote_source_academic.js" node test/test_quote_source_academic.js

if [ "$FAST" = "0" ]; then
  run "看板套件"        node test/test_dashboard.js
  run "信号面板套件"    node test/test_signals_panel.js
  run "资金纵深套件"    node test/test_sectors_panel.js
  run "链级轮动套件"    node test/test_chain_panel.js
  run "多日对比套件"    node test/test_compare_panel.js
  run "信号体检套件"    node test/test_backtest.js
  run "信号体检面板"    node test/test_backtest_panel.js
  run "推送弹窗接线"    node test/test_push_ui.js
  run "看板模块套件"    node test/test_dashboard_modules.js
  run "新鲜度外审"      node test/test_freshness_guard.js
  run "两融复核套件"    node test/test_sectors_verify.js
  run "新浪资金流契约"  node test/test_sina_flow.js
  run "FTShare封单契约" node test/test_seal_minute.js
  run "按日缓存判据"   node test/test_day_cache.js
  run "FTShare补数据源契约" node test/test_ftshare_flow.js
  run "当日终稿覆盖契约" node test/test_ftshare_final.js
  run "持仓台账套件"    node test/test_positions_store.js
  run "持仓接口进程级"  node test/test_positions_http.js
  run "持仓面板套件"    node test/test_positions_panel.js
  run "上游限流止损"    node test/test_snapshot_backoff.js
  run "约束门套件"      node test/test_constraints.js
  run "清理器停车区"    node test/test_archive_park.js
  run "环路套件"        node test/test_loop.js
  run "环路安全套件"    node test/test_loop_safety.js
  run "环路整轮编排"    node test/test_loop_round.js
  run "环路实跑回归"    node test/test_loop_regressions.js
  run "环路日历口径"    node test/test_loop_calendar.js
  run "环路产物新鲜度"  node test/test_loop_cal_fresh.js
  run "环路读数诚实性"  node test/test_loop_report.js
  run "环路台账视图"    node test/test_loop_ledger_view.js
  run "环路 CLI 契约"   node test/test_loop_cli.js
  run "环路台账事实"    node test/test_loop_ledger_facts.js
run "待人工清单形态"  node test/test_loop_manual_cli.js
  run "环路清理器契约"  node test/test_loop_cleanup.js
  run "环路 agent 开关"  node test/test_loop_agent_cmd.js
  run "环路交接工具增强" node test/test_loop_agent_run.js
  run "环路 chainfill 盘后抑制" node test/test_loop_chainfill.js
  run "headless 凭据环境" node test/test_dsh_env.js
  run "环路文档契约"    node test/test_loop_docs.js
  run "鉴权套件"        node test/test_auth.js
  run "事件委托套件"    node test/test_delegation.js
  run "筹码套件"        node test/test_cyq.js
  run "筹码形态套件"    node test/test_chip_shape.js
  run "期货套件"        node test/test_futures.js
  run "AI 接口套件"     node test/test_ai.js
  run "AI 标记套件"     node test/test_ai_signals.js
  run "AI 波动率权重"   node test/test_ai_vol_weight.js
  run "拆分接线套件"    node test/test_picks_split.js
run "回填行重跑守卫"  node test/test_picks_bfguard.js
  run "股票池不变量"    node test/test_presets_integrity.js
  run "龙虎榜看板"      node test/test_lhb.js
  run "补链新能力"      node test/test_chain_auto.js
  run "龙虎榜席位"      node test/test_lhb_seats.js
  run "龙虎榜手机分页"  node test/test_lhb_pager.js
  run "龙虎榜列显隐"    node test/test_lhb_cols.js
  run "涨停板页交互"    node test/test_limitup_ui.js
  run "涨停板抽屉龙虎榜" node test/test_limitup_drawer.js
  run "次日概率v2"      node test/test_lhb_prob_v2.js
  run "龙虎榜多日痕迹"  node test/test_lhb_ops.js
  run "龙虎榜游资面板"  node test/test_lhb_youzi.js
  run "游资面板UI"      node test/test_lhb_youzi_ui.js
  run "游资覆盖率审计"  node test/test_youzi_audit.js
  run "席位按日批量"    node test/test_lhb_seats_day.js
  run "主力净流入注入"  node test/test_lhb_mainflow.js
  run "JSON gzip响应"   node test/test_json_send.js
  run "游资名单更新"    node test/test_youzi_update.js
  run "游资C低层"      node test/test_youzi_c.js
  run "美股/分层/量比"  node test/test_us_data.js
  run "美股池/链/名称"  node test/test_us_pool.js
  run "读上一份快照"    node test/test_snapshot_prev_read.js
  run "读上一份数据"    node test/test_prev_data_read.js
  run "覆盖比例一致"    node test/test_coverage_ratio.js
  run "链步骤可跳过"    node test/test_chain_skip.js
  run "前端端点对拍"    node test/test_api_routes.js
  run "日期键"          node test/test_day_key.js
  run "台账日键(本地)"  node test/test_loop_ledger_daykey.js
  run "自证接线判据"    node test/test_selftest_wiring.js
  run "选股固定向量"    node test/test_picks_frozen.js
  run "晋级固定向量"    node test/test_picks_promote_frozen.js
  run "端到端门定向"    node test/test_picks_gates_frozen.js
  run "徽章时机守卫"    node test/test_badge_clock.js
  run "上游源巡检"      node test/test_upstream_patrol.js
  run "美股日K回填"     node test/test_us_daily_backfill.js
  run "板块资金流存档"   node test/test_sectors_archive.js
  run "资金流体检"      node test/test_flow_health.js
  run "ashareapi 适配层" node test/test_ashare_source.js
  run "付费行情批量"    node test/test_ashare_quote.js
  run "付费补 PE(TTM)"  node test/test_ashare_pe.js
  run "付费行情主源"    node test/test_ulist_paid.js
  run "付费快照主源"    node test/test_snapshot_paid.js
  run "ulist 降级链"    node test/test_ulist_fallback.js
  run "侧别告警套件"    node test/test_alerts_side.js
  run "消息面抓取/联动"  node test/test_news_feed.js
  run "消息面 agent 工作流" node test/test_news_agent.js
  run "消息面夜间队列"   node test/test_news_agent_night.js
  run "消息面板筛选分页" node test/test_news_board_query.js
  run "启动装配搬家守卫" node test/test_boot_timers.js
  run "两条相位窗口（盘中八槽 / 盘后晚补）" node test/test_phase_windows.js
  run "竞价链接入（晚点窗口/存档/候选轨迹）" node test/test_auction.js
  run "H1/H2购买提示纯函数" node test/test_h1h2_scan.js
  run "前端表格列对齐（表头格数 = 每行格数）" node test/test_table_align.js
  run "消息面推送（本机→生产）" node test/test_push_news.js
  run "成交量单位（股↔手）唯一判定" node test/test_vol_unit.js
  run "「今天」一律本地日（UTC 日比会判反）" node test/test_local_day.js
  run "运行期断言数"    node scripts/assert_counts.js
  run "数据状态项数不变" node test/test_data_state_counts.js
fi

printf '\n===== CI 汇总：%s 通过 / %s 失败 =====\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
printf '提示：提交前请补一次全套 `node --max-old-space-size=8192 test/test_picks.js`（CI 不跑，约 24 分钟）。\n'
