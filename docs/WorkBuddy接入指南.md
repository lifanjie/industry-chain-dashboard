# WorkBuddy 接入指南 —— 产业链每日监控看板数据查询

> 本文档告诉 WorkBuddy（或任何 AI 股票分析工具）**怎么查、查什么、以及哪些红线不能踩**。
> 看板把 A 股 35 条产业链 / 1035 只标的的「记分卡分 + 因子 + 筹码 + 资金流 + 信号 + 标记 + 消息面」
> 全部暴露成自描述 JSON。**同一份实现**：HTTP 接口与离线单文件内容逐字一致（都来自 `src/server/ai_api.js`）。

---

## 0. 两种接入方式，选一条

| 方式 | 命令 / 路径 | 适用 |
|---|---|---|
| **离线单文件** | `node src/server/ai_export.js` → `data/ai_bundle.json` | **推荐给 WorkBuddy**：不起服务、不需登录，直接读文件 |
| **HTTP 接口** | `GET /api/ai/*`（本机 8008） | WorkBuddy 能发 HTTP；需登录 Cookie（或单机 `AUTH_OFF=1`） |

```bash
# 离线（每次数据更新后重跑，刷新 data/ai_bundle.json）
node src/server/ai_export.js            # ≈3.7MB，含全池 1034 只 × 35 列
node src/server/ai_export.js --no-bulk --compact   # ≈100KB，不带全池表
node src/server/ai_export.js --digest telecom      # 打印某条链的 Markdown 摘要

# HTTP（先登录拿会话）
curl -c jar.txt -H 'Content-Type: application/json' \
     -d '{"name":"admin","pass":"<口令>"}' http://127.0.0.1:8008/api/auth/login
curl -b jar.txt http://127.0.0.1:8008/api/ai/bulk
```

---

## 1. 端点一览

| 端点 | 给 WorkBuddy 什么 |
|---|---|
| `GET /api/ai` | 索引：能取什么、口径与纪律（一进门先看这个） |
| `GET /api/ai/formula` | 记分卡公式（从 CFG 现算）：5 组件权重/锚点/分档 + 门槛 + 变体 + 退出规则 + 禁用清单 |
| `GET /api/ai/bulk[?chain=xxx]` | **全池紧凑表（1034 只 × 35 列，自描述）**：分数 + 因子 + 筹码/资金流 + 信号/标记布尔 + 门槛布尔 —— 这是 WorkBuddy 自己筛选排序的主材料 |
| `GET /api/ai/signals` | 今日标记 + **完整信号族（6 类）**明细（含触发原因 msg、预挂价、口径、新鲜度） |
| `GET /api/ai/stock?code=600519` | 单股一站式：打分拆解 + 门槛（过没过/被哪条拦）+ 可成交性 + 筹码 + 事件 + 消息面 |
| `GET /api/ai/factors` | 因子证据：IC 矩阵 / 四关 / **晋级(留出段)检验** / 证据台账（E0–E4） |
| `GET /api/ai/picks?track=short\|mid&top=10` | 今日入选（逐条理由 + 前瞻验证 + 连榜） |
| `GET /api/ai/news` / `POST /api/ai/news` | 消息面并列层（读 / 写；**不进记分卡**） |
| `GET /api/ai/bundle[?noBulk=1]` | 上面全部内容的单文件打包（离线读 `ai_bundle.json` 同构） |

通用参数：`fresh=1`（绕过 60 秒上下文缓存）、`date=YYYY-MM-DD`（**真实交易日**，否则 400）、`live=1/0`（实盘/回放口径）。

---

## 2. 字段语义（bulk 35 列，WorkBuddy 无需猜）

每份 bulk 都自带 `columns: [{key, desc}]`，字段含义**以 desc 为准**。要点速览：

**分数（参与排序的唯一依据）**
- `score`：记分卡总分，满分 **53**，只用**可回放**的 5 项（①位置 14 + ②趋势 14 + ③量能 12 + ④环节 10 + ⑤近一年涨停 3）。分数只来自 `scoreAt()`，接口不重算。

**标签（不进分、不参与排序）**
- `mainFlowYi` 主力净流入 · `inflowDays` 连续净流入天数 · `wPct/k90Pct/tw5` 筹码 · `overheated` 筹码过热（**风控提示**：回撤会变大，不是看跌） · `grade` 质量 A/B/C/D（门槛） · `amountYi/capYi/sizeBand` 成交额/市值/盘子。

**信号布尔（今日信号族，6 类，`true/false`）**
| 列 | 含义 |
|---|---|
| `flowIn` / `flowOut` | 💰连续净流入 / 💸连续净流出（连续 ≥3 日、日均 ≥0.2 亿） |
| `volBreak` | 📊放量新高（当日量 ≥ 前 20 日均量 ×1.8 且收盘创 20 日新高） |
| `qMom` | 💎质量动量（质量 A/B + 20 日转正 + 主力净流入） |
| `lsTurn` | 🎯低位转折（**非买入信号，只作预告**） |
| `lsPool` | 🎯低位观察（超集、非精选名单） |

**标记列（侧别 + 量价）**
- `rightSide`：🚀强势回踩（趋势已启动 + 回 MA10±3%；预挂限价锚 MA10）。
- `qs`：📈量价齐升=`up` / ⚠️资金背离=`div` / `null`（`up` = 当日上涨 ∩ 质量动量：当日涨>0 ∧ 质量 A/B ∧ 20 日转正 ∧ 主力>0；`div` = `chg20>5 ∧ 主力<0 ∧ 当日跌<0`）。
- `chgPct`：当日涨跌 %（`qs` 的第三个输入）。

