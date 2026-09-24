# 产业链监控看板 · 云服务器部署指南（腾讯云轻量 / 阿里云 ECS 通用）

## 一、部署文件清单

| 文件 | 作用 | 必需 |
|---|---|---|
| `server.js` | Node.js 服务：静态页面 + 数据代理（ulist/kline/fflow/px/txmin/sflow）+ **行情快照定时器** | ✅ |
| `storage_dashboard.html` | 桌面看板页面（32 套产业链预设 + 股性列） | ✅ |
| `mobile.html` | 移动端看板（PWA，路径 `/m`） | ✅ |
| `presets.js` | 产业链预设（**32 套 / 1106 条记录 / 929 只唯一标的**；2026-09-24 新增 `vna`「矢量网络分析仪(VNA)」链 15 只——整机自研 6 + 仪器分销/测试系统 3 + 上游射频器件 3 + 下游测试对象 3；此前 2026-09-15 重构固态电池链 32→18 只、重叠 25→13）。另：本文件同时定义 `boardOf`（main/star/bj 交易权限标注） | ✅ |
| `fin_data.js` | 业绩快照（2025年报+26Q1+26H1，含 ROE/毛利率/中报公告日；`fetch_fin.js` 批量补全，**覆盖 791/792**） | ✅ |
| `h1_data.js` | 2026H1 中报（净利+同比，**覆盖 791/792**） | ✅ |
| `quality.js` | 质量评级模块（A/B/C/D；含中报腰斩、26Q2亏损、微利低ROE、高ROE 维度） | ✅ |
| `daily_bars.js` | **日线缓存**（792 只 × 最近 61 日收盘 + 21 日成交量 + 年初价 + 每只 `ld`=末根日期，约 419KB）——看板该文件存在时**不再请求 /api/kline**，秒开 | ✅ |
| `daily_bars_long.js` | **服务端专用日线长历史**（792 只 × **210 日收盘 + 210 日成交量 + OHLC（开/高/低）**，约 4.75MB）。picks/backtest 的回放基础：面板天数、量能序列、① 的位置窗口、**短线三项成交性检验**（次日开盘成交 / 一字板不可买 / 跌停卖不掉）全靠它。**故意不进 `sw.js` 壳缓存、也不进 `server.js` 的 `STATIC_ALLOW`** —— 浏览器只用上面的 61/21 版本（有测试锁住这一条） | ✅ |
| `index_fetch.js` | **指数日线抓取器**（收盘后由 server.js 的 `doIndex` 自动跑，比 `doBars` 快得多；也可手动 `node index_fetch.js`，约 2 秒） | ✅ |
| `index_bars.js` | **服务端专用指数基准**（6 个宽基 × 601 日收盘，约 65KB）。选股面板的**大盘基准**——`theme`（池等权 − 指数）与 `vsIndex`（个股 − 指数）靠它才算得出来。**同样故意不进 `sw.js` / `STATIC_ALLOW`**（有测试锁这条，且打包审计会硬校验 `BACKEND_DATA` 不得出现在白名单里） | ✅ |
| `sentiment_archive.js` | **情绪/资金面逐日存档器**（收盘后由 `doSentiment` 自动跑）——把"只有当前截面"的输入（快照广度、板块资金流、两融、北向、温度计、指数涨跌）每天冻结成 `sentiment/YYYYMMDD.json`（2–60KB/天）。**当前故意不被选股/预警消费**：没有历史就没有验证，拿它打分即是前视；它的唯一用途是**为将来积累可回放样本**（≥60 天后才谈得上检验） | ✅ |
| `cross_archive.js` | **隔夜跨市场逐日存档器**（23:00 后由夜间链调用，与 `night_core` 同节拍、复用 30s 缓存）——把美股指数/期货快照每天冻结成 `cross/YYYYMMDD.json`（约 5–20KB/天，只冻「价格+时点」）。**同样故意不被消费**：隔夜档位系数（0.7/0.5）是约定值未经验证，先攒样本、攒够 60 天再验证「隔夜美股涨跌 → 次日 A 股」。手动：`node cross_archive.js [--list|--force|--offline]` | ✅ |
| `news_archive.js` | **消息面逐日存档器**（23:00 后由 server.js 的独立计时器调用）——把 `ai_news.json`（AI 写的并列层，E0）每天冻结成 `news/YYYYMMDD.json`（含 `summary` + 并列「消息面调整名单」`adjustment`）。**故意不被选股/预警/作战单消费**：消息面未回测，先攒样本、攒够 60 天再验证「消息面 → 收益」。手动：`node news_archive.js [--list|--force|--offline]` | ✅ |
| `ai_news_agent.md` | **消息面工作流**（`ai_news.json` 写入约定 + agent 每日任务：读周末/盘中新闻 → 结构化写入 → 并列「消息面调整名单」）。给 AI 助手用的操作手册 | ✅ |
| `night_core.js` | **明日作战单生成器**（23:00 后由 server.js 的独立计时器调用；`node night_core.js [--offline|--json|--no-write]`）。产出短线 10 只 + 中线 10 只 + 档位手册 + 退潮名单 → `night_data.js` | ✅ |
| `cross_core.js` | **隔夜跨市场环境**（美股指数等权档位 + 期货异动 + A股联动标签；`node cross_core.js`）。**不可回放 → 不参与排序**，只改建议仓位 | ✅ |
| `us_fetch.js` | **美股行情**（新浪 hq.sinajs，含**布局自检**：现价/昨收反算 vs 上游涨跌幅，差 >0.15pp 标 suspect 并剔除） | ✅ |
| `alerts_core.js` | **A股预警规则引擎**（PC/手机共用：涨跌幅/放量/资金异动/MA20/持仓止损） | ✅ |
| `signals_core.js` | **今日信号引擎**（连续资金流/放量新高/股性升温/质量动量，全库扫描；PC/手机共用） | ✅ |
| `events_data.js` | **事件与催化数据**（解禁/财报披露/业绩预告/龙虎榜/机构调研/大宗交易/融资融券，覆盖 791/792） | ✅ |
| `events_fetch.js` | 事件数据抓取器（收盘后由 server.js 自动更新，也可手动 `node events_fetch.js`） | ✅ |
| `bars_fetch.js` | 日线缓存生成器（收盘后由 server.js 自动生成；也可手动 `node bars_fetch.js`） | ✅ |
| `positions.json` | **持仓数据**（由页面「💼 持仓」写入，PC/手机共享；首次使用自动生成） | 运行时生成 |
| `auth.html` | **登录 / 注册页面**（深色主题，含默认口令提示与错误反馈） | ✅ |
| `auth_core.js` | **账号与会话模块**（scrypt 加盐哈希、Cookie 会话、登录限速、管理员用户管理接口） | ✅ |
| `users.json` | 账号库（首次启动自动创建 **admin / admin**；仅存哈希） | 运行时生成 |
| `us_data.js` | **美股自选数据（US_DEFAULT，看板启动必需；缺失会报 US_DEFAULT is not defined）** | ✅ |
| `futures_core.js` | **期货行情解析**（新浪三套字段布局：外盘 hf_ 15 字段 / 国内商品 nf_ 44 字段 / 中金所 50 字段**明确拒收**；双用模块，server.js require + 前端校验代码共用） | ✅ |
| `futures_data.js` | **期货看板配置**（7 分组 / 37 个默认品种 / 期货→A股联动 179 条，映射代码全部核对过在池内） | ✅ |
| `futures_view.js` | **期货看板渲染**（自包含：自带挂载/弹窗/折叠/60s 刷新，PC 与手机共用；找不到 `#futStrip` 即静默不启用） | ✅ |
| `picks_core.js` | **每日选股 v2 + 连榜**（**单一记分卡**：位置/趋势/量能/环节，满分 50，实盘与回放逐字相同——这是"能回测的规则=在跑的规则"的唯一实现方式；股性/质量/盘子/资金**退出计分**，降为门槛/标签；**门槛层**：ST/退、质量 D、涨停、成交额下限 1 亿、股性下限（仅实盘）+ 覆盖率上报；**组合约束**：单一环节 ≤2 只；**退出规则**：20 日内 −8%/−MA20/+25%/到期，净收益扣往返成本 0.30%；**建议仓位**：逆波动率 × 单票上限 20%；连榜统计；前瞻收益验证；**全池面板两口径对照**；**大盘量能状态**；证据台账 `buildLedger`；导出 `picks_data.js`。CLI：`--dry` / `--export` / `--reexport` / `--backfill N` / `--streak` / `--split`） | ✅ |
| `picks_view.js` | **选股面板渲染**（自包含；主表 `📈N` 连榜徽章；**证据等级徽章**与「本页结论最高证据等级」；**口径对照表**（v2 现行 vs v1 旧）；今日入选带**标签列**（质量/股性/流通/成交额/主力，均不计分）与**建议仓位**；**组合分布**与**门槛覆盖率**；退出规则与成本说明；方法论区块（等级表/门槛/禁用清单/台账）。PC 弹窗与手机「📈 选股」栏共用同一个 `#picksView` 挂载点） | ✅ |
| `picks_data.js` | 选股数据包（运行时生成，看板按需加载；含今日入选 / 连榜表 / 徽章映射 / 前瞻收益验证） | 运行时生成 |
| `picks_log.json` | **连榜的事实来源**（每日入选记录，追加式、按日期并集合并、保留最近 180 个日志日）。**不是派生文件**——重装时带上它才不会丢连榜历史 | 运行时生成 |
| `cyq_core.js` | **筹码分布（CYQ）算法内核**（双用：浏览器 `window.CyqCore` + Node `require`）。价格域切 150 桶、逐日 `×(1−换手率)` 衰减、当日换手按三角分布撒在 `[最低,最高]` 上（峰在 `(开+收+高+低)/4`），再由归一化分布取分位 → 获利比例 / 平均成本 / 90%·70% 成本区间与集中度。**与东财前端 CYQCalculator 同构**：用外部实现（第三方移植）在 60 根合成K线上固化的基准逐字段比对，**72 个比较最大偏差 0**（见 `test_cyq.js`） | ✅ |
| `cyq_fetch.js` | **筹码数据生成器**（`node cyq_fetch.js`；收盘后由 server.js 的 `doCyq` 自动跑，约 66 秒）。**筹码分布没有公开查询接口**——所有行情软件都是本地从「日K + 换手率」递推出来的，所以本脚本抓腾讯前复权日K（第 8 字段 = 换手率%，东财 `push2his` 的 f61 兜底）→ 调 `cyq_core` 逐日递推 → 写 `cyq_data.js` + `cyq_trend.js` + `cyq_bars_long.js`。**累积窗口默认 0（全历史累积）**：腾讯日K源端上限 641 根，窗口越长可回放天数越少（480 根只剩 5 个 20 日非重叠窗口 → 不可判；全历史累积有 29 个），而两者截面秩相关 0.9957/0.9869（n=792）。**严格因果**（t 日只用 ≤t 的数据，测试用"追加未来K线后历史值必须不变"钉死）。守卫：未到 15:05 不跑、当天已生成不重跑、0 只成功不覆盖旧文件、**`--limit` 调试模式不写正式产物**。**换手率第二来源（四十四轮）**：主源偶发缺字段/为 0 时，用**腾讯快照**补当根（`qt.gtimg.cn` 字段 38=换手率、44=流通市值→流通股本；只在**日期一致**时补，两条补法：字段 / 量÷流通股本；补过的只数写进 `CYQ_META.turnoverPatched`，正常为 0）。**`node cyq_fetch.js --verify-turnover 24`** 是可复现的一致性测量（实测 24/24 与主源**完全一致**、中位差 0.000pp） | ✅ |
| `cyq_data.js` | **筹码快照**（运行时生成，约 176KB）。792 只各一行：`w`获利比例 `ac`平均成本 `dev`现价乖离 `l90/h90/k90` 90%成本区间与集中度 `l70/h70/k70`、`pk`筹码峰、`tw5/tw20`获利盘变化、`tk20`集中度20日变化、`pos`现价在区间中的位置、`turn/tcum`换手、`lowTurn`（窗口累计换手<100% ⇒ 分布不可信）、`stale`（停牌）；另有 `CYQ_CHAINS`（31 条链的中位筹码画像）与 `CYQ_META`（算法/窗口/覆盖/自检）。看板**按需加载**（主表「获利盘%」列首次渲染时触发），**不进壳缓存** | 运行时生成 |
| `cyq_bars_long.js` | **筹码逐日长历史（服务端专用，约 3.5MB）**：600 天 × 792 只的获利比例与 90% 集中度（与 `daily_bars_long.js` 的 `DATES_LONG` **按位对齐**，可用同一个 `dayIdx` 取价格与筹码）。**故意不进 `STATIC_ALLOW`、不进 sw 壳缓存**（浏览器要的是上面那两份），登记在 `pack_deploy.js` 的 `BACKEND_DATA` 里；`picks_core` 用它把 4 个筹码候选因子放上 IC/四关检验台。手动：`node cyq_fetch.js`（约 66 秒） | 运行时生成 |
| `cyq_trend.js` | **筹码趋势序列**（运行时生成，约 158KB）：近 21 个交易日的获利比例与 90% 集中度，按全局交易日历对齐（停牌补 null）。只在打开筹码面板 / 个股详情筹码块时加载 | 运行时生成 |
| `cyq_hist.js` | **筹码峰直方图**（运行时生成，约 121KB）：792 只各 50 个桶（150 桶合并）× 0~99 的**形状**数据（按该股自身峰值归一 ⇒ 只能看形状、不能跨股比绝对量）。个股详情「🧱 筹码分布」块里画成 SVG（现价线 + 平均成本虚线的 + 90% 区间底衬，柱子按现价上下分色＝获利盘/套牢盘）。只在打开个股详情时加载 | 运行时生成 |
| `cyq_view.js` | **筹码视图**（PC/手机共用，自包含：自带样式与懒加载）。①主表「获利盘%」列（含平均成本/90%区间/筹码峰/20日变化 tooltip，角标 ▲集中 ▽分散，两头档位黄字）；②个股详情「🧱 筹码分布」块（含 90% 成本区间横条：一眼看出上方还有多少套牢盘）；③工具栏「🧱 筹码」链级面板（31 条链按中位获利盘排序 + 收敛/发散/深套只数 + 当前链个股筹码榜，点行开详情、点链名切预设）；④手机「🧱 筹码」抽屉与「长按看更多」里的同一块。**面板明写局限**：本地递推/前复权/窗口截断/未回测/**不参与选股排序与预警** | ✅ |
| `fresh_require.js` | **数据文件的「新鲜读取」**（指纹缓存版，后端专用）。收盘链是**同一个进程里先写后读**（doBars → doPicks/doBacktest/doSectors/doCyq），而 `require()` 的模块缓存存活整个进程 ⇒ 服务器长期不重启时会**静默用到前一天的数据**（实测过一次：连榜从此不再增长）。指纹 = size + mtime + 头/尾 64B：没变就复用解析结果（13.7MB 长历史从 ~340ms 降到 0ms），变了就重新解析。`picks_core` / `backtest_core` / `fetch_sectors` / `cyq_fetch` 四处共用同一实现 | ✅ |
| `ai_api.js` | **AI 接口实现**（`/api/ai/*` 的唯一实现，也给离线导出复用）。把**记分卡公式**（从 `CFG` 现算，不手抄）、**逐股打分拆解**（直接调 `scoreAt`，含组件贡献/门槛/可成交性/筹码/事件）与**因子证据**（IC/四关/留出段/台账）变成 JSON；另给**消息面**留一个并列层（`ai_news.json`，**不进记分卡、不改名次**）。用法见随包 `ai_api.md` | ✅ |
| `ai_export.js` | **AI 离线导出 CLI**：`node ai_export.js` → `ai_bundle.json`（不起服务、不登录，与 HTTP 同一份实现）；`--digest [链路]` 打印可直接贴进 AI 上下文的 Markdown 摘要；`--no-bulk/--compact/--out` 控制体积 | ✅ |

> **选股方法论**（9 条规律 / 证据分级 E0–E4 / 上线门槛 G1–G5 / 禁用清单 / 证据台账）见仓库内 `methodology.md` —— 与 `roadmap.md` 一样是**工作文档，不随部署包**（`pack_deploy.js` 的 `DOCS` 只含 `deploy.md`）。面板上每个结论旁的等级徽章由 `picks_data.js` 的 `ledger` 字段驱动，而 `ledger` 的等级由实测数字算出、非手写。
| `snapshot_core.js` | **行情快照核心**（server.js 定时器复用） | ✅ |
| `snapshot.js` | 快照 CLI（手动抓取 / `--fix` 增量补抓） | ✅ |
| `character.js` | **股性指标计算**（读 history → 生成 character_data.js） | ✅ |
| `character_fetch.js` | **股性指标计算（历史K线版）**：一次算出最近 N 个交易日股性，无需等待积累 | ✅ |
| `character_compare.js` | （工具）股性窗口对比：Spearman 秩相关 / Top榜重合度 / 分歧榜 | 可选 |
| `character_windows.js` | （工具）滚动窗口分析：市场波动率是稳定还是漂移（判断样本天数够不够） | 可选 |
| `character_data.js` | 股性数据（看板"股性"列数据源；随快照每日自动更新） | ✅ |
| `history_tidy.js` | （工具）整理 history：每日只保留最完整的一份快照 | 可选 |
| `history_backfill.js` | **历史快照回填**（补齐早期 613 只 → 792 只，供多日对比；见「一·C」） | 可选 |
| `history_compare.js` | **多日对比 CLI**（今日 vs 上一交易日：资金反转/涨幅改善/进出榜） | ✅ |
| `history_core.js` | **多日对比内核**（覆盖守卫 + 无效行过滤；看板/脚本共用） | ✅ |
| `history_export.js` | **多日对比数据包生成器**（收盘后由 server.js 自动刷新 `history_recent.js`，看板懒加载它） | ✅ |
| `snapshot_health.js` | **数据健康判定**（快照失败/降级/陈旧/存档覆盖 → 页面横幅） | ✅ |
| `backtest_core.js` | **信号回测引擎**（逐日回放 + 基线对比；server.js 收盘后刷 `backtest_data.js`） | ✅ |
| `backtest_data.js` | 回测汇总（运行时生成，看板「信号体检」按需加载，约 3KB） | 运行时生成 |
| `fetch_sectors.js` | **板块资金流/两融/温度计抓取器**（server.js 收盘后刷 `sectors_data.js`；`--only boards\|margin\|north\|heat`） | ✅ |
| `sectors_data.js` | 资金纵深数据（运行时生成，看板「🌐 资金纵深」按需加载，约 90KB） | 运行时生成 |
| `alerts_server.js` | **服务端主动告警 + 推送投递**（同 `alerts_core` 规则、持仓范围、30 分钟去重、webhook、alerts_log） | ✅ |
| `push_core.js` | **Web Push（零依赖）**：RFC 8291 aes128gcm 加密 + VAPID ES256，首次运行自动生成 `vapid_keys.json` | ✅ |
| `alerts_log.json` | 服务端告警记录（运行时生成，最近 500 条） | 运行时生成 |
| `push_subs.json` | 推送订阅表（运行时生成，含 endpoint/keys/账号） | 运行时生成 |
| `vapid_keys.json` | VAPID 密钥（运行时生成；**删除后所有订阅需重新订阅**） | 运行时生成 |
| `backup.sh` | **备份与轮转**（tar.gz + `--keep` 保留份数 + `--dir` 指定目录 + `--no-secrets`） | 建议 |
| `pack_deploy.js` | **部署包生成器（在开发机上跑）**：完整性校验 + 打 `dashboard-deploy.zip` + 回读校验 | 开发机用 |
| `sectors_match.json` | （可选）链→板块手工覆盖映射 `{"chainKey":"板块名"}` | 可选 |
| `history_recent.js` | 多日对比数据包（运行时生成：`node history_export.js` 或服务收盘后自动） | 运行时生成 |
| `history/` | **每日快照存档（股性数据基础，建议随包上传，部署后立即有股性）** | 建议 |
| `manifest.webmanifest` + `icons/` | PWA 元数据与图标（"添加到主屏幕"） | 可选 |
| `sw.js` | Service Worker（离线缓存壳；**本轮升到 v12**：数据文件改 network-first） | 可选 |
| `fetch_fin.js` | 业绩数据批量抓取工具（见附录 A） | 可选 |
| `setup.sh` / `dashboard.service` | 服务器一键安装 + systemd 常驻 | 可选 |

> 说明：看板数据全部来自免费公开接口（东财/腾讯/新浪），**部署到大陆云服务器后访问这些接口比本地更快更稳**（本地沙箱有限流）。实时行情走同源 `/api/*` 代理，无需改代码。
> **新增能力**：server.js 在交易时段自动快照（默认每5分钟 → `market_latest.json`，每日一份存档 `history/YYYYMMDD.json`），并自动重算股性指标（`character_data.js`）；**收盘后（≥15:05）还会自动生成日线缓存 `daily_bars.js`**（每天一次）——无需 cron。

## 一·C、本轮新增：数据可信度层（roadmap E1，2026-09-15）

> 背景：早期 `history/` 每天只有 613 只（股票池后来扩到 792 只），拿这些日期做"今日 vs 昨日"会把 179 只从未入档的标的误判成"新进榜"；停牌股在原快照里 price=0，会被算成 −100%。本轮把口径和可见性一并修好。

| 能力 | 文件 | 说明 |
|------|------|------|
| **① 历史回填** | `history_backfill.js` | 用腾讯不复权日K补 `price/chg/chgAmt/vol/amount/OHLC/prevClose`，东财 `fflow` 日级补 `mainFlow/xlFlow/mainPct`；回填行带 `bf:1` 标记（**换手率/PE/市值历史不可得，为空**）。幂等、可续跑（`history_backfill_fail.txt`） |
| **② 覆盖元信息** | 同上 | 每个存档写入 `coverage:{have,pool,withPrice,noData}` 与 `partial`/`partialReason`；周末存档标 `nonTrade:true` |
| **③ 对比口径守卫** | `history_core.js` | 只统计两天**都有有效数据**的标的；`price<=0` 一律剔除；任一日 partial 或样本不足则**拒绝出排行**；`pickPair()` 自动跳到最近一对完整截面 |
| **④ 对比 CLI** | `history_compare.js` | `node history_compare.js` 打印资金由流出转净流入 Top / 由流入转净流出 Top / 涨幅改善 Top / 进出榜；`--json` 供 AI 消费；`--export 20` 生成前端按需加载的包 |
| **⑤ 数据包自动刷新** | `history_export.js` | 收盘后由 server.js 自动重生成 `history_recent.js`（`[history] 多日对比数据包已生成：N 日` 是日志关键字）；手动 `node history_export.js` 亦可 |
| **⑥ 看板对比视图** | 工具栏「📊 多日对比」 | 懒加载数据包（首屏不加载 350KB）→ 覆盖行 + 三张榜单 + 进出榜；点任意行切到该股所在产业链并搜索它。两日覆盖量级相差 >20% 时自动省略"进出榜"（避免股票池扩容被当成大量新进） |
| **⑦ 数据健康横幅** | `snapshot_health.js` + `/api/health` | 页面顶部横幅显示：快照全失败 / 只走腾讯降级 / 快照超时未更新 / 日线缓存陈旧 / 历史存档覆盖不足。桌面与手机端同一结论，点击收起，每 60 秒自检 |
| **⑧ 今日信号面板** | `signals_core.js` | 桌面工具栏「🎯 今日信号」+ 表格下方信号行（点类型即把表筛成该类）+ 行内 🎯 徽章；手机端「🎯 信号 N」一键只看有信号。规则与数据依赖见下 |
| **⑨ 持仓决策视图** | 持仓弹窗内 | 每只持仓：入选理由（presets.js 的 note）· 所属链 1/5/20 日与资金流及象限 · 仓位占比与当日盈亏贡献 · 距止损（%/元）· 距目标（默认 成本×1.1，可自设「目标价」列）· 风险提示 · 换股建议 · 同链候选表（优先"今日有信号"，点行看曲线） |
| **⑪ 资金纵深（板块/两融/温度计）** | `fetch_sectors.js` → `sectors_data.js` | 工具栏「🌐 资金纵深」：市场温度计（涨跌家数/涨跌停）· 行业板块资金流入流出 Top10 · 概念板块 Top8 · **链→板块对照**（链内 20 日 vs 同板块涨幅）· 两融余额与加仓/减仓/杠杆拥挤度三榜 · 北向按"已停更"标注不可用。手动重跑：`node fetch_sectors.js` |
| **⑫ 多端同步** | `/api/sync` → `memo.json` | 自选/预警阈值/列配置/字号/密度 跨设备同步（**白名单 key + 单账号 64KB 上限 + 按账号隔离**）；本地为空时从服务端恢复，改动后 150ms 防抖推送；服务端不可用时不影响本地使用 |
| **⑬ 移动端对齐** | `/m` | 「🔗 链级轮动」（31 条链强弱，本地计算零请求，点行切链）与「📅 事件日历」（未来 30 天解禁/披露 + 近 7 天预告/龙虎榜） |
| **⑮ 服务端主动告警 + 推送** | `alerts_server.js` + `push_core.js` | 工具栏「🔔 推送」：查看推送状态/订阅/发测试通知/看服务端告警记录。快照后自动评估（范围默认**持仓**、仅**风险类**、同标的同规则 30 分钟去重），触发即推 Web Push + Webhook。环境变量：`ALERT_WEBHOOK`、`ALERT_WEBHOOK_TPL`、`ALERT_SCOPE=pos\|watch\|all`、`ALERT_MIN_LEVEL=down\|all`、`ALERT_DEDUP_MIN`、`ALERT_OFF=1`。手动验证：`node alerts_server.js --dry` / `--test-push` |
| **⑰ 期货异动告警** | `alerts_core.js`（规则）+ `futures_fetch.js`（行情）+ `/api/futures` | **复用上面同一条投递链路**（去重 → `alerts_log.json` → Webhook → Web Push），只是多了一类规则 `futPct`。阈值**一品种一个数**（A50 0.8%、原油 3%、碳酸锂 4%…，未单列取 2.5%）——统一一个数会让 A50 天天响、原油从不响。触发消息带**链路含义**：`▲ +4.47%（阈值 3%）→ 利好 中国石油/中国海油… 等9只；承压 恒力石化/荣盛石化… 等6只`。面板顶部同步显示 `⚡ 异动 N`，**阈值由 `/api/futures` 下发，与推送依据同一组数**。环境变量：`ALERT_FUT=0`、`ALERT_FUT_DIR=both\|up\|down`、`ALERT_FUT_PCT`（JSON 覆盖）、`ALERT_FUT_MIN`（独立节拍，默认 15 分钟，`0`=关闭）、`ALERT_FUT_GAP_SEC`。**阈值可在桌面「⚙ 预警设置 → 期货异动阈值」逐品种编辑**（开关/方向/默认值/逐品种/恢复出厂），写入同一份 `aacfg` 并随 `/api/sync` 同步到服务端，改完面板 ⚡ 立刻跟着变。手动验证：`node alerts_server.js --dry --futures-only` |
| **㉙ 选股连榜拆成「短线榜 / 中线榜」** | `picks_core.js` 的 `CFG.TRACKS` / `pickBothTracks()` / `midAdmission()` → `picks_log.json`（一天两榜）+ `picks_data.js` 的 `tracks` + `picks_view.js` 的 `pkTrackHead` 等 | 拆之前一份 top10 同时当短线与中线名单用，而两者的期限/退出/成本口径完全不同，且「连榜越长越好」这条结论**是期限相关的**（3 日口径已被否证、20 日口径下持续组是全项目唯一正净收益处）→ 混在一张表里必然被误读。**拆法：排序不动、分野在准入** —— 两榜都是 v2 那 50 分（中线只有 6 个非重叠窗口，没有证据换排序），中线多四条**工程约束**准入：质量 A/B · 成交额 ≥2 亿 · 收盘 > MA60 · 近 5 日 ≤+25%。实测：短线候选 565 → 中线放行 160（剔除 405：MA60 287 / 成交额 106 / 质量 11 / 追高 1），**两榜今日重叠 10%**。日志一天两榜（`picks` + `picksMid` + `coverageMid` + 剔除直方图），两榜各有自己的连榜/验证/证据等级/组合；**老日志缺这一列时既不算入选也不算缺席**（`unmeasuredDays` 如实报）。主表徽章两枚：📈 短线 / 🎯 中线。工具栏也拆成**两个按钮**（📈 短线选股 / 🎯 中线选股），各自带着焦点打开同一个弹窗；面板顶部还有「两榜对照 / 📈短线 / 🎯中线」切换条（就地重绘、不重新取数），该弹窗单独放大到 `min(1520px,97vw) × 94vh`（内容最多，其他弹窗仍是 860px）。命令：`node picks_core.js --streak`（两榜连榜+验证）· `--dry`（两榜今日清单）· `--backfill 60 --export`（补齐两榜历史） |
| **⑲ 每日选股 v2 + 连榜** | `picks_core.js` → `picks_log.json` / `picks_data.js` + `picks_view.js` | **v2 单一记分卡**（满分 50，只用可回放项）：实盘与回放逐字同一套打分 ⇒ 回测结论可直接外推。股性/质量/盘子/资金**不再计分**，降为门槛与标签（它们要么是当前快照、要么仅实盘可得，拿去排序就没法回测）。新增**成交额下限**（v1 奖励小盘却无流动性下限，等于把最难成交的票排到最前）、**单一环节上限 2 只**（v1 按环节加分，集中度被当成优点）、**退出规则与持有期**（20 日内 −8%/跌破MA20/+25%/到期）、**往返成本 0.30%**、**逆波动率建议仓位**。工具栏「📈 短线选股 / 🎯 中线选股」（**两个入口按钮**，各自落到对应榜）看今日清单 / 连榜榜 / **面板实测**；主表名称列显示 `📈N`（短线）与 `🎯N`（中线）两枚徽章。**连榜是入选记录，不是买入信号**——面板始终显示局限与证据等级（前视/幸存者/成本/非预测）。手动：`node picks_core.js --export`、`--backfill 30`、`--streak`、`--split`、**`--reexport`（只重算数据包、不写日志）** |手动：`node picks_core.js --export`、`--backfill 30`（回放补历史，逐日标 `bf:true`）、`--streak`（打印连榜表与验证）、`--split`（打印两假设拆分面板）、`--reexport`（只按现有日志重算数据包，**不重跑当日选股、不写日志**） |
| **⑱ 连榜新进告警** | `alerts_core.js` 规则 `pickStreak` + `picks_log.json` | **默认关闭**（「连榜越长越值得建仓」已实测否证 → 本告警只当"入选记录"提醒、不当买点，须在「⚙ 预警」手动开启）。开启后连榜**刚够线**的那天推一次（`streak === minDays`，默认 3 天）——不是"≥3 就每天推"，那样同一只票会连推 5、6、7… 天，而真正有信息量的是**第一次达标**那一刻。与期货一样走独立通道（不受 `ALERT_MIN_LEVEL=down` 影响，因为它是机会类）。消息自带诚实标注：`连续 3 天入选每日选股，其中 1 天有资金确认（含 2 天回放）`。**拆榜后两条轨道各算一次，消息带榜名**（`（中线榜）连续 3 天…`），「⚙ 预警设置」的预览也按两榜分别报"会命中几只"。环境变量：`ALERT_PICK=0`、`ALERT_PICK_MIN=3`。阈值在「⚙ 预警设置 → 连榜新进告警」里改（同一份 `aacfg`）。手动验证：`node alerts_server.js --dry --picks-only` |
| **⑳ 大盘基准（两层基准）** | `index_fetch.js` → `index_bars.js` | 在此之前全项目**一个指数都没有**：所谓"超额"一直是「个股 − 当日全池等权均值」，那是**池内相对**口径，回答不了"相对大盘有没有超额"。现在面板同时给：`exc`（池内）· `theme`（池等权 − 指数）· `vsIndex`（个股 − 指数 ＝ exc + theme）。**主基准不写死**，按池流通市值中位数实测选定（当前 220 亿 → **中证500**）；对齐用**序列末尾**而非日期字符串（`ymdOf` 按自然日回推、不跳周末）。附**和解差自检**（`vsIndex` vs `exc+theme`：全池对照组 ≈0、n≥1000 的组 ≤0.07pp）写进数据包并显示在界面上。手动：`node index_fetch.js`、`node picks_core.js --split` |
| **㉑ 因子 × 期限 IC 矩阵** | `picks_core.js --ic` → `picks_data.js` 的 `ic` | 把记分卡的每个因子**单独**拎出来，在 1/3/5/10/20 日上量 rank-IC（Spearman，**逐日算完再平均**；并列取平均秩；常数因子记 null 而**不记 0**）。每格同时给：`h1/h2` 前后半段（**反号 = 不稳定，该期限不可用**）、**独立窗口数**（天数 ÷ 期限）、`t` 值、以及按因子值分组的**前/后 20% 前瞻收益差**（`edge` = 按设计方向的好端−坏端）。判读文本由后端算出（**方向写进文本**："与设计方向相反"），前端只读文本判可用性——单一真相源。实测结论：**总分 IC 在每个期限上都是负的；③量比是唯一显著的格子且方向相反** |
| **㉘ 明日作战单的两个语义修正（端到端验收）** | `cross_core.js` 的 `sessionOf()` + `night_core.js` 的 `poolHistory()` + `picks_view.js` 的 `pkCutReason()` | 按用户真实路径跑了一遍端到端，修掉两个**会误导人**的缺口：①**行情新鲜度**原来按"全部标的最新的那个"判，而盘前个股（NVDA）时间戳是"现在"、指数（道指/纳指/标普）还停在上一交易日收盘 —— 会把"昨天的美股"标成"今晚盘中"。改为**只看档位用到的四个指数**，≤30 分钟＝今晚盘中 / ≤24 小时＝上一交易时段。②**减仓判据**原来主要看"今天是否在池"，而实测每日换手 **8.39/10** → 单日掉出几乎必然、会天天误报；改为**按优先级**：跌破止损 → 已达目标 → 破 MA20 → 破 MA5 → 连续 ≥3 天不在池，**仅 1–2 天不在池不算理由**。实测当前持仓由"不在池"变为「**走坏：跌破 MA20（13.49）**」 |
| **㉗ 成本侧作战计划（换手率 + 最优持有期）** | `picks_core.js` 的 `costPlan()` → `picks_data.js` 的 `costPlan` | 承接「因子全部卡在成本」的结论。**① 换手率实测：每日平均替换 8.39/10 只、完全没换 0 天，隐含持有期只有 1.19 天**；而退出规则实测持有 2.72 天 —— **两个口径不是同一件事**：照名单每天调仓成本/天 **0.25%**，按退出规则持有只要 **0.11%（差 2.3 倍）**，这就是一条可执行的操作纪律。**② 毛/净随持有期曲线**（同一批入选股票日）：净/天 从 1 日 **−0.23%** 一路改善到 10 日 **−0.04%**（成本摊薄在起作用）但**从未转正**；唯一非负的 20 日（+0.01%）只有 **6 个独立窗口 → 不可判**。**③ 还差多少是可算的**：最好的可判档位 10 日还差 **0.04%/天**。命令：`node picks_core.js --cost` |
| **㉚ 股性该不该进排序（可回放版 + 四关 + 正交化）** | `picks_core.js` 的 `CFG.CHAR` / `charAt()` / `charCheck()` → `picks_data.js` 的 `charCheck` + `picks_view.js` 的 `pkCharBlock` | v1 给股性 12/100 分、v2 给 0 分，**两边都没证据**：v1 的 12 分不可回放（`character_data` 只有当前快照），v2 的 0 分从未被检验。本轮先把股性**做成可回放**（σ×3 + 平均振幅×1.5 + 大涨×2 + 涨停×3，30 日窗口；**不取换手项** —— 它需要流通股本，只有当前 fcap，取它＝前视），实测与存档 `s30` 的当日截面秩相关 **0.989**（n=792）→ 去掉换手项不改变排序。再按四关检验 **v1 的原主张（sign=+1 高股性更好）**：实测每个期限 IC 都是**负的**（−0.026 ~ −0.057）、\|t\| ≤ 1.9、多数期限两半段反号 → **方向与 v1 主张相反且不显著**，四关 0 个期限通过 ⇒ **排序里保持 0 分**；同时明令**不许把符号翻转**当新因子（方向是先验，同段数据反转＝二次假设）。另报两件事：① 与 ③量比 的秩相关只有 **−0.053**、正交化后 IC 几乎不变 → 它**不是**「把量比换个名字」；② **隐性暴露**：今日短线榜股性中位 20.8 vs 全池 13.4。命令：`node picks_core.js --char` |
| **㉛ 左侧「预挂单」清单（提前埋伏的执行入口）** | **新增 `leftside_core.js`**（算法唯一实现）· `leftside_watch.js`（CLI）· `server.js` 的 `doLeftside`（收盘链）· `picks_core.js` 的 `pack.leftside` + `picks_view.js` 的 `pkLeftsideBlock` | 现行记分卡是**右侧**的（②站上 MA20 + ③温和放量 都是"转折已发生"的结果），结构上买不到低位 —— 实测 002281 在低位两天只给 **4.7/50**（名次 431/792），转折日跳到 49.2。所以另给一份**低位观察池 + 预告 + 预挂限价**：池 = 收盘 < MA60 且 61 日区间位 ≤35%；预告 = 池 + 当日涨 ≥2% + 量比 ≥1.3。**它唯一确定的优势是入场价**：实测转折日开盘仅高于前收盘 **0.37%**（169.00 对确认日开盘 188.00，差 11.4 个百分点）⇒ 必须**开盘前预挂限价**，等信号确认再买会贵约 11%。本轮把它**接进收盘链**（每天 15:05 后自动重跑，`leftside_watch.json` 不再过期）+ 看板新增一栏（预告表含**预挂限价**列 / 观察池 / 执行四条 / **时效标签**：收盘后口径＝对下一交易日开盘有效、盘前口径＝对今天开盘有效）。算法抽成 core 后 CLI 输出**逐字未变**；`--write` 带"≥15:05 且当日未生成"守卫，`--force` 可覆盖。**纪律：不改默认排序**（`CFG.variant` 仍是 v2），且**没有已验证的超额**（净 +0.07%/3日、非重叠 t≈1.9、三段反号）—— 它改的是"你看到哪些票、以什么价买到"，不是收益期望。命令：`node leftside_watch.js --pool 25` · `node test_dashboard.js`（新增 8n 小节） |
| **㉖ 候选因子筛选（还能不能优化）** | `picks_core.js` 的 `screenIC()` / `compositeIC()` / `screenPortfolio()` / `extraFactors()` → `picks_data.js` 的 `icScreen` | 把日线上**能算出、且此前从未量过**的可回放因子（前 1/5 日收益、隔夜跳空、振幅、收盘区间位置、距 MA5/20/60、20 日波动率、上涨占比、5日/20日量比、**30 日股性**）一次性摆上来量。**四关**：两半段同号 + \|t\|≥2 + 与方向假设一致 + \|有效价差\| ≥ 往返成本 0.30%。**实测仍 0 个通过 —— 卡在成本，不是卡在统计**：最强的 `5日均量/20日均量` 在 1/3 日 IC≈−0.025、\|t\| 2.1–2.2、两半段同号，但价差只有 0.07–0.08%。等权合成在 **IC 层** 1 日看似 +0.032（t=1.83、两半段同号），**但组合层（每日 top10 当日均值超额、t 按日算）是 −0.08%** —— 由此修出两条方法学：**IC 正 ≠ 选出的票能赚**、**t 必须按日算**（股票日会把 t 高估数倍）。带 `residOn` 的候选另报 `corrWith` / `icResid` / `tResid`（逐日截面正交化，防重复计分）。命令：`node picks_core.js --screen` |
| **㉕ 🌙 明日作战单（23:00 后）** | `night_core.js` + `cross_core.js` + `us_fetch.js` → `night_data.js` + `picks_view.js` 的 `pkNightBlock` | 每天晚上 **23:00 后**自动生成，次日开盘前可用。**短线 10 只 + 中线 10 只**，每只带分数/质量/成交额/建议仓位/**失效条件（止损价·离场均线·最晚持有日）**/外部联动。①**两池的差别在准入不在排序**（`CFG.PROFILES` 不改排序，所以中线用「质量 A/B + 成交额 ≥2 亿 + 收盘 > MA60 + 近 5 日 ≤+25%」过滤，实测从 80 只候选剔除 58 只、**两池重叠 10%**）；②**隔夜层**：美股四指数**等权**档位（±0.5% 分 risk-on/neutral/risk-off，等权是为了不拍权重）+ 期货异动 + 个股/环节联动标签（阈值复用 `alerts_core.futThreshold`）；③**档位只改建议仓位**（×1.0/×0.7/×0.5，`NIGHT_REGIME_FACTOR` 可覆盖），**不改名单不改分数** —— 美股/期货**无历史存档、不可回放**，进去排序就是第三次犯"用当前快照给历史打分"；④**建仓/加仓/减仓**在浏览器里与 `positions` 合并（持仓按账号隔离，服务端不碰）；⑤必报**外部联动覆盖率**（实测个股级 0/环节级 4/无 15）与"抓不到就说抓不到"。`NIGHT_OFF=1` 可关；手动 `node night_core.js`、`node cross_core.js` |
| **㉔ 短线 / 中线 两套作战板** | `picks_core.js` 的 `shortPlan()` / `midPlan()` / `boardsPlan()` → `picks_data.js` 的 `shortPlan` / `midPlan` / `boards` | 两块板子结构相同、**结论类型完全不同**，因为证据强度差 8 倍：短线 **48** 个非重叠窗口（可判）、中线只有 **6** 个（**不可判**）。对照表每一列都是实测值：实测持有 **2.70 天 vs 7.48 天**、主导离场 **跌破 MA5 58% vs 跌破 MA20 80%**、成本/天 **0.11% vs 0.04%**。⇒ ①要调持仓时间该调**均线**而不是 `maxDays`（"到期"几乎不发生，短线仅 9%）；②中线唯一确定的结构性优势是成本；③**新增理论**：判据的功效也取决于样本量 —— n<6 只能说「证据不足」，不许说「被否证」（用短线判据否证中线，会把"样本不够"读成"策略无效"）；④路由的维度是「**期限 × 状态**」，且两条期限的状态画像**方向相反**（短线在缩量最好、中线在缩量最差、中线在放量最好）。命令：`node picks_core.js --boards` / `--short` / `--mid` |
| **㉓ 只做短线（作战板 + 短线原生排序）** | `picks_core.js` 的 `shortPlan()` / `CFG.VARIANTS` → `picks_data.js` 的 `shortPlan` | 用户的操作习惯就是短线，所以把"短线"落成三样**能读的数字**：①**成本纪律**（成本/天 = 往返 0.30% ÷ 持有天数）；②**排序变体实测**：`s1`（短线原生，按 IC 矩阵 1 日列把 ②③ 反向、④剔除，**不引入新参数**）与 `auto`（再按当日量能路由：缩量/中性→s1、放量→v2）；③**判据结论**（全样本超额>0 且前后半段都>0 且与 v2 名单重叠<60%）。实测 auto 全样本 **+0.17%**、留出段 **+0.40%**、三种量能状态全为正 → 本项目迄今**唯一过 G6** 的候选，但前半段 −0.01% 未过"两半段都>0"，故**按既定判据不转正、默认仍是 v2**；启用方式 `node picks_core.js --export --variant auto` |
| **㉒ 情绪/资金面逐日存档** | `sentiment_archive.js` → `sentiment/YYYYMMDD.json` | 把"只有当前截面"的输入（池内广度/中位涨幅/涨跌停/成交额、板块主力净流入、两融、北向、温度计、指数涨跌）每天**冻结**一份。**当前故意不被选股/预警/信号消费**——没有历史就没有验证，拿它打分就是又一次"用当前快照给历史打分"的前视（本项目已翻过两次的坑）。`inputLedger()` 把"哪些输入可回放"机器化写进 `picks_data.js` 并显示在「输入可用性台账」里（≥60 天才标记为可回放）。手动：`node sentiment_archive.js --list` / `--force` |
| **⑭ 备份** | `backup.sh` | `./backup.sh` 打包 history + 关键数据到 `./backups/`，保留最近 14 份；`--no-secrets` 排除 users/positions/memo。cron：`40 15 * * 1-5 cd /opt/dashboard && ./backup.sh >> /var/log/dsh-backup.log 2>&1` |
| **⑩ 信号体检（回测）** | `backtest_core.js` → `backtest_data.js` | 工具栏「🧪 信号体检」：把每条信号放回最近 40 个交易日逐日回放（用 `signals_core` 同一套规则），对比"全部股票-日"基线，给出均值 / 胜率 / 超额 / 样本 / 结论。手动重跑：`node backtest_core.js --export`（server.js 收盘后自动刷新） |
| **⑯ 期货看板** | `futures_view.js` + `futures_core.js` + `/api/futures` | 分 7 组 37 个默认品种：顶部细条常驻 **A50 / 纽约原油 / 沪铜 / 螺纹钢 / 碳酸锂**，分组卡片按 **\|涨跌\|** 排序。**点品种 → 弹出的 A 股联动**区分「▲上涨通常利好」（上游/资源）与「▼上涨是成本、承压」（原油→航空、碳酸锂→电池厂），179 条映射全部核对在股票池内。外盘 `hf_` + 国内商品夜盘 `nf_`，60s 自刷新。**中金所股指/国债（IF/IC/IM/IH、T/TF/TS）故意不收录**——字段布局未经独立验证，按商品布局解析会产出 `+2991%` 垃圾值。专项测试：`node test_futures.js [--server X] [--browser X]` |

