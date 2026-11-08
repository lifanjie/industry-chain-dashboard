/* =============================================================================
 * lhb_analysis.js — 「打板找龙头 / 涨停趋势」的**纯函数**（2026-11-06 新增）
 *
 * 纪律（预注册见 docs/lhb_prediction_prereg.md）：
 *   · 只算数、不读文件、不联网；输入 = 今日池 + 历史统计（`data/lhb/stats.json`）
 *   · 龙头 = **字典序**（连板 → 首封 → 封单/流通 → 代码），不调权重、不训练模型
 *   · 所有概率必须带 n 与 Wilson 90% CI；n<20 返回 null（页面写“样本不足”）
 *   · 条件分布/基准率只用 D 日及以前的数据；`evalHit/marketEval` 的切分固定 120 天留出
 * ==========================================================================*/
"use strict";

const WILSON_Z = 1.645;              /* 90% 双侧 */
const MIN_CELL_N = 20;               /* 低于此样本量 → 不给百分数 */
const MIN_LEAD_N = 60;               /* H1：留出段龙头观测下限 */
const MIN_WINDOWS = 12;              /* H1：非重叠窗口下限 */
const MIN_T = 2;                     /* H1：非重叠 |t| 下限 */
const MIN_UPLIFT = 0.05;             /* H1：留出段平均提升下限（pp 的小数形式） */
const HOLDOUT_DAYS = 120;            /* 与 exec_eval 的既有规则一致 */
const MIN_COVER = 0.95;              /* 历史覆盖率下限 */

const isSt = name => /ST|退/i.test(String(name || ""));
const isBse = code => /^(4|8|920)/.test(String(code || ""));
/* ★ 2026-11-07：封板类型的**唯一判定**（同花顺 `limit_up_type` 优先；缺失时按首封/末封/开板次数兜底）。
 *   一字板 = 09:25 封死且全天未开（首封=末封=09:25、开板 0）；T字板 = 09:25 封后开板又回封；
 *   换手板 = 其余（盘中换手后封板）。兜底只在没有上游类型时用，不覆盖上游给的 `换手板`。 */
function sealTypeOf(row) {
  if (!row) return null;
  const raw = String(row.type || row.qType || row.limitUpType || "").trim();
  if (/一字/.test(raw)) return "一字板";
  if (/T字/i.test(raw)) return "T字板";
  if (/换手/.test(raw)) return "换手板";
  const first = row.firstSeal || row.qFirstSeal || null;
  const last = row.lastSeal || row.qLastSeal || null;
  const open = row.openNum != null ? row.openNum : (row.breakCnt != null ? row.breakCnt : null);
  if (first === "09:25" && last === "09:25" && !open) return "一字板";
  if (first === "09:25" && ((last && last !== "09:25") || (open || 0) >= 1)) return "T字板";
  if (first) return "换手板";
  return null;
}
const oneWord = row => sealTypeOf(row) === "一字板";

/* ★ 2026-11-07：T字板开板意图的**唯一判定**（纯函数，不联网、不读文件）。
 *   输入 = 涨停池行（含同花顺 q* 字段）；输出 = "主动"/"被动"/"中性"/null（非T字板）。
 *   不做加权打分，只做**分档归类**：满足 ≥2 条同向特征即归入该档，否则"中性"。
 *   代理指标与方向（基于上游已有字段，不新增取数）：
 *     · openNum ≥3          → 主动（反复开合、控盘弱）    | =1 → 被动（单次试探后回封）
 *     · successRate <50     → 主动（勉强回封）           | ≥80 → 被动（主力有意维护）
 *     · turnover >15        → 主动（大量交换/对倒）      | <8 → 被动（筹码锁定好）
 *     · lastSeal >14:00     → 主动（尾盘勉强回封）       | ≤11:00 → 被动（早盘快速回封）
 *     · sealRatio <0.01     → 主动（回封后封单薄）       | ≥0.03 → 被动（回封后封单厚）
 *   ⚠ 这是**描述性分类**，不是预测模型；页面展示时必须注明"仅供参考"。
 *   ⚠ 预注册留出检验尚未完成（见 docs/lhb_limitup_optimization.md §四 H8 的纪律）；
 *     当前只作展示维度，不参与龙头排序/概率/仓位决策。 */
function tOpenIntent(row) {
  if (!row || sealTypeOf(row) !== "T字板") return null;
  if (row.ftIntent) return row.ftIntent;  /* ★ enrich 前置：FTShare 细化结果只有一份，别再"先算后改" */
  const active = [], passive = [];
  /* ① 开板次数 */
  const open = row.openNum != null ? row.openNum : (row.qOpenNum != null ? row.qOpenNum : (row.breakCnt != null ? row.breakCnt : null));
  if (open != null) {
    if (open >= 3) active.push("开板多(" + open + ")");
    else if (open === 1) passive.push("单次开板");
  }
  /* ② 封板成功率（同花顺 qSuccessRate / successRate，**小数**：0.5 = 50%） */
  const sr = row.qSuccessRate != null ? row.qSuccessRate : (row.successRate != null ? row.successRate : null);
  if (sr != null && isFinite(sr)) {
    if (sr < 0.5) active.push("成功率低(" + (sr * 100).toFixed(0) + "%)");
    else if (sr >= 0.8) passive.push("成功率高(" + (sr * 100).toFixed(0) + "%)");
  }
  /* ③ 换手率（百分数） */
  const to = row.qTurnover != null ? row.qTurnover : (row.turnover != null ? row.turnover : null);
  if (to != null && isFinite(to)) {
    if (to > 15) active.push("高换手(" + to.toFixed(1) + "%)");
    else if (to < 8) passive.push("低换手(" + to.toFixed(1) + "%)");
  }
  /* ④ 末封时间 */
  const last = row.lastSeal || row.qLastSeal || null;
  const lastMin = hhmmMin(last);
  if (lastMin != null) {
    if (lastMin > 14 * 60) active.push("尾盘回封(" + last + ")");
    else if (lastMin <= 11 * 60) passive.push("早盘回封(" + last + ")");
  }
  /* ⑤ 封单/流通比 */
  const ratio = sealRatioOf(row);
  if (ratio != null && isFinite(ratio)) {
    if (ratio < 0.01) active.push("封单薄(" + (ratio * 100).toFixed(2) + "%)");
    else if (ratio >= 0.03) passive.push("封单厚(" + (ratio * 100).toFixed(2) + "%)");
  }
  if (active.length >= 2) return "主动";
  if (passive.length >= 2) return "被动";
  return "中性";
}
/* T字板开板意图的可读标签（页面用） */
const T_INTENT_DEF = {
  "主动": "主动开板：多项指标指向出货/减仓（开板多·成功率低·高换手·尾盘回封·封单薄 ≥2 项）",
  "被动": "被动开板：多项指标指向洗盘/外部冲击（单次开板·成功率高·低换手·早盘回封·封单厚 ≥2 项）",
  "中性": "开板意图不明确：主动/被动特征均不足 2 项"
};

