# 消息面工作流（`ai_news.json` 写入约定 + agent 每日任务）

> 这一页是给 **DeepSeek Harness / 任何 AI agent** 的「消息面」操作手册。
> 目标：让消息面**真正参与**选股决策，但**绝不污染量化榜**——消息面是 **E0**（没进过本项目回测），
> 只做**并列证据**，不改分数、不改名次。想让它将来「进排序」，唯一的路是**先攒可回放样本、再测量、再上线**
> （见 `news_archive.js` / `docs/methodology.md` §10）。

## 0. 三条铁律（每次写之前默念）

1. **消息面是 E0，不进分、不改榜。** 分数只来自记分卡（`picks_core.scoreAt()`，四项可回放项）。
2. **消息面必须可追溯。** 每条都带 `date`（对应交易日）+ `source` + `confidence`（自评置信度）。
3. **消息面必须可回放。** 每天把当日消息面冻结成 `news/YYYYMMDD.json`（`news_archive.js`），攒够 60 天才谈得上验证。

## 1. `ai_news.json` 的写入约定（字段表）

`ai_news.json` 是一个 JSON 文件，结构：

```jsonc
{
  "version": 1,
  "updatedAt": "2026-09-18T20:00:00+08:00",
  "count": 12,
  "items": [
    {
      "code": "600522",          // 6 位代码，必填；没有明确个股的「行业/政策」消息可用对应产业链龙头，并在 note 说明
      "name": "中天科技",         // 可空，写代码时顺手补上便于人读
      "date": "2026-09-18",      // 必填：消息对应的**交易日**（周末/晚间消息归到下一个交易日）
      "kind": "news",            // 必填，白名单：news|announcement|policy|research|rumor|industry
      "title": "中标海缆大单",   // 必填，≤300 字；同 code+date+title 幂等去重
      "source": "公司公告",       // 可空，≤120 字
      "url": "https://...",      // 可空，≤500 字
      "sentiment": "bull",       // bull|bear|neutral
      "impact": "high",          // high|mid|low
      "confidence": 0.7,         // 0~1，你对自己这条判断有多确信（不是"消息有多大"）
      "note": "摘要：…｜传导：…｜性质：…｜验证：…｜量化：E0 不改分",   // ≤1000 字，五段式判断（见下方「note 写作模板」）
      "addedBy": "ai",           // 自动填
      "addedAt": "2026-09-18T20:00:00+08:00"   // 自动填
    }
  ]
}
```

**字段口径（别写错）**：

- `date` 用「消息对应的**交易日**」：周末新闻 → 下周一；盘后公告/晚间新闻 → 当天（23:00 前）或下一个交易日（23:00 后）。
- `sentiment` 是对**该股**的方向：bull = 利好、bear = 利空、neutral = 中性/看不清。
- `impact` 是**影响强度**：high = 直接改基本面/大订单/政策强催化；mid = 一般催化；low = 噪声。
- `confidence` 是**你自己**对这条判断的置信度，诚实打分：吃不准就 0.3~0.5，别每条都 0.9。
- `kind=rumor` 用于**未经证实**的传言；拿它做判断时必须在 note 里写「未证实」。
- 幂等：同 `code + date + title` 不会重复入库（`ai_api.addNews` 去重）；同 key 但 `note/source/url/sentiment/impact/confidence/name` 有变化时按 key 就地更新（upsert，不重复入库）。

**note 写作模板（五段式，让消息面内容更丰富，别写成一句话）**：

```
摘要：<一句话说清这条消息是什么（谁 + 什么事 + 数字）>
传导：<利好/利空哪些环节，点名到池内个股，再由哪个环节传到哪个环节>
性质：<情绪催化还是基本面变化 · 持续多久 · 有无"印发/签订→兑现"的时滞>
验证：<用什么信号确认兑现/证伪（订单/财报/价格/资金/公告落地）>
量化：E0 不改分[，可作 XX 题材佐证/否证；若该股在左侧观察池或榜内，顺带点名当日量价]
```

要点：

