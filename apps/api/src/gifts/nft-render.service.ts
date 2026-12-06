/**
 * NFT -> MP4 для розыгрышей (в Telegram уходит как GIF через sendAnimation).
 *
 * Выбор рендера (проверено на t.me/nft/PlushPepe-1):
 *   rlottie (rlottie-python) + Pillow -> кадры в ffmpeg через stdin (scripts/nft_render.py), без Chromium.
 *   Результат: 180 кадров (op-ip, полный цикл без повторного кадра), 720x720, 60 fps, H.264 yuv420p, crf 18,
 *   +faststart, без звука, 332 КБ, 8,6 с на 1 CPU. Chromium + lottie-web не взяли: ~170 МБ и тяжелее для 1 CPU.
 * Источник анимации: https://nft.fragment.com/gift/<slug>-<num>.lottie.json, фон берётся из .large.jpg.
 * Очередь: один рендер за раз, таймаут 120 с. Кеш по файлу: если mp4 уже есть, повторно не рисуем.
 * Нет python/rlottie/ffmpeg или рендер упал -> warn в лог, розыгрыш получает картинку (IMAGE + posterUrl).
 * Python задаётся NFT_PYTHON (по умолчанию python3), скрипт - NFT_RENDER_SCRIPT (по умолчанию scripts/nft_render.py).
 */
import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseNftLink } from '@fw/shared';
import { loadEnv } from '../config/env';
import { KeyedMutex } from '../common/mutex';
import { Errors } from '../common/errors';
import { isAllowedNftHost, type NftAttr } from './nft-import.core';
import { NftImportService } from './nft-import.service';

export type NftRenderStatus = 'rendering' | 'ready' | 'failed';

export interface NftGiveawayAttrs {
  title: string;
  num: number;
  model: NftAttr | null;
  backdrop: NftAttr | null;
  symbol: NftAttr | null;
  issued: string | null;
  sourceUrl: string;
}

export interface NftRenderResult {
  /** Ключ для опроса статуса: <slug>-<num> в нижнем регистре. */
  key: string;
  slug: string;
  num: number;
  status: NftRenderStatus;
  mp4Url: string | null;
  posterUrl: string | null;
  lottieUrl: string | null;
  attrs: NftGiveawayAttrs;
  error?: string;
}

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const MAX_DOWNLOAD = 5 * 1024 * 1024;
const RENDER_TIMEOUT_MS = 120_000;

@Injectable()
export class NftRenderService {
  private readonly logger = new Logger(NftRenderService.name);
  private readonly env = loadEnv();
  private readonly queue = new KeyedMutex();
  private readonly jobs = new Map<string, NftRenderResult>();
  private rendererWarned = false;

  constructor(private readonly nftImport: NftImportService) {}

  private get dir() {
    return join(this.env.DATA_DIR, 'uploads', 'nft');
  }

  private files(key: string) {
    return {
      mp4: join(this.dir, `${key}.mp4`),
      jpg: join(this.dir, `${key}.jpg`),
      json: join(this.dir, `${key}.json`),
      urls: { mp4: `/uploads/nft/${key}.mp4`, jpg: `/uploads/nft/${key}.jpg`, json: `/uploads/nft/${key}.json` },
    };
  }

  private script(): string | null {
    const candidates = [process.env.NFT_RENDER_SCRIPT, resolve(process.cwd(), 'scripts/nft_render.py'), resolve(__dirname, '../../../../scripts/nft_render.py'), resolve(__dirname, '../../scripts/nft_render.py')];
    return candidates.find((p): p is string => Boolean(p) && existsSync(p as string)) ?? null;
  }

