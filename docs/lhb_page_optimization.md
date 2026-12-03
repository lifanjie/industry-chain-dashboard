# 龙虎榜页：功能与 UI 优化（2026-11-07）

> 用户点名：「给龙虎榜界面的功能和 UI 界面的优化方案并执行」。
> 本文是**方案 + 实测 + 口径**的唯一说明；改动集中在
> `lhb_live.js` / `lhb_api.js`（只加字段）/ `lhb_app.js` / **新增 `lhb_detail.js`** /
> `lhb.css` / `lhb.html` / `limitup.html` / `test_lhb.js`。**不改数据源、不改涨停板口径、不手改 `data/`**。

## 一、先观测到的 7 个真问题（2026-11-06 数据，真浏览器 1440/390）

| # | 问题 | 实测证据 | 影响 |
|---|---|---|---|
| P1 | KPI 只有「上榜家数 + 涨停家数」两张卡 | `kpis` 只有 `kLhb` / `kZt` 两个数字 | 机构/净买是页面的核心，却没有合计、买卖家数、机构净买 |
| P2 | 「近 5 日情绪」的说明与表不符 | 说明写「龙虎榜家数按榜单日统计」，表里只有涨停/炸板/封板率/晋级 | 文案声称的列根本不存在（数据诚实性问题） |
| P3 | 手机端龙虎榜表横向溢出 | 表 `scrollW 745` vs 容器 `342`；列隐藏用 `nth-child` | 首屏只见 4 列，机构净买被切；加列后隐藏规则还会错位 |
| P4 | 脚注把 Markdown 的 `**` 当正文显示 | 龙虎榜页 4 处、涨停板页 3 处（`**不会把取不到当成 0 家**` 等） | 用户看到的是星号，不是加粗 |
| P5 | 没有详情视图，原因 26 字截断 | 仅靠 `title` 悬浮提示；手机没有 hover | 想看完整上榜原因/机构席位/同日涨停只能自己拼 |
| P6 | 筛选只有「仅机构净买」 | 无「净卖 / 机构净卖」；数字缺值排序用 `-Infinity` | 看净卖榜要手动翻；升序时"没有机构数据"会顶到最前 |
| P7 | 主题键与全站不一致 | 本页读写 `dsh_lhb_theme`，dashboard/mobile/auth/us 用 `dsh_theme` | 在龙虎榜切浅色不会带到其它页（反之亦然） |

## 二、方案与执行（7 条，均已落地）

### P1 四件摘要 KPI（服务端唯一求和）

`lhb_live.sumLhb(rows)` 是**唯一实现**：净买合计 / 买入 / 卖出 / 机构净买 + 净买·净卖家数 + 机构参与家数。
缺字段**不参与求和、也不补 0**；全为 null 时保持 `null`（页面显示「—」，与「净买 0」区分）。
实测 2026-11-06：上榜 **63** 只 · 净买合计 **−8.56 亿**（**29 买 / 34 卖**）· 机构数据 **35** 只（净买 **13** / 净卖 **22**）· 机构净买 **−2.41 亿**。

### P2 近 5 日龙虎榜（真数据，不是拿涨停情绪冒充）

`lhb_live.lhbSeriesOf(days, byDay)`：当日用合并过机构席位的实时行，历史日**只读 `data/lhb/` 同日存档**；
缺存档 ⇒ `missing:true` 且所有数值 `null`（页面显示「无存档」，不当 0 家/0 亿）。实测（11-02 ~ 11-06）：

| 交易日 | 上榜 | 净买合计(亿) | 机构净买(亿) | 机构参与 |
|---|---|---|---|---|
| 2026-11-02 | 73 | +16.09 | −5.91 | 49 |
| 2026-11-03 | 78 | −6.18 | −38.13 | 48 |
| 2026-11-04 | 72 | −13.78 | +7.61 | 38 |
| 2026-11-05 | 63 | −3.71 | −7.97 | 40 |
| 2026-11-06 | 63 | −8.56 | −2.41 | 35 |

原「近 5 日情绪」保留，但改名为「近 5 日涨停背景」，说明改为
「涨停/炸板为当日读数；晋级率与封板率按「昨日基数」；与龙虎榜不是同一口径」——不再声称它含龙虎榜。

