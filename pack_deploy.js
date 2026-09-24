#!/usr/bin/env node
/* =============================================================================
 * pack_deploy.js — 生成阿里云/腾讯云部署包（dashboard-deploy.zip）
 *
 * 为什么需要它（而不是手敲 Compress-Archive）：
 *   这个看板的部署面很大 —— 后端有 11 个模块、前端有 2 个页面 + 13 个脚本标签
 *   + 3 个懒加载数据包 + 1 个静态白名单。**漏一个文件不会报错，只会静默降级**
 *   （服务起得来，但某个功能悄悄不工作）。所以打包前先做完整性校验：
 *     ① server.js 的 STATIC_ALLOW 与前端 <script src> 双向核对
 *     ② 后端 require("./x") 的模块清单必须都在包里
 *     ③ 报告"哪些文件在服务器上运行时生成"，避免把本机数据当必需文件
 *
 * 用法：
 *   node pack_deploy.js                 # 校验 + 打包 + 打印清单
 *   node pack_deploy.js --check         # 只校验，不打包
 *   node pack_deploy.js --out D:\x.zip  # 指定输出
 *   node pack_deploy.js --with-test     # 额外带上 test_dashboard.js 与 3 个审计工具
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const DIR = __dirname;
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const OUT = (() => { const i = args.indexOf("--out"); return i >= 0 ? args[i + 1] : path.join(DIR, "dashboard-deploy.zip"); })();
const CHECK_ONLY = HAS("--check");
const WITH_TEST = HAS("--with-test");

/* ---------- 包内容分类（改代码时同步改这里） ---------- */
/* ① 后端运行必需 */
const BACKEND = [
  "server.js", "auth_core.js", "alerts_server.js", "push_core.js",
  "snapshot_core.js", "snapshot.js", "character.js", "character_fetch.js",
  "bars_fetch.js", "events_fetch.js", "fetch_fin.js",
  /* 指数日线抓取：选股面板的**大盘基准**（此前全项目一个指数都没有，只有"池内相对"超额） */
  "index_fetch.js",
  /* 情绪/资金面**逐日存档**：把这些"只有当前截面"的输入冻结下来，为将来积累可回放样本。
   * 它现在不被选股/预警消费（没有历史就没有验证）。 */
  "sentiment_archive.js",
  /* 隔夜跨市场（美股+期货）与「明日作战单」：22:00 后的独立计时器调用 */
  "us_fetch.js", "cross_core.js", "night_core.js",
  /* 隔夜跨市场**逐日存档**：把美股/期货快照冻结成 cross/YYYYMMDD.json，为验证
   * 「隔夜美股涨跌 → 次日 A 股」积累可回放样本。与 night_core 同节拍，不参与名单/分数。 */
  "cross_archive.js",
  /* 消息面**候选清单扫描**：半自动策划第一步，21:30 后读快照+events 产出 news_pending.json，
   * 供 AI 按 ai_news_agent.md 结构化写入 ai_news.json；只读不写业务数据、不改分不改榜。 */
  "news_scan.js",
  /* 消息面**逐日存档**：把 ai_news.json（AI 写的并列层）冻结成 news/YYYYMMDD.json，为验证
   * 「消息面 → 收益」积累可回放样本。由 server.js 的独立计时器 23:00 后调用，不参与名单/分数。 */
  "news_archive.js",
  /* 消息面 → 收益 **测量台**（E0 因子，先测量、再上线）：读 news/ 逐日存档 + daily_bars_long，
   * 量信号（sentiment/impact/confidence）与后续收益的 rankIC / 方向 / 显著性。攒够 60 天后一条命令出结论；
   * 它**只测量**，不改任何分数/名单。随包是为让服务器上也能直接跑 `node news_measure.js`。 */
  "news_measure.js",
  "fetch_sectors.js", "backtest_core.js", "history_export.js",
  "history_core.js", "history_compare.js", "history_backfill.js", "tz.js",
  /* 期货解析：server.js 的 /api/futures 直接 require 它（同 history_core.js 的双用模式） */
  "futures_core.js",
  /* 期货抓取：server.js 与 alerts_server.js 共用同一份行情与缓存（面板/告警不能各抓一份） */
  "futures_fetch.js",
  /* 每日选股 + 连榜：server.js 的 doPicks 在收盘链里 require 它 */
  "picks_core.js",
  /* 左侧「低位观察池 + 预告 + 预挂限价」：算法唯一实现。
   * 为什么必须随包：① server.js 的 doLeftside 在收盘链里调它（少它则清单永不刷新、只会过期）；
   * ② picks_core.js 的 buildPack 调它填 pack.leftside（少它则看板那一栏显示"不可用"）；
   * ③ 它是 CLI `node leftside_watch.js` 的计算核心。三处任一缺了都会静默降级。 */
  "leftside_core.js", "leftside_watch.js",
  /* 筹码分布（CYQ）：cyq_core.js 是纯算法内核（浏览器/服务端/测试三用），
   * cyq_fetch.js 抓腾讯前复权日K（含换手率）并本地递推 → cyq_data.js + cyq_trend.js。
   * 为什么必须随包：筹码分布**没有公开查询接口**，不随包则新部署的看板永远没有这一维度。 */
  "cyq_core.js", "cyq_fetch.js",
  /* 数据文件的"新鲜读取"（指纹缓存）：picks_core / backtest_core / fetch_sectors / cyq_fetch 共用。
   * 为什么必须随包：收盘链是**同进程先写后读**，裸 require 会静默拿到前一天的数据
   * （实测过一次：连榜从此不再增长）。少了它这四个模块都会直接抛"模块未找到"。 */
  "fresh_require.js",
  /* 给 AI 助手的数据与公式接口（ai_api.js 是唯一实现；ai_export.js 是它的离线导出 CLI）。
   * 为什么必须随包：AI 助手（DeepSeek Harness 等）要在**服务器上**读这份口径与截面，
   * 少一个文件 /api/ai/* 全部 501。 */
  "ai_api.js", "ai_export.js",
  "setup.sh", "dashboard.service", "backup.sh",
  /* nginx 部署配置与自检：服务器上直接可用，不用回开发机取 */
  "nginx-dashboard.conf", "nginx-dashboard-subpath.conf"
];
/* ② 前端页面与壳 */
const FRONTEND = [
  "storage_dashboard.html", "mobile.html", "auth.html",
  "manifest.webmanifest", "sw.js",
  /* C 阶段拆出的前端脚本（顺序与 HTML 里的 <script src> 一致） */
  "ui_core.js", "market_data.js", "chart_view.js", "positions.js", "signals_view.js", "render_table.js",
  /* 期货看板渲染（自包含：自带挂载/弹窗/刷新） */
  "futures_view.js",
  /* 选股连榜面板渲染（同上；并给主表名称列提供连榜徽章） */
  "picks_view.js",
  /* 筹码分布视图（同上：自带样式与懒加载；提供主表「获利盘%」列、个股详情筹码块、链级筹码面板） */
  "cyq_view.js"
];
/* ③ 说明文档（随包一份，服务器上可直接查）
 * ai_api.md 是**给 AI 助手看的使用说明**（端点、curl 示例、口径与纪律）：AI 在服务器上读它就能上手。 */
