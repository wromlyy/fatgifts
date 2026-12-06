#!/usr/bin/env bash
# Перезапуск бота при падении: пауза 5 с между попытками. Останавливается через stop.sh.
cd "$(dirname "$0")/../.."
trap 'kill "${CHILD:-0}" 2>/dev/null; exit 0' TERM INT
while true; do
  echo "[$(date '+%F %T')] старт бота"
  node apps/api/dist/main.js &
  CHILD=$!
  wait "$CHILD"
  CODE=$?
  [ -f scripts/colab/.stopping ] && exit 0
  echo "[$(date '+%F %T')] бот завершился с кодом $CODE, перезапуск через 5 с"
  sleep 5
done
