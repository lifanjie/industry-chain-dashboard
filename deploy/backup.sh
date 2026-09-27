#!/usr/bin/env bash
# =============================================================================
# backup.sh — 数据备份与轮转（部署在 /opt/dashboard，配合 cron 或手动执行）
#
# 备份什么（都是"重新抓要花时间/花钱"的东西）：
#   history/            每日快照存档（股性、多日对比、回测的基础）
#   character_data.js   股性三窗口
#   fin_data.js / h1_data.js   业绩（抓一次 3~6 分钟）
#   events_data.js      事件（解禁/披露/预告/龙虎榜/融资）
#   presets.js          股票池（研究成果本身）
#   positions.json / memo.json / users.json   持仓、多端配置、账号（**含隐私，注意存放位置**）
#   market_latest.json / daily_bars.js / sectors_data.js / backtest_data.js
#
# 不备份：server.js 等代码（用 git 或部署包管）、market_prev.json（可重建）
#
# 用法：
#   ./deploy/backup.sh              # 备份到 ./backups/，保留最近 14 份
#   ./deploy/backup.sh --keep 30    # 保留 30 份
#   ./deploy/backup.sh --dir /mnt/backup   # 备份到别处（建议挂载盘/对象存储）
#   ./deploy/backup.sh --no-secrets        # 不含 users.json / positions.json / memo.json
#
# cron 示例（每天 15:40，收盘数据生成之后）：
#   40 15 * * 1-5 cd /opt/dashboard && ./deploy/backup.sh >> /var/log/dsh-backup.log 2>&1
# =============================================================================
set -u
DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="$DIR/backups"
KEEP=14
WITH_SECRETS=1
while [ $# -gt 0 ]; do
  case "$1" in
    --keep) KEEP="$2"; shift 2;;
    --dir) OUT_DIR="$2"; shift 2;;
    --no-secrets) WITH_SECRETS=0; shift;;
    *) echo "未知参数：$1"; exit 1;;
  esac
done

mkdir -p "$OUT_DIR"
STAMP="$(date +%Y%m%d_%H%M)"
TMP="$OUT_DIR/.tmp_$STAMP"
mkdir -p "$TMP"

# 工程化 P4：生成数据在 data/，运行期台账仍在项目根（P4b 会把它们也挪进 data/）。
FILES="data/character_data.js data/fin_data.js data/h1_data.js data/events_data.js data/presets.js market_latest.json data/daily_bars.js data/sectors_data.js data/backtest_data.js data/history_recent.js"
[ "$WITH_SECRETS" = "1" ] && FILES="$FILES positions.json memo.json users.json"

copied=0
for f in $FILES; do
  if [ -s "$DIR/$f" ]; then cp -p "$DIR/$f" "$TMP/" && copied=$((copied+1)); fi
done
if [ -d "$DIR/data/history" ]; then
  mkdir -p "$TMP/history"
  cp -p "$DIR"/data/history/*.json "$TMP/history/" 2>/dev/null || true
fi

if [ "$copied" = "0" ]; then
  echo "[backup] ⚠ 没找到任何可备份文件（目录 $DIR 是否正确？）"
  rm -rf "$TMP"
  exit 1
fi

ARCHIVE="$OUT_DIR/dsh-backup-$STAMP.tar.gz"
tar -czf "$ARCHIVE" -C "$TMP" . && rm -rf "$TMP"
SIZE=$(du -h "$ARCHIVE" | cut -f1)
echo "[backup] ✓ $ARCHIVE（$SIZE，含 $copied 个文件 + history/$(ls "$DIR"/history/*.json 2>/dev/null | wc -l | tr -d ' ') 份存档，隐私文件：$([ "$WITH_SECRETS" = "1" ] && echo 含 || echo 不含)）"

# 轮转：只保留最近 KEEP 份
COUNT=$(ls -1 "$OUT_DIR"/dsh-backup-*.tar.gz 2>/dev/null | wc -l | tr -d ' ')
if [ "$COUNT" -gt "$KEEP" ]; then
  REMOVE=$((COUNT - KEEP))
  ls -1t "$OUT_DIR"/dsh-backup-*.tar.gz | tail -n "$REMOVE" | while read -r old; do
    rm -f "$old" && echo "[backup] 轮转删除 $(basename "$old")"
  done
fi
echo "[backup] 现有备份 $(( $(ls -1 "$OUT_DIR"/dsh-backup-*.tar.gz 2>/dev/null | wc -l | tr -d ' ') ))/$KEEP 份"
