import { Injectable, Logger } from '@nestjs/common';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from '../telegram/telegram.service';
import { KvService } from '../common/kv.service';
import { AuditService } from '../common/audit.service';
import { NotifyService } from '../bot/notify.service';
import { KeyedMutex, MutexBusyError } from '../common/mutex';
import { AppError, Errors } from '../common/errors';
import { startOfUtcDay } from '../common/util';
import { GiftShopError, buyCore, priceWithMarkup, type PurchaseRow } from './gift-shop.core';

export interface ShopGift {
  id: string;
  emoji: string | null;
  stickerFileId: string | null;
  starCount: number; // себестоимость для бота, Stars
  price: number; // цена для игрока, звёзды с баланса
  remaining: number | null; // для лимитированных подарков
  allowed: boolean; // продаётся ли (настройка админки)
}

interface TgGift {
  id: string;
  star_count: number;
  remaining_count?: number;
  total_count?: number;
  sticker?: { emoji?: string; file_id?: string };
}

const CATALOG_KEY = 'giftshop:catalog';
const CATALOG_TTL_SEC = 600;

/**
 * Магазин подарков Telegram за звёзды с баланса игрока (User.coins — те же звёзды, что начисляет админ).
 * Бот платит Telegram из своего Stars-баланса (sendGift), поэтому при любой ошибке звёзды игроку возвращаются.
 */
