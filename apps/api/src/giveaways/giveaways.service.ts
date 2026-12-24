import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Giveaway, GiveawayEntry, GiveawayPrize, Prisma, Prize, User } from '@prisma/client';
import { z } from 'zod';
import {
  EMPTY_CONDITIONS,
  giveawayStartParam,
  GiveawayCheckDto,
  GiveawayConditions,
  GiveawayDetailDto,
  GiveawayDto,
  GiveawayFinishMode,
  GiveawayMediaType,
  GiveawayStatus,
  GiveawayWinnerDto,
  isOneOf,
} from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelsService } from '../channels/channels.service';
import { TelegramService } from '../telegram/telegram.service';
import { SettingsService } from '../settings/settings.service';
import { KvService } from '../common/kv.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { AppError, Errors } from '../common/errors';
import { addDays, maskName, parseJson } from '../common/util';
import { prizeDto } from '../game/wheel.service';
import { drawOrder, hashSeed, newSeed, prizeForPlace, validatePlaces } from './fair';
import { escapeTg, legacyToTgHtml, parseTgHtml, sanitizeTgHtml, tgEmojiIds, tgPlainText } from '@fw/shared';

/** Видимый текст из Telegram HTML (для уведомлений без разметки, счёта, оплаты). */
export const tgPlain = (html: string) => tgPlainText(parseTgHtml(html));
import { MessagingService, type MediaType } from '../system/messaging.service';
import { ChatsService } from '../channels/chats.service';
import { EmojiService } from '../system/emoji.service';
import { NotifyService } from '../bot/notify.service';

type Tx = Prisma.TransactionClient;
type FullGiveaway = Giveaway & { prizes: (GiveawayPrize & { prize: Prize | null })[] };

export const ConditionsSchema = z.object({
  fee: z.object({ amount: z.number().int().min(1).max(100_000), currency: z.enum(['XTR', 'COINS']) }).nullable().default(null),
  channels: z
    .array(
      z.object({
        chatId: z.string().trim().regex(/^(@[A-Za-z0-9_]{4,64}|-100\d{5,20})$/, 'Канал: @username или -100… id'),
        title: z.string().trim().min(1),
        link: z.string().trim().url().nullable().default(null),
      }),
    )
    .max(10)
    .default([]),
  inviteFriends: z.number().int().min(0).max(1000).default(0),
  spins: z.number().int().min(0).max(100_000).default(0),
  captcha: z.boolean().default(true),
  minAgeDays: z.number().int().min(0).max(3650).default(0),
});

export const PrizeRowSchema = z
  .object({
    placeFrom: z.number().int().min(1).max(10_000),
    placeTo: z.number().int().min(1).max(10_000),
    prizeId: z.string().min(1).max(64).nullable().default(null),
    coins: z.number().int().min(0).max(1_000_000).default(0),
    // Любой приз «по названию»: iPhone, NFT-гифт, Telegram Premium… — выдаёт администратор.
    customName: z.string().trim().nullable().default(null),
    customEmojiId: z.string().regex(/^\d{5,25}$/).nullable().default(null),
  })
  .transform((r) => ({ ...r, customName: r.customName || null }))
  .refine((r) => r.prizeId || r.coins > 0 || r.customName, 'Укажите приз: подарок из каталога, звёзды или просто напишите название');