/* ★ 2026-11-07 用户拍板：**名称梗也算题材**（`“羊”字辈` / `“东方”` 不再剔除）。
 *   为什么可以这样：`rankStrict` 的龙头资格是 **2 板以上**，所以把名称梗放进来不会重演旧版
 *   「1 板股靠梗标签当题材龙头」——没有 2 板成员的梗组会被 `elig.length===0` 直接丢掉。
 *   仍然剔除的是**通用事件/业绩/国资**标签：它们跨行业，且会让「三季报增长」这种标签统治题材榜。 */
const MEME_TAG_RE = /字辈/;
const QUOTED_NAME_RE = /^[“"].{1,6}[”"]$/;
const GENERIC_TAG_RE = /(三季报|中报|年报|一季报|季报|业绩|扭亏|预增|预盈|预亏|增长|亏损|回购|重组|增持|减持|定增|摘帽|复牌|停牌|解禁|分红|送转|次新|国资|央企|国企|融资融券|龙虎榜|涨停|连板|首板)/;
function tagKind(t) {
  const s = String(t || "").trim();
  if (!s || s === "未分类") return "未分类";
  if (MEME_TAG_RE.test(s) || QUOTED_NAME_RE.test(s)) return "名称梗";
  if (GENERIC_TAG_RE.test(s)) return "通用/事件标签";
  return null;
}
/* 名称梗（tagKind==="名称梗"）**算题材**；只排除通用事件标签与空标签。 */
function isThemeTag(t) {
  const k = tagKind(t);
  return k !== "未分类" && k !== "通用/事件标签";
}
function rawTagsOf(r) {
  const raw = (r && Array.isArray(r.tags) && r.tags.length) ? r.tags : tagsOf(r && r.reason);
  return Array.from(new Set(raw.map(x => String(x || "").trim()).filter(Boolean)));
}
function tagsOfRow(r) { return rawTagsOf(r).filter(isThemeTag); }
function amountOf(r) {
  if (!r) return null;
  if (r.amount != null) return r.amount;
  if (r.amt != null) return r.amt;
  if (r.amountEst != null) return r.amountEst;
  return null;
}
function fmtYi(v) { return (v == null || !isFinite(v)) ? "—" : (v / 1e8).toFixed(2) + "亿"; }

function hhmmMin(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ""));
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}
function sealBucket(s) {
  const m = hhmmMin(s);
  if (m == null) return "unknown";
  if (m <= 9 * 60 + 35) return "<=09:35";
  if (m <= 10 * 60 + 30) return "09:35-10:30";
  if (m <= 13 * 60 + 30) return "10:30-13:30";
  return ">13:30";
}
const openBucket = n => (n == null ? "unknown" : (n <= 0 ? "0" : (n === 1 ? "1" : ">=2")));
function ratioBucket(r) {
  if (r == null || !isFinite(r)) return "unknown";
  if (r < 0.01) return "<1%";
  if (r < 0.03) return "1-3%";
  if (r < 0.06) return "3-6%";
  return ">=6%";
}
const streakBucket = n => (n == null ? "unknown" : (n <= 1 ? "1" : (n === 2 ? "2" : (n === 3 ? "3" : (n === 4 ? "4" : ">=5")))));
/* ★ 2026-11-08 第2期：流通市值/成交额分档（用于扩展概率格） */
const capBucket = v => { if (v == null || !isFinite(v)) return "unknown"; if (v < 3e9) return "small"; if (v < 1e11) return "mid"; return "big"; };
const volBucket = v => { if (v == null || !isFinite(v)) return "unknown"; if (v < 1e8) return "low"; if (v < 5e8) return "mid"; return "high"; };
/* ★ 第3期：主力净流入分档（元 → in/out/none） */
const flowBucket = v => { if (v == null || !isFinite(v)) return "none"; return v > 0 ? "in" : (v < 0 ? "out" : "none"); };
/* P1.2(2026-11-08): 封板质量分档 强封≥70/一般40-69/弱封<40/unknown；留出 failed(−0.23%)⇒不落地生产，仅研究工具消费（docs/lhb_dim_prereg.md） */
const qualityBucket = v => { if (v == null || !isFinite(v)) return "unknown"; return v >= 70 ? "强封" : (v >= 40 ? "一般" : "弱封"); };
function extCellKey(row) {
  const base = cellKey(row);
  const cb = capBucket(row.floatCap != null ? row.floatCap : (row.qFloatCap || null));
  const vb = volBucket(row.amountEst != null ? row.amountEst : (row.amount || null));
  return base + "|" + cb + "|" + vb;
}
/* ★ 第3期：7维扩展格（6维+资金流方向） */
function extCellKey7(row) {
  const base6 = extCellKey(row);
  const fb = flowBucket(row.mainFlow);
  return base6 + "|" + fb;
}
function extCellKey8(row) { return extCellKey7(row) + "|" + qualityBucket(row.sealQualityScore); }  /* P1.2 8维格=7维+质量；不落地 */

function tagsOf(reason) {
  const t = String(reason || "").split("+").map(x => x.trim()).filter(Boolean);
  return t.length ? Array.from(new Set(t)) : ["未分类"];
}
function primaryOf(reason) { return tagsOf(reason)[0]; }
function sealRatioOf(row) {
  if (!row) return null;
  /* ★ 2026-11-07 修：封单额字段名因来源而异 ——
   *   · 实时池 `lhb_live.normZt` → `fund`
   *   · 历史池（同花顺存档）→ `orderAmount`
   *   · 页面侧旧写法 → `sealAmount`
   *   三种都认，否则 sealRatio 恒 null ⇒ tOpenIntent 的⑤封单薄/厚维度永远无信号。 */
  const a = row.sealAmount != null ? row.sealAmount : (row.fund != null ? row.fund : row.orderAmount);
  const b = row.floatCap != null ? row.floatCap : row.qFloatCap;
  return (a != null && b != null && b > 0) ? a / b : null;
}
function cellKey(row) {
  return [streakBucket(row.streak), sealBucket(row.firstSeal), openBucket(row.openNum), ratioBucket(sealRatioOf(row))].join("|");
}
function cellOf(row) {
  return { streak: row.streak == null ? null : +row.streak, sealBucket: sealBucket(row.firstSeal),
    openBucket: openBucket(row.openNum), ratioBucket: ratioBucket(sealRatioOf(row)), key: cellKey(row) };
}

