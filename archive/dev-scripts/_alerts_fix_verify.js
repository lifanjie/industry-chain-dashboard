/* =============================================================================
 * 探针（★ 2026-10-02，不进部署包）：**两条告警 BUG 的验收**与**复现**。
 *   ① 长驻进程里"日线被收盘链重写后"告警读的是新 K 线（修前：永远停在进程启动那一刻）；
 *   ② `scope` 三档口径 = 显式 ALERT_SCOPE > memo.aacfg.scope > 内置默认（修前：一律被盖成默认 "pos"）。
 *
 * 复现（修前）与验收（修后）**是同一段代码**：先 require 一次 d0 日线把 require.cache 灌满（长驻服务就是这样），
 * 再把它重写成 d1 并换新快照，最后评估。
 *   · 修前（`git stash` 掉本轮改动再跑）：报 `站上 MA20(10.00)` —— 用的是 d0 那 25 根（漏报/假报）；
 *   · 修后（现口径）：`buildContext` 走 `FR.freshRequire` ⇒ meta.last=2026-10-09、26 根、MA20=10.10。
 * 跑法：node archive/dev-scripts/_alerts_fix_verify.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "alerts-fix-"));
process.env.DSH_DATA_DIR = tmp;

const AS = require("../../src/server/alerts_server.js");
const ACtx = require("../../src/server/alerts_context.js");
const BARS = () => path.join(tmp, "daily_bars.js");
const TAG = process.argv.indexOf("--old") >= 0 ? "旧口径（git stash 前的写法）" : "现口径";

function barsText(metaLast, close19, n) {
  const c = []; for (let i = 0; i < n; i++) c.push(10.0);
  if (close19 != null) c[n - 1] = close19;
  return "const DAILY_BARS = {\"600000\":{c:[" + c.join(",") + "],v:[" + c.map(() => 1000).join(",") + "]}};\n" +
    "const BARS_META = {last:\"" + metaLast + "\",today:\"" + metaLast + "\"};\n" +
    "module.exports = { DAILY_BARS: DAILY_BARS, BARS_META: BARS_META };\n";
}
function writeSnap(price, chg, vol) {
  fs.writeFileSync(path.join(tmp, "market_latest.json"),
    JSON.stringify({ ts: new Date().toISOString(), date: "2026-10-09", dateSrc: "quotes",
      stocks: { "600000": { price: price, chg: chg, vol: vol, mainFlow: 0 } } }));
}
const rules = r => ((r.items || []).map(x => x.rule + " " + x.msg).join(" | ")) || "（无命中）";

fs.writeFileSync(path.join(tmp, "presets.js"),
  "const PRESETS = { chain: { label: \"链\", stocks: [" +
  "[\"600000\",\"浦发银行\"],[\"000001\",\"平安银行\"],[\"600519\",\"贵州茅台\"]" +
  "].map(function (p) { return { code: p[0], name: p[1], def: true }; }) } };\n" +
  "if (typeof module !== \"undefined\") module.exports = PRESETS;\n");
/* ① 启动那一刻：先让"进程里第一个读到日线的人"把 d0 灌进 require.cache（长驻服务就是这样） */
fs.writeFileSync(BARS(), barsText("2026-10-08", 10.0, 25));
require(BARS());
writeSnap(9.0, -10, 1000);

/* ② 收盘链把日线重写成 d1（26 根，末根 12.00）+ 新快照（现价 13.00） */
fs.writeFileSync(BARS(), barsText("2026-10-09", 12.0, 26));
writeSnap(13.0, 10, 1000);

/* ③ 评估（数据根显式给：与生产同一条调用路径 refresh(dir)） */
AS.refresh(tmp, { force: true }).then(function (r) {
  console.log("[" + TAG + "] 评估结果： fresh=" + r.fresh + " · 侧别=" + (r.sideSkipped || "-"));
  const ctx = AS.buildContext();
  console.log("  buildContext：meta.last=" + (ctx.meta && ctx.meta.last) + " 根数=" + ctx.bars["600000"].c.length +
    " 末根=" + ctx.bars["600000"].c.slice(-1)[0] + " ⇒ MA20=" + (ctx.bars["600000"].c.slice(-20).reduce((a, x) => a + x, 0) / 20).toFixed(2));
  console.log("  裸 require（进程缓存的 d0）：" + (require(BARS()).BARS_META.last) + " 根数=" + require(BARS()).DAILY_BARS["600000"].c.length);

  /* ④ scope 三档（自选里给一只别的票 ⇒ 三档的池子规模应当明显不同） */
  fs.writeFileSync(path.join(tmp, "memo.json"), JSON.stringify({ accounts: { admin: { aacfg: { on: true, scope: "watch" }, watch: { chain: ["600000", "000001", "600519"] } } } }));
  fs.writeFileSync(path.join(tmp, "positions.json"), JSON.stringify({ accounts: { admin: [{ code: "600000", name: "浦发银行" }] } }));
  const old = process.env.ALERT_SCOPE;
  process.env.ALERT_SCOPE = "all";
  const cEnv = AS.buildContext();
  process.env.ALERT_SCOPE = "pos";
  const cEnvPos = AS.buildContext();
  if (old === undefined) delete process.env.ALERT_SCOPE; else process.env.ALERT_SCOPE = old;
  const cMemo = AS.buildContext();
  console.log("  scope：env=all ⇒ " + (cEnv.cfg || {}).scope + "（池 " + cEnv.pool.length + " 只）· env=pos ⇒ " + (cEnvPos.cfg || {}).scope +
    "（池 " + cEnvPos.pool.length + " 只）· 无 env ⇒ " + (cMemo.cfg || {}).scope + "（memo 写 watch；池 " + cMemo.pool.length + " 只 = 自选 ∩ 全池 ∪ 持仓）");
  console.log("  alerts_context 导出面：" + Object.keys(ACtx).join("/"));
  fs.rmSync(tmp, { recursive: true, force: true });
}).catch(e => { console.error("异常：" + e.message); process.exit(1); });