- 五段用全角竖线 `｜` 分隔，段内用 `、`/`，`，整条 note 是一行、≤1000 字。
- `摘要` 别照抄 title，要补数字/结论；`传导` 要具体到环节（设备→材料→设计）和个股；
  `性质` 一定要写清"情绪 vs 基本面"和时滞（例：订单确认收入要 2 个季度）；`验证` 给可观测信号。
- `量化` 固定以「E0 不改分」开头，再补一句它与榜/池的关系（佐证还是否证），**绝不建议买卖**。

### 路 A · 离线 CLI（推荐，AI 就在这台机器上）

```bash
# 准备一个 JSON（手写或用文件工具生成），然后：
node src/server/ai_export.js --news news_today.json
# 或直接贴 JSON 字符串：
node src/server/ai_export.js --news '{"items":[{"code":"600522","date":"2026-09-18","kind":"news","title":"中标海缆大单","source":"公司公告","sentiment":"bull","impact":"high","confidence":0.7,"note":"..."}]}'
# 输出：新增 N 条、跳过 M 条、当前共 K 条；并打印「消息面不进记分卡」的警告。
```

### 路 B · HTTP（服务器在跑、有登录 Cookie）

```bash
curl -b jar.txt -H 'Content-Type: application/json' -d '{"items":[...]}' http://127.0.0.1:8008/api/ai/news
```

### 路 C · 直接改文件（只当没有 Node 环境）

用文件工具维护 `ai_news.json`，**严格保持上面的结构**（`version/updatedAt/count/items`），
`count` 要与 `items.length` 一致，否则读端（`ai_api.loadNews`）会退回 `items` 但计数错乱。
**能走 A/B 就别走 C** —— A/B 自动做幂等去重、kind 归一、时间戳。

### 路 D · ★ 看板已经替你抓好了：`tools/news_agent.js`（2026-10-02 起推荐）

看板每 10 分钟自动抓**金十数据 + 财联社**（`src/fetch/news_feed.js`）。它自己**只会做字面匹配**
（股票名 / 链关键词 / 财联社自带的 `stock_list`），**不会**判断"这条消息说的是哪门生意、利好哪个环节"——
那正是你（大模型）要补的那一半。三步交接：

```bash
# ① 拿清单（默认 JSON 给机器；加 --markdown 给你自己读，里面自带输出模板）
node tools/news_agent.js --pending --markdown --limit=20

# ② 用你的语义能力分析这一批：这条消息说的是哪门生意 / 利好利空哪些**池内**个股或产业链环节 /
#    是情绪催化还是基本面变化 / 有什么可观测信号能验证。按五段式写 note。

# ③ 推回看板（走 ai_api.addNews，与手写同一条路、同一把去重键）
node tools/news_agent.js --push analysis.json      # 也可用 --json 看逐条回执
node tools/news_agent.js --state                   # 看现状：抓到多少 / 消息面多少 / 你推过多少 / 还欠多少
```

**`analysis.json` 的形状**（`ref` 是清单里那条的 `id`，**必填**）：

```json
{ "items": [
  { "ref": "20261002151441290800", "code": "600547", "name": "山东黄金",
    "kind": "news", "sentiment": "bull", "impact": "mid", "confidence": 0.35,
    "note": "摘要：…｜传导：…｜性质：…｜验证：…｜量化：E0 不改分" }
] }
```

**它会替你做的事**（所以别自己抄）：`date` / `title` / `url` / `source` 由看板那份**抓到过的原文**补齐；
非法 `kind`/`sentiment`/`impact` 按白名单兜底；`confidence` 不在 0~1 就记 `null`（不编数）；
同 `code+date+title` 重复推 = 就地更新（幂等）。

**它会拒绝的事**（**防幻觉**）：`ref`（或 `source`+`title`）对不上任何**抓到过的**条目 ⇒ 拒收并说明为什么；
`code` 不是 6 位 ⇒ 拒收。回执里逐条列出 `why`，别把拒收当成"推成功了"。

⚠ 清单里**只会有"有字可读"的条目**：金十有一批只有图/视频的快讯（标题与正文都空），
它们会被跳过并计数报出来（`noText`）—— 别对着空串编内容。

