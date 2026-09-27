/* 一次性：证"给 LEDGER_DEF.L24 补 source 字段"这次**内容改动**只动了这一个字段。
 *
 * 为什么不能只用 `byte_diff`：那条判据是"整份产物逐字节一致"，而这次是**故意**改内容
 * （ledger 随包发布）⇒ 必须换成"逐条目对拍"：除了 L24.source，其余 28 条一字不差。
 *
 * 用法：node archive/dev-scripts/_ledger_src_diff.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const OLD = path.join(ROOT, "backups/pre_p2_data/baseline_picks_data.js");
const NEW = path.join(ROOT, "backups/pre_p2_data/frozen_data/picks_data.js");

const oldPack = require(OLD), newPack = require(NEW);
const pick = p => { const P = p.PICKS || p; return P.ledger || P.LEDGER; };
const A = pick(oldPack), B = pick(newPack);
if (!Array.isArray(A) || !Array.isArray(B)) {
  console.log("✗ 取不到 ledger 数组。PICKS 顶层键：", Object.keys(oldPack.PICKS || oldPack));
  process.exit(1);
}

console.log("条目数：旧 " + A.length + " / 新 " + B.length);
const aById = {}; A.forEach(d => aById[d.id] = d);
const bById = {}; B.forEach(d => bById[d.id] = d);
const ids = Object.keys(aById);
const only = [];
ids.forEach(id => {
  const a = aById[id], b = bById[id];
  if (!b) { only.push(id + "（新包里没了）"); return; }
  const keys = new Set(Object.keys(a).concat(Object.keys(b)));
  keys.forEach(k => {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) only.push(id + "." + k + "：" + JSON.stringify(a[k]) + " → " + JSON.stringify(b[k]));
  });
});
if (Object.keys(bById).length !== ids.length) only.push("新包多了条目：" + Object.keys(bById).filter(i => !aById[i]).join(","));

console.log("\n逐条目差异（只应有 L24.source）：");
console.log(only.length ? only.map(x => "  · " + x).join("\n") : "  （无 —— 即两包 ledger 完全一致）");

/* 顺带把整份包的差异也报一下（**要掩掉时间戳**，否则每次跑都会"有差异"）。
 * 递归找到**叶子路径**，避免只说一句"PICKS 不同"就没下文。 */
const TIME_KEY = /^(ts|gen|updated|built|builtAt|generatedAt|at|stamp|time)$/i;
const walk = (a, b, p, out) => {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  const ta = a === null ? "null" : typeof a, tb = b === null ? "null" : typeof b;
  if (ta !== tb || ta !== "object") { out.push(p + "：" + JSON.stringify(a) + " → " + JSON.stringify(b)); return; }
  const keys = new Set(Object.keys(a).concat(Object.keys(b)));
  keys.forEach(k => {
    if (TIME_KEY.test(k)) return;
    walk(a[k], b[k], p ? p + "." + k : k, out);
  });
};
const topDiff = [];
walk(oldPack, newPack, "", topDiff);
console.log("\n产物差异（已掩时间戳键）：" + (topDiff.length ? "\n  · " + topDiff.slice(0, 8).join("\n  · ") : "无"));
/* 结论有两种"都对"的形态：① 逐条目 0 差异 ⇒ source 不进包（最优）；② 恰好 L24.source 一条。 */
const okEntries = only.length === 0;
const okOne = only.length === 1 && /^L24\.source/.test(only[0]);
console.log(okEntries
  ? "\n✓ ledger 29 条逐条目**零差异** ⇒ `source` 不进数据包（它只在真相源表与守卫里）⇒ 产物仍逐字节一致"
  : (okOne ? "\n✓ 差异恰好是 L24.source 一条（其余 28 条 + 顶层键一致）" : "\n✗ 差异不止 L24.source，请人工核对"));
process.exit((okEntries || okOne) && topDiff.length === 0 ? 0 : 1);
