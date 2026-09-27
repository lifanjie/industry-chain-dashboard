# 国内 A 股数据的另一类来源：券商/终端/实盘开放接口 与 免费 HTTP 直连源

> **用途**：与 baostock 做对比选型，重点回答「**哪些是纯 HTTP 可直连**（对零依赖 Node.js 项目最友好），哪些**必须 Python SDK / 必须常驻本地网关**」。
> **方法**：至少 8 轮不同角度 `web_search` + 对官方网站/官方文档 `web_fetch` 打开确认；B 类**逐条用 Node `fetch` 实跑**（不是抄别人文章）。
> **纪律**：门槛/资金量/价格/限频数字**只采官方页或官方文档**；查不到写「未核实」。第三方券商客户经理软文（叩富网/搜狐号等）**单独标注为非官方**。
> 生成时间：2026-09-25。价格/门槛会漂，改结论前先复核第 4 节来源页。
> 关联：`docs/A股数据平台选型对比.md`（与 baostock 同类平台选型，本仓主选 Tushare Pro）、`docs/数据来源与计算规则登记.md`（本仓现有源）。

---

## 0. 速览表

「Node 可用」列的含义：✅ = 零依赖 Node 用内置 `fetch`/`net` 就能调；⚠️ = 需要 npm 包或需要额外常驻进程；❌ = 用不了。

### A. 券商/终端/实盘开放接口