### 回测实测结论（2026-09-15，窗口 40 个交易日 / 792 只 / 基线 5日 +0.69% · 10日 +1.60% · 20日 +1.49%）

| 信号 | 5 日 | 10 日 | 20 日 | 结论 |
|---|---|---|---|---|
| 股性升温 | +2.17%（超额 +1.48%，n=175） | +4.89%（+3.29%，n=150） | **+11.20%（+9.72%，n=100）** | 有效（20 日胜率 87%） |
| 放量新高 | −0.58%（−1.27%，n=102） | −1.44%（−3.04%，n=90） | −0.96%（−2.45%，n=74） | 未见优势 |
| 质量动量* | −0.50%（−1.19%，n=11247） | −0.68%（−2.28%，n=10042） | −0.95%（−2.44%，n=6419） | 未见优势 |
| 连续净流入/净流出 | — | — | — | 无历史资金流快照，未参与回测 |

> \* 回测口径已去掉「主力净流入」维度（历史无该数据）。**四条局限**（前视偏差、幸存者偏差、未计交易成本、资金流缺失）在体检面板里逐条写明；样本 <20 一律标"样本不足"，不下结论。
> ⚠ 解读提醒：股性升温用**当前** character_data 做筛选，天生偏向"近期已经在涨"的标的，故其 20 日正收益含**前视偏差**，实盘预期应显著低于 +11.20%。