/* Wilson 区间（90%）；n<=0 返回 null */
function wilson(hit, n, z) {
  if (!n || n <= 0) return null;
  const p = hit / n, zz = z == null ? WILSON_Z : z;
  const den = 1 + zz * zz / n;
  const centre = (p + zz * zz / (2 * n)) / den;
  const half = zz * Math.sqrt(p * (1 - p) / n + zz * zz / (4 * n * n)) / den;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}
function quantile(sorted, p) {
  if (!sorted || !sorted.length) return null;
  const idx = (sorted.length - 1) * p, lo = Math.floor(idx), hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}
function pctRank(all, v) {
  if (v == null || !all || !all.length) return null;
  return all.filter(x => x != null && x <= v).length / all.length;
}

/* ---------------- 龙头排序（字典序） ---------------- */
function cmpLeader(a, b) {
  if ((b.streak || 0) !== (a.streak || 0)) return (b.streak || 0) - (a.streak || 0);
  const fa = a.firstSeal || "99:99", fb = b.firstSeal || "99:99";
  if (fa !== fb) return fa < fb ? -1 : 1;
  const ra = sealRatioOf(a), rb = sealRatioOf(b);
  if ((rb == null ? -1 : rb) !== (ra == null ? -1 : ra)) return (rb == null ? -1 : rb) - (ra == null ? -1 : ra);
  return String(a.code).localeCompare(String(b.code));
}
/* H4 市场龙头口径：连板 → 成交额（代理）→ 代码；与题材龙的“首封/封单”分开 */
function cmpMarket(a, b) {
  if ((b.streak || 0) !== (a.streak || 0)) return (b.streak || 0) - (a.streak || 0);
  const aa = a.amount != null ? a.amount : (a.amountEst != null ? a.amountEst : 0);
  const bb = b.amount != null ? b.amount : (b.amountEst != null ? b.amountEst : 0);
  if (bb !== aa) return bb - aa;
  return String(a.code).localeCompare(String(b.code));
}
/**
 * 输入一批已归一行；输出 {market, buyable, concepts:[{tag,n,maxStreak,leader,second}]}。
 * 默认 = **检验口径**（streak≥2、同题材≥3 只 2+ 板）；页面展示可传 `{minStreak:1,minGroup:3}`
 * （含首板、同题材≥3 只涨停）—— 后者只作展示，不参与 H1 的预注册检验。
 */
function rankLeaders(rows, opts) {
  const o = opts || {}, minStreak = o.minStreak == null ? 2 : o.minStreak, minGroup = o.minGroup == null ? 3 : o.minGroup;
  const base = (rows || []).filter(r => r && r.code && !isSt(r.name) && !isBse(r.code) && (r.streak || 0) >= minStreak);
  const groups = {};
  base.forEach(r => {
    const tag = r.primaryTag || primaryOf(r.reason);
    (groups[tag] = groups[tag] || []).push(r);
  });
  const concepts = Object.keys(groups).filter(t => t !== "未分类" && groups[t].length >= minGroup).map(t => {
    const g = groups[t].slice().sort(cmpLeader);
    return { tag: t, n: g.length, maxStreak: g[0].streak, leader: g[0], second: g[1] || null };
  }).sort((a, b) => (b.maxStreak - a.maxStreak) || (b.n - a.n) || a.tag.localeCompare(b.tag, "zh-CN"));
  const buyable = base.filter(r => !oneWord(r)).sort(cmpMarket);
  return { market: base.slice().sort(cmpMarket)[0] || null, buyable: buyable[0] || null, concepts: concepts };
}

/**
 * ★ 2026-11-07「严谨版」龙头候选：**题材 = 被 ≥3 只当日涨停共享的非通用事件标签**。
 *   · **名称梗也算题材**（`“羊”字辈` / `“东方”`；用户 2026-11-07 拍板）；
 *     通用事件/业绩/国资标签仍剔除（跨行业，会让「三季报增长」统治题材榜）；
 *   · 题材宽度按**当日全部涨停**算（含首板）—— 一个题材有没有扩散，看的是总家数；
 *   · 龙头资格要求 **2 板以上**（首板没有“连板龙头”含义，也不在 H7b 概率表里）；
 *     没有 2 板成员的梗组会被 `elig.length===0` 丢掉 ⇒ 不会重演「1 板梗股当龙头」；
 *   · 同一只票可以同时是多个题材的龙头（例如永臻股份同时带「光伏」「人形机器人」），
 *     展示层按代码去重、把题材并列；检验层每个代码**只计一次**，基线取它所在题材的并集。
 *   · 排序仍是字典序（连板→首封→封单/流通→代码），不加权、不训练。
 * 与 `rankLeaders` 的分工：`rankLeaders` 是 H1 的旧口径（首个标签、2+ 板），保留用于历史对拍；
 *   本函数用于页面展示与 H8 复核，两者不混用。
 */