const DOCS = ["deploy.md", "ai_api.md",
  /* 消息面的写入约定 + agent 每日工作流（读周末/盘中新闻 → 结构化写入 → 并列调整名单） */
  "ai_news_agent.md"];
/* ③·B 自检工具：deploy.md 与包内说明都让你在服务器上跑它，所以**必须随包**
 *      （500 行离线套件，零依赖；漏掉它会让"部署后自检"这一步直接失败 —— 实测踩过） */
const TOOLS = ["test_dashboard.js", "nginx_lint.js", "nginx_guard_test.js", "nginx_sim_test.js", "nginx_vercheck.js",
  /* 渲染相关的诊断/基准（B 阶段）。它们需要本机有 Chrome/Edge 并设置 CHROME_PATH，
   * 服务器上没有浏览器时会自动跳过，不影响其它检查。 */
  "test_render_diff.js", "perf_render.js", "perf_write.js", "test_split_modules.js",
  /* 期货看板专项测试（离线 / --server / --browser 三层；解析布局错位是静默错误，必须有回归） */
  "test_futures.js",
  /* 选股连榜专项测试（同上三层；连榜语义与前瞻收益验证必须有回归） */
  "test_picks.js",
  /* 筹码分布专项测试（离线 + --server；算法基准/无前视/数据包/不越界四条主线） */
  "test_cyq.js",
  /* AI 接口专项测试（离线 + --server；公式与代码同源 / 端点之间分数一致 / 消息面不许改分） */
  "test_ai.js",
  /* 前端拆分辅助工具（拆前体检 + 安全提取）。**留仓工具**，删过两次每次重写，
   * 它承担的边界校验正是"内容丢失"事故的防线，随包一份便于在服务器上继续拆。 */
  "frontend_split.js",
  /* ★ 打包器**自己**也随包：这样服务器解压后能跑 `node pack_deploy.js --check`
   * 复核"该有的文件是不是都到了、上传/解压有没有丢文件"—— 这是"避免打包到服务器丢文件"
   * 的最后一环（此前服务器上没有任何办法做这份完整性校验，只能靠 ls 人工数）。 */
  "pack_deploy.js"];
