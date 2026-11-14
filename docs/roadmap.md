# 产业链每日监控看板 · 持续进化清单（Roadmap v2）

> 版本：v2.0 ｜ 制定日期：2026-09-15 ｜ 上一轮：v1.0（见 `docs/dashboard_review.md`、`docs/app-plan.md`）
> 用法：本文件是**活的清单**。做完一项就把 `[ ]` 改成 `[x]`，并回填「实测」一栏的真实数字（不接受"应该可以"，只接受实测）。

---

<!-- 归档索引：以下是本文件自动生成的，不要手改（见 scripts/archive_roadmap.js） -->
> **往期逐轮日志已按季归档**（本文件只保留最近若干节，继续「只追加」）：
> · [docs/roadmap/2026-Q3.md](2026-Q3.md) —— 38 节（§一 → §三十八），2357 行
> · [docs/roadmap/2026-Q3-2.md](2026-Q3-2.md) —— 58 节（§三十九 → §九十五），2417 行
> · [docs/roadmap/2026-Q3-3.md](2026-Q3-3.md) —— 34 节（§九十六 → §一百二十九），2388 行
> · [docs/roadmap/2026-Q3-4.md](2026-Q3-4.md) —— 40 节（§一百三十 → §一百六十九），2460 行
> · [docs/roadmap/2026-Q3-5.md](2026-Q3-5.md) —— 33 节（§一百七十 → §二百零二），2387 行
> · [docs/roadmap/2026-Q3-6.md](2026-Q3-6.md) —— 58 节（§二百零三 → §二百六十），2470 行
> · [docs/roadmap/2026-Q3-7.md](2026-Q3-7.md) —— 59 节（§二百六十一 → §三百一十九），2485 行
> · [docs/roadmap/2026-Q3-8.md](2026-Q3-8.md) —— 55 节（§三百二十 → §三百七十四），2491 行
> · [docs/roadmap/2026-Q3-9.md](2026-Q3-9.md) —— 73 节（§三百七十五 → §四百四十七），2482 行
> · [docs/roadmap/2026-Q3-10.md](2026-Q3-10.md) —— 56 节（§四百四十八 → §五百零三），1781 行
> · [docs/roadmap/2026-Q4.md](2026-Q4.md) —— 78 节（§五百零四 → §五百七十七），2450 行
> · [docs/roadmap/2026-Q4-2.md](2026-Q4-2.md) —— 49 节（§五百七十八 → §§六百二十六 转向看板本身：**首次真跑浏览器套件**，40 过 1 败（2026-10-04）），2492 行
> · [docs/roadmap/2026-Q4-3.md](2026-Q4-3.md) —— 51 节（§§六百二十七 那条浏览器失败的定性：**判据的假设太窄**，修正后 41/41 全过（2026-10-04） → §§六百五十三 发布：两处显示缺陷修复上线生产（壳 v108 → v114）（2026-10-06）），2497 行
> · [docs/roadmap/2026-Q4-4.md](2026-Q4-4.md) —— 47 节（§§六百五十四 可行性核查：用 `ashare_kline_full` 扩长历史面板（只读，未改任何数据）（2026-10-08） → §§六百五十七 给「第 5 项」补上**接线守卫**：删掉那句接线之前，全仓**没有任何断言会红**（2026-10-08）），2471 行
> · [docs/roadmap/2026-Q4-5.md](2026-Q4-5.md) —— 71 节（§§六百五十六 收尾全套抓到 9 项失败 ⇒ 5 项是我上轮的流程漏检 → §§七百一十四 用户点名「必须让通则康威被产业链覆盖」⇒ 人工入链（2026-11-09）），2362 行
> **保留期 4 季**：更早的季度已移出仓库 → `backups/roadmap-archive/`（**未删除**；`--keep-quarters=0` 可关闭清理）
> 查旧结论：`grep -n "关键字" docs/roadmap/*.md`（归档文件同样可用 grep 定位）

## 〇、结论先行

第六轮（2026-09-15）已完成：基本面覆盖 99.9%（791/792）、日线缓存 `daily_bars.js`（792×61 日，看板零 `/api/kline` 请求）、A 股预警引擎 `alerts_core.js`、持仓管理（服务端按账号隔离）、链级轮动矩阵、事件日历、账号鉴权 + PWA。

**`docs/dashboard_review.md` 的 P0/P1 大部分已闭环。剩余缺口集中在四块：决策闭环、数据一致性、资金流纵深、运维可靠性。**

本轮目标：把看板从"信息齐全的盘面"推进到**"可回溯、可验证、会主动提醒"的决策台"**。

---

## §七百〇八 切换模块下拉弹窗被页头遮挡（2026-11-09）

**用户点名**：「龙虎榜和涨停板界面的切换模块下拉弹窗会被遮挡」。

**复现**（page_probe）：桌面 `/lhb` 打开 `#siteNav .navSwitch`，`#navMenu` rect `y 52~331`；
`#siteNav` z-index **30**，`.top` 为 `position:sticky; z-index:30` 且 DOM 在 nav **之后** ⇒ 同 z-index 下后者绘制在上，
`elementFromPoint(菜单中心)` 命中 **`DIV.kpis#kpis`**（页头内容），菜单被页头盖住。

**修复**：`public/css/lhb.css` 的 `.top` z-index **30 → 20**（`#siteNav` 保持 30）。
抽屉 `51` / 遮罩 `50` / `#colPop` `40` 仍在页头之上；只改两页共享的 `lhb.css`，不动 `nav.css`
（避免影响 dashboard/us 的浮层层级）。

**验证**：
- 桌面 `/lhb`、`/limitup` 打开菜单：`elementFromPoint` 命中 **`A.navItem`**（修复前 `DIV.kpis`）；
  `.top` computed z-index=20、`#siteNav`=30。
- 手机 `/lhb`、`/limitup`：`.navMenu` `position:fixed`（底部弹层），`elementFromPoint` 命中 **`A.navItem`**。
- 回归：`#colPop` 命中 `.colhead`、抽屉遮罩命中 `.drawerMask`（drawer z-index 51）。
- `test_lhb` **170**、`test_dashboard` **565**、`npm run lint` 全绿；`npm run check`（停服务）全绿；
  `sw.js` **v199 → v200**。
- **附带修（门禁假红，非界面）**：`test/_loop_fixtures.js` 的 `FIX_OLD = FIX_NOW − 3 天` 在 **00:00–08:00** 会落到「上周五 00:00」，
  而 `freshness()` 从产物**当天之后**才数交易日 ⇒ 周五当天 15:05 的收盘不算，**凌晨/周末跑 N262 会假红**。
  改为 `lastClose − 3 天`（仍 3 天、断言一条未动）；`node test/test_loop_calendar.js`、`test_loop_cal_fresh` 14 项通过。

**剩余**：`nav.css` 的 `.siteNav` 仍 30；dashboard/us 的 `.top`/`.uh` 更低，本 bug 不涉及；
以后若再抬高页头 z-index，需重新核对菜单层级。

## §七百〇九 隔夜美股 v2：A股链视图 + 市值/排序 + 名称修复 + 池子扩容（2026-11-09）

**用户点名六项**：①补美股市值/加排序 ②全面评估美股池代表性 ③增强与 A 股关联 ④修 A 股名称缺失
⑤以评估 A 股为目的重新设计分类 ⑥全面测试/修 BUG。

**实测基线（改前）**：`US_DEFAULT` **148 行 / 147 唯一**（`usNVDA` 在 aihw 与 bot 重复）、10 组；
`US_MAP` **132 只 / 357 条**（strength1 **171 条 / 83 个 A 股代码**、A 股唯一 **144**）；链覆盖 **19/37**；
top50 命中 **24/50**；mcap 135/147（4 指数 + 8 ETF 无市值）；suspect 1（usSLDP）；`/us` 抽屉**没有 A 股名称**、
排序只有 4 项且市值只显示“占比”。

**做了什么**：
- **主视图改为 A 股产业链评估表**（`us_chains.js`）：37 条链 ×（隔夜均值 / 涨跌 / 美股锚 / A 股覆盖 / 领涨领跌），
  点行展开美股成员与 A 股名称/代码/理由/强度；`US_GROUPS` 的 20 个美股行业分组保留为第二视图
  （AI 硬件/软件拆分与医药四层不变）。新增 10 个周期/消费/金融/运输组。
- **链归属显式化**：`US_MAP.p` = 主链，条目可选第 4 位 `[code,why,strength,preset]`；修复 **16 条错链**
  （AMD→storage、GLW→telecom、TSLA→auto、ISRG→drug…），A 股深链现在跳到真正包含该代码的链。
- **池子扩容 45 只**（`US_DEFAULT` 148→**192**）：新增美股锚覆盖 16 条原本 0 覆盖的 A 股链
  （defense/space/lowalt/energy/power/utility/metal/chem/infra/finance/broker/consume/game/ecom/telecom/
  transport/shipping/auto/agri/gmo/mlcc/ess）；**映射一律 strength=2**（`usONR` 只吃 strength=1 ⇒ 因子不变）。
  strength=1 的 **171 条 / 83 个 A 股代码逐条冻结**（`test_us_pool` ②c/②d）。
- **市值**：服务端发 `mcap`（腾讯 `f45`，亿美元）+ `mcapSum`；页面显示绝对值（≥1 万亿显示“万亿”），
  无市值（指数/ETF/OTC）显示 `—`，**不计入市值加权均值**但在 `n/up/dn` 里计数并明示 `weightedN/exNoMcap`
  （修旧 `stats()` 把 ETF 以 0 权重拉低均值的 BUG）。
- **排序**：`public/js/us_core.js` 唯一实现（pct± / mcap± / A股映射数 / 强关联数 / 名称；null 双向沉底、
  稳定排序、表头点击切换）；`us_app.js` 不再自己抄一份 sorting。
- **A 股名称**：`src/core/presets_map.js`（叶子模块，vm 读 presets + mtime 缓存）→ `us_links.js` 富化
  `{code,name,why,strength,preset,chains}`；名称缺失 **0**、错链回退 **0**。
- **服务端拆分**：`us_api.js` 只留 handler；`us_build.js`（payload/统计/去重）+ `us_links.js` + `us_chains.js` 可离线测；
  `/api/us` 增 `counts/quality.mcapN/nameMissing/chains/gaps`，`chains` 只发代码数组（前端从组 items 建 byCode，控体积）。
- **登记**：`us_core.js`/`us_chains.js` 四处（页面 / `sw.js` SHELL、**CACHE v200→v203** / `STATIC_ALLOW` / `pack_deploy`）；
  `constraints --update` 登记新套件与壳指纹；`assert-counts` 新套件另记。

**实测（改后）**：`US_DEFAULT` **192 行 / 192 唯一**（0 重复行）；20 个正文组；`US_MAP` **177 只 / 460 条**
（s1 **171** / s2 **289**）；A 股唯一代码 **219**；链覆盖 **35/37**（缺口 diamond/fusion，均有原因）；
**top50 命中 37/50（覆盖 top50 市值 87.3%）**；有市值 **180/192**；池内总市值 **50.08 万亿美元**；
`/api/us` 192 行 / 20 组 / 177 links / 37 chains / 35 covered；名称缺失 0、错链回退 0、suspect 1（排除）。

**BUG 修复清单**：① usNVDA 重复行 ⇒ 唯一数/质量条不一致；② `sem`/`cons` 组只剩 1 只；
③ 16 条错链跳转；④ ETF 以 0 权重拉低组均值；⑤ “占比”按筛选后重算（筛选即重新归一化）；
⑥ A 股名称缺失；⑦ 排序缺 mcap+/A股映射/强关联/表头点击；⑧ `test_lhb` ⑱ 硬编码 148/10/132。

**判据**：`node test/test_us_pool.js` **31 项**（含 4 条负向）· `test_us_data` **37 项** · `test_lhb` **170 项** ·
`test_dashboard` **565 项** · `npm run check` **exit 0**（`/tmp/check_gate.log`，含 `assert_counts` 81 套件未下降、
`constraints` 16 项、`lint` 6 条）· `node tools/pack_deploy.js --check` ✓ ·
`node tools/us_pool_audit.js --live --write` → `docs/us_pool_audit.md`（192/192、35/37、top50 37/50、覆盖市值 87.3%）。
**页面实测**（临时 8010 服务，避免动 8008 生产进程）：`page_probe --page=us` 桌面 **链行 37 / 指数 4 / 控制台 error 0 /
横向溢出 0**；`--mobile`（390×844）**链行 37 / 溢出 0 / error 0**；点“美股行业”第二视图 **196 行**、切换后
`usChainPanel` 隐藏；展开链详情得到 `.citem` 与 `.clink`；抽屉 `usNFLX → 芒果超媒/分众传媒`（名称/强度/市值 2,604 亿）。
`/api/us` 真服务登录后：`ok:true`、rows 192 / unique 192 / links 177 / chains 37 / covered 35、`nameMissing:0`、
`fallbackLinks:0`、`mcapN:180`、192/192 有报价。

**剩余**：① diamond/fusion 无纯美股对标，如实留缺口（不编映射）；② 本轮**不在抽屉里拉 A 股实时行情**
（只给名称/链/深链），避免新增上游依赖；③ 新映射全部 strength=2，**不改选股/排序/预警**；
若要升 strength=1 需按“预注册 + 留出”另立一轮；④ 新增 45 只只做了报价/top50 覆盖抽检，
未补 `cross_us` 历史日线（strength=2 不进因子，暂不需要；将来若升 strength=1 要先跑 `us_daily_backfill`）。

## §七百一十 隔夜美股名称/分类 v3（2026-11-09）

**用户点名**：①美股名称内容展示不全 ②分类按精准且有代表性的名称分 ③AI软件和网络安全分开。

**实测（改前）**：行业卡 **5 列**，名称列 `clientWidth=61px`，1920 宽下 **186/196 行截断**；`US_GROUPS` 20 组
（`aihw` 35 混装、`aisw` 33 含网安 10、`sem` 1、`cons` 1）；`US_DEFAULT` 192 行；`US_MAP` 177/460；
strength=1 **171 条 / 83 个 A 股代码**。
**做了什么**：
- **名称**：行业卡 5 列→**4 列**（名称/涨跌/市值/占比），价格移入 `title`/抽屉；名称/标签两行、
  CSS `white-space:normal`（不再 ellipsis）；10+ 个 ticker 全称化（AMD→超威半导体、Meta Platforms、Arm Holdings…）。
- **分类**：`aihw` 拆成 `ai_chip` 4 / `foundry` 2 / `semi` 6 / `eda` 3 / `optical` 8 / `ai_server` 12 / `quantum` 3；
  `aisw` 拆成 `ai_sw` 22 / `security` 11；`cons` 补 GRMN/LOGI 到 3；`US_GROUPS` **26 个正文组**，每组 ≥2。
- **网安**：11 只拆出；11 个节点 `p:"security"`，补 `300454/688561` strength=2；`300017` 加 `[4]="ai"` 保 strength=1。
- **数据**：`US_DEFAULT` **196 行 / 196 唯一**；`US_MAP` **179 只 / 486 条**；s1 **171/83** 不变；
  链覆盖 35/37；top50 37/50（覆盖市值 87.3%）；有市值 184/196；`nameMissing=0`。

**判据**：`test_us_pool` **32 项** · `test_us_data` **37** · `test_lhb` **170** · `test_dashboard` **565** ·
`npm run check` **exit 0** · `pack_deploy --check` ✓ · 页面 probe：1920/390 **名称截断 0**、console 0、横向溢出 0 ·
`/api/us` rows **196** / groups **26** / security **11** / ai_sw **22** / cons **3** / quantum **3** · CACHE **v204**。

**剩余**：diamond/fusion 无纯美股对标；`quantum` 三只仅情绪锚（无 A 股链）；新映射全 strength=2，不改因子/排序。

---

## §七百一十一 看板设计优化 + 消息面 / 选股连榜拆成独立页（2026-11-09）

**用户点名**：「以设计师的身份对产业链每日监控看板和隔夜美股做设计和优化」「把消息面做成一个独立的页面」
「把选股连榜做成一个独立的页面」。方案/证据表/「不做」清单：`docs/工作台拆分与设计优化方案.md`。
三处产品决定（用户拍板）：**桌面删弹窗、按钮改跳页**；设计做到**信息架构 + 视觉**两层；开工前先把
`data/presets.js` + `docs/deploy.md` 的流水线产物单独提交（`2b1c08b`，起点干净）。

**改动前实测**（`page_probe --eval`）：看板 1920 工具栏 **123px / 34 控件 / 4029px**、header 155、说明 **416**、整页 5343；
390 工具栏 **1556**、header 220、说明 **1455**、整页 9502。`/us` 质量条 `warn`（而报价 **196/196 全成功**，只因 1 只 suspect）；
消息面 **2000 条 / 100 页**、存档 21/60 天；picks 数据日 2026-11-06、两榜 10/10、重叠 2（20%）。

**做了什么**
- **两个新页**：`/news`（消息面）与 `/picks`（选股连榜）。新增 `news.html`/`picks.html`/`workbench.css`/`news_view.js`/
  `news_app.js`/`picks_app.js`；顶部切换器 **4 → 6 项**（1–6 直达）。两页复用 `dashboard.css` 的 token 与表格/KPI/面板组件
  （`workbench.css` 里**不定义** `--up/--down`），浅色/高对比/字号缩放自动继承。
- **看板**：工具栏分三带（`.tb-main` 范围与排序 / `.tb-side` 筛选与显示收进 `<details>` / `.tbpanels` 13 枚面板入口一行横滚）；
  说明区 11 段原文收进 `<details>`；页头 8 行状态改成一行 pill；`#newsMask`/`#pkMask` 两个弹窗下线，按钮改
  `href="/news"`、`/picks?focus=short|mid`；桌面不再加载 `news_feed_view.js`/`news_filter_view.js`（−2 个脚本）。
- **/us**：新增「今晚结论」条（最强/最弱链 · A股覆盖 · 预警）；质量条分 error/warn/info（当前数据 = `info`）；
  筛选 chip 带计数（35/2/22/13/0，0 命中置灰）；链行加幅度条（35 条）；**修掉链名重复 emoji**（原来每行「🎮 🎮 游戏/传媒」）。
- **拆分（长度棘轮）**：`news_filter_view.js` 触到基线 ⇒ 筛选栏样式 + 分页栏拆到 `news_filter_parts.js`（284 → 252 行）；
  `picks_view.js` 加"徽章-only 启动 + `picks:rendered` 事件 + 页内滚动"（2166 → 2171，容差内）。
- **登记**：`server.js`（STATIC_ALLOW + `/news` `/picks` 路由 + isPage）、`sw.js` SHELL + **CACHE v205**、
  `pack_deploy` FRONTEND、`docs/deploy.md` 六行。新页脚本用绝对 URL ⇒ `test_dashboard`/`pack_deploy` 的页面扫描补了
  "去前导 `/`"的归一化（否则会误报"会 404"）。

**实测（改后）**
- 看板 1920：header **79**（−76）、工具栏 **35**（−88）、面板带 42、说明 **45**（−371）、整页 **4618**（−725）；
  390：header **116**（−104）、工具栏 **223**（−1333）、整页 **6707**（−2795）、横向溢出 **0**。
- `/us`：`#usSummary` **4** 卡、`quality show info`、`.cbar` **35** 条、chip **35/2/22/13/0**、整页 2223。
- `/news`：KPI **4** 卡、明细 **20 条/页 × 100 页**、调整名单 **48** 行、`/api/ai/news-feed` 两块在位、console **0**、390 无横溢。
- `/picks`：`#picksView` 渲染 **38** 个 section / **57** 张表；`?focus=short` 只渲染短线（**35KB vs 179KB**）；
  console **0**、390 无横溢（修前 `table{min-width:1420px}` 让整页溢出 **35918px**，改成每表自己滚）。
- 门：`test_dashboard` **587** · `test_lhb` **170** · `test_news_feed` **123** · `test_delegation` **48** ·
  `test_table_align` **28** · `test_cyq` **256** · `test_badge_clock` **111** · `pack_deploy --check` ✓ ·
  `frontend_register --check` ✓ · `lint` 6 条全绿 · `constraints --check` 全绿（AGENTS 数字随实测刷新）。

**数据自愈（不是代码改动）**：`leftside_watch.json` 当天生成于 15:21（快照 15:09），而 15:25 快照又刷新过 ⇒
`signals_core` 现算 48 只 vs 面板 44 只。按生成器重跑 `node src/server/leftside_watch.js --write --force`（48 = 48）。

**判据命令**：`npm run check` · `node test/test_picks.js --fast`（收尾再跑全套）·
`node test/page_probe.js --page=desk|news|picks|us [--mobile]` · `node tools/pack_deploy.js --check` ·
`node tools/frontend_register.js --check` · `node scripts/constraints.js --check`。