function rankStrict(rows, opts) {
  const o = opts || {};
  const minStreak = o.minStreak == null ? 2 : o.minStreak;
  const minGroup = o.minGroup == null ? 3 : o.minGroup;
  const live = (rows || []).filter(r => r && r.code && !isSt(r.name) && !isBse(r.code));
  /* ★ 2026-11-07 诊断用：**全部**标签的当日家数与类型（含名称梗/通用标签）。
   *   没有它，`diagnoseLeader` 只能说「无 ≥3 只同题材」——而用户明明看到「“羊”字辈」有 4 只、
   *   「三季报扭亏」有 4 只，会以为判断有 BUG。现在把「被剔除的 ≥3 只标签」也点名。 */
  const tagStats = {};
  live.forEach(r => rawTagsOf(r).forEach(t => {
    const s = tagStats[t] = tagStats[t] || { tag: t, n: 0, kind: tagKind(t) };
    s.n++;
  }));
  const byTag = {};
  live.forEach(r => tagsOfRow(r).forEach(t => { (byTag[t] = byTag[t] || []).push(r); }));
  const groups = Object.keys(byTag).filter(t => byTag[t].length >= minGroup).map(t => {
    const all = byTag[t], elig = all.filter(r => (r.streak || 0) >= minStreak);
    if (!elig.length) return null;
    const sorted = elig.slice().sort(cmpLeader);
    return { tag: t, n: all.length, eligible: elig.length, maxStreak: sorted[0].streak || 0,
      leader: sorted[0], second: sorted[1] || null, members: elig };
  }).filter(Boolean).sort((a, b) => (b.maxStreak - a.maxStreak) || (b.n - a.n) || a.tag.localeCompare(b.tag, "zh-CN"));
  const leaders = {};
  groups.forEach(g => {
    const c = g.leader.code;
    (leaders[c] = leaders[c] || { leader: g.leader, groups: [] }).groups.push(g);
  });
  const buyable = live.filter(r => (r.streak || 0) >= minStreak && !oneWord(r)).sort(cmpMarket)[0] || null;
  return { market: live.slice().sort(cmpMarket)[0] || null, buyable: buyable,
    concepts: groups, leaders: Object.keys(leaders).map(c => leaders[c]), tagStats: tagStats };
}

/** 为什么某只 2+ 板股票没有进入龙头候选（页面 tooltip / 文档都用这一份判定，不另写一套）。 */
function diagnoseLeader(r, rank) {
  const roles = [];
  if (rank.market && rank.market.code === r.code) roles.push("market");
  if ((rank.leaders || []).some(x => x.leader.code === r.code)) roles.push("concept");
  if (rank.buyable && rank.buyable.code === r.code) roles.push("buyable");
  if (roles.length) return { in: true, roles: roles, why: [] };
  const why = [];
  const m = rank.market;
  if (m) {
    if ((r.streak || 0) < (m.streak || 0)) why.push("市场：龙头 " + m.name + " " + m.streak + " 板更高");
    else if ((r.streak || 0) === (m.streak || 0)) {
      const a = amountOf(r), b = amountOf(m);
      if (a != null && b != null && a !== b) why.push("市场：同为 " + r.streak + " 板，成交额 " + fmtYi(a) + (a < b ? " < " : " > ") + m.name + " " + fmtYi(b));
      else why.push("市场：同板数按成交额/代码排序在后");
    }
  }
  const themeGroups = (rank.concepts || []).filter(g => (g.members || []).some(x => x.code === r.code));
  if (!themeGroups.length) {
    /* ★ 2026-11-07 修：旧文案只数「可比标签」，却把「“羊”字辈 ×4」「三季报扭亏 ×4」这类
     *   被剔除的标签完全藏起来 ⇒ 用户看到 4 只同标签却读到「无 ≥3 只同题材」，像 BUG。
     *   现在把「可比但不足 3 只」与「≥3 只但被剔除（通用事件标签）」分开点名，判据不变。 */
    const stats = rank.tagStats || {};
    const small = [], excluded = [];
    rawTagsOf(r).forEach(t => {
      const s = stats[t] || { tag: t, n: 0, kind: tagKind(t) };
      /* 名称梗**算题材**，只有“通用/事件标签”才是被剔除项；旧版把两者都算剔除，已改。 */
      if (s.n >= 3 && s.kind === "通用/事件标签") excluded.push(s); else small.push(s);
    });
    const smallDesc = small.length
      ? small.slice(0, 3).map(s => s.tag + " " + (s.n || 0) + "只").join("/")
      : "无可比标签";
    const exDesc = excluded.slice(0, 2).map(s => s.kind + "「" + s.tag + "」" + s.n + "只").join("、");
    why.push("题材：无 ≥3 只可比同题材（" + smallDesc + "）" + (exDesc ? "；已剔除" + exDesc : ""));
  } else {
    themeGroups.slice(0, 2).forEach(g => why.push("题材：「" + g.tag + "」内低于 " + g.leader.name + "（" + g.leader.streak + " 板）"));
  }
  if (oneWord(r)) why.push("可买：一字板不计入");
  else if (rank.buyable && rank.buyable.code !== r.code) {
    const b = rank.buyable;
    if ((r.streak || 0) < (b.streak || 0)) why.push("可买：龙头 " + b.name + " " + b.streak + " 板更高");
    else why.push("可买：同板数排序低于 " + b.name);
  }
  return { in: false, roles: [], why: why };
}

/* ---------------- 基准率 ---------------- */
function baseRateFor(row, cells) {
  const k = cellKey(row);
  const c = (cells || []).find(x => x.key === k);
  if (!c || c.n < MIN_CELL_N) return null;
  return { n: c.n, hit: c.hit, rate: c.hit / c.n, ci: wilson(c.hit, c.n), key: k, bucket: cellOf(row) };
}
/* ★ H9：按 tOpenIntent + streakBucket 查历史基准率（只给T字板；非T字返回 null） */
function intentBaseRateFor(row, byIntent) {
  const intent = tOpenIntent(row);
  if (!intent || !byIntent || !byIntent.length) return null;
  const sk = streakBucket(row.streak);
  const ik = intent + "|" + sk;
  const c = byIntent.find(x => x.intent === intent && x.streak === sk);
  if (!c) return null;
  return { n: c.n, hit: c.hit, rate: c.rate, ci: c.ci, intent: intent, streak: sk, key: ik, sufficient: c.sufficient };
}

