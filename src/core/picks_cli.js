/* =============================================================================
 * picks_cli.js — **选股链的命令行入口**（P2 第 19 步从 picks_core.js 拆出，812 行正文）
 *
 * 内容（原样搬运，逐字节未改）：`node picks_core.js --dry|--export|--reexport|--backfill N|--streak|
 *   --split|--boards|--short|--mid|--cost|--sticky|--cap|--promote|--char|--screen|--ic|--wf …`
 *   的参数解析与全部打印。
 *
 * ★★ 与其它 21 个模块**不同的交接方式**：CLI 依赖整个宿主，所以由宿主把**自己交出去**
 *   （`if (require.main === module) require("./picks_cli.js").main(module.exports)`），
 *   而不是 `require("./picks_core.js")` —— 后者会在层依赖图里造一个环（lint ③ 判红），
 *   而且拿到的是半成品 exports。
 *
 * ★ 为什么正文能**逐字节**搬过来：`if (require.main === module) { … }` 里的内层正文本来就缩进 2 格，
 *   直接进 `function main(PC) { … }` 不用改一个字符；只有「名字从哪来」变了 ——
 *   `_p2_19_prep.js` 的词法判据给出：**33 个**在宿主导出面里（解构即可）、**3 个**不在
 *   （`DATA`/`DIR` 是数据根常量、`round1` 是 `picks_stats` 的取整工具）⇒ 那 3 个由本文件自己 require。
 *   ⚠ 以后若在 `module.exports` 里删/改一个名字，这条链会在这里**当场 ReferenceError**（不是静默降级）。
 * ==========================================================================*/
"use strict";
const DATA = require("../../data_root.js").DATA;   /* 数据/台账目录（与 picks_core 同源） */
const DIR = DATA;
const Stats = require("./picks_stats.js");
const round1 = Stats.round1;                        /* CLI 里只有 1 处用它（重叠率百分比） */

