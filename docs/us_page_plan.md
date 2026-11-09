# 隔夜美股独立页（/us）设计方案（2026-11-06）

> 目标：把主看板顶部的「🇺🇸 隔夜美股雷达」从**一行 strip + 弹窗**升级为**独立页面**，用一张屏回答：
> 隔夜美股整体什么状态、哪些分组在动、哪些 A 股产业链受影响、哪些预警触发。
> **只做展示与联动，不产生买卖建议，不把美股涨跌当 A 股预测。**

## 1. 现状与可复用资产

| 资产 | 位置 | 说明 |
|---|---|---|
| 美股观察池/分组/映射/预警 | `data/us_data.js` | `US_DEFAULT` **148 条**（11 组，含医药 4 个子层）· `US_MAP` **132 只美股**→A 股（strength 1/2）· `US_ALERT_DEFAULT` 5 条 |
| 映射唯一读取 | `src/core/us_map.js` | 用 vm 取顶层 const（不能 `require`，会拿不到） |
| 隔夜因子 | `src/core/us_overnight.js` | strength=1 的 T-1 因子；已有 IC/留出研究；**本页只展示映射，不复用因子分数** |
| 行情抓取 | 现有主看板浏览器直连腾讯 + 东财兜底；服务端 `src/fetch/us_fetch.js`（新浪，MAX 60） | 新页需要 148 条 + 市值 ⇒ 新建服务端 `us_quotes.js` |
| 5 日收盘 | `/api/uskline`（新浪，10 分钟缓存） | 只给**指数**画 sparkline，避免 148 个请求 |
| 汇率 | `/api/fx` | USD/CNH、USD/CNY |
| 现有 UI | `dashboard_app.js` `renderUS` / `openUSMap` / `jumpUS` | 交互参考，不直接复用（避免把 1770 行主脚本拖进新页） |

## 2. 页面信息架构（一屏顺序）

1. **Header**：标题「🇺🇸 隔夜美股」· 返回主看板 · 美东时段（盘前/盘中/盘后/休市）· 最后更新时间 · 手动刷新。
2. **状态条**：道指/纳指/标普500/纳指100 四个指数大卡（价格、涨跌幅、sparkline）；旁边 USD/CNH、USD/CNY。
3. **风险/预警**：`US_ALERT_DEFAULT` 命中阈值的条；点击跳到对应 A 股；不命中显示“无触发”。
4. **数据质量**：`n/148`、缺失、suspect（涨跌幅反算差 >0.15pp）、EM 兜底数、缓存年龄；
   任何缺失**不补 0**，组均值只对有效样本计算并标 `n`。
5. **分组**：11 组卡片（指数已在顶部，正文显示 10 组）；每组：市值加权均值（无市值退等权，明确标 `weight`）、上涨/下跌家数、成员（名称/代码/标签/价/涨跌/市值）。
   - 医药按 `US_SUB` 分 4 段（情绪/BD/中概 ADR/国际生科）。
   - 排序：组内按涨跌幅（默认跌幅优先，可切换）；组间按均值。
6. **筛选/搜索**：全部 / 仅上涨 / 仅下跌 / 自选（localStorage 可选，首版不做编辑）· 名称/代码/tag 搜索。
7. **详情抽屉**：点任一美股 → 名称、价格/涨跌、所属组、`US_MAP` 的 A 股清单（代码/关系/强度 1高2中），
   每条链到 `storage_dashboard.html?preset=<p>&q=<code>`；无映射 → 明确“无 A 股直接对标（情绪锚）”。
8. **Footer**：来源（腾讯/东财/新浪/汇率）· 口径（美股 T-1 收盘；盘中会变）· 不是投资建议。
9. **响应式**：≥1100 桌面 4 列；700–1100 2 列；<700 单列，指数横滑，抽屉全屏。

## 3. 服务端 API `/api/us`

```json
{
  "ok": true,
  "asOf": "2026-11-06T15:12:00.000Z",
  "session": {"status":"regular|pre|after|closed","label":"美股盘中","et":"2026-11-06 10:12"},
  "groups": [
    {"g":"aihw","icon":"🖥️","l":"AI硬件","n":34,"ok":33,"missing":1,
     "avg":1.24,"weight":"mcap","up":20,"dn":12,
     "items":[{"c":"usNVDA","l":"英伟达","tag":"GPU","price":... ,"pct":... ,"mcap":... ,"suspect":false,"source":"tencent"}]}
  ],
  "indices": {...同 group idx...},
  "alerts": [{"c":"usNVDA","l":"英伟达","th":-8,"pct":-9.1,"triggered":true,"link":"...","jump":"..."}],
  "links": {"usNVDA":{"p":"ai","items":[["601138","AI服务器代工",1], ...]}},
  "quality": {"n":148,"ok":145,"missing":3,"suspect":1,"em":2,"sources":["tencent","em"],"cacheAgeMs":...},
  "error": null
}
```

