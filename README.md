# 产业链每日监控看板 · Industry Chain Dashboard

零 npm 依赖的 Node 单进程看板：**收盘链**抓取并冻结行情/业绩/事件/筹码/资金流，**选股核心**每天算出
短线榜与中线榜，浏览器端（桌面 + 手机）实时展示，可选推送与 AI 助手接口。

- 运行环境：Node ≥ 18（开发与验证用 v25），**只用内置模块**（http/https/crypto/zlib/fs/vm/path）
- 部署形态：单进程 + systemd，nginx 反代；数据全部落在 `data/`
- 方法与结论：见 `docs/methodology.md`（口径与规律）、`docs/roadmap.md`（逐轮日志与实测数字）

## 目录结构

```
industry-chain-dashboard/
├─ server.js              # 入口：HTTP + 静态 + 代理 + 收盘链编排（部署契约：systemd/setup.sh 都按它启动）
├─ data_root.js           # ROOT（项目根）/ DATA（data/，可用 DSH_DATA_DIR 重定向）
├─ static_paths.js        # URL→文件 映射（浏览器 URL 保持扁平，文件已分层）
├─ src/                   # 运行模块（41 个，按职责分四层）
│  ├─ core/               #   算法内核：picks/backtest/signals/alerts/cyq/cross/night/leftside/history 各 core + quality/snapshot_health/futures_core
│  ├─ fetch/              #   抓取与生成：*_fetch + character + news/cross/sentiment 存档（14 个）
│  ├─ server/             #   服务端与编排：close_chain 收盘链 / auth / alerts_server / push / ai_api+ai_export / snapshot* / history_* / news_measure / leftside_watch
│  └─ shared/             #   跨层原语：fresh_require（新鲜读取）、tz（时区）
├─ public/                # 浏览器端：storage_dashboard.html、mobile.html、auth.html、sw.js、manifest
│  ├─ js/                 #   ui_core / market_data / chart_view / render_table / picks_view / cyq_view / futures_view / positions / signals_view
│  └─ icons/              #   PWA 图标
├─ data/                  # 生成数据与运行期台账（git 忽略）：日线、筹码、池、业绩、事件、板块、picks_log、market_latest…
│  ├─ history/  cross/  news/  sentiment/     #   逐日存档
├─ test/                  # 离线回归套件：dashboard(436 项级) / picks / cyq / futures / ai / render_diff / split_modules
├─ tools/                 # 研发工具：pack_deploy（打包+完整性校验）、nginx_lint/guard/sim/vercheck、perf_*、frontend_split
│  └─ dev/                #   一次性脚本（`_*.js`，不进部署包）
├─ scripts/               # CLI 与运维：screen_*、push_news、history_tidy + Windows 侧 ps1
├─ deploy/                # 服务器侧：nginx 配置、dashboard.service、setup.sh、backup.sh
├─ dist/                  # 部署包产物（dashboard-deploy.zip，由 tools/pack_deploy.js 生成）
├─ docs/                  # 方法与规范（deploy.md 部署、methodology.md 口径、roadmap.md 日志、工程化改造方案.md）
│  └─ notes/              #   带日期的交易记录
├─ archive/               # research/（抓取原料）· dev-out/（开发期输出）
└─ backups/               # 备份与迁移前副本（不是源码）
```

**三条目录约定**（改动前先看 `docs/工程化改造方案.md`）：

1. **URL 不变，文件分层**：浏览器仍用扁平 URL（`/storage_dashboard.html`、`/ui_core.js`、`/presets.js`），
   磁盘位置由 `static_paths.js` 决定 —— 所以搬前端/数据文件**不用改 HTML、Service Worker、白名单**。
2. **写数据一律用 `DATA`（或函数收到的 `dir`）**，绝不用 `ROOT`；用错不会报错，只会把数据写到根目录、读取方在 `data/` 找不到。
3. **代码在 `src/`，入口在根**：`src/` 是平铺的（模块间 `require("./x.js")` 原样有效）；
   src 之外引用它要写 `src/…`。

## 快速开始

```bash
node server.js 8008                 # 本地起服务（默认 0.0.0.0:8008；HOST=127.0.0.1 可只绑本机）
npm start                           # 等价于 node --expose-gc --max-old-space-size=4096 server.js 8008
```

首次运行若 `data/` 为空，先跑一次收盘链补数据（需联网）：

```bash
node --expose-gc --max-old-space-size=4096 src/server/close_chain.js --list   # 看步骤
node --expose-gc --max-old-space-size=4096 src/server/close_chain.js          # 全跑（数分钟）
```

## 验证

```bash
node test/test_dashboard.js         # 静态一致性 + 数据健康 + 前端/打包链（数秒）
node test/test_cyq.js && node test/test_ai.js && node test/test_futures.js
node test/test_picks.js --fast      # 选股链结构/语义（~20s）；全套 ~24 分钟，见 AGENTS.md
node tools/pack_deploy.js --check   # 部署包完整性（前端标签 ↔ 白名单 ↔ 后端依赖闭包 ↔ 隐私排除）
node scripts/check_requires.js      # 全仓静态 require 路径完整性
```

## 部署

见 `docs/deploy.md`。一键脚本：服务器上 `bash deploy/setup.sh`（装 Node → 装 systemd → 起服务 → 自检）。
打包：`node tools/pack_deploy.js [--slim]` → `dist/dashboard-deploy.zip`（包内 `.pack_info.txt` 含版本指纹与数据交易日）。

## 给 AI 助手的工作区约定

`AGENTS.md`（每轮自动加载）：别读生成物、检索纪律、验证阶梯、改目录结构前必读的三条红线。
