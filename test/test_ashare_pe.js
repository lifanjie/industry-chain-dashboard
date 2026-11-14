/* =============================================================================
 * test_ashare_pe.js — 付费源**补 PE（TTM）**日频任务的离线契约
 *
 * 钉死四件事（每一件踩错都是**静默错数**，不是报错）：
 *   ① **只认 `pe_ttm`** —— 实测 13/13 等于生产 `pe`；`pe_dynamic` 最高偏 2409% 且会**颠倒符号**。
 *      所以 `collect` 必须把"`pe_dynamic ≠ pe_ttm` 的只数"报出来当守卫。
 *   ② **失败不清空**：单只失败保留上一版的值（PE 旧一天远好过整列变空）。
 *   ③ **一只都没取到 ⇒ 不写文件**（否则会把好数据覆盖成空）。
 *   ④ **原子写**（临时文件 + rename）；**没配 Key 就不跑**且明说原因。
 * 全程注入假 `fetchSnapshot` / 临时目录，**零网络**。
 * ==========================================================================*/
"use strict";

const path = require("path");
const fs = require("fs");
const os = require("os");
const DIR = path.join(__dirname, "..");
const P = (...a) => path.join(DIR, ...a);
const PE = require(P("src", "fetch", "ashare_pe.js"));
const SP = require(P("src", "server", "snapshot_paid.js"));

let pass = 0, fail = 0;
function section(t) { console.log("\n=== " + t + " ==="); }
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pe-test-"));