**门槛布尔（能不能进今日榜）**
- `gatesPass`：🚦门槛是否通过（ST/退市/质量D/涨停/成交额下限等；`false` = 进不了今日榜）。
- `gatesHardOut`：🚫永久/中期真出局（ST/退市/质量D/科创板 ⇒ 永远不进榜；`false` 的失败多为「今日涨停/成交额不足」，可等次日）。

> ⚠ 离线包 `ai_bundle.json` 里 `/api/ai/signals` 的内容在 `bundle.signals` 键下（`bundle.signals.signals.byType.*`、`bundle.signals.markers.*`）——多一层 `signals.` 是因为 bundle 把整个端点响应原样塞进同名键，口径与 HTTP 一致。

---

## 3. 数据纪律（WorkBuddy 必读，违反即事故）

1. **分数只来自记分卡**，只用可回放项；筹码/资金流/股性是**标签**，不参与排序。
2. **消息面是 E0**（没进过回测）：`POST /api/ai/news` 写的判断只作**并列证据**，`overlay.appliedToScore=false` —— **绝不许把消息面折算成分数去改 picks 的名次**。
3. **过四关 ≠ 能用**：主张「某因子有超额」之前看 `/api/ai/factors` 的 `promotion`（留出段）与 `ledger.grade`（E0–E4 / 风控结论）。`ledger` 里带「风控」的条目是**回撤**主张，不是收益主张。
4. **标记 ≠ 买入信号**：`lsTurn/lsPool/rightSide` 是观察/预告/回踩形态；`lsTurn` 实测净超额仅 +0.07%/3 日（t≈1.9 未过门槛）。它们只作筛选与提示，不改记分卡。
5. **回放口径**：所有回放一律**次日开盘入场**、往返成本已扣；历史日（`date=...`）资金流/质量既不计分也不作标签。
6. **口径要一起引用**：`dataAsOf` + `mode`（live/replay）+ `lowTurn`（筹码不可信）+ `overheated`（风控），别只报一个数。

---

## 4. 「精准推荐」的标准查询配方

```
① 取因子证据   GET /api/ai/factors        → 先确认哪些因子有证据（ledger.grade / promotion）
② 取全池截面   GET /api/ai/bulk           → 35 列：score + 信号布尔 + 标记 + 门槛布尔 + 筹码/资金标签
③ 取信号明细   GET /api/ai/signals        → 7 类信号 + 标记（含精选层），触发原因在 items[].signals[].msg
④ 组合筛选     优先用**精选层**，不要自己在 byType 上做交集：
                 - 中线/可操作候选 = signals.markers.poolSelect（观察池 ∩ 质量A/B ∩ 成交额≥2亿）
                   + signals.markers.turnSelect（同口径的预告子集）—— 与中线榜同一套工程约束
                 - 想加"买入类信号"再叠加 bulk 的 flowIn/volBreak 布尔列（qMom 已降为 flat，不算买入类；heat 已下架）
                 - 侧别标记（lsTurn/lsPool/rightSide）作观察名单，不作买入依据
⑤ 单股复核     GET /api/ai/stock?code=xxx → gates.pass / 可成交性 / 筹码过热 / 事件
⑥ 独立判断     WorkBuddy 用自己的消息面/技能做**独立**判断，POST /api/ai/news 记下（可追溯、并列）
⑦ 并列输出     量化分高的票 + 消息面验证/否证；**不要**把消息面折算成分数去改榜
```

**为什么优先用精选层**：`lsPool` 是全集（实测约占全池一半，牛市回调里过半股票都在 MA60 下方），
在它上面做交集会得到几百只"还在地上的票"，没有可操作性。`markers.poolSelect` / `markers.turnSelect`
已把「质量 A/B + 成交额 ≥2 亿」两条工程约束算好（与中线榜同口径，`signals.counts.poolSelect/turnSelect`
可核数），字段与 lsTurn/lsPool 同构（code/name/seg/pos/dev60/volRatio/grade/amountYi + 预挂价/止损价），
直接按 code 关联 bulk 即可。⚠ 它是**工程约束**（把全集收窄成可操作名单），不是已验证的超额。

**最小可用查询（离线）**：
```bash
node src/server/ai_export.js
# 然后 WorkBuddy 读 data/ai_bundle.json：
#   bulk.rows  = 全池（按 score 降序，可直接取头部）
#   bulk.columns[].desc = 每列含义
#   signals.signals.byType.{flowIn|volBreak|qMom|heat|lsTurn|lsPool|flowOut}.items = 各类信号名单
#   signals.markers.{lsTurn|lsPool|turnSelect|poolSelect|rightSide|rightSelect|qsUp|qsDiv} = 标记名单（含预挂价）
#   signals.counts.turnSelect / poolSelect / rightSelect = 精选层真实规模（先核这个数，再取名单）
#   picks.short.items[].streak / .layer + picks.short.layer = 短线榜「连榜分层」：streak≥3 ⇒ 连榜准入、<3 ⇒ 首登观察
#     （两层都在、不裁剪；规则/依据/诚实边界逐字读 picks.short.layer —— 线索级，verifyLevel 仅 E2，不是收益主张）
#   按 code 关联 bulk 行与 signals/markers 条目
```

---

## 5. 校验与自检

```bash
node src/server/ai_export.js --digest            # 人眼快速看一遍当前内容（分数/理由/信号/消息面）
node test/test_ai_signals.js                     # 标记 + 信号族 + picks 分层自检（项数由套件自己打印）
node test/test_ai.js                             # 接口一致性自检（89 项：columns↔rows、分数不重算等）
curl -b jar.txt http://127.0.0.1:8008/api/ai     # 看索引的 discipline / howToUseWithNews
```

数据新鲜度：每个载荷带 `dataAsOf` + `snapshot.stale`（产物快照旧于磁盘时会显式告警「与快照对不上是预期的，不是数据错误」）。
