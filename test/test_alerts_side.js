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
  chk("★ N344：价格进消息（`挂19.04`），且**锚点写明**（🚀 锚 MA10 / 🎯⭐ 锚今收）—— 用户照抄就能挂单",
    /挂19\.04/.test(turn.msg || "") && /（锚今收）/.test(turn.msg || "") && /挂13\.95/.test(right.msg || "") && /（锚 MA10）/.test(right.msg || ""),
    turn.msg);
  chk("★ N344：规则当日**不给预挂价**（涨停附近，`limitHint=null`）⇒ 写「不给价」，**不拿现价凑**",
    /000568\) 不给价/.test(turn.msg || ""), turn.msg);
  /* 老留痕行（N343 格式，只有 c/n）⇒ 一个价都不许编：既不写"挂"，也不写"不给价" */
  fs.writeFileSync(path.join(tmp, SR.FILE), JSON.stringify({ gen: "x", keep: SR.KEEP,
    days: [{ date: "2027-01-05", turn: [{ c: "600000", n: "老格式" }], right: [], select: [] }] }));
  const old = Side.collect({ items: [] }, { dir: tmp });
  chk("★ N344 负向（守卫不许空转）：老格式（没有 `p` 字段）⇒ 只报名字，**绝不**输出「挂」或「不给价」",
    old.items.length === 1 && /老格式/.test(old.items[0].msg) && !/挂/.test(old.items[0].msg) && !/不给价/.test(old.items[0].msg),
    old.items[0].msg);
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
    /Side\.collect\(store, \{ dir: DIR \}\)/.test(src) && /sideEvaluated: sdItems\.length/.test(src) && /sideSkipped: sd\.skipped/.test(src),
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

fs.rmSync(tmp, { recursive: true, force: true });
console.log("\n" + "=".repeat(56));
console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
