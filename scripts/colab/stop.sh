#!/usr/bin/env bash
cd "$(dirname "$0")/../.."
touch scripts/colab/.stopping
for n in keepalive tunnel bot; do
  f=scripts/colab/$n.pid
  if [ -f "$f" ]; then kill "$(cat "$f")" 2>/dev/null || true; rm -f "$f"; fi
done
pkill -f 'apps/api/dist/main.js' 2>/dev/null || true
sleep 1
rm -f scripts/colab/.stopping
echo 'Бот остановлен.'
