/* 判别并回填每行的资金流来源标记 fsrc。
 *
 * 判据：东财 fflow 同时给 xlFlow(f[5]) 与 mainPct(f[6])；新浪 zjlrqs 这两项一律写 null。
 * 所以 (mainFlow 非空 && xlFlow==null && mainPct==null) ⟹ 该行资金流来自新浪。
 *
 * ⚠ 先验证判据能复现 runFlowGap 的运行日志（否则判据不可信，绝不能拿去落库）：
 *     0907 应 178 只、0908–0911 应全部 791 只、0914 应 178 只、0906/0915 应 0 只。
 * 只有全部吻合才写入 fsrc。
 */
const fs = require("fs"), path = require("path");
const H = path.join(path.resolve(__dirname, "../.."), "history");
const EXPECT = { "20260906": 0, "20260907": 178, "20260908": 791, "20260909": 791, "20260910": 791, "20260911": 791, "20260914": 178, "20260915": 0 };
const APPLY = process.argv.includes("--apply");

const files = fs.readdirSync(H).filter(f => /^\d{8}\.json$/.test(f)).sort();
const out = [];
let allOk = true;
console.log("日期       行数  新浪判据  东财判据  mainFlow空   运行日志期望  一致");
for (const f of files) {
  const fp = path.join(H, f);
  const s = JSON.parse(fs.readFileSync(fp, "utf8"));
  const st = s.stocks || {};
  let sina = 0, em = 0, nul = 0;
  const sinaCodes = [];
  Object.keys(st).forEach(c => {
    const r = st[c]; if (!r) return;
    const mf = r.mainFlow;
    if (mf == null || isNaN(mf)) { nul++; return; }
    if (r.xlFlow == null && r.mainPct == null) { sina++; sinaCodes.push(c); }
    else em++;
  });
  const key = f.replace(".json", "");
  const exp = EXPECT[key];
  const ok = exp === undefined ? null : (sina === exp);
  if (ok === false) allOk = false;
  console.log("  " + key + String(Object.keys(st).length).padStart(7) + String(sina).padStart(9) +
    String(em).padStart(10) + String(nul).padStart(10) +
    String(exp === undefined ? "—" : exp).padStart(13) + "   " + (ok === null ? "未设期望" : (ok ? "✓" : "✗")));
  out.push({ fp, s, sina, sinaCodes });
}
console.log("\n" + (allOk ? "✓ 判据与运行日志完全吻合，可以落库" : "✗ 判据与期望不符，**不写入**"));
if (!allOk) process.exit(1);
if (!APPLY) { console.log("（未加 --apply，仅校验，不写文件）"); process.exit(0); }

let touched = 0, marked = 0;
for (const o of out) {
  if (!o.sina) continue;
  o.sinaCodes.forEach(c => {
    const r = o.s.stocks[c];
    if (r && r.fsrc !== "sina") { r.fsrc = "sina"; marked++; }
  });
  o.s.coverage = Object.assign({}, o.s.coverage, { flowSina: o.sina });
  fs.writeFileSync(o.fp, JSON.stringify(o.s));
  touched++;
}
console.log("✓ 已标记 " + marked + " 行 fsrc=sina，更新 " + touched + " 个存档的 coverage.flowSina");
