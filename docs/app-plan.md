# 每日监控看板 → 手机 APP 技术方案

> 版本：v1.0（2026-08）
> 现状基础：移动端 Web 看板已上线（`https://stock.lifanjie.cn/dashboard/m`），HTTPS 就绪、响应式 UI 完备、后端 Node + nginx 托管、数据接口全部走同源 `/api/*` 代理。

---

## 1. 目标与约束

| 项 | 说明 |
|---|---|
| 使用场景 | 个人/自用监控（盘前、盘中、隔夜美股雷达、预警） |
| 平台 | Android 为主；iOS 可选（个人用可跳过上架） |
| 成本约束 | 免费优先，个人维护，无商业化需求 |
| 数据源 | 免费接口（东财/腾讯/新浪）——APP 与 Web 完全一致，无额外成本 |
| 已有资产 | 移动端 Web 看板 `/m`、HTTPS 域名、同源 API 代理、`/api/kline`、`/api/ulist`、`/api/fflow`、`/api/fx`、`/api/uskline` 等 |

**核心结论先行**：不建议用 Flutter/RN 重写。你的看板是**数据密集型 + 高频刷新**应用，UI 价值远低于数据逻辑价值，重写成本高且要维护两套。正确路线是 **「Web 技术栈 + 壳」**：

- **第一步（推荐，今天可做）**：把 `/m` 升级为 **PWA**——手机浏览器"添加到主屏幕"即获得独立图标、全屏、类原生启动体验，**零上架成本**。
- **第二步（需要"真正独立 APP"时）**：用 **Capacitor 或 HBuilderX 云打包** 把同一份 Web 包成 Android APK / iOS IPA，桌面出现独立 APP 图标。
- **第三步（可选）**：离线缓存、预警推送通知、iOS 上架/TestFlight。

---

## 2. 方案对比

| 方案 | 开发成本 | 独立图标/全屏 | 离线 | 推送 | 上架 | 维护 | 适合 |
|---|---|---|---|---|---|---|---|
| **A. PWA（推荐第一步）** | 半天~1天 | ✅（主屏图标+全屏） | ✅（Service Worker 缓存壳） | ⚠️ Android 可 Web Push；iOS 需 16.4+ 且仅 Safari 添加 | 无需 | 零（和 Web 同步更新） | 个人自用，最优先 |
| **B. Capacitor 包壳（Android APK）** | 1~2 天 | ✅ 独立 APP | ✅ 同 PWA | 可接本地通知 | 需签名 APK 直接安装（个人免上架） | 低（壳升级不频繁） | 想要桌面独立 APP 图标、摆脱浏览器 |
| **C. HBuilderX 云打包** | 半天 | ✅ | 部分 | 可接 uni 推送 | 同上 | 低 | 不想装本地 Android SDK 时 |
| **D. Flutter / RN 重写** | 数周 | ✅ | ✅ | ✅ | ✅ | 高（双端两套逻辑） | ❌ 不推荐，成本收益比最差 |

> iOS 说明：个人自用无需上架——PWA 用 Safari「添加到主屏幕」即可全屏运行；若坚持独立 APP，需 Apple 开发者账号（$99/年）用 Capacitor 打包后通过 TestFlight 自装。

---

## 3. 推荐路线 A：PWA 化（先做）

### 3.1 需要新增的 3 个文件

```
/opt/dashboard/
├── mobile.html            # 已有，微调 head
├── manifest.webmanifest   # 新增：APP 元数据（名称/图标/主题色/全屏）
├── sw.js                  # 新增：Service Worker（壳缓存 + 离线兜底）
└── icons/
    ├── icon-192.png       # 192×192
    └── icon-512.png       # 512×512（含 maskable 版本）
```

### 3.2 具体改动点

**① `mobile.html` `<head>` 增加：**
```html
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icons/icon-192.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="theme-color" content="#0d1117">
<meta name="apple-mobile-web-app-title" content="每日监控">
```

**② `manifest.webmanifest` 要点：**
```json
{
  "name": "产业链每日监控看板",
  "short_name": "每日监控",
  "start_url": "/dashboard/m",
  "display": "standalone",          // 独立窗口、无浏览器地址栏
  "background_color": "#0d1117",
  "theme_color": "#0d1117",
  "icons": [{ "src": "/dashboard/icons/icon-192.png", "sizes": "192x192", "type": "image/png" }, ...]
}
```

