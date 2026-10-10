# AI 接口（`/api/ai/*`）—— 让 AI 助手调用看板数据与计算公式

> 这一层是给 **AI 助手**（DeepSeek Harness / 任何 LLM 工具链）用的：把看板的**选股公式**与**逐股打分拆解**
> 变成 JSON，并给**消息面**留一个并列层。实现只有一个文件 `ai_api.js` ——
> **公式从 `picks_core.CFG` 现算**（不是手抄一份），分数只来自 `picks_core.scoreAt()`。
>
> 💡 **WorkBuddy 接入**：要看「怎么把这份数据喂给 WorkBuddy 做精准推荐」的完整配方，见
> [`docs/WorkBuddy接入指南.md`](WorkBuddy接入指南.md)。

## 0. 两条路，选一条

| 方式 | 命令 / 路径 | 适用 |
|---|---|---|
| **HTTP 接口** | `GET /api/ai/...`（服务器上） | AI 能发 HTTP；需要登录 Cookie（或 `AUTH_OFF=1` 单机模式） |
| **离线单文件** | `node src/server/ai_export.js` → `ai_bundle.json` | AI 直接读文件、不起服务、不需要登录；**与 HTTP 同一份实现** |
| **直接贴进对话** | `node src/server/ai_export.js --digest [链路]` | 打印一段 Markdown 摘要（含分数、理由、筹码标签、因子证据、消息面） |

```bash
# 离线（推荐先跑这个看内容）
node src/server/ai_export.js                       # → ai_bundle.json（约 300-600KB，含 792 只全池表）
node src/server/ai_export.js --no-bulk --compact    # → 只 100KB 上下（不带全池表）
node src/server/ai_export.js --digest telecom       # → 直接打印某条链的 Markdown 摘要
```

## 1. 端点一览

| 端点 | 说明 |
|---|---|
| `GET /api/ai` | 索引：能取什么、口径、纪律、**怎么和消息面一起用** |
| `GET /api/ai/formula` | 记分卡公式：四个组件的权重/锚点/分档/方向 + 变体 + 门槛 + 成本 + 禁用清单 |
| `GET /api/ai/picks?track=short\|mid&top=10` | 今日入选（逐条理由 + 前瞻验证 + 连榜；短线每条带 `streak`/`layer` 连榜分层 ⇒ 规则/依据/诚实边界见载荷 `layer` 字段，**线索级**、两层都返回不裁剪） |
| `GET /api/ai/stock?code=600519[&date=YYYY-MM-DD][&live=0\|1]` | 单股一站式：打分拆解 + 因子原值 + 环节 + 门槛 + 可成交性 + 筹码 + 事件 + 消息面 |
| `GET /api/ai/factors` | 因子证据：IC 矩阵 / 四关 / **晋级(留出段)检验** / 证据台账 |
| `GET /api/ai/bulk[?chain=telecom][&date=...]` | 全池紧凑表（**自描述列**；含 `overheated` 筹码过热标记 + 四侧别标记 `lsTurn/lsPool/rightSide/qs` + 四类信号布尔 `flowIn/flowOut/volBreak/qMom`），给 AI 自己筛选排序 |
| `GET /api/ai/signals` | 今日标记 + **完整信号族（6 类）**：🎯低位转折 / 🎯低位观察 / 🚀强势回踩 + 📈量价齐升 / ⚠️资金背离 + 连续净流入 / 放量新高 / 质量动量（含明细、预挂价、口径与新鲜度） |
| `GET /api/ai/news` | 消息面并列层（读） |
| `POST /api/ai/news` | 消息面并列层（写；`{"items":[...]}`） |
| `GET /api/ai/bundle[?noBulk=1]` | 上面全部内容的单文件打包 |

通用查询参数：`fresh=1`（绕过 60 秒上下文缓存）、`date=YYYY-MM-DD`（**必须是真实交易日**，否则 400 并给出范围）、
`live=1/0`（实盘/回放口径；不传时**最后一个交易日默认实盘**、历史日一律回放）。

响应头都是 `Cache-Control: no-store`；只读端点非 `GET` 一律 **405**。

## 2. 认证

与看板其它接口一致（`auth_core.js`）：

```bash
# 单机自用最省事：启动加 AUTH_OFF=1（无鉴权，仅限本机/内网）
node --max-old-space-size=8192 server.js 8008   # 需要登录（堆上限见 docs/deploy.md：收盘链同进程跑选股）
curl -c jar.txt -H 'Content-Type: application/json' \
     -d '{"name":"admin","pass":"<你的口令>"}' http://127.0.0.1:8008/api/auth/login
curl -b jar.txt http://127.0.0.1:8008/api/ai/formula
```

