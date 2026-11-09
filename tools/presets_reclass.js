#!/usr/bin/env node
/* =============================================================================
 * presets_reclass.js — 产业链分类重规划（37 → 35 条）的一次性迁移工具（2026-11-09）
 *
 * 用户拍板：拆 3 条宽链（consume/drug/power）+ 合并 5 条窄链（vna/mlcc/gmo/ecom/shipping）→ 35 条；
 *   杂票「按行业归位、ST 留 def:false」。
 *
 * 纪律：
 *   ① **只读默认**：不加 `--apply` 只打印计数/逐只移动/未映射/包含率，不写盘。
 *   ② **不编落点**：每个 (旧链,旧段) 都有显式映射；三个杂桶（consume 家电·其他消费、defense 商业航天·无人机、
 *      power 核电·电力运营）按 note 里的东财行业 + 显式 code override 判定；判不出来进 unresolved（>0 拒绝写盘）。
 *   ③ **写前备份 + 写后自证**：备份到 backups/presets_reclass_<ts>.js；写后重新 parse，验
 *      「seg ⊆ segOrder / 无空段 / 唯一代码集与改前逐只相同 / def 400–1000」，任一不过不写。
 *
 * 用法：
 *   node tools/presets_reclass.js                 # dry-run
 *   node tools/presets_reclass.js --json
 *   node tools/presets_reclass.js --map=<file>    # {codes:{code:[chain,seg]}}
 *   node tools/presets_reclass.js --apply
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PRESETS = path.join(DATA, "presets.js");
const PE = require(path.join(ROOT, "src", "shared", "presets_edit.js"));
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(process.argv.slice(2), ["--apply", "--json", "--map", "--out", "--help", "-h"],
  "用法：node tools/presets_reclass.js [--apply] [--json] [--map=<file>] [--out=<file>]");
if (_g.exit !== null) process.exit(_g.exit);
const args = process.argv.slice(2);
const APPLY = args.indexOf("--apply") >= 0;
const JSONOUT = args.indexOf("--json") >= 0;
const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
const MAP_FILE = opt("map", path.join(__dirname, "presets_reclass_map.json"));
const OUT_FILE = opt("out", path.join(ROOT, "archive", "dev-out", "_reclass_dryrun.txt"));

/* ① 目标链（顺序 = 六大主线） */
const TARGETS = [
  { key: "ai", label: "🧠 AI算力硬件", segOrder: ["AI芯片/加速卡", "服务器/整机", "光模块/光互联", "PCB/载板", "液冷/电源/IDC"] },
  { key: "semi", label: "🔬 半导体设备材料", segOrder: ["晶圆制造/代工", "设备-平台/核心", "设备-量测/测试", "材料-前驱体/光刻胶", "材料-CMP/靶材/硅片", "特气/石英/零部件", "测试仪器"] },
  { key: "storage", label: "💾 存储", segOrder: ["存储设计/主控", "封测/接口", "模组/品牌", "分销/渠道"] },
  { key: "chips", label: "🔩 芯片设计/元件", segOrder: ["SoC/MCU", "模拟芯片", "功率半导体", "射频/连接", "CIS/分立", "被动元件-MLCC", "被动元件-电容", "被动元件-电感", "被动元件-上游材料"] },
  { key: "consumer", label: "🍎 消费电子", segOrder: ["果链/整机组装", "AI眼镜/可穿戴", "光学/面板", "PCB/连接器"] },
  { key: "telecom", label: "📡 通信/算网", segOrder: ["运营商", "主设备/基站", "光缆/网络设备", "通信服务/物联网"] },
  { key: "software", label: "💻 软件/信创", segOrder: ["数据库/大数据", "AI应用/办公", "数据分析/数据要素", "金融IT/行业软件"] },
  { key: "security", label: "🛡️ 网络安全", segOrder: ["安全产品/服务", "安全芯片/信创安全", "数据安全/认证"] },
  { key: "game", label: "🎮 传媒游戏", segOrder: ["游戏-研发/发行", "游戏-平台/运营", "影视/动漫", "广告/营销/媒体", "数字阅读/出版"] },
  { key: "robot", label: "🦾 机器人", segOrder: ["整机", "减速器/丝杠", "电机/执行器", "传感器/灵巧手", "总成/结构件"] },
  { key: "auto", label: "🚗 汽车/智驾", segOrder: ["整车", "智能驾驶(芯片/域控)", "激光雷达/传感器", "线控底盘/零部件"] },
  { key: "lowalt", label: "🛩️ 低空经济", segOrder: ["eVTOL/整机", "无人机", "空管/基建/运营", "核心部件"] },
  { key: "space", label: "🚀 商业航天", segOrder: ["火箭/动力/结构", "卫星制造/载荷", "地面/测控/终端", "卫星应用/运营", "材料/配套"] },
  { key: "defense", label: "🎖️ 军工", segOrder: ["航空航天整机", "军工电子/元器件", "船舶/兵器", "军工材料"] },
  { key: "infra", label: "🏗️ 基建/地产链", segOrder: ["建筑央国企/工程", "建材/水泥", "工程机械", "装饰/钢结构"] },
  { key: "solar", label: "☀️ 光伏", segOrder: ["硅料/硅片", "电池/组件", "逆变器/设备", "制造设备", "辅材/电站"] },
  { key: "ess", label: "🔋 储能", segOrder: ["电芯/电池", "PCS/系统集成", "户储/逆变器", "温控/配套", "材料/配套"] },
  { key: "lithium", label: "🔋 锂电", segOrder: ["锂矿/锂盐", "电池", "正极材料", "负极材料", "电解液/隔膜", "结构件/设备", "集流体/回收"] },
  { key: "solid", label: "🧪 固态电池", segOrder: ["电解质材料", "正负极/隔膜", "电池/电芯", "设备/其他"] },
  { key: "power", label: "⚡ 电力设备", segOrder: ["电网/特高压", "二次设备/信息化", "风电设备", "核电设备"] },
  { key: "powergen", label: "🏭 电力运营", segOrder: ["火电/水电", "核电运营", "新能源运营"], after: "power" },
  { key: "fusion", label: "⚛️ 可控核聚变", segOrder: ["超导材料/磁体", "核心部件/真空室", "电源/控制系统", "工程/低温"] },
  { key: "metal", label: "⛏️ 有色金属", segOrder: ["黄金", "白银", "铜", "铝", "稀土/磁材", "小金属", "超硬材料/培育钻石"] },
  { key: "energy", label: "🛢️ 能源", segOrder: ["煤炭", "石油石化", "油服"] },
  { key: "chem", label: "🧪 化工", segOrder: ["化工龙头", "农化/化肥", "新材料", "化纤/其他"] },
  { key: "diamond", label: "💎 培育钻石/超硬", segOrder: ["超硬材料/金刚石", "培育钻石", "金刚石散热", "珠宝零售/下游"] },
  { key: "drug", label: "💊 创新药", segOrder: ["创新药", "CXO", "疫苗/生物制品"] },
  { key: "meddev", label: "🏥 医疗器械/中药", segOrder: ["医疗器械", "中药"], after: "drug" },
  { key: "consume", label: "🍷 食品饮料", segOrder: ["白酒", "食品饮料"] },
  { key: "household", label: "🏠 家电/轻工/商贸", segOrder: ["白电/黑电", "小家电/厨电", "家居/纺服/个护", "商贸零售", "跨境电商"], after: "consume" },
  { key: "agri", label: "🌱 农业", segOrder: ["生猪养殖", "种业/转基因", "饲料/动保", "种植/农产品", "农化配套", "检测/生物技术"] },
  { key: "finance", label: "🏦 银行/保险", segOrder: ["国有大行", "股份行/城商行", "保险"] },
  { key: "broker", label: "📈 券商", segOrder: ["头部券商", "中型券商", "互联网金融"] },
  { key: "utility", label: "💧 公用事业", segOrder: ["水电/清洁能源", "水务", "燃气", "环保"] },
  { key: "transport", label: "🚢 交通运输", segOrder: ["快递/物流", "集运/港口", "油运/干散", "航空/机场", "铁路/公路"] }
];
const TKEY = {}; TARGETS.forEach(t => TKEY[t.key] = t);
const REMOVED = ["vna", "mlcc", "gmo", "ecom", "shipping"];
const JUNK = { consume: "家电/其他消费", defense: "商业航天/无人机" };