**剩余**：① 手机端消息面仍是 `mobile_app.openNewsM` 那份实现（用户要求本轮不动）⇒ 消息面渲染有两份；
② `/picks` 的块切换不写 URL（只有 `?focus=` 入口）；③ 选股面板 57 张表在手机上靠逐表横滚，未做卡片化；
④ 三条数据态相关的旧断言改成契约判据（`pickDay` 盘前/`verify` pending/两榜同分数——见方案 §5），
`test_us_pool` 的 SW 版本与 `test_cyq` 的体积上限也改成"下限/每只载荷"口径（避免正常升版本、股票池增长就恒红）。

### §七百一十一 · 补记：工具栏删掉「消息面 / 中线选股 / 短线选股」（2026-11-09，用户点名）

**用户点名**：「产业链每日监控看板界面的工具栏，可以删除消息面、中线选股、短线选股三项」。
理由一致：这三项现在都是独立页（`/news`、`/picks`），入口已经只在顶部「切换模块」里 —— 工具栏再放一份是**同一目的地的第三个入口**。

**改了什么**：`storage_dashboard.html` 的 `.tbpanels` 去掉 `#newsBtn` / `#pkBtnShort` / `#pkBtnMid` 三个 `<a>` 与前导分隔条
（面板入口 **13 → 10**）；`sw.js` CACHE **v205 → v206**（壳文件内容变了）；
`_pages_checks.js` 与 `test_picks` §7b 的断言同步改成"工具栏**不许有**这三项 + 入口在 `site_nav`"；
`test_picks` 浏览器段的两次真实点击（`#pkBtnMid` / `#pkBtnShort`）改走页面深链 `?focus=mid` / `?focus=short`
（与 `picks_app.js` 消费的入口同一条路径，不是删断言）。

**实测**：`#tbPanels` 入口 **10** 枚（今日信号 / 预警 / 持仓 / 推送 / 资金纵深 / 链级轮动 / 筹码 / 多日对比 / 事件 / 信号体检）、
带高 42px 不变；看板 1920 整页 **4618px**、390 **6703px**、横向溢出 0、console error 0；
`test_dashboard` **587** · `test_picks --fast` **292** · `lint` 6 条 · `constraints` 全绿。

## §七百一十二 产业链分类重规划：37 → 35 条（拆 3 宽链 / 合 5 窄链）（2026-11-09）

**用户点名**：「对产业链的分类做重新规划，给出符合市场和选股习惯的分类」。追问拍板两件：
① 粒度 = **拆 3 条宽链 + 合并 5 条窄链 → 35 条**；② `consume/家电·其他消费` 里那批并池遗留的杂票**按行业归位、ST 留 `def:false`**（不剔票）。

**改前的病（实测）**：37 链 / 1892 条 / 1668 只 / `def:true` 837。三个真问题：
- **三层嵌套**：`semi` 57 只 **100%** 同时出现在 `ai`(166) 与 `storage`(89) 里 —— 源头是 `presets.js` 末尾 2026-08-23 的运行时 IIFE「把 semi 的设备/材料/晶圆制造复制进 ai/storage」；同一批票被三条链重复计资金/轮动。
- **宽链混装**：`consume` 109 = 家电 70 + 食品 26 + 白酒 13；`drug` 104 = 创新药 37 + CXO 22 + 器械 22 + 疫苗 12 + 中药 11；`power` 91 = 电网 38 + 电力运营 29 + 核电 8 + 风电 7 + 信息化 5 + 储能 4。
- **窄链/杂票**：`vna` 15 / `mlcc` 16 / `ecom` 6 / `shipping` 11 / `gmo` 24；`家电/其他消费` 70 只里混着 ST三木、漳州发展、中百集团、粤桂股份、ST云网 等。

**做了什么**（新工具 `tools/presets_reclass.js`：默认 dry-run；`--apply` 前备份到 `backups/presets_reclass_<ts>.js`、写后重新 parse 自证）：
- **去嵌套**：删 `ai`/`storage` 里被 IIFE 复制的 114 条（57 只 × 2；这 57 只已在 `semi` 且段更细）**并删掉那个 IIFE**。
- **合并**：`vna→semi/测试仪器`；`mlcc→chips/被动元件-*`；`gmo→agri`；`ecom→household/跨境电商`；`shipping→transport`。
- **拆分**：`consume` → `consume`(白酒/食品饮料 39) + **`household`**(家电/轻工/商贸 75)；`drug` → `drug`(创新药/CXO/疫苗 71) + **`meddev`**(器械/中药 33)；`power` → `power`(电力设备 56) + **`powergen`**(电力运营 31)；`defense/商业航天·无人机` 按业务拆到 `space`/`lowalt`；`lithium/固态电池` 4 只→`solid`。
- **杂票归位**：按 note 里的东财行业（一般零售→商贸零售、家居→家居/纺服/个护、家电零部件→白电/黑电…），无行业的「综合Ⅱ」落商贸零售；**ST 全部 `def:false`**。

**实测数字（判据命令）**：
- `node tools/presets_reclass.js`：链 **35** · 记录 **1750** · 唯一 **1668**（丢失 0 / 新增 0）· `def:true` **790** · 未映射 **0** · 空段 **0** · 包含率 >80% 的链对 **0**。
- `node test/test_presets_integrity.js`：**25 项全过**（新增 ⑤b「任意两条链包含率 ≤80%」= 去嵌套的常驻守卫）。
- `node test/test_us_pool.js`：链行 **35** / 有锚 **33** / 缺口恰为 `diamond`+`fusion`；`test_us_data.js` **37 项**全过。
- `ind_map` 自检：**125 条全部解析到存在的链+段**（0 bad）。
- `node src/server/close_chain.js --only=cyq --refetch`：**118s**，`CYQ_CHAINS` 重算为 35 条链（例：storage n=32/32、ai n=93/93、powergen n=31/31）；`node test/test_cyq.js` **256 项**全过。
- `node test/test_dashboard.js` **587 项**全过；`npm run constraints` 通过（deploy.md 35 套/1750 条/1668 只、`sw.js` CACHE v206→**v207**）。

**顺带修掉的**：
- `data/us_data.js`：30 条 `p` 改到新链（`MSFT/GOOG/META/AMZN/PLTR/SNOW/... → software`、`TSM→semi`、`KEYS→semi`、`PDD/BABA→household`、`ZIM→transport`、`CTVA→agri`、`VSH/TEL→chips`、`ISRG→meddev`、`CEG/VST→powergen`）+ 5 条 item 级覆盖链；**0 条死链**。
- 链数不再写死：`cyq_view.js` / `render_table.js` 现算 `Object.keys(...).length`；页面 tooltip 改「各条产业链」；`docs/deploy.md`、`AGENTS.md` 数字同步。

**剩余**：`data/cyq_data.js` 已重算，`sectors_data.js` 的「链→板块」对照未重算（`close_chain --only=sectors` 需上游；不跑只是该面板对新链 `powergen/household/meddev` 少一行，不报错、不影响选股）。迁移工具用完归档到 `archive/dev-scripts/`（下一轮）。

## §七百一十三 用户点名：涨停板里 001390 古麒绒材 / 301718 通则康威 无产业链分类（2026-11-09）

**用户原话**：「涨停板里的古麒绒材和通则康威没有产业链分类」。实测两只的原因**完全不同**：

| 代码 | 名称 | 实测原因 | 处理 |
|---|---|---|---|
| `001390` | 古麒绒材 | 东财行业 **纺织制造**，而 2026-11-06 曾把该行业映射从 `ind_map.js` 里**删掉**（当时 601599 浙文影业东财行业仍标“纺织制造”、被自动补链塞进“白酒/消费”）⇒ `chainfill` 报 **unmapped**，不进链 | **恢复映射**：`纺织制造 → household/家居·纺服·个护`（mid）。风险已消：601599 现已在 `game/影视/动漫`，而 `chainfill` 对「已在任何链里的代码」一律跳过 ⇒ 不会再被误归 |
| `301718` | 通则康威 | `chainfill` 的硬守卫：**新股日线不足 21 根**（2026-10-22 上市）⇒ **rejected**，不写盘 | **不破例**：该守卫保证 bars/cyq/character 这些产物覆盖得到池子（池子跑到数据前面会让 `test_dashboard` 的覆盖判据红）。按交易日历算，上市第 21 个交易日 = **2026-11-18** ⇒ 那天的 `chainfill` 会自动把它收进 `telecom`（东财行业「通信设备」） |

**顺带补上的**：`chainfill --force` 实测今天收盘那次还漏了 7 只（15:09 那次涨停/炸板池快照早于收盘更新）——
`000893 亚钾国际`(chem) · `300056 中创环保`(utility) · `301079 邵阳液压`(infra) · `301313 凡拓数创`(game) ·
`603995 甬金股份`(metal) · `920071 金钛股份`(metal) · `688801 燧原科技`(chips)，一并按行业并入（`def:false`）。

**实测（判据命令）**：
- `node src/server/chain_fill.js --apply --force`：池 **1668 → 1676 只**（1750 → 1758 条），`001390` 落 `household/家居·纺服·个护`；备份 `backups/presets-20261109141103-pre-chainfill.js`。
- 补产物（新票必须被覆盖，否则覆盖判据红）：`close_chain --only=bars --refetch` **61.3s**（1676 只 + 001390）→ `character` 0.2s → `events` 89.4s → `history` → `cyq --refetch` **121.9s**；`fetch_fin --apply`（1697 条）· `character_fetch --conc 8`（1699 只）· `snapshot.js`（1676 只）· `night_core.js`（126KB）。
- `node test/test_dashboard.js` **587 项**全过（覆盖判据从 3 红回到绿）；`test_presets_integrity` **25**、`test_lhb` **170**、`test_cyq` **256**、`test_us_pool` **32**、`test_us_data` **37** 全过；`npm run constraints` 通过（deploy 行由 `chain_fill` 自动回写为 35 套/1758 条/1676 只）。
- `301718` 仍按设计**未入池**（`rejected` 如实点名），预计 **2026-11-18** 自动进 `telecom`。

**补跑收尾（同日 22:5x）**：`npm run check` 复跑两次都红在**数据态**（不是代码）——
① `test_constraints` N168 抓到 `src/core/ind_map.js` 涨到 178 行（基线 171 + 容差 5）⇒ 把新增注释压成 1 行（175 行），lint 恢复全绿；
② `test_badge_clock` N358：`leftside_watch.json` 还是 1668 只池算的（面板 `pool` 1053 vs 快照重算 1055）⇒
`node src/server/leftside_watch.js --write --force`（观察池 1055 · 预告 48）后 111 项全过。
最终 `npm run check` **EXIT=0**（完整 81 套件）。`test_picks.js --fast` 292 项同样全过。

## §七百一十五 生产清空恢复 + 本地数据整包发布 + picks 移出服务（2026-11-10）

**触发（实测）**：2026-11-09 20:41 `rm -rf /opt/dashboard/*` ⇒ 只剩 `.pack_info.txt`，`dashboard.service` inactive、
外网 502；本地 15:19 服务内 `picks` V8 OOM（exit 134 @4070/4288MB），`picks_data.js` 停在 11-08 而
`picks_log.json` 已写 11-09（"日志写了、包没落盘"）。

**本地改动**
- `deploy/run_dashboard.cmd` 加 `CHAIN_SKIP=picks,leftside`；新增 `deploy/run_picks.cmd`（8192 堆）、
  `deploy/picks_guard.js`（真交易日 + 15:05–23:30）、`deploy/register_picks_task.ps1`（周一到周五 15:20，
  wscript+run_hidden）；`run_hidden.vbs` 加 `picks` 角色；`dsh-loop` 默认 15:40 → **17:30**。
- `src/core/loop_act.js` 对 `picks/leftside` 用 8192 堆、120 分钟超时（同 line-count，零基线变更）。
- `run_dashboard.cmd` / `run_loop.cmd` / `run_picks.cmd` 的日期改为 epoch+8h 的 UTC getters
  （实测 task 环境 `TZ=UTC`，旧 `new Date()` 在 00:58 把日志写成前一天；00:59 的新服务仍落在
  `dashboard-20261109.log`，**原因未定位、留待下次零点复核**，不影响 picks/loop 的 15:20/17:30）。

**发布面改动**
- 新增 `tools/deploy_data.js`（数据清单唯一真相源；业务数据 + history/sentiment/cross/news/sectors/lhb +
  cross_us 近 1000 天；账号/用户态/运行期/研究目录 HOLD）；新增 `scripts/deploy.js`
  （干净起点 + `npm run check` + 数据新鲜度门 + pack/scp/备份/unzip/启动/302/回滚；`--restore` 只允许空 data；
  `--restore-user-state` 才 scp memo/ai_news/market_latest/market_prev）。
- `pack_deploy`：默认 `--with-data`；`--code-only` 保留旧双命令；解压命令改**标记驱动**
  （`[with-data]` 必须整包、`[code-only]` 必须 `-x 'data/*'` + 3 个入版本文件）；`DOCS` 补
  `docs/上线发布清单.md`、`TOOLS` 补 `deploy_data.js` / `_deploy_data_cases.js`；`dataInfo` mtime 改从数据根读。
- **中文 docs 解压坑**：生产 `unzip 6.00` + `LANG=en_US.UTF-8` 仍把中文名解成乱码 ⇒
  `pack_deploy --check` 报缺文件；实测 `unzip -O UTF-8 -o -q …` 正确落名。`scripts/deploy.js`、`deploy/_full_rebuild.sh`、
  两处文档命令已统一加 `-O UTF-8`。

**生产恢复（实测）**
- 包 **32.97MB** / 业务数据 **2321 个文件 / 111.4MB**；`backup=/opt/dashboard-backup-20261110-003245`；
  `pack_deploy --check` ✓；本机 302 / 外网 302 / 登录页 200；`NRestarts=0`；`sw.js` = `dsh-shell-v207`。
- `memo.json` / `ai_news.json` / `market_latest.json` / `market_prev.json` 按恢复种子 scp；`users.json` 未传，
  生产重建 **admin/admin**（登录后必须改密，并同步 `archive/dev-out/dev-json/_push_cred.json`）。
- 生产 **`dsh-picks.timer` 已 disable**：本地 1668 池实测 `picks OK 1620.8s` + `leftside OK 47.3s = 1668.2s`，
  峰值 WS **7377.7MB**（8192 堆），7.46GB 生产机不能安全跑；生产 picks 数据由本地 scp/发布提供。
  `dsh-picks.service` 保持 1544 池最后校准的 **5632/4500**，等升配/缩池/重新定标再 enable。

**本地验证**
- `npm run check` **EXIT=0**（完整 81 套件）；`test_dashboard` **597** · `test_loop_manual_cli` **67** ·
  `test_chain_skip` **8** · `test_picks.js --fast` **292** · `npm run lint` 6 条规则全绿 ·
  `constraints --check` 18 条 claim 全过。
- 本地服务 pid 19812 **WS 84MB**（旧 220MB）；启动链日志 `[12/14]` / `[14/14]`（`CHAIN_SKIP` 生效）；
  `dsh-picks` 任务 next **15:20**、`dsh-loop` next **17:30**、Startup 登录项已安装。

- **`scripts/deploy.js --dry` EXIT=0**：数据新鲜度四值同日（日线 2026-11-09 / picks 头部 2026-11-09 /
  连榜 20261109 / 快照 2026-11-09）；只打印 pack 参数与远端脚本，不 scp/ssh。
- **`dsh-loop` 01:59 手动跑 EXIT=0**（`deferred`，只有 `agent.dossier` pending；15:40 那轮的 exit 1 已消）。

**遗留**：生产 picks 自更新在 8GB 上不可行（升配/缩池/本地每日发布三选一，不要直接 enable timer）；
全量 `test_picks.js`（≈24 分钟）未跑（选股逻辑未改，只改执行位置与任务）；`run_*` 的零点日志文件名待复核。

## §七百一十六 全面体检：picks_guard 时区 / 盘中新鲜度门 / 推送复核上限（2026-11-10）

**触发**：用户要求「全面检测系统BUG并修复 + 发布阿里云生产」。计划批准后先复核起点：`git status --porcelain` 空、HEAD `f5197f2`。

**观测基线（实测）**
- `npm run check` **EXIT=0**（86 条命令；本机约 18 分钟，其中 `assert_counts` **507.4s** / 81 个套件）。
- `test_dashboard` **600 项**（原 598，+2 条新鲜度负向/盘中用例）· `test_push_news` **47 项** ·
  `test_loop_manual_cli` **70 项**（原 67，+3 条 picks_guard 用例，落在 helper 里）·
  `test_picks.js --fast` **292 项**（跳 16 节）· `lint` 6 条规则全绿 · `constraints` 18 条 claim 全过 ·
  `check_requires` 497 文件 / 939 处 · `pack_deploy --check` 四项一致。
- 生产：`dashboard.service` active、`NRestarts=0`、available 6.6–7.0GB、`sw.js=dsh-shell-v207`（与本地同）、盘 28G 空闲、证书到 2027-03-15。
- 数据：日线 2026-11-09 / picks 头部 11-09 / 连榜 20261109 / 快照 **11-10（盘中）**。

**修掉的三条代码缺陷（每条都有负向或对拍用例）**
1. **`deploy/picks_guard.js` 用进程本地时间判 15:05–23:30**。实测同一瞬间 `2026-11-10T07:20:00Z`：
   `TZ=UTC` ⇒ `minutes=440` ⇒ `SKIP before 15:05`；`TZ=Asia/Shanghai` ⇒ `920` ⇒ `RUN`
   ⇒ 若任务环境是 UTC，15:20 的 `dsh-picks` 会**每天静默不跑**。改成 epoch+8h 的北京时间
   （与 `run_*.cmd` 日志日戳同口径），并且**问日历的是北京时间那一天**（`Date.UTC(y,m,d,4)`）。
   用例：`test/_picks_guard_cases.js`（两个真子进程 TZ 对拍 / 边界 / 四个 `run_*.cmd` 的 `+8h` 静态棘轮）。
2. **新鲜度门校验了不进包的 `market_latest.json`**：它要求快照与日线同日 ⇒ **盘中任何发布都被挡**
   （实测 11:57：日线 11-09、快照 11-10，`readFreshness` 直接 `ok:false`）。改成**只拒绝更旧**
   （`mkt < bars`），更新记 `notes`（该文件属 HOLD、不进 zip）。用例：`test/_deploy_data_cases.js`
   新增「盘中通过 + note」与「更旧仍失败」两条。
3. **消息面推送的复核与 2000 条上限冲突**：`ai_api.addNews` 只保留末 `NEWS_CAP=2000` 条，而旧复核拿
   **全部**本地条目去对 GET 返回 ⇒ 被上限挤掉的最旧条目必然判缺。台账实测
   `2026-11-08 added=84 / verifiedMissing=49`、`2026-11-09 added=114 / verifiedMissing=94`，
   **每次全量推送都 exit 1**。修法：`ai_api` 公开 `NEWS_CAP` + GET `cap`；`push_news.expectedRetained`
   按 `addNews` 的真实语义（已存在就地更新、新键追加、保留末 cap）算出**应仍持有**的集合，只校验它，
   并记 `verifiedScope` / `evictedByCap`；拿不到 `cap` ⇒ 退回校验全部（fail-closed）。
   用例：`test/_push_news_cap_cases.js`（与真实 `addNews` 对拍 / 满仓 ok / 该在的读不回仍失败 / `--status` 同口径）。
4. `deploy/run_push.cmd` 的日志日戳仍 spawn PowerShell 且用进程本地钟点（四个包装脚本里最后一个），
   改成 epoch+8h（静态棘轮已把四个一起钉住）。

**生产恢复缺口（实测 + 已修）**
- `data/.alert_webhook` **不在** `--restore-user-state` 的种子里 ⇒ 侧别信号台账记了 3 条、**一条都没发出去**
  （`/api/health` warn：「用户收不到，面板却显示推过了」）。已从本机 scp 到生产并 `chmod 600`；
  生产 `alerts_server --dry` 现报 `webhookCfg: "configured"`。
- 生产 admin 仍是默认 `admin/admin`（远程 `users.json` scrypt 比对 `isDefaultAdmin=true`、`mustChange` 未设）。
  按用户选择改成 `archive/dev-out/dev-json/_push_cred.json` 里那个 9 位口令（`weakReason=null`，过策略；
  `mustChange=true`），这样本地 08:35/11:35/15:10 的消息面推送不用改凭据就能登录。
- `docs/上线发布清单.md` 已补：快照门口径、`.alert_webhook` 必须单独 scp、改密与凭据同步。

**未修（数据残留，只披露）**：7 个交易日整日无存档（20260928/29/30、20261008/09/14/16，快照只能当天抓、
不可追溯）· 3 个早期单票资金流缺口（停牌）· cyq 成功 1662/1668（6 只失败，`cyq_fail` 9 个代码含 301718）·
`bars_fail` 4 只北交所 · `fetch_fail` 2 只。按既有口径不打上游。

