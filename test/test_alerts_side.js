/* =============================================================================
 * test_alerts_side.js — 「侧别信号」告警（★ N343）的对外契约
 *
 * 守三件事：
 *   ① **采集**（`alerts_side.collect`）：读 `<数据根>/side_recent.json` 的最新一行 → 每个有内容的通道
 *      一条汇总（名称+代码、超出 top 写「等共 N 只」）；空产物/关闭开关/当天推过 各有**明确 reason**。
 *   ② **不重复推**：以告警日志里的 `code`（= 交易日）为准 —— 留痕一行代表一个交易日，休市日会评估上百次。
 *   ③ **标题不说错话**：机会类不许再挂 `📉 看板告警`（用户会当成风险）⇒ 三档 📈/📉/🔔。
 *
 * ⚠ 全部用**临时目录 + 合成留痕**，不读真实数据、**不发任何东西**（collect/webhookBody 都是纯函数）
 *   ⇒ 三态（本机 / 未生成 / 部署）项数恒定，不靠 skipCheck 遮。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.resolve(__dirname, "..");
const Side = require(path.join(ROOT, "src", "server", "alerts_side.js"));
const AS = require(path.join(ROOT, "src", "server", "alerts_server.js"));
const SR = require(path.join(ROOT, "src", "core", "side_recent.js"));

let pass = 0, fail = 0;
const failures = [];
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label + (extra ? " ｜ " + extra : "")); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
const section = t => console.log("\n" + t);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-side-"));
const out = (date, turn, right, select) => ({ asOf: date,
  turns: turn.map(c => ({ code: c, name: "T" + c })), rightSide: right.map(c => ({ code: c, name: "R" + c })),
  rightSelect: select.map(c => ({ code: c, name: "S" + c })), counts: { turn: turn.length } });
const withEnv = (k, v, fn) => { const old = process.env[k]; process.env[k] = v; try { return fn(); } finally { if (old === undefined) delete process.env[k]; else process.env[k] = old; } };

section("1. 采集：产物 → 每个通道一条汇总（名称+代码），开关与空产物都有明确 reason");
(function () {
  const empty = Side.collect({ items: [] }, { dir: tmp });
  chk("★ N343：产物还没有 ⇒ 明确说「还没有留痕」（不是静默空、也不是报错）",
    empty.items.length === 0 && /还没有留痕/.test(empty.skipped || ""), empty.skipped);
  SR.update(tmp, out("2026-09-30", ["603906", "000568", "600438"], ["603328"], ["002708"]));
  const r = Side.collect({ items: [] }, { dir: tmp });
  chk("★ N343：三个通道各一条（⭐精选 / 🚀强势回踩 / 🎯低位转折），`code` = **交易日**（当天推过的判据就是它）",
    r.items.length === 3 && r.items.every(x => x.code === "2026-09-30" && x.level === "up") &&
    r.items.map(x => x.rule).join(",") === "sideSelect,sideRight,sideTurn",
    r.items.map(x => x.rule + "=" + x.name).join(" · "));
  chk("★ N343：名称与代码都进消息（用户要能直接照着看），且**门槛最高的一条排最前**",
    /S002708/.test(r.items[0].msg) && /\(002708\)/.test(r.items[0].msg) && /精选/.test(r.items[0].name),
    "首条：" + r.items[0].name + "：" + r.items[0].msg);
  const many = [], codes = [];
  for (let i = 0; i < 12; i++) codes.push("60000" + i);
  /* ⚠ 必须写成**更晚**的交易日：`collect` 取的是 `days` 里**最后一个**（= 最新那个交易日），
   *   写个更早的日期只会改到历史行、测试却仍读到 09-30 那行（第一版就踩了）。 */
  SR.update(tmp, out("2026-10-01", codes, [], []));
  const r2 = withEnv("ALERT_SIDE_TOP", "8", () => Side.collect({ items: [] }, { dir: tmp }));
  chk("★ N343：`ALERT_SIDE_TOP=8` 时只列 8 只 + 「等共 12 只」（把上百只压成一条可读通知，**绝不逐只推**）",
    r2.items.length === 1 && (r2.items[0].msg.match(/、/g) || []).length === 7 && /等共 12 只/.test(r2.items[0].msg),
    r2.items[0].name + "：" + r2.items[0].msg.slice(-24));
  const off = withEnv("ALERT_SIDE", "0", () => Side.collect({ items: [] }, { dir: tmp }));
  chk("★ N343：`ALERT_SIDE=0` ⇒ 关闭且说明开关名（默认开是用户 2026-10-01 拍板的，但必须留得住关掉的路）",
    off.items.length === 0 && /ALERT_SIDE=0/.test(off.skipped || ""), off.skipped);
})();

section("1b. ★ N344：推送带**预挂限价**（「挂X.XX」）—— 从「这几只亮过」变成「挂多少」");
(function () {
  const px = (d, turnPx, rightPx) => ({ asOf: d,
    turns: turnPx.map(x => ({ code: x.c, name: "T" + x.c, limitHint: x.p })),
    rightSide: rightPx.map(x => ({ code: x.c, name: "R" + x.c, limitHint: x.p })),
    rightSelect: [], counts: { turn: turnPx.length } });
  /* 01-01 比 2026-* 晚？不 —— 用 2027 保证它是"最新那一行" */
  SR.update(tmp, px("2027-01-04", [{ c: "603906", p: 19.04 }, { c: "000568", p: null }], [{ c: "603328", p: 13.95 }]));
  const r = Side.collect({ items: [] }, { dir: tmp });
  const turn = r.items.filter(x => x.rule === "sideTurn")[0] || {};
  const right = r.items.filter(x => x.rule === "sideRight")[0] || {};
  chk("★ N344：价格进消息（`挂19.04`），且**锚点写明**（🎯 锚今收；⭐/🚀 同出自右侧通道 ⇒ 锚 MA10）—— 用户照抄就能挂单",
    /挂19\.04/.test(turn.msg || "") && /（锚今收）/.test(turn.msg || "") && /挂13\.95/.test(right.msg || "") && /（锚 MA10）/.test(right.msg || ""),
    turn.msg);
  chk("★ N344：规则当日**不给预挂价**（涨停附近，`limitHint=null`）⇒ 写「不给价」，**不拿现价凑**",
    /000568\) 不给价/.test(turn.msg || ""), turn.msg);
  /* ★ N353：锚点是**规则的性质**，不是名字猜出来的 —— ⭐精选（`select`）与 🚀强势回踩（`right`）同出自
   *   右侧通道（`side_recent.update` 里 `select: pick(out.rightSelect)`、`right: pick(out.rightSide)`），
   *   预挂限价都是 **MA10**；只有 🎯低位转折（`turn`）来自左侧、锚**今收**。
   *   改前实测（真数据 2026-09-30）：光洋股份 挂 17.02 是 MA10（今收 17.43）、依顿电子 挂 13.95 是 MA10
   *   （今收 13.83），而消息里两条通道都写着「锚今收」⇒ **同一只票同价、锚点两种说法**。 */
  SR.update(tmp, { asOf: "2027-01-06", turns: [{ code: "600641", name: "先导基电", limitHint: 12.34 }],
    rightSide: [{ code: "002708", name: "光洋股份", limitHint: 17.02 }],
    rightSelect: [{ code: "002708", name: "光洋股份", limitHint: 17.02 }], counts: { turn: 1 } });
  const sel = Side.collect({ items: [] }, { dir: tmp }).items;
  const m = r2 => (sel.filter(x => x.rule === r2)[0] || {}).msg || "";
  chk("★ N353：⭐精选 的锚点必须写 **MA10**（它与 🚀 同源、预挂价都是 MA10）—— 而不是按「名字里有没有 right」推成「锚今收」",
    /（锚 MA10）/.test(m("sideSelect")) && !/（锚今收）/.test(m("sideSelect")), "⭐：" + m("sideSelect"));
  chk("★ N353：同一只票出现在 ⭐ 与 🚀 两条通道时，**锚点必须一致**（改前两条同价却一个写今收、一个写 MA10，照抄的人会看错这一单有多激进）",
    /（锚 MA10）/.test(m("sideRight")) && m("sideSelect").replace(/^[^：]*：/, "") === m("sideRight").replace(/^[^：]*：/, ""),
    "⭐=" + m("sideSelect") + " ｜ 🚀=" + m("sideRight"));
  /* 老留痕行（N343 格式，只有 c/n）⇒ 一个价都不许编：既不写"挂"，也不写"不给价" */
  fs.writeFileSync(path.join(tmp, SR.FILE), JSON.stringify({ gen: "x", keep: SR.KEEP,
    days: [{ date: "2027-01-05", turn: [{ c: "600000", n: "老格式" }], right: [], select: [] }] }));
  const old = Side.collect({ items: [] }, { dir: tmp });
  chk("★ N344 负向（守卫不许空转）：老格式（没有 `p` 字段）⇒ 只报名字，**绝不**输出「挂」或「不给价」",
    old.items.length === 1 && /老格式/.test(old.items[0].msg) && !/挂/.test(old.items[0].msg) && !/不给价/.test(old.items[0].msg),
    old.items[0].msg);
})();

