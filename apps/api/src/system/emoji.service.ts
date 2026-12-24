import { Injectable, Logger } from '@nestjs/common';
import { EMOJI_ID, parseEmojiInput } from '@fw/shared';
import { TelegramService } from '../telegram/telegram.service';
import { SettingsService } from '../settings/settings.service';
import { KvService } from '../common/kv.service';
import { PrismaService } from '../prisma/prisma.service';

export interface EmojiItem {
  id: string;
  alt: string;
}
export interface EmojiPack {
  name: string;
  title: string;
  items: EmojiItem[];
}

const MAX_LIBRARY = 2000;
const MAX_PACKS = 40;

/**
 * Библиотека премиум-эмодзи для редактора. Админ вставляет ссылку на пак (t.me/addemoji/<name>)
 * или пересылает боту сообщение с эмодзи — дальше эмодзи выбираются кликом, без ручных ID.
 * Картинки отдаёт /api/emoji/:id только для эмодзи из библиотеки, паков, фона и кепок.
 */
@Injectable()
export class EmojiService {
  private readonly logger = new Logger(EmojiService.name);
  private known: { at: number; ids: Set<string> } | null = null;

  constructor(
    private readonly telegram: TelegramService,
    private readonly settings: SettingsService,
    private readonly kv: KvService,
    private readonly prisma: PrismaService,
  ) {}

  /** Пак по имени (кеш 6 часов). null — пака нет или это не набор эмодзи. */
  async pack(name: string): Promise<EmojiPack | null> {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(name)) return null;
    const cached = await this.kv.getJson<EmojiPack>(`emoji:pack:${name}`);
    if (cached) return cached;
    if (!this.telegram.enabled) return null;
    try {
      const set = (await this.telegram.raw.getStickerSet({ name })) as { name: string; title: string; sticker_type?: string; stickers: { custom_emoji_id?: string; emoji?: string }[] };
      const items = set.stickers.filter((s) => s.custom_emoji_id).map((s) => ({ id: s.custom_emoji_id!, alt: s.emoji ?? '⭐' }));
      if (!items.length) return null;
      const pack = { name: set.name, title: set.title, items };
      await this.kv.setJson(`emoji:pack:${name}`, pack, 6 * 3600);
      return pack;
    } catch (err) {
      this.logger.warn({ msg: 'getStickerSet failed', name, error: TelegramService.describe(err).description });
      return null;
    }
  }

  /** Заменители (обычные эмодзи) для отдельных ID — нужны редактору как alt. */
  private async alts(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!ids.length || !this.telegram.enabled) return out;
    for (let i = 0; i < ids.length; i += 200) {
      try {
        const st = (await this.telegram.raw.getCustomEmojiStickers({ custom_emoji_ids: ids.slice(i, i + 200) })) as { custom_emoji_id?: string; emoji?: string }[];
        for (const s of st) if (s.custom_emoji_id) out.set(s.custom_emoji_id, s.emoji ?? '⭐');
      } catch {
        /* без заменителей */
      }
    }
    return out;
  }

  async list(): Promise<{ packs: EmojiPack[]; loose: EmojiItem[]; bot: boolean }> {
    const cfg = await this.settings.get('emoji');
    const packs = (await Promise.all(cfg.packs.map((p) => this.pack(p)))).filter(Boolean) as EmojiPack[];
    const inPacks = new Set(packs.flatMap((p) => p.items.map((i) => i.id)));
    const looseIds = cfg.library.filter((id) => !inPacks.has(id));
    const alts = await this.alts(looseIds);
    return { packs, loose: looseIds.map((id) => ({ id, alt: alts.get(id) ?? '⭐' })), bot: this.telegram.enabled };
  }

  /** Добавить из текста: ссылки на паки, <tg-emoji>, голые ID. */
  async add(text: string, by: string) {
    const { ids, packs } = parseEmojiInput(text);
    const cfg = await this.settings.get('emoji');
    const okPacks: string[] = [];
    const badPacks: string[] = [];
    for (const name of packs) {
      const p = await this.pack(name);
      if (p) okPacks.push(p.name);
      else badPacks.push(name);
    }
    const nextPacks = [...new Set([...cfg.packs, ...okPacks])].slice(-MAX_PACKS);
    const nextLib = [...new Set([...cfg.library, ...ids.filter((id) => EMOJI_ID.test(id))])].slice(-MAX_LIBRARY);
    await this.settings.update('emoji', { packs: nextPacks, library: nextLib }, by);
    this.known = null;
    return { addedPacks: okPacks, badPacks, addedIds: ids.length, botEnabled: this.telegram.enabled };
  }

  async remove(what: { pack?: string; id?: string }, by: string) {
    const cfg = await this.settings.get('emoji');
    await this.settings.update('emoji', { packs: cfg.packs.filter((p) => p !== what.pack), library: cfg.library.filter((i) => i !== what.id) }, by);
    this.known = null;
  }

  /** Запомнить ID из сохранённых текстов (описания розыгрышей, рассылки) — чтобы Mini App мог их показать. */
  async remember(ids: string[], by: string) {
    if (!ids.length) return;
    const cfg = await this.settings.get('emoji');
    const fresh = ids.filter((id) => EMOJI_ID.test(id) && !cfg.library.includes(id));
    if (!fresh.length) return;
    await this.settings.update('emoji', { library: [...cfg.library, ...fresh].slice(-MAX_LIBRARY) }, by);
    this.known = null;
  }

  /** Можно ли публично отдавать картинку этого эмодзи. */
  async isKnown(id: string): Promise<boolean> {
    if (!EMOJI_ID.test(id)) return false;
    if (!this.known || Date.now() - this.known.at > 60_000) {
      const [cfg, decor, caps, branding] = await Promise.all([this.settings.get('emoji'), this.settings.get('decor'), this.settings.get('caps'), this.settings.get('branding')]);
      const [cols, giveawayPrizes] = await Promise.all([
        this.prisma.collectible.findMany({ select: { emojiId: true } }),
        this.prisma.giveawayPrize.findMany({ where: { customEmojiId: { not: null } }, select: { customEmojiId: true }, distinct: ['customEmojiId'] }),
      ]);
      const ids = new Set<string>([
        ...cfg.library,
        ...(decor.emojiIds ?? []),
        caps.emojiId,
        branding.loseEmojiId,
        ...cols.map((c) => c.emojiId ?? ''),
        ...giveawayPrizes.map((p) => p.customEmojiId ?? ''),
      ].filter(Boolean));
      for (const name of cfg.packs) for (const it of (await this.pack(name))?.items ?? []) ids.add(it.id);
      this.known = { at: Date.now(), ids };
    }
    return this.known.ids.has(id);
  }
}
