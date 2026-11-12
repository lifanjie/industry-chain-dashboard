# FTShare 免费版可用接口清单（166 项）

> 2026-11-07 实测确认。API Key 通过请求头 `FTSHARE_API_KEY` 传递。
> Base URL: `https://market.ft.tech/gateway/`
> Python SDK: `pip install ftshare` → `ft.market_api()`
> 进阶版/专业版接口（如 `stock_minute_seal`、`limit_up_briefs`、`auction_results`）免费版返回 403 或空数据。

## 股票数据

| 接口 | SDK 方法 | 备注 |
|---|---|---|
| 股票复权因子 | `stock_adjust_factor` | |
| 大宗交易 | `block_trades` | |
| 北交所映射 | `bse_mapping` | |
| 股票K线 | `stock_candlesticks` | |
| 融资融券明细 | `margin_trading_details` | |
| 交易所融资融券汇总日度 | `exchange_margin_summaries` | |
| 股票IPO | `stock_ipos` | |
| 股票筛选 | `stock_filter` | |
| 股权质押明细 | `stock_pledge_detail` | |
| 股权质押汇总 | `pledge_summary` | |
| 限售解禁 | `stock_unlock` | |
| 股东人数 | `stock_holders_number` | |
| 股东增减持 | `stock_share_chg` | |
| 股票基础信息 | `stock_description` | |
| 公司列表 | `company_list` | |
| 互联互通成份 | `stock_connect_members` | |
| 风险警示股 | `risk_warning_stocks` | |
| 停牌列表 | `suspension_list` | |
| A股行情列表 | `stock_realtime_list` / `stock_daec_stocks` | |
| 标的昨收价 | `stock_prev_close` | |
| 市场行情快照 | `stock_market` | |
| 十大流通股东 | `stock_float_holders` | |
| 十大股东 | `stock_holders` | |
| 龙虎榜明细 | `abnormal_trading_details` | ⭐ 打板核心 |
| 龙虎榜总览 | `abnormal_trading_overview` | ⭐ 打板核心 |
| 交易日历 | `trading_calendar` | |
| 涨跌停池 | `limit_list` | ⭐ 打板核心（含封单金额/炸板次数/首封时间） |
| 股票资金流向 | `stock_capital_flows` | |
| 北向资金交易 | `northbound` | |
| 南向资金交易 | `southbound` | |
| 涨跌停价 | `stk_limit` | |
| 股票历史列表 | `stock_history_list` | |
| 股票曾用名 | `namechange` | |
| 上市公司管理层薪酬 | `stk_manager_pay` | |
| 上市公司管理层持股 | `stk_manager_hold` | |
| 上市公司管理层 | `stk_managers` | |
| 股票列表 | `stock_list` | |
| AH股对比 | — | 待确认方法名 |
| 董监高持股变动 | `stock_ggmx` | |
| 报告公告列表 | `report_announcement_list` | |
| 单标的连续竞价成交量 | `stock_intraday_auction_volume_symbol` | |
| 股票日K快照 | `stock_candlesticks_daily` | |
| A股代码变更 | `stk_code_change` | |
| A股状态变更 | `stk_status_change` | |
| 第N个交易日 | `nth_trade_date` | |
| 股票历史ST状态 | `stock_st_history` | |
| 招股书列表 | — | 待确认方法名 |
| A股代码变更时间线 | `stk_code_change_timeline` | |
| 东方财富个股估值 | `eastmoney_stock_valuation` | |
| 东方财富市场估值 | `eastmoney_market_valuation` | |
| 东方财富个股资金流 | `eastmoney_stock_flow` | |
| 东方财富大盘资金流 | `eastmoney_dapan_flow` | |
| 东方财富股票排名 | `eastmoney_rank` | |
| 同花顺个股资金流日度 | `ths_stock_daily_flow` | |
| 雪球股票排名 | `xueqiu_rank` | |
| 同花顺热榜 | `ths_hot_list` | |
| 同花顺行业成分股列表 | `ths_industry_constituents` | |
| 同花顺板块列表 | `ths_board_list` | |
| 同花顺板块成分股 | `ths_board_constituents` | |

## 财务数据

| 接口 | SDK 方法 |
|---|---|
| A股资产负债表 | `balance` |
| A股现金流量表 | `cashflow` |
| A股利润表 | `income` |
| 股票分红记录 | `stock_dividends` |
| 业绩快报 | `earnings_reports_paginated` |
| 业绩预告 | `performance_forecasts_paginated` |
| 一致行动人明细 | `yzxdr_detail` |

## 商誉专题

| 接口 | SDK 方法 |
|---|---|
| 商誉行业 | `goodwill_industry` |
| 商誉市场总览 | `goodwill_market_overview` |
| 商誉预测 | `goodwill_predict` |
| 商誉个股明细 | `goodwill_stock_detail` |
| 商誉减值 | `goodwill_stock_impairment` |

## 千股千评

| 接口 | SDK 方法 |
|---|---|
| 千股千评意愿度 | `stock_comment_desire_em` |
| 千股千评 | `stock_comment_em` |
| 千股千评关注度 | `stock_comment_focus_em` |
| 机构参与度 | `stock_comment_org_participate_em` |
| 千股千评评分 | `stock_comment_score_em` |

## 重大合同 / 股东大会

| 接口 | SDK 方法 |
|---|---|
| 重大合同 | — |
| 重大合同按标的 | — |
| 重大合同汇总 | — |
| 股东大会 | — |

## 基金数据

