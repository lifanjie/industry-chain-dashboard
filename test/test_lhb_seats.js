#!/usr/bin/env node
/* =============================================================================
 * test_lhb_seats.js — 龙虎榜「营业部席位」的离线守卫（2026-11-07 新增）
 *
 * 覆盖三层，零网络、零浏览器：
 *   ① 纯函数：买/卖报表字段映射、按上榜原因（TRADE_ID）分组、组内去重取大、缺字段 null；
 *   ② 路由：`/api/lhb/seats` 的 GET 闸门、参数校验（坏参数 400，不去打上游）、唯一实现接线；
 *   ③ 页面契约：抽屉里的挂载点、按需 fetch、多原因选择器、不写「游资」标签。
 *
 * 反空转：夹具行数与金额都是非零的；任一字段改名/分组被改成"相加"都会红。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "..");
const SEATS = require(path.join(DIR, "src", "fetch", "lhb_seats.js"));
const API = require(path.join(DIR, "src", "server", "lhb_api.js"));
const YOuzi = require(path.join(DIR, "src", "shared", "youzi_seats.js"));
const P = SEATS._pure;
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

/* 夹具：同一只票两条上榜原因（TRADE_ID A/B），买/卖各 5 行；含一条重复席位（去重取大） */
const B = (trade, code, name, buy, sell) => ({ TRADE_ID: trade, OPERATEDEPT_CODE: code, OPERATEDEPT_NAME: name,
  BUY: buy, SELL: sell == null ? null : sell, NET: (buy || 0) - (sell || 0), EXPLANATION: "原因 " + trade });
const BUY = { result: { data: [
  B("A", "1001", "营业部甲", 1.0e8, null), B("A", "1002", "机构专用", 8.0e7, null),
  B("A", "1003", "营业部乙", 6.0e7, null), B("A", "1004", "营业部丙", 4.0e7, null),
  B("A", "1005", "营业部丁", 2.0e7, null), B("A", "1001", "营业部甲", 1.2e8, null),
  B("B", "2001", "营业部戊", 3.0e7, null), B("B", "2002", "营业部己", 1.0e7, null)
] } };
const SELL = { result: { data: [
  B("A", "1002", "机构专用", null, 9.0e7), B("A", "1003", "营业部乙", null, 7.0e7),
  B("A", "1004", "营业部丙", null, 5.0e7), B("A", "1005", "营业部丁", null, 3.0e7),
  B("A", "1001", "营业部甲", null, 1.0e7), B("B", "2001", "营业部戊", null, 2.0e7)
] } };

console.log("=== 1. 纯函数：字段映射 / 分组 / 去重 ===");
{
  const rows = P.parseSeats(BUY);
  chk("① 买入报表映射：名称/代码/买入/卖出/净额/原因/tradeId；缺字段保持 null（不补 0）",
    rows.length === 8 && rows[0].name === "营业部甲" && rows[0].buy === 1.0e8 && rows[0].sell === null &&
    rows[0].tradeId === "A" && rows[0].reason === "原因 A", JSON.stringify(rows[0]));
  const groups = P.groupSeats(P.parseSeats(BUY), P.parseSeats(SELL));
  chk("② 按 TRADE_ID 分组：2 组（A/B）；组内买/卖各不超过 5 行；组间按金额降序",
    groups.length === 2 && groups[0].tradeId === "A" && groups[0].buy.length === 5 && groups[0].sell.length === 5 &&
    groups[1].tradeId === "B" && groups[1].buy.length === 2 && groups[1].sell.length === 1,
    groups.map(g => g.tradeId + ":" + g.buy.length + "/" + g.sell.length).join(","));
  chk("③ 同组同席位重复出现 ⇒ 取该侧金额更大的那条（不是相加）",
    groups[0].buy.filter(r => r.code === "1001").length === 1 &&
    groups[0].buy.filter(r => r.code === "1001")[0].buy === 1.2e8,
    JSON.stringify(groups[0].buy.filter(r => r.code === "1001")));
  chk("④ 组内按买入额/卖出额降序（A 组买入第一 = 1.2 亿）",
    groups[0].buy[0].buy === 1.2e8 && groups[0].sell[0].sell === 9.0e7,
    groups[0].buy[0].name + " / " + groups[0].sell[0].name);
  chk("⑤ 空/缺 result 不抛：parseSeats({}) = []、groupSeats([],[]) = []",
    P.parseSeats({}).length === 0 && P.parseSeats({ success: true, result: null }).length === 0 &&
    P.groupSeats([], []).length === 0);
  chk("⑥ 参数校验：日期必须 YYYY-MM-DD、代码必须 6 位（判不了就不去取）",
    P.validDay("2026-11-06") && !P.validDay("2026-1-6") && P.validCode("002086") && !P.validCode("2086"));
  chk("⑦ 数据源必须是买/卖两份报表（不是把净买当席位）",
    P.urlOf("2026-11-06", "002086", "buy").indexOf("RPT_BILLBOARD_DAILYDETAILSBUY") >= 0 &&
    P.urlOf("2026-11-06", "002086", "sell").indexOf("RPT_BILLBOARD_DAILYDETAILSSELL") >= 0 &&
    P.urlOf("2026-11-06", "002086", "buy").indexOf("SECURITY_CODE") >= 0);
  const KNOWN = "国泰海通证券股份有限公司长宁区江苏路证券营业部";
  const CSV = "国泰海通证券股份有限公司上海长宁区江苏路证券营业部";
  const y = P.tagOf(KNOWN), ns = P.normSeat({ OPERATEDEPT_NAME: " " + KNOWN + " " });
  chk("⑧ 游资/量化标签：公开名单**精确全名**命中（含别名、多标签）、城市前缀归一化；未命中不猜",
    y && y.cats.indexOf("youzi") >= 0 && y.alias === "章盟主" && y.version === YOuzi.version &&
    ns.youzi && ns.youzi.cats.indexOf("youzi") >= 0 && ns.youzi.alias === "章盟主" &&
    P.normName(KNOWN) === P.normName(CSV) &&
    P.tagOf("某不存在证券营业部") === null && P.tagOf("") === null &&
    P.normName("某某证券股份有限公司上海分公司") !== P.normName("某某证券股份有限公司深圳分公司"),
    JSON.stringify(y));
}

