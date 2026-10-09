#!/bin/bash
# 复核：本次修复在生产代码里是否真落地（直读文件，不经 HTTP）
echo "=== deployed code check ==="
cd /opt/dashboard || exit 1
echo "filterOK (段筛选合法性):        $(grep -c 'function filterOK' public/js/ui_core.js)"
echo "filterOK 被 applyUI 调用:       $(grep -c 'filterOK(v.filter' public/js/render_table.js)"
echo "pkSelRows (Select 码集):        $(grep -c 'pkSelRows' public/js/picks_side_view.js)"
echo "bf 守卫 (回填重跑):             $(grep -c 'prev.bf !== true' src/core/picks_build.js)"
echo "Select 瘦身 (mk + seen.has):    $(grep -c 'seen.has(r.code)' src/core/leftside_core.js)"
echo "builtAt (每日链跨天重置):        $(grep -c 'builtAt' public/js/dashboard_app.js)"
echo "tooltip 四态 (没有资金流数据):    $(grep -c '本行没有资金流数据' public/js/render_table.js)"
echo "flow-gap 解析 (< 6):            $(grep -c 'f.length < 6' src/server/history_backfill.js)"
echo "侧别表产业链列 (pkChainTxt):      $(grep -c 'pkChainTxt' public/js/picks_side_view.js)"
echo "monitor 链 (presets):           $(grep -c 'monitor' data/presets.js)"
echo "monitor SEG_TIER 登记:           $(grep -c 'monitor: {' data/presets.js)"
echo "--- nginx: 匿名轮询/是否 require_auth ---"
grep -riE 'auth_request|require|deny|allow .*127' /etc/nginx/conf.d/*.conf 2>/dev/null | head -4
echo "--- 站点根 HEAD（不带跟随） ---"
curl -s -I http://127.0.0.1:8008/ | head -3
echo "--- 服务日志尾部（启动自检） ---"
journalctl -u dashboard --no-pager -n 12 | tail -12
