/* 每日监控看板 · Service Worker（壳缓存 + 实时 API 不缓存） */
/* 注意：改动 storage_dashboard.html / character_data.js 等壳文件后，务必提升版本号，
 *       否则老客户端会继续命中旧缓存（activate 时才会清掉 v2） */
const CACHE = "dsh-shell-v282";   /* ★ 2026-12-25（v282）：桌面页 <title> 去掉旧「存储」前缀（改名，仅标题）；storage_dashboard.html 在 SHELL ⇒ 升版本。
                                     ★ 2026-12-23（v281）：`/api/fflow?klt=1` 前端改为本机 `academic-research` 优先（失败回退东财直连）；壳内 market_data.js / mobile_app.js 变更 ⇒ 升版本。
                                     ★ 2026-11-29（v251）：涨停板页侧栏抽屉的龙虎榜数据修复 —— 同日上榜时净买/买卖/榜内成交/机构席位/上榜原因改由 S.cross.lhb 那一行供给（涨停池行本来没有这些键，此前 18/417 只同日上榜股全被画成「—」）+ 未上榜就说「今日未上榜」不再画占位、也不再打注定空的席位请求 + /limitup 加载 lhb_ops.js（抽屉「多日上榜」块）；lhb_detail.js / limitup_ui.js / lhb_app.js / limitup.html 在 SHELL ⇒ 升版本。
                                     ★ 2026-11-28（v250）：新增两个前端脚本 —— market_clock.js（竞价/涨停板/龙虎榜共用的轮询节拍与时间文案，唯一实现）+ auction_h1h2.js（竞价页 H1/H2 渲染从 auction_app.js 拆出，行数棘轮所致）⇒ SHELL 变化，升版本。
                                     ★ 2026-11-19（v249）：竞价页 H1 卡片「获利盘」→「区间位」+ 补「距MA60」+ 上影加「试盘」标记（auction_app.js + auction.css .h1h2-tag）⇒ 升版本。
                                     ★ 2026-11-19（v248）：竞价页 H1/H2 盘后扫描 22:00→16:00（收盘链 15:48 就绪、留余量）+ auction.html「16:00 盘后」+ auction_app.js「下次 14:50/16:00」⇒ 升版本。
                                     ★ 2026-11-19（v247）：竞价页自动刷新改时间感知节拍（防限流）——竞价窗口 09:15-09:25 快 15s、交易时段 60s、午休/收盘后/周末停（不发请求）；footer 同步 ⇒ 升版本。
                                     ★ 2026-11-19（v246）：竞价页 H1/H2 尾盘购买提示 15 秒刷新（60秒→15秒）+ 信号徽章/H1-H2「X秒前」刷新时间提示 + footer 更新 ⇒ 升版本。
                                     ★ 2026-11-19（v245）：竞价页轨迹形态识别——trendOf（尾盘抢筹/竞价拉升/竞价砸盘/平稳，纯描述性不接买卖信号）拆进 auction_spark.js，轨迹列 SVG 下挂形态徽章 + auction.css .auc-trend ⇒ 升版本。
                                     ★ 2026-11-19（v244）：竞价页「优化与升级」——竞价量能异常度（后端 auctionVolRatio=今日竞价量/近3日均值，前端竞价量比列+KPI）、空表原因、15s 轮询去抖；sparkSvg 拆出 auction_spark.js（新前端文件四处登记）⇒ 升版本。
                                     ★ 2026-11-19（v243）：竞价页筛选芯片「处理器撞名」修复——顶层 `var aucFilter`（状态）与 `window.aucFilter`（data-act 处理器）是同一全局绑定，第一次点芯片后 `aucFilter=f` 把 window.aucFilter 覆盖成字符串 ⇒ 之后所有芯片点击「找不到处理函数」；状态改名 `aucFilterKey`，处理器名不变 ⇒ 升版本。
                                     ★ 2026-11-19（v242）：竞价页筛选芯片高亮正则修复（坏正则把 q/u/o/t 当字面量剥离 ⇒ 低开/触涨停/触跌停/买入 4 芯片点击只筛不高亮）+ 表头排序补 amount 键/拦截 spark·limitStop（3 列点击假箭头）⇒ 升版本。
                                     ★ 2026-11-19（v241）：竞价页涨红跌绿统一——价格色 --dn→--down(主题化)、信号色买入=红/回避=绿、触涨停=看涨/触跌停=看跌、删 buyVol 死代码 ⇒ 升版本。
                                     ★ 2026-11-19（v240）：竞价页字段口径修复（涨跌%=当日涨跌、现价=实时价、H1/H2涨停判定、KPI涨跌均值、表头列对齐）+ 15秒轮询改 /api/ulist 关注池 ⇒ 升版本。
                                     ★ 2026-11-18（v239）：竞价页买入/卖出信号+筛选芯片+KPI统计+H1H2定时刷新+footer说明 ⇒ 升版本。
                                     ★ 2026-11-17（v222）：持仓管理与止损监控第二轮（操作 BUG 修复）—— positions.js / positions_panel.js
                                     （change/Enter 提交守卫 + 原位刷新 + 焦点保护 + 字段清洗 + 删行选中修正 + 清空入编辑态）、
                                     dashboard.css（台账表头 sticky）同步 ⇒ 升版本。
                                     ★ 2026-11-13（v221）：持仓管理与止损监控 IA/UI 重构 —— 新增 positions_panel.js
                                     （模型/渲染/交互，桌面与手机共用），positions.js / dashboard.css / mobile.css /
                                     storage_dashboard.html / mobile.html 同步 ⇒ 升版本。
                                     ★ 2026-11-13（v220）：龙虎榜页 IA/UI + 多日痕迹 —— 新增 lhb_ops.js（多日面板/清空/导出/KPI 可点）
                                     + table_export.js（CSV/TSV 唯一实现，limitup_ui 改委托），lhb.html 重排（锚点/工具栏分组/交叉与证据拆开/页尾折叠），
                                     lhb.css / lhb_cross.js / lhb_app.js（净 0 行接线）同步 ⇒ 升版本。
                                     ★ 2026-11-13（v219）：涨停板页「精简」密度 —— 收起名称下的涨停原因行（1080 屏 16→22 行），
                                     原因全文改挂名称 title；lhb_app.js / limitup_ui.js / lhb.css 再变 ⇒ 升版本。
                                     ★ 2026-11-13（v218）：涨停板页 IA/UI 完善 —— 新增 limitup_ui.js（zt/zb 列管理·排序下拉·行下钻·复制/CSV·密度预设·清空筛选·梯队展开），
                                      limitup.html 结构重排（控制分组/锚点/研究结论折叠/抽屉挂点）、lhb_app.js 表格去噪（徽章折叠/概率列口径入 tooltip/龙头卡片化）、
                                     lhb.css 同步 ⇒ 升版本。
                                     ★ 2026-11-12（v217）：板块资金流接 FTShare 同口径降级源（sectors_panel.js 横幅 + 三列为空披露）⇒ 升版本。
                                     ★ 2026-11-12（v216）：信号体检 IA/UI 重构 —— 新增 backtest_panel.js（数据时点条/结论条/KPI/期限芯片/可测表/详情/未参与原因，桌面与手机共用），
                                     dashboard_app.js 只留指针；两页 script、dashboard.css/mobile.css、mobile.html 都变了 ⇒ 升版本。
                                     ★ 2026-11-12（v215）：多日对比 IA/UI 重构 —— 新增 compare_panel.js（loader/normalize/两日变化/区间累计/个股轨迹，桌面与手机共用），
                                     dashboard_app.js 只留指针；两页 script、dashboard.css/mobile.css、history_export.js（包改 var，重载才真生效）都变了 ⇒ 升版本。
                                     ★ 2026-11-11（v214）：链级轮动入口改为 openChainPanel（打开时回到「轮动榜」；头部「↻ 重算」保留当前 tab），
                                     chain_panel.js / storage_dashboard.html 再变 ⇒ 升版本。
                                     ★ 2026-11-11（v213）：链级轮动 IA/UI 重构 —— 新增 chain_panel.js（模型/渲染/交互，桌面与手机共用），
                                     dashboard_app.js 与 mobile_app.js 只留入口；两页 script、dashboard.css/mobile.css、storage_dashboard.html 都变了 ⇒ 升版本。
                                     ★ 2026-11-11（v212）：资金纵深 IA/UI 重构 —— 新增 sectors_panel.js（渲染/交互/模型），
                                     sectors_view.js 退回入口适配层；两页 script、dashboard.css/mobile.css 都变了 ⇒ 升版本。
                                     ★ 2026-11-11（v211）：今日信号全库口径 + signals_data/signals_panel。
                                     ★ 2026-11-11（v210）：focus_trap.js 共用（桌面弹窗 + 手机抽屉）。
   * ★ 2026-11-09（v205）工作台拆分 + 设计优化：新增 /news（消息面）与 /picks（选股连榜）两个独立页 + workbench.css；看板工具栏分三带、说明区折叠、/us 结论条与质量分级（news.html/news_view.js/news_app.js/picks.html/picks_app.js/workbench.css 在 SHELL；dashboard.html/dashboard.css/dashboard_app.js/us.css/us_app.js/us_chains.js/picks_view.js/news_filter_view.js 也变了）⇒ 升版本。
   * ★ 2026-11-09（v204）隔夜美股名称/分类 v3：行业卡改 4 列、名称/标签两行（价格移入 title/抽屉）；
   * 分类拆 ai_chip/foundry/semi/eda/optical/ai_server/quantum/ai_sw/security ⇒ 升版本。
   * v203：us_core 的组排序口径（linksN/strength1N）落定。
   * v201：新增 us_core.js（排序/格式化）与 us_chains.js（A股链评估表 + 行业卡），us_app.js 瘦身。
   * v200：龙虎榜/涨停板「切换模块」下拉被页头遮挡：`.top` z-index 30→20（低于 siteNav 的 30；抽屉 51/遮罩 50 仍在上）⇒ 升版本。
  *   ★ 2026-11-08（v199）手机端表头被粘性页头遮挡：窄屏页头改 static（表头 sticky 恢复可见）⇒ 升版本。
  *   ★ 2026-11-08（v198）龙虎榜/涨停板 BUG 修复：搜索空表原因/命中数、同日交叉按钮 .on、涨停原因 32/32、次日概率说明改 v2、空态 colspan（lhb.html/lhb_app.js/lhb_detail.js/lhb_cross.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v197）龙虎榜/涨停板视觉改版：KPI 卡片 / 表格 sticky+首列固定 / 数字右对齐 / 斑马纹 / 抽屉 / 浅色 token（lhb.css 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v196）龙虎榜 × 涨停板关联面板：新增 lhb_cross.js（同日交叉 / H6/H7/H10 证据披露）+ 同日涨停/炸板筛选 + 详情区分炸板（lhb.html/lhb_app.js/lhb_detail.js/lhb_cross.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v195）封板质量/次日概率口径：两列 tooltip 补实测（质量高→次日涨停率更高、但开盘买收益更低）+ sealQ70 标注不筛概率（limitup.html/lhb_app.js/lhb_detail.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v194）P2.4 移动端：封板质量列手机端折叠进详情（lhb.css 隐藏 sealQ 第16列）⇒ 升版本。
  *   ★ 2026-11-08（v193）P2.1-P2.3 界面增强：涨停池3快捷筛选(封板质量≥70/主力流入/早封+厚封单)+龙头表2列(封板质量/主力净流入)+详情页K线缩略图+历史涨停记录(lu244)（limitup.html/lhb_app.js/lhb_detail.js/lhb_api.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v192）回退链去7维/5维、起点降到4维精细格（P1.1 留出检验：7维/5维过拟合，降维反而更好；lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v191）涨停池封板质量列+详情页时间轴+炸板池FTShare注入+seal列阈值修复（lhb_app.js/lhb_detail.js/lhb_api.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v190）FTShare封板质量评分+全量字段接入(seal_minute/lhb_api/lhb_app; server.js .env加载; 30天缓存已回填) ⇒ 升版本。
  *   ★ 2026-11-08（v189）mainFlow注入lhb存档+7维扩展格(+资金流方向; lhb_live.js/lhb_history.js/lhb_analysis.js/lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v188）第3期:消息面情绪展示+智能降维回退(6维→5维→4维→2维→streak; lhb_history.js/lhb_analysis.js/lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v187）第2期:6维扩展格概率(4维+市值+成交额,lhb_history重算stats; lhb_analysis.js/lhb_history.js/lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v186）多维晋级因子：市值/成交/板块标签+probCell因子摘要（lhb_analysis.js/lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v185）修fineCellKey ratioBucket单位错误(sealRatio返回%,阈值应为1/3/6非0.01/0.03/0.06；lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v184）修fineCellKey口径对齐历史stats（openNum/sealRatio优先同花顺字段；lhb_app.js/lhb_detail.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v183）1板优先用精细格计算次日概率（精确格14%太粗,精细格7.8~45.9%；lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v182）1板晋级率精细化：四维精细格回退+晋级因子标签（lhb_analysis.js/lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v181）炸板池删除末封列（炸板票无回封,lbt恒为空；lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v180）炸板池新增末封列（normZb补lbt+前端列定义；lhb_live.js/lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v179）炸板池产业链列移到行业后面（lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-08（v178）修probForRow只认lbc不认streak导致龙头候选行永远null（lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v177）龙头候选表BUG修复：次日概率byStreak回退+风险列徽章tooltip+联动徽章追加题材名（lhb_app.js/lhb_analysis.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v176）涨停板BUG修复：前端tooltip字段fallback与服务端对齐+sealRatio兼容历史存档+lhb_app精简至796行（lhb_app.js/lhb_detail.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v175）次日概率回退到同板数档：精确格n<20时用byStreak回退并标≈（lhb_analysis.js/lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v174）1板次日概率：prob_eval.json 新增 1|N(14.0%) / 1|Y(51.4%) 两格，前端 probForRow 放开 lbc>=1（lhb_prob_study.js/lhb_prob_monitor.js/lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v173）涨停板大优化：H9a意图差异检验卡+封板类型/开板意图筛选下拉+封单颜色分档+末封/意图排序+炸板池原因/产业链列+lhb_detail同步详细tooltip（limitup.html/lhb_app.js/lhb_detail.js/lhb_analysis.js/lhb_live.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v172）修封板成功率阈值：同花顺返回小数(0.5=50%)而非百分数，旧阈值<50/>=80永远无信号→改为<0.5/>=0.8（lhb_analysis.js + lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v171）修 TI_D_BASE 未定义导致页面崩溃（v170 替换时误删声明；lhb_app.js 在 SHELL）⇒ 升版本。   /* ★ 2026-11-07（v170）T字板开板意图 tooltip 改为逐维度明细（🟢被动/🔴主动/⚪中性 + 具体数值 + 历史基准率；lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v169）涨停池新增末封时间列（带颜色+tooltip）+ 开板意图独立列（出货/洗盘/不明；lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v168）T字板徽章文字自解释：⚠主动→⚠T字·出货、✓被动→✓T字·洗盘、中性→T字·不明（lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v167）T字板开板意图纳入概率展示：次日概率列追加意图分档率 + 徽章 tooltip 含历史基准率 + 情绪卡片新增意图分布卡（lhb_app.js / limitup.html 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v166）涨停板龙头候选 tooltip 里 roles 英译中（market→市场/buyable→可买/concept→题材；lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v165）涨停板徽章说明英译中：FTShare→同花顺、LHB→龙虎榜、H4/H8→加"口径"后缀、CI→置信区间、ECE→校准误差、P25/P75→下/上四分位、Brier→校准（lhb_app.js / limitup.html 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v164）四页界面优化：看板搜索词不再持久化/同步 + 空表成因与一键清除 + 表头键盘排序 + 美股组顺序跟随排序（storage_dashboard.html / render_table.js / dashboard_app.js / us_app.js / lhb_app.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v163）营业部席位标签显示别名（章盟主/炒股养家等；公开复盘名单精确命中；lhb_detail.js 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v162）龙虎榜：席位游资/量化标签（公开名单精确命中）+ 桌面列宽拖拽/列顺序重排（lhb_detail.js / lhb_app.js / lhb.css 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v161）登录页深色 `--warn` 与全站统一（#e3b341 → #d29922，`.caps` 用）；auth.css 在 SHELL ⇒ 升版本。
  *   ★ 2026-11-07（v160）龙虎榜桌面列显隐（⚙ 列，9 列可关、名称固定；lhb_app.js/lhb_detail.js/lhb.html/lhb.css 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v159）主题抽成 theme_core.js（五页共用一份 read/apply/toggle）；六个页面 +
  *   theme_core.js 都在 SHELL ⇒ 升版本。
  *   ★ 2026-11-07（v158）龙虎榜手机分页（10 行/页，去掉 70vh 内滚动；lhb_app.js/lhb_detail.js/lhb.css 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v157）龙虎榜详情加「营业部买卖席位」（按上榜原因分组，lhb_detail.js + lhb.css 在 SHELL）⇒ 升版本。
  *   ★ 2026-11-07（v156）龙虎榜页 UI/功能优化：新增 lhb_detail.js（KPI 摘要 / 近5日龙虎榜 / 详情抽屉），
  *   lhb.html / limitup.html / lhb.css / lhb_app.js 同轮修改 —— 全在 SHELL ⇒ 升版本。
  *   ★ 2026-11-07（v155）隔夜美股 /us 涨跌色改为 A 股惯例（涨红跌绿）+ 列头/千分位等；
  *   us.html/us.css/us_app.js 都在 SHELL ⇒ 升版本。
  *   ★ 2026-11-07（v154）顶部工作台切换器（nav.css / site_nav.js）替代常驻 tabs；
  *   ★ 2026-11-07（v153）龙虎榜 / 涨停板拆成两个页面（limitup.html）加入壳；
  *   ★ 2026-11-06（v151）隔夜美股独立页 /us（us.html/us.css/us_app.js）加入壳；
  *   ★ 2026-10-11（v150）**消息面分页兜底**：dashboard_app.js/mobile_app.js 即使服务端未返回 pagination 也构造 fallback —— 两文件在 SHELL ⇒ 升版本。
  *   ★ 2026-10-10（v146）**qsUp 派生视图 + heat 下架**：`signals_core.js` 的 qsOf.up 改为「当日上涨 ∩ qMom」（加 grade 入参）并移除 heat 信号（TYPES/ORDER/evalCode），`render_table.js`/`mobile_app.js` 徽章同调 qsOf（加 grade）—— 三文件都在 SHELL ⇒ 升版本。
  *   ★ 2026-10-10（v145）**qMom 降级 flat**：`signals_core.js` 的 qMom.level `up→flat`（实测净 −0.28%、三状态全负、质量A/B 前视 ⇒ 不再算「买入类」）—— `signals_core.js` 在 SHELL ⇒ 升版本。
  *   ★ 2026-10-10（v144）**六信号业绩验证写进 tip**：`signals_core.js` 的 lsTurn/lsPool/qMom 三个 tip 追加实测数字（净超额/中位数/胜率/非重叠 t + 未过判据）—— `signals_core.js` 在 SHELL ⇒ 升版本。
  *   ★ 2026-10-09（v143）**量价齐升上收唯一实现**：`signals_core.js` 加 `qsOf`，`render_table.js`/`mobile_app.js` 徽章与新增 `/api/ai/signals` 同调它（消掉两处漂移）—— 三文件都在 SHELL ⇒ 升版本。
  *   ★ 2026-10-09（v142）**数据包体积瘦身**：`turnsSelect` / `poolSelect` 原先各自
  *   又发一份**整行复本**（与主清单逐字节相同，且**不是子集** —— 各多 11 / 5 行）⇒ 三对合计 37486 B 里约
  *   **12734 B 是纯冗余**。主清单改发**并集**、Select 只发**码集**；`rightSelect` 干脆不发（可由 `rightSide`
  *   按既有规则现算）。前端 `picks_side_view.js` 的 `pkSelRows` **新旧包都读**。判据：包体积回到 224 KiB 内。
  *   上一版 v141 = 只有注释微调 + 一处主动回退；v140 = 段筛选跨链失效（`applyUI` 不校验段的合法性 ⇒ 表整片空白）。
  *   上一版 v132：手机页 ReferenceError 修复 —— `mobile_app.js` 直接调了
  *   `ui_core.js` 的 `volRatioOf`，而手机页**不加载 `ui_core.js`**（它自带 `fmt`/`cls`/`esc` 那套）⇒ 那个名字未定义，
  *   模块在 `buildRows` 里**整段中断**：行数 0、健康横幅永不渲染、两个 setInterval 都没装上、搜索/排序/自选全死。
  *   现在手机页自带等价实现 `volRatioM`（对拍守卫见 `test/test_us_data.js` ③c2）。不升版本 = 老客户端继续拿坏壳。
  *   上一版 v131：**消息面把排序依据摊开给用户看** —— `news_feed_view.js`
  *   多了一列「来源·相关性」（来源 + ★分 + 跨源交叉数）与一行汇总（三源各取几条 / 最高分 / 交叉命中几条），
  *   并显示新增的「东方财富 7×24 通道」错误行。⚠ v130 也在同一轮里（那次漏了 `news_feed_view.js` 自己）。
  *   不升版本 = 老客户端拿着旧壳：新列与汇总**都不会出现**，而台账与 API 都已经是新的（静默看不见）。
  *   上一版 v130：**美股分类 + 供应链分层 + 量比列 + 个人习惯排序 + 消息面第三源**。改到的壳文件：
  *   `dashboard_app.js`（新增「量比」列定义 + 手机列集；美股组分标签由 `us_data.js` 的 `US_GROUPS` 驱动）、
  *   `render_table.js`（量比单元格 + 供应链分层芯片 `tier-*`）、`mobile_app.js`（量比小字 + 分层芯片）、
  *   `sort_registry.js`（量比键 + `pickq` 复合键）、`signals_view.js`（全库量比缓存 `storeVol`）、
  *   `ui_core.js`（`volRatioOf` 唯一实现）、`dashboard.css` / `mobile.css`（`.tier-*` 徽章）。
  *   ⚠ **不升版本 = 老客户端继续跑旧壳**：新列/新排序键都不会出现，而数据侧（`us_data.js` / `presets.js`）
  *   是按请求读盘的 ⇒ 只看得见"美股少了两档"这种半新半旧的怪状态。 */
