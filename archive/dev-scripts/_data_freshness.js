/* 一次性：看当前时钟与各数据文件的生成时间/末日（决定"更新数据"要跑哪些步骤）。
 * 用法：node archive/dev-scripts/_data_freshness.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const read = f => { try { return fs.readFileSync(path.join(ROOT, "data", f), "utf8"); } catch (e) { return ""; } };
const pick = (t, re) => { const m = t.match(re); return m ? m[0] : "—"; };

const now = new Date();
console.log("本机时间：" + now.toString());
console.log("星期：" + ["日", "一", "二", "三", "四", "五", "六"][now.getDay()] + "　ISO：" + now.toISOString());

const FILES = ["market_latest.json", "picks_data.js", "night_data.js", "cyq_data.js", "daily_bars.js",
  "daily_bars_long.js", "events_data.js", "character_data.js", "fin_data.js", "h1_data.js", "sectors_data.js",
  "index_bars.js", "picks_log.json", "walkforward.json", "leftside_watch.json"];
console.log("\n文件".padEnd(24) + "大小".padStart(9) + "  mtime".padEnd(21) + "生成时间 / 末日");
FILES.forEach(f => {
  const p = path.join(ROOT, "data", f);
  if (!fs.existsSync(p)) { console.log(f.padEnd(24) + "（缺）"); return; }
  const st = fs.statSync(p), t = read(f);
  const gen = pick(t, /"gen":"[^"]+"/) || pick(t, /"generated":"[^"]+"/) || pick(t, /"updated":"[^"]+"/) || "";
  const last = pick(t, /"last":"[^"]+"/) || pick(t, /"barsLast":"[^"]+"/) || pick(t, /"date":"[^"]+"/) || "";
  console.log(f.padEnd(24) + (st.size / 1024).toFixed(0).padStart(7) + "KB  " +
    st.mtime.toISOString().slice(0, 19).padEnd(21) + gen + (last ? "  " + last : ""));
});
