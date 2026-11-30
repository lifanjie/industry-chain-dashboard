/* chain_ind.js — 取东财行业 `f100` + 上市日 `f26`（`ulist.np`）的**唯一实现**（2026-11-15 从 chain_fill 抽出）
 * 为什么抽出来：① `chain_fill.js` 顶到长度棘轮上限，止损那 3 行塞不进去；② 这一步是**唯一**直接打东财
 *   `push2` 的链内取数，独立出来后"上游被掐时怎么止损"只看这一处。
 * ★ 止损（2026-11-15）：东财 push2 被掐时这里会连挂 3 次 × 30s（实测整步 64.6s、本轮不写盘）——
 *   走 `shared/upstream_backoff.js`：冷却期内**直接失败**，不把重试窗口再烧一遍（结论不变、时间省掉）。
 */
"use strict";
const BK = require("../shared/upstream_backoff.js");

const num = v => { const n = Number(v); return isFinite(n) ? n : null; };
/** 进程级冷却器：同一次链跑里的 2/3 次重试会立刻失败。 */
const BO = BK.createBackoff({ baseMs: 60000, maxMs: 600000 });

/**
 * @param {string[]} codes 6 位代码
 * @param {(url:string)=>Promise<any>} getJson 注入的 HTTP（唯一发请求的地方仍在调用方）
 */
async function fetchInd(codes, getJson, known) {
  /* ★ 2026-11-29：榜单自带的行业（push2ex `hybk`）先用 —— push2 被掐时旧实现整轮中止（实测 11-26/11-27 两天全丢）。
   *   `known[code]` 有值就**一个请求都不发**（`list` 无从得知 ⇒ null，调用方按「取不到上市日」如实拒收）。 */
  const out = {}, kn = known || {}, need = [];
  (codes || []).forEach(c => { if (kn[c]) out[c] = { ind: String(kn[c]), name: "", mc: null, list: null }; else need.push(c); });
  if (!need.length) return out;
  if (BO.cooling()) throw new Error("东财行业接口冷却中（还剩 " + Math.round(BO.remainingMs() / 1000) + "s），本轮不重试");
  for (let i = 0; i < need.length; i += 200) {
    const chunk = need.slice(i, i + 200);
    const ids = chunk.map(c => (/^6/.test(c) ? "1." : "0.") + c).join(",");
    let j = null;
    try { j = await getJson("https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f12,f14,f100,f20,f26&secids=" + ids); BO.ok(); }
    catch (e) { BO.fail(); throw e; }
    ((j && j.data || {}).diff || []).forEach(x => {
      const d = String(x.f26 || "");
      out[String(x.f12)] = { ind: String(x.f100 || ""), name: String(x.f14 || ""), mc: num(x.f20),
        list: /^\d{8}$/.test(d) ? (d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6, 8)) : null };
    });
  }
  return out;
}

module.exports = { fetchInd, _bo: BO };