/* ★ 上一版 v129：**把 PE 列的名字改对** —— 表头原写「PE(动)」，
  *   实际值是**市盈率 TTM**（腾讯行情串 `f[39]`；与付费 `/v1/snapshot` 逐只对拍 **13/13 = `pe_ttm`**，
  *   `pe_dynamic` 最大偏 2409%、个别股票正负号相反，两者不可混用）。改的是 `dashboard_app.js`（列名 + tip）、
  *   `render_table.js`（单元格 tooltip）、`mobile_app.js`（更多指标同一处 + 映射处注释）—— **数字一个没动**。 */
/* ★ 上一版 v128：**P3 把付费源变成真正的主力** —— 新增
  *   `quote_source.js`（「这一轮行情从哪儿取」的唯一实现：服务端 `/api/health` 报
  *   `upstream.quotePrimary=ashareapi` 时客户端**先问服务端** `/api/ulist`，否则维持直连东财），
  *   并把它登记进两页 + SHELL；`mobile.html` 同时补载 `market_data.js`（零顶层副作用，纯函数声明）。 */
/* ★ 上一版 v127：**资金流口径徽章从「只认新浪」扩成三态** —— 改的是
  *   `render_table.js`（`flowMixNote()` 现在同时数 `sina` 与 `ashareapi`、降级徽章按实际只数分开报、
  *   逐行 tooltip/角标多一档 `†` 表示付费口径）与 `mobile_app.js`（同一份三态 tooltip）。
  *   两者都在 SHELL 里 ⇒ 必须升版本，否则老客户端命中旧壳、**补进来的付费那几只不被点名**（本仓 2026-09-26 的教训）。
  *   ★ 上一版 v126：**板块来源的点名抽成模块** —— 新增 `boards_src_note.js` 并进了 SHELL，
  *   同时 `snapshot_health.js` 改为按它出告警（腾讯降级源 / ashareapi 第三源）。两者都在 SHELL 里 ⇒ 必须升版本，
  *   否则老客户端命中旧壳、**新告警不出现**（本仓 2026-09-26 的教训）。
  *   ★ 上一版 v125：**主表新增「近一年涨停」列 + 工具栏排序键** —— 改的是 `dashboard_app.js`（`BASE_COLS` 加一项）、
  *   `render_table.js`（行字段 `luYear` + 单元格）、`sort_registry.js`（REG 加 `luyear`）、`mobile_app.js`（行字段 + 卡片徽章）
  *   —— 四个都在 SHELL 里 ⇒ 必须升版本，否则老客户端命中旧壳、**新列与排序键都不出现**（本仓 2026-09-26 的教训）。
  *   数据侧同批：`character_fetch.js` 现在多算一个 `lu244`（近一年涨停次数，**同一个** `lu_year.count`）随 `character_data.js` 下发。
  *   ★ 上一版 v123：MA 走势弹窗叠布林上下轨(20,2)（只作图、不进排序）。
  *   加 `bollBands()`（唯一实现，口径 = 候选因子 `bollPos` = `(c − MA20)/(2σ20)`）+ 读数行印「布林 上/中/下 · %b」，
  *   图例三行并成一行（不净增文件行数，长度棘轮余量 3 行）。**纯图表展示**：不进排序权重、不参与买卖判定
  *   （实测边际为零，见 docs/选股公式借入可行性.md §三·族B）。壳内容变了 ⇒ 必须升版本 */