/* ② (旧链, 旧段) → [新链, 新段]；null = 去嵌套删除（该票已在 semi 有更细的段） */
const SEG_MAP = {
  ai: { "AI芯片": ["ai", "AI芯片/加速卡"], "服务器/整机": ["ai", "服务器/整机"], "光模块/光通信": ["ai", "光模块/光互联"], "PCB/网络/连接": ["ai", "PCB/载板"], "液冷/电源/IDC": ["ai", "液冷/电源/IDC"], "AI应用/云软件": ["software", "AI应用/办公"], "半导体设备": null, "半导体材料": null, "晶圆制造": null },
  storage: { "设计/接口": ["storage", "存储设计/主控"], "封测": ["storage", "封测/接口"], "模组/系统": ["storage", "模组/品牌"], "分销": ["storage", "分销/渠道"], "半导体设备": null, "半导体材料": null, "晶圆制造": null },
  vna: { "整机/自研VNA": ["semi", "测试仪器"], "仪器分销/测试系统": ["semi", "测试仪器"], "上游射频器件": ["semi", "测试仪器"], "下游需求(测试对象)": ["semi", "测试仪器"] },
  mlcc: { "MLCC 制造": ["chips", "被动元件-MLCC"], "上游粉体/耗材": ["chips", "被动元件-上游材料"], "电容(铝电解/薄膜)": ["chips", "被动元件-电容"], "电感/晶振": ["chips", "被动元件-电感"] },
  gmo: { "性状/育种": ["agri", "种业/转基因"], "种植/其他": ["agri", "种植/农产品"], "农化/除草剂配套": ["agri", "农化配套"], "检测/生物技术": ["agri", "检测/生物技术"] },
  ecom: { "跨境电商/卖家": ["household", "跨境电商"], "电商服务/代运营": ["household", "跨境电商"], "内容电商/导购": ["household", "跨境电商"] },
  shipping: { "集运/港口": ["transport", "集运/港口"], "油运/能源运输": ["transport", "油运/干散"], "干散货/特种": ["transport", "油运/干散"] },
  power: { "电网/特高压设备": ["power", "电网/特高压"], "电力信息化": ["power", "二次设备/信息化"], "风电": ["power", "风电设备"], "储能": ["ess", "PCS/系统集成"] },
  drug: { "创新药": ["drug", "创新药"], "CXO": ["drug", "CXO"], "疫苗/生物制品": ["drug", "疫苗/生物制品"], "医疗器械": ["meddev", "医疗器械"], "中药": ["meddev", "中药"] },
  consume: { "白酒": ["consume", "白酒"], "食品饮料": ["consume", "食品饮料"] },
  defense: { "航空航天整机": ["defense", "航空航天整机"], "军工电子/元器件": ["defense", "军工电子/元器件"], "船舶/兵器": ["defense", "船舶/兵器"], "军工材料": ["defense", "军工材料"] },
  lithium: { "固态电池": ["solid", "电池/电芯"] },
  transport: { "港口": ["transport", "集运/港口"] },
  agri: { "种业": ["agri", "种业/转基因"] }
};