| 接口 | SDK 方法 |
|---|---|
| ETF复权因子 | — |
| 基金列表 | — |
| 基金基础信息 | — |
| 基金总览 | — |
| 基金支持标的 | — |
| 基金分类 | — |
| 基金新发 | — |
| 基金公司 | — |
| ETFK线 | — |
| 基金经理任职关系 | — |
| 基金净值明细 | — |
| 基金持仓明细 | — |
| 基金份额 | — |
| 基金资产配置 | — |
| 基金收益 | — |
| 基金费率 | — |
| 基金持有人结构 | — |
| 基金净值收益表现 | — |
| 基金风险等级 | — |
| 东方财富ETF资金流 | `eastmoney_etf_flow` |

## 指数数据

| 接口 | SDK 方法 |
|---|---|
| 指数基础信息 | — |
| 中证指数描述列表 | — |
| 申万行业总览 | — |
| 指数K线 | — |
| 申万行业成份股历史 | — |
| 指数权重列表 | — |
| 指数权重汇总 | — |
| 申万行业日度指标 | — |
| 温州民间融资综合利率指数日度 | — |
| 通达信板块指数最新快照 | `tdx_board_index` |
| 全球指数日K线 | — |
| 恒生指数每日权重 | `hsi_daily_weight` |
| 申万指数历史分钟K线 | — |

## 板块数据

| 接口 | SDK 方法 |
|---|---|
| 通达信板块日线 | `tdx_board_daily` |
| 东方财富概念板块 | `eastmoney_concept_boards` |
| 东方财富板块成分股 | `eastmoney_board_constituents` |
| 东方财富板块日线OHLC | `eastmoney_board_daily_kline` |
| 东方财富板块资金流 | `eastmoney_sector_flow` |
| 同花顺板块K线 | `ths_board_kline` |
| 同花顺概念板块资金流日度 | `ths_concept_daily_flow` |
| 同花顺行业板块资金流日度 | `ths_industry_daily_flow` |
| 通达信板块成分股最新快照 | `tdx_board_members` |
| 同花顺全板块K线 | `ths_all_board_kline` |
| 东方财富全板块日线OHLC | `eastmoney_all_board_daily_kline` |

## 期货数据

| 接口 | SDK 方法 |
|---|---|
| 中国期货基础数据 | — |
| 中国期货列表 | — |
| 东方财富期货持仓 | — |
| 期货合约涨跌停价 | — |
| 南华期货指数日K线 | — |
| 期货每日结算参数 | — |
| 期货主要品种交易周报 | — |
| 期货仓单日报 | — |
| 东方财富期货龙虎榜 | — |
| 期货合约历史K线 | — |

## 宏观经济

| 接口 | SDK 方法 |
|---|---|
| CPI | — |
| GDP | — |
| 货币供应 | — |
| PMI | — |
| PPI | — |
| 社融信贷 | — |
| 贵金属价格 | — |
| LPR | — |
| 进出口 | — |
| 财政收入 | — |
| 固定资产投资 | — |
| 工业增加值 | — |
| 社零 | — |
| 存款准备金率 | — |
| 税收 | — |
| 美国经济指标 | — |

## 利率 / 债券

| 接口 | SDK 方法 |
|---|---|
| 中债收益率曲线日度 | — |
| HIBOR日度利率 | — |
| 国际基准利率日度 | — |
| SHIBOR日度利率 | — |
| SHIBOR报价日度 | — |

## 可转债

| 接口 | SDK 方法 |
|---|---|
| 可转债历史K线 | — |
| 深交所可转债匹配成交 | — |
| 深交所可转债协议成交 | — |
| 深交所可转债定向成交 | — |
| 可转债列表 | — |

## 其他

| 接口 | SDK 方法 |
|---|---|
| 百度财经日历 | — |
| 华尔街见闻财经日历 | — |
| 东方财富美股日OHLC | — |
| 东方财富美股列表 | — |
| 东方财富股东增减持 | `stock_ggcg_em` |
| 上金所现货品种 | — |
| 股指期货与指数深度行情 | — |

## ⚠ 进阶版/专业版接口（免费版不可用）

以下接口免费版返回 HTTP 403 或空数据：

| 接口 | SDK 方法 | 版本要求 |
|---|---|---|
| 股票分钟封单金额 | `stock_minute_seal` | 进阶版 |
| 涨停简报 | `limit_up_briefs` | 进阶版 |
| 涨停对外归因报告 | `limit_up_public_report` | 进阶版 |
| 涨跌停事件时间线 | `limit_event_timeline_3s` | 进阶版 |
| 集合竞价结果 | `auction_results` | 进阶版 |
| 连续竞价成交量（全市场） | `stock_intraday_auction_volume` | 进阶版 |
| K线形态标注 | `kline_pattern_annotations` | 进阶版 |
| A股新闻情绪因子 | `ashare_news_sentiment_factors` | 进阶版 |
| 消息量价共振 | `news_reaction_snapshot` | 进阶版 |
| 信号最新快照 | `stock_signal_latest_snapshot` | 进阶版 |
| 供应链系列 | `supply_chain_*` | 进阶版 |

## 本看板已接入的 FTShare 接口

| 模块 | 接口 | 用途 |
|---|---|---|
| `src/fetch/seal_minute.js` | `limit_list` (limit_type=up) | 涨停封单金额/炸板次数/首封时间 → enrichIntent |
| `src/fetch/ftshare_source.js` | 分页客户端（唯一实现） | Key / 超时 / 单页重试 / 到齐断言；`--check` 自检 |
| `src/fetch/ftshare_flow.js` | `eastmoney-stock-flow` | **全市场当日资金流**（实测与东财 `f62/f184/f66` 60/60 逐字段相等）；只补 `mainFlow` 为空的行 |
| `src/fetch/ftshare_boards.js` | `eastmoney-sector-flow` | **板块资金流**（1,058 板块，同口径）；⚠ 无 `chg/upN/dnN/leader`，降级时界面披露 |