/* ★ 2026-10-07（v122）：**`dashboard_app.js` 顶层那句 `FIN` 补上 typeof 守卫** —— `H1` 早就守了、
  *   而 `fin_data.js` 缺失/被 CSP 拦时 `FIN` 根本没声明 ⇒ 那一句抛 ReferenceError ⇒ 本文件顶层后续语句全不执行
  *   （函数声明会提升、但后面 let/const 初始化的状态全空）⇒ 页面级静默残废（改密弹窗点不开、设备列表空白）。
  *   壳内容变了 ⇒ 必须升版本（用户 2026-10-07 授权随 10-08 那次发布一起发） */
/* ★ 2026-10-06（v121）：**盘中重算清单要说清基础样本有多大** —— `picks_intra_view.js`（在 SHELL 里）
  *   那一节原本只声称「用的是当日快照价」，却不说基础样本覆盖多少；拿到一份 302/975 的快照，四份名单照样各有
  *   10/10/25/9 条（**静默**）。现在口径句尾部带上「，这一次读到的快照覆盖 975/975 只」；旧产物没有这两格 ⇒ 一个字都不印。
  *   壳内容变了 ⇒ 必须升版本 */
/* ★ 2026-10-06（v120）：**盘中口径标记的新鲜度进健康面** —— `snapshot_health.js`（在 SHELL 里）
  *   多一条 ⑦：交易时段里标记超过预算（`intraday_schedule.SESSION_GAP` + `WINDOW` = 60min）没更新 ⇒ 报 warn。
  *   此前九个槽若静默停摆**没人报**（环路看不到 `intraday_marks.json`，它不是链的产物）——那是这条交付链
  *   最后一个观测盲区。壳内容变了 ⇒ 必须升版本 */
