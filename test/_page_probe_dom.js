/* =============================================================================
 * test/_page_probe_dom.js — 页面 DOM 读数（从 `page_probe.js` 拆出，2026-11-07）
 *
 * 为什么拆：`page_probe.js` 在 lint 的**文件长度棘轮**里有基线（207 行，容差 5）——
 *   本轮给它加 `/us` 覆盖与"等内容出来"的等待后 +42 行，门直接判红。
 *   本仓的处置纪律是「热点文件只许拆分、不许加长」，所以把**只读 DOM 的那一段**整块搬到这里；
 *   `page_probe.js` 只留驱动（登录 / CDP / 导航 / 视口 / 判负 / 打印）。
 *
 * 约束：纯读 —— 只 `Runtime.evaluate` 取值，不点击、不改页面状态、不联网。
 * ==========================================================================*/
"use strict";

/**
 * @param {(expr:string)=>Promise<any>} ev  CDP 求值器
 * @param {{PAGE:string, hwMs:number, waitMs:number}} o
 * @returns {Promise<object>} 读数对象（字段名与旧版 page_probe 完全一致，消费方无需改动）
 */
async function readDom(ev, o) {
  const PAGE = o.PAGE, hwMs = o.hwMs, waitMs = o.waitMs;
  return {
    rows: await ev("document.querySelectorAll('[data-code]').length"),
    listItems: await ev("document.querySelectorAll('#list > *').length"),
    sigBar: await ev("!!document.getElementById('sigBarM')"),
    healthBox: await ev("document.querySelectorAll('#healthBox').length"),
    sortSel: await ev("!!document.getElementById('sortSel')"),
    presetSel: await ev("!!document.getElementById('presetSel')"),
    brokenImgs: await ev("Array.from(document.images).filter(i => i.complete && i.naturalWidth === 0).length"),
    title: await ev("document.title"),
    /* 龙虎榜 / 涨停板页的实读计数（不在自己页面的块会是 0） */
    lhb: (PAGE === "lhb.html" || PAGE === "limitup.html") ? await ev(`JSON.stringify({zt:document.querySelectorAll('#ztTbl tbody tr').length,zb:document.querySelectorAll('#zbTbl tbody tr').length,lhb:document.querySelectorAll('#lhbTbl tbody tr').length,series:document.querySelectorAll('#seriesTbl tbody tr').length,badges:document.querySelectorAll('.tag.multi, .tag.lhb, .tag.zt, .tag.zb').length,kpi:['kZt','kZb','kSeal','kProm','kMax','kLhb'].map(i=>i+'='+((document.getElementById(i)||{}).textContent||'')).join(' ')})`) : null,
    /* ★ 2026-10-04：健康判定是**两端各自重算**的（`SnapHealth.assess(h)`）⇒ 顺手抓一次载荷、
     *   核对"浏览器端算出来的"与服务端**下发**的 `level` 是否一致，并看健康盒文案里
     *   有没有"模块未加载"那句兜底（静默降级）。⚠ 只**报告**，不当失败判据
     *   （手机若为精简页、不加载 SnapHealth，是合法的）。 */
    healthText: await ev("(function(){var b=document.getElementById('healthBox');return b?(b.textContent||'').replace(/\\s+/g,' ').trim().slice(0,60):'';})()"),
    /* ★ 2026-10-08：健康横幅**等了多久才非空**（见 page_probe 的 `waitHealth`）—— 把"确实是空的"与"探针读早了"分开。 */
    healthWaitedMs: hwMs,
    /* 信号条文本（仅手机页有 `#sigBarM`）—— 2026-10-04 改过它的提示措辞，这里让它**可验证** */
    sigBarText: await ev("(function(){var b=document.getElementById('sigBarM');return b?(b.textContent||'').replace(/\\s+/g,' ').trim().slice(0,80):'';})()"),
    /* ★ 2026-10-04：大盘状态灯（休市/开市）与"下一个交易日" —— 用户直接读的两处文案，
     *   判定权在服务端 `trading_days.sessionOf()`（经 `/api/health` 的 `session`）。
     *   这里读出**页面实际显示的字**，供与日历对拍（节假日最容易错）。 */
    session: await ev("(function(){try{var h=window.__lastHealth;return '';}catch(e){return '';}})()"),
    /* 大盘状态灯：桌面与手机**同一个 id**（`#mktTxt`，见两个页面的标记） */
    mktText: await ev("(function(){var e=document.getElementById('mktTxt');return e?(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,70):'(无 #mktTxt)';})()"),
    /* ★ 2026-11-07：**先等首屏内容**（见 page_probe 的 waitSel），并如实报等了多少毫秒；
     *   同时读错误盒与"数据日/更新时间"——没有这两项时，0 行分不清"没数据"与"取数失败"。
     *   （实测：本机东财直连不可达时，看板要 ~8s 才落到 `/api/ulist` 兜底，3.5s 读到的 0 行是假象。） */
    firstRowWaitMs: waitMs,
    errText: await ev("(function(){var e=document.getElementById('errBox');return e&&!e.hidden?(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,140):'';})()"),
    asOfText: await ev("(function(){var e=document.getElementById('asOf')||document.getElementById('lastUpdate');return e?(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,60):'';})()"),
    dayBadge: await ev("(function(){var e=document.getElementById('dayBadge');return e?(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,40):'';})()"),
    usQuality: await ev("(function(){var e=document.getElementById('usQuality');return e?(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,80):'';})()"),
    usCount: await ev("(function(){var e=document.getElementById('usCount');return e?(e.textContent||'').trim():'';})()"),
    usIndices: await ev("document.querySelectorAll('#usIndices .idx').length"),
    /* ★ 2026-11-09：/us 默认视图是 A 股链评估表（`.crow[data-chain]`），行业卡是第二视图。
     *   只数 `#usGroups .row` 会在默认视图下恒为 0（把"已渲染 35 条链"误报成空页）。 */
    usRows: await ev("document.querySelectorAll('#usChains .crow[data-chain]').length + document.querySelectorAll('#usGroups .row').length"),
    usChainRows: await ev("document.querySelectorAll('#usChains .crow[data-chain]').length"),
    usGroupRows: await ev("document.querySelectorAll('#usGroups .row').length"),
    /* ★ 布局类读数（2026-10-04）：`innerWidth` 与"是否有横向溢出"—— 后者是**手机视口才会暴露**的
     *   那类 CSS 问题（桌面 1920 宽下永远不出现）。`overflow` > 0 通常意味着某元素撑破了视口。 */
    layout: await ev("JSON.stringify({w: innerWidth, h: innerHeight, doc: document.documentElement.scrollWidth, overflow: document.documentElement.scrollWidth - innerWidth})"),
    /* ★ 2026-10-04（第 3 版，**这版可靠**）：判"用户能不能真的横向滚"。
     *   踩过的两个坑：
     *     ① 看 `scrollWidth` / 列"比视口宽的元素" ⇒ 桌面页 320px 下有 **2370 个**元素比视口宽，
     *        绝大多数在 `#chips`（`overflow-x:auto`）里被裁剪、**不**让页面出滚动条；
     *     ② 看 `scrollTo(99999)` 后的 `scrollX` ⇒ 给根元素加 `overflow-x:hidden` 之后**它仍非零**
     *        （偏移设得上、只是没有可见内容跟着动）⇒ **分不清"真能滚"与"被裁剪"**。
     *   ⇒ 终版用**决定性**的量法：把 `scrollLeft` 设到极大，看**可见元素的 `getBoundingClientRect().left`
     *     有没有真的变**。变了 = 有可滚内容（用户能平移）；纹丝不动 = 偏移是空的。
     *   ⚠ **判据还取决于是"桌面语境"还是"移动语境"**（2026-10-04 实测，桌面页 @320px）：
     *     桌面 UA ⇒ `userCanPan:true`（真的平移）；移动 UA ⇒ 同样有 20px 溢出但 `userCanPan:false`
     *     （被裁剪、不平移）。⇒ 用本读数时必须**连语境一起说**，否则同一个数字可以得出相反结论。 */
    scrollMetrics: await ev(`(function(){
      try {
        var de = document.documentElement, b = document.body;
        var probes = [document.querySelector('header'), document.querySelector('.wrap'), document.querySelector('.tablebox')].filter(Boolean);
        var before = probes.map(function (e) { return Math.round(e.getBoundingClientRect().left); });
        de.scrollLeft = 99999; b.scrollLeft = 99999;
        var after = probes.map(function (e) { return Math.round(e.getBoundingClientRect().left); });
        var moved = before.some(function (v, i) { return v !== after[i]; });
        var out = { hasOverflow: de.scrollWidth > de.clientWidth, delta: de.scrollWidth - de.clientWidth,
          forcedScrollX: window.scrollX, userCanPan: moved };
        de.scrollLeft = 0; b.scrollLeft = 0;
        return JSON.stringify(out);
      } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`),
    healthCmp: await ev(`(async function(){
      try {
        if (!window.SnapHealth || !SnapHealth.assess) return '无 SnapHealth';
        /* 两页的加载函数名不同：桌面 loadHealth、手机 loadHealthM（同源逻辑、不同入口） */
        var fn = (typeof loadHealth === 'function') ? 'loadHealth' : (typeof loadHealthM === 'function' ? 'loadHealthM' : null);
        if (!fn) return '找不到健康加载函数';
        var ren = (typeof renderHealth === 'function') ? 'renderHealth' : (typeof renderHealthM === 'function' ? 'renderHealthM' : null);
        if (!ren) return '找不到健康渲染函数';
        var orig = window[ren], cap = null;
        window[ren] = function (h) { cap = h; return orig.apply(this, arguments); };
        await window[fn]();
        window[ren] = orig;
        if (!cap) return '没抓到载荷';
        var hb = document.getElementById('healthBox'), shown = hb ? (((hb.className || '').match(/lv-(\\w+)/) || [])[1] || null) : null;
        var mine = SnapHealth.assess(cap).level;
        return JSON.stringify({ server: cap.level, shown: shown, browser: mine, same: cap.level === shown });
      } catch (e) { return 'ERR:' + e.message; }
    })()`),
  };
}

module.exports = { readDom };
