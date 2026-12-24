#!/usr/bin/env node
/* =============================================================================
 * test_freshness_guard.js — **数据新鲜度外审**（裸 require 收盘链数据文件）
 *   ★ 2026-10-02 从 `test_dashboard.js` 8m 整节拆出（判据一条没改，只补了下面那条）
 *
 * 为什么拆：本仓纪律是「热点文件只许拆分、不许加长」—— `test_dashboard.js` 贴死长度棘轮（3150 行），
 *   而这套新鲜度判据本身要补一条（见下），加行会撞棘轮。
 * 来历：require() 的模块缓存**存活整个进程**，收盘链（onAfterSave）里先写、picks/backtest/sectors/cyq 再读
 *   ⇒ 服务器长期不重启时会**静默用前一天的数据**（实测过一次：连榜从此不再增长）。
 * ★ 2026-10-02 补的那一条：正则此前只认 `require("x")` / `require(path.join(…))` 两种写法 ——
 *   `alerts_server.js` 里那条 `require(P("daily_bars.js"))`（本地包装函数包了一层）**从来不在扫描面上**，
 *   而它是真漏审：长驻服务里那份日线永远停在**进程启动那一刻**，MA20 与「放量」两条规则用旧 K 线判定
 *   （实测：d0 日线 + d1 报价 ⇒ 报 `站上 MA20(10.00)`，而按 d1 应是 `MA20(10.10)`）。
 *   修法与实测探针见 `src/server/alerts_context.js` 抬头、`archive/dev-scripts/_alerts_stale_probe.js`
 *   与 `docs/roadmap.md` 本轮小节。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const failures = [];
function chk(label, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? "  ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? "  ｜ " + extra : "")); }
}
function section(t) { console.log("\n=== " + t + " ==="); }

section("F1. 数据新鲜度外审：不许裸 require 收盘链会重新生成的数据文件");

  /* ⑫ ★ 数据新鲜度外审（四十四轮）：把"同进程先写后读"的隐患**用一条测试钉住**，而不是靠人记。
   * 背景：require() 的模块缓存存活整个进程，收盘链（onAfterSave）里 doBars/doCharacter/doFetchFin
   * 先写、doPicks/doBacktest/doSectors/doCyq 再读 ⇒ 服务器长期不重启时会**静默用前一天的数据**
   * （实测过一次：连榜从此不再增长）。本轮外审发现 picks 之外还有三处同样的裸 require。
   * 判据：生产模块里凡 require 到"收盘链会重新生成的数据文件"，必须走 FR.freshRequire；
   * 只有列进 `fresh_require.STATIC_OK` 的"代码/配置"才允许裸 require（改它们本就要重启）。 */
  {
    const FR = require(path.join(DIR, "src", "shared", "fresh_require.js"));
    const OKSTATIC = new Set(FR.STATIC_OK);
    const DATAISH = /(_data\.js|_bars\.js|_bars_long\.js|daily_bars_long\.js|index_bars\.js|picks_log\.json|leftside_watch\.json|market_latest\.json|history_recent\.js|backtest_data\.js|night_data\.js|sectors_data\.js|events_data\.js|snapshot_health\.js|alerts_core\.js|signals_core\.js|quality\.js|presets\.js|tz\.js|us_data\.js|cyq_data\.js|cyq_trend\.js|cyq_hist\.js|character_data\.js|fin_data\.js|h1_data\.js|futures_data\.js|futures_core\.js)$/;
    /* ★ 2026-10-02：补上第三种写法 `require(<fn>("x.js"))`（本地包装函数，如 `P = f => path.join(DIR, f)`）。
     *   实测（`archive/dev-scripts/_fresh_regex_probe.js`）：旧正则只认 `require("x")` / `require(path.join(…))`，
     *   于是 `alerts_server` 里那条 `require(P("daily_bars.js"))` **从来不在扫描面上** —— 而它是真漏审
     *   （长驻服务里日线永远停在进程启动那一刻，MA20 / 放量用旧 K 线判定）。下面那条负向对照就钉这个形态。
     *   ⚠ 仍不覆盖**嵌套括号**（`require(path.join(__dirname, "…/data/x.js"))` 的 `[^)]*?` 到不了那个引号）
     *   ⇒ 判据的覆盖面**不是**「所有 require 数据文件」，只是「三种常见写法」；这一点不假装。 */
    const RE = /(?:freshRequire|require)\s*\(\s*(?:path\.join\([^)]*?["']([^"']+\.(?:js|json))["']|["']((?:\.{1,2}[\\/])*[^"']+\.(?:js|json))["']|[A-Za-z_$][\w$]*\s*\(\s*["']([^"']+\.(?:js|json))["'])/;
    /* 工程化 P5/P7：生产模块在 `src/<子目录>/` —— **递归**扫描。
     * 教训：P5 时它只扫 `src/` 一层，P7 分子目录后又差点退化成"扫到 0 个文件却通过"。 */
    const srcMods = [];
    (function scanSrc(d) {
      fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
        const abs = path.join(d, e.name);
        if (e.isDirectory()) { scanSrc(abs); return; }
        if (/\.js$/.test(e.name)) srcMods.push({ rel: path.relative(DIR, abs).replace(/\\/g, "/"), abs: abs });
      });
    })(path.join(DIR, "src"));
    const mods = srcMods
      .concat(fs.readdirSync(DIR).filter(f => f.endsWith(".js") && !/^test_/.test(f) && !/^_/.test(f))
        .map(f => ({ rel: f, abs: path.join(DIR, f) })));
    /* ★ N254：扫描抽成**唯一实现**（真树与下面的正/负向对照都调它）—— 只有它能说"哪些算漏审"。
     *   修掉一处**假阳性**：`DATAISH` 是**后缀**正则（`_data\.js$` 之类）⇒ 任何**源码模块**只要名字像数据文件
     *   （实测 N253 拆出的 `loop_verify_data.js`）都会被当成"裸 require 数据文件"而判红。
     *   加一条排除：require 的路径若**解析到已知源码模块**，那它是源码、不是数据。
     *   ⚠ 为什么这不算"放宽"：数据文件不在 `src/`、也不在根目录（P4 起都在 `data/`）⇒ 真漏审的写法
     *   （`require("./picks_data.js")` / `require("../data/cyq_data.js")`）解析到的路径**不在**源码集里，一条都跑不掉
     *   —— 下面那两条对照把它**证出来**，而不是只写一句注释。 */
    const resolveRel = (fromRel, raw) => path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), raw));
    const scanLeaks = (files) => {
      const SRCREL = new Set(files.map(x => x.rel)), out = { fresh: [], staticOk: [], leaks: [], srcLike: [] };
      files.forEach(({ rel: f, text }) => {
        String(text).split(/\r?\n/).forEach((line, i) => {
          const m = line.match(RE);
          if (!m) return;
          const raw = m[1] || m[2] || m[3], base = raw.split(/[\\/]/).pop();
          if (!DATAISH.test(base)) return;
          const at = f + ":" + (i + 1);
          /* ★ N254：解析到**已知源码模块** ⇒ 它是源码不是数据（单独记一档，好让"数字为什么变了"看得见） */
          if (SRCREL.has(resolveRel(f, raw))) { out.srcLike.push(at + " " + base); return; }
          if (/freshRequire/.test(line)) out.fresh.push(at + " " + base);
          else if (OKSTATIC.has(base)) out.staticOk.push(at + " " + base);
          else out.leaks.push(at + " " + base);
        });
      });
      return out;
    };
    const scanned = scanLeaks(mods.map(m => ({ rel: m.rel, text: fs.readFileSync(m.abs, "utf8") })));
    const fresh = scanned.fresh, staticOk = scanned.staticOk, leaks = scanned.leaks;
    chk("★ 全仓无「裸 require 收盘链数据文件」（四十四轮外审，防静默用旧数据）", leaks.length === 0,
      leaks.length ? leaks.slice(0, 4).join(" | ") : "0 处漏审（" + staticOk.length + " 处静态豁免；另有 " + scanned.srcLike.length + " 处是 require **源码模块**（名字像数据文件）⇒ 不计）");
    /* ★ N254：这两条是**同一判据的正/负向对照**。旧实现只断言 `leaks.length === 0` ⇒ 把整段删掉它也绿
     *   （只是少了统计），**从没证明它抓得住一次真漏审**；假阳性却当场命中。 */
    const fx = (rel, text) => ({ rel: rel, text: text });
    const ctl = scanLeaks([
      fx("src/a.js", 'const d = require("./night_data.js");'),                            /* 真漏审 ①：裸 require 数据文件 */
      fx("src/b.js", 'const d = require("../data/cyq_data.js");'),                        /* 真漏审 ②：写到 data/ 的写法 */
      fx("r.js", 'const d = require("./picks_data.js");'),                                /* 真漏审 ③：根目录模块的写法 */
      fx("src/c.js", 'const d = FR.freshRequire(path.join(DATA, "sectors_data.js"));'),   /* 合格：freshRequire */
      fx("src/z.js", 'const d = require("../data/presets.js");'),                         /* 合格：静态豁免（STATIC_OK） */
      fx("src/w.js", 'const d = FR.freshRequire(path.join(DATA, "daily_bars.js"));'),     /* 合格：freshRequire（★ 2026-10-02 探针的靶子形态） */
      fx("src/core/signals_core.js", "module.exports = {};"),                             /* 源码模块（真身） */
      fx("src/core/x.js", 'const d = require("./signals_core.js");'),                     /* require 源码 ⇒ 不进任何一档 */
      fx("src/core/loop_verify_data.js", "module.exports = {};"),                         /* 负向对照：源码模块，名字像数据文件 */
      fx("src/core/y.js", 'const d = require("./loop_verify_data.js");')                  /* 同上：不许记漏审 */
    ]);
    const hitOf = (n) => ctl.leaks.concat(ctl.fresh, ctl.staticOk).filter(x => x.indexOf(n) >= 0).length;
    chk("★ N254 正向对照（守卫不许空转）：合成的 3 份真漏审**全部**被抓住（含 `../data/…` 与根目录两种写法），`freshRequire` 与静态豁免各自归对档",
      ctl.leaks.length === 3 && /night_data\.js/.test(ctl.leaks.join(" ")) && /cyq_data\.js/.test(ctl.leaks.join(" ")) &&
      /picks_data\.js/.test(ctl.leaks.join(" ")) && ctl.fresh.length === 2 && ctl.staticOk.length === 1 &&
      hitOf("daily_bars.js") === 1, "抓到 " + ctl.leaks.length + " 条：" + (ctl.leaks.join(" | ") || "（一条都没抓到）") + " ｜ fresh=" + ctl.fresh.length + " staticOk=" + ctl.staticOk.length);
    /* ★ 2026-10-02：负向对照 ② —— `require(<fn>("x.js"))`（**包装函数形态**，`alerts_server` 那条真漏审的写法）。
     *   旧正则认不出它 ⇒ 这条漏审在判据里**根本不存在**（`fresh` 那一档数到 0 却全绿）。现在它必须落到 leaks；
     *   同一形态改成 `FR.freshRequire(...)` 则必须落到 fresh（否则修完之后会把合格写法误判成漏审）。 */
    const ctl2 = scanLeaks([
      fx("src/server/alerts_server.js", 'const bars = require(P("daily_bars.js")).DAILY_BARS;'),      /* 真漏审（本轮修掉的那行） */
      fx("src/server/x.js", 'const m = FR.freshRequire(P("daily_bars.js"));'),                        /* 合格写法，同形态 */
      fx("src/w.js", 'const r = someRun("picks");')                                                    /* 不是 require ⇒ 不命中 */
    ]);
    chk("★ 2026-10-02 负向对照②（包装函数形态不许从缝里过去）：`require(P(\"daily_bars.js\"))` 判漏审；同形态的 `FR.freshRequire(P(…))` 归 fresh；`someRun(\"picks\")` 不命中（守卫不许误报）",
      ctl2.leaks.length === 1 && /daily_bars\.js/.test(ctl2.leaks[0]) && /alerts_server/.test(ctl2.leaks[0]) &&
      ctl2.fresh.length === 1 && ctl2.staticOk.length === 0 &&
      ctl2.leaks.concat(ctl2.fresh, ctl2.staticOk).every(x => x.indexOf("picks") < 0),
      "leaks=" + ctl2.leaks.length + " fresh=" + ctl2.fresh.length + " ｜ " + (ctl2.leaks[0] || "（一条都没抓到 = 守卫空转）"));
    chk("★ N254 负向对照（不许误报）：require 一个**源码模块**不算漏审 —— 旧的后缀判据在这里会假红（`loop_verify_data.js` 名字像数据文件，N253 实测撞过）",
      hitOf("loop_verify_data.js") === 0 && hitOf("signals_core.js") === 0 && ctl.srcLike.length === 2 &&
      DATAISH.test("loop_verify_data.js") && !OKSTATIC.has("loop_verify_data.js"),
      "旧判据会不会冤枉它：" + (DATAISH.test("loop_verify_data.js") && !OKSTATIC.has("loop_verify_data.js") ? "会" : "不会") +
      "；新判据把它归进 `srcLike` 那一档（" + ctl.srcLike.length + " 处，应为 2）");
    chk("★ 四个曾漏审的模块都改走 FR.freshRequire（picks/backtest/sectors/cyq）",
      /* P5：模块进了 src/，路径前缀要容许（判据仍是"这个文件里有没有新鲜读取"）；
       * P2 第 10 步：装载族搬到了 `picks_load.js` ⇒ 新鲜读取的**归属**跟着走（否则这条会假红）。
       * ★ 2026-11-12：回测的装载族搬到了 `backtest_load.js`（长历史优先/短历史回退）⇒ 归属同样跟着走；
       *   同时钉住 `backtest_core` 只经它装载（`require("./backtest_load.js")`），不许自己裸 require 日线。 */
      (fresh.some(x => /(^|\/)(picks_core|picks_load)\.js/.test(x))) &&
      (fresh.some(x => /(^|\/)(backtest_core|backtest_load)\.js/.test(x)) &&
        /require\("\.\/backtest_load\.js"\)/.test(fs.readFileSync(path.join(DIR, "src", "core", "backtest_core.js"), "utf8"))) &&
      fresh.some(x => /(^|\/)fetch_sectors\.js/.test(x)) && fresh.some(x => /(^|\/)cyq_fetch\.js/.test(x)),
      fresh.length + " 处新鲜读取");
    chk("★ 指纹缓存真的在命中（改文件必重读，未改文件必复用）", (function () {
      const os = require("os");
      try {
        FR.freshCacheClear();
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "frq"));
        const p = path.join(tmp, "x_data.js");
        fs.writeFileSync(p, "module.exports={v:1};");
        const a1 = FR.freshRequire(p), a2 = FR.freshRequire(p);
        fs.writeFileSync(p, "module.exports={v:2};");
        const a3 = FR.freshRequire(p);
        const st = FR.freshCacheStats();
        fs.rmSync(tmp, { recursive: true, force: true });
        return a1.v === 1 && a1 === a2 && a3.v === 2 && a3 !== a1 && st.hits >= 1 && st.misses >= 2;
      } catch (e) { return false; }
    })());
  }

console.log("\n" + "=".repeat(56));
console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
