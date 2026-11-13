/* =============================================================================
 * table_export.js — 「把当前视图导出成表」的**唯一实现**（2026-11-13 从 limitup_ui.js 抽出）
 *
 * 为什么抽出来：/lhb 与 /limitup 都要「复制 TSV / 导出 CSV（含表头与生效筛选）」。
 *   两页各写一份 csvCell/toTsv/clipboard 必然漂（本仓在 sort_registry / pw_policy 上吃过这个亏），
 *   所以这里做**唯一实现**：`limitup_ui.js` 与 `lhb_ops.js` 都只调 `window.TableExport.*`。
 *
 * 口径：
 *   · `tableRows(tbl)` 读**当前 DOM** —— 列显隐（inline display:none 的列跳过）、拖动后的列序、
 *     排序后的行序都自动生效（"导出你看到的"）。
 *   · 表头摘掉排序箭头（▼▲）与拖序手柄（⋮）；单元格摘掉徽章（`.tag`）与手机端行内补充
 *     （`.mob-sub/.mob-rsn/.mob-org`——它们是窄屏把代码/原因/机构压进名称格的副本，桌面导出不该重复）。
 *   · CSV 用 CRLF、导出时加 BOM（Excel 直开中文不乱码）；TSV 把单元格里的制表/换行压成空格。
 *   · 本文件**不自动执行任何 DOM 操作**（纯函数 + 点击时才访问 document）⇒ vm 里可直接单测。
 * ==========================================================================*/
(function () {
  "use strict";

  /** CSV 单元格：含逗号 / 引号 / 换行才加引号，引号翻倍。 */
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /** 二维数组 → CSV 文本（**无 BOM**；BOM 在导出时加，见 `csvWithBom`）。 */
  function toCsv(rows) { return (rows || []).map(function (r) { return (r || []).map(csvCell).join(","); }).join("\r\n"); }
  function csvWithBom(rows) { return "\ufeff" + toCsv(rows); }
  /** 二维数组 → TSV（把单元格里的制表/换行压成空格，否则粘到表格里会串行）。 */
  function toTsv(rows) {
    return (rows || []).map(function (r) {
      return (r || []).map(function (v) { return String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ").trim(); }).join("\t");
    }).join("\n");
  }

  /** 单元格文本：摘掉徽章 / 手机行内副本 / 涨停原因前的补白（原因本身保留）。 */
  function cellText(td) {
    if (!td) return "";
    var c = td.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll(".tag, .mob-sub, .mob-rsn, .mob-org"), function (t) {
      if (t.parentNode) t.parentNode.removeChild(t);
    });
    /* 名称格里「涨停原因」是块级：直接 textContent 会与名称粘成「日出东方“东方系”+光伏」⇒ 补一个空格 */
    Array.prototype.forEach.call(c.querySelectorAll(".rsn"), function (n) { n.textContent = " " + (n.textContent || ""); });
    return String(c.textContent || "").replace(/\s+/g, " ").trim();
  }
  /** 当前可见列的下标（inline display:none 的列 = 被「⚙ 列」关掉，不进导出）。 */
  function visibleIdx(tbl) {
    var ths = tbl.querySelectorAll("thead th"), out = [];
    Array.prototype.forEach.call(ths, function (th, i) { if (th.style.display !== "none") out.push(i); });
    return out;
  }
  /** 当前视图 → 二维数组（第一行是表头）。空态行不进导出。 */
  function tableRows(tbl) {
    if (!tbl) return [];
    var idx = visibleIdx(tbl), ths = tbl.querySelectorAll("thead th"), rows = [];
    rows.push(idx.map(function (i) { return String(ths[i].textContent || "").replace(/[▼▲⋮]/g, "").trim(); }));
    Array.prototype.forEach.call(tbl.querySelectorAll("tbody tr"), function (tr) {
      var tds = tr.querySelectorAll("td");
      if (tds.length === 1 && tds[0].classList.contains("empty")) return;
      rows.push(idx.map(function (i) { return cellText(tds[i]); }));
    });
    return rows;
  }

  /** 文件名时间戳（本地时区，到分钟）。 */
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
  }
  function download(name, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || "text/csv;charset=utf-8" });
      var a = document.createElement("a"), url = URL.createObjectURL(blob);
      a.href = url; a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 0);
      return true;
    } catch (e) { return false; }
  }
  function legacyCopy(text) {
    try {
      var t = document.createElement("textarea");
      t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(t);
      return !!ok;
    } catch (e) { return false; }
  }
  function copyText(text) {
    if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  window.TableExport = { csvCell: csvCell, toCsv: toCsv, csvWithBom: csvWithBom, toTsv: toTsv,
    cellText: cellText, visibleIdx: visibleIdx, tableRows: tableRows,
    stamp: stamp, download: download, copyText: copyText };
})();