section("1c. ★ N368：**点名「你的池子里」的那些** —— 哪怕它排在 `ALERT_SIDE_TOP` 之外（用户收得到才算数）");
(function () {
  /* 自带一个数据根：不碰 §1b/§2 共用的那个（`collect` 只读**最新一行**，多写一行会把 §2 读到的行换掉）。 */
  const d368 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-side368-"));
  const codes = [];
  for (let i = 0; i < 15; i++) codes.push("6001" + (100 + i));   /* 6001100 … 6001114 */
  const MINE = "6001111";   /* 涨幅降序第 12 名 ⇒ 现口径**列不到它**（只列前 8） */
  const IN8 = "6001102";    /* 第 3 名 ⇒ 上面那串里已经列出来了，★ 那一句**不该**再念一遍 */
  SR.update(d368, { asOf: "2026-10-02", turns: codes.map((c, i) => ({ code: c, name: "T" + c, limitHint: 10 + i })),
    rightSide: [], rightSelect: [] });
  const args = { dir: d368 };
  const plain = withEnv("ALERT_SIDE_TOP", "8", () => Side.collect({ items: [] }, args));
  const mineRow = withEnv("ALERT_SIDE_TOP", "8", () => Side.collect({ items: [] }, { dir: d368, mine: { [MINE]: 1, 999999: 1, [IN8]: 1 } }));
  const other = withEnv("ALERT_SIDE_TOP", "8", () => Side.collect({ items: [] }, { dir: d368, mine: { "999999": 1 } }));
  const p0 = plain.items[0].msg, m0 = mineRow.items[0].msg, head = m0.split("★")[0], tail = m0.split("★")[1] || "";
  chk("★ N368：**被 `top` 截掉**的池内票也要被点到名（15 只只列前 8，第 12 名的票在 ★ 那一句里出现，且挂价一起给）",
    plain.items.length === 1 && !plain.items[0].msg.includes(MINE) &&
    tail.indexOf("你的池子里还有：T" + MINE + "(" + MINE + ") 挂21.00") >= 0,
    "★ 句：" + tail);
  chk("★ N368：**已经列出来的**池内票不重复念（否则池子一大就是把整条消息抄两遍）—— 它在正文里、不在 ★ 句里",
    head.indexOf(IN8) >= 0 && tail.indexOf(IN8) < 0,
    "正文含" + IN8 + "=" + (head.indexOf(IN8) >= 0) + " · ★ 句含" + IN8 + "=" + (tail.indexOf(IN8) >= 0));
  chk("★ N368：整串「等共 15 只」排在 ★ **之前**（否则读起来像「你的池子里还有 15 只」—— 口径会看错）",
    m0.indexOf("等共 15 只") >= 0 && m0.indexOf("等共 15 只") < m0.indexOf("★你的池子里还有"),
    "位次 等共=" + m0.indexOf("等共 15 只") + " · ★=" + m0.indexOf("★你的池子里还有"));
  chk("★ N368 负向（守卫不许空转）：没给池子 / 池子里全是**没亮**的票 ⇒ 一个字符串都不加（老消息逐字节不变）",
    !/★/.test(p0) && !/★/.test(other.items[0].msg) && other.items[0].msg === p0,
    "无池子有★=" + /★/.test(p0) + " · 无交集有★=" + /★/.test(other.items[0].msg));
  chk("★ N368：池子规模与**被截掉的命中数**进 `meta`（台账/健康面能核对「这一句到底按多大的池子算的」）",
    mineRow.meta.mine === 3 && mineRow.meta.mineHits === 1 && plain.meta.mineHits === 0,
    "meta.mine=" + mineRow.meta.mine + " · mineHits=" + mineRow.meta.mineHits + " · 无池子 mineHits=" + plain.meta.mineHits);
  /* 接线：池子必须由 `alerts_server`（合并**所有账号** watch 的唯一实现）喂进来 —— 少了这一喂，
   *   这一段就是死代码（"写了但没人用"正是本仓反复踩的那个形状）。
   * ★ 2026-10-02：合并口径（自选 ∪ 持仓 = `mine`）随上下文拆分搬到了 `alerts_context.js` ——
   *   判据跟着实现走：**喂的位置**（`Side.collect(… mine: mine)`）仍在 `alerts_server`，
   *   **算的位置**在新模块（原来只读 `alerts_server` ⇒ 拆分后会假红）。 */
  const srvSrc = fs.readFileSync(path.join(ROOT, "src", "server", "alerts_server.js"), "utf8");
  const ctxSrc = fs.readFileSync(path.join(ROOT, "src", "server", "alerts_context.js"), "utf8");
  chk("★ N368：`alerts_server` 真把池子喂进 `Side.collect(… mine: mine)`，且池子 = **自选 ∪ 持仓**、与 `cfg.scope` 无关",
    /Side\.collect\(store, \{ dir: DIR, mine: mine \}\)/.test(srvSrc) &&
    /Object\.keys\(watchCodes\)\.forEach\(c => \{ if \(c\) mine\[c\] = 1; \}\)/.test(ctxSrc) &&
    /positions\.forEach\(p => \{ if \(p && p\.code\) mine\[p\.code\] = 1; \}\)/.test(ctxSrc) &&
    /mine: mine/.test(ctxSrc),
    "喂在 alerts_server（转 `ctx.mine`）、算在 alerts_context（自选 ∪ 持仓）");
})();