### 今日信号的四条规则（`signals_core.js`）

| 信号 | 触发条件 | 数据依赖 | 备注 |
|------|----------|----------|------|
| **连续净流入 / 净流出** | 从最新交易日往前，连续 ≥3 日同号，且日均量级 ≥0.2 亿 | `history_recent.js`（多日对比包） | 快照残缺日（partial）跳过不拼；含历史回填行时在提示里标注"其中 N 日来自回填" |
| **放量新高** | 当日量 ≥ 前 20 日均量 × 1.8，且收盘 ≥ 前 20 日最高收盘 | `daily_bars.js` + 实时行情 | 日线缓存已含当日时会自动排除当日再算均量 |
| **股性升温** | 30 日活跃度排名进全库 **前 15%**，且 60 日排名**不在前 40%**（= 近期才起来） | `character_data.js` | 不看绝对分（s30/s60 同尺度不可直接比大小）；w=1 会附"仅单窗口活跃、可能是一次性脉冲"提示 |
| **质量动量** | 质量评级 A/B 且 20 日涨幅 > 0 且 主力净流入 > 0 | `quality.js`/`fin_data.js` + `daily_bars.js` | 阈值写在 `Signals.CFG`，可调 |

> ⚠ **连续资金流需要多日对比包**：手机端不强求加载（那两类会为空并在信号条说明）；桌面端点一次「📊 多日对比」后即为全量。若"可算天数"显示不足 3 天，说明完整快照还太少（面板里会直接写明），可先在服务器执行 `node history_backfill.js` 补齐历史存档。
> 信号是**候选池生成器**，不是买卖指令——每条规则的样本量/胜率校准是清单里的 E2-4。

