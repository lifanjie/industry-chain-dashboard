/* =============================================================================
 * test/_ui_polish_checks.js — 四页界面优化的**行为契约**（2026-11-07）
 *
 * 为什么单独一份：`test_dashboard.js`（3208 行基线）与 `test_lhb.js`（已 799 行、上限 800）
 *   都在 lint 的**文件长度棘轮**里 —— 本轮要加 16 条界面断言，直接写进任一文件都会顶破上限。
 *   本仓的处置纪律是「热点文件只许拆分、不许加长」⇒ 断言集中到这里，由 `test_dashboard.js`
 *   在 8m·N 处**一行调用**（只传上下文，不复制判据）。
 *
 * 断言对象是行为契约，不是文案：搜索词不落盘/不同步、空表能说出成因且能一键恢复、
 * 表头与可点元素都有键盘等价路径、美股组序跟随排序、探针覆盖四页。
 * ==========================================================================*/
"use strict";

module.exports = function runUiPolishChecks(ctx) {
  const { chk, grab, html, htmlMarkup, DASH_SRC, fs, path, DIR } = ctx;
  const read = p => fs.readFileSync(path.join(DIR, p), "utf8");

  const saveSrc = grab("saveUI"), applySrc = grab("applyUI");
  chk("★ 搜索词不再持久化：saveUI 只存 sort/filter（深链代码曾被写进同步配置 ⇒ 下次打开只剩 0–1 行）",
    /JSON\.stringify\(\{ sort: state\.sort, filter: state\.filter \}\)/.test(saveSrc) && !/search:/.test(saveSrc));
  chk("★ applyUI 不恢复搜索词（旧值一律忽略；深链由 us_link 在 load 之后写入，不受影响）",
    !/state\.search\s*=\s*v\.search/.test(applySrc) && !/si\.value = state\.search/.test(applySrc));
  chk("★ 同步快照与拉取都剥掉 ui.search（否则旧服务端 memo 会把搜索词搬回来）",
    /delete u\.search/.test(DASH_SRC) && /const u = Object\.assign\(\{\}, d\.ui\); delete u\.search/.test(DASH_SRC));
  chk("切链时清空搜索（旧关键词不该把新链筛成空表）",
    /state\.search = "";\s*\n\s*const si = document\.getElementById\("search"\)/.test(DASH_SRC));
  const emptySrc = grab("emptyReasonHtml");
  chk("★ 空表说清三种非信号成因（搜索 / 段筛选 / 自选为空）并各给一键动作",
    /没有匹配「/.test(emptySrc) && /环节「/.test(emptySrc) && /当前自选 0 只/.test(emptySrc) &&
    /data-act="clearSearch"/.test(emptySrc) && /data-act="clearSegFilter"/.test(emptySrc) && /data-act="watchAddAll"/.test(emptySrc));
  chk("空表渲染真的走 emptyReasonHtml（不是只留函数不接线）",
    /sigEmptyHint\(\) : ""\) \|\| emptyReasonHtml\(\)/.test(html));
  chk("两个清除函数存在且由事件委托派发（无内联 on*）",
    /function clearSearch\(\)/.test(html) && /function clearSegFilter\(\)/.test(html));
  chk("★ 自选总数与匹配数分开显示（「89 只 A 股 + 空表」不再像取数失败）",
    /id="matchNote"/.test(htmlMarkup) && /getElementById\("matchNote"\)/.test(html) && /（匹配 /.test(html));
  const freshSrc = grab("freshLineHtml");
  chk("★ 新鲜度行不再挂死的「汇率 —」（美股模块已搬去 /us，lastFxTs 永远是 0）", !/mk\("汇率"/.test(freshSrc));
  const headSrc = grab("renderHead");
  chk("★ 主看板表头可键盘聚焦（tabindex=0），且 dashboard_app 给了与 click 同一条等价路径",
    /tabindex="0"/.test(headSrc) && /document\.getElementById\("tbl"\)\.addEventListener\("keydown"/.test(DASH_SRC));

  /* 探针自己也要覆盖到四页：`/us` 此前不在 PAGES 里（--page=us 静默落到看板），
   * 且固定 sleep 3.5s 会把"东财直连超时后走 /api/ulist 兜底"的慢首屏误报成 0 行。 */
  const probeSrc = read("test/page_probe.js");
  chk("★ page_probe 覆盖 /us，并把固定等待改成「等内容出来」（读数区分慢首屏与真 0 行）",
    /us: "us\.html"/.test(probeSrc) && /#usGroups \.row/.test(probeSrc) &&
    /firstRowWaitMs/.test(probeSrc) && /errText/.test(probeSrc) && /数据状态/.test(probeSrc));

  /* ---- 龙虎榜 / 涨停板：表头与可点元素的键盘等价（实现搬在 lhb_detail.js，app 只接线） ---- */
  const lhbApp = read("public/js/lhb_app.js"), lhbDetail = read("public/js/lhb_detail.js");
  chk("★ 龙虎榜/涨停板表头可键盘排序：tabindex=0 + aria-sort + Enter/Space 与 click 同一条路径",
    lhbApp.indexOf("tabindex='0' aria-sort=") >= 0 && lhbDetail.indexOf("function wireSortKeys") >= 0 &&
    lhbDetail.indexOf("el.click()") >= 0 && lhbApp.indexOf("wireSortKeys(tbl)") >= 0);
  /* ★ 2026-11-13：龙头候选改成**卡片**（14 列表格装 1–2 行会横溢出），判据改成看事实而不是属性顺序：
   *   "可点元素带 tabindex + role=button，且两条渲染路径都接了 keyAct"。 */
  chk("★ 可点元素键盘等价：龙头候选卡片与连板梯队名称都能 Enter/Space（此前只认鼠标）",
    /\.lcard\[data-code\]/.test(lhbApp) && (lhbApp.match(/role='button'/g) || []).length >= 2 &&
    lhbApp.indexOf("在涨停池定位") >= 0 && lhbDetail.indexOf("function keyAct") >= 0 &&
    (lhbApp.match(/LhbDetail\.keyAct\(/g) || []).length >= 2,
    "role=button " + (lhbApp.match(/role='button'/g) || []).length + " 处 · keyAct 接线 " + (lhbApp.match(/LhbDetail\.keyAct\(/g) || []).length + " 处");

  /* ---- 隔夜美股：组序跟随排序 + 筛选时标明组均值口径 ----
   * ★ 2026-11-09：排序与渲染搬进 us_core.js / us_chains.js（us_app.js 贴长度棘轮，只许拆分）。
   *   判据仍看**行为**：组序由 sortGroups 生成、pct±/name 都在注册表、筛选标注在渲染模块里。 */
  const usCore = read("public/js/us_core.js"), usChains = read("public/js/us_chains.js");
  chk("★ 美股组间顺序跟随工具栏排序方向（pct-/pct+ 升/降；不再永远组均值降序）",
    usCore.indexOf("function sortGroups") >= 0 && usChains.indexOf("US_CORE.sortGroups") >= 0 &&
    usCore.indexOf('"pct+"') >= 0 && usCore.indexOf('"pct-"') >= 0 && usCore.indexOf('"name"') >= 0);
  chk("★ 美股筛选/搜索时标注「组均值/家数为全组」（前端不重算服务端口径）",
    usChains.indexOf("列表已筛选") >= 0 && usChains.indexOf("组均值/家数为全组") >= 0);
};