未登录访问 `/api/ai/*` → **401**（不会 302 到登录页，因为它是接口不是页面）。

## 3. 公式长什么样（`/api/ai/formula`）

记分卡 `picks-v2`，满分 **50**，只用**可回放**的四项：

| 组件 | 权重 | 输入 | 方向 | 分档/锚点 |
|---|---|---|---|---|
| ① 位置 | 14 | 收盘在 61 日区间中的位置 | 越低越好 | 连续化：[0,14]→[25,14]→[45,9.8]→[65,4.9]→[100,−6] |
| ② 趋势 | 14 | 是否站上 MA20 + 20 日涨幅 | 站上且温和上涨 | 站上 +8.4 / 跌破 −6；涨幅 0~25% +5.6，≥25% −5 |
| ③ 量能 | 12 | 当日量 ÷ 前 5 日均量 | 温和放量 | 1.3~3.5 满分；3.5~6 半；>6 两成；其余 −3 |
| ④ 环节 | 10 | 同环节**其它**成员 20 日等权涨幅（剔除自身） | 越强越好 | 连续化：[−10,−4]→[0,5]→[5,10]→[20,10] |

**不进记分卡**（接口里显式列出）：筹码（获利盘/集中度/成本区间）、资金流（主力净流入/连续流入）、股性/质量/流通盘。
前三者是"标签"或"门槛"，资金流还额外因为**无法回放**而不许参与排序。

接口还会给出 `gates`（可行性/质量/成交额/环节上限等门槛）、`banned`（禁用清单）与 `reproducible`（次日开盘入场、成本已扣）。

## 4. 单股拆解长什么样（`/api/ai/stock`）

```jsonc
{
  "code": "600522", "name": "中天科技", "dataAsOf": "2026-09-17", "mode": "live",
  "score": { "total": 50, "max": 50, "contrib": { "pos": 14, "trend": 14, "vol": 12, "chain": 10 },
             "contribSum": 50, "reasons": ["区间位 22%（连续口径）", "站上 MA20", "..."] },
  "factorValues": { "posPct": 22.0, "chg20Pct": 10.8, "aboveMa20": true, "volRatio": 1.45,
                    "seg20Pct": 20.6, "segSize": 6, "amountYi": 111.5, "mainFlowYi": 6.56, "capYi": 1241.97 },
  "segment": { "seg20Pct": 20.6, "segN": 6, "segLooPct": 20.6 },
  "gates": { "pass": true, "fails": [], "checked": ["ST/退/价格/质量D/涨停", "..."], "skipped": [] },
  "execution": { "ok": false, "why": "无次日数据", "note": "回放一律次日开盘入场" },
  "chip": { "wPct": 95.7, "k90": 6.9, "tw5": 3.0, "lowTurn": false,
            "riskHint": { "applies": true, "thresholdPct": 90, "ledger": "L26", "text": "……不是看跌信号" } },
  "events": { "margin": {...}, "convertBond": [...], "asOf": {...} },
  "news": [ { "date": "2026-09-17", "kind": "news", "title": "...", "sentiment": "bull" } ],
  "overlay": { "appliedToScore": false }
}
```

要点：**`score.contrib` 之和必须等于 `score.total`**（v2 口径），接口层不重算分数——
它调的就是看板自己用的 `scoreAt()`，并且和榜单 `pickDay()` 走**同一套准备步骤**（这一点有测试钉住）。

## 5. 消息面怎么加（`POST /api/ai/news`）

```bash
curl -b jar.txt -H 'Content-Type: application/json' -d '{
  "items": [
    { "code": "600522", "date": "2026-09-17", "kind": "news",
      "title": "中标海缆大单", "source": "公司公告", "url": "https://...",
      "sentiment": "bull", "impact": "high", "confidence": 0.7,
      "note": "在手订单确认收入要 2 个季度，短期更像情绪催化" }
  ]
}' http://127.0.0.1:8008/api/ai/news
```

- `kind`：`news|announcement|policy|research|rumor|industry`；`sentiment`：`bull|bear|neutral`；`impact`：`high|mid|low`；`confidence`：0~1（AI 自评）。
- 幂等：同 `code + date + title` 不会重复入库；单次最多 200 条；写入 `ai_news.json`（本机文件，**不进部署包**）。
- **不按账号隔离**（与持仓/自选不同）：这是"给 AI 看的判断记录"，全局一份，每条带 `addedBy`/`addedAt` 便于追溯；
  多人共用一台服务时请注意这一点。
