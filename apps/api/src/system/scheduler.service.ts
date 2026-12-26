import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ReferralsService } from '../game/referrals.service';
import { TriggersService } from '../bot/triggers.service';
import { BackupService } from './backup.service';
import { LifecycleService } from '../common/lifecycle.service';
import { KvService } from '../common/kv.service';
import { GiveawaysService } from '../giveaways/giveaways.service';
import { GiftAccountService } from '../gifts/gift-account.service';
import { CryptoPayService } from '../payments/crypto-pay.service';
import { loadEnv } from '../config/env';
import { stat } from 'node:fs/promises';
import { addDays, dayKey } from '../common/util';

/** Периодические задачи в одном процессе (без внешнего cron). */
@Injectable()
export class SchedulerService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(SchedulerService.name);
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly referrals: ReferralsService,
    private readonly triggers: TriggersService,
    private readonly backup: BackupService,
    private readonly lifecycle: LifecycleService,
    private readonly kv: KvService,
    private readonly giveaways: GiveawaysService,
    private readonly giftAccount: GiftAccountService,
    private readonly crypto: CryptoPayService,
  ) {}

  onModuleInit() {
    if (this.env.NODE_ENV === 'test') return;
    this.every(10 * 60_000, 'referral-holds', () => this.referrals.processHolds());
    this.every(10 * 60_000, 'ban-expiry', () => this.expireBans());
    this.every(15 * 60_000, 'triggers', () => this.triggers.run());
    this.every(5 * 60_000, 'daily-backup', () => this.dailyBackup());
    this.every(10 * 60_000, 'auto-backup', () => this.autoBackup());
    this.every(6 * 3_600_000, 'cleanup', () => this.cleanup());
    this.every(20_000, 'crypto-payments', () => (this.cryptoRun ??= this.crypto.tick().finally(() => (this.cryptoRun = null))));
    this.every(30_000, 'giveaways', () => this.giveaways.tick());
    // Баланс Stars подарочного аккаунта обновляется сам (виден в админке).
    this.every(60_000, 'gift-balance', async () => {
      if (this.giftAccount.connected) await this.giftAccount.refreshBalance();
    });
  }

  onApplicationShutdown() {
    for (const t of this.timers) clearInterval(t);
  }

  private every(ms: number, name: string, fn: () => Promise<unknown>) {
    const t = setInterval(() => {
      if (this.lifecycle.isShuttingDown) return;
      fn().catch((err) => this.logger.error({ msg: 'job failed', job: name, error: String((err as Error)?.message ?? err) }));
    }, ms);
    t.unref();
    this.timers.push(t);
  }

  /** Медленный сервис оплаты не должен запускать второй обход поверх первого. */
  private cryptoRun: Promise<void> | null = null;

  private lastAutoBackup = 0;

  /** Бэкап в Telegram каждые 10 минут, если база менялась с прошлого раза. */
  private async autoBackup() {
    if (!this.prisma.isSqlite || !this.env.BOT_TOKEN) return;
    const file = this.env.DATABASE_URL.slice('file:'.length);
    let changed = 0;
    for (const f of [file, `${file}-wal`]) changed = Math.max(changed, await stat(f).then((s) => s.mtimeMs, () => 0));
    if (changed <= this.lastAutoBackup) return;
    await this.lifecycle.track(this.backup.run('auto'));
    this.lastAutoBackup = Date.now();
  }

  private async dailyBackup() {
    if (!this.prisma.isSqlite || new Date().getUTCHours() !== this.env.BACKUP_CRON_HOUR_UTC) return;
    if (!(await this.kv.setNx(`job:backup:${dayKey()}`, '1', 26 * 3600))) return;
    await this.lifecycle.track(this.backup.run('daily'));
  }

  private async expireBans() {
    const now = new Date();
    const expired = await this.prisma.user.findMany({ where: { status: 'BANNED', bannedUntil: { lte: now } }, select: { id: true } });
    for (const u of expired) {
      await this.prisma.user.update({ where: { id: u.id }, data: { status: 'ACTIVE', bannedUntil: null, banReason: null } });
      await this.prisma.ban.updateMany({ where: { userId: u.id, kind: 'BAN', liftedAt: null }, data: { liftedAt: now, liftedBy: 'system:expired' } });
    }
  }

  private async cleanup() {
    const old = addDays(new Date(), -30);
    await this.prisma.captcha.deleteMany({ where: { issuedAt: { lt: old } } });
    // Просроченные инвойсы: pre_checkout_query по ним будет отклонён, списания не произойдёт.
    await this.prisma.payment.updateMany({ where: { status: 'PENDING', createdAt: { lt: addDays(new Date(), -2) } }, data: { status: 'FAILED' } });
  }
}
