/* =============================================================================
 * ai_picks_layer.js — 短线榜「连榜分层」：items[].streak / items[].layer 的唯一装配点
 *
 * 这一轮**只加分层**：不改排序权重、不改记分卡、不裁任何一层 —— 两层都原样返回，
 *   消费方按自己的策略选哪一层。streak 按 code 从 tracks.short.streak（连榜记录，唯一真相源）
 *   关联，与 verify.buckets 的外层键同源；关联不到 ⇒ null（判不了不猜）。
 *
 * 依据（实测读数，随日志逐日增长会漂；权威以同一次载荷里的 verify.buckets 为准）：
 *   · 连榜 1 天档：五个期限的净超额**全为负**（1 日 −0.03%/胜率 41.2% … 20 日 −2.66%/37.2%，n=609）
 *   · 连榜 2 天档：全期限为负（20 日 −4.63%/29.2%）
 *   · 连榜 3 天档：1 日 +0.52%（n=23、中位 +1.82%、胜率 65.2%、MAE −1.43），verify 判「有效」；
 *     但同档 3 日 −0.16%、5 日 −0.32%、10 日 +0.17%（胜率 45.0%）、20 日 −0.12% ⇒ 期限间不同向
 *   · 连榜 4+ 档：仅 3 条样本，全部期限判「样本不足」
 *
 * ⚠ 诚实边界（写进输出，不许被省略）：连榜 3 天档 n=23、非重叠窗口 2 < 12（G3）、
 *   结论对截止线不一致（G4）、日级配对未占优（G3），verifyLevel 仅 E2 ⇒ 这一分层是**线索**，
 *   不是已验证的结论；本文案不主张任何一层在历史上更优、或对未来更可靠。
 *
 * 为什么单独一个文件：ai_api.js 贴在 lint ② 的长度棘轮基线上（547 行、容差 5、现余 1）——
 *   热点文件只许拆分、不许加长（本仓既有做法，与 test_ai_signals.js 的成文理由同款）。
 * ==========================================================================*/
"use strict";

const LAYER_MIN_STREAK = 3;          // 分层线（= 连榜 3 天档；规则本身不含任何评分改动）
const L_FIRST = "首登观察";           // streak < 3（含首日与 2 天）
const L_ADMIT = "连榜准入";           // streak ≥ 3

/* tr.streak → { code: streak } 的映射按 tr 缓存（picksPayload 每次调用都会带同一个 tr） */
const _maps = new WeakMap();
function streakMap(tr) {
  let m = _maps.get(tr);
  if (!m) {
    m = {};
    (tr.streak || []).forEach(s => { if (s && s.code != null) m[s.code] = (s.streak == null ? null : s.streak); });
    _maps.set(tr, m);
  }
  return m;
}

/* items 附加字段（仅短线榜；中线榜返回空对象，字段一个都不加 —— 本轮没给中线做过分组读数） */
function attach(track, tr, x) {
  if (track !== "short") return {};
  const m = streakMap(tr);
  const s = Object.prototype.hasOwnProperty.call(m, x.code) ? m[x.code] : null;
  return { streak: s, layer: s == null ? null : (s >= LAYER_MIN_STREAK ? L_ADMIT : L_FIRST) };
}

/* 载荷级自描述：返回挂在 picksPayload 响应上的 { layer: {...} }（非短线 ⇒ 空对象，不发这个键） */
function docs(track, tr, items) {
  if (track !== "short") return {};
  const counts = {}; let unknown = 0;
  (items || []).forEach(x => { const k = x.layer == null ? "无法关联" : x.layer; if (k === "无法关联") unknown++; else counts[k] = (counts[k] || 0) + 1; });
  const vl = tr.verifyLevel || {};
  return {
    layer: {
      field: "items[].streak（连榜次数）与 items[].layer（" + L_FIRST + " / " + L_ADMIT + "）",
      rule: "连榜次数 streak ≥ " + LAYER_MIN_STREAK + " ⇒「" + L_ADMIT + "」；streak < " + LAYER_MIN_STREAK + " ⇒「" + L_FIRST + "」；" +
        "streak 关联不到 ⇒ 两者都不是（layer=null）。**两层都完整返回、不裁剪、不重排** —— 消费方自己选哪一层。" +
        "本字段只是把 verify.buckets 的分组维度（连榜次数）标到今日名单上，**不改任何选股逻辑**（排序权重、记分卡、准入阈值都没动）。",
      streakSource: "streak 按 code 从 tracks.short.streak（连榜记录）关联 —— 与 verify.buckets 外层键（1/2/3/4+）同源；连榜是**入选记录**，不是买入信号。",
      layerCounts: counts, layerUnknownN: unknown,
      evidence: "verify.buckets（按连榜次数分组）读数快照（随日志逐日增长会漂，权威以本载荷 verify.buckets 现值为准）：" +
        "连榜 1 天档五个期限净超额全为负（1 日 −0.03%/胜率 41.2% … 20 日 −2.66%/37.2%）；连榜 2 天档全期限为负（20 日 −4.63%/29.2%）；" +
        "连榜 3 天档 1 日 +0.52%（n=23、中位 +1.82%、胜率 65.2%）verdict「有效」，但同档 3/5/20 日为负、10 日仅 +0.17%（胜率 45.0%）；" +
        "连榜 4+ 档只有 3 条样本、全部期限判「样本不足」。",
      honestLimits: "⚠ 这是**线索，不是结论**：连榜 3 天档 n=23、非重叠窗口 2 < 12（G3；57 个交易日按 20 日期限折算）、" +
        "结论对截止线不一致（G4）、日级配对未占优（G3），榜单 verifyLevel 仅 " + (vl.grade || "E2") +
        "（" + (vl.why || "同左") + "）。本分层不主张任何一层「更优 / 更可靠」—— 它只回答" +
        "「按已有分组读数，这只票落在哪一档」，不回答「哪一档未来更好」。把它当筛选提示用可以，当收益依据用不行。"
    }
  };
}

module.exports = { attach, docs, LAYER_MIN_STREAK, L_FIRST, L_ADMIT };
