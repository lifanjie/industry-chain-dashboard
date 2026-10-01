#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * leftside_watch.js — 左侧交易「低位观察池 + 预告」（研究/复盘用途，非投资建议）
 *
 * 解决什么：picks 的记分卡是**右侧**的（②站上MA20 + ③温和放量 都是"转折已发生"的结果），
 *   所以它永远买不到低位。本脚本把"低位"改用 **MA60** 定义，并给出两类清单：
 *     · 低位观察池：收盘 < MA60 且 61 日区间位 ≤ 35%
 *     · 预告（低位转折）：观察池 + 当日涨 ≥ 2% + 量比 ≥ 1.3 —— **次日开盘前预挂限价单**的对象
 *
 * ⚠ 这不是买入信号，也没有已验证的超额：实测扣费后净超额 +0.07%(3日) / +0.05%(5日)、
 *   非重叠 t=1.94 < 2，且留出段与三段切分都不成立。全部读数与反证见
 *   `左侧交易改造方案.md` §四 / §六。真正的价值在**执行**：实测 002281 转折日开盘价
 *   只比前收盘高 0.37%，而等到"确认"再买要贵 11%（169.00 → 188.00）。
 *
 * 用法：
 *   node leftside_watch.js                 # 只看预告（低位转折）
 *   node leftside_watch.js --pool 40       # 另列观察池前 40 只（按距MA60 从深到浅）
 *   node leftside_watch.js --json          # 机器可读输出
 *   node leftside_watch.js --write         # 另写 leftside_watch.json（供其它脚本消费）
 *   node leftside_watch.js --write --force # 忽略"当天已生成"守卫，强制重算
 *
 * 规则**不在这里写**：算法住在 `leftside_core.js`（CLI / 收盘链 / 看板数据包三处共用同一份），
 *   core 内部再调 `signals_core` 的 lsState（与页面徽章、信号面板同一份实现）。
 *   收盘链会自动跑 `leftside_core.refresh`（见 server.js 的 doLeftside），所以这份清单**不会过期**。
 * ==========================================================================*/
"use strict";
/* ⚠ 这两行原来是 `require(path.join(DIR, "picks_core.js"))`（DIR = `__dirname` = `src/server`）——
 *   P5 把本文件从仓库根搬进 `src/server/` 时**漏改了动态 require**，而 `scripts/check_requires.js`
 *   与打包闭包**都看不见动态形式** ⇒ 这个 CLI 自搬迁起一直是 `MODULE_NOT_FOUND`（2026-09-27 实测抓到）。
 *   改回**静态**相对路径：两道机器门从此都看得见它。 */
