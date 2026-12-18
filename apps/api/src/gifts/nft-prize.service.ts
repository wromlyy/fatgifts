import { Injectable } from '@nestjs/common';
import type { Prize } from '@prisma/client';
import { nftPrizeSlug, parseNftLink, PPM_TOTAL } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { WheelService } from '../game/wheel.service';
import { Errors } from '../common/errors';
import { NftImportService, type NftImport } from './nft-import.service';

export interface NftPrizeOptions {
  /** 0–5 (0–0,0005%) на обычном колесе; вычитается из «Пусто». */
  weightPpm: number;
  /** 0–5 (0–0,0005%) на премиум-колесе. */
  premiumWeightPpm: number;
  stock: number | null;
  wheels?: ('REGULAR' | 'PREMIUM')[];
}

export const NFT_MAX_WEIGHT = PPM_TOTAL;

/**
 * Создание и обновление NFT-приза по ссылке t.me/nft/<slug>-<num>.
 * Один путь для веб-админки и админ-бота: те же лимиты шанса и тот же вычет из «Пусто».
 */
@Injectable()
export class NftPrizeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wheel: WheelService,
    private readonly nftImport: NftImportService,
  ) {}

  findExisting(slug: string, num: number) {
    return this.prisma.prize.findFirst({ where: { OR: [{ slug: nftPrizeSlug(slug, num) }, { nftSlug: slug, nftNumber: num }, { nftSlug: slug.toLowerCase(), nftNumber: num }] } });
  }

  async preview(link: string): Promise<NftImport & { existingPrizeId: string | null }> {
    const nft = await this.nftImport.fetchNft(link);
    const exists = await this.findExisting(nft.slug, nft.num);
    return { ...nft, existingPrizeId: exists?.id ?? null };
  }

  private async placeOnWheels(prizeId: string, wheels: ('REGULAR' | 'PREMIUM')[], visualWeight: number, label: string) {
    for (const wheel of wheels) {
      const has = await this.prisma.wheelSector.count({ where: { prizeId, wheel } });
      if (has) continue;
      const last = await this.prisma.wheelSector.findFirst({ where: { wheel }, orderBy: { position: 'desc' } });
      await this.prisma.wheelSector.create({ data: { wheel, prizeId, position: (last?.position ?? -1) + 1, visualWeight: Math.max(4, visualWeight), label } });
    }
  }

  async create(link: string, opts: NftPrizeOptions): Promise<Prize> {
    const parsed = parseNftLink(link);
    if (!parsed) throw Errors.validation('Ссылка не похожа на NFT. Пример: https://t.me/nft/PlushPepe-1');
    for (const w of [opts.weightPpm, opts.premiumWeightPpm]) {
      if (!Number.isInteger(w) || w < 0 || w > NFT_MAX_WEIGHT) throw Errors.validation('Шанс NFT — от 0 до 100% на каждом колесе');
    }
    if (await this.findExisting(parsed.slug, parsed.num)) throw Errors.validation('Этот NFT уже есть в призах');
    const nft = await this.nftImport.fetchNft(link);
    const imageUrl = await this.nftImport.saveImage(nft);
    const name = `${nft.title} #${nft.num}`.slice(0, 64);
    const wheels = opts.wheels ?? [...(opts.weightPpm > 0 ? (['REGULAR'] as const) : []), ...(opts.premiumWeightPpm > 0 ? (['PREMIUM'] as const) : [])];
    const prize = await this.prisma.prize.create({
      data: {
        slug: nftPrizeSlug(nft.slug, nft.num),
        name,
        imageUrl,
        type: 'NFT',
        coinValue: 0,
        withdrawMode: 'MANUAL',
        weightPpm: opts.weightPpm,
        premiumWeightPpm: opts.premiumWeightPpm,
        stock: opts.stock,
        withdrawable: true,
        visualWeight: 8,
        ...NftImportService.prizeFields(nft),
      },
    });
    // Шанс NFT на обычном колесе берётся из «Пусто», чтобы сумма осталась 100%.
    if (opts.weightPpm > 0) await this.prisma.prize.updateMany({ where: { type: 'EMPTY', enabled: true, weightPpm: { gte: opts.weightPpm } }, data: { weightPpm: { decrement: opts.weightPpm } } });
    await this.placeOnWheels(prize.id, wheels, 8, name);
    this.wheel.invalidate();
    return prize;
  }

  async refresh(id: string): Promise<Prize> {
    const prev = await this.prisma.prize.findUniqueOrThrow({ where: { id } });
    if (prev.type !== 'NFT' || !prev.nftSlug || !prev.nftNumber) throw Errors.validation('У этого приза нет ссылки на NFT');
    const nft = await this.nftImport.fetchNft(`${prev.nftSlug}-${prev.nftNumber}`);
    const imageUrl = await this.nftImport.saveImage(nft).catch(() => prev.imageUrl);
    const prize = await this.prisma.prize.update({ where: { id }, data: { ...NftImportService.prizeFields(nft), nftSlug: prev.nftSlug, imageUrl } });
    this.wheel.invalidate();
    return prize;
  }
}