section("1e. ★ N370：每条汇总要说清「这一串挂价对**哪一个开盘**有效」（数据日 ≠ 有效期，长假里能差 8 天）");
(function () {
  const d370 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-side370-"));
  const at = date => { SR.update(d370, { asOf: date, turns: [{ code: "600641", name: "先导基电", limitHint: 31.9 }], rightSide: [], rightSelect: [] });
    return Side.collect({ items: [] }, { dir: d370 }); };
  const pre = at("2026-09-30");   /* 节前最后一个交易日 ⇒ 下一个开盘是 10-08 */
  const back = at("2026-10-08");  /* 节后首个交易日 ⇒ 下一个开盘是 10-09 */
  const unknowable = at("2027-01-04");   /* 未公告的年份 ⇒ `nextOpen` 判不了 ⇒ 不许编日期 */
  chk("★ N370：数据日 09-30 那一条必须写「对 **2026-10-08** 开盘有效」—— 长假里数据日与有效期差 8 天，只给数据日会被当成过期信息（这正是「我没买到」的一种形态）",
    /⏰ 对 2026-10-08 开盘有效/.test(pre.items[0].msg) && pre.meta.validDay === "2026-10-08",
    pre.items[0].msg.slice(-26));
  chk("★ N370：节后首个交易日（10-08）⇒「对 2026-10-09 开盘有效」（算出来的那一天，不是含糊的「次日」）",
    /⏰ 对 2026-10-09 开盘有效/.test(back.items[0].msg) && back.meta.validDay === "2026-10-09",
    back.items[0].msg.slice(-26));
  chk("★ N370 负向（懂得装懂就红）：未公告的年份（2027-01-04）`nextOpen` 判不了 ⇒ **一个日期都不许写**（消息里不许出现 ⏰）",
    !/⏰/.test(unknowable.items[0].msg) && unknowable.meta.validDay === null,
    "validDay=" + unknowable.meta.validDay + " · 消息尾：" + unknowable.items[0].msg.slice(-20));
})();

section("2. 不重复推：以告警日志的 `code`（交易日）为准");
(function () {
  const days = SR.read(tmp).days;
  const row = days[days.length - 1];
  const seen = Side.collect({ items: [{ code: row.date, rule: "sideTurn", level: "up" }] }, { dir: tmp });
  chk("★ N343：日志里已有该交易日 ⇒ 跳过（**不靠 30 分钟去重窗口**：留痕一行代表一个交易日，休市日一天里评估上百次）",
    seen.items.length === 0 && /已经推过/.test(seen.skipped || "") && (seen.meta || {}).date === row.date,
    seen.skipped + " · 最新行 " + row.date);
  const other = Side.collect({ items: [{ code: "2020-01-01", rule: "chgUp", level: "down" }] }, { dir: tmp });
  chk("★ N343 负向（守卫不许空转）：日志里只有**别的**日期/别的规则 ⇒ 照样推（别把「有日志」当成「推过了」）",
    other.items.length > 0, "条数 " + other.items.length + " · date=" + (other.meta || {}).date);
  const stamped = AS.stampItems(Side.collect({ items: [] }, { dir: tmp }).items, Side.LABEL);
  chk("★ N343：过 `stampItems` 后 ts 与 label 都在（缺 ts 会让去重得到 NaN ⇒ 那条记录**永远进不了去重记忆**）",
    stamped.length > 0 && stamped.every(x => x.ts && x.label && x.label === Side.LABEL[x.rule]),
    stamped.map(x => x.rule + "→" + x.label).join(","));
})();

section("3. 标题不说错话：机会类不许挂 📉；三档 📈/📉/🔔");
(function () {
  const up = [{ code: "x", name: "🎯低位转折 3 只", rule: "sideTurn", level: "up", label: "低位转折", msg: "A(1)" }];
  const dn = [{ code: "y", name: "某票", rule: "stop", level: "down", label: "跌破止损", msg: "跌 5%" }];
  const mix = up.concat(dn);
  const t = a => JSON.parse(AS.webhookBody(a)).title;
  chk("★ N343：全是机会 ⇒ `📈 看板机会 N 条`（此前恒为 `📉 看板告警` —— 用户看到「告警」会当成风险，而它其实是买点）",
    /^📈 看板机会 1 条/.test(t(up)), t(up));
  chk("★ N343：全是风险 ⇒ 仍 `📉 看板告警 N 条`（不许把风险类改成别的词）", /^📉 看板告警 1 条/.test(t(dn)), t(dn));
  chk("★ N343：混合 ⇒ `🔔 看板提醒 N 条`（既不是机会也不是告警）", /^🔔 看板提醒 2 条/.test(t(mix)), t(mix));
  chk("★ N343：`AS.levelIcon` 是同一份判定（标题与 Web Push 标题不许各判一套）",
    AS.levelIcon(up) === "📈" && AS.levelIcon(dn) === "📉" && AS.levelIcon(mix) === "🔔" && AS.levelIcon([]) === "🔔", "四态一致");
})();

section("4. 接线：主流程真的采了它、CLI 有验收入口、webhook 不回显地址");
(function () {
  const src = fs.readFileSync(path.join(ROOT, "src", "server", "alerts_server.js"), "utf8");
  chk("★ N343 静态：`run()` 真的把侧别信号并进 picked，并报出 `sideEvaluated` / `side` / `sideSkipped`",
    /Side\.collect\(store, \{ dir: DIR, mine: mine \}\)/.test(src) && /sideEvaluated: sdItems\.length/.test(src) && /sideSkipped: sd\.skipped/.test(src),
    "采集 + 三个输出字段都在");
  chk("★ N343 静态：侧别走**独立通道**（不受 `ALERT_MIN_LEVEL` 影响）—— 与连榜告警同一套做法，注释里写明理由",
    /不受 ALERT_MIN_LEVEL 约束/.test(src) && /机会类/.test(src), "独立通道注释在");
  chk("★ N343 静态：`--test-webhook` 在 CLI 闸门的已知标志里（订阅数为 0 时它是唯一能验收的通道）",
    /"--test-webhook"/.test(src) && /HAS\("--test-webhook"\)/.test(src), "标志 + 分支都在");
  /* ★ N343：投递那一半已拆到 `alerts_delivery.js`（alerts_server 是长度棘轮热点）——
   * 判据跟着实现走：兜底读文件在**新模块**里，`alerts_server` 只做转发。 */
  const dlv = fs.readFileSync(path.join(ROOT, "src", "server", "alerts_delivery.js"), "utf8");
  chk("★ N343 静态：webhook 地址支持 `<数据根>/.alert_webhook` 兜底（密钥不进版本库；该文件被 .gitignore 的 data/* 忽略）—— 实现在 `alerts_delivery.js`，`alerts_server` 只转发",
    /function hookUrl\(dir\)/.test(dlv) && /\.alert_webhook/.test(dlv) && /path\.join\(dir \|\| DATA, "\.alert_webhook"\)/.test(dlv) &&
    /const Delivery = require\("\.\/alerts_delivery\.js"\)/.test(src) && /function hookUrl\(\) \{ return Delivery\.hookUrl\(DIR\); \}/.test(src),
    "兜底在新模块 + alerts_server 转发");
  chk("★ N343：配置面**只报「配了没有」**，绝不回显地址（它是密钥）——`webhookCfg` 取 configured/missing",
    /webhookCfg: hookUrl\(\) \? "configured" : "missing"/.test(src) && !/console\.log\([^)]*hookUrl\(\)/.test(src),
    "不回显地址");
})();