/* ---------------- H1：龙头延续（留出/两半/非重叠） ---------------- */
function mean(a) { const x = (a || []).filter(v => v != null && isFinite(v)); return x.length ? x.reduce((s, v) => s + v, 0) / x.length : null; }
function sd(a) {
  const x = (a || []).filter(v => v != null && isFinite(v));
  if (x.length < 2) return null;
  const m = mean(x);
  return Math.sqrt(x.reduce((s, v) => s + (v - m) * (v - m), 0) / (x.length - 1));
}
function tIndep(rows, key, h) {
  const s = [];
  for (let i = 0; i < rows.length; i += h) { const v = rows[i][key]; if (v != null && isFinite(v)) s.push(v); }
  const m = mean(s), d = sd(s);
  return { n: s.length, mean: m, t: (d != null && d > 0) ? m / (d / Math.sqrt(s.length)) : null };
}
function halves(rows, key) {
  const x = (rows || []).map(r => r[key]).filter(v => v != null && isFinite(v));
  if (x.length < 2) return { h1: null, h2: null, samePos: false };
  const mid = Math.floor(x.length / 2);
  const a = mean(x.slice(0, mid)), b = mean(x.slice(mid));
  return { h1: a, h2: b, samePos: a != null && b != null && a > 0 && b > 0 };
}
function seg(rows, h) {
  const mB = mean(rows.map(r => r.b)), mA = mean(rows.map(r => r.a));
  const diffs = rows.map(r => ({ d: (r.a == null || r.b == null) ? null : r.b - r.a }));
  return { days: rows.length, meanLeader: mB, meanBase: mA, uplift: (mB != null && mA != null) ? mB - mA : null,
    nLead: rows.reduce((s, r) => s + (r.nLead || 0), 0),
    tLeader: tIndep(rows.map(r => ({ b: r.b })), "b", h),
    tUplift: tIndep(diffs, "d", h),
    halvesLeader: halves(rows, "b"), halvesUplift: halves(diffs, "d") };
}
/** daily: [{date,a,b,nLead}]（a=同日非龙头命中率，b=龙头命中率；D+1 标签） */
function evalHit(daily, opts) {
  const o = opts || {}, h = o.h || 5;
  const all = (daily || []).slice();               /* ⚠ 按**日历交易日**切分，不是按“有龙头的天”切 */
  const cut = Math.max(0, all.length - (o.holdoutDays || HOLDOUT_DAYS));
  const train = seg(all.slice(0, cut), h), hold = seg(all.slice(cut), h);
  const valid = all.filter(r => r && r.a != null && r.b != null);
  const criteria = [
    { key: "留出段平均提升 ≥ " + (MIN_UPLIFT * 100).toFixed(0) + "pp", ok: hold.uplift != null && hold.uplift >= MIN_UPLIFT - 1e-9, v: hold.uplift },
    { key: "留出段龙头观测 ≥ " + MIN_LEAD_N, ok: hold.nLead >= MIN_LEAD_N, v: hold.nLead },
    { key: "留出段非重叠窗口 ≥ " + MIN_WINDOWS, ok: hold.tLeader.n >= MIN_WINDOWS, v: hold.tLeader.n },
    { key: "留出段两半段同为正", ok: hold.halvesUplift.samePos, v: hold.halvesUplift },
    { key: "留出段非重叠 |t| ≥ " + MIN_T, ok: hold.tUplift.t != null && Math.abs(hold.tUplift.t) >= MIN_T, v: hold.tUplift.t }
  ];
  const failed = criteria.filter(c => !c.ok).map(c => c.key);
  return { status: valid.length < 30 ? "insufficient" : (failed.length ? "failed" : "passed"),
    criteria: criteria, failed: failed, train: train, holdout: hold, validDays: valid.length,
    protocol: { holdoutDays: o.holdoutDays || HOLDOUT_DAYS, minLead: MIN_LEAD_N, minWindows: MIN_WINDOWS, minT: MIN_T, minUplift: MIN_UPLIFT } };
}

/* ---------------- H2：趋势条件分布 ---------------- */
function q5(sorted) {
  return [0.2, 0.4, 0.6, 0.8].map(p => quantile(sorted, p));
}
function bucketOf(v, qs) {
  if (v == null || !qs) return null;
  let i = 0;
  while (i < qs.length && v > qs[i]) i++;
  return i;
}
/** daily: [{day,zt,promRate}]；阈值只用训练段，预测下一交易日 zt 的中位数。
 *  opts.buckets=5（H2 默认）/3（H5 粗状态）；opts.state="2d"（默认）/ "zt"（只用涨停家数档）。 */
function marketEval(daily, opts) {
  const o = opts || {}, rows = (daily || []).filter(r => r && r.zt != null);
  const cut = Math.max(0, rows.length - (o.holdoutDays || HOLDOUT_DAYS));
  const train = rows.slice(0, cut), hold = rows.slice(cut);
  const nb = o.buckets === 3 ? 3 : 5;
  const stateMode = o.state === "zt" ? "zt" : "2d";
  if (train.length < 30) return { status: "insufficient", n: 0, mae: null, baselineMae: null, improvement: null, q: null, buckets: nb, state: stateMode };
  const qsOf = a => nb === 3 ? [1 / 3, 2 / 3].map(p => quantile(a, p)) : q5(a);
  const ztQ = qsOf(train.map(r => r.zt).sort((a, b) => a - b));
  const prQ = qsOf(train.map(r => r.promRate).filter(v => v != null).sort((a, b) => a - b));
  const keyOf = r => stateMode === "zt" ? String(bucketOf(r.zt, ztQ))
    : bucketOf(r.zt, ztQ) + "/" + (r.promRate == null ? "-" : bucketOf(r.promRate, prQ));
  const cells = {}, fallback = {};
  for (let i = 0; i < train.length - 1; i++) {
    const nxt = train[i + 1].zt;
    (cells[keyOf(train[i])] = cells[keyOf(train[i])] || []).push(nxt);
    const zq = String(bucketOf(train[i].zt, ztQ));
    (fallback[zq] = fallback[zq] || []).push(nxt);
  }
  const med = a => quantile(a.slice().sort((x, y) => x - y), 0.5);
  const allTrainNext = train.slice(0, -1).map(r => r.zt); // 用于基线：训练段无条件中位数
  const baseline = med(allTrainNext);
  const errs = [], baseErrs = [];
  let n = 0;
  for (let i = 0; i < hold.length - 1; i++) {
    const st = keyOf(hold[i]);
    const cell = cells[st] || fallback[String(bucketOf(hold[i].zt, ztQ))];
    if (!cell || cell.length < 10) continue;
    const pred = med(cell), act = hold[i + 1].zt;
    if (pred == null) continue;
    errs.push(Math.abs(pred - act)); baseErrs.push(Math.abs(baseline - act)); n++;
  }
  const mae = mean(errs), bmae = mean(baseErrs);
  const imp = (bmae && mae != null) ? (bmae - mae) / bmae : null;
  const half = Math.floor(errs.length / 2);
  const hi = half > 0 ? mean(baseErrs.slice(0, half)) - mean(errs.slice(0, half)) : null;
  const hj = half > 0 ? mean(baseErrs.slice(half)) - mean(errs.slice(half)) : null;
  const ok = n >= 60 && imp != null && imp >= 0.10 && hi != null && hi > 0 && hj != null && hj > 0;
  return { status: n < 30 ? "insufficient" : (ok ? "passed" : "failed"),
    n: n, mae: mae, baselineMae: bmae, improvement: imp, halves: [hi, hj],
    buckets: nb, state: stateMode,
    q: { zt: ztQ, prom: prQ }, cells: Object.keys(cells).map(k => ({ state: k, n: cells[k].length,
      p25: quantile(cells[k].slice().sort((a, b) => a - b), 0.25),
      p50: med(cells[k]), p75: quantile(cells[k].slice().sort((a, b) => a - b), 0.75) })) };
}