**实测（2026-09-15 本机）**：
```
node history_backfill.js --no-flow --conc 4
  20260906 周末：无可回填（仅写覆盖元信息）
  20260907~0911：各回填 178 只 → 791/792（缺 1 只为长期停牌 000627 天茂集团，标 noData）
  20260914：此前已回填 178 只
node history_compare.js --top 5
  2026-09-14 → 2026-09-15：可比 787 只
  资金由流出转净流入 Top：通鼎互联(002491) 昨 −1.84亿 → 今 19.55亿（+21.38亿）
node test_dashboard.js            → 319 项全通过（数据状态决定 318~319）
node test_dashboard.js --server X → 366 项全通过（含 /api/health、持仓往返、推送/告警接口）
node test_dashboard.js --deploy X → 367 项（额外：懒加载包可访问、快照试抓、数据新鲜度、/api/sync 往返）
node test_futures.js              → 76 项（期货解析三套布局 + 告警阈值/去重/时间戳不变量 + 阈值编辑界面接线 + 联动表无死链 + 五处登记一致性）
node test_futures.js --server X   → 90 项（另加：/api/futures 接口 + 阈值下发 + 离线注入整条告警管线 + **界面配置经 /api/sync 真的改变告警判定**）
node test_futures.js --browser X  → 122 项（另加：真实浏览器渲染 PC/手机 + 手机 tab 回归 + 面板⚡与推送阈值同源 + ⚙ 预警设置里改阈值即时生效）
node test_picks.js                → 540 项（选股打分/**v2 单一记分卡**/**短线榜 / 中线榜两轨拆分（准入/连榜/验证各算各的 + 两个入口按钮 + 榜切换条 + 放大弹窗）**/**短线原生变体 s1 与状态路由 auto**/**短线+中线两套作战板**/**期限×状态路由表**/**分档连续化**/**短线 profile 与成本拆解**/**量能条件化**/**反转变体 fade**/**因子×期限 IC 矩阵**/**两层基准 theme+vsIndex**/**情绪面逐日存档**/门槛层/组合约束/退出规则/建议仓位/**短线成交性（OHLC·次日开盘·一字板·跌停顺延）**/连榜语义/日志合并/损坏保护/前瞻收益验证/面板纯渲染/连榜告警规则/登记一致性/**两假设拆分面板**/**证据分级与台账**/**量能对齐回归**/**point-in-time 质量分级**）
node test_picks.js --server X     → 551 项（另加：/picks_view.js 与 /picks_data.js 可达 + **/index_bars.js 与 /daily_bars_long.js 必须 404** + IC 矩阵真的进包 + 独立导出到临时目录）
node test_picks.js --browser X    → 581 项（另加：真实浏览器里主表双徽章（📈短线/🎯中线）、**点击两个入口按钮与榜切换条各自只渲染对应榜**、弹窗十节含**两榜总表/两榜今日清单/两榜连榜/两榜验证**、首日上榜与口径对照、**两层基准 / IC 矩阵 / 短线作战板真的渲染出来**、等级徽章、四条局限、预警设置阈值、手机选股栏 + tab 回归）
node test_split_modules.js X      → 94 项（真实浏览器验证拆分文件确实被请求、符号可用、调用不报错；其中「实调 loadEastmoney」在沙箱里**间歇性**不可达 ⇒ 有时是 93/94）
node pack_deploy.js --check       → 打包完整性与前后端依赖闭包自检
```

**⚠ 新增文件必须同时登记 4 处**，否则页面 404 或命中旧缓存（本轮已加自动化校验，见下）：
`storage_dashboard.html` 脚本标签 → `mobile.html` 脚本标签 → `sw.js` 的 `SHELL`（并升 `CACHE` 版本）→ `server.js` 的 `STATIC_ALLOW`。
`node test_dashboard.js` 的「8e. 新增文件四处登记」会直接指出漏在哪一处。

> **前端脚本拆分（C 阶段）额外还有第 5 处**：`test_dashboard.js` 顶部的 `FRONTEND_JS` 数组。
> 它决定静态检查（缺 DOM id / 重复函数 / `grab()` 取函数）在哪些文件里检索 ——
> **漏了这一处不会报错，只会让检查悄悄失效**，比前四处更隐蔽。
>
> 拆分用**经典 `<script src>`**（不是 ES module）：HTML 里的顺序即执行顺序，
> 内联段与拆分文件共享同一个顶层作用域，因此 `const fmt = ...` 放在拆分文件里、
> 内联段照样能直接调用，不需要改任何调用点，也不需要 `window.xxx =` 导出。
>
> **服务端专用文件是另一套登记法（第 6 处）**：`daily_bars_long.js` / `index_bars.js` 这类
> "只给 `picks_core`/`backtest` 读、不该被浏览器拉到"的数据，登记在
> `pack_deploy.js` 的 **`BACKEND_DATA`** 数组里，并且**必须同时确认它们不在
> `sw.js` 的壳缓存、也不在 `server.js` 的 `STATIC_ALLOW`**。
> 本轮把这条从"靠人记"升级成硬校验：`pack_deploy.js --check` 会直接报
> 「服务端专用数据出现在 STATIC_ALLOW」，`test_picks.js --server` 还会真发一次请求
> 要求它返回 **404**（只读源码是测不出来的）。
>
> **已拆出 6 个模块（按加载顺序）**，共约 99KB、占前端 JS 的 52.8%：
>
> | 文件 | 内容 |
> |---|---|
> | `ui_core.js` | `fmt` / `cls` / `esc` / `marketOf` / `emSecid` / `WATCH_KEY` / `fetchJson` |
> | `market_data.js` | 行情数据层：东财→腾讯降级、分时/日K、近30日与美股走势 |
> | `chart_view.js` | 个股详情：资金流弹窗、业绩/事件块、Canvas 绘图（含图表状态与缓存） |
> | `positions.js` | 持仓管理：存储/汇总/决策视图/候选/弹窗 |
> | `signals_view.js` | 今日信号面板：筛选条、行内徽章、清单弹窗 |
> | `render_table.js` | 表格渲染主干（含差量渲染）+ A股预警系统 + 列管理 + CSV + UI 记忆/控件 |
>
> **仍在 HTML 内**（约 88KB）：US 雷达、链级/对比/同步/推送/资金纵深/体检/账号等模态弹窗，
> 以及 `state` / `watch` / `BASE_COLS` / `rowSig` 等被多模块共用的状态声明。
>
> **拆前先跑体检**（`frontend_split.js` 是留仓工具，别用完就删）：
> ```bash
> node frontend_split.js deps 1285-1591 1592-1687     # 列出区间引用的外部标识符
> node frontend_split.js extract xxx.js "说明" "首行锚点" 1285-1591 [...] [--allow-adjacent]
> ```
> 提取器会**先全部校验 → 内存构造自检 → 最后落盘**，边界判据是"末行下一行须为空行或注释"
> （默认严格；刻意搬走相邻函数才加 `--allow-adjacent`）。
>
> 验证拆分别只看语法：`node test_dashboard.js` + **`node test_split_modules.js <端口>`**
> （真实浏览器逐模块 `typeof` + 实调渲染函数）+ `node test_render_diff.js <端口>`（差量渲染行为）。

**`/api/health` 返回结构**（需登录；前端只读元信息，不回传 792 只明细）：
```json
{ "serverOk": true, "tradeTime": true, "level": "warn", "headline": "东财限流，已降级腾讯行情（75 只） 等 5 项",
  "snapshot": { "ts": "...", "count": 792, "source": "eastmoney+tencent", "fallbackCount": 75, "ageSec": 720 },
  "lastError": null, "failList": null,
  "bars": { "gen": "2026-09-15T05:46:10", "last": "2026-09-15", "codes": 792 },
  "character": { "gen": "..." }, "events": { "gen": "..." },
  "history": [ { "date": "20260914", "count": 791, "pool": 792, "partial": true } ] }
```


## 一·B、本轮新增的六大功能（2026-09-15）

| 功能 | 说明 | 入口 |
|------|------|------|
| **① 基本面全覆盖** | 业绩/中报覆盖 32% → **99.9%**（791/792），新增 ROE、26H1 毛利率、中报同比、中报公告日；财务列由 6 列扩到 **10 列** | 表格右侧「业绩列」 |
| **② 日线缓存加速** | `daily_bars.js`（406KB）承载 5/20/60 日涨幅、RSI、MA5/MA20、趋势、迷你图、YTD → 打开看板**零 /api/kline 请求**（原来一次 792 个外网请求、1~3 分钟） | 自动；新鲜度栏显示「日线缓存 MM-DD」 |
| **③ A股预警** | 规则：涨幅/跌幅阈值、放量倍数、主力净流入/流出、MA20 上穿/下破、涨跌停异动、持仓盈亏 ±%、跌破止损。范围：当前自选 / 持仓 / 全库。支持浏览器通知（同标的同规则 30 分钟去重） | 工具栏「🔔 预警」 |
| **④ 持仓管理与止损监控** | 成本/股数/止损/买入日/备注 → 总市值、总成本、总盈亏（额/%）、当日盈亏、距止损；服务端存 `positions.json`（PC 与手机同步） | 工具栏「💼 持仓」+「💼 仅看持仓」 |
| **⑤ 链级指数与轮动矩阵** | 31 条产业链的 **1/5/20/60 日等权涨幅 + 市值加权 5 日涨幅 + 主力净流入 + 上涨家数占比**，自动分「强势/启动/退潮/弱势」四象限；并给出**链内环节强弱**（如存储链里哪个环节最强）。全部本地计算，零请求 | 工具栏「🔗 链级轮动」 |
| **⑥ 事件日历** | 7 类事件：限售解禁（未来 60 天，占流通 ≥5% 标红）、定期报告披露、业绩预告、龙虎榜、机构调研、大宗交易、融资融券（含杠杆拥挤度榜）；个股详情内也会列出该股事件；名称列显示事件徽章 | 工具栏「📅 事件」 |

> 实测样例（2026-09-15）：链级轮动榜第一是**网络安全 +7.00%**，**半导体设备材料**5 日 +0.61% 但 20 日 −10.77%、资金净流入 19.4 亿 → 判为「启动」（资金刚开始流入）；事件侧 **蓝色光标融资余额 38.55 亿、占流通市值 8.61%**（杠杆拥挤度榜第 5），**川环科技 9/30 解禁 8.6 亿（占流通 18.85%）**。

> **预警去重策略**（避免"同一只票刷屏"）：① 规则吞噬——涨跌停异动触发时不再重复显示涨跌幅阈值，跌破止损时不再重复显示亏损幅度；② **按股票聚合**——同一只票只占一个位置，多条信号合并成「长川科技 涨 5.75% · 主力净流入 2.28亿」；③ 同类限流——单一规则最多占 6 个位置（手机 4 个），其余折叠为「另 N 只」，悬停可看规则分布；④ 条头显示「N 只标的 / M 条信号」。

> 预警与持仓联动示例：蓝色光标成本 13.875、止损 12.5 → 现价 12.88 时预警条会显示「亏损 -7.2%」；跌破 12.5 时显示「⚠️ 跌破止损」。

### 产业链分类治理（2026-09-15）

**问题**：锂电池与固态电池两条链曾重叠 25 只（占固态链 78%），且其中 14 只在固态链里的 note 与其锂电链 note 逐字相同——即纯粹复制，缺少固态逻辑。

**处理**：
| 动作 | 内容 |
|------|------|
| 移出固态链 | 天赐材料、石大胜华、雅化集团、欣旺达、亿纬锂能、鹏辉能源、比亚迪、格林美、道氏技术、赢合科技、诺德股份、翔丰华、富临精工（共 13 只，均保留在原链：锂电/汽车/机器人） |
| 改归锂电链 | 丰元股份（原仅在固态链、且无固态业务）→ 锂电链「正极材料」 |
| 重写 note | 保留的 13 只重复成员统一改为「**固态增量：xxx（主业 yyy）**」格式，让同一只票在两条链里代表不同逻辑 |
| 结果 | 固态链 **32 → 18 只**（默认自选 10 只，按股性优先），与锂电重叠 **25 → 13 只**；股票池仍为 792 只不变 |

**另外新增「跨链重合」显示**：名称列对同时属于 ≥2 条产业链的标的显示 `⛓N` 徽章（全池 90 只），悬停显示完整链名；个股详情里也有「所属产业链」行（当前链加粗），避免把同一只票在两条链里当成两个机会。
> 其余重叠（存储∩AI算力 34 只、半导体设备材料 100% 嵌套存储/AI算力）属**设计使然**（半导体设备材料是你要求同时挂到两条链下的），暂不处理。

### 收盘后自动更新链（无需 cron）

```
15:05 后首次快照成功 →
  ├─ character.js        → character_data.js（股性三窗口，收盘最终版）
  ├─ bars_fetch.js       → daily_bars.js + daily_bars_long.js（792 只日线缓存 / 长历史）
  ├─ index_fetch.js      → index_bars.js（6 个宽基指数基准）
  ├─ events_fetch.js     → events_data.js（解禁/披露/预告/龙虎榜/调研/大宗/融资）
  ├─ history_export.js   → history_recent.js（多日对比包）
  ├─ picks_core.js       → picks_log.json + picks_data.js（每日选股 + 连榜）
  ├─ backtest_core.js    → backtest_data.js（信号体检）
  ├─ fetch_sectors.js    → sectors_data.js（板块资金流/两融/温度计）
  ├─ sentiment_archive.js→ sentiment/YYYYMMDD.json（情绪面逐日存档）
  ├─ cross_archive.js   → cross/YYYYMMDD.json（隔夜美股+期货逐日存档，23:00 后）
  └─ cyq_fetch.js        → cyq_data.js + cyq_trend.js + cyq_hist.js + cyq_bars_long.js（筹码快照 / 近 21 日趋势 / 筹码峰 / 600 天长历史）
```
每个生成器都有「当天已生成则跳过」的判断，服务重启不会重复抓取；也可手动执行：`node bars_fetch.js`、`node cyq_fetch.js` 等。
**筹码为什么必须等收盘**：盘中那根K线的换手率没走完，当日筹码增量会偏小 —— `cyq_fetch.js` 为此专门做了「未到 15:05 不跑」的守卫，盘中被别的钩子叫到也只跳过。