/* ③ 股票池与静态数据（部署后即可用，不必等抓取） */
const DATA = [
  "presets.js", "us_data.js", "futures_data.js", "quality.js",
  "fin_data.js", "h1_data.js", "character_data.js",
  "daily_bars.js", "events_data.js", "alerts_core.js", "signals_core.js",
  "snapshot_health.js", "sectors_data.js",
  /* 筹码快照（首屏按需加载的「获利盘%」列数据源）。cyq_trend.js 体积更大且只在
   * 打开筹码面板/个股详情时才用 → 归入 RUNTIME_OPTIONAL，不随包也能在收盘后自动生成。 */
  "cyq_data.js"
];
/* ④ 运行时可再生成的包（有则带，缺则服务器首次收盘自动生成 / 手动跑脚本） */
const RUNTIME_OPTIONAL = ["history_recent.js", "backtest_data.js", "picks_data.js", "night_data.js", "picks_log.json",
  /* 筹码趋势序列（近 21 日获利比例/集中度）与筹码峰直方图（50 桶 × 792 只）：
   * 与 cyq_data.js 同一次运行生成，缺了只是详情里少了走势线与直方图 */
  "cyq_trend.js", "cyq_hist.js",
  /* 滚动前进协议记录：小文件，缺了界面会提示重跑 --walkforward，不影响其它链路 */
  "walkforward.json"];
/* ④·B 服务端专用日线长历史（picks/backtest 的回放基础，长度见 bars_fetch.js 的 LONG_C/LONG_V，当前 600+600）。
 * **故意不进 STATIC_ALLOW**：它不该被浏览器拉到 —— 浏览器只用 61/21 的 daily_bars.js。
 * cyq_bars_long.js 同理：筹码逐日长历史（600 天、与 DATES_LONG 按位对齐），只给 picks/backtest 回放用；
 * 浏览器要的筹码数据是 cyq_data.js（快照）与 cyq_trend.js（近 21 日），它们在 DATA / RUNTIME_OPTIONAL 里。 */
