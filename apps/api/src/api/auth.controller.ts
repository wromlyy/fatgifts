import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { AuthResponse } from '@fw/shared';
import { validateInitData } from '../auth/telegram-init-data';
import { AllowNoCaptcha, CurrentUser, UserGuard, type UserRequest } from '../auth/guards';
import { jwtSecret } from '../auth/auth.middleware';
import { signJwt } from '../common/jwt';
import { AppError, Errors } from '../common/errors';
import { RateLimit } from '../common/rate-limit';
import { KvService } from '../common/kv.service';
import { sha256 } from '../common/crypto';
import { loadEnv } from '../config/env';
import { PlayerService } from '../game/player.service';
import { DeviceComponentsSchema, FingerprintService } from '../risk/fingerprint.service';
import { RiskService, RiskSignal } from '../risk/risk.service';
import { PrismaService } from '../prisma/prisma.service';
import type { User } from '@prisma/client';
import { IpGuardService } from '../risk/ip-guard.service';
import { clientIp } from '../risk/ip-guard.core';

const AuthBody = z.object({ initData: z.string().min(10).max(4096), device: DeviceComponentsSchema.optional() });

@Controller('auth')
export class AuthController {
  private readonly env = loadEnv();

  constructor(
    private readonly player: PlayerService,
    private readonly fingerprint: FingerprintService,
    private readonly risk: RiskService,
    private readonly kv: KvService,
    private readonly prisma: PrismaService,
    private readonly ipGuard: IpGuardService,
  ) {}

  /** Вход из Mini App: initData (HMAC + auth_date) → профиль → JWT на 12 часов. */
  @Post('telegram')
  @RateLimit({ limit: 20, windowSec: 60 })
  async telegram(@Body() body: unknown, @Req() req: UserRequest): Promise<AuthResponse & { deviceHash: string | null }> {
    const { initData, device } = AuthBody.parse(body);
    if (!this.env.BOT_TOKEN) throw new AppError('BOT_DISABLED', 'Бот не настроен', 503);
    let data;
    try {
      data = validateInitData(initData, this.env.BOT_TOKEN, 24 * 3600);
    } catch (err) {
      throw new AppError('UNAUTHORIZED', `initData: ${(err as Error).message}`, 401);
    }

    // Сигналы повторного использования initData и «старого» auth_date.
    const extra: RiskSignal[] = [];
    const ageSec = Math.floor(Date.now() / 1000) - data.authDate;
    if (ageSec > 3600) extra.push({ name: 'initdata_stale', points: 5 });
    const reuse = await this.kv.incr(`initdata:${sha256(data.hash)}`, 24 * 3600);
    if (reuse > 30) extra.push({ name: 'initdata_reused', points: 15 });
    if (!device) extra.push({ name: 'no_fingerprint', points: 10, device: true });

    const { user: created } = await this.player.ensureUser(data.user, { startParam: data.startParam });
    let user: User = created;
    if (user.status === 'BANNED' && (!user.bannedUntil || user.bannedUntil > new Date())) throw Errors.banned(user.banReason ?? undefined);

    let deviceHash: string | null = null;
    if (device) {
      const rec = await this.fingerprint.record(user.id, device, req.ip ?? null, { lastDeviceHash: user.lastDeviceHash, lastIp: user.lastIp });
      deviceHash = rec.hash;
      if (rec.deviceChanged || rec.ipChanged) {
        extra.push({ name: rec.deviceChanged ? 'device_changed' : 'ip_changed', points: 5, device: true });
        // Смена устройства/IP — повторная капча.
        await this.prisma.user.update({ where: { id: user.id }, data: { captchaRequired: true } });
      }
    }
    // Журнал входов и защита от мультиаккаунтов: за туннелем (Colab) IP берётся из X-Forwarded-For.
    const ip = clientIp(req.ip ?? null, req.headers?.['x-forwarded-for']);
    const guard = await this.ipGuard.onLogin(user, ip, deviceHash);
    if (guard.banned) throw Errors.banned('Слишком много аккаунтов с одного IP');
    await this.risk.assess(user, 'AUTH', { ip: req.ip, deviceHash, extra });
    await this.player.grantCampaignBonuses(user);
    user = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });

    const token = signJwt({ sub: user.id, typ: 'user', dev: deviceHash ?? undefined }, jwtSecret(), 12 * 3600);
    return { token, me: await this.player.me(user), deviceHash };
  }

  @Get('me')
  @UseGuards(UserGuard)
  @AllowNoCaptcha()
  me(@CurrentUser() user: User) {
    return this.player.me(user);
  }
}