console.log("\n=== 2. 路由：参数闸门 / 只读 / 唯一实现 ===");
{
  const srv = read("server.js");
  chk("① `/api/lhb/seats` 路由与 GET 闸门都在（POST ⇒ 405）",
    srv.indexOf('p === "/api/lhb/seats"') >= 0 &&
    /p === "\/api\/lhb\/seats"[\s\S]{0,120}req\.method !== "GET"/.test(srv) || /req\.method !== "GET"[\s\S]{0,300}p === "\/api\/lhb\/seats"/.test(srv));
  chk("② `lhb_api.handleSeats` 是唯一实现，且 require 了 `lhb_seats`（不在 server.js 里另抄一份取数）",
    typeof API.handleSeats === "function" && read("src/server/lhb_api.js").indexOf("lhb_seats.js") >= 0 &&
    srv.indexOf("RPT_BILLBOARD_DAILYDETAILSBUY") < 0);
  let code = 0, body = null;
  API.handleSeats({ url: "/api/lhb/seats?day=x&code=1" }, {
    writeHead: c => { code = c; }, end: b => { body = JSON.parse(b); }
  });
  chk("③ 坏参数 ⇒ 400 且带原因（不去打上游）", code === 400 && body && body.ok === false && /参数非法/.test(body.error), code + " " + (body && body.error));
}

console.log("\n=== 3. 页面契约：抽屉挂载点 / 按需取 / 多原因选择器 / 席位标签 ===");
{
  const app = read("public/js/lhb_detail.js"), css = read("public/css/lhb.css");
  chk("① 抽屉有「买卖席位」挂载点，fetch 的是 `/api/lhb/seats`（按 day+code）",
    app.indexOf("id='dSeats'") >= 0 && app.indexOf('fetch("/api/lhb/seats?day=') >= 0 &&
    app.indexOf("encodeURIComponent(day)") >= 0 && app.indexOf("encodeURIComponent(row.code)") >= 0);
  chk("② 多原因时有选择器（dSeatReason），选项带每条原因的买/卖行数",
    app.indexOf("dSeatReason") >= 0 && app.indexOf("option value=") >= 0 && app.indexOf("买 \" + g.buy.length") >= 0);
  chk("③ 买/卖两张表 + 金额单位亿元 + 失败与空分开（空说「无席位明细」，失败说「取数失败」）",
    app.indexOf("买入 Top5") >= 0 && app.indexOf("卖出 Top5") >= 0 && app.indexOf("单位亿元") >= 0 &&
    app.indexOf("无席位明细") >= 0 && app.indexOf("席位取数失败") >= 0);
  chk("④ 游资/量化标签/名号只来自公开名单精确命中（仅标签、不指认）；不写「游资净买」结论",
    app.indexOf("公开复盘名单") >= 0 && app.indexOf("不指认") >= 0 && app.indexOf("seatTag") >= 0 &&
    app.indexOf("r.youzi.alias") >= 0 && css.indexOf(".tag.youzi") >= 0 && css.indexOf(".tag.quant") >= 0 &&
    app.indexOf("游资净买") < 0);
  chk("⑤ 样式在：`.seattbl` / `.seatname` / `.dsel` / `.dseatNote`（class_audit 不空转）",
    [".seattbl", ".seatname", ".dsel", ".dseatNote"].every(c => css.indexOf(c) >= 0));
  chk("⑥ 负向：把同席位重复行「相加」会得到 2.2 亿，而实际保留 1.2 亿 ⇒ ③ 的判据有牙",
    (() => {
      const dup = P.parseSeats(BUY).filter(r => r.tradeId === "A" && r.code === "1001");
      const summed = dup.reduce((s, r) => s + (r.buy || 0), 0);
      const kept = P.groupSeats(P.parseSeats(BUY), [])[0].buy.filter(r => r.code === "1001")[0].buy;
      return dup.length === 2 && summed === 2.2e8 && kept === 1.2e8 && summed !== kept;
    })());
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
