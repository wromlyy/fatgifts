import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/**
 * Раздача собранных SPA из одного процесса:
 *   /admin/*  -> apps/admin/dist
 *   /*        -> apps/webapp/dist (Mini App)
 * Пути /api, /bot, /health, /uploads не перехватываются SPA-фолбэком.
 */
const RESERVED = /^\/(api|bot|health|uploads)(\/|$)/;

export function resolveStaticDir(envVar: string, fallbacks: string[]): string | undefined {
  const candidates = [process.env[envVar], ...fallbacks].filter(Boolean) as string[];
  return candidates.map((p) => resolve(p)).find((p) => existsSync(join(p, 'index.html')));
}

/**
 * Собранные js/css: сжаты один раз при старте и отдаются из памяти. Без этого каждый новый игрок
 * тянул бы с диска и по сети 600 КБ вместо 150. Имена содержат хеш, поэтому кеш в браузере вечный.
 */
function bundle(dir: string) {
  const assets = join(dir, 'assets');
  const files = new Map<string, { type: string; br: Buffer; gzip: Buffer }>();
  for (const name of existsSync(assets) ? readdirSync(assets) : []) {
    const type = name.endsWith('.js') ? 'text/javascript; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : null;
    if (!type) continue;
    const raw = readFileSync(join(assets, name));
    files.set(`/assets/${name}`, { type, br: brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }), gzip: gzipSync(raw, { level: 9 }) });
  }
  return (req: Request, res: Response, next: NextFunction) => {
    const file = req.method === 'GET' && !req.headers.range ? files.get(req.path) : undefined;
    const encoding = file && (req.acceptsEncodings('br') || req.acceptsEncodings('gzip'));
    if (!file || !encoding) return next();
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(encoding === 'br' ? file.br : file.gzip);
  };
}

export function mountStatic(app: INestApplication, dataDir: string) {
  const http = app.getHttpAdapter().getInstance() as express.Express;

  const webappDir = resolveStaticDir('WEBAPP_DIST', [
    join(__dirname, '..', 'public', 'webapp'),
    join(__dirname, '..', '..', 'webapp', 'dist'),
  ]);
  const adminDir = resolveStaticDir('ADMIN_DIST', [
    join(__dirname, '..', 'public', 'admin'),
    join(__dirname, '..', '..', 'admin', 'dist'),
  ]);

  // Локальный фолбэк для медиа, когда S3 не настроен (только dev / аварийно).
  const uploadsDir = join(dataDir, 'uploads');
  if (existsSync(uploadsDir)) {
    http.use('/uploads', express.static(uploadsDir, { maxAge: '7d', index: false }));
  }

  const assetOpts = {
    index: false,
    setHeaders(res: Response, filePath: string) {
      // Хешированные ассеты кешируются навсегда, index.html — никогда.
      if (/[.-][A-Za-z0-9_-]{8,}\.(js|css|woff2?|png|svg|webp)$/.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (/\.(png|jpg|svg|webp)$/.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=86400'); // картинки призов: не переспрашивать при каждом входе
      }
    },
  };

  const sendIndex = (dir: string) => {
    const html = readFileSync(join(dir, 'index.html'));
    return (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(html);
    };
  };

  if (adminDir) {
    http.use('/admin', bundle(adminDir), express.static(adminDir, assetOpts));
    // /admin → /admin/: относительные пути ассетов админки считаются от каталога.
    http.get('/admin', (req: Request, res: Response, next: NextFunction) => {
      if (req.path !== '/admin') return next();
      const q = req.url.indexOf('?');
      res.redirect(301, `/admin/${q >= 0 ? req.url.slice(q) : ''}`);
    });
    http.get(/^\/admin(\/.*)?$/, sendIndex(adminDir));
  }

  if (webappDir) {
    const files = [bundle(webappDir), express.static(webappDir, assetOpts)];
    // Запросы API мимо статики: иначе на каждый из них сервер ищет файл на диске.
    for (const handler of files) http.use((req: Request, res: Response, next: NextFunction) => (RESERVED.test(req.path) ? next() : handler(req, res, next)));
    const index = sendIndex(webappDir);
    http.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (RESERVED.test(req.path) || req.path.startsWith('/admin')) return next();
      index(req, res);
    });
  }

  return { webappDir, adminDir };
}