- 抓取：`src/fetch/us_quotes.js` 腾讯批量（GBK，`f[3]/[31]/[32]/[30]/[45]`）→ 东财 `push2` 兜底（`105.USSKHY` 等）；
  `fetchText` 可注入；30s 缓存；单批失败只影响缺的标的。
- 纯函数 `build(quotes, meta, opts)`：组均值、预警、quality、links；**可离线测试**。
- 路由：`/api/us`（GET，登录后；`?fresh=1` 绕缓存）。
- 页面：`/us` → `/us.html`（与 `/lhb` 同一模式）；auth 守卫同其它页面。

## 4. 前端文件

| 文件 | 作用 |
|---|---|
| `public/us.html` | 页面骨架（无内联脚本/样式；`<script src="/us_app.js">` + `<link href="/us.css">`） |
| `public/js/us_app.js` | 拉 `/api/us`、`/api/fx`、`/api/uskline`（仅 4 指数）；渲染/筛选/抽屉/刷新 |
| `public/css/us.css` | 页面样式（响应式；复用主看板 CSS 变量则复制最小集，不加载 245KB dashboard.css） |
| `src/fetch/us_quotes.js` | 腾讯 + 东财报价（唯一实现，可注入测试） |
| `src/server/us_api.js` | payload 组装 + HTTP handler |
| `src/core/us_map.js` | **扩展**返回值：除 US_MAP/US_DEFAULT 外，返回 US_GROUPS/US_SUB/US_ALERT_DEFAULT/US_SELF_ANCHOR |

**不复制**：主看板的 `renderUS`/US 弹窗逻辑不搬；新页自包含，避免两套渲染代码互相漂移。
**注册**：`STATIC_ALLOW` / `sw.js SHELL` / `pack_deploy FRONTEND` / 页面 `<script>`；CSS 同步三处（server/pack/sw）。
**主看板**：strip 右侧加「独立页 →」链接；保留原 strip（不破坏老入口），后续可再瘦身。

## 5. 交互与口径

- **不预测**：页面只写“隔夜涨跌/映射关系”；不出现“明天会涨/概率”。
- 映射 strength=1 标「高」、2 标「中」；**不是因果**，只是人工产业链映射。
- 缺失：`pct=null` 不画红绿、不参与均值；组均值显示 `n`。
- suspect：报价的“上游涨跌幅”与“现价/昨收反算”差 >0.15pp；页面标黄并排除出组均值（宁可不给）。
- 交易时段：美东时区计算，周一到周五 09:30–16:00 为 regular；节假日没有日历，页面写“未判节假日”。
- 缓存：30s；手动刷新 `?fresh=1`；页面 60s 轮询，隐藏标签页暂停。
- 汇率是独立 `/api/fx`，与美股行情分开失败、分开显示。

## 6. 验收（必须先写测试再实现）

1. `test/test_lhb.js` ⑭–⑰（零网络，已有套件不新增基线）：
   - `build`：合成 quotes → 组均值（mcap/等权）、缺失不补 0、suspect 排除、预警触发、links 完整、quality 计数；
   - `parseTencent` / `parseEM`：固定响应 → 价格/涨跌/市值/时间；坏行不产生假数据；
   - 静态：`us.html` 有 `usIndices/usGroups/usAlerts/usDrawer/usQuality` 等挂载点、无内联 `on*`；`server.js` 有 `/us` 与 `/api/us`；`STATIC_ALLOW`/`pack_deploy`/`sw` 三处登记；
   - 不联网。
2. `node test/test_lhb.js`、`node test/test_dashboard.js`、`node test/test_us_data.js`、`node test/page_probe.js --page=us`。
3. `npm run check`、`node tools/pack_deploy.js --check`。
4. 真实服务：`curl /api/us`（登录后）返回 200 且 `ok:true`；页面 0 console error；桌面/手机无横向溢出。

## 7. 风险与回滚

- 上游腾讯/东财限频或格式变化：`us_quotes` 单批失败只标缺失，页面显示 `n/148`，不静默补数；必要时回退到旧 strip。
- 新页不影响主看板逻辑（只加链接 + 深链参数）；回滚 = 删除 `/us` 路由与前端三件，主看板无需改。
- 不新增“自动交易/推送”；不加 `--allow-*` 开关。
- 定价/涨跌幅可能延迟：显示报价时间与缓存年龄，不写“实时”。

## 8. v2（2026-11-09）：以评估 A 股为目的重新分类 + 市值/排序 + 名称修复

