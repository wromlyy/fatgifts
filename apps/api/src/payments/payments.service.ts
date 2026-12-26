import { Injectable, Logger } from '@nestjs/common';
import type { Payment, User } from '@prisma/client';
import { STARS_CURRENCY, StarPackageDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { Cached } from '../common/cached';
import { TelegramService } from '../telegram/telegram.service';
import { SettingsService } from '../settings/settings.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { Errors, AppError } from '../common/errors';
import { randomToken } from '../common/crypto';
import { parseJson } from '../common/util';
import { InventoryService } from '../game/inventory.service';
import { createEntryTx, tgPlain } from '../giveaways/giveaways.service';

interface Granted {
  giveawayId?: string;
  ticket?: number;
  spins?: number;
  coins?: number;
  itemId?: string;
  coinsSpent?: number;
}

/**
 * Telegram Stars (XTR); криптокошельки — в CryptoPayService: createInvoiceLink → pre_checkout_query →
 * successful_payment. Идемпотентность по telegram_payment_charge_id и
 * условному переходу PENDING → PAID. Возвратов Stars нет.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
  ) {}

  packages(): Promise<StarPackageDto[]> {
    return this.packageList.get();
  }

  private readonly packageList = new Cached<StarPackageDto[]>(5_000, async () => {
    const now = new Date();
    const list = await this.prisma.starPackage.findMany({
      where: { enabled: true, AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: now } }] }, { OR: [{ validTo: null }, { validTo: { gt: now } }] }] },
      orderBy: { sortOrder: 'asc' },
    });
    return list.map((p) => ({ id: p.id, title: p.title, spins: p.spins, bonusSpins: p.bonusSpins, coins: p.coins, priceStars: p.priceStars, badge: p.badge, isPromo: p.isPromo }));
  });

  private async invoiceLink(payment: Payment, title: string, description: string): Promise<string> {
    if (!this.telegram.enabled) throw new AppError('BOT_DISABLED', 'Платежи недоступны', 503);
    // Для Stars provider_token не передаётся, currency = XTR, одна позиция цены.
    return this.telegram.raw.createInvoiceLink({
      title: title.slice(0, 32),
      description: description.slice(0, 255),
      payload: payment.payload,
      currency: STARS_CURRENCY,
      prices: [{ label: title.slice(0, 32), amount: payment.amountStars }],
    } as never);
  }

  async createPackageInvoice(user: User, packageId: string) {
    const pkg = await this.prisma.starPackage.findFirst({ where: { id: packageId, enabled: true } });
    if (!pkg) throw Errors.notFound('Пакет');
    const payment = await this.prisma.payment.create({
      data: { userId: user.id, purpose: pkg.isPromo ? 'PROMO_BUNDLE' : 'SPIN_PACKAGE', payload: `p_${randomToken(12)}`, amountStars: pkg.priceStars, packageId: pkg.id },
    });
    const total = pkg.spins + pkg.bonusSpins;
    const desc = `${total} прокрутов${pkg.bonusSpins ? ` (включая ${pkg.bonusSpins} бонусных)` : ''}${pkg.coins ? ` и ${pkg.coins} звёзд на баланс` : ''}`;
    return { paymentId: payment.id, link: await this.invoiceLink(payment, pkg.title, desc) };
  }

  /** Пополнение баланса внутренних звёзд на любую сумму. */
  async createBalanceInvoice(user: User, stars: number) {
    if (!(await this.settings.get('features')).topup) throw Errors.notAllowed('Функция отключена');
    // Начисление фиксируется в счёте: смена курса не меняет уже выставленный.
    const coins = stars * (await this.settingsEconomy()).coinsPerStar;
    const payment = await this.prisma.payment.create({
      data: { userId: user.id, purpose: 'BALANCE_TOPUP', payload: `c_${randomToken(12)}`, amountStars: stars, metaJson: JSON.stringify({ coins }) },
    });
    return { paymentId: payment.id, link: await this.invoiceLink(payment, 'Пополнение баланса', `${coins} звёзд на баланс в приложении`) };
  }

  /** Взнос за участие в розыгрыше (Telegram Stars). Участие засчитывается после оплаты. */
  async createGiveawayInvoice(user: User, giveaway: { id: string; title: string }, amount: number) {
    const pending = await this.prisma.payment.findFirst({
      where: { userId: user.id, purpose: 'GIVEAWAY_ENTRY', status: 'PENDING', amountStars: amount, metaJson: JSON.stringify({ giveawayId: giveaway.id }), createdAt: { gte: new Date(Date.now() - 30 * 60_000) } },
    });
    const payment =
      pending ??
      (await this.prisma.payment.create({
        data: { userId: user.id, purpose: 'GIVEAWAY_ENTRY', payload: `g_${randomToken(12)}`, amountStars: amount, metaJson: JSON.stringify({ giveawayId: giveaway.id }) },
      }));
    return { paymentId: payment.id, link: await this.invoiceLink(payment, 'Участие в розыгрыше', `Взнос за участие в розыгрыше «${tgPlain(giveaway.title)}»`.slice(0, 255)) };
  }

  /** Покупка подарка в магазине за Telegram Stars по реальной цене (Prize.starCost). */
  async createGiftInvoice(user: User, prizeId: string) {
    const prize = await this.prisma.prize.findFirst({ where: { id: prizeId, enabled: true, type: { in: ['REAL', 'VIRTUAL'] } } });
    if (!prize) throw Errors.notFound('Подарок');
    if (prize.stock !== null && prize.stock <= 0) throw Errors.notAllowed('Подарок закончился');
    const amount = prize.starCost > 0 ? prize.starCost : prize.coinValue;
    if (amount <= 0) throw Errors.notAllowed('Этот подарок не продаётся');
    const meta = JSON.stringify({ prizeId: prize.id });
    const pending = await this.prisma.payment.findFirst({
      where: { userId: user.id, purpose: 'GIFT_PURCHASE', status: 'PENDING', amountStars: amount, metaJson: meta, createdAt: { gte: new Date(Date.now() - 30 * 60_000) } },
    });
    const payment = pending ?? (await this.prisma.payment.create({ data: { userId: user.id, purpose: 'GIFT_PURCHASE', payload: `b_${randomToken(12)}`, amountStars: amount, metaJson: meta } }));
    return { paymentId: payment.id, stars: amount, link: await this.invoiceLink(payment, prize.name, `Подарок Telegram «${prize.name}» — попадёт в инвентарь, оттуда его можно отправить себе`) };
  }

  /** «Докинуть звёздами» недостающую разницу до подарка. */
  async createTopupInvoice(user: User, prizeId: string) {
    if (!(await this.settings.get('features')).topup) throw Errors.notAllowed('Функция отключена');
    const { prize, missingCoins, stars } = await this.inventory.topupQuote(user, prizeId);
    if (stars <= 0) throw Errors.validation('Звёзд уже достаточно — заберите подарок за звёзды');
    const payment = await this.prisma.payment.create({
      data: {
        userId: user.id,
        purpose: 'TOPUP_EXCHANGE',
        payload: `t_${randomToken(12)}`,
        amountStars: stars,
        metaJson: JSON.stringify({ prizeId, missingCoins, coinValue: prize.coinValue }),
      },
    });
    return { paymentId: payment.id, stars, link: await this.invoiceLink(payment, `${prize.name}`, `Доплата ${stars} Stars к звёздам на балансе, чтобы забрать «${prize.name}»`) };
  }

  /** pre_checkout_query: подтверждаем только известный, неоплаченный платёж с совпадающей суммой. */
  async preCheckout(q: { id: string; from: { id: number }; currency: string; total_amount: number; invoice_payload: string }) {
    const payment = await this.prisma.payment.findUnique({ where: { payload: q.invoice_payload }, include: { user: true } });
    let error: string | null = null;
    if (!payment) error = 'Платёж не найден';
    else if (payment.status !== 'PENDING') error = 'Платёж уже обработан';
    else if (q.currency !== STARS_CURRENCY) error = 'Неверная валюта';
    else if (q.total_amount !== payment.amountStars) error = 'Сумма изменилась, создайте платёж заново';
    else if (payment.user.telegramId !== String(q.from.id)) error = 'Платёж создан другим пользователем';
    else if (payment.user.status === 'BANNED') error = 'Аккаунт ограничен';
    else if (payment.purpose === 'GIFT_PURCHASE') {
      const meta = parseJson<{ prizeId: string }>(payment.metaJson, { prizeId: '' });
      const prize = await this.prisma.prize.findUnique({ where: { id: meta.prizeId } });
      if (!prize || !prize.enabled || (prize.stock !== null && prize.stock <= 0)) error = 'Подарок закончился';
    } else if (payment.purpose === 'GIVEAWAY_ENTRY') {
      const meta = parseJson<{ giveawayId: string }>(payment.metaJson, { giveawayId: '' });
      const g = await this.prisma.giveaway.findUnique({ where: { id: meta.giveawayId } });
      const joined = g ? await this.prisma.giveawayEntry.findUnique({ where: { giveawayId_userId: { giveawayId: g.id, userId: payment.userId } } }) : null;
      if (!g || g.status !== 'ACTIVE' || (g.endsAt && g.endsAt <= new Date()) || (g.maxParticipants && g.entriesCount >= g.maxParticipants)) error = 'Приём участников в розыгрыш закрыт';
      else if (joined) error = 'Вы уже участвуете в этом розыгрыше';
    }
    await this.telegram.raw.answerPreCheckoutQuery(error ? { pre_checkout_query_id: q.id, ok: false, error_message: error } : { pre_checkout_query_id: q.id, ok: true });
    if (error) this.logger.warn({ msg: 'pre_checkout rejected', payload: q.invoice_payload, error });
  }

  /** successful_payment. Повторная доставка апдейта не начисляет второй раз. */
  async onSuccessfulPayment(fromId: number, sp: { currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string; provider_payment_charge_id?: string }) {
    const dup = await this.prisma.payment.findUnique({ where: { telegramChargeId: sp.telegram_payment_charge_id } });
    if (dup) {
      await this.audit.event('PAYMENT_DUPLICATE', { chargeId: sp.telegram_payment_charge_id }, { userId: dup.userId, severity: 'WARN' });
      return dup;
    }
    const payment = await this.prisma.payment.findUnique({ where: { payload: sp.invoice_payload }, include: { package: true, user: true } });
    if (!payment || payment.user.telegramId !== String(fromId) || sp.currency !== STARS_CURRENCY) {
      await this.audit.event('PAYMENT_UNKNOWN', { payload: sp.invoice_payload, chargeId: sp.telegram_payment_charge_id, fromId }, { severity: 'CRITICAL' });
      return null;
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const r = await tx.payment.updateMany({
        where: { id: payment.id, status: 'PENDING' },
        data: { status: 'PAID', telegramChargeId: sp.telegram_payment_charge_id, providerChargeId: sp.provider_payment_charge_id ?? null, paidAt: new Date() },
      });
      if (r.count === 0) return null; // уже обработан параллельно
      const granted: Granted = {};
      if (payment.purpose === 'GIFT_PURCHASE') {
        // Покупка подарка в магазине по реальной цене.
        const meta = parseJson<{ prizeId: string }>(payment.metaJson, { prizeId: '' });
        const prize = await tx.prize.findUnique({ where: { id: meta.prizeId } });
        await tx.user.update({ where: { id: payment.userId }, data: { starsSpent: { increment: sp.total_amount } } });
        const stockOk = prize && prize.enabled && (prize.stock === null || (await tx.prize.updateMany({ where: { id: prize.id, stock: { gt: 0 } }, data: { stock: { decrement: 1 } } })).count > 0);
        if (prize && stockOk) {
          const item = await tx.inventoryItem.create({ data: { userId: payment.userId, prizeId: prize.id, source: 'PURCHASE', idemKey: `pay:${payment.id}` } });
          granted.itemId = item.id;
        } else {
          // Подарок закончился между счётом и оплатой — возвратов Stars нет, зачисляем внутренними звёздами.
          const coins = sp.total_amount * (await this.settingsEconomy()).coinsPerStar;
          await tx.user.update({ where: { id: payment.userId }, data: { coins: { increment: coins } } });
          granted.coins = coins;
        }
      } else if (payment.purpose === 'BALANCE_TOPUP') {
        const { coins } = parseJson<{ coins: number }>(payment.metaJson, { coins: sp.total_amount });
        await tx.user.update({ where: { id: payment.userId }, data: { coins: { increment: coins }, starsSpent: { increment: sp.total_amount } } });
        granted.coins = coins;
      } else if (payment.purpose === 'GIVEAWAY_ENTRY') {
        // Взнос за участие в розыгрыше: билет создаётся только после оплаты.
        const meta = parseJson<{ giveawayId: string }>(payment.metaJson, { giveawayId: '' });
        const g = await tx.giveaway.findUnique({ where: { id: meta.giveawayId } });
        const already = g ? await tx.giveawayEntry.findUnique({ where: { giveawayId_userId: { giveawayId: g.id, userId: payment.userId } } }) : null;
        const open = g && g.status === 'ACTIVE' && (!g.endsAt || g.endsAt > new Date()) && (!g.maxParticipants || g.entriesCount < g.maxParticipants);
        await tx.user.update({ where: { id: payment.userId }, data: { starsSpent: { increment: sp.total_amount } } });
        if (g && open && !already) {
          const entry = await createEntryTx(tx, g.id, payment.userId, { paymentId: payment.id, feePaid: sp.total_amount });
          Object.assign(granted, { giveawayId: g.id, ticket: entry.ticket });
        } else {
          // Розыгрыш закрылся между счётом и оплатой (или участие уже есть) — возвратов Stars нет,
          // поэтому сумма зачисляется внутренними звёздами.
          const coins = sp.total_amount * (await this.settingsEconomy()).coinsPerStar;
          await tx.user.update({ where: { id: payment.userId }, data: { coins: { increment: coins } } });
          granted.coins = coins;
        }
      } else if (payment.purpose === 'TOPUP_EXCHANGE') {
        const economy = await this.settingsEconomy();
        const meta = parseJson<{ prizeId: string; coinValue: number }>(payment.metaJson, { prizeId: '', coinValue: 0 });
        const addedCoins = sp.total_amount * economy.coinsPerStar;
        const prize = await tx.prize.findUnique({ where: { id: meta.prizeId } });
        const user = await tx.user.findUniqueOrThrow({ where: { id: payment.userId } });
        const stockOk = prize && prize.enabled && (prize.stock === null || prize.stock > 0);
        if (prize && stockOk && user.coins + addedCoins >= prize.coinValue) {
          const coinsSpent = prize.coinValue - addedCoins;
          if (prize.stock !== null) await tx.prize.update({ where: { id: prize.id }, data: { stock: { decrement: 1 } } });
          await tx.user.update({ where: { id: user.id }, data: { coins: { decrement: Math.max(0, coinsSpent) }, starsSpent: { increment: sp.total_amount } } });
          const item = await tx.inventoryItem.create({ data: { userId: user.id, prizeId: prize.id, source: 'PURCHASE', idemKey: `pay:${payment.id}` } });
          Object.assign(granted, { itemId: item.id, coinsSpent: Math.max(0, coinsSpent) });
        } else {
          // Внутренние звёзды потрачены между созданием инвойса и оплатой — зачисляем оплату внутренними звёздами, без потерь.
          await tx.user.update({ where: { id: user.id }, data: { coins: { increment: addedCoins }, starsSpent: { increment: sp.total_amount } } });
          granted.coins = addedCoins;
        }
      } else {
        const pkg = payment.package;
        const spins = (pkg?.spins ?? 0) + (pkg?.bonusSpins ?? 0);
        const coins = pkg?.coins ?? 0;
        // Купленные прокруты (вместе с бонусными из пакета) — отдельный счётчик с повышенным шансом.
        await tx.user.update({ where: { id: payment.userId }, data: { paidSpins: { increment: spins }, coins: { increment: coins }, starsSpent: { increment: sp.total_amount } } });
        Object.assign(granted, { spins, coins });
      }
      return tx.payment.update({ where: { id: payment.id }, data: { grantedJson: JSON.stringify(granted) } });
    });

    if (result) {
      this.events.emit('payment.paid', { userId: payment.userId, paymentId: payment.id, amountStars: payment.amountStars });
      const g = parseJson<Granted>(result.grantedJson, {});
      if (g.giveawayId) this.events.emit('giveaway.joined', { giveawayId: g.giveawayId, userId: payment.userId });
      this.logger.log({ msg: 'payment paid', paymentId: payment.id, stars: payment.amountStars, purpose: payment.purpose });
    }
    return result;
  }

  private settingsEconomy() {
    return this.settings.get('economy');
  }

  async summary(from: Date) {
    const [paid, crypto, giftCost] = await Promise.all([
      this.prisma.payment.aggregate({ where: { status: 'PAID', currency: 'XTR', paidAt: { gte: from } }, _sum: { amountStars: true }, _count: true }),
      this.prisma.payment.aggregate({ where: { status: 'PAID', currency: 'USD', paidAt: { gte: from } }, _sum: { amountStars: true }, _count: true }),
      this.prisma.giftDispatch.aggregate({ where: { status: 'SENT', finishedAt: { gte: from } }, _sum: { starsCost: true }, _count: true }),
    ]);
    const income = paid._sum.amountStars ?? 0;
    const spent = giftCost._sum.starsCost ?? 0;
    // Крипта приходит в кошелёк, а не в Stars: показываем отдельно и в маржу не складываем.
    return { cryptoStars: crypto._sum.amountStars ?? 0, cryptoCount: crypto._count, income, incomeCount: paid._count, giftsCost: spent, giftsSent: giftCost._count, margin: income - spent };
  }
}