/* ★ 2026-10-06（v119）：**「盘前」标记的自述必须一致** —— `picks_intra_view.js`（在 SHELL 里）
  *   原先那一节的标题写死「★ 盘中重算清单」，而 09:20 那一份的相位标签写着「★ 盘前 09:20」、正文又说"在盘中各槽重算"
  *   ⇒ 同一个块里三种说法。现在标题跟着产物下发的 `phase` 走（盘前/午休/盘中）。壳内容变了 ⇒ 必须升版本 */
/* ★ 2026-10-06（v118）：`snapshot_health.js`（**在 SHELL 里**）改了 —— 健康面原先把
  *   「非交易日快照」（档案自己标着 `nonTrade:true` + 理由）算成「覆盖不足」⇒ 对着真实档案报「14/28 天覆盖不足」，
  *   其中 **11 天是周末/节假日**；真正有缺口的只有 **3 个交易日**。修后如实并报。壳内容变了 ⇒ 必须升版本 */
/* ★ 2026-10-06（v117）：**盘中重算清单**上线 —— 服务端九槽重算出来的四块名单
  *   此前**没有任何消费者**（前端只读时间戳印一句「★ 盘中 H:MM 口径」，四块名单与 🚀 强势回踩徽章读的仍是
  *   收盘包）⇒ 交易日盘中页面顶着"当日快照价重算"、名单却是上一交易日的。新增 `picks_intra_view.js`
  *   （那一节 + `pkIntraActive`/`pkPhaseTag`/`pkClockHtml` 从 `picks_view.js` 搬过来），四块标题改回实话。
  *   新脚本入壳 ⇒ 必须升版本，否则老客户端命中旧壳、看不到那一节 */