const pc = require("../core/picks_core.js");
const Core = require("../core/leftside_core.js");
const argv = process.argv.slice(2);
const AS_JSON = argv.includes("--json");
const DO_WRITE = argv.includes("--write");
const FORCE = argv.includes("--force");
const DO_VERIFY = argv.includes("--verify");
const POOL_N = (() => { const i = argv.indexOf("--pool"); return i >= 0 ? +argv[i + 1] : 25; })();
/* ★ N291：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**算/写之前**停住。旧实现把任何不认识的参数当成"没给"，于是 `--help` 照样把清单算一遍（`--write` 档还会写盘）。 */
const KNOWN = ["--pool", "--json", "--write", "--force", "--verify", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/leftside_watch.js [--json] [--write] [--force] [--verify] [--pool N]"); if (_g.exit !== null) process.exit(_g.exit);

function main() {
  /* --write 走 refresh（带"≥15:05 且当天未生成"守卫 + doneDay 去重）；只看清单则直接算，
   * 这样 `node leftside_watch.js` 在任何时刻都能立刻看到东西，不受收盘链守卫影响。 */
  if (DO_WRITE && !AS_JSON) {
    /* 工程化 P8：leftside_core 不再 require picks_core（拆环）—— 这里注入 ctx 构建器与面板函数 */
    const r = Core.refresh(DATA, { force: FORCE, buildCtx: pc.buildCtx, panelDays: pc.panelDays });
    if (r.error) { console.error("生成失败：" + r.error); process.exit(1); }
    if (!r.saved) console.log("未重写：" + r.reason);
    else console.log("已写 " + r.path + "（观察池 " + r.counts.pool + " · 预告 " + r.counts.turn + "）");
    return;
  }

  const ctx = pc.buildCtx(DATA);
  if (ctx.error) { console.error("上下文构建失败：" + ctx.error); process.exit(1); }

  /* --verify：左侧交易历史复盘（前瞻收益验证） */
  if (DO_VERIFY) {
    const v = Core.verify(ctx, {}, pc.panelDays);   /* ⚠ 第三参必须注入：自 P5 拆分起这里漏传 ⇒ `--verify` 一直返回「未注入 panelDays」（★ N327 修） */
    if (v.error) { console.error("复盘失败：" + v.error); process.exit(1); }
    if (AS_JSON) { console.log(JSON.stringify(v, null, 1)); return; }
    console.log("===== 左侧交易 · 历史复盘（前瞻收益验证）=====");
    console.log("面板 " + v.days + " 天 · 规则：低位(pos≤" + v.rule.posMax + "%) + 当日涨≥" +
      v.rule.chgMin + "% + 量比≥" + v.rule.volX);
    console.log(["期限", "触发次数", "有触发天数", "原始均值%", "胜率%", "超额均值%", "非重叠t", "独立样本"].join("\t"));
    v.horizons.forEach(h => {
      const b = v.byH[h];
      console.log([h + "日", b.turnN, b.dayN,
        b.rawMean == null ? "—" : (b.rawMean > 0 ? "+" : "") + b.rawMean,
        b.winPct == null ? "—" : b.winPct + "%",
        b.exMean == null ? "—" : (b.exMean > 0 ? "+" : "") + b.exMean,
        b.tIndep == null ? "—" : b.tIndep, b.nIndep].join("\t"));
    });
    console.log("");
    console.log("⚠ 这不是买入信号：超额 = 减当日全池均值，非重叠 t 每 h 天取一格。");
    console.log("  上表 = **本窗口全部触发**口径；文档里的「净 +0.07%(3日)/+0.05%(5日)、t≈1.9」出自另一口径（149 天 · 当天 ≥10 只触发 · 带「× dev60」排序组合）⇒ 两者不可互推，判据都是 |t|<2。");
    return;
  }

  const out = Core.compute(ctx);
  if (out.error) { console.error("生成失败：" + out.error); process.exit(1); }
  /* ⚠ 写数据一律用**数据根**：原来是 `Core.writeJson(out, DIR)`（DIR = `__dirname`）⇒ 清单会写到
   *   `src/server/leftside_watch.json` 去 —— **写得进、读的人（收盘链/看板/refresh）却读 `data/`**。 */
  if (DO_WRITE) Core.writeJson(out, DATA);

  if (AS_JSON) { console.log(JSON.stringify(out, null, 1)); return; }

  const turns = out.turns, pool = out.pool;
  console.log("===== 左侧交易 · 低位观察池 / 预告 =====");
  console.log("数据：日线至 " + out.barLast + " · 快照 " + (out.snapTs || "—") +
    " · 当日判定用 " + out.todayUsed + " · 池 " + out.n + " 只");
  console.log("规则：池 = " + out.rule.pool + "；预告 = 池 + 当日涨 ≥ " + out.rule.chgMin + "% + 量比 ≥ " + out.rule.volX);
  console.log("规模：观察池 " + out.counts.pool + " 只（" + out.counts.poolPct + "%）· 预告 " + out.counts.turn +
    " 只 · 其中 " + out.counts.stale + " 只日线停更（†，停牌/长期无报价，位置与 MA60 是最后成交那天的读数）");
  console.log("口径：" + out.staleness.note);
  console.log("");
  console.log("──────── 预告（低位转折：当天已放量收阳，次日开盘前预挂限价单）────────");
  if (!turns.length) console.log("  （今日无 —— 触发条件较严，实测平均 26 只/天、只覆盖 149/335 天）");
  else {
    console.log(["代码", "名称", "环节", "现价", "涨跌%", "区间位%", "距MA60%", "量比", "预挂限价"].join("\t"));
    turns.forEach(r => console.log([r.code, r.name + (r.stale ? "†" : ""), r.seg || "—", r.price, r.chg,
      r.pos.toFixed(0), r.dev60.toFixed(1), r.volRatio.toFixed(2), r.limitHint].join("\t")));
  }
  console.log("");
  console.log("──────── 观察池（按距 MA60 从深到浅，前 " + Math.min(POOL_N, pool.length) + " / " + pool.length + "）────────");
  console.log(["代码", "名称", "环节", "现价", "涨跌%", "区间位%", "距MA60%", "量比"].join("\t"));
  pool.slice(0, POOL_N).forEach(r => console.log([r.code, r.name + (r.stale ? "†" : ""), r.seg || "—", r.price, r.chg,
    r.pos.toFixed(0), r.dev60.toFixed(1), r.volRatio == null ? "—" : r.volRatio.toFixed(2)].join("\t")));
  console.log("");
  console.log("⚠ 这不是买入信号：文档口径 净 +0.07%(3日) / +0.05%(5日)、非重叠 t=1.94<2（另一口径见 --verify）；");
  console.log("  本窗口全部触发的 5 日池内净超额 −0.00%、非重叠 t 0.76，「精选」层两组也都 |t|<2 → 没有已验证的超额。");
  console.log("  执行上注意：预挂限价（=今收）只成交 88.9% —— 挂不到的高开票 5 日 +8.32%、成交组仅 +1.23%，这条买法自己扣掉约 1.2pp。");
  console.log("  判据：node tools/ls_fill_audit.js [--split]；「转折日开盘仅高于前收盘 0.37%」说的是「买到的价更好」，两句话要一起读。");
}

main();
