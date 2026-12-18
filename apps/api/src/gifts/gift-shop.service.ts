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
import { RANDOM_NFT_SHOP_ITEM_ID, type ShopCustomItem } from '@fw/shared';
import { sha256 } from '../common/crypto';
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

  /** Все подарки Telegram (кеш 10 минут). */
  async telegramGifts(force = false): Promise<TgGift[]> {
    if (!this.telegram.enabled) return [];
    if (!force) {
      const cached = await this.kv.getJson<TgGift[]>(CATALOG_KEY);
      if (cached) return cached;
    }
    const res = await this.telegram.raw.getAvailableGifts();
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
  async catalog(forAdmin = false): Promise<{ enabled: boolean; gifts: ShopGift[]; items: { id: string; name: string; type?: string; imageUrl: string; price: number; mode: string; enabled: boolean; telegramGiftId?: string }[] }> {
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
    const items = (cfg.customItems ?? [])
      .filter((i) => forAdmin || i.enabled)
      .map((i) => ({ id: `item_${i.id}`, name: i.name, type: i.type, imageUrl: i.imageUrl, price: i.priceStars, mode: i.mode, enabled: i.enabled, telegramGiftId: i.mode === 'GIFT' && i.id !== RANDOM_NFT_SHOP_ITEM_ID ? i.telegramGiftId : undefined }));
    return { enabled: cfg.enabled, gifts, items };
  }

  /** Stars-баланс бота (getMyStarBalance). null — метод недоступен. */
  async botBalance(): Promise<number | null> {
    if (!this.telegram.enabled) return null;
    try {
      const r = await this.telegram.raw.getMyStarBalance();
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

    const item = cfg.customItems?.find((i) => i.enabled && `item_${i.id}` === giftId);
    if (giftId.startsWith('item_') && !item) throw Errors.notFound('Товар');
    if (item?.id === RANDOM_NFT_SHOP_ITEM_ID) return this.buyInventoryNft(user.id, giftId, key, item);
    if (item && item.mode !== 'GIFT') return this.buyItem(user, giftId, key, item);

    // В истории остаётся код товара. ID для sendGift и цена берутся только из настроек.
    const { gifts } = await this.catalog(Boolean(item));
    const targetId = item ? item.telegramGiftId : giftId;
    const gift = gifts.find((g) => g.id === targetId);
    if (!gift) throw Errors.notAllowed('Подарок сейчас недоступен в Telegram');
    const price = item?.priceStars ?? gift.price;

    try {
      const { purchase, duplicate } = await buyCore(
        {
          findByKey: (k) => this.prisma.giftPurchase.findUnique({ where: { idempotencyKey: k } }) as Promise<PurchaseRow | null>,
          debit: (uid, price, gid, k) =>
            this.prisma.$transaction(async (tx) => {
              const r = await tx.user.updateMany({ where: { id: uid, coins: { gte: price } }, data: { coins: { decrement: price } } });
              if (r.count === 0) return null;
              return tx.giftPurchase.create({ data: { userId: uid, giftId: gid, priceStars: price, status: 'PENDING', idempotencyKey: k } });
            }),
          sendGift: async (tg) => {
            await this.telegram.raw.sendGift({ user_id: Number(tg), gift_id: gift.id });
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
        { userId, telegramId: user.telegramId, giftId, price, key },
      );
      if (duplicate) return purchase;
      if (item?.buyerText?.trim()) await this.notify.toUser(user.telegramId, item.buyerText.trim()).catch(() => undefined);
      await this.audit.event('GIFT_SHOP_SENT', { giftId, telegramGiftId: gift.id, price, purchaseId: purchase.id }, { userId });
      return purchase;
    } catch (e) {
      if (e instanceof GiftShopError) {
        await this.audit.event('GIFT_SHOP_FAILED', { giftId, price, code: e.code }, { userId, severity: e.code === 'INSUFFICIENT' ? 'INFO' : 'WARN' });
        if (e.code === 'BOT_NO_STARS') {
          await this.notify.alertAdmins('gift_shop', '⚠️ Магазин подарков: у бота закончились Stars. Пополните баланс бота, иначе покупки не проходят (звёзды игрокам возвращаются).').catch(() => undefined);
        }
        throw new AppError(e.code === 'INSUFFICIENT' ? 'NOT_ENOUGH_COINS' : 'GIFT_SHOP_FAILED', e.message, 400);
      }
      throw e;
    }
  }

  private async buyInventoryNft(userId: string, giftId: string, key: string, item: ShopCustomItem) {
    // Цена обмена и оформление сохраняются для уже купленных NFT при изменении товара.
    const slug = `shop-random-nft-${sha256(JSON.stringify([item.priceStars, item.name, item.imageUrl]))}`;
    return this.prisma.$transaction(async (tx) => {
      const debit = await tx.user.updateMany({
        where: { id: userId, coins: { gte: item.priceStars } },
        data: { coins: { decrement: item.priceStars } },
      });
      if (!debit.count) throw new AppError('NOT_ENOUGH_COINS', 'Не хватает звёзд на балансе', 400);
      const purchase = await tx.giftPurchase.create({
        data: { userId, giftId, priceStars: item.priceStars, status: 'INVENTORY', idempotencyKey: key },
      });
      const prize = await tx.prize.upsert({
        where: { slug },
        update: {},
        create: {
          slug, name: item.name, imageUrl: item.imageUrl, type: 'NFT',
          starCost: item.priceStars, coinValue: item.priceStars, withdrawable: true, enabled: false,
        },
      });
      await tx.inventoryItem.create({
        data: { userId, prizeId: prize.id, source: 'PURCHASE', idemKey: `gift-shop:${purchase.id}` },
      });
      return purchase;
    });
  }

  /** Свой приз магазина: списание звёзд, сообщение покупателю из настроек, для ручных — заявка админам. */
  private async buyItem(user: User, giftId: string, key: string, item: ShopCustomItem) {
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.user.updateMany({ where: { id: user.id, coins: { gte: item.priceStars } }, data: { coins: { decrement: item.priceStars } } });
      if (r.count === 0) return null;
      return tx.giftPurchase.create({ data: { userId: user.id, giftId, priceStars: item.priceStars, status: item.mode === 'AUTO' ? 'PENDING' : 'MANUAL', idempotencyKey: key } });
    });
    if (!row) throw new AppError('NOT_ENOUGH_COINS', 'Не хватает звёзд на балансе', 400);

    const text = item.buyerText?.trim() || `Вы купили «${item.name}». Спасибо!`;
    const sent = await this.notify.toUser(user.telegramId, text).catch(() => ({ ok: false }));
    if (item.mode === 'AUTO') {
      if (!sent.ok) {
        await this.prisma.$transaction([
          this.prisma.user.update({ where: { id: user.id }, data: { coins: { increment: item.priceStars } } }),
          this.prisma.giftPurchase.update({ where: { id: row.id }, data: { status: 'FAILED', error: 'Не удалось отправить сообщение покупателю' } }),
        ]);
        throw new AppError('GIFT_SHOP_FAILED', 'Не удалось отправить сообщение. Откройте бота (/start) и попробуйте снова. Звёзды вернулись на баланс', 400);
      }
      await this.prisma.giftPurchase.update({ where: { id: row.id }, data: { status: 'SENT' } });
    } else {
      const who = user.username ? `@${user.username}` : user.telegramId;
      await this.notify
        .alertAdmins(`shop_manual:${row.id}`, `🛒 Покупка в магазине: «${item.name}» за ${item.priceStars} ⭐. Покупатель ${who} (id ${user.telegramId}). Выдайте вручную и отметьте «Выдано» в админке (Магазин подарков → История).`)
        .catch(() => undefined);
    }
    await this.audit.event('SHOP_ITEM_BOUGHT', { item: item.id, price: item.priceStars, mode: item.mode, purchaseId: row.id }, { userId: user.id });
    return { ...row, status: item.mode === 'AUTO' ? 'SENT' : 'MANUAL' };
  }

  /** Ручная заявка: выдано (SENT) или отклонено с возвратом звёзд (FAILED). */
  async resolveManual(id: string, done: boolean) {
    const p = await this.prisma.giftPurchase.findUnique({ where: { id }, include: { user: true } });
    if (!p || p.status !== 'MANUAL') throw Errors.validation('Заявка уже обработана');
    if (done) {
      const r = await this.prisma.giftPurchase.updateMany({ where: { id, status: 'MANUAL' }, data: { status: 'SENT' } });
      if (r.count === 0) throw Errors.validation('Заявка уже обработана');
      await this.notify.toUser(p.user.telegramId, '✅ Ваша покупка выдана. Спасибо!').catch(() => undefined);
    } else {
      await this.prisma.$transaction(async (tx) => {
        const r = await tx.giftPurchase.updateMany({ where: { id, status: 'MANUAL' }, data: { status: 'FAILED', error: 'Отклонено администратором' } });
        if (r.count === 0) throw Errors.validation('Заявка уже обработана');
        await tx.user.update({ where: { id: p.userId }, data: { coins: { increment: p.priceStars } } });
      });
      await this.notify.toUser(p.user.telegramId, `Покупка отклонена, ${p.priceStars} ⭐ вернулись на баланс.`).catch(() => undefined);
    }
    return { ok: true };
  }
}