## 二、部署步骤（预计 10 分钟）

### 1. 上传文件到服务器

任选一种方式，把上述文件（建议用 `dashboard-deploy.zip`）放到服务器 `/opt/dashboard/` 目录：

- **腾讯云 WebShell / 宝塔面板**：登录后上传/解压
  ```bash
  mkdir -p /opt/dashboard && cd /opt/dashboard
  # 如果传的是 zip：
  unzip dashboard-deploy.zip
  ```
- **本机 scp**（你的电脑上执行）：
  ```bash
  scp D:\dsh\dashboard-deploy.zip root@你的公网IP:/opt/
  # 然后 SSH 到服务器解压
  ssh root@你的公网IP
  mkdir -p /opt/dashboard && cd /opt/dashboard && unzip /opt/dashboard-deploy.zip
  ```

### 2. 安装 Node.js（≥18）

```bash
# 方法 A：nvm（推荐，不污染系统）
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 20

# 方法 B：Ubuntu/Debian 直接装
curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y nodejs

# 验证
node -v   # 应显示 v20.x 或更高
```

### 3. 启动服务

```bash
cd /opt/dashboard
# ① 前台测试（看到 "storage dashboard server: http://127.0.0.1:8008/..." 即成功，Ctrl+C 停）
node server.js 8008

# ② 正式常驻（systemd，推荐——开机自启+崩溃自动拉起）
chmod +x setup.sh
./setup.sh          # 安装 node 并安装 systemd 服务
systemctl status dashboard   # 查看状态
```

`setup.sh` 会：装 Node → 拷贝文件到 `/opt/dashboard` → 安装 `dashboard.service` → 启动并检查。

### 4. 开放防火墙端口（关键！）

> **⚠️ 腾讯云轻量与阿里云 ECS 在这一步不同，按你的平台操作：**

**A. 腾讯云轻量应用服务器（两层防火墙）：**
1. 控制台 → 轻量应用服务器 → 防火墙 → 添加规则：`TCP:8008`（来源 `0.0.0.0/0`）
2. 服务器内部（ufw/firewalld，见下方"通用"）

**B. 阿里云 ECS（安全组，唯一入口）：**
1. 控制台 → **云服务器 ECS → 实例 → 找到你的实例 → 安全组 → 配置规则 → 入方向** → 手动添加：
   - 协议类型：`TCP` ｜ 端口范围：`8008/8008` ｜ 授权对象：`0.0.0.0/0` ｜ 描述：dashboard
2. ⚠️ 阿里云 ECS 默认安全组通常只放行 `22/3389/80/443`，**8008 必须手动加规则**，否则外网永远连不上
3. 若实例开了"防火墙"（如 Ubuntu ufw / CentOS firewalld），再执行下方通用命令

**通用（服务器内部 ufw/firewalld）：**
```bash
# Ubuntu/Debian
ufw allow 8008/tcp
# CentOS / Alibaba Cloud Linux
firewall-cmd --permanent --add-port=8008/tcp && firewall-cmd --reload
```

### 5. 访问

浏览器打开：**http://你的公网IP:8008/storage_dashboard.html**

（控制台"概览"页可看到公网 IP）

## 三、可选增强

### 域名 + HTTPS（已按阿里云 + 证书放 /etc/ssl 配好）

仓库里的 `nginx-dashboard.conf` **已经启用 HTTPS**，不再是"HTTP 模板 + 注释掉的 443"。服务器上只需两步：

```bash
apt-get install -y nginx                      # CentOS/阿里云 Linux: yum install -y nginx
cp nginx-dashboard.conf /etc/nginx/conf.d/dashboard.conf
ls -l /etc/ssl/                                # 看实际证书文件名，与配置里两行对齐
nginx -t && systemctl reload nginx
```

**证书路径**（已按实际文件名写死，服务器上文件名不同才需要改）：

```nginx
ssl_certificate     /etc/ssl/lifanjie.cn.pem;    # 证书（公钥，阿里云 nginx 版通常已含中间 CA 链）
ssl_certificate_key /etc/ssl/lifanjie.cn.key;    # 私钥
```

```bash
chmod 644 /etc/ssl/lifanjie.cn.pem       # 证书可读
chmod 600 /etc/ssl/lifanjie.cn.key       # 私钥仅 root
chown root:root /etc/ssl/lifanjie.cn.pem /etc/ssl/lifanjie.cn.key
```

> **域名与证书必须匹配（实测踩过）**：证书 `lifanjie.cn.pem` 的 SAN 只有 **`lifanjie.cn` 与 `www.lifanjie.cn`**，
> **不含 `stock.lifanjie.cn`**。所以 `server_name` 用的是**裸域名**：
>
> ```nginx
> server_name lifanjie.cn www.lifanjie.cn;    # 443 主站
> ```
>
> 曾经写成 `stock.lifanjie.cn`，结果 `nginx -t` 通过、`curl -k` 也通，但**浏览器直接报
> `ERR_TLS_CERT_ALTNAME_INVALID`（证书与域名不匹配）**——这类问题只有真连一次才看得出来。
>
> ```bash
> openssl s_client -connect lifanjie.cn:443 -servername lifanjie.cn </dev/null 2>/dev/null \
>   | openssl x509 -noout -subject -ext subjectAltName
> #   ↑ SAN 里应含 lifanjie.cn（当前证书另含 www.lifanjie.cn）
> ```
>
> 若将来想继续用 `stock.lifanjie.cn`：需要**重新申请一张覆盖该子域的证书**（泛域名 `*.lifanjie.cn`
> 或多域名 SAN），然后才能把 `server_name` 改回子域。

**结构**：443 主站（全站代理到 `127.0.0.1:8008`）+ 80 只做 `return 301 https://$host$request_uri`。80 端口**不再直接代理**——否则 HTTP 访问就绕过了 Secure 语义。

> ⚠️ **后端必须只监听回环**（实测踩过）：`server.js` 的默认值是 `const HOST = process.env.HOST || "0.0.0.0"`，
> **不设 `HOST` 就等于监听全网卡**。实测本机 `ss -lntp` 显示 `0.0.0.0:8008`，局域网设备可直接访问；
> 服务器上若安全组哪天放宽，公网就能明文 HTTP 直达后端，**绕过 nginx 的 HTTPS 与证书**，登录口令也明文传输。
>
> systemd 里必须有这一行（`dashboard.service` 与 `setup.sh` 生成的 unit 都已包含）：
>
> ```ini
> Environment=HOST=127.0.0.1
> ```
>
> 检查：`ss -lntp | grep 8008` 应显示 **`127.0.0.1:8008`**，不是 `0.0.0.0:8008`。

#### 三个必须同时满足的条件

| 条件 | 漏了会怎样 |
|---|---|
| 443 块里 `proxy_set_header X-Forwarded-Proto https;` | 后端以为当前是 HTTP，会话 Cookie **不带 `Secure`**（实测确认该行为） |
| 阿里云安全组放行 TCP **80 和 443** | 外网连不上（ECS 默认可能只放行 22） |
| 域名已 **ICP 备案** | 大陆服务器上 80/443 会被拦截 |

> 注意：**不要**为 8008 放行公网。后端只监听回环，公网一律走 443。

**HTTP/2 写法**：本配置用的是**兼容写法** `listen 443 ssl http2;`，全版本可用。

> ⚠️ 踩过的坑：新写法 `http2 on;`（独立指令）**只有 nginx ≥ 1.25.1 才认识**，在更早的版本上 `nginx -t` 会直接失败：
>
> ```
> nginx: [emerg] unknown directive "http2" in /etc/nginx/conf.d/dashboard.conf:47
> ```
>
> 先 `nginx -v` 看版本再决定：`< 1.25.1` 用 `listen 443 ssl http2;`；`≥ 1.25.1` 想消掉废弃警告才改成 `listen 443 ssl;` + 独立一行 `http2 on;`。反过来改同样会炸——这两种写法在相反的版本上各自失败。

#### 验证 HTTPS 是否真的生效

```bash
curl -I http://lifanjie.cn/          # 期望 301 → https
curl -I https://lifanjie.cn/         # 期望 200/302，且带 strict-transport-security
curl -sI https://lifanjie.cn/login | grep -i set-cookie
#   ↑ 登录响应的 Cookie 必须含 Secure；不含就是 X-Forwarded-Proto 没生效
openssl s_client -connect lifanjie.cn:443 -servername lifanjie.cn </dev/null
#   ↑ 能打印证书链；只装域名证书、没拼中间 CA 时部分浏览器会报"不受信任"
```

HTTPS 生效后 PWA 才真正可用（Service Worker 要求安全上下文），Web Push 也才会启用。

### ⚠️ 路径前缀：应用必须挂在**域名根路径**下（实测确认）

仓库里有两个现成配置，**优先用方案 A**：

| 文件 | 方案 | 访问地址 |
|---|---|---|
| `nginx-dashboard.conf` | **A：独立（子）域名根路径**（推荐） | `https://lifanjie.cn/` 与 `/m` |
| `nginx-dashboard-subpath.conf` | B：`/dashboard` 子路径（同域名还要放别的站点时用） | `https://lifanjie.cn/dashboard/` |

**为什么不能只写 `location / { return 404; }` + `location /dashboard/`** —— 对后端 8008 实测确认，应用的跳转与 PWA 路径都写死在根上：

```
GET /storage_dashboard.html（未登录）→ 302  Location: /login?next=%2Fstorage_dashboard.html  ← 绝对路径
/login 登录成功                       → 跳转 /storage_dashboard.html                         ← 绝对路径
PWA 需要                             → /sw.js、/manifest.webmanifest、/icons/*
Service Worker 壳清单                → 相对路径 ./m ./presets.js …（必须与页面同前缀）
```

所以根路径只写 `return 404` 会导致两个真实故障：
1. **未登录访问 `/dashboard/` → 302 到 `/login` → 404，登录页打不开**（最致命，等于用不了）；
2. `/sw.js`、`/manifest.webmanifest`、`/icons/*` → 404，Service Worker、离线可用、"添加到主屏幕"全失效。

方案 B 的文件已把应用用到的**全部根路径**写成显式 location（`/login` `/register` `/auth.html` `/api/` `/sw.js` `/manifest.webmanifest` `/icons/` `/storage_dashboard.html` `/m`）。**以后前端新增根路径，这里必须同步加** —— 与打包前那道"完整性校验"同一个道理：清单漏一个不会报错，只会静默失效。

**自检脚本**（本机没有 nginx 也能查）：
```bash
node nginx_lint.js nginx-dashboard.conf            # 方案 A：静态检查
node nginx_lint.js nginx-dashboard-subpath.conf    # 方案 B：静态检查
node nginx_lint.js --selftest                      # 静态守卫反向验证（8 个故障必须全抓到）
node nginx_sim_test.js nginx-dashboard.conf        # 端到端契约：真跑一遍 443/80 两条链路
node nginx_sim_test.js --selftest                  # 契约测试反向验证（6 个用例）
```

`nginx_lint.js` 检查：大括号配平、location 重复定义、`proxy_pass` 是否带 URI（带 URI 会改写路径，最容易搞混）、**把后端每个真实路径逐一对照 location，列出会被 404 的路径**，以及启用 443 后的 HTTPS 专项（证书/key 是否缺失或写成同一文件、`X-Forwarded-Proto` 是否写死 `https`、80 是否只做跳转、`ssl_protocols` 是否声明）。

`nginx_sim_test.js` 补上静态检查覆盖不到的一环：**配置声明的行为到底成不成立**。它起一个假上游（复刻后端的 Cookie 逻辑）+ 迷你反代，把配置里实际声明的 `proxy_set_header` 真的发一遍，断言：

```
未登录访问看板 → 302 /login?next=…            ← 证明路径写死在根上，必须根路径部署
443 链路  → 上游收到 X-Forwarded-Proto: https
443 链路  → 响应 Cookie 为 dsh_sid=…; HttpOnly; SameSite=Lax; Max-Age=604800; Secure
对照      → 不传该头时 Cookie 不含 Secure      ← 证明 Secure 确实由这个头决定，不是巧合
80 链路   → 301 到 https，且请求没有落到上游
```

**为什么要 `--selftest`（两个脚本都有）**：正向用例（配置对 → 报通过）无法证明检查有效——一条"永远返回 ok"的规则同样能通过。所以两者都做反向验证：`nginx_lint.js --selftest` 注入 8 个真实故障（`X-Forwarded-Proto` 改回 `$scheme`、cert 与 key 指向同一文件、80 端口改回直接代理、删掉证书指令/私钥/协议声明/大括号……）要求 8/8 全被抓到；`nginx_sim_test.js --selftest` 注入 6 个用例，其中专门放了一个**对照用例**——"443 上用 `$scheme`"在 nginx 语义下其实是正确的（`$scheme` 在 443 就是 `https`），要求它**不许误报**，用来防"断言写反了却一直绿"。`nginx_guard_test.js` 是前者的 CLI 端到端版本。

> 一个踩过的坑：迷你反代最初写 `listen(0)`，Node 在端口已被占用时可能"成功返回"却由**别的进程**应答（本机真在跑 8008），于是断言看到的是真实服务的响应（`/login` 没有 `Set-Cookie`）而误判配置有问题。脚本现在用 `exclusive: true` 绑定，并先自检假上游，绑定失败直接退出。

### 压缩交给后端，nginx 不要重复配

`server.js` 已按 `Accept-Encoding` 输出 brotli/gzip 并带 ETag（实测 `daily_bars.js` 406KB → br 161KB；重复访问 304 / 0 字节）。
上游响应已带 `Content-Encoding` 时 nginx 不会再压，所以配置文件里**故意不写 `gzip` 指令** —— 写了不会重复压缩，但容易让人误以为压缩是 nginx 做的，排查时误导方向。

### 公网访问加密码（建议，数据虽免费但接口有调用量）

`POST /api/auth/register` **不鉴权也不限速**，任何人都能自己开号，而每个登录用户都能调用行情/资金流接口（`/api/kline` 一次会扇出几百个上游请求）。
在 Nginx 加 Basic Auth 把整站挡住：
```bash
apt-get install -y apache2-utils      # CentOS/阿里云 Linux: yum install -y httpd-tools
htpasswd -c /etc/nginx/.htpasswd 你的用户名
```
Nginx location 里加：`auth_basic "Dashboard"; auth_basic_user_file /etc/nginx/.htpasswd;`

### 常用运维命令

```bash
systemctl restart dashboard   # 重启
journalctl -u dashboard -f    # 看日志
systemctl disable dashboard   # 取消开机自启
```

## 四、注意事项

1. **端口占用**：若 8008 被占用，改用 `node server.js 8080`（systemd 里改 `ExecStart` 和防火墙端口即可）。
2. **数据源**：服务器访问东财/腾讯/新浪无限制，且代理层自带重试+熔断+新浪/腾讯兜底，稳定性优于本地。
3. **自选数据**：每个浏览器各自保存（localStorage），换设备自选不互通——这是预期行为。
4. **费用**：数据均为免费公开接口，无 API 费用；仅产生服务器本身的费用。

---

## 附录 A：业绩数据批量补全（fetch_fin.js）

**用途**：看板 `fin_data.js` 的业绩快照（2025年报+26Q1）只覆盖约 260 只，其余标的业绩列显示"—"且质量评级（A/B/C/D）失效。`fetch_fin.js` 从东财业绩报表接口**自动抓取缺失标的**，一次补齐全库 700+ 只。