### P3 手机端三列 + 列类名（不再用 nth-child）

- 手机只留 **名称 · 净买 · 涨跌幅**：代码、上榜原因、机构净买压进名称格（`.mob-sub` / `.mob-rsn` / `.mob-org`）；
- 列隐藏改用**列类名**（`.c-code` / `.c-reason` / `.c-orgNet` …），以后加/删列不会错位；
- 实测 `scrollW 342 = 容器 342`（改前 745/342），页面 `docW 390 = innerWidth`，无横向滚动；
- 63 行大表在手机上用 **70vh** 有界视口（表内滚动），下面的面板仍然够得着。

> 涨停池/炸板池仍用原 `nth-child` 规则（本轮未动，避免扩大改动面）。

### P4 脚注去 Markdown

龙虎榜页与涨停板页的 `**…**` 全部改成 `<b>…</b>`；把 `code` 样式的英文/路径也改成 `<code>`。
判据是**两页都不得出现 `**`**（`test_lhb` §10b⑤，附负向用例）。

### P5 详情抽屉

新增 `public/js/lhb_detail.js`（从 `lhb_app.js` 拆出，后者受 lint 文件长度硬上限约束）：

- 点行或 **Enter/Space** 打开；`Esc` / 遮罩 / `×` 关闭；关闭后焦点归还；
- 正文：当日行情（收盘/换手/成交额/流通市值）· 龙虎榜（净买/买入/卖出/榜内成交/净买占比）·
  机构席位（净买/买卖席位，缺数据时明说"不表示没有机构买入"）· 同日涨停（连板/首封/封单/封板/次日概率）·
  **完整**上榜原因（不截断）· 所属产业链；
- 榜单与涨停池不同日时明说「不做交叉标记」。

### P6 五枚互斥筛选 + 缺值排序修正

`全部 / 净买 / 净卖 / 机构净买 / 机构净卖`（单一互斥，再点一次回「全部」）。
筛「净卖/机构净卖」时排序自动拨到对应方向；`sortRows` 改为**缺失值永远排最后**（无论升降序），
避免「机构净卖」升序时把 `orgNet=null`（没有机构数据）顶到最前面。

### P7 主题键统一

读 `dsh_theme` 优先，旧键 `dsh_lhb_theme` 只做**一次性迁移读取**、迁移后**删除旧键**（不留两份状态）；写回 `dsh_theme`。
实测（真浏览器 E2E，2026-11-07）：只留旧键进 /lhb ⇒ `data-theme=light`、`dsh_theme=light`、`dsh_lhb_theme=null`；
再切一次 ⇒ `dsh_theme=dark`；随后打开 `/storage_dashboard.html` 与 `/us` 都是 `data-theme=light`（同一个键跨页生效）。
**同日再收一步**：主题读/写/迁移抽成 `public/js/theme_core.js`（`Theme.read/apply/set/toggle`，六页在各自脚本前加载），
五个页面脚本里**不再出现** `dsh_theme` 字面量（`test_lhb` ⑥ 扫五个文件守住）；`test_auth` 15b 守住登录页调色板同源。
实测 `--theme=light`：`data-theme="light"`、`bg rgb(245,247,250)`、`--up #c9302c`。

## 三、不做什么（防止把优化做成加功能）

- **不做营业部席位明细**：上游聚合接口 `RPT_DAILYBILLBOARD_DETAILSNEW` 只给逐股净买 + 机构净买；
  要席位得另接 `RPT_BILLBOARD_DAILYDETAILSBUY/SELL`（新数据源、新缓存、新失败面），不在本轮。
- **不做打分/预测**：不引入「龙头分 = 权重×…」；页面只显示已发生的净买与机构口径。
- **不改龙虎榜净买口径**：净买 = 买入 − 卖出（含游资/其他席位）；机构净买单列，二者不可混说。
- **不手改 `data/`**：近 5 日序列只**读**既有逐日存档。

## 四、验收命令与实测