/* ★ 2026-10-06（v116）：**相位随产物下发** —— 09:20 那一槽是**盘前**（集合竞价），
  *   原先 `intraday_marks.json` 不带相位，界面只能一律印「★ 盘中 H:MM 口径」⇒ 开盘前那份自称盘中。
  *   现在产物带 `kind/slot/phase`，`picks_view.js` 的 `pkPhaseTag()`（**唯一实现**，`picks_side_view.js` 也调它）
  *   按相位印「★ 盘前 / ★ 午休 / ★ 盘中」。两份前端脚本都在 SHELL 里 ⇒ 必须升版本 */
/* ★ 2026-10-06（v115）：盘中口径扩成**八槽**（09:35 / 10:05 / 10:35 / 11:30 /
  *   13:05 / 13:35 / 14:05 / 14:35）—— 改了 `picks_view.js` 与 `picks_side_view.js` 里那两处块标题的口径标注
  *   （「★ 午间 H:MM 口径」→「★ 盘中 H:MM 口径（当日快照价重算，非收盘口径）」）。两份都在 SHELL 里 ⇒ 必须升版本，
  *   否则老客户端一直用旧壳、看不到新措辞（服务端八槽已在跑，界面却还写着"午间"）。v114 的说明见下一行 */
/* ★ 2026-10-05（v114）：用户**自己定位到**"多了 `<b class="down">` 这一层元素" ——
  *   HTML 解析器的"格式元素重建"会把整行套进一层多余的 `<b>`（块内任一处漏 `</b>` 就会这样）。那一层是**行内**元素
  *   ⇒ 标签与值退化成行内流动：**没有间距、也不贴右**（实测用 DOM API 造出该形状：1440/640/560 下 gap **0**、
  *   值离右缘 89.3/405.7/122.3px；390 下 gap **−155.6 / −181.8** ⇒ 直接**压字**）。
  *   修法：`.frow > b:has(> span + b){display:flex; …}`（两份样式表）⇒ 同一形状实测 gap 10px、离右缘 **0px**、
  *   无压字；主路径 0 命中（质量评级那种"值里含徽章 span"的行不受影响）。两份样式表都在 SHELL 里 ⇒ 再升一版。
  *   v113 的说明见下一行 */
