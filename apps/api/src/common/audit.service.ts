import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export type Severity = 'INFO' | 'WARN' | 'CRITICAL';

/** Журнал срабатываний (AuditEvent) и действий админов (AdminLog). */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async event(type: string, details: Record<string, unknown>, opts: { userId?: string | null; severity?: Severity } = {}) {
    const severity = opts.severity ?? 'INFO';
    try {
      await this.prisma.auditEvent.create({
        data: { type, severity, userId: opts.userId ?? null, detailsJson: JSON.stringify(details) },
      });
    } catch (err) {
      this.logger.error({ msg: 'audit write failed', type, error: String(err) });
    }
    if (severity !== 'INFO') this.logger.warn({ msg: 'audit', type, severity, userId: opts.userId, ...details });
  }

  async admin(admin: { telegramId: string; role: string }, action: string, target: string | null, details?: unknown, ip?: string | null) {
    await this.prisma.adminLog.create({
      data: {
        adminTelegramId: admin.telegramId,
        role: admin.role,
        action,
        target,
        detailsJson: details === undefined ? null : JSON.stringify(details),
        ip: ip ?? null,
      },
    });
  }
}
