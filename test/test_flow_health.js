/* =============================================================================
 * test_flow_health.js — 资金流「这一格今天能不能算」的体检 + 连续资金流的口径（★ N362/N363）
 *
 * 为什么单独一个套件：`test_badge_clock.js` 已到**新文件硬上限**（800 行 —— 它不在长度棘轮基线里
 *   ⇒ 归"新文件"那一档），而本节的判据属于**另一个主题**：不是"数据日 / 徽章"，而是资金流的可用性。
 *
 * ⚠ N362 的第一版**判错了**、N363 纠正：`carriedFlow` 的语义是**同一交易日更早那份快照**的同日累计值继承
 *   （`snapshot_core` 的"同日继承"，**跨日继承被明文禁止**）⇒ 值仍然有效，**不是**陈旧。实测：09-29 与 09-30
 *   逐只对拍只有 **2/929** 相同（若真是跨日搬移应当几乎全同）⇒ 第一版那条是**假 warn**。
 * 真缺陷在别处：`flowStreak` 原来拿**日级**的 `partial`（为"多日对比"设的覆盖旗标）当**逐只否决**，
 *   于是"12 只没取到"这种 1.3% 的缺口把整个功能打死（09-24 起全市场 0 只）。改成只跳过**休市快照**后，
 *   同一份数据上连续资金流从 **0 → 138 只**（flowIn 15 / flowOut 123）、277 只有 ≥3 天连续。
 * ==========================================================================*/
"use strict";
const path = require("path"), fs = require("fs"), os = require("os");
const ROOT = path.resolve(__dirname, "..");
const BCLK = require(path.join(ROOT, "src", "core", "badge_clock.js"));
const SIG = require(path.join(ROOT, "src", "core", "signals_core.js"));

let pass = 0, fail = 0;
const failures = [];
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? "  ｜ " + extra : "")); }
  else { fail++; failures.push(label + (extra ? "  ｜ " + extra : "")); console.log("  ✗ " + label + (extra ? "  ｜ " + extra : "")); }
}

const ST = o => Object.assign({ date: "2026-09-30", count: 929, nulls: 0, carried: 0, src: "eastmoney 929", error: null }, o);
const F = s => BCLK.flowItems(s);

console.log("\n1. ★ N362：只报**真缺口**（mainFlow 为空的行），且说清后果与补法");
const w = F(ST({ nulls: 300 }));
chk("★ N362：缺口 ≥20% ⇒ 判 warn，点名日期 + 缺口行数/占比 + 「遇 null 就停」的后果 + 数据侧补法 `--flow-gap`，并说明同日继承**不是**缺口",
  w.length === 1 && w[0].level === "warn" && /2026-09-30/.test(w[0].text) && /300\/929/.test(w[0].text) &&
  /就停/.test(w[0].text) && /--flow-gap/.test(w[0].text) && /同日继承的 0 行/.test(w[0].text), w[0].text.slice(0, 64));
chk("★ N363 负向（不许再犯 N362 第一版的错）：**同日继承**（carried 很大但 nulls=0）⇒ **一条都不出** —— 值仍有效，不是陈旧",
  F(ST({ carried: 929, nulls: 0 })).length === 0 && F(ST({ carried: 929, nulls: 1 })).length === 0, "carried 不触发");
chk("★ N362 负向（不许扰既有项数）：缺口小（1.4%）/ 读不出来 / 日期缺 / count=0 ⇒ 都不出项",
  F(ST({ nulls: 13 })).length + F(null).length + F({ error: "boom" }).length + F(ST({ date: null })).length + F(ST({ count: 0, nulls: 1 })).length === 0, "五态都为空");

