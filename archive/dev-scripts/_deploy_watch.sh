#!/bin/bash
# 发布后监控：链进度 / 稳定性 / 内存 / OOM
echo "=== post-deploy watch ($(date '+%H:%M:%S')) ==="
echo "is-active: $(systemctl is-active dashboard.service)  MainPID: $(systemctl show dashboard.service -p MainPID --value)"
echo "NRestarts: $(systemctl show dashboard.service -p NRestarts --value)   <-- 必须仍为 0"
echo "ActiveEnterTimestamp: $(systemctl show dashboard.service -p ActiveEnterTimestamp --value)"
PID=$(systemctl show dashboard.service -p MainPID --value)
grep -E 'VmRSS|VmSwap' /proc/$PID/status 2>/dev/null
free -m | awk '/Mem:/{print "mem avail="$7"MB  used="$3"MB"}'
echo "--- 链进度（本进程日志里的 [n/m] 与 OK/SKIP/ERROR） ---"
journalctl -u dashboard --no-pager --since '-9 minutes' | grep -E '\[[0-9]+/[0-9]+\]|OK |SKIPPED|ERROR|失败|成功' | tail -16
echo "--- 有没有崩溃/堆溢出/OOM ---"
journalctl -u dashboard --no-pager --since '-12 minutes' | grep -icE 'ABRT|Ineffective mark-compacts|heap out of memory|core-dump' | sed 's/^/崩溃关键词命中行数: /'
dmesg -T 2>/dev/null | grep -i 'killed process' | tail -2
echo "--- 收盘链最近一次结果（服务写的台账） ---"
if [ -f /opt/dashboard/data/chain_last_run.json ]; then
  head -c 400 /opt/dashboard/data/chain_last_run.json; echo
fi
echo "--- 外网抽查 ---"
echo "login=$(curl -s -o /dev/null -w '%{http_code}' https://lifanjie.cn/login)  sw=$(curl -s https://lifanjie.cn/sw.js | grep -oE 'dsh-shell-v[0-9]+' | head -1)"
