# archive/dev-scripts/ —— 开发期一次性脚本归档（P1#6，2026-09-25）

> **这些脚本不随部署包**（`tools/pack_deploy.js` 的清单里从来没有它们），归档只是把仓库根目录附近的
> 噪音收进一处。**原路径 `tools/dev/<文件名>` 一律变成 `archive/dev-scripts/<文件名>`**，
> 所以历史文档里出现的旧路径（`docs/roadmap.md`、`docs/picks_audit.md` 等）按下面这张表就能找回实物。
>
> 为什么留 25 个在 `tools/dev/`：它们是**现在还会被引用**的（打包器 `--with-test`、`AGENTS.md` 的命令表、
> `docs/deploy.md` 的可执行命令、`node test/test_picks.js` 的复现路径、或 `src/*` 里随数据包发布到界面的结论串）。
> 判据是「有没有活的下游」，不是「重不重要」 —— 被归档的脚本里也有产出过结论的，见下表引用点。
> ⚠ **2026-10-12 更正**：本文件原写"留 15 个"，那是 P1#6 当天的状态；此后 P2–P7 又往 `tools/dev/` 加了 10 个
> **都带活下游**的工具（`_cross_asset_*` / `_futures_*_study` / `_sector_momentum_study` / `_rsp_study` 等），
> 而 `scripts/acceptance.js` 的 P1 验收项仍钉着 `≤15` ⇒ 那条门从 2026-10-03 起一直假红。
> 现在按**实测**重记：`tools/dev` **25** 个，其中 3 个**零引用**的一次性脚本已按下表搬进本目录。
>
> 归档脚本的历史输出仍在 `archive/dev-out/`；两者合起来才是完整的一次性实验现场。

## 留在 `tools/dev/` 的 25 个脚本（保留判据）

判据不是「重不重要」，而是**有没有活的下游**：

| 类别 | 脚本 | 活下游 |
|---|---|---|
| 打包器带测 | `_audit_smoke.js` `_audit_crash.js` `_perf_audit.js` | `tools/pack_deploy.js --with-test` 的硬编码清单（缺文件打包器直接报错） |
| 工作区约定点名 | `_perf_picks.js` `_mem_probe.js` | `AGENTS.md` §4/§4b 的命令表（性能/内存归因的标准动作） |
| 部署文档命令 | `_sel_audit.js` `_rsp_study.js` | `docs/deploy.md` 里的 `node tools/dev/…`（`test_dashboard` 有断言：文档命令必须真实存在） |
| 复现路径 | `_mom_study.js` `_heat_study.js` `_lead_timing.js` `_logic_verify.js` `_factor_recent.js` | `picks_core.js`/`leftside_core.js` 里**随数据包发布到界面**的结论串（「复现：node `_rsp_study.js` …」）与 `docs/选股逻辑审计_四条_20260925.md` |
| 基准值生成器 | `_gen_cyq_fixture.js` | `test_cyq.js` 固化的筹码基准值来自**外部实现**，只有它能重算 |
| 搬迁方法论范本 | `_p2_fix_refs.js` `_src_split_refs.js` | `AGENTS.md` §0 点名的两套做法（引用点同步 / 跨目录相对路径重算） |
| 候选因子/闸门的**验证脚本**（2026-10 新增） | `_cross_asset_daily_ic.js` `_cross_asset_study.js` `_cross_asset_neutral.js` `_cross_asset_full_neutral.js` `_cross_asset_holdout.js` `_futures_overnight_study.js` `_futures_metal_oil_study.js` `_sector_momentum_study.js` `_probe_sina_global_fut.js` | `src/core/gate_candidates.js` / `gate_factor_candidates.js` 里逐条写着 `verify: ["node …/tools/dev/_x.js"]`（**预注册待裁决项**的复核入口） |
| 2026-10-12 新搬入（零引用） | `_check_coverage.js` `_cross_asset_frozen_verify.js` `_probe_global_fut_format.js` | **无任何引用**（判据 `node archive/dev-scripts/_scan_archived_refs.js --keep=<25 个>` → 这三个 HARD 0 / soft 0） |