> 用户点名六项：①补市值/加排序 ②评估池子代表性 ③增强与 A 股关联 ④修 A 股名称缺失 ⑤以评估 A 股为目的重设分类 ⑥全面测试。
> 实测基线：`US_DEFAULT` 148 行/**147 唯一**（usNVDA 重复）、10 组、`US_MAP` 132 只/357 条、链覆盖 **19/37**、
> top50 命中 **24/50**、mcap 135/147、`/us` 抽屉**没有 A 股名称**、排序只有 4 项且市值只显示“占比”。

- **主视图改为 A 股产业链评估表**：37 条链 ×（隔夜均值 / 涨跌家数 / 美股锚 / A 股覆盖 / 领涨领跌），点行展开美股成员与
  该链 A 股名称/代码/理由/强度；`US_GROUPS` 的美股行业分组保留为第二视图（v3 起 **26 组**：AI硬件拆芯片/代工/设备/EDA/光互联/服务器/量子，AI软件与网络安全分开；医药四层不变）。
- **链归属显式化**：`US_MAP.p` = 主链；条目可选第 4 位 `[code, why, strength, preset]` 表示该代码所属链（修复
  AMD→storage、GLW→telecom、TSLA→auto、ISRG→drug 等 16 条错链跳转）。
- **新增 45 只美股锚 + 映射全部 strength=2**（不改 `usONR` 因子；strength=1 的 171 条/83 个 A 股代码由
  `test/test_us_pool.js` 冻结）：链覆盖 19→**35/37**（缺口 diamond/fusion 无纯美股对标，写原因、不显示 0.00%）；
  top50 命中 24→**37/50**（覆盖 top50 市值 87.3%）；`US_MAP` 132→**177 只/460 条**；A 股唯一代码 144→**219**。
- **市值**：腾讯 `f[45]`（亿美元）→ 行内绝对值（≥1 万亿显示“万亿”），组/链给 `mcapSum`；无市值（指数/ETF/OTC）显示
  `—`，**不计入市值加权均值**但在 `n/up/dn` 里计数，页面明示 `weightedN/exNoMcap`（修“ETF 以 0 权重拉低均值”）。
- **排序**：`us_core.js` 唯一实现（pct± / mcap± / A股映射数 / 强关联数 / 名称；null 双向沉底、稳定排序、表头点击切换）。
- **A 股名称**：服务端从 `presets.js` 解析（`presets_map.js` 叶子模块，mtime 缓存），`links[].items` 发
  `{code,name,why,strength,preset,chains}`；名称缺失 0（测试 0 容忍）。
- **接口**：`us_api.js` 只留 handler；`us_build.js`（payload/统计/去重）+ `us_links.js`（名称/错链防御）+ `us_chains.js`
  （链聚合）可离线单测；`/api/us` 增 `counts/quality.mcapN/nameMissing/chains/gaps`。
- **判据**：`node test/test_us_pool.js`（31 项，含 4 条负向）· `test_us_data` 37 项 · `test_lhb` 170 项 ·
  `test_dashboard` 565 项 · `npm run check` · `node test/page_probe.js --page=us` / `--mobile` ·
  `node tools/us_pool_audit.js --live --write` → `docs/us_pool_audit.md`。

## 9. v3（2026-11-09）：名称完整展示 + 精准分类 + AI软件/网安拆分

> 用户点名：①美股名称内容展示不全 ②分类要精准且有代表性 ③AI软件和网络安全分开。

- **名称截断根因（实测）**：行业卡 5 列（名称/涨跌/价格/市值/占比）时名称列只有 **61px**，1920 宽下 **186/196**
  行 `scrollWidth > clientWidth`。修法：行业卡改 **4 列**（名称/涨跌/市值/占比），价格移入 `title` 与抽屉；
  名称/标签两行、CSS `white-space:normal`（不再 ellipsis）。修后 1920 与 390 宽 **0 条截断**。
- **全称化**：`AMD→超威半导体（AMD）`、`Meta→Meta Platforms`、`ARM→Arm Holdings`、`KLA（科磊）`、
  `Arista Networks`、`Palo Alto Networks`、`Check Point Software`、`CrowdStrike Holdings`、`CyberArk Software`、
  `Tenable Holdings`、`Palantir Technologies`、`戴尔科技` 等。
- **分类精准化**：旧 `aihw`（35 只混装）拆成 `ai_chip` 4 / `foundry` 2 / `semi` 6 / `eda` 3 / `optical` 8 /
  `ai_server` 12 / `quantum` 3；`aisw` 拆成 `ai_sw` 22 / `security` 11；`cons` 补 GRMN/LOGI 到 3 只。
  `US_GROUPS` 26 个正文组，每组 ≥2 只；`US_DEFAULT` 196 行 / 196 唯一；`US_MAP` 179 只 / 486 条；
  strength=1 仍 **171 条 / 83 个 A 股代码**（新增全 strength=2；`300017` 只加 `[4]="ai"` 不改强度）。
- **网安**：11 只从 AI软件拆出；11 个节点 `p:"security"`，补 `300454/688561` 两条 strength=2 映射；
  `security` 链 A 股覆盖 2→4。
- **判据**：`test_us_pool` **32 项**（新增 ⑥e 名称列静态守卫）· `test_us_data` 37 项 · `test_lhb` 170 项 ·
  `test_dashboard` 565 项 · `npm run check` · `/api/us` rows 196 / groups 26 / security 11 / ai_sw 22 / cons 3 / quantum 3 ·
  页面 probe 名称截断 0（1920/390）。