/* ---------------- 今日 payload → 分析区 ---------------- */
function normalizeCandidate(r) {
  const reason = r.reason || null;
  return {
    code: r.code, name: r.name, streak: r.lbc != null ? r.lbc : (r.streak != null ? r.streak : null),
    firstSeal: r.qFirstSeal || r.firstSeal || null,
    lastSeal: r.qLastSeal || r.lastSeal || null,
    sealAmount: r.qSealAmount != null ? r.qSealAmount : (r.fund != null ? r.fund : r.orderAmount),
    floatCap: r.qFloatCap != null ? r.qFloatCap : r.floatCap,
    openNum: r.qOpenNum != null ? r.qOpenNum : (r.breakCnt != null ? r.breakCnt : r.openNum),
    turnover: r.qTurnover != null ? r.qTurnover : r.turnover,
    type: r.qType || r.limitUpType || r.type || null,
    sealType: sealTypeOf(r),
    tOpenIntent: tOpenIntent(r),
    amount: amountOf(r),
    ind: r.ind || null,
    mainFlow: r.mainFlow != null ? r.mainFlow : null,  /* ★ P2.2：主力净流入（元）—— 龙头表展示用 */
    ftSealQuality: r.ftSealQuality || null,            /* ★ P2.2：FTShare 封板质量评分 —— 龙头表展示用 */
    reason: reason, primaryTag: primaryOf(reason), tags: tagsOf(reason),
    days: r.qDays != null ? r.qDays : (r.ztStat ? r.ztStat.days : null),
    boards: r.qBoards != null ? r.qBoards : (r.ztStat ? r.ztStat.ct : null),
    promoted: !!r.promoted,
    ladderPos: r.ladderPos || null,
    themeWidth: r.themeWidth || null, themeWidthLabel: r.themeWidthLabel || null
  };
}
function flagsOf(r) {
  const f = [];
  if (oneWord(r)) f.push("一字(不可买)");
  if ((r.streak || 0) >= 5) f.push("高位");
  if (r.ladderPos === "最高板") f.push("🏔最高板");
  else if (r.ladderPos === "第二梯队") f.push("📈第二梯队");
  if ((r.themeWidth || 0) >= 5) f.push("🔥强联动(" + r.themeWidth + ")" + (r.themeWidthTag ? "「" + r.themeWidthTag + "」" : ""));
  else if ((r.themeWidth || 0) >= 3) f.push("🔗联动(" + r.themeWidth + ")" + (r.themeWidthTag ? "「" + r.themeWidthTag + "」" : ""));
  if (r.firstSeal && r.firstSeal > "14:30") f.push("尾盘封");
  if ((r.openNum || 0) >= 3) f.push("开板多");
  const sr = sealRatioOf(r);
  if (sr != null && sr < 0.01) f.push("封单弱");
  return f;
}
function leaderRow(r, role, tag, baseFn, lhbMap, probTable) {
  const base = baseFn ? baseFn(r) : baseRateFor(r, r.__cells || []);
  const l = lhbMap && lhbMap[r.code] ? lhbMap[r.code] : null;
  return { code: r.code, name: r.name, role: role, concept: tag || null, concepts: tag ? [tag] : [],
    streak: r.streak, firstSeal: r.firstSeal, sealRatio: sealRatioOf(r), openNum: r.openNum, ladderPos: r.ladderPos || null, themeWidth: r.themeWidth || null, themeWidthLabel: r.themeWidthLabel || null,
    turnover: r.turnover, amount: r.amount, floatCap: r.floatCap, ind: r.ind || null,
    mainFlow: r.mainFlow != null ? r.mainFlow : null,  /* ★ P2.2：主力净流入（元）—— 龙头表展示用 */
    ftSealQuality: r.ftSealQuality || null,            /* ★ P2.2：FTShare 封板质量评分 —— 龙头表展示用 */
    type: r.type, sealType: r.sealType || sealTypeOf(r), tOpenIntent: r.tOpenIntent || tOpenIntent(r),
    days: r.days, boards: r.boards, reason: r.reason,
    base: base ? { n: base.n, hit: base.hit, rate: base.rate, ci: base.ci, bucket: base.bucket, fallback: base.fallback || null } : null,
    intentBase: r.__intentRates ? intentBaseRateFor(r, r.__intentRates) : null,
    lhb: l ? { net: l.net == null ? null : l.net, orgNet: l.orgNet == null ? null : l.orgNet, orgSeats: l.orgSeats == null ? null : l.orgSeats } : null,
    lhbScore: l ? ((l.orgNet > 0 ? 2 : 0) + (l.net > 0 ? 1 : 0)) : null,
    prob: null,   /* ★ 展示层只认 stats.probV2（docs/lhb_prob_v2_prereg.md）；冻表不再进 UI */
    flags: flagsOf(r) };
}
/**
 * 把当日 payload 补上 `analysis`。`stats` = data/lhb/stats.json；缺/坏时返回 analysis:null。
 * 只读入参，不联网；页面据此渲染。
 */