**纪律**：新的一次性脚本请直接写进本目录，别再往 `tools/dev/` 堆 —— 那里的规模就是「活下游」的数量。
要不要留，用 `node archive/dev-scripts/_scan_archived_refs.js --keep=<保留清单>` 判：它把命中分成
`[HARD]`（同一行有 `require`/`execFileSync`/`path.join` —— **一个都不能搬**）与 `[soft]`（只在注释或文案里 —— 可搬，在本表留档）。

当前归档 **130** 个脚本（`tools/dev/` 保留 **25** 个 —— 判据见上一节；⚠ 2026-10-12 起以**实测**为准，
不再用 P1 当天的 15）。

| 脚本 | 用途（取自文件首部注释） | 现存引用点 |
|---|---|---|
| `_adv_flowfetch.js` | 一次性抓取：新浪 zjlrqs 给的**完整**个股资金流日序列（不是 40 天 —— 实测无参数时返回全历史）。 | 文档 3（`docs/picks_advice.md`、`docs/数据来源与计算规则登记.md`…） |
| `_adv_flowic.js` | 一次性 PoC：把**资金流长历史**放上项目自己的四关判据（稳 / 显 / 向 / 本）。 | 无 |
| `_adv_flowic2.js` | 对齐修正 + 复核版 PoC。 | 文档 1（`docs/picks_advice.md`） |
| `_adv_flowic3.js` | 第三关复核：资金流因子的**组合层**与**可成交入场**。 | 文档 1（`docs/picks_advice.md`） |
| `_adv_flowic4.js` | 第四关复核：资金流因子是不是"把 ③量比 换个名字"？ | 文档 1（`docs/picks_advice.md`） |
| `_analysis.js` | （首部无注释） | 无 |
| `_audit_ago.js` | （首部无注释） | 文档 1（`docs/picks_audit.md`） |
| `_audit_data_pack_coverage.js` | 一次性：**系统性**找"生成数据文件漏登记打包清单"这一类静默缺口（futures_bars.js 就是被它抓到的）。 | 代码 1（`tools/pack_deploy.js`） · 文档 2（`docs/roadmap.md`、`docs/工程优化验收清单.md`） |
| `_audit_logdate.js` | 缺陷探针：日志里存的 date 与它的 ago 反推出来的交易日是否一致？ | 文档 2（`docs/picks_audit.md`、`docs/roadmap/2026-Q3.md`） |
| `_audit_picks.js` | 短线 / 中线选股策略的**对抗式审计**（独立于 test_picks） | 文档 2（`docs/picks_audit.md`、`docs/roadmap/2026-Q3.md`） |
| `_audit_registrations.js` | 一次性：核查"另一个会话"新增文件在四类登记面里的完整性（pack / STATIC_ALLOW / SW / 前端清单）。 | 文档 1（`docs/roadmap.md`） |
| `_audit_select.js` | 选股**逻辑质量**的缺陷审计（第二轮） | 代码 1（`src/core/picks_admit.js`） · 文档 2（`docs/picks_audit.md`、`docs/roadmap/2026-Q3.md`） |
| `_audit_tie.js` | 这些天上，被环节上限挡掉之后到底怎么选的？看一天的构成 | 文档 1（`docs/picks_audit.md`） |
| `_bars_len_warn_check.js` | 一次性（但可反复跑）：验证 bars_fetch 新加的"返回少于请求"可见化 —— 三种情形必须是三种结论。 | 文档 2（`docs/roadmap.md`、`docs/工程优化验收清单.md`） |
| `_cap_regime_test.js` | 一次性检验：**「缩量行情不选大市值」**是否在面板上成立。 | 代码 1（`src/core/picks_env.js`） · 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_check_eol.js` | 临时：检查部署包里 shell 脚本的换行符（Linux 上 CRLF 会导致 bad interpreter） | 无 |
| `_clean_bad_pct.js` | 清理误写入的 mainPct / xlFlow： | 无 |
| `_cmp_sectors.js` | 一次性：对比 sectors_data.js 与它的 .bak，判断本次重跑是否造成降级。 | 无 |
| `_cond_sweep.js` | 一次性探针（2026-09-26） | 文档 1（`docs/roadmap.md`） |
| `_cyq_resid.js` | 临时：把筹码候选的**正交化诊断**打出来 —— 回答"筹码是不是只是位置/趋势换了个名字" | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_cyq_window_study.js` | 临时研究：筹码累积窗口 range 的取舍（用实测选口径，而不是拍脑袋） | 代码 1（`src/core/cyq_core.js`） · 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_data_archives_refs.js` | 四个逐日存档目录（history/cross/news/sentiment）进 data/ 后的引用同步 | 无 |
| `_data_dir_flip.js` | 把"数据专用模块"的 DIR 默认值指向 data/（P4） | 文档 2（`docs/roadmap/2026-Q3.md`、`docs/工程化改造方案.md`） |
| `_data_freshness.js` | 一次性：看当前时钟与各数据文件的生成时间/末日（决定"更新数据"要跑哪些步骤）。 | 无 |
| `_data_move_refs.js` | 数据文件下沉到 data/ 的引用同步（P4） | 代码 1（`scripts/organize.js`） · 文档 2（`docs/roadmap/2026-Q3.md`、`docs/工程化改造方案.md`） |
| `_data_static_requires.js` | 把对"已搬走数据文件"的**静态 require** 指到 data/ | 文档 2（`docs/roadmap/2026-Q3.md`、`docs/工程化改造方案.md`） |
| `_dbgchain.js` | 连续资金流：到底卡在哪一环（把链条每一环都量出来，而不是猜） | 无 |
| `_dbgstreak.js` | 诊断：补齐 flow 后 flowStreak 为何仍为 0。 | 无 |
| `_doc_cmds.js` | 一次性预览：文档里出现的 `node xxx.js` 命令都有没有对应的真实文件。 | 无 |
| `_events_factor.js` | 事件驱动回测（研究脚本，纯增量，不碰生产链） | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_find_unlisted.js` | 一次性盘点：根目录里"像部署文件、却哪个打包清单都没进"的文件。 | 代码 1（`tools/dev/_p2_fix_refs.js`） · 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_flow_check.js` | 一次性探针（2026-09-26） | 无 |
| `_flow_status.js` | 一次性诊断：逐日资金流与覆盖状态（判断哪些天能参与连续资金流） | 无 |
| `_frontend_split_audit.js` | 一次性：三个页面"剩下的纯标记"到底还剩什么、再拆要付什么代价 —— 用数字回答"收益存疑"。 | 文档 4（`AGENTS.md`、`docs/P2_拆分与逐字节验证.md`…） |
| `_fut_lead_study.js` | 预注册研究：**中金所股指期货能否预示次日 A股？** | 文档 2（`docs/roadmap.md`、`docs/数据来源与计算规则登记.md`） |
| `_gate_recheck.js` | 把「短线开仓闸门」的证据按**它自己的期限**重算一遍 | 代码 1（`src/core/picks_screen.js`） · 文档 2（`docs/roadmap.md`、`docs/四条逻辑复检与改良方案.md`） |
| `_health_check.js` | H1 合并进 FIN（与看板逻辑一致） | 无 |
| `_histcore_probe.js` | 一次性探针（2026-09-26） | 代码 2（`public/js/signals_view.js`、`test/test_dashboard.js`） · 文档 2（`AGENTS.md`、`docs/roadmap.md`） |
| `_lastday_use_probe.js` | 四条选股规则到底"读到哪一天"？（一次性探查 · 只读） | 文档 1（`docs/roadmap.md`） |
| `_pos_loss_probe.js` | 一次性探针（2026-09-30）：**持仓数据丢失**的服务端路径复现 —— 临时数据根 + 真 `server.js`，验「`positions.json` 读不出来 ⇒ GET 静默回 0 条 ⇒ 下一次保存把空 store 写回盘」。**修前**跑（P2 印「已永久丢失」）。 | 文档 1（`docs/roadmap.md` §四百九十二） |
| `_pos_loss_probe2.js` | 同上，**修后**复跑（A 往返/原子写 · B 损坏留证且真持仓可从 `.corrupt-<ts>` 恢复 · C 目录占位 ⇒ GET/POST 双向 500 且原件不动 · D 并发两次 POST 不互相清空）。 | 文档 1（`docs/roadmap.md` §四百九十二） |
| `_pos_client_probe.js` | 一次性探针（2026-09-30）：**真 headless Chrome + 真 server.js** 验客户端那条"服务端回空不许覆盖本地"的守卫（11 项：本地 2 条 → 空数据根重启服务 → 本地仍 2 条 + 标脏 → 推回服务端恢复 2 条）。需要 Chrome/Edge；渲染面在本机 headless 下 `state` 未就绪 ⇒ 如实记"判不了"。 | 文档 1（`docs/roadmap.md` §四百九十三） |
| `_pos_shape_probe.js` | 一次性探针（2026-09-30）：「**能 JSON.parse 但形状不对**」的持仓台账会不会静默回空（进而被下次保存覆盖）。9 条形状用例；修前 3 条泄漏、修后 0 条（裸数组/`accounts` 数组 ⇒ 迁移救回；未知对象/标量 ⇒ `.shapes-bad` 留证）。 | 文档 1（`docs/roadmap.md` §四百九十五） |
| `_ledger_family_probe.js` | 一次性探针（2026-09-30）：把「读失败 ⇒ 当空 ⇒ 整份覆盖」这一族在**其余台账**上量一遍（`push_subs.json` 走真模块 · `memo.json` 走真 `server.js` 的 `/api/sync` · `alerts_log.json`）。修前 2 条泄漏（订阅被抹成 1 条、别的账号配置被清空），修后 9 项全过。 | 文档 1（`docs/roadmap.md` §四百九十六） |
| `_apply_names.js` | 一次性改名器（2026-09-30）：把已核实的公司真改名写回 `data/presets.js` —— 前置约束是 `{name:"旧名", code:"代码"` 必须同时命中且命中数=1，改完逐条自证；**不做正则模糊匹配**。可作"下次改名怎么落盘"的范本。 | 文档 1（`docs/roadmap.md` §五百） |
| `_apply_names2.js` | 同上（姊妹脚本，§五百零一）：本轮改的是**代码写错**（金沃股份 `301223→300984`）与**简称变更**（新松机器人→机器人）；额外前置约束"新代码不许与池内已有条目撞车"。 | 文档 1（`docs/roadmap.md` §五百零一） |
| `_apply_names3.js` `_apply_names4.js` | 同族（§五百零二）：把"**带 ST 标记的真改名**"写回 presets.js（`*ST易录`/`*ST航图`/`*ST中岩`/`ST信源` 与 `*ST亿晶`/`ST人福`/`ST南都`/`*ST闻泰`/`*ST天茂`/`ST华谊`/`ST东尼`/`ST荃银`/`ST亚光`），每只都有官方佐证。 | 文档 1（`docs/roadmap.md` §五百零二） |
| `_ledger_src_diff.js` | 一次性：证"给 LEDGER_DEF.L24 补 source 字段"这次**内容改动**只动了这一个字段。 | 文档 3（`docs/P2_拆分与逐字节验证.md`、`docs/roadmap.md`…） |
| `_ls_holdout.js` | 稳健性检验：把「距MA60 排序」这条唯一为正的改造，放到**训练段/留出段**上复核 | 代码 1（`public/js/picks_view.js`） · 文档 1（`docs/左侧交易改造方案.md`） |
| `_ls_leftside.js` | 左侧交易（提前 1–2 天买在低位）候选规则实测 —— 以 002281 光迅科技为样本外check | 代码 1（`src/core/leftside_core.js`） · 文档 1（`docs/左侧交易改造方案.md`） |
| `_ls_show.js` | 002281 光迅科技 · 左侧解剖（只读） | 文档 1（`docs/左侧交易改造方案.md`） |
| `_ls_tight_walkforward.js` | 左侧「紧档」候选的**走查复核台**（预注册，不改默认） | 代码 1（`src/core/signals_core.js`） · 文档 2（`docs/roadmap.md`、`docs/四条逻辑复检与改良方案.md`） |
| `_ls_trigger.js` | 「提前 1–2 天」的**触发条件**候选实测 | 文档 1（`docs/左侧交易改造方案.md`） |
| `_mid_holdout.js` | 中线「dev60 vs off」的一次**先切分、后选因子**留出 A/B（预注册） | 文档 2（`docs/roadmap.md`、`docs/四条逻辑复检与改良方案.md`） |
| `_north_study.js` | 「北向成交活跃度」能不能当四条逻辑的状态输入？ | 代码 1（`src/fetch/fetch_sectors.js`） · 文档 2（`docs/roadmap.md`、`docs/四条逻辑复检与改良方案.md`） |
| `_p2_10_assemble.js` | 一次性（P2 #10 第 10 步）：把 cut_block 切出的 14 段按源码原顺序拼成 picks_load.js（9 段，数据装载族） | 文档 1（`docs/roadmap.md`） |
| `_p2_10_smoke.js` | 一次性（P2 #10 第 10 步）：拿**真实数据**把搬走的 14 个符号各调一次 —— 自由标识符 / 注入没接上 | 文档 1（`docs/roadmap.md`） |
| `_p2_11_assemble.js` | 一次性（P2 #11 第 11 步）：把「环境层」六段拼成 `picks_env.js`，并把 `round2` 并入同族的 `picks_stats.js`。 | 文档 1（`docs/roadmap.md`） |
| `_p2_11_smoke.js` | 一次性（P2 #11 第 11 步）：拿**真实数据**把搬走的 7 个符号各调一次 —— 自由标识符 / 注入没接上 | 文档 1（`docs/roadmap.md`） |
| `_p2_11_survey.js` | 一次性（P2 第 11 步的切口普查）：把 `picks_core.js` 的顶层声明按**体积**列出来， | 文档 2（`docs/P2_拆分与逐字节验证.md`、`docs/roadmap.md`） |
| `_p2_12_assemble.js` | 一次性（P2 #12 第 12 步）：把「轨道读数族」七段（trackOf / listFieldOf / listDays / streaks / verify / | 文档 1（`docs/roadmap.md`） |
| `_p2_12_smoke.js` | 一次性（P2 #12 第 12 步）：拿**真实数据**把搬走的 7 个符号各调一次 —— 自由标识符 / 注入没接上 | 文档 1（`docs/roadmap.md`） |
| `_p2_13_assemble.js` | 一次性（P2 #13 第 13 步）：把「作战板方案族」五段（shortPlan / fmtPctAny / REAL_MID_SORT / midPlan / | 文档 1（`docs/roadmap.md`） |
| `_p2_13_smoke.js` | 一次性（P2 #13 第 13 步）：拿**真实数据**把搬走的 5 个符号各调一次，并**专门验证两阶段注入** —— | 代码 1（`src/core/picks_core.js`） · 文档 1（`docs/roadmap.md`） |
| `_p2_14_assemble.js` | 一次性（P2 #14 第 14 步）：把「打分与面板引擎族」八段（scoreAt / varKey / varOf / selectTop / pickDay / | 文档 1（`docs/roadmap.md`） |
| `_p2_14_smoke.js` | 一次性（P2 #14 第 14 步）：拿**真实数据**把搬走的 8 个符号各调一次 —— 自由标识符 / 注入没接上 | 文档 1（`docs/roadmap.md`） |
| `_p2_15_assemble.js` | 一次性（P2 #15 第 15 步）： | 无 |
| `_p2_15_smoke.js` | 一次性（P2 #15 第 15 步）：拿**真实数据**把搬走的符号各调一次，并验证两件事： | 代码 1（`src/core/picks_panel.js`） · 文档 1（`docs/roadmap.md`） |
| `_p2_16_assemble.js` | 一次性（P2 #16 第 16 步）： | 无 |
| `_p2_16_smoke.js` | 一次性（P2 #16 第 16 步）：拿**真实数据**把搬走的三个模块各调一次 —— 只调**便宜**的那些 | 文档 1（`docs/roadmap.md`） |
| `_p2_17_assemble.js` | 一次性（P2 #17 第 17 步）： | 无 |
| `_p2_17_smoke.js` | 一次性（P2 #17 第 17 步）：`CFG` 搬到 `picks_cfg.js` 之后要证的**只有一件事** —— | 文档 2（`docs/P2_拆分与逐字节验证.md`、`docs/roadmap.md`） |
| `_p2_18_assemble.js` | 一次性（P2 #18 第 18 步）： | 无 |
| `_p2_18_deps.js` | 一次性（P2 #18 第 18 步）：给"总装层"新模块**算出真正要绑定的符号**。 | 代码 2（`src/core/picks_build.js`、`src/core/picks_core.js`） · 文档 2（`docs/P2_拆分与逐字节验证.md`、`docs/roadmap.md`） |
| `_p2_18_smoke.js` | 一次性（P2 #18 第 18 步）：总装层搬到 `picks_build.js` 之后要证两件事 —— | 代码 1（`src/core/picks_core.js`） · 文档 1（`docs/roadmap.md`） |
| `_p2_19_assemble.js` | 一次性（P2 #19 第 19 步）： | 无 |
| `_p2_19_prep.js` | 一次性（P2 第 19 步的**前置调查**）：CLI 段要搬成 `picks_cli.js` 时， | 代码 1（`src/core/picks_cli.js`） · 文档 2（`docs/P2_拆分与逐字节验证.md`、`docs/roadmap.md`） |
| `_p2_19_smoke.js` | 一次性（P2 #19 第 19 步）：CLI 搬成 `picks_cli.js` 之后要证的 —— | 文档 2（`docs/P2_拆分与逐字节验证.md`、`docs/roadmap.md`） |
| `_p2_7_assemble.js` | 一次性（P2 #7 第 7 步）：把 cut_block 切出的 8 段按**源码原顺序**拼成 picks_factors.js。 | 无 |
| `_p2_7_freeids.js` | 一次性（P2 #7 第 7 步）：核查新模块用到的**自由标识符**是否都拿得到。 | 无 |
| `_p2_7_guard_selftest.js` | 一次性（P2 #7 第 7 步）：证明"自由标识符守卫"**不是空转** —— | 文档 1（`docs/roadmap.md`） |
| `_p2_7_smoke_factors.js` | 一次性（P2 #7 第 7 步）：拿**真实数据**逐个调用新模块搬过来的每个函数， | 文档 1（`docs/roadmap.md`） |
| `_p2_8_assemble.js` | 一次性（P2 #8 第 8 步）：把 cut_block 切出的 4 段按源码原顺序拼成 picks_plans.js。 | 无 |
| `_p2_8_css_probe.js` | 一次性（P2 #8）：单独探一下三个页面在**登录态浏览器**里到底加载了哪张样式表。 | 无 |
| `_p2_8_css_verify.js` | 一次性（P2 #8）：外链样式的收口核查（页面 / 文件 / 四处登记 / SW 版本）。 | 无 |
| `_p2_8_extract_css.js` | 一次性（P2 前端拆分）：把三个页面里的 <style> 块**逐字节**外链成 public/css/<page>.css， | 无 |
| `_p2_8_smoke_plans.js` | 一次性（P2 #8 第 8 步）：拿**真实数据**把搬走的四个方案函数各调一次 —— | 无 |
| `_p2_9_assemble.js` | 一次性（P2 #9 第 9 步）：把 cut_block 切出的 15 段按源码原顺序拼成 picks_tools.js（6 段） | 文档 1（`docs/roadmap.md`） |
| `_p2_9_smoke.js` | 一次性（P2 #9 第 9 步）：拿**真实数据**把搬走的 15 个符号各调一次 —— 自由标识符 / 注入没接上 | 文档 1（`docs/roadmap.md`） |
| `_p2_facts_factors.js` | 一次性（P2 #7 第 7 步）：因子模块切分前的**事实核查**（只读）。 | 无 |
| `_p2_facts_plans.js` | 一次性（P2 #8 第 8 步）：方案族切分前的**依赖清点**（每个函数到底用了哪些顶层符号/常量）。 | 无 |
| `_p2_find_inline_left.js` | 一次性：找出合并源里"剥注释后仍然存在"的内联 on* 到底在哪（lint ⑤ 的判据，P2 #9 收尾核查）。 | 无 |
| `_p2_fix_dashsrc.js` | P2 #9 收尾：把"只读页面 HTML 找 JS 内容"的断言改成读**合并源**。 | 无 |
| `_p2_inline_where.js` | 一次性：定位 lint ⑤ 合并源口径里那 3 处 `on*="` 到底在哪个文件、什么上下文（P2 #9 收尾核查）。 | 无 |
| `_p2_scan_dataarg2.js` | 一次性核查：data-arg 的**运行期**取值是否退化（P2 #9 迁移质量）。 | 文档 1（`docs/roadmap.md`） |
| `_p2_split_step5.js` | P2 #7 第 5 步：把两个小叶子组分别并进/落成模块。 | 文档 1（`docs/roadmap.md`） |
| `_p2_split_step6.js` | P2 #7 第 6 步： | 无 |
| `_p3_drop_unused_root.js` | 删掉"声明了 `ROOT` 却从未使用"的死导入（P3 lint 抓出来的）。 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_p3_fix_refs.js` | P2b（docs/ deploy/ dist/）的引用点同步 | 无 |
| `_p4_fix_refs.js` | P3（前端 → public/ + public/js/）的引用点同步 | 代码 1（`scripts/check_requires.js`） |
| `_p4_survey.js` | P4（数据分层）的"引用面"测量（只读） | 文档 2（`docs/roadmap/2026-Q3.md`、`docs/工程化改造方案.md`） |
| `_p5b_fix_asserts.js` | P5 收尾：把"按裸名查清单/文件"的断言改成容许 src/ 前缀（一次性） | 无 |
| `_postopen_check.js` | 盘中核对：把开盘前的判断拿现在的行情验一遍。 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_probe_em.js` | 一次性探针：东财两个节点失败是"快速 reset"还是"长超时"？ | 无 |
| `_probe_em2.js` | 东财 fflow 到底还有哪个节点能通？ | 无 |
| `_probe_ls_hist.js` | 一次性：查两件事（排查 render_diff 里 5c/5d 的三条红） | 无 |
| `_probe_pool_edits.js` | 一次性（2026-09-26 备选池放出来）：核查我在并发写盘环境下的改动是否还在。 | 无 |
| `_probe_unlisted_data.js` | 一次性：上面那 9 个"未登记文件"到底谁在用（决定：补进清单 / 补进 NEVER / 归档清理）。 | 无 |
| `_repair_log_dates.js` | 修复 picks_log.json 里**日期与 ago 两套坐标打架**的缺陷 | 文档 2（`docs/picks_audit.md`、`docs/roadmap/2026-Q3.md`） |
| `_resrc_flow.js` | 一次性：把存档中的资金流"归零待重取"，以便用与实时管线同口径的新浪数据统一重填。 | 无 |
| `_restore_sectors_boards.js` | 一次性修复：把**上一份部署包**里的 sectors_data.js 的 `boards`（东财行业/概念板块列表） | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_rev_mr1.js` | C 轮：均值回归镜像候选 mr1 的**预注册**检验 | 代码 2（`src/core/picks_cfg.js`、`src/core/picks_ledger.js`） · 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_rev_variants.js` | D 轮：`--fade`（只反 20 日涨幅、不反 MA20） vs `mr1`（②③④全反） | 代码 1（`src/core/picks_ledger.js`） · 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_scan_elastic.js` | 一次性：在「昨日回调 + 小中盘 + 质量A/B」的候选里，按**项目自有的弹性口径**排前 10。 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_scan_pullback.js` | 一次性扫描：最近一个交易日「缩量回调 + 趋势未破 + 低位 + 质量A/B」候选， | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_scan_uptrend_pullback.js` | cap 0         # 不限市值 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_seg_dup_probe.js` | 一次性探针（2026-09-26） | 文档 1（`docs/roadmap.md`） |
| `_src_fix_docs.js` | P5：文档里的 `node <模块>.js` 命令改成 `node src/<模块>.js` | 文档 2（`docs/roadmap/2026-Q3.md`、`docs/工程化改造方案.md`） |
| `_src_fix_manifests.js` | P5 收尾：打包清单 / 包内说明 / 运维脚本里的磁盘路径改 `src/` | 文档 2（`docs/roadmap/2026-Q3.md`、`docs/工程化改造方案.md`） |
| `_src_move_refs.js` | P5（运行模块 → src/）的引用同步 | 文档 2（`docs/roadmap/2026-Q3.md`、`docs/工程化改造方案.md`） |
| `_src_split_asserts2.js` | P7：把"按裸名/扁平 src 路径查清单与文件"的断言改成按子目录解析 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_src_split_docs_asserts.js` | P7：文档命令 + 测试断言的 src 子目录同步 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_src_split_fixups.js` | P7 收尾：清单 / 步骤表 / 运维脚本里的 src 路径带子目录 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_tag_flowsrc.js` | 判别并回填每行的资金流来源标记 fsrc。 | 代码 1（`src/server/history_backfill.js`） |
| `_test_snapshot_write.js` | 验证 saveResult 的历史存档写入策略（含"开盘前不写"守卫）。 | 无 |
| `_test_tradingday.js` | 校验 tradingDayOf：历史存档命名取"数据所属交易日"而非墙钟日期 | 无 |
| `_us_link.js` | 一次性：把候选股按 US_MAP（美股→A股联动表）逐条映射，输出隔夜美股方向。 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_verify_cyq.js` | 临时校验：cyq_core.calcSeries 与外部实现（stock-sdk 的东财 CYQ 移植）逐字段比对 | 文档 1（`docs/roadmap/2026-Q3.md`） |
| `_verify_flow_src.js` | 一次性校验：新浪 netamount 与东财 fflow 的 mainFlow 是否同口径？ | 无 |
| `_verify_flowin.js` | 独立复核 flowIn/flowOut：用**另写一遍**的朴素逻辑手算连续同向天数， | 无 |
| `_verify_signal_panel.js` | 验证看板信号面板的前端路径：模拟 signals_view.js 的 sigHistIndex + buildSignalIndex， | 无 |
| `_verify_snapshot.js` | 一次性：验证"更新数据"的效果 —— 快照是否刷新、是否覆盖备选池全部代码。 | 无 |
| `_verify_turnover_src.js` | 一次性校验：换手率的「第二来源」到底哪家可用、与主源差多少？ | 文档 2（`docs/roadmap/2026-Q3.md`、`docs/工程结构评估与优化方案.md`） |
| `character_compare.js` | 对比不同窗口（30/60/120 日）算出的股性，判断"样本天数够不够" | 代码 2（`test/test_dashboard.js`、`tools/dev/_p2_fix_refs.js`） · 文档 3（`docs/character_window_report.md`、`docs/deploy.md`…） |
| `character_windows.js` | 滚动窗口分析：市场波动率是"稳定"还是"漂移"的？ | 代码 2（`test/test_dashboard.js`、`tools/dev/_p2_fix_refs.js`） · 文档 3（`docs/character_window_report.md`、`docs/deploy.md`…） |

## 怎么用

- 想复现某个历史结论：先在上表按脚本名搜到行，再看它的首部注释（用法写在里面）。
- 想找某个历史输出的产生者：`archive/dev-out/` 里的文件名通常就是脚本名（`_x.txt` ← `_x.js`）。
- 归档脚本**不再维护**：它们引用的模块按 P4/P5 已挪到 `data/`、`src/*/`，路径可能已过期；
  需要重跑时按 `scripts/check_requires.js` 的思路先修 `require` 路径（范本见 `tools/dev/_p2_fix_refs.js`）。

---

生成命令：`node archive/dev-scripts/_build_index.js --write`（勿手改本文件）。