- **纪律（写死在返回值里）**：消息面是 **E0**（没进过本项目回测），所以
  - 它**不改分数**（`overlay.appliedToScore = false`，加了消息面之后同一天的分数一位都不变——有测试钉住）；
  - 它**不改名次**（榜单排序只由记分卡那四项决定）；
  - 它只作为**并列证据**出现：`/api/ai/stock`、`/api/ai/picks`、`/api/ai/bulk` 的 `news`/`newsCount` 字段。

### 5·B 离线写入（AI 就在这台机器上，不起服务）

```bash
node src/server/ai_export.js --news news_today.json          # 写 JSON 文件
node src/server/ai_export.js --news '{"items":[...]}'        # 或直接贴 JSON 字符串
```

走的是 `ai_api.addNews`（与 HTTP 同一份实现），幂等去重、kind 归一、时间戳都与 `POST /api/ai/news` 一致。
**写入约定 + agent 每日工作流（读周末/盘中新闻 → 结构化写入 → 并列「消息面调整名单」）见 `docs/ai_news_agent.md`。**

### 5·C 消息面逐日存档（让消息面从 E0 走向「可回放」）

`news_archive.js` 每天 23:00 后把当日消息面冻结成 `news/YYYYMMDD.json`（`server.js` 独立计时器自动跑）。
它的唯一用途是**为将来积累可回放样本**：攒够 60 天，才谈得上验证「消息面 → 收益」、才谈得上把消息面从
「并列展示」升级为「参与排序」——在那之前，任何「消息面导致收益」的说法都只能是 E0。

```bash
node src/fetch/news_archive.js --list      # 已存档天数（这就是「何时可回放」的答案）
node src/fetch/news_archive.js --force     # 手动补冻今天
```

## 6. 推荐的 AI 工作流

1. `GET /api/ai/factors` → 先确认**哪些因子有证据**（`ledger.grade`、`promotion`：过训练段四关 ≠ 能在留出段赚钱）；
2. `GET /api/ai/bulk` → 拿全池截面（分数 + 位置/量比/环节/筹码/资金标签 + `newsCount` + `lsTurn/lsPool/rightSide/qs` 标记列），自己筛选候选；
2b. `GET /api/ai/signals` → 四个标记的**当日明细名单**（低位转折/低位观察/强势回踩 + 量价齐升/资金背离），按 `code` 与 bulk 关联；
3. 对候选逐个 `GET /api/ai/stock?code=...` → 看拆解、门槛、可成交性、筹码风险提示、事件；
4. 用**你自己的消息面**（新闻/公告/政策/调研）做独立判断，把结论 `POST /api/ai/news` 记下来（可追溯）；
5. 输出时**并列**呈现：量化分高的票 + 消息面验证/否证；**不要**把消息面折算成分数去改榜；
6. 要回溯"当时为什么选它"：`score.reasons` + `dataAsOf` + `mode`（live/replay）。

### signals 清单的排序与成交额口径（别把两处 amountYi 当打架）

- **`/api/ai/signals` 的 `signals.list` 默认不返回「纯 lsPool」条目**（只有「低位观察」一个信号的，约占全库一半、自身无排序信息量）；要拿全量加 `?pureLsPool=1`。排序规则见载荷里的 `signals.sortRule` 自描述：**有买入类信号（level=up：flowIn/lsTurn/volBreak）优先 → 组内按记分卡分（scoreAt，与 `bulk.score` 同一实现）降序 → 同分按 code 升序**；每条带 `score` 字段。
- **`amountYi` 的两处口径**：`markers.*` 的 `amountYi` = **快照成交额**（停牌/无成交 = 0，逐行带 `amountSrc` 标注）；`bulk.rows[].amountYi` 在快照 `amount>0` 时用快照、否则退回「末根量×价估算」——**停牌股会在 bulk 里报最后交易日的成交额**（如 601059 今日停牌仍报 3.66 亿）。**「今日成交额 / 成交额≥2 亿」这一门槛的权威口径是快照（markers 口径）**：停牌今天没成交就是 0，别拿 bulk 的估算去判断停牌股今天能不能成交。

### 使用时的三个硬提醒

- **过四关 ≠ 能用**：`icScreen.passed` 只说明 IC 层过了；要主张"有超额"得看 `promotion`（留出段）与 `ledger.grade`。
- **风控条目不是收益主张**：`ledger` 里 `grade` 带「风控」的（如 `L26` 筹码获利盘>90%）讲的是**回撤变大**，不是看跌。
- **口径要一起引用**：`dataAsOf` + `mode`（live/replay）+ 是否 `lowTurn`（筹码不可信）+ 是否短历史回退（`index.data.bars.barsLong=false` 时结论强度下降）。