**前置**：需联网环境（云服务器 `/opt/dashboard` 或本机均可）；脚本读取同目录 `presets.js` + `fin_data.js`（自动跳过已有数据，可断点续跑）。

```bash
cd /opt/dashboard
# ① 把 fetch_fin.js 上传到本目录后：
node fetch_fin.js            # 抓取 → 生成 fin_data_add.js（预览，不改原文件）
# ② 检查 fin_data_add.js 数值量级合理后：
node fetch_fin.js --apply    # 合并写回 fin_data.js（只补缺失，不覆盖已有）
node --check fin_data.js     # 语法复核
```

**说明**：
- 抓取字段：2025营收/归母净利（r25/n25）+ 26Q1营收/归母净利/同比（rq1/nq1/yq1），单位亿元，与 `fin_data.js` 同构
- 失败标的记入 `fetch_fail.txt`，可重跑续抓
- 数据口径为东财定期报告披露值；合并后业绩列/质量评级即恢复全库覆盖
- 大批量抓取已限速+重试+4并发，约 400 只 × 2 报告期 ≈ 3~6 分钟；请错峰运行，勿频繁重复

---

## 附录 A·2：打部署包（`pack_deploy.js`，在**开发机**上执行）

**用途**：这个看板的部署面很大（后端 22 个脚本 + 前端 2 页面 + 前端脚本引用 + 静态白名单 + 4 个懒加载包）。
**漏一个文件不会报错，只会静默降级**，所以不要手敲 `Compress-Archive`，用打包脚本：

```powershell
cd D:\dsh
node pack_deploy.js --check     # 只做完整性校验（不改任何文件）
node pack_deploy.js             # 校验 + 生成 dashboard-deploy.zip
```

打包脚本会做四件事，任何一项不通过就**中止**（不会给你一个"看起来没问题"的包）：

| 校验 | 内容 |
|---|---|
| ① 前端 ↔ 白名单双向核对 | 两个 HTML 的 `<script src>` 与懒加载脚本，必须都在 `server.js` 的 `STATIC_ALLOW` 里（否则部署后 404） |
| ② 后端依赖闭包 | 从 `server.js` 出发递归解析 `require("./x")`，清单里少一个就报错（否则该功能静默降级） |
| ③ 隐私排除 | `users.json` / `positions.json` / `memo.json` / `vapid_keys.json` / `push_subs.json` / `alerts_log.json` **一律不进包** |
| ④ 回读校验 | 打完包自己解析中央目录、逐条核对大小与 CRC。**这一项是必须的**：Windows 自带 `bsdtar` 打出的包实测回读报 `ZIP decompression failed (-5)`，是坏包 |

包内还附带 `.pack_info.txt`（生成时间、文件数、部署入口、排除清单），包内路径统一用 `/`（Windows 反斜杠会导致 Linux 解压出怪名字）。

**包内容**：103 个文件（含 10 份历史存档）≈ 8.42 MB（其中 `daily_bars_long.js` ≈ 4.75MB 压缩后 2.1MB —— 服务端专用长历史，不进浏览器；
本轮新增的 `cyq_bars_long.js` ≈ 3.55MB 同为服务端专用）
- 后端 32 个：`server.js` `auth_core.js` `alerts_server.js` `push_core.js` `snapshot_core.js` `snapshot.js` `character.js` `character_fetch.js` `bars_fetch.js` `index_fetch.js` `sentiment_archive.js` `cross_archive.js` `news_archive.js` `us_fetch.js` `cross_core.js` `night_core.js` `events_fetch.js` `fetch_fin.js` `fetch_sectors.js` `backtest_core.js` `history_export.js` `history_core.js` `history_compare.js` `history_backfill.js` `tz.js` `futures_core.js` `futures_fetch.js` `picks_core.js` + `setup.sh` `dashboard.service` `backup.sh` （另加 **`cyq_core.js` `cyq_fetch.js`** —— 筹码算法内核与生成器；**`fresh_require.js`** —— 数据文件的"新鲜读取"（指纹缓存），四个模块共用；**`ai_api.js` `ai_export.js`** —— AI 接口实现与离线导出 CLI，见清单表）
- 前端 7 个：`storage_dashboard.html` `mobile.html` `auth.html` `manifest.webmanifest` `sw.js` `futures_view.js` `picks_view.js` （另加 **`cyq_view.js`**）
- 数据 13 个：`presets.js` `us_data.js` `futures_data.js` `quality.js` `fin_data.js` `h1_data.js` `character_data.js` `daily_bars.js` `events_data.js` `alerts_core.js` `signals_core.js` `snapshot_health.js` `sectors_data.js` （另加 **`cyq_data.js`** —— 筹码快照）
- 服务端专用数据 **3 个**：`daily_bars_long.js` `index_bars.js` **`cyq_bars_long.js`**（**都不得进 `STATIC_ALLOW`**，打包审计会硬校验这一点）
- 运行时包 4 个（有则带）：`history_recent.js` `backtest_data.js` `picks_data.js` `night_data.js` **`picks_log.json`**（最后一个是**连榜的事实来源**，不是派生文件——带上它才不会因重装丢历史；写入用的是"按日期并集合并"，所以带旧文件也不会回退）（另加 **`cyq_trend.js`** **`cyq_hist.js`**）
- `icons/` 4 个 + `history/` 存档 + `sentiment/` 情绪存档 + `cross/` 隔夜存档 + `news/` 消息面存档（只带 `YYYYMMDD.json`，不带 `.bak`）+ `deploy.md` `ai_api.md` `ai_news_agent.md` + `test_dashboard.js` `test_cyq.js` + `.pack_info.txt`

**明确不带**：`market_latest.json` `market_prev.json` `users.json` `positions.json` `memo.json` `alerts_log.json` `push_subs.json` `vapid_keys.json` 及各种 `*_fail.txt`。
它们在服务器上由收盘链、登录、持仓写入自动生成。**零 npm 依赖**（只用 Node 内置模块），服务器上不需要 `npm install`。

> 打包后建议在**解压副本**里先跑一次自检（打包脚本的开发机流程已验证过两种场景）：
> - 有全部数据时：`node test_dashboard.js` → `✓ 全部通过（319 项）`；`node test_cyq.js` → **196 项**；
>   `node test_picks.js` → **663 项**（`test_picks` 现在也会跑 4 个筹码候选因子的 IC/四关 + 晋级检验；
>   **单跑 15~28 分钟**（随面板天数） —— 实测大头是 `promotionCheck` 的 IC/四关重算（单次 ~115 秒），
>   不是数据装载：装载已改成指纹缓存，重复装载从 ~340ms 降到 0ms）
> - 刚解压、无运行时数据时：数据依赖项会标为"跳过"而不是失败（`cyq_data.js` / `cyq_trend.js` /
>   `cyq_hist.js` / `cyq_bars_long.js` 缺失时，筹码专项测试会把数据包那几段整体跳过，只保留算法与登记检查；
>   筹码候选因子在 `picks_core` 里**整体缺席**并给出可读警告，其余链路照常）

---

## 附录 B：行情快照落盘（snapshot.js）——供 AI 助手离线分析

**用途**：看板实时行情只存在内存/请求中，AI 助手无法直接读取。`snapshot.js` 把全库 613 只标的的**最新行情+资金流**抓下来写入本地 JSON，AI 助手（或脚本）即可直接读取做涨幅榜/资金榜/异动等全库分析，无需联网逐条查询。

**输出文件**：
- `market_latest.json` — 最新一次全库快照（覆盖式，AI 主要读这个）
- `history/YYYYMMDD_HHmm.json` — 带时间戳历史存档（需 `--keep`）
- `snapshot_fail.txt` — 抓取失败清单

**字段**（每股一条，含所属预设/板块）：`price 现价 / chg 涨跌幅 / chgAmt 涨跌额 / amount 成交额 / turnover 换手 / pe 市盈率 / high low open prevClose / mcap 总市值 / fcap 流通市值 / mainFlow 主力净流入 / xlFlow 超大单净额 / mainPct 主力净占比`

**用法（推荐方式 A：随 server.js 自动运行，无需 cron）**：
```bash
cd /opt/dashboard
# ① 确保 snapshot_core.js 已上传到本目录；重启服务后自动生效：
systemctl restart dashboard
# ② 服务运行期间，交易时段（周一~五 9:25-15:05）默认每 10 分钟自动快照一次 → data/market_latest.json
#    环境变量可调（systemd 里改 Environment=）：
#      SNAPSHOT_INTERVAL=5     快照间隔（分钟）
#      SNAPSHOT_DIR=/mnt/data  输出目录（默认 ./data）
#      SNAPSHOT_OFF=1          关闭快照
journalctl -u dashboard -f | grep 快照   # 查看快照日志
```

**用法（方式 B：手动/临时抓取）**：
```bash
node snapshot.js              # 抓一次 → market_latest.json
node snapshot.js --keep        # 同时保留历史存档
node snapshot.js --loop 5      # 本进程内每 5 分钟循环（不依赖 cron/server）
```

**给 AI 助手的读取方式**：把 `market_latest.json`（或 `history/` 某时间点）放到 AI 可访问目录（如工作目录 `D:\dsh`）后，AI 可直接读取并做：全库涨跌幅排行、主力资金流向榜、按预设/板块聚合统计、个股异动扫描、与 fin_data/quality 交叉的质量×行情分析等。

### 附录 B·2：AI 接口（`/api/ai/*`）—— 让 AI 调用**数据与计算公式**并结合消息面

> 附录 B 给的是"原始行情"，**这一节给的是"口径 + 打分拆解"**：AI 不用猜记分卡怎么算，也能把自己带来的
> 消息面**并列**上去。完整使用说明见随包文档 **`ai_api.md`**（端点、curl 示例、字段、纪律）。

| 方式 | 命令 / 路径 | 说明 |
|---|---|---|
| HTTP（服务器的 AI 用） | `GET /api/ai`、`/api/ai/formula`、`/api/ai/picks?track=short&top=10`、`/api/ai/stock?code=600522`、`/api/ai/factors`、`/api/ai/bulk[?chain=xxx]`、`/api/ai/bundle` | 与其它 `/api` 一样要登录 Cookie（或 `AUTH_OFF=1`）；只读端点非 GET → 405 |
| 写消息面 | `POST /api/ai/news`（`{"items":[{code,date,kind,title,sentiment,impact,confidence,note}]}`） | 幂等（同 code+date+title 不重复）；落 `ai_news.json`；**不进记分卡、不改名次** |
| 离线写消息面 | `node ai_export.js --news <json|文件>` | 与 HTTP 同一份实现（`ai_api.addNews`），不起服务即可写 |
| 离线（AI 直接读文件） | `node ai_export.js` → `ai_bundle.json` | 与 HTTP **同一份实现**（`ai_api.js`），不需要起服务、不需要登录 |
| 贴进对话 | `node ai_export.js --digest [链路]` | 打印 Markdown 摘要（分数/理由/筹码标签/因子证据/消息面） |
| 消息面逐日存档 | `node news_archive.js [--list|--force]`（server.js 自动跑） | 把 `ai_news.json` 冻结成 `news/YYYYMMDD.json`，攒 60 天为验证「消息面 → 收益」积累可回放样本 |

**这一层解决的正是"选股没考虑消息面"**：量化侧给出可回放的四项记分卡与逐股拆解，
AI 侧提供新闻/公告/政策判断，两者**并列呈现**——消息面在本项目里是 **E0**（没进过回测），
所以它 `appliedToScore=false`：加了消息面之后同一天的分数**一位都不变**（有测试钉住）。

**部署后启用**：这两个文件随包（`ai_api.js` / `ai_export.js`），**重启服务**即可用；
服务器上想先看内容不必起服务：`node ai_export.js --no-bulk --compact` 生成一个小文件给 AI 读。
**消息面的写入约定 + agent 每日工作流见 `ai_news_agent.md`**（读周末/盘中新闻 → 结构化写入 → 并列「消息面调整名单」）。

**备注**：
- 数据源策略：**优先东财**（push2 多节点轮询 + 自适应批量 50→30→15 + 只重试失败项）→ 东财三轮后仍失败的标的**自动降级腾讯行情**（qt.gtimg 批量 60 只/次，含 现价/涨跌幅/换手率/成交额/PE/市值）
- 降级标的的资金流（主力/超大单/主力占比）改由**新浪**逐只补抓；降级只数 >150 时跳过（避免拖慢整轮），可用 `SNAPSHOT_FLOW_FALLBACK=0` 关闭
- 降级行会带 `"src":"tencent"` 标记，文件头 `source` 变为 `eastmoney+tencent`，`fallbackCount` 记录补回只数
- 一次全库约 10~30 秒（全东财）；全部走降级约 1~2 分钟
- **与看板刷新结合点**：快照与看板 `/api/ulist` 同源（东财 push2 + 腾讯/新浪兜底），时机跟随服务生命周期与交易时段——服务在跑就自动留档，无需额外 cron
- 盘中快照仅供分析参考，正式决策以看板实时刷新为准
- 文件组成：`snapshot.js`（CLI 入口）/ `snapshot_core.js`（核心，server.js 复用）——两文件需一同部署
- 与附录 A 组合：`fetch_fin.js` 补业绩（基本面）→ 快照补行情（交易面）→ AI 即可做"基本面×交易面"全维度分析

---

## 附录 C：阿里云 ECS 专属部署清单（逐步操作）

> 已打包好 **`dashboard-deploy.zip`**（含全部必需文件 + icons/），直接上传解压即可。

### 第 1 步：上传并解压（zip 放 /opt，内容解到 /opt/dashboard）

> 📌 部署包结构说明：`dashboard-deploy.zip` **内部没有顶层文件夹**（文件直接在 zip 根目录），
> 所以解压到 `/opt/dashboard` 后，`server.js` 等文件会**正好位于 `/opt/dashboard/` 下** —— 这是正确结构。

```bash
# ① 本机上传 zip 到 /opt（Windows PowerShell / CMD）
scp D:\dsh\dashboard-deploy.zip root@你的阿里云公网IP:/opt/
#    （或用阿里云控制台 Workbench / 宝塔面板上传到 /opt）

# ② 服务器上：建目录 → 进入 → 解压（关键：先 cd 到目标目录再解压）
mkdir -p /opt/dashboard
cd /opt/dashboard
unzip -o /opt/dashboard-deploy.zip

# ③ 验证结构（应直接看到 server.js 等文件，而不是再套一层目录）
ls -la /opt/dashboard
# 期望看到：server.js  presets.js  snapshot_core.js  character.js  storage_dashboard.html  mobile.html  icons/ ...

# ④ 完整性复核（解压后跑一次，确认上传/解压没丢文件——漏一个文件不会报错，只会静默降级）
node pack_deploy.js --check
# 期望输出：✓ 完整性校验通过（前端引用/白名单/后端依赖/隐私排除 四项一致）
```

**❌ 如果解压后发现多了一层**（如 `/opt/dashboard/dashboard/server.js`）：说明 zip 版本较旧（带顶层目录），执行：
```bash
cd /opt/dashboard/dashboard && mv * /opt/dashboard/ && cd /opt/dashboard && rmdir dashboard
```

### 第 2 步：安装 Node.js（≥18）

**Alibaba Cloud Linux / CentOS：**
```bash
curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -
dnf install -y nodejs        # 或 yum install -y nodejs
node -v && npm -v            # 应为 v20.x
```
**Ubuntu / Debian：**
```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
node -v
```

### 第 3 步：🔴 配置安全组（阿里云最大的坑）

