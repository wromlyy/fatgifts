import { Injectable } from '@nestjs/common';
import type { Prize, WheelSector } from '@prisma/client';
import { buildDropTable, PrizeDto, SectorDto, TableEntry } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

export type SectorWithPrize = WheelSector & { prize: Prize };
export type WheelKind = 'REGULAR' | 'PREMIUM';

function nftDto(p: Prize): PrizeDto['nft'] {
  if (p.type !== 'NFT' || !p.nftSlug) return null;
  let a: { model?: { name: string; rarity: number | null } | null; backdrop?: { name: string; rarity: number | null } | null; symbol?: { name: string; rarity: number | null } | null; issued?: string | null } = {};
  try {
    a = p.nftAttrsJson ? JSON.parse(p.nftAttrsJson) : {};
  } catch {
    a = {};
  }
  const attr = (x: { name: string; rarity: number | null } | null | undefined, name: string | null) => (x?.name ? { name: x.name, rarity: x.rarity ?? null } : name ? { name, rarity: null } : null);
  return { url: p.nftUrl, model: attr(a.model, p.nftModel), backdrop: attr(a.backdrop, p.nftBackdrop), symbol: attr(a.symbol, p.nftSymbol), issued: a.issued ?? null };
}

export function prizeDto(p: Prize): PrizeDto {
  return { id: p.id, slug: p.slug, name: p.name, imageUrl: p.imageUrl, type: p.type, coinValue: p.coinValue, priceStars: p.starCost > 0 ? p.starCost : p.coinValue, withdrawable: p.withdrawable, telegramGiftId: p.telegramGiftId, nft: nftDto(p) };
}

/**
 * Колёса: сектора (визуал) и таблица выпадения (вероятности) — независимы.
 * Режим SINGLE — одно (обычное) колесо для всех круток; DUAL — у премиум-круток своё колесо
 * со своими секторами и весами (Prize.premiumWeightPpm).
 */
@Injectable()
export class WheelService {
  private cache: { at: number; sectors: SectorWithPrize[]; prizes: Prize[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async load() {
    if (this.cache && Date.now() - this.cache.at < 5_000) return this.cache;
    const [sectors, prizes] = await Promise.all([
      this.prisma.wheelSector.findMany({ where: { enabled: true, prize: { enabled: true } }, include: { prize: true }, orderBy: { position: 'asc' } }),
      this.prisma.prize.findMany({ orderBy: { sortOrder: 'asc' } }),
    ]);
    this.cache = { at: Date.now(), sectors, prizes };
    return this.cache;
  }

  invalidate() {
    this.cache = null;
  }

  /** Какое колесо крутит этот вид крутки (с учётом режима). */
  async wheelFor(premium: boolean): Promise<WheelKind> {
    if (!premium) return 'REGULAR';
    const { mode } = await this.settings.get('wheels');
    if (mode !== 'DUAL') return 'REGULAR';
    const { sectors } = await this.load();
    // Премиум-колесо ещё не собрано — крутим обычное, чтобы ничего не ломалось.
    return sectors.some((s) => s.wheel === 'PREMIUM') ? 'PREMIUM' : 'REGULAR';
  }

  async sectorsOf(wheel: WheelKind): Promise<SectorWithPrize[]> {
    return (await this.load()).sectors.filter((s) => (s.wheel ?? 'REGULAR') === wheel);
  }

  async sectorsDto(wheel: WheelKind = 'REGULAR'): Promise<SectorDto[]> {
    const sectors = await this.sectorsOf(wheel);
    return sectors.map((s) => ({
      id: s.id,
      position: s.position,
      // Минимальная видимая ширина: даже ультра-редкий сектор виден на колесе.
      visualWeight: Math.max(4, s.visualWeight),
      label: s.label ?? s.prize.name,
      color: s.prize.color,
      prize: prizeDto(s.prize),
    }));
  }

  /** Таблица выпадения для текущего шанса. Призы без сектора на этом колесе не разыгрываются. */
  async table(chancePpm: number, opts: { excludeRegular?: boolean; excludeNft?: boolean; wheel?: WheelKind } = {}): Promise<TableEntry[]> {
    const wheel = opts.wheel ?? 'REGULAR';
    const { prizes } = await this.load();
    const onWheel = new Set((await this.sectorsOf(wheel)).map((s) => s.prizeId));
    const entries = prizes
      .filter((p) => onWheel.has(p.id))
      .map((p) => ({
        id: p.id,
        type: p.type,
        weightPpm: wheel === 'PREMIUM' && p.type !== 'EMPTY' ? p.premiumWeightPpm : p.weightPpm,
        available:
          p.enabled &&
          (p.stock === null || p.stock > 0) &&
          !(opts.excludeNft && p.type === 'NFT') &&
          !(opts.excludeRegular && (p.type === 'REAL' || p.type === 'VIRTUAL')),
      }));
    // На отдельном премиум-колесе каждый вес — абсолютный шанс на крутку.
    const giftChance = wheel === 'PREMIUM'
      ? entries.filter((p) => p.available && (p.type === 'REAL' || p.type === 'VIRTUAL')).reduce((sum, p) => sum + p.weightPpm, 0)
      : chancePpm;
    return buildDropTable(entries, opts.excludeRegular ? 0 : giftChance);
  }
}
