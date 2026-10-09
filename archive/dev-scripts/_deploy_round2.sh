#!/bin/bash
# 第二轮证据：服务侧链的调度时钟 + 最近是否有新一轮
echo "=== timers ==="
systemctl list-timers 2>/dev/null | grep -iE 'dashboard|dsh|chain' | head -5
echo "=== dsh-picks 单元 ==="
systemctl list-timers dsh-picks.timer --no-pager 2>/dev/null | head -3
echo "=== 服务日志：最近的链级事件（15 分钟） ==="
journalctl -u dashboard --no-pager --since '-15 minutes' | grep -E '收盘链完成|\[chain\]|启动补算|快照|scheduled|未到' | tail -10
echo "=== 本进程启动以来的所有链完成行 ==="
journalctl -u dashboard --no-pager --since '2026-10-09 20:06:00' | grep -cE '收盘链完成'
echo "=== 全服务日志里链完成行（含更早） ==="
journalctl -u dashboard --no-pager --since '2026-10-09 19:00:00' | grep -E '收盘链完成' | tail -4
echo "=== 快照/链的调度源码里的钟点 ==="
grep -oE '"[0-9]{2}:[0-9]{2}"' /opt/dashboard/src/server/snapshot_schedule.js 2>/dev/null | head -6
grep -nE 'CHAIN_INTERVAL|chainEvery|每 [0-9]+ 分钟' /opt/dashboard/src/server/boot_timers.js 2>/dev/null | head -6
