import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import type { Giveaway } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, AdminPrincipal, Critical, CurrentAdmin, RequirePerm } from './admin-auth';
import { AuditService } from '../common/audit.service';
import { BroadcastService } from '../bot/broadcast.service';
import { TelegramService } from '../telegram/telegram.service';
import { z } from 'zod';
import { tgPlain } from '../giveaways/giveaways.service';
import { ConditionsSchema, GiveawayInputSchema, GiveawaysService } from '../giveaways/giveaways.service';
import { NftRenderService } from '../gifts/nft-render.service';
import { Errors } from '../common/errors';


/** Розыгрыши в админке: конструктор, публикация с рассылкой, итоги, выдача, отмена. */
@Controller('admin/giveaways')
@UseGuards(AdminGuard)
@RequirePerm('giveaways.manage')
export class AdminGiveawaysController {
  constructor(
    private readonly giveaways: GiveawaysService,
    private readonly broadcasts: BroadcastService,
    private readonly telegram: TelegramService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly nftRender: NftRenderService,
  ) {}

  @Get()
  list() {
    return this.giveaways.adminList();
  }

  /** NFT по ссылке: картинка и характеристики сразу, анимация MP4 дорисовывается в фоне. */
  @Post('nft-preview')
  async nftPreview(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { link } = z.object({ link: z.string().trim().min(3).max(300) }).parse(body);
    const r = await this.nftRender.preview(link);
    await this.audit.admin(admin, 'giveaways.nft_preview', r.key, { link });
    return { ...r, fields: NftRenderService.giveawayFields(r) };
  }

  /** Опрос готовности анимации: status rendering | ready | failed. */
  @Get('nft-preview/:key')
  nftPreviewStatus(@Param('key') key: string) {
    const r = this.nftRender.status(key);
    if (!r) throw Errors.notFound('Предпросмотр NFT');
    return { ...r, fields: NftRenderService.giveawayFields(r) };
  }

  @Post('preflight')
  preflight(@Body() body: unknown) {
    return this.giveaways.preflight(ConditionsSchema.parse((body as { conditions?: unknown } | undefined)?.conditions ?? {}));
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.giveaways.adminGet(id);
  }

  @Post()
  async create(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const g = await this.giveaways.create(GiveawayInputSchema.parse(body), admin.telegramId);
    await this.audit.admin(admin, 'giveaways.create', g.id, { title: tgPlain(g.title) });
    return g;
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const g = await this.giveaways.update(id, GiveawayInputSchema.parse(body), admin.telegramId);
    await this.audit.admin(admin, 'giveaways.update', id);
    return g;
  }

  @Post(':id/publish')
  async publish(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const r = await this.giveaways.publish(id, admin.telegramId, (g) => this.notify(g, admin));
    await this.audit.admin(admin, 'giveaways.publish', id, { notified: r.notified });
    return r;
  }

  /** Отправить пост в каналы: анонс или итоги (кнопка «Проверить результаты»). */
  @Post(':id/post')
  async post(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { kind, chatIds } = z.object({ kind: z.enum(['announce', 'results']), chatIds: z.array(z.string().regex(/^(@[A-Za-z0-9_]{4,64}|-\d{5,20})$/)).max(10).default([]) }).parse(body);
    const r = await this.giveaways.postToChannels(id, kind, chatIds);
    await this.audit.admin(admin, 'giveaways.post', id, { kind, chats: r.length });
    return r;
  }

  @Post(':id/finish')
  async finish(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const r = await this.giveaways.finish(id, admin.telegramId);
    await this.audit.admin(admin, 'giveaways.finish', id, r);
    return r;
  }

  @Post(':id/award')
  async award(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const r = await this.giveaways.award(id);
    await this.audit.admin(admin, 'giveaways.award', id, r);
    return r;
  }

  @Post(':id/cancel')
  @Critical()
  async cancel(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const r = await this.giveaways.cancel(id, admin.telegramId);
    await this.audit.admin(admin, 'giveaways.cancel', id, r);
    return r;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const r = await this.giveaways.remove(id);
    await this.audit.admin(admin, 'giveaways.delete', id);
    return r;
  }

  /** Анонс в личку: рассылка всем, кто запускал бота, тем же текстом, что и пост в канал, с кнопкой «Участвовать». */
  private async notify(g: Giveaway, admin: AdminPrincipal): Promise<number | null> {
    if (!this.telegram.enabled) return null;
    const full = await this.giveaways.load(g.id);
    const html = await this.giveaways.announceHtml(full);
    return this.broadcasts.announceGiveaway(g, html, tgPlain(g.title), admin.telegramId);
  }
}