/* ③ 杂桶：note 里的东财行业 → 新落点 */
const IND_TO_SEG = {
  "白色家电": ["household", "白电/黑电"], "黑色家电": ["household", "白电/黑电"], "家电零部件Ⅱ": ["household", "白电/黑电"],
  "小家电": ["household", "小家电/厨电"], "厨卫电器": ["household", "小家电/厨电"], "其他家电Ⅱ": ["household", "小家电/厨电"], "照明设备Ⅱ": ["household", "小家电/厨电"],
  "家居用品": ["household", "家居/纺服/个护"], "服装家纺": ["household", "家居/纺服/个护"], "纺织制造": ["household", "家居/纺服/个护"], "个护用品": ["household", "家居/纺服/个护"],
  "一般零售": ["household", "商贸零售"], "专业连锁Ⅱ": ["household", "商贸零售"], "贸易Ⅱ": ["household", "商贸零售"],
  "酒店餐饮": ["household", "商贸零售"], "旅游及景区": ["household", "商贸零售"], "教育": ["household", "商贸零售"],
  "互联网电商": ["household", "跨境电商"], "综合Ⅱ": ["household", "商贸零售"],
  "电力": ["powergen", "火电/水电"],
  "医疗器械": ["meddev", "医疗器械"], "中药Ⅱ": ["meddev", "中药"], "医疗服务": ["meddev", "医疗器械"], "医药商业": ["meddev", "医疗器械"]
};