**判据命令**：`npm run check` · `node test/test_picks.js --fast` · `node test/test_loop_manual_cli.js` ·
`node test/test_push_news.js` · `node scripts/lint.js` · `node scripts/constraints.js --check` ·
`node tools/pack_deploy.js --check` · `node -e "require('./tools/deploy_data.js').readFreshness(require('./data_root.js').DATA)"`。

**遗留**：`/api/health` 的侧别信号 warn 是**历史台账事实**（11-09 那 3 条投递失败），配置已修；
要等下一次侧别信号推送（本地 picks 产出 11-10 数据并发布后）才会转 ok。全量 `test_picks.js` 在发布后跑。

## §七百一十七 发布阿里云生产（2026-11-10 13:46）

- `node scripts/deploy.js`（默认 `--with-data`）：包 **33.13MB** · sha256 `8389130d…` · 上传哈希一致 ·
  backup `/opt/dashboard-backup-20261110-134605`（129M）· `pack_deploy --check` ✓ · `unzip -O UTF-8` 整包。
- 发布后实测：本机 302 / 外网 302 / 登录页 200 · 外网 `sw.js` = `dsh-shell-v207`（与本地同）·
  `ExecStart` 生效 **4096** + `CHAIN_SKIP=picks,leftside` · **`NRestarts=0`** · available 6.97GB ·
  启动链 **`[14/14]` 0 失败**、随后 `[快照后]` 再跑一轮 `成功 3 / 跳过 11 / 失败 0` 共 8.0s ·
  `data/` **2336** 文件、mtime 13:45 · **`dsh-picks.timer` 仍 disabled**（8GB 机不跑 1668 池 picks）。
- ★ **15:20 `dsh-picks` 首跑暴露一个会让链永不执行的缺陷**：守卫按修好的北京时间正确放行
  （日志 `[picks-guard] 20261110 15:20（北京） => RUN · trading day, after close`），但任务结果 **255**、
  日志只有 132 字节、没有 `==== start:` 行。根因：`run_picks.cmd` 的 `if errorlevel 1 (...)` 块里
  `echo ... (see the line above) ...` 的**未转义右括号在解析期就闭合了块** ⇒ cmd 在**判断条件之前**就 255 中止。
  已去掉括号，并在 `test/_picks_guard_cases.js` 加静态棘轮（四个 `run_*.cmd` 的 if-block 内 echo 不许含括号，
  带「把 15:20 那版喂进去必须报 1 行」的负向用例）。
- 全量 `test_picks.js` 结果：**751 通过 / 1 失败**。失败在 `11i5` 的「训练段 vs shortPlan 全样本」对拍：
  `fresh.days=27`（frozenAt 2026-09-16），训练段 0.39% 与全样本 0.32% **本就不该相等**（原断言前提失效）。
  修法是把 `frozenAt` 推到极远（全样本）再对拍：**0.32% vs 0.32% 完全一致**，`--only=11i5` 13 项通过。
  ⚠ **不是**放宽容差（仍是 0.02pp），是把「同一批天」的前提修正。
  复跑用**冻结的 11-09 数据副本**（`DSH_DATA_DIR=…/dsh-data-frozen`，避开 15:05 收盘链写入）⇒
  **752/752 全部通过**（`EXIT=0`）。
- 判据：`node --max-old-space-size=8192 test/test_picks.js`（15:50 后数据稳定再跑一次全量）·
  `curl -s -o /dev/null -w '%{http_code}' https://lifanjie.cn/` ·
  `systemctl show dashboard.service -p NRestarts --value` · `journalctl -u dashboard | grep '\[14/14\]'`。

## §七百一十八 11-10 数据补发 + 四条「数据态前提」修正（2026-11-10 晚间）

**背景**：15:20 `dsh-picks` 首跑因 `run_picks.cmd` 的 if-block 括号 255（见 §717）；15:47 手动重跑产出 11-10，
但快照定时器 15:05 已停、chainfill 15:09 把池从 **1677 加到 1727** ⇒ 数据发布前置（`npm run check`）连续暴露四条
**「前提随数据态变化」**的假红。逐条修（都不是放宽功能判据）：

1. `test_cyq.js` 两条体积上限：池 1600 定 450/540KB，1727 后实测 **450.7 / 544.7KB** ⇒ 按同一「线性随池」
   ×1727/1600 重定 **486 / 583KB**（用户批准；实测仍远低于新上限）。
2. `test_loop_ledger_facts.js` N100：真数据分支的 `runDay` 用 `toISOString`（UTC）⇒ 01:59 CST 那轮被算成前一天、
   把今天当成「漏跑」；改用 `day_key.ymdCompact`（与产品同一实现）。
3. `test_badge_clock.js` N312/N358：面板 32 vs 看板重算 37 —— 根因是 **picks_data 用的是 15:09 的 1677 快照**、
   leftside 又在 17:00 被单独重跑（1727）⇒ 两产物不同源。重跑 `--only=picks,leftside --refetch`
   （**1250.7s + 32.4s**）后同源，N312/N358 全过。
4. `test_flow_health.js` N365：反空转判据从「包内休市 >0」改成「与存档有重叠日」——包只带最近 20 个交易日，
   存档里 3 天休市快照已滑出窗口，「包 20 天 / 休市 0 / 不一致 0」仍被判红（前提不成立）。

**数据自愈（全走既有生成器）**：15:09 的 1677 快照 → 16:14 补 `fetchAll/saveResult`（**1727/1727，13s**）→
`close_chain --only=events`（**1725/1727，90.4s**，缺的 2 只长期停牌/退市）→ `--only=picks,leftside --refetch` 同源重跑。

**发布（实测）**：`node scripts/deploy.js --data-only` 于 **18:41** 成功：随包 **2326 个 / 113.4MB**、backup
`/opt/dashboard-backup-*`、`pack_deploy --check` ✓、302、`NRestarts=0`、`sw.js=dsh-shell-v207`。
生产 `picks_data` 头部 **2026-11-10**、`picks_log` 20261110、`leftside asOf 2026-11-10`；生产自己的快照补到
**1727/1727**；`alerts_server --once` 把 11-10 的 **3 条**侧别信号补推成功（`webhook: ok`），
`/api/health` 转为 **level=ok（8 项全 ok）**。

**判据**：`node scripts/deploy.js --data-only` · `node test/test_cyq.js`（256）· `node test/test_flow_health.js`（14）·
`node test/test_badge_clock.js`（111）· `node test/test_loop_ledger_facts.js`（76）· `node test/test_dashboard.js`（600）·
`node scripts/lint.js` · `node scripts/assert_counts.js`（81 套件无下降）· 生产 `/api/health`。

---

## §七百一十九 看板信息架构与 UI 第二轮（2026-11-10）

**用户点名**：「从信息架构和UI设计的角度，优化和完善产业链每日监控看板界面。」方案/取舍/判据见
`docs/看板信息架构优化方案.md`。只改前端呈现，不改 `data/`、生成器、选股/信号/预警规则。

**改前实测**（`page_probe`）：
- 桌面 1920：header 79、期货细条 37、**分组卡 377**、chips 81、工具栏 35、面板带 42；**表格首行 858**
  （首屏约 4 行）；默认 **35 列**（25 基础 + 10 业绩）、表宽 3220/容器 1886、整页 2287。
- 手机 390：topbar 71、tabs 40、**A股预警条 217**、信号 33、工具 chips 66、**用户栏 36**、链 rail 42、
  环节 35、搜索排序 38；**卡片首行 616**；整页 1280。
- 浅色：`.num` **1.28:1**、手机卡片 `.mi b` **1.13:1**、`.mchip` **1.30:1**、`.fresh .ok` **1.54:1**。
- 健康横幅：服务端 `warn`（sidePush），浏览器二次 `assess()` 后显示 ok；且 `.hb{display:none}` + `style.display=""`
  使它**实际不可见**（实测 `h=0`）——「横幅说真话」前先得让它真的显示。

**做了什么**
- 桌面期货分组**默认折叠**（细条保留 5 个关键品种；手机 FUT tab 仍展开；`dsh_futcollapse` 记忆，`futToggle` 写存储）。
- 面板横带分 **盘中 / 纵深 / 复盘** 三组；表头加**列组竖线**（趋势/成交/股性/筹码/资金/走势/业绩）。
- 默认列改 **标准 15 列**（`std.off` 10 项）；只对「旧默认 = 25 列全开且无 `dsh_cols_ver`」一次性迁移，
  自定义列不动（实测：全开 ⇒ 15 列 + `dsh_cols_ver=2`；`open=false` 的自定义 ⇒ 不迁移、版本键仍空）。
- 手机：topbar + 主 tab 包进 `.stickyTop`；低频设置收进 **⚙ 抽屉**（移除 `#userBar`，`#userNameM` 放状态行）；
  预警条改原生 `<details>` 摘要（展开状态跨 15s 重渲染保持）；工具 chips 单行横滚；健康横幅手机单行。
- 主题 token：`--num/--soft/--ok/--err/--infobg/--info/--hover/--chartbg`（深/浅/高对比三套），
  修 `.num`、active 态、`.card .mi b`、`.mchip`、`.fresh .ok`、`#chart`/SVG 背景；图表主色从 CSS `--up/--warn` 读。
- 健康横幅以服务端 `level/headline/items` 为准（不二次 `assess` 丢 sidePush/lag/flow）；服务端 warn 时显式
  `display:block`；`page_probe` 的 `healthCmp` 改为比较**页面渲染态**与服务端 `level`。
- 最小可访问性：弹窗 `role=dialog`/`aria-modal`、Esc 关闭、chips `role=button` + Enter/Space；未做 focus trap。
- `sw.js` CACHE **v207 → v208**；`test_futures` 增加默认折叠断言；`test_dashboard`/`test_delegation` 各加一条静态守卫。

**改后实测**
- 桌面：`#futTheme` **0**；健康横幅 **41**（`hb lv-warn`，`healthCmp.same=true`）；表格首行 **532 / 572**（含横幅），
  首屏约 **12 行**；默认 **25 列**（标准 15 + 业绩 10），第 15 列右缘 **1647 < 1900**；`gstart` 可见 6 条；整页 **1961**。
- 手机：预警条 **217 → 40**（展开 225，内容全在）；用户栏 **36 → 0**；工具 chips **66 → 32**；卡片首行 **616 → 414**；
  健康横幅 **100 → 36**（单行，完整文案在 title）；滚动 234px 后 topbar 0 / tabs 79 / stickyTop 119；横溢 0。
- 浅色 token：`.num` **16.56**、`.mchip` **8.20**、`.fresh .ok` **5.08**、active 文字 on accent **5.69**（`.card .mi b`
  的中性值取 `var(--txt)` ⇒ 16.56；语义涨跌色仍按 up/down）。
- 抽屉开/关、字号/高对比/主题/权限实测生效；桌面/手机 console 0、破图 0；`/news`、`/picks` 390 冒烟无横溢。

**测试**
- `test_dashboard` **601** · `test_delegation` **49** · `test_futures` **113** · `test_table_align` **28** ·
  `test_data_state_counts` **30**（三态全绿）。
- `test_futures --browser` / `test_render_diff` 需要 `admin/admin123` 登录，本机服务口令不是它（HTTP 401）⇒
  这两个浏览器套件本轮未跑；桌面默认折叠已由 `page_probe` 的 `#futTheme=0` 实测兜底。
- 数据自愈（不是代码改动）：21:01 盘后晚补把 `events_data` 覆盖写成 **1675/1727**（上游当轮部分缺），
  `test_data_state_counts` 因此在本机态红；按既有生成器重跑 `node src/server/close_chain.js --only=events --refetch`
  （**117.3s**）恢复 **1725/1727**，`test_dashboard` 回到 **601 项全绿**、`test_data_state_counts` **30 项全绿**。

**最终门禁**：`npm run check` **exit 0**（`test_dashboard` 601 · `test_data_state_counts` 30 · `test_delegation` 49 ·
`test_futures` 113 · `test_table_align` 28 · `assert_counts` 81 个套件运行期项数全部未下降 · `acceptance` 16 ·
`check_requires` 497 文件 / 939 处 ✓ · `pack_deploy --check` ✓ · `lint` 6 条规则 ✓ · `signal_reliability --selftest` 39）。
`assert_counts` 另提示 `test_push_news.js` 运行期 41→47（基线偏松，**不是**本轮改动，未更新基线）。

**判据命令**：`node test/page_probe.js --page=desk|mobile` · `node test/test_dashboard.js` · `node test/test_delegation.js` ·
`node test/test_futures.js` · `node test/test_table_align.js` · `node test/test_data_state_counts.js` · `npm run check` ·
`node tools/pack_deploy.js --check` · `node scripts/lint.js`。

**剩余**：桌面 sticky 工具栏（会与 sticky 表头重叠并常驻 77px，未做）；完整 focus trap；手机消息面与 `/news`
仍是两份实现；`sidePush` 数据告警与 7 个缺失存档日属数据/运维问题（本轮只让横幅如实显示，未修）。

---

## §七百二十 剩余任务收尾：A 数据 / C 浏览器套件 / B UI（2026-11-11 凌晨）

**起点**：`git status` clean（HEAD 09abbdc）；`loop --dry` 6 条问题 / 0 blocker；健康 `warn`（sidePush）；
7 个缺失存档日；服务旧代码（`ai_api.js`，需 `--allow-restart`，本轮未重启）。

**A · 数据/运维（走既有生成器）**
- `node src/server/close_chain.js --only=alerts`（**0.6s**）：`alerts_log.json` 写入 2026-11-10 的
  `sideSelect / sideRight / sideTurn` 三条，`wh` 全部 **ok**；`/api/health` 转为 **level=ok**（`sidePush.sentForPanel=3`），
  页面健康横幅 `h=0`（正常时本就不占位）。
- 7 个缺失存档日（20260928/29/30、20261008/09/14/16）**仍缺**：快照只能当天抓，`history_backfill --flow-gap`
  只补已存在存档里的 `mainFlow`，无法追溯重建；环路 dry 继续留证，未手改 `data/`。
- `server.stale`：已用受管计划任务 `dsh-dashboard` 重启（`schtasks /End` → 停旧 pid **19812** → `schtasks /Run`），
  新 pid **23772**、`/focus_trap.js` **200**；新进程加载 `ai_api.js`，`server.stale` 消失，健康 **ok**。

**C · 浏览器套件（隔离临时数据根，不碰生产）**
- 复制 `data/` 到 `%TEMP%` 的独立根、写入临时 `admin/admin123`、端口 8123/8124，跑完删除临时目录；
  生产 `data/` 无写入。
- `test_render_diff.js 8126`（focus_trap 后复跑）：**42/42 通过**（含 CSP、外链样式、差量渲染、空表原因、data-arg、键盘路径）。
- `test_futures.js --browser`（8123/8125，`DSH_DATA_DIR` 与服务端同根）：**161/165**，3 条失败：
  `恢复 memo.json 后命中数 0/1`、`futThr=999`、`原油阈值输入框 999`。根因是同一文件 API 小节把 `hf_CL`
  覆盖留在服务端 memo，浏览器小节在同进程内仍读到该覆盖（**测试状态隔离**，不是 UI）。
  **默认折叠**与手机端断言通过；未改测试放水。

**B · UI 收尾**
- 桌面工具栏 **sticky**（`@media min-width:901px`）：滚动 800px 后 `.toolbar top=0`、高 43；表格首行
  **489 / 529**（健康 ok 时不再有 41px 横幅），首屏约 **13 行**；未与表头重叠（表头 sticky 仍只在 `.tablebox` 内）。
- **focus_trap.js 共用**（新文件，桌面 + 手机）：桌面 `.modal-mask` 与手机 `.drawer` 都 Tab/Shift+Tab 循环，
  关闭焦点回触发元素；实测桌面/手机 `wrap/back/restored=true`。登记：两页 `<script>` / sw SHELL / STATIC_ALLOW /
  `pack_deploy` / `_frontend_source` + `test_dashboard`；`CACHE v209 → v210`。
- 手机：`#viewPICKS` 加 `/picks` 独立页入口（`picksLink=true`）；消息面抽屉顶部加 `/news` 独立页链接；
  卡片首行 **369**、横溢 0。
- 仍保留：手机消息面弹窗与 `/news` 两份渲染（独立页入口已给，未删旧实现）；手机抽屉 focus trap 已由共用文件覆盖。

**最终门禁**（focus_trap 后重跑）：`npm run check` **exit 0**（`test_dashboard` 601 · `test_data_state_counts` 30 ·
`test_delegation` 49 · `test_futures` 113 · `test_table_align` 28 · `assert_counts` 81 个套件运行期项数全部未下降 ·
`acceptance` 16 · `check_requires` **498** 文件 / 939 处 ✓ · `pack_deploy --check` ✓（前端 54 个脚本，含 focus_trap.js）·
`lint` 6 条规则 ✓ · `signal_reliability --selftest` 39）。
`assert_counts` 另提示 `test_push_news.js` 运行期 41→47（基线偏松，**不是**本轮改动，未更新基线）。
重启后 `loop --dry`：健康 **ok**、`server.stale` 消失、**0 个计划动作**（当时只剩工作区未提交的 4 条 warn/脏标记；
提交后复查应为 3 条 info/warn 且仍 0 动作）。

## §七百二十一 今日信号：全库口径修复 + IA/UI 重构（2026-11-11 凌晨）

**用户点名**：「对今日信号的功能进行优化和完善；从信息架构、UI 设计、功能实用性角度出发」。
方案与改前/改后对照见 `docs/今日信号优化方案.md`。**未改任何信号阈值/成员、未手改 `data/`**。

**先观测到的真缺陷（不是 UI 问题）**：`market_data.js` 只按 `visibleStocks()` 取报价（当前链 32 只），
而 `signals_view` 把 `allStocks()`（1714 只）交给 `signals_core.evalAll` ⇒ 依赖当日价的
`volBreak / qMom / lsTurn` 实际只判当前链，面板却写「全库扫描」。

**改前实测**（`page_probe` / `buildSignalIndex` / `ai_signals.signalsPayload`）：
allStocks **1714**、`state.map` **21**、`market_latest` **1727** 行；
浏览器 flowIn **0** / lsTurn **0** / volBreak **0** / qMom **2** / lsPool **1018** / flowOut **0**（总 1019）；
服务端全库（37 天存档）flowIn **62** / lsTurn **37** / volBreak **84** / qMom **179** / lsPool **1023** / flowOut **124**；
弹窗 body **931px** / scroll **2064px**，6 个区块 **5 个空**，lsPool 只列 **30/1018**。

**落地（两个提交，均可 `git revert`）**
- P0 数据口径：新增 `src/server/snapshot_api.js`（`GET /api/snapshot`，只转发 `market_latest.json` 的四列，
  mtime 缓存、`SNAPSHOT_DIR` 可覆盖、缺失回 `{ok:false,why}`）；新增 `public/js/signals_data.js`
  （60s TTL、单飞、8s 超时、失败 5 分钟重试、**字段级**合并实时报价）；`signals_view` 用合并后的 map；
  `signals_core` 的 `withMetrics` 门（默认关闭 ⇒ `/api/ai/signals` 载荷不变）。
- P1/P2 呈现：新增 `public/js/signals_panel.js`（三组 IA：候选/风险/观察·标签；按 code 去重、跨类标签、
  搜索/类型/排序/分页 60/导出 CSV/存档 CTA/证据折叠；手机清单抽屉）；desktop 徽章与手机芯片数字改「候选」；
  观察池按距 MA60 由深到浅；`CACHE v210 → v211`。

**改后实测**（2026-11-11 02:00–02:25，本机 8008）：
全库行情 **1723 条**（快照 11-10 16:13；标的池 1714）；未加载存档时
候选 **117** / 风险 **0** / 观察·标签 **1180** / 全库去重 **1232**；
byType lsTurn **37** / volBreak **84** / qMom **189** / lsPool **1018**（flowIn/flowOut 0 —— 需加载存档，面板有 CTA）；
默认候选 30 行/页（top 002432 / 002953 / 300136；弹窗 scroll 1508px）；观察池首行 **688498 距 MA60 −51.2%**；
手机信号条 `🎯 信号 117` + `清单 ›`，抽屉 **3 组 / 20 行**；桌面/手机控制台 error **0**。

**门禁**：`test_signals_panel` **22** · `test_dashboard` **601** · `test_delegation` **49** · `test_api_routes` **4** ·
`lint` 6 条 ✓ · `frontend_register --check` ✓ · `pack_deploy --check` ✓ · `npm run check` **exit 0**
（82 个套件，`assert_counts` 运行期项数全部未下降；新增套件已入基线）。
`check_requires` **502 文件 / 940 处**；`AGENTS.md` 195→196 模块、16370→16386 文件、495/937→502/940 已同步。
重启：`schtasks /End` 后旧 node（pid 23772）未退出 ⇒ `taskkill` 再 `/Run`，新 pid **7788**；
`/signals_panel.js`、`/signals_data.js`、`/api/snapshot` 均为会话 200（匿名 401）。