```bash
node test/test_lhb.js                       # 162 项（改前 148）
node test/page_probe.js --page=lhb           # 桌面 1920：63 行 / console error 0 / ✓
node test/page_probe.js --page=lhb --mobile  # 手机 390：docW 390 / 无横滚 / ✓
node test/page_probe.js --page=limitup       # 涨停板页未被共享脚本改坏 / ✓
node test/test_dashboard.js                  # 550 项 / ✓
node tools/pack_deploy.js --check            # 前端引用/白名单/后端依赖/隐私排除 四项一致 / ✓
node scripts/lint.js                         # 6 条（含文件长度 780/231、内联 0、约束门）
npm run check                                # 全门（见 roadmap 本轮小节）
```

页面实读（服务重启后，2026-11-07 03:35）：

- KPI：`63 / −8.56 / 29 / 34 / −2.41 / 32`；
- 龙虎榜表：桌面 10 列、手机 3 列（`342 = 342`）；点 601595 上海电影 → 抽屉含
  「主板 · 影视院线 · +10.00%」「净买 +1.19 亿 / 买入 2.42 / 卖出 1.23 / 榜内 3.65 / 占比 +32.6%」
  「机构 +0.70 亿 / 1 席」「1 板 · 首封 10:27 · 封单 0.55 亿 · 换手板」「上榜原因全文」；
- 浅色：`data-theme="light"`、`bg rgb(245,247,250)`。

截图（本机，供对照）：`archive/dev-out/lhb-before-desktop.png` · `lhb-after-desktop.png` ·
`lhb-after-mobile2.png` · `lhb-after-drawer.png` · `lhb-after-light.png`。

## 五、补充（2026-11-07）：营业部席位明细

### 数据源与口径

`/api/lhb` 的逐股聚合接口只给 `net` / `orgNet`，**没有营业部**。席位是另外两份报表
（`src/fetch/lhb_seats.js`，唯一取数实现）：

| 报表 | 用途 | 关键字段 |
|---|---|---|
| `RPT_BILLBOARD_DAILYDETAILSBUY` | 买入 Top5 | `OPERATEDEPT_NAME` / `OPERATEDEPT_CODE` / `BUY` / `SELL` / `NET` / `EXPLANATION` / `TRADE_ID` |
| `RPT_BILLBOARD_DAILYDETAILSSELL` | 卖出 Top5 | 同上 |

**多原因不能相加**：同一只票可能因多条原因上榜（实测 002086 有 3 条 ⇒ 买/卖各 15 行）。
不同原因下的金额会重复覆盖（连续三日 vs 单日），所以按 `TRADE_ID` 分组、由页面选一条看；
同组同席位重复出现时**取该侧更大的那条**（不求和）。缺字段保持 `null`；空结果 `empty:true`，
取数失败 `ok:false`，两者页面分开说。