| 来源 | 门槛 | 接口形态 | 实时性 | Node 可用 | 来源 |
|---|---|---|---|---|---|
| **迅投 QMT / miniQMT (xtquant)** | 需在支持 QMT 的券商开户并**单独开程序化交易权限**；资金门槛官方未给（网传 50 万**非官方**） | **纯 Python SDK**，无 HTTP/REST | Level1 实时（tick/分钟/日线）+ 需另购 L2 | ❌ | [迅投文档](https://dict.thinktrader.net/nativeApi/start_now.html) |
| **恒生 PTrade** | 需在提供 PTrade 的券商开户 + 申请量化权限；**门槛/费用完全未核实** | 券商托管终端内的 **Python 函数库**（策略跑在券商云）；**无对外 HTTP API、无 Node SDK** | 实时；账户资金持仓约 6 秒同步；L2 仿真环境不提供 | ❌ | [恒生 i私募产品页](https://www.isimu123.com/product-ptrade.html) |
| **富途 OpenAPI (futu-api)** | **无需开户**即可用牛牛号登录 OpenD 拉行情；资产门槛只影响**订阅额度**不影响可用；A 股行情免费 | OpenD **本地网关常驻** + SDK（Py/Java/C#/C++/**JS**）；裸协议与语言无关 | A 股仅 **LV1（五档）**；快照限频 60 次/30 秒 | ⚠️（有 JS SDK，走 WebSocket 连 OpenD） | [富途 权限与额度](https://openapi.futunn.com/futu-api-doc/intro/authority.html) |
| **长桥 LongPort OpenAPI** | 实盘需开户 + 开发者认证；**模拟账户无需开户**（官方 FAQ 明文）；**官方称不对接口服务额外收费**（行情卡另购，价格未公布） | **交易/资产 = 纯 HTTP**（HTTPS + **HMAC-SHA256**，官方给了签名函数与 curl 示例）；**行情 = WS + Protobuf 私有协议**；**有官方 Node.js SDK（但为 napi-rs 原生扩展，非纯 JS）**。**无需本地网关** | 实时行情 + 推送订阅；A 股日线 **1999-11-01 至今**；**五档**；单次≤1000 根 | ⚠️ 交易可直连；行情需 WS+protobuf | [LongPort README](https://github.com/longportapp/openapi) |
| **老虎 TigerOpen** | **官方原文：「开通老虎证券账户并入金后即可免费使用 OpenAPI」**；另需申请 `tiger_id` + RSA 私钥 | **服务端 = HTTP + RSA 签名 + `biz_content` JSON**（Node 内置 `crypto` 可签）；官方有 **TypeScript/C#/Go/Rust/C++** SDK；推送为 Protobuf over TLS 长连接；**无需本地网关** | 港美股实时行情/40 档 L2；**A 股仅沪港通/深港通标的**；日K有不复权+前复权 | ⚠️ 最接近纯 HTTP（需自实现 RSA 签名，官方未发布完整 wire 规范） | [TigerOpen README](https://github.com/tigerfintech/openapi-python-sdk) |
| **掘金量化 (myquant)** | 免费版可注册；**实时订阅仅 50 个标的**（回测不限） | **纯 SDK**（Py/C++/Matlab/C#），无 JS、无 HTTP | tick 实时（沪深 3 秒、期货 ~0.5 秒）；日线当天 19:00 才更新 | ❌ | [掘金 数据问题](https://www.myquant.cn/docs2/faq/数据问题.html) |
| **CTP（上期技术，期货）** | 官方口径**客户是期货公司**（非个人）；真实交易须经期货公司；**SimNow 模拟环境免费、无需开户**（官方页未提任何入金门槛）；软件向期货公司收费（金额未核实） | **C++ 原生库**（MdAPI/TraderAPI，回调式 .dll/.so）；**无官方 REST、无 Python/Node SDK** | tick 快照（含五档），**无历史 K 线**（未核实） | ❌（须自写常驻本地 C++ 程序） | [上期技术 CTP 产品页](https://www.shfe.cn/sfit/memberbusiness/ctpsoftwareproduct/ctpsoftwaremain/) · [SimNow 官方指南](https://edu.shfe.cn/home/simulate/simnow.html) |

### B. 免费 HTTP 直连源（本机 Node `fetch` 实跑结果）

| 来源 | 门槛 | 接口形态 | 实时性 | Node 可用 | 来源 |
|---|---|---|---|---|---|
| **腾讯 `qt.gtimg.cn`** | 免费，**免 Referer** | `GET` 纯文本（GBK，`v_sh600519="..."`） | ✅ 实时快照，**含五档**；支持一次多码 | ✅ 零依赖 | 本机实测 |
| **腾讯 `proxy.finance.qq.com` / `web.ifzq.gtimg.cn`** | 免费，免 Referer | `GET` JSON | 日K（**前复权 qfq**）、分时 | ✅ 零依赖 | 本机实测 + 本仓 `bars_fetch.js` |
| **新浪 `hq.sinajs.cn`** | 免费，但**必须带 Referer**（否则 403） | `GET` 纯文本（**GB18030**） | ✅ 实时快照含五档；**期货/外汇/美股都在这一个端点** | ✅ 零依赖 | 本机实测 |
| **新浪 `vip/money.stock.finance.sina.com.cn`** | 免费，免 Referer | `GET` JSON（GBK） | 日/分钟 K 线，**不复权**；**给到上市以来全历史**（1991 年上市股 8400+ 根） | ✅ 零依赖 | 本机实测 |
| **腾讯通达信服务器（pytdx/mootdx）** | 免费、**零鉴权** | **二进制 TCP（非 HTTP）**，端口 7709 / 7727 | 实时五档、分时、分笔、K线（单次≤800根） | ⚠️ 有第三方 npm 包 `node-tdx-market`（MIT） | 本机 TCP 实测 + [pytdx](https://github.com/rainx/pytdx) |
| **东方财富 `push2/push2his`** | 免费 | `GET` JSON/JSONP | 实时快照 + 日K/分钟K | ❌ **本机连不上**（见 §2.6） | 本机实测 |
| **东方财富 `datacenter-web`** | 免费 | `GET` JSON | 财报/龙虎榜等**非实时**结构化数据 | ✅ 零依赖 | 本机实测 |
| **雪球** | 免费但**需登录态 cookie** | `GET` JSON | 实时 | ❌ 首页是阿里云 WAF，两步取 cookie 也拿不到 `xq_a_token` | 本机实测 |
| **同花顺 `d.10jqka.com.cn`** | 免费 | `GET` **JSONP**（`quotebridge_...(...)`） | 实时/日线等 | ✅ 零依赖（自行剥 JSONP 壳） | 本机实测 |
| **同花顺 问财 `iwencai.com`** | 免费但**反爬** | `POST` JSON | 自然语言选股 | ❌ 实测 403 Nginx forbidden | 本机实测 |
| **集思录** | 免费但**反爬** | — | 可转债数据 | ❌ 实测 **HTTP 200 但 body 长度 0** | 本机实测 |

---

## 1. 三条最重要的结论（先说结论）

1. **A 类里没有任何一个能做到「零门槛、零依赖地纯 HTTP 直连 A 股行情」。** 但要分三档看：
   - **最接近纯 HTTP**：**老虎 TigerOpen** —— 服务端就是 **HTTP + RSA 签名 + `biz_content` JSON**（Node 内置 `crypto` 可签），**无需常驻网关**；但官方**未发布非 SDK 的完整 wire 规范**，且 **A 股只能走沪港通/深港通标的**，还要**开户并入金**。
   - **交易可纯 HTTP、行情不行**：**长桥 LongPort** —— 交易/资产是 HTTPS + HMAC-SHA256（官方给了签名函数和 curl 例子），**但行情是 WebSocket + Protobuf 私有协议**；有官方 Node SDK 但**是 napi-rs 原生二进制**；**无需常驻网关**；模拟账户**无需开户**即可联调。
   - **完全用不了**：**富途**（有 JS SDK 但**必须常驻 OpenD 网关**）、**QMT**（纯 Python + 保活客户端）、**掘金**（无 JS/无 HTTP）、**PTrade**（只有策略内 Python 函数库，跑在券商云）、**CTP**（C++ 原生库 + 本地常驻程序）。
   → 对零依赖 Node 项目，A 类的定位只能是「旁路采集器」或「实盘交易通道」，**都不能进零依赖服务进程链路当行情主源**。

2. **B 类里能当主链路的只有腾讯系和新浪系两个，而且它们是互补的。**
   排序：**腾讯系 > 新浪系 >> 东财 `push2` >> 雪球/集思录**。
   腾讯 `qt.gtimg.cn` 是唯一同时满足「免 Referer + 带五档 + 支持批量多码」的端点；
   **腾讯给前复权但只到 ~640 根（超了还静默返回 0），新浪不复权但一次能给到上市以来全历史（1991 年上市股 8400+ 根）** —— 长历史其实不必付费，缺的只是复权因子，而复权因子也能免费推（见 §2.8）。

3. **「东财 `push2` 免费直连」在文档里很流行，但必须按「会持续不可达」来设计。**
   本机实测 `push2` / `push2his` / `push2delay` / `82.push2` **四个域名全部连不上**（TLS 握手后被对端 `other side closed`，IPv4/IPv6 都试过）。
   这不是本机独有：本仓生产代码 `src/fetch/history_backfill.js:150` 原注释就写着
   「实测 push2his / push2 会持续 `socket hang up`（**不是限流，是连不上**）」，并为此写了 `push2delay` + 新浪 `zjlrqs` 降级链。
   ⚠️ 注意东财要**分两类域名**看：`datacenter-web.eastmoney.com`（数据中心，本机 200 可用）与 `push2*.eastmoney.com`（行情推送，不可达）。

---

## 2. B 类逐项要点（全部本机实测，2026-09-25）

### 2.1 腾讯 `qt.gtimg.cn` —— 实时快照首选

- **门槛**：免费、**免 Referer**、免 token。本机 `GET https://qt.gtimg.cn/q=sh600519` → **HTTP 200**。
- **数据内容**：编码 **GBK**（`Content-Type: text/html; charset=GBK`），返回 `v_sh600519="..."` 波浪号分隔串，**含五档买卖盘**（实测字段段 `1237.00~13~1236.95~4~...~1237.97~1` 即 bid1-5 / ask1-5）+ 量价/涨跌/换手/市值。
- **批量**：一次请求可带多码 —— 实测 `q=sh600519,sz000001,bj920961` 返回 3 条。也支持港股 `q=hk00700`。
- **坑**：GBK 必须自行解码（Node 内置 `TextDecoder('gbk')` 可解）；**北交所前缀必须是 `bj`**，本仓注释记录「原先只判 6→sh、其余→sz，北证会被当成深市**静默抓不到**」（`bars_fetch.js:96`）。

### 2.2 腾讯 K 线/分时（`proxy.finance.qq.com` / `web.ifzq.gtimg.cn`）

- `proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=sh600519,day,,,N,qfq` → **200，JSON，前复权**（返回 `qfqday` 数组）。本仓 `bars_fetch.js:104` 以此为主源。
- `web.ifzq.gtimg.cn/appstock/app/minute/query?code=sh600519` → **200，JSON**，当日分时。
- `web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,3,qfq` → **200**，同样给前复权。
- **已知上限（本次本机复测，比仓库文档的「641 根」更精确）**：

  | `newfqkline` 请求根数 | 实际返回 | 首根日期 |
  |---|---|---|
  | 100 | 100 | 2026-05-07 |
  | 700 | 700 | 2023-11-09 |
  | **2000** | **640（被截断）** | 2024-02-02 |
  | **8000** | **0（静默失败，不报错！）** | — |

  → 天花板约 **640–700 根**；且**请求超过阈值时返回 0 而不是报错**（静默失败，必须自己校验根数）。
  这是本项目要另找长历史源的原因之一（本仓 `docs/中线独立策略设计.md` §70、`docs/roadmap.md` §六十）。
- 行格式 `[日期, 开, 收, 高, 低, 量]`，**注意是「开收高低」不是「开高低收」**（本仓 `bars_fetch.js:110-114` 有踩坑注释）。

### 2.3 新浪 `hq.sinajs.cn` —— 覆盖面最广的单一端点

- **门槛/防盗链**：本机实测 **不带 Referer → HTTP 403**；带 `Referer: https://finance.sina.com.cn` → **200**。这是硬约束，不是偶发。
- **编码**：`Content-Type: application/javascript; charset=GB18030` → 必须按 **GB18030** 解码（比 GBK 宽）。
- **数据内容**：实时快照，含**五档**（实测字段尾部 `1337,1237.000,400,1236.950,...`）。
- **覆盖面是它的最大价值**：A 股（`sh600519`）、指数（`s_sh000001`）、**期货**（`nf_AU0` / `nf_IF0`）、美股（`gb_<symbol>`）**全在同一个端点**（本仓 `us_fetch.js`、`futures_fetch.js` 都走它）。
- **坑**：新浪**期货字段布局不统一**（本仓 `src/core/futures_core.js:4` 注释记录「实测三套」）；中金所部分字段靠反推、**未获独立源交叉验证**。

### 2.4 新浪 K 线（`vip` / `money.stock.finance.sina.com.cn`）

- `vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh600519&scale=240&ma=no&datalen=N` → **200，JSON，免 Referer**（实测不带 Referer 也 200）。`scale=240` 为日线，可调分钟。
- `money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?...` → **200**（本仓 `bars_fetch.js:123` 在用）。
- **关键坑：新浪这条接口是「不复权」**，而腾讯给 qfq —— **跨源比价必须先统一复权口径**。
- **另一个坑：量纲不同** —— 新浪 `volume` 单位是**股**，腾讯是**手**。本仓已做换算（`bars_fetch.js:127` 除以 100）。
- **⭐ 最大的意外发现：新浪这条接口的历史深度远好于腾讯，且是「真·上市以来全历史」。** 本机实测（`datalen=20000`）：

  | 标的 | 实际返回 | 首根日期 |
  |---|---|---|
  | `sz000001` 平安银行 | **8444** | **1991-04-03** |
  | `sz000002` 万科A | **8439** | **1991-01-29** |
  | `sh600000` 浦发银行 | **6397** | **1999-11-10** |
  | `sh600519` 贵州茅台 | **6012** | **2001-08-27**（上市首日） |

  → **不是「6012 根封顶」，而是「给到上市首日为止的全部历史」** —— 1991 年上市的老股能拿到 8400+ 根。
  **新浪 = 长 + 不复权**（免费、免 Referer），**腾讯 = 短（~640 根）+ 前复权**，两者是**互补而非可互相替代**。
  这意味着本仓「长历史封顶 640 根」的缺口，**用新浪就能免费补上**，真正缺的只是**复权因子**。

### 2.5 通达信行情服务器（pytdx / mootdx 连的那类）—— 免费零鉴权，但**不是 HTTP**

- **协议形态**：**二进制 TCP，不是 HTTP**。标准行情端口 **7709**，扩展行情（港股/美股/期货/外汇）端口 **7727**。
- **本机直接实测握手**（裸 TCP + 13 字节握手包 `0c 02 18 93 00 01 03 00 03 00 0d 00 01`）：

  | 服务器 | 结果 |
  |---|---|
  | 123.125.108.14:7709（北京联通） | ✅ **TCP OK**，握手回包 64 字节 `b1 cb 74 00 1c 02 18 93 ...` |
  | 124.71.187.122:7709（华为云上海） | ✅ **TCP OK**，握手回包 64 字节 |
  | 119.147.212.81:7709 | ❌ TIMEOUT |
  | 121.14.110.194:7709 | ❌ TIMEOUT |
  | 47.107.64.168:7709 | ❌ TIMEOUT |

  → **证实了两件事**：① 确实**免费、零鉴权**（无需任何 token 就完成握手）；② **5 个服务器里 3 个不通**，稳定性必须靠「测速选服 + 心跳保活 + 断线重连 + failover」——pytdx README 明确把「心跳包机制 / 连接池 / failover」列为特性，正是因为这个。
- **Node 可用性**：有直接的 TypeScript 实现 **`node-tdx-market`**（npm，MIT），提供 `TdxClient`/`TdxExHqClient`，K线（单次**最大 800 根**）、五档、分时、分笔、全量证券列表，自带自动测速选服与重连。
  价格单位是**厘（元×1000 的整数）**，成交量是原始值。**这是 B 类里唯一「Node 可用但要装 npm 包」的方案。**
  ⚠️ 作者自己标注「仅供协议研究与个人学习，请勿用于商业用途」。
- **合规提示**：pytdx README 原文 —— 「此代码用于个人对网络协议的研究和习作，**不对外提供服务**」「由于我们连接的是既有的行情软件兼容行情服务器，**机构请不要使用此代码**」。属于灰色地带，**无官方文档、无 SLA、无服务承诺**。
- **维护状态**：pytdx/mootdx 本仓已登记为**事实停更**（mootdx 最后推送 2024-07-16，99 open issues）。

### 2.6 东方财富 —— 必须分两类域名看

| 域名 | 用途 | 本机实测 |
|---|---|---|
| `datacenter-web.eastmoney.com/api/data/v1/get` | 财报、龙虎榜等结构化数据（本仓 `fetch_fin.js`/`events_fetch.js` 在用） | ✅ **200**，返回真实 JSON |
| `push2.eastmoney.com` | 实时快照（ulist.np 等） | ❌ fetch failed / `other side closed` |
| `push2his.eastmoney.com` | 历史 K 线（`/api/qt/stock/kline/get`，参数 `secid/klt/fqt/beg/end/lmt`） | ❌ 同上 |
| `push2delay.eastmoney.com` | 官方延时源（本仓降级链在用） | ❌ 同上 |
| `82.push2.eastmoney.com` | 等价镜像 | ❌ 同上 |

- **结论**：`push2*` 整个域名族在本机**全部不可达**，且**不是 403/限流**（限流会返回 HTTP 错误码），而是 **TLS 握手后被对端直接关闭连接**。本仓生产注释把这类现象记为 `socket hang up`，并明确「不是限流，是连不上」。
- **对本项目的启示**：任何依赖东财 `push2` 的方案，都必须内建**多域名轮询 + 降级源**（本仓 `snapshot_core.js:53` 的 `PUSH2_HOSTS` 轮询表就是这个用途），且要有「整轮零成功」的兜底路径。
- **另注**：东财**官方付费**量化接口是 **Choice / EMQuant（`quantapi.eastmoney.com`）**，提供 Python/MATLAB/R/C++/C#/Java SDK，有独立的「流量」配额概念 —— 但那是收费产品，与免费 `push2` 不是一回事。

### 2.7 雪球 / 同花顺 / 集思录 —— 反爬，不建议做零依赖项目的数据源

- **雪球**：`https://xueqiu.com/` 首页返回**阿里云 WAF** 挑战页（含 `_waf_bd8ce2ce37`）。本机实测两步流程（先访问首页取 cookie，再带 cookie 调 API）**仍然失败**：首页只下发了 WAF 的 `acw_tc` cookie，**拿不到 `xq_a_token`**，带它调 `stock.xueqiu.com/v5/stock/quote.json` 依然返回 `error_code: 400016`（「请刷新页面或者重新登录帐号后再试」）。→ **需要真实浏览器会话，零依赖 Node 做不了。** 另有第三方资料称雪球 Cookie **频繁失效**。
- **同花顺（免费端点）**：`d.10jqka.com.cn/v6/line/hs_600519/01/last.js` → **200**，返回 **JSONP**（`quotebridge_v6_line_hs_600519_01_last({...})`），需要自己剥壳。`d.10jqka.com.cn/v6/time/hs_600519/last.js` → 200 分时。
- **同花顺问财**：`www.iwencai.com/unifiedwap/...get-robot-data` → **403 Nginx forbidden**。自然语言选股有签名/反爬，**不可直接调**。
- **同花顺官方付费接口**：iFinD 提供官方 HTTP API（`quantapi.10jqka.com.cn`），但属**收费产品**，价格未核实。
- **集思录**：`https://www.jisilu.cn/data/cbnew/cb_list/` → **HTTP 200 但 body 长度 0**（静默空响应式反爬，比 403 更难排查）；加了 `Referer` + `X-Requested-With` 仍然长度 0；`/webapi/cb/list_new/` → 404。→ **零依赖 Node 拿不到可转债数据。**

### 2.8 复权：免费源其实够用（本次实测补充）

- **腾讯 `newfqkline` 一次给三种口径**（同一个端点，只改最后的参数）：
  - `...,N,qfq` → **前复权**（返回键 `qfqday`）
  - `...,N,hfq` → **后复权**（返回键 `hfqday`，实测茅台后复权价 8911 元量级）
  - `...,N,`（留空）→ **不复权**（返回键 `day`）
  → **既然能同时拿到不复权与前复权序列，复权因子就可以由两者相除直接反推**，不必外购。
- **东财 `datacenter-web` 有分红送配明细**（免费、本机 200）：
  `.../api/data/v1/get?reportName=RPT_SHAREBONUS_DET&columns=ALL&filter=(SECURITY_CODE="600519")&pageSize=N`
  → 返回送转比例/派息等字段，可据此**自行推算复权因子**（标准算法需自行实现；本仓 `cyq_core.js` 已有同类递推代码可参考）。
  ⚠️ 注意报表名要写对：实测 `RPT_F10_DIVIDEND` → `9501 报表配置不存在`，`RPT_SHAREBONUS_DET` → 正常返回。
- **新浪长历史（上市以来）+ 上述任一复权因子来源** ⇒ **纯免费即可构造「长历史 + 复权」**，这是本次调研里对成本结论影响最大的一条。

---

## 3. A 类逐项要点

> 下表 A 类的「门槛/资金量」类数字，**只采官方页**。第三方券商客户经理软文（叩富网、搜狐号、B站等）**一律不作为事实**，仅在「未核实」清单里点明其存在。

### 3.1 迅投 QMT / miniQMT（xtquant）

- **接口形态**：**纯 Python 库**，无 HTTP/REST、无 JS。「XtQuant 是基于迅投 MiniQMT 衍生出来的一套完善的 **Python 策略运行框架**，对外以 **Python 库**的形式提供」（[官方快速开始](https://dict.thinktrader.net/nativeApi/start_now.html)）。
  Python 版本：快速开始页写 64 位 **3.6–3.12**，常见问题页写 **3.6–3.11**（两页口径不一致，官方未统一）。
- **运行依赖**：**必须先启动并保活 MiniQMT 客户端**，xtdata 本质是「和 MiniQMT 建连接，由 MiniQMT 处理行情请求再回传」。但**行情数据本身可以落本地**（`get_local_data` 读 `userdata_mini` 数据文件），所以「离线读本地数据」这条路不需要客户端常驻。
- **数据内容**：Level1 的 tick/1m/5m/15m/30m/1h/1d/1w/1mon/1q/1hy/1y；**复权支持 5 种**（`none/front/back/front_ratio/back_ratio`，含等比复权）；财务数据、板块行业、除权数据、可转债、ETF 申赎清单、新股申购。**L2 需终端有 L2 数据权限**（l2quote/l2order/l2transaction/l2orderqueue 等）。
- **官方「坑」清单**（[常见问题](https://dict.thinktrader.net/nativeApi/question_function.html)，全部官方原文）：
  1. 登录 QMT 时必须勾选「**极简模式**」，否则 xtquant 连接返回 -1；
  2. 路径要指到 `\userdata_mini`（miniQMT）或 `\userdata`（投研端）；
  3. **安装在 C 盘则每次都要用管理员权限运行策略**，否则权限报错 —— 官方明说「**不建议安装在 C 盘**」；
  4. 「由于机制限制，**同一个 session 的两次 python 进程 connect 之间必须超过 3 秒钟**」；
  5. **部分券商默认不给下单权限**：官方原文「如果 miniqmt 开启后，userdata_mini 文件夹内没有 `up_queue_xtquant` 文件，说明用户没有对应函数下单的权限，**需要联系券商开启**」；
  6. 极简客户端 `order_remark` 字段**最大 24 个英文字符**（一个中文占 3），超出丢弃；大 QMT 无此限制；
  7. `down_queue` 文件会大量产生（可删）。
- **请求限制**：官方只说「单股订阅数量**不宜超过 50**」，订阅多建议用**全推数据**（`subscribe_whole_quote`）。**未给硬性 QPS 数字。**
- **门槛/资金量**：**官方文档未给**。网传「50 万」等数字**全部来自叩富网等券商客户经理软文，非官方 → 未核实**。确定的是：需在支持 QMT 的券商开户，并单独开程序化交易权限。
- **合规**：交易模块（Xttrader）当然只能操作**本券商本账户**；行情禁止再分发**未在官方文档中找到明文**（未核实）。

### 3.2 富途 OpenAPI（futu-api）

- **门槛**（[官方《权限与额度》](https://openapi.futunn.com/futu-api-doc/intro/authority.html)）：**官方原文「Futu API 现已全面放开登录限制……无需开户限制，您可使用富途牛牛号（或注册时使用的手机号/邮箱）登录 OpenD」** —— 这是 A 类里**门槛最低**的。首次登录需完成**问卷评估与协议确认**。
- **收费**：**通过 Futu API 交易无附加收费**（与 APP 一致）；**行情**部分品种需买行情卡。**A 股：境内认证客户免费 LV1**（以 OpenD 登录的 IP 判定境内外）。港股境内认证客户免费 LV2，国际客户免费 LV1；美股推广期免费 LV3。
- **资产门槛只影响「额度」**（系统自动分配，新入金 2 小时内生效）：

  | 用户类型 | 订阅额度 | 历史K线额度 |
  |---|---|---|
  | 总资产 < 1 万 HKD（含未开户） | 100 | 100 |
  | 总资产 ≥ 1 万 HKD | 300 | 300 |
  | 总资产 ≥ 50 万 HKD，或月交易笔数 > 200，或月交易额 > 200 万 HKD | 1000 | 1000 |
  | 总资产 ≥ 500 万 HKD，或月交易笔数 > 2000，或月交易额 > 2000 万 HKD | 2000 | 2000 |

- **实时性/档位**：**A 股只有 LV1 = 五档**（官方档位表：A 股 LV1 五档，无 LV2）。港股 LV2 十档、美股 LV2 60 档、美股期货 40 档。支持快照、历史 K 线、实时逐笔/摆盘/K线/报价/分时订阅。
- **限频**：**所有发往富途服务器的接口都有频率限制**，逐接口不同。官方举例：**快照接口 30 秒内最多 60 次**。官方对「30 秒内最多 n 次」的解释是「**第 1 次和第 n+1 次请求间隔需要大于 30 秒**」（不是滑动窗口计数）。
- **接口形态**：**必须跑 OpenD 网关**（Win/Mac/CentOS/Ubuntu），OpenD「以**自定义 TCP 协议**的方式对外暴露接口……**该协议接口与编程语言无关**」。SDK 覆盖 **Python / Java / C# / C++ / JavaScript**。**JavaScript API 走 WebSocket 连 OpenD**（`FTWebSocket 中转服务`），可配 SSL + WebSocket 鉴权密钥；监听非本地时**交易接口必须配 RSA 私钥**（行情不受此限）。
  → **对 Node 而言这是 A 类里唯一「有官方 JS 路径」的**，但代价是**必须常驻 OpenD 进程**，且需要处理 protobuf/自签证书。
- **官方「坑」清单**：
  1. **反订阅至少要订阅满 1 分钟**才允许；订阅不足一分钟就断开连接，额度要等满 1 分钟才释放；
  2. **额度释放是「所有连接都反订阅」才生效**（A 连接反订阅了但 B 连接还在订阅 → 不释放）；
  3. 实时数据 `get` 接口**内置 3 秒等待逻辑**：先订阅再立刻 get，3 秒内没等到推送就返回空数据 → 表现为「响应有时很慢」；
  4. **行情权限会被其他终端「踢掉」**（与牛牛 APP 登录冲突）；
  5. 行情卡激活后必须**重启 OpenD** 才生效；
  6. OpenD 版本过旧会被**强制退出登录**（官方有 7.01 及以下版本停止服务的先例）；
  7. 行情服务器在腾讯云广州/香港；交易服务器按券商分布 —— **境内用户访问境外交易服务器有网络延迟**。
- **合规**：交易只能操作**本券商账户**（综合账户需指定 `acc_id`）。**是否禁止数据再分发：官方文档未见明文 → 未核实。**

### 3.3 恒生 PTrade —— **Node 不可用**

- **定位**（准官方：恒生 i私募 `isimu123.com/product-ptrade.html`，页脚 © hundsun.com）：「i私募专业交易系统软件（PTrade）」，面向**高净值个人客户及专业机构**，支持程序化策略交易、日内回转、策略模型交易，与极速柜台无缝对接。
- **形态**：客户端本地运行，**策略与回测部署在券商云端**（Docker 隔离、加密存储）；**实盘策略在云端跑，客户端关闭/掉线不影响执行**；回测期间客户端必须保持开启（非官方文档口径）。
- **接口形态（关键）**：**没有任何面向第三方程序的公开 REST API 或 SDK**。PTrade 的「开放面」只是**策略内可调用的 Python 函数库**（`get_history` / `get_snapshot` / `order` 等），**不是给外部程序调的 HTTP 接口**；**无官方 Node.js SDK** → **零依赖 Node 无法接入**。
- **门槛**：需在提供 PTrade 的券商开户并申请量化权限；**具体资金门槛/费用完全未核实** —— 所有门槛数字只见于叩富网/搜狐号/知乎等**非官方软文，不予采信**。
- **数据/复权**（非官方参考）：研究中/回测/交易可调 2005 年以来历史财务数据 + A 股/可转债/指数历史行情；`get_history` 支持**不复权/前复权/后复权/动态前复权**四种，但**回测撮合价用不复权价**；Level-2 **仿真环境不提供**；账户资金持仓约 **6 秒**同步；`run_interval` 最小 3 秒。
- **⚠️ 未核实且自相矛盾**：支持 Python 版本一说 3.5.2、一说 V202 为 3.11；是否仅支持 Windows（不支持 Mac）仅非官方说法。

### 3.4 长桥 LongPort OpenAPI —— **交易可纯 HTTP，行情不行**

> ⚠️ 方法学：`open.longportapp.com` 全站本次打不开，改用其**官方开发者文档源码仓库 `longportapp/developers`**（GitHub 描述 = "LongPort Developers Website"）与官方 SDK 仓库，来源等级仍为官方。

- **门槛**：实盘需 ① LongPort App 完成开户 ② 开发者平台认证获取令牌。**但官方 FAQ 明文：「一定要开通真实账户才能调用吗？不需要。平台提供模拟账户，无需开通真实证券账户即可完成行情与交易接口的开发调试」**（模拟账户支持港股/美股/A股实时行情 + 港美股基础交易）。
- **收费**：官方《平台介绍》**「LongPort 不针对接口服务额外收取开通或使用费用」**；行情订阅费另计（在 App「行情商城」购买）。**行情卡具体价格官方无数字 → 未核实。**
- **行情权限分级**（官方行情概览）：基础行情开通 OpenAPI 后**自动获得**（美/A股实时报价；**港股 BMP 约 15 分钟延迟且不支持推送**）；港股 **LV1 实时**需购买；**LV2**（买卖盘 depth + 港股经纪商队列 brokers）需买 LV2 卡；**美股盘前盘后已含在 US LV1 免费**。官方明确：**OpenAPI 行情权限与 App/PC/Web 完全独立**。
- **数据内容**：盘口 depth 官方响应示例为 `position 1..5` → **五档**（LV2 才有 depth/brokers）。K 线周期 1–240 分钟 + 日/周/月/季/年。
- **复权**：官方命名词典 `AdjustType` **只有两个值：0=不复权、1=前复权** → **没有后复权**。
- **历史深度（官方）**：港股日/周/月/年 K **2004-06-01 至今**、分钟 2022-09-28 至今；美股日线 2010-06-01 至今；**A 股日线 1999-11-01 至今**、分钟 2022-08-25 至今。**单次最多返回 1000 根。**
- **额度（官方具体数字）**：历史 K 线按自然月、按「标的只数」计（同标的一月内重复请求只算 1 只）：开户 **100**；总资产 ≥1 万 HKD → **400**；≥8 万 → **600**；≥40 万 或月交易笔数 >160 → **1000**；≥400 万 或 >1600 笔 → **2000**；≥600 万 或 >2500 笔 → **3000**。
- **限频（官方具体数字，官方《平台介绍·频率限制》）**：行情 API —— **一个账号同时只能建立 1 个长连接、最多同时订阅 500 个标的；1 秒内不超 10 次调用，并发请求数不超 5**；**历史 K 线接口 30 秒内最多 60 次**；交易 API —— **30 秒内累计不超 30 次，且两次调用间隔 ≥0.02 秒**。
- **Token 有效期**：官方《如何访问 API》—— **Access Token 有效期 3 个月**，失效可在开发者后台重置，失效前可调 refresh-token 刷新。
- **接口形态（关键结论）**：
  - 官方 SDK 覆盖 **Rust / Python(≥3.8) / Node.js(≥10) / Java(≥11) / C(≥C99) / C++(≥C++17) / Go + MCP**。
  - ⚠️ **有官方 Node.js SDK，但它是 napi-rs 原生扩展**（`package.json` 的 `napi.binaryName: longport`，targets = win32-x64 / linux-gnu / darwin）——**装的是预编译二进制，不是纯 JS**。
  - **交易/资产类可纯 HTTP**：官方给了完整 REST 约定 —— Base URL `https://openapi.longportapp.com`，**HMAC-SHA256** 签名（头 `X-Api-Key` / `Authorization` / `X-Timestamp` / `X-Api-Signature`），GET/POST + JSON，并有可照抄的签名函数与 `curl /v1/asset/stock`、`curl -XPOST /v1/trade/order` 示例。**另有 OAuth 2.0 路径**（`POST /oauth2/register` 自助注册 client_id，Bearer token，token 缓存在 `~/.longport/openapi/tokens/<client_id>`）。
  - **行情类不能纯 HTTP**：官方「接入方式」= ① **私有协议、长连接**（二进制）② SDK；业务数据用 **Protobuf** 序列化，行情 WS = `wss://openapi-quote.longportapp.com/v2`。
  - ✅ **不需要 OpenD 式常驻本地网关**（官方文档无此要求）。
- **合规**：**未核实**（API 用户协议/禁止数据再分发条款页打不开）。可核实的只有：行情权限与 App Key/Secret 绑定、交易权限与 Access Token/证券账号绑定、一个账号只能 1 个长连接。

### 3.5 老虎 TigerOpen —— **A 类里最接近「纯 HTTP 直连」**

> ⚠️ 方法学：`openapi.tigerfintech.com` 是 **API 端点而非文档站**（返回 404 `{"code":1000,...}`）；文档实际在 **`docs.itigerup.com`**（官方页面自述「Append .md to any documentation page URL」）。

- **门槛**：官方《简介·开通方法》—— 个人投资者 **完成线上开户与入金** → 访问 `developer.itigerup.com/profile` 申请认证 → 签 API 授权协议。《准备工作》原文：「开通 Open API **需要在老虎开户并入金**……注册开发者信息成功后只会返回**已成功入金**的资金账号和模拟账号」。**最低入金金额官方未给数字 → 未核实。**
- **收费**：官方《交易与行情费用》—— 通过 OpenAPI **交易无附加收费**（与 APP 一致）；**行情权限独立于 PC/APP 需单独购买**（互不抢占）。**港股股票/ETF 的 Level 1 免费。**
- **行情权限**：《行情权限与限制》—— 美股 L1 = Nasdaq Basic（实时报价+买卖报价+逐笔），**L2 = Nasdaq TotalView 40 档订单簿**；港股 **BMP = 仅手动刷新报价、无盘口/逐笔/经纪队列**，**L2 = 实时报价 + 买卖 10 档 + 逐笔 + 经纪队列**；美股期权 L1；期货 L2 含 10 档+逐笔。
- **历史数据 / 复权**：**日 K 完整且有不复权 + 前复权**（`QuoteRight.BR` 前复权为默认 / `NR` 不复权）；**周 K、月 K 只有不复权**；1/5/15/30/60 分钟 K 线**最近 10 年**；历史分时 2015-01 至今；逐笔仅实时最近 5000 条 + 历史最近 1 个交易日。**沪港通/深港通标的日 K 有不复权、前复权、后复权三种。** **接口直接返回复权后价格，不单独提供复权因子。**
- **⚠️ A 股覆盖有限**：官方支持市场表为**美国/香港/新加坡/澳大利亚**，**没有独立的 A 股市场**；A 股只能走**沪港通/深港通标的**。
- **额度（官方具体数字）**：历史 K 线按自然周、按「可拉取标的只数」，随总资产/成交额分级 —— 开通 API：股票/ETF **20**、期货 10、期权 10；总资产 >1 万 USD 或成交额 >10 万 USD → **200**/20/200；>5 万 USD 或 >50 万 USD → **500**/50/500；>50 万 USD 或 >200 万 USD → **1000**/100/1000；>100 万 USD 或 >500 万 USD → **2000**/200/2000。**30 天内重复请求同一 symbol 不重复计。** 订阅额度：标准 **20/100/500/1000/2000**、深度 **10/20/100/200/500**，分别独立计数。
- **限频（官方具体数字，《请求频率与限制》）**：按 **TigerId + 接口**独立计数、**60 秒滚动窗口**，三档 —— **高频 120 次/分**（21 个接口，含 `place_order`/`modify_order`/`cancel_order`/`order_no`/`quote_real_time`/`trade_tick`/`future_*`）、**中频 60 次/分**（63 个，含 **`kline`**/`quote_depth`/`brief`/`contract`/`assets`/`positions`）、**低频 10 次/分**（16 个，含 `kline_quota`/`grab_quote_permission`/`market_state`/`all_symbols`）。超限返回 **HTTP 429 + 业务码 5**；**持续超限可能被系统拉黑**。**下单+改单按 account 共享 5 次/秒。**
- **其他硬限制（官方 FAQ）**：`get_bars` 单次最多 **1200 条**；分钟线虽近 10 年，但**用 `begin_time/end_time` 区间查询时 1/5 分钟仅支持近 1 个月、15/30/60 分钟仅支持近 1 年**（更早须用 `date` 逐日查）；**行情设备访问权同时只能由一台设备持有**（多机需 `grab_quote_permission` 抢占）；订阅后需 ≥1 分钟才能退订；同一 Tiger ID 多长连接会踢掉旧连接（code=4001）。
- **密钥有效期**：签名认证（Tiger ID + RSA 私钥）**「私钥重新生成前持续有效」**；**OAuth2 一次授权最长 15 天**；**TBHK 牌照需 token，有效期 30 天**，SDK **默认不自动刷新**（需配 `token_refresh_duration`）。
- **接口形态（关键结论）**：
  - 官方 SDK 覆盖 **Python / Java / C++ / C# / TypeScript / Go / Rust** → **有官方 TypeScript SDK**（但 **OAuth2 仅 Python 与 Java 支持**）。
  - **服务端 = HTTP + RSA 签名 + `biz_content`**：官方 C# 协议文档给出请求体 `ApiMethodName` + `biz_content`（业务 JSON）+ `ApiVersion` + `Charset`(UTF-8) + **`SignType`=RSA** + `TigerId`/`Timestamp`/`Sign`/`DeviceId`，响应 `Code/Message/Timestamp/Sign`，`Code==0` 成功；端点 `openapi.tigerfintech.com`。**Node 内置 `crypto` 可做 RSA 签名** —— 但官方**未发布面向非 SDK 用户的完整签名串拼装规范**，所以「纯 HTTP 直连」是**工程可行、非官方背书**。
  - **实时推送不是 HTTP**：`PushClient` 用 **Protobuf over TLS 长连接**（STOMP）。
  - ✅ **不需要常驻本地网关**（官方文档未提及 OpenD 类进程）。
  - **IP 白名单为可选项**（《准备工作》配置表明确「**非必填**」）。
- **合规**：交易**限本人老虎账户**（官方：「目前老虎 API 支持操作用户 ID 下的**全部类型账户**」）。**禁止数据再分发的明文条款未核实。**

### 3.6 掘金量化（myquant）—— **Node 不可用**

- **门槛**：可免费注册；**免费版实时行情订阅仅 50 个标的**（官方原文「免费版目前只支持订阅 50 个标的，超过的不会返回，并且会提示 1202 报错」），**回测没有限制**；「实盘实时订阅本地 500 个，托管一般提供订阅全市场」。
- **数据内容/延迟**：支持国内 8 大交易所（上交所、深交所、中金所、上期所、大商所、郑商所、上海国际能源交易中心、广期所）。历史：tick 最早 **2022-08-10**、分钟最早 **2017-01-01**（60s/300s/900s/1800s/3600s）、**日频标的上市以来**。实时 tick 推送：沪深股票/基金/指数 **3 秒**，中金所/上期所等 **约 0.5 秒**。
- **重要上限**：**单次取数上限 33000 根**（1 分钟 bar 为基准；tick 最多 33000 条且只能取**最近 3 个月**）；**股票不提供 60s 以下频率的历史**（如 30s）；**不支持周线/月线/年线**（需自行合成）。
- **复权**：`history` 用**定点复权**，需同时传 `adjust=ADJUST_PREV` 与 `adjust_end_time`；复权因子 16 位小数。**回测推送的复权基准是回测结束时间**，所以和行情软件的「前复权到今天」对不上 —— 官方明确列为常见问题。
- **流控（官方表格，节选）**：`get_fundamentals` / `get_fundamentals_n` **5min/10 次、日封顶 2000 次**；多数通用/增值接口 **5min/1000 次、日封顶 5 万次**；`stk_get_finance_prime_pt` 等 **5min/60 次**。日级总封顶按数据包分类（通用 60 万次、股票 159.4 万次等）。
- **接口形态**：**SDK 只有 Python / C++ / Matlab / C#，无 JavaScript、无 HTTP** → **Node 用不了**。
- **数据更新时间**：tick/分钟 bar 实时；**日线当天 19:00 左右**；主力合约 20:00 左右；市场指标次日 6:00 左右。→ **收盘后立刻取当日日线会取不到。**

### 3.7 CTP（上期技术，期货为主）—— **Node 不可用**

- **官方定位**（上期技术官网 `shfe.cn/sfit/...`）：「上期技术综合交易平台（CTP）系列产品**为期货经纪公司**提供国内期货与证券及衍生品的交易、风控、结算等业务的解决方案」→ **官方口径的客户是期货公司（会员），不是直接面向个人**。
- **官方性能数字**：2023 年底信创版本支持 **10 万笔/秒**请求响应、**日委托支持 1 亿笔**、**单个前置支持 5 万客户同时在线**；提供 **FIX 协议网关**。**CTPII Mini** 面向专业客户/做市商。
- **收费**：官网存在 **「CTP系列软件产品定价」/「CTP Mini软件产品定价」** 页面（2025-02-20）→ **软件是向期货公司收费**。**具体金额未核实。**
- **SimNow 模拟环境**（上期所投教网 `edu.shfe.cn`）：「SimNow 是上海期货交易所全资子公司**上期技术公司**专为投资者打造的期货模拟仿真交易平台」，已支持**国内各期货交易所的商品期货业务以及上期所的期权业务**。注册流程官方写明：手机号 + 图形验证码 → 填账户信息 → **选择「标准CTP」项** → 短信验证码 → 下载终端登录。**官方页面未提任何费用/入金/资金门槛。**
- **是否必须经期货公司开户**：真实交易必须走期货公司（前置/席位由会员提供，需 BrokerID、前置地址、AppID、AuthCode）；**SimNow 用于模拟，无需真实开户**。
- **程序化交易报备**：上期所官网有 **《上海期货交易所程序化交易管理办法》发布公告**（`shfe.com.cn/publicnotice/notice/202508/t20250808_828602.html`）与 **「程序化交易报备指引」** 栏目 → **程序化交易需按交易所规则报备**。【具体材料/阈值未核实】
- **接口形态（关键）**：**C++ 原生库（MdAPI 行情 / TraderAPI 交易，回调式，.dll/.so）**，**无官方 REST/HTTP、无官方 Python/Node SDK**。
  ⚠️ **诚实说明**：`www.sfit.com.cn` 与 CTP 官方 API PDF 本次**均不可达**，故 **CTP 字段级 API 细节标「未核实」**；「必须自己写一个常驻本地 C++ 程序」是 CTP 架构的固有事实（它本身就是本地进程）。
- **行情内容**：MdAPI 推送 tick 快照（含五档），**不提供历史 K 线**（历史需自己落库或另找源）—— 【架构判断，未能从官方 PDF 亲自核实 → 未核实】。

---

## 4. 来源清单

**官方文档（本次 web_fetch 成功打开）**
- 迅投：<https://dict.thinktrader.net/nativeApi/start_now.html>（快速开始）、<https://dict.thinktrader.net/nativeApi/xtdata.html>（行情模块/请求限制/复权类型）、<https://dict.thinktrader.net/nativeApi/question_function.html>（官方坑清单）
- 富途：<https://openapi.futunn.com/futu-api-doc/intro/intro.html>（介绍/SDK 语言）、<https://openapi.futunn.com/futu-api-doc/intro/authority.html>（权限与额度）、<https://openapi.futunn.com/futu-api-doc/intro/fee.html>（费用）、<https://openapi.futunn.com/futu-api-doc/quick/opend-base.html>（OpenD 配置）、<https://openapi.futunn.com/futu-api-doc/qa/quote.html>（限频/反订阅/档位/复权）、<https://openapi.futunn.com/futu-api-doc/qa/other.html>（WebSocket/RSA）
- 掘金：<https://www.myquant.cn/docs2/>（支持中心总览）、<https://www.myquant.cn/docs2/faq/数据问题.html>（数据范围/流控表/复权）
- 东财官方付费：<https://quantapi.eastmoney.com/>（Choice 量化接口，含流量查询概念）
- 长桥 LongPort（官方文档源码仓库，因官网 `open.longportapp.com` 不可达）：[平台介绍/频率限制/费用](https://raw.githubusercontent.com/longportapp/developers/main/docs/zh-CN/docs/index.md)、[如何访问 API（REST+HMAC 签名+Token 3 个月）](https://raw.githubusercontent.com/longportapp/developers/main/docs/zh-CN/docs/api-reference/how-to-access-api.md)、[行情概览（权限分级）](https://raw.githubusercontent.com/longportapp/developers/main/docs/zh-CN/docs/quote/overview.md)、[FAQ 通用（模拟账户）](https://raw.githubusercontent.com/longportapp/developers/main/docs/zh-CN/docs/qa/general.md)、[FAQ 行情（令牌桶）](https://raw.githubusercontent.com/longportapp/developers/main/docs/zh-CN/docs/qa/quote.md)、[历史 K 线+额度](https://raw.githubusercontent.com/longportapp/developers/main/docs/zh-CN/docs/quote/pull/history-candlestick.md)、[盘口五档](https://raw.githubusercontent.com/longportapp/developers/main/docs/zh-CN/docs/quote/pull/depth.md)、[命名词典 AdjustType](https://raw.githubusercontent.com/longportapp/developers/main/docs/zh-CN/docs/quote/objects.md)、[SDK README](https://raw.githubusercontent.com/longportapp/openapi/main/README.md)、[Node.js SDK README](https://raw.githubusercontent.com/longportapp/openapi/main/nodejs/README.md)
- 老虎 TigerOpen（官方文档域 `docs.itigerup.com`，页面自述「append .md」）：[简介/开通方法](https://docs.itigerup.com/docs/intro.md)、[准备工作（开户入金/私钥/IP 白名单）](https://docs.itigerup.com/docs/prepare.md)、[认证方式（私钥长期/OAuth2 15 天）](https://docs.itigerup.com/docs/authentication.md)、[行情权限与限制（额度表）](https://docs.itigerup.com/docs/permission.md)、[请求频率与限制（120/60/10）](https://docs.itigerup.com/docs/ratelimit.md)、[交易与行情费用](https://docs.itigerup.com/docs/fee.md)、[FAQ](https://docs.itigerup.com/docs/faq.md)、[请求响应与操作名（biz_content/RSA）](https://docs.itigerup.com/docs/api-reference-cs.md)
- 恒生 PTrade（准官方产品页，页脚 © hundsun.com）：<https://www.isimu123.com/product-ptrade.html>
- CTP/上期技术（上期所官方域）：[CTP 软件主用（产品定位+性能数字）](https://www.shfe.cn/sfit/memberbusiness/ctpsoftwareproduct/ctpsoftwaremain/)、[产品及服务定价目录](https://www.shfe.cn/sfit/memberbusiness/productandservice/)、[SimNow 官方使用指南](https://edu.shfe.cn/home/simulate/simnow.html)、[《上海期货交易所程序化交易管理办法》发布公告](https://www.shfe.com.cn/publicnotice/notice/202508/t20250808_828602.html)、[程序化交易报备指引](https://www.shfe.com.cn/services/trading/programtrading/)

**开源项目**
- pytdx：<https://github.com/rainx/pytdx>（纯 Python、心跳/连接池/failover、合规声明）
- node-tdx-market：<https://www.npmjs.com/package/node-tdx-market>（Node/TS 的 TDX 客户端，MIT，端口 7709/7727，单次≤800 根）

**本机实测（2026-09-25，Node `fetch` / 裸 TCP）**
- 腾讯 `qt.gtimg.cn`、`proxy.finance.qq.com`、`web.ifzq.gtimg.cn` —— 免 Referer，200
- 新浪 `hq.sinajs.cn`（无 Referer 403 / 有 Referer 200）、`vip.` 与 `money.stock.finance.sina.com.cn`（200，免 Referer）
- 东财 `datacenter-web`（200）vs `push2` / `push2his` / `push2delay` / `82.push2`（全部连不上）
- 同花顺 `d.10jqka.com.cn`（200 JSONP）、问财（403）
- 集思录 `cb_list`（200 但 body 长度 0）
- 雪球（阿里云 WAF，两步取 cookie 后仍 400016）
- 通达信服务器 5 个：2 个 TCP 握手成功、3 个 timeout

**本仓互证**
- `src/fetch/history_backfill.js:150`（东财 push2 持续 `socket hang up` 的原始记录）
- `src/server/snapshot_core.js:53`（`PUSH2_HOSTS` 多域名轮询表）
- `src/fetch/bars_fetch.js:96,104,110-114,123,127`（北交所 `bj` 前缀坑、腾讯主源、行格式「开收高低」、新浪兜底与量纲换算）
- `src/core/futures_core.js:4`（新浪期货字段布局不统一）
- `docs/中线独立策略设计.md` §70、`docs/roadmap.md` §六十（腾讯日 K 上限；本次复测精确为 **640 根**，且超阈值静默返回 0）

---

## 5. 不确定 / 未核实清单（**不要当事实用**）

| # | 未核实项 | 说明 |
|---|---|---|
| 1 | **迅投 QMT 的资金门槛/是否收费** | 官方文档未给。网传「50 万」等**全部来自叩富网等券商客户经理软文，非官方**。确定的是需券商开户 + 单独开程序化交易权限。 |
| 2 | **恒生 PTrade 的全部官方门槛** | 没有任何官方页面给出数字（资金门槛/费用/是否必须申请量化权限均无官方明文）。网传数字全部来自叩富网/搜狐号/知乎等**非官方软文**。**官方 API 文档站点 URL 也未找到。** |
| 3 | **PTrade 支持的 Python 版本 / 是否必须 Windows** | 非官方文档自相矛盾（一说 3.5.2、一说 V202 为 3.11）；「仅支持 Windows」仅非官方说法。 |
| 4 | **长桥 LongPort 的 API 用户协议 / 禁止数据再分发条款** | `open.longportapp.com` 整站本次不可达，**协议条款未读**；「是否只能交易本券商账户」亦无官方明文（但权限与证券账号绑定）。 |
| 5 | **长桥行情卡（港股 LV1/LV2）的具体价格** | 官方只写「在 App 行情商城购买」，**无数字**。 |
| 6 | **老虎 TigerOpen 的最低入金金额** | 官方只写「开户并入金」，**未给金额**。 |
| 7 | **老虎行情权限的具体价格** | 官方只给购买路径（`docs.itigerup.com/docs/fee.md`），**无数字**。 |
| 8 | **老虎面向非 SDK 用户的完整签名串拼装规范** | 官方只给了 C# SDK 层的请求体字段模型；**未发布裸协议的完整 wire 规范** → 「纯 HTTP 直连」是工程可行但**非官方背书**。 |
| 9 | **老虎是否禁止数据再分发** | 官方文档未见明文条款。 |
| 10 | **CTP 的字段级 API 细节** | `www.sfit.com.cn`（含 CTP 官方 API PDF）本次**均不可达**；相关细节依据的是期货公司镜像页与搜索片段，**非上期技术官网**。 |
| 11 | **CTP 软件定价金额 / 程序化交易报备的具体材料与阈值** | 官网有定价页与报备指引栏目（**存在性已核实**），但**正文未读到数字/清单**。 |
| 12 | **CTP 行情是否含历史 K 线** | 「MdAPI 只推 tick 快照、不提供历史 K 线」是**基于架构的判断**，未能从官方 PDF 亲自核实。 |
| 13 | **迅投 QMT 的硬性 QPS 限制** | 官方只给「单股订阅不宜超过 50」的软建议，**未给 QPS 数字**。 |
| 14 | **富途是否禁止数据再分发** | 官方文档未见明文；且「API 行情权限与 APP 不完全一样」本身是一层限制。 |
| 15 | **QMT 行情是否禁止再分发** | 官方文档未见明文。 |
| 16 | **通达信行情服务器的官方性** | 这些服务器**没有官方文档、没有服务承诺、没有 SLA**；pytdx README 明说「不对外提供服务」「机构请不要使用此代码」。实测 5 个里 3 个不通。 |
| 17 | **东财 `push2` 不可达是「地域性」还是「服务端长期行为」** | 本机 + 本仓生产注释双重印证存在，但**未能确定触发条件**（是否与出口 IP、运营商、时段有关）。落地前建议在**目标部署机**上复测。 |
| 18 | 掘金**仿真/实盘**的具体开通门槛与费用 | 免费版 50 标的的流控已核实，但**实盘/托管版的门槛与价格未核实**。 |
| 19 | 各家的**商用/再分发授权**边界 | 均未读服务协议，落地前需自行确认。 |
| 20 | 迅投 Python 支持版本口径 | 快速开始页写 3.6–3.12，常见问题页写 3.6–3.11，**官方两页不一致**。 |

### 5b. 方法学限制（声明清楚，便于复核）
- **长桥**：官网 `open.longportapp.com` 不可达 → 改用其**官方开发者文档源码仓库 `longportapp/developers`**（GitHub 描述 = "LongPort Developers Website"）与官方 SDK 仓库 `longportapp/openapi`。**来源等级仍为官方**，但不是渲染后的官网页面。
- **老虎**：`openapi.tigerfintech.com` 是 **API 端点不是文档站**（404 `{"code":1000,...}`）→ 改用官方文档域 **`docs.itigerup.com` 的 `.md` 端点**（官方页面自述「Append .md to any documentation page URL」）。**来源等级仍为官方。**
- **PTrade**：只有产品页是准官方（恒生 i私募，页脚 © hundsun.com）；`hundsun.com` 主页是 SPA 空壳。**其余全为非官方。**
- **CTP**：`sfit.com.cn` 与官方 PDF 不可达 → 只能引上期所域（`shfe.cn` / `shfe.com.cn` / `edu.shfe.cn`）的公开页面。**字段级细节未核实。**

---

## 6. 给「零依赖 Node.js 项目」的落地建议

| 需求 | 建议 | 理由 |
|---|---|---|
| **A 股实时快照（五档）** | **腾讯 `qt.gtimg.cn`** | 唯一免 Referer + 带五档 + 支持批量多码；一行多码可大幅降低请求数 |
| **A 股日 K（短历史、要前复权）** | **腾讯 `newfqkline`（qfq）** | 直接给前复权，免自己算复权因子 |
| **日 K 兜底 / 期货 / 外汇 / 美股** | **新浪 `hq.sinajs.cn`（必须带 Referer + GB18030 解码）** | 一个端点覆盖最多市场；但**不复权**且量纲是「股」，跨源比价前必须归一化 |
| **长历史（不复权可接受）** | **新浪 `getKLineData`**（`datalen` 拉满 → **上市以来全历史，1991 年上市的股可拿 8400+ 根**） | 本机实测平安银行 8444 根回到 1991-04-03；**免费且免 Referer**，不需要为长历史付费 |
| **长历史 + 复权** | **新浪 `getKLineData`（长，不复权）+ 免费复权因子**（见 §2.8：腾讯 qfq/不复权相除反推，或东财 `RPT_SHAREBONUS_DET` 分红送配自算） | **纯免费即可构造**；付费方案（Tushare/baostock）只在「不想自己实现复权算法」时才必要 |
| **非实时结构化数据（财报/龙虎榜）** | **东财 `datacenter-web`** | 实测 200 可用，且本仓已在用 |
| **可转债 / 自然语言选股** | **放弃直连** | 集思录静默空响应、问财 403、雪球 WAF |
| **需要 tick/分笔（而非快照）** | **腾讯/新浪都不给** → 只能考虑 `node-tdx-market`（装 npm 包，灰色地带）或掘金/QMT 旁路 | 这是免费 HTTP 源的**能力边界** |
| **实盘交易（真要下单）** | 想零依赖 Node → **老虎**（HTTP+RSA，但需开户入金、A 股仅沪港通标的）或**长桥**（交易类可 HTTP，模拟账户免开户）；只想港美股行情 → **长桥**（官方 Node SDK，但是原生二进制） | 都要券商侧开户/授权；**都不能进零依赖服务进程当行情主源** |
| **实盘交易（券商托管策略）** | **PTrade / QMT / 掘金** | 都是券商侧 Python/C++ 环境，**Node 无法直接调用**，只能当旁路 |

**一句话**：**B 类里只有腾讯系和新浪系可以当主链路**；两者互补（腾讯=短+前复权+五档快照，新浪=长+不复权+多市场覆盖），合起来能覆盖「实时快照 + 五档 + 分钟/日线 + 上市以来全历史」，**仍给不了 tick（分笔）和可转债**。
**A 类里没有「零门槛 + 零依赖 + 纯 HTTP」的选项**：最接近的是**老虎**（HTTP+RSA，但要开户入金、A 股仅沪港通标的）和**长桥**（交易可 HTTP、行情走 WS+Protobuf、模拟账户免开户）；富途/QMT/掘金/PTrade/CTP 都要求常驻网关或专属运行时。