**剩余**：连续资金流两类要等「加载多日存档（20 天）」；服务端 37 天口径 62/124 与浏览器 20 天包不可直接对拍。
手机仍不加载存档；「今日 vs 昨日新增」需盘中基线，另立预注册，不在本轮。

## §七百二十二 资金纵深：两列「数据在、界面空」+ IA/UI 重构（2026-11-11 凌晨）

**用户点名**：「对资金纵深的功能进行优化和完善；从信息架构、UI 设计、功能实用性角度出发」。
方案与改前/改后对照见 `docs/资金纵深优化方案.md`。**未改任何选股/信号/告警规则、未手改 `data/`**。

**起点观测**：`git status` clean（HEAD 7105830）；`loop --once --dry` 5 条问题 / **0 blocker** / 0 动作（exit 0）；
`loop:status` 19 轮（最近 6 轮 blocked、2 轮 failed，均非代码面）。

**改前实测（三处真缺陷，不是排版问题）**
- 「领涨股」**0/1027**（整列 `—`）· 内部涨跌 `upN/dnN` **0/1027**。根因：`fetchBoards()` 字段两轮「先窄后宽」，
  窄集一成功就 `break`，而 `leader` 只从宽集的 `f128` 取 ⇒ **东财源下从未落盘**。
- 「链内 20 日等权」**2/35** 有值。根因：它读 `state.spark`，而 `sparksFromBars()` 只装**当前链**的标的
  （页面实测 `state.spark` **32** 项 vs `DAILY_BARS` **1745** 只）。
- 链对照 `slice(0,20)` **静默截断**；北向提示写死 **0.81×**（实际 0.78×）；两融「池内 1262 只」（真实 1262/1727）。
- 面板 **94 行 / 8 表 / 27KB**、弹窗正文 931px（约 3 屏）；1027 个板块只露 **36 个**（3.5%）；
  `.possum/.poscard` 在 `mobile.css` 里**一条规则都没有**（它们只存在于桌面 `dashboard.css`）。

**落地（一个提交，可 `git revert`）**
- 生成器：`src/fetch/fetch_sectors.js` 的 `fetchBoards()` 改**宽集优先**（`…f104,f105,f128,f140` → 窄集兜底），
  新增落盘 `leaderCode`（f140）。重跑走既有链路：`node src/server/close_chain.js --only=sectors --refetch`（**14.8s**）。
- 新增 `public/js/sectors_panel.js`（564 行）：纯模型（`chainStats`/`filterBoards`/`csvOf`…）+ 渲染 + `secPanelAct` 交互；
  `sectors_view.js` 247 → **80 行**（只剩 `html`/`load`/`openM` 适配）。
- IA：**数据时点条 + 8 卡基调条**（涨跌/占比/涨停/连板/成交额分位/行业最强/概念最强/资金-价格背离）+
  **3 组 tab**（板块资金 / 链 → 板块 / 两融 · 外资）；板块表补「内部涨跌」列、领涨股可点开图表、板块名可切链；
  「🔍 全部板块」可对 1027 个板块搜索/5 种排序/每页 50/导出 CSV；链对照**全量 35 条** + 3 种排序 + 点行切链。
- 样式：`dashboard.css` 加 13 个类；`mobile.css` 补一整套紧凑版（含此前缺失的 `.possum/.poscard/.aasec/.aahint`）。
- 登记：两页 `<script>` + 四处登记（`frontend_register --check` ✓）+ `test/_frontend_source.js`；`CACHE v211 → v212`。
- 新 `test/test_sectors_panel.js`（**51 项**）+ 入 `check`/`test:all`/`deploy/ci.sh` + 断言站点基线；
  `test_sectors_verify.js` §6 的两条静态守卫改读实现文件（断言语义不变）。

**改后实测**
- 数据包：leader/leaderCode/upN/dnN **1027/1027**（行业 496 + 概念 531）；文件 97KB → **158KB**。
- 浏览器（1920，`page_probe --eval` 走同步 XHR 读数据包后渲染）：`tr.secrow` **35** 条、链内 20 日空值 **0**、
  领涨股单元格 `—` **0** 个、tab **3**、表 **8**、`.poscard` **11**、`0.81×` **0 处**；
  默认「板块资金」组 **1899px** / 正文 931px（≈2.0 屏）；「全部板块」每页 **50** 行、搜「华体」命中 **3** 个板块、
  空表给原因、按内部上涨占比排序首位「广告营销」；控制台 error **0**。
- 手机（390×844 移动 UA）：`#toolBody` **2099px**、8 张表**横溢 0**、文档横溢 **0**、无 `postbl`、
  `.poscard` 实测 `background rgb(28,35,48)` / `flex-basis 46%`（此前无规则）、控制台 error **0**。

**门禁**：`npm run check` **exit 0**（`test_dashboard` **601**（8j **一个字没改**）· `test_sectors_panel` **51** ·
`test_sectors_verify` **60** · `test_constraints` **118** · `assert_counts` 全部未下降 · `acceptance` **16** ·
`check_requires` **504 文件 / 941 处** ✓ · `pack_deploy --check` ✓ · `lint` 6 条 ✓ · `constraints` 18 条 ✓）。
重启服务（`schtasks /End` → 旧 node 7788 未退出 ⇒ `Stop-Process` → `/Run`，新 pid **13500**）后
`/sectors_panel.js` 会话 200、匿名 401。

**剩余**：板块资金流**多日趋势**做不了 —— `data/sectors/` 只有 1 天存档（`sectors_archive.js` 未进收盘链），
需先接线积累 ≥5 天，另立一轮；服务端 7 个缺失存档日（0928–1016）仍缺（只在当天可抓，不可追溯重建）。

## §七百二十三 涨停/龙虎榜「每天必进产业链池」：T-1 补漏 + 未映射行业自动建链 + 次新待日线 + 17 日回填（2026-11-11）

**用户原话**：「必须确保每天涨停榜和龙虎榜的股票可以进入产业链股票池，如果没有产业链，就新增产业链」。

**观测（回填前；判据 = `data/lhb/*.json` 17 个归档日 + 现池）**：
- 17 个交易日榜单去重 **1073 只**；不在池 **484** = 老股 **442** + 次新 **16** + 转债 **15** + 退 **2** + 无行情 **9**。
- 2026-11-10 当日：133 只上榜，已在池 45 / 新补+续期 80 / **漏 7**（老股 3：`688371` 菲沃泰 · `688486` 龙迅股份 · `002246` 北化股份；次新 3；退 1）。
- 真·「行业未映射」**0 只**（当时 23 条 unmapped 全是转债/退市）⇒ 自动建链是**兜底机制**，不是当前缺口。
- 每日漏单的两个真原因：① 15:05 那次拿到的涨停池未定稿，之后才上榜的票**第二天不会再被处理**；② 次新（日线 <21 根）被一律拒收（用户此前点名过 301718，本轮改成"入池 + 待日线"）。

**改动（4 块，`640be35`）**：
1. **T-1 补漏**：新增 `src/server/chain_fill_catchup.js` —— 读前一交易日 21:00 终稿 `data/lhb/YYYYMMDD.json`（文件里的 `day` 与文件名不符 ⇒ 按缺档），
   排在当天产物之前补进；缺档时用 `findZtDay/findLhbDay` 对 T-1 实取兜底；`--no-catchup` 可关。
2. **未映射行业自动建链**：新增 `src/shared/presets_chain.js`（链的增/删/补段文本手术）；key=`auto_<sha1 前 8>`、
   label=`🧩 <行业>（自动）`、单段、`SEG_TIER=null`；30 个交易日无票**整链删除**；单次最多 10 条；`ind_map` 仍只有一份（落点三级：已映射 → 段缺失补段 → 建链）。
3. **次新立即入池**：日线 <21 根且上市 ≤60 天 ⇒ 入池 + 写 `<数据根>/pool_pending.json`（`list/days/until`）；
   覆盖判据按名单豁免（`pendingExempt`：上限 40、`until` 过期判负、不在池 / bars≥21 判负）；`pool_guard` 用同一份名单。
4. **准入补拒转债/ETF**（实测 17 天 15 只转债；此前只靠"行业查不到"侥幸挡住）+ 把 `chain_fill.js` 拆为
   `chain_fill_plan/catchup/cli`（主文件 478→**483** 行，仍在长度棘轮内）；CLI 参数闸门只有一份在 `chain_fill.js` 的 `require.main` 块。

**回填（用户拍板：最近 17 个交易日，`2908d7b`）**：`node tools/chain_backfill.js --apply` **9 批 / 补进 455 条**；
链 **35 不变**（未触发建链）· 条目 1809→**2264** · 唯一 1727→**2182** · `def:true` 仍 790 · 待日线 **8**
（301569/920085/920162/920196/920285/920296/920306/001381）。回填后同一工具 dry-run：**0 只** codeVerdict 可准入却仍不在链
（余 54 条全是转债/退市）。每次写盘前备份 `backups/presets-*-pre-chainfill.js`。

**池变大的连带重定（只因池 1600/1544→2182 线性增长；实测值写进断言，`0bf5869`/`9a6e959`）**：
`test_cyq`：cyq_data 486→**620KB**（实测 561.8）· trend 总量 380→**500KB**（418.3）· hist 583→**745KB**（679.9）· 长历史 13→**18.5MB**（16,594KB）；
`test_ai`：AI 导出包 1024→**1450KB**（实测 1284；按池 1544 时 910KB + 12.5% 余量）。
另修两处「前提随数据态变化」的假红：`test_dashboard` 右侧 trim 用 `counts.right`（`rightSide` 本就按 `RS_CFG.top=15` 截断）· `pendingExempt` 不给名单时按默认数据根自读。

**产物与门禁（实测）**：bars **2182 只 / 83.3s**（长历史 32.2→**40.3MB**）· cyq **167.5s**（cyq_bars_long 13.5→**17.0MB**）· events 494KB ·
snapshot **2182/2182** · night universe 2182 · `test_chain_auto` **35** · `test_lhb` **170** · `test_us_pool` **32** · `test_presets_integrity` **25** ·
`test_cyq` **256** · `test_dashboard` **601** · `test_ai` **89** · `lint` 6 条 · `constraints` 18 条。服务重启：旧 pid 13500 → 新 **17716**（启动链 pre-close 步骤全部 SKIP）。

**代价 / 边界**：长历史 +8.1MB、筹码长历史 +3.4MB、备份 +~3MB；picks 面板内存/耗时随池 +26%（本轮未改选股逻辑）；
次新在池但**不进因子产物**（数据管道只有 <21 根），满 21 根后由下一次补链自动移出名单。**回滚**：本轮提交可逐个 `git revert`；`data/presets.js` 有逐次备份。

**收尾（15:05 收盘链 → 15:20 picks 之后；实测）**：
- 15:05 链（新代码第一次真跑）：**成功 11 / 跳过 3 / 失败 0，500.1s**；`chainfill` **补链 +25 / 续期 108 / 前一日补漏 133 / 待日线 8**
  （池 2182→**2207**，链仍 35）；bars 81.6s、events 94.1s、cyq 160.8s、futuresBars 149.4s、night 强制重算 2.2s；`alerts` 无可推条目。
- 15:20 `dsh-picks`（8192 堆）：`picks OK` + `leftside OK`，**共 1951.3s（32.5 分钟）**，exit 0；`picks_data` 15:51:41 落盘、`leftside_watch` 51.3s。
  部署新鲜度门随即 **ok**（bars/picks/picks_log 全部 2026-11-11）。
- ⚠ 同日第二次链的 `poolguard` 被「今日已试 fin/股性」挡住（池 2207 · fin 缺 26 · 股性缺 25）⇒ 本轮用生成器补齐：
  `fetch_fin --apply`（2224 条，含 h1）/ `character_fetch --conc 8`（2206/2207）/ `events_fetch`（2205/2207，缺 601059 停牌 + 000627 退市）。
  **这是已知边界**（守卫按"每天每件一次"记，chainfill 之后再进池的票要等次日）—— 正常每日链不会触发（chainfill 是第一步、guard 当日首跑）。
- `--only=night --refetch` 后 `test_badge_clock` **N312 三条全过**（同源 picks 15:51 + night 15:54）；
  `test_cyq` **256**（acFar 3→4：池 2207 时 300502/688627/688613 振幅 20 倍、000627 已退市，线性重定 3×2207/1727=3.8）；
  `constraints` 18 条全过（AGENTS 实测按 `ws_size` 更新为 **16411 文件 / 326 MB**，余 16 字节）；
  **`npm run check` exit 0（84 套件）**。
- **发布（18:23，`node scripts/deploy.js` 整包）**：预检 `npm run check` exit 0 → 打包 **2334 文件 / 127.5MB** → 远端 prepare=ok →
  **HTTP=302 / active / NRestarts=0** / `sw` = **dsh-shell-v212**；生产 `snapshot --keep` 后 **2207 只（date 2026-11-11）**、
  `presets 35/2289/2207`、`pool_pending.json` 1184B、`picks_data` 240KB；启动补算 **5 ok / 9 skip / 0 err（103s）**
  （`chainfill` 认领「今日已补 +25 / 刷新 108」，bars/index/cyq 等因产物已是当日而 SKIP）；发布后 9 分钟 RSS **149MB**、
  OOM/FATAL **0**；`https://lifanjie.cn/` 302 → 登录页 200、安全头齐全、页面渲染正常。
- `test_picks --fast` **292 项**（跳 16 节）通过；**全量 8192（752 项）跑出 1 条真缺陷**：
  右侧过滤码集只发 `rightSide` 的**展示截断**前 15 码，而 `counts.right` 已 17（池 2207 首次 >top 15）⇒ 筛选芯片漏 2 只。
  修 `leftside_core`：`compute` 增 `rightAll`（全集码），`trim` 的 `filterCodes.rightSide` 改用它；`picks_data` 重算（**1522.8s**，`--expose-gc`）
  后 **17 码 = counts.right 17 > 展示 15**；`test_dashboard` 的两条静态正则同步（仍 601 项）。
- 同一晚又抓到 **events 池快照 bug**：`events_fetch` 在常驻进程里**模块加载时**就把 `presets.js` 的池读死 ⇒ 21:00 盘后晚补仍打「股票池 2182 只」，
  把 15:05 补链后的 2207 池覆盖回 2180 条（覆盖判据红）。修：`refreshPool()` 每次 `run()` 重读（模块加载时也读一次兜底）；
  重跑后 **2205/2207**（缺 601059 停牌 + 000627 退市）。这是 chainfill 与 events 的**同一进程时序**问题，只在新池 > 启动池时可见。
- **二次发布（21:2x）**：把「右侧过滤码集全集」与「events 池每次重读」一起上线（`ffd16a8` + `c22601e`）。
  生产实测：presets **35/2289/2207** · `filterCodes` **17 = counts.right 17** · `snapshot --keep` 2207（date 11-11）·
  启动补算 **5 ok / 9 skip / 0 err（110s）** · NRestarts **0** · RSS **151MB** · `https://lifanjie.cn/` 302。
  本机服务也重启到新代码（旧 pid 17716 → **23780**；启动补算 6 ok / 8 skip / 0 err，84.2s；events 仍 2205/2207）。

## §七百二十四 链级轮动：相对基准 / 较昨 / 35 链条内拆解 + 桌面手机同源（2026-11-11）

**用户点名**：「对链级轮动的功能进行优化和完善。1. 从信息架构、UI 设计、功能实用性角度出发，帮我设计方案并执行」。
方案与改前/改后对照见 `docs/链级轮动优化方案.md`。**未改任何选股/信号/告警规则、未手改 `data/`、未新增服务端接口**。

**起点观测**：`git status` clean（HEAD `c7f5c66`）；`node scripts/loop.js --once --dry` 5 条问题 / **0 blocker** / 0 动作（exit 0）；`npm run loop:status` 20 轮（最近 10 轮 2 failed + 5 blocked，均非代码面）。

**改前实测（"判断不了"，不是排版）**
- 35 链 / 2289 条目 / 2207 唯一标的 / 154 个链×环节（`data/presets.js`；浏览器按交易权限过滤后 **2172**）。
- 2026-11-11 全池等权 5 日 **+4.64%**；**13/35** 条链跑赢基准；**21 条「启动」里只有 6 条**跑赢；**19/35** 价涨但主力净流出。
- 较昨排名：公用事业 **+14**、存储 **−13**；象限迁移 3 条 —— 面板**一个都没显示**。
- 桌面 11 列（无基准/无较昨/无时点）；手机另一份 6 列；链内拆解只算**当前**链（1/35）。
- 浏览器 `state.map` 只有 **21** 只（当前链自选）⇒ 其余 34 条链主力列恒 `—`；「今日」实际是日线末两根。

**落地（一个提交，可 `git revert`）**
- 新增 `public/js/chain_panel.js`（**738 行**）：10 个模型函数（`chainSeriesOf`/`barsCloses`/`retN`/`groupStats`/`uniqStocks`/`chainRows`/`chainRowsY`/`chainBench`/`segRowsOf`/`chainReport`）+ 渲染 + `chainPanelAct` + CSV；桌面/手机同一份。
- `dashboard_app.js` 1524 → **1394** 行；`mobile_app.js` 1695 → **1675** 行（删 `chainRowsM`）。
- IA：**数据时点条 + 4 象限卡（较昨 ±N / 跑赢基准 N 条）+ 2 tab**；主表补「超额 / 5日红盘 / 较昨」，去掉低价值的「5日(加权)/20日红盘」；手机 6 列（象限/较昨合并）；点行 → 链内拆解（35 条可选），拆解页可「切到该链看板」。
- 资金/今日**复用 `SignalsData` 的全库快照**（信号条已加载 `/api/snapshot`）⇒ 覆盖 **21/2172 → 2168/2172**，零新增请求。
- 两页 script + 四处登记 + `CACHE v212 → v214`；`_frontend_source` 两处清单；新增 `test/test_chain_panel.js`（**73 项**）并入 `check`/`test:all`/`deploy/ci.sh`；`constraints`/`assert_counts` 只增不减（新套件入基线）。
- 文档：`docs/链级轮动优化方案.md`；`docs/deploy.md` ⑤/⑬（顺带把「31 条」改成实测 35）。

**改后实测（本机 8008）**
- 桌面 `rows=35 / th=11 / cards=10（4+6） / tabs=2`；手机（390×844）`rows=35 / th=6`、横向溢出 **0**；两端 console error **0**。
- 点行 → `tab=detail`、`detail=auto`、35 个链选项；存储链 **4 环节 + 前 8/后 5**；排序/筛选/重算均可用。
- 数据时点条：「日线 2026-11-11 15:08（61 根）· 行情刷新 22:19 · 覆盖 日线 2169/2172 · 资金 2168/2172 ｜ 基准 +4.64% / 20日 +0.25% / 5日红盘 74%」。
- 面板 HTML 桌面 **31.6KB** / 手机 **25.3KB**。

**门禁**：`npm run check` exit **0**（85 套件；`test_dashboard` **601** · `test_chain_panel` **72** · `test_constraints` **118** · `assert_counts` 85 个套件未下降 · `acceptance` **16** · `check_requires` **512 文件 / 959 处** · `pack_deploy --check` ✓ · `lint` 6 条 · `constraints` 18 条）。
服务重启：旧 pid **23780** → 新 **27372**；`/chain_panel.js` 会话加载 200（`page_probe` 实测）。

**代价 / 边界**：链级多日排名历史（需 `history_recent.js` 1.94MB）与 5 日资金累计**未做**；市值覆盖 <80% 时「市值加权」显示「—（市值覆盖不足）」；资金背离是描述性标记、未回测。

**剩余**：`loop:status` 点名的 3 项待人工（2 轮 failed / 5 轮 blocked、`agent.dossier`/`ops.restart-service` 未跑）与本轮无关，未处置。

## §七百二十五 多日对比：20 日全可选 / 区间累计 / 个股轨迹 + 重载真生效（2026-11-12）

**用户点名**：「对多日对比的功能进行优化和完善。1. 从信息架构、UI 设计、功能实用性角度出发，帮我设计方案并执行」。
方案与改前/改后对照见 `docs/多日对比优化方案.md`。**未改任何选股/信号/告警规则、未手改 `data/`、未新增服务端接口**。

**改前实测（判据）**：
- 20 天包里浏览器侧**只有 3 天可选** —— `cmpNormalize`/`sigHistIndex` 都把「窗口最大 count」当每天 pool，池 1544→2203 后 17 天被判 partial；判据：复刻 normalize + `HistCore.buildIndex` 打印 `partial`。
- 三张榜标题都写「（20）」，真实条数 **81 / 234 / 1672**（`compare(...,{top:20})` 把计数一并截断）；判据：`compare(...,{top:1e9})`。
- 包 11-11 = **1722** 行（12:55 盘中），存档 11-11 = **2203** 有效行；`data/chain_last_run.json` 的 history 步 `skipped / 当天文件已是最新`（14:20）⇒ **盘中包挡住收盘重生成**。
- 「↻ 重载数据」**实际无效**：包是 `const HISTORY_RECENT`，再注入抛 `already been declared`、`onload` 仍触发（deploy.md L188 记过同族）。
- `pickPair` 的 `degraded` 提示被丢掉；手动「今日」+ 自动「对比日」会覆盖用户手选的今日；`CMP_DAYS=20` 是死常量；手机端无入口。