/* ── §4b ★ N366：链的**步序**不变量 —— 「当天的留痕先生成，再推送」──────────────
 * 为什么值得一条常驻断言：推送读的是 `side_recent.json` 的**最后一行**（它心里想的「最新的一天」），
 *   而这个「最新」只有在**写留痕那一步跑在告警步骤之前**时才等于「今天」：
 *   · 若告警排在写留痕之前 ⇒ 它读到的是**上一个交易日**那一行；那一行通常已经推过（采集端按 `code`
 *     判「这一天推过没有」）⇒ **当天这一批一条都发不出去**，而面板照样报「已推 N 条」（推的是昨天那批）。
 *     这正是用户那句「我都没有买到」的静默形态。
 *   · 步序靠「顺序即依赖顺序」这条人为约定维持，此前**没有任何判据**盯着它 —— 有人调换两步就是静默故障。
 * 判据按**产物**定位（不是按步骤名）：写 `side_recent.json` 的那一步 < 写 `alerts_log.json` 的那一步。
 *   步骤改名判据仍成立；产物声明被删 ⇒ 找不到 ⇒ 判失败（宁可红，也不要静默放行）。 */
{
  const CC = require(path.join(ROOT, "src", "server", "close_chain.js"));
  const stepOf = (steps, file) => steps.filter(s => (s.products || []).indexOf(file) >= 0)[0] || null;
  const orderOk = steps => {
    const a = stepOf(steps, "side_recent.json"), b = stepOf(steps, "alerts_log.json");
    return !!(a && b && steps.indexOf(a) < steps.indexOf(b));
  };
  const a = stepOf(CC.STEPS, "side_recent.json"), b = stepOf(CC.STEPS, "alerts_log.json");
  section("4b. ★ N366：链的步序不变量 —— 当天的留痕必须**先生成、再推送**（推送只读最新那一行）");
  chk("★ N366：写 `side_recent.json` 的那一步排在写 `alerts_log.json` 的那一步之前（否则推送读到的是上一天的名单：采集端会把它当「已推过」跳掉 ⇒ 当天信号一条都收不到）",
    orderOk(CC.STEPS), "写留痕=" + (a ? a.key : "**找不到**") + "（第 " + (a ? CC.STEPS.indexOf(a) + 1 : "—") + " 步）· 告警=" +
    (b ? b.key : "**找不到**") + "（第 " + (b ? CC.STEPS.indexOf(b) + 1 : "—") + " 步）");
  const swapped = CC.STEPS.slice(), ia = swapped.indexOf(a), ib = swapped.indexOf(b);
  if (ia >= 0 && ib >= 0) { swapped[ia] = b; swapped[ib] = a; }
  chk("★ N366 负向（守卫不许空转）：把这两步**调换**必须判不过；任一步找不到（产物声明被删/改名）也必须判不过",
    !orderOk(swapped) && !orderOk(CC.STEPS.filter(s => s !== a)) && !orderOk(CC.STEPS.filter(s => s !== b)),
    "调换后=" + orderOk(swapped) + " · 缺留痕步=" + orderOk(CC.STEPS.filter(s => s !== a)) +
    " · 缺告警步=" + orderOk(CC.STEPS.filter(s => s !== b)));
  /* ★ 2026-11-14：`events/sectors/cyq` 现在**并发**跑（`par:"fetch"`）⇒ 依赖顺序只能靠这条判据守：
   *   并发组必须正好是这三步（连续），且 DAG 关键边不许被顺序调整打乱（否则 picks 会读到昨天的筹码）。 */
  const at = k => CC.KEYS.indexOf(k), dagOk = ["bars<index", "index<picks", "bars<cyq", "cyq<picks", "bars<history", "history<picks", "sectors<sentiment", "events<picks"].every(x => at(x.split("<")[0]) >= 0 && at(x.split("<")[0]) < at(x.split("<")[1]));
  chk("★ 并发组只含 events/sectors/cyq（连续同 par）、且 DAG 关键边未被打乱", dagOk && (function () { const g = require(path.join(ROOT, "src", "server", "chain_parallel.js")).plan(CC.STEPS).map(x => x.map(y => y.st.key)); return JSON.stringify(g.filter(x => x.length > 1)) === '[["events","sectors","cyq"]]'; })(), JSON.stringify(CC.STEPS.filter(s => s.par).map(s => s.key)));
}

/* ── §4c ★ N369：**「这一天到底会不会自动跑一次」** —— 推送的最后一道前置条件 ────────
 * 到这里为止，链的每一环都有判据了（留痕会写、投推送得出去、步序对、消息点名对），
 * 但**长假后第一个交易日谁把链叫起来**这件事只在「注入的判据」上测过：`test_badge_clock` 的 N325
 * 用的是 `() => false`/`() => true` 两种对照，而生产那行注入的是 `dayStateOf(...).state ∉ {holiday, weekend}`
 * —— 「这一行注入 × `dueSnapshot`」在节后首个交易日是什么结论，此前**没人验过**。
 * 实测（本轮探针跑的就是生产那两个注入器）：10-02…10-07 全**不跑**；**10-08 15:07 →
 * `{"kind":"post-close","day":"2026-10-8"}`**；同一分钟把判据反相 ⇒ 不跑（证明是休市判据起的作用，不是钟点）。 */
{
  const TD = require(path.join(ROOT, "src", "shared", "trading_days.js"));
  const SCH = require(path.join(ROOT, "src", "server", "snapshot_schedule.js"));
  const SC = require(path.join(ROOT, "src", "server", "snapshot_core.js"));
  const TDATA = require(path.join(ROOT, "data_root.js")).DATA;
  const prodClosed = d => ["holiday", "weekend"].indexOf(TD.dayStateOf(d, TDATA).state) >= 0;
  const dueAt = (s, closed) => SCH.dueSnapshot(new Date(s + "+08:00"), { inWindow: SC.inTradingWindow, closedDay: closed || prodClosed, lastPostCloseDay: null });
  const srvSrc = fs.readFileSync(path.join(ROOT, "src", "server", "snapshot_core.js"), "utf8");
  section("4c. ★ N369：长假后第一个交易日**会自动补跑一次**（否则那天一条推送都不会有）");
  chk("★ N369 接线：`snapshot_core` 注入的 `closedDay` 就是 `dayStateOf(...).state ∈ {holiday, weekend}`（这一段是可注入的缝 —— 缝上没接东西时，注入式测试照样全绿）",
    /closedDay: \(d\) => \["holiday", "weekend"\]\.indexOf\(TD\.dayStateOf\(d, DIR\)\.state\) >= 0/.test(srvSrc),
    "生产注入行在 snapshot_core 里");
  chk("★ N369：国庆 10-02…10-07 的 15:07 **都不跑**（休市日不许补），而 **10-08（节后首个交易日）15:07 ⇒ post-close** —— 那天 09:30 照旧 in-session",
    ["2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07"].every(d => dueAt(d + "T15:07:00") === null) &&
    JSON.stringify(dueAt("2026-10-08T15:07:00")) === '{"kind":"post-close","day":"2026-10-8"}' &&
    JSON.stringify(dueAt("2026-10-08T09:30:00")) === '{"kind":"in-session"}',
    "10-08 15:07 → " + JSON.stringify(dueAt("2026-10-08T15:07:00")) + " · 09:30 → " + JSON.stringify(dueAt("2026-10-08T09:30:00")));
  chk("★ N369 负向（守卫不许空转）：判据反相（把交易日当闭市）⇒ 10-08 不跑；15:04 仍是 `in-session`（还在时段内，走盘中那条路）；**16:05 之后不再补** —— 收盘窗口与休市判据各自都有作用",
    dueAt("2026-10-08T15:07:00", () => true) === null &&
    JSON.stringify(dueAt("2026-10-08T15:04:00")) === '{"kind":"in-session"}' && dueAt("2026-10-08T16:05:00") === null,
    "反相=" + JSON.stringify(dueAt("2026-10-08T15:07:00", () => true)) + " · 15:04=" + JSON.stringify(dueAt("2026-10-08T15:04:00")) + " · 16:05=" + JSON.stringify(dueAt("2026-10-08T16:05:00")));
  chk("★ N369：窗口必须**远长于 tick 周期**（55 分钟 ≥ 30）—— N287 那次事故正是「5 分钟相位永远错过只有一分钟宽的窗口」",
    SCH.CLOSE_TAIL - SCH.CLOSE_MIN + 1 >= 30, "窗口 " + (SCH.CLOSE_TAIL - SCH.CLOSE_MIN + 1) + " 分钟（" + SCH.CLOSE_MIN + "→" + SCH.CLOSE_TAIL + "）");
}