### ★ 夜间 22:00 的自动节拍（2026-10-02 用户点名）

看板进程里有一条定时器（`src/server/news_agent_night.js`）：**每天 22:00 后当天一次**，它做两件事——

1. 把"待分析清单"冻成 `<数据根>/news_pending_agent.json`（**含原 id**，正是 `--push` 要的 `ref`）；
2. 若配了 `NEWS_AGENT_CMD`，把那个命令**叫一次**（那才轮到你的大模型）。没配就只留队列，
   并在返回值/日志里明说「**未配置 NEWS_AGENT_CMD** ⇒ 只准备了队列」—— 它**不会假装分析过了**。

为什么是 22:00：A股收盘 + 夜盘已开 + 公告基本发完，当天快讯最全（财联社当日滚动缓存也最全），
再晚就撞上 23:00 的 `news_archive.js` 冻结当天存档。开关：`NEWS_AGENT_OFF=1` 关、
`NEWS_AGENT_HOUR=22` 改点、`NEWS_AGENT_CMD="…"` 交给外部 agent。

**⚠ 看板不会自己去叫 DSH 会话**（2026-10-02 实测）：`dsh` 那条 CLI **不在服务进程的 PATH 上**
（用户 PATH 里没有它）—— 但它**在安装目录里**：`D:\Program Files (x86)\deepseek-harness\resources\runtime\cli\bin\dsh.cmd`
（就是 `DeepSeek Harness.exe --expose-internals …\dsh-desktop-host\lib\cli.js`），而且它支持
**`dsh headless "<任务>"`**（「answer one task, print the result, and exit」）。所以**能全自动**，分两层：

### ① 只想让它把队列冻住（默认，当前就是这个）

22:00 后当天一次，写 `news_pending_agent.json`。第二天你在 DSH 里说一句
「读队列，按 `docs/ai_news_agent.md` 路 D 分析并推回」，我照做。

### ② 想让 22:00 那一下**真自动跑完**（一条命令开）

```bash
node tools/news_agent_run.js --enable       # 写 <数据根>/news_agent_cmd.txt → 夜间定时器会执行它
node tools/news_agent_run.js --disable      # 关回去（只留队列）
node tools/news_agent_run.js --state        # 看跑过几次、成功几次、累计推回几条
node tools/news_agent_run.js --prompt       # 只看"要交给 agent 的任务"长什么样（只读）
```

`--enable` 写下的命令是 `node tools/news_agent_run.js --run --timeout-min=30`：它把**那一批**（队列优先）
拼成任务、交给 `dsh headless`，agent 在里面按上面第 1/2/3 步跑（`--queue --markdown` → 写判断 JSON → `--push`），
跑完把**提示词 / 退出码 / 前后条数 / 它的回报**记进 `<数据根>/news_agent_runs.json`。

**⚠ 这里有一个必须知道的权限取舍**：`headless` profile 默认 `sandbox: read-only` + `approval: ask`，
无人值守的夜里没人点批准 ⇒ agent 拿不到任何工具（实测它只会回一句"请给我权限"、**exit 0 却什么都没干**）。
所以 `--run` 会在命令行上临时套一份 patch（`deploy/dsh_headless_patch.yml`）把这一跑抬到
**`danger-full-access` + `approval: never`** —— 它能**无提示**读写这台机器并执行命令。
profile 本身没被改（只对这一跑生效），撤销 = `--disable`（或删掉那个 patch 文件）。
**不放心的用法**：别 `--enable`，改用 ①；或者 `NEWS_AGENT_DSH_PATCH=` 指一个更保守的 patch。

开关的**唯一真相源**是 `<数据根>/news_agent_cmd.txt`（环境变量 `NEWS_AGENT_CMD` 优先）。
为什么用文件而不是环境变量：服务（`npm start` / systemd）**不会**带着你临时 `export` 的变量重启，
而"夜里自动跑"这个开关必须能持久、能被一条命令打开/关掉。