**改后实测（本机 8008，2026-11-12 01:4x）**：
- 可选日期 **3/20 → 20/20**；默认对 11-10→11-11，可比 **1673**（末日 2203）。
- 榜单真实条数 **131 / 208 / 1673**（阈值 0.2 亿；0.5 亿 75/112；1 亿 44/51）。
- 进出榜：覆盖比 0.76 ⇒ 不出名字，改报「**530 只新进全部窗口内从未出现（池扩张）**」。
- 两日 KPI：可比合计 **+174.44 亿 vs 昨 +124.83 亿**；涨跌 **1347/793/63**，中位 **+0.60%**。
- 区间累计：5 日 eligible **1617**，Top **新易盛 300502 +32.38 亿**；20 日 eligible **1539**，Top **百亚股份 003006 +54.29 亿** / Bottom **宁德时代 300750 −41.23 亿**。
- 个股轨迹：20 行 + SVG（浏览器实测 `svg=1`、`tbody tr=20`）；面板体量桌面 23/25/7KB、手机 21KB。
- 「↻ 重载」真生效：重载后 `cmpLoadErr=""`、`HISTORY_RECENT` 20 天、面板仍渲染。
- 手机：8 芯片 + 抽屉面板 **60 张卡片**，`scrollWidth=390`、溢出 0、console error 0。
- 包重生成：`node src/server/history_export.js` ⇒ 20 天（20261013~20261111）、11-11 **2203** 行、约 **1.93MB**（`data/` 不入版本）。

**改动**：
- 新增 `public/js/compare_panel.js`（**796 行**：loader + normalize + 两日/区间/轨迹渲染 + 交互 + 手机入口；桌面与手机同一份）。
- `public/js/dashboard_app.js` 删 460-667 整块（**1394 → 1191 行**），只留指针；`signals_view.js` 的 `coverage.pool` 同批修成该日自己的行数；`mobile_app.js` 信号条措辞。
- 两页 script + 手机 chip；`dashboard.css`/`mobile.css` 各加样式；五处登记 + **`CACHE v214 → v215`**。
- `src/server/history_export.js`：包首行 `const → var`（「重载」真生效；行数不变）；`test_dashboard_modules` 的包结构断言同批。
- 新增 `test/test_compare_panel.js`（**61 项**）并入 `check`/`test:all`/`deploy/ci.sh`；`test_dashboard` 8f 改走模块（**3217 → 3215 行**，601 项不变）、`HistCore` 守卫改查新文件。
- 文档：`docs/多日对比优化方案.md`；`docs/deploy.md` ⑥ 与「重载」注；`AGENTS.md` 工作树文件数同步到实测 16426。
- 基线（只增）：`constraints:update` 登记新套件 + 断言站点；`assert-counts --update` 登记运行期 61 项；**未动** `lint:baseline`。

**门禁**：`npm run check` exit **0**（86 套件；`test_dashboard` **601** · `test_compare_panel` **61** · `test_dashboard_modules` **75** · `test_flow_health` **14** · `test_delegation` **49** · `assert_counts` 86 套件未下降 · `acceptance` **16** · `check_requires` **514 文件 / 959 处** · `pack_deploy --check` ✓ · `lint` 6 条 · `constraints` 18 条）。
服务重启：旧 pid **27372** → 新 **6420**（`node --expose-gc --max-old-space-size=4096 server.js 8008 --host=127.0.0.1`）；`/compare_panel.js` 会话加载 200（CDP 探针实测）。

**已知限制（已在 §七百二十六 修）**：`history_export.isFreshToday` 原来只比包头日期 ⇒ 当天盘中生成过包时，收盘后的 `refresh()` 会判「当天文件已是最新」并 SKIP（本轮实例：包 12:55 / 存档 15:53）。**下一轮已改为再比源存档签名**。

**剩余**：`loop:status` 点名的 3 项待人工与本轮无关；四个弹窗的「重载」生成器已在 §七百二十六 同批改成 `var`（cyq / 选股数据待下一次收盘链重生成）。

## §七百二十六 多日对比收尾：`isFreshToday` 源存档签名 + 五个浏览器包 `var`（2026-11-12 第二轮）

**用户点名**：「继续完成剩余的任务」。承接 §七百二十五 的两项：① `isFreshToday` 只比日期；② 其余四个弹窗的「↻ 重载」同病。**未改选股/信号/告警规则**；数据只走既有生成器。

**① `isFreshToday` 源签名**（判据：临时目录 + 真包）：
- `history_export.js` 的包头新增 `源:<最新存档文件名>@<size>:<mtime>`（`srcSig()`）；`isFreshToday` 在"本地日期相同"之后再比它，**没有 `源:` 的旧包退回只看日期**（不误判老包）。
- 实测（临时目录）：写包后真实存档不动 ⇒ `true`；追加一个字节 ⇒ `false`；生产包重生成后头为 `源:20261111.json@795493:1794383642077`，`isFreshToday(DATA)` = `true`。
- 行数棘轮：`history_export.js` **128 行**（lint 口径 129；基线 124 + 容差 5 = 129，**未抬基线**）。
- 常驻断言：`test_dashboard_modules` 新增正负两条（写包 → 认；存档变更 → 不认），运行期 **76 项**（原 75）。

**② 五个浏览器数据包 `var`**（重载再注入才不抛 `already declared`）：
- `history_export.js`（`var HISTORY_RECENT`，上一轮已改）+ `cyq_fetch.js` 7 个（`CYQ` / `CYQ_META` / `CYQ_CHAINS` / `CYQ_TDATES` / `CYQ_TREND` / `CYQ_HIST_META` / `CYQ_HIST`）+ `fetch_sectors.js` 2 个（`SECTORS` / `SECTORS_META`）+ `backtest_core.js`（`BACKTEST`）+ `picks_tools.js`（`PICKS`）。服务器专用的 `CYQ_BARS_*` 不参与浏览器重载，保持 `const`。
- 唯一的声明解析器 `sentiment_archive.readSectors` 改成 `/(?:const|var) SECTORS/`（旧包仍可读）。
- 数据：`history_recent.js`（重生成）、`backtest_data.js`（`close_chain --only=backtest --refetch`，0.5s）、`cyq_data.js` / `cyq_trend.js` / `cyq_hist.js`（`close_chain --only=cyq --refetch`，151.9s）已是 `var`；`sectors_data.js` 的 05:00 预生成走**腾讯降级源**、丢了 `upN/dnN`（`test_sectors_panel` 当场判红）⇒ 已从 11-11 部署包**恢复上一份生成物**（仍是 `const`），等下一次收盘链用东财重生成；`picks_data.js` 的 05:40 预生成在**导出前超时**（`picks_log.json` 已按 11-11 重写、包未变，仍 `const`）⇒ 等 15:20 的 picks 定时任务（★ 该步骤实测 **1900s**，见 `data/logs/picks-20261111.log`；本机预生成已终止；生成器已 `var`；`data/` 不入版本）。
- 浏览器实测（CDP，复用会话）：信号体检「↻ 重载」后 `btErr=""`、面板仍渲染「回放窗口 40 个交易日…」；脚本再注入无 `already declared` 错误。
- ★ **运行期重启缺口（2026-11-12 11:28 实测）**：服务进程 pid 6420 是 01:43 启动的，第二轮的生成器在 05:xx 改完但**没重启** ⇒ 11:28 的 `[快照后]` 链用**旧的内存模块**把 `backtest_data.js` 重写回 `const`（`chain_last_run.json`：`at 2026-11-12T03:28:54Z` / `label [快照后]` / `backtest ok 343ms`）。已重启 **6420 → 16596**（新模块）并 `node src/server/close_chain.js --only=backtest --refetch` 恢复 `var`；之后快照链/收盘链用的都是新模块。**改任何生成器后必须重启 8008 进程**（与改 `STATIC_ALLOW` 同一条纪律）。
- 静态常驻断言：`test_compare_panel` 新增"五个浏览器包都输出 `var`"一条（当前 **62 项**）。

**门禁**：`npm run check` exit **0**（86 套件；`test_dashboard` **601** · `test_compare_panel` **62** · `test_dashboard_modules` **76** · `test_local_day` **13** · `test_sectors_archive` **25** · `test_phase_windows` **101** · `test_cyq` **256** · `test_backtest` **39** · `test_chip_shape` **52** · `test_picks --fast` **292** · `assert_counts` 86 套件未下降 · `acceptance` **16** · `check_requires` **514/959** · `pack_deploy --check` ✓ · `lint` 6 条 · `constraints` 18 条）。基线只增：`constraints` 断言站点、`assert-counts`（62 / 76）；未动 `lint:baseline`、未 push。

**剩余**：`picks_data.js` 等 15:20 定时任务（该步实测 1900s；本机预生成已终止、包未变）；`sectors_data.js` 等一次**含 `upN/dnN` 的东财抓取**（腾讯降级源缺这两列，`test_sectors_panel` 会判红；当前用 11-11 生成物）；`loop:status` 点名的 3 项待人工与本轮无关。

## §七百二十七 信号体检 IA/UI 重构：长历史回放（4/6 可测）+ 面板重建 + 手机同源（2026-11-12 第三轮）

**用户点名**：「对信号体检（历史回放）的功能进行优化和完善；从信息架构、UI 设计、功能实用性角度出发」。
**未改任何信号规则 / 阈值 / verdict 判据，不新增接口**；数据只走 `node src/core/backtest_core.js --export`。
用户拍板：① 起点那 2 个未提交文件先单独提交（实为 326d9f9 已提交，开工前 `git status` 已空）；② **允许改数据源**。

**改前实测**（判据 `node -e "require('./data/backtest_data.js').BACKTEST"` + 复刻渲染）：
- 窗口 **40** 日、**2/6** 类有样本：`lsPool`/`lsTurn` 恒 0（规则要 61 根回看、序列只有 61 根）；`volBreak` 20 日档 0（量能只覆盖 21 天）。
- 最后一根回放日被 `b.c.length <= i + 1` 跳过（合成判据：61 根、末根 10→5 ⇒ `lsPool.firings=0`，应 1）。
- 面板 **3226 B** / 9 个 `<tr>` / **17 处「无样本」**；每格塞「均值/胜率/超额/样本」；`median`/`mae`/逐档 verdict **不显示**；结论只取最短前瞻；手机无入口；按钮 title 写死「60 日」而实际 40。

**改动**：
- 新增 `src/core/backtest_load.js`（105 行）：`loadBars` **长历史优先**（`daily_bars_long.js` 640 根）/ **短历史回退**（61 根，写 `note`），显式要 long 却缺 ⇒ 抛错（不静默换源）；`--bars=auto|long|short` 非枚举值/没给值 ⇒ 退 2；`loadStocks`/`loadGrades` 从 `backtest_core` 搬出。
- `backtest_core.js`：`meta.bars={source,n,last,note}` 进包；修最后一日；`buildText` 补 `median`/`meta.winThreshold`；`var BACKTEST` 保持（326d9f9 已改）。
- 新增 `public/js/backtest_panel.js`（405 行）：数据时点条 → 结论条 → 4 KPI → 期限芯片 → 可测规则表（按该期超额排序）→ 详情原位展开 → 未参与（逐类原因）→ 口径（折叠）；手机同一份压成卡片；`dashboard_app.js` 旧块 86 行删掉（1191→1112）。
- `signals_panel.js`：新增 `openType`（体检行 → 今日这类清单）；写死的体检提示改成由 `BACKTEST` 现算。`signals_core.js`：`lsTurn`/`lsPool` 的 tip 去掉「体检只读 61 根」旧陈述（数字部分未动）。
- **顺带修上一轮的回落缺口**：`prev_data_read.js` 读字面量同时认 `const|var`（326d9f9 把 cyq 包改成 `var` 后，`cyq_data.js` 被读成 `{}`，`test_prev_data_read` 当场红）。
- 测试：新增 `test/test_backtest_panel.js`（36 项）；`test/test_backtest.js` §3 改调模块（238→237）；`test_ai_signals` 两处口径（bulk 只含可打分标的 ⇒ 多出的必须 `scoreAt=null`；同一快照两种舍入允许 1 分钱）；`page_probe --eval` 支持 await。

**改后实测**（本机 8008，13:0x 重启服务后；判据见 `docs/信号体检优化方案.md` §10）：
- 包：窗口 **60** 日 · 标的 2207 · `bars {source:"long", n:640, last:"2026-11-11"}` · **3746 B**。
- **4/6 类可测**：5 日样本 lsPool **57781** / qMom **32621** / volBreak **4125** / lsTurn **3624**；5 日超额 **+0.35 / −0.51 / −1.02 / +0.02%**，结论**全为「未见优势」**；基线 5 日 n=120489 / −0.54% / 胜率 39.7% / 中位 −0.98%。
- 面板：主表 **4 行**、3 枚期限芯片、4 张 KPI、未参与区 2 行（逐类原因）；桌面弹窗 **620px** 高 / scroll 612；手机 **4 张卡片**、横向溢出 **0**；两页 console error **0**。
- 交互实测：切 10 日 ⇒ 结论条与列头「▸ 10 日」同步；「↻ 重载」后 `window.BACKTEST.meta.window=60`、仍 4 行；「看今日这类」⇒ `sigMask` 打开、`view=watch` / `type=lsPool`、清单 30 行。
- 长历史成本：加载 **0.6s**、`window=60` 全跑 **1.5s**、RSS **421MB**（picks 链同进程已加载 ⇒ 不重复）。
- 服务重启：旧 pid **17824**（旧内存模块，13:00 用旧代码把包写回 40 日）→ 新 **3956**（计划任务 13:05 拉起，`[启动补算]` 链用新模块写出 60 日包）。

**门禁**：`npm run check` **exit 0**（87 套件）；`test_dashboard` **601** · `test_backtest` **39** · `test_backtest_panel` **36** · `test_dashboard_modules` **76** · `test_freshness_guard` **6** · `test_prev_data_read` **13** · `test_ai_signals` **35** · `assert_counts` 87 套件未下降 · `acceptance` **16** · `check_requires` **517 文件 / 963 处** · `pack_deploy --check` ✓ · `lint` 6 条 · `constraints` 18 条。基线只增：`constraints`（新套件 + 断言站点 + CACHE 指纹）、`assert-counts`（新套件 36 / 既有未下降）；**未动 `lint:baseline`**、未 push。

**已知限制**：短历史回退（slim 部署）时 4 类 → 2 类（面板黄条说明，不假装可测）；「快照后」链每 5 分钟重跑 `backtest` 并重写包（既有时序）；**改生成器后必须重启 8008**（上一轮 §七百二十六 与本轮 13:00 各踩一次）。

## §七百二十 FTShare 东财同口径补数据源 + 付费源改为最后兜底（2026-11-12）

**现场**（18:45）：`market_latest.json` `blocked=true`、`upstreamCalls=0`、`fallbackCount=2207`（全库行情退回腾讯）、
`carriedFlow=2207`；健康面 `warn · 东财限流，已降级腾讯行情（2207 只）`。另有 7 个交易日整天没有存档（无法追溯重建）。

**实测（决定怎么接）**
- `eastmoney-stock-flow?trade_date=YYYYMMDD`：整市场 **5,295 行 / 11 页 / 10.4–11.6s**；
  `main_net/main_pct/super_large_net` 与东财 push2 `f62/f184/f66` **60/60 逐字段相等**（`tools/ftshare_vs_em.js --n=60`）；
  历史日 2026-09-23 同样可用（5,675 行 / 12 页）。池覆盖 **2,166/2,207**（缺 41 只，多为北交所 920xxx）。
- `eastmoney-sector-flow`：**1,058 板块**（行业 496 / 概念 531 / 地域 31）/ 3 页；
  当前 `sectors_data.js` 的 1,027 个板块代码 **0 缺失**；`main_net` 与东财板块 `mainFlow` 同值（BK1036 23.5256 vs 23.53）。
- `stock-realtime-list`（批量行情）**免费版不可用**（v2=403 套餐无权、v1=404）⇒ 行情仍靠东财/腾讯/付费。
- 反例：`stock-capital-flows`（另一个资金流接口）与东财**不是**同一口径（四只样本三只差 2–9 倍）⇒ 不许拿它顶。

**改了什么**
1. 新增 `src/fetch/ftshare_source.js`（唯一客户端：Key/超时/单页重试/到齐断言）、`ftshare_flow.js`（整市场资金流，
   逐条核对 `trade_date`，只补 `mainFlow==null`）、`ftshare_boards.js`（板块资金流，今天没有则回退最近工作日）、
   `src/server/snapshot_ftflow.js`（无 Key / 缺口 < 20 只 ⇒ 0 请求；逐行 `mainFlowSrc="ftshare"`）。
2. `snapshot_core`：日期定出后补缺口；`flowSourceCounts` 增加 `ftshare`（否则会被算进 `none`）。
3. `history_backfill --flow-gap`：每个有缺口的日期先整市场补一次（DRY 不发请求），剩余仍走东财→新浪。
4. **付费源反转**：`snapshot_paid.tryPrimary` → `tryFallback`，挪到「东财 + 腾讯都没有行」之后；
   并补上 `fetchQuote` 的生产缺省（此前没人注入 ⇒ 配了 Key 也静默 0 只）。原因：`/v1/quote` 没有 PE/市值/流通市值，
   而 `pe_ttm.json` 不存在、`fin_data.mcap` 为 null、`fcap` 还进选股 ⇒ 当主源会把三列整列变空。
5. 板块降级：`mergeBoards` 顺序 **东财 → FTShare → 腾讯 → ashareapi**；`SECTORS_META.boardsDate`；
   `boards_src_note` 一条文案 + 健康面；`sectors_panel` 表旁横幅（缺涨跌幅/涨跌家数/领涨股）。
6. 开关：`SNAPSHOT_FTSHARE_FLOW=0` / `SECTORS_FTSHARE=0`（默认开）；`sw.js` CACHE **v216 → v217**。

**门禁 / 判据**
- `npm run check`（88 套件）· `node scripts/lint.js` 6 条 · `node scripts/constraints.js --check` 18 条 ·
  `node scripts/check_requires.js` **522 文件 / 974 处** · `node tools/pack_deploy.js --check`。
- 新套件 `test/test_ftshare_flow.js`（23 项）；`test_snapshot_paid` 39 项；`test_ashare_source` 163 项；`test_sectors_panel` 54 项。
- 真机：`node src/fetch/ftshare_flow.js --check --date=20261112`（5,295 行 / 11 页 / 到齐）·
  `node src/fetch/ftshare_boards.js --check`（496/531）· `node tools/ftshare_vs_em.js --n=60`（60/60/60）。
- **真机端到端**（强制东财冷却、200 只）：`flowSources={"eastmoney":0,"sina":0,"ftshare":200,"none":0}`、
  `ftFlow={"filled":200,"rows":5295,"pages":11,"complete":true}`；抽样 `300002 mainFlow=-34446578 / mainPct=-7.6`
  与东财 `f62/f184` 逐字段相同。
- **生产生成器同一条路**（重启后 20:20 用 `src/server/snapshot.js --keep` 真跑 2,220 只）：东财 2,000 → 腾讯补 220
  → **FTShare 补 220/220 资金流**；落盘 `flowSources={"eastmoney":2000,"sina":0,"ftshare":220,"none":0}`、
  `ftFlow={"filled":220,"rows":5295,"pages":11,"complete":true}`。⚠ 这次重启触发了 `chainfill`（池 2,207 → **2,220**），
  而 15:20 的链只跑了 picks/leftside ⇒ bars/events/fin/snapshot 落后；已按既有生成器补齐：
  `close_chain --only=bars --refetch`（82.6s / 2,213 成功）、`--only=bars,events,poolguard`（157.5s，fin 仍缺 1 只=000627 退市）、
  `--only=cyq --refetch`（186.2s，筹码包覆盖新池；`test_cyq` 256 项通过）、
  `src/server/leftside_watch.js --write --force`（观察池 1267 / 预告 29；`test_ai_signals` 35 项通过）再跑一次快照；
  `test_dashboard` 覆盖项恢复全绿（**601 项**）。
- 基线只增：`constraints`（新套件入断言站点 + CACHE v217 指纹）、`assert-counts`（新套件 22 项）；**未动 `lint:baseline`**。

**还没做**：用 FTShare 日线重建 7 个缺失整日存档（端点可用，但涉及存档口径，单独一轮）；付费兜底行的
`pe/mcap/fcap` 仍为 null（只在东财+腾讯都失败时出现）；板块降级时三列为空是**已披露**的已知取舍。

