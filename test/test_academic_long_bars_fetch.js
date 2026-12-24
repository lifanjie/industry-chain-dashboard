/* test_academic_long_bars_fetch.js — 离线测试：收盘链步骤 src/fetch/academic_long_bars_fetch.js
 * 零网络：spawn 注入假实现（只在临时目录写假候选）；校验窗口守卫 / 参数 / 原子替换 / 幂等 / 失败不覆盖 /
 * 候选校验 / 跨日 rows 目录与清理 / 链步骤表接入（bars 之后、index·cyq 之前、不挂 par）。
 * 2026-12-20（第 56 轮用户确认的方案 (a)）。 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const F = require(path.join(__dirname, "..", "src", "fetch", "academic_long_bars_fetch.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) { if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); } }

function mkCandText(meta) {
  return "/* test candidate */\n" +
    "const DATES_LONG = [\"2024-05-06\"];\n" +
    "const BARS_META_LONG = " + JSON.stringify(meta) + ";\n" +
    "const DAILY_BARS_LONG = {\"000001\":{\"c\":[1]}};\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { DAILY_BARS_LONG: DAILY_BARS_LONG, BARS_META_LONG: BARS_META_LONG, DATES_LONG: DATES_LONG };\n";
}
function baseMeta(over) {
  return Object.assign({ gen: "test", last: "2026-12-18", n: 640, vn: 640, codes: 2, calendarN: 640, calendarFirst: "2024-05-06", calendarLast: "2026-12-18", candidate: true, mode: "positional", datesFrom: "rows" }, over || {});
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-along-"));
  const CACHE = path.join(tmp, "cache");            /* 第 59 轮起 rows/候选在 OS 临时缓存目录（可用 ACADEMIC_LONG_CACHE_DIR 覆盖），不在工作树 */
  process.env.ACADEMIC_LONG_CACHE_DIR = CACHE;
  const dataDir = path.join(tmp, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const target = path.join(dataDir, "daily_bars_long.js");
  fs.writeFileSync(target, "/* OLD bars_fetch long */\n", "utf8");
  const calls = [];
  const quiet = () => {};
  let scenario = { code: 0, meta: {}, stdoutCodes: 2, got: 2, write: true };
  const fakeSpawn = async (tool, args, o) => {
    calls.push({ tool: tool, args: args.slice() });
    const out = args[args.indexOf("--out") + 1];
    if (scenario.raw !== undefined) {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, scenario.raw, "utf8");
    } else if (scenario.write) {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, mkCandText(baseMeta(scenario.meta)), "utf8");
    }
    if (scenario.code === 0) {
      /* ★ 进度行故意用与最终 got 不同的数字（真实运行里进度行是 got=50 … 最终 got=2628）：解析必须只看「候选写入」行。 */
      const stdout = scenario.noSummary ? "  progress got=2/2 failed=0/2 wall=1s\n" : "  progress got=1 failed=0/2 wall=1s\n候选写入：" + out + " codes=" + scenario.stdoutCodes + " bytes=123 | got=" + scenario.got + " cached=0 failed=0 len={\"eq640\":2,\"lt640\":0,\"gt640\":0} wall=1s\n";
      return { code: 0, stdout: stdout, stderr: "" };
    }
    return { code: scenario.code, stdout: (scenario.stdout || "有失败（1），未写候选（重跑可续传；或 --allow-partial）：got=1/2\n"), stderr: (scenario.stderr || "") };
  };
  const N1 = new Date(2026, 11, 20, 16, 0, 0);       // 本地 2026-12-20 16:00（周日，仅测试用）
  const PRE = new Date(2026, 11, 20, 14, 0, 0);      // 14:00 未到收盘
  const N2 = new Date(2026, 11, 21, 16, 0, 0);       // 次日 16:00

  console.log("\n=== 1. 窗口守卫：未到收盘（<15:05）不跑、不 spawn ===");
  let r = await F.refresh(dataDir, {}, { now: PRE, log: quiet, spawn: fakeSpawn });
  chk("14:00 → skipped 且 reason 含「未到收盘时间」", r.skipped === true && /未到收盘时间/.test(r.reason || ""), r.reason);
  chk("未到收盘时不调用构建器", calls.length === 0);

  console.log("\n=== 2. 收盘后成功：参数、原子替换、标记 ===");
  r = await F.refresh(dataDir, {}, { now: N1, log: quiet, spawn: fakeSpawn });
  const a = calls[0].args;
  chk("调用一次构建器，tool=…/tools/academic_long_bars_build.js", calls.length === 1 && /tools[\\/]academic_long_bars_build\.js$/.test(calls[0].tool));
  chk("参数含 --pool / --dates-from rows / --conc 4", a.indexOf("--pool") >= 0 && a[a.indexOf("--dates-from") + 1] === "rows" && a[a.indexOf("--conc") + 1] === "4");
  chk("--out 指向候选路径（在 OS 临时缓存目录下、非生产文件、不在工作树 data/ 里）", /candidate[\\/]daily_bars_long\.candidate\.js$/.test(a[a.indexOf("--out") + 1]) && path.resolve(a[a.indexOf("--out") + 1]) === path.join(CACHE, "candidate", "daily_bars_long.candidate.js") && path.resolve(a[a.indexOf("--out") + 1]) !== path.resolve(target));
  chk("--rows-dir 按天隔离（缓存目录 rows/20261220）", /rows[\\/]20261220$/.test(a[a.indexOf("--rows-dir") + 1]) && path.resolve(a[a.indexOf("--rows-dir") + 1]) === path.join(CACHE, "rows", "20261220"), a[a.indexOf("--rows-dir") + 1]);
  chk("不带 --refetch（当天缓存可续传）", a.indexOf("--refetch") < 0);
  chk("返回 saved=true 且 reason 写明 codes/日历", r.saved === true && /codes=2/.test(r.reason || "") && /2024-05-06→2026-12-18/.test(r.reason || ""), r.reason);
  const candOut = a[a.indexOf("--out") + 1];
  chk("生产文件内容 == 候选（原子替换后）", fs.readFileSync(target, "utf8") === fs.readFileSync(candOut, "utf8"));
  const mk = JSON.parse(fs.readFileSync(path.join(dataDir, "academic_long_bars", "last_build.json"), "utf8"));
  chk("标记：day=20261220 ok=true codes=2 且 size/mtime 与目标文件一致", mk.day === "20261220" && mk.ok === true && mk.codes === 2 && mk.targetBytes === fs.statSync(target).size && mk.targetMtimeMs === Math.round(fs.statSync(target).mtimeMs));
  const firstContent = fs.readFileSync(target, "utf8");

  console.log("\n=== 3. 幂等：当天已成功 → skipped（不再 spawn） ===");
  const before = calls.length;
  r = await F.refresh(dataDir, {}, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("再次调用 → skipped「当天已生成」且未 spawn", r.skipped === true && calls.length === before, r.reason);

  console.log("\n=== 4. force / 目标被覆盖：重建 ===");
  r = await F.refresh(dataDir, { force: true }, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("force → 重建 saved=true", r.saved === true && calls.length === before + 1);
  fs.writeFileSync(target, "/* bars_fetch overwrote today again */\n", "utf8");
  r = await F.refresh(dataDir, {}, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("目标文件被 bars_fetch 重写（size/mtime 变）→ 不 skipped、重建 saved=true", r.saved === true && fs.readFileSync(target, "utf8") === firstContent);

  console.log("\n=== 5. 失败：不覆盖生产文件、返回 error ===");
  fs.writeFileSync(target, "/* KEEP ME */\n", "utf8");
  scenario = { code: 2, stdout: "有失败（1），未写候选（重跑可续传；或 --allow-partial）：got=1/2\n", stderr: "" };
  r = await F.refresh(dataDir, { force: true }, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("exit 2 → 返回 error 含「构建失败（exit=2」与未覆盖提示", !!r.error && /构建失败（exit=2/.test(r.error) && /未覆盖 daily_bars_long\.js/.test(r.error), (r.error || "").slice(0, 90));
  chk("失败时生产文件保持原样（KEEP ME）", fs.readFileSync(target, "utf8") === "/* KEEP ME */\n");
  scenario = { code: 0, meta: {}, stdoutCodes: 2, got: 2, write: true };

  console.log("\n=== 6. 候选校验（不合格不覆盖） ===");
  scenario = { code: 0, meta: { calendarN: 639 }, stdoutCodes: 2, got: 2, write: true };
  r = await F.refresh(dataDir, { force: true }, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("meta.calendarN=639 → error「日历长度不是 640」且不覆盖", !!r.error && /日历长度不是 640/.test(r.error) && fs.readFileSync(target, "utf8") === "/* KEEP ME */\n", (r.error || "").slice(0, 70));
  scenario = { code: 0, meta: { datesFrom: "base" }, stdoutCodes: 2, got: 2, write: true };
  r = await F.refresh(dataDir, { force: true }, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("meta.datesFrom=base → error「应为 rows」且不覆盖", !!r.error && /应为 rows/.test(r.error) && fs.readFileSync(target, "utf8") === "/* KEEP ME */\n", (r.error || "").slice(0, 70));
  scenario = { code: 0, meta: {}, stdoutCodes: 2, got: 1, write: true };
  r = await F.refresh(dataDir, { force: true }, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("got≠codes → error「代码数不一致」且不覆盖", !!r.error && /代码数不一致/.test(r.error) && fs.readFileSync(target, "utf8") === "/* KEEP ME */\n", (r.error || "").slice(0, 70));
  scenario = { code: 0, meta: {}, stdoutCodes: 2, got: 2, write: false };
  r = await F.refresh(dataDir, { force: true }, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("exit 0 但没写出候选 → error「没有写出候选」且不覆盖", !!r.error && /没有写出候选/.test(r.error) && fs.readFileSync(target, "utf8") === "/* KEEP ME */\n", (r.error || "").slice(0, 70));
  scenario = { code: 0, raw: "/* no meta at all */\n", stdoutCodes: 2, got: 2 };
  r = await F.refresh(dataDir, { force: true }, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("候选缺 BARS_META_LONG → error 且不覆盖", !!r.error && /缺少可解析的 BARS_META_LONG/.test(r.error) && fs.readFileSync(target, "utf8") === "/* KEEP ME */\n", (r.error || "").slice(0, 70));
  scenario = { code: 0, meta: {}, stdoutCodes: 2, got: 2, write: true, noSummary: true };
  r = await F.refresh(dataDir, { force: true }, { now: N1, log: quiet, spawn: fakeSpawn });
  chk("exit 0 但输出无 codes/got 汇总 → error「无法从构建输出解析」且不覆盖", !!r.error && /无法从构建输出解析/.test(r.error) && fs.readFileSync(target, "utf8") === "/* KEEP ME */\n", (r.error || "").slice(0, 70));

  console.log("\n=== 7. 跨日：新 rows 目录（不用昨天的缓存）+ 成功后清理更早的 rows 目录 ===");
  scenario = { code: 0, meta: {}, stdoutCodes: 2, got: 2, write: true };
  const oldRows = path.join(CACHE, "rows", "20261220");
  fs.mkdirSync(oldRows, { recursive: true }); fs.writeFileSync(path.join(oldRows, "000001.json"), "{}", "utf8");
  const nBefore = calls.length;
  r = await F.refresh(dataDir, {}, { now: N2, log: quiet, spawn: fakeSpawn });
  chk("次日（20261221）不 skipped、重新构建 saved=true", r.saved === true && calls.length === nBefore + 1);
  const a2 = calls[calls.length - 1].args;
  chk("次日 --rows-dir 用新日期目录 rows/20261221", /rows[\\/]20261221$/.test(a2[a2.indexOf("--rows-dir") + 1]), a2[a2.indexOf("--rows-dir") + 1]);
  chk("成功后清理更早的 rows 目录（20261220 已删、20261221 保留）", r.prunedRowsDirs === 1 && !fs.existsSync(oldRows) && fs.existsSync(path.join(CACHE, "rows", "20261221")));
  chk("工作树 data/ 里不产生 rows/候选 大文件（只留小标记 last_build.json）", !fs.existsSync(path.join(dataDir, "academic_long_bars", "rows")) && !fs.existsSync(path.join(dataDir, "academic_long_bars", "candidate")) && fs.existsSync(path.join(dataDir, "academic_long_bars", "last_build.json")));
  const mk2 = JSON.parse(fs.readFileSync(path.join(dataDir, "academic_long_bars", "last_build.json"), "utf8"));
  chk("标记更新为 day=20261221", mk2.day === "20261221");

  console.log("\n=== 8. 真实子进程接线（只跑 --help，不离线联网） ===");
  const toolReal = path.join(__dirname, "..", "tools", "academic_long_bars_build.js");
  const rr = await F.spawnBuilder(toolReal, ["--help"], { env: process.env });
  chk("spawnBuilder 真实调用 tools/academic_long_bars_build.js --help → exit 0 且输出用法", rr.code === 0 && /用法：node tools\/academic_long_bars_build\.js/.test(rr.stdout || ""), "code=" + rr.code);

  console.log("\n=== 9. 链步骤表接入：bars 之后、index·cyq 之前、不挂 par、模块可解析且导出 refresh ===");
  const CS = require(path.join(__dirname, "..", "src", "server", "chain_steps.js"));
  const keys = CS.KEYS;
  const iBars = keys.indexOf("bars"), iA = keys.indexOf("acadlong"), iIndex = keys.indexOf("index"), iCyq = keys.indexOf("cyq");
  const step = CS.STEPS.filter((s) => s.key === "acadlong")[0];
  chk("acadlong 在 bars 之后、index 与 cyq 之前", iA >= 0 && iBars >= 0 && iA === iBars + 1 && iA < iIndex && iA < iCyq, keys.join(","));
  chk("步骤不挂 par（串行）且 retry=true async=true", !!step && !step.par && step.retry === true && step.async === true);
  chk("products=[daily_bars_long.js] window=close，module 解析存在并导出 refresh", !!step && step.products.indexOf("daily_bars_long.js") >= 0 && step.window === "close" && !!require(CS.resolveStepModule(step.module)).refresh);
  chk("原 bars 步骤仍在（bars_fetch 照旧写短+长）", CS.STEPS[iBars].module === "../fetch/bars_fetch.js" && CS.STEPS[iBars].products.indexOf("daily_bars.js") >= 0 && CS.STEPS[iBars].products.indexOf("daily_bars_long.js") >= 0);

  console.log("\n=== 10. loop 的 data.chain-step 给 acadlong 的长超时（R62） ===");
  const actSrc = fs.readFileSync(path.join(__dirname, "..", "src", "core", "loop_act.js"), "utf8");
  chk("loop_act.js：acadlong 单独给 200 分钟超时（而非 30 分钟默认；否则环路重跑会在 30 分钟被杀）", actSrc.indexOf('step === "acadlong" ? 200 : 30') >= 0 && actSrc.indexOf('const heavy = /^(picks|leftside)$/.test(step)') >= 0);

  console.log("\n=== 11. loop 自动动作排除 acadlong（R63，用户决定：只允许手动 / 8008 进程内链触发） ===");
  const rulesSrc = fs.readFileSync(path.join(__dirname, "..", "src", "core", "loop_diag_rules.js"), "utf8");
  chk("loop_diag_rules.js：missing / stale / ancient / lagging 四类 actions 均排除 acadlong（!== \"acadlong\" 出现 4 次）", (rulesSrc.match(/!== "acadlong"/g) || []).length === 4);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项（通过 " + pass + " 项）" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL", e && e.stack ? e.stack : e); process.exit(1); });
