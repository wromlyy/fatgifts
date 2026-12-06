import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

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
      if (/[.-][A-Za-z0-9_-]{8,}\.(js|css|woff2|png|svg|webp)$/.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  };

  const sendIndex = (dir: string) => (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(join(dir, 'index.html'));
  };

  if (adminDir) {
    http.use('/admin', express.static(adminDir, assetOpts));
    // /admin → /admin/: относительные пути ассетов админки считаются от каталога.
    http.get('/admin', (req: Request, res: Response, next: NextFunction) => {
      if (req.path !== '/admin') return next();
      const q = req.url.indexOf('?');
      res.redirect(301, `/admin/${q >= 0 ? req.url.slice(q) : ''}`);
    });
    http.get(/^\/admin(\/.*)?$/, sendIndex(adminDir));
  }

  if (webappDir) {
    http.use(express.static(webappDir, assetOpts));
    http.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (RESERVED.test(req.path) || req.path.startsWith('/admin')) return next();
      sendIndex(webappDir)(req, res);
    });
  }

  return { webappDir, adminDir };
}
