/* =============================================================================
 * cyq_analysis.js — 筹码**分析描述**的文本层（Node + 浏览器双用）
 *
 * 为什么单开一份：这段东西是**措辞与阈值的集合**（九类判读 + 链级描述），两百多行"人话"，
 *   塞进 `cyq_core.js` 会把那个算法内核顶到长度棘轮上（内核只该管"算出什么数"，不该管"怎么说"）。
 *   与 `picks_core` 拆出 25 个模块同一条纪律：**热点文件只许拆分、不许加长**。
 *
 * ⚠ 它**不产生任何新数字**：输入是 `cyq_data.js` 的快照行与 `cyq_hist.js` 的形态判读，
 *   输出是"把已有数字读成人话"。所有判读都自带前提、并且一律停在**筹码结构**层面
 *   （偏积极/中性/偏谨慎），**不含收益主张、不构成买卖建议** —— 与 `RISK_HINT` 同一处置。
 *
 * 依赖注入（不 require 任何东西，避免与内核成环）：
 *   `deps.wBand(w)` / `deps.kBand(k)` / `deps.shapeText(p)` —— 分档与形态文案的**唯一实现仍在 cyq_core**，
 *   这里只是用它们，不在本地再写一份（否则同一个档位会有两套阈值）。
 *   浏览器侧直接给 `window.CyqCore.wBand/…`；Node 侧由 `cyq_core.analyze()` 转发时注入。
 *
 * 接口：
 *   CyqAnalysis.texts(s, histP, { price, deps:{wBand,kBand,shapeText} }) → { items:[], headline, trigger, summary, counts, note }
 *   CyqAnalysis.chainText(g)                                            → { text, level }   （链级画像）
 * ==========================================================================*/