  private async download(url: string): Promise<Buffer> {
    if (!isAllowedNftHost(url)) throw Errors.validation('Адрес не разрешён');
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: ctrl.signal });
      if (!isAllowedNftHost(res.url || url)) throw Errors.validation('Адрес не разрешён');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const len = Number(res.headers.get('content-length') ?? 0);
      if (len > MAX_DOWNLOAD) throw new Error('файл больше 5 МБ');
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_DOWNLOAD) throw new Error('файл больше 5 МБ');
      return buf;
    } finally {
      clearTimeout(t);
    }
  }

  private async attrs(link: string, slug: string, num: number): Promise<NftGiveawayAttrs> {
    try {
      const n = await this.nftImport.fetchNft(link);
      return { title: n.title, num: n.num, model: n.model, backdrop: n.backdrop, symbol: n.symbol, issued: n.issued, sourceUrl: n.sourceUrl };
    } catch (err) {
      this.logger.warn({ msg: 'nft attrs fetch failed', slug, error: String((err as Error)?.message ?? err) });
      return { title: slug, num, model: null, backdrop: null, symbol: null, issued: null, sourceUrl: `https://t.me/nft/${slug}-${num}` };
    }
  }

  /** Скачать Lottie и картинку (если их ещё нет). Ошибка Lottie не фатальна: останется картинка. */
  private async fetchSources(slug: string, num: number, key: string) {
    const f = this.files(key);
    await mkdir(this.dir, { recursive: true });
    const base = `https://nft.fragment.com/gift/${slug.toLowerCase()}-${num}`;
    if (!existsSync(f.jpg)) {
      const buf = await this.download(`${base}.large.jpg`).catch(() => null);
      if (buf) await writeFile(f.jpg, buf);
    }
    if (!existsSync(f.json)) {
      const buf = await this.download(`${base}.lottie.json`).catch(() => null);
      if (buf) await writeFile(f.json, buf);
    }
    return { poster: existsSync(f.jpg) ? f.urls.jpg : null, lottie: existsSync(f.json) ? f.urls.json : null };
  }

  private runPython(lottie: string, poster: string, num: number, out: string): Promise<void> {
    const script = this.script();
    if (!script) return Promise.reject(new Error('scripts/nft_render.py не найден'));
    const py = process.env.NFT_PYTHON || 'python3';
    return new Promise((ok, fail) => {
      const child = spawn(py, [script, lottie, poster, String(num), out], { stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      child.stderr.on('data', (d) => (err = (err + String(d)).slice(-2000)));
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        fail(new Error('рендер дольше 120 с'));
      }, RENDER_TIMEOUT_MS);
      child.on('error', (e) => {
        clearTimeout(timer);
        fail(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && existsSync(out)) ok();
        else fail(new Error(err.trim().split('\n').pop() || `код ${code}`));
      });
    });
  }

  /** Полный рендер (ждёт результат). Повторный вызов для того же NFT отдаёт готовый файл. */
  async render(link: string): Promise<NftRenderResult> {
    const parsed = parseNftLink(link);
    if (!parsed) throw Errors.validation('Ссылка не похожа на NFT. Пример: https://t.me/nft/PlushPepe-1');
    const key = `${parsed.slug.toLowerCase()}-${parsed.num}`;
    const attrs = await this.attrs(link, parsed.slug, parsed.num);
    const result = await this.queue.run('nft-render', async () => {
      const f = this.files(key);
      const src = await this.fetchSources(parsed.slug, parsed.num, key);
      const base = { key, slug: parsed.slug, num: parsed.num, posterUrl: src.poster, lottieUrl: src.lottie, attrs };
      if (existsSync(f.mp4)) return { ...base, status: 'ready' as const, mp4Url: f.urls.mp4 };
      if (!src.lottie) {
        if (!src.poster) throw Errors.notFound('NFT');
        return { ...base, status: 'failed' as const, mp4Url: null, error: 'Анимация NFT недоступна, будет картинка' };
      }
      try {
        await this.runPython(f.json, src.poster ? f.jpg : '-', parsed.num, f.mp4);
        return { ...base, status: 'ready' as const, mp4Url: f.urls.mp4 };
      } catch (err) {
        const msg = String((err as Error)?.message ?? err);
        if (!this.rendererWarned) {
          this.rendererWarned = true;
          this.logger.warn({ msg: 'nft render unavailable, using poster (install python3 rlottie-python pillow ffmpeg)', error: msg });
        }
        return { ...base, status: 'failed' as const, mp4Url: null, error: 'Не удалось собрать анимацию, будет картинка' };
      }
    });
    this.jobs.set(key, result);
    return result;
  }

  /** Предпросмотр: картинка и характеристики сразу, анимация дорисовывается в фоне (опрос через status). */
  async preview(link: string): Promise<NftRenderResult> {
    const parsed = parseNftLink(link);
    if (!parsed) throw Errors.validation('Ссылка не похожа на NFT. Пример: https://t.me/nft/PlushPepe-1');
    const key = `${parsed.slug.toLowerCase()}-${parsed.num}`;
    const done = this.jobs.get(key);
    if (done && done.status !== 'rendering') return done;
    const f = this.files(key);
    const attrs = await this.attrs(link, parsed.slug, parsed.num);
    const src = await this.fetchSources(parsed.slug, parsed.num, key);
    if (!src.poster && !src.lottie) throw Errors.notFound('NFT');
    const pending: NftRenderResult = { key, slug: parsed.slug, num: parsed.num, status: existsSync(f.mp4) ? 'ready' : 'rendering', mp4Url: existsSync(f.mp4) ? f.urls.mp4 : null, posterUrl: src.poster, lottieUrl: src.lottie, attrs };
    this.jobs.set(key, pending);
    if (pending.status === 'rendering') void this.render(link).catch((err) => this.jobs.set(key, { ...pending, status: 'failed', error: String((err as Error)?.message ?? err) }));
    return pending;
  }

  status(key: string): NftRenderResult | null {
    return this.jobs.get(key.toLowerCase()) ?? null;
  }

  /** Поля розыгрыша из результата рендера: MP4 как GIF, иначе картинка. */
  static giveawayFields(r: NftRenderResult) {
    const media = r.mp4Url ? { mediaUrl: r.mp4Url, mediaType: 'GIF' as const } : r.posterUrl ? { mediaUrl: r.posterUrl, mediaType: 'IMAGE' as const } : { mediaUrl: null, mediaType: null };
    return { ...media, nftSlug: r.slug, nftNumber: r.num, nftAttrsJson: JSON.stringify(r.attrs), nftLottieUrl: r.lottieUrl, nftPosterUrl: r.posterUrl, tgFileId: null as string | null };
  }
}