**游资/量化标签**：接口本身没有标签。页面用一份**冻结的公开复盘名单快照**
`src/shared/youzi_seats.js`（2026-06-24，191 个营业部全名；来源
[quantskills/skill-b7-lhb-monitor](https://github.com/quantskills/skill-b7-lhb-monitor) 的
`seat-label-collection-2026-06-24`，GPL-3.0-only）做**全名精确匹配**：

- 只收名单里置信度 A-高 / B-中 的记录；名称去空白 +「券商法定名 + 城市 + 具体网点」的城市前缀归一化
  （如「…上海长宁区江苏路…」=「…长宁区江苏路…」），但「…上海分公司 / …深圳分公司」保留城市，避免撞名；
- **游资类显示名号**（如「章盟主」「炒股养家」），没有名号时显示「游资」；量化类显示「量化」；
  tooltip 写明「公开名单：游资 · 章盟主（2026-06-24）；仅标签，不指认」；
- 未命中一律不标（不猜）；同一席位多标签时并列显示（示例：国泰海通长宁区江苏路 = 章盟主 + 量化）。

### 名单更新（唯一入口）

名单**不要手改**，用 `tools/youzi_seats_update.js` 整份替换：

```bash
# 1) 先 dry-run 看 diff（默认不写文件）
node tools/youzi_seats_update.js --from=名单.csv
# 2) 确认后写入（原子替换，自动生成模块头/version/source）
node tools/youzi_seats_update.js --from=名单.csv --version=2026-11-07 --source="来源说明" --apply
# 3) 复核当前名单
node tools/youzi_seats_update.js --check
# 也可走 npm script
npm run youzi:update -- --check
```

- CSV 表头至少含：`营业部全称` / `游资标签` / `标签类型` / `置信度`；也接受
  `{"seats":{"营业部全名":{"cats":["youzi"],"alias":"章盟主"}}}` 形式的 JSON；
- 只收 A-高 / B-中；`策略/量化集群` → 量化，其余 → 游资；游资别名取置信度最高的一条；
- 输出 `新增 / 删除 / 变更` 三档计数；`--apply` 用 `.tmp + rename` 原子写，失败不会留下半个模块；
- 写完后重启服务进程（`youzi_seats.js` 是服务端 `require` 的模块），旧进程不会自动重载。
- **2026-12-03 复核上游（结论：无需更新）**：`chore/pandadata-1.0.6`（`7f8cad2`，2026-11-05）与
  `main`（`21b47bb`，2026-09-07）里的 `youzi-seat-label-collection-2026-06-24.csv` 是**同一个 blob**
  （`673dee52`），`seat_yyb_map.json` 也是同一个（`d6986940`）；该分支的差异只有 Pandadata 1.0.6 兼容元数据
  （`requirements.txt` / `skill.yml` / `references/pandadata-compatibility.*`），**名单一个字没变**。
  拿该 CSV 跑 `--from=<csv> --include-c` 实测 **新增 0 / 删除 0 / 标签变更 0 / 置信度变更 0**
  （317 个营业部 = A/B 191 + C-only 126，与本地 `v2026-11-30` 逐条相同）⇒ **没有 `--apply`**
  （只改 version/source 属伪更新）。复现：`node tools/youzi_seats_update.js --from=<csv> --include-c`。

### API

`GET /api/lhb/seats?day=YYYY-MM-DD&code=6位`
（`src/server/lhb_api.js` 的 `handleSeats`；server.js 只做 GET 闸门与转发）：

- 坏参数 ⇒ **400**（不去打上游）；POST ⇒ **405**；两路取数都失败 ⇒ **502**；单侧失败 ⇒ 200 + `partial:true`；
- 10 分钟内存缓存（空结果 60 秒）+ 同 key 单飞；每次打开抽屉最多 2 个上游请求；
- 返回 `{ok,day,code,groups:[{tradeId,reason,buy:[],sell:[],buySum,sellSum}],empty,partial,errors}`。

### 页面

详情抽屉新增「买卖席位」：买入 Top5 / 卖出 Top5 两张表（营业部 / 金额(亿) / 净额(亿)）；
多原因时出现「上榜原因」下拉（`#dSeatReason`），选项带每条原因的买/卖行数。
实测 2026-11-06：

- **601595 上海电影**（1 条原因）：买 5 行——开源证券西安西大街 **0.77 亿**、机构专用 **0.70 亿**、
  国泰海通长宁江苏路 0.51 亿、华福江苏 0.23 亿、华鑫上海徐汇瑞平路 0.21 亿；
  卖 5 行——沪股通专用 **0.37 亿**、中信北京北三环中路 0.28 亿、国泰海通总部 0.27 亿、中信上海分公司 0.18 亿、摩根大通上海银城中路 0.14 亿。
  标签实测：开源西安西大街 = **量化**；国泰海通长宁江苏路 = **游资 + 量化**；国泰海通总部 / 中信上海分公司 / 摩根大通 = 量化；
  机构专用、沪股通专用、中信北京北三环中路 → 未命中（不标）。
- **002086 东方海洋**（3 条原因）：下拉 3 项（连续三日 / 日涨幅 7% / 日换手 20%），每项 5 买 + 5 卖；
  第一组买一深股通 1.53 亿、卖一国泰海通长宁江苏路 1.52 亿。

> 席位按需取、**不写进 `data/lhb/` 逐日存档**（63 只 × 2 份报表会把逐日档撑大，且席位发布后不再变）。

## 六、补充（2026-11-07）：手机分页（替代 70vh 内滚动）

手机端 63 行 × 4 行/条的卡片式行，如果把 63 行塞进 `70vh` 的嵌套滚动区，首屏只看得到
约 8 行、还要在表格里再滚一次。本轮改成 **10 行/页**的分页：

- 表不再设 `max-height`（`#lhbTblWrap{max-height:none}`）；表下方是「‹ 上一页 / 共 63 只 · 第 N / 7 页 / 下一页 ›」；
- 页码由 `LhbDetail.pageWindow(total,page,size)` 夹取（99 ⇒ 7、-3 ⇒ 1；空表 = 1 页，不出现 1/0）；
- 搜索、方向/机构筛选、点表头排序都会回到第 1 页；手机↔桌面 resize 防抖重画；
- **桌面不分页**：仍一次显示全部 63 行（440px 表内滚动，与改前一致）；分页条在桌面 `hidden`；
- 实测 390px：第 1 页 10 行（首行 002696）、第 2 页 10 行（首行 000635）、第 7 页 **3 行**（首行 002343，下一页禁用）；
  表宽 `342 = 342`，页面 `docW 390 = innerWidth`，无横向滚动；桌面仍 `63` 行。

**判据**：`node test/test_lhb_pager.js` **13 项**（`pageWindow`/`sliceRows` 在 vm 里加载真实模块 + 页面契约 + 负向：
把 `max-height:none` 改回 70vh 必须判负）· `node test/page_probe.js --page=lhb --mobile` ✓ · `npm run check` 见下。

## 七、补充（2026-11-07）：桌面列显隐 / 列宽拖拽 / 列顺序重排（⚙ 列）

桌面 10 列（代码/名称/净买/买入/卖出/榜内成交/涨跌幅/换手/机构净买/上榜原因）此前没有显隐配置。
本轮加工具栏「⚙ 列」弹层：

- **名称固定显示**（不可关）；其余 9 列各一个复选框；
- 隐藏键存 `localStorage["dsh_lhb_cols"]`（如 `["buy","sell"]`），刷新后保持；「重置」清空回全显示；
- 点弹层外部 / Esc 关闭；`aria-expanded` 同步；
- 实现按 `th[data-k]` + `td[data-k]` 精确设置 `display:none`，**手机上清掉 inline**（窄屏仍由 CSS 固定 3 列，
  「⚙ 列」按钮在 ≤700px 隐藏）；
- 只接受当前 COLS 里真实存在的键；`name` 与未知键在读取/存盘时都被剔除（坏 localStorage 退回全显示）。

**列宽 / 列顺序（同一份布局存储）**：

- 表头右侧边缘拖宽（百分比，3–60%，窗口缩放时比例保持）；表头左侧 `⋮` 拖顺序；
- 布局存 `localStorage["dsh_lhb_layout"] = {order:[key…], widths:{key:pct}}`；「重置」同时恢复默认顺序、宽度与全显示；
- 只接受真实列键、去重、缺失列按默认顺序补齐；`table-layout:fixed` 只在有自定义宽度时启用；
- 手柄在 ≤700px 隐藏（手机固定 3 列 + 10 行/页分页）。

实测（1440 桌面，CDP）：打开弹层 9 个复选框全勾；取消「买入(亿)」⇒ `th/td display:none`、存盘 `["buy"]`；
**刷新后仍隐藏**、复选框未勾；点「重置」⇒ `display:table-cell`、存盘 `[]`。拖 `code` 到 `buy` 后表头顺序变为
`name,net,buy,code,…` 且存盘 `order` 同步；拖 `buy` 右边缘 +80px ⇒ 宽度 **177px / 12.8%** 并存盘；
重置后表头回默认顺序、`widths:{}`。手机 390px 无「⚙ 列」按钮、无拖拽手柄。

**判据**：`node test/test_lhb_cols.js` **18 项**（`normCols/loadCols/saveCols/normOrder/normWidths/orderCols`
在 vm + localStorage 桩 + 页面契约 + 负向）；`node test/page_probe.js --page=lhb --mobile` ✓；`npm run check` 见下。



### 判据

```bash
node test/test_lhb_seats.js                 # 17 项（解析/分组/去重/游资标签与名号/400/405/页面契约/负向）
node test/test_youzi_update.js               # 8 项（CSV→名单 / 生成模块可加载 / diff / 当前名单自检）
node test/test_lhb_cols.js                   # 18 项（显隐/列宽/列顺序纯函数 + 手柄契约 + 负向）
node test/test_lhb.js                       # 163 项
node test/page_probe.js --page=lhb           # 桌面 ✓ · console error 0
node test/page_probe.js --page=lhb --mobile  # 手机 ✓
node tools/class_audit.js                    # exit 0（新 class 都有规则）
npm run check                                # 见 roadmap 本轮补记
```

## 八、2026-11-13：信息架构 / UI / 多日痕迹

> 用户点名「对龙虎榜的功能进行优化和完善：从信息架构、UI 设计、功能实用性角度出发」。本轮**不改口径、不改数据源**，
> 只把「今天能用的」和「研究证据」分开，并补上页面完全没有的**多日维度**。执行记录见 `docs/roadmap.md` §七百二十九。

### 8.1 先观测（真浏览器 1920×1080 / 390×844，数据 2026-11-12，59 只上榜）

| # | 问题 | 实测证据 |
|---|---|---|
| P1 | 交叉面板把「今天能用的读数」和「研究状态」混在一起 | 7 张卡里 **4 张**是 H6/H7、intent 覆盖、H10；可操作读数只有 3 张 |
| P2 | 页面最重要的复合面板在首屏之外 | 「龙虎榜 × 涨停板」section top **1053** > 1080 视口底部 |
| P3 | 工具栏 8 个控件平铺、无分组、无「清空」 | 搜索 + 5 枚互斥筛选 + 2 枚交叉 + 列/刷新/主题；清一个状态要点好几次 |
| P4 | 只有"今天"一维 | `data/lhb/` 已积累 **19 个交易日**同日榜单（591 个代码、128 个 ≥3 次）；今日累计机构第一 5.54 亿，而窗口累计第一 **9.54 亿的宇树科技今日不在榜** —— 页面完全看不见 |

### 8.2 方案与执行

- **服务端 `src/server/lhb_hist.js`（新增，唯一统计实现）**
  - 读 `<数据根>/lhb/YYYYMMDD.json`，只认 `lhb.day === 文件日` 的**同日**榜单（滞后榜单不入统计）；
  - `histOf(entries,{day,codes,cal})` 纯函数：`n / net / org / orgN / first / last / streak / gap`，
    另有窗口 `topOrg`（累计机构 Top 12）与 `topN`（上榜次数 Top 12），带 `onToday` 标记；
  - **缺失不补 0**（全缺保持 null）、**缺档只给「≥N」**（`gap:true`）、坏档 `bad` 如实回报；
  - 窗口终点 = **页面显示的榜单日**（不是"今天"）；当日未归档时用实时行当最后一天（同源、不重复计数）；
  - 存档解析结果按「目录 + 文件数 + 最新日 + mtime」缓存 10 分钟；
  - `lhb_api.js` 只加一行：`require("./lhb_hist.js").apply(payload)`。
- **前端 `public/js/lhb_ops.js`（新增）**：📆 多日面板（今日上榜股 × 窗口痕迹 + 累计机构 Top12）、KPI 点击=点对应芯片、
  「清空筛选」、复制 TSV / 导出 CSV、抽屉里的「多日上榜」块。**不重算口径**，只消费 `lhb.hist`。
- **`public/js/table_export.js`（新增，导出/复制唯一实现）**：从 `limitup_ui.js` 抽出（两页共用），
  `limitup_ui` 改薄委托；`cellText` 顺带摘掉手机端行内副本（`.mob-*`），导出不重复。
- **`public/lhb.html`（重排）**：5 锚点；工具栏四组（筛选 · 交叉 · 视图 · 系统）；交叉面板只留可操作卡；
  研究证据搬到页尾 `details.evi`；KPI 4 张可点（`data-kpi` + `role=button` + `tabindex`）。
- **`public/js/lhb_app.js`（净 0 行）**：在 896 行棘轮上限下，用三处**原位替换**接线（`LhbOps.render/mount/onDrawer`），
  并在注释里写明"为什么放 renderAll 顶部"（失败分支会提前 return）。

### 8.3 实测（改前 → 改后）

| 读数 | 改前 | 改后 |
|---|---|---|
| 交叉面板卡片 | 7 | **4**（3 可操作 + 原因芯片） |
| 交叉区 top（1920×1080） | 1053（首屏外） | **810**（首屏内） |
| 多日面板 | 无 | 59 行 + Top 12（窗口 19 天 / 2026-10-19 ~ 11-12） |
| 手机工具栏高 | 145px | **158px**（只在本页放开组内联换行） |
| 手机横滚 | 无（346=346） | 无（`docW 390 = scrollW`；多日表 4 列，346=346） |
| 控制台 error | 0 | 0 |

### 8.4 判据

```bash
node test/test_lhb_ops.js                    # 51 项（histOf / apply / 纯函数 / 假 DOM 交互 / 页面契约 / 负向）
node test/test_lhb.js                        # 170 项（不增不减）
node test/test_limitup_ui.js                 # 44 项（委托 table_export 后仍全绿）
node test/test_lhb_cols.js test_lhb_pager.js test_lhb_seats.js test_lhb_prob_v2.js
node test/test_dashboard.js                  # 601 项
node test/page_probe.js --page=lhb           # 1920 ✓ · console error 0
node test/page_probe.js --page=lhb --mobile  # 390 ✓ · 无横滚
node tools/class_audit.js && npm run lint && node tools/pack_deploy.js --check && npm run check
```

## 游资名单的「免费更新」两条通道（2026-12-03）

背景：游资身份**没有免费接口字段**（ashareapi 的 `lhb-seats.is_youzi` 是机构版 ¥199/月）。所以分两条：

### 通道 A：换一份公开名单（半自动，需要你在有网的机器上取文件）
上游是公开项目 `quantskills/skill-b7-lhb-monitor`（GPL-3.0，README 见 `archive/dev-out/_youzi_readme.md`）；
**本机访问 GitHub 会失败**（实测 `fetch failed`），所以由人下载、机器校验：
```bash
# 1) 下载上游 seat_yyb_map.json（或它导出的 CSV）到本地任意目录
# 2) 转成更新器要的 CSV（表头固定：营业部全称/游资标签/标签类型/置信度）
node tools/youzi_seats_import.js --from=seat_yyb_map.json --out=data/youzi/incoming/seats.csv
# 3) 先看 diff（不写盘）
node tools/youzi_seats_update.js --from=data/youzi/incoming/seats.csv
# 4) 确认后写入（会同时写 A/B 主文件与 C 层文件，原子替换）
node tools/youzi_seats_update.js --from=data/youzi/incoming/seats.csv --version=2026-12-03 --apply
# 5) 自检 + 重启服务（名单是 STATIC_OK 模块，进程内 require，不重启不生效）
node tools/youzi_seats_update.js --check
```
口径：只收 A-高/B-中（C 只补 A/B 未覆盖的席位）；量化类与 C 层**永不取名号**；名称全等匹配，不做模糊。

### 通道 B：自有席位档挖「高频活跃」（全自动、零外部依赖）
我们自己的 `data/lhb/seats/*.json`（每个交易日一份，含营业部/买卖/净额/个股）就是免费样本：
```bash
node src/server/youzi_active.js --json            # 看候选（默认：近 20 天 · 上榜≥5 天 · 净买≥1亿）
node src/server/youzi_active.js --write           # 落档 data/youzi/active_YYYYMMDD.json
node src/server/youzi_active.js --days=10 --min-days=3 --min-net=5e7 --list   # 换窗口看更宽的候选
```
- 自动刷新：`/api/lhb` 命中当日定版数据时会顺手 `ensureFresh`（一天一次；失败不影响响应）；
- 标签口径：`cats:["active"] · conf:"C" · tag:"高频活跃"` —— **只证明"反复大额上榜"，不指认游资**，
  页面放在**低置信区**（不进 A/B 排序）；
- 剔除项（实测会霸榜）：`股通专用 / 机构专用 / 总部 / 分公司 / 中小投资者 / 证券自营 / 资产管理`。