/* ★ 2026-10-05（v113）：用户点名 603906「**warnc 没有靠右**」→ 两处一起改（同一行）：
  *   ① **靠右做成结构性**：`.frow b` 加 `margin-left:auto`（自动外边距在 flex 里优先拿剩余空间 ⇒ 不再只靠
  *      `space-between` 分配），与 `.frow{gap:10px}` 配合 ⇒ 值贴右缘、且至少离标签 10px。实测 `rightFlush=0px`（7 档行宽 × 2 档字号）。
  *   ② **顺手抓到 `.frow` 里语义色一直没生效**：`.frow b`(0,1,1) 比 `.warnc/.up/.down/.flat`(0,1,0) 更具体
  *      ⇒ `class="warnc"` 实测算成 `rgb(219,228,238)` 而不是 `--warn` `#d29922`。删掉 `.frow b` 的硬编码
  *      `color:#dbe4ee`（值继承 `var(--txt)`）后四类语义色生效，浅色主题也不再白字白底。v112 的说明见下一行 */
/* ★ 2026-10-05（v112）：用户第二张截图（603906）打的才是第 ② 条的**排版**根因 ——
  *   `.frow` 是 `flex + space-between`，而 `space-between` **只分配"剩余空间"**；值一旦要折行，浏览器把它折到
  *   "刚好占满剩下的宽度" ⇒ 剩余空间恰为 **0** ⇒ 标签与值**零间距**（`限售解禁 2026-11-11` 读成 `2026-11-1117.7 亿`）。
  *   真页面实测：视口 560px（块 512px）时 `label.R=187 / value.L=187`（gap 0.0）、融资余额行 213/213；480/390 同样 0。
  *   修法：`dashboard.css` / `mobile.css` 的 `.frow` 加 `gap:10px`（**结构性**最小间距）⇒ 修后同一档实测 10.0px，
  *   11 档行宽 × 2 档字号全绿。两份样式表都在 SHELL 里 ⇒ 必须再升一版。v111 的说明见下一行 */
/* ★ 2026-10-05（v111）：第 ② 条的**内容重复**根因 —— `chart_view.js` 的 `eventRowsHtml()` 里
  *   `已披露 06-30 → 2026-08-22（已完成）` 与上方业绩块的 `中报公告日 2026-08-22` 是**同一件事**，
  *   实测 **972/974** 只票两处同日 ⇒ 同一面板里印两遍。现在只跳过日期完全重复的那一条。v110 见下一行 */
/* ★ 2026-10-05（v110）：v109 那一次改动的**收尾**——`cyq_view.js` 又被改了一次
  *   （按 `test_cyq.js` §「展示：直方图上画两条虚线」那条断言把图上两条虚线的实现名恢复成 `supLine`/`resLine`；
  *   该断言钉的是实现写法，本仓的规矩是「改语法不改断言」⇒ 让代码去满足它）。SHELL 文件内容再变 ⇒ 按门禁必须再升一版。
  *   v109 的说明见下一行 */
/* ★ 2026-10-05（v109）：用户点名两件 ——
  * ① **筹码直方图太拥挤**：`cyq_view.js` 的 `cyqHistSvg()` 版式重做 —— 图内不再写一个字
  *    （实测量到 7 对标注重叠：`现价13.04`×`成本13.78`、`峰1`×`🛡支撑`×`🔺压力`、底部标注×轴标题），
  *    搬成「轴下一行图例（按序排布）+ 峰位线顶端编号」；同时去掉 `max-height:150px`
  *    （实测它让 618px 宽的盒子只按 1.136 倍画到 409px、两侧白空 1/3），现价/成本/轴区间改由 caption 承担。
  * ② **`.frow` 标签被长值压成竖排**（手机「更多指标」：`股性评分` 19×64px 竖排 4 行、`限售解禁` 27×32px）
  *    ⇒ `dashboard.css` / `mobile.css` 的 `.frow span` 改成「永远一行」（nowrap + 不收缩 + 65% 上限省略号），
  *    折行全部由 `.frow b` 承担（`min-width:0` + `overflow-wrap:anywhere`）。
  *    顺带修 `levelPct()` 自带 % 又被调用处补一个的 `-6.98%%`（`cyq_view.js` 三处）。
  * 这三个文件（`cyq_view.js` / `dashboard.css` / `mobile.css`）都在 SHELL 里 ⇒ 按门禁必须升版本。v108 见下一行 */