/* ④ 逐只 override */
let MAP = {};
try { MAP = JSON.parse(fs.readFileSync(MAP_FILE, "utf8")); } catch (e) { }
const CODE_MAP = MAP.codes || {};
const indOf = note => { const m = /行业\s*([^\s·（(]+)/.exec(String(note || "")); return m ? m[1] : null; };
const isST = name => /ST/i.test(String(name || ""));

function classifyJunk(oldKey, s) {
  if (CODE_MAP[s.code]) return CODE_MAP[s.code];
  const ind = indOf(s.note), t = (s.name || "") + " " + (s.note || "");
  if (oldKey === "power" && s.seg === "核电") {
    if (/核电运营|核电站运营/.test(s.note || "") || /^(601985|003816)$/.test(s.code)) return ["powergen", "核电运营"];
    return ["power", "核电设备"];
  }
  if (oldKey === "power" && s.seg === "电力运营") {
    /* 只看**公司名**：note 里常见"火电+新能源"这类描述，按 note 会把国电电力/皖能电力误判成新能源运营 */
    if (/核电/.test(s.name || '')) return ["powergen", "核电运营"];
    if (/新能|新能源|风电|太阳能|光伏|绿电/.test(s.name || '')) return ["powergen", "新能源运营"];
    return ["powergen", "火电/水电"];
  }
  if (oldKey === "defense" && s.seg === "商业航天/无人机") {
    if (/无人机|彩虹|宗申|航空动力|发动机/.test(t)) return /动力|发动机/.test(t) ? ["lowalt", "核心部件"] : ["lowalt", "无人机"];
    if (/军工电子|电子对抗|雷达/.test(t)) return ["defense", "军工电子/元器件"];
    if (/北斗|导航|遥感|卫星应用/.test(t)) return ["space", "卫星应用/运营"];
    if (/星敏|载荷|卫星制造|T\/R/.test(t)) return ["space", "卫星制造/载荷"];
    if (/测控|宽带通信|卫星通信|终端/.test(t)) return ["space", "地面/测控/终端"];
    if (/航天配套|材料/.test(t)) return ["space", "材料/配套"];
    return ["space", "卫星应用/运营"];
  }
  if (oldKey === "consume" && s.seg === "家电/其他消费") {
    if (ind && IND_TO_SEG[ind]) return IND_TO_SEG[ind];
    if (/跨境电商|亚马逊|独立站/.test(t)) return ["household", "跨境电商"];
    if (/卫生用品|个护|纸尿裤/.test(t)) return ["household", "家居/纺服/个护"];
    if (/白电|空调|冰箱|洗衣机/.test(t)) return ["household", "白电/黑电"];
    if (/小家电|厨房电器|豆浆机|按摩|电工/.test(t)) return ["household", "小家电/厨电"];
    if (/家居|家纺|服装|纺织/.test(t)) return ["household", "家居/纺服/个护"];
    if (/零售|百货|商场|超市|连锁|商贸/.test(t)) return ["household", "商贸零售"];
    return null;
  }
  return null;
}

/* ⑤ 生成 */
const src = fs.readFileSync(PRESETS, "utf8");
const { P: OLD, T: OLD_TIER } = PE.readPresets(src);
const before = PE.counts(OLD);
const out = {}; TARGETS.forEach(t => { out[t.key] = []; });
/* def 取全池口径：同一代码在任一旧链是 def:true ⇒ 保留（跨链复用共享默认自选；ST 仍强制 false） */
const defByCode = {}; Object.keys(OLD).forEach(k => (OLD[k].stocks || []).forEach(x => { if (x.def) defByCode[x.code] = 1; }));
const dupList = [], unresolved = [], moves = {}, seen = {}, junkRows = [];
function add(code, item) {
  const k = item.chain + "/" + code;
  if (seen[k]) { dupList.push(k); if (item.def) seen[k].def = true; return; }
  seen[k] = item; out[item.chain].push(item);
}
Object.keys(OLD).forEach(oldKey => {
  (OLD[oldKey].stocks || []).forEach(s => {
    let t = CODE_MAP[s.code] || null;
    if (!t) {
      if (JUNK[oldKey] === s.seg || (oldKey === "power" && (s.seg === "核电" || s.seg === "电力运营"))) {
        t = classifyJunk(oldKey, s);
        if (!t) { unresolved.push(oldKey + "/" + s.seg + " " + s.code + " " + s.name + "（note=" + (s.note || "").slice(0, 46) + "）"); return; }
        junkRows.push({ code: s.code, name: s.name, old: oldKey + "/" + s.seg, ind: indOf(s.note) || "—", to: t[0] + "/" + t[1], note: (s.note || "").slice(0, 30) });
      } else if (Object.prototype.hasOwnProperty.call(SEG_MAP, oldKey) && Object.prototype.hasOwnProperty.call(SEG_MAP[oldKey], s.seg)) {
        t = SEG_MAP[oldKey][s.seg];
        if (t === null) { moves[oldKey + "/" + s.seg + " → DROP(去嵌套)"] = (moves[oldKey + "/" + s.seg + " → DROP(去嵌套)"] || 0) + 1; return; }
      } else if (REMOVED.indexOf(oldKey) >= 0) {
        unresolved.push(oldKey + "/" + s.seg + " " + s.code + " " + s.name + "（该链已删除且没有段映射）"); return;
      } else {
        t = [oldKey, s.seg];    // 其余原样保留
      }
    }
    const [nk, ns] = t;
    if (!TKEY[nk]) { unresolved.push(s.code + " → 不存在的链 " + nk); return; }
    if (TKEY[nk].segOrder.indexOf(ns) < 0) { unresolved.push(s.code + " → 不存在的段 " + nk + "/" + ns); return; }
    const item = { chain: nk, code: s.code, name: s.name, seg: ns, note: s.note || "", def: isST(s.name) ? false : (!!s.def || !!defByCode[s.code]), board: s.board, auto: s.auto, added: s.added };
    add(s.code, item);
    const mk = oldKey + "/" + s.seg + " → " + nk + "/" + ns;
    moves[mk] = (moves[mk] || 0) + 1;
  });
});

const after = { chains: Object.keys(out).length, entries: 0, defTrue: 0, unique: 0 };
const uniq = {}; Object.keys(out).forEach(k => out[k].forEach(x => { after.entries++; if (x.def) after.defTrue++; uniq[x.code] = 1; }));
after.unique = Object.keys(uniq).length;
const oldUniq = {}; Object.keys(OLD).forEach(k => (OLD[k].stocks || []).forEach(s => oldUniq[s.code] = 1));
const lost = Object.keys(oldUniq).filter(c => !uniq[c]);
const addedCodes = Object.keys(uniq).filter(c => !oldUniq[c]);
const segBad = [];
Object.keys(out).forEach(k => {
  const so = TKEY[k].segOrder, used = {}, dset = {};
  out[k].forEach(x => {
    if (so.indexOf(x.seg) < 0) segBad.push(k + "/" + x.code + " seg=" + x.seg);
    used[x.seg] = 1;
    if (dset[x.code]) segBad.push(k + " 链内重复 " + x.code);
    dset[x.code] = 1;
  });
  so.forEach(sg => { if (!used[sg]) segBad.push(k + " 空段 " + sg); });
});
const sets = {}; Object.keys(out).forEach(k => sets[k] = new Set(out[k].map(x => x.code)));
const contain = [];
Object.keys(sets).forEach(a => Object.keys(sets).forEach(b => {
  if (a >= b) return;
  const small = Math.min(sets[a].size, sets[b].size);
  if (small < 10) return;
  const inter = [...sets[a]].filter(c => sets[b].has(c)).length;
  if (inter / small > 0.8) contain.push(a + " ⊃ " + b + " " + Math.round(inter / small * 100) + "%");
}));

/* ⑥ 文本手术 */
const TIER_NEW = {
  ai: { "AI芯片/加速卡": "up", "服务器/整机": "mid", "光模块/光互联": "mid", "PCB/载板": "mid", "液冷/电源/IDC": "mid" },
  semi: { "测试仪器": "up" },
  household: { "白电/黑电": null, "小家电/厨电": null, "家居/纺服/个护": null, "商贸零售": null, "跨境电商": null },
  powergen: { "火电/水电": null, "核电运营": null, "新能源运营": null },
  meddev: { "医疗器械": null, "中药": null },
  agri: { "种业/转基因": "up", "农化配套": "up", "检测/生物技术": "up" },
  transport: { "集运/港口": "down", "油运/干散": "down" }
};
function chainBlock(key, t, items) {
  const lines = items.map(x => "      " + PE.entryLine(x)).join(",\n");
  return "  " + key + ": {\n    label: " + PE.jsonStr(t.label) + ",\n    segOrder: " + JSON.stringify(t.segOrder) + ",\n    stocks: [\n" + lines + "\n    ]\n  }";
}
function buildText() {
  let text = src;
  /* ★ 先删 2026-08-23 那个"把 semi 并入 ai/storage"的运行时 IIFE —— 57×2 条重复就是它加的；
   *   不删的话，写完再加载会把 设备/材料/晶圆制造 三个段重新 push 回 ai/storage。 */
  const ii = text.indexOf('/* ========== 半导体设备/材料同步合并进 AI 算力与存储产业链');
  if (ii >= 0) { const ie = text.indexOf('})();', ii); if (ie > ii) text = text.slice(0, ii) + text.slice(ie + 5).replace(/^\s*\n/, '\n'); }
  let r = PE.container(text, "PRESETS");
  const del = [];
  REMOVED.forEach(k => { const kb = PE.keyBlock(text, r, k); del.push({ s: kb.s, e: kb.e }); });
  text = PE.dropLines(text, del);
  TARGETS.filter(t => OLD[t.key] && REMOVED.indexOf(t.key) < 0).forEach(t => {
    r = PE.container(text, "PRESETS");
    const kb = PE.keyBlock(text, r, t.key);
    const arr = PE.stocksArray(text, kb.objS, kb.objE);
    const inner = "\n" + out[t.key].map(x => "      " + PE.entryLine(x)).join(",\n") + "\n    ";
    text = text.slice(0, arr.s) + "[" + inner + "]" + text.slice(arr.e + 1);
    r = PE.container(text, "PRESETS");
    const kb2 = PE.keyBlock(text, r, t.key);
    const block = text.slice(kb2.objS, kb2.objE)
      .replace(/label:\s*"[^"]*"/, "label: " + PE.jsonStr(t.label))
      .replace(/segOrder:\s*\[[^\]]*\]/, "segOrder: " + JSON.stringify(t.segOrder));
    text = text.slice(0, kb2.objS) + block + text.slice(kb2.objE);
  });
  TARGETS.filter(t => t.after).forEach(t => {
    const r = PE.container(text, "PRESETS");
    const kb = PE.keyBlock(text, r, t.after);
    const ins = chainBlock(t.key, t, out[t.key]) + ",\n";
    text = text.slice(0, kb.s + 1) + ins + text.slice(kb.s + 1);
  });
  const tr = PE.container(text, "SEG_TIER");
  const tier = {};
  Object.keys(out).forEach(k => {
    const oldT = (OLD_TIER && OLD_TIER[k]) ? OLD_TIER[k] : {};
    tier[k] = {};
    TKEY[k].segOrder.forEach(sg => {
      tier[k][sg] = Object.prototype.hasOwnProperty.call(oldT, sg) ? oldT[sg]
        : (TIER_NEW[k] && Object.prototype.hasOwnProperty.call(TIER_NEW[k], sg) ? TIER_NEW[k][sg] : null);
    });
  });
  const tierText = "{\n" + Object.keys(tier).map(k => '  ' + k + ': ' + JSON.stringify(tier[k])).join(",\n") + "\n}";
  text = text.slice(0, tr.start) + tierText + text.slice(tr.end + 1);
  return text;
}