(async () => {

  section("1. 缓存读写：空/坏文件都当「没有」，绝不抛");
  {
    chk("★ 文件不存在 ⇒ 空缓存（不抛）", (() => { const r = PE.load(tmpDir); return r.values && Object.keys(r.values).length === 0; })());
    fs.writeFileSync(PE.fileOf(tmpDir), "{ 这不是 JSON", "utf8");
    chk("★ 坏 JSON ⇒ 空缓存（不抛，补数据不许把主链弄挂）", (() => { try { return Object.keys(PE.load(tmpDir).values).length === 0; } catch (e) { return false; } })());
  }

  section("2. 原子写 + 落盘位置");
  {
    const f = PE.save({ date: "20261008", values: { "600667": 79.3, "600519": 19.28 } }, tmpDir);
    chk("★ 写到数据根的 pe_ttm.json（不是别处）", f === PE.fileOf(tmpDir) && /pe_ttm\.json$/.test(f));
    const back = PE.load(tmpDir);
    chk("★ 读回来一致（含 date）", back.date === "20261008" && back.values["600667"] === 79.3 && back.values["600519"] === 19.28);
    chk("★ 不留 .tmp 残骸（rename 是原子的）", !fs.existsSync(PE.fileOf(tmpDir) + ".tmp"));
  }

  section("3. ★ 只认 pe_ttm，并把「dynamic ≠ ttm」当守卫报出来");
  {
    const fake = (code) => {
      const t = { "600667": 79.3, "600519": 19.28, "000001": 5.26 }[code];
      return Promise.resolve(t == null ? null : { pe_ttm: t, pe_dynamic: t * 0.7, pe_static: t * 1.1 });
    };
    const r = await PE.collect(["600667", "600519", "000001"], { fetchSnapshot: fake });
    chk("★ 取的是 pe_ttm（不是 dynamic/static）", r.values["600667"] === 79.3 && r.values["600519"] === 19.28 && r.values["000001"] === 5.26);
    chk("★ 守卫：dynamic ≠ ttm 的只数 = 成功只数（全部）", r.dynDiff === 3, "dynDiff=" + r.dynDiff);
    chk("★ 一只不缺时 fail 为空", r.fail.length === 0 && r.ok === 3);
  }
  {
    /* 负向：上游若把 pe_ttm 真的换成了 dynamic（两者相等）⇒ dynDiff 会掉到 0，守卫必须能显形 */
    const r = await PE.collect(["600667"], { fetchSnapshot: () => Promise.resolve({ pe_ttm: 55, pe_dynamic: 55 }) });
    chk("★ 负向：ttm == dynamic 时 dynDiff=0 ⇒ 这个数是「上游换字段」的探测器", r.dynDiff === 0 && r.values["600667"] === 55);
  }

  section("4. 失败与缺失的处理");
  {
    let n = 0;
    const r = await PE.collect(["600667", "600519", "000001"], {
      fetchSnapshot: (c) => { n++; return c === "600519" ? Promise.reject(new Error("上游 500")) : Promise.resolve({ pe_ttm: 10, pe_dynamic: 9 }); }
    });
    chk("★ 单只抛异常 ⇒ 记进 fail、不进 values（不编造）", r.fail.length === 1 && r.fail[0] === "600519" && r.values["600519"] === undefined);
    chk("★ 其余照常取到（一只失败不拖垮整批）", r.ok === 2 && n === 3);
    const r2 = await PE.collect(["600667"], { fetchSnapshot: () => Promise.resolve({ pe_ttm: null, pe_dynamic: 1 }) });
    chk("★ pe_ttm 为 null ⇒ 同样记 fail（不写 null 进去）", r2.ok === 0 && r2.fail[0] === "600667");
    const r3 = await PE.collect(["600667"], { fetchSnapshot: () => Promise.resolve({ pe_ttm: "abc" }) });
    chk("★ 非数值 ⇒ 记 fail（不许把 NaN 当 PE）", r3.ok === 0 && r3.fail.length === 1);
  }

  section("5. 接线：快照行会**用**这份缓存，且不许拿别的字段顶");
  {
    chk("★ toSnapRow 带 pe 时用它", SP.toSnapRow("600667", { f2: 16.55 }, { pe: 79.3 }).pe === 79.3);
    chk("★ 缓存里没有 ⇒ 如实 null（不许用 dynamic/static 顶）", SP.toSnapRow("600667", { f2: 16.55, pe_dynamic: 54.85, pe_static: 77.25 }, {}).pe === null);
    chk("★ 缓存文件名与格式由同一常量定义", SP.PE_FILE === PE.FILE && SP.PE_FILE === "pe_ttm.json");
    /* loadPeMap 真读文件（用临时目录） */
    const m = SP.loadPeMap(tmpDir);
    chk("★ loadPeMap 读得到刚写的值", m["600667"] === 79.3);
    chk("★ loadPeMap 目录不存在 ⇒ 空对象（不抛）", (() => { try { return Object.keys(SP.loadPeMap(path.join(tmpDir, "nope"))).length === 0; } catch (e) { return false; } })());
    /* fetchSnapRows 端到端：注入 peMap ⇒ 行里带 pe */
    const rows = await SP.fetchSnapRows([{ code: "600667", name: "太极实业" }], {
      fetchQuote: () => Promise.resolve({ ok: true, data: [{ symbol: "sh600667", date: "2026-10-08", open: "1", last: "16.55", high: "1", low: "1", volume: "100", amount: "200", turnover: "1" }] }),
      peMap: { "600667": 79.3 }
    });
    chk("★ fetchSnapRows 注入 peMap ⇒ 行的 pe 有值（端到端接线通）", rows.rows["600667"] && rows.rows["600667"].pe === 79.3, JSON.stringify(rows.rows["600667"] && rows.rows["600667"].pe));
  }

  section("5b. ★ refresh()（程序化入口）的守卫 —— 定时任务就靠它们幂等");
  {
    const t2 = fs.mkdtempSync(path.join(os.tmpdir(), "pe-refresh-"));
    const pool = () => [{ code: "600667" }, { code: "600519" }];
    const TD = require(P("src", "shared", "trading_days.js"));

    /* ① 非交易日 ⇒ 跳过，且**一个请求都不发**（省 975 次额度） */
    let calls = 0;
    const r1 = await PE.refresh({
      dir: t2, pool: pool, now: new Date("2026-10-10T12:00:00"),     /* 周六 */
      fetchSnapshot: () => { calls++; return Promise.resolve({ pe_ttm: 1, pe_dynamic: 0 }); }, log: () => { }
    });
    chk("★ 非交易日 ⇒ skipped=non-trading-day 且**零请求**", r1.ok === true && r1.skipped === "non-trading-day" && calls === 0, "calls=" + calls);

    /* ② 缓存 date == 今天 ⇒ 跳过（幂等；`Persistent=true` 补跑也不会重复烧额度） */
    PE.save({ date: "20261008", values: { "600667": 1, "600519": 2 } }, t2);
    calls = 0;
    const r2 = await PE.refresh({
      dir: t2, pool: pool, now: new Date("2026-10-08T17:30:00"),
      fetchSnapshot: () => { calls++; return Promise.resolve({ pe_ttm: 1, pe_dynamic: 0 }); }, log: () => { }
    });
    chk("★ 今天已补过 ⇒ skipped=already-today 且零请求", r2.skipped === "already-today" && calls === 0);
    chk("★ 跳过时**不动文件**（值原样）", PE.load(t2).values["600667"] === 1);

    /* ③ 交易日 + 缓存旧日期 ⇒ 真跑，但**上游全失败不许写文件**（保住旧值） */
    PE.save({ date: "20261007", values: { "600667": 79.3 } }, t2);
    const r3 = await PE.refresh({
      dir: t2, pool: pool, now: new Date("2026-10-08T17:30:00"),
      fetchSnapshot: () => Promise.reject(new Error("上游 500")), log: () => { }
    });
    chk("★ 一只都没取到 ⇒ ok=false 且**不写文件**（旧值仍在）", r3.ok === false && PE.load(t2).date === "20261007" && PE.load(t2).values["600667"] === 79.3);

    /* ④ 交易日 + 部分成功 ⇒ 写盘，且**只覆盖取到的那几只**、其余保留 */
    PE.save({ date: "20261007", values: { "600667": 79.3, "600519": 19.28 } }, t2);
    const r4 = await PE.refresh({
      dir: t2, pool: pool, now: new Date("2026-10-08T17:30:00"),
      fetchSnapshot: (c) => c === "600667" ? Promise.reject(new Error("单只失败")) : Promise.resolve({ pe_ttm: 20, pe_dynamic: 1 }), log: () => { }
    });
    chk("★ 部分成功 ⇒ 写盘、date 更新", r4.ok === true && r4.got === 1 && PE.load(t2).date === "20261008");
    chk("★ ★ 没取到的那只**保留旧值**（不许被清空）", PE.load(t2).values["600667"] === 79.3 && PE.load(t2).values["600519"] === 20);

    /* ⑤ 交易日判定：钉住"dayStateOf 是对象态、不是布尔"这个前提 —— 写成 === true 会**恒为假**、
     *   任务每天都"跳过"且退出码 0（本文件修过一次的真缺陷）。 */
    chk("★ 交易日照真、周末照假", PE.isTradingDay(new Date("2026-10-08T12:00:00")) === true && PE.isTradingDay(new Date("2026-10-10T12:00:00")) === false);
    const st = TD.dayStateOf(new Date("2026-10-10T12:00:00"));
    chk("★ 负向：钉住「它是对象不是布尔」这个前提", st && typeof st === "object" && typeof st.state === "string" && st.state !== "trading", JSON.stringify(st));

    try { fs.rmSync(t2, { recursive: true, force: true }); } catch (e) { }
  }

  section("6b. ★ 池子不许漂移：本地 loadPool 必须与快照的 loadCodes 逐只一致");
  {
    const SC = require(P("src", "server", "snapshot_core.js"));
    const a = PE.loadPool().map(x => x.code).sort();
    const b = SC.loadCodes().map(x => x.code).sort();
    chk("★ 只数一致（" + a.length + "）", a.length === b.length && a.length > 500, a.length + " vs " + b.length);
    chk("★ 逐只一致（读的是同一份 presets.js ⇒ 两处口径不许分叉）", a.every((c, i) => c === b[i]));
    /* ⚠ 必须**先剥掉注释**再查：本文件抬头/说明里**提到**过 `require("../server/…")` 这个反例，
     *   不剥注释就会把"注释里点名的错误写法"误判成"真的写了"。 */
    const raw = fs.readFileSync(P("src", "fetch", "ashare_pe.js"), "utf8");
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    chk("★ **不许** require `../server/*`（src/fetch 是低层，反向依赖会被结构门禁判违例）", !/require\(["']\.\.\/server\//.test(code), code.match(/require\(["']\.\.\/server\/[^"']+/g) || "");
  }

  { /* 6c 批取路径（/v1/snapshot-batch）：细节在模块 selftest()（纯函数零网络；不另开套件＝不动门禁基线） */
    const st = await require(P("src", "fetch", "ashare_pe_batch.js")).selftest();
    chk("★ 6c 批取自检全过（" + st.done + " 条：200 分块 / bj 前缀 / ok:false / 补漏封顶）", st.ok === true, (st.fails || []).join(" | "));
  }

  section("7b. ★ 定时任务（systemd 单元）—— 照 `dsh-picks` 的范式，且**不许自带 --force**");
  {
    const svc = fs.readFileSync(P("deploy", "dsh-pe.service"), "utf8");
    const tmr = fs.readFileSync(P("deploy", "dsh-pe.timer"), "utf8");
    chk("★ 两个单元都在 deploy/", svc.length > 0 && tmr.length > 0);
    chk("★ timer 指向 service（Unit= 对得上）", /Unit=dsh-pe\.service/.test(tmr));
    chk("★ service 跑的是补 PE 的入口", /ExecStart=\/usr\/local\/bin\/node src\/fetch\/ashare_pe\.js/.test(svc));
    chk("★ 数据根显式写出（快照 `loadPeMap` 就是去那个根读 pe_ttm.json）", /DSH_DATA_DIR=\/opt\/dashboard\/data/.test(svc));
    chk("★ 单次上限给了（oneshot 若被超时杀掉，长任务会半途而废）", /TimeoutStartSec=\d+/.test(svc));
    /* ⚠ 这条是**反向**的：`dsh-picks` 必须带 `--refetch`（否则每晚自报"跳过"），
     *   而本任务**必须不带** `--force` —— 它靠"缓存日期 / 非交易日"两个守卫幂等，
     *   带上 --force 每天都会重取 975 只、白烧额度并覆盖旧值。
     *   ⚠ 只查 **ExecStart / OnCalendar 这些生效行**：注释里**必须**留着"--force 可强制重跑"的说明，
     *     整文件扫会把那句说明误判成违规（本套件已经因为"扫到注释"踩过一次）。 */
    const effLines = (txt) => txt.split("\n").filter(l => /^\s*(ExecStart|OnCalendar|Unit|Persistent)\s*=/.test(l)).join("\n");
    chk("★ **不许**带 `--force`（幂等靠守卫，不是靠命令行强推）", !/--force/.test(effLines(svc)) && !/--force/.test(effLines(tmr)), effLines(svc).match(/ExecStart=.*/)[0]);
    chk("★ 但注释里**要留着**「--force 可强制重跑」这条逃生门（否则运维只能改文件）", /--force/.test(svc));
    chk("★ timer 带 Persistent（关机错过要补跑；正因幂等才安全）", /Persistent=true/.test(tmr));
    chk("★ 注释里点明了「为什么定在 17:30」与错峰理由（否则后人会随手改时间）", /17:30/.test(tmr) && /15:0/.test(tmr));
  }

  section("8. 判据与纪律留在源码里（防后来者改成 pe_dynamic）");
  {
    const s = fs.readFileSync(P("src", "fetch", "ashare_pe.js"), "utf8");
    chk("★ 抬头写明 13/13 与 2409%（不是孤证、不是估算）", /13\/13/.test(s) && /2409/.test(s));
    chk("★ 抬头点名「符号颠倒」那个反例（601212）", /601212/.test(s));
    chk("★ 抬头解释为什么不塞进 5 分钟快照（逐只慢/额度）", /不接受批量/.test(s) && /20–40 分钟|20-40 分钟/.test(s));
    const pd = fs.readFileSync(P("tools", "pack_deploy.js"), "utf8");
    chk("★ 打包清单登记了它（否则线上没这个任务）", /src\/fetch\/ashare_pe\.js/.test(pd));
  }

  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { }
  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
