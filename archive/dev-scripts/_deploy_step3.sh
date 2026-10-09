#!/bin/bash
# 步骤 3：解压覆盖（必须排除 data/）
echo "=== 步骤3 解压覆盖 ==="
echo "解压前 data 文件数: $(find /opt/dashboard/data -type f | wc -l)"
cd /opt/dashboard || exit 1
unzip -o -q /opt/dashboard-deploy-new.zip -x 'data/*'
echo "unzip 退出码: $?"
echo "解压后 data 文件数: $(find /opt/dashboard/data -type f | wc -l)  （应与解压前一致/或略多）"
echo "--- 关键文件时间戳（应为刚刚） ---"
ls -l --time-style=+%Y-%m-%d\ %H:%M:%S server.js public/sw.js src/server/close_chain.js
echo "sw.js 版本: $(grep -oE 'dsh-shell-v[0-9]+' public/sw.js | head -1)"
echo "--- 抽查几个本次改过的文件是否落地 ---"
for f in src/core/picks_build.js src/core/leftside_core.js public/js/picks_side_view.js public/js/ui_core.js public/js/render_table.js test/test_picks_bfguard.js; do
  if [ -f "$f" ]; then echo "  有 $f ($(stat -c '%y' "$f" | cut -d. -f1))"; else echo "  缺 $f"; fi
done
echo "--- 关键判据：picks_build 里的 bf 守卫 ---"
grep -c 'prev.bf !== true' src/core/picks_build.js
echo "--- leftside_core 里的并集瘦身 ---"
grep -c 'codes.push(r.code)' src/core/leftside_core.js