/* ⑦ 报告 */
const report = { before, after, lost, added: addedCodes, unresolved, dup: dupList.length, segBad, contain,
  chains: Object.keys(out).map(k => ({ key: k, label: TKEY[k].label, n: out[k].length, def: out[k].filter(x => x.def).length, segs: TKEY[k].segOrder.length })),
  moves };
const pad = (s, n) => { s = String(s); while (s.length < n) s += " "; return s; };
function render() {
  const L = [];
  L.push("=== 产业链分类重规划 · dry-run（37 → " + after.chains + " 条）===");
  L.push("改前：" + JSON.stringify(before));
  L.push("改后：链 " + after.chains + " · 记录 " + after.entries + " · 唯一 " + after.unique + " · def " + after.defTrue);
  L.push("唯一代码：丢失 " + lost.length + " · 新增 " + addedCodes.length + (lost.length ? " ⇒ " + lost.join(",") : ""));
  L.push("去重删除的记录（目标链里已有同一代码）：" + dupList.length + " 条");
  L.push("");
  L.push("── 逐链（新）──");
  report.chains.forEach(c => L.push(pad(c.key, 10) + pad(c.label, 18) + pad(c.n + " 只", 9) + "def " + pad(c.def, 5) + "段 " + c.segs));
  L.push("");
  L.push("── 未映射（必须为 0 才能 --apply）──");
  L.push(unresolved.length ? unresolved.join("\n") : "（0）");
  L.push("");
  L.push("── 段/重复校验 ──");
  L.push(segBad.length ? segBad.slice(0, 30).join("\n") : "seg 全在 segOrder、无空段、链内无重复");
  L.push("");
  L.push("── 结构重叠（>80% 视为嵌套，须为 0）──");
  L.push(contain.length ? contain.join("\n") : "（0）");
  L.push("");
  L.push("── 杂桶逐只落点（consume 家电/其他消费 · defense 商业航天/无人机 · power 核电/电力运营）──");
  L.push(junkRows.length ? junkRows.map(r => pad(r.code, 8) + pad(r.name, 10) + pad(r.ind, 10) + pad(r.old, 24) + '→ ' + r.to).join('\n') : '（0）');
  L.push("");
  L.push("── 移动汇总（旧链/段 → 新链/段：条数）──");
  Object.keys(moves).sort().forEach(k => L.push(pad(k, 48) + moves[k]));
  return L.join("\n");
}
const blocking = unresolved.length + lost.length + addedCodes.length + segBad.length + contain.length;
if (JSONOUT) console.log(JSON.stringify(report, null, 1));
else {
  const t = render();
  console.log(t);
  try { fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true }); fs.writeFileSync(OUT_FILE, t + "\n", "utf8"); console.log("\n→ 报告已写入 " + path.relative(ROOT, OUT_FILE)); } catch (e) { }
}