/* ── §4d ★ N372：「投递结果没记」不是「已推」（读数诚实性）──────────────────────
 * 实测（2026-10-02）：生产台账里 2026-09-30 那 3 条侧别行是**旧格式行**（`msg` 还是「光洋股份(002708)」——
 *   没挂价、没锚），`wh` 键**根本不存在**，而健康面照旧报「已推 3 条，最近 10-01T11:47Z」⇒ 读的人会以为
 *   **带挂价的那一套已经发出去过了**（实际那次投递是不是成功也无从确认）。这里把它拆成两个数：
 *   `failedForPanel`（真失败）与 `unrecordedForPanel`（没记）。两者都**不是**"已推"。 */
{
  const BCLK = require(path.join(ROOT, "src", "core", "badge_clock.js"));
  const d372 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-side372-"));
  const DAY = "2026-10-08";
  SR.update(d372, { asOf: DAY, turns: [{ code: "600641", name: "先导基电", limitHint: 31.9 }], rightSide: [], rightSelect: [] });
  const row = (rule, wh) => { const o = { code: DAY, rule: rule, level: "up", label: "x", msg: "m", ts: "2026-10-08T07:10:00.000Z" }; if (wh !== undefined) o.wh = wh; return o; };
  const three = wh => [row("sideSelect", wh), row("sideRight", wh), row("sideTurn", wh)];
  const look = wh => {
    fs.writeFileSync(path.join(d372, "alerts_log.json"), JSON.stringify({ updated: "x", items: three(wh) }));
    const st = BCLK.pushState(d372, new Date("2026-10-08T18:00:00+08:00"));
    return { st: st, items: BCLK.pushItems(st, DAY) };
  };
  const okAll = look("ok"), retried = look("ok（重试 2 次）"), mis = look(undefined), fail = look("HTTP 500");
  section("4d. ★ N372：健康面不许把「投递结果没记」说成「已推」");
  chk("★ N372：`wh` 全是 `ok`（或有界重试成功）⇒ 照旧「已推 3 条」，`unrecordedForPanel=0` —— 这张旧口径不许被本轮改动弄松",
    okAll.st.sentForPanel === 3 && okAll.st.unrecordedForPanel === 0 && /已推 3 条/.test(okAll.items[0].text) &&
    retried.st.unrecordedForPanel === 0 && /已推 3 条/.test(retried.items[0].text),
    okAll.items[0].text + " ｜ 重试成功：" + retried.items[0].text);
  chk("★ N372：`wh` **键不存在**（旧格式行）⇒ **不说「已推」**，改说「3 条投递结果未记录」，且**仍不判失败**（`failedForPanel=0` —— 缺就不猜）",
    mis.st.sentForPanel === 3 && mis.st.unrecordedForPanel === 3 && mis.st.failedForPanel === 0 &&
    !/已推/.test(mis.items[0].text) && /投递结果未记录/.test(mis.items[0].text) && mis.items[0].level === "ok",
    mis.items[0].text);
  chk("★ N372 负向（守卫不许空转）：`wh=\"HTTP 500\"` ⇒ 仍是**失败**那一支（`failedForPanel=3`、warn、文案点名补推命令），不会被「未记录」那一支盖住",
    fail.st.failedForPanel === 3 && fail.st.unrecordedForPanel === 0 && fail.items[0].level === "warn" && /投递失败/.test(fail.items[0].text),
    fail.items[0].text.slice(0, 70));
}

/* ── §4e ★ N373：投递端点预检（连通性 + **绝不回显密钥**）──────────────────────
 * 「配了没有」只看 `hookUrl()` 非空、「发没发出去」只能事后读台账 —— 中间那一段
 * （域名还解析得出来吗 / 主机还连得上吗 / 证书还受信吗）此前**没有任何检查**，而它们一坏，
 * 收盘链那一步就把失败记进台账、**当天再也补不回来**（有界重试只有几秒钟）。
 * 本节的靶子是那个预检工具，**判据里有两条是安全属性**：绝不 POST、绝不回显地址。 */
section("4e. ★ N373：投递端点预检 —— 开盘前就能问「今晚这条发得出去吗」，且**绝不回显地址**");
(function () {
  const cp = require("child_process");
  const d373 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-hook373-"));
  const TOOL = path.join(ROOT, "tools", "webhook_preflight.js");
  const fl = path.join(d373, "out.txt");
  const run = (dir, extra) => {
    const fd = fs.openSync(fl, "w");
    const r = cp.spawnSync(process.execPath, [TOOL, "--dir=" + dir].concat(extra || []), {
      cwd: ROOT, stdio: ["ignore", fd, fd], timeout: 60000,
      env: Object.assign({}, process.env, { ALERT_WEBHOOK: "" }) });
    fs.closeSync(fd);
    return { code: r.status, text: fs.readFileSync(fl, "utf8") };
  };
  const empty = run(d373);
  chk("★ N373：没配置 ⇒ 退 **1** 且说清「看过哪些地方」（不是静默 0：那会让「发不出去」看起来像「体检通过」）",
    empty.code === 1 && /没有配置投递端点/.test(empty.text) && empty.text.indexOf(".alert_webhook") >= 0,
    "exit=" + empty.code + " · " + empty.text.split("\n").slice(-1)[0]);
  const KEY = "SECRETKEY-N373-abcdef";
  fs.writeFileSync(path.join(d373, ".alert_webhook"), "https://example.invalid/" + KEY + ".send");
  const fake = run(d373, ["--timeout=1500"]);
  chk("★ N373：假主机 ⇒ 退 1 并点名 **DNS 解析失败**；⚠ 输出里**一个字都不许出现密钥**（它就在 URL 的路径里）",
    fake.code === 1 && /DNS/.test(fake.text) && fake.text.indexOf(KEY) < 0 && fake.text.indexOf(".send") < 0,
    "exit=" + fake.code + " · 含密钥=" + (fake.text.indexOf(KEY) >= 0) + " · 尾行 " + fake.text.split("\n").slice(-1)[0]);
  const js = run(d373, ["--json", "--timeout=1500"]);
  let jj = null; try { jj = JSON.parse(js.text); } catch (e) { }
  chk("★ N373：`--json` 给机器面，且**只报主机不报路径**（`configured`/`host`/`dns.code` 都在，URL 本身不在）",
    !!jj && jj.configured === true && jj.host === "example.invalid" && jj.dns && jj.dns.ok === false && jj.ok === false &&
    JSON.stringify(jj).indexOf(KEY) < 0, jj ? JSON.stringify({ host: jj.host, dns: jj.dns.code, ok: jj.ok }) : "JSON 解析失败");
  const h = run(d373, ["--help"]), bad = run(d373, ["--nope"]);
  chk("★ N373：仍守 N246 的入参契约（`--help` 退 0、未知标志退 2）—— 预检工具拼错一个字母就变成「跑一件别的事」",
    h.code === 0 && bad.code === 2, "help=" + h.code + " · 未知=" + bad.code);
})();

/* ── §4f ★ N374：**事后验收**一条命令 —— 留痕/台账/投递结果/消息内容（⏰ 与 ★）逐条对 ──────
 * 靶子：`tools/side_push_accept.js`。判据的构造方式是"**用生产的采集器造一天**，再让验收工具去读它" ——
 * 这样"合格的一天长什么样"不是我在测试里手写的，而是生产实现自己产出的（手写的话两边会一起漂）。 */
