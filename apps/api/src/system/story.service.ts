import { Injectable, Logger } from '@nestjs/common';
import type { User } from '@prisma/client';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { seasonOf } from '@fw/shared';
import { jwtSecret } from '../auth/auth.middleware';
import { svgToPng } from '../captcha/captcha-render';
import { hmacSha256, safeEqualHex } from '../common/crypto';
import { Errors } from '../common/errors';
import { KeyedMutex } from '../common/mutex';
import { loadEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { resolveStaticDir } from '../static';
import { TelegramService } from '../telegram/telegram.service';
import { storySvg, STORY_WIDTH } from './story';

const MAX_IMAGE = 5 * 1024 * 1024;
const KEEP = 12;

/**
 * «В сторис»: картинка выигрыша по подписанной ссылке /api/story/<id>.<тема>.<подпись>.png.
 * Telegram скачивает её сам, без авторизации, поэтому подделать ссылку на чужой подарок нельзя.
 * На картинке нет имени игрока — только подарок, приложение и бот.
 */
@Injectable()
export class StoryService {
  private readonly logger = new Logger(StoryService.name);
  private readonly mutex = new KeyedMutex();
  private readonly cache = new Map<string, Buffer>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
  ) {}

  private sign(body: string) {
    return hmacSha256(jwtSecret(), `story:${body}`).slice(0, 32);
  }

  async create(user: User, itemId: string) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, userId: user.id }, include: { prize: true } });
    if (!item) throw Errors.notFound('Подарок');
    const [branding, season] = await Promise.all([this.settings.get('branding'), this.settings.get('season')]);
    const body = `${item.id}.${seasonOf(season.active)?.id ?? 'none'}`;
    // Рисуем заранее: Telegram скачает готовую картинку, а ошибка видна игроку сразу.
    if (!(await this.render(body))) throw Errors.notAllowed('Картинка для сторис сейчас не создаётся, попробуйте позже');
    const refLink = this.telegram.refLink(user.refCode);
    return { url: this.telegram.webAppUrl(`/api/story/${body}.${this.sign(body)}.png`), text: `Мой подарок: ${item.prize.name}. ${branding.appName}: ${refLink}`.slice(0, 200), refLink };
  }

  /** Картинка по имени файла из ссылки; чужая или испорченная подпись — null. */
  async image(file: string): Promise<Buffer | null> {
    const m = /^([\w-]{1,64}\.[a-z0-9]{1,16})\.([0-9a-f]{32})\.png$/.exec(file);
    if (!m || !safeEqualHex(m[2], this.sign(m[1]))) return null;
    return this.render(m[1]);
  }

  private render(body: string): Promise<Buffer | null> {
    const hit = this.cache.get(body);
    if (hit) return Promise.resolve(hit);
    // По одной: отрисовка 1080×1920 тяжёлая, наплыв не должен занять все потоки.
    return this.mutex.run('render', async () => {
      const ready = this.cache.get(body);
      if (ready) return ready;
      const [id, seasonId] = body.split('.');
      const item = await this.prisma.inventoryItem.findUnique({ where: { id }, include: { prize: true } });
      if (!item) return null;
      const { appName } = await this.settings.get('branding');
      const image = await this.gift(item.prize.imageUrl).catch((err) => {
        this.logger.warn({ msg: 'story gift image failed', url: item.prize.imageUrl, error: String(err) });
        return null;
      });
      const png = await svgToPng(storySvg({ name: item.prize.name, appName, link: `t.me/${this.telegram.username ?? 'bot'}`, image, season: seasonOf(seasonId) }), STORY_WIDTH);
      if (png) {
        this.cache.set(body, png);
        if (this.cache.size > KEEP) this.cache.delete(this.cache.keys().next().value as string);
      }
      return png;
    });
  }

  private async gift(url: string): Promise<Buffer | null> {
    const raw = await this.load(url);
    if (!raw) return null;
    const png = raw.length > 8 && raw.readUInt32BE(0) === 0x89504e47;
    return png ? raw : toPng(raw);
  }

  private async load(url: string): Promise<Buffer | null> {
    if (/^https:\/\//.test(url)) {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok || Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > MAX_IMAGE ? null : buf;
    }
    const path = url.replace(/^\./, '').split('?')[0];
    const uploads = path.startsWith('/uploads/');
    const root = uploads ? resolve(loadEnv().DATA_DIR) : resolveStaticDir('WEBAPP_DIST', [join(__dirname, '..', '..', 'public', 'webapp'), join(__dirname, '..', '..', '..', 'webapp', 'dist')]);
    if (!root || !path.startsWith('/') || /\.svg$/i.test(path)) return null;
    const file = resolve(root, `.${path}`);
    if (!file.startsWith(root + sep)) return null;
    return readFile(file);
  }
}

/** WebP/JPEG/GIF → PNG через ffmpeg (он уже нужен для анимаций NFT): resvg не читает WebP. */
export function toPng(input: Buffer): Promise<Buffer> {
  return new Promise((done, fail) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', "scale='min(720,iw)':-2", '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const out: Buffer[] = [];
    const timer = setTimeout(() => p.kill('SIGKILL'), 8000);
    p.stdout.on('data', (b: Buffer) => out.push(b));
    p.on('error', (err) => {
      clearTimeout(timer);
      fail(err);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      const buf = Buffer.concat(out);
      if (code === 0 && buf.length) done(buf);
      else fail(new Error(`ffmpeg exit ${code}`));
    });
    p.stdin.on('error', () => undefined);
    p.stdin.end(input);
  });
}
