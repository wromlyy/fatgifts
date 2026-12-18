#!/bin/sh
# Точка входа контейнера: права на том → проверка тома → миграции → seed → сервер.
set -eu

DATA_DIR="${DATA_DIR:-/app/data}"
# База по умолчанию — в постоянной папке данных.
export DATABASE_URL="${DATABASE_URL:-file:$DATA_DIR/app.db}"
APP_DIR="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"

log() {
  # Структурный лог в stdout в том же формате, что и приложение.
  printf '{"ts":"%s","level":"%s","context":"Entrypoint","msg":"%s"}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2"
}

# 1. Если стартовали от root — выставляем права на постоянный том и понижаем привилегии.
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  chown -R node:node "$DATA_DIR" 2>/dev/null || log warn "cannot chown $DATA_DIR, continuing"
  # Bothost монтирует том с хоста: если пользователь node туда писать не может — остаёмся root,
  # иначе SQLite не создастся и данные не сохранятся.
  if su-exec node sh -c "touch '$DATA_DIR/.write-test' && rm -f '$DATA_DIR/.write-test'" 2>/dev/null; then
    exec su-exec node "$0" "$@"
  fi
  log warn "$DATA_DIR is not writable by node, running as root"
fi

# 2. Том должен быть доступен на запись, иначе SQLite и бэкапы не работают.
if ! touch "$DATA_DIR/.write-test" 2>/dev/null; then
  log error "$DATA_DIR is not writable. Mount a persistent volume at $DATA_DIR"
  exit 1
fi
rm -f "$DATA_DIR/.write-test"
mkdir -p "$DATA_DIR/uploads" "$DATA_DIR/backups"

# 3. Маркер тома: если после рестарта/передеплоя firstBoot меняется — том НЕ постоянный.
if [ ! -f "$DATA_DIR/.volume-id" ]; then
  date -u +%Y-%m-%dT%H:%M:%SZ > "$DATA_DIR/.volume-id"
  log warn "fresh data volume initialised (firstBoot=$(cat "$DATA_DIR/.volume-id")). If you see this after every deploy, $DATA_DIR is NOT persistent"
else
  log info "data volume ok (firstBoot=$(cat "$DATA_DIR/.volume-id"))"
fi

# 3b. Перенос со старого пути (/data) — если база там есть, а в новой папке ещё нет.
DB_FILE="${DATABASE_URL#file:}"
if [ "$DB_FILE" != "$DATABASE_URL" ] && [ ! -f "$DB_FILE" ] && [ -f /data/app.db ] && [ "$DATA_DIR" != "/data" ]; then
  log warn "moving database from /data to $DATA_DIR"
  cp -a /data/app.db "$DB_FILE"
  [ -f /data/.session-key ] && cp -a /data/.session-key "$DATA_DIR/.session-key"
  [ -d /data/uploads ] && cp -a /data/uploads/. "$DATA_DIR/uploads/" 2>/dev/null || true
fi
log info "database: $DATABASE_URL"

cd /usr/src/app 2>/dev/null || cd "$APP_DIR"

# 3c. Том стёрт (база пропала) — достаём последний бэкап из закреплённого сообщения в Telegram.
if [ "$DB_FILE" != "$DATABASE_URL" ] && [ ! -f "$DB_FILE" ] && [ -n "${BOT_TOKEN:-}" ] && [ -f dist/cli/restore-backup.js ]; then
  log warn "database file missing: trying to restore from Telegram backup"
  node dist/cli/restore-backup.js || { log error "restore failed, not starting with an empty database"; exit 1; }
fi

# 4. Миграции (идемпотентно: применяются только новые).
log info "prisma migrate deploy"
./node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma

# 5. Идемпотентный seed (появляется на Этапе 2).
if [ -f dist/seed/seed.js ]; then
  log info "running idempotent seed"
  node dist/seed/seed.js
fi

log info "starting application"
exec "$@"