## 7. 自检与复现

```bash
node test/test_ai.js                 # 离线：公式同源 / 拆解一致 / 消息面不许改分 / 登记
node test/test_ai.js --server 8008    # 另加真实 HTTP（鉴权、错误码、消息面往返）
node src/server/ai_export.js --digest       # 人眼快速看一遍当前内容
```

`test_ai.js` 里刻意盯住了四类**会静默出错**的点：公式与代码漂移、同一只票在不同端点分数不一致
（实测踩过：漏了环节缓存 ⇒ ④ 静默变 0 分）、消息面偷偷影响分数、表格列自描述失效。

## 8. 一条完整的回合（用真实输出演示）

下面这段是**本机实测**的输出（2026-09-17 收盘后），可以直接照着做：

```bash
# ① 先看有哪些因子真有证据（别把"过四关"当成"能用"）
curl -s -b jar.txt 'http://127.0.0.1:8008/api/ai/factors' | \
  python -c "import json,sys; d=json.load(sys.stdin); print([x['id']+':'+x['grade'] for x in d['ledger']][:8])"
#  → ['L1:已否证', 'L2:E2', 'L3:E2', 'L4:事实', ...]

# ② 拿全池截面，按记分卡分数排序取头部（AI 也可以自己按别的列排）
curl -s -b jar.txt 'http://127.0.0.1:8008/api/ai/bulk' | \
  python -c "import json,sys; d=json.load(sys.stdin); [print(r['code'],r['name'],r['score'],r['seg']) for r in d['rows'][:3]]"
#  → 600522 中天科技 50.0 光缆/网络设备
#     600487 亨通光电 49.3 光缆/网络设备
#     002281 光迅科技 47.8 光模块/光通信

# ③ 对候选逐只看拆解（这一步 AI 该认真读：门槛过没过、能不能买到、筹码是否过热）
curl -s -b jar.txt 'http://127.0.0.1:8008/api/ai/stock?code=600522' | \
  python -c "import json,sys; d=json.load(sys.stdin); print(d['score']['total'], d['score']['contrib'], d['gates']['pass'], d['chip']['wPct'])"
#  → 50.0 {'pos': 14, 'trend': 14, 'vol': 12, 'chain': 10} True 95.7

# ④ 写你自己的消息面判断（可追溯；注意 kind/sentiment/impact/confidence 的取值）
curl -s -b jar.txt -H 'Content-Type: application/json' -d '{"items":[{
  "code":"600522","date":"2026-09-17","kind":"announcement","title":"中标海缆大单",
  "source":"公司公告","sentiment":"bull","impact":"high","confidence":0.7,
  "note":"订单确认收入要 2 个季度，短期更像情绪催化；但方向明确"}]}' \
  http://127.0.0.1:8008/api/ai/news
#  → {"ok":true,"added":1,...,"warning":"消息面**不进记分卡**..."}

# ⑤ 回读：分数不变、消息面并列出现
curl -s -b jar.txt 'http://127.0.0.1:8008/api/ai/stock?code=600522' | \
  python -c "import json,sys; d=json.load(sys.stdin); print(d['score']['total'], d['overlay']['appliedToScore'], [n['title'] for n in d.get('news') or []])"
#  → 50.0 False ['中标海缆大单']
```

**给 AI 的输出建议**（避免把并列层说成因果）：

> 量化侧：600522 中天科技 50/50（位置 22% 低位 +14、站上 MA20 且 20 日 +10.8% +14、量比 1.45 +12、环节 20 日 +20.6% +10）；
> 门槛全过、次日开盘可买；**筹码获利盘 95.7%（≥90% ⇒ 台账 L26：双向波动放大，建议收紧止损，不是看跌信号）**。
> 消息面（E0，未回测）：中标海缆大单，方向明确但收入确认要 2 个季度 ⇒ 作为**催化**看待，不改变量化分值。

### 如果 AI 就在这台机器上（DeepSeek Harness 场景）

```bash
node src/server/ai_export.js --no-bulk --compact   # 生成 ~100KB 的小文件
```

然后让 AI **直接读 `ai_bundle.json`**（用它的文件读取工具）即可 —— 不需要起服务、不需要登录，
里面与 HTTP 完全同构：`formula`（公式）、`picks`（两榜）、`factors`（因子证据）、`bulk`（全池表，若未加 `--no-bulk`）、`news`。
要贴进对话就用 `node src/server/ai_export.js --digest`。
