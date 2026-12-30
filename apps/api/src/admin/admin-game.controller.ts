import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ROAD_LEVEL_IDS, roadTableError, upgradeProblem, upgradeRulesError, type UpgradeRules, minesRulesError, type MinesRules, buildDropTable, DEFAULT_SETTINGS, isSafeColor, seasonOf, GameSettings, PPM_TOTAL, SETTINGS_SECTIONS, SettingsSection, simulate, assertOneOf, PrizeType } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, AdminPrincipal, Critical, CurrentAdmin, RequirePerm } from './admin-auth';
import { AuditService } from '../common/audit.service';
import { SettingsService } from '../settings/settings.service';
import { GAME_EVENTS, gameNet } from '../game/limits';
import { simulateMines } from '../game/mines-fair';
import { simulateUpgrade } from '../game/upgrade-fair';
import { WheelService } from '../game/wheel.service';
import { CampaignsService } from '../game/campaigns.service';
import { StorageService } from '../system/storage.service';
import { DecorService } from '../system/decor.service';
import { Errors } from '../common/errors';
import { ButtonsSchema } from '../bot/broadcast.service';
import { startOfUtcDay, startOfUtcWeek } from '../common/util';
import { defaultPrizeChances } from '../seed/default-chances';
import { NFT_MAX_WEIGHT, NftPrizeService } from '../gifts/nft-prize.service';

const PrizeBody = z.object({
  slug: z.string().regex(/^[a-z0-9_-]{2,32}$/),
  name: z.string().min(1).max(64),
  imageUrl: z.string().min(1).max(1024),
  type: z.string(),
  coinValue: z.number().int().min(0).max(1_000_000),
  coinsAmount: z.number().int().min(0).max(1_000_000).default(0),
  weightPpm: z.number().int().min(0).max(PPM_TOTAL),
  premiumWeightPpm: z.number().int().min(0).max(PPM_TOTAL).default(0),
  collectibleId: z.string().max(40).nullable().default(null),
  stock: z.number().int().min(0).nullable().default(null),
  telegramGiftId: z.string().regex(/^\d+$/).nullable().default(null),
  starCost: z.number().int().min(0).max(1_000_000).default(0),
  withdrawable: z.boolean().default(false),
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  visualWeight: z.number().int().min(1).max(100).default(10),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().default(null),
  dailyLimit: z.number().int().min(0).nullable().default(null),
  weeklyLimit: z.number().int().min(0).nullable().default(null),
  /** На каких колёсах стоит приз (необязательно). */
  wheels: z.array(z.enum(['REGULAR', 'PREMIUM'])).max(2).optional(),
});

