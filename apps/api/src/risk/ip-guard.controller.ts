import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard, AdminPrincipal, CurrentAdmin, Critical, RequirePerm } from '../admin/admin-auth';
import { AuditService } from '../common/audit.service';
import { SettingsService } from '../settings/settings.service';
import { IpGuardService } from './ip-guard.service';
import { normalizeIp, isPrivateIp } from './ip-guard.core';

const IpBody = z.object({ ip: z.string().min(2).max(64).refine((ip) => !isPrivateIp(ip)) });
const SettingsBody = z.object({
  enabled: z.boolean().optional(),
  maxAccountsPerIp: z.number().int().min(1).max(1000).optional(),
  windowHours: z.number().int().min(1).max(24 * 365).optional(),
  whitelist: z.array(z.string().min(2).max(64)).max(500).optional(),
});

/** Админка «Входы и IP». */
@Controller('admin/ip')
@UseGuards(AdminGuard)
export class AdminIpController {
  constructor(
    private readonly guard: IpGuardService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePerm('risk.manage')
  overview(@Query('q') q?: string) {
    return this.guard.overview(q);
  }

  @Get('user/:id')
  @RequirePerm('users.view')
  user(@Param('id') id: string) {
    return this.guard.forUser(id);
  }

  @Post('lift-automatic')
  @Critical()
  @RequirePerm('users.ban')
  async liftAutomatic(@CurrentAdmin() admin: AdminPrincipal) {
    const count = await this.guard.liftAutomaticBans(admin.telegramId);
    await this.audit.admin(admin, 'ip.liftAutomatic', null, { count });
    return { count };
  }

  @Post('ban')
  @Critical()
  @RequirePerm('users.ban')
  async ban(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const ip = normalizeIp(IpBody.parse(body ?? {}).ip)!;
    const banned = await this.guard.banIp(ip, admin.telegramId);
    await this.audit.admin(admin, 'ip.banAll', ip, { banned });
    return { banned };
  }

  @Put('settings')
  @RequirePerm('risk.manage')
  async update(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const patch = SettingsBody.parse(body ?? {});
    const next = await this.settings.update('ipGuard', patch, admin.telegramId);
    await this.audit.admin(admin, 'ipGuard.settings', null, patch);
    return next;
  }
}
