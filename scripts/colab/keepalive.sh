#!/usr/bin/env bash
# Фоновый трафик каждые 60 с: проверка /health и короткая запись в лог.
PORT="${PORT:-3000}"
while true; do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://localhost:$PORT/health" || echo 000)
  echo "[$(date '+%F %T')] health $CODE"
  sleep 60
done