const PRESETS: Record<string, { giftsPpm: number; coinsPpm: number }> = {
  easy: { giftsPpm: 20_000, coinsPpm: 200_000 },
  medium: { giftsPpm: 10_000, coinsPpm: 150_000 },
  hard: { giftsPpm: 5_000, coinsPpm: 100_000 },
};

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminGameController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly wheel: WheelService,
    private readonly campaigns: CampaignsService,
    private readonly storage: StorageService,
    private readonly decor: DecorService,
    private readonly nftPrizes: NftPrizeService,
  ) {}

  // ================================================================ NFT по ссылке t.me/nft/<slug>-<num>

  @Post('nft/preview')
  @RequirePerm('prizes.edit')
  async nftPreview(@Body() body: unknown) {
    const { link } = z.object({ link: z.string().min(1).max(300) }).parse(body);
    return this.nftPrizes.preview(link);
  }

  @Post('nft/import')
  @RequirePerm('prizes.edit')
  async nftImportCreate(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const data = z
      .object({
        link: z.string().min(1).max(300),
        weightPpm: z.number().int().min(0).max(NFT_MAX_WEIGHT).default(1),
        premiumWeightPpm: z.number().int().min(0).max(NFT_MAX_WEIGHT).default(0),
        stock: z.number().int().min(0).max(1000).nullable().default(1),
        wheels: z.array(z.enum(['REGULAR', 'PREMIUM'])).max(2).optional(),
      })
      .parse(body);
    const prize = await this.nftPrizes.create(data.link, { weightPpm: data.weightPpm, premiumWeightPpm: data.premiumWeightPpm, stock: data.stock, wheels: data.wheels });
    await this.audit.admin(admin, 'nft.import', prize.id, { link: prize.nftUrl, weightPpm: data.weightPpm, premiumWeightPpm: data.premiumWeightPpm, stock: data.stock });
    return prize;
  }

  @Post('nft/:id/refresh')
  @RequirePerm('prizes.edit')
  async nftRefresh(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const prize = await this.nftPrizes.refresh(id);
    await this.audit.admin(admin, 'nft.refresh', id, { link: prize.nftUrl });
    return prize;
  }

  // ================================================================ Загрузка медиа (raw body, см. main.ts)

  @Post('upload')
  @RequirePerm('prizes.edit')
  async upload(@Req() req: Request, @Query('folder') folder: string, @CurrentAdmin() admin: AdminPrincipal) {
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || !buf.length) throw Errors.validation('Пустой файл');
    const f = (['prizes', 'broadcasts', 'banners', 'giveaways'].includes(folder) ? folder : 'prizes') as 'prizes' | 'broadcasts' | 'banners' | 'giveaways';
    const url = await this.storage.uploadMedia(buf, String(req.headers['content-type'] ?? '').split(';')[0], f);
    await this.audit.admin(admin, 'media.upload', url, { size: buf.length });
    return { url };
  }

  // ================================================================ 3. Призы

  @Get('prizes')
  @RequirePerm('prizes.edit')
  async prizes() {
    const rows = await this.prisma.prize.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { sectors: true } }, sectors: { select: { wheel: true } } } });
    return rows.map(({ sectors, ...p }) => ({ ...p, wheels: [...new Set(sectors.map((s) => s.wheel))] }));
  }

  /**
   * На каких колёсах стоит приз: добавляет сектор на выбранное колесо (в конец) и убирает с невыбранного.
   * Для «Пусто» и обычных призов можно задать через «Колесо и шансы»; здесь — быстрый способ.
   */
  private async placeOnWheels(prizeId: string, wheels: ('REGULAR' | 'PREMIUM')[] | undefined, visualWeight: number, label: string) {
    if (!wheels) return;
    for (const wheel of ['REGULAR', 'PREMIUM'] as const) {
      const has = await this.prisma.wheelSector.count({ where: { prizeId, wheel } });
      if (wheels.includes(wheel) && !has) {
        const last = await this.prisma.wheelSector.findFirst({ where: { wheel }, orderBy: { position: 'desc' } });
        await this.prisma.wheelSector.create({ data: { wheel, prizeId, position: (last?.position ?? -1) + 1, visualWeight: Math.max(4, visualWeight), label } });
      }
      if (!wheels.includes(wheel) && has) await this.prisma.wheelSector.deleteMany({ where: { prizeId, wheel } });
    }
  }

  @Post('prizes')
  @RequirePerm('prizes.edit')
  async createPrize(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { wheels, ...data } = PrizeBody.parse(body);
    assertOneOf(PrizeType, data.type, 'type');
    if (data.type === 'NFT' && (data.weightPpm > NFT_MAX_WEIGHT || data.premiumWeightPpm > NFT_MAX_WEIGHT)) throw Errors.validation('Шанс NFT — от 0 до 100%');
    if (await this.prisma.prize.findUnique({ where: { slug: data.slug } })) throw Errors.validation(`Код «${data.slug}» уже занят — придумайте другой`);
    const prize = await this.prisma.prize.create({ data });
    // Вес NFT на обычном колесе берётся из «Пусто», чтобы сумма осталась 100%.
    if (data.type === 'NFT' && data.weightPpm > 0) await this.prisma.prize.updateMany({ where: { type: 'EMPTY', enabled: true, weightPpm: { gte: data.weightPpm } }, data: { weightPpm: { decrement: data.weightPpm } } });
    await this.placeOnWheels(prize.id, wheels, data.visualWeight, data.name);
    this.wheel.invalidate();
    await this.audit.admin(admin, 'prizes.create', prize.id, data);
    return prize;
  }

  /** Вывод подарков в Telegram: включить или выключить сразу для выбранных. Действует и на уже лежащие в инвентаре. */
  @Post('prizes/withdrawable')
  @RequirePerm('prizes.edit')
  async setWithdrawable(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { ids, withdrawable } = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(1000), withdrawable: z.boolean() }).parse(body);
    const r = await this.prisma.prize.updateMany({ where: { id: { in: ids }, type: { in: ['REAL', 'VIRTUAL', 'NFT'] } }, data: { withdrawable } });
    this.wheel.invalidate();
    await this.audit.admin(admin, 'prizes.withdrawable', null, { ids, withdrawable });
    return { updated: r.count };
  }

  @Put('prizes/:id')
  @RequirePerm('prizes.edit')
  async updatePrize(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { wheels, ...data } = PrizeBody.partial().parse(body);
    if (data.type) assertOneOf(PrizeType, data.type, 'type');
    const prev = await this.prisma.prize.findUniqueOrThrow({ where: { id } });
    if ((prev.type === 'NFT' || data.type === 'NFT') && data.weightPpm !== undefined && data.weightPpm !== prev.weightPpm) {
      throw Errors.validation('Шанс NFT меняется только в разделе «Редкие призы» с подтверждением');
    }
    if ((prev.type === 'NFT' || data.type === 'NFT') && data.premiumWeightPpm !== undefined && data.premiumWeightPpm > NFT_MAX_WEIGHT) throw Errors.validation('Шанс NFT — от 0 до 100%');
    const prize = await this.prisma.prize.update({ where: { id }, data });
    await this.placeOnWheels(id, wheels, prize.visualWeight, prize.name);
    this.wheel.invalidate();
    await this.audit.admin(admin, 'prizes.update', id, { before: prev, after: { ...data, wheels } });
    return prize;
  }

  @Delete('prizes/:id')
  @RequirePerm('prizes.edit')
  @Critical()
  async deletePrize(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const used = await this.prisma.spin.count({ where: { prizeId: id } });
    if (used > 0) {
      // Приз с историей не удаляется (целостность журналов) — только выключается.
      await this.prisma.prize.update({ where: { id }, data: { enabled: false } });
    } else {
      await this.prisma.prize.delete({ where: { id } });
    }
    this.wheel.invalidate();
    await this.audit.admin(admin, used ? 'prizes.disable' : 'prizes.delete', id);
    return { ok: true, disabledOnly: used > 0 };
  }

  // ================================================================ 4. Шансы колеса

  @Get('wheel')
  @RequirePerm('wheel.edit')
  async wheelState() {
    const [sectors, prizes, chance, wheels] = await Promise.all([
      this.prisma.wheelSector.findMany({ include: { prize: true }, orderBy: [{ wheel: 'asc' }, { position: 'asc' }] }),
      this.prisma.prize.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.settings.get('chance'),
      this.settings.get('wheels'),
    ]);
    const total = prizes.filter((p) => p.enabled).reduce((a, p) => a + p.weightPpm, 0);
    return { sectors, prizes, totalPpm: total, isComplete: total === PPM_TOTAL, chance, wheels, presets: Object.keys(PRESETS) };
  }

  /** Режим колёс: одно колесо (две крутки) или два колеса с разными призами. */
  @Put('wheel/mode')
  @RequirePerm('wheel.edit')
  async wheelMode(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const patch = z.object({ mode: z.enum(['SINGLE', 'DUAL']).optional(), regularTitle: z.string().trim().min(1).max(40).optional(), premiumTitle: z.string().trim().min(1).max(40).optional(), premiumSpinCoins: z.number().int().min(0).max(1_000_000).optional() }).parse(body);
    if (patch.mode === 'DUAL' && (await this.prisma.wheelSector.count({ where: { wheel: 'PREMIUM', enabled: true } })) < 2) throw Errors.validation('Сначала добавьте сектора на премиум-колесо');
    await this.settings.update('wheels', patch, admin.telegramId);
    this.wheel.invalidate();
    await this.audit.admin(admin, 'wheel.mode', null, patch);
    return this.settings.get('wheels');
  }

  /** Абсолютные вероятности призов премиум-колеса. Остаток приходится на «Мимо». */
  @Put('wheel/premium-weights')
  @RequirePerm('wheel.edit')
  async premiumWeights(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { weights } = z.object({ weights: z.record(z.string(), z.number().int().min(0).max(PPM_TOTAL)) }).parse(body);
    const prizes = await this.prisma.prize.findMany({
      where: { enabled: true, sectors: { some: { wheel: 'PREMIUM', enabled: true } } },
    });
    const total = prizes.filter((p) => p.type !== 'EMPTY').reduce((sum, p) => sum + (weights[p.id] ?? p.premiumWeightPpm), 0);
    if (total > PPM_TOTAL) throw Errors.validation('Сумма шансов премиум-колеса больше 100%');
    await this.prisma.$transaction(prizes.filter((p) => p.type !== 'EMPTY' && weights[p.id] !== undefined).map((p) =>
      this.prisma.prize.update({ where: { id: p.id }, data: { premiumWeightPpm: weights[p.id] } }),
    ));
    this.wheel.invalidate();
    await this.audit.admin(admin, 'wheel.premium_weights', null, { weights });
    return { ok: true };
  }

  @Put('wheel/sectors')
  @RequirePerm('wheel.edit')
  async saveSectors(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { sectors, wheel } = z.object({ wheel: z.enum(['REGULAR', 'PREMIUM']).default('REGULAR'), sectors: z.array(z.object({ id: z.string().optional(), prizeId: z.string(), visualWeight: z.number().int().min(4).max(100), label: z.string().max(32).nullable().optional(), enabled: z.boolean().default(true) })).min(2).max(36) }).parse(body);
    const prizes = await this.prisma.prize.findMany({ where: { id: { in: sectors.map((s) => s.prizeId) } } });
    if (!prizes.some((p) => p.type === 'EMPTY')) throw Errors.validation('Нужен хотя бы один сектор «Пусто»');
    await this.prisma.$transaction(async (tx) => {
      const keep = sectors.filter((s) => s.id).map((s) => s.id!);
      await tx.wheelSector.deleteMany({ where: { wheel, id: { notIn: keep } } });
      for (const [position, s] of sectors.entries()) {
        const data = { wheel, prizeId: s.prizeId, position, visualWeight: s.visualWeight, label: s.label ?? null, enabled: s.enabled };
        if (s.id) await tx.wheelSector.update({ where: { id: s.id }, data });
        else await tx.wheelSector.create({ data });
      }
    });
    this.wheel.invalidate();
    await this.audit.admin(admin, 'wheel.sectors', wheel, { count: sectors.length });
    return { ok: true };
  }

  /** Вероятности (кроме NFT). Сумма всех включённых призов должна быть ровно 100%. */
  @Put('wheel/weights')
  @RequirePerm('wheel.edit')
  async saveWeights(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { weights } = z.object({ weights: z.record(z.string(), z.number().int().min(0).max(PPM_TOTAL)) }).parse(body);
    const prizes = await this.prisma.prize.findMany({ where: { enabled: true } });
    const next = prizes.map((p) => ({ ...p, weightPpm: p.type === 'NFT' ? p.weightPpm : (weights[p.id] ?? p.weightPpm) }));
    const total = next.reduce((a, p) => a + p.weightPpm, 0);
    if (total !== PPM_TOTAL) throw Errors.validation(`Сумма вероятностей ${total} ppm, нужно ровно ${PPM_TOTAL}`, { total });
    await this.prisma.$transaction(next.filter((p) => p.type !== 'NFT').map((p) => this.prisma.prize.update({ where: { id: p.id }, data: { weightPpm: p.weightPpm } })));
    this.wheel.invalidate();
    await this.audit.admin(admin, 'wheel.weights', null, { weights });
    return { ok: true, total };
  }

  /** Все шансы как в исходных настройках: колёса, бонусы и «Дорога». Ставки, NFT и призы админа не трогаем. */
  @Post('chances/reset')
  @RequirePerm('settings.edit')
  @Critical()
  async resetChances(@CurrentAdmin() admin: AdminPrincipal) {
    const { levels } = DEFAULT_SETTINGS.road;
    const { maxBet } = await this.settings.get('road');
    const wrong = ROAD_LEVEL_IDS.map((id) => roadTableError(id, levels[id], maxBet)).find(Boolean);
    if (wrong) throw Errors.validation(wrong);
    const prizes = await this.prisma.prize.findMany({ include: { sectors: { select: { wheel: true, enabled: true } } } });
    const next = defaultPrizeChances(prizes);
    if (!next) throw Errors.validation('Ваши призы и NFT вместе с исходными шансами дают больше 100%. Уменьшите их шанс и повторите');
    const before = prizes.map(({ id, weightPpm, premiumWeightPpm }) => ({ id, weightPpm, premiumWeightPpm }));
    const old = { chance: await this.settings.get('chance'), road: (await this.settings.get('road')).levels, prizes: before };
    await this.prisma.$transaction(next.map(({ id, ...data }) => this.prisma.prize.update({ where: { id }, data })));
    await this.settings.update('chance', DEFAULT_SETTINGS.chance, admin.telegramId);
    await this.settings.update('road', { levels }, admin.telegramId);
    this.wheel.invalidate();
    // Прежние значения остаются в журнале: по ним можно вернуть всё руками.
    await this.audit.admin(admin, 'chances.reset', null, { before: old });
    return { ok: true };
  }

  @Post('wheel/preset')
  @RequirePerm('wheel.edit')
  async preset(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { name } = z.object({ name: z.enum(['easy', 'medium', 'hard']) }).parse(body);
    const p = PRESETS[name];
    const prizes = await this.prisma.prize.findMany({ where: { enabled: true } });
    const gifts = prizes.filter((x) => x.type === 'REAL' || x.type === 'VIRTUAL');
    const coins = prizes.filter((x) => x.type === 'COINS');
    const empties = prizes.filter((x) => x.type === 'EMPTY');
    const nft = prizes.filter((x) => x.type === 'NFT').reduce((a, x) => a + x.weightPpm, 0);
    if (!empties.length) throw Errors.validation('Нужен приз «Пусто»');
    const giftSum = gifts.reduce((a, g) => a + g.weightPpm, 0) || gifts.length;
    const updates: { id: string; w: number }[] = [];
    let assigned = 0;
    gifts.forEach((g, i) => {
      const w = i === gifts.length - 1 ? p.giftsPpm - assigned : Math.floor(((g.weightPpm || 1) * p.giftsPpm) / giftSum);
      assigned += w;
      updates.push({ id: g.id, w });
    });
    coins.forEach((c, i) => updates.push({ id: c.id, w: i === 0 ? p.coinsPpm : 0 }));
    const rest = PPM_TOTAL - p.giftsPpm - (coins.length ? p.coinsPpm : 0) - nft;
    empties.forEach((e, i) => updates.push({ id: e.id, w: i === 0 ? rest : 0 }));
    await this.prisma.$transaction(updates.map((u) => this.prisma.prize.update({ where: { id: u.id }, data: { weightPpm: u.w } })));
    this.wheel.invalidate();
    await this.audit.admin(admin, 'wheel.preset', name);
    return { ok: true };
  }

  /** Симулятор RTP: N тысяч прокрутов на текущих (или переданных) весах. */
  @Post('wheel/simulate')
  @RequirePerm('wheel.edit')
  async simulate(@Body() body: unknown) {
    const { spins, chancePpm, starsPerSpin, weights, seed, wheel } = z
      .object({ wheel: z.enum(['REGULAR', 'PREMIUM']).default('REGULAR'), spins: z.number().int().min(1000).max(1_000_000), chancePpm: z.number().int().min(0).max(PPM_TOTAL).optional(), starsPerSpin: z.number().min(0).max(1000).default(8.5), weights: z.record(z.string(), z.number().int().min(0)).optional(), seed: z.number().int().optional() })
      .parse(body);
    const prizes = await this.prisma.prize.findMany({
      where: { enabled: true, sectors: { some: { wheel, enabled: true } } },
    });
    const base = (await this.settings.get('chance')).basePpm;
    const entries = prizes.map((p) => ({
      id: p.id, type: p.type,
      weightPpm: wheel === 'PREMIUM' ? (weights?.[p.id] ?? p.premiumWeightPpm)
        : p.type === 'NFT' ? p.weightPpm : (weights?.[p.id] ?? p.weightPpm),
      available: p.stock === null || p.stock > 0,
    }));
    const total = entries.filter((p) => p.type !== 'EMPTY').reduce((sum, p) => sum + p.weightPpm, 0);
    if (wheel === 'PREMIUM' && total > PPM_TOTAL) throw Errors.validation('Сумма шансов премиум-колеса больше 100%');
    const giftChance = wheel === 'PREMIUM'
      ? entries.filter((p) => p.available && (p.type === 'REAL' || p.type === 'VIRTUAL')).reduce((sum, p) => sum + p.weightPpm, 0)
      : chancePpm ?? base;
    const table = buildDropTable(entries, giftChance);
    const starCost = Object.fromEntries(prizes.map((p) => [p.id, p.type === 'COINS' ? 0 : p.starCost]));
    const result = simulate(table, spins, starCost, starsPerSpin, seed ?? Date.now() % 100000);
    return {
      ...result,
      table: table.map((t) => ({ ...t, name: prizes.find((p) => p.id === t.prizeId)?.name })),
      byPrize: prizes.map((p) => ({ id: p.id, name: p.name, type: p.type, count: result.counts[p.id] ?? 0, starsCost: (result.counts[p.id] ?? 0) * (starCost[p.id] ?? 0) })),
    };
  }

  // ================================================================ Коллекции (как «Кепки»)

  @Get('collectibles')
  @RequirePerm('prizes.edit')
  async collectiblesList() {
    const [list, owners, prizes] = await Promise.all([
      this.prisma.collectible.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.userCollectible.groupBy({ by: ['collectibleId'], _sum: { count: true }, _count: { _all: true } }),
      this.prisma.prize.findMany({ where: { type: 'CAPS' }, include: { _count: { select: { sectors: true } } } }),
    ]);
    return list.map((c) => {
      const o = owners.find((x) => x.collectibleId === c.id);
      const prize = prizes.find((p) => (p.collectibleId ?? 'caps') === c.id);
      return { ...c, holders: o?._count._all ?? 0, total: o?._sum.count ?? 0, prizeId: prize?.id ?? null, sectors: prize?._count.sectors ?? 0 };
    });
  }

  /**
   * Создать/изменить коллекцию. Вместе с ней создаётся приз-сектор (тип CAPS) — его ставят на колесо
   * в «Колесо и шансы», как кепки.
   */
  @Post('collectibles')
  @RequirePerm('prizes.edit')
  async collectibleSave(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const d = z
      .object({
        id: z.string().max(40).optional(),
        name: z.string().trim().min(2).max(40),
        sectorName: z.string().trim().min(1).max(32).optional(),
        emojiId: z.string().regex(/^\d{5,25}$/, 'Выберите премиум-эмодзи').nullable().default(null),
        target: z.number().int().min(1).max(1000),
        rewardPrizeId: z.string().min(1).max(64),
        enabled: z.boolean().default(true),
      })
      .parse(body);
    const reward = await this.prisma.prize.findUnique({ where: { id: d.rewardPrizeId } });
    if (!reward || !['REAL', 'VIRTUAL', 'NFT'].includes(reward.type)) throw Errors.validation('Награда — подарок из каталога');
    const data = { name: d.name, emojiId: d.emojiId, target: d.target, rewardPrizeId: d.rewardPrizeId, enabled: d.enabled };
    const c = d.id
      ? await this.prisma.collectible.update({ where: { id: d.id }, data })
      : await this.prisma.collectible.create({ data: { ...data, slug: `c${Date.now().toString(36)}` } });
    const image = c.emojiId ? `/api/emoji/${c.emojiId}` : '/prizes/cap.svg';
    const label = d.sectorName ?? d.name.replace(/и$/, 'а').replace(/ы$/, 'а');
    const existing = await this.prisma.prize.findFirst({ where: { type: 'CAPS', OR: [{ collectibleId: c.id }, ...(c.id === 'caps' ? [{ collectibleId: null }] : [])] } });
    if (existing) await this.prisma.prize.update({ where: { id: existing.id }, data: { name: label, ...(c.id !== 'caps' || c.emojiId ? { imageUrl: c.id === 'caps' ? '/api/caps/icon' : image } : {}), enabled: d.enabled } });
    else await this.prisma.prize.create({ data: { slug: `col_${c.slug}`, name: label, type: 'CAPS', imageUrl: image, coinValue: 0, coinsAmount: 1, weightPpm: 0, premiumWeightPpm: 0, collectibleId: c.id, sortOrder: 25 } });
    this.wheel.invalidate();
    await this.audit.admin(admin, d.id ? 'collectibles.update' : 'collectibles.create', c.id, data);
    return c;
  }

  @Delete('collectibles/:id')
  @RequirePerm('prizes.edit')
  @Critical()
  async collectibleDelete(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    // Коллекция с накоплениями игроков не удаляется — только выключается (и снимается с колёс).
    const held = await this.prisma.userCollectible.count({ where: { collectibleId: id, count: { gt: 0 } } });
    await this.prisma.prize.updateMany({ where: { type: 'CAPS', OR: [{ collectibleId: id }, ...(id === 'caps' ? [{ collectibleId: null }] : [])] }, data: { enabled: false } });
    if (held || id === 'caps') await this.prisma.collectible.update({ where: { id }, data: { enabled: false } });
    else await this.prisma.collectible.delete({ where: { id } });
    this.wheel.invalidate();
    await this.audit.admin(admin, 'collectibles.delete', id, { held });
    return { ok: true, disabledOnly: Boolean(held) || id === 'caps' };
  }

  // ================================================================ 19. Редкие призы (NFT)

  @Get('nft')
  @RequirePerm('nft.edit')
  async nft() {
    const prizes = (await this.prisma.prize.findMany({ where: { type: 'NFT' }, include: { sectors: { select: { wheel: true } } } })).map(({ sectors, ...p }) => ({ ...p, wheels: [...new Set(sectors.map((x) => x.wheel))] }));
    const cfg = await this.settings.get('nft');
    const stats = await Promise.all(
      prizes.map(async (p) => ({
        id: p.id,
        today: await this.prisma.spin.count({ where: { prizeId: p.id, createdAt: { gte: startOfUtcDay() } } }),
        week: await this.prisma.spin.count({ where: { prizeId: p.id, createdAt: { gte: startOfUtcWeek() } } }),
        total: await this.prisma.spin.count({ where: { prizeId: p.id } }),
        downgraded: await this.prisma.spin.count({ where: { originalPrizeId: p.id } }),
      })),
    );
    const downgrades = await this.prisma.auditEvent.findMany({ where: { type: 'NFT_DOWNGRADE' }, orderBy: { createdAt: 'desc' }, take: 50, include: { user: { select: { telegramId: true, username: true } } } });
    return { prizes, cfg, stats, downgrades, totalSpins: await this.prisma.spin.count() };
  }

  @Put('nft/:id')
  @RequirePerm('nft.edit')
  @Critical()
  async updateNft(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const data = z
      .object({ weightPpm: z.number().int().min(0).max(NFT_MAX_WEIGHT), premiumWeightPpm: z.number().int().min(0).max(NFT_MAX_WEIGHT), stock: z.number().int().min(0).nullable(), dailyLimit: z.number().int().min(0).nullable(), weeklyLimit: z.number().int().min(0).nullable(), enabled: z.boolean(), wheels: z.array(z.enum(['REGULAR', 'PREMIUM'])).max(2) })
      .partial({ premiumWeightPpm: true, stock: true, dailyLimit: true, weeklyLimit: true, enabled: true, wheels: true })
      .parse(body);
    const prev = await this.prisma.prize.findUniqueOrThrow({ where: { id } });
    if (prev.type !== 'NFT') throw Errors.validation('Это не редкий приз');
    const { wheels, ...patch } = data;
    // Изменение веса NFT компенсируется весом «Пусто», чтобы сумма осталась 100%.
    const delta = patch.weightPpm - prev.weightPpm;
    const empty = await this.prisma.prize.findFirst({ where: { type: 'EMPTY', enabled: true }, orderBy: { weightPpm: 'desc' } });
    if (!empty || empty.weightPpm < delta) throw Errors.validation('Нет приза «Пусто» для компенсации веса');
    await this.prisma.$transaction([
      this.prisma.prize.update({ where: { id }, data: patch }),
      this.prisma.prize.update({ where: { id: empty.id }, data: { weightPpm: { decrement: delta } } }),
    ]);
    await this.placeOnWheels(id, wheels, prev.visualWeight, prev.name);
    this.wheel.invalidate();
    await this.audit.admin(admin, 'nft.update', id, { before: { weightPpm: prev.weightPpm, stock: prev.stock, dailyLimit: prev.dailyLimit, weeklyLimit: prev.weeklyLimit }, after: patch });
    await this.audit.event('NFT_CONFIG_CHANGED', { prizeId: id, by: admin.telegramId, before: prev.weightPpm, after: patch.weightPpm }, { severity: 'WARN' });
    return { ok: true };
  }

  // ================================================================ 13. Настройки

  @Get('settings')
  @RequirePerm('settings.edit')
  all() {
    return this.settings.all();
  }

  /** Проверка шансов «Апгрейда»: считает на присланных правилах, в том числе ещё не сохранённых. */
  @Post('upgrade/simulate')
  @RequirePerm('settings.edit')
  async simulateUpgrade(@Body() body: unknown) {
    const { rules, stake, values, count } = z
      .object({ rules: z.record(z.unknown()), stake: z.number().int().positive(), values: z.array(z.number().int().positive()).min(1).max(50), count: z.number().int().min(1).max(100_000) })
      .parse(body);
    if (values.length * count > 1_000_000) throw Errors.validation('Слишком много ставок за раз: уменьшите количество или проверьте один множитель');
    const all = { ...DEFAULT_SETTINGS.upgrade, ...rules } as UpgradeRules;
    const wrong = upgradeRulesError(all);
    if (wrong) throw Errors.validation(wrong);
    const rows: { stake: number; value: number; chance: number; won: number; problem?: string }[] = [];
    for (const value of values) {
      const problem = upgradeProblem(stake, value, all);
      rows.push(problem ? { stake, value, chance: 0, won: 0, problem } : await simulateUpgrade(stake, value, all, count));
    }
    return { count, rows };
  }

  /** Кому закрыты игры и кто больше всех выиграл у сервиса за неделю. */
  @Get('games/players')
  @RequirePerm('settings.edit')
  async gamePlayers() {
    const { blocked } = await this.settings.get('games');
    const events = await this.prisma.auditEvent.findMany({ where: { type: { in: GAME_EVENTS }, createdAt: { gte: new Date(Date.now() - 7 * 24 * 3600_000) }, userId: { not: null } }, select: { userId: true, type: true, detailsJson: true }, orderBy: { createdAt: 'desc' }, take: 100_000 });
    const sums = new Map<string, { net: number; games: number }>();
    for (const e of events) {
      const s = sums.get(e.userId!) ?? { net: 0, games: 0 };
      s.net += gameNet(e);
      if (!e.type.endsWith('_WIN') || e.type === 'UPGRADE_WIN') s.games++;
      sums.set(e.userId!, s);
    }
    const best = [...sums].filter(([, s]) => s.net > 0).sort((a, b) => b[1].net - a[1].net).slice(0, 20);
    const select = { id: true, telegramId: true, username: true, firstName: true };
    const users = await this.prisma.user.findMany({ where: { OR: [{ id: { in: best.map(([id]) => id) } }, { telegramId: { in: blocked } }] }, select });
    const byId = new Map(users.map((u) => [u.id, u]));
    const byTg = new Map(users.map((u) => [u.telegramId, u]));
    return {
      blocked: blocked.map((telegramId) => byTg.get(telegramId) ?? { telegramId, username: null, firstName: null }),
      top: best.flatMap(([id, s]) => (byId.has(id) ? [{ ...byId.get(id)!, ...s }] : [])),
    };
  }

  /** @username или ID → Telegram ID: имя игрок может сменить, а ID нет. */
  private async telegramIds(list: unknown[]): Promise<string[]> {
    const ids = new Set<string>();
    for (const raw of list) {
      const who = String(raw).trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '');
      if (/^\d{3,20}$/.test(who)) {
        ids.add(who);
        continue;
      }
      if (!/^[A-Za-z0-9_]{4,32}$/.test(who)) throw Errors.validation('Введите Telegram ID или @username');
      const found = await this.prisma.user.findMany({ where: { username: { contains: who } }, select: { telegramId: true, username: true } });
      const user = found.find((u) => u.username?.toLowerCase() === who.toLowerCase());
      if (!user) throw Errors.validation(`@${who} не найден: он ещё не открывал бота или сменил имя. Попробуйте его ID`);
      ids.add(user.telegramId);
    }
    return [...ids];
  }

  /** Проверка «Мин»: сколько партий доходит до каждого шага, на присланных правилах. */
  @Post('mines/simulate')
  @RequirePerm('settings.edit')
  async simulateMines(@Body() body: unknown) {
    const { rules, mines, amount, count } = z
      .object({ rules: z.record(z.unknown()), mines: z.number().int().min(1).max(24), amount: z.number().int().positive(), count: z.number().int().min(1).max(100_000) })
      .parse(body);
    const all = { ...DEFAULT_SETTINGS.mines, ...rules } as MinesRules;
    const wrong = minesRulesError(all);
    if (wrong) throw Errors.validation(wrong);
    if (amount < all.minBet || amount > all.maxBet) throw Errors.validation(`Ставка от ${all.minBet} до ${all.maxBet} звёзд`);
    return { count, amount, mines, rows: await simulateMines(mines, amount, all, count) };
  }

  @Put('settings/:section')
  @RequirePerm('settings.edit')
  async updateSettings(@Param('section') section: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    if (!SETTINGS_SECTIONS.includes(section as SettingsSection)) throw Errors.notFound('Раздел настроек');
    const s = section as SettingsSection;
    const patch = z.record(z.string(), z.unknown()).parse(body);
    const defaults = DEFAULT_SETTINGS[s] as unknown as Record<string, unknown>;
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'confirmPassword') continue;
      if (!(k in defaults)) throw Errors.validation(`Неизвестный параметр ${section}.${k}`);
      const t = Array.isArray(defaults[k]) ? 'array' : typeof defaults[k];
      if ((t === 'array' && !Array.isArray(v)) || (t !== 'array' && typeof v !== t)) throw Errors.validation(`${section}.${k}: ожидается ${t}`);
      if (typeof v === 'number' && (!Number.isFinite(v) || v < 0)) throw Errors.validation(`${section}.${k}: неотрицательное число`);
      clean[k] = v;
    }
    if (s === 'arena' && typeof clean.feePercent === 'number' && clean.feePercent > 100) throw Errors.validation('Комиссия не выше 100%');
    if (s === 'road') {
      const road = { ...(await this.settings.get('road')), ...clean };
      if (!Number.isInteger(road.minBet) || !Number.isInteger(road.maxBet) || road.minBet < 1 || road.maxBet < road.minBet || road.maxBet > 1_000_000) throw Errors.validation('Ставки «Дороги»: целые числа, минимум от 1, максимум не меньше минимума и не больше 1 000 000');
      const wrong = ROAD_LEVEL_IDS.map((id) => roadTableError(id, road.levels?.[id], road.maxBet)).find(Boolean);
      if (wrong) throw Errors.validation(wrong);
    }
    if (s === 'upgrade') {
      const wrong = upgradeRulesError({ ...(await this.settings.get('upgrade')), ...clean });
      if (wrong) throw Errors.validation(wrong);
    }
    if (s === 'games') {
      if (Array.isArray(clean.blocked)) {
        if (clean.blocked.length > 500) throw Errors.validation('В списке не больше 500 игроков');
        clean.blocked = await this.telegramIds(clean.blocked);
      }
      if (clean.dayWin !== undefined && !Number.isInteger(clean.dayWin)) throw Errors.validation('Дневной предел: целое число звёзд');
    }
    if (s === 'mines') {
      const wrong = minesRulesError({ ...(await this.settings.get('mines')), ...clean });
      if (wrong) throw Errors.validation(wrong);
    }
    if (s === 'crypto') {
      const c = { ...(await this.settings.get('crypto')), ...clean };
      if (c.usdPerStar < 0.001 || c.usdPerStar > 10) throw Errors.validation('Цена звезды: от 0.001 до 10 долларов');
      if (c.gramBonusPercent > 100) throw Errors.validation('Бонус за Gram не выше 100%');
      if (!Number.isInteger(c.minStars) || !Number.isInteger(c.maxStars) || c.minStars < 1 || c.maxStars < c.minStars || c.maxStars > 1_000_000) throw Errors.validation('Пополнение: целые числа, максимум не меньше минимума и не больше 1 000 000');
    }
    if (s === 'chance' && typeof clean.capPpm === 'number' && clean.capPpm > 500_000) throw Errors.validation('Потолок шанса не выше 50%');
    if (s === 'withdrawal' && typeof clean.contactUsername === 'string' && clean.contactUsername && !/^@?[A-Za-z0-9_]{4,32}$/.test(clean.contactUsername)) throw Errors.validation('Контакт для вывода: @username');
    if (s === 'welcome') {
      if (typeof clean.buttonsJson === 'string') {
        try {
          ButtonsSchema.parse(JSON.parse(clean.buttonsJson));
        } catch {
          throw Errors.validation('welcome.buttonsJson: неверный формат кнопок');
        }
      }
      if (typeof clean.mediaType === 'string' && !['PHOTO', 'VIDEO', 'ANIMATION'].includes(clean.mediaType)) throw Errors.validation('welcome.mediaType: PHOTO, VIDEO или ANIMATION');
      if (typeof clean.mediaUrl === 'string' && clean.mediaUrl && !/^(https:\/\/|\/|[A-Za-z0-9_-]{20,}$)/.test(clean.mediaUrl)) throw Errors.validation('welcome.mediaUrl: загрузите файл или укажите https-ссылку');
    }
    if (s === 'caps') {
      if (typeof clean.emojiId === 'string' && !/^\d{5,25}$/.test(clean.emojiId)) throw Errors.validation('caps.emojiId: ID премиум-эмодзи, только цифры');
      if (typeof clean.target === 'number' && (clean.target < 1 || clean.target > 1000 || !Number.isInteger(clean.target))) throw Errors.validation('caps.target: целое число от 1 до 1000');
      if (typeof clean.rewardPrizeSlug === 'string') {
        const prize = await this.prisma.prize.findUnique({ where: { slug: clean.rewardPrizeSlug } });
        if (!prize || !['REAL', 'VIRTUAL'].includes(prize.type)) throw Errors.validation('caps.rewardPrizeSlug: такого подарка нет (slug из раздела «Призы»)');
      }
    }
    if (s === 'decor') {
      const ids = clean.emojiIds;
      if (ids !== undefined && (!Array.isArray(ids) || ids.length > 10 || ids.some((x) => typeof x !== 'string' || !/^\d{5,25}$/.test(x)))) {
        throw Errors.validation('decor.emojiIds: список ID премиум-эмодзи (только цифры, до 10 штук)');
      }
      if (typeof clean.opacity === 'number' && clean.opacity > 1) throw Errors.validation('decor.opacity: от 0 до 1');
      if (typeof clean.count === 'number' && clean.count > 40) throw Errors.validation('decor.count: не больше 40');
      this.decor.forget();
    }
    if (s === 'season' && clean.active !== 'none' && !seasonOf(clean.active as string)) throw Errors.validation('Такой темы нет');
    if (s === 'theme') {
      for (const [k, v] of Object.entries(clean)) {
        if (k === 'orbs') continue;
        if (typeof v !== 'string' || !isSafeColor(v)) throw Errors.validation(`theme.${k}: нужен цвет вида #RRGGBB, rgb() или rgba()`);
      }
    }
    const prev = await this.settings.get(s);
    const next = await this.settings.update(s, clean as Partial<GameSettings[typeof s]>, admin.telegramId);
    await this.audit.admin(admin, `settings.${section}`, null, { before: prev, after: clean });
    return next;
  }

  // ================================================================ 12. Контент и тексты

  @Get('content')
  @RequirePerm('content.edit')
  content() {
    return this.settings.content();
  }

  @Put('content/:key')
  @RequirePerm('content.edit')
  async setContent(@Param('key') key: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    if (!/^[a-zA-Z0-9_.-]{2,64}$/.test(key)) throw Errors.validation('Неверный ключ');
    const { value } = z.object({ value: z.string().max(8000) }).parse(body);
    await this.settings.setContent(key, value, admin.telegramId);
    await this.audit.admin(admin, 'content.update', key);
    return { ok: true };
  }

  // ================================================================ 10. Задания и промокоды

  @Get('tasks')
  @RequirePerm('tasks.edit')
  async tasks() {
    const tasks = await this.prisma.task.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { completions: true } } } });
    const promos = await this.prisma.promoCode.findMany({ orderBy: { createdAt: 'desc' }, include: { boundUser: { select: { telegramId: true, username: true } } }, take: 500 });
    return { tasks, promos };
  }

  @Post('tasks')
  @RequirePerm('tasks.edit')
  async saveTask(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const d = z.object({ id: z.string().optional(), kind: z.enum(['SUBSCRIBE', 'INVITE', 'STREAK', 'PURCHASE', 'DAILY']), title: z.string().min(1).max(80), description: z.string().max(300).nullable().optional(), target: z.number().int().min(1).max(10_000), channelId: z.string().nullable().optional(), url: z.string().url().nullable().optional(), rewardCoins: z.number().int().min(0).max(100_000), rewardSpins: z.number().int().min(0).max(1000), period: z.enum(['ONCE', 'DAILY']), enabled: z.boolean(), sortOrder: z.number().int() }).parse(body);
    const { id, ...data } = d;
    const t = id ? await this.prisma.task.update({ where: { id }, data }) : await this.prisma.task.create({ data });
    await this.audit.admin(admin, id ? 'tasks.update' : 'tasks.create', t.id, data);
    return t;
  }

  @Delete('tasks/:id')
  @RequirePerm('tasks.edit')
  async deleteTask(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    await this.prisma.task.delete({ where: { id } });
    await this.audit.admin(admin, 'tasks.delete', id);
    return { ok: true };
  }

  @Post('promos')
  @RequirePerm('tasks.edit')
  async savePromo(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const d = z.object({ id: z.string().optional(), code: z.string().regex(/^[A-Za-z0-9_-]{3,32}$/), rewardCoins: z.number().int().min(0).max(100_000), rewardSpins: z.number().int().min(0).max(1000), maxUses: z.number().int().min(1).nullable(), expiresAt: z.string().datetime().nullable(), boundTelegramId: z.string().regex(/^\d+$/).nullable().optional(), enabled: z.boolean() }).parse(body);
    let boundUserId: string | null = null;
    if (d.boundTelegramId) {
      const u = await this.prisma.user.findUnique({ where: { telegramId: d.boundTelegramId } });
      if (!u) throw Errors.notFound('Пользователь для привязки');
      boundUserId = u.id;
    }
    const data = { code: d.code.toUpperCase(), rewardCoins: d.rewardCoins, rewardSpins: d.rewardSpins, maxUses: d.maxUses, expiresAt: d.expiresAt ? new Date(d.expiresAt) : null, boundUserId, enabled: d.enabled };
    const p = d.id ? await this.prisma.promoCode.update({ where: { id: d.id }, data }) : await this.prisma.promoCode.create({ data: { ...data, createdBy: admin.telegramId } });
    await this.audit.admin(admin, d.id ? 'promo.update' : 'promo.create', p.id, data);
    return p;
  }

  @Delete('promos/:id')
  @RequirePerm('tasks.edit')
  async deletePromo(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    await this.prisma.promoCode.update({ where: { id }, data: { enabled: false } });
    await this.audit.admin(admin, 'promo.disable', id);
    return { ok: true };
  }

  // ================================================================ 11. Акции и события

  @Get('campaigns')
  @RequirePerm('campaigns.edit')
  campaignsList() {
    return this.prisma.campaign.findMany({ orderBy: { startsAt: 'desc' } });
  }

  @Post('campaigns')
  @RequirePerm('campaigns.edit')
  async saveCampaign(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const d = z.object({ id: z.string().optional(), title: z.string().min(1).max(80), description: z.string().max(500).nullable().optional(), bannerUrl: z.string().max(1024).nullable().optional(), bannerLink: z.string().max(1024).nullable().optional(), chanceMultiplierPct: z.number().int().min(100).max(300), extraChancePpm: z.number().int().min(0).max(50_000), bonusSpins: z.number().int().min(0).max(100), startsAt: z.string().datetime(), endsAt: z.string().datetime(), enabled: z.boolean() }).parse(body);
    if (new Date(d.endsAt) <= new Date(d.startsAt)) throw Errors.validation('Окончание раньше начала');
    const { id, ...rest } = d;
    const data = { ...rest, startsAt: new Date(d.startsAt), endsAt: new Date(d.endsAt) };
    const c = id ? await this.prisma.campaign.update({ where: { id }, data }) : await this.prisma.campaign.create({ data });
    this.campaigns.invalidate();
    await this.audit.admin(admin, id ? 'campaigns.update' : 'campaigns.create', c.id, data);
    return c;
  }

  @Delete('campaigns/:id')
  @RequirePerm('campaigns.edit')
  async deleteCampaign(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    await this.prisma.campaign.delete({ where: { id } });
    this.campaigns.invalidate();
    await this.audit.admin(admin, 'campaigns.delete', id);
    return { ok: true };
  }
}
