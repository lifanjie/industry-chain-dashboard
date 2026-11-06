# H7b 前瞻复核预注册（2026-11-06，**先写后跑**）

> H7b 在 2023-06~2024-03 的留出上 passed（Brier +6.9%，ECE 3.2pp，n=1290）。本文件把它冻结，**只做前瞻**：
> 2026-11-09 起每个交易日 21:00 用**同一张概率表**（`data/lhb/prob_eval.json`）给当日 `streak≥2` 涨停股记概率，
> 次日用当天涨停池打 hit；累计 100 个交易日/500 行后按同一套判据复核。**不重新拟合、不改分箱、不改 α。**

## 一、口径（冻结）

- 概率表：`data/lhb/prob_eval.json`（`status=passed`，2023-06-01~2024-03-31，`streak×oneWord`，Laplace α=1）。
- 每日预测：`data/lhb/prob_forward/YYYYMMDD.json`，行 = 当日涨停池里 `lbc≥2` 的票；
  `p` 取表里精确格，`n<20` 的格子仍记 `p` 但页面不显示百分数；1 板不记。
- 标签：**下一交易日**该代码是否仍在涨停池（`store.load(next).zt.rows`）。
- 第一次抓取：**2026-11-06 盘后**，11 行；11-09 盘后打标；11-09 起每天继续。
- 抓取入口：`lhb_archive.captureDay(..., syncHistory:true)` 末尾调用 `lhb_prob_monitor.capture`（失败不影响存档）。

## 二、通过线（与 H7b 相同，先写死）

累计到 **≥100 个交易日且有 hit 的行 ≥500** 后：

1. Brier 相对“H7b 表全局常数概率”改善 **≥5%**；
2. ECE（10 桶、按样本加权）**≤5pp**；
3. 两半 Brier 改善**同为正**。

未到 100 天/500 行 ⇒ `collecting`，只报进度，不判 pass/fail。

## 三、禁止

- 不把前瞻数据拿回去重拟合/改分箱/改 α；
- 不因为前瞻 Brier 变差就删表/换 H4 的 47% 冒充；
- 不把 `p` 当交易建议（日线口径、无题材/封单、当前上市样本、幸存者偏差）。

## 四、判据命令

```bash
node src/server/lhb_prob_monitor.js --capture --day=2026-11-06 --apply
node src/server/lhb_prob_monitor.js --eval --json
node test/test_lhb.js
npm run check
```

## 五、当前状态

- 2026-11-06：首次 capture **11 行**，尚无 hit；`--eval` 报 `collecting 0/100 天`。
- 2026-11-09 起每交易日自动 capture/label；满 100 天后跑 `--eval` 看 `passed/failed`。
