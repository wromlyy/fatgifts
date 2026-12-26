import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { sha256 } from '../common/crypto';
import { subnetOf } from '../common/util';

/** Компоненты отпечатка, которые собирает Mini App (apps/webapp/src/lib/fingerprint.ts). */
export const DeviceComponentsSchema = z
  .object({
    canvas: z.string().max(128).optional(),
    webgl: z.string().max(256).optional(),
    audio: z.string().max(64).optional(),
    screen: z.string().max(64).optional(),
    timezone: z.string().max(64).optional(),
    language: z.string().max(32).optional(),
    userAgent: z.string().max(512).optional(),
    platform: z.string().max(64).optional(),
    tgPlatform: z.string().max(32).optional(),
    cores: z.number().int().min(0).max(256).optional(),
    memory: z.number().min(0).max(1024).optional(),
    touch: z.number().int().min(0).max(32).optional(),
  })
  .strict();
export type DeviceComponents = z.infer<typeof DeviceComponentsSchema>;

export interface DeviceRecordResult {
  hash: string;
  deviceChanged: boolean;
  ipChanged: boolean;
}

@Injectable()
export class FingerprintService {
  constructor(private readonly prisma: PrismaService) {}

  /** Хэш считается на сервере из стабильных компонентов (UA и язык меняются при обновлениях — не входят). */
  hash(c: DeviceComponents): string {
    const stable = [c.canvas, c.webgl, c.audio, c.screen, c.timezone, c.platform, c.cores, c.memory, c.touch].map((v) => v ?? '').join('|');
    return sha256(`fp:v1:${stable}`).slice(0, 40);
  }

  async record(userId: string, c: DeviceComponents, ip: string | null, prev: { lastDeviceHash: string | null; lastIp: string | null }): Promise<DeviceRecordResult> {
    const hash = this.hash(c);
    const now = new Date();
    await this.prisma.deviceFingerprint.upsert({
      where: { hash_userId: { hash, userId } },
      create: {
        hash,
        userId,
        ip,
        subnet: subnetOf(ip),
        userAgent: c.userAgent,
        platform: c.platform ?? c.tgPlatform,
        timezone: c.timezone,
        language: c.language,
        screen: c.screen,
        rawJson: JSON.stringify(c),
      },
      update: { ip, subnet: subnetOf(ip), lastSeenAt: now, seenCount: { increment: 1 }, userAgent: c.userAgent },
    });
    const deviceChanged = Boolean(prev.lastDeviceHash && prev.lastDeviceHash !== hash);
    const ipChanged = Boolean(prev.lastIp && ip && subnetOf(prev.lastIp) !== subnetOf(ip));
    if (prev.lastDeviceHash !== hash || prev.lastIp !== ip) {
      // Смена устройства/IP — повторная капча.
      await this.prisma.user.updateMany({ where: { id: userId }, data: { lastDeviceHash: hash, lastIp: ip, ...(deviceChanged || ipChanged ? { captchaRequired: true } : {}) } });
    }
    return { hash, deviceChanged, ipChanged };
  }

  /** Связи аккаунта: общие устройства и IP (карта связей в админке). */
  async links(userId: string) {
    const devices = await this.prisma.deviceFingerprint.findMany({ where: { userId } });
    const hashes = devices.map((d) => d.hash);
    const ips = devices.map((d) => d.ip).filter((x): x is string => Boolean(x));
    const [byDevice, byIp] = await Promise.all([
      this.prisma.deviceFingerprint.findMany({
        where: { hash: { in: hashes }, userId: { not: userId } },
        select: { userId: true, hash: true, user: { select: { telegramId: true, username: true, riskScore: true, status: true } } },
      }),
      ips.length
        ? this.prisma.deviceFingerprint.findMany({
            where: { ip: { in: ips }, userId: { not: userId } },
            select: { userId: true, ip: true, user: { select: { telegramId: true, username: true, riskScore: true, status: true } } },
            take: 200,
          })
        : Promise.resolve([]),
    ]);
    return { devices, byDevice, byIp };
  }
}