const BACKEND_DATA = ["daily_bars_long.js", "index_bars.js", "cyq_bars_long.js"];
/* ⑤ 目录 */
const DIRS = ["icons"];
/* ⑥ 历史存档（股性/多日对比/回测的基础；带上是建议） */
const HISTORY_DIR = "history";
/* ⑥·B 情绪面逐日存档（积累可回放样本用；同样只带 YYYYMMDD.json，不带 .bak） */
const SENTIMENT_DIR = "sentiment";
/* ⑥·C 隔夜跨市场逐日存档（美股+期货，积累可回放样本用；只带 YYYYMMDD.json） */
const CROSS_DIR = "cross";
/* ⑥·D 消息面逐日存档（ai_news.json 的消息面，积累可回放样本用；只带 YYYYMMDD.json） */
const NEWS_DIR = "news";
/* ⑦ 明确不带（含隐私或与部署无关） */
const NEVER = ["users.json", "sessions.json", "positions.json", "memo.json", "alerts_log.json", "push_subs.json",
  "vapid_keys.json", "market_latest.json", "market_prev.json", "market_snapshot_error.json",
  "snapshot_fail.txt", "fetch_fail.txt", "bars_fail.txt", "history_backfill_fail.txt",
  /* AI 那一层：消息面叠加层与离线单文件包都是**本机运行时产物**（各自环境里现生成），
   * 不进部署包 —— ai_news.json 还含使用者自己写的判断，属于机器相关数据。
   * news_pending.json 是 news_scan.js 的候选清单（机器产物，运行时现生成），同样不进包。 */
  "ai_news.json", "ai_bundle.json", "news_pending.json"];

const NODE_MODULES_HINT = "依赖：零 npm 依赖（只用 Node 内置模块：http/https/crypto/zlib/fs/vm/path）";