section("4f. ★ N374：事后验收 `side_push_accept` —— 该有的都在、内容都对（用好日子与三种坏日子对拍）");
(function () {
  const cp = require("child_process");
  const d374 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-accept374-"));
  const DAY374 = require(path.join(ROOT, "src", "shared", "tz.js")).ymdLocal(new Date());   /* ★ 2026-10-09：**随机器今天**，见下 */
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push("6001" + (100 + i));   /* 6001100…6001111；top=8 ⇒ 尾部 4 只 */
  const POOL = [codes[0], codes[9], codes[10]];                  /* 一只在正文里、两只在尾部 */
  fs.writeFileSync(path.join(d374, "memo.json"), JSON.stringify({ accounts: { admin: { watch: { chain: POOL } } } }));
  fs.writeFileSync(path.join(d374, "positions.json"), JSON.stringify({ accounts: {} }));
  /* ★ 2026-10-09：数据日**必须随机器今天**（原先写死 `2026-10-08`）—— `pushItems` 有两条与"今天"比的判据
   *   （N352 的 `deadline && panelDate < today`、N348 的 `panelDate < barsLast`），而验收工具不传 `--now`
   *   ⇒ 取**系统时钟**。写死昨天以后，机器日期一往后走，夹具就变成"留痕停在昨天" ⇒ `face` 必红（实测就是这么红的）。
   *   ⚠ 是夹具的定时炸弹，不是工具判据错 —— 留痕真停在昨天时那条 warn **应当**报。 */
  fs.writeFileSync(path.join(d374, "leftside_watch.json"), JSON.stringify({ barLast: DAY374, asOf: DAY374, counts: {}, turns: [], pool: [], rightSide: [] }));
  SR.update(d374, { asOf: DAY374, turns: codes.map((c, i) => ({ code: c, name: "T" + c, limitHint: 10 + i })),
    rightSide: [{ code: codes[1], name: "T" + codes[1], limitHint: 20 }], rightSelect: [] });
  const mineAp = {}; POOL.forEach(c => { mineAp[c] = 1; });
  const items = withEnv("ALERT_SIDE_TOP", "8", () => Side.collect({ items: [] }, { dir: d374, mine: mineAp })).items;
  const TOOL = path.join(ROOT, "tools", "side_push_accept.js");
  const fl = path.join(d374, "accept.txt");
  const run = logItems => {
    fs.writeFileSync(path.join(d374, "alerts_log.json"), JSON.stringify({ updated: "x", items: logItems }));
    const fd = fs.openSync(fl, "w");
    const r = cp.spawnSync(process.execPath, [TOOL, "--dir=" + d374], { cwd: ROOT, stdio: ["ignore", fd, fd], timeout: 60000, env: Object.assign({}, process.env, { ALERT_WEBHOOK: "" }) });
    fs.closeSync(fd);
    return { code: r.status, text: fs.readFileSync(fl, "utf8") };
  };
  const good = items.map(x => Object.assign({ wh: "ok" }, x));
  const g = run(good);
  chk("★ N374：合格的一天（生产的采集器造的行 + `wh=ok`）⇒ 退 **0** 且六项全过 —— 其中 ⏰ 那个日期是工具**独立推**出来的（数据日 " + DAY374 + " ⇒ 下一交易日 2026-10-09）、★ 只出现在「池内名字被 top 截掉」的通道",
    g.code === 0 && /全部通过/.test(g.text) && /✗/.test(g.text) === false, g.text.split("\n").slice(-2).join(" ｜ ").slice(0, 150));
  const noWh = run(good.map((x, i) => { const o = Object.assign({}, x); if (i === 0) delete o.wh; return o; }));
  chk("★ N374 负向①：某一条**没记投递结果** ⇒ 退 1 且点名 `log.wh`（「未记录」不许算通过）",
    noWh.code === 1 && /✗ log\.wh/.test(noWh.text) && /未记录=1/.test(noWh.text), noWh.text.split("\n").filter(l => /log\.wh|未记录/.test(l))[0] || noWh.text.slice(0, 80));
  const noTick = run(good.map(x => Object.assign({}, x, { msg: String(x.msg).replace(/⏰ 对 [0-9-]+ 开盘有效/, "") })));
  chk("★ N374 负向②：消息里**没有 ⏰ 那一句** ⇒ 退 1 且点名 `msg.valid`（「数据日 ≠ 有效期」这条信息缺了就不算合格）",
    noTick.code === 1 && /✗ msg\.valid/.test(noTick.text), noTick.text.split("\n").filter(l => /msg\.valid/.test(l))[0] || noTick.text.slice(0, 80));
  const bad500 = run(good.map(x => Object.assign({}, x, { wh: "HTTP 500" })));
  chk("★ N374 负向③：投递失败（`wh=HTTP 500`）⇒ 退 1，且 `face` 与 `log.wh` **两项**都要红（健康面那一格与逐条台账各说一遍）",
    bad500.code === 1 && /✗ face/.test(bad500.text) && /✗ log\.wh/.test(bad500.text) && /失败=[1-9]/.test(bad500.text),
    bad500.text.split("\n").filter(l => /✗ /.test(l)).map(l => l.trim().slice(0, 26)).join(" ｜ "));
  const h = cp.spawnSync(process.execPath, [TOOL, "--help"], { encoding: "utf8", timeout: 60000 });
  const b = cp.spawnSync(process.execPath, [TOOL, "--nope"], { encoding: "utf8", timeout: 60000 });
  chk("★ N374：守 N246 入参契约（`--help` 退 0、未知标志退 2）—— 验收工具拼错一个字母就变成「验收了别的东西」",
    h.status === 0 && b.status === 2, "help=" + h.status + " · 未知=" + b.status);
})();

section("4g. ★ N375：body 里那个「收没收下」的字段怎么读（三种真实形态 + 认不出来就不猜）");
(function () {
  const DL = require(path.join(ROOT, "src", "server", "alerts_delivery.js"));
  const V = s => DL.bodyVerdict(s);
  chk("★ N375：认三个字段里**第一个数字字段** —— Server酱 `code:0` ✓ / `code:40001` ✗（带出 `无效的SendKey`）/ 企业微信 `errcode:93000` ✗ / 自定义端点 `errno:1` ✗",
    V('{"code":0,"message":"","data":{"error":"SUCCESS","errno":0}}').ok === true &&
    V('{"code":40001,"message":"无效的SendKey"}').ok === false && /40001/.test(V('{"code":40001,"message":"无效的SendKey"}').why) &&
    V('{"errcode":93000,"errmsg":"invalid webhook url"}').ok === false && /93000/.test(V('{"errcode":93000}').why) &&
    V('{"errno":1}').ok === false,
    "四种形态都判对");
  chk("★ N375 负向（不许凭空报失败）：**认不出来就不猜** —— 非 JSON（`ok`）、空 body、JSON 里没有这三个字段 ⇒ `judged:false`（仍按 HTTP 状态论）",
    V("ok").judged === false && V("").judged === false && V('{"hello":"world"}').judged === false &&
    V("ok").ok === true && V("").ok === true && V('{"hello":"world"}').ok === true,
    "非 JSON / 空 / 无字段 ⇒ 都不判");
})();

/* ── §5 ★ N347：端到端（真 CLI + 本机回环桩）─────────────────────────────────
 * 为什么必须有它：「配好 webhook ⇒ 用户**真的**收得到」此前**只被人工验过一次**（N343 的 `--test-webhook`），
 *   而当时的机器门只做**静态**检查（`hookUrl` 里有没有 `.alert_webhook` 兜底）——
 *   「生成器 → 采集 → 去重 → 台账 → 那一次 HTTP POST」这一整条链没有一个断言真跑过。
 * 本节拿**真 CLI**（子进程）+ **本机回环桩**把两半都钉住：
 *   ① 发得出去：桩收到 POST，标题/名称/代码/预挂限价逐项对得上，台账记下这一天的 `code`；
 *   ② 发不出去：如实报失败（**不许**把 500 说成 ok），并把投递结果**记进台账** —— 否则"已推几条"
 *      的口径（数日志）会把失败说成成功，用户那边其实一条都没有。
 * ⚠ 隔离：子进程带 `DSH_DATA_DIR=<临时目录>`（连 `push_core.init` 生成的 vapid 键都只落在这里），
 *   桩在 127.0.0.1 回环、**不发任何真实通知**；子进程 stdout 走**文件**而不是管道。
 * ⚠ 两条"现状"断言（失败那天不补推）**有意保留**：它们是"要不要让失败可重试"那次裁决的判据，
 *   不是"应该这样"的背书 —— 要改先改这两条，别让改动悄悄发生。 */