**附带修的一个真缺陷**（数据对齐时被 `test_badge_clock` N312 抓到）：`signals_core.liveBarState` 原来把
「成交量变了」也算新报价，而 688348 的日线 `v=1,783,345` 与快照 `f5=17,833` 正好差 **100×**（成交量单位异常）
⇒ 同一份行情下 `meta.today` 取次日会被判成"出现新报价"、重复补一根收盘价，`lsPool` 1267 vs 1266。
现在**只比价**（与 `snapHasNewQuote` 的"只比价"同口径），三时钟同解；`test_badge_clock` 111 项、
`test_dashboard` 601 项、`test_alerts_side` 64 项均通过；`tools/signal_reliability --selftest` 的对应自检项
同步改成「量变**不**算新报价」（仍 39 项，不删项）。

## §七百二十八 涨停板页 IA/UI 完善：表格去噪 + 研究结论折叠 + 列/下钻/导出（2026-11-13）

用户点名「对涨停板的功能进行优化和完善，从信息架构、UI 设计、功能实用性出发」。方案与逐条实测见
`docs/lhb_limitup_optimization.md` §七；本轮**不动口径、不动数据源、不手改 `data/`**。

- **观测到的真问题（真浏览器 CDP，数据日 2026-11-12）**：名称列 **627px** 宽、每行 **6–7** 枚徽章（而这些徽章
  在表里都有专属列）、次日概率列 **260px** 每格重复「样本=17053 · 至11-11」⇒ 表宽 1846 在 1440 下横滚 499px；
  表容器 440px 装 1994px 内容 ⇒ 37 行只露 **8** 行且与页面滚动套娃；龙头候选是「1–2 行 × 14 列」；
  情绪面板把 H8 `|t|=1.75`、H9a `p=0.074` 与「涨停家数」同权重放首屏；晋级率/封板率各重复 3 处；
  zt/zb 行不可点（抽屉早已支持 zt 行，只是没接线）；列显隐只对 lhb 表生效。
- **改了**：徽章折叠（直出 3 枚 + `+N`）/ 概率口径入 tooltip / 表格上限 `calc(100vh-240px)` / 情绪拆「今日 + ▸口径与证据」
  / 控制分组 + 概念口径搬进概念面板 / 页内锚点 / `1fr:2fr` / 龙头卡片化 / 新增 `public/js/limitup_ui.js`
  （zt·zb 独立列管理 + 密度预设 + 排序下拉 + 行下钻 + 复制 TSV/CSV + 清空筛选 + 空表原因 + 梯队展开）
  / 窄屏列隐藏由 `nth-child` 改列类名。`lhb_app.js` 净减（去噪）后再加 4 行接线，**896 行 = 棘轮上限**。
- **实测（改前 → 改后）**：涨停池表宽 1440 下 1846→**1347（横滚 0）**；名称列 627→**376**（1440 下 277）；徽章 6–7→**≤3+`+N`**；
  行高 52→**49**（炸板 52→**34**）；容器 440→**840**；可见行 **7→16**（`floor((clientH−theadH)/rowH)`，DOM 实数一致）、
  **精简档 7→22**；概率列 260→**约 90**；龙头 1496→**0 横滚**；首屏研究型 p 值 3→**0 处**；可下钻表 1/3→**3/3**。
  两项原计划的收敛（详见 §7.3）：①「可视行 ≥22」在**精简档**达成（标准档 16 —— 差额全是保留的涨停原因行，
  不该在默认档拿掉；精简档收起它，并把原因全文挂到名称 `title`，切密度不会让信息不可达；版式开关存进布局的
  `dense` 字段，不混进列键）；②「名称列 ≤240」**撤销为伪目标** —— 逐节点量出内容最小宽仅 ≈232px，
  1440 下 277 / 1920 下 376 都是**富余宽度按 max-content 分配给名称列**的结果，硬压只会转嫁给别的列或引出横滚；
  真判据是"1440 下不横滚"（已达成）。
- **判据**：`node test/test_limitup_ui.js`（**44 项**，新增）/ `test_lhb` 170 / `test_lhb_cols` 18 / `test_lhb_pager` 13 /
  `test_lhb_prob_v2` 37 / `test_dashboard` 601 / `page_probe --page=limitup`（1920·1440·390 全 ✓、console error 0）/
  `npm run check`。登记：`pages/sw/server/pack` 四处（`frontend_register --check` 一致）+ CACHE **v217→v218**。
- **顺带修的两处"跟版本跑"的断言**（都只**变强**、不删项）：`test_lhb` ⑫d 的窄屏封板质量列判据由 `nth-child(16)`
  改 `#ztTbl .c-sealQ`（列序可变，按列位藏列会错位）；`test_ftshare_flow` 的「SW 版本已升」由写死 `v217` 改 **下限 ≥217**。
  `_ui_polish_checks` 的「键盘等价」由属性顺序改看**事实**（`role=button` 两处 + `keyAct` 两处）。
- **门禁**：`constraints --update` **一次**（只增不减：登记新套件 41 个断言站点；`weakening()` 无放松项）。
- **服务**：改 `STATIC_ALLOW` 后必须重启进程（新文件否则 401）—— 已 `taskkill` + `schtasks /Run dsh-dashboard`，
  `curl /limitup_ui.js` = **200**。

## §七百二十九 龙虎榜页 IA/UI + 多日痕迹：证据折叠 + 工具栏分组 + 窗口统计（2026-11-13）

- **先观测（1920 / 390，59 只）**：交叉面板 7 张卡里 **4 张**是研究/覆盖状态，且整块落在首屏之外（top 1053 / 1080）；
  工具栏 8 个控件无分组、无「清空」；页面只有"今天"一维 —— `data/lhb/` 已积累 **19 个交易日**同日榜单
  （591 只代码、128 只上榜 ≥3 次），而窗口累计机构净买第一（宇树科技 **+9.54 亿**）**今日不在榜**，页面完全看不见。
- **改了**：① 新增 `src/server/lhb_hist.js`（窗口统计唯一实现：次数 / 累计净买 / 累计机构 / 连续；缺档只给「≥N」、
  缺失不补 0）→ `/api/lhb` 的 `lhb.hist`；② 新增 `public/js/lhb_ops.js`（多日面板 + KPI 点筛选 + 清空 + 复制/CSV）与
  `table_export.js`（导出唯一实现，`limitup_ui` 改薄委托）；③ `lhb.html` 重排（5 锚点 / 工具栏四组 / 交叉与证据拆开 /
  页尾 `details` 折叠）；④ `lhb_app.js` **净 0 行**三处原位接线（render / mount / onDrawer），仍在棘轮上限 **896**。
- **实测（改前 → 改后）**：交叉卡 **7 → 4**；交叉区 top **1053 → 810**（首屏内）；多日面板 59 行 + Top12；
  手机工具栏 145 → **158px**（只在本页放开组内联换行）、`docW 390 = scrollW`；控制台 error 0。
- **判据**：`test_lhb_ops`（新增 **51 项**，含假 DOM 的 KPI/清空/抽屉接线）/ `test_lhb` 170 / `test_limitup_ui` 44 /
  `test_dashboard` 601 / `page_probe --page=lhb`（1920 与 390 全 ✓）/ `npm run check`。登记：sw/server/pack + CACHE v220。

## §七百三十 持仓管理与止损监控：IA/UI 重构（风险优先 / 只读-编辑分离 / 止损监控 tab / 手机只读）（2026-11-13）

**用户点名**：「对持仓管理与止损监控的信息架构和 UI 设计做优化」。方案与改前/改后对照见
`docs/持仓与止损优化方案.md`。**未改**选股/信号/预警的规则与阈值，**未改** `data/`，**未改**
`positions.json` 结构与 `/api/positions`，**未改**服务端。

**起点观测**：`git status` clean（HEAD 13981d0）；`loop --once --dry` 6 条诊断 / 0 blocker / 0 动作（exit 0）；
`loop:status` 22 轮（最近 10 轮 2 failed / 4 blocked / 2 deferred / 1 noop）。
本机数据根 **admin 持仓 0 条**（`data/positions.json` 不存在）⇒ UI 实测用浏览器内存夹具（**不落盘**）。

**改前实测**（`page_probe` + 夹具）：
- 8 只：`#posBody` 可视 931px / 内容 **5,124px**、**9** 张表、**49** 个 input、6,950 字符；主表 1,420px vs 正文 1,314px ⇒ 横溢 **135px**（@1280 为 **263px**）。
- 20 只：内容 **12,084px**，决策视图 **10,517px（87%）**、21 张表、121 个 input。
- `state.map` 只有 **21** 只（visibleStocks 32 只仍有 11 只无报价）⇒ 持仓不在当前链时浮盈亏/距止损算不出，而 `posSummary().miss` **从不显示**。
- 页面预警条默认 `scope=watch` ⇒ 预警条只扫当前链，别的链的持仓跌破止损**页面上看不到**。
- 「已跌破」与「距止损<3%」都用 `.down`（绿），没有等级差。

**落地（一个提交，可 `git revert`）**
- 新增 `public/js/positions_panel.js`（689 行）：模型（报价/汇总/风险分桶/风险优先排序/KPI/筛选）+ 桌面渲染
  + 止损监控 tab + 手机只读 + 交互；`window.PosPanel` + `module.exports`（可离线单测）。`POS_NEAR_PCT=3`
  只此一处定义（沿用既有阈值，不是新数字）。
- `positions.js`：汇总/明细搬到面板（单一实现）；`posAnalyze(pos,sum,qmap)` 透传报价；新增
  `posQuotes/posCoverage/posEnsureFull`（接 `/api/snapshot` 全库报价，72KB/2220 只）、`posSaveState/posRetrySave`、
  `posStopTriggers`；`renderPosChip` 加风险角标。
- IA：风险卡（跌破/接近/未设，可点击筛选）→ 只读 11 列台账（默认 **0 个行内输入**）→「✎ 编辑」才出现 6 个输入
  → 单只决策视图按需展开（原内容一字不减）；止损监控 tab（规则现状只读 + 今日触发 + 与预警条/推送的关系 + 去设置）。
- 手机：A股 chips 新增「💼 持仓风险」（有持仓才显示）→ 既有 `openToolM` 抽屉，与桌面**同一份模型**，只读。
- 登记：两页 `<script>` + 五处登记 + `CACHE v220 → v221`；`docs/deploy.md` 清单/功能行同步。

**改后实测**（服务重启：旧 pid 16836 → 新 **27960**；`/positions_panel.js` 会话 200 / 匿名 401）
- 8 只默认视图：**734px**（−85.7%）· 表 **1** · 行内 input **0** · 横溢 **0**（1,322/1,322）。
- 20 只默认视图：**1,360px**（−88.7%）；展开一只详情 1,928px；编辑态 121 个 input；止损 tab 1,143px / 2 表。
- @1280：正文 1,194 / 表 1,194 ⇒ 横溢 **0**（改前 263）。
- 交互实测：止损 tab 3 只夹具（1 跌破 / 1 接近 / 1 未设）→ 规则现状 6 行 + 1 条触发 + 两个跳转；
  `posDirty` 时元信息条显示「仅存本地（服务器未确认）· 重试」；预警设置里出现「打开持仓止损监控」入口。
- 手机（390×844）：芯片可见、抽屉 709px、横溢 0、行内 input 0、表 0、console error 0。
- 桌面/手机 console error 0。

**测试**：新增 `test_positions_panel.js` **86** 项；`test_dashboard` **601**（`posSummary/posDetail` 搬家后
把依赖名补进 `grab` 列表，断言一条未改）；`test_delegation` **49**（行内输入改用模板字面量，避开 `['` 字面量）；
`test_positions_store` **83**（N299 的三连同句守卫要求 `posDirty = true; return;` 紧邻 —— 已按其判据保留）。
登记：`package.json` 的 `check`/`test:all`/`test:positions` + `deploy/ci.sh`；`constraints --update`（只增）、
`assert-counts --update`（新套件）。**未动 `lint:baseline`**、未 push。

**判据命令**：`node test/test_positions_panel.js` · `node test/test_dashboard.js` · `node test/test_delegation.js` ·
`node test/test_positions_store.js` · `node test/page_probe.js --page=desk --eval=…`（方案 §7）· `npm run check`。

**剩余**：决策视图里的「链强弱」仍读 `state.map`（当前链），持仓在别的链时链统计可能稀疏（既有口径，未改链聚合）；
持仓历史/成交流水/分批建仓需要新数据模型，未做；手机仍不提供编辑（有意）。

## §七百三十一 持仓决策数据接入合并报价：外部链持仓的「主力/候选」不再全是 —（2026-11-14）

**起点**：§七百三十的「剩余」里点名「决策视图里的链强弱仍读 `state.map`（当前链）」。复核后把它收窄成
**两处真缺口**（不是整个链聚合，`groupStats` 的 1/5/20 日与象限本来就来自 `DAILY_BARS`）：
① `posChainOf` 把 `groupStats(rows)` 按默认 `state.map` 取 `f62` ⇒ 链「主力净流入」只覆盖与当前链重叠的几只；
② `posCandidatesOf` 的候选「今日 / 主力」同样只读 `state.map`（20 日由 `trendInds(state.spark)` 给）。
**未改**任何规则 / 阈值 / 数据 / 接口。

**改动（`positions.js` +4 行，仍在长度棘轮内：385 基线 → 389）**
- `posChainOf(code, qmap)`：`d` 与 `groupStats(rows, { state: { map: qmap || state.map } })` 都吃**合并报价**；
- `posCandidatesOf(code, limit, qmap)`：候选的 `chg / flow` 吃合并报价；`chg20` 在 `state.spark` 缺该股时
  回退 `barsCloses(s.code)` + `retN(cl, 20)`（两者都是既有唯一实现，也已在 `test_dashboard` 的 `grab` 列表里）；
- `posAnalyze(p, sum, qmap)` 把 qmap 透传给两者（弹窗本来就传了合并报价）。

**实测**（`page_probe --page=desk`，注入一只**不在当前链**的持仓 `688256`，链 `ai`）：

| 读数 | 只读 `state.map`（改前口径） | 合并报价（改后） |
|---|---|---|
| 链「主力净流入」 | −7.25 亿（只覆盖与当前链重叠的几只） | **−80.10 亿**（2,220 只全库覆盖） |
| 候选「今日」有值 | 0/6 | **6/6** |
| 候选「主力」有值 | 0/6 | **6/6** |
| 候选「20 日」有值 | 6/6 | 6/6（回退链路兜底仍在） |
| 详情块该段「—」个数 | — | **0** |
| console error | 0 | 0 |

详情块实测片段：`1日 -4.08% · 5日 +3.67% · 20日 -10.93% · 主力 -80.10亿 · 启动`。

**测试/门禁**：`test_positions_panel` **87**（新增一条静态锁：`groupStats` 收 map、候选收 qmap、
20 日回退 `barsCloses/retN`）· `test_dashboard` 601 · `test_delegation` 49 · `lint` 6 条 ✓ ·
`node scripts/constraints.js --check` ✓（断言站点只增）· `assert-counts` 基线 86 → **87**（只增）。
**未 push**，一个提交可 `git revert`。

### §七百三十一 · 补记：首屏不加载持仓（2026-11-14）

**怎么发现的**：用**临时数据根**（`three_state_survey.buildFixture(slim)` + 只读复制 `market_latest.json` /
`users.json` / `sessions.json` + 手写 3 条 `positions.json`，真 `server.js` + 真 Chrome）做端到端验收时，
服务端 `GET /api/positions` 回 3 条，页面里 `positions` 却是 **0**。

**根因**：桌面页 `loadPositions()` **只在 `setPreset`（切产业链）时调用**（`render_table.js:1061`），
首屏启动链路从不调用 ⇒ 全新浏览器（无 `localStorage`）打开看板时「💼 持仓」永远是空的；老用户靠本地缓存掩盖。

**修法**：`dashboard_app.js` 启动段（`loadSync()` 之后）加一行 `loadPositions();`；`test_positions_panel`
加一条静态锁「桌面首屏就加载持仓」。

**修后实测**（同一临时数据根，真服务 + 真浏览器）：`serverPositions` **0 → 3**；3 条全部有报价
（实时 21 / 全库 2,220 / 无报价 0）；按钮角标 `💼 持仓 3 只 +25.7% ⚠1`；弹窗 **1 张表 / 1 个输入 / 3 行**；
外部链 `688256` 链主力 **−80.10 亿**、候选今日 **6/6**；console error **0**。
测试 `test_positions_panel` **88**（+1）；`assert-counts` 基线 87 → **88**（只增）。

## §七百三十二 2220 池 picks 内存定档：cache 0 + 5120 堆（2026-11-14）

**背景**：池从 1668 涨到 **2220**（11-11 回填 +455）；旧的 5632/4500 档是 1544 池的读数，
生产 8GB（7.46GB 可用）从 2026-11-10 起一直禁用 `dsh-picks.timer`。本轮目标：
不改池、不改口径，把 `picks` 峰值压到 8GB 机器可跑，并恢复生产自跑。

**实测（冻结副本 `--reexport`，node v25.2.1 / 12 核）**：

| 配置 | 退出码 | 峰值 RSS（maxRSS） | 墙钟 | 产物 |
|---|---|---|---|---|
| cache 2 / 8192 / 默认 GC | 0 | **8069MB** | ~37 min | 基线 |
| cache 0 / 4096 / 默认 GC | **134** | @4080MB（V8 堆溢出） | 22.7 min | — |
| cache 0 / 5632 / 默认 GC | 0 | 5789MB | ~25 min | 逐字节一致 |
| **cache 0 / 5120 / GC_AT 0.45** | **0** | **5437MB** | ~24 min | **逐字节一致** |

根因：`PANEL_CACHE_MAX=2` ⇒ 算新面板期间同时驻留 **2 份缓存 + 1 份在算 = 3 份面板**；
8192 堆让 V8 很晚回收，垃圾把 RSS 抬到 8GB。cache 0 只留当前 1 份；4096 档仍 OOM 是因为
`panelReport` 的活对象（当前面板 + 聚合数组）约 **2.8GB**，不是 GC 时机问题。
判据：`node tools/byte_diff.js R1.js R2d.js --mask-time` ⇒ `✓ 归一化后逐字节一致`
（233,927B / sha256 `4b65578111d305e5`）。

**改动**：
- `src/core/picks_build.js`：`PICKS_MEMPEAK=1` 时打印 `[mt] peak RSS …MB`（只日志，不改变数值）。
- `src/core/picks_cfg.js`：`GC_AT` 可由 `PICKS_GC_AT` 覆盖（默认仍 0.5）；新增 `GC_EVERY`（默认 32，
  由 `PICKS_GC_EVERY` 覆盖）；`picks_engine.js` 的段内回收点改读它。
- `deploy/dsh-picks.service`：`PICKS_PANEL_CACHE=0` + `PICKS_GC_AT=0.45` + `PICKS_MEMPEAK=1` +
  `--max-old-space-size=5120` + `TimeoutStartSec=5400`；`ExecStartPre` 先重启 dashboard
  （常驻实测 ~980MB → ~300MB，给 8GB 留 ≥1GB available）。
- `deploy/run_picks.cmd` / `deploy/_force_picks.sh`：本地同一档位。
- `test/test_chain_skip.js` ⑨：静态锁住 cache0 / heap5120 / GC_AT0.45 / 峰值探针 / Timeout≥3600。
- 文档：`docs/picks内存优化策略.md` §九、`docs/上线发布清单.md` §1/§4.4、`docs/deploy.md`。

**门禁（本地）**：`npm run check` **exit 0**（含 `assert-counts` 全未下降）· `node test/test_picks.js --fast` **292/0** ·
全套 `node --max-old-space-size=8192 test/test_picks.js` **751/752**——唯一失败是 `11b` 的数据观测
「①位置与设计方向一致但强度弱（|IC| < 0.05）」：2220 池下 ① 1 日 IC = **-0.0505**（越线 0.0005）。
这是**数据驱动**的既有读数，与本轮 GC/缓存改动无关（本轮不改任何因子的数值），
**没有改这条断言/阈值**，如实留在这里等下一轮按方法学决定处理 · `node tools/pack_deploy.js --check` ✓。
**生产发布（2026-11-14）**：
- `node scripts/deploy.js`（with-data）⇒ backup `/opt/dashboard-backup-20261114-071401`（154MB）、
  本机 HTTP 302 / NRestarts=0 / available 7042MB；生产数据同步为 **25 日（最后 2026-11-13）**，
  `daily_bars_long` 2026-11-13 / 640 根、`cyq` 640 天且日历对齐。
- `dsh-picks.service` 换成新档并 `daemon-reload`：`PICKS_PANEL_CACHE=0` + `PICKS_GC_AT=0.45` +
  `PICKS_MEMPEAK=1` + `--max-old-space-size=5120` + `TimeoutStartSec=7200` +
  `ExecStartPre=-/bin/systemctl restart dashboard.service`。
- 生产隔离副本 `--reexport`（`/tmp/mt_data`，node v22.13.1 / 2 核）：
  **exit 0 · 峰值 RSS 5708MB（maxRSS 5,844,584KB）· 墙钟 1:17:42**；跑批期间 available 1.75GB。
  峰值比 5.5GB 目标高 0.208GB（3.8%），但 available 仍 ≥1GB；没有再压 GC 频率（会把 78min 继续拉长）。