**必须手动放行端口**，否则外网永远连不上：
1. 阿里云控制台 → **云服务器 ECS → 实例 → 你的实例 → 安全组 → 配置规则 → 入方向 → 手动添加**
2. 填写：协议 `TCP` ｜ 端口范围 **`8008/8008`** ｜ 授权对象 `0.0.0.0/0` ｜ 描述 `dashboard`
3. ⚠️ 阿里云默认安全组通常只放行 22/3389/80/443——**不加这条规则，8008 一定连不上**

服务器内部防火墙（若开启）：
```bash
# Alibaba Cloud Linux / CentOS
firewall-cmd --permanent --add-port=8008/tcp && firewall-cmd --reload
# Ubuntu
ufw allow 8008/tcp
```

### 第 4 步：前台测试启动

```bash
cd /opt/dashboard
node server.js 8008
```
看到以下输出即成功（Ctrl+C 停止）：
```
storage dashboard server: http://127.0.0.1:8008/storage_dashboard.html
[snapshot] 已启动：交易时段每 5 分钟自动快照 → /opt/dashboard
[character] 股性指标已更新：613 只（N 日样本）
```
浏览器访问：**http://你的公网IP:8008/storage_dashboard.html**

### 第 5 步：配置 systemd 常驻（开机自启 + 崩溃自愈）

```bash
chmod +x setup.sh && ./setup.sh     # 一键安装 systemd 服务并启动
systemctl status dashboard          # 查看状态
journalctl -u dashboard -f          # 实时日志（观察快照/股性）
```

### 第 6 步：验证新功能

```bash
# ① 手动抓一次全库快照（验证联网与数据）
node snapshot.js --keep
ls -la market_latest.json history/    # 应生成 market_latest.json 与 history/YYYYMMDD.json

# ② 重算股性（若自动未触发）
node character.js
grep -c '"' character_data.js         # 应含 600+ 只

# ③ 补齐业绩数据（可选，全库业绩列/质量评级）
node fetch_fin.js --apply
```
看板页面验证：**"股性"列显示评分**（悬浮可看波动/振幅/换手/涨停明细）；移动端 `/m` 个股详情也有"股性评分"行。

### 第 7 步：可选增强（阿里云友好）

| 项 | 做法 |
|----|------|
| **域名 + HTTPS** | 阿里云 SSL 证书（免费 DV）+ Nginx 反代 443→8008 |
| **访问加密** | Nginx 加 Basic Auth（`htpasswd`），防接口被滥用 |
| **快照目录指定** | systemd 里加 `Environment=SNAPSHOT_DIR=/opt/dashboard`、`SNAPSHOT_INTERVAL=5` |
| **数据备份** | 定期把 `market_latest.json` + `history/` + `character_data.js` 拉回本地供 AI 分析 |

### 阿里云常见问题

| 现象 | 原因/解决 |
|------|----------|
| 外网打不开 8008 | **安全组没加规则**（最常见）；或服务器 firewalld 未放行 |
| `command not found: node` | Node 未装成功，重跑第 2 步；或 `source ~/.bashrc` |
| 服务启动报错缺文件 | zip 未解压完整，确认 `snapshot_core.js`、`character.js`、`presets.js` 都在 `/opt/dashboard` |
| 快照日志显示"抓取失败(0只)" | 东财+腾讯同时不可达（极罕见）；等几分钟后 `node snapshot.js --fix` 增量补抓（不会覆盖已有数据） |
| 日志出现"东财未返回 N 只 → 降级腾讯行情" | **正常**：东财限流，腾讯降级已自动补回；若"仍失败"不为 0 可稍后 `node snapshot.js --fix` |
| 快照只有 600 多只（不足 792） | 服务是旧版 `snapshot_core.js`；`unzip -o` 覆盖后 `systemctl restart dashboard` 即可启用降级 |
| 股性列显示"—" | 历史样本不足（需 ≥3 个交易日完整快照）→ 直接跑 `node character_fetch.js` 立刻得到 30 日样本 |
| **跑自检报 `Error: ENOENT ... open '/opt/dashboard/positions.json'`** | **2026-09-18 已修**（自检原来对该文件无条件 `readFileSync`，而部署包**明确不含**它 —— 它是按账号隔离的状态文件）。**服务端本身没问题**，只是自检中止。临时办法：`echo '{"accounts":{}}' > /opt/dashboard/positions.json` 再跑；正式办法：上传新版 `test_dashboard.js`（或整体重解压） |
| **自检里登录全红、之后断言连锁 401** | 自检的默认口令必须与服务器一致。全新部署创建的是 **`admin/admin`**（`auth_core.js`）；**若你已改过密码**，用 `TEST_PASS=你的口令 node test_dashboard.js --deploy 8008`。2026-09-18 起自检会依次试 `admin` → `admin123` 并**把命中的那个报出来**，登录失败时还会当场打印"这不是服务器坏了"的提示，不再让 40 条断言无声连锁 |
| **自检报 `ERR_HTTP_INVALID_HEADER_VALUE ... "If-None-Match"`** | **2026-09-18 已修**（ETag 重验证那条：上一个响应没 ETag 时把 `undefined` 塞进了请求头）。**同一批修复还包含**：`/api/alerts` 诊断串解引用崩溃、两处 `execFileSync` 探针非零退出即崩。根因都是"**校验失败就抛异常、整场自检中止**"——自检现在改为报断言/skip 并继续。上传新版 `test_dashboard.js` 即可（或整体重解压） |
| `character_fetch.js` 报"无数据，未覆盖" | 三个源都被限流；换 IP/等几分钟重试，或用 `--src tx` 单独验证腾讯源。已有 `character_data.js` 不会被破坏 |

---

## 附录 C·2：登录注册与账号体系（2026-09-15 新增）

### 默认账号

| 账号 | 密码 | 角色 |
|------|------|------|
| **admin** | **admin** | 管理员 |

> 首次启动时 `auth_core.js` 会自动创建该账号（写入 `users.json`，**只存 scrypt 加盐哈希**）。
> **登录后请立刻点右上角「改密」修改**——默认口令未改时页面会强制弹窗提醒。

### 访问控制范围

| 路径 | 是否需要登录 |
|------|--------------|
| `/login`、`/register`、`/auth.html`、`/sw.js`、`/manifest.webmanifest`、`/icons/*` | ❌ 公开 |
| 看板页面（`/`、`/m`、`*.html`） | ✅ 未登录 → 302 跳 `/login?next=...` |
| 全部 `/api/*` 与**数据文件**（`presets.js`、`fin_data.js`、`daily_bars.js`、`events_data.js` 等） | ✅ 未登录 → 401 |

> 数据文件也纳入保护：股票池本身就是你的研究成果，未登录拿不到。

### 账号与数据隔离

- **持仓**：存服务端 `positions.json`，结构 `{accounts:{用户名:[...]}}` —— 各账号完全隔离；管理员也看不到别人的持仓（除非直接读服务器文件）
- **自选 / 预警阈值 / 列配置 / 密度 / 板块 / 交易权限（科创板·北证）**：存浏览器 localStorage，但**按用户名加前缀**（`dsh:<用户名>:<键>`）——同一浏览器切换账号后各读各的配置，互不串；服务端 `/api/sync` 再按账号各存一份（`memo.json`）用于跨设备同步。主题 / 高对比 / 字号三类**设备级偏好**仍按设备共用、不隔离。
- **管理员专属**：右上角「👤 用户」→ 用户列表、重置密码（同时踢出对方会话）、升降角色、删除账号

### 静态资源白名单（重要）

服务器目录里同时存放着 `users.json`（密码哈希）、`sessions.json`（会话令牌）、`positions.json`（持仓）、`server.js`（源码）等**不能公开**的文件。
`server.js` 只暴露下面这份白名单，其余一律 404：

```
storage_dashboard.html  mobile.html  auth.html
manifest.webmanifest  sw.js  favicon.ico
presets.js  fin_data.js  h1_data.js  quality.js  us_data.js
futures_core.js  futures_data.js  futures_view.js
picks_view.js  picks_data.js
cyq_view.js  cyq_data.js  cyq_trend.js  cyq_hist.js（后三者按需生成）
character_data.js  daily_bars.js  alerts_core.js  signals_core.js  events_data.js
snapshot_health.js  history_core.js  history_recent.js  backtest_data.js  sectors_data.js（后三者按需生成）
icons/*（目录内任意文件）
```

> **`cyq_core.js` / `cyq_fetch.js` / `cyq_bars_long.js` 故意不在上面这份白名单里**：前两个是算法内核与抓取脚本
> （浏览器会用到的只有 `cyq_data.js` 里的数字），第三个是**服务端专用长历史**（3.5MB，只有 picks/backtest 回放用）。
> 实测三条都是 404（`test_cyq.js --server` 会真发请求验证），`pack_deploy --check` 也会硬校验
> `BACKEND_DATA` 不得出现在 `STATIC_ALLOW` 里。

> **`flows_long.js`（个股资金流长历史）是研究件，不进包、不进白名单、不进收盘链**。
> 曾经预注册过一条分支：「70/30 留出段通过 ⇒ 提升为 `flows_fetch.js` 接入收盘链」；
> 四十三轮实测**留出段未过**（3 日档留出 +0.38%、非重叠 t 0.80；10 日档只有 4 个窗口 ⇒ 功效不足），
> 按预注册结论**不接入**（台账 `L24` 仍为"已核实（方法学）"）。所有引用它的分析都在 `_` 前缀研究脚本里
> （`_lead_timing.js` 等，产物 `lead_timing.json`），删掉这些文件不会影响看板任何功能。

> **新增前端文件（例如再加一个数据 JS）时必须同步加进 `STATIC_ALLOW`**，否则页面会 404。

### 自检脚本

```bash
node test_dashboard.js              # 离线自检（319 项：语法/DOM/排序/持仓/预警/CSV/链级/事件/历史对比/健康/信号/持仓决策/回测/资金纵深/同步/四处登记/数据新鲜度外审）
node test_dashboard.js --server 8008   # 额外实测 HTTP 与鉴权（366 项，含 /api/health、持仓往返、推送/告警接口）
node test_dashboard.js --deploy 8008   # 部署自检（额外：懒加载数据包、快照试抓 6 只、数据新鲜度、/api/sync 往返与越权拒绝）
node pack_deploy.js --check         # 部署完整性（前端引用↔白名单 / 后端依赖闭包 / 隐私排除 / 文件是否都在；解压后跑，防丢文件）
node test_cyq.js                    # 筹码专项离线（196 项：算法基准/无前视/长历史对齐/数据包/五处登记/测量层边界/风控提示/换手率第二来源）
node test_cyq.js --browser 8008     # 筹码端到端（234 项，真实浏览器：主表列、筹码排序、链级面板、个股详情块、筹码峰直方图、风控提示、手机抽屉/卡片）
node test_ai.js                     # AI 接口离线（49 项：公式与代码同源 / 逐股拆解一致 / 消息面不许改分 / 表格自描述 / 登记）
node test_ai.js --server 8008       # AI 接口端到端（64 项，另加：鉴权 401、400/404/405、消息面写入往返）
```

### 运维与安全

| 事项 | 说明 |
|------|------|
| 关闭登录（单机自用） | 启动加环境变量 `AUTH_OFF=1`，回到无鉴权模式 |
| 会话 | Cookie `dsh_sid`（HttpOnly + SameSite=Lax，7 天）；**会话持久化到 `sessions.json`（0600），服务重启不掉线**；**改密会踢掉该账号的其它会话**（保留当前） |
| 暴力破解防护 | 同一 IP 连续失败 5 次锁定 5 分钟；登录抗时间差枚举（用户不存在时也跑等价 scrypt，不泄露账号是否存在） |
| CSRF 防护 | 状态变更方法（POST 等）校验 `Origin`：跨站（Origin 与 Host 不同源）→ 403；`SameSite=Lax` 再加一层 |
| 注册限速 | 同一 IP 每 10 分钟最多注册 10 个账号（防刷号 + 防 scrypt 重 CPU 被拖垮） |
| 口令最短长度 | **8 位**（登录不受限，注册/改密需 ≥8；默认 admin/admin 登录后强制改密） |
| 管理员重置密码 | 页面「👤 用户 → 重置密码」：不填则生成 **12 位随机强口令**（弹窗显示），并强制对方下次登录后修改 |
| **选股计算缓存（结果级 memo，2026-09-18）** | `picks_core.js` 内置结果级缓存（**默认开**）：同一进程内"**相同数据 + 相同参数**"的重算只算一次（包了 `panelReport` / `factorIC` / `screenPortfolio` / `shortPlan`）。数据文件被收盘链重写、或 `CFG` 被改，缓存**自动失效**（键含数据指纹 + CFG 摘要），不需要手工清理。出问题时一键回退：`Environment=PICKS_MEMO=0`（回到"每次都重算"）；容量 `PICKS_MEMO_CAP`（默认 24 条，结果都很小）。自检：`node -e "console.log(JSON.stringify(require('./picks_core.js').memoStats()))"`。**改了这两个文件要重启服务才生效**（与其它模块一样） |
| 密码存储 | `scrypt(密码, 随机盐, 64B)` → hex，不保存明文；`users.json` 写为 0600 |
| **强烈建议上 HTTPS** | 若直接暴露 `http://IP:8008`，登录口令是**明文传输**。请用 nginx 反代 + 免费证书（见本文件「域名 + HTTPS」章节），并让 8008 只监听内网 |
| 修改密码 | 页面右上角「改密」（需原密码） |
| 忘记管理员密码 | 删除 `users.json` 后重启服务 → 自动重建 admin/admin |

### systemd 配置示例

```ini
[Service]
WorkingDirectory=/opt/dashboard
ExecStart=/usr/bin/node server.js 8008
# 账号库与持仓的存放目录（默认与 server.js 同目录）
Environment=SNAPSHOT_DIR=/opt/dashboard
# 如需临时关闭登录：Environment=AUTH_OFF=1
```

### 常见问题

| 现象 | 原因/解决 |
|------|----------|
| 打开看板一直跳登录页 | 正常，请用 admin/admin 登录；若浏览器禁用了 Cookie 则无法保持登录 |
| 登录后立刻又跳回登录页 | 服务重启过（会话在内存中）→ 重新登录即可；或 Cookie 被清除 |
| 提示"用户名或密码错误（已锁定 5 分钟）" | 触发登录限速，等 5 分钟或重启服务 |
| 换了账号但自选/预警没变 | 旧版本才有此现象；新版本自选/预警/列/密度/板块/交易权限已按用户名隔离（`dsh:<用户名>:` 前缀），同一浏览器切换账号即各读各的 |
| 手机端无法登录 | 手机浏览器需允许 Cookie；PWA 已安装的话先清一次站点数据（SW 壳缓存已升版本） |

---

## 附录 D：升级部署流程（已有服务 → 换新版本）

> 适用于「服务器上已经在跑看板，现在要更新为新版本」的场景。**顺序：备份 → 停服 → 覆盖 → 启动 → 验证**。

### 第 1 步：备份数据（避免丢自选/历史）

```bash
cd /opt/dashboard
# 用变量固定时间戳：两次 `date` 调用可能跨分钟，会得到两个不同目录名（实测踩过）
STAMP=$(date +%m%d_%H%M)
mkdir -p "backup_$STAMP"
cp -r market_latest.json history character_data.js fin_data.js h1_data.js presets.js "backup_$STAMP/" 2>/dev/null
ls "backup_$STAMP/"          # 确认备份内容
```

> 自选/列/密度/板块/交易权限等配置：**按用户名隔离**存浏览器 localStorage（`dsh:<用户名>:` 前缀），
> 并同步一份到服务端 `memo.json`（按账号隔离）；两者都在部署包的排除清单里，`unzip -o` 覆盖不会冲掉，无需专门备份。
>
> **更好的做法**是用仓库自带的 `./backup.sh`（tar.gz + 自动轮转 + 可排除隐私文件）：
>
> ```bash
> ./backup.sh                 # → backups/dsh-backup-YYYYmmdd_HHMM.tar.gz，默认保留最近 14 份
> ./backup.sh --no-secrets    # 不含 users.json / positions.json / memo.json
> ```
>
> 注意两者差别：`backup_<时间戳>/` 是**目录**（只含数据），`backups/dsh-backup-*.tar.gz` 是**压缩包**
> （数据 + 可选隐私文件，**都不含代码**）。回滚代码请用部署包或版本控制，见下方「回滚」。

