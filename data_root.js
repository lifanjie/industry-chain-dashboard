/* =============================================================================
 * data_root.js — 项目根 / 数据根 的唯一来源（工程化 P4）
 *
 * 为什么需要它：
 *   P4 把**机器生成的数据**（日线/筹码/池/业绩/台账…）从项目根搬进 `data/`。
 *   本仓有 180+ 处 `path.join(DIR, "xxx_data.js")` 与 90+ 处"把数据根当参数传出去"
 *   （`buildCtx(DIR)` / `loadLog(DIR)` / `init(ROOT)`…）。立一个**唯一来源**，
 *   搬迁时只认这一个常量，而不是让每个文件各自拼 `..` 层级。
 *
 * 两个根的含义：
 *   ROOT  项目根：代码、页面、配置、部署脚本（`server.js`、`public/`、`deploy/`…）
 *   DATA  数据根：收盘链/抓取器产出的所有数据与运行期台账（`data/`）
 *
 * 与既有设计的关系：`server.js` 早就支持 `SNAPSHOT_DIR`（把"状态放哪"外置），
 * 本模块沿用同一思路 —— `DSH_DATA_DIR` 可整体重定向（测试/多实例/挂载盘都用得上）。
 *
 * ⚠ 这不是"路径工具"：它只回答两个根在哪。文件级的 URL→文件 映射在 `static_paths.js`。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const DATA = process.env.DSH_DATA_DIR
  ? path.resolve(process.env.DSH_DATA_DIR)
  : path.join(ROOT, "data");

/* 首次 require 时确保数据目录存在：写盘方（收盘链/抓取器/服务端台账）不必各自 mkdir。
 * 失败不抛（只读场景下目录本就在；抛异常会把"只是读数据"的调用方也拖死）。 */
try { fs.mkdirSync(DATA, { recursive: true }); } catch (e) { /* 只读或权限受限：交给真正的写盘处报错 */ }

module.exports = { ROOT: ROOT, DATA: DATA };