/* ★ 2026-10-05（v108）：**压力位 / 支撑位**（用户点名「还欠缺压力位和支撑位的计算和展示效果」）——
  * 新增 `cyq_core.chipLevels()`（唯一判据：现价下方/上方离得最近的筹码峰 = 第一道，含 ±1% 合并与
  * 一侧无峰时退回 90% 成本区间那条边）+ `cyq_analysis.levelsTexts()`（两条措辞）；
  * `cyq_view.js` 四处展示（详情「🛡 压力位 / 支撑位」块 + 直方图上两条虚线 + 当前链个股榜两列 + 读法），
  * `cyq_analysis.js` 加 levelsTexts。都在 SHELL 里 ⇒ 按门禁必须升版本。v107 见下一行 */
/* ★ 2026-10-05（v107）：筹码**分析描述**（用户点名「丰富筹码分析的描述」）——
  * 新增 `cyq_core.analyze()`（逐股九类判读 + 触发条件）与 `cyq_core.chainNarrative()`（链级结构），
  * `cyq_view.js` 新增「🔎 筹码分析」块与链级描述行、`mobile_app.js` 卡片加一句摘要、
  * `mobile.css` 加 `.card .cyqsum`。这四个文件都在 SHELL 里 ⇒ 按门禁必须升版本。v106 见下一行 */
/* ★ 2026-10-05（v106）：个股详情页签重排 —— **默认业绩**、**筹码单独一页**、
  * **分时/日线排最后且按需请求**（分时走东财分钟接口经常限流，原先打开弹窗就 loadChart）。
  * 改了页面标记（`storage_dashboard.html` / `mobile.html` 都加了 `tabCyq` 与 `#cyqStats`）、
  * `chart_view.js`（桌面三件套 → 四件套 + renderCyqBlock）、`mobile_app.js`（抽屉同一条）、
  * `cyq_view.js`（cyqRepaint 改为重画 `#cyqStats`）—— 全在 SHELL 里 ⇒ 按门禁必须升版本。v105 见下一行 */
/* ★ 2026-10-05（v105）：形态**进快照包 + 主表/手机卡片一列** ——
  * `cyq_view.js`（新列渲染 + 形态芯片 + 链级榜形态列）、`render_table.js`（cyqShape 分支 + 行字段）、
  * `dashboard_app.js`（BASE_COLS 加「筹码形态」）、`signals_view.js`（形态芯片 + 条件下拉的一组 +
  * 幂等填充）、`mobile_app.js`（卡片形态项 + 排序字段）、`sort_registry.js`（cyqshape 排序项）
  * 全在 SHELL 里 ⇒ 按门禁必须升版本，否则老客户端看不到形态列。v104 的说明见下一行 */
/* ★ 2026-10-05（v104）：`cyq_view.js` 内容变了 —— 筹码详情块新增
  * **形态判读**（单峰/双峰/多峰 × 密集/发散、各峰价格、图上逐峰虚线）与「筹码形态」一行。
  * 该文件在 SHELL 里 ⇒ 按门禁必须升版本，否则老客户端会一直用旧壳（看不到形态）。v103 见下一行 */
/* ★ 2026-10-05（v103）：`futures_core.js` 内容变了 —— 修「国内商品期货日涨跌幅
  * 恒 ≈0」的根因：商品布局的昨结算在 **[10]**（旧代码取 [7]，那是**当日**结算 ⇒ 32 个 nf_ 映射键永不触发）。
  * 该文件在 SHELL 里 ⇒ 按门禁必须升版本，否则老客户端会一直用旧壳。
  * （v102 也改过同一文件、但指纹基线最终以 v103 为第一个**与实现一致**的版本。）v101 的说明见下一行 */
/* ★ 2026-10-05（v101）：四个方案块加「午间口径」标注 —— 交易日 11:30–13:00
  * 服务端会把四块名单重算一次（`src/server/intraday_marks.js`，走 `GET /api/intraday-marks`），
  * 前端只在**午间那份比收盘包更新**时标「午间 H:MM 口径（早盘快照重算，非收盘口径）」，收盘链跑完自动回「收 X 口径」。
  * 改了 `picks_view.js` + `picks_side_view.js`（两处都在 SHELL 里）⇒ 按门禁必须升版本。
  * v100 的说明见 git 历史 */
/* 壳文件：首屏秒开 + 弱网可用（均为同源静态资源）
 *
 * 为什么 presets.js / daily_bars.js 等数据文件仍留在壳里（曾计划移出，评估后否决）：
 * 它们虽然体积大（daily_bars.js 406KB、presets.js 127KB），但在两个页面里都是
 * **首屏同步 <script src> 引用**（storage_dashboard.html 的 `<script src>` 段、mobile.html 的同一段；
 * P2 把 `<style>` 外链成 dashboard.css/mobile.css/auth.css 之后，样式也在 SHELL 里），
 * 不是懒加载。因此：
 *   · 被移出 SHELL ⇒ 首次访问变成「页面请求 + SW 再发一次请求」两趟，反而更慢；
 *   · 留在 SHELL 且它同时也在 DATA_FILES 里 ⇒ addAll 与 fetch 被浏览器合并为同一
 *     在途请求，并顺带写进缓存供离线用。
 * 结论：真实收益只在于"体积本身"，而那条路要改的是 data/ 分包（见 roadmap 待办），
 * 不该靠动 SW 列表来凑 —— 那种改法会牺牲离线可用却省不下首屏字节。 */