section("5. ★ N347 端到端（真 CLI + 本机回环桩）：配好 webhook 真发得出去；发不出去必须如实报、且不许冒充成功");
const section5 = (async function () {
  const cp = require("child_process"), http = require("http");
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-side-wire-"));
  const seen = []; let reply = 200;
  const srv = http.createServer((rq, rs) => {
    let b = ""; rq.setEncoding("utf8"); rq.on("data", c => b += c);
    rq.on("end", () => {
      seen.push({ m: rq.method, p: String(rq.url || ""), ct: String(rq.headers["content-type"] || ""), body: b });
      rs.writeHead(reply, { "Content-Type": "application/json" }); rs.end('{"errno":0}');
    });
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + srv.address().port + "/send";
  /* 跑一次真 CLI。环境里那几个开关**显式删掉**：否则跑套件的人本机的 ALERT_* 会改这套判据的结论 */
  const runOnce = (tag) => new Promise((resolve) => {
    const f = path.join(tmp2, "cli-" + tag + ".txt"), fd = fs.openSync(f, "w");
    const env = Object.assign({}, process.env, { DSH_DATA_DIR: tmp2, ALERT_WEBHOOK: url });
    ["ALERT_OFF", "ALERT_WEBHOOK_TPL", "ALERT_MIN_LEVEL", "ALERT_SCOPE", "ALERT_SIDE", "ALERT_SIDE_TOP"].forEach(k => delete env[k]);
    const ch = cp.spawn(process.execPath, [path.join(ROOT, "src", "server", "alerts_server.js"), "--once", "--picks-only"],
      { cwd: ROOT, env: env, stdio: ["ignore", fd, fd] });
    const kill = setTimeout(() => { try { ch.kill(); } catch (e) { } }, 30000);
    ch.on("exit", (code) => {
      clearTimeout(kill); fs.closeSync(fd);
      const txt = fs.readFileSync(f, "utf8"), m = txt.match(/\{[\s\S]*\}\s*$/);
      let j = null; try { j = m ? JSON.parse(m[0]) : null; } catch (e) { j = null; }
      resolve({ code: code, txt: txt, json: j });
    });
  });
  const logOf = () => JSON.parse(fs.readFileSync(path.join(tmp2, "alerts_log.json"), "utf8"));
  const rowOf = (d, px) => ({ asOf: d, turns: px, rightSide: [], rightSelect: [], counts: { turn: px.length } });
  const PX3 = [{ code: "603906", name: "普洛药业", limitHint: 19.04 }];

  SR.update(tmp2, { asOf: "2026-10-02",
    turns: [{ code: "603906", name: "普洛药业", limitHint: 19.04 }],
    rightSide: [{ code: "603328", name: "奥士康", limitHint: 13.95 }],
    rightSelect: [{ code: "002708", name: "光洋股份", limitHint: 8.8 }], counts: { turn: 1 } });
  const mark = () => seen.length;                       /* ★ N363：用**增量**数 POST —— 有界重试会改变绝对次数 */
  const a0 = mark();
  const A = await runOnce("a");
  const body = (mark() - a0 === 1) ? JSON.parse(seen[seen.length - 1].body) : {};
  chk("★ N347：真 CLI 配好 webhook ⇒ 回环桩**真的收到一次 POST**，标题是机会类（`📈 看板机会 3 条`，不许叫「告警」）",
    mark() - a0 === 1 && seen[0].m === "POST" && /json/.test(seen[0].ct) && /^📈 看板机会 3 条/.test(body.title || "") &&
    !!A.json && A.json.webhook === "ok" && A.json.sideEvaluated === 3,
    "POST " + (mark() - a0) + " 次 · 标题=" + (body.title || "(无)") + " · sideEvaluated=" + (A.json && A.json.sideEvaluated));
  chk("★ N347：消息体里是**能照着下单的东西** —— 名称+代码+预挂限价，三条通道各一份（锚点也写明）",
    /普洛药业\(603906\) 挂19\.04/.test(body.desp || "") && /奥士康\(603328\) 挂13\.95/.test(body.desp || "") &&
    /光洋股份\(002708\) 挂8\.80/.test(body.desp || "") && /（锚 MA10）/.test(body.desp || "") && /（锚今收）/.test(body.desp || ""),
    String(body.desp || "").split("\n\n")[0]);
  const logA = logOf();
  chk("★ N347：台账按**交易日**记下这三条（面板「已推几条」与「别再推」读的都是它）",
    (logA.items || []).length === 3 && logA.items.every(x => x.code === "2026-10-02" && /^side/.test(x.rule)),
    "条数 " + (logA.items || []).length + " · code=" + ((logA.items || [])[0] || {}).code);
  chk("★ N347：成功那次把投递结果 `wh:\"ok\"` 记进了台账（健康面要能分「真发出去了」和「只记了一笔账」）",
    (logA.items || []).every(x => x.wh === "ok"), "wh=" + JSON.stringify((logA.items || []).map(x => x.wh)));

  const b0 = mark();
  const B = await runOnce("b");
  chk("★ N347：同一天再评估一次（休市日一天评估上百次）⇒ **不再发**（`fresh=0`，不刷屏）",
    mark() - b0 === 0 && !!B.json && B.json.fresh === 0, "POST " + (mark() - b0) + " 次 · fresh=" + (B.json && B.json.fresh));

  /* ★ N363（用户 2026-10-02 拍板选 (b)）：**有界重试** —— 只重试连接层失败与 5xx（超时不可安全重发），共 3 次。
   *   先测"一直 500"⇒ 3 次尝试、如实报失败；再测"500 两次后成功"⇒ 当天那一条**真的发出去了**。 */
  reply = 500;
  SR.update(tmp2, rowOf("2026-10-03", PX3));
  const c0 = mark();
  const C = await runOnce("c");
  chk("★ N363：桩一直 500 ⇒ 尝试 **3 次**（1 + 2 次重试）后**如实报失败**，且文案里看得出「重试过几次」",
    mark() - c0 === 3 && !!C.json && C.json.webhook !== "ok" && /500/.test(String(C.json.webhook || "")) && /重试 2 次/.test(String(C.json.webhook || "")),
    "尝试 " + (mark() - c0) + " 次 · webhook=" + (C.json && C.json.webhook));
  const row3 = (logOf().items || []).filter(x => x.code === "2026-10-03");
  chk("★ N363：失败那天的投递结果也**记进台账**（`wh` 带 HTTP 500 与次数）—— 不记的话健康面只能数条数，把「没发出去」说成「已推 3 条」",
    row3.length === 1 && /^HTTP 500/.test(String(row3[0].wh)) && /重试 2 次/.test(String(row3[0].wh)), "wh=" + JSON.stringify(row3.map(x => x.wh)));
  /* 桩：前两次 500、第三次 200 —— 这一次**必须发出去**（这正是重试的用处） */
  let n3 = 0;
  const oldReply = reply;
  srv.removeAllListeners("request");
  srv.on("request", (rq, rs) => { let b = ""; rq.setEncoding("utf8"); rq.on("data", c => b += c);
    rq.on("end", () => { n3++; seen.push({ m: rq.method, p: String(rq.url || ""), ct: String(rq.headers["content-type"] || ""), body: b });
      rs.writeHead(n3 < 3 ? 500 : 200, { "Content-Type": "application/json" }); rs.end('{"errno":0}'); }); });
  SR.update(tmp2, rowOf("2026-10-04", PX3));
  const c1 = mark();
  const C2 = await runOnce("c2");
  const row4 = (logOf().items || []).filter(x => x.code === "2026-10-04");
  chk("★ N363：桩 **500 两次后成功** ⇒ 当天那一条**真的发出去了**（`webhook` 以 ok 开头、带「重试 2 次」），台账 `wh` 同样",
    mark() - c1 === 3 && !!C2.json && /^ok/.test(String(C2.json.webhook || "")) && /重试 2 次/.test(String(C2.json.webhook || "")) &&
    row4.length === 1 && /^ok/.test(String(row4[0].wh)), "尝试 " + (mark() - c1) + " 次 · webhook=" + (C2.json && C2.json.webhook) + " · wh=" + JSON.stringify(row4.map(x => x.wh)));
  /* ★ N375：**HTTP 200 ≠ 对方收下了** —— Server酱 / 企业微信 都用 body 里的一个计数字段表意（实测成功响应
   *   `{"code":0,…,"error":"SUCCESS","errno":0}`）。桩回 200 + `code:40001`（key 失效就是这个形状）。 */
  let n4 = 0;
  srv.removeAllListeners("request");
  srv.on("request", (rq, rs) => { let b = ""; rq.setEncoding("utf8"); rq.on("data", c => b += c);
    rq.on("end", () => { n4++; seen.push({ m: rq.method, p: String(rq.url || ""), ct: String(rq.headers["content-type"] || ""), body: b });
      rs.writeHead(200, { "Content-Type": "application/json" }); rs.end('{"code":40001,"message":"无效的SendKey"}'); }); });
  SR.update(tmp2, rowOf("2026-10-05", PX3));
  const c2 = mark();
  const C3 = await runOnce("c3");
  const row5 = (logOf().items || []).filter(x => x.code === "2026-10-05");
  chk("★ N375：桩回 **HTTP 200 + `code=40001`（「无效的SendKey」）** ⇒ 判**对方拒收**（不是 ok）、`wh` 带 code 与原因，且**只尝试 1 次**（拿失效的 key 重打 3 次毫无意义）",
    mark() - c2 === 1 && !!C3.json && !/^ok/.test(String(C3.json.webhook || "")) && /对方拒收/.test(String(C3.json.webhook || "")) &&
    row5.length === 1 && /对方拒收/.test(String(row5[0].wh)) && /40001/.test(String(row5[0].wh)),
    "尝试 " + (mark() - c2) + " 次 · webhook=" + (C3.json && C3.json.webhook) + " · wh=" + JSON.stringify(row5.map(x => x.wh)));
  srv.removeAllListeners("request");   /* 复原桩：**固定 200 + errno:0**（后面「跨日不补推」与 N349 都指望它成功） */
  srv.on("request", (rq, rs) => { let b = ""; rq.setEncoding("utf8"); rq.on("data", c => b += c);
    rq.on("end", () => { seen.push({ m: rq.method, p: String(rq.url || ""), ct: String(rq.headers["content-type"] || ""), body: b });
      rs.writeHead(200, { "Content-Type": "application/json" }); rs.end('{"errno":0}'); }); });
  reply = oldReply;
  const d0 = mark();
  const D = await runOnce("d");
  chk("★ N363（有意钉住）：**跨日不补推** —— 失败那天在后续评估里仍按「日志里有这个交易日」判推过了（当天那次已经重试到底）",
    mark() - d0 === 0 && !!D.json && D.json.fresh === 0, "POST " + (mark() - d0) + " 次 · fresh=" + (D.json && D.json.fresh));
  /* ★ N349：**股票上下文失败不许连坐另外三条通道**。文件头、`CHANNEL` 注释、步骤表的 `why` 都写着
   *   「侧别/期货/连榜**不属于股票通道**」「前面任何一步失败都不该阻断推送」，而 `run()` 原来是
   *   `if (r.error) return { error }` ⇒ `market_latest.json` 一缺，当晚**一条都发不出去**。
   *   本节走**真收盘链**（`close_chain.js --only=alerts`，即生产那条调用路径），夹具里**只放留痕**。 */
  const tmp4 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-side-nostock-"));
  SR.update(tmp4, { asOf: "2026-10-09", turns: [{ code: "600641", name: "先导基电", limitHint: 12.34 }],
    rightSide: [], rightSelect: [], counts: { turn: 1 } });
  const e0 = mark();                                    /* ⚠ 要在这次跑之前取——POST 发生在子进程里 */
  const E = await new Promise((resolve) => {
    const f = path.join(tmp4, "chain.txt"), fd = fs.openSync(f, "w");
    const env = Object.assign({}, process.env, { DSH_DATA_DIR: tmp4, ALERT_WEBHOOK: url, ALERT_FUT: "0" });
    ["ALERT_OFF", "ALERT_WEBHOOK_TPL", "ALERT_MIN_LEVEL", "ALERT_SCOPE", "ALERT_SIDE", "ALERT_SIDE_TOP"].forEach(k => delete env[k]);
    const ch = cp.spawn(process.execPath, [path.join(ROOT, "src", "server", "close_chain.js"), "--only=alerts"],
      { cwd: ROOT, env: env, stdio: ["ignore", fd, fd] });
    const kill = setTimeout(() => { try { ch.kill(); } catch (e) { } }, 60000);
    ch.on("exit", (code) => { clearTimeout(kill); fs.closeSync(fd); resolve({ code: code, txt: fs.readFileSync(f, "utf8") }); });
  });
  const body4 = JSON.parse(seen[seen.length - 1].body);
  chk("★ N349：股票上下文读不出来（数据根里没有 `market_latest.json`）时，侧别信号**照样发得出去** —— 桩收到 POST，内容就是那条低位转折汇总（含预挂限价）",
    mark() - e0 === 1 && /先导基电\(600641\) 挂12\.34/.test(body4.desp || "") && /^📈 看板机会 1 条/.test(body4.title || ""),
    "POST " + (mark() - e0) + " 次 · 标题=" + (body4.title || "(无)") + " · desp=" + String(body4.desp || "").slice(0, 60));
  chk("★ N349：失败**照样如实报**（不静默）：这一步记 `error`、链退出码非 0，而产物已落盘 —— 「失败看得见」与「该发的发出去了」两件事都要成立",
    E.code !== 0 && /market_latest\.json/.test(E.txt) && fs.existsSync(path.join(tmp4, "alerts_log.json")),
    "退出码=" + E.code + " · 输出提到 market_latest.json=" + /market_latest\.json/.test(E.txt));
  const cl4 = JSON.parse(fs.readFileSync(path.join(tmp4, "chain_last_run.json"), "utf8"));
  const a4 = (cl4.results || []).filter(r => r.key === "alerts")[0] || {};
  chk("★ N349：链跑记录里这一步是 `error` **且** `changed` 带 `alerts_log.json`（既留下失败证据，也留下「真发出去了」的证据）",
    a4.status === "error" && (a4.changed || []).indexOf("alerts_log.json") >= 0, JSON.stringify({ status: a4.status, changed: a4.changed }));
  fs.rmSync(tmp4, { recursive: true, force: true });
  try { srv.close(); } catch (e) { /* 已关 */ }
})().catch(e => { chk("★ N347：本节自己抛异常 ⇒ 判失败（不许静默跳过、更不许假绿）", false, e && e.message); });

section5.then(function () {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("\n" + "=".repeat(56));
  console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
  if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
});
