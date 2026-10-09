#!/bin/bash
# 比对：包里"实为共享逻辑模块"的 data/ 文件 vs 生产现值
# 判据：字节数/哈希不同 ⇒ 生产缺这次发布的内容（这些文件入版本、不是生成物）
PKG=/opt/dashboard-deploy-new.zip
TMP=/tmp/dsh_pkgcmp
rm -rf "$TMP"; mkdir -p "$TMP"
unzip -o -q "$PKG" -d "$TMP" 'data/*' 2>/dev/null
echo "=== 源码类 data/ 文件比对（包 vs 生产）==="
for f in presets.js us_data.js futures_data.js fin_data.js h1_data.js character_data.js daily_bars.js events_data.js sectors_data.js cyq_data.js; do
  P="$TMP/data/$f"; L="/opt/dashboard/data/$f"
  if [ ! -f "$P" ]; then echo "  $f : 包内没有"; continue; fi
  if [ ! -f "$L" ]; then echo "  $f : 生产缺失 ⇒ 需要同步"; continue; fi
  LH=$(sha256sum "$L" | cut -c1-12); PH=$(sha256sum "$P" | cut -c1-12)
  if [ "$LH" = "$PH" ]; then echo "  $f : 相同 ($LH)"; else echo "  $f : **不同** 生产=$LH 包=$PH  生产$(stat -c%s "$L")B/包$(stat -c%s "$P")B"; fi
done
echo "=== 生成物（**不该**同步，仅确认其存在）==="
for f in picks_data.js picks_log.json daily_bars_long.js cyq_bars_long.js walkforward.json; do
  if [ -f "/opt/dashboard/data/$f" ]; then echo "  $f : 在（$(stat -c%s "/opt/dashboard/data/$f")B）"; else echo "  $f : 无"; fi
done