export const GiveawayInputSchema = z.object({
  // Заголовок — Telegram HTML с премиум-эмодзи и оформлением.
  title: z
    .string()
    .trim()
    .transform((v) => sanitizeTgHtml(v).replace(/\n+/g, ' '))
    .refine((v) => tgPlain(v).trim().length >= 2, 'Введите заголовок розыгрыша'),
  description: z.string().default(''),
  mediaUrl: z.string().trim().nullable().default(null),
  mediaType: z.enum(['IMAGE', 'GIF', 'VIDEO']).nullable().default(null),
  // NFT по ссылке: анимация MP4 уже лежит в mediaUrl (mediaType GIF), здесь — данные для карточки и Mini App
  nftSlug: z.string().trim().regex(/^[A-Za-z0-9]{1,64}$/).nullable().default(null),
  nftNumber: z.number().int().min(1).max(999_999_999).nullable().default(null),
  nftAttrsJson: z.string().nullable().default(null),
  nftLottieUrl: z.string().trim().regex(/^\/uploads\//).nullable().default(null),
  nftPosterUrl: z.string().trim().regex(/^\/uploads\//).nullable().default(null),
  startsAt: z.string().datetime().nullable().default(null),
  endsAt: z.string().datetime().nullable().default(null),
  finishMode: z.enum(['DATE', 'PARTICIPANTS', 'MANUAL']).default('DATE'),
  maxParticipants: z.number().int().min(1).max(10_000_000).nullable().default(null),
  conditions: ConditionsSchema.default({}),
  prizes: z.array(PrizeRowSchema).min(1).max(50),
  autoAward: z.boolean().default(true),
  recheckOnFinish: z.boolean().default(true),
  pinned: z.boolean().default(false),
  notifyOnPublish: z.boolean().default(true),
  postChatIds: z.array(z.string().regex(/^(@[A-Za-z0-9_]{4,64}|-\d{5,20})$/)).max(10).default([]),
  postResults: z.boolean().default(true),
});
export type GiveawayInput = z.infer<typeof GiveawayInputSchema>;

const VISIBLE: GiveawayStatus[] = ['SCHEDULED', 'ACTIVE', 'FINISHED'];

/** Название приза для показа и сообщений. */
export function prizeHtml(name: string, id?: string | null) {
  return (id && /^\d{5,25}$/.test(id) ? `<tg-emoji emoji-id="${id}">🎁</tg-emoji> ` : '') + escapeTg(name);
}

export function prizeName(p: { prize?: Prize | null; coins: number; customName?: string | null }): string {
  return p.customName || p.prize?.name || (p.coins ? `${p.coins} звёзд` : 'Приз');
}

/** Создание участия внутри транзакции: номер билета = счётчик участников (атомарный инкремент). */
export async function createEntryTx(tx: Tx, giveawayId: string, userId: string, extra: { paymentId?: string; feePaid?: number } = {}) {
  const g = await tx.giveaway.update({ where: { id: giveawayId }, data: { entriesCount: { increment: 1 } } });
  return tx.giveawayEntry.create({ data: { giveawayId, userId, ticket: g.entriesCount, paymentId: extra.paymentId ?? null, feePaid: extra.feePaid ?? 0 } });
}

/**
 * Розыгрыши: витрина и участие в Mini App, условия (взнос Stars / звёздами, каналы,
 * друзья, прокруты, капча, стаж), честные итоги (commit–reveal) и автовыдача призов.
 */
@Injectable()
export class GiveawaysService implements OnModuleInit {
  private readonly logger = new Logger(GiveawaysService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly telegram: TelegramService,
    private readonly settings: SettingsService,
    private readonly kv: KvService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
    private readonly messaging: MessagingService,
    private readonly chats: ChatsService,
    private readonly emoji: EmojiService,
    private readonly notify: NotifyService,
  ) {}

  onModuleInit() {
    // Участие по оплате Stars засчитывается в PaymentsService → проверяем лимит участников.
    this.events.on('giveaway.joined', ({ giveawayId }) => this.maybeFinishByParticipants(giveawayId));
  }

  // ================================================================ DTO

  conditionsOf(g: Pick<Giveaway, 'conditionsJson'>): GiveawayConditions {
    const raw = parseJson<Partial<GiveawayConditions>>(g.conditionsJson, {});
    const parsed = ConditionsSchema.safeParse(raw);
    return parsed.success ? parsed.data : { ...EMPTY_CONDITIONS };
  }

  private include = { prizes: { include: { prize: true }, orderBy: [{ placeFrom: 'asc' as const }] } };

  dto(g: FullGiveaway, entry: GiveawayEntry | null): GiveawayDto {
    return {
      id: g.id,
      title: g.title,
      mediaUrl: g.mediaUrl,
      mediaType: g.mediaType && isOneOf(['IMAGE', 'GIF', 'VIDEO'] as const, g.mediaType) ? (g.mediaType as GiveawayMediaType) : null,
      nft: g.nftSlug && g.nftNumber
        ? (() => {
            const a = parseJson<{ title?: string; model?: { name: string; rarity: number | null } | null; backdrop?: { name: string; rarity: number | null } | null; symbol?: { name: string; rarity: number | null } | null; issued?: string | null }>(g.nftAttrsJson, {});
            return { slug: g.nftSlug, num: g.nftNumber, title: a.title ?? null, lottieUrl: g.nftLottieUrl, posterUrl: g.nftPosterUrl, model: a.model ?? null, backdrop: a.backdrop ?? null, symbol: a.symbol ?? null, issued: a.issued ?? null };
          })()
        : null,
      status: g.status as GiveawayStatus,
      startsAt: g.startsAt?.toISOString() ?? null,
      endsAt: g.endsAt?.toISOString() ?? null,
      finishMode: g.finishMode as GiveawayFinishMode,
      maxParticipants: g.maxParticipants,
      winnersCount: g.winnersCount,
      conditions: this.conditionsOf(g),
      description: legacyToTgHtml(g.description),
      prizes: g.prizes.map((p) => ({ placeFrom: p.placeFrom, placeTo: p.placeTo, prize: p.prize ? prizeDto(p.prize) : null, coins: p.coins, customName: p.customName, customEmojiId: p.customEmojiId, name: prizeName(p) })),
      entriesCount: g.entriesCount,
      pinned: g.pinned,
      seedHash: g.seedHash,
      finishedAt: g.finishedAt?.toISOString() ?? null,
      serverTime: new Date().toISOString(),
      joined: Boolean(entry),
      ticket: entry?.ticket ?? null,
      myPlace: entry?.place ?? null,
    };
  }

  // ================================================================ Mini App

  async list(user: User): Promise<GiveawayDto[]> {
    const rows = await this.prisma.giveaway.findMany({
      where: { status: { in: VISIBLE }, OR: [{ status: { not: 'FINISHED' } }, { finishedAt: { gte: addDays(new Date(), -30) } }] },
      include: this.include,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
      take: 50,
    });
    const entries = await this.prisma.giveawayEntry.findMany({ where: { userId: user.id, giveawayId: { in: rows.map((r) => r.id) } } });
    const byG = new Map(entries.map((e) => [e.giveawayId, e]));
    const rank = (s: string) => (s === 'ACTIVE' ? 0 : s === 'SCHEDULED' ? 1 : 2);
    return rows
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || rank(a.status) - rank(b.status) || (a.endsAt?.getTime() ?? Infinity) - (b.endsAt?.getTime() ?? Infinity))
      .map((g) => this.dto(g, byG.get(g.id) ?? null));
  }

  async countActive(): Promise<number> {
    return this.prisma.giveaway.count({ where: { status: 'ACTIVE' } });
  }

  async load(id: string): Promise<FullGiveaway> {
    const g = await this.prisma.giveaway.findUnique({ where: { id }, include: this.include });
    if (!g) throw Errors.notFound('Розыгрыш');
    return g;
  }

  async detail(user: User, id: string, force = false): Promise<GiveawayDetailDto> {
    const g = await this.load(id);
    if (!VISIBLE.includes(g.status as GiveawayStatus)) throw Errors.notFound('Розыгрыш');
    const entry = await this.prisma.giveawayEntry.findUnique({ where: { giveawayId_userId: { giveawayId: g.id, userId: user.id } } });
    const checks = entry || g.status !== 'ACTIVE' ? [] : await this.checks(user, g, force);
    return {
      ...this.dto(g, entry),
      shareLink: await this.messaging.appLink(giveawayStartParam(g.id, user.refCode)),
      checks,
      ready: checks.filter((c) => c.key !== 'fee').every((c) => c.done),
      winners: g.status === 'FINISHED' ? await this.winners(g.id, user.id) : [],
      seed: g.status === 'FINISHED' ? g.seed : null,
    };
  }

  private async winners(giveawayId: string, userId: string | null): Promise<GiveawayWinnerDto[]> {
    const rows = await this.prisma.giveawayEntry.findMany({
      where: { giveawayId, place: { not: null } },
      include: { user: { select: { username: true, firstName: true } } },
      orderBy: { place: 'asc' },
      take: 500,
    });
    const g = await this.prisma.giveaway.findUnique({ where: { id: giveawayId }, include: { prizes: true } });
    const prizeIds = [...new Set(rows.map((r) => r.prizeId).filter(Boolean) as string[])];
    const prizes = new Map((await this.prisma.prize.findMany({ where: { id: { in: prizeIds } } })).map((p) => [p.id, p]));
    return rows.map((r) => ({
      place: r.place!,
      maskedName: maskName(r.user.username, r.user.firstName),
      prize: r.prizeId && prizes.get(r.prizeId) ? prizeDto(prizes.get(r.prizeId)!) : null,
      coins: r.coinsWon,
      customName: prizeForPlace(g?.prizes ?? [], r.place!)?.customName ?? null,
      customEmojiId: prizeForPlace(g?.prizes ?? [], r.place!)?.customEmojiId ?? null,
      me: r.userId === userId,
    }));
  }

  /** Проверка условий для игрока. Взнос — отдельный пункт (оплачивается при вступлении). */
  async checks(user: User, g: Giveaway, force = false): Promise<GiveawayCheckDto[]> {
    const c = this.conditionsOf(g);
    const since = g.startsAt ?? g.publishedAt ?? g.createdAt;
    const out: GiveawayCheckDto[] = [];
    if (c.captcha) out.push({ key: 'captcha', title: 'Пройти проверку «я не бот»', done: Boolean(user.captchaPassedAt) });
    if (c.minAgeDays > 0) {
      const days = Math.floor((Date.now() - user.createdAt.getTime()) / 86_400_000);
      out.push({ key: 'age', title: `Играть не меньше ${c.minAgeDays} дн.`, done: days >= c.minAgeDays, progress: Math.min(days, c.minAgeDays), target: c.minAgeDays });
    }
    for (const ch of c.channels) {
      const member = await this.channels.isMemberOfChat(ch.chatId, user.telegramId, force);
      out.push({
        key: 'channel',
        title: `Подписаться на ${ch.title}`,
        done: member === true,
        hint: member === null ? 'Бот не может проверить канал — нажмите «Проверить» позже' : undefined,
        link: ch.link ?? (await this.chats.joinLink(ch.chatId)),
      });
    }
    if (c.inviteFriends > 0) {
      const n = await this.prisma.referral.count({ where: { referrerId: user.id, createdAt: { gte: since }, status: { in: ['QUALIFIED', 'REWARDED'] } } });
      out.push({ key: 'friends', title: `Пригласить друзей: ${c.inviteFriends}`, done: n >= c.inviteFriends, progress: Math.min(n, c.inviteFriends), target: c.inviteFriends, hint: 'Друг должен пройти проверку и сделать прокрут' });
    }
    if (c.spins > 0) {
      const n = await this.prisma.spin.count({ where: { userId: user.id, createdAt: { gte: since } } });
      out.push({ key: 'spins', title: `Сделать прокрутов: ${c.spins}`, done: n >= c.spins, progress: Math.min(n, c.spins), target: c.spins });
    }
    if (c.fee) out.push({ key: 'fee', title: c.fee.currency === 'XTR' ? `Взнос ${c.fee.amount} Telegram Stars` : `Взнос ${c.fee.amount} звёзд с баланса`, done: false });
    return out;
  }

  private assertOpen(g: Giveaway) {
    const now = Date.now();
    if (g.status !== 'ACTIVE') throw Errors.notAllowed(g.status === 'FINISHED' ? 'Розыгрыш уже завершён' : 'Розыгрыш ещё не начался');
    if (g.startsAt && g.startsAt.getTime() > now) throw Errors.notAllowed('Розыгрыш ещё не начался');
    if (g.endsAt && g.endsAt.getTime() <= now) throw Errors.notAllowed('Приём участников закрыт');
    if (g.maxParticipants && g.entriesCount >= g.maxParticipants) throw Errors.notAllowed('Все места уже заняты');
  }

  /**
   * Вступление. Бесплатно / звёздами — сразу; Stars — создаётся счёт, участие засчитывает
   * PaymentsService после successful_payment. Повторный вызов не создаёт второго участия.
   */
  async join(user: User, id: string, createInvoice: (user: User, g: Giveaway, amount: number) => Promise<{ paymentId: string; link: string }>) {
    if (user.status === 'BANNED') throw Errors.banned(user.banReason ?? undefined);
    const g = await this.load(id);
    const existing = await this.prisma.giveawayEntry.findUnique({ where: { giveawayId_userId: { giveawayId: g.id, userId: user.id } } });
    if (existing) return { joined: true, ticket: existing.ticket, invoice: null, giveaway: await this.detail(user, id) };
    this.assertOpen(g);
    const checks = await this.checks(user, g, true);
    const missing = checks.filter((c) => c.key !== 'fee' && !c.done);
    if (missing.length) throw new AppError('CONDITIONS', `Осталось: ${missing.map((m) => m.title.toLowerCase()).join(', ')}`, 403, { checks });

    const fee = this.conditionsOf(g).fee;
    if (fee?.currency === 'XTR') {
      const invoice = await createInvoice(user, g, fee.amount);
      return { joined: false, ticket: null, invoice, giveaway: await this.detail(user, id) };
    }
    let entry: GiveawayEntry;
    try {
      entry = await this.prisma.$transaction(async (tx) => {
        if (fee?.currency === 'COINS') {
          const r = await tx.user.updateMany({ where: { id: user.id, coins: { gte: fee.amount } }, data: { coins: { decrement: fee.amount } } });
          if (r.count === 0) throw Errors.notAllowed(`Недостаточно звёзд: нужно ${fee.amount}`);
        }
        const fresh = await tx.giveaway.findUniqueOrThrow({ where: { id: g.id } });
        this.assertOpen(fresh);
        return createEntryTx(tx, g.id, user.id, { feePaid: fee?.amount ?? 0 });
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        const e = await this.prisma.giveawayEntry.findUniqueOrThrow({ where: { giveawayId_userId: { giveawayId: g.id, userId: user.id } } });
        return { joined: true, ticket: e.ticket, invoice: null, giveaway: await this.detail(user, id) };
      }
      throw err;
    }
    void this.maybeFinishByParticipants(g.id);
    return { joined: true, ticket: entry.ticket, invoice: null, giveaway: await this.detail(user, id) };
  }

  // ================================================================ Итоги

  async maybeFinishByParticipants(giveawayId: string) {
    const g = await this.prisma.giveaway.findUnique({ where: { id: giveawayId } });
    if (g && g.status === 'ACTIVE' && g.finishMode === 'PARTICIPANTS' && g.maxParticipants && g.entriesCount >= g.maxParticipants) {
      await this.finish(g.id, 'system:participants').catch((err) => this.logger.error({ msg: 'finish failed', giveawayId, error: String(err) }));
    }
  }

  /** Периодически (scheduler): старт запланированных и итоги по дате. */
  async tick() {
    const now = new Date();
    const toStart = await this.prisma.giveaway.findMany({ where: { status: 'SCHEDULED', startsAt: { lte: now } }, select: { id: true } });
    for (const g of toStart) await this.prisma.giveaway.updateMany({ where: { id: g.id, status: 'SCHEDULED' }, data: { status: 'ACTIVE' } });
    const toFinish = await this.prisma.giveaway.findMany({ where: { status: 'ACTIVE', finishMode: 'DATE', endsAt: { lte: now } }, select: { id: true } });
    for (const g of toFinish) await this.finish(g.id, 'system:date').catch((err) => this.logger.error({ msg: 'finish failed', giveawayId: g.id, error: String(err) }));
  }

  /**
   * Подвести итоги: порядок билетов из seed, перепроверка подписок победителей,
   * места → призы, автовыдача (подарок в инвентарь или звёзды на баланс), уведомления.
   */
  async finish(id: string, by: string) {
    if (!(await this.kv.setNx(`gw:finish:${id}`, '1', 300))) throw Errors.busy();
    try {
      const g = await this.load(id);
      if (g.status !== 'ACTIVE') throw Errors.notAllowed('Подвести итоги можно только у идущего розыгрыша');
      const seed = g.seed ?? newSeed();
      const cond = this.conditionsOf(g);
      const entries = await this.prisma.giveawayEntry.findMany({ where: { giveawayId: id, disqualified: false }, include: { user: true } });
      const byTicket = new Map(entries.map((e) => [e.ticket, e]));
      const order = drawOrder(seed, entries.map((e) => e.ticket));
      const winners: typeof entries = [];
      for (const ticket of order) {
        if (winners.length >= g.winnersCount) break;
        const e = byTicket.get(ticket)!;
        let ok = e.user.status !== 'BANNED' && !e.user.shadowBanned;
        if (ok && g.recheckOnFinish) {
          for (const ch of cond.channels) {
            if ((await this.channels.isMemberOfChat(ch.chatId, e.user.telegramId, true)) === false) {
              ok = false;
              break;
            }
          }
        }
        if (!ok) {
          await this.prisma.giveawayEntry.update({ where: { id: e.id }, data: { disqualified: true } });
          continue;
        }
        winners.push(e);
      }
      await this.prisma.$transaction(async (tx) => {
        for (const [i, e] of winners.entries()) {
          const place = i + 1;
          const row = prizeForPlace(g.prizes, place);
          await tx.giveawayEntry.update({ where: { id: e.id }, data: { place, prizeId: row?.prizeId ?? null, coinsWon: row?.coins ?? 0 } });
        }
        await tx.giveaway.update({ where: { id }, data: { status: 'FINISHED', finishedAt: new Date(), seed, seedHash: g.seedHash ?? hashSeed(seed) } });
      });
      await this.audit.event('GIVEAWAY_FINISHED', { giveawayId: id, by, entries: entries.length, winners: winners.length });
      if (g.autoAward) await this.award(id);
      if (g.postResults && parseJson<string[]>(g.postChatIds, []).length) await this.postToChannels(id, 'results').catch((err) => this.logger.warn({ msg: 'results post failed', id, error: String(err) }));
      return { winners: winners.length, entries: entries.length };
    } finally {
      await this.kv.del(`gw:finish:${id}`);
    }
  }

  /** Выдача призов победителям. Идемпотентно: ключ инвентаря gw:<id>:<place>. */
  async award(id: string) {
    const g = await this.load(id);
    if (g.status !== 'FINISHED') throw Errors.notAllowed('Сначала подведите итоги');
    const rows = await this.prisma.giveawayEntry.findMany({ where: { giveawayId: id, place: { not: null }, inventoryItemId: null }, include: { user: true } });
    let awarded = 0;
    const manual: { place: number; prize: string; user: string }[] = [];
    for (const e of rows) {
      const key = `gw:${id}:${e.place}`;
      const done = await this.prisma.$transaction(async (tx) => {
        const custom = prizeForPlace(g.prizes, e.place!)?.customName ?? null;
        const claim = await tx.giveawayEntry.updateMany({ where: { id: e.id, inventoryItemId: null }, data: { inventoryItemId: e.prizeId ? 'pending' : custom ? 'manual' : 'coins' } });
        if (claim.count === 0) return false;
        let itemId = custom && !e.prizeId ? 'manual' : 'coins';
        if (e.prizeId) {
          const existing = await tx.inventoryItem.findUnique({ where: { idemKey: key } });
          itemId = existing?.id ?? (await tx.inventoryItem.create({ data: { userId: e.userId, prizeId: e.prizeId, source: 'GIVEAWAY', idemKey: key } })).id;
        }
        if (e.coinsWon > 0) await tx.user.update({ where: { id: e.userId }, data: { coins: { increment: e.coinsWon } } });
        await tx.giveawayEntry.update({ where: { id: e.id }, data: { inventoryItemId: itemId } });
        return true;
      });
      if (!done) continue;
      awarded++;
      const prize = e.prizeId ? await this.prisma.prize.findUnique({ where: { id: e.prizeId } }) : null;
      const custom = prizeForPlace(g.prizes, e.place!)?.customName ?? null;
      if (custom && !e.prizeId) manual.push({ place: e.place!, prize: custom, user: e.user.username ? `@${e.user.username}` : `${e.user.firstName ?? ''} (ID ${e.user.telegramId})` });
      const what = [prize ? `«${prize.name}»` : custom ? `«${custom}»` : null, e.coinsWon ? `${e.coinsWon} звёзд` : null].filter(Boolean).join(' и ');
      const how = prize ? 'Подарок уже в инвентаре — его можно отправить себе в Telegram.' : custom ? 'С вами свяжется администратор, чтобы передать приз.' : 'Звёзды уже на балансе.';
      void this.telegram
        .send(e.user.chatId ?? e.user.telegramId, `Вы выиграли в розыгрыше «${tgPlain(g.title)}»: ${what} (место ${e.place}). ${how}`, {
          reply_markup: { inline_keyboard: [[{ text: 'Открыть', web_app: { url: this.telegram.webAppUrl(`/?tab=giveaways&gw=${id}`) } }]] },
        })
        .catch(() => undefined);
    }
    if (manual.length) {
      // Произвольные призы (iPhone, NFT…) выдаёт администратор — присылаем ему список победителей.
      const text = `<b>Розыгрыш «${escapeTg(tgPlain(g.title))}»: выдайте призы вручную</b>\n` + manual.map((m) => `${m.place}. ${escapeTg(m.user)} — ${escapeTg(m.prize)}`).join('\n');
      for (const adminId of await this.notify.adminsWith('giveaways.manage')) void this.telegram.send(adminId, text, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Открыть розыгрыш', web_app: { url: this.telegram.webAppUrl('/admin/#/giveaways') } }]] } }).catch(() => undefined);
    }
    return { awarded, manual: manual.length };
  }

  // ================================================================ Админка

  /** Сырые поля NFT для формы админки: без них сохранение после редактирования стёрло бы NFT. */
  private nftRaw(g: Giveaway) {
    return { nftSlug: g.nftSlug, nftNumber: g.nftNumber, nftAttrsJson: g.nftAttrsJson, nftLottieUrl: g.nftLottieUrl, nftPosterUrl: g.nftPosterUrl };
  }

  async adminList() {
    const rows = await this.prisma.giveaway.findMany({ include: this.include, orderBy: [{ createdAt: 'desc' }], take: 200 });
    return rows.map((g) => ({ ...this.dto(g, null), ...this.nftRaw(g), createdBy: g.createdBy, publishedAt: g.publishedAt?.toISOString() ?? null, autoAward: g.autoAward, recheckOnFinish: g.recheckOnFinish, notifyOnPublish: g.notifyOnPublish }));
  }

  async adminGet(id: string) {
    const g = await this.load(id);
    const [winners, entries, revenue] = await Promise.all([
      this.winners(id, null),
      this.prisma.giveawayEntry.findMany({ where: { giveawayId: id }, include: { user: { select: { id: true, telegramId: true, username: true, firstName: true } } }, orderBy: { ticket: 'asc' }, take: 300 }),
      this.prisma.giveawayEntry.aggregate({ where: { giveawayId: id }, _sum: { feePaid: true } }),
    ]);
    return {
      ...this.dto(g, null),
      ...this.nftRaw(g),
      autoAward: g.autoAward,
      recheckOnFinish: g.recheckOnFinish,
      notifyOnPublish: g.notifyOnPublish,
      seed: g.status === 'FINISHED' ? g.seed : null,
      prizeRows: g.prizes.map((p) => ({ placeFrom: p.placeFrom, placeTo: p.placeTo, prizeId: p.prizeId, coins: p.coins, customName: p.customName, customEmojiId: p.customEmojiId })),
      postChatIds: parseJson<string[]>(g.postChatIds, []),
      postResults: g.postResults,
      posts: parseJson<unknown[]>(g.postsJson, []),
      winners,
      entries: entries.map((e) => ({ ticket: e.ticket, user: e.user, feePaid: e.feePaid, place: e.place, disqualified: e.disqualified, createdAt: e.createdAt.toISOString() })),
      feesTotal: revenue._sum.feePaid ?? 0,
    };
  }

  private validate(input: GiveawayInput) {
    const places = validatePlaces(input.prizes);
    if (!places.ok) throw Errors.validation(places.error!);
    if (input.finishMode === 'DATE' && !input.endsAt) throw Errors.validation('Укажите дату окончания');
    if (input.finishMode === 'PARTICIPANTS' && !input.maxParticipants) throw Errors.validation('Укажите число участников для итогов');
    if (input.startsAt && input.endsAt && new Date(input.endsAt) <= new Date(input.startsAt)) throw Errors.validation('Окончание должно быть позже начала');
    if (input.mediaUrl && !/^(https:\/\/|\/uploads\/)/.test(input.mediaUrl)) throw Errors.validation('Медиа: загрузите файл или укажите https-ссылку');
    return places.total;
  }

  private data(input: GiveawayInput, winners: number) {
    return {
      title: input.title,
      description: sanitizeTgHtml(legacyToTgHtml(input.description)),
      mediaUrl: input.mediaUrl,
      mediaType: input.mediaUrl ? input.mediaType ?? 'IMAGE' : null,
      nftSlug: input.nftSlug,
      nftNumber: input.nftSlug ? input.nftNumber : null,
      nftAttrsJson: input.nftSlug ? input.nftAttrsJson : null,
      nftLottieUrl: input.nftSlug ? input.nftLottieUrl : null,
      nftPosterUrl: input.nftSlug ? input.nftPosterUrl : null,
      startsAt: input.startsAt ? new Date(input.startsAt) : null,
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
      finishMode: input.finishMode,
      maxParticipants: input.maxParticipants,
      winnersCount: winners,
      conditionsJson: JSON.stringify(input.conditions),
      autoAward: input.autoAward,
      recheckOnFinish: input.recheckOnFinish,
      pinned: input.pinned,
      notifyOnPublish: input.notifyOnPublish,
      postChatIds: JSON.stringify(input.postChatIds),
      postResults: input.postResults,
    };
  }

  private async assertPrizes(input: GiveawayInput) {
    const ids = [...new Set(input.prizes.map((p) => p.prizeId).filter(Boolean) as string[])];
    if (!ids.length) return;
    const found = await this.prisma.prize.count({ where: { id: { in: ids }, type: { in: ['REAL', 'VIRTUAL', 'NFT'] } } });
    if (found !== ids.length) throw Errors.validation('Один из подарков не найден');
  }

  async create(input: GiveawayInput, by: string) {
    const winners = this.validate(input);
    await this.emoji.remember([...tgEmojiIds(input.description), ...tgEmojiIds(input.title)], by);
    await this.assertPrizes(input);
    const g = await this.prisma.giveaway.create({
      data: { ...this.data(input, winners), createdBy: by, prizes: { create: input.prizes.map((p, i) => ({ placeFrom: p.placeFrom, placeTo: p.placeTo, prizeId: p.prizeId, coins: p.coins, customName: p.customName, customEmojiId: p.customEmojiId, sortOrder: i })) } },
    });
    return this.adminGet(g.id);
  }

  async update(id: string, input: GiveawayInput, by = 'admin') {
    await this.emoji.remember([...tgEmojiIds(input.description), ...tgEmojiIds(input.title)], by);
    const g = await this.load(id);
    if (['FINISHED', 'CANCELLED'].includes(g.status)) throw Errors.notAllowed('Завершённый розыгрыш нельзя изменить');
    const winners = this.validate(input);
    await this.assertPrizes(input);
    const live = g.status === 'ACTIVE';
    if (live) {
      // Во время розыгрыша нельзя ужесточить условия задним числом и уменьшить призы.
      const before = this.conditionsOf(g);
      if (JSON.stringify(before.fee) !== JSON.stringify(input.conditions.fee)) throw Errors.validation('Взнос нельзя менять после старта');
      if (winners < g.winnersCount) throw Errors.validation('Число победителей нельзя уменьшить после старта');
    }
    await this.prisma.$transaction([
      this.prisma.giveawayPrize.deleteMany({ where: { giveawayId: id } }),
      this.prisma.giveaway.update({
        where: { id },
        data: { ...this.data(input, winners), ...(g.mediaUrl !== input.mediaUrl ? { tgFileId: null } : {}), prizes: { create: input.prizes.map((p, i) => ({ placeFrom: p.placeFrom, placeTo: p.placeTo, prizeId: p.prizeId, coins: p.coins, customName: p.customName, customEmojiId: p.customEmojiId, sortOrder: i })) } },
      }),
    ]);
    return this.adminGet(id);
  }

  /** Публикация: фиксируем хеш seed, статус ACTIVE (или SCHEDULED), по желанию — рассылка. */
  async publish(id: string, by: string, notify: (g: Giveaway) => Promise<number | null>) {
    const g = await this.load(id);
    if (g.status !== 'DRAFT') throw Errors.notAllowed('Розыгрыш уже опубликован');
    if (!g.prizes.length) throw Errors.validation('Добавьте призы');
    if (g.finishMode === 'DATE' && g.endsAt && g.endsAt <= new Date()) throw Errors.validation('Дата окончания уже прошла');
    const seed = newSeed();
    const scheduled = g.startsAt && g.startsAt > new Date();
    const updated = await this.prisma.giveaway.update({
      where: { id },
      data: { status: scheduled ? 'SCHEDULED' : 'ACTIVE', seed, seedHash: hashSeed(seed), publishedAt: new Date(), startsAt: g.startsAt ?? new Date() },
    });
    const recipients = g.notifyOnPublish ? await notify(updated).catch((err) => {
      this.logger.warn({ msg: 'giveaway notify failed', id, error: String(err) });
      return null;
    }) : null;
    // Пост в выбранные каналы — сразу при публикации (запланированный — тоже: анонс заранее).
    const posts = parseJson<string[]>(g.postChatIds, []).length ? await this.postToChannels(id, 'announce').catch(() => []) : [];
    await this.audit.event('GIVEAWAY_PUBLISHED', { giveawayId: id, by });
    return { ...(await this.adminGet(id)), notified: recipients, posted: posts };
  }

  /** Отмена: взносы возвращаются (звёздами — на баланс; Stars — эквивалентом во внутренних звёздах, возвратов Stars нет). */
  /** Пост-анонс: только заголовок и описание — ровно то, что написал админ, без добавленных текстов. */
  async announceHtml(g: FullGiveaway): Promise<string> {
    const desc = sanitizeTgHtml(legacyToTgHtml(g.description));
    return `<b>${g.title}</b>${desc ? `\n\n${desc}` : ''}`;
  }

  /** Пост с итогами: заголовок и список победителей. Проверка честности — по кнопке. */
  async resultsHtml(g: FullGiveaway): Promise<string> {
    const winners = await this.winners(g.id, null);
    const list = winners.slice(0, 30).map((w) => `${w.place}. ${escapeTg(w.maskedName)} — ${prizeHtml(w.customName || w.prize?.name || `${w.coins} звёзд`, w.customEmojiId)}`);
    const head = (await this.settings.text('gw.results.title')).replace('{title}', '');
    return `<b>${g.title}</b>\n${escapeTg(head.replace(/[«»]/g, '').trim() || 'Итоги')}\n\n${list.length ? list.join('\n') : 'Победителей нет'}${winners.length > 30 ? `\n…и ещё ${winners.length - 30}` : ''}`;
  }

  /**
   * Пост в каналы бота: анонс (обложка + описание + кнопка «Участвовать») или итоги (кнопка «Проверить результаты»).
   * Web App-кнопки в каналах запрещены — кнопка ведёт по ссылке t.me/<bot>?startapp=gw_<id>.
   */
  async postToChannels(id: string, kind: 'announce' | 'results', chatIds?: string[]) {
    const g = await this.load(id);
    const targets = chatIds?.length ? chatIds : parseJson<string[]>(g.postChatIds, []);
    if (!targets.length) throw Errors.validation('Не выбраны каналы');
    const html = kind === 'announce' ? await this.announceHtml(g) : await this.resultsHtml(g);
    const button = await this.settings.text(kind === 'announce' ? 'gw.post.button' : 'gw.results.button');
    const replyMarkup = { inline_keyboard: [[{ text: button, url: await this.messaging.appLink(`gw_${g.id}`), style: kind === 'announce' ? 'success' : 'primary' }]] };
    const results = [];
    // file_id анимации: после первой успешной отправки дальше шлём по нему (быстрее, без пережатия).
    let fileId = g.tgFileId ?? null;
    for (const chatId of targets) {
      // Анонс — с обложкой; итоги NFT-розыгрыша — с той же анимацией.
      const useMedia = Boolean(g.mediaUrl) && (kind === 'announce' || Boolean(g.nftSlug));
      const mediaType = (g.mediaType === 'GIF' ? 'ANIMATION' : g.mediaType === 'VIDEO' ? 'VIDEO' : 'PHOTO') as MediaType;
      const media = useMedia
        ? { mediaUrl: (mediaType === 'ANIMATION' && fileId) || g.mediaUrl!, mediaType, shortCaption: `<b>${g.title}</b>`, ...(g.nftSlug ? { width: 720, height: 720 } : {}) }
        : {};
      // Подпись длиннее 1024: медиа уходит с названием, полный текст — следом отдельным сообщением.
      const r = await this.messaging.send(chatId, { html, replyMarkup, ...media });
      if (r.ok && r.fileId && !fileId && mediaType === 'ANIMATION' && useMedia) {
        fileId = r.fileId;
        await this.prisma.giveaway.update({ where: { id }, data: { tgFileId: fileId } });
      }
      results.push(r.ok ? { chatId, kind, ok: true, messageId: r.messageId, customEmojiDropped: r.customEmojiDropped, at: new Date().toISOString() } : { chatId, kind, ok: false, error: r.description, at: new Date().toISOString() });
    }
    const prev = parseJson<unknown[]>(g.postsJson, []);
    await this.prisma.giveaway.update({ where: { id }, data: { postsJson: JSON.stringify([...prev, ...results].slice(-50)) } });
    return results;
  }

  async cancel(id: string, by: string) {
    const g = await this.load(id);
    if (['FINISHED', 'CANCELLED'].includes(g.status)) throw Errors.notAllowed('Розыгрыш уже завершён');
    const fee = this.conditionsOf(g).fee;
    const economy = await this.settings.get('economy');
    let refunded = 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.giveaway.update({ where: { id }, data: { status: 'CANCELLED', finishedAt: new Date() } });
      if (fee) {
        const paid = await tx.giveawayEntry.findMany({ where: { giveawayId: id, feePaid: { gt: 0 } } });
        for (const e of paid) {
          const coins = fee.currency === 'XTR' ? e.feePaid * Math.max(1, economy.coinsPerStar) : e.feePaid;
          await tx.user.update({ where: { id: e.userId }, data: { coins: { increment: coins } } });
          refunded++;
        }
      }
    });
    await this.audit.event('GIVEAWAY_CANCELLED', { giveawayId: id, by, refunded });
    return { refunded };
  }

  async remove(id: string) {
    const g = await this.load(id);
    if (g.status !== 'DRAFT' && g.status !== 'CANCELLED') throw Errors.notAllowed('Удалить можно черновик или отменённый розыгрыш');
    await this.prisma.giveaway.delete({ where: { id } });
    return { ok: true };
  }

  /** Перед публикацией: может ли бот проверять каналы из условий. */
  async preflight(conditions: GiveawayConditions) {
    const channels = [];
    for (const ch of conditions.channels) channels.push({ chatId: ch.chatId, ...(await this.channels.botCanCheck(ch.chatId)) });
    return { channels, bot: this.telegram.enabled };
  }
}