**你的第二天早上要做的**（如果没配 `NEWS_AGENT_CMD`）：读一眼
`node tools/news_agent.js --state`（`pendingN` 与 `lastPush`），
把队列里那批按路 D 分析完 `--push` —— 队列只是**把"夜里那一批"冻住**，分析始终在你这边。


## 3. 每日工作流（agent 的任务清单）

### 输入（读新闻）

- **盘中**：交易日 9:30~15:00 的重大公告、异动、行业催化。
- **周末/盘后**：周五收盘 ~ 周日晚上，扫描下一交易日生效的消息（政策、中标、业绩预告、解禁、并购）。
- 覆盖范围优先：**当前量化榜 / 全池 792 只**（`node src/server/ai_export.js --digest` 里列出的高分票与其同环节成员）；其次是产业链龙头。

### 输出（三步）

1. **结构化写入** `ai_news.json`（上面第 2 节），每条带上 `date/kind/sentiment/impact/confidence/note`。
2. **并列「消息面调整名单」**（见第 4 节）：把当天消息面归并成 `up` / `down` / `watch` 三类，**与量化榜并列**呈现。
3. **当天收尾**：23:00 后 `news_archive.js` 会自动把当日消息面冻结成 `news/YYYYMMDD.json`；
   手动补冻用 `node src/fetch/news_archive.js --force`，查看累计天数用 `node src/fetch/news_archive.js --list`。

### 输出纪律（写进每次回答）

> 量化侧（可回放）：600522 中天科技 50/50（位置 22% +14、站上 MA20 且 20 日 +10.8% +14、量比 1.45 +12、环节 +20.6% +10）。
> 消息面（E0，未回测）：中标海缆大单，方向明确但收入确认要 2 个季度 ⇒ 作为**催化**看待，**不改变量化分值**。

**绝不做**：把消息面折算成分数、把消息面好的票手动挪进量化榜、说「消息面证明该涨」。
**应该做**：并列呈现「量化分高的票 + 消息面验证/否证」，让读者自己权衡。

## 4. 并列「消息面调整名单」（怎么归并）

以**个股（code）**为单位，把当天消息面归并：

| 归并结果 | 规则 |
|---|---|
| `up`（偏多观察） | 有 `sentiment=bull` 且 `impact∈{high,mid}`，且没有中高影响的 `bear` |
| `down`（偏空观察） | 有 `sentiment=bear` 且 `impact∈{high,mid}`，且没有中高影响的 `bull` |
| `watch`（观察/多空并存） | 其余：低影响、`neutral`、`rumor`、或多空并存 |

`news_archive.js` 的 `adjustment` 字段会用**同一套规则**机器算出这份名单（可复现、可回放），
所以你在回答里给出的名单要和 `node src/fetch/news_archive.js --list` / 存档里的 `adjustment` 口径一致。

示例：

```text
## 消息面调整名单（并列层，E0，不改量化榜）
- up（偏多）：600522 中天科技 —— 中标海缆大单（high，0.7）
- down（偏空）：002281 光迅科技 —— 大股东减持预告（mid，0.6）
- watch：300308 中际旭创 —— 传闻获新订单（rumor，未证实，0.3）
```

## 5. 什么时候能「进排序」（先测量、再上线）

消息面目前是 **E0**。要让它变成可回放的因子，唯一路径：

1. `news_archive.js` 每天把消息面冻结成 `news/YYYYMMDD.json`（已自动化，23:00 后）。
2. 攒够 **≥60 个交易日**（`node src/fetch/news_archive.js --list` 看累计天数）。
3. 那时才走「先测量」：`node src/server/news_measure.js` 会读 `news/` 存档 + 长历史日K，量消息面
   （`sentiment/impact/confidence` → 预注册信号）与次日/后续收益的 rankIC / 方向 / 显著性；
   过了这一步才谈得上「四关 / 留出段」的正式检验（方法见 `docs/methodology.md` §10）。
4. 通过留出检验后，才谈得上把消息面从「并列展示」升级为「参与排序的因子」。

在那之前，**任何「消息面导致收益」的说法都只能是 E0**，不许写进结论的因果句。