console.log("\n2. ★ N362：休市日的快照不算「最近一个交易日」");
const t = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-flow-")), h = path.join(t, "history");
fs.mkdirSync(h);
const day = (d, o) => fs.writeFileSync(path.join(h, d + ".json"), JSON.stringify(Object.assign({ date: d.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") }, o)));
day("20261001", { nonTrade: true, count: 941, carriedFlow: 928, stocks: { "600000": { mainFlow: 1 } } });
day("20260930", { count: 929, carriedFlow: 929, stocks: { "600000": { mainFlow: 5 }, "600001": { mainFlow: null } } });
const s = BCLK.flowState(t);
chk("★ N362：越过 `nonTrade` 那一份取到最近一个交易日，并数出**真缺口**（1 行 mainFlow 为空）+ 同日继承行数",
  s.date === "2026-09-30" && s.count === 2 && s.nulls === 1 && s.carried === 929, JSON.stringify(s));

console.log("\n3. ★ N363：`flowStreak` 的日级旗标 —— 只跳休市日，不再拿 `partial` 当逐只否决");
const mk = (date, partial, nonTrade, flows) => ({ date: date, partial: partial, nonTrade: nonTrade, byCode: Object.fromEntries(Object.keys(flows).map(c => [c, { mainFlow: flows[c] }])) });
const H = [mk("20260928", true, false, { 600000: 1e8 }), mk("20260929", true, false, { 600000: 2e8 }), mk("20260930", true, false, { 600000: 3e8 })];
chk("★ N363：三天都带 `partial`（那只是「覆盖不足」的日级旗标）但都是**交易日** ⇒ 连续 3 日必须算出来（旧实现整天跳过 ⇒ days=0）",
  SIG.flowStreak(H, "600000", 0).days === 3 && SIG.flowStreak(H, "600000", 0).amount === 6e8, JSON.stringify(SIG.flowStreak(H, "600000", 0)));
const H2 = H.concat([mk("20261001", true, true, { 600000: 3e8 })]);
chk("★ N363：**休市快照**必须跳过（它的值是同一交易日更早那份 ⇒ 不跳会把同一天数两遍）",
  SIG.flowStreak(H2, "600000", 0).days === 3, JSON.stringify(SIG.flowStreak(H2, "600000", 0)));
const H3 = [mk("20260928", false, false, { 600000: 1e8 }), mk("20260929", false, false, { 600000: null }), mk("20260930", false, false, { 600000: 3e8 })];
chk("★ N363：中间那天**有行但 mainFlow 为空** ⇒ 序列到此为止（「不跨缺口硬拼」这条不许被改掉）",
  SIG.flowStreak(H3, "600000", 0).days === 1, JSON.stringify(SIG.flowStreak(H3, "600000", 0)));
chk("★ N363：这只票当天**不在池里**（如新上市）⇒ 跳过该日继续往前找（不是「断」，也不是「补 0」）",
  SIG.flowStreak([mk("20260928", false, false, { 600000: 1e8 }), mk("20260929", false, false, {}), mk("20260930", false, false, { 600000: 3e8 })], "600000", 0).days === 2, "缺行 ⇒ 跳过");

console.log("\n5. ★ N365：`nonTrade` 必须走完**两条路**（导出器 → 包 → 浏览器映射），否则两端不同解");
const expSrc = fs.readFileSync(path.join(ROOT, "src", "server", "history_export.js"), "utf8");
chk("★ N365 静态：导出器把 `nonTrade` 写进 `history_recent.js` 的每一天（浏览器那侧的索引就是拿这个包建的）",
  /partial:\$\{d\.partial\},nonTrade:\$\{d\.nonTrade === true\}/.test(expSrc), "导出器已带 nonTrade");
const svSrc = fs.readFileSync(path.join(ROOT, "public", "js", "signals_view.js"), "utf8");
chk("★ N365 静态：浏览器把包转成索引时**原样搬** `nonTrade`（少了它，浏览器会把休市日当交易日数进去）",
  /partial: d\.partial === true, nonTrade: d\.nonTrade === true/.test(svSrc), "映射已带 nonTrade");
const packPath = path.join(ROOT, "data", "history_recent.js");
if (!fs.existsSync(packPath)) { chk("★ N365：包已生成（数据不在 ⇒ 判不了）", true, "data/history_recent.js 不在 ⇒ 不比较"); }
else {
  const pack = require(packPath).HISTORY_RECENT || [];
  const idxA = (require(path.join(ROOT, "src", "core", "history_index.js")).loadIndex(path.join(ROOT, "data")) || []);
  const byDate = {}; idxA.forEach(d => { byDate[d.date] = d.nonTrade === true; });
  const bad = pack.filter(d => (d.nonTrade === true) !== !!byDate[d.date] && byDate[d.date] !== undefined);
  /* ★ 2026-11-10：反空转判据从「包内休市 >0」改成「与存档**有重叠日**」——包只带最近 20 个交易日，
   *   存档里那 3 天休市快照（0925/0929/1011）早已滑出窗口 ⇒ 「包 20 天 / 休市 0 / 不一致 0」被判红（前提不成立）。
   *   收紧方向不变：重叠日 >0，且重叠日上的 nonTrade 逐日一致（若窗口里真有存档休市日，`bad` 会保证包里也标它）。*/
  const overlap = pack.filter(d => byDate[d.date] !== undefined).length;
  chk("★ N365：包与**存档**逐日对拍 `nonTrade` 一致（同一份事实、两条路各拿一份；重叠日必须非空）",
    pack.length > 0 && idxA.length > 0 && overlap > 0 && bad.length === 0,
    "包 " + pack.length + " 天（重叠 " + overlap + " · 休市 " + pack.filter(d => d.nonTrade === true).length + " 天）· 存档 " + idxA.length + " 天（休市 " + idxA.filter(d => d.nonTrade === true).length + "）· 不一致 " + bad.length);
}
console.log("\n4. ★ N362：它要真的进得了 `/api/health`");
const out = { level: "ok", headline: "数据健康：正常（快照 941 只 · 覆盖 100%）", items: [{ level: "ok", text: "日线缓存" }], flowState: ST({ nulls: 300 }) };
BCLK.applyTo(out);
chk("★ N362：`applyTo` 把它并进健康面（level 抬 warn、headline 换成它）—— 与侧别推送那条同款",
  out.items.length === 2 && out.level === "warn" && /资金流缺/.test(out.headline), out.headline.slice(0, 56));
const sv = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
chk("★ N362 静态：服务端在 `applyTo` 之前填 `out.flowState`（没填 = 这项永远不出、静默失效）",
  /out\.flowState = require\("\.\/src\/core\/badge_clock\.js"\)\.flowState\(DATA\)/.test(sv) && sv.indexOf("out.flowState =") < sv.indexOf(".applyTo(out)"), "接线顺序正确");
{
  const BN = require(path.join(ROOT, "tools", "board_nextday.js")).selftest();
  chk("★ 5. board_nextday（tools/board_nextday.js）固定向量自证：含「待样本不印百分号」负向", BN.ok && BN.n >= 10, BN.fails.join("；") || BN.n + " 项");
}
console.log("\n6. ★ 2026-12-01：数据源凭据 / 付费额度进健康面（upstream_status；只回布尔与计数，永不回值）");
const US = require(path.join(ROOT, "src", "server", "upstream_status.js")), fl = US.itemsOf({ ftshare: false, ashare: false }, null), both = US.itemsOf({ ftshare: true, ashare: true }, { day: "20261201", used: 12 });
chk("★ 缺 FTShare ⇒ warn（说清后果与补法）；缺付费 ⇒ info；两把都在 ⇒ 一条 ok 且带今日用量",
  fl.length === 2 && fl[0].level === "warn" && /15 分钟/.test(fl[0].text) && fl[1].level === "info" && both.length === 1 && both[0].level === "ok" && /12 次/.test(both[0].text), fl.map(x => x.level).join(","));
chk("★ 只回布尔：只有 ftshare/ashare 两个键、值是 boolean，且任何形式都不回传 key 的值", JSON.stringify(Object.keys(US.envOf({ FTSHARE_API_KEY: "secret-value" }))) === '["ftshare","ashare"]' && US.envOf({ FTSHARE_API_KEY: "secret-value" }).ftshare === true && !/secret-value/.test(JSON.stringify(US.envOf({ FTSHARE_API_KEY: "secret-value" }))), "无泄漏");
fs.rmSync(t, { recursive: true, force: true });
console.log("\n" + "=".repeat(56));
console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