const SHELL = [
  "./m",
  "./mobile.html",
  "./storage_dashboard.html",
  "./us.html", "./us.css", "./us_app.js", "./us_core.js", "./us_chains.js", "./us_link.js", "./site_nav.js", "./theme_core.js", "./market_clock.js", "./src_panel.js",
  /* ★ 2026-11-09（v205）：消息面 / 选股连榜两个独立工作台 */
  "./news.html", "./picks.html", "./auction.html", "./workbench.css", "./auction.css", "./news_view.js", "./news_app.js", "./picks_app.js", "./auction_app.js", "./auction_colview.js", "./auction_daban.js", "./auction_watch_api.js",
  "./lhb.html", "./limitup.html", "./lhb.css", "./lhb_app.js", "./lhb_detail.js", "./limitup_ui.js", "./lhb_spark.js", "./lhb_cross.js", "./lhb_ops.js", "./lhb_youzi.js", "./table_export.js",
  "./dashboard.css", "./mobile.css", "./auth.css", "./nav.css",
  "./ui_core.js", "./sectors_panel.js", "./chain_panel.js", "./compare_panel.js", "./backtest_panel.js", "./news_feed_view.js", "./news_filter_parts.js", "./news_filter_view.js", "./sectors_view.js", "./picks_side_view.js", "./picks_intra_view.js", "./auction_view.js", "./auth_app.js", "./mobile_app.js", "./mobile_boot.js", "./dashboard_app.js", "./push_view.js", "./focus_trap.js", "./dashboard_boot.js", "./event_delegate.js", "./auction_spark.js", "./auction_h1h2.js", "./pw_policy.js", "./sort_registry.js",
  "./market_data.js", "./quote_source.js", "./snapshot_first.js", "./cyq_core.js", "./cyq_analysis.js",
  "./chart_view.js",
  "./cyq_view.js",
  "./positions_panel.js",
  "./positions.js",
  "./signals_view.js",
  "./signals_panel.js",
  "./render_table.js",
  "./picks_view.js",
  "./presets.js",
  "./us_data.js",
  "./futures_core.js",
  "./futures_data.js",
  "./futures_view.js",
  "./quality.js",
  "./fin_data.js",
  "./h1_data.js",
  "./character_data.js",
  "./daily_bars.js",
  "./alerts_core.js",
  "./signals_core.js", "./signals_data.js",
  "./events_data.js",
  "./snapshot_health.js", "./boards_src_note.js",
  "./history_core.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];
/* 每日数据文件：内容每天变，首屏若命中昨天的缓存会显示陈旧数据 → 用 network-first
 * （history_recent.js 为按需加载的对比数据，不进壳缓存，保持默认策略）
 * cyq_data.js / cyq_trend.js 同为**按需加载**（表格「获利盘%」列首次渲染时拉 cyq_data.js，
 * 打开筹码面板/个股详情时拉 cyq_trend.js），所以只进这里、不进 SHELL。 */
const DATA_FILES = [
  "presets.js", "fin_data.js", "h1_data.js", "character_data.js", "daily_bars.js",
  "events_data.js", "quality.js", "us_data.js", "alerts_core.js", "history_recent.js", "backtest_data.js", "sectors_data.js", "picks_data.js", "night_data.js",
  "cyq_data.js", "cyq_trend.js", "cyq_hist.js"
];

/* ★ 2026-10-11：install 时清空所有旧缓存 + 立即激活（SW 缓存已禁用） */
self.addEventListener("install", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* 策略：
 * - /api/* 与外域请求：一律走网络（行情必须实时，绝不缓存陈旧数据）
 * - 每日数据文件（DATA_FILES）：**network-first** —— 收盘/部署更新后首屏即新数据，断网才回退缓存
 * - 其余同源静态壳（HTML/CSS/图标/核心模块）：stale-while-revalidate（先缓存秒开，后台更新）
 * - 网络失败时兜底返回缓存（离线时壳仍可用，API 显示加载失败提示）
 */
function isDataFile(pathname) {
  const name = String(pathname || "").split("/").pop();
  return DATA_FILES.indexOf(name) >= 0;
}
/* ★ 2026-10-11：SW 缓存已禁用（用户要求去掉本地保护）。
 * 所有 fetch 直接走网络，不再读写 Cache Storage。
 * 保留 SW 仅为了 Web Push 通知功能。 */
self.addEventListener("fetch", e => {
  /* 全部透传给网络，不做任何缓存拦截 */
});

/* =============================================================================
 * Web Push（E4-4）：服务端用 RFC 8291 加密推送，这里解密后的 payload 直接可用
 *   payload 形状（alerts_server.pushToAll 发送）：
 *   { title, body, tag, url, ts, items:[{code,name,label,msg}] }
 * 行为：
 *   - 显示系统通知（tag 相同会合并，避免同一天堆一屏）
 *   - 点击通知 → 打开/聚焦看板；带 items 时把第一条带过去（?code=）
 *   - 通知已被关闭/被替换时静默失败，不影响 SW
 * ==========================================================================*/
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { try { d = { title: "看板通知", body: e.data && e.data.text() }; } catch (e2) { d = {}; } }
  const title = d.title || "📉 看板告警";
  const body = d.body || "";
  const first = (d.items && d.items[0]) || null;
  const opts = {
    body: body,
    tag: d.tag || "dsh-alerts",
    renotify: true,
    data: { url: d.url || "/storage_dashboard.html", code: first ? first.code : "", ts: d.ts || Date.now() },
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    requireInteraction: false
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const data = e.notification.data || {};
  let url = data.url || "/storage_dashboard.html";
  if (data.code) url += (url.indexOf("?") >= 0 ? "&" : "?") + "code=" + encodeURIComponent(data.code);
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (c.url && c.url.indexOf("/storage_dashboard.html") >= 0) { try { await c.focus(); return; } catch (err) { } }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