@Injectable()
export class GiftShopService {
  private readonly logger = new Logger(GiftShopService.name);
  private readonly mutex = new KeyedMutex();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
    private readonly kv: KvService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
  ) {}

  private get api(): any {
    return this.telegram.raw as any;
  }

  /** Все подарки Telegram (кеш 10 минут). */
  async telegramGifts(force = false): Promise<TgGift[]> {
    if (!this.telegram.enabled) return [];
    if (!force) {
      const cached = await this.kv.getJson<TgGift[]>(CATALOG_KEY);
      if (cached) return cached;
    }
    const res = await this.api.getAvailableGifts({});
    const gifts: TgGift[] = (res?.gifts ?? []).map((g: TgGift) => ({
      id: String(g.id),
      star_count: g.star_count,
      remaining_count: g.remaining_count,
      total_count: g.total_count,
      sticker: g.sticker ? { emoji: g.sticker.emoji, file_id: g.sticker.file_id } : undefined,
    }));
    await this.kv.setJson(CATALOG_KEY, gifts, CATALOG_TTL_SEC);
    return gifts;
  }

  /** Каталог с ценами и признаком «продаётся». forAdmin — показать и выключенные. */
  async catalog(forAdmin = false): Promise<{ enabled: boolean; gifts: ShopGift[] }> {
    const cfg = await this.settings.get('giftShop');
    let raw: TgGift[] = [];
    try {
      raw = await this.telegramGifts();
    } catch (err) {
      this.logger.warn({ msg: 'getAvailableGifts failed', error: String(err) });
    }
    const allowedSet = new Set(cfg.allowedGiftIds ?? []);
    const gifts = raw
      .filter((g) => g.remaining_count === undefined || g.remaining_count > 0)
      .map<ShopGift>((g) => ({
        id: g.id,
        emoji: g.sticker?.emoji ?? null,
        stickerFileId: g.sticker?.file_id ?? null,
        starCount: g.star_count,
        price: priceWithMarkup(g.star_count, cfg.markupPercent),
        remaining: g.remaining_count ?? null,
        allowed: allowedSet.size === 0 || allowedSet.has(g.id),
      }))
      .filter((g) => forAdmin || g.allowed)
      .sort((a, b) => a.price - b.price);
    return { enabled: cfg.enabled, gifts };
  }

  /** Stars-баланс бота (getMyStarBalance). null — метод недоступен. */
  async botBalance(): Promise<number | null> {
    if (!this.telegram.enabled) return null;
    try {
      const r = await this.api.getMyStarBalance({});
      return typeof r?.amount === 'number' ? r.amount : null;
    } catch {
      return null;
    }
  }

  async history(userId: string) {
    return this.prisma.giftPurchase.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async adminHistory(take = 100) {
    return this.prisma.giftPurchase.findMany({ orderBy: { createdAt: 'desc' }, take, include: { user: { select: { id: true, telegramId: true, username: true, firstName: true } } } });
  }

  async buy(user: User, giftId: string, idempotencyKey: string) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(idempotencyKey)) throw Errors.validation('Некорректный ключ');
    if (!/^[0-9A-Za-z_-]{1,64}$/.test(giftId)) throw Errors.validation('Некорректный подарок');
    try {
      return await this.mutex.run(`gs:${user.id}`, () => this.buyLocked(user.id, giftId, `${user.id}:${idempotencyKey}`), { tryOnly: true });
    } catch (e) {
      if (e instanceof MutexBusyError) throw Errors.busy();
      throw e;
    }
  }

  private async buyLocked(userId: string, giftId: string, key: string) {
    const dup = await this.prisma.giftPurchase.findUnique({ where: { idempotencyKey: key } });
    if (dup) return dup;

    const cfg = await this.settings.get('giftShop');
    if (!cfg.enabled) throw Errors.notAllowed('Магазин подарков сейчас закрыт');

    // Те же проверки, что и при выводе: бан, блок вывода, капча.
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.status === 'BANNED') throw Errors.banned();
    if (user.withdrawBlocked) throw Errors.withdrawDenied('Покупка подарков для аккаунта ограничена');
    if (user.captchaRequired || !user.captchaPassedAt) throw Errors.captcha({ reason: 'GIFT_SHOP' });

    const today = await this.prisma.giftPurchase.count({ where: { userId, status: { not: 'FAILED' }, createdAt: { gte: startOfUtcDay(new Date()) } } });
    if (today >= cfg.dailyLimitPerUser) throw Errors.withdrawDenied('Лимит покупок на сегодня исчерпан');

    const { gifts } = await this.catalog(false);
    const gift = gifts.find((g) => g.id === giftId);
    if (!gift) throw Errors.notFound('Подарок');

    try {
      const { purchase } = await buyCore(
        {
          findByKey: (k) => this.prisma.giftPurchase.findUnique({ where: { idempotencyKey: k } }) as Promise<PurchaseRow | null>,
          debit: (uid, price, gid, k) =>
            this.prisma.$transaction(async (tx) => {
              const r = await tx.user.updateMany({ where: { id: uid, coins: { gte: price } }, data: { coins: { decrement: price } } });
              if (r.count === 0) return null;
              return tx.giftPurchase.create({ data: { userId: uid, giftId: gid, priceStars: price, status: 'PENDING', idempotencyKey: k } });
            }),
          sendGift: async (tg, gid) => {
            await this.api.sendGift({ user_id: Number(tg), gift_id: gid });
          },
          markSent: async (id) => {
            await this.prisma.giftPurchase.update({ where: { id }, data: { status: 'SENT' } });
          },
          refund: async (uid, price, id, error) => {
            await this.prisma.$transaction([
              this.prisma.user.update({ where: { id: uid }, data: { coins: { increment: price } } }),
              this.prisma.giftPurchase.update({ where: { id }, data: { status: 'FAILED', error } }),
            ]);
          },
        },
        { userId, telegramId: user.telegramId, giftId, price: gift.price, key },
      );
      await this.audit.event('GIFT_SHOP_SENT', { giftId, price: gift.price, purchaseId: purchase.id }, { userId });
      return purchase;
    } catch (e) {
      if (e instanceof GiftShopError) {
        await this.audit.event('GIFT_SHOP_FAILED', { giftId, price: gift.price, code: e.code }, { userId, severity: e.code === 'INSUFFICIENT' ? 'INFO' : 'WARN' });
        if (e.code === 'BOT_NO_STARS') {
          await this.notify.alertAdmins('gift_shop', '⚠️ Магазин подарков: у бота закончились Stars. Пополните баланс бота, иначе покупки не проходят (звёзды игрокам возвращаются).').catch(() => undefined);
        }
        throw new AppError(e.code === 'INSUFFICIENT' ? 'NOT_ENOUGH_COINS' : 'GIFT_SHOP_FAILED', e.message, 400);
      }
      throw e;
    }
  }
}