**③ `sw.js`（Service Worker）策略：**
- **壳缓存**（precache）：`mobile.html`、`presets.js`、`us_data.js`、`quality.js`、`fin_data.js`、`h1_data.js`、图标 → 首屏秒开、弱网可用
- **API 不缓存**（`/api/*` 一律 network-only）：保证行情实时性，避免陈旧数据
- **更新策略**：`cache-first` 壳 + 后台 `update` 检查（版本号递增即可发布新版本）

### 3.3 PWA 效果
- Android Chrome / 桌面 Edge：地址栏右侧「安装应用」→ 主屏独立图标、独立窗口全屏运行
- iOS Safari：「分享 → 添加到主屏幕」→ 全屏、状态栏沉浸
- 启动即看板（跳过浏览器），刷新逻辑、下拉刷新、长按等全部沿用现有移动端

### 3.4 注意事项
- Service Worker 只在 HTTPS 生效——你已有证书 ✅
- 东财/腾讯接口的**跨域已由同源 `/api` 代理解决**，PWA 内无跨域问题 ✅
- 后台刷新：WebView/浏览器在系统层会暂停 JS——现有 `visibilitychange` 暂停逻辑已适配，回到前台自动续刷

---

## 4. 推荐路线 B：独立 APK（真正"APP"）

### 4.1 方式一：Capacitor（推荐，官方生态）
```bash
npm create @capacitor/app  my-dashboard
cd my-dashboard
npm i @capacitor/core @capacitor/android
# 把现有前端（mobile.html + js + css）拷入 www/
npx cap add android
npx cap open android    # Android Studio 里签名打包 APK
```
- 壳仅 ~2MB，加载 `https://stock.lifanjie.cn/dashboard/m`（或内置本地文件）
- 生成 APK 后**直接安装**（个人自用免上架；若分享需在安卓设置允许未知来源）
- 后续看板升级**只需改服务器文件**，APK 不用重发（壳加载远程 URL）

### 4.2 方式二：HBuilderX 云打包（零本地环境）
- HBuilderX 新建「5+App / uni-app WebView」项目 → 配置 manifest（图标/启动屏/包名）→ 云端打包 → 下载 APK
- 适合不想装 Android Studio/SDK 的场景，同样免上架直接安装

### 4.3 与 PWA 的关系
- **两者共存不冲突**：PWA 面向"轻量即点即用"，APK 面向"主屏独立图标"
- 推荐顺序：先做 PWA（半天）→ 若觉得"没有独立图标/启动屏"不够原生，再包 APK（1~2 天）

---

## 5. 可选增强（二期）

| 功能 | 方案 | 成本 | 备注 |
|---|---|---|---|
| **离线缓存** | SW precache 壳文件 | 低 | PWA 自带 |
| **预警推送通知** | Web Push（PWA）/ 厂商通道（APK） | 中 | 需要后端 push 服务（web-push 库）+ 定时任务轮询美股跌幅触发 |
| **每日收盘简报** | 后端 cron 生成摘要，通知 | 中 | 复用现有 `/api` 数据 |
| **iOS 独立 APP** | Capacitor + 开发者账号 TestFlight | 中 | $99/年 + 审核 |
| **深链/分享** | PWA 内分享卡片（现有 exportCSV 可扩展） | 低 | — |

---

## 6. 实施计划（建议）

| 阶段 | 内容 | 工时 | 交付 |
|---|---|---|---|
| **P0（推荐先做）** | PWA 三件套：manifest + sw.js + 图标 + head 元标签 | 半天 | `/m` 可"添加到主屏幕"全屏运行 |
| **P1** | Capacitor Android 壳打包 APK | 1~2 天 | `每日监控.apk` 直接安装 |
| **P2（可选）** | 预警推送通知（Web Push 或厂商推送） | 2~3 天 | 美股跌破阈值推送到手机 |
| **P3（可选）** | iOS TestFlight / 上架 | 1~2 天 + 审核 | iPhone 独立 APP |

---

## 7. 风险与提示

1. **免费接口限流**：东财在服务器上稳定，但高频轮询有被限风险——现有熔断/降级链（腾讯/新浪兜底）已兜底，APP 无新增风险。
2. **数据合规**：个人研究自用，不对外分发，风险可控；上架 App Store/应用商店需注意行情数据授权问题（个人自装无碍）。
3. **更新维护**：所有方案都是「壳 + 远程 Web」，**未来功能迭代只改服务器文件，手机端零更新**——这是本方案最大的维护红利。
4. **安全**：若后续加推送/账号，建议在 nginx 层加简单鉴权（如 Basic Auth 或 IP 白名单），避免接口被滥用。