if (APPLY) {
  if (blocking) { console.error("\n✗ 拒绝写盘：" + blocking + " 处未解决（未映射/丢票/新票/段错/嵌套）"); process.exit(1); }
  const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const bakDir = path.join(ROOT, "backups"); fs.mkdirSync(bakDir, { recursive: true });
  const bak = path.join(bakDir, "presets_reclass_" + ts + ".js");
  fs.writeFileSync(bak, src, "utf8");
  const next = buildText();
  let chkP;
  try { chkP = PE.readPresets(next).P; } catch (e) { console.error("✗ 生成的 presets.js 解析失败：" + e.message); process.exit(1); }
  const c2 = PE.counts(chkP);
  const u2 = {}; Object.keys(chkP).forEach(k => chkP[k].stocks.forEach(s => u2[s.code] = 1));
  const emptySeg = Object.keys(chkP).filter(k => chkP[k].segOrder.some(sg => !chkP[k].stocks.some(x => x.seg === sg)));
  if (c2.unique !== before.unique || c2.defTrue < 400 || c2.defTrue > 1000 || emptySeg.length) {
    console.error("✗ 自证失败：" + JSON.stringify({ counts: c2, uniqueBefore: before.unique, emptySeg })); process.exit(1);
  }
  fs.writeFileSync(PRESETS, next, "utf8");
  console.log("\n✓ 已写入 " + path.relative(ROOT, PRESETS) + "（备份 " + path.relative(ROOT, bak) + "）· " + JSON.stringify(c2));
} else {
  console.log("\n（dry-run：没写盘。加 --apply 执行；写前备份到 backups/）");
  if (blocking) console.log("⚠ 有 " + blocking + " 处阻塞项，--apply 会被拒绝");
}
