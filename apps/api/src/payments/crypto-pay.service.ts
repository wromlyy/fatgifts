import { Injectable, Logger } from '@nestjs/common';
import type { Payment, User } from '@prisma/client';
import { cryptoTopup, type TopupMethods } from '@fw/shared';
import { decryptAesGcm, encryptAesGcm, randomToken } from '../common/crypto';
import { AppError, Errors } from '../common/errors';
import { EventsService } from '../common/events.service';
import { parseJson } from '../common/util';
import { GiftAccountService } from '../gifts/gift-account.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { CRYPTO_API, CRYPTO_PROVIDERS, CryptoApiError, type CryptoAsset, type CryptoProvider } from './crypto-providers';

const KEYS = 'crypto.keys.v1';
const TTL_SEC = 3600;
type Keys = Partial<Record<CryptoProvider, { token: string; name: string }>>;
interface Meta { coins: number; spins?: number; provider: CryptoProvider; usd: string; asset: CryptoAsset }

/**
 * Пополнение баланса и пакеты круток через криптокошельки. Ключи сервисов вводятся в админке и хранятся
 * зашифрованными. Начисление — только после ответа сервиса «оплачен», один раз.
 */
@Injectable()
export class CryptoPayService {
  private readonly logger = new Logger(CryptoPayService.name);
  private readonly checked = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly account: GiftAccountService,
    private readonly events: EventsService,
  ) {}

  private async keys(): Promise<Keys> {
    const row = await this.prisma.systemMeta.findUnique({ where: { key: KEYS } });
    if (!row) return {};
    try {
      return JSON.parse(decryptAesGcm(row.value, this.account.key)) as Keys;
    } catch {
      this.logger.warn({ msg: 'cannot decrypt crypto keys: encryption key changed?' });
      return {};
    }
  }

  private async saveKeys(keys: Keys) {
    const value = encryptAesGcm(JSON.stringify(keys), this.account.key);
    await this.prisma.systemMeta.upsert({ where: { key: KEYS }, create: { key: KEYS, value }, update: { value } });
  }

  /** Для админки: сами ключи наружу не отдаются. */
  async admin() {
    const keys = await this.keys();
    return CRYPTO_PROVIDERS.map((id) => ({ id, connected: Boolean(keys[id]), name: keys[id]?.name ?? null }));
  }

  async connect(provider: CryptoProvider, token: string) {
    const name = await this.guard(() => CRYPTO_API[provider].check(token));
    await this.saveKeys({ ...(await this.keys()), [provider]: { token, name } });
    return { name };
  }

  async disconnect(provider: CryptoProvider) {
    const { [provider]: _removed, ...rest } = await this.keys();
    await this.saveKeys(rest);
  }

  async methods(): Promise<TopupMethods> {
    const [keys, crypto, features, { coinsPerStar }] = await Promise.all([this.keys(), this.settings.get('crypto'), this.settings.get('features'), this.settings.get('economy')]);
    return { ...crypto, coinsPerStar, providers: features.topup ? CRYPTO_PROVIDERS.filter((id) => keys[id]) : [] };
  }

  async create(user: User, input: { provider: CryptoProvider; asset: CryptoAsset; stars?: number; packageId?: string }) {
    const { provider, packageId } = input;
    const [methods, keys] = await Promise.all([this.methods(), this.keys()]);
    const key = keys[provider];
    if (!key || !methods.providers.includes(provider)) throw Errors.notAllowed('Этот способ оплаты выключен');
    const now = new Date();
    const pkg = packageId
      ? await this.prisma.starPackage.findFirst({ where: { id: packageId, enabled: true, AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: now } }] }, { OR: [{ validTo: null }, { validTo: { gt: now } }] }] } })
      : null;
    if (packageId && !pkg) throw Errors.notFound('Пакет');
    const stars = pkg ? pkg.priceStars : input.stars ?? 0;
    if (stars < methods.minStars || stars > methods.maxStars) throw Errors.validation(`Сумма от ${methods.minStars} до ${methods.maxStars} звёзд`);
    // В Wallet монету выбирает покупатель уже в кошельке, поэтому бонуса за Gram там нет.
    const asset: CryptoAsset = provider === 'wallet' ? 'USDT' : input.asset;
    // Бонус за Gram — только к пополнению баланса. Начисление фиксируется в счёте: правка пакета его не меняет.
    const quote = cryptoTopup(methods, stars, asset === 'GRAM' && !pkg);
    const { usd } = quote;
    const coins = pkg ? pkg.coins : quote.coins;
    const spins = pkg ? pkg.spins + pkg.bonusSpins : 0;
    const meta: Meta = { coins, spins, provider, usd, asset };
    const payment = await this.prisma.payment.create({
      data: { userId: user.id, purpose: pkg ? (pkg.isPromo ? 'PROMO_BUNDLE' : 'SPIN_PACKAGE') : 'BALANCE_TOPUP', packageId: pkg?.id ?? null, payload: `x_${randomToken(12)}`, amountStars: stars, currency: 'USD', metaJson: JSON.stringify(meta) },
    });
    try {
      const invoice = await this.guard(() => CRYPTO_API[provider].create(key.token, { paymentId: payment.id, usd, asset, telegramId: user.telegramId, ttlSec: TTL_SEC, description: pkg ? `Премиум-крутки: ${spins}` : `${coins} звёзд на баланс` }));
      await this.prisma.payment.update({ where: { id: payment.id }, data: { providerChargeId: invoice.id } });
      return { paymentId: payment.id, link: invoice.link };
    } catch (err) {
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
      throw err;
    }
  }

  /** Спросить сервис об оплате. Чаще раза в 2,5 с по одному счёту не ходим. */
  async refresh(payment: Payment): Promise<void> {
    if (payment.currency !== 'USD' || payment.status !== 'PENDING' || !payment.providerChargeId) return;
    if (Date.now() - (this.checked.get(payment.id) ?? 0) < 2500) return;
    if (this.checked.size > 1000) this.checked.clear();
    this.checked.set(payment.id, Date.now());
    const meta = parseJson<Meta | null>(payment.metaJson, null);
    const key = meta && (await this.keys())[meta.provider];
    if (!meta || !key) return;
    const status = await CRYPTO_API[meta.provider].status(key.token, payment.providerChargeId);
    if (status === 'FAILED') await this.prisma.payment.updateMany({ where: { id: payment.id, status: 'PENDING' }, data: { status } });
    if (status !== 'PAID') return;
    const spins = meta.spins ?? 0;
    const paid = await this.prisma.$transaction(async (tx) => {
      const r = await tx.payment.updateMany({ where: { id: payment.id, status: 'PENDING' }, data: { status: 'PAID', paidAt: new Date(), grantedJson: JSON.stringify({ spins, coins: meta.coins }) } });
      if (!r.count) return false;
      await tx.user.update({ where: { id: payment.userId }, data: { coins: { increment: meta.coins }, paidSpins: { increment: spins }, starsSpent: { increment: payment.amountStars } } });
      return true;
    });
    if (!paid) return;
    this.events.emit('payment.paid', { userId: payment.userId, paymentId: payment.id, amountStars: payment.amountStars });
    this.logger.log({ msg: 'crypto payment paid', paymentId: payment.id, provider: meta.provider, usd: meta.usd });
  }

  /** Фоновый опрос: игрок мог закрыть приложение сразу после оплаты. */
  async tick() {
    const pending = await this.prisma.payment.findMany({
      where: { currency: 'USD', status: 'PENDING', providerChargeId: { not: null }, createdAt: { gte: new Date(Date.now() - 24 * 3_600_000) } },
      orderBy: { updatedAt: 'asc' },
      take: 40,
    });
    for (const p of pending) {
      // updatedAt сдвигается, чтобы при длинной очереди счета проверялись по кругу.
      await this.prisma.payment.updateMany({ where: { id: p.id, status: 'PENDING' }, data: { updatedAt: new Date() } });
      await this.refresh(p).catch((err) => this.logger.warn({ msg: 'crypto check failed', paymentId: p.id, error: String((err as Error)?.message ?? err) }));
    }
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof CryptoApiError) throw new AppError('PAYMENT_PROVIDER', err.message, 502);
      throw err;
    }
  }
}