function main(PC) {
  /* 宿主导出面按需解构（33 个；`_p2_19_prep.js` 算出来的，不是手写的） */
  const { CFG, IC_FACTORS, SCREEN, backfill, boardsPlan, buildCtx, capPlan, charCheck, compositeIC, costPlan, defsConsistent, exportData, factorIC, listDays, loadLog, loadWalkforward, mergeDays, midPlan, panelReport, pickDay, promotionCheck, runToday, saveLog, saveWalkforward, screenIC, screenPortfolio, shortPlan, stickyPlan, streaks, trackMetaOf, verify, walkforward, walkforwardAll } = PC;
  const args = process.argv.slice(2);
  const HAS = n => args.indexOf(n) >= 0;
  const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
  const fmtPct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
  /* 排序变体：--variant s1 / --s1 简写。缺省 = CFG.variant（v2） */
  const VAR = (function () {
    const i = args.indexOf("--variant");
    if (i >= 0 && args[i + 1]) return args[i + 1];
    return HAS("--s1") ? "s1" : undefined;
  })();
  const top = gi("--top", CFG.top);
  /* 变体开关：--fade 用短线反转变体；--no-cont 关掉分档连续化（默认开） */
  const VOPT = { top: top, fade: HAS("--fade"), cont: HAS("--no-cont") ? false : undefined, variant: VAR };
  const t0 = Date.now();
  try {
    const ctx = buildCtx(DATA, {});
    if (ctx.error) { console.error("[picks] " + ctx.error); process.exit(1); }

    if (HAS("--backfill")) {
      const n = gi("--backfill", 30);
      const days = backfill(ctx, n, { top: top, variant: VAR });
      const log = loadLog(DATA);
      log.days = mergeDays(log.days, days, ctx);
      const s = saveLog(DIR, log, ctx);
      const last = days.length ? days[days.length - 1] : null;
      console.log("[picks] 回放 " + days.length + " 日 → 日志现 " + s.days + " 日（回放日标记 bf:true）");
      if (last) console.log("[picks] 最后一日两榜：短线 " + (last.picks || []).length + " 只 / 中线 " +
        (last.picksMid || []).length + " 只（中线准入剔除 " + (last.midRejectedN == null ? "—" : last.midRejectedN) + " 只）");
      if (HAS("--export")) {
        const e = exportData(DIR, Object.assign({ ctx: ctx }, VOPT));
        if (e.saved) console.log("[picks] → " + e.path + "（" + Math.round(e.bytes / 1024) + " KB）");
        else console.log("[picks] 导出失败：" + e.error);
      }
      process.exit(0);
    }

    if (HAS("--streak")) {
      const log = loadLog(DATA);
      /* 两条轨道各打印一份 —— 拆榜的意义就在这里：两榜的连榜与档位结论是**两个**读数 */
      const printStreak = (rowKey) => {
        const trk = CFG.TRACKS[rowKey], metaT = trackMetaOf(rowKey);
        /* ★ 必须按**当前规则**过滤：日志里还留着改版前的记录（如那一天的 v1 实盘日），
         * 不按规则过滤就会把两套规则的入选记录当成一套来数连榜 —— 这正是 streaks() 的
         * opts.rule 存在的理由，而此前 CLI 一直没传（数据包那边由 curDays 兜住了）。 */
        const ld = listDays(log.days, { listField: trk.listField, rule: CFG.rule });
        const rows = streaks(log.days, { listField: trk.listField, track: rowKey, rule: CFG.rule });
        const cur = rows.filter(x => x.isCurrent);
        console.log("\n===== " + trk.label + "连榜（" + metaT.profileLabel + " · 退出 " + metaT.exitRule + "）=====");
        console.log("可测量日志 " + ld.days.length + " / " + ld.total + " 日" +
          (ld.unmeasured ? "（" + ld.unmeasured + " 日没有这份名单 → 既不算入选也不算缺席）" : "") +
          "；当前在榜 " + cur.length + " 只；连榜≥3 天 " + cur.filter(x => x.streak >= 3).length + " 只");
        cur.slice(0, 15).forEach(r => console.log("  " + String(r.streak).padStart(2) + " 天  " +
          (r.name || r.code).padEnd(8) + r.code + "  跨度 " + r.spanDays + " 天 / 缺口 " + r.gaps +
          " / 资金确认 " + r.flowDays + " 天  最近 " + r.lastDate + "  分 " + r.lastScore));
        const v = verify(log.days, ctx, { listField: trk.listField, rule: CFG.rule });
        console.log("\n  连榜档位 × 前瞻收益（问：连榜越长是否越值得建仓）");
        console.log("  " + "档位".padEnd(8) + v.horizons.map(h => (h + "日 均值/胜率/n").padEnd(22)).join("") + "结论");
        Object.keys(v.buckets).forEach(b => {
          let line = "  " + (b + "天").padEnd(8);
          v.horizons.forEach(h => { const x = v.buckets[b][h];
            line += ((x.mean == null ? "—" : x.mean.toFixed(2) + "%") + " / " + (x.win == null ? "—" : x.win.toFixed(0) + "%") + " / " + x.n).padEnd(22); });
          const f = v.buckets[b][v.horizons[0]];
          console.log(line + (f ? f.verdict : ""));
        });
        console.log("  样本：成熟 " + v.sample.matured + " 笔 / 未成熟 " + v.sample.pending +
          " 笔 · 独立交易日 " + v.sample.maturedDays + "（样本量 ≠ 证据量）");
      };
      console.log("\n===== 选股连榜：**短线 / 中线两榜**（日志 " + log.days.length + " 日）=====");
      CFG.TRACK_ORDER.forEach(printStreak);
      const lastDay = log.days.length ? log.days[log.days.length - 1] : null;
      if (lastDay && Array.isArray(lastDay.picksMid)) {
        const s = {}; (lastDay.picks || []).forEach(p => { s[p.code] = 1; });
        const both = lastDay.picksMid.filter(p => s[p.code]).length;
        console.log("\n今日两榜重叠 " + both + "/" + lastDay.picksMid.length + " = " +
          (lastDay.picksMid.length ? Math.round(both / lastDay.picksMid.length * 100) : "—") + "%" +
          "（排序相同 → 这个数就是中线准入把它们分开了多少）");
      }
      console.log("\n局限：① 股性/质量为当前快照（前视偏差）② 池子含幸存者偏差 ③ 未计交易成本 ④ 连榜不是收益预测" +
        " ⑤ 两榜**排序相同**，差别只在准入与评估口径 ⑥ 中线准入四条是工程约束，不是收益主张");
      process.exit(0);
    }

    if (HAS("--reexport")) {
      /* 只按现有日志重算数据包，**不重跑当日选股、不写日志**。
       * 用途：改了规则/面板/渲染后刷新 picks_data.js —— 若走 --export 会用"当前快照"
       * 重算今天并覆盖日志里的实盘记录，盘后快照资金流不全时会静默降低数据质量。 */
      const log = loadLog(DATA);
      const e = exportData(DIR, Object.assign({ ctx: ctx }, VOPT));
      if (e.saved) console.log("[picks] 只重算数据包（日志未改动：仍 " + log.days.length + " 日）→ " + e.path + "（" + Math.round(e.bytes / 1024) + " KB）");
      else console.error("[picks] 导出失败：" + e.error);
      process.exit(e.saved ? 0 : 1);
    }

    if (HAS("--split")) {
      const sp = panelReport(ctx, VOPT);
      if (sp.error) { console.error("[picks] " + sp.error); process.exit(1); }
      const hs = sp.panel.horizons, H = sp.panel.mainHorizon;
      const LBL = { new: "新进(1天)", hold: "持续(≥2天)", hold2: "连榜 2 天", hold3: "连榜 ≥3天", none: "未入选(对照)" };
      console.log("\n===== 两假设拆分：全池面板（" + sp.panel.days + " 个交易日 × " + sp.panel.universe + " 只 × 定义 " +
        sp.panel.definitions.join("/") + "）=====");
      console.log("数据：日线 " + sp.panel.barsN + " 根，来源 " + (sp.panel.barsSource || "—") +
        (sp.panel.barsLong ? "（长历史）" : "⚠ 短历史回退") +
        " | 位置窗口 " + CFG.POS_WIN + " 日（不足的日子剔除 " + (sp.panel.skippedShortWin || 0) + " 天）" +
        " | **独立窗口 " + sp.panel.indepWindows + " 个**（= 天数 ÷ " + H + "，不是相邻交易日数）");
      console.log("口径：mean 绝对收益 | exc 池内超额（减当日全截面均值） | vsIndex 相对**大盘指数**超额 | " +
        "netAt 固定期限净收益（扣往返成本） | resid 残差（score 对 prev20 **正交化**后再回归）");
      console.log("结论列取自 exc / vsIndex —— 大盘涨的时候谁都是正的，绝对收益说明不了选股能力\n");
      Object.keys(sp.defs).forEach(k => {
        const d = sp.defs[k];
        console.log("── " + k + "（每日入选 " + d.top + " 只，共 " + d.selected + " 个入选股票日，首日 " + d.warmupExcluded + " 个不计入分组）");
        console.log("   " + "分组".padEnd(14) + "n".padStart(7) + hs.map(h => (h + "日均值").padStart(10)).join("") +
          (H + "日超额").padStart(11) + (H + "日vs大盘").padStart(12) + (H + "日净收益").padStart(12) + (H + "日残差").padStart(11) +
          "前20日涨幅".padStart(11) + "  结论");
        ["new", "hold", "hold2", "hold3", "none"].forEach(g => {
          const x = d.groups[g], m = x[H];
          console.log("   " + LBL[g].padEnd(14) + String(m.n).padStart(7) +
            hs.map(h => (x[h].mean == null ? "—" : (x[h].mean > 0 ? "+" : "") + x[h].mean.toFixed(2) + "%").padStart(10)).join("") +
            (m.exc == null ? "—" : (m.exc > 0 ? "+" : "") + m.exc.toFixed(2) + "%").padStart(11) +
            (m.vsIndex == null ? "—" : (m.vsIndex > 0 ? "+" : "") + m.vsIndex.toFixed(2) + "%").padStart(12) +
            (m.netAt == null ? "—" : (m.netAt > 0 ? "+" : "") + m.netAt.toFixed(2) + "%").padStart(12) +
            (m.resid == null ? "—" : (m.resid > 0 ? "+" : "") + m.resid.toFixed(2) + "%").padStart(11) +
            (x.prev20 == null ? "—" : (x.prev20 > 0 ? "+" : "") + x.prev20.toFixed(1) + "%").padStart(11) +
            "  " + (m.verdict || "—"));
        });
        console.log("");
      });
      console.log("日级配对（重叠窗口下的诚实口径）：");
      Object.keys(sp.defs).forEach(k => { const p = sp.defs[k].paired;
        console.log("  " + k.padEnd(7) + "可比 " + String(p.days).padStart(3) + "/" + sp.panel.days + " 天   持续占优 " +
          String(p.holdBetter).padStart(3) + " 天 / 新进占优 " + String(p.newBetter).padStart(3) + " 天   平均差 " +
          (p.meanDiff == null ? "—" : (p.meanDiff > 0 ? "+" : "") + p.meanDiff.toFixed(2) + "%") +
          (p.newBetter > p.holdBetter ? "   → 新进占优" : (p.holdBetter > p.newBetter ? "   → 持续占优" : "   → 平手"))); });
      console.log("  三档是否一致：" + (defsConsistent(sp) ? "一致" : "**不一致**（同一结论在 top10/30/100 下方向不同 → 不能当稳健结论）"));
      console.log("  score 与 prev20 的相关系数（近 1 说明 ②项与 prev20 本是同一个量、旧版残差是共线的）：" +
        hs.map(h => h + "日 " + (sp.panel.corrScorePrev20[h] == null ? "—" : sp.panel.corrScorePrev20[h])).join(" · "));
      console.log("  环节规模：共 " + (sp.panel.segSize ? sp.panel.segSize.segs : "—") + " 个环节，" +
        (sp.panel.segSize ? ("单成员 " + sp.panel.segSize.single + " 个 / ≤2 成员 " + sp.panel.segSize.le2 +
          " 个 / 中位 " + sp.panel.segSize.p50 + " / 最大 " + sp.panel.segSize.max) : "—") +
        "（单成员环节的 ④ 项已置 null，不再与 ② 重复计分）");
      console.log("全池基准（所有可打分股票日）：");
      hs.forEach(h => { const b = sp.baseline[h];
        console.log("  " + h + "日  n=" + b.n + "  均值 " + (b.mean == null ? "—" : b.mean.toFixed(2) + "%") +
          "  中位 " + (b.median == null ? "—" : b.median.toFixed(2) + "%") + "  胜率 " + (b.win == null ? "—" : b.win.toFixed(0) + "%")); });
      /* ── 两层基准：上面那行是「池内等权」，下面这行才是「大盘」。
       *    只有池内相对 = 拿 beta 当 alpha（全池一起跑输时池内超额可以很漂亮）。 */
      const IX = sp.panel.index;
      if (IX && IX.ok) {
        const names = (IX.bench && IX.bench[IX.primary]) ? IX.bench[IX.primary].name : IX.primary;
        console.log("大盘基准（主基准 " + names + " " + IX.primary + "，由池流通市值中位数 " +
          (IX.pick && IX.pick.medianCapYi != null ? IX.pick.medianCapYi + " 亿" : "—") + " 实测选定）：");
        hs.forEach(h => {
          const b = (IX.bench[IX.primary] || { mk: {} }).mk[h] || {};
          console.log("  " + h + "日  指数均值 " + (b.mean == null ? "—" : b.mean.toFixed(2) + "%") +
            "  池等权 − 指数（theme）= " + (IX.theme[h] == null ? "—" : (IX.theme[h] > 0 ? "+" : "") + IX.theme[h].toFixed(2) + "%") +
            "  → vsIndex = exc + theme");
        });
        console.log("  其它基准（同期均值，" + hs.map(h => h + "日").join("/") + "）：" +
          Object.keys(IX.bench).map(c => {
            const m = IX.bench[c].mk, last = m[hs[hs.length - 1]];
            return IX.bench[c].name + " " + (last && last.mean != null ? last.mean.toFixed(2) + "%" : "—");
          }).join(" · "));
      } else {
        console.log("大盘基准：**不可用** —— " + ((IX && (IX.reason || (IX.pick && "指数缺失"))) || "index_bars.js 未生成") +
          "（跑 node index_fetch.js 生成；在此之前只有「池内相对」超额）");
      }
      console.log("量能状态：面板区间 [" + (sp.regime && sp.regime.panelRange ? sp.regime.panelRange.join(",") : "—") +
        "] 跨越 " + (sp.regime ? sp.regime.panelStates : "—") + " 种状态 " +
        JSON.stringify(sp.regime ? sp.regime.panelStatesDetail : {}) +
        " → 量能条件化回测" + (sp.regime && sp.regime.canBacktest ? "**已可做**" : "仍不可做"));
      console.log("\n读法：" + sp.notes[1]);
      console.log("        " + sp.notes[2]);
      console.log("\n局限：");
      sp.limitations.forEach(x => console.log("  ⓘ " + x));
      process.exit(0);
    }

    /* ── 排序变体对照：只做短线时，唯一值得试的是"把实测符号错的因子改过来" ──────────
     * 判据全部按本项目既定纪律：全样本 + **前后半段留出** + 名单重叠率 + 独立窗口数。
     * 少任何一个都不许转正（前几轮就是这么否掉连榜与 fade 的）。 */
    if (HAS("--char")) {
      /* 股性专项：把"股性该不该进排序"打印成一张可判的表（与界面同一份 charCheck） */
      const ic = factorIC(ctx, Object.assign({}, VOPT, { horizons: [1, 3, 5, 10, 20] }));
      if (ic.error) { console.error("[picks] " + ic.error); process.exit(1); }
      const sc = screenIC(ic, {});
      const cc = charCheck(ctx, { mainH: 3 }, ic, sc,
        { picks: pickDay(ctx, ctx.n - 1, { live: true, top: top, variant: VAR }).map(p => p.code) });
      if (cc.error) { console.error("[picks] " + cc.error); process.exit(1); }
      console.log("\n===== 股性该不该进排序（可回放版）=====");
      console.log("公式：" + cc.formula + "　窗口 " + cc.window + " 日　含换手项：" + cc.turnoverIncluded);
      console.log("与存档 s30 的一致性：秩相关 " + cc.agree.rankCorr + "（n=" + cc.agree.n + "）");
      console.log("现行权重：" + cc.weightNow + " 分 —— " + cc.weightNowWhy);
      console.log("方向假设：+1（" + cc.signWhy + "）\n");
      console.log("期限".padEnd(6) + "IC".padStart(9) + "t".padStart(8) + "两半段".padStart(8) +
        "方向".padStart(8) + "有效价差".padStart(10) + "与③量比".padStart(10) + "正交化IC".padStart(11) + "  判读");
      Object.keys(cc.byH).forEach(h => {
        const x = cc.byH[h];
        console.log((h + "日").padEnd(6) + String(x.ic).padStart(9) + String(x.t).padStart(8) +
          (x.sameSign ? "同号" : "反号").padStart(8) +
          (x.aligned ? "一致" : "相反").padStart(8) + (x.edge + "%").padStart(10) +
          String(x.corrWith).padStart(10) + String(x.icResid).padStart(11) + "  " + x.verdict);
      });
      console.log("\n今日短线榜的股性分布：榜内中位 " + cc.list.listMedian + " vs 全池中位 " + cc.list.poolMedian +
        "（<15 的 " + cc.list.below15 + " 只 / ≥25 的 " + cc.list.above25 + " 只，n=" + cc.list.n + "）");
      console.log("   → " + cc.list.note);
      console.log("\n结论（四关全过才算可用）：");
      console.log("  " + cc.verdict.text.replace(/<\/?b>/g, ""));
      console.log("\n复现：node picks_core.js --char");
      process.exit(0);
    }

    if (HAS("--mid")) {
      const mp = midPlan(ctx, VOPT);
      if (mp.error) { console.error("[picks] " + mp.error); process.exit(1); }
      console.log("\n===== 中线作战板（profile " + mp.profileLabel + "）=====");
      console.log("面板 " + mp.days + " 天 × " + mp.universe + " 只 · 主口径 " + mp.mainH +
        " 日 · 往返成本 " + mp.cost + "%");
      console.log("退出规则：" + mp.hold.maxDays + " 日内先触发的先离场 —— 止损 " + mp.hold.stopPct +
        "% / 止盈 +" + mp.hold.takePct + "% / 收盘跌破 MA" + mp.hold.maExit);
      console.log("\n【★ 证据门槛】非重叠窗口 " + mp.gate.indepWindows + " 个（G3 要求 ≥ " + mp.gate.need + "）→ " +
        (mp.gate.ok ? "可判" : "**不可判**"));
      console.log("  " + mp.gate.why);
      console.log("\n【持仓时间】");
      console.log("  ① 评估前瞻期限：" + mp.exit.horizons.join("/") + " 日（主口径 " + mp.exit.mainH + " 日）");
      console.log("  ② 退出规则上限：" + mp.exit.maxDays + " 个交易日（**从次日起判定，T+1**）");
      console.log("  ③ **实测**持有：均值 " + mp.exit.mean + " 天，中位 " + mp.exit.median + " 天（n=" + mp.exit.n +
        "；未入选对照 " + mp.exit.controlMean + " 天）");
      console.log("     分布：" + Object.keys(mp.exit.dist || {}).map(k => k + "天 " + mp.exit.dist[k] + "%").join(" · "));
      console.log("     离场原因（" + mp.exit.reasonGroup + "，n=" + mp.exit.reasonN + "）：" +
        Object.keys(mp.exit.reasons || {}).map(k => k + " " + mp.exit.reasons[k] +
          " 次（" + Math.round(mp.exit.reasons[k] / Math.max(1, mp.exit.reasonN) * 100) + "%）").join(" · "));
      console.log("     → 成本/天 = " + mp.cost + "% ÷ " + mp.exit.mean + " 天 = **" + mp.exit.costPerDay +
        "%/天**；净/天 " + fmtPct(mp.exit.netPerDay));
      console.log("\n【分组读数】**只作观察，不作结论**（窗口不足）：");
      [["新进", mp.groups["new"]], ["持续", mp.groups["hold"]], ["未入选对照", mp.groups.control]].forEach(x => {
        console.log("  " + x[0].padEnd(10) + "n=" + String(x[1].n).padStart(6) + " 均值 " + fmtPct(x[1].mean) +
          " 超额 " + fmtPct(x[1].exc) + " 净 " + fmtPct(x[1].net) +
          (x[1].winNet == null ? "" : " 净胜率 " + x[1].winNet + "%"));
      });
      console.log("\n【按量能状态】每一格都 ≤4 个独立窗口 → 只能当**假设**：");
      Object.keys(mp.states || {}).forEach(st => {
        const m = mp.states[st];
        console.log("  " + st.padEnd(6) + String(m.days).padStart(4) + " 天 /" + String(m.windows).padStart(3) +
          " 窗口   超额 " + fmtPct(m.exc) + "  净 " + fmtPct(m.net) + "  n=" + m.n);
      });
      console.log("\n【中线真正缺的东西：输入】");
      console.log("  " + ((mp.inputs || {}).note || "—"));
      if (mp.inputs) {
        console.log("  情绪/资金面存档：" + mp.inputs.archiveDays + " 天 / 需 " + mp.inputs.gateDays + " 天 → " +
          (mp.inputs.canReplay ? "可回放" : "**不可回放**"));
        console.log("  尚不可回放的输入：" + (mp.inputs.missing || []).join(" · "));
      }
      console.log("\n【最高证据等级】" + (mp.topGrade || {}).grade + " —— " + (mp.topGrade || {}).why);
      console.log("\n启用方式：node picks_core.js --split --profile mid（或 --profile swing）");
      process.exit(0);
    }

    if (HAS("--boards")) {
      const bp = boardsPlan(ctx, VOPT);
      if (bp.error) { console.error("[picks] " + bp.error); process.exit(1); }
      console.log("\n===== 短线 / 中线 两套作战板对照 =====");
      console.log("  " + "板子".padEnd(12) + "口径".padEnd(26) + "持有均值".padStart(9) + "中位".padStart(6) +
        "上限".padStart(6) + "成本/天".padStart(9) + "窗口".padStart(12) + "  判据");
      bp.rows.forEach(r => console.log("  " + r.name.padEnd(12) + String(r.profile).padEnd(26) +
        String(r.holding).padStart(9) + String(r.holdingMedian).padStart(6) + String(r.maxDays).padStart(6) +
        String(r.costPerDay + "%").padStart(9) + String(r.windows + "/" + r.need).padStart(12) +
        "  " + r.verdict));
      console.log("\n  " + "板子".padEnd(12) + "主导离场机制".padStart(16) + "  排序口径");
      bp.rows.forEach(r => console.log("  " + r.name.padEnd(12) + String(r.mainExit).padStart(16) + "  " + r.ranking));
      console.log("\n【期限 × 状态 路由表】（路由的两个维度，只按一个会漏掉一半）");
      console.log("  " + "状态".padEnd(8) + "短线天数/窗口".padStart(14) + "短线路由".padStart(10) +
        "短线超额".padStart(10) + "短线净".padStart(9) + "中线超额".padStart(10) + "中线净".padStart(9) +
        "中线窗口".padStart(9) + "  该用");
      bp.route.forEach(r => console.log("  " + r.state.padEnd(8) +
        String(r.shortDays + "/" + r.shortWin).padStart(14) + String(r.shortRule).padStart(10) +
        fmtPct(r.shortPickExc).padStart(10) + fmtPct(r.shortNet).padStart(9) +
        fmtPct(r.midExc).padStart(10) + fmtPct(r.midNet).padStart(9) +
        String(r.midWin).padStart(9) + "  " + r.pick));
      console.log("  " + bp.routeNote);
      console.log("\n【为什么是两套板子而不是两套参数】");
      (bp.explanation || []).forEach((x, i) => console.log("  " + (i + 1) + ") " + x));
      process.exit(0);
    }

    if (HAS("--short")) {
      /* 「只做短线」命令行作战板 —— 与界面上那一块同源（都来自 shortPlan） */
      const sp = shortPlan(ctx, VOPT);
      if (sp.error) { console.error("[picks] " + sp.error); process.exit(1); }
      console.log("\n===== 只做短线：作战板（profile " + sp.profileLabel + "）=====");
      console.log("面板 " + sp.days + " 天 × " + sp.universe + " 只 · 主口径 " + sp.mainH +
        " 日 · 非重叠窗口 " + sp.indepWindows + " 个 · 往返成本 " + sp.roundTripCostPct + "%");
      console.log("退出规则：" + sp.hold.maxDays + " 日内先触发的先离场 —— 止损 " + sp.hold.stopPct +
        "% / 止盈 +" + sp.hold.takePct + "% / 收盘跌破 MA" + sp.hold.maExit);
      console.log("\n【持仓时间】三个不同的量，别混成一个数：");
      console.log("  ① 评估前瞻期限：" + sp.exit.horizons.join("/") + " 日（主口径 " + sp.exit.mainH + " 日）—— 用来量收益的");
      console.log("  ② 退出规则上限：" + sp.exit.maxDays + " 个交易日（" + sp.exit.stopPct + "% / +" +
        sp.exit.takePct + "% / 破 MA" + sp.exit.maExit + " / 到期），**从次日起判定（T+1）**");
      console.log("  ③ **实测**持有：均值 " + sp.exit.mean + " 天，中位 " + sp.exit.median + " 天（n=" + sp.exit.n +
        "；未入选对照 " + sp.exit.controlMean + " 天）");
      console.log("     分布：" + Object.keys(sp.exit.dist || {}).map(k => k + "天 " + sp.exit.dist[k] + "%").join(" · "));
      console.log("     离场原因（" + sp.exit.reasonGroup + "，n=" + sp.exit.reasonN + "）：" +
        Object.keys(sp.exit.reasons || {}).map(k => k + " " + sp.exit.reasons[k] +
          " 次（" + Math.round(sp.exit.reasons[k] / Math.max(1, sp.exit.reasonN) * 100) + "%）").join(" · "));
      console.log("     → 成本/天 = " + sp.roundTripCostPct + "% ÷ " + sp.exit.mean + " 天 = **" + sp.exit.costPerDay +
        "%/天**（打平至少要有这么多毛超额/天）；净/天 " + fmtPct(sp.exit.netPerDay));
      console.log("\n【成本纪律】" + sp.costLaw.note);
      sp.costLaw.perHold.forEach(x => console.log("  持有 " + x.days + " 天 → 成本/天 " + fmtPct(x.costPerDay) +
        "  ← 打平至少要有这么多毛超额/天"));
      console.log("\n【排序变体实测】（top10 · new 组 · " + sp.mainH + " 日超额；净＝扣 " + sp.roundTripCostPct + "% 成本）");
      console.log("  " + "口径".padEnd(28) + "全样本n".padStart(9) + "全样本超额".padStart(12) +
        "全样本净".padStart(11) + "前半超额".padStart(11) + "后半·留出".padStart(11) +
        "后半净".padStart(10) + "与v2重叠".padStart(11) + "  判据");
      sp.rows.forEach(r => console.log("  " + r.label.padEnd(28) + String(r.full.n).padStart(9) +
        fmtPct(r.full.exc).padStart(12) + fmtPct(r.full.net).padStart(11) +
        fmtPct(r.half1.exc).padStart(11) + fmtPct(r.half2.exc).padStart(11) +
        fmtPct(r.half2.net).padStart(10) +
        String(r.overlap == null ? "基准" : r.overlap + "%").padStart(11) +
        "  " + (r.passed ? "**过**" : "未过")));
      console.log("\n【按量能状态】（top10 · new 组超额 / 净）：");
      const sts = Object.keys(sp.states.v2 || {});
      sts.forEach(st => {
        const line = ["v2", "s1", "auto"].map(k => {
          const m = (sp.states[k] || {})[st];
          return (m ? (fmtPct(m.exc) + " / " + fmtPct(m.net)) : "—").padStart(20);
        }).join("");
        const days = ((sp.states.v2 || {})[st] || {}).days || 0;
        console.log("  " + st.padEnd(6) + String(days).padStart(4) + " 天 /" +
          String(Math.floor(days / sp.mainH)).padStart(3) + " 窗口" + line);
      });
      console.log("  " + "状态".padEnd(6) + " ".repeat(11) + ["v2", "s1", "auto"].map(k => k.padStart(20)).join(""));
      console.log("\n【今日状态】" + (sp.stateNow || "未知") + " → 建议规则 **" + sp.advice.rule + "**");
      console.log("  " + sp.advice.why);
      console.log("\n【判据结论】" + (sp.verdict.pass ? "**可转正**" : "**不转正**"));
      console.log("  " + sp.verdict.text);
      if (sp.verdict.s1text) console.log("  " + sp.verdict.s1text);
      console.log("\n启用方式：node picks_core.js --export --variant auto   （或 --s1 用不带路由的 s1）");
      process.exit(0);
    }

    /* ── 候选因子筛选：「还能不能优化」这个问题必须用**筛过一遍**来回答 ──────────────
     * 三步：① 单因子四关筛选 ② 等权合成的 IC ③ **合成的组合层**（IC 正不代表选出的票能赚）。 */
    /* ── 成本侧作战计划：换手率 + 「最优持有期」曲线 ─────────────────────────────
     * 承接因子筛选的结论（信号强度 0.04–0.13% vs 成本 0.30%）：既然找不到更强的信号，
     * 能动的只有成本 —— 而成本/天 = 往返成本 ÷ 持有天数。 */
    if (HAS("--cost")) {
      const cp = costPlan(ctx, VOPT);
      if (cp.error) { console.error("[picks] " + cp.error); process.exit(1); }
      const tn = cp.turnover;
      console.log("\n===== 成本侧作战计划：换手率 + 最优持有期 =====");
      console.log("面板 " + cp.days + " 天 · 每日 top" + cp.topN + " · 往返成本 " + cp.cost + "%");
      console.log("\n① 换手率（含环节上限，与实盘同一套 selectTop）");
      console.log("  每日平均替换 " + tn.avgChanged + " / " + cp.topN + " 只（" + tn.pairs + " 对相邻日）" +
        " · 完全没换 " + tn.noChangeDays + " 天 · 全换 " + tn.fullChangeDays + " 天");
      console.log("  替换只数分布：" + Object.keys(tn.dist).sort((a, b) => a - b)
        .map(k => k + "只 " + tn.dist[k] + "天").join(" · "));
      console.log("  隐含持有期（top÷替换）=" + tn.impliedHold + " 天　退出规则实测持有 = " + tn.exitDays + " 天");
      console.log("  ★ 两个口径不是同一件事。照名单每天调仓的成本/天 = " + tn.costPerDayList +
        "%，按退出规则持有 = " + tn.costPerDayHold + "%（差 " +
        Math.round(tn.costPerDayList / tn.costPerDayHold * 10) / 10 + " 倍）");
      console.log("\n② 毛超额 / 净收益 随持有期的变化（净 = 超额 − " + cp.cost + "%）");
      console.log("  期限  天数  独立窗口   毛      毛/天     净      净/天     t     前半     后半");
      cp.rows.forEach(r => console.log("  " + String(r.h).padStart(3) + "日" + String(r.days).padStart(6) +
        String(r.indep).padStart(8) + fmtPct(r.gross).padStart(9) + fmtPct(r.grossPerDay).padStart(9) +
        fmtPct(r.net).padStart(9) + fmtPct(r.netPerDay).padStart(9) + String(r.t).padStart(7) +
        fmtPct(r.h1).padStart(9) + fmtPct(r.h2).padStart(9) +
        (r.indep < 12 ? "   ⚠窗口不足" : "")));
      console.log("\n③ 结论：" + cp.verdict.text);
      console.log("\n" + cp.note);
      process.exit(0);
    }

    if (HAS("--screen")) {
      const HS = [1, 3, 5, 10, 20];
      const m = factorIC(ctx, Object.assign({}, VOPT, { horizons: HS }));
      if (m.error) { console.error("[picks] " + m.error); process.exit(1); }
      const sc = screenIC(m, { horizons: HS });
      console.log("\n===== 候选因子筛选：日线可回放因子 " + Object.keys(m.candidates).length + " 个 =====");
      console.log("过关判据（四条全过才算）：两半段同号 + |t|≥" + SCREEN.minT + " + 与方向假设一致 + |有效价差| ≥ 往返成本 " +
        sc.cost + "%");
      console.log("★ 方向假设（sign）是**先验**（来自本会话早先测到的短线反转），不是发现 —— 所以要看两半段。\n");
      console.log("  " + "因子".padEnd(22) + "期限".padStart(4) + "IC".padStart(9) + "t".padStart(7) +
        "前半".padStart(9) + "后半".padStart(9) + "有效价差".padStart(10) + "独立窗口".padStart(9) + "  四关");
      const cands = Object.keys(m.candidates);
      cands.forEach(k => {
        HS.forEach(h => {
          const c = m.candidates[k].byH[h];
          if (!c || c.ic == null) return;
          const r = sc.rows.filter(x => x.key === k && x.h === h)[0];
          const flags = [r.stable ? "稳" : "×", r.sig ? "显" : "×", r.aligned ? "向" : "×", r.beatsCost ? "本" : "×"].join("");
          console.log("  " + m.candidates[k].label.padEnd(22) + String(h).padStart(4) +
            ((c.ic > 0 ? "+" : "") + c.ic.toFixed(3)).padStart(9) + String(c.t).padStart(7) +
            String(c.h1).padStart(9) + String(c.h2).padStart(9) + fmtPct(c.edge).padStart(10) +
            String(c.indep).padStart(9) + "  " + flags + "  " + r.verdict);
        });
      });
      console.log("\n四关含义：稳=两半段同号 / 显=|t|≥2 / 向=与方向假设一致 / 本=|价差|≥成本(" + sc.cost + "%)");
      console.log("通过：" + (sc.passed.length ? sc.passed.map(r => r.label + "@" + r.h + "日").join(" · ")
        : "**0 个** —— 没有一个单因子能同时过硬门槛"));
      if (sc.promising.length) {
        console.log("\n方向对但不够强的（下一轮该盯的）：");
        sc.promising.forEach(r => console.log("  " + r.label.padEnd(22) + String(r.h).padStart(3) + "日  IC " +
          String(r.ic).padStart(8) + "  t " + String(r.t).padStart(6) + "  两半段 " +
          String(r.h1).padStart(8) + " / " + String(r.h2).padStart(8) + "  价差 " + fmtPct(r.edge) +
          "（成本 " + sc.cost + "%）"));
      }
      /* ② 等权合成（IC 层）
       * ⚠ 这里必须**剔除 noComposite 的候选**：CLI 的 `cands` 是"全部候选"，
       * 而 ②③ 两处若一个含、一个不含，就会印出两套互相矛盾的合成读数
       * （实测：本行原来把 4 个筹码候选和 股性/PIT基本面/环节广度 一起并进了合成，
       *  而 ③ 与数据包用的是"不含"的口径）。分量集合统一由 `compKeys` 决定。 */
      const compKeys = cands.filter(k => !(m.candidates[k] && m.candidates[k].noComposite));
      const ci = compositeIC(ctx, { horizons: [1, 3, 5], keys: compKeys });
      if (!ci.error) {
        console.log("\n===== ② 等权合成（" + ci.keys.length + " 个分量，最少 " + ci.minK + " 个齐全）— IC 层 =====");
        Object.keys(ci.byH).forEach(h => { const x = ci.byH[h];
          console.log("  " + h + "日  IC " + String(x.ic).padStart(8) + "  t " + String(x.t).padStart(6) +
            "  两半段 " + String(x.h1).padStart(8) + " / " + String(x.h2).padStart(8) +
            "  有效价差 " + fmtPct(x.edge) + "  独立窗口 " + x.indep + "  " + x.verdict); });
      }
      /* ③ 组合层（这才是"能不能用"）—— 与 ② 用**同一批分量**，否则两段读数不可比 */
      const pf = screenPortfolio(ctx, { horizons: [1, 3, 5], keys: compKeys });
      if (!pf.error) {
        console.log("\n===== ③ 组合层：每日 top" + pf.topN + " 的**当日均值超额**（日级 t）=====");
        console.log("  h   有效天数  全样本    t    前半     后半     独立窗口  判定");
        pf.rows.forEach(r => console.log("  " + r.h + "  " + String(r.full.days).padStart(7) +
          fmtPct(r.full.mean).padStart(9) + String(r.full.t).padStart(7) +
          fmtPct(r.h1.mean).padStart(9) + fmtPct(r.h2.mean).padStart(9) +
          String(r.full.indep).padStart(9) + "  " +
          (r.bothPositive ? "两半段都正" : (r.sameSign ? "同号但非都正" : "**两半段反号（状态赌注）**"))));
        console.log("\n" + pf.note);
      }
      console.log("\n★ 结论怎么写进文档：先看四关，再看组合层；**任何一格只在一半样本上成立，就是状态赌注，不是因子**。");
      process.exit(0);
    }

    if (HAS("--variant-diff")) {
      const ALL = [["v2", "v2 现行", panelReport(ctx, { raw: true, halves: true })],
        ["s1", "s1 短线原生", panelReport(ctx, { raw: true, halves: true, variant: "s1" })],
        ["auto", "auto 短线路由", panelReport(ctx, { raw: true, halves: true, variant: "auto" })],
        ["mr1", "mr1 均值回归镜像", panelReport(ctx, { raw: true, halves: true, variant: "mr1" })],
        ["mr2", "mr2 只反 ③④", panelReport(ctx, { raw: true, halves: true, variant: "mr2" })]];
      const bad = ALL.find(x => x[2].error);
      if (bad) { console.error("[picks] " + bad[2].error); process.exit(1); }
      const A = ALL[0][2];
      const H2 = A.panel.mainHorizon;
      console.log("\n===== 排序变体对照：只做短线时，唯一值得试的是「把实测符号错的因子改过来」=====");
      console.log("面板 " + A.panel.days + " 天 × " + A.panel.universe + " 只 · 主口径 " + H2 +
        " 日 · 独立窗口 " + A.panel.indepWindows + " 个 · 定义 " + A.panel.definitions.join("/"));
      console.log("\ns1 的因子处置（依据 IC 矩阵 **1 日列**，每个符号都能指到那一列）：");
      console.log("  ①位置  同向  —— IC 1日 −0.026，两半段同号，aligned=true");
      console.log("  ②趋势  反向  —— IC 1日 −0.029，两半段同号，与设计方向相反（MA20 项 −0.014 同）");
      console.log("  ③量比  反向  —— IC 1日 −0.022，**t=−2.3 显著**，两半段同号，与设计方向相反");
      console.log("  ④环节  剔除  —— IC 1日 两半段**反号**（不稳定）→ 不反，因为证据不支持任何方向");
      console.log("  分值全部沿用 v2，**不引入任何新参数**。");
      console.log("auto = 在 s1 之上再按当日量能路由：缩量/中性 → s1，放量 → v2（放量档仅 7 窗口，按「宁可不用」回退）");
      console.log("mr1 = s1 的**镜像**：②③④全部反向（④ 用 −1 而不是 s1 的剔除，依据是 ④ 在 10/20 日 IC 转正且两半段同号）");
      console.log("mr2 = 只反 ③量比 与 ④环节、②趋势保持同向（`mr2 + --fade` 与 mr1 的差别**只剩 MA20 一项**，是单一变量 A/B）");
      ALL.forEach(x => console.log("  " + x[1] + " 实际用到的规则混合：" + JSON.stringify(x[2].panel.variantMix)));

      const ovlOf = (P, key) => {
        let hit = 0, tot = 0;
        A.raw.forEach((d, i) => {
          const b = P.raw[i]; if (!b) return;
          const sb = {}; (b[key] || []).forEach(c => { sb[c] = 1; });
          (d[key] || []).forEach(c => { tot++; if (sb[c]) hit++; });
        });
        return { pct: tot ? round1(hit / tot * 100) : null, hit: hit, tot: tot };
      };
      console.log("\n与 v2 的名单重叠（含环节上限，与实盘同一套 selectTop / 纯分数前 30 名）：");
      ALL.slice(1).forEach(x => {
        const a1 = ovlOf(x[2], "sel"), a2 = ovlOf(x[2], "top30");
        console.log("  " + x[1].padEnd(16) + "入选 " + String(a1.pct + "%").padStart(7) + "（" + a1.hit + "/" + a1.tot + "）" +
          "   前30 " + String(a2.pct + "%").padStart(7) + "（" + a2.hit + "/" + a2.tot + "）");
      });
      console.log("  → 重叠高 = 微调；**接近 0% = 选股集合几乎不相交，那是换了条规则**，转正门槛最高\n");

      const jd = (P, hi) => P.defs.top10.halves[hi].groups["new"][H2];
      const pass = (P) => P.defs.top10.groups["new"][H2].exc > 0;
      const consistent = (P) => { const a = jd(P, 0).exc, b = jd(P, 1).exc;
        return a != null && b != null && a > 0 && b > 0; };
      console.log("top10 · new 组 · " + H2 + " 日：" + "口径".padEnd(16) + "全样本 n".padStart(10) +
        "全样本超额".padStart(11) + "全样本净".padStart(11) + "前半超额".padStart(11) +
        "后半·留出超额".padStart(15) + "后半净".padStart(9));
      ALL.forEach(x => {
        const g = x[2].defs.top10.groups["new"][H2], h0 = jd(x[2], 0), h1 = jd(x[2], 1);
        console.log("  " + x[1].padEnd(16) + String(g.n).padStart(10) + fmtPct(g.exc).padStart(11) +
          fmtPct(g.netAt).padStart(11) + fmtPct(h0.exc).padStart(11) + fmtPct(h1.exc).padStart(15) +
          fmtPct(h1.netAt).padStart(9));
      });
      console.log("\n全定义明细（全样本 / 前半 / 后半留出）：");
      const row = (tag, P, halfIdx) => {
        ["top10", "top30", "top100"].forEach(k => {
          const src = halfIdx == null ? P.defs[k] : P.defs[k].halves[halfIdx];
          ["new", "hold"].forEach(g => {
            const m = src.groups[g][H2];
            console.log("  " + tag.padEnd(18) + k.padEnd(8) + g.padEnd(6) + String(m.n).padStart(7) +
              fmtPct(m.mean).padStart(10) + fmtPct(m.exc).padStart(11) + fmtPct(m.netAt).padStart(11));
          });
        });
      };
      ALL.forEach(x => {
        console.log("── " + x[1]);
        row("全样本", x[2], null); console.log("");
        row("前半 " + x[2].defs.top10.halves[0].days + "天", x[2], 0); console.log("");
        row("后半·留出 " + x[2].defs.top10.halves[1].days + "天", x[2], 1); console.log("");
      });

      console.log("转正判据（三条全过才算）—— 表头：口径 / 全样本超额>0 / 两半段都>0 / 与 v2 重叠<60%");
      ALL.slice(1).forEach(x => {
        const o1 = ovlOf(x[2], "sel");
        console.log("  " + x[1].padEnd(16) + (pass(x[2]) ? "  过  " : " 不过 ") + "        " +
          (consistent(x[2]) ? "  过  " : " 不过 ") + "        " + (o1.pct < 60 ? "  是" : "  否") +
          "   （全样本 " + fmtPct(x[2].defs.top10.groups["new"][H2].exc) +
          " / 前半 " + fmtPct(jd(x[2], 0).exc) + " / 后半 " + fmtPct(jd(x[2], 1).exc) + "）");
      });
      console.log("  ★ 结论由这些数字决定，不由偏好决定。任一不过 → 只作选项，不改默认。");

      /* ── 决定性的一问：优势是"规则好"还是"只在某一种量能状态下好"？ ────────────────
       * 后半段（留出）恰好也是另一种市场状态 —— 不分状态就下结论，等于把 regime
       * 当成了规则的功劳。这正是 E4（跨 ≥2 种量能状态）存在的理由。 */
      const reg = (P) => P.byRegime || {};
      const states = Object.keys(reg(A)).sort();
      if (states.length) {
        console.log("\n按当日大盘量能状态拆分（top10 · " + H2 + " 日 · new 组）：");
        console.log("  " + "状态".padEnd(8) + "交易日".padStart(8) + "独立窗口".padStart(10) +
          ALL.map(x => (x[1].split(" ")[0] + " 超额").padStart(12)).join("") +
          ALL.map(x => (x[1].split(" ")[0] + " 净").padStart(11)).join(""));
        states.forEach(st => {
          const dA = ((A.byRegimeDays || {})[st] || 0);
          let line = "  " + st.padEnd(8) + String(dA).padStart(8) + String(Math.floor(dA / H2)).padStart(10);
          line += ALL.map(x => {
            const m = ((reg(x[2])[st] || {})["new"] || {})[H2];
            return (m ? fmtPct(m.exc) : "—").padStart(12);
          }).join("");
          line += ALL.map(x => {
            const m = ((reg(x[2])[st] || {})["new"] || {})[H2];
            return (m ? fmtPct(m.netAt) : "—").padStart(11);
          }).join("");
          console.log(line);
        });
        console.log("  → 若某条规则只在**一种状态**里好，那它是状态规则、不是短线规则；" +
          "跨越 ≥2 种状态且方向一致才算 E4。放量档仅 " +
          Math.floor(((A.byRegimeDays || {})["放量"] || 0) / H2) + " 个独立窗口（< G3 的 12）→ 该格不可判。");
      }
      process.exit(0);
    }

    if (HAS("--ic")) {
      const m = factorIC(ctx, Object.assign({}, VOPT, { horizons: [1, 3, 5, 10, 20] }));
      if (m.error) { console.error("[picks] " + m.error); process.exit(1); }
      console.log("\n===== 因子 × 期限 IC 矩阵（rank-IC / Spearman，逐日算完再平均）=====");
      console.log("样本 " + m.days + " 个交易日 × 全池；|IC|≥0.05 算较强，≥0.02 算较弱，" +
        "两半段反号=不稳定（不可用于该期限）");
      console.log("\n" + "因子".padEnd(20) + "设计".padEnd(6) +
        m.horizons.map(h => (h + "日").padStart(9)).join("") + "   最近期限判读");
      IC_FACTORS.forEach(f => {
        const b = m.factors[f.key];
        if (!b) return;
        let line = b.label.padEnd(20) + (b.sign > 0 ? "越大越好" : "越小越好").padEnd(6);
        m.horizons.forEach(h => {
          const x = b.byH[h];
          line += (x && x.ic != null ? (x.ic > 0 ? "+" : "") + x.ic.toFixed(3) : "—").padStart(9);
        });
        const near = m.horizons.filter(h => h <= 5);
        /* 可用性只由后端 verdict 文本决定（单一真相源）：
         * 文本里出现 不稳定 / 无预测力 / 相反 任一 → 该期限不可用。 */
        const ok = near.filter(h => { const x = b.byH[h]; return x && !/不稳定|无预测力|相反/.test(x.verdict); });
        line += "   " + (ok.length ? "1–5 日可用（" + ok.join("/") + " 日）" : "1–5 日不可用");
        console.log(line);
      });
      /* ★ 非重叠 t 单独成表：h>1 时相邻交易日的 h 日前瞻窗口高度重叠，
       *   日级 t 的样本数被当成 n，真正的独立读数只有 n/h 个 → **日级 t 被高估**。
       *   判定必须看这张表。（本轮实测锚点：资金流 5 日档 日级 t=3.04 / 非重叠 t=1.34） */
      console.log("\n★ 非重叠 t（每 h 天取一个样本，前瞻窗口互不重叠；h=1 时与日级相同）");
      console.log("   " + "因子".padEnd(20) + m.horizons.map(h => (h + "日").padStart(16)).join(""));
      const anyFac = IC_FACTORS;
      anyFac.forEach(f => {
        const b = m.factors[f.key] || (m.candidates || {})[f.key];
        if (!b) return;
        let line = "   " + f.label.padEnd(20);
        m.horizons.forEach(h => {
          const x = b.byH[h];
          line += (x && x.tIndep != null
            ? ("t=" + x.tIndep.toFixed(2) + " (n=" + x.nIndep + ")")
            : "—").padStart(16);
        });
        console.log(line);
      });
      console.log("\n分期限明细（ic / 前半 / 后半 / 同日占比 / 与设计方向 / 判读）：");
      m.horizons.forEach(h => {
        console.log("── " + h + " 日");
        IC_FACTORS.forEach(f => {
          /* ★ 候选因子在 factorIC() 里被**搬到了 out.candidates**（factors 里已 delete），
           * 所以这里必须两处都查 —— 只查 m.factors 会在注册了任何候选因子时
           * 抛 "Cannot read properties of undefined (reading 'byH')"，
           * 让整条 --ic 证据命令从候选因子上线那天起就是坏的。
           * 标签一律取 IC_FACTORS 自带的那份（候选带"候选·"前缀，不会被悄悄去掉）。 */
          const fac = m.factors[f.key] || (m.candidates || {})[f.key];
          if (!fac) return;
          const x = fac.byH[h];
          if (!x) return;
          console.log("   " + f.label.padEnd(20) +
            (x.ic == null ? "—" : (x.ic > 0 ? "+" : "") + x.ic.toFixed(3)).padStart(8) +
            " / " + (x.h1 == null ? "—" : x.h1.toFixed(3)).padStart(7) +
            " / " + (x.h2 == null ? "—" : x.h2.toFixed(3)).padStart(7) +
            " / " + String(x.posRate == null ? "—" : x.posRate + "%").padStart(6) +
            " / " + (x.aligned == null ? "—" : (x.aligned ? "一致" : "相反")).padStart(4) +
            "  " + x.verdict);
          console.log("        " + " ".repeat(20) + "因子值后20% " + fmtPct(x.qBottom) + " → 前20% " + fmtPct(x.qTop) +
            "，价差 均值 " + fmtPct(x.spread) + " / 中位 " + fmtPct(x.spreadMed) +
            " / σ" + (x.spreadStd == null ? "—" : x.spreadStd.toFixed(2)) +
            " / t" + (x.spreadT == null ? "—" : x.spreadT.toFixed(1)) +
            "，**按设计方向的有效价差 " + fmtPct(x.edge) + "**" +
            "（日IC n=" + x.n + "，σ=" + (x.icStd == null ? "—" : x.icStd.toFixed(3)) +
            "，独立窗口 " + x.indep + "）");
          console.log("        " + " ".repeat(20) + "非重叠口径：t=" +
            (x.tIndep == null ? "—" : x.tIndep.toFixed(2)) + "（n=" + (x.nIndep == null ? "—" : x.nIndep) +
            "，价差 t=" + (x.edgeIndepT == null ? "—" : x.edgeIndepT.toFixed(2)) + "）" +
            (h > 1 ? " ← h>1 时相邻窗口重叠，**判定以这一行为准**" : ""));
        });
      });
      process.exit(0);
    }

    if (HAS("--walkforward")) {
      /* 显式 --variant 时只评那一个（老的单候选用法）；否则评**全部已登记候选**。 */
      const explicit = (args.indexOf("--variant") >= 0) || HAS("--s1");
      const list = explicit ? [walkforward(ctx, VOPT)] : walkforwardAll(ctx, VOPT);
      const cur = loadWalkforward(DIR);
      const sv0 = { protocol: (list[0] || {}).protocol || CFG.WALKFORWARD, evals: cur.evals };
      console.log("\n===== 滚动前进评估（walk-forward）· " + list.length + " 个候选 =====");
      console.log("协议：每积累 " + sv0.protocol.cadenceDays + " 个交易日在**纯新样本**上复核一次；" +
        "判据：非重叠窗口 ≥ " + sv0.protocol.minWindows + " · 超额与两半段 > 0 · 非重叠 t ≥ " + sv0.protocol.minTIndep);
      let added = 0, dupN = 0;
      list.forEach(wf => {
        if (wf.error) { console.error("[picks] " + wf.variant + "：" + wf.error); return; }
        /* ★ 去重按 (date, variant)：多候选下"只看最后一条"会把同一天的另一个候选当成新记录，
         *   于是每跑一次就往台账里塞两条重复行。 */
        const dup = cur.evals.some(e => e.date === wf.date && e.variant === wf.variant);
        if (!dup) { cur.evals.push(wf); added++; } else dupN++;
        console.log("\n--- 候选 " + wf.variant + "（" + (wf.candidateNote ? "已登记" : "本轮显式指定") +
          "）· 主口径 " + wf.mainH + " 日 · 规则冻结于 **" + wf.frozenAt + "**（此后不因新数据改规则）");
        console.log("  训练段（≤ " + wf.frozenAt + "）：" + String(wf.train.days).padStart(4) + " 天 / " +
          String(wf.train.windows).padStart(3) + " 窗口 · 超额 " + fmtPct(wf.train.mean) +
          "（前半 " + fmtPct(wf.train.h1) + " / 后半 " + fmtPct(wf.train.h2) + "）" +
          " · 日级 t " + wf.train.t + " / **非重叠 t " + wf.train.tIndep + "**（n=" + wf.train.nIndep + "）");
        console.log("  新样本（> " + wf.frozenAt + "）：" + String(wf.fresh.days).padStart(4) + " 天 / " +
          String(wf.fresh.windows).padStart(3) + " 窗口 · 超额 " + fmtPct(wf.fresh.mean) +
          " · **非重叠 t " + (wf.fresh.tIndep == null ? "—" : wf.fresh.tIndep) + "**");
        console.log("  结论：" + (wf.passed ? "★ **通过**" : "未通过") + " —— " + wf.reason);
        if (wf.candidateNote) console.log("  登记说明：" + wf.candidateNote);
      });
      const sv = saveWalkforward(DIR, { protocol: sv0.protocol, evals: cur.evals });
      console.log("\n记录：" + (added ? "已追加 " + added + " 条" : "无新记录") +
        (dupN ? "（同日同候选已有记录 " + dupN + " 条，未重复追加）" : "") +
        " → " + sv.path + "（共 " + sv.evals + " 条）");
      console.log("  纪律：本协议**只产出建议与记录**、不改默认值 —— 翻转 CFG.variant 仍是一次有人复核的代码提交。");
      process.exit(0);
    }

    if (HAS("--promote")) {
      const pr = promotionCheck(ctx, VOPT);
      if (pr.error) { console.error("[picks] " + pr.error); process.exit(1); }
      console.log("\n===== 候选因子晋级检验：过四关 → 组合层 → 留出检验 =====");
      console.log("面板 " + pr.panel.days + " 天 · top" + pr.topN + " · 往返成本 " + pr.cost + "%");
      console.log("★ 口径：**先切分后选因子** —— 四关只在训练段上算，组合层只在留出段上评（两段不相交）");
      console.log("  判据（预注册）：训练段过四关 + 留出段 > 0 且两半段同为正 且窗口 ≥" + pr.params.minWindows +
        " 且非重叠 t ≥" + pr.params.minTIndep);
      console.log("  切分：留出段 = max(" + pr.params.minHoldoutDays + " 天, " + pr.params.minWindows + " × 该期限)\n");
      console.log("  期限   训练段(窗口/过四关)      留出段      留出段超额(日/非重叠)   非重叠 t   窗口   判读");
      (pr.byHorizon || []).forEach(x => {
        const trainCol = x.infeasible ? "—" : (x.trainDays + "天/" + x.trainWin + "窗口，过四关 " + x.trainPassed + " 个");
        if (x.infeasible) {
          console.log("  " + String(x.h + "日").padStart(4) + "   " + String(trainCol).padEnd(22) +
            String((x.holdoutDays == null ? "—" : x.holdoutDays + "天")).padStart(8) +
            "   ⚠ " + x.infeasible);
          return;
        }
        (x.rows || []).forEach((r, i) => {
          console.log("  " + (i === 0 ? String(x.h + "日").padStart(4) : "    ") + "   " +
            (i === 0 ? String(trainCol).padEnd(22) : " ".repeat(22)) +
            String(x.holdoutDays + "天").padStart(8) + "   " +
            (fmtPct(r.hold.mean) + " / " + fmtPct(r.hold.meanIndep)).padStart(20) +
            String(r.hold.tIndep == null ? "—" : r.hold.tIndep).padStart(10) +
            String(r.hold.windows).padStart(6) + "   " +
            (r.pass ? "★ **晋级**" : r.label + "：缺 " + r.miss.join("；")));
          if (!r.pass) {
            const need = r.needUnreachable
              ? "需 " + r.needWindowsRaw + " 个窗口（均值相对噪声过小 → 按此估计**不可达**）"
              : (r.needWindows == null ? "—" : r.needWindows + " 个窗口 → 还需约 " + r.needDays +
                " 天留出段（≈ " + r.needBars + " 根 K 线）");
            console.log("  " + " ".repeat(8) + "↳ " + r.label + " 还差：" + need);
          }
        });
        if (!(x.rows || []).length) {
          console.log("  " + String(x.h + "日").padStart(4) + "   " + String(trainCol).padEnd(22) +
            String(x.holdoutDays + "天").padStart(8) + "   训练段没有候选过四关 → 留出段无对象");
        }
      });
      if ((pr.infeasible || []).length) {
        console.log("\n  无法检验的期限：" + pr.infeasible.map(x => x.h + "日（" + x.why + "）").join("；"));
      }
      console.log("\n  未过原因分布：" + (Object.keys(pr.reasons).length
        ? Object.keys(pr.reasons).map(k => k + " × " + pr.reasons[k]).join("、") : "—"));
      console.log("  结论：" + pr.verdict);
      console.log("  " + pr.note);
      process.exit(0);
    }

    if (HAS("--cap")) {
      console.log("\n===== 组合约束粒度 A/B：精确环节 vs 产业链族（只测量；开关 CFG.FILTER.capByFamily）=====");
      ["short", "mid"].forEach(trk => {
        const cp = capPlan(ctx, trk === "mid" ? { track: "mid" } : {});
        if (cp.error) { console.error("[picks] " + cp.error); return; }
        console.log("\n── " + (trk === "mid" ? "中线轨" : "短线轨") + "（主口径 " + cp.mainH + " 日 · " +
          cp.panelDays + " 天 · top" + cp.topN + " · 上限 " + cp.cap + " 只/键）");
        console.log("   集中度  族级 ≥" + cp.concThreshold + " 只的天数 " + cp.conc.beforeDays + " → **" +
          cp.conc.afterDays + "** · 单日最坏 " + cp.conc.beforeMax + " → **" + cp.conc.afterMax + "**");
        console.log("   名单    重叠 " + cp.list.overlapPct + "% · 逐只相同 " + cp.list.identicalDays + "/" +
          cp.list.overlapDays + " 天 · 最坏一天换掉 " + cp.list.worstChanged + " 只");
        console.log("   换手    " + cp.base.avgChanged + " → " + cp.family.avgChanged + " 只/日（隐含持有 " +
          cp.base.impliedHold + " → " + cp.family.impliedHold + " 天）");
        console.log("   收益    全样本超额 " + fmtPct(cp.base.exc) + " → " + fmtPct(cp.family.exc) +
          " · 日级 t " + cp.base.t + " → " + cp.family.t + " · 非重叠 t " + cp.base.tIndep + " → " + cp.family.tIndep +
          "（窗口 " + cp.base.nIndep + "）");
        console.log("   配对差  同日 (族级 − 精确) " + fmtPct(cp.pair.mean) + "/日 · t=" + cp.pair.t +
          " · 前半 " + fmtPct(cp.pair.h1) + " / 后半 " + fmtPct(cp.pair.h2) + "（" + cp.pair.days + " 天）");
        console.log("   结论    " + (cp.pass ? "★ **通过**" : "不通过") + " —— " + cp.verdict);
        console.log("   " + cp.note);
      });
      console.log("\n  当前 CFG.FILTER.capByFamily = " + (CFG.FILTER.capByFamily === true) +
        "（开关是显式的：改 `CFG.FILTER.capByFamily` 一行即可回退）");
      process.exit(0);
    }

    if (HAS("--sticky")) {
      const sk = stickyPlan(ctx, VOPT);
      if (sk.error) { console.error("[picks] " + sk.error); process.exit(1); }
      console.log("\n===== 换手粘性实验（只测量、不改默认）=====");
      console.log("面板 " + sk.panelDays + " 天 · top" + sk.topN + " · 主口径 " + sk.mainH +
        " 日 · 往返成本 " + sk.cost + "% · 名次带 " + sk.band + "（预注册 = " + sk.params.bandMult + "×top）");
      console.log("\n  口径          每日替换   没换天数   隐含持有   成本/天     池内超额   t");
      const line = (lab, s) => "  " + lab.padEnd(12) + String(s.avgChanged).padStart(8) + "/日" +
        String(s.noChangeDays).padStart(9) + String(s.impliedHold).padStart(11) + " 天" +
        (s.costPerDayList + "%").padStart(11) + fmtPct(s.exc).padStart(12) + String(s.t).padStart(8);
      console.log(line("现状", sk.base));
      console.log(line("粘性(预注册)", sk.sticky));
      console.log("\n  效应：替换降幅 " + sk.effect.cutPct + "%（门槛 " + (sk.params.minCut * 100) + "%）" +
        " · 每笔超额差 " + sk.effect.excDelta + "pp · 省成本/天 " + sk.effect.costSavedPerDay +
        "pp · **净效应/天 " + sk.effect.netPerDay + "pp**");
      console.log("  结论：" + (sk.pass ? "★ **通过**" : "不通过") + " —— " + sk.verdict);
      console.log("\n  敏感性扫描（★ 只作诊断，不许据此挑参数）：");
      console.log("    band      每日替换   降幅     隐含持有   成本/天     池内超额");
      sk.sweep.forEach(s => {
        console.log("    " + String(s.band).padStart(4) + (s.preregistered ? " ★预注册" : "        ") +
          String(s.avgChanged).padStart(10) + "/日" + (s.cutPct + "%").padStart(9) +
          String(s.impliedHold).padStart(11) + " 天" + (s.costPerDayList + "%").padStart(11) +
          fmtPct(s.exc).padStart(12));
      });
      console.log("    " + sk.sweepNote);
      console.log("\n  ⚠ " + sk.caveat);
      console.log("  " + sk.note);
      process.exit(0);
    }

    const r = runToday(ctx, VOPT);
    if (r.error) { console.error("[picks] " + r.error); process.exit(1); }
    if (HAS("--json")) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
    const printList = (title, picks, extra) => {
      console.log("\n--- " + title + "（" + picks.length + " 只）" + (extra ? "  " + extra : ""));
      picks.forEach(p => {
        console.log("  " + String(p.rank).padStart(2) + ". [" + p.score + "/" + p.max + "] " + (p.name || "").padEnd(8) + p.code +
          "  " + (p.seg || "") + "  建议仓位 " + (p.weight == null ? "—" : p.weight + "%"));
        console.log("      标签：质量 " + (p.grade || "?") + " · 股性 " + (p.s30 == null ? "—" : p.s30) +
          " · 流通 " + (p.capYi == null ? "—" : p.capYi + "亿") +
          " · 成交额 " + (p.amountYi == null ? "—" : p.amountYi + "亿(" + p.amountSrc + ")") +
          " · 主力 " + (p.flowYi == null ? "—" : p.flowYi + "亿"));
        console.log("      依据：" + p.reasons.join("；"));
      });
    };
    console.log("\n===== 今日选股 · 短线 / 中线两榜（" + r.date + " · " + CFG.rule + " · top" + top + " · 池 " + r.universe +
      " 只 · 资金覆盖 " + r.flowCoverage + "% · 满分 " + CFG.MAX2 + "）=====");
    const mShort = trackMetaOf("short"), mMid = trackMetaOf("mid");
    printList("短线榜 · " + mShort.profileLabel, r.picks, "退出：" + mShort.exitRule);
    printList("中线榜 · " + mMid.profileLabel, r.picksMid || [],
      "退出：" + mMid.exitRule + " · 准入：质量 A/B · 成交额 ≥" + CFG.MID_FILTER.amountMinYi + "亿 · 收盘>MA60 · 近5日≤+" + CFG.MID_FILTER.maxChg5Pct + "%");
    /* 两榜重叠率：拆榜后最容易骗人的一句话是"两块板子不同"，所以直接给数 */
    const ovSet = {}; (r.picks || []).forEach(p => { ovSet[p.code] = 1; });
    const ovBoth = (r.picksMid || []).filter(p => ovSet[p.code]).length;
    console.log("\n两榜重叠 " + ovBoth + "/" + (r.picksMid || []).length + " = " +
      ((r.picksMid || []).length ? Math.round(ovBoth / (r.picksMid || []).length * 100) : "—") +
      "%（排序相同 → 这就是中线准入把它们分开了多少）· 中线候选 " + (r.midCandidates == null ? "—" : r.midCandidates) +
      " 只 · 准入剔除 " + (r.midRejectedN == null ? "—" : r.midRejectedN) + " 只" +
      (r.midRejected && Object.keys(r.midRejected).length ? "：" + Object.keys(r.midRejected).map(k => k + "×" + r.midRejected[k]).join("、") : ""));
    if (r.coverage) {
      const cv = Object.keys(r.coverage).map(k => k + " 评估 " + r.coverage[k].checked + "/跳过 " + r.coverage[k].skipped).join(" · ");
      console.log("\n短线门槛覆盖率（跳过的门槛 = 回放里没有这条约束）：\n  " + cv);
    }
    if (r.coverageMid) {
      const cv = Object.keys(r.coverageMid).map(k => k + " 评估 " + r.coverageMid[k].checked + "/跳过 " + r.coverageMid[k].skipped).join(" · ");
      console.log("\n中线门槛覆盖率（含四条准入）：\n  " + cv);
    }
    if (HAS("--dry")) { console.log("\n（--dry：未写盘）"); process.exit(0); }
    if (HAS("--export")) {
      const log = loadLog(DATA);
      log.days = mergeDays(log.days, [r], ctx);
      const s = saveLog(DIR, log, ctx);
      const e = exportData(DIR, Object.assign({ ctx: ctx }, VOPT));
      console.log("\n[picks] 已写入日志（共 " + s.days + " 日，短线 " + r.picks.length + " 只 / 中线 " +
        (r.picksMid || []).length + " 只）" + (e.saved ? "，导出 " + e.path + "（" + Math.round(e.bytes / 1024) + " KB）" : "，导出失败：" + e.error));
    }
    console.log("\n耗时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
  } catch (e) { console.error("[picks] 异常:", e.message, e.stack ? "\n" + e.stack.split("\n")[1] : ""); process.exit(1); }

}

module.exports = { main };