function attach(payload, stats) {
  if (!payload || !payload.ok) return Object.assign({}, payload, { analysis: null, analysisError: "无当日数据" });
  if (!stats || stats.schema !== 1) return Object.assign({}, payload, { analysis: null, analysisError: "历史样本未生成" });
  const cells = (stats.baseRates && stats.baseRates.cells) || [];
  const rawRows = (payload.zt && payload.zt.rows) || [];
  const rows = rawRows.map(r => {
    const n = normalizeCandidate(r);
    n.sealType = sealTypeOf(n);
    n.tOpenIntent = tOpenIntent(n);
    /* 涨停池表格直接用 payload 的原始行（不是 analysis.leaders）⇒ 把封板类型/开板意图回写到原行，
     *   页面才能在不重算的前提下显示徽章。 */
    if (r && typeof r === "object") { r.sealType = n.sealType; r.tOpenIntent = n.tOpenIntent; }
    return n;
  });
  const intentRates = (stats.baseRates && stats.baseRates.byIntent) || [];
  rows.forEach(r => { r.__cells = cells; r.__intentRates = intentRates; });
  /* ★ 连板梯队相对位置：当日最高板 → 该股在梯队中的位置（龙头/第二梯队/中间/底部） */
  const maxStreak = rows.reduce((m, r) => Math.max(m, r.streak || 0), 0);
  rows.forEach(r => {
    const s = r.streak || 0;
    if (maxStreak <= 1) { r.ladderPos = null; return; }
    if (s === maxStreak) r.ladderPos = "最高板";
    else if (s >= maxStreak - 1 && s >= 3) r.ladderPos = "第二梯队";
    else if (s >= 3) r.ladderPos = "中位";
    else if (s === 2) r.ladderPos = "二板";
    else r.ladderPos = "首板";
  });
  /* ★ 板块联动强度：该股所属题材当日涨停家数（宽度越大 → 资金合力越强 → 主力做多意愿越明确） */
  const tagCount = {};
  rows.forEach(r => { (r.tags || []).filter(isThemeTag).forEach(t => { tagCount[t] = (tagCount[t] || 0) + 1; }); });
  rows.forEach(r => {
    const tags = (r.tags || []).filter(isThemeTag);
    const widths = tags.map(t => tagCount[t] || 0);
    r.themeWidth = widths.length ? Math.max.apply(null, widths) : null;
    /* ★ 记录贡献最大宽度的题材名（flagsOf / tooltip 用） */
    const maxIdx = widths.length ? widths.indexOf(r.themeWidth) : -1;
    r.themeWidthTag = maxIdx >= 0 ? tags[maxIdx] : null;
    r.themeWidthLabel = r.themeWidth != null ? (r.themeWidth >= 5 ? "强联动(" + r.themeWidth + ")" : (r.themeWidth >= 3 ? "联动(" + r.themeWidth + ")" : "独立")) : null;
  });
  const rank = rankStrict(rows, { minStreak: 2, minGroup: 3 });
  const leadWhy = {};
  rows.forEach(r => { if ((r.streak || 0) >= 2) leadWhy[r.code] = diagnoseLeader(r, rank); });
  const sealTypes = { "换手板": 0, "一字板": 0, "T字板": 0, "未知": 0 };
  rows.forEach(r => { const t = r.sealType || "未知"; sealTypes[t] = (sealTypes[t] || 0) + 1; });
  /* T字板开板意图分布（只统计T字板；非T字板不计入） */
  const tIntents = { "主动": 0, "被动": 0, "中性": 0 };
  rows.forEach(r => { if (r.tOpenIntent) tIntents[r.tOpenIntent] = (tIntents[r.tOpenIntent] || 0) + 1; });
  const lhbMap = {};
  ((payload.lhb && payload.lhb.rows) || []).forEach(x => {
    if (x && x.code) lhbMap[x.code] = { net: x.net, orgNet: x.orgNet, orgSeats: x.orgSeats };
  });
  const byStreak = (stats.baseRates && stats.baseRates.byStreak) || [];
  const probTable = (stats.probEval && stats.probEval.table) || [];
  function baseFor(r) {
    const exact = baseRateFor(r, cells);
    if (exact) return exact;
    /* 精确格 n<20 时退回「同板数档」（更粗、仍带 n/CI），并明确标 fallback，页面不冒充精确口径 */
    const b = byStreak.find(x => x.streak === streakBucket(r.streak));
    if (b && b.n >= MIN_CELL_N) return { n: b.n, hit: b.hit, rate: b.hit / b.n, ci: wilson(b.hit, b.n), fallback: "streak" };
    return null;
  }
  const out = [], byCode = {};
  const themeTagsOf = code => {
    const x = (rank.leaders || []).find(y => y.leader.code === code);
    return x ? x.groups.map(g => g.tag) : [];
  };
  const push = (r, role, tag) => {
    if (!r) return;
    const hit = byCode[r.code];
    const tags = role === "concept" ? (tag ? [tag] : []) : themeTagsOf(r.code);
    if (hit) {
      if (hit.roles.indexOf(role) < 0) hit.roles.push(role);
      tags.forEach(t => { if (hit.concepts.indexOf(t) < 0) hit.concepts.push(t); });
      if (hit.concepts.length) hit.concept = hit.concepts[0];
      return;
    }
    const row = leaderRow(r, role, tag || null, baseFor, lhbMap, probTable);
    row.roles = [role];
    row.concepts = tags.slice();
    if (!row.concept && row.concepts.length) row.concept = row.concepts[0];
    byCode[r.code] = row; out.push(row);
  };
  push(rank.market, "market", null);
  rank.concepts.forEach(c => push(c.leader, "concept", c.tag));
  push(rank.buyable, "buyable", null);
  out.forEach(x => { if (rank.market && x.code === rank.market.code) x.isMarket = true; if (rank.buyable && x.code === rank.buyable.code) x.isBuyable = true; });

  const daily = (stats.daily || []).filter(d => d && d.zt != null);
  const zts = daily.map(d => d.zt), prs = daily.map(d => d.promRate).filter(v => v != null);
  const seals = daily.map(d => d.sealRate).filter(v => v != null), maxs = daily.map(d => d.maxStreak).filter(v => v != null);
  const prom = (payload.stats && payload.stats.prom) || {};
  const sentiment = {
    zt: { v: payload.zt.count, pct: pctRank(zts, payload.zt.count) },
    prom: { v: prom.rate, pct: pctRank(prs, prom.rate) },
    seal: { v: payload.stats && payload.stats.sealRate, pct: pctRank(seals, payload.stats && payload.stats.sealRate) },
    maxStreak: { v: payload.stats && payload.stats.maxLbc, pct: pctRank(maxs, payload.stats && payload.stats.maxLbc) }
  };

  let tomorrow = null;
  const mk = stats.market && stats.market.q;
  if (mk && mk.zt && mk.prom) {
    const state = bucketOf(payload.zt.count, mk.zt) + "/" + (prom.rate == null ? "-" : bucketOf(prom.rate, mk.prom));
    const cell = ((stats.market && stats.market.cells) || []).find(x => x.state === state);
    if (cell && cell.n >= 10) tomorrow = { state: state, n: cell.n,
      p25: cell.p25, p50: cell.p50, p75: cell.p75,
      verified: !!(stats.marketEval && stats.marketEval.status === "passed"),
      unconditional: stats.market.unconditional || null };
  }

  const concepts = rank.concepts.map(c => {
    /* 宽度用**当日全部涨停**（含首板）；晋级只可能发生在 2+ 板成员里。 */
    const all = rows.filter(r => (r.tags || []).indexOf(c.tag) >= 0);
    const promoted = all.filter(r => r.promoted).length;
    return { tag: c.tag, n: c.n, eligible: c.eligible, maxStreak: c.maxStreak, leader: c.leader.name, code: c.leader.code,
      promoted: promoted, promRate: c.n ? promoted / c.n : null };
  });

  const analysis = {
    version: 1, asOf: stats.asOf || null, windowDays: (stats.window && stats.window.days) || daily.length,
    stale: !!(stats.asOf && payload.day && String(stats.asOf).slice(0, 10) < payload.day),
    display: "龙头候选=严谨口径（市场=全涨停 连板→成交额；题材=≥3只共享的非通用事件标签（名称梗也算），龙头须 2 板以上；可买=2 板以上且非一字）。不合成打分。",
    probTable: (stats.probEval && stats.probEval.table) || [],
    sentiment: sentiment, tomorrow: tomorrow, leaders: out, conceptLadder: concepts,
    leadWhy: leadWhy, sealTypes: sealTypes, tIntents: tIntents,
    intentRates: (stats.baseRates && stats.baseRates.byIntent) || [],
    intentEval: stats.intentEval || null,
    intentLhbCross: stats.intentLhbCross || null,
    intentSealCross: stats.intentSealCross || null,
    byStreak: (stats.baseRates && stats.baseRates.byStreak) || [],
    badges: stats.badges || [], badgeBase: stats.badgeBase != null ? stats.badgeBase : null,   /* ★ 徽章实测率（n/命中）—— 页面 tooltip 与文案的唯一数字源 */
    fineCells: (stats.baseRates && stats.baseRates.cells) || [],
    sentCells: (stats.baseRates && stats.baseRates.sentCells) || [],
    yesterday: prom && prom.base != null ? { base: prom.base, promoted: prom.hit, broken: prom.broken,
      fresh: prom.fresh, byLbc: prom.byLbc || [], prev: (payload.stats && payload.stats.prev) || null } : null,
    eval: {
      leader: stats.leaderEval ? { status: stats.leaderEval.status, failed: stats.leaderEval.failed || [],
        holdout: stats.leaderEval.holdout || null, train: stats.leaderEval.train || null } : null,
      theme: stats.themeEval ? { status: stats.themeEval.status, failed: stats.themeEval.failed || [],
        holdout: stats.themeEval.holdout || null, train: stats.themeEval.train || null,
        protocol: stats.themeEval.protocol || null } : null,
      market: stats.marketEval ? { status: stats.marketEval.status, n: stats.marketEval.n,
        mae: stats.marketEval.mae, baselineMae: stats.marketEval.baselineMae,
        improvement: stats.marketEval.improvement } : null,
      marketLeader: stats.marketLeader ? (() => {
        const m = stats.marketLeader, h = m.eval && m.eval.holdout;
        return { status: m.eval && m.eval.status, from: m.from, to: m.to,
          holdoutDays: h && h.days, nLead: h && h.nLead,
          uplift: h && h.uplift, leaderRate: h && h.meanLeader, baseRate: h && h.meanBase,
          ci: h && h.days ? wilson(Math.round(h.meanLeader * h.days), h.days) : null,
          t: h && h.tUplift && h.tUplift.t,
          oneWordRate: m.desc && m.desc.leaderOneWordRate,
          buyUplift: m.desc && m.desc.buyUplift };
      })() : null,
      lhbEval: stats.lhbEval || null,
      probV2Eval: stats.probV2 && stats.probV2.eval ? { status: stats.probV2.eval.status, n: stats.probV2.eval.n, ece: stats.probV2.eval.ece, from: stats.probV2.from, to: stats.probV2.to } : null,
      crossEval: stats.crossEval || null,
      probTable: (stats.probEval && stats.probEval.table) || [],
      probEval: stats.probEval ? { status: stats.probEval.status, from: stats.probEval.from, to: stats.probEval.to,
        n: stats.probEval.n && stats.probEval.n.hold, brier: stats.probEval.brier, baseBrier: stats.probEval.baseBrier,
        improvement: stats.probEval.improvement, ece: stats.probEval.ece, halves: stats.probEval.halves } : null
    },
    coverage: stats.coverage || null
  };
  return Object.assign({}, payload, { analysis: analysis, analysisError: null });
}

