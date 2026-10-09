#!/bin/bash
# 精确重测：只看 ./data/ 下的文件（避免把 data_root.js / src/*/data/* 误算）
Z=/opt/dashboard-deploy.zip
t() {  # $1=标签 $2...=unzip 参数
  local label="$1"; shift
  rm -rf /tmp/uzP && mkdir /tmp/uzP && cd /tmp/uzP || exit 1
  unzip -o -q "$Z" "$@" 2>/dev/null
  local n; n=$(find ./data -type f 2>/dev/null | wc -l)
  echo "$label ⇒ ./data/ 下文件数 = $n"
  find ./data -type f 2>/dev/null | sed 's|^\./||' | head -6 | sed 's/^/    /'
  rm -rf /tmp/uzP
}
echo "=== 精确语义（只看 ./data/） ==="
t "① 旧写法 -x 'data/*'          " -x 'data/*'
t "② 新写法 -x 'data/**'         " -x 'data/**'
t "③ 只列 3 个入版本文件（单独一条命令）" 'data/presets.js' 'data/us_data.js' 'data/futures_data.js'