### 第 2 步：停止旧服务

```bash
# 先确认服务类型
systemctl status dashboard      # systemd（setup.sh 安装的）
pm2 list                        # pm2
ss -tlnp | grep 8008           # 查端口占用

# 按类型停止
systemctl stop dashboard                    # ① systemd（推荐）
pm2 stop dashboard && pm2 delete dashboard   # ② pm2
pkill -f "node server.js"                    # ③ 通用兜底
```
**验证已停**：`ss -tlnp | grep 8008` 应无输出。

### 第 3 步：上传并覆盖文件

> **用户数据不会被覆盖**：部署包在打包时已把 `users.json`（账号/口令）、`sessions.json`（会话）、
> `positions.json`（持仓）、`memo.json`（自选/列/密度/板块/交易权限）、`vapid_keys.json`、`push_subs.json`、
> `alerts_log.json`、`ai_news.json` 等**全部排除在包外**，且打包脚本在写包后还会**回读 zip 逐条核对**
> （`pack_deploy.js` 里的「隐私/用户数据校验」），混进一个就中止打包。所以下面 `unzip -o` 覆盖的只是
> 代码与数据包，**不会碰到服务器上现有的账号/持仓/自选/配置**。

```bash
# 本机（Windows）
scp D:\dsh\dashboard-deploy.zip root@公网IP:/opt/

# 服务器：解压覆盖（内容直接落到 /opt/dashboard）
cd /opt/dashboard
unzip -o /opt/dashboard-deploy.zip
ls -la        # 确认新文件已就位（server.js / snapshot_core.js / character.js 等）
node --check server.js && node --check snapshot_core.js && node --check character.js   # 语法复核
node pack_deploy.js --check    # ★ 完整性复核：确认上传/解压没丢文件（漏文件 = 静默降级，服务起得来但不报错）
```

### 第 4 步：启动新版本

```bash
# 前台测试（可选，确认无报错）
node server.js 8008        # 看到 "[snapshot] 已启动" 即正常，Ctrl+C 停

# 正式启动
systemctl start dashboard
systemctl status dashboard
journalctl -u dashboard -n 30 --no-pager    # 查看启动日志
```

### 第 5 步：验证新功能

```bash
# ① 快照（手动抓一次，验证联网）
node snapshot.js --keep
ls -la market_latest.json history/
#   日志若出现「东财未返回 N 只 → 降级腾讯行情…」+「腾讯降级补回 N 只」= 降级链路已生效（正常）

# ② 股性（推荐用历史K线版，一次得到 30 日样本）
node character_fetch.js --days 30 --conc 6
head -3 character_data.js      # 文件头会标注 东财/腾讯/新浪 各源只数 + 含换手率只数

# ③ 页面验证
#   http://公网IP:8008/storage_dashboard.html  → 出现"股性"列
#   http://公网IP:8008/m                       → 移动端个股详情含"股性评分"
```
**日志关键行**：
```
storage dashboard server: http://127.0.0.1:8008/storage_dashboard.html
[snapshot] 已启动：交易时段每 5 分钟自动快照 → /opt/dashboard
[快照] 东财未返回 105 只 → 降级腾讯行情…
[快照] 腾讯降级补回 105 只
[snapshot] 完成：792 只 → /opt/dashboard/market_latest.json
[character] 股性指标已更新：792 只（N 日样本）
```

### 回滚（如新版异常）

要分清**回滚什么**——两者用的东西不一样：

| 回滚目标 | 用什么 | 命令 |
|---|---|---|
| **数据**（持仓/历史/业绩/股性被写坏） | `backup_<时间戳>/` 目录，或 `backups/dsh-backup-*.tar.gz` | 见下 ①② |
| **代码**（新版有 bug、界面坏） | 部署包 `dashboard-deploy.zip` 或版本控制 | 见下 ③ |

```bash
cd /opt/dashboard
systemctl stop dashboard

# ① 从目录备份回滚数据（附录 D 第 1 步生成的 backup_<时间戳>/）
cp -r backup_0815_1030/* .

# ② 或从 backup.sh 的压缩包回滚（先解到临时目录再挑，别直接覆盖整个目录）
tar -tzf backups/dsh-backup-20260915_1907.tar.gz | head        # 先看内容
mkdir -p /tmp/rb && tar -xzf backups/dsh-backup-20260915_1907.tar.gz -C /tmp/rb
cp -r /tmp/rb/* .

# ③ 回滚代码：重新解部署包覆盖（数据文件不会被包里的旧数据顶掉——
#    部署包**不含** market_latest.json / positions.json 等运行时文件，见包内 .pack_info.txt）
#    unzip -o dashboard-deploy.zip -d /opt/dashboard

systemctl start dashboard
```

> ⚠️ 两个常见误用：
> - `backup.sh` 的产物是 **tar.gz**，不是目录；写成 `cp backup_XXXX_XXXX/* .` 会找不到路径。
> - 目录备份与 tar.gz **都不含代码**，只覆盖数据；代码坏了必须重新解部署包。

**回滚后验证**：
```bash
curl -s http://127.0.0.1:8008/api/health | head -c 200   # 应返回 JSON（未登录需带 Cookie 时才 401）
systemctl status dashboard --no-pager | head -n 5
ss -lntp | grep 8008                                     # 应显示 127.0.0.1:8008
```

---

## 附录 E：股性指标每日自动更新

### 自动机制（默认已开启，无需配置）

`server.js` 启动后自动完成以下闭环，**无需 cron**：

| 时机 | 动作 |
|------|------|
| 交易时段每 5 分钟 | 抓全库快照 → `market_latest.json`（覆盖最新）|
| 每天首次成功快照 | 写当日存档 `history/YYYYMMDD.json`（当日覆盖，一天一份）|
| **盘中**首次快照后 | 重算股性 → `character_data.js`（**盘中预览版**，当天只算一次）|
| **收盘后（≥15:05）**首次快照后 | **强制重算并覆盖为「收盘最终版」**（采用完整收盘数据）|
| 服务启动时 | 若当天已过收盘但还没算收盘版 → **启动补算** |

**日志验证**（`journalctl -u dashboard -f`）：
```
[快照] 东财未返回 105 只 → 降级腾讯行情…
[快照] 腾讯降级补回 105 只
[snapshot] 快照完成 792 只 → /opt/dashboard/market_latest.json
[character] 股性已更新(盘中预览版)：792 只，5 日样本（20260906~20260915）
[character] 股性已更新(收盘最终版)：792 只，5 日样本（20260906~20260915）
[character] 股性跳过（当天收盘版已更新）
```

### 手动更新（随时）

```bash
cd /opt/dashboard
node character.js                  # 立即按现有 history 重算并写出 character_data.js
node character.js --days 30        # 只用最近30个交易日

# ★ 推荐：直接从历史K线算最近30日股性（无需等待积累，一次到位）
node character_fetch.js            # 默认最近 30 个交易日（东财优先 → 腾讯 → 新浪）
node character_fetch.js --days 60  # 最近 60 个交易日
node character_fetch.js --conc 8   # 提高并发（默认 4）
node character_fetch.js --src tx   # 强制只用腾讯源（排查数据源时用）
node character_fetch.js --days 60 --out character_60.js   # 写别的文件（多窗口对比用）

# 窗口对比 / 样本天数是否够（选股口径验证）
node character_compare.js character_data.js character_60.js character_120.js --top 30
node character_windows.js          # 滚动窗口分析：市场波动率是稳定还是漂移
```

**样本窗口选择（重要）**

30 天 = 6 周，只能覆盖一种市场风格。实测（2026-09-15，792 只全库，详见 `character_window_report.md`）：

| 用途 | 30 天够吗 | 依据 |
|------|-----------|------|
| 抓刚启动的新题材 | ✅ 够（不可替代） | 种业 4 只 σ 升温 1.8~3.0 倍只在 30 日窗口可见 |
| 排序（谁更活跃） | ✅ 基本够 | 30 日 vs 60 日 Spearman 0.905 |
| 选具体买哪几只 | ❌ 不够 | 30 日榜前 30 与 60 日榜前 30 只有 **15 只重合** |
| 判断弹性是否延续 | ❌ 不够 | 近 30 日 σ 只有前 30 日的 **0.65 倍**，75% 个股在降温 |

- **建议主口径 60 日**（与 120 日秩相关 0.953、Top30 重合 70%，最稳），30 日当"新题材雷达"
- **双窗口过滤再下单**：`30 日排名 ≤ N 且 60 日排名 ≤ 2N`

**数据源策略（逐级降级，`character_fetch.js` / `snapshot_core.js` 一致）**

| 级别 | 数据源 | 提供字段 | 股性公式 |
|---|---|---|---|
| ① 首选 | 东财 push2his 日K（4 节点轮询） | 振幅/涨跌幅/换手率 | 5 项 |
| ② 降级 | 腾讯 `proxy.finance.qq.com` newfqkline（前复权） | 含换手率/成交额 | 5 项 |
| ③ 兜底 | 新浪 KLineData | 仅 OHLCV | 4 项 |

- 东财 K 线接口连续失败 8 次会**自动熔断**，本轮剩余标的直接走降级源，不再逐只等超时
- 股性公式：5 项 = σ×3 + 平均振幅×1.5 + 平均换手×0.8 + 大涨次数(≥7%)×2 + 涨停次数×3；无换手率时自动去掉换手项
- 生成后文件头会标注各源只数（如 `东财 0 / 腾讯 792 / 新浪 0`）；`to` 字段仅在无换手率源时为 null（看板自动隐藏换手行）
- **保护**：本轮 0 成功 → 不覆盖 `character_data.js`；本轮部分成功 → 与已有文件**合并**（旧记录保留，新记录覆盖）
- 实测（本机）：东财 K 线接口常被网络层掐断（socket hang up），腾讯 `web.ifzq.gtimg.cn` 批量使用后返回 501 反爬；`proxy.finance.qq.com` + 新浪两个源稳定可用

> 两个脚本的关系（**已实现三窗口，互不覆盖**）：
> - `character_fetch.js`（K 线版，主口径）：一次抓 130 行日K → 同时算出 `s30 / s60 / s120`，主口径默认 **60 日**，并给出 `w` 稳定性
> - `character.js`（history 版，每日自动跑）：样本仅几天 → **只写 `hs`/`hd` 两个字段**（盘中预览对照），K 线版的三窗口字段一律保留；若某只没有 K 线数据，则 `hs` 兼作主口径 `s`
> - 所以服务器每日自动重算**不会**冲掉三窗口数据；两套口径共同决定排序与验证

**`character_data.js` 字段（三窗口版）**

| 字段 | 含义 |
|------|------|
| `s` | 主口径股性评分（默认 60 日，`--days` 可改） |
| `s30` / `s60` / `s120` | 30 / 60 / 120 日三个窗口各自的股性评分 |
| `w` | 稳定性：三个窗口中排名进入前 120（≈全库前 15%）的个数。**3 = 三窗口都活跃（弹性可持续）；1 = 仅单一窗口活跃（脉冲风险）** |
| `sigma` / `amp` / `to` | 主口径日均波动σ% / 平均振幅% / 平均换手% |
| `big` / `lu` / `cum` / `days` | 主口径大涨(≥7%)次数 / 涨停次数 / 区间累计涨跌% / 样本天数 |
| `hs` / `hd` | 历史快照版评分 / 样本天数（由 `character.js` 补写，仅供对照，**与 `s` 不同窗口不可直接比大小**） |

看板「股性60日」列：数字为 `s`，右上角标记 ● 三窗口一致 / ◐ 两窗口活跃 / ○ 仅单窗口活跃；悬停显示三窗口数值 + 稳定性 + 明细。

> 实测分布（2026-09-15，792 只）：w=3 有 62 只，w=2 有 55 只，w=1 有 64 只，w=0 有 611 只

### cron 兜底方案（服务不常驻时）

若服务器上的 `server.js` 不是 7×24 常驻（例如只在需要时手动启动），可用 cron 在每天收盘后自动「快照 + 股性」：

```bash
crontab -e
# 交易日 15:10 自动快照并更新股性
10 15 * * 1-5 cd /opt/dashboard && node snapshot.js --keep >> /var/log/dsh-snap.log 2>&1 && node character.js >> /var/log/dsh-snap.log 2>&1
```

### 数据质量要求（重要）

- **存档门槛**：只有快照 ≥500 只才写入 `history/`（残缺快照不存档、不污染股性）
- **每日一份**：`history/YYYYMMDD.json`（当天覆盖），一天一个文件
- **样本下限**：单只股票需 ≥3 个交易日样本才输出股性分（不足则看板显示"—"）
- **两套口径**：看板主口径 = K 线版 60 日（`s`）；history 版（`hs`）样本少，仅作盘中预览对照
- **窗口选择**：见上方「样本窗口选择」——主口径 60 日，买入前用 30/120 日交叉验证（看 `w` 标记）
- 若某日抓取失败（限流），可手动补抓：`node snapshot.js --fix`（增量补抓，不会覆盖已有数据）
- K 线版每年重跑几次即可（市场风格切换时用 `node character_fetch.js` 刷新一次）

### ⚠️ 部署后股性显示"—"？排查顺序

| 可能原因 | 检查/解决 |
|---------|----------|
| **① character_data.js 为空**（服务器初次启动时 history 为空，自动重算把好数据覆盖成空）| 已修复：`character.js` 增加"无有效样本不覆盖"保护。当前版本请随包上传 `history/` 与 `character_data.js` |
| **② history/ 为空**（部署包未含 history，服务器尚无历史快照）| 上传 `history/` 目录（含 ≥3 个交易日的 `YYYYMMDD.json`），或等服务跑几天自动累积 |
| **③ 浏览器缓存旧文件**（Service Worker 缓存了旧 character_data.js）| **强制刷新**：Ctrl+F5；手机端清除站点数据；或确认 `sw.js` 已更新（当前缓存版本 **v13**，改壳文件后必须升版本号）。**v12 起每日数据文件走 network-first**，部署/收盘后首屏就是当日数据，不再出现"昨天的数字"|
| **④ character_data.js 未上传** | `ls -la /opt/dashboard/character_data.js`，确认文件存在且非 0 字节 |
| **⑤ 三窗口字段丢了**（看板标记变成常数、悬浮只剩一个窗口）| 服务器上的 `character.js` 是旧版（会覆盖三窗口）。`unzip -o /opt/dashboard-deploy.zip` 覆盖后 `systemctl restart dashboard`，再 `node character_fetch.js --conc 6` 重生成 |

**一键自查命令**（服务器上执行）：
```bash
cd /opt/dashboard
echo "--- 文件检查 ---"
for f in character_data.js character.js us_data.js presets.js; do [ -s "$f" ] && echo "✓ $f ($(stat -c%s $f) 字节)" || echo "✗ $f 缺失或为空"; done
echo "--- history 样本 ---"
ls -1 history/*.json 2>/dev/null | wc -l
echo "--- 股性覆盖 ---"
grep -c '"[0-9]\{6\}":' character_data.js
echo "--- 三窗口字段检查（应输出 792 左右）---"
grep -c 's120:' character_data.js
echo "--- 窗口标记分布（w=3 应为 60 左右）---"
grep -o 'w:[0-9]' character_data.js | sort | uniq -c
echo "--- 重算（若非空则正常）---"
node character.js
```
