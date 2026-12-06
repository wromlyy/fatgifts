#!/usr/bin/env bash
# Запуск бота в Google Colab: установка, сборка, миграции и фоновый запуск с автоперезапуском.
#   bash scripts/colab/start.sh            — polling (без домена, работает только бот и /admin в боте)
#   TUNNEL=1 bash scripts/colab/start.sh   — плюс cloudflared https-туннель: Mini App и веб-админка
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
mkdir -p logs
export PORT="${PORT:-3000}"
export DATA_DIR="${DATA_DIR:-$ROOT/data}"
export NODE_ENV="${NODE_ENV:-production}"
export BOT_MODE="${BOT_MODE:-polling}"
mkdir -p "$DATA_DIR"
export DATABASE_URL="${DATABASE_URL:-file:$DATA_DIR/app.db}"

if [ -f scripts/colab/bot.pid ] && kill -0 "$(cat scripts/colab/bot.pid)" 2>/dev/null; then
  echo "Бот уже запущен (PID $(cat scripts/colab/bot.pid)). Остановить: bash scripts/colab/stop.sh"
  exit 0
fi

# Node 20+ и pnpm
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  echo "Ставлю Node 20…"
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null
  apt-get install -y nodejs >/dev/null
fi
corepack enable >/dev/null 2>&1 || npm i -g corepack >/dev/null
corepack prepare pnpm@9.12.3 --activate >/dev/null

# Анимация NFT в розыгрышах: ffmpeg + rlottie (отдельное окружение). Без них — картинка NFT, бот не падает.
if ! command -v ffmpeg >/dev/null; then
  echo "Ставлю ffmpeg…"
  (apt-get update -qq && apt-get install -y ffmpeg) >> logs/install.log 2>&1 || echo "ffmpeg не поставился: NFT будут без анимации"
fi
NFTENV=/content/nftenv; [ -d /content ] || NFTENV="$ROOT/.nftenv"
if [ ! -x "$NFTENV/bin/python" ]; then
  echo "Ставлю rlottie для анимации NFT…"
  (python3 -m venv "$NFTENV" && "$NFTENV/bin/pip" install -q rlottie-python pillow) >> logs/install.log 2>&1 || echo "rlottie не поставился: NFT будут без анимации"
fi
[ -x "$NFTENV/bin/python" ] && export NFT_PYTHON="$NFTENV/bin/python"
export NFT_RENDER_SCRIPT="$ROOT/scripts/nft_render.py"

echo "Устанавливаю зависимости и собираю…"
pnpm install --frozen-lockfile >> logs/install.log 2>&1 || pnpm install >> logs/install.log 2>&1
pnpm build >> logs/install.log 2>&1
(cd apps/api && npx prisma migrate deploy --schema prisma/schema.prisma >> ../../logs/install.log 2>&1)
if grep -q '"seed"' apps/api/package.json; then pnpm --filter @fw/api run seed >> logs/install.log 2>&1 || true; fi

# Необязательный https-туннель (Mini App требует HTTPS)
if [ "${TUNNEL:-0}" = "1" ]; then
  if ! command -v cloudflared >/dev/null; then
    curl -fsSL -o /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
    chmod +x /usr/local/bin/cloudflared
  fi
  nohup cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" > logs/tunnel.log 2>&1 &
  echo $! > scripts/colab/tunnel.pid
  for _ in $(seq 1 30); do
    URL=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' logs/tunnel.log | head -1 || true)
    [ -n "$URL" ] && break
    sleep 1
  done
  if [ -n "${URL:-}" ]; then
    export WEBAPP_URL="$URL"
    export BOT_MODE=webhook
    export WEBHOOK_SECRET="${WEBHOOK_SECRET:-$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
    echo "Туннель: $URL (режим webhook)"
  else
    echo "Туннель не поднялся, остаюсь в polling. См. logs/tunnel.log"
  fi
fi

nohup bash scripts/colab/supervisor.sh > logs/bot.log 2>&1 &
echo $! > scripts/colab/bot.pid
nohup bash scripts/colab/keepalive.sh > logs/keepalive.log 2>&1 &
echo $! > scripts/colab/keepalive.pid
echo "Бот запущен в фоне (PID $(cat scripts/colab/bot.pid)), режим $BOT_MODE. Логи: tail -f logs/bot.log"
