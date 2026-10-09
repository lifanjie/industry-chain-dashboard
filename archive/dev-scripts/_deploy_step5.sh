#!/bin/bash
# 步骤 5：三条验证 + sw.js 版本比对
echo "=== step5 verify ==="
echo "local_8008: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8008/)   (expect 302)"
echo "public_cn : $(curl -s -o /dev/null -w '%{http_code}' https://lifanjie.cn/)   (expect 200)"
echo "sw_local  : $(grep -oE 'dsh-shell-v[0-9]+' /opt/dashboard/public/sw.js | head -1)"
echo "sw_public : $(curl -s https://lifanjie.cn/sw.js | grep -oE 'dsh-shell-v[0-9]+' | head -1)"
echo "sw_file_via_http: $(curl -s -o /dev/null -w '%{http_code}' https://lifanjie.cn/sw.js)"
echo "login_page: $(curl -s -o /dev/null -w '%{http_code}' https://lifanjie.cn/login)"
echo "--- health (anon, expect 401) ---"
echo "health_anon: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8008/api/health)"
echo "--- 关键静态资源（登录页白名单内，应 200） ---"
for u in /auth.css /pw_policy.js /dashboard.css; do echo "  $u -> $(curl -s -o /dev/null -w '%{http_code}' https://lifanjie.cn$u)"; done
echo "--- 本次修的东西是否可被服务读到 ---"
echo "ui_core has filterOK: $(curl -s https://lifanjie.cn/ui_core.js | grep -c 'function filterOK')"
echo "picks_side_view has pkSelRows: $(curl -s https://lifanjie.cn/picks_side_view.js | grep -c 'pkSelRows')"
echo "--- 进程与内存 ---"
PID=$(systemctl show dashboard.service -p MainPID --value)
grep -E 'VmRSS|VmSwap' /proc/$PID/status 2>/dev/null
free -m | awk '/Mem:/{print "avail="$7"MB"}'
echo "NRestarts: $(systemctl show dashboard.service -p NRestarts --value)"
