#!/usr/bin/env bash
cd "$(dirname "$0")/../.."
for n in bot keepalive tunnel; do
  f=scripts/colab/$n.pid
  if [ -f "$f" ] && kill -0 "$(cat "$f")" 2>/dev/null; then echo "$n: работает (PID $(cat "$f"))"; else echo "$n: не запущен"; fi
done
curl -s --max-time 5 "http://localhost:${PORT:-3000}/health" && echo || echo "health: нет ответа"
echo '--- последние строки logs/bot.log'
tail -n 15 logs/bot.log 2>/dev/null || true
