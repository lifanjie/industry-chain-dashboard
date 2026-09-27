/**
 * 业绩质量评分模块（供看板与体检脚本共用）
 * grade(fin) -> { grade:'A'|'B'|'C'|'D', score, flags:[] }
 * 评分维度：
 *   +2 2025年亏损；+2 26Q1亏损；+1 连续亏损；+1 Q1净利同比<=-50%
 *   +1 26H1净利同比<=-50%（中报腰斩）；+1 26Q2单季亏损
 *   +1 微利低回报（2025净利为正但加权ROE<2%）
 *   +1 备注中的风险信号（商誉/减值、信披监管、亏损预亏、盈利质量差、现金流恶化、
 *       制裁禁入、估值过高、概念成分大、汇兑、减持、价格集采、存货、财务费用、应收、高杠杆）
 *   -1 Q1高增(>=+50%)；-1 营收净利双增；-1 备注含扭亏/创新高等改善信号
 *   -1 高回报（26H1加权ROE>=12% 且 26Q1盈利）
 * 评级：score<=0 → A(优)；1 → B(良好)；2 → C(关注)；>=3 → D(风险)
 * 说明：roe/roeH1/h1yoy 由 fetch_fin.js 批量抓取补全（覆盖 99%+），老数据缺这些字段时自动跳过对应项
 */
"use strict";
(function () {
  const KEYWORDS = [
    { re: /商誉|计提减值|减值/, flag: "商誉/减值" },
    { re: /信披|立案|警示|处罚|违规|调查|声明/, flag: "信披/监管" },
    { re: /亏损扩大|预亏|续亏|由盈转亏|转亏|首亏|巨亏|连亏|亏损翻倍/, flag: "亏损/预亏" },
    { re: /扣非.*亏|扣非仍亏|靠理财|靠非经常|非经常性|投资收益撑|投资收益驱动|浮盈|公允价值/, flag: "盈利质量差(非经常)" },
    { re: /现金流.*(为负|恶化|净流出|转负|大幅下滑)|经营现金.*(负|降|下滑)|现金流转负/, flag: "现金流恶化" },
    { re: /被禁|1260H|禁令|制裁|禁参与/, flag: "制裁/禁入" },
    { re: /估值.*(极高|偏高|高企)|数百倍|倍PE|PE约\d+倍/, flag: "估值过高" },
    { re: /只占1%|占比仅1%|占比较小|占比极小|占比小/, flag: "概念成分大" },
    { re: /汇兑/, flag: "汇兑扰动" },
    { re: /减持/, flag: "股东减持" },
    { re: /价格战|降价|集采/, flag: "价格/集采压力" },
    { re: /存货激增|存货高企|存货.*压顶|存货超|存货激增/, flag: "存货风险" },
    { re: /财务费用.*(激增|暴增|大增)|财务费\+/, flag: "财务费用激增" },
    { re: /应收账款体量大|应收大|应收.*体量/, flag: "应收风险" },
    { re: /资产负债率|高杠杆/, flag: "高杠杆" },
    { re: /弃用|ST|退市/, flag: "ST/退市风险" }
  ];

  function grade(fin) {
    if (!fin) return { grade: "?", score: 0, flags: [] };
    const flags = [];
    let score = 0;
    const add = (pts, f) => { score += pts; if (f && flags.length < 6 && flags.indexOf(f) < 0) flags.push(f); };

    if (fin.n25 != null && fin.n25 < 0) add(2, "2025年亏损");
    if (fin.nq1 != null && fin.nq1 < 0) add(2, "26Q1亏损");
    if (fin.n25 != null && fin.n25 < 0 && fin.nq1 != null && fin.nq1 < 0) add(1, "连续亏损");
    if (fin.yq1 != null && fin.yq1 <= -50) add(1, "Q1净利同比≤-50%");
    /* ★ 净利温和负增长（-50% < yq1 < 0）：此前只罚"腰斩"，掩盖了"净利 -14% 仍拿 A"的弱质量票
     *   （教训：浙江世宝净利 -14%、金螳螂 -17.7% 都被打了 A，次日/后续大跌）。加一档。 */
    if (fin.yq1 != null && fin.yq1 < 0 && fin.yq1 > -50) add(1, "净利负增长");
    if (fin.h1 != null && fin.nq1 != null && fin.h1 - fin.nq1 < 0) add(1, "26Q2亏损");
    /* 新增：中报同比腰斩 */
    if (fin.h1yoy != null && fin.h1yoy <= -50) add(1, "26H1净利同比≤-50%");
    /* 新增：微利低回报（赚了但 ROE 极低 = 资产效率差） */
    if (fin.roe != null && fin.roe < 2 && fin.n25 != null && fin.n25 > 0) add(1, "微利低ROE");

    const note = fin.note || "";
    for (const k of KEYWORDS) { if (k.re.test(note)) add(1, k.flag); }

    if (fin.yq1 != null && fin.yq1 >= 50) add(-1, "Q1高增");
    if (fin.n25 != null && fin.n25 > 0 && fin.nq1 != null && fin.nq1 > 0 && fin.yq1 != null && fin.yq1 > 0) add(-1, "营收净利双增");
    if (/扭亏为盈|扭亏|翻倍|创历史新高|创新高|高分红/.test(note)) add(-1, "业绩改善/高分红");
    /* 新增：高回报加分 */
    if (fin.roeH1 != null && fin.roeH1 >= 12 && fin.nq1 != null && fin.nq1 > 0) add(-1, "高ROE");

    const g = score <= 0 ? "A" : score <= 1 ? "B" : score <= 2 ? "C" : "D";
    return { grade: g, score, flags };
  }

  /* point-in-time 分级：只用"截至 ymd 已经公告"的数据。
   * ★ 26H1 的字段（h1 / h1yoy / roeH1 / gm / grH1）要等**中报公告日 nd** 之后才可用。
   *   拿它们给历史日打分就是前视 —— 实测这一条让"质量 D"门槛按当前评级剔除了 19.6% 的股票日，
   *   等于用今天的信息挑走了历史上业绩差的票。nd 之前只用 FY2025 与 26Q1 字段。
   * ★★ 本轮补充（长历史 210 → 400 根之后才暴露）：面板起点被推回到 **2025-01**，于是
   *   "FY2025 与 26Q1 一直可得"这个隐含假设**不再成立** —— 按 A 股法定披露期，
   *   年报与一季报的截止日是 **4/30**。不 gate 就是把 2026 年才公布的业绩放进 2025 年的历史日，
   *   正是本项目禁止的那类前视，只不过换了个字段。故早于该日一律把这些字段删掉。 */
  const PIT_Q1 = "20260430";        // FY2025 年报 + 26Q1 一季报的法定披露截止日（保守上界）
  const Q1_FIELDS = ["n25", "nq1", "yq1", "roe", "rq1", "gr"];
  function gradeAt(fin, ymd) {
    if (!fin) return { grade: "?", score: 0, flags: [] };
    const norm = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);
    const nd = norm(fin.nd), d = norm(ymd);
    const f = Object.assign({}, fin);
    let gated = false;
    if (nd.length === 8 && d.length === 8 && nd > d) {
      ["h1", "h1yoy", "roeH1", "gm", "grH1"].forEach(k => { delete f[k]; });
      gated = true;
    }
    if (d.length === 8 && d < PIT_Q1) {
      Q1_FIELDS.forEach(k => { delete f[k]; });
      gated = true;
    }
    const r = grade(f);
    if (gated) r.preH1 = true;
    return r;
  }

  const api = { grade, gradeAt, KEYWORDS, PIT_Q1: PIT_Q1 };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.QUAL = api;
})();