module.exports = { MIN_CELL_N: MIN_CELL_N, MIN_LEAD_N: MIN_LEAD_N, HOLDOUT_DAYS: HOLDOUT_DAYS, MIN_COVER: MIN_COVER,
  isSt: isSt, isBse: isBse, oneWord: oneWord, tagsOf: tagsOf, primaryOf: primaryOf,
  isThemeTag: isThemeTag, tagKind: tagKind, rawTagsOf: rawTagsOf, tagsOfRow: tagsOfRow, amountOf: amountOf, fmtYi: fmtYi, sealTypeOf: sealTypeOf, tOpenIntent: tOpenIntent, T_INTENT_DEF: T_INTENT_DEF,
  sealBucket: sealBucket, openBucket: openBucket, ratioBucket: ratioBucket, streakBucket: streakBucket,
  capBucket: capBucket, volBucket: volBucket, flowBucket: flowBucket, qualityBucket: qualityBucket, extCellKey: extCellKey, extCellKey7: extCellKey7, extCellKey8: extCellKey8,
  sealRatioOf: sealRatioOf, cellOf: cellOf, cellKey: cellKey, wilson: wilson, quantile: quantile, pctRank: pctRank,
  cmpLeader: cmpLeader, cmpMarket: cmpMarket, rankLeaders: rankLeaders, rankStrict: rankStrict, diagnoseLeader: diagnoseLeader,
  baseRateFor: baseRateFor, intentBaseRateFor: intentBaseRateFor, bucketOf: bucketOf,
  evalHit: evalHit, marketEval: marketEval, mean: mean, sd: sd, tIndep: tIndep, halves: halves,
  attach: attach, normalizeCandidate: normalizeCandidate, flagsOf: flagsOf };