- 首次真跑（`systemctl start dsh-picks.service`，2026-11-14 08:35:28–09:58:15）：
  **`[mt] peak RSS 5639MB` · `[1/2] picks OK 4825.4s` · `[2/2] leftside OK 141.7s` ·
  共 4967.2s · `Succeeded`**；`picks_data.js` 234047B mtime 09:55:53、`leftside_watch.json` 822360B
  mtime 09:58:15、`picks_log` 仍 25 日（最后 2026-11-13）；跑批期间 available **1.45GB**；dashboard `NRestarts=0`。
- `dsh-picks.timer` 已 `enable`，下一次 **2026-11-15 03:10**（`list-timers` 17h left）。
  ⚠ enable 时 `Persistent=true` 立刻补跑了错过的 03:10，我 `systemctl stop` 掉并 `reset-failed`
  （避免同一晚重复 80 分钟；`picks_data` 仍是首次真跑那份，未被第二次覆盖）。这不是 picks 失败。
- **两晚留证**：第一晚（本次手动）已验证；第二晚由 timer 明晨自动跑，本会话未等待 17h。
- 历史对照：生产 journal 里 2026-11-07/08/09 的 1544 池夜跑是 `picks OK ~3950s + leftside ~91s`（约 67 分钟），
  说明 2220 池的 78 分钟 `--reexport` 与 2 小时 timeout 是同一量级、不是异常。

**未 push**，一个提交可 `git revert`。

## §七百三十三 ashareapi 接口台账：批量族整族要专业版（4/4 实测 min_tier=pro），本仓接 0 个（2026-11-14）

**缘起**：用户给出付费 API 的新端点清单（批量行情/K线/画像/财报/简况/股东/资金流/技术指标/筹码 + `market-kline` +
`index-list` + `fund-flow|short|south` + `auction`），要求"更新接口说明"。原端点面散在
`docs/付费源替换方案.md` / `docs/deploy.md` / 各模块抬头里，且 **4 处结论已被新端点面推翻**（见下表）。

**做了什么（纯文档，0 行运行代码）**
- **新建 `docs/ashareapi接口说明.md`**（接口面唯一台账）：4 级证据标（实测·本机 / 实测·2026-10-08 / 厂商文档 / 算术）·
  5 组端点表（单次上限 · 日额度 · 档位 · 本仓实现）· 额度算术 · 与既有文档的 6 处冲突逐条对照 · 6 条**未核事项**。
- `docs/付费源替换方案.md`：顶部加复核块；§2 能力矩阵 · §3.2 · §3.4 · §3.6 **四处加日期标注**（旧数字原样保留，只标"何时被什么部分推翻"）。
- `docs/deploy.md` §三：抬头加台账指针 + 两条额度提醒。

**实测数字（判据命令随附）**