"use strict";
(function () {
  /* ⚠ 帮助函数名**不能叫 `rn`**：桌面页合并源里 `ui_core.js`（或别的前端脚本）已有顶层 `rn`，
   *   `test_dashboard` 的"无重复函数定义"静态门会（按文本）判定撞名 —— 实测踩过。叫 `rnd` 才干净。 */
  function rnd(v, n) { var p = Math.pow(10, n); return (v == null || !isFinite(v)) ? null : Math.round(v * p) / p; }
  function f2(v) { return (v == null || !isFinite(v)) ? "—" : rnd(v, 2).toFixed(2); }
  function sp(v, n) { var d = (n == null ? 1 : n); return (v == null || !isFinite(v)) ? "—" : ((v > 0 ? "+" : "") + rnd(v, d).toFixed(d)); }

  /* ---------- 逐股：九类判读 ----------
   * 顺序即"先看什么"：获利盘（总档）→ 形态 → 成本偏离 → 峰位 → 位置 → 集中度 → 趋势 → 换手。
   * 前三条同时被 `headline` 取用（见文末），所以**别随意调换前三条的顺序**。 */
  function texts(s, histP, opts) {
    var o = opts || {}, D = o.deps || {};
    var wBand = D.wBand, kBand = D.kBand, shapeText = D.shapeText;
    if (!s || !s.w && s.w !== 0) return { items: [], headline: "", trigger: "", summary: "", counts: { positive: 0, caution: 0, neutral: 0 }, note: "" };
    var mk = function (k, l, txt, lv, st) { return { key: k, label: l, text: txt, level: lv || "", stance: st || "neutral" }; };
    var out = [], px = (o.price != null && o.price > 0) ? Number(o.price) : null;

    /* ① 获利盘档位 */
    if (s.w != null) {
      var band = wBand ? wBand(s.w / 100) : "";
      var wt = "获利盘 " + rnd(s.w, 1).toFixed(1) + "%（" + band + "）";
      if (s.w >= 90) {
        out.push(mk("profit", wt,
          "上方几乎无套牢盘 ⇒ 上方阻力小、抛压主要来自**获利了结**而不是解套盘；" +
          "反面是「人人都赚」意味着承接一旦转弱、回撤会来得快（台账 L26 实测：这种状态下 10 日内**双向波动同时放大**）。",
          "warnc", "caution"));
      } else if (s.w >= 70) {
        out.push(mk("profit", wt,
          "多数持仓已在成本之上、套牢盘不重 ⇒ 正常回调容易在成本区附近获得承接；" +
          "但「多数人赚钱」也意味着获利回吐随时可能发生，**上涨的持续性比上方空间更值得盯**。", "", "positive"));
      } else if (s.w >= 40) {
        out.push(mk("profit", wt,
          "获利盘与套牢盘大致各半 ⇒ 成本分歧大、方向未定；这种结构的常态是**区间内的来回消化**，" +
          "突破要成交额配合，否则容易在成本密集区上沿被压回。", "", "neutral"));
      } else if (s.w >= 15) {
        out.push(mk("profit", wt,
          "多数持仓在成本之下 ⇒ 上方每个反弹都要先消化解套盘，涨起来吃力；" +
          "好的一面是**低位筹码稳定、下方支撑厚**（跌不动的机会常出现在这种结构里）。", "", "caution"));
      } else {
        out.push(mk("profit", wt,
          "绝大多数持仓被套 ⇒ 上方压力重、反弹空间被压制；" +
          "但深度套牢也意味着**割肉盘已大量出清**、筹码位置低 —— 观察点是「放量 + 收复成本区上沿」，在那之前只是便宜、不是机会。",
          "warnc", "caution"));
      }
    }

    /* ② 形态与密集度（来自 cyq_hist 的 p） */
    if (histP && histP.shape) {
      var nm = (shapeText ? shapeText(histP) : histP.shape);
      var conf = (histP.spread != null) ? ("（最窄峰半高宽约 " + Math.round(histP.spread * 100) + "% 价格域）") : "";
      if (histP.shape === "single" && histP.dense) {
        out.push(mk("shape", "形态：" + nm,
          "筹码集中在**一个窄价位带**" + conf + " ⇒ 多空成本高度一致：一旦有效脱离这个带，方向往往走得干脆；" +
          "反过来，在带内来回时**不必急着下结论**（两次方向相反的假突破是这种结构的典型陷阱）。", "", "neutral"));
      } else if (histP.shape === "single") {
        out.push(mk("shape", "形态：" + nm,
          "只有一个峰、但铺得很开" + conf + " ⇒ 某条价位的支撑并不强，走势更多由**资金面 / 题材**驱动而不是筹码结构。", "", "neutral"));
      } else if (histP.shape === "double") {
        out.push(mk("shape", "形态：" + nm + "（双峰）",
          "存在**两个明显的筹码密集区**" + conf + " ⇒ 通常表现为在一个箱体内反复：" +
          (histP.valley != null ? "两峰之间的谷相对较低峰约 " + Math.round((1 - histP.valley) * 100) + "%，" : "") +
          "谷底那一带**既不是支撑也不是压力**、最容易来回穿；上峰是上方真实套牢区，下峰才是真正的成本支撑。", "", "neutral"));
      } else if (histP.shape === "multi") {
        out.push(mk("shape", "形态：" + nm + "（多峰）",
          "有三个以上密集区、成本极度分散" + conf + " ⇒ 层层都是套牢盘，**每一条峰位都是一道压力**；" +
          "这类票要么不动、要么靠外部催化一口气穿过所有峰（过程通常很急）。", "warnc", "caution"));
      }
      if (histP.peaks && histP.peaks.length > 1) {
        out.push(mk("peaks", "峰位强度",
          "已判读出的峰相对最高峰：" + histP.peaks.map(function (q) { return rnd(q.rel * 100, 0) + "%"; }).join(" / ") +
          " ⇒ 几个强度接近说明这些密集区份量相当（谁也不算主导）；强度悬殊则以最强那个峰为主要参考。", "", "neutral"));
      }
    }

    /* ③ 现价 vs 平均成本（乖离） */
    if (s.ac != null && s.dev != null) {
      out.push(mk("dev", "成本偏离 " + sp(s.dev, 2) + "%",
        "现价相对全仓平均成本 " + f2(s.ac) + " 元处于" + (s.dev >= 0 ? "上方（整体浮盈）" : "下方（整体浮亏）") +
        (Math.abs(s.dev) >= 15
          ? "，偏离已偏大 ⇒ 均值回归的力量在累积（涨多了有回吐冲动 / 跌多了有修复需求）。"
          : "，偏离不大 ⇒ 成本区就在附近，它的支撑与阻力作用会更明显。"), "", Math.abs(s.dev) >= 15 ? "caution" : "neutral"));
    }

    /* ④ 筹码峰 vs 现价（用 70% 区间宽度决定"贴合"还是"相隔"） */
    if (s.pk != null) {
      var band70 = (s.h70 != null && s.l70 != null) ? (s.h70 - s.l70) : null;
      if (px != null) {
        var gap = (px - s.pk) / s.pk * 100;
        var near = band70 == null || Math.abs(px - s.pk) <= band70 / 2;
        if (near) {
          out.push(mk("peak", "筹码峰 " + f2(s.pk) + " 元（现价在其附近）",
            "最长仓的价位就压在现价附近 ⇒ 这里**既是支撑也是争夺区**：站得住 = 成本共识成立；" +
            "跌回去 = 这批筹码整体转亏、容易触发止损盘。", "", "neutral"));
        } else if (gap > 0) {
          out.push(mk("peak", "筹码峰 " + f2(s.pk) + " 元（低于现价 " + sp(gap, 1) + "%）",
            "最密集的筹码在**下方** ⇒ 那一条是天然的**回踩支撑**（离得越远、说明浮盈越厚）；" +
            "同时注意：现价到峰位之间没有筹码，属于真空区，**回撤时可能走得快**。", "", "positive"));
        } else {
          out.push(mk("peak", "筹码峰 " + f2(s.pk) + " 元（高于现价 " + sp(-gap, 1) + "%）",
            "最密集的筹码在**上方** ⇒ 反弹到那一条会遇到集中抛压，是上方第一道**明确压力**；" +
            "在收复它之前，反弹都属于低位修复而不是反转。", "", "caution"));
        }
      } else {
        out.push(mk("peak", "筹码峰 " + f2(s.pk) + " 元", "最长仓的价位（现价不可得时只报数值）。", "", "neutral"));
      }
    }

    /* ⑤ 90% 区间中的位置 */
    if (s.pos != null && s.l90 != null && s.h90 != null) {
      var posTxt = (s.pos < 0) ? "已**跌破** 90% 成本区间下沿（" + f2(s.l90) + " 元）—— 绝大多数筹码转亏"
        : (s.pos >= 1) ? "已**站上** 90% 成本区间上沿（" + f2(s.h90) + " 元）—— 上方几乎没有套牢筹码"
          : "位于 90% 成本区间内的 " + Math.round(s.pos * 100) + "% 位置";
      out.push(mk("pos", "现价位置",
        posTxt + "（区间 " + f2(s.l90) + "~" + f2(s.h90) + " 元，覆盖 90% 的筹码）⇒ " +
        (s.pos >= 0.8 ? "靠近区间上沿：成本支撑离得远，回撤空间比上行阻力大。"
          : s.pos <= 0.2 ? "靠近区间下沿：跌到这里以下属于**筹码真空**，通常是低吸区、也是风险区。"
            : "区间中部：上下都有筹码，属于典型的震荡消化位置。"),
        "", s.pos >= 1 ? "positive" : (s.pos <= 0.2 ? "caution" : "neutral")));
    }

    /* ⑥ 集中度水平 + 20 日方向（含「收敛 ≠ 一定吸筹」的反向解释） */
    if (s.k90 != null) {
      var kb = kBand ? kBand(s.k90 / 100) : "";
      var dir = (s.tk20 == null) ? "" : (s.tk20 < 0
        ? "近 20 日**收敛** " + rnd(Math.abs(s.tk20), 2).toFixed(2) + "pp（成本在向窄区间靠拢）"
        : (s.tk20 > 0 ? "近 20 日**发散** " + rnd(s.tk20, 2).toFixed(2) + "pp（成本区间在变宽）" : "近 20 日基本持平"));
      out.push(mk("conc", "集中度 " + rnd(s.k90, 2).toFixed(2) + "%（" + kb + "）",
        "90% 成本区间宽窄的度量（越小越集中）；" + (dir ? dir + "。" : "") +
        (s.tk20 != null && s.tk20 < 0
          ? "收敛只说明**参与者在同一个价位区换手**：既可能是吸筹，也可能只是横盘无戏（缩量收敛尤其如此）⇒ 必须与成交额 / 资金流同看。"
          : (s.tk20 != null && s.tk20 > 0
            ? "发散意味着筹码被拉散到不同价位 ⇒ 缺乏统一成本共识，波动通常加大、支撑越来越虚。"
            : "无 20 日变化数据时不判方向。")), "", "neutral"));
    }

    /* ⑦ 获利盘 5/20 日变化（方向比水平更重要） */
    if (s.tw5 != null || s.tw20 != null) {
      var t5 = s.tw5, t20 = s.tw20, read = "窗口不足时只报数值、不判方向。";
      if (t5 != null && t20 != null) {
        if (t5 < 0 && t20 < 0) read = "两个窗口都在**下降** ⇒ 更多持仓正在被套（上涨正在被消耗，或跌势在扩散）。";
        else if (t5 > 0 && t20 > 0) read = "两个窗口都在**上升** ⇒ 解套盘在减少，筹码结构在改善。";
        else if (t5 > 0 && t20 < 0) read = "20 日仍低但 5 日转升 ⇒ 属于**刚出现改善**的那一类（比「一直很高」更值得跟踪）。";
        else read = "20 日偏高但 5 日转降 ⇒ 结构在**转弱**，获利盘开始被蚕食。";
      }
      out.push(mk("trend", "获利盘 5/20 日变化 " + sp(t5) + "pp / " + sp(t20) + "pp", read, "",
        (t5 != null && t20 != null && t5 > 0 && t20 > 0) ? "positive"
          : ((t5 != null && t20 != null && t5 < 0 && t20 < 0) ? "caution" : "neutral")));
    }

    /* ⑧ 换手与可信度（窗口累计不足时先声明，后面的话都要打折） */
    if (s.turn != null) {
      out.push(mk("turn", "换手 " + f2(s.turn) + "%（窗口累计 " + f2(s.tcum) + "%）",
        (s.lowTurn
          ? "⚠ 窗口累计换手不足 100% ⇒ 比窗口更早的老筹码被丢弃，**上面所有读数都要打折看**（这类票的分布不等于真实持仓成本）。"
          : (s.turn >= 5
            ? "当日换手偏高 ⇒ 筹码在快速易手，分布本身一天内就会明显变形，隔日读数参考性下降。"
            : "换手温和 ⇒ 分布相对稳定，几日内可沿用这份读数。")), s.lowTurn ? "warnc" : "", "neutral"));
    }

    /* ⑨ 汇总 + 触发条件。⚠ headline 只取**证据词**：从第一条 "⇒" 处截断、去掉括号补充。
     *   实测踩过：不截断时"（现价不可得时只报数值）。"这类补充说明会被读成结论，还会留下孤零零的句号。 */
    var picked = [];
    ["profit", "shape", "peak", "trend"].forEach(function (k) {
      out.forEach(function (it) {
        if (it.key === k && picked.length < 3) {
          var seg = String(it.text).split("⇒")[0].replace(/[（(][^（()）]*[)）]/g, "").replace(/[。；;]\s*$/, "").trim();
          if (seg) picked.push(seg);
        }
      });
    });
    var head = picked.length ? (picked.slice(0, 3).join("；") + "。") : "";
    var trig = [];
    if (s.w != null && s.w < 40) trig.push("获利盘站上 50%（解套盘开始被消化）");
    if (s.w != null && s.w >= 70) trig.push("获利盘回落跌破 60%（获利回吐开始）");
    if (s.tk20 != null) trig.push(s.tk20 < 0 ? "集中度转为发散 + 放量（横盘结束的信号）" : "集中度重新收敛（筹码重新形成共识）");
    if (s.pos != null) trig.push(s.pos >= 0.8 ? "跌回 90% 区间中部（支撑失效）" : "站上 90% 区间上沿（上方套牢盘被清空）");
    var trigger = trig.length ? ("要变成动作，得先看到：" + trig.slice(0, 3).join("；") + "。") : "";
    var pos = out.filter(function (x) { return x.stance === "positive"; }).length;
    var cau = out.filter(function (x) { return x.stance === "caution"; }).length;
    var summary = "共 " + out.length + " 条判读：偏积极 " + pos + " 条、偏谨慎 " + cau + " 条 ⇒ 综合印象：" +
      ((pos > cau) ? "结构偏积极（指**筹码结构**，不是价格预测）"
        : (cau > pos) ? "结构偏谨慎（同上：这是筹码结构读数，不是价格预测）"
          : "多空描述互相抵消，属于中性结构");
    return {
      items: out, headline: head, trigger: trigger, summary: summary,
      counts: { positive: pos, caution: cau, neutral: out.length - pos - cau },
      note: "以上全部由**筹码分布本身**读出（150 桶递推 + 逐日换手衰减），是**描述性分析**：" +
        "不含收益主张、未经回测、不构成买卖建议，也未进入选股排序与预警。"
    };
  }

  /* ---------- 链级：一条链的筹码结构人话 ----------
   * 输入是 `CYQ_CHAINS[k]`（中位获利盘/集中度、收敛发散只数、深套只数、形态分布）。
   * **只说这条链的筹码结构**，不做行业间比较、不做收益主张。 */
  function chainText(g, deps) {
    var D = deps || {};
    var wBand = D.wBand, kBand = D.kBand;
    if (!g || g.n == null || g.n === 0) return { text: "该链没有可用的筹码数据。", level: "" };
    if (!g.enough) return { text: "链内只有 " + g.n + " 只有筹码数据（<3）⇒ 中位数不足以代表这条链，不解读。", level: "warnc" };
    var sc = g.shape || null;
    var shp = sc ? ((sc.single || 0) + " 只单峰 / " + (sc.double || 0) + " 只双峰 / " + (sc.multi || 0) + " 只多峰，" +
      "其中 " + (sc.dense || 0) + " 只成本密集") : "（形态分布未生成）";
    var wt = (g.w == null) ? "中位获利盘不可得" : ("中位获利盘 " + rnd(g.w, 1).toFixed(1) + "%（" + (wBand ? wBand(g.w / 100) : "") + "）");
    var kt = (g.k90 == null) ? "" : ("，中位 90% 集中度 " + rnd(g.k90, 2).toFixed(2) + "%（" + (kBand ? kBand(g.k90 / 100) : "") + "）");
    var conv = "20 日内 " + (g.conv || 0) + " 只集中度收敛、" + (g.div || 0) + " 只发散";
    var deep = (g.deep || 0) + " 只深套（获利盘<15%）";
    var read;
    if (g.w != null && g.w < 20) {
      read = "多数标的现价低于平均成本 ⇒ 这条链整体处于**套牢状态**：" +
        "反弹要先消化解套盘，联动性通常也差（各票成本不同、涨起来不齐）；观察点是深套只数开始下降 + 收敛只数上升。";
    } else if (g.w != null && g.w < 45) {
      read = "链内成本分歧较大（约四成以上标的被套）⇒ 板块内部分化，选票比选链更重要；" +
        "这时跟着链买容易买到链里最弱的那几只。";
    } else if (g.w != null && g.w >= 70) {
      read = "链内多数标的已在成本之上 ⇒ 板块共识较强、回调容易在成本区获承接；" +
        "但也意味着**获利回吐是主要抛压**（此时更该盯量能与资金流能否延续，而不是上方空间）。";
    } else {
      read = "链内获利与套牢大致均衡 ⇒ 属于典型的震荡消化结构，方向由资金流与催化决定。";
    }
    var conc = (g.div != null && g.conv != null && g.div > g.conv)
      ? "收敛只数少于发散 ⇒ 筹码正在被拉散，链内缺乏统一成本共识。"
      : "收敛只数多于发散 ⇒ 筹码在向各自的窄区间靠拢（是横盘特征，也可能是吸筹，需与成交额同看）。";
    if (sc && (sc.multi || 0) > (sc.single || 0)) conc += " 多峰标的偏多 ⇒ 层峦式套牢盘较多，反弹要一级一级过。";
    return {
      text: wt + kt + "；" + conv + "，" + deep + "；形态分布：" + shp + "。⇒ 含义：" + read + " " + conc,
      level: (g.w != null && g.w < 20) ? "warnc" : ""
    };
  }

  /* ---------- 压力 / 支撑：两条判读（措辞；数值由内核 `cyq_core.chipLevels` 算好传进来） ----------
   * 口径：那条价位上「堆着多少筹码」是事实；「到那里一定反转」不是 —— 措辞一律停在事实层。 */
  function levelsTexts(L) {
    if (!L) return [];
    var mk = function (k, l, txt, lv, st) { return { key: k, label: l, text: txt, level: lv || "", stance: st || "neutral" }; };
    var out = [];
    var fmtLv = function (a) {
      return (a || []).slice(0, 3).map(function (p) {
        return f2(p.price) + (p.rel == null ? "（回退位）" : "（峰厚 " + Math.round(p.rel * 100) + "%）") +
          "，距现价 " + sp(p.dist, 1) + "%";
      }).join("；");
    };
    var s1 = (L.support && L.support.length) ? fmtLv(L.support) : "现价下方没有筹码峰";
    var r1 = (L.resistance && L.resistance.length) ? fmtLv(L.resistance) : "现价上方没有筹码峰";
    out.push(mk("levels", "压力 / 支撑（按筹码峰算）",
      "🛡 支撑：" + s1 + "。🔺 压力：" + r1 + "。" +
      "口径：支撑 = 现价下方的筹码密集价位（离现价最近的算第一道），压力 = 上方同理；" +
      "**峰越厚，那条价位的买卖盘越集中**。" +
      (((L.support || []).some(function (p) { return p.fallback; }) || (L.resistance || []).some(function (p) { return p.fallback; }))
        ? "标「回退位」的是某一侧一个峰都没有、退回 90% 成本区间那条边的参考位。" : ""),
      "", "neutral"));
    var near = function (arr) { var a = (arr || [])[0]; return a ? Math.abs(a.dist) : null; };
    var ns = near(L.support), nr = near(L.resistance), read;
    if (ns != null && nr != null) {
      read = (ns <= nr)
        ? "现价离**下方**那条支撑更近（" + sp(L.support[0].dist, 1) + "%）⇒ 短线先看它守不守得住；上方压力还有 " + sp(L.resistance[0].dist, 1) + "% 的空间。"
        : "现价离**上方**那条压力更近（" + sp(L.resistance[0].dist, 1) + "%）⇒ 先看它能不能被吃掉；下方支撑在 " + sp(L.support[0].dist, 1) + "% 处。";
    } else if (ns != null) {
      read = "上方一段没有筹码堆积（真空区）⇒ 突破之后上方筹码阻力小；反过来，跌回支撑也容易跌得快。";
    } else if (nr != null) {
      read = "下方一段没有筹码堆积 ⇒ 现价已在筹码稀薄区，跌起来少一层承接；上方压力在 " + sp(L.resistance[0].dist, 1) + "% 处。";
    } else {
      read = "两侧都没有可判读的筹码峰（形态未判读、或分布过于平坦）⇒ 这两条位暂时给不出。";
    }
    out.push(mk("levelread", "压力 / 支撑的读法", read +
      "｜关键价位另有参考：平均成本、90% / 70% 成本区间的那两条边（见筹码块里的「关键价位」表）。" +
      "⚠ 全部是筹码分布层面的描述，不含「到那里会反转」这类主张。", "", "neutral"));
    return out;
  }

  var api = { texts: texts, chainText: chainText, levelsTexts: levelsTexts };
  if (typeof window !== "undefined") window.CyqAnalysis = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
