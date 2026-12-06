# syntax=docker/dockerfile:1.7
# Один образ: сборка shared → webapp → admin → api, затем NestJS раздаёт статику.
# Один процесс = один инстанс юзербота (НЕ масштабировать горизонтально).

############################
# 1. База с pnpm
############################
FROM node:20-alpine AS base
RUN apk add --no-cache openssl libc6-compat
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable && corepack prepare pnpm@9.12.3 --activate
WORKDIR /repo

############################
# 2. Сборка
############################
FROM base AS build
# Сначала только манифесты — слой зависимостей кешируется между сборками.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/webapp/package.json apps/webapp/
COPY apps/admin/package.json apps/admin/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# Изолированный production-набор api (только prod-зависимости + workspace-пакеты).
RUN pnpm --filter @fw/api deploy --prod /out \
 && cd /out \
 && ./node_modules/.bin/prisma generate --schema prisma/schema.prisma

############################
# 3. Runtime
############################
FROM node:20-alpine AS runtime
RUN apk add --no-cache openssl tini su-exec wget ffmpeg python3
# Анимация NFT для розыгрышей: rlottie (Lottie → кадры) + ffmpeg (→ MP4). Если колесо rlottie под musl
# недоступно, сборка не падает: сервис пишет warn и ставит картинку NFT вместо анимации.
RUN python3 -m venv /opt/nftenv \
 && /opt/nftenv/bin/pip install --no-cache-dir pillow \
 && (/opt/nftenv/bin/pip install --no-cache-dir rlottie-python || echo 'rlottie недоступен: NFT будут без анимации')
ENV NFT_PYTHON=/opt/nftenv/bin/python
# Bothost: /app при запуске подменяется исходниками из Git (bind mount), постоянный только /app/data.
# Поэтому код и сборка лежат в /usr/src/app, а база, загрузки, бэкапы и ключ сессии — в /app/data.
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data \
    WEBAPP_DIST=/usr/src/app/public/webapp \
    ADMIN_DIST=/usr/src/app/public/admin \
    NODE_OPTIONS=--max-old-space-size=384
WORKDIR /usr/src/app

COPY --from=build --chown=node:node /out ./
COPY --from=build --chown=node:node /repo/apps/webapp/dist ./public/webapp
COPY --from=build --chown=node:node /repo/apps/admin/dist ./public/admin
COPY docker/entrypoint.sh /entrypoint.sh
# Скрипты NFT: анимация розыгрышей (Lottie → MP4) и иконка приза без фона
COPY --chown=node:node scripts/nft_render.py ./scripts/nft_render.py
COPY --chown=node:node scripts/nft_nobg.py ./scripts/nft_nobg.py
ENV NFT_RENDER_SCRIPT=/usr/src/app/scripts/nft_render.py
ENV NFT_NOBG_SCRIPT=/usr/src/app/scripts/nft_nobg.py

# tr убирает CRLF, если файл правили через веб-редактор Bothost.
RUN tr -d '\r' < /entrypoint.sh > /entrypoint.fixed && mv /entrypoint.fixed /entrypoint.sh \
 && chmod +x /entrypoint.sh && mkdir -p /app/data && chown node:node /app/data && chmod 777 /app/data

VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1

# tini — корректная доставка SIGTERM до node (graceful shutdown юзербота).
# Entrypoint стартует от root только чтобы выставить права на том /app/data,
# затем понижает привилегии до пользователя node через su-exec.
ENTRYPOINT ["/sbin/tini", "--", "sh", "/entrypoint.sh"]
CMD ["node", "dist/main.js"]