| 读数 | 值 | 判据 |
|---|---|---|
| 账号档位 | `tier=standard` | `ashare_usage` / `GET /v1/usage` |
| 买断总量 | `total_calls 1352 / 100000`、`total_left 98648` | 同上 |
| 节流 | `per_min=120`；`daily_quota=null`（总次数无单日上限） | 同上 |
| 可见的逐端点额度 | 只有 `kline-full` 0/**200**、`backtest` 0/**30**（`heavy_quotas`） | 同上 |
| 批量族探测 | **4/4 `min_tier:"pro"`**：`snapshot-batch` · `quote-batch` · `index-list` · `fund-flow` | 传 2 只代码 / `limit=5` |
| 探测是否计费 | **否**：探测前后 `calls_today` 均 **0**、`total_calls` 均 **1352** | 探测前后各读一次 `ashare_usage` |
| 本仓接线 | `ashare_source.js` `ENDPOINTS` **8 个实端点**（health/usage/changedist/sector/quote/fund/chip/kline）+ 通用 `request`（`/v1/kline-full` 走它） | 读 `ENDPOINTS` 表 |
| 批量族接入数 | **0** | 同上 |

**池子口径修正（本轮顺带抓到的真漂移）**：文档里一律写"全库 **975** 只"，实测现池是 **2220** 只
（`data/presets.js` 35 条链去重 **2220** · `data/history/20261113.json` `count=2220` · `data/market_latest.json` **2220 行 / pe 非空 2220**）。
⇒ `docs/deploy.md` §三 的「跑一次给全库 975 只」「975 次调用（**日预算 2000 够**）」已**改**成 2220 并加警告：
**2220 > `DEFAULT_MAX_PER_DAY 2000` ⇒ 逐只补 PE 一轮会被本仓自己判 `over_budget` 截断，末尾约 220 只补不到**
（"厂商额度够、本仓闸不够"，不是厂商侧拦）。要跑全池只有两条路：调 `ASHARE_MAX_CALLS_PER_DAY`（**先问人**）或升专业版走 `snapshot-batch`。

**额度算术（【算术】，输入见上；按 2220 只）**：全池行情 —— `/v1/quote` 块 300 ⇒ **8 次** / 专业版 `quote-batch` 200 ⇒ **12 次**；
PE —— 逐只 **2220 次 ≈43 分钟**（1.176s/只）/ `snapshot-batch` **12 次**；`technical-batch` 500 ⇒ **5 次**；
`chip-batch`·`shareholder-batch` 各 **12 次**；`profile-batch` **23 次**；`finance-batch` 10 只×4 期 ⇒ **222 批**，
日额度 **100** ⇒ **3 天**一轮；`market-kline` **1 次扣 500 额度 ⇒ 回填 200 个交易日 = 100,000 = 买断总量清零**。

**三条容易踩的额度纪律**：① 逐端点 100–200 次/日 **与"总次数无单日上限"并不矛盾**，且 `/v1/usage` **看不到**它们（只暴露两项 heavy）；
② 本仓 2000/日 预算闸（`DEFAULT_MAX_PER_DAY`）按**总次数**记在 `<数据根>/ashare_usage.json`，**看不到逐端点额度** ⇒
把 200/日 的端点接进循环时本闸不拦，到顶由厂商侧拒（表现为 `limited`，不是 `over_budget`）；
③ **反过来也会咬人**：本仓的闸（2000）比池子（2220）小 ⇒ 逐只补 PE 一轮就超闸、末尾约 220 只补不到（见上）。

**门禁**：⚠ **本轮起点就是红的，且三处都不是本轮造成**（全部来自工作区里未提交的另一件事：`?? src/core/picks_agg.js` +
`M src/core/picks_panel.js` + `M test/test_backtest.js` + `M AGENTS.md`）——
`node test/test_dashboard.js` 1 项失败（打包器闭包计数「只认 ./」58 < 下界 62）；
`npm run lint` 2 处（`test/test_backtest.js` 239→245 行超容差 5、`AGENTS.md` 写 27 实测 **28**）；
`node scripts/constraints.js --check` 1 处（同上那条文档数字）；`node scripts/acceptance.js` **2/16 未过**，
两项都是「⚠ lint 退出码 1（未跑通）⇒ 本项无法判定」⇒ **lint 的下游**，不是独立失败。按"**起点不干净就不改代码**"没有动它们；
本轮只加文档，`npm run check` 改动前后的失败集合**逐条一致**（`/tmp/check-baseline.txt` vs `/tmp/check-after.txt`，均 `CHECK_EXIT=1`、同一失败项）。
另外 `constraints` 的 `deploy-filelist` ✓ **53 行全部指向真实文件**（新加的表头块没破坏清单）· `AGENTS.md` **65184/65200 字节**（余 16，故本轮**一个字都没往那加**）。

**留给下一轮**
- 那三处红灯要么由做 `picks_agg` 的人收口（`AGENTS.md` 27→28、`test_backtest.js` 拆或压回 244 行内、打包器闭包下界），
  要么等它提交后我再来跑门；**本轮不去替别人的 WIP 收口**（会把他的活卷进我的提交）。
- 批量族仍不可用：要**专业版（¥99）**，需用户拍板；本轮只登记"存在与门槛"，**没改任何调用路径**。
- 未核事项 6 条已写进台账 §7（`index-list` 1223 个 · `fund-flow` 历史区间 · 各端点日额度 · 厂商吞吐读数 · `market-kline` · `auction` 档位），**不许当结论用**。

## §七百三十四 换专业版 Key 并落到生产：pro 实测 500k / per_min 300 / 13 项逐端点额度；批量族仍未接线（2026-11-14）

**缘起**：用户购买专业版 Key，要求"帮我用上"。

**做了什么（0 行运行代码改动，只换凭据 + 重启 + 改文档）**
- **Key 落到两处**（值不进文档、不进日志）：① **用户级环境变量**（Windows `setx`）—— 这是常驻服务真正读的地方；
  ② `.env`（gitignored，`server.js` 第 2 行的兜底加载器读它）。
  ⚠ 关键机制本轮实测确认：**环境变量优先** —— `server.js` 的加载器写的是 `if (m && !process.env[m[1]])`，
  ⇒ 环境里已有旧值时**只改 `.env` 不生效**（这正是"改了配置文件没反应"的成因）。
- **重启常驻服务**让新 Key 生效：旧 pid **27960**（11-13 22:28 起）→ 终止 → `Start-ScheduledTask dsh-dashboard`
  → 新 **pid 21512（13:14:08）**；`GET /` **302**、`/auth` **401**（守卫正常）、启动补算 **成功 4 / 跳过 10 / 失败 0（9.7s）**。
  这天是**周末**（`trading_days.dayStateOf` = `weekend`）⇒ 挑的是最低风险窗口。
- 台账 `docs/ashareapi接口说明.md` 全页按 pro 重算（§1.1 两档对照 · §1.2 换 Key 落地位置 · §2.2 额度/能力两列 · §3 纪律 1 纠正）；
  `docs/deploy.md` §三 补「Key 生效顺序」与换档说明。

**实测数字（同一台机、同一个 `/v1/usage`）**

| 读数 | standard（旧 Key，12:5x） | **pro（新 Key，13:2x）** |
|---|---|---|
| `tier` | `standard` | **`pro`** |
| 买断总量 | 100,000（left **98,648**） | **500,000**（left **499,991**） |
| `per_min` | 120 | **300** |
| `heavy_quotas` 项数 | **2**（`kline-full` 200 · `backtest` 30） | **13**（`market-kline`/`quote-batch`/`kline-batch`/`snapshot-batch`/`fund-batch`/`chip-batch`/`shareholder-batch`/`technical-batch` 各 **200** · `finance-batch`/`profile-batch` 各 **100** · `kline-full` **500** · `backtest` **300** · `backtest-batch` **20**） |
| 本仓日预算闸 | 2000/日 | **2000/日（不随档位变）** |

**pro 能力实测（换 Key 后，各 1 次调用）**：`snapshot-batch` **2/2**（`sh600519` 1435.26 / `pe_ttm` 21.84；`sz000001` 12.07 / 5.39）·
`index-list` 翻页拉全 **1222**（500+500+222，去重仍 1222；⚠ 厂商清单写 1223，**差 1**，已入台账 §7 未核）·
`fund-flow` 单日 + **区间**（`start`/`end` ⇒ 11-10…11-13 共 4 行，厂商说的"沪深支持历史区间"**成立**）·
`auction` **84 行**（09:15–09:25 分钟级）。

**"Key 确实在用"的证据面**：`data/logs/dashboard-20261113.log` 里
`[ulist-fallback] 付费资金流补缺口：候选 1，实补 1，成功 1` ×**5**，与 `data/ashare_usage.json` 的 `used:8`（11-13）对得上
⇒ 生产路径**确实在调付费端点**（走 `/v1/fund` 补资金流缺口），不是"配了却没被调用"。
11-14 是周末、快照不动（`market_latest.ts` 仍是 `2026-11-13T07:06:51Z`）⇒ 当天没有新的付费调用可观察（如实记，不假装验证过）。

**没做（及原因）**
- **批量族接线**（`ashare_pe` 走 `snapshot-batch`、`ashare_quote` 走 `quote-batch`）：要写代码，而起点**工作区不干净**
  （`?? src/core/picks_agg.js` + `M picks_panel.js` + `M test_backtest.js` + `M AGENTS.md`，且 `picks_core --reexport` 正在跑）
  ⇒ 按"起点不干净不改代码"**没动**；接线后 `ashare_pe` 全池可从 **2220 次 ≈43 分钟** 降到 **12 次**，同时绕开 2000/日 预算闸。
- **付费当主源**（`ASHARE_QUOTE_PRIMARY=1`）：**仍不建议** —— `/v1/quote` 无 PE/市值，切主源会让那两列整列变空（台账 §5）。
- `data/pe_ttm.json` 未生成：当前付费只是**最后兜底**，不缺 PE；将来要切主源才需要（且届时应走 `snapshot-batch`，不是逐只）。

**门禁**：本轮只改文档 + 换凭据，`npm run check` 应与上一轮**同一失败集合**（起点红，来自外来 picks_agg WIP）——
判据 `diff <(grep -E "✗ 失败|^  - " /tmp/check-final.txt) <(grep -E "✗ 失败|^  - " /tmp/check-pro.txt)`。

## §七百三十五 pro 能力全池对拍：snapshot-batch 的 PE/市值与生产口径一致（2220 只，12 次调用）（2026-11-14）

**缘起**：上一轮换 pro 后停在"能调但没接线"。本轮先用 pro **量清楚"接了能拿到什么"**，再决定接线顺序——
全程只读（12 次调用），不改任何代码与数据。

**怎么测**：现池 **2220 只**按 200 只/批打 `/v1/snapshot-batch`（**12 次调用**），逐只与生产快照
`data/market_latest.json`（`date=2026-11-13`；`pe` 来自腾讯 `f[39]`、`mcap` 以元记）对拍。

| 指标 | 结果 |
|---|---|
| PE：付费 `pe_ttm` vs 生产 `pe` | **2220/2220 配对** · **2218 完全相等** · 1 只 ≤1% · 1 只 ≤5% · **>5% 零只** · 两边 `null` 均 0 |
| 市值：付费 `total_market_cap`（亿）vs 生产 `mcap/1e8` | **2220/2220 配对** · **2218 完全相等** · 1 只 ≤1% · 1 只偏 **2.7%**（`301660` 884.47 亿 vs 861.46 亿） |

**两个结论（都改变了原来的判断）**
1. `pe_ttm` 的口径在**全池**成立（此前只有 13/13 小样本）⇒ `snapshot_paid.PE_SEMANTICS = "pe_ttm"` 得到加强证据。
2. **"付费当主源会整列变空"只对 `/v1/quote` 成立**（9 字段）；`/v1/snapshot-batch` **同时给 PE 与市值**且全池对得上
   ⇒ 那句话**不该推广成"付费源没法当主源"**。真要说，只能说"**quote 这条**当主源会缺列"。

**接线约束（【算术】，输入见台账 §1.1/§8）**
- 5 分钟快照回路 = 2220 ÷ 8 轮 ≈ **2304 次/日**（`/v1/quote` 块 300）：pro 500k 买断 ⇒ **≈217 天**（标准版 100k ⇒ ≈43 天）。
- `snapshot-batch`：200 次/日 ÷ 12 次/轮 = **16 轮/日（≈30 分钟一轮）** ⇒ **喂不了 5 分钟回路**，只适合日频。
- `ashare_pe` 日频补 PE：今天 **2220 次**（> 本仓 2000/日 闸，补不完）→ 改 batch **12 次**，顺带刷新市值。

**没做（及原因）**：接线要改 `ashare_pe.js` / `ashare_source.js` / 对应测试，而**起点工作区仍不干净**
（`?? src/core/picks_agg.js` + `M picks_panel.js` + `M test_backtest.js` + `M AGENTS.md`，13:18 还起了一次 picks 运行进程）
⇒ 按"起点不干净不改代码"停手；且 `npm run check` 在这种起点上本来就红，改完**也无法用门禁证明**。
方案已写进台账 §9（三步、各自判据、一次只改一处），等起点干净或用户明确授权即可执行。

**文档**：`docs/ashareapi接口说明.md` 新增 §8（全池对拍）与 §9（接线方案），§2.2 的 `snapshot-batch` 行改为"全池跑通"。

**付费在生产里的暴露面（实测，用来判断"升 pro 到底改变了什么"）**：`data/logs/` 覆盖 **25 天**，
`付费资金流补缺口` 一共 **5 行、全部在 2026-11-13**（`候选1 实补1` ×5）；`ashareapi` 字样 **0 次**
（快照付费兜底一次都没触发）⇒ **升 pro 本身不改变看板的数据面貌**；要变必须接线（台账 §9）。

## §七百四十 2220 池 picks 第二轮：`panelReport` 聚合数组流式化（2026-11-14）

> 并发提交说明：本轮原定 §七百三十六，与同日的 pro 端点面一节撞号；按后续节号顺延为 §七百四十（内容与提交时间不变）。

**背景**：上一轮把 cache 2→0、峰值 7377→5437MB（本地）。本轮只动 `panelReport` 的聚合存储：
`none`（未入选）组占 99%+ 行，却为它保留 `f/e/r/fo` 全量数组，再让 `statsOf` 复制+排序求
**组统计根本不用的** median/std。

**改动**：
- 新增 `src/core/stat_stream.js`（80 行）：`list/push/stats/mean/winNet/merge/mergeXw`。
  `none` 组走 O(1) 流式桶（n/sum/win/net），`new/hold2/hold3` 仍保留小数组（要 concat）；
  过滤条件、求和顺序与 `statsOf` 逐值一致；`merge` 拒绝合并多个流式桶（防浮点求和顺序漂移）。
- `src/core/picks_panel.js` 的 `acc/hacc/regAcc/prev20/xn/xg/xd` 全部改为 `Agg.*`；`winNetOf` 转调
  `Agg.winNet`；`baseline/index/screenPortfolio` 仍走 `statsOf`（median 必需）。
- `test/test_backtest.js` 加固定向量：流式聚合 vs `statsOf` 的 n/mean/win（含 null/NaN/Infinity）。
- `AGENTS.md` src 模块 206→207；`tools/pack_deploy.js` 登记 `stat_stream`。
  ⚠ 模块命名用 `stat_stream`（不是 `picks_agg`）：它**不是**从 `picks_core` 拆出的，
  用 `picks_` 前缀会把 `picks-split-modules=27` 的口径悄悄改成 28。

**实测（冻结副本 `--reexport`，cache 0 / GC_AT 0.45）**：

| 配置 | 退出码 | 峰值 RSS（maxRSS） | 墙钟 | 产物 |
|---|---|---|---|---|
| 旧聚合 / 5120 | 0 | **5437MB** | ~24 min | 基线 |
| **新聚合 / 5120** | **0** | **5198MB** | ~24 min | **逐字节一致** |
| 新聚合 / 4608 | **134** | @4800MB（V8 堆溢出） | 24 min | — |
| 新聚合 / 5120 / GC_AT 0.40 | 未完成（36min+，采样 5066MB） | — | 太慢 | — |

`node tools/byte_diff.js ../dsh_memtest/R2d.js ../dsh_memtest/data/picks_data.js --mask-time`
⇒ `✓ 归一化后逐字节一致`（233,927B / sha256 `4b65578111d305e5`）。
⇒ 峰值 **−239MB（−4.4%）**，墙钟不变；生产 unit **不需要改档**（仍 5120/0.45）。
**软目标 5.0GB 未达到**：4608 会 OOM，GC_AT 0.40 太慢 ⇒ 剩余峰值主要来自面板行对象与 churn，
不是聚合数组；再往下要动行存储（L5），不在本轮。

**门禁（本地）**：`test_backtest` **40/0** · `test_picks --fast` **292/0** · `npm run check` **exit 0** ·
全套 `test_picks` **751/752**（唯一失败仍是 11b ①位置 |IC|=0.0505 的数据观测，未改断言） ·
`pack_deploy --check` **两种模式都 ✓** · `check_requires` 532 文件 / 984 处 ✓ · `constraints` 18 条 ✓。
**生产**：`--code-only` 已发布（backup `/opt/dashboard-backup-20261114-155214`、425 文件 / 29MB、
HTTP 302 / NRestarts=0）；隔离副本实测与下一夜 03:10 结果在本节后续补记。


## §七百三十六 pro 端点面全量探形 + market-kline 额度实测（+500 确认）；顺手纠正自己一条错判（2026-11-14）

**缘起**：用户拍板「先别改代码，只继续只读验证」⇒ 本轮把 pro **全部批量端点**都用小样本打了一遍（各 2 只/3 根），
并实测 `market-kline` 的计费口径。**零代码改动、零数据写入**。

**实测（14:00–14:06，同一把 pro Key）**

| 端点 | 抽样 | 耗时 | 内层形状（关键） |
|---|---|---|---|
| `kline-batch` | 2 只 × 3 根 | 1124ms | **数组**，9 字段（`last`=收盘） |
| `quote-batch` | 2 只 | 609ms | **数组**，1 行/只，9 字段（与单只 `/v1/quote` 同形） |
| `fund-batch` | 2 只 | 737ms | 对象：`main_net`/5·10·20 日聚合/排名/**`lhb`/`lhb_details`/`block_trades`/`margin`** |
| `finance-batch` | 2 只 × 2 期 | 1592ms | 对象：`{code, market, tables, data}`（多表） |
| `profile-batch` | 2 只 | 837ms | 对象：16+ 扁平字段 |
| `shareholder-batch` | 2 只 | 714ms | 对象：`{code, market, tables, data}`（多表） |
| `market-kline` | `codes=2` | **80ms / 421 B / 2 行** | 数组：`{code,time,open,high,low,close,volume,amount}`（不复权） |

**`market-kline` 的计费实测（这条以前只有厂商文档）**：调用前后各读一次 `/v1/usage` ——
`total_calls` **2257 → 2757（+500）**、`heavy_quotas.market-kline.used` **0 → 1**
⇒ **"1 次调用折 500 次额度"确实成立**；而**响应体与这 500 倍计费无关**（`codes=` 小样本只有 **421 B**）。
⚠ 全市场全量（不带 `codes`）的载荷/耗时**仍未跑**，已写进台账 §7。

**自己改正一条错判（值得记）**：上一轮我在台账里写「`quote-batch` 的 `data[i].data` 首键是 `"0"`，疑似按序号的字典」——
那其实是**数组下标**（`Object.keys(数组)` 返回 `["0"]`）。它**就是数组**，1 行/只，与 `/v1/quote` 同形。
教训：判形状必须用 `Array.isArray()`，别把 `Object.keys()` 的返回当字段名。台账已就地改正并留下这条记录（不静默改口）。

**判据命令**（可复跑，全部只读）：`node /tmp/shape_probe.js`（本轮临时脚本，未入仓）·
`node /tmp/mk_probe.js` · 或按台账 §6 的四条 CLI。

**没做**：接线（用户本轮明确"先别改代码"）；`fund-short`/`fund-south` 仍未跑（港股/美股口径，本仓无用例）。

## §七百三十七 pro 只读验证第二轮：港股两端口 + 吞吐实测 + 北交所前缀坑（2026-11-14）

用户拍板「先别改代码，只继续只读验证」⇒ 本轮补完剩余端点，并量了**真实吞吐**（此前只有 2 只的小样本）。

**实测（14:1x，同一把 pro Key，零代码/零数据写入）**

| 调用 | 规模 | 耗时 | 结果 |
|---|---|---|---|
| `snapshot-batch` | **200 只** | **768–1609ms** | 200/200 · 150 KB |
| `technical-batch` | **500 只** | **4986ms** | **500/500** · 572 KB · 55 列 |
| `market-kline`（`codes=2`） | 2 只 | 80ms | 421 B · 额度 **+500**（§七百三十六已记） |
| `fund-short`（`hk00700`） | 1 只 | 881ms | ⚠ `data` 是 **Markdown 表格字符串**（另有 `structured`/`tables`，与 `/v1/sector` 同型） |
| `fund-south`（`hk00700`） | 1 只 | — | `data` 是数组但**键为中文**（`持有比例(%)`=11.87 / `持股数量` 1,079,451,366 …） |

**自己踩的坑（值得记）**：第一次发 `technical-batch` 500 只，`failed=9`，点名全是 `sh920xxx`——
是我按"9 开头⇒深市"的错规则拼了前缀。**北交所 `920xxx` 必须 `bj`**（唯一真相源 `src/shared/market_of.js` 的 `symbolOf()`），
换成 `bj` 后 **500/500**。差点把"端点上限 491"当结论写进台账 —— 这类"看起来像上游限制、其实是我拼错"的读数，
必须先排除自己的口径。台账 §8b 已把这条钉住（接线不许自己拼前缀）。

**结论**：pro 的端点面已**全部跑通**（9 个批量端点 + `market-kline` 小样本 + 港股两端口）；
仍**未跑**的只剩：`market-kline` 全量（~785KB）、`fund-short/south` 美股分支、`finance-batch` 期数边界。
厂商"300 只 0.4 秒"与实测不符（本机 200 只 768–1609ms、500 只 4986ms，含 500ms 串行节流）——台账已标【厂商文档】。

**没做**：接线（用户明确"先别改代码"）；方案仍在台账 §9。

## §七百三十八 pro 只读验证收尾：market-kline 全量 5571 只 / 695KB（+500 额度）、finance-batch 边界 10×4 跑通（2026-11-14）

用户仍要求"先别改代码"⇒ 本轮把台账 §7 最后两条"未核"清掉（仍零代码/零数据写入）：

| 调用 | 规模 | 耗时 | 结果 |
|---|---|---|---|
| `market-kline`（**全量**，不带 `codes`） | 全市场 | **3905ms** | **5571 行 / 5571 只唯一** · **695 KB** · `date=2026-11-13` · 字段 `{code,time,open,high,low,close,volume,amount}` |
| `finance-batch`（**上限边界**） | 10 只 × 4 期 = 40 | 5465ms | **10/10，0 失败**（`只数×期数 ≤40` 贴着上限也能过） |

**结论**：`market-kline` 就是"1 次调用拿全市场某日日线"——5571 只、695KB、3.9 秒，
代价是**1 次折 500 次额度**（上一节已实测 `total_calls +500`）。⚠ 695KB 千万别直接读进 agent 上下文（会挤爆窗口），
要小样本就用 `codes=`（421 B）、要分页就用 `limit`/`offset`。

**只读验证到此收尾**：pro 的端点面（9 个批量 + `market-kline` + 港股两端口）**全部跑通并记录形状/耗时/额度**；
剩下三件都属"接线时才需要"的口径问题（`codes` 与 `limit` 同给、`fund-short/south` 美股分支、厂商吞吐读数）。

**仍未做**：接线（用户明确"先别改代码"）。台账 §9 的三步方案（`ashare_pe`→`snapshot-batch` 打头）原样待执行。

**收尾补测（同日 14:2x，2 次调用）**：① `fund-short` **美股分支可用**（`usAAPL` ⇒ Markdown 表格：`date=2026-10-15`、
`ShortRatio 0.9055`、`ShortShares 131,591,865`；⚠ **返回日期 ≠ 请求日期**，美股有自己 T+N）；
② `market-kline` 的 `codes`+`limit`+`offset` 组合：`limit` 生效、**`offset` 看起来没生效**
（`codes=2, limit=1, offset=1` 回的是第 1 只）⇒ 接线别依赖 `offset`。两条都写进台账 §7。

## §七百三十九 抓到一条会误导接线的计费口径：批量端点按"只数"扣额度，本仓闸按"调用"计（2026-11-14）

**怎么发现的**：`/v1/usage` 的 `total_calls` 从 2757 跳到 5652（+2895），远超我这一轮"十几次调用"的直觉
⇒ 做了一次受控测量（每次调用前后各读一次 `total_calls`）：

| 调用 | 只数 | `total_calls` 增量 |
|---|---|---|
| `snapshot-batch` | **3 只** | **+3** |
| `snapshot`（单只） | 1 只 | **+1** |
| `technical-batch` | **3 只** | **+3** |
| `market-kline`（5571 行） | 全市场 | **+500（固定，与行数无关）** |

**结论（改变了台账 §3/§9 的措辞）**：
1. **批量端点按"返回只数"扣额度**，"日额度 200/日"数的是**调用**，"买断总量 500k"数的是**只数**——两个数不能混。
2. 所以"全池 PE 2220 次 → 12 次"只在**调用数/墙钟**上成立（43 分钟 → 秒级），**买断额度仍是 2220/轮**。
3. ⚠ **本仓的 `DEFAULT_MAX_PER_DAY = 2000` 按 `call()` 调用计**，于是全池走 batch 时：**厂商记 2220、本仓台账只记 12**
   ⇒ 好处是**2000/日 的闸不再拦**（这正是接 `ashare_pe` 想要的效果），代价是 `data/ashare_usage.json` **不再等于真实消耗**，
   看额度必须看 `GET /v1/usage`（DSH 内 `ashare_usage`）。
4. `market-kline` 的 500 倍计费**与行数无关**（5571 行也只 +500）⇒ 之前"回填 1000 个交易日会把 500k 烧光"的算术改用 500/次，
   已把台账里那句"200 个交易日"改成 **1000 个交易日**。

**为什么值得单记一节**：这条口径如果没测，接线后会出现两个误导读数——① 以为"改成批量就省额度 185 倍"（其实只省调用/时间）；
② 本地台账看着只用了 12 次、实际厂商侧已扣 2220。台账 §3 纪律 3 已把这条钉住。

**边界补测（同日，3 次调用，全部返回 422 不扣"成功"）**：`snapshot-batch` / `quote-batch` 传 **201 只**、
`technical-batch` 传 **501 只** ⇒ 一律 **HTTP 422** + 文案"单次最多 200/500 支（当前 专业版）"，
**不是静默截断**。⇒ 接线时把块大小写错会**立刻炸**（比 `/v1/quote` 整池一次静默丢 9 只好），已写进台账 §2.2。

## §七百四十 接线第一处：补 PE 改走 `snapshot-batch`（2220 次调用/≈43 分钟 → 12 次/**14.6 秒**）（2026-11-14）

**缘起**：用户拍板 A（"等那笔 WIP 提交、`npm run check` 回绿后再接线"）。本轮开工前核对：WIP 已由对方提交
（`cb270eb` perf(picks) + `c603678`/`e603678` docs）、`git status` 干净、`npm run lint` **6 条全过** ⇒ 起点满足条件。

**做了什么（按台账 §9 的"一次只改一处"：只改补 PE 这一条链路）**
- `src/fetch/ashare_source.js`：新增 `api.snapshotBatch(codes)`，**走 `request` 直连**。
  ⚠ 第一版写成 `call("snapshotBatch", …)`，被小批自检抓到：**SDK 没有这个方法**
  （`SDK 没有方法 snapshotBatch`）⇒ 批取整块失败、全池**静默退化成逐只**（日志会出现"批取 0/5 只却仍写 5/5"）。
  改用 `request` 后真机 2220 只 **12 次调用**跑通。
- **新模块 `src/fetch/ashare_pe_batch.js`**：`BATCH_MAX=200` · `PATCH_MAX=30` · `fetchBatch()` · `makeFetcher()` · `selftest()`。
  拆出去的原因是**文长棘轮**：`ashare_pe.js` 231 行只许 +5（直接加会 +69 ⇒ lint 红）。
- `src/fetch/ashare_pe.js`（231 → **234** 行）：批取优先 + "批取漏掉/整块失败的那几只"单只补齐（**封顶 30**，防退化）；
  注入面向后兼容 —— 只注入 `fetchSnapshot` 的老测试**完全按注入跑**（不偷偷联网）。
- `test/test_ashare_pe.js`（43 → **44** 项）：6c 一条 `chk` 调模块的 `selftest()`（6 条自检：200 分块 / **bj 前缀** /
  `ok:false` 进 fail / 补漏封顶 30 / 批取全覆盖零单只 / 整块失败仍写盘）。
  ⚠ **不另开套件**：新测试文件要动 `assert-counts`/`constraints` 基线（属"改门禁基线"，得先问人）。
- `tools/pack_deploy.js`：BACKEND 登记新模块（否则 `test_dashboard` 的"后端依赖无未登记项"会红）；
  `AGENTS.md` 运行模块 **207 → 208**（文档数字 claim）。

**实测（真机 pro 账号，判据可复跑）**

| 项 | 改前 | 改后 |
|---|---|---|
| 全池补 PE | 2220 次调用 · ≈43 分钟（逐只 1.176s） | **12 次调用 · 14.6 秒**（`time` 实测） |
| 结果 | — | `data/pe_ttm.json` **2220 只**、`fail 0`、`dynDiff 2218` |
| 与腾讯 `pe` 对拍 | 13/13（旧小样本） | **2218 完全相等 + 1 只 ≤1% + 1 只偏 2.7%**（`301660`：−42.92 vs −41.80） |
| 额度 | 2220 只 | **2220 只（不变）**——厂商按"只数"扣，省的是**调用数与墙钟**（台账 §3 纪律 3） |

**幂等仍然有效**：同日再跑 `node src/fetch/ashare_pe.js` ⇒ 打印"不是交易日 ⇒ 跳过"（周末）；
`--dry-run` 的 `need` 语义未变（缓存日期不符才补）。

**门禁**：`npm run check` **exit 0**（全套件 + `assert_counts` + `acceptance` + `pack_deploy --check` 全绿，约 30 分钟；
`lint` 6 条 · `test_ashare_pe` **44** · `test_ashare_source` **162** · `test_dashboard` **601**）。
⚠ 期间 `docs/结构体检报告.md` 被 check 里的 structure_audit 重写（`src/fetch/` 39→40 个文件）——**同批提交**，否则它永远脏。

**没做（仍留在 §9）**：第 2 步（`quote` 主线切 `quote-batch`）与第 3 步（付费当主源）**未动**；
后者是"要用户拍板"的决策项（`/v1/quote` 无 PE/市值，且切主源会改口径）。

## §七百四十一 收盘链并发化（P1）：events/sectors/cyq 并行 —— 446.6s 的理论下限 322.5s（2026-11-14）

**缘起**：用户批准「专业版接口 × 数据更新效率」方案。先做 **P0（测量工具）+ P1（并发化）**：零付费额度、可回滚。
（付费批量在**历史抓取**上实测更慢 —— `kline-batch` 640 根/90 只 31.5s ⇒ 全池 ≈13 分钟，而 `bars` 全量 83.2s；
这条**明确不做**，见计划里的"不做清单"。）

**实测基线**（`node tools/pipeline_profile.js --log=data/logs/dashboard-20261113.log`，2026-11-13 15:xx 全链 **446.6s**）

| 步骤 | 耗时 | 占比 | 备注 |
|---|---|---|---|
| cyq | **160.9s** | 36.0% | 腾讯前复权日K 2193 只（conc 5） |
| events | **90.1s** | 20.2% | 东财 datacenter 7 类报表 |
| bars | **83.2s** | 18.6% | 腾讯前复权 2220 只 × 640 根 |
| chainfill | **68.2s（ERROR）** | 15.3% | ⚠ 这一步当天**失败**了（另案，见下） |
| sectors | 33.9s | 7.6% | 板块/两融/北向 |
| futuresBars / backtest / index / alerts / character / history | 6.2 / 2.0 / 1.2 / 0.4 / 0.2 / 0.2s | — | 本地为主 |

**为什么这三步能并发**：`events`/`sectors`/`cyq` 都只等 `bars`+`index`，彼此无依赖
⇒ 串行 **284.9s** → 并发 **160.9s**（取最慢的 cyq）⇒ 整链理论 **446.5s → 322.5s（−124s，−27.8%）**。

**改了什么（4 个源文件 + 1 个工具 + 1 条测试）**
- **新模块 `src/server/chain_parallel.js`**（98 行）：`plan/run/capOf/effectiveCap`。组间串行、组内并发
  （默认上限 **2**；`CHAIN_MAX_PARALLEL` 或 `o.maxParallel` 可调，夹在 1–4）；**可用内存 <1GB 自动降为串行**；
  结果**按步骤表顺序**返回（`chain_last_run.json` 的 results 与日志编号不乱）；**单步抛错只记该步 error、不打断同组**。
- `src/server/close_chain.js`（208→**209** 行）：循环体抽成 `runOne(st, i)`，交给 `PAR.run()` 调度；串行语义不变。
- `src/server/chain_steps.js`（行数几乎不变，+1）：`sectors`/`cyq` **前移**到 `events` 之后，三步标 `par: "fetch"`
  ⇒ 连续三步成一组。**依赖边一条没动**：bars→index→picks、bars→cyq→picks、bars→history→picks、sectors→sentiment、events→picks。
- **新工具 `tools/pipeline_profile.js`**（只读）：单步耗时画像 + 并发理论下限；`--last`/`--json`/`--log=<file>`；
  取"非 skipped 耗时之和最大"的那次链跑（启动补算/周末跑大多 skip，会误导画像）。
- `test/test_alerts_side.js`（**583** 行，+4）：§4b 加一条常驻断言 —— **并发组必须正好是 events/sectors/cyq**，
  且 8 条 DAG 关键边不许被顺序调整打乱（套件 **65 项**）。
- `tools/pack_deploy.js` BACKEND 登记 `chain_parallel.js`；`AGENTS.md` 数字 **209 模块 / 535 文件 / 988 处**。

**判据（全部实跑）**
- `node tools/pipeline_profile.js --log=data/logs/dashboard-20261113.log`
  ⇒ `events ‖ sectors ‖ cyq：串行 284.9s → 并发 160.9s（省 124.0s）` · `理论下限：446.5s → 322.5s`。
- 调度器行为（注入假步实测）：`cap=2` 真的并发（3×150–200ms 的步 → 625ms，串行应 ≈550+）、
  结果仍按步骤表顺序、`freeBytes<1GB` 自动串行（248ms ≈ 串行）、单步抛错 → 该步 error 且同组另一步照常 ok。
- `npm run check` **exit 0**（`test_dashboard` **601** · lint 6 条 · constraints 18 条 claim · assert-counts · acceptance · pack_deploy --check）。

⚠ **真链墙钟未实测**：2026-11-14 是周末，真跑链会大面积 skip（量不出差别，也不该为量数去动数据）。
**首次真跑要等下一个交易日收盘链**，判据三条：① 日志出现 `[并发] events ‖ sectors ‖ cyq（上限 2）`；
② `node tools/pipeline_profile.js` 新记录 ≤330s；③ 产物 `node tools/byte_diff.js <基线> <现值> --mask-time` 一致。

**另案（本轮只留证、不修）**：基线里 `chainfill` 是 **ERROR 68.2s**（2026-11-13 那次链的唯一失败步），
与本轮改动无关；要修它得单独看 `chain_fill.js` 的上游返回。

**没做（后续档，按方案顺序）**：P2 抓取并发度可配（免费）；P3 静态列 mcap/fcap（`snapshot-batch` 12 次/日）；
P4 增量 bars/cyq（需 `tools/bar_equiv.js` + 除权检测，预注册后才动）；B events 三段换 `fund-batch`。

## §七百四十二 P2 抓取并发度可配 + P3 日频静态列（市值/流通市值）落地（2026-11-14）

**缘起**：继续「专业版接口 × 数据更新效率」方案的第 2、3 档（P2 免费、P3 用 `snapshot-batch` 12 次/日）。

**P2（免费）：`bars_fetch`/`cyq_fetch` 的并发度终于能从链里调**
- 问题：`--conc` 只在 CLI 生效，而收盘链是**按模块调用**（`close_chain → run(mod, dir, opts)`）⇒ 链里恒为 5。
- 改法：新增 `src/shared/fetch_conc.js`（**唯一解析实现**）：`opts.conc` > `BARS_CONC`/`CYQ_CONC` > CLI > **5**；夹 1–12。
  `run(opts)` 解析、`refresh` 把 opts 透传（原先直接丢了 opts）。**默认行为一个字不变**。
- 判据：`node test/test_chain_skip.js`（**10 项**，新增一条 P2 断言：优先级/非法值回落/超 12 夹取）。

**P3（付费 12 次/日）：日频静态列 `static_cols.json`**
- `ashare_pe_batch.fetchBatch` 在同一次 `snapshot-batch` 里顺带取 `total_market_cap`/`float_market_cap`（亿元）；
  `ashare_pe.refresh` 写 `<数据根>/static_cols.json`（原子写）。
- `snapshot_paid`：`toSnapRow` 的 **`fcap` 不再恒 null**（此前 `fcap: null`）；`mcap` 优先 `fin_data`、缺失回落缓存
  （实测 `fin_data.mcap` **非空 0/2237**，等于没有）。缓存缺失 ⇒ 仍如实 `null`（不许拿别的字段顶）。
- **真机跑通**：2220 只 / **12 次调用 / 14.8 秒**，写出 `static_cols.json` **2220 条**。
- **全池对拍**（与生产快照 `market_latest`，元）：**mcap 2218/2220 完全相等**（差 <1 元），
  **fcap 2219/2220 完全相等**；仅 `301660`（884.47 vs 861.46 亿，已知）、`002134`（41.83/41.64 vs 41.79/41.58 亿，0.1–0.14%）有差。
- 判据：`node test/test_ashare_pe.js`（44 项，含批取自检新增"市值/流通市值 + static 往返"）、
  `node test/test_snapshot_paid.js`（**41 项**，新增"P3 静态列：mcap/fcap 由缓存填、缺失如实 null"）。

**没做（仍待）**：`ulist_paid.mergePrices` 的 **f9/f20/f21** 还未从静态列补 —— 那条只在"付费当活行情主源"
（`ASHARE_QUOTE_PRIMARY=1`，默认关）时才生效，属**要用户拍板**的档；本轮只把数据备齐。
P4 增量 bars/cyq（需 `tools/bar_equiv.js` + 除权检测）与 B events 三段替换仍未动。