/* ---------- 完整性校验 ---------- */
function audit() {
  const problems = [], notes = [];
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");

  /* 1. STATIC_ALLOW ↔ 前端脚本标签 双向核对 */
  const allowBlock = (srv.match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "";
  const allow = [...allowBlock.matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const tags = [];
  ["storage_dashboard.html", "mobile.html"].forEach(h => {
    const t = fs.readFileSync(path.join(DIR, h), "utf8");
    [...t.matchAll(/<script src="([^"]+)"/g)].forEach(m => { if (tags.indexOf(m[1]) < 0) tags.push(m[1]); });
    [...t.matchAll(/\.src\s*=\s*"([A-Za-z0-9_.-]+\.js)/g)].forEach(m => { if (tags.indexOf(m[1]) < 0) tags.push(m[1]); });
  });
  const notAllowed = tags.filter(t => allow.indexOf(t) < 0);
  if (notAllowed.length) problems.push("前端引用了但不在 STATIC_ALLOW（会 404）：" + notAllowed.join(", "));
  const notUsed = allow.filter(a => a.indexOf(".html") < 0 && a !== "favicon.ico" && tags.indexOf(a) < 0 && RUNTIME_OPTIONAL.indexOf(a) < 0);
  if (notUsed.length) notes.push("STATIC_ALLOW 里存在但前端未引用（可能是懒加载或历史遗留）：" + notUsed.join(", "));

  /* 1b. 服务端专用数据**不得**进入 STATIC_ALLOW —— 进了就等于把长历史/指数原始序列
   *     暴露给浏览器（daily_bars_long.js 5MB、index_bars.js 64KB）。
   *     这条以前靠人记，现在是清单驱动的硬校验。 */
  const leaked = BACKEND_DATA.filter(f => allow.indexOf(f) >= 0);
  if (leaked.length) problems.push("服务端专用数据出现在 STATIC_ALLOW（会被浏览器拉到）：" + leaked.join(", "));

  /* 2. 后端 require("./x") 依赖闭包 */
  const need = new Set();
  const scan = f => {
    let t; try { t = fs.readFileSync(path.join(DIR, f), "utf8"); } catch (e) { return; }
    [...t.matchAll(/require\("\.\/([A-Za-z0-9_.-]+)"\)/g)].forEach(m => {
      if (!need.has(m[1])) { need.add(m[1]); scan(m[1]); }
    });
  };
  BACKEND.forEach(scan);
  const missDep = [...need].filter(f => !fs.existsSync(path.join(DIR, f)));
  if (missDep.length) problems.push("后端 require 的模块在磁盘上不存在：" + missDep.join(", "));
  const notPacked = [...need].filter(f => BACKEND.indexOf(f) < 0 && FRONTEND.indexOf(f) < 0 && DATA.indexOf(f) < 0);
  if (notPacked.length) problems.push("后端依赖但不在打包清单里（会被静默降级）：" + notPacked.join(", "));

  /* 3. 清单里的文件是否都在 */
  const missing = [...BACKEND, ...FRONTEND, ...DATA, ...BACKEND_DATA, ...DOCS, ...TOOLS].filter(f => !fs.existsSync(path.join(DIR, f)));
  if (missing.length) problems.push("打包清单里缺失的文件：" + missing.join(", "));
  DIRS.forEach(d => { if (!fs.existsSync(path.join(DIR, d))) problems.push("缺少目录：" + d); });
  if (!fs.existsSync(path.join(DIR, HISTORY_DIR))) notes.push("没有 " + HISTORY_DIR + "/（部署后股性/多日对比要等几天积累）");

  /* 4. 隐私文件必须在 NEVER 里 */
  const risky = ["users.json", "sessions.json", "positions.json", "memo.json", "vapid_keys.json"].filter(f => NEVER.indexOf(f) < 0);
  if (risky.length) problems.push("隐私文件未被排除：" + risky.join(", "));

  return { problems, notes, tags, allow, need: [...need] };
}

/* ---------- 极简 ZIP 写入器（store/deflate 均可读，UTF-8 文件名） ----------
 * 为什么不用 tar/Compress-Archive：实测 Windows 自带 bsdtar 打出的这个包
 * 用 tar -tf 回读会报 "ZIP decompression failed (-5)"（包是坏的，解压可能失败）。
 * 这里直接按 ZIP 规范写，能自己回读校验，也就能在打包阶段发现问题。 */
const zlib = require("zlib");
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0 ^ (-1);
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ crcTable[(c ^ buf[i]) & 0xFF];
  return (c ^ (-1)) >>> 0;
}
function zipWrite(outPath, entries) {
  const chunks = [], central = [];
  let offset = 0;
  const dosTime = (() => { const d = new Date(); return { t: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), d: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; })();
  entries.forEach(e => {
    const name = Buffer.from(e.name, "utf8");
    const raw = fs.readFileSync(e.file);
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length < raw.length;
    const data = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);          // version needed
    lh.writeUInt16LE(0x0800, 6);      // flags: UTF-8 文件名
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime.t, 10);
    lh.writeUInt16LE(dosTime.d, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    chunks.push(lh, name, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(dosTime.t, 12);
    ch.writeUInt16LE(dosTime.d, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + data.length;
  });
  const cdStart = offset;
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdStart, 16);
  fs.writeFileSync(outPath, Buffer.concat([Buffer.concat(chunks), cd, eocd]));
  return { count: entries.length, bytes: fs.statSync(outPath).size };
}
/* 回读校验：解析中央目录，逐条核对大小与 CRC（打包阶段就把坏包挡掉） */
function zipVerify(p) {
  const b = fs.readFileSync(p);
  let eocd = -1;
  for (let i = b.length - 22; i >= 0 && i > b.length - 66000; i--) { if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) return { ok: false, error: "找不到中央目录（EOCD）" };
  const count = b.readUInt16LE(eocd + 10), cdSize = b.readUInt32LE(eocd + 12), cdOff = b.readUInt32LE(eocd + 16);
  let p2 = cdOff, bad = [], n = 0;
  for (let k = 0; k < count; k++) {
    if (b.readUInt32LE(p2) !== 0x02014b50) return { ok: false, error: "第 " + k + " 条中央目录签名错误" };
    const method = b.readUInt16LE(p2 + 10), crc = b.readUInt32LE(p2 + 16);
    const csize = b.readUInt32LE(p2 + 20), usize = b.readUInt32LE(p2 + 24);
    const nlen = b.readUInt16LE(p2 + 28), elen = b.readUInt16LE(p2 + 30), clen = b.readUInt16LE(p2 + 32);
    const name = b.slice(p2 + 46, p2 + 46 + nlen).toString("utf8");
    const lo = b.readUInt32LE(p2 + 42);
    if (b.readUInt32LE(lo) === 0x04034b50) {
      const lnlen = b.readUInt16LE(lo + 26), lelen = b.readUInt16LE(lo + 28);
      const start = lo + 30 + lnlen + lelen;
      const data = b.slice(start, start + csize);
      const raw = method === 8 ? zlib.inflateRawSync(data) : data;
      if (raw.length !== usize) bad.push(name + "(大小 " + raw.length + "≠" + usize + ")");
      else if (crc32(raw) !== crc) bad.push(name + "(CRC 不符)");
      n++;
    } else bad.push(name + "(本地头签名错误)");
    p2 += 46 + nlen + elen + clen;
  }
  return { ok: bad.length === 0 && n === count, count: n, bad: bad, cdSize: cdSize };
}
function pack() {
  const list = [];
  const entriesForZip = [];
  const push = rel => {
    const p = path.join(DIR, rel);
    if (!fs.existsSync(p)) return;
    const st = fs.statSync(p);
    if (st.isDirectory()) fs.readdirSync(p).forEach(f => push(path.join(rel, f)));
    else {
      const name = rel.replace(/\\/g, "/");      // zip 内统一用正斜杠，否则 Linux 解压会得到怪名字
      list.push(name);
      entriesForZip.push({ name: name, file: p });
    }
  };
  BACKEND.forEach(f => push(f));
  FRONTEND.forEach(f => push(f));
  DATA.forEach(f => push(f));
  BACKEND_DATA.forEach(f => push(f));
  RUNTIME_OPTIONAL.forEach(f => push(f));
  DOCS.forEach(f => push(f));
  TOOLS.forEach(f => push(f));
  DIRS.forEach(d => push(d));
  /* history：只带 YYYYMMDD.json，不要 .prebak / .bak 之类的临时副本 */
  if (fs.existsSync(path.join(DIR, HISTORY_DIR))) {
    fs.readdirSync(path.join(DIR, HISTORY_DIR))
      .filter(f => /^\d{8}\.json$/.test(f))
      .sort()
      .forEach(f => push(path.join(HISTORY_DIR, f)));
  }
  /* sentiment：同上，只带 YYYYMMDD.json */
  if (fs.existsSync(path.join(DIR, SENTIMENT_DIR))) {
    fs.readdirSync(path.join(DIR, SENTIMENT_DIR))
      .filter(f => /^\d{8}\.json$/.test(f))
      .sort()
      .forEach(f => push(path.join(SENTIMENT_DIR, f)));
  }
  /* cross：同上，只带 YYYYMMDD.json（隔夜美股+期货逐日快照） */
  if (fs.existsSync(path.join(DIR, CROSS_DIR))) {
    fs.readdirSync(path.join(DIR, CROSS_DIR))
      .filter(f => /^\d{8}\.json$/.test(f))
      .sort()
      .forEach(f => push(path.join(CROSS_DIR, f)));
  }
  /* news：同上，只带 YYYYMMDD.json（消息面逐日快照，ai_news.json 的冻结） */
  if (fs.existsSync(path.join(DIR, NEWS_DIR))) {
    fs.readdirSync(path.join(DIR, NEWS_DIR))
      .filter(f => /^\d{8}\.json$/.test(f))
      .sort()
      .forEach(f => push(path.join(NEWS_DIR, f)));
  }
  if (WITH_TEST) ["_audit_smoke.js", "_audit_crash.js", "_perf_audit.js"].forEach(f => push(f));

  /* 包内生成一份说明，部署后能直接对照（含生成时间与文件数）
   * 注意：清单里要**先算上 .pack_info.txt 自己**，否则文件数会少 1（实测踩过） */
  const infoName = ".pack_info.txt";
  const total = list.length + 1;
  const info = [
    "产业链每日监控看板 · 部署包",
    "生成时间：" + require("./tz.js").isoLocal(),
    "文件数：" + total + "（含 history/ " + list.filter(f => f.startsWith("history/")).length + " 份存档" +
      "、sentiment/ " + list.filter(f => f.startsWith("sentiment/")).length + " 份情绪存档" +
      "、cross/ " + list.filter(f => f.startsWith("cross/")).length + " 份隔夜存档" +
      "、news/ " + list.filter(f => f.startsWith("news/")).length + " 份消息面存档）",
    "Node：>= 18（开发与验证用 v25）；零 npm 依赖，只用内置模块",
    "",
    "部署：见 deploy.md（附录 C 是阿里云 ECS 逐步清单）",
    "启动：node server.js 8008   或   ./setup.sh（systemd 常驻）",
    "自检：node test_dashboard.js（离线） / --server 8008 / --deploy 8008",
    "完整性：node pack_deploy.js --check（解压后复核有没有丢文件）",
    "备份：./backup.sh（cron 示例见脚本头部）",
    "",
    "本包不含（隐私/机器相关）：users.json sessions.json positions.json memo.json vapid_keys.json push_subs.json alerts_log.json",
    "首次启动会重建 admin/admin，登录后请立即改密。"
  ].join("\n");
  fs.writeFileSync(path.join(DIR, infoName), info, "utf8");
  list.push(infoName);
  entriesForZip.push({ name: infoName, file: path.join(DIR, infoName) });
  if (fs.existsSync(OUT)) fs.unlinkSync(OUT);
  const res = zipWrite(OUT, entriesForZip);
  const ver = zipVerify(OUT);
  try { fs.unlinkSync(path.join(DIR, infoName)); } catch (e) { }
  if (!ver.ok) throw new Error("生成的 zip 自检失败：" + (ver.error || (ver.bad || []).join(", ")));
  console.log("  zip 回读校验：✓ " + ver.count + " 条中央目录记录，CRC 全部匹配");
  return list;
}

/* ---------- 主流程 ---------- */
const a = audit();
console.log("=== 部署包完整性校验 ===");
console.log("前端脚本标签 " + a.tags.length + " 个：" + a.tags.join(", "));
console.log("后端依赖闭包 " + a.need.length + " 个模块");
console.log(NODE_MODULES_HINT);
if (a.notes.length) { console.log("\n提示："); a.notes.forEach(n => console.log("  · " + n)); }
if (a.problems.length) {
  console.log("\n✗ 发现 " + a.problems.length + " 个问题（打包中止）：");
  a.problems.forEach(p => console.log("  ✗ " + p));
  process.exit(1);
}
console.log("\n✓ 完整性校验通过（前端引用/白名单/后端依赖/隐私排除 四项一致）");
if (CHECK_ONLY) process.exit(0);

console.log("\n=== 打包 ===");
const files = pack();
/* ★ 打包后硬校验：逐条核对最终 zip 的**文件名**，任何隐私/用户数据文件混进包都直接中止。
 * 这是「覆盖部署不冲掉用户数据」的最后一道闸：NEVER 是"打包时排除"的清单，这里再回读一次，
 * 防的是以后有人把 users.json/positions.json/memo.json 误加进 DATA/BACKEND 或某个目录遍历里，
 * 而 unzip -o 覆盖部署时不会问 —— 进包即被覆盖。 */
const NEVER_SET = new Set(NEVER);
const leaked = files.filter(f => NEVER_SET.has(path.basename(f)));
if (leaked.length) {
  console.error("\n✗ 打包中止：包内混入了隐私/用户数据文件（覆盖部署会冲掉服务器上的账号/持仓/自选/配置）：");
  leaked.forEach(f => console.error("    ✗ " + f));
  try { fs.unlinkSync(OUT); } catch (e) { }
  process.exit(1);
}
console.log("  ✓ 隐私/用户数据校验：包内不含 " + NEVER_SET.size + " 类排除项中的任何一个");
const st = fs.statSync(OUT);
console.log("→ " + OUT);
console.log("  " + files.length + " 个文件（含 " + (fs.existsSync(path.join(DIR, HISTORY_DIR)) ? fs.readdirSync(path.join(DIR, HISTORY_DIR)).filter(f => /^\d{8}\.json$/.test(f)).length : 0) + " 份历史存档），" + (st.size / 1024 / 1024).toFixed(2) + " MB");
console.log("\n包内文件：");
files.filter(f => !f.startsWith("history/")).forEach(f => console.log("  " + f));
console.log("  history/*.json（" + files.filter(f => f.startsWith("history/")).length + " 份）");
console.log("\n明确排除（含隐私，勿上传）：" + NEVER.join(", "));
