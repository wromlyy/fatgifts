import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DecorDto } from '@fw/shared';
import { TelegramService } from '../telegram/telegram.service';
import { SettingsService } from '../settings/settings.service';
import { loadEnv } from '../config/env';

const EXT_TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
export const EMOJI_ID_RE = /^\d{5,25}$/;

/**
 * Фоновые премиум-эмодзи. Картинка получается через Bot API:
 * getCustomEmojiStickers → (статичный стикер или его превью) → getFile → загрузка.
 * Анимированные (.tgs) и видео-эмодзи (.webm) отдаются статичной превью —
 * 14 одновременно проигрываемых анимаций на фоне заметно грузили бы телефон.
 * Результат кешируется в памяти и на диске (/data/uploads/decor), повторных запросов к Telegram нет.
 */
@Injectable()
export class DecorService {
  private readonly logger = new Logger(DecorService.name);
  private readonly env = loadEnv();
  private readonly memory = new Map<string, { buffer: Buffer; contentType: string }>();
  private readonly misses = new Map<string, number>();
  private readonly inflight = new Map<string, Promise<{ buffer: Buffer; contentType: string } | null>>();

  constructor(
    private readonly telegram: TelegramService,
    private readonly settings: SettingsService,
  ) {}

  private dir() {
    return join(this.env.DATA_DIR, 'uploads', 'decor');
  }

  async config(): Promise<DecorDto> {
    const d = await this.settings.get('decor');
    const ids = (d.emojiIds ?? []).filter((id) => EMOJI_ID_RE.test(id)).slice(0, 10);
    return {
      enabled: Boolean(d.enabled) && ids.length > 0,
      count: Math.max(0, Math.min(40, Math.round(d.count))),
      opacity: Math.max(0.03, Math.min(1, d.opacity)),
      items: ids.map((id) => ({ id, url: `/api/decor/emoji/${id}` })),
    };
  }

  async isConfigured(id: string) {
    const d = await this.settings.get('decor');
    return (d.emojiIds ?? []).includes(id);
  }

  async image(id: string): Promise<{ buffer: Buffer; contentType: string } | null> {
    if (!EMOJI_ID_RE.test(id)) return null;
    const hit = this.memory.get(id);
    if (hit) return hit;
    const pending = this.inflight.get(id);
    if (pending) return pending;
    const job = this.load(id).finally(() => this.inflight.delete(id));
    this.inflight.set(id, job);
    return job;
  }

  private async load(id: string) {
    // Диск
    for (const ext of Object.keys(EXT_TYPES)) {
      try {
        const buffer = await readFile(join(this.dir(), `${id}.${ext}`));
        const r = { buffer, contentType: EXT_TYPES[ext] };
        this.memory.set(id, r);
        return r;
      } catch {
        /* нет файла */
      }
    }
    // Недавний промах — не дёргаем Telegram чаще раза в 10 минут
    if ((this.misses.get(id) ?? 0) > Date.now() - 10 * 60_000) return null;
    if (!this.telegram.enabled || !this.env.BOT_TOKEN) return null;

    try {
      const stickers = await this.telegram.raw.getCustomEmojiStickers({ custom_emoji_ids: [id] });
      const st = stickers[0];
      if (!st) throw new Error('emoji not found');
      const fileId = !st.is_animated && !st.is_video ? st.file_id : st.thumbnail?.file_id;
      if (!fileId) throw new Error('no static image (animated emoji without thumbnail)');
      const file = await this.telegram.raw.getFile({ file_id: fileId });
      if (!file.file_path) throw new Error('no file_path');
      const ext = (file.file_path.split('.').pop() ?? '').toLowerCase();
      const contentType = EXT_TYPES[ext];
      if (!contentType) throw new Error(`unsupported format .${ext}`);
      const res = await fetch(`https://api.telegram.org/file/bot${this.env.BOT_TOKEN}/${file.file_path}`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`download ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.length || buffer.length > 2 * 1024 * 1024) throw new Error('bad size');
      await mkdir(this.dir(), { recursive: true });
      await writeFile(join(this.dir(), `${id}.${ext}`), buffer);
      const r = { buffer, contentType };
      this.memory.set(id, r);
      this.logger.log({ msg: 'decor emoji cached', id, bytes: buffer.length, animated: st.is_animated, video: st.is_video });
      return r;
    } catch (err) {
      this.misses.set(id, Date.now());
      this.logger.warn({ msg: 'decor emoji unavailable', id, error: String((err as Error)?.message ?? err) });
      return null;
    }
  }

  /** Сбросить кеш (после смены списка эмодзи в админке). */
  forget(id?: string) {
    if (id) {
      this.memory.delete(id);
      this.misses.delete(id);
    } else {
      this.memory.clear();
      this.misses.clear();
    }
  }
}
