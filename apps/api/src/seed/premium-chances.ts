import type { PrismaClient } from '@prisma/client';

const PRESET_KEY = 'upgrade.premium-chances-20261219';

/** Применяется один раз. Дальнейшие изменения администратора сохраняются при перезапусках. */
export async function applyPremiumChances(prisma: PrismaClient) {
  await prisma.$transaction(async (tx) => {
    if (await tx.setting.findUnique({ where: { key: PRESET_KEY } })) return;
    const prizes = await tx.prize.findMany({ where: { enabled: true }, orderBy: { id: 'asc' } });
    const gifts = prizes.filter((p) => p.type === 'REAL' || p.type === 'VIRTUAL');
    const groups = [
      { prizes: gifts.filter((p) => p.starCost === 100), ppm: 15_000 },
      { prizes: gifts.filter((p) => p.starCost === 50), ppm: 25_000 },
      { prizes: prizes.filter((p) => p.type === 'NFT'), ppm: 5_000 },
      { prizes: prizes.filter((p) => p.type === 'CAPS' && p.slug === 'caps'), ppm: 100_000 },
    ];
    await tx.prize.updateMany({ data: { premiumWeightPpm: 0 } });
    const sectors = await tx.wheelSector.findMany({ where: { wheel: 'PREMIUM' } });
    const present = new Set(sectors.filter((s) => s.enabled).map((s) => s.prizeId));
    let position = Math.max(-1, ...sectors.map((s) => s.position)) + 1;
    for (const group of groups) {
      let assigned = 0;
      for (const [index, prize] of group.prizes.entries()) {
        const weight = index === group.prizes.length - 1
          ? group.ppm - assigned
          : Math.floor(group.ppm / group.prizes.length);
        assigned += weight;
        await tx.prize.update({ where: { id: prize.id }, data: { premiumWeightPpm: weight } });
        if (!present.has(prize.id)) {
          await tx.wheelSector.create({
            data: { wheel: 'PREMIUM', prizeId: prize.id, position: position++, visualWeight: prize.visualWeight, label: prize.name },
          });
          present.add(prize.id);
        }
      }
    }
    const empty = prizes.find((p) => p.type === 'EMPTY');
    if (!empty) throw new Error('Для премиум-колеса нужен приз «Мимо»');
    if (!present.has(empty.id)) {
      await tx.wheelSector.create({
        data: { wheel: 'PREMIUM', prizeId: empty.id, position, visualWeight: empty.visualWeight, label: empty.name },
      });
    }
    const wheels = await tx.setting.findUniqueOrThrow({ where: { key: 'settings.wheels' } });
    await tx.setting.update({
      where: { key: 'settings.wheels' },
      data: { value: JSON.stringify({ ...JSON.parse(wheels.value), mode: 'DUAL' }) },
    });
    await tx.setting.create({ data: { key: PRESET_KEY, value: 'applied', updatedBy: 'seed' } });
  });
}
