# 龙虎榜 / 涨停板拆分方案（2026-11-07）

> 现状：`/lhb` 一个页面同时放「涨停板」与「龙虎榜」两大块，标题也是「龙虎榜 · 涨停板」。
> 目标：拆成两个**独立页面** —— `/lhb`（龙虎榜）与 `/limitup`（涨停板），共享同一份 `/api/lhb` 数据与
> 同一份页面脚本（用页面级 `data-lhb-page` 选择要渲染的块），**不复制业务逻辑**。

## 1. 页面划分

| 页面 | 路由 | 标题 | 内容 |
|---|---|---|---|
| 龙虎榜 | `/lhb` | 🐲 龙虎榜 | 龙虎榜表（`lhbTbl`，含机构净买过滤）、近 5 日情绪（`seriesTbl`，含 lhb 列）、龙虎榜家数 KPI（`kLhb`，涨停家数作背景 `kZt`） |
| 涨停板 | `/limitup` | 🔥 涨停板 | 情绪与推演（`moodBox`）、连板梯队（`ladder`）、晋级漏斗（`promBox`）、晋级概念（`conceptBox`）、龙头候选（`leaderTbl`）、涨停池（`ztTbl`）、炸板池（`zbTbl`）、近 5 日情绪（`seriesTbl`） |

**共享**：`/api/lhb`（不拆端点，避免两次抓取与两套口径）；`public/js/lhb_app.js`（页面模式）；
`public/css/lhb.css`（样式）；顶部 `tabs.css` 四项 tab。

## 2. 页面模式（不做第二份渲染代码）

- `<body data-lhb-page="lhb">` / `<body data-lhb-page="limitup">`。
- `lhb_app.js` 读取 `document.body.getAttribute("data-lhb-page")`：
  - 只绑定本页存在的控件（`q/btnRefresh/btnTheme` 恒有；`onlyOrg` 仅 LHB；`onlyProm/onlyHigh/mode*/ld*` 仅涨停板）。
  - 只渲染本页存在的挂载点（`$` 取不到就跳过；`renderTable` 对 `null` 直接返回）。
  - KPI 只写存在的 `id`（LHB 页无 `kZb/kSeal/...` 时跳过）。
- 两页共用 `load()` / `renderKpis()` / `renderAll()`；**不改 `/api/lhb` 的字段或口径**。

## 3. 路由与登记

- `server.js`：`/limitup` → `/limitup.html`；`isPage` 加 `/limitup`；`STATIC_ALLOW` 加 `limitup.html`。
- `pack_deploy` FRONTEND 加 `public/limitup.html`；`sw.js SHELL` 加 `./limitup.html`（CACHE 升 v153）。
- `tabs.css` 四项：产业链看板 / 隔夜美股 / **龙虎榜** / **涨停板**；四页各自 active。
- 主看板 LHB 按钮标题去掉「· 涨停板」；移动端保留现有入口，后续再议。

## 4. 验收

- `node test/test_lhb.js`：
  - `lhb.html` 有 `lhbTbl/seriesTbl`，不再有涨停板块；`limitup.html` 有 `moodBox/ladder/promBox/conceptBox/leaderTbl/ztTbl/zbTbl`；
  - 两页 `body data-lhb-page` 正确；四页 tab 四项且 active 正确；
  - `/limitup` 路由、`STATIC_ALLOW`、pack、SW 五处登记；
  - 原 API/纯函数断言不变。
- `node test/test_dashboard.js`、`node test/page_probe.js`（/lhb、/limitup，桌面+手机）、`npm run check`、`pack --check`。
- 真实服务：两页都 200、控制台 0、无横向溢出；`/api/lhb` 只抓一次/页。

## 5. 风险与回滚

- 共享脚本按挂载点渲染，缺元素即跳过（不抛错）；新页漏挂载点只会少一块，不会整页白屏。
- 回滚：删除 `/limitup` 路由与 `limitup.html`，恢复 `lhb.html` 的块；`lhb_app.js` 的守卫是向后兼容的（旧单页仍可全渲染）。
- **不改** API 字段、不改取数/缓存、不改榜单口径。
